import Foundation

// MARK: - OSC 7577 Program Resume Protocol Models

public enum ResumeTrustMode: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case deny
    case allowDir = "allow-dir"
    case allowAll = "allow-all"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .deny: "Deny"
        case .allowDir: "Allow Dir"
        case .allowAll: "Allow All"
        }
    }

    public var summary: String {
        switch self {
        case .deny: "Never execute OSC 7577 resume commands automatically."
        case .allowDir: "Allow resume commands only inside trusted directories & project roots."
        case .allowAll: "Allow resume commands matching enabled rules in any directory."
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ResumeTrustMode(rawValue: raw) ?? .deny
    }
}

public enum ResumeFlagAction: String, Codable, Sendable, Hashable {
    case keep
    case drop
    case refuse

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        self = ResumeFlagAction(rawValue: raw) ?? .drop
    }
}

public enum ResumeFlagValues: Codable, Sendable, Hashable {
    case none
    case one
    case optional
    case many

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let intVal = try? container.decode(Int.self), intVal == 1 {
            self = .one
            return
        }
        let raw = (try? container.decode(String.self))?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() ?? "none"
        switch raw {
        case "1", "one": self = .one
        case "optional": self = .optional
        case "many": self = .many
        default: self = .none
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .none: try container.encode("none")
        case .one: try container.encode(1)
        case .optional: try container.encode("optional")
        case .many: try container.encode("many")
        }
    }
}

public struct ResumeFlagRule: Codable, Sendable, Hashable {
    public let action: ResumeFlagAction
    public let values: ResumeFlagValues?

    public init(action: ResumeFlagAction, values: ResumeFlagValues? = nil) {
        self.action = action
        self.values = values
    }
}

public struct ResumeProgramRule: Codable, Sendable, Hashable {
    public let enabled: Bool
    public let names: [String]
    public let resumeArgs: [String]
    public let idMatcher: String
    public let flags: [String: ResumeFlagRule]?
    public let except: [String]?
    public let dirs: [String]?

    public init(
        enabled: Bool,
        names: [String],
        resumeArgs: [String],
        idMatcher: String,
        flags: [String: ResumeFlagRule]? = nil,
        except: [String]? = nil,
        dirs: [String]? = nil
    ) {
        self.enabled = enabled
        self.names = names
        self.resumeArgs = resumeArgs
        self.idMatcher = idMatcher
        self.flags = flags
        self.except = except
        self.dirs = dirs
    }
}

public struct ResumeTrustPolicy: Codable, Sendable, Hashable {
    public let version: Int
    public let trustMode: ResumeTrustMode
    public let trustedDirs: [String]
    public let allowElevatedOptIn: Bool
    public let defaultsEnabled: Bool
    public let rules: [String: ResumeProgramRule]

    public init(
        version: Int = 1,
        trustMode: ResumeTrustMode = .deny,
        trustedDirs: [String] = [],
        allowElevatedOptIn: Bool = false,
        defaultsEnabled: Bool = true,
        rules: [String: ResumeProgramRule] = [:]
    ) {
        self.version = version
        self.trustMode = trustMode
        self.trustedDirs = trustedDirs
        self.allowElevatedOptIn = allowElevatedOptIn
        self.defaultsEnabled = defaultsEnabled
        self.rules = rules
    }

    private enum CodingKeys: String, CodingKey {
        case version, trustMode, trustedDirs, allowElevatedOptIn, defaultsEnabled, rules
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
        self.trustMode = try c.decodeIfPresent(ResumeTrustMode.self, forKey: .trustMode) ?? .deny
        self.trustedDirs = try c.decodeIfPresent([String].self, forKey: .trustedDirs) ?? []
        self.allowElevatedOptIn = try c.decodeIfPresent(Bool.self, forKey: .allowElevatedOptIn) ?? false
        self.defaultsEnabled = try c.decodeIfPresent(Bool.self, forKey: .defaultsEnabled) ?? true
        self.rules = try c.decodeIfPresent([String: ResumeProgramRule].self, forKey: .rules) ?? [:]
    }
}

public struct Osc7577Record: Codable, Sendable, Hashable {
    public let pid: Int
    public let time: Double
    public let argv: [String]
    public let cwd: String?
    public let receivedAt: Double
    public let safeDisplayCommand: String

    public init(
        pid: Int,
        time: Double,
        argv: [String],
        cwd: String? = nil,
        receivedAt: Double,
        safeDisplayCommand: String
    ) {
        self.pid = pid
        self.time = time
        self.argv = argv
        self.cwd = cwd
        self.receivedAt = receivedAt
        self.safeDisplayCommand = safeDisplayCommand
    }

    private enum CodingKeys: String, CodingKey {
        case pid, time, argv, cwd, receivedAt, safeDisplayCommand
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.pid = try c.decodeIfPresent(Int.self, forKey: .pid) ?? 0
        self.time = try c.decodeIfPresent(Double.self, forKey: .time) ?? 0
        self.argv = try c.decodeIfPresent([String].self, forKey: .argv) ?? []
        self.cwd = try c.decodeIfPresent(String.self, forKey: .cwd)
        self.receivedAt = try c.decodeIfPresent(Double.self, forKey: .receivedAt) ?? 0
        self.safeDisplayCommand = try c.decodeIfPresent(String.self, forKey: .safeDisplayCommand)
            ?? self.argv.joined(separator: " ")
    }
}

public struct ResumeTrustEvaluation: Codable, Sendable, Hashable {
    public let trusted: Bool
    public let filteredArgv: [String]?
    public let cwd: String?
    public let reason: String
    public let ruleName: String?

    public init(
        trusted: Bool,
        filteredArgv: [String]? = nil,
        cwd: String? = nil,
        reason: String,
        ruleName: String? = nil
    ) {
        self.trusted = trusted
        self.filteredArgv = filteredArgv
        self.cwd = cwd
        self.reason = reason
        self.ruleName = ruleName
    }

    private enum CodingKeys: String, CodingKey {
        case trusted, filteredArgv, cwd, reason, ruleName
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.trusted = try c.decodeIfPresent(Bool.self, forKey: .trusted) ?? false
        self.filteredArgv = try c.decodeIfPresent([String].self, forKey: .filteredArgv)
        self.cwd = try c.decodeIfPresent(String.self, forKey: .cwd)
        self.reason = try c.decodeIfPresent(String.self, forKey: .reason) ?? ""
        self.ruleName = try c.decodeIfPresent(String.self, forKey: .ruleName)
    }

    public var humanReason: String {
        switch reason {
        case "trusted": "Verified against resume trust rules"
        case "trust_mode_deny": "Blocked by policy (trustMode = deny)"
        case "untrusted_dir": "Directory is not in trusted dirs or registered workspaces"
        case "no_matching_rule": "No enabled resume rule matches command"
        case "elevated_refused": "Refused for elevated process"
        case "cwd_missing": "Target working directory no longer exists"
        default:
            reason.isEmpty ? (trusted ? "Trusted" : "Not trusted") : reason.replacingOccurrences(of: "_", with: " ")
        }
    }
}

public struct SessionResumeStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let record: Osc7577Record?
    public let trustEvaluation: ResumeTrustEvaluation?
    public let tokenActive: Bool
    public let tokenRedacted: String?

    public var canExecuteResume: Bool {
        record != nil && trustEvaluation?.trusted == true
    }

    public init(
        ok: Bool = true,
        sessionId: String,
        record: Osc7577Record? = nil,
        trustEvaluation: ResumeTrustEvaluation? = nil,
        tokenActive: Bool = false,
        tokenRedacted: String? = nil
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.record = record
        self.trustEvaluation = trustEvaluation
        self.tokenActive = tokenActive
        self.tokenRedacted = tokenRedacted
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, record, trustEvaluation, tokenActive, tokenRedacted
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.record = try c.decodeIfPresent(Osc7577Record.self, forKey: .record)
        self.trustEvaluation = try c.decodeIfPresent(ResumeTrustEvaluation.self, forKey: .trustEvaluation)
        self.tokenActive = try c.decodeIfPresent(Bool.self, forKey: .tokenActive) ?? false
        self.tokenRedacted = try c.decodeIfPresent(String.self, forKey: .tokenRedacted)
    }
}

public struct SessionResumeClearResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let cleared: Bool

    public init(ok: Bool = true, sessionId: String, cleared: Bool) {
        self.ok = ok
        self.sessionId = sessionId
        self.cleared = cleared
    }
}

public struct SessionResumeExecuteResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let resumed: Bool
    public let command: String
    public let args: [String]
    public let cwd: String
    public let safeDisplayCommand: String
    public let pid: Int?

    public init(
        ok: Bool = true,
        sessionId: String,
        resumed: Bool = true,
        command: String,
        args: [String] = [],
        cwd: String = "",
        safeDisplayCommand: String = "",
        pid: Int? = nil
    ) {
        self.ok = ok
        self.sessionId = sessionId
        self.resumed = resumed
        self.command = command
        self.args = args
        self.cwd = cwd
        self.safeDisplayCommand = safeDisplayCommand
        self.pid = pid
    }

    private enum CodingKeys: String, CodingKey {
        case ok, sessionId, resumed, command, args, cwd, safeDisplayCommand, pid
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.sessionId = try c.decode(String.self, forKey: .sessionId)
        self.resumed = try c.decodeIfPresent(Bool.self, forKey: .resumed) ?? true
        self.command = try c.decodeIfPresent(String.self, forKey: .command) ?? ""
        self.args = try c.decodeIfPresent([String].self, forKey: .args) ?? []
        self.cwd = try c.decodeIfPresent(String.self, forKey: .cwd) ?? ""
        self.safeDisplayCommand = try c.decodeIfPresent(String.self, forKey: .safeDisplayCommand)
            ?? ([self.command] + self.args).joined(separator: " ")
        self.pid = try c.decodeIfPresent(Int.self, forKey: .pid)
    }
}

public struct ResumeTrustRulesResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let policy: ResumeTrustPolicy

    public init(ok: Bool = true, policy: ResumeTrustPolicy) {
        self.ok = ok
        self.policy = policy
    }
}

// MARK: - Rex Bridge Sessions & Blocks Models

public struct RexBridgeStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let running: Bool
    public let binaryPath: String?
    public let version: String?
    public let apiRevision: Int?
    public let sessionCount: Int?
    public let endpoint: String?
    public let tailscaleState: String?
    public let error: String?

    public var statusLabel: String {
        if running {
            if let count = sessionCount {
                return "\(count) session\(count == 1 ? "" : "s")"
            }
            return "Running"
        }
        return available ? "Stopped" : "Not Found"
    }

    public init(
        ok: Bool = true,
        available: Bool = false,
        running: Bool = false,
        binaryPath: String? = nil,
        version: String? = nil,
        apiRevision: Int? = nil,
        sessionCount: Int? = nil,
        endpoint: String? = nil,
        tailscaleState: String? = nil,
        error: String? = nil
    ) {
        self.ok = ok
        self.available = available
        self.running = running
        self.binaryPath = binaryPath
        self.version = version
        self.apiRevision = apiRevision
        self.sessionCount = sessionCount
        self.endpoint = endpoint
        self.tailscaleState = tailscaleState
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case ok, available, running, binaryPath, version, apiRevision, sessionCount, endpoint, tailscaleState, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.running = try c.decodeIfPresent(Bool.self, forKey: .running) ?? false
        self.binaryPath = try c.decodeIfPresent(String.self, forKey: .binaryPath)
        self.version = try c.decodeIfPresent(String.self, forKey: .version)
        self.apiRevision = try c.decodeIfPresent(Int.self, forKey: .apiRevision)
        self.sessionCount = try c.decodeIfPresent(Int.self, forKey: .sessionCount)
        self.endpoint = try c.decodeIfPresent(String.self, forKey: .endpoint)
        self.tailscaleState = try c.decodeIfPresent(String.self, forKey: .tailscaleState)
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

public struct RexBlockSummary: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: String?
    public let title: String?
    public let cwd: String?
    public let status: String?

    public var displayTitle: String {
        if let title, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return title
        }
        if let kind, !kind.isEmpty {
            return "\(kind) · \(id)"
        }
        return id
    }

    public init(
        id: String,
        kind: String? = nil,
        title: String? = nil,
        cwd: String? = nil,
        status: String? = nil
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.cwd = cwd
        self.status = status
    }
}

public struct RexSessionSummary: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let label: String
    public let cwd: String?
    public let status: String?
    public let blockCount: Int
    public let blocks: [RexBlockSummary]
    public let createdAt: String?
    public let updatedAt: String?

    public var displayLabel: String {
        let trimmed = label.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? id : trimmed
    }

    public init(
        id: String,
        label: String,
        cwd: String? = nil,
        status: String? = nil,
        blockCount: Int = 0,
        blocks: [RexBlockSummary] = [],
        createdAt: String? = nil,
        updatedAt: String? = nil
    ) {
        self.id = id
        self.label = label
        self.cwd = cwd
        self.status = status
        self.blockCount = blockCount
        self.blocks = blocks
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    private enum CodingKeys: String, CodingKey {
        case id, label, cwd, status, blockCount, blocks, createdAt, updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.id = try c.decode(String.self, forKey: .id)
        self.label = try c.decodeIfPresent(String.self, forKey: .label) ?? self.id
        self.cwd = try c.decodeIfPresent(String.self, forKey: .cwd)
        self.status = try c.decodeIfPresent(String.self, forKey: .status)
        let decodedBlocks = try c.decodeIfPresent([RexBlockSummary].self, forKey: .blocks) ?? []
        self.blocks = decodedBlocks
        self.blockCount = try c.decodeIfPresent(Int.self, forKey: .blockCount) ?? decodedBlocks.count
        self.createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
        self.updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt)
    }
}

public struct RexListSessionsResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let running: Bool
    public let binaryPath: String?
    public let sessions: [RexSessionSummary]
    public let error: String?

    public init(
        ok: Bool = true,
        available: Bool = false,
        running: Bool = false,
        binaryPath: String? = nil,
        sessions: [RexSessionSummary] = [],
        error: String? = nil
    ) {
        self.ok = ok
        self.available = available
        self.running = running
        self.binaryPath = binaryPath
        self.sessions = sessions
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case ok, available, running, binaryPath, sessions, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.running = try c.decodeIfPresent(Bool.self, forKey: .running) ?? false
        self.binaryPath = try c.decodeIfPresent(String.self, forKey: .binaryPath)
        self.sessions = try c.decodeIfPresent([RexSessionSummary].self, forKey: .sessions) ?? []
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

public struct RexInspectSessionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let running: Bool
    public let session: RexSessionSummary?
    public let error: String?

    public init(
        ok: Bool = true,
        available: Bool = false,
        running: Bool = false,
        session: RexSessionSummary? = nil,
        error: String? = nil
    ) {
        self.ok = ok
        self.available = available
        self.running = running
        self.session = session
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case ok, available, running, session, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.running = try c.decodeIfPresent(Bool.self, forKey: .running) ?? false
        self.session = try c.decodeIfPresent(RexSessionSummary.self, forKey: .session)
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

public struct RexCaptureBlockResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let running: Bool
    public let blockId: String
    public let text: String
    public let error: String?

    public init(
        ok: Bool = true,
        available: Bool = false,
        running: Bool = false,
        blockId: String,
        text: String = "",
        error: String? = nil
    ) {
        self.ok = ok
        self.available = available
        self.running = running
        self.blockId = blockId
        self.text = text
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case ok, available, running, blockId, text, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.running = try c.decodeIfPresent(Bool.self, forKey: .running) ?? false
        self.blockId = try c.decodeIfPresent(String.self, forKey: .blockId) ?? ""
        self.text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}

public struct RexSendBlockResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let available: Bool
    public let running: Bool
    public let blockId: String
    public let submitted: Bool
    public let error: String?

    public init(
        ok: Bool = true,
        available: Bool = false,
        running: Bool = false,
        blockId: String,
        submitted: Bool = true,
        error: String? = nil
    ) {
        self.ok = ok
        self.available = available
        self.running = running
        self.blockId = blockId
        self.submitted = submitted
        self.error = error
    }

    private enum CodingKeys: String, CodingKey {
        case ok, available, running, blockId, submitted, error
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? false
        self.available = try c.decodeIfPresent(Bool.self, forKey: .available) ?? false
        self.running = try c.decodeIfPresent(Bool.self, forKey: .running) ?? false
        self.blockId = try c.decodeIfPresent(String.self, forKey: .blockId) ?? ""
        self.submitted = try c.decodeIfPresent(Bool.self, forKey: .submitted) ?? false
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
    }
}
