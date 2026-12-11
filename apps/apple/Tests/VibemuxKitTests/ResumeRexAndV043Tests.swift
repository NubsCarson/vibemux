import Foundation
import Testing
@testable import VibemuxKit

private final class ResumeRexV043MockURLProtocol: URLProtocol, @unchecked Sendable {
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

private func readBodyData(_ request: URLRequest) -> Data {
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

private final class RequestLogRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var entries: [(method: String, url: String, body: [String: Any])] = []

    func record(method: String, url: String, body: [String: Any]) {
        lock.lock()
        entries.append((method, url, body))
        lock.unlock()
    }

    func snapshot() -> [(method: String, url: String, body: [String: Any])] {
        lock.lock()
        defer { lock.unlock() }
        return entries
    }
}

@Suite("OSC 7577 Resume, Rex Bridge, and v0.4.3 Parity Suite", .serialized)
struct ResumeRexAndV043Tests {
    @Test("OSC 7577 resume status, trust policy, and flag value variants decode cleanly")
    func osc7577ResumeAndPolicyDecoding() throws {
        let statusJSON = """
        {
          "ok": true,
          "sessionId": "sess-alpha",
          "record": {
            "pid": 41234,
            "time": 1765490000,
            "argv": ["claude", "--resume", "11111111-2222-3333-4444-555555555555"],
            "cwd": "/Users/dev/project",
            "receivedAt": 1765490001000,
            "safeDisplayCommand": "claude --resume 11111111-2222-3333-4444-555555555555"
          },
          "trustEvaluation": {
            "trusted": true,
            "filteredArgv": ["claude", "--resume", "11111111-2222-3333-4444-555555555555"],
            "cwd": "/Users/dev/project",
            "reason": "trusted",
            "ruleName": "claude"
          },
          "tokenActive": true,
          "tokenRedacted": "osc7577_a1b2…ef90"
        }
        """

        let decoded = try JSONDecoder().decode(SessionResumeStatusResponse.self, from: Data(statusJSON.utf8))
        #expect(decoded.ok == true)
        #expect(decoded.sessionId == "sess-alpha")
        #expect(decoded.canExecuteResume == true)
        #expect(decoded.tokenActive == true)
        #expect(decoded.tokenRedacted == "osc7577_a1b2…ef90")
        #expect(decoded.record?.pid == 41234)
        #expect(decoded.trustEvaluation?.ruleName == "claude")

        let policyJSON = """
        {
          "ok": true,
          "policy": {
            "version": 1,
            "trustMode": "allow-dir",
            "trustedDirs": ["/Users/dev/project"],
            "allowElevatedOptIn": false,
            "defaultsEnabled": true,
            "rules": {
              "claude": {
                "enabled": true,
                "names": ["claude"],
                "resumeArgs": ["--resume"],
                "idMatcher": "uuid",
                "flags": {
                  "--model": { "action": "keep", "values": 1 },
                  "--dangerously-skip-permissions": { "action": "refuse", "values": "none" }
                }
              }
            }
          }
        }
        """
        let policyRes = try JSONDecoder().decode(ResumeTrustRulesResponse.self, from: Data(policyJSON.utf8))
        #expect(policyRes.policy.trustMode == .allowDir)
        #expect(policyRes.policy.trustedDirs == ["/Users/dev/project"])
        #expect(policyRes.policy.rules["claude"]?.flags?["--model"]?.values == .one)
        #expect(policyRes.policy.rules["claude"]?.flags?["--dangerously-skip-permissions"]?.action == .refuse)
    }

    @Test("PromptCacheStatus live countdown, DevServerEntry URL routing, KeepAwake, and UndoClose decode and compute accurately")
    func v043ModelsAndHelpers() throws {
        let nowMs: Double = 1_765_490_000_000
        let cacheJSON = """
        {
          "state": "warm",
          "ttlMs": 300000,
          "remainingMs": 240000,
          "remainingSec": 240,
          "expiresAt": \(nowMs + 240_000),
          "lastActivityAt": \(nowMs - 60_000),
          "coolingThresholdMs": 120000,
          "estimatedContextTokens": 48200,
          "coldRebuildWarning": "Cache expiring soon",
          "estimatedColdCostUsd": 0.24
        }
        """
        let cache = try JSONDecoder().decode(PromptCacheStatus.self, from: Data(cacheJSON.utf8))
        #expect(cache.liveState(nowMs: nowMs) == .warm)
        #expect(cache.countdownLabel(nowMs: nowMs) == "4:00")
        #expect(cache.liveState(nowMs: nowMs + 150_000) == .cooling)
        #expect(cache.countdownLabel(nowMs: nowMs + 150_000) == "1:30")
        #expect(cache.liveState(nowMs: nowMs + 250_000) == .cold)
        #expect(cache.countdownLabel(nowMs: nowMs + 250_000) == "Cold")
        #expect(cache.formattedColdCost == "~$0.24")

        let server = DevServerEntry(
            port: 5173,
            url: "http://127.0.0.1:5173",
            tailscaleUrl: "https://mac.tailnet.ts.net:5173",
            proxyPath: "/preview/5173/",
            command: "/opt/homebrew/bin/vite --port 5173",
            pid: 9912
        )
        #expect(server.preferredOpenURL(daemonBaseURL: "http://127.0.0.1:4390") == "http://127.0.0.1:5173")
        #expect(server.preferredOpenURL(daemonBaseURL: "https://mac.tailnet.ts.net:4390") == "https://mac.tailnet.ts.net:5173")
        #expect(server.shortCommandLabel == "vite")

        let keepAwakeFlatJSON = """
        {
          "ok": true,
          "enabled": true,
          "supported": true,
          "active": true,
          "pid": 8881,
          "reason": "2 working sessions",
          "workingSessions": 2,
          "activeWaits": 1,
          "since": \(nowMs - 30_000)
        }
        """
        let kaRes = try JSONDecoder().decode(KeepAwakeAPIResponse.self, from: Data(keepAwakeFlatJSON.utf8))
        #expect(kaRes.keepAwake.active == true)
        #expect(kaRes.keepAwake.workingSessions == 2)
        #expect(kaRes.keepAwake.summaryText.contains("2 working"))

        let undo = UndoCloseEntry(
            sessionId: "sess-sub-1",
            projectId: "proj-1",
            harness: .claude,
            branch: "feat/cache",
            closedAt: nowMs,
            expiresAt: nowMs + 45_000,
            graceSec: 60,
            ptyAlive: true
        )
        #expect(undo.remainingSeconds(nowMs: nowMs + 10_000) == 35)
        #expect(undo.isExpired(nowMs: nowMs + 46_000) == true)
    }

    @Test("DaemonClient and VibemuxStore round-trip OSC 7577 Resume, Rex Bridge, Dev Servers, Always-Resume, Keep-Awake, and Undo-Close")
    @MainActor
    func daemonClientAndStoreRoundTrip() async throws {
        let log = RequestLogRecorder()
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [ResumeRexV043MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        let nowMs = Date().timeIntervalSince1970 * 1000
        let sampleSessionJSON = """
        {
          "id": "sess-child-1",
          "projectId": "proj-1",
          "parentId": "sess-root-1",
          "rootId": "sess-root-1",
          "harness": "claude",
          "permissionMode": "supervised",
          "accountId": "acc-1",
          "worktreePath": "/tmp/proj",
          "branch": "feat/v043",
          "status": "working",
          "oscState": "working",
          "oscMessage": "Running tests",
          "pid": 1234,
          "alive": true,
          "archived": false,
          "createdAt": \(nowMs - 60_000),
          "updatedAt": \(nowMs),
          "lineCount": 12,
          "recentOutput": "ok",
          "queuedPrompts": [],
          "alwaysResume": true,
          "alwaysResumeState": {
            "enabled": true,
            "status": "watching",
            "reason": null,
            "nextAttemptAt": null,
            "attempts": 0,
            "maxAttempts": 5,
            "lastTriggerAt": null,
            "lastResumedAt": null
          },
          "devServers": [
            {
              "port": 3000,
              "url": "http://127.0.0.1:3000",
              "tailscaleUrl": "https://host.ts.net:3000",
              "proxyPath": "/preview/3000/",
              "command": "next dev",
              "pid": 4321
            }
          ]
        }
        """

        let sampleSnapshotJSON = """
        {
          "connected": true,
          "version": "0.4.3",
          "posture": "supervised",
          "daemon": { "pid": 100, "port": 4390, "uptimeMs": 5000, "dataDir": "/tmp", "harnesses": [] },
          "projects": [
            {
              "id": "proj-1",
              "name": "vibemux",
              "rootPath": "/tmp/proj",
              "rootSessionId": "sess-root-1",
              "defaultBranch": "main",
              "autoMerge": false,
              "createdAt": \(nowMs - 100_000),
              "activeSessions": 1
            }
          ],
          "sessions": [\(sampleSessionJSON)],
          "accounts": [],
          "quotaPolicy": { "allowCrossProviderFailover": false, "activeAccountId": "", "blockedReason": "", "failoverCount": 0 },
          "worktrees": [],
          "disk": { "budgetMb": 10000, "freeDiskMb": 50000, "minFreeDiskMb": 5000, "totalUsedMb": 100, "reclaimedMb": 0 },
          "nodes": [],
          "tasks": [],
          "mcpAttachments": [],
          "audit": [],
          "undoCloseBuffer": [],
          "keepAwake": {
            "enabled": true,
            "supported": true,
            "active": true,
            "pid": 777,
            "reason": "1 working session",
            "workingSessions": 1,
            "activeWaits": 0,
            "since": \(nowMs - 10_000)
          }
        }
        """

        ResumeRexV043MockURLProtocol.setHandler { request in
            let url = request.url!
            let urlStr = url.absoluteString
            let method = request.httpMethod ?? "GET"
            let bodyObj = (try? JSONSerialization.jsonObject(with: readBodyData(request))) as? [String: Any] ?? [:]
            log.record(method: method, url: urlStr, body: bodyObj)

            func json(_ text: String, status: Int = 200) -> (HTTPURLResponse, Data) {
                let resp = HTTPURLResponse(
                    url: url,
                    statusCode: status,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (resp, Data(text.utf8))
            }

            if url.path == "/api/snapshot" {
                return json(sampleSnapshotJSON)
            }
            if url.path == "/api/sessions/sess-child-1/resume" && method == "GET" {
                return json("""
                {"ok":true,"sessionId":"sess-child-1","record":{"pid":1234,"time":1765490000,"argv":["claude","--resume","abc"],"cwd":"/tmp/proj","receivedAt":1765490001000,"safeDisplayCommand":"claude --resume abc"},"trustEvaluation":{"trusted":true,"filteredArgv":["claude","--resume","abc"],"cwd":"/tmp/proj","reason":"trusted","ruleName":"claude"},"tokenActive":true,"tokenRedacted":"osc7577_1234…abcd"}
                """)
            }
            if url.path == "/api/sessions/sess-child-1/resume/execute" && method == "POST" {
                return json("""
                {"ok":true,"sessionId":"sess-child-1","resumed":true,"command":"claude","args":["--resume","abc"],"cwd":"/tmp/proj","safeDisplayCommand":"claude --resume abc","pid":5678}
                """)
            }
            if url.path == "/api/rex/status" {
                return json("""
                {"ok":true,"available":true,"running":true,"binaryPath":"/usr/local/bin/rex","version":"0.9.1","sessionCount":1,"tailscaleState":"connected"}
                """)
            }
            if url.path == "/api/rex/sessions" {
                return json("""
                {"ok":true,"available":true,"running":true,"binaryPath":"/usr/local/bin/rex","sessions":[{"id":"rex-1","label":"Main Rex","cwd":"/tmp/proj","status":"running","blockCount":1,"blocks":[{"id":"blk:a/1","kind":"terminal","title":"zsh","cwd":"/tmp/proj","status":"running"}]}]}
                """)
            }
            if urlStr.contains("/api/rex/blocks/blk%3Aa%2F1/capture") {
                return json("""
                {"ok":true,"available":true,"running":true,"blockId":"blk:a/1","text":"hello from rex"}
                """)
            }
            if urlStr.contains("/api/rex/blocks/blk%3Aa%2F1/send") {
                return json("""
                {"ok":true,"available":true,"running":true,"blockId":"blk:a/1","submitted":true}
                """)
            }
            if url.path == "/api/sessions/sess-child-1/dev-servers" {
                return json("""
                {"ok":true,"sessionId":"sess-child-1","devServers":[{"port":3000,"url":"http://127.0.0.1:3000","tailscaleUrl":"https://host.ts.net:3000","proxyPath":"/preview/3000/","command":"next dev","pid":4321}]}
                """)
            }
            if url.path == "/api/sessions/sess-child-1/always-resume" && method == "POST" {
                return json("""
                {"ok":true,"session":\(sampleSessionJSON),"alwaysResume":{"enabled":true,"status":"watching","reason":null,"nextAttemptAt":null,"attempts":0,"maxAttempts":5,"lastTriggerAt":null,"lastResumedAt":null}}
                """)
            }
            if url.path == "/api/keep-awake" {
                let enabled = (bodyObj["enabled"] as? Bool) ?? true
                return json("""
                {"ok":true,"keepAwake":{"enabled":\(enabled),"supported":true,"active":\(enabled),"pid":777,"reason":"active","workingSessions":1,"activeWaits":0,"since":\(nowMs)}}
                """)
            }
            if url.path == "/api/sessions/sess-child-1" && method == "DELETE" {
                return json("""
                {"ok":true,"sessionId":"sess-child-1","pendingClose":true,"undoClose":{"sessionId":"sess-child-1","projectId":"proj-1","harness":"claude","branch":"feat/v043","closedAt":\(nowMs),"expiresAt":\(nowMs + 60_000),"graceSec":60,"ptyAlive":true}}
                """)
            }
            if url.path == "/api/sessions/sess-child-1/undo-close" && method == "POST" {
                return json("""
                {"ok":true,"restored":true,"session":\(sampleSessionJSON)}
                """)
            }
            throw URLError(.badURL)
        }

        let suiteName = "dev.vibemux.tests.v043.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client,
            defaults: defaults
        )
        defer { store.stop() }

        let snapOK = await store.refreshSnapshot()
        #expect(snapOK == true)
        #expect(store.keepAwakeStatus?.active == true)
        #expect(store.devServers(for: "sess-child-1").first?.port == 3000)

        let resumeStatus = await store.refreshSessionResumeStatus(sessionId: "sess-child-1")
        #expect(resumeStatus?.canExecuteResume == true)
        let executed = await store.executeSessionResume(sessionId: "sess-child-1")
        #expect(executed?.resumed == true)
        #expect(executed?.pid == 5678)

        await store.refreshRexBridge(silent: true)
        #expect(store.rexStatus?.running == true)
        #expect(store.rexSessions.count == 1)
        let captured = await store.captureRexBlock(blockId: "blk:a/1", lines: 80)
        #expect(captured == "hello from rex")
        let sent = await store.sendToRexBlock(blockId: "blk:a/1", text: "ls", submit: true)
        #expect(sent == true)

        let arOK = await store.setSessionAlwaysResume(sessionId: "sess-child-1", enabled: true)
        #expect(arOK == true)

        let kaOK = await store.setKeepAwakeEnabled(false)
        #expect(kaOK == true)
        #expect(store.keepAwakeStatus?.enabled == false)

        let closeRes = await store.closeSessionWithUndo(sessionId: "sess-child-1", graceSec: 60)
        #expect(closeRes?.pendingClose == true)
        #expect(store.activeUndoCloseEntries.count == 1)

        let restored = await store.undoCloseSession(sessionId: "sess-child-1")
        #expect(restored?.id == "sess-child-1")
        #expect(store.activeUndoCloseEntries.isEmpty)

        // Verify strict path encoding for Rex block ID containing ":" and "/"
        let urls = log.snapshot().map(\.url)
        #expect(urls.contains(where: { $0.contains("/api/rex/blocks/blk%3Aa%2F1/capture") }))
        #expect(urls.contains(where: { $0.contains("/api/rex/blocks/blk%3Aa%2F1/send") }))
    }
}
