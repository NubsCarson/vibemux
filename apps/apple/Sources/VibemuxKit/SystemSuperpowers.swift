import AppIntents
import Foundation
import UserNotifications
#if os(iOS)
import ActivityKit
#endif

// MARK: - Interactive Local Notifications (OSC 7501 Blocked + Mesh Pending Approval)

public enum VibemuxNotificationIdentifiers {
    public static let approvalCategory = "VIBEMUX_APPROVAL"
    public static let blockedCategory = "VIBEMUX_BLOCKED"
    public static let approveAction = "APPROVE_ACTION"
    public static let rejectAction = "REJECT_ACTION"
}

@MainActor
public final class VibemuxNotificationManager: NSObject {
    public static let shared = VibemuxNotificationManager()

    private var isConfigured = false
    private var notifiedTaskIds: Set<String> = []
    private var notifiedBlockedFingerprints: [String: String] = [:]

    private override init() {
        super.init()
    }

    /// Returns `true` only when hosted inside a real `.app` bundle (never throws in `swift test` or CLI tools).
    public static var isAppBundleEnvironment: Bool {
        guard let bundleId = Bundle.main.bundleIdentifier, !bundleId.isEmpty else {
            return false
        }
        return Bundle.main.bundleURL.pathExtension.lowercased() == "app"
    }

    public func configureAndRequestAuthorizationIfNeeded() {
        guard Self.isAppBundleEnvironment, !isConfigured else { return }
        isConfigured = true

        let center = UNUserNotificationCenter.current()
        center.delegate = self

        let approve = UNNotificationAction(
            identifier: VibemuxNotificationIdentifiers.approveAction,
            title: "Approve",
            options: [.authenticationRequired]
        )
        let reject = UNNotificationAction(
            identifier: VibemuxNotificationIdentifiers.rejectAction,
            title: "Reject",
            options: [.destructive, .authenticationRequired]
        )
        let approvalCategory = UNNotificationCategory(
            identifier: VibemuxNotificationIdentifiers.approvalCategory,
            actions: [approve, reject],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )
        let blockedCategory = UNNotificationCategory(
            identifier: VibemuxNotificationIdentifiers.blockedCategory,
            actions: [],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([approvalCategory, blockedCategory])

        Task {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
        }
    }

    public func notifyPendingApprovalIfNeeded(task: BridgeTaskRecord) {
        guard task.status == .pendingApproval else { return }
        guard !notifiedTaskIds.contains(task.id) else { return }
        notifiedTaskIds.insert(task.id)

        guard Self.isAppBundleEnvironment else { return }
        configureAndRequestAuthorizationIfNeeded()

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
            "taskId": task.id,
        ]

        let request = UNNotificationRequest(
            identifier: "vibemux.approval.\(task.id)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request)
    }

    public func notifySessionBlockedIfNeeded(
        sessionId: String,
        sessionTitle: String,
        oscMessage: String
    ) {
        let message = oscMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        let fingerprint = message.isEmpty ? "blocked" : message
        guard notifiedBlockedFingerprints[sessionId] != fingerprint else { return }
        notifiedBlockedFingerprints[sessionId] = fingerprint

        guard Self.isAppBundleEnvironment else { return }
        configureAndRequestAuthorizationIfNeeded()

        let content = UNMutableNotificationContent()
        content.title = "\(sessionTitle) Needs Input"
        content.body = message.isEmpty ? "Session is blocked awaiting your confirmation." : message
        content.sound = .default
        content.categoryIdentifier = VibemuxNotificationIdentifiers.blockedCategory
        content.userInfo = [
            "kind": "blocked",
            "sessionId": sessionId,
        ]

        let request = UNNotificationRequest(
            identifier: "vibemux.blocked.\(sessionId)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(request)
    }

    public func clearBlockedState(for sessionId: String) {
        notifiedBlockedFingerprints.removeValue(forKey: sessionId)
    }

    public func pruneResolvedApprovals(activePendingIds: Set<String>) {
        notifiedTaskIds = notifiedTaskIds.intersection(activePendingIds)
    }

    public func handleNotificationAction(actionIdentifier: String, userInfo: [AnyHashable: Any]) async {
        let kind = userInfo["kind"] as? String
        if kind == "approval", let taskId = userInfo["taskId"] as? String {
            switch actionIdentifier {
            case VibemuxNotificationIdentifiers.approveAction:
                if let store = VibemuxStore.sharedActive {
                    await store.approveBridgeTask(taskId)
                } else {
                    let client = DaemonClient(config: .loadDefault())
                    _ = try? await client.approveBridgeTask(taskId: taskId)
                }
            case VibemuxNotificationIdentifiers.rejectAction:
                if let store = VibemuxStore.sharedActive {
                    await store.rejectBridgeTask(taskId)
                } else {
                    let client = DaemonClient(config: .loadDefault())
                    _ = try? await client.rejectBridgeTask(taskId: taskId)
                }
            default:
                if let store = VibemuxStore.sharedActive {
                    store.activeSheet = .mesh
                }
            }
        } else if kind == "blocked", let sessionId = userInfo["sessionId"] as? String {
            VibemuxStore.sharedActive?.selectSession(sessionId)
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
        let kind = response.notification.request.content.userInfo["kind"] as? String
        let taskId = response.notification.request.content.userInfo["taskId"] as? String
        let sessionId = response.notification.request.content.userInfo["sessionId"] as? String
        var safeInfo: [String: String] = [:]
        if let kind { safeInfo["kind"] = kind }
        if let taskId { safeInfo["taskId"] = taskId }
        if let sessionId { safeInfo["sessionId"] = sessionId }

        await VibemuxNotificationManager.shared.handleNotificationAction(
            actionIdentifier: actionId,
            userInfo: safeInfo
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
        blockedCount: Int = 0
    ) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        guard let session else {
            endAll()
            return
        }

        let effectiveBlocked = max(blockedCount, oscState == .blocked ? 1 : 0)
        let shouldDisplay = oscState == .working || oscState == .blocked || pendingApprovals > 0 || effectiveBlocked > 0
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
            blockedCount: effectiveBlocked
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
