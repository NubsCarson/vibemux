// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { useSyncExternalStore } from "react";
import { createHttpTransport, defaultHttpTransport } from "./transport.ts";
import {
  AUTH_REQUIRED_REASON,
  type ActionResult,
  type ControlPlaneSnapshot,
  type ControlPlaneTransport,
  DEFAULT_OFFLINE_REASON,
  DEFAULT_TTS_MODEL,
  type PairingCreateResult,
  type SearchHit,
  type SendMode,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type SessionRecord,
  type StreamChunkEvent,
  type VoiceHealthResponse,
  type VoiceSessionStatus,
  type VoiceTranscribeOutcome,
  createOfflineVoiceHealth,
  hasPairFragmentParam,
  normalizeOscState,
  parsePairFragment,
  resolveActiveSession,
} from "./types.ts";
import { IDLE_VOICE_LEVELS, VoiceSessionController, extractSpokenReply } from "./voiceClient.ts";

export { createHttpTransport, defaultHttpTransport };

export interface FeedbackMessage {
  readonly variant: "ok" | "warn" | "destructive" | "info";
  readonly message: string;
}

export interface StreamBufferEntry {
  readonly text: string;
  readonly authoritative: boolean;
}

export interface StopVoiceListeningOptions {
  readonly sessionId?: string;
  readonly targetPrefix?: string;
  readonly steerMode?: boolean;
}

export interface SpeakVoiceOverrides {
  readonly voiceId?: string;
  readonly modelId?: string;
  readonly speed?: number;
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
  readonly voiceHealth: VoiceHealthResponse | null;
  readonly voiceHealthLoading: boolean;
  readonly voiceOpen: boolean;
  readonly voiceStatus: VoiceSessionStatus;
  readonly voiceError: string | null;
  readonly voiceTranscript: string;
  readonly voiceEngineMeta: string;
  readonly voiceLevels: readonly number[];
  readonly selectedVoiceId: string;
  readonly selectedTtsModel: string;
  readonly autoSendVoice: boolean;
  readonly autoSpeakReplies: boolean;
}

export interface VoiceStoreMethods {
  readonly fetchVoiceHealth: () => Promise<VoiceHealthResponse>;
  readonly speakVoice: (text: string, overrides?: SpeakVoiceOverrides) => Promise<boolean>;
  readonly transcribeVoice: (audioWav: Uint8Array, mimeType?: string) => Promise<VoiceTranscribeOutcome>;
  readonly openVoiceMode: () => void;
  readonly closeVoiceMode: () => void;
  readonly toggleVoiceMode: () => void;
  readonly startVoiceListening: () => Promise<void>;
  readonly stopVoiceListening: (options?: StopVoiceListeningOptions) => Promise<string | null>;
  readonly cancelVoiceActivity: () => void;
  readonly testVoice: () => Promise<boolean>;
  readonly setSelectedVoiceId: (voiceId: string) => void;
  readonly setSelectedTtsModel: (modelId: string) => void;
  readonly setAutoSendVoice: (enabled: boolean) => void;
  readonly setAutoSpeakReplies: (enabled: boolean) => void;
  readonly registerVoiceTurnForReply: (sessionId: string) => void;
}

export interface ControlPlaneStore extends VoiceStoreMethods {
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
const VOICE_ID_STORAGE_KEY = "vibemux_voice_id";
const VOICE_MODEL_STORAGE_KEY = "vibemux_voice_model";
const TEST_VOICE_PHRASE = "Vibemux voice mode is live.";

interface PendingVoiceReply {
  readonly sessionId: string;
  readonly baselineOutput: string;
  readonly baselineOscMessage: string;
  readonly sawWorking: boolean;
}

interface VoiceSliceHost {
  readonly transport: ControlPlaneTransport;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly hasListeners: () => boolean;
  readonly runAction: ControlPlaneStore["runAction"];
}

interface VoiceStoreSlice {
  readonly methods: VoiceStoreMethods;
  readonly maybeTriggerAutoSpeak: (nextState: ControlPlaneState) => void;
  readonly onSessionSelected: (sessionId: string) => void;
  readonly dispose: () => void;
}

function readLocalPref(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key)?.trim() ?? "";
  } catch {
    return "";
  }
}

function writeLocalPref(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    if (value.trim().length > 0) {
      window.localStorage.setItem(key, value.trim());
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    return;
  }
}

function appendBounded(current: string, addition: string): string {
  if (!addition) return current;
  const combined = current + addition;
  return combined.length > MAX_STREAM_BUFFER_CHARS
    ? combined.slice(combined.length - MAX_STREAM_BUFFER_CHARS)
    : combined;
}

function resolveSessionTerminalOutput(state: ControlPlaneState, session: SessionRecord): string {
  const entry = state.streamBuffers[session.id];
  if (entry?.authoritative) return entry.text;
  return `${session.recentOutput}${entry?.text ?? ""}`;
}

function resolveSelectedVoiceId(current: string, health: VoiceHealthResponse): string {
  if (health.voices.length === 0) return current || health.defaultVoiceId;
  if (current && health.voices.some((voice) => voice.id === current)) return current;
  if (health.defaultVoiceId && health.voices.some((voice) => voice.id === health.defaultVoiceId)) {
    return health.defaultVoiceId;
  }
  return health.voices[0]?.id ?? health.defaultVoiceId;
}

function resolveSelectedTtsModel(current: string, health: VoiceHealthResponse): string {
  if (current && (health.ttsModels.length === 0 || health.ttsModels.includes(current))) {
    return current;
  }
  return health.defaultTtsModel || health.ttsModels[0] || DEFAULT_TTS_MODEL;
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
    voiceHealth: null,
    voiceHealthLoading: false,
    voiceOpen: false,
    voiceStatus: "idle",
    voiceError: null,
    voiceTranscript: "",
    voiceEngineMeta: "",
    voiceLevels: IDLE_VOICE_LEVELS,
    selectedVoiceId: readLocalPref(VOICE_ID_STORAGE_KEY),
    selectedTtsModel: readLocalPref(VOICE_MODEL_STORAGE_KEY) || DEFAULT_TTS_MODEL,
    autoSendVoice: true,
    autoSpeakReplies: true,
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
      (chunk) => onChunk(token, sessionId, chunk),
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
        () => onEvent(token),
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

function createVoiceStoreSlice(host: VoiceSliceHost): VoiceStoreSlice {
  let voiceHealthSeq = 0;
  let pendingVoiceReply: PendingVoiceReply | null = null;

  async function transcribeVoice(
    audioWav: Uint8Array,
    mimeType = "audio/wav",
  ): Promise<VoiceTranscribeOutcome> {
    if (!host.transport.transcribeVoice) {
      return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
    }
    return host.transport.transcribeVoice(audioWav, mimeType);
  }

  const controller = new VoiceSessionController({
    transcribe: (audioWav) => transcribeVoice(audioWav, "audio/wav"),
    speak: async (request) => {
      if (!host.transport.speakVoice) {
        return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      }
      return host.transport.speakVoice(request);
    },
    onStateChange: (voiceSnap) => {
      if (!host.hasListeners()) return;
      host.emit({
        ...host.getState(),
        voiceStatus: voiceSnap.status,
        voiceLevels: voiceSnap.levels,
        voiceError: voiceSnap.error,
        voiceTranscript: voiceSnap.transcript,
        voiceEngineMeta: voiceSnap.engineMeta,
      });
    },
  });

  async function speakVoice(text: string, overrides?: SpeakVoiceOverrides): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const current = host.getState();
    const voiceId = overrides?.voiceId ?? (current.selectedVoiceId || current.voiceHealth?.defaultVoiceId);
    const modelId = overrides?.modelId ?? (current.selectedTtsModel || current.voiceHealth?.defaultTtsModel);
    return controller.speak({
      text: trimmed,
      ...(voiceId ? { voiceId } : {}),
      ...(modelId ? { modelId } : {}),
      ...(overrides?.speed !== undefined ? { speed: overrides.speed } : {}),
    });
  }

  async function fetchVoiceHealth(): Promise<VoiceHealthResponse> {
    const token = host.getGeneration();
    const seq = ++voiceHealthSeq;
    host.emit({ ...host.getState(), voiceHealthLoading: true });
    const health = host.transport.fetchVoiceHealth
      ? await host.transport.fetchVoiceHealth()
      : createOfflineVoiceHealth("Voice relay endpoint is unavailable on this transport.");
    if (host.getGeneration() !== token || seq !== voiceHealthSeq) return health;
    const current = host.getState();
    host.emit({
      ...current,
      voiceHealth: health,
      voiceHealthLoading: false,
      selectedVoiceId: resolveSelectedVoiceId(current.selectedVoiceId, health),
      selectedTtsModel: resolveSelectedTtsModel(current.selectedTtsModel, health),
    });
    return health;
  }

  function registerVoiceTurnForReply(sessionId: string): void {
    const current = host.getState();
    if (!current.autoSpeakReplies || !current.snapshot.connected || !sessionId) return;
    const session = current.snapshot.sessions.find((s) => s.id === sessionId);
    if (!session) return;
    pendingVoiceReply = {
      sessionId: session.id,
      baselineOutput: resolveSessionTerminalOutput(current, session),
      baselineOscMessage: session.oscMessage,
      sawWorking: false,
    };
  }

  function maybeTriggerAutoSpeak(nextState: ControlPlaneState): void {
    const pending = pendingVoiceReply;
    if (!pending) return;
    if (!nextState.autoSpeakReplies || !nextState.snapshot.connected) {
      pendingVoiceReply = null;
      return;
    }
    const session = nextState.snapshot.sessions.find((s) => s.id === pending.sessionId);
    if (!session) {
      pendingVoiceReply = null;
      return;
    }
    const osc = normalizeOscState(session);
    if (osc === "archived") {
      pendingVoiceReply = null;
      return;
    }
    if (osc === "working") {
      if (!pending.sawWorking) pendingVoiceReply = { ...pending, sawWorking: true };
      return;
    }
    const currentOut = resolveSessionTerminalOutput(nextState, session);
    const hasDelta = currentOut !== pending.baselineOutput;
    const hasNewOscMessage =
      session.oscMessage.trim().length > 0 && session.oscMessage !== pending.baselineOscMessage;
    const turnFinished =
      osc === "idle"
        ? pending.sawWorking || hasDelta
        : hasDelta || pending.sawWorking || hasNewOscMessage;
    if (!turnFinished) return;
    const reply = extractSpokenReply(pending.baselineOutput, currentOut, session.oscMessage);
    pendingVoiceReply = null;
    if (reply.length > 0) void speakVoice(reply);
  }

  function openVoiceMode(): void {
    const current = host.getState();
    if (!current.voiceOpen) host.emit({ ...current, voiceOpen: true, voiceError: null });
    if (!current.voiceHealth || !current.voiceHealth.available) void fetchVoiceHealth();
  }

  function closeVoiceMode(): void {
    pendingVoiceReply = null;
    controller.cancel();
    host.emit({
      ...host.getState(),
      voiceOpen: false,
      voiceStatus: "idle",
      voiceLevels: IDLE_VOICE_LEVELS,
      voiceError: null,
    });
  }

  const methods: VoiceStoreMethods = {
    fetchVoiceHealth,
    speakVoice,
    transcribeVoice,
    openVoiceMode,
    closeVoiceMode,
    toggleVoiceMode: () => {
      if (host.getState().voiceOpen) closeVoiceMode();
      else openVoiceMode();
    },
    async startVoiceListening(): Promise<void> {
      const current = host.getState();
      if (!current.voiceOpen) host.emit({ ...current, voiceOpen: true, voiceError: null });
      const latest = host.getState();
      if (!latest.voiceHealth) {
        const health = await fetchVoiceHealth();
        if (!health.available) return;
      } else if (!latest.voiceHealth.available) {
        host.emit({
          ...latest,
          voiceStatus: "error",
          voiceError: latest.voiceHealth.error ?? "Bluebox voice engine is offline.",
        });
        return;
      }
      await controller.startListening();
    },
    async stopVoiceListening(options?: StopVoiceListeningOptions): Promise<string | null> {
      const outcome = await controller.stopAndTranscribe();
      if (!outcome || !outcome.ok) return null;
      const transcript = outcome.text.trim();
      if (!transcript) return null;
      const current = host.getState();
      if (current.autoSendVoice && current.snapshot.connected) {
        const targetSession =
          (options?.sessionId
            ? current.snapshot.sessions.find((s) => s.id === options.sessionId)
            : undefined) ?? resolveActiveSession(current.snapshot, current.selectedSessionId, "");
        if (targetSession) {
          const prefix = options?.targetPrefix?.trim() ?? "";
          const payloadText =
            prefix && !transcript.startsWith("@") ? `${prefix} ${transcript}` : transcript;
          const mode: SendMode = options?.steerMode ? "immediate" : "auto";
          if (current.autoSpeakReplies) registerVoiceTurnForReply(targetSession.id);
          const sent = await host.runAction(
            `send:${targetSession.id}`,
            `/api/sessions/${encodeURIComponent(targetSession.id)}/send`,
            { text: payloadText, submit: true, mode },
            mode === "immediate"
              ? `Steered voice prompt to ${targetSession.id}`
              : `Sent voice prompt to ${targetSession.id}`,
          );
          if (!sent.ok) pendingVoiceReply = null;
        }
      }
      return transcript;
    },
    cancelVoiceActivity: () => {
      pendingVoiceReply = null;
      controller.cancel();
    },
    testVoice: async () => {
      const current = host.getState();
      if (current.voiceHealth && !current.voiceHealth.available) {
        host.emit({
          ...current,
          voiceStatus: "error",
          voiceError: current.voiceHealth.error ?? "Bluebox voice engine is offline.",
        });
        return false;
      }
      return speakVoice(TEST_VOICE_PHRASE);
    },
    setSelectedVoiceId: (voiceId) => {
      const trimmed = voiceId.trim();
      writeLocalPref(VOICE_ID_STORAGE_KEY, trimmed);
      const current = host.getState();
      if (current.selectedVoiceId !== trimmed) host.emit({ ...current, selectedVoiceId: trimmed });
    },
    setSelectedTtsModel: (modelId) => {
      const trimmed = modelId.trim();
      if (!trimmed) return;
      writeLocalPref(VOICE_MODEL_STORAGE_KEY, trimmed);
      const current = host.getState();
      if (current.selectedTtsModel !== trimmed) host.emit({ ...current, selectedTtsModel: trimmed });
    },
    setAutoSendVoice: (enabled) => {
      const current = host.getState();
      if (current.autoSendVoice !== enabled) host.emit({ ...current, autoSendVoice: enabled });
    },
    setAutoSpeakReplies: (enabled) => {
      if (!enabled) pendingVoiceReply = null;
      const current = host.getState();
      if (current.autoSpeakReplies !== enabled) host.emit({ ...current, autoSpeakReplies: enabled });
    },
    registerVoiceTurnForReply,
  };

  return {
    methods,
    maybeTriggerAutoSpeak,
    onSessionSelected: (sessionId) => {
      if (pendingVoiceReply && pendingVoiceReply.sessionId !== sessionId) pendingVoiceReply = null;
    },
    dispose: () => {
      pendingVoiceReply = null;
      controller.dispose();
    },
  };
}

async function redeemInitialPairFragment(
  transport: ControlPlaneTransport,
  token: number,
  getGeneration: () => number,
  getState: () => ControlPlaneState,
  emit: (next: ControlPlaneState) => void,
): Promise<void> {
  const fragment = consumeBrowserPairFragment();
  if (fragment.kind === "malformed") {
    emit({
      ...getState(),
      feedback: {
        variant: "destructive",
        message: "Invalid mobile pairing link — please scan a fresh QR code.",
      },
    });
    return;
  }
  if (fragment.kind !== "valid" || !transport.redeemPairing) return;
  emit({ ...getState(), refreshing: true });
  const outcome = await transport.redeemPairing(fragment.code);
  if (getGeneration() !== token) return;
  if (outcome.ok) {
    transport.setAuthToken?.(outcome.redeemed.token);
    emit({
      ...getState(),
      paired: true,
      feedback: { variant: "ok", message: `Paired mobile session (${outcome.redeemed.label})` },
    });
    return;
  }
  emit({
    ...getState(),
    feedback: { variant: "destructive", message: `Pairing failed: ${outcome.error}` },
  });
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

  async function settleMutation(
    token: number,
    result: ActionResult,
    successMessage: string,
  ): Promise<ActionResult> {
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

  const voice = createVoiceStoreSlice({
    transport,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    hasListeners: () => listeners.size > 0,
    runAction,
  });

  const streams = createStreamController(
    transport,
    (token) => {
      if (generation === token) void refresh();
    },
    (token, sessionId, chunk) => {
      if (generation !== token) return;
      const nextState = applyStreamChunkToState(state, sessionId, chunk);
      emit(nextState);
      voice.maybeTriggerAutoSpeak(nextState);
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
    voice.maybeTriggerAutoSpeak(nextState);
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
    await redeemInitialPairFragment(transport, generation, () => generation, () => state, emit);
    await refresh();
  }

  async function loadDiffAndCheckpoints(
    sessionId: string,
    fromTurn?: number,
    toTurn?: number,
  ): Promise<void> {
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

  return {
    ...voice.methods,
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
          voice.dispose();
          streams.closeAll();
        }
      };
    },
    getSnapshot: () => state,
    refresh,
    selectSession: (sessionId) => {
      if (state.selectedSessionId === sessionId) return;
      voice.onSessionSelected(sessionId);
      emit({ ...state, selectedSessionId: sessionId, rollbackError: null });
      if (listeners.size > 0) streams.syncSession(generation, state.snapshot.connected, sessionId);
    },
    runAction,
    deleteAction: async (actionKey, path, successMessage) => {
      const token = generation;
      emit({ ...state, busyAction: actionKey, feedback: null });
      const result = transport.deleteAction
        ? await transport.deleteAction(path)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      return settleMutation(token, result, successMessage);
    },
    loadDiffAndCheckpoints,
    rollbackSession: async (sessionId, turn) => {
      const token = generation;
      emit({ ...state, busyAction: `rollback:${sessionId}:${turn}`, rollbackError: null, feedback: null });
      const result = await transport.postAction(
        `/api/sessions/${encodeURIComponent(sessionId)}/rollback`,
        { turn },
      );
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
    },
    requestPairing: async (baseUrl) => {
      const token = generation;
      const seq = ++pairSeq;
      emit({ ...state, pairingLoading: true, pairingError: null });
      if (!transport.createPairing) {
        emit({ ...state, pairingLoading: false, pairingError: DEFAULT_OFFLINE_REASON });
        return;
      }
      const outcome = await transport.createPairing(baseUrl?.trim() || undefined);
      if (generation !== token || seq !== pairSeq) return;
      emit(
        outcome.ok
          ? { ...state, pairingLoading: false, pairing: outcome.pairing, pairingError: null }
          : { ...state, pairingLoading: false, pairing: null, pairingError: outcome.error },
      );
    },
    clearPairing: () => {
      pairSeq += 1;
      if (state.pairing === null && state.pairingError === null && !state.pairingLoading) return;
      emit({ ...state, pairingLoading: false, pairing: null, pairingError: null });
    },
    search: async (query) => {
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
    },
    clearFeedback: () => {
      if (state.feedback !== null) emit({ ...state, feedback: null });
    },
  };
}

const storesByTransport = new WeakMap<ControlPlaneTransport, ControlPlaneStore>();

export function getControlPlaneStore(
  transport: ControlPlaneTransport = defaultHttpTransport,
): ControlPlaneStore {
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
