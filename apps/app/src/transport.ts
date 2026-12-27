// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  fetchAgentStatusesHttp,
  fetchPendingApprovalsHttp,
  fetchProjectDiffFilesHttp,
  fetchVoiceConfigHttp,
  fetchVoiceHistoryHttp,
  peekSessionHttp,
  putSessionHttp,
  recordVoiceHistoryHttp,
  respondSessionApprovalHttp,
  restoreSessionCheckpointHttp,
  runProjectDiffFileActionHttp,
  updateVoiceConfigHttp,
} from "./v2Transport.ts";
import {
  captureRexBlockHttp,
  clearSessionResumeHttp,
  executeSessionResumeHttp,
  fetchMcpUpstreamsHttp,
  fetchRemoteStatusHttp,
  fetchRexSessionsHttp,
  fetchRexStatusHttp,
  fetchSessionDevServersHttp,
  fetchSessionResumeHttp,
  registerMcpUpstreamHttp,
  removeMcpUpstreamHttp,
  sendToRexBlockHttp,
  softCloseSessionHttp,
  toggleAlwaysResumeHttp,
  toggleKeepAwakeHttp,
  undoCloseSessionHttp,
} from "./v043Transport.ts";
import {
  fetchGitShipStatusHttp,
  fetchProjectScriptsHttp,
  fetchSessionTurnsHttp,
  generateGitShipMessageHttp,
  implementSessionPlanHttp,
  interruptSessionHttp,
  resolveSessionApprovalHttp,
  runGitShipHttp,
  runProjectScriptHttp,
  saveProjectScriptsHttp,
  switchSessionProviderHttp,
  updateSessionSettingsHttp,
} from "./structuredTransport.ts";
import {
  AUTH_REQUIRED_REASON,
  type ActionResult,
  type AntigravityConversationOutcome,
  type AntigravityCreateRequest,
  type AntigravityUpdateRequest,
  type AttachmentRecord,
  type AttachmentUploadOutcome,
  type AttachmentUploadRequest,
  type ConfigResponse,
  type ConfigUpdateOutcome,
  type ConfigUpdateRequest,
  type ControlPlaneSnapshot,
  type ControlPlaneSseEvent,
  type ControlPlaneTransport,
  type CoordinatorBrainUpdateOutcome,
  type CoordinatorBrainWire,
  type CoordinatorSendOutcome,
  type CoordinatorSendRequest,
  type CoordinatorStatusResponse,
  DEFAULT_OFFLINE_REASON,
  type DiscoveredChatDetail,
  type DiscoveredChatFilter,
  type DiscoveredChatHandoffOutcome,
  type DiscoveredChatResumeOutcome,
  type DiscoveredChatSource,
  type DiscoveredChatsResult,
  type GitDiffScope,
  type ModelConnectionChoice,
  type NodeBootstrapKind,
  type NodeBootstrapScriptOutcome,
  type NodePingOutcome,
  type NodeScreenUpdateOutcome,
  type PairPeerOutcome,
  type PairPeerRequest,
  type PairingCreateOutcome,
  type PairingRedeemOutcome,
  type PermissionMode,
  type PostureUpdateOutcome,
  type PreviewSessionOutcome,
  type PreviewUrlsResponse,
  STRUCTURED_STREAM_EVENT_TYPES,
  type SafetyPosture,
  type SearchHit,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type SessionResizeOutcome,
  type SessionStructuredStreamEvent,
  type SshHostRecord,
  type SshSessionOpenOutcome,
  type StreamChunkEvent,
  type VaultItemDetailOutcome,
  type VaultSearchKindFilter,
  type VaultSearchResponse,
  type VaultStatusResponse,
  type VoiceHealthResponse,
  type VoiceSpeakOutcome,
  type VoiceSpeakRequest,
  type VoiceTranscribeOutcome,
  createOfflineVoiceHealth,
  parseActionResult,
  parseAntigravityConversation,
  parseAttachmentUpload,
  parseCheckpoints,
  parseChunkEvent,
  parseConfigResponse,
  parseConfigUpdate,
  parseCoordinatorBrainUpdate,
  parseCoordinatorSend,
  parseCoordinatorStatus,
  parseDiscoveredChatDetail,
  parseDiscoveredChatHandoff,
  parseDiscoveredChatResume,
  parseDiscoveredChats,
  parseNodeBootstrapScript,
  parseNodePingResponse,
  parseNodeScreenUpdate,
  parsePairPeerResponse,
  parsePairingCreate,
  parsePairingRedeem,
  parsePostureResponse,
  parsePostureUpdate,
  parsePreviewSession,
  parsePreviewUrls,
  parseSearchHits,
  parseSessionAttachmentsList,
  parseSessionDiff,
  parseSessionResize,
  parseSnapshot,
  parseSshHosts,
  parseSshSessionOpen,
  parseStructuredStreamEvent,
  parseVaultItemDetail,
  parseVaultSearch,
  parseVaultStatus,
  parseVoiceHealth,
  parseVoiceList,
  parseVoiceTranscribe,
} from "./types.ts";

const PAIR_TOKEN_STORAGE_KEY = "vibemux_pair_token";

interface HttpAuthContext {
  readonly buildHeaders: (extra: Record<string, string>) => Record<string, string>;
  readonly clearAuthToken: () => void;
}

function readStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.sessionStorage.getItem(PAIR_TOKEN_STORAGE_KEY);
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token && token.length > 0) {
      window.sessionStorage.setItem(PAIR_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(PAIR_TOKEN_STORAGE_KEY);
    }
  } catch {
    return;
  }
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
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

function isBlueboxLoopbackGuardError(data: unknown): boolean {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  return (data as Record<string, unknown>).code === "BLUEBOX_LOOPBACK_ONLY";
}

function readErrorFromJson(data: unknown, fallback: string): string {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return fallback;
  const obj = data as Record<string, unknown>;
  if (typeof obj.error === "string" && obj.error.trim().length > 0) return obj.error.trim();
  if (typeof obj.message === "string" && obj.message.trim().length > 0) return obj.message.trim();
  return fallback;
}

function parseOptionalHeaderNumber(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseSseBlock(block: string): { readonly event: string; readonly data: string } | null {
  const lines = block.split(/\r?\n/);
  let event = "message";
  const dataLines: string[] = [];
  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim() || "message";
    } else if (line.startsWith("data:")) {
      const value = line.slice("data:".length);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

function openFetchSseStream(
  url: string,
  headers: Record<string, string>,
  onFrame: (event: string, data: string) => void,
  onError?: (status?: number) => void,
): () => void {
  if (typeof fetch === "undefined") return () => {};
  const controller = new AbortController();

  void (async () => {
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { ...headers, accept: "text/event-stream" },
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (!response.ok || !response.body) {
        onError?.(response.status);
        return;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const parsed = parseSseBlock(block);
          if (parsed) onFrame(parsed.event, parsed.data);
        }
      }
      if (!controller.signal.aborted) onError?.();
    } catch {
      if (!controller.signal.aborted) onError?.();
    }
  })();

  return () => {
    controller.abort();
  };
}

async function fetchSnapshotHttp(auth: HttpAuthContext): Promise<ControlPlaneSnapshot> {
  try {
    const response = await fetch("/api/snapshot", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { connected: false, authRequired: true, reason: AUTH_REQUIRED_REASON };
    }
    if (!response.ok) return { connected: false, reason: DEFAULT_OFFLINE_REASON };
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseSnapshot(parsed.data) : { connected: false, reason: DEFAULT_OFFLINE_REASON };
  } catch {
    return { connected: false, reason: DEFAULT_OFFLINE_REASON };
  }
}

async function sendActionHttp(
  auth: HttpAuthContext,
  method: "POST" | "DELETE",
  path: string,
  body?: Record<string, unknown>,
): Promise<ActionResult> {
  try {
    const headers = body
      ? auth.buildHeaders({ "content-type": "application/json", accept: "application/json" })
      : auth.buildHeaders({ accept: "application/json" });
    const response = await fetch(path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.status === 401 || response.status === 403) auth.clearAuthToken();
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseActionResult(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function searchArchiveHttp(auth: HttpAuthContext, query: string): Promise<readonly SearchHit[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  try {
    const response = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (!response.ok) return [];
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseSearchHits(parsed.data) : [];
  } catch {
    return [];
  }
}

async function fetchCheckpointsHttp(
  auth: HttpAuthContext,
  sessionId: string,
): Promise<readonly SessionCheckpointRecord[]> {
  if (!sessionId) return [];
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (!response.ok) return [];
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseCheckpoints(parsed.data) : [];
  } catch {
    return [];
  }
}

async function fetchDiffHttp(
  auth: HttpAuthContext,
  sessionId: string,
  fromTurn?: number,
  toTurn?: number,
  scope?: GitDiffScope,
): Promise<SessionDiffResult | null> {
  if (!sessionId) return null;
  const params = new URLSearchParams();
  if (scope) params.set("scope", scope);
  if (fromTurn !== undefined) params.set("from", String(fromTurn));
  if (toTurn !== undefined) params.set("to", String(toTurn));
  const qs = params.toString();
  const url = `/api/sessions/${encodeURIComponent(sessionId)}/diff${qs ? `?${qs}` : ""}`;
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseSessionDiff(parsed.data) : null;
  } catch {
    return null;
  }
}

async function createPairingHttp(
  auth: HttpAuthContext,
  baseUrl?: string,
): Promise<PairingCreateOutcome> {
  const trimmedBaseUrl = baseUrl?.trim();
  try {
    const response = await fetch("/api/pair/create", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify(trimmedBaseUrl ? { baseUrl: trimmedBaseUrl } : {}),
    });
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) return { ok: false, error: DEFAULT_OFFLINE_REASON };
    const action = parseActionResult(parsed.data, response.ok, response.status);
    if (!action.ok) return { ok: false, error: action.error ?? "Pairing creation rejected" };
    const pairing = parsePairingCreate(parsed.data);
    return pairing ? { ok: true, pairing } : { ok: false, error: "Invalid pairing QR payload" };
  } catch {
    return { ok: false, error: DEFAULT_OFFLINE_REASON };
  }
}

async function redeemPairingHttp(code: string): Promise<PairingRedeemOutcome> {
  try {
    const response = await fetch("/api/pair/redeem", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, label: "mobile-pwa" }),
    });
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) return { ok: false, error: DEFAULT_OFFLINE_REASON };
    const action = parseActionResult(parsed.data, response.ok, response.status);
    if (!action.ok) return { ok: false, error: action.error ?? "Pairing code rejected" };
    const redeemed = parsePairingRedeem(parsed.data);
    return redeemed ? { ok: true, redeemed } : { ok: false, error: "Invalid pairing token response" };
  } catch {
    return { ok: false, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchVoiceHealthHttp(auth: HttpAuthContext): Promise<VoiceHealthResponse> {
  try {
    const response = await fetch("/api/voice/health", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    const parsed = await readJsonSafely(response);
    if (response.status === 401) {
      auth.clearAuthToken();
      return createOfflineVoiceHealth(AUTH_REQUIRED_REASON);
    }
    if (response.status === 403) {
      if (parsed.isJson && isBlueboxLoopbackGuardError(parsed.data)) {
        return createOfflineVoiceHealth(
          readErrorFromJson(parsed.data, "Bluebox URL must be loopback-only"),
        );
      }
      auth.clearAuthToken();
      return createOfflineVoiceHealth(AUTH_REQUIRED_REASON);
    }
    if (!response.ok || !parsed.isJson) return createOfflineVoiceHealth(DEFAULT_OFFLINE_REASON);
    const health = parseVoiceHealth(parsed.data);
    if (health.available && health.voices.length === 0) {
      try {
        const voicesRes = await fetch("/api/voice/voices", {
          method: "GET",
          headers: auth.buildHeaders({ accept: "application/json" }),
          cache: "no-store",
        });
        if (voicesRes.ok) {
          const voicesParsed = await readJsonSafely(voicesRes);
          if (voicesParsed.isJson) {
            const voices = parseVoiceList(voicesParsed.data);
            if (voices.length > 0) return { ...health, voices };
          }
        }
      } catch {
        return health;
      }
    }
    return health;
  } catch {
    return createOfflineVoiceHealth(DEFAULT_OFFLINE_REASON);
  }
}

async function speakVoiceHttp(
  auth: HttpAuthContext,
  request: VoiceSpeakRequest,
): Promise<VoiceSpeakOutcome> {
  try {
    const response = await fetch("/api/voice/speak", {
      method: "POST",
      headers: auth.buildHeaders({
        "content-type": "application/json",
        accept: "audio/wav, application/json",
      }),
      body: JSON.stringify({
        text: request.text,
        ...(request.voiceId ? { voiceId: request.voiceId } : {}),
        ...(request.modelId ? { modelId: request.modelId } : {}),
        ...(request.speed !== undefined ? { speed: request.speed } : {}),
      }),
    });
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("json")) {
      const parsed = await readJsonSafely(response);
      if (response.status === 401) {
        auth.clearAuthToken();
        return { ok: false, status: 401, error: AUTH_REQUIRED_REASON };
      }
      if (response.status === 403 && !isBlueboxLoopbackGuardError(parsed.data)) {
        auth.clearAuthToken();
        return { ok: false, status: 403, error: AUTH_REQUIRED_REASON };
      }
      const action = parseActionResult(parsed.data, response.ok, response.status);
      return {
        ok: false,
        ...(action.offline ? { offline: true } : {}),
        ...(action.status !== undefined ? { status: action.status } : {}),
        error: action.error ?? "Voice synthesis failed",
      };
    }
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    if (!response.ok) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: `Voice synthesis failed (${response.status})`,
      };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) return { ok: false, error: "Voice engine returned empty audio" };
    const engine = response.headers.get("x-vibemux-voice-engine")?.trim() || undefined;
    const voiceId = response.headers.get("x-vibemux-voice-id")?.trim() || undefined;
    const latencyMs = parseOptionalHeaderNumber(response.headers.get("x-vibemux-voice-latency-ms"));
    return {
      ok: true,
      audio: bytes,
      contentType: contentType || "audio/wav",
      ...(engine ? { engine } : {}),
      ...(voiceId ? { voiceId } : {}),
      ...(latencyMs !== undefined ? { latencyMs } : {}),
    };
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function transcribeVoiceHttp(
  auth: HttpAuthContext,
  audioWav: Uint8Array,
  mimeType = "audio/wav",
  engine?: "native" | "hex-local" | "bluebox",
): Promise<VoiceTranscribeOutcome> {
  try {
    const wavCopy = new Uint8Array(audioWav.byteLength);
    wavCopy.set(audioWav);
    const url = engine
      ? `/api/voice/transcribe?engine=${encodeURIComponent(engine)}`
      : "/api/voice/transcribe";
    const response = await fetch(url, {
      method: "POST",
      headers: auth.buildHeaders({
        "content-type": mimeType,
        accept: "application/json",
      }),
      body: new Blob([wavCopy], { type: mimeType }),
    });
    const parsed = await readJsonSafely(response);
    if (response.status === 401) {
      auth.clearAuthToken();
      return { ok: false, status: 401, error: AUTH_REQUIRED_REASON };
    }
    if (response.status === 403) {
      if (parsed.isJson && isBlueboxLoopbackGuardError(parsed.data)) {
        return {
          ok: false,
          status: 403,
          error: readErrorFromJson(parsed.data, "Bluebox URL must be loopback-only"),
        };
      }
      auth.clearAuthToken();
      return { ok: false, status: 403, error: AUTH_REQUIRED_REASON };
    }
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseVoiceTranscribe(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchDiscoveredChatsHttp(
  auth: HttpAuthContext,
  options?: { readonly limit?: number; readonly source?: DiscoveredChatFilter },
): Promise<DiscoveredChatsResult | null> {
  const params = new URLSearchParams();
  params.set("limit", String(options?.limit ?? 40));
  if (options?.source) params.set("source", options.source);
  try {
    const response = await fetch(`/api/chats/discovered?${params.toString()}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseDiscoveredChats(parsed.data) : null;
  } catch {
    return null;
  }
}

async function fetchDiscoveredChatDetailHttp(
  auth: HttpAuthContext,
  source: DiscoveredChatSource,
  id: string,
  maxMessages?: number,
): Promise<DiscoveredChatDetail | null> {
  if (!id) return null;
  const qs = maxMessages !== undefined ? `?maxMessages=${encodeURIComponent(String(maxMessages))}` : "";
  try {
    const response = await fetch(
      `/api/chats/discovered/${encodeURIComponent(source)}/${encodeURIComponent(id)}${qs}`,
      {
        method: "GET",
        headers: auth.buildHeaders({ accept: "application/json" }),
        cache: "no-store",
      },
    );
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseDiscoveredChatDetail(parsed.data) : null;
  } catch {
    return null;
  }
}

async function resumeDiscoveredChatHttp(
  auth: HttpAuthContext,
  source: DiscoveredChatSource,
  id: string,
  options?: { readonly cwd?: string; readonly permissionMode?: PermissionMode },
): Promise<DiscoveredChatResumeOutcome> {
  try {
    const response = await fetch(
      `/api/chats/discovered/${encodeURIComponent(source)}/${encodeURIComponent(id)}/resume`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify({
          ...(options?.cwd ? { cwd: options.cwd } : {}),
          ...(options?.permissionMode ? { permissionMode: options.permissionMode } : {}),
        }),
      },
    );
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseDiscoveredChatResume(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchModelConnectionsHttp(auth: HttpAuthContext): Promise<readonly ModelConnectionChoice[] | null> {
  try {
    const response = await fetch("/api/model-connections", { headers: auth.buildHeaders({ accept: "application/json" }), cache: "no-store" });
    if (!response.ok) return null;
    const { data } = await readJsonSafely(response);
    if (!data || typeof data !== "object" || !("connections" in data) || !Array.isArray(data.connections)) return null;
    return data.connections.flatMap((row: unknown) => {
      if (!row || typeof row !== "object" || !("id" in row) || !("name" in row) || !("modelId" in row)) return [];
      if (typeof row.id !== "string" || typeof row.name !== "string" || typeof row.modelId !== "string") return [];
      return [{ id: row.id, name: row.name, modelId: row.modelId }];
    });
  } catch {
    return null;
  }
}

async function fetchSshHostsHttp(auth: HttpAuthContext): Promise<readonly SshHostRecord[]> {
  try {
    const response = await fetch("/api/devices/ssh-hosts", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return [];
    }
    if (!response.ok) return [];
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseSshHosts(parsed.data) : [];
  } catch {
    return [];
  }
}

async function openSshSessionHttp(
  auth: HttpAuthContext,
  request: { readonly host: string; readonly projectId?: string; readonly command?: string },
): Promise<SshSessionOpenOutcome> {
  try {
    const response = await fetch("/api/devices/ssh-session", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        host: request.host,
        ...(request.projectId ? { projectId: request.projectId } : {}),
        ...(request.command ? { command: request.command } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSshSessionOpen(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchPostureHttp(auth: HttpAuthContext): Promise<SafetyPosture | null> {
  try {
    const response = await fetch("/api/posture", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parsePostureResponse(parsed.data) : null;
  } catch {
    return null;
  }
}

async function updatePostureHttp(
  auth: HttpAuthContext,
  posture: SafetyPosture,
): Promise<PostureUpdateOutcome> {
  try {
    const response = await fetch("/api/posture", {
      method: "PUT",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ posture }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parsePostureUpdate(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchConfigHttp(auth: HttpAuthContext): Promise<ConfigResponse | null> {
  try {
    const response = await fetch("/api/config", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseConfigResponse(parsed.data) : null;
  } catch {
    return null;
  }
}

async function updateConfigHttp(
  auth: HttpAuthContext,
  request: ConfigUpdateRequest,
): Promise<ConfigUpdateOutcome> {
  try {
    const response = await fetch("/api/config", {
      method: "PUT",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify(request),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseConfigUpdate(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchSessionAttachmentsHttp(
  auth: HttpAuthContext,
  sessionId: string,
): Promise<readonly AttachmentRecord[]> {
  const trimmed = sessionId.trim();
  if (!trimmed) return [];
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmed)}/attachments`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return [];
    }
    if (!response.ok) return [];
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseSessionAttachmentsList(parsed.data) : [];
  } catch {
    return [];
  }
}

async function fetchAttachmentBlobHttp(auth: HttpAuthContext, url: string): Promise<Blob | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const response = await fetch(trimmed, {
      method: "GET",
      headers: auth.buildHeaders({}),
      cache: "force-cache",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    return await response.blob();
  } catch {
    return null;
  }
}

async function uploadAttachmentHttp(
  auth: HttpAuthContext,
  sessionId: string,
  request: AttachmentUploadRequest,
): Promise<AttachmentUploadOutcome> {
  if (!sessionId) return { ok: false, error: "No active session selected" };
  try {
    const copy = new Uint8Array(request.bytes.byteLength);
    copy.set(request.bytes);
    const encodedName = encodeURIComponent(request.filename);
    const rawFlag = request.mimeType.trim().toLowerCase() === "application/json" ? "&raw=1" : "";
    const response = await fetch(
      `/api/sessions/${encodeURIComponent(sessionId)}/attachments?filename=${encodedName}${rawFlag}`,
      {
        method: "POST",
        headers: auth.buildHeaders({
          "content-type": request.mimeType,
          "x-filename": request.filename,
          accept: "application/json",
        }),
        body: new Blob([copy], { type: request.mimeType }),
      },
    );
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseAttachmentUpload(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function sendRawInputHttp(
  auth: HttpAuthContext,
  sessionId: string,
  text: string,
): Promise<ActionResult> {
  if (!sessionId || text.length === 0) return { ok: true };
  return sendActionHttp(
    auth,
    "POST",
    `/api/sessions/${encodeURIComponent(sessionId)}/send`,
    { text, mode: "raw" },
  );
}

async function resizeSessionHttp(
  auth: HttpAuthContext,
  sessionId: string,
  cols: number,
  rows: number,
): Promise<SessionResizeOutcome> {
  if (!sessionId) return { ok: false, error: "No active session selected" };
  const clampedCols = Math.max(20, Math.min(400, Math.round(cols)));
  const clampedRows = Math.max(5, Math.min(200, Math.round(rows)));
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/resize`, {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ cols: clampedCols, rows: clampedRows }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseSessionResize(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function handoffDiscoveredChatHttp(
  auth: HttpAuthContext,
  source: DiscoveredChatSource,
  id: string,
  prompt?: string,
): Promise<DiscoveredChatHandoffOutcome> {
  try {
    const trimmedPrompt = prompt?.trim();
    const response = await fetch(
      `/api/chats/discovered/${encodeURIComponent(source)}/${encodeURIComponent(id)}/handoff`,
      {
        method: "POST",
        headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
        body: JSON.stringify(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
      },
    );
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseDiscoveredChatHandoff(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchCoordinatorHttp(auth: HttpAuthContext): Promise<CoordinatorStatusResponse | null> {
  try {
    const response = await fetch("/api/coordinator", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseCoordinatorStatus(parsed.data) : null;
  } catch {
    return null;
  }
}

async function updateCoordinatorBrainHttp(
  auth: HttpAuthContext,
  brain: CoordinatorBrainWire,
): Promise<CoordinatorBrainUpdateOutcome> {
  try {
    const response = await fetch("/api/coordinator/brain", {
      method: "PUT",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ brain }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseCoordinatorBrainUpdate(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function sendCoordinatorHttp(
  auth: HttpAuthContext,
  request: CoordinatorSendRequest,
): Promise<CoordinatorSendOutcome> {
  try {
    const response = await fetch("/api/coordinator/send", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        text: request.text,
        ...(request.mode ? { mode: request.mode } : {}),
        ...(request.submit !== undefined ? { submit: request.submit } : {}),
        ...(request.paste !== undefined ? { paste: request.paste } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseCoordinatorSend(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function pairPeerNodeHttp(
  auth: HttpAuthContext,
  request: PairPeerRequest,
): Promise<PairPeerOutcome> {
  const pairingUrl = request.pairingUrl.trim();
  if (!pairingUrl) return { ok: false, code: "INVALID_PAIRING_URL", error: "Pairing URL is required" };
  try {
    const id = request.id?.trim();
    const name = request.name?.trim();
    const response = await fetch("/api/nodes/pair-peer", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        pairingUrl,
        ...(id ? { id } : {}),
        ...(name ? { name } : {}),
        ...(request.kind ? { kind: request.kind } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parsePairPeerResponse(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function pingNodesHttp(
  auth: HttpAuthContext,
  nodeId?: string,
): Promise<NodePingOutcome> {
  try {
    const trimmed = nodeId?.trim();
    const response = await fetch("/api/nodes/ping", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify(trimmed ? { nodeId: trimmed } : {}),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseNodePingResponse(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchNodeBootstrapScriptHttp(
  auth: HttpAuthContext,
  host: string,
  kind?: NodeBootstrapKind,
): Promise<NodeBootstrapScriptOutcome> {
  const trimmedHost = host.trim();
  if (!trimmedHost) return { ok: false, code: "INVALID_HOST", error: "Host alias is required" };
  const params = new URLSearchParams();
  params.set("host", trimmedHost);
  if (kind) params.set("kind", kind);
  try {
    const response = await fetch(`/api/nodes/bootstrap-script?${params.toString()}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseNodeBootstrapScript(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function setNodeScreenUrlHttp(
  auth: HttpAuthContext,
  nodeId: string,
  vncUrl: string | null,
): Promise<NodeScreenUpdateOutcome> {
  const trimmedId = nodeId.trim();
  if (!trimmedId) return { ok: false, code: "NOT_FOUND", error: "Node id is required" };
  try {
    const response = await fetch(`/api/nodes/${encodeURIComponent(trimmedId)}/screen`, {
      method: "PUT",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({ vncUrl }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseNodeScreenUpdate(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchSessionPreviewUrlsHttp(
  auth: HttpAuthContext,
  sessionId: string,
): Promise<PreviewUrlsResponse | null> {
  const trimmedId = sessionId.trim();
  if (!trimmedId) return null;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(trimmedId)}/preview-urls`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parsePreviewUrls(parsed.data) : null;
  } catch {
    return null;
  }
}

async function createPreviewSessionHttp(auth: HttpAuthContext): Promise<PreviewSessionOutcome> {
  try {
    const response = await fetch("/api/preview/session", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: "{}",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parsePreviewSession(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function fetchVaultStatusHttp(auth: HttpAuthContext): Promise<VaultStatusResponse | null> {
  try {
    const response = await fetch("/api/vault/status", {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseVaultStatus(parsed.data) : null;
  } catch {
    return null;
  }
}

async function searchVaultHttp(
  auth: HttpAuthContext,
  query: string,
  options?: {
    readonly limit?: number;
    readonly includeSecrets?: boolean;
    readonly kind?: VaultSearchKindFilter;
  },
): Promise<VaultSearchResponse | null> {
  const params = new URLSearchParams();
  params.set("q", query.trim());
  params.set("limit", String(options?.limit ?? 12));
  params.set("includeSecrets", String(options?.includeSecrets ?? true));
  if (options?.kind) params.set("kind", options.kind);
  try {
    const response = await fetch(`/api/vault/search?${params.toString()}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return null;
    }
    if (!response.ok) return null;
    const parsed = await readJsonSafely(response);
    return parsed.isJson ? parseVaultSearch(parsed.data) : null;
  } catch {
    return null;
  }
}

async function fetchVaultItemDetailHttp(
  auth: HttpAuthContext,
  itemId: string,
): Promise<VaultItemDetailOutcome> {
  const trimmed = itemId.trim();
  if (!trimmed) return { ok: false, code: "NOT_FOUND", error: "Vault item id is required" };
  try {
    const response = await fetch(`/api/vault/items/${encodeURIComponent(trimmed)}`, {
      method: "GET",
      headers: auth.buildHeaders({ accept: "application/json" }),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseVaultItemDetail(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function createAntigravityChatHttp(
  auth: HttpAuthContext,
  request: AntigravityCreateRequest,
): Promise<AntigravityConversationOutcome> {
  const prompt = request.prompt.trim();
  if (!prompt) {
    return { ok: false, code: "INVALID_REQUEST", error: "Prompt is required" };
  }
  try {
    const title = request.title?.trim();
    const response = await fetch("/api/chats/antigravity/create", {
      method: "POST",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        prompt,
        ...(title ? { title } : {}),
        ...(request.model ? { model: request.model } : {}),
        ...(request.tags && request.tags.length > 0 ? { tags: request.tags } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseAntigravityConversation(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

async function updateAntigravityChatHttp(
  auth: HttpAuthContext,
  id: string,
  request: AntigravityUpdateRequest,
): Promise<AntigravityConversationOutcome> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    return { ok: false, code: "INVALID_REQUEST", error: "Conversation id is required" };
  }
  try {
    const response = await fetch(`/api/chats/antigravity/${encodeURIComponent(trimmedId)}`, {
      method: "PATCH",
      headers: auth.buildHeaders({ "content-type": "application/json", accept: "application/json" }),
      body: JSON.stringify({
        ...(request.title !== undefined ? { title: request.title } : {}),
        ...(request.pinned !== undefined ? { pinned: request.pinned } : {}),
        ...(request.starred !== undefined ? { starred: request.starred } : {}),
        ...(request.archived !== undefined ? { archived: request.archived } : {}),
      }),
    });
    if (response.status === 401 || response.status === 403) {
      auth.clearAuthToken();
      return { ok: false, status: response.status, error: AUTH_REQUIRED_REASON };
    }
    const parsed = await readJsonSafely(response);
    if (!parsed.isJson) {
      return {
        ok: false,
        offline: response.status >= 500,
        status: response.status,
        error: DEFAULT_OFFLINE_REASON,
      };
    }
    return parseAntigravityConversation(parsed.data, response.ok, response.status);
  } catch {
    return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
  }
}

export function createHttpTransport(): ControlPlaneTransport {
  let authToken: string | null = readStoredToken();

  function setAuthToken(token: string | null): void {
    authToken = token && token.length > 0 ? token : null;
    writeStoredToken(authToken);
  }

  const auth: HttpAuthContext = {
    buildHeaders: (extra) => (authToken ? { ...extra, authorization: `Bearer ${authToken}` } : extra),
    clearAuthToken: () => setAuthToken(null),
  };

  return {
    setAuthToken,
    getAuthToken: () => authToken,
    fetchSnapshot: () => fetchSnapshotHttp(auth),
    postAction: (path, body) => sendActionHttp(auth, "POST", path, body),
    deleteAction: (path) => sendActionHttp(auth, "DELETE", path),
    searchArchive: (query) => searchArchiveHttp(auth, query),
    fetchCheckpoints: (sessionId) => fetchCheckpointsHttp(auth, sessionId),
    fetchDiff: (sessionId, fromTurn, toTurn, scope) => fetchDiffHttp(auth, sessionId, fromTurn, toTurn, scope),
    fetchSessionTurns: (sessionId, limit) => fetchSessionTurnsHttp(auth, sessionId, limit),
    interruptSession: (sessionId) => interruptSessionHttp(auth, sessionId),
    resolveSessionApproval: (sessionId, requestId, request) =>
      resolveSessionApprovalHttp(auth, sessionId, requestId, request),
    updateSessionSettings: (sessionId, patch) => updateSessionSettingsHttp(auth, sessionId, patch),
    switchSessionProvider: (sessionId, request) => switchSessionProviderHttp(auth, sessionId, request),
    implementSessionPlan: (sessionId, planId, target) =>
      implementSessionPlanHttp(auth, sessionId, planId, target),
    fetchGitShipStatus: (sessionId) => fetchGitShipStatusHttp(auth, sessionId),
    generateGitShipMessage: (sessionId, kind) => generateGitShipMessageHttp(auth, sessionId, kind),
    runGitShip: (sessionId, request) => runGitShipHttp(auth, sessionId, request),
    fetchProjectScripts: (projectId) => fetchProjectScriptsHttp(auth, projectId),
    saveProjectScripts: (projectId, scripts) => saveProjectScriptsHttp(auth, projectId, scripts),
    runProjectScript: (projectId, scriptId, sessionId) =>
      runProjectScriptHttp(auth, projectId, scriptId, sessionId),
    createPairing: (baseUrl) => createPairingHttp(auth, baseUrl),
    redeemPairing: (code) => redeemPairingHttp(code),
    fetchVoiceHealth: () => fetchVoiceHealthHttp(auth),
    speakVoice: (request) => speakVoiceHttp(auth, request),
    transcribeVoice: (audioWav, mimeType, engine) =>
      transcribeVoiceHttp(auth, audioWav, mimeType, engine),
    fetchDiscoveredChats: (options) => fetchDiscoveredChatsHttp(auth, options),
    fetchDiscoveredChatDetail: (source, id, maxMessages) =>
      fetchDiscoveredChatDetailHttp(auth, source, id, maxMessages),
    resumeDiscoveredChat: (source, id, options) =>
      resumeDiscoveredChatHttp(auth, source, id, options),
    handoffDiscoveredChat: (source, id, prompt) =>
      handoffDiscoveredChatHttp(auth, source, id, prompt),
    fetchCoordinator: () => fetchCoordinatorHttp(auth),
    updateCoordinatorBrain: (brain) => updateCoordinatorBrainHttp(auth, brain),
    sendCoordinator: (request) => sendCoordinatorHttp(auth, request),
    fetchModelConnections: () => fetchModelConnectionsHttp(auth),
    fetchSshHosts: () => fetchSshHostsHttp(auth),
    openSshSession: (request) => openSshSessionHttp(auth, request),
    pairPeerNode: (request) => pairPeerNodeHttp(auth, request),
    pingNodes: (nodeId) => pingNodesHttp(auth, nodeId),
    fetchNodeBootstrapScript: (host, kind) => fetchNodeBootstrapScriptHttp(auth, host, kind),
    setNodeScreenUrl: (nodeId, vncUrl) => setNodeScreenUrlHttp(auth, nodeId, vncUrl),
    fetchSessionPreviewUrls: (sessionId) => fetchSessionPreviewUrlsHttp(auth, sessionId),
    createPreviewSession: () => createPreviewSessionHttp(auth),
    fetchVaultStatus: () => fetchVaultStatusHttp(auth),
    searchVault: (query, options) => searchVaultHttp(auth, query, options),
    fetchVaultItemDetail: (itemId) => fetchVaultItemDetailHttp(auth, itemId),
    createAntigravityChat: (request) => createAntigravityChatHttp(auth, request),
    updateAntigravityChat: (id, request) => updateAntigravityChatHttp(auth, id, request),
    fetchPosture: () => fetchPostureHttp(auth),
    updatePosture: (posture) => updatePostureHttp(auth, posture),
    fetchConfig: () => fetchConfigHttp(auth),
    updateConfig: (request) => updateConfigHttp(auth, request),
    fetchSessionAttachments: (sessionId) => fetchSessionAttachmentsHttp(auth, sessionId),
    fetchAttachmentBlob: (url) => fetchAttachmentBlobHttp(auth, url),
    uploadAttachment: (sessionId, request) => uploadAttachmentHttp(auth, sessionId, request),
    sendRawInput: (sessionId, text) => sendRawInputHttp(auth, sessionId, text),
    resizeSession: (sessionId, cols, rows) => resizeSessionHttp(auth, sessionId, cols, rows),
    fetchAgentStatuses: () => fetchAgentStatusesHttp(auth),
    putSession: (sessionId, request) => putSessionHttp(auth, sessionId, request),
    peekSession: (sessionId, maxChars) => peekSessionHttp(auth, sessionId, maxChars),
    fetchPendingApprovals: (sessionId) => fetchPendingApprovalsHttp(auth, sessionId),
    respondSessionApproval: (sessionId, request) =>
      respondSessionApprovalHttp(auth, sessionId, request),
    fetchProjectDiffFiles: (projectId) => fetchProjectDiffFilesHttp(auth, projectId),
    runProjectDiffFileAction: (projectId, path, action) =>
      runProjectDiffFileActionHttp(auth, projectId, path, action),
    restoreSessionCheckpoint: (sessionId, checkpointId, request) =>
      restoreSessionCheckpointHttp(auth, sessionId, checkpointId, request),
    fetchVoiceConfig: () => fetchVoiceConfigHttp(auth),
    updateVoiceConfig: (patch) => updateVoiceConfigHttp(auth, patch),
    fetchVoiceHistory: (query, limit) => fetchVoiceHistoryHttp(auth, query, limit),
    recordVoiceHistory: (input) => recordVoiceHistoryHttp(auth, input),
    toggleAlwaysResume: (sessionId, enabled, maxAttempts) =>
      toggleAlwaysResumeHttp(auth, sessionId, enabled, maxAttempts),
    fetchSessionDevServers: (sessionId) => fetchSessionDevServersHttp(auth, sessionId),
    toggleKeepAwake: (enabled) => toggleKeepAwakeHttp(auth, enabled),
    softCloseSession: (sessionId, options) => softCloseSessionHttp(auth, sessionId, options),
    undoCloseSession: (sessionId) => undoCloseSessionHttp(auth, sessionId),
    fetchMcpUpstreams: () => fetchMcpUpstreamsHttp(auth),
    registerMcpUpstream: (input) => registerMcpUpstreamHttp(auth, input),
    removeMcpUpstream: (name) => removeMcpUpstreamHttp(auth, name),
    fetchSessionResume: (sessionId) => fetchSessionResumeHttp(auth, sessionId),
    executeSessionResume: (sessionId) => executeSessionResumeHttp(auth, sessionId),
    clearSessionResume: (sessionId) => clearSessionResumeHttp(auth, sessionId),
    fetchRexStatus: () => fetchRexStatusHttp(auth),
    fetchRexSessions: () => fetchRexSessionsHttp(auth),
    fetchRemoteStatus: () => fetchRemoteStatusHttp(auth),
    captureRexBlock: (blockId, lines) => captureRexBlockHttp(auth, blockId, lines),
    sendToRexBlock: (blockId, text, submit) => sendToRexBlockHttp(auth, blockId, text, submit),
    subscribeEvents(
      onEvent: (event?: ControlPlaneSseEvent) => void,
      onError?: (status?: number) => void,
    ): () => void {
      return openFetchSseStream(
        "/api/events",
        auth.buildHeaders({}),
        (event) => {
          if (event === "chats.update") {
            onEvent("chats.update");
            return;
          }
          if (event === "coordinator.update") {
            onEvent("coordinator.update");
            return;
          }
          if (event === "agent.status") {
            onEvent("agent.status");
            return;
          }
          if (event === "approvals.updated") {
            onEvent("approvals.updated");
            return;
          }
          if (
            event === "change" ||
            event === "snapshot" ||
            event === "message" ||
            event === "posture.update" ||
            event === "config.update" ||
            event === "session.pending_close" ||
            event === "session.undo_close" ||
            event === "session.closed" ||
            event === "session.always_resume" ||
            event === "session.child_blocked" ||
            event === "session.child_completed" ||
            event === "daemon.keep_awake"
          ) {
            onEvent("change");
          }
        },
        onError,
      );
    },
    subscribeSessionStream(
      sessionId: string,
      onChunk: (chunk: StreamChunkEvent) => void,
      onError?: (status?: number) => void,
      onStructuredEvent?: (event: SessionStructuredStreamEvent) => void,
    ): () => void {
      if (!sessionId) return () => {};
      return openFetchSseStream(
        `/api/sessions/${encodeURIComponent(sessionId)}/stream`,
        auth.buildHeaders({}),
        (event, data) => {
          if (event === "chunk" || event === "message") {
            const chunk = parseChunkEvent(safeJsonParse(data));
            if (chunk) onChunk(chunk);
            return;
          }
          if (
            onStructuredEvent &&
            STRUCTURED_STREAM_EVENT_TYPES.has(event as SessionStructuredStreamEvent["type"])
          ) {
            const structured = parseStructuredStreamEvent(event, safeJsonParse(data));
            if (structured) onStructuredEvent(structured);
          }
        },
        onError,
      );
    },
  };
}

export const defaultHttpTransport: ControlPlaneTransport = createHttpTransport();
