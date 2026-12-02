import Foundation
import SwiftUI
import Testing
@testable import VibemuxKit

// MARK: - Mock URLProtocol for Deterministic HTTP Round-Trip Tests

private final class MockURLProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?
    private static let lock = NSLock()

    static func setHandler(_ block: @escaping (URLRequest) throws -> (HTTPURLResponse, Data)) {
        lock.lock()
        handler = block
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.lock()
        let activeHandler = Self.handler
        Self.lock.unlock()

        guard let activeHandler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (response, data) = try activeHandler(request)
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private func readRequestBody(_ request: URLRequest) -> Data? {
    if let body = request.httpBody {
        return body
    }
    guard let stream = request.httpBodyStream else { return nil }
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count > 0 {
            data.append(buffer, count: count)
        } else {
            break
        }
    }
    return data
}

// MARK: - Snapshot Fixture Matching @vibemux/daemon

private let sampleSnapshotJSON = #"""
{
  "connected": true,
  "version": "0.1.0",
  "daemon": {
    "pid": 8412,
    "port": 4390,
    "uptimeMs": 124500,
    "dataDir": "/Users/nubs/.vibemux",
    "harnesses": [
      { "id": "claude", "available": true, "path": "/opt/homebrew/bin/claude", "version": "1.0.32" },
      { "id": "codex", "available": true, "path": "/opt/homebrew/bin/codex", "version": "0.4.1" },
      { "id": "agy", "available": false },
      { "id": "shell", "available": true, "path": "/bin/zsh" }
    ]
  },
  "projects": [
    {
      "id": "vibemux-demo",
      "name": "vibemux-demo",
      "rootPath": "/Users/nubs/code/vibemux-demo",
      "rootSessionId": "sess-root-1",
      "defaultBranch": "develop",
      "autoMerge": false,
      "createdAt": 1764650000000,
      "activeSessions": 2
    }
  ],
  "sessions": [
    {
      "id": "sess-root-1",
      "projectId": "vibemux-demo",
      "parentId": "",
      "rootId": "sess-root-1",
      "harness": "claude",
      "permissionMode": "supervised",
      "accountId": "claude-max-1",
      "worktreePath": "/Users/nubs/code/vibemux-demo",
      "branch": "develop",
      "status": "working",
      "oscState": "working",
      "oscMessage": "Running typecheck",
      "pid": 8501,
      "alive": true,
      "archived": false,
      "createdAt": 1764650000000,
      "updatedAt": 1764650050000,
      "lineCount": 42,
      "recentOutput": "\u001b[32m✓ Ready\u001b[0m\n",
      "queuedPrompts": [
        { "id": "q-1", "text": "Run integration tests after build", "createdAt": 1764650045000 }
      ]
    },
    {
      "id": "sess-child-codex",
      "projectId": "vibemux-demo",
      "parentId": "sess-root-1",
      "rootId": "sess-root-1",
      "harness": "codex",
      "permissionMode": "auto-edits",
      "accountId": "codex-pro-1",
      "worktreePath": "/Users/nubs/code/vibemux-demo/.worktrees/quota-failover",
      "branch": "feat/quota-failover",
      "status": "blocked",
      "oscState": "blocked",
      "oscMessage": "Apply 3 edits to router.ts?",
      "pid": 8520,
      "alive": true,
      "archived": false,
      "createdAt": 1764650010000,
      "updatedAt": 1764650055000,
      "lineCount": 19,
      "recentOutput": "Waiting for confirmation\n",
      "queuedPrompts": []
    }
  ],
  "accounts": [
    {
      "id": "claude-max-1",
      "provider": "anthropic",
      "label": "Claude Max",
      "profileDir": "/Users/nubs/.claude",
      "used5h": 840,
      "cap5h": 1000,
      "usedWeekly": 2100,
      "capWeekly": 5000,
      "cooldownUntil": null,
      "active": true,
      "disabled": false
    }
  ],
  "quotaPolicy": {
    "allowCrossProviderFailover": true,
    "activeAccountId": "claude-max-1",
    "blockedReason": "",
    "failoverCount": 1
  },
  "worktrees": [
    {
      "id": "wt-1",
      "projectId": "vibemux-demo",
      "repoRoot": "/Users/nubs/code/vibemux-demo",
      "path": "/Users/nubs/code/vibemux-demo/.worktrees/quota-failover",
      "branch": "feat/quota-failover",
      "sizeMb": 148.5,
      "dirty": true,
      "unpushedCommits": 2,
      "mergedToDevelop": false,
      "testsPassed": false,
      "backedUp": false,
      "backupRef": "",
      "pruned": false,
      "external": false,
      "source": "managed",
      "status": "WtDirty"
    }
  ],
  "disk": {
    "budgetMb": 20480,
    "freeDiskMb": 415744,
    "minFreeDiskMb": 10240,
    "totalUsedMb": 148.5,
    "reclaimedMb": 512
  },
  "nodes": [
    {
      "id": "gpu-box",
      "name": "RTX 5090 Node",
      "kind": "WindowsGpu",
      "endpoint": "http://100.64.0.9:4390",
      "online": true,
      "capabilities": ["codex", "cuda"],
      "allowedCapabilities": ["codex"],
      "lastSeenAt": 1764650050000
    }
  ],
  "tasks": [
    {
      "id": "task-approval-1",
      "idempotencyKey": "idem-1",
      "sourceHarness": "claude",
      "targetNodeId": "gpu-box",
      "targetHarness": "codex",
      "prompt": "Run CUDA benchmark suite",
      "requiresApproval": true,
      "status": "pending_approval",
      "approved": false,
      "decidedBy": "ActorHuman",
      "response": "",
      "createdAt": 1764650040000,
      "updatedAt": 1764650040000
    }
  ],
  "mcpAttachments": [
    {
      "id": "mcp-nubstack",
      "kind": "nubstack",
      "name": "Nubstack",
      "transport": "stdio",
      "commandOrUrl": "nubstack mcp",
      "status": "attached",
      "toolsCount": 14
    },
    {
      "id": "mcp-bluebox",
      "kind": "bluebox",
      "name": "Bluebox Voice",
      "transport": "http",
      "commandOrUrl": "http://127.0.0.1:4290/mcp",
      "status": "attached",
      "toolsCount": 8
    }
  ],
  "audit": [
    {
      "id": 1,
      "ts": 1764650050000,
      "kind": "session.spawn",
      "summary": "Spawned child session sess-child-codex"
    }
  ]
}
"""#

// MARK: - Test Suite

@Suite("VibemuxKit Core Suite", .serialized)
struct VibemuxKitTests {

    @Test("Decodes complete real @vibemux/daemon snapshot JSON accurately")
    func decodeDaemonSnapshot() throws {
        let data = try #require(sampleSnapshotJSON.data(using: .utf8))
        let snapshot = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: data)

        #expect(snapshot.connected == true)
        #expect(snapshot.version == "0.1.0")
        #expect(snapshot.daemon.pid == 8412)
        #expect(snapshot.daemon.port == 4390)
        #expect(snapshot.daemon.harnesses.count == 4)

        #expect(snapshot.projects.count == 1)
        #expect(snapshot.projects[0].name == "vibemux-demo")
        #expect(snapshot.projects[0].rootSessionId == "sess-root-1")

        #expect(snapshot.sessions.count == 2)
        #expect(snapshot.sessions[0].isRoot == true)
        #expect(snapshot.sessions[0].queuedPrompts.count == 1)
        #expect(snapshot.sessions[1].isRoot == false)
        #expect(snapshot.sessions[1].status == .blocked)
        #expect(snapshot.sessions[1].oscMessage == "Apply 3 edits to router.ts?")

        #expect(snapshot.accounts.count == 1)
        #expect(snapshot.accounts[0].fiveHourPercent == 84)
        #expect(snapshot.accounts[0].weeklyPercent == 42)
        #expect(snapshot.quotaPolicy.allowCrossProviderFailover == true)

        #expect(snapshot.worktrees[0].status == .dirty)
        #expect(snapshot.worktrees[0].sizeMb == 148.5)
        #expect(snapshot.disk.freeDiskFormatted == "406 GB")

        #expect(snapshot.nodes[0].kind == .windowsGpu)
        #expect(snapshot.tasks[0].status == .pendingApproval)
        #expect(snapshot.tasks[0].decidedBy == .human)
        #expect(snapshot.mcpAttachments.count == 2)
        #expect(snapshot.mcpAttachments[0].kind == .nubstack)
        #expect(snapshot.mcpAttachments[1].kind == .bluebox)
        #expect(snapshot.mcpAttachments[1].kind.sfSymbol == "waveform")
        #expect(snapshot.audit.count == 1)
    }

    @Test("Defaults loopback daemon port to 4390 to coexist with Bluebox on 4290")
    func defaultPort4390() {
        #expect(DaemonConnectionConfig.defaultLoopbackURL == "http://127.0.0.1:4390")
        let cfg = DaemonConnectionConfig.loadDefault(environment: [:], defaults: UserDefaults(suiteName: "dev.vibemux.test.empty.\(UUID().uuidString)")!)
        #expect(cfg.baseURL == "http://127.0.0.1:4390")
    }

    @Test("Clean mode filters shell init banners, stty, escape noise, and bare prompts while Raw stays 100% verbatim")
    func cleanModeEnhancedFilteringAndRawVerbatim() {
        let noisyPTY = """
        Last login: Tue Dec  2 00:00:00 on ttys001
        Restored session: Tue Dec  2 00:00:00 PST 2026
        [oh-my-zsh] It's time to update!
        Would you like to update? [Y/n]
        stty -echo
        stty rows 40 cols 120
        nubs@mac vibemux % stty -echo
        $ stty sane
        ^[[?2004h
        [?2004l
        ^C
        ^[[0m
        ]7501;state=working;msg=init
        0;276;0c
        nubs@mac vibemux %
        ➜  vibemux git:(main)
        ➜  vibemux git:(main) ✗
        bash-5.2$
        ~/code/vibemux main ❯
        MacBook-Pro:vibemux nubs$
        %
        $ pnpm test
        \u{1B}[32m✓ All 42 tests passed\u{1B}[0m

        ➜  vibemux git:(main) ✗ git status
        Output summary line 1
        [1, 2, 3]
        ⚠ Warning: 1 dirty worktree
        ✗ Build failed
        Saving session...
        ...copying shared history...
        ...completed.
        nubs@mac vibemux % ^[[?2004l
        """

        // Clean mode removes all noise banners, stty, echoed escapes, and bare prompts
        let blocks = AnsiParser.parseCleanBlocks(noisyPTY, palette: .dark)
        #expect(blocks.count == 4)
        #expect(blocks[0].kind == .command)
        #expect(blocks[0].lines[0].plainText == "$ pnpm test")
        #expect(blocks[1].kind == .statusSuccess)
        #expect(blocks[1].lines[0].plainText == "✓ All 42 tests passed")
        #expect(blocks[2].kind == .command)
        #expect(blocks[2].lines[0].plainText == "➜  vibemux git:(main) ✗ git status")
        #expect(blocks[3].kind == .output)
        #expect(blocks[3].lines.map(\.plainText) == ["Output summary line 1", "[1, 2, 3]", "⚠ Warning: 1 dirty worktree", "✗ Build failed"])

        // Standalone warning/error status lines render with semantic status blocks
        let standaloneBlocks = AnsiParser.parseCleanBlocks("⚠ Low disk\n\n✗ Failed", palette: .dark)
        #expect(standaloneBlocks.count == 2)
        #expect(standaloneBlocks[0].kind == .statusWarning)
        #expect(standaloneBlocks[1].kind == .statusError)

        // Raw mode remains 100% verbatim — zero lines dropped
        let rawLines = AnsiParser.parseLines(noisyPTY, palette: .dark)
        let expectedRawCount = noisyPTY.split(separator: "\n", omittingEmptySubsequences: false).count
        #expect(rawLines.count == expectedRawCount)
        #expect(rawLines.contains(where: { $0.plainText == "[oh-my-zsh] It's time to update!" }))
        #expect(rawLines.contains(where: { $0.plainText == "stty -echo" }))
        #expect(rawLines.contains(where: { $0.plainText == "^[[?2004h" }))
        #expect(rawLines.contains(where: { $0.plainText == "➜  vibemux git:(main) ✗" }))
    }

    @Test("ComposerRoute labels and formats @mention prompts cleanly")
    func composerRouteHelpers() {
        #expect(ComposerRoute.direct.label(defaultHarness: .claude) == "Claude")
        #expect(ComposerRoute.direct.label(defaultHarness: .codex) == "Codex")
        #expect(ComposerRoute.direct.mentionPrefix == nil)
        #expect(ComposerRoute.direct.composePrompt("  run tests  ") == "run tests")
        #expect(ComposerRoute.direct.composePrompt("   \n  ") == nil)

        let codexRoute = ComposerRoute.harness(.codex)
        #expect(codexRoute.label(defaultHarness: .claude) == "Codex")
        #expect(codexRoute.mentionPrefix == "@codex")
        #expect(codexRoute.composePrompt("fix build") == "@codex fix build")
        #expect(codexRoute.composePrompt("@gpu-box run cuda") == "@gpu-box run cuda")

        let nodeRoute = ComposerRoute.node("gpu-box")
        #expect(nodeRoute.label(defaultHarness: .claude) == "@gpu-box")
        #expect(nodeRoute.mentionPrefix == "@gpu-box")
        #expect(nodeRoute.composePrompt("benchmark") == "@gpu-box benchmark")
    }

    @Test("Store session ordering supports ⌘1…⌘9 sidebar slot switching")
    @MainActor
    func sessionShortcutSlotSwitching() throws {
        let data = try #require(sampleSnapshotJSON.data(using: .utf8))
        let snap = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: data)

        let store = VibemuxStore(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"))
        store.snapshot = snap

        let ordered = store.orderedVisibleSessions
        #expect(ordered.map(\.id) == ["sess-root-1", "sess-child-codex"])

        #expect(store.selectSessionByIndex(1) == true)
        #expect(store.selectedSessionId == "sess-root-1")

        #expect(store.selectSessionByIndex(2) == true)
        #expect(store.selectedSessionId == "sess-child-codex")

        #expect(store.selectSessionByIndex(0) == false)
        #expect(store.selectSessionByIndex(9) == false)
        #expect(store.selectedSessionId == "sess-child-codex")
    }

    @Test("createPairing omits baseUrl when empty so daemon auto-detects Tailscale/LAN")
    func createPairingAutoDetectsNetworkWhenOverrideEmpty() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_admin"),
            sessionConfiguration: sessionConfig
        )

        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/pair/create")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["baseUrl"] == nil)

            let payload = #"""
            {
              "url": "http://100.88.12.4:4390",
              "fragmentUrl": "http://100.88.12.4:4390/#pair=abc",
              "code": "PAIR-AUTO-1",
              "expiresAt": 1796209999000,
              "qrSvg": "<svg/>",
              "qrAscii": "##",
              "network": {
                "preferredKind": "tailscale",
                "baseUrl": "http://100.88.12.4:4390",
                "tailscaleIp": "100.88.12.4",
                "lanIp": "192.168.1.42",
                "loopbackUrl": "http://127.0.0.1:4390"
              }
            }
            """#
            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 201,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(payload.utf8))
        }

        let created = try await client.createPairing(baseUrl: "   ")
        #expect(created.network.preferredKind == .tailscale)
        #expect(created.network.baseUrl == "http://100.88.12.4:4390")
    }

    @Test("Clean mode filters shell prompt noise and groups scannable output blocks")
    func cleanModeBlockParsing() {
        let noisyPTY = """
        Last login: Tue Dec  2 00:00:00 on ttys001
        The default interactive shell is now zsh.
        nubs@mac vibemux %
        %
        $ pnpm test
        \u{1B}[32m✓ All 42 tests passed\u{1B}[0m

        Output summary line 1
        Output summary line 2
        nubs@mac vibemux %
        """

        let blocks = AnsiParser.parseCleanBlocks(noisyPTY, palette: .dark)
        #expect(blocks.count == 3)
        #expect(blocks[0].kind == .command)
        #expect(blocks[0].lines[0].plainText == "$ pnpm test")
        #expect(blocks[1].kind == .statusSuccess)
        #expect(blocks[1].lines[0].plainText == "✓ All 42 tests passed")
        #expect(blocks[2].kind == .output)
        #expect(blocks[2].lines.count == 2)
    }

    @Test("Strips Rex OSC 7501 and terminal control sequences while rendering ANSI SGR colors")
    func ansiAndOsc7501Parsing() throws {
        let b64Msg = Data("Apply 3 edits".utf8).base64EncodedString()
        let raw = "\u{1B}]0;vibemux-window\u{07}"
            + "\u{1B}]7501;state=working;msg=Compiling\u{07}"
            + "\u{1B}[?25l\u{1B}[1;32mPASS\u{1B}[0m \u{1B}[94mrouter.ts\u{1B}[0m\n"
            + "\u{1B}]7501;state=blocked;msg_b64=\(b64Msg)\u{1B}\\"
            + "\u{1B}[2;33mWaiting...\u{1B}[0m"

        // 1. Plain strip removes OSC 7501, window title, CSI private mode, and SGR codes
        let plain = AnsiParser.stripANSI(raw)
        #expect(plain == "PASS router.ts\nWaiting...")

        // 2. OSC 7501 extractor reads both BEL-terminated and ST-terminated signals including msg_b64
        let extracted = AnsiParser.parseOsc7501(raw)
        #expect(extracted.strippedText == "PASS router.ts\nWaiting...")
        #expect(extracted.signals.count == 2)
        #expect(extracted.signals[0] == ParsedOsc7501Signal(state: .working, message: "Compiling"))
        #expect(extracted.signals[1] == ParsedOsc7501Signal(state: .blocked, message: "Apply 3 edits"))

        // 3. Attributed lines preserve line numbers, clean text, and distinct SGR runs
        let lines = AnsiParser.parseLines(raw, palette: .dark, fontSize: 12.5)
        #expect(lines.count == 2)
        #expect(lines[0].lineNumber == 1)
        #expect(lines[0].plainText == "PASS router.ts")
        #expect(lines[1].lineNumber == 2)
        #expect(lines[1].plainText == "Waiting...")

        // Verify multiple styled runs exist on line 0 (green bold PASS, default space, bright blue router.ts)
        let runs = Array(lines[0].attributed.runs)
        #expect(runs.count >= 3)
        #expect(String(lines[0].attributed[runs[0].range].characters) == "PASS")
        #expect(runs[0].foregroundColor == AnsiTerminalPalette.dark.standard[2])
        #expect(runs[2].foregroundColor == AnsiTerminalPalette.dark.bright[4])

        // 4. Light palette adapts cleanly
        let lightAttr = AnsiParser.parseAttributed("\u{1B}[31mERR\u{1B}[0m", palette: .light)
        let lightRuns = Array(lightAttr.runs)
        #expect(lightRuns.first?.foregroundColor == AnsiTerminalPalette.light.standard[1])
    }

    @Test("Decodes #pair= base64url fragments and vibemux://pair deep links")
    func pairingFragmentDecoding() throws {
        let json = #"{"url":"http://100.64.18.4:4390/","code":"VBM-9942-ABCD"}"#
        let base64url = Data(json.utf8)
            .base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")

        let fullURL = "http://100.64.18.4:4390/#pair=\(base64url)"
        let decoded = try PairingFragmentPayload.decode(from: fullURL)
        #expect(decoded.url == "http://100.64.18.4:4390")
        #expect(decoded.code == "VBM-9942-ABCD")

        // Also supports fragment-only input
        let fromFragment = try PairingFragmentPayload.decode(from: "#pair=\(base64url)")
        #expect(fromFragment == decoded)

        // Supports vibemux://pair?url=...&code=... and vibemux://pair?payload=<base64url>
        let deepLinkQuery = "vibemux://pair?url=http://100.64.18.4:4390/&code=VBM-9942-ABCD"
        #expect(try PairingFragmentPayload.decode(from: deepLinkQuery) == decoded)

        let deepLinkPayload = "vibemux://pair?payload=\(base64url)"
        #expect(try PairingFragmentPayload.decode(from: deepLinkPayload) == decoded)

        // Rejects non-http(s) URL scheme
        let badSchemeJson = #"{"url":"javascript:alert(1)","code":"1234"}"#
        let badSchemeB64 = Data(badSchemeJson.utf8).base64EncodedString()
        #expect(throws: PairingFragmentError.invalidDaemonURL("javascript:alert(1)")) {
            try PairingFragmentPayload.decode(from: "#pair=\(badSchemeB64)")
        }

        // Rejects missing fragment
        #expect(throws: PairingFragmentError.missingFragment) {
            try PairingFragmentPayload.decode(from: "http://127.0.0.1:4390/no-pair-here")
        }
    }

    @Test("Parses SSE ready, heartbeat comment, change, and chunk frames")
    func sseParserFrames() {
        var parser = SSEParser()
        #expect(parser.feedLine(": ping") == nil)
        #expect(parser.feedLine("") == nil)

        #expect(parser.feedLine("event: ready") == nil)
        #expect(parser.feedLine(#"data: {"ts":1764650000000}"#) == nil)
        let ready = parser.feedLine("")
        #expect(ready == SSEFrame(event: "ready", data: #"{"ts":1764650000000}"#))

        #expect(parser.feedLine("event: chunk") == nil)
        #expect(parser.feedLine(#"data: {"seq":1,"text":"hi","oscState":"working","status":"working","oscMessage":""}"#) == nil)
        let chunk = parser.feedLine("")
        #expect(chunk?.event == "chunk")
        #expect(chunk?.data.contains(#""seq":1"#) == true)
    }

    @Test("DaemonClient HTTP round-trip sends Bearer header and surfaces 409 WORKTREE_SHARED cleanly")
    func daemonClientMockRoundTrip() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        let client = DaemonClient(
            config: DaemonConnectionConfig(
                baseURL: "http://127.0.0.1:4390",
                bearerToken: "vbm_test_paired_token_123456"
            ),
            sessionConfiguration: sessionConfig
        )

        // 1. Snapshot GET with Bearer header and zero query-string token
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/snapshot")
            #expect(request.url?.query == nil)
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_test_paired_token_123456")

            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(sampleSnapshotJSON.utf8))
        }

        let snap = try await client.getSnapshot()
        #expect(snap.projects.first?.name == "vibemux-demo")
        #expect(snap.sessions.count == 2)

        // 2. Send prompt POST round-trip
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/sessions/sess-root-1/send")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["text"] as? String == "@codex run tests")
            #expect(obj["mode"] as? String == "immediate")
            #expect(obj["submit"] as? Bool == true)

            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(#"{"sent":true,"queued":false,"routedToSessionId":"sess-child-codex"}"#.utf8))
        }

        let sendRes = try await client.sendToSession(
            sessionId: "sess-root-1",
            text: "@codex run tests",
            submit: true,
            mode: .immediate
        )
        #expect(sendRes.sent == true)
        #expect(sendRes.routedToSessionId == "sess-child-codex")

        // 3. Rollback 409 WORKTREE_SHARED error propagation
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/sessions/sess-root-1/rollback")
            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 409,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            let payload = #"{"error":"Cannot roll back: live session shares worktree","code":"WORKTREE_SHARED"}"#
            return (resp, Data(payload.utf8))
        }

        do {
            _ = try await client.rollbackSession(sessionId: "sess-root-1", turn: 2)
            Issue.record("Expected rollbackSession to throw 409 WORKTREE_SHARED")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 409)
            #expect(err.errorCode == "WORKTREE_SHARED")
            #expect(err.localizedDescription.contains("WORKTREE_SHARED"))
        }

        // 4. Pairing redeem hits target URL without sending old Bearer token
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.absoluteString == "http://100.64.9.9:4390/api/pair/redeem")
            #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(#"{"token":"vbm_new_mobile_token","expiresAt":null,"label":"vibemux-ios"}"#.utf8))
        }

        let redeemed = try await client.redeemPairing(
            targetBaseURL: "http://100.64.9.9:4390",
            code: "PAIR-123",
            label: "vibemux-ios"
        )
        #expect(redeemed.token == "vbm_new_mobile_token")
        #expect(redeemed.label == "vibemux-ios")
    }

    // MARK: - Voice Mode Tests

    @Test("Encodes byte-exact 16 kHz mono PCM16 RIFF/WAVE headers and resamples Float32 audio")
    func pcm16WavEncodingByteExact() throws {
        let samples: [Int16] = [0, 16_384, -16_384, Int16.max, Int16.min]
        let wav = encodePcm16Wav(samples: samples, sampleRate: 16_000)

        let expectedDataSize = samples.count * 2
        #expect(wav.count == 44 + expectedDataSize)

        func readASCII(_ offset: Int, _ length: Int) -> String {
            String(decoding: wav[offset ..< (offset + length)], as: UTF8.self)
        }
        func readUInt16LE(_ offset: Int) -> UInt16 {
            UInt16(wav[offset]) | (UInt16(wav[offset + 1]) << 8)
        }
        func readUInt32LE(_ offset: Int) -> UInt32 {
            UInt32(wav[offset])
                | (UInt32(wav[offset + 1]) << 8)
                | (UInt32(wav[offset + 2]) << 16)
                | (UInt32(wav[offset + 3]) << 24)
        }
        func readInt16LE(_ offset: Int) -> Int16 {
            Int16(bitPattern: readUInt16LE(offset))
        }

        #expect(readASCII(0, 4) == "RIFF")
        #expect(readUInt32LE(4) == UInt32(36 + expectedDataSize))
        #expect(readASCII(8, 4) == "WAVE")
        #expect(readASCII(12, 4) == "fmt ")
        #expect(readUInt32LE(16) == 16) // PCM fmt chunk size
        #expect(readUInt16LE(20) == 1)  // PCM format
        #expect(readUInt16LE(22) == 1)  // Mono
        #expect(readUInt32LE(24) == 16_000) // Sample rate
        #expect(readUInt32LE(28) == 32_000) // Byte rate (16000 * 1 * 2)
        #expect(readUInt16LE(32) == 2)  // Block align
        #expect(readUInt16LE(34) == 16) // Bits per sample
        #expect(readASCII(36, 4) == "data")
        #expect(readUInt32LE(40) == UInt32(expectedDataSize))

        for (idx, expected) in samples.enumerated() {
            #expect(readInt16LE(44 + idx * 2) == expected)
        }

        // Verify 48 kHz -> 16 kHz Float32 downsampling (3:1 ratio)
        let float48k = [Float](repeating: 0.5, count: 480)
        let resampledWav = VoiceAudioCodec.encodePcm16Wav(floatSamples: float48k, inputSampleRate: 48_000)
        #expect(resampledWav.count == 44 + 160 * 2)
        #expect(String(decoding: resampledWav[0 ..< 4], as: UTF8.self) == "RIFF")
        #expect(String(decoding: resampledWav[36 ..< 40], as: UTF8.self) == "data")
    }

    @Test("VoiceReplyFormatter strips ANSI, fenced code, diffs, and caps natural speech at 360 chars")
    func voiceReplyFormatterStrippingAndCap() {
        let before = "nubs@mac vibemux % \n$ pnpm test\n"
        let delta = """
        \u{1B}]7501;state=working;msg=Running tests\u{07}
        \u{1B}[32m✓ All 42 tests passed\u{1B}[0m in [VibemuxKit](https://vibemux.dev/kit).
        ```swift
        func shouldNotBeSpoken() -> Int {
            return 12345
        }
        ```
        diff --git a/Sources/App.swift b/Sources/App.swift
        @@ -1,2 +1,2 @@
        +    let secretCode = 42
        **Summary:** Updated `DaemonClient` and verified zero warnings.
        nubs@mac vibemux %
        """

        let spoken = VoiceReplyFormatter.extractSpokenReply(before: before, after: before + delta, oscMessage: "Done")
        #expect(!spoken.contains("\u{1B}"))
        #expect(!spoken.contains("shouldNotBeSpoken"))
        #expect(!spoken.contains("diff --git"))
        #expect(!spoken.contains("secretCode"))
        #expect(!spoken.contains("https://"))
        #expect(!spoken.contains("**"))
        #expect(!spoken.contains("`"))
        #expect(spoken.contains("All 42 tests passed in VibemuxKit"))
        #expect(spoken.contains("Summary: Updated DaemonClient and verified zero warnings."))
        #expect(spoken.count <= 360)

        // Falls back to OSC 7501 message when delta has no substantive prose
        let oscFallback = VoiceReplyFormatter.extractSpokenReply(
            before: before,
            after: before + "\u{1B}]7501;state=blocked;msg=Apply edits to router.ts?\u{07}\n",
            oscMessage: "Apply edits to router.ts?"
        )
        #expect(oscFallback == "Apply edits to router.ts?")

        // Strictly enforces <= 360 char cap on long outputs
        let longProse = (1 ... 12).map { idx in
            "Sentence number \(idx) confirms the build pipeline completed cleanly with zero compiler errors."
        }.joined(separator: " ")
        let capped = VoiceReplyFormatter.extractSpokenReply(before: "", after: longProse, oscMessage: "")
        #expect(!capped.isEmpty)
        #expect(capped.count <= 360)
        #expect(capped.hasSuffix(".") || capped.hasSuffix("…"))
    }

    @Test("Decodes VoiceHealthResponse and VoiceTranscribeResponse JSON payloads accurately")
    func decodeVoiceHealthAndTranscribeResponses() throws {
        let healthJSON = #"""
        {
          "available": true,
          "blueboxUrl": "http://127.0.0.1:4290",
          "defaultTtsModel": "paradee-8m",
          "defaultSttModel": "phonon-2",
          "defaultVoiceId": "af_heart",
          "ttsModels": ["paradee-8m", "kokoro-82m"],
          "sttModels": ["phonon-2", "parakeet-v3"],
          "voices": [
            { "id": "af_heart", "name": "Heart", "description": "Warm natural female", "language": "en", "engine": "kokoro", "cloned": false },
            { "id": "am_michael", "name": "Michael", "description": "Studio male", "language": "en", "engine": "kokoro", "cloned": false }
          ],
          "error": null
        }
        """#
        let health = try JSONDecoder().decode(VoiceHealthResponse.self, from: Data(healthJSON.utf8))
        #expect(health.available == true)
        #expect(health.blueboxUrl == "http://127.0.0.1:4290")
        #expect(health.defaultTtsModel == "paradee-8m")
        #expect(health.defaultSttModel == "phonon-2")
        #expect(health.defaultVoiceId == "af_heart")
        #expect(health.ttsModels == ["paradee-8m", "kokoro-82m"])
        #expect(health.sttModels == ["phonon-2", "parakeet-v3"])
        #expect(health.voices.count == 2)
        #expect(health.voices[0].name == "Heart")
        #expect(health.voices[1].id == "am_michael")
        #expect(health.error == nil)

        let transcribeJSON = #"""
        {
          "ok": true,
          "text": "Run the Swift unit tests and report any warnings",
          "duration": 2.45,
          "language": "en",
          "engine": "phonon-2",
          "latencyMs": 118.4,
          "isFinal": true
        }
        """#
        let transcribed = try JSONDecoder().decode(VoiceTranscribeResponse.self, from: Data(transcribeJSON.utf8))
        #expect(transcribed.ok == true)
        #expect(transcribed.text == "Run the Swift unit tests and report any warnings")
        #expect(transcribed.duration == 2.45)
        #expect(transcribed.language == "en")
        #expect(transcribed.engine == "phonon-2")
        #expect(transcribed.latencyMs == 118.4)
        #expect(transcribed.isFinal == true)
    }

    @Test("DaemonClient /api/voice/health, /api/voice/speak, and /api/voice/transcribe mock round-trip")
    func daemonClientVoiceRoundTrip() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        let client = DaemonClient(
            config: DaemonConnectionConfig(
                baseURL: "http://127.0.0.1:4390",
                bearerToken: "vbm_voice_test_token"
            ),
            sessionConfiguration: sessionConfig
        )

        // 1. GET /api/voice/health
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/voice/health")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_voice_test_token")
            #expect(request.timeoutInterval == 30)

            let payload = #"""
            {
              "available": true,
              "blueboxUrl": "http://127.0.0.1:4290",
              "defaultTtsModel": "paradee-8m",
              "defaultSttModel": "phonon-2",
              "defaultVoiceId": "af_heart",
              "ttsModels": ["paradee-8m", "kokoro-82m"],
              "sttModels": ["phonon-2"],
              "voices": [{ "id": "af_heart", "name": "Heart", "language": "en" }]
            }
            """#
            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(payload.utf8))
        }

        let health = try await client.fetchVoiceHealth()
        #expect(health.available == true)
        #expect(health.defaultVoiceId == "af_heart")
        #expect(health.voices.count == 1)

        // 2. POST /api/voice/speak -> raw WAV + headers
        let syntheticWav = encodePcm16Wav(samples: [0, 1000, -1000, 500], sampleRate: 16_000)
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/voice/speak")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_voice_test_token")
            #expect(request.value(forHTTPHeaderField: "Accept") == "audio/wav")
            #expect(request.timeoutInterval == 30)

            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["text"] as? String == "Vibemux voice mode is live.")
            #expect(obj["voiceId"] as? String == "af_heart")
            #expect(obj["modelId"] as? String == "kokoro-82m")
            #expect(obj["speed"] as? Double == 1.05)

            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": "audio/wav",
                    "X-Vibemux-Voice-Engine": "kokoro-82m",
                    "X-Vibemux-Voice-Id": "af_heart",
                    "X-Vibemux-Voice-Latency-Ms": "164.5",
                ]
            )!
            return (resp, syntheticWav)
        }

        let speakRes = try await client.speakVoice(
            text: "Vibemux voice mode is live.",
            voiceId: "af_heart",
            modelId: "kokoro-82m",
            speed: 1.05
        )
        #expect(speakRes.audioData == syntheticWav)
        #expect(speakRes.engine == "kokoro-82m")
        #expect(speakRes.voiceId == "af_heart")
        #expect(speakRes.latencyMs == 164.5)
        #expect(speakRes.contentType == "audio/wav")

        // 3. POST /api/voice/transcribe -> raw audio/wav upload -> JSON response
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/voice/transcribe")
            #expect(request.url?.query == "model=phonon-2")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_voice_test_token")
            #expect(request.value(forHTTPHeaderField: "Content-Type") == "audio/wav")
            #expect(request.timeoutInterval == 30)

            let uploaded = try #require(readRequestBody(request))
            #expect(uploaded == syntheticWav)

            let payload = #"{"ok":true,"text":"Deploy to staging","duration":1.3,"language":"en","engine":"phonon-2","latencyMs":92.0,"isFinal":true}"#
            let resp = HTTPURLResponse(
                url: request.url!,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            return (resp, Data(payload.utf8))
        }

        let sttRes = try await client.transcribeVoice(wavData: syntheticWav, model: "phonon-2")
        #expect(sttRes.ok == true)
        #expect(sttRes.text == "Deploy to staging")
        #expect(sttRes.engine == "phonon-2")
        #expect(sttRes.latencyMs == 92.0)
        #expect(sttRes.isFinal == true)
    }
}
