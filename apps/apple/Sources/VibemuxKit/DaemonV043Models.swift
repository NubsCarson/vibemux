import Foundation

// MARK: - Prompt Cache Countdown & Cold-Rebuild Tracker (v0.4.3)

public enum PromptCacheState: String, Codable, Sendable, Hashable, CaseIterable {
    case warm
    case cooling
    case cold
    case unknown

    public var displayName: String {
        switch self {
        case .warm: "Warm"
        case .cooling: "Cooling"
        case .cold: "Cold"
        case .unknown: "Cache"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = PromptCacheState(rawValue: raw) ?? .unknown
    }
}

public struct PromptCacheStatus: Codable, Sendable, Hashable {
    public let state: PromptCacheState
    public let ttlMs: Double
    public let remainingMs: Double
    public let remainingSec: Double
    public let expiresAt: Double?
    public let lastActivityAt: Double?
    public let coolingThresholdMs: Double
    public let estimatedContextTokens: Int
    public let coldRebuildWarning: String?
    public let estimatedColdCostUsd: Double?

    public init(
        state: PromptCacheState,
        ttlMs: Double = 300_000,
        remainingMs: Double = 0,
        remainingSec: Double = 0,
        expiresAt: Double? = nil,
        lastActivityAt: Double? = nil,
        coolingThresholdMs: Double = 120_000,
        estimatedContextTokens: Int = 0,
        coldRebuildWarning: String? = nil,
        estimatedColdCostUsd: Double? = nil
    ) {
        self.state = state
        self.ttlMs = ttlMs
        self.remainingMs = remainingMs
        self.remainingSec = remainingSec
        self.expiresAt = expiresAt
        self.lastActivityAt = lastActivityAt
        self.coolingThresholdMs = coolingThresholdMs
        self.estimatedContextTokens = estimatedContextTokens
        self.coldRebuildWarning = coldRebuildWarning
        self.estimatedColdCostUsd = estimatedColdCostUsd
    }

    private enum CodingKeys: String, CodingKey {
        case state
        case ttlMs
        case remainingMs
        case remainingSec
        case expiresAt
        case lastActivityAt
        case coolingThresholdMs
        case estimatedContextTokens
        case coldRebuildWarning
        case estimatedColdCostUsd
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.state = try c.decodeIfPresent(PromptCacheState.self, forKey: .state) ?? .unknown
        self.ttlMs = try c.decodeIfPresent(Double.self, forKey: .ttlMs) ?? 300_000
        let remMs = try c.decodeIfPresent(Double.self, forKey: .remainingMs) ?? 0
        self.remainingMs = remMs
        self.remainingSec = try c.decodeIfPresent(Double.self, forKey: .remainingSec) ?? (remMs / 1000.0)
        self.expiresAt = try c.decodeIfPresent(Double.self, forKey: .expiresAt)
        self.lastActivityAt = try c.decodeIfPresent(Double.self, forKey: .lastActivityAt)
        self.coolingThresholdMs = try c.decodeIfPresent(Double.self, forKey: .coolingThresholdMs) ?? 120_000
        self.estimatedContextTokens = try c.decodeIfPresent(Int.self, forKey: .estimatedContextTokens) ?? 0
        self.coldRebuildWarning = try c.decodeIfPresent(String.self, forKey: .coldRebuildWarning)
        self.estimatedColdCostUsd = try c.decodeIfPresent(Double.self, forKey: .estimatedColdCostUsd)
    }

    /// Computes live remaining milliseconds relative to `nowMs`, using `expiresAt` when available.
    public func liveRemainingMs(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> Double {
        if let expiresAt {
            return max(0, expiresAt - nowMs)
        }
        return max(0, remainingMs)
    }

    /// Computes live cache state (`warm` / `cooling` / `cold` / `unknown`) at `nowMs`.
    public func liveState(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> PromptCacheState {
        if state == .unknown && expiresAt == nil {
            return .unknown
        }
        let rem = liveRemainingMs(nowMs: nowMs)
        if rem <= 0 {
            return .cold
        }
        let threshold = coolingThresholdMs > 0 ? coolingThresholdMs : 120_000
        return rem < threshold ? .cooling : .warm
    }

    public func countdownLabel(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> String {
        let currentState = liveState(nowMs: nowMs)
        if currentState == .unknown { return "Cache" }
        let remSec = Int(ceil(liveRemainingMs(nowMs: nowMs) / 1000.0))
        if remSec <= 0 {
            return "Cold"
        }
        let mins = remSec / 60
        let secs = remSec % 60
        return String(format: "%d:%02d", mins, secs)
    }

    public var formattedColdCost: String? {
        guard let cost = estimatedColdCostUsd, cost > 0 else { return nil }
        return String(format: "~$%.2f", cost)
    }
}

// MARK: - Auto-Detected Dev Servers (v0.4.3)

public struct DevServerEntry: Codable, Sendable, Hashable, Identifiable {
    public let port: Int
    public let url: String
    public let tailscaleUrl: String?
    public let proxyPath: String?
    public let command: String
    public let pid: Int

    public var id: String { "\(port)-\(pid)" }

    public init(
        port: Int,
        url: String,
        tailscaleUrl: String? = nil,
        proxyPath: String? = nil,
        command: String = "",
        pid: Int = 0
    ) {
        self.port = port
        self.url = url
        self.tailscaleUrl = tailscaleUrl
        self.proxyPath = proxyPath
        self.command = command
        self.pid = pid
    }

    private enum CodingKeys: String, CodingKey {
        case port, url, tailscaleUrl, proxyPath, command, pid
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.port = try c.decode(Int.self, forKey: .port)
        self.url = try c.decodeIfPresent(String.self, forKey: .url) ?? "http://127.0.0.1:\(self.port)"
        self.tailscaleUrl = try c.decodeIfPresent(String.self, forKey: .tailscaleUrl)
        self.proxyPath = try c.decodeIfPresent(String.self, forKey: .proxyPath)
        self.command = try c.decodeIfPresent(String.self, forKey: .command) ?? ""
        self.pid = try c.decodeIfPresent(Int.self, forKey: .pid) ?? 0
    }

    /// Preferred URL for opening from this client (prefers Tailscale URL when connected remotely, local URL on loopback).
    public func preferredOpenURL(daemonBaseURL: String) -> String {
        if !DaemonConnectionConfig.isLoopbackURL(daemonBaseURL),
           let ts = tailscaleUrl?.trimmingCharacters(in: .whitespacesAndNewlines),
           !ts.isEmpty
        {
            return ts
        }
        return url
    }

    public var shortCommandLabel: String {
        let base = command.split(separator: " ").first.map(String.init) ?? command
        let leaf = (base as NSString).lastPathComponent
        return leaf.isEmpty ? ":\(port)" : leaf
    }
}

public struct SessionDevServersResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let devServers: [DevServerEntry]

    public init(ok: Bool = true, sessionId: String, devServers: [DevServerEntry] = []) {
        self.ok = ok
        self.sessionId = sessionId
        self.devServers = devServers
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, devServers
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.devServers = try c.decodeIfPresent([DevServerEntry].self, forKey: .devServers) ?? []
    }
}

// MARK: - Always-Resume Watchdog (v0.4.3)

public enum AlwaysResumeRunStatus: String, Codable, Sendable, Hashable, CaseIterable {
    case idle
    case watching
    case scheduled
    case resuming
    case exhausted

    public var displayName: String {
        switch self {
        case .idle: "Idle"
        case .watching: "Watching"
        case .scheduled: "Scheduled"
        case .resuming: "Resuming"
        case .exhausted: "Exhausted"
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = AlwaysResumeRunStatus(rawValue: raw) ?? .idle
    }
}

public struct AlwaysResumeState: Codable, Sendable, Hashable {
    public let enabled: Bool
    public let status: AlwaysResumeRunStatus
    public let reason: String?
    public let nextAttemptAt: Double?
    public let attempts: Int
    public let maxAttempts: Int
    public let lastTriggerAt: Double?
    public let lastResumedAt: Double?

    public init(
        enabled: Bool = false,
        status: AlwaysResumeRunStatus = .idle,
        reason: String? = nil,
        nextAttemptAt: Double? = nil,
        attempts: Int = 0,
        maxAttempts: Int = 5,
        lastTriggerAt: Double? = nil,
        lastResumedAt: Double? = nil
    ) {
        self.enabled = enabled
        self.status = status
        self.reason = reason
        self.nextAttemptAt = nextAttemptAt
        self.attempts = attempts
        self.maxAttempts = maxAttempts
        self.lastTriggerAt = lastTriggerAt
        self.lastResumedAt = lastResumedAt
    }

    private enum CodingKeys: String, CodingKey {
        case enabled, status, reason, nextAttemptAt, attempts, maxAttempts, lastTriggerAt, lastResumedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? false
        self.status = try c.decodeIfPresent(AlwaysResumeRunStatus.self, forKey: .status) ?? .idle
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
        self.nextAttemptAt = try c.decodeIfPresent(Double.self, forKey: .nextAttemptAt)
        self.attempts = try c.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        self.maxAttempts = try c.decodeIfPresent(Int.self, forKey: .maxAttempts) ?? 5
        self.lastTriggerAt = try c.decodeIfPresent(Double.self, forKey: .lastTriggerAt)
        self.lastResumedAt = try c.decodeIfPresent(Double.self, forKey: .lastResumedAt)
    }
}

public struct SessionAlwaysResumeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: SessionRecord
    public let alwaysResume: AlwaysResumeState

    public init(ok: Bool = true, session: SessionRecord, alwaysResume: AlwaysResumeState) {
        self.ok = ok
        self.session = session
        self.alwaysResume = alwaysResume
    }
}

// MARK: - Child Alert Bubbling (v0.4.3)

public struct ChildAlertEntry: Codable, Sendable, Hashable, Identifiable {
    public let childSessionId: String
    public let state: String
    public let kind: AgentBlockedKind?
    public let title: String
    public let message: String
    public let approvalId: String?

    public var id: String { approvalId ?? "\(childSessionId)-\(state)-\(title)" }

    public init(
        childSessionId: String,
        state: String,
        kind: AgentBlockedKind? = nil,
        title: String,
        message: String,
        approvalId: String? = nil
    ) {
        self.childSessionId = childSessionId
        self.state = state
        self.kind = kind
        self.title = title
        self.message = message
        self.approvalId = approvalId
    }

    private enum CodingKeys: String, CodingKey {
        case childSessionId, state, kind, title, message, approvalId
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.childSessionId = try c.decode(String.self, forKey: .childSessionId)
        self.state = try c.decodeIfPresent(String.self, forKey: .state) ?? "blocked"
        self.kind = try c.decodeIfPresent(AgentBlockedKind.self, forKey: .kind)
        self.title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
        self.message = try c.decodeIfPresent(String.self, forKey: .message) ?? ""
        self.approvalId = try c.decodeIfPresent(String.self, forKey: .approvalId)
    }
}

// MARK: - Keep-Awake Sleep Inhibit Guard (v0.4.3)

public struct KeepAwakeStatus: Codable, Sendable, Hashable, Equatable {
    public let enabled: Bool
    public let supported: Bool
    public let active: Bool
    public let pid: Int?
    public let reason: String?
    public let workingSessions: Int
    public let activeWaits: Int
    public let since: Double?

    public init(
        enabled: Bool = true,
        supported: Bool = true,
        active: Bool = false,
        pid: Int? = nil,
        reason: String? = nil,
        workingSessions: Int = 0,
        activeWaits: Int = 0,
        since: Double? = nil
    ) {
        self.enabled = enabled
        self.supported = supported
        self.active = active
        self.pid = pid
        self.reason = reason
        self.workingSessions = workingSessions
        self.activeWaits = activeWaits
        self.since = since
    }

    private enum CodingKeys: String, CodingKey {
        case enabled, supported, active, pid, reason, workingSessions, activeWaits, since
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? false
        self.supported = try c.decodeIfPresent(Bool.self, forKey: .supported) ?? true
        self.active = try c.decodeIfPresent(Bool.self, forKey: .active) ?? false
        self.pid = try c.decodeIfPresent(Int.self, forKey: .pid)
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason)
        self.workingSessions = try c.decodeIfPresent(Int.self, forKey: .workingSessions) ?? 0
        self.activeWaits = try c.decodeIfPresent(Int.self, forKey: .activeWaits) ?? 0
        self.since = try c.decodeIfPresent(Double.self, forKey: .since)
    }

    public var summaryText: String {
        if !supported {
            return "Sleep inhibit unavailable on host"
        }
        if !enabled {
            return "Keep-Awake disabled"
        }
        if active {
            var parts: [String] = ["Mac kept awake"]
            if workingSessions > 0 {
                parts.append("\(workingSessions) working")
            }
            if activeWaits > 0 {
                parts.append("\(activeWaits) waiting")
            }
            return parts.joined(separator: " · ")
        }
        return "Keep-Awake armed (idle)"
    }
}

public struct KeepAwakeAPIResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let keepAwake: KeepAwakeStatus

    public init(ok: Bool = true, keepAwake: KeepAwakeStatus) {
        self.ok = ok
        self.keepAwake = keepAwake
    }

    private enum CodingKeys: String, CodingKey {
        case ok, keepAwake
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        if let nested = try c.decodeIfPresent(KeepAwakeStatus.self, forKey: .keepAwake) {
            self.keepAwake = nested
        } else {
            self.keepAwake = try KeepAwakeStatus(from: decoder)
        }
    }
}

// MARK: - Undo-Close Grace Timer Buffer (v0.4.3)

public struct UndoCloseEntry: Codable, Sendable, Hashable, Identifiable {
    public let sessionId: String
    public let projectId: String
    public let harness: HarnessId
    public let branch: String
    public let closedAt: Double
    public let expiresAt: Double
    public let graceSec: Int
    public let ptyAlive: Bool

    public var id: String { sessionId }

    public init(
        sessionId: String,
        projectId: String,
        harness: HarnessId = .claude,
        branch: String = "",
        closedAt: Double,
        expiresAt: Double,
        graceSec: Int = 60,
        ptyAlive: Bool = true
    ) {
        self.sessionId = sessionId
        self.projectId = projectId
        self.harness = harness
        self.branch = branch
        self.closedAt = closedAt
        self.expiresAt = expiresAt
        self.graceSec = graceSec
        self.ptyAlive = ptyAlive
    }

    private enum CodingKeys: String, CodingKey {
        case sessionId, projectId, harness, branch, closedAt, expiresAt, graceSec, ptyAlive
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.projectId = try c.decodeIfPresent(String.self, forKey: .projectId) ?? ""
        let rawHarness = try c.decodeIfPresent(String.self, forKey: .harness) ?? "shell"
        self.harness = HarnessId(rawValue: rawHarness) ?? .shell
        self.branch = try c.decodeIfPresent(String.self, forKey: .branch) ?? ""
        self.closedAt = try c.decodeIfPresent(Double.self, forKey: .closedAt) ?? 0
        self.expiresAt = try c.decodeIfPresent(Double.self, forKey: .expiresAt) ?? 0
        self.graceSec = try c.decodeIfPresent(Int.self, forKey: .graceSec) ?? 60
        self.ptyAlive = try c.decodeIfPresent(Bool.self, forKey: .ptyAlive) ?? false
    }

    public func remainingSeconds(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> Int {
        max(0, Int(ceil((expiresAt - nowMs) / 1000.0)))
    }

    public func isExpired(nowMs: Double = Date().timeIntervalSince1970 * 1000) -> Bool {
        expiresAt <= nowMs
    }
}

public struct SessionCloseResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let pendingClose: Bool
    public let undoClose: UndoCloseEntry?

    public init(
        ok: Bool = true,
        sessionId: String,
        pendingClose: Bool = false,
        undoClose: UndoCloseEntry? = nil
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.pendingClose = pendingClose
        self.undoClose = undoClose
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, pendingClose, undoClose
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.pendingClose = try c.decodeIfPresent(Bool.self, forKey: .pendingClose) ?? false
        self.undoClose = try c.decodeIfPresent(UndoCloseEntry.self, forKey: .undoClose)
    }
}

public struct SessionUndoCloseResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let restored: Bool
    public let session: SessionRecord

    public init(ok: Bool = true, restored: Bool = true, session: SessionRecord) {
        self.ok = ok
        self.restored = restored
        self.session = session
    }
}

public struct UndoCloseBufferResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let entries: [UndoCloseEntry]
    public let defaultGraceSec: Int

    public init(ok: Bool = true, entries: [UndoCloseEntry] = [], defaultGraceSec: Int = 60) {
        self.ok = ok
        self.entries = entries
        self.defaultGraceSec = defaultGraceSec
    }

    private enum CodingKeys: String, CodingKey {
        case ok, entries, defaultGraceSec
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.entries = try c.decodeIfPresent([UndoCloseEntry].self, forKey: .entries) ?? []
        self.defaultGraceSec = try c.decodeIfPresent(Int.self, forKey: .defaultGraceSec) ?? 60
    }
}
