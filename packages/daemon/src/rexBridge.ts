import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { scrubSecrets } from "@vibemux/core";

export const DEFAULT_REX_TIMEOUT_MS = 5_000;
const MAX_REX_BUFFER_BYTES = 4 * 1024 * 1024;
const SAFE_REX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;

export interface RexCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type RexCommandRunner = (
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
) => Promise<RexCommandResult>;

export interface RexBridgeOptions {
  readonly binaryPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly runner?: RexCommandRunner;
}

export interface RexBridgeStatus {
  readonly available: boolean;
  readonly running: boolean;
  readonly binaryPath: string | null;
  readonly version?: string;
  readonly apiRevision?: number;
  readonly sessionCount?: number;
  readonly endpoint?: string;
  readonly tailscaleState?: string;
  readonly error?: string;
}

export interface RexBlockSummary {
  readonly id: string;
  readonly kind?: string;
  readonly title?: string;
  readonly cwd?: string;
  readonly status?: string;
}

export interface RexSessionSummary {
  readonly id: string;
  readonly label: string;
  readonly cwd?: string;
  readonly status?: string;
  readonly blockCount: number;
  readonly blocks: readonly RexBlockSummary[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface RexListSessionsResult {
  readonly available: boolean;
  readonly running: boolean;
  readonly binaryPath: string | null;
  readonly sessions: readonly RexSessionSummary[];
  readonly error?: string;
}

export interface RexInspectSessionResult {
  readonly available: boolean;
  readonly running: boolean;
  readonly session: RexSessionSummary | null;
  readonly raw?: Record<string, unknown>;
  readonly error?: string;
}

export interface RexCaptureBlockResult {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly blockId: string;
  readonly text: string;
  readonly error?: string;
}

export interface RexSendBlockResult {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly blockId: string;
  readonly submitted: boolean;
  readonly error?: string;
}

export interface RexCreateSessionResult {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly session: RexSessionSummary | null;
  readonly raw?: Record<string, unknown>;
  readonly error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveRexBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.VIBEMUX_REX_BIN?.trim();
  if (explicit && isExecutableFile(explicit)) {
    return explicit;
  }
  const rexBinDir = env.REX_BIN_DIR?.trim();
  if (rexBinDir) {
    const candidate = join(rexBinDir, "rex");
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  const homeCandidate = join(homedir(), ".local", "bin", "rex");
  if (isExecutableFile(homeCandidate)) {
    return homeCandidate;
  }
  const fixedCandidates = ["/opt/homebrew/bin/rex", "/usr/local/bin/rex", "/usr/bin/rex"];
  for (const candidate of fixedCandidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  const pathDirs = (env.PATH ?? "").split(":").filter((entry) => entry.length > 0 && isAbsolute(entry));
  for (const dir of pathDirs) {
    const candidate = join(dir, "rex");
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function isValidRexIdentifier(value: string): boolean {
  return SAFE_REX_ID_RE.test(value) && !value.includes("..");
}

function defaultExecRex(
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
): Promise<RexCommandResult> {
  const timeout = Math.max(250, Math.min(30_000, Math.floor(options?.timeoutMs ?? DEFAULT_REX_TIMEOUT_MS)));
  return new Promise<RexCommandResult>((resolvePromise) => {
    execFile(
      binary,
      [...args],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: MAX_REX_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ stdout: stdout ?? "", stderr: stderr ?? "", exitCode: 0 });
          return;
        }
        const errWithCode = error as { readonly code?: unknown };
        const exitCode = typeof errWithCode.code === "number" ? errWithCode.code : 1;
        resolvePromise({
          stdout: stdout ?? "",
          stderr: stderr || error.message,
          exitCode,
        });
      },
    );
  });
}

function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function readOptionalString(obj: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function readOptionalNumber(obj: Record<string, unknown>, ...keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

function normalizeBlockSummary(raw: unknown): RexBlockSummary | null {
  if (!isRecord(raw)) return null;
  const id = readOptionalString(raw, "id", "block_id", "blockId");
  if (!id) return null;
  const kind = readOptionalString(raw, "kind", "type");
  const title = readOptionalString(raw, "title", "label", "name");
  const cwd = readOptionalString(raw, "cwd", "dir", "working_dir");
  const status = readOptionalString(raw, "status", "state");
  return {
    id,
    ...(kind !== undefined ? { kind } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(status !== undefined ? { status } : {}),
  };
}

function normalizeSessionSummary(raw: unknown): RexSessionSummary | null {
  if (!isRecord(raw)) return null;
  const id = readOptionalString(raw, "id", "session_id", "sessionId");
  if (!id) return null;
  const label = readOptionalString(raw, "label", "name", "title") ?? id;
  const cwd = readOptionalString(raw, "cwd", "dir", "working_dir");
  const status = readOptionalString(raw, "status", "state");
  const createdAt = readOptionalString(raw, "created_at", "createdAt");
  const updatedAt = readOptionalString(raw, "updated_at", "updatedAt");
  const rawBlocks = Array.isArray(raw.blocks)
    ? raw.blocks
    : Array.isArray(raw.panes)
      ? raw.panes
      : [];
  const blocks: RexBlockSummary[] = [];
  for (const item of rawBlocks) {
    const normalized = normalizeBlockSummary(item);
    if (normalized) blocks.push(normalized);
  }
  const explicitBlockCount = readOptionalNumber(raw, "block_count", "blockCount", "pane_count");
  return {
    id,
    label,
    ...(cwd !== undefined ? { cwd } : {}),
    ...(status !== undefined ? { status } : {}),
    blockCount: explicitBlockCount !== undefined ? Math.max(0, Math.floor(explicitBlockCount)) : blocks.length,
    blocks,
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  };
}

export class RexBridge {
  private readonly explicitBinaryPath: string | null | undefined;
  private readonly env: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly runner: RexCommandRunner;

  constructor(options: RexBridgeOptions = {}) {
    this.explicitBinaryPath = options.binaryPath;
    this.env = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REX_TIMEOUT_MS;
    this.runner = options.runner ?? defaultExecRex;
  }

  getBinaryPath(): string | null {
    if (this.explicitBinaryPath !== undefined) {
      return this.explicitBinaryPath;
    }
    return resolveRexBinary(this.env);
  }

  async getStatus(): Promise<RexBridgeStatus> {
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        available: false,
        running: false,
        binaryPath: null,
      };
    }

    const whoamiRes = await this.runner(binaryPath, ["whoami", "--json"], { timeoutMs: this.timeoutMs });
    const whoamiParsed = parseJsonSafe(whoamiRes.stdout);
    const whoamiObj = isRecord(whoamiParsed) ? whoamiParsed : null;

    if (whoamiRes.exitCode !== 0 && !whoamiObj) {
      const serverRes = await this.runner(binaryPath, ["api", "call", "server.status"], { timeoutMs: this.timeoutMs });
      const serverParsed = parseJsonSafe(serverRes.stdout);
      const serverObj = isRecord(serverParsed) ? serverParsed : null;
      if (serverRes.exitCode !== 0 || !serverObj) {
        return {
          available: true,
          running: false,
          binaryPath,
          ...(whoamiRes.stderr.trim().length > 0 ? { error: scrubSecrets(whoamiRes.stderr.trim()).slice(0, 240) } : {}),
        };
      }
      return this.buildRunningStatus(binaryPath, null, serverObj);
    }

    let serverObj: Record<string, unknown> | null = null;
    const statusRes = await this.runner(binaryPath, ["api", "call", "server.status"], { timeoutMs: this.timeoutMs });
    if (statusRes.exitCode === 0) {
      const parsed = parseJsonSafe(statusRes.stdout);
      if (isRecord(parsed)) {
        serverObj = parsed;
      }
    }

    if (whoamiRes.exitCode !== 0 && serverObj === null) {
      const version = whoamiObj ? readOptionalString(whoamiObj, "version", "cli_version") : undefined;
      return {
        available: true,
        running: false,
        binaryPath,
        ...(version !== undefined ? { version } : {}),
        ...(whoamiRes.stderr.trim().length > 0 ? { error: scrubSecrets(whoamiRes.stderr.trim()).slice(0, 240) } : {}),
      };
    }

    return this.buildRunningStatus(binaryPath, whoamiObj, serverObj);
  }

  private buildRunningStatus(
    binaryPath: string,
    whoamiObj: Record<string, unknown> | null,
    serverObj: Record<string, unknown> | null,
  ): RexBridgeStatus {
    const serverNested = serverObj && isRecord(serverObj.server) ? serverObj.server : serverObj;
    const tailscaleNested = serverObj && isRecord(serverObj.tailscale) ? serverObj.tailscale : null;

    const version =
      (serverNested ? readOptionalString(serverNested, "version", "server_version") : undefined) ??
      (whoamiObj ? readOptionalString(whoamiObj, "version", "server_version", "cli_version") : undefined);
    const apiRevision =
      (serverNested ? readOptionalNumber(serverNested, "api_revision", "apiRevision") : undefined) ??
      (whoamiObj ? readOptionalNumber(whoamiObj, "api_revision", "apiRevision") : undefined);
    const sessionCount =
      (serverNested ? readOptionalNumber(serverNested, "session_count", "sessionCount", "sessions") : undefined) ??
      (whoamiObj ? readOptionalNumber(whoamiObj, "session_count", "sessionCount") : undefined);
    const endpoint =
      (serverNested ? readOptionalString(serverNested, "endpoint", "socket", "url") : undefined) ??
      (whoamiObj ? readOptionalString(whoamiObj, "endpoint", "socket", "server", "url") : undefined);
    const tailscaleState =
      (tailscaleNested ? readOptionalString(tailscaleNested, "state", "status") : undefined) ??
      (serverNested ? readOptionalString(serverNested, "tailscale_state", "tailscaleState") : undefined) ??
      (whoamiObj ? readOptionalString(whoamiObj, "tailscale_state", "tailscaleState") : undefined);

    return {
      available: true,
      running: true,
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      ...(apiRevision !== undefined ? { apiRevision } : {}),
      ...(sessionCount !== undefined ? { sessionCount } : {}),
      ...(endpoint !== undefined ? { endpoint } : {}),
      ...(tailscaleState !== undefined ? { tailscaleState } : {}),
    };
  }

  async listSessions(): Promise<RexListSessionsResult> {
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return { available: false, running: false, binaryPath: null, sessions: [] };
    }
    const res = await this.runner(binaryPath, ["ls", "--json"], { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        available: true,
        running: false,
        binaryPath,
        sessions: [],
        ...(res.stderr.trim().length > 0 ? { error: scrubSecrets(res.stderr.trim()).slice(0, 240) } : {}),
      };
    }
    const parsed = parseJsonSafe(res.stdout);
    const rawList = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.sessions)
        ? parsed.sessions
        : [];
    const sessions: RexSessionSummary[] = [];
    for (const item of rawList) {
      const normalized = normalizeSessionSummary(item);
      if (normalized) sessions.push(normalized);
    }
    return {
      available: true,
      running: true,
      binaryPath,
      sessions,
    };
  }

  async inspectSession(sessionId: string): Promise<RexInspectSessionResult> {
    if (!isValidRexIdentifier(sessionId)) {
      return { available: false, running: false, session: null, error: "Invalid Rex session identifier" };
    }
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return { available: false, running: false, session: null };
    }
    const res = await this.runner(binaryPath, ["session", "inspect", sessionId, "--json"], {
      timeoutMs: this.timeoutMs,
    });
    if (res.exitCode !== 0) {
      return {
        available: true,
        running: false,
        session: null,
        ...(res.stderr.trim().length > 0 ? { error: scrubSecrets(res.stderr.trim()).slice(0, 240) } : {}),
      };
    }
    const parsed = parseJsonSafe(res.stdout);
    const raw = isRecord(parsed) ? parsed : undefined;
    const candidate = raw && isRecord(raw.session) ? raw.session : raw;
    const session = normalizeSessionSummary(candidate);
    return {
      available: true,
      running: true,
      session,
      ...(raw !== undefined ? { raw } : {}),
    };
  }

  async captureBlock(blockId: string, lines?: number): Promise<RexCaptureBlockResult> {
    if (!isValidRexIdentifier(blockId)) {
      return {
        ok: false,
        available: false,
        running: false,
        blockId,
        text: "",
        error: "Invalid Rex block identifier",
      };
    }
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        ok: false,
        available: false,
        running: false,
        blockId,
        text: "",
        error: "rex binary is not installed",
      };
    }
    const args: string[] = ["capture", "-b", blockId, "--trim"];
    if (lines !== undefined && Number.isFinite(lines) && lines > 0) {
      args.push("-n", String(Math.min(10_000, Math.floor(lines))));
    }
    const res = await this.runner(binaryPath, args, { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        available: true,
        running: false,
        blockId,
        text: "",
        error: scrubSecrets(res.stderr.trim() || "rex capture failed").slice(0, 240),
      };
    }
    return {
      ok: true,
      available: true,
      running: true,
      blockId,
      text: scrubSecrets(res.stdout),
    };
  }

  async sendToBlock(blockId: string, text: string, submit = true): Promise<RexSendBlockResult> {
    if (!isValidRexIdentifier(blockId)) {
      return {
        ok: false,
        available: false,
        running: false,
        blockId,
        submitted: false,
        error: "Invalid Rex block identifier",
      };
    }
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        ok: false,
        available: false,
        running: false,
        blockId,
        submitted: false,
        error: "rex binary is not installed",
      };
    }
    const args: string[] = ["send", "-b", blockId];
    if (!submit) {
      args.push("--no-enter");
    }
    args.push("--", text);
    const res = await this.runner(binaryPath, args, { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        available: true,
        running: false,
        blockId,
        submitted: false,
        error: scrubSecrets(res.stderr.trim() || "rex send failed").slice(0, 240),
      };
    }
    return {
      ok: true,
      available: true,
      running: true,
      blockId,
      submitted: submit,
    };
  }

  async createSession(label?: string, cwd?: string): Promise<RexCreateSessionResult> {
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        ok: false,
        available: false,
        running: false,
        session: null,
        error: "rex binary is not installed",
      };
    }
    const args: string[] = ["new"];
    if (label && label.trim().length > 0) {
      args.push("--label", label.trim());
    }
    if (cwd && cwd.trim().length > 0) {
      if (!isAbsolute(cwd.trim())) {
        return {
          ok: false,
          available: true,
          running: false,
          session: null,
          error: "cwd must be an absolute path",
        };
      }
      args.push("--cwd", cwd.trim());
    }
    args.push("--json");
    const res = await this.runner(binaryPath, args, { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        available: true,
        running: false,
        session: null,
        error: scrubSecrets(res.stderr.trim() || "rex new failed").slice(0, 240),
      };
    }
    const parsed = parseJsonSafe(res.stdout);
    const raw = isRecord(parsed) ? parsed : undefined;
    const candidate = raw && isRecord(raw.session) ? raw.session : raw;
    return {
      ok: true,
      available: true,
      running: true,
      session: normalizeSessionSummary(candidate),
      ...(raw !== undefined ? { raw } : {}),
    };
  }
}
