// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { useSyncExternalStore } from "react";
import {
  AUTH_REQUIRED_REASON,
  type ActionResult,
  type ControlPlaneSnapshot,
  type ControlPlaneTransport,
  DEFAULT_OFFLINE_REASON,
  type PairingCreateOutcome,
  type PairingCreateResult,
  type PairingRedeemOutcome,
  type SearchHit,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type StreamChunkEvent,
  hasPairFragmentParam,
  parseActionResult,
  parseCheckpoints,
  parseChunkEvent,
  parsePairFragment,
  parsePairingCreate,
  parsePairingRedeem,
  parseSearchHits,
  parseSessionDiff,
  parseSnapshot,
} from "./types.ts";

export interface FeedbackMessage {
  readonly variant: "ok" | "warn" | "destructive" | "info";
  readonly message: string;
}

export interface StreamBufferEntry {
  readonly text: string;
  readonly authoritative: boolean;
}

export interface ControlPlaneState {
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly paired: boolean;
  readonly snapshotReceivedAt: number;
  readonly snapshot: ControlPlaneSnapshot;
  readonly selectedSessionId: string;
  readonly streamBuffers: Readonly<Record<string, StreamBufferEntry>>;
  readonly searchQuery: string;
  readonly searchLoading: boolean;
  readonly searchResults: readonly SearchHit[];
  readonly checkpointsBySession: Readonly<Record<string, readonly SessionCheckpointRecord[]>>;
  readonly diffBySession: Readonly<Record<string, SessionDiffResult | null>>;
  readonly diffLoading: boolean;
  readonly rollbackError: string | null;
  readonly pairing: PairingCreateResult | null;
  readonly pairingLoading: boolean;
  readonly pairingError: string | null;
  readonly busyAction: string | null;
  readonly feedback: FeedbackMessage | null;
}

export interface ControlPlaneStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ControlPlaneState;
  readonly refresh: () => Promise<void>;
  readonly selectSession: (sessionId: string) => void;
  readonly runAction: (
    actionKey: string,
    path: string,
    body: Record<string, unknown>,
    successMessage: string,
  ) => Promise<ActionResult>;
  readonly deleteAction: (
    actionKey: string,
    path: string,
    successMessage: string,
  ) => Promise<ActionResult>;
  readonly loadDiffAndCheckpoints: (
    sessionId: string,
    fromTurn?: number,
    toTurn?: number,
  ) => Promise<void>;
  readonly rollbackSession: (sessionId: string, turn: number) => Promise<ActionResult>;
  readonly requestPairing: (baseUrl?: string) => Promise<void>;
  readonly clearPairing: () => void;
  readonly search: (query: string) => Promise<void>;
  readonly clearFeedback: () => void;
}

const MAX_STREAM_BUFFER_CHARS = 65536;
const PAIR_TOKEN_STORAGE_KEY = "vibemux_pair_token";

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

async function readJsonSafely(response: Response): Promise<{ readonly isJson: boolean; readonly data: unknown }> {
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

export function createHttpTransport(): ControlPlaneTransport {
  let authToken: string | null = readStoredToken();

  function buildHeaders(extra: Record<string, string>): Record<string, string> {
    if (!authToken) return extra;
    return { ...extra, authorization: `Bearer ${authToken}` };
  }

  function setAuthToken(token: string | null): void {
    authToken = token && token.length > 0 ? token : null;
    writeStoredToken(authToken);
  }

  return {
    setAuthToken,
    getAuthToken: () => authToken,

    async fetchSnapshot(): Promise<ControlPlaneSnapshot> {
      try {
        const response = await fetch("/api/snapshot", {
          method: "GET",
          headers: buildHeaders({ accept: "application/json" }),
          cache: "no-store",
        });
        if (response.status === 401 || response.status === 403) {
          setAuthToken(null);
          return { connected: false, authRequired: true, reason: AUTH_REQUIRED_REASON };
        }
        if (!response.ok) {
          return { connected: false, reason: DEFAULT_OFFLINE_REASON };
        }
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) {
          return { connected: false, reason: DEFAULT_OFFLINE_REASON };
        }
        return parseSnapshot(parsed.data);
      } catch {
        return { connected: false, reason: DEFAULT_OFFLINE_REASON };
      }
    },

    async postAction(path: string, body: Record<string, unknown>): Promise<ActionResult> {
      try {
        const response = await fetch(path, {
          method: "POST",
          headers: buildHeaders({
            "content-type": "application/json",
            accept: "application/json",
          }),
          body: JSON.stringify(body),
        });
        if (response.status === 401 || response.status === 403) {
          setAuthToken(null);
        }
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) {
          return { ok: false, offline: response.status >= 500, status: response.status, error: DEFAULT_OFFLINE_REASON };
        }
        return parseActionResult(parsed.data, response.ok, response.status);
      } catch {
        return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      }
    },

    async deleteAction(path: string): Promise<ActionResult> {
      try {
        const response = await fetch(path, {
          method: "DELETE",
          headers: buildHeaders({ accept: "application/json" }),
        });
        if (response.status === 401 || response.status === 403) {
          setAuthToken(null);
        }
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) {
          return { ok: false, offline: response.status >= 500, status: response.status, error: DEFAULT_OFFLINE_REASON };
        }
        return parseActionResult(parsed.data, response.ok, response.status);
      } catch {
        return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      }
    },

    async searchArchive(query: string): Promise<readonly SearchHit[]> {
      const trimmed = query.trim();
      if (!trimmed) return [];
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          method: "GET",
          headers: buildHeaders({ accept: "application/json" }),
          cache: "no-store",
        });
        if (!response.ok) return [];
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) return [];
        return parseSearchHits(parsed.data);
      } catch {
        return [];
      }
    },

    async fetchCheckpoints(sessionId: string): Promise<readonly SessionCheckpointRecord[]> {
      if (!sessionId) return [];
      try {
        const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`, {
          method: "GET",
          headers: buildHeaders({ accept: "application/json" }),
          cache: "no-store",
        });
        if (!response.ok) return [];
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) return [];
        return parseCheckpoints(parsed.data);
      } catch {
        return [];
      }
    },

    async fetchDiff(sessionId: string, fromTurn?: number, toTurn?: number): Promise<SessionDiffResult | null> {
      if (!sessionId) return null;
      const params = new URLSearchParams();
      if (fromTurn !== undefined) params.set("from", String(fromTurn));
      if (toTurn !== undefined) params.set("to", String(toTurn));
      const qs = params.toString();
      const url = `/api/sessions/${encodeURIComponent(sessionId)}/diff${qs ? `?${qs}` : ""}`;
      try {
        const response = await fetch(url, {
          method: "GET",
          headers: buildHeaders({ accept: "application/json" }),
          cache: "no-store",
        });
        if (!response.ok) return null;
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) return null;
        return parseSessionDiff(parsed.data);
      } catch {
        return null;
      }
    },

    async createPairing(baseUrl?: string): Promise<PairingCreateOutcome> {
      const trimmedBaseUrl = baseUrl?.trim();
      try {
        const response = await fetch("/api/pair/create", {
          method: "POST",
          headers: buildHeaders({
            "content-type": "application/json",
            accept: "application/json",
          }),
          body: JSON.stringify(trimmedBaseUrl ? { baseUrl: trimmedBaseUrl } : {}),
        });
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) {
          return { ok: false, error: DEFAULT_OFFLINE_REASON };
        }
        const action = parseActionResult(parsed.data, response.ok, response.status);
        if (!action.ok) {
          return { ok: false, error: action.error ?? "Pairing creation rejected" };
        }
        const pairing = parsePairingCreate(parsed.data);
        if (!pairing) {
          return { ok: false, error: "Invalid pairing QR payload" };
        }
        return { ok: true, pairing };
      } catch {
        return { ok: false, error: DEFAULT_OFFLINE_REASON };
      }
    },

    async redeemPairing(code: string): Promise<PairingRedeemOutcome> {
      try {
        const response = await fetch("/api/pair/redeem", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ code, label: "mobile-pwa" }),
        });
        const parsed = await readJsonSafely(response);
        if (!parsed.isJson) {
          return { ok: false, error: DEFAULT_OFFLINE_REASON };
        }
        const action = parseActionResult(parsed.data, response.ok, response.status);
        if (!action.ok) {
          return { ok: false, error: action.error ?? "Pairing code rejected" };
        }
        const redeemed = parsePairingRedeem(parsed.data);
        if (!redeemed) {
          return { ok: false, error: "Invalid pairing token response" };
        }
        return { ok: true, redeemed };
      } catch {
        return { ok: false, error: DEFAULT_OFFLINE_REASON };
      }
    },

    subscribeEvents(onEvent: () => void, onError?: (status?: number) => void): () => void {
      return openFetchSseStream(
        "/api/events",
        buildHeaders({}),
        (event) => {
          if (event === "change" || event === "snapshot" || event === "message") {
            onEvent();
          }
        },
        onError,
      );
    },

    subscribeSessionStream(
      sessionId: string,
      onChunk: (chunk: StreamChunkEvent) => void,
      onError?: (status?: number) => void,
    ): () => void {
      if (!sessionId) return () => {};
      return openFetchSseStream(
        `/api/sessions/${encodeURIComponent(sessionId)}/stream`,
        buildHeaders({}),
        (event, data) => {
          if (event !== "chunk" && event !== "message") return;
          const chunk = parseChunkEvent(safeJsonParse(data));
          if (chunk) onChunk(chunk);
        },
        onError,
      );
    },
  };
}

export const defaultHttpTransport: ControlPlaneTransport = createHttpTransport();

function appendBounded(current: string, addition: string): string {
  if (!addition) return current;
  const combined = current + addition;
  return combined.length > MAX_STREAM_BUFFER_CHARS
    ? combined.slice(combined.length - MAX_STREAM_BUFFER_CHARS)
    : combined;
}

type BrowserPairCheck =
  | { readonly kind: "none" }
  | { readonly kind: "malformed" }
  | { readonly kind: "valid"; readonly url: string; readonly code: string };

function consumeBrowserPairFragment(): BrowserPairCheck {
  if (typeof window === "undefined" || !window.location.hash) return { kind: "none" };
  const rawHash = window.location.hash;
  if (!hasPairFragmentParam(rawHash)) return { kind: "none" };
  try {
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  } catch {
    return { kind: "malformed" };
  }
  const parsed = parsePairFragment(rawHash);
  return parsed ? { kind: "valid", url: parsed.url, code: parsed.code } : { kind: "malformed" };
}

function createInitialState(paired: boolean): ControlPlaneState {
  return {
    loading: true,
    refreshing: false,
    paired,
    snapshotReceivedAt: 0,
    snapshot: { connected: false, reason: DEFAULT_OFFLINE_REASON },
    selectedSessionId: "",
    streamBuffers: {},
    searchQuery: "",
    searchLoading: false,
    searchResults: [],
    checkpointsBySession: {},
    diffBySession: {},
    diffLoading: false,
    rollbackError: null,
    pairing: null,
    pairingLoading: false,
    pairingError: null,
    busyAction: null,
    feedback: null,
  };
}

function pruneRecordByIds<T>(
  record: Readonly<Record<string, T>>,
  validIds: ReadonlySet<string>,
): Readonly<Record<string, T>> {
  const keys = Object.keys(record);
  if (keys.every((key) => validIds.has(key))) return record;
  const next: Record<string, T> = {};
  for (const key of keys) {
    if (validIds.has(key)) {
      const value = record[key];
      if (value !== undefined) next[key] = value;
    }
  }
  return next;
}

function applyStreamChunkToState(
  state: ControlPlaneState,
  targetId: string,
  chunk: StreamChunkEvent,
): ControlPlaneState {
  if (!state.snapshot.connected) return state;
  const previous = state.streamBuffers[targetId];
  const nextEntry: StreamBufferEntry = chunk.seq === 0
    ? { text: appendBounded("", chunk.text), authoritative: true }
    : {
        text: appendBounded(previous?.text ?? "", chunk.text),
        authoritative: previous?.authoritative ?? false,
      };
  const existing = state.snapshot.sessions.find((session) => session.id === targetId);
  const metaChanged = existing !== undefined && (
    (chunk.oscState.length > 0 && chunk.oscState !== existing.oscState) ||
    (chunk.status.length > 0 && chunk.status !== existing.status) ||
    (chunk.oscMessage !== undefined && chunk.oscMessage !== existing.oscMessage)
  );
  const nextSnapshot = metaChanged
    ? {
        ...state.snapshot,
        sessions: state.snapshot.sessions.map((session) =>
          session.id === targetId
            ? {
                ...session,
                oscState: chunk.oscState || session.oscState,
                status: chunk.status || session.status,
                oscMessage: chunk.oscMessage !== undefined ? chunk.oscMessage : session.oscMessage,
              }
            : session,
        ),
      }
    : state.snapshot;
  return {
    ...state,
    snapshot: nextSnapshot,
    streamBuffers: { ...state.streamBuffers, [targetId]: nextEntry },
  };
}

function pickNextSessionId(snapshot: ControlPlaneSnapshot, currentId: string): string {
  if (!snapshot.connected) return currentId;
  if (snapshot.sessions.some((s) => s.id === currentId)) return currentId;
  const fallback = snapshot.sessions.find((s) => !s.archived && s.parentId === null)
    ?? snapshot.sessions.find((s) => !s.archived)
    ?? snapshot.sessions[0];
  return fallback?.id ?? "";
}

function formatActionError(result: ActionResult, fallback: string): string {
  const detail = result.error || fallback;
  return result.code ? `${result.code}: ${detail}` : detail;
}

interface StreamController {
  readonly syncSession: (token: number, connected: boolean, sessionId: string) => void;
  readonly ensureEvents: (token: number, connected: boolean, sessionId: string) => void;
  readonly closeAll: () => void;
}

function createStreamController(
  transport: ControlPlaneTransport,
  onEvent: (token: number) => void,
  onChunk: (token: number, sessionId: string, chunk: StreamChunkEvent) => void,
  onAuthRejected: (token: number) => void,
): StreamController {
  let eventsUnsub: (() => void) | null = null;
  let streamUnsub: (() => void) | null = null;
  let streamedSessionId = "";

  function closeSession(): void {
    if (!streamUnsub) return;
    streamUnsub();
    streamUnsub = null;
    streamedSessionId = "";
  }

  function closeAll(): void {
    if (eventsUnsub) {
      eventsUnsub();
      eventsUnsub = null;
    }
    closeSession();
  }

  function syncSession(token: number, connected: boolean, sessionId: string): void {
    if (!connected || !sessionId) {
      closeSession();
      return;
    }
    if (streamedSessionId === sessionId && streamUnsub) return;
    closeSession();
    streamedSessionId = sessionId;
    streamUnsub = transport.subscribeSessionStream(
      sessionId,
      (chunk) => {
        onChunk(token, sessionId, chunk);
      },
      (status) => {
        streamUnsub = null;
        streamedSessionId = "";
        if (status === 401 || status === 403) onAuthRejected(token);
      },
    );
  }

  function ensureEvents(token: number, connected: boolean, sessionId: string): void {
    if (!connected) {
      closeAll();
      return;
    }
    if (!eventsUnsub) {
      eventsUnsub = transport.subscribeEvents(
        () => {
          onEvent(token);
        },
        (status) => {
          eventsUnsub = null;
          if (status === 401 || status === 403) onAuthRejected(token);
        },
      );
    }
    syncSession(token, connected, sessionId);
  }

  return { syncSession, ensureEvents, closeAll };
}

function applySnapshotToState(
  state: ControlPlaneState,
  snapshot: ControlPlaneSnapshot,
  now: number,
): ControlPlaneState {
  if (!snapshot.connected) {
    return {
      ...state,
      loading: false,
      refreshing: false,
      paired: snapshot.authRequired ? false : state.paired,
      snapshotReceivedAt: now,
      snapshot,
    };
  }
  const validIds = new Set(snapshot.sessions.map((s) => s.id));
  const nextSessionId = pickNextSessionId(snapshot, state.selectedSessionId);
  return {
    ...state,
    loading: false,
    refreshing: false,
    snapshotReceivedAt: now,
    snapshot,
    selectedSessionId: nextSessionId,
    streamBuffers: pruneRecordByIds(state.streamBuffers, validIds),
    checkpointsBySession: pruneRecordByIds(state.checkpointsBySession, validIds),
    diffBySession: pruneRecordByIds(state.diffBySession, validIds),
  };
}

function applyMutationFailure(state: ControlPlaneState, result: ActionResult): ControlPlaneState {
  const authRejected = result.status === 401 || result.status === 403;
  return {
    ...state,
    busyAction: null,
    paired: authRejected ? false : state.paired,
    feedback: {
      variant: result.offline ? "warn" : "destructive",
      message: formatActionError(result, DEFAULT_OFFLINE_REASON),
    },
  };
}

export function createControlPlaneStore(transport: ControlPlaneTransport): ControlPlaneStore {
  const listeners = new Set<() => void>();
  let generation = 0;
  let refreshSeq = 0;
  let searchSeq = 0;
  let diffSeq = 0;
  let pairSeq = 0;
  let refreshInFlight: Promise<void> | null = null;
  let refreshQueued = false;
  let state: ControlPlaneState = createInitialState(Boolean(transport.getAuthToken?.()));

  function emit(next: ControlPlaneState): void {
    if (Object.is(state, next)) return;
    state = next;
    for (const listener of listeners) listener();
  }

  const streams = createStreamController(
    transport,
    (token) => {
      if (generation === token) void refresh();
    },
    (token, sessionId, chunk) => {
      if (generation === token) emit(applyStreamChunkToState(state, sessionId, chunk));
    },
    (token) => {
      if (generation !== token) return;
      streams.closeAll();
      transport.setAuthToken?.(null);
      emit({
        ...state,
        paired: false,
        snapshot: { connected: false, authRequired: true, reason: AUTH_REQUIRED_REASON },
        feedback: { variant: "destructive", message: AUTH_REQUIRED_REASON },
      });
    },
  );

  async function executeRefresh(): Promise<void> {
    const token = generation;
    const seq = ++refreshSeq;
    emit({ ...state, refreshing: true });
    const snapshot = await transport.fetchSnapshot();
    if (generation !== token || seq !== refreshSeq) return;
    if (!snapshot.connected) {
      streams.closeAll();
      if (snapshot.authRequired) transport.setAuthToken?.(null);
    }
    const nextState = applySnapshotToState(state, snapshot, Date.now());
    emit(nextState);
    if (nextState.snapshot.connected && listeners.size > 0) {
      streams.ensureEvents(token, true, nextState.selectedSessionId);
    }
  }

  function refresh(): Promise<void> {
    if (refreshInFlight) {
      refreshQueued = true;
      return refreshInFlight;
    }
    const run = (async () => {
      try {
        await executeRefresh();
      } finally {
        refreshInFlight = null;
        if (refreshQueued && listeners.size > 0) {
          refreshQueued = false;
          void refresh();
        }
      }
    })();
    refreshInFlight = run;
    return run;
  }

  async function bootstrap(): Promise<void> {
    const token = generation;
    const fragment = consumeBrowserPairFragment();
    if (fragment.kind === "malformed") {
      emit({
        ...state,
        feedback: { variant: "destructive", message: "Invalid mobile pairing link — please scan a fresh QR code." },
      });
    } else if (fragment.kind === "valid" && transport.redeemPairing) {
      emit({ ...state, refreshing: true });
      const outcome = await transport.redeemPairing(fragment.code);
      if (generation !== token) return;
      if (outcome.ok) {
        transport.setAuthToken?.(outcome.redeemed.token);
        emit({
          ...state,
          paired: true,
          feedback: { variant: "ok", message: `Paired mobile session (${outcome.redeemed.label})` },
        });
      } else {
        emit({ ...state, feedback: { variant: "destructive", message: `Pairing failed: ${outcome.error}` } });
      }
    }
    await refresh();
  }

  function selectSession(sessionId: string): void {
    if (state.selectedSessionId === sessionId) return;
    emit({ ...state, selectedSessionId: sessionId, rollbackError: null });
    if (listeners.size > 0) streams.syncSession(generation, state.snapshot.connected, sessionId);
  }

  async function settleMutation(token: number, result: ActionResult, successMessage: string): Promise<ActionResult> {
    if (generation !== token) return result;
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) transport.setAuthToken?.(null);
      emit(applyMutationFailure(state, result));
      return result;
    }
    emit({ ...state, busyAction: null, feedback: { variant: "ok", message: successMessage } });
    await refresh();
    return result;
  }

  async function runAction(
    actionKey: string,
    path: string,
    body: Record<string, unknown>,
    successMessage: string,
  ): Promise<ActionResult> {
    const token = generation;
    emit({ ...state, busyAction: actionKey, feedback: null });
    return settleMutation(token, await transport.postAction(path, body), successMessage);
  }

  async function deleteAction(actionKey: string, path: string, successMessage: string): Promise<ActionResult> {
    const token = generation;
    emit({ ...state, busyAction: actionKey, feedback: null });
    const result = transport.deleteAction
      ? await transport.deleteAction(path)
      : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
    return settleMutation(token, result, successMessage);
  }

  async function loadDiffAndCheckpoints(sessionId: string, fromTurn?: number, toTurn?: number): Promise<void> {
    if (!sessionId) return;
    const token = generation;
    const seq = ++diffSeq;
    emit({ ...state, diffLoading: true, rollbackError: null });
    const [checkpoints, diff] = await Promise.all([
      transport.fetchCheckpoints ? transport.fetchCheckpoints(sessionId) : Promise.resolve([]),
      transport.fetchDiff ? transport.fetchDiff(sessionId, fromTurn, toTurn) : Promise.resolve(null),
    ]);
    if (generation !== token || seq !== diffSeq) return;
    emit({
      ...state,
      diffLoading: false,
      checkpointsBySession: { ...state.checkpointsBySession, [sessionId]: checkpoints },
      diffBySession: { ...state.diffBySession, [sessionId]: diff },
    });
  }

  async function rollbackSession(sessionId: string, turn: number): Promise<ActionResult> {
    const token = generation;
    emit({ ...state, busyAction: `rollback:${sessionId}:${turn}`, rollbackError: null, feedback: null });
    const result = await transport.postAction(`/api/sessions/${encodeURIComponent(sessionId)}/rollback`, { turn });
    if (generation !== token) return result;
    if (!result.ok) {
      const msg = formatActionError(result, "Rollback refused");
      emit({
        ...state,
        busyAction: null,
        rollbackError: msg,
        feedback: { variant: result.offline ? "warn" : "destructive", message: msg },
      });
      return result;
    }
    emit({
      ...state,
      busyAction: null,
      rollbackError: null,
      feedback: { variant: "ok", message: `Rolled back ${sessionId} to turn ${turn}` },
    });
    await Promise.all([refresh(), loadDiffAndCheckpoints(sessionId)]);
    return result;
  }

  async function requestPairing(baseUrl?: string): Promise<void> {
    const token = generation;
    const seq = ++pairSeq;
    emit({ ...state, pairingLoading: true, pairingError: null });
    if (!transport.createPairing) {
      emit({ ...state, pairingLoading: false, pairingError: DEFAULT_OFFLINE_REASON });
      return;
    }
    const trimmedBaseUrl = baseUrl?.trim();
    const outcome = await transport.createPairing(trimmedBaseUrl || undefined);
    if (generation !== token || seq !== pairSeq) return;
    emit(
      outcome.ok
        ? { ...state, pairingLoading: false, pairing: outcome.pairing, pairingError: null }
        : { ...state, pairingLoading: false, pairing: null, pairingError: outcome.error },
    );
  }

  function clearPairing(): void {
    pairSeq += 1;
    if (state.pairing === null && state.pairingError === null && !state.pairingLoading) return;
    emit({ ...state, pairingLoading: false, pairing: null, pairingError: null });
  }

  async function search(query: string): Promise<void> {
    const token = generation;
    const seq = ++searchSeq;
    const trimmed = query.trim();
    if (!trimmed) {
      emit({ ...state, searchQuery: query, searchLoading: false, searchResults: [] });
      return;
    }
    emit({ ...state, searchQuery: query, searchLoading: true });
    const results = await transport.searchArchive(trimmed);
    if (generation !== token || seq !== searchSeq) return;
    emit({ ...state, searchQuery: query, searchLoading: false, searchResults: results });
  }

  return {
    subscribe(listener: () => void): () => void {
      const first = listeners.size === 0;
      listeners.add(listener);
      if (first) {
        generation += 1;
        void bootstrap();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          generation += 1;
          refreshQueued = false;
          streams.closeAll();
        }
      };
    },
    getSnapshot: () => state,
    refresh,
    selectSession,
    runAction,
    deleteAction,
    loadDiffAndCheckpoints,
    rollbackSession,
    requestPairing,
    clearPairing,
    search,
    clearFeedback: () => {
      if (state.feedback !== null) emit({ ...state, feedback: null });
    },
  };
}

const storesByTransport = new WeakMap<ControlPlaneTransport, ControlPlaneStore>();

export function getControlPlaneStore(transport: ControlPlaneTransport = defaultHttpTransport): ControlPlaneStore {
  const existing = storesByTransport.get(transport);
  if (existing) return existing;
  const created = createControlPlaneStore(transport);
  storesByTransport.set(transport, created);
  return created;
}

export function useControlPlane(transport: ControlPlaneTransport = defaultHttpTransport): {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
} {
  const store = getControlPlaneStore(transport);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { state, store };
}
