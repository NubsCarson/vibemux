// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  type PermissionMode,
  type SendMode,
  type Worktree,
  decodeBase64UrlToUtf8,
  normalizePermissionMode,
  normalizeProviderId,
} from "@vibemux/core";
import {
  type GitDiffScope,
  type GitGenerateMessageResult,
  type GitShipActionResult,
  type GitShipRequest,
  type GitShipStatus,
  type HandoffItem,
  type InteractionMode,
  type ProjectScript,
  type ProposedPlanItem,
  type ReasoningEffort,
  type RunnerMode,
  type SessionApprovalResolveRequest,
  type SessionSettingsPatch,
  type SessionStructuredStreamEvent,
  type SessionSwitchProviderHandoffMeta,
  type SessionSwitchProviderRequest,
  type SessionTurnsResponse,
  parseGitDiffScope,
  parseGitShipActionResult,
  parseInteractionMode,
  parseProjectScript,
  parseReasoningEffort,
  parseRunnerMode,
  parseStructuredItem,
} from "./structuredTypes.ts";

import {
  type ApprovalRespondRequest,
  type CheckpointRestoreRequest,
  type DiffFileAction,
  type DiffFileActionOutcome,
  type PendingApprovalRecord,
  type ProjectDiffFilesResponse,
  type SessionPeekResponse,
  type SessionPutRequest,
  type SessionStatusSnapshot,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceEngineMode,
  type VoiceHistoryEntry,
  type VoiceHistoryRecordOutcome,
} from "./v2Types.ts";
import {
  type AlwaysResumeState,
  type ChildAlertRecord,
  type DevServerEntry,
  type KeepAwakeOutcome,
  type KeepAwakeStatus,
  type McpUpstreamMutationOutcome,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  type RemoteReadinessStatus,
  type RexCaptureBlockResponse,
  type RexSessionsResponse,
  type RexStatusResponse,
  type SessionControlMeta,
  type SessionPromptCacheStatus,
  type SessionResumeExecuteOutcome,
  type SessionResumeStatusResponse,
  type SoftCloseSessionOutcome,
  type UndoCloseEntry,
  isBlockedScreenHostname,
  parseAlwaysResumeState,
  parseChildAlertList,
  parseDevServerList,
  parseKeepAwakeStatus,
  parseMcpUpstreamsList,
  parseSessionControlMeta,
  parseSessionPromptCache,
  parseUndoCloseBuffer,
  parseUndoCloseEntry,
} from "./v043Types.ts";

export * from "./structuredTypes.ts";
export * from "./v2Types.ts";
export * from "./v043Types.ts";
export { normalizePermissionMode, type PermissionMode, type SendMode };
export type WorktreeStatus = Worktree.WorktreeStatus;
export type PairingNetworkKind = "tailscale" | "lan" | "loopback";
export type TerminalViewMode = "clean" | "raw" | "terminal";
export type SafetyPosture = "paranoid" | "supervised" | "autonomous";
export type ConfigHookEvent = "osc.blocked" | "bridge.pending" | "session.done";
export type CoordinatorBrainWire = "auto" | "claude" | "codex";
export type CoordinatorHarness = "claude" | "codex" | "shell";
export type CoordinatorSendMode = "steer" | "queue" | "raw";
export type ControlPlaneSseEvent =
  | "change"
  | "chats.update"
  | "coordinator.update"
  | "agent.status"
  | "approvals.updated";

export const VIBE_COORDINATOR_SESSION_ID = "vibe-coordinator";
const LIVE_CHAT_RECENCY_MS = 2 * 60 * 1000;

export interface SnapshotCoordinatorInfo {
  readonly sessionId: string;
  readonly brain: CoordinatorBrainWire;
  readonly activeHarness: CoordinatorHarness;
  readonly availableHarnesses: readonly string[];
}

export interface CoordinatorContextSummary {
  readonly projects: number;
  readonly activeSessions: number;
  readonly onlineNodes: number;
  readonly sshHosts: number;
  readonly discoveredChats: number;
  readonly posture: SafetyPosture;
}

export interface CoordinatorStatusResponse {
  readonly session: SessionRecord;
  readonly brain: CoordinatorBrainWire;
  readonly activeHarness: CoordinatorHarness;
  readonly availableHarnesses: readonly string[];
  readonly contextSummary: CoordinatorContextSummary;
}

export type CoordinatorBrainUpdateOutcome =
  | { readonly ok: true; readonly data: CoordinatorStatusResponse }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface CoordinatorSendRequest {
  readonly text: string;
  readonly mode?: CoordinatorSendMode;
  readonly submit?: boolean;
  readonly paste?: boolean;
}

export type CoordinatorSendOutcome =
  | {
      readonly ok: true;
      readonly sent: boolean;
      readonly session?: SessionRecord;
      readonly routedToSessionId?: string;
      readonly queued?: boolean;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type DiscoveredChatHandoffOutcome =
  | {
      readonly ok: true;
      readonly session: SessionRecord;
      readonly summary: DiscoveredChatSummary;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type AttachmentKind = "image" | "video" | "audio" | "file";

export interface AttachmentRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly kind?: AttachmentKind;
  readonly bytes: number;
  readonly path: string;
  readonly url: string;
  readonly createdAt: number;
}

export interface AttachmentUploadRequest {
  readonly filename: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export type AttachmentUploadOutcome =
  | { readonly ok: true; readonly attachment: AttachmentRecord }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface VoiceConfig {
  readonly defaultVoiceId?: string;
  readonly defaultTtsModel?: string;
  readonly defaultSttModel?: string;
  readonly handsFreeDefault?: boolean;
}

export interface NotificationsConfig {
  readonly webhookUrl?: string;
  readonly webhookBearer?: string;
  readonly onBlocked: boolean;
  readonly onApproval: boolean;
  readonly onDone: boolean;
}

export interface TerminalConfig {
  readonly defaultMode: TerminalViewMode;
  readonly fontSize?: number;
}

export interface ConfigHook {
  readonly event: ConfigHookEvent;
  readonly webhookUrl?: string;
  readonly messageTemplate?: string;
}

export interface CoordinatorConfig {
  readonly brain: CoordinatorBrainWire;
}

export interface VibemuxConfig {
  readonly voice: VoiceConfig;
  readonly notifications: NotificationsConfig;
  readonly terminal: TerminalConfig;
  readonly coordinator?: CoordinatorConfig;
  readonly keybindings: Readonly<Record<string, string>>;
  readonly hooks: readonly ConfigHook[];
}

export interface ConfigResponse {
  readonly config: VibemuxConfig;
  readonly configJsonPath: string;
  readonly initLuaPath: string;
  readonly initLuaPresent: boolean;
  readonly initLuaRaw?: string;
}

export interface ConfigUpdateRequest {
  readonly config?: {
    readonly voice?: VoiceConfig;
    readonly notifications?: Partial<NotificationsConfig>;
    readonly terminal?: Partial<TerminalConfig>;
    readonly coordinator?: Partial<CoordinatorConfig>;
    readonly keybindings?: Readonly<Record<string, string>>;
    readonly hooks?: readonly ConfigHook[];
  };
  readonly initLuaRaw?: string;
}

export type ConfigUpdateOutcome =
  | { readonly ok: true; readonly data: ConfigResponse }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type PostureUpdateOutcome =
  | { readonly ok: true; readonly posture: SafetyPosture }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionResizeOutcome =
  | { readonly ok: true; readonly cols: number; readonly rows: number }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface QueuedPromptRecord {
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
}

export interface SessionCheckpointRecord {
  readonly sessionId: string;
  readonly turn: number;
  readonly refName: string;
  readonly commitSha: string;
  readonly label: string;
  readonly createdAt: number;
}

export interface DiffFileStat {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

export interface SessionDiffResult {
  readonly sessionId: string;
  readonly scope?: GitDiffScope;
  readonly fromTurn: number | null;
  readonly toTurn: number | null;
  readonly files: readonly DiffFileStat[];
  readonly patch: string;
  readonly truncated: boolean;
}

export type PairingLanPostureMode =
  | "tls_lan_direct"
  | "tls_lan_with_vpn"
  | "tailscale"
  | "http_lan"
  | "loopback_only";

export interface PairingLanPosture {
  readonly lanIp: string | null;
  readonly vpnTunnelInterfaces: readonly string[];
  readonly vpnActive: boolean;
  readonly directLanReachableHint: boolean;
  readonly tlsEnabled: boolean;
  readonly mode: PairingLanPostureMode;
  readonly summary: string;
}

export interface PairingNetworkInfo {
  readonly preferredKind: PairingNetworkKind;
  readonly baseUrl: string;
  readonly tailscaleIp?: string;
  readonly tailscaleIpv6?: string;
  readonly lanIp?: string;
  readonly loopbackUrl: string;
  readonly tls?: boolean;
  readonly tlsFingerprintSha256?: string;
  readonly lanPosture?: PairingLanPosture;
}

export interface PairingCreateResult {
  readonly url: string;
  readonly fragmentUrl: string;
  readonly code: string;
  readonly expiresAt: number;
  readonly qrSvg: string;
  readonly qrAscii: string;
  readonly network: PairingNetworkInfo;
  readonly tlsFingerprintSha256?: string;
}

export interface PairingRedeemResult {
  readonly token: string;
  readonly expiresAt: number | null;
  readonly label: string;
}

export interface ParsedPairFragment {
  readonly url: string;
  readonly code: string;
  readonly tlsFingerprintSha256?: string;
}

export interface HarnessStatus {
  readonly id: string;
  readonly available: boolean;
  readonly path?: string;
}

export interface DaemonInfo {
  readonly pid: number;
  readonly port: number;
  readonly uptimeMs: number;
  readonly dataDir: string;
  readonly harnesses: readonly HarnessStatus[];
}

export interface ProjectRecord {
  readonly id: string;
  readonly name: string;
  readonly rootPath: string;
  readonly rootSessionId: string;
  readonly createdAt: number;
  readonly activeSessions: number;
}

export interface SessionRecord {
  readonly id: string;
  readonly projectId: string;
  readonly parentId: string | null;
  readonly rootId: string;
  readonly harness: string;
  readonly permissionMode?: PermissionMode;
  readonly accountId: string | null;
  readonly worktreePath: string | null;
  readonly branch: string | null;
  readonly status: string;
  readonly oscState: string;
  readonly oscMessage: string;
  readonly pid: number | null;
  readonly alive: boolean;
  readonly archived: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lineCount: number;
  readonly recentOutput: string;
  readonly queuedPrompts?: readonly QueuedPromptRecord[];
  readonly runnerMode?: RunnerMode;
  readonly interactionMode?: InteractionMode;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly nativeThreadId?: string;
  readonly promptCache?: SessionPromptCacheStatus;
  readonly devServers?: readonly DevServerEntry[];
  readonly alwaysResume?: boolean;
  readonly alwaysResumeState?: AlwaysResumeState;
  readonly notifyOnCompletion?: boolean;
  readonly childAlerts?: readonly ChildAlertRecord[];
  readonly blockedChildCount?: number;
  readonly pendingClose?: UndoCloseEntry | null;
  readonly control?: SessionControlMeta;
}

export interface AccountRecord {
  readonly id: string;
  readonly provider: string;
  readonly label: string;
  readonly profileDir: string;
  readonly used5h: number;
  readonly cap5h: number;
  readonly usedWeekly: number;
  readonly capWeekly: number;
  readonly cooldownUntil: number;
  readonly active: boolean;
  readonly disabled: boolean;
}

export interface QuotaPolicy {
  readonly allowCrossProviderFailover: boolean;
  readonly activeAccountId: string;
  readonly blockedReason: string;
}

export interface WorktreeRecord {
  readonly id: string;
  readonly repoRoot: string;
  readonly path: string;
  readonly branch: string;
  readonly sizeMb: number;
  readonly dirty: boolean;
  readonly unpushedCommits?: number;
  readonly mergedToDevelop: boolean;
  readonly testsPassed: boolean;
  readonly backedUp: boolean;
  readonly backupRef: string;
  readonly pruned: boolean;
  readonly external: boolean;
  readonly source: string;
  readonly status?: WorktreeStatus;
}

export interface DiskSummary {
  readonly budgetMb: number;
  readonly freeDiskMb: number;
  readonly minFreeDiskMb: number;
  readonly totalUsedMb: number;
}

export type MeshNodeKind = "Mac" | "WindowsGpu" | "LinuxVps" | "RaspberryPi" | "DockerSwarm";
export type NodeBootstrapKind = "LinuxVps" | "RaspberryPi" | "Mac";

export interface MeshNodeRecord {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly endpoint: string;
  readonly online: boolean;
  readonly capabilities: readonly string[];
  readonly allowedCapabilities?: readonly string[];
  readonly lastSeenAt: number;
  readonly hasToken?: boolean;
  readonly vncUrl?: string;
}

export type NodeScreenUpdateOutcome =
  | { readonly ok: true; readonly nodeId: string; readonly vncUrl: string | null }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface PreviewUrlEntry {
  readonly url: string;
  readonly label: string;
  readonly isLoopback: boolean;
  readonly proxyPath?: string;
}

export interface PreviewUrlsResponse {
  readonly sessionId: string;
  readonly urls: readonly PreviewUrlEntry[];
}

export interface PreviewSessionResult {
  readonly token: string;
  readonly expiresAt: number;
}

export type PreviewSessionOutcome =
  | { readonly ok: true; readonly session: PreviewSessionResult }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface VaultStatusResponse {
  readonly available: boolean;
  readonly daemonListening: boolean;
  readonly dbPresent: boolean;
  readonly itemCount: number;
  readonly threadCount: number;
  readonly secretCount: number;
  readonly peopleCount: number;
}

export type VaultSearchKindFilter = "all" | "notes" | "chats";

export interface VaultItemRecord {
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
  readonly kind: string;
  readonly kindLabel?: string;
  readonly space: string;
  readonly sourceId: string;
  readonly logicalPath: string;
  readonly threadId?: string;
  readonly createdAt?: number;
}

export interface VaultItemDetailRecord extends VaultItemRecord {
  readonly body: string;
}

export type VaultItemDetailOutcome =
  | { readonly ok: true; readonly item: VaultItemDetailRecord }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface VaultSecretRecord {
  readonly credId: string;
  readonly label: string;
  readonly pointerTag: string;
}

export interface VaultSearchResponse {
  readonly available: boolean;
  readonly items: readonly VaultItemRecord[];
  readonly secrets: readonly VaultSecretRecord[];
}

export type PendingVaultChip =
  | {
      readonly kind: "item";
      readonly key: string;
      readonly id: string;
      readonly title: string;
      readonly snippet: string;
      readonly space: string;
      readonly logicalPath: string;
    }
  | {
      readonly kind: "secret";
      readonly key: string;
      readonly credId: string;
      readonly label: string;
      readonly pointerTag: string;
    };

export type AntigravityModelTier = "flash" | "pro" | "flash_lite";

export interface AntigravityConversationRecord {
  readonly id: string;
  readonly title: string;
  readonly runState: string;
}

export interface AntigravityCreateRequest {
  readonly prompt: string;
  readonly title?: string;
  readonly model?: AntigravityModelTier;
  readonly tags?: readonly string[];
}

export interface AntigravityUpdateRequest {
  readonly title?: string;
  readonly pinned?: boolean;
  readonly starred?: boolean;
  readonly archived?: boolean;
}

export type AntigravityConversationOutcome =
  | { readonly ok: true; readonly conversation: AntigravityConversationRecord }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface PairPeerRequest {
  readonly pairingUrl: string;
  readonly id?: string;
  readonly name?: string;
  readonly kind?: MeshNodeKind;
}

export type PairPeerOutcome =
  | { readonly ok: true; readonly node: MeshNodeRecord; readonly paired: boolean }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface NodePingResult {
  readonly nodeId: string;
  readonly reachable: boolean;
  readonly latencyMs: number;
  readonly detectedClis: readonly string[];
  readonly error?: string;
  readonly checkedAt: number;
}

export type NodePingOutcome =
  | { readonly ok: true; readonly results: readonly NodePingResult[] }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface NodeBootstrapScript {
  readonly host: string;
  readonly kind: NodeBootstrapKind;
  readonly installCommand: string;
  readonly serviceFileName: string;
  readonly serviceContent: string;
  readonly notes: readonly string[];
}

export type NodeBootstrapScriptOutcome =
  | { readonly ok: true; readonly script: NodeBootstrapScript }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface BridgeTaskRecord {
  readonly id: string;
  readonly idempotencyKey: string;
  readonly sourceHarness: string;
  readonly targetNodeId: string;
  readonly targetHarness: string;
  readonly prompt: string;
  readonly requiresApproval: boolean;
  readonly status: string;
  readonly approved: boolean;
  readonly response: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type McpAttachmentKind = "nubstack" | "smthrs" | "bluebox" | "custom";

export interface McpAttachmentRecord {
  readonly id: string;
  readonly kind: McpAttachmentKind;
  readonly name: string;
  readonly transport: string;
  readonly commandOrUrl: string;
  readonly status: string;
  readonly toolsCount: number;
}

export interface AuditEntry {
  readonly id: string;
  readonly ts: number;
  readonly kind: string;
  readonly summary: string;
}

export interface ConnectedSnapshot {
  readonly connected: true;
  readonly version: string;
  readonly posture?: SafetyPosture;
  readonly coordinator?: SnapshotCoordinatorInfo;
  readonly daemon: DaemonInfo;
  readonly projects: readonly ProjectRecord[];
  readonly sessions: readonly SessionRecord[];
  readonly accounts: readonly AccountRecord[];
  readonly quotaPolicy: QuotaPolicy;
  readonly worktrees: readonly WorktreeRecord[];
  readonly disk: DiskSummary;
  readonly nodes: readonly MeshNodeRecord[];
  readonly tasks: readonly BridgeTaskRecord[];
  readonly mcpAttachments: readonly McpAttachmentRecord[];
  readonly audit: readonly AuditEntry[];
  readonly keepAwake?: KeepAwakeStatus;
  readonly undoCloseBuffer?: readonly UndoCloseEntry[];
  readonly mcpUpstreams?: readonly McpUpstreamPublicRecord[];
}

export interface OfflineSnapshot {
  readonly connected: false;
  readonly reason: string;
  readonly authRequired?: boolean;
}

export type ControlPlaneSnapshot = ConnectedSnapshot | OfflineSnapshot;

export interface SearchHit {
  readonly sessionId: string;
  readonly projectId: string;
  readonly snippet: string;
  readonly archived: boolean;
  readonly updatedAt: number;
}

export interface StreamChunkEvent {
  readonly seq: number;
  readonly text: string;
  readonly oscState: string;
  readonly status: string;
  readonly oscMessage?: string;
}

export interface ActionResult {
  readonly ok: boolean;
  readonly offline?: boolean;
  readonly status?: number;
  readonly code?: string;
  readonly error?: string;
  readonly data?: unknown;
}

export type PairingCreateOutcome =
  | { readonly ok: true; readonly pairing: PairingCreateResult }
  | { readonly ok: false; readonly error: string };

export type PairingRedeemOutcome =
  | { readonly ok: true; readonly redeemed: PairingRedeemResult }
  | { readonly ok: false; readonly error: string };

export interface VoiceOption {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly language?: string;
  readonly engine?: string;
}

export interface VoiceHealthResponse {
  readonly available: boolean;
  readonly blueboxUrl: string;
  readonly defaultTtsModel: string;
  readonly defaultSttModel: string;
  readonly defaultVoiceId: string;
  readonly ttsModels: readonly string[];
  readonly sttModels: readonly string[];
  readonly voices: readonly VoiceOption[];
  readonly error?: string;
}

export interface VoiceSpeakRequest {
  readonly text: string;
  readonly voiceId?: string;
  readonly modelId?: string;
  readonly speed?: number;
}

export interface VoiceSpeakSuccess {
  readonly ok: true;
  readonly audio: Uint8Array;
  readonly contentType: string;
  readonly engine?: string;
  readonly voiceId?: string;
  readonly latencyMs?: number;
}

export type VoiceSpeakOutcome =
  | VoiceSpeakSuccess
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface VoiceTranscribeSuccess {
  readonly ok: true;
  readonly text: string;
  readonly duration?: number;
  readonly language?: string;
  readonly engine?: string;
  readonly latencyMs?: number;
  readonly isFinal?: boolean;
}

export type VoiceTranscribeOutcome =
  | VoiceTranscribeSuccess
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type DiscoveredChatSource = "antigravity" | "claude" | "codex";
export type DiscoveredChatFilter = "all" | DiscoveredChatSource;

export interface DiscoveredChatSummary {
  readonly id: string;
  readonly source: DiscoveredChatSource;
  readonly title: string;
  readonly preview: string;
  readonly cwd?: string;
  readonly projectName?: string;
  readonly updatedAt: number;
  readonly messageCount: number;
  readonly resumable: boolean;
  readonly runState?: string;
  readonly nodeId: string;
  readonly deviceName: string;
}

export interface DiscoveredChatCounts {
  readonly antigravity: number;
  readonly claude: number;
  readonly codex: number;
  readonly total: number;
}

export interface DiscoveredChatsResult {
  readonly chats: readonly DiscoveredChatSummary[];
  readonly counts: DiscoveredChatCounts;
  readonly scannedAt: number;
}

export interface DiscoveredChatMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly timestamp?: number;
}

export interface DiscoveredChatDetail {
  readonly summary: DiscoveredChatSummary;
  readonly messages: readonly DiscoveredChatMessage[];
  readonly truncated: boolean;
}

export type DiscoveredChatResumeOutcome =
  | {
      readonly ok: true;
      readonly session: SessionRecord;
      readonly project: ProjectRecord;
      readonly resumedFrom: { readonly source: "claude" | "codex"; readonly id: string };
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface SshHostRecord {
  readonly alias: string;
  readonly hostname?: string;
  readonly user?: string;
  readonly port?: number;
  readonly endpoint: string;
}

export type SshSessionOpenOutcome =
  | {
      readonly ok: true;
      readonly host: string;
      readonly session: SessionRecord;
      readonly project: ProjectRecord;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface ComposerRouteOption {
  readonly value: string;
  readonly label: string;
}

export interface ComposerRouteGroup {
  readonly id: string;
  readonly label: string;
  readonly options: readonly ComposerRouteOption[];
}

export interface ModelConnectionChoice {
  readonly id: string;
  readonly name: string;
  readonly modelId: string;
}

export type SessionInterruptOutcome =
  | { readonly ok: true; readonly sessionId: string; readonly interrupted: boolean }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionApprovalResolveOutcome =
  | { readonly ok: true; readonly sessionId: string; readonly requestId: string; readonly resolved: boolean }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionSettingsUpdateOutcome =
  | { readonly ok: true; readonly session: SessionRecord }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionSwitchProviderOutcome =
  | {
      readonly ok: true;
      readonly session: SessionRecord;
      readonly handoffItem?: HandoffItem;
      readonly handoff?: SessionSwitchProviderHandoffMeta;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionImplementPlanOutcome =
  | {
      readonly ok: true;
      readonly target: "same_session" | "new_session";
      readonly session: SessionRecord;
      readonly planItem?: ProposedPlanItem;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionGitGenerateMessageOutcome =
  | { readonly ok: true; readonly data: GitGenerateMessageResult }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type SessionGitShipOutcome =
  | { readonly ok: true; readonly sessionId: string; readonly result: GitShipActionResult }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export type RunProjectScriptOutcome =
  | {
      readonly ok: true;
      readonly projectId: string;
      readonly session: SessionRecord;
      readonly script: ProjectScript;
      readonly previewUrl: string | null;
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly code?: string;
      readonly status?: number;
      readonly offline?: boolean;
    };

export interface ControlPlaneTransport {
  readonly fetchModelConnections?: () => Promise<readonly ModelConnectionChoice[] | null>;
  readonly fetchSnapshot: () => Promise<ControlPlaneSnapshot>;
  readonly postAction: (path: string, body: Record<string, unknown>) => Promise<ActionResult>;
  readonly deleteAction?: (path: string) => Promise<ActionResult>;
  readonly searchArchive: (query: string) => Promise<readonly SearchHit[]>;
  readonly fetchCheckpoints?: (sessionId: string) => Promise<readonly SessionCheckpointRecord[]>;
  readonly fetchDiff?: (
    sessionId: string,
    fromTurn?: number,
    toTurn?: number,
    scope?: GitDiffScope,
  ) => Promise<SessionDiffResult | null>;
  readonly fetchSessionTurns?: (
    sessionId: string,
    limit?: number,
  ) => Promise<SessionTurnsResponse | null>;
  readonly interruptSession?: (sessionId: string) => Promise<SessionInterruptOutcome>;
  readonly resolveSessionApproval?: (
    sessionId: string,
    requestId: string,
    request: SessionApprovalResolveRequest,
  ) => Promise<SessionApprovalResolveOutcome>;
  readonly updateSessionSettings?: (
    sessionId: string,
    patch: SessionSettingsPatch,
  ) => Promise<SessionSettingsUpdateOutcome>;
  readonly switchSessionProvider?: (
    sessionId: string,
    request: SessionSwitchProviderRequest,
  ) => Promise<SessionSwitchProviderOutcome>;
  readonly implementSessionPlan?: (
    sessionId: string,
    planId: string,
    target?: "same_session" | "new_session",
  ) => Promise<SessionImplementPlanOutcome>;
  readonly fetchGitShipStatus?: (sessionId: string) => Promise<GitShipStatus | null>;
  readonly generateGitShipMessage?: (
    sessionId: string,
    kind?: "commit" | "pr",
  ) => Promise<SessionGitGenerateMessageOutcome>;
  readonly runGitShip?: (
    sessionId: string,
    request: GitShipRequest,
  ) => Promise<SessionGitShipOutcome>;
  readonly fetchProjectScripts?: (projectId: string) => Promise<readonly ProjectScript[]>;
  readonly saveProjectScripts?: (
    projectId: string,
    scripts: readonly ProjectScript[],
  ) => Promise<readonly ProjectScript[] | null>;
  readonly runProjectScript?: (
    projectId: string,
    scriptId: string,
    sessionId?: string,
  ) => Promise<RunProjectScriptOutcome>;
  readonly createPairing?: (baseUrl?: string) => Promise<PairingCreateOutcome>;
  readonly redeemPairing?: (code: string) => Promise<PairingRedeemOutcome>;
  readonly fetchVoiceHealth?: () => Promise<VoiceHealthResponse>;
  readonly speakVoice?: (request: VoiceSpeakRequest) => Promise<VoiceSpeakOutcome>;
  readonly transcribeVoice?: (
    audioWav: Uint8Array,
    mimeType?: string,
    engine?: VoiceEngineMode,
  ) => Promise<VoiceTranscribeOutcome>;
  readonly fetchDiscoveredChats?: (options?: {
    readonly limit?: number;
    readonly source?: DiscoveredChatFilter;
  }) => Promise<DiscoveredChatsResult | null>;
  readonly fetchDiscoveredChatDetail?: (
    source: DiscoveredChatSource,
    id: string,
    maxMessages?: number,
  ) => Promise<DiscoveredChatDetail | null>;
  readonly resumeDiscoveredChat?: (
    source: DiscoveredChatSource,
    id: string,
    options?: { readonly cwd?: string; readonly permissionMode?: PermissionMode },
  ) => Promise<DiscoveredChatResumeOutcome>;
  readonly handoffDiscoveredChat?: (
    source: DiscoveredChatSource,
    id: string,
    prompt?: string,
  ) => Promise<DiscoveredChatHandoffOutcome>;
  readonly fetchCoordinator?: () => Promise<CoordinatorStatusResponse | null>;
  readonly updateCoordinatorBrain?: (
    brain: CoordinatorBrainWire,
  ) => Promise<CoordinatorBrainUpdateOutcome>;
  readonly sendCoordinator?: (request: CoordinatorSendRequest) => Promise<CoordinatorSendOutcome>;
  readonly fetchSshHosts?: () => Promise<readonly SshHostRecord[]>;
  readonly openSshSession?: (request: {
    readonly host: string;
    readonly projectId?: string;
    readonly command?: string;
  }) => Promise<SshSessionOpenOutcome>;
  readonly pairPeerNode?: (request: PairPeerRequest) => Promise<PairPeerOutcome>;
  readonly pingNodes?: (nodeId?: string) => Promise<NodePingOutcome>;
  readonly fetchNodeBootstrapScript?: (
    host: string,
    kind?: NodeBootstrapKind,
  ) => Promise<NodeBootstrapScriptOutcome>;
  readonly setNodeScreenUrl?: (
    nodeId: string,
    vncUrl: string | null,
  ) => Promise<NodeScreenUpdateOutcome>;
  readonly fetchSessionPreviewUrls?: (sessionId: string) => Promise<PreviewUrlsResponse | null>;
  readonly createPreviewSession?: () => Promise<PreviewSessionOutcome>;
  readonly fetchVaultStatus?: () => Promise<VaultStatusResponse | null>;
  readonly searchVault?: (
    query: string,
    options?: {
      readonly limit?: number;
      readonly includeSecrets?: boolean;
      readonly kind?: VaultSearchKindFilter;
    },
  ) => Promise<VaultSearchResponse | null>;
  readonly fetchVaultItemDetail?: (itemId: string) => Promise<VaultItemDetailOutcome>;
  readonly createAntigravityChat?: (
    request: AntigravityCreateRequest,
  ) => Promise<AntigravityConversationOutcome>;
  readonly updateAntigravityChat?: (
    id: string,
    request: AntigravityUpdateRequest,
  ) => Promise<AntigravityConversationOutcome>;
  readonly fetchPosture?: () => Promise<SafetyPosture | null>;
  readonly updatePosture?: (posture: SafetyPosture) => Promise<PostureUpdateOutcome>;
  readonly fetchConfig?: () => Promise<ConfigResponse | null>;
  readonly updateConfig?: (request: ConfigUpdateRequest) => Promise<ConfigUpdateOutcome>;
  readonly fetchSessionAttachments?: (sessionId: string) => Promise<readonly AttachmentRecord[]>;
  readonly fetchAttachmentBlob?: (url: string) => Promise<Blob | null>;
  readonly uploadAttachment?: (
    sessionId: string,
    request: AttachmentUploadRequest,
  ) => Promise<AttachmentUploadOutcome>;
  readonly sendRawInput?: (sessionId: string, text: string) => Promise<ActionResult>;
  readonly resizeSession?: (
    sessionId: string,
    cols: number,
    rows: number,
  ) => Promise<SessionResizeOutcome>;
  readonly fetchAgentStatuses?: () => Promise<readonly SessionStatusSnapshot[]>;
  readonly putSession?: (
    sessionId: string,
    request: SessionPutRequest,
  ) => Promise<ActionResult>;
  readonly peekSession?: (
    sessionId: string,
    maxChars?: number,
  ) => Promise<SessionPeekResponse | null>;
  readonly fetchPendingApprovals?: (
    sessionId?: string,
  ) => Promise<readonly PendingApprovalRecord[]>;
  readonly respondSessionApproval?: (
    sessionId: string,
    request: ApprovalRespondRequest,
  ) => Promise<ActionResult>;
  readonly fetchProjectDiffFiles?: (
    projectId: string,
  ) => Promise<ProjectDiffFilesResponse | null>;
  readonly runProjectDiffFileAction?: (
    projectId: string,
    path: string,
    action: DiffFileAction,
  ) => Promise<DiffFileActionOutcome>;
  readonly restoreSessionCheckpoint?: (
    sessionId: string,
    checkpointId: string,
    request?: CheckpointRestoreRequest,
  ) => Promise<ActionResult>;
  readonly fetchVoiceConfig?: () => Promise<VoiceEngineConfigResponse | null>;
  readonly updateVoiceConfig?: (
    patch: VoiceEngineConfigPatch,
  ) => Promise<VoiceEngineConfigResponse | null>;
  readonly fetchVoiceHistory?: (
    query?: string,
    limit?: number,
  ) => Promise<readonly VoiceHistoryEntry[]>;
  readonly recordVoiceHistory?: (input: {
    readonly rawText: string;
    readonly engine?: string;
    readonly appOrProject?: string;
    readonly durationMs?: number;
  }) => Promise<VoiceHistoryRecordOutcome>;
  readonly toggleAlwaysResume?: (
    sessionId: string,
    enabled: boolean,
    maxAttempts?: number,
  ) => Promise<ActionResult>;
  readonly fetchSessionDevServers?: (sessionId: string) => Promise<readonly DevServerEntry[]>;
  readonly toggleKeepAwake?: (enabled: boolean) => Promise<KeepAwakeOutcome>;
  readonly softCloseSession?: (
    sessionId: string,
    options?: { readonly graceSec?: number; readonly immediate?: boolean },
  ) => Promise<SoftCloseSessionOutcome>;
  readonly undoCloseSession?: (sessionId: string) => Promise<ActionResult>;
  readonly fetchMcpUpstreams?: () => Promise<readonly McpUpstreamPublicRecord[]>;
  readonly registerMcpUpstream?: (
    input: McpUpstreamRegisterInput,
  ) => Promise<McpUpstreamMutationOutcome>;
  readonly removeMcpUpstream?: (name: string) => Promise<ActionResult>;
  readonly fetchSessionResume?: (sessionId: string) => Promise<SessionResumeStatusResponse | null>;
  readonly executeSessionResume?: (sessionId: string) => Promise<SessionResumeExecuteOutcome>;
  readonly clearSessionResume?: (sessionId: string) => Promise<ActionResult>;
  readonly fetchRexStatus?: () => Promise<RexStatusResponse | null>;
  readonly fetchRexSessions?: () => Promise<RexSessionsResponse | null>;
  readonly fetchRemoteStatus?: () => Promise<RemoteReadinessStatus | null>;
  readonly captureRexBlock?: (
    blockId: string,
    lines?: number,
  ) => Promise<RexCaptureBlockResponse | null>;
  readonly sendToRexBlock?: (
    blockId: string,
    text: string,
    submit?: boolean,
  ) => Promise<ActionResult>;
  readonly setAuthToken?: (token: string | null) => void;
  readonly getAuthToken?: () => string | null;
  readonly subscribeEvents: (
    onEvent: (event?: ControlPlaneSseEvent) => void,
    onError?: (status?: number) => void,
  ) => () => void;
  readonly subscribeSessionStream: (
    sessionId: string,
    onChunk: (chunk: StreamChunkEvent) => void,
    onError?: (status?: number) => void,
    onStructuredEvent?: (event: SessionStructuredStreamEvent) => void,
  ) => () => void;
}

export type NormalizedOscState = "working" | "idle" | "blocked" | "done" | "archived";

export const DEFAULT_OFFLINE_REASON = "Daemon offline on :4390 — start with: vibemux daemon start";
export const AUTH_REQUIRED_REASON = "Authentication required — pair mobile or supply a valid Bearer token";
const DEFAULT_BLUEBOX_URL = "http://127.0.0.1:4290";
export const DEFAULT_TTS_MODEL = "paradee-8m";
const DEFAULT_STT_MODEL = "phonon-2";
const DEFAULT_VOICE_ID = "af_heart";
const DEFAULT_TTS_MODELS: readonly string[] = ["paradee-8m", "kokoro-82m"];
const DEFAULT_STT_MODELS: readonly string[] = ["phonon-2", "parakeet-v3", "faster-whisper"];
const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;
const MAX_AUDIO_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly string[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-m4a",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
];

const ALLOWED_ATTACHMENT_MIME_SET = new Set(ALLOWED_ATTACHMENT_MIME_TYPES);

export function isAllowedAttachmentMimeType(mimeType: string): boolean {
  return ALLOWED_ATTACHMENT_MIME_SET.has(mimeType.trim().toLowerCase());
}

export function inferAttachmentKind(mimeType: string): AttachmentKind {
  const lower = mimeType.trim().toLowerCase();
  if (lower.startsWith("image/")) return "image";
  if (lower.startsWith("video/")) return "video";
  if (lower.startsWith("audio/")) return "audio";
  return "file";
}

function parseAttachmentKind(raw: unknown, fallbackMimeType: string): AttachmentKind {
  if (raw === "image" || raw === "video" || raw === "audio" || raw === "file") return raw;
  return inferAttachmentKind(fallbackMimeType);
}

export function resolveAttachmentKind(
  attachment: Pick<AttachmentRecord, "kind" | "mimeType">,
): AttachmentKind {
  return parseAttachmentKind(attachment.kind, attachment.mimeType);
}

export function maxAttachmentBytesForKind(kind: AttachmentKind): number {
  switch (kind) {
    case "video":
      return MAX_VIDEO_ATTACHMENT_BYTES;
    case "audio":
      return MAX_AUDIO_ATTACHMENT_BYTES;
    case "image":
    case "file":
      return MAX_ATTACHMENT_BYTES;
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

function parseSafetyPosture(raw: unknown): SafetyPosture {
  if (raw === "paranoid" || raw === "supervised" || raw === "autonomous") return raw;
  return "supervised";
}

export function parseTerminalViewMode(raw: unknown): TerminalViewMode {
  if (raw === "clean" || raw === "raw" || raw === "terminal") return raw;
  return "clean";
}

const VALID_WORKTREE_STATUSES: ReadonlySet<WorktreeStatus> = new Set([
  "WtActive",
  "WtDirty",
  "WtVerified",
  "WtMerged",
  "WtBackedUp",
  "WtPruned",
]);

const ALLOWED_QR_SVG_TAGS = new Set(["svg", "rect", "path"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, key: string, fallback = ""): string {
  const value = obj[key];
  return typeof value === "string" ? value : fallback;
}

function readIdString(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function readNullableString(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNumber(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readNullableNumber(obj: Record<string, unknown>, key: string): number | null {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readBoolean(obj: Record<string, unknown>, key: string, fallback = false): boolean {
  const value = obj[key];
  return typeof value === "boolean" ? value : fallback;
}

function readStringArray(obj: Record<string, unknown>, key: string): readonly string[] {
  const value = obj[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function readOptionalStringArray(obj: Record<string, unknown>, key: string): readonly string[] | undefined {
  if (!Array.isArray(obj[key])) return undefined;
  return obj[key].filter((item): item is string => typeof item === "string");
}

function parseArray<T>(value: unknown, parser: (item: Record<string, unknown>) => T): readonly T[] {
  if (!Array.isArray(value)) return [];
  const items: T[] = [];
  for (const entry of value) {
    if (isRecord(entry)) items.push(parser(entry));
  }
  return items;
}

function parseWorktreeStatus(raw: unknown): WorktreeStatus | undefined {
  if (typeof raw !== "string") return undefined;
  return VALID_WORKTREE_STATUSES.has(raw as WorktreeStatus) ? (raw as WorktreeStatus) : undefined;
}

function parseQueuedPrompt(raw: Record<string, unknown>): QueuedPromptRecord {
  return {
    id: readIdString(raw, "id"),
    text: readString(raw, "text"),
    createdAt: readNumber(raw, "createdAt"),
  };
}

function parseHarness(raw: Record<string, unknown>): HarnessStatus {
  const path = readString(raw, "path");
  return {
    id: readString(raw, "id"),
    available: readBoolean(raw, "available"),
    ...(path ? { path } : {}),
  };
}

function parseDaemon(raw: unknown): DaemonInfo {
  const obj = isRecord(raw) ? raw : {};
  return {
    pid: readNumber(obj, "pid"),
    port: readNumber(obj, "port", 4390),
    uptimeMs: readNumber(obj, "uptimeMs"),
    dataDir: readString(obj, "dataDir"),
    harnesses: parseArray(obj.harnesses, parseHarness),
  };
}

function parseProject(raw: Record<string, unknown>): ProjectRecord {
  const id = readString(raw, "id");
  return {
    id,
    name: readString(raw, "name", id),
    rootPath: readString(raw, "rootPath"),
    rootSessionId: readString(raw, "rootSessionId", id),
    createdAt: readNumber(raw, "createdAt"),
    activeSessions: readNumber(raw, "activeSessions"),
  };
}

function parseSession(raw: Record<string, unknown>): SessionRecord {
  const id = readString(raw, "id");
  const runnerMode = parseRunnerMode(raw.runnerMode);
  const interactionMode = parseInteractionMode(raw.interactionMode);
  const modelId = readString(raw, "modelId").trim();
  const reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
  const nativeThreadId = readString(raw, "nativeThreadId").trim();
  const promptCache = parseSessionPromptCache(raw.promptCache);
  const devServers = Array.isArray(raw.devServers) ? parseDevServerList(raw.devServers) : undefined;
  const alwaysResume = typeof raw.alwaysResume === "boolean" ? raw.alwaysResume : undefined;
  const alwaysResumeState = parseAlwaysResumeState(raw.alwaysResumeState);
  const notifyOnCompletion =
    typeof raw.notifyOnCompletion === "boolean" ? raw.notifyOnCompletion : undefined;
  const childAlerts = Array.isArray(raw.childAlerts)
    ? parseChildAlertList(raw.childAlerts)
    : undefined;
  const blockedChildCount =
    typeof raw.blockedChildCount === "number" && Number.isFinite(raw.blockedChildCount)
      ? Math.max(0, raw.blockedChildCount)
      : undefined;
  const pendingClose =
    raw.pendingClose === null
      ? null
      : raw.pendingClose !== undefined
        ? parseUndoCloseEntry(raw.pendingClose)
        : undefined;
  const control = parseSessionControlMeta(raw.control);
  return {
    id,
    projectId: readString(raw, "projectId"),
    parentId: readNullableString(raw, "parentId"),
    rootId: readString(raw, "rootId", id),
    harness: readString(raw, "harness", "shell"),
    permissionMode: normalizePermissionMode(raw.permissionMode),
    accountId: readNullableString(raw, "accountId"),
    worktreePath: readNullableString(raw, "worktreePath"),
    branch: readNullableString(raw, "branch"),
    status: readString(raw, "status", "idle"),
    oscState: readString(raw, "oscState", "idle"),
    oscMessage: readString(raw, "oscMessage"),
    pid: readNullableNumber(raw, "pid"),
    alive: readBoolean(raw, "alive"),
    archived: readBoolean(raw, "archived"),
    createdAt: readNumber(raw, "createdAt"),
    updatedAt: readNumber(raw, "updatedAt"),
    lineCount: readNumber(raw, "lineCount"),
    recentOutput: readString(raw, "recentOutput"),
    queuedPrompts: parseArray(raw.queuedPrompts, parseQueuedPrompt),
    ...(runnerMode ? { runnerMode } : {}),
    ...(interactionMode ? { interactionMode } : {}),
    ...(modelId ? { modelId } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(nativeThreadId ? { nativeThreadId } : {}),
    ...(promptCache ? { promptCache } : {}),
    ...(devServers ? { devServers } : {}),
    ...(alwaysResume !== undefined ? { alwaysResume } : {}),
    ...(alwaysResumeState ? { alwaysResumeState } : {}),
    ...(notifyOnCompletion !== undefined ? { notifyOnCompletion } : {}),
    ...(childAlerts ? { childAlerts } : {}),
    ...(blockedChildCount !== undefined ? { blockedChildCount } : {}),
    ...(pendingClose !== undefined ? { pendingClose } : {}),
    ...(control ? { control } : {}),
  };
}

function parseAccount(raw: Record<string, unknown>): AccountRecord {
  const id = readString(raw, "id");
  return {
    id,
    provider: readString(raw, "provider", "claude"),
    label: readString(raw, "label", id),
    profileDir: readString(raw, "profileDir"),
    used5h: readNumber(raw, "used5h"),
    cap5h: Math.max(1, readNumber(raw, "cap5h", 100)),
    usedWeekly: readNumber(raw, "usedWeekly"),
    capWeekly: Math.max(1, readNumber(raw, "capWeekly", 500)),
    cooldownUntil: readNumber(raw, "cooldownUntil"),
    active: readBoolean(raw, "active"),
    disabled: readBoolean(raw, "disabled"),
  };
}

function parseQuotaPolicy(raw: unknown): QuotaPolicy {
  const obj = isRecord(raw) ? raw : {};
  return {
    allowCrossProviderFailover: readBoolean(obj, "allowCrossProviderFailover"),
    activeAccountId: readString(obj, "activeAccountId"),
    blockedReason: readString(obj, "blockedReason"),
  };
}

function parseWorktree(raw: Record<string, unknown>): WorktreeRecord {
  const status = parseWorktreeStatus(raw.status);
  return {
    id: readString(raw, "id"),
    repoRoot: readString(raw, "repoRoot"),
    path: readString(raw, "path"),
    branch: readString(raw, "branch"),
    sizeMb: readNumber(raw, "sizeMb"),
    dirty: readBoolean(raw, "dirty"),
    unpushedCommits: readNumber(raw, "unpushedCommits"),
    mergedToDevelop: readBoolean(raw, "mergedToDevelop"),
    testsPassed: readBoolean(raw, "testsPassed"),
    backedUp: readBoolean(raw, "backedUp"),
    backupRef: readString(raw, "backupRef"),
    pruned: readBoolean(raw, "pruned"),
    external: readBoolean(raw, "external"),
    source: readString(raw, "source", "managed"),
    ...(status !== undefined ? { status } : {}),
  };
}

function parseDisk(raw: unknown): DiskSummary {
  const obj = isRecord(raw) ? raw : {};
  return {
    budgetMb: Math.max(1, readNumber(obj, "budgetMb", 10000)),
    freeDiskMb: readNumber(obj, "freeDiskMb"),
    minFreeDiskMb: readNumber(obj, "minFreeDiskMb", 10000),
    totalUsedMb: readNumber(obj, "totalUsedMb"),
  };
}

function parseNode(raw: Record<string, unknown>): MeshNodeRecord {
  const id = readString(raw, "id");
  const allowedCapabilities = readOptionalStringArray(raw, "allowedCapabilities");
  const hasToken = typeof raw.hasToken === "boolean" ? raw.hasToken : undefined;
  const vncUrl = readString(raw, "vncUrl").trim();
  return {
    id,
    name: readString(raw, "name", id),
    kind: readString(raw, "kind", "Mac"),
    endpoint: readString(raw, "endpoint"),
    online: readBoolean(raw, "online"),
    capabilities: readStringArray(raw, "capabilities"),
    ...(allowedCapabilities !== undefined ? { allowedCapabilities } : {}),
    lastSeenAt: readNumber(raw, "lastSeenAt"),
    ...(hasToken !== undefined ? { hasToken } : {}),
    ...(vncUrl ? { vncUrl } : {}),
  };
}

function parseTask(raw: Record<string, unknown>): BridgeTaskRecord {
  return {
    id: readString(raw, "id"),
    idempotencyKey: readString(raw, "idempotencyKey"),
    sourceHarness: readString(raw, "sourceHarness"),
    targetNodeId: readString(raw, "targetNodeId"),
    targetHarness: readString(raw, "targetHarness"),
    prompt: readString(raw, "prompt"),
    requiresApproval: readBoolean(raw, "requiresApproval"),
    status: readString(raw, "status", "queued"),
    approved: readBoolean(raw, "approved"),
    response: readString(raw, "response"),
    createdAt: readNumber(raw, "createdAt"),
    updatedAt: readNumber(raw, "updatedAt"),
  };
}

export function normalizeMcpAttachmentKind(raw: unknown): McpAttachmentKind {
  if (raw === "nubstack" || raw === "smthrs" || raw === "bluebox" || raw === "custom") {
    return raw;
  }
  return "custom";
}

function parseMcpAttachment(raw: Record<string, unknown>): McpAttachmentRecord {
  const id = readString(raw, "id");
  return {
    id,
    kind: normalizeMcpAttachmentKind(raw.kind),
    name: readString(raw, "name", id),
    transport: readString(raw, "transport", "stdio"),
    commandOrUrl: readString(raw, "commandOrUrl"),
    status: readString(raw, "status", "attached"),
    toolsCount: readNumber(raw, "toolsCount"),
  };
}

function parseAuditEntry(raw: Record<string, unknown>): AuditEntry {
  return {
    id: readIdString(raw, "id"),
    ts: readNumber(raw, "ts"),
    kind: readString(raw, "kind"),
    summary: readString(raw, "summary"),
  };
}

export function parseSnapshot(input: unknown): ControlPlaneSnapshot {
  if (!isRecord(input) || input.connected !== true) {
    const reason = isRecord(input) ? readString(input, "reason", DEFAULT_OFFLINE_REASON) : DEFAULT_OFFLINE_REASON;
    const authRequired = isRecord(input) ? readBoolean(input, "authRequired") : false;
    return { connected: false, reason, ...(authRequired ? { authRequired: true } : {}) };
  }
  const coordinator = parseSnapshotCoordinator(input.coordinator);
  const keepAwake = parseKeepAwakeStatus(input.keepAwake);
  const undoCloseBuffer = Array.isArray(input.undoCloseBuffer)
    ? parseUndoCloseBuffer(input.undoCloseBuffer)
    : undefined;
  const mcpUpstreams = Array.isArray(input.mcpUpstreams)
    ? parseMcpUpstreamsList(input.mcpUpstreams)
    : undefined;
  return {
    connected: true,
    version: readString(input, "version", "0.1.0"),
    posture: parseSafetyPosture(input.posture),
    ...(coordinator ? { coordinator } : {}),
    daemon: parseDaemon(input.daemon),
    projects: parseArray(input.projects, parseProject),
    sessions: parseArray(input.sessions, parseSession),
    accounts: parseArray(input.accounts, parseAccount),
    quotaPolicy: parseQuotaPolicy(input.quotaPolicy),
    worktrees: parseArray(input.worktrees, parseWorktree),
    disk: parseDisk(input.disk),
    nodes: parseArray(input.nodes, parseNode),
    tasks: parseArray(input.tasks, parseTask),
    mcpAttachments: parseArray(input.mcpAttachments, parseMcpAttachment),
    audit: parseArray(input.audit, parseAuditEntry),
    ...(keepAwake ? { keepAwake } : {}),
    ...(undoCloseBuffer ? { undoCloseBuffer } : {}),
    ...(mcpUpstreams ? { mcpUpstreams } : {}),
  };
}

export function parseSearchHits(input: unknown): readonly SearchHit[] {
  if (!isRecord(input)) return [];
  return parseArray(input.results, (raw) => ({
    sessionId: readString(raw, "sessionId"),
    projectId: readString(raw, "projectId"),
    snippet: readString(raw, "snippet"),
    archived: readBoolean(raw, "archived"),
    updatedAt: readNumber(raw, "updatedAt"),
  }));
}

export function parseCheckpoints(input: unknown): readonly SessionCheckpointRecord[] {
  const list = isRecord(input) ? input.checkpoints : input;
  return parseArray(list, (raw) => ({
    sessionId: readString(raw, "sessionId"),
    turn: readNumber(raw, "turn"),
    refName: readString(raw, "refName"),
    commitSha: readString(raw, "commitSha"),
    label: readString(raw, "label", "checkpoint"),
    createdAt: readNumber(raw, "createdAt"),
  }));
}

export function parseSessionDiff(input: unknown): SessionDiffResult | null {
  if (!isRecord(input) || readBoolean(input, "offline")) return null;
  const scope = parseGitDiffScope(input.scope);
  const files = parseArray(input.files, (raw) => ({
    path: readString(raw, "path"),
    additions: readNumber(raw, "additions"),
    deletions: readNumber(raw, "deletions"),
  }));
  return {
    sessionId: readString(input, "sessionId"),
    ...(scope ? { scope } : {}),
    fromTurn: readNullableNumber(input, "fromTurn"),
    toTurn: readNullableNumber(input, "toTurn"),
    files,
    patch: readString(input, "patch"),
    truncated: readBoolean(input, "truncated"),
  };
}

function parseNetworkKind(raw: unknown): PairingNetworkKind {
  if (raw === "tailscale" || raw === "lan") return raw;
  return "loopback";
}

function normalizeTlsFingerprintSha256(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.trim().replace(/^sha256:/i, "").replace(/[:\s-]/g, "").toUpperCase();
  return /^[0-9A-F]{64}$/.test(cleaned) ? cleaned : undefined;
}

export function formatShortTlsFingerprint(raw: string): string {
  const normalized = normalizeTlsFingerprintSha256(raw);
  if (!normalized) return raw.slice(0, 16);
  const prefix = normalized.slice(0, 16);
  return `${prefix.slice(0, 4)}:${prefix.slice(4, 8)}:${prefix.slice(8, 12)}:${prefix.slice(12, 16)}…`;
}

function parsePairingLanPostureMode(raw: unknown): PairingLanPostureMode | null {
  if (
    raw === "tls_lan_direct" ||
    raw === "tls_lan_with_vpn" ||
    raw === "tailscale" ||
    raw === "http_lan" ||
    raw === "loopback_only"
  ) {
    return raw;
  }
  return null;
}

function parsePairingLanPosture(raw: unknown): PairingLanPosture | undefined {
  if (!isRecord(raw)) return undefined;
  const mode = parsePairingLanPostureMode(raw.mode);
  if (!mode) return undefined;
  return {
    lanIp: readNullableString(raw, "lanIp"),
    vpnTunnelInterfaces: readStringArray(raw, "vpnTunnelInterfaces"),
    vpnActive: readBoolean(raw, "vpnActive"),
    directLanReachableHint: readBoolean(raw, "directLanReachableHint"),
    tlsEnabled: readBoolean(raw, "tlsEnabled"),
    mode,
    summary: readString(raw, "summary"),
  };
}

export function isSafeQrSvg(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("<svg") || !trimmed.endsWith("</svg>")) return false;
  if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/i.test(trimmed)) return false;
  if (/<script\b|<foreignobject\b|javascript:|(?:xlink:)?href\s*=|\bon[a-z]+\s*=/i.test(trimmed)) return false;
  const tagRe = /<\s*\/?\s*([a-zA-Z][\w:-]*)\b/g;
  let sawSvg = false;
  let match = tagRe.exec(trimmed);
  while (match !== null) {
    const tag = (match[1] ?? "").toLowerCase();
    if (!ALLOWED_QR_SVG_TAGS.has(tag)) return false;
    if (tag === "svg") sawSvg = true;
    match = tagRe.exec(trimmed);
  }
  return sawSvg;
}

export function parsePairingCreate(input: unknown): PairingCreateResult | null {
  if (!isRecord(input)) return null;
  const qrSvg = readString(input, "qrSvg");
  const fragmentUrl = readString(input, "fragmentUrl");
  const code = readString(input, "code");
  if (!qrSvg || !isSafeQrSvg(qrSvg) || !fragmentUrl || !code) return null;
  const net = isRecord(input.network) ? input.network : {};
  const tailscaleIp = readString(net, "tailscaleIp");
  const tailscaleIpv6 = readString(net, "tailscaleIpv6");
  const lanIp = readString(net, "lanIp");
  const lanPosture = parsePairingLanPosture(net.lanPosture);
  const networkFingerprint = normalizeTlsFingerprintSha256(net.tlsFingerprintSha256);
  const topFingerprint = normalizeTlsFingerprintSha256(input.tlsFingerprintSha256);
  const tlsFingerprintSha256 = topFingerprint ?? networkFingerprint;
  const tls = net.tls === true ? true : undefined;
  return {
    url: readString(input, "url", fragmentUrl),
    fragmentUrl,
    code,
    expiresAt: readNumber(input, "expiresAt"),
    qrSvg,
    qrAscii: readString(input, "qrAscii"),
    network: {
      preferredKind: parseNetworkKind(net.preferredKind),
      baseUrl: readString(net, "baseUrl"),
      ...(tailscaleIp ? { tailscaleIp } : {}),
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(lanIp ? { lanIp } : {}),
      loopbackUrl: readString(net, "loopbackUrl"),
      ...(tls ? { tls } : {}),
      ...(networkFingerprint ? { tlsFingerprintSha256: networkFingerprint } : {}),
      ...(lanPosture ? { lanPosture } : {}),
    },
    ...(tlsFingerprintSha256 ? { tlsFingerprintSha256 } : {}),
  };
}

export function parsePairingRedeem(input: unknown): PairingRedeemResult | null {
  if (!isRecord(input)) return null;
  const token = readString(input, "token");
  if (!token) return null;
  return {
    token,
    expiresAt: readNullableNumber(input, "expiresAt"),
    label: readString(input, "label", "mobile-pwa"),
  };
}

export function hasPairFragmentParam(hash: string): boolean {
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  return new URLSearchParams(clean).has("pair");
}

export function parsePairFragment(hash: string): ParsedPairFragment | null {
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  const raw = new URLSearchParams(clean).get("pair");
  if (!raw) return null;
  const decoded = decodeBase64UrlToUtf8(raw.trim());
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded) as unknown;
    if (!isRecord(parsed)) return null;
    const code = readString(parsed, "code").trim();
    const url = readString(parsed, "url").trim();
    if (!code) return null;
    const tlsFingerprintSha256 = normalizeTlsFingerprintSha256(parsed.tlsFingerprintSha256);
    return {
      url,
      code,
      ...(tlsFingerprintSha256 ? { tlsFingerprintSha256 } : {}),
    };
  } catch {
    return null;
  }
}

export function parseChunkEvent(input: unknown): StreamChunkEvent | null {
  if (!isRecord(input)) return null;
  const hasMessage = typeof input.oscMessage === "string";
  return {
    seq: readNumber(input, "seq"),
    text: readString(input, "text"),
    oscState: readString(input, "oscState"),
    status: readString(input, "status"),
    ...(hasMessage ? { oscMessage: readString(input, "oscMessage") } : {}),
  };
}

export function parseActionResult(input: unknown, httpOk: boolean, status?: number): ActionResult {
  if (!isRecord(input)) {
    return httpOk
      ? { ok: true, ...(status !== undefined ? { status } : {}), data: input }
      : { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected response" };
  }
  const offline = readBoolean(input, "offline");
  const code = readString(input, "code");
  const error = readString(input, "error") || readString(input, "message");
  if (input.ok === false || offline) {
    return {
      ok: false,
      offline,
      ...(status !== undefined ? { status } : {}),
      ...(code ? { code } : {}),
      error: error || DEFAULT_OFFLINE_REASON,
      data: input,
    };
  }
  if (!httpOk) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      ...(code ? { code } : {}),
      error: error || "Request rejected",
      data: input,
    };
  }
  return { ok: true, ...(status !== undefined ? { status } : {}), data: input };
}

function parseVoiceOption(raw: Record<string, unknown>): VoiceOption {
  const id = readString(raw, "id");
  const name = readString(raw, "name", id);
  const description = readString(raw, "description");
  const language = readString(raw, "language");
  const engine = readString(raw, "engine");
  return {
    id,
    name,
    ...(description ? { description } : {}),
    ...(language ? { language } : {}),
    ...(engine ? { engine } : {}),
  };
}

export function parseVoiceList(input: unknown): readonly VoiceOption[] {
  const rawList = Array.isArray(input)
    ? input
    : isRecord(input)
      ? (input.voices ?? input.data)
      : null;
  return parseArray(rawList, parseVoiceOption).filter((voice) => voice.id.length > 0);
}

export function createOfflineVoiceHealth(error: string): VoiceHealthResponse {
  return {
    available: false,
    blueboxUrl: DEFAULT_BLUEBOX_URL,
    defaultTtsModel: DEFAULT_TTS_MODEL,
    defaultSttModel: DEFAULT_STT_MODEL,
    defaultVoiceId: DEFAULT_VOICE_ID,
    ttsModels: DEFAULT_TTS_MODELS,
    sttModels: DEFAULT_STT_MODELS,
    voices: [],
    error,
  };
}

export function parseVoiceHealth(input: unknown): VoiceHealthResponse {
  if (!isRecord(input)) {
    return createOfflineVoiceHealth(DEFAULT_OFFLINE_REASON);
  }
  const offline = readBoolean(input, "offline");
  const available = !offline && readBoolean(input, "available");
  const blueboxUrl = readString(input, "blueboxUrl", DEFAULT_BLUEBOX_URL);
  const defaultTtsModel = readString(input, "defaultTtsModel", DEFAULT_TTS_MODEL);
  const defaultSttModel = readString(input, "defaultSttModel", DEFAULT_STT_MODEL);
  const defaultVoiceId = readString(input, "defaultVoiceId", DEFAULT_VOICE_ID);
  const parsedTtsModels = readStringArray(input, "ttsModels");
  const parsedSttModels = readStringArray(input, "sttModels");
  const voices = parseVoiceList(input.voices);
  const error = readString(input, "error") || readString(input, "message");
  return {
    available,
    blueboxUrl,
    defaultTtsModel,
    defaultSttModel,
    defaultVoiceId,
    ttsModels: parsedTtsModels.length > 0 ? parsedTtsModels : DEFAULT_TTS_MODELS,
    sttModels: parsedSttModels.length > 0 ? parsedSttModels : DEFAULT_STT_MODELS,
    voices,
    ...(error ? { error } : !available ? { error: `Bluebox voice engine unavailable at ${blueboxUrl}` } : {}),
  };
}

export function parseVoiceTranscribe(
  input: unknown,
  httpOk: boolean,
  status?: number,
): VoiceTranscribeOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected voice transcription response",
    };
  }
  const offline = readBoolean(input, "offline");
  const error = readString(input, "error") || readString(input, "message");
  if (!httpOk || offline || input.ok === false) {
    return {
      ok: false,
      ...(offline ? { offline: true } : {}),
      ...(status !== undefined ? { status } : {}),
      error: error || DEFAULT_OFFLINE_REASON,
    };
  }
  const text = readString(input, "text");
  const duration = readNullableNumber(input, "duration");
  const language = readString(input, "language");
  const engine = readString(input, "engine");
  const latencyMs = readNullableNumber(input, "latencyMs");
  const isFinal = typeof input.isFinal === "boolean" ? input.isFinal : undefined;
  return {
    ok: true,
    text,
    ...(duration !== null ? { duration } : {}),
    ...(language ? { language } : {}),
    ...(engine ? { engine } : {}),
    ...(latencyMs !== null ? { latencyMs } : {}),
    ...(isFinal !== undefined ? { isFinal } : {}),
  };
}

export function normalizeOscState(session: Pick<SessionRecord, "archived" | "oscState" | "status">): NormalizedOscState {
  if (session.archived) return "archived";
  const raw = `${session.oscState} ${session.status}`.toLowerCase();
  if (raw.includes("archive")) return "archived";
  if (raw.includes("block") || raw.includes("error") || raw.includes("fail")) return "blocked";
  if (raw.includes("work") || raw.includes("run") || raw.includes("busy")) return "working";
  if (raw.includes("done") || raw.includes("complete")) return "done";
  return "idle";
}

export function resolveWorktreeStatus(wt: WorktreeRecord): WorktreeStatus {
  if (wt.status !== undefined) return wt.status;
  if (wt.pruned) return "WtPruned";
  if (wt.mergedToDevelop) return "WtMerged";
  if (wt.backedUp && wt.backupRef.length > 0) return "WtBackedUp";
  if (wt.dirty) return "WtDirty";
  if (wt.testsPassed) return "WtVerified";
  return "WtActive";
}

export function isWorktreeVerifiable(wt: WorktreeRecord): boolean {
  return resolveWorktreeStatus(wt) === "WtActive" && !wt.dirty;
}

export function isWorktreeAutoMergeable(wt: WorktreeRecord): boolean {
  return resolveWorktreeStatus(wt) === "WtVerified" && wt.testsPassed && !wt.dirty;
}

export function isWorktreeBackupable(wt: WorktreeRecord): boolean {
  const status = resolveWorktreeStatus(wt);
  return status === "WtActive" || status === "WtDirty" || status === "WtVerified";
}

export function isWorktreePruneSafe(wt: WorktreeRecord): boolean {
  const status = resolveWorktreeStatus(wt);
  const unpushed = wt.unpushedCommits ?? 0;
  return (
    status !== "WtPruned" &&
    (status === "WtMerged" || (status === "WtBackedUp" && wt.backupRef.length > 0) || (!wt.dirty && unpushed === 0))
  );
}

export function isTaskPendingApproval(task: BridgeTaskRecord): boolean {
  const normalized = task.status.toLowerCase();
  return normalized === "pending_approval" || normalized === "taskpendingapproval" || (task.requiresApproval && !task.approved && normalized === "pending");
}

export function normalizeProvider(provider: string): "claude" | "codex" | "agy" {
  const canonical = normalizeProviderId(provider);
  if (canonical === "openai") return "codex";
  if (canonical === "google") return "agy";
  return "claude";
}

export function formatShortTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "--:--";
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatPathBasename(rawPath: string): string {
  const cleaned = rawPath.replace(/[/\\]+$/g, "");
  if (!cleaned) return "";
  const parts = cleaned.split(/[/\\]/).filter((part) => part.length > 0);
  return parts[parts.length - 1] ?? cleaned;
}

export function formatProjectLabel(project: Pick<ProjectRecord, "id" | "name" | "rootPath">): string {
  const trimmedName = project.name.trim();
  if (trimmedName && !trimmedName.includes("/") && !trimmedName.includes("\\")) {
    return trimmedName;
  }
  const fromPath = formatPathBasename(project.rootPath);
  if (fromPath) return fromPath;
  const fromName = formatPathBasename(trimmedName);
  return fromName || project.id;
}

export function formatCompactPath(rawPath: string, maxSegments = 3): string {
  const cleaned = rawPath.replace(/[/\\]+$/g, "");
  if (!cleaned) return "";
  const parts = cleaned.split(/[/\\]/).filter((part) => part.length > 0);
  if (parts.length <= maxSegments) return cleaned;
  return `…/${parts.slice(-maxSegments).join("/")}`;
}

export const EMPTY_DISCOVERED_CHAT_COUNTS: DiscoveredChatCounts = {
  antigravity: 0,
  claude: 0,
  codex: 0,
  total: 0,
};

export function makeDiscoveredChatKey(source: DiscoveredChatSource, id: string): string {
  return `${source}:${id}`;
}

function parseDiscoveredChatSource(raw: unknown): DiscoveredChatSource | null {
  if (raw === "antigravity" || raw === "claude" || raw === "codex") return raw;
  return null;
}

function parseDiscoveredChatSummary(raw: Record<string, unknown>): DiscoveredChatSummary | null {
  const source = parseDiscoveredChatSource(raw.source);
  const id = readString(raw, "id");
  if (!source || !id) return null;
  const cwd = readString(raw, "cwd");
  const projectName = readString(raw, "projectName");
  const runState = readString(raw, "runState");
  return {
    id,
    source,
    title: readString(raw, "title", id),
    preview: readString(raw, "preview"),
    ...(cwd ? { cwd } : {}),
    ...(projectName ? { projectName } : {}),
    updatedAt: readNumber(raw, "updatedAt"),
    messageCount: readNumber(raw, "messageCount"),
    resumable: readBoolean(raw, "resumable", source !== "antigravity"),
    ...(runState ? { runState } : {}),
    nodeId: readString(raw, "nodeId", "local"),
    deviceName: readString(raw, "deviceName", "local"),
  };
}

export function parseDiscoveredChats(input: unknown): DiscoveredChatsResult | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  const chats: DiscoveredChatSummary[] = [];
  if (Array.isArray(input.chats)) {
    for (const item of input.chats) {
      if (!isRecord(item)) continue;
      const parsed = parseDiscoveredChatSummary(item);
      if (parsed) chats.push(parsed);
    }
  }
  const rawCounts = isRecord(input.counts) ? input.counts : {};
  const antigravity = readNumber(rawCounts, "antigravity", chats.filter((c) => c.source === "antigravity").length);
  const claude = readNumber(rawCounts, "claude", chats.filter((c) => c.source === "claude").length);
  const codex = readNumber(rawCounts, "codex", chats.filter((c) => c.source === "codex").length);
  const total = readNumber(rawCounts, "total", antigravity + claude + codex);
  return {
    chats,
    counts: { antigravity, claude, codex, total },
    scannedAt: readNumber(input, "scannedAt"),
  };
}

function parseDiscoveredChatMessage(raw: Record<string, unknown>): DiscoveredChatMessage | null {
  const role = raw.role === "user" || raw.role === "assistant" ? raw.role : null;
  if (!role) return null;
  const timestamp = readNullableNumber(raw, "timestamp");
  return {
    role,
    text: readString(raw, "text"),
    ...(timestamp !== null ? { timestamp } : {}),
  };
}

export function parseDiscoveredChatDetail(input: unknown): DiscoveredChatDetail | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  const chatObj = isRecord(input.chat) ? input.chat : input;
  if (!isRecord(chatObj.summary)) return null;
  const summary = parseDiscoveredChatSummary(chatObj.summary);
  if (!summary) return null;
  const messages: DiscoveredChatMessage[] = [];
  if (Array.isArray(chatObj.messages)) {
    for (const item of chatObj.messages) {
      if (!isRecord(item)) continue;
      const parsed = parseDiscoveredChatMessage(item);
      if (parsed) messages.push(parsed);
    }
  }
  return {
    summary,
    messages,
    truncated: readBoolean(chatObj, "truncated"),
  };
}

export function parseDiscoveredChatResume(
  input: unknown,
  httpOk: boolean,
  status?: number,
): DiscoveredChatResumeOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected chat resume response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to resume chat",
    };
  }
  if (!isRecord(input.session) || !isRecord(input.project)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Chat resume response missing session or project",
    };
  }
  const resumedObj = isRecord(input.resumedFrom) ? input.resumedFrom : {};
  const resumedSource = resumedObj.source === "codex" ? "codex" : "claude";
  return {
    ok: true,
    session: parseSession(input.session),
    project: parseProject(input.project),
    resumedFrom: {
      source: resumedSource,
      id: readString(resumedObj, "id"),
    },
  };
}

function parseSshHost(raw: Record<string, unknown>): SshHostRecord | null {
  const alias = readString(raw, "alias").trim();
  if (!alias) return null;
  const hostname = readString(raw, "hostname").trim();
  const user = readString(raw, "user").trim();
  const port = readNullableNumber(raw, "port");
  const endpoint = readString(raw, "endpoint").trim() || `ssh://${alias}`;
  return {
    alias,
    ...(hostname ? { hostname } : {}),
    ...(user ? { user } : {}),
    ...(port !== null && port > 0 ? { port } : {}),
    endpoint,
  };
}

export function parseSshHosts(input: unknown): readonly SshHostRecord[] {
  const list = Array.isArray(input)
    ? input
    : isRecord(input) && !readBoolean(input, "offline") && input.ok !== false
      ? input.hosts
      : null;
  if (!Array.isArray(list)) return [];
  const hosts: SshHostRecord[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const parsed = parseSshHost(item);
    if (parsed) hosts.push(parsed);
  }
  return hosts;
}

export function parseSshSessionOpen(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SshSessionOpenOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected SSH session response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to open SSH session",
    };
  }
  if (!isRecord(input.session) || !isRecord(input.project)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "SSH session response missing session or project",
    };
  }
  return {
    ok: true,
    host: readString(input, "host"),
    session: parseSession(input.session),
    project: parseProject(input.project),
  };
}

export function formatHarnessDisplayName(harness: string): string {
  const normalized = harness.trim().toLowerCase();
  if (normalized === "claude") return "Claude";
  if (normalized === "codex") return "Codex";
  if (normalized === "agy" || normalized === "antigravity") return "Antigravity";
  if (normalized === "opencode") return "OpenCode";
  if (normalized === "shell") return "Shell";
  if (!normalized) return "Agent";
  return `${normalized[0]?.toUpperCase() ?? ""}${normalized.slice(1)}`;
}

function dedupeHarnesses(items: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function resolveNodeAllowedHarnesses(node: MeshNodeRecord): readonly string[] {
  const caps = dedupeHarnesses(node.capabilities);
  if (node.allowedCapabilities === undefined) return caps;
  if (node.allowedCapabilities.length === 0) return [];
  const allowed = dedupeHarnesses(node.allowedCapabilities);
  if (caps.length === 0) return allowed;
  const intersection = allowed.filter((cap) => caps.includes(cap));
  return intersection.length > 0 ? intersection : allowed;
}

export function buildComposerRouteGroups(snapshot: ConnectedSnapshot): readonly ComposerRouteGroup[] {
  const localIds = dedupeHarnesses([
    "claude",
    "codex",
    "agy",
    ...snapshot.daemon.harnesses.filter((h) => h.available).map((h) => h.id),
  ]);
  const groups: ComposerRouteGroup[] = [
    {
      id: "local",
      label: "This Machine",
      options: localIds.map((id) => ({
        value: `@${id}`,
        label: formatHarnessDisplayName(id),
      })),
    },
  ];

  for (const node of snapshot.nodes) {
    if (!node.online || node.id === "local") continue;
    const harnesses = resolveNodeAllowedHarnesses(node);
    if (harnesses.length === 0) continue;
    groups.push({
      id: `node:${node.id}`,
      label: node.name || node.id,
      options: harnesses.map((harness) => ({
        value: `@${node.id}:${harness}`,
        label: `${node.id} · ${formatHarnessDisplayName(harness)}`,
      })),
    });
  }

  return groups;
}

export function formatRelativeTime(ts: number, now = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return "--";
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
}

export function isCoordinatorSessionRecord(
  session: Pick<SessionRecord, "id" | "projectId">,
): boolean {
  return session.id === VIBE_COORDINATOR_SESSION_ID || session.projectId === VIBE_COORDINATOR_SESSION_ID;
}

export function resolveActiveSession(
  snapshot: ConnectedSnapshot,
  selectedSessionId: string,
  selectedProjectId: string,
): SessionRecord | undefined {
  const byId = snapshot.sessions.find((s) => s.id === selectedSessionId);
  if (byId) return byId;
  if (selectedProjectId) {
    const project = snapshot.projects.find((p) => p.id === selectedProjectId);
    if (project) {
      const root = snapshot.sessions.find((s) => s.id === project.rootSessionId);
      if (root) return root;
    }
    const inProject = snapshot.sessions.find((s) => s.projectId === selectedProjectId && !s.archived);
    if (inProject) return inProject;
  }
  return (
    snapshot.sessions.find((s) => !s.archived && s.parentId === null && !isCoordinatorSessionRecord(s)) ??
    snapshot.sessions.find((s) => !s.archived && !isCoordinatorSessionRecord(s)) ??
    snapshot.sessions.find((s) => !s.archived && s.parentId === null) ??
    snapshot.sessions[0]
  );
}

export function resolveCoordinatorSession(
  snapshot: ConnectedSnapshot,
  coordinatorStatus: CoordinatorStatusResponse | null,
): SessionRecord | undefined {
  const targetId = snapshot.coordinator?.sessionId || VIBE_COORDINATOR_SESSION_ID;
  return (
    snapshot.sessions.find((s) => s.id === targetId) ??
    snapshot.sessions.find((s) => isCoordinatorSessionRecord(s)) ??
    coordinatorStatus?.session
  );
}

export function parsePostureResponse(input: unknown): SafetyPosture | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  if (input.posture === "paranoid" || input.posture === "supervised" || input.posture === "autonomous") {
    return input.posture;
  }
  return null;
}

export function parsePostureUpdate(
  input: unknown,
  httpOk: boolean,
  status?: number,
): PostureUpdateOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected safety posture response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to update safety posture",
    };
  }
  const posture = parsePostureResponse(input);
  if (!posture) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Safety posture response missing valid posture",
    };
  }
  return { ok: true, posture };
}

function parseAttachmentRecord(raw: Record<string, unknown>): AttachmentRecord | null {
  const id = readString(raw, "id");
  const path = readString(raw, "path");
  if (!id || !path) return null;
  const mimeType = readString(raw, "mimeType", "application/octet-stream");
  return {
    id,
    sessionId: readString(raw, "sessionId"),
    filename: readString(raw, "filename", formatPathBasename(path) || id),
    mimeType,
    kind: parseAttachmentKind(raw.kind, mimeType),
    bytes: readNumber(raw, "bytes"),
    path,
    url: readString(raw, "url"),
    createdAt: readNumber(raw, "createdAt"),
  };
}

export function parseSessionAttachmentsList(input: unknown): readonly AttachmentRecord[] {
  const rawList = Array.isArray(input)
    ? input
    : isRecord(input) && input.ok !== false && !readBoolean(input, "offline")
      ? input.attachments
      : null;
  if (!Array.isArray(rawList)) return [];
  const items: AttachmentRecord[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const parsed = parseAttachmentRecord(entry);
    if (parsed) items.push(parsed);
  }
  return items;
}

export function parseAttachmentUpload(
  input: unknown,
  httpOk: boolean,
  status?: number,
): AttachmentUploadOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected attachment upload response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Attachment upload failed",
    };
  }
  const recordObj = isRecord(input.attachment) ? input.attachment : input;
  const attachment = parseAttachmentRecord(recordObj);
  if (!attachment) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Attachment upload response missing attachment metadata",
    };
  }
  return { ok: true, attachment };
}

export function formatAttachmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatAttachmentPromptLines(attachments: readonly AttachmentRecord[]): string {
  return attachments
    .map((attachment) => `[Attached ${resolveAttachmentKind(attachment)}: ${attachment.path}]`)
    .join("\n");
}

export function resolveAttachmentMediaSrc(
  attachment: Pick<AttachmentRecord, "id" | "url">,
  blobUrlById?: Readonly<Record<string, string>>,
): string {
  return blobUrlById?.[attachment.id] || attachment.url;
}

export interface InlineAttachmentMatch {
  readonly kind: AttachmentKind;
  readonly rawPath: string;
  readonly attachment: AttachmentRecord;
}

const INLINE_ATTACHMENT_MARKER_RE = /\[Attached\s+(image|video|audio|file):\s*([^\]]+?)\s*\]/gi;

export function extractInlineAttachmentMatches(
  text: string,
  sessionAttachments: readonly AttachmentRecord[],
): readonly InlineAttachmentMatch[] {
  if (!text || sessionAttachments.length === 0 || !text.includes("[Attached ")) return [];
  const matches: InlineAttachmentMatch[] = [];
  const seenIds = new Set<string>();
  INLINE_ATTACHMENT_MARKER_RE.lastIndex = 0;
  let match = INLINE_ATTACHMENT_MARKER_RE.exec(text);
  while (match !== null) {
    const rawKind = (match[1] ?? "file").toLowerCase();
    const rawPath = (match[2] ?? "").trim();
    if (rawPath) {
      const exact = sessionAttachments.find((att) => att.path === rawPath);
      const base = formatPathBasename(rawPath);
      const byBase =
        exact ??
        (base
          ? sessionAttachments.find(
              (att) => formatPathBasename(att.path) === base || att.filename === base,
            )
          : undefined);
      if (byBase && !seenIds.has(byBase.id)) {
        seenIds.add(byBase.id);
        matches.push({
          kind: parseAttachmentKind(rawKind, byBase.mimeType),
          rawPath,
          attachment: byBase,
        });
      }
    }
    match = INLINE_ATTACHMENT_MARKER_RE.exec(text);
  }
  return matches;
}

export function stripInlineAttachmentMarkers(text: string): string {
  if (!text.includes("[Attached ")) return text;
  return text.replace(INLINE_ATTACHMENT_MARKER_RE, "").trim();
}

function parseConfigHookEvent(raw: unknown): ConfigHookEvent | null {
  if (raw === "osc.blocked" || raw === "bridge.pending" || raw === "session.done") return raw;
  return null;
}

function parseConfigHook(raw: Record<string, unknown>): ConfigHook | null {
  const event = parseConfigHookEvent(raw.event);
  if (!event) return null;
  const webhookUrl = readString(raw, "webhookUrl");
  const messageTemplate = readString(raw, "messageTemplate");
  return {
    event,
    ...(webhookUrl ? { webhookUrl } : {}),
    ...(messageTemplate ? { messageTemplate } : {}),
  };
}

function parseStringRecord(raw: unknown): Readonly<Record<string, string>> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function parseVibemuxConfig(raw: unknown): VibemuxConfig {
  const obj = isRecord(raw) ? raw : {};
  const voiceObj = isRecord(obj.voice) ? obj.voice : {};
  const notifObj = isRecord(obj.notifications) ? obj.notifications : {};
  const termObj = isRecord(obj.terminal) ? obj.terminal : {};

  const defaultVoiceId = readString(voiceObj, "defaultVoiceId");
  const defaultTtsModel = readString(voiceObj, "defaultTtsModel");
  const defaultSttModel = readString(voiceObj, "defaultSttModel");
  const handsFreeDefault =
    typeof voiceObj.handsFreeDefault === "boolean" ? voiceObj.handsFreeDefault : undefined;

  const webhookUrl = readString(notifObj, "webhookUrl");
  const webhookBearer = readString(notifObj, "webhookBearer");
  const fontSize = readNullableNumber(termObj, "fontSize");

  const hooks: ConfigHook[] = [];
  if (Array.isArray(obj.hooks)) {
    for (const item of obj.hooks) {
      if (!isRecord(item)) continue;
      const parsed = parseConfigHook(item);
      if (parsed) hooks.push(parsed);
    }
  }

  const coordObj = isRecord(obj.coordinator) ? obj.coordinator : null;
  const coordinatorConfig = coordObj
    ? { brain: parseCoordinatorBrainWire(coordObj.brain) }
    : undefined;

  return {
    voice: {
      ...(defaultVoiceId ? { defaultVoiceId } : {}),
      ...(defaultTtsModel ? { defaultTtsModel } : {}),
      ...(defaultSttModel ? { defaultSttModel } : {}),
      ...(handsFreeDefault !== undefined ? { handsFreeDefault } : {}),
    },
    notifications: {
      ...(webhookUrl ? { webhookUrl } : {}),
      ...(webhookBearer ? { webhookBearer } : {}),
      onBlocked: readBoolean(notifObj, "onBlocked", true),
      onApproval: readBoolean(notifObj, "onApproval", true),
      onDone: readBoolean(notifObj, "onDone", false),
    },
    terminal: {
      defaultMode: parseTerminalViewMode(termObj.defaultMode),
      ...(fontSize !== null && fontSize > 0 ? { fontSize } : {}),
    },
    ...(coordinatorConfig ? { coordinator: coordinatorConfig } : {}),
    keybindings: parseStringRecord(obj.keybindings),
    hooks,
  };
}

export function parseConfigResponse(input: unknown): ConfigResponse | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  const initLuaRaw = typeof input.initLuaRaw === "string" ? input.initLuaRaw : undefined;
  return {
    config: parseVibemuxConfig(input.config),
    configJsonPath: readString(input, "configJsonPath"),
    initLuaPath: readString(input, "initLuaPath"),
    initLuaPresent: readBoolean(input, "initLuaPresent"),
    ...(initLuaRaw !== undefined ? { initLuaRaw } : {}),
  };
}

export function parseConfigUpdate(
  input: unknown,
  httpOk: boolean,
  status?: number,
): ConfigUpdateOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected config update response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to save configuration",
    };
  }
  const data = parseConfigResponse(input);
  if (!data) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Config response missing configuration payload",
    };
  }
  return { ok: true, data };
}

export function parseSessionResize(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionResizeOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected resize response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      error: action.error ?? "Resize rejected",
    };
  }
  return {
    ok: true,
    cols: readNumber(input, "cols", 120),
    rows: readNumber(input, "rows", 30),
  };
}

function parseCoordinatorBrainWire(raw: unknown): CoordinatorBrainWire {
  if (raw === "auto" || raw === "claude" || raw === "codex") return raw;
  return "auto";
}

function parseCoordinatorHarness(raw: unknown): CoordinatorHarness {
  if (raw === "claude" || raw === "codex" || raw === "shell") return raw;
  return "shell";
}

export function formatCoordinatorBrainLabel(brain: CoordinatorBrainWire): string {
  switch (brain) {
    case "auto":
      return "Auto";
    case "claude":
      return "Claude";
    case "codex":
      return "Codex";
    default: {
      const exhaustive: never = brain;
      return exhaustive;
    }
  }
}

export function isDiscoveredChatLive(
  chat: Pick<DiscoveredChatSummary, "updatedAt" | "runState">,
  now = Date.now(),
): boolean {
  if (
    typeof chat.runState === "string" &&
    (chat.runState.toLowerCase().includes("run") || chat.runState.toLowerCase().includes("active"))
  ) {
    return true;
  }
  return Number.isFinite(chat.updatedAt) && chat.updatedAt > 0 && now - chat.updatedAt <= LIVE_CHAT_RECENCY_MS;
}

function parseSnapshotCoordinator(raw: unknown): SnapshotCoordinatorInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const sessionId = readString(raw, "sessionId", VIBE_COORDINATOR_SESSION_ID);
  return {
    sessionId,
    brain: parseCoordinatorBrainWire(raw.brain),
    activeHarness: parseCoordinatorHarness(raw.activeHarness),
    availableHarnesses: readStringArray(raw, "availableHarnesses"),
  };
}

export function parseCoordinatorStatus(input: unknown): CoordinatorStatusResponse | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  if (!isRecord(input.session)) return null;
  const ctx = isRecord(input.contextSummary) ? input.contextSummary : {};
  return {
    session: parseSession(input.session),
    brain: parseCoordinatorBrainWire(input.brain),
    activeHarness: parseCoordinatorHarness(input.activeHarness),
    availableHarnesses: readStringArray(input, "availableHarnesses"),
    contextSummary: {
      projects: readNumber(ctx, "projects"),
      activeSessions: readNumber(ctx, "activeSessions"),
      onlineNodes: readNumber(ctx, "onlineNodes"),
      sshHosts: readNumber(ctx, "sshHosts"),
      discoveredChats: readNumber(ctx, "discoveredChats"),
      posture: parseSafetyPosture(ctx.posture),
    },
  };
}

export function parseCoordinatorBrainUpdate(
  input: unknown,
  httpOk: boolean,
  status?: number,
): CoordinatorBrainUpdateOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected coordinator brain response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to update coordinator brain",
    };
  }
  const data = parseCoordinatorStatus(input);
  if (!data) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Coordinator brain response missing session metadata",
    };
  }
  return { ok: true, data };
}

export function parseCoordinatorSend(
  input: unknown,
  httpOk: boolean,
  status?: number,
): CoordinatorSendOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected coordinator send response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Coordinator send rejected",
    };
  }
  const session = isRecord(input.session) ? parseSession(input.session) : undefined;
  const routedToSessionId = readString(input, "routedToSessionId");
  const queued = typeof input.queued === "boolean" ? input.queued : undefined;
  return {
    ok: true,
    sent: readBoolean(input, "sent", true),
    ...(session ? { session } : {}),
    ...(routedToSessionId ? { routedToSessionId } : {}),
    ...(queued !== undefined ? { queued } : {}),
  };
}

export function parseDiscoveredChatHandoff(
  input: unknown,
  httpOk: boolean,
  status?: number,
): DiscoveredChatHandoffOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected chat handoff response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to hand off chat to Vibe Coordinator",
    };
  }
  if (!isRecord(input.session) || !isRecord(input.summary)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Chat handoff response missing session or summary",
    };
  }
  const summary = parseDiscoveredChatSummary(input.summary);
  if (!summary) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Chat handoff response contains invalid summary",
    };
  }
  return {
    ok: true,
    session: parseSession(input.session),
    summary,
  };
}

export function parseMeshNodeKind(raw: unknown): MeshNodeKind {
  if (
    raw === "Mac" ||
    raw === "WindowsGpu" ||
    raw === "LinuxVps" ||
    raw === "RaspberryPi" ||
    raw === "DockerSwarm"
  ) {
    return raw;
  }
  return "Mac";
}

function parseNodeBootstrapKind(raw: unknown): NodeBootstrapKind {
  if (raw === "LinuxVps" || raw === "RaspberryPi" || raw === "Mac") return raw;
  return "LinuxVps";
}

export function inferBootstrapKindFromNodeKind(kind: string): NodeBootstrapKind {
  if (kind === "Mac") return "Mac";
  if (kind === "RaspberryPi") return "RaspberryPi";
  return "LinuxVps";
}

export function extractBootstrapHostAlias(endpoint: string, fallbackId: string): string {
  const trimmed = endpoint.trim();
  if (trimmed.startsWith("ssh://")) {
    const rest = trimmed.slice("ssh://".length).split("/")[0] ?? "";
    const withoutUser = rest.includes("@") ? (rest.split("@").pop() ?? "") : rest;
    const hostOnly = withoutUser.split(":")[0]?.trim() ?? "";
    if (hostOnly.length > 0) return hostOnly;
  }
  return fallbackId.trim();
}

export function parsePairPeerResponse(
  input: unknown,
  httpOk: boolean,
  status?: number,
): PairPeerOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected peer pairing response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to pair peer node",
    };
  }
  if (!isRecord(input.node)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Peer pairing response missing node record",
    };
  }
  const node = parseNode(input.node);
  if (!node.id) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Peer pairing response contained empty node id",
    };
  }
  return {
    ok: true,
    node,
    paired: readBoolean(input, "paired", true),
  };
}

function parseNodePingResultItem(raw: Record<string, unknown>): NodePingResult | null {
  const nodeId = readString(raw, "nodeId").trim();
  if (!nodeId) return null;
  const error = readString(raw, "error").trim();
  return {
    nodeId,
    reachable: readBoolean(raw, "reachable"),
    latencyMs: Math.max(0, Math.round(readNumber(raw, "latencyMs"))),
    detectedClis: readStringArray(raw, "detectedClis"),
    ...(error ? { error } : {}),
    checkedAt: readNumber(raw, "checkedAt"),
  };
}

export function parseNodePingResponse(
  input: unknown,
  httpOk: boolean,
  status?: number,
): NodePingOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected node ping response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to ping mesh nodes",
    };
  }
  const results: NodePingResult[] = [];
  if (Array.isArray(input.results)) {
    for (const item of input.results) {
      if (!isRecord(item)) continue;
      const parsed = parseNodePingResultItem(item);
      if (parsed) results.push(parsed);
    }
  }
  return { ok: true, results };
}

export function parseNodeBootstrapScript(
  input: unknown,
  httpOk: boolean,
  status?: number,
): NodeBootstrapScriptOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected bootstrap script response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to load setup script",
    };
  }
  const host = readString(input, "host").trim();
  const installCommand = readString(input, "installCommand").trim();
  const serviceFileName = readString(input, "serviceFileName").trim();
  const serviceContent = readString(input, "serviceContent");
  if (!host || !installCommand || !serviceFileName || !serviceContent.trim()) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Setup script response missing command or service definition",
    };
  }
  return {
    ok: true,
    script: {
      host,
      kind: parseNodeBootstrapKind(input.kind),
      installCommand,
      serviceFileName,
      serviceContent,
      notes: readStringArray(input, "notes"),
    },
  };
}

export type PreviewUrlValidation =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: string };

export function normalizePreviewUrl(raw: string): PreviewUrlValidation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter an http:// or https:// URL to preview" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid URL — include http:// or https://" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Blocked protocol "${parsed.protocol}" — only http:// and https:// URLs are allowed`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Preview URL must include a hostname" };
  }
  return { ok: true, url: parsed.toString() };
}

export function isHttpPreviewUrl(raw: string): boolean {
  return normalizePreviewUrl(raw).ok;
}

export function isVncSchemeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "vnc:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export type NodeScreenUrlValidation =
  | { readonly ok: true; readonly url: string | null }
  | { readonly ok: false; readonly error: string };

export function validateNodeScreenUrl(raw: string): NodeScreenUrlValidation {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, url: null };
  if (trimmed.length > 2048 || /\s/.test(trimmed)) {
    return { ok: false, error: "Screen URL must not contain whitespace" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid screen URL — use vnc://, http://, or https://" };
  }
  if (parsed.protocol !== "vnc:" && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: `Unsupported protocol "${parsed.protocol}" — use vnc://, http://, or https://`,
    };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Screen URL must include a hostname" };
  }
  if (isBlockedScreenHostname(parsed.hostname)) {
    return {
      ok: false,
      error: `Refusing insecure wildcard host "${parsed.hostname}" — use a Tailscale IP, MagicDNS hostname, or 127.0.0.1`,
    };
  }
  if (parsed.password.length > 0 || (parsed.protocol !== "vnc:" && parsed.username.length > 0)) {
    return { ok: false, error: "Screen URL must not contain embedded credentials" };
  }
  return { ok: true, url: parsed.toString() };
}

export function isLoopbackOrigin(origin: string): boolean {
  const trimmed = origin.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "0.0.0.0";
  } catch {
    return true;
  }
}

function isSafePreviewProxyPath(proxyPath: string): boolean {
  return /^\/preview\/\d{4,5}\/(?:[^\s?#]*)$/.test(proxyPath);
}

export function resolvePreviewIframeUrl(
  entry: PreviewUrlEntry,
  clientOrigin: string,
  previewToken?: string | null,
): { readonly iframeUrl: string; readonly proxied: boolean } {
  const normalized = normalizePreviewUrl(entry.url);
  const directUrl = normalized.ok ? normalized.url : entry.url;
  if (
    entry.isLoopback &&
    entry.proxyPath &&
    isSafePreviewProxyPath(entry.proxyPath) &&
    !isLoopbackOrigin(clientOrigin)
  ) {
    const base = clientOrigin.replace(/\/+$/g, "");
    const tokenSuffix = previewToken?.trim()
      ? `?pt=${encodeURIComponent(previewToken.trim())}`
      : "";
    return {
      iframeUrl: `${base}${entry.proxyPath}${tokenSuffix}`,
      proxied: true,
    };
  }
  return { iframeUrl: directUrl, proxied: false };
}

export function parseVaultStatus(input: unknown): VaultStatusResponse | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  return {
    available: readBoolean(input, "available"),
    daemonListening: readBoolean(input, "daemonListening"),
    dbPresent: readBoolean(input, "dbPresent"),
    itemCount: Math.max(0, Math.round(readNumber(input, "itemCount"))),
    threadCount: Math.max(0, Math.round(readNumber(input, "threadCount"))),
    secretCount: Math.max(0, Math.round(readNumber(input, "secretCount"))),
    peopleCount: Math.max(0, Math.round(readNumber(input, "peopleCount"))),
  };
}

function parseVaultItemRecord(raw: Record<string, unknown>): VaultItemRecord | null {
  const id = readString(raw, "id").trim();
  if (!id) return null;
  const kindLabel = readString(raw, "kindLabel").trim();
  const threadId = readString(raw, "threadId").trim();
  const createdAt = readNullableNumber(raw, "createdAt");
  return {
    id,
    title: readString(raw, "title", id),
    snippet: readString(raw, "snippet"),
    kind: readString(raw, "kind", "note"),
    ...(kindLabel ? { kindLabel } : {}),
    space: readString(raw, "space"),
    sourceId: readString(raw, "sourceId"),
    logicalPath: readString(raw, "logicalPath"),
    ...(threadId ? { threadId } : {}),
    ...(createdAt !== null && createdAt > 0 ? { createdAt } : {}),
  };
}

export function parseVaultItemDetail(
  input: unknown,
  httpOk: boolean,
  status?: number,
): VaultItemDetailOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected Vault item response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Vault item unavailable",
    };
  }
  const itemObj = isRecord(input.item) ? input.item : input;
  const base = parseVaultItemRecord(itemObj);
  if (!base) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Vault item response missing item metadata",
    };
  }
  return {
    ok: true,
    item: {
      ...base,
      body: readString(itemObj, "body", base.snippet),
    },
  };
}

function parseVaultSecretRecord(raw: Record<string, unknown>): VaultSecretRecord | null {
  const credId = readString(raw, "credId").trim();
  const label = readString(raw, "label").trim();
  if (!credId || !label) return null;
  const fallbackTag = `[Nubstack Secret: ${label} (cred_id: ${credId}) — resolve via nubstack MCP secret_handle; never print raw secret]`;
  return {
    credId,
    label,
    pointerTag: readString(raw, "pointerTag", fallbackTag),
  };
}

export function parseVaultSearch(input: unknown): VaultSearchResponse | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  const items: VaultItemRecord[] = [];
  if (Array.isArray(input.items)) {
    for (const item of input.items) {
      if (!isRecord(item)) continue;
      const parsed = parseVaultItemRecord(item);
      if (parsed) items.push(parsed);
    }
  }
  const secrets: VaultSecretRecord[] = [];
  if (Array.isArray(input.secrets)) {
    for (const secret of input.secrets) {
      if (!isRecord(secret)) continue;
      const parsed = parseVaultSecretRecord(secret);
      if (parsed) secrets.push(parsed);
    }
  }
  return {
    available: readBoolean(input, "available"),
    items,
    secrets,
  };
}

export function parseNodeScreenUpdate(
  input: unknown,
  httpOk: boolean,
  status?: number,
): NodeScreenUpdateOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected node screen response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to update node screen URL",
    };
  }
  const nodeId = readString(input, "nodeId").trim();
  if (!nodeId) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Node screen response missing nodeId",
    };
  }
  const rawUrl = readNullableString(input, "vncUrl");
  return {
    ok: true,
    nodeId,
    vncUrl: rawUrl && rawUrl.trim().length > 0 ? rawUrl.trim() : null,
  };
}

function parsePreviewUrlEntry(raw: Record<string, unknown>): PreviewUrlEntry | null {
  const url = readString(raw, "url").trim();
  const normalized = normalizePreviewUrl(url);
  if (!normalized.ok) return null;
  const label = readString(raw, "label").trim() || new URL(normalized.url).host;
  const proxyPath = readString(raw, "proxyPath").trim();
  return {
    url: normalized.url,
    label,
    isLoopback: readBoolean(raw, "isLoopback"),
    ...(proxyPath && isSafePreviewProxyPath(proxyPath) ? { proxyPath } : {}),
  };
}

export function parsePreviewUrls(input: unknown): PreviewUrlsResponse | null {
  if (!isRecord(input) || readBoolean(input, "offline") || input.ok === false) return null;
  const urls: PreviewUrlEntry[] = [];
  const seen = new Set<string>();
  if (Array.isArray(input.urls)) {
    for (const item of input.urls) {
      if (!isRecord(item)) continue;
      const parsed = parsePreviewUrlEntry(item);
      if (parsed && !seen.has(parsed.url)) {
        seen.add(parsed.url);
        urls.push(parsed);
      }
    }
  }
  return {
    sessionId: readString(input, "sessionId"),
    urls,
  };
}

export function parsePreviewSession(
  input: unknown,
  httpOk: boolean,
  status?: number,
): PreviewSessionOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected preview session response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Failed to create preview session",
    };
  }
  const token = readString(input, "token").trim();
  if (!token) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Preview session response missing token",
    };
  }
  return {
    ok: true,
    session: {
      token,
      expiresAt: readNumber(input, "expiresAt"),
    },
  };
}

export function parseAntigravityConversation(
  input: unknown,
  httpOk: boolean,
  status?: number,
): AntigravityConversationOutcome {
  if (!isRecord(input)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Unexpected Antigravity response",
    };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) {
    return {
      ok: false,
      ...(action.offline ? { offline: true } : {}),
      ...(action.status !== undefined ? { status: action.status } : {}),
      ...(action.code ? { code: action.code } : {}),
      error: action.error ?? "Antigravity request failed",
    };
  }
  if (!isRecord(input.conversation)) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Antigravity response missing conversation metadata",
    };
  }
  const id = readString(input.conversation, "id").trim();
  if (!id) {
    return {
      ok: false,
      ...(status !== undefined ? { status } : {}),
      error: "Antigravity response contained empty conversation id",
    };
  }
  return {
    ok: true,
    conversation: {
      id,
      title: readString(input.conversation, "title", id),
      runState: readString(input.conversation, "runState", "idle"),
    },
  };
}

export function formatVaultContextPromptLines(chips: readonly PendingVaultChip[]): string {
  return chips
    .map((chip) => {
      if (chip.kind === "secret") {
        return chip.pointerTag;
      }
      const compactSnippet = chip.snippet.replace(/\s+/g, " ").trim().slice(0, 280);
      const scope = chip.space ? ` (${chip.space})` : "";
      return compactSnippet
        ? `[Vault: ${chip.title}${scope}] ${compactSnippet}`
        : `[Vault: ${chip.title}${scope}]`;
    })
    .join("\n");
}

export interface VaultMentionTrigger {
  readonly query: string;
  readonly tokenStart: number;
  readonly tokenEnd: number;
}

export function extractVaultMentionTrigger(text: string): VaultMentionTrigger | null {
  const match = /(?:^|\s)(@(?:vault|nubstack))(?:(?::|\s+)([^\n]*))?$/i.exec(text);
  if (!match || !match[1]) return null;
  const atIndex = text.lastIndexOf(match[1]);
  if (atIndex < 0) return null;
  const query = (match[2] ?? "").trim();
  return {
    query,
    tokenStart: atIndex,
    tokenEnd: text.length,
  };
}

export function stripVaultMentionTrigger(text: string, trigger: VaultMentionTrigger): string {
  const before = text.slice(0, trigger.tokenStart).replace(/\s+$/g, "");
  const after = text.slice(trigger.tokenEnd).trimStart();
  if (before && after) return `${before} ${after}`;
  return before || after;
}

function buildOutcomeFailure(
  action: ActionResult,
  fallback: string,
): {
  readonly ok: false;
  readonly error: string;
  readonly code?: string;
  readonly status?: number;
  readonly offline?: boolean;
} {
  return {
    ok: false,
    ...(action.offline ? { offline: true } : {}),
    ...(action.status !== undefined ? { status: action.status } : {}),
    ...(action.code ? { code: action.code } : {}),
    error: action.error ?? fallback,
  };
}

export function parseSessionInterruptOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionInterruptOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected interrupt response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to interrupt session");
  return {
    ok: true,
    sessionId: readString(input, "sessionId"),
    interrupted: readBoolean(input, "interrupted", true),
  };
}

export function parseSessionApprovalResolveOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionApprovalResolveOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected approval response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to resolve approval");
  return {
    ok: true,
    sessionId: readString(input, "sessionId"),
    requestId: readString(input, "requestId"),
    resolved: readBoolean(input, "resolved", true),
  };
}

export function parseSessionSettingsUpdateOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionSettingsUpdateOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected settings response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to update session settings");
  if (!isRecord(input.session)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Settings response missing session" };
  }
  return { ok: true, session: parseSession(input.session) };
}

export function parseSessionSwitchProviderOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionSwitchProviderOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected provider switch response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to switch session provider");
  if (!isRecord(input.session)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Provider switch response missing session" };
  }
  const parsedItem = parseStructuredItem(input.handoffItem);
  const handoffItem = parsedItem?.type === "handoff" ? parsedItem : undefined;
  const rawHandoff = isRecord(input.handoff) ? input.handoff : null;
  const handoff: SessionSwitchProviderHandoffMeta | undefined = rawHandoff
    ? {
        summaryMarkdown: readString(rawHandoff, "summaryMarkdown"),
        includedTurns: Array.isArray(rawHandoff.includedTurns)
          ? rawHandoff.includedTurns.filter((n): n is number => typeof n === "number" && Number.isFinite(n))
          : [],
        truncated: readBoolean(rawHandoff, "truncated"),
        byteLength: readNumber(rawHandoff, "byteLength"),
        omittedItemCount: readNumber(rawHandoff, "omittedItemCount"),
      }
    : undefined;
  return {
    ok: true,
    session: parseSession(input.session),
    ...(handoffItem ? { handoffItem } : {}),
    ...(handoff ? { handoff } : {}),
  };
}

export function parseSessionImplementPlanOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionImplementPlanOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected implement plan response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to implement proposed plan");
  if (!isRecord(input.session)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Implement plan response missing session" };
  }
  const target = input.target === "new_session" ? "new_session" : "same_session";
  const parsedItem = parseStructuredItem(input.planItem);
  const planItem = parsedItem?.type === "proposed_plan" ? parsedItem : undefined;
  return {
    ok: true,
    target,
    session: parseSession(input.session),
    ...(planItem ? { planItem } : {}),
  };
}

export function parseGitGenerateMessageOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionGitGenerateMessageOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected message generator response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to generate git message");
  return {
    ok: true,
    data: {
      sessionId: readString(input, "sessionId"),
      kind: input.kind === "pr" ? "pr" : "commit",
      title: readString(input, "title"),
      body: readString(input, "body"),
      message: readString(input, "message"),
    },
  };
}

export function parseGitShipOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): SessionGitShipOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected git ship response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Git ship action failed");
  const result = parseGitShipActionResult(input.result);
  if (!result) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Git ship response missing result" };
  }
  return {
    ok: true,
    sessionId: readString(input, "sessionId"),
    result,
  };
}

export function parseRunProjectScriptOutcome(
  input: unknown,
  httpOk: boolean,
  status?: number,
): RunProjectScriptOutcome {
  if (!isRecord(input)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Unexpected script run response" };
  }
  const action = parseActionResult(input, httpOk, status);
  if (!action.ok) return buildOutcomeFailure(action, "Failed to run project script");
  if (!isRecord(input.session)) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Script run response missing session" };
  }
  const script = parseProjectScript(input.script);
  if (!script) {
    return { ok: false, ...(status !== undefined ? { status } : {}), error: "Script run response missing script" };
  }
  const previewUrl = readNullableString(input, "previewUrl");
  return {
    ok: true,
    projectId: readString(input, "projectId"),
    session: parseSession(input.session),
    script,
    previewUrl,
  };
}
