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
        case .clean: "sparkles.rectangle.stack"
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
        modelConnectionId: String? = nil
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
        audit: [AuditRecord]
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
    public let fromTurn: Int?
    public let toTurn: Int?
    public let files: [DiffFileStat]
    public let patch: String
    public let truncated: Bool

    public init(
        sessionId: String,
        fromTurn: Int?,
        toTurn: Int?,
        files: [DiffFileStat],
        patch: String,
        truncated: Bool
    ) {
        self.sessionId = sessionId
        self.fromTurn = fromTurn
        self.toTurn = toTurn
        self.files = files
        self.patch = patch
        self.truncated = truncated
    }
}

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

    public init(
        ok: Bool,
        service: String,
        version: String,
        pid: Int,
        uptimeMs: Double,
        tls: Bool? = nil,
        tlsFingerprintSha256: String? = nil
    ) {
        self.ok = ok
        self.service = service
        self.version = version
        self.pid = pid
        self.uptimeMs = uptimeMs
        self.tls = tls
        self.tlsFingerprintSha256 = tlsFingerprintSha256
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

public struct SendToSessionResponse: Codable, Sendable {
    public let routedToSessionId: String?
    public let dispatchedTask: BridgeTaskRecord?
    public let queuedPrompt: QueuedPromptRecord?
    public let queued: Bool?
    public let sent: Bool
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

public struct RollbackSessionResponse: Codable, Sendable {
    public let sessionId: String
    public let rolledBackToTurn: Int
    public let checkpoint: SessionCheckpointRecord?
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
        case .antigravity: "sparkles"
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
        case .auto: "sparkles"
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
        leaseTtlMs: Double = 15_000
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
