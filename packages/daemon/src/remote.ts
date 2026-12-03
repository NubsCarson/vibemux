// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { Duration, Effect, Fiber } from "effect";
import { scrubSecrets } from "@vibemux/core";
import { findExecutable } from "./pty.ts";
import type { HarnessId } from "./types.vibe";

export interface SshHostRecord {
  readonly alias: string;
  readonly hostname?: string;
  readonly user?: string;
  readonly port?: number;
  readonly endpoint: string;
}

export interface ParsedSshTarget {
  readonly host: string;
  readonly port?: number;
}

export interface ExecuteRemoteBridgeTaskInput {
  readonly nodeId: string;
  readonly endpoint: string;
  readonly targetHarness: HarnessId;
  readonly sourceHarness: string;
  readonly prompt: string;
  readonly idempotencyKey: string;
  readonly bearerToken?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly env?: NodeJS.ProcessEnv;
  readonly sshBinary?: string;
}

export interface RemoteBridgeExecutionResult {
  readonly ok: boolean;
  readonly summary: string;
}

const SSH_TARGET_RE = /^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,127}$/;
const SSH_PART_START_RE = /^[a-zA-Z0-9]/;
const TRAILING_SLASHES_RE = /\/+$/;
const MAX_SSH_CONFIG_BYTES = 512 * 1024;
const MAX_REMOTE_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_SSH_TIMEOUT_MS = 45_000;
const DEFAULT_HTTP_TIMEOUT_MS = 30_000;
const SKIPPED_GIT_HOSTS = new Set([
  "github.com",
  "gist.github.com",
  "gitlab.com",
  "ssh.github.com",
  "bitbucket.org",
]);

export class InvalidSshTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidSshTargetError";
  }
}

export class InvalidRemoteEndpointError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidRemoteEndpointError";
  }
}

export function parseSshTarget(raw: string): ParsedSshTarget {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new InvalidSshTargetError("SSH target host is required");
  }
  if (/[\s\r\n\0]/.test(trimmed)) {
    throw new InvalidSshTargetError("SSH target must not contain whitespace or control characters");
  }
  let candidate = trimmed;
  let port: number | undefined;
  if (/^ssh:\/\//i.test(candidate)) {
    candidate = candidate.slice("ssh://".length);
    if (candidate.includes("/") || candidate.includes("?") || candidate.includes("#")) {
      throw new InvalidSshTargetError("SSH endpoint must not include path, query, or fragment");
    }
    const colonIdx = candidate.lastIndexOf(":");
    if (colonIdx >= 0) {
      const portStr = candidate.slice(colonIdx + 1);
      if (!/^\d{1,5}$/.test(portStr)) {
        throw new InvalidSshTargetError(`Invalid SSH port in target: ${JSON.stringify(raw)}`);
      }
      const parsedPort = Number.parseInt(portStr, 10);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new InvalidSshTargetError(`SSH port out of range (1-65535): ${portStr}`);
      }
      port = parsedPort;
      candidate = candidate.slice(0, colonIdx);
    }
  }
  if (!SSH_TARGET_RE.test(candidate) || candidate.includes("..") || candidate.endsWith("@")) {
    throw new InvalidSshTargetError(`Invalid SSH target ${JSON.stringify(raw)}`);
  }
  const atParts = candidate.split("@");
  if (atParts.length > 2) {
    throw new InvalidSshTargetError(`Invalid SSH target ${JSON.stringify(raw)}`);
  }
  if (atParts.length === 2) {
    const userPart = atParts[0] ?? "";
    const hostPart = atParts[1] ?? "";
    if (userPart.length === 0 || hostPart.length === 0 || !SSH_PART_START_RE.test(hostPart)) {
      throw new InvalidSshTargetError(`Invalid SSH user@host target ${JSON.stringify(raw)}`);
    }
  }
  return port !== undefined ? { host: candidate, port } : { host: candidate };
}

function stripSshComment(line: string): string {
  const hashIdx = line.indexOf("#");
  return (hashIdx >= 0 ? line.slice(0, hashIdx) : line).trim();
}

function splitSshDirective(line: string): { readonly keyword: string; readonly value: string } | undefined {
  const match = /^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.+)$/.exec(line);
  if (!match || !match[1] || !match[2]) return undefined;
  return { keyword: match[1].toLowerCase(), value: match[2].trim() };
}

function unquoteSshToken(token: string): string {
  if (token.length >= 2 && token.startsWith('"') && token.endsWith('"')) {
    return token.slice(1, -1);
  }
  return token;
}

function isUsableSshAlias(pattern: string): boolean {
  if (pattern.length === 0 || pattern.startsWith("!") || pattern.includes("*") || pattern.includes("?")) {
    return false;
  }
  if (SKIPPED_GIT_HOSTS.has(pattern.toLowerCase())) return false;
  try {
    const parsed = parseSshTarget(pattern);
    return parsed.port === undefined && !parsed.host.includes("@");
  } catch {
    return false;
  }
}

function safeCloseFd(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    return;
  }
}

export function listSshConfigHosts(options?: {
  readonly configPath?: string;
  readonly homeDir?: string;
}): readonly SshHostRecord[] {
  const configPath = options?.configPath ?? join(options?.homeDir ?? homedir(), ".ssh", "config");
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(configPath);
  } catch {
    return [];
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return [];

  let content: string;
  let fd: number;
  try {
    fd = openSync(configPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return [];
  }
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile() || fdStat.size <= 0 || fdStat.size > MAX_SSH_CONFIG_BYTES) return [];
    content = readFileSync(fd, "utf8");
  } catch {
    return [];
  } finally {
    safeCloseFd(fd);
  }

  interface MutableEntry {
    readonly alias: string;
    hostname?: string;
    user?: string;
    port?: number;
  }

  const ordered: MutableEntry[] = [];
  const byAlias = new Map<string, MutableEntry>();
  let activeEntries: MutableEntry[] = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const cleanLine = stripSshComment(rawLine);
    if (cleanLine.length === 0) continue;
    const directive = splitSshDirective(cleanLine);
    if (!directive) continue;

    if (directive.keyword === "match") {
      activeEntries = [];
      continue;
    }

    if (directive.keyword === "host") {
      const tokens = directive.value
        .split(/\s+/)
        .map(unquoteSshToken)
        .filter((token) => token.length > 0);
      const validPatterns = tokens.filter(isUsableSshAlias);
      const namedPatterns = validPatterns.filter((pat) => isIP(pat) === 0);
      const chosenPatterns = namedPatterns.length > 0 ? namedPatterns : validPatterns;
      activeEntries = [];
      for (const alias of chosenPatterns) {
        let entry = byAlias.get(alias);
        if (!entry) {
          entry = { alias };
          byAlias.set(alias, entry);
          ordered.push(entry);
        }
        activeEntries.push(entry);
      }
      continue;
    }

    if (activeEntries.length === 0) continue;

    if (directive.keyword === "hostname") {
      const hostVal = unquoteSshToken(directive.value.split(/\s+/)[0] ?? "").trim();
      if (hostVal.length > 0) {
        for (const entry of activeEntries) {
          if (entry.hostname === undefined) entry.hostname = scrubSecrets(hostVal);
        }
      }
    } else if (directive.keyword === "user") {
      const userVal = unquoteSshToken(directive.value.split(/\s+/)[0] ?? "").trim();
      if (userVal.length > 0) {
        for (const entry of activeEntries) {
          if (entry.user === undefined) entry.user = scrubSecrets(userVal);
        }
      }
    } else if (directive.keyword === "port") {
      const portStr = unquoteSshToken(directive.value.split(/\s+/)[0] ?? "").trim();
      if (/^\d{1,5}$/.test(portStr)) {
        const portNum = Number.parseInt(portStr, 10);
        if (Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535) {
          for (const entry of activeEntries) {
            if (entry.port === undefined) entry.port = portNum;
          }
        }
      }
    }
  }

  return ordered.map((entry) => ({
    alias: entry.alias,
    ...(entry.hostname !== undefined ? { hostname: entry.hostname } : {}),
    ...(entry.user !== undefined ? { user: entry.user } : {}),
    ...(entry.port !== undefined ? { port: entry.port } : {}),
    endpoint: `ssh://${entry.alias}`,
  }));
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function buildRemoteSshCommand(harness: HarnessId, prompt: string): string {
  if (harness === "shell") return prompt;
  if (harness === "claude") return `claude -p ${shellSingleQuote(prompt)}`;
  if (harness === "codex") return `codex exec ${shellSingleQuote(prompt)}`;
  if (harness === "opencode") return `opencode run --standalone -- ${shellSingleQuote(prompt)}`;
  if (harness === "agy") return `agy -p ${shellSingleQuote(prompt)}`;
  return `sh -lc ${shellSingleQuote(prompt)}`;
}

export function normalizeNodeTokenEnvKey(nodeId: string): string {
  const normalized = nodeId
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();
  return `VIBEMUX_NODE_TOKEN_${normalized}`;
}

function isBlockedMetadataHost(host: string): boolean {
  const cleaned = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const bare = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  if (bare === "metadata.google.internal" || bare.endsWith(".internal")) return true;
  const ver = isIP(bare);
  if (ver === 4) {
    const parts = bare.split(".").map((n) => Number.parseInt(n, 10));
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || (a === 169 && b === 254) || a >= 224) return true;
  } else if (ver === 6) {
    if (bare === "::" || bare === "0:0:0:0:0:0:0:0") return true;
    const first = Number.parseInt(bare.split(":")[0] || "0", 16);
    if ((first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
  }
  return false;
}

export function validateRemoteHttpEndpoint(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InvalidRemoteEndpointError("Invalid remote HTTP endpoint URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidRemoteEndpointError(`Unsupported remote endpoint protocol: ${parsed.protocol}`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new InvalidRemoteEndpointError("Remote endpoint URL must not embed credentials");
  }
  if (parsed.hostname.length === 0 || isBlockedMetadataHost(parsed.hostname)) {
    throw new InvalidRemoteEndpointError(`Blocked remote endpoint host: ${parsed.hostname}`);
  }
  return parsed;
}

function appendCapped(current: string, chunk: string, maxBytes: number): string {
  if (current.length >= maxBytes) return current;
  const remaining = maxBytes - current.length;
  return current + chunk.slice(0, remaining);
}

async function runSshRemoteTask(input: ExecuteRemoteBridgeTaskInput): Promise<RemoteBridgeExecutionResult> {
  const parsed = parseSshTarget(input.endpoint);
  const remoteCmd = buildRemoteSshCommand(input.targetHarness, input.prompt);
  const sshBin = input.sshBinary ?? findExecutable("ssh") ?? "ssh";
  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=8",
    "-o",
    "StrictHostKeyChecking=accept-new",
    ...(parsed.port !== undefined ? ["-p", String(parsed.port)] : []),
    "--",
    parsed.host,
    remoteCmd,
  ];
  const timeoutMs = Math.max(500, Math.min(120_000, Math.floor(input.timeoutMs ?? DEFAULT_SSH_TIMEOUT_MS)));

  if (input.signal?.aborted) {
    return { ok: false, summary: "Remote SSH task cancelled" };
  }

  let child: ChildProcess;
  try {
    child = spawn(sshBin, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, summary: scrubSecrets(`SSH spawn failed: ${message}`) };
  }

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let aborted = false;

  child.stdout?.on("data", (chunk: Buffer) => {
    stdout = appendCapped(stdout, chunk.toString("utf8"), MAX_REMOTE_OUTPUT_BYTES);
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = appendCapped(stderr, chunk.toString("utf8"), MAX_REMOTE_OUTPUT_BYTES);
  });

  let killFiber: Fiber.Fiber<unknown, never> | null = null;
  const killChild = (): void => {
    if (child.exitCode !== null || child.killed) return;
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
    if (killFiber === null) {
      killFiber = Effect.runFork(
        Effect.sleep(Duration.millis(300)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (child.exitCode === null) {
                try {
                  child.kill("SIGKILL");
                } catch {
                  return;
                }
              }
            }),
          ),
        ),
      );
    }
  };

  const onAbort = (): void => {
    aborted = true;
    killChild();
  };
  input.signal?.addEventListener("abort", onAbort, { once: true });

  const timeoutFiber = Effect.runFork(
    Effect.sleep(Duration.millis(timeoutMs)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          timedOut = true;
          killChild();
        }),
      ),
    ),
  );

  const result = await new Promise<{ readonly code: number | null; readonly error?: string }>((resolveDone) => {
    let settled = false;
    const finish = (value: { readonly code: number | null; readonly error?: string }): void => {
      if (settled) return;
      settled = true;
      resolveDone(value);
    };
    child.once("error", (err) => finish({ code: 1, error: err.message }));
    child.once("close", (code) => finish({ code }));
  });

  input.signal?.removeEventListener("abort", onAbort);
  await Effect.runPromise(Fiber.interrupt(timeoutFiber));
  if (killFiber !== null) {
    await Effect.runPromise(Fiber.interrupt(killFiber));
  }

  const combined = scrubSecrets([stdout.trim(), stderr.trim()].filter((s) => s.length > 0).join("\n")).trim();
  if (aborted) {
    return { ok: false, summary: "Remote SSH task cancelled" };
  }
  if (timedOut) {
    return {
      ok: false,
      summary: combined.length > 0 ? `SSH timed out after ${String(Math.round(timeoutMs / 1000))}s: ${combined}` : `SSH command timed out after ${String(Math.round(timeoutMs / 1000))}s`,
    };
  }
  if (result.error) {
    return { ok: false, summary: scrubSecrets(`SSH error: ${result.error}`) };
  }
  if (result.code === 0) {
    return { ok: true, summary: combined.length > 0 ? combined : `Completed on ${parsed.host} via SSH` };
  }
  return {
    ok: false,
    summary: combined.length > 0 ? combined : `SSH exited with code ${String(result.code ?? 1)}`,
  };
}

async function runHttpRemoteTask(input: ExecuteRemoteBridgeTaskInput): Promise<RemoteBridgeExecutionResult> {
  const parsed = validateRemoteHttpEndpoint(input.endpoint);
  const cleanPath = parsed.pathname.replace(TRAILING_SLASHES_RE, "");
  const askUrl = cleanPath.endsWith("/api/ask") ? `${parsed.origin}${cleanPath}` : `${parsed.origin}${cleanPath}/api/ask`;
  const envMap = input.env ?? process.env;
  const tokenKey = normalizeNodeTokenEnvKey(input.nodeId);
  const storedToken = input.bearerToken?.trim();
  const envToken = envMap[tokenKey]?.trim();
  const token = storedToken && storedToken.length > 0 ? storedToken : envToken;
  const timeoutMs = Math.max(500, Math.min(120_000, Math.floor(input.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS)));
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = input.signal ? AbortSignal.any([timeoutSignal, input.signal]) : timeoutSignal;

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    ...(token && token.length > 0 ? { authorization: `Bearer ${token}` } : {}),
  };

  let res: Response;
  try {
    res = await fetch(askUrl, {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify({
        prompt: input.prompt,
        targetHarness: input.targetHarness,
        sourceHarness: input.sourceHarness,
        idempotencyKey: input.idempotencyKey,
      }),
      signal,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, summary: scrubSecrets(`Remote HTTP dispatch failed: ${message}`) };
  }

  const rawText = (await res.text().catch(() => "")).slice(0, MAX_REMOTE_OUTPUT_BYTES).trim();
  let summary = rawText;
  if (rawText.length > 0) {
    try {
      const parsedBody: unknown = JSON.parse(rawText);
      if (typeof parsedBody === "object" && parsedBody !== null && !Array.isArray(parsedBody)) {
        const rec = parsedBody as Record<string, unknown>;
        const nestedTask =
          typeof rec.task === "object" && rec.task !== null && !Array.isArray(rec.task)
            ? (rec.task as Record<string, unknown>)
            : undefined;
        if (typeof rec.response === "string" && rec.response.trim().length > 0) {
          summary = rec.response.trim();
        } else if (typeof nestedTask?.response === "string" && nestedTask.response.trim().length > 0) {
          summary = nestedTask.response.trim();
        } else if (typeof rec.error === "string" && rec.error.trim().length > 0) {
          summary = rec.error.trim();
        }
      }
    } catch {
      summary = rawText;
    }
  }
  const scrubbed = scrubSecrets(summary).trim();
  if (res.ok) {
    return { ok: true, summary: scrubbed.length > 0 ? scrubbed : `Completed on remote node ${input.nodeId}` };
  }
  return {
    ok: false,
    summary: scrubbed.length > 0 ? `HTTP ${String(res.status)}: ${scrubbed}` : `Remote node returned HTTP ${String(res.status)}`,
  };
}

export async function executeRemoteBridgeTask(input: ExecuteRemoteBridgeTaskInput): Promise<RemoteBridgeExecutionResult> {
  const endpoint = input.endpoint.trim();
  if (/^ssh:\/\//i.test(endpoint)) {
    return runSshRemoteTask(input);
  }
  if (/^https?:\/\//i.test(endpoint)) {
    return runHttpRemoteTask(input);
  }
  return {
    ok: false,
    summary: `Unsupported remote endpoint scheme: ${scrubSecrets(endpoint)}`,
  };
}
