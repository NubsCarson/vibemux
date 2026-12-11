import AppIntents
import Foundation
import UserNotifications
#if os(iOS)
import ActivityKit
#endif

// MARK: - Interactive Local Notifications (OSC 7501 Blocked + Mesh & Session Approvals)

public enum VibemuxNotificationIdentifiers {
    public static let approvalCategory = "VIBEMUX_APPROVAL"
    public static let blockedCategory = "VIBEMUX_BLOCKED"
    public static let approveAction = "APPROVE_ACTION"
    public static let denyAction = "DENY_ACTION"
    /// Legacy alias retained for backwards compatibility with previously scheduled notifications.
    public static let rejectAction = "REJECT_ACTION"
    public static let quickReplyAction = "QUICK_REPLY_ACTION"
}

public enum VibemuxNotificationPayload: Equatable, Sendable {
    case bridgeApproval(taskId: String)
    case sessionApproval(sessionId: String, approvalId: String?, requestId: String?)
    case blockedSession(sessionId: String)

    public static let maxIdentifierLength = 256
    public static let maxQuickReplyLength = 8_192

    /// Validates a notification identifier (taskId / sessionId / approvalId / requestId):
    /// trims surrounding whitespace, rejects empty, oversized, control-character, or path-traversal values.
    public static func sanitizeIdentifier(_ raw: Any?, maxLength: Int = maxIdentifierLength) -> String? {
        guard let str = raw as? String else { return nil }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= maxLength else { return nil }
        guard !trimmed.contains("/"), !trimmed.contains("\\"), !trimmed.contains("..") else { return nil }
        let hasControlChar = trimmed.unicodeScalars.contains { scalar in
            scalar.value < 0x20 || scalar.value == 0x7F
        }
        guard !hasControlChar else { return nil }
        return trimmed
    }

    /// Sanitizes inline Quick Reply text from `UNTextInputNotificationResponse`.
    /// Strips NUL bytes, trims outer whitespace, rejects blank replies, and caps length safely.
    public static func sanitizeQuickReplyText(_ raw: String?, maxLength: Int = maxQuickReplyLength) -> String? {
        guard let raw else { return nil }
        let withoutNul = raw.replacingOccurrences(of: "\0", with: "")
        let trimmed = withoutNul.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if trimmed.count > maxLength {
            return String(trimmed.prefix(maxLength))
        }
        return trimmed
    }

    /// Safely extracts a minimal, typed `[String: String]` payload dictionary from raw `UNNotification` userInfo.
    public static func extractSafeUserInfo(_ raw: [AnyHashable: Any]) -> [String: String] {
        let allowedKeys = ["kind", "approvalScope", "taskId", "sessionId", "approvalId", "requestId"]
        var safe: [String: String] = [:]
        for key in allowedKeys {
            if let value = raw[key] as? String {
                safe[key] = value
            }
        }
        return safe
    }

    /// Parses and validates notification `userInfo` into a strictly typed payload, returning `nil` on malformed data.
    public static func parse(userInfo: [AnyHashable: Any]) -> VibemuxNotificationPayload? {
        guard let rawKind = userInfo["kind"] as? String else { return nil }
        let kind = rawKind.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        switch kind {
        case "approval":
            let scope = (userInfo["approvalScope"] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
            let taskId = sanitizeIdentifier(userInfo["taskId"])
            let sessionId = sanitizeIdentifier(userInfo["sessionId"])
            let approvalId = sanitizeIdentifier(userInfo["approvalId"])
            let requestId = sanitizeIdentifier(userInfo["requestId"])

            if scope == "session" || scope == "structured" || (taskId == nil && sessionId != nil) {
                guard let sessionId else { return nil }
                if scope == "structured" {
                    guard let requestId else { return nil }
                    return .sessionApproval(sessionId: sessionId, approvalId: approvalId, requestId: requestId)
                }
                guard approvalId != nil || requestId != nil || scope == "session" else { return nil }
                return .sessionApproval(sessionId: sessionId, approvalId: approvalId, requestId: requestId)
            }

            guard let taskId else { return nil }
            return .bridgeApproval(taskId: taskId)

        case "blocked":
            guard let sessionId = sanitizeIdentifier(userInfo["sessionId"]) else { return nil }
            return .blockedSession(sessionId: sessionId)

        default:
            return nil
        }
    }
}

public enum VibemuxNotificationActionResult: Equatable, Sendable {
    public enum QuickReplyEndpoint: String, Equatable, Sendable {
        case put
        case send
    }

    case approvedBridgeTask(taskId: String)
    case deniedBridgeTask(taskId: String)
    case approvedSessionApproval(sessionId: String, approvalId: String?, requestId: String?)
    case deniedSessionApproval(sessionId: String, approvalId: String?, requestId: String?)
    case sentQuickReply(sessionId: String, endpoint: QuickReplyEndpoint, text: String)
    case openedMeshSheet(taskId: String)
    case selectedSession(sessionId: String)
    case dismissed
    case ignored(reason: String)
}

@MainActor
public protocol VibemuxNotificationCenterControlling: AnyObject {
    func setDelegate(_ delegate: any UNUserNotificationCenterDelegate)
    func setNotificationCategories(_ categories: Set<UNNotificationCategory>)
    func requestAuthorization(options: UNAuthorizationOptions)
    func add(_ request: UNNotificationRequest)
}

@MainActor
private final class SystemNotificationCenterAdapter: VibemuxNotificationCenterControlling {
    func setDelegate(_ delegate: any UNUserNotificationCenterDelegate) {
        UNUserNotificationCenter.current().delegate = delegate
    }

    func setNotificationCategories(_ categories: Set<UNNotificationCategory>) {
        UNUserNotificationCenter.current().setNotificationCategories(categories)
    }

    func requestAuthorization(options: UNAuthorizationOptions) {
        Task { @MainActor in
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: options)
        }
    }

    func add(_ request: UNNotificationRequest) {
        UNUserNotificationCenter.current().add(request)
    }
}

@MainActor
public final class VibemuxNotificationManager: NSObject {
    public static let shared = VibemuxNotificationManager()

    private var isConfigured = false
    private var notifiedTaskIds: Set<String> = []
    private var notifiedAgentApprovalIds: Set<String> = []
    private var notifiedBlockedFingerprints: [String: String] = [:]
    private var customCenter: (any VibemuxNotificationCenterControlling)?

    public override init() {
        super.init()
    }

    /// Returns `true` only when hosted inside a real `.app` bundle (never throws in `swift test` or CLI tools).
    public static var isAppBundleEnvironment: Bool {
        guard let bundleId = Bundle.main.bundleIdentifier, !bundleId.isEmpty else {
            return false
        }
        return Bundle.main.bundleURL.pathExtension.lowercased() == "app"
    }

    /// Builds the interactive `UNNotificationCategory` set shared by macOS and iOS:
    /// - `VIBEMUX_APPROVAL`: one-tap `Approve` + `Deny` buttons (authentication required; real human tap).
    /// - `VIBEMUX_BLOCKED`: inline `UNTextInputNotificationAction` ("Quick Reply") sending directly to the blocked session.
    public static func buildNotificationCategories() -> Set<UNNotificationCategory> {
        let approve = UNNotificationAction(
            identifier: VibemuxNotificationIdentifiers.approveAction,
            title: "Approve",
            options: [.authenticationRequired]
        )
        let deny = UNNotificationAction(
            identifier: VibemuxNotificationIdentifiers.denyAction,
            title: "Deny",
            options: [.destructive, .authenticationRequired]
        )
        let approvalCategory = UNNotificationCategory(
            identifier: VibemuxNotificationIdentifiers.approvalCategory,
            actions: [approve, deny],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        let quickReply = UNTextInputNotificationAction(
            identifier: VibemuxNotificationIdentifiers.quickReplyAction,
            title: "Quick Reply",
            options: [.authenticationRequired],
            textInputButtonTitle: "Send",
            textInputPlaceholder: "Reply to agent…"
        )
        let blockedCategory = UNNotificationCategory(
            identifier: VibemuxNotificationIdentifiers.blockedCategory,
            actions: [quickReply],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )

        return [approvalCategory, blockedCategory]
    }

    public func configureAndRequestAuthorizationIfNeeded() {
        guard Self.isAppBundleEnvironment else { return }
        configure(center: SystemNotificationCenterAdapter())
    }

    /// Registers delegate, interactive notification categories, and authorization on the provided notification center.
    /// Idempotent unless `force == true`.
    public func configure(
        center: any VibemuxNotificationCenterControlling,
        force: Bool = false
    ) {
        guard force || !isConfigured else { return }
        isConfigured = true
        customCenter = center

        center.setDelegate(self)
        center.setNotificationCategories(Self.buildNotificationCategories())
        center.requestAuthorization(options: [.alert, .sound, .badge])
    }

    private func activeNotificationCenter() -> (any VibemuxNotificationCenterControlling)? {
        if let customCenter {
            return customCenter
        }
        guard Self.isAppBundleEnvironment else { return nil }
        configureAndRequestAuthorizationIfNeeded()
        return customCenter
    }

    public func notifyPendingApprovalIfNeeded(task: BridgeTaskRecord) {
        guard task.status == .pendingApproval else { return }
        guard let safeTaskId = VibemuxNotificationPayload.sanitizeIdentifier(task.id) else { return }
        guard !notifiedTaskIds.contains(safeTaskId) else { return }
        notifiedTaskIds.insert(safeTaskId)

        guard let center = activeNotificationCenter() else { return }

        let content = UNMutableNotificationContent()
        content.title = "Approval Needed · \(task.targetNodeId)/\(task.targetHarness)"
        content.subtitle = "From \(task.sourceHarness)"
        content.body = task.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? "A remote bridge task requires your confirmation."
            : task.prompt
        content.sound = .default
        content.categoryIdentifier = VibemuxNotificationIdentifiers.approvalCategory
        content.userInfo = [
            "kind": "approval",
            "approvalScope": "bridge",
            "taskId": safeTaskId,
        ]

        let request = UNNotificationRequest(
            identifier: "vibemux.approval.\(safeTaskId)",
            content: content,
            trigger: nil
        )
        center.add(request)
    }

    public func notifyPendingAgentApprovalIfNeeded(
        approval: PendingApprovalItem,
        sessionTitle: String
    ) {
        guard let safeSessionId = VibemuxNotificationPayload.sanitizeIdentifier(approval.sessionId),
              let safeApprovalId = VibemuxNotificationPayload.sanitizeIdentifier(approval.id)
        else { return }
        guard !notifiedAgentApprovalIds.contains(safeApprovalId) else { return }
        notifiedAgentApprovalIds.insert(safeApprovalId)

        guard let center = activeNotificationCenter() else { return }

        let content = UNMutableNotificationContent()
        content.title = "Approval Needed · \(sessionTitle)"
        if !approval.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            content.subtitle = approval.title
        }
        let cmd = approval.commandPreview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let msg = approval.message.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cmd.isEmpty {
            content.body = msg.isEmpty ? cmd : "\(msg)\n\(cmd)"
        } else {
            content.body = msg.isEmpty ? "An agent action requires your approval." : msg
        }
        content.sound = .default
        content.categoryIdentifier = VibemuxNotificationIdentifiers.approvalCategory

        var info: [String: String] = [
            "kind": "approval",
            "approvalScope": "session",
            "sessionId": safeSessionId,
            "approvalId": safeApprovalId,
        ]
        if let safeRequestId = VibemuxNotificationPayload.sanitizeIdentifier(approval.requestId) {
            info["requestId"] = safeRequestId
        }
        content.userInfo = info

        let request = UNNotificationRequest(
            identifier: "vibemux.session-approval.\(safeApprovalId)",
            content: content,
            trigger: nil
        )
        center.add(request)
    }

    public func notifyStructuredApprovalIfNeeded(
        sessionId: String,
        sessionTitle: String,
        requestId: String,
        prompt: String,
        command: String? = nil
    ) {
        guard let safeSessionId = VibemuxNotificationPayload.sanitizeIdentifier(sessionId),
              let safeRequestId = VibemuxNotificationPayload.sanitizeIdentifier(requestId)
        else { return }
        let dedupKey = "structured:\(safeSessionId):\(safeRequestId)"
        guard !notifiedAgentApprovalIds.contains(dedupKey) else { return }
        notifiedAgentApprovalIds.insert(dedupKey)

        guard let center = activeNotificationCenter() else { return }

        let content = UNMutableNotificationContent()
        content.title = "Approval Needed · \(sessionTitle)"
        let cleanCmd = command?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let cleanPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        if !cleanCmd.isEmpty {
            content.subtitle = cleanCmd
        }
        content.body = cleanPrompt.isEmpty ? "Session is waiting for your approval." : cleanPrompt
        content.sound = .default
        content.categoryIdentifier = VibemuxNotificationIdentifiers.approvalCategory
        content.userInfo = [
            "kind": "approval",
            "approvalScope": "structured",
            "sessionId": safeSessionId,
            "requestId": safeRequestId,
        ]

        let request = UNNotificationRequest(
            identifier: "vibemux.structured-approval.\(safeSessionId).\(safeRequestId)",
            content: content,
            trigger: nil
        )
        center.add(request)
    }

    public func notifySessionBlockedIfNeeded(
        sessionId: String,
        sessionTitle: String,
        oscMessage: String
    ) {
        guard let safeSessionId = VibemuxNotificationPayload.sanitizeIdentifier(sessionId) else { return }
        let message = oscMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        let fingerprint = message.isEmpty ? "blocked" : message
        guard notifiedBlockedFingerprints[safeSessionId] != fingerprint else { return }
        notifiedBlockedFingerprints[safeSessionId] = fingerprint

        guard let center = activeNotificationCenter() else { return }

        let content = UNMutableNotificationContent()
        content.title = "\(sessionTitle) Needs Input"
        content.body = message.isEmpty ? "Session is blocked awaiting your reply." : message
        content.sound = .default
        content.categoryIdentifier = VibemuxNotificationIdentifiers.blockedCategory
        content.userInfo = [
            "kind": "blocked",
            "sessionId": safeSessionId,
        ]

        let request = UNNotificationRequest(
            identifier: "vibemux.blocked.\(safeSessionId)",
            content: content,
            trigger: nil
        )
        center.add(request)
    }

    public func clearBlockedState(for sessionId: String) {
        notifiedBlockedFingerprints.removeValue(forKey: sessionId)
    }

    public func pruneResolvedApprovals(activePendingIds: Set<String>) {
        notifiedTaskIds = notifiedTaskIds.intersection(activePendingIds)
    }

    public func pruneResolvedAgentApprovals(activeApprovalIds: Set<String>) {
        notifiedAgentApprovalIds = notifiedAgentApprovalIds.filter { key in
            key.hasPrefix("structured:") || activeApprovalIds.contains(key)
        }
    }

    public func clearStructuredApproval(sessionId: String, requestId: String) {
        notifiedAgentApprovalIds.remove("structured:\(sessionId):\(requestId)")
    }

    @discardableResult
    public func handleNotificationAction(
        actionIdentifier: String,
        userInfo: [AnyHashable: Any],
        userText: String? = nil,
        store: VibemuxStore? = nil,
        fallbackClient: DaemonClient? = nil
    ) async -> VibemuxNotificationActionResult {
        if actionIdentifier == UNNotificationDismissActionIdentifier {
            return .dismissed
        }

        guard let payload = VibemuxNotificationPayload.parse(userInfo: userInfo) else {
            return .ignored(reason: "invalid_payload")
        }

        let activeStore = store ?? VibemuxStore.sharedActive

        switch payload {
        case .bridgeApproval(let taskId):
            switch actionIdentifier {
            case VibemuxNotificationIdentifiers.approveAction:
                let ok: Bool
                if let activeStore {
                    ok = await activeStore.approveBridgeTask(taskId)
                } else {
                    let client = fallbackClient ?? DaemonClient(config: .loadDefault())
                    ok = (try? await client.approveBridgeTask(taskId: taskId)) != nil
                }
                if ok {
                    notifiedTaskIds.remove(taskId)
                    return .approvedBridgeTask(taskId: taskId)
                }
                return .ignored(reason: "bridge_approve_failed")

            case VibemuxNotificationIdentifiers.denyAction, VibemuxNotificationIdentifiers.rejectAction:
                let ok: Bool
                if let activeStore {
                    ok = await activeStore.rejectBridgeTask(taskId)
                } else {
                    let client = fallbackClient ?? DaemonClient(config: .loadDefault())
                    ok = (try? await client.rejectBridgeTask(taskId: taskId)) != nil
                }
                if ok {
                    notifiedTaskIds.remove(taskId)
                    return .deniedBridgeTask(taskId: taskId)
                }
                return .ignored(reason: "bridge_deny_failed")

            case UNNotificationDefaultActionIdentifier:
                activeStore?.activeSheet = .mesh
                return .openedMeshSheet(taskId: taskId)

            default:
                return .ignored(reason: "unknown_action")
            }

        case .sessionApproval(let sessionId, let approvalId, let requestId):
            switch actionIdentifier {
            case VibemuxNotificationIdentifiers.approveAction:
                let ok = await dispatchSessionApprovalDecision(
                    approve: true,
                    sessionId: sessionId,
                    approvalId: approvalId,
                    requestId: requestId,
                    activeStore: activeStore,
                    fallbackClient: fallbackClient
                )
                if ok {
                    clearBlockedState(for: sessionId)
                    if let approvalId { notifiedAgentApprovalIds.remove(approvalId) }
                    if let requestId { clearStructuredApproval(sessionId: sessionId, requestId: requestId) }
                    return .approvedSessionApproval(
                        sessionId: sessionId,
                        approvalId: approvalId,
                        requestId: requestId
                    )
                }
                return .ignored(reason: "session_approve_failed")

            case VibemuxNotificationIdentifiers.denyAction, VibemuxNotificationIdentifiers.rejectAction:
                let ok = await dispatchSessionApprovalDecision(
                    approve: false,
                    sessionId: sessionId,
                    approvalId: approvalId,
                    requestId: requestId,
                    activeStore: activeStore,
                    fallbackClient: fallbackClient
                )
                if ok {
                    clearBlockedState(for: sessionId)
                    if let approvalId { notifiedAgentApprovalIds.remove(approvalId) }
                    if let requestId { clearStructuredApproval(sessionId: sessionId, requestId: requestId) }
                    return .deniedSessionApproval(
                        sessionId: sessionId,
                        approvalId: approvalId,
                        requestId: requestId
                    )
                }
                return .ignored(reason: "session_deny_failed")

            case UNNotificationDefaultActionIdentifier:
                activeStore?.selectSession(sessionId)
                return .selectedSession(sessionId: sessionId)

            default:
                return .ignored(reason: "unknown_action")
            }

        case .blockedSession(let sessionId):
            switch actionIdentifier {
            case VibemuxNotificationIdentifiers.quickReplyAction:
                guard let replyText = VibemuxNotificationPayload.sanitizeQuickReplyText(userText) else {
                    return .ignored(reason: "empty_quick_reply")
                }
                guard let usedEndpoint = await dispatchQuickReply(
                    sessionId: sessionId,
                    text: replyText,
                    activeStore: activeStore,
                    fallbackClient: fallbackClient
                ) else {
                    return .ignored(reason: "quick_reply_failed")
                }
                clearBlockedState(for: sessionId)
                return .sentQuickReply(sessionId: sessionId, endpoint: usedEndpoint, text: replyText)

            case UNNotificationDefaultActionIdentifier:
                activeStore?.selectSession(sessionId)
                return .selectedSession(sessionId: sessionId)

            default:
                return .ignored(reason: "unknown_action")
            }
        }
    }

    private func dispatchSessionApprovalDecision(
        approve: Bool,
        sessionId: String,
        approvalId: String?,
        requestId: String?,
        activeStore: VibemuxStore?,
        fallbackClient: DaemonClient?
    ) async -> Bool {
        if approvalId == nil, let requestId {
            let decision: StructuredApprovalDecision = approve ? .accept : .decline
            if let activeStore {
                return await activeStore.resolveApproval(
                    sessionId: sessionId,
                    requestId: requestId,
                    decision: decision
                )
            }
            let client = fallbackClient ?? DaemonClient(config: .loadDefault())
            return (try? await client.resolveSessionApproval(
                sessionId: sessionId,
                requestId: requestId,
                decision: decision
            )) != nil
        }

        let decision: ApprovalResponseDecision = approve ? .approve : .deny
        if let activeStore {
            return await activeStore.respondToApproval(
                sessionId: sessionId,
                approvalId: approvalId,
                decision: decision
            )
        }
        let client = fallbackClient ?? DaemonClient(config: .loadDefault())
        return (try? await client.respondToApproval(
            sessionId: sessionId,
            approvalId: approvalId,
            decision: decision
        )) != nil
    }

    private func dispatchQuickReply(
        sessionId: String,
        text: String,
        activeStore: VibemuxStore?,
        fallbackClient: DaemonClient?
    ) async -> VibemuxNotificationActionResult.QuickReplyEndpoint? {
        if let activeStore {
            return await activeStore.sendNotificationQuickReply(sessionId: sessionId, text: text)
        }
        let client = fallbackClient ?? DaemonClient(config: .loadDefault())
        return await Self.sendQuickReply(via: client, sessionId: sessionId, text: text)
    }

    /// Sends a human Quick Reply from a blocked-agent notification to the daemon's `put` endpoint first,
    /// falling back to `send` (`mode: .immediate`) when `put` returns HTTP 403/404 (e.g., scoped iOS `chat` grant).
    public static func sendQuickReply(
        via client: DaemonClient,
        sessionId: String,
        text: String
    ) async -> VibemuxNotificationActionResult.QuickReplyEndpoint? {
        do {
            _ = try await client.putSessionPrompt(sessionId: sessionId, text: text, submit: true)
            return .put
        } catch let err as DaemonClientError {
            guard err.httpStatus == 403 || err.httpStatus == 404 else {
                return nil
            }
            do {
                _ = try await client.sendToSession(
                    sessionId: sessionId,
                    text: text,
                    submit: true,
                    mode: .immediate
                )
                return .send
            } catch {
                return nil
            }
        } catch {
            return nil
        }
    }
}

extension VibemuxNotificationManager: UNUserNotificationCenterDelegate {
    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .badge]
    }

    nonisolated public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let actionId = response.actionIdentifier
        let userText = (response as? UNTextInputNotificationResponse)?.userText
        let safeInfo = VibemuxNotificationPayload.extractSafeUserInfo(
            response.notification.request.content.userInfo
        )

        _ = await VibemuxNotificationManager.shared.handleNotificationAction(
            actionIdentifier: actionId,
            userInfo: safeInfo,
            userText: userText
        )
    }
}

// MARK: - Siri & iPhone 16 Pro Action Button (AppIntents)

public struct StartVibemuxVoiceIntent: AppIntent {
    public static let title: LocalizedStringResource = "Start Vibemux Voice"
    public static let description = IntentDescription(
        "Opens Vibemux and starts two-way live voice mode with Vibe Coordinator."
    )
    public static let openAppWhenRun: Bool = true

    public init() {}

    @MainActor
    public func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let store = VibemuxStore.sharedActive else {
            return .result(dialog: "Opening Vibemux Voice Mode in Vibe Coordinator.")
        }
        if store.snapshot == nil {
            _ = await store.refreshSnapshot(initial: false)
        }
        store.selectCoordinator()
        if !store.voice.isLiveVoiceActive {
            store.voice.toggleLiveVoice()
        }
        return .result(dialog: "Listening in Vibe Coordinator.")
    }
}

public struct AskVibemuxIntent: AppIntent {
    public static let title: LocalizedStringResource = "Ask Vibemux"
    public static let description = IntentDescription(
        "Sends a prompt directly to Vibe Coordinator across your repos and devices."
    )
    public static let openAppWhenRun: Bool = false

    @Parameter(title: "Prompt")
    public var prompt: String

    public init() {}

    public init(prompt: String) {
        self.prompt = prompt
    }

    @MainActor
    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let cleaned = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else {
            return .result(dialog: "Tell me what you want to ask Vibe Coordinator.")
        }

        if let store = VibemuxStore.sharedActive {
            if store.snapshot == nil {
                _ = await store.refreshSnapshot(initial: false)
            }
            store.selectCoordinator()
            await store.sendPrompt(
                text: cleaned,
                mode: .auto,
                sessionId: SessionRecord.coordinatorSessionId
            )
            return .result(dialog: "Sent to Vibe Coordinator.")
        }

        let client = DaemonClient(config: .loadDefault())
        do {
            _ = try await client.sendCoordinator(text: cleaned, submit: true)
            return .result(dialog: "Sent your prompt to Vibe Coordinator.")
        } catch {
            // Graceful fallback for older daemons without /api/coordinator/send
            let snapshot = try await client.getSnapshot()
            guard let session = snapshot.sessions.first(where: { !$0.archived }) ?? snapshot.sessions.first else {
                return .result(dialog: "No active Vibemux session is running right now.")
            }
            _ = try await client.sendToSession(sessionId: session.id, text: cleaned, submit: true, mode: .auto)
            let projectName = snapshot.projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
            return .result(dialog: "Sent your prompt to \(projectName).")
        }
    }
}

public struct VibemuxStatusIntent: AppIntent {
    public static let title: LocalizedStringResource = "Vibemux Status"
    public static let description = IntentDescription(
        "Checks active sessions, blocked prompts, pending approvals, and safety posture in Vibemux."
    )
    public static let openAppWhenRun: Bool = false

    public init() {}

    @MainActor
    public func perform() async throws -> some IntentResult & ProvidesDialog {
        let snapshot: ControlPlaneSnapshot
        if let store = VibemuxStore.sharedActive, let cached = store.snapshot {
            snapshot = cached
        } else {
            let client = DaemonClient(config: .loadDefault())
            snapshot = try await client.getSnapshot()
        }

        let activeSessions = snapshot.sessions.filter { !$0.archived }
        let workingCount = activeSessions.filter { $0.status == .working || $0.oscState == .working }.count
        let blockedCount = activeSessions.filter { $0.status == .blocked || $0.oscState == .blocked }.count
        let approvalCount = snapshot.tasks.filter { $0.status == .pendingApproval }.count

        var parts: [String] = []
        parts.append("\(activeSessions.count) active session\(activeSessions.count == 1 ? "" : "s")")
        if workingCount > 0 {
            parts.append("\(workingCount) working")
        }
        if blockedCount > 0 {
            parts.append("\(blockedCount) blocked")
        }
        if approvalCount > 0 {
            parts.append("\(approvalCount) approval\(approvalCount == 1 ? "" : "s") pending")
        } else {
            parts.append("no pending approvals")
        }
        parts.append("\(snapshot.posture.displayName) posture")

        return .result(dialog: "Vibemux has \(parts.joined(separator: ", ")).")
    }
}

public struct VibemuxShortcutsProvider: AppShortcutsProvider {
    public static var shortcutTileColor: ShortcutTileColor { .teal }

    public static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: StartVibemuxVoiceIntent(),
            phrases: [
                "Start voice in \(.applicationName)",
                "Talk to \(.applicationName)",
                "Start live voice with \(.applicationName)",
            ],
            shortTitle: "Start Voice",
            systemImageName: "waveform"
        )
        AppShortcut(
            intent: AskVibemuxIntent(),
            phrases: [
                "Ask \(.applicationName)",
                "Send prompt to \(.applicationName)",
            ],
            shortTitle: "Ask Vibemux",
            systemImageName: "bubble.left.and.text.bubble.right"
        )
        AppShortcut(
            intent: VibemuxStatusIntent(),
            phrases: [
                "Check \(.applicationName) status",
                "How is \(.applicationName) doing",
            ],
            shortTitle: "Vibemux Status",
            systemImageName: "terminal"
        )
    }
}

// MARK: - iOS 26 Dynamic Island & Lock Screen Live Activity (ActivityKit)

#if os(iOS)
@MainActor
public final class VibemuxLiveActivityManager {
    public static let shared = VibemuxLiveActivityManager()

    private var activeActivityId: String?
    private var lastPushedState: VibemuxActivityAttributes.ContentState?

    private init() {}

    public func sync(
        session: SessionRecord?,
        projectName: String?,
        oscState: Osc7501State,
        oscMessage: String,
        pendingApprovals: Int,
        blockedCount: Int = 0,
        coolingCacheCount: Int = 0,
        blockedChildCount: Int = 0
    ) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        guard let session else {
            endAll()
            return
        }

        let safeCooling = max(0, coolingCacheCount)
        let safeBlockedChildren = max(0, blockedChildCount)
        let effectiveBlocked = max(max(blockedCount, safeBlockedChildren), oscState == .blocked ? 1 : 0)
        let shouldDisplay = oscState == .working
            || oscState == .blocked
            || pendingApprovals > 0
            || effectiveBlocked > 0
            || safeBlockedChildren > 0
        guard shouldDisplay else {
            if activeActivityId != nil {
                endAll()
            }
            return
        }

        let effectiveOscState: Osc7501State = (effectiveBlocked > 0 && oscState != .blocked) ? .blocked : oscState
        let progress: Double = switch effectiveOscState {
        case .working: 0.62
        case .blocked: 0.85
        case .done: 1.0
        case .idle: (pendingApprovals > 0 || effectiveBlocked > 0) ? 0.5 : 0.0
        }

        let cleanMessage = oscMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedMessage: String = {
            if safeBlockedChildren > 0 && cleanMessage.isEmpty {
                return "\(safeBlockedChildren) child agent\(safeBlockedChildren == 1 ? "" : "s") waiting for attention"
            }
            if effectiveBlocked > 0 && cleanMessage.isEmpty {
                return "\(effectiveBlocked) agent\(effectiveBlocked == 1 ? "" : "s") waiting for approval"
            }
            if !cleanMessage.isEmpty { return cleanMessage }
            if pendingApprovals > 0 {
                return "\(pendingApprovals) approval\(pendingApprovals == 1 ? "" : "s") waiting"
            }
            return effectiveOscState == .blocked ? "Awaiting confirmation" : "Agent working…"
        }()

        let nextState = VibemuxActivityAttributes.ContentState(
            sessionTitle: projectName ?? session.projectId,
            harness: session.harness.displayName,
            oscState: effectiveOscState,
            oscMessage: resolvedMessage,
            pendingApprovals: pendingApprovals,
            progress: progress,
            blockedCount: effectiveBlocked,
            coolingCacheCount: safeCooling,
            blockedChildCount: safeBlockedChildren
        )

        if let existingId = activeActivityId ?? Activity<VibemuxActivityAttributes>.activities.first?.id {
            activeActivityId = existingId
            guard lastPushedState != nextState else { return }
            lastPushedState = nextState
            Task {
                await Self.updateActivity(id: existingId, state: nextState)
            }
            return
        }

        let attributes = VibemuxActivityAttributes(sessionId: session.id)
        let content = ActivityContent(state: nextState, staleDate: Date().addingTimeInterval(300))
        if let created = try? Activity.request(attributes: attributes, content: content, pushType: nil) {
            activeActivityId = created.id
            lastPushedState = nextState
        }
    }

    public func endAll() {
        lastPushedState = nil
        activeActivityId = nil
        Task {
            await Self.endAllActivities()
        }
    }

    nonisolated private static func updateActivity(
        id: String,
        state: VibemuxActivityAttributes.ContentState
    ) async {
        guard let activity = Activity<VibemuxActivityAttributes>.activities.first(where: { $0.id == id }) else {
            return
        }
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(300))
        await activity.update(content)
    }

    nonisolated private static func endAllActivities() async {
        for activity in Activity<VibemuxActivityAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }
}
#endif
