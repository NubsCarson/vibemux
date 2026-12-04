// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  AUTH_REQUIRED_REASON,
  DEFAULT_OFFLINE_REASON,
  type GitShipRequest,
  type GitShipStatus,
  type ProjectScript,
  type RunProjectScriptOutcome,
  type SessionApprovalResolveOutcome,
  type SessionApprovalResolveRequest,
  type SessionGitGenerateMessageOutcome,
  type SessionGitShipOutcome,
  type SessionImplementPlanOutcome,
  type SessionInterruptOutcome,
  type SessionSettingsPatch,
  type SessionSettingsUpdateOutcome,
  type SessionSwitchProviderOutcome,
  type SessionSwitchProviderRequest,
  type SessionTurnsResponse,
  parseGitGenerateMessageOutcome,
  parseGitShipOutcome,
  parseGitShipStatusResponse,
  parseProjectScriptsResponse,
  parseRunProjectScriptOutcome,
  parseSessionApprovalResolveOutcome,
  parseSessionImplementPlanOutcome,
  parseSessionInterruptOutcome,
  parseSessionSettingsUpdateOutcome,
  parseSessionSwitchProviderOutcome,
  parseSessionTurnsResponse,
} from "./types.ts";

export interface StructuredHttpAuthContext {
  readonly buildHeaders: (extra: Record<string, string>) => Record<string, string>;
  readonly clearAuthToken: () => void;
}

async function readJsonSafely(
  response: Response,
): Promise<{ readonly isJson: boolean; readonly data: unknown }> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    return { isJson: false, data: null };
  }
  try {
    const data = (await response.json()) as unknown;
    return { isJson: true, data };
  } catch {
    return { isJson: false, data: null };
  }
}

function isAdminRequiredError(data: unknown): boolean {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  return (data as Record<string, unknown>).code === "ADMIN_REQUIRED";
}

function maybeClearAuthForStatus(
  auth: StructuredHttpAuthContext,
  status: number,
  data: unknown,
): boolean {
  if (status === 401) {
    auth.clearAuthToken();
    return true;
  }
  if (status === 403 && !isAdminRequiredError(data)) {
    auth.clearAuthToken();
    return true;
  }
  return false;
}

export async function fetchSessionTurnsHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  limit = 50,
): Promise<SessionTurnsResponse | null> {
  const trimmed = sessionId.trim();
  if (!trimmed) return null;
  const qs = Number.isFinite(limit) && limit > 0 ? `?limit=${encodeURIComponent(String(Math.round(limit)))}` : "";
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/turns${qs}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) return null;
    if (!response.ok || !parsed.isJson) return null;
    return parseSessionTurnsResponse(parsed.data);
  } catch {
    return null;
  }
}

export async function interruptSessionHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
): Promise<SessionInterruptOutcome> {
  const trimmed = sessionId.trim();
  if (!trimmed) return { ok: false, error: "Session id is required" };
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/interrupt`, {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: "{}",
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionInterruptOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function resolveSessionApprovalHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  requestId: string,
  request: SessionApprovalResolveRequest,
): Promise<SessionApprovalResolveOutcome> {
  const trimmedSession = sessionId.trim();
  const trimmedReq = requestId.trim();
  if (!trimmedSession || !trimmedReq) {
    return { ok: false, error: "Session id and approval request id are required" };
  }
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(trimmedSession)}/approvals/${encodeURIComponent(trimmedReq)}`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify({
          ...(request.decision !== undefined ? { decision: request.decision } : {}),
          ...(request.feedback !== undefined ? { feedback: request.feedback } : {}),
          ...(request.answers !== undefined ? { answers: request.answers } : {}),
        }),
      },
    );
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionApprovalResolveOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function updateSessionSettingsHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  patch: SessionSettingsPatch,
): Promise<SessionSettingsUpdateOutcome> {
  const trimmed = sessionId.trim();
  if (!trimmed) return { ok: false, error: "Session id is required" };
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/settings`, {
      method: "PATCH",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        ...(patch.runnerMode !== undefined ? { runnerMode: patch.runnerMode } : {}),
        ...(patch.interactionMode !== undefined ? { interactionMode: patch.interactionMode } : {}),
        ...(patch.permissionMode !== undefined ? { permissionMode: patch.permissionMode } : {}),
        ...(patch.modelId !== undefined ? { modelId: patch.modelId } : {}),
        ...(patch.reasoningEffort !== undefined ? { reasoningEffort: patch.reasoningEffort } : {}),
      }),
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionSettingsUpdateOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function switchSessionProviderHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  request: SessionSwitchProviderRequest,
): Promise<SessionSwitchProviderOutcome> {
  const trimmed = sessionId.trim();
  if (!trimmed) return { ok: false, error: "Session id is required" };
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/switch-provider`, {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        harness: request.harness,
        ...(request.modelId ? { modelId: request.modelId } : {}),
        ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
        ...(request.accountId ? { accountId: request.accountId } : {}),
      }),
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionSwitchProviderOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function implementSessionPlanHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  planId: string,
  target: "same_session" | "new_session" = "same_session",
): Promise<SessionImplementPlanOutcome> {
  const trimmedSession = sessionId.trim();
  const trimmedPlan = planId.trim();
  if (!trimmedSession || !trimmedPlan) {
    return { ok: false, error: "Session id and plan id are required" };
  }
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(trimmedSession)}/plan/${encodeURIComponent(trimmedPlan)}/implement`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify({ target }),
      },
    );
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionImplementPlanOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function fetchGitShipStatusHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
): Promise<GitShipStatus | null> {
  const trimmed = sessionId.trim();
  if (!trimmed) return null;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/git/status`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) return null;
    if (!response.ok || !parsed.isJson) return null;
    return parseGitShipStatusResponse(parsed.data);
  } catch {
    return null;
  }
}

export async function generateGitShipMessageHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  kind: "commit" | "pr" = "commit",
): Promise<SessionGitGenerateMessageOutcome> {
  const trimmed = sessionId.trim();
  if (!trimmed) return { ok: false, error: "Session id is required" };
  try {
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(trimmed)}/git/generate-message`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify({ kind }),
      },
    );
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseGitGenerateMessageOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function runGitShipHttp(
  auth: StructuredHttpAuthContext,
  sessionId: string,
  request: GitShipRequest,
): Promise<SessionGitShipOutcome> {
  const trimmed = sessionId.trim();
  if (!trimmed) return { ok: false, error: "Session id is required" };
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/git/ship`, {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        action: request.action,
        ...(request.expectedBranch ? { expectedBranch: request.expectedBranch } : {}),
        ...(request.remote ? { remote: request.remote } : {}),
        ...(request.createFeatureBranch ? { createFeatureBranch: request.createFeatureBranch } : {}),
        ...(request.commitMessage ? { commitMessage: request.commitMessage } : {}),
        ...(request.prTitle ? { prTitle: request.prTitle } : {}),
        ...(request.prBody ? { prBody: request.prBody } : {}),
        ...(request.prDraft !== undefined ? { prDraft: request.prDraft } : {}),
        ...(request.prBaseBranch ? { prBaseBranch: request.prBaseBranch } : {}),
        ...(request.stageAll !== undefined ? { stageAll: request.stageAll } : {}),
      }),
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseGitShipOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export async function fetchProjectScriptsHttp(
  auth: StructuredHttpAuthContext,
  projectId: string,
): Promise<readonly ProjectScript[]> {
  const trimmed = projectId.trim();
  if (!trimmed) return [];
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(trimmed)}/scripts`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) return [];
    if (!response.ok || !parsed.isJson) return [];
    return parseProjectScriptsResponse(parsed.data);
  } catch {
    return [];
  }
}

export async function saveProjectScriptsHttp(
  auth: StructuredHttpAuthContext,
  projectId: string,
  scripts: readonly ProjectScript[],
): Promise<readonly ProjectScript[] | null> {
  const trimmed = projectId.trim();
  if (!trimmed) return null;
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(trimmed)}/scripts`, {
      method: "PUT",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ scripts }),
    });
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) return null;
    if (!response.ok || !parsed.isJson) return null;
    return parseProjectScriptsResponse(parsed.data);
  } catch {
    return null;
  }
}

export async function runProjectScriptHttp(
  auth: StructuredHttpAuthContext,
  projectId: string,
  scriptId: string,
  sessionId?: string,
): Promise<RunProjectScriptOutcome> {
  const trimmedProject = projectId.trim();
  const trimmedScript = scriptId.trim();
  if (!trimmedProject || !trimmedScript) {
    return { ok: false, error: "Project id and script id are required" };
  }
  try {
    const response = await fetch(
      `/api/projects/${encodeURIComponent(trimmedProject)}/scripts/${encodeURIComponent(trimmedScript)}/run`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify(sessionId ? { sessionId } : {}),
      },
    );
    const parsed = await readJsonSafely(response);
    if (maybeClearAuthForStatus(auth, response.status, parsed.data)) {
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseRunProjectScriptOutcome(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}
