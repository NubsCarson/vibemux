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

export interface RemoteTailscaleStatus {
  readonly installed: boolean;
  readonly running: boolean;
  readonly reachable: boolean;
  readonly binaryPath: string | null;
  readonly backendState: string | null;
  readonly magicDnsEnabled: boolean;
  readonly magicDnsName: string | null;
  readonly tailnetName: string | null;
  readonly hostName: string | null;
  readonly ipv4: string | null;
  readonly ipv6: string | null;
  readonly daemonUrl: string | null;
  readonly error?: string;
}

export interface RemoteScreenSharingStatus {
  readonly applicable: boolean;
  readonly ready: boolean;
  readonly port: number;
  readonly portOpen: boolean;
  readonly launchdLoaded: boolean;
  readonly processRunning: boolean;
  readonly tailscaleVncUrl: string | null;
  readonly magicDnsVncUrl: string | null;
  readonly configuredUrl: string | null;
}

export interface RemoteNoVncStatus {
  readonly websockifyAvailable: boolean;
  readonly websockifyPath: string | null;
  readonly novncAvailable: boolean;
  readonly novncWebDir: string | null;
  readonly ready: boolean;
  readonly bindHost: string;
  readonly port: number;
  readonly httpsPort: number;
  readonly loopbackCommand: string;
  readonly tailscaleServeCommand: string;
  readonly tailscaleBoundCommand: string | null;
  readonly loopbackUrl: string;
  readonly tailscaleHttpsUrl: string | null;
  readonly tailscaleHttpUrl: string | null;
}

export interface RemoteKeepAwakeSummary {
  readonly applicable: boolean;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly active: boolean;
  readonly pid: number | null;
  readonly reason: string | null;
  readonly workingSessions: number;
  readonly activeWaits: number;
  readonly caffeinatePath: string | null;
}

export interface RemoteSetupHint {
  readonly id: string;
  readonly severity: "info" | "warn";
  readonly title: string;
  readonly detail: string;
  readonly command?: string;
}

export interface RemoteScreenClientGuide {
  readonly id: "screens5" | "jump_desktop" | "realvnc" | "novnc_pwa";
  readonly name: string;
  readonly protocol: "vnc" | "https";
  readonly url: string | null;
  readonly ready: boolean;
  readonly notes: string;
}

export interface RemoteReadinessStatus {
  readonly ok: true;
  readonly checkedAt: number;
  readonly platform: string;
  readonly daemonPort: number;
  readonly daemonTls: boolean;
  readonly tailscale: RemoteTailscaleStatus;
  readonly screenSharing: RemoteScreenSharingStatus;
  readonly novnc: RemoteNoVncStatus;
  readonly keepAwake: RemoteKeepAwakeSummary;
  readonly recommendedDaemonUrl: string;
  readonly recommendedScreenUrl: string | null;
  readonly readyForRemotePhone: boolean;
  readonly readyForScreenControl: boolean;
  readonly clients: readonly RemoteScreenClientGuide[];
  readonly setupHints: readonly RemoteSetupHint[];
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

export function isBlockedScreenHostname(rawHost: string): boolean {
  const cleaned = rawHost.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const bare = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  if (bare.length === 0) return true;
  if (bare === "0" || bare === "0.0.0.0" || bare === "::" || bare === "0:0:0:0:0:0:0:0") return true;
  if (/^(?:0+|0x0+)$/i.test(bare)) return true;
  if (bare === "metadata.google.internal" || bare.endsWith(".internal")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare)) {
    const parts = bare.split(".").map((part) => Number.parseInt(part, 10));
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    return a === 0 || (a === 169 && b === 254) || a >= 224;
  }
  if (bare.includes(":")) {
    if (bare.startsWith("::ffff:")) {
      const rest = bare.slice("::ffff:".length);
      if (rest.includes(".")) return isBlockedScreenHostname(rest);
      const hexParts = rest.split(":");
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0] ?? "", 16);
        const lo = Number.parseInt(hexParts[1] ?? "", 16);
        if (Number.isInteger(hi) && Number.isInteger(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
          return isBlockedScreenHostname(
            `${String((hi >> 8) & 0xff)}.${String(hi & 0xff)}.${String((lo >> 8) & 0xff)}.${String(lo & 0xff)}`,
          );
        }
      }
    }
    const segments = bare.split(":").filter((seg) => seg.length > 0);
    if (segments.every((seg) => /^0+$/.test(seg))) return true;
    const first = Number.parseInt(bare.split(":")[0] || "0", 16);
    return (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  return false;
}

export function resolveSafeScreenHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "vnc:" && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname || isBlockedScreenHostname(parsed.hostname)) return null;
    if (parsed.password.length > 0 || (parsed.protocol !== "vnc:" && parsed.username.length > 0)) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function parseRemoteSetupHint(raw: unknown): RemoteSetupHint | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw, "id").trim();
  const title = readStr(raw, "title").trim();
  const detail = readStr(raw, "detail").trim();
  if (!id || !title || !detail) return null;
  const severity: "info" | "warn" = raw.severity === "warn" ? "warn" : "info";
  const command = readStr(raw, "command").trim();
  return {
    id,
    severity,
    title,
    detail,
    ...(command ? { command } : {}),
  };
}

function parseRemoteScreenClientGuide(raw: unknown): RemoteScreenClientGuide | null {
  if (!isRecord(raw)) return null;
  const rawId = readStr(raw, "id").trim();
  if (
    rawId !== "screens5" &&
    rawId !== "jump_desktop" &&
    rawId !== "realvnc" &&
    rawId !== "novnc_pwa"
  ) {
    return null;
  }
  const name = readStr(raw, "name").trim();
  if (!name) return null;
  return {
    id: rawId,
    name,
    protocol: raw.protocol === "https" ? "https" : "vnc",
    url: resolveSafeScreenHref(readNullableStr(raw, "url")),
    ready: raw.ready === true,
    notes: readStr(raw, "notes"),
  };
}

export function parseRemoteReadinessStatus(raw: unknown): RemoteReadinessStatus | null {
  if (!isRecord(raw)) return null;
  const ts = isRecord(raw.tailscale) ? raw.tailscale : null;
  const screen = isRecord(raw.screenSharing) ? raw.screenSharing : null;
  const novnc = isRecord(raw.novnc) ? raw.novnc : null;
  const ka = isRecord(raw.keepAwake) ? raw.keepAwake : null;
  if (!ts || !screen || !novnc || !ka) return null;

  const tsError = readStr(ts, "error").trim();
  const clients = Array.isArray(raw.clients)
    ? raw.clients
        .map(parseRemoteScreenClientGuide)
        .filter((item): item is RemoteScreenClientGuide => item !== null)
    : [];
  const setupHints = Array.isArray(raw.setupHints)
    ? raw.setupHints
        .map(parseRemoteSetupHint)
        .filter((item): item is RemoteSetupHint => item !== null)
    : [];

  return {
    ok: true,
    checkedAt: readNum(raw, "checkedAt", Date.now()),
    platform: readStr(raw, "platform", "darwin"),
    daemonPort: readNum(raw, "daemonPort", 4390),
    daemonTls: raw.daemonTls === true,
    tailscale: {
      installed: ts.installed === true,
      running: ts.running === true,
      reachable: ts.reachable === true,
      binaryPath: readNullableStr(ts, "binaryPath"),
      backendState: readNullableStr(ts, "backendState"),
      magicDnsEnabled: ts.magicDnsEnabled === true,
      magicDnsName: readNullableStr(ts, "magicDnsName"),
      tailnetName: readNullableStr(ts, "tailnetName"),
      hostName: readNullableStr(ts, "hostName"),
      ipv4: readNullableStr(ts, "ipv4"),
      ipv6: readNullableStr(ts, "ipv6"),
      daemonUrl: resolveSafeHttpHref(readNullableStr(ts, "daemonUrl")),
      ...(tsError ? { error: tsError } : {}),
    },
    screenSharing: {
      applicable: screen.applicable === true,
      ready: screen.ready === true,
      port: readNum(screen, "port", 5900),
      portOpen: screen.portOpen === true,
      launchdLoaded: screen.launchdLoaded === true,
      processRunning: screen.processRunning === true,
      tailscaleVncUrl: resolveSafeScreenHref(readNullableStr(screen, "tailscaleVncUrl")),
      magicDnsVncUrl: resolveSafeScreenHref(readNullableStr(screen, "magicDnsVncUrl")),
      configuredUrl: resolveSafeScreenHref(readNullableStr(screen, "configuredUrl")),
    },
    novnc: {
      websockifyAvailable: novnc.websockifyAvailable === true,
      websockifyPath: readNullableStr(novnc, "websockifyPath"),
      novncAvailable: novnc.novncAvailable === true,
      novncWebDir: readNullableStr(novnc, "novncWebDir"),
      ready: novnc.ready === true,
      bindHost: readStr(novnc, "bindHost", "127.0.0.1"),
      port: readNum(novnc, "port", 6080),
      httpsPort: readNum(novnc, "httpsPort", 6443),
      loopbackCommand: readStr(novnc, "loopbackCommand"),
      tailscaleServeCommand: readStr(novnc, "tailscaleServeCommand"),
      tailscaleBoundCommand: readNullableStr(novnc, "tailscaleBoundCommand"),
      loopbackUrl: readStr(novnc, "loopbackUrl", "http://127.0.0.1:6080/vnc.html"),
      tailscaleHttpsUrl: resolveSafeScreenHref(readNullableStr(novnc, "tailscaleHttpsUrl")),
      tailscaleHttpUrl: resolveSafeScreenHref(readNullableStr(novnc, "tailscaleHttpUrl")),
    },
    keepAwake: {
      applicable: ka.applicable === true,
      supported: ka.supported === true,
      enabled: ka.enabled === true,
      active: ka.active === true,
      pid: readNullableNum(ka, "pid"),
      reason: readNullableStr(ka, "reason"),
      workingSessions: Math.max(0, readNum(ka, "workingSessions", 0)),
      activeWaits: Math.max(0, readNum(ka, "activeWaits", 0)),
      caffeinatePath: readNullableStr(ka, "caffeinatePath"),
    },
    recommendedDaemonUrl: readStr(raw, "recommendedDaemonUrl"),
    recommendedScreenUrl: resolveSafeScreenHref(readNullableStr(raw, "recommendedScreenUrl")),
    readyForRemotePhone: raw.readyForRemotePhone === true,
    readyForScreenControl: raw.readyForScreenControl === true,
    clients,
    setupHints,
  };
}
