// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export type AgentStatusState = "idle" | "working" | "done" | "blocked" | "error";
export type AgentStatusKind = "permission" | "question" | "auth";

export interface AgentStatusRecord {
  readonly state: AgentStatusState;
  readonly kind?: AgentStatusKind;
  readonly progress?: number;
  readonly app: string;
  readonly title: string;
  readonly msg: string;
}

export interface SessionStatusSnapshot {
  readonly sessionId: string;
  readonly projectId?: string;
  readonly state: AgentStatusState;
  readonly kind?: AgentStatusKind;
  readonly progress?: number;
  readonly app: string;
  readonly title: string;
  readonly msg: string;
  readonly turn: number;
  readonly reported: boolean;
  readonly source: "osc7501" | "structured" | "heuristic" | "default";
  readonly updatedAt: number;
  readonly records: Readonly<Record<string, AgentStatusRecord>>;
}

export type ApprovalSource = "structured" | "osc7501" | "pty_heuristic";
export type ApprovalKind = "permission" | "question" | "auth";
export type ApprovalDecision = "approve" | "deny" | "answer";

export interface PendingApprovalRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly source: ApprovalSource;
  readonly kind: ApprovalKind;
  readonly title: string;
  readonly message: string;
  readonly toolName?: string;
  readonly commandPreview?: string;
  readonly options?: readonly string[];
  readonly requestId?: string;
  readonly createdAt: number;
}

export interface SessionPutRequest {
  readonly text: string;
  readonly submit?: boolean;
  readonly from?: string | null;
}

export interface SessionPeekResponse {
  readonly ok: true;
  readonly sessionId: string;
  readonly status: SessionStatusSnapshot;
  readonly output: string;
  readonly pendingApprovals: readonly PendingApprovalRecord[];
}

export interface ApprovalRespondRequest {
  readonly approvalId?: string;
  readonly decision: ApprovalDecision;
  readonly feedback?: string;
  readonly answers?: Readonly<Record<string, string>>;
}

export type DiffFileStatusCode =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "copied"
  | "untracked"
  | "unmerged";

export type DiffFileAction = "stage" | "unstage" | "revert";

export interface DiffReviewFile {
  readonly path: string;
  readonly status: DiffFileStatusCode;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly binary: boolean;
  readonly truncated: boolean;
  readonly diff: string;
  readonly hunks: readonly string[];
}

export interface ProjectDiffFilesResponse {
  readonly ok: true;
  readonly projectId: string;
  readonly isRepo: boolean;
  readonly branch: string;
  readonly files: readonly DiffReviewFile[];
}

export type DiffFileActionOutcome =
  | { readonly ok: true; readonly path: string; readonly action: DiffFileAction; readonly files: readonly DiffReviewFile[] }
  | { readonly ok: false; readonly error: string };

export interface CheckpointRestoreRequest {
  readonly force?: boolean;
  readonly rollbackConversation?: boolean;
}

export type VoiceEngineMode = "native" | "hex-local" | "bluebox";

export interface VoiceCleanupRule {
  readonly find: string;
  readonly replace: string;
  readonly scope?: string;
}

export interface VoiceHistoryEntry {
  readonly id: string;
  readonly text: string;
  readonly rawText: string;
  readonly engine: string;
  readonly appOrProject: string;
  readonly durationMs: number;
  readonly createdAt: number;
}

export interface VoiceEngineConfigResponse {
  readonly ok: true;
  readonly engine: VoiceEngineMode;
  readonly model: string;
  readonly vocabulary: readonly string[];
  readonly cleanupRules: readonly VoiceCleanupRule[];
  readonly hexAvailable: boolean;
  readonly hexPath: string | null;
  readonly blueboxUrl?: string;
}

export interface VoiceEngineConfigPatch {
  readonly engine?: VoiceEngineMode;
  readonly model?: string;
  readonly vocabulary?: readonly string[];
  readonly cleanupRules?: readonly VoiceCleanupRule[];
}

export type VoiceHistoryRecordOutcome =
  | { readonly ok: true; readonly entry: VoiceHistoryEntry }
  | { readonly ok: false; readonly error: string };

export const AGENT_STATE_PRIORITY: Readonly<Record<AgentStatusState, number>> = {
  blocked: 0,
  error: 1,
  working: 2,
  done: 3,
  idle: 4,
};

export function sortAgentStatuses(
  agents: readonly SessionStatusSnapshot[],
): readonly SessionStatusSnapshot[] {
  return [...agents].sort((a, b) => {
    const rankDiff = AGENT_STATE_PRIORITY[a.state] - AGENT_STATE_PRIORITY[b.state];
    if (rankDiff !== 0) return rankDiff;
    return b.updatedAt - a.updatedAt;
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asAgentState(value: unknown): AgentStatusState {
  if (
    value === "blocked" ||
    value === "error" ||
    value === "working" ||
    value === "done" ||
    value === "idle"
  ) {
    return value;
  }
  return "idle";
}

function asAgentKind(value: unknown): AgentStatusKind | undefined {
  if (value === "permission" || value === "question" || value === "auth") {
    return value;
  }
  return undefined;
}

export function parseSessionStatusSnapshot(raw: unknown): SessionStatusSnapshot | null {
  if (!isObject(raw) || typeof raw.sessionId !== "string" || raw.sessionId.length === 0) {
    return null;
  }
  const kind = asAgentKind(raw.kind);
  const progress =
    typeof raw.progress === "number" && Number.isFinite(raw.progress) ? raw.progress : undefined;
  const source =
    raw.source === "osc7501" ||
    raw.source === "structured" ||
    raw.source === "heuristic" ||
    raw.source === "default"
      ? raw.source
      : "default";
  const records: Record<string, AgentStatusRecord> = {};
  if (isObject(raw.records)) {
    for (const [key, val] of Object.entries(raw.records)) {
      if (!isObject(val)) continue;
      const recKind = asAgentKind(val.kind);
      const recProgress =
        typeof val.progress === "number" && Number.isFinite(val.progress)
          ? val.progress
          : undefined;
      records[key] = {
        state: asAgentState(val.state),
        ...(recKind ? { kind: recKind } : {}),
        ...(recProgress !== undefined ? { progress: recProgress } : {}),
        app: typeof val.app === "string" ? val.app : "",
        title: typeof val.title === "string" ? val.title : "",
        msg: typeof val.msg === "string" ? val.msg : "",
      };
    }
  }
  return {
    sessionId: raw.sessionId,
    ...(typeof raw.projectId === "string" && raw.projectId.length > 0
      ? { projectId: raw.projectId }
      : {}),
    state: asAgentState(raw.state),
    ...(kind ? { kind } : {}),
    ...(progress !== undefined ? { progress } : {}),
    app: typeof raw.app === "string" ? raw.app : "",
    title: typeof raw.title === "string" ? raw.title : "",
    msg: typeof raw.msg === "string" ? raw.msg : "",
    turn: typeof raw.turn === "number" && Number.isFinite(raw.turn) ? raw.turn : 0,
    reported: raw.reported === true,
    source,
    updatedAt:
      typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
    records,
  };
}

export function parsePendingApprovalRecord(raw: unknown): PendingApprovalRecord | null {
  if (
    !isObject(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.sessionId !== "string" ||
    raw.id.length === 0 ||
    raw.sessionId.length === 0
  ) {
    return null;
  }
  const source: ApprovalSource =
    raw.source === "structured" || raw.source === "osc7501" || raw.source === "pty_heuristic"
      ? raw.source
      : "pty_heuristic";
  const kind: ApprovalKind = asAgentKind(raw.kind) ?? "permission";
  const options = Array.isArray(raw.options)
    ? raw.options.filter((v): v is string => typeof v === "string")
    : undefined;
  return {
    id: raw.id,
    sessionId: raw.sessionId,
    projectId: typeof raw.projectId === "string" ? raw.projectId : "",
    source,
    kind,
    title: typeof raw.title === "string" && raw.title.length > 0 ? raw.title : "Approval required",
    message: typeof raw.message === "string" ? raw.message : "",
    ...(typeof raw.toolName === "string" && raw.toolName.length > 0
      ? { toolName: raw.toolName }
      : {}),
    ...(typeof raw.commandPreview === "string" && raw.commandPreview.length > 0
      ? { commandPreview: raw.commandPreview }
      : {}),
    ...(options && options.length > 0 ? { options } : {}),
    ...(typeof raw.requestId === "string" && raw.requestId.length > 0
      ? { requestId: raw.requestId }
      : {}),
    createdAt:
      typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  };
}

export function parseDiffReviewFile(raw: unknown): DiffReviewFile | null {
  if (!isObject(raw) || typeof raw.path !== "string" || raw.path.length === 0) return null;
  const status: DiffFileStatusCode =
    raw.status === "modified" ||
    raw.status === "added" ||
    raw.status === "deleted" ||
    raw.status === "renamed" ||
    raw.status === "copied" ||
    raw.status === "untracked" ||
    raw.status === "unmerged"
      ? raw.status
      : "modified";
  const hunks = Array.isArray(raw.hunks)
    ? raw.hunks.filter((h): h is string => typeof h === "string")
    : [];
  return {
    path: raw.path,
    status,
    staged: raw.staged === true,
    unstaged: raw.unstaged === true,
    additions: typeof raw.additions === "number" && Number.isFinite(raw.additions) ? raw.additions : 0,
    deletions: typeof raw.deletions === "number" && Number.isFinite(raw.deletions) ? raw.deletions : 0,
    binary: raw.binary === true,
    truncated: raw.truncated === true,
    diff: typeof raw.diff === "string" ? raw.diff : "",
    hunks,
  };
}

export function parseVoiceEngineConfig(raw: unknown): VoiceEngineConfigResponse | null {
  if (!isObject(raw)) return null;
  const engine: VoiceEngineMode =
    raw.engine === "native" || raw.engine === "hex-local" || raw.engine === "bluebox"
      ? raw.engine
      : "native";
  const vocabulary = Array.isArray(raw.vocabulary)
    ? raw.vocabulary.filter((v): v is string => typeof v === "string")
    : [];
  const cleanupRules: VoiceCleanupRule[] = [];
  if (Array.isArray(raw.cleanupRules)) {
    for (const item of raw.cleanupRules) {
      if (!isObject(item)) continue;
      if (typeof item.find === "string" && typeof item.replace === "string") {
        cleanupRules.push({
          find: item.find,
          replace: item.replace,
          ...(typeof item.scope === "string" ? { scope: item.scope } : {}),
        });
      }
    }
  }
  return {
    ok: true,
    engine,
    model: typeof raw.model === "string" ? raw.model : "whisper-large-v3-turbo",
    vocabulary,
    cleanupRules,
    hexAvailable: raw.hexAvailable === true,
    hexPath: typeof raw.hexPath === "string" ? raw.hexPath : null,
    ...(typeof raw.blueboxUrl === "string" ? { blueboxUrl: raw.blueboxUrl } : {}),
  };
}

export function parseVoiceHistoryEntry(raw: unknown): VoiceHistoryEntry | null {
  if (!isObject(raw) || typeof raw.id !== "string" || typeof raw.text !== "string") return null;
  return {
    id: raw.id,
    text: raw.text,
    rawText: typeof raw.rawText === "string" ? raw.rawText : raw.text,
    engine: typeof raw.engine === "string" ? raw.engine : "native",
    appOrProject: typeof raw.appOrProject === "string" ? raw.appOrProject : "",
    durationMs:
      typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) ? raw.durationMs : 0,
    createdAt:
      typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : 0,
  };
}
