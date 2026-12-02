import Foundation

// MARK: - Core Enums (matching @vibemux/core & @vibemux/daemon)

public enum HarnessId: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case claude
    case codex
    case agy
    case shell
    case docker

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .claude: "Claude"
        case .codex: "Codex"
        case .agy: "Antigravity"
        case .shell: "Shell"
        case .docker: "Docker"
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
}

public enum VerifyTarget: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case quick
    case check
    case ios
    case android
    case browser

    public var id: String { rawValue }
}

public enum Osc7501State: String, Codable, Sendable, CaseIterable, Hashable {
    case idle
    case working
    case blocked
    case done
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

    public var id: String { rawValue }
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

    public init(
        id: String,
        name: String,
        rootPath: String,
        rootSessionId: String,
        defaultBranch: String,
        autoMerge: Bool,
        createdAt: Double,
        activeSessions: Int
    ) {
        self.id = id
        self.name = name
        self.rootPath = rootPath
        self.rootSessionId = rootSessionId
        self.defaultBranch = defaultBranch
        self.autoMerge = autoMerge
        self.createdAt = createdAt
        self.activeSessions = activeSessions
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

    public var isRoot: Bool {
        parentId.isEmpty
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
        queuedPrompts: [QueuedPromptRecord]
    ) {
        self.id = id
        self.projectId = projectId
        self.parentId = parentId
        self.rootId = rootId
        self.harness = harness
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

    public init(
        id: String,
        name: String,
        kind: NodeDisplayKind,
        endpoint: String,
        online: Bool,
        capabilities: [String],
        allowedCapabilities: [String]? = nil,
        lastSeenAt: Double
    ) {
        self.id = id
        self.name = name
        self.kind = kind
        self.endpoint = endpoint
        self.online = online
        self.capabilities = capabilities
        self.allowedCapabilities = allowedCapabilities
        self.lastSeenAt = lastSeenAt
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

public struct PairingNetworkInfo: Codable, Sendable, Hashable {
    public let preferredKind: PairingNetworkKind
    public let baseUrl: String
    public let tailscaleIp: String?
    public let tailscaleIpv6: String?
    public let lanIp: String?
    public let loopbackUrl: String

    public init(
        preferredKind: PairingNetworkKind,
        baseUrl: String,
        tailscaleIp: String? = nil,
        tailscaleIpv6: String? = nil,
        lanIp: String? = nil,
        loopbackUrl: String
    ) {
        self.preferredKind = preferredKind
        self.baseUrl = baseUrl
        self.tailscaleIp = tailscaleIp
        self.tailscaleIpv6 = tailscaleIpv6
        self.lanIp = lanIp
        self.loopbackUrl = loopbackUrl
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

    public init(
        url: String,
        fragmentUrl: String,
        code: String,
        expiresAt: Double,
        qrSvg: String,
        qrAscii: String,
        network: PairingNetworkInfo
    ) {
        self.url = url
        self.fragmentUrl = fragmentUrl
        self.code = code
        self.expiresAt = expiresAt
        self.qrSvg = qrSvg
        self.qrAscii = qrAscii
        self.network = network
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
        }
    }
}

public struct PairingFragmentPayload: Codable, Sendable, Equatable {
    public let url: String
    public let code: String

    public init(url: String, code: String) {
        self.url = url
        self.code = code
    }

    /// Decodes a `#pair=<base64url>` link, `vibemux://pair?...` deep link, fragment, or raw base64url token.
    public static func decode(from rawInput: String) throws -> PairingFragmentPayload {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw PairingFragmentError.missingFragment
        }

        // Support native custom scheme deep links:
        //   vibemux://pair?url=http://10.0.0.243:4390&code=VBM-...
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
                return try validate(url: directURL, code: directCode)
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

        return try validate(url: decoded.url, code: decoded.code)
    }

    private static func validate(url rawURL: String, code rawCode: String) throws -> PairingFragmentPayload {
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

        let normalizedURL = cleanURL.hasSuffix("/") ? String(cleanURL.dropLast()) : cleanURL
        return PairingFragmentPayload(url: normalizedURL, code: cleanCode)
    }
}

// MARK: - API Response Wrappers

public struct HealthResponse: Codable, Sendable, Equatable {
    public let ok: Bool
    public let service: String
    public let version: String
    public let pid: Int
    public let uptimeMs: Double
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

    public var id: String {
        "\(role)-\(timestamp ?? 0)-\(text.prefix(32).hashValue)"
    }

    public var isUser: Bool {
        role.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "user"
    }

    public init(role: String, text: String, timestamp: Double? = nil) {
        self.role = role
        self.text = text
        self.timestamp = timestamp
    }
}

public struct DiscoveredChatDetail: Codable, Sendable, Hashable {
    public let summary: DiscoveredChatSummary
    public let messages: [DiscoveredChatMessage]
    public let truncated: Bool

    public init(summary: DiscoveredChatSummary, messages: [DiscoveredChatMessage], truncated: Bool = false) {
        self.summary = summary
        self.messages = messages
        self.truncated = truncated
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
