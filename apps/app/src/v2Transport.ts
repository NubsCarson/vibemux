// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { type ActionResult, parseActionResult } from "./types.ts";
import {
  type ApprovalRespondRequest,
  type CheckpointRestoreRequest,
  type DiffFileAction,
  type DiffFileActionOutcome,
  type DiffReviewFile,
  type PendingApprovalRecord,
  type ProjectDiffFilesResponse,
  type SessionPeekResponse,
  type SessionPutRequest,
  type SessionStatusSnapshot,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceHistoryEntry,
  type VoiceHistoryRecordOutcome,
  parseDiffReviewFile,
  parsePendingApprovalRecord,
  parseSessionStatusSnapshot,
  parseVoiceEngineConfig,
  parseVoiceHistoryEntry,
  sortAgentStatuses,
} from "./v2Types.ts";

export interface V2HttpAuthContext {
  readonly buildHeaders: (extra: Record<string, string>) => Record<string, string>;
  readonly clearAuthToken: () => void;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

function readError(data: unknown, fallback: string): string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return fallback;
  const obj = data as Record<string, unknown>;
  if (typeof obj.error === "string" && obj.error.trim().length > 0) return obj.error.trim();
  if (typeof obj.message === "string" && obj.message.trim().length > 0) return obj.message.trim();
  return fallback;
}

export async function fetchAgentStatusesHttp(
  auth: V2HttpAuthContext,
): Promise<readonly SessionStatusSnapshot[]> {
  try {
    const response = await fetch("/api/agents/status", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return [];
    const data = await readJson(response);
    if (typeof data !== "object" || data === null || !Array.isArray((data as Record<string, unknown>).agents)) {
      return [];
    }
    const parsed = ((data as Record<string, unknown>).agents as unknown[])
      .map(parseSessionStatusSnapshot)
      .filter((item): item is SessionStatusSnapshot => item !== null);
    return sortAgentStatuses(parsed);
  } catch {
    return [];
  }
}

export async function putSessionHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  request: SessionPutRequest,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/put`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify(request),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    return parseActionResult(data, response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function peekSessionHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  maxChars = 4000,
): Promise<SessionPeekResponse | null> {
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/peek?maxChars=${encodeURIComponent(String(maxChars))}`,
      {
        method: "GET",
        headers: auth.buildHeaders({ accept: "application/json" }),
        cache: "no-store",
      },
    );
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    const data = await readJson(response);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    const status = parseSessionStatusSnapshot(obj.status);
    if (!status) return null;
    const pendingApprovals = Array.isArray(obj.pendingApprovals)
      ? obj.pendingApprovals
          .map(parsePendingApprovalRecord)
          .filter((item): item is PendingApprovalRecord => item !== null)
      : [];
    return {
      ok: true,
      sessionId: typeof obj.sessionId === "string" ? obj.sessionId : sessionId,
      status,
      output: typeof obj.output === "string" ? obj.output : "",
      pendingApprovals,
    };
  } catch {
    return null;
  }
}

export async function fetchPendingApprovalsHttp(
  auth: V2HttpAuthContext,
  sessionId?: string,
): Promise<readonly PendingApprovalRecord[]> {
  try {
    const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
    const response = await fetch(`/api/approvals${query}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return [];
    const data = await readJson(response);
    if (
      typeof data !== "object" ||
      data === null ||
      !Array.isArray((data as Record<string, unknown>).approvals)
    ) {
      return [];
    }
    return ((data as Record<string, unknown>).approvals as unknown[])
      .map(parsePendingApprovalRecord)
      .filter((item): item is PendingApprovalRecord => item !== null);
  } catch {
    return [];
  }
}

export async function respondSessionApprovalHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  request: ApprovalRespondRequest,
): Promise<ActionResult> {
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/approvals/respond`,
      {
        method: "POST",
        headers: auth.buildHeaders({
          accept: "application/json",
          "content-type": "application/json",
        }),
        body: JSON.stringify(request),
      },
    );
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    return parseActionResult(data, response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchProjectDiffFilesHttp(
  auth: V2HttpAuthContext,
  projectId: string,
): Promise<ProjectDiffFilesResponse | null> {
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/diff/files`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    const data = await readJson(response);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    const files: DiffReviewFile[] = Array.isArray(obj.files)
      ? obj.files
          .map(parseDiffReviewFile)
          .filter((item): item is DiffReviewFile => item !== null)
      : [];
    return {
      ok: true,
      projectId: typeof obj.projectId === "string" ? obj.projectId : projectId,
      isRepo: obj.isRepo !== false,
      branch: typeof obj.branch === "string" ? obj.branch : "",
      files,
    };
  } catch {
    return null;
  }
}

export async function runProjectDiffFileActionHttp(
  auth: V2HttpAuthContext,
  projectId: string,
  path: string,
  action: DiffFileAction,
): Promise<DiffFileActionOutcome> {
  try {
    const response = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/diff/file-action`,
      {
        method: "POST",
        headers: auth.buildHeaders({
          accept: "application/json",
          "content-type": "application/json",
        }),
        body: JSON.stringify({ path, action }),
      },
    );
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, error: readError(data, `Diff action failed (${response.status})`) };
    }
    const obj = data as Record<string, unknown>;
    const files: DiffReviewFile[] = Array.isArray(obj.files)
      ? obj.files
          .map(parseDiffReviewFile)
          .filter((item): item is DiffReviewFile => item !== null)
      : [];
    return { ok: true, path, action, files };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}

export async function restoreSessionCheckpointHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  checkpointId: string,
  request: CheckpointRestoreRequest = {},
): Promise<ActionResult> {
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
      {
        method: "POST",
        headers: auth.buildHeaders({
          accept: "application/json",
          "content-type": "application/json",
        }),
        body: JSON.stringify(request),
      },
    );
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    return parseActionResult(data, response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchVoiceConfigHttp(
  auth: V2HttpAuthContext,
): Promise<VoiceEngineConfigResponse | null> {
  try {
    const response = await fetch("/api/voice/config", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseVoiceEngineConfig(await readJson(response));
  } catch {
    return null;
  }
}

export async function updateVoiceConfigHttp(
  auth: V2HttpAuthContext,
  patch: VoiceEngineConfigPatch,
): Promise<VoiceEngineConfigResponse | null> {
  try {
    const response = await fetch("/api/voice/config", {
      method: "PATCH",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify(patch),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseVoiceEngineConfig(await readJson(response));
  } catch {
    return null;
  }
}

export async function fetchVoiceHistoryHttp(
  auth: V2HttpAuthContext,
  query?: string,
  limit = 50,
): Promise<readonly VoiceHistoryEntry[]> {
  try {
    const params = new URLSearchParams();
    if (query && query.trim().length > 0) params.set("q", query.trim());
    params.set("limit", String(limit));
    const response = await fetch(`/api/voice/history?${params.toString()}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return [];
    const data = await readJson(response);
    if (
      typeof data !== "object" ||
      data === null ||
      !Array.isArray((data as Record<string, unknown>).history)
    ) {
      return [];
    }
    return ((data as Record<string, unknown>).history as unknown[])
      .map(parseVoiceHistoryEntry)
      .filter((item): item is VoiceHistoryEntry => item !== null);
  } catch {
    return [];
  }
}

export async function recordVoiceHistoryHttp(
  auth: V2HttpAuthContext,
  input: {
    readonly rawText: string;
    readonly engine?: string;
    readonly appOrProject?: string;
    readonly durationMs?: number;
  },
): Promise<VoiceHistoryRecordOutcome> {
  try {
    const response = await fetch("/api/voice/history", {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify(input),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    if (!response.ok || typeof data !== "object" || data === null) {
      return { ok: false, error: readError(data, `Failed to record voice history (${response.status})`) };
    }
    const entry = parseVoiceHistoryEntry((data as Record<string, unknown>).entry);
    if (!entry) return { ok: false, error: "Invalid voice history response" };
    return { ok: true, entry };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}
