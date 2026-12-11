import CryptoKit
import Foundation
import Security

// MARK: - Strict QR-Pinned Host TLS Certificate Pinning

public enum HostTLSPinEvaluationResult: Equatable, Sendable {
    case performDefaultHandling
    case trustPinned
    case reject(reason: String)

    public var isTrusted: Bool {
        if case .trustPinned = self { return true }
        return false
    }

    public var isRejected: Bool {
        if case .reject = self { return true }
        return false
    }
}

/// Validates a host's leaf TLS certificate DER SHA-256 hex fingerprint in constant time
/// against the QR/bootstrap-pinned `tlsFingerprintSha256`. Rejects ANY mismatched or missing
/// certificate via `.cancelAuthenticationChallenge`.
public final class HostTLSCertificatePinner: NSObject, URLSessionDelegate, URLSessionTaskDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var _pinnedFingerprintSha256: String?
    private var _lastRejectionReason: String?

    public init(pinnedFingerprintSha256: String? = nil) {
        self._pinnedFingerprintSha256 = Self.normalizeFingerprint(pinnedFingerprintSha256)
        super.init()
    }

    public var pinnedFingerprintSha256: String? {
        lock.lock()
        defer { lock.unlock() }
        return _pinnedFingerprintSha256
    }

    public func updatePinnedFingerprint(_ raw: String?) {
        let normalized = Self.normalizeFingerprint(raw)
        lock.lock()
        _pinnedFingerprintSha256 = normalized
        _lastRejectionReason = nil
        lock.unlock()
    }

    public func consumeLastRejectionReason() -> String? {
        lock.lock()
        defer { lock.unlock() }
        let reason = _lastRejectionReason
        _lastRejectionReason = nil
        return reason
    }

    /// Normalizes a SHA-256 fingerprint by stripping whitespace, `:`, and `-` and uppercasing.
    /// Returns `nil` only when input is `nil` or empty after trimming.
    public static func normalizeFingerprint(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let stripped = trimmed
            .replacingOccurrences(of: ":", with: "")
            .replacingOccurrences(of: "-", with: "")
            .replacingOccurrences(of: " ", with: "")
            .uppercased()
        return stripped.isEmpty ? nil : stripped
    }

    public static func isValidSHA256Fingerprint(_ raw: String?) -> Bool {
        guard let normalized = normalizeFingerprint(raw), normalized.count == 64 else {
            return false
        }
        return normalized.allSatisfy { ch in
            ch.isASCII && (ch.isNumber || ("A" ... "F").contains(ch))
        }
    }

    /// Compact grouped display prefix (first 16 hex chars, e.g. `A1B2:C3D4:E5F6:0718`) — safe for UI, never a secret.
    public static func shortFingerprint(_ raw: String?) -> String? {
        guard let normalized = normalizeFingerprint(raw), !normalized.isEmpty else {
            return nil
        }
        let prefix16 = String(normalized.prefix(16))
        var groups: [String] = []
        var idx = prefix16.startIndex
        while idx < prefix16.endIndex {
            let next = prefix16.index(idx, offsetBy: 4, limitedBy: prefix16.endIndex) ?? prefix16.endIndex
            groups.append(String(prefix16[idx ..< next]))
            idx = next
        }
        return groups.joined(separator: ":")
    }

    public static func sha256Hex(of certificateDER: Data) -> String {
        let digest = SHA256.hash(data: certificateDER)
        return digest.map { String(format: "%02X", $0) }.joined()
    }

    /// Constant-time comparison across UTF-8 bytes so timing never leaks matched prefix length.
    public static func constantTimeEqual(_ lhs: String, _ rhs: String) -> Bool {
        let a = [UInt8](lhs.utf8)
        let b = [UInt8](rhs.utf8)
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for i in 0 ..< a.count {
            diff |= a[i] ^ b[i]
        }
        return diff == 0
    }

    public static func leafCertificateDER(from serverTrust: SecTrust) -> Data? {
        guard let chain = SecTrustCopyCertificateChain(serverTrust) as? [SecCertificate],
              let leaf = chain.first
        else {
            return nil
        }
        return SecCertificateCopyData(leaf) as Data
    }

    public static func evaluate(
        certificateDER: Data?,
        expectedFingerprintSha256: String?
    ) -> HostTLSPinEvaluationResult {
        guard let expected = normalizeFingerprint(expectedFingerprintSha256) else {
            return .performDefaultHandling
        }
        guard isValidSHA256Fingerprint(expected) else {
            return .reject(reason: "Pinned TLS SHA-256 fingerprint is malformed (expected 64 hex characters).")
        }
        guard let certificateDER, !certificateDER.isEmpty else {
            return .reject(reason: "Host did not present a leaf TLS certificate for pinned verification.")
        }
        let actual = sha256Hex(of: certificateDER)
        if constantTimeEqual(actual, expected) {
            return .trustPinned
        }
        let expectedShort = shortFingerprint(expected) ?? expected
        let actualShort = shortFingerprint(actual) ?? actual
        return .reject(
            reason: "TLS certificate SHA-256 mismatch (expected \(expectedShort), received \(actualShort)). Connection rejected."
        )
    }

    public func evaluate(certificateDER: Data?) -> HostTLSPinEvaluationResult {
        Self.evaluate(certificateDER: certificateDER, expectedFingerprintSha256: pinnedFingerprintSha256)
    }

    public func handleServerTrustChallenge(
        _ challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust else {
            completionHandler(.performDefaultHandling, nil)
            return
        }

        let expected = pinnedFingerprintSha256
        guard expected != nil else {
            completionHandler(.performDefaultHandling, nil)
            return
        }

        guard let serverTrust = challenge.protectionSpace.serverTrust else {
            recordRejection("Host did not present a TLS server trust for pinned verification.")
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }

        let leafDER = Self.leafCertificateDER(from: serverTrust)
        switch Self.evaluate(certificateDER: leafDER, expectedFingerprintSha256: expected) {
        case .performDefaultHandling:
            completionHandler(.performDefaultHandling, nil)
        case .trustPinned:
            clearRejection()
            completionHandler(.useCredential, URLCredential(trust: serverTrust))
        case .reject(let reason):
            recordRejection(reason)
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }

    public func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    public func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    private func recordRejection(_ reason: String) {
        lock.lock()
        _lastRejectionReason = reason
        lock.unlock()
    }

    private func clearRejection() {
        lock.lock()
        _lastRejectionReason = nil
        lock.unlock()
    }
}

// MARK: - Connection Configuration & Persistence

public struct DaemonConnectionConfig: Codable, Sendable, Equatable {
    public var baseURL: String
    public var bearerToken: String
    public var tlsFingerprintSha256: String?

    public static let defaultLoopbackURL = "http://127.0.0.1:4390"

    public init(
        baseURL: String = DaemonConnectionConfig.defaultLoopbackURL,
        bearerToken: String = "",
        tlsFingerprintSha256: String? = nil
    ) {
        self.baseURL = Self.normalizeBaseURL(baseURL)
        self.bearerToken = bearerToken.trimmingCharacters(in: .whitespacesAndNewlines)
        self.tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
    }

    public var isTLSCertPinned: Bool {
        baseURL.lowercased().hasPrefix("https://")
            && HostTLSCertificatePinner.isValidSHA256Fingerprint(tlsFingerprintSha256)
    }

    public var shortTLSFingerprint: String? {
        HostTLSCertificatePinner.shortFingerprint(tlsFingerprintSha256)
    }

    public static func normalizeBaseURL(_ raw: String) -> String {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") {
            trimmed.removeLast()
        }
        return trimmed.isEmpty ? defaultLoopbackURL : trimmed
    }

    public static func isLoopbackURL(_ raw: String) -> Bool {
        guard let host = URL(string: normalizeBaseURL(raw))?.host?.lowercased() else {
            return false
        }
        return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]"
    }

    /// Returns `true` only when both URLs parse cleanly and match on scheme, host, and effective port.
    public static func hasSameOrigin(_ lhs: String, _ rhs: String?) -> Bool {
        guard let rhs = rhs?.trimmingCharacters(in: .whitespacesAndNewlines), !rhs.isEmpty,
              let urlA = URL(string: normalizeBaseURL(lhs)),
              let urlB = URL(string: normalizeBaseURL(rhs)),
              let schemeA = urlA.scheme?.lowercased(),
              let schemeB = urlB.scheme?.lowercased(),
              let hostA = urlA.host?.lowercased(),
              let hostB = urlB.host?.lowercased(),
              !hostA.isEmpty
        else {
            return false
        }
        let portA = urlA.port ?? (schemeA == "https" ? 443 : 80)
        let portB = urlB.port ?? (schemeB == "https" ? 443 : 80)
        return schemeA == schemeB && hostA == hostB && portA == portB
    }

    private static func readLocalMacAdminToken() -> String? {
        #if os(macOS)
        let path = (NSHomeDirectory() as NSString).appendingPathComponent(".vibemux/admin.token")
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: path),
              (attrs[.type] as? FileAttributeType) == .typeRegular,
              let raw = try? String(contentsOfFile: path, encoding: .utf8) else {
            return nil
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
        #else
        return nil
        #endif
    }

    public static func loadDefault(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        defaults: UserDefaults = .standard,
        readKeychain: Bool = true
    ) -> DaemonConnectionConfig {
        let envURL = environment["VIBEMUX_URL"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let envPort = environment["VIBEMUX_PORT"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasEnvToken = environment["VIBEMUX_TOKEN"] != nil
        let envToken = environment["VIBEMUX_TOKEN"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        let hasEnvFingerprint = environment["VIBEMUX_TLS_FINGERPRINT_SHA256"] != nil
        let envFingerprint = environment["VIBEMUX_TLS_FINGERPRINT_SHA256"]
        let savedURL = defaults.string(forKey: Self.urlDefaultsKey)?.trimmingCharacters(in: .whitespacesAndNewlines)

        let resolvedURL: String
        let usedEnvURL: Bool
        if let envURL, !envURL.isEmpty {
            resolvedURL = envURL
            usedEnvURL = true
        } else if let envPort, !envPort.isEmpty {
            resolvedURL = "http://127.0.0.1:\(envPort)"
            usedEnvURL = true
        } else if let savedURL, !savedURL.isEmpty {
            resolvedURL = savedURL
            usedEnvURL = false
        } else {
            resolvedURL = defaultLoopbackURL
            usedEnvURL = false
        }

        let resolvedToken: String
        if hasEnvToken {
            resolvedToken = envToken ?? ""
        } else if readKeychain, let keychainToken = KeychainTokenStore.readToken(), !keychainToken.isEmpty {
            resolvedToken = keychainToken
        } else if isLoopbackURL(resolvedURL), let localToken = readLocalMacAdminToken() {
            resolvedToken = localToken
        } else {
            resolvedToken = ""
        }

        let resolvedFingerprint: String?
        if hasEnvFingerprint {
            resolvedFingerprint = HostTLSCertificatePinner.normalizeFingerprint(envFingerprint)
        } else if usedEnvURL {
            // Only inherit a saved UserDefaults TLS pin when the env-overridden URL targets the exact same HTTPS origin.
            if resolvedURL.lowercased().hasPrefix("https://"),
               Self.hasSameOrigin(resolvedURL, savedURL)
            {
                resolvedFingerprint = HostTLSCertificatePinner.normalizeFingerprint(
                    defaults.string(forKey: Self.tlsFingerprintDefaultsKey)
                )
            } else {
                resolvedFingerprint = nil
            }
        } else {
            resolvedFingerprint = HostTLSCertificatePinner.normalizeFingerprint(
                defaults.string(forKey: Self.tlsFingerprintDefaultsKey)
            )
        }

        return DaemonConnectionConfig(
            baseURL: resolvedURL,
            bearerToken: resolvedToken,
            tlsFingerprintSha256: resolvedFingerprint
        )
    }

    public func persist(defaults: UserDefaults = .standard) {
        defaults.set(Self.normalizeBaseURL(baseURL), forKey: Self.urlDefaultsKey)
        if let normalized = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256) {
            defaults.set(normalized, forKey: Self.tlsFingerprintDefaultsKey)
        } else {
            defaults.removeObject(forKey: Self.tlsFingerprintDefaultsKey)
        }
        if bearerToken.isEmpty {
            KeychainTokenStore.deleteToken()
        } else {
            KeychainTokenStore.saveToken(bearerToken)
        }
    }

    private static let urlDefaultsKey = "dev.vibemux.apple.daemonBaseURL"
    private static let tlsFingerprintDefaultsKey = "dev.vibemux.apple.daemonTLSFingerprintSha256"
}

enum KeychainTokenStore {
    private static let service = "dev.vibemux.apple"
    private static let account = "daemon-bearer-token"

    static func readToken() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    static func saveToken(_ token: String) {
        guard let data = token.data(using: .utf8) else { return }
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(baseQuery as CFDictionary)
        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        _ = SecItemAdd(addQuery as CFDictionary, nil)
    }

    static func deleteToken() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

// MARK: - Daemon Errors & SSE Event Envelope

public enum DaemonClientError: Error, LocalizedError, Sendable, Equatable {
    case invalidURL(String)
    case unauthorized(String)
    case httpError(status: Int, code: String?, message: String)
    case decodingError(String)
    case transientNetworkError(String)
    case networkError(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL(let raw):
            "Invalid daemon URL: \(raw)"
        case .unauthorized(let message):
            message.isEmpty ? "Authentication required (Bearer token)." : message
        case .httpError(_, let code, let message):
            if let code, !code.isEmpty {
                "[\(code)] \(message)"
            } else {
                message
            }
        case .decodingError(let detail):
            "Failed to decode daemon response: \(detail)"
        case .transientNetworkError(let detail):
            detail
        case .networkError(let detail):
            detail
        }
    }

    public var errorCode: String? {
        if case .httpError(_, let code, _) = self { return code }
        return nil
    }

    public var httpStatus: Int? {
        switch self {
        case .unauthorized: 401
        case .httpError(let status, _, _): status
        default: nil
        }
    }

    private static let transientNSURLErrorCodes: Set<Int> = [
        NSURLErrorCannotConnectToHost,
        NSURLErrorNotConnectedToInternet,
        NSURLErrorNetworkConnectionLost,
        NSURLErrorTimedOut,
        NSURLErrorCannotFindHost,
        NSURLErrorDNSLookupFailed,
        NSURLErrorDataNotAllowed,
        NSURLErrorInternationalRoamingOff,
    ]

    private static let transientPOSIXErrorCodes: Set<Int> = [
        Int(EHOSTUNREACH),
        Int(ECONNREFUSED),
        Int(ENETUNREACH),
        Int(EHOSTDOWN),
        Int(ETIMEDOUT),
    ]

    /// True when the error represents a transient LAN / Local Network permission failure that is safe to retry.
    public static func isTransientLANError(_ error: Error) -> Bool {
        if case .transientNetworkError = (error as? DaemonClientError) {
            return true
        }
        if let urlError = error as? URLError {
            switch urlError.code {
            case .cannotConnectToHost,
                 .notConnectedToInternet,
                 .networkConnectionLost,
                 .timedOut,
                 .cannotFindHost,
                 .dnsLookupFailed,
                 .dataNotAllowed,
                 .internationalRoamingOff:
                return true
            default:
                break
            }
        }
        let nsError = error as NSError
        if nsError.domain == NSURLErrorDomain, transientNSURLErrorCodes.contains(nsError.code) {
            return true
        }
        if nsError.domain == NSPOSIXErrorDomain, transientPOSIXErrorCodes.contains(nsError.code) {
            return true
        }
        if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? Error {
            return isTransientLANError(underlying)
        }
        return false
    }
}

public enum DaemonSSEEvent: Sendable, Equatable {
    case ready(ts: Double)
    case change(DaemonChangeEvent)
    case chatsUpdate(ChatsUpdateEvent)
    case coordinatorUpdate(CoordinatorUpdateEvent)
    case controlUpdate(ControlUpdateEvent)
    case agentStatus(sessionId: String?)
    case approvalsUpdated(sessionId: String?)
}

// MARK: - SSE Parser

public struct SSEFrame: Sendable, Equatable {
    public let event: String
    public let data: String

    public init(event: String, data: String) {
        self.event = event
        self.data = data
    }
}

public struct SSEParser: Sendable {
    private var currentEvent: String = "message"
    private var dataLines: [String] = []

    public init() {}

    public mutating func feedLine(_ rawLine: String) -> SSEFrame? {
        let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : rawLine
        if line.isEmpty {
            guard !dataLines.isEmpty else {
                currentEvent = "message"
                return nil
            }
            let frame = SSEFrame(event: currentEvent, data: dataLines.joined(separator: "\n"))
            currentEvent = "message"
            dataLines.removeAll(keepingCapacity: true)
            return frame
        }
        if line.hasPrefix(":") {
            // Comment / heartbeat (: ping)
            return nil
        }
        if line.hasPrefix("event:") {
            currentEvent = line.dropFirst("event:".count).trimmingCharacters(in: .whitespaces)
        } else if line.hasPrefix("data:") {
            let value = line.dropFirst("data:".count)
            if value.hasPrefix(" ") {
                dataLines.append(String(value.dropFirst()))
            } else {
                dataLines.append(String(value))
            }
        }
        return nil
    }
}

// MARK: - Project Deletion Response

public struct ProjectDeleteResponse: Codable, Sendable, Equatable {
    public let ok: Bool
    public let projectId: String
    public let removedSessions: Int
    public let removedWorktrees: Int

    public init(
        ok: Bool = true,
        projectId: String,
        removedSessions: Int = 0,
        removedWorktrees: Int = 0
    ) {
        self.ok = ok
        self.projectId = projectId
        self.removedSessions = removedSessions
        self.removedWorktrees = removedWorktrees
    }

    private enum CodingKeys: String, CodingKey {
        case ok
        case projectId
        case removedSessions
        case removedWorktrees
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try container.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.projectId = try container.decode(String.self, forKey: .projectId)
        self.removedSessions = try container.decodeIfPresent(Int.self, forKey: .removedSessions) ?? 0
        self.removedWorktrees = try container.decodeIfPresent(Int.self, forKey: .removedWorktrees) ?? 0
    }
}

// MARK: - Live Daemon HTTP + SSE Client

public actor DaemonClient {
    private var config: DaemonConnectionConfig
    private let tlsPinner: HostTLSCertificatePinner
    private let httpSessionConfiguration: URLSessionConfiguration
    private let session: URLSession
    private let sseSession: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    public init(
        config: DaemonConnectionConfig = .loadDefault(),
        sessionConfiguration: URLSessionConfiguration? = nil
    ) {
        self.config = config
        let pinner = HostTLSCertificatePinner(pinnedFingerprintSha256: config.tlsFingerprintSha256)
        self.tlsPinner = pinner

        let httpConfig: URLSessionConfiguration
        if let custom = sessionConfiguration {
            httpConfig = custom
        } else {
            let cfg = URLSessionConfiguration.default
            cfg.timeoutIntervalForRequest = 15
            cfg.timeoutIntervalForResource = 60
            cfg.waitsForConnectivity = false
            httpConfig = cfg
        }
        self.httpSessionConfiguration = httpConfig
        self.session = URLSession(configuration: httpConfig, delegate: pinner, delegateQueue: nil)

        let streamConfig: URLSessionConfiguration
        if let custom = sessionConfiguration {
            streamConfig = custom
        } else {
            let cfg = URLSessionConfiguration.ephemeral
            cfg.timeoutIntervalForRequest = TimeInterval.greatestFiniteMagnitude
            cfg.timeoutIntervalForResource = TimeInterval.greatestFiniteMagnitude
            cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
            streamConfig = cfg
        }
        self.sseSession = URLSession(configuration: streamConfig, delegate: pinner, delegateQueue: nil)

        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    deinit {
        session.finishTasksAndInvalidate()
        sseSession.finishTasksAndInvalidate()
    }

    public func currentConfig() -> DaemonConnectionConfig {
        config
    }

    public func updateConfig(_ newConfig: DaemonConnectionConfig, persist: Bool = true) {
        let oldPin = self.config.tlsFingerprintSha256
        self.config = DaemonConnectionConfig(
            baseURL: newConfig.baseURL,
            bearerToken: newConfig.bearerToken,
            tlsFingerprintSha256: newConfig.tlsFingerprintSha256
        )
        self.tlsPinner.updatePinnedFingerprint(self.config.tlsFingerprintSha256)
        if oldPin != self.config.tlsFingerprintSha256 {
            self.session.reset {}
            self.sseSession.reset {}
        }
        if persist {
            self.config.persist()
        }
    }

    // MARK: - Health, Snapshot & Search

    public func health() async throws -> HealthResponse {
        try await send(method: "GET", path: "/api/health")
    }

    public func getSnapshot() async throws -> ControlPlaneSnapshot {
        try await send(method: "GET", path: "/api/snapshot")
    }

    public func searchTranscripts(query: String, limit: Int = 25) async throws -> [SearchHit] {
        let items = [
            URLQueryItem(name: "q", value: query),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        let response: SearchResponse = try await send(method: "GET", path: "/api/search", queryItems: items)
        return response.results
    }

    // MARK: - Projects & Sessions

    public func registerProject(
        name: String,
        rootPath: String,
        harness: HarnessId? = nil,
        defaultBranch: String? = nil,
        autoMerge: Bool? = nil,
        modelConnectionId: String? = nil,
        pinnedAccountId: String? = nil
    ) async throws -> RegisterProjectResponse {
        struct Body: Encodable {
            let name: String
            let rootPath: String
            let harness: String?
            let modelConnectionId: String?
            let defaultBranch: String?
            let autoMerge: Bool?
            let pinnedAccountId: String?
        }
        let body = Body(
            name: name,
            rootPath: rootPath,
            harness: harness?.rawValue,
            modelConnectionId: harness == .opencode ? modelConnectionId?.nilIfEmpty : nil,
            defaultBranch: defaultBranch?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            autoMerge: autoMerge,
            pinnedAccountId: pinnedAccountId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        )
        return try await send(method: "POST", path: "/api/projects", body: body)
    }

    public func setProjectPinnedAccount(
        projectId: String,
        accountId: String?
    ) async throws -> ProjectRecord {
        struct Body: Encodable {
            let accountId: String?

            enum CodingKeys: String, CodingKey {
                case accountId
            }

            func encode(to encoder: Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                if let accountId {
                    try container.encode(accountId, forKey: .accountId)
                } else {
                    try container.encodeNil(forKey: .accountId)
                }
            }
        }
        let encodedId = encodePathSegment(projectId)
        let cleaned = accountId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let response: ProjectAccountResponse = try await send(
            method: "PATCH",
            path: "/api/projects/\(encodedId)/account",
            body: Body(accountId: cleaned)
        )
        return response.project
    }

    public func deleteProject(projectId: String) async throws -> ProjectDeleteResponse {
        let trimmed = projectId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw DaemonClientError.httpError(
                status: 400,
                code: "INVALID_PROJECT",
                message: "Project ID is required."
            )
        }
        let encodedId = encodeStrictPathSegment(trimmed)
        return try await send(
            method: "DELETE",
            path: "/api/projects/\(encodedId)"
        )
    }

    public func spawnSession(
        projectId: String,
        parentId: String? = nil,
        harness: HarnessId? = nil,
        permissionMode: PermissionMode? = nil,
        accountId: String? = nil,
        branch: String? = nil,
        worktreePath: String? = nil,
        modelConnectionId: String? = nil,
        runnerMode: RunnerMode? = nil,
        interactionMode: InteractionMode? = nil,
        modelId: String? = nil,
        reasoningEffort: ReasoningEffort? = nil
    ) async throws -> SessionRecord {
        struct Body: Encodable {
            let projectId: String
            let parentId: String?
            let harness: String?
            let modelConnectionId: String?
            let permissionMode: String?
            let accountId: String?
            let branch: String?
            let worktreePath: String?
            let runnerMode: String?
            let interactionMode: String?
            let modelId: String?
            let reasoningEffort: String?
        }
        let body = Body(
            projectId: projectId,
            parentId: parentId?.nilIfEmpty,
            harness: harness?.rawValue,
            modelConnectionId: harness == .opencode ? modelConnectionId?.nilIfEmpty : nil,
            permissionMode: permissionMode?.rawValue,
            accountId: accountId?.nilIfEmpty,
            branch: branch?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            worktreePath: worktreePath?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            runnerMode: runnerMode?.rawValue,
            interactionMode: interactionMode?.rawValue,
            modelId: modelId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            reasoningEffort: reasoningEffort?.rawValue
        )
        let response: SessionWrapperResponse = try await send(method: "POST", path: "/api/sessions", body: body)
        return response.session
    }

    public func sendToSession(
        sessionId: String,
        text: String,
        submit: Bool = true,
        mode: SendMode = .auto,
        paste: Bool? = nil,
        fromAgent: String? = nil,
        clientId: String? = nil,
        clientKind: ControlClientKind? = nil,
        controlEpoch: Int? = nil,
        role: SessionControlRole? = nil
    ) async throws -> SendToSessionResponse {
        struct Body: Encodable {
            let text: String
            let submit: Bool
            let mode: String
            let paste: Bool?
            let fromAgent: String?
            let clientId: String?
            let clientKind: String?
            let controlEpoch: Int?
            let role: String?
        }
        let encodedId = encodePathSegment(sessionId)
        let body = Body(
            text: text,
            submit: submit,
            mode: mode.rawValue,
            paste: paste,
            fromAgent: fromAgent,
            clientId: clientId,
            clientKind: clientKind?.rawValue,
            controlEpoch: controlEpoch,
            role: role?.rawValue
        )
        return try await send(method: "POST", path: "/api/sessions/\(encodedId)/send", body: body)
    }

    public func sendKey(
        sessionId: String,
        key: TerminalKey,
        clientId: String? = nil,
        clientKind: ControlClientKind? = nil,
        controlEpoch: Int? = nil,
        role: SessionControlRole? = nil
    ) async throws -> SendKeyResponse {
        struct Body: Encodable {
            let key: String
            let clientId: String?
            let clientKind: String?
            let controlEpoch: Int?
            let role: String?
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/send-key",
            body: Body(
                key: key.rawValue,
                clientId: clientId,
                clientKind: clientKind?.rawValue,
                controlEpoch: controlEpoch,
                role: role?.rawValue
            )
        )
    }

    public func sendRawInput(
        sessionId: String,
        text: String,
        clientId: String? = nil,
        clientKind: ControlClientKind? = nil,
        controlEpoch: Int? = nil,
        role: SessionControlRole? = nil
    ) async throws -> SendToSessionResponse {
        struct Body: Encodable {
            let text: String
            let mode: String
            let clientId: String?
            let clientKind: String?
            let controlEpoch: Int?
            let role: String?
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/send",
            body: Body(
                text: text,
                mode: SendMode.raw.rawValue,
                clientId: clientId,
                clientKind: clientKind?.rawValue,
                controlEpoch: controlEpoch,
                role: role?.rawValue
            )
        )
    }

    public func resizeSession(
        sessionId: String,
        cols: Int,
        rows: Int,
        clientId: String? = nil,
        clientKind: ControlClientKind? = nil,
        controlEpoch: Int? = nil,
        role: SessionControlRole? = nil
    ) async throws -> SessionResizeResponse {
        struct Body: Encodable {
            let cols: Int
            let rows: Int
            let clientId: String?
            let clientKind: String?
            let controlEpoch: Int?
            let role: String?
        }
        let clampedCols = min(max(cols, 20), 400)
        let clampedRows = min(max(rows, 5), 200)
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/resize",
            body: Body(
                cols: clampedCols,
                rows: clampedRows,
                clientId: clientId,
                clientKind: clientKind?.rawValue,
                controlEpoch: controlEpoch,
                role: role?.rawValue
            )
        )
    }

    // MARK: - Multi-Client PTY Control Lease

    public func fetchSessionControl(sessionId: String) async throws -> SessionControlResponse {
        let encodedId = encodePathSegment(sessionId)
        return try await send(method: "GET", path: "/api/sessions/\(encodedId)/control")
    }

    public func takeOverSessionControl(
        sessionId: String,
        clientId: String,
        clientKind: ControlClientKind,
        label: String? = nil,
        cols: Int? = nil,
        rows: Int? = nil
    ) async throws -> SessionControlResponse {
        struct Body: Encodable {
            let clientId: String
            let clientKind: String
            let label: String?
            let cols: Int?
            let rows: Int?
        }
        let encodedId = encodePathSegment(sessionId)
        let clampedCols = cols.map { min(max($0, 20), 400) }
        let clampedRows = rows.map { min(max($0, 5), 200) }
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/control/takeover",
            body: Body(
                clientId: clientId,
                clientKind: clientKind.rawValue,
                label: label?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                cols: clampedCols,
                rows: clampedRows
            )
        )
    }

    public func releaseSessionControl(
        sessionId: String,
        clientId: String,
        controlEpoch: Int? = nil
    ) async throws -> SessionControlResponse {
        struct Body: Encodable {
            let clientId: String
            let controlEpoch: Int?
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/control/release",
            body: Body(clientId: clientId, controlEpoch: controlEpoch)
        )
    }

    public func reclaimSessionControl(
        sessionId: String,
        clientId: String? = nil,
        clientKind: ControlClientKind = .mac,
        label: String? = nil,
        cols: Int? = nil,
        rows: Int? = nil
    ) async throws -> SessionControlResponse {
        struct Body: Encodable {
            let clientId: String?
            let clientKind: String
            let label: String?
            let cols: Int?
            let rows: Int?
        }
        let encodedId = encodePathSegment(sessionId)
        let clampedCols = cols.map { min(max($0, 20), 400) }
        let clampedRows = rows.map { min(max($0, 5), 200) }
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/control/reclaim",
            body: Body(
                clientId: clientId,
                clientKind: clientKind.rawValue,
                label: label?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                cols: clampedCols,
                rows: clampedRows
            )
        )
    }

    public func heartbeatSessionControl(
        sessionId: String,
        clientId: String,
        controlEpoch: Int
    ) async throws -> SessionControlResponse {
        struct Body: Encodable {
            let clientId: String
            let controlEpoch: Int
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/control/heartbeat",
            body: Body(clientId: clientId, controlEpoch: controlEpoch)
        )
    }

    // MARK: - Composer Attachments

    public func uploadAttachment(
        sessionId: String,
        filename: String,
        mimeType: String,
        data: Data
    ) async throws -> AttachmentRecord {
        let encodedId = encodePathSegment(sessionId)
        let cleanName = filename.trimmingCharacters(in: .whitespacesAndNewlines)
        var queryItems: [URLQueryItem] = []
        if !cleanName.isEmpty {
            queryItems.append(URLQueryItem(name: "filename", value: cleanName))
        }
        if mimeType.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "application/json" {
            queryItems.append(URLQueryItem(name: "raw", value: "1"))
        }

        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/sessions/\(encodedId)/attachments",
            queryItems: queryItems,
            accept: "application/json",
            includeAuthHeader: true,
            timeoutInterval: 90
        )
        request.setValue(mimeType, forHTTPHeaderField: "Content-Type")
        if !cleanName.isEmpty {
            request.setValue(cleanName, forHTTPHeaderField: "X-Filename")
        }
        request.httpBody = data

        let response: AttachmentUploadResponse = try await execute(request)
        return response.attachment
    }

    public func listAttachments(sessionId: String) async throws -> [AttachmentRecord] {
        let encodedId = encodePathSegment(sessionId)
        let response: AttachmentsListResponse = try await send(
            method: "GET",
            path: "/api/sessions/\(encodedId)/attachments"
        )
        return response.attachments
    }

    public func fetchAttachmentData(urlPath: String) async throws -> Data {
        let trimmed = urlPath.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalizedPath = trimmed.hasPrefix("/") ? trimmed : "/\(trimmed)"
        let request = try Self.makeRequest(
            config: config,
            method: "GET",
            path: normalizedPath,
            queryItems: [],
            accept: "*/*",
            includeAuthHeader: true,
            timeoutInterval: 30
        )
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            if let rejection = tlsPinner.consumeLastRejectionReason() {
                throw DaemonClientError.networkError(rejection)
            }
            throw Self.mapError(error)
        }
        guard let http = response as? HTTPURLResponse, (200 ... 299).contains(http.statusCode) else {
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            throw DaemonClientError.httpError(status: status, code: nil, message: "Failed to load attachment")
        }
        return data
    }

    public func resolvedAttachmentURL(urlPath: String) -> URL? {
        let trimmed = urlPath.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasPrefix("http://") || trimmed.lowercased().hasPrefix("https://") {
            return URL(string: trimmed)
        }
        let normalizedPath = trimmed.hasPrefix("/") ? trimmed : "/\(trimmed)"
        let base = DaemonConnectionConfig.normalizeBaseURL(config.baseURL)
        return URL(string: "\(base)\(normalizedPath)")
    }

    public func cancelQueuedPrompt(sessionId: String, queueId: String) async throws -> CancelQueuedPromptResponse {
        let sid = encodePathSegment(sessionId)
        let qid = encodePathSegment(queueId)
        return try await send(method: "DELETE", path: "/api/sessions/\(sid)/queue/\(qid)")
    }

    public func steerQueuedPrompt(sessionId: String, queueId: String) async throws -> SteerQueuedPromptResponse {
        let sid = encodePathSegment(sessionId)
        let qid = encodePathSegment(queueId)
        return try await send(method: "POST", path: "/api/sessions/\(sid)/queue/\(qid)/steer", body: EmptyBody())
    }

    public func archiveSession(sessionId: String) async throws -> SessionRecord {
        let encodedId = encodePathSegment(sessionId)
        let response: SessionWrapperResponse = try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/archive",
            body: EmptyBody()
        )
        return response.session
    }

    public func reopenSession(sessionId: String) async throws -> SessionRecord {
        let encodedId = encodePathSegment(sessionId)
        let response: SessionWrapperResponse = try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/reopen",
            body: EmptyBody()
        )
        return response.session
    }

    public func stopSession(sessionId: String) async throws -> SessionRecord {
        let encodedId = encodePathSegment(sessionId)
        let response: SessionWrapperResponse = try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/stop",
            body: EmptyBody()
        )
        return response.session
    }

    public func listCheckpoints(sessionId: String) async throws -> [SessionCheckpointRecord] {
        let encodedId = encodePathSegment(sessionId)
        let response: CheckpointsResponse = try await send(method: "GET", path: "/api/sessions/\(encodedId)/checkpoints")
        return response.checkpoints
    }

    public func getSessionDiff(
        sessionId: String,
        scope: GitDiffScope? = nil,
        fromTurn: Int? = nil,
        toTurn: Int? = nil
    ) async throws -> SessionDiffResult {
        try await fetchSessionDiff(sessionId: sessionId, scope: scope, from: fromTurn, to: toTurn)
    }

    public func fetchSessionDiff(
        sessionId: String,
        scope: GitDiffScope? = nil,
        from: Int? = nil,
        to: Int? = nil
    ) async throws -> SessionDiffResult {
        let encodedId = encodePathSegment(sessionId)
        var items: [URLQueryItem] = []
        if let scope {
            items.append(URLQueryItem(name: "scope", value: scope.rawValue))
        }
        if let from {
            items.append(URLQueryItem(name: "from", value: String(from)))
        }
        if let to {
            items.append(URLQueryItem(name: "to", value: String(to)))
        }
        return try await send(method: "GET", path: "/api/sessions/\(encodedId)/diff", queryItems: items)
    }

    public func rollbackSession(
        sessionId: String,
        turn: Int,
        rollbackConversation: Bool? = nil
    ) async throws -> RollbackSessionResponse {
        struct Body: Encodable {
            let turn: Int
            let rollbackConversation: Bool?
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/rollback",
            body: Body(turn: turn, rollbackConversation: rollbackConversation)
        )
    }

    // MARK: - Structured Turns, Plan Mode, Provider Hot-Swap, Git Ship & Project Scripts

    public func fetchSessionTurns(
        sessionId: String,
        limit: Int? = 50
    ) async throws -> StructuredTurnsResponse {
        let encodedId = encodePathSegment(sessionId)
        var queryItems: [URLQueryItem] = []
        if let limit {
            queryItems.append(URLQueryItem(name: "limit", value: String(limit)))
        }
        return try await send(
            method: "GET",
            path: "/api/sessions/\(encodedId)/turns",
            queryItems: queryItems
        )
    }

    public func interruptSession(sessionId: String) async throws -> SessionInterruptResponse {
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/interrupt",
            body: EmptyBody()
        )
    }

    public func resolveSessionApproval(
        sessionId: String,
        requestId: String,
        decision: StructuredApprovalDecision? = nil,
        feedback: String? = nil,
        answers: [String: [String]]? = nil
    ) async throws -> SessionApprovalResolveResponse {
        struct Body: Encodable {
            let decision: String?
            let feedback: String?
            let answers: [String: [String]]?
        }
        let encodedId = encodePathSegment(sessionId)
        let encodedReq = encodePathSegment(requestId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/approvals/\(encodedReq)",
            body: Body(
                decision: decision?.rawValue,
                feedback: feedback?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                answers: answers
            )
        )
    }

    public func updateSessionSettings(
        sessionId: String,
        runnerMode: RunnerMode? = nil,
        interactionMode: InteractionMode? = nil,
        permissionMode: PermissionMode? = nil,
        modelId: String? = nil,
        clearModelId: Bool = false,
        reasoningEffort: ReasoningEffort? = nil,
        clearReasoningEffort: Bool = false
    ) async throws -> SessionRecord {
        struct Body: Encodable {
            let runnerMode: RunnerMode?
            let interactionMode: InteractionMode?
            let permissionMode: PermissionMode?
            let modelId: String?
            let clearModelId: Bool
            let reasoningEffort: ReasoningEffort?
            let clearReasoningEffort: Bool

            enum CodingKeys: String, CodingKey {
                case runnerMode
                case interactionMode
                case permissionMode
                case modelId
                case reasoningEffort
            }

            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                if let runnerMode {
                    try c.encode(runnerMode.rawValue, forKey: .runnerMode)
                }
                if let interactionMode {
                    try c.encode(interactionMode.rawValue, forKey: .interactionMode)
                }
                if let permissionMode {
                    try c.encode(permissionMode.rawValue, forKey: .permissionMode)
                }
                if clearModelId {
                    try c.encodeNil(forKey: .modelId)
                } else if let cleanedModel = modelId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty {
                    try c.encode(cleanedModel, forKey: .modelId)
                }
                if clearReasoningEffort {
                    try c.encodeNil(forKey: .reasoningEffort)
                } else if let reasoningEffort {
                    try c.encode(reasoningEffort.rawValue, forKey: .reasoningEffort)
                }
            }
        }
        let encodedId = encodePathSegment(sessionId)
        let response: SessionSettingsResponse = try await send(
            method: "PATCH",
            path: "/api/sessions/\(encodedId)/settings",
            body: Body(
                runnerMode: runnerMode,
                interactionMode: interactionMode,
                permissionMode: permissionMode,
                modelId: modelId,
                clearModelId: clearModelId,
                reasoningEffort: reasoningEffort,
                clearReasoningEffort: clearReasoningEffort
            )
        )
        return response.session
    }

    public func switchSessionProvider(
        sessionId: String,
        harness: HarnessId,
        modelId: String? = nil,
        reasoningEffort: ReasoningEffort? = nil,
        accountId: String? = nil
    ) async throws -> SessionSwitchProviderResponse {
        struct Body: Encodable {
            let harness: String
            let modelId: String?
            let reasoningEffort: String?
            let accountId: String?
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/switch-provider",
            body: Body(
                harness: harness.rawValue,
                modelId: modelId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                reasoningEffort: reasoningEffort?.rawValue,
                accountId: accountId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            )
        )
    }

    public func implementSessionPlan(
        sessionId: String,
        planId: String,
        target: PlanImplementTarget = .sameSession
    ) async throws -> SessionImplementPlanResponse {
        struct Body: Encodable {
            let target: String
        }
        let encodedId = encodePathSegment(sessionId)
        let encodedPlan = encodePathSegment(planId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/plan/\(encodedPlan)/implement",
            body: Body(target: target.rawValue)
        )
    }

    public func fetchGitShipStatus(sessionId: String) async throws -> GitShipStatus {
        let encodedId = encodePathSegment(sessionId)
        let response: SessionGitStatusResponse = try await send(
            method: "GET",
            path: "/api/sessions/\(encodedId)/git/status"
        )
        return response.status
    }

    public func generateGitShipMessage(
        sessionId: String,
        kind: GitGeneratedMessageKind
    ) async throws -> GitGeneratedMessageResponse {
        struct Body: Encodable {
            let kind: String
        }
        let encodedId = encodePathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/git/generate-message",
            body: Body(kind: kind.rawValue)
        )
    }

    public func runGitShip(
        sessionId: String,
        input: GitShipActionInput
    ) async throws -> GitShipActionResult {
        let encodedId = encodePathSegment(sessionId)
        let response: SessionGitShipResponse = try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/git/ship",
            body: input,
            timeoutInterval: 90
        )
        return response.result
    }

    public func fetchProjectScripts(projectId: String) async throws -> [ProjectScript] {
        let encodedId = encodePathSegment(projectId)
        let response: ProjectScriptsResponse = try await send(
            method: "GET",
            path: "/api/projects/\(encodedId)/scripts"
        )
        return response.scripts
    }

    public func saveProjectScripts(
        projectId: String,
        scripts: [ProjectScript]
    ) async throws -> [ProjectScript] {
        struct Body: Encodable {
            let scripts: [ProjectScript]
        }
        let encodedId = encodePathSegment(projectId)
        let response: ProjectScriptsResponse = try await send(
            method: "PUT",
            path: "/api/projects/\(encodedId)/scripts",
            body: Body(scripts: scripts)
        )
        return response.scripts
    }

    public func runProjectScript(
        projectId: String,
        scriptId: String,
        sessionId: String? = nil
    ) async throws -> ProjectScriptRunResponse {
        struct Body: Encodable {
            let sessionId: String?
        }
        let encodedProject = encodePathSegment(projectId)
        let encodedScript = encodePathSegment(scriptId)
        return try await send(
            method: "POST",
            path: "/api/projects/\(encodedProject)/scripts/\(encodedScript)/run",
            body: Body(sessionId: sessionId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty)
        )
    }

    // MARK: - Quotas & Accounts

    public func registerAccount(
        id: String,
        provider: ProviderId,
        label: String? = nil,
        profileDir: String? = nil,
        cap5h: Double? = nil,
        capWeekly: Double? = nil
    ) async throws -> AccountRecord {
        struct Body: Encodable {
            let id: String
            let provider: String
            let label: String?
            let profileDir: String?
            let cap5h: Double?
            let capWeekly: Double?
        }
        let body = Body(
            id: id,
            provider: provider.rawValue,
            label: label?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            profileDir: profileDir?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            cap5h: cap5h,
            capWeekly: capWeekly
        )
        let response: AccountWrapperResponse = try await send(method: "POST", path: "/api/accounts", body: body)
        return response.account
    }

    public func setQuotaPolicy(allowCrossProviderFailover: Bool) async throws -> QuotaPolicyResponse {
        struct Body: Encodable {
            let allowCrossProviderFailover: Bool
        }
        return try await send(
            method: "POST",
            path: "/api/accounts/policy",
            body: Body(allowCrossProviderFailover: allowCrossProviderFailover)
        )
    }

    public func markAccountRateLimited(
        accountId: String,
        cooldownSeconds: Int = 60,
        window: RateLimitWindow = .fiveHour
    ) async throws -> RateLimitAccountResponse {
        struct Body: Encodable {
            let cooldownSeconds: Int
            let window: String
        }
        let encodedId = encodePathSegment(accountId)
        return try await send(
            method: "POST",
            path: "/api/accounts/\(encodedId)/rate-limit",
            body: Body(cooldownSeconds: cooldownSeconds, window: window.rawValue)
        )
    }

    // MARK: - Isolated Per-Account Auth Profiles & Official Multi-Method Re-Auth

    public func fetchAccountAuthProfiles() async throws -> [AccountAuthProfileStatus] {
        let response: AccountAuthProfilesResponse = try await send(
            method: "GET",
            path: "/api/accounts/auth-profiles"
        )
        return response.profiles
    }

    public func fetchAccountAuthStatus(accountId: String) async throws -> AccountAuthProfileStatus {
        let encodedId = encodeStrictPathSegment(accountId)
        let response: AccountAuthProfileResponse = try await send(
            method: "GET",
            path: "/api/accounts/\(encodedId)/auth-status"
        )
        return response.profile
    }

    public func startAccountReauth(
        accountId: String,
        method: AccountReauthMethod = .cliLogin
    ) async throws -> AccountReauthResponse {
        struct Body: Encodable {
            let method: String
        }
        let encodedId = encodeStrictPathSegment(accountId)
        return try await send(
            method: "POST",
            path: "/api/accounts/\(encodedId)/reauth/start",
            body: Body(method: method.rawValue)
        )
    }

    public func fetchAccountReauthStatus(accountId: String) async throws -> AccountReauthResponse {
        let encodedId = encodeStrictPathSegment(accountId)
        return try await send(
            method: "GET",
            path: "/api/accounts/\(encodedId)/reauth/status"
        )
    }

    public func cancelAccountReauth(accountId: String) async throws -> AccountReauthResponse {
        let encodedId = encodeStrictPathSegment(accountId)
        return try await send(
            method: "POST",
            path: "/api/accounts/\(encodedId)/reauth/cancel",
            body: EmptyBody()
        )
    }

    public func verifyAccountAuth(accountId: String) async throws -> AccountAuthProfileStatus {
        let encodedId = encodeStrictPathSegment(accountId)
        let response: AccountAuthProfileResponse = try await send(
            method: "POST",
            path: "/api/accounts/\(encodedId)/reauth/verify",
            body: EmptyBody()
        )
        return response.profile
    }

    // MARK: - Worktrees

    public func scanWorktrees(roots: [String] = []) async throws -> [WorktreeRecord] {
        struct Body: Encodable {
            let roots: [String]
        }
        let response: WorktreesScanResponse = try await send(
            method: "POST",
            path: "/api/worktrees/scan",
            body: Body(roots: roots)
        )
        return response.worktrees
    }

    public func verifyWorktree(worktreeId: String, target: VerifyTarget? = nil) async throws -> VerifyWorktreeResponse {
        struct Body: Encodable {
            let target: String?
        }
        let encodedId = encodePathSegment(worktreeId)
        return try await send(
            method: "POST",
            path: "/api/worktrees/\(encodedId)/verify",
            body: Body(target: target?.rawValue)
        )
    }

    public func mergeWorktree(worktreeId: String) async throws -> MergeWorktreeResponse {
        let encodedId = encodePathSegment(worktreeId)
        return try await send(
            method: "POST",
            path: "/api/worktrees/\(encodedId)/merge",
            body: EmptyBody()
        )
    }

    public func backupWorktree(worktreeId: String, pushRemote: String? = nil) async throws -> BackupWorktreeResponse {
        struct Body: Encodable {
            let pushRemote: String?
        }
        let encodedId = encodePathSegment(worktreeId)
        return try await send(
            method: "POST",
            path: "/api/worktrees/\(encodedId)/backup",
            body: Body(pushRemote: pushRemote?.nilIfEmpty)
        )
    }

    public func pruneWorktree(worktreeId: String) async throws -> PruneWorktreeResponse {
        let encodedId = encodePathSegment(worktreeId)
        return try await send(
            method: "POST",
            path: "/api/worktrees/\(encodedId)/prune",
            body: EmptyBody()
        )
    }

    // MARK: - Mesh Nodes & Bridge Approvals

    public func registerNode(
        id: String,
        name: String,
        kind: NodeDisplayKind,
        endpoint: String? = nil,
        capabilities: [String] = []
    ) async throws -> NodeRecord {
        struct Body: Encodable {
            let id: String
            let name: String
            let kind: String
            let endpoint: String?
            let capabilities: [String]
        }
        let body = Body(
            id: id,
            name: name,
            kind: kind.rawValue,
            endpoint: endpoint?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            capabilities: capabilities
        )
        let response: NodeWrapperResponse = try await send(method: "POST", path: "/api/nodes", body: body)
        return response.node
    }

    public func setNodePolicy(
        nodeId: String,
        online: Bool? = nil,
        allowedCapabilities: [String]? = nil
    ) async throws -> NodeRecord {
        struct Body: Encodable {
            let online: Bool?
            let allowedCapabilities: [String]?
        }
        let encodedId = encodePathSegment(nodeId)
        let response: NodeWrapperResponse = try await send(
            method: "POST",
            path: "/api/nodes/\(encodedId)/policy",
            body: Body(online: online, allowedCapabilities: allowedCapabilities)
        )
        return response.node
    }

    public func pairPeerNode(
        pairingUrl: String,
        id: String? = nil,
        name: String? = nil,
        kind: NodeDisplayKind? = nil
    ) async throws -> PairPeerResponse {
        struct Body: Encodable {
            let pairingUrl: String
            let id: String?
            let name: String?
            let kind: String?
        }
        let body = Body(
            pairingUrl: pairingUrl.trimmingCharacters(in: .whitespacesAndNewlines),
            id: id?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            name: name?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            kind: kind?.rawValue
        )
        return try await send(
            method: "POST",
            path: "/api/nodes/pair-peer",
            body: body,
            timeoutInterval: 15
        )
    }

    public func pingNodes(nodeId: String? = nil) async throws -> NodePingResponse {
        struct Body: Encodable {
            let nodeId: String?
        }
        let cleaned = nodeId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        return try await send(
            method: "POST",
            path: "/api/nodes/ping",
            body: Body(nodeId: cleaned),
            timeoutInterval: 20
        )
    }

    public func fetchNodeBootstrapScript(
        host: String,
        kind: NodeDisplayKind = .linuxVps
    ) async throws -> NodeBootstrapScriptResponse {
        let cleanedHost = host.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedKind: NodeDisplayKind = switch kind {
        case .linuxVps, .raspberryPi, .mac:
            kind
        case .windowsGpu, .dockerSwarm:
            .linuxVps
        }
        let items = [
            URLQueryItem(name: "host", value: cleanedHost),
            URLQueryItem(name: "kind", value: resolvedKind.rawValue),
        ]
        return try await send(
            method: "GET",
            path: "/api/nodes/bootstrap-script",
            queryItems: items
        )
    }

    public func dispatchBridgeTask(
        targetNodeId: String,
        targetHarness: String,
        prompt: String,
        sourceHarness: String = "human",
        requiresApproval: Bool = false
    ) async throws -> BridgeTaskRecord {
        struct Body: Encodable {
            let sourceHarness: String
            let targetNodeId: String
            let targetHarness: String
            let prompt: String
            let requiresApproval: Bool
        }
        let body = Body(
            sourceHarness: sourceHarness,
            targetNodeId: targetNodeId,
            targetHarness: targetHarness,
            prompt: prompt,
            requiresApproval: requiresApproval
        )
        let response: TaskWrapperResponse = try await send(method: "POST", path: "/api/bridge/dispatch", body: body)
        return response.task
    }

    public func approveBridgeTask(taskId: String) async throws -> BridgeTaskRecord {
        let encodedId = encodePathSegment(taskId)
        let response: TaskWrapperResponse = try await send(
            method: "POST",
            path: "/api/bridge/tasks/\(encodedId)/approve",
            body: EmptyBody()
        )
        return response.task
    }

    public func rejectBridgeTask(taskId: String) async throws -> BridgeTaskRecord {
        let encodedId = encodePathSegment(taskId)
        let response: TaskWrapperResponse = try await send(
            method: "POST",
            path: "/api/bridge/tasks/\(encodedId)/reject",
            body: EmptyBody()
        )
        return response.task
    }

    public func attachMcpServer(
        id: String? = nil,
        kind: McpAttachmentKind,
        name: String,
        transport: McpTransportKind = .stdio,
        commandOrUrl: String,
        config: [String: String]? = nil
    ) async throws -> McpAttachmentRecord {
        struct Body: Encodable {
            let id: String?
            let kind: String
            let name: String
            let transport: String
            let commandOrUrl: String
            let config: [String: String]?
        }
        let body = Body(
            id: id?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            kind: kind.rawValue,
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            transport: transport.rawValue,
            commandOrUrl: commandOrUrl.trimmingCharacters(in: .whitespacesAndNewlines),
            config: config
        )
        let response: McpAttachmentWrapperResponse = try await send(
            method: "POST",
            path: "/api/mcp/attachments",
            body: body
        )
        return response.attachment
    }

    // MARK: - Mobile / Remote Pairing

    public func createPairing(baseUrl: String? = nil) async throws -> PairingCreateResult {
        struct Body: Encodable {
            let baseUrl: String?
        }
        return try await send(
            method: "POST",
            path: "/api/pair/create",
            body: Body(baseUrl: baseUrl?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty)
        )
    }

    public func redeemPairing(
        targetBaseURL: String? = nil,
        code: String,
        label: String,
        tlsFingerprintSha256: String? = nil
    ) async throws -> PairingRedeemResult {
        struct Body: Encodable {
            let code: String
            let label: String
        }
        return try await send(
            method: "POST",
            path: "/api/pair/redeem",
            body: Body(code: code, label: label),
            overrideBaseURL: targetBaseURL,
            overrideTLSFingerprintSha256: tlsFingerprintSha256,
            includeAuthHeader: false
        )
    }

    // MARK: - Opt-In Same-Owner iCloud Keychain Bootstrap & Revocable Device Grants

    public func fetchBootstrapStatus() async throws -> BootstrapStatusResponse {
        try await send(
            method: "GET",
            path: "/api/pair/bootstrap/status",
            timeoutInterval: 15
        )
    }

    public func enableBootstrap(
        ttlHours: Int? = nil,
        rotate: Bool? = nil
    ) async throws -> BootstrapEnableResponse {
        struct Body: Encodable {
            let ttlHours: Int?
            let rotate: Bool?
        }
        return try await send(
            method: "POST",
            path: "/api/pair/bootstrap/enable",
            body: Body(ttlHours: ttlHours, rotate: rotate),
            timeoutInterval: 15
        )
    }

    public func disableBootstrap() async throws -> BootstrapDisableResponse {
        try await send(
            method: "POST",
            path: "/api/pair/bootstrap/disable",
            body: EmptyBody(),
            timeoutInterval: 15
        )
    }

    public func redeemBootstrap(
        baseURL: String? = nil,
        bootstrapSecret: String,
        deviceId: String,
        deviceLabel: String,
        devicePublicKey: String,
        requestedScopes: [String] = DeviceGrantScope.defaultWatchOnlyScopes,
        tlsFingerprintSha256: String? = nil
    ) async throws -> BootstrapRedeemPendingResponse {
        struct Body: Encodable {
            let bootstrapSecret: String
            let deviceId: String
            let deviceLabel: String
            let devicePublicKey: String
            let requestedScopes: [String]
        }
        let cleanedSecret = bootstrapSecret.trimmingCharacters(in: .whitespacesAndNewlines)
        guard CloudBootstrapStore.isValidBootstrapSecretFormat(cleanedSecret) else {
            throw CloudBootstrapError.invalidBootstrapSecret
        }
        let cleanScopes = DeviceGrantScope.sanitizeRequestedScopes(requestedScopes)
        return try await send(
            method: "POST",
            path: "/api/pair/bootstrap/redeem",
            body: Body(
                bootstrapSecret: cleanedSecret,
                deviceId: deviceId.trimmingCharacters(in: .whitespacesAndNewlines),
                deviceLabel: deviceLabel.trimmingCharacters(in: .whitespacesAndNewlines),
                devicePublicKey: devicePublicKey.trimmingCharacters(in: .whitespacesAndNewlines),
                requestedScopes: cleanScopes
            ),
            overrideBaseURL: baseURL,
            overrideTLSFingerprintSha256: tlsFingerprintSha256,
            includeAuthHeader: false,
            timeoutInterval: 15
        )
    }

    public func fetchPendingEnrollments() async throws -> [PendingEnrollmentRecord] {
        let response: PendingEnrollmentsListResponse = try await send(
            method: "GET",
            path: "/api/pair/enrollments",
            timeoutInterval: 15
        )
        return response.enrollments
    }

    public func approveEnrollment(
        enrollmentId: String,
        scopes: [String] = DeviceGrantScope.defaultWatchOnlyScopes
    ) async throws -> EnrollmentDecisionResponse {
        struct Body: Encodable {
            let scopes: [String]
        }
        let encodedId = encodeStrictPathSegment(enrollmentId)
        let cleanScopes = DeviceGrantScope.sanitizeRequestedScopes(scopes)
        return try await send(
            method: "POST",
            path: "/api/pair/enrollments/\(encodedId)/approve",
            body: Body(scopes: cleanScopes),
            timeoutInterval: 15
        )
    }

    public func denyEnrollment(enrollmentId: String) async throws -> EnrollmentDecisionResponse {
        let encodedId = encodeStrictPathSegment(enrollmentId)
        return try await send(
            method: "POST",
            path: "/api/pair/enrollments/\(encodedId)/deny",
            body: EmptyBody(),
            timeoutInterval: 15
        )
    }

    public func claimEnrollment(
        baseURL: String? = nil,
        enrollmentId: String,
        claimSecret: String,
        deviceId: String,
        devicePublicKey: String,
        tlsFingerprintSha256: String? = nil
    ) async throws -> EnrollmentClaimResponse {
        struct Body: Encodable {
            let claimSecret: String
            let deviceId: String
            let devicePublicKey: String
        }
        let encodedId = encodeStrictPathSegment(enrollmentId)
        let response: EnrollmentClaimResponse = try await send(
            method: "POST",
            path: "/api/pair/enrollments/\(encodedId)/claim",
            body: Body(
                claimSecret: claimSecret.trimmingCharacters(in: .whitespacesAndNewlines),
                deviceId: deviceId.trimmingCharacters(in: .whitespacesAndNewlines),
                devicePublicKey: devicePublicKey.trimmingCharacters(in: .whitespacesAndNewlines)
            ),
            overrideBaseURL: baseURL,
            overrideTLSFingerprintSha256: tlsFingerprintSha256,
            includeAuthHeader: false,
            timeoutInterval: 15
        )
        if let token = response.deviceToken, !token.isEmpty {
            guard CloudBootstrapStore.isValidDeviceGrantTokenFormat(token) else {
                throw CloudBootstrapError.invalidDeviceToken
            }
        }
        return response
    }

    public func fetchDeviceGrants() async throws -> [DeviceGrantPublicRecord] {
        let response: DeviceGrantsListResponse = try await send(
            method: "GET",
            path: "/api/pair/grants",
            timeoutInterval: 15
        )
        return response.grants
    }

    public func revokeDeviceGrant(grantId: String) async throws -> DeviceGrantRevokeResponse {
        let encodedId = encodeStrictPathSegment(grantId)
        return try await send(
            method: "DELETE",
            path: "/api/pair/grants/\(encodedId)",
            timeoutInterval: 15
        )
    }

    // MARK: - Window Glass Milestone 1 Relay (/api/window-glass/* ONLY)

    public func fetchWindowGlassSessions(includeStopped: Bool = false) async throws -> [GlassSessionState] {
        let queryItems = includeStopped ? [URLQueryItem(name: "includeStopped", value: "true")] : []
        let response: GlassSessionsListResponse = try await send(
            method: "GET",
            path: "/api/window-glass/sessions",
            queryItems: queryItems,
            timeoutInterval: 15
        )
        return response.sessions
    }

    public func fetchWindowGlassSession(sessionId: String) async throws -> GlassSessionState {
        let encodedId = encodeStrictPathSegment(sessionId)
        let response: GlassSessionResponse = try await send(
            method: "GET",
            path: "/api/window-glass/sessions/\(encodedId)",
            timeoutInterval: 15
        )
        return response.session
    }

    public func createWindowGlassSession(
        _ payload: GlassCreateSessionRequest
    ) async throws -> GlassCreateSessionResponse {
        try await send(
            method: "POST",
            path: "/api/window-glass/sessions",
            body: payload,
            timeoutInterval: 15
        )
    }

    public func updateWindowGlassState(
        sessionId: String,
        hostSecret: String? = nil,
        state: GlassStateUpdateRequest
    ) async throws -> GlassSessionState {
        let encodedId = encodeStrictPathSegment(sessionId)
        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/state",
            queryItems: [],
            accept: "application/json",
            includeAuthHeader: true,
            timeoutInterval: 15
        )
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        if let hostSecret, !hostSecret.isEmpty {
            request.setValue(hostSecret, forHTTPHeaderField: "X-Glass-Host-Secret")
        }
        request.httpBody = try encoder.encode(state)
        let response: GlassSessionResponse = try await execute(request)
        return response.session
    }

    public func stopWindowGlassSession(
        sessionId: String,
        clientId: String? = nil,
        reason: GlassStopReason? = nil,
        hostSecret: String? = nil
    ) async throws -> GlassSessionState {
        struct Body: Encodable {
            let clientId: String?
            let reason: String?
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/stop",
            queryItems: [],
            accept: "application/json",
            includeAuthHeader: true,
            timeoutInterval: 15
        )
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        if let hostSecret, !hostSecret.isEmpty {
            request.setValue(hostSecret, forHTTPHeaderField: "X-Glass-Host-Secret")
        }
        request.httpBody = try encoder.encode(Body(clientId: clientId, reason: reason?.rawValue))
        let response: GlassSessionResponse = try await execute(request)
        return response.session
    }

    public func uploadWindowGlassFrame(
        sessionId: String,
        hostSecret: String? = nil,
        chunk: GlassEncodedChunk
    ) async throws -> GlassFrameUploadResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/frames",
            queryItems: [],
            accept: "application/json",
            includeAuthHeader: true,
            timeoutInterval: 10
        )
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.setValue(String(chunk.frameSeq), forHTTPHeaderField: "X-Glass-Frame-Seq")
        request.setValue(chunk.codec.rawValue, forHTTPHeaderField: "X-Glass-Codec")
        request.setValue(String(chunk.flags.rawValue), forHTTPHeaderField: "X-Glass-Flags")
        request.setValue(String(chunk.captureMs), forHTTPHeaderField: "X-Glass-Capture-Ms")
        request.setValue(String(chunk.encodeUs), forHTTPHeaderField: "X-Glass-Encode-Us")
        request.setValue(String(chunk.echoInputSeq), forHTTPHeaderField: "X-Glass-Echo-Input-Seq")
        request.setValue(String(chunk.widthPx), forHTTPHeaderField: "X-Glass-Width")
        request.setValue(String(chunk.heightPx), forHTTPHeaderField: "X-Glass-Height")
        if let hostSecret, !hostSecret.isEmpty {
            request.setValue(hostSecret, forHTTPHeaderField: "X-Glass-Host-Secret")
        }
        request.httpBody = chunk.payload
        return try await execute(request)
    }

    public func requestWindowGlassKeyframe(
        sessionId: String,
        clientId: String? = nil
    ) async throws -> GlassKeyframeResponse {
        struct Body: Encodable {
            let clientId: String?
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/keyframe",
            body: Body(clientId: clientId),
            timeoutInterval: 10
        )
    }

    public func takeOverWindowGlass(
        sessionId: String,
        clientId: String,
        label: String?,
        expectedWindowId: String,
        expectedWindowInstanceId: String,
        expectedOwnerPid: Int
    ) async throws -> GlassControlResponse {
        struct Body: Encodable {
            let clientId: String
            let label: String?
            let expectedWindowId: String
            let expectedWindowInstanceId: String
            let expectedOwnerPid: Int
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/control/takeover",
            body: Body(
                clientId: clientId,
                label: label,
                expectedWindowId: expectedWindowId,
                expectedWindowInstanceId: expectedWindowInstanceId,
                expectedOwnerPid: expectedOwnerPid
            ),
            timeoutInterval: 15
        )
    }

    public func releaseWindowGlassControl(
        sessionId: String,
        clientId: String,
        controlEpoch: Int? = nil
    ) async throws -> GlassControlResponse {
        struct Body: Encodable {
            let clientId: String
            let controlEpoch: Int?
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/control/release",
            body: Body(clientId: clientId, controlEpoch: controlEpoch),
            timeoutInterval: 15
        )
    }

    public func sendWindowGlassInput(
        sessionId: String,
        clientId: String,
        controlEpoch: Int,
        expectedWindowId: String,
        expectedWindowInstanceId: String,
        expectedOwnerPid: Int,
        inputSeq: Int,
        clientSentMs: Double,
        event: GlassInputEvent
    ) async throws -> GlassInputAcceptedResponse {
        struct Body: Encodable {
            let clientId: String
            let controlEpoch: Int
            let expectedWindowId: String
            let expectedWindowInstanceId: String
            let expectedOwnerPid: Int
            let inputSeq: Int
            let clientSentMs: Double
            let event: GlassInputEvent
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/window-glass/sessions/\(encodedId)/input",
            body: Body(
                clientId: clientId,
                controlEpoch: controlEpoch,
                expectedWindowId: expectedWindowId,
                expectedWindowInstanceId: expectedWindowInstanceId,
                expectedOwnerPid: expectedOwnerPid,
                inputSeq: inputSeq,
                clientSentMs: clientSentMs,
                event: event
            ),
            timeoutInterval: 10
        )
    }

    /// Streams raw `VGLS` 48-byte-framed binary packets from `/api/window-glass/sessions/:id/stream`
    /// using chunked `URLSessionDataDelegate` callbacks (zero per-byte async overhead).
    public func windowGlassFrameStream(
        sessionId: String,
        clientId: String,
        role: String = "watch"
    ) -> AsyncThrowingStream<GlassFramePacket, Error> {
        let current = self.config
        let baseConfig = self.sseSession.configuration
        let streamPinner = HostTLSCertificatePinner(pinnedFingerprintSha256: current.tlsFingerprintSha256)
        let encodedId = encodeStrictPathSegment(sessionId)
        let queryItems = [
            URLQueryItem(name: "clientId", value: clientId),
            URLQueryItem(name: "role", value: role),
        ]

        return AsyncThrowingStream { continuation in
            do {
                let request = try Self.makeRequest(
                    config: current,
                    method: "GET",
                    path: "/api/window-glass/sessions/\(encodedId)/stream",
                    queryItems: queryItems,
                    accept: "application/vnd.vibemux.window-glass+vgls",
                    includeAuthHeader: true
                )
                let delegate = GlassBinaryStreamDelegate(
                    tlsPinner: streamPinner,
                    continuation: continuation
                )
                let streamSession = URLSession(configuration: baseConfig, delegate: delegate, delegateQueue: nil)
                let task = streamSession.dataTask(with: request)
                continuation.onTermination = { _ in
                    task.cancel()
                    streamSession.invalidateAndCancel()
                }
                task.resume()
            } catch {
                continuation.finish(throwing: Self.mapError(error))
            }
        }
    }

    /// Streams Mac-host SSE control/input/keyframe/stop events from `/api/window-glass/sessions/:id/host-events`
    /// using a chunked `URLSessionDataDelegate` that preserves blank `\n\n` SSE frame delimiters
    /// (unlike `URLSession.AsyncBytes.lines`, which skips empty lines on Apple platforms).
    public func windowGlassHostEventsStream(
        sessionId: String,
        hostSecret: String? = nil
    ) -> AsyncThrowingStream<GlassHostSSEEvent, Error> {
        let current = self.config
        let baseConfig = self.sseSession.configuration
        let streamPinner = HostTLSCertificatePinner(pinnedFingerprintSha256: current.tlsFingerprintSha256)
        let jsonDecoder = self.decoder
        let encodedId = encodeStrictPathSegment(sessionId)

        return AsyncThrowingStream { continuation in
            do {
                var request = try Self.makeRequest(
                    config: current,
                    method: "GET",
                    path: "/api/window-glass/sessions/\(encodedId)/host-events",
                    queryItems: [],
                    accept: "text/event-stream",
                    includeAuthHeader: true
                )
                if let hostSecret, !hostSecret.isEmpty {
                    request.setValue(hostSecret, forHTTPHeaderField: "X-Glass-Host-Secret")
                }
                let delegate = GlassHostSSEStreamDelegate(
                    tlsPinner: streamPinner,
                    decoder: jsonDecoder,
                    continuation: continuation
                )
                let streamSession = URLSession(configuration: baseConfig, delegate: delegate, delegateQueue: nil)
                let task = streamSession.dataTask(with: request)
                continuation.onTermination = { _ in
                    task.cancel()
                    streamSession.invalidateAndCancel()
                }
                task.resume()
            } catch {
                continuation.finish(throwing: Self.mapError(error))
            }
        }
    }

    // MARK: - Bluebox Voice Relay

    public func fetchVoiceHealth() async throws -> VoiceHealthResponse {
        try await send(method: "GET", path: "/api/voice/health", timeoutInterval: 30)
    }

    public func speakVoice(
        text: String,
        voiceId: String? = nil,
        modelId: String? = nil,
        speed: Double? = nil
    ) async throws -> VoiceSpeakResult {
        struct Body: Encodable {
            let text: String
            let voiceId: String?
            let modelId: String?
            let speed: Double?
        }

        let body = Body(
            text: text,
            voiceId: voiceId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            modelId: modelId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            speed: speed
        )

        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/voice/speak",
            queryItems: [],
            accept: "audio/wav",
            includeAuthHeader: true,
            timeoutInterval: 30
        )
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = try encoder.encode(body)

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            if let rejection = tlsPinner.consumeLastRejectionReason() {
                throw DaemonClientError.networkError(rejection)
            }
            throw Self.mapError(error)
        }

        try Self.validateHTTPResponse(response: response, bodyData: data)

        let http = response as? HTTPURLResponse
        let engine = http?.value(forHTTPHeaderField: "X-Vibemux-Voice-Engine")?.nilIfEmpty
        let resolvedVoiceId = http?.value(forHTTPHeaderField: "X-Vibemux-Voice-Id")?.nilIfEmpty
        let latencyMs = http?.value(forHTTPHeaderField: "X-Vibemux-Voice-Latency-Ms").flatMap(Double.init)
        let contentType = http?.value(forHTTPHeaderField: "Content-Type")?.nilIfEmpty

        return VoiceSpeakResult(
            audioData: data,
            engine: engine,
            voiceId: resolvedVoiceId,
            latencyMs: latencyMs,
            contentType: contentType
        )
    }

    public func transcribeVoice(
        wavData: Data,
        model: String? = nil
    ) async throws -> VoiceTranscribeResponse {
        var items: [URLQueryItem] = []
        if let cleanModel = model?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty {
            items.append(URLQueryItem(name: "model", value: cleanModel))
        }

        var request = try Self.makeRequest(
            config: config,
            method: "POST",
            path: "/api/voice/transcribe",
            queryItems: items,
            accept: "application/json",
            includeAuthHeader: true,
            timeoutInterval: 30
        )
        request.setValue("audio/wav", forHTTPHeaderField: "Content-Type")
        request.httpBody = wavData

        return try await execute(request)
    }

    // MARK: - Discovered Local Chats & SSH Devices

    public func fetchDiscoveredChats(
        limit: Int = 40,
        source: DiscoveredChatSource? = nil
    ) async throws -> DiscoveredChatsListResponse {
        var items = [URLQueryItem(name: "limit", value: String(limit))]
        if let source {
            items.append(URLQueryItem(name: "source", value: source.rawValue))
        }
        return try await send(method: "GET", path: "/api/chats/discovered", queryItems: items)
    }

    public func fetchDiscoveredChatDetail(
        source: DiscoveredChatSource,
        id: String
    ) async throws -> DiscoveredChatDetail {
        let encodedSource = encodePathSegment(source.rawValue)
        let encodedId = encodePathSegment(id)
        let response: DiscoveredChatDetailResponse = try await send(
            method: "GET",
            path: "/api/chats/discovered/\(encodedSource)/\(encodedId)"
        )
        return response.chat
    }

    public func resumeDiscoveredChat(
        source: DiscoveredChatSource,
        id: String,
        cwd: String? = nil,
        permissionMode: PermissionMode? = nil
    ) async throws -> ResumeDiscoveredChatResponse {
        struct Body: Encodable {
            let cwd: String?
            let permissionMode: String?
        }
        let encodedSource = encodePathSegment(source.rawValue)
        let encodedId = encodePathSegment(id)
        let body = Body(
            cwd: cwd?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            permissionMode: permissionMode?.rawValue
        )
        return try await send(
            method: "POST",
            path: "/api/chats/discovered/\(encodedSource)/\(encodedId)/resume",
            body: body
        )
    }

    public func fetchSshHosts() async throws -> [SshHostRecord] {
        let response: SshHostsResponse = try await send(method: "GET", path: "/api/devices/ssh-hosts")
        return response.hosts
    }

    public func openSshSession(
        host: String,
        projectId: String? = nil,
        command: String? = nil
    ) async throws -> SshSessionResponse {
        struct Body: Encodable {
            let host: String
            let projectId: String?
            let command: String?
        }
        let body = Body(
            host: host.trimmingCharacters(in: .whitespacesAndNewlines),
            projectId: projectId?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            command: command?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        )
        return try await send(method: "POST", path: "/api/devices/ssh-session", body: body)
    }

    // MARK: - Safety Posture & User Config / init.lua

    public func getPosture() async throws -> SafetyPosture {
        let response: PostureResponse = try await send(method: "GET", path: "/api/posture")
        return response.posture
    }

    public func setPosture(_ posture: SafetyPosture) async throws -> SafetyPosture {
        struct Body: Encodable {
            let posture: String
        }
        let response: PostureResponse = try await send(
            method: "PUT",
            path: "/api/posture",
            body: Body(posture: posture.rawValue)
        )
        return response.posture
    }

    public func fetchConfig() async throws -> DaemonConfigResponse {
        try await send(method: "GET", path: "/api/config")
    }

    public func updateUserConfig(
        config userConfig: DaemonUserConfig? = nil,
        initLuaRaw: String? = nil
    ) async throws -> DaemonConfigResponse {
        struct Body: Encodable {
            let config: DaemonUserConfig?
            let initLuaRaw: String?
        }
        return try await send(
            method: "PUT",
            path: "/api/config",
            body: Body(config: userConfig, initLuaRaw: initLuaRaw)
        )
    }

    // MARK: - Wave C: Pinned Vibe Coordinator & Discovered Chat Handoff

    public func fetchCoordinator() async throws -> CoordinatorStatusResponse {
        try await send(method: "GET", path: "/api/coordinator")
    }

    public func setCoordinatorBrain(_ brain: CoordinatorBrain) async throws -> CoordinatorStatusResponse {
        struct Body: Encodable {
            let brain: String
        }
        return try await send(
            method: "PUT",
            path: "/api/coordinator/brain",
            body: Body(brain: brain.rawValue)
        )
    }

    public func sendCoordinator(
        text: String,
        mode: CoordinatorSendMode? = nil,
        submit: Bool? = true,
        paste: Bool? = nil,
        clientId: String? = nil,
        clientKind: ControlClientKind? = nil,
        controlEpoch: Int? = nil,
        role: SessionControlRole? = nil
    ) async throws -> CoordinatorSendResponse {
        struct Body: Encodable {
            let text: String
            let mode: String?
            let submit: Bool?
            let paste: Bool?
            let clientId: String?
            let clientKind: String?
            let controlEpoch: Int?
            let role: String?
        }
        return try await send(
            method: "POST",
            path: "/api/coordinator/send",
            body: Body(
                text: text,
                mode: mode?.rawValue,
                submit: submit,
                paste: paste,
                clientId: clientId,
                clientKind: clientKind?.rawValue,
                controlEpoch: controlEpoch,
                role: role?.rawValue
            )
        )
    }

    public func handoffDiscoveredChatToCoordinator(
        source: DiscoveredChatSource,
        id: String,
        prompt: String? = nil
    ) async throws -> HandoffDiscoveredChatResponse {
        struct Body: Encodable {
            let prompt: String?
        }
        let encodedSource = encodePathSegment(source.rawValue)
        let encodedId = encodePathSegment(id)
        let cleanedPrompt = prompt?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        return try await send(
            method: "POST",
            path: "/api/chats/discovered/\(encodedSource)/\(encodedId)/handoff",
            body: Body(prompt: cleanedPrompt)
        )
    }

    // MARK: - Wave E: Nubstack Vault, Remote Screen VNC, Live Preview URLs & Proxy, Antigravity Control

    public func fetchVaultStatus() async throws -> VaultStatusResponse {
        try await send(method: "GET", path: "/api/vault/status", timeoutInterval: 10)
    }

    public func searchVault(
        query: String,
        limit: Int = 12,
        includeSecrets: Bool = true,
        kind: VaultSearchKind = .all
    ) async throws -> VaultSearchResponse {
        let clampedLimit = min(max(limit, 1), 50)
        var items = [
            URLQueryItem(name: "q", value: query),
            URLQueryItem(name: "limit", value: String(clampedLimit)),
            URLQueryItem(name: "includeSecrets", value: includeSecrets ? "true" : "false"),
        ]
        if kind != .all {
            items.append(URLQueryItem(name: "kind", value: kind.rawValue))
        }
        return try await send(method: "GET", path: "/api/vault/search", queryItems: items, timeoutInterval: 10)
    }

    public func fetchVaultItemDetail(id: String) async throws -> VaultItemDetailResponse {
        let encodedId = encodePathSegment(id)
        return try await send(method: "GET", path: "/api/vault/items/\(encodedId)", timeoutInterval: 10)
    }

    public func setNodeScreenUrl(
        nodeId: String,
        vncUrl: String?
    ) async throws -> NodeScreenResponse {
        struct Body: Encodable {
            let vncUrl: String?

            enum CodingKeys: String, CodingKey {
                case vncUrl
            }

            func encode(to encoder: Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                if let vncUrl {
                    try container.encode(vncUrl, forKey: .vncUrl)
                } else {
                    try container.encodeNil(forKey: .vncUrl)
                }
            }
        }
        let encodedId = encodePathSegment(nodeId)
        let cleaned = vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        return try await send(
            method: "PUT",
            path: "/api/nodes/\(encodedId)/screen",
            body: Body(vncUrl: cleaned)
        )
    }

    public func fetchSessionPreviewUrls(sessionId: String) async throws -> PreviewUrlsResponse {
        let encodedId = encodePathSegment(sessionId)
        return try await send(method: "GET", path: "/api/sessions/\(encodedId)/preview-urls")
    }

    public func createPreviewSession() async throws -> PreviewSessionResponse {
        try await send(method: "POST", path: "/api/preview/session", body: EmptyBody())
    }

    public func createAntigravityChat(
        prompt: String,
        title: String? = nil,
        model: AntigravityModelTier? = nil,
        tags: [String]? = nil
    ) async throws -> AntigravityCreateResponse {
        struct Body: Encodable {
            let prompt: String
            let title: String?
            let model: String?
            let tags: [String]?
        }
        let cleanedTags = tags?
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        let body = Body(
            prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines),
            title: title?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            model: model?.rawValue,
            tags: (cleanedTags?.isEmpty == false) ? cleanedTags : nil
        )
        return try await send(
            method: "POST",
            path: "/api/chats/antigravity/create",
            body: body,
            timeoutInterval: 20
        )
    }

    public func updateAntigravityChat(
        id: String,
        title: String? = nil,
        pinned: Bool? = nil,
        starred: Bool? = nil,
        archived: Bool? = nil
    ) async throws -> AntigravityUpdateResponse {
        struct Body: Encodable {
            let title: String?
            let pinned: Bool?
            let starred: Bool?
            let archived: Bool?
        }
        let encodedId = encodePathSegment(id)
        let body = Body(
            title: title?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            pinned: pinned,
            starred: starred,
            archived: archived
        )
        return try await send(
            method: "PATCH",
            path: "/api/chats/antigravity/\(encodedId)",
            body: body,
            timeoutInterval: 15
        )
    }

    // MARK: - Wave G: Same-ID Antigravity Continuation & Optional Local Smithers Automations

    public func fetchAntigravityEligibility(id: String) async throws -> AntigravityContinuationEligibility {
        struct Envelope: Decodable {
            let eligibility: AntigravityContinuationEligibility?
            let continuation: AntigravityContinuationEligibility?
            let direct: AntigravityContinuationEligibility?

            enum CodingKeys: String, CodingKey {
                case eligibility
                case continuation
            }

            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: CodingKeys.self)
                self.eligibility = try c.decodeIfPresent(AntigravityContinuationEligibility.self, forKey: .eligibility)
                self.continuation = try c.decodeIfPresent(AntigravityContinuationEligibility.self, forKey: .continuation)
                if self.eligibility == nil && self.continuation == nil {
                    self.direct = try AntigravityContinuationEligibility(from: decoder)
                } else {
                    self.direct = nil
                }
            }
        }
        let encodedId = encodePathSegment(id)
        let envelope: Envelope = try await send(
            method: "GET",
            path: "/api/chats/discovered/antigravity/\(encodedId)/eligibility",
            timeoutInterval: 15
        )
        if let resolved = envelope.eligibility ?? envelope.continuation ?? envelope.direct {
            return resolved
        }
        throw DaemonClientError.decodingError("Missing Antigravity continuation eligibility payload.")
    }

    public func continueAntigravityChat(
        id: String,
        text: String,
        idempotencyKey: String,
        title: String? = nil,
        allowWhileActive: Bool = false
    ) async throws -> AntigravityContinueResponse {
        struct Body: Encodable {
            let text: String
            let idempotencyKey: String
            let title: String?
            let allowWhileActive: Bool
        }
        let encodedId = encodePathSegment(id)
        let body = Body(
            text: text,
            idempotencyKey: idempotencyKey,
            title: title?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            allowWhileActive: allowWhileActive
        )
        return try await send(
            method: "POST",
            path: "/api/chats/discovered/antigravity/\(encodedId)/continue",
            body: body,
            timeoutInterval: 25
        )
    }

    func fetchModelConnections() async throws -> [ModelConnection] {
        let result: ModelConnectionsResponse = try await send(method: "GET", path: "/api/model-connections")
        return result.connections
    }

    func saveModelConnection(_ draft: ModelConnectionDraft, host: String) async throws -> ModelConnection {
        try requireModelConnectionHost(host)
        if let message = draft.validationMessage(daemonURL: config.baseURL) {
            throw DaemonClientError.networkError(message)
        }
        let id = draft.original?.id
        let path = "/api/model-connections" + (id.map { "/" + encodeStrictPathSegment($0) } ?? "")
        let result: ModelConnectionResponse = try await send(method: id == nil ? "POST" : "PATCH", path: path, body: draft.mutation)
        return result.connection
    }

    private func requireModelConnectionHost(_ host: String) throws {
        guard host == config.baseURL else {
            throw DaemonClientError.networkError("The paired daemon changed. Reopen Model Connections on the current host.")
        }
    }

    func checkModelConnection(_ connection: ModelConnection, host: String) async throws {
        struct Probe: Decodable { let ok: Bool; let modelId: String }
        try requireModelConnectionHost(host)
        let result: Probe = try await send(method: "POST", path: "/api/model-connections/\(encodeStrictPathSegment(connection.id))/test",
                                           timeoutInterval: 20)
        guard result.ok, result.modelId == connection.modelId else {
            throw DaemonClientError.decodingError("The endpoint did not confirm the selected model ID.")
        }
    }

    func deleteModelConnection(_ id: String, host: String) async throws {
        try requireModelConnectionHost(host)
        struct Acknowledgement: Decodable { let ok: Bool }
        let result: Acknowledgement = try await send(method: "DELETE", path: "/api/model-connections/\(encodeStrictPathSegment(id))")
        guard result.ok else { throw DaemonClientError.decodingError("The host did not confirm deletion.") }
    }

    func fetchFusions(projectId: String, scope: FusionScope) async throws -> FusionOverview {
        try await send(
            method: "GET", path: "/api/automations/fusions",
            queryItems: [URLQueryItem(name: "projectId", value: projectId), URLQueryItem(name: "scope", value: scope.rawValue)],
            timeoutInterval: 25
        )
    }

    func startFusionReview(_ request: FusionReviewRequest) async throws -> FusionRunResponse {
        try await send(method: "POST", path: "/api/automations/fusions", body: request, timeoutInterval: 25)
    }

    func fetchFusionRun(projectId: String, id: String) async throws -> FusionRunResponse {
        try await send(
            method: "GET", path: "/api/automations/fusions/\(encodeStrictPathSegment(id))",
            queryItems: [URLQueryItem(name: "projectId", value: projectId)],
            timeoutInterval: 15
        )
    }

    public func fetchAutomations(projectId: String) async throws -> AutomationsResponse {
        let items = [URLQueryItem(name: "projectId", value: projectId)]
        return try await send(
            method: "GET",
            path: "/api/automations",
            queryItems: items,
            timeoutInterval: 20
        )
    }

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
    ) async throws -> AutomationMutationResponse {
        struct Body: Encodable {
            let projectId: String
            let id: String
            let flowId: String
            let cron: String
            let timezone: String?
            let overlap: String?
            let catchUp: String?
            let maxCatchUp: Int?
            let enabled: Bool
        }
        let body = Body(
            projectId: projectId,
            id: id.trimmingCharacters(in: .whitespacesAndNewlines),
            flowId: flowId.trimmingCharacters(in: .whitespacesAndNewlines),
            cron: cron.trimmingCharacters(in: .whitespacesAndNewlines),
            timezone: timezone?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            overlap: overlap?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            catchUp: catchUp?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
            maxCatchUp: maxCatchUp,
            enabled: enabled
        )
        return try await send(
            method: "POST",
            path: "/api/automations/register",
            body: body,
            timeoutInterval: 20
        )
    }

    public func pauseAutomation(projectId: String, id: String) async throws -> AutomationMutationResponse {
        struct Body: Encodable {
            let projectId: String
            let triggerId: String
        }
        let encodedId = encodeStrictPathSegment(id)
        return try await send(
            method: "POST",
            path: "/api/automations/\(encodedId)/pause",
            body: Body(projectId: projectId, triggerId: id),
            timeoutInterval: 15
        )
    }

    public func resumeAutomation(projectId: String, id: String) async throws -> AutomationMutationResponse {
        struct Body: Encodable {
            let projectId: String
            let triggerId: String
        }
        let encodedId = encodeStrictPathSegment(id)
        return try await send(
            method: "POST",
            path: "/api/automations/\(encodedId)/resume",
            body: Body(projectId: projectId, triggerId: id),
            timeoutInterval: 15
        )
    }

    public func fireAutomation(
        projectId: String,
        id: String,
        occurrence: Int64
    ) async throws -> AutomationFireResponse {
        struct Body: Encodable {
            let projectId: String
            let triggerId: String
            let occurrence: Int64
        }
        let encodedId = encodeStrictPathSegment(id)
        return try await send(
            method: "POST",
            path: "/api/automations/\(encodedId)/fire",
            body: Body(projectId: projectId, triggerId: id, occurrence: occurrence),
            timeoutInterval: 20
        )
    }

    // MARK: - Wave 2B: Agent Status, Inline Approvals, Peek, Diff Files & Voice Engine APIs

    public func fetchAgentStatuses() async throws -> AgentStatusesResponse {
        try await send(
            method: "GET",
            path: "/api/agents/status",
            timeoutInterval: 10
        )
    }

    public func putSessionPrompt(
        sessionId: String,
        text: String,
        submit: Bool = true
    ) async throws -> AgentPutResponse {
        struct Body: Encodable {
            let text: String
            let submit: Bool
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/put",
            body: Body(text: text, submit: submit),
            timeoutInterval: 15
        )
    }

    public func peekSession(
        sessionId: String,
        maxChars: Int = 16_384
    ) async throws -> AgentPeekResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "GET",
            path: "/api/sessions/\(encodedId)/peek",
            queryItems: [URLQueryItem(name: "maxChars", value: String(maxChars))],
            timeoutInterval: 10
        )
    }

    public func fetchPendingApprovals(sessionId: String? = nil) async throws -> PendingApprovalsResponse {
        var queryItems: [URLQueryItem] = []
        if let sessionId, !sessionId.isEmpty {
            queryItems.append(URLQueryItem(name: "sessionId", value: sessionId))
        }
        return try await send(
            method: "GET",
            path: "/api/approvals",
            queryItems: queryItems,
            timeoutInterval: 10
        )
    }

    public func respondToApproval(
        sessionId: String,
        approvalId: String? = nil,
        decision: ApprovalResponseDecision,
        feedback: String? = nil
    ) async throws -> ApprovalRespondResponse {
        struct Body: Encodable {
            let approvalId: String?
            let decision: ApprovalResponseDecision
            let feedback: String?
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/approvals/respond",
            body: Body(approvalId: approvalId, decision: decision, feedback: feedback),
            timeoutInterval: 15
        )
    }

    public func fetchProjectDiffFiles(projectId: String) async throws -> ProjectDiffFilesResponse {
        let encodedId = encodeStrictPathSegment(projectId)
        return try await send(
            method: "GET",
            path: "/api/projects/\(encodedId)/diff/files",
            timeoutInterval: 20
        )
    }

    public func performDiffFileAction(
        projectId: String,
        path filePath: String,
        action: DiffFileActionKind
    ) async throws -> DiffFileActionResponse {
        struct Body: Encodable {
            let path: String
            let action: DiffFileActionKind
        }
        let encodedId = encodeStrictPathSegment(projectId)
        return try await send(
            method: "POST",
            path: "/api/projects/\(encodedId)/diff/file-action",
            body: Body(path: filePath, action: action),
            timeoutInterval: 20
        )
    }

    public func restoreCheckpoint(
        sessionId: String,
        checkpointId: String,
        force: Bool = false,
        rollbackConversation: Bool = false
    ) async throws -> CheckpointRestoreResponse {
        struct Body: Encodable {
            let force: Bool
            let rollbackConversation: Bool
        }
        let encodedSession = encodeStrictPathSegment(sessionId)
        let encodedCheckpoint = encodeStrictPathSegment(checkpointId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedSession)/checkpoints/\(encodedCheckpoint)/restore",
            body: Body(force: force, rollbackConversation: rollbackConversation),
            timeoutInterval: 20
        )
    }

    public func fetchVoiceConfig() async throws -> VoiceConfigSnapshot {
        try await send(
            method: "GET",
            path: "/api/voice/config",
            timeoutInterval: 10
        )
    }

    public func updateVoiceConfig(
        engine: VoiceEngineMode? = nil,
        model: String? = nil,
        vocabulary: [String]? = nil,
        cleanupRules: [VoiceCleanupRule]? = nil
    ) async throws -> VoiceConfigSnapshot {
        struct Body: Encodable {
            let engine: VoiceEngineMode?
            let model: String?
            let vocabulary: [String]?
            let cleanupRules: [VoiceCleanupRule]?
        }
        return try await send(
            method: "PATCH",
            path: "/api/voice/config",
            body: Body(engine: engine, model: model, vocabulary: vocabulary, cleanupRules: cleanupRules),
            timeoutInterval: 10
        )
    }

    public func fetchVoiceHistory(query: String? = nil, limit: Int? = nil) async throws -> VoiceHistoryListResponse {
        var queryItems: [URLQueryItem] = []
        if let query, !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            queryItems.append(URLQueryItem(name: "q", value: query))
        }
        if let limit {
            queryItems.append(URLQueryItem(name: "limit", value: String(limit)))
        }
        return try await send(
            method: "GET",
            path: "/api/voice/history",
            queryItems: queryItems,
            timeoutInterval: 10
        )
    }

    public func recordVoiceHistory(
        rawText: String,
        engine: String = "native",
        appOrProject: String = "",
        durationMs: Double = 0
    ) async throws -> VoiceHistoryRecordResponse {
        struct Body: Encodable {
            let rawText: String
            let engine: String
            let appOrProject: String
            let durationMs: Double
        }
        return try await send(
            method: "POST",
            path: "/api/voice/history",
            body: Body(rawText: rawText, engine: engine, appOrProject: appOrProject, durationMs: durationMs),
            timeoutInterval: 10
        )
    }

    public func transcribeVoiceWithDaemon(
        audioBase64: String,
        engine: VoiceEngineMode? = nil,
        appOrProject: String = "",
        durationMs: Double = 0,
        mimeType: String = "audio/wav"
    ) async throws -> DaemonVoiceTranscribeResponse {
        struct Body: Encodable {
            let audioBase64: String
            let engine: VoiceEngineMode?
            let appOrProject: String
            let durationMs: Double
            let mimeType: String
        }
        return try await send(
            method: "POST",
            path: "/api/voice/transcribe",
            body: Body(
                audioBase64: audioBase64,
                engine: engine,
                appOrProject: appOrProject,
                durationMs: durationMs,
                mimeType: mimeType
            ),
            timeoutInterval: 45
        )
    }

    // MARK: - OSC 7577 Program Resume Protocol & Trust Rules

    public func fetchSessionResumeStatus(sessionId: String) async throws -> SessionResumeStatusResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(method: "GET", path: "/api/sessions/\(encodedId)/resume")
    }

    public func clearSessionResume(sessionId: String) async throws -> SessionResumeClearResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(method: "DELETE", path: "/api/sessions/\(encodedId)/resume")
    }

    public func executeSessionResume(sessionId: String) async throws -> SessionResumeExecuteResponse {
        struct EmptyBody: Encodable {}
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/resume/execute",
            body: EmptyBody(),
            timeoutInterval: 30
        )
    }

    public func fetchResumeTrustRules() async throws -> ResumeTrustRulesResponse {
        try await send(method: "GET", path: "/api/resume/trust-rules")
    }

    public func updateResumeTrustRules(
        trustMode: ResumeTrustMode? = nil,
        trustedDirs: [String]? = nil,
        allowElevatedOptIn: Bool? = nil,
        defaultsEnabled: Bool? = nil
    ) async throws -> ResumeTrustRulesResponse {
        struct Body: Encodable {
            let trustMode: ResumeTrustMode?
            let trustedDirs: [String]?
            let allowElevatedOptIn: Bool?
            let defaultsEnabled: Bool?
        }
        return try await send(
            method: "PATCH",
            path: "/api/resume/trust-rules",
            body: Body(
                trustMode: trustMode,
                trustedDirs: trustedDirs,
                allowElevatedOptIn: allowElevatedOptIn,
                defaultsEnabled: defaultsEnabled
            )
        )
    }

    // MARK: - Rex Bridge Sessions & Blocks

    public func fetchRexStatus() async throws -> RexBridgeStatusResponse {
        try await send(method: "GET", path: "/api/rex/status", timeoutInterval: 10)
    }

    public func fetchRexSessions() async throws -> RexListSessionsResponse {
        try await send(method: "GET", path: "/api/rex/sessions", timeoutInterval: 10)
    }

    public func inspectRexSession(sessionId: String) async throws -> RexInspectSessionResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(method: "GET", path: "/api/rex/sessions/\(encodedId)", timeoutInterval: 10)
    }

    public func captureRexBlock(blockId: String, lines: Int? = nil) async throws -> RexCaptureBlockResponse {
        struct Body: Encodable {
            let lines: Int?
        }
        let encodedId = encodeStrictPathSegment(blockId)
        return try await send(
            method: "POST",
            path: "/api/rex/blocks/\(encodedId)/capture",
            body: Body(lines: lines),
            timeoutInterval: 15
        )
    }

    public func sendToRexBlock(blockId: String, text: String, submit: Bool = true) async throws -> RexSendBlockResponse {
        struct Body: Encodable {
            let text: String
            let submit: Bool
        }
        let encodedId = encodeStrictPathSegment(blockId)
        return try await send(
            method: "POST",
            path: "/api/rex/blocks/\(encodedId)/send",
            body: Body(text: text, submit: submit),
            timeoutInterval: 15
        )
    }

    // MARK: - VibeStack v0.4.3 Features (Dev Servers, Always-Resume, Keep-Awake, Undo-Close)

    public func fetchSessionDevServers(sessionId: String) async throws -> SessionDevServersResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(method: "GET", path: "/api/sessions/\(encodedId)/dev-servers")
    }

    public func setSessionAlwaysResume(
        sessionId: String,
        enabled: Bool,
        maxAttempts: Int? = nil
    ) async throws -> SessionAlwaysResumeResponse {
        struct Body: Encodable {
            let enabled: Bool
            let maxAttempts: Int?
        }
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/always-resume",
            body: Body(enabled: enabled, maxAttempts: maxAttempts)
        )
    }

    public func fetchKeepAwakeStatus() async throws -> KeepAwakeStatus {
        let res: KeepAwakeAPIResponse = try await send(method: "GET", path: "/api/keep-awake")
        return res.keepAwake
    }

    public func setKeepAwakeEnabled(_ enabled: Bool) async throws -> KeepAwakeStatus {
        struct Body: Encodable {
            let enabled: Bool
        }
        let res: KeepAwakeAPIResponse = try await send(
            method: "POST",
            path: "/api/keep-awake",
            body: Body(enabled: enabled)
        )
        return res.keepAwake
    }

    public func closeSession(
        sessionId: String,
        graceSec: Int? = nil,
        immediate: Bool = false
    ) async throws -> SessionCloseResponse {
        let encodedId = encodeStrictPathSegment(sessionId)
        var items: [URLQueryItem] = []
        if immediate {
            items.append(URLQueryItem(name: "immediate", value: "true"))
        } else if let graceSec {
            items.append(URLQueryItem(name: "graceSec", value: String(max(0, min(300, graceSec)))))
        }
        return try await send(
            method: "DELETE",
            path: "/api/sessions/\(encodedId)",
            queryItems: items
        )
    }

    public func undoCloseSession(sessionId: String) async throws -> SessionUndoCloseResponse {
        struct EmptyBody: Encodable {}
        let encodedId = encodeStrictPathSegment(sessionId)
        return try await send(
            method: "POST",
            path: "/api/sessions/\(encodedId)/undo-close",
            body: EmptyBody()
        )
    }

    public func fetchUndoCloseBuffer() async throws -> UndoCloseBufferResponse {
        try await send(method: "GET", path: "/api/sessions/undo-close")
    }

    // MARK: - Live SSE Streams (Bearer Header Auth)

    public static func decodeSSEEvent(
        frame: SSEFrame,
        decoder: JSONDecoder = JSONDecoder()
    ) -> DaemonSSEEvent? {
        guard let payloadData = frame.data.data(using: .utf8) else {
            return nil
        }
        switch frame.event {
        case "ready":
            struct ReadyPayload: Decodable { let ts: Double }
            if let ready = try? decoder.decode(ReadyPayload.self, from: payloadData) {
                return .ready(ts: ready.ts)
            }
            return nil
        case "change":
            if let change = try? decoder.decode(DaemonChangeEvent.self, from: payloadData) {
                return .change(change)
            }
            return nil
        case "chats.update":
            if let update = try? decoder.decode(ChatsUpdateEvent.self, from: payloadData) {
                return .chatsUpdate(update)
            }
            return nil
        case "coordinator.update":
            if let update = try? decoder.decode(CoordinatorUpdateEvent.self, from: payloadData) {
                return .coordinatorUpdate(update)
            }
            return nil
        case "control.update":
            if let update = try? decoder.decode(ControlUpdateEvent.self, from: payloadData) {
                return .controlUpdate(update)
            }
            return nil
        case "agent.status":
            struct SessionRefPayload: Decodable { let sessionId: String? }
            let ref = try? decoder.decode(SessionRefPayload.self, from: payloadData)
            return .agentStatus(sessionId: ref?.sessionId)
        case "approvals.updated":
            struct SessionRefPayload: Decodable { let sessionId: String? }
            let ref = try? decoder.decode(SessionRefPayload.self, from: payloadData)
            return .approvalsUpdated(sessionId: ref?.sessionId)
        default:
            return nil
        }
    }

    public func eventsStream() -> AsyncThrowingStream<DaemonSSEEvent, Error> {
        let current = self.config
        let streamSession = self.sseSession
        let streamPinner = self.tlsPinner
        let jsonDecoder = self.decoder

        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let request = try Self.makeRequest(
                        config: current,
                        method: "GET",
                        path: "/api/events",
                        queryItems: [],
                        accept: "text/event-stream",
                        includeAuthHeader: true
                    )
                    let (bytes, response) = try await streamSession.bytes(for: request)
                    try Self.validateHTTPResponse(response: response, bodyData: nil)

                    var parser = SSEParser()
                    for try await line in bytes.lines {
                        if Task.isCancelled { break }
                        guard let frame = parser.feedLine(line),
                              let event = Self.decodeSSEEvent(frame: frame, decoder: jsonDecoder)
                        else { continue }
                        continuation.yield(event)
                    }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch {
                    if let rejection = streamPinner.consumeLastRejectionReason() {
                        continuation.finish(throwing: DaemonClientError.networkError(rejection))
                    } else {
                        continuation.finish(throwing: Self.mapError(error))
                    }
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    public func sessionStream(
        sessionId: String,
        clientId: String? = nil,
        role: SessionControlRole? = nil
    ) -> AsyncThrowingStream<SessionStreamEvent, Error> {
        let envelopeStream = sessionEnvelopeStream(sessionId: sessionId, clientId: clientId, role: role)
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await item in envelopeStream {
                        if Task.isCancelled { break }
                        if case .chunk(let chunk) = item {
                            continuation.yield(chunk)
                        }
                    }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    public static func decodeSessionStreamEnvelope(
        frame: SSEFrame,
        sessionId: String,
        decoder: JSONDecoder = JSONDecoder()
    ) -> SessionStreamEnvelope? {
        guard let payloadData = frame.data.data(using: .utf8) else { return nil }
        switch frame.event {
        case "chunk":
            guard let event = try? decoder.decode(SessionStreamEvent.self, from: payloadData) else { return nil }
            return .chunk(event)
        case "control.update":
            guard let rawUpdate = try? decoder.decode(ControlUpdateEvent.self, from: payloadData) else { return nil }
            let resolvedSessionId = rawUpdate.sessionId.isEmpty ? sessionId : rawUpdate.sessionId
            return .controlUpdate(
                ControlUpdateEvent(
                    sessionId: resolvedSessionId,
                    control: rawUpdate.control,
                    reason: rawUpdate.reason,
                    ts: rawUpdate.ts
                )
            )
        case "turn.upsert",
             "item.upsert",
             "item.delta",
             "approval.requested",
             "approval.resolved",
             "usage.updated",
             "git.action.progress":
            if let decoded = try? decoder.decode(StructuredStreamEvent.self, from: payloadData) {
                return .structured(Self.normalizeStructuredEvent(decoded, fallbackSessionId: sessionId))
            }
            // Fallback in case payload omitted `"type"` and relied solely on `event:` header
            switch frame.event {
            case "approval.requested":
                if let p = try? decoder.decode(ApprovalRequestedStreamEvent.self, from: payloadData) {
                    return .structured(Self.normalizeStructuredEvent(.approvalRequested(p), fallbackSessionId: sessionId))
                }
            case "approval.resolved":
                if let p = try? decoder.decode(ApprovalResolvedStreamEvent.self, from: payloadData) {
                    return .structured(Self.normalizeStructuredEvent(.approvalResolved(p), fallbackSessionId: sessionId))
                }
            case "git.action.progress":
                if let p = try? decoder.decode(GitActionProgressStreamEvent.self, from: payloadData) {
                    return .structured(Self.normalizeStructuredEvent(.gitActionProgress(p), fallbackSessionId: sessionId))
                }
            default:
                break
            }
            return nil
        default:
            return nil
        }
    }

    private static func normalizeStructuredEvent(
        _ event: StructuredStreamEvent,
        fallbackSessionId: String
    ) -> StructuredStreamEvent {
        switch event {
        case .turnUpsert(let sid, let turn, let ts):
            return .turnUpsert(sessionId: sid.isEmpty ? fallbackSessionId : sid, turn: turn, ts: ts)
        case .itemUpsert(let sid, let item, let ts):
            return .itemUpsert(sessionId: sid.isEmpty ? fallbackSessionId : sid, item: item, ts: ts)
        case .itemDelta(let sid, let turnId, let itemId, let field, let delta, let ts):
            return .itemDelta(
                sessionId: sid.isEmpty ? fallbackSessionId : sid,
                turnId: turnId,
                itemId: itemId,
                field: field,
                delta: delta,
                ts: ts
            )
        case .approvalRequested(let p):
            return .approvalRequested(
                ApprovalRequestedStreamEvent(
                    sessionId: p.sessionId.isEmpty ? fallbackSessionId : p.sessionId,
                    turnId: p.turnId,
                    itemId: p.itemId,
                    requestId: p.requestId,
                    kind: p.kind,
                    prompt: p.prompt,
                    reason: p.reason,
                    options: p.options,
                    questions: p.questions,
                    ts: p.ts
                )
            )
        case .approvalResolved(let p):
            return .approvalResolved(
                ApprovalResolvedStreamEvent(
                    sessionId: p.sessionId.isEmpty ? fallbackSessionId : p.sessionId,
                    turnId: p.turnId,
                    itemId: p.itemId,
                    requestId: p.requestId,
                    decision: p.decision,
                    answers: p.answers,
                    ts: p.ts
                )
            )
        case .usageUpdated(let sid, let turnId, let usage, let ts):
            return .usageUpdated(
                sessionId: sid.isEmpty ? fallbackSessionId : sid,
                turnId: turnId,
                tokenUsage: usage,
                ts: ts
            )
        case .gitActionProgress(let p):
            return .gitActionProgress(
                GitActionProgressStreamEvent(
                    sessionId: p.sessionId.isEmpty ? fallbackSessionId : p.sessionId,
                    action: p.action,
                    phase: p.phase,
                    status: p.status,
                    message: p.message,
                    ts: p.ts
                )
            )
        }
    }

    public func sessionEnvelopeStream(
        sessionId: String,
        clientId: String? = nil,
        role: SessionControlRole? = nil
    ) -> AsyncThrowingStream<SessionStreamEnvelope, Error> {
        let current = self.config
        let streamSession = self.sseSession
        let streamPinner = self.tlsPinner
        let jsonDecoder = self.decoder
        let encodedId = encodePathSegment(sessionId)

        var builtQueryItems: [URLQueryItem] = []
        if let cleanClientId = clientId?.trimmingCharacters(in: .whitespacesAndNewlines), !cleanClientId.isEmpty {
            builtQueryItems.append(URLQueryItem(name: "clientId", value: cleanClientId))
        }
        if let role {
            builtQueryItems.append(URLQueryItem(name: "role", value: role.rawValue))
        }
        let queryItems = builtQueryItems

        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let request = try Self.makeRequest(
                        config: current,
                        method: "GET",
                        path: "/api/sessions/\(encodedId)/stream",
                        queryItems: queryItems,
                        accept: "text/event-stream",
                        includeAuthHeader: true
                    )
                    let (bytes, response) = try await streamSession.bytes(for: request)
                    try Self.validateHTTPResponse(response: response, bodyData: nil)

                    var parser = SSEParser()
                    for try await line in bytes.lines {
                        if Task.isCancelled { break }
                        guard let frame = parser.feedLine(line) else { continue }
                        if let envelope = Self.decodeSessionStreamEnvelope(
                            frame: frame,
                            sessionId: sessionId,
                            decoder: jsonDecoder
                        ) {
                            continuation.yield(envelope)
                        }
                    }
                    continuation.finish()
                } catch is CancellationError {
                    continuation.finish()
                } catch {
                    if let rejection = streamPinner.consumeLastRejectionReason() {
                        continuation.finish(throwing: DaemonClientError.networkError(rejection))
                    } else {
                        continuation.finish(throwing: Self.mapError(error))
                    }
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    // MARK: - Internal Request Execution

    public struct ResolvedTLSSessionPlan: Equatable, Sendable {
        public let useDedicatedSession: Bool
        public let effectiveFingerprintSha256: String?

        public init(useDedicatedSession: Bool, effectiveFingerprintSha256: String?) {
            self.useDedicatedSession = useDedicatedSession
            self.effectiveFingerprintSha256 = effectiveFingerprintSha256
        }
    }

    /// Computes whether a request must execute on a dedicated ephemeral `URLSession` with isolated TLS pinning.
    /// - Whenever `hasOverrideBaseURL` is `true`, ALWAYS isolates the request on a dedicated ephemeral session pinned
    ///   strictly to `overrideTLSFingerprintSha256` (`nil` -> `.performDefaultHandling`), never leaking the configured
    ///   host's TLS pin onto another host.
    /// - Whenever `hasOverrideBaseURL` is `false` and an explicit `overrideTLSFingerprintSha256` differs from
    ///   `configuredFingerprintSha256`, preserves the explicit override on a dedicated ephemeral session.
    public static func resolveTLSSessionPlan(
        configuredFingerprintSha256: String?,
        hasOverrideBaseURL: Bool,
        overrideTLSFingerprintSha256: String?
    ) -> ResolvedTLSSessionPlan {
        let normalizedConfigured = HostTLSCertificatePinner.normalizeFingerprint(configuredFingerprintSha256)
        let normalizedOverride = HostTLSCertificatePinner.normalizeFingerprint(overrideTLSFingerprintSha256)

        if hasOverrideBaseURL {
            return ResolvedTLSSessionPlan(
                useDedicatedSession: true,
                effectiveFingerprintSha256: normalizedOverride
            )
        }
        if let normalizedOverride, normalizedOverride != normalizedConfigured {
            return ResolvedTLSSessionPlan(
                useDedicatedSession: true,
                effectiveFingerprintSha256: normalizedOverride
            )
        }
        return ResolvedTLSSessionPlan(
            useDedicatedSession: false,
            effectiveFingerprintSha256: normalizedConfigured
        )
    }

    private struct EmptyBody: Encodable {}

    private func send<Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        overrideBaseURL: String? = nil,
        overrideTLSFingerprintSha256: String? = nil,
        includeAuthHeader: Bool = true,
        timeoutInterval: TimeInterval? = nil
    ) async throws -> Response {
        let cleanOverrideBaseURL = overrideBaseURL?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let activeConfig: DaemonConnectionConfig
        if let cleanOverrideBaseURL {
            activeConfig = DaemonConnectionConfig(
                baseURL: cleanOverrideBaseURL,
                bearerToken: config.bearerToken,
                tlsFingerprintSha256: overrideTLSFingerprintSha256
            )
        } else {
            activeConfig = config
        }
        let request = try Self.makeRequest(
            config: activeConfig,
            method: method,
            path: path,
            queryItems: queryItems,
            accept: "application/json",
            includeAuthHeader: includeAuthHeader,
            timeoutInterval: timeoutInterval
        )
        return try await execute(
            request,
            hasOverrideBaseURL: cleanOverrideBaseURL != nil,
            overrideTLSFingerprintSha256: overrideTLSFingerprintSha256
        )
    }

    private func send<Body: Encodable, Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        body: Body,
        overrideBaseURL: String? = nil,
        overrideTLSFingerprintSha256: String? = nil,
        includeAuthHeader: Bool = true,
        timeoutInterval: TimeInterval? = nil
    ) async throws -> Response {
        let cleanOverrideBaseURL = overrideBaseURL?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        let activeConfig: DaemonConnectionConfig
        if let cleanOverrideBaseURL {
            activeConfig = DaemonConnectionConfig(
                baseURL: cleanOverrideBaseURL,
                bearerToken: config.bearerToken,
                tlsFingerprintSha256: overrideTLSFingerprintSha256
            )
        } else {
            activeConfig = config
        }
        var request = try Self.makeRequest(
            config: activeConfig,
            method: method,
            path: path,
            queryItems: queryItems,
            accept: "application/json",
            includeAuthHeader: includeAuthHeader,
            timeoutInterval: timeoutInterval
        )
        request.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = try encoder.encode(body)
        return try await execute(
            request,
            hasOverrideBaseURL: cleanOverrideBaseURL != nil,
            overrideTLSFingerprintSha256: overrideTLSFingerprintSha256
        )
    }

    private func makeDedicatedEphemeralSessionConfiguration() -> URLSessionConfiguration {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.timeoutIntervalForRequest = httpSessionConfiguration.timeoutIntervalForRequest
        cfg.timeoutIntervalForResource = httpSessionConfiguration.timeoutIntervalForResource
        cfg.waitsForConnectivity = httpSessionConfiguration.waitsForConnectivity
        cfg.protocolClasses = httpSessionConfiguration.protocolClasses
        cfg.httpAdditionalHeaders = httpSessionConfiguration.httpAdditionalHeaders
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        return cfg
    }

    private func execute<Response: Decodable>(
        _ request: URLRequest,
        hasOverrideBaseURL: Bool = false,
        overrideTLSFingerprintSha256: String? = nil
    ) async throws -> Response {
        let plan = Self.resolveTLSSessionPlan(
            configuredFingerprintSha256: tlsPinner.pinnedFingerprintSha256,
            hasOverrideBaseURL: hasOverrideBaseURL,
            overrideTLSFingerprintSha256: overrideTLSFingerprintSha256
        )

        let activePinner: HostTLSCertificatePinner
        let activeSession: URLSession
        if plan.useDedicatedSession {
            activePinner = HostTLSCertificatePinner(pinnedFingerprintSha256: plan.effectiveFingerprintSha256)
            activeSession = URLSession(
                configuration: makeDedicatedEphemeralSessionConfiguration(),
                delegate: activePinner,
                delegateQueue: nil
            )
        } else {
            activePinner = tlsPinner
            activeSession = session
        }
        defer {
            if plan.useDedicatedSession {
                activeSession.finishTasksAndInvalidate()
            }
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await activeSession.data(for: request)
        } catch {
            if let rejection = activePinner.consumeLastRejectionReason() {
                throw DaemonClientError.networkError(rejection)
            }
            throw Self.mapError(error)
        }

        try Self.validateHTTPResponse(response: response, bodyData: data)

        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            throw DaemonClientError.decodingError(error.localizedDescription)
        }
    }

    private static func makeRequest(
        config: DaemonConnectionConfig,
        method: String,
        path: String,
        queryItems: [URLQueryItem],
        accept: String,
        includeAuthHeader: Bool,
        timeoutInterval: TimeInterval? = nil
    ) throws -> URLRequest {
        let base = DaemonConnectionConfig.normalizeBaseURL(config.baseURL)
        guard var components = URLComponents(string: base + path) else {
            throw DaemonClientError.invalidURL(base + path)
        }
        if !queryItems.isEmpty {
            components.queryItems = queryItems
        }
        guard let url = components.url else {
            throw DaemonClientError.invalidURL(base + path)
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let timeoutInterval {
            request.timeoutInterval = timeoutInterval
        }
        request.setValue(accept, forHTTPHeaderField: "Accept")
        if includeAuthHeader, !config.bearerToken.isEmpty {
            request.setValue("Bearer \(config.bearerToken)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private static func validateHTTPResponse(response: URLResponse, bodyData: Data?) throws {
        guard let http = response as? HTTPURLResponse else {
            throw DaemonClientError.networkError("Invalid non-HTTP response from daemon.")
        }
        guard (200 ..< 300).contains(http.statusCode) else {
            let envelope = bodyData.flatMap { try? JSONDecoder().decode(DaemonErrorEnvelope.self, from: $0) }
            let message = envelope?.error ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode)
            if http.statusCode == 401 {
                throw DaemonClientError.unauthorized(message)
            }
            throw DaemonClientError.httpError(status: http.statusCode, code: envelope?.code, message: message)
        }
    }

    private static func mapError(_ error: Error) -> DaemonClientError {
        if let clientError = error as? DaemonClientError {
            return clientError
        }
        if DaemonClientError.isTransientLANError(error) {
            return DaemonClientError.transientNetworkError(error.localizedDescription)
        }
        return DaemonClientError.networkError(error.localizedDescription)
    }

    private static let pathSegmentAllowedCharacters: CharacterSet = {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove(charactersIn: "/?#")
        return allowed
    }()

    private static let strictPathSegmentAllowedCharacters: CharacterSet =
        CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

    private func encodePathSegment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: Self.pathSegmentAllowedCharacters) ?? raw
    }

    /// Strict RFC-3986 unreserved percent-encoding for path segments that may contain `/` or `:` (e.g. `//:nightly`, `//packages/app:nightly`).
    public static func encodeStrictPathSegment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: strictPathSegmentAllowedCharacters) ?? raw
    }

    private func encodeStrictPathSegment(_ raw: String) -> String {
        Self.encodeStrictPathSegment(raw)
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}

private final class GlassBinaryStreamDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private let tlsPinner: HostTLSCertificatePinner
    private var parser = GlassBinaryStreamParser()
    private var continuation: AsyncThrowingStream<GlassFramePacket, Error>.Continuation?
    private var finished = false
    private var pendingErrorStatus: Int?
    private var errorBody = Data()

    init(
        tlsPinner: HostTLSCertificatePinner,
        continuation: AsyncThrowingStream<GlassFramePacket, Error>.Continuation
    ) {
        self.tlsPinner = tlsPinner
        self.continuation = continuation
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        tlsPinner.handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        tlsPinner.handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let http = response as? HTTPURLResponse else {
            finish(throwing: DaemonClientError.networkError("Invalid non-HTTP response from Window Glass stream."))
            completionHandler(.cancel)
            return
        }
        if !(200 ..< 300).contains(http.statusCode) {
            lock.lock()
            pendingErrorStatus = http.statusCode
            lock.unlock()
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        if finished {
            lock.unlock()
            return
        }
        if pendingErrorStatus != nil {
            errorBody.append(data)
            lock.unlock()
            return
        }
        do {
            let packets = try parser.append(data)
            let cont = continuation
            lock.unlock()
            for packet in packets {
                cont?.yield(packet)
            }
        } catch {
            lock.unlock()
            dataTask.cancel()
            finish(throwing: DaemonClientError.decodingError(error.localizedDescription))
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate() }
        lock.lock()
        let status = pendingErrorStatus
        let errData = errorBody
        lock.unlock()

        if let rejection = tlsPinner.consumeLastRejectionReason() {
            finish(throwing: DaemonClientError.networkError(rejection))
            return
        }

        if let status {
            let envelope = try? JSONDecoder().decode(DaemonErrorEnvelope.self, from: errData)
            let message = envelope?.error ?? HTTPURLResponse.localizedString(forStatusCode: status)
            if status == 401 {
                finish(throwing: DaemonClientError.unauthorized(message))
            } else {
                finish(throwing: DaemonClientError.httpError(status: status, code: envelope?.code, message: message))
            }
            return
        }

        if let error {
            let nsErr = error as NSError
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
                finish(throwing: nil)
            } else if DaemonClientError.isTransientLANError(error) {
                finish(throwing: DaemonClientError.transientNetworkError(error.localizedDescription))
            } else {
                finish(throwing: DaemonClientError.networkError(error.localizedDescription))
            }
            return
        }

        finish(throwing: nil)
    }

    private func finish(throwing error: Error?) {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        parser.reset()
        errorBody.removeAll(keepingCapacity: false)
        let cont = continuation
        continuation = nil
        lock.unlock()

        if let error {
            cont?.finish(throwing: error)
        } else {
            cont?.finish()
        }
    }
}

/// Chunked SSE stream delegate for `/api/window-glass/sessions/:id/host-events` that preserves empty
/// delimiter lines (`\n\n`) so SSE events fire immediately with sub-millisecond latency.
private final class GlassHostSSEStreamDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private static let lineCompactionThreshold = 16_384

    private let lock = NSLock()
    private let tlsPinner: HostTLSCertificatePinner
    private let jsonDecoder: JSONDecoder
    private var lineBuffer = Data()
    private var lineReadOffset = 0
    private var sseParser = SSEParser()
    private var continuation: AsyncThrowingStream<GlassHostSSEEvent, Error>.Continuation?
    private var pendingErrorStatus: Int?
    private var errorBody = Data()
    private var finished = false

    init(
        tlsPinner: HostTLSCertificatePinner,
        decoder: JSONDecoder,
        continuation: AsyncThrowingStream<GlassHostSSEEvent, Error>.Continuation
    ) {
        self.tlsPinner = tlsPinner
        self.jsonDecoder = decoder
        self.continuation = continuation
    }

    func urlSession(
        _ session: URLSession,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        tlsPinner.handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        didReceive challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) {
        tlsPinner.handleServerTrustChallenge(challenge, completionHandler: completionHandler)
    }

    func urlSession(
        _ session: URLSession,
        dataTask: URLSessionDataTask,
        didReceive response: URLResponse,
        completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
    ) {
        guard let http = response as? HTTPURLResponse else {
            finish(throwing: DaemonClientError.networkError("Invalid non-HTTP response from host-events stream."))
            completionHandler(.cancel)
            return
        }
        if !(200 ..< 300).contains(http.statusCode) {
            lock.lock()
            pendingErrorStatus = http.statusCode
            lock.unlock()
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        if finished {
            lock.unlock()
            return
        }
        if pendingErrorStatus != nil {
            errorBody.append(data)
            lock.unlock()
            return
        }
        if lineReadOffset >= lineBuffer.count {
            lineBuffer.removeAll(keepingCapacity: true)
            lineReadOffset = 0
        }
        lineBuffer.append(data)
        var eventsToYield: [GlassHostSSEEvent] = []
        let newline: UInt8 = 0x0A
        while lineReadOffset < lineBuffer.count {
            let searchStart = lineBuffer.startIndex + lineReadOffset
            guard let nlIndex = lineBuffer[searchStart ..< lineBuffer.endIndex].firstIndex(of: newline) else {
                break
            }
            let lineData = lineBuffer[searchStart ..< nlIndex]
            lineReadOffset = (nlIndex - lineBuffer.startIndex) + 1
            let line = String(decoding: lineData, as: UTF8.self)
            if let frame = sseParser.feedLine(line),
               let payloadData = frame.data.data(using: .utf8),
               let decoded = decodeHostEvent(frame: frame, payloadData: payloadData)
            {
                eventsToYield.append(decoded)
            }
        }
        if lineReadOffset >= lineBuffer.count {
            lineBuffer.removeAll(keepingCapacity: true)
            lineReadOffset = 0
        } else if lineReadOffset >= Self.lineCompactionThreshold {
            lineBuffer.removeSubrange(lineBuffer.startIndex ..< (lineBuffer.startIndex + lineReadOffset))
            lineReadOffset = 0
        }
        let cont = continuation
        lock.unlock()
        for ev in eventsToYield {
            cont?.yield(ev)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer { session.finishTasksAndInvalidate() }
        lock.lock()
        let status = pendingErrorStatus
        let errData = errorBody
        lock.unlock()

        if let rejection = tlsPinner.consumeLastRejectionReason() {
            finish(throwing: DaemonClientError.networkError(rejection))
            return
        }

        if let status {
            let envelope = try? jsonDecoder.decode(DaemonErrorEnvelope.self, from: errData)
            let message = envelope?.error ?? HTTPURLResponse.localizedString(forStatusCode: status)
            if status == 401 {
                finish(throwing: DaemonClientError.unauthorized(message))
            } else {
                finish(throwing: DaemonClientError.httpError(status: status, code: envelope?.code, message: message))
            }
            return
        }

        if let error {
            let nsErr = error as NSError
            if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
                finish(throwing: nil)
            } else if DaemonClientError.isTransientLANError(error) {
                finish(throwing: DaemonClientError.transientNetworkError(error.localizedDescription))
            } else {
                finish(throwing: DaemonClientError.networkError(error.localizedDescription))
            }
            return
        }
        finish(throwing: nil)
    }

    private func decodeHostEvent(frame: SSEFrame, payloadData: Data) -> GlassHostSSEEvent? {
        switch frame.event {
        case "ready":
            struct ReadyPayload: Decodable { let ts: Double? }
            let ready = try? jsonDecoder.decode(ReadyPayload.self, from: payloadData)
            return .ready(ts: ready?.ts ?? Date().timeIntervalSince1970 * 1000.0)
        case "glass.input":
            if let ev = try? jsonDecoder.decode(GlassHostInputEnvelope.self, from: payloadData) {
                return .input(ev)
            }
            return nil
        case "glass.keyframe":
            if let ev = try? jsonDecoder.decode(GlassHostKeyframeEnvelope.self, from: payloadData) {
                return .keyframe(ev)
            }
            return nil
        case "glass.control":
            if let ev = try? jsonDecoder.decode(GlassHostControlEnvelope.self, from: payloadData) {
                return .control(ev)
            }
            return nil
        case "glass.stop":
            if let ev = try? jsonDecoder.decode(GlassHostStopEnvelope.self, from: payloadData) {
                return .stop(ev)
            }
            return nil
        default:
            return nil
        }
    }

    private func finish(throwing error: Error?) {
        lock.lock()
        guard !finished else {
            lock.unlock()
            return
        }
        finished = true
        lineBuffer.removeAll(keepingCapacity: false)
        lineReadOffset = 0
        errorBody.removeAll(keepingCapacity: false)
        let cont = continuation
        continuation = nil
        lock.unlock()

        if let error {
            cont?.finish(throwing: error)
        } else {
            cont?.finish()
        }
    }
}
