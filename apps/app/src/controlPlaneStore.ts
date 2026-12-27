// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"; spec/app/index.md, "Multi-pane workspaces split up to four panes and close safely down to one"; spec/app/index.md, "Story: Pair with a live daemon and recover cleanly from disconnects"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Exit, ManagedRuntime } from "effect";
import { useSyncExternalStore } from "react";
import {
  type AppState,
  type CoordinatorBrain,
  type Event as AppEvent,
  Machine,
  initial as initialAppState,
  machine as appMachineLayer,
} from "../gen/app.effect.vibe";
import { createHttpTransport, defaultHttpTransport } from "./transport.ts";
import {
  applyStructuredStreamEventToState,
  createStructuredStoreSlice,
} from "./structuredStoreSlice.ts";
import { createV2StoreSlice } from "./v2StoreSlice.ts";
import { createV043StoreSlice } from "./v043StoreSlice.ts";
import {
  AUTH_REQUIRED_REASON,
  type ActionResult,
  type ApprovalRespondRequest,
  type CheckpointRestoreRequest,
  type DiffFileAction,
  type DiffFileActionOutcome,
  type PendingApprovalRecord,
  type ProjectDiffFilesResponse,
  type SessionPeekResponse,
  type SessionStatusSnapshot,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceEngineMode,
  type VoiceHistoryEntry,
  type VoiceHistoryRecordOutcome,
  type KeepAwakeOutcome,
  type McpUpstreamMutationOutcome,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  type RexCaptureBlockResponse,
  type RexSessionSummary,
  type RexStatusResponse,
  type SessionResumeExecuteOutcome,
  type SessionResumeStatusResponse,
  type SoftCloseSessionOutcome,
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
  type CoordinatorHarness,
  type CoordinatorSendOutcome,
  type CoordinatorSendRequest,
  type CoordinatorStatusResponse,
  DEFAULT_OFFLINE_REASON,
  DEFAULT_TTS_MODEL,
  type DiscoveredChatCounts,
  type DiscoveredChatDetail,
  type DiscoveredChatFilter,
  type DiscoveredChatHandoffOutcome,
  type DiscoveredChatResumeOutcome,
  type DiscoveredChatSource,
  type DiscoveredChatSummary,
  EMPTY_DISCOVERED_CHAT_COUNTS,
  type FetchDiffOptions,
  type GitDiffScope,
  type GitShipActionResult,
  type GitShipProgressEvent,
  type GitShipRequest,
  type GitShipStatus,
  type NodeBootstrapKind,
  type NodeBootstrapScript,
  type NodeBootstrapScriptOutcome,
  type NodePingOutcome,
  type NodePingResult,
  type NodeScreenUpdateOutcome,
  type PairPeerOutcome,
  type PairPeerRequest,
  type PairingCreateResult,
  type PendingVaultChip,
  type PermissionMode,
  type PostureUpdateOutcome,
  type PreviewSessionOutcome,
  type PreviewSessionResult,
  type PreviewUrlEntry,
  type ProjectScript,
  type RemoteReadinessStatus,
  type RunProjectScriptOutcome,
  type SafetyPosture,
  type SearchHit,
  type SendMode,
  type SessionApprovalResolveOutcome,
  type SessionApprovalResolveRequest,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type SessionGitGenerateMessageOutcome,
  type SessionGitShipOutcome,
  type SessionImplementPlanOutcome,
  type SessionInterruptOutcome,
  type SessionRecord,
  type SessionResizeOutcome,
  type SessionSettingsPatch,
  type SessionSettingsUpdateOutcome,
  type SessionStructuredStreamEvent,
  type SessionSwitchProviderOutcome,
  type SessionSwitchProviderRequest,
  type SessionTurnsResponse,
  type SshHostRecord,
  type SshSessionOpenOutcome,
  type StreamChunkEvent,
  type StructuredItem,
  type StructuredTurn,
  VIBE_COORDINATOR_SESSION_ID,
  type VaultItemDetailOutcome,
  type VaultItemDetailRecord,
  type VaultItemRecord,
  type VaultSearchKindFilter,
  type VaultSearchResponse,
  type VaultSecretRecord,
  type VaultStatusResponse,
  type VoiceHealthResponse,
  type VoiceTranscribeOutcome,
  createOfflineVoiceHealth,
  formatAttachmentBytes,
  hasPairFragmentParam,
  inferAttachmentKind,
  isAllowedAttachmentMimeType,
  isCoordinatorSessionRecord,
  makeDiscoveredChatKey,
  maxAttachmentBytesForKind,
  normalizeOscState,
  parseCoordinatorSend,
  parseNodePingResponse,
  parsePairPeerResponse,
  parsePairFragment,
  resolveActiveSession,
  resolveAttachmentKind,
  validateNodeScreenUrl,
} from "./types.ts";
import { IDLE_VOICE_LEVELS, VoiceSessionController, extractSpokenReply } from "./voiceClient.ts";

export { createHttpTransport, defaultHttpTransport };

export function wireBrainToMachine(brain: CoordinatorBrainWire): CoordinatorBrain {
  switch (brain) {
    case "auto":
      return "BrainAuto";
    case "claude":
      return "BrainClaude";
    case "codex":
      return "BrainCodex";
    default: {
      const exhaustive: never = brain;
      return exhaustive;
    }
  }
}

export function machineBrainToWire(brain: CoordinatorBrain): CoordinatorBrainWire {
  switch (brain) {
    case "BrainAuto":
      return "auto";
    case "BrainClaude":
      return "claude";
    case "BrainCodex":
      return "codex";
    default: {
      const exhaustive: never = brain;
      return exhaustive;
    }
  }
}

export type AppMachineRuntime = ManagedRuntime.ManagedRuntime<Machine, unknown>;

export interface FeedbackMessage {
  readonly variant: "ok" | "warn" | "destructive" | "info";
  readonly message: string;
}

export interface StreamBufferEntry {
  readonly text: string;
  readonly authoritative: boolean;
  readonly version: number;
  readonly lastDelta: string;
  readonly replaced: boolean;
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

export interface ControlPlaneStoreOptions {
  readonly runtime?: AppMachineRuntime;
}

export interface ControlPlaneState {
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly paired: boolean;
  readonly snapshotReceivedAt: number;
  readonly snapshot: ControlPlaneSnapshot;
  readonly selectedSessionId: string;
  readonly splitOpen: boolean;
  readonly splitSessionId: string;
  readonly streamBuffers: Readonly<Record<string, StreamBufferEntry>>;
  readonly pendingAttachmentsBySession: Readonly<Record<string, readonly AttachmentRecord[]>>;
  readonly sessionAttachmentsBySession: Readonly<Record<string, readonly AttachmentRecord[]>>;
  readonly attachmentBlobUrlById: Readonly<Record<string, string>>;
  readonly attachmentUploadingBySession: Readonly<Record<string, boolean>>;
  readonly attachmentErrorBySession: Readonly<Record<string, string | null>>;
  readonly posture: SafetyPosture;
  readonly postureLoading: boolean;
  readonly configData: ConfigResponse | null;
  readonly configRevision: number;
  readonly configLoading: boolean;
  readonly configLoaded: boolean;
  readonly configError: string | null;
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
  readonly liveVoiceOpen: boolean;
  readonly dictateError: string | null;
  readonly voiceError: string | null;
  readonly voiceTranscript: string;
  readonly voiceEngineMeta: string;
  readonly voiceLevels: readonly number[];
  readonly selectedVoiceId: string;
  readonly selectedTtsModel: string;
  readonly autoSendVoice: boolean;
  readonly autoSpeakReplies: boolean;
  readonly discoveredChats: readonly DiscoveredChatSummary[];
  readonly discoveredChatCounts: DiscoveredChatCounts;
  readonly discoveredChatsLoading: boolean;
  readonly discoveredChatsLoaded: boolean;
  readonly discoveredChatsError: string | null;
  readonly discoveredChatFilter: DiscoveredChatFilter;
  readonly selectedDiscoveredChatKey: string;
  readonly discoveredChatDetailByKey: Readonly<Record<string, DiscoveredChatDetail | null>>;
  readonly discoveredChatDetailLoading: boolean;
  readonly discoveredChatDetailError: string | null;
  readonly sshHosts: readonly SshHostRecord[];
  readonly sshHostsLoading: boolean;
  readonly sshHostsLoaded: boolean;
  readonly nodePingResultsById: Readonly<Record<string, NodePingResult>>;
  readonly nodePingLoading: boolean;
  readonly nodePingError: string | null;
  readonly pairPeerError: string | null;
  readonly bootstrapScript: NodeBootstrapScript | null;
  readonly bootstrapScriptLoading: boolean;
  readonly bootstrapScriptError: string | null;
  readonly coordinatorStatus: CoordinatorStatusResponse | null;
  readonly coordinatorLoaded: boolean;
  readonly coordinatorError: string | null;
  readonly coordinatorBrain: CoordinatorBrainWire;
  readonly coordinatorActiveHarness: CoordinatorHarness;
  readonly coordinatorActive: boolean;
  readonly previewOpen: boolean;
  readonly previewUrl: string;
  readonly previewLabel: string;
  readonly previewUrlsBySession: Readonly<Record<string, readonly PreviewUrlEntry[]>>;
  readonly previewUrlsLoading: boolean;
  readonly previewSession: PreviewSessionResult | null;
  readonly nodeScreenErrorById: Readonly<Record<string, string | null>>;
  readonly antigravityCreateError: string | null;
  readonly vaultStatus: VaultStatusResponse | null;
  readonly vaultSearchLoading: boolean;
  readonly vaultSearchResult: VaultSearchResponse | null;
  readonly vaultSearchError: string | null;
  readonly vaultItemPreview: VaultItemDetailRecord | null;
  readonly vaultItemPreviewLoading: boolean;
  readonly vaultItemPreviewError: string | null;
  readonly pendingVaultChipsBySession: Readonly<Record<string, readonly PendingVaultChip[]>>;
  readonly turnsBySession: Readonly<Record<string, readonly StructuredTurn[]>>;
  readonly itemsBySession: Readonly<Record<string, readonly StructuredItem[]>>;
  readonly turnsLoadingBySession: Readonly<Record<string, boolean>>;
  readonly diffScopeBySession: Readonly<Record<string, GitDiffScope>>;
  readonly gitShipStatusBySession: Readonly<Record<string, GitShipStatus | null>>;
  readonly gitShipLoadingBySession: Readonly<Record<string, boolean>>;
  readonly gitShipProgressBySession: Readonly<Record<string, readonly GitShipProgressEvent[]>>;
  readonly gitShipLastResultBySession: Readonly<Record<string, GitShipActionResult | null>>;
  readonly gitShipErrorBySession: Readonly<Record<string, string | null>>;
  readonly projectScriptsByProject: Readonly<Record<string, readonly ProjectScript[]>>;
  readonly projectScriptsLoadingByProject: Readonly<Record<string, boolean>>;
  readonly agentStatuses: readonly SessionStatusSnapshot[];
  readonly pendingApprovals: readonly PendingApprovalRecord[];
  readonly projectDiffFilesByProject: Readonly<Record<string, ProjectDiffFilesResponse>>;
  readonly projectDiffFilesLoading: boolean;
  readonly voiceEngineConfig: VoiceEngineConfigResponse | null;
  readonly voiceConfigLoading: boolean;
  readonly voiceHistory: readonly VoiceHistoryEntry[];
  readonly voiceHistoryLoading: boolean;
  readonly mcpUpstreams: readonly McpUpstreamPublicRecord[];
  readonly mcpUpstreamsLoading: boolean;
  readonly resumeStatusBySession: Readonly<Record<string, SessionResumeStatusResponse | null>>;
  readonly resumeLoadingBySession: Readonly<Record<string, boolean>>;
  readonly rexStatus: RexStatusResponse | null;
  readonly rexSessions: readonly RexSessionSummary[];
  readonly rexLoading: boolean;
  readonly rexLoaded: boolean;
  readonly rexError: string | null;
  readonly remoteStatus: RemoteReadinessStatus | null;
  readonly remoteStatusLoading: boolean;
  readonly remoteStatusLoaded: boolean;
  readonly remoteStatusError: string | null;
}

export interface VoiceStoreMethods {
  readonly fetchVoiceHealth: () => Promise<VoiceHealthResponse>;
  readonly transcribeVoice: (audioWav: Uint8Array, mimeType?: string) => Promise<VoiceTranscribeOutcome>;
  readonly startDictation: () => Promise<boolean>;
  readonly stopDictation: () => Promise<string | null>;
  readonly clearDictateError: () => void;
  readonly closeLiveVoiceMode: () => void;
  readonly toggleLiveVoiceMode: () => void;
  readonly startLiveVoice: () => Promise<boolean>;
  readonly submitLiveVoiceTurn: (options?: StopVoiceListeningOptions) => Promise<string | null>;
  readonly bargeInLiveVoice: () => Promise<boolean>;
  readonly stopVoice: () => Promise<void>;
  readonly setHandsFree: (handsFree: boolean) => Promise<void>;
  readonly testVoice: () => Promise<boolean>;
  readonly setSelectedVoiceId: (voiceId: string) => void;
  readonly setSelectedTtsModel: (modelId: string) => void;
  readonly setAutoSendVoice: (enabled: boolean) => void;
  readonly setAutoSpeakReplies: (enabled: boolean) => void;
  readonly registerVoiceTurnForReply: (sessionId: string) => void;
}

export interface ControlPlaneStore extends VoiceStoreMethods {
  readonly loadModelConnections: NonNullable<ControlPlaneTransport["fetchModelConnections"]>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ControlPlaneState;
  readonly getMachineState: () => Promise<AppState>;
  readonly refresh: () => Promise<void>;
  readonly selectSession: (sessionId: string) => void;
  readonly openSplit: (sessionId?: string) => void;
  readonly setSplitSession: (sessionId: string) => void;
  readonly closeSplit: () => void;
  readonly loadPosture: () => Promise<SafetyPosture | null>;
  readonly setSafetyPosture: (posture: SafetyPosture) => Promise<PostureUpdateOutcome>;
  readonly loadConfig: () => Promise<ConfigResponse | null>;
  readonly saveConfig: (request: ConfigUpdateRequest) => Promise<ConfigUpdateOutcome>;
  readonly loadSessionAttachments: (sessionId: string) => Promise<readonly AttachmentRecord[]>;
  readonly uploadAttachment: (
    sessionId: string,
    request: AttachmentUploadRequest,
  ) => Promise<AttachmentUploadOutcome>;
  readonly removePendingAttachment: (sessionId: string, attachmentId: string) => void;
  readonly clearPendingAttachments: (sessionId: string) => void;
  readonly clearAttachmentError: (sessionId: string) => void;
  readonly sendRawInput: (sessionId: string, text: string) => Promise<ActionResult>;
  readonly resizeSession: (
    sessionId: string,
    cols: number,
    rows: number,
  ) => Promise<SessionResizeOutcome>;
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
    scope?: GitDiffScope,
  ) => Promise<void>;
  readonly loadSessionDiff: (
    sessionId: string,
    options?: FetchDiffOptions,
  ) => Promise<void>;
  readonly rollbackSession: (
    sessionId: string,
    turn: number,
    rollbackConversation?: boolean,
  ) => Promise<ActionResult>;
  readonly loadSessionTurns: (
    sessionId: string,
    limit?: number,
  ) => Promise<SessionTurnsResponse | null>;
  readonly interruptSession: (sessionId: string) => Promise<SessionInterruptOutcome>;
  readonly resolveSessionApproval: (
    sessionId: string,
    requestId: string,
    request: SessionApprovalResolveRequest,
  ) => Promise<SessionApprovalResolveOutcome>;
  readonly updateSessionSettings: (
    sessionId: string,
    patch: SessionSettingsPatch,
  ) => Promise<SessionSettingsUpdateOutcome>;
  readonly switchSessionProvider: (
    sessionId: string,
    request: SessionSwitchProviderRequest,
  ) => Promise<SessionSwitchProviderOutcome>;
  readonly implementSessionPlan: (
    sessionId: string,
    planId: string,
    target?: "same_session" | "new_session",
  ) => Promise<SessionImplementPlanOutcome>;
  readonly loadGitShipStatus: (sessionId: string) => Promise<GitShipStatus | null>;
  readonly generateGitShipMessage: (
    sessionId: string,
    kind?: "commit" | "pr",
  ) => Promise<SessionGitGenerateMessageOutcome>;
  readonly runGitShip: (
    sessionId: string,
    request: GitShipRequest,
  ) => Promise<SessionGitShipOutcome>;
  readonly loadProjectScripts: (projectId: string) => Promise<readonly ProjectScript[]>;
  readonly runProjectScript: (
    projectId: string,
    scriptId: string,
    sessionId?: string,
  ) => Promise<RunProjectScriptOutcome>;
  readonly refreshAgentStatuses: () => Promise<readonly SessionStatusSnapshot[]>;
  readonly refreshPendingApprovals: (sessionId?: string) => Promise<readonly PendingApprovalRecord[]>;
  readonly peekSession: (sessionId: string, maxChars?: number) => Promise<SessionPeekResponse | null>;
  readonly putSessionPrompt: (sessionId: string, text: string, submit?: boolean) => Promise<ActionResult>;
  readonly respondPendingApproval: (
    sessionId: string,
    request: ApprovalRespondRequest,
  ) => Promise<ActionResult>;
  readonly loadProjectDiffFiles: (projectId: string) => Promise<ProjectDiffFilesResponse | null>;
  readonly runProjectDiffFileAction: (
    projectId: string,
    path: string,
    action: DiffFileAction,
  ) => Promise<DiffFileActionOutcome>;
  readonly restoreSessionCheckpoint: (
    sessionId: string,
    checkpointId: string,
    request?: CheckpointRestoreRequest,
  ) => Promise<ActionResult>;
  readonly loadVoiceEngineConfig: () => Promise<VoiceEngineConfigResponse | null>;
  readonly updateVoiceEngineConfig: (
    patch: VoiceEngineConfigPatch,
  ) => Promise<VoiceEngineConfigResponse | null>;
  readonly loadVoiceHistory: (query?: string, limit?: number) => Promise<readonly VoiceHistoryEntry[]>;
  readonly recordVoiceHistoryEntry: (input: {
    readonly rawText: string;
    readonly engine?: string;
    readonly appOrProject?: string;
    readonly durationMs?: number;
  }) => Promise<VoiceHistoryRecordOutcome>;
  readonly setSessionAlwaysResume: (
    sessionId: string,
    enabled: boolean,
    maxAttempts?: number,
  ) => Promise<ActionResult>;
  readonly setKeepAwakeEnabled: (enabled: boolean) => Promise<KeepAwakeOutcome>;
  readonly closeSessionWithGrace: (
    sessionId: string,
    graceSec?: number,
  ) => Promise<SoftCloseSessionOutcome>;
  readonly undoCloseSession: (sessionId: string) => Promise<ActionResult>;
  readonly loadMcpUpstreams: () => Promise<readonly McpUpstreamPublicRecord[]>;
  readonly registerMcpUpstream: (
    input: McpUpstreamRegisterInput,
  ) => Promise<McpUpstreamMutationOutcome>;
  readonly removeMcpUpstream: (name: string) => Promise<ActionResult>;
  readonly loadSessionResume: (sessionId: string) => Promise<SessionResumeStatusResponse | null>;
  readonly executeSessionResume: (sessionId: string) => Promise<SessionResumeExecuteOutcome>;
  readonly clearSessionResume: (sessionId: string) => Promise<ActionResult>;
  readonly loadRexSessions: () => Promise<void>;
  readonly captureRexBlock: (
    blockId: string,
    lines?: number,
  ) => Promise<RexCaptureBlockResponse | null>;
  readonly sendToRexBlock: (
    blockId: string,
    text: string,
    submit?: boolean,
  ) => Promise<ActionResult>;
  readonly loadRemoteStatus: () => Promise<RemoteReadinessStatus | null>;
  readonly requestPairing: (baseUrl?: string) => Promise<void>;
  readonly clearPairing: () => void;
  readonly search: (query: string) => Promise<void>;
  readonly clearFeedback: () => void;
  readonly loadDiscoveredChats: (
    source?: DiscoveredChatFilter,
    options?: { readonly silent?: boolean },
  ) => Promise<void>;
  readonly setDiscoveredChatFilter: (source: DiscoveredChatFilter) => void;
  readonly selectDiscoveredChat: (source: DiscoveredChatSource, id: string) => Promise<void>;
  readonly clearSelectedDiscoveredChat: () => void;
  readonly resumeDiscoveredChat: (
    chat: DiscoveredChatSummary,
    permissionMode?: PermissionMode,
  ) => Promise<DiscoveredChatResumeOutcome>;
  readonly handoffDiscoveredChatToCoordinator: (
    chat: DiscoveredChatSummary,
    prompt?: string,
  ) => Promise<DiscoveredChatHandoffOutcome>;
  readonly setCoordinatorActive: (active: boolean) => void;
  readonly openCoordinatorPanel: () => void;
  readonly loadCoordinator: (options?: {
    readonly silent?: boolean;
  }) => Promise<CoordinatorStatusResponse | null>;
  readonly setCoordinatorBrain: (
    brain: CoordinatorBrainWire,
  ) => Promise<CoordinatorBrainUpdateOutcome>;
  readonly sendCoordinatorMessage: (
    request: CoordinatorSendRequest,
  ) => Promise<CoordinatorSendOutcome>;
  readonly sendCoordinatorRawInput: (text: string) => Promise<ActionResult>;
  readonly markBrowsingHistory: () => void;
  readonly markFollowBottom: () => void;
  readonly loadSshHosts: () => Promise<void>;
  readonly openSshSession: (
    host: string,
    options?: { readonly projectId?: string; readonly command?: string },
  ) => Promise<SshSessionOpenOutcome>;
  readonly pairPeerNode: (request: PairPeerRequest) => Promise<PairPeerOutcome>;
  readonly pingNodes: (nodeId?: string) => Promise<NodePingOutcome>;
  readonly loadNodeBootstrapScript: (
    host: string,
    kind?: NodeBootstrapKind,
  ) => Promise<NodeBootstrapScriptOutcome>;
  readonly clearNodeBootstrapScript: () => void;
  readonly openPreview: (options?: {
    readonly url?: string;
    readonly label?: string;
    readonly sessionId?: string;
  }) => void;
  readonly closePreview: () => void;
  readonly togglePreview: (sessionId?: string) => void;
  readonly setPreviewUrl: (url: string, label?: string) => void;
  readonly loadSessionPreviewUrls: (sessionId: string) => Promise<readonly PreviewUrlEntry[]>;
  readonly ensurePreviewSession: () => Promise<PreviewSessionOutcome>;
  readonly setNodeScreenUrl: (
    nodeId: string,
    vncUrl: string | null,
  ) => Promise<NodeScreenUpdateOutcome>;
  readonly clearNodeScreenError: (nodeId: string) => void;
  readonly createAntigravityChat: (
    request: AntigravityCreateRequest,
  ) => Promise<AntigravityConversationOutcome>;
  readonly updateAntigravityChat: (
    id: string,
    request: AntigravityUpdateRequest,
  ) => Promise<AntigravityConversationOutcome>;
  readonly clearAntigravityCreateError: () => void;
  readonly loadVaultStatus: () => Promise<VaultStatusResponse | null>;
  readonly searchVault: (
    query: string,
    options?: {
      readonly limit?: number;
      readonly includeSecrets?: boolean;
      readonly kind?: VaultSearchKindFilter;
    },
  ) => Promise<VaultSearchResponse | null>;
  readonly loadVaultItemDetail: (itemId: string) => Promise<VaultItemDetailOutcome>;
  readonly clearVaultItemPreview: () => void;
  readonly addPendingVaultItem: (sessionId: string, item: VaultItemRecord) => void;
  readonly addPendingVaultSecret: (sessionId: string, secret: VaultSecretRecord) => void;
  readonly removePendingVaultChip: (sessionId: string, chipKey: string) => void;
  readonly clearPendingVaultChips: (sessionId: string) => void;
}

const MAX_STREAM_BUFFER_CHARS = 65536;
const VOICE_ID_STORAGE_KEY = "vibemux_voice_id";
const VOICE_MODEL_STORAGE_KEY = "vibemux_voice_model";
const TEST_VOICE_PHRASE = "Vibemux voice mode is live.";

interface MachineDriver {
  readonly getState: () => Promise<AppState>;
  readonly send: (event: AppEvent) => Promise<{ readonly accepted: boolean; readonly state: AppState }>;
}

function createMachineDriver(runtime: AppMachineRuntime): MachineDriver {
  async function getState(): Promise<AppState> {
    const exit = await runtime.runPromiseExit(Machine.use((m) => m.get()));
    return Exit.isSuccess(exit) ? exit.value : initialAppState;
  }

  async function send(
    event: AppEvent,
  ): Promise<{ readonly accepted: boolean; readonly state: AppState }> {
    const exit = await runtime.runPromiseExit(Machine.use((m) => m.send(event)));
    if (Exit.isSuccess(exit)) {
      return { accepted: true, state: exit.value };
    }
    return { accepted: false, state: await getState() };
  }

  return { getState, send };
}

type ActivePlaybackKind = "live-reply" | "test" | null;

interface PendingVoiceReply {
  readonly sessionId: string;
  readonly baselineOutput: string;
  readonly baselineOscMessage: string;
  readonly sawWorking: boolean;
}

interface VoiceSliceHost {
  readonly transport: ControlPlaneTransport;
  readonly machine: MachineDriver;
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
  readonly onConnectionReset: () => void;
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

export function resolveSessionTerminalOutput(state: ControlPlaneState, session: SessionRecord): string {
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
    splitOpen: false,
    splitSessionId: "",
    streamBuffers: {},
    pendingAttachmentsBySession: {},
    sessionAttachmentsBySession: {},
    attachmentBlobUrlById: {},
    attachmentUploadingBySession: {},
    attachmentErrorBySession: {},
    posture: "supervised",
    postureLoading: false,
    configData: null,
    configRevision: 0,
    configLoading: false,
    configLoaded: false,
    configError: null,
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
    liveVoiceOpen: false,
    dictateError: null,
    voiceError: null,
    voiceTranscript: "",
    voiceEngineMeta: "",
    voiceLevels: IDLE_VOICE_LEVELS,
    selectedVoiceId: readLocalPref(VOICE_ID_STORAGE_KEY),
    selectedTtsModel: readLocalPref(VOICE_MODEL_STORAGE_KEY) || DEFAULT_TTS_MODEL,
    autoSendVoice: true,
    autoSpeakReplies: true,
    discoveredChats: [],
    discoveredChatCounts: EMPTY_DISCOVERED_CHAT_COUNTS,
    discoveredChatsLoading: false,
    discoveredChatsLoaded: false,
    discoveredChatsError: null,
    discoveredChatFilter: "all",
    selectedDiscoveredChatKey: "",
    discoveredChatDetailByKey: {},
    discoveredChatDetailLoading: false,
    discoveredChatDetailError: null,
    sshHosts: [],
    sshHostsLoading: false,
    sshHostsLoaded: false,
    nodePingResultsById: {},
    nodePingLoading: false,
    nodePingError: null,
    pairPeerError: null,
    bootstrapScript: null,
    bootstrapScriptLoading: false,
    bootstrapScriptError: null,
    coordinatorStatus: null,
    coordinatorLoaded: false,
    coordinatorError: null,
    coordinatorBrain: "auto",
    coordinatorActiveHarness: "claude",
    coordinatorActive: false,
    previewOpen: false,
    previewUrl: "",
    previewLabel: "",
    previewUrlsBySession: {},
    previewUrlsLoading: false,
    previewSession: null,
    nodeScreenErrorById: {},
    antigravityCreateError: null,
    vaultStatus: null,
    vaultSearchLoading: false,
    vaultSearchResult: null,
    vaultSearchError: null,
    vaultItemPreview: null,
    vaultItemPreviewLoading: false,
    vaultItemPreviewError: null,
    pendingVaultChipsBySession: {},
    turnsBySession: {},
    itemsBySession: {},
    turnsLoadingBySession: {},
    diffScopeBySession: {},
    gitShipStatusBySession: {},
    gitShipLoadingBySession: {},
    gitShipProgressBySession: {},
    gitShipLastResultBySession: {},
    gitShipErrorBySession: {},
    projectScriptsByProject: {},
    projectScriptsLoadingByProject: {},
    agentStatuses: [],
    pendingApprovals: [],
    projectDiffFilesByProject: {},
    projectDiffFilesLoading: false,
    voiceEngineConfig: null,
    voiceConfigLoading: false,
    voiceHistory: [],
    voiceHistoryLoading: false,
    mcpUpstreams: [],
    mcpUpstreamsLoading: false,
    resumeStatusBySession: {},
    resumeLoadingBySession: {},
    rexStatus: null,
    rexSessions: [],
    rexLoading: false,
    rexLoaded: false,
    rexError: null,
    remoteStatus: null,
    remoteStatusLoading: false,
    remoteStatusLoaded: false,
    remoteStatusError: null,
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
  const version = (previous?.version ?? 0) + 1;
  const nextEntry: StreamBufferEntry = chunk.seq === 0
    ? {
        text: appendBounded("", chunk.text),
        authoritative: true,
        version,
        lastDelta: chunk.text,
        replaced: true,
      }
    : {
        text: appendBounded(previous?.text ?? "", chunk.text),
        authoritative: previous?.authoritative ?? false,
        version,
        lastDelta: chunk.text,
        replaced: false,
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
  const fallback =
    snapshot.sessions.find((s) => !s.archived && s.parentId === null && !isCoordinatorSessionRecord(s)) ??
    snapshot.sessions.find((s) => !s.archived && !isCoordinatorSessionRecord(s)) ??
    snapshot.sessions.find((s) => !s.archived && s.parentId === null) ??
    snapshot.sessions.find((s) => !s.archived) ??
    snapshot.sessions[0];
  return fallback?.id ?? "";
}

function formatActionError(result: ActionResult, fallback: string): string {
  const detail = result.error || fallback;
  return result.code ? `${result.code}: ${detail}` : detail;
}

function pickSplitSessionId(
  snapshot: ControlPlaneSnapshot,
  primaryId: string,
  preferredId: string,
): string {
  if (!snapshot.connected) return preferredId;
  if (preferredId && snapshot.sessions.some((s) => s.id === preferredId)) return preferredId;
  const other =
    snapshot.sessions.find((s) => !s.archived && s.id !== primaryId) ??
    snapshot.sessions.find((s) => s.id !== primaryId) ??
    snapshot.sessions.find((s) => s.id === primaryId) ??
    snapshot.sessions[0];
  return other?.id ?? "";
}

function collectActiveStreamSessionIds(state: ControlPlaneState): readonly string[] {
  const ids: string[] = [];
  if (state.selectedSessionId) ids.push(state.selectedSessionId);
  if (state.splitOpen && state.splitSessionId && state.splitSessionId !== state.selectedSessionId) {
    ids.push(state.splitSessionId);
  }
  if (state.coordinatorActive) {
    const coordId = state.snapshot.connected
      ? (state.snapshot.coordinator?.sessionId ?? VIBE_COORDINATOR_SESSION_ID)
      : VIBE_COORDINATOR_SESSION_ID;
    if (!ids.includes(coordId)) ids.push(coordId);
  }
  return ids;
}

interface StreamController {
  readonly syncSessions: (token: number, connected: boolean, sessionIds: readonly string[]) => void;
  readonly ensureEvents: (token: number, connected: boolean, sessionIds: readonly string[]) => void;
  readonly closeAll: () => void;
}

function createStreamController(
  transport: ControlPlaneTransport,
  onEvent: (token: number, event: ControlPlaneSseEvent) => void,
  onChunk: (token: number, sessionId: string, chunk: StreamChunkEvent) => void,
  onStructuredEvent: (token: number, sessionId: string, event: SessionStructuredStreamEvent) => void,
  onAuthRejected: (token: number) => void,
): StreamController {
  let eventsUnsub: (() => void) | null = null;
  const sessionUnsubs = new Map<string, () => void>();

  function closeAllSessions(): void {
    for (const unsub of sessionUnsubs.values()) {
      unsub();
    }
    sessionUnsubs.clear();
  }

  function closeAll(): void {
    if (eventsUnsub) {
      eventsUnsub();
      eventsUnsub = null;
    }
    closeAllSessions();
  }

  function syncSessions(token: number, connected: boolean, sessionIds: readonly string[]): void {
    if (!connected) {
      closeAllSessions();
      return;
    }
    const desired = new Set(sessionIds.filter((id) => id.length > 0));
    for (const [existingId, unsub] of Array.from(sessionUnsubs.entries())) {
      if (!desired.has(existingId)) {
        unsub();
        sessionUnsubs.delete(existingId);
      }
    }
    for (const sessionId of desired) {
      if (sessionUnsubs.has(sessionId)) continue;
      const unsub = transport.subscribeSessionStream(
        sessionId,
        (chunk) => onChunk(token, sessionId, chunk),
        (status) => {
          sessionUnsubs.delete(sessionId);
          if (status === 401 || status === 403) onAuthRejected(token);
        },
        (event) => onStructuredEvent(token, sessionId, event),
      );
      sessionUnsubs.set(sessionId, unsub);
    }
  }

  function ensureEvents(token: number, connected: boolean, sessionIds: readonly string[]): void {
    if (!connected) {
      closeAll();
      return;
    }
    if (!eventsUnsub) {
      eventsUnsub = transport.subscribeEvents(
        (event) => onEvent(token, event ?? "change"),
        (status) => {
          eventsUnsub = null;
          if (status === 401 || status === 403) onAuthRejected(token);
        },
      );
    }
    syncSessions(token, connected, sessionIds);
  }

  return { syncSessions, ensureEvents, closeAll };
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
  validIds.add(VIBE_COORDINATOR_SESSION_ID);
  const validNodeIds = new Set(snapshot.nodes.map((n) => n.id));
  const validProjectIds = new Set(snapshot.projects.map((p) => p.id));
  const nextSessionId = pickNextSessionId(snapshot, state.selectedSessionId);
  const nextSplitSessionId = state.splitOpen
    ? pickSplitSessionId(snapshot, nextSessionId, state.splitSessionId)
    : "";
  const coord = snapshot.coordinator;
  return {
    ...state,
    loading: false,
    refreshing: false,
    snapshotReceivedAt: now,
    snapshot,
    posture: snapshot.posture ?? state.posture,
    coordinatorBrain: coord?.brain ?? state.coordinatorBrain,
    coordinatorActiveHarness: coord?.activeHarness ?? state.coordinatorActiveHarness,
    selectedSessionId: nextSessionId,
    splitSessionId: nextSplitSessionId,
    streamBuffers: pruneRecordByIds(state.streamBuffers, validIds),
    pendingAttachmentsBySession: pruneRecordByIds(state.pendingAttachmentsBySession, validIds),
    sessionAttachmentsBySession: pruneRecordByIds(state.sessionAttachmentsBySession, validIds),
    attachmentUploadingBySession: pruneRecordByIds(state.attachmentUploadingBySession, validIds),
    attachmentErrorBySession: pruneRecordByIds(state.attachmentErrorBySession, validIds),
    checkpointsBySession: pruneRecordByIds(state.checkpointsBySession, validIds),
    diffBySession: pruneRecordByIds(state.diffBySession, validIds),
    nodePingResultsById: pruneRecordByIds(state.nodePingResultsById, validNodeIds),
    previewUrlsBySession: pruneRecordByIds(state.previewUrlsBySession, validIds),
    pendingVaultChipsBySession: pruneRecordByIds(state.pendingVaultChipsBySession, validIds),
    nodeScreenErrorById: pruneRecordByIds(state.nodeScreenErrorById, validNodeIds),
    turnsBySession: pruneRecordByIds(state.turnsBySession, validIds),
    itemsBySession: pruneRecordByIds(state.itemsBySession, validIds),
    turnsLoadingBySession: pruneRecordByIds(state.turnsLoadingBySession, validIds),
    diffScopeBySession: pruneRecordByIds(state.diffScopeBySession, validIds),
    gitShipStatusBySession: pruneRecordByIds(state.gitShipStatusBySession, validIds),
    gitShipLoadingBySession: pruneRecordByIds(state.gitShipLoadingBySession, validIds),
    gitShipProgressBySession: pruneRecordByIds(state.gitShipProgressBySession, validIds),
    gitShipLastResultBySession: pruneRecordByIds(state.gitShipLastResultBySession, validIds),
    gitShipErrorBySession: pruneRecordByIds(state.gitShipErrorBySession, validIds),
    projectScriptsByProject: pruneRecordByIds(state.projectScriptsByProject, validProjectIds),
    projectScriptsLoadingByProject: pruneRecordByIds(
      state.projectScriptsLoadingByProject,
      validProjectIds,
    ),
    ...(snapshot.mcpUpstreams !== undefined ? { mcpUpstreams: snapshot.mcpUpstreams } : {}),
    resumeStatusBySession: pruneRecordByIds(state.resumeStatusBySession, validIds),
    resumeLoadingBySession: pruneRecordByIds(state.resumeLoadingBySession, validIds),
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

async function ensureConnecting(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.connection === "ConnUnpaired" || current.connection === "ConnOffline") {
    await machine.send({ type: "beginConnect" });
  }
}

async function syncConnectionLive(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.connection === "ConnLive") return;
  if (current.connection === "ConnUnpaired" || current.connection === "ConnOffline") {
    await machine.send({ type: "beginConnect" });
  }
  await machine.send({ type: "pairSucceeded" });
}

async function syncConnectionOffline(
  machine: MachineDriver,
  authRequired: boolean,
): Promise<void> {
  const current = await machine.getState();
  if (authRequired) {
    if (current.connection !== "ConnUnpaired") {
      await machine.send({ type: "unpair" });
    }
    return;
  }
  if (current.connection === "ConnConnecting" || current.connection === "ConnLive") {
    await machine.send({ type: "connectionLost" });
  }
}

async function syncCoordinatorBrainInMachine(
  machine: MachineDriver,
  brain: CoordinatorBrainWire,
): Promise<void> {
  const target = wireBrainToMachine(brain);
  const current = await machine.getState();
  if (current.coordinatorBrain !== target) {
    await machine.send({ type: "selectCoordinatorBrain", brain: target });
  }
}

async function syncScrollBrowsingHistory(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.scrollMode === "ScrollFollowBottom") {
    await machine.send({ type: "browseHistory" });
  }
}

async function syncScrollFollowBottom(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.scrollMode === "ScrollBrowsingHistory") {
    await machine.send({ type: "jumpToBottom" });
  }
}

async function syncSplitPaneOpened(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.activePanel === "PanelWorkspace" && current.paneCount < 4) {
    await machine.send({ type: "splitPane" });
  }
}

async function syncSplitPaneClosed(machine: MachineDriver): Promise<void> {
  const current = await machine.getState();
  if (current.paneCount > 1) {
    await machine.send({ type: "closePane" });
  }
}

interface VoiceRuntimeCore {
  readonly controller: VoiceSessionController;
  readonly fetchVoiceHealth: () => Promise<VoiceHealthResponse>;
  readonly ensureVoiceHealthReady: () => Promise<VoiceHealthResponse>;
  readonly transcribeVoice: (audioWav: Uint8Array, mimeType?: string) => Promise<VoiceTranscribeOutcome>;
  readonly playSpeechInMachine: (
    text: string,
    kind: "live-reply" | "test",
    overrides?: SpeakVoiceOverrides,
  ) => Promise<boolean>;
  readonly registerVoiceTurnForReply: (sessionId: string) => void;
  readonly clearPendingReply: () => void;
  readonly cancelPlaybackAndCapture: () => void;
  readonly maybeTriggerAutoSpeak: (nextState: ControlPlaneState) => void;
  readonly onSessionSelected: (sessionId: string) => void;
  readonly dispose: () => void;
}

async function enterVoiceSpeakingPhase(machine: MachineDriver): Promise<boolean> {
  const current = await machine.getState();
  if (current.connection !== "ConnLive") return false;
  if (current.voice === "VoiceLiveThinking") {
    return (await machine.send({ type: "beginVoiceReply" })).accepted;
  }
  if (current.voice === "VoiceIdle") {
    const listening = await machine.send({ type: "startLiveVoice" });
    if (!listening.accepted) return false;
    const thinking = await machine.send({ type: "submitVoiceTurn" });
    if (!thinking.accepted) {
      await machine.send({ type: "stopVoice" });
      return false;
    }
    const speaking = await machine.send({ type: "beginVoiceReply" });
    if (!speaking.accepted) {
      await machine.send({ type: "stopVoice" });
      return false;
    }
    return true;
  }
  return false;
}

function createVoiceRuntimeCore(host: VoiceSliceHost): VoiceRuntimeCore {
  let voiceHealthSeq = 0;
  let pendingVoiceReply: PendingVoiceReply | null = null;
  let activePlaybackKind: ActivePlaybackKind = null;
  let playbackToken = 0;

  async function transcribeVoice(
    audioWav: Uint8Array,
    mimeType = "audio/wav",
  ): Promise<VoiceTranscribeOutcome> {
    if (!host.transport.transcribeVoice) {
      return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
    }
    const cfg = host.getState().voiceEngineConfig;
    const engine: VoiceEngineMode | undefined =
      cfg?.engine === "hex-local" && cfg.hexAvailable ? "hex-local" : cfg?.engine;
    return host.transport.transcribeVoice(audioWav, mimeType, engine);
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

  async function ensureVoiceHealthReady(): Promise<VoiceHealthResponse> {
    const current = host.getState();
    return current.voiceHealth ?? fetchVoiceHealth();
  }

  async function completePlayback(
    token: number,
    kind: ActivePlaybackKind,
    playbackError?: string,
  ): Promise<void> {
    if (token !== playbackToken || activePlaybackKind !== kind) return;
    activePlaybackKind = null;
    if (playbackError) {
      host.emit({ ...host.getState(), voiceError: playbackError, voiceLevels: IDLE_VOICE_LEVELS });
      await host.machine.send({ type: "stopVoice" });
      return;
    }
    if (kind === "test") {
      await host.machine.send({ type: "stopVoice" });
      return;
    }
    const finished = await host.machine.send({ type: "finishVoiceReply" });
    if (finished.accepted && finished.state.voice === "VoiceLiveListening") {
      const capture = await controller.startCapture();
      if (!capture.ok) {
        if (!capture.cancelled) {
          host.emit({ ...host.getState(), voiceError: capture.error, voiceLevels: IDLE_VOICE_LEVELS });
        }
        await host.machine.send({ type: "stopVoice" });
      }
    }
  }

  const controller = new VoiceSessionController({
    transcribe: (audioWav) => transcribeVoice(audioWav, "audio/wav"),
    speak: async (request) => {
      if (!host.transport.speakVoice) {
        return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      }
      return host.transport.speakVoice(request);
    },
    onLevels: (levels) => {
      if (!host.hasListeners()) return;
      const current = host.getState();
      if (current.voiceLevels === levels) return;
      host.emit({ ...current, voiceLevels: levels });
    },
    onEngineMeta: (engineMeta) => {
      if (!host.hasListeners()) return;
      const current = host.getState();
      if (current.voiceEngineMeta === engineMeta) return;
      host.emit({ ...current, voiceEngineMeta: engineMeta });
    },
    onPlaybackEnded: (playbackError) => {
      const token = playbackToken;
      const kind = activePlaybackKind;
      if (kind !== null) void completePlayback(token, kind, playbackError);
    },
  });

  async function playSpeechInMachine(
    text: string,
    kind: "live-reply" | "test",
    overrides?: SpeakVoiceOverrides,
  ): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed) {
      await host.machine.send({ type: "stopVoice" });
      return false;
    }
    if (!(await enterVoiceSpeakingPhase(host.machine))) return false;
    const current = host.getState();
    const voiceId = overrides?.voiceId ?? (current.selectedVoiceId || current.voiceHealth?.defaultVoiceId);
    const modelId = overrides?.modelId ?? (current.selectedTtsModel || current.voiceHealth?.defaultTtsModel);
    playbackToken += 1;
    const token = playbackToken;
    activePlaybackKind = kind;
    host.emit({ ...host.getState(), voiceError: null });

    const res = await controller.speak({
      text: trimmed,
      ...(voiceId ? { voiceId } : {}),
      ...(modelId ? { modelId } : {}),
      ...(overrides?.speed !== undefined ? { speed: overrides.speed } : {}),
    });
    if (token !== playbackToken || activePlaybackKind !== kind) return false;
    if (!res.ok) {
      activePlaybackKind = null;
      if (!res.cancelled) {
        host.emit({ ...host.getState(), voiceError: res.error, voiceLevels: IDLE_VOICE_LEVELS });
        await host.machine.send({ type: "stopVoice" });
      }
      return false;
    }
    if (res.completedSynchronously) await completePlayback(token, kind);
    return true;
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
    if (reply.length > 0) void playSpeechInMachine(reply, "live-reply");
    else void host.machine.send({ type: "stopVoice" });
  }

  return {
    controller,
    fetchVoiceHealth,
    ensureVoiceHealthReady,
    transcribeVoice,
    playSpeechInMachine,
    registerVoiceTurnForReply,
    clearPendingReply: () => {
      pendingVoiceReply = null;
    },
    cancelPlaybackAndCapture: () => {
      pendingVoiceReply = null;
      activePlaybackKind = null;
      playbackToken += 1;
      controller.cancel();
    },
    maybeTriggerAutoSpeak,
    onSessionSelected: (sessionId) => {
      if (pendingVoiceReply && pendingVoiceReply.sessionId !== sessionId) pendingVoiceReply = null;
    },
    dispose: () => {
      pendingVoiceReply = null;
      activePlaybackKind = null;
      playbackToken += 1;
      controller.dispose();
    },
  };
}

function createVoiceStoreSlice(host: VoiceSliceHost): VoiceStoreSlice {
  const core = createVoiceRuntimeCore(host);

  async function stopVoice(): Promise<void> {
    core.cancelPlaybackAndCapture();
    await host.machine.send({ type: "stopVoice" });
    host.emit({ ...host.getState(), voiceLevels: IDLE_VOICE_LEVELS, voiceError: null });
  }

  function openLiveVoiceMode(): void {
    const current = host.getState();
    if (!current.liveVoiceOpen) host.emit({ ...current, liveVoiceOpen: true, voiceError: null });
    if (!current.voiceHealth || !current.voiceHealth.available) void core.fetchVoiceHealth();
  }

  function closeLiveVoiceMode(): void {
    core.cancelPlaybackAndCapture();
    void host.machine.send({ type: "stopVoice" });
    host.emit({
      ...host.getState(),
      liveVoiceOpen: false,
      voiceLevels: IDLE_VOICE_LEVELS,
      voiceError: null,
    });
  }

  const methods: VoiceStoreMethods = {
    fetchVoiceHealth: core.fetchVoiceHealth,
    transcribeVoice: core.transcribeVoice,
    async startDictation(): Promise<boolean> {
      host.emit({ ...host.getState(), dictateError: null });
      const cfg = host.getState().voiceEngineConfig;
      const useLocalHex = cfg?.engine === "hex-local" && cfg.hexAvailable;
      if (!useLocalHex) {
        const health = await core.ensureVoiceHealthReady();
        if (!health.available) {
          host.emit({ ...host.getState(), dictateError: health.error ?? "Bluebox voice engine is offline." });
          return false;
        }
      }
      if (!(await host.machine.send({ type: "startDictate" })).accepted) return false;
      const capture = await core.controller.startCapture();
      if (!capture.ok) {
        await host.machine.send({ type: "finishDictate" });
        if (!capture.cancelled) host.emit({ ...host.getState(), dictateError: capture.error });
        return false;
      }
      return true;
    },
    async stopDictation(): Promise<string | null> {
      if ((await host.machine.getState()).voice !== "VoiceDictating") return null;
      const result = await core.controller.stopCaptureAndTranscribe();
      await host.machine.send({ type: "finishDictate" });
      if (!result.ok) {
        if (!result.cancelled) host.emit({ ...host.getState(), dictateError: result.error });
        return null;
      }
      let finalText = result.text;
      const cfg = host.getState().voiceEngineConfig;
      if (
        cfg?.engine === "native" &&
        host.transport.recordVoiceHistory &&
        finalText.trim().length > 0
      ) {
        const recorded = await host.transport.recordVoiceHistory({
          rawText: finalText,
          engine: "native",
          appOrProject: host.getState().selectedSessionId,
        });
        if (recorded.ok) {
          finalText = recorded.entry.text;
          const cur = host.getState();
          host.emit({
            ...cur,
            dictateError: null,
            voiceHistory: [
              recorded.entry,
              ...cur.voiceHistory.filter((item) => item.id !== recorded.entry.id),
            ],
          });
          return finalText;
        }
      }
      host.emit({ ...host.getState(), dictateError: null });
      return finalText;
    },
    clearDictateError: () => {
      if (host.getState().dictateError !== null) host.emit({ ...host.getState(), dictateError: null });
    },
    closeLiveVoiceMode,
    toggleLiveVoiceMode: () => {
      if (host.getState().liveVoiceOpen) closeLiveVoiceMode();
      else openLiveVoiceMode();
    },
    async startLiveVoice(): Promise<boolean> {
      const current = host.getState();
      if (!current.liveVoiceOpen) host.emit({ ...current, liveVoiceOpen: true, voiceError: null });
      const health = await core.ensureVoiceHealthReady();
      if (!health.available) {
        host.emit({ ...host.getState(), voiceError: health.error ?? "Bluebox voice engine is offline." });
        return false;
      }
      if (!(await host.machine.send({ type: "startLiveVoice" })).accepted) return false;
      const capture = await core.controller.startCapture();
      if (!capture.ok) {
        await host.machine.send({ type: "stopVoice" });
        if (!capture.cancelled) host.emit({ ...host.getState(), voiceError: capture.error });
        return false;
      }
      return true;
    },
    async submitLiveVoiceTurn(options?: StopVoiceListeningOptions): Promise<string | null> {
      if (!(await host.machine.send({ type: "submitVoiceTurn" })).accepted) return null;
      const result = await core.controller.stopCaptureAndTranscribe();
      if (!result.ok) {
        await host.machine.send({ type: "stopVoice" });
        if (!result.cancelled) host.emit({ ...host.getState(), voiceError: result.error });
        return null;
      }
      const transcript = result.text;
      host.emit({ ...host.getState(), voiceTranscript: transcript, voiceEngineMeta: result.engineMeta, voiceError: null });
      const current = host.getState();
      if (current.autoSendVoice && current.snapshot.connected) {
        const targetSession =
          (options?.sessionId
            ? current.snapshot.sessions.find((s) => s.id === options.sessionId)
            : undefined) ?? resolveActiveSession(current.snapshot, current.selectedSessionId, "");
        if (targetSession) {
          const prefix = options?.targetPrefix?.trim() ?? "";
          const payloadText = prefix && !transcript.startsWith("@") ? `${prefix} ${transcript}` : transcript;
          const isCoord = isCoordinatorSessionRecord(targetSession);
          const mode: SendMode = options?.steerMode ? "immediate" : "auto";
          if (current.autoSpeakReplies) core.registerVoiceTurnForReply(targetSession.id);
          const sent = isCoord
            ? await host.runAction(
                `send:${targetSession.id}`,
                "/api/coordinator/send",
                {
                  text: payloadText,
                  submit: true,
                  ...(options?.steerMode ? { mode: "steer" } : {}),
                },
                options?.steerMode
                  ? "Steered voice prompt to Vibe Coordinator"
                  : "Sent voice prompt to Vibe Coordinator",
              )
            : await host.runAction(
                `send:${targetSession.id}`,
                `/api/sessions/${encodeURIComponent(targetSession.id)}/send`,
                { text: payloadText, submit: true, mode },
                mode === "immediate"
                  ? `Steered voice prompt to ${targetSession.id}`
                  : `Sent voice prompt to ${targetSession.id}`,
              );
          if (!sent.ok) {
            core.clearPendingReply();
            await host.machine.send({ type: "stopVoice" });
          } else if (!current.autoSpeakReplies) {
            await host.machine.send({ type: "stopVoice" });
          }
          return transcript;
        }
      }
      await host.machine.send({ type: "stopVoice" });
      return transcript;
    },
    async bargeInLiveVoice(): Promise<boolean> {
      core.cancelPlaybackAndCapture();
      if (!(await host.machine.send({ type: "bargeInVoice" })).accepted) return false;
      host.emit({ ...host.getState(), voiceError: null });
      const capture = await core.controller.startCapture();
      if (!capture.ok) {
        await host.machine.send({ type: "stopVoice" });
        if (!capture.cancelled) host.emit({ ...host.getState(), voiceError: capture.error });
        return false;
      }
      return true;
    },
    stopVoice,
    setHandsFree: async (handsFree) => {
      await host.machine.send({ type: "setHandsFree", handsFree });
    },
    testVoice: async () => {
      const health = await core.ensureVoiceHealthReady();
      if (!health.available) {
        host.emit({ ...host.getState(), voiceError: health.error ?? "Bluebox voice engine is offline." });
        return false;
      }
      return core.playSpeechInMachine(TEST_VOICE_PHRASE, "test");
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
      if (!enabled) core.clearPendingReply();
      const current = host.getState();
      if (current.autoSpeakReplies !== enabled) host.emit({ ...current, autoSpeakReplies: enabled });
    },
    registerVoiceTurnForReply: core.registerVoiceTurnForReply,
  };

  return {
    methods,
    maybeTriggerAutoSpeak: core.maybeTriggerAutoSpeak,
    onSessionSelected: core.onSessionSelected,
    onConnectionReset: () => {
      core.cancelPlaybackAndCapture();
      host.emit({ ...host.getState(), voiceLevels: IDLE_VOICE_LEVELS });
    },
    dispose: core.dispose,
  };
}

async function redeemInitialPairFragment(
  transport: ControlPlaneTransport,
  machine: MachineDriver,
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
  const currentMachine = await machine.getState();
  if (currentMachine.connection === "ConnUnpaired" || currentMachine.connection === "ConnOffline") {
    await machine.send({ type: "beginConnect" });
  }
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
  await syncConnectionOffline(machine, true);
  emit({
    ...getState(),
    feedback: { variant: "destructive", message: `Pairing failed: ${outcome.error}` },
  });
}

interface DiscoverySliceHost {
  readonly transport: ControlPlaneTransport;
  readonly machine: MachineDriver;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly refresh: () => Promise<void>;
  readonly onAuthCleared: () => void;
}

interface DiscoveryStoreSlice {
  readonly methods: Pick<
    ControlPlaneStore,
    | "loadDiscoveredChats"
    | "setDiscoveredChatFilter"
    | "selectDiscoveredChat"
    | "clearSelectedDiscoveredChat"
    | "resumeDiscoveredChat"
    | "handoffDiscoveredChatToCoordinator"
    | "loadSshHosts"
    | "openSshSession"
  >;
  readonly refreshSelectedDiscoveredChatSilently: () => Promise<void>;
}

function parseDiscoveredChatKeyParts(
  key: string,
): { readonly source: DiscoveredChatSource; readonly id: string } | null {
  const sep = key.indexOf(":");
  if (sep <= 0 || sep >= key.length - 1) return null;
  const rawSource = key.slice(0, sep);
  const id = key.slice(sep + 1);
  if (rawSource !== "antigravity" && rawSource !== "claude" && rawSource !== "codex") return null;
  return { source: rawSource, id };
}

function createDiscoveryStoreSlice(host: DiscoverySliceHost): DiscoveryStoreSlice {
  let chatsSeq = 0;
  let chatDetailSeq = 0;
  let sshHostsSeq = 0;

  async function loadDiscoveredChats(
    source?: DiscoveredChatFilter,
    options?: { readonly silent?: boolean },
  ): Promise<void> {
    if (!host.transport.fetchDiscoveredChats) return;
    const silent = options?.silent === true;
    const token = host.getGeneration();
    const seq = ++chatsSeq;
    const activeSource = source ?? host.getState().discoveredChatFilter;
    if (!silent) {
      host.emit({
        ...host.getState(),
        discoveredChatFilter: activeSource,
        discoveredChatsLoading: true,
        discoveredChatsError: null,
      });
    }
    const result = await host.transport.fetchDiscoveredChats({ limit: 40, source: activeSource });
    if (host.getGeneration() !== token || seq !== chatsSeq) return;
    if (!result) {
      if (!silent) {
        host.emit({
          ...host.getState(),
          discoveredChatsLoading: false,
          discoveredChatsError: "Unable to load local chats from daemon.",
        });
      }
      return;
    }
    host.emit({
      ...host.getState(),
      discoveredChats: result.chats,
      discoveredChatCounts: result.counts,
      discoveredChatsLoading: false,
      discoveredChatsLoaded: true,
      discoveredChatsError: null,
    });
  }

  async function refreshSelectedDiscoveredChatSilently(): Promise<void> {
    if (!host.transport.fetchDiscoveredChatDetail) return;
    const selectedKey = host.getState().selectedDiscoveredChatKey;
    if (!selectedKey) return;
    const parts = parseDiscoveredChatKeyParts(selectedKey);
    if (!parts) return;
    const token = host.getGeneration();
    const seq = ++chatDetailSeq;
    const detail = await host.transport.fetchDiscoveredChatDetail(parts.source, parts.id);
    if (host.getGeneration() !== token || seq !== chatDetailSeq || !detail) return;
    const current = host.getState();
    if (current.selectedDiscoveredChatKey !== selectedKey) return;
    host.emit({
      ...current,
      discoveredChatDetailError: null,
      discoveredChatDetailByKey: { ...current.discoveredChatDetailByKey, [selectedKey]: detail },
    });
  }

  async function loadSshHosts(): Promise<void> {
    if (!host.transport.fetchSshHosts) return;
    const token = host.getGeneration();
    const seq = ++sshHostsSeq;
    host.emit({ ...host.getState(), sshHostsLoading: true });
    const hosts = await host.transport.fetchSshHosts();
    if (host.getGeneration() !== token || seq !== sshHostsSeq) return;
    host.emit({ ...host.getState(), sshHosts: hosts, sshHostsLoading: false, sshHostsLoaded: true });
  }

  const methods: DiscoveryStoreSlice["methods"] = {
    loadDiscoveredChats,
    setDiscoveredChatFilter: (source) => {
      const current = host.getState();
      if (current.discoveredChatFilter === source && current.discoveredChatsLoaded) return;
      host.emit({ ...current, discoveredChatFilter: source });
      void loadDiscoveredChats(source);
    },
    selectDiscoveredChat: async (source, id) => {
      const key = makeDiscoveredChatKey(source, id);
      const token = host.getGeneration();
      const seq = ++chatDetailSeq;
      void syncScrollFollowBottom(host.machine);
      const hasCached = host.getState().discoveredChatDetailByKey[key] != null;
      host.emit({
        ...host.getState(),
        selectedDiscoveredChatKey: key,
        discoveredChatDetailLoading: Boolean(host.transport.fetchDiscoveredChatDetail) && !hasCached,
        discoveredChatDetailError: null,
      });
      if (!host.transport.fetchDiscoveredChatDetail) return;
      const detail = await host.transport.fetchDiscoveredChatDetail(source, id);
      if (host.getGeneration() !== token || seq !== chatDetailSeq) return;
      if (!detail) {
        host.emit({
          ...host.getState(),
          discoveredChatDetailLoading: false,
          discoveredChatDetailError: "Unable to load chat transcript.",
        });
        return;
      }
      const current = host.getState();
      host.emit({
        ...current,
        discoveredChatDetailLoading: false,
        discoveredChatDetailError: null,
        discoveredChatDetailByKey: { ...current.discoveredChatDetailByKey, [key]: detail },
      });
    },
    clearSelectedDiscoveredChat: () => {
      const current = host.getState();
      if (!current.selectedDiscoveredChatKey) return;
      host.emit({
        ...current,
        selectedDiscoveredChatKey: "",
        discoveredChatDetailLoading: false,
        discoveredChatDetailError: null,
      });
    },
    resumeDiscoveredChat: async (chat, permissionMode) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `resume-chat:${chat.source}:${chat.id}`, feedback: null });
      const outcome: DiscoveredChatResumeOutcome = host.transport.resumeDiscoveredChat
        ? await host.transport.resumeDiscoveredChat(chat.source, chat.id, {
            ...(chat.cwd ? { cwd: chat.cwd } : {}),
            ...(permissionMode ? { permissionMode } : {}),
          })
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        if (outcome.status === 401 || outcome.status === 403) {
          host.transport.setAuthToken?.(null);
          await syncConnectionOffline(host.machine, true);
          host.onAuthCleared();
        }
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.offline ? "warn" : "destructive",
            message: outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error,
          },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        selectedSessionId: outcome.session.id,
        feedback: { variant: "ok", message: `Resumed ${chat.title} in Vibemux` },
      });
      await host.refresh();
      return outcome;
    },
    handoffDiscoveredChatToCoordinator: async (chat, prompt) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `handoff-chat:${chat.source}:${chat.id}`, feedback: null });
      const outcome: DiscoveredChatHandoffOutcome = host.transport.handoffDiscoveredChat
        ? await host.transport.handoffDiscoveredChat(chat.source, chat.id, prompt)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.offline ? "warn" : "destructive",
            message: outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error,
          },
        });
        return outcome;
      }
      const current = host.getState();
      host.emit({
        ...current,
        busyAction: null,
        coordinatorStatus: current.coordinatorStatus
          ? { ...current.coordinatorStatus, session: outcome.session }
          : current.coordinatorStatus,
        feedback: { variant: "ok", message: `Handed off ${chat.title} to Vibe Coordinator` },
      });
      await host.refresh();
      return outcome;
    },
    loadSshHosts,
    openSshSession: async (hostAlias, openOptions) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `ssh-session:${hostAlias}`, feedback: null });
      const outcome: SshSessionOpenOutcome = host.transport.openSshSession
        ? await host.transport.openSshSession({
            host: hostAlias,
            ...(openOptions?.projectId ? { projectId: openOptions.projectId } : {}),
            ...(openOptions?.command ? { command: openOptions.command } : {}),
          })
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        if (outcome.status === 401 || outcome.status === 403) {
          host.transport.setAuthToken?.(null);
          await syncConnectionOffline(host.machine, true);
          host.onAuthCleared();
        }
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.offline ? "warn" : "destructive",
            message: outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error,
          },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        selectedSessionId: outcome.session.id,
        feedback: { variant: "ok", message: `Opened SSH terminal to ${outcome.host || hostAlias}` },
      });
      await host.refresh();
      return outcome;
    },
  };

  return { methods, refreshSelectedDiscoveredChatSilently };
}

type UtilityStoreMethods = Pick<
  ControlPlaneStore,
  | "loadDiffAndCheckpoints"
  | "loadSessionDiff"
  | "rollbackSession"
  | "requestPairing"
  | "clearPairing"
  | "search"
>;

interface UtilitySliceHost extends DiscoverySliceHost {
  readonly onSessionRolledBack?: (sessionId: string) => Promise<void>;
}

function createUtilityStoreSlice(host: UtilitySliceHost): UtilityStoreMethods {
  let searchSeq = 0;
  let diffSeq = 0;
  let pairSeq = 0;

  async function loadDiffAndCheckpoints(
    sessionId: string,
    fromTurn?: number,
    toTurn?: number,
    scope?: GitDiffScope,
  ): Promise<void> {
    if (!sessionId) return;
    const token = host.getGeneration();
    const seq = ++diffSeq;
    const currentBefore = host.getState();
    const resolvedScope = scope ?? currentBefore.diffScopeBySession[sessionId];
    host.emit({
      ...currentBefore,
      diffLoading: true,
      rollbackError: null,
      ...(resolvedScope
        ? { diffScopeBySession: { ...currentBefore.diffScopeBySession, [sessionId]: resolvedScope } }
        : {}),
    });
    const [checkpoints, diff] = await Promise.all([
      host.transport.fetchCheckpoints ? host.transport.fetchCheckpoints(sessionId) : Promise.resolve([]),
      host.transport.fetchDiff
        ? host.transport.fetchDiff(sessionId, fromTurn, toTurn, resolvedScope)
        : Promise.resolve(null),
    ]);
    if (host.getGeneration() !== token || seq !== diffSeq) return;
    const current = host.getState();
    const nextScope = diff?.scope ?? resolvedScope;
    host.emit({
      ...current,
      diffLoading: false,
      checkpointsBySession: { ...current.checkpointsBySession, [sessionId]: checkpoints },
      diffBySession: { ...current.diffBySession, [sessionId]: diff },
      ...(nextScope
        ? { diffScopeBySession: { ...current.diffScopeBySession, [sessionId]: nextScope } }
        : {}),
    });
  }

  async function loadSessionDiff(sessionId: string, options?: FetchDiffOptions): Promise<void> {
    await loadDiffAndCheckpoints(sessionId, options?.fromTurn, options?.toTurn, options?.scope);
  }

  return {
    loadDiffAndCheckpoints,
    loadSessionDiff,
    rollbackSession: async (sessionId, turn, rollbackConversation) => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `rollback:${sessionId}:${turn}`,
        rollbackError: null,
        feedback: null,
      });
      const result = await host.transport.postAction(
        `/api/sessions/${encodeURIComponent(sessionId)}/rollback`,
        {
          turn,
          ...(rollbackConversation !== undefined ? { rollbackConversation } : {}),
        },
      );
      if (host.getGeneration() !== token) return result;
      if (!result.ok) {
        const msg = formatActionError(result, "Rollback refused");
        host.emit({
          ...host.getState(),
          busyAction: null,
          rollbackError: msg,
          feedback: { variant: result.offline ? "warn" : "destructive", message: msg },
        });
        return result;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        rollbackError: null,
        feedback: { variant: "ok", message: `Rolled back ${sessionId} to turn ${turn}` },
      });
      await Promise.all([
        host.refresh(),
        loadDiffAndCheckpoints(sessionId),
        host.onSessionRolledBack ? host.onSessionRolledBack(sessionId) : Promise.resolve(),
      ]);
      return result;
    },
    requestPairing: async (baseUrl) => {
      const token = host.getGeneration();
      const seq = ++pairSeq;
      host.emit({ ...host.getState(), pairingLoading: true, pairingError: null });
      if (!host.transport.createPairing) {
        host.emit({ ...host.getState(), pairingLoading: false, pairingError: DEFAULT_OFFLINE_REASON });
        return;
      }
      const outcome = await host.transport.createPairing(baseUrl?.trim() || undefined);
      if (host.getGeneration() !== token || seq !== pairSeq) return;
      host.emit(
        outcome.ok
          ? { ...host.getState(), pairingLoading: false, pairing: outcome.pairing, pairingError: null }
          : { ...host.getState(), pairingLoading: false, pairing: null, pairingError: outcome.error },
      );
    },
    clearPairing: () => {
      pairSeq += 1;
      const current = host.getState();
      if (current.pairing === null && current.pairingError === null && !current.pairingLoading) return;
      host.emit({ ...current, pairingLoading: false, pairing: null, pairingError: null });
    },
    search: async (query) => {
      const token = host.getGeneration();
      const seq = ++searchSeq;
      const trimmed = query.trim();
      if (!trimmed) {
        host.emit({ ...host.getState(), searchQuery: query, searchLoading: false, searchResults: [] });
        return;
      }
      host.emit({ ...host.getState(), searchQuery: query, searchLoading: true });
      const results = await host.transport.searchArchive(trimmed);
      if (host.getGeneration() !== token || seq !== searchSeq) return;
      host.emit({ ...host.getState(), searchQuery: query, searchLoading: false, searchResults: results });
    },
  };
}

async function handleSliceAuthRejection(
  host: DiscoverySliceHost,
  status: number | undefined,
): Promise<void> {
  if (status !== 401 && status !== 403) return;
  host.transport.setAuthToken?.(null);
  await syncConnectionOffline(host.machine, true);
  host.onAuthCleared();
}

type PostureConfigStoreMethods = Pick<
  ControlPlaneStore,
  "loadPosture" | "setSafetyPosture" | "loadConfig" | "saveConfig"
>;

function createPostureConfigSlice(host: DiscoverySliceHost): PostureConfigStoreMethods {
  let postureSeq = 0;
  let configSeq = 0;

  return {
    loadPosture: async () => {
      if (!host.transport.fetchPosture) return host.getState().posture;
      const token = host.getGeneration();
      const seq = ++postureSeq;
      host.emit({ ...host.getState(), postureLoading: true });
      const posture = await host.transport.fetchPosture();
      if (host.getGeneration() !== token || seq !== postureSeq) return posture;
      const current = host.getState();
      host.emit({ ...current, postureLoading: false, ...(posture ? { posture } : {}) });
      return posture;
    },
    setSafetyPosture: async (posture) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `posture:${posture}`, feedback: null });
      const outcome: PostureUpdateOutcome = host.transport.updatePosture
        ? await host.transport.updatePosture(posture)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.offline ? "warn" : "destructive",
            message: outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error,
          },
        });
        return outcome;
      }
      const current = host.getState();
      host.emit({
        ...current,
        busyAction: null,
        posture: outcome.posture,
        snapshot: current.snapshot.connected
          ? { ...current.snapshot, posture: outcome.posture }
          : current.snapshot,
        feedback: { variant: "ok", message: `Safety posture set to ${outcome.posture}` },
      });
      await host.refresh();
      return outcome;
    },
    loadConfig: async () => {
      if (!host.transport.fetchConfig) return host.getState().configData;
      const token = host.getGeneration();
      const seq = ++configSeq;
      host.emit({ ...host.getState(), configLoading: true, configError: null });
      const data = await host.transport.fetchConfig();
      if (host.getGeneration() !== token || seq !== configSeq) return data;
      const current = host.getState();
      if (!data) {
        host.emit({
          ...current,
          configLoading: false,
          configError: "Unable to load daemon configuration.",
        });
        return null;
      }
      host.emit({
        ...current,
        configData: data,
        configRevision: current.configRevision + 1,
        configLoading: false,
        configLoaded: true,
        configError: null,
      });
      return data;
    },
    saveConfig: async (request) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: "save-config", configError: null, feedback: null });
      const outcome: ConfigUpdateOutcome = host.transport.updateConfig
        ? await host.transport.updateConfig(request)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          configError: message,
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      const current = host.getState();
      host.emit({
        ...current,
        busyAction: null,
        configData: outcome.data,
        configRevision: current.configRevision + 1,
        configLoaded: true,
        configError: null,
        feedback: { variant: "ok", message: "Saved daemon config and notifications" },
      });
      return outcome;
    },
  };
}

type AttachmentsTerminalStoreMethods = Pick<
  ControlPlaneStore,
  | "loadSessionAttachments"
  | "uploadAttachment"
  | "removePendingAttachment"
  | "clearPendingAttachments"
  | "clearAttachmentError"
  | "sendRawInput"
  | "resizeSession"
>;

interface AttachmentsTerminalSlice {
  readonly methods: AttachmentsTerminalStoreMethods;
  readonly dispose: () => void;
}

function mergeAttachmentRecords(
  base: readonly AttachmentRecord[],
  extra: readonly AttachmentRecord[],
): readonly AttachmentRecord[] {
  if (extra.length === 0) return base;
  const byId = new Map<string, AttachmentRecord>();
  for (const item of base) byId.set(item.id, item);
  for (const item of extra) byId.set(item.id, item);
  return Array.from(byId.values());
}

function createBlobObjectUrl(bytes: Uint8Array, mimeType: string): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return URL.createObjectURL(new Blob([copy], { type: mimeType }));
  } catch {
    return null;
  }
}

function createAttachmentsTerminalSlice(host: DiscoverySliceHost): AttachmentsTerminalSlice {
  const rawInputTailBySession = new Map<string, Promise<ActionResult>>();
  const attachmentsSeqBySession = new Map<string, number>();
  const inflightMediaIds = new Set<string>();
  const createdObjectUrls = new Set<string>();

  function cacheObjectUrl(attachmentId: string, objectUrl: string): void {
    createdObjectUrls.add(objectUrl);
    const current = host.getState();
    if (current.attachmentBlobUrlById[attachmentId] === objectUrl) return;
    host.emit({
      ...current,
      attachmentBlobUrlById: { ...current.attachmentBlobUrlById, [attachmentId]: objectUrl },
    });
  }

  function ensureAttachmentMediaUrl(attachment: AttachmentRecord): void {
    if (!attachment.id || !attachment.url) return;
    const kind = resolveAttachmentKind(attachment);
    if (kind === "file") return;
    if (!host.transport.fetchAttachmentBlob || !host.transport.getAuthToken?.()) return;
    const current = host.getState();
    if (current.attachmentBlobUrlById[attachment.id] || inflightMediaIds.has(attachment.id)) return;
    const token = host.getGeneration();
    inflightMediaIds.add(attachment.id);
    void host.transport
      .fetchAttachmentBlob(attachment.url)
      .then((blob) => {
        inflightMediaIds.delete(attachment.id);
        if (!blob || host.getGeneration() !== token) return;
        if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return;
        const objectUrl = URL.createObjectURL(blob);
        cacheObjectUrl(attachment.id, objectUrl);
      })
      .catch(() => {
        inflightMediaIds.delete(attachment.id);
      });
  }

  async function loadSessionAttachments(sessionId: string): Promise<readonly AttachmentRecord[]> {
    const trimmed = sessionId.trim();
    if (!trimmed || !host.transport.fetchSessionAttachments) {
      return host.getState().sessionAttachmentsBySession[trimmed] ?? [];
    }
    const token = host.getGeneration();
    const seq = (attachmentsSeqBySession.get(trimmed) ?? 0) + 1;
    attachmentsSeqBySession.set(trimmed, seq);
    const fetched = await host.transport.fetchSessionAttachments(trimmed);
    if (host.getGeneration() !== token || attachmentsSeqBySession.get(trimmed) !== seq) {
      return fetched;
    }
    const current = host.getState();
    const pending = current.pendingAttachmentsBySession[trimmed] ?? [];
    const merged = mergeAttachmentRecords(fetched, pending);
    host.emit({
      ...current,
      sessionAttachmentsBySession: { ...current.sessionAttachmentsBySession, [trimmed]: merged },
    });
    for (const att of merged) {
      ensureAttachmentMediaUrl(att);
    }
    return merged;
  }

  function dispose(): void {
    inflightMediaIds.clear();
    if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      for (const objectUrl of createdObjectUrls) {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          continue;
        }
      }
    }
    createdObjectUrls.clear();
    const current = host.getState();
    if (Object.keys(current.attachmentBlobUrlById).length > 0) {
      host.emit({ ...current, attachmentBlobUrlById: {} });
    }
  }

  const methods: AttachmentsTerminalStoreMethods = {
    loadSessionAttachments,
    uploadAttachment: async (sessionId, request) => {
      if (!sessionId) return { ok: false, error: "No active session selected" };
      if (!isAllowedAttachmentMimeType(request.mimeType)) {
        const error = `Unsupported file type: ${request.mimeType || "unknown"}`;
        const current = host.getState();
        host.emit({
          ...current,
          attachmentErrorBySession: { ...current.attachmentErrorBySession, [sessionId]: error },
        });
        return { ok: false, code: "UNSUPPORTED_MEDIA_TYPE", error };
      }
      const kind = inferAttachmentKind(request.mimeType);
      const maxBytes = maxAttachmentBytesForKind(kind);
      if (request.bytes.byteLength > maxBytes) {
        const error = `Attachment exceeds ${formatAttachmentBytes(maxBytes)} limit`;
        const current = host.getState();
        host.emit({
          ...current,
          attachmentErrorBySession: { ...current.attachmentErrorBySession, [sessionId]: error },
        });
        return { ok: false, code: "PAYLOAD_TOO_LARGE", error };
      }
      const token = host.getGeneration();
      const startState = host.getState();
      host.emit({
        ...startState,
        attachmentUploadingBySession: { ...startState.attachmentUploadingBySession, [sessionId]: true },
        attachmentErrorBySession: { ...startState.attachmentErrorBySession, [sessionId]: null },
      });
      const outcome: AttachmentUploadOutcome = host.transport.uploadAttachment
        ? await host.transport.uploadAttachment(sessionId, request)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      const current = host.getState();
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...current,
          attachmentUploadingBySession: { ...current.attachmentUploadingBySession, [sessionId]: false },
          attachmentErrorBySession: { ...current.attachmentErrorBySession, [sessionId]: message },
        });
        return outcome;
      }
      const existingPending = current.pendingAttachmentsBySession[sessionId] ?? [];
      const existingSession = current.sessionAttachmentsBySession[sessionId] ?? [];
      const localUrl =
        kind !== "file" ? createBlobObjectUrl(request.bytes, request.mimeType) : null;
      if (localUrl) createdObjectUrls.add(localUrl);
      host.emit({
        ...current,
        attachmentUploadingBySession: { ...current.attachmentUploadingBySession, [sessionId]: false },
        attachmentErrorBySession: { ...current.attachmentErrorBySession, [sessionId]: null },
        pendingAttachmentsBySession: {
          ...current.pendingAttachmentsBySession,
          [sessionId]: [...existingPending, outcome.attachment],
        },
        sessionAttachmentsBySession: {
          ...current.sessionAttachmentsBySession,
          [sessionId]: mergeAttachmentRecords(existingSession, [outcome.attachment]),
        },
        ...(localUrl
          ? {
              attachmentBlobUrlById: {
                ...current.attachmentBlobUrlById,
                [outcome.attachment.id]: localUrl,
              },
            }
          : {}),
      });
      return outcome;
    },
    removePendingAttachment: (sessionId, attachmentId) => {
      const current = host.getState();
      const existing = current.pendingAttachmentsBySession[sessionId];
      if (!existing || existing.length === 0) return;
      const next = existing.filter((att) => att.id !== attachmentId);
      if (next.length === existing.length) return;
      host.emit({
        ...current,
        pendingAttachmentsBySession: { ...current.pendingAttachmentsBySession, [sessionId]: next },
      });
    },
    clearPendingAttachments: (sessionId) => {
      const current = host.getState();
      const existing = current.pendingAttachmentsBySession[sessionId];
      if (!existing || existing.length === 0) return;
      host.emit({
        ...current,
        pendingAttachmentsBySession: { ...current.pendingAttachmentsBySession, [sessionId]: [] },
      });
    },
    clearAttachmentError: (sessionId) => {
      const current = host.getState();
      if (!current.attachmentErrorBySession[sessionId]) return;
      host.emit({
        ...current,
        attachmentErrorBySession: { ...current.attachmentErrorBySession, [sessionId]: null },
      });
    },
    sendRawInput: (sessionId, text) => {
      if (!sessionId || text.length === 0) return Promise.resolve({ ok: true });
      const token = host.getGeneration();
      const previous = rawInputTailBySession.get(sessionId) ?? Promise.resolve({ ok: true });
      const nextPromise = previous
        .catch(() => ({ ok: false }))
        .then(async (): Promise<ActionResult> => {
          if (host.getGeneration() !== token) return { ok: false };
          const result = host.transport.sendRawInput
            ? await host.transport.sendRawInput(sessionId, text)
            : await host.transport.postAction(
                `/api/sessions/${encodeURIComponent(sessionId)}/send`,
                { text, mode: "raw" },
              );
          if (host.getGeneration() !== token) return result;
          if (!result.ok && (result.status === 401 || result.status === 403)) {
            await handleSliceAuthRejection(host, result.status);
            host.emit(applyMutationFailure(host.getState(), result));
          }
          return result;
        });
      rawInputTailBySession.set(sessionId, nextPromise);
      return nextPromise;
    },
    resizeSession: async (sessionId, cols, rows) => {
      if (!sessionId) return { ok: false, error: "No active session selected" };
      const clampedCols = Math.max(20, Math.min(400, Math.round(cols)));
      const clampedRows = Math.max(5, Math.min(200, Math.round(rows)));
      const token = host.getGeneration();
      let outcome: SessionResizeOutcome;
      if (host.transport.resizeSession) {
        outcome = await host.transport.resizeSession(sessionId, clampedCols, clampedRows);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/resize`,
          { cols: clampedCols, rows: clampedRows },
        );
        outcome = res.ok
          ? { ok: true, cols: clampedCols, rows: clampedRows }
          : {
              ok: false,
              ...(res.offline ? { offline: true } : {}),
              ...(res.status !== undefined ? { status: res.status } : {}),
              error: res.error ?? "Resize rejected",
            };
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok && (outcome.status === 401 || outcome.status === 403)) {
        await handleSliceAuthRejection(host, outcome.status);
      }
      return outcome;
    },
  };

  return { methods, dispose };
}

type CoordinatorStoreMethods = Pick<
  ControlPlaneStore,
  "loadCoordinator" | "setCoordinatorBrain" | "sendCoordinatorMessage" | "sendCoordinatorRawInput"
>;

function createCoordinatorStoreSlice(host: DiscoverySliceHost): CoordinatorStoreMethods {
  let coordSeq = 0;
  let rawTail: Promise<ActionResult> = Promise.resolve({ ok: true });

  async function loadCoordinator(options?: {
    readonly silent?: boolean;
  }): Promise<CoordinatorStatusResponse | null> {
    if (!host.transport.fetchCoordinator) return host.getState().coordinatorStatus;
    const silent = options?.silent === true;
    const token = host.getGeneration();
    const seq = ++coordSeq;
    if (!silent && host.getState().coordinatorError !== null) {
      host.emit({ ...host.getState(), coordinatorError: null });
    }
    const status = await host.transport.fetchCoordinator();
    if (host.getGeneration() !== token || seq !== coordSeq) return status;
    if (!status) {
      if (!silent) {
        host.emit({
          ...host.getState(),
          coordinatorError: "Unable to load Vibe Coordinator status.",
        });
      }
      return null;
    }
    await syncCoordinatorBrainInMachine(host.machine, status.brain);
    if (host.getGeneration() !== token || seq !== coordSeq) return status;
    host.emit({
      ...host.getState(),
      coordinatorStatus: status,
      coordinatorBrain: status.brain,
      coordinatorActiveHarness: status.activeHarness,
      coordinatorLoaded: true,
      coordinatorError: null,
    });
    return status;
  }

  return {
    loadCoordinator,
    setCoordinatorBrain: async (brain) => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `coordinator-brain:${brain}`,
        coordinatorError: null,
        feedback: null,
      });
      const outcome: CoordinatorBrainUpdateOutcome = host.transport.updateCoordinatorBrain
        ? await host.transport.updateCoordinatorBrain(brain)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          coordinatorError: message,
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      await syncCoordinatorBrainInMachine(host.machine, outcome.data.brain);
      const current = host.getState();
      host.emit({
        ...current,
        busyAction: null,
        coordinatorStatus: outcome.data,
        coordinatorBrain: outcome.data.brain,
        coordinatorActiveHarness: outcome.data.activeHarness,
        coordinatorLoaded: true,
        coordinatorError: null,
        snapshot: current.snapshot.connected
          ? {
              ...current.snapshot,
              coordinator: {
                sessionId: outcome.data.session.id,
                brain: outcome.data.brain,
                activeHarness: outcome.data.activeHarness,
                availableHarnesses: outcome.data.availableHarnesses,
              },
            }
          : current.snapshot,
        feedback: {
          variant: "ok",
          message: `Vibe Coordinator brain set to ${outcome.data.brain} (${outcome.data.activeHarness})`,
        },
      });
      await host.refresh();
      return outcome;
    },
    sendCoordinatorMessage: async (request) => {
      const token = host.getGeneration();
      const isRaw = request.mode === "raw";
      if (!isRaw) {
        host.emit({
          ...host.getState(),
          busyAction: `send:${VIBE_COORDINATOR_SESSION_ID}`,
          feedback: null,
        });
      }
      let outcome: CoordinatorSendOutcome;
      if (host.transport.sendCoordinator) {
        outcome = await host.transport.sendCoordinator(request);
      } else {
        const res = await host.transport.postAction("/api/coordinator/send", {
          text: request.text,
          ...(request.mode ? { mode: request.mode } : {}),
          ...(request.submit !== undefined ? { submit: request.submit } : {}),
          ...(request.paste !== undefined ? { paste: request.paste } : {}),
        });
        outcome = parseCoordinatorSend(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      if (!isRaw) {
        const current = host.getState();
        host.emit({
          ...current,
          busyAction: null,
          coordinatorStatus:
            outcome.session && current.coordinatorStatus
              ? { ...current.coordinatorStatus, session: outcome.session }
              : current.coordinatorStatus,
          feedback: {
            variant: "ok",
            message:
              request.mode === "steer"
                ? "Steered prompt to Vibe Coordinator"
                : "Dispatched prompt to Vibe Coordinator",
          },
        });
        await host.refresh();
      }
      return outcome;
    },
    sendCoordinatorRawInput: (text) => {
      if (text.length === 0) return Promise.resolve({ ok: true });
      const token = host.getGeneration();
      const nextPromise = rawTail
        .catch(() => ({ ok: false }))
        .then(async (): Promise<ActionResult> => {
          if (host.getGeneration() !== token) return { ok: false };
          const outcome: CoordinatorSendOutcome = host.transport.sendCoordinator
            ? await host.transport.sendCoordinator({ text, mode: "raw" })
            : parseCoordinatorSend(
                await host.transport.postAction("/api/coordinator/send", { text, mode: "raw" }),
                true,
              );
          if (host.getGeneration() !== token) return { ok: outcome.ok };
          if (!outcome.ok) {
            if (outcome.status === 401 || outcome.status === 403) {
              await handleSliceAuthRejection(host, outcome.status);
              host.emit(
                applyMutationFailure(host.getState(), {
                  ok: false,
                  ...(outcome.status !== undefined ? { status: outcome.status } : {}),
                  ...(outcome.code ? { code: outcome.code } : {}),
                  ...(outcome.offline ? { offline: true } : {}),
                  error: outcome.error,
                }),
              );
            }
            return {
              ok: false,
              ...(outcome.status !== undefined ? { status: outcome.status } : {}),
              ...(outcome.code ? { code: outcome.code } : {}),
              ...(outcome.offline ? { offline: true } : {}),
              error: outcome.error,
            };
          }
          return { ok: true };
        });
      rawTail = nextPromise;
      return nextPromise;
    },
  };
}

type FleetStoreMethods = Pick<
  ControlPlaneStore,
  "pairPeerNode" | "pingNodes" | "loadNodeBootstrapScript" | "clearNodeBootstrapScript"
>;

function createFleetStoreSlice(host: DiscoverySliceHost): FleetStoreMethods {
  let bootstrapSeq = 0;

  return {
    pairPeerNode: async (request) => {
      const pairingUrl = request.pairingUrl.trim();
      if (!pairingUrl) {
        const error = "Pairing link is required";
        host.emit({ ...host.getState(), pairPeerError: error });
        return { ok: false, code: "INVALID_PAIRING_URL", error };
      }
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: "pair-peer", pairPeerError: null, feedback: null });
      let outcome: PairPeerOutcome;
      if (host.transport.pairPeerNode) {
        outcome = await host.transport.pairPeerNode({ ...request, pairingUrl });
      } else {
        const res = await host.transport.postAction("/api/nodes/pair-peer", {
          pairingUrl,
          ...(request.id?.trim() ? { id: request.id.trim() } : {}),
          ...(request.name?.trim() ? { name: request.name.trim() } : {}),
          ...(request.kind ? { kind: request.kind } : {}),
        });
        outcome = parsePairPeerResponse(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          pairPeerError: message,
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        pairPeerError: null,
        feedback: {
          variant: "ok",
          message: `Paired peer node ${outcome.node.name} (${outcome.node.id})`,
        },
      });
      await host.refresh();
      return outcome;
    },
    pingNodes: async (nodeId) => {
      const token = host.getGeneration();
      const trimmedId = nodeId?.trim();
      host.emit({
        ...host.getState(),
        nodePingLoading: true,
        nodePingError: null,
        busyAction: trimmedId ? `ping-node:${trimmedId}` : "ping-nodes",
      });
      let outcome: NodePingOutcome;
      if (host.transport.pingNodes) {
        outcome = await host.transport.pingNodes(trimmedId || undefined);
      } else {
        const res = await host.transport.postAction(
          "/api/nodes/ping",
          trimmedId ? { nodeId: trimmedId } : {},
        );
        outcome = parseNodePingResponse(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          nodePingLoading: false,
          nodePingError: message,
          busyAction: null,
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      const current = host.getState();
      const merged: Record<string, NodePingResult> = { ...current.nodePingResultsById };
      const byId = new Map<string, NodePingResult>();
      for (const item of outcome.results) {
        merged[item.nodeId] = item;
        byId.set(item.nodeId, item);
      }
      const nextSnapshot = current.snapshot.connected
        ? {
            ...current.snapshot,
            nodes: current.snapshot.nodes.map((node) => {
              const ping = byId.get(node.id);
              return ping
                ? { ...node, online: ping.reachable, lastSeenAt: ping.checkedAt || node.lastSeenAt }
                : node;
            }),
          }
        : current.snapshot;
      const reachableCount = outcome.results.filter((r) => r.reachable).length;
      const totalCount = outcome.results.length;
      host.emit({
        ...current,
        snapshot: nextSnapshot,
        nodePingResultsById: merged,
        nodePingLoading: false,
        nodePingError: null,
        busyAction: null,
        feedback: {
          variant: reachableCount === totalCount ? "ok" : "warn",
          message:
            totalCount === 0
              ? "No mesh nodes registered to ping"
              : `Pinged ${totalCount} ${totalCount === 1 ? "node" : "nodes"}: ${reachableCount} reachable`,
        },
      });
      await host.refresh();
      return outcome;
    },
    loadNodeBootstrapScript: async (hostAlias, kind) => {
      const trimmedHost = hostAlias.trim();
      if (!trimmedHost) {
        const error = "Host alias is required";
        host.emit({
          ...host.getState(),
          bootstrapScriptLoading: false,
          bootstrapScriptError: error,
        });
        return { ok: false, code: "INVALID_HOST", error };
      }
      const token = host.getGeneration();
      const seq = ++bootstrapSeq;
      host.emit({
        ...host.getState(),
        bootstrapScriptLoading: true,
        bootstrapScriptError: null,
      });
      const outcome: NodeBootstrapScriptOutcome = host.transport.fetchNodeBootstrapScript
        ? await host.transport.fetchNodeBootstrapScript(trimmedHost, kind)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token || seq !== bootstrapSeq) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          bootstrapScriptLoading: false,
          bootstrapScriptError: message,
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        bootstrapScript: outcome.script,
        bootstrapScriptLoading: false,
        bootstrapScriptError: null,
      });
      return outcome;
    },
    clearNodeBootstrapScript: () => {
      bootstrapSeq += 1;
      const current = host.getState();
      if (
        current.bootstrapScript !== null ||
        current.bootstrapScriptLoading ||
        current.bootstrapScriptError !== null
      ) {
        host.emit({
          ...current,
          bootstrapScript: null,
          bootstrapScriptLoading: false,
          bootstrapScriptError: null,
        });
      }
    },
  };
}

interface WaveESliceHost extends DiscoverySliceHost {
  readonly refreshDiscoveredChats: () => Promise<void>;
}

type PreviewScreenStoreMethods = Pick<
  ControlPlaneStore,
  | "openPreview"
  | "closePreview"
  | "togglePreview"
  | "setPreviewUrl"
  | "loadSessionPreviewUrls"
  | "ensurePreviewSession"
  | "setNodeScreenUrl"
  | "clearNodeScreenError"
>;

function createPreviewScreenSlice(host: DiscoverySliceHost): PreviewScreenStoreMethods {
  let previewUrlsSeq = 0;

  async function loadSessionPreviewUrls(sessionId: string): Promise<readonly PreviewUrlEntry[]> {
    const trimmed = sessionId.trim();
    if (!trimmed || !host.transport.fetchSessionPreviewUrls) return [];
    const token = host.getGeneration();
    const seq = ++previewUrlsSeq;
    host.emit({ ...host.getState(), previewUrlsLoading: true });
    const res = await host.transport.fetchSessionPreviewUrls(trimmed);
    if (host.getGeneration() !== token || seq !== previewUrlsSeq) return res?.urls ?? [];
    const urls = res?.urls ?? [];
    const current = host.getState();
    host.emit({
      ...current,
      previewUrlsLoading: false,
      previewUrlsBySession: { ...current.previewUrlsBySession, [trimmed]: urls },
    });
    return urls;
  }

  return {
    openPreview: (options) => {
      const current = host.getState();
      const nextUrl = options?.url !== undefined ? options.url : current.previewUrl;
      const nextLabel = options?.label !== undefined ? options.label : current.previewLabel;
      host.emit({
        ...current,
        previewOpen: true,
        previewUrl: nextUrl,
        previewLabel: nextLabel,
      });
      if (options?.sessionId && current.snapshot.connected) {
        void loadSessionPreviewUrls(options.sessionId);
      }
    },
    closePreview: () => {
      const current = host.getState();
      if (!current.previewOpen) return;
      host.emit({ ...current, previewOpen: false });
    },
    togglePreview: (sessionId) => {
      const current = host.getState();
      const nextOpen = !current.previewOpen;
      host.emit({ ...current, previewOpen: nextOpen });
      if (nextOpen && sessionId && current.snapshot.connected) {
        void loadSessionPreviewUrls(sessionId);
      }
    },
    setPreviewUrl: (url, label) => {
      const current = host.getState();
      host.emit({
        ...current,
        previewUrl: url,
        ...(label !== undefined ? { previewLabel: label } : {}),
      });
    },
    loadSessionPreviewUrls,
    ensurePreviewSession: async () => {
      const current = host.getState();
      const cached = current.previewSession;
      if (cached && cached.expiresAt > Date.now() + 60_000) {
        return { ok: true, session: cached };
      }
      if (!host.transport.createPreviewSession) {
        return { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      }
      const token = host.getGeneration();
      const outcome = await host.transport.createPreviewSession();
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        return outcome;
      }
      host.emit({ ...host.getState(), previewSession: outcome.session });
      return outcome;
    },
    setNodeScreenUrl: async (nodeId, vncUrl) => {
      const trimmedId = nodeId.trim();
      const validation = validateNodeScreenUrl(vncUrl ?? "");
      if (!validation.ok) {
        host.emit({
          ...host.getState(),
          nodeScreenErrorById: {
            ...host.getState().nodeScreenErrorById,
            [trimmedId]: validation.error,
          },
        });
        return { ok: false, code: "INVALID_VNC_URL", error: validation.error };
      }
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `node-screen:${trimmedId}`,
        nodeScreenErrorById: { ...host.getState().nodeScreenErrorById, [trimmedId]: null },
        feedback: null,
      });
      const outcome: NodeScreenUpdateOutcome = host.transport.setNodeScreenUrl
        ? await host.transport.setNodeScreenUrl(trimmedId, validation.url)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          nodeScreenErrorById: { ...host.getState().nodeScreenErrorById, [trimmedId]: message },
          feedback: { variant: outcome.offline ? "warn" : "destructive", message },
        });
        return outcome;
      }
      const current = host.getState();
      const nextSnapshot = current.snapshot.connected
        ? {
            ...current.snapshot,
            nodes: current.snapshot.nodes.map((node) => {
              if (node.id !== outcome.nodeId) return node;
              return {
                id: node.id,
                name: node.name,
                kind: node.kind,
                endpoint: node.endpoint,
                online: node.online,
                capabilities: node.capabilities,
                ...(node.allowedCapabilities !== undefined
                  ? { allowedCapabilities: node.allowedCapabilities }
                  : {}),
                lastSeenAt: node.lastSeenAt,
                ...(node.hasToken !== undefined ? { hasToken: node.hasToken } : {}),
                ...(outcome.vncUrl ? { vncUrl: outcome.vncUrl } : {}),
              };
            }),
          }
        : current.snapshot;
      host.emit({
        ...current,
        snapshot: nextSnapshot,
        busyAction: null,
        nodeScreenErrorById: { ...current.nodeScreenErrorById, [trimmedId]: null },
        feedback: {
          variant: "ok",
          message: outcome.vncUrl
            ? `Saved screen URL for ${outcome.nodeId}`
            : `Cleared screen URL for ${outcome.nodeId}`,
        },
      });
      await host.refresh();
      return outcome;
    },
    clearNodeScreenError: (nodeId) => {
      const current = host.getState();
      if (current.nodeScreenErrorById[nodeId]) {
        host.emit({
          ...current,
          nodeScreenErrorById: { ...current.nodeScreenErrorById, [nodeId]: null },
        });
      }
    },
  };
}

type AntigravityChatStoreMethods = Pick<
  ControlPlaneStore,
  "createAntigravityChat" | "updateAntigravityChat" | "clearAntigravityCreateError"
>;

type VaultStoreMethods = Pick<
  ControlPlaneStore,
  | "loadVaultStatus"
  | "searchVault"
  | "loadVaultItemDetail"
  | "clearVaultItemPreview"
  | "addPendingVaultItem"
  | "addPendingVaultSecret"
  | "removePendingVaultChip"
  | "clearPendingVaultChips"
>;

function createAntigravityChatSlice(host: WaveESliceHost): AntigravityChatStoreMethods {
  return {
    createAntigravityChat: async (request) => {
      const prompt = request.prompt.trim();
      if (!prompt) {
        const error = "Prompt is required";
        host.emit({ ...host.getState(), antigravityCreateError: error });
        return { ok: false, code: "INVALID_REQUEST", error };
      }
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: "create-antigravity",
        antigravityCreateError: null,
        feedback: null,
      });
      const outcome: AntigravityConversationOutcome = host.transport.createAntigravityChat
        ? await host.transport.createAntigravityChat({ ...request, prompt })
        : { ok: false, code: "ANTIGRAVITY_UNAVAILABLE", error: "Antigravity Local Service is not attached" };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          antigravityCreateError: message,
          feedback: {
            variant: outcome.code === "ANTIGRAVITY_UNAVAILABLE" || outcome.offline ? "warn" : "destructive",
            message,
          },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        antigravityCreateError: null,
        feedback: {
          variant: "ok",
          message: `Started Antigravity chat "${outcome.conversation.title}"`,
        },
      });
      await host.refreshDiscoveredChats();
      return outcome;
    },
    updateAntigravityChat: async (id, request) => {
      const trimmedId = id.trim();
      if (!trimmedId) {
        return { ok: false, code: "INVALID_REQUEST", error: "Conversation id is required" };
      }
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `update-antigravity:${trimmedId}`, feedback: null });
      const outcome: AntigravityConversationOutcome = host.transport.updateAntigravityChat
        ? await host.transport.updateAntigravityChat(trimmedId, request)
        : { ok: false, code: "ANTIGRAVITY_UNAVAILABLE", error: "Antigravity Local Service is not attached" };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.code === "ANTIGRAVITY_UNAVAILABLE" || outcome.offline ? "warn" : "destructive",
            message,
          },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        feedback: { variant: "ok", message: `Updated Antigravity chat "${outcome.conversation.title}"` },
      });
      await host.refreshDiscoveredChats();
      return outcome;
    },
    clearAntigravityCreateError: () => {
      const current = host.getState();
      if (current.antigravityCreateError !== null) {
        host.emit({ ...current, antigravityCreateError: null });
      }
    },
  };
}

function createVaultStoreSlice(host: DiscoverySliceHost): VaultStoreMethods {
  let vaultSearchSeq = 0;
  let vaultItemSeq = 0;

  return {
    loadVaultStatus: async () => {
      if (!host.transport.fetchVaultStatus) return null;
      const token = host.getGeneration();
      const status = await host.transport.fetchVaultStatus();
      if (host.getGeneration() !== token) return status;
      const current = host.getState();
      if (current.vaultStatus !== status) {
        host.emit({ ...current, vaultStatus: status });
      }
      return status;
    },
    searchVault: async (query, options) => {
      if (!host.transport.searchVault) {
        const unavailable: VaultSearchResponse = { available: false, items: [], secrets: [] };
        host.emit({
          ...host.getState(),
          vaultSearchLoading: false,
          vaultSearchResult: unavailable,
          vaultSearchError: null,
        });
        return unavailable;
      }
      const token = host.getGeneration();
      const seq = ++vaultSearchSeq;
      host.emit({
        ...host.getState(),
        vaultSearchLoading: true,
        vaultSearchError: null,
      });
      const result = await host.transport.searchVault(query, options);
      if (host.getGeneration() !== token || seq !== vaultSearchSeq) return result;
      if (!result) {
        host.emit({
          ...host.getState(),
          vaultSearchLoading: false,
          vaultSearchError: "Unable to query Nubstack Vault right now",
        });
        return null;
      }
      host.emit({
        ...host.getState(),
        vaultSearchLoading: false,
        vaultSearchResult: result,
        vaultSearchError: null,
      });
      return result;
    },
    loadVaultItemDetail: async (itemId) => {
      const trimmedId = itemId.trim();
      if (!trimmedId) {
        const error = "Vault item id is required";
        host.emit({
          ...host.getState(),
          vaultItemPreviewLoading: false,
          vaultItemPreviewError: error,
        });
        return { ok: false, code: "NOT_FOUND", error };
      }
      if (!host.transport.fetchVaultItemDetail) {
        const fallback = host.getState().vaultSearchResult?.items.find((it) => it.id === trimmedId);
        if (fallback) {
          const detail: VaultItemDetailRecord = { ...fallback, body: fallback.snippet };
          host.emit({
            ...host.getState(),
            vaultItemPreview: detail,
            vaultItemPreviewLoading: false,
            vaultItemPreviewError: null,
          });
          return { ok: true, item: detail };
        }
        const error = "Vault item preview unavailable";
        host.emit({
          ...host.getState(),
          vaultItemPreviewLoading: false,
          vaultItemPreviewError: error,
        });
        return { ok: false, offline: true, error };
      }
      const token = host.getGeneration();
      const seq = ++vaultItemSeq;
      host.emit({
        ...host.getState(),
        vaultItemPreviewLoading: true,
        vaultItemPreviewError: null,
      });
      const outcome = await host.transport.fetchVaultItemDetail(trimmedId);
      if (host.getGeneration() !== token || seq !== vaultItemSeq) return outcome;
      if (!outcome.ok) {
        await handleSliceAuthRejection(host, outcome.status);
        const message = outcome.code ? `${outcome.code}: ${outcome.error}` : outcome.error;
        host.emit({
          ...host.getState(),
          vaultItemPreview: null,
          vaultItemPreviewLoading: false,
          vaultItemPreviewError: message,
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        vaultItemPreview: outcome.item,
        vaultItemPreviewLoading: false,
        vaultItemPreviewError: null,
      });
      return outcome;
    },
    clearVaultItemPreview: () => {
      vaultItemSeq += 1;
      const current = host.getState();
      if (
        current.vaultItemPreview !== null ||
        current.vaultItemPreviewLoading ||
        current.vaultItemPreviewError !== null
      ) {
        host.emit({
          ...current,
          vaultItemPreview: null,
          vaultItemPreviewLoading: false,
          vaultItemPreviewError: null,
        });
      }
    },
    addPendingVaultItem: (sessionId, item) => {
      if (!sessionId || !item.id) return;
      const current = host.getState();
      const existing = current.pendingVaultChipsBySession[sessionId] ?? [];
      const key = `item:${item.id}`;
      if (existing.some((chip) => chip.key === key)) return;
      const chip: PendingVaultChip = {
        kind: "item",
        key,
        id: item.id,
        title: item.title,
        snippet: item.snippet,
        space: item.space,
        logicalPath: item.logicalPath,
      };
      host.emit({
        ...current,
        pendingVaultChipsBySession: {
          ...current.pendingVaultChipsBySession,
          [sessionId]: [...existing, chip],
        },
      });
    },
    addPendingVaultSecret: (sessionId, secret) => {
      if (!sessionId || !secret.credId) return;
      const current = host.getState();
      const existing = current.pendingVaultChipsBySession[sessionId] ?? [];
      const key = `secret:${secret.credId}`;
      if (existing.some((chip) => chip.key === key)) return;
      const chip: PendingVaultChip = {
        kind: "secret",
        key,
        credId: secret.credId,
        label: secret.label,
        pointerTag: secret.pointerTag,
      };
      host.emit({
        ...current,
        pendingVaultChipsBySession: {
          ...current.pendingVaultChipsBySession,
          [sessionId]: [...existing, chip],
        },
      });
    },
    removePendingVaultChip: (sessionId, chipKey) => {
      const current = host.getState();
      const existing = current.pendingVaultChipsBySession[sessionId];
      if (!existing || existing.length === 0) return;
      const next = existing.filter((chip) => chip.key !== chipKey);
      if (next.length === existing.length) return;
      host.emit({
        ...current,
        pendingVaultChipsBySession: {
          ...current.pendingVaultChipsBySession,
          [sessionId]: next,
        },
      });
    },
    clearPendingVaultChips: (sessionId) => {
      const current = host.getState();
      const existing = current.pendingVaultChipsBySession[sessionId];
      if (!existing || existing.length === 0) return;
      host.emit({
        ...current,
        pendingVaultChipsBySession: {
          ...current.pendingVaultChipsBySession,
          [sessionId]: [],
        },
      });
    },
  };
}

interface SuperpowersStoreSlice {
  readonly methods: PostureConfigStoreMethods &
    AttachmentsTerminalStoreMethods &
    CoordinatorStoreMethods &
    FleetStoreMethods &
    PreviewScreenStoreMethods &
    AntigravityChatStoreMethods &
    VaultStoreMethods;
  readonly dispose: () => void;
}

function createSuperpowersStoreSlice(host: WaveESliceHost): SuperpowersStoreSlice {
  const attachments = createAttachmentsTerminalSlice(host);
  return {
    methods: {
      ...createPostureConfigSlice(host),
      ...attachments.methods,
      ...createCoordinatorStoreSlice(host),
      ...createFleetStoreSlice(host),
      ...createPreviewScreenSlice(host),
      ...createAntigravityChatSlice(host),
      ...createVaultStoreSlice(host),
    },
    dispose: attachments.dispose,
  };
}

interface SessionPaneSliceHost {
  readonly machine: MachineDriver;
  readonly streams: StreamController;
  readonly voice: VoiceStoreSlice;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly hasListeners: () => boolean;
  readonly loadCoordinator: ControlPlaneStore["loadCoordinator"];
  readonly loadSessionAttachments: ControlPlaneStore["loadSessionAttachments"];
  readonly loadSessionTurns: ControlPlaneStore["loadSessionTurns"];
  readonly loadSessionResume: ControlPlaneStore["loadSessionResume"];
}

type SessionPaneMethods = Pick<
  ControlPlaneStore,
  | "setCoordinatorActive"
  | "openCoordinatorPanel"
  | "markBrowsingHistory"
  | "markFollowBottom"
  | "selectSession"
  | "openSplit"
  | "setSplitSession"
  | "closeSplit"
>;

function createSessionPaneMethods(host: SessionPaneSliceHost): SessionPaneMethods {
  const syncActiveStreams = (next: ControlPlaneState) => {
    if (host.hasListeners()) {
      host.streams.syncSessions(
        host.getGeneration(),
        next.snapshot.connected,
        collectActiveStreamSessionIds(next),
      );
    }
  };

  const setCoordinatorActive = (active: boolean) => {
    const current = host.getState();
    if (current.coordinatorActive === active) return;
    const next = { ...current, coordinatorActive: active };
    host.emit(next);
    syncActiveStreams(next);
    if (active && next.snapshot.connected) {
      const coordId = next.snapshot.coordinator?.sessionId ?? VIBE_COORDINATOR_SESSION_ID;
      void host.loadSessionAttachments(coordId);
    }
  };

  return {
    setCoordinatorActive,
    openCoordinatorPanel: () => {
      setCoordinatorActive(true);
      void (async () => {
        const current = await host.machine.getState();
        if (current.activePanel !== "PanelCoordinator") {
          await host.machine.send({ type: "selectPanel", panel: "PanelCoordinator" });
        }
      })();
      if (host.getState().snapshot.connected) {
        void host.loadCoordinator();
      }
    },
    markBrowsingHistory: () => {
      void syncScrollBrowsingHistory(host.machine);
    },
    markFollowBottom: () => {
      void syncScrollFollowBottom(host.machine);
    },
    selectSession: (sessionId) => {
      const current = host.getState();
      if (current.selectedSessionId === sessionId) return;
      host.voice.onSessionSelected(sessionId);
      void syncScrollFollowBottom(host.machine);
      const next = { ...current, selectedSessionId: sessionId, rollbackError: null };
      host.emit(next);
      syncActiveStreams(next);
      if (next.snapshot.connected && sessionId) {
        void host.loadSessionAttachments(sessionId);
        void host.loadSessionResume(sessionId);
        const session = next.snapshot.sessions.find((s) => s.id === sessionId);
        if (session?.runnerMode === "structured") {
          void host.loadSessionTurns(sessionId);
        }
      }
    },
    openSplit: (sessionId) => {
      const current = host.getState();
      const wasOpen = current.splitOpen;
      const targetId = pickSplitSessionId(
        current.snapshot,
        current.selectedSessionId,
        sessionId ?? current.splitSessionId,
      );
      const next = { ...current, splitOpen: true, splitSessionId: targetId };
      host.emit(next);
      if (!wasOpen) void syncSplitPaneOpened(host.machine);
      syncActiveStreams(next);
      if (next.snapshot.connected && targetId) {
        const session = next.snapshot.sessions.find((s) => s.id === targetId);
        if (session?.runnerMode === "structured") {
          void host.loadSessionTurns(targetId);
        }
      }
    },
    setSplitSession: (sessionId) => {
      const current = host.getState();
      if (!sessionId || (current.splitOpen && current.splitSessionId === sessionId)) return;
      const wasOpen = current.splitOpen;
      const next = { ...current, splitOpen: true, splitSessionId: sessionId };
      host.emit(next);
      if (!wasOpen) void syncSplitPaneOpened(host.machine);
      syncActiveStreams(next);
      if (next.snapshot.connected) {
        const session = next.snapshot.sessions.find((s) => s.id === sessionId);
        if (session?.runnerMode === "structured") {
          void host.loadSessionTurns(sessionId);
        }
      }
    },
    closeSplit: () => {
      const current = host.getState();
      if (!current.splitOpen && !current.splitSessionId) return;
      const next = { ...current, splitOpen: false, splitSessionId: "" };
      host.emit(next);
      void syncSplitPaneClosed(host.machine);
      syncActiveStreams(next);
    },
  };
}

function hydrateConnectedRefresh(
  token: number,
  nextState: ControlPlaneState,
  transport: ControlPlaneTransport,
  streams: StreamController,
  discovery: DiscoveryStoreSlice,
  superpowers: SuperpowersStoreSlice["methods"],
  loadSessionTurns: ControlPlaneStore["loadSessionTurns"],
  v2: ReturnType<typeof createV2StoreSlice>,
  v043: ReturnType<typeof createV043StoreSlice>,
): void {
  if (!nextState.snapshot.connected) return;
  const activeIds = collectActiveStreamSessionIds(nextState);
  streams.ensureEvents(token, true, activeIds);
  if (transport.fetchSessionAttachments) {
    for (const activeId of activeIds) {
      void superpowers.loadSessionAttachments(activeId);
    }
  }
  if (transport.fetchSessionTurns) {
    for (const activeId of activeIds) {
      const session = nextState.snapshot.sessions.find((s) => s.id === activeId);
      if (session?.runnerMode === "structured") {
        void loadSessionTurns(activeId);
      }
    }
  }
  if (!nextState.discoveredChatsLoaded && transport.fetchDiscoveredChats) {
    void discovery.methods.loadDiscoveredChats(nextState.discoveredChatFilter);
  }
  if (!nextState.sshHostsLoaded && transport.fetchSshHosts) {
    void discovery.methods.loadSshHosts();
  }
  if (!nextState.configLoaded && transport.fetchConfig) {
    void superpowers.loadConfig();
  }
  if (!nextState.coordinatorLoaded && transport.fetchCoordinator) {
    void superpowers.loadCoordinator({ silent: true });
  }
  if (transport.fetchAgentStatuses) void v2.refreshAgentStatuses();
  if (transport.fetchPendingApprovals) void v2.refreshPendingApprovals();
  if (transport.fetchSessionResume && nextState.selectedSessionId) {
    void v043.loadSessionResume(nextState.selectedSessionId);
  }
}

function dispatchControlPlaneSseEvent(
  event: ControlPlaneSseEvent,
  state: ControlPlaneState,
  transport: ControlPlaneTransport,
  discovery: DiscoveryStoreSlice,
  superpowers: SuperpowersStoreSlice["methods"],
  v2: ReturnType<typeof createV2StoreSlice>,
  refresh: () => Promise<void>,
): void {
  if (event === "chats.update") {
    void discovery.methods.loadDiscoveredChats(state.discoveredChatFilter, { silent: true });
    void discovery.refreshSelectedDiscoveredChatSilently();
    if (state.coordinatorLoaded && transport.fetchCoordinator) {
      void superpowers.loadCoordinator({ silent: true });
    }
    return;
  }
  if (event === "coordinator.update") {
    if (transport.fetchCoordinator) void superpowers.loadCoordinator({ silent: true });
    void refresh();
    return;
  }
  if (event === "agent.status") {
    void v2.refreshAgentStatuses();
    return;
  }
  if (event === "approvals.updated") {
    void v2.refreshPendingApprovals();
    void v2.refreshAgentStatuses();
    return;
  }
  void refresh();
}

export function createControlPlaneStore(
  transport: ControlPlaneTransport,
  options?: ControlPlaneStoreOptions,
): ControlPlaneStore {
  const runtime = options?.runtime ?? ManagedRuntime.make(appMachineLayer());
  const machine = createMachineDriver(runtime);
  const listeners = new Set<() => void>();
  let generation = 0;
  let refreshSeq = 0;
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
      if (result.status === 401 || (result.status === 403 && result.code !== "ADMIN_REQUIRED")) {
        transport.setAuthToken?.(null);
        await syncConnectionOffline(machine, true);
        voice.onConnectionReset();
      }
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
    machine,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    hasListeners: () => listeners.size > 0,
    runAction,
  });

  const sharedHost: DiscoverySliceHost = {
    transport,
    machine,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    refresh: () => refresh(),
    onAuthCleared: () => voice.onConnectionReset(),
  };
  const discovery = createDiscoveryStoreSlice(sharedHost);
  const superpowersSlice = createSuperpowersStoreSlice({
    ...sharedHost,
    refreshDiscoveredChats: () =>
      discovery.methods.loadDiscoveredChats(state.discoveredChatFilter, { silent: true }),
  });
  const superpowers = superpowersSlice.methods;

  const utility = createUtilityStoreSlice({
    ...sharedHost,
    onSessionRolledBack: async (sessionId) => {
      if (transport.fetchSessionTurns) {
        await structured.loadSessionTurns(sessionId);
      }
    },
  });

  const structured = createStructuredStoreSlice({
    transport,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    refresh: () => refresh(),
    selectSession: (sessionId) => sessionPaneMethods.selectSession(sessionId),
    loadSessionDiff: utility.loadSessionDiff,
    openPreview: superpowers.openPreview,
    onAuthRejected: async (status, code) => {
      if (status === 403 && code === "ADMIN_REQUIRED") return;
      await handleSliceAuthRejection(sharedHost, status);
    },
  });

  const v2Host = {
    transport,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    refresh: () => refresh(),
  };
  const v2 = createV2StoreSlice({ ...v2Host, loadDiffAndCheckpoints: utility.loadDiffAndCheckpoints });
  const v043 = createV043StoreSlice({
    ...v2Host,
    selectSession: (sessionId) => sessionPaneMethods.selectSession(sessionId),
  });

  const streams = createStreamController(
    transport,
    (token, event) => {
      if (generation !== token) return;
      dispatchControlPlaneSseEvent(event, state, transport, discovery, superpowers, v2, refresh);
    },
    (token, sessionId, chunk) => {
      if (generation !== token) return;
      const nextState = applyStreamChunkToState(state, sessionId, chunk);
      emit(nextState);
      voice.maybeTriggerAutoSpeak(nextState);
    },
    (token, sessionId, event) => {
      if (generation !== token) return;
      emit(applyStructuredStreamEventToState(state, sessionId, event));
    },
    (token) => {
      if (generation !== token) return;
      streams.closeAll();
      transport.setAuthToken?.(null);
      voice.onConnectionReset();
      void syncConnectionOffline(machine, true);
      emit({
        ...state,
        paired: false,
        snapshot: { connected: false, authRequired: true, reason: AUTH_REQUIRED_REASON },
        feedback: { variant: "destructive", message: AUTH_REQUIRED_REASON },
      });
    },
  );

  const sessionPaneMethods = createSessionPaneMethods({
    machine,
    streams,
    voice,
    getState: () => state,
    emit,
    getGeneration: () => generation,
    hasListeners: () => listeners.size > 0,
    loadCoordinator: superpowers.loadCoordinator,
    loadSessionAttachments: superpowers.loadSessionAttachments,
    loadSessionTurns: structured.loadSessionTurns,
    loadSessionResume: v043.loadSessionResume,
  });

  async function executeRefresh(): Promise<void> {
    const token = generation;
    const seq = ++refreshSeq;
    emit({ ...state, refreshing: true });
    const snapshotPromise = transport.fetchSnapshot();
    const [, snapshot] = await Promise.all([ensureConnecting(machine), snapshotPromise]);
    if (generation !== token || seq !== refreshSeq) return;
    if (!snapshot.connected) {
      streams.closeAll();
      if (snapshot.authRequired) transport.setAuthToken?.(null);
      await syncConnectionOffline(machine, snapshot.authRequired === true);
      voice.onConnectionReset();
    } else {
      await syncConnectionLive(machine);
      if (snapshot.coordinator) {
        await syncCoordinatorBrainInMachine(machine, snapshot.coordinator.brain);
      }
    }
    const nextState = applySnapshotToState(state, snapshot, Date.now());
    emit(nextState);
    voice.maybeTriggerAutoSpeak(nextState);
    if (nextState.snapshot.connected && listeners.size > 0) {
      hydrateConnectedRefresh(
        token,
        nextState,
        transport,
        streams,
        discovery,
        superpowers,
        structured.loadSessionTurns,
        v2,
        v043,
      );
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

  return {
    ...voice.methods,
    loadModelConnections: () => transport.fetchModelConnections?.() ?? Promise.resolve(null),
    ...discovery.methods,
    ...utility,
    ...superpowers,
    ...structured,
    ...v2,
    ...v043,
    ...sessionPaneMethods,
    subscribe(listener: () => void): () => void {
      const first = listeners.size === 0;
      listeners.add(listener);
      if (first) {
        generation += 1;
        void (async () => {
          await redeemInitialPairFragment(transport, machine, generation, () => generation, () => state, emit);
          await refresh();
        })();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          generation += 1;
          refreshQueued = false;
          voice.dispose();
          superpowersSlice.dispose();
          streams.closeAll();
        }
      };
    },
    getSnapshot: () => state,
    getMachineState: () => machine.getState(),
    refresh,
    runAction,
    deleteAction: async (actionKey, path, successMessage) => {
      const token = generation;
      emit({ ...state, busyAction: actionKey, feedback: null });
      const result = transport.deleteAction
        ? await transport.deleteAction(path)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      return settleMutation(token, result, successMessage);
    },
    clearFeedback: () => {
      if (state.feedback !== null) emit({ ...state, feedback: null });
    },
  };
}

const storesByTransport = new WeakMap<ControlPlaneTransport, ControlPlaneStore>();
const storesByRuntime = new WeakMap<object, WeakMap<ControlPlaneTransport, ControlPlaneStore>>();

function getControlPlaneStore(
  transport: ControlPlaneTransport = defaultHttpTransport,
  runtime?: AppMachineRuntime,
): ControlPlaneStore {
  if (runtime) {
    let byTransport = storesByRuntime.get(runtime);
    if (!byTransport) {
      byTransport = new WeakMap<ControlPlaneTransport, ControlPlaneStore>();
      storesByRuntime.set(runtime, byTransport);
    }
    const existing = byTransport.get(transport);
    if (existing) return existing;
    const created = createControlPlaneStore(transport, { runtime });
    byTransport.set(transport, created);
    return created;
  }
  const existing = storesByTransport.get(transport);
  if (existing) return existing;
  const created = createControlPlaneStore(transport);
  storesByTransport.set(transport, created);
  return created;
}

export function useControlPlane(
  transport: ControlPlaneTransport = defaultHttpTransport,
  runtime?: AppMachineRuntime,
): {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
} {
  const store = getControlPlaneStore(transport, runtime);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { state, store };
}
