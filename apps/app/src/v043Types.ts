// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export type PromptCacheState = "warm" | "cooling" | "cold" | "unknown";

export interface SessionPromptCacheStatus {
  readonly state: PromptCacheState;
  readonly ttlMs: number;
  readonly remainingMs: number;
  readonly remainingSec: number;
  readonly expiresAt: number | null;
  readonly lastActivityAt: number | null;
  readonly coolingThresholdMs: number;
  readonly estimatedContextTokens: number;
  readonly coldRebuildWarning: string | null;
  readonly estimatedColdCostUsd: number | null;
}

export interface DevServerEntry {
  readonly port: number;
  readonly url: string;
  readonly tailscaleUrl: string | null;
  readonly proxyPath: string | null;
  readonly command: string;
  readonly pid: number;
}

export type AlwaysResumeStatus = "idle" | "watching" | "scheduled" | "resuming" | "exhausted";

export interface AlwaysResumeState {
  readonly enabled: boolean;
  readonly status: AlwaysResumeStatus;
  readonly reason: string | null;
  readonly nextAttemptAt: number | null;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastTriggerAt: number | null;
  readonly lastResumedAt: number | null;
}

export type ChildAlertState = "blocked" | "error";
export type ChildAlertKind = "permission" | "question" | "auth";

export interface ChildAlertRecord {
  readonly childSessionId: string;
  readonly state: ChildAlertState;
  readonly kind?: ChildAlertKind;
  readonly title: string;
  readonly message: string;
  readonly approvalId?: string;
}

export interface UndoCloseEntry {
  readonly sessionId: string;
  readonly projectId: string;
  readonly harness: string;
  readonly branch: string | null;
  readonly closedAt: number;
  readonly expiresAt: number;
  readonly graceSec: number;
  readonly ptyAlive: boolean;
}

export interface KeepAwakeStatus {
  readonly enabled: boolean;
  readonly supported: boolean;
  readonly active: boolean;
  readonly pid: number | null;
  readonly reason: string | null;
  readonly workingSessions: number;
  readonly activeWaits: number;
  readonly since: number | null;
}

export interface SessionControlMeta {
  readonly viewerCount?: number;
}

export type McpUpstreamAuthType = "none" | "bearer" | "oauth" | "header";

export interface McpUpstreamPublicRecord {
  readonly name: string;
  readonly targetUrl: string;
  readonly authType: McpUpstreamAuthType;
  readonly headerName: string;
  readonly hasSecret: boolean;
  readonly secretRedacted: string | null;
  readonly proxyPath: string;
  readonly proxyUrl: string;
  readonly enabled: boolean;
  readonly customHeaderNames: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastProxiedAt: number | null;
  readonly requestCount: number;
}

export interface McpUpstreamRegisterInput {
  readonly name: string;
  readonly targetUrl: string;
  readonly authType: McpUpstreamAuthType;
  readonly token?: string | null;
  readonly headerName?: string;
  readonly enabled?: boolean;
}

export interface SessionResumeRecord {
  readonly pid: number | null;
  readonly time: number | null;
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly receivedAt: number;
  readonly safeDisplayCommand: string;
}

export interface ResumeTrustEvaluation {
  readonly trusted: boolean;
  readonly filteredArgv: readonly string[] | null;
  readonly cwd: string | null;
  readonly reason: string;
  readonly ruleName?: string;
}

export interface SessionResumeStatusResponse {
  readonly ok: true;
  readonly sessionId: string;
  readonly record: SessionResumeRecord | null;
  readonly trustEvaluation: ResumeTrustEvaluation | null;
  readonly tokenActive: boolean;
  readonly tokenRedacted: string | null;
}

export type SessionResumeExecuteOutcome =
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly resumed: true;
      readonly command: string;
      readonly safeDisplayCommand: string;
      readonly pid: number | null;
    }
  | { readonly ok: false; readonly error: string };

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

export interface RexStatusResponse {
  readonly ok: true;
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

export interface RexSessionsResponse {
  readonly ok: true;
  readonly available: boolean;
  readonly running: boolean;
  readonly binaryPath: string | null;
  readonly sessions: readonly RexSessionSummary[];
  readonly error?: string;
}

export interface RexCaptureBlockResponse {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly blockId: string;
  readonly text: string;
  readonly error?: string;
}

export type KeepAwakeOutcome =
  | { readonly ok: true; readonly keepAwake: KeepAwakeStatus }
  | { readonly ok: false; readonly error: string; readonly status?: number; readonly code?: string };

export type SoftCloseSessionOutcome =
  | {
      readonly ok: true;
      readonly sessionId: string;
      readonly pendingClose: boolean;
      readonly undoClose: UndoCloseEntry | null;
    }
  | { readonly ok: false; readonly error: string; readonly status?: number; readonly code?: string };

export type McpUpstreamMutationOutcome =
  | { readonly ok: true; readonly upstream: McpUpstreamPublicRecord }
  | { readonly ok: false; readonly error: string; readonly status?: number; readonly code?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNum(raw: Record<string, unknown>, key: string, fallback = 0): number {
  const value = raw[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readNullableNum(raw: Record<string, unknown>, key: string): number | null {
  const value = raw[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readStr(raw: Record<string, unknown>, key: string, fallback = ""): string {
  const value = raw[key];
  return typeof value === "string" ? value : fallback;
}

function readNullableStr(raw: Record<string, unknown>, key: string): string | null {
  const value = raw[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readStrArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function parsePromptCacheState(raw: unknown): PromptCacheState {
  if (raw === "warm" || raw === "cooling" || raw === "cold" || raw === "unknown") {
    return raw;
  }
  return "unknown";
}

export function parseSessionPromptCache(raw: unknown): SessionPromptCacheStatus | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    state: parsePromptCacheState(raw.state),
    ttlMs: Math.max(0, readNum(raw, "ttlMs", 300_000)),
    remainingMs: Math.max(0, readNum(raw, "remainingMs", 0)),
    remainingSec: Math.max(0, readNum(raw, "remainingSec", 0)),
    expiresAt: readNullableNum(raw, "expiresAt"),
    lastActivityAt: readNullableNum(raw, "lastActivityAt"),
    coolingThresholdMs: Math.max(0, readNum(raw, "coolingThresholdMs", 120_000)),
    estimatedContextTokens: Math.max(0, readNum(raw, "estimatedContextTokens", 0)),
    coldRebuildWarning: readNullableStr(raw, "coldRebuildWarning"),
    estimatedColdCostUsd: readNullableNum(raw, "estimatedColdCostUsd"),
  };
}

export function parseDevServerEntry(raw: unknown): DevServerEntry | null {
  if (!isRecord(raw)) return null;
  const port = readNum(raw, "port", 0);
  const url = readStr(raw, "url").trim();
  if (port < 1 || port > 65535 || !url) return null;
  return {
    port,
    url,
    tailscaleUrl: readNullableStr(raw, "tailscaleUrl"),
    proxyPath: readNullableStr(raw, "proxyPath"),
    command: readStr(raw, "command"),
    pid: Math.max(0, readNum(raw, "pid", 0)),
  };
}

export function parseDevServerList(raw: unknown): readonly DevServerEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseDevServerEntry)
    .filter((entry): entry is DevServerEntry => entry !== null);
}

function parseAlwaysResumeStatus(raw: unknown): AlwaysResumeStatus {
  if (
    raw === "idle" ||
    raw === "watching" ||
    raw === "scheduled" ||
    raw === "resuming" ||
    raw === "exhausted"
  ) {
    return raw;
  }
  return "idle";
}

export function parseAlwaysResumeState(raw: unknown): AlwaysResumeState | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    enabled: raw.enabled === true,
    status: parseAlwaysResumeStatus(raw.status),
    reason: readNullableStr(raw, "reason"),
    nextAttemptAt: readNullableNum(raw, "nextAttemptAt"),
    attempts: Math.max(0, readNum(raw, "attempts", 0)),
    maxAttempts: Math.max(1, readNum(raw, "maxAttempts", 5)),
    lastTriggerAt: readNullableNum(raw, "lastTriggerAt"),
    lastResumedAt: readNullableNum(raw, "lastResumedAt"),
  };
}

function parseChildAlertKind(raw: unknown): ChildAlertKind | undefined {
  if (raw === "permission" || raw === "question" || raw === "auth") return raw;
  return undefined;
}

export function parseChildAlertRecord(raw: unknown): ChildAlertRecord | null {
  if (!isRecord(raw)) return null;
  const childSessionId = readStr(raw, "childSessionId").trim();
  if (!childSessionId) return null;
  const state: ChildAlertState = raw.state === "error" ? "error" : "blocked";
  const kind = parseChildAlertKind(raw.kind);
  const approvalId = readStr(raw, "approvalId").trim();
  return {
    childSessionId,
    state,
    ...(kind ? { kind } : {}),
    title: readStr(raw, "title", state === "error" ? "Child error" : "Child blocked"),
    message: readStr(raw, "message"),
    ...(approvalId ? { approvalId } : {}),
  };
}

export function parseChildAlertList(raw: unknown): readonly ChildAlertRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseChildAlertRecord)
    .filter((item): item is ChildAlertRecord => item !== null);
}

export function parseUndoCloseEntry(raw: unknown): UndoCloseEntry | null {
  if (!isRecord(raw)) return null;
  const sessionId = readStr(raw, "sessionId").trim();
  if (!sessionId) return null;
  return {
    sessionId,
    projectId: readStr(raw, "projectId"),
    harness: readStr(raw, "harness", "shell"),
    branch: readNullableStr(raw, "branch"),
    closedAt: readNum(raw, "closedAt", 0),
    expiresAt: readNum(raw, "expiresAt", 0),
    graceSec: Math.max(0, readNum(raw, "graceSec", 60)),
    ptyAlive: raw.ptyAlive === true,
  };
}

export function parseUndoCloseBuffer(raw: unknown): readonly UndoCloseEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseUndoCloseEntry)
    .filter((entry): entry is UndoCloseEntry => entry !== null);
}

export function parseKeepAwakeStatus(raw: unknown): KeepAwakeStatus | undefined {
  if (!isRecord(raw)) return undefined;
  return {
    enabled: raw.enabled === true,
    supported: raw.supported === true,
    active: raw.active === true,
    pid: readNullableNum(raw, "pid"),
    reason: readNullableStr(raw, "reason"),
    workingSessions: Math.max(0, readNum(raw, "workingSessions", 0)),
    activeWaits: Math.max(0, readNum(raw, "activeWaits", 0)),
    since: readNullableNum(raw, "since"),
  };
}

export function parseSessionControlMeta(raw: unknown): SessionControlMeta | undefined {
  if (!isRecord(raw)) return undefined;
  const viewerCount = readNullableNum(raw, "viewerCount");
  if (viewerCount === null) return undefined;
  return { viewerCount: Math.max(0, viewerCount) };
}

export function normalizeMcpUpstreamAuthType(raw: unknown): McpUpstreamAuthType {
  if (raw === "none" || raw === "bearer" || raw === "oauth" || raw === "header") return raw;
  return "none";
}

export function parseMcpUpstreamPublicRecord(raw: unknown): McpUpstreamPublicRecord | null {
  if (!isRecord(raw)) return null;
  const name = readStr(raw, "name").trim();
  const targetUrl = readStr(raw, "targetUrl").trim();
  if (!name || !targetUrl) return null;
  return {
    name,
    targetUrl,
    authType: normalizeMcpUpstreamAuthType(raw.authType),
    headerName: readStr(raw, "headerName", "Authorization"),
    hasSecret: raw.hasSecret === true,
    secretRedacted: readNullableStr(raw, "secretRedacted"),
    proxyPath: readStr(raw, "proxyPath", `/mcp/up/${encodeURIComponent(name)}`),
    proxyUrl: readStr(raw, "proxyUrl"),
    enabled: raw.enabled !== false,
    customHeaderNames: readStrArray(raw.customHeaderNames),
    createdAt: readNum(raw, "createdAt", 0),
    updatedAt: readNum(raw, "updatedAt", 0),
    lastProxiedAt: readNullableNum(raw, "lastProxiedAt"),
    requestCount: Math.max(0, readNum(raw, "requestCount", 0)),
  };
}

export function parseMcpUpstreamsList(raw: unknown): readonly McpUpstreamPublicRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(parseMcpUpstreamPublicRecord)
    .filter((entry): entry is McpUpstreamPublicRecord => entry !== null);
}

export function parseSessionResumeStatus(raw: unknown): SessionResumeStatusResponse | null {
  if (!isRecord(raw)) return null;
  const sessionId = readStr(raw, "sessionId").trim();
  if (!sessionId) return null;
  let record: SessionResumeRecord | null = null;
  if (isRecord(raw.record)) {
    const rec = raw.record;
    const cwd = readStr(rec, "cwd").trim();
    record = {
      pid: readNullableNum(rec, "pid"),
      time: readNullableNum(rec, "time"),
      argv: readStrArray(rec.argv),
      ...(cwd ? { cwd } : {}),
      receivedAt: readNum(rec, "receivedAt", 0),
      safeDisplayCommand: readStr(rec, "safeDisplayCommand"),
    };
  }
  let trustEvaluation: ResumeTrustEvaluation | null = null;
  if (isRecord(raw.trustEvaluation)) {
    const te = raw.trustEvaluation;
    const ruleName = readStr(te, "ruleName").trim();
    trustEvaluation = {
      trusted: te.trusted === true,
      filteredArgv: Array.isArray(te.filteredArgv) ? readStrArray(te.filteredArgv) : null,
      cwd: readNullableStr(te, "cwd"),
      reason: readStr(te, "reason"),
      ...(ruleName ? { ruleName } : {}),
    };
  }
  return {
    ok: true,
    sessionId,
    record,
    trustEvaluation,
    tokenActive: raw.tokenActive === true,
    tokenRedacted: readNullableStr(raw, "tokenRedacted"),
  };
}

function parseRexBlockSummary(raw: unknown): RexBlockSummary | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw, "id").trim();
  if (!id) return null;
  const kind = readStr(raw, "kind").trim();
  const title = readStr(raw, "title").trim();
  const cwd = readStr(raw, "cwd").trim();
  const status = readStr(raw, "status").trim();
  return {
    id,
    ...(kind ? { kind } : {}),
    ...(title ? { title } : {}),
    ...(cwd ? { cwd } : {}),
    ...(status ? { status } : {}),
  };
}

function parseRexSessionSummary(raw: unknown): RexSessionSummary | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw, "id").trim();
  if (!id) return null;
  const blocks = Array.isArray(raw.blocks)
    ? raw.blocks
        .map(parseRexBlockSummary)
        .filter((item): item is RexBlockSummary => item !== null)
    : [];
  const cwd = readStr(raw, "cwd").trim();
  const status = readStr(raw, "status").trim();
  const createdAt = readStr(raw, "createdAt").trim();
  const updatedAt = readStr(raw, "updatedAt").trim();
  return {
    id,
    label: readStr(raw, "label", id),
    ...(cwd ? { cwd } : {}),
    ...(status ? { status } : {}),
    blockCount: Math.max(blocks.length, readNum(raw, "blockCount", blocks.length)),
    blocks,
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function parseRexStatusResponse(raw: unknown): RexStatusResponse | null {
  if (!isRecord(raw)) return null;
  const version = readStr(raw, "version").trim();
  const apiRevision = readNullableNum(raw, "apiRevision");
  const sessionCount = readNullableNum(raw, "sessionCount");
  const endpoint = readStr(raw, "endpoint").trim();
  const tailscaleState = readStr(raw, "tailscaleState").trim();
  const error = readStr(raw, "error").trim();
  return {
    ok: true,
    available: raw.available === true,
    running: raw.running === true,
    binaryPath: readNullableStr(raw, "binaryPath"),
    ...(version ? { version } : {}),
    ...(apiRevision !== null ? { apiRevision } : {}),
    ...(sessionCount !== null ? { sessionCount } : {}),
    ...(endpoint ? { endpoint } : {}),
    ...(tailscaleState ? { tailscaleState } : {}),
    ...(error ? { error } : {}),
  };
}

export function parseRexSessionsResponse(raw: unknown): RexSessionsResponse | null {
  if (!isRecord(raw)) return null;
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .map(parseRexSessionSummary)
        .filter((item): item is RexSessionSummary => item !== null)
    : [];
  const error = readStr(raw, "error").trim();
  return {
    ok: true,
    available: raw.available === true,
    running: raw.running === true,
    binaryPath: readNullableStr(raw, "binaryPath"),
    sessions,
    ...(error ? { error } : {}),
  };
}

export function parseRexCaptureBlockResponse(raw: unknown): RexCaptureBlockResponse | null {
  if (!isRecord(raw)) return null;
  const error = readStr(raw, "error").trim();
  return {
    ok: raw.ok === true,
    available: raw.available === true,
    running: raw.running === true,
    blockId: readStr(raw, "blockId"),
    text: readStr(raw, "text"),
    ...(error ? { error } : {}),
  };
}

export function computeLivePromptCache(
  cache: SessionPromptCacheStatus,
  nowMs: number,
): { readonly state: PromptCacheState; readonly remainingSec: number } {
  if (cache.state === "unknown") {
    return { state: "unknown", remainingSec: 0 };
  }
  if (cache.expiresAt !== null && Number.isFinite(cache.expiresAt)) {
    const remainingMs = Math.max(0, cache.expiresAt - nowMs);
    const remainingSec = Math.ceil(remainingMs / 1000);
    if (remainingMs <= 0) return { state: "cold", remainingSec: 0 };
    if (remainingMs <= cache.coolingThresholdMs) {
      return { state: "cooling", remainingSec };
    }
    return { state: "warm", remainingSec };
  }
  const sec = Math.max(0, Math.round(cache.remainingSec));
  return { state: cache.state, remainingSec: sec };
}

export function formatCountdownSec(totalSec: number): string {
  const safe = Number.isFinite(totalSec) ? Math.max(0, Math.floor(totalSec)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function formatColdCostUsd(usd: number | null): string | null {
  if (usd === null || !Number.isFinite(usd) || usd <= 0) return null;
  if (usd < 0.01) return "<$0.01";
  return `~$${usd.toFixed(2)}`;
}

export function formatDevServerShortCommand(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return "";
  const firstToken = trimmed.split(/\s+/)[0] ?? "";
  const base = firstToken.split("/").pop() ?? firstToken;
  return base.slice(0, 18);
}

export function resolveSafeHttpHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("/")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.toString();
    return null;
  } catch {
    return null;
  }
}
