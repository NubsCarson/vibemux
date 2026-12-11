import Foundation
@_exported import VibemuxLiveActivityKit

// MARK: - Core Enums (matching @vibemux/core & @vibemux/daemon)

public enum HarnessId: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case claude
    case codex
    case opencode
    case agy
    case shell
    case docker

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .claude: "Claude"
        case .codex: "Codex"
        case .opencode: "OpenCode CLI"
        case .agy: "Antigravity"
        case .shell: "Shell"
        case .docker: "Docker"
        }
    }

    var launchLabel: String {
        switch self {
        case .claude: "Claude Code CLI"
        case .codex: "Codex CLI"
        case .agy: "Antigravity CLI"
        default: displayName
        }
    }

    public var mentionTag: String {
        "@\(rawValue)"
    }

    public var supportsStructuredMode: Bool {
        switch self {
        case .claude, .codex, .opencode:
            true
        case .agy, .shell, .docker:
            false
        }
    }

    public static let structuredHarnesses: [HarnessId] = [.claude, .codex, .opencode]
}

public enum ProviderId: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case anthropic
    case openai
    case google

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .anthropic: "Anthropic"
        case .openai: "OpenAI"
        case .google: "Google"
        }
    }

    public var cliLabel: String {
        switch self {
        case .anthropic: "Claude"
        case .openai: "Codex"
        case .google: "Antigravity"
        }
    }
}

public enum PermissionMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case supervised
    case autoEdits = "auto-edits"
    case fullAccess = "full-access"
    case plan

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .supervised: "Supervised"
        case .autoEdits: "Auto-Edits"
        case .fullAccess: "Full Access"
        case .plan: "Plan"
        }
    }
}

public enum SendMode: String, Codable, Sendable, CaseIterable, Hashable {
    case auto
    case queue
    case immediate
    case raw
}

public enum SafetyPosture: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case paranoid
    case supervised
    case autonomous

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .paranoid: "Paranoid"
        case .supervised: "Supervised"
        case .autonomous: "Autonomous"
        }
    }

    public var summary: String {
        switch self {
        case .paranoid: "Every bridge task requires explicit human approval."
        case .supervised: "Approves safe local work; prompts when approval is requested."
        case .autonomous: "Auto-executes bridge tasks on online capable nodes (human-enabled)."
        }
    }

    public var sfSymbol: String {
        switch self {
        case .paranoid: "lock.shield.fill"
        case .supervised: "checkmark.shield.fill"
        case .autonomous: "bolt.shield.fill"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = SafetyPosture(rawValue: raw) ?? .supervised
    }
}

public enum VerifyTarget: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case quick
    case check
    case ios
    case android
    case browser

    public var id: String { rawValue }
}

public enum SessionDisplayStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case idle
    case working
    case blocked
    case done
    case archived

    public var label: String {
        switch self {
        case .idle: "Idle"
        case .working: "Working"
        case .blocked: "Blocked"
        case .done: "Done"
        case .archived: "Archived"
        }
    }
}

public enum RateLimitWindow: String, Codable, Sendable, CaseIterable, Hashable {
    case fiveHour = "5h"
    case weekly
    case unknown
}

public enum WorktreeStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case active = "WtActive"
    case dirty = "WtDirty"
    case verified = "WtVerified"
    case merged = "WtMerged"
    case backedUp = "WtBackedUp"
    case pruned = "WtPruned"

    public var displayName: String {
        switch self {
        case .active: "Active"
        case .dirty: "Dirty"
        case .verified: "Verified"
        case .merged: "Merged"
        case .backedUp: "Backed Up"
        case .pruned: "Pruned"
        }
    }
}

public enum NodeDisplayKind: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case mac = "Mac"
    case windowsGpu = "WindowsGpu"
    case linuxVps = "LinuxVps"
    case raspberryPi = "RaspberryPi"
    case dockerSwarm = "DockerSwarm"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .mac: "Mac"
        case .windowsGpu: "Windows GPU"
        case .linuxVps: "Linux VPS"
        case .raspberryPi: "Raspberry Pi"
        case .dockerSwarm: "Docker Swarm"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .mac: "laptopcomputer"
        case .windowsGpu: "desktopcomputer"
        case .linuxVps: "server.rack"
        case .raspberryPi: "cpu"
        case .dockerSwarm: "shippingbox"
        }
    }
}

public enum BridgeTaskDisplayStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case pendingApproval = "pending_approval"
    case queued
    case running
    case completed
    case failed
    case rejected

    public var displayName: String {
        switch self {
        case .pendingApproval: "Needs Approval"
        case .queued: "Queued"
        case .running: "Running"
        case .completed: "Completed"
        case .failed: "Failed"
        case .rejected: "Rejected"
        }
    }
}

public enum BridgeActor: String, Codable, Sendable, Hashable {
    case human = "ActorHuman"
    case agent = "ActorAgent"
}

public enum TerminalRenderMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case clean = "Clean"
    case raw = "Raw"
    case terminal = "Terminal"

    public var id: String { rawValue }

    public var wireValue: String {
        rawValue.lowercased()
    }

    public var sfSymbol: String {
        switch self {
        case .clean: "rectangle.stack"
        case .raw: "doc.plaintext"
        case .terminal: "apple.terminal"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        switch raw {
        case "clean": self = .clean
        case "raw": self = .raw
        case "terminal": self = .terminal
        default: self = .clean
        }
    }
}

public enum McpAttachmentKind: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case nubstack
    case smthrs
    case bluebox
    case custom

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .nubstack: "Nubstack"
        case .smthrs: "Smthrs"
        case .bluebox: "Bluebox"
        case .custom: "Custom"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .nubstack: "cube.transparent"
        case .smthrs: "cpu"
        case .bluebox: "waveform"
        case .custom: "puzzlepiece.extension"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).lowercased()
        self = McpAttachmentKind(rawValue: raw) ?? .custom
    }
}

public enum McpTransportKind: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case stdio
    case http

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .stdio: "stdio"
        case .http: "HTTP"
        }
    }
}

public enum McpAttachmentStatus: String, Codable, Sendable, Hashable {
    case attached
    case configured
    case error
}

public enum PairingNetworkKind: String, Codable, Sendable, Hashable {
    case tailscale
    case lan
    case loopback

    public var displayName: String {
        switch self {
        case .tailscale: "Tailscale"
        case .lan: "LAN"
        case .loopback: "Loopback"
        }
    }
}

public enum TerminalKey: String, Codable, Sendable, CaseIterable {
    case enter = "Enter"
    case escape = "Escape"
    case tab = "Tab"
    case ctrlC = "C-c"
    case ctrlD = "C-d"
    case ctrlZ = "C-z"
    case up = "Up"
    case down = "Down"
    case left = "Left"
    case right = "Right"
    case backspace = "Backspace"
    case space = "Space"
}

// MARK: - Daemon Snapshot & Domain Records

public struct HarnessInfo: Codable, Sendable, Hashable, Identifiable {
    public let id: HarnessId
    public let available: Bool
    public let path: String?
    public let version: String?

    public init(id: HarnessId, available: Bool, path: String? = nil, version: String? = nil) {
        self.id = id
        self.available = available
        self.path = path
        self.version = version
    }
}

public struct DaemonRuntimeInfo: Codable, Sendable, Hashable {
    public let pid: Int
    public let port: Int
    public let uptimeMs: Double
    public let dataDir: String
    public let harnesses: [HarnessInfo]

    public init(pid: Int, port: Int, uptimeMs: Double, dataDir: String, harnesses: [HarnessInfo]) {
        self.pid = pid
        self.port = port
        self.uptimeMs = uptimeMs
        self.dataDir = dataDir
        self.harnesses = harnesses
    }
}

public struct ProjectRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let rootPath: String
    public let rootSessionId: String
    public let defaultBranch: String
    public let autoMerge: Bool
    public let createdAt: Double
    public let activeSessions: Int
    public let pinnedAccountId: String?

    public init(
        id: String,
        name: String,
        rootPath: String,
        rootSessionId: String,
        defaultBranch: String,
        autoMerge: Bool,
        createdAt: Double,
        activeSessions: Int,
        pinnedAccountId: String? = nil
    ) {
        self.id = id
        self.name = name
        self.rootPath = rootPath
        self.rootSessionId = rootSessionId
        self.defaultBranch = defaultBranch
        self.autoMerge = autoMerge
        self.createdAt = createdAt
        self.activeSessions = activeSessions
        self.pinnedAccountId = pinnedAccountId
    }
}

public struct QueuedPromptRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let text: String
    public let createdAt: Double

    public init(id: String, text: String, createdAt: Double) {
        self.id = id
        self.text = text
        self.createdAt = createdAt
    }
}

public struct SessionRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let projectId: String
    public let parentId: String
    public let rootId: String
    public let harness: HarnessId
    public let modelConnectionId: String?
    public let permissionMode: PermissionMode
    public let accountId: String
    public let worktreePath: String
    public let branch: String
    public let status: SessionDisplayStatus
    public let oscState: Osc7501State
    public let oscMessage: String
    public let pid: Int?
    public let alive: Bool
    public let archived: Bool
    public let createdAt: Double
    public let updatedAt: Double
    public let lineCount: Int
    public let recentOutput: String
    public let queuedPrompts: [QueuedPromptRecord]
    public let control: SessionControlState?
    public let runnerMode: RunnerMode?
    public let interactionMode: InteractionMode?
    public let modelId: String?
    public let reasoningEffort: ReasoningEffort?
    public let nativeThreadId: String?
    public let promptCache: PromptCacheStatus?
    public let devServers: [DevServerEntry]?
    public let alwaysResume: Bool?
    public let alwaysResumeState: AlwaysResumeState?
    public let notifyOnCompletion: Bool?
    public let childAlerts: [ChildAlertEntry]?
    public let blockedChildCount: Int?
    public let pendingClose: UndoCloseEntry?

    public static let coordinatorSessionId = "vibe-coordinator"

    public var isRoot: Bool {
        parentId.isEmpty
    }

    public var isCoordinator: Bool {
        id == Self.coordinatorSessionId || projectId == Self.coordinatorSessionId
    }

    public var effectiveState: SessionDisplayStatus {
        if archived { return .archived }
        return status
    }

    public var isStructuredMode: Bool {
        runnerMode == .structured
    }

    public var effectiveInteractionMode: InteractionMode {
        interactionMode ?? .build
    }

    public init(
        id: String,
        projectId: String,
        parentId: String,
        rootId: String,
        harness: HarnessId,
        permissionMode: PermissionMode,
        accountId: String,
        worktreePath: String,
        branch: String,
        status: SessionDisplayStatus,
        oscState: Osc7501State,
        oscMessage: String,
        pid: Int?,
        alive: Bool,
        archived: Bool,
        createdAt: Double,
        updatedAt: Double,
        lineCount: Int,
        recentOutput: String,
        queuedPrompts: [QueuedPromptRecord],
        control: SessionControlState? = nil,
        modelConnectionId: String? = nil,
        runnerMode: RunnerMode? = nil,
        interactionMode: InteractionMode? = nil,
        modelId: String? = nil,
        reasoningEffort: ReasoningEffort? = nil,
        nativeThreadId: String? = nil,
        promptCache: PromptCacheStatus? = nil,
        devServers: [DevServerEntry]? = nil,
        alwaysResume: Bool? = nil,
        alwaysResumeState: AlwaysResumeState? = nil,
        notifyOnCompletion: Bool? = nil,
        childAlerts: [ChildAlertEntry]? = nil,
        blockedChildCount: Int? = nil,
        pendingClose: UndoCloseEntry? = nil
    ) {
        self.id = id
        self.projectId = projectId
        self.parentId = parentId
        self.rootId = rootId
        self.harness = harness
        self.modelConnectionId = modelConnectionId
        self.permissionMode = permissionMode
        self.accountId = accountId
        self.worktreePath = worktreePath
        self.branch = branch
        self.status = status
        self.oscState = oscState
        self.oscMessage = oscMessage
        self.pid = pid
        self.alive = alive
        self.archived = archived
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.lineCount = lineCount
        self.recentOutput = recentOutput
        self.queuedPrompts = queuedPrompts
        self.control = control
        self.runnerMode = runnerMode
        self.interactionMode = interactionMode
        self.modelId = modelId
        self.reasoningEffort = reasoningEffort
        self.nativeThreadId = nativeThreadId
        self.promptCache = promptCache
        self.devServers = devServers
        self.alwaysResume = alwaysResume
        self.alwaysResumeState = alwaysResumeState
        self.notifyOnCompletion = notifyOnCompletion
        self.childAlerts = childAlerts
        self.blockedChildCount = blockedChildCount
        self.pendingClose = pendingClose
    }
}

public struct AccountRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let provider: ProviderId
    public let label: String
    public let profileDir: String
    public let used5h: Double
    public let cap5h: Double
    public let usedWeekly: Double
    public let capWeekly: Double
    public let cooldownUntil: Double?
    public let active: Bool
    public let disabled: Bool

    public var fiveHourFraction: Double {
        guard cap5h > 0 else { return 0 }
        return min(max(used5h / cap5h, 0), 1)
    }

    public var weeklyFraction: Double {
        guard capWeekly > 0 else { return 0 }
        return min(max(usedWeekly / capWeekly, 0), 1)
    }

    public var fiveHourPercent: Int {
        Int((fiveHourFraction * 100).rounded())
    }

    public var weeklyPercent: Int {
        Int((weeklyFraction * 100).rounded())
    }

    public func isInCooldown(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> Bool {
        guard let cooldownUntil else { return false }
        return cooldownUntil > nowMs
    }

    public func remainingCooldownSeconds(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> Int {
        guard let cooldownUntil, cooldownUntil > nowMs else { return 0 }
        return Int(ceil((cooldownUntil - nowMs) / 1000))
    }

    public init(
        id: String,
        provider: ProviderId,
        label: String,
        profileDir: String,
        used5h: Double,
        cap5h: Double,
        usedWeekly: Double,
        capWeekly: Double,
        cooldownUntil: Double?,
        active: Bool,
        disabled: Bool
    ) {
        self.id = id
        self.provider = provider
        self.label = label
        self.profileDir = profileDir
        self.used5h = used5h
        self.cap5h = cap5h
        self.usedWeekly = usedWeekly
        self.capWeekly = capWeekly
        self.cooldownUntil = cooldownUntil
        self.active = active
        self.disabled = disabled
    }
}

public struct QuotaPolicySnapshot: Codable, Sendable, Hashable {
    public let allowCrossProviderFailover: Bool
    public let activeAccountId: String
    public let blockedReason: String
    public let failoverCount: Int

    public init(
        allowCrossProviderFailover: Bool,
        activeAccountId: String,
        blockedReason: String,
        failoverCount: Int
    ) {
        self.allowCrossProviderFailover = allowCrossProviderFailover
        self.activeAccountId = activeAccountId
        self.blockedReason = blockedReason
        self.failoverCount = failoverCount
    }
}

public struct WorktreeRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let projectId: String
    public let repoRoot: String
    public let path: String
    public let branch: String
    public let sizeMb: Double
    public let dirty: Bool
    public let unpushedCommits: Int
    public let mergedToDevelop: Bool
    public let testsPassed: Bool
    public let backedUp: Bool
    public let backupRef: String
    public let pruned: Bool
    public let external: Bool
    public let source: String
    public let status: WorktreeStatus

    public init(
        id: String,
        projectId: String,
        repoRoot: String,
        path: String,
        branch: String,
        sizeMb: Double,
        dirty: Bool,
        unpushedCommits: Int,
        mergedToDevelop: Bool,
        testsPassed: Bool,
        backedUp: Bool,
        backupRef: String,
        pruned: Bool,
        external: Bool,
        source: String,
        status: WorktreeStatus
    ) {
        self.id = id
        self.projectId = projectId
        self.repoRoot = repoRoot
        self.path = path
        self.branch = branch
        self.sizeMb = sizeMb
        self.dirty = dirty
        self.unpushedCommits = unpushedCommits
        self.mergedToDevelop = mergedToDevelop
        self.testsPassed = testsPassed
        self.backedUp = backedUp
        self.backupRef = backupRef
        self.pruned = pruned
        self.external = external
        self.source = source
        self.status = status
    }
}

public struct DiskSnapshot: Codable, Sendable, Hashable {
    public let budgetMb: Double
    public let freeDiskMb: Double
    public let minFreeDiskMb: Double
    public let totalUsedMb: Double
    public let reclaimedMb: Double

    public var freeDiskFormatted: String {
        let gb = freeDiskMb / 1024.0
        if gb >= 10 {
            return "\(Int(gb.rounded())) GB"
        } else if gb >= 1 {
            return String(format: "%.1f GB", gb)
        } else {
            return "\(Int(freeDiskMb.rounded())) MB"
        }
    }

    public var isLowDisk: Bool {
        freeDiskMb < minFreeDiskMb
    }

    public init(
        budgetMb: Double,
        freeDiskMb: Double,
        minFreeDiskMb: Double,
        totalUsedMb: Double,
        reclaimedMb: Double
    ) {
        self.budgetMb = budgetMb
        self.freeDiskMb = freeDiskMb
        self.minFreeDiskMb = minFreeDiskMb
        self.totalUsedMb = totalUsedMb
        self.reclaimedMb = reclaimedMb
    }
}

public struct NodeRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let kind: NodeDisplayKind
    public let endpoint: String
    public let online: Bool
    public let capabilities: [String]
    public let allowedCapabilities: [String]?
    public let lastSeenAt: Double
    public let hasToken: Bool?
    public let vncUrl: String?

    public init(
        id: String,
        name: String,
        kind: NodeDisplayKind,
        endpoint: String,
        online: Bool,
        capabilities: [String],
        allowedCapabilities: [String]? = nil,
        lastSeenAt: Double,
        hasToken: Bool? = nil,
        vncUrl: String? = nil
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.endpoint = endpoint
        self.online = online
        self.capabilities = capabilities
        self.allowedCapabilities = allowedCapabilities
        self.lastSeenAt = lastSeenAt
        self.hasToken = hasToken
        self.vncUrl = vncUrl
    }
}

public struct BridgeTaskRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let idempotencyKey: String
    public let sourceHarness: String
    public let targetNodeId: String
    public let targetHarness: String
    public let prompt: String
    public let requiresApproval: Bool
    public let status: BridgeTaskDisplayStatus
    public let approved: Bool
    public let decidedBy: BridgeActor?
    public let response: String
    public let createdAt: Double
    public let updatedAt: Double

    public init(
        id: String,
        idempotencyKey: String,
        sourceHarness: String,
        targetNodeId: String,
        targetHarness: String,
        prompt: String,
        requiresApproval: Bool,
        status: BridgeTaskDisplayStatus,
        approved: Bool,
        decidedBy: BridgeActor? = nil,
        response: String,
        createdAt: Double,
        updatedAt: Double
    ) {
        self.id = id
        self.idempotencyKey = idempotencyKey
        self.sourceHarness = sourceHarness
        self.targetNodeId = targetNodeId
        self.targetHarness = targetHarness
        self.prompt = prompt
        self.requiresApproval = requiresApproval
        self.status = status
        self.approved = approved
        self.decidedBy = decidedBy
        self.response = response
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct McpAttachmentRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: McpAttachmentKind
    public let name: String
    public let transport: McpTransportKind
    public let commandOrUrl: String
    public let status: McpAttachmentStatus
    public let toolsCount: Int
    public let config: [String: String]?

    public init(
        id: String,
        kind: McpAttachmentKind,
        name: String,
        transport: McpTransportKind,
        commandOrUrl: String,
        status: McpAttachmentStatus,
        toolsCount: Int,
        config: [String: String]? = nil
    ) {
        self.id = id
        self.kind = kind
        self.name = name
        self.transport = transport
        self.commandOrUrl = commandOrUrl
        self.status = status
        self.toolsCount = toolsCount
        self.config = config
    }
}

public struct AuditRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: Int
    public let ts: Double
    public let kind: String
    public let summary: String

    public init(id: Int, ts: Double, kind: String, summary: String) {
        self.id = id
        self.ts = ts
        self.kind = kind
        self.summary = summary
    }
}

public struct ControlPlaneSnapshot: Codable, Sendable, Hashable {
    public let connected: Bool
    public let version: String
    public let posture: SafetyPosture
    public let coordinator: SnapshotCoordinatorInfo?
    public let daemon: DaemonRuntimeInfo
    public let projects: [ProjectRecord]
    public let sessions: [SessionRecord]
    public let accounts: [AccountRecord]
    public let quotaPolicy: QuotaPolicySnapshot
    public let worktrees: [WorktreeRecord]
    public let disk: DiskSnapshot
    public let nodes: [NodeRecord]
    public let tasks: [BridgeTaskRecord]
    public let mcpAttachments: [McpAttachmentRecord]
    public let audit: [AuditRecord]
    public let undoCloseBuffer: [UndoCloseEntry]
    public let keepAwake: KeepAwakeStatus?

    public init(
        connected: Bool,
        version: String,
        posture: SafetyPosture = .supervised,
        coordinator: SnapshotCoordinatorInfo? = nil,
        daemon: DaemonRuntimeInfo,
        projects: [ProjectRecord],
        sessions: [SessionRecord],
        accounts: [AccountRecord],
        quotaPolicy: QuotaPolicySnapshot,
        worktrees: [WorktreeRecord],
        disk: DiskSnapshot,
        nodes: [NodeRecord],
        tasks: [BridgeTaskRecord],
        mcpAttachments: [McpAttachmentRecord],
        audit: [AuditRecord],
        undoCloseBuffer: [UndoCloseEntry] = [],
        keepAwake: KeepAwakeStatus? = nil
    ) {
        self.connected = connected
        self.version = version
        self.posture = posture
        self.coordinator = coordinator
        self.daemon = daemon
        self.projects = projects
        self.sessions = sessions
        self.accounts = accounts
        self.quotaPolicy = quotaPolicy
        self.worktrees = worktrees
        self.disk = disk
        self.nodes = nodes
        self.tasks = tasks
        self.mcpAttachments = mcpAttachments
        self.audit = audit
        self.undoCloseBuffer = undoCloseBuffer
        self.keepAwake = keepAwake
    }

    enum CodingKeys: String, CodingKey {
        case connected
        case version
        case posture
        case coordinator
        case daemon
        case projects
        case sessions
        case accounts
        case quotaPolicy
        case worktrees
        case disk
        case nodes
        case tasks
        case mcpAttachments
        case audit
        case undoCloseBuffer
        case keepAwake
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.connected = try c.decode(Bool.self, forKey: .connected)
        self.version = try c.decode(String.self, forKey: .version)
        self.posture = try c.decodeIfPresent(SafetyPosture.self, forKey: .posture) ?? .supervised
        self.coordinator = try c.decodeIfPresent(SnapshotCoordinatorInfo.self, forKey: .coordinator)
        self.daemon = try c.decode(DaemonRuntimeInfo.self, forKey: .daemon)
        self.projects = try c.decode([ProjectRecord].self, forKey: .projects)
        self.sessions = try c.decode([SessionRecord].self, forKey: .sessions)
        self.accounts = try c.decode([AccountRecord].self, forKey: .accounts)
        self.quotaPolicy = try c.decode(QuotaPolicySnapshot.self, forKey: .quotaPolicy)
        self.worktrees = try c.decode([WorktreeRecord].self, forKey: .worktrees)
        self.disk = try c.decode(DiskSnapshot.self, forKey: .disk)
        self.nodes = try c.decode([NodeRecord].self, forKey: .nodes)
        self.tasks = try c.decode([BridgeTaskRecord].self, forKey: .tasks)
        self.mcpAttachments = try c.decode([McpAttachmentRecord].self, forKey: .mcpAttachments)
        self.audit = try c.decode([AuditRecord].self, forKey: .audit)
        self.undoCloseBuffer = try c.decodeIfPresent([UndoCloseEntry].self, forKey: .undoCloseBuffer) ?? []
        self.keepAwake = try c.decodeIfPresent(KeepAwakeStatus.self, forKey: .keepAwake)
    }
}

// MARK: - Session, Diff, Checkpoint, Search & Stream DTOs

public struct SessionCheckpointRecord: Codable, Sendable, Hashable, Identifiable {
    public let sessionId: String
    public let turn: Int
    public let refName: String
    public let commitSha: String
    public let label: String
    public let createdAt: Double

    public var id: String { "\(sessionId)-turn-\(turn)" }
    public var shortSha: String { String(commitSha.prefix(8)) }

    public init(
        sessionId: String,
        turn: Int,
        refName: String,
        commitSha: String,
        label: String,
        createdAt: Double
    ) {
        self.sessionId = sessionId
        self.turn = turn
        self.refName = refName
        self.commitSha = commitSha
        self.label = label
        self.createdAt = createdAt
    }
}

public struct DiffFileStat: Codable, Sendable, Hashable, Identifiable {
    public let path: String
    public let additions: Int
    public let deletions: Int

    public var id: String { path }

    public init(path: String, additions: Int, deletions: Int) {
        self.path = path
        self.additions = additions
        self.deletions = deletions
    }
}

public struct SessionDiffResult: Codable, Sendable, Hashable {
    public let sessionId: String
    public let scope: GitDiffScope?
    public let fromTurn: Int?
    public let toTurn: Int?
    public let files: [DiffFileStat]
    public let patch: String
    public let truncated: Bool

    public init(
        sessionId: String,
        scope: GitDiffScope? = nil,
        fromTurn: Int?,
        toTurn: Int?,
        files: [DiffFileStat],
        patch: String,
        truncated: Bool
    ) {
        self.sessionId = sessionId
        self.scope = scope
        self.fromTurn = fromTurn
        self.toTurn = toTurn
        self.files = files
        self.patch = patch
        self.truncated = truncated
    }
}

public typealias SessionDiffResponse = SessionDiffResult

public struct SessionStreamEvent: Codable, Sendable, Hashable {
    public let seq: Int
    public let text: String
    public let oscState: Osc7501State
    public let status: SessionDisplayStatus
    public let oscMessage: String

    public init(
        seq: Int,
        text: String,
        oscState: Osc7501State,
        status: SessionDisplayStatus,
        oscMessage: String
    ) {
        self.seq = seq
        self.text = text
        self.oscState = oscState
        self.status = status
        self.oscMessage = oscMessage
    }
}

public struct DaemonChangeEvent: Codable, Sendable, Hashable {
    public let kind: String
    public let ts: Double
    public let sessionId: String?

    public init(kind: String, ts: Double, sessionId: String? = nil) {
        self.kind = kind
        self.ts = ts
        self.sessionId = sessionId
    }
}

public struct SearchHit: Codable, Sendable, Hashable, Identifiable {
    public let sessionId: String
    public let projectId: String
    public let snippet: String
    public let archived: Bool
    public let updatedAt: Double

    public var id: String { "\(sessionId)-\(snippet.hashValue)" }

    public init(sessionId: String, projectId: String, snippet: String, archived: Bool, updatedAt: Double) {
        self.sessionId = sessionId
        self.projectId = projectId
        self.snippet = snippet
        self.archived = archived
        self.updatedAt = updatedAt
    }
}

// MARK: - Pairing DTOs & Base64URL Fragment Decoder

public struct PairingLanPosture: Codable, Sendable, Hashable {
    public let lanIp: String?
    public let vpnTunnelInterfaces: [String]
    public let vpnActive: Bool
    public let directLanReachableHint: Bool
    public let tlsEnabled: Bool
    public let mode: String
    public let summary: String

    public init(
        lanIp: String? = nil,
        vpnTunnelInterfaces: [String] = [],
        vpnActive: Bool = false,
        directLanReachableHint: Bool = false,
        tlsEnabled: Bool = false,
        mode: String = "loopback_only",
        summary: String = ""
    ) {
        self.lanIp = lanIp
        self.vpnTunnelInterfaces = vpnTunnelInterfaces
        self.vpnActive = vpnActive
        self.directLanReachableHint = directLanReachableHint
        self.tlsEnabled = tlsEnabled
        self.mode = mode
        self.summary = summary
    }
}

public struct PairingNetworkInfo: Codable, Sendable, Hashable {
    public let preferredKind: PairingNetworkKind
    public let baseUrl: String
    public let tailscaleIp: String?
    public let tailscaleIpv6: String?
    public let lanIp: String?
    public let loopbackUrl: String
    public let tls: Bool?
    public let tlsFingerprintSha256: String?
    public let lanPosture: PairingLanPosture?

    public init(
        preferredKind: PairingNetworkKind,
        baseUrl: String,
        tailscaleIp: String? = nil,
        tailscaleIpv6: String? = nil,
        lanIp: String? = nil,
        loopbackUrl: String,
        tls: Bool? = nil,
        tlsFingerprintSha256: String? = nil,
        lanPosture: PairingLanPosture? = nil
    ) {
        self.preferredKind = preferredKind
        self.baseUrl = baseUrl
        self.tailscaleIp = tailscaleIp
        self.tailscaleIpv6 = tailscaleIpv6
        self.lanIp = lanIp
        self.loopbackUrl = loopbackUrl
        self.tls = tls
        self.tlsFingerprintSha256 = tlsFingerprintSha256
        self.lanPosture = lanPosture
    }
}

public struct PairingCreateResult: Codable, Sendable, Hashable {
    public let url: String
    public let fragmentUrl: String
    public let code: String
    public let expiresAt: Double
    public let qrSvg: String
    public let qrAscii: String
    public let network: PairingNetworkInfo
    public let tlsFingerprintSha256: String?

    public var effectiveTLSFingerprintSha256: String? {
        HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256 ?? network.tlsFingerprintSha256)
    }

    public init(
        url: String,
        fragmentUrl: String,
        code: String,
        expiresAt: Double,
        qrSvg: String,
        qrAscii: String,
        network: PairingNetworkInfo,
        tlsFingerprintSha256: String? = nil
    ) {
        self.url = url
        self.fragmentUrl = fragmentUrl
        self.code = code
        self.expiresAt = expiresAt
        self.qrSvg = qrSvg
        self.qrAscii = qrAscii
        self.network = network
        self.tlsFingerprintSha256 = tlsFingerprintSha256
    }
}

public struct PairingRedeemResult: Codable, Sendable, Hashable {
    public let token: String
    public let expiresAt: Double?
    public let label: String

    public init(token: String, expiresAt: Double?, label: String) {
        self.token = token
        self.expiresAt = expiresAt
        self.label = label
    }
}

public enum PairingFragmentError: Error, LocalizedError, Equatable, Sendable {
    case missingFragment
    case invalidBase64URL
    case invalidPayloadJSON
    case invalidDaemonURL(String)
    case emptyCode
    case invalidTLSFingerprint(String)

    public var errorDescription: String? {
        switch self {
        case .missingFragment:
            "Missing #pair= pairing payload."
        case .invalidBase64URL:
            "Pairing payload is not valid base64url."
        case .invalidPayloadJSON:
            "Pairing payload JSON must contain \"url\" and \"code\"."
        case .invalidDaemonURL(let url):
            "Invalid daemon URL in pairing link: \(url)"
        case .emptyCode:
            "Pairing code cannot be empty."
        case .invalidTLSFingerprint(let value):
            "Invalid pinned TLS SHA-256 fingerprint in pairing link: \(value)"
        }
    }
}

public typealias PairingPayload = PairingFragmentPayload

public struct PairingFragmentPayload: Codable, Sendable, Equatable {
    public let url: String
    public let code: String
    public let tlsFingerprintSha256: String?

    public init(url: String, code: String, tlsFingerprintSha256: String? = nil) {
        self.url = url
        self.code = code
        self.tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
    }

    public var isTLSCertPinned: Bool {
        url.lowercased().hasPrefix("https://")
            && HostTLSCertificatePinner.isValidSHA256Fingerprint(tlsFingerprintSha256)
    }

    public var shortTLSFingerprint: String? {
        HostTLSCertificatePinner.shortFingerprint(tlsFingerprintSha256)
    }

    /// Decodes a `#pair=<base64url>` link, `vibemux://pair?...` deep link, fragment, or raw base64url token.
    public static func decode(from rawInput: String) throws -> PairingFragmentPayload {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw PairingFragmentError.missingFragment
        }

        // Support native custom scheme deep links:
        //   vibemux://pair?url=https://10.20.30.40:4390&code=VBM-...&tlsFingerprintSha256=<64-HEX>
        //   vibemux://pair?payload=<base64url>
        //   vibemux://pair?pair=<base64url>
        //   vibemux://pair#pair=<base64url>
        if trimmed.lowercased().hasPrefix("vibemux://"),
           let components = URLComponents(string: trimmed)
        {
            let items = components.queryItems ?? []
            if let directURL = items.first(where: { $0.name == "url" })?.value,
               let directCode = items.first(where: { $0.name == "code" })?.value
            {
                let directFingerprint = items.first(where: {
                    $0.name == "tlsFingerprintSha256" || $0.name == "fp"
                })?.value
                return try validate(
                    url: directURL,
                    code: directCode,
                    tlsFingerprintSha256: directFingerprint
                )
            }
            if let b64Query = items.first(where: { $0.name == "pair" || $0.name == "payload" })?.value,
               !b64Query.isEmpty
            {
                return try decodeBase64URLPayload(b64Query)
            }
            if let fragment = components.fragment, !fragment.isEmpty {
                return try decode(from: "#\(fragment)")
            }
            throw PairingFragmentError.missingFragment
        }

        let encoded: String
        if let range = trimmed.range(of: "#pair=") {
            encoded = String(trimmed[range.upperBound...])
                .components(separatedBy: CharacterSet(charactersIn: "& \t\r\n"))
                .first ?? ""
        } else if trimmed.hasPrefix("pair=") {
            encoded = String(trimmed.dropFirst("pair=".count))
        } else if !trimmed.contains("://") && !trimmed.contains("#") {
            encoded = trimmed
        } else {
            throw PairingFragmentError.missingFragment
        }

        guard !encoded.isEmpty else {
            throw PairingFragmentError.missingFragment
        }

        return try decodeBase64URLPayload(encoded)
    }

    private static func decodeBase64URLPayload(_ encoded: String) throws -> PairingFragmentPayload {
        var base64 = encoded
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = base64.count % 4
        if remainder > 0 {
            base64 += String(repeating: "=", count: 4 - remainder)
        }

        guard let data = Data(base64Encoded: base64) else {
            throw PairingFragmentError.invalidBase64URL
        }

        let decoded: PairingFragmentPayload
        do {
            decoded = try JSONDecoder().decode(PairingFragmentPayload.self, from: data)
        } catch {
            throw PairingFragmentError.invalidPayloadJSON
        }

        return try validate(
            url: decoded.url,
            code: decoded.code,
            tlsFingerprintSha256: decoded.tlsFingerprintSha256
        )
    }

    private static func validate(
        url rawURL: String,
        code rawCode: String,
        tlsFingerprintSha256 rawFingerprint: String? = nil
    ) throws -> PairingFragmentPayload {
        let cleanURL = rawURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parsed = URL(string: cleanURL),
              let scheme = parsed.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              parsed.host != nil
        else {
            throw PairingFragmentError.invalidDaemonURL(rawURL)
        }

        let cleanCode = rawCode.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanCode.isEmpty else {
            throw PairingFragmentError.emptyCode
        }

        let normalizedFingerprint: String?
        if let rawFingerprint, !rawFingerprint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let normalized = HostTLSCertificatePinner.normalizeFingerprint(rawFingerprint),
                  HostTLSCertificatePinner.isValidSHA256Fingerprint(normalized)
            else {
                throw PairingFragmentError.invalidTLSFingerprint(rawFingerprint)
            }
            normalizedFingerprint = normalized
        } else {
            normalizedFingerprint = nil
        }

        let normalizedURL = cleanURL.hasSuffix("/") ? String(cleanURL.dropLast()) : cleanURL
        return PairingFragmentPayload(
            url: normalizedURL,
            code: cleanCode,
            tlsFingerprintSha256: normalizedFingerprint
        )
    }
}

// MARK: - API Response Wrappers

public struct HealthResponse: Codable, Sendable, Equatable {
    public let ok: Bool
    public let service: String
    public let version: String
    public let pid: Int
    public let uptimeMs: Double
    public let tls: Bool?
    public let tlsFingerprintSha256: String?
    public let keepAwake: KeepAwakeStatus?

    public init(
        ok: Bool,
        service: String,
        version: String,
        pid: Int,
        uptimeMs: Double,
        tls: Bool? = nil,
        tlsFingerprintSha256: String? = nil,
        keepAwake: KeepAwakeStatus? = nil
    ) {
        self.ok = ok
        self.service = service
        self.version = version
        self.pid = pid
        self.uptimeMs = uptimeMs
        self.tls = tls
        self.tlsFingerprintSha256 = tlsFingerprintSha256
        self.keepAwake = keepAwake
    }
}

public struct SearchResponse: Codable, Sendable {
    public let results: [SearchHit]
}

public struct CheckpointsResponse: Codable, Sendable {
    public let sessionId: String
    public let checkpoints: [SessionCheckpointRecord]
}

public struct RegisterProjectResponse: Codable, Sendable {
    public let project: ProjectRecord
    public let rootSession: SessionRecord
}

public struct ProjectAccountResponse: Codable, Sendable {
    public let ok: Bool?
    public let project: ProjectRecord
}

public struct SessionWrapperResponse: Codable, Sendable {
    public let session: SessionRecord
}

public struct SendToSessionResponse: Codable, Sendable, Hashable {
    public let routedToSessionId: String?
    public let dispatchedTask: BridgeTaskRecord?
    public let queuedPrompt: QueuedPromptRecord?
    public let queued: Bool?
    public let sent: Bool
    public let turnId: String?
    public let turn: StructuredTurn?

    public init(
        routedToSessionId: String? = nil,
        dispatchedTask: BridgeTaskRecord? = nil,
        queuedPrompt: QueuedPromptRecord? = nil,
        queued: Bool? = nil,
        sent: Bool,
        turnId: String? = nil,
        turn: StructuredTurn? = nil
    ) {
        self.routedToSessionId = routedToSessionId
        self.dispatchedTask = dispatchedTask
        self.queuedPrompt = queuedPrompt
        self.queued = queued
        self.sent = sent
        self.turnId = turnId
        self.turn = turn
    }
}

public struct SendKeyResponse: Codable, Sendable {
    public let sessionId: String
    public let key: String
    public let sent: Bool
}

public struct CancelQueuedPromptResponse: Codable, Sendable {
    public let removed: Bool
    public let queuedPrompts: [QueuedPromptRecord]
}

public struct SteerQueuedPromptResponse: Codable, Sendable {
    public let steered: Bool
    public let prompt: QueuedPromptRecord
    public let result: SendToSessionResponse
}

public struct RollbackSessionResponse: Codable, Sendable, Hashable {
    public let sessionId: String
    public let rolledBackToTurn: Int
    public let checkpoint: SessionCheckpointRecord?
    public let conversationRolledBack: Bool?
    public let prunedTurns: Int?
    public let prunedItems: Int?

    public init(
        sessionId: String,
        rolledBackToTurn: Int,
        checkpoint: SessionCheckpointRecord? = nil,
        conversationRolledBack: Bool? = nil,
        prunedTurns: Int? = nil,
        prunedItems: Int? = nil
    ) {
        self.sessionId = sessionId
        self.rolledBackToTurn = rolledBackToTurn
        self.checkpoint = checkpoint
        self.conversationRolledBack = conversationRolledBack
        self.prunedTurns = prunedTurns
        self.prunedItems = prunedItems
    }
}

public struct AccountWrapperResponse: Codable, Sendable {
    public let account: AccountRecord
}

public struct QuotaPolicyResponse: Codable, Sendable {
    public let allowCrossProviderFailover: Bool
}

public struct RateLimitAccountResponse: Codable, Sendable {
    public let activeAccountId: String
    public let blockedReason: String
    public let failoverCount: Int
    public let failedOverSessions: [String]
}

public struct WorktreesScanResponse: Codable, Sendable {
    public let worktrees: [WorktreeRecord]
}

public struct VerifyWorktreeResponse: Codable, Sendable {
    public let worktree: WorktreeRecord
    public let passed: Bool
    public let command: String
    public let output: String
}

public struct MergeWorktreeResponse: Codable, Sendable {
    public let worktree: WorktreeRecord
    public let targetBranch: String
    public let mergeCommit: String
}

public struct BackupWorktreeResponse: Codable, Sendable {
    public let worktree: WorktreeRecord
    public let backupSha: String
    public let backupRef: String
    public let bundlePath: String
}

public struct PruneWorktreeResponse: Codable, Sendable {
    public let worktree: WorktreeRecord
    public let reclaimedMb: Double
}

public struct NodeWrapperResponse: Codable, Sendable {
    public let node: NodeRecord
}

public struct TaskWrapperResponse: Codable, Sendable {
    public let task: BridgeTaskRecord
}

public struct McpAttachmentWrapperResponse: Codable, Sendable {
    public let attachment: McpAttachmentRecord
}

public struct DaemonErrorEnvelope: Codable, Sendable {
    public let error: String
    public let code: String?
}

// MARK: - Voice Mode (Bluebox Relay) DTOs

public struct VoiceOption: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let description: String?
    public let language: String?
    public let engine: String?
    public let cloned: Bool?

    public init(
        id: String,
        name: String,
        description: String? = nil,
        language: String? = nil,
        engine: String? = nil,
        cloned: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.description = description
        self.language = language
        self.engine = engine
        self.cloned = cloned
    }
}

public struct VoiceHealthResponse: Codable, Sendable, Hashable {
    public let available: Bool
    public let blueboxUrl: String
    public let defaultTtsModel: String
    public let defaultSttModel: String
    public let defaultVoiceId: String
    public let ttsModels: [String]
    public let sttModels: [String]
    public let voices: [VoiceOption]
    public let error: String?

    public init(
        available: Bool,
        blueboxUrl: String,
        defaultTtsModel: String,
        defaultSttModel: String,
        defaultVoiceId: String,
        ttsModels: [String],
        sttModels: [String],
        voices: [VoiceOption],
        error: String? = nil
    ) {
        self.available = available
        self.blueboxUrl = blueboxUrl
        self.defaultTtsModel = defaultTtsModel
        self.defaultSttModel = defaultSttModel
        self.defaultVoiceId = defaultVoiceId
        self.ttsModels = ttsModels
        self.sttModels = sttModels
        self.voices = voices
        self.error = error
    }

    enum CodingKeys: String, CodingKey {
        case available
        case blueboxUrl
        case defaultTtsModel
        case defaultSttModel
        case defaultVoiceId
        case ttsModels
        case sttModels
        case voices
        case error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.available = try c.decode(Bool.self, forKey: .available)
        self.blueboxUrl = try c.decodeIfPresent(String.self, forKey: .blueboxUrl) ?? ""
        self.defaultTtsModel = try c.decodeIfPresent(String.self, forKey: .defaultTtsModel) ?? "paradee-8m"
        self.defaultSttModel = try c.decodeIfPresent(String.self, forKey: .defaultSttModel) ?? "phonon-2"
        self.defaultVoiceId = try c.decodeIfPresent(String.self, forKey: .defaultVoiceId) ?? "am_michael"
        self.ttsModels = try c.decodeIfPresent([String].self, forKey: .ttsModels) ?? []
        self.sttModels = try c.decodeIfPresent([String].self, forKey: .sttModels) ?? []
        self.voices = try c.decodeIfPresent([VoiceOption].self, forKey: .voices) ?? []
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

public struct VoiceTranscribeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let text: String
    public let duration: Double?
    public let language: String?
    public let engine: String?
    public let latencyMs: Double?
    public let isFinal: Bool?

    public init(
        ok: Bool = true,
        text: String,
        duration: Double? = nil,
        language: String? = nil,
        engine: String? = nil,
        latencyMs: Double? = nil,
        isFinal: Bool? = nil
    ) {
        self.ok = ok
        self.text = text
        self.duration = duration
        self.language = language
        self.engine = engine
        self.latencyMs = latencyMs
        self.isFinal = isFinal
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case text
        case duration
        case language
        case engine
        case latencyMs
        case isFinal
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        self.duration = try c.decodeIfPresent(Double.self, forKey: .duration)
        self.language = try c.decodeIfPresent(String.self, forKey: .language)
        self.engine = try c.decodeIfPresent(String.self, forKey: .engine)
        self.latencyMs = try c.decodeIfPresent(Double.self, forKey: .latencyMs)
        self.isFinal = try c.decodeIfPresent(Bool.self, forKey: .isFinal)
    }
}

public struct VoiceSpeakResult: Codable, Sendable, Hashable {
    public let audioData: Data
    public let engine: String?
    public let voiceId: String?
    public let latencyMs: Double?
    public let contentType: String?

    public init(
        audioData: Data,
        engine: String? = nil,
        voiceId: String? = nil,
        latencyMs: Double? = nil,
        contentType: String? = nil
    ) {
        self.audioData = audioData
        self.engine = engine
        self.voiceId = voiceId
        self.latencyMs = latencyMs
        self.contentType = contentType
    }
}

// MARK: - Discovered Local Chats (Antigravity, Claude Code, Codex)

public enum DiscoveredChatSource: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case antigravity
    case claude
    case codex

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .antigravity: "Antigravity"
        case .claude: "Claude"
        case .codex: "Codex"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .antigravity: "cpu"
        case .claude: "bubble.left.and.text.bubble.right"
        case .codex: "chevron.left.forwardslash.chevron.right"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).lowercased()
        self = DiscoveredChatSource(rawValue: raw) ?? .claude
    }
}

public struct DiscoveredChatSummary: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let source: DiscoveredChatSource
    public let title: String
    public let preview: String
    public let cwd: String?
    public let projectName: String?
    public let updatedAt: Double
    public let messageCount: Int
    public let resumable: Bool
    public let runState: String?
    public let nodeId: String?
    public let deviceName: String?

    public var compositeId: String {
        "\(source.rawValue):\(id)"
    }

    public var cleanTitle: String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "\(source.displayName) Chat" : trimmed
    }

    public var subtitleLabel: String? {
        if let proj = projectName?.trimmingCharacters(in: .whitespacesAndNewlines), !proj.isEmpty {
            return proj
        }
        if let cwd = cwd?.trimmingCharacters(in: .whitespacesAndNewlines), !cwd.isEmpty {
            return URL(fileURLWithPath: cwd).lastPathComponent
        }
        return nil
    }

    public init(
        id: String,
        source: DiscoveredChatSource,
        title: String,
        preview: String = "",
        cwd: String? = nil,
        projectName: String? = nil,
        updatedAt: Double,
        messageCount: Int = 0,
        resumable: Bool = false,
        runState: String? = nil,
        nodeId: String? = nil,
        deviceName: String? = nil
    ) {
        self.id = id
        self.source = source
        self.title = title
        self.preview = preview
        self.cwd = cwd
        self.projectName = projectName
        self.updatedAt = updatedAt
        self.messageCount = messageCount
        self.resumable = resumable
        self.runState = runState
        self.nodeId = nodeId
        self.deviceName = deviceName
    }
}

public struct DiscoveredChatsCounts: Codable, Sendable, Hashable {
    public let antigravity: Int
    public let claude: Int
    public let codex: Int
    public let total: Int

    public init(antigravity: Int = 0, claude: Int = 0, codex: Int = 0, total: Int = 0) {
        self.antigravity = antigravity
        self.claude = claude
        self.codex = codex
        self.total = total
    }
}

public struct DiscoveredChatsListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let chats: [DiscoveredChatSummary]
    public let counts: DiscoveredChatsCounts
    public let scannedAt: Double

    public init(
        ok: Bool = true,
        chats: [DiscoveredChatSummary],
        counts: DiscoveredChatsCounts,
        scannedAt: Double
    ) {
        self.ok = ok
        self.chats = chats
        self.counts = counts
        self.scannedAt = scannedAt
    }
}

public struct DiscoveredChatMessage: Codable, Sendable, Hashable, Identifiable {
    public let role: String
    public let text: String
    public let timestamp: Double?
    public let attribution: String?
    public let sender: String?

    public var id: String {
        "\(role)-\(attribution ?? "")-\(timestamp ?? 0)-\(text.prefix(32).hashValue)"
    }

    public var isUser: Bool {
        role.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "user"
    }

    public var isAgentApiBridge: Bool {
        attribution?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "agentapi_bridge"
    }

    /// Honest attribution caption for messages delivered through the Vibemux agentapi bridge.
    public var attributionCaption: String? {
        if isAgentApiBridge {
            return "Sent via Vibemux (agentapi)"
        }
        return nil
    }

    public init(
        role: String,
        text: String,
        timestamp: Double? = nil,
        attribution: String? = nil,
        sender: String? = nil
    ) {
        self.role = role
        self.text = text
        self.timestamp = timestamp
        self.attribution = attribution
        self.sender = sender
    }
}

public struct DiscoveredChatDetail: Codable, Sendable, Hashable {
    public let summary: DiscoveredChatSummary
    public let messages: [DiscoveredChatMessage]
    public let truncated: Bool
    public let continuation: AntigravityContinuationEligibility?

    public init(
        summary: DiscoveredChatSummary,
        messages: [DiscoveredChatMessage],
        truncated: Bool = false,
        continuation: AntigravityContinuationEligibility? = nil
    ) {
        self.summary = summary
        self.messages = messages
        self.truncated = truncated
        self.continuation = continuation
    }
}

public struct DiscoveredChatDetailResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let chat: DiscoveredChatDetail
}

public struct ResumedFromRef: Codable, Sendable, Hashable {
    public let source: DiscoveredChatSource
    public let id: String

    public init(source: DiscoveredChatSource, id: String) {
        self.source = source
        self.id = id
    }
}

public struct ResumeDiscoveredChatResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord
    public let project: ProjectRecord
    public let resumedFrom: ResumedFromRef
}

// MARK: - SSH Config Hosts & Interactive SSH Session DTOs

public struct SshHostRecord: Codable, Sendable, Hashable, Identifiable {
    public let alias: String
    public let hostname: String?
    public let user: String?
    public let port: Int?
    public let endpoint: String

    public var id: String { alias }

    public var connectionSummary: String {
        var parts: [String] = []
        if let user, !user.isEmpty, let hostname, !hostname.isEmpty {
            parts.append("\(user)@\(hostname)")
        } else if let hostname, !hostname.isEmpty {
            parts.append(hostname)
        } else {
            parts.append(endpoint)
        }
        if let port, port != 22 {
            parts.append(":\(port)")
        }
        return parts.joined()
    }

    public init(
        alias: String,
        hostname: String? = nil,
        user: String? = nil,
        port: Int? = nil,
        endpoint: String
    ) {
        self.alias = alias
        self.hostname = hostname
        self.user = user
        self.port = port
        self.endpoint = endpoint
    }
}

public struct SshHostsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let hosts: [SshHostRecord]
}

public struct SshSessionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let host: String
    public let session: SessionRecord
    public let project: ProjectRecord
}

// MARK: - Wave B: Safety Posture, Resize, Attachments & Config / init.lua DTOs

public struct PostureResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let posture: SafetyPosture

    public init(ok: Bool = true, posture: SafetyPosture) {
        self.ok = ok
        self.posture = posture
    }
}

public struct SessionResizeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let cols: Int
    public let rows: Int

    public init(ok: Bool = true, cols: Int, rows: Int) {
        self.ok = ok
        self.cols = cols
        self.rows = rows
    }
}

public enum AttachmentKind: String, Codable, Sendable, Hashable {
    case image
    case video
    case audio
    case file

    public static func infer(from mimeType: String) -> AttachmentKind {
        let lower = mimeType.lowercased()
        if lower.hasPrefix("image/") { return .image }
        if lower.hasPrefix("video/") { return .video }
        if lower.hasPrefix("audio/") { return .audio }
        return .file
    }

    public var sfSymbol: String {
        switch self {
        case .image: "photo"
        case .video: "video"
        case .audio: "waveform"
        case .file: "doc"
        }
    }
}

public struct AttachmentRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let sessionId: String
    public let filename: String
    public let mimeType: String
    public let kind: AttachmentKind
    public let bytes: Int
    public let path: String
    public let url: String
    public let createdAt: Double

    public var isImage: Bool {
        kind == .image || mimeType.lowercased().hasPrefix("image/")
    }

    public var isVideo: Bool {
        kind == .video || mimeType.lowercased().hasPrefix("video/")
    }

    public var isAudio: Bool {
        kind == .audio || mimeType.lowercased().hasPrefix("audio/")
    }

    public var sfSymbol: String {
        kind.sfSymbol
    }

    public var formattedBytes: String {
        if bytes >= 1_048_576 {
            return String(format: "%.1f MB", Double(bytes) / 1_048_576.0)
        }
        if bytes >= 1024 {
            return "\(max(1, bytes / 1024)) KB"
        }
        return "\(bytes) B"
    }

    public var promptTag: String {
        switch kind {
        case .image: "[Attached image: \(path)]"
        case .video: "[Attached video: \(path)]"
        case .audio: "[Attached audio: \(path)]"
        case .file: "[Attached file: \(path)]"
        }
    }

    public init(
        id: String,
        sessionId: String,
        filename: String,
        mimeType: String,
        bytes: Int,
        path: String,
        url: String,
        createdAt: Double,
        kind: AttachmentKind? = nil
    ) {
        self.id = id
        self.sessionId = sessionId
        self.filename = filename
        self.mimeType = mimeType
        self.kind = kind ?? AttachmentKind.infer(from: mimeType)
        self.bytes = bytes
        self.path = path
        self.url = url
        self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey {
        case id
        case sessionId
        case filename
        case mimeType
        case kind
        case bytes
        case path
        case url
        case createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.filename = try c.decode(String.self, forKey: .filename)
        let mime = try c.decode(String.self, forKey: .mimeType)
        self.mimeType = mime
        self.kind = (try? c.decodeIfPresent(AttachmentKind.self, forKey: .kind)) ?? AttachmentKind.infer(from: mime)
        self.bytes = try c.decode(Int.self, forKey: .bytes)
        self.path = try c.decode(String.self, forKey: .path)
        self.url = try c.decode(String.self, forKey: .url)
        self.createdAt = try c.decode(Double.self, forKey: .createdAt)
    }
}

public struct AttachmentReferenceMatch: Sendable, Equatable, Hashable {
    public let kindLabel: String
    public let path: String
    public let rawTag: String

    public init(kindLabel: String, path: String, rawTag: String) {
        self.kindLabel = kindLabel
        self.path = path
        self.rawTag = rawTag
    }
}

public enum AttachmentReferenceParser {
    private static let pattern = #"\[Attached\s+(image|video|audio|file):\s*([^\]]+)\]"#

    public static func extractReferences(from text: String) -> [AttachmentReferenceMatch] {
        guard text.contains("[Attached "),
              let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
        else { return [] }
        let nsText = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: nsText.length))
        return matches.compactMap { match in
            guard match.numberOfRanges >= 3 else { return nil }
            let kindLabel = nsText.substring(with: match.range(at: 1)).lowercased()
            let path = nsText.substring(with: match.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines)
            let rawTag = nsText.substring(with: match.range)
            guard !path.isEmpty else { return nil }
            return AttachmentReferenceMatch(kindLabel: kindLabel, path: path, rawTag: rawTag)
        }
    }

    public static func strippingReferences(from text: String) -> String {
        guard text.contains("[Attached "),
              let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
        else { return text }
        let range = NSRange(location: 0, length: (text as NSString).length)
        let stripped = regex.stringByReplacingMatches(in: text, range: range, withTemplate: "")
        return stripped
            .replacingOccurrences(of: "\n\n\n", with: "\n\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    public static func resolveAttachments(
        from text: String,
        available: [AttachmentRecord]
    ) -> [AttachmentRecord] {
        let refs = extractReferences(from: text)
        guard !refs.isEmpty, !available.isEmpty else { return [] }
        var seen = Set<String>()
        var resolved: [AttachmentRecord] = []
        for ref in refs {
            let refBasename = URL(fileURLWithPath: ref.path).lastPathComponent
            if let match = available.first(where: {
                $0.path == ref.path
                    || (!refBasename.isEmpty && ($0.filename == refBasename || URL(fileURLWithPath: $0.path).lastPathComponent == refBasename))
            }) {
                if seen.insert(match.id).inserted {
                    resolved.append(match)
                }
            }
        }
        return resolved
    }
}

public struct AttachmentUploadResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let attachment: AttachmentRecord
}

public struct AttachmentsListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let attachments: [AttachmentRecord]
}

public struct DaemonVoiceConfig: Codable, Sendable, Hashable {
    public var defaultVoiceId: String?
    public var defaultTtsModel: String?
    public var defaultSttModel: String?
    public var handsFreeDefault: Bool?

    public init(
        defaultVoiceId: String? = nil,
        defaultTtsModel: String? = nil,
        defaultSttModel: String? = nil,
        handsFreeDefault: Bool? = nil
    ) {
        self.defaultVoiceId = defaultVoiceId
        self.defaultTtsModel = defaultTtsModel
        self.defaultSttModel = defaultSttModel
        self.handsFreeDefault = handsFreeDefault
    }
}

public struct DaemonNotificationsConfig: Codable, Sendable, Hashable {
    public var webhookUrl: String?
    public var webhookBearer: String?
    public var onBlocked: Bool
    public var onApproval: Bool
    public var onDone: Bool

    public init(
        webhookUrl: String? = nil,
        webhookBearer: String? = nil,
        onBlocked: Bool = true,
        onApproval: Bool = true,
        onDone: Bool = false
    ) {
        self.webhookUrl = webhookUrl
        self.webhookBearer = webhookBearer
        self.onBlocked = onBlocked
        self.onApproval = onApproval
        self.onDone = onDone
    }

    enum CodingKeys: String, CodingKey {
        case webhookUrl
        case webhookBearer
        case onBlocked
        case onApproval
        case onDone
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.webhookUrl = try c.decodeIfPresent(String.self, forKey: .webhookUrl)
        self.webhookBearer = try c.decodeIfPresent(String.self, forKey: .webhookBearer)
        self.onBlocked = try c.decodeIfPresent(Bool.self, forKey: .onBlocked) ?? true
        self.onApproval = try c.decodeIfPresent(Bool.self, forKey: .onApproval) ?? true
        self.onDone = try c.decodeIfPresent(Bool.self, forKey: .onDone) ?? false
    }
}

public struct DaemonTerminalConfig: Codable, Sendable, Hashable {
    public var defaultMode: String
    public var fontSize: Int?

    public init(defaultMode: String = "clean", fontSize: Int? = nil) {
        self.defaultMode = defaultMode
        self.fontSize = fontSize
    }

    enum CodingKeys: String, CodingKey {
        case defaultMode
        case fontSize
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.defaultMode = try c.decodeIfPresent(String.self, forKey: .defaultMode) ?? "clean"
        self.fontSize = try c.decodeIfPresent(Int.self, forKey: .fontSize)
    }
}

public struct DaemonConfigHook: Codable, Sendable, Hashable, Identifiable {
    public var event: String
    public var webhookUrl: String?
    public var messageTemplate: String?

    public var id: String { "\(event)-\(webhookUrl ?? "")-\(messageTemplate ?? "")" }

    public init(event: String, webhookUrl: String? = nil, messageTemplate: String? = nil) {
        self.event = event
        self.webhookUrl = webhookUrl
        self.messageTemplate = messageTemplate
    }
}

public struct DaemonCoordinatorConfig: Codable, Sendable, Hashable {
    public var brain: CoordinatorBrain

    public init(brain: CoordinatorBrain = .auto) {
        self.brain = brain
    }

    enum CodingKeys: String, CodingKey {
        case brain
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.brain = try c.decodeIfPresent(CoordinatorBrain.self, forKey: .brain) ?? .auto
    }
}

public struct DaemonUserConfig: Codable, Sendable, Hashable {
    public var voice: DaemonVoiceConfig
    public var notifications: DaemonNotificationsConfig
    public var terminal: DaemonTerminalConfig
    public var coordinator: DaemonCoordinatorConfig
    public var keybindings: [String: String]
    public var hooks: [DaemonConfigHook]

    public init(
        voice: DaemonVoiceConfig = DaemonVoiceConfig(),
        notifications: DaemonNotificationsConfig = DaemonNotificationsConfig(),
        terminal: DaemonTerminalConfig = DaemonTerminalConfig(),
        coordinator: DaemonCoordinatorConfig = DaemonCoordinatorConfig(),
        keybindings: [String: String] = [:],
        hooks: [DaemonConfigHook] = []
    ) {
        self.voice = voice
        self.notifications = notifications
        self.terminal = terminal
        self.coordinator = coordinator
        self.keybindings = keybindings
        self.hooks = hooks
    }

    enum CodingKeys: String, CodingKey {
        case voice
        case notifications
        case terminal
        case coordinator
        case keybindings
        case hooks
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.voice = try c.decodeIfPresent(DaemonVoiceConfig.self, forKey: .voice) ?? DaemonVoiceConfig()
        self.notifications = try c.decodeIfPresent(DaemonNotificationsConfig.self, forKey: .notifications) ?? DaemonNotificationsConfig()
        self.terminal = try c.decodeIfPresent(DaemonTerminalConfig.self, forKey: .terminal) ?? DaemonTerminalConfig()
        self.coordinator = try c.decodeIfPresent(DaemonCoordinatorConfig.self, forKey: .coordinator) ?? DaemonCoordinatorConfig()
        self.keybindings = try c.decodeIfPresent([String: String].self, forKey: .keybindings) ?? [:]
        self.hooks = try c.decodeIfPresent([DaemonConfigHook].self, forKey: .hooks) ?? []
    }
}

public struct DaemonConfigResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let config: DaemonUserConfig
    public let configJsonPath: String
    public let initLuaPath: String
    public let initLuaPresent: Bool
    public let initLuaRaw: String?

    public init(
        ok: Bool = true,
        config: DaemonUserConfig,
        configJsonPath: String,
        initLuaPath: String,
        initLuaPresent: Bool,
        initLuaRaw: String? = nil
    ) {
        self.ok = ok
        self.config = config
        self.configJsonPath = configJsonPath
        self.initLuaPath = initLuaPath
        self.initLuaPresent = initLuaPresent
        self.initLuaRaw = initLuaRaw
    }
}

// MARK: - Multi-Pane Split Workspace State (macOS 2–4 Live Panes)

public enum SplitAxis: String, Codable, Sendable, Hashable {
    case horizontal
    case vertical
}

public struct WorkspacePane: Identifiable, Sendable, Equatable, Hashable {
    public let id: UUID
    public var sessionId: String?
    public var terminalMode: TerminalRenderMode

    public init(
        id: UUID = UUID(),
        sessionId: String? = nil,
        terminalMode: TerminalRenderMode = .clean
    ) {
        self.id = id
        self.sessionId = sessionId
        self.terminalMode = terminalMode
    }
}

public struct WorkspaceSplitState: Sendable, Equatable {
    public static let maxPanes = 4

    public var panes: [WorkspacePane]
    public var activePaneId: UUID
    public var primaryAxis: SplitAxis
    public var secondaryAxis: SplitAxis

    public init(initialSessionId: String? = nil, initialMode: TerminalRenderMode = .clean) {
        let first = WorkspacePane(sessionId: initialSessionId, terminalMode: initialMode)
        self.panes = [first]
        self.activePaneId = first.id
        self.primaryAxis = .horizontal
        self.secondaryAxis = .vertical
    }

    public var isSplit: Bool {
        panes.count > 1
    }

    public var canSplitMore: Bool {
        panes.count < Self.maxPanes
    }

    public var activePaneIndex: Int {
        panes.firstIndex(where: { $0.id == activePaneId }) ?? 0
    }

    public var activePane: WorkspacePane {
        panes[activePaneIndex]
    }

    public var allSessionIds: Set<String> {
        Set(panes.compactMap(\.sessionId))
    }

    @discardableResult
    public mutating func split(
        axis: SplitAxis,
        suggestedSessionId: String?,
        defaultMode: TerminalRenderMode = .clean
    ) -> WorkspacePane? {
        guard canSplitMore else { return nil }
        if panes.count == 1 {
            primaryAxis = axis
            secondaryAxis = axis == .horizontal ? .vertical : .horizontal
        } else if panes.count == 2 {
            secondaryAxis = axis
        }
        let currentIdx = activePaneIndex
        let newPane = WorkspacePane(
            sessionId: suggestedSessionId ?? panes[currentIdx].sessionId,
            terminalMode: defaultMode
        )
        let insertIdx = min(currentIdx + 1, panes.count)
        panes.insert(newPane, at: insertIdx)
        activePaneId = newPane.id
        return newPane
    }

    @discardableResult
    public mutating func closeActivePane() -> Bool {
        guard panes.count > 1 else { return false }
        let idx = activePaneIndex
        panes.remove(at: idx)
        let nextIdx = max(0, min(idx - 1, panes.count - 1))
        activePaneId = panes[nextIdx].id
        return true
    }

    @discardableResult
    public mutating func closePane(id: UUID) -> Bool {
        guard panes.count > 1, let idx = panes.firstIndex(where: { $0.id == id }) else { return false }
        panes.remove(at: idx)
        if activePaneId == id {
            let nextIdx = max(0, min(idx - 1, panes.count - 1))
            activePaneId = panes[nextIdx].id
        }
        return true
    }

    public mutating func focusPane(id: UUID) {
        guard panes.contains(where: { $0.id == id }) else { return }
        activePaneId = id
    }

    public mutating func focusRelative(offset: Int) {
        guard panes.count > 1 else { return }
        let idx = activePaneIndex
        let next = ((idx + offset) % panes.count + panes.count) % panes.count
        activePaneId = panes[next].id
    }

    public mutating func setSession(_ sessionId: String?, for paneId: UUID? = nil) {
        let targetId = paneId ?? activePaneId
        guard let idx = panes.firstIndex(where: { $0.id == targetId }) else { return }
        panes[idx].sessionId = sessionId
    }

    public mutating func setTerminalMode(_ mode: TerminalRenderMode, for paneId: UUID? = nil) {
        let targetId = paneId ?? activePaneId
        guard let idx = panes.firstIndex(where: { $0.id == targetId }) else { return }
        panes[idx].terminalMode = mode
    }
}

// MARK: - Inline Diff Review Comments (T3 Code Superpower)

public enum DiffLineKind: String, Codable, Sendable, Equatable, Hashable {
    case fileHeader
    case hunkHeader
    case addition
    case deletion
    case context
}

public struct ParsedDiffLine: Identifiable, Sendable, Equatable {
    public let id: Int
    public let filePath: String
    public let oldLineNumber: Int?
    public let newLineNumber: Int?
    public let kind: DiffLineKind
    public let rawText: String

    public var anchorLineNumber: Int? {
        switch kind {
        case .addition, .context:
            newLineNumber ?? oldLineNumber
        case .deletion:
            oldLineNumber ?? newLineNumber
        case .fileHeader, .hunkHeader:
            nil
        }
    }

    public var isCommentable: Bool {
        switch kind {
        case .addition, .deletion, .context:
            !filePath.isEmpty && anchorLineNumber != nil
        case .fileHeader, .hunkHeader:
            false
        }
    }

    public init(
        id: Int,
        filePath: String,
        oldLineNumber: Int?,
        newLineNumber: Int?,
        kind: DiffLineKind,
        rawText: String
    ) {
        self.id = id
        self.filePath = filePath
        self.oldLineNumber = oldLineNumber
        self.newLineNumber = newLineNumber
        self.kind = kind
        self.rawText = rawText
    }
}

public struct DiffReviewComment: Identifiable, Codable, Sendable, Equatable, Hashable {
    public let id: UUID
    public let filePath: String
    public let lineNumber: Int
    public let lineKind: DiffLineKind
    public let linePreview: String
    public var body: String
    public let createdAt: Date

    public var locationLabel: String {
        "\(filePath):\(lineNumber)"
    }

    public init(
        id: UUID = UUID(),
        filePath: String,
        lineNumber: Int,
        lineKind: DiffLineKind,
        linePreview: String,
        body: String,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.filePath = filePath
        self.lineNumber = lineNumber
        self.lineKind = lineKind
        self.linePreview = linePreview
        self.body = body
        self.createdAt = createdAt
    }
}

public enum DiffPatchParser {
    /// Parses unified git diff patches into line-numbered `ParsedDiffLine` entries for inline commenting.
    public static func parse(_ patch: String, fallbackFilePath: String? = nil) -> [ParsedDiffLine] {
        guard !patch.isEmpty else { return [] }
        let rawLines = patch.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var result: [ParsedDiffLine] = []
        result.reserveCapacity(rawLines.count)

        var currentFile = fallbackFilePath ?? ""
        var oldLine = 0
        var newLine = 0

        for (index, line) in rawLines.enumerated() {
            if line.hasPrefix("diff --git ") {
                if let parsedPath = extractGitDiffPath(line) {
                    currentFile = parsedPath
                }
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: nil,
                    kind: .fileHeader,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("+++ ") {
                let candidate = String(line.dropFirst(4)).trimmingCharacters(in: .whitespaces)
                if candidate != "/dev/null" {
                    currentFile = candidate.hasPrefix("b/") ? String(candidate.dropFirst(2)) : candidate
                }
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: nil,
                    kind: .fileHeader,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("--- ") || line.hasPrefix("index ") || line.hasPrefix("new file ") || line.hasPrefix("deleted file ") {
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: nil,
                    kind: .fileHeader,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("@@ ") {
                if let starts = parseHunkHeader(line) {
                    oldLine = starts.oldStart
                    newLine = starts.newStart
                }
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: nil,
                    kind: .hunkHeader,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("+") {
                let assignedNew = newLine > 0 ? newLine : nil
                if newLine > 0 { newLine += 1 }
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: assignedNew,
                    kind: .addition,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("-") {
                let assignedOld = oldLine > 0 ? oldLine : nil
                if oldLine > 0 { oldLine += 1 }
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: assignedOld,
                    newLineNumber: nil,
                    kind: .deletion,
                    rawText: line
                ))
                continue
            }
            if line.hasPrefix("\\ No newline") {
                result.append(ParsedDiffLine(
                    id: index,
                    filePath: currentFile,
                    oldLineNumber: nil,
                    newLineNumber: nil,
                    kind: .fileHeader,
                    rawText: line
                ))
                continue
            }
            let assignedOld = oldLine > 0 ? oldLine : nil
            let assignedNew = newLine > 0 ? newLine : nil
            if oldLine > 0 { oldLine += 1 }
            if newLine > 0 { newLine += 1 }
            result.append(ParsedDiffLine(
                id: index,
                filePath: currentFile,
                oldLineNumber: assignedOld,
                newLineNumber: assignedNew,
                kind: .context,
                rawText: line
            ))
        }
        return result
    }

    private static func extractGitDiffPath(_ line: String) -> String? {
        let parts = line.split(separator: " ", omittingEmptySubsequences: true)
        guard parts.count >= 4 else { return nil }
        let bPart = String(parts[3])
        return bPart.hasPrefix("b/") ? String(bPart.dropFirst(2)) : bPart
    }

    private static func parseHunkHeader(_ line: String) -> (oldStart: Int, newStart: Int)? {
        // Format: @@ -12,6 +14,8 @@ optional context
        guard let minusRange = line.range(of: "-"),
              let plusRange = line.range(of: "+", range: minusRange.upperBound ..< line.endIndex)
        else { return nil }
        let oldToken = line[minusRange.upperBound ..< plusRange.lowerBound]
            .trimmingCharacters(in: .whitespaces)
            .split(separator: ",")
            .first
            .flatMap { Int($0) }
        let afterPlus = line[plusRange.upperBound...]
        let newToken = afterPlus
            .split(whereSeparator: { $0 == "," || $0 == " " })
            .first
            .flatMap { Int($0) }
        guard let oldStart = oldToken, let newStart = newToken else { return nil }
        return (oldStart, newStart)
    }
}

public enum DiffReviewPromptFormatter {
    /// Compiles inline diff comments into a crisp, line-pinned review prompt for the active coding agent.
    public static func format(comments: [DiffReviewComment]) -> String {
        let valid = comments.filter { !$0.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !valid.isEmpty else { return "" }

        let header = valid.count == 1
            ? "Please address this inline diff review comment:"
            : "Please address these \(valid.count) inline diff review comments:"

        let bullets = valid.map { comment -> String in
            let cleanBody = comment.body.trimmingCharacters(in: .whitespacesAndNewlines)
            let preview = comment.linePreview.trimmingCharacters(in: .whitespacesAndNewlines)
            if preview.isEmpty {
                return "- `\(comment.filePath):\(comment.lineNumber)`: \(cleanBody)"
            }
            let clipped = preview.count > 88 ? String(preview.prefix(88)) + "…" : preview
            return "- `\(comment.filePath):\(comment.lineNumber)` (`\(clipped)`): \(cleanBody)"
        }

        return ([header] + bullets).joined(separator: "\n")
    }
}

// MARK: - Wave C: Pinned Vibe Coordinator & Live Local Chat SSE DTOs

public enum CoordinatorBrain: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case auto
    case claude
    case codex

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .auto: "Auto"
        case .claude: "Claude"
        case .codex: "Codex"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .auto: "cpu"
        case .claude: "bubble.left.and.text.bubble.right"
        case .codex: "chevron.left.forwardslash.chevron.right"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = CoordinatorBrain(rawValue: raw) ?? .auto
    }
}

public enum CoordinatorSendMode: String, Codable, Sendable, CaseIterable, Hashable {
    case steer
    case queue
    case raw
}

public struct SnapshotCoordinatorInfo: Codable, Sendable, Hashable {
    public let sessionId: String
    public let brain: CoordinatorBrain
    public let activeHarness: HarnessId
    public let availableHarnesses: [String]

    public var badgeLabel: String {
        switch brain {
        case .auto:
            "Auto · \(activeHarness.displayName)"
        case .claude:
            "Claude"
        case .codex:
            "Codex"
        }
    }

    public init(
        sessionId: String = SessionRecord.coordinatorSessionId,
        brain: CoordinatorBrain = .auto,
        activeHarness: HarnessId = .claude,
        availableHarnesses: [String] = []
    ) {
        self.sessionId = sessionId
        self.brain = brain
        self.activeHarness = activeHarness
        self.availableHarnesses = availableHarnesses
    }

    enum CodingKeys: String, CodingKey {
        case sessionId
        case brain
        case activeHarness
        case availableHarnesses
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? SessionRecord.coordinatorSessionId
        self.brain = try c.decodeIfPresent(CoordinatorBrain.self, forKey: .brain) ?? .auto
        let rawHarness = try c.decodeIfPresent(String.self, forKey: .activeHarness)?.lowercased() ?? "shell"
        self.activeHarness = HarnessId(rawValue: rawHarness) ?? .shell
        self.availableHarnesses = try c.decodeIfPresent([String].self, forKey: .availableHarnesses) ?? []
    }
}

public struct CoordinatorContextSummary: Codable, Sendable, Hashable {
    public let projects: Int
    public let activeSessions: Int
    public let onlineNodes: Int
    public let sshHosts: Int
    public let discoveredChats: Int
    public let posture: SafetyPosture

    public init(
        projects: Int = 0,
        activeSessions: Int = 0,
        onlineNodes: Int = 0,
        sshHosts: Int = 0,
        discoveredChats: Int = 0,
        posture: SafetyPosture = .supervised
    ) {
        self.projects = projects
        self.activeSessions = activeSessions
        self.onlineNodes = onlineNodes
        self.sshHosts = sshHosts
        self.discoveredChats = discoveredChats
        self.posture = posture
    }

    enum CodingKeys: String, CodingKey {
        case projects
        case activeSessions
        case onlineNodes
        case sshHosts
        case discoveredChats
        case posture
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.projects = try c.decodeIfPresent(Int.self, forKey: .projects) ?? 0
        self.activeSessions = try c.decodeIfPresent(Int.self, forKey: .activeSessions) ?? 0
        self.onlineNodes = try c.decodeIfPresent(Int.self, forKey: .onlineNodes) ?? 0
        self.sshHosts = try c.decodeIfPresent(Int.self, forKey: .sshHosts) ?? 0
        self.discoveredChats = try c.decodeIfPresent(Int.self, forKey: .discoveredChats) ?? 0
        self.posture = try c.decodeIfPresent(SafetyPosture.self, forKey: .posture) ?? .supervised
    }
}

public struct CoordinatorStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord
    public let brain: CoordinatorBrain
    public let activeHarness: HarnessId
    public let availableHarnesses: [String]
    public let contextSummary: CoordinatorContextSummary

    public var badgeLabel: String {
        switch brain {
        case .auto:
            "Auto · \(activeHarness.displayName)"
        case .claude:
            "Claude"
        case .codex:
            "Codex"
        }
    }

    public init(
        ok: Bool = true,
        session: SessionRecord,
        brain: CoordinatorBrain,
        activeHarness: HarnessId,
        availableHarnesses: [String],
        contextSummary: CoordinatorContextSummary
    ) {
        self.ok = ok
        self.session = session
        self.brain = brain
        self.activeHarness = activeHarness
        self.availableHarnesses = availableHarnesses
        self.contextSummary = contextSummary
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case session
        case brain
        case activeHarness
        case availableHarnesses
        case contextSummary
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.session = try c.decode(SessionRecord.self, forKey: .session)
        self.brain = try c.decodeIfPresent(CoordinatorBrain.self, forKey: .brain) ?? .auto
        let rawHarness = try c.decodeIfPresent(String.self, forKey: .activeHarness)?.lowercased() ?? "shell"
        self.activeHarness = HarnessId(rawValue: rawHarness) ?? .shell
        self.availableHarnesses = try c.decodeIfPresent([String].self, forKey: .availableHarnesses) ?? []
        self.contextSummary = try c.decodeIfPresent(CoordinatorContextSummary.self, forKey: .contextSummary) ?? CoordinatorContextSummary()
    }
}

public struct CoordinatorSendResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sent: Bool
    public let session: SessionRecord
    public let routedToSessionId: String?
    public let dispatchedTask: BridgeTaskRecord?
    public let queuedPrompt: QueuedPromptRecord?
    public let queued: Bool?

    public init(
        ok: Bool = true,
        sent: Bool,
        session: SessionRecord,
        routedToSessionId: String? = nil,
        dispatchedTask: BridgeTaskRecord? = nil,
        queuedPrompt: QueuedPromptRecord? = nil,
        queued: Bool? = nil
    ) {
        self.ok = ok
        self.sent = sent
        self.session = session
        self.routedToSessionId = routedToSessionId
        self.dispatchedTask = dispatchedTask
        self.queuedPrompt = queuedPrompt
        self.queued = queued
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case sent
        case session
        case routedToSessionId
        case dispatchedTask
        case queuedPrompt
        case queued
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sent = try c.decode(Bool.self, forKey: .sent)
        self.session = try c.decode(SessionRecord.self, forKey: .session)
        self.routedToSessionId = try c.decodeIfPresent(String.self, forKey: .routedToSessionId)
        self.dispatchedTask = try c.decodeIfPresent(BridgeTaskRecord.self, forKey: .dispatchedTask)
        self.queuedPrompt = try c.decodeIfPresent(QueuedPromptRecord.self, forKey: .queuedPrompt)
        self.queued = try c.decodeIfPresent(Bool.self, forKey: .queued)
    }
}

public struct HandoffDiscoveredChatResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord
    public let summary: DiscoveredChatSummary

    public init(ok: Bool = true, session: SessionRecord, summary: DiscoveredChatSummary) {
        self.ok = ok
        self.session = session
        self.summary = summary
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case session
        case summary
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.session = try c.decode(SessionRecord.self, forKey: .session)
        self.summary = try c.decode(DiscoveredChatSummary.self, forKey: .summary)
    }
}

public struct ChatsUpdateEvent: Codable, Sendable, Hashable {
    public let scannedAt: Double
    public let changed: Bool

    public init(scannedAt: Double, changed: Bool = true) {
        self.scannedAt = scannedAt
        self.changed = changed
    }

    enum CodingKeys: String, CodingKey {
        case scannedAt
        case changed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.scannedAt = try c.decodeIfPresent(Double.self, forKey: .scannedAt) ?? 0
        self.changed = try c.decodeIfPresent(Bool.self, forKey: .changed) ?? true
    }
}

public struct CoordinatorUpdateEvent: Codable, Sendable, Hashable {
    public let ts: Double
    public let sessionId: String
    public let brain: CoordinatorBrain
    public let activeHarness: HarnessId

    public init(
        ts: Double,
        sessionId: String = SessionRecord.coordinatorSessionId,
        brain: CoordinatorBrain = .auto,
        activeHarness: HarnessId = .claude
    ) {
        self.ts = ts
        self.sessionId = sessionId
        self.brain = brain
        self.activeHarness = activeHarness
    }

    enum CodingKeys: String, CodingKey {
        case ts
        case sessionId
        case brain
        case activeHarness
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ts = try c.decodeIfPresent(Double.self, forKey: .ts) ?? 0
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? SessionRecord.coordinatorSessionId
        self.brain = try c.decodeIfPresent(CoordinatorBrain.self, forKey: .brain) ?? .auto
        let rawHarness = try c.decodeIfPresent(String.self, forKey: .activeHarness)?.lowercased() ?? "shell"
        self.activeHarness = HarnessId(rawValue: rawHarness) ?? .shell
    }
}

// MARK: - Wave D: Multi-Mac Peer Pairing, Live Node Latency Ping, Bootstrap Script & In-Chat Search

public struct NodePingResult: Codable, Sendable, Hashable, Identifiable {
    public let nodeId: String
    public let reachable: Bool
    public let latencyMs: Double
    public let detectedClis: [String]
    public let error: String?
    public let checkedAt: Double

    public var id: String { nodeId }

    public var formattedLatency: String {
        "\(max(0, Int(latencyMs.rounded()))) ms"
    }

    public init(
        nodeId: String,
        reachable: Bool,
        latencyMs: Double,
        detectedClis: [String] = [],
        error: String? = nil,
        checkedAt: Double = 0
    ) {
        self.nodeId = nodeId
        self.reachable = reachable
        self.latencyMs = latencyMs
        self.detectedClis = detectedClis
        self.error = error
        self.checkedAt = checkedAt
    }

    enum CodingKeys: String, CodingKey {
        case nodeId
        case reachable
        case latencyMs
        case detectedClis
        case error
        case checkedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.nodeId = try c.decode(String.self, forKey: .nodeId)
        self.reachable = try c.decode(Bool.self, forKey: .reachable)
        self.latencyMs = try c.decodeIfPresent(Double.self, forKey: .latencyMs) ?? 0
        self.detectedClis = try c.decodeIfPresent([String].self, forKey: .detectedClis) ?? []
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
        self.checkedAt = try c.decodeIfPresent(Double.self, forKey: .checkedAt) ?? 0
    }
}

public struct NodePingResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let results: [NodePingResult]

    public init(ok: Bool = true, results: [NodePingResult]) {
        self.ok = ok
        self.results = results
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case results
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.results = try c.decodeIfPresent([NodePingResult].self, forKey: .results) ?? []
    }
}

public struct PairPeerResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let node: NodeRecord
    public let paired: Bool

    public init(ok: Bool = true, node: NodeRecord, paired: Bool = true) {
        self.ok = ok
        self.node = node
        self.paired = paired
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case node
        case paired
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.node = try c.decode(NodeRecord.self, forKey: .node)
        self.paired = try c.decodeIfPresent(Bool.self, forKey: .paired) ?? true
    }
}

public struct NodeBootstrapScriptResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let host: String
    public let kind: NodeDisplayKind
    public let installCommand: String
    public let serviceFileName: String
    public let serviceContent: String
    public let notes: [String]

    public init(
        ok: Bool = true,
        host: String,
        kind: NodeDisplayKind,
        installCommand: String,
        serviceFileName: String,
        serviceContent: String,
        notes: [String] = []
    ) {
        self.ok = ok
        self.host = host
        self.kind = kind
        self.installCommand = installCommand
        self.serviceFileName = serviceFileName
        self.serviceContent = serviceContent
        self.notes = notes
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case host
        case kind
        case installCommand
        case serviceFileName
        case serviceContent
        case notes
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.host = try c.decode(String.self, forKey: .host)
        self.kind = try c.decode(NodeDisplayKind.self, forKey: .kind)
        self.installCommand = try c.decode(String.self, forKey: .installCommand)
        self.serviceFileName = try c.decode(String.self, forKey: .serviceFileName)
        self.serviceContent = try c.decode(String.self, forKey: .serviceContent)
        self.notes = try c.decodeIfPresent([String].self, forKey: .notes) ?? []
    }
}

public struct InChatSearchMatch: Equatable, Sendable, Hashable {
    public let targetId: String
    public let index: Int
    public let occurrenceCount: Int

    public init(targetId: String, index: Int, occurrenceCount: Int) {
        self.targetId = targetId
        self.index = index
        self.occurrenceCount = occurrenceCount
    }
}

public enum InChatSearchMatcher {
    /// Case- and diacritic-insensitive non-overlapping substring occurrence count.
    public static func occurrenceCount(of query: String, in text: String) -> Int {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty, !text.isEmpty else { return 0 }
        var count = 0
        var searchRange = text.startIndex ..< text.endIndex
        while let range = text.range(
            of: needle,
            options: [.caseInsensitive, .diacriticInsensitive],
            range: searchRange
        ) {
            count += 1
            if range.upperBound >= text.endIndex {
                break
            }
            searchRange = range.upperBound ..< text.endIndex
        }
        return count
    }

    /// Returns ordered match entries for a list of `(id, text)` targets (chat messages, clean blocks, or raw lines).
    public static func matchItems(_ items: [(id: String, text: String)], query: String) -> [InChatSearchMatch] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return [] }
        var matches: [InChatSearchMatch] = []
        for (idx, item) in items.enumerated() {
            let hits = occurrenceCount(of: needle, in: item.text)
            if hits > 0 {
                matches.append(InChatSearchMatch(targetId: item.id, index: idx, occurrenceCount: hits))
            }
        }
        return matches
    }

    /// Cyclically steps the active match index by `delta` (`+1` next, `-1` previous).
    public static func steppedIndex(current: Int, delta: Int, total: Int) -> Int {
        guard total > 0 else { return 0 }
        return ((current + delta) % total + total) % total
    }

    /// Formats a live match counter badge (`"2 / 9"` or `"0 / 0"`).
    public static func counterLabel(activeIndex: Int, total: Int) -> String {
        guard total > 0 else { return "0 / 0" }
        let clamped = min(max(activeIndex, 0), total - 1)
        return "\(clamped + 1) / \(total)"
    }
}

// MARK: - Wave E: Nubstack Vault, Live Web Preview & Tailscale Proxy, VNC Screen Bridge, Antigravity Control

public struct VaultStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let daemonListening: Bool
    public let dbPresent: Bool
    public let itemCount: Int
    public let threadCount: Int
    public let secretCount: Int
    public let peopleCount: Int

    public init(
        ok: Bool = true,
        available: Bool,
        daemonListening: Bool = false,
        dbPresent: Bool = false,
        itemCount: Int = 0,
        threadCount: Int = 0,
        secretCount: Int = 0,
        peopleCount: Int = 0
    ) {
        self.ok = ok
        self.available = available
        self.daemonListening = daemonListening
        self.dbPresent = dbPresent
        self.itemCount = itemCount
        self.threadCount = threadCount
        self.secretCount = secretCount
        self.peopleCount = peopleCount
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case available
        case daemonListening
        case dbPresent
        case itemCount
        case threadCount
        case secretCount
        case peopleCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.daemonListening = try c.decodeIfPresent(Bool.self, forKey: .daemonListening) ?? false
        self.dbPresent = try c.decodeIfPresent(Bool.self, forKey: .dbPresent) ?? false
        self.itemCount = try c.decodeIfPresent(Int.self, forKey: .itemCount) ?? 0
        self.threadCount = try c.decodeIfPresent(Int.self, forKey: .threadCount) ?? 0
        self.secretCount = try c.decodeIfPresent(Int.self, forKey: .secretCount) ?? 0
        self.peopleCount = try c.decodeIfPresent(Int.self, forKey: .peopleCount) ?? 0
    }
}

public enum VaultSearchKind: String, CaseIterable, Identifiable, Codable, Sendable {
    case all
    case notes
    case chats

    public var id: String { rawValue }
}

public struct VaultItemRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let snippet: String
    public let kind: String
    public let kindLabel: String?
    public let space: String
    public let sourceId: String
    public let logicalPath: String
    public let threadId: String?
    public let createdAt: Double?

    public var displayTitle: String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        let pathTrimmed = logicalPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if !pathTrimmed.isEmpty { return URL(fileURLWithPath: pathTrimmed).lastPathComponent }
        return id
    }

    public var displayKindLabel: String {
        if let label = kindLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
            return label
        }
        let lower = kind.lowercased()
        if lower.contains("note") { return "Note" }
        if lower.contains("codingsession") || lower.contains("chat") { return "Chat" }
        if lower.contains("file") || lower.contains("doc") { return "File" }
        return kind.isEmpty ? "Memory" : kind
    }

    public var contextPromptLine: String {
        let cleanSnippet = snippet
            .replacingOccurrences(of: "\r\n", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let meta = [space, kind]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: "/")
        let header = meta.isEmpty
            ? "[Nubstack Vault · \(displayTitle)]"
            : "[Nubstack Vault · \(displayTitle) (\(meta))]"
        return cleanSnippet.isEmpty ? header : "\(header) \(cleanSnippet)"
    }

    public init(
        id: String,
        title: String,
        snippet: String,
        kind: String,
        space: String,
        sourceId: String,
        logicalPath: String,
        kindLabel: String? = nil,
        threadId: String? = nil,
        createdAt: Double? = nil
    ) {
        self.id = id
        self.title = title
        self.snippet = snippet
        self.kind = kind
        self.kindLabel = kindLabel
        self.space = space
        self.sourceId = sourceId
        self.logicalPath = logicalPath
        self.threadId = threadId
        self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case snippet
        case kind
        case kindLabel
        case space
        case sourceId
        case logicalPath
        case threadId
        case createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.snippet = try c.decodeIfPresent(String.self, forKey: .snippet) ?? ""
        self.kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? ""
        self.kindLabel = try c.decodeIfPresent(String.self, forKey: .kindLabel)
        self.space = try c.decodeIfPresent(String.self, forKey: .space) ?? ""
        self.sourceId = try c.decodeIfPresent(String.self, forKey: .sourceId) ?? ""
        self.logicalPath = try c.decodeIfPresent(String.self, forKey: .logicalPath) ?? ""
        self.threadId = try c.decodeIfPresent(String.self, forKey: .threadId)
        self.createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt)
    }
}

public struct VaultItemDetailRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let body: String
    public let snippet: String
    public let kind: String
    public let kindLabel: String?
    public let space: String
    public let sourceId: String
    public let logicalPath: String
    public let threadId: String?
    public let createdAt: Double?

    public var displayTitle: String {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return trimmed }
        let pathTrimmed = logicalPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if !pathTrimmed.isEmpty { return URL(fileURLWithPath: pathTrimmed).lastPathComponent }
        return id
    }

    public var displayKindLabel: String {
        if let label = kindLabel?.trimmingCharacters(in: .whitespacesAndNewlines), !label.isEmpty {
            return label
        }
        return asVaultItemRecord.displayKindLabel
    }

    public var asVaultItemRecord: VaultItemRecord {
        VaultItemRecord(
            id: id,
            title: title,
            snippet: snippet.isEmpty ? String(body.prefix(240)) : snippet,
            kind: kind,
            space: space,
            sourceId: sourceId,
            logicalPath: logicalPath,
            kindLabel: kindLabel,
            threadId: threadId,
            createdAt: createdAt
        )
    }

    public init(
        id: String,
        title: String,
        body: String,
        snippet: String = "",
        kind: String = "",
        kindLabel: String? = nil,
        space: String = "",
        sourceId: String = "",
        logicalPath: String = "",
        threadId: String? = nil,
        createdAt: Double? = nil
    ) {
        self.id = id
        self.title = title
        self.body = body
        self.snippet = snippet
        self.kind = kind
        self.kindLabel = kindLabel
        self.space = space
        self.sourceId = sourceId
        self.logicalPath = logicalPath
        self.threadId = threadId
        self.createdAt = createdAt
    }

    enum CodingKeys: String, CodingKey {
        case id, title, body, snippet, kind, kindLabel, space, sourceId, logicalPath, threadId, createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.body = try c.decodeIfPresent(String.self, forKey: .body) ?? ""
        self.snippet = try c.decodeIfPresent(String.self, forKey: .snippet) ?? ""
        self.kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? ""
        self.kindLabel = try c.decodeIfPresent(String.self, forKey: .kindLabel)
        self.space = try c.decodeIfPresent(String.self, forKey: .space) ?? ""
        self.sourceId = try c.decodeIfPresent(String.self, forKey: .sourceId) ?? ""
        self.logicalPath = try c.decodeIfPresent(String.self, forKey: .logicalPath) ?? ""
        self.threadId = try c.decodeIfPresent(String.self, forKey: .threadId)
        self.createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt)
    }
}

public struct VaultItemDetailResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let item: VaultItemDetailRecord

    public init(ok: Bool = true, item: VaultItemDetailRecord) {
        self.ok = ok
        self.item = item
    }
}

public struct VaultSecretRecord: Codable, Sendable, Hashable, Identifiable {
    public let credId: String
    public let label: String
    public let pointerTag: String

    public var id: String { credId }

    public var displayLabel: String {
        let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? credId : trimmed
    }

    public init(credId: String, label: String, pointerTag: String) {
        self.credId = credId
        self.label = label
        self.pointerTag = pointerTag
    }
}

public struct VaultSearchResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let items: [VaultItemRecord]
    public let secrets: [VaultSecretRecord]

    public init(
        ok: Bool = true,
        available: Bool,
        items: [VaultItemRecord] = [],
        secrets: [VaultSecretRecord] = []
    ) {
        self.ok = ok
        self.available = available
        self.items = items
        self.secrets = secrets
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case available
        case items
        case secrets
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.items = try c.decodeIfPresent([VaultItemRecord].self, forKey: .items) ?? []
        self.secrets = try c.decodeIfPresent([VaultSecretRecord].self, forKey: .secrets) ?? []
    }
}

public enum PendingVaultAttachment: Identifiable, Sendable, Equatable, Hashable {
    case item(VaultItemRecord)
    case secret(VaultSecretRecord)

    public var id: String {
        switch self {
        case .item(let item): "item:\(item.id)"
        case .secret(let secret): "secret:\(secret.credId)"
        }
    }

    public var isSecret: Bool {
        if case .secret = self { return true }
        return false
    }

    public var chipTitle: String {
        switch self {
        case .item(let item): "Vault · \(item.displayTitle)"
        case .secret(let secret): "Secret · \(secret.displayLabel)"
        }
    }

    public var promptLine: String {
        switch self {
        case .item(let item): item.contextPromptLine
        case .secret(let secret): secret.pointerTag
        }
    }
}

public struct NodeScreenResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let nodeId: String
    public let vncUrl: String?

    public init(ok: Bool = true, nodeId: String, vncUrl: String?) {
        self.ok = ok
        self.nodeId = nodeId
        self.vncUrl = vncUrl
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case nodeId
        case vncUrl
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.nodeId = try c.decode(String.self, forKey: .nodeId)
        self.vncUrl = try c.decodeIfPresent(String.self, forKey: .vncUrl)
    }
}

public struct PreviewUrlEntry: Codable, Sendable, Hashable, Identifiable {
    public let url: String
    public let label: String
    public let isLoopback: Bool
    public let proxyPath: String?

    public var id: String { url }

    public init(
        url: String,
        label: String,
        isLoopback: Bool,
        proxyPath: String? = nil
    ) {
        self.url = url
        self.label = label
        self.isLoopback = isLoopback
        self.proxyPath = proxyPath
    }

    enum CodingKeys: String, CodingKey {
        case url
        case label
        case isLoopback
        case proxyPath
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.url = try c.decode(String.self, forKey: .url)
        self.label = try c.decodeIfPresent(String.self, forKey: .label) ?? self.url
        self.isLoopback = try c.decodeIfPresent(Bool.self, forKey: .isLoopback) ?? false
        self.proxyPath = try c.decodeIfPresent(String.self, forKey: .proxyPath)
    }
}

public struct PreviewUrlsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let urls: [PreviewUrlEntry]

    public init(ok: Bool = true, sessionId: String, urls: [PreviewUrlEntry] = []) {
        self.ok = ok
        self.sessionId = sessionId
        self.urls = urls
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case sessionId
        case urls
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.urls = try c.decodeIfPresent([PreviewUrlEntry].self, forKey: .urls) ?? []
    }
}

public struct PreviewSessionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let token: String
    public let expiresAt: Double

    public init(ok: Bool = true, token: String, expiresAt: Double) {
        self.ok = ok
        self.token = token
        self.expiresAt = expiresAt
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case token
        case expiresAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.token = try c.decode(String.self, forKey: .token)
        self.expiresAt = try c.decode(Double.self, forKey: .expiresAt)
    }
}

public enum AntigravityModelTier: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case flash
    case pro
    case flashLite = "flash_lite"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .flash: "Flash"
        case .pro: "Pro"
        case .flashLite: "Flash Lite"
        }
    }
}

public struct AntigravityConversationRef: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let title: String
    public let runState: String

    public init(id: String, title: String, runState: String) {
        self.id = id
        self.title = title
        self.runState = runState
    }

    enum CodingKeys: String, CodingKey {
        case id
        case title
        case runState
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.runState = try c.decodeIfPresent(String.self, forKey: .runState) ?? ""
    }
}

public struct AntigravityCreateResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let conversation: AntigravityConversationRef

    public init(ok: Bool = true, conversation: AntigravityConversationRef) {
        self.ok = ok
        self.conversation = conversation
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case conversation
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.conversation = try c.decode(AntigravityConversationRef.self, forKey: .conversation)
    }
}

public typealias AntigravityUpdateResponse = AntigravityCreateResponse

// MARK: - Strict Web Preview & Remote Screen URL Validation + Tailscale Proxy Resolution

public enum WebPreviewURLValidator {
    private static let blockedInternalPorts: Set<Int> = [4180, 4290, 4291, 4292, 4390]

    /// Strict `http://` or `https://` allowlist for embedded `WKWebView` navigation.
    /// Rejects `javascript:`, `file:`, `data:`, `vnc:`, `ftp:`, `about:`, relative URLs, and hostless URLs.
    public static func validatedHTTPURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = components.host,
              !host.isEmpty,
              let url = components.url
        else {
            return nil
        }
        return url
    }

    /// Normalizes user-typed URL bar input (`localhost:5173` -> `http://localhost:5173`) while strictly
    /// blocking any non-`http`/`https` scheme (`javascript:`, `file:`, `data:`, `vnc:`, etc.).
    public static func normalizedInputHTTPURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.contains("://") {
            return validatedHTTPURL(trimmed)
        }
        // Reject explicit schemes without `//` such as `javascript:alert(1)`, `data:text/html,...`, `mailto:...`
        if let colonIdx = trimmed.firstIndex(of: ":") {
            let prefix = String(trimmed[..<colonIdx]).lowercased()
            let remainder = trimmed[trimmed.index(after: colonIdx)...]
            let isHostPortPrefix = (prefix == "localhost" || prefix == "127.0.0.1")
                && remainder.first?.isNumber == true
            if !isHostPortPrefix {
                return nil
            }
            return validatedHTTPURL("http://\(trimmed)")
        }
        if trimmed.lowercased().hasPrefix("localhost") || trimmed.hasPrefix("127.0.0.1") {
            return validatedHTTPURL("http://\(trimmed)")
        }
        return nil
    }

    /// Validates a Mesh Node remote screen URL (`vnc://`, `http://`, or `https://`).
    public static func validatedScreenURL(_ raw: String) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "vnc" || scheme == "http" || scheme == "https",
              let host = components.host,
              !host.isEmpty,
              let url = components.url
        else {
            return nil
        }
        return url
    }

    /// True when the screen URL is an `http://` or `https://` noVNC URL that renders inside `WebPreviewPaneView`.
    public static func isEmbeddedNoVNCURL(_ raw: String) -> Bool {
        validatedHTTPURL(raw) != nil
    }

    /// Resolves a detected `PreviewUrlEntry` to the concrete URL to load in `WKWebView`.
    /// When the client is connected remotely (Tailscale / LAN) and the entry exposes a loopback `proxyPath`,
    /// routes through `<daemonBaseURL><proxyPath>?pt=<previewToken>`.
    public static func resolvePreviewURL(
        entry: PreviewUrlEntry,
        daemonBaseURL: String,
        previewToken: String?
    ) -> URL? {
        let isRemoteClient = !DaemonConnectionConfig.isLoopbackURL(daemonBaseURL)
        if isRemoteClient,
           entry.isLoopback,
           let proxyPath = entry.proxyPath?.trimmingCharacters(in: .whitespacesAndNewlines),
           proxyPath.hasPrefix("/preview/"),
           !proxyPath.contains("?"),
           !proxyPath.contains("#")
        {
            return buildProxiedURL(daemonBaseURL: daemonBaseURL, proxyPath: proxyPath, previewToken: previewToken)
        }
        return validatedHTTPURL(entry.url)
    }

    /// Resolves a manually entered URL for `WKWebView`, transparently proxying loopback dev-server URLs
    /// (`localhost:PORT` / `127.0.0.1:PORT`) over Tailscale / LAN when connected to a remote Mac daemon.
    public static func resolveManualPreviewURL(
        _ raw: String,
        daemonBaseURL: String,
        previewToken: String?
    ) -> URL? {
        guard let url = normalizedInputHTTPURL(raw) else { return nil }
        let isRemoteClient = !DaemonConnectionConfig.isLoopbackURL(daemonBaseURL)
        guard isRemoteClient,
              let host = url.host?.lowercased(),
              (host == "localhost" || host == "127.0.0.1"),
              let port = url.port,
              (1024 ... 65535).contains(port),
              !blockedInternalPorts.contains(port),
              let token = previewToken?.trimmingCharacters(in: .whitespacesAndNewlines),
              !token.isEmpty
        else {
            return url
        }
        let daemonPort = URL(string: DaemonConnectionConfig.normalizeBaseURL(daemonBaseURL))?.port
        if daemonPort == port {
            return url
        }
        let rawPath = url.path.isEmpty ? "/" : url.path
        let normalizedPath = rawPath.hasPrefix("/") ? rawPath : "/\(rawPath)"
        let proxyPath = "/preview/\(port)\(normalizedPath)"
        return buildProxiedURL(
            daemonBaseURL: daemonBaseURL,
            proxyPath: proxyPath,
            previewToken: token,
            extraQuery: url.query
        )
    }

    private static func buildProxiedURL(
        daemonBaseURL: String,
        proxyPath: String,
        previewToken: String?,
        extraQuery: String? = nil
    ) -> URL? {
        let base = DaemonConnectionConfig.normalizeBaseURL(daemonBaseURL)
        guard var components = URLComponents(string: base + proxyPath) else {
            return nil
        }
        var items: [URLQueryItem] = []
        if let extraQuery, !extraQuery.isEmpty,
           let parsedExtra = URLComponents(string: "http://example.invalid/?\(extraQuery)")?.queryItems
        {
            items.append(contentsOf: parsedExtra.filter { $0.name != "pt" })
        }
        if let token = previewToken?.trimmingCharacters(in: .whitespacesAndNewlines), !token.isEmpty {
            items.append(URLQueryItem(name: "pt", value: token))
        }
        if !items.isEmpty {
            components.queryItems = items
        }
        guard let finalURL = components.url else { return nil }
        return validatedHTTPURL(finalURL.absoluteString)
    }
}

public enum VaultTriggerDetector {
    /// Detects a trailing `@vault` or `@nubstack` trigger in a composer draft and returns the live query text.
    /// Returns `nil` when no active vault trigger is present at the end of the draft.
    public static func extractTriggerQuery(from draft: String) -> String? {
        guard let range = trailingTriggerRange(in: draft) else { return nil }
        let matched = String(draft[range])
        let lower = matched.lowercased()
        let rawQuery: String
        if lower.hasPrefix("@nubstack") {
            rawQuery = String(matched.dropFirst("@nubstack".count))
        } else if lower.hasPrefix("@vault") {
            rawQuery = String(matched.dropFirst("@vault".count))
        } else {
            return nil
        }
        return rawQuery.trimmingCharacters(in: .whitespaces)
    }

    /// Removes the trailing `@vault ...` / `@nubstack ...` trigger token after an item or secret is picked.
    public static func strippingTrailingTrigger(from draft: String) -> String {
        guard let range = trailingTriggerRange(in: draft) else { return draft }
        var updated = draft
        updated.removeSubrange(range)
        return updated.trimmingCharacters(in: .whitespaces)
    }

    private static func trailingTriggerRange(in draft: String) -> Range<String.Index>? {
        let lower = draft.lowercased()
        let prefixes = ["@vault", "@nubstack"]
        var bestStart: String.Index?

        for prefix in prefixes {
            var searchEnd = lower.endIndex
            while let found = lower.range(of: prefix, options: .backwards, range: lower.startIndex ..< searchEnd) {
                let validBoundary: Bool = {
                    if found.lowerBound == lower.startIndex { return true }
                    let prev = lower[lower.index(before: found.lowerBound)]
                    return prev.isWhitespace
                }()
                let tail = lower[found.upperBound...]
                let validFollowing = tail.isEmpty || tail.first?.isWhitespace == true
                if validBoundary && validFollowing && !tail.contains("\n") && tail.count <= 48 {
                    if bestStart == nil || found.lowerBound > bestStart! {
                        bestStart = found.lowerBound
                    }
                    break
                }
                searchEnd = found.lowerBound
            }
        }

        guard let start = bestStart else { return nil }
        return start ..< draft.endIndex
    }
}

// MARK: - Wave G: Same-ID Antigravity Continuation DTOs & Draft Idempotency

public struct AntigravityContinuationEligibility: Codable, Sendable, Hashable {
    public let eligible: Bool
    public let provider: String
    public let conversationId: String
    public let rootConversationId: String?
    public let parentConversationId: String?
    public let isInteractive: Bool?
    public let workspaceUris: [String]
    public let accountHost: String
    public let projectId: String?
    public let runState: String?
    public let turnActive: Bool
    public let bridgeMode: String
    public let deliveryMechanism: String
    public let attributionMode: String
    public let reason: String?

    public var shortConversationId: String {
        String(conversationId.prefix(8))
    }

    public var workspaceDisplayLabel: String {
        guard let first = workspaceUris.first?.trimmingCharacters(in: .whitespacesAndNewlines), !first.isEmpty else {
            return "Outside of project"
        }
        if let url = URL(string: first), url.isFileURL {
            let name = url.lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty { return name }
        }
        if first.hasPrefix("/") {
            let name = URL(fileURLWithPath: first).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty { return name }
        }
        return first
    }

    public var normalizedRunStateLabel: String {
        if turnActive {
            return "Turn in progress"
        }
        if let raw = runState?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
            let upper = raw.uppercased()
            if upper.contains("RUNNING") || upper.contains("WORKING") {
                return "Turn in progress"
            }
            if upper.contains("IDLE") || upper.contains("DONE") || upper.contains("COMPLETED") {
                return "Idle"
            }
            return raw
        }
        return eligible ? "Idle" : "Unavailable"
    }

    public init(
        eligible: Bool,
        provider: String = "antigravity",
        conversationId: String,
        rootConversationId: String? = nil,
        parentConversationId: String? = nil,
        isInteractive: Bool? = nil,
        workspaceUris: [String] = [],
        accountHost: String = "",
        projectId: String? = nil,
        runState: String? = nil,
        turnActive: Bool = false,
        bridgeMode: String = "unavailable",
        deliveryMechanism: String = "agentapi_send_message",
        attributionMode: String = "system_message_bridge",
        reason: String? = nil
    ) {
        self.eligible = eligible
        self.provider = provider
        self.conversationId = conversationId
        self.rootConversationId = rootConversationId
        self.parentConversationId = parentConversationId
        self.isInteractive = isInteractive
        self.workspaceUris = workspaceUris
        self.accountHost = accountHost
        self.projectId = projectId
        self.runState = runState
        self.turnActive = turnActive
        self.bridgeMode = bridgeMode
        self.deliveryMechanism = deliveryMechanism
        self.attributionMode = attributionMode
        self.reason = reason
    }

    enum CodingKeys: String, CodingKey {
        case eligible
        case provider
        case conversationId
        case rootConversationId
        case parentConversationId
        case isInteractive
        case workspaceUris
        case accountHost
        case projectId
        case runState
        case turnActive
        case bridgeMode
        case deliveryMechanism
        case attributionMode
        case reason
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.eligible = try c.decodeIfPresent(Bool.self, forKey: .eligible) ?? false
        self.provider = try c.decodeIfPresent(String.self, forKey: .provider) ?? "antigravity"
        self.conversationId = try c.decodeIfPresent(String.self, forKey: .conversationId) ?? ""
        self.rootConversationId = try c.decodeIfPresent(String.self, forKey: .rootConversationId)
        self.parentConversationId = try c.decodeIfPresent(String.self, forKey: .parentConversationId)
        self.isInteractive = try c.decodeIfPresent(Bool.self, forKey: .isInteractive)
        self.workspaceUris = try c.decodeIfPresent([String].self, forKey: .workspaceUris) ?? []
        self.accountHost = try c.decodeIfPresent(String.self, forKey: .accountHost) ?? ""
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId)
        self.runState = try c.decodeIfPresent(String.self, forKey: .runState)
        self.turnActive = try c.decodeIfPresent(Bool.self, forKey: .turnActive) ?? false
        self.bridgeMode = try c.decodeIfPresent(String.self, forKey: .bridgeMode) ?? "unavailable"
        self.deliveryMechanism = try c.decodeIfPresent(String.self, forKey: .deliveryMechanism) ?? "agentapi_send_message"
        self.attributionMode = try c.decodeIfPresent(String.self, forKey: .attributionMode) ?? "system_message_bridge"
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
    }
}

public struct AntigravityContinueResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let conversationId: String
    public let rootConversationId: String
    public let deliveryMechanism: String
    public let attributionMode: String
    public let idempotencyKey: String
    public let deduplicated: Bool
    public let queuedWhileActive: Bool
    public let sentAt: Double

    public init(
        ok: Bool = true,
        conversationId: String,
        rootConversationId: String? = nil,
        deliveryMechanism: String = "agentapi_send_message",
        attributionMode: String = "system_message_bridge",
        idempotencyKey: String,
        deduplicated: Bool = false,
        queuedWhileActive: Bool = false,
        sentAt: Double = 0
    ) {
        self.ok = ok
        self.conversationId = conversationId
        self.rootConversationId = rootConversationId ?? conversationId
        self.deliveryMechanism = deliveryMechanism
        self.attributionMode = attributionMode
        self.idempotencyKey = idempotencyKey
        self.deduplicated = deduplicated
        self.queuedWhileActive = queuedWhileActive
        self.sentAt = sentAt
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case conversationId
        case rootConversationId
        case deliveryMechanism
        case attributionMode
        case idempotencyKey
        case deduplicated
        case queuedWhileActive
        case sentAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        let cid = try c.decode(String.self, forKey: .conversationId)
        self.conversationId = cid
        self.rootConversationId = try c.decodeIfPresent(String.self, forKey: .rootConversationId) ?? cid
        self.deliveryMechanism = try c.decodeIfPresent(String.self, forKey: .deliveryMechanism) ?? "agentapi_send_message"
        self.attributionMode = try c.decodeIfPresent(String.self, forKey: .attributionMode) ?? "system_message_bridge"
        self.idempotencyKey = try c.decode(String.self, forKey: .idempotencyKey)
        self.deduplicated = try c.decodeIfPresent(Bool.self, forKey: .deduplicated) ?? false
        self.queuedWhileActive = try c.decodeIfPresent(Bool.self, forKey: .queuedWhileActive) ?? false
        self.sentAt = try c.decodeIfPresent(Double.self, forKey: .sentAt) ?? 0
    }
}

/// Manages one stable per-draft idempotency key for same-ID Antigravity continuation.
/// Generated once when the draft becomes non-empty, reused across retries/double-taps,
/// and cleared ONLY after confirmed delivery (or when the user clears the draft while idle).
public struct AntigravityDraftState: Equatable, Sendable {
    public var conversationId: String
    public var text: String
    public private(set) var idempotencyKey: String?
    public var allowWhileActive: Bool
    public private(set) var isSending: Bool

    public init(
        conversationId: String = "",
        text: String = "",
        idempotencyKey: String? = nil,
        allowWhileActive: Bool = false,
        isSending: Bool = false
    ) {
        self.conversationId = conversationId
        self.text = text
        self.idempotencyKey = idempotencyKey
        self.allowWhileActive = allowWhileActive
        self.isSending = isSending
    }

    public mutating func resetForConversation(_ newConversationId: String) {
        guard conversationId != newConversationId else { return }
        conversationId = newConversationId
        text = ""
        idempotencyKey = nil
        allowWhileActive = false
        isSending = false
    }

    public mutating func updateDraft(
        _ newText: String,
        keyGenerator: () -> String = { "ag-\(UUID().uuidString.lowercased())" }
    ) {
        text = newText
        let trimmed = newText.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            if !isSending {
                idempotencyKey = nil
            }
        } else if idempotencyKey == nil {
            idempotencyKey = keyGenerator()
        }
    }

    public func canSend(eligibility: AntigravityContinuationEligibility?) -> Bool {
        guard let eligibility, eligibility.eligible, !isSending else { return false }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        if eligibility.turnActive && !allowWhileActive {
            return false
        }
        return true
    }

    public mutating func beginSend(
        eligibility: AntigravityContinuationEligibility?,
        keyGenerator: () -> String = { "ag-\(UUID().uuidString.lowercased())" }
    ) -> (text: String, idempotencyKey: String, allowWhileActive: Bool)? {
        guard canSend(eligibility: eligibility) else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let key: String
        if let existing = idempotencyKey, !existing.isEmpty {
            key = existing
        } else {
            key = keyGenerator()
            idempotencyKey = key
        }
        isSending = true
        return (trimmed, key, allowWhileActive)
    }

    public mutating func finishSend(succeeded: Bool) {
        isSending = false
        if succeeded {
            text = ""
            idempotencyKey = nil
            allowWhileActive = false
        }
    }
}

// MARK: - Wave G: Multi-Client PTY Control Lease (iPhone Watch Mode vs Explicit Take Over)

public enum ControlClientKind: String, Codable, Sendable, CaseIterable, Hashable {
    case mac
    case ios
    case web
    case cli

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ControlClientKind(rawValue: raw) ?? .cli
    }
}

public enum SessionControlRole: String, Codable, Sendable, Hashable {
    case watch
    case control
}

public struct SessionControlState: Codable, Sendable, Hashable {
    public let epoch: Int
    public let hostCols: Int
    public let hostRows: Int
    public let activeCols: Int
    public let activeRows: Int
    public let controllerClientId: String?
    public let controllerKind: ControlClientKind?
    public let controllerLabel: String?
    public let acquiredAt: Double?
    public let lastHeartbeatAt: Double?
    public let leaseTtlMs: Double
    public let viewerCount: Int?

    public var isHeldByRemote: Bool {
        controllerKind == .ios || controllerKind == .web
    }

    public var hostDimensionsLabel: String {
        "\(hostCols)×\(hostRows)"
    }

    public var activeDimensionsLabel: String {
        "\(activeCols)×\(activeRows)"
    }

    public init(
        epoch: Int = 0,
        hostCols: Int = 120,
        hostRows: Int = 36,
        activeCols: Int? = nil,
        activeRows: Int? = nil,
        controllerClientId: String? = nil,
        controllerKind: ControlClientKind? = nil,
        controllerLabel: String? = nil,
        acquiredAt: Double? = nil,
        lastHeartbeatAt: Double? = nil,
        leaseTtlMs: Double = 15_000,
        viewerCount: Int? = nil
    ) {
        self.epoch = epoch
        self.hostCols = hostCols
        self.hostRows = hostRows
        self.activeCols = activeCols ?? hostCols
        self.activeRows = activeRows ?? hostRows
        self.controllerClientId = controllerClientId
        self.controllerKind = controllerKind
        self.controllerLabel = controllerLabel
        self.acquiredAt = acquiredAt
        self.lastHeartbeatAt = lastHeartbeatAt
        self.leaseTtlMs = leaseTtlMs
        self.viewerCount = viewerCount
    }

    enum CodingKeys: String, CodingKey {
        case epoch
        case hostCols
        case hostRows
        case activeCols
        case activeRows
        case controllerClientId
        case controllerKind
        case controllerLabel
        case acquiredAt
        case lastHeartbeatAt
        case leaseTtlMs
        case viewerCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.epoch = try c.decodeIfPresent(Int.self, forKey: .epoch) ?? 0
        let hCols = try c.decodeIfPresent(Int.self, forKey: .hostCols) ?? 120
        let hRows = try c.decodeIfPresent(Int.self, forKey: .hostRows) ?? 36
        self.hostCols = hCols
        self.hostRows = hRows
        self.activeCols = try c.decodeIfPresent(Int.self, forKey: .activeCols) ?? hCols
        self.activeRows = try c.decodeIfPresent(Int.self, forKey: .activeRows) ?? hRows
        self.controllerClientId = try c.decodeIfPresent(String.self, forKey: .controllerClientId)
        self.controllerKind = try c.decodeIfPresent(ControlClientKind.self, forKey: .controllerKind)
        self.controllerLabel = try c.decodeIfPresent(String.self, forKey: .controllerLabel)
        self.acquiredAt = try c.decodeIfPresent(Double.self, forKey: .acquiredAt)
        self.lastHeartbeatAt = try c.decodeIfPresent(Double.self, forKey: .lastHeartbeatAt)
        self.leaseTtlMs = try c.decodeIfPresent(Double.self, forKey: .leaseTtlMs) ?? 15_000
        self.viewerCount = try c.decodeIfPresent(Int.self, forKey: .viewerCount)
    }
}

public struct SessionControlResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let control: SessionControlState

    public init(ok: Bool = true, sessionId: String, control: SessionControlState) {
        self.ok = ok
        self.sessionId = sessionId
        self.control = control
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case sessionId
        case control
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
        self.control = try c.decode(SessionControlState.self, forKey: .control)
    }
}

public struct ControlUpdateEvent: Codable, Sendable, Hashable {
    public let sessionId: String
    public let control: SessionControlState
    public let reason: String?
    public let ts: Double?

    public init(sessionId: String, control: SessionControlState, reason: String? = nil, ts: Double? = nil) {
        self.sessionId = sessionId
        self.control = control
        self.reason = reason
        self.ts = ts
    }

    enum CodingKeys: String, CodingKey {
        case sessionId
        case control
        case reason
        case ts
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
        self.ts = try c.decodeIfPresent(Double.self, forKey: .ts)
        if let nested = try? c.decode(SessionControlState.self, forKey: .control) {
            self.control = nested
        } else {
            self.control = try SessionControlState(from: decoder)
        }
    }
}

public enum SessionStreamEnvelope: Sendable, Equatable {
    case chunk(SessionStreamEvent)
    case controlUpdate(ControlUpdateEvent)
    case structured(StructuredStreamEvent)
}

public enum TerminalDimensionsCalculator {
    /// Computes clamped `(cols, rows)` for a given viewport size and monospace font size.
    public static func compute(width: Double, height: Double, fontSize: Double = 12.5) -> (cols: Int, rows: Int) {
        let safeFont = max(8.0, min(fontSize, 28.0))
        let cellWidth = safeFont * 0.62
        let cellHeight = safeFont * 1.38
        let usableWidth = max(120.0, width - 20.0)
        let usableHeight = max(100.0, height - 20.0)
        let cols = min(max(Int(floor(usableWidth / cellWidth)), 20), 400)
        let rows = min(max(Int(floor(usableHeight / cellHeight)), 5), 200)
        return (cols, rows)
    }
}

// MARK: - Wave G: Optional Local Smithers (smthrs) Automations DTOs & Run Now Idempotency

private final class FlexibleISO8601DateCache: @unchecked Sendable {
    static let shared = FlexibleISO8601DateCache()
    private let lock = NSLock()
    private let fractional: ISO8601DateFormatter
    private let basic: ISO8601DateFormatter

    private init() {
        let frac = ISO8601DateFormatter()
        frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        self.fractional = frac
        self.basic = ISO8601DateFormatter()
    }

    func parseEpochMs(_ raw: String) -> Double? {
        lock.lock()
        defer { lock.unlock() }
        if let date = fractional.date(from: raw) ?? basic.date(from: raw) {
            return date.timeIntervalSince1970 * 1000.0
        }
        return nil
    }
}

private func decodeFlexibleEpochMs<K: CodingKey>(
    from container: KeyedDecodingContainer<K>,
    forKey key: K
) -> Double? {
    if let d = try? container.decodeIfPresent(Double.self, forKey: key) {
        return d
    }
    if let i = try? container.decodeIfPresent(Int64.self, forKey: key) {
        return Double(i)
    }
    if let str = try? container.decodeIfPresent(String.self, forKey: key) {
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        if let numeric = Double(trimmed) {
            return numeric
        }
        if let epochMs = FlexibleISO8601DateCache.shared.parseEpochMs(trimmed) {
            return epochMs
        }
    }
    return nil
}

public struct SmithersStatusInfo: Codable, Sendable, Hashable {
    public let available: Bool
    public let status: String
    public let binaryPath: String?
    public let version: String?
    public let reason: String?
    public let schedulerRunning: Bool
    public let schedulerLastTickAt: Double?

    public var isNotInstalled: Bool {
        !available && status.lowercased() == "not_installed"
    }

    public var isIncompatible: Bool {
        !available && status.lowercased() == "incompatible"
    }

    public var versionBadgeLabel: String {
        if let version, !version.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let clean = version.trimmingCharacters(in: .whitespacesAndNewlines)
            return clean.lowercased().hasPrefix("smthrs") || clean.lowercased().hasPrefix("smithers")
                ? clean
                : "smthrs \(clean)"
        }
        return "smthrs"
    }

    public init(
        available: Bool,
        status: String = "ready",
        binaryPath: String? = nil,
        version: String? = nil,
        reason: String? = nil,
        schedulerRunning: Bool = false,
        schedulerLastTickAt: Double? = nil
    ) {
        self.available = available
        self.status = status
        self.binaryPath = binaryPath
        self.version = version
        self.reason = reason
        self.schedulerRunning = schedulerRunning
        self.schedulerLastTickAt = schedulerLastTickAt
    }

    enum CodingKeys: String, CodingKey {
        case available
        case status
        case binaryPath
        case binary
        case version
        case reason
        case schedulerRunning
        case schedulerLastTickAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let avail = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.available = avail
        self.status = try c.decodeIfPresent(String.self, forKey: .status) ?? (avail ? "ready" : "not_installed")
        self.binaryPath = try c.decodeIfPresent(String.self, forKey: .binaryPath)
            ?? c.decodeIfPresent(String.self, forKey: .binary)
        self.version = try c.decodeIfPresent(String.self, forKey: .version)
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
        self.schedulerRunning = try c.decodeIfPresent(Bool.self, forKey: .schedulerRunning) ?? false
        self.schedulerLastTickAt = decodeFlexibleEpochMs(from: c, forKey: .schedulerLastTickAt)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(available, forKey: .available)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(binaryPath, forKey: .binaryPath)
        try c.encodeIfPresent(version, forKey: .version)
        try c.encodeIfPresent(reason, forKey: .reason)
        try c.encode(schedulerRunning, forKey: .schedulerRunning)
        try c.encodeIfPresent(schedulerLastTickAt, forKey: .schedulerLastTickAt)
    }
}

public struct AutomationLastFire: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let triggerId: String?
    public let status: String
    public let runId: String?
    public let occurrence: Double?
    public let firedAt: Double?
    public let completedAt: Double?
    public let summary: String?
    public let error: String?

    public var effectiveTimestampMs: Double? {
        completedAt ?? firedAt ?? occurrence
    }

    public init(
        id: String = UUID().uuidString,
        triggerId: String? = nil,
        status: String,
        runId: String? = nil,
        occurrence: Double? = nil,
        firedAt: Double? = nil,
        completedAt: Double? = nil,
        summary: String? = nil,
        error: String? = nil
    ) {
        self.id = id
        self.triggerId = triggerId
        self.status = status
        self.runId = runId
        self.occurrence = occurrence
        self.firedAt = firedAt
        self.completedAt = completedAt
        self.summary = summary
        self.error = error
    }

    enum CodingKeys: String, CodingKey {
        case id
        case triggerId
        case status
        case outcome
        case runId
        case occurrence
        case occurrenceAt
        case firedAt
        case createdAt
        case timestamp
        case completedAt
        case summary
        case error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.triggerId = try c.decodeIfPresent(String.self, forKey: .triggerId)
        self.status = try c.decodeIfPresent(String.self, forKey: .status)
            ?? c.decodeIfPresent(String.self, forKey: .outcome)
            ?? "unknown"
        self.runId = try c.decodeIfPresent(String.self, forKey: .runId)
        let occ = decodeFlexibleEpochMs(from: c, forKey: .occurrence)
            ?? decodeFlexibleEpochMs(from: c, forKey: .occurrenceAt)
        self.occurrence = occ
        let fired = decodeFlexibleEpochMs(from: c, forKey: .firedAt)
            ?? decodeFlexibleEpochMs(from: c, forKey: .timestamp)
            ?? decodeFlexibleEpochMs(from: c, forKey: .createdAt)
        self.firedAt = fired
        self.completedAt = decodeFlexibleEpochMs(from: c, forKey: .completedAt)
        self.summary = try c.decodeIfPresent(String.self, forKey: .summary)
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
        let rawId = try c.decodeIfPresent(String.self, forKey: .id)
        self.id = rawId ?? "\(self.triggerId ?? "fire")-\(Int64((fired ?? occ ?? 0).rounded()))-\(self.status)"
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(triggerId, forKey: .triggerId)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(runId, forKey: .runId)
        try c.encodeIfPresent(occurrence, forKey: .occurrence)
        try c.encodeIfPresent(firedAt, forKey: .firedAt)
        try c.encodeIfPresent(completedAt, forKey: .completedAt)
        try c.encodeIfPresent(summary, forKey: .summary)
        try c.encodeIfPresent(error, forKey: .error)
    }
}

public struct AutomationTriggerRecord: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let flowId: String
    public let cron: String
    public let timezone: String
    public let enabled: Bool
    public let overlap: String?
    public let catchUp: String?
    public let maxCatchUp: Int?
    public let revision: Int?
    public let registeredAt: Double?
    public let nextRunAt: Double?
    public let pendingOccurrenceAt: Double?
    public let activeRunId: String?
    public let lastFire: AutomationLastFire?
    public let approvalStatus: String?
    public let approvalSummary: String?

    public var isQueued: Bool {
        pendingOccurrenceAt != nil
    }

    public var isWaitingApproval: Bool {
        guard let raw = approvalStatus?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty else {
            return false
        }
        return raw.contains("wait") || raw.contains("pending") || raw.contains("approval") || raw.contains("budget")
    }

    public init(
        id: String,
        flowId: String,
        cron: String,
        timezone: String = "UTC",
        enabled: Bool = false,
        overlap: String? = nil,
        catchUp: String? = nil,
        maxCatchUp: Int? = nil,
        revision: Int? = nil,
        registeredAt: Double? = nil,
        nextRunAt: Double? = nil,
        pendingOccurrenceAt: Double? = nil,
        activeRunId: String? = nil,
        lastFire: AutomationLastFire? = nil,
        approvalStatus: String? = nil,
        approvalSummary: String? = nil
    ) {
        self.id = id
        self.flowId = flowId
        self.cron = cron
        self.timezone = timezone
        self.enabled = enabled
        self.overlap = overlap
        self.catchUp = catchUp
        self.maxCatchUp = maxCatchUp
        self.revision = revision
        self.registeredAt = registeredAt
        self.nextRunAt = nextRunAt
        self.pendingOccurrenceAt = pendingOccurrenceAt
        self.activeRunId = activeRunId
        self.lastFire = lastFire
        self.approvalStatus = approvalStatus
        self.approvalSummary = approvalSummary
    }

    enum CodingKeys: String, CodingKey {
        case id
        case flowId
        case cron
        case timezone
        case enabled
        case overlap
        case catchUp
        case maxCatchUp
        case revision
        case registeredAt
        case nextRunAt
        case pendingOccurrenceAt
        case activeRunId
        case lastFire
        case approvalStatus
        case approvalSummary
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.flowId = try c.decodeIfPresent(String.self, forKey: .flowId) ?? ""
        self.cron = try c.decodeIfPresent(String.self, forKey: .cron) ?? ""
        self.timezone = try c.decodeIfPresent(String.self, forKey: .timezone) ?? "UTC"
        self.enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? false
        self.overlap = try c.decodeIfPresent(String.self, forKey: .overlap)
        self.catchUp = try c.decodeIfPresent(String.self, forKey: .catchUp)
        self.maxCatchUp = try c.decodeIfPresent(Int.self, forKey: .maxCatchUp)
        self.revision = try c.decodeIfPresent(Int.self, forKey: .revision)
        self.registeredAt = decodeFlexibleEpochMs(from: c, forKey: .registeredAt)
        self.nextRunAt = decodeFlexibleEpochMs(from: c, forKey: .nextRunAt)
        self.pendingOccurrenceAt = decodeFlexibleEpochMs(from: c, forKey: .pendingOccurrenceAt)
        self.activeRunId = try c.decodeIfPresent(String.self, forKey: .activeRunId)
        self.lastFire = try c.decodeIfPresent(AutomationLastFire.self, forKey: .lastFire)
        self.approvalStatus = try c.decodeIfPresent(String.self, forKey: .approvalStatus)
        self.approvalSummary = try c.decodeIfPresent(String.self, forKey: .approvalSummary)
    }
}

public struct AutomationFlowOption: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String?
    public let description: String?
    public let path: String?

    public var displayName: String {
        let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? id : trimmed
    }

    public init(id: String, name: String? = nil, description: String? = nil, path: String? = nil) {
        self.id = id
        self.name = name
        self.description = description
        self.path = path
    }

    enum CodingKeys: String, CodingKey {
        case id
        case flowId
        case name
        case description
        case path
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decodeIfPresent(String.self, forKey: .id)
            ?? c.decode(String.self, forKey: .flowId)
        self.name = try c.decodeIfPresent(String.self, forKey: .name)
        self.description = try c.decodeIfPresent(String.self, forKey: .description)
        self.path = try c.decodeIfPresent(String.self, forKey: .path)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(description, forKey: .description)
        try c.encodeIfPresent(path, forKey: .path)
    }
}

public struct AutomationsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let projectId: String
    public let projectName: String?
    public let projectRoot: String?
    public let smithers: SmithersStatusInfo
    public let schedulerRunning: Bool
    public let schedulerLastTickAt: Double?
    public let triggers: [AutomationTriggerRecord]
    public let flows: [AutomationFlowOption]
    public let history: [AutomationLastFire]
    public let pendingApprovalsCount: Int

    public init(
        ok: Bool = true,
        projectId: String,
        projectName: String? = nil,
        projectRoot: String? = nil,
        smithers: SmithersStatusInfo,
        schedulerRunning: Bool? = nil,
        schedulerLastTickAt: Double? = nil,
        triggers: [AutomationTriggerRecord] = [],
        flows: [AutomationFlowOption] = [],
        history: [AutomationLastFire] = [],
        pendingApprovalsCount: Int = 0
    ) {
        self.ok = ok
        self.projectId = projectId
        self.projectName = projectName
        self.projectRoot = projectRoot
        self.smithers = smithers
        self.schedulerRunning = schedulerRunning ?? smithers.schedulerRunning
        self.schedulerLastTickAt = schedulerLastTickAt ?? smithers.schedulerLastTickAt
        self.triggers = triggers
        self.flows = flows
        self.history = history
        self.pendingApprovalsCount = pendingApprovalsCount
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case projectId
        case projectName
        case projectRoot
        case rootPath
        case smithers
        case schedulerRunning
        case schedulerLastTickAt
        case triggers
        case flows
        case history
        case pendingApprovalsCount
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId) ?? ""
        self.projectName = try c.decodeIfPresent(String.self, forKey: .projectName)
        self.projectRoot = try c.decodeIfPresent(String.self, forKey: .projectRoot)
            ?? c.decodeIfPresent(String.self, forKey: .rootPath)
        let sm = try c.decodeIfPresent(SmithersStatusInfo.self, forKey: .smithers)
            ?? SmithersStatusInfo(available: false, status: "not_installed")
        self.smithers = sm
        self.schedulerRunning = try c.decodeIfPresent(Bool.self, forKey: .schedulerRunning) ?? sm.schedulerRunning
        self.schedulerLastTickAt = decodeFlexibleEpochMs(from: c, forKey: .schedulerLastTickAt) ?? sm.schedulerLastTickAt
        self.triggers = try c.decodeIfPresent([AutomationTriggerRecord].self, forKey: .triggers) ?? []
        self.flows = try c.decodeIfPresent([AutomationFlowOption].self, forKey: .flows) ?? []
        self.history = try c.decodeIfPresent([AutomationLastFire].self, forKey: .history) ?? []
        self.pendingApprovalsCount = try c.decodeIfPresent(Int.self, forKey: .pendingApprovalsCount) ?? 0
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(ok, forKey: .ok)
        try c.encode(projectId, forKey: .projectId)
        try c.encodeIfPresent(projectName, forKey: .projectName)
        try c.encodeIfPresent(projectRoot, forKey: .projectRoot)
        try c.encode(smithers, forKey: .smithers)
        try c.encode(schedulerRunning, forKey: .schedulerRunning)
        try c.encodeIfPresent(schedulerLastTickAt, forKey: .schedulerLastTickAt)
        try c.encode(triggers, forKey: .triggers)
        try c.encode(flows, forKey: .flows)
        try c.encode(history, forKey: .history)
        try c.encode(pendingApprovalsCount, forKey: .pendingApprovalsCount)
    }
}

public struct AutomationFireResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let triggerId: String
    public let occurrence: Int64
    public let queued: Bool
    public let idempotencyKey: String?
    public let schedulerRunning: Bool

    public init(
        ok: Bool = true,
        triggerId: String,
        occurrence: Int64,
        queued: Bool = true,
        idempotencyKey: String? = nil,
        schedulerRunning: Bool = false
    ) {
        self.ok = ok
        self.triggerId = triggerId
        self.occurrence = occurrence
        self.queued = queued
        self.idempotencyKey = idempotencyKey
        self.schedulerRunning = schedulerRunning
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case triggerId
        case occurrence
        case queued
        case idempotencyKey
        case schedulerRunning
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.triggerId = try c.decode(String.self, forKey: .triggerId)
        if let intVal = try? c.decode(Int64.self, forKey: .occurrence) {
            self.occurrence = intVal
        } else if let dblVal = try? c.decode(Double.self, forKey: .occurrence) {
            self.occurrence = Int64(dblVal.rounded())
        } else {
            self.occurrence = 0
        }
        self.queued = try c.decodeIfPresent(Bool.self, forKey: .queued) ?? true
        self.idempotencyKey = try c.decodeIfPresent(String.self, forKey: .idempotencyKey)
        self.schedulerRunning = try c.decodeIfPresent(Bool.self, forKey: .schedulerRunning) ?? false
    }
}

public struct AutomationMutationResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let trigger: AutomationTriggerRecord?

    public init(ok: Bool = true, trigger: AutomationTriggerRecord? = nil) {
        self.ok = ok
        self.trigger = trigger
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case trigger
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.trigger = try c.decodeIfPresent(AutomationTriggerRecord.self, forKey: .trigger)
    }
}

/// Ensures every "Run Now" button gesture keeps ONE stable Unix ms `occurrence` across retries & double-taps,
/// clearing it only once the daemon confirms the fire succeeded.
public struct AutomationRunNowTracker: Equatable, Sendable {
    public private(set) var pendingOccurrenceByTriggerKey: [String: Int64] = [:]
    public private(set) var inFlightTriggerKeys: Set<String> = []

    public init() {}

    public static func key(projectId: String, triggerId: String) -> String {
        "\(projectId)::\(triggerId)"
    }

    public func hasPendingRetry(projectId: String, triggerId: String) -> Bool {
        let k = Self.key(projectId: projectId, triggerId: triggerId)
        return pendingOccurrenceByTriggerKey[k] != nil && !inFlightTriggerKeys.contains(k)
    }

    public func isInFlight(projectId: String, triggerId: String) -> Bool {
        inFlightTriggerKeys.contains(Self.key(projectId: projectId, triggerId: triggerId))
    }

    public mutating func beginOrReuseOccurrence(
        projectId: String,
        triggerId: String,
        nowMs: () -> Int64 = { Int64((Date().timeIntervalSince1970 * 1000.0).rounded()) }
    ) -> Int64? {
        let k = Self.key(projectId: projectId, triggerId: triggerId)
        guard !inFlightTriggerKeys.contains(k) else { return nil }
        inFlightTriggerKeys.insert(k)
        if let existing = pendingOccurrenceByTriggerKey[k] {
            return existing
        }
        let generated = nowMs()
        pendingOccurrenceByTriggerKey[k] = generated
        return generated
    }

    public mutating func finish(projectId: String, triggerId: String, succeeded: Bool) {
        let k = Self.key(projectId: projectId, triggerId: triggerId)
        inFlightTriggerKeys.remove(k)
        if succeeded {
            pendingOccurrenceByTriggerKey.removeValue(forKey: k)
        }
    }
}


// MARK: - T3-Grade Structured Turns, Plan Mode, Provider Hot-Swap, Git Ship & Project Scripts DTOs

public enum RunnerMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case pty
    case structured

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .pty: "PTY"
        case .structured: "Structured"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = RunnerMode(rawValue: raw) ?? .pty
    }
}

public enum InteractionMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case build
    case plan

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .build: "Build"
        case .plan: "Plan"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .build: "hammer"
        case .plan: "list.bullet.clipboard"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = InteractionMode(rawValue: raw) ?? .build
    }
}

public enum ReasoningEffort: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case low
    case medium
    case high
    case xhigh
    case max

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .low: "Low"
        case .medium: "Medium"
        case .high: "High"
        case .xhigh: "XHigh"
        case .max: "Max"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ReasoningEffort(rawValue: raw) ?? .medium
    }
}

public enum StructuredTurnStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case running
    case waiting
    case completed
    case interrupted
    case failed
    case rolledBack = "rolled_back"

    public var isActive: Bool {
        self == .running || self == .waiting
    }

    public var displayName: String {
        switch self {
        case .running: "Running"
        case .waiting: "Waiting"
        case .completed: "Completed"
        case .interrupted: "Interrupted"
        case .failed: "Failed"
        case .rolledBack: "Rolled Back"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredTurnStatus(rawValue: raw) ?? .completed
    }
}

public enum StructuredItemStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case pending
    case running
    case waiting
    case completed
    case failed
    case declined
    case cancelled

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredItemStatus(rawValue: raw) ?? .completed
    }
}

public enum StructuredFailureClass: String, Codable, Sendable, CaseIterable, Hashable {
    case usageLimit = "usage_limit"
    case providerError = "provider_error"
    case transportError = "transport_error"
    case unknown

    public var displayName: String {
        switch self {
        case .usageLimit: "Usage Limit"
        case .providerError: "Provider Error"
        case .transportError: "Transport Error"
        case .unknown: "Error"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredFailureClass(rawValue: raw) ?? .unknown
    }
}

public enum StructuredApprovalDecision: String, Codable, Sendable, CaseIterable, Hashable {
    case accept
    case acceptForSession
    case decline
    case cancel

    public var displayName: String {
        switch self {
        case .accept: "Accept"
        case .acceptForSession: "Allow for Session"
        case .decline: "Decline"
        case .cancel: "Cancel"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines)
        if let exact = StructuredApprovalDecision(rawValue: raw) {
            self = exact
            return
        }
        switch raw.lowercased() {
        case "accept": self = .accept
        case "acceptforsession", "accept_for_session": self = .acceptForSession
        case "decline": self = .decline
        case "cancel": self = .cancel
        default: self = .decline
        }
    }
}

public enum StructuredApprovalKind: String, Codable, Sendable, CaseIterable, Hashable {
    case command
    case fileChange = "file_change"
    case permission
    case userInput = "user_input"

    public var displayName: String {
        switch self {
        case .command: "Command"
        case .fileChange: "File Change"
        case .permission: "Permission"
        case .userInput: "Question"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredApprovalKind(rawValue: raw) ?? .permission
    }
}

public enum StructuredAssistantPhase: String, Codable, Sendable, Hashable {
    case commentary
    case finalAnswer = "final_answer"

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredAssistantPhase(rawValue: raw) ?? .finalAnswer
    }
}

public enum StructuredFileOperation: String, Codable, Sendable, CaseIterable, Hashable {
    case create
    case modify
    case delete
    case rename

    public var shortTag: String {
        switch self {
        case .create: "A"
        case .modify: "M"
        case .delete: "D"
        case .rename: "R"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredFileOperation(rawValue: raw) ?? .modify
    }
}

public enum StructuredPlanStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case active
    case implemented
    case superseded

    public var displayName: String {
        switch self {
        case .active: "Proposed"
        case .implemented: "Implemented"
        case .superseded: "Superseded"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredPlanStatus(rawValue: raw) ?? .active
    }
}

public enum StructuredTodoStepStatus: String, Codable, Sendable, CaseIterable, Hashable {
    case pending
    case inProgress = "in_progress"
    case completed
    case cancelled

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredTodoStepStatus(rawValue: raw) ?? .pending
    }
}

public enum StructuredDeltaField: String, Codable, Sendable, CaseIterable, Hashable {
    case text
    case output
    case markdown

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = StructuredDeltaField(rawValue: raw) ?? .text
    }
}

public struct StructuredTokenUsage: Codable, Sendable, Hashable {
    public let inputTokens: Int
    public let outputTokens: Int
    public let totalTokens: Int
    public let cachedInputTokens: Int?
    public let cacheCreationInputTokens: Int?
    public let reasoningTokens: Int?
    public let modelContextWindow: Int?
    public let costUsd: Double?

    public init(
        inputTokens: Int,
        outputTokens: Int,
        totalTokens: Int,
        cachedInputTokens: Int? = nil,
        cacheCreationInputTokens: Int? = nil,
        reasoningTokens: Int? = nil,
        modelContextWindow: Int? = nil,
        costUsd: Double? = nil
    ) {
        self.inputTokens = inputTokens
        self.outputTokens = outputTokens
        self.totalTokens = totalTokens
        self.cachedInputTokens = cachedInputTokens
        self.cacheCreationInputTokens = cacheCreationInputTokens
        self.reasoningTokens = reasoningTokens
        self.modelContextWindow = modelContextWindow
        self.costUsd = costUsd
    }

    public var compactLabel: String {
        let count = totalTokens > 0 ? totalTokens : (inputTokens + outputTokens)
        if count >= 1_000_000 {
            return String(format: "%.1fM tok", Double(count) / 1_000_000.0)
        }
        if count >= 1_000 {
            return String(format: "%.1fk tok", Double(count) / 1_000.0)
        }
        return "\(count) tok"
    }
}

public struct StructuredTurn: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let sessionId: String
    public let ordinal: Int
    public let harness: HarnessId
    public let modelId: String?
    public let reasoningEffort: ReasoningEffort?
    public let interactionMode: InteractionMode
    public let status: StructuredTurnStatus
    public let nativeTurnId: String?
    public let nativeThreadId: String?
    public let checkpointTurn: Int?
    public let tokenUsage: StructuredTokenUsage?
    public let startedAt: Double
    public let completedAt: Double?

    public init(
        id: String,
        sessionId: String,
        ordinal: Int,
        harness: HarnessId,
        modelId: String? = nil,
        reasoningEffort: ReasoningEffort? = nil,
        interactionMode: InteractionMode = .build,
        status: StructuredTurnStatus = .running,
        nativeTurnId: String? = nil,
        nativeThreadId: String? = nil,
        checkpointTurn: Int? = nil,
        tokenUsage: StructuredTokenUsage? = nil,
        startedAt: Double,
        completedAt: Double? = nil
    ) {
        self.id = id
        self.sessionId = sessionId
        self.ordinal = ordinal
        self.harness = harness
        self.modelId = modelId
        self.reasoningEffort = reasoningEffort
        self.interactionMode = interactionMode
        self.status = status
        self.nativeTurnId = nativeTurnId
        self.nativeThreadId = nativeThreadId
        self.checkpointTurn = checkpointTurn
        self.tokenUsage = tokenUsage
        self.startedAt = startedAt
        self.completedAt = completedAt
    }

    public func withTokenUsage(_ usage: StructuredTokenUsage) -> StructuredTurn {
        StructuredTurn(
            id: id,
            sessionId: sessionId,
            ordinal: ordinal,
            harness: harness,
            modelId: modelId,
            reasoningEffort: reasoningEffort,
            interactionMode: interactionMode,
            status: status,
            nativeTurnId: nativeTurnId,
            nativeThreadId: nativeThreadId,
            checkpointTurn: checkpointTurn,
            tokenUsage: usage,
            startedAt: startedAt,
            completedAt: completedAt
        )
    }
}

public struct StructuredTodoStep: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let text: String
    public let status: StructuredTodoStepStatus

    public init(id: String, text: String, status: StructuredTodoStepStatus) {
        self.id = id
        self.text = text
        self.status = status
    }
}

public struct StructuredApprovalOption: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let decision: StructuredApprovalDecision

    public init(id: String, label: String, decision: StructuredApprovalDecision) {
        self.id = id
        self.label = label
        self.decision = decision
    }
}

public struct StructuredUserInputOption: Codable, Sendable, Hashable, Identifiable {
    public let label: String
    public let description: String?

    public var id: String { label }

    public init(label: String, description: String? = nil) {
        self.label = label
        self.description = description
    }
}

public struct StructuredUserInputQuestion: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let header: String?
    public let question: String
    public let isOther: Bool?
    public let isSecret: Bool?
    public let multiSelect: Bool?
    public let options: [StructuredUserInputOption]?

    public init(
        id: String,
        header: String? = nil,
        question: String,
        isOther: Bool? = nil,
        isSecret: Bool? = nil,
        multiSelect: Bool? = nil,
        options: [StructuredUserInputOption]? = nil
    ) {
        self.id = id
        self.header = header
        self.question = question
        self.isOther = isOther
        self.isSecret = isSecret
        self.multiSelect = multiSelect
        self.options = options
    }
}

public struct StructuredItem: Codable, Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable {
        case userMessage(text: String)
        case assistantMessage(text: String, phase: StructuredAssistantPhase?, streaming: Bool)
        case reasoning(text: String, streaming: Bool)
        case commandExecution(command: String, output: String?, exitCode: Int?, truncated: Bool?)
        case fileChange(
            path: String,
            operation: StructuredFileOperation,
            additions: Int?,
            deletions: Int?,
            diff: String?,
            paths: [String]?
        )
        case toolCall(toolName: String, inputSummary: String?, outputSummary: String?)
        case todoList(steps: [StructuredTodoStep], explanation: String?)
        case proposedPlan(planId: String, markdown: String, streaming: Bool, planStatus: StructuredPlanStatus)
        case approvalRequest(
            requestId: String,
            approvalKind: StructuredApprovalKind,
            prompt: String,
            reason: String?,
            command: String?,
            path: String?,
            options: [StructuredApprovalOption],
            decision: StructuredApprovalDecision?
        )
        case userInputRequest(
            requestId: String,
            questions: [StructuredUserInputQuestion],
            answers: [String: [String]]?
        )
        case handoff(
            fromHarness: HarnessId,
            toHarness: HarnessId,
            fromModel: String?,
            toModel: String?,
            summary: String
        )
        case error(message: String, failureClass: StructuredFailureClass, resetAt: Double?)
        case unknown(rawType: String, summary: String?)

        public var rawType: String {
            switch self {
            case .userMessage: "user_message"
            case .assistantMessage: "assistant_message"
            case .reasoning: "reasoning"
            case .commandExecution: "command_execution"
            case .fileChange: "file_change"
            case .toolCall: "tool_call"
            case .todoList: "todo_list"
            case .proposedPlan: "proposed_plan"
            case .approvalRequest: "approval_request"
            case .userInputRequest: "user_input_request"
            case .handoff: "handoff"
            case .error: "error"
            case .unknown(let rawType, _): rawType
            }
        }
    }

    public let id: String
    public let sessionId: String
    public let turnId: String
    public let ordinal: Int
    public let status: StructuredItemStatus
    public let title: String?
    public let createdAt: Double
    public let updatedAt: Double
    public let kind: Kind

    public init(
        id: String,
        sessionId: String,
        turnId: String,
        ordinal: Int,
        status: StructuredItemStatus,
        title: String? = nil,
        createdAt: Double,
        updatedAt: Double,
        kind: Kind
    ) {
        self.id = id
        self.sessionId = sessionId
        self.turnId = turnId
        self.ordinal = ordinal
        self.status = status
        self.title = title
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.kind = kind
    }

    enum CodingKeys: String, CodingKey {
        case id
        case sessionId
        case turnId
        case ordinal
        case status
        case title
        case createdAt
        case updatedAt
        case type
        case text
        case phase
        case streaming
        case command
        case output
        case exitCode
        case truncated
        case path
        case operation
        case additions
        case deletions
        case diff
        case paths
        case toolName
        case inputSummary
        case outputSummary
        case steps
        case explanation
        case planId
        case markdown
        case planStatus
        case requestId
        case kind
        case prompt
        case reason
        case options
        case decision
        case questions
        case answers
        case fromHarness
        case toHarness
        case fromModel
        case toModel
        case summary
        case message
        case failureClass
        case resetAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decodeIfPresent(String.self, forKey: .id) ?? UUID().uuidString
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
        self.turnId = try c.decodeIfPresent(String.self, forKey: .turnId) ?? ""
        self.ordinal = try c.decodeIfPresent(Int.self, forKey: .ordinal) ?? 0
        self.status = try c.decodeIfPresent(StructuredItemStatus.self, forKey: .status) ?? .completed
        self.title = try c.decodeIfPresent(String.self, forKey: .title)
        self.createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
        self.updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? self.createdAt

        let rawType = (try c.decodeIfPresent(String.self, forKey: .type) ?? "unknown")
            .trimmingCharacters(in: .whitespacesAndNewlines)

        switch rawType {
        case "user_message":
            let text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
            self.kind = .userMessage(text: text)
        case "assistant_message":
            let text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
            let phase = try c.decodeIfPresent(StructuredAssistantPhase.self, forKey: .phase)
            let streaming = try c.decodeIfPresent(Bool.self, forKey: .streaming) ?? false
            self.kind = .assistantMessage(text: text, phase: phase, streaming: streaming)
        case "reasoning":
            let text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
            let streaming = try c.decodeIfPresent(Bool.self, forKey: .streaming) ?? false
            self.kind = .reasoning(text: text, streaming: streaming)
        case "command_execution":
            let command = try c.decodeIfPresent(String.self, forKey: .command) ?? ""
            let output = try c.decodeIfPresent(String.self, forKey: .output)
            let exitCode = try c.decodeIfPresent(Int.self, forKey: .exitCode)
            let truncated = try c.decodeIfPresent(Bool.self, forKey: .truncated)
            self.kind = .commandExecution(
                command: command,
                output: output,
                exitCode: exitCode,
                truncated: truncated
            )
        case "file_change":
            let path = try c.decodeIfPresent(String.self, forKey: .path) ?? ""
            let operation = try c.decodeIfPresent(StructuredFileOperation.self, forKey: .operation) ?? .modify
            let additions = try c.decodeIfPresent(Int.self, forKey: .additions)
            let deletions = try c.decodeIfPresent(Int.self, forKey: .deletions)
            let diff = try c.decodeIfPresent(String.self, forKey: .diff)
            let paths = try c.decodeIfPresent([String].self, forKey: .paths)
            self.kind = .fileChange(
                path: path,
                operation: operation,
                additions: additions,
                deletions: deletions,
                diff: diff,
                paths: paths
            )
        case "tool_call":
            let toolName = try c.decodeIfPresent(String.self, forKey: .toolName) ?? "tool"
            let inputSummary = try c.decodeIfPresent(String.self, forKey: .inputSummary)
            let outputSummary = try c.decodeIfPresent(String.self, forKey: .outputSummary)
            self.kind = .toolCall(toolName: toolName, inputSummary: inputSummary, outputSummary: outputSummary)
        case "todo_list":
            let steps = try c.decodeIfPresent([StructuredTodoStep].self, forKey: .steps) ?? []
            let explanation = try c.decodeIfPresent(String.self, forKey: .explanation)
            self.kind = .todoList(steps: steps, explanation: explanation)
        case "proposed_plan":
            let planId = try c.decodeIfPresent(String.self, forKey: .planId) ?? self.id
            let markdown = try c.decodeIfPresent(String.self, forKey: .markdown) ?? ""
            let streaming = try c.decodeIfPresent(Bool.self, forKey: .streaming) ?? false
            let planStatus = try c.decodeIfPresent(StructuredPlanStatus.self, forKey: .planStatus) ?? .active
            self.kind = .proposedPlan(
                planId: planId,
                markdown: markdown,
                streaming: streaming,
                planStatus: planStatus
            )
        case "approval_request":
            let requestId = try c.decodeIfPresent(String.self, forKey: .requestId) ?? self.id
            let approvalKind = try c.decodeIfPresent(StructuredApprovalKind.self, forKey: .kind) ?? .permission
            let prompt = try c.decodeIfPresent(String.self, forKey: .prompt) ?? ""
            let reason = try c.decodeIfPresent(String.self, forKey: .reason)
            let command = try c.decodeIfPresent(String.self, forKey: .command)
            let path = try c.decodeIfPresent(String.self, forKey: .path)
            let options = try c.decodeIfPresent([StructuredApprovalOption].self, forKey: .options) ?? []
            let decision = try c.decodeIfPresent(StructuredApprovalDecision.self, forKey: .decision)
            self.kind = .approvalRequest(
                requestId: requestId,
                approvalKind: approvalKind,
                prompt: prompt,
                reason: reason,
                command: command,
                path: path,
                options: options,
                decision: decision
            )
        case "user_input_request":
            let requestId = try c.decodeIfPresent(String.self, forKey: .requestId) ?? self.id
            let questions = try c.decodeIfPresent([StructuredUserInputQuestion].self, forKey: .questions) ?? []
            let answers = try c.decodeIfPresent([String: [String]].self, forKey: .answers)
            self.kind = .userInputRequest(requestId: requestId, questions: questions, answers: answers)
        case "handoff":
            let fromRaw = try c.decodeIfPresent(String.self, forKey: .fromHarness) ?? "claude"
            let toRaw = try c.decodeIfPresent(String.self, forKey: .toHarness) ?? "codex"
            let fromHarness = HarnessId(rawValue: fromRaw.lowercased()) ?? .claude
            let toHarness = HarnessId(rawValue: toRaw.lowercased()) ?? .codex
            let fromModel = try c.decodeIfPresent(String.self, forKey: .fromModel)
            let toModel = try c.decodeIfPresent(String.self, forKey: .toModel)
            let summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
            self.kind = .handoff(
                fromHarness: fromHarness,
                toHarness: toHarness,
                fromModel: fromModel,
                toModel: toModel,
                summary: summary
            )
        case "error":
            let message = try c.decodeIfPresent(String.self, forKey: .message) ?? "Unknown error"
            let failureClass = try c.decodeIfPresent(StructuredFailureClass.self, forKey: .failureClass) ?? .unknown
            let resetAt = try c.decodeIfPresent(Double.self, forKey: .resetAt)
            self.kind = .error(message: message, failureClass: failureClass, resetAt: resetAt)
        default:
            let fallbackSummary = (try? c.decodeIfPresent(String.self, forKey: .text))
                ?? (try? c.decodeIfPresent(String.self, forKey: .summary))
                ?? (try? c.decodeIfPresent(String.self, forKey: .message))
                ?? self.title
            self.kind = .unknown(rawType: rawType, summary: fallbackSummary)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(sessionId, forKey: .sessionId)
        try c.encode(turnId, forKey: .turnId)
        try c.encode(ordinal, forKey: .ordinal)
        try c.encode(status, forKey: .status)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encode(createdAt, forKey: .createdAt)
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encode(kind.rawType, forKey: .type)

        switch kind {
        case .userMessage(let text):
            try c.encode(text, forKey: .text)
        case .assistantMessage(let text, let phase, let streaming):
            try c.encode(text, forKey: .text)
            try c.encodeIfPresent(phase, forKey: .phase)
            try c.encode(streaming, forKey: .streaming)
        case .reasoning(let text, let streaming):
            try c.encode(text, forKey: .text)
            try c.encode(streaming, forKey: .streaming)
        case .commandExecution(let command, let output, let exitCode, let truncated):
            try c.encode(command, forKey: .command)
            try c.encodeIfPresent(output, forKey: .output)
            try c.encodeIfPresent(exitCode, forKey: .exitCode)
            try c.encodeIfPresent(truncated, forKey: .truncated)
        case .fileChange(let path, let operation, let additions, let deletions, let diff, let paths):
            try c.encode(path, forKey: .path)
            try c.encode(operation, forKey: .operation)
            try c.encodeIfPresent(additions, forKey: .additions)
            try c.encodeIfPresent(deletions, forKey: .deletions)
            try c.encodeIfPresent(diff, forKey: .diff)
            try c.encodeIfPresent(paths, forKey: .paths)
        case .toolCall(let toolName, let inputSummary, let outputSummary):
            try c.encode(toolName, forKey: .toolName)
            try c.encodeIfPresent(inputSummary, forKey: .inputSummary)
            try c.encodeIfPresent(outputSummary, forKey: .outputSummary)
        case .todoList(let steps, let explanation):
            try c.encode(steps, forKey: .steps)
            try c.encodeIfPresent(explanation, forKey: .explanation)
        case .proposedPlan(let planId, let markdown, let streaming, let planStatus):
            try c.encode(planId, forKey: .planId)
            try c.encode(markdown, forKey: .markdown)
            try c.encode(streaming, forKey: .streaming)
            try c.encode(planStatus, forKey: .planStatus)
        case .approvalRequest(let requestId, let approvalKind, let prompt, let reason, let command, let path, let options, let decision):
            try c.encode(requestId, forKey: .requestId)
            try c.encode(approvalKind, forKey: .kind)
            try c.encode(prompt, forKey: .prompt)
            try c.encodeIfPresent(reason, forKey: .reason)
            try c.encodeIfPresent(command, forKey: .command)
            try c.encodeIfPresent(path, forKey: .path)
            try c.encode(options, forKey: .options)
            try c.encodeIfPresent(decision, forKey: .decision)
        case .userInputRequest(let requestId, let questions, let answers):
            try c.encode(requestId, forKey: .requestId)
            try c.encode(questions, forKey: .questions)
            try c.encodeIfPresent(answers, forKey: .answers)
        case .handoff(let fromHarness, let toHarness, let fromModel, let toModel, let summary):
            try c.encode(fromHarness, forKey: .fromHarness)
            try c.encode(toHarness, forKey: .toHarness)
            try c.encodeIfPresent(fromModel, forKey: .fromModel)
            try c.encodeIfPresent(toModel, forKey: .toModel)
            try c.encode(summary, forKey: .summary)
        case .error(let message, let failureClass, let resetAt):
            try c.encode(message, forKey: .message)
            try c.encode(failureClass, forKey: .failureClass)
            try c.encodeIfPresent(resetAt, forKey: .resetAt)
        case .unknown(_, let summary):
            try c.encodeIfPresent(summary, forKey: .summary)
        }
    }

    public func applyingDelta(
        field: StructuredDeltaField,
        delta: String,
        updatedAt nextUpdatedAt: Double
    ) -> StructuredItem {
        let nextKind: Kind
        switch (kind, field) {
        case (.assistantMessage(let text, let phase, _), .text):
            nextKind = .assistantMessage(text: text + delta, phase: phase, streaming: true)
        case (.reasoning(let text, _), .text):
            nextKind = .reasoning(text: text + delta, streaming: true)
        case (.userMessage(let text), .text):
            nextKind = .userMessage(text: text + delta)
        case (.commandExecution(let command, let output, let exitCode, let truncated), .output):
            nextKind = .commandExecution(
                command: command,
                output: (output ?? "") + delta,
                exitCode: exitCode,
                truncated: truncated
            )
        case (.proposedPlan(let planId, let markdown, _, let planStatus), .markdown),
             (.proposedPlan(let planId, let markdown, _, let planStatus), .text):
            nextKind = .proposedPlan(
                planId: planId,
                markdown: markdown + delta,
                streaming: true,
                planStatus: planStatus
            )
        default:
            nextKind = kind
        }
        return StructuredItem(
            id: id,
            sessionId: sessionId,
            turnId: turnId,
            ordinal: ordinal,
            status: status,
            title: title,
            createdAt: createdAt,
            updatedAt: max(updatedAt, nextUpdatedAt),
            kind: nextKind
        )
    }

    public func applyingApprovalResolution(
        decision: StructuredApprovalDecision?,
        answers: [String: [String]]?,
        updatedAt nextUpdatedAt: Double
    ) -> StructuredItem {
        let nextStatus: StructuredItemStatus = switch decision {
        case .decline: .declined
        case .cancel: .cancelled
        case .accept, .acceptForSession, nil: .completed
        }
        let nextKind: Kind
        switch kind {
        case .approvalRequest(let requestId, let approvalKind, let prompt, let reason, let command, let path, let options, _):
            nextKind = .approvalRequest(
                requestId: requestId,
                approvalKind: approvalKind,
                prompt: prompt,
                reason: reason,
                command: command,
                path: path,
                options: options,
                decision: decision
            )
        case .userInputRequest(let requestId, let questions, _):
            nextKind = .userInputRequest(requestId: requestId, questions: questions, answers: answers)
        default:
            nextKind = kind
        }
        return StructuredItem(
            id: id,
            sessionId: sessionId,
            turnId: turnId,
            ordinal: ordinal,
            status: nextStatus,
            title: title,
            createdAt: createdAt,
            updatedAt: max(updatedAt, nextUpdatedAt),
            kind: nextKind
        )
    }
}

public struct StructuredTurnsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let turns: [StructuredTurn]
    public let items: [StructuredItem]

    public init(ok: Bool = true, sessionId: String, turns: [StructuredTurn], items: [StructuredItem]) {
        self.ok = ok
        self.sessionId = sessionId
        self.turns = turns
        self.items = items
    }
}

public struct SessionInterruptResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let interrupted: Bool

    public init(ok: Bool = true, sessionId: String, interrupted: Bool) {
        self.ok = ok
        self.sessionId = sessionId
        self.interrupted = interrupted
    }
}

public struct SessionApprovalResolveResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let requestId: String
    public let resolved: Bool

    public init(ok: Bool = true, sessionId: String, requestId: String, resolved: Bool) {
        self.ok = ok
        self.sessionId = sessionId
        self.requestId = requestId
        self.resolved = resolved
    }
}

public struct SessionSettingsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord

    public init(ok: Bool = true, session: SessionRecord) {
        self.ok = ok
        self.session = session
    }
}

public struct SessionHandoffSummary: Codable, Sendable, Hashable {
    public let summaryMarkdown: String
    public let includedTurns: [Int]
    public let truncated: Bool
    public let byteLength: Int
    public let omittedItemCount: Int

    public init(
        summaryMarkdown: String,
        includedTurns: [Int],
        truncated: Bool,
        byteLength: Int,
        omittedItemCount: Int
    ) {
        self.summaryMarkdown = summaryMarkdown
        self.includedTurns = includedTurns
        self.truncated = truncated
        self.byteLength = byteLength
        self.omittedItemCount = omittedItemCount
    }
}

public struct SessionSwitchProviderResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord
    public let handoffItem: StructuredItem
    public let handoff: SessionHandoffSummary

    public init(
        ok: Bool = true,
        session: SessionRecord,
        handoffItem: StructuredItem,
        handoff: SessionHandoffSummary
    ) {
        self.ok = ok
        self.session = session
        self.handoffItem = handoffItem
        self.handoff = handoff
    }
}

public enum PlanImplementTarget: String, Codable, Sendable, CaseIterable, Hashable {
    case sameSession = "same_session"
    case newSession = "new_session"
}

public struct SessionImplementPlanResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let target: PlanImplementTarget
    public let session: SessionRecord
    public let planItem: StructuredItem
    public let sendResult: SendToSessionResponse

    public init(
        ok: Bool = true,
        target: PlanImplementTarget,
        session: SessionRecord,
        planItem: StructuredItem,
        sendResult: SendToSessionResponse
    ) {
        self.ok = ok
        self.target = target
        self.session = session
        self.planItem = planItem
        self.sendResult = sendResult
    }
}

// MARK: - Multi-Scope Git Diff & 1-Click Git Ship DTOs

public enum GitDiffScope: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case unstaged
    case turn
    case branch

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .unstaged: "Unstaged"
        case .turn: "Turn"
        case .branch: "Branch"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitDiffScope(rawValue: raw) ?? .unstaged
    }
}

public enum GitQuickAction: String, Codable, Sendable, CaseIterable, Hashable {
    case commitPushPr = "commit_push_pr"
    case commitPush = "commit_push"
    case createPr = "create_pr"
    case push
    case pull
    case commit
    case none

    public var displayTitle: String {
        switch self {
        case .commitPushPr: "Commit, Push & PR"
        case .commitPush: "Commit & Push"
        case .createPr: "Create PR"
        case .push: "Push"
        case .pull: "Pull"
        case .commit: "Commit"
        case .none: "Up to Date"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .commitPushPr: "arrow.triangle.pull"
        case .commitPush: "arrow.up.circle.fill"
        case .createPr: "arrow.triangle.pull"
        case .push: "arrow.up.circle"
        case .pull: "arrow.down.circle"
        case .commit: "checkmark.circle"
        case .none: "checkmark.circle"
        }
    }

    public var shipActionKind: GitShipActionKind? {
        switch self {
        case .commitPushPr: .commitPushPr
        case .commitPush: .commitPush
        case .createPr: .createPr
        case .push: .push
        case .pull: .pull
        case .commit: .commit
        case .none: nil
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitQuickAction(rawValue: raw) ?? .none
    }
}

public enum GitShipActionKind: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case commit
    case push
    case commitPush = "commit_push"
    case createPr = "create_pr"
    case commitPushPr = "commit_push_pr"
    case pull

    public var id: String { rawValue }

    public var displayTitle: String {
        switch self {
        case .commit: "Commit"
        case .push: "Push"
        case .commitPush: "Commit & Push"
        case .createPr: "Create PR"
        case .commitPushPr: "Commit, Push & PR"
        case .pull: "Pull"
        }
    }

    public var shortTitle: String {
        switch self {
        case .commit: "Commit"
        case .push: "Push"
        case .commitPush: "Commit+Push"
        case .createPr: "PR"
        case .commitPushPr: "Ship PR"
        case .pull: "Pull"
        }
    }

    public var includesCommit: Bool {
        self == .commit || self == .commitPush || self == .commitPushPr
    }

    public var includesPr: Bool {
        self == .createPr || self == .commitPushPr
    }

    public var sfSymbol: String {
        switch self {
        case .commit: "checkmark.circle"
        case .push: "arrow.up.circle"
        case .commitPush: "arrow.up.circle.fill"
        case .createPr: "arrow.triangle.pull"
        case .commitPushPr: "arrow.triangle.pull"
        case .pull: "arrow.down.circle"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitShipActionKind(rawValue: raw) ?? .commit
    }
}

public enum GitPullRequestState: String, Codable, Sendable, Hashable {
    case open
    case closed
    case merged

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitPullRequestState(rawValue: raw) ?? .open
    }
}

public struct GitShipFileStatus: Codable, Sendable, Hashable, Identifiable {
    public let path: String
    public let status: String
    public let staged: Bool
    public let unstaged: Bool
    public let untracked: Bool

    public var id: String { path }

    public init(path: String, status: String, staged: Bool, unstaged: Bool, untracked: Bool) {
        self.path = path
        self.status = status
        self.staged = staged
        self.unstaged = unstaged
        self.untracked = untracked
    }
}

public struct GitPullRequestInfo: Codable, Sendable, Hashable {
    public let number: Int
    public let url: String
    public let title: String
    public let state: GitPullRequestState
    public let isDraft: Bool

    public init(number: Int, url: String, title: String, state: GitPullRequestState, isDraft: Bool) {
        self.number = number
        self.url = url
        self.title = title
        self.state = state
        self.isDraft = isDraft
    }
}

public struct GitShipStatus: Codable, Sendable, Hashable {
    public let isRepo: Bool
    public let branch: String?
    public let defaultBranch: String
    public let isDefaultBranch: Bool
    public let hasUpstream: Bool
    public let upstreamRef: String?
    public let hasPrimaryRemote: Bool
    public let primaryRemote: String?
    public let dirty: Bool
    public let aheadCount: Int
    public let behindCount: Int
    public let aheadOfDefaultCount: Int
    public let files: [GitShipFileStatus]
    public let pr: GitPullRequestInfo?
    public let prTemplatePath: String?
    public let prTemplate: String?
    public let quickAction: GitQuickAction
    public let quickActionHint: String?

    public init(
        isRepo: Bool,
        branch: String?,
        defaultBranch: String,
        isDefaultBranch: Bool,
        hasUpstream: Bool,
        upstreamRef: String?,
        hasPrimaryRemote: Bool,
        primaryRemote: String?,
        dirty: Bool,
        aheadCount: Int,
        behindCount: Int,
        aheadOfDefaultCount: Int,
        files: [GitShipFileStatus],
        pr: GitPullRequestInfo?,
        prTemplatePath: String?,
        prTemplate: String?,
        quickAction: GitQuickAction,
        quickActionHint: String? = nil
    ) {
        self.isRepo = isRepo
        self.branch = branch
        self.defaultBranch = defaultBranch
        self.isDefaultBranch = isDefaultBranch
        self.hasUpstream = hasUpstream
        self.upstreamRef = upstreamRef
        self.hasPrimaryRemote = hasPrimaryRemote
        self.primaryRemote = primaryRemote
        self.dirty = dirty
        self.aheadCount = aheadCount
        self.behindCount = behindCount
        self.aheadOfDefaultCount = aheadOfDefaultCount
        self.files = files
        self.pr = pr
        self.prTemplatePath = prTemplatePath
        self.prTemplate = prTemplate
        self.quickAction = quickAction
        self.quickActionHint = quickActionHint
    }
}

public struct GitShipActionInput: Codable, Sendable, Hashable {
    public let action: GitShipActionKind
    public let expectedBranch: String?
    public let remote: String?
    public let createFeatureBranch: String?
    public let commitMessage: String?
    public let prTitle: String?
    public let prBody: String?
    public let prDraft: Bool?
    public let prBaseBranch: String?
    public let stageAll: Bool?

    public init(
        action: GitShipActionKind,
        expectedBranch: String? = nil,
        remote: String? = nil,
        createFeatureBranch: String? = nil,
        commitMessage: String? = nil,
        prTitle: String? = nil,
        prBody: String? = nil,
        prDraft: Bool? = nil,
        prBaseBranch: String? = nil,
        stageAll: Bool? = nil
    ) {
        self.action = action
        self.expectedBranch = expectedBranch
        self.remote = remote
        self.createFeatureBranch = createFeatureBranch
        self.commitMessage = commitMessage
        self.prTitle = prTitle
        self.prBody = prBody
        self.prDraft = prDraft
        self.prBaseBranch = prBaseBranch
        self.stageAll = stageAll
    }
}

public enum GitShipProgressPhase: String, Codable, Sendable, CaseIterable, Hashable {
    case branch
    case commit
    case push
    case pr
    case pull

    public var displayName: String {
        switch self {
        case .branch: "Branch"
        case .commit: "Commit"
        case .push: "Push"
        case .pr: "Pull Request"
        case .pull: "Pull"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitShipProgressPhase(rawValue: raw) ?? .commit
    }
}

public enum GitShipProgressStatus: String, Codable, Sendable, Hashable {
    case started
    case completed
    case failed

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitShipProgressStatus(rawValue: raw) ?? .started
    }
}

public struct GitShipProgressEvent: Codable, Sendable, Hashable {
    public let phase: GitShipProgressPhase
    public let status: GitShipProgressStatus
    public let message: String
    public let ts: Double

    public init(phase: GitShipProgressPhase, status: GitShipProgressStatus, message: String, ts: Double) {
        self.phase = phase
        self.status = status
        self.message = message
        self.ts = ts
    }
}

public struct GitShipActionResult: Codable, Sendable, Hashable {
    public let ok: Bool
    public let action: GitShipActionKind
    public let branch: String
    public let createdBranch: String?
    public let commitSha: String?
    public let pushed: Bool?
    public let pulled: Bool?
    public let pr: GitPullRequestInfo?
    public let phases: [GitShipProgressEvent]

    public init(
        ok: Bool,
        action: GitShipActionKind,
        branch: String,
        createdBranch: String? = nil,
        commitSha: String? = nil,
        pushed: Bool? = nil,
        pulled: Bool? = nil,
        pr: GitPullRequestInfo? = nil,
        phases: [GitShipProgressEvent] = []
    ) {
        self.ok = ok
        self.action = action
        self.branch = branch
        self.createdBranch = createdBranch
        self.commitSha = commitSha
        self.pushed = pushed
        self.pulled = pulled
        self.pr = pr
        self.phases = phases
    }
}

public enum GitGeneratedMessageKind: String, Codable, Sendable, Hashable {
    case commit
    case pr

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = GitGeneratedMessageKind(rawValue: raw) ?? .commit
    }
}

public struct GitGeneratedMessageResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let kind: GitGeneratedMessageKind
    public let title: String
    public let body: String
    public let message: String

    public init(
        ok: Bool = true,
        sessionId: String,
        kind: GitGeneratedMessageKind,
        title: String,
        body: String,
        message: String
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.kind = kind
        self.title = title
        self.body = body
        self.message = message
    }
}

public struct SessionGitStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let status: GitShipStatus

    public init(ok: Bool = true, sessionId: String, status: GitShipStatus) {
        self.ok = ok
        self.sessionId = sessionId
        self.status = status
    }
}

public struct SessionGitShipResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let result: GitShipActionResult

    public init(ok: Bool = true, sessionId: String, result: GitShipActionResult) {
        self.ok = ok
        self.sessionId = sessionId
        self.result = result
    }
}

// MARK: - Per-Project Quick Scripts DTOs

public enum ProjectScriptIcon: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case play
    case test
    case lint
    case configure
    case build
    case debug

    public var id: String { rawValue }

    public var sfSymbol: String {
        switch self {
        case .play: "play.fill"
        case .test: "checkmark.shield"
        case .lint: "checklist"
        case .configure: "wrench.and.screwdriver"
        case .build: "hammer"
        case .debug: "ant"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ProjectScriptIcon(rawValue: raw) ?? .play
    }
}

public enum ProjectScriptSource: String, Codable, Sendable, Hashable {
    case vibemuxJson = "vibemux_json"
    case t3Json = "t3_json"
    case packageJson = "package_json"
    case override

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ProjectScriptSource(rawValue: raw) ?? .override
    }
}

public struct ProjectScript: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let command: String
    public let icon: ProjectScriptIcon
    public let source: ProjectScriptSource?
    public let runOnWorktreeCreate: Bool?
    public let async: Bool?
    public let stopOnSettle: Bool?
    public let previewUrl: String?
    public let autoOpenPreview: Bool?

    public init(
        id: String,
        name: String,
        command: String,
        icon: ProjectScriptIcon = .play,
        source: ProjectScriptSource? = nil,
        runOnWorktreeCreate: Bool? = nil,
        async: Bool? = nil,
        stopOnSettle: Bool? = nil,
        previewUrl: String? = nil,
        autoOpenPreview: Bool? = nil
    ) {
        self.id = id
        self.name = name
        self.command = command
        self.icon = icon
        self.source = source
        self.runOnWorktreeCreate = runOnWorktreeCreate
        self.async = async
        self.stopOnSettle = stopOnSettle
        self.previewUrl = previewUrl
        self.autoOpenPreview = autoOpenPreview
    }
}

public struct ProjectScriptsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let projectId: String
    public let scripts: [ProjectScript]

    public init(ok: Bool = true, projectId: String, scripts: [ProjectScript]) {
        self.ok = ok
        self.projectId = projectId
        self.scripts = scripts
    }
}

public struct ProjectScriptRunResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let projectId: String
    public let session: SessionRecord
    public let script: ProjectScript
    public let previewUrl: String?

    public init(
        ok: Bool = true,
        projectId: String,
        session: SessionRecord,
        script: ProjectScript,
        previewUrl: String? = nil
    ) {
        self.ok = ok
        self.projectId = projectId
        self.session = session
        self.script = script
        self.previewUrl = previewUrl
    }
}

// MARK: - Structured & Git Action SSE Stream Events

public struct ApprovalRequestedStreamEvent: Codable, Sendable, Hashable {
    public let sessionId: String
    public let turnId: String
    public let itemId: String
    public let requestId: String
    public let kind: StructuredApprovalKind
    public let prompt: String
    public let reason: String?
    public let options: [StructuredApprovalOption]?
    public let questions: [StructuredUserInputQuestion]?
    public let ts: Double

    public init(
        sessionId: String,
        turnId: String,
        itemId: String,
        requestId: String,
        kind: StructuredApprovalKind,
        prompt: String,
        reason: String? = nil,
        options: [StructuredApprovalOption]? = nil,
        questions: [StructuredUserInputQuestion]? = nil,
        ts: Double
    ) {
        self.sessionId = sessionId
        self.turnId = turnId
        self.itemId = itemId
        self.requestId = requestId
        self.kind = kind
        self.prompt = prompt
        self.reason = reason
        self.options = options
        self.questions = questions
        self.ts = ts
    }
}

public struct ApprovalResolvedStreamEvent: Codable, Sendable, Hashable {
    public let sessionId: String
    public let turnId: String
    public let itemId: String
    public let requestId: String
    public let decision: StructuredApprovalDecision?
    public let answers: [String: [String]]?
    public let ts: Double

    public init(
        sessionId: String,
        turnId: String,
        itemId: String,
        requestId: String,
        decision: StructuredApprovalDecision? = nil,
        answers: [String: [String]]? = nil,
        ts: Double
    ) {
        self.sessionId = sessionId
        self.turnId = turnId
        self.itemId = itemId
        self.requestId = requestId
        self.decision = decision
        self.answers = answers
        self.ts = ts
    }
}

public struct GitActionProgressStreamEvent: Codable, Sendable, Hashable {
    public let sessionId: String
    public let action: GitShipActionKind
    public let phase: GitShipProgressPhase
    public let status: GitShipProgressStatus
    public let message: String
    public let ts: Double

    public init(
        sessionId: String,
        action: GitShipActionKind,
        phase: GitShipProgressPhase,
        status: GitShipProgressStatus,
        message: String,
        ts: Double
    ) {
        self.sessionId = sessionId
        self.action = action
        self.phase = phase
        self.status = status
        self.message = message
        self.ts = ts
    }
}

public enum StructuredStreamEvent: Codable, Sendable, Equatable, Hashable {
    case turnUpsert(sessionId: String, turn: StructuredTurn, ts: Double)
    case itemUpsert(sessionId: String, item: StructuredItem, ts: Double)
    case itemDelta(sessionId: String, turnId: String, itemId: String, field: StructuredDeltaField, delta: String, ts: Double)
    case approvalRequested(ApprovalRequestedStreamEvent)
    case approvalResolved(ApprovalResolvedStreamEvent)
    case usageUpdated(sessionId: String, turnId: String, tokenUsage: StructuredTokenUsage, ts: Double)
    case gitActionProgress(GitActionProgressStreamEvent)

    enum CodingKeys: String, CodingKey {
        case type
        case sessionId
        case turn
        case item
        case turnId
        case itemId
        case field
        case delta
        case tokenUsage
        case ts
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let rawType = try c.decode(String.self, forKey: .type).trimmingCharacters(in: .whitespacesAndNewlines)
        switch rawType {
        case "turn.upsert":
            let sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
            let turn = try c.decode(StructuredTurn.self, forKey: .turn)
            let ts = try c.decodeIfPresent(Double.self, forKey: .ts) ?? 0
            self = .turnUpsert(sessionId: sessionId, turn: turn, ts: ts)
        case "item.upsert":
            let sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
            let item = try c.decode(StructuredItem.self, forKey: .item)
            let ts = try c.decodeIfPresent(Double.self, forKey: .ts) ?? 0
            self = .itemUpsert(sessionId: sessionId, item: item, ts: ts)
        case "item.delta":
            let sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
            let turnId = try c.decodeIfPresent(String.self, forKey: .turnId) ?? ""
            let itemId = try c.decode(String.self, forKey: .itemId)
            let field = try c.decodeIfPresent(StructuredDeltaField.self, forKey: .field) ?? .text
            let delta = try c.decodeIfPresent(String.self, forKey: .delta) ?? ""
            let ts = try c.decodeIfPresent(Double.self, forKey: .ts) ?? 0
            self = .itemDelta(sessionId: sessionId, turnId: turnId, itemId: itemId, field: field, delta: delta, ts: ts)
        case "approval.requested":
            let payload = try ApprovalRequestedStreamEvent(from: decoder)
            self = .approvalRequested(payload)
        case "approval.resolved":
            let payload = try ApprovalResolvedStreamEvent(from: decoder)
            self = .approvalResolved(payload)
        case "usage.updated":
            let sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
            let turnId = try c.decode(String.self, forKey: .turnId)
            let tokenUsage = try c.decode(StructuredTokenUsage.self, forKey: .tokenUsage)
            let ts = try c.decodeIfPresent(Double.self, forKey: .ts) ?? 0
            self = .usageUpdated(sessionId: sessionId, turnId: turnId, tokenUsage: tokenUsage, ts: ts)
        case "git.action.progress":
            let payload = try GitActionProgressStreamEvent(from: decoder)
            self = .gitActionProgress(payload)
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: c,
                debugDescription: "Unknown structured stream event type: \(rawType)"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .turnUpsert(let sessionId, let turn, let ts):
            try c.encode("turn.upsert", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(turn, forKey: .turn)
            try c.encode(ts, forKey: .ts)
        case .itemUpsert(let sessionId, let item, let ts):
            try c.encode("item.upsert", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(item, forKey: .item)
            try c.encode(ts, forKey: .ts)
        case .itemDelta(let sessionId, let turnId, let itemId, let field, let delta, let ts):
            try c.encode("item.delta", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(turnId, forKey: .turnId)
            try c.encode(itemId, forKey: .itemId)
            try c.encode(field, forKey: .field)
            try c.encode(delta, forKey: .delta)
            try c.encode(ts, forKey: .ts)
        case .approvalRequested(let payload):
            try c.encode("approval.requested", forKey: .type)
            try payload.encode(to: encoder)
        case .approvalResolved(let payload):
            try c.encode("approval.resolved", forKey: .type)
            try payload.encode(to: encoder)
        case .usageUpdated(let sessionId, let turnId, let tokenUsage, let ts):
            try c.encode("usage.updated", forKey: .type)
            try c.encode(sessionId, forKey: .sessionId)
            try c.encode(turnId, forKey: .turnId)
            try c.encode(tokenUsage, forKey: .tokenUsage)
            try c.encode(ts, forKey: .ts)
        case .gitActionProgress(let payload):
            try c.encode("git.action.progress", forKey: .type)
            try payload.encode(to: encoder)
        }
    }
}

// MARK: - Wave 2B: Agent Status, Inline Approvals, Peek, Diff Files & Voice Engine Models

public enum AgentRunState: String, Codable, Sendable, CaseIterable, Hashable {
    case idle
    case working
    case done
    case blocked
    case error

    public var sortPriority: Int {
        switch self {
        case .blocked: 0
        case .error: 1
        case .working: 2
        case .done: 3
        case .idle: 4
        }
    }

    public var label: String {
        switch self {
        case .idle: "Idle"
        case .working: "Working"
        case .done: "Done"
        case .blocked: "Blocked"
        case .error: "Error"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .blocked: "exclamationmark.bubble.fill"
        case .error: "xmark.octagon.fill"
        case .working: "bolt.fill"
        case .done: "checkmark.circle.fill"
        case .idle: "circle"
        }
    }

    public var needsAttention: Bool {
        self == .blocked || self == .error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        let raw = try c.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = AgentRunState(rawValue: raw) ?? .idle
    }
}

public enum AgentBlockedKind: String, Codable, Sendable, CaseIterable, Hashable {
    case permission
    case question
    case auth

    public var displayName: String {
        switch self {
        case .permission: "Permission"
        case .question: "Question"
        case .auth: "Auth"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .permission: "hand.raised.fill"
        case .question: "questionmark.bubble.fill"
        case .auth: "key.fill"
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        let raw = try c.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = AgentBlockedKind(rawValue: raw) ?? .permission
    }
}

public struct AgentStatusSnapshot: Codable, Sendable, Hashable, Identifiable {
    public let sessionId: String
    public let projectId: String?
    public let state: AgentRunState
    public let kind: AgentBlockedKind?
    public let progress: Double?
    public let app: String
    public let title: String
    public let msg: String
    public let turn: Int
    public let reported: Bool
    public let source: String
    public let updatedAt: Double

    public var id: String { sessionId }

    public init(
        sessionId: String,
        projectId: String? = nil,
        state: AgentRunState,
        kind: AgentBlockedKind? = nil,
        progress: Double? = nil,
        app: String = "",
        title: String = "",
        msg: String = "",
        turn: Int = 0,
        reported: Bool = false,
        source: String = "default",
        updatedAt: Double = 0
    ) {
        self.sessionId = sessionId
        self.projectId = projectId
        self.state = state
        self.kind = kind
        self.progress = progress
        self.app = app
        self.title = title
        self.msg = msg
        self.turn = turn
        self.reported = reported
        self.source = source
        self.updatedAt = updatedAt
    }

    private enum CodingKeys: String, CodingKey {
        case sessionId, projectId, state, kind, progress, app, title, msg, turn, reported, source, updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId)
        self.state = try c.decodeIfPresent(AgentRunState.self, forKey: .state) ?? .idle
        self.kind = try c.decodeIfPresent(AgentBlockedKind.self, forKey: .kind)
        self.progress = try c.decodeIfPresent(Double.self, forKey: .progress)
        self.app = try c.decodeIfPresent(String.self, forKey: .app) ?? ""
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.msg = try c.decodeIfPresent(String.self, forKey: .msg) ?? ""
        self.turn = try c.decodeIfPresent(Int.self, forKey: .turn) ?? 0
        self.reported = try c.decodeIfPresent(Bool.self, forKey: .reported) ?? false
        self.source = try c.decodeIfPresent(String.self, forKey: .source) ?? "default"
        self.updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? 0
    }

    public static func sortBlockedFirst(_ items: [AgentStatusSnapshot]) -> [AgentStatusSnapshot] {
        items.sorted { lhs, rhs in
            if lhs.state.sortPriority != rhs.state.sortPriority {
                return lhs.state.sortPriority < rhs.state.sortPriority
            }
            if lhs.updatedAt != rhs.updatedAt {
                return lhs.updatedAt > rhs.updatedAt
            }
            return lhs.sessionId < rhs.sessionId
        }
    }
}

public struct AgentStatusesResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let agents: [AgentStatusSnapshot]

    public init(ok: Bool = true, agents: [AgentStatusSnapshot]) {
        self.ok = ok
        self.agents = agents
    }

    private enum CodingKeys: String, CodingKey {
        case ok, agents
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.agents = try c.decodeIfPresent([AgentStatusSnapshot].self, forKey: .agents) ?? []
    }
}

public struct PendingApprovalItem: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let sessionId: String
    public let projectId: String
    public let source: String
    public let kind: AgentBlockedKind
    public let title: String
    public let message: String
    public let toolName: String?
    public let commandPreview: String?
    public let options: [String]?
    public let requestId: String?
    public let createdAt: Double

    public init(
        id: String,
        sessionId: String,
        projectId: String = "",
        source: String = "osc7501",
        kind: AgentBlockedKind = .permission,
        title: String,
        message: String,
        toolName: String? = nil,
        commandPreview: String? = nil,
        options: [String]? = nil,
        requestId: String? = nil,
        createdAt: Double = 0
    ) {
        self.id = id
        self.sessionId = sessionId
        self.projectId = projectId
        self.source = source
        self.kind = kind
        self.title = title
        self.message = message
        self.toolName = toolName
        self.commandPreview = commandPreview
        self.options = options
        self.requestId = requestId
        self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey {
        case id, sessionId, projectId, source, kind, title, message, toolName, commandPreview, options, requestId, createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId) ?? ""
        self.source = try c.decodeIfPresent(String.self, forKey: .source) ?? "osc7501"
        self.kind = try c.decodeIfPresent(AgentBlockedKind.self, forKey: .kind) ?? .permission
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? "Approval Needed"
        self.message = try c.decodeIfPresent(String.self, forKey: .message) ?? ""
        self.toolName = try c.decodeIfPresent(String.self, forKey: .toolName)
        self.commandPreview = try c.decodeIfPresent(String.self, forKey: .commandPreview)
        self.options = try c.decodeIfPresent([String].self, forKey: .options)
        self.requestId = try c.decodeIfPresent(String.self, forKey: .requestId)
        self.createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
    }
}

public struct PendingApprovalsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let approvals: [PendingApprovalItem]

    public init(ok: Bool = true, approvals: [PendingApprovalItem]) {
        self.ok = ok
        self.approvals = approvals
    }

    private enum CodingKeys: String, CodingKey {
        case ok, approvals
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.approvals = try c.decodeIfPresent([PendingApprovalItem].self, forKey: .approvals) ?? []
    }
}

public enum ApprovalResponseDecision: String, Codable, Sendable, Hashable {
    case approve
    case deny
    case answer
}

public struct ApprovalRespondResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let approvalId: String?
    public let decision: ApprovalResponseDecision
    public let dispatchedTo: String?
    public let resolved: Bool

    public init(
        ok: Bool = true,
        sessionId: String,
        approvalId: String? = nil,
        decision: ApprovalResponseDecision,
        dispatchedTo: String? = nil,
        resolved: Bool = true
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.approvalId = approvalId
        self.decision = decision
        self.dispatchedTo = dispatchedTo
        self.resolved = resolved
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, approvalId, decision, dispatchedTo, resolved
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
        self.approvalId = try c.decodeIfPresent(String.self, forKey: .approvalId)
        self.decision = try c.decodeIfPresent(ApprovalResponseDecision.self, forKey: .decision) ?? .approve
        self.dispatchedTo = try c.decodeIfPresent(String.self, forKey: .dispatchedTo)
        self.resolved = try c.decodeIfPresent(Bool.self, forKey: .resolved) ?? true
    }
}

public struct AgentPeekResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let status: AgentStatusSnapshot
    public let output: String
    public let pendingApprovals: [PendingApprovalItem]

    public init(
        ok: Bool = true,
        sessionId: String,
        status: AgentStatusSnapshot,
        output: String,
        pendingApprovals: [PendingApprovalItem] = []
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.status = status
        self.output = output
        self.pendingApprovals = pendingApprovals
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, status, output, pendingApprovals
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.status = try c.decode(AgentStatusSnapshot.self, forKey: .status)
        self.output = try c.decodeIfPresent(String.self, forKey: .output) ?? ""
        self.pendingApprovals = try c.decodeIfPresent([PendingApprovalItem].self, forKey: .pendingApprovals) ?? []
    }
}

public struct AgentPutResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let turn: Int
    public let sent: Bool
    public let from: String?

    public init(ok: Bool = true, sessionId: String, turn: Int = 0, sent: Bool = true, from: String? = nil) {
        self.ok = ok
        self.sessionId = sessionId
        self.turn = turn
        self.sent = sent
        self.from = from
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, turn, sent, from
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId) ?? ""
        self.turn = try c.decodeIfPresent(Int.self, forKey: .turn) ?? 0
        self.sent = try c.decodeIfPresent(Bool.self, forKey: .sent) ?? true
        self.from = try c.decodeIfPresent(String.self, forKey: .from)
    }
}

public enum DiffFileActionKind: String, Codable, Sendable, Hashable {
    case stage
    case unstage
    case revert
}

public struct DiffReviewFile: Codable, Sendable, Hashable, Identifiable {
    public let path: String
    public let status: String
    public let staged: Bool
    public let unstaged: Bool
    public let additions: Int
    public let deletions: Int
    public let binary: Bool
    public let truncated: Bool
    public let diff: String
    public let hunks: [String]

    public var id: String { path }

    public var fileName: String {
        (path as NSString).lastPathComponent
    }

    public var directoryPath: String {
        let dir = (path as NSString).deletingLastPathComponent
        return dir == "." ? "" : dir
    }

    public init(
        path: String,
        status: String = "modified",
        staged: Bool = false,
        unstaged: Bool = true,
        additions: Int = 0,
        deletions: Int = 0,
        binary: Bool = false,
        truncated: Bool = false,
        diff: String = "",
        hunks: [String] = []
    ) {
        self.path = path
        self.status = status
        self.staged = staged
        self.unstaged = unstaged
        self.additions = additions
        self.deletions = deletions
        self.binary = binary
        self.truncated = truncated
        self.diff = diff
        self.hunks = hunks
    }

    private enum CodingKeys: String, CodingKey {
        case path, status, staged, unstaged, additions, deletions, binary, truncated, diff, hunks
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.path = try c.decode(String.self, forKey: .path)
        self.status = try c.decodeIfPresent(String.self, forKey: .status) ?? "modified"
        self.staged = try c.decodeIfPresent(Bool.self, forKey: .staged) ?? false
        self.unstaged = try c.decodeIfPresent(Bool.self, forKey: .unstaged) ?? false
        self.additions = try c.decodeIfPresent(Int.self, forKey: .additions) ?? 0
        self.deletions = try c.decodeIfPresent(Int.self, forKey: .deletions) ?? 0
        self.binary = try c.decodeIfPresent(Bool.self, forKey: .binary) ?? false
        self.truncated = try c.decodeIfPresent(Bool.self, forKey: .truncated) ?? false
        self.diff = try c.decodeIfPresent(String.self, forKey: .diff) ?? ""
        self.hunks = try c.decodeIfPresent([String].self, forKey: .hunks) ?? []
    }
}

public struct ProjectDiffFilesResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let projectId: String?
    public let isRepo: Bool
    public let branch: String
    public let files: [DiffReviewFile]

    public init(
        ok: Bool = true,
        projectId: String? = nil,
        isRepo: Bool = true,
        branch: String = "",
        files: [DiffReviewFile] = []
    ) {
        self.ok = ok
        self.projectId = projectId
        self.isRepo = isRepo
        self.branch = branch
        self.files = files
    }

    private enum CodingKeys: String, CodingKey {
        case ok, projectId, isRepo, branch, files
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId)
        self.isRepo = try c.decodeIfPresent(Bool.self, forKey: .isRepo) ?? false
        self.branch = try c.decodeIfPresent(String.self, forKey: .branch) ?? ""
        self.files = try c.decodeIfPresent([DiffReviewFile].self, forKey: .files) ?? []
    }
}

public struct DiffFileActionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let path: String
    public let action: DiffFileActionKind
    public let files: [DiffReviewFile]

    public init(ok: Bool = true, path: String, action: DiffFileActionKind, files: [DiffReviewFile]) {
        self.ok = ok
        self.path = path
        self.action = action
        self.files = files
    }

    private enum CodingKeys: String, CodingKey {
        case ok, path, action, files
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.path = try c.decodeIfPresent(String.self, forKey: .path) ?? ""
        self.action = try c.decodeIfPresent(DiffFileActionKind.self, forKey: .action) ?? .stage
        self.files = try c.decodeIfPresent([DiffReviewFile].self, forKey: .files) ?? []
    }
}

public struct CheckpointRestoreResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String?
    public let checkpointId: String?
    public let restored: Bool
    public let message: String?

    public init(
        ok: Bool = true,
        sessionId: String? = nil,
        checkpointId: String? = nil,
        restored: Bool = true,
        message: String? = nil
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.checkpointId = checkpointId
        self.restored = restored
        self.message = message
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, checkpointId, restored, message
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decodeIfPresent(String.self, forKey: .sessionId)
        self.checkpointId = try c.decodeIfPresent(String.self, forKey: .checkpointId)
        self.restored = try c.decodeIfPresent(Bool.self, forKey: .restored) ?? true
        self.message = try c.decodeIfPresent(String.self, forKey: .message)
    }
}

public enum VoiceEngineMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case native
    case hexLocal = "hex-local"
    case bluebox

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .native: "Native Apple Speech"
        case .hexLocal: "Local Hex (Metal)"
        case .bluebox: "Bluebox"
        }
    }

    public var shortLabel: String {
        switch self {
        case .native: "Native"
        case .hexLocal: "Hex Metal"
        case .bluebox: "Bluebox"
        }
    }

    public var sfSymbol: String {
        switch self {
        case .native: "waveform"
        case .hexLocal: "cpu"
        case .bluebox: "server.rack"
        }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        let raw = try c.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = VoiceEngineMode(rawValue: raw) ?? .native
    }
}

public struct VoiceCleanupRule: Codable, Sendable, Hashable, Identifiable {
    public let find: String
    public let replace: String
    public let scope: String?

    public var id: String { "\(scope ?? "*")|\(find)|\(replace)" }

    public init(find: String, replace: String, scope: String? = nil) {
        self.find = find
        self.replace = replace
        self.scope = scope
    }
}

public struct VoiceConfigSnapshot: Codable, Sendable, Hashable {
    public let ok: Bool
    public let engine: VoiceEngineMode
    public let model: String
    public let vocabulary: [String]
    public let cleanupRules: [VoiceCleanupRule]
    public let hexAvailable: Bool
    public let hexPath: String?
    public let blueboxUrl: String?

    public static let `default` = VoiceConfigSnapshot(
        ok: true,
        engine: .native,
        model: "whisper-large-v3-turbo",
        vocabulary: ["vibemux", "SwiftUI", "SwiftTerm", "TypeScript", "Xcode"],
        cleanupRules: [],
        hexAvailable: false,
        hexPath: nil,
        blueboxUrl: nil
    )

    public init(
        ok: Bool = true,
        engine: VoiceEngineMode = .native,
        model: String = "whisper-large-v3-turbo",
        vocabulary: [String] = [],
        cleanupRules: [VoiceCleanupRule] = [],
        hexAvailable: Bool = false,
        hexPath: String? = nil,
        blueboxUrl: String? = nil
    ) {
        self.ok = ok
        self.engine = engine
        self.model = model
        self.vocabulary = vocabulary
        self.cleanupRules = cleanupRules
        self.hexAvailable = hexAvailable
        self.hexPath = hexPath
        self.blueboxUrl = blueboxUrl
    }

    private enum CodingKeys: String, CodingKey {
        case ok, engine, model, vocabulary, cleanupRules, hexAvailable, hexPath, blueboxUrl
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.engine = try c.decodeIfPresent(VoiceEngineMode.self, forKey: .engine) ?? .native
        self.model = try c.decodeIfPresent(String.self, forKey: .model) ?? "whisper-large-v3-turbo"
        self.vocabulary = try c.decodeIfPresent([String].self, forKey: .vocabulary) ?? []
        self.cleanupRules = try c.decodeIfPresent([VoiceCleanupRule].self, forKey: .cleanupRules) ?? []
        self.hexAvailable = try c.decodeIfPresent(Bool.self, forKey: .hexAvailable) ?? false
        self.hexPath = try c.decodeIfPresent(String.self, forKey: .hexPath)
        self.blueboxUrl = try c.decodeIfPresent(String.self, forKey: .blueboxUrl)
    }

    /// Applies custom cleanup rules (respecting optional scope) and coding vocabulary casing locally.
    public func applyTextPipeline(to rawText: String, appOrProject: String = "") -> String {
        var out = rawText
        let scopeLower = appOrProject.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        for rule in cleanupRules {
            guard !rule.find.isEmpty else { continue }
            let ruleScope = rule.scope?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? ""
            if !ruleScope.isEmpty && scopeLower != ruleScope && !scopeLower.contains(ruleScope) {
                continue
            }
            let escaped = NSRegularExpression.escapedPattern(for: rule.find)
            if let regex = try? NSRegularExpression(pattern: escaped, options: [.caseInsensitive]) {
                let range = NSRange(out.startIndex ..< out.endIndex, in: out)
                let escapedReplacement = NSRegularExpression.escapedTemplate(for: rule.replace)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: escapedReplacement)
            }
        }

        for term in vocabulary {
            let trimmed = term.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            let escaped = NSRegularExpression.escapedPattern(for: trimmed)
            let pattern = "(?<![A-Za-z0-9_])\(escaped)(?![A-Za-z0-9_])"
            if let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) {
                let range = NSRange(out.startIndex ..< out.endIndex, in: out)
                let escapedReplacement = NSRegularExpression.escapedTemplate(for: trimmed)
                out = regex.stringByReplacingMatches(in: out, options: [], range: range, withTemplate: escapedReplacement)
            }
        }

        return out.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

public struct VoiceHistoryEntry: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let text: String
    public let rawText: String
    public let engine: String
    public let appOrProject: String
    public let durationMs: Double
    public let createdAt: Double

    public init(
        id: String,
        text: String,
        rawText: String,
        engine: String = "native",
        appOrProject: String = "",
        durationMs: Double = 0,
        createdAt: Double = 0
    ) {
        self.id = id
        self.text = text
        self.rawText = rawText
        self.engine = engine
        self.appOrProject = appOrProject
        self.durationMs = durationMs
        self.createdAt = createdAt
    }

    private enum CodingKeys: String, CodingKey {
        case id, text, rawText, engine, appOrProject, durationMs, createdAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        self.rawText = try c.decodeIfPresent(String.self, forKey: .rawText) ?? self.text
        self.engine = try c.decodeIfPresent(String.self, forKey: .engine) ?? "native"
        self.appOrProject = try c.decodeIfPresent(String.self, forKey: .appOrProject) ?? ""
        self.durationMs = try c.decodeIfPresent(Double.self, forKey: .durationMs) ?? 0
        self.createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
    }
}

public struct VoiceHistoryListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let history: [VoiceHistoryEntry]

    public init(ok: Bool = true, history: [VoiceHistoryEntry] = []) {
        self.ok = ok
        self.history = history
    }

    private enum CodingKeys: String, CodingKey {
        case ok, history
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.history = try c.decodeIfPresent([VoiceHistoryEntry].self, forKey: .history) ?? []
    }
}

public struct VoiceHistoryRecordResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let entry: VoiceHistoryEntry

    public init(ok: Bool = true, entry: VoiceHistoryEntry) {
        self.ok = ok
        self.entry = entry
    }
}

public struct DaemonVoiceTranscribeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let text: String
    public let rawText: String?
    public let engine: String?
    public let durationMs: Double?
    public let isFinal: Bool

    public init(
        ok: Bool = true,
        text: String,
        rawText: String? = nil,
        engine: String? = nil,
        durationMs: Double? = nil,
        isFinal: Bool = true
    ) {
        self.ok = ok
        self.text = text
        self.rawText = rawText
        self.engine = engine
        self.durationMs = durationMs
        self.isFinal = isFinal
    }

    private enum CodingKeys: String, CodingKey {
        case ok, text, rawText, engine, durationMs, isFinal
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        self.rawText = try c.decodeIfPresent(String.self, forKey: .rawText)
        self.engine = try c.decodeIfPresent(String.self, forKey: .engine)
        self.durationMs = try c.decodeIfPresent(Double.self, forKey: .durationMs)
        self.isFinal = try c.decodeIfPresent(Bool.self, forKey: .isFinal) ?? true
    }
}
