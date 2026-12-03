import CryptoKit
import Foundation
import SwiftUI
import WebKit

// MARK: - Deterministic RFC-4122 UUIDv5 Browser Profile Identity

public enum AccountBrowserProfileIdentity {
    /// Fixed RFC-4122 UUIDv5 namespace shared byte-for-byte with the Vibemux Mac daemon.
    public static let namespaceString = "7f2b4b7e-8a61-4d39-9f4e-3a72c5e61b01"

    public static let namespaceUUID = UUID(uuidString: namespaceString)!

    /// Fixed 16-byte network-order namespace bytes for `7f2b4b7e-8a61-4d39-9f4e-3a72c5e61b01`.
    private static let namespaceData = Data([
        0x7f, 0x2b, 0x4b, 0x7e,
        0x8a, 0x61,
        0x4d, 0x39,
        0x9f, 0x4e,
        0x3a, 0x72, 0xc5, 0xe6, 0x1b, 0x01,
    ])

    /// Computes exact RFC-4122 UUIDv5 over `namespaceBytes || utf8("vibemux:account:" + accountId)`.
    /// Matches `@vibemux/daemon`'s `deriveAccountBrowserProfileUuid(accountId)` byte-for-byte.
    public static func uuid(forAccountId accountId: String) -> UUID {
        var name = "vibemux:account:\(accountId)"
        var hasher = Insecure.SHA1()
        hasher.update(data: namespaceData)
        name.withUTF8 { ptr in
            hasher.update(bufferPointer: UnsafeRawBufferPointer(ptr))
        }
        let digest = hasher.finalize()
        return digest.withUnsafeBytes { raw in
            let b = raw.bindMemory(to: UInt8.self)
            // RFC-4122 Section 4.3: version 5 (0101xxxx) and variant 1 (10xxxxxx).
            let b6 = (b[6] & 0x0F) | 0x50
            let b8 = (b[8] & 0x3F) | 0x80
            return UUID(uuid: (
                b[0], b[1], b[2], b[3],
                b[4], b[5], b6, b[7],
                b8, b[9], b[10], b[11],
                b[12], b[13], b[14], b[15]
            ))
        }
    }

    /// Lowercase canonical RFC-4122 UUID string (`xxxxxxxx-xxxx-5xxx-xxxx-xxxxxxxxxxxx`).
    public static func uuidString(forAccountId accountId: String) -> String {
        uuid(forAccountId: accountId).uuidString.lowercased()
    }

    /// Short 8-character lowercase profile tag for compact UI badges (`Isolated Profile · <short-uuid> · Local Only`).
    public static func shortIdentifier(forAccountId accountId: String) -> String {
        shortIdentifier(from: uuid(forAccountId: accountId))
    }

    public static func shortIdentifier(from uuid: UUID) -> String {
        String(uuid.uuidString.lowercased().prefix(8))
    }

    public static func shortIdentifier(fromUUIDString raw: String?) -> String? {
        guard let raw, let parsed = UUID(uuidString: raw.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            return nil
        }
        return shortIdentifier(from: parsed)
    }
}

// MARK: - Strict Official Provider Auth URL Validator

public enum OfficialAuthURLValidator {
    /// Strict maximum URL length matching `@vibemux/daemon`'s `MAX_URL_LENGTH` (`2048`).
    public static let maxURLLength = 2048

    /// Strict official provider authentication host allowlist.
    /// Rejects lookalike suffixes (`claude.ai.evil.com`), non-HTTPS schemes, percent-encoded hostnames, and userinfo URLs.
    public static let defaultAllowedHosts: Set<String> = [
        "claude.ai",
        "console.anthropic.com",
        "auth.openai.com",
        "chatgpt.com",
        "platform.openai.com",
        "accounts.google.com",
        "opencode.ai",
    ]

    public static func defaultAllowedHosts(for provider: ProviderId) -> Set<String> {
        switch provider {
        case .anthropic:
            ["claude.ai", "console.anthropic.com", "accounts.google.com"]
        case .openai:
            ["auth.openai.com", "chatgpt.com", "platform.openai.com", "accounts.google.com"]
        case .google:
            ["accounts.google.com"]
        }
    }

    public static func defaultOfficialLoginURL(for provider: ProviderId) -> String {
        switch provider {
        case .anthropic:
            "https://claude.ai/login"
        case .openai:
            "https://chatgpt.com"
        case .google:
            "https://accounts.google.com"
        }
    }

    /// Normalizes a server-supplied host list while strictly clamping it to the provider-scoped allowlist
    /// (or `defaultAllowedHosts` when `provider` is nil) so an unexpected host can never widen the embedded WebView allowlist.
    /// When a non-empty host list has an empty intersection, clamps strictly to provider defaults (never widening back to all 7 hosts)
    /// or fails closed (`[]`) when no provider scope is given.
    public static func clampedAllowedHosts(
        _ rawHosts: [String]?,
        for provider: ProviderId? = nil,
        includeGoogleSSO: Bool = false
    ) -> Set<String> {
        let baselineHosts = provider.map { defaultAllowedHosts(for: $0) } ?? defaultAllowedHosts
        guard let rawHosts, !rawHosts.isEmpty else {
            return baselineHosts
        }
        let cleaned = Set(
            rawHosts
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
                .filter { !$0.isEmpty }
        )
        var allowed = cleaned.intersection(baselineHosts)
        if allowed.isEmpty {
            guard let provider else {
                return includeGoogleSSO ? ["accounts.google.com"] : []
            }
            return defaultAllowedHosts(for: provider)
        }
        if includeGoogleSSO {
            allowed.insert("accounts.google.com")
        }
        return allowed
    }

    /// Validates an official authentication URL against HTTPS-only, max length (`2048`), and an exact host allowlist.
    /// Rejects `http://`, `javascript:`, `file://`, `data:`, userinfo (`user@host`), percent-encoded hostnames (`%` in host),
    /// backslashes, non-443 ports, and lookalike domains (`claude.ai.evil.com`).
    public static func validatedURL(_ raw: String, allowedHosts: Set<String> = defaultAllowedHosts) -> URL? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.count <= maxURLLength,
              trimmed.utf16.count <= maxURLLength,
              !trimmed.contains("\\"),
              trimmed.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
              trimmed.unicodeScalars.allSatisfy({ $0.value >= 0x20 && $0.value != 0x7F })
        else {
            return nil
        }

        // Reject raw `@` or `%` in authority segment to prevent URL parser userinfo and percent-encoded host differentials.
        if let schemeRange = trimmed.range(of: "://") {
            let afterScheme = trimmed[schemeRange.upperBound...]
            let authorityEnd = afterScheme.firstIndex(where: { $0 == "/" || $0 == "?" || $0 == "#" }) ?? afterScheme.endIndex
            let authority = afterScheme[..<authorityEnd]
            if authority.isEmpty || authority.contains("@") || authority.contains("%") {
                return nil
            }
        } else {
            return nil
        }

        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "https",
              components.user == nil,
              components.password == nil,
              components.percentEncodedUser == nil,
              components.percentEncodedPassword == nil,
              let rawHost = components.host,
              !rawHost.isEmpty,
              !rawHost.contains("%"),
              components.percentEncodedHost?.contains("%") != true,
              !rawHost.hasSuffix(".")
        else {
            return nil
        }

        if let port = components.port, port != 443 {
            return nil
        }

        let host = rawHost.lowercased()
        let isAllowedHost: Bool
        if allowedHosts.contains(host) {
            isAllowedHost = true
        } else {
            isAllowedHost = allowedHosts.contains { candidate in
                let cleaned = candidate.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                return !cleaned.isEmpty && !cleaned.hasSuffix(".") && cleaned == host
            }
        }
        guard isAllowedHost,
              let url = components.url,
              url.scheme?.lowercased() == "https",
              url.host?.lowercased() == host,
              url.user == nil,
              url.password == nil
        else {
            return nil
        }

        return url
    }
}

// MARK: - Isolated Per-Account WKWebsiteDataStore Manager

/// Wraps Apple's official `WKWebsiteDataStore(forIdentifier:)` (macOS 14+ / iOS 17+) so every CLI account
/// owns its own persistent, sandboxed local browser profile.
/// Cookies, SSO sessions, and localStorage stay strictly isolated per account, are never synced to iCloud,
/// and are never read, scraped, or exported by Vibemux.
@MainActor
public final class AccountIsolatedWebProfileManager {
    public static let shared = AccountIsolatedWebProfileManager()

    public init() {}

    public func profileIdentifier(forAccountId accountId: String) -> UUID {
        AccountBrowserProfileIdentity.uuid(forAccountId: accountId)
    }

    public func websiteDataStore(forAccountId accountId: String) -> WKWebsiteDataStore {
        let identifier = profileIdentifier(forAccountId: accountId)
        return WKWebsiteDataStore(forIdentifier: identifier)
    }

    public func makeWebViewConfiguration(forAccountId accountId: String) -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = websiteDataStore(forAccountId: accountId)
        configuration.defaultWebpagePreferences.allowsContentJavaScript = true
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        #if os(iOS)
        configuration.allowsInlineMediaPlayback = true
        #endif
        return configuration
    }

    public func clearProfileData(forAccountId accountId: String) async throws {
        let identifier = profileIdentifier(forAccountId: accountId)
        do {
            try await WKWebsiteDataStore.remove(forIdentifier: identifier)
        } catch {
            // If another view currently retains a WKWebView on this identifier, still purge all
            // website data in place before retrying identifier removal.
            let store = WKWebsiteDataStore(forIdentifier: identifier)
            await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        }
    }

    public func allPersistedProfileIdentifiers() async -> [UUID] {
        await WKWebsiteDataStore.allDataStoreIdentifiers
    }
}

// MARK: - Daemon Auth Profile & Re-Auth Codable Models

public enum AccountAuthState: String, Codable, Sendable, Hashable, CaseIterable {
    case ready
    case needsReauth = "needs_reauth"
    case unconfigured
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = AccountAuthState(rawValue: raw) ?? .unknown
    }

    public var label: String {
        switch self {
        case .ready: "Ready"
        case .needsReauth: "Needs Re-Auth"
        case .unconfigured: "Unconfigured"
        case .unknown: "Unknown"
        }
    }

    public var systemImage: String {
        switch self {
        case .ready: "checkmark.shield.fill"
        case .needsReauth: "exclamationmark.shield.fill"
        case .unconfigured: "shield.slash"
        case .unknown: "questionmark.circle"
        }
    }

    public var tintColor: Color {
        switch self {
        case .ready: VibemuxTheme.emerald
        case .needsReauth: VibemuxTheme.amber
        case .unconfigured: VibemuxTheme.slate
        case .unknown: VibemuxTheme.slate
        }
    }
}

public enum AccountReauthMethod: String, Codable, Sendable, Hashable, CaseIterable, Identifiable {
    case inAppProfile = "in_app_profile"
    case systemBrowser = "system_browser"
    case cliLogin = "cli_login"

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .inAppProfile: "In-App Profile"
        case .systemBrowser: "System Browser"
        case .cliLogin: "CLI / Device Code"
        }
    }

    public var shortTitle: String {
        switch self {
        case .inAppProfile: "Isolated Profile"
        case .systemBrowser: "System Browser"
        case .cliLogin: "CLI / Code"
        }
    }

    public var systemImage: String {
        switch self {
        case .inAppProfile: "lock.rectangle.stack"
        case .systemBrowser: "safari"
        case .cliLogin: "terminal"
        }
    }
}

public enum AccountReauthRunStatus: String, Codable, Sendable, Hashable {
    case starting
    case running
    case awaitingUser = "awaiting_user"
    case succeeded
    case failed
    case cancelled
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = AccountReauthRunStatus(rawValue: raw) ?? .unknown
    }

    public var isActive: Bool {
        switch self {
        case .starting, .running, .awaitingUser:
            true
        case .succeeded, .failed, .cancelled, .unknown:
            false
        }
    }

    public var isSuccess: Bool {
        self == .succeeded
    }

    public var label: String {
        switch self {
        case .starting: "Starting"
        case .running: "Running"
        case .awaitingUser: "Awaiting Sign-In"
        case .succeeded: "Succeeded"
        case .failed: "Failed"
        case .cancelled: "Cancelled"
        case .unknown: "Unknown"
        }
    }

    public var tintColor: Color {
        switch self {
        case .starting, .running: VibemuxTheme.slate
        case .awaitingUser: VibemuxTheme.amber
        case .succeeded: VibemuxTheme.emerald
        case .failed: VibemuxTheme.rose
        case .cancelled, .unknown: VibemuxTheme.slate
        }
    }
}

public struct AccountReauthRunPublic: Codable, Sendable, Hashable, Identifiable {
    public let runId: String
    public let accountId: String
    public let provider: ProviderId
    public let method: AccountReauthMethod
    public let status: AccountReauthRunStatus
    public let cliCommand: String
    public let detectedAuthUrl: String?
    public let deviceCode: String?
    public let safeOutputTail: String
    public let exitCode: Int?
    public let error: String?
    public let startedAt: Double
    public let updatedAt: Double
    public let finishedAt: Double?

    public var id: String { runId }

    public var validatedDetectedAuthURL: URL? {
        validatedDetectedAuthURL(allowedHosts: OfficialAuthURLValidator.defaultAllowedHosts(for: provider))
    }

    public func validatedDetectedAuthURL(allowedHosts: Set<String>) -> URL? {
        guard let detectedAuthUrl else { return nil }
        return OfficialAuthURLValidator.validatedURL(detectedAuthUrl, allowedHosts: allowedHosts)
    }

    enum CodingKeys: String, CodingKey {
        case runId
        case accountId
        case provider
        case method
        case status
        case cliCommand
        case detectedAuthUrl
        case deviceCode
        case safeOutputTail
        case exitCode
        case error
        case startedAt
        case updatedAt
        case finishedAt
    }

    public init(
        runId: String,
        accountId: String,
        provider: ProviderId,
        method: AccountReauthMethod,
        status: AccountReauthRunStatus,
        cliCommand: String = "",
        detectedAuthUrl: String? = nil,
        deviceCode: String? = nil,
        safeOutputTail: String = "",
        exitCode: Int? = nil,
        error: String? = nil,
        startedAt: Double,
        updatedAt: Double,
        finishedAt: Double? = nil
    ) {
        self.runId = runId
        self.accountId = accountId
        self.provider = provider
        self.method = method
        self.status = status
        self.cliCommand = cliCommand
        self.detectedAuthUrl = detectedAuthUrl
        self.deviceCode = deviceCode
        self.safeOutputTail = safeOutputTail
        self.exitCode = exitCode
        self.error = error
        self.startedAt = startedAt
        self.updatedAt = updatedAt
        self.finishedAt = finishedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.runId = try c.decode(String.self, forKey: .runId)
        self.accountId = try c.decode(String.self, forKey: .accountId)
        self.provider = try c.decode(ProviderId.self, forKey: .provider)
        self.method = try c.decode(AccountReauthMethod.self, forKey: .method)
        self.status = try c.decode(AccountReauthRunStatus.self, forKey: .status)
        self.cliCommand = try c.decodeIfPresent(String.self, forKey: .cliCommand) ?? ""
        self.detectedAuthUrl = try c.decodeIfPresent(String.self, forKey: .detectedAuthUrl)
        self.deviceCode = try c.decodeIfPresent(String.self, forKey: .deviceCode)
        self.safeOutputTail = try c.decodeIfPresent(String.self, forKey: .safeOutputTail) ?? ""
        self.exitCode = try c.decodeIfPresent(Int.self, forKey: .exitCode)
        self.error = try c.decodeIfPresent(String.self, forKey: .error)
        self.startedAt = try c.decodeIfPresent(Double.self, forKey: .startedAt) ?? 0
        self.updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? self.startedAt
        self.finishedAt = try c.decodeIfPresent(Double.self, forKey: .finishedAt)
    }
}

public struct AccountAuthProfileStatus: Codable, Sendable, Hashable, Identifiable {
    public let accountId: String
    public let provider: ProviderId
    public let label: String
    public let profileDir: String
    public let profileDirExists: Bool
    public let browserProfileUuid: String
    public let authState: AccountAuthState
    public let authStateReason: String
    public let supportedMethods: [AccountReauthMethod]
    public let officialLoginUrl: String
    public let allowedAuthHosts: [String]
    public let cliLoginCommand: String
    public let activeReauth: AccountReauthRunPublic?
    public let lastCheckedAt: Double
    public let lastReauthAt: Double?
    public let storageIsolationNote: String

    public var id: String { accountId }

    public var shortProfileUUID: String {
        AccountBrowserProfileIdentity.shortIdentifier(fromUUIDString: browserProfileUuid)
            ?? AccountBrowserProfileIdentity.shortIdentifier(forAccountId: accountId)
    }

    public var resolvedAllowedHosts: Set<String> {
        OfficialAuthURLValidator.clampedAllowedHosts(
            allowedAuthHosts,
            for: provider,
            includeGoogleSSO: true
        )
    }

    public var validatedOfficialLoginURL: URL? {
        if let url = OfficialAuthURLValidator.validatedURL(officialLoginUrl, allowedHosts: resolvedAllowedHosts) {
            return url
        }
        return OfficialAuthURLValidator.validatedURL(
            OfficialAuthURLValidator.defaultOfficialLoginURL(for: provider),
            allowedHosts: OfficialAuthURLValidator.defaultAllowedHosts(for: provider)
        )
    }

    public init(
        accountId: String,
        provider: ProviderId,
        label: String,
        profileDir: String,
        profileDirExists: Bool,
        browserProfileUuid: String,
        authState: AccountAuthState,
        authStateReason: String,
        supportedMethods: [AccountReauthMethod] = AccountReauthMethod.allCases,
        officialLoginUrl: String,
        allowedAuthHosts: [String],
        cliLoginCommand: String,
        activeReauth: AccountReauthRunPublic? = nil,
        lastCheckedAt: Double = 0,
        lastReauthAt: Double? = nil,
        storageIsolationNote: String = "Local isolated profile; never synced to iCloud."
    ) {
        self.accountId = accountId
        self.provider = provider
        self.label = label
        self.profileDir = profileDir
        self.profileDirExists = profileDirExists
        self.browserProfileUuid = browserProfileUuid
        self.authState = authState
        self.authStateReason = authStateReason
        self.supportedMethods = supportedMethods
        self.officialLoginUrl = officialLoginUrl
        self.allowedAuthHosts = allowedAuthHosts
        self.cliLoginCommand = cliLoginCommand
        self.activeReauth = activeReauth
        self.lastCheckedAt = lastCheckedAt
        self.lastReauthAt = lastReauthAt
        self.storageIsolationNote = storageIsolationNote
    }

    enum CodingKeys: String, CodingKey {
        case accountId
        case provider
        case label
        case profileDir
        case profileDirExists
        case browserProfileUuid
        case authState
        case authStateReason
        case supportedMethods
        case officialLoginUrl
        case allowedAuthHosts
        case cliLoginCommand
        case activeReauth
        case lastCheckedAt
        case lastReauthAt
        case storageIsolationNote
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let decodedAccountId = try c.decode(String.self, forKey: .accountId)
        let decodedProvider = try c.decode(ProviderId.self, forKey: .provider)
        self.accountId = decodedAccountId
        self.provider = decodedProvider
        self.label = try c.decodeIfPresent(String.self, forKey: .label) ?? decodedAccountId
        self.profileDir = try c.decodeIfPresent(String.self, forKey: .profileDir) ?? ""
        self.profileDirExists = try c.decodeIfPresent(Bool.self, forKey: .profileDirExists) ?? false
        self.browserProfileUuid = try c.decodeIfPresent(String.self, forKey: .browserProfileUuid)
            ?? AccountBrowserProfileIdentity.uuidString(forAccountId: decodedAccountId)
        self.authState = try c.decodeIfPresent(AccountAuthState.self, forKey: .authState) ?? .unknown
        self.authStateReason = try c.decodeIfPresent(String.self, forKey: .authStateReason) ?? ""
        let decodedMethods = try c.decodeIfPresent([AccountReauthMethod].self, forKey: .supportedMethods)
        self.supportedMethods = (decodedMethods?.isEmpty == false) ? decodedMethods! : AccountReauthMethod.allCases
        self.officialLoginUrl = try c.decodeIfPresent(String.self, forKey: .officialLoginUrl)
            ?? OfficialAuthURLValidator.defaultOfficialLoginURL(for: decodedProvider)
        self.allowedAuthHosts = try c.decodeIfPresent([String].self, forKey: .allowedAuthHosts)
            ?? Array(OfficialAuthURLValidator.defaultAllowedHosts(for: decodedProvider)).sorted()
        self.cliLoginCommand = try c.decodeIfPresent(String.self, forKey: .cliLoginCommand) ?? ""
        self.activeReauth = try c.decodeIfPresent(AccountReauthRunPublic.self, forKey: .activeReauth)
        self.lastCheckedAt = try c.decodeIfPresent(Double.self, forKey: .lastCheckedAt) ?? 0
        self.lastReauthAt = try c.decodeIfPresent(Double.self, forKey: .lastReauthAt)
        self.storageIsolationNote = try c.decodeIfPresent(String.self, forKey: .storageIsolationNote)
            ?? "Local isolated browser profile; never synced to iCloud."
    }

    /// Creates a local fallback profile status when the daemon hasn't returned auth profile metadata yet.
    public static func fallback(for account: AccountRecord) -> AccountAuthProfileStatus {
        let allowed = Array(OfficialAuthURLValidator.defaultAllowedHosts(for: account.provider)).sorted()
        let cliCommand: String
        switch account.provider {
        case .anthropic:
            cliCommand = "claude auth login"
        case .openai:
            cliCommand = "codex login"
        case .google:
            cliCommand = "agy auth login"
        }
        return AccountAuthProfileStatus(
            accountId: account.id,
            provider: account.provider,
            label: account.label.isEmpty ? account.id : account.label,
            profileDir: account.profileDir,
            profileDirExists: !account.profileDir.isEmpty,
            browserProfileUuid: AccountBrowserProfileIdentity.uuidString(forAccountId: account.id),
            authState: .unknown,
            authStateReason: "Check Mac daemon to inspect live CLI authentication status.",
            supportedMethods: AccountReauthMethod.allCases,
            officialLoginUrl: OfficialAuthURLValidator.defaultOfficialLoginURL(for: account.provider),
            allowedAuthHosts: allowed,
            cliLoginCommand: cliCommand,
            activeReauth: nil,
            lastCheckedAt: 0,
            lastReauthAt: nil,
            storageIsolationNote: "Isolated WKWebsiteDataStore per account. Local device only; never synced to iCloud."
        )
    }
}

public struct AccountAuthProfilesResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let profiles: [AccountAuthProfileStatus]

    public init(ok: Bool = true, profiles: [AccountAuthProfileStatus]) {
        self.ok = ok
        self.profiles = profiles
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case profiles
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.profiles = try c.decodeIfPresent([AccountAuthProfileStatus].self, forKey: .profiles) ?? []
    }
}

public struct AccountAuthProfileResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let profile: AccountAuthProfileStatus

    public init(ok: Bool = true, profile: AccountAuthProfileStatus) {
        self.ok = ok
        self.profile = profile
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case profile
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.profile = try c.decode(AccountAuthProfileStatus.self, forKey: .profile)
    }
}

public struct AccountReauthResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let run: AccountReauthRunPublic?
    public let profile: AccountAuthProfileStatus

    public init(ok: Bool = true, run: AccountReauthRunPublic?, profile: AccountAuthProfileStatus) {
        self.ok = ok
        self.run = run
        self.profile = profile
    }

    enum CodingKeys: String, CodingKey {
        case ok
        case run
        case profile
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.ok = try c.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        self.run = try c.decodeIfPresent(AccountReauthRunPublic.self, forKey: .run)
        self.profile = try c.decode(AccountAuthProfileStatus.self, forKey: .profile)
    }
}
