import Foundation
import Testing
import UserNotifications
@testable import VibemuxKit

private final class NotificationMockURLProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: (@Sendable (URLRequest) throws -> (HTTPURLResponse, Data))?
    private static let lock = NSLock()

    static func setHandler(_ block: @escaping @Sendable (URLRequest) throws -> (HTTPURLResponse, Data)) {
        lock.lock()
        handler = block
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.lock()
        let active = Self.handler
        Self.lock.unlock()
        guard let active else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (resp, data) = try active(request)
            client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private func readRequestBody(_ request: URLRequest) -> Data {
    if let body = request.httpBody { return body }
    guard let stream = request.httpBodyStream else { return Data() }
    stream.open()
    defer { stream.close() }
    var out = Data()
    var buf = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
        let n = stream.read(&buf, maxLength: buf.count)
        if n > 0 { out.append(buf, count: n) } else { break }
    }
    return out
}

private final class RecordedHTTPRequests: @unchecked Sendable {
    struct Entry {
        let method: String
        let path: String
        let body: [String: Any]
    }

    private let lock = NSLock()
    private var entries: [Entry] = []

    func record(method: String, path: String, body: [String: Any]) {
        lock.lock()
        entries.append(Entry(method: method, path: path, body: body))
        lock.unlock()
    }

    func snapshot() -> [Entry] {
        lock.lock()
        defer { lock.unlock() }
        return entries
    }

    func clear() {
        lock.lock()
        entries.removeAll()
        lock.unlock()
    }
}

@MainActor
private final class MockNotificationCenter: VibemuxNotificationCenterControlling {
    weak var assignedDelegate: (any UNUserNotificationCenterDelegate)?
    var registeredCategories: Set<UNNotificationCategory> = []
    var requestedAuthOptions: [UNAuthorizationOptions] = []
    var scheduledRequests: [UNNotificationRequest] = []
    var configureCount = 0

    func setDelegate(_ delegate: any UNUserNotificationCenterDelegate) {
        assignedDelegate = delegate
        configureCount += 1
    }

    func setNotificationCategories(_ categories: Set<UNNotificationCategory>) {
        registeredCategories = categories
    }

    func requestAuthorization(options: UNAuthorizationOptions) {
        requestedAuthOptions.append(options)
    }

    func add(_ request: UNNotificationRequest) {
        scheduledRequests.append(request)
    }
}

@Suite("Interactive Notifications & Live Activity Polish Suite", .serialized)
struct InteractiveNotificationsAndLiveActivityTests {
    @Test("Category registration configures VIBEMUX_APPROVAL (Approve + Deny) and VIBEMUX_BLOCKED (Quick Reply text input)")
    @MainActor
    func categoryRegistrationAndScheduling() throws {
        let manager = VibemuxNotificationManager()
        let mockCenter = MockNotificationCenter()

        manager.configure(center: mockCenter)
        // Idempotent second call should not re-register
        manager.configure(center: mockCenter)

        #expect(mockCenter.configureCount == 1)
        #expect(mockCenter.assignedDelegate === manager)
        #expect(mockCenter.requestedAuthOptions == [[.alert, .sound, .badge]])
        #expect(mockCenter.registeredCategories.count == 2)

        let approvalCategory = try #require(
            mockCenter.registeredCategories.first(where: { $0.identifier == VibemuxNotificationIdentifiers.approvalCategory })
        )
        #expect(approvalCategory.actions.count == 2)
        #expect(approvalCategory.actions[0].identifier == VibemuxNotificationIdentifiers.approveAction)
        #expect(approvalCategory.actions[0].title == "Approve")
        #expect(approvalCategory.actions[0].options.contains(.authenticationRequired))
        #expect(approvalCategory.actions[1].identifier == VibemuxNotificationIdentifiers.denyAction)
        #expect(approvalCategory.actions[1].title == "Deny")
        #expect(approvalCategory.actions[1].options.contains(.destructive))
        #expect(approvalCategory.actions[1].options.contains(.authenticationRequired))

        let blockedCategory = try #require(
            mockCenter.registeredCategories.first(where: { $0.identifier == VibemuxNotificationIdentifiers.blockedCategory })
        )
        #expect(blockedCategory.actions.count == 1)
        let quickReply = try #require(blockedCategory.actions.first as? UNTextInputNotificationAction)
        #expect(quickReply.identifier == VibemuxNotificationIdentifiers.quickReplyAction)
        #expect(quickReply.title == "Quick Reply")
        #expect(quickReply.options.contains(.authenticationRequired))
        #expect(quickReply.textInputButtonTitle == "Send")
        #expect(quickReply.textInputPlaceholder == "Reply to agent…")

        // Schedule and deduplicate bridge approval, agent approval, structured approval, and blocked session
        let bridgeTask = BridgeTaskRecord(
            id: "task-approve-1",
            idempotencyKey: "idem-1",
            sourceHarness: "claude",
            targetNodeId: "mac-2",
            targetHarness: "codex",
            prompt: "Run release build",
            requiresApproval: true,
            status: .pendingApproval,
            approved: false,
            response: "",
            createdAt: 1000,
            updatedAt: 1000
        )
        manager.notifyPendingApprovalIfNeeded(task: bridgeTask)
        manager.notifyPendingApprovalIfNeeded(task: bridgeTask)

        let agentApproval = PendingApprovalItem(
            id: "appr-9",
            sessionId: "sess-alpha",
            kind: .permission,
            title: "Bash Command",
            message: "Allow swift test?",
            commandPreview: "swift test"
        )
        manager.notifyPendingAgentApprovalIfNeeded(approval: agentApproval, sessionTitle: "vibemux")
        manager.notifyPendingAgentApprovalIfNeeded(approval: agentApproval, sessionTitle: "vibemux")

        manager.notifyStructuredApprovalIfNeeded(
            sessionId: "sess-beta",
            sessionTitle: "nubstack",
            requestId: "req-77",
            prompt: "Apply patch?",
            command: "git apply"
        )

        manager.notifySessionBlockedIfNeeded(
            sessionId: "sess-gamma",
            sessionTitle: "vibemux",
            oscMessage: "Which branch should I target?"
        )
        manager.notifySessionBlockedIfNeeded(
            sessionId: "sess-gamma",
            sessionTitle: "vibemux",
            oscMessage: "Which branch should I target?"
        )

        #expect(mockCenter.scheduledRequests.count == 4)
        #expect(mockCenter.scheduledRequests[0].content.categoryIdentifier == VibemuxNotificationIdentifiers.approvalCategory)
        #expect(mockCenter.scheduledRequests[1].content.categoryIdentifier == VibemuxNotificationIdentifiers.approvalCategory)
        #expect(mockCenter.scheduledRequests[2].content.categoryIdentifier == VibemuxNotificationIdentifiers.approvalCategory)
        #expect(mockCenter.scheduledRequests[3].content.categoryIdentifier == VibemuxNotificationIdentifiers.blockedCategory)
    }

    @Test("Interactive actions route Approve/Deny to daemon approval endpoints and Quick Reply to put/send with fallback")
    @MainActor
    func interactiveActionRoutingAndFallback() async throws {
        let log = RecordedHTTPRequests()
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [NotificationMockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        let putForbiddenFlag = ManagedFlag(false)

        NotificationMockURLProtocol.setHandler { request in
            let url = request.url!
            let method = request.httpMethod ?? "GET"
            let bodyObj = (try? JSONSerialization.jsonObject(with: readRequestBody(request))) as? [String: Any] ?? [:]
            log.record(method: method, path: url.path, body: bodyObj)

            func json(_ text: String, status: Int = 200) -> (HTTPURLResponse, Data) {
                let resp = HTTPURLResponse(
                    url: url,
                    statusCode: status,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (resp, Data(text.utf8))
            }

            if method == "POST", url.path == "/api/bridge/tasks/task-1/approve" {
                return json(#"{"task":{"id":"task-1","idempotencyKey":"k1","sourceHarness":"claude","targetNodeId":"n2","targetHarness":"codex","prompt":"go","requiresApproval":true,"status":"completed","approved":true,"response":"","createdAt":1,"updatedAt":2}}"#)
            }
            if method == "POST", url.path == "/api/bridge/tasks/task-2/reject" {
                return json(#"{"task":{"id":"task-2","idempotencyKey":"k2","sourceHarness":"claude","targetNodeId":"n2","targetHarness":"codex","prompt":"no","requiresApproval":true,"status":"rejected","approved":false,"response":"","createdAt":1,"updatedAt":2}}"#)
            }
            if method == "POST", url.path == "/api/sessions/sess-1/approvals/respond" {
                let dec = (bodyObj["decision"] as? String) ?? "approve"
                return json(#"{"ok":true,"sessionId":"sess-1","approvalId":"appr-1","decision":"\#(dec)","dispatchedTo":"pty","resolved":true}"#)
            }
            if method == "POST", url.path == "/api/sessions/sess-2/approvals/req-42" {
                return json(#"{"ok":true,"sessionId":"sess-2","requestId":"req-42","resolved":true}"#)
            }
            if method == "POST", url.path == "/api/sessions/sess-blocked/put" {
                if putForbiddenFlag.get() {
                    return json(#"{"error":"Scoped grant lacks put access","code":"SCOPE_REQUIRED"}"#, status: 403)
                }
                return json(#"{"ok":true,"sessionId":"sess-blocked","turn":3,"sent":true,"from":null}"#)
            }
            if method == "POST", url.path == "/api/sessions/sess-blocked/send" {
                return json(#"{"ok":true,"sessionId":"sess-blocked","sent":true,"queued":false}"#)
            }
            if method == "GET", url.path == "/api/agents/status" {
                return json(#"{"ok":true,"agents":[]}"#)
            }
            if method == "GET", url.path == "/api/approvals" {
                return json(#"{"ok":true,"approvals":[]}"#)
            }
            if method == "GET", url.path == "/api/snapshot" {
                return json(#"{"connected":true,"version":"0.4.3","posture":"supervised","daemon":{"pid":1,"port":4390,"uptimeMs":10,"dataDir":"/tmp","harnesses":[]},"projects":[],"sessions":[],"accounts":[],"quotaPolicy":{"allowCrossProviderFailover":false,"activeAccountId":"","blockedReason":"","failoverCount":0},"worktrees":[],"disk":{"budgetMb":1000,"freeDiskMb":5000,"minFreeDiskMb":500,"totalUsedMb":10,"reclaimedMb":0},"nodes":[],"tasks":[],"mcpAttachments":[],"audit":[]}"#)
            }
            throw URLError(.badURL)
        }

        let manager = VibemuxNotificationManager()

        // 1. Bridge task Approve (background client path)
        let r1 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.approveAction,
            userInfo: ["kind": "approval", "approvalScope": "bridge", "taskId": "task-1"],
            fallbackClient: client
        )
        #expect(r1 == .approvedBridgeTask(taskId: "task-1"))

        // 2. Bridge task Deny & legacy Reject
        let r2 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.denyAction,
            userInfo: ["kind": "approval", "taskId": "task-2"],
            fallbackClient: client
        )
        #expect(r2 == .deniedBridgeTask(taskId: "task-2"))

        let r2Legacy = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.rejectAction,
            userInfo: ["kind": "approval", "taskId": "task-2"],
            fallbackClient: client
        )
        #expect(r2Legacy == .deniedBridgeTask(taskId: "task-2"))

        // 3. Inline session approval Approve + Deny
        let r3 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.approveAction,
            userInfo: ["kind": "approval", "approvalScope": "session", "sessionId": "sess-1", "approvalId": "appr-1"],
            fallbackClient: client
        )
        #expect(r3 == .approvedSessionApproval(sessionId: "sess-1", approvalId: "appr-1", requestId: nil))

        let r4 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.denyAction,
            userInfo: ["kind": "approval", "approvalScope": "session", "sessionId": "sess-1", "approvalId": "appr-1"],
            fallbackClient: client
        )
        #expect(r4 == .deniedSessionApproval(sessionId: "sess-1", approvalId: "appr-1", requestId: nil))

        // 4. Structured approval Approve + Deny
        let r5 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.approveAction,
            userInfo: ["kind": "approval", "approvalScope": "structured", "sessionId": "sess-2", "requestId": "req-42"],
            fallbackClient: client
        )
        #expect(r5 == .approvedSessionApproval(sessionId: "sess-2", approvalId: nil, requestId: "req-42"))

        let r6 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.denyAction,
            userInfo: ["kind": "approval", "approvalScope": "structured", "sessionId": "sess-2", "requestId": "req-42"],
            fallbackClient: client
        )
        #expect(r6 == .deniedSessionApproval(sessionId: "sess-2", approvalId: nil, requestId: "req-42"))

        // 5. Blocked agent Quick Reply -> POST /api/sessions/sess-blocked/put
        let r7 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.quickReplyAction,
            userInfo: ["kind": "blocked", "sessionId": "sess-blocked"],
            userText: "  Yes, use branch main  \n",
            fallbackClient: client
        )
        #expect(r7 == .sentQuickReply(sessionId: "sess-blocked", endpoint: .put, text: "Yes, use branch main"))

        // 6. Blocked agent Quick Reply when /put returns 403 -> falls back to POST /api/sessions/sess-blocked/send
        putForbiddenFlag.set(true)
        let r8 = await manager.handleNotificationAction(
            actionIdentifier: VibemuxNotificationIdentifiers.quickReplyAction,
            userInfo: ["kind": "blocked", "sessionId": "sess-blocked"],
            userText: "Continue with fallback",
            fallbackClient: client
        )
        #expect(r8 == .sentQuickReply(sessionId: "sess-blocked", endpoint: .send, text: "Continue with fallback"))

        // Verify exact daemon payloads
        let requests = log.snapshot()
        let respondApprove = try #require(requests.first(where: { $0.path == "/api/sessions/sess-1/approvals/respond" && ($0.body["decision"] as? String) == "approve" }))
        #expect(respondApprove.body["approvalId"] as? String == "appr-1")

        let respondDeny = try #require(requests.first(where: { $0.path == "/api/sessions/sess-1/approvals/respond" && ($0.body["decision"] as? String) == "deny" }))
        #expect(respondDeny.body["approvalId"] as? String == "appr-1")

        let structuredAccept = try #require(requests.first(where: { $0.path == "/api/sessions/sess-2/approvals/req-42" && ($0.body["decision"] as? String) == "accept" }))
        #expect(structuredAccept.method == "POST")

        let structuredDecline = try #require(requests.first(where: { $0.path == "/api/sessions/sess-2/approvals/req-42" && ($0.body["decision"] as? String) == "decline" }))
        #expect(structuredDecline.method == "POST")

        let putReq = try #require(requests.first(where: { $0.path == "/api/sessions/sess-blocked/put" && ($0.body["text"] as? String) == "Yes, use branch main" }))
        #expect(putReq.body["submit"] as? Bool == true)

        let sendFallback = try #require(requests.first(where: { $0.path == "/api/sessions/sess-blocked/send" }))
        #expect(sendFallback.body["text"] as? String == "Continue with fallback")
        #expect(sendFallback.body["submit"] as? Bool == true)
        #expect(sendFallback.body["mode"] as? String == "immediate")

        // 7. Default tap & dismiss behavior against active VibemuxStore
        let suiteName = "dev.vibemux.tests.notif.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client,
            defaults: defaults
        )
        defer { store.stop() }

        log.clear()
        let dismissResult = await manager.handleNotificationAction(
            actionIdentifier: UNNotificationDismissActionIdentifier,
            userInfo: ["kind": "approval", "taskId": "task-1"],
            store: store
        )
        #expect(dismissResult == .dismissed)
        #expect(store.activeSheet == nil)
        #expect(log.snapshot().isEmpty)

        let tapBridge = await manager.handleNotificationAction(
            actionIdentifier: UNNotificationDefaultActionIdentifier,
            userInfo: ["kind": "approval", "taskId": "task-1"],
            store: store
        )
        #expect(tapBridge == .openedMeshSheet(taskId: "task-1"))
        #expect(store.activeSheet == .mesh)

        let tapBlocked = await manager.handleNotificationAction(
            actionIdentifier: UNNotificationDefaultActionIdentifier,
            userInfo: ["kind": "blocked", "sessionId": "sess-blocked"],
            store: store
        )
        #expect(tapBlocked == .selectedSession(sessionId: "sess-blocked"))
        #expect(store.selectedSessionId == "sess-blocked")
    }

    @Test("Safe payload parsing rejects malformed, traversal, control-char, and empty quick-reply payloads with zero network calls")
    @MainActor
    func safePayloadHandling() async {
        let log = RecordedHTTPRequests()
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [NotificationMockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        NotificationMockURLProtocol.setHandler { request in
            log.record(method: request.httpMethod ?? "GET", path: request.url?.path ?? "", body: [:])
            throw URLError(.cannotConnectToHost)
        }

        let manager = VibemuxNotificationManager()

        let badPayloads: [[AnyHashable: Any]] = [
            [:],
            ["kind": 123],
            ["kind": "unknown", "taskId": "task-1"],
            ["kind": "approval"],
            ["kind": "approval", "taskId": "   "],
            ["kind": "approval", "taskId": "../etc/passwd"],
            ["kind": "approval", "taskId": "task/evil"],
            ["kind": "approval", "taskId": "task\nnewline"],
            ["kind": "approval", "taskId": "task\0nul"],
            ["kind": "approval", "taskId": String(repeating: "a", count: 300)],
            ["kind": "approval", "approvalScope": "structured", "sessionId": "sess-1"],
            ["kind": "blocked", "sessionId": ["not-a-string"]],
            ["kind": "blocked", "sessionId": "sess\\slash"],
        ]

        for payload in badPayloads {
            #expect(VibemuxNotificationPayload.parse(userInfo: payload) == nil)
            let result = await manager.handleNotificationAction(
                actionIdentifier: VibemuxNotificationIdentifiers.approveAction,
                userInfo: payload,
                fallbackClient: client
            )
            #expect(result == .ignored(reason: "invalid_payload"))
        }

        // Empty / whitespace-only Quick Reply text must never hit the daemon
        for blank in [nil, "", "   \n\t  ", "\0\0  "] {
            let result = await manager.handleNotificationAction(
                actionIdentifier: VibemuxNotificationIdentifiers.quickReplyAction,
                userInfo: ["kind": "blocked", "sessionId": "sess-valid"],
                userText: blank,
                fallbackClient: client
            )
            #expect(result == .ignored(reason: "empty_quick_reply"))
        }

        // Oversized Quick Reply text is stripped of NUL and truncated safely
        let oversized = "\0" + String(repeating: "x", count: VibemuxNotificationPayload.maxQuickReplyLength + 500)
        let sanitized = VibemuxNotificationPayload.sanitizeQuickReplyText(oversized)
        #expect(sanitized?.count == VibemuxNotificationPayload.maxQuickReplyLength)
        #expect(sanitized?.contains("\0") == false)

        // extractSafeUserInfo strips unknown & non-String entries
        let extracted = VibemuxNotificationPayload.extractSafeUserInfo([
            "kind": "blocked",
            "sessionId": "sess-9",
            "injectedObject": ["a": 1],
            "numeric": 42,
            "secret": "should-not-pass",
        ])
        #expect(extracted == ["kind": "blocked", "sessionId": "sess-9"])
        #expect(log.snapshot().isEmpty)
    }

    @Test("VibemuxStore accurately computes coolingCacheSessionCount and deduplicated blockedChildSessionCount for Live Activity")
    @MainActor
    func liveActivityCoolingCacheAndBlockedChildCounts() {
        let suiteName = "dev.vibemux.tests.liveactivity.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = VibemuxStore(defaults: defaults)
        let nowMs: Double = 1_765_500_000_000

        func makeSession(
            id: String,
            parentId: String = "",
            status: SessionDisplayStatus = .working,
            oscState: Osc7501State = .working,
            archived: Bool = false,
            promptCache: PromptCacheStatus? = nil,
            childAlerts: [ChildAlertEntry]? = nil,
            blockedChildCount: Int? = nil
        ) -> SessionRecord {
            SessionRecord(
                id: id,
                projectId: "proj-1",
                parentId: parentId,
                rootId: parentId.isEmpty ? id : parentId,
                harness: .claude,
                permissionMode: .supervised,
                accountId: "acc-1",
                worktreePath: "/tmp/proj",
                branch: "main",
                status: status,
                oscState: oscState,
                oscMessage: "",
                pid: 100,
                alive: true,
                archived: archived,
                createdAt: nowMs - 60_000,
                updatedAt: nowMs,
                lineCount: 10,
                recentOutput: "",
                queuedPrompts: [],
                promptCache: promptCache,
                childAlerts: childAlerts,
                blockedChildCount: blockedChildCount
            )
        }

        let rootWarm = makeSession(
            id: "root-1",
            promptCache: PromptCacheStatus(state: .warm, remainingMs: 240_000, expiresAt: nowMs + 240_000),
            childAlerts: [
                ChildAlertEntry(childSessionId: "child-1", state: "blocked", title: "Needs approval", message: "Run cmd")
            ],
            blockedChildCount: 2 // 1 listed (child-1) + 1 unlisted -> contributes 1 extra
        )
        let childBlockedCooling = makeSession(
            id: "child-1",
            parentId: "root-1",
            status: .blocked,
            oscState: .blocked,
            promptCache: PromptCacheStatus(state: .warm, remainingMs: 45_000, expiresAt: nowMs + 45_000, coolingThresholdMs: 120_000)
        )
        let childColdStatic = makeSession(
            id: "child-2",
            parentId: "root-1",
            status: .working,
            oscState: .working,
            promptCache: PromptCacheStatus(state: .cold, remainingMs: 0, expiresAt: nil)
        )
        let archivedCold = makeSession(
            id: "archived-1",
            archived: true,
            promptCache: PromptCacheStatus(state: .cold, remainingMs: 0, expiresAt: nil)
        )

        store.snapshot = ControlPlaneSnapshot(
            connected: true,
            version: "0.4.3",
            daemon: DaemonRuntimeInfo(pid: 1, port: 4390, uptimeMs: 1000, dataDir: "/tmp", harnesses: []),
            projects: [],
            sessions: [rootWarm, childBlockedCooling, childColdStatic, archivedCold],
            accounts: [],
            quotaPolicy: QuotaPolicySnapshot(allowCrossProviderFailover: false, activeAccountId: "", blockedReason: "", failoverCount: 0),
            worktrees: [],
            disk: DiskSnapshot(budgetMb: 1000, freeDiskMb: 5000, minFreeDiskMb: 500, totalUsedMb: 10, reclaimedMb: 0),
            nodes: [],
            tasks: [],
            mcpAttachments: [],
            audit: []
        )

        // Cooling/cold active sessions: child-1 (live cooling) + child-2 (static cold) = 2 (root-1 is warm, archived-1 ignored)
        #expect(store.coolingCacheSessionCount(nowMs: nowMs) == 2)

        // Blocked children: child-1 (deduped across childAlerts + child session status) + 1 unlisted from root-1's blockedChildCount = 2
        #expect(store.blockedChildSessionCount == 2)
    }
}

private final class ManagedFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Bool

    init(_ initial: Bool) {
        self.value = initial
    }

    func get() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return value
    }

    func set(_ newValue: Bool) {
        lock.lock()
        value = newValue
        lock.unlock()
    }
}
