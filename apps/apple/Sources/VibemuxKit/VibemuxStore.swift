import Foundation
import Observation
import SwiftUI
#if os(iOS)
import UIKit
#endif

// MARK: - Navigation & Feedback Types

public enum DaemonConnectionState: Equatable, Sendable {
    case connecting
    case connected
    case reconnecting(String)
    case offline(String)

    public var isOnline: Bool {
        if case .connected = self { return true }
        return false
    }
}

public enum VibemuxSheet: Identifiable, Hashable, Sendable {
    case quotas
    case accountReauth(accountId: String)
    case worktrees
    case mesh
    case pair
    case settings
    case newProject
    case spawnSubAgent(projectId: String?)
    case newAntigravityChat
    case windowGlass
    case agentPeek(sessionId: String)
    case rexSessions
    case sessionResume(sessionId: String)

    public var id: String {
        switch self {
        case .quotas: "quotas"
        case .accountReauth(let accountId): "accountReauth-\(accountId)"
        case .worktrees: "worktrees"
        case .mesh: "mesh"
        case .pair: "pair"
        case .settings: "settings"
        case .newProject: "newProject"
        case .spawnSubAgent(let pid): "spawnSubAgent-\(pid ?? "default")"
        case .newAntigravityChat: "newAntigravityChat"
        case .windowGlass: "windowGlass"
        case .agentPeek(let sid): "agentPeek-\(sid)"
        case .rexSessions: "rexSessions"
        case .sessionResume(let sid): "sessionResume-\(sid)"
        }
    }
}

public struct VibemuxBanner: Identifiable, Equatable, Sendable {
    public enum Kind: Sendable, Equatable {
        case info
        case success
        case warning
        case error
    }

    public let id = UUID()
    public let kind: Kind
    public let message: String

    public init(kind: Kind, message: String) {
        self.kind = kind
        self.message = message
    }
}

public struct ActivePendingBootstrapEnrollment: Sendable, Equatable {
    public let baseURL: String
    public let enrollmentId: String
    public let approvalCode: String
    public let claimSecret: String
    public let deviceId: String
    public let devicePublicKey: String
    public let deviceKeyFingerprint: String
    public let hostName: String?
    public let expiresAt: Double
    public let transportSecurity: String?
    public let tlsFingerprintSha256: String?

    public init(
        baseURL: String,
        enrollmentId: String,
        approvalCode: String,
        claimSecret: String,
        deviceId: String,
        devicePublicKey: String,
        deviceKeyFingerprint: String,
        hostName: String?,
        expiresAt: Double,
        transportSecurity: String?,
        tlsFingerprintSha256: String? = nil
    ) {
        self.baseURL = baseURL
        self.enrollmentId = enrollmentId
        self.approvalCode = approvalCode
        self.claimSecret = claimSecret
        self.deviceId = deviceId
        self.devicePublicKey = devicePublicKey
        self.deviceKeyFingerprint = deviceKeyFingerprint
        self.hostName = hostName
        self.expiresAt = expiresAt
        self.transportSecurity = transportSecurity
        self.tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
    }
}

// MARK: - Observable Main-Actor Store

@MainActor
@Observable
public final class VibemuxStore {
    public static weak var sharedActive: VibemuxStore?

    public let client: DaemonClient
    public let voice: VoiceModeController
    public let bonjour: BonjourDiscovery
    public let cloudBootstrapStore: CloudBootstrapStore

    // Wave G: Stable Per-App-Launch Client Identity (mac-<uuid8> / ios-<uuid8>)
    public let clientId: String
    public let clientKind: ControlClientKind
    public let clientLabel: String

    // Connection & Snapshot
    public var config: DaemonConnectionConfig
    public var connectionState: DaemonConnectionState = .connecting
    public var snapshot: ControlPlaneSnapshot?
    public var lastSyncedAt: Date?

    // Selection, Multi-Pane Splits & UI Chrome
    public var selectedSessionId: String?
    public var splitState = WorkspaceSplitState()
    public var selectedDiscoveredChat: DiscoveredChatSummary?
    public var selectedDiscoveredChatDetail: DiscoveredChatDetail?
    public var isLoadingDiscoveredChatDetail = false
    public var discoveredChatError: String?
    public var isResumingDiscoveredChat = false
    public var terminalMode: TerminalRenderMode = .clean {
        didSet {
            if splitState.activePane.terminalMode != terminalMode {
                splitState.setTerminalMode(terminalMode)
            }
        }
    }
    public var showArchivedSessions = false
    public var showDiffInspector = false
    public var showCommandPalette = false
    public var activeSheet: VibemuxSheet?
    public var banner: VibemuxBanner?
    public var appAppearance: AppAppearance = .dark {
        didSet {
            appAppearance.save(to: appearanceDefaults)
        }
    }
    @ObservationIgnored private let appearanceDefaults: UserDefaults

    // Safety Posture & User Config / init.lua
    public var safetyPosture: SafetyPosture = .supervised
    public var isUpdatingPosture = false
    public var daemonConfig: DaemonConfigResponse?
    public var isLoadingDaemonConfig = false
    public var isSavingDaemonConfig = false

    // Wave C: Pinned Vibe Coordinator & Live Local Chat Tailing
    public var coordinatorStatus: CoordinatorStatusResponse?
    public var isUpdatingCoordinatorBrain = false
    public var isHandingOffDiscoveredChat = false
    public var chatsUpdateVersion: Int = 0

    // Wave D: Terminal Engine, Multi-Mac Fleet Ping/Pairing/Bootstrap & In-Chat Find (⌘F)
    public var terminalEnginePreference: TerminalEnginePreference = .auto
    public var showInChatFind = false
    public var inChatFindFocusTrigger: Int = 0
    public var nodePingResults: [String: NodePingResult] = [:]

    // Wave 2B: Live Agent Statuses, Inline Approvals, Diff Files & Voice Engine Config/History
    public var agentStatuses: [AgentStatusSnapshot] = []
    public var agentPendingApprovals: [PendingApprovalItem] = []
    public var voiceConfig: VoiceConfigSnapshot = .default
    public var voiceHistory: [VoiceHistoryEntry] = []
    public var diffReviewFiles: [DiffReviewFile] = []
    public var diffReviewBranch: String = ""
    public var isLoadingDiffFiles = false
    public var busyDiffFilePath: String?
    public var busyApprovalId: String?
    public var isPingingNodes = false
    public var isPairingPeerNode = false
    public var isLoadingBootstrapScript = false
    public var activeBootstrapScript: NodeBootstrapScriptResponse?

    // Wave E: Live Web Preview & Tailscale Proxy, VNC Screen Bridge, Antigravity Control & @vault Nubstack Picker
    public var showWebPreview = false
    public var webPreviewURL = ""
    public var webPreviewTitle: String?
    public var webPreviewLoadNonce: Int = 0
    public var previewUrlsBySession: [String: [PreviewUrlEntry]] = [:]
    public var isLoadingPreviewUrls = false
    public var isCapturingPreviewScreenshot = false
    public var isUpdatingNodeScreen = false
    public var vaultStatus: VaultStatusResponse?
    public var isLoadingVaultStatus = false
    public var pendingVaultAttachmentsBySession: [String: [PendingVaultAttachment]] = [:]
    public var isCreatingAntigravityChat = false
    public var antigravityCreateError: String?
    public var antigravityPinnedIds: Set<String> = []
    public var antigravityStarredIds: Set<String> = []
    private var cachedPreviewToken: String?
    private var cachedPreviewTokenExpiresAt: Double = 0

    // Wave G: Same-ID Antigravity Continuation, Multi-Client PTY Control Lease & Local Smithers Automations
    public var antigravityEligibilityById: [String: AntigravityContinuationEligibility] = [:]
    public var isCheckingAntigravityEligibility = false
    public var isContinuingAntigravityChat = false

    public var sessionControls: [String: SessionControlState] = [:]
    public var activeControlEpochs: [String: Int] = [:]
    public var isUpdatingControlSessionIds: Set<String> = []
    public var lastMeasuredHostDimensions: [String: (cols: Int, rows: Int)] = [:]
    public var controlHeartbeatIntervalNanoseconds: UInt64 = 5_000_000_000

    public var showAutomations = false
    public var selectedAutomationsProjectId: String?
    public var automationsByProject: [String: AutomationsResponse] = [:]
    public var isLoadingAutomations = false
    public var automationsError: String?
    public var isMutatingAutomationId: String?
    public var isRegisteringAutomation = false
    public var automationRunNowTracker = AutomationRunNowTracker()

    // Isolated Per-Account Auth Profiles & Official Multi-Method Re-Auth
    public var accountAuthProfiles: [String: AccountAuthProfileStatus] = [:]
    public var isLoadingAccountAuthProfiles = false
    public var activeReauthAccountIds: Set<String> = []
    public var accountAuthError: String?

    // OSC 7577 Program Resume Protocol & Rex Sessions Bridge
    public var sessionResumeBySession: [String: SessionResumeStatusResponse] = [:]
    public var isLoadingResumeStatusSessionIds: Set<String> = []
    public var isExecutingResumeSessionIds: Set<String> = []
    public var resumeTrustPolicy: ResumeTrustPolicy?
    public var isLoadingResumeTrustPolicy = false
    public var isSavingResumeTrustPolicy = false

    public var rexStatus: RexBridgeStatusResponse?
    public var rexSessions: [RexSessionSummary] = []
    public var inspectedRexSession: RexSessionSummary?
    public var rexCapturedOutputByBlockId: [String: String] = [:]
    public var isLoadingRex = false
    public var isCapturingRexBlockId: String?
    public var isSendingRexBlockId: String?
    public var rexError: String?

    // VibeStack v0.4.3 Parity: Prompt Cache, Dev Servers, Always-Resume, Keep-Awake & Undo-Close
    public var keepAwakeStatus: KeepAwakeStatus?
    public var isUpdatingKeepAwake = false
    public var undoCloseEntries: [UndoCloseEntry] = []
    public var isRestoringUndoCloseSessionId: String?
    public var devServersBySession: [String: [DevServerEntry]] = [:]
    public var isTogglingAlwaysResumeSessionIds: Set<String> = []

    public var terminalEngineCapabilities: TerminalEngineCapabilities {
        TerminalEngineCapabilities(preference: terminalEnginePreference)
    }

    // Composer Attachments, Session Attachment Catalog & Inline Diff Review Comments
    public var pendingAttachmentsBySession: [String: [AttachmentRecord]] = [:]
    public var sessionAttachmentsBySession: [String: [AttachmentRecord]] = [:]
    public var attachmentDataCache: [String: Data] = [:]
    public var isUploadingAttachment = false
    public var diffCommentsBySession: [String: [DiffReviewComment]] = [:]

    /// Display name for the paired Mac daemon host (never hardcodes "This Mac" on iPhone).
    public var pairedHostDisplayName: String {
        if let localNode = nodes.first(where: { $0.id == "local" }),
           !localNode.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        {
            return localNode.name
        }
        #if os(macOS)
        return "This Mac"
        #else
        return "Paired Mac"
        #endif
    }

    // Discovered Local Chats & SSH Hosts
    public var discoveredChats: [DiscoveredChatSummary] = []
    public var discoveredChatCounts = DiscoveredChatsCounts()
    public var isLoadingDiscoveredChats = false
    public var sshHosts: [SshHostRecord] = []
    public var isLoadingSshHosts = false

    // Live Terminal Stream State
    public var sessionBuffers: [String: String] = [:]
    public var sessionBufferEpochs: [String: Int] = [:]
    public var liveOscStates: [String: Osc7501State] = [:]
    public var liveOscMessages: [String: String] = [:]
    public var liveStatuses: [String: SessionDisplayStatus] = [:]

    // Diff & Checkpoints Inspector State
    public var checkpoints: [SessionCheckpointRecord] = []
    public var currentDiff: SessionDiffResult?
    public var activeDiffScope: GitDiffScope = .unstaged
    public var diffFromTurn: Int?
    public var diffToTurn: Int?
    public var isLoadingDiff = false
    public var diffError: String?

    // T3-Grade Structured Turns, Git Ship & Per-Project Quick Scripts State
    public var turnsBySessionId: [String: [StructuredTurn]] = [:]
    public var itemsBySessionId: [String: [StructuredItem]] = [:]
    public var loadingTurnsSessionIds: Set<String> = []
    public var gitShipStatusBySessionId: [String: GitShipStatus] = [:]
    public var gitShipProgressBySessionId: [String: String] = [:]
    public var gitShipPhasesBySessionId: [String: [GitActionProgressStreamEvent]] = [:]
    public var isLoadingGitShipStatus = false
    public var isRunningGitShip = false
    public var projectScriptsByProjectId: [String: [ProjectScript]] = [:]
    public var isRunningProjectScriptId: String?
    public var composerFocusTrigger: Int = 0
    public var structuredDeltaFlushIntervalNanoseconds: UInt64 = 24_000_000

    private struct PendingStructuredDeltaKey: Hashable {
        let sessionId: String
        let turnId: String
        let itemId: String
        let field: StructuredDeltaField
    }

    @ObservationIgnored private var pendingStructuredDeltas: [PendingStructuredDeltaKey: (delta: String, ts: Double)] = [:]
    @ObservationIgnored private var pendingStructuredDeltaOrder: [PendingStructuredDeltaKey] = []
    @ObservationIgnored private var structuredDeltaFlushTask: Task<Void, Never>?

    // Pairing State
    public var activePairing: PairingCreateResult?
    public var isLoadingPairing = false
    public var pairingStatusMessage: String?
    public var prefilledPairBaseURL: String?
    public var prefilledPairMacName: String?

    // Pillar A: Opt-In Same-Owner iCloud Keychain Bootstrap & Revocable Device Grants
    public var cloudPairingCapability: CloudPairingCapability
    public var cloudBootstrapOptIn: Bool
    public var bootstrapStatus: BootstrapStatusResponse?
    public var syncedBootstrapRecord: CloudBootstrapRecord?
    public var deviceGrants: [DeviceGrantPublicRecord] = []
    public var pendingEnrollments: [PendingEnrollmentRecord] = []
    public var activePendingBootstrapEnrollment: ActivePendingBootstrapEnrollment?
    public var isLoadingBootstrap = false
    public var isMutatingBootstrap = false
    public var isRedeemingCloudBootstrap = false
    public var isLoadingDeviceGrants = false
    public var isLoadingPendingEnrollments = false
    public var decidingEnrollmentId: String?
    public var revokingGrantId: String?
    public var cloudBootstrapError: String?
    private var enrollmentClaimPollTask: Task<Void, Never>?

    // Internal Tasks
    private var eventsTask: Task<Void, Never>?
    private var sessionStreamTasks: [String: Task<Void, Never>] = [:]
    private var sessionStreamRoles: [String: SessionControlRole] = [:]
    private var controlHeartbeatTasks: [String: Task<Void, Never>] = [:]
    private var resizeDebounceTasks: [String: Task<Void, Never>] = [:]
    private var rawInputTasks: [String: Task<Void, Never>] = [:]
    private var refreshDebounceTask: Task<Void, Never>?
    private var chatsRefreshDebounceTask: Task<Void, Never>?
    private var bannerDismissTask: Task<Void, Never>?
    private var discoveredChatDetailTask: Task<Void, Never>?
    private var inFlightPairingRedemptions: [String: Task<Result<PairingRedeemResult, Error>, Never>] = [:]
    private var isStarted = false

    private static let maxBufferChars = 220_000

    public static var defaultClientKind: ControlClientKind {
        #if os(iOS)
        return .ios
        #else
        return .mac
        #endif
    }

    public static var defaultClientLabel: String {
        #if os(iOS)
        return UIDevice.current.model
        #else
        return "Mac"
        #endif
    }

    public static func makeClientId(for kind: ControlClientKind) -> String {
        let prefix: String = switch kind {
        case .mac: "mac"
        case .ios: "ios"
        case .web: "web"
        case .cli: "cli"
        }
        let shortId = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8)).lowercased()
        return "\(prefix)-\(shortId)"
    }

    public init(
        config: DaemonConnectionConfig = .loadDefault(),
        client: DaemonClient? = nil,
        defaults: UserDefaults = .standard,
        clientKind: ControlClientKind = VibemuxStore.defaultClientKind,
        clientId: String? = nil,
        clientLabel: String? = nil,
        cloudBootstrapStore: CloudBootstrapStore? = nil
    ) {
        self.config = config
        self.client = client ?? DaemonClient(config: config)
        self.appearanceDefaults = defaults
        self.appAppearance = AppAppearance.load(from: defaults)
        self.clientKind = clientKind
        self.clientId = clientId ?? Self.makeClientId(for: clientKind)
        self.clientLabel = clientLabel ?? Self.defaultClientLabel
        let resolvedBootstrapStore = cloudBootstrapStore ?? CloudBootstrapStore(defaults: defaults)
        self.cloudBootstrapStore = resolvedBootstrapStore
        self.cloudPairingCapability = resolvedBootstrapStore.capability()
        self.cloudBootstrapOptIn = resolvedBootstrapStore.isOptedIn
        self.syncedBootstrapRecord = try? resolvedBootstrapStore.readSyncedBootstrapRecord()
        self.voice = VoiceModeController()
        self.bonjour = BonjourDiscovery()
        self.voice.store = self
    }

    public var isUnpairedMobileClient: Bool {
        #if os(iOS)
        return config.bearerToken.isEmpty
            && DaemonConnectionConfig.isLoopbackURL(config.baseURL)
            && snapshot == nil
        #else
        return false
        #endif
    }

    public func openPairSheet(prefilledBaseURL: String? = nil, macName: String? = nil) {
        prefilledPairBaseURL = prefilledBaseURL
        prefilledPairMacName = macName
        activeSheet = .pair
    }

    public func toggleVoiceMode() {
        voice.toggleLiveVoice()
    }

    public func toggleDictate() {
        voice.toggleDictate()
    }

    public func cycleTerminalMode() {
        let modes = TerminalRenderMode.allCases
        guard let idx = modes.firstIndex(of: terminalMode) else {
            terminalMode = .clean
            return
        }
        terminalMode = modes[(idx + 1) % modes.count]
    }

    public func openInChatFind() {
        withAnimation(VibemuxMotion.panelSpring) {
            showInChatFind = true
        }
        inChatFindFocusTrigger &+= 1
    }

    public func toggleInChatFind() {
        if showInChatFind {
            closeInChatFind()
        } else {
            openInChatFind()
        }
    }

    public func closeInChatFind() {
        withAnimation(VibemuxMotion.panelSpring) {
            showInChatFind = false
        }
    }

    // MARK: - Lifecycle

    public func start() {
        guard !isStarted else { return }
        isStarted = true
        Self.sharedActive = self
        VibemuxNotificationManager.shared.configureAndRequestAuthorizationIfNeeded()

        #if os(iOS)
        if isUnpairedMobileClient {
            bonjour.start()
            return
        }
        #endif

        Task {
            await refreshSnapshot(initial: true)
            startEventsLoop()
        }
    }

    public func stop() {
        isStarted = false
        if Self.sharedActive === self {
            Self.sharedActive = nil
        }
        releaseAllControlledSessions()
        voice.close()
        bonjour.stop()
        eventsTask?.cancel()
        eventsTask = nil
        detachAllSessionStreams()
        for task in controlHeartbeatTasks.values { task.cancel() }
        controlHeartbeatTasks.removeAll()
        for task in resizeDebounceTasks.values { task.cancel() }
        resizeDebounceTasks.removeAll()
        for task in rawInputTasks.values { task.cancel() }
        rawInputTasks.removeAll()
        refreshDebounceTask?.cancel()
        refreshDebounceTask = nil
        chatsRefreshDebounceTask?.cancel()
        chatsRefreshDebounceTask = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil
        structuredDeltaFlushTask?.cancel()
        structuredDeltaFlushTask = nil
        pendingStructuredDeltas.removeAll()
        pendingStructuredDeltaOrder.removeAll()
    }

    public func retryConnection() {
        #if os(iOS)
        if isUnpairedMobileClient {
            bonjour.start()
            return
        }
        #endif
        connectionState = .connecting
        eventsTask?.cancel()
        detachAllSessionStreams()
        Task {
            await refreshSnapshot(initial: true)
            startEventsLoop()
        }
    }

    public func applyConnection(
        baseURL: String,
        bearerToken: String,
        tlsFingerprintSha256: String? = nil,
        persist: Bool = true
    ) async -> Bool {
        let newConfig = DaemonConnectionConfig(
            baseURL: baseURL,
            bearerToken: bearerToken,
            tlsFingerprintSha256: tlsFingerprintSha256
        )
        self.config = newConfig
        await client.updateConfig(newConfig, persist: persist)
        sessionBuffers.removeAll()
        sessionBufferEpochs.removeAll()
        liveOscStates.removeAll()
        liveOscMessages.removeAll()
        liveStatuses.removeAll()
        pendingAttachmentsBySession.removeAll()
        pendingVaultAttachmentsBySession.removeAll()
        diffCommentsBySession.removeAll()
        previewUrlsBySession.removeAll()
        cachedPreviewToken = nil
        cachedPreviewTokenExpiresAt = 0
        vaultStatus = nil
        antigravityCreateError = nil
        daemonConfig = nil
        coordinatorStatus = nil
        discoveredChats = []
        discoveredChatCounts = DiscoveredChatsCounts()
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        sshHosts = []
        nodePingResults.removeAll()
        activeBootstrapScript = nil
        currentDiff = nil
        checkpoints = []
        activePairing = nil
        antigravityEligibilityById.removeAll()
        sessionControls.removeAll()
        activeControlEpochs.removeAll()
        isUpdatingControlSessionIds.removeAll()
        for task in controlHeartbeatTasks.values { task.cancel() }
        controlHeartbeatTasks.removeAll()
        showAutomations = false
        selectedAutomationsProjectId = nil
        automationsByProject.removeAll()
        automationsError = nil

        eventsTask?.cancel()
        detachAllSessionStreams()
        connectionState = .connecting

        let ok = await refreshSnapshot(initial: true)
        if ok {
            bonjour.stop()
        }
        startEventsLoop()
        return ok
    }

    // MARK: - Derived View Properties

    public var projects: [ProjectRecord] {
        snapshot?.projects ?? []
    }

    public var sessions: [SessionRecord] {
        snapshot?.sessions ?? []
    }

    public var accounts: [AccountRecord] {
        snapshot?.accounts ?? []
    }

    public var worktrees: [WorktreeRecord] {
        snapshot?.worktrees ?? []
    }

    public var nodes: [NodeRecord] {
        snapshot?.nodes ?? []
    }

    public var tasks: [BridgeTaskRecord] {
        snapshot?.tasks ?? []
    }

    public var mcpAttachments: [McpAttachmentRecord] {
        snapshot?.mcpAttachments ?? []
    }

    public var selectedSession: SessionRecord? {
        guard let id = selectedSessionId else { return nil }
        return sessions.first(where: { $0.id == id })
            ?? (id == SessionRecord.coordinatorSessionId ? coordinatorStatus?.session : nil)
    }

    public var selectedProject: ProjectRecord? {
        guard let session = selectedSession, !session.isCoordinator else { return nil }
        return projects.first(where: { $0.id == session.projectId })
    }

    // MARK: - Pinned Vibe Coordinator Derived Properties

    public var coordinatorSession: SessionRecord? {
        sessions.first(where: { $0.isCoordinator }) ?? coordinatorStatus?.session
    }

    public var coordinatorBrain: CoordinatorBrain {
        coordinatorStatus?.brain ?? snapshot?.coordinator?.brain ?? .auto
    }

    public var coordinatorActiveHarness: HarnessId {
        coordinatorStatus?.activeHarness
            ?? snapshot?.coordinator?.activeHarness
            ?? coordinatorSession?.harness
            ?? .claude
    }

    public var coordinatorAvailableHarnesses: [String] {
        coordinatorStatus?.availableHarnesses
            ?? snapshot?.coordinator?.availableHarnesses
            ?? []
    }

    public var coordinatorBrainBadge: String {
        switch coordinatorBrain {
        case .auto:
            "Auto · \(coordinatorActiveHarness.displayName)"
        case .claude:
            "Claude"
        case .codex:
            "Codex"
        }
    }

    public var isCoordinatorSelected: Bool {
        !showAutomations && selectedDiscoveredChat == nil && selectedSession?.isCoordinator == true
    }

    public var coordinatorContextSummary: CoordinatorContextSummary {
        if let summary = coordinatorStatus?.contextSummary {
            return CoordinatorContextSummary(
                projects: max(summary.projects, projects.count),
                activeSessions: max(summary.activeSessions, sessions.filter { !$0.archived }.count),
                onlineNodes: max(summary.onlineNodes, onlineNodeCount),
                sshHosts: max(summary.sshHosts, sshHosts.count),
                discoveredChats: max(summary.discoveredChats, discoveredChats.count),
                posture: safetyPosture
            )
        }
        return CoordinatorContextSummary(
            projects: projects.count,
            activeSessions: sessions.filter { !$0.archived }.count,
            onlineNodes: onlineNodeCount,
            sshHosts: sshHosts.count,
            discoveredChats: discoveredChats.count,
            posture: safetyPosture
        )
    }

    public func displayTitle(for session: SessionRecord) -> String {
        if session.isCoordinator {
            return "Vibe Coordinator"
        }
        return projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
    }

    public func rootSession(for project: ProjectRecord) -> SessionRecord? {
        sessions.first(where: { $0.id == project.rootSessionId })
            ?? sessions.first(where: { $0.projectId == project.id && $0.isRoot })
    }

    public func childSessions(for projectId: String) -> [SessionRecord] {
        sessions
            .filter { $0.projectId == projectId && !$0.isRoot && (showArchivedSessions || !$0.archived) }
            .sorted { $0.createdAt < $1.createdAt }
    }

    /// Ordered list of visible workspace sessions matching sidebar display order (for ⌘1…⌘9 switching; ⌘0 selects Vibe Coordinator).
    public var orderedVisibleSessions: [SessionRecord] {
        var ordered: [SessionRecord] = []
        var seen = Set<String>()
        for project in projects {
            if let root = rootSession(for: project), !seen.contains(root.id) {
                ordered.append(root)
                seen.insert(root.id)
            }
            for child in childSessions(for: project.id) where !seen.contains(child.id) {
                ordered.append(child)
                seen.insert(child.id)
            }
        }
        for session in sessions where !session.isCoordinator && (showArchivedSessions || !session.archived) && !seen.contains(session.id) {
            ordered.append(session)
            seen.insert(session.id)
        }
        return ordered
    }

    /// Selects the 1-based session slot (`1...9`) in sidebar display order.
    @discardableResult
    public func selectSessionByIndex(_ oneBasedIndex: Int) -> Bool {
        let index = oneBasedIndex - 1
        let visible = orderedVisibleSessions
        guard index >= 0, index < visible.count else { return false }
        selectSession(visible[index].id)
        return true
    }

    public var activeAccount: AccountRecord? {
        guard let snap = snapshot else { return nil }
        if !snap.quotaPolicy.activeAccountId.isEmpty,
           let match = snap.accounts.first(where: { $0.id == snap.quotaPolicy.activeAccountId })
        {
            return match
        }
        return snap.accounts.first(where: { $0.active }) ?? snap.accounts.first
    }

    public var pendingApprovals: [BridgeTaskRecord] {
        tasks.filter { $0.status == .pendingApproval }
    }

    public var dirtyWorktreeCount: Int {
        worktrees.filter { !$0.pruned && ($0.dirty || $0.status == .dirty) }.count
    }

    public var activeWorktreeCount: Int {
        worktrees.filter { !$0.pruned }.count
    }

    public var onlineNodeCount: Int {
        nodes.filter(\.online).count
    }

    public func effectiveText(for session: SessionRecord) -> String {
        if let streamed = sessionBuffers[session.id], !streamed.isEmpty {
            return streamed
        }
        return session.recentOutput
    }

    public func effectiveStatus(for session: SessionRecord) -> SessionDisplayStatus {
        if session.archived { return .archived }
        return liveStatuses[session.id] ?? session.status
    }

    public func effectiveOscState(for session: SessionRecord) -> Osc7501State {
        liveOscStates[session.id] ?? session.oscState
    }

    public func effectiveOscMessage(for session: SessionRecord) -> String {
        liveOscMessages[session.id] ?? session.oscMessage
    }

    // MARK: - Snapshot & Selection

    @discardableResult
    public func refreshSnapshot(initial: Bool = false) async -> Bool {
        do {
            let snap = try await client.getSnapshot()
            self.snapshot = snap
            self.safetyPosture = snap.posture
            if let ka = snap.keepAwake {
                self.keepAwakeStatus = ka
            }
            self.undoCloseEntries = snap.undoCloseBuffer.filter { !$0.isExpired() }
            self.connectionState = .connected
            self.lastSyncedAt = Date()
            for sess in snap.sessions {
                if let control = sess.control {
                    self.applyControlUpdate(control, sessionId: sess.id, fromSnapshot: true)
                }
                if let servers = sess.devServers {
                    self.devServersBySession[sess.id] = servers
                }
            }

            // Reconcile selected session & split panes
            if let currentId = selectedSessionId, snap.sessions.contains(where: { $0.id == currentId }) {
                if splitState.activePane.sessionId == nil {
                    splitState.setSession(currentId)
                }
                reconcileSessionStreams()
            } else if let coord = snap.sessions.first(where: { $0.isCoordinator }) {
                selectSession(coord.id)
            } else if let firstProject = snap.projects.first,
                      let root = snap.sessions.first(where: { $0.id == firstProject.rootSessionId })
            {
                selectSession(root.id)
            } else if let firstSession = snap.sessions.first(where: { !$0.archived }) ?? snap.sessions.first {
                selectSession(firstSession.id)
            } else {
                selectedSessionId = nil
                splitState.setSession(nil)
                detachAllSessionStreams()
            }

            // Reconcile any other split panes pointing at deleted sessions
            let validIds = Set(snap.sessions.map(\.id))
            for idx in splitState.panes.indices {
                if let pid = splitState.panes[idx].sessionId, !validIds.contains(pid) {
                    splitState.panes[idx].sessionId = selectedSessionId
                }
            }
            reconcileSessionStreams()

            if showDiffInspector, let sid = selectedSessionId, sid != SessionRecord.coordinatorSessionId, initial || currentDiff?.sessionId != sid {
                await loadDiffAndCheckpoints()
            }
            if initial || discoveredChats.isEmpty {
                Task { await refreshDiscoveredChats() }
            }
            if initial || sshHosts.isEmpty {
                Task { await refreshSshHosts() }
            }
            if initial || daemonConfig == nil {
                Task { await refreshDaemonConfig() }
            }
            if initial || vaultStatus == nil {
                Task { await refreshVaultStatus(silent: true) }
            }
            if showWebPreview, let sid = selectedSessionId {
                Task { await refreshPreviewUrls(sessionId: sid, silent: true) }
            }
            if initial || coordinatorStatus == nil || snap.coordinator?.brain != coordinatorStatus?.brain || snap.coordinator?.activeHarness != coordinatorStatus?.activeHarness {
                Task { await refreshCoordinatorStatus(silent: true) }
            }
            Task {
                await fetchAgentStatuses()
                await fetchPendingApprovals()
            }
            if initial {
                Task {
                    await fetchVoiceConfig()
                    await fetchVoiceHistory()
                }
            }
            if let active = selectedSession {
                voice.handleSessionUpdate(
                    sessionId: active.id,
                    text: effectiveText(for: active),
                    status: effectiveStatus(for: active),
                    oscState: effectiveOscState(for: active),
                    oscMessage: effectiveOscMessage(for: active)
                )
            }
            syncSystemNotificationsAndLiveActivity(snapshot: snap)
            return true
        } catch {
            let detail = error.localizedDescription
            if snapshot == nil {
                connectionState = .offline(detail)
                if voice.isOpen || voice.isDictating {
                    voice.close()
                }
            } else {
                connectionState = .reconnecting(detail)
            }
            return false
        }
    }

    public func selectSession(_ sessionId: String) {
        let changed = selectedSessionId != sessionId
        showAutomations = false
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil

        selectedSessionId = sessionId
        splitState.setSession(sessionId)
        reconcileSessionStreams()

        if changed {
            diffFromTurn = nil
            diffToTurn = nil
            diffError = nil
            currentDiff = nil
            checkpoints = []
            if showDiffInspector {
                Task { await loadDiffAndCheckpoints() }
            }
            if showWebPreview {
                Task { await refreshPreviewUrls(sessionId: sessionId, silent: true) }
            }
            if let selected = session(for: sessionId) {
                if selected.isStructuredMode {
                    Task { await refreshSessionTurns(sessionId: sessionId, silent: true) }
                }
                if !selected.isCoordinator && projectScriptsByProjectId[selected.projectId] == nil {
                    let projectId = selected.projectId
                    Task { await refreshProjectScripts(projectId: projectId, silent: true) }
                }
            }
            syncLiveActivityIfNeeded()
        }
    }

    // MARK: - Multi-Pane Split Workspace Controls

    @discardableResult
    public func splitActivePane(axis: SplitAxis) -> WorkspacePane? {
        guard splitState.canSplitMore else {
            showBanner(.info, "Maximum of \(WorkspaceSplitState.maxPanes) split panes open")
            return nil
        }
        let openIds = splitState.allSessionIds
        let visible = orderedVisibleSessions
        let suggested = visible.first(where: { !openIds.contains($0.id) })?.id
            ?? selectedSessionId
            ?? visible.first?.id

        guard let created = splitState.split(
            axis: axis,
            suggestedSessionId: suggested,
            defaultMode: terminalMode
        ) else {
            return nil
        }
        showAutomations = false
        selectedDiscoveredChat = nil
        selectedSessionId = created.sessionId
        terminalMode = created.terminalMode
        reconcileSessionStreams()
        return created
    }

    @discardableResult
    public func closeActivePane() -> Bool {
        guard splitState.closeActivePane() else { return false }
        selectedSessionId = splitState.activePane.sessionId
        terminalMode = splitState.activePane.terminalMode
        reconcileSessionStreams()
        return true
    }

    @discardableResult
    public func closePane(_ paneId: UUID) -> Bool {
        guard splitState.closePane(id: paneId) else { return false }
        selectedSessionId = splitState.activePane.sessionId
        terminalMode = splitState.activePane.terminalMode
        reconcileSessionStreams()
        return true
    }

    public func focusPane(_ paneId: UUID) {
        guard splitState.activePaneId != paneId else { return }
        splitState.focusPane(id: paneId)
        let active = splitState.activePane
        if let sid = active.sessionId, sid != selectedSessionId {
            selectedSessionId = sid
            if showDiffInspector {
                Task { await loadDiffAndCheckpoints() }
            }
        }
        if terminalMode != active.terminalMode {
            terminalMode = active.terminalMode
        }
        syncLiveActivityIfNeeded()
    }

    public func focusNextPane() {
        guard splitState.isSplit else { return }
        splitState.focusRelative(offset: 1)
        let active = splitState.activePane
        selectedSessionId = active.sessionId
        terminalMode = active.terminalMode
    }

    public func focusPreviousPane() {
        guard splitState.isSplit else { return }
        splitState.focusRelative(offset: -1)
        let active = splitState.activePane
        selectedSessionId = active.sessionId
        terminalMode = active.terminalMode
    }

    public func assignSession(_ sessionId: String, toPane paneId: UUID) {
        splitState.setSession(sessionId, for: paneId)
        if splitState.activePaneId == paneId {
            selectedSessionId = sessionId
            if showDiffInspector {
                Task { await loadDiffAndCheckpoints() }
            }
        }
        reconcileSessionStreams()
    }

    public func setTerminalMode(_ mode: TerminalRenderMode, forPane paneId: UUID) {
        splitState.setTerminalMode(mode, for: paneId)
        if splitState.activePaneId == paneId, terminalMode != mode {
            terminalMode = mode
        }
    }

    public func session(for sessionId: String?) -> SessionRecord? {
        guard let sessionId else { return nil }
        return sessions.first(where: { $0.id == sessionId })
            ?? (sessionId == SessionRecord.coordinatorSessionId ? coordinatorStatus?.session : nil)
    }

    // MARK: - Pinned Vibe Coordinator Actions

    public func selectCoordinator() {
        showAutomations = false
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil

        if let coord = coordinatorSession {
            selectSession(coord.id)
            Task { await refreshCoordinatorStatus(silent: true) }
        } else {
            selectedSessionId = SessionRecord.coordinatorSessionId
            splitState.setSession(SessionRecord.coordinatorSessionId)
            Task {
                await refreshCoordinatorStatus(silent: false)
                await refreshSnapshot()
                if let coord = coordinatorSession {
                    selectSession(coord.id)
                }
            }
        }
    }

    public func refreshCoordinatorStatus(silent: Bool = true) async {
        do {
            let status = try await client.fetchCoordinator()
            coordinatorStatus = status
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
        }
    }

    @discardableResult
    public func setCoordinatorBrain(_ brain: CoordinatorBrain) async -> Bool {
        isUpdatingCoordinatorBrain = true
        defer { isUpdatingCoordinatorBrain = false }
        do {
            let updated = try await client.setCoordinatorBrain(brain)
            coordinatorStatus = updated
            showBanner(.success, "Vibe Coordinator brain set to \(updated.badgeLabel)")
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    /// Refreshes live chats & snapshot silently whenever the app returns to foreground.
    public func handleAppDidBecomeActive() {
        guard isStarted, !isUnpairedMobileClient else { return }
        Task {
            await refreshSnapshot(initial: false)
            await refreshDiscoveredChats(silent: true)
            chatsUpdateVersion &+= 1
            if let activeChat = selectedDiscoveredChat {
                await loadDiscoveredChatDetail(source: activeChat.source, id: activeChat.id, silent: true)
            }
        }
    }

    // MARK: - Discovered Local Chats (Antigravity, Claude Code, Codex)

    public func refreshDiscoveredChats(
        limit: Int = 40,
        source: DiscoveredChatSource? = nil,
        silent: Bool = false
    ) async {
        if !silent {
            isLoadingDiscoveredChats = true
        }
        defer {
            if !silent {
                isLoadingDiscoveredChats = false
            }
        }
        do {
            let res = try await client.fetchDiscoveredChats(limit: limit, source: source)
            discoveredChats = res.chats
            discoveredChatCounts = res.counts
            if let current = selectedDiscoveredChat,
               let updatedSummary = res.chats.first(where: { $0.compositeId == current.compositeId })
            {
                selectedDiscoveredChat = updatedSummary
            }
        } catch {
            // Older daemons without /api/chats/discovered fail silently without disrupting workspaces
        }
    }

    public func selectDiscoveredChat(_ chat: DiscoveredChatSummary) {
        showAutomations = false
        selectedDiscoveredChat = chat
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        isLoadingDiscoveredChatDetail = true

        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = Task { [weak self] in
            guard let self else { return }
            await self.loadDiscoveredChatDetail(source: chat.source, id: chat.id, silent: false)
            if chat.source == .antigravity {
                _ = await self.fetchAntigravityEligibility(id: chat.id, silent: true)
            }
        }
    }

    public func loadDiscoveredChatDetail(
        source: DiscoveredChatSource,
        id: String,
        silent: Bool = false
    ) async {
        if !silent {
            isLoadingDiscoveredChatDetail = true
            discoveredChatError = nil
        }
        do {
            let detail = try await client.fetchDiscoveredChatDetail(source: source, id: id)
            guard !Task.isCancelled else { return }
            if source == .antigravity, let eligibility = detail.continuation {
                antigravityEligibilityById[id] = eligibility
            }
            if selectedDiscoveredChat?.id == id && selectedDiscoveredChat?.source == source {
                selectedDiscoveredChatDetail = detail
                selectedDiscoveredChat = detail.summary
            }
        } catch {
            guard !Task.isCancelled else { return }
            if !silent {
                discoveredChatError = error.localizedDescription
            }
        }
        if !silent {
            isLoadingDiscoveredChatDetail = false
        }
    }

    @discardableResult
    public func resumeDiscoveredChat(_ chat: DiscoveredChatSummary) async -> SessionRecord? {
        guard chat.resumable else { return nil }
        isResumingDiscoveredChat = true
        defer { isResumingDiscoveredChat = false }
        do {
            let res = try await client.resumeDiscoveredChat(source: chat.source, id: chat.id, cwd: chat.cwd)
            await refreshSnapshot()
            selectSession(res.session.id)
            showBanner(.success, "Resumed \(chat.source.displayName) chat in \(res.project.name)")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func resumeDiscoveredChatAndSend(
        _ chat: DiscoveredChatSummary,
        prompt: String
    ) async -> SessionRecord? {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let session = await resumeDiscoveredChat(chat) else { return nil }
        if !trimmed.isEmpty {
            await sendPrompt(text: trimmed, mode: .auto, sessionId: session.id)
        }
        return session
    }

    @discardableResult
    public func handoffDiscoveredChatToCoordinator(
        _ chat: DiscoveredChatSummary,
        prompt: String? = nil
    ) async -> SessionRecord? {
        isHandingOffDiscoveredChat = true
        defer { isHandingOffDiscoveredChat = false }
        do {
            let res = try await client.handoffDiscoveredChatToCoordinator(
                source: chat.source,
                id: chat.id,
                prompt: prompt
            )
            await refreshSnapshot()
            await refreshCoordinatorStatus(silent: true)
            selectSession(res.session.id)
            showBanner(.success, "Continuing “\(chat.cleanTitle)” in Vibe Coordinator")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func openWorkspaceForDiscoveredChat(_ chat: DiscoveredChatSummary) async -> SessionRecord? {
        if let cwd = chat.cwd?.trimmingCharacters(in: .whitespacesAndNewlines), !cwd.isEmpty {
            if let existing = projects.first(where: { $0.rootPath == cwd }),
               let root = rootSession(for: existing)
            {
                selectSession(root.id)
                return root
            }
            let inferredName = chat.projectName?.trimmingCharacters(in: .whitespacesAndNewlines)
            let name = (inferredName?.isEmpty == false ? inferredName! : URL(fileURLWithPath: cwd).lastPathComponent)
            let ok = await registerProject(
                name: name.isEmpty ? "workspace" : name,
                rootPath: cwd,
                harness: .claude,
                defaultBranch: "main",
                autoMerge: false
            )
            if ok {
                return selectedSession
            }
            return nil
        }

        if let name = chat.projectName,
           let existing = projects.first(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }),
           let root = rootSession(for: existing)
        {
            selectSession(root.id)
            return root
        }

        if let first = projects.first, let root = rootSession(for: first) {
            selectSession(root.id)
            return root
        }
        showBanner(.info, "No workspace path recorded for this chat.")
        return nil
    }

    // MARK: - SSH Config Hosts & Interactive SSH Sessions

    public func refreshSshHosts() async {
        isLoadingSshHosts = true
        defer { isLoadingSshHosts = false }
        do {
            sshHosts = try await client.fetchSshHosts()
        } catch {
            // Graceful fallback on older daemons
        }
    }

    @discardableResult
    public func openSshSession(
        host: String,
        projectId: String? = nil,
        command: String? = nil
    ) async -> SessionRecord? {
        let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        do {
            let res = try await client.openSshSession(
                host: trimmed,
                projectId: projectId,
                command: command
            )
            await refreshSnapshot()
            selectSession(res.session.id)
            showBanner(.success, "Opened SSH terminal to \(res.host)")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func toggleDiffInspector() {
        withAnimation(VibemuxMotion.panelSpring) {
            showDiffInspector.toggle()
        }
        if showDiffInspector {
            Task { await loadDiffAndCheckpoints() }
        }
    }

    // MARK: - SSE Loops

    private func startEventsLoop() {
        eventsTask?.cancel()
        eventsTask = Task { [weak self] in
            var backoffSeconds: Double = 1.0
            while !Task.isCancelled {
                guard let self else { return }
                let stream = await self.client.eventsStream()
                do {
                    for try await event in stream {
                        if Task.isCancelled { return }
                        backoffSeconds = 1.0
                        switch event {
                        case .ready:
                            if !self.connectionState.isOnline {
                                self.connectionState = .connected
                            }
                            await self.refreshSnapshot()
                        case .change(let change):
                            if change.kind == "agent.status" || change.kind == "session.child_completed" {
                                Task { await self.fetchAgentStatuses() }
                            } else if change.kind == "approvals.updated" || change.kind == "session.child_blocked" {
                                Task {
                                    await self.fetchPendingApprovals()
                                    await self.fetchAgentStatuses()
                                }
                            } else if change.kind == "session.pending_close" || change.kind == "session.undo_close" || change.kind == "session.closed" {
                                Task { _ = await self.refreshUndoCloseBuffer(silent: true) }
                            }
                            self.scheduleDebouncedRefresh(changedSessionId: change.sessionId)
                        case .chatsUpdate:
                            self.scheduleLiveChatsRefresh()
                        case .coordinatorUpdate:
                            self.scheduleDebouncedRefresh(changedSessionId: SessionRecord.coordinatorSessionId)
                            Task { await self.refreshCoordinatorStatus(silent: true) }
                        case .controlUpdate(let update):
                            self.applyControlUpdate(update.control, sessionId: update.sessionId)
                        case .agentStatus:
                            Task { await self.fetchAgentStatuses() }
                        case .approvalsUpdated:
                            Task {
                                await self.fetchPendingApprovals()
                                await self.fetchAgentStatuses()
                            }
                        }
                    }
                    // Stream closed gracefully — reconnect shortly
                    if !Task.isCancelled {
                        self.connectionState = self.snapshot == nil
                            ? .offline("Daemon closed event stream.")
                            : .reconnecting("Reconnecting to daemon…")
                    }
                } catch {
                    if Task.isCancelled { return }
                    let msg = error.localizedDescription
                    self.connectionState = self.snapshot == nil
                        ? .offline(msg)
                        : .reconnecting(msg)
                }

                let sleepNs = UInt64(backoffSeconds * 1_000_000_000)
                try? await Task.sleep(nanoseconds: sleepNs)
                backoffSeconds = min(backoffSeconds * 1.8, 8.0)
            }
        }
    }

    private func scheduleDebouncedRefresh(changedSessionId: String?) {
        refreshDebounceTask?.cancel()
        refreshDebounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 140_000_000)
            guard let self, !Task.isCancelled else { return }
            await self.refreshSnapshot()
            if self.showDiffInspector,
               let activeId = self.selectedSessionId,
               activeId != SessionRecord.coordinatorSessionId,
               changedSessionId == nil || changedSessionId == activeId
            {
                await self.loadDiffAndCheckpoints(silent: true)
            }
        }
    }

    private func scheduleLiveChatsRefresh() {
        chatsRefreshDebounceTask?.cancel()
        chatsRefreshDebounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard let self, !Task.isCancelled else { return }
            await self.refreshDiscoveredChats(silent: true)
            self.chatsUpdateVersion &+= 1
            if let activeChat = self.selectedDiscoveredChat {
                await self.loadDiscoveredChatDetail(source: activeChat.source, id: activeChat.id, silent: true)
            }
        }
    }

    private func reconcileSessionStreams() {
        var desired = splitState.allSessionIds
        if let sid = selectedSessionId {
            desired.insert(sid)
        }

        // Cancel streams no longer visible in any pane
        for existingId in Array(sessionStreamTasks.keys) where !desired.contains(existingId) {
            sessionStreamTasks[existingId]?.cancel()
            sessionStreamTasks.removeValue(forKey: existingId)
        }

        // Attach streams for every visible pane session
        for sessionId in desired where sessionStreamTasks[sessionId] == nil {
            attachSessionStream(sessionId: sessionId)
        }
    }

    private func attachSessionStream(sessionId: String) {
        sessionStreamTasks[sessionId]?.cancel()
        let initialRole = controlRole(for: sessionId)
        sessionStreamRoles[sessionId] = initialRole
        sessionStreamTasks[sessionId] = Task { [weak self] in
            var backoff: Double = 0.8
            var reconnectAttempt = 0
            while !Task.isCancelled {
                guard let self else { return }
                // On SSE reconnect for iOS, NEVER silently reclaim control — always return to Watch mode.
                if reconnectAttempt > 0 && self.requiresExplicitControlLease && self.activeControlEpochs[sessionId] != nil {
                    self.dropLocalControl(sessionId: sessionId, notifyMessage: nil, reattachStream: false)
                }
                let role = self.controlRole(for: sessionId)
                self.sessionStreamRoles[sessionId] = role
                let stream = await self.client.sessionEnvelopeStream(
                    sessionId: sessionId,
                    clientId: self.clientId,
                    role: role
                )
                do {
                    for try await envelope in stream {
                        if Task.isCancelled { return }
                        backoff = 0.8
                        switch envelope {
                        case .chunk(let chunk):
                            self.applyStreamChunk(chunk, sessionId: sessionId)
                        case .controlUpdate(let update):
                            self.applyControlUpdate(update.control, sessionId: update.sessionId)
                        case .structured(let structuredEvent):
                            self.applyStructuredEvent(structuredEvent, fallbackSessionId: sessionId)
                        }
                    }
                } catch {
                    if Task.isCancelled { return }
                }
                reconnectAttempt += 1
                try? await Task.sleep(nanoseconds: UInt64(backoff * 1_000_000_000))
                backoff = min(backoff * 1.8, 6.0)
            }
        }
    }

    private func detachAllSessionStreams() {
        for task in sessionStreamTasks.values {
            task.cancel()
        }
        sessionStreamTasks.removeAll()
        sessionStreamRoles.removeAll()
    }

    private func applyStreamChunk(_ event: SessionStreamEvent, sessionId: String) {
        if event.seq == 0 {
            sessionBuffers[sessionId] = event.text
            sessionBufferEpochs[sessionId, default: 0] += 1
        } else if !event.text.isEmpty {
            var next = (sessionBuffers[sessionId] ?? "") + event.text
            if next.count > Self.maxBufferChars {
                next = String(next.suffix(Self.maxBufferChars))
            }
            sessionBuffers[sessionId] = next
        }
        liveOscStates[sessionId] = event.oscState
        liveOscMessages[sessionId] = event.oscMessage
        liveStatuses[sessionId] = event.status

        if event.oscState == .blocked || event.status == .blocked {
            let projName = session(for: sessionId).map { displayTitle(for: $0) } ?? sessionId
            VibemuxNotificationManager.shared.notifySessionBlockedIfNeeded(
                sessionId: sessionId,
                sessionTitle: projName,
                oscMessage: event.oscMessage
            )
        } else {
            VibemuxNotificationManager.shared.clearBlockedState(for: sessionId)
        }

        voice.handleSessionUpdate(
            sessionId: sessionId,
            text: sessionBuffers[sessionId] ?? event.text,
            status: event.status,
            oscState: event.oscState,
            oscMessage: event.oscMessage
        )

        if sessionId == selectedSessionId {
            syncLiveActivityIfNeeded()
        }
    }

    private func syncSystemNotificationsAndLiveActivity(snapshot: ControlPlaneSnapshot) {
        let pending = snapshot.tasks.filter { $0.status == .pendingApproval }
        VibemuxNotificationManager.shared.pruneResolvedApprovals(activePendingIds: Set(pending.map(\.id)))
        for task in pending {
            VibemuxNotificationManager.shared.notifyPendingApprovalIfNeeded(task: task)
        }

        let permissionApprovalSessionIds = Set(
            agentPendingApprovals
                .filter { $0.kind == .permission }
                .map(\.sessionId)
        )
        for sess in snapshot.sessions where !sess.archived {
            let osc = effectiveOscState(for: sess)
            let st = effectiveStatus(for: sess)
            if osc == .blocked || st == .blocked {
                if !permissionApprovalSessionIds.contains(sess.id) {
                    let projName = snapshot.projects.first(where: { $0.id == sess.projectId })?.name ?? sess.projectId
                    VibemuxNotificationManager.shared.notifySessionBlockedIfNeeded(
                        sessionId: sess.id,
                        sessionTitle: projName,
                        oscMessage: effectiveOscMessage(for: sess)
                    )
                }
            } else {
                VibemuxNotificationManager.shared.clearBlockedState(for: sess.id)
            }
        }

        syncLiveActivityIfNeeded()
    }

    /// Number of active (non-archived) sessions whose prompt cache is currently `cooling` or `cold`.
    public var coolingCacheSessionCount: Int {
        coolingCacheSessionCount(nowMs: Date().timeIntervalSince1970 * 1000)
    }

    public func coolingCacheSessionCount(nowMs: Double) -> Int {
        sessions.filter { sess in
            guard !sess.archived, let cache = sess.promptCache else { return false }
            let state: PromptCacheState = cache.expiresAt != nil ? cache.liveState(nowMs: nowMs) : cache.state
            return state == .cooling || state == .cold
        }.count
    }

    /// Number of blocked child (sub-agent) sessions across all active workspaces (deduplicated across childAlerts,
    /// child session statuses, pending approvals, and parent `blockedChildCount` counters).
    public var blockedChildSessionCount: Int {
        let activeSessions = sessions.filter { !$0.archived }
        var blockedChildIds = Set<String>()

        for sess in activeSessions {
            if let alerts = sess.childAlerts {
                for alert in alerts {
                    blockedChildIds.insert(alert.childSessionId)
                }
            }
            if !sess.isRoot {
                let isBlocked = effectiveStatus(for: sess) == .blocked
                    || effectiveOscState(for: sess) == .blocked
                    || agentStatus(for: sess.id)?.state.needsAttention == true
                    || !agentPendingApprovals(for: sess.id).isEmpty
                if isBlocked {
                    blockedChildIds.insert(sess.id)
                }
            }
        }

        var extraUnlisted = 0
        for sess in activeSessions {
            guard let reported = sess.blockedChildCount, reported > 0 else { continue }
            let listedAlerts = (sess.childAlerts ?? []).count
            let directBlockedChildren = activeSessions.filter {
                $0.parentId == sess.id && blockedChildIds.contains($0.id)
            }.count
            let covered = max(listedAlerts, directBlockedChildren)
            if reported > covered {
                extraUnlisted += reported - covered
            }
        }

        return blockedChildIds.count + extraUnlisted
    }

    private func syncLiveActivityIfNeeded() {
        #if os(iOS)
        let active = selectedSession
        let projectName = active.map { displayTitle(for: $0) }
        let oscState = active.map { effectiveOscState(for: $0) } ?? .idle
        let oscMsg = active.map { effectiveOscMessage(for: $0) } ?? ""
        VibemuxLiveActivityManager.shared.sync(
            session: active,
            projectName: projectName,
            oscState: oscState,
            oscMessage: oscMsg,
            pendingApprovals: totalAttentionApprovalsCount,
            blockedCount: blockedAgentCount,
            coolingCacheCount: coolingCacheSessionCount,
            blockedChildCount: blockedChildSessionCount
        )
        #endif
    }

    // MARK: - Session Actions

    public func sendPrompt(
        text: String,
        mode: SendMode = .auto,
        sessionId explicitSessionId: String? = nil
    ) async {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return }
        if requiresExplicitControlLease && !isControllingSession(sessionId) {
            // HARD INVARIANT: iOS Watch mode emits ZERO input requests.
            return
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let attached = pendingAttachments(for: sessionId)
        let vaultAttached = pendingVaultAttachments(for: sessionId)
        guard !trimmed.isEmpty || !attached.isEmpty || !vaultAttached.isEmpty else { return }

        var parts: [String] = []
        if !trimmed.isEmpty {
            parts.append(trimmed)
        }
        if !vaultAttached.isEmpty {
            parts.append(vaultAttached.map(\.promptLine).joined(separator: "\n"))
        }
        if !attached.isEmpty {
            parts.append(attached.map(\.promptTag).joined(separator: "\n"))
        }
        let finalPayload = parts.joined(separator: "\n")
        let controlEpoch = activeControlEpochs[sessionId]
        let role = controlRole(for: sessionId)

        do {
            if sessionId == SessionRecord.coordinatorSessionId {
                let coordMode: CoordinatorSendMode? = switch mode {
                case .immediate: .steer
                case .queue: .queue
                case .raw: .raw
                case .auto: nil
                }
                let res = try await client.sendCoordinator(
                    text: finalPayload,
                    mode: coordMode,
                    submit: true,
                    clientId: clientId,
                    clientKind: clientKind,
                    controlEpoch: controlEpoch,
                    role: role
                )
                if !attached.isEmpty {
                    clearPendingAttachments(for: sessionId)
                }
                if !vaultAttached.isEmpty {
                    clearPendingVaultAttachments(for: sessionId)
                }
                if res.queued == true {
                    showBanner(.info, "Queued prompt for Vibe Coordinator")
                } else if let task = res.dispatchedTask {
                    if task.status == .pendingApproval {
                        showBanner(.warning, "Dispatched to \(task.targetNodeId) — approval required")
                    } else {
                        showBanner(.success, "Dispatched to \(task.targetNodeId) (\(task.targetHarness))")
                    }
                }
                await refreshSnapshot()
                return
            }

            let res = try await client.sendToSession(
                sessionId: sessionId,
                text: finalPayload,
                submit: true,
                mode: mode,
                clientId: clientId,
                clientKind: clientKind,
                controlEpoch: controlEpoch,
                role: role
            )
            if !attached.isEmpty {
                clearPendingAttachments(for: sessionId)
            }
            if !vaultAttached.isEmpty {
                clearPendingVaultAttachments(for: sessionId)
            }
            if let turn = res.turn {
                upsertStructuredTurn(turn, sessionId: sessionId)
            }
            if res.queued == true {
                showBanner(.info, "Queued prompt for next turn")
            } else if let task = res.dispatchedTask {
                if task.status == .pendingApproval {
                    showBanner(.warning, "Dispatched to \(task.targetNodeId) — approval required")
                } else {
                    showBanner(.success, "Dispatched to \(task.targetNodeId) (\(task.targetHarness))")
                }
            }
            await refreshSnapshot()
        } catch {
            if handleControlRejectionIfNeeded(error, sessionId: sessionId) {
                return
            }
            showBanner(.error, error.localizedDescription)
        }
    }

    public func sendRawInput(sessionId: String, text: String) {
        guard !text.isEmpty else { return }
        if requiresExplicitControlLease && !isControllingSession(sessionId) {
            // HARD INVARIANT: iOS Watch mode emits ZERO raw input requests.
            return
        }
        let controlEpoch = activeControlEpochs[sessionId]
        let role = controlRole(for: sessionId)
        let previous = rawInputTasks[sessionId]
        rawInputTasks[sessionId] = Task { [weak self] in
            _ = await previous?.value
            guard let self, !Task.isCancelled else { return }
            if self.requiresExplicitControlLease && !self.isControllingSession(sessionId) {
                return
            }
            do {
                if sessionId == SessionRecord.coordinatorSessionId {
                    _ = try await self.client.sendCoordinator(
                        text: text,
                        mode: .raw,
                        submit: false,
                        clientId: self.clientId,
                        clientKind: self.clientKind,
                        controlEpoch: controlEpoch,
                        role: role
                    )
                } else {
                    _ = try await self.client.sendRawInput(
                        sessionId: sessionId,
                        text: text,
                        clientId: self.clientId,
                        clientKind: self.clientKind,
                        controlEpoch: controlEpoch,
                        role: role
                    )
                }
            } catch {
                _ = self.handleControlRejectionIfNeeded(error, sessionId: sessionId)
            }
        }
    }

    public func scheduleResize(sessionId: String, cols: Int, rows: Int) {
        guard cols >= 20, rows >= 5 else { return }
        if !requiresExplicitControlLease {
            lastMeasuredHostDimensions[sessionId] = (cols, rows)
        }
        // HARD GUARANTEE: Watch mode on iOS MUST be a complete no-op (ZERO resize requests).
        if requiresExplicitControlLease && !isControllingSession(sessionId) {
            resizeDebounceTasks[sessionId]?.cancel()
            resizeDebounceTasks.removeValue(forKey: sessionId)
            return
        }
        // On macOS, suppress automatic Mac resizes while a remote client (iOS/web) holds control.
        if isRemoteControlling(sessionId) {
            resizeDebounceTasks[sessionId]?.cancel()
            resizeDebounceTasks.removeValue(forKey: sessionId)
            return
        }
        let controlEpoch = activeControlEpochs[sessionId]
        let role = controlRole(for: sessionId)
        resizeDebounceTasks[sessionId]?.cancel()
        resizeDebounceTasks[sessionId] = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard let self, !Task.isCancelled else { return }
            if self.requiresExplicitControlLease && !self.isControllingSession(sessionId) {
                return
            }
            if self.isRemoteControlling(sessionId) {
                return
            }
            do {
                _ = try await self.client.resizeSession(
                    sessionId: sessionId,
                    cols: cols,
                    rows: rows,
                    clientId: self.clientId,
                    clientKind: self.clientKind,
                    controlEpoch: controlEpoch,
                    role: role
                )
            } catch {
                _ = self.handleControlRejectionIfNeeded(error, sessionId: sessionId)
            }
        }
    }

    // MARK: - Composer Attachments & Authenticated Media Cache

    public func pendingAttachments(for sessionId: String) -> [AttachmentRecord] {
        pendingAttachmentsBySession[sessionId] ?? []
    }

    public func sessionAttachments(for sessionId: String) -> [AttachmentRecord] {
        let historical = sessionAttachmentsBySession[sessionId] ?? []
        let pending = pendingAttachmentsBySession[sessionId] ?? []
        if pending.isEmpty { return historical }
        var seen = Set(historical.map(\.id))
        var merged = historical
        for item in pending where seen.insert(item.id).inserted {
            merged.append(item)
        }
        return merged
    }

    public func refreshSessionAttachments(sessionId explicitSessionId: String? = nil) async {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return }
        do {
            let list = try await client.listAttachments(sessionId: sessionId)
            sessionAttachmentsBySession[sessionId] = list
        } catch {
            // Non-fatal on older daemons or offline state
        }
    }

    public func loadAttachmentData(for attachment: AttachmentRecord) async -> Data? {
        if let cached = attachmentDataCache[attachment.id] {
            return cached
        }
        do {
            let data = try await client.fetchAttachmentData(urlPath: attachment.url)
            if attachmentDataCache.count >= 48, let firstKey = attachmentDataCache.keys.first {
                attachmentDataCache.removeValue(forKey: firstKey)
            }
            attachmentDataCache[attachment.id] = data
            return data
        } catch {
            return nil
        }
    }

    public func attachmentURL(for attachment: AttachmentRecord) -> URL? {
        let trimmed = attachment.url.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://") {
            return URL(string: trimmed)
        }
        let normalizedPath = trimmed.hasPrefix("/") ? trimmed : "/\(trimmed)"
        let base = DaemonConnectionConfig.normalizeBaseURL(config.baseURL)
        return URL(string: "\(base)\(normalizedPath)")
    }

    @discardableResult
    public func uploadAttachment(
        sessionId explicitSessionId: String? = nil,
        filename: String,
        mimeType: String,
        data: Data
    ) async -> AttachmentRecord? {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return nil }
        isUploadingAttachment = true
        defer { isUploadingAttachment = false }
        do {
            let uploaded = try await client.uploadAttachment(
                sessionId: sessionId,
                filename: filename,
                mimeType: mimeType,
                data: data
            )
            pendingAttachmentsBySession[sessionId, default: []].append(uploaded)
            if !(sessionAttachmentsBySession[sessionId]?.contains(where: { $0.id == uploaded.id }) ?? false) {
                sessionAttachmentsBySession[sessionId, default: []].append(uploaded)
            }
            if uploaded.isImage && data.count <= 12_582_912 {
                attachmentDataCache[uploaded.id] = data
            }
            showBanner(.success, "Attached \(uploaded.filename) (\(uploaded.formattedBytes))")
            return uploaded
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func removePendingAttachment(id: String, sessionId: String) {
        guard var list = pendingAttachmentsBySession[sessionId] else { return }
        list.removeAll { $0.id == id }
        if list.isEmpty {
            pendingAttachmentsBySession.removeValue(forKey: sessionId)
        } else {
            pendingAttachmentsBySession[sessionId] = list
        }
    }

    public func clearPendingAttachments(for sessionId: String) {
        pendingAttachmentsBySession.removeValue(forKey: sessionId)
    }

    // MARK: - Inline Diff Review Comments

    public func diffComments(for sessionId: String? = nil) -> [DiffReviewComment] {
        guard let sid = sessionId ?? selectedSessionId else { return [] }
        return diffCommentsBySession[sid] ?? []
    }

    public func addDiffComment(_ comment: DiffReviewComment, for sessionId: String? = nil) {
        guard let sid = sessionId ?? selectedSessionId else { return }
        diffCommentsBySession[sid, default: []].append(comment)
    }

    public func updateDiffComment(id: UUID, body: String, for sessionId: String? = nil) {
        guard let sid = sessionId ?? selectedSessionId,
              var list = diffCommentsBySession[sid],
              let idx = list.firstIndex(where: { $0.id == id })
        else { return }
        list[idx].body = body
        diffCommentsBySession[sid] = list
    }

    public func removeDiffComment(id: UUID, for sessionId: String? = nil) {
        guard let sid = sessionId ?? selectedSessionId,
              var list = diffCommentsBySession[sid]
        else { return }
        list.removeAll { $0.id == id }
        if list.isEmpty {
            diffCommentsBySession.removeValue(forKey: sid)
        } else {
            diffCommentsBySession[sid] = list
        }
    }

    @discardableResult
    public func sendDiffCommentsToActiveSession() async -> Bool {
        guard let sid = selectedSessionId else { return false }
        let comments = diffComments(for: sid)
        let prompt = DiffReviewPromptFormatter.format(comments: comments)
        guard !prompt.isEmpty else { return false }
        await sendPrompt(text: prompt, mode: .auto, sessionId: sid)
        diffCommentsBySession.removeValue(forKey: sid)
        showBanner(.success, "Sent \(comments.count) inline review comment\(comments.count == 1 ? "" : "s") to agent")
        return true
    }

    // MARK: - Safety Posture & User Config / init.lua

    @discardableResult
    public func setSafetyPosture(_ posture: SafetyPosture) async -> Bool {
        let previous = safetyPosture
        safetyPosture = posture
        isUpdatingPosture = true
        defer { isUpdatingPosture = false }
        do {
            let confirmed = try await client.setPosture(posture)
            safetyPosture = confirmed
            showBanner(
                confirmed == .autonomous ? .warning : .success,
                "Safety posture set to \(confirmed.displayName)"
            )
            await refreshSnapshot()
            return true
        } catch {
            safetyPosture = previous
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func refreshDaemonConfig() async {
        isLoadingDaemonConfig = true
        defer { isLoadingDaemonConfig = false }
        do {
            daemonConfig = try await client.fetchConfig()
        } catch {
            // Graceful fallback on older daemons without /api/config
        }
    }

    @discardableResult
    public func saveDaemonConfig(
        config userConfig: DaemonUserConfig?,
        initLuaRaw: String? = nil
    ) async -> Bool {
        isSavingDaemonConfig = true
        defer { isSavingDaemonConfig = false }
        do {
            let updated = try await client.updateUserConfig(config: userConfig, initLuaRaw: initLuaRaw)
            daemonConfig = updated
            showBanner(.success, "Saved Vibemux config & notifications")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func sendKey(_ key: TerminalKey, sessionId explicitSessionId: String? = nil) async {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return }
        if requiresExplicitControlLease && !isControllingSession(sessionId) {
            // HARD INVARIANT: iOS Watch mode emits ZERO key requests.
            return
        }
        do {
            _ = try await client.sendKey(
                sessionId: sessionId,
                key: key,
                clientId: clientId,
                clientKind: clientKind,
                controlEpoch: activeControlEpochs[sessionId],
                role: controlRole(for: sessionId)
            )
        } catch {
            if handleControlRejectionIfNeeded(error, sessionId: sessionId) {
                return
            }
            showBanner(.error, error.localizedDescription)
        }
    }

    public func steerQueuedPrompt(_ queueId: String, sessionId explicitSessionId: String? = nil) async {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return }
        do {
            _ = try await client.steerQueuedPrompt(sessionId: sessionId, queueId: queueId)
            showBanner(.info, "Steered queued prompt immediately")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func cancelQueuedPrompt(_ queueId: String, sessionId explicitSessionId: String? = nil) async {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return }
        do {
            _ = try await client.cancelQueuedPrompt(sessionId: sessionId, queueId: queueId)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func stopSession(_ sessionId: String) async {
        do {
            _ = try await client.stopSession(sessionId: sessionId)
            showBanner(.info, "Stopped session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func archiveSession(_ sessionId: String) async {
        do {
            _ = try await client.archiveSession(sessionId: sessionId)
            showBanner(.info, "Archived session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func reopenSession(_ sessionId: String) async {
        do {
            _ = try await client.reopenSession(sessionId: sessionId)
            showBanner(.success, "Reopened session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    // MARK: - Diff & Checkpoints

    public func setDiffScope(_ scope: GitDiffScope) {
        guard activeDiffScope != scope else { return }
        activeDiffScope = scope
        Task { await loadDiffAndCheckpoints(scope: scope) }
    }

    public func loadDiffAndCheckpoints(
        scope: GitDiffScope? = nil,
        fromTurn: Int? = nil,
        toTurn: Int? = nil,
        silent: Bool = false
    ) async {
        guard let sessionId = selectedSessionId else { return }
        if !silent {
            isLoadingDiff = true
        }
        diffError = nil
        let targetScope = scope ?? activeDiffScope
        let targetFrom = targetScope == .turn ? (fromTurn ?? diffFromTurn) : fromTurn
        let targetTo = targetScope == .turn ? (toTurn ?? diffToTurn) : toTurn

        do {
            async let cpsTask = client.listCheckpoints(sessionId: sessionId)
            async let diffTask = client.fetchSessionDiff(
                sessionId: sessionId,
                scope: targetScope,
                from: targetFrom,
                to: targetTo
            )
            async let gitStatusTask = refreshGitShipStatus(sessionId: sessionId, silent: true)
            let (cps, diff) = try await (cpsTask, diffTask)
            _ = await gitStatusTask
            self.checkpoints = cps
            self.currentDiff = diff
        } catch {
            self.diffError = error.localizedDescription
        }
        isLoadingDiff = false
    }

    public func rollbackSelectedSession(to turn: Int, rollbackConversation: Bool? = nil) async -> Bool {
        guard let sessionId = selectedSessionId else { return false }
        return await rollbackSession(sessionId: sessionId, to: turn, rollbackConversation: rollbackConversation)
    }

    @discardableResult
    public func rollbackSession(
        sessionId: String,
        to turn: Int,
        rollbackConversation: Bool? = nil
    ) async -> Bool {
        diffError = nil
        do {
            let res = try await client.rollbackSession(
                sessionId: sessionId,
                turn: turn,
                rollbackConversation: rollbackConversation
            )
            let suffix = res.conversationRolledBack == true ? " & conversation" : ""
            showBanner(.success, "Rolled back worktree\(suffix) to turn \(res.rolledBackToTurn)")
            diffFromTurn = nil
            diffToTurn = nil
            if session(for: sessionId)?.isStructuredMode == true {
                await refreshSessionTurns(sessionId: sessionId, silent: true)
            }
            if selectedSessionId == sessionId {
                await loadDiffAndCheckpoints(silent: true)
            }
            await refreshSnapshot()
            return true
        } catch {
            diffError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Projects & Sub-Agents

    public func registerProject(
        name: String,
        rootPath: String,
        harness: HarnessId,
        defaultBranch: String,
        autoMerge: Bool,
        modelConnectionId: String? = nil
    ) async -> Bool {
        do {
            let created = try await client.registerProject(
                name: name,
                rootPath: rootPath,
                harness: harness,
                defaultBranch: defaultBranch,
                autoMerge: autoMerge,
                modelConnectionId: modelConnectionId
            )
            await refreshSnapshot()
            selectSession(created.rootSession.id)
            showBanner(.success, "Added project \(created.project.name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func setProjectPinnedAccount(projectId: String, accountId: String?) async -> Bool {
        let normalizedAccount = accountId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveAccount = (normalizedAccount?.isEmpty == false) ? normalizedAccount : nil
        do {
            let updated = try await client.setProjectPinnedAccount(
                projectId: projectId,
                accountId: effectiveAccount
            )
            await refreshSnapshot()
            if let pinned = updated.pinnedAccountId, !pinned.isEmpty {
                let accountLabel = accounts.first(where: { $0.id == pinned })?.label
                let display = (accountLabel?.isEmpty == false) ? accountLabel! : pinned
                showBanner(.success, "Pinned \(updated.name) to \(display)")
            } else {
                showBanner(.info, "Cleared account pin for \(updated.name) (auto pool)")
            }
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func deleteProject(_ project: ProjectRecord) async -> Bool {
        let projectSessionIds = Set(
            sessions
                .filter { $0.projectId == project.id }
                .map(\.id)
                + [project.rootSessionId]
        )
        do {
            let deleted = try await client.deleteProject(projectId: project.id)
            if let currentSelected = selectedSessionId, projectSessionIds.contains(currentSelected) {
                selectedSessionId = nil
                splitState.setSession(nil)
                diffFromTurn = nil
                diffToTurn = nil
                diffError = nil
                currentDiff = nil
                checkpoints = []
            }
            for idx in splitState.panes.indices {
                if let paneSessionId = splitState.panes[idx].sessionId, projectSessionIds.contains(paneSessionId) {
                    splitState.panes[idx].sessionId = nil
                }
            }
            for sid in projectSessionIds {
                sessionBuffers.removeValue(forKey: sid)
                sessionBufferEpochs.removeValue(forKey: sid)
                liveOscStates.removeValue(forKey: sid)
                liveOscMessages.removeValue(forKey: sid)
                liveStatuses.removeValue(forKey: sid)
                pendingAttachmentsBySession.removeValue(forKey: sid)
                sessionAttachmentsBySession.removeValue(forKey: sid)
                pendingVaultAttachmentsBySession.removeValue(forKey: sid)
                diffCommentsBySession.removeValue(forKey: sid)
                previewUrlsBySession.removeValue(forKey: sid)
                sessionControls.removeValue(forKey: sid)
                activeControlEpochs.removeValue(forKey: sid)
                isUpdatingControlSessionIds.remove(sid)
                controlHeartbeatTasks.removeValue(forKey: sid)?.cancel()
                resizeDebounceTasks.removeValue(forKey: sid)?.cancel()
                rawInputTasks.removeValue(forKey: sid)?.cancel()
                turnsBySessionId.removeValue(forKey: sid)
                itemsBySessionId.removeValue(forKey: sid)
                loadingTurnsSessionIds.remove(sid)
                gitShipStatusBySessionId.removeValue(forKey: sid)
                gitShipProgressBySessionId.removeValue(forKey: sid)
                gitShipPhasesBySessionId.removeValue(forKey: sid)
            }
            projectScriptsByProjectId.removeValue(forKey: project.id)
            automationsByProject.removeValue(forKey: project.id)
            if selectedAutomationsProjectId == project.id {
                selectedAutomationsProjectId = nil
            }
            reconcileSessionStreams()
            await refreshSnapshot()
            let displayName = project.name.trimmingCharacters(in: .whitespacesAndNewlines)
            let label = displayName.isEmpty ? deleted.projectId : displayName
            showBanner(.success, "Removed workspace \(label)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func spawnSubAgent(
        projectId: String,
        harness: HarnessId,
        permissionMode: PermissionMode,
        branch: String,
        accountId: String?,
        modelConnectionId: String? = nil
    ) async -> Bool {
        let parentId = projects.first(where: { $0.id == projectId })?.rootSessionId
        do {
            let spawned = try await client.spawnSession(
                projectId: projectId,
                parentId: parentId,
                harness: harness,
                permissionMode: permissionMode,
                accountId: accountId,
                branch: branch,
                modelConnectionId: modelConnectionId
            )
            await refreshSnapshot()
            selectSession(spawned.id)
            showBanner(.success, "Spawned \(spawned.harness.displayName) sub-agent")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Quotas

    public func registerAccount(
        id: String,
        provider: ProviderId,
        label: String,
        profileDir: String,
        cap5h: Double?,
        capWeekly: Double?
    ) async -> Bool {
        do {
            _ = try await client.registerAccount(
                id: id,
                provider: provider,
                label: label,
                profileDir: profileDir,
                cap5h: cap5h,
                capWeekly: capWeekly
            )
            await refreshSnapshot()
            showBanner(.success, "Registered account \(label.isEmpty ? id : label)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func setCrossProviderFailover(_ allow: Bool) async {
        do {
            _ = try await client.setQuotaPolicy(allowCrossProviderFailover: allow)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func markAccountRateLimited(_ accountId: String, cooldownSeconds: Int = 60, window: RateLimitWindow = .fiveHour) async {
        do {
            let res = try await client.markAccountRateLimited(
                accountId: accountId,
                cooldownSeconds: cooldownSeconds,
                window: window
            )
            if !res.failedOverSessions.isEmpty {
                showBanner(.info, "Failed over \(res.failedOverSessions.count) session(s) to \(res.activeAccountId)")
            } else if !res.blockedReason.isEmpty {
                showBanner(.warning, "Quota blocked: \(res.blockedReason)")
            } else {
                showBanner(.info, "Entered \(cooldownSeconds)s cooldown")
            }
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    // MARK: - Isolated Per-Account Auth Profiles & Re-Auth

    public func accountAuthProfile(for accountId: String) -> AccountAuthProfileStatus? {
        accountAuthProfiles[accountId]
    }

    public func resolvedAccountAuthProfile(for account: AccountRecord) -> AccountAuthProfileStatus {
        accountAuthProfiles[account.id] ?? AccountAuthProfileStatus.fallback(for: account)
    }

    @discardableResult
    public func fetchAccountAuthProfiles(silent: Bool = false) async -> [AccountAuthProfileStatus] {
        isLoadingAccountAuthProfiles = true
        defer { isLoadingAccountAuthProfiles = false }
        do {
            let profiles = try await client.fetchAccountAuthProfiles()
            var nextMap: [String: AccountAuthProfileStatus] = [:]
            for profile in profiles {
                nextMap[profile.accountId] = profile
            }
            accountAuthProfiles = nextMap
            accountAuthError = nil
            return profiles
        } catch {
            accountAuthError = error.localizedDescription
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return []
        }
    }

    @discardableResult
    public func fetchAccountAuthStatus(accountId: String, silent: Bool = false) async -> AccountAuthProfileStatus? {
        activeReauthAccountIds.insert(accountId)
        defer { activeReauthAccountIds.remove(accountId) }
        do {
            let profile = try await client.fetchAccountAuthStatus(accountId: accountId)
            accountAuthProfiles[profile.accountId] = profile
            accountAuthError = nil
            return profile
        } catch {
            accountAuthError = error.localizedDescription
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    @discardableResult
    public func startAccountReauth(
        accountId: String,
        method: AccountReauthMethod
    ) async -> AccountReauthResponse? {
        activeReauthAccountIds.insert(accountId)
        defer { activeReauthAccountIds.remove(accountId) }
        do {
            let response = try await client.startAccountReauth(accountId: accountId, method: method)
            accountAuthProfiles[response.profile.accountId] = response.profile
            accountAuthError = nil
            return response
        } catch {
            accountAuthError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func fetchAccountReauthStatus(accountId: String, silent: Bool = true) async -> AccountReauthResponse? {
        do {
            let response = try await client.fetchAccountReauthStatus(accountId: accountId)
            accountAuthProfiles[response.profile.accountId] = response.profile
            accountAuthError = nil
            return response
        } catch {
            accountAuthError = error.localizedDescription
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    @discardableResult
    public func cancelAccountReauth(accountId: String) async -> AccountReauthResponse? {
        activeReauthAccountIds.insert(accountId)
        defer { activeReauthAccountIds.remove(accountId) }
        do {
            let response = try await client.cancelAccountReauth(accountId: accountId)
            accountAuthProfiles[response.profile.accountId] = response.profile
            accountAuthError = nil
            showBanner(.info, "Cancelled re-authentication for \(response.profile.label)")
            return response
        } catch {
            accountAuthError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func verifyAccountAuth(accountId: String) async -> AccountAuthProfileStatus? {
        activeReauthAccountIds.insert(accountId)
        defer { activeReauthAccountIds.remove(accountId) }
        do {
            let profile = try await client.verifyAccountAuth(accountId: accountId)
            accountAuthProfiles[profile.accountId] = profile
            accountAuthError = nil
            if profile.authState == .ready {
                await refreshSnapshot()
                showBanner(.success, "\(profile.label) authentication verified")
            } else {
                showBanner(.warning, "\(profile.label): \(profile.authState.label)")
            }
            return profile
        } catch {
            accountAuthError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func clearIsolatedBrowserProfile(accountId: String) async -> Bool {
        do {
            try await AccountIsolatedWebProfileManager.shared.clearProfileData(forAccountId: accountId)
            let shortId = AccountBrowserProfileIdentity.shortIdentifier(forAccountId: accountId)
            showBanner(.info, "Cleared isolated local browser profile \(shortId)")
            return true
        } catch {
            showBanner(.error, "Failed to clear isolated browser profile: \(error.localizedDescription)")
            return false
        }
    }

    // MARK: - Worktrees

    public func scanWorktrees(roots: [String] = []) async {
        do {
            let found = try await client.scanWorktrees(roots: roots)
            showBanner(.success, "Scanned \(found.count) worktree(s)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func verifyWorktree(_ id: String, target: VerifyTarget = .quick) async -> String? {
        do {
            let res = try await client.verifyWorktree(worktreeId: id, target: target)
            showBanner(res.passed ? .success : .warning, res.passed ? "Verification passed (\(target.rawValue))" : "Verification failed (\(target.rawValue))")
            await refreshSnapshot()
            return res.output
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func mergeWorktree(_ id: String) async {
        do {
            let res = try await client.mergeWorktree(worktreeId: id)
            showBanner(.success, "Merged into \(res.targetBranch)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func backupWorktree(_ id: String) async {
        do {
            let res = try await client.backupWorktree(worktreeId: id)
            showBanner(.success, "Backed up to \(res.backupRef)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func pruneWorktree(_ id: String) async -> String? {
        do {
            let res = try await client.pruneWorktree(worktreeId: id)
            showBanner(.success, "Pruned worktree (reclaimed \(VibemuxFormat.megabytes(res.reclaimedMb)))")
            await refreshSnapshot()
            return nil
        } catch {
            showBanner(.error, error.localizedDescription)
            return error.localizedDescription
        }
    }

    // MARK: - Mesh & Approvals

    public func registerNode(
        id: String,
        name: String,
        kind: NodeDisplayKind,
        endpoint: String,
        capabilities: [String]
    ) async -> Bool {
        do {
            _ = try await client.registerNode(
                id: id,
                name: name,
                kind: kind,
                endpoint: endpoint,
                capabilities: capabilities
            )
            await refreshSnapshot()
            showBanner(.success, "Registered node \(name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func setNodeOnline(_ nodeId: String, online: Bool) async {
        do {
            _ = try await client.setNodePolicy(nodeId: nodeId, online: online)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    @discardableResult
    public func pingNodes(nodeId: String? = nil) async -> [NodePingResult] {
        isPingingNodes = true
        defer { isPingingNodes = false }
        do {
            let response = try await client.pingNodes(nodeId: nodeId)
            for result in response.results {
                nodePingResults[result.nodeId] = result
            }
            await refreshSnapshot()
            let total = response.results.count
            let reachableCount = response.results.filter(\.reachable).count
            if total == 1, let only = response.results.first {
                if only.reachable {
                    showBanner(.success, "\(only.nodeId) reachable in \(only.formattedLatency)")
                } else {
                    showBanner(.warning, "\(only.nodeId) unreachable\(only.error.map { ": \($0)" } ?? "")")
                }
            } else if total > 0 {
                showBanner(
                    reachableCount == total ? .success : .info,
                    "Pinged \(total) node\(total == 1 ? "" : "s") · \(reachableCount) reachable"
                )
            } else {
                showBanner(.info, "No registered nodes to ping")
            }
            return response.results
        } catch {
            showBanner(.error, error.localizedDescription)
            return []
        }
    }

    @discardableResult
    public func pairPeerNode(
        pairingUrl: String,
        id: String? = nil,
        name: String? = nil,
        kind: NodeDisplayKind? = .mac
    ) async -> NodeRecord? {
        let cleaned = pairingUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return nil }
        isPairingPeerNode = true
        defer { isPairingPeerNode = false }
        do {
            let response = try await client.pairPeerNode(
                pairingUrl: cleaned,
                id: id,
                name: name,
                kind: kind
            )
            await refreshSnapshot()
            showBanner(.success, "Paired peer \(response.node.name)")
            return response.node
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func fetchNodeBootstrapScript(
        host: String,
        kind: NodeDisplayKind = .linuxVps
    ) async -> NodeBootstrapScriptResponse? {
        let cleanedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanedHost.isEmpty else { return nil }
        isLoadingBootstrapScript = true
        defer { isLoadingBootstrapScript = false }
        do {
            let script = try await client.fetchNodeBootstrapScript(host: cleanedHost, kind: kind)
            activeBootstrapScript = script
            return script
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func dispatchBridgeTask(
        targetNodeId: String,
        targetHarness: String,
        prompt: String,
        requiresApproval: Bool
    ) async -> Bool {
        do {
            let task = try await client.dispatchBridgeTask(
                targetNodeId: targetNodeId,
                targetHarness: targetHarness,
                prompt: prompt,
                requiresApproval: requiresApproval
            )
            await refreshSnapshot()
            showBanner(.info, task.status == .pendingApproval ? "Task queued for approval" : "Dispatched bridge task")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func approveBridgeTask(_ taskId: String) async -> Bool {
        do {
            _ = try await client.approveBridgeTask(taskId: taskId)
            showBanner(.success, "Approved task")
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func rejectBridgeTask(_ taskId: String) async -> Bool {
        do {
            _ = try await client.rejectBridgeTask(taskId: taskId)
            showBanner(.info, "Rejected task")
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func attachMcpServer(
        kind: McpAttachmentKind,
        name: String,
        transport: McpTransportKind,
        commandOrUrl: String
    ) async -> Bool {
        do {
            let attachment = try await client.attachMcpServer(
                kind: kind,
                name: name,
                transport: transport,
                commandOrUrl: commandOrUrl
            )
            await refreshSnapshot()
            showBanner(.success, "Attached MCP server \(attachment.name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Pairing

    public func generatePairingCode(overrideBaseURL: String? = nil) async {
        isLoadingPairing = true
        defer { isLoadingPairing = false }
        do {
            activePairing = try await client.createPairing(baseUrl: overrideBaseURL)
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func redeemPairingLink(
        _ rawLink: String,
        deviceLabel: String,
        retryDelaysNanoseconds: [UInt64] = [800_000_000, 1_100_000_000, 1_200_000_000]
    ) async -> Result<PairingRedeemResult, Error> {
        let payload: PairingFragmentPayload
        do {
            payload = try PairingFragmentPayload.decode(from: rawLink)
        } catch {
            showBanner(.error, error.localizedDescription)
            return .failure(error)
        }

        // Dedupe concurrent redemptions for the same single-use pairing code
        if let existingTask = inFlightPairingRedemptions[payload.code] {
            return await existingTask.value
        }

        let task = Task<Result<PairingRedeemResult, Error>, Never> { @MainActor [weak self] in
            guard let self else {
                return .failure(DaemonClientError.networkError("Store deallocated during pairing."))
            }
            defer {
                self.inFlightPairingRedemptions.removeValue(forKey: payload.code)
                self.pairingStatusMessage = nil
            }

            self.pairingStatusMessage = "Connecting to Mac…"
            var lastError: Error?

            for attempt in 0 ... retryDelaysNanoseconds.count {
                do {
                    let redeemed = try await self.client.redeemPairing(
                        targetBaseURL: payload.url,
                        code: payload.code,
                        label: deviceLabel,
                        tlsFingerprintSha256: payload.tlsFingerprintSha256
                    )
                    self.pairingStatusMessage = "Connected! Syncing workspace…"
                    _ = await self.applyConnection(
                        baseURL: payload.url,
                        bearerToken: redeemed.token,
                        tlsFingerprintSha256: payload.tlsFingerprintSha256,
                        persist: true
                    )
                    self.prefilledPairBaseURL = nil
                    self.prefilledPairMacName = nil
                    self.showBanner(
                        .success,
                        payload.isTLSCertPinned
                            ? "Paired with \(payload.url) (TLS Cert-Pinned)"
                            : "Paired with \(payload.url)"
                    )
                    return .success(redeemed)
                } catch {
                    lastError = error
                    let canRetry = attempt < retryDelaysNanoseconds.count && DaemonClientError.isTransientLANError(error)
                    if canRetry {
                        self.pairingStatusMessage = "Connecting to Mac (allow Local Network if prompted)…"
                        try? await Task.sleep(nanoseconds: retryDelaysNanoseconds[attempt])
                        continue
                    }
                    break
                }
            }

            let finalError = lastError ?? DaemonClientError.networkError("Pairing failed.")
            self.showBanner(.error, finalError.localizedDescription)
            return .failure(finalError)
        }

        inFlightPairingRedemptions[payload.code] = task
        return await task.value
    }

    // MARK: - Opt-In Same-Owner iCloud Keychain Bootstrap & Revocable Device Grants

    public func refreshCloudPairingCapability() {
        cloudPairingCapability = cloudBootstrapStore.capability()
        if cloudPairingCapability.isReady {
            syncedBootstrapRecord = try? cloudBootstrapStore.readSyncedBootstrapRecord()
        } else {
            syncedBootstrapRecord = nil
        }
    }

    @discardableResult
    public func fetchBootstrapStatus(silent: Bool = false) async -> BootstrapStatusResponse? {
        refreshCloudPairingCapability()
        if !silent {
            isLoadingBootstrap = true
        }
        defer {
            if !silent {
                isLoadingBootstrap = false
            }
        }
        do {
            let status = try await client.fetchBootstrapStatus()
            bootstrapStatus = status
            cloudBootstrapError = nil
            return status
        } catch {
            if !silent {
                cloudBootstrapError = error.localizedDescription
            }
            return nil
        }
    }

    @discardableResult
    public func enableBootstrap(ttlHours: Int? = 24, rotate: Bool = true) async -> CloudBootstrapRecord? {
        refreshCloudPairingCapability()
        guard cloudPairingCapability.isReady else {
            let reason = cloudPairingCapability.unavailableReason ?? CloudPairingCapability.adHocOrMismatchedReason
            cloudBootstrapError = reason
            cloudBootstrapOptIn = false
            cloudBootstrapStore.isOptedIn = false
            showBanner(.warning, reason)
            return nil
        }

        isMutatingBootstrap = true
        cloudBootstrapError = nil
        defer { isMutatingBootstrap = false }

        do {
            let response = try await client.enableBootstrap(ttlHours: ttlHours, rotate: rotate)
            cloudBootstrapStore.isOptedIn = true
            cloudBootstrapOptIn = true
            try cloudBootstrapStore.publishBootstrapRecord(response.bootstrapRecord)
            syncedBootstrapRecord = response.bootstrapRecord
            _ = await fetchBootstrapStatus(silent: true)
            _ = await fetchDeviceGrants(silent: true)
            showBanner(.success, "Same-Owner iCloud Keychain bootstrap enabled")
            return response.bootstrapRecord
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func disableBootstrap() async -> Bool {
        isMutatingBootstrap = true
        cloudBootstrapError = nil
        defer { isMutatingBootstrap = false }

        do {
            _ = try await client.disableBootstrap()
            try? cloudBootstrapStore.clearBootstrapRecord()
            cloudBootstrapStore.isOptedIn = false
            cloudBootstrapOptIn = false
            syncedBootstrapRecord = nil
            _ = await fetchBootstrapStatus(silent: true)
            showBanner(.info, "Same-Owner auto-pairing disabled & bootstrap secret revoked")
            return true
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func redeemBootstrap(
        baseURL: String? = nil,
        bootstrapSecret: String? = nil,
        deviceId: String? = nil,
        deviceLabel: String? = nil,
        requestedScopes: [String] = DeviceGrantScope.defaultWatchOnlyScopes,
        tlsFingerprintSha256: String? = nil,
        startPolling: Bool = true
    ) async -> Result<BootstrapRedeemPendingResponse, Error> {
        refreshCloudPairingCapability()
        isRedeemingCloudBootstrap = true
        cloudBootstrapError = nil
        defer { isRedeemingCloudBootstrap = false }

        let resolvedBaseURL: String
        let resolvedSecret: String
        let resolvedFingerprint: String?

        if let explicitURL = baseURL?.trimmingCharacters(in: .whitespacesAndNewlines),
           !explicitURL.isEmpty,
           let explicitSecret = bootstrapSecret?.trimmingCharacters(in: .whitespacesAndNewlines),
           !explicitSecret.isEmpty
        {
            resolvedBaseURL = DaemonConnectionConfig.normalizeBaseURL(explicitURL)
            resolvedSecret = explicitSecret
            resolvedFingerprint = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
        } else {
            guard cloudPairingCapability.isReady else {
                let reason = cloudPairingCapability.unavailableReason ?? CloudPairingCapability.adHocOrMismatchedReason
                let err = CloudBootstrapError.capabilityUnavailable(reason)
                cloudBootstrapError = err.localizedDescription
                showBanner(.warning, err.localizedDescription)
                return .failure(err)
            }
            guard let record = (try? cloudBootstrapStore.readSyncedBootstrapRecord()) ?? syncedBootstrapRecord,
                  let endpoint = record.primaryEndpoint
            else {
                let err = DaemonClientError.networkError("No active iCloud Keychain bootstrap record found. Use QR pairing instead.")
                cloudBootstrapError = err.localizedDescription
                showBanner(.warning, err.localizedDescription)
                return .failure(err)
            }
            resolvedBaseURL = DaemonConnectionConfig.normalizeBaseURL(endpoint)
            resolvedSecret = record.bootstrapSecret
            resolvedFingerprint = HostTLSCertificatePinner.normalizeFingerprint(
                tlsFingerprintSha256 ?? record.tlsFingerprintSha256
            )
        }

        // Device-local (non-iCloud-synced!) P-256 identity key binds this enrollment to this physical device.
        let localIdentity = cloudBootstrapStore.loadOrCreateDeviceLocalIdentity()
        let resolvedDeviceId = (deviceId?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? deviceId!.trimmingCharacters(in: .whitespacesAndNewlines)
            : localIdentity.deviceId
        let resolvedDeviceLabel = (deviceLabel?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            ? deviceLabel!.trimmingCharacters(in: .whitespacesAndNewlines)
            : clientLabel

        do {
            let pending = try await client.redeemBootstrap(
                baseURL: resolvedBaseURL,
                bootstrapSecret: resolvedSecret,
                deviceId: resolvedDeviceId,
                deviceLabel: resolvedDeviceLabel,
                devicePublicKey: localIdentity.publicKeyBase64,
                requestedScopes: requestedScopes,
                tlsFingerprintSha256: resolvedFingerprint
            )
            let tracked = ActivePendingBootstrapEnrollment(
                baseURL: resolvedBaseURL,
                enrollmentId: pending.enrollmentId,
                approvalCode: pending.approvalCode,
                claimSecret: pending.claimSecret,
                deviceId: resolvedDeviceId,
                devicePublicKey: localIdentity.publicKeyBase64,
                deviceKeyFingerprint: pending.deviceKeyFingerprint ?? localIdentity.keyFingerprint,
                hostName: pending.hostName,
                expiresAt: pending.expiresAt,
                transportSecurity: pending.transportSecurity,
                tlsFingerprintSha256: resolvedFingerprint
            )
            activePendingBootstrapEnrollment = tracked
            showBanner(.info, "Verify code \(pending.approvalCode) on your Mac to approve pairing")
            if startPolling {
                startPollingPendingEnrollmentClaim()
            }
            return .success(pending)
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return .failure(error)
        }
    }

    public func cancelPendingBootstrapEnrollment() {
        enrollmentClaimPollTask?.cancel()
        enrollmentClaimPollTask = nil
        activePendingBootstrapEnrollment = nil
    }

    @discardableResult
    public func claimPendingEnrollmentOnce(
        persistLocalToken: Bool = true
    ) async -> Result<EnrollmentClaimResponse, Error> {
        guard let pending = activePendingBootstrapEnrollment else {
            return .failure(DaemonClientError.networkError("No pending bootstrap enrollment to claim."))
        }
        do {
            let claimed = try await client.claimEnrollment(
                baseURL: pending.baseURL,
                enrollmentId: pending.enrollmentId,
                claimSecret: pending.claimSecret,
                deviceId: pending.deviceId,
                devicePublicKey: pending.devicePublicKey,
                tlsFingerprintSha256: pending.tlsFingerprintSha256
            )
            if claimed.isApproved, let token = claimed.deviceToken {
                cancelPendingBootstrapEnrollment()
                // Save ONLY the minted per-device revocable `vbm_dev_...` token into device-local Keychain!
                _ = await applyConnection(
                    baseURL: pending.baseURL,
                    bearerToken: token,
                    tlsFingerprintSha256: pending.tlsFingerprintSha256,
                    persist: persistLocalToken
                )
                let host = claimed.hostName ?? pending.hostName ?? pending.baseURL
                showBanner(.success, "Approved & connected to \(host)")
            }
            return .success(claimed)
        } catch {
            if let clientErr = error as? DaemonClientError,
               clientErr.errorCode == "ENROLLMENT_DENIED"
                || clientErr.errorCode == "ENROLLMENT_EXPIRED"
                || clientErr.errorCode == "ENROLLMENT_ALREADY_CLAIMED"
            {
                cancelPendingBootstrapEnrollment()
            }
            cloudBootstrapError = error.localizedDescription
            return .failure(error)
        }
    }

    public func startPollingPendingEnrollmentClaim(
        intervalNanoseconds: UInt64 = 1_500_000_000,
        persistLocalToken: Bool = true
    ) {
        enrollmentClaimPollTask?.cancel()
        enrollmentClaimPollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: intervalNanoseconds)
                guard let self, !Task.isCancelled else { break }
                guard let pending = self.activePendingBootstrapEnrollment else { break }
                if Date().timeIntervalSince1970 * 1000.0 >= pending.expiresAt {
                    self.cancelPendingBootstrapEnrollment()
                    self.cloudBootstrapError = "Pending approval expired. Request a fresh enrollment or scan QR."
                    self.showBanner(.warning, "Pending Mac approval expired")
                    break
                }
                let result = await self.claimPendingEnrollmentOnce(persistLocalToken: persistLocalToken)
                switch result {
                case .success(let claim):
                    if claim.isApproved {
                        return
                    }
                case .failure(let err):
                    if self.activePendingBootstrapEnrollment == nil {
                        self.showBanner(.error, err.localizedDescription)
                        return
                    }
                }
            }
        }
    }

    @discardableResult
    public func fetchPendingEnrollments(silent: Bool = false) async -> [PendingEnrollmentRecord] {
        if !silent {
            isLoadingPendingEnrollments = true
        }
        defer {
            if !silent {
                isLoadingPendingEnrollments = false
            }
        }
        do {
            let list = try await client.fetchPendingEnrollments()
            pendingEnrollments = list
            return list
        } catch {
            if !silent {
                cloudBootstrapError = error.localizedDescription
            }
            return pendingEnrollments
        }
    }

    @discardableResult
    public func approvePendingEnrollment(
        enrollmentId: String,
        allowGlassControl: Bool = false
    ) async -> Bool {
        decidingEnrollmentId = enrollmentId
        defer { decidingEnrollmentId = nil }
        let scopes = allowGlassControl
            ? DeviceGrantScope.watchAndControlScopes
            : DeviceGrantScope.defaultWatchOnlyScopes
        do {
            _ = try await client.approveEnrollment(enrollmentId: enrollmentId, scopes: scopes)
            _ = await fetchPendingEnrollments(silent: true)
            _ = await fetchDeviceGrants(silent: true)
            _ = await fetchBootstrapStatus(silent: true)
            showBanner(
                .success,
                allowGlassControl
                    ? "Approved device (Watch + Control)"
                    : "Approved device (Watch-only)"
            )
            return true
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func denyPendingEnrollment(enrollmentId: String) async -> Bool {
        decidingEnrollmentId = enrollmentId
        defer { decidingEnrollmentId = nil }
        do {
            _ = try await client.denyEnrollment(enrollmentId: enrollmentId)
            _ = await fetchPendingEnrollments(silent: true)
            _ = await fetchBootstrapStatus(silent: true)
            showBanner(.info, "Denied device enrollment")
            return true
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func fetchDeviceGrants(silent: Bool = false) async -> [DeviceGrantPublicRecord] {
        if !silent {
            isLoadingDeviceGrants = true
        }
        defer {
            if !silent {
                isLoadingDeviceGrants = false
            }
        }
        do {
            let grants = try await client.fetchDeviceGrants()
            deviceGrants = grants
            return grants
        } catch {
            if let clientErr = error as? DaemonClientError,
               clientErr.httpStatus == 403 && clientErr.errorCode == "ADMIN_REQUIRED"
            {
                deviceGrants = []
                return []
            }
            if !silent {
                cloudBootstrapError = error.localizedDescription
            }
            return deviceGrants
        }
    }

    @discardableResult
    public func revokeDeviceGrant(grantId: String) async -> Bool {
        revokingGrantId = grantId
        defer { revokingGrantId = nil }
        do {
            let response = try await client.revokeDeviceGrant(grantId: grantId)
            if response.bootstrapInvalidated == true {
                try? cloudBootstrapStore.clearBootstrapRecord()
                cloudBootstrapStore.isOptedIn = false
                cloudBootstrapOptIn = false
                syncedBootstrapRecord = nil
            }
            _ = await fetchDeviceGrants(silent: true)
            _ = await fetchPendingEnrollments(silent: true)
            _ = await fetchBootstrapStatus(silent: true)
            showBanner(
                .info,
                response.bootstrapInvalidated == true
                    ? "Revoked device grant & disabled bootstrap secret"
                    : "Revoked device grant"
            )
            return true
        } catch {
            cloudBootstrapError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Search & Notifications

    public func searchTranscripts(_ query: String) async -> [SearchHit] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return [] }
        do {
            return try await client.searchTranscripts(query: trimmed, limit: 20)
        } catch {
            return []
        }
    }

    public func showBanner(_ kind: VibemuxBanner.Kind, _ message: String) {
        bannerDismissTask?.cancel()
        withAnimation(.easeOut(duration: 0.18)) {
            banner = VibemuxBanner(kind: kind, message: message)
        }
        bannerDismissTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_200_000_000)
            guard let self, !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.2)) {
                self.banner = nil
            }
        }
    }

    // MARK: - Wave E: Live Web Preview, Tailscale Proxy, VNC Screen Bridge, Antigravity & @vault

    public var isRemoteDaemonClient: Bool {
        !DaemonConnectionConfig.isLoopbackURL(config.baseURL)
    }

    public func previewUrls(for sessionId: String? = nil) -> [PreviewUrlEntry] {
        guard let sid = sessionId ?? selectedSessionId else { return [] }
        return previewUrlsBySession[sid] ?? []
    }

    public func toggleWebPreview() {
        withAnimation(VibemuxMotion.panelSpring) {
            showWebPreview.toggle()
        }
        if showWebPreview {
            Task {
                await refreshPreviewUrls(sessionId: selectedSessionId, silent: true)
                if webPreviewURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                   let first = previewUrls(for: selectedSessionId).first
                {
                    webPreviewURL = first.url
                    webPreviewLoadNonce &+= 1
                }
            }
        }
    }

    public func openWebPreview(url: String, title: String? = nil) {
        guard WebPreviewURLValidator.normalizedInputHTTPURL(url) != nil else {
            showBanner(.warning, "Only http:// and https:// URLs can open in Live Preview.")
            return
        }
        webPreviewURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        webPreviewTitle = title
        webPreviewLoadNonce &+= 1
        #if os(iOS)
        if activeSheet != nil {
            activeSheet = nil
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 350_000_000)
                guard let self else { return }
                withAnimation(VibemuxMotion.panelSpring) {
                    self.showWebPreview = true
                }
            }
        } else {
            withAnimation(VibemuxMotion.panelSpring) {
                showWebPreview = true
            }
        }
        #else
        withAnimation(VibemuxMotion.panelSpring) {
            showWebPreview = true
        }
        #endif
        if let sid = selectedSessionId {
            Task { await refreshPreviewUrls(sessionId: sid, silent: true) }
        }
    }

    public func closeWebPreview() {
        withAnimation(VibemuxMotion.panelSpring) {
            showWebPreview = false
        }
    }

    public func refreshPreviewUrls(sessionId explicitSessionId: String? = nil, silent: Bool = true) async {
        guard let sid = explicitSessionId ?? selectedSessionId else { return }
        if !silent {
            isLoadingPreviewUrls = true
        }
        defer {
            if !silent {
                isLoadingPreviewUrls = false
            }
        }
        do {
            let res = try await client.fetchSessionPreviewUrls(sessionId: sid)
            previewUrlsBySession[sid] = res.urls
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
        }
    }

    public func ensurePreviewSessionToken() async -> String? {
        let nowMs = Date().timeIntervalSince1970 * 1000
        if let existing = cachedPreviewToken,
           !existing.isEmpty,
           cachedPreviewTokenExpiresAt > nowMs + 60_000
        {
            return existing
        }
        do {
            let session = try await client.createPreviewSession()
            cachedPreviewToken = session.token
            cachedPreviewTokenExpiresAt = session.expiresAt
            return session.token
        } catch {
            return nil
        }
    }

    public func resolvePreviewLoadURL(for entry: PreviewUrlEntry) async -> URL? {
        let token: String?
        if isRemoteDaemonClient && entry.isLoopback && entry.proxyPath != nil {
            token = await ensurePreviewSessionToken()
        } else {
            token = nil
        }
        return WebPreviewURLValidator.resolvePreviewURL(
            entry: entry,
            daemonBaseURL: config.baseURL,
            previewToken: token
        )
    }

    public func resolvePreviewLoadURL(forManualInput raw: String) async -> URL? {
        guard let parsed = WebPreviewURLValidator.normalizedInputHTTPURL(raw) else { return nil }
        let host = parsed.host?.lowercased() ?? ""
        let token: String?
        if isRemoteDaemonClient && (host == "localhost" || host == "127.0.0.1") {
            token = await ensurePreviewSessionToken()
        } else {
            token = nil
        }
        return WebPreviewURLValidator.resolveManualPreviewURL(
            raw,
            daemonBaseURL: config.baseURL,
            previewToken: token
        )
    }

    @discardableResult
    public func uploadPreviewScreenshot(
        _ pngData: Data,
        sessionId explicitSessionId: String? = nil
    ) async -> AttachmentRecord? {
        guard let targetSessionId = explicitSessionId ?? selectedSessionId else {
            showBanner(.warning, "Select an active session to attach a screenshot.")
            return nil
        }
        guard !pngData.isEmpty else {
            showBanner(.error, "Preview screenshot capture was empty.")
            return nil
        }
        let filename = "preview-\(Int(Date().timeIntervalSince1970)).png"
        return await uploadAttachment(
            sessionId: targetSessionId,
            filename: filename,
            mimeType: "image/png",
            data: pngData
        )
    }

    // MARK: - Wave E: Mesh Node Remote Screen / VNC URL

    @discardableResult
    public func setNodeScreenUrl(nodeId: String, vncUrl: String?) async -> NodeScreenResponse? {
        let cleaned = vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let cleaned, !cleaned.isEmpty, WebPreviewURLValidator.validatedScreenURL(cleaned) == nil {
            showBanner(.error, "Screen URL must start with vnc://, http://, or https://")
            return nil
        }
        isUpdatingNodeScreen = true
        defer { isUpdatingNodeScreen = false }
        do {
            let res = try await client.setNodeScreenUrl(
                nodeId: nodeId,
                vncUrl: (cleaned?.isEmpty == false) ? cleaned : nil
            )
            await refreshSnapshot()
            if res.vncUrl != nil {
                showBanner(.success, "Saved remote screen URL for \(nodeId)")
            } else {
                showBanner(.info, "Cleared remote screen URL for \(nodeId)")
            }
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    // MARK: - Wave E: Antigravity Local Conversation Create & Pin/Star

    @discardableResult
    public func createAntigravityChat(
        prompt: String,
        title: String? = nil,
        model: AntigravityModelTier = .flash,
        tags: [String]? = nil
    ) async -> AntigravityConversationRef? {
        let trimmedPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedPrompt.isEmpty else { return nil }
        isCreatingAntigravityChat = true
        antigravityCreateError = nil
        defer { isCreatingAntigravityChat = false }
        do {
            let res = try await client.createAntigravityChat(
                prompt: trimmedPrompt,
                title: title,
                model: model,
                tags: tags
            )
            await refreshDiscoveredChats(silent: true)
            if let match = discoveredChats.first(where: { $0.source == .antigravity && $0.id == res.conversation.id }) {
                selectDiscoveredChat(match)
            }
            let display = res.conversation.title.isEmpty ? "Antigravity Chat" : res.conversation.title
            showBanner(.success, "Started \(display)")
            return res.conversation
        } catch let err as DaemonClientError {
            if err.errorCode == "ANTIGRAVITY_UNAVAILABLE" || err.httpStatus == 503 {
                antigravityCreateError = "Antigravity Language Server isn't attached on the daemon host right now. Open Antigravity locally and try again."
            } else {
                antigravityCreateError = err.localizedDescription
            }
            return nil
        } catch {
            antigravityCreateError = error.localizedDescription
            return nil
        }
    }

    @discardableResult
    public func updateAntigravityChat(
        id: String,
        title: String? = nil,
        pinned: Bool? = nil,
        starred: Bool? = nil,
        archived: Bool? = nil
    ) async -> Bool {
        do {
            _ = try await client.updateAntigravityChat(
                id: id,
                title: title,
                pinned: pinned,
                starred: starred,
                archived: archived
            )
            if let pinned {
                if pinned {
                    antigravityPinnedIds.insert(id)
                } else {
                    antigravityPinnedIds.remove(id)
                }
            }
            if let starred {
                if starred {
                    antigravityStarredIds.insert(id)
                } else {
                    antigravityStarredIds.remove(id)
                }
            }
            await refreshDiscoveredChats(silent: true)
            if let pinned {
                showBanner(.success, pinned ? "Pinned Antigravity chat" : "Unpinned Antigravity chat")
            } else if let starred {
                showBanner(.success, starred ? "Starred Antigravity chat" : "Removed star from Antigravity chat")
            } else if archived == true {
                showBanner(.info, "Archived Antigravity chat")
            } else {
                showBanner(.success, "Updated Antigravity chat")
            }
            return true
        } catch let err as DaemonClientError {
            if err.errorCode == "ANTIGRAVITY_UNAVAILABLE" || err.httpStatus == 503 {
                showBanner(.warning, "Antigravity LS isn't attached on the daemon host right now.")
            } else {
                showBanner(.error, err.localizedDescription)
            }
            return false
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Wave E: Nubstack @vault Memory & Zero-Leak Secret Pointer Chips

    public func refreshVaultStatus(silent: Bool = true) async {
        if !silent {
            isLoadingVaultStatus = true
        }
        defer {
            if !silent {
                isLoadingVaultStatus = false
            }
        }
        do {
            vaultStatus = try await client.fetchVaultStatus()
        } catch {
            // Older daemons without /api/vault/status fail silently
        }
    }

    public func searchVault(
        query: String,
        limit: Int = 12,
        includeSecrets: Bool = true,
        kind: VaultSearchKind = .all
    ) async -> VaultSearchResponse? {
        do {
            return try await client.searchVault(query: query, limit: limit, includeSecrets: includeSecrets, kind: kind)
        } catch {
            return nil
        }
    }

    public func fetchVaultItemDetail(id: String) async -> VaultItemDetailRecord? {
        do {
            let res = try await client.fetchVaultItemDetail(id: id)
            return res.item
        } catch {
            return nil
        }
    }

    public func pendingVaultAttachments(for sessionId: String) -> [PendingVaultAttachment] {
        pendingVaultAttachmentsBySession[sessionId] ?? []
    }

    public func addPendingVaultItem(_ item: VaultItemRecord, sessionId explicitSessionId: String? = nil) {
        guard let sid = explicitSessionId ?? selectedSessionId else { return }
        let entry = PendingVaultAttachment.item(item)
        var list = pendingVaultAttachmentsBySession[sid] ?? []
        if !list.contains(where: { $0.id == entry.id }) {
            list.append(entry)
            pendingVaultAttachmentsBySession[sid] = list
        }
    }

    public func addPendingVaultSecret(_ secret: VaultSecretRecord, sessionId explicitSessionId: String? = nil) {
        guard let sid = explicitSessionId ?? selectedSessionId else { return }
        let entry = PendingVaultAttachment.secret(secret)
        var list = pendingVaultAttachmentsBySession[sid] ?? []
        if !list.contains(where: { $0.id == entry.id }) {
            list.append(entry)
            pendingVaultAttachmentsBySession[sid] = list
        }
    }

    public func removePendingVaultAttachment(id: String, sessionId: String) {
        guard var list = pendingVaultAttachmentsBySession[sessionId] else { return }
        list.removeAll { $0.id == id }
        if list.isEmpty {
            pendingVaultAttachmentsBySession.removeValue(forKey: sessionId)
        } else {
            pendingVaultAttachmentsBySession[sessionId] = list
        }
    }

    public func clearPendingVaultAttachments(for sessionId: String) {
        pendingVaultAttachmentsBySession.removeValue(forKey: sessionId)
    }

    // MARK: - Wave G: Multi-Client PTY Control Lease (iPhone Watch Mode vs Explicit Take Over)

    public var requiresExplicitControlLease: Bool {
        clientKind == .ios
    }

    public func controlState(for sessionId: String) -> SessionControlState? {
        sessionControls[sessionId] ?? session(for: sessionId)?.control
    }

    public func isControllingSession(_ sessionId: String) -> Bool {
        if requiresExplicitControlLease {
            guard let localEpoch = activeControlEpochs[sessionId] else { return false }
            if let remote = controlState(for: sessionId) {
                return remote.controllerClientId == clientId && remote.epoch == localEpoch
            }
            return true
        } else {
            return !(controlState(for: sessionId)?.isHeldByRemote ?? false)
        }
    }

    public func isWatchMode(for sessionId: String) -> Bool {
        requiresExplicitControlLease && !isControllingSession(sessionId)
    }

    public func isRemoteControlling(_ sessionId: String) -> Bool {
        !requiresExplicitControlLease && (controlState(for: sessionId)?.isHeldByRemote == true)
    }

    public func controlRole(for sessionId: String) -> SessionControlRole {
        isControllingSession(sessionId) ? .control : .watch
    }

    public func refreshSessionControl(sessionId: String) async -> SessionControlState? {
        do {
            let res = try await client.fetchSessionControl(sessionId: sessionId)
            applyControlUpdate(res.control, sessionId: sessionId)
            return res.control
        } catch {
            return nil
        }
    }

    @discardableResult
    public func takeOverSessionControl(
        sessionId: String,
        cols: Int? = nil,
        rows: Int? = nil
    ) async -> SessionControlState? {
        isUpdatingControlSessionIds.insert(sessionId)
        defer { isUpdatingControlSessionIds.remove(sessionId) }
        do {
            let res = try await client.takeOverSessionControl(
                sessionId: sessionId,
                clientId: clientId,
                clientKind: clientKind,
                label: clientLabel,
                cols: cols,
                rows: rows
            )
            sessionControls[sessionId] = res.control
            activeControlEpochs[sessionId] = res.control.epoch
            startControlHeartbeat(sessionId: sessionId, epoch: res.control.epoch)
            if sessionStreamTasks[sessionId] != nil && sessionStreamRoles[sessionId] != .control {
                attachSessionStream(sessionId: sessionId)
            }
            showBanner(.success, "Took control (\(res.control.activeDimensionsLabel))")
            return res.control
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func releaseSessionControl(
        sessionId: String,
        silent: Bool = false
    ) async -> SessionControlState? {
        let previousEpoch = activeControlEpochs.removeValue(forKey: sessionId)
        controlHeartbeatTasks[sessionId]?.cancel()
        controlHeartbeatTasks.removeValue(forKey: sessionId)
        resizeDebounceTasks[sessionId]?.cancel()
        resizeDebounceTasks.removeValue(forKey: sessionId)

        if sessionStreamTasks[sessionId] != nil && sessionStreamRoles[sessionId] != .watch {
            attachSessionStream(sessionId: sessionId)
        }

        guard previousEpoch != nil || controlState(for: sessionId)?.controllerClientId == clientId else {
            return controlState(for: sessionId)
        }

        isUpdatingControlSessionIds.insert(sessionId)
        defer { isUpdatingControlSessionIds.remove(sessionId) }

        do {
            let res = try await client.releaseSessionControl(
                sessionId: sessionId,
                clientId: clientId,
                controlEpoch: previousEpoch
            )
            sessionControls[sessionId] = res.control
            if !silent {
                showBanner(.info, "Returned to Watch mode")
            }
            return res.control
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    public func releaseAllControlledSessions() {
        let controlledIds = Array(activeControlEpochs.keys)
        guard !controlledIds.isEmpty else { return }
        for sid in controlledIds {
            let epoch = activeControlEpochs.removeValue(forKey: sid)
            controlHeartbeatTasks[sid]?.cancel()
            controlHeartbeatTasks.removeValue(forKey: sid)
            resizeDebounceTasks[sid]?.cancel()
            resizeDebounceTasks.removeValue(forKey: sid)
            if sessionStreamTasks[sid] != nil && sessionStreamRoles[sid] != .watch {
                attachSessionStream(sessionId: sid)
            }
            Task { [client, clientId] in
                _ = try? await client.releaseSessionControl(
                    sessionId: sid,
                    clientId: clientId,
                    controlEpoch: epoch
                )
            }
        }
    }

    public func handleAppDidEnterBackgroundOrInactive() {
        if requiresExplicitControlLease {
            releaseAllControlledSessions()
        }
    }

    @discardableResult
    public func reclaimSessionControl(
        sessionId: String,
        cols: Int? = nil,
        rows: Int? = nil
    ) async -> SessionControlState? {
        isUpdatingControlSessionIds.insert(sessionId)
        defer { isUpdatingControlSessionIds.remove(sessionId) }

        let measured = lastMeasuredHostDimensions[sessionId]
        let existing = controlState(for: sessionId)
        let targetCols = cols ?? measured?.cols ?? existing?.hostCols
        let targetRows = rows ?? measured?.rows ?? existing?.hostRows

        do {
            let res = try await client.reclaimSessionControl(
                sessionId: sessionId,
                clientId: clientId,
                clientKind: clientKind,
                label: clientLabel,
                cols: targetCols,
                rows: targetRows
            )
            sessionControls[sessionId] = res.control
            showBanner(.success, "Reclaimed control (\(res.control.activeDimensionsLabel))")
            await refreshSnapshot()
            return res.control
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func applyControlUpdate(
        _ control: SessionControlState,
        sessionId: String,
        fromSnapshot: Bool = false
    ) {
        if fromSnapshot, let existing = sessionControls[sessionId], control.epoch < existing.epoch {
            return
        }
        sessionControls[sessionId] = control

        if requiresExplicitControlLease, let heldEpoch = activeControlEpochs[sessionId] {
            let stillOwned = (control.controllerClientId == clientId && control.epoch == heldEpoch)
            if !stillOwned {
                let message: String
                if control.controllerKind == .mac || control.controllerKind == nil {
                    message = "Mac reclaimed control"
                } else {
                    let who = control.controllerLabel?.trimmingCharacters(in: .whitespacesAndNewlines)
                    message = "\(who?.isEmpty == false ? who! : "Another client") took control"
                }
                dropLocalControl(sessionId: sessionId, notifyMessage: message, reattachStream: true)
            }
        }
    }

    private func dropLocalControl(
        sessionId: String,
        notifyMessage: String?,
        reattachStream: Bool
    ) {
        activeControlEpochs.removeValue(forKey: sessionId)
        controlHeartbeatTasks[sessionId]?.cancel()
        controlHeartbeatTasks.removeValue(forKey: sessionId)
        resizeDebounceTasks[sessionId]?.cancel()
        resizeDebounceTasks.removeValue(forKey: sessionId)
        if reattachStream && sessionStreamTasks[sessionId] != nil && sessionStreamRoles[sessionId] != .watch {
            attachSessionStream(sessionId: sessionId)
        }
        if let notifyMessage, !notifyMessage.isEmpty {
            showBanner(.info, notifyMessage)
        }
    }

    private func startControlHeartbeat(sessionId: String, epoch: Int) {
        controlHeartbeatTasks[sessionId]?.cancel()
        let intervalNs = controlHeartbeatIntervalNanoseconds
        controlHeartbeatTasks[sessionId] = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: intervalNs)
                guard let self, !Task.isCancelled else { return }
                guard self.activeControlEpochs[sessionId] == epoch else { return }
                do {
                    let res = try await self.client.heartbeatSessionControl(
                        sessionId: sessionId,
                        clientId: self.clientId,
                        controlEpoch: epoch
                    )
                    self.applyControlUpdate(res.control, sessionId: sessionId)
                } catch {
                    if self.handleControlRejectionIfNeeded(error, sessionId: sessionId) {
                        return
                    }
                }
            }
        }
    }

    @discardableResult
    private func handleControlRejectionIfNeeded(_ error: Error, sessionId: String) -> Bool {
        guard let clientError = error as? DaemonClientError,
              let code = clientError.errorCode
        else { return false }

        switch code {
        case "STALE_CONTROL_EPOCH", "CONTROL_REQUIRED", "WATCH_MODE_READ_ONLY", "CONTROL_HELD_BY_OTHER":
            if requiresExplicitControlLease {
                dropLocalControl(
                    sessionId: sessionId,
                    notifyMessage: code == "STALE_CONTROL_EPOCH" ? "Mac reclaimed control" : "Returned to Watch mode",
                    reattachStream: true
                )
            } else if code == "CONTROL_HELD_BY_OTHER" {
                showBanner(.info, "Control is held by another device — click Reclaim Control")
            }
            Task { _ = await self.refreshSessionControl(sessionId: sessionId) }
            return true
        default:
            return false
        }
    }

    // MARK: - Wave G: Same-ID Antigravity Continuation

    @discardableResult
    public func fetchAntigravityEligibility(
        id: String,
        silent: Bool = true
    ) async -> AntigravityContinuationEligibility? {
        if !silent {
            isCheckingAntigravityEligibility = true
        }
        defer {
            if !silent {
                isCheckingAntigravityEligibility = false
            }
        }
        do {
            let eligibility = try await client.fetchAntigravityEligibility(id: id)
            antigravityEligibilityById[id] = eligibility
            return eligibility
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    public func continueAntigravityChat(
        id: String,
        text: String,
        idempotencyKey: String,
        title: String? = nil,
        allowWhileActive: Bool = false
    ) async -> Result<AntigravityContinueResponse, Error> {
        isContinuingAntigravityChat = true
        defer { isContinuingAntigravityChat = false }
        do {
            let res = try await client.continueAntigravityChat(
                id: id,
                text: text,
                idempotencyKey: idempotencyKey,
                title: title,
                allowWhileActive: allowWhileActive
            )
            if res.deduplicated {
                showBanner(.info, "Message already delivered to Antigravity (\(id.prefix(8)))")
            } else if res.queuedWhileActive {
                showBanner(.info, "Queued into active Antigravity turn (\(id.prefix(8)))")
            } else {
                showBanner(.success, "Sent to Antigravity (\(id.prefix(8)))")
            }
            Task {
                await refreshDiscoveredChats(silent: true)
                await loadDiscoveredChatDetail(source: .antigravity, id: id, silent: true)
                _ = await fetchAntigravityEligibility(id: id, silent: true)
            }
            return .success(res)
        } catch let err as DaemonClientError {
            if err.errorCode == "TURN_IN_PROGRESS" {
                showBanner(.warning, "Turn in progress — enable Queue While Running or wait for idle")
                Task { _ = await fetchAntigravityEligibility(id: id, silent: true) }
            } else if err.errorCode == "CONTINUATION_INELIGIBLE" || err.errorCode == "ANTIGRAVITY_UNAVAILABLE" {
                showBanner(.warning, err.localizedDescription)
                Task { _ = await fetchAntigravityEligibility(id: id, silent: true) }
            } else {
                showBanner(.error, err.localizedDescription)
            }
            return .failure(err)
        } catch {
            showBanner(.error, error.localizedDescription)
            return .failure(error)
        }
    }

    // MARK: - Wave G: Optional Local Smithers (smthrs) Automations

    public func selectAutomations(projectId: String? = nil) {
        showAutomations = true
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil

        if let projectId, !projectId.isEmpty {
            selectedAutomationsProjectId = projectId
        } else if selectedAutomationsProjectId == nil {
            selectedAutomationsProjectId = selectedProject?.id ?? projects.first?.id
        }

        if let targetId = selectedAutomationsProjectId {
            Task { _ = await refreshAutomations(projectId: targetId, silent: false) }
        }
    }

    public func currentAutomationsResponse(for projectId: String? = nil) -> AutomationsResponse? {
        guard let pid = projectId ?? selectedAutomationsProjectId else { return nil }
        return automationsByProject[pid]
    }

    @discardableResult
    public func refreshAutomations(
        projectId explicitProjectId: String? = nil,
        silent: Bool = false
    ) async -> AutomationsResponse? {
        guard let pid = explicitProjectId ?? selectedAutomationsProjectId, !pid.isEmpty else {
            return nil
        }
        if !silent {
            isLoadingAutomations = true
            automationsError = nil
        }
        defer {
            if !silent {
                isLoadingAutomations = false
            }
        }
        do {
            let res = try await client.fetchAutomations(projectId: pid)
            automationsByProject[pid] = res
            automationsError = nil
            return res
        } catch {
            if !silent {
                automationsError = error.localizedDescription
            }
            return nil
        }
    }

    @discardableResult
    public func registerAutomation(
        projectId: String,
        id: String,
        flowId: String,
        cron: String,
        timezone: String? = nil,
        overlap: String? = nil,
        catchUp: String? = nil,
        maxCatchUp: Int? = nil,
        enabled: Bool = false
    ) async -> Bool {
        isRegisteringAutomation = true
        defer { isRegisteringAutomation = false }
        do {
            _ = try await client.registerAutomation(
                projectId: projectId,
                id: id,
                flowId: flowId,
                cron: cron,
                timezone: timezone,
                overlap: overlap,
                catchUp: catchUp,
                maxCatchUp: maxCatchUp,
                enabled: enabled
            )
            showBanner(.success, enabled ? "Registered & enabled automation \(id)" : "Registered automation \(id) (paused)")
            _ = await refreshAutomations(projectId: projectId, silent: true)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func pauseAutomation(projectId: String, id: String) async -> Bool {
        isMutatingAutomationId = id
        defer { if isMutatingAutomationId == id { isMutatingAutomationId = nil } }
        do {
            _ = try await client.pauseAutomation(projectId: projectId, id: id)
            showBanner(.info, "Paused automation \(id)")
            _ = await refreshAutomations(projectId: projectId, silent: true)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func resumeAutomation(projectId: String, id: String) async -> Bool {
        isMutatingAutomationId = id
        defer { if isMutatingAutomationId == id { isMutatingAutomationId = nil } }
        do {
            _ = try await client.resumeAutomation(projectId: projectId, id: id)
            showBanner(.success, "Resumed automation \(id)")
            _ = await refreshAutomations(projectId: projectId, silent: true)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func fireAutomation(
        projectId: String,
        id: String,
        nowMs: () -> Int64 = { Int64((Date().timeIntervalSince1970 * 1000.0).rounded()) }
    ) async -> AutomationFireResponse? {
        guard let occurrence = automationRunNowTracker.beginOrReuseOccurrence(
            projectId: projectId,
            triggerId: id,
            nowMs: nowMs
        ) else {
            return nil
        }
        isMutatingAutomationId = id
        defer { if isMutatingAutomationId == id { isMutatingAutomationId = nil } }

        do {
            let res = try await client.fireAutomation(
                projectId: projectId,
                id: id,
                occurrence: occurrence
            )
            automationRunNowTracker.finish(projectId: projectId, triggerId: id, succeeded: true)
            if !res.schedulerRunning {
                showBanner(.warning, "Queued (scheduler stopped) — start smthrs triggers serve to execute")
            } else {
                showBanner(.success, "Queued automation \(id)")
            }
            _ = await refreshAutomations(projectId: projectId, silent: true)
            return res
        } catch {
            automationRunNowTracker.finish(projectId: projectId, triggerId: id, succeeded: false)
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    // MARK: - T3-Grade Structured Turns, Plan Mode, Provider Hot-Swap, Git Ship & Project Scripts

    public func turns(for sessionId: String) -> [StructuredTurn] {
        turnsBySessionId[sessionId] ?? []
    }

    public func items(for sessionId: String) -> [StructuredItem] {
        itemsBySessionId[sessionId] ?? []
    }

    public func isStructuredTurnRunning(for sessionId: String) -> Bool {
        if let latest = turnsBySessionId[sessionId]?.last, latest.status.isActive {
            return true
        }
        if let sess = session(for: sessionId), sess.isStructuredMode {
            let st = effectiveStatus(for: sess)
            return st == .working || st == .blocked
        }
        return false
    }

    public func gitShipStatus(for sessionId: String) -> GitShipStatus? {
        gitShipStatusBySessionId[sessionId]
    }

    public func projectScripts(for projectId: String) -> [ProjectScript] {
        projectScriptsByProjectId[projectId] ?? []
    }

    public func requestComposerFocus() {
        composerFocusTrigger &+= 1
    }

    public func applyStructuredEvent(_ event: StructuredStreamEvent, fallbackSessionId: String) {
        switch event {
        case .turnUpsert(let sid, let turn, _):
            let resolvedSid = sid.isEmpty ? fallbackSessionId : sid
            flushPendingStructuredDeltas()
            upsertStructuredTurn(turn, sessionId: resolvedSid)
            switch turn.status {
            case .running:
                liveStatuses[resolvedSid] = .working
                liveOscStates[resolvedSid] = .working
            case .waiting:
                liveStatuses[resolvedSid] = .blocked
                liveOscStates[resolvedSid] = .blocked
            case .completed:
                liveStatuses[resolvedSid] = .done
                liveOscStates[resolvedSid] = .done
            case .interrupted, .failed, .rolledBack:
                liveStatuses[resolvedSid] = .idle
                liveOscStates[resolvedSid] = .idle
            }

        case .itemUpsert(let sid, let item, _):
            let resolvedSid = sid.isEmpty ? fallbackSessionId : sid
            flushPendingStructuredDeltas()
            upsertStructuredItem(item, sessionId: resolvedSid)

        case .itemDelta(let sid, let turnId, let itemId, let field, let delta, let ts):
            let resolvedSid = sid.isEmpty ? fallbackSessionId : sid
            guard !delta.isEmpty else { return }
            let key = PendingStructuredDeltaKey(
                sessionId: resolvedSid,
                turnId: turnId,
                itemId: itemId,
                field: field
            )
            if var existing = pendingStructuredDeltas[key] {
                existing.delta += delta
                existing.ts = max(existing.ts, ts)
                pendingStructuredDeltas[key] = existing
            } else {
                pendingStructuredDeltas[key] = (delta: delta, ts: ts)
                pendingStructuredDeltaOrder.append(key)
            }
            scheduleStructuredDeltaFlush()

        case .approvalRequested(let payload):
            let resolvedSid = payload.sessionId.isEmpty ? fallbackSessionId : payload.sessionId
            flushPendingStructuredDeltas()
            liveStatuses[resolvedSid] = .blocked
            liveOscStates[resolvedSid] = .blocked
            liveOscMessages[resolvedSid] = payload.prompt
            ensureApprovalItemPresent(payload: payload, sessionId: resolvedSid)
            let projName = session(for: resolvedSid).map { displayTitle(for: $0) } ?? resolvedSid
            if payload.kind == .userInput {
                VibemuxNotificationManager.shared.notifySessionBlockedIfNeeded(
                    sessionId: resolvedSid,
                    sessionTitle: projName,
                    oscMessage: payload.prompt
                )
            } else {
                VibemuxNotificationManager.shared.notifyStructuredApprovalIfNeeded(
                    sessionId: resolvedSid,
                    sessionTitle: projName,
                    requestId: payload.requestId,
                    prompt: payload.prompt,
                    command: payload.reason
                )
            }

        case .approvalResolved(let payload):
            let resolvedSid = payload.sessionId.isEmpty ? fallbackSessionId : payload.sessionId
            flushPendingStructuredDeltas()
            var list = itemsBySessionId[resolvedSid] ?? []
            if let idx = list.firstIndex(where: { $0.id == payload.itemId })
                ?? list.firstIndex(where: { item in
                    switch item.kind {
                    case .approvalRequest(let reqId, _, _, _, _, _, _, _):
                        return reqId == payload.requestId
                    case .userInputRequest(let reqId, _, _):
                        return reqId == payload.requestId
                    default:
                        return false
                    }
                })
            {
                list[idx] = list[idx].applyingApprovalResolution(
                    decision: payload.decision,
                    answers: payload.answers,
                    updatedAt: payload.ts
                )
                itemsBySessionId[resolvedSid] = list
            }
            VibemuxNotificationManager.shared.clearStructuredApproval(
                sessionId: resolvedSid,
                requestId: payload.requestId
            )
            VibemuxNotificationManager.shared.clearBlockedState(for: resolvedSid)

        case .usageUpdated(let sid, let turnId, let usage, _):
            let resolvedSid = sid.isEmpty ? fallbackSessionId : sid
            var list = turnsBySessionId[resolvedSid] ?? []
            if let idx = list.firstIndex(where: { $0.id == turnId }) {
                list[idx] = list[idx].withTokenUsage(usage)
                turnsBySessionId[resolvedSid] = list
            }

        case .gitActionProgress(let payload):
            let resolvedSid = payload.sessionId.isEmpty ? fallbackSessionId : payload.sessionId
            gitShipProgressBySessionId[resolvedSid] = payload.message
            var phases = gitShipPhasesBySessionId[resolvedSid] ?? []
            if let existingIdx = phases.lastIndex(where: { $0.phase == payload.phase && $0.action == payload.action }) {
                phases[existingIdx] = payload
            } else {
                phases.append(payload)
            }
            gitShipPhasesBySessionId[resolvedSid] = phases
        }
    }

    public func flushPendingStructuredDeltas() {
        structuredDeltaFlushTask?.cancel()
        structuredDeltaFlushTask = nil
        guard !pendingStructuredDeltaOrder.isEmpty else { return }

        let order = pendingStructuredDeltaOrder
        let batch = pendingStructuredDeltas
        pendingStructuredDeltaOrder.removeAll(keepingCapacity: true)
        pendingStructuredDeltas.removeAll(keepingCapacity: true)

        var touchedSessions: Set<String> = []
        var workingLists: [String: [StructuredItem]] = [:]

        for key in order {
            guard let entry = batch[key], !entry.delta.isEmpty else { continue }
            var list = workingLists[key.sessionId] ?? itemsBySessionId[key.sessionId] ?? []
            if let idx = list.firstIndex(where: { $0.id == key.itemId }) {
                list[idx] = list[idx].applyingDelta(
                    field: key.field,
                    delta: entry.delta,
                    updatedAt: entry.ts
                )
            } else {
                let nextOrdinal = (list.filter { $0.turnId == key.turnId }.map(\.ordinal).max() ?? 0) + 1
                let kind: StructuredItem.Kind = switch key.field {
                case .text:
                    .assistantMessage(text: entry.delta, phase: nil, streaming: true)
                case .output:
                    .commandExecution(command: "", output: entry.delta, exitCode: nil, truncated: nil)
                case .markdown:
                    .proposedPlan(planId: key.itemId, markdown: entry.delta, streaming: true, planStatus: .active)
                }
                let created = StructuredItem(
                    id: key.itemId,
                    sessionId: key.sessionId,
                    turnId: key.turnId,
                    ordinal: nextOrdinal,
                    status: .running,
                    title: nil,
                    createdAt: entry.ts,
                    updatedAt: entry.ts,
                    kind: kind
                )
                list.append(created)
            }
            workingLists[key.sessionId] = list
            touchedSessions.insert(key.sessionId)
        }

        for sid in touchedSessions {
            if let updated = workingLists[sid] {
                itemsBySessionId[sid] = updated
            }
        }
    }

    private func scheduleStructuredDeltaFlush() {
        guard structuredDeltaFlushTask == nil else { return }
        let interval = structuredDeltaFlushIntervalNanoseconds
        structuredDeltaFlushTask = Task { @MainActor [weak self] in
            if interval > 0 {
                try? await Task.sleep(nanoseconds: interval)
            }
            guard !Task.isCancelled else { return }
            self?.flushPendingStructuredDeltas()
        }
    }

    private func upsertStructuredTurn(_ turn: StructuredTurn, sessionId: String) {
        var list = turnsBySessionId[sessionId] ?? []
        if let idx = list.firstIndex(where: { $0.id == turn.id }) {
            list[idx] = turn
        } else {
            list.append(turn)
        }
        list.sort { lhs, rhs in
            if lhs.ordinal != rhs.ordinal { return lhs.ordinal < rhs.ordinal }
            if lhs.startedAt != rhs.startedAt { return lhs.startedAt < rhs.startedAt }
            return lhs.id < rhs.id
        }
        turnsBySessionId[sessionId] = list
    }

    private func upsertStructuredItem(_ item: StructuredItem, sessionId: String) {
        var list = itemsBySessionId[sessionId] ?? []
        if let idx = list.firstIndex(where: { $0.id == item.id }) {
            list[idx] = item
        } else {
            list.append(item)
        }
        list.sort { lhs, rhs in
            if lhs.turnId == rhs.turnId && lhs.ordinal != rhs.ordinal {
                return lhs.ordinal < rhs.ordinal
            }
            if lhs.createdAt != rhs.createdAt { return lhs.createdAt < rhs.createdAt }
            if lhs.ordinal != rhs.ordinal { return lhs.ordinal < rhs.ordinal }
            return lhs.id < rhs.id
        }
        itemsBySessionId[sessionId] = list
    }

    private func ensureApprovalItemPresent(payload: ApprovalRequestedStreamEvent, sessionId: String) {
        let existing = itemsBySessionId[sessionId] ?? []
        if existing.contains(where: { $0.id == payload.itemId }) {
            return
        }
        let nextOrdinal = (existing.filter { $0.turnId == payload.turnId }.map(\.ordinal).max() ?? 0) + 1
        let kind: StructuredItem.Kind
        if payload.kind == .userInput || (payload.questions?.isEmpty == false) {
            kind = .userInputRequest(
                requestId: payload.requestId,
                questions: payload.questions ?? [],
                answers: nil
            )
        } else {
            let defaultOptions = payload.options ?? [
                StructuredApprovalOption(id: "accept", label: "Accept", decision: .accept),
                StructuredApprovalOption(id: "acceptForSession", label: "Allow for Session", decision: .acceptForSession),
                StructuredApprovalOption(id: "decline", label: "Decline", decision: .decline),
            ]
            kind = .approvalRequest(
                requestId: payload.requestId,
                approvalKind: payload.kind,
                prompt: payload.prompt,
                reason: payload.reason,
                command: nil,
                path: nil,
                options: defaultOptions,
                decision: nil
            )
        }
        let synthetic = StructuredItem(
            id: payload.itemId,
            sessionId: sessionId,
            turnId: payload.turnId,
            ordinal: nextOrdinal,
            status: .waiting,
            title: nil,
            createdAt: payload.ts,
            updatedAt: payload.ts,
            kind: kind
        )
        upsertStructuredItem(synthetic, sessionId: sessionId)
    }

    @discardableResult
    public func refreshSessionTurns(
        sessionId explicitSessionId: String? = nil,
        limit: Int = 50,
        silent: Bool = false
    ) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        if !silent {
            loadingTurnsSessionIds.insert(sessionId)
        }
        defer { loadingTurnsSessionIds.remove(sessionId) }
        do {
            let res = try await client.fetchSessionTurns(sessionId: sessionId, limit: limit)
            flushPendingStructuredDeltas()
            turnsBySessionId[sessionId] = res.turns.sorted { lhs, rhs in
                if lhs.ordinal != rhs.ordinal { return lhs.ordinal < rhs.ordinal }
                return lhs.startedAt < rhs.startedAt
            }
            itemsBySessionId[sessionId] = res.items.sorted { lhs, rhs in
                if lhs.turnId == rhs.turnId && lhs.ordinal != rhs.ordinal {
                    return lhs.ordinal < rhs.ordinal
                }
                if lhs.createdAt != rhs.createdAt { return lhs.createdAt < rhs.createdAt }
                return lhs.ordinal < rhs.ordinal
            }
            return true
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return false
        }
    }

    @discardableResult
    public func interruptSession(sessionId explicitSessionId: String? = nil) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        do {
            let res = try await client.interruptSession(sessionId: sessionId)
            if res.interrupted {
                showBanner(.info, "Interrupted active turn")
            }
            await refreshSessionTurns(sessionId: sessionId, silent: true)
            await refreshSnapshot()
            return res.interrupted
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func resolveApproval(
        sessionId: String,
        requestId: String,
        decision: StructuredApprovalDecision? = nil,
        feedback: String? = nil,
        answers: [String: [String]]? = nil
    ) async -> Bool {
        do {
            _ = try await client.resolveSessionApproval(
                sessionId: sessionId,
                requestId: requestId,
                decision: decision,
                feedback: feedback,
                answers: answers
            )
            // Optimistically mark item resolved while SSE settles
            var list = itemsBySessionId[sessionId] ?? []
            if let idx = list.firstIndex(where: { item in
                switch item.kind {
                case .approvalRequest(let reqId, _, _, _, _, _, _, _):
                    return reqId == requestId
                case .userInputRequest(let reqId, _, _):
                    return reqId == requestId
                default:
                    return false
                }
            }) {
                list[idx] = list[idx].applyingApprovalResolution(
                    decision: decision,
                    answers: answers,
                    updatedAt: Date().timeIntervalSince1970 * 1000
                )
                itemsBySessionId[sessionId] = list
            }
            VibemuxNotificationManager.shared.clearBlockedState(for: sessionId)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func setSessionInteractionMode(
        sessionId explicitSessionId: String? = nil,
        mode: InteractionMode
    ) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        do {
            _ = try await client.updateSessionSettings(sessionId: sessionId, interactionMode: mode)
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func setSessionRunnerMode(
        sessionId explicitSessionId: String? = nil,
        mode: RunnerMode
    ) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        do {
            _ = try await client.updateSessionSettings(sessionId: sessionId, runnerMode: mode)
            await refreshSnapshot()
            if mode == .structured {
                await refreshSessionTurns(sessionId: sessionId, silent: true)
            }
            showBanner(.success, "Switched session to \(mode.displayName) mode")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func setSessionReasoningEffort(
        sessionId explicitSessionId: String? = nil,
        effort: ReasoningEffort?
    ) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        do {
            _ = try await client.updateSessionSettings(
                sessionId: sessionId,
                reasoningEffort: effort,
                clearReasoningEffort: effort == nil
            )
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func setSessionModelId(
        sessionId explicitSessionId: String? = nil,
        modelId: String?
    ) async -> Bool {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return false }
        let trimmedModel = modelId?.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleaned = (trimmedModel?.isEmpty == false) ? trimmedModel : nil
        do {
            _ = try await client.updateSessionSettings(
                sessionId: sessionId,
                modelId: cleaned,
                clearModelId: cleaned == nil
            )
            await refreshSnapshot()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func switchSessionProvider(
        sessionId explicitSessionId: String? = nil,
        harness: HarnessId,
        modelId: String? = nil,
        reasoningEffort: ReasoningEffort? = nil,
        accountId: String? = nil
    ) async -> SessionSwitchProviderResponse? {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return nil }
        do {
            let res = try await client.switchSessionProvider(
                sessionId: sessionId,
                harness: harness,
                modelId: modelId,
                reasoningEffort: reasoningEffort,
                accountId: accountId
            )
            upsertStructuredItem(res.handoffItem, sessionId: sessionId)
            showBanner(.success, "Switched to \(harness.displayName) · Context handed off")
            await refreshSnapshot()
            await refreshSessionTurns(sessionId: sessionId, silent: true)
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func implementPlan(
        sessionId: String,
        planId: String,
        target: PlanImplementTarget = .sameSession
    ) async -> SessionImplementPlanResponse? {
        do {
            let res = try await client.implementSessionPlan(
                sessionId: sessionId,
                planId: planId,
                target: target
            )
            upsertStructuredItem(res.planItem, sessionId: sessionId)
            if let newTurn = res.sendResult.turn {
                upsertStructuredTurn(newTurn, sessionId: res.session.id)
            }
            await refreshSnapshot()
            if target == .newSession && res.session.id != sessionId {
                selectSession(res.session.id)
                await refreshSessionTurns(sessionId: res.session.id, silent: true)
                showBanner(.success, "Implementing plan in new thread")
            } else {
                await refreshSessionTurns(sessionId: sessionId, silent: true)
                showBanner(.success, "Implementing plan")
            }
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func refreshGitShipStatus(
        sessionId explicitSessionId: String? = nil,
        silent: Bool = false
    ) async -> GitShipStatus? {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return nil }
        if !silent {
            isLoadingGitShipStatus = true
        }
        defer {
            if !silent {
                isLoadingGitShipStatus = false
            }
        }
        do {
            let status = try await client.fetchGitShipStatus(sessionId: sessionId)
            gitShipStatusBySessionId[sessionId] = status
            return status
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    public func generateGitMessage(
        sessionId explicitSessionId: String? = nil,
        kind: GitGeneratedMessageKind
    ) async -> GitGeneratedMessageResponse? {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return nil }
        do {
            return try await client.generateGitShipMessage(sessionId: sessionId, kind: kind)
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func runGitShip(
        sessionId explicitSessionId: String? = nil,
        input: GitShipActionInput
    ) async -> GitShipActionResult? {
        guard let sessionId = explicitSessionId ?? selectedSessionId else { return nil }
        isRunningGitShip = true
        gitShipProgressBySessionId[sessionId] = "Starting \(input.action.displayTitle)…"
        gitShipPhasesBySessionId[sessionId] = []
        defer { isRunningGitShip = false }
        do {
            let result = try await client.runGitShip(sessionId: sessionId, input: input)
            if let pr = result.pr {
                showBanner(.success, "PR #\(pr.number) ready on \(result.branch)")
            } else if result.pushed == true {
                showBanner(.success, "Pushed \(result.branch)")
            } else if result.pulled == true {
                showBanner(.success, "Pulled \(result.branch)")
            } else if let sha = result.commitSha, !sha.isEmpty {
                showBanner(.success, "Committed \(String(sha.prefix(7))) on \(result.branch)")
            } else {
                showBanner(.success, "\(input.action.displayTitle) completed")
            }
            _ = await refreshGitShipStatus(sessionId: sessionId, silent: true)
            if selectedSessionId == sessionId {
                await loadDiffAndCheckpoints(silent: true)
            }
            await refreshSnapshot()
            return result
        } catch {
            gitShipProgressBySessionId[sessionId] = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func refreshProjectScripts(
        projectId: String,
        silent: Bool = false
    ) async -> [ProjectScript] {
        do {
            let scripts = try await client.fetchProjectScripts(projectId: projectId)
            projectScriptsByProjectId[projectId] = scripts
            return scripts
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return projectScriptsByProjectId[projectId] ?? []
        }
    }

    @discardableResult
    public func saveProjectScripts(
        projectId: String,
        scripts: [ProjectScript]
    ) async -> Bool {
        do {
            let saved = try await client.saveProjectScripts(projectId: projectId, scripts: scripts)
            projectScriptsByProjectId[projectId] = saved
            showBanner(.success, "Saved \(saved.count) project script\(saved.count == 1 ? "" : "s")")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func runProjectScript(
        projectId: String,
        scriptId: String,
        sessionId: String? = nil
    ) async -> ProjectScriptRunResponse? {
        isRunningProjectScriptId = scriptId
        defer {
            if isRunningProjectScriptId == scriptId {
                isRunningProjectScriptId = nil
            }
        }
        do {
            let res = try await client.runProjectScript(
                projectId: projectId,
                scriptId: scriptId,
                sessionId: sessionId
            )
            showBanner(.success, "Running \(res.script.name)")
            if let previewUrl = res.previewUrl,
               !previewUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               res.script.autoOpenPreview == true
            {
                openWebPreview(url: previewUrl, title: res.script.name)
            }
            await refreshSnapshot()
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    // MARK: - Wave 2B: Agent Statuses, Inline Approvals, Peek, Diff Files & Voice Engine

    public var sortedAgentStatuses: [AgentStatusSnapshot] {
        AgentStatusSnapshot.sortBlockedFirst(agentStatuses)
    }

    public var blockedAgentStatuses: [AgentStatusSnapshot] {
        sortedAgentStatuses.filter { $0.state.needsAttention }
    }

    public var blockedAgentCount: Int {
        var ids = Set<String>()
        for status in agentStatuses where status.state.needsAttention {
            ids.insert(status.sessionId)
        }
        for approval in agentPendingApprovals {
            ids.insert(approval.sessionId)
        }
        for sess in orderedVisibleSessions where !sess.archived {
            if effectiveStatus(for: sess) == .blocked || effectiveOscState(for: sess) == .blocked {
                ids.insert(sess.id)
            }
        }
        return ids.count
    }

    public var totalAttentionApprovalsCount: Int {
        pendingApprovals.count + agentPendingApprovals.count
    }

    public func agentStatus(for sessionId: String) -> AgentStatusSnapshot? {
        agentStatuses.first(where: { $0.sessionId == sessionId })
    }

    public func agentPendingApprovals(for sessionId: String) -> [PendingApprovalItem] {
        agentPendingApprovals.filter { $0.sessionId == sessionId }
    }

    public func fetchAgentStatuses() async {
        do {
            let res = try await client.fetchAgentStatuses()
            self.agentStatuses = AgentStatusSnapshot.sortBlockedFirst(res.agents)
            syncLiveActivityIfNeeded()
        } catch {
            // Silent when daemon is older or offline
        }
    }

    public func fetchPendingApprovals(sessionId: String? = nil) async {
        do {
            let res = try await client.fetchPendingApprovals(sessionId: sessionId)
            if let sessionId {
                let others = self.agentPendingApprovals.filter { $0.sessionId != sessionId }
                self.agentPendingApprovals = others + res.approvals
            } else {
                self.agentPendingApprovals = res.approvals
            }
            VibemuxNotificationManager.shared.pruneResolvedAgentApprovals(
                activeApprovalIds: Set(self.agentPendingApprovals.map(\.id))
            )
            for approval in self.agentPendingApprovals {
                let title = session(for: approval.sessionId).map { displayTitle(for: $0) } ?? approval.sessionId
                if approval.kind == .permission {
                    VibemuxNotificationManager.shared.notifyPendingAgentApprovalIfNeeded(
                        approval: approval,
                        sessionTitle: title
                    )
                } else {
                    VibemuxNotificationManager.shared.notifySessionBlockedIfNeeded(
                        sessionId: approval.sessionId,
                        sessionTitle: title,
                        oscMessage: approval.message.isEmpty ? approval.title : approval.message
                    )
                }
            }
            syncLiveActivityIfNeeded()
        } catch {
            // Silent when daemon is older or offline
        }
    }

    @discardableResult
    public func respondToApproval(
        sessionId: String,
        approvalId: String? = nil,
        decision: ApprovalResponseDecision,
        feedback: String? = nil
    ) async -> Bool {
        let busyKey = approvalId ?? sessionId
        busyApprovalId = busyKey
        defer {
            if busyApprovalId == busyKey {
                busyApprovalId = nil
            }
        }
        do {
            let cleanFeedback = feedback?.trimmingCharacters(in: .whitespacesAndNewlines)
            _ = try await client.respondToApproval(
                sessionId: sessionId,
                approvalId: approvalId,
                decision: decision,
                feedback: (cleanFeedback?.isEmpty == false) ? cleanFeedback : nil
            )
            if let approvalId {
                agentPendingApprovals.removeAll { $0.id == approvalId }
            } else {
                agentPendingApprovals.removeAll { $0.sessionId == sessionId }
            }
            let verb: String = switch decision {
            case .approve: "Approved"
            case .deny: "Denied"
            case .answer: "Sent answer"
            }
            showBanner(.success, "\(verb) request for \(sessionId)")
            await fetchPendingApprovals()
            await fetchAgentStatuses()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func peekSession(_ sessionId: String, maxChars: Int = 16_384) async -> AgentPeekResponse? {
        do {
            let res = try await client.peekSession(sessionId: sessionId, maxChars: maxChars)
            if let idx = agentStatuses.firstIndex(where: { $0.sessionId == sessionId }) {
                agentStatuses[idx] = res.status
            } else {
                agentStatuses.append(res.status)
            }
            agentStatuses = AgentStatusSnapshot.sortBlockedFirst(agentStatuses)
            let others = agentPendingApprovals.filter { $0.sessionId != sessionId }
            agentPendingApprovals = others + res.pendingApprovals
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func putPrompt(sessionId: String, text: String) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        do {
            _ = try await client.putSessionPrompt(sessionId: sessionId, text: trimmed, submit: true)
            await fetchAgentStatuses()
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func sendNotificationQuickReply(
        sessionId: String,
        text: String
    ) async -> VibemuxNotificationActionResult.QuickReplyEndpoint? {
        guard let sanitized = VibemuxNotificationPayload.sanitizeQuickReplyText(text) else {
            return nil
        }
        guard let endpoint = await VibemuxNotificationManager.sendQuickReply(
            via: client,
            sessionId: sessionId,
            text: sanitized
        ) else {
            showBanner(.error, "Failed to send quick reply to \(sessionId)")
            return nil
        }
        await fetchAgentStatuses()
        return endpoint
    }

    public func fetchDiffFiles(projectId: String) async {
        isLoadingDiffFiles = true
        defer { isLoadingDiffFiles = false }
        do {
            let res = try await client.fetchProjectDiffFiles(projectId: projectId)
            self.diffReviewFiles = res.files
            self.diffReviewBranch = res.branch
        } catch {
            // Keep existing diff view functional if project diff files endpoint is unavailable
        }
    }

    @discardableResult
    public func performDiffFileAction(
        projectId: String,
        path: String,
        action: DiffFileActionKind
    ) async -> Bool {
        busyDiffFilePath = path
        defer {
            if busyDiffFilePath == path {
                busyDiffFilePath = nil
            }
        }
        do {
            let res = try await client.performDiffFileAction(projectId: projectId, path: path, action: action)
            self.diffReviewFiles = res.files
            let label: String = switch action {
            case .stage: "Staged"
            case .unstage: "Unstaged"
            case .revert: "Reverted"
            }
            showBanner(.success, "\(label) \((path as NSString).lastPathComponent)")
            await loadDiffAndCheckpoints(silent: true)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func restoreCheckpoint(
        sessionId: String,
        checkpointId: String,
        force: Bool = false,
        rollbackConversation: Bool = false
    ) async -> Bool {
        do {
            let res = try await client.restoreCheckpoint(
                sessionId: sessionId,
                checkpointId: checkpointId,
                force: force,
                rollbackConversation: rollbackConversation
            )
            showBanner(.success, res.message ?? "Restored checkpoint \(checkpointId)")
            await loadDiffAndCheckpoints(silent: true)
            if let projectId = selectedProject?.id {
                await fetchDiffFiles(projectId: projectId)
            }
            await refreshSnapshot()
            return res.restored
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func fetchVoiceConfig() async {
        do {
            let cfg = try await client.fetchVoiceConfig()
            self.voiceConfig = cfg
            self.voice.applyVoiceConfig(cfg)
        } catch {
            // Keep standalone native voice config when offline
        }
    }

    @discardableResult
    public func updateVoiceConfig(
        engine: VoiceEngineMode? = nil,
        model: String? = nil,
        vocabulary: [String]? = nil,
        cleanupRules: [VoiceCleanupRule]? = nil
    ) async -> Bool {
        do {
            let updated = try await client.updateVoiceConfig(
                engine: engine,
                model: model,
                vocabulary: vocabulary,
                cleanupRules: cleanupRules
            )
            self.voiceConfig = updated
            self.voice.applyVoiceConfig(updated)
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func fetchVoiceHistory(query: String? = nil, limit: Int? = 100) async {
        do {
            let res = try await client.fetchVoiceHistory(query: query, limit: limit)
            self.voiceHistory = res.history
        } catch {
            // Silent when offline
        }
    }

    @discardableResult
    public func logNativeDictation(
        rawText: String,
        appOrProject: String = "",
        durationMs: Double = 0
    ) async -> VoiceHistoryEntry? {
        let trimmed = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        do {
            let res = try await client.recordVoiceHistory(
                rawText: trimmed,
                engine: voiceConfig.engine.rawValue,
                appOrProject: appOrProject,
                durationMs: durationMs
            )
            voiceHistory.removeAll { $0.id == res.entry.id }
            voiceHistory.insert(res.entry, at: 0)
            return res.entry
        } catch {
            // Fallback local history entry so UI stays responsive even offline
            let cleaned = voiceConfig.applyTextPipeline(to: trimmed, appOrProject: appOrProject)
            let local = VoiceHistoryEntry(
                id: UUID().uuidString,
                text: cleaned,
                rawText: trimmed,
                engine: "native",
                appOrProject: appOrProject,
                durationMs: durationMs,
                createdAt: Date().timeIntervalSince1970 * 1000
            )
            voiceHistory.insert(local, at: 0)
            return local
        }
    }

    public func transcribeWithDaemonHex(
        audioWavData: Data,
        appOrProject: String = "",
        durationMs: Double = 0
    ) async throws -> DaemonVoiceTranscribeResponse {
        let base64 = audioWavData.base64EncodedString()
        let res = try await client.transcribeVoiceWithDaemon(
            audioBase64: base64,
            engine: voiceConfig.engine == .native ? nil : voiceConfig.engine,
            appOrProject: appOrProject,
            durationMs: durationMs
        )
        Task { await self.fetchVoiceHistory() }
        return res
    }

    // MARK: - OSC 7577 Program Resume Protocol

    public func resumeStatus(for sessionId: String) -> SessionResumeStatusResponse? {
        sessionResumeBySession[sessionId]
    }

    @discardableResult
    public func refreshSessionResumeStatus(sessionId: String, silent: Bool = true) async -> SessionResumeStatusResponse? {
        isLoadingResumeStatusSessionIds.insert(sessionId)
        defer { isLoadingResumeStatusSessionIds.remove(sessionId) }
        do {
            let status = try await client.fetchSessionResumeStatus(sessionId: sessionId)
            sessionResumeBySession[sessionId] = status
            return status
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    @discardableResult
    public func executeSessionResume(sessionId: String) async -> SessionResumeExecuteResponse? {
        isExecutingResumeSessionIds.insert(sessionId)
        defer { isExecutingResumeSessionIds.remove(sessionId) }
        do {
            let result = try await client.executeSessionResume(sessionId: sessionId)
            showBanner(.success, "Resumed: \(result.safeDisplayCommand)")
            await refreshSnapshot()
            _ = await refreshSessionResumeStatus(sessionId: sessionId, silent: true)
            return result
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func clearSessionResume(sessionId: String) async -> Bool {
        do {
            let res = try await client.clearSessionResume(sessionId: sessionId)
            _ = await refreshSessionResumeStatus(sessionId: sessionId, silent: true)
            if res.cleared {
                showBanner(.info, "Cleared OSC 7577 resume record")
            }
            return res.cleared
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func refreshResumeTrustPolicy(silent: Bool = true) async -> ResumeTrustPolicy? {
        isLoadingResumeTrustPolicy = true
        defer { isLoadingResumeTrustPolicy = false }
        do {
            let res = try await client.fetchResumeTrustRules()
            resumeTrustPolicy = res.policy
            return res.policy
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    @discardableResult
    public func updateResumeTrustPolicy(
        trustMode: ResumeTrustMode? = nil,
        trustedDirs: [String]? = nil,
        allowElevatedOptIn: Bool? = nil,
        defaultsEnabled: Bool? = nil
    ) async -> ResumeTrustPolicy? {
        isSavingResumeTrustPolicy = true
        defer { isSavingResumeTrustPolicy = false }
        do {
            let res = try await client.updateResumeTrustRules(
                trustMode: trustMode,
                trustedDirs: trustedDirs,
                allowElevatedOptIn: allowElevatedOptIn,
                defaultsEnabled: defaultsEnabled
            )
            resumeTrustPolicy = res.policy
            if let sid = selectedSessionId {
                _ = await refreshSessionResumeStatus(sessionId: sid, silent: true)
            }
            showBanner(.success, "Resume policy updated (\(res.policy.trustMode.displayName))")
            return res.policy
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    // MARK: - Rex Sessions Bridge

    public func refreshRexBridge(silent: Bool = false) async {
        isLoadingRex = true
        defer { isLoadingRex = false }
        do {
            async let statusTask = client.fetchRexStatus()
            async let sessionsTask = client.fetchRexSessions()
            let (status, listed) = try await (statusTask, sessionsTask)
            self.rexStatus = status
            self.rexSessions = listed.sessions
            self.rexError = listed.error ?? status.error
            if let currentId = inspectedRexSession?.id,
               let refreshed = listed.sessions.first(where: { $0.id == currentId })
            {
                self.inspectedRexSession = refreshed
            }
        } catch {
            self.rexError = error.localizedDescription
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
        }
    }

    @discardableResult
    public func inspectRexSession(id: String) async -> RexSessionSummary? {
        do {
            let res = try await client.inspectRexSession(sessionId: id)
            self.rexError = res.error
            if let session = res.session {
                self.inspectedRexSession = session
                if let idx = self.rexSessions.firstIndex(where: { $0.id == session.id }) {
                    self.rexSessions[idx] = session
                }
            }
            return res.session
        } catch {
            self.rexError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func captureRexBlock(blockId: String, lines: Int? = 200) async -> String? {
        isCapturingRexBlockId = blockId
        defer {
            if isCapturingRexBlockId == blockId {
                isCapturingRexBlockId = nil
            }
        }
        do {
            let res = try await client.captureRexBlock(blockId: blockId, lines: lines)
            if res.ok {
                rexCapturedOutputByBlockId[blockId] = res.text
                rexError = nil
                return res.text
            } else {
                rexError = res.error ?? "Failed to capture Rex block"
                return nil
            }
        } catch {
            rexError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func sendToRexBlock(blockId: String, text: String, submit: Bool = true) async -> Bool {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || submit else { return false }
        isSendingRexBlockId = blockId
        defer {
            if isSendingRexBlockId == blockId {
                isSendingRexBlockId = nil
            }
        }
        do {
            let res = try await client.sendToRexBlock(blockId: blockId, text: text, submit: submit)
            if res.ok {
                rexError = nil
                _ = await captureRexBlock(blockId: blockId, lines: 200)
                return true
            } else {
                let err = res.error ?? "Failed to send to Rex block"
                rexError = err
                showBanner(.error, err)
                return false
            }
        } catch {
            rexError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - VibeStack v0.4.3 Parity: Dev Servers, Always-Resume, Keep-Awake & Undo-Close

    public var activeUndoCloseEntries: [UndoCloseEntry] {
        let nowMs = Date().timeIntervalSince1970 * 1000
        return undoCloseEntries
            .filter { !$0.isExpired(nowMs: nowMs) }
            .sorted { $0.closedAt > $1.closedAt }
    }

    public func devServers(for sessionId: String) -> [DevServerEntry] {
        if let cached = devServersBySession[sessionId], !cached.isEmpty {
            return cached
        }
        return session(for: sessionId)?.devServers ?? devServersBySession[sessionId] ?? []
    }

    public func isAlwaysResumeEnabled(for session: SessionRecord) -> Bool {
        session.alwaysResumeState?.enabled ?? session.alwaysResume ?? false
    }

    @discardableResult
    public func refreshDevServers(sessionId: String, silent: Bool = true) async -> [DevServerEntry] {
        do {
            let res = try await client.fetchSessionDevServers(sessionId: sessionId)
            devServersBySession[sessionId] = res.devServers
            return res.devServers
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return devServers(for: sessionId)
        }
    }

    @discardableResult
    public func setSessionAlwaysResume(
        sessionId: String,
        enabled: Bool,
        maxAttempts: Int? = nil
    ) async -> Bool {
        isTogglingAlwaysResumeSessionIds.insert(sessionId)
        defer { isTogglingAlwaysResumeSessionIds.remove(sessionId) }
        do {
            let res = try await client.setSessionAlwaysResume(
                sessionId: sessionId,
                enabled: enabled,
                maxAttempts: maxAttempts
            )
            await refreshSnapshot()
            showBanner(
                .info,
                res.alwaysResume.enabled
                    ? "Always-Resume enabled for \(sessionId)"
                    : "Always-Resume disabled"
            )
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func refreshKeepAwakeStatus(silent: Bool = true) async -> KeepAwakeStatus? {
        do {
            let status = try await client.fetchKeepAwakeStatus()
            keepAwakeStatus = status
            return status
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return nil
        }
    }

    @discardableResult
    public func setKeepAwakeEnabled(_ enabled: Bool) async -> Bool {
        isUpdatingKeepAwake = true
        defer { isUpdatingKeepAwake = false }
        do {
            let status = try await client.setKeepAwakeEnabled(enabled)
            keepAwakeStatus = status
            showBanner(.info, status.enabled ? "Keep-Awake enabled" : "Keep-Awake disabled")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    @discardableResult
    public func closeSessionWithUndo(
        sessionId: String,
        graceSec: Int? = nil,
        immediate: Bool = false
    ) async -> SessionCloseResponse? {
        do {
            let res = try await client.closeSession(
                sessionId: sessionId,
                graceSec: graceSec,
                immediate: immediate
            )
            if let entry = res.undoClose {
                undoCloseEntries.removeAll { $0.sessionId == entry.sessionId }
                undoCloseEntries.insert(entry, at: 0)
            } else {
                undoCloseEntries.removeAll { $0.sessionId == sessionId }
                showBanner(.info, "Closed session \(sessionId)")
            }
            await refreshSnapshot()
            if let entry = res.undoClose, !entry.isExpired() {
                if !undoCloseEntries.contains(where: { $0.sessionId == entry.sessionId }) {
                    undoCloseEntries.insert(entry, at: 0)
                }
            }
            return res
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func undoCloseSession(sessionId: String) async -> SessionRecord? {
        isRestoringUndoCloseSessionId = sessionId
        defer {
            if isRestoringUndoCloseSessionId == sessionId {
                isRestoringUndoCloseSessionId = nil
            }
        }
        do {
            let res = try await client.undoCloseSession(sessionId: sessionId)
            undoCloseEntries.removeAll { $0.sessionId == sessionId }
            await refreshSnapshot()
            selectSession(res.session.id)
            showBanner(.success, "Restored session \(res.session.branch.isEmpty ? res.session.id : res.session.branch)")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func refreshUndoCloseBuffer(silent: Bool = true) async -> [UndoCloseEntry] {
        do {
            let res = try await client.fetchUndoCloseBuffer()
            let active = res.entries.filter { !$0.isExpired() }
            undoCloseEntries = active
            return active
        } catch {
            if !silent {
                showBanner(.error, error.localizedDescription)
            }
            return undoCloseEntries
        }
    }

    public func pruneExpiredUndoCloseEntries(nowMs: Double = Date().timeIntervalSince1970 * 1000) {
        undoCloseEntries.removeAll { $0.isExpired(nowMs: nowMs) }
    }
}
