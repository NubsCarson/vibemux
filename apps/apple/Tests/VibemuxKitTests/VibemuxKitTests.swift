import CoreVideo
import Foundation
import SwiftUI
import Testing
import WebKit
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

    static func setSendableHandler(_ block: @escaping @Sendable (URLRequest) throws -> (HTTPURLResponse, Data)) {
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

private final class WaveGControlRequestRecorder: @unchecked Sendable {
    private let lock = NSLock()
    var requests: [(method: String, path: String, body: [String: Any])] = []
    var nextKeyErrorCode: String?
    var takeoverCount: Int = 0

    func record(method: String, path: String, body: [String: Any]) {
        lock.lock()
        requests.append((method, path, body))
        lock.unlock()
    }

    func nextTakeoverEpoch() -> Int {
        lock.lock()
        defer { lock.unlock() }
        takeoverCount += 1
        return takeoverCount == 1 ? 1 : (takeoverCount == 2 ? 3 : 4)
    }

    func snapshot() -> [(method: String, path: String, body: [String: Any])] {
        lock.lock()
        defer { lock.unlock() }
        return requests
    }

    func reset() {
        lock.lock()
        requests.removeAll()
        lock.unlock()
    }

    func consumeNextKeyErrorCode() -> String? {
        lock.lock()
        defer { lock.unlock() }
        let code = nextKeyErrorCode
        nextKeyErrorCode = nil
        return code
    }

    func setNextKeyErrorCode(_ code: String?) {
        lock.lock()
        nextKeyErrorCode = code
        lock.unlock()
    }
}

private final class WaveGAutomationRequestRecorder: @unchecked Sendable {
    private let lock = NSLock()
    var urls: [String] = []
    var bodies: [[String: Any]] = []
    var failFirstFire = true

    func record(url: String, body: [String: Any]) {
        lock.lock()
        urls.append(url)
        bodies.append(body)
        lock.unlock()
    }

    func snapshotUrls() -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return urls
    }

    func snapshotBodies() -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        return bodies
    }

    func consumeFailFirstFire() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if failFirstFire {
            failFirstFire = false
            return true
        }
        return false
    }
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
    "dataDir": "/Users/dev/.vibemux",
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
      "rootPath": "/Users/dev/code/vibemux-demo",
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
      "worktreePath": "/Users/dev/code/vibemux-demo",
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
      "worktreePath": "/Users/dev/code/vibemux-demo/.worktrees/quota-failover",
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
      "profileDir": "/Users/dev/.claude",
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
      "repoRoot": "/Users/dev/code/vibemux-demo",
      "path": "/Users/dev/code/vibemux-demo/.worktrees/quota-failover",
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
        let cfg = DaemonConnectionConfig.loadDefault(
            environment: [:],
            defaults: UserDefaults(suiteName: "dev.vibemux.test.empty.\(UUID().uuidString)")!,
            readKeychain: false
        )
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

    // MARK: - Discovered Chats, SSH Hosts & Multi-Device Route Tests

    @Test("Decodes DiscoveredChatSummary, DiscoveredChatDetail, and SshHostRecord JSON matching daemon contract")
    func decodeDiscoveredChatsAndSshHosts() throws {
        let listJSON = #"""
        {
          "ok": true,
          "chats": [
            {
              "id": "conv-ag-1",
              "source": "antigravity",
              "title": "Refactor Liquid Glass voice UX",
              "preview": "Split dictate mic from conversational live voice.",
              "cwd": "/Users/dev/.gemini/antigravity/scratch/vibemux",
              "projectName": "vibemux",
              "updatedAt": 1764684000000,
              "messageCount": 24,
              "resumable": false,
              "runState": "IDLE",
              "nodeId": "local",
              "deviceName": "MacBook-Pro.local"
            },
            {
              "id": "sess-claude-9",
              "source": "claude",
              "title": "Fix Bluebox Kokoro streaming latency",
              "preview": "Benchmarked Paradee-8M at 48ms TTFB.",
              "cwd": "/Users/dev/.gemini/antigravity/scratch/bluebox",
              "projectName": "bluebox",
              "updatedAt": 1764683500000,
              "messageCount": 14,
              "resumable": true,
              "nodeId": "local",
              "deviceName": "MacBook-Pro.local"
            },
            {
              "id": "sess-codex-3",
              "source": "codex",
              "title": "Add Bonjour LAN advertiser",
              "preview": "Wired dns-sd _vibemux._tcp on non-loopback bind.",
              "updatedAt": 1764683000000,
              "messageCount": 8,
              "resumable": true,
              "nodeId": "mac-studio",
              "deviceName": "Mac-Studio.local"
            }
          ],
          "counts": { "antigravity": 1, "claude": 1, "codex": 1, "total": 3 },
          "scannedAt": 1764684010000
        }
        """#

        let list = try JSONDecoder().decode(DiscoveredChatsListResponse.self, from: Data(listJSON.utf8))
        #expect(list.ok == true)
        #expect(list.chats.count == 3)
        #expect(list.counts.total == 3)
        #expect(list.chats[0].source == .antigravity)
        #expect(list.chats[0].resumable == false)
        #expect(list.chats[0].deviceName == "MacBook-Pro.local")
        #expect(list.chats[1].source == .claude)
        #expect(list.chats[1].resumable == true)
        #expect(list.chats[1].subtitleLabel == "bluebox")
        #expect(list.chats[2].source == .codex)
        #expect(list.chats[2].nodeId == "mac-studio")

        let detailJSON = #"""
        {
          "ok": true,
          "chat": {
            "summary": {
              "id": "sess-claude-9",
              "source": "claude",
              "title": "Fix Bluebox Kokoro streaming latency",
              "preview": "Benchmarked Paradee-8M at 48ms TTFB.",
              "cwd": "/Users/dev/.gemini/antigravity/scratch/bluebox",
              "projectName": "bluebox",
              "updatedAt": 1764683500000,
              "messageCount": 2,
              "resumable": true
            },
            "messages": [
              { "role": "user", "text": "Benchmark Paradee-8M latency", "timestamp": 1764683400000 },
              { "role": "assistant", "text": "Paradee-8M synthesized in 48ms.", "timestamp": 1764683500000 }
            ],
            "truncated": false
          }
        }
        """#

        let detailResp = try JSONDecoder().decode(DiscoveredChatDetailResponse.self, from: Data(detailJSON.utf8))
        #expect(detailResp.ok == true)
        #expect(detailResp.chat.messages.count == 2)
        #expect(detailResp.chat.messages[0].isUser == true)
        #expect(detailResp.chat.messages[1].isUser == false)
        #expect(detailResp.chat.truncated == false)

        let sshHostsJSON = #"""
        {
          "ok": true,
          "hosts": [
            { "alias": "elizavps", "hostname": "198.51.100.12", "user": "root", "port": 22, "endpoint": "ssh://elizavps" },
            { "alias": "eliza-box", "hostname": "10.0.0.44", "user": "nubs", "port": 2222, "endpoint": "ssh://eliza-box" },
            { "alias": "debian", "endpoint": "ssh://debian" }
          ]
        }
        """#

        let sshResp = try JSONDecoder().decode(SshHostsResponse.self, from: Data(sshHostsJSON.utf8))
        #expect(sshResp.ok == true)
        #expect(sshResp.hosts.count == 3)
        #expect(sshResp.hosts[0].alias == "elizavps")
        #expect(sshResp.hosts[0].connectionSummary == "root@198.51.100.12")
        #expect(sshResp.hosts[1].connectionSummary == "nubs@10.0.0.44:2222")
        #expect(sshResp.hosts[2].connectionSummary == "ssh://debian")
    }

    @Test("ComposerRoute supports multi-MacBook @<nodeId>:<harness> disambiguation cleanly")
    func composerRouteMultiDeviceHarness() {
        let route = ComposerRoute.nodeHarness(nodeId: "macbook-pro", harness: .claude)
        #expect(route.label(defaultHarness: .codex) == "macbook-pro · Claude")
        #expect(route.mentionPrefix == "@macbook-pro:claude")
        #expect(route.composePrompt("run xcodebuild") == "@macbook-pro:claude run xcodebuild")
        #expect(route.composePrompt("@mac-studio:codex test") == "@mac-studio:codex test")

        let macNode = NodeRecord(
            id: "macbook-pro",
            name: "MacBook Pro M4",
            kind: .mac,
            endpoint: "http://100.64.0.10:4390",
            online: true,
            capabilities: ["claude", "codex", "shell"],
            allowedCapabilities: ["claude", "codex"],
            lastSeenAt: 1764684000000
        )
        #expect(ComposerRoute.selectableHarnesses(for: macNode) == [.claude, .codex])

        let sshNode = NodeRecord(
            id: "elizavps",
            name: "Eliza VPS",
            kind: .linuxVps,
            endpoint: "ssh://elizavps",
            online: true,
            capabilities: ["claude"],
            lastSeenAt: 1764684000000
        )
        #expect(ComposerRoute.selectableHarnesses(for: sshNode) == [.claude, .shell])
    }

    // MARK: - Dictate vs Live Voice Separation & Quiescence Reply Detection

    @Test("Dictate inserts text into composer ONLY and NEVER opens Live Voice or speaks back")
    @MainActor
    func dictateNeverOpensOverlayOrSpeaksBack() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        var speakCallCount = 0
        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/voice/speak" {
                speakCallCount += 1
            }
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
            return (resp, Data())
        }

        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )
        let store = VibemuxStore(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"), client: client)
        store.snapshot = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(sampleSnapshotJSON.utf8))
        store.selectedSessionId = "sess-root-1"

        store.voice.inputMode = .dictate
        store.voice.isOpen = false
        store.voice.state = .transcribing

        await store.voice.processTranscribedText("Check the iPhone pairing flow", mode: .dictate)

        #expect(store.voice.pendingDraftTranscript == "Check the iPhone pairing flow")
        #expect(store.voice.isOpen == false)
        #expect(store.voice.inputMode == .idle)
        #expect(store.voice.state == .idle)
        #expect(store.voice.lastSpokenReply.isEmpty)

        // Even when session output updates arrive, Dictate NEVER speaks back
        store.voice.handleSessionUpdate(
            sessionId: "sess-root-1",
            text: "Agent finished checking the pairing flow.",
            status: .done,
            oscState: .done,
            oscMessage: "Finished"
        )
        try? await Task.sleep(nanoseconds: 60_000_000)
        #expect(store.voice.lastSpokenReply.isEmpty)
        #expect(speakCallCount == 0)
    }

    @Test("Live Voice reliably triggers Bluebox spoken reply on output quiescence even without OSC 7501 done")
    @MainActor
    func liveVoiceQuiescenceReplyFallbackWithoutOsc7501() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        final class SpeakRecorder: @unchecked Sendable {
            private let lock = NSLock()
            var spokenTexts: [String] = []
            func record(_ text: String) {
                lock.lock()
                spokenTexts.append(text)
                lock.unlock()
            }
            func snapshot() -> [String] {
                lock.lock()
                defer { lock.unlock() }
                return spokenTexts
            }
        }
        let recorder = SpeakRecorder()
        let syntheticWav = encodePcm16Wav(samples: Array(repeating: 0, count: 160), sampleRate: 16_000)

        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/voice/speak" {
                if let body = readRequestBody(request),
                   let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
                   let text = obj["text"] as? String
                {
                    recorder.record(text)
                }
                let resp = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: [
                        "Content-Type": "audio/wav",
                        "X-Vibemux-Voice-Engine": "paradee-8m",
                        "X-Vibemux-Voice-Id": "nubs_clone",
                        "X-Vibemux-Voice-Latency-Ms": "52",
                    ]
                )!
                return (resp, syntheticWav)
            }
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
            return (resp, Data())
        }

        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )
        let store = VibemuxStore(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"), client: client)
        store.snapshot = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(sampleSnapshotJSON.utf8))
        store.selectedSessionId = "sess-root-1"
        store.voice.replyQuiescenceNanoseconds = 40_000_000 // 40ms for fast deterministic test
        store.voice.handsFreeLoop = false
        store.voice.isOpen = true
        store.voice.inputMode = .liveConversation

        let baseline = "nubs@mac vibemux % \n"
        store.sessionBuffers["sess-root-1"] = baseline
        store.voice.beginWaitingForAgentReply(
            sessionId: "sess-root-1",
            baseline: baseline,
            prompt: "Summarize the test status"
        )

        // Simulate a plain Claude/Codex/Shell session that NEVER sends OSC 7501 done (stays .working)
        let afterReply = baseline + "Summarize the test status\nAll 20 Swift tests passed with zero warnings.\n"
        store.sessionBuffers["sess-root-1"] = afterReply
        store.voice.handleSessionUpdate(
            sessionId: "sess-root-1",
            text: afterReply,
            status: .working,
            oscState: .working,
            oscMessage: ""
        )

        // Wait for quiescence timer + Bluebox /api/voice/speak synthesis round-trip
        try? await Task.sleep(nanoseconds: 250_000_000)

        #expect(store.voice.lastSpokenReply == "All 20 Swift tests passed with zero warnings.")
        #expect(recorder.snapshot() == ["All 20 Swift tests passed with zero warnings."])
        store.voice.close()
    }

    // MARK: - QR Transient LAN Retry, Deduplication & Bonjour Formatting

    @Test("redeemPairingLink retries transient LAN errors (Local Network prompt) and dedupes concurrent scans")
    @MainActor
    func qrPairingTransientRetryAndDedupe() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        final class AttemptCounter: @unchecked Sendable {
            private let lock = NSLock()
            var redeemCalls = 0
            func nextRedeemCall() -> Int {
                lock.lock()
                defer { lock.unlock() }
                redeemCalls += 1
                return redeemCalls
            }
            func count() -> Int {
                lock.lock()
                defer { lock.unlock() }
                return redeemCalls
            }
        }

        let counter = AttemptCounter()

        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/pair/redeem" {
                let n = counter.nextRedeemCall()
                if n == 1 {
                    throw URLError(.cannotConnectToHost)
                }
                if n == 2 {
                    throw NSError(domain: NSPOSIXErrorDomain, code: Int(EHOSTUNREACH), userInfo: nil)
                }
                let resp = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (resp, Data(#"{"token":"vbm_paired_retry_ok","expiresAt":null,"label":"vibemux-ios"}"#.utf8))
            }
            if request.url?.path == "/api/snapshot" {
                let resp = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (resp, Data(sampleSnapshotJSON.utf8))
            }
            let resp = HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!
            return (resp, Data(#"{"error":"Not found"}"#.utf8))
        }

        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"),
            sessionConfiguration: sessionConfig
        )
        let store = VibemuxStore(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"), client: client)
        let link = "vibemux://pair?url=http://192.168.1.42:4390&code=VBM-RETRY-1"

        // Launch two concurrent redemptions for the exact same single-use code (simulating QR + onOpenURL race)
        async let first = store.redeemPairingLink(link, deviceLabel: "vibemux-ios", retryDelaysNanoseconds: [15_000_000, 15_000_000, 15_000_000])
        async let second = store.redeemPairingLink(link, deviceLabel: "vibemux-ios", retryDelaysNanoseconds: [15_000_000, 15_000_000, 15_000_000])
        let (r1, r2) = await (first, second)

        #expect(counter.count() == 3) // 2 transient failures + 1 success — NEVER duplicated to 6!
        if case .success(let val1) = r1 {
            #expect(val1.token == "vbm_paired_retry_ok")
        } else {
            Issue.record("Expected first redemption to succeed after transient retries")
        }
        if case .success(let val2) = r2 {
            #expect(val2.token == "vbm_paired_retry_ok")
        } else {
            Issue.record("Expected deduped second redemption to share success result")
        }

        // Non-transient HTTP 410 expired code must NOT be retried
        let expiredCounter = AttemptCounter()
        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/pair/redeem" {
                _ = expiredCounter.nextRedeemCall()
                let resp = HTTPURLResponse(
                    url: request.url!,
                    statusCode: 410,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "application/json"]
                )!
                return (resp, Data(#"{"error":"Pairing code expired","code":"PAIR_EXPIRED"}"#.utf8))
            }
            let resp = HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!
            return (resp, Data())
        }

        let expiredResult = await store.redeemPairingLink(
            "vibemux://pair?url=http://192.168.1.42:4390&code=VBM-EXPIRED",
            deviceLabel: "vibemux-ios",
            retryDelaysNanoseconds: [10_000_000, 10_000_000]
        )
        #expect(expiredCounter.count() == 1)
        if case .failure(let err) = expiredResult {
            #expect((err as? DaemonClientError)?.httpStatus == 410)
        } else {
            Issue.record("Expected HTTP 410 pairing redemption to fail without retrying")
        }

        // Verify Bonjour display name and baseURL formatting
        let mac = DiscoveredBonjourMac(id: "mbp", name: "Nubs MacBook Pro Vibemux", host: "192.168.1.42", port: 4390, baseURL: "http://192.168.1.42:4390")
        #expect(mac.displayName == "Nubs MacBook Pro")
        #expect(DiscoveredBonjourMac.formatBaseURL(host: "192.168.1.42%en0", port: 4390) == "http://192.168.1.42:4390")
        #expect(DiscoveredBonjourMac.formatBaseURL(host: "fe80::1%en0", port: 4390) == "http://[fe80::1]:4390")

        store.stop()
        try? await Task.sleep(nanoseconds: 30_000_000)
    }

    // MARK: - Wave B: Safety Posture, Config/init.lua, Terminal/Raw/Resize, Clean Cards, Diff Comments, Attachments & Splits

    @Test("Decodes SafetyPosture, TerminalRenderMode (clean|raw|terminal), and /api/posture + /api/config round-trip")
    func postureAndConfigRoundTrip() async throws {
        // Case-insensitive decoding for SafetyPosture and TerminalRenderMode
        #expect(try JSONDecoder().decode(SafetyPosture.self, from: Data(#""paranoid""#.utf8)) == .paranoid)
        #expect(try JSONDecoder().decode(SafetyPosture.self, from: Data(#""SUPERVISED""#.utf8)) == .supervised)
        #expect(try JSONDecoder().decode(SafetyPosture.self, from: Data(#""autonomous""#.utf8)) == .autonomous)
        #expect(try JSONDecoder().decode(SafetyPosture.self, from: Data(#""unknown""#.utf8)) == .supervised)

        #expect(TerminalRenderMode.allCases == [.clean, .raw, .terminal])
        #expect(try JSONDecoder().decode(TerminalRenderMode.self, from: Data(#""clean""#.utf8)) == .clean)
        #expect(try JSONDecoder().decode(TerminalRenderMode.self, from: Data(#""raw""#.utf8)) == .raw)
        #expect(try JSONDecoder().decode(TerminalRenderMode.self, from: Data(#""terminal""#.utf8)) == .terminal)
        #expect(try JSONDecoder().decode(TerminalRenderMode.self, from: Data(#""Terminal""#.utf8)) == .terminal)

        // Snapshot defaults posture to .supervised when omitted, and decodes explicit posture when present
        let snapDefault = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(sampleSnapshotJSON.utf8))
        #expect(snapDefault.posture == .supervised)
        let paranoidSnapJSON = sampleSnapshotJSON.replacingOccurrences(
            of: #""version": "0.1.0","#,
            with: #""version": "0.1.0", "posture": "paranoid","#
        )
        let snapParanoid = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(paranoidSnapJSON.utf8))
        #expect(snapParanoid.posture == .paranoid)

        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_wave_b"),
            sessionConfiguration: sessionConfig
        )

        // PUT /api/posture
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "PUT")
            #expect(request.url?.path == "/api/posture")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["posture"] as? String == "autonomous")
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(#"{"ok":true,"posture":"autonomous"}"#.utf8))
        }
        let nextPosture = try await client.setPosture(.autonomous)
        #expect(nextPosture == .autonomous)

        // GET /api/config + PUT /api/config
        let configPayload = #"""
        {
          "ok": true,
          "config": {
            "voice": { "defaultVoiceId": "nubs_clone", "defaultTtsModel": "paradee-8m", "handsFreeDefault": true },
            "notifications": { "webhookUrl": "https://ntfy.sh/vibemux-dev", "webhookBearer": "***", "onBlocked": true, "onApproval": true, "onDone": false },
            "terminal": { "defaultMode": "terminal", "fontSize": 14 },
            "keybindings": { "splitVertical": "cmd+\\" },
            "hooks": [{ "event": "osc.blocked", "messageTemplate": "Needs input" }]
          },
          "configJsonPath": "/Users/dev/.vibemux/config.json",
          "initLuaPath": "/Users/dev/.vibemux/init.lua",
          "initLuaPresent": true,
          "initLuaRaw": "vibemux.setup { terminal = { defaultMode = \"terminal\" } }"
        }
        """#
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/config")
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(configPayload.utf8))
        }
        let fetchedCfg = try await client.fetchConfig()
        #expect(fetchedCfg.ok == true)
        #expect(fetchedCfg.config.notifications.webhookUrl == "https://ntfy.sh/vibemux-dev")
        #expect(fetchedCfg.config.notifications.webhookBearer == "***")
        #expect(fetchedCfg.config.terminal.defaultMode == "terminal")
        #expect(fetchedCfg.config.terminal.fontSize == 14)
        #expect(fetchedCfg.initLuaPresent == true)
        #expect(fetchedCfg.initLuaRaw?.contains("vibemux.setup") == true)
    }

    @Test("Clean mode parses structured collapsible tool-call, file-edit, test-summary, and command-output cards")
    func cleanModeStructuredCards() {
        let richStream = """
        ● Read(Sources/VibemuxKit/Models.swift)
          ⎿ Read 120 lines from Models.swift
        ● Edit(Sources/VibemuxKit/Theme.swift)
          ⎿ Updated postureColor palette helper

        $ swift test
        Test Suite 'VibemuxKitTests' passed at 2026-12-02
        ✓ All 26 tests passed with 0 failures

        $ git status -s
         M Sources/VibemuxKit/Models.swift
         M Sources/VibemuxKit/Theme.swift

        diff --git a/Sources/App.swift b/Sources/App.swift
        @@ -10,2 +10,3 @@
        -let mode = "raw"
        +let mode = "terminal"
        +let fontSize = 13

        Ready for review on develop.
        """

        let items = AnsiParser.parseCleanItems(richStream, palette: .dark)
        let cards = items.compactMap { item -> AnsiCleanCard? in
            if case .card(let c) = item { return c }
            return nil
        }

        #expect(cards.contains(where: { $0.kind == .toolCall && $0.title.contains("Read(") && $0.badge == "Read" }))
        #expect(cards.contains(where: { $0.kind == .fileEdit && $0.title.contains("Edit(") && $0.badge == "Edit" }))
        #expect(cards.contains(where: { $0.kind == .testSummary && $0.badge == "Passed" }))
        #expect(cards.contains(where: { $0.kind == .commandOutput && $0.title == "$ git status -s" }))
        let hasFileEditCard = cards.contains(where: { $0.kind == .fileEdit && $0.title == "Sources/App.swift" && $0.badge == "+2 -1" })
        #expect(hasFileEditCard)

        let proseBlocks = items.compactMap { item -> AnsiCleanBlock? in
            if case .block(let b) = item { return b }
            return nil
        }
        #expect(proseBlocks.contains(where: { $0.lines.first?.plainText == "Ready for review on develop." }))
    }

    @Test("DiffPatchParser tracks exact line numbers and DiffReviewPromptFormatter builds crisp line-pinned prompts")
    func diffPatchParserAndInlineComments() {
        let patch = """
        diff --git a/Sources/Router.swift b/Sources/Router.swift
        --- a/Sources/Router.swift
        +++ b/Sources/Router.swift
        @@ -14,3 +14,4 @@ func route() {
         let target = resolve()
        -return legacyRoute(target)
        +guard !target.isEmpty else { return nil }
        +return modernRoute(target)
        """

        let parsed = DiffPatchParser.parse(patch)
        let deletionLine = parsed.first(where: { $0.kind == .deletion })
        let additionLines = parsed.filter { $0.kind == .addition }

        #expect(deletionLine?.filePath == "Sources/Router.swift")
        #expect(deletionLine?.anchorLineNumber == 15)
        #expect(deletionLine?.isCommentable == true)
        #expect(additionLines.count == 2)
        #expect(additionLines[0].anchorLineNumber == 15)
        #expect(additionLines[1].anchorLineNumber == 16)
        #expect(parsed.first(where: { $0.kind == .hunkHeader })?.isCommentable == false)

        let comments = [
            DiffReviewComment(
                filePath: "Sources/Router.swift",
                lineNumber: 15,
                lineKind: .addition,
                linePreview: "+guard !target.isEmpty else { return nil }",
                body: "Log a warning before returning nil"
            ),
            DiffReviewComment(
                filePath: "Sources/Router.swift",
                lineNumber: 16,
                lineKind: .addition,
                linePreview: "+return modernRoute(target)",
                body: "Add unit test coverage for fallback path"
            ),
        ]

        let prompt = DiffReviewPromptFormatter.format(comments: comments)
        #expect(prompt.contains("2 inline diff review comments"))
        #expect(prompt.contains("`Sources/Router.swift:15`"))
        #expect(prompt.contains("Log a warning before returning nil"))
        #expect(prompt.contains("`Sources/Router.swift:16`"))
        #expect(prompt.contains("Add unit test coverage for fallback path"))
    }

    @Test("Attachment DTO decoding, upload round-trip, raw VT100 send, resize clamping, and TerminalDeltaTracker")
    func attachmentsAndInteractiveTerminalContract() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_term"),
            sessionConfiguration: sessionConfig
        )

        // 1. Attachment upload POST /api/sessions/:id/attachments
        let pngBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01])
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/sessions/sess-root-1/attachments")
            #expect(request.url?.query == "filename=screen.png")
            #expect(request.value(forHTTPHeaderField: "Content-Type") == "image/png")
            #expect(readRequestBody(request) == pngBytes)
            let body = #"""
            {
              "ok": true,
              "attachment": {
                "id": "att-1",
                "sessionId": "sess-root-1",
                "filename": "screen.png",
                "mimeType": "image/png",
                "bytes": 10,
                "path": "/Users/dev/.vibemux/attachments/sess-root-1/att-1-screen.png",
                "url": "/api/sessions/sess-root-1/attachments/att-1",
                "createdAt": 1764684100000
              }
            }
            """#
            let resp = HTTPURLResponse(url: request.url!, statusCode: 201, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }
        let uploaded = try await client.uploadAttachment(sessionId: "sess-root-1", filename: "screen.png", mimeType: "image/png", data: pngBytes)
        #expect(uploaded.id == "att-1")
        #expect(uploaded.isImage == true)
        #expect(uploaded.promptTag == "[Attached image: /Users/dev/.vibemux/attachments/sess-root-1/att-1-screen.png]")

        // 2. Raw VT100 input POST /api/sessions/:id/send with mode: "raw"
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/sessions/sess-root-1/send")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["mode"] as? String == "raw")
            #expect(obj["text"] as? String == "\u{1B}[A")
            #expect(obj["submit"] == nil)
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(#"{"routedToSessionId":"sess-root-1","sent":true}"#.utf8))
        }
        let rawRes = try await client.sendRawInput(sessionId: "sess-root-1", text: "\u{1B}[A")
        #expect(rawRes.sent == true)

        // 3. Resize POST /api/sessions/:id/resize clamps cols 20..400 and rows 5..200
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/sessions/sess-root-1/resize")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["cols"] as? Int == 400)
            #expect(obj["rows"] as? Int == 5)
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(#"{"ok":true,"cols":400,"rows":5}"#.utf8))
        }
        let resizeRes = try await client.resizeSession(sessionId: "sess-root-1", cols: 999, rows: 1)
        #expect(resizeRes.ok == true)
        #expect(resizeRes.cols == 400)
        #expect(resizeRes.rows == 5)

        // 4. TerminalDeltaTracker computes incremental deltas and resets on epoch/session switch
        var tracker = TerminalDeltaTracker()
        #expect(tracker.computeUpdate(sessionId: "s1", epoch: 0, fullText: "hello\n") == .resetAndFeed("hello\n"))
        #expect(tracker.computeUpdate(sessionId: "s1", epoch: 0, fullText: "hello\n") == .none)
        #expect(tracker.computeUpdate(sessionId: "s1", epoch: 0, fullText: "hello\nworld\n") == .feedDelta("world\n"))
        #expect(tracker.computeUpdate(sessionId: "s1", epoch: 1, fullText: "fresh") == .resetAndFeed("fresh"))
        #expect(tracker.computeUpdate(sessionId: "s2", epoch: 0, fullText: "other") == .resetAndFeed("other"))
    }

    @Test("Multi-pane split state supports 2-4 live panes, independent terminal modes, focus navigation, and close")
    @MainActor
    func multiPaneSplitStateManagement() throws {
        let snap = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(sampleSnapshotJSON.utf8))
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"),
            client: DaemonClient(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"))
        )
        store.snapshot = snap
        store.selectSession("sess-root-1")
        #expect(store.splitState.panes.count == 1)
        #expect(store.splitState.isSplit == false)

        // Split Right picks the other available session automatically
        let pane2 = try #require(store.splitActivePane(axis: .horizontal))
        #expect(store.splitState.panes.count == 2)
        #expect(store.splitState.primaryAxis == .horizontal)
        #expect(pane2.sessionId == "sess-child-codex")
        #expect(store.selectedSessionId == "sess-child-codex")

        // Each pane owns an independent TerminalRenderMode
        let pane1Id = store.splitState.panes[0].id
        store.setTerminalMode(.terminal, forPane: pane2.id)
        #expect(store.splitState.panes[0].terminalMode == .clean)
        #expect(store.splitState.panes[1].terminalMode == .terminal)
        #expect(store.terminalMode == .terminal)

        // Focus Previous Pane switches active pane + syncs selectedSessionId & terminalMode
        store.focusPreviousPane()
        #expect(store.splitState.activePaneId == pane1Id)
        #expect(store.selectedSessionId == "sess-root-1")
        #expect(store.terminalMode == .clean)

        // Split up to max 4 panes, 5th split refused
        #expect(store.splitActivePane(axis: .vertical) != nil)
        #expect(store.splitActivePane(axis: .horizontal) != nil)
        #expect(store.splitState.panes.count == 4)
        #expect(store.splitState.canSplitMore == false)
        #expect(store.splitActivePane(axis: .horizontal) == nil)

        // Close active panes cleanly back down to 1 (closing the last pane returns false)
        #expect(store.closeActivePane() == true)
        #expect(store.closeActivePane() == true)
        #expect(store.closeActivePane() == true)
        #expect(store.splitState.panes.count == 1)
        #expect(store.closeActivePane() == false)

        store.stop()
    }

    // MARK: - Wave C: Vibe Coordinator, Brain Switcher, Handoff, Markdown & Live Chat SSE Tests

    @Test("Decodes CoordinatorBrain, SnapshotCoordinatorInfo, and /api/coordinator + /brain + /send + /handoff round-trip")
    @MainActor
    func coordinatorContractAndHandoffRoundTrip() async throws {
        // 1. CoordinatorBrain case-insensitive decoding & fallback
        #expect(try JSONDecoder().decode(CoordinatorBrain.self, from: Data(#""auto""#.utf8)) == .auto)
        #expect(try JSONDecoder().decode(CoordinatorBrain.self, from: Data(#""CLAUDE""#.utf8)) == .claude)
        #expect(try JSONDecoder().decode(CoordinatorBrain.self, from: Data(#""codex""#.utf8)) == .codex)
        #expect(try JSONDecoder().decode(CoordinatorBrain.self, from: Data(#""unknown""#.utf8)) == .auto)

        // 2. Snapshot top-level coordinator decoding
        let coordSnapJSON = sampleSnapshotJSON.replacingOccurrences(
            of: #""version": "0.1.0","#,
            with: #"""
            "version": "0.1.0",
            "coordinator": {
              "sessionId": "vibe-coordinator",
              "brain": "auto",
              "activeHarness": "claude",
              "availableHarnesses": ["claude", "codex", "shell"]
            },
            """#
        )
        let snapWithCoord = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(coordSnapJSON.utf8))
        let coordInfo = try #require(snapWithCoord.coordinator)
        #expect(coordInfo.sessionId == "vibe-coordinator")
        #expect(coordInfo.brain == .auto)
        #expect(coordInfo.activeHarness == .claude)
        #expect(coordInfo.availableHarnesses == ["claude", "codex", "shell"])
        #expect(coordInfo.badgeLabel == "Auto · Claude")

        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_wave_c"),
            sessionConfiguration: sessionConfig
        )

        let coordSessionJSON = #"""
        {
          "id": "vibe-coordinator",
          "projectId": "vibe-coordinator",
          "parentId": "",
          "rootId": "vibe-coordinator",
          "harness": "claude",
          "permissionMode": "supervised",
          "accountId": "claude-max-1",
          "worktreePath": "/Users/dev/.vibemux",
          "branch": "coordinator",
          "status": "idle",
          "oscState": "idle",
          "oscMessage": "",
          "pid": 9100,
          "alive": true,
          "archived": false,
          "createdAt": 1764684000000,
          "updatedAt": 1764684050000,
          "lineCount": 12,
          "recentOutput": "Vibe Coordinator ready.\n",
          "queuedPrompts": []
        }
        """#

        // 3. GET /api/coordinator
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/coordinator")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_wave_c")
            let body = """
            {
              "ok": true,
              "session": \(coordSessionJSON),
              "brain": "auto",
              "activeHarness": "claude",
              "availableHarnesses": ["claude", "codex", "shell"],
              "contextSummary": {
                "projects": 4,
                "activeSessions": 5,
                "onlineNodes": 2,
                "sshHosts": 3,
                "discoveredChats": 28,
                "posture": "supervised"
              }
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let fetched = try await client.fetchCoordinator()
        #expect(fetched.ok == true)
        #expect(fetched.session.isCoordinator == true)
        #expect(fetched.brain == .auto)
        #expect(fetched.activeHarness == .claude)
        #expect(fetched.badgeLabel == "Auto · Claude")
        #expect(fetched.contextSummary.projects == 4)
        #expect(fetched.contextSummary.onlineNodes == 2)
        #expect(fetched.contextSummary.discoveredChats == 28)
        #expect(fetched.contextSummary.posture == .supervised)

        // 4. PUT /api/coordinator/brain -> codex
        let codexSessionJSON = coordSessionJSON.replacingOccurrences(of: #""harness": "claude""#, with: #""harness": "codex""#)
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "PUT")
            #expect(request.url?.path == "/api/coordinator/brain")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["brain"] as? String == "codex")
            let body = """
            {
              "ok": true,
              "session": \(codexSessionJSON),
              "brain": "codex",
              "activeHarness": "codex",
              "availableHarnesses": ["claude", "codex", "shell"],
              "contextSummary": {
                "projects": 4,
                "activeSessions": 5,
                "onlineNodes": 2,
                "sshHosts": 3,
                "discoveredChats": 28,
                "posture": "supervised"
              }
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let switched = try await client.setCoordinatorBrain(.codex)
        #expect(switched.brain == .codex)
        #expect(switched.activeHarness == .codex)
        #expect(switched.badgeLabel == "Codex")
        #expect(switched.session.harness == .codex)

        // 5. POST /api/coordinator/send
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/coordinator/send")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["text"] as? String == "Check all dirty worktrees")
            #expect(obj["mode"] as? String == "steer")
            #expect(obj["submit"] as? Bool == true)
            let body = """
            {
              "ok": true,
              "sent": true,
              "session": \(codexSessionJSON),
              "routedToSessionId": "vibe-coordinator",
              "queued": false
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let sent = try await client.sendCoordinator(text: "Check all dirty worktrees", mode: .steer, submit: true)
        #expect(sent.ok == true)
        #expect(sent.sent == true)
        #expect(sent.routedToSessionId == "vibe-coordinator")

        // 6. POST /api/chats/discovered/:source/:id/handoff
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/chats/discovered/antigravity/conv-ag-42/handoff")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["prompt"] as? String == "Finish Wave C polish")
            let body = """
            {
              "ok": true,
              "session": \(codexSessionJSON),
              "summary": {
                "id": "conv-ag-42",
                "source": "antigravity",
                "title": "Wave C Coordinator Build",
                "preview": "Wiring live tailing and handoff",
                "projectName": "vibemux",
                "updatedAt": 1764684090000,
                "messageCount": 16,
                "resumable": false
              }
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let handoff = try await client.handoffDiscoveredChatToCoordinator(
            source: .antigravity,
            id: "conv-ag-42",
            prompt: "Finish Wave C polish"
        )
        #expect(handoff.ok == true)
        #expect(handoff.session.id == "vibe-coordinator")
        #expect(handoff.summary.source == .antigravity)
        #expect(handoff.summary.title == "Wave C Coordinator Build")
    }

    @Test("ChatMarkdownParser splits prose and copyable fenced code blocks accurately and detects Live recency")
    func discoveredChatMarkdownAndRecency() {
        let message = """
        ### Summary
        Updated **VibemuxStore** to tail `chats.update` events.

        ```swift
        func tailChats() -> Bool {
            return true
        }
        ```

        Next run:
        ```bash
        swift test
        ```
        All tests green.
        """

        let segments = ChatMarkdownParser.parse(message)
        #expect(segments.count == 5)
        #expect(segments[0] == .prose("### Summary\nUpdated **VibemuxStore** to tail `chats.update` events."))
        #expect(segments[1] == .codeBlock(language: "swift", code: "func tailChats() -> Bool {\n    return true\n}"))
        #expect(segments[2] == .prose("Next run:"))
        #expect(segments[3] == .codeBlock(language: "bash", code: "swift test"))
        #expect(segments[4] == .prose("All tests green."))

        // Gracefully handles unclosed streaming fence without losing content
        let streaming = "Working on patch:\n```json\n{\"ok\": true}"
        let streamingSegments = ChatMarkdownParser.parse(streaming)
        #expect(streamingSegments.count == 2)
        #expect(streamingSegments[0] == .prose("Working on patch:"))
        #expect(streamingSegments[1] == .codeBlock(language: "json", code: "{\"ok\": true}"))

        // Live 2-minute recency detection
        let nowMs: Double = 1_764_684_000_000
        #expect(ChatMarkdownParser.isRecentlyActive(updatedAtMs: nowMs - 45_000, nowMs: nowMs) == true)
        #expect(ChatMarkdownParser.isRecentlyActive(updatedAtMs: nowMs - 119_000, nowMs: nowMs) == true)
        #expect(ChatMarkdownParser.isRecentlyActive(updatedAtMs: nowMs - 180_000, nowMs: nowMs) == false)
        #expect(ChatMarkdownParser.isRecentlyActive(updatedAtMs: nowMs - 600_000, runState: "RUNNING", nowMs: nowMs) == true)
    }

    @Test("Parses Wave C chats.update and coordinator.update SSE frames via SSEParser + DaemonClient.decodeSSEEvent")
    func waveCSseFrameParsing() throws {
        var parser = SSEParser()

        #expect(parser.feedLine("event: chats.update") == nil)
        #expect(parser.feedLine(#"data: {"scannedAt":1764684012345,"changed":true}"#) == nil)
        let rawChatsFrame = parser.feedLine("")
        let chatsFrame = try #require(rawChatsFrame)
        #expect(chatsFrame.event == "chats.update")

        let chatsEvent = DaemonClient.decodeSSEEvent(frame: chatsFrame)
        #expect(chatsEvent == .chatsUpdate(ChatsUpdateEvent(scannedAt: 1764684012345, changed: true)))

        #expect(parser.feedLine("event: coordinator.update") == nil)
        #expect(parser.feedLine(#"data: {"ts":1764684099999,"sessionId":"vibe-coordinator","brain":"codex","activeHarness":"codex"}"#) == nil)
        let rawCoordFrame = parser.feedLine("")
        let coordFrame = try #require(rawCoordFrame)
        #expect(coordFrame.event == "coordinator.update")

        let coordEvent = DaemonClient.decodeSSEEvent(frame: coordFrame)
        #expect(
            coordEvent == .coordinatorUpdate(
                CoordinatorUpdateEvent(
                    ts: 1764684099999,
                    sessionId: "vibe-coordinator",
                    brain: .codex,
                    activeHarness: .codex
                )
            )
        )
    }

    @Test("CommandPaletteMatcher searches Vibe Coordinator, discovered local chats, sessions, and SSH hosts")
    func commandPaletteDiscoveredChatsAndCoordinatorMatching() throws {
        let chats = [
            DiscoveredChatSummary(
                id: "ag-1",
                source: .antigravity,
                title: "Liquid Glass Voice Polish",
                preview: "Refining waveform animation",
                cwd: "/Users/dev/code/vibemux",
                projectName: "vibemux",
                updatedAt: 1764684000000,
                messageCount: 18,
                resumable: false,
                deviceName: "MacBook-Pro.local"
            ),
            DiscoveredChatSummary(
                id: "cl-2",
                source: .claude,
                title: "Bluebox Kokoro Streaming Fix",
                preview: "Reduced TTFB to 48ms",
                cwd: "/Users/dev/code/bluebox",
                projectName: "bluebox",
                updatedAt: 1764683500000,
                messageCount: 9,
                resumable: true
            ),
            DiscoveredChatSummary(
                id: "cx-3",
                source: .codex,
                title: "SSH Config Parser",
                preview: "Supports elizavps proxy jump",
                updatedAt: 1764683000000,
                messageCount: 5,
                resumable: true
            ),
        ]

        // Matches Vibe Coordinator by name, alias, and brain badge
        #expect(CommandPaletteMatcher.matchesCoordinator(query: "", brainBadge: "Auto · Claude") == true)
        #expect(CommandPaletteMatcher.matchesCoordinator(query: "coord", brainBadge: "Auto · Claude") == true)
        #expect(CommandPaletteMatcher.matchesCoordinator(query: "codex", brainBadge: "Codex") == true)
        #expect(CommandPaletteMatcher.matchesCoordinator(query: "kokoro", brainBadge: "Auto · Claude") == false)

        // Matches discovered local chats by title, source, project, preview, and device
        #expect(CommandPaletteMatcher.filterDiscoveredChats(chats, query: "antigravity").map(\.id) == ["ag-1"])
        #expect(CommandPaletteMatcher.filterDiscoveredChats(chats, query: "kokoro").map(\.id) == ["cl-2"])
        #expect(CommandPaletteMatcher.filterDiscoveredChats(chats, query: "48ms").map(\.id) == ["cl-2"])
        #expect(CommandPaletteMatcher.filterDiscoveredChats(chats, query: "MacBook-Pro").map(\.id) == ["ag-1"])
        #expect(CommandPaletteMatcher.filterDiscoveredChats(chats, query: "codex").map(\.id) == ["cx-3"])

        // Matches SSH hosts by alias, user/host, and "ssh" keyword
        let hosts = [
            SshHostRecord(alias: "elizavps", hostname: "198.51.100.12", user: "root", port: 22, endpoint: "ssh://elizavps"),
            SshHostRecord(alias: "mac-studio", hostname: "100.64.0.20", user: "nubs", port: 22, endpoint: "ssh://mac-studio"),
        ]
        #expect(CommandPaletteMatcher.filterSshHosts(hosts, query: "eliza").map(\.alias) == ["elizavps"])
        #expect(CommandPaletteMatcher.filterSshHosts(hosts, query: "100.64").map(\.alias) == ["mac-studio"])
        #expect(CommandPaletteMatcher.filterSshHosts(hosts, query: "ssh").count == 2)

        // Filters workspace sessions while excluding vibe-coordinator from duplicate session list
        let snap = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: Data(sampleSnapshotJSON.utf8))
        let coordSess = SessionRecord(
            id: "vibe-coordinator",
            projectId: "vibe-coordinator",
            parentId: "",
            rootId: "vibe-coordinator",
            harness: .claude,
            permissionMode: .supervised,
            accountId: "claude-max-1",
            worktreePath: "/Users/dev/.vibemux",
            branch: "coordinator",
            status: .idle,
            oscState: .idle,
            oscMessage: "",
            pid: 9999,
            alive: true,
            archived: false,
            createdAt: 1764684000000,
            updatedAt: 1764684000000,
            lineCount: 1,
            recentOutput: "",
            queuedPrompts: []
        )
        let filteredSessions = CommandPaletteMatcher.filterSessions(
            [coordSess] + snap.sessions,
            projects: snap.projects,
            query: ""
        )
        #expect(filteredSessions.contains(where: { $0.id == "vibe-coordinator" }) == false)
        #expect(filteredSessions.map(\.id) == ["sess-root-1", "sess-child-codex"])
    }

    // MARK: - Wave D: Fleet Ping, Peer Pairing, Bootstrap Script, GhosttyKit Capabilities & In-Chat Search

    @Test("Decodes and round-trips Wave D NodePingResponse, PairPeerResponse, and NodeBootstrapScriptResponse")
    func waveDFleetNetworkingContracts() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://10.20.30.40:4390", bearerToken: "vbm_test_wave_d"),
            sessionConfiguration: sessionConfig
        )

        // 1. POST /api/nodes/pair-peer
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/nodes/pair-peer")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer vbm_test_wave_d")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["pairingUrl"] as? String == "vibemux://pair?url=http://10.20.30.41:4390&code=VBM-999111")
            #expect(obj["id"] as? String == "mac-studio")
            #expect(obj["name"] as? String == "Mac Studio M4")
            #expect(obj["kind"] as? String == "Mac")

            let body = """
            {
              "ok": true,
              "paired": true,
              "node": {
                "id": "mac-studio",
                "name": "Mac Studio M4",
                "kind": "Mac",
                "endpoint": "http://10.20.30.41:4390",
                "online": true,
                "capabilities": ["claude", "codex", "shell"],
                "lastSeenAt": 1764685000000,
                "hasToken": true
              }
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let paired = try await client.pairPeerNode(
            pairingUrl: "vibemux://pair?url=http://10.20.30.41:4390&code=VBM-999111",
            id: "mac-studio",
            name: "Mac Studio M4",
            kind: .mac
        )
        #expect(paired.ok == true)
        #expect(paired.paired == true)
        #expect(paired.node.id == "mac-studio")
        #expect(paired.node.kind == .mac)
        #expect(paired.node.online == true)
        #expect(paired.node.hasToken == true)

        // 2. POST /api/nodes/ping (ping all nodes concurrently)
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/nodes/ping")
            let body = """
            {
              "ok": true,
              "results": [
                {
                  "nodeId": "mac-studio",
                  "reachable": true,
                  "latencyMs": 14,
                  "detectedClis": ["claude", "codex", "node", "git"],
                  "checkedAt": 1764685010000
                },
                {
                  "nodeId": "pi-garage",
                  "reachable": false,
                  "latencyMs": 4002,
                  "detectedClis": [],
                  "error": "Connection timed out",
                  "checkedAt": 1764685014002
                }
              ]
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let pingResponse = try await client.pingNodes()
        #expect(pingResponse.ok == true)
        #expect(pingResponse.results.count == 2)
        #expect(pingResponse.results[0].nodeId == "mac-studio")
        #expect(pingResponse.results[0].reachable == true)
        #expect(pingResponse.results[0].formattedLatency == "14 ms")
        #expect(pingResponse.results[0].detectedClis == ["claude", "codex", "node", "git"])
        #expect(pingResponse.results[1].reachable == false)
        #expect(pingResponse.results[1].error == "Connection timed out")

        // 3. GET /api/nodes/bootstrap-script?host=pi-lab&kind=RaspberryPi
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/nodes/bootstrap-script")
            let comps = try #require(URLComponents(url: request.url!, resolvingAgainstBaseURL: false))
            let items = Dictionary(uniqueKeysWithValues: (comps.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            #expect(items["host"] == "pi-lab")
            #expect(items["kind"] == "RaspberryPi")

            let body = """
            {
              "ok": true,
              "host": "pi-lab",
              "kind": "RaspberryPi",
              "installCommand": "ssh pi-lab 'npm install -g vibemux && vibemux daemon start'",
              "serviceFileName": "vibemux.service",
              "serviceContent": "[Unit]\\nDescription=Vibemux Daemon\\n[Service]\\nExecStart=vibemux daemon start",
              "notes": ["Enable lingering with loginctl enable-linger $USER"]
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let piBootstrap = try await client.fetchNodeBootstrapScript(host: "pi-lab", kind: .raspberryPi)
        #expect(piBootstrap.ok == true)
        #expect(piBootstrap.host == "pi-lab")
        #expect(piBootstrap.kind == .raspberryPi)
        #expect(piBootstrap.serviceFileName == "vibemux.service")
        #expect(piBootstrap.installCommand.contains("pi-lab"))
        #expect(piBootstrap.notes.count == 1)

        // 4. GET /api/nodes/bootstrap-script?host=mac-mini&kind=Mac (launchd plist)
        MockURLProtocol.setHandler { request in
            let comps = try #require(URLComponents(url: request.url!, resolvingAgainstBaseURL: false))
            let items = Dictionary(uniqueKeysWithValues: (comps.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            #expect(items["host"] == "mac-mini")
            #expect(items["kind"] == "Mac")

            let body = """
            {
              "ok": true,
              "host": "mac-mini",
              "kind": "Mac",
              "installCommand": "ssh mac-mini 'npm install -g vibemux'",
              "serviceFileName": "dev.vibemux.daemon.plist",
              "serviceContent": "<plist version=\\"1.0\\"><dict><key>Label</key><string>dev.vibemux.daemon</string></dict></plist>",
              "notes": ["Load via launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.vibemux.daemon.plist"]
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let macBootstrap = try await client.fetchNodeBootstrapScript(host: "mac-mini", kind: .mac)
        #expect(macBootstrap.kind == .mac)
        #expect(macBootstrap.serviceFileName == "dev.vibemux.daemon.plist")
        #expect(macBootstrap.serviceContent.contains("dev.vibemux.daemon"))
    }

    @Test("TerminalEngineCapabilities resolves GhosttyKit Metal GPU vs SwiftTerm VT100 fallback and safe attach-pty command")
    func terminalEngineCapabilitiesAndLaunchCommand() {
        // Without GhosttyKit linked, all preferences cleanly fall back to SwiftTerm · VT100
        let unlinkedAuto = TerminalEngineCapabilities(isGhosttyKitLinked: false, preference: .auto)
        #expect(unlinkedAuto.usesGhosttyMetal == false)
        #expect(unlinkedAuto.activeEngineLabel == "SwiftTerm · VT100")

        let unlinkedMetal = TerminalEngineCapabilities(isGhosttyKitLinked: false, preference: .ghosttyMetal)
        #expect(unlinkedMetal.usesGhosttyMetal == false)
        #expect(unlinkedMetal.activeEngineLabel == "SwiftTerm · VT100")

        // When GhosttyKit is linked, .auto and .ghosttyMetal activate Metal GPU while .swiftTerm overrides cleanly
        let linkedAuto = TerminalEngineCapabilities(isGhosttyKitLinked: true, preference: .auto)
        #expect(linkedAuto.usesGhosttyMetal == true)
        #expect(linkedAuto.activeEngineLabel == "GhosttyKit · Metal GPU")

        let linkedMetal = TerminalEngineCapabilities(isGhosttyKitLinked: true, preference: .ghosttyMetal)
        #expect(linkedMetal.usesGhosttyMetal == true)
        #expect(linkedMetal.activeEngineLabel == "GhosttyKit · Metal GPU")

        let linkedSwiftTermOverride = TerminalEngineCapabilities(isGhosttyKitLinked: true, preference: .swiftTerm)
        #expect(linkedSwiftTermOverride.usesGhosttyMetal == false)
        #expect(linkedSwiftTermOverride.activeEngineLabel == "SwiftTerm · VT100")

        // Current build state reflects compile-time linkage cleanly
        let current = TerminalEngineCapabilities.current
        #expect(current.isGhosttyKitLinked == TerminalEngineCapabilities.compiledWithGhosttyKit)

        // Shell-safe attach-pty launch command
        #expect(GhosttyMetalLaunchCommand.commandLine(sessionId: "sess-root-1") == "vibemux attach-pty 'sess-root-1'")
        #expect(GhosttyMetalLaunchCommand.commandLine(sessionId: "a'b") == "vibemux attach-pty 'a'\"'\"'b'")
    }

    @Test("InChatSearchMatcher finds case-insensitive matches, wraps navigation, and formats match counters")
    func inChatSearchMatcherLogic() {
        let items: [(id: String, text: String)] = [
            ("msg-0", "Running swift test on VibemuxKit"),
            ("msg-1", "All 29 tests passed with zero warnings."),
            ("msg-2", "Checking GhosttyKit METAL GPU bridge and Metal shader fallback"),
            ("msg-3", "No matches in this paragraph."),
            ("msg-4", "Final METAL verification complete."),
        ]

        // Empty/whitespace query produces zero matches
        #expect(InChatSearchMatcher.matchItems(items, query: "").isEmpty)
        #expect(InChatSearchMatcher.matchItems(items, query: "   ").isEmpty)

        // Case-insensitive match extraction + per-item occurrence counting
        let metalMatches = InChatSearchMatcher.matchItems(items, query: "metal")
        #expect(metalMatches.count == 2)
        #expect(metalMatches[0] == InChatSearchMatch(targetId: "msg-2", index: 2, occurrenceCount: 2))
        #expect(metalMatches[1] == InChatSearchMatch(targetId: "msg-4", index: 4, occurrenceCount: 1))

        // Cyclic Previous / Next stepping
        #expect(InChatSearchMatcher.steppedIndex(current: 0, delta: 1, total: 9) == 1)
        #expect(InChatSearchMatcher.steppedIndex(current: 8, delta: 1, total: 9) == 0)
        #expect(InChatSearchMatcher.steppedIndex(current: 0, delta: -1, total: 9) == 8)
        #expect(InChatSearchMatcher.steppedIndex(current: 0, delta: 1, total: 0) == 0)

        // Live counter badge formatting ("2 / 9", "0 / 0")
        #expect(InChatSearchMatcher.counterLabel(activeIndex: 1, total: 9) == "2 / 9")
        #expect(InChatSearchMatcher.counterLabel(activeIndex: 0, total: 0) == "0 / 0")
        #expect(InChatSearchMatcher.counterLabel(activeIndex: 15, total: 3) == "3 / 3")
    }

    // MARK: - Wave E: Live Web Preview & Tailscale Proxy, VNC Screen Bridge, Antigravity Control & @vault Nubstack Picker

    @Test("Decodes and round-trips Wave E VaultStatusResponse, VaultSearchResponse, and @vault composer trigger/chips")
    func waveEVaultContractsAndTriggerLogic() async throws {
        final class CapturedTextBox: @unchecked Sendable {
            private let lock = NSLock()
            private var value: String?
            func set(_ next: String?) {
                lock.lock()
                value = next
                lock.unlock()
            }
            func get() -> String? {
                lock.lock()
                defer { lock.unlock() }
                return value
            }
        }

        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test_wave_e"),
            sessionConfiguration: sessionConfig
        )

        // 1. GET /api/vault/status
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/vault/status")
            let body = """
            {
              "ok": true,
              "available": true,
              "daemonListening": true,
              "dbPresent": true,
              "itemCount": 42,
              "threadCount": 9,
              "secretCount": 5,
              "peopleCount": 3
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let status = try await client.fetchVaultStatus()
        #expect(status.ok == true)
        #expect(status.available == true)
        #expect(status.daemonListening == true)
        #expect(status.dbPresent == true)
        #expect(status.itemCount == 42)
        #expect(status.threadCount == 9)
        #expect(status.secretCount == 5)
        #expect(status.peopleCount == 3)

        // 2. GET /api/vault/search
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/vault/search")
            let comps = try #require(URLComponents(url: request.url!, resolvingAgainstBaseURL: false))
            let params = Dictionary(uniqueKeysWithValues: (comps.queryItems ?? []).map { ($0.name, $0.value ?? "") })
            #expect(params["q"] == "deploy")
            #expect(params["limit"] == "12")
            #expect(params["includeSecrets"] == "true")

            let body = """
            {
              "ok": true,
              "available": true,
              "items": [
                {
                  "id": "itm-101",
                  "title": "Release Checklist",
                  "snippet": "Verify swift test and release notarization before tagging.",
                  "kind": "note",
                  "space": "engineering",
                  "sourceId": "notes-local",
                  "logicalPath": "/engineering/release-checklist.md"
                }
              ],
              "secrets": [
                {
                  "credId": "cred-prod-key",
                  "label": "Production API Token",
                  "pointerTag": "[Nubstack Secret: Production API Token (cred_id: cred-prod-key) — resolve via nubstack MCP secret_handle; never print raw secret]"
                }
              ]
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let search = try await client.searchVault(query: "deploy", limit: 12, includeSecrets: true)
        #expect(search.ok == true)
        #expect(search.available == true)
        #expect(search.items.count == 1)
        #expect(search.items[0].displayTitle == "Release Checklist")
        #expect(search.items[0].contextPromptLine.contains("[Nubstack Vault · Release Checklist (engineering/note)]"))
        #expect(search.secrets.count == 1)
        #expect(search.secrets[0].credId == "cred-prod-key")
        #expect(search.secrets[0].pointerTag.contains("secret_handle"))

        // 3. @vault / @nubstack trigger detection and clean stripping
        #expect(VaultTriggerDetector.extractTriggerQuery(from: "@vault") == "")
        #expect(VaultTriggerDetector.extractTriggerQuery(from: "Please check @vault deploy") == "deploy")
        #expect(VaultTriggerDetector.extractTriggerQuery(from: "Use @nubstack stripe") == "stripe")
        #expect(VaultTriggerDetector.extractTriggerQuery(from: "email@vault.com") == nil)
        #expect(VaultTriggerDetector.strippingTrailingTrigger(from: "Please check @vault deploy") == "Please check")

        // 4. Pending Vault & zero-leak Secret chips attach to sendPrompt and clear cleanly on send
        let store = await MainActor.run {
            let s = VibemuxStore(
                config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test_wave_e"),
                client: client
            )
            s.addPendingVaultItem(search.items[0], sessionId: "sess-root-1")
            s.addPendingVaultSecret(search.secrets[0], sessionId: "sess-root-1")
            return s
        }
        let pending = await MainActor.run { store.pendingVaultAttachments(for: "sess-root-1") }
        #expect(pending.count == 2)
        #expect(pending[0].chipTitle == "Vault · Release Checklist")
        #expect(pending[1].chipTitle == "Secret · Production API Token")
        #expect(pending[1].isSecret == true)

        let capturedBox = CapturedTextBox()
        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/sessions/sess-root-1/send" {
                let bodyData = try #require(readRequestBody(request))
                let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
                capturedBox.set(obj["text"] as? String)
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(#"{"sent":true,"queued":false}"#.utf8))
            }
            // Return 503 for background snapshot refresh so no unawaited follow-up Tasks leak into subsequent tests
            let resp = HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(#"{"error":"snapshot skipped in unit test"}"#.utf8))
        }

        await store.sendPrompt(text: "Run staging smoke test", sessionId: "sess-root-1")
        let sent = try #require(capturedBox.get())
        #expect(sent.contains("Run staging smoke test"))
        #expect(sent.contains("[Nubstack Vault · Release Checklist (engineering/note)]"))
        #expect(sent.contains("[Nubstack Secret: Production API Token (cred_id: cred-prod-key)"))
        let remaining = await MainActor.run {
            let list = store.pendingVaultAttachments(for: "sess-root-1")
            store.stop()
            return list
        }
        #expect(remaining.isEmpty)
    }

    @Test("Decodes and round-trips Wave E PreviewUrlsResponse, PreviewSessionResponse, NodeScreenResponse, and AntigravityCreateResponse")
    func waveEPreviewScreenAndAntigravityContracts() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://100.64.0.12:4390", bearerToken: "vbm_test_wave_e"),
            sessionConfiguration: sessionConfig
        )

        // 1. GET /api/sessions/:id/preview-urls
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "GET")
            #expect(request.url?.path == "/api/sessions/sess-root-1/preview-urls")
            let body = """
            {
              "ok": true,
              "sessionId": "sess-root-1",
              "urls": [
                {
                  "url": "http://localhost:5173/",
                  "label": "localhost:5173",
                  "isLoopback": true,
                  "proxyPath": "/preview/5173/"
                },
                {
                  "url": "https://preview.vibemux.dev/",
                  "label": "preview.vibemux.dev",
                  "isLoopback": false
                }
              ]
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let previewRes = try await client.fetchSessionPreviewUrls(sessionId: "sess-root-1")
        #expect(previewRes.ok == true)
        #expect(previewRes.sessionId == "sess-root-1")
        #expect(previewRes.urls.count == 2)
        #expect(previewRes.urls[0].isLoopback == true)
        #expect(previewRes.urls[0].proxyPath == "/preview/5173/")
        #expect(previewRes.urls[1].proxyPath == nil)

        // 2. POST /api/preview/session
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/preview/session")
            let body = #"{"ok":true,"token":"pt_test_abc123","expiresAt":1899999999000}"#
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let previewSession = try await client.createPreviewSession()
        #expect(previewSession.ok == true)
        #expect(previewSession.token == "pt_test_abc123")
        #expect(previewSession.expiresAt == 1899999999000)

        // 3. PUT /api/nodes/:id/screen (set + clear with explicit JSON null)
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "PUT")
            #expect(request.url?.path == "/api/nodes/mac-studio/screen")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["vncUrl"] as? String == "http://100.64.0.20:6080/vnc.html")
            let body = #"{"ok":true,"nodeId":"mac-studio","vncUrl":"http://100.64.0.20:6080/vnc.html"}"#
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let screenSet = try await client.setNodeScreenUrl(nodeId: "mac-studio", vncUrl: "http://100.64.0.20:6080/vnc.html")
        #expect(screenSet.ok == true)
        #expect(screenSet.nodeId == "mac-studio")
        #expect(screenSet.vncUrl == "http://100.64.0.20:6080/vnc.html")

        MockURLProtocol.setHandler { request in
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["vncUrl"] is NSNull)
            let body = #"{"ok":true,"nodeId":"mac-studio","vncUrl":null}"#
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let screenCleared = try await client.setNodeScreenUrl(nodeId: "mac-studio", vncUrl: nil)
        #expect(screenCleared.ok == true)
        #expect(screenCleared.vncUrl == nil)

        // Verify NodeRecord decodes optional vncUrl cleanly
        let nodeJSON = """
        {
          "id": "mac-studio",
          "name": "Mac Studio",
          "kind": "Mac",
          "endpoint": "http://100.64.0.20:4390",
          "online": true,
          "capabilities": ["claude", "codex"],
          "lastSeenAt": 1764686000000,
          "hasToken": true,
          "vncUrl": "vnc://mac-studio.local"
        }
        """
        let decodedNode = try JSONDecoder().decode(NodeRecord.self, from: Data(nodeJSON.utf8))
        #expect(decodedNode.vncUrl == "vnc://mac-studio.local")

        // 4. POST /api/chats/antigravity/create + PATCH /api/chats/antigravity/:id
        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/api/chats/antigravity/create")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["prompt"] as? String == "Audit WebPreviewPaneView URL security")
            #expect(obj["title"] as? String == "Wave E Audit")
            #expect(obj["model"] as? String == "pro")
            #expect(obj["tags"] as? [String] == ["swift", "security"])

            let body = """
            {
              "ok": true,
              "conversation": {
                "id": "ag-conv-42",
                "title": "Wave E Audit",
                "runState": "RUNNING"
              }
            }
            """
            let resp = HTTPURLResponse(url: request.url!, statusCode: 201, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let created = try await client.createAntigravityChat(
            prompt: "Audit WebPreviewPaneView URL security",
            title: "Wave E Audit",
            model: .pro,
            tags: ["swift", "security"]
        )
        #expect(created.ok == true)
        #expect(created.conversation.id == "ag-conv-42")
        #expect(created.conversation.title == "Wave E Audit")
        #expect(created.conversation.runState == "RUNNING")

        MockURLProtocol.setHandler { request in
            #expect(request.httpMethod == "PATCH")
            #expect(request.url?.path == "/api/chats/antigravity/ag-conv-42")
            let bodyData = try #require(readRequestBody(request))
            let obj = try #require(try JSONSerialization.jsonObject(with: bodyData) as? [String: Any])
            #expect(obj["pinned"] as? Bool == true)
            #expect(obj["starred"] as? Bool == true)

            let body = #"{"ok":true,"conversation":{"id":"ag-conv-42","title":"Wave E Audit","runState":"IDLE"}}"#
            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }

        let updated = try await client.updateAntigravityChat(id: "ag-conv-42", pinned: true, starred: true)
        #expect(updated.ok == true)
        #expect(updated.conversation.id == "ag-conv-42")
    }

    @Test("WebPreviewURLValidator strictly enforces http(s) schemes, VNC/noVNC routing, and Tailscale preview proxy rewriting")
    func waveEWebPreviewURLValidationAndTailscaleProxy() throws {
        // Strict http/https allowlist for WKWebView
        #expect(WebPreviewURLValidator.validatedHTTPURL("http://localhost:5173/")?.absoluteString == "http://localhost:5173/")
        #expect(WebPreviewURLValidator.validatedHTTPURL("https://example.com/dashboard")?.absoluteString == "https://example.com/dashboard")

        // Rejects dangerous and non-HTTP schemes strictly
        #expect(WebPreviewURLValidator.validatedHTTPURL("javascript:alert(1)") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("file:///etc/passwd") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("data:text/html,<script>alert(1)</script>") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("vnc://mac-studio.local") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("ftp://files.example.com") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("about:blank") == nil)
        #expect(WebPreviewURLValidator.validatedHTTPURL("   ") == nil)

        // User-typed URL bar normalization accepts bare localhost:PORT while still blocking unsafe schemes
        #expect(WebPreviewURLValidator.normalizedInputHTTPURL("localhost:3000")?.absoluteString == "http://localhost:3000")
        #expect(WebPreviewURLValidator.normalizedInputHTTPURL("127.0.0.1:5173/app")?.absoluteString == "http://127.0.0.1:5173/app")
        #expect(WebPreviewURLValidator.normalizedInputHTTPURL("javascript:alert(1)") == nil)
        #expect(WebPreviewURLValidator.normalizedInputHTTPURL("data:text/plain,hello") == nil)
        #expect(WebPreviewURLValidator.normalizedInputHTTPURL("file:///Users/dev/secret") == nil)

        // Remote screen validation (vnc:// vs embedded noVNC http(s)://)
        #expect(WebPreviewURLValidator.validatedScreenURL("vnc://mac-studio.local:5900") != nil)
        #expect(WebPreviewURLValidator.isEmbeddedNoVNCURL("vnc://mac-studio.local:5900") == false)
        #expect(WebPreviewURLValidator.validatedScreenURL("http://100.64.0.20:6080/vnc.html") != nil)
        #expect(WebPreviewURLValidator.isEmbeddedNoVNCURL("http://100.64.0.20:6080/vnc.html") == true)
        #expect(WebPreviewURLValidator.validatedScreenURL("javascript:alert(1)") == nil)

        // Tailscale Preview Proxy resolution: loopback Mac loads directly, remote Tailscale client proxies with ?pt=
        let loopbackEntry = PreviewUrlEntry(
            url: "http://localhost:5173/",
            label: "localhost:5173",
            isLoopback: true,
            proxyPath: "/preview/5173/"
        )
        let localResolved = WebPreviewURLValidator.resolvePreviewURL(
            entry: loopbackEntry,
            daemonBaseURL: "http://127.0.0.1:4390",
            previewToken: "pt_tok_123"
        )
        #expect(localResolved?.absoluteString == "http://localhost:5173/")

        let remoteResolved = WebPreviewURLValidator.resolvePreviewURL(
            entry: loopbackEntry,
            daemonBaseURL: "http://100.64.0.12:4390",
            previewToken: "pt_tok_123"
        )
        #expect(remoteResolved?.absoluteString == "http://100.64.0.12:4390/preview/5173/?pt=pt_tok_123")

        // Manual loopback input on remote client rewrites allowed dev ports and never proxies blocked internal ports
        let manualRemoteDev = WebPreviewURLValidator.resolveManualPreviewURL(
            "http://localhost:3000/settings",
            daemonBaseURL: "http://100.64.0.12:4390",
            previewToken: "pt_tok_123"
        )
        #expect(manualRemoteDev?.absoluteString == "http://100.64.0.12:4390/preview/3000/settings?pt=pt_tok_123")

        let manualBlockedInternalPort = WebPreviewURLValidator.resolveManualPreviewURL(
            "http://127.0.0.1:4390/api/snapshot",
            daemonBaseURL: "http://100.64.0.12:4390",
            previewToken: "pt_tok_123"
        )
        #expect(manualBlockedInternalPort?.absoluteString == "http://127.0.0.1:4390/api/snapshot")
    }

    @Test("AppAppearance defaults to dark obsidian and persists selection cleanly in UserDefaults")
    @MainActor
    func appAppearanceDefaultsAndPersistence() {
        let suite = UserDefaults(suiteName: "dev.vibemux.test.appearance.\(UUID().uuidString)")!
        #expect(AppAppearance.load(from: suite) == .dark)
        #expect(AppAppearance.dark.colorScheme == .dark)
        #expect(AppAppearance.system.colorScheme == nil)
        #expect(AppAppearance.light.colorScheme == .light)

        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"),
            defaults: suite
        )
        #expect(store.appAppearance == .dark)
        store.appAppearance = .light
        #expect(AppAppearance.load(from: suite) == .light)
        store.appAppearance = .system
        #expect(AppAppearance.load(from: suite) == .system)
    }

    @Test("Rich media attachments decode kind/promptTag and resolve inline transcript cards cleanly")
    func richMediaAttachmentDecodingAndInlineParser() throws {
        let videoJSON = #"""
        {
          "id": "att-vid-1",
          "sessionId": "sess-root-1",
          "filename": "demo.mp4",
          "mimeType": "video/mp4",
          "kind": "video",
          "bytes": 4194304,
          "path": "/tmp/attachments/demo.mp4",
          "url": "/api/sessions/sess-root-1/attachments/att-vid-1",
          "createdAt": 1764650000000
        }
        """#
        let video = try JSONDecoder().decode(AttachmentRecord.self, from: Data(videoJSON.utf8))
        #expect(video.kind == .video)
        #expect(video.isVideo == true)
        #expect(video.promptTag == "[Attached video: /tmp/attachments/demo.mp4]")

        // Backward-compatible decode without `kind` infers from MIME
        let pdfJSON = #"""
        {
          "id": "att-pdf-2",
          "sessionId": "sess-root-1",
          "filename": "spec.pdf",
          "mimeType": "application/pdf",
          "bytes": 24576,
          "path": "/tmp/attachments/spec.pdf",
          "url": "/api/sessions/sess-root-1/attachments/att-pdf-2",
          "createdAt": 1764650001000
        }
        """#
        let pdf = try JSONDecoder().decode(AttachmentRecord.self, from: Data(pdfJSON.utf8))
        #expect(pdf.kind == .file)
        #expect(pdf.promptTag == "[Attached file: /tmp/attachments/spec.pdf]")

        let transcript = "Check this clip:\n[Attached video: /tmp/attachments/demo.mp4]\n[Attached file: /tmp/attachments/spec.pdf]"
        let refs = AttachmentReferenceParser.extractReferences(from: transcript)
        #expect(refs.count == 2)
        #expect(refs[0].kindLabel == "video")
        #expect(refs[1].kindLabel == "file")

        let resolved = AttachmentReferenceParser.resolveAttachments(from: transcript, available: [video, pdf])
        #expect(resolved.map(\.id) == ["att-vid-1", "att-pdf-2"])
        #expect(AttachmentReferenceParser.strippingReferences(from: transcript) == "Check this clip:")
    }

    @Test("Vault search kind filter, cleaned kindLabel, full item preview, and paired host display name")
    @MainActor
    func vaultPreviewDetailAndPairedHostLabel() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        MockURLProtocol.setHandler { request in
            if request.url?.path == "/api/vault/search" {
                let query = request.url?.query ?? ""
                #expect(query.contains("kind=notes"))
                let body = #"""
                {
                  "ok": true,
                  "available": true,
                  "items": [
                    {
                      "id": "note-1",
                      "title": "Release Checklist",
                      "snippet": "Verify zero rainbow colors and pixel-centered icons.",
                      "kind": "NoteItem",
                      "kindLabel": "Note",
                      "space": "Notes",
                      "sourceId": "obsidian",
                      "logicalPath": "/notes/release.md",
                      "createdAt": 1764650000000
                    }
                  ],
                  "secrets": []
                }
                """#
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }
            if request.url?.path == "/api/vault/items/note-1" {
                let body = #"""
                {
                  "ok": true,
                  "item": {
                    "id": "note-1",
                    "title": "Release Checklist",
                    "body": "Full cleaned release checklist body with zero XML noise.",
                    "snippet": "Verify zero rainbow colors",
                    "kind": "NoteItem",
                    "kindLabel": "Note",
                    "space": "Notes",
                    "sourceId": "obsidian",
                    "logicalPath": "/notes/release.md",
                    "createdAt": 1764650000000
                  }
                }
                """#
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }
            throw URLError(.badURL)
        }

        let searchRes = try await client.searchVault(query: "release", limit: 10, includeSecrets: false, kind: .notes)
        #expect(searchRes.items.count == 1)
        #expect(searchRes.items[0].displayKindLabel == "Note")

        let detailRes = try await client.fetchVaultItemDetail(id: "note-1")
        #expect(detailRes.ok == true)
        #expect(detailRes.item.body.contains("zero XML noise"))
        #expect(detailRes.item.asVaultItemRecord.id == "note-1")

        let store = VibemuxStore(config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390"), client: client)
        let data = try #require(sampleSnapshotJSON.data(using: .utf8))
        var snap = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: data)
        let localNode = NodeRecord(
            id: "local",
            name: "Studio Mac",
            kind: .mac,
            endpoint: "http://127.0.0.1:4390",
            online: true,
            capabilities: ["claude", "codex"],
            lastSeenAt: 1764650050000
        )
        snap = ControlPlaneSnapshot(
            connected: snap.connected,
            version: snap.version,
            daemon: snap.daemon,
            projects: snap.projects,
            sessions: snap.sessions,
            accounts: snap.accounts,
            quotaPolicy: snap.quotaPolicy,
            worktrees: snap.worktrees,
            disk: snap.disk,
            nodes: [localNode] + snap.nodes,
            tasks: snap.tasks,
            mcpAttachments: snap.mcpAttachments,
            audit: snap.audit
        )
        store.snapshot = snap
        #expect(store.pairedHostDisplayName == "Studio Mac")
    }

    // MARK: - Wave G Tests: iOS Watch Mode, Same-ID Antigravity Continuation & Smithers Automations

    @Test("iOS Watch mode enforces zero-resize and zero-input invariants, Take Over, Mac Reclaim, stale epoch rollback, and background release")
    @MainActor
    func iosWatchModeZeroResizeTakeOverReleaseAndMacReclaim() async throws {
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]

        let recorder = WaveGControlRequestRecorder()
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let path = request.url?.path ?? ""
            let method = request.httpMethod ?? "GET"
            let rawBody = readRequestBody(request) ?? Data()
            let jsonObj = (try? JSONSerialization.jsonObject(with: rawBody)) as? [String: Any] ?? [:]
            recorder.record(method: method, path: path, body: jsonObj)

            if path == "/api/sessions/sess-root-1/control/takeover" {
                let cols = jsonObj["cols"] as? Int ?? 48
                let rows = jsonObj["rows"] as? Int ?? 32
                let cid = jsonObj["clientId"] as? String ?? "ios-test0001"
                let epoch = recorder.nextTakeoverEpoch()
                let body = """
                {
                  "ok": true,
                  "sessionId": "sess-root-1",
                  "control": {
                    "epoch": \(epoch),
                    "hostCols": 120,
                    "hostRows": 36,
                    "activeCols": \(cols),
                    "activeRows": \(rows),
                    "controllerClientId": "\(cid)",
                    "controllerKind": "ios",
                    "controllerLabel": "iPhone",
                    "acquiredAt": 1764650060000,
                    "lastHeartbeatAt": 1764650060000,
                    "leaseTtlMs": 15000
                  }
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/sessions/sess-root-1/control/release" {
                let body = """
                {
                  "ok": true,
                  "sessionId": "sess-root-1",
                  "control": {
                    "epoch": 5,
                    "hostCols": 120,
                    "hostRows": 36,
                    "activeCols": 120,
                    "activeRows": 36,
                    "controllerClientId": null,
                    "controllerKind": null,
                    "controllerLabel": null,
                    "acquiredAt": null,
                    "lastHeartbeatAt": null,
                    "leaseTtlMs": 15000
                  }
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/sessions/sess-root-1/control/reclaim" {
                let cols = jsonObj["cols"] as? Int ?? 144
                let rows = jsonObj["rows"] as? Int ?? 44
                let body = """
                {
                  "ok": true,
                  "sessionId": "sess-root-1",
                  "control": {
                    "epoch": 6,
                    "hostCols": \(cols),
                    "hostRows": \(rows),
                    "activeCols": \(cols),
                    "activeRows": \(rows),
                    "controllerClientId": "mac-test0001",
                    "controllerKind": "mac",
                    "controllerLabel": "Mac",
                    "acquiredAt": 1764650070000,
                    "lastHeartbeatAt": 1764650070000,
                    "leaseTtlMs": 15000
                  }
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/sessions/sess-root-1/send-key" {
                if let errCode = recorder.consumeNextKeyErrorCode() {
                    let body = """
                    {"error": "Control epoch mismatch", "code": "\(errCode)"}
                    """
                    let resp = HTTPURLResponse(url: request.url!, statusCode: 409, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                    return (resp, Data(body.utf8))
                }
                let body = #"{"sessionId":"sess-root-1","key":"Enter","sent":true}"#
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/sessions/sess-root-1/send" {
                let body = #"{"sent":true,"queued":false}"#
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/sessions/sess-root-1/control" {
                let body = """
                {
                  "ok": true,
                  "sessionId": "sess-root-1",
                  "control": {
                    "epoch": 2,
                    "hostCols": 120,
                    "hostRows": 36,
                    "activeCols": 120,
                    "activeRows": 36,
                    "controllerClientId": "mac-host",
                    "controllerKind": "mac",
                    "controllerLabel": "Mac",
                    "leaseTtlMs": 15000
                  }
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/snapshot" {
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(sampleSnapshotJSON.utf8))
            }

            let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data("{\"ok\":true,\"cols\":48,\"rows\":32}".utf8))
        }

        // 1. iOS starts strictly in Watch Mode: ZERO resizes, ZERO inputs
        let iosStore = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client,
            clientKind: .ios,
            clientId: "ios-test0001",
            clientLabel: "iPhone"
        )
        iosStore.selectedSessionId = "sess-root-1"
        iosStore.controlHeartbeatIntervalNanoseconds = 60_000_000_000

        #expect(iosStore.requiresExplicitControlLease == true)
        #expect(iosStore.isWatchMode(for: "sess-root-1") == true)
        #expect(iosStore.isControllingSession("sess-root-1") == false)
        #expect(iosStore.controlRole(for: "sess-root-1") == .watch)

        // Simulate phone rotation, keyboard resize, raw keystrokes, key press, and prompt send while in Watch mode
        iosStore.scheduleResize(sessionId: "sess-root-1", cols: 48, rows: 24)
        iosStore.scheduleResize(sessionId: "sess-root-1", cols: 82, rows: 16)
        iosStore.sendRawInput(sessionId: "sess-root-1", text: "ls\r")
        await iosStore.sendKey(.enter, sessionId: "sess-root-1")
        await iosStore.sendPrompt(text: "should not send in watch mode", sessionId: "sess-root-1")
        try await Task.sleep(nanoseconds: 220_000_000)

        #expect(recorder.snapshot().isEmpty)

        // 2. Explicit Take Over -> single takeover call sizing phone once + epoch tracking + fenced inputs
        let taken = await iosStore.takeOverSessionControl(sessionId: "sess-root-1", cols: 48, rows: 32)
        #expect(taken?.epoch == 1)
        #expect(taken?.activeCols == 48)
        #expect(taken?.activeRows == 32)
        #expect(iosStore.isControllingSession("sess-root-1") == true)
        #expect(iosStore.isWatchMode(for: "sess-root-1") == false)
        #expect(iosStore.activeControlEpochs["sess-root-1"] == 1)
        #expect(iosStore.controlRole(for: "sess-root-1") == .control)

        let takeoverReq = try #require(recorder.snapshot().first(where: { $0.path.hasSuffix("/takeover") }))
        #expect(takeoverReq.body["clientId"] as? String == "ios-test0001")
        #expect(takeoverReq.body["clientKind"] as? String == "ios")
        #expect(takeoverReq.body["cols"] as? Int == 48)
        #expect(takeoverReq.body["rows"] as? Int == 32)

        await iosStore.sendKey(.enter, sessionId: "sess-root-1")
        let keyReq = try #require(recorder.snapshot().last(where: { $0.path.hasSuffix("/send-key") }))
        #expect(keyReq.body["clientId"] as? String == "ios-test0001")
        #expect(keyReq.body["clientKind"] as? String == "ios")
        #expect(keyReq.body["controlEpoch"] as? Int == 1)
        #expect(keyReq.body["role"] as? String == "control")

        // 3. SSE control.update from Mac reclaim -> immediate drop to Watch mode + "Mac reclaimed control"
        let sseFrame = SSEFrame(
            event: "control.update",
            data: #"{"sessionId":"sess-root-1","control":{"epoch":2,"hostCols":120,"hostRows":36,"activeCols":120,"activeRows":36,"controllerClientId":"mac-host","controllerKind":"mac","controllerLabel":"Mac","leaseTtlMs":15000},"ts":1764650065000}"#
        )
        let decodedEvent = DaemonClient.decodeSSEEvent(frame: sseFrame)
        guard case .controlUpdate(let controlEvent) = decodedEvent else {
            Issue.record("Expected control.update SSE event")
            return
        }
        iosStore.applyControlUpdate(controlEvent.control, sessionId: controlEvent.sessionId)
        #expect(iosStore.isControllingSession("sess-root-1") == false)
        #expect(iosStore.isWatchMode(for: "sess-root-1") == true)
        #expect(iosStore.activeControlEpochs["sess-root-1"] == nil)
        #expect(iosStore.banner?.message == "Mac reclaimed control")

        // Post-reclaim resize/input MUST emit 0 requests
        recorder.reset()
        iosStore.scheduleResize(sessionId: "sess-root-1", cols: 50, rows: 30)
        await iosStore.sendKey(.ctrlC, sessionId: "sess-root-1")
        try await Task.sleep(nanoseconds: 200_000_000)
        #expect(recorder.snapshot().isEmpty)

        // 4. Stale epoch 409 rollback on sendKey
        _ = await iosStore.takeOverSessionControl(sessionId: "sess-root-1", cols: 48, rows: 32)
        #expect(iosStore.activeControlEpochs["sess-root-1"] == 3)
        recorder.setNextKeyErrorCode("STALE_CONTROL_EPOCH")
        await iosStore.sendKey(.enter, sessionId: "sess-root-1")
        #expect(iosStore.isControllingSession("sess-root-1") == false)
        #expect(iosStore.isWatchMode(for: "sess-root-1") == true)

        // 5. Backgrounding immediately releases active control lease
        _ = await iosStore.takeOverSessionControl(sessionId: "sess-root-1", cols: 48, rows: 32)
        #expect(iosStore.activeControlEpochs["sess-root-1"] == 4)
        recorder.reset()
        iosStore.handleAppDidEnterBackgroundOrInactive()
        #expect(iosStore.isControllingSession("sess-root-1") == false)
        #expect(iosStore.activeControlEpochs.isEmpty)
        try await Task.sleep(nanoseconds: 150_000_000)
        let releaseReq = try #require(recorder.snapshot().first(where: { $0.path.hasSuffix("/release") }))
        #expect(releaseReq.body["clientId"] as? String == "ios-test0001")
        #expect(releaseReq.body["controlEpoch"] as? Int == 4)

        // 6. macOS suppresses automatic resize while remote iPhone holds control, and Reclaim restores Mac size
        let macStore = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client,
            clientKind: .mac,
            clientId: "mac-test0001",
            clientLabel: "Mac"
        )
        macStore.applyControlUpdate(
            SessionControlState(
                epoch: 4,
                hostCols: 120,
                hostRows: 36,
                activeCols: 48,
                activeRows: 32,
                controllerClientId: "ios-test0001",
                controllerKind: .ios,
                controllerLabel: "iPhone"
            ),
            sessionId: "sess-root-1"
        )
        #expect(macStore.isRemoteControlling("sess-root-1") == true)
        recorder.reset()
        macStore.scheduleResize(sessionId: "sess-root-1", cols: 144, rows: 44)
        try await Task.sleep(nanoseconds: 200_000_000)
        #expect(recorder.snapshot().isEmpty) // Suppressed while iPhone holds control, yet dimensions recorded!
        #expect(macStore.lastMeasuredHostDimensions["sess-root-1"]?.cols == 144)
        #expect(macStore.lastMeasuredHostDimensions["sess-root-1"]?.rows == 44)

        let reclaimed = await macStore.reclaimSessionControl(sessionId: "sess-root-1")
        #expect(reclaimed?.activeCols == 144)
        #expect(reclaimed?.activeRows == 44)
        #expect(macStore.isRemoteControlling("sess-root-1") == false)
        let reclaimReq = try #require(recorder.snapshot().first(where: { $0.path.hasSuffix("/reclaim") }))
        #expect(reclaimReq.body["cols"] as? Int == 144)
        #expect(reclaimReq.body["rows"] as? Int == 44)
        iosStore.stop()
        macStore.stop()
    }

    @Test("Antigravity same-ID continuation verifies eligibility, keeps stable draft idempotencyKey across retries, guards active turns, and renders honest agentapi attribution")
    @MainActor
    func antigravitySameIdContinuationEligibilityIdempotencyAndAttribution() async throws {
        // 1. Honest attribution captions
        let bridgeMsgJSON = #"{"role":"user","text":"Continue tests","timestamp":1764650050000,"attribution":"agentapi_bridge","sender":"Vibemux"}"#
        let nativeMsgJSON = #"{"role":"user","text":"Hello from desktop","timestamp":1764650040000,"attribution":"native_user"}"#
        let assistantMsgJSON = #"{"role":"assistant","text":"Running suite","timestamp":1764650045000,"attribution":"assistant"}"#

        let bridgeMsg = try JSONDecoder().decode(DiscoveredChatMessage.self, from: Data(bridgeMsgJSON.utf8))
        let nativeMsg = try JSONDecoder().decode(DiscoveredChatMessage.self, from: Data(nativeMsgJSON.utf8))
        let assistantMsg = try JSONDecoder().decode(DiscoveredChatMessage.self, from: Data(assistantMsgJSON.utf8))

        #expect(bridgeMsg.isAgentApiBridge == true)
        #expect(bridgeMsg.attributionCaption == "Sent via Vibemux (agentapi)")
        #expect(bridgeMsg.sender == "Vibemux")
        #expect(nativeMsg.isAgentApiBridge == false)
        #expect(nativeMsg.attributionCaption == nil)
        #expect(assistantMsg.isAgentApiBridge == false)
        #expect(assistantMsg.attributionCaption == nil)

        // 2. Eligibility decoding + workspace fallback ("Outside of project") + Draft idempotency & active-turn guard
        let activeEligibility = AntigravityContinuationEligibility(
            eligible: true,
            conversationId: "9eaa2f81-ed7b-46fa-a004-b5f7417e1375",
            rootConversationId: "9eaa2f81-ed7b-46fa-a004-b5f7417e1375",
            isInteractive: true,
            workspaceUris: [],
            accountHost: "local-mac",
            runState: "RUN_STATE_RUNNING",
            turnActive: true,
            bridgeMode: "sidecar_socket"
        )
        #expect(activeEligibility.shortConversationId == "9eaa2f81")
        #expect(activeEligibility.workspaceDisplayLabel == "Outside of project")
        #expect(activeEligibility.normalizedRunStateLabel == "Turn in progress")

        let ineligible = AntigravityContinuationEligibility(
            eligible: false,
            conversationId: "subagent-1234",
            parentConversationId: "root-9999",
            bridgeMode: "sidecar_socket",
            reason: "Subagent conversations cannot be continued directly."
        )

        var keyCounter = 0
        let nextKey: () -> String = {
            keyCounter += 1
            return "ag-draft-key-\(keyCounter)"
        }

        var draft = AntigravityDraftState(conversationId: activeEligibility.conversationId)
        draft.updateDraft("Check failing spec", keyGenerator: nextKey)
        #expect(draft.idempotencyKey == "ag-draft-key-1")

        // Blocked when ineligible
        #expect(draft.canSend(eligibility: ineligible) == false)
        let blockedIneligible = draft.beginSend(eligibility: ineligible, keyGenerator: nextKey)
        #expect(blockedIneligible == nil)

        // Blocked when turnActive == true without explicit Queue While Running opt-in
        #expect(draft.canSend(eligibility: activeEligibility) == false)
        let blockedActive = draft.beginSend(eligibility: activeEligibility, keyGenerator: nextKey)
        #expect(blockedActive == nil)

        // Explicit opt-in enables send with stable idempotencyKey
        draft.allowWhileActive = true
        #expect(draft.canSend(eligibility: activeEligibility) == true)
        let firstAttemptRaw = draft.beginSend(eligibility: activeEligibility, keyGenerator: nextKey)
        let firstAttempt = try #require(firstAttemptRaw)
        #expect(firstAttempt.idempotencyKey == "ag-draft-key-1")
        #expect(firstAttempt.allowWhileActive == true)

        // Double-tap while in flight is rejected
        let doubleTapAttempt = draft.beginSend(eligibility: activeEligibility, keyGenerator: nextKey)
        #expect(doubleTapAttempt == nil)

        // Failed send preserves draft AND exact same idempotencyKey for retry
        draft.finishSend(succeeded: false)
        #expect(draft.text == "Check failing spec")
        #expect(draft.idempotencyKey == "ag-draft-key-1")
        let retryAttemptRaw = draft.beginSend(eligibility: activeEligibility, keyGenerator: nextKey)
        let retryAttempt = try #require(retryAttemptRaw)
        #expect(retryAttempt.idempotencyKey == "ag-draft-key-1")

        // Confirmed success clears draft and key so next message gets a fresh key
        draft.finishSend(succeeded: true)
        #expect(draft.text.isEmpty)
        #expect(draft.idempotencyKey == nil)
        draft.updateDraft("Follow-up prompt", keyGenerator: nextKey)
        #expect(draft.idempotencyKey == "ag-draft-key-2")

        // 3. HTTP round-trip: eligibility, same-ID continue, and separate Handoff endpoint
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let path = request.url?.path ?? ""
            let rawBody = readRequestBody(request) ?? Data()
            let jsonObj = (try? JSONSerialization.jsonObject(with: rawBody)) as? [String: Any] ?? [:]

            if path == "/api/chats/discovered/antigravity/ag-conv-1/eligibility" {
                let body = """
                {
                  "ok": true,
                  "eligible": true,
                  "provider": "antigravity",
                  "conversationId": "ag-conv-1",
                  "rootConversationId": "ag-conv-1",
                  "isInteractive": true,
                  "workspaceUris": ["file:///Users/dev/code/vibemux"],
                  "accountHost": "dev-mac",
                  "runState": "RUN_STATE_IDLE",
                  "turnActive": false,
                  "bridgeMode": "sidecar_socket",
                  "deliveryMechanism": "agentapi_send_message",
                  "attributionMode": "system_message_bridge"
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/chats/discovered/antigravity/ag-conv-1/continue" {
                #expect(jsonObj["idempotencyKey"] as? String == "ag-draft-key-1")
                #expect(jsonObj["text"] as? String == "Ship it")
                let body = """
                {
                  "ok": true,
                  "conversationId": "ag-conv-1",
                  "rootConversationId": "ag-conv-1",
                  "deliveryMechanism": "agentapi_send_message",
                  "attributionMode": "system_message_bridge",
                  "idempotencyKey": "ag-draft-key-1",
                  "deduplicated": false,
                  "queuedWhileActive": false,
                  "sentAt": 1764650099000
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if path == "/api/chats/discovered/antigravity/ag-conv-1/handoff" {
                let snapData = Data(sampleSnapshotJSON.utf8)
                let snap = try JSONDecoder().decode(ControlPlaneSnapshot.self, from: snapData)
                let coordSession = snap.sessions[0]
                let summary = DiscoveredChatSummary(id: "ag-conv-1", source: .antigravity, title: "Ag Chat", updatedAt: 1764650050000)
                let payload = HandoffDiscoveredChatResponse(ok: true, session: coordSession, summary: summary)
                let encoded = try JSONEncoder().encode(payload)
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, encoded)
            }

            throw URLError(.badURL)
        }

        let fetchedEligibility = try await client.fetchAntigravityEligibility(id: "ag-conv-1")
        #expect(fetchedEligibility.eligible == true)
        #expect(fetchedEligibility.workspaceDisplayLabel == "vibemux")

        let continueRes = try await client.continueAntigravityChat(
            id: "ag-conv-1",
            text: "Ship it",
            idempotencyKey: "ag-draft-key-1",
            allowWhileActive: false
        )
        #expect(continueRes.conversationId == "ag-conv-1")
        #expect(continueRes.deliveryMechanism == "agentapi_send_message")
        #expect(continueRes.attributionMode == "system_message_bridge")

        let handoffRes = try await client.handoffDiscoveredChatToCoordinator(source: .antigravity, id: "ag-conv-1")
        #expect(handoffRes.ok == true)
        #expect(handoffRes.summary.id == "ag-conv-1")
    }

    @Test("Automations decode not_installed, scheduler-stopped, and waiting-approval cards, preserve stable Run Now occurrence, and strict-encode Bazel-style trigger IDs")
    @MainActor
    func automationsDecodingStableOccurrenceAndBazelTriggerEncoding() async throws {
        // 1. Decode not_installed honest state
        let notInstalledJSON = #"""
        {
          "ok": true,
          "projectId": "vibemux-demo",
          "projectRoot": "/Users/dev/code/vibemux-demo",
          "smithers": {
            "available": false,
            "status": "not_installed",
            "schedulerRunning": false,
            "reason": "smthrs binary not found in PATH"
          },
          "triggers": [],
          "flows": [],
          "pendingApprovalsCount": 0
        }
        """#
        let notInstalled = try JSONDecoder().decode(AutomationsResponse.self, from: Data(notInstalledJSON.utf8))
        #expect(notInstalled.smithers.available == false)
        #expect(notInstalled.smithers.isNotInstalled == true)
        #expect(notInstalled.smithers.reason == "smthrs binary not found in PATH")
        #expect(notInstalled.triggers.isEmpty)

        // 2. Decode ready + scheduler stopped + waiting-approval card with Bazel-style trigger ID "//:nightly"
        let readyStoppedJSON = #"""
        {
          "ok": true,
          "projectId": "vibemux-demo",
          "projectRoot": "/Users/dev/code/vibemux-demo",
          "smithers": {
            "available": true,
            "status": "ready",
            "version": "1.0.0-rc.23",
            "binaryPath": "/usr/local/bin/smthrs",
            "schedulerRunning": false,
            "schedulerLastTickAt": null
          },
          "triggers": [
            {
              "id": "//:nightly",
              "flowId": "nightly-qa",
              "cron": "0 9 * * *",
              "timezone": "America/Los_Angeles",
              "overlap": "skip",
              "catchUp": "none",
              "maxCatchUp": 1,
              "enabled": true,
              "revision": 2,
              "nextRunAt": 1764752400000,
              "pendingOccurrenceAt": 1764666000000,
              "lastFire": {
                "occurrenceAt": 1764579600000,
                "outcome": "succeeded",
                "runId": "run-42"
              },
              "approvalStatus": "waiting-approval",
              "approvalSummary": "Budget gate: awaiting human approval for $12.00 cap"
            }
          ],
          "flows": [
            { "id": "nightly-qa", "name": "Nightly QA", "path": "flows/nightly-qa.ts" }
          ],
          "pendingApprovalsCount": 1
        }
        """#
        let readyStopped = try JSONDecoder().decode(AutomationsResponse.self, from: Data(readyStoppedJSON.utf8))
        #expect(readyStopped.smithers.available == true)
        #expect(readyStopped.smithers.versionBadgeLabel == "smthrs 1.0.0-rc.23")
        #expect(readyStopped.schedulerRunning == false)
        #expect(readyStopped.pendingApprovalsCount == 1)
        #expect(readyStopped.triggers.count == 1)
        let trig = readyStopped.triggers[0]
        #expect(trig.id == "//:nightly")
        #expect(trig.isQueued == true)
        #expect(trig.isWaitingApproval == true)
        #expect(trig.lastFire?.status == "succeeded")
        #expect(trig.approvalSummary?.contains("Budget gate") == true)

        // 3. Strict RFC-3986 path encoding & triggerId JSON body for "//:nightly" and "//packages/app:nightly" + stable Run Now occurrence across retry
        #expect(DaemonClient.encodeStrictPathSegment("//:nightly") == "%2F%2F%3Anightly")
        #expect(DaemonClient.encodeStrictPathSegment("//packages/app:nightly") == "%2F%2Fpackages%2Fapp%3Anightly")

        let rec = WaveGAutomationRequestRecorder()
        let sessionConfig = URLSessionConfiguration.ephemeral
        sessionConfig.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: sessionConfig
        )

        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let urlStr = request.url?.absoluteString ?? ""
            let rawBody = readRequestBody(request) ?? Data()
            let jsonObj = (try? JSONSerialization.jsonObject(with: rawBody)) as? [String: Any] ?? [:]
            rec.record(url: urlStr, body: jsonObj)

            if urlStr.contains("/api/automations?") {
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(readyStoppedJSON.utf8))
            }

            if urlStr.hasSuffix("/pause") || urlStr.hasSuffix("/resume") {
                let body = #"{"ok":true,"projectId":"vibemux-demo"}"#
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            if urlStr.hasSuffix("/fire") {
                if rec.consumeFailFirstFire() {
                    let errBody = #"{"error":"Temporary daemon timeout","code":"TIMEOUT"}"#
                    let resp = HTTPURLResponse(url: request.url!, statusCode: 503, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                    return (resp, Data(errBody.utf8))
                }
                let occ = (jsonObj["occurrence"] as? NSNumber)?.int64Value ?? 0
                let tid = jsonObj["triggerId"] as? String ?? "//:nightly"
                let body = """
                {
                  "ok": true,
                  "triggerId": "\(tid)",
                  "occurrence": \(occ),
                  "queued": true,
                  "idempotencyKey": "idem-\(occ)",
                  "schedulerRunning": false
                }
                """
                let resp = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
                return (resp, Data(body.utf8))
            }

            throw URLError(.badURL)
        }

        // Verify pause & resume for "//:nightly" encode path strictly without splitting AND include triggerId in JSON body
        _ = try await client.pauseAutomation(projectId: "vibemux-demo", id: "//:nightly")
        _ = try await client.resumeAutomation(projectId: "vibemux-demo", id: "//:nightly")
        let initialUrls = rec.snapshotUrls()
        let initialBodies = rec.snapshotBodies()
        #expect(initialUrls[0].hasSuffix("/api/automations/%2F%2F%3Anightly/pause"))
        #expect(initialBodies[0]["triggerId"] as? String == "//:nightly")
        #expect(initialBodies[0]["projectId"] as? String == "vibemux-demo")
        #expect(initialUrls[1].hasSuffix("/api/automations/%2F%2F%3Anightly/resume"))
        #expect(initialBodies[1]["triggerId"] as? String == "//:nightly")

        // Verify store.fireAutomation keeps ONE stable occurrence across retry after failure, clears on success, and encodes "//packages/app:nightly"
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client
        )
        var clockMs: Int64 = 1_764_700_000_000
        let firstFailed = await store.fireAutomation(projectId: "vibemux-demo", id: "//packages/app:nightly", nowMs: { clockMs })
        #expect(firstFailed == nil)
        #expect(store.automationRunNowTracker.hasPendingRetry(projectId: "vibemux-demo", triggerId: "//packages/app:nightly") == true)

        // Advance clock by 5 seconds before retry — retry MUST still send the ORIGINAL occurrence!
        clockMs += 5_000
        let retrySucceeded = await store.fireAutomation(projectId: "vibemux-demo", id: "//packages/app:nightly", nowMs: { clockMs })
        #expect(retrySucceeded?.occurrence == 1_764_700_000_000)
        #expect(retrySucceeded?.schedulerRunning == false)
        #expect(store.banner?.message.contains("Queued (scheduler stopped)") == true)
        #expect(store.automationRunNowTracker.hasPendingRetry(projectId: "vibemux-demo", triggerId: "//packages/app:nightly") == false)

        // Verify encoded URL for "//packages/app:nightly"
        let fireUrls = rec.snapshotUrls().filter { $0.hasSuffix("/fire") }
        #expect(fireUrls.count == 2)
        #expect(fireUrls[0].hasSuffix("/api/automations/%2F%2Fpackages%2Fapp%3Anightly/fire"))
        #expect(fireUrls[1].hasSuffix("/api/automations/%2F%2Fpackages%2Fapp%3Anightly/fire"))

        let fireBodies = rec.snapshotBodies().filter { $0["occurrence"] != nil }
        #expect((fireBodies[0]["occurrence"] as? NSNumber)?.int64Value == 1_764_700_000_000)
        #expect((fireBodies[1]["occurrence"] as? NSNumber)?.int64Value == 1_764_700_000_000)
        #expect(fireBodies[0]["triggerId"] as? String == "//packages/app:nightly")

        // Next fresh gesture after success gets a brand new occurrence timestamp
        clockMs += 5_000
        let freshRun = await store.fireAutomation(projectId: "vibemux-demo", id: "//packages/app:nightly", nowMs: { clockMs })
        #expect(freshRun?.occurrence == 1_764_700_010_000)
        store.stop()
    }
}

extension VibemuxKitTests {
    @MainActor
    @Test("A fusion review retries once with the original diff and gesture across a relaunch, and obtains both panel answers and the synthesis")
    func fusionReviewRetryAndResults() async throws {
        let rec = WaveGAutomationRequestRecorder()
        let suite = "fusion.tests." + UUID().uuidString
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let context = FusionContext(endpoint: "http://127.0.0.1:4390", projectId: "example", scope: .staged)
        let client = DaemonClient(config: .init(baseURL: context.endpoint), sessionConfiguration: network)
        let overview = """
        {"projectId":"example","fusion":{"available":true,"status":"ready","providers":[
          {"provider":"claude-code","installed":true,"authenticated":true},
          {"provider":"codex","installed":true,"authenticated":true}]},
         "diffPreview":{"scope":"staged","hasDiff":true,"diffHash":"abc","summary":"1 file","files":["a"],"truncated":false},"runs":[]}
        """
        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let url = try #require(request.url)
            let method = request.httpMethod
            let response = { (status: Int, body: String) in
                (HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            if method == "GET", url.path == "/api/automations/fusions" {
                #expect(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "scope", value: "staged")) == true)
                return response(200, overview)
            }
            let key: String
            let status: String
            if method == "POST", url.path == "/api/automations/fusions" {
                let body = try #require(try JSONSerialization.jsonObject(with: readRequestBody(request) ?? Data()) as? [String: Any])
                rec.record(url: url.absoluteString, body: body)
                key = try #require(body["idempotencyKey"] as? String)
                #expect(body["projectId"] as? String == "example")
                #expect(body["diffHash"] as? String == "abc")
                #expect(body["scope"] as? String == "staged")
                if rec.consumeFailFirstFire() { throw URLError(.timedOut) }
                status = "running"
            } else {
                #expect(method == "GET")
                #expect(url.path == "/api/automations/fusions/fusion-id")
                #expect(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "projectId", value: "example")) == true)
                key = try #require(rec.snapshotBodies().last?["idempotencyKey"] as? String)
                status = "completed"
            }
            let done = status == "completed"
            let run = """
            {"run":{"id":"fusion-id","projectId":"example","scope":"staged","diffHash":"abc","diffSummary":"1 file","idempotencyKey":"\(key)",
                    "createdAt":20,"updatedAt":\(done ? 21 : 20),"status":"\(status)","panelists":[
                    {"model":"claude-code","status":"\(status)","answer":"\(done ? "Claude finding" : "")"},
                    {"model":"codex","status":"\(status)","answer":"\(done ? "Codex finding" : "")"}],
                    "judge":{"model":"claude-code","status":"\(status)","synthesis":"\(done ? "Combined review" : "")"}}}
            """
            return response(status == "running" ? 202 : 200, run)
        }
        let first = FusionReviewModel(context: context, client: client, defaults: defaults)
        await first.refresh()
        #expect(first.canStart)
        await first.start()
        #expect(first.startError != nil)
        let second = FusionReviewModel(context: context, client: client, defaults: defaults)
        await second.refresh()
        await second.start()
        #expect(second.selected?.status == .running)
        #expect(!second.canStart)
        let keys = rec.snapshotBodies().compactMap { $0["idempotencyKey"] as? String }
        #expect(keys.count == 2 && Set(keys).count == 1)
        await second.pollRunning()
        #expect(second.selected?.status == .completed)
        #expect(second.selected?.panelists.map(\.answer) == ["Claude finding", "Codex finding"])
        #expect(second.selected?.judge.synthesis == "Combined review")
        #expect(defaults.string(forKey: context.intentSlot(diffHash: "abc")) == nil)
        #expect(second.canStart)

        let signedOut = try JSONDecoder().decode(FusionOverview.self, from: Data(
            overview.replacingOccurrences(of: #""provider":"claude-code","installed":true,"authenticated":true"#,
                                         with: #""provider":"claude-code","installed":true,"authenticated":false"#).utf8
        ))
        #expect(!signedOut.fusion.ready)
        #expect(signedOut.fusion.providers.map(\.state.label) == ["Signed out", "Signed in"])
        let unverified = try JSONDecoder().decode(FusionProviderAuth.self, from: Data(
            #"{"provider":"claude-code","installed":true,"authenticated":false,"authState":"unknown"}"#.utf8
        ))
        #expect(unverified.state == .unknown)
    }
}

extension VibemuxKitTests {
    @Test("Model connection edits preserve, replace, or clear the write-only key and enforce its intended destination")
    func modelConnectionCredentials() throws {
        let host = "https://daemon.example.test"
        let lanDaemon = "http://192.168.0.10:4390"
        let example = ModelConnection(id: "one", name: "Example", baseUrl: "https://model.example.test/v1",
                                      modelId: "local-mini", hasApiKey: true)
        var draft = ModelConnectionDraft(example)
        #expect(draft.apiKey.isEmpty)
        #expect(draft.mutation.apiKey == nil)
        #expect(draft.validationMessage(daemonURL: lanDaemon) == nil)
        draft.baseUrl = "https://other.example.test/v1"
        #expect(draft.validationMessage(daemonURL: host) != nil)
        draft.apiKey = "unit-test-placeholder"
        #expect(draft.validationMessage(daemonURL: host) == nil)
        #expect(draft.validationMessage(daemonURL: lanDaemon) != nil)
        draft.baseUrl = "http://192.168.0.12:8000/v1"
        #expect(draft.validationMessage(daemonURL: host) != nil)
        draft.baseUrl = "http://127.0.0.2:1234/v1"
        #expect(draft.validationMessage(daemonURL: host) == nil)
        draft.baseUrl = "http://[::1]:1234/v1"
        #expect(draft.validationMessage(daemonURL: host) == nil)
        draft.removeKey = true
        draft.baseUrl = "http://192.168.0.12:8000/v1"
        #expect(draft.mutation.apiKey == "")
        #expect(draft.validationMessage(daemonURL: lanDaemon) == nil)
    }

    @Test("Keyless model CRUD, exact model discovery and OpenCode project and child launches use the configured daemon")
    func modelConnectionsAndOpenCode() async throws {
        let host = "http://192.168.0.10:4390"
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(config: .init(baseURL: host), sessionConfiguration: network)
        let returned = #"{"id":"test-lan","name":"LAN","baseUrl":"http://192.168.0.12:8000/v1","modelId":"local-mini","hasApiKey":false}"#
        let sample = try #require(try JSONSerialization.jsonObject(with: Data(sampleSnapshotJSON.utf8)) as? [String:Any])
        let project = try #require((sample["projects"] as? [[String:Any]])?.first)
        var session = try #require((sample["sessions"] as? [[String:Any]])?.first)
        session["harness"] = "opencode"
        session["modelConnectionId"] = "test-lan"
        let projectResponse = try JSONSerialization.data(withJSONObject: ["project":project,"rootSession":session])
        let sessionResponse = try JSONSerialization.data(withJSONObject: ["session":session])
        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let url = try #require(request.url)
            let body = try (readRequestBody(request).map { try JSONSerialization.jsonObject(with: $0) } as? [String:Any]) ?? [:]
            let data: Data
            switch (request.httpMethod, url.path) {
            case ("GET", "/api/model-connections"):
                data = Data("{\"connections\":[\(returned)]}".utf8)
            case ("POST","/api/model-connections"), ("PATCH","/api/model-connections/test-lan"):
                #expect(body["modelId"] as? String == "local-mini")
                #expect(body["baseUrl"] as? String == "http://192.168.0.12:8000/v1")
                #expect(body["apiKey"] == nil)
                data = Data("{\"connection\":\(returned)}".utf8)
            case ("POST","/api/model-connections/test-lan/test"):
                data = Data(#"{"ok":true,"modelId":"local-mini"}"#.utf8)
            case ("DELETE","/api/model-connections/test-lan"):
                data = Data(#"{"ok":true}"#.utf8)
            case ("POST","/api/projects"), ("POST","/api/sessions"):
                #expect(body["modelConnectionId"] as? String == "test-lan")
                #expect(body["harness"] as? String == "opencode")
                #expect(body["apiKey"] == nil)
                data = url.path == "/api/projects" ? projectResponse : sessionResponse
            default: throw URLError(.badURL)
            }
            return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
        }
        var draft = ModelConnectionDraft()
        draft.name = "LAN"
        draft.baseUrl = "http://192.168.0.12:8000/v1"
        draft.modelId = "local-mini"
        let created = try await client.saveModelConnection(draft, host: host)
        #expect(!created.hasApiKey)
        #expect(try await client.fetchModelConnections() == [created])
        let edited = try await client.saveModelConnection(ModelConnectionDraft(created), host: host)
        try await client.checkModelConnection(edited, host: host)
        let root = try await client.registerProject(name: "fixture", rootPath: "/fixture", harness: .opencode, modelConnectionId: edited.id)
        #expect(root.rootSession.modelConnectionId == edited.id)
        let child = try await client.spawnSession(projectId: root.project.id, harness: .opencode, modelConnectionId: edited.id)
        #expect(child.harness == .opencode)
        #expect(child.modelConnectionId == edited.id)
        try await client.deleteModelConnection(edited.id, host: host)
    }
}

// MARK: - Milestone 1: Same-Owner iCloud Bootstrap, Revocable Grants & Window Glass Tests

extension VibemuxKitTests {
    @Test("CloudBootstrapStore enforces signing gate, opt-in gate, secret allowlist, and local-only P-256 identity")
    func cloudBootstrapSigningGateAndInvariants() throws {
        // 1. Explicit signing & shared keychain access group gate (Codex finding)
        let adHocSnapshot = CloudPairingSigningSnapshot(
            teamIdentifier: nil,
            applicationIdentifier: nil,
            keychainAccessGroups: [],
            isAdHocSigned: true
        )
        let adHocCap = CloudPairingSigningProbe.evaluate(adHocSnapshot)
        #expect(!adHocCap.isReady)
        #expect(adHocCap.unavailableReason == CloudPairingCapability.adHocOrMismatchedReason)
        #expect(adHocCap.unavailableReason?.contains("QR pairing remains available") == true)

        let missingGroupCap = CloudPairingSigningProbe.evaluate(CloudPairingSigningSnapshot(
            teamIdentifier: "ABCDE12345",
            applicationIdentifier: "ABCDE12345.dev.vibemux.mac",
            keychainAccessGroups: [],
            isAdHocSigned: false
        ))
        #expect(!missingGroupCap.isReady)

        let mismatchedTeamGroupCap = CloudPairingSigningProbe.evaluate(CloudPairingSigningSnapshot(
            teamIdentifier: "ABCDE12345",
            applicationIdentifier: "ABCDE12345.dev.vibemux.mac",
            keychainAccessGroups: ["ZZZZZ99999.dev.vibemux.shared"],
            isAdHocSigned: false
        ))
        #expect(!mismatchedTeamGroupCap.isReady)

        let readyCap = CloudPairingSigningProbe.evaluate(CloudPairingSigningSnapshot(
            teamIdentifier: "ABCDE12345",
            applicationIdentifier: "ABCDE12345.dev.vibemux.mac",
            keychainAccessGroups: ["ABCDE12345.dev.vibemux.shared"],
            isAdHocSigned: false
        ))
        #expect(readyCap == .ready(accessGroup: "ABCDE12345.dev.vibemux.shared"))

        // 2. Explicit distinction between live iCloud Keychain backing and in-memory mock backing
        let liveBacking = AppleSynchronizableKeychainBacking()
        let mockBacking = InMemoryCloudKeychainMock()
        let localKeyBacking = InMemoryLocalDeviceKeyBacking()
        #expect(liveBacking.backingKind == .liveAppleCloudKeychain)
        #expect(mockBacking.backingKind == .inMemoryTestMock)

        let suiteName = "dev.vibemux.tests.bootstrap.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }

        // Ad-hoc build rejects publish even if opted in
        let adHocStore = CloudBootstrapStore(
            probe: CloudPairingSigningProbe { adHocSnapshot },
            backing: mockBacking,
            localKeyBacking: localKeyBacking,
            defaults: defaults
        )
        #expect(!adHocStore.isOptedIn) // OFF by default!
        adHocStore.isOptedIn = true
        let validRecord = CloudBootstrapRecord(
            hostId: "host-studio-1",
            hostName: "Studio Mac",
            endpoints: ["https://studio.example.test:4390"],
            bootstrapSecret: "vbm_boot_0123456789abcdef0123456789abcdef",
            rotatedAt: 1_764_650_000_000,
            expiresAt: 1_964_650_000_000
        )
        #expect(throws: CloudBootstrapError.capabilityUnavailable(CloudPairingCapability.adHocOrMismatchedReason)) {
            try adHocStore.publishBootstrapRecord(validRecord)
        }
        #expect(mockBacking.allStoredKeys().isEmpty)

        // Ready signed build enforces opt-in gate first, then strict secret allowlist
        defaults.removePersistentDomain(forName: suiteName)
        let readyStore = CloudBootstrapStore(
            probe: CloudPairingSigningProbe {
                CloudPairingSigningSnapshot(
                    teamIdentifier: "ABCDE12345",
                    applicationIdentifier: "ABCDE12345.dev.vibemux.mac",
                    keychainAccessGroups: ["ABCDE12345.dev.vibemux.shared"],
                    isAdHocSigned: false
                )
            },
            backing: mockBacking,
            localKeyBacking: localKeyBacking,
            defaults: defaults
        )
        #expect(!readyStore.isOptedIn)
        #expect(throws: CloudBootstrapError.optInRequired) {
            try readyStore.publishBootstrapRecord(validRecord)
        }

        readyStore.isOptedIn = true

        // Hard Security Invariant: reject provider keys, admin tokens, and per-device tokens
        let forbiddenSecrets = [
            "sk-ant-api03-1234567890abcdef1234567890",
            "sk-proj-1234567890abcdef1234567890",
            "vbm_dev_0123456789abcdef0123456789abcdef",
            "vbm_admin_0123456789abcdef0123456789abcdef",
            "raw-host-admin-token-0123456789abcdef",
        ]
        for secret in forbiddenSecrets {
            let bad = CloudBootstrapRecord(
                hostId: "host-studio-1",
                hostName: "Studio Mac",
                endpoints: ["https://studio.example.test:4390"],
                bootstrapSecret: secret,
                rotatedAt: 1_764_650_000_000,
                expiresAt: nil
            )
            #expect(throws: CloudBootstrapError.invalidBootstrapSecret) {
                try readyStore.publishBootstrapRecord(bad)
            }
        }
        #expect(mockBacking.allStoredKeys().isEmpty)

        // Publish valid bootstrap record and verify round-trip + expiration filtering
        try readyStore.publishBootstrapRecord(validRecord)
        let readBack = try readyStore.readSyncedBootstrapRecord(nowMs: 1_764_650_001_000)
        #expect(readBack == validRecord)
        let expiredRead = try readyStore.readSyncedBootstrapRecord(nowMs: 1_964_650_001_000)
        #expect(expiredRead == nil)

        // Device-local P-256 identity key stays ONLY in localKeyBacking (never touches iCloud mockBacking)
        let keyCountBefore = mockBacking.allStoredKeys().count
        let id1 = readyStore.loadOrCreateDeviceLocalIdentity()
        let id2 = readyStore.loadOrCreateDeviceLocalIdentity()
        #expect(id1 == id2)
        #expect(id1.keyFingerprint.split(separator: "-").count == 4)
        #expect(mockBacking.allStoredKeys().count == keyCountBefore)

        // #251 Precision Transport Security: NEVER trust raw CGNAT 100.64.x.x or ULA fd7a:... client-side!
        #expect(BootstrapTransportSecurity.classify(baseURL: "https://studio.example.test:4390") == .tls)
        #expect(BootstrapTransportSecurity.classify(baseURL: "http://127.0.0.1:4390") == .loopback)
        #expect(BootstrapTransportSecurity.classify(baseURL: "http://[::1]:4390") == .loopback)
        #expect(BootstrapTransportSecurity.classify(baseURL: "http://100.64.0.42:4390") == .unverified)
        #expect(BootstrapTransportSecurity.classify(baseURL: "http://[fd7a:115c:a1e0::1]:4390") == .unverified)
        #expect(BootstrapTransportSecurity.classify(baseURL: "http://192.168.1.50:4390") == .unverified)
    }

    @Test("Revocable grant approval, revocation invalidating bootstrap, Watch-only 403 scope, admin 403, and 426 transport")
    @MainActor
    func cloudBootstrapApprovalRevocationScopeAndTransportHTTPFlow() async throws {
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "admin-test-token"),
            sessionConfiguration: network
        )

        final class FlowState: @unchecked Sendable {
            let lock = NSLock()
            var bootstrapEnabled = true
            var approved = false
            var claimed = false
            var revoked = false
        }
        let state = FlowState()

        MockURLProtocol.setSendableHandler { (request: URLRequest) throws -> (HTTPURLResponse, Data) in
            let url = try #require(request.url)
            let method = request.httpMethod ?? "GET"
            let auth = request.value(forHTTPHeaderField: "Authorization") ?? ""
            let isDeviceToken = auth == "Bearer vbm_dev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

            // Cleartext non-loopback non-Tailscale redeem/claim -> 426 PROTECTED_TRANSPORT_REQUIRED
            if url.host == "192.168.1.99" || url.host == "100.64.0.99" {
                let err = Data(#"{"ok":false,"code":"PROTECTED_TRANSPORT_REQUIRED","error":"Protected transport required"}"#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 426, httpVersion: nil, headerFields: nil)!, err)
            }

            switch (method, url.path) {
            case ("POST", "/api/pair/bootstrap/redeem"):
                state.lock.lock()
                let enabled = state.bootstrapEnabled
                state.lock.unlock()
                if !enabled {
                    let err = Data(#"{"ok":false,"code":"BOOTSTRAP_DISABLED","error":"Bootstrap secret revoked"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 401, httpVersion: nil, headerFields: nil)!, err)
                }
                let payload = Data(#"""
                {
                  "ok": true,
                  "status": "pending_approval",
                  "enrollmentId": "enr_101",
                  "approvalCode": "482913",
                  "claimSecret": "vbm_claim_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                  "deviceKeyFingerprint": "A1B2-C3D4-E5F6-0708",
                  "requestedScopes": ["read", "glass:watch"],
                  "expiresAt": 1999999999000,
                  "hostId": "host-1",
                  "hostName": "Mac Studio",
                  "transportSecurity": "loopback"
                }
                """#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 202, httpVersion: nil, headerFields: nil)!, payload)

            case ("POST", "/api/pair/enrollments/enr_101/approve"):
                if isDeviceToken {
                    let err = Data(#"{"ok":false,"code":"ADMIN_REQUIRED","error":"Admin token required"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, err)
                }
                state.lock.lock()
                state.approved = true
                state.lock.unlock()
                let payload = Data(#"""
                {
                  "ok": true,
                  "enrollment": {
                    "enrollmentId": "enr_101",
                    "deviceId": "dev-phone-1",
                    "deviceLabel": "iPhone Companion",
                    "deviceKeyFingerprint": "A1B2-C3D4-E5F6-0708",
                    "approvalCode": "482913",
                    "requestedScopes": ["read", "glass:watch"],
                    "approvedScopes": ["read", "glass:watch"],
                    "status": "approved",
                    "createdAt": 1764650000000,
                    "expiresAt": 1999999999000
                  },
                  "grant": {
                    "grantId": "gr_phone_1",
                    "deviceId": "dev-phone-1",
                    "deviceLabel": "iPhone Companion",
                    "scopes": ["read", "glass:watch"],
                    "source": "bootstrap",
                    "createdAt": 1764650000000,
                    "active": true
                  }
                }
                """#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, payload)

            case ("POST", "/api/pair/enrollments/enr_101/claim"):
                state.lock.lock()
                let isApproved = state.approved
                let alreadyClaimed = state.claimed
                if isApproved && !alreadyClaimed { state.claimed = true }
                state.lock.unlock()
                if !isApproved {
                    let pending = Data(#"{"ok":true,"status":"pending_approval","enrollmentId":"enr_101","approvalCode":"482913","expiresAt":1999999999000,"transportSecurity":"loopback"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, pending)
                }
                if alreadyClaimed {
                    let err = Data(#"{"ok":false,"code":"ENROLLMENT_ALREADY_CLAIMED","error":"Already claimed"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 409, httpVersion: nil, headerFields: nil)!, err)
                }
                let approvedPayload = Data(#"""
                {
                  "ok": true,
                  "status": "approved",
                  "grant": {
                    "grantId": "gr_phone_1",
                    "deviceId": "dev-phone-1",
                    "deviceLabel": "iPhone Companion",
                    "scopes": ["read", "glass:watch"],
                    "source": "bootstrap",
                    "createdAt": 1764650000000,
                    "active": true
                  },
                  "deviceToken": "vbm_dev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                  "hostId": "host-1",
                  "hostName": "Mac Studio",
                  "transportSecurity": "loopback"
                }
                """#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 201, httpVersion: nil, headerFields: nil)!, approvedPayload)

            case ("POST", "/api/window-glass/sessions/wg-1/control/takeover"),
                 ("POST", "/api/window-glass/sessions/wg-1/input"):
                let err = Data(#"{"ok":false,"code":"INSUFFICIENT_SCOPE","error":"glass:control scope required"}"#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, err)

            case ("POST", "/api/pair/bootstrap/enable"), ("GET", "/api/pair/enrollments"):
                if isDeviceToken {
                    let err = Data(#"{"ok":false,"code":"ADMIN_REQUIRED","error":"Admin token required"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, err)
                }
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true,"enrollments":[]}"#.utf8))

            case ("DELETE", "/api/pair/grants/gr_phone_1"):
                if isDeviceToken {
                    let err = Data(#"{"ok":false,"code":"ADMIN_REQUIRED","error":"Admin token required"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, err)
                }
                state.lock.lock()
                state.revoked = true
                state.bootstrapEnabled = false
                state.lock.unlock()
                let payload = Data(#"""
                {
                  "ok": true,
                  "grant": {
                    "grantId": "gr_phone_1",
                    "deviceId": "dev-phone-1",
                    "deviceLabel": "iPhone Companion",
                    "scopes": ["read", "glass:watch"],
                    "source": "bootstrap",
                    "createdAt": 1764650000000,
                    "revokedAt": 1764650100000,
                    "active": false
                  },
                  "revokedGlassSessions": ["wg-1"],
                  "bootstrapInvalidated": true
                }
                """#.utf8)
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, payload)

            case ("GET", "/api/pair/grants"):
                if isDeviceToken {
                    let err = Data(#"{"ok":false,"code":"ADMIN_REQUIRED","error":"Admin token required"}"#.utf8)
                    return (HTTPURLResponse(url: url, statusCode: 403, httpVersion: nil, headerFields: nil)!, err)
                }
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true,"grants":[]}"#.utf8))

            case ("GET", "/api/pair/bootstrap/status"):
                return (HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":true,"enabled":false,"hostId":"host-1","hostName":"Mac Studio","endpoints":["http://127.0.0.1:4390"],"rotatedAt":null,"expiresAt":null,"redemptionsCount":1,"activeGrantCount":0,"pendingEnrollmentCount":0}"#.utf8))

            default:
                return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data(#"{"ok":false,"error":"Not found"}"#.utf8))
            }
        }

        let suiteName = "dev.vibemux.tests.flow.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suiteName))
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let mockCloud = InMemoryCloudKeychainMock()
        let mockLocalKey = InMemoryLocalDeviceKeyBacking()
        let bootstrapStore = CloudBootstrapStore(
            probe: CloudPairingSigningProbe {
                CloudPairingSigningSnapshot(
                    teamIdentifier: "ABCDE12345",
                    applicationIdentifier: "ABCDE12345.dev.vibemux.mac",
                    keychainAccessGroups: ["ABCDE12345.dev.vibemux.shared"],
                    isAdHocSigned: false
                )
            },
            backing: mockCloud,
            localKeyBacking: mockLocalKey,
            defaults: defaults
        )
        bootstrapStore.isOptedIn = true
        try bootstrapStore.publishBootstrapRecord(CloudBootstrapRecord(
            hostId: "host-1",
            hostName: "Mac Studio",
            endpoints: ["http://127.0.0.1:4390"],
            bootstrapSecret: "vbm_boot_0123456789abcdef0123456789abcdef",
            rotatedAt: 1_764_650_000_000,
            expiresAt: nil
        ))

        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "admin-test-token"),
            client: client,
            defaults: defaults,
            cloudBootstrapStore: bootstrapStore
        )

        // (c) Cleartext non-loopback LAN HTTP and unverified CGNAT return 426 PROTECTED_TRANSPORT_REQUIRED
        do {
            _ = try await client.redeemBootstrap(
                baseURL: "http://192.168.1.99:4390",
                bootstrapSecret: "vbm_boot_0123456789abcdef0123456789abcdef",
                deviceId: "dev-phone-1",
                deviceLabel: "iPhone",
                devicePublicKey: "test-public-key-1234567890"
            )
            Issue.record("Expected 426 PROTECTED_TRANSPORT_REQUIRED on cleartext LAN HTTP")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 426)
            #expect(err.errorCode == "PROTECTED_TRANSPORT_REQUIRED")
        }

        // (a) Redeem creates pending approval (202), NEVER silently mints a token!
        let redeemRes = await store.redeemBootstrap(startPolling: false)
        let pending = try redeemRes.get()
        #expect(pending.status == "pending_approval")
        #expect(pending.approvalCode == "482913")
        #expect(store.activePendingBootstrapEnrollment?.approvalCode == "482913")

        // Claim while pending returns pending_approval without a token
        let pendingClaim = try await store.claimPendingEnrollmentOnce(persistLocalToken: false).get()
        #expect(!pendingClaim.isApproved)
        #expect(pendingClaim.deviceToken == nil)

        // Mac admin approves with Watch-only scope, then one-time claim mints vbm_dev_*
        _ = try await client.approveEnrollment(enrollmentId: "enr_101", scopes: DeviceGrantScope.defaultWatchOnlyScopes)
        let approvedClaim = try await store.claimPendingEnrollmentOnce(persistLocalToken: false).get()
        #expect(approvedClaim.isApproved)
        #expect(approvedClaim.deviceToken == "vbm_dev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")

        // (b) Watch-only device grant gets 403 INSUFFICIENT_SCOPE on takeover & input
        let phoneClient = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_dev_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
            sessionConfiguration: network
        )
        do {
            _ = try await phoneClient.takeOverWindowGlass(
                sessionId: "wg-1",
                clientId: "ios-1",
                label: "iPhone",
                expectedWindowId: "w-1",
                expectedWindowInstanceId: "inst-1",
                expectedOwnerPid: 123
            )
            Issue.record("Expected 403 INSUFFICIENT_SCOPE for glass:watch-only grant")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 403)
            #expect(err.errorCode == "INSUFFICIENT_SCOPE")
        }

        // (d) Phone grant gets 403 ADMIN_REQUIRED on admin/enrollment/grants endpoints (#257)
        do {
            _ = try await phoneClient.enableBootstrap(ttlHours: 24, rotate: true)
            Issue.record("Expected 403 ADMIN_REQUIRED for device grant")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 403)
            #expect(err.errorCode == "ADMIN_REQUIRED")
        }
        do {
            _ = try await phoneClient.fetchDeviceGrants()
            Issue.record("Expected 403 ADMIN_REQUIRED on GET /api/pair/grants for device grant")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 403)
            #expect(err.errorCode == "ADMIN_REQUIRED")
        }

        // (e) Admin revoking grant invalidates active bootstrap secret & clears local synced record so revoked device cannot silently re-enroll
        let adminClient = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "admin-test-token"),
            sessionConfiguration: network
        )
        let adminStore = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "admin-test-token"),
            client: adminClient,
            defaults: defaults,
            cloudBootstrapStore: bootstrapStore
        )
        let revokedOk = await adminStore.revokeDeviceGrant(grantId: "gr_phone_1")
        #expect(revokedOk)
        #expect(!adminStore.cloudBootstrapOptIn)
        #expect(try bootstrapStore.readSyncedBootstrapRecord() == nil)

        // Attempting to redeem the invalidated bootstrap secret fails closed (401)
        do {
            _ = try await adminClient.redeemBootstrap(
                baseURL: "http://127.0.0.1:4390",
                bootstrapSecret: "vbm_boot_0123456789abcdef0123456789abcdef",
                deviceId: "dev-phone-spoofed",
                deviceLabel: "Revoked Phone Retry",
                devicePublicKey: "spoofed-pub-key-1234567890"
            )
            Issue.record("Expected 401 after grant revocation invalidated bootstrap secret")
        } catch let err as DaemonClientError {
            #expect(err.httpStatus == 401)
        }
    }

    @Test("GlassBinaryFrameCodec 48-byte VGLS round-trip, chunked stream parsing, and WindowGlassAccessGuard fail-closed rules")
    func windowGlassBinaryCodecAndAccessGuard() throws {
        // 1. 48-byte VGLS binary packet round-trip + incremental chunked stream framing
        let payloadA = Data([0x00, 0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x28])
        let headerA = GlassFrameHeader(
            flags: [.codecConfig],
            codec: .h264,
            frameSeq: 1,
            echoInputSeq: 0,
            captureMs: 1_764_650_123_456,
            encodeUs: 1_450,
            serverRelayUs: 210,
            widthPx: 960,
            heightPx: 600,
            payloadLen: UInt32(payloadA.count),
            controlEpoch: 3
        )
        let encodedA = try GlassBinaryFrameCodec.encode(GlassFramePacket(header: headerA, payload: payloadA))
        #expect(encodedA.count == 48 + payloadA.count)
        #expect(Array(encodedA.prefix(4)) == GlassFrameHeader.magicBytes)
        let decodedA = try GlassBinaryFrameCodec.decode(encodedA)
        #expect(decodedA.header == headerA)
        #expect(decodedA.payload == payloadA)

        let payloadB = Data([0x00, 0x00, 0x00, 0x01, 0x26, 0x01, 0xAF, 0x99, 0x10])
        let headerB = GlassFrameHeader(
            flags: [.keyframe],
            codec: .hevc,
            frameSeq: 2,
            echoInputSeq: 7,
            captureMs: 1_764_650_123_500,
            encodeUs: 2_100,
            serverRelayUs: 180,
            widthPx: 960,
            heightPx: 600,
            payloadLen: UInt32(payloadB.count),
            controlEpoch: 3
        )
        let encodedB = try GlassBinaryFrameCodec.encode(GlassFramePacket(header: headerB, payload: payloadB))

        // Feed combined packets split across odd byte boundaries
        var combined = Data()
        combined.append(encodedA)
        combined.append(encodedB)
        var parser = GlassBinaryStreamParser()
        var parsed: [GlassFramePacket] = []
        var offset = 0
        while offset < combined.count {
            let end = min(offset + 13, combined.count)
            parsed.append(contentsOf: try parser.append(Data(combined[offset ..< end])))
            offset = end
        }
        #expect(parsed.count == 2)
        #expect(parsed[0] == decodedA)
        #expect(parsed[1].header == headerB)
        #expect(parsed[1].payload == payloadB)

        // 2. WindowGlassAccessGuard fail-closed security matrix
        let guardEngine = WindowGlassAccessGuard()
        let baseWindow = GlassWindowIdentity(
            windowId: "win-42",
            windowInstanceId: "inst-uuid-alpha",
            ownerPid: 5510,
            appBundleId: "dev.vibemux.mac",
            title: "Synthetic Studio",
            sourceKind: .syntheticInApp,
            widthPx: 960,
            heightPx: 600,
            focused: true,
            secureInputActive: false,
            screenLocked: false
        )
        let controlledSession = GlassSessionState(
            sessionId: "wg-session-1",
            window: baseWindow,
            status: .controlled,
            epoch: 5,
            controllerClientId: "ios-abcd1234",
            controllerLabel: "iPhone"
        )
        let validRequest = WindowGlassControlRequest(
            clientId: "ios-abcd1234",
            controlEpoch: 5,
            expectedWindowId: "win-42",
            expectedWindowInstanceId: "inst-uuid-alpha",
            expectedOwnerPid: 5510
        )
        #expect(guardEngine.validateInput(session: controlledSession, request: validRequest) == .allowed)

        // PID-only match with WRONG windowInstanceId MUST fail closed!
        let pidOnlySpoof = WindowGlassControlRequest(
            clientId: "ios-abcd1234",
            controlEpoch: 5,
            expectedWindowId: "win-42",
            expectedWindowInstanceId: "inst-uuid-DIFFERENT",
            expectedOwnerPid: 5510
        )
        #expect(guardEngine.validateInput(session: controlledSession, request: pidOnlySpoof) == .denied(.windowIdentityMismatch))

        // Focus loss MUST fail closed!
        let unfocusedWindow = GlassWindowIdentity(
            windowId: baseWindow.windowId,
            windowInstanceId: baseWindow.windowInstanceId,
            ownerPid: baseWindow.ownerPid,
            appBundleId: baseWindow.appBundleId,
            title: baseWindow.title,
            sourceKind: .syntheticInApp,
            widthPx: 960,
            heightPx: 600,
            focused: false
        )
        let unfocusedSession = GlassSessionState(
            sessionId: "wg-session-1",
            window: unfocusedWindow,
            status: .controlled,
            epoch: 5,
            controllerClientId: "ios-abcd1234"
        )
        #expect(guardEngine.validateInput(session: unfocusedSession, request: validRequest) == .denied(.windowNotFocused))

        // Secure Input active MUST fail closed!
        #expect(guardEngine.validateInput(session: controlledSession, request: validRequest, systemSecureInputActive: true) == .denied(.secureInputActive))

        // Screen lock MUST fail closed!
        #expect(guardEngine.validateInput(session: controlledSession, request: validRequest, systemScreenLocked: true) == .denied(.screenLocked))

        // Stale controlEpoch MUST fail closed!
        let staleEpochReq = WindowGlassControlRequest(
            clientId: "ios-abcd1234",
            controlEpoch: 4,
            expectedWindowId: "win-42",
            expectedWindowInstanceId: "inst-uuid-alpha",
            expectedOwnerPid: 5510
        )
        #expect(guardEngine.validateInput(session: controlledSession, request: staleEpochReq) == .denied(.staleControlEpoch))

        // Watch mode rejects input!
        let watchSession = GlassSessionState(
            sessionId: "wg-session-1",
            window: baseWindow,
            status: .watching,
            epoch: 5
        )
        #expect(guardEngine.validateInput(session: watchSession, request: validRequest) == .denied(.controlRequired))
    }

    @Test("GlassLatencyMetrics separates sub-stage timers, headless decode ack, and display-transaction ack (#253)")
    @MainActor
    func windowGlassLatencyMetricsAndHeadlessBoundary() throws {
        var metrics = GlassLatencyMetrics()
        // Record 5 inputs on one local monotonic clock and complete them via display transaction ack
        let samplesMs: [UInt64] = [10, 20, 30, 40, 100]
        for (idx, ms) in samplesMs.enumerated() {
            let seq = UInt32(idx + 1)
            let sentNs: UInt64 = 1_000_000_000 + UInt64(idx) * 10_000_000
            metrics.recordInputSent(inputSeq: seq, nowNs: sentNs)
            metrics.recordDisplayTransactionCommitted(
                echoInputSeq: seq,
                committedAtNs: sentNs + ms * 1_000_000
            )
        }
        #expect(metrics.displayTransactionSampleCount == 5)
        #expect(metrics.headlessSampleCount == 0)
        #expect(metrics.displayTransactionAckP50Ms == 30.0)
        #expect(try #require(metrics.displayTransactionAckP95Ms) >= 88.0)

        let report = metrics.makeBenchmarkReport(
            codec: .h264,
            widthPx: 960,
            heightPx: 600,
            fps: 60,
            usingHardwareEncoder: true,
            transportSecurity: "loopback"
        )
        #expect(report.metricLabel == "input-to-display-transaction-ack")
        #expect(!report.metricLabel.lowercased().contains("glass-to-glass"))
        #expect(report.resolution == "960x600")
        #expect(report.usingHardwareEncoder == true)

        #if os(macOS)
        // #253 Explicit Boundary Test: When displayLayer == nil, displayTransactionSampleCount MUST stay 0 while headlessSampleCount > 0!
        let encoder = try WindowGlassHardwareEncoder(codec: .h264, width: 320, height: 240, targetFps: 30)
        let pb = try WindowGlassPixelBufferFactory.makeIOSurfaceBGRA(width: 320, height: 240)
        SyntheticGlassRenderer.render(state: SyntheticGlassWindowState(), codec: .h264, statusLabel: "HEADLESS", into: pb)
        let chunks = try encoder.encode(pixelBuffer: pb, echoInputSeq: 1, forceKeyframe: true)

        let displayController = WindowGlassDisplayController()
        #expect(displayController.displayLayer == nil)

        var headlessMetrics = GlassLatencyMetrics()
        headlessMetrics.recordInputSent(inputSeq: 1)
        displayController.onDisplayTransactionCommitted = { seq, ts in
            headlessMetrics.recordDisplayTransactionCommitted(echoInputSeq: seq, committedAtNs: ts)
        }
        displayController.onHeadlessFrameDecoded = { seq, ts in
            headlessMetrics.recordHeadlessFrameDecoded(echoInputSeq: seq, decodedAtNs: ts)
        }

        for chunk in chunks {
            _ = displayController.enqueue(packet: chunk.toPacket())
        }
        #expect(headlessMetrics.displayTransactionSampleCount == 0)
        #expect(headlessMetrics.headlessSampleCount == 1)
        #expect(headlessMetrics.headlessDecodeAckP50Ms != nil)

        // #254 Single-in-flight publisher coalescing & overrun accounting + honest M1 HTTP relay label
        var pacing = GlassFramePacingState()
        pacing.markDirty(echoInputSeq: 1, forceKeyframe: true)
        let first = pacing.beginPublish(isHeartbeat: false)
        #expect(first.echoInputSeq == 1)
        #expect(first.forceKeyframe)
        #expect(pacing.inFlight)
        // Multiple rapid inputs while publish is in-flight coalesce cleanly into newest dirty marker
        pacing.markDirty(echoInputSeq: 2, forceKeyframe: false)
        pacing.markDirty(echoInputSeq: 3, forceKeyframe: false)
        #expect(pacing.coalescedFrames == 2)
        #expect(pacing.latestEchoInputSeq == 3)
        pacing.finishPublish(wasActiveDirty: true, missedDeadline: true)
        #expect(!pacing.inFlight)
        #expect(pacing.overrunTicks == 1)
        #expect(pacing.activePublishedFrames == 1)

        let m1Report = headlessMetrics.makeBenchmarkReport(
            codec: .h264,
            widthPx: 320,
            heightPx: 240,
            fps: 60,
            measuredActiveFps: 58.0,
            usingHardwareEncoder: encoder.usingHardwareEncoder,
            transportSecurity: "loopback",
            coalescedFrames: pacing.coalescedFrames,
            overrunTicks: pacing.overrunTicks
        )
        #expect(m1Report.transportRelayKind == "m1_http_prototype_relay")
        #expect(m1Report.metricLabel == "input-to-headless-decode-ack")
        #expect(m1Report.displayTransactionSampleCount == 0)
        #expect(m1Report.headlessSampleCount == 1)
        #expect(m1Report.coalescedFrames == 2)
        #expect(m1Report.overrunTicks == 1)
        #endif
    }

    #if os(macOS)
    @Test("Real macOS VideoToolbox H.264/HEVC encode -> VGLS -> VTDecompressionSession decode & sequence-gap keyframe resync")
    func windowGlassVideoToolboxHardwareEncodeDecodeAndGapResync() throws {
        for codec in [GlassCodec.h264, GlassCodec.hevc] {
            let width = 640
            let height = 400
            let encoder = try WindowGlassHardwareEncoder(codec: codec, width: width, height: height, targetFps: 60)
            let decoder = WindowGlassHardwareDecoder()
            let pb = try WindowGlassPixelBufferFactory.makeIOSurfaceBGRA(width: width, height: height)

            var state = SyntheticGlassWindowState()
            state.frameSeq = 1
            SyntheticGlassRenderer.render(state: state, codec: codec, statusLabel: "WATCHING", into: pb)

            // Frame 1: forced keyframe + codecConfig
            let chunks1 = try encoder.encode(pixelBuffer: pb, echoInputSeq: 0, forceKeyframe: true)
            #expect(chunks1.contains(where: { $0.flags.contains(.codecConfig) }))
            #expect(chunks1.contains(where: { $0.flags.contains(.keyframe) }))

            var decodedFrame1: CVPixelBuffer?
            for chunk in chunks1 {
                let wire = try GlassBinaryFrameCodec.encode(chunk.toPacket(controlEpoch: 1))
                let packet = try GlassBinaryFrameCodec.decode(wire)
                if let decoded = try decoder.decodeToPixelBuffer(from: packet) {
                    decodedFrame1 = decoded
                }
            }
            let firstPB = try #require(decodedFrame1)
            #expect(CVPixelBufferGetWidth(firstPB) == width)
            #expect(CVPixelBufferGetHeight(firstPB) == height)
            #expect(decoder.hasFormatDescription)
            #expect(!decoder.awaitingKeyframe)

            // Frame 2: apply synthetic input event (Button A click + echoInputSeq = 1) -> contiguous P-frame
            state.apply(input: .click(xNorm: 0.15, yNorm: 0.18), inputSeq: 1)
            #expect(state.buttonACount == 1)
            #expect(state.lastInputSeq == 1)
            state.frameSeq = 2
            SyntheticGlassRenderer.render(state: state, codec: codec, statusLabel: "CONTROLLED", into: pb)

            let chunks2 = try encoder.encode(pixelBuffer: pb, echoInputSeq: state.lastInputSeq, forceKeyframe: false)
            var decodedFrame2: CVPixelBuffer?
            for chunk in chunks2 {
                let packet = try GlassBinaryFrameCodec.decode(try GlassBinaryFrameCodec.encode(chunk.toPacket(controlEpoch: 1)))
                #expect(packet.header.echoInputSeq == 1)
                if let decoded = try decoder.decodeToPixelBuffer(from: packet) {
                    decodedFrame2 = decoded
                }
            }
            #expect(decodedFrame2 != nil)

            // #252 Bounded Slow-Viewer Recovery: Drop seq 3, deliver dependent P-frames seq 4 & seq 5, then resync on forced IDR seq 6!
            state.frameSeq = 3
            SyntheticGlassRenderer.render(state: state, codec: codec, statusLabel: "DROPPED_3", into: pb)
            _ = try encoder.encode(pixelBuffer: pb, echoInputSeq: 1, forceKeyframe: false) // deliberately dropped by slow relay!

            state.frameSeq = 4
            SyntheticGlassRenderer.render(state: state, codec: codec, statusLabel: "DEPENDENT_4", into: pb)
            let chunks4 = try encoder.encode(pixelBuffer: pb, echoInputSeq: 1, forceKeyframe: false)
            var sawGapNeedKeyframe = false
            for chunk in chunks4 where !chunk.flags.contains(.codecConfig) {
                let packet = chunk.toPacket(controlEpoch: 1)
                if !packet.header.flags.contains(.keyframe) {
                    let outcome = try decoder.ingestPacket(packet)
                    if case .discardedAwaitingKeyframe(let gapDetected, let needsKeyframe) = outcome {
                        #expect(gapDetected)
                        if needsKeyframe { sawGapNeedKeyframe = true }
                    } else {
                        Issue.record("Expected dependent P-frame after sequence gap to be discarded, not decoded")
                    }
                }
            }
            #expect(sawGapNeedKeyframe)
            #expect(decoder.awaitingKeyframe)
            #expect(decoder.discardedDependentFrames >= 1)

            // Forced fresh IDR keyframe (seq 5) cleanly resyncs decoder and decodes real pixels!
            state.apply(input: .text("resync ok"), inputSeq: 2)
            state.frameSeq = 5
            SyntheticGlassRenderer.render(state: state, codec: codec, statusLabel: "RESYNCED", into: pb)
            let chunks5 = try encoder.encode(pixelBuffer: pb, echoInputSeq: 2, forceKeyframe: true)
            var decodedAfterResync: CVPixelBuffer?
            for chunk in chunks5 {
                let packet = chunk.toPacket(controlEpoch: 1)
                if let decoded = try decoder.decodeToPixelBuffer(from: packet) {
                    decodedAfterResync = decoded
                }
            }
            let resyncPB = try #require(decodedAfterResync)
            #expect(CVPixelBufferGetWidth(resyncPB) == width)
            #expect(CVPixelBufferGetHeight(resyncPB) == height)
            #expect(!decoder.awaitingKeyframe)
            #expect(decoder.resyncCount >= 1)

            encoder.invalidate()
            decoder.invalidate()
        }
    }
    #endif
}

// MARK: - Isolated Per-Account Browser Profiles & Multi-Method Re-Auth Tests

private final class AccountAuthRequestRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var requests: [(method: String, path: String, body: [String: Any])] = []

    func record(method: String, path: String, body: [String: Any]) {
        lock.lock()
        requests.append((method, path, body))
        lock.unlock()
    }

    func snapshot() -> [(method: String, path: String, body: [String: Any])] {
        lock.lock()
        defer { lock.unlock() }
        return requests
    }
}

private func makeAccountAuthProfileJSON(
    accountId: String,
    label: String,
    uuid: String,
    authState: String,
    reason: String,
    activeReauthJSON: String = "null",
    lastReauthAt: String = "null"
) -> String {
    """
    {
      "accountId": "\(accountId)",
      "provider": "anthropic",
      "label": "\(label)",
      "profileDir": "/tmp/vibemux-profiles/\(accountId)",
      "profileDirExists": true,
      "browserProfileUuid": "\(uuid)",
      "authState": "\(authState)",
      "authStateReason": "\(reason)",
      "supportedMethods": ["in_app_profile", "system_browser", "cli_login"],
      "officialLoginUrl": "https://claude.ai/login",
      "allowedAuthHosts": ["claude.ai", "console.anthropic.com", "accounts.google.com"],
      "cliLoginCommand": "claude auth login",
      "activeReauth": \(activeReauthJSON),
      "lastCheckedAt": 1764700000000,
      "lastReauthAt": \(lastReauthAt),
      "storageIsolationNote": "Local isolated WKWebsiteDataStore per account; never synced to iCloud."
    }
    """
}

extension VibemuxKitTests {
    @Test("AccountBrowserProfileIdentity matches RFC-4122 UUIDv5 daemon test vectors byte-for-byte and isolates accounts")
    func accountBrowserProfileUUIDv5Vectors() {
        let vectors: [(accountId: String, expected: String)] = [
            ("claude-personal", "90c06863-bd3a-572c-8158-12999bd617c5"),
            ("claude-work", "2df2f6ea-1bdd-5e9a-a152-b0c096e2a780"),
            ("codex-main", "e773119d-c0c8-5146-a090-8b8f0d1e1c11"),
            ("agy-primary", "d25e2e6a-14b9-56ab-b310-a166f8ac7301"),
        ]

        var seen = Set<UUID>()
        for (accountId, expected) in vectors {
            let uuid = AccountBrowserProfileIdentity.uuid(forAccountId: accountId)
            let lowercase = AccountBrowserProfileIdentity.uuidString(forAccountId: accountId)
            #expect(lowercase == expected)
            #expect(uuid == UUID(uuidString: expected))
            #expect(AccountBrowserProfileIdentity.uuid(forAccountId: accountId) == uuid)
            #expect(AccountBrowserProfileIdentity.shortIdentifier(forAccountId: accountId) == String(expected.prefix(8)))

            // Verify RFC-4122 version 5 and variant 1 bits directly on UUID bytes
            let raw = uuid.uuid
            #expect((raw.6 & 0xF0) == 0x50)
            #expect((raw.8 & 0xC0) == 0x80)
            seen.insert(uuid)
        }

        // Account A != Account B across all distinct accounts
        #expect(seen.count == vectors.count)
        #expect(
            AccountBrowserProfileIdentity.uuid(forAccountId: "claude-personal")
                != AccountBrowserProfileIdentity.uuid(forAccountId: "claude-work")
        )
    }

    @Test("OfficialAuthURLValidator enforces HTTPS-only exact allowlist and blocks lookalikes, userinfo, and dangerous schemes")
    func officialAuthURLValidatorStrictAllowlist() {
        let validURLs = [
            "https://claude.ai/login",
            "https://CLAUDE.AI/oauth/authorize?client_id=abc&state=123",
            "https://console.anthropic.com/login",
            "https://auth.openai.com/authorize?response_type=code",
            "https://chatgpt.com/auth/login",
            "https://platform.openai.com:443/login",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://opencode.ai/auth/device",
        ]
        for raw in validURLs {
            let validated = OfficialAuthURLValidator.validatedURL(raw)
            #expect(validated != nil, "Expected valid official auth URL: \(raw)")
            #expect(validated?.scheme == "https")
        }

        let rejectedURLs = [
            "",
            "http://claude.ai/login",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "ftp://claude.ai/login",
            "https://claude.ai.evil.com/login",
            "https://evil-claude.ai/login",
            "https://sub.claude.ai/login",
            "https://chatgpt.com.attacker.example/login",
            "https://claude.ai@evil.com/login",
            "https://user:pass@claude.ai/login",
            "https://claude.ai\\@evil.com/login",
            "https://claude.ai:8443/login",
            "https://claude.ai./login",
            "https://claude.ai/login\nX-Injected: 1",
            "https://evil.example/oauth",
        ]
        for raw in rejectedURLs {
            #expect(
                OfficialAuthURLValidator.validatedURL(raw) == nil,
                "Expected URL to be rejected: \(raw)"
            )
        }

        // Narrow host subset enforcement
        #expect(OfficialAuthURLValidator.validatedURL("https://claude.ai/login", allowedHosts: ["accounts.google.com"]) == nil)
        #expect(OfficialAuthURLValidator.validatedURL("https://accounts.google.com", allowedHosts: ["accounts.google.com"]) != nil)

        // Server-supplied host clamping never widens beyond defaultAllowedHosts
        let clamped = OfficialAuthURLValidator.clampedAllowedHosts(["claude.ai", "evil.example", "claude.ai.evil.com"])
        #expect(clamped == ["claude.ai"])
    }

    @MainActor
    @Test("AccountIsolatedWebProfileManager binds distinct persistent WKWebsiteDataStore(forIdentifier:) stores per account")
    func isolatedWKWebsiteDataStoreDistinctness() async throws {
        let manager = AccountIsolatedWebProfileManager.shared
        let accountA = "unit-test-isolated-a-\(UUID().uuidString.prefix(8))"
        let accountB = "unit-test-isolated-b-\(UUID().uuidString.prefix(8))"

        let uuidA = manager.profileIdentifier(forAccountId: accountA)
        let uuidB = manager.profileIdentifier(forAccountId: accountB)
        #expect(uuidA != uuidB)

        let configA = manager.makeWebViewConfiguration(forAccountId: accountA)
        let configB = manager.makeWebViewConfiguration(forAccountId: accountB)
        let storeA = configA.websiteDataStore
        let storeB = configB.websiteDataStore

        #expect(storeA.identifier == uuidA)
        #expect(storeB.identifier == uuidB)
        #expect(storeA.identifier != storeB.identifier)
        #expect(storeA.identifier != WKWebsiteDataStore.default().identifier)
        #expect(storeB.identifier != WKWebsiteDataStore.default().identifier)
        #expect(storeA.isPersistent == true)
        #expect(storeB.isPersistent == true)
        #expect(configA.preferences.javaScriptCanOpenWindowsAutomatically == false)

        // Clean up ephemeral test data stores
        try await manager.clearProfileData(forAccountId: accountA)
        try await manager.clearProfileData(forAccountId: accountB)
    }

    @MainActor
    @Test("DaemonClient and VibemuxStore round-trip account auth profiles and full multi-method re-auth lifecycle")
    func accountAuthProfilesAndReauthLifecycle() async throws {
        let recorder = AccountAuthRequestRecorder()
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: network
        )

        let personalUUID = "90c06863-bd3a-572c-8158-12999bd617c5"
        let workUUID = "2df2f6ea-1bdd-5e9a-a152-b0c096e2a780"

        let awaitingRunJSON = """
        {
          "runId": "reauth-run-1",
          "accountId": "claude-work",
          "provider": "anthropic",
          "method": "cli_login",
          "status": "awaiting_user",
          "cliCommand": "claude auth login",
          "detectedAuthUrl": "https://claude.ai/oauth/authorize?code_challenge=xyz",
          "deviceCode": "ABCD-1234",
          "safeOutputTail": "Open https://claude.ai/oauth/authorize?code_challenge=xyz and enter code ABCD-1234",
          "exitCode": null,
          "error": null,
          "startedAt": 1764700001000,
          "updatedAt": 1764700002000,
          "finishedAt": null
        }
        """

        let cancelledRunJSON = """
        {
          "runId": "reauth-run-1",
          "accountId": "claude-work",
          "provider": "anthropic",
          "method": "cli_login",
          "status": "cancelled",
          "cliCommand": "claude auth login",
          "detectedAuthUrl": "https://claude.ai/oauth/authorize?code_challenge=xyz",
          "deviceCode": "ABCD-1234",
          "safeOutputTail": "Cancelled by operator",
          "exitCode": null,
          "error": null,
          "startedAt": 1764700001000,
          "updatedAt": 1764700003000,
          "finishedAt": 1764700003000
        }
        """

        let snapshotJSON = sampleSnapshotJSON

        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            let method = request.httpMethod ?? "GET"
            let rawBody = readRequestBody(request)
            let jsonBody = (rawBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
            recorder.record(method: method, path: url.path, body: jsonBody)

            let makeResp: (Int, String) -> (HTTPURLResponse, Data) = { status, text in
                (
                    HTTPURLResponse(
                        url: url,
                        statusCode: status,
                        httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "application/json"]
                    )!,
                    Data(text.utf8)
                )
            }

            switch (method, url.path) {
            case ("GET", "/api/snapshot"):
                return makeResp(200, snapshotJSON)

            case ("GET", "/api/accounts/auth-profiles"):
                let p1 = makeAccountAuthProfileJSON(
                    accountId: "claude-personal",
                    label: "Claude Personal",
                    uuid: personalUUID,
                    authState: "ready",
                    reason: "Authenticated"
                )
                let p2 = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "needs_reauth",
                    reason: "Session expired"
                )
                return makeResp(200, #"{"ok":true,"profiles":[\#(p1),\#(p2)]}"#)

            case ("GET", "/api/accounts/claude-work/auth-status"):
                let p = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "needs_reauth",
                    reason: "Session expired"
                )
                return makeResp(200, #"{"ok":true,"profile":\#(p)}"#)

            case ("POST", "/api/accounts/claude-work/reauth/start"):
                let p = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "needs_reauth",
                    reason: "Awaiting browser login",
                    activeReauthJSON: awaitingRunJSON
                )
                return makeResp(201, #"{"ok":true,"run":\#(awaitingRunJSON),"profile":\#(p)}"#)

            case ("GET", "/api/accounts/claude-work/reauth/status"):
                let p = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "needs_reauth",
                    reason: "Awaiting browser login",
                    activeReauthJSON: awaitingRunJSON
                )
                return makeResp(200, #"{"ok":true,"run":\#(awaitingRunJSON),"profile":\#(p)}"#)

            case ("POST", "/api/accounts/claude-work/reauth/cancel"):
                let p = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "needs_reauth",
                    reason: "Re-auth cancelled",
                    activeReauthJSON: cancelledRunJSON
                )
                return makeResp(200, #"{"ok":true,"run":\#(cancelledRunJSON),"profile":\#(p)}"#)

            case ("POST", "/api/accounts/claude-work/reauth/verify"):
                let p = makeAccountAuthProfileJSON(
                    accountId: "claude-work",
                    label: "Claude Work",
                    uuid: workUUID,
                    authState: "ready",
                    reason: "CLI auth verified",
                    activeReauthJSON: "null",
                    lastReauthAt: "1764700005000"
                )
                return makeResp(200, #"{"ok":true,"profile":\#(p)}"#)

            default:
                throw URLError(.badURL)
            }
        }

        // Direct DaemonClient round-trips
        let fetchedProfiles = try await client.fetchAccountAuthProfiles()
        #expect(fetchedProfiles.count == 2)
        #expect(fetchedProfiles[0].browserProfileUuid == personalUUID)
        #expect(fetchedProfiles[1].browserProfileUuid == workUUID)
        #expect(fetchedProfiles[1].authState == .needsReauth)

        let singleStatus = try await client.fetchAccountAuthStatus(accountId: "claude-work")
        #expect(singleStatus.accountId == "claude-work")
        #expect(singleStatus.shortProfileUUID == "2df2f6ea")

        // VibemuxStore round-trips for full lifecycle
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client
        )
        defer { store.stop() }

        let storeProfiles = await store.fetchAccountAuthProfiles()
        #expect(storeProfiles.count == 2)
        #expect(store.accountAuthProfiles["claude-personal"]?.authState == .ready)
        #expect(store.accountAuthProfiles["claude-work"]?.authState == .needsReauth)

        let started = await store.startAccountReauth(accountId: "claude-work", method: .cliLogin)
        #expect(started?.run?.runId == "reauth-run-1")
        #expect(started?.run?.status == .awaitingUser)
        #expect(started?.run?.cliCommand == "claude auth login")
        #expect(started?.run?.deviceCode == "ABCD-1234")
        #expect(started?.run?.validatedDetectedAuthURL?.host == "claude.ai")
        #expect(store.accountAuthProfiles["claude-work"]?.activeReauth?.runId == "reauth-run-1")

        let polled = await store.fetchAccountReauthStatus(accountId: "claude-work")
        #expect(polled?.run?.status == .awaitingUser)
        #expect(polled?.run?.deviceCode == "ABCD-1234")

        let cancelled = await store.cancelAccountReauth(accountId: "claude-work")
        #expect(cancelled?.run?.status == .cancelled)
        #expect(store.accountAuthProfiles["claude-work"]?.activeReauth?.status == .cancelled)

        let verified = await store.verifyAccountAuth(accountId: "claude-work")
        #expect(verified?.authState == .ready)
        #expect(verified?.lastReauthAt == 1_764_700_005_000)
        #expect(store.accountAuthProfiles["claude-work"]?.authState == .ready)

        // Verify exact request paths and JSON body sent to daemon
        let recorded = recorder.snapshot()
        let startReq = try #require(recorded.first(where: { $0.path == "/api/accounts/claude-work/reauth/start" }))
        #expect(startReq.method == "POST")
        #expect(startReq.body["method"] as? String == "cli_login")
        #expect(recorded.contains(where: { $0.method == "GET" && $0.path == "/api/accounts/claude-work/reauth/status" }))
        #expect(recorded.contains(where: { $0.method == "POST" && $0.path == "/api/accounts/claude-work/reauth/cancel" }))
        #expect(recorded.contains(where: { $0.method == "POST" && $0.path == "/api/accounts/claude-work/reauth/verify" }))

        // Untrusted detectedAuthUrl in run payload MUST be rejected by validatedDetectedAuthURL
        let maliciousRun = AccountReauthRunPublic(
            runId: "mal-1",
            accountId: "claude-work",
            provider: .anthropic,
            method: .cliLogin,
            status: .awaitingUser,
            cliCommand: "claude auth login",
            detectedAuthUrl: "https://claude.ai.evil.com/phish",
            startedAt: 1,
            updatedAt: 1
        )
        #expect(maliciousRun.validatedDetectedAuthURL == nil)
    }

    // MARK: - Unified Milestone 2 Tests: Host TLS Cert Pinning, ExternalWindowInputFence & Project Account Pinning

    @Test("HostTLSCertificatePinner validates SHA-256 leaf DER in constant time, rejects mismatches, and round-trips tlsFingerprintSha256")
    func hostTLSCertificatePinningAndPayloadRoundTrips() throws {
        let leafDER = Data("synthetic-ecdsa-p256-leaf-certificate-der-bytes-v1".utf8)
        let exactFingerprint = HostTLSCertificatePinner.sha256Hex(of: leafDER)
        #expect(exactFingerprint.count == 64)
        #expect(HostTLSCertificatePinner.isValidSHA256Fingerprint(exactFingerprint) == true)

        // Exact match + normalized lowercase/colon formatting -> trusted
        let colonLowercase = stride(from: 0, to: exactFingerprint.count, by: 2).map { offset -> String in
            let start = exactFingerprint.index(exactFingerprint.startIndex, offsetBy: offset)
            let end = exactFingerprint.index(start, offsetBy: 2)
            return String(exactFingerprint[start ..< end]).lowercased()
        }.joined(separator: ":")

        #expect(HostTLSCertificatePinner.normalizeFingerprint(colonLowercase) == exactFingerprint)
        #expect(
            HostTLSCertificatePinner.evaluate(
                certificateDER: leafDER,
                expectedFingerprintSha256: exactFingerprint
            ) == .trustPinned
        )
        #expect(
            HostTLSCertificatePinner.evaluate(
                certificateDER: leafDER,
                expectedFingerprintSha256: colonLowercase
            ) == .trustPinned
        )

        // Mismatched certificate DER (1 byte flipped) -> strictly rejected
        var alteredDER = leafDER
        alteredDER[0] ^= 0x01
        let mismatchDecision = HostTLSCertificatePinner.evaluate(
            certificateDER: alteredDER,
            expectedFingerprintSha256: exactFingerprint
        )
        #expect(mismatchDecision.isRejected == true)
        #expect(mismatchDecision.isTrusted == false)

        // Missing certificate DER or malformed fingerprint -> fail closed
        #expect(
            HostTLSCertificatePinner.evaluate(
                certificateDER: nil,
                expectedFingerprintSha256: exactFingerprint
            ).isRejected == true
        )
        #expect(
            HostTLSCertificatePinner.evaluate(
                certificateDER: leafDER,
                expectedFingerprintSha256: "not-a-valid-sha256-hex"
            ).isRejected == true
        )

        // Nil fingerprint -> standard system trust handling
        #expect(
            HostTLSCertificatePinner.evaluate(
                certificateDER: leafDER,
                expectedFingerprintSha256: nil
            ) == .performDefaultHandling
        )

        // Stateful pinner update & constant-time compare
        let pinner = HostTLSCertificatePinner(pinnedFingerprintSha256: exactFingerprint)
        #expect(pinner.evaluate(certificateDER: leafDER) == .trustPinned)
        #expect(pinner.evaluate(certificateDER: alteredDER).isRejected == true)
        #expect(HostTLSCertificatePinner.constantTimeEqual(exactFingerprint, exactFingerprint) == true)
        #expect(HostTLSCertificatePinner.constantTimeEqual(exactFingerprint, String(exactFingerprint.reversed())) == false)
        #expect(HostTLSCertificatePinner.constantTimeEqual("ABCD", "ABC") == false)
        pinner.updatePinnedFingerprint(nil)
        #expect(pinner.evaluate(certificateDER: alteredDER) == .performDefaultHandling)

        // PairingPayload (#pair=<base64url> AND vibemux://pair) round-trips tlsFingerprintSha256
        let payloadJSON = """
        {"url":"https://192.168.1.42:4390","code":"VBM-TLS-1234","tlsFingerprintSha256":"\(colonLowercase)"}
        """
        let base64url = Data(payloadJSON.utf8)
            .base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        let decodedFragment = try PairingPayload.decode(from: "https://192.168.1.42:4390/#pair=\(base64url)")
        #expect(decodedFragment.url == "https://192.168.1.42:4390")
        #expect(decodedFragment.code == "VBM-TLS-1234")
        #expect(decodedFragment.tlsFingerprintSha256 == exactFingerprint)
        #expect(decodedFragment.isTLSCertPinned == true)
        #expect(decodedFragment.shortTLSFingerprint?.count == 19) // XXXX:XXXX:XXXX:XXXX

        let deepLink = "vibemux://pair?url=https://192.168.1.42:4390&code=VBM-TLS-9999&tlsFingerprintSha256=\(exactFingerprint)"
        let decodedDeepLink = try PairingPayload.decode(from: deepLink)
        #expect(decodedDeepLink.tlsFingerprintSha256 == exactFingerprint)
        #expect(decodedDeepLink.isTLSCertPinned == true)

        // Reject malformed fingerprint in pairing link
        let badDeepLink = "vibemux://pair?url=https://192.168.1.42:4390&code=VBM-TLS-9999&tlsFingerprintSha256=deadbeef"
        #expect(throws: PairingFragmentError.self) {
            _ = try PairingPayload.decode(from: badDeepLink)
        }

        // CloudBootstrapRecord & BootstrapStatusResponse round-trip tlsFingerprintSha256
        let bootRecord = CloudBootstrapRecord(
            hostId: "host-m2-1",
            hostName: "Studio Mac",
            endpoints: ["https://192.168.1.42:4390"],
            bootstrapSecret: "vbm_boot_1234567890abcdef1234567890abcdef",
            rotatedAt: 1_764_700_000_000,
            expiresAt: 1_764_800_000_000,
            tlsFingerprintSha256: colonLowercase
        )
        let encodedBoot = try JSONEncoder().encode(bootRecord)
        let decodedBoot = try JSONDecoder().decode(CloudBootstrapRecord.self, from: encodedBoot)
        #expect(decodedBoot.tlsFingerprintSha256 == exactFingerprint)
        #expect(decodedBoot.isTLSCertPinned == true)

        let statusJSON = """
        {
          "ok": true,
          "enabled": true,
          "hostId": "host-m2-1",
          "hostName": "Studio Mac",
          "endpoints": ["https://192.168.1.42:4390"],
          "rotatedAt": 1764700000000,
          "expiresAt": 1764800000000,
          "redemptionsCount": 1,
          "activeGrantCount": 1,
          "pendingEnrollmentCount": 0,
          "tlsFingerprintSha256": "\(exactFingerprint)"
        }
        """
        let decodedStatus = try JSONDecoder().decode(BootstrapStatusResponse.self, from: Data(statusJSON.utf8))
        #expect(decodedStatus.tlsFingerprintSha256 == exactFingerprint)

        // DaemonConnectionConfig persists and reloads tlsFingerprintSha256 cleanly
        let suite = UserDefaults(suiteName: "dev.vibemux.test.tls.\(UUID().uuidString)")!
        let cfg = DaemonConnectionConfig(
            baseURL: "https://192.168.1.42:4390",
            bearerToken: "",
            tlsFingerprintSha256: exactFingerprint
        )
        #expect(cfg.isTLSCertPinned == true)
        cfg.persist(defaults: suite)
        let reloaded = DaemonConnectionConfig.loadDefault(environment: [:], defaults: suite, readKeychain: false)
        #expect(reloaded.baseURL == "https://192.168.1.42:4390")
        #expect(reloaded.tlsFingerprintSha256 == exactFingerprint)
        #expect(reloaded.isTLSCertPinned == true)

        // PairingCreateResult with lanPosture + HealthResponse TLS fields decode cleanly
        let healthJSON = """
        {"ok":true,"service":"vibemux","version":"0.2.0","pid":1234,"uptimeMs":9000,"tls":true,"tlsFingerprintSha256":"\(exactFingerprint)"}
        """
        let health = try JSONDecoder().decode(HealthResponse.self, from: Data(healthJSON.utf8))
        #expect(health.tls == true)
        #expect(health.tlsFingerprintSha256 == exactFingerprint)
    }

    @Test("ExternalWindowInputFence fails closed on every invariant and strictly clamps coordinates inside the live window frame")
    func externalWindowInputFenceFailClosedInvariants() throws {
        let frame = CGRect(x: 100, y: 200, width: 800, height: 600)
        let target = ExternalWindowTarget(
            windowId: 4242,
            windowInstanceId: "inst-qa-1",
            ownerPid: 7777,
            appBundleId: "dev.vibemux.qa",
            title: "Window Glass QA",
            frame: frame,
            scaleFactor: 2.0
        )

        func makeSnapshot(
            accessibilityGranted: Bool = true,
            frontmostPid: Int? = 7777,
            frontmostWindowId: UInt32? = 4242,
            windowVisible: Bool = true,
            windowMinimized: Bool = false,
            windowClosed: Bool = false,
            secureInputActive: Bool = false,
            screenLocked: Bool = false,
            selectedWindowFrame: CGRect = frame
        ) -> ExternalWindowLiveSnapshot {
            ExternalWindowLiveSnapshot(
                accessibilityGranted: accessibilityGranted,
                frontmostPid: frontmostPid,
                frontmostWindowId: frontmostWindowId,
                windowVisible: windowVisible,
                windowMinimized: windowMinimized,
                windowClosed: windowClosed,
                secureInputActive: secureInputActive,
                screenLocked: screenLocked,
                selectedWindowFrame: selectedWindowFrame
            )
        }

        // 1. Missing Accessibility -> Watch-Only (ACCESSIBILITY_REQUIRED)
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(accessibilityGranted: false)
            ) == .denied(.accessibilityRequired)
        )

        // 2. Frontmost PID mismatch -> strictly forbidden background input
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(frontmostPid: 9999)
            ) == .denied(.frontmostPidMismatch)
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(frontmostPid: nil)
            ) == .denied(.frontmostPidMismatch)
        )

        // 3. Frontmost Window ID mismatch (even with matching PID!) -> strictly forbidden
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(frontmostPid: 7777, frontmostWindowId: 9999)
            ) == .denied(.frontmostWindowMismatch)
        )

        // 4. Window minimized, closed, or invisible -> fail closed
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(windowMinimized: true)
            ) == .denied(.windowMinimized)
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(windowClosed: true)
            ) == .denied(.windowClosed)
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(windowVisible: false)
            ) == .denied(.windowNotVisible)
        )

        // 5. Secure Input active & Screen Locked -> fail closed
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(secureInputActive: true)
            ) == .denied(.secureInputActive)
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(screenLocked: true)
            ) == .denied(.screenLocked)
        )

        // 6. Invalid window frame & non-finite coordinates -> fail closed
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(selectedWindowFrame: .zero)
            ) == .denied(.invalidWindowFrame)
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: makeSnapshot(),
                xNorm: .nan,
                yNorm: 0.5
            ) == .denied(.invalidCoordinate)
        )

        // 7. All invariants pass + strict coordinate clamping strictly inside window rect
        let centerDecision = ExternalWindowInputFence.evaluate(
            selectedWindow: target,
            snapshot: makeSnapshot(),
            xNorm: 0.5,
            yNorm: 0.5
        )
        let centerPt = try #require(centerDecision.screenPoint)
        #expect(centerPt == CGPoint(x: 500, y: 500))
        #expect(frame.contains(centerPt))

        let underflowDecision = ExternalWindowInputFence.evaluate(
            selectedWindow: target,
            snapshot: makeSnapshot(),
            xNorm: -5.0,
            yNorm: -1.5
        )
        if case .allowed(let pt, let cx, let cy) = underflowDecision {
            #expect(cx == 0.0)
            #expect(cy == 0.0)
            #expect(pt == CGPoint(x: 100, y: 200))
            #expect(frame.contains(pt))
        } else {
            Issue.record("Expected clamped underflow point to be allowed inside frame")
        }

        let overflowDecision = ExternalWindowInputFence.evaluate(
            selectedWindow: target,
            snapshot: makeSnapshot(),
            xNorm: 42.0,
            yNorm: 1.0
        )
        if case .allowed(let pt, let cx, let cy) = overflowDecision {
            #expect(cx == 1.0)
            #expect(cy == 1.0)
            #expect(pt.x == frame.maxX - 1.0)
            #expect(pt.y == frame.maxY - 1.0)
            #expect(frame.contains(pt))
        } else {
            Issue.record("Expected clamped overflow point to stay strictly inside frame")
        }

        // 8. WindowGlassAccessGuard enforces ACCESSIBILITY_REQUIRED & windowMinimized on external_window
        let guardChecker = WindowGlassAccessGuard()
        let externalWatchOnlyWindow = GlassWindowIdentity(
            windowId: "4242",
            windowInstanceId: "inst-qa-1",
            ownerPid: 7777,
            appBundleId: "dev.vibemux.qa",
            title: "Window Glass QA",
            sourceKind: .externalWindow,
            widthPx: 1600,
            heightPx: 1200,
            focused: true,
            windowMinimized: false
        )
        let watchOnlySession = GlassSessionState(
            sessionId: "glass-ext-1",
            window: externalWatchOnlyWindow,
            status: .watching,
            epoch: 1,
            accessibilityGranted: false
        )
        #expect(watchOnlySession.isWatchOnlyDueToAccessibility == true)
        #expect(
            guardChecker.validateTakeOver(
                session: watchOnlySession,
                expectedWindowId: "4242",
                expectedWindowInstanceId: "inst-qa-1",
                expectedOwnerPid: 7777
            ) == .denied(.accessibilityRequired)
        )

        let minimizedWindow = GlassWindowIdentity(
            windowId: "4242",
            windowInstanceId: "inst-qa-1",
            ownerPid: 7777,
            appBundleId: "dev.vibemux.qa",
            title: "Window Glass QA",
            sourceKind: .externalWindow,
            widthPx: 1600,
            heightPx: 1200,
            focused: true,
            windowMinimized: true
        )
        let minimizedSession = GlassSessionState(
            sessionId: "glass-ext-2",
            window: minimizedWindow,
            status: .watching,
            epoch: 1,
            accessibilityGranted: true
        )
        #expect(
            guardChecker.validateTakeOver(
                session: minimizedSession,
                expectedWindowId: "4242",
                expectedWindowInstanceId: "inst-qa-1",
                expectedOwnerPid: 7777
            ) == .denied(.windowNotFocused)
        )
    }

    @MainActor
    @Test("ProjectRecord.pinnedAccountId and PATCH /api/projects/:id/account round-trip pinning and clearing cleanly")
    func projectAccountPinningRoundTrip() async throws {
        let projectPinnedJSON = """
        {
          "id": "proj-1",
          "name": "vibemux",
          "rootPath": "/tmp/vibemux",
          "rootSessionId": "sess-root-1",
          "defaultBranch": "main",
          "autoMerge": true,
          "createdAt": 1764700000000,
          "activeSessions": 1,
          "pinnedAccountId": "claude-work"
        }
        """
        let decodedPinned = try JSONDecoder().decode(ProjectRecord.self, from: Data(projectPinnedJSON.utf8))
        #expect(decodedPinned.pinnedAccountId == "claude-work")

        let projectLegacyJSON = """
        {
          "id": "proj-2",
          "name": "legacy",
          "rootPath": "/tmp/legacy",
          "rootSessionId": "sess-root-2",
          "defaultBranch": "main",
          "autoMerge": false,
          "createdAt": 1764700000000,
          "activeSessions": 0
        }
        """
        let decodedLegacy = try JSONDecoder().decode(ProjectRecord.self, from: Data(projectLegacyJSON.utf8))
        #expect(decodedLegacy.pinnedAccountId == nil)

        let recorder = AccountAuthRequestRecorder()
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            sessionConfiguration: network
        )

        let snapshotJSON = sampleSnapshotJSON
        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            let method = request.httpMethod ?? "GET"
            let rawBody = readRequestBody(request)
            let jsonBody = (rawBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
            recorder.record(method: method, path: url.path, body: jsonBody)

            let makeResp: (Int, String) -> (HTTPURLResponse, Data) = { status, text in
                (
                    HTTPURLResponse(
                        url: url,
                        statusCode: status,
                        httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "application/json"]
                    )!,
                    Data(text.utf8)
                )
            }

            switch (method, url.path) {
            case ("GET", "/api/snapshot"):
                return makeResp(200, snapshotJSON)
            case ("PATCH", "/api/projects/proj-1/account"):
                if let acc = jsonBody["accountId"] as? String {
                    let body = """
                    {"ok":true,"project":{"id":"proj-1","name":"vibemux","rootPath":"/tmp/vibemux","rootSessionId":"sess-root-1","defaultBranch":"main","autoMerge":true,"createdAt":1764700000000,"activeSessions":1,"pinnedAccountId":"\(acc)"}}
                    """
                    return makeResp(200, body)
                } else {
                    #expect(jsonBody["accountId"] is NSNull)
                    let body = """
                    {"ok":true,"project":{"id":"proj-1","name":"vibemux","rootPath":"/tmp/vibemux","rootSessionId":"sess-root-1","defaultBranch":"main","autoMerge":true,"createdAt":1764700000000,"activeSessions":1,"pinnedAccountId":null}}
                    """
                    return makeResp(200, body)
                }
            default:
                throw URLError(.badURL)
            }
        }

        // Direct DaemonClient set & clear
        let pinned = try await client.setProjectPinnedAccount(projectId: "proj-1", accountId: "claude-work")
        #expect(pinned.pinnedAccountId == "claude-work")

        let cleared = try await client.setProjectPinnedAccount(projectId: "proj-1", accountId: nil)
        #expect(cleared.pinnedAccountId == nil)

        // VibemuxStore wrapper round-trip
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "vbm_test"),
            client: client
        )
        defer { store.stop() }
        let okPin = await store.setProjectPinnedAccount(projectId: "proj-1", accountId: "claude-personal")
        #expect(okPin == true)
        let okClear = await store.setProjectPinnedAccount(projectId: "proj-1", accountId: nil)
        #expect(okClear == true)

        let patchCalls = recorder.snapshot().filter { $0.method == "PATCH" && $0.path == "/api/projects/proj-1/account" }
        #expect(patchCalls.count == 4)
        #expect(patchCalls[0].body["accountId"] as? String == "claude-work")
        #expect(patchCalls[1].body["accountId"] is NSNull)
        #expect(patchCalls[2].body["accountId"] as? String == "claude-personal")
        #expect(patchCalls[3].body["accountId"] is NSNull)
    }

    // MARK: - M2 Security Audit Remediation Tests (#275 / #277)

    @Test("ExternalWindowInputFence blocks macOS escape shortcuts and layer>0 floating system overlays")
    func externalWindowEscapeShortcutsAndOverlayFailClosed() {
        let frame = CGRect(x: 100, y: 200, width: 800, height: 600)
        let target = ExternalWindowTarget(
            windowId: 4242,
            windowInstanceId: "inst-sec-1",
            ownerPid: 7777,
            appBundleId: "dev.vibemux.qa",
            title: "Fenced Window",
            frame: frame,
            scaleFactor: 2.0
        )
        let focusedSnapshot = ExternalWindowLiveSnapshot(
            accessibilityGranted: true,
            frontmostPid: 7777,
            frontmostWindowId: 4242,
            windowVisible: true,
            windowMinimized: false,
            windowClosed: false,
            secureInputActive: false,
            screenLocked: false,
            obscuredByOverlay: false,
            selectedWindowFrame: frame
        )

        // 1. OS global escape shortcuts MUST be blocked with `.forbiddenSystemShortcut`
        let forbiddenShortcuts: [(String, [GlassKeyModifier])] = [
            ("space", [.command]),
            (" ", [.command]),
            ("space", [.command, .option]),
            ("tab", [.command]),
            ("tab", [.command, .shift]),
            ("ArrowUp", [.control]),
            ("ArrowDown", [.control]),
            ("ArrowLeft", [.control]),
            ("ArrowRight", [.control]),
            ("left", [.control]),
            ("up", [.control, .shift]),
            ("escape", [.command, .option]),
            ("esc", [.command, .option]),
            ("q", [.command]),
            ("Q", [.command, .control]),
            ("h", [.command]),
            ("h", [.command, .option]),
            ("m", [.command]),
            ("m", [.command, .option]),
        ]
        for (key, mods) in forbiddenShortcuts {
            let ev = GlassInputEvent.key(key, modifiers: mods)
            #expect(
                ExternalWindowInputFence.isForbiddenOSShortcut(key: key, modifiers: mods) == true,
                "Expected forbidden OS shortcut: \(mods) + \(key)"
            )
            #expect(
                ExternalWindowInputFence.isForbiddenOSShortcut(event: ev) == true,
                "Expected forbidden OS shortcut event: \(mods) + \(key)"
            )
            #expect(
                ExternalWindowInputFence.evaluate(
                    selectedWindow: target,
                    snapshot: focusedSnapshot,
                    event: ev
                ) == .denied(.forbiddenSystemShortcut),
                "Fence must reject \(mods) + \(key) with .forbiddenSystemShortcut"
            )
        }

        // 2. Normal in-window keys and text MUST remain allowed
        let allowedEvents: [GlassInputEvent] = [
            .key("c", modifiers: [.command]),
            .key("v", modifiers: [.command]),
            .key("a", modifiers: [.command]),
            .key("z", modifiers: [.command]),
            .key("Enter"),
            .key("Escape"),
            .key("Tab"),
            .key("Space"),
            .key("ArrowUp"),
            .key("ArrowRight", modifiers: [.shift]),
            .key("ArrowLeft", modifiers: [.option]),
            .text("hello fenced window"),
        ]
        for ev in allowedEvents {
            #expect(ExternalWindowInputFence.isForbiddenOSShortcut(event: ev) == false)
            #expect(
                ExternalWindowInputFence.evaluate(
                    selectedWindow: target,
                    snapshot: focusedSnapshot,
                    event: ev
                ).isAllowed == true
            )
        }

        // 3. Benign macOS top menu-bar chrome & target app's own palette do NOT trigger false positives
        let benignOverlays: [ExternalWindowOverlayDescriptor] = [
            ExternalWindowOverlayDescriptor(
                windowId: 10,
                ownerPid: 100,
                ownerName: "Window Server",
                bundleId: nil,
                windowName: "Menubar",
                layer: 24,
                alpha: 1.0,
                bounds: CGRect(x: 0, y: 0, width: 1512, height: 33)
            ),
            ExternalWindowOverlayDescriptor(
                windowId: 11,
                ownerPid: 101,
                ownerName: "Control Center",
                bundleId: "com.apple.controlcenter",
                windowName: "Clock",
                layer: 25,
                alpha: 1.0,
                bounds: CGRect(x: 1360, y: 0, width: 154, height: 33)
            ),
            ExternalWindowOverlayDescriptor(
                windowId: 12,
                ownerPid: 100,
                ownerName: "Window Server",
                bundleId: nil,
                windowName: "StatusIndicator",
                layer: 2_147_483_630,
                alpha: 1.0,
                bounds: CGRect(x: 1336, y: 2, width: 29, height: 29)
            ),
            ExternalWindowOverlayDescriptor(
                windowId: 13,
                ownerPid: 7777,
                ownerName: "QA App",
                bundleId: "dev.vibemux.qa",
                windowName: "Inspector Palette",
                layer: 3,
                alpha: 1.0,
                bounds: CGRect(x: 200, y: 240, width: 220, height: 140)
            ),
        ]
        #expect(
            ExternalWindowInputFence.hasBlockingSystemOverlay(
                targetWindowId: target.windowId,
                targetOwnerPid: target.ownerPid,
                targetFrame: frame,
                windowsAboveTarget: benignOverlays
            ) == false
        )

        // 4. Active Spotlight floating panel fails closed EVEN without geometric intersection
        let spotlightNonOverlapping = ExternalWindowOverlayDescriptor(
            windowId: 900,
            ownerPid: 500,
            ownerName: "Spotlight",
            bundleId: "com.apple.Spotlight",
            windowName: "Spotlight",
            layer: 23,
            alpha: 1.0,
            bounds: CGRect(x: 1000, y: 120, width: 680, height: 56)
        )
        #expect(
            ExternalWindowInputFence.hasBlockingSystemOverlay(
                targetWindowId: target.windowId,
                targetOwnerPid: target.ownerPid,
                targetFrame: frame,
                windowsAboveTarget: benignOverlays + [spotlightNonOverlapping]
            ) == true
        )

        // 5. Active Control Center dropdown fails closed
        let controlCenterPanel = ExternalWindowOverlayDescriptor(
            windowId: 901,
            ownerPid: 101,
            ownerName: "Control Center",
            bundleId: "com.apple.controlcenter",
            windowName: "Control Center",
            layer: 25,
            alpha: 1.0,
            bounds: CGRect(x: 1120, y: 38, width: 340, height: 420)
        )
        #expect(
            ExternalWindowInputFence.hasBlockingSystemOverlay(
                targetWindowId: target.windowId,
                targetOwnerPid: target.ownerPid,
                targetFrame: frame,
                windowsAboveTarget: benignOverlays + [controlCenterPanel]
            ) == true
        )

        // 6. Foreign layer > 0 floating window overlapping the picked window bounds fails closed
        let foreignFloatingOverlay = ExternalWindowOverlayDescriptor(
            windowId: 902,
            ownerPid: 8888,
            ownerName: "ThirdPartyHUD",
            bundleId: "com.example.hud",
            windowName: "Quick Panel",
            layer: 3,
            alpha: 1.0,
            bounds: CGRect(x: 450, y: 350, width: 300, height: 180)
        )
        #expect(
            ExternalWindowInputFence.hasBlockingSystemOverlay(
                targetWindowId: target.windowId,
                targetOwnerPid: target.ownerPid,
                targetFrame: frame,
                windowsAboveTarget: benignOverlays + [foreignFloatingOverlay]
            ) == true
        )

        // 7. Fence denies with `.obscuredByOverlay` even when frontmostPid & frontmostWindowId match
        let obscuredSnapshot = ExternalWindowLiveSnapshot(
            accessibilityGranted: true,
            frontmostPid: 7777,
            frontmostWindowId: 4242,
            windowVisible: true,
            windowMinimized: false,
            windowClosed: false,
            secureInputActive: false,
            screenLocked: false,
            obscuredByOverlay: true,
            selectedWindowFrame: frame
        )
        #expect(
            ExternalWindowInputFence.evaluate(
                selectedWindow: target,
                snapshot: obscuredSnapshot,
                event: .text("should never reach Spotlight")
            ) == .denied(.obscuredByOverlay)
        )
    }

    @Test("ExternalWindowInputFence macOS 15.0-15.1 fallback matches strictly by size within 2pt and fails closed when ambiguous")
    func externalWindowFallbackResolutionFailsClosed() {
        let winA = ExternalWindowTarget(
            windowId: 101,
            windowInstanceId: "inst-a",
            ownerPid: 1111,
            appBundleId: "com.apple.Terminal",
            title: "Terminal A",
            frame: CGRect(x: 640, y: 320, width: 900, height: 600)
        )
        let winB = ExternalWindowTarget(
            windowId: 102,
            windowInstanceId: "inst-b",
            ownerPid: 2222,
            appBundleId: "com.apple.Safari",
            title: "Safari B",
            frame: CGRect(x: 10, y: 40, width: 901.5, height: 598.5)
        )
        let winDifferentSize = ExternalWindowTarget(
            windowId: 103,
            windowInstanceId: "inst-c",
            ownerPid: 3333,
            appBundleId: "com.apple.Notes",
            title: "Notes",
            frame: CGRect(x: 0, y: 0, width: 905, height: 600)
        )

        // 1. Unique size match within <= 2pt succeeds regardless of global screen origin (ignoring local (0,0) contentRect origin)
        let uniqueResult = ExternalWindowInputFence.resolveUniqueSizeMatch(
            contentSize: CGSize(width: 900, height: 600),
            candidates: [winA, winDifferentSize]
        )
        #expect(uniqueResult == .success(winA))

        // 2. Two windows within <= 2pt size tolerance MUST fail closed (ambiguous) — never pick wrong window/PID
        let ambiguousResult = ExternalWindowInputFence.resolveUniqueSizeMatch(
            contentSize: CGSize(width: 900, height: 600),
            candidates: [winA, winB]
        )
        #expect(ambiguousResult == .failure(.ambiguousWindowMatch(count: 2)))

        // 3. No window within <= 2pt (even if at origin (0,0)!) MUST fail closed
        let noMatchResult = ExternalWindowInputFence.resolveUniqueSizeMatch(
            contentSize: CGSize(width: 900, height: 600),
            candidates: [winDifferentSize]
        )
        #expect(noMatchResult == .failure(.noMatchingWindow))

        // 4. Invalid content size fails closed
        #expect(
            ExternalWindowInputFence.resolveUniqueSizeMatch(
                contentSize: CGSize(width: 0, height: 0),
                candidates: [winA]
            ) == .failure(.invalidContentSize)
        )
    }

    @Test("DaemonClient TLS pin override isolation prevents cross-host pin leakage and guards stale VIBEMUX_URL UserDefaults pin")
    func daemonClientTLSPinOverrideIsolationAndEnvGuard() async throws {
        let fpA = String(repeating: "A", count: 64)
        let fpB = String(repeating: "B", count: 64)

        // 1. Configured to Host A (fpA), calling Host B (overrideBaseURL != nil) with nil pin -> dedicated session with nil pin!
        let crossHostUnpinned = DaemonClient.resolveTLSSessionPlan(
            configuredFingerprintSha256: fpA,
            hasOverrideBaseURL: true,
            overrideTLSFingerprintSha256: nil
        )
        #expect(crossHostUnpinned.useDedicatedSession == true)
        #expect(crossHostUnpinned.effectiveFingerprintSha256 == nil)

        // 2. Configured to Host A (fpA), calling Host B with fpB -> dedicated session pinned strictly to fpB
        let crossHostPinned = DaemonClient.resolveTLSSessionPlan(
            configuredFingerprintSha256: fpA,
            hasOverrideBaseURL: true,
            overrideTLSFingerprintSha256: fpB
        )
        #expect(crossHostPinned.useDedicatedSession == true)
        #expect(crossHostPinned.effectiveFingerprintSha256 == fpB)

        // 3. Explicit overrideTLSFingerprintSha256 preserved EVEN when overrideBaseURL == nil
        let sameHostOverridePin = DaemonClient.resolveTLSSessionPlan(
            configuredFingerprintSha256: fpA,
            hasOverrideBaseURL: false,
            overrideTLSFingerprintSha256: fpB
        )
        #expect(sameHostOverridePin.useDedicatedSession == true)
        #expect(sameHostOverridePin.effectiveFingerprintSha256 == fpB)

        let unpinnedConfigExplicitOverride = DaemonClient.resolveTLSSessionPlan(
            configuredFingerprintSha256: nil,
            hasOverrideBaseURL: false,
            overrideTLSFingerprintSha256: fpB
        )
        #expect(unpinnedConfigExplicitOverride.useDedicatedSession == true)
        #expect(unpinnedConfigExplicitOverride.effectiveFingerprintSha256 == fpB)

        // 4. Normal request with no overrides reuses configured session & pin
        let normalPlan = DaemonClient.resolveTLSSessionPlan(
            configuredFingerprintSha256: fpA,
            hasOverrideBaseURL: false,
            overrideTLSFingerprintSha256: nil
        )
        #expect(normalPlan.useDedicatedSession == false)
        #expect(normalPlan.effectiveFingerprintSha256 == fpA)

        // 5. DaemonConnectionConfig.loadDefault() MUST NOT inherit stale UserDefaults pin when VIBEMUX_URL targets a different host
        let suite = UserDefaults(suiteName: "dev.vibemux.test.tls.override.\(UUID().uuidString)")!
        let savedHostA = DaemonConnectionConfig(
            baseURL: "https://host-a.example:4390",
            bearerToken: "",
            tlsFingerprintSha256: fpA
        )
        savedHostA.persist(defaults: suite)

        // Different HTTPS host via VIBEMUX_URL without VIBEMUX_TLS_FINGERPRINT_SHA256 -> pin cleared (nil)
        let envHostB = DaemonConnectionConfig.loadDefault(
            environment: ["VIBEMUX_URL": "https://host-b.example:4390"],
            defaults: suite,
            readKeychain: false
        )
        #expect(envHostB.baseURL == "https://host-b.example:4390")
        #expect(envHostB.tlsFingerprintSha256 == nil)

        // Different port on same hostname -> pin cleared (nil)
        let envDifferentPort = DaemonConnectionConfig.loadDefault(
            environment: ["VIBEMUX_URL": "https://host-a.example:5443"],
            defaults: suite,
            readKeychain: false
        )
        #expect(envDifferentPort.tlsFingerprintSha256 == nil)

        // Same HTTPS origin -> inherits saved pin
        let envSameOrigin = DaemonConnectionConfig.loadDefault(
            environment: ["VIBEMUX_URL": "https://host-a.example:4390/"],
            defaults: suite,
            readKeychain: false
        )
        #expect(envSameOrigin.tlsFingerprintSha256 == fpA)

        // Different host WITH explicit VIBEMUX_TLS_FINGERPRINT_SHA256 -> uses explicit env pin
        let envHostBExplicit = DaemonConnectionConfig.loadDefault(
            environment: [
                "VIBEMUX_URL": "https://host-b.example:4390",
                "VIBEMUX_TLS_FINGERPRINT_SHA256": fpB,
            ],
            defaults: suite,
            readKeychain: false
        )
        #expect(envHostBExplicit.tlsFingerprintSha256 == fpB)

        // 6. End-to-end redeemPairing against Host B via dedicated ephemeral session leaves Host A config untouched
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(
                baseURL: "https://host-a.example:4390",
                bearerToken: "vbm_host_a",
                tlsFingerprintSha256: fpA
            ),
            sessionConfiguration: network
        )
        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            #expect(url.host == "host-b.example")
            #expect(url.path == "/api/pair/redeem")
            let body = #"{"ok":true,"token":"vbm_host_b","baseUrl":"https://host-b.example:4390","deviceId":"dev-1","label":"Phone"}"#
            let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
            return (resp, Data(body.utf8))
        }
        let redeemed = try await client.redeemPairing(
            targetBaseURL: "https://host-b.example:4390",
            code: "VBM-1234",
            label: "Phone",
            tlsFingerprintSha256: nil
        )
        #expect(redeemed.token == "vbm_host_b")
        #expect(await client.currentConfig().tlsFingerprintSha256 == fpA)
    }

    @MainActor
    @Test("OfficialAuthURLValidator enforces 2048-char cap, rejects percent-encoded hosts, and clamps strictly to provider-scoped defaults")
    func officialAuthURLValidatorParityAndProviderScopedClamping() async throws {
        // 1. 2048-char max URL length parity with daemon accountAuth.ts
        let basePrefix = "https://claude.ai/login?state="
        let exact2048 = basePrefix + String(repeating: "a", count: 2048 - basePrefix.count)
        let over2048 = basePrefix + String(repeating: "a", count: 2049 - basePrefix.count)
        #expect(exact2048.count == 2048)
        #expect(over2048.count == 2049)
        #expect(OfficialAuthURLValidator.validatedURL(exact2048) != nil)
        #expect(OfficialAuthURLValidator.validatedURL(over2048) == nil)

        // 2. Reject percent-encoded hostnames (`%` in host/authority) while still allowing percent-encoding in query/path
        let percentHosts = [
            "https://%63laude.ai/login",
            "https://claude.%61i/login",
            "https://claude.ai%2f.evil.com/login",
            "https://accounts.google.com%00.evil.com/o/oauth2",
        ]
        for raw in percentHosts {
            #expect(
                OfficialAuthURLValidator.validatedURL(raw) == nil,
                "Percent-encoded host must be rejected: \(raw)"
            )
        }
        #expect(OfficialAuthURLValidator.validatedURL("https://claude.ai/login?redirect=%2Fchat") != nil)

        // 3. clampedAllowedHosts NEVER widens back to all 7 hosts when intersection is empty
        #expect(OfficialAuthURLValidator.clampedAllowedHosts(["evil.example", "phish.test"]) == [])
        #expect(
            OfficialAuthURLValidator.clampedAllowedHosts(["evil.example", "chatgpt.com"], for: .anthropic)
                == OfficialAuthURLValidator.defaultAllowedHosts(for: .anthropic)
        )
        #expect(
            !OfficialAuthURLValidator.clampedAllowedHosts(["evil.example", "chatgpt.com"], for: .anthropic)
                .contains("chatgpt.com")
        )
        #expect(
            OfficialAuthURLValidator.clampedAllowedHosts(["claude.ai", "chatgpt.com"], for: .google, includeGoogleSSO: true)
                == ["accounts.google.com"]
        )

        // 4. AccountAuthProfileStatus.resolvedAllowedHosts & AccountReauthRunPublic.validatedDetectedAuthURL stay provider-scoped
        let poisonedGoogleProfile = AccountAuthProfileStatus(
            accountId: "google-work",
            provider: .google,
            label: "Google Work",
            profileDir: "",
            profileDirExists: true,
            browserProfileUuid: AccountBrowserProfileIdentity.uuidString(forAccountId: "google-work"),
            authState: .needsReauth,
            authStateReason: "Expired",
            officialLoginUrl: "https://chatgpt.com/login",
            allowedAuthHosts: ["evil.example", "claude.ai", "chatgpt.com"],
            cliLoginCommand: "agy auth login"
        )
        #expect(poisonedGoogleProfile.resolvedAllowedHosts == ["accounts.google.com"])
        #expect(poisonedGoogleProfile.validatedOfficialLoginURL?.host == "accounts.google.com")

        let crossProviderRun = AccountReauthRunPublic(
            runId: "run-cross-1",
            accountId: "google-work",
            provider: .google,
            method: .cliLogin,
            status: .awaitingUser,
            cliCommand: "agy auth login",
            detectedAuthUrl: "https://claude.ai/login",
            startedAt: 1,
            updatedAt: 1
        )
        #expect(crossProviderRun.validatedDetectedAuthURL == nil)

        // 5. IsolatedAuthWebController.reloadOrStop validates against provider-scoped allowedHosts
        let testReloadAccountId = "unit-test-reload-scope-\(UUID().uuidString.prefix(8))"
        let webController = IsolatedAuthWebController(
            allowedHosts: OfficialAuthURLValidator.defaultAllowedHosts(for: .anthropic)
        )
        let webView = WKWebView(
            frame: .zero,
            configuration: AccountIsolatedWebProfileManager.shared.makeWebViewConfiguration(
                forAccountId: testReloadAccountId
            )
        )
        webController.webView = webView
        webController.currentURLString = "https://chatgpt.com/auth/login"
        webController.reloadOrStop(allowedHosts: OfficialAuthURLValidator.defaultAllowedHosts(for: .anthropic))
        #expect(webController.blockedNavigationNotice != nil)
        try? await AccountIsolatedWebProfileManager.shared.clearProfileData(forAccountId: testReloadAccountId)
    }

    @Test("GlassBinaryStreamParser read-cursor compaction, GlassNALFraming zero-copy helpers, and scope dedup stay byte-exact")
    func windowGlassParserCompactionAndHotPathIntegrity() throws {
        // 1. Stream > 150 KiB across odd chunk boundaries so compaction triggers multiple times WITH unread trailing bytes.
        var expectedPackets: [GlassFramePacket] = []
        var wireStream = Data()
        for seq in UInt32(1) ... UInt32(40) {
            let payloadSize = 4_096 + Int(seq % 17)
            let payload = Data((0 ..< payloadSize).map { UInt8(($0 &+ Int(seq)) & 0xFF) })
            let header = GlassFrameHeader(
                flags: seq == 1 ? [.keyframe] : [],
                codec: seq.isMultiple(of: 2) ? .hevc : .h264,
                frameSeq: seq,
                echoInputSeq: seq,
                captureMs: 1_764_700_000_000 + UInt64(seq * 16),
                encodeUs: 850 + seq,
                serverRelayUs: 120 + seq,
                widthPx: 960,
                heightPx: 600,
                payloadLen: UInt32(payload.count),
                controlEpoch: 2
            )
            let packet = GlassFramePacket(header: header, payload: payload)
            expectedPackets.append(packet)
            wireStream.append(try GlassBinaryFrameCodec.encode(packet))
        }

        var parser = GlassBinaryStreamParser()
        var decoded: [GlassFramePacket] = []
        let chunkSizes = [17, 1_500, 4_000, 7_777, 13_333, 25_000]
        var offset = 0
        var chunkIdx = 0
        while offset < wireStream.count {
            let step = chunkSizes[chunkIdx % chunkSizes.count]
            let end = min(offset + step, wireStream.count)
            decoded.append(contentsOf: try parser.append(Data(wireStream[offset ..< end])))
            offset = end
            chunkIdx += 1
        }
        #expect(decoded.count == expectedPackets.count)
        #expect(decoded == expectedPackets)
        #expect(parser.bufferedUnreadBytes == 0)

        // Feed partial header, verify bufferedUnreadBytes, then reset() clears read cursor & buffer cleanly.
        let partial = Data(wireStream.prefix(20))
        let partialOut = try parser.append(partial)
        #expect(partialOut.isEmpty)
        #expect(parser.bufferedUnreadBytes == 20)
        parser.reset()
        #expect(parser.bufferedUnreadBytes == 0)
        let afterReset = try parser.append(try GlassBinaryFrameCodec.encode(expectedPackets[0]))
        #expect(afterReset == [expectedPackets[0]])

        // 2. GlassNALFraming Annex-B (3-byte + 4-byte start codes) <-> length-prefixed round-trip
        let naluA = Data([0x67, 0x64, 0x00, 0x1F, 0xAC])
        let naluB = Data([0x68, 0xEE, 0x3C, 0xB0])
        let naluC = Data([0x65, 0x88, 0x84, 0x01, 0x02, 0x03])
        var mixedAnnexB = Data([0x00, 0x00, 0x00, 0x01])
        mixedAnnexB.append(naluA)
        mixedAnnexB.append(contentsOf: [0x00, 0x00, 0x01])
        mixedAnnexB.append(naluB)
        mixedAnnexB.append(contentsOf: [0x00, 0x00, 0x00, 0x01])
        mixedAnnexB.append(naluC)

        let split = GlassNALFraming.splitAnnexBNALUnits(mixedAnnexB)
        #expect(split == [naluA, naluB, naluC])
        let lengthPrefixed = GlassNALFraming.nalUnitsToLengthPrefixed(split)
        let roundTrippedAnnexB = GlassNALFraming.lengthPrefixedToAnnexB(lengthPrefixed)
        #expect(GlassNALFraming.splitAnnexBNALUnits(roundTrippedAnnexB) == [naluA, naluB, naluC])

        // 3. DeviceGrantScope pure-Swift order-preserving dedup
        #expect(
            DeviceGrantScope.sanitizeRequestedScopes(["glass:watch", "admin", "read", "glass:watch", "chat"])
                == ["glass:watch", "read", "chat"]
        )
        #expect(DeviceGrantScope.sanitizeRequestedScopes(["admin", "invalid"]) == DeviceGrantScope.defaultWatchOnlyScopes)

        #if os(macOS)
        // 4. SyntheticGlassRenderer renders 60 consecutive frames cleanly using cached CTFont & CGColorSpace
        let pb = try WindowGlassPixelBufferFactory.makeIOSurfaceBGRA(width: 640, height: 400)
        var synthState = SyntheticGlassWindowState()
        for frame in UInt32(1) ... UInt32(60) {
            synthState.frameSeq = frame
            synthState.scrollOffset = Double(frame * 15)
            SyntheticGlassRenderer.render(state: synthState, codec: .h264, statusLabel: "BENCH", into: pb)
        }
        CVPixelBufferLockBaseAddress(pb, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pb, .readOnly) }
        let base = try #require(CVPixelBufferGetBaseAddress(pb))
        let firstPixel = base.assumingMemoryBound(to: UInt8.self)
        // BGRA obsidian backdrop (#0B0C0E -> B=14, G=12, R=11, A=255)
        #expect(firstPixel[0] == 14 && firstPixel[1] == 12 && firstPixel[2] == 11 && firstPixel[3] == 255)
        #endif
    }

    @Test("DaemonClient.deleteProject sends DELETE /api/projects/<id> with Bearer auth and VibemuxStore.deleteProject cleans up state")
    @MainActor
    func deleteProjectClientAndStoreCleanup() async throws {
        final class DeleteProjectMockState: @unchecked Sendable {
            private let lock = NSLock()
            var requests: [(method: String, path: String, auth: String?)] = []
            var deletedProjectIds: Set<String> = []
            var denyNextDelete = false

            func record(method: String, path: String, auth: String?) {
                lock.lock()
                requests.append((method, path, auth))
                lock.unlock()
            }

            func snapshotRequests() -> [(method: String, path: String, auth: String?)] {
                lock.lock()
                defer { lock.unlock() }
                return requests
            }

            func markDeleted(_ id: String) {
                lock.lock()
                deletedProjectIds.insert(id)
                lock.unlock()
            }

            func isDeleted(_ id: String) -> Bool {
                lock.lock()
                defer { lock.unlock() }
                return deletedProjectIds.contains(id)
            }

            func setDenyNextDelete(_ deny: Bool) {
                lock.lock()
                denyNextDelete = deny
                lock.unlock()
            }

            func shouldDenyDelete() -> Bool {
                lock.lock()
                defer { lock.unlock() }
                return denyNextDelete
            }
        }

        let baseObj = try #require(
            try JSONSerialization.jsonObject(with: Data(sampleSnapshotJSON.utf8)) as? [String: Any]
        )
        var emptyObj = baseObj
        emptyObj["projects"] = []
        emptyObj["sessions"] = []
        emptyObj["worktrees"] = []
        let emptySnapshotData = try JSONSerialization.data(withJSONObject: emptyObj)
        let fullSnapshotData = Data(sampleSnapshotJSON.utf8)

        let state = DeleteProjectMockState()
        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let token = "vbm_delete_test_token"
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: token),
            sessionConfiguration: network
        )

        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            let method = request.httpMethod ?? "GET"
            let auth = request.value(forHTTPHeaderField: "Authorization")
            state.record(method: method, path: url.path, auth: auth)

            let makeResp: (Int, Data) -> (HTTPURLResponse, Data) = { status, data in
                (
                    HTTPURLResponse(
                        url: url,
                        statusCode: status,
                        httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "application/json"]
                    )!,
                    data
                )
            }

            if method == "GET", url.path == "/api/snapshot" {
                return makeResp(200, state.isDeleted("vibemux-demo") ? emptySnapshotData : fullSnapshotData)
            }

            if method == "DELETE", url.path.hasPrefix("/api/projects/") {
                if state.shouldDenyDelete() {
                    let denied = #"{"error":"Host admin required to delete projects","code":"ADMIN_REQUIRED"}"#
                    return makeResp(403, Data(denied.utf8))
                }
                let deletedId = String(url.path.dropFirst("/api/projects/".count))
                state.markDeleted(deletedId)
                let body = """
                {"ok":true,"projectId":"\(deletedId)","removedSessions":2,"removedWorktrees":1}
                """
                return makeResp(200, Data(body.utf8))
            }

            return makeResp(404, Data(#"{"error":"not found"}"#.utf8))
        }

        // 1. Direct DaemonClient DELETE round-trip + Bearer header verification
        let direct = try await client.deleteProject(projectId: "qa-workspace")
        #expect(direct == ProjectDeleteResponse(ok: true, projectId: "qa-workspace", removedSessions: 2, removedWorktrees: 1))

        // 2. Direct DaemonClient 403 ADMIN_REQUIRED propagation
        state.setDenyNextDelete(true)
        do {
            _ = try await client.deleteProject(projectId: "qa-workspace")
            Issue.record("Expected 403 ADMIN_REQUIRED error")
        } catch let error as DaemonClientError {
            #expect(error.httpStatus == 403)
            #expect(error.errorCode == "ADMIN_REQUIRED")
        }
        state.setDenyNextDelete(false)

        // 3. VibemuxStore.deleteProject clears selectedSessionId, caches, refreshes snapshot, and sets success banner
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: token),
            client: client
        )
        defer { store.stop() }

        let loaded = await store.refreshSnapshot()
        #expect(loaded == true)
        let targetProject = try #require(store.projects.first(where: { $0.id == "vibemux-demo" }))
        store.selectSession("sess-child-codex")
        store.sessionBuffers["sess-child-codex"] = "live output"
        #expect(store.selectedSessionId == "sess-child-codex")

        let removed = await store.deleteProject(targetProject)
        #expect(removed == true)
        #expect(store.projects.isEmpty)
        #expect(store.selectedSessionId == nil)
        #expect(store.sessionBuffers["sess-child-codex"] == nil)
        #expect(store.banner?.kind == .success)
        #expect(store.banner?.message == "Removed workspace vibemux-demo")

        // 4. VibemuxStore.deleteProject error banner when daemon rejects delete
        state.setDenyNextDelete(true)
        let deniedResult = await store.deleteProject(targetProject)
        #expect(deniedResult == false)
        #expect(store.banner?.kind == .error)
        #expect(store.banner?.message.contains("ADMIN_REQUIRED") == true)

        let deleteRequests = state.snapshotRequests().filter { $0.method == "DELETE" }
        #expect(deleteRequests.count == 4)
        #expect(deleteRequests[0].path == "/api/projects/qa-workspace")
        #expect(deleteRequests[0].auth == "Bearer \(token)")
        #expect(deleteRequests[2].path == "/api/projects/vibemux-demo")
        #expect(deleteRequests[2].auth == "Bearer \(token)")
    }

    // MARK: - T3 Structured Turns, Plan Mode, Provider Hot-Swap, Git Ship & Project Scripts Tests

    @Test("Decodes all 12 StructuredItem kinds, unknown fallback, SessionRecord additive fields, Git Ship, and ProjectScript DTOs")
    func structuredAndGitShipDtoDecoding() throws {
        let decoder = JSONDecoder()

        let turnsJSON = #"""
        {
          "ok": true,
          "sessionId": "sess-struct-1",
          "turns": [
            {
              "id": "turn-1",
              "sessionId": "sess-struct-1",
              "ordinal": 1,
              "harness": "claude",
              "modelId": "claude-sonnet-4-5",
              "reasoningEffort": "high",
              "interactionMode": "plan",
              "status": "completed",
              "checkpointTurn": 1,
              "tokenUsage": { "inputTokens": 1200, "outputTokens": 450, "totalTokens": 1650, "costUsd": 0.012 },
              "startedAt": 1700000000000,
              "completedAt": 1700000012000
            }
          ],
          "items": [
            { "id": "i1", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 1, "status": "completed", "createdAt": 1, "updatedAt": 1, "type": "user_message", "text": "Build auth" },
            { "id": "i2", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 2, "status": "completed", "createdAt": 2, "updatedAt": 2, "type": "reasoning", "text": "Checking files", "streaming": false },
            { "id": "i3", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 3, "status": "completed", "createdAt": 3, "updatedAt": 3, "type": "assistant_message", "text": "Here is the plan.", "phase": "final_answer", "streaming": false },
            { "id": "i4", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 4, "status": "completed", "createdAt": 4, "updatedAt": 4, "type": "command_execution", "command": "swift test", "output": "Passed", "exitCode": 0, "truncated": false },
            { "id": "i5", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 5, "status": "completed", "createdAt": 5, "updatedAt": 5, "type": "file_change", "path": "Sources/Auth.swift", "operation": "modify", "additions": 18, "deletions": 4 },
            { "id": "i6", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 6, "status": "completed", "createdAt": 6, "updatedAt": 6, "type": "tool_call", "toolName": "read_file", "inputSummary": "Auth.swift", "outputSummary": "42 lines" },
            { "id": "i7", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 7, "status": "completed", "createdAt": 7, "updatedAt": 7, "type": "todo_list", "explanation": "Rollout steps", "steps": [{ "id": "s1", "text": "Wire DTOs", "status": "completed" }] },
            { "id": "i8", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 8, "status": "completed", "createdAt": 8, "updatedAt": 8, "type": "proposed_plan", "planId": "plan-1", "markdown": "## Plan\n- Step 1", "streaming": false, "planStatus": "active" },
            { "id": "i9", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 9, "status": "waiting", "createdAt": 9, "updatedAt": 9, "type": "approval_request", "requestId": "req-1", "kind": "command", "prompt": "Run tests?", "command": "pnpm test", "options": [{ "id": "o1", "label": "Accept", "decision": "accept" }] },
            { "id": "i10", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 10, "status": "waiting", "createdAt": 10, "updatedAt": 10, "type": "user_input_request", "requestId": "req-2", "questions": [{ "id": "q1", "question": "Pick target", "options": [{ "label": "iOS" }, { "label": "macOS" }] }] },
            { "id": "i11", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 11, "status": "completed", "createdAt": 11, "updatedAt": 11, "type": "handoff", "fromHarness": "claude", "toHarness": "codex", "summary": "Handed off context" },
            { "id": "i12", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 12, "status": "failed", "createdAt": 12, "updatedAt": 12, "type": "error", "message": "Rate limited", "failureClass": "usage_limit", "resetAt": 1700003600000 },
            { "id": "i13", "sessionId": "sess-struct-1", "turnId": "turn-1", "ordinal": 13, "status": "completed", "createdAt": 13, "updatedAt": 13, "type": "future_widget_v2", "summary": "Forward compatible payload" }
          ]
        }
        """#

        let response = try decoder.decode(StructuredTurnsResponse.self, from: Data(turnsJSON.utf8))
        #expect(response.turns.count == 1)
        #expect(response.turns[0].interactionMode == .plan)
        #expect(response.turns[0].reasoningEffort == .high)
        #expect(response.turns[0].tokenUsage?.compactLabel == "1.6k tok" || response.turns[0].tokenUsage?.compactLabel == "1.7k tok")
        #expect(response.items.count == 13)

        if case .proposedPlan(let planId, let md, let streaming, let planStatus) = response.items[7].kind {
            #expect(planId == "plan-1")
            #expect(md.contains("Step 1"))
            #expect(!streaming)
            #expect(planStatus == .active)
        } else {
            Issue.record("Expected proposedPlan at index 7")
        }

        if case .error(let msg, let failureClass, let resetAt) = response.items[11].kind {
            #expect(msg == "Rate limited")
            #expect(failureClass == .usageLimit)
            #expect(resetAt == 1700003600000)
        } else {
            Issue.record("Expected error item at index 11")
        }

        if case .unknown(let rawType, let summary) = response.items[12].kind {
            #expect(rawType == "future_widget_v2")
            #expect(summary == "Forward compatible payload")
        } else {
            Issue.record("Expected unknown fallback item at index 12")
        }

        let shipStatusJSON = #"""
        {
          "ok": true,
          "sessionId": "sess-struct-1",
          "status": {
            "isRepo": true,
            "branch": "feat/structured",
            "defaultBranch": "main",
            "isDefaultBranch": false,
            "hasUpstream": true,
            "upstreamRef": "origin/feat/structured",
            "hasPrimaryRemote": true,
            "primaryRemote": "origin",
            "dirty": true,
            "aheadCount": 2,
            "behindCount": 0,
            "aheadOfDefaultCount": 2,
            "files": [{ "path": "Sources/A.swift", "status": "M.", "staged": true, "unstaged": false, "untracked": false }],
            "pr": null,
            "prTemplatePath": ".github/PULL_REQUEST_TEMPLATE.md",
            "prTemplate": "## Summary",
            "quickAction": "commit_push_pr"
          }
        }
        """#
        let gitStatusResp = try decoder.decode(SessionGitStatusResponse.self, from: Data(shipStatusJSON.utf8))
        #expect(gitStatusResp.status.quickAction == .commitPushPr)
        #expect(gitStatusResp.status.quickAction.displayTitle == "Commit, Push & PR")
        #expect(gitStatusResp.status.prTemplatePath == ".github/PULL_REQUEST_TEMPLATE.md")

        let diffJSON = #"""
        {
          "sessionId": "sess-struct-1",
          "scope": "branch",
          "fromTurn": null,
          "toTurn": null,
          "files": [{ "path": "Sources/A.swift", "additions": 10, "deletions": 2 }],
          "patch": "+line",
          "truncated": false
        }
        """#
        let diff = try decoder.decode(SessionDiffResponse.self, from: Data(diffJSON.utf8))
        #expect(diff.scope == .branch)
        #expect(diff.files.count == 1)

        let scriptsJSON = #"""
        {
          "ok": true,
          "projectId": "proj-1",
          "scripts": [
            { "id": "dev", "name": "Dev", "command": "pnpm dev", "icon": "play", "source": "package_json", "previewUrl": "http://127.0.0.1:3000", "autoOpenPreview": true }
          ]
        }
        """#
        let scriptsResp = try decoder.decode(ProjectScriptsResponse.self, from: Data(scriptsJSON.utf8))
        #expect(scriptsResp.scripts.count == 1)
        #expect(scriptsResp.scripts[0].icon == .play)
        #expect(scriptsResp.scripts[0].autoOpenPreview == true)
    }

    @Test("Parses all 7 structured and git SSE frames via SSEParser + DaemonClient.decodeSessionStreamEnvelope")
    func structuredSessionSseParsing() throws {
        var parser = SSEParser()
        let rawLines = [
            "event: turn.upsert",
            #"data: {"type":"turn.upsert","sessionId":"sess-1","turn":{"id":"t1","sessionId":"sess-1","ordinal":1,"harness":"claude","interactionMode":"build","status":"running","startedAt":100},"ts":100}"#,
            "",
            "event: item.upsert",
            #"data: {"type":"item.upsert","sessionId":"sess-1","item":{"id":"i1","sessionId":"sess-1","turnId":"t1","ordinal":1,"status":"running","createdAt":101,"updatedAt":101,"type":"assistant_message","text":"Hello ","streaming":true},"ts":101}"#,
            "",
            "event: item.delta",
            #"data: {"type":"item.delta","sessionId":"sess-1","turnId":"t1","itemId":"i1","field":"text","delta":"world!","ts":102}"#,
            "",
            "event: approval.requested",
            #"data: {"type":"approval.requested","sessionId":"sess-1","turnId":"t1","itemId":"i2","requestId":"req-9","kind":"command","prompt":"Allow cargo test?","ts":103}"#,
            "",
            "event: approval.resolved",
            #"data: {"type":"approval.resolved","sessionId":"sess-1","turnId":"t1","itemId":"i2","requestId":"req-9","decision":"accept","ts":104}"#,
            "",
            "event: usage.updated",
            #"data: {"type":"usage.updated","sessionId":"sess-1","turnId":"t1","tokenUsage":{"inputTokens":500,"outputTokens":200,"totalTokens":700},"ts":105}"#,
            "",
            "event: git.action.progress",
            #"data: {"type":"git.action.progress","sessionId":"sess-1","action":"commit_push_pr","phase":"push","status":"completed","message":"Pushed origin/feat","ts":106}"#,
            "",
        ]

        var envelopes: [SessionStreamEnvelope] = []
        for line in rawLines {
            if let frame = parser.feedLine(line),
               let env = DaemonClient.decodeSessionStreamEnvelope(frame: frame, sessionId: "sess-1")
            {
                envelopes.append(env)
            }
        }

        #expect(envelopes.count == 7)
        if case .structured(.turnUpsert(let sid, let turn, _)) = envelopes[0] {
            #expect(sid == "sess-1")
            #expect(turn.id == "t1")
        } else { Issue.record("Expected turnUpsert") }

        if case .structured(.itemUpsert(_, let item, _)) = envelopes[1] {
            #expect(item.id == "i1")
        } else { Issue.record("Expected itemUpsert") }

        if case .structured(.itemDelta(_, let turnId, let itemId, let field, let delta, _)) = envelopes[2] {
            #expect(turnId == "t1")
            #expect(itemId == "i1")
            #expect(field == .text)
            #expect(delta == "world!")
        } else { Issue.record("Expected itemDelta") }

        if case .structured(.approvalRequested(let req)) = envelopes[3] {
            #expect(req.requestId == "req-9")
            #expect(req.kind == .command)
        } else { Issue.record("Expected approvalRequested") }

        if case .structured(.approvalResolved(let res)) = envelopes[4] {
            #expect(res.requestId == "req-9")
            #expect(res.decision == .accept)
        } else { Issue.record("Expected approvalResolved") }

        if case .structured(.usageUpdated(_, let turnId, let usage, _)) = envelopes[5] {
            #expect(turnId == "t1")
            #expect(usage.totalTokens == 700)
        } else { Issue.record("Expected usageUpdated") }

        if case .structured(.gitActionProgress(let progress)) = envelopes[6] {
            #expect(progress.phase == .push)
            #expect(progress.status == .completed)
            #expect(progress.message == "Pushed origin/feat")
        } else { Issue.record("Expected gitActionProgress") }
    }

    @Test("DaemonClient round-trips all structured, Git Ship, scoped diff, rollback, and project script endpoints")
    func structuredAndGitShipClientRoundTrips() async throws {
        defer { MockURLProtocol.setHandler { _ in throw URLError(.cancelled) } }

        final class RequestLog: @unchecked Sendable {
            private let lock = NSLock()
            private var entries: [(method: String, path: String, query: String?)] = []
            func record(method: String, path: String, query: String?) {
                lock.lock()
                entries.append((method, path, query))
                lock.unlock()
            }
            func snapshot() -> [(method: String, path: String, query: String?)] {
                lock.lock()
                defer { lock.unlock() }
                return entries
            }
        }

        let log = RequestLog()
        let sessionJson = #"""
        {
          "id": "sess-1",
          "projectId": "proj-1",
          "parentId": "",
          "rootId": "sess-1",
          "harness": "codex",
          "permissionMode": "supervised",
          "accountId": "acc-1",
          "worktreePath": "/tmp/worktree",
          "branch": "feat/t3",
          "status": "idle",
          "oscState": "idle",
          "oscMessage": "",
          "pid": null,
          "alive": true,
          "archived": false,
          "createdAt": 1000,
          "updatedAt": 2000,
          "lineCount": 0,
          "recentOutput": "",
          "queuedPrompts": [],
          "runnerMode": "structured",
          "interactionMode": "plan",
          "modelId": "gpt-5.4",
          "reasoningEffort": "high"
        }
        """#

        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "tok_test"),
            sessionConfiguration: network
        )

        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            let method = request.httpMethod ?? "GET"
            log.record(method: method, path: url.path, query: url.query)
            let okResp: (String) -> (HTTPURLResponse, Data) = { body in
                (
                    HTTPURLResponse(
                        url: url,
                        statusCode: 200,
                        httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "application/json"]
                    )!,
                    Data(body.utf8)
                )
            }

            switch (method, url.path) {
            case ("GET", "/api/sessions/sess-1/turns"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","turns":[],"items":[]}"#)
            case ("POST", "/api/sessions/sess-1/interrupt"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","interrupted":true}"#)
            case ("POST", "/api/sessions/sess-1/approvals/req-1"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","requestId":"req-1","resolved":true}"#)
            case ("PATCH", "/api/sessions/sess-1/settings"):
                return okResp(#"{"ok":true,"session":\#(sessionJson)}"#)
            case ("POST", "/api/sessions/sess-1/switch-provider"):
                return okResp("""
                {"ok":true,"session":\(sessionJson),"handoffItem":{"id":"h1","sessionId":"sess-1","turnId":"t1","ordinal":1,"status":"completed","createdAt":10,"updatedAt":10,"type":"handoff","fromHarness":"claude","toHarness":"codex","summary":"Switched"},"handoff":{"summaryMarkdown":"Switched","includedTurns":[1],"truncated":false,"byteLength":8,"omittedItemCount":0}}
                """)
            case ("POST", "/api/sessions/sess-1/plan/plan-1/implement"):
                return okResp("""
                {"ok":true,"target":"same_session","session":\(sessionJson),"planItem":{"id":"p1","sessionId":"sess-1","turnId":"t1","ordinal":2,"status":"completed","createdAt":11,"updatedAt":11,"type":"proposed_plan","planId":"plan-1","markdown":"## Plan","streaming":false,"planStatus":"implemented"},"sendResult":{"sent":true,"turnId":"t2"}}
                """)
            case ("GET", "/api/sessions/sess-1/diff"):
                return okResp(#"{"sessionId":"sess-1","scope":"branch","fromTurn":null,"toTurn":null,"files":[],"patch":"","truncated":false}"#)
            case ("POST", "/api/sessions/sess-1/rollback"):
                return okResp(#"{"sessionId":"sess-1","rolledBackToTurn":1,"checkpoint":null,"conversationRolledBack":true,"prunedTurns":2,"prunedItems":6}"#)
            case ("GET", "/api/sessions/sess-1/git/status"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","status":{"isRepo":true,"branch":"feat/t3","defaultBranch":"main","isDefaultBranch":false,"hasUpstream":false,"upstreamRef":null,"hasPrimaryRemote":true,"primaryRemote":"origin","dirty":true,"aheadCount":0,"behindCount":0,"aheadOfDefaultCount":0,"files":[],"pr":null,"prTemplatePath":null,"prTemplate":null,"quickAction":"commit_push_pr"}}"#)
            case ("POST", "/api/sessions/sess-1/git/generate-message"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","kind":"commit","title":"feat: ship UI","body":"- add timeline","message":"feat: ship UI\n\n- add timeline"}"#)
            case ("POST", "/api/sessions/sess-1/git/ship"):
                return okResp(#"{"ok":true,"sessionId":"sess-1","result":{"ok":true,"action":"commit_push_pr","branch":"feat/t3","commitSha":"abc1234","pushed":true,"pr":{"number":42,"url":"https://github.com/example/repo/pull/42","title":"feat: ship UI","state":"open","isDraft":false},"phases":[]}}"#)
            case ("GET", "/api/projects/proj-1/scripts"), ("PUT", "/api/projects/proj-1/scripts"):
                return okResp(#"{"ok":true,"projectId":"proj-1","scripts":[{"id":"dev","name":"Dev","command":"pnpm dev","icon":"play","previewUrl":"http://127.0.0.1:3000","autoOpenPreview":true}]}"#)
            case ("POST", "/api/projects/proj-1/scripts/dev/run"):
                return okResp("""
                {"ok":true,"projectId":"proj-1","session":\(sessionJson),"script":{"id":"dev","name":"Dev","command":"pnpm dev","icon":"play","previewUrl":"http://127.0.0.1:3000","autoOpenPreview":true},"previewUrl":"http://127.0.0.1:3000"}
                """)
            default:
                return (
                    HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!,
                    Data(#"{"error":"not found"}"#.utf8)
                )
            }
        }

        let turns = try await client.fetchSessionTurns(sessionId: "sess-1", limit: 25)
        #expect(turns.ok)
        let interrupted = try await client.interruptSession(sessionId: "sess-1")
        #expect(interrupted.interrupted)
        let resolved = try await client.resolveSessionApproval(sessionId: "sess-1", requestId: "req-1", decision: .accept)
        #expect(resolved.resolved)
        let updated = try await client.updateSessionSettings(sessionId: "sess-1", runnerMode: .structured, interactionMode: .plan, clearModelId: true, reasoningEffort: .high)
        #expect(updated.runnerMode == .structured)
        let switched = try await client.switchSessionProvider(sessionId: "sess-1", harness: .codex, modelId: "gpt-5.4")
        #expect(switched.session.harness == .codex)
        let implemented = try await client.implementSessionPlan(sessionId: "sess-1", planId: "plan-1", target: .sameSession)
        #expect(implemented.target == .sameSession)
        let diff = try await client.fetchSessionDiff(sessionId: "sess-1", scope: .branch)
        #expect(diff.scope == .branch)
        let rolledBack = try await client.rollbackSession(sessionId: "sess-1", turn: 1, rollbackConversation: true)
        #expect(rolledBack.conversationRolledBack == true)
        let gitStatus = try await client.fetchGitShipStatus(sessionId: "sess-1")
        #expect(gitStatus.quickAction == .commitPushPr)
        let generated = try await client.generateGitShipMessage(sessionId: "sess-1", kind: .commit)
        #expect(generated.title == "feat: ship UI")
        let shipRes = try await client.runGitShip(sessionId: "sess-1", input: GitShipActionInput(action: .commitPushPr, commitMessage: "feat: ship UI"))
        #expect(shipRes.pr?.number == 42)
        let scripts = try await client.fetchProjectScripts(projectId: "proj-1")
        #expect(scripts.count == 1)
        let savedScripts = try await client.saveProjectScripts(projectId: "proj-1", scripts: scripts)
        #expect(savedScripts.count == 1)
        let runRes = try await client.runProjectScript(projectId: "proj-1", scriptId: "dev", sessionId: "sess-1")
        #expect(runRes.previewUrl == "http://127.0.0.1:3000")

        let recorded = log.snapshot()
        let hasTurnsReq = recorded.contains { entry in
            entry.method == "GET" && entry.path == "/api/sessions/sess-1/turns" && entry.query == "limit=25"
        }
        let hasBranchDiffReq = recorded.contains { entry in
            entry.method == "GET" && entry.path == "/api/sessions/sess-1/diff" && entry.query == "scope=branch"
        }
        let hasGitShipReq = recorded.contains { entry in
            entry.method == "POST" && entry.path == "/api/sessions/sess-1/git/ship"
        }
        let hasScriptRunReq = recorded.contains { entry in
            entry.method == "POST" && entry.path == "/api/projects/proj-1/scripts/dev/run"
        }
        #expect(hasTurnsReq)
        #expect(hasBranchDiffReq)
        #expect(hasGitShipReq)
        #expect(hasScriptRunReq)
    }

    @Test("VibemuxStore coalesces structured item.delta bursts, tracks approvals/usage/git progress, and auto-opens preview for project scripts")
    @MainActor
    func structuredStoreStateAndDeltaCoalescing() async throws {
        defer { MockURLProtocol.setHandler { _ in throw URLError(.cancelled) } }

        let network = URLSessionConfiguration.ephemeral
        network.protocolClasses = [MockURLProtocol.self]
        let client = DaemonClient(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "tok_store"),
            sessionConfiguration: network
        )
        let store = VibemuxStore(
            config: DaemonConnectionConfig(baseURL: "http://127.0.0.1:4390", bearerToken: "tok_store"),
            client: client
        )
        defer { store.stop() }

        let turn = StructuredTurn(
            id: "turn-1",
            sessionId: "sess-1",
            ordinal: 1,
            harness: .claude,
            interactionMode: .build,
            status: .running,
            startedAt: 100
        )
        store.applyStructuredEvent(.turnUpsert(sessionId: "sess-1", turn: turn, ts: 100), fallbackSessionId: "sess-1")
        #expect(store.turns(for: "sess-1").count == 1)
        #expect(store.isStructuredTurnRunning(for: "sess-1") == true)

        let msg = StructuredItem(
            id: "item-1",
            sessionId: "sess-1",
            turnId: "turn-1",
            ordinal: 1,
            status: .running,
            createdAt: 101,
            updatedAt: 101,
            kind: .assistantMessage(text: "Hello", phase: nil, streaming: true)
        )
        store.applyStructuredEvent(.itemUpsert(sessionId: "sess-1", item: msg, ts: 101), fallbackSessionId: "sess-1")
        store.applyStructuredEvent(.itemDelta(sessionId: "sess-1", turnId: "turn-1", itemId: "item-1", field: .text, delta: " ", ts: 102), fallbackSessionId: "sess-1")
        store.applyStructuredEvent(.itemDelta(sessionId: "sess-1", turnId: "turn-1", itemId: "item-1", field: .text, delta: "world!", ts: 103), fallbackSessionId: "sess-1")
        store.flushPendingStructuredDeltas()

        if case .assistantMessage(let text, _, let streaming) = store.items(for: "sess-1").first?.kind {
            #expect(text == "Hello world!")
            #expect(streaming == true)
        } else {
            Issue.record("Expected coalesced assistant message")
        }

        store.applyStructuredEvent(
            .approvalRequested(
                ApprovalRequestedStreamEvent(
                    sessionId: "sess-1",
                    turnId: "turn-1",
                    itemId: "item-app-1",
                    requestId: "req-42",
                    kind: .command,
                    prompt: "Run swift test?",
                    ts: 104
                )
            ),
            fallbackSessionId: "sess-1"
        )
        #expect(store.liveStatuses["sess-1"] == .blocked)
        #expect(store.items(for: "sess-1").contains(where: { $0.id == "item-app-1" }))

        store.applyStructuredEvent(
            .approvalResolved(
                ApprovalResolvedStreamEvent(
                    sessionId: "sess-1",
                    turnId: "turn-1",
                    itemId: "item-app-1",
                    requestId: "req-42",
                    decision: .acceptForSession,
                    ts: 105
                )
            ),
            fallbackSessionId: "sess-1"
        )
        if let appItem = store.items(for: "sess-1").first(where: { $0.id == "item-app-1" }),
           case .approvalRequest(_, _, _, _, _, _, _, let decision) = appItem.kind
        {
            #expect(decision == .acceptForSession)
            #expect(appItem.status == .completed)
        } else {
            Issue.record("Expected resolved approval item")
        }

        store.applyStructuredEvent(
            .usageUpdated(
                sessionId: "sess-1",
                turnId: "turn-1",
                tokenUsage: StructuredTokenUsage(inputTokens: 1000, outputTokens: 500, totalTokens: 1500),
                ts: 106
            ),
            fallbackSessionId: "sess-1"
        )
        #expect(store.turns(for: "sess-1").first?.tokenUsage?.totalTokens == 1500)

        store.applyStructuredEvent(
            .gitActionProgress(
                GitActionProgressStreamEvent(
                    sessionId: "sess-1",
                    action: .commitPushPr,
                    phase: .pr,
                    status: .completed,
                    message: "Opened PR #42",
                    ts: 107
                )
            ),
            fallbackSessionId: "sess-1"
        )
        #expect(store.gitShipProgressBySessionId["sess-1"] == "Opened PR #42")
        #expect(store.gitShipPhasesBySessionId["sess-1"]?.count == 1)

        // Verify runProjectScript auto-opens web preview when previewUrl + autoOpenPreview are returned
        MockURLProtocol.setSendableHandler { request in
            let url = try #require(request.url)
            let ok: (String) -> (HTTPURLResponse, Data) = { body in
                (
                    HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!,
                    Data(body.utf8)
                )
            }
            if url.path == "/api/projects/proj-1/scripts/dev/run" {
                return ok(#"""
                {"ok":true,"projectId":"proj-1","session":{"id":"sess-script","projectId":"proj-1","parentId":"","rootId":"sess-script","harness":"shell","permissionMode":"supervised","accountId":"","worktreePath":"/tmp/wt","branch":"main","status":"working","oscState":"working","oscMessage":"","pid":123,"alive":true,"archived":false,"createdAt":1,"updatedAt":1,"lineCount":0,"recentOutput":"","queuedPrompts":[]},"script":{"id":"dev","name":"Dev Server","command":"pnpm dev","icon":"play","previewUrl":"http://127.0.0.1:3000","autoOpenPreview":true},"previewUrl":"http://127.0.0.1:3000"}
                """#)
            }
            return (HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(#"{"error":"not found"}"#.utf8))
        }

        let runResp = await store.runProjectScript(projectId: "proj-1", scriptId: "dev")
        #expect(runResp?.previewUrl == "http://127.0.0.1:3000")
        #expect(store.showWebPreview == true)
        #expect(store.webPreviewURL == "http://127.0.0.1:3000")
        #expect(store.webPreviewTitle == "Dev Server")
    }
}
