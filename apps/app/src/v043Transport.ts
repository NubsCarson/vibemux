// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { type ActionResult, parseActionResult } from "./types.ts";
import { type V2HttpAuthContext } from "./v2Transport.ts";
import {
  type DevServerEntry,
  type KeepAwakeOutcome,
  type McpUpstreamMutationOutcome,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  type RemoteReadinessStatus,
  type RexCaptureBlockResponse,
  type RexSessionsResponse,
  type RexStatusResponse,
  type SessionResumeExecuteOutcome,
  type SessionResumeStatusResponse,
  type SoftCloseSessionOutcome,
  parseDevServerList,
  parseKeepAwakeStatus,
  parseMcpUpstreamPublicRecord,
  parseMcpUpstreamsList,
  parseRemoteReadinessStatus,
  parseRexCaptureBlockResponse,
  parseRexSessionsResponse,
  parseRexStatusResponse,
  parseSessionResumeStatus,
  parseUndoCloseEntry,
} from "./v043Types.ts";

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

function readCode(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const value = (data as Record<string, unknown>).code;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export async function toggleAlwaysResumeHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  enabled: boolean,
  maxAttempts?: number,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/always-resume`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({
        enabled,
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    return parseActionResult(await readJson(response), response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchSessionDevServersHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
): Promise<readonly DevServerEntry[]> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/dev-servers`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return [];
    const data = await readJson(response);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return [];
    return parseDevServerList((data as Record<string, unknown>).devServers);
  } catch {
    return [];
  }
}

export async function toggleKeepAwakeHttp(
  auth: V2HttpAuthContext,
  enabled: boolean,
): Promise<KeepAwakeOutcome> {
  try {
    const response = await fetch("/api/keep-awake", {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({ enabled }),
    });
    const data = await readJson(response);
    const code = readCode(data);
    if (response.status === 401 || (response.status === 403 && code !== "ADMIN_REQUIRED")) {
      auth.clearAuthToken();
    }
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return {
        ok: false,
        status: response.status,
        ...(code ? { code } : {}),
        error: readError(data, `Keep-awake toggle failed (${response.status})`),
      };
    }
    const keepAwake = parseKeepAwakeStatus((data as Record<string, unknown>).keepAwake);
    if (!keepAwake) {
      return { ok: false, error: "Invalid keep-awake status response" };
    }
    return { ok: true, keepAwake };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}

export async function softCloseSessionHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
  options?: { readonly graceSec?: number; readonly immediate?: boolean },
): Promise<SoftCloseSessionOutcome> {
  try {
    const params = new URLSearchParams();
    if (options?.graceSec !== undefined) params.set("graceSec", String(options.graceSec));
    if (options?.immediate === true) params.set("immediate", "true");
    const query = params.toString();
    const url = `/api/sessions/${encodeURIComponent(sessionId)}${query ? `?${query}` : ""}`;
    const response = await fetch(url, {
      method: "DELETE",
      headers: auth.buildHeaders({ accept: "application/json" }),
    });
    const data = await readJson(response);
    const code = readCode(data);
    if (response.status === 401 || (response.status === 403 && code !== "ADMIN_REQUIRED")) {
      auth.clearAuthToken();
    }
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return {
        ok: false,
        status: response.status,
        ...(code ? { code } : {}),
        error: readError(data, `Close session failed (${response.status})`),
      };
    }
    const obj = data as Record<string, unknown>;
    return {
      ok: true,
      sessionId: typeof obj.sessionId === "string" ? obj.sessionId : sessionId,
      pendingClose: obj.pendingClose === true,
      undoClose: parseUndoCloseEntry(obj.undoClose),
    };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}

export async function undoCloseSessionHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/undo-close`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({}),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    return parseActionResult(await readJson(response), response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchMcpUpstreamsHttp(
  auth: V2HttpAuthContext,
): Promise<readonly McpUpstreamPublicRecord[]> {
  try {
    const response = await fetch("/api/mcp/upstreams", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    const data = await readJson(response);
    const code = readCode(data);
    if (response.status === 401 || (response.status === 403 && code !== "ADMIN_REQUIRED")) {
      auth.clearAuthToken();
    }
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return [];
    }
    return parseMcpUpstreamsList((data as Record<string, unknown>).upstreams);
  } catch {
    return [];
  }
}

export async function registerMcpUpstreamHttp(
  auth: V2HttpAuthContext,
  input: McpUpstreamRegisterInput,
): Promise<McpUpstreamMutationOutcome> {
  try {
    const response = await fetch("/api/mcp/upstreams", {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify(input),
    });
    const data = await readJson(response);
    const code = readCode(data);
    if (response.status === 401 || (response.status === 403 && code !== "ADMIN_REQUIRED")) {
      auth.clearAuthToken();
    }
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return {
        ok: false,
        status: response.status,
        ...(code ? { code } : {}),
        error: readError(data, `Failed to register MCP upstream (${response.status})`),
      };
    }
    const upstream = parseMcpUpstreamPublicRecord((data as Record<string, unknown>).upstream);
    if (!upstream) return { ok: false, error: "Invalid MCP upstream response" };
    return { ok: true, upstream };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}

export async function removeMcpUpstreamHttp(
  auth: V2HttpAuthContext,
  name: string,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/mcp/upstreams/${encodeURIComponent(name)}`, {
      method: "DELETE",
      headers: auth.buildHeaders({ accept: "application/json" }),
    });
    const data = await readJson(response);
    const code = readCode(data);
    if (response.status === 401 || (response.status === 403 && code !== "ADMIN_REQUIRED")) {
      auth.clearAuthToken();
    }
    return parseActionResult(data, response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchSessionResumeHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
): Promise<SessionResumeStatusResponse | null> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseSessionResumeStatus(await readJson(response));
  } catch {
    return null;
  }
}

export async function executeSessionResumeHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
): Promise<SessionResumeExecuteOutcome> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/resume/execute`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({}),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const data = await readJson(response);
    if (!response.ok || typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, error: readError(data, `Resume execution failed (${response.status})`) };
    }
    const obj = data as Record<string, unknown>;
    return {
      ok: true,
      sessionId: typeof obj.sessionId === "string" ? obj.sessionId : sessionId,
      resumed: true,
      command: typeof obj.command === "string" ? obj.command : "",
      safeDisplayCommand: typeof obj.safeDisplayCommand === "string" ? obj.safeDisplayCommand : "",
      pid: typeof obj.pid === "number" && Number.isFinite(obj.pid) ? obj.pid : null,
    };
  } catch {
    return { ok: false, error: "Daemon offline" };
  }
}

export async function clearSessionResumeHttp(
  auth: V2HttpAuthContext,
  sessionId: string,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/resume`, {
      method: "DELETE",
      headers: auth.buildHeaders({ accept: "application/json" }),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    return parseActionResult(await readJson(response), response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}

export async function fetchRexStatusHttp(auth: V2HttpAuthContext): Promise<RexStatusResponse | null> {
  try {
    const response = await fetch("/api/rex/status", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseRexStatusResponse(await readJson(response));
  } catch {
    return null;
  }
}

export async function fetchRexSessionsHttp(
  auth: V2HttpAuthContext,
): Promise<RexSessionsResponse | null> {
  try {
    const response = await fetch("/api/rex/sessions", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseRexSessionsResponse(await readJson(response));
  } catch {
    return null;
  }
}

export async function captureRexBlockHttp(
  auth: V2HttpAuthContext,
  blockId: string,
  lines = 80,
): Promise<RexCaptureBlockResponse | null> {
  try {
    const response = await fetch(`/api/rex/blocks/${encodeURIComponent(blockId)}/capture`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({ lines }),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseRexCaptureBlockResponse(await readJson(response));
  } catch {
    return null;
  }
}

export async function fetchRemoteStatusHttp(
  auth: V2HttpAuthContext,
): Promise<RemoteReadinessStatus | null> {
  try {
    const response = await fetch("/api/remote/status", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    if (!response.ok) return null;
    return parseRemoteReadinessStatus(await readJson(response));
  } catch {
    return null;
  }
}

export async function sendToRexBlockHttp(
  auth: V2HttpAuthContext,
  blockId: string,
  text: string,
  submit = true,
): Promise<ActionResult> {
  try {
    const response = await fetch(`/api/rex/blocks/${encodeURIComponent(blockId)}/send`, {
      method: "POST",
      headers: auth.buildHeaders({
        accept: "application/json",
        "content-type": "application/json",
      }),
      body: JSON.stringify({ text, submit }),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    return parseActionResult(await readJson(response), response.ok, response.status);
  } catch {
    return { ok: false, error: "Daemon offline", offline: true };
  }
}
