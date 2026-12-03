import CryptoKit
import Foundation
import Security

// MARK: - Narrow Device Grant Scopes & Transport Security (#249 Least Privilege)

/// Narrow, least-privilege scopes permitted for phone/companion device grants.
/// NEVER includes `"admin"` or enrollment/grant-management powers.
public enum DeviceGrantScope: String, Codable, Sendable, Hashable, CaseIterable, Identifiable {
    case read = "read"
    case chat = "chat"
    case glassWatch = "glass:watch"
    case glassControl = "glass:control"

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .read: "Read Workspaces"
        case .chat: "Chat & Send"
        case .glassWatch: "Window Glass · Watch"
        case .glassControl: "Window Glass · Control"
        }
    }

    /// Default narrow scopes approved unless the Mac owner explicitly enables remote control.
    public static let defaultWatchOnlyScopes: [String] = [
        DeviceGrantScope.read.rawValue,
        DeviceGrantScope.glassWatch.rawValue,
    ]

    public static let watchAndControlScopes: [String] = [
        DeviceGrantScope.read.rawValue,
        DeviceGrantScope.chat.rawValue,
        DeviceGrantScope.glassWatch.rawValue,
        DeviceGrantScope.glassControl.rawValue,
    ]

    public static func sanitizeRequestedScopes(_ raw: [String]) -> [String] {
        let allowed = Set(allCases.map(\.rawValue))
        let filtered = raw.filter { allowed.contains($0) }
        return filtered.isEmpty ? defaultWatchOnlyScopes : Array(NSOrderedSet(array: filtered)) as? [String] ?? filtered
    }
}

public enum BootstrapTransportSecurity: String, Codable, Sendable, Hashable {
    case loopback
    case tls
    case tailscaleVerified = "tailscale_verified"
    case unverified

    public var isProtected: Bool {
        self != .unverified
    }

    public var displayName: String {
        switch self {
        case .loopback: "Loopback (Local M1)"
        case .tls: "HTTPS / TLS"
        case .tailscaleVerified: "Tailscale Verified"
        case .unverified: "Unverified HTTP (Requires TLS / Verified Tailscale)"
        }
    }

    /// Client-side URL classification ONLY treats `https://` as `.tls` and literal loopback as `.loopback`.
    /// NEVER infers Tailscale from raw CGNAT (`100.64.0.0/10`) or ULA (`fd7a:...`) IP ranges alone;
    /// tailnet membership must be positively verified server-side (`tailscale_verified`).
    public static func classify(baseURL: String) -> BootstrapTransportSecurity {
        guard let url = URL(string: DaemonConnectionConfig.normalizeBaseURL(baseURL)),
              let scheme = url.scheme?.lowercased(),
              let host = url.host?.lowercased()
        else {
            return .unverified
        }
        if scheme == "https" {
            return .tls
        }
        let stripped = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if stripped == "127.0.0.1" || stripped == "localhost" || stripped == "::1" {
            return .loopback
        }
        return .unverified
    }

    public static func displayLabel(forServerValue raw: String?) -> String {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return "Unverified"
        }
        if let parsed = BootstrapTransportSecurity(rawValue: raw) {
            return parsed.displayName
        }
        return raw
    }
}

// MARK: - Device-Local Non-Synced P-256 Identity Key (NEVER Synced to iCloud!)

public struct DeviceLocalKeyIdentity: Sendable, Equatable {
    public let deviceId: String
    public let publicKeyBase64: String
    public let keyFingerprint: String

    public init(deviceId: String, publicKeyBase64: String, keyFingerprint: String) {
        self.deviceId = deviceId
        self.publicKeyBase64 = publicKeyBase64
        self.keyFingerprint = keyFingerprint
    }

    public static func fingerprint(forPublicKeyBase64 publicKeyBase64: String) -> String {
        let digest = SHA256.hash(data: Data(publicKeyBase64.utf8))
        let hex = digest.map { String(format: "%02X", $0) }.joined()
        let prefix16 = String(hex.prefix(16))
        var groups: [String] = []
        var idx = prefix16.startIndex
        while idx < prefix16.endIndex {
            let next = prefix16.index(idx, offsetBy: 4, limitedBy: prefix16.endIndex) ?? prefix16.endIndex
            groups.append(String(prefix16[idx ..< next]))
            idx = next
        }
        return groups.joined(separator: "-")
    }
}

public protocol LocalDeviceKeyBacking: Sendable {
    func readPrivateKeyData(service: String, account: String) -> Data?
    func writePrivateKeyData(_ data: Data, service: String, account: String)
}

/// Strictly device-local non-synchronizable Keychain storage (`ThisDeviceOnly`, NO iCloud sync).
public final class AppleLocalOnlyKeychainBacking: LocalDeviceKeyBacking, @unchecked Sendable {
    public init() {}

    public func readPrivateKeyData(service: String, account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess else { return nil }
        return result as? Data
    }

    public func writePrivateKeyData(_ data: Data, service: String, account: String) {
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
        ]
        _ = SecItemDelete(baseQuery as CFDictionary)
        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        _ = SecItemAdd(addQuery as CFDictionary, nil)
    }
}

public final class InMemoryLocalDeviceKeyBacking: LocalDeviceKeyBacking, @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [String: Data] = [:]

    public init() {}

    public func readPrivateKeyData(service: String, account: String) -> Data? {
        lock.lock()
        defer { lock.unlock() }
        return storage["\(service)|\(account)"]
    }

    public func writePrivateKeyData(_ data: Data, service: String, account: String) {
        lock.lock()
        defer { lock.unlock() }
        storage["\(service)|\(account)"] = data
    }
}

// MARK: - Same-Owner iCloud Keychain Bootstrap Record & Device Grants

/// Minimal bootstrap payload eligible for opt-in same-owner iCloud Keychain sync.
///
/// Hard Security Invariant:
/// - NEVER contains Claude, Codex, Antigravity, OpenCode, or API provider credentials.
/// - NEVER contains a shared host admin Bearer token.
/// - Contains ONLY a short-lived, revocable `vbm_boot_...` bootstrap secret redeemable
///   exclusively at `POST /api/pair/bootstrap/redeem` to mint a separate per-device `vbm_dev_...` grant.
public struct CloudBootstrapRecord: Codable, Sendable, Hashable {
    public let hostId: String
    public let hostName: String
    public let endpoints: [String]
    public let bootstrapSecret: String
    public let rotatedAt: Double
    public let expiresAt: Double?
    public let tlsFingerprintSha256: String?

    public init(
        hostId: String,
        hostName: String,
        endpoints: [String],
        bootstrapSecret: String,
        rotatedAt: Double,
        expiresAt: Double?,
        tlsFingerprintSha256: String? = nil
    ) {
        self.hostId = hostId
        self.hostName = hostName
        self.endpoints = endpoints
        self.bootstrapSecret = bootstrapSecret
        self.rotatedAt = rotatedAt
        self.expiresAt = expiresAt
        self.tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
    }

    public func isExpired(nowMs: Double = Date().timeIntervalSince1970 * 1000.0) -> Bool {
        guard let expiresAt else { return false }
        return nowMs >= expiresAt
    }

    public var primaryEndpoint: String? {
        endpoints.first(where: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
    }

    public var isTLSCertPinned: Bool {
        HostTLSCertificatePinner.isValidSHA256Fingerprint(tlsFingerprintSha256)
            && endpoints.contains(where: { $0.lowercased().hasPrefix("https://") })
    }

    public var shortTLSFingerprint: String? {
        HostTLSCertificatePinner.shortFingerprint(tlsFingerprintSha256)
    }

    private enum CodingKeys: String, CodingKey {
        case hostId, hostName, endpoints, bootstrapSecret, rotatedAt, expiresAt, tlsFingerprintSha256
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        hostId = try c.decode(String.self, forKey: .hostId)
        hostName = try c.decode(String.self, forKey: .hostName)
        endpoints = try c.decode([String].self, forKey: .endpoints)
        bootstrapSecret = try c.decode(String.self, forKey: .bootstrapSecret)
        rotatedAt = try c.decode(Double.self, forKey: .rotatedAt)
        expiresAt = try c.decodeIfPresent(Double.self, forKey: .expiresAt)
        tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(
            try c.decodeIfPresent(String.self, forKey: .tlsFingerprintSha256)
        )
    }
}

public struct BootstrapStatusResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let enabled: Bool
    public let hostId: String
    public let hostName: String
    public let endpoints: [String]
    public let rotatedAt: Double?
    public let expiresAt: Double?
    public let redemptionsCount: Int
    public let activeGrantCount: Int
    public let pendingEnrollmentCount: Int
    public let tlsFingerprintSha256: String?

    public init(
        ok: Bool = true,
        enabled: Bool,
        hostId: String,
        hostName: String,
        endpoints: [String],
        rotatedAt: Double?,
        expiresAt: Double?,
        redemptionsCount: Int,
        activeGrantCount: Int,
        pendingEnrollmentCount: Int = 0,
        tlsFingerprintSha256: String? = nil
    ) {
        self.ok = ok
        self.enabled = enabled
        self.hostId = hostId
        self.hostName = hostName
        self.endpoints = endpoints
        self.rotatedAt = rotatedAt
        self.expiresAt = expiresAt
        self.redemptionsCount = redemptionsCount
        self.activeGrantCount = activeGrantCount
        self.pendingEnrollmentCount = pendingEnrollmentCount
        self.tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
    }

    private enum CodingKeys: String, CodingKey {
        case ok, enabled, hostId, hostName, endpoints, rotatedAt, expiresAt
        case redemptionsCount, activeGrantCount, pendingEnrollmentCount
        case tlsFingerprintSha256
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        enabled = try c.decode(Bool.self, forKey: .enabled)
        hostId = try c.decode(String.self, forKey: .hostId)
        hostName = try c.decode(String.self, forKey: .hostName)
        endpoints = try c.decodeIfPresent([String].self, forKey: .endpoints) ?? []
        rotatedAt = try c.decodeIfPresent(Double.self, forKey: .rotatedAt)
        expiresAt = try c.decodeIfPresent(Double.self, forKey: .expiresAt)
        redemptionsCount = try c.decodeIfPresent(Int.self, forKey: .redemptionsCount) ?? 0
        activeGrantCount = try c.decodeIfPresent(Int.self, forKey: .activeGrantCount) ?? 0
        pendingEnrollmentCount = try c.decodeIfPresent(Int.self, forKey: .pendingEnrollmentCount) ?? 0
        tlsFingerprintSha256 = HostTLSCertificatePinner.normalizeFingerprint(
            try c.decodeIfPresent(String.self, forKey: .tlsFingerprintSha256)
        )
    }
}

public struct BootstrapEnableResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let bootstrapRecord: CloudBootstrapRecord

    public init(ok: Bool = true, bootstrapRecord: CloudBootstrapRecord) {
        self.ok = ok
        self.bootstrapRecord = bootstrapRecord
    }
}

public struct BootstrapDisableResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let enabled: Bool?
    public let hostId: String?
    public let revokedAt: Double?

    public init(
        ok: Bool = true,
        enabled: Bool? = false,
        hostId: String? = nil,
        revokedAt: Double? = nil
    ) {
        self.ok = ok
        self.enabled = enabled
        self.hostId = hostId
        self.revokedAt = revokedAt
    }
}

public struct DeviceGrantPublicRecord: Codable, Sendable, Hashable, Identifiable {
    public let grantId: String
    public let deviceId: String
    public let deviceLabel: String
    public let scopes: [String]
    public let source: String
    public let createdAt: Double
    public let lastUsedAt: Double?
    public let expiresAt: Double?
    public let revokedAt: Double?
    public let active: Bool?

    public var id: String { grantId }

    public var isRevoked: Bool {
        revokedAt != nil
    }

    public func isExpired(nowMs: Double = Date().timeIntervalSince1970 * 1000.0) -> Bool {
        guard let expiresAt else { return false }
        return nowMs >= expiresAt
    }

    public func isActive(nowMs: Double = Date().timeIntervalSince1970 * 1000.0) -> Bool {
        if let active {
            return active && !isRevoked && !isExpired(nowMs: nowMs)
        }
        return !isRevoked && !isExpired(nowMs: nowMs)
    }

    public init(
        grantId: String,
        deviceId: String,
        deviceLabel: String,
        scopes: [String],
        source: String,
        createdAt: Double,
        lastUsedAt: Double?,
        expiresAt: Double?,
        revokedAt: Double?,
        active: Bool? = nil
    ) {
        self.grantId = grantId
        self.deviceId = deviceId
        self.deviceLabel = deviceLabel
        self.scopes = scopes
        self.source = source
        self.createdAt = createdAt
        self.lastUsedAt = lastUsedAt
        self.expiresAt = expiresAt
        self.revokedAt = revokedAt
        self.active = active
    }
}

public struct DeviceGrantsListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let grants: [DeviceGrantPublicRecord]

    public init(ok: Bool = true, grants: [DeviceGrantPublicRecord]) {
        self.ok = ok
        self.grants = grants
    }
}

public struct DeviceGrantRevokeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let grant: DeviceGrantPublicRecord?
    public let revokedGlassSessions: [String]?
    public let closedSseConnections: Int?
    public let bootstrapInvalidated: Bool?

    public init(
        ok: Bool = true,
        grant: DeviceGrantPublicRecord? = nil,
        revokedGlassSessions: [String]? = nil,
        closedSseConnections: Int? = nil,
        bootstrapInvalidated: Bool? = nil
    ) {
        self.ok = ok
        self.grant = grant
        self.revokedGlassSessions = revokedGlassSessions
        self.closedSseConnections = closedSseConnections
        self.bootstrapInvalidated = bootstrapInvalidated
    }
}

/// Pending device enrollment awaiting mandatory local Mac admin approval (#249/#250).
public struct PendingEnrollmentRecord: Codable, Sendable, Hashable, Identifiable {
    public let enrollmentId: String
    public let deviceId: String
    public let deviceLabel: String
    public let deviceKeyFingerprint: String
    public let approvalCode: String
    public let requestedScopes: [String]
    public let approvedScopes: [String]?
    public let status: String?
    public let createdAt: Double?
    public let expiresAt: Double
    public let decidedAt: Double?
    public let claimedAt: Double?
    public let transportSecurity: String?

    public var id: String { enrollmentId }

    public init(
        enrollmentId: String,
        deviceId: String,
        deviceLabel: String,
        deviceKeyFingerprint: String,
        approvalCode: String,
        requestedScopes: [String],
        approvedScopes: [String]? = nil,
        status: String? = "pending_approval",
        createdAt: Double? = nil,
        expiresAt: Double,
        decidedAt: Double? = nil,
        claimedAt: Double? = nil,
        transportSecurity: String? = nil
    ) {
        self.enrollmentId = enrollmentId
        self.deviceId = deviceId
        self.deviceLabel = deviceLabel
        self.deviceKeyFingerprint = deviceKeyFingerprint
        self.approvalCode = approvalCode
        self.requestedScopes = requestedScopes
        self.approvedScopes = approvedScopes
        self.status = status
        self.createdAt = createdAt
        self.expiresAt = expiresAt
        self.decidedAt = decidedAt
        self.claimedAt = claimedAt
        self.transportSecurity = transportSecurity
    }
}

public struct PendingEnrollmentsListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let enrollments: [PendingEnrollmentRecord]

    public init(ok: Bool = true, enrollments: [PendingEnrollmentRecord]) {
        self.ok = ok
        self.enrollments = enrollments
    }
}

/// 202 Accepted response from `POST /api/pair/bootstrap/redeem` — creates a pending enrollment
/// requiring explicit local Mac approval with 6-digit SAS code verification (NEVER silently mints a token!).
public struct BootstrapRedeemPendingResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let status: String
    public let enrollmentId: String
    public let approvalCode: String
    public let claimSecret: String
    public let deviceKeyFingerprint: String?
    public let requestedScopes: [String]?
    public let expiresAt: Double
    public let transportSecurity: String?
    public let hostId: String?
    public let hostName: String?

    public init(
        ok: Bool = true,
        status: String = "pending_approval",
        enrollmentId: String,
        approvalCode: String,
        claimSecret: String,
        deviceKeyFingerprint: String? = nil,
        requestedScopes: [String]? = nil,
        expiresAt: Double,
        transportSecurity: String? = nil,
        hostId: String? = nil,
        hostName: String? = nil
    ) {
        self.ok = ok
        self.status = status
        self.enrollmentId = enrollmentId
        self.approvalCode = approvalCode
        self.claimSecret = claimSecret
        self.deviceKeyFingerprint = deviceKeyFingerprint
        self.requestedScopes = requestedScopes
        self.expiresAt = expiresAt
        self.transportSecurity = transportSecurity
        self.hostId = hostId
        self.hostName = hostName
    }
}

public struct EnrollmentDecisionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let status: String?
    public let enrollment: PendingEnrollmentRecord?
    public let grant: DeviceGrantPublicRecord?

    public init(
        ok: Bool = true,
        status: String? = nil,
        enrollment: PendingEnrollmentRecord? = nil,
        grant: DeviceGrantPublicRecord? = nil
    ) {
        self.ok = ok
        self.status = status
        self.enrollment = enrollment
        self.grant = grant
    }
}

public struct EnrollmentClaimResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let status: String
    public let enrollmentId: String?
    public let approvalCode: String?
    public let expiresAt: Double?
    public let grant: DeviceGrantPublicRecord?
    public let deviceToken: String?
    public let hostId: String?
    public let hostName: String?
    public let transportSecurity: String?

    public var isApproved: Bool {
        status == "approved" && deviceToken != nil && grant != nil
    }

    public init(
        ok: Bool = true,
        status: String,
        enrollmentId: String? = nil,
        approvalCode: String? = nil,
        expiresAt: Double? = nil,
        grant: DeviceGrantPublicRecord? = nil,
        deviceToken: String? = nil,
        hostId: String? = nil,
        hostName: String? = nil,
        transportSecurity: String? = nil
    ) {
        self.ok = ok
        self.status = status
        self.enrollmentId = enrollmentId
        self.approvalCode = approvalCode
        self.expiresAt = expiresAt
        self.grant = grant
        self.deviceToken = deviceToken
        self.hostId = hostId
        self.hostName = hostName
        self.transportSecurity = transportSecurity
    }
}

public struct BootstrapRedeemResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let grant: DeviceGrantPublicRecord
    public let deviceToken: String
    public let hostId: String
    public let hostName: String
    public let transportSecurity: String?

    public init(
        ok: Bool = true,
        grant: DeviceGrantPublicRecord,
        deviceToken: String,
        hostId: String,
        hostName: String,
        transportSecurity: String? = nil
    ) {
        self.ok = ok
        self.grant = grant
        self.deviceToken = deviceToken
        self.hostId = hostId
        self.hostName = hostName
        self.transportSecurity = transportSecurity
    }
}

// MARK: - Explicit Signing & Access Group Gate

public enum CloudPairingCapability: Equatable, Sendable {
    case ready(accessGroup: String)
    case unavailable(reason: String)

    public static let adHocOrMismatchedReason =
        "Ad-hoc or mismatched signing build: macOS and iOS must share a Development Team and keychain-access-groups entitlement for true cross-device iCloud Keychain sync. QR pairing remains available."

    public var isReady: Bool {
        if case .ready = self { return true }
        return false
    }

    public var accessGroup: String? {
        if case .ready(let group) = self { return group }
        return nil
    }

    public var unavailableReason: String? {
        if case .unavailable(let reason) = self { return reason }
        return nil
    }
}

public struct CloudPairingSigningSnapshot: Equatable, Sendable {
    public let teamIdentifier: String?
    public let applicationIdentifier: String?
    public let keychainAccessGroups: [String]
    public let isAdHocSigned: Bool

    public init(
        teamIdentifier: String?,
        applicationIdentifier: String?,
        keychainAccessGroups: [String],
        isAdHocSigned: Bool
    ) {
        self.teamIdentifier = teamIdentifier
        self.applicationIdentifier = applicationIdentifier
        self.keychainAccessGroups = keychainAccessGroups
        self.isAdHocSigned = isAdHocSigned
    }
}

public struct CloudPairingSigningProbe: Sendable {
    public typealias SnapshotProvider = @Sendable () -> CloudPairingSigningSnapshot

    private let snapshotProvider: SnapshotProvider

    public init(snapshotProvider: @escaping SnapshotProvider = CloudPairingSigningProbe.inspectRuntimeSigning) {
        self.snapshotProvider = snapshotProvider
    }

    public func currentSnapshot() -> CloudPairingSigningSnapshot {
        snapshotProvider()
    }

    public func evaluate() -> CloudPairingCapability {
        Self.evaluate(snapshotProvider())
    }

    /// Evaluates signing & entitlement invariants strictly:
    /// Returns `.ready(accessGroup:)` ONLY when:
    /// 1. Binary is NOT ad-hoc signed,
    /// 2. A valid non-empty Apple Development Team ID is present (explicit team ID or prefix of application-identifier), AND
    /// 3. At least one declared `keychain-access-groups` entitlement matches `<TEAM_ID>.<group>` (shared group across macOS & iOS).
    public static func evaluate(_ snapshot: CloudPairingSigningSnapshot) -> CloudPairingCapability {
        if snapshot.isAdHocSigned {
            return .unavailable(reason: CloudPairingCapability.adHocOrMismatchedReason)
        }

        let resolvedTeam = resolveTeamIdentifier(from: snapshot)
        guard let teamId = resolvedTeam, isValidTeamIdentifier(teamId) else {
            return .unavailable(reason: CloudPairingCapability.adHocOrMismatchedReason)
        }

        let normalizedGroups = snapshot.keychainAccessGroups
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }

        // Require an explicitly declared shared keychain access group prefixed with the exact Development Team ID
        // (and NOT a placeholder like "$(AppIdentifierPrefix)...").
        let expectedPrefix = "\(teamId)."
        guard let sharedGroup = normalizedGroups.first(where: { group in
            group.hasPrefix(expectedPrefix)
                && !group.contains("$(")
                && group.count > expectedPrefix.count
        }) else {
            return .unavailable(reason: CloudPairingCapability.adHocOrMismatchedReason)
        }

        return .ready(accessGroup: sharedGroup)
    }

    private static func resolveTeamIdentifier(from snapshot: CloudPairingSigningSnapshot) -> String? {
        if let raw = snapshot.teamIdentifier?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
            return raw
        }
        if let appId = snapshot.applicationIdentifier?.trimmingCharacters(in: .whitespacesAndNewlines),
           let dotIndex = appId.firstIndex(of: ".")
        {
            let prefix = String(appId[..<dotIndex])
            if !prefix.isEmpty {
                return prefix
            }
        }
        return nil
    }

    private static func isValidTeamIdentifier(_ teamId: String) -> Bool {
        let trimmed = teamId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count == 10 else { return false }
        return trimmed.allSatisfy { $0.isASCII && ($0.isUppercase || $0.isNumber) }
    }

    public static func inspectRuntimeSigning() -> CloudPairingSigningSnapshot {
        #if os(macOS)
        var accessGroups: [String] = []
        var appIdentifier: String?
        var teamIdentifier: String?
        var isAdHoc = false

        if let task = SecTaskCreateFromSelf(nil) {
            if let rawGroups = SecTaskCopyValueForEntitlement(task, "keychain-access-groups" as CFString, nil) {
                if let groups = rawGroups as? [String] {
                    accessGroups = groups
                }
            }
            if let rawAppId = SecTaskCopyValueForEntitlement(task, "com.apple.application-identifier" as CFString, nil) as? String {
                appIdentifier = rawAppId
            }
            if let rawTeamId = SecTaskCopyValueForEntitlement(task, "com.apple.developer.team-identifier" as CFString, nil) as? String {
                teamIdentifier = rawTeamId
            }
        }

        var secCode: SecCode?
        if SecCodeCopySelf([], &secCode) == errSecSuccess, let secCode {
            var staticCode: SecStaticCode?
            if SecCodeCopyStaticCode(secCode, [], &staticCode) == errSecSuccess, let staticCode {
                var infoDict: CFDictionary?
                let flags = SecCSFlags(rawValue: kSecCSSigningInformation)
                if SecCodeCopySigningInformation(staticCode, flags, &infoDict) == errSecSuccess,
                   let info = infoDict as? [String: Any]
                {
                    if let codeTeam = info[kSecCodeInfoTeamIdentifier as String] as? String, !codeTeam.isEmpty {
                        teamIdentifier = teamIdentifier ?? codeTeam
                    }
                    if let rawFlags = info[kSecCodeInfoFlags as String] as? UInt32 {
                        let sigFlags = SecCodeSignatureFlags(rawValue: rawFlags)
                        if sigFlags.contains(.adhoc) {
                            isAdHoc = true
                        }
                    }
                }
            }
        }

        if teamIdentifier == nil && appIdentifier == nil {
            isAdHoc = true
        }

        return CloudPairingSigningSnapshot(
            teamIdentifier: teamIdentifier,
            applicationIdentifier: appIdentifier,
            keychainAccessGroups: accessGroups,
            isAdHocSigned: isAdHoc
        )
        #elseif os(iOS)
        #if targetEnvironment(simulator)
        // iOS Simulator builds do not share cross-device iCloud Keychain entitlements with a physical Mac.
        return CloudPairingSigningSnapshot(
            teamIdentifier: nil,
            applicationIdentifier: nil,
            keychainAccessGroups: [],
            isAdHocSigned: true
        )
        #else
        if let parsed = parseEmbeddedMobileProvision() {
            return parsed
        }
        // Without a signed provisioning profile carrying a shared keychain-access-groups entitlement,
        // treat runtime as ad-hoc / unavailable for cross-device iCloud Keychain sync.
        return CloudPairingSigningSnapshot(
            teamIdentifier: nil,
            applicationIdentifier: nil,
            keychainAccessGroups: [],
            isAdHocSigned: true
        )
        #endif
        #else
        return CloudPairingSigningSnapshot(
            teamIdentifier: nil,
            applicationIdentifier: nil,
            keychainAccessGroups: [],
            isAdHocSigned: true
        )
        #endif
    }

    #if os(iOS)
    private static func parseEmbeddedMobileProvision() -> CloudPairingSigningSnapshot? {
        guard let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
              let rawData = try? Data(contentsOf: URL(fileURLWithPath: path)),
              let rawString = String(data: rawData, encoding: .isoLatin1),
              let startRange = rawString.range(of: "<?xml"),
              let endRange = rawString.range(of: "</plist>")
        else {
            return nil
        }

        let xmlString = String(rawString[startRange.lowerBound ..< endRange.upperBound])
        guard let xmlData = xmlString.data(using: .utf8),
              let plist = try? PropertyListSerialization.propertyList(from: xmlData, format: nil) as? [String: Any],
              let entitlements = plist["Entitlements"] as? [String: Any]
        else {
            return nil
        }

        let teamId = entitlements["com.apple.developer.team-identifier"] as? String
        let appId = entitlements["application-identifier"] as? String
        let groups = entitlements["keychain-access-groups"] as? [String] ?? []

        return CloudPairingSigningSnapshot(
            teamIdentifier: teamId,
            applicationIdentifier: appId,
            keychainAccessGroups: groups,
            isAdHocSigned: teamId == nil
        )
    }
    #endif
}

// MARK: - Synchronizable Keychain Backing Abstraction (Live vs Explicit Test Mock)

public enum CloudKeychainBackingKind: String, Sendable, Equatable {
    case liveAppleCloudKeychain = "live_icloud_keychain"
    case inMemoryTestMock = "in_memory_test_mock"
}

public protocol KeychainSynchronizableBacking: Sendable {
    var backingKind: CloudKeychainBackingKind { get }
    func readData(service: String, account: String, accessGroup: String) throws -> Data?
    func writeData(_ data: Data, service: String, account: String, accessGroup: String) throws
    func deleteData(service: String, account: String, accessGroup: String) throws
}

public enum CloudBootstrapError: Error, LocalizedError, Equatable, Sendable {
    case capabilityUnavailable(String)
    case optInRequired
    case invalidBootstrapSecret
    case invalidHostIdentity
    case invalidEndpoints
    case invalidDeviceToken
    case keychainFailure(OSStatus)
    case encodingFailure(String)
    case decodingFailure(String)

    public var errorDescription: String? {
        switch self {
        case .capabilityUnavailable(let reason):
            return reason
        case .optInRequired:
            return "Same-Owner Auto-Pairing (iCloud Keychain) is opt-in and currently disabled."
        case .invalidBootstrapSecret:
            return "Refused to sync secret: iCloud Keychain bootstrap ONLY accepts revocable vbm_boot_* secrets (never provider API keys, admin tokens, or device tokens)."
        case .invalidHostIdentity:
            return "Bootstrap record requires a non-empty hostId and hostName."
        case .invalidEndpoints:
            return "Bootstrap record requires at least one valid http:// or https:// endpoint."
        case .invalidDeviceToken:
            return "Daemon returned an invalid per-device grant token (expected vbm_dev_*)."
        case .keychainFailure(let status):
            return "iCloud Keychain operation failed (OSStatus \(status))."
        case .encodingFailure(let detail):
            return "Failed to encode bootstrap record: \(detail)"
        case .decodingFailure(let detail):
            return "Failed to decode bootstrap record: \(detail)"
        }
    }
}

/// Real Apple Keychain Services synchronizable backing (`kSecAttrSynchronizable = true`).
/// Used ONLY when `CloudPairingSigningProbe` reports `.ready(accessGroup:)`.
public final class AppleSynchronizableKeychainBacking: KeychainSynchronizableBacking, @unchecked Sendable {
    public let backingKind: CloudKeychainBackingKind = .liveAppleCloudKeychain

    public init() {}

    public func readData(service: String, account: String, accessGroup: String) throws -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw CloudBootstrapError.keychainFailure(status)
        }
        return result as? Data
    }

    public func writeData(_ data: Data, service: String, account: String, accessGroup: String) throws {
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
        ]
        _ = SecItemDelete(baseQuery as CFDictionary)

        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        // Synchronizable items must use AfterFirstUnlock (never *ThisDeviceOnly).
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        let status = SecItemAdd(addQuery as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw CloudBootstrapError.keychainFailure(status)
        }
    }

    public func deleteData(service: String, account: String, accessGroup: String) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
            kSecAttrSynchronizable as String: kCFBooleanTrue as Any,
        ]
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw CloudBootstrapError.keychainFailure(status)
        }
    }
}

/// Deterministic in-memory mock backing for automated unit tests ONLY.
/// Explicitly distinguished from `.liveAppleCloudKeychain` via `backingKind == .inMemoryTestMock`.
public final class InMemoryCloudKeychainMock: KeychainSynchronizableBacking, @unchecked Sendable {
    public let backingKind: CloudKeychainBackingKind = .inMemoryTestMock

    private let lock = NSLock()
    private var storage: [String: Data] = [:]

    public init() {}

    private func compositeKey(service: String, account: String, accessGroup: String) -> String {
        "\(accessGroup)|\(service)|\(account)"
    }

    public func readData(service: String, account: String, accessGroup: String) throws -> Data? {
        lock.lock()
        defer { lock.unlock() }
        return storage[compositeKey(service: service, account: account, accessGroup: accessGroup)]
    }

    public func writeData(_ data: Data, service: String, account: String, accessGroup: String) throws {
        lock.lock()
        defer { lock.unlock() }
        storage[compositeKey(service: service, account: account, accessGroup: accessGroup)] = data
    }

    public func deleteData(service: String, account: String, accessGroup: String) throws {
        lock.lock()
        defer { lock.unlock() }
        storage.removeValue(forKey: compositeKey(service: service, account: account, accessGroup: accessGroup))
    }

    public func allStoredKeys() -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return Array(storage.keys).sorted()
    }

    public func rawPayload(service: String, account: String, accessGroup: String) -> Data? {
        lock.lock()
        defer { lock.unlock() }
        return storage[compositeKey(service: service, account: account, accessGroup: accessGroup)]
    }
}

// MARK: - CloudBootstrapStore

/// Coordinates opt-in same-owner iCloud Keychain bootstrap sync with hard security invariants
/// and explicit signing/entitlement verification.
public final class CloudBootstrapStore: @unchecked Sendable {
    public static let keychainService = "dev.vibemux.bootstrap.v1"
    public static let keychainAccount = "same-owner-bootstrap-record"
    public static let localKeyService = "dev.vibemux.apple.device-identity.v1"
    public static let localKeyAccount = "device-local-p256-private-key"
    public static let optInDefaultsKey = "dev.vibemux.apple.cloudBootstrapOptIn"
    public static let deviceIdDefaultsKey = "dev.vibemux.apple.stableDeviceId"

    public let probe: CloudPairingSigningProbe
    public let backing: any KeychainSynchronizableBacking
    public let localKeyBacking: any LocalDeviceKeyBacking
    private let defaults: UserDefaults
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(
        probe: CloudPairingSigningProbe = CloudPairingSigningProbe(),
        backing: any KeychainSynchronizableBacking = AppleSynchronizableKeychainBacking(),
        localKeyBacking: any LocalDeviceKeyBacking = AppleLocalOnlyKeychainBacking(),
        defaults: UserDefaults = .standard
    ) {
        self.probe = probe
        self.backing = backing
        self.localKeyBacking = localKeyBacking
        self.defaults = defaults
    }

    /// Explicit opt-in gate (OFF by default).
    public var isOptedIn: Bool {
        get { defaults.bool(forKey: Self.optInDefaultsKey) }
        set { defaults.set(newValue, forKey: Self.optInDefaultsKey) }
    }

    public var backingKind: CloudKeychainBackingKind {
        backing.backingKind
    }

    public func capability() -> CloudPairingCapability {
        probe.evaluate()
    }

    /// Stable random per-installation device UUID used when redeeming a revocable device grant.
    /// Never uses hardware serials, MAC addresses, or personal identifiers.
    public func stableDeviceId() -> String {
        if let existing = defaults.string(forKey: Self.deviceIdDefaultsKey), !existing.isEmpty {
            return existing
        }
        let generated = "dev-\(UUID().uuidString.lowercased())"
        defaults.set(generated, forKey: Self.deviceIdDefaultsKey)
        return generated
    }

    /// Loads or creates a strictly device-local (NEVER iCloud-synced!) P-256 identity keypair
    /// used to bind bootstrap enrollments & claims to this physical device instance (#249).
    public func loadOrCreateDeviceLocalIdentity() -> DeviceLocalKeyIdentity {
        let deviceId = stableDeviceId()
        let privateKey: P256.Signing.PrivateKey
        if let raw = localKeyBacking.readPrivateKeyData(service: Self.localKeyService, account: Self.localKeyAccount),
           let restored = try? P256.Signing.PrivateKey(rawRepresentation: raw)
        {
            privateKey = restored
        } else {
            let created = P256.Signing.PrivateKey()
            localKeyBacking.writePrivateKeyData(
                created.rawRepresentation,
                service: Self.localKeyService,
                account: Self.localKeyAccount
            )
            privateKey = created
        }

        let publicKeyBase64 = privateKey.publicKey.derRepresentation.base64EncodedString()
        let fingerprint = DeviceLocalKeyIdentity.fingerprint(forPublicKeyBase64: publicKeyBase64)
        return DeviceLocalKeyIdentity(
            deviceId: deviceId,
            publicKeyBase64: publicKeyBase64,
            keyFingerprint: fingerprint
        )
    }

    /// Enforces all hard security invariants before any bootstrap payload may touch iCloud Keychain.
    public static func validateBootstrapRecord(_ record: CloudBootstrapRecord) throws {
        let hostId = record.hostId.trimmingCharacters(in: .whitespacesAndNewlines)
        let hostName = record.hostName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !hostId.isEmpty, !hostName.isEmpty else {
            throw CloudBootstrapError.invalidHostIdentity
        }

        let secret = record.bootstrapSecret.trimmingCharacters(in: .whitespacesAndNewlines)
        // Strict allowlist: ONLY `vbm_boot_<hex>` bootstrap secrets may ever enter iCloud Keychain.
        // Rejects `vbm_dev_*`, `vbm_*` admin tokens, `sk-*`, `sk-ant-*`, OAuth tokens, etc.
        guard isValidBootstrapSecretFormat(secret) else {
            throw CloudBootstrapError.invalidBootstrapSecret
        }

        let validEndpoints = record.endpoints.filter { endpoint in
            guard let url = URL(string: endpoint),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https",
                  let host = url.host,
                  !host.isEmpty
            else {
                return false
            }
            return true
        }
        guard !validEndpoints.isEmpty else {
            throw CloudBootstrapError.invalidEndpoints
        }
    }

    public static func isValidBootstrapSecretFormat(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("vbm_boot_") else { return false }
        let suffix = trimmed.dropFirst("vbm_boot_".count)
        guard suffix.count >= 16 else { return false }
        return suffix.allSatisfy { ch in
            ch.isASCII && (ch.isNumber || ("a" ... "f").contains(ch) || ("A" ... "F").contains(ch) || ch == "_" || ch == "-")
        }
    }

    public static func isValidDeviceGrantTokenFormat(_ raw: String) -> Bool {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("vbm_dev_") else { return false }
        let suffix = trimmed.dropFirst("vbm_dev_".count)
        guard suffix.count >= 16 else { return false }
        return suffix.allSatisfy { ch in
            ch.isASCII && (ch.isNumber || ("a" ... "f").contains(ch) || ("A" ... "F").contains(ch) || ch == "_" || ch == "-")
        }
    }

    /// Publishes ONLY a validated `CloudBootstrapRecord` into synchronizable iCloud Keychain.
    /// Fails closed if not opted-in, if signing capability is unavailable, or if record violates secret invariants.
    public func publishBootstrapRecord(_ record: CloudBootstrapRecord) throws {
        guard isOptedIn else {
            throw CloudBootstrapError.optInRequired
        }
        let cap = capability()
        guard case .ready(let accessGroup) = cap else {
            throw CloudBootstrapError.capabilityUnavailable(
                cap.unavailableReason ?? CloudPairingCapability.adHocOrMismatchedReason
            )
        }
        try Self.validateBootstrapRecord(record)

        let data: Data
        do {
            data = try encoder.encode(record)
        } catch {
            throw CloudBootstrapError.encodingFailure(error.localizedDescription)
        }

        try backing.writeData(
            data,
            service: Self.keychainService,
            account: Self.keychainAccount,
            accessGroup: accessGroup
        )
    }

    /// Reads a synced `CloudBootstrapRecord` if and only if signing capability is `.ready(accessGroup:)`.
    /// Returns `nil` when capability is `.unavailable`, when no record exists, or when expired.
    public func readSyncedBootstrapRecord(
        includeExpired: Bool = false,
        nowMs: Double = Date().timeIntervalSince1970 * 1000.0
    ) throws -> CloudBootstrapRecord? {
        guard case .ready(let accessGroup) = capability() else {
            return nil
        }
        guard let data = try backing.readData(
            service: Self.keychainService,
            account: Self.keychainAccount,
            accessGroup: accessGroup
        ) else {
            return nil
        }
        let record: CloudBootstrapRecord
        do {
            record = try decoder.decode(CloudBootstrapRecord.self, from: data)
        } catch {
            throw CloudBootstrapError.decodingFailure(error.localizedDescription)
        }
        try Self.validateBootstrapRecord(record)
        if !includeExpired && record.isExpired(nowMs: nowMs) {
            return nil
        }
        return record
    }

    /// Removes the synced `CloudBootstrapRecord` from synchronizable iCloud Keychain (when capable).
    public func clearBootstrapRecord() throws {
        guard case .ready(let accessGroup) = capability() else {
            return
        }
        try backing.deleteData(
            service: Self.keychainService,
            account: Self.keychainAccount,
            accessGroup: accessGroup
        )
    }
}
