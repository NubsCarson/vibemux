// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { spawn, type ChildProcess } from "node:child_process";
import { Duration, Effect, Fiber } from "effect";
import { scrubSecrets } from "@vibemux/core";
import { InvalidPairingUrlError, parsePairingUrl } from "./pairing.ts";
import { findExecutable } from "./pty.ts";
import {
  InvalidRemoteEndpointError,
  InvalidSshTargetError,
  normalizeNodeTokenEnvKey,
  parseSshTarget,
  validateRemoteHttpEndpoint,
} from "./remote.ts";
import type {
  BootstrapTargetKind,
  NodeBootstrapScriptResponse,
  NodePingResult,
  PairingRedeemResult,
} from "./types.vibe";

export type ServiceUnitTarget = "systemd" | "launchd";

export interface ServiceUnitSpec {
  readonly target: ServiceUnitTarget;
  readonly fileName: string;
  readonly content: string;
  readonly installHint: string;
}

export interface RedeemPeerPairingInput {
  readonly baseUrl: string;
  readonly code: string;
  readonly label?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface ProbeNodeHealthInput {
  readonly nodeId: string;
  readonly endpoint: string;
  readonly bearerToken?: string;
  readonly localNodeId?: string;
  readonly localDetectedClis?: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly env?: NodeJS.ProcessEnv;
  readonly sshBinary?: string;
}

const DEFAULT_PEER_REDEEM_TIMEOUT_MS = 5_000;
const DEFAULT_PING_TIMEOUT_MS = 4_000;
const MAX_PROBE_OUTPUT_BYTES = 8 * 1024;
const KNOWN_PING_CLIS = new Set(["claude", "codex", "agy", "opencode", "node", "git"]);
const SSH_PING_COMMAND =
  "printf ok; for c in claude codex agy opencode node git; do command -v $c >/dev/null 2>&1 && printf ',%s' $c; done";

export class PeerRedeemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PeerRedeemError";
  }
}

export function parseValidatedPeerPairingUrl(rawUrl: string): {
  readonly baseUrl: string;
  readonly hostname: string;
  readonly code: string;
} {
  const parsed = parsePairingUrl(rawUrl);
  let validated: URL;
  try {
    validated = validateRemoteHttpEndpoint(parsed.baseUrl);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new InvalidPairingUrlError(detail);
  }
  return {
    baseUrl: validated.origin,
    hostname: validated.hostname,
    code: parsed.code,
  };
}

/** @throws {never} */
export function derivePeerNodeId(hostname: string, explicitName?: string): string {
  const source = (explicitName?.trim() || hostname.trim() || "peer-mac").toLowerCase();
  const slug = source
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-._]+$/, "")
    .slice(0, 64);
  return slug.length > 0 ? slug : "peer-mac";
}

function parseRedeemResponseBody(rawText: string): PairingRedeemResult | undefined {
  if (rawText.trim().length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const rec = parsed as Record<string, unknown>;
  const token = typeof rec.token === "string" ? rec.token.trim() : "";
  if (token.length === 0 || /[\r\n\0]/.test(token)) return undefined;
  const expiresAt = typeof rec.expiresAt === "number" && Number.isFinite(rec.expiresAt) ? rec.expiresAt : null;
  const label = typeof rec.label === "string" ? rec.label : "peer";
  return { token, expiresAt, label };
}

function extractErrorDetail(rawText: string, status: number): string {
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        if (typeof rec.error === "string" && rec.error.trim().length > 0) {
          return scrubSecrets(rec.error.trim());
        }
      }
    } catch {
      return scrubSecrets(rawText.trim().slice(0, 256));
    }
  }
  return `Peer returned HTTP ${String(status)}`;
}

async function postPeerRedeem(
  url: string,
  code: string,
  label: string,
  signal: AbortSignal,
): Promise<{ readonly status: number; readonly ok: boolean; readonly rawText: string }> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      redirect: "error",
      body: JSON.stringify({ code, label }),
      signal,
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PeerRedeemError(scrubSecrets(`Peer pairing redeem request failed: ${detail}`));
  }
  const rawText = (await res.text().catch(() => "")).slice(0, MAX_PROBE_OUTPUT_BYTES);
  return { status: res.status, ok: res.ok, rawText };
}

export async function redeemPeerPairingCode(input: RedeemPeerPairingInput): Promise<PairingRedeemResult> {
  const validated = validateRemoteHttpEndpoint(input.baseUrl);
  const cleanBase = validated.origin;
  const timeoutMs = Math.max(500, Math.min(15_000, Math.floor(input.timeoutMs ?? DEFAULT_PEER_REDEEM_TIMEOUT_MS)));
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = input.signal ? AbortSignal.any([timeoutSignal, input.signal]) : timeoutSignal;
  const label = input.label?.trim() || "vibemux-peer";

  let attempt = await postPeerRedeem(`${cleanBase}/api/pairing/redeem`, input.code, label, signal);
  if (attempt.status === 404) {
    attempt = await postPeerRedeem(`${cleanBase}/api/pair/redeem`, input.code, label, signal);
  }
  if (!attempt.ok) {
    throw new PeerRedeemError(extractErrorDetail(attempt.rawText, attempt.status));
  }
  const redeemed = parseRedeemResponseBody(attempt.rawText);
  if (!redeemed) {
    throw new PeerRedeemError("Peer pairing response did not contain a valid bearer token");
  }
  return redeemed;
}

function parseDetectedClisFromHealthJson(rawText: string): readonly string[] {
  if (rawText.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
    const rec = parsed as Record<string, unknown>;
    const rawList = Array.isArray(rec.detectedClis)
      ? rec.detectedClis
      : Array.isArray(rec.harnesses)
        ? rec.harnesses
        : [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      const name =
        typeof item === "string"
          ? item.trim().toLowerCase()
          : typeof item === "object" && item !== null && "id" in item && typeof (item as { id?: unknown }).id === "string"
            ? ((item as { available?: unknown }).available === false ? "" : String((item as { id: string }).id).trim().toLowerCase())
            : "";
      if (name.length > 0 && KNOWN_PING_CLIS.has(name) && !seen.has(name)) {
        seen.add(name);
        out.push(name);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function probeHttpNodeHealth(input: ProbeNodeHealthInput): Promise<NodePingResult> {
  const started = performance.now();
  let parsed: URL;
  try {
    parsed = validateRemoteHttpEndpoint(input.endpoint);
  } catch (error: unknown) {
    const detail = error instanceof InvalidRemoteEndpointError ? error.message : String(error);
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      detectedClis: [],
      error: scrubSecrets(detail),
      checkedAt: Date.now(),
    };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\/api\/ask$/, "");
  const healthUrl = `${parsed.origin}${cleanPath}/api/health`;
  const envMap = input.env ?? process.env;
  const storedToken = input.bearerToken?.trim();
  const envToken = envMap[normalizeNodeTokenEnvKey(input.nodeId)]?.trim();
  const token = storedToken && storedToken.length > 0 ? storedToken : envToken;
  const timeoutMs = Math.max(500, Math.min(10_000, Math.floor(input.timeoutMs ?? DEFAULT_PING_TIMEOUT_MS)));
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = input.signal ? AbortSignal.any([timeoutSignal, input.signal]) : timeoutSignal;

  try {
    const res = await fetch(healthUrl, {
      method: "GET",
      headers: {
        accept: "application/json",
        ...(token && token.length > 0 ? { authorization: `Bearer ${token}` } : {}),
      },
      redirect: "error",
      signal,
    });
    const rawText = (await res.text().catch(() => "")).slice(0, MAX_PROBE_OUTPUT_BYTES);
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    if (!res.ok) {
      return {
        nodeId: input.nodeId,
        reachable: false,
        latencyMs,
        detectedClis: [],
        error: extractErrorDetail(rawText, res.status),
        checkedAt: Date.now(),
      };
    }
    return {
      nodeId: input.nodeId,
      reachable: true,
      latencyMs,
      detectedClis: parseDetectedClisFromHealthJson(rawText),
      checkedAt: Date.now(),
    };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      detectedClis: [],
      error: scrubSecrets(detail),
      checkedAt: Date.now(),
    };
  }
}

export function parseSshPingOutput(stdout: string): {
  readonly ok: boolean;
  readonly detectedClis: readonly string[];
} {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return { ok: false, detectedClis: [] };
  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() ?? "";
  const tokens = firstLine
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (tokens[0] !== "ok") return { ok: false, detectedClis: [] };
  const detected: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens.slice(1)) {
    if (KNOWN_PING_CLIS.has(token) && !seen.has(token)) {
      seen.add(token);
      detected.push(token);
    }
  }
  return { ok: true, detectedClis: detected };
}

async function probeSshNodeHealth(input: ProbeNodeHealthInput): Promise<NodePingResult> {
  const started = performance.now();
  let parsed: ReturnType<typeof parseSshTarget>;
  try {
    parsed = parseSshTarget(input.endpoint);
  } catch (error: unknown) {
    const detail = error instanceof InvalidSshTargetError ? error.message : String(error);
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      detectedClis: [],
      error: scrubSecrets(detail),
      checkedAt: Date.now(),
    };
  }
  const sshBin = input.sshBinary ?? findExecutable("ssh") ?? "ssh";
  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=4",
    "-o",
    "ConnectionAttempts=1",
    ...(parsed.port !== undefined ? ["-p", String(parsed.port)] : []),
    "--",
    parsed.host,
    SSH_PING_COMMAND,
  ];
  const timeoutMs = Math.max(500, Math.min(10_000, Math.floor(input.timeoutMs ?? DEFAULT_PING_TIMEOUT_MS + 1000)));

  let child: ChildProcess;
  try {
    child = spawn(sshBin, args, { stdio: ["ignore", "pipe", "pipe"] });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs: Math.max(0, Math.round(performance.now() - started)),
      detectedClis: [],
      error: scrubSecrets(`SSH spawn failed: ${detail}`),
      checkedAt: Date.now(),
    };
  }

  let stdout = "";
  let stderr = "";
  let timedOut = false;

  child.stdout?.on("data", (chunk: Buffer) => {
    if (stdout.length < MAX_PROBE_OUTPUT_BYTES) {
      stdout += chunk.toString("utf8").slice(0, MAX_PROBE_OUTPUT_BYTES - stdout.length);
    }
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderr.length < MAX_PROBE_OUTPUT_BYTES) {
      stderr += chunk.toString("utf8").slice(0, MAX_PROBE_OUTPUT_BYTES - stderr.length);
    }
  });

  const killChild = (): void => {
    if (child.exitCode !== null || child.killed) return;
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
  };

  const onAbort = (): void => {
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

  const outcome = await new Promise<{ readonly code: number | null; readonly error?: string }>((resolveDone) => {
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

  const latencyMs = Math.max(0, Math.round(performance.now() - started));
  const checkedAt = Date.now();
  if (timedOut) {
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs,
      detectedClis: [],
      error: "SSH ping timed out",
      checkedAt,
    };
  }
  if (outcome.error) {
    return {
      nodeId: input.nodeId,
      reachable: false,
      latencyMs,
      detectedClis: [],
      error: scrubSecrets(outcome.error),
      checkedAt,
    };
  }
  const parsedOutput = parseSshPingOutput(stdout);
  if (outcome.code === 0 && parsedOutput.ok) {
    return {
      nodeId: input.nodeId,
      reachable: true,
      latencyMs,
      detectedClis: parsedOutput.detectedClis,
      checkedAt,
    };
  }
  const detail = scrubSecrets(stderr.trim() || stdout.trim() || `SSH exited with code ${String(outcome.code ?? 1)}`);
  return {
    nodeId: input.nodeId,
    reachable: false,
    latencyMs,
    detectedClis: [],
    error: detail,
    checkedAt,
  };
}

export async function probeNodeHealth(input: ProbeNodeHealthInput): Promise<NodePingResult> {
  const endpoint = input.endpoint.trim();
  if (
    endpoint.length === 0 ||
    endpoint.startsWith("local://") ||
    (input.localNodeId !== undefined && input.nodeId === input.localNodeId)
  ) {
    return {
      nodeId: input.nodeId,
      reachable: true,
      latencyMs: 0,
      detectedClis: [...(input.localDetectedClis ?? [])],
      checkedAt: Date.now(),
    };
  }
  if (/^https?:\/\//i.test(endpoint)) {
    return probeHttpNodeHealth(input);
  }
  if (/^ssh:\/\//i.test(endpoint)) {
    return probeSshNodeHealth(input);
  }
  return {
    nodeId: input.nodeId,
    reachable: false,
    latencyMs: 0,
    detectedClis: [],
    error: `Unsupported endpoint scheme: ${scrubSecrets(endpoint)}`,
    checkedAt: Date.now(),
  };
}

export async function probeNodesConcurrently(
  inputs: readonly ProbeNodeHealthInput[],
  concurrency = 4,
): Promise<readonly NodePingResult[]> {
  if (inputs.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, inputs.length));
  const results = new Array<NodePingResult>(inputs.length);
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < inputs.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const item = inputs[idx];
      if (!item) continue;
      results[idx] = await probeNodeHealth(item);
    }
  };

  const workers: Promise<void>[] = [];
  for (let i = 0; i < limit; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}

const SAFE_SERVICE_HOST_RE = /^[a-zA-Z0-9.:[\]-]{1,128}$/;

export function buildServiceUnit(
  target: ServiceUnitTarget,
  options?: { readonly host?: string; readonly port?: number },
): ServiceUnitSpec {
  const rawHost = options?.host?.trim() || "127.0.0.1";
  if (!SAFE_SERVICE_HOST_RE.test(rawHost)) {
    throw new Error(`Invalid service host: ${JSON.stringify(rawHost)}`);
  }
  const host = rawHost;
  const port =
    options?.port !== undefined && Number.isInteger(options.port) && options.port >= 1 && options.port <= 65535
      ? options.port
      : 4390;

  if (target === "launchd") {
    const content = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      "<dict>",
      "  <key>Label</key>",
      "  <string>dev.vibemux.daemon</string>",
      "  <key>ProgramArguments</key>",
      "  <array>",
      "    <string>/usr/bin/env</string>",
      "    <string>vibemux</string>",
      "    <string>daemon</string>",
      "    <string>start</string>",
      "    <string>--host</string>",
      `    <string>${host}</string>`,
      "    <string>--port</string>",
      `    <string>${String(port)}</string>`,
      "  </array>",
      "  <key>EnvironmentVariables</key>",
      "  <dict>",
      "    <key>VIBEMUX_HOST</key>",
      `    <string>${host}</string>`,
      "    <key>VIBEMUX_PORT</key>",
      `    <string>${String(port)}</string>`,
      "  </dict>",
      "  <key>RunAtLoad</key>",
      "  <true/>",
      "  <key>KeepAlive</key>",
      "  <true/>",
      "  <key>StandardOutPath</key>",
      "  <string>/tmp/vibemux-daemon.out.log</string>",
      "  <key>StandardErrorPath</key>",
      "  <string>/tmp/vibemux-daemon.err.log</string>",
      "</dict>",
      "</plist>",
    ].join("\n");
    return {
      target: "launchd",
      fileName: "dev.vibemux.daemon.plist",
      content,
      installHint:
        "mkdir -p ~/Library/LaunchAgents && vibemux service print --launchd > ~/Library/LaunchAgents/dev.vibemux.daemon.plist && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.vibemux.daemon.plist",
    };
  }

  const content = [
    "[Unit]",
    "Description=Vibemux Agent Multiplexer Daemon",
    "After=network-online.target",
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=/usr/bin/env vibemux daemon start --host ${host} --port ${String(port)}`,
    "Restart=on-failure",
    "RestartSec=5",
    `Environment=VIBEMUX_HOST=${host}`,
    `Environment=VIBEMUX_PORT=${String(port)}`,
    "",
    "[Install]",
    "WantedBy=default.target",
  ].join("\n");
  return {
    target: "systemd",
    fileName: "vibemux.service",
    content,
    installHint:
      "mkdir -p ~/.config/systemd/user && vibemux service print --systemd > ~/.config/systemd/user/vibemux.service && systemctl --user daemon-reload && systemctl --user enable --now vibemux.service",
  };
}

export function buildNodeBootstrapScript(host: string, kind: BootstrapTargetKind): NodeBootstrapScriptResponse {
  const parsed = parseSshTarget(host);
  const sshPrefix = parsed.port !== undefined ? `ssh -p ${String(parsed.port)} -- ${parsed.host}` : `ssh -- ${parsed.host}`;

  if (kind === "Mac") {
    const unit = buildServiceUnit("launchd");
    return {
      ok: true,
      host: parsed.host,
      kind,
      installCommand: `${sshPrefix} 'npm install -g vibemux && ${unit.installHint}'`,
      serviceFileName: unit.fileName,
      serviceContent: unit.content,
      notes: [
        `Read-only preview — no commands were executed on ${parsed.host}.`,
        "Requires Node.js >= 26, Git, and Python 3 on the remote Mac.",
        "Keep the daemon bound to 127.0.0.1:4390 and expose privately via Tailscale Serve, or set VIBEMUX_TOKEN before binding non-loopback.",
        "Run 'vibemux pair' on the remote Mac, then pair it from your primary Mac via 'vibemux node pair-peer <pairingUrl>'.",
      ],
    };
  }

  const unit = buildServiceUnit("systemd");
  const notes = [
    `Read-only preview — no commands were executed on ${parsed.host}.`,
    "Requires Node.js >= 26, Git, and Python 3 on the remote host.",
    ...(kind === "RaspberryPi"
      ? ["Raspberry Pi OS (64-bit ARM64) recommended; vibemux has zero native node-gyp addons so installation works cleanly on ARM64."]
      : []),
    "Enable user lingering ('loginctl enable-linger $USER') so systemd user services stay up after SSH logout.",
    "Expose port 4390 privately via 'tailscale serve --bg 4390' or set VIBEMUX_TOKEN for direct LAN/VPN binding.",
  ];
  return {
    ok: true,
    host: parsed.host,
    kind,
    installCommand: `${sshPrefix} 'npm install -g vibemux && ${unit.installHint}'`,
    serviceFileName: unit.fileName,
    serviceContent: unit.content,
    notes,
  };
}
