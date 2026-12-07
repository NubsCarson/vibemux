import Foundation
import Testing
@testable import VibemuxKit

@Suite("Wave 2B Native Super-App Models & Store")
struct Wave2BSuperAppTests {
    @Test("AgentStatusSnapshot decodes and sorts blocked -> error -> working -> done -> idle")
    func agentStatusDecodingAndSorting() throws {
        let json = """
        {
          "ok": true,
          "agents": [
            {
              "sessionId": "s-idle",
              "projectId": "p1",
              "state": "idle",
              "app": "claude",
              "title": "Idle",
              "msg": "",
              "turn": 1,
              "reported": false,
              "source": "default",
              "updatedAt": 500
            },
            {
              "sessionId": "s-done",
              "projectId": "p1",
              "state": "done",
              "app": "codex",
              "title": "Done",
              "msg": "All green",
              "turn": 3,
              "reported": true,
              "source": "osc7501",
              "updatedAt": 400
            },
            {
              "sessionId": "s-working",
              "projectId": "p1",
              "state": "working",
              "progress": 0.5,
              "app": "claude",
              "title": "Building",
              "msg": "Running swift test",
              "turn": 4,
              "reported": true,
              "source": "osc7501",
              "updatedAt": 600
            },
            {
              "sessionId": "s-error",
              "projectId": "p1",
              "state": "error",
              "app": "codex",
              "title": "Failed",
              "msg": "Build error",
              "turn": 2,
              "reported": true,
              "source": "structured",
              "updatedAt": 300
            },
            {
              "sessionId": "s-blocked-old",
              "projectId": "p1",
              "state": "blocked",
              "kind": "permission",
              "app": "claude",
              "title": "Run shell command",
              "msg": "Allow rm -rf build?",
              "turn": 5,
              "reported": true,
              "source": "osc7501",
              "updatedAt": 200
            },
            {
              "sessionId": "s-blocked-new",
              "projectId": "p1",
              "state": "blocked",
              "kind": "question",
              "app": "claude",
              "title": "Clarification",
              "msg": "Which target?",
              "turn": 6,
              "reported": true,
              "source": "structured",
              "updatedAt": 900
            }
          ]
        }
        """

        let response = try JSONDecoder().decode(AgentStatusesResponse.self, from: Data(json.utf8))
        #expect(response.ok == true)
        #expect(response.agents.count == 6)

        let sorted = AgentStatusSnapshot.sortBlockedFirst(response.agents)
        #expect(sorted.map(\.sessionId) == [
            "s-blocked-new",
            "s-blocked-old",
            "s-error",
            "s-working",
            "s-done",
            "s-idle",
        ])
        #expect(sorted[0].kind == .question)
        #expect(sorted[1].kind == .permission)
    }

    @Test("PendingApprovalItem and AgentPeekResponse decode cleanly")
    func pendingApprovalAndPeekDecoding() throws {
        let json = """
        {
          "ok": true,
          "sessionId": "sess-42",
          "status": {
            "sessionId": "sess-42",
            "projectId": "proj-1",
            "state": "blocked",
            "kind": "permission",
            "app": "claude",
            "title": "Approve tool",
            "msg": "Run git status",
            "turn": 2,
            "reported": true,
            "source": "structured",
            "updatedAt": 1700000000000
          },
          "output": "Running tests...\\nWaiting for approval",
          "pendingApprovals": [
            {
              "id": "appr-1",
              "sessionId": "sess-42",
              "projectId": "proj-1",
              "source": "structured",
              "kind": "permission",
              "title": "Execute Shell",
              "message": "Allow running swift test?",
              "toolName": "Bash",
              "commandPreview": "swift test",
              "options": ["Approve once", "Always allow"],
              "requestId": "req-99",
              "createdAt": 1700000000100
            }
          ]
        }
        """

        let peek = try JSONDecoder().decode(AgentPeekResponse.self, from: Data(json.utf8))
        #expect(peek.ok == true)
        #expect(peek.sessionId == "sess-42")
        #expect(peek.status.state == .blocked)
        #expect(peek.output.contains("Waiting for approval"))
        #expect(peek.pendingApprovals.count == 1)
        let approval = try #require(peek.pendingApprovals.first)
        #expect(approval.id == "appr-1")
        #expect(approval.kind == .permission)
        #expect(approval.toolName == "Bash")
        #expect(approval.commandPreview == "swift test")
        #expect(approval.options == ["Approve once", "Always allow"])
    }

    @Test("DiffReviewFile and ProjectDiffFilesResponse decode cleanly")
    func diffReviewFileDecoding() throws {
        let json = """
        {
          "ok": true,
          "projectId": "proj-1",
          "isRepo": true,
          "branch": "main",
          "files": [
            {
              "path": "Sources/VibemuxKit/Models.swift",
              "status": "modified",
              "staged": true,
              "unstaged": false,
              "additions": 42,
              "deletions": 7,
              "binary": false,
              "truncated": false,
              "diff": "@@ -1,2 +1,3 @@\\n-old\\n+new",
              "hunks": ["@@ -1,2 +1,3 @@"]
            }
          ]
        }
        """

        let res = try JSONDecoder().decode(ProjectDiffFilesResponse.self, from: Data(json.utf8))
        #expect(res.ok == true)
        #expect(res.isRepo == true)
        #expect(res.branch == "main")
        #expect(res.files.count == 1)
        let file = try #require(res.files.first)
        #expect(file.fileName == "Models.swift")
        #expect(file.directoryPath == "Sources/VibemuxKit")
        #expect(file.staged == true)
        #expect(file.unstaged == false)
        #expect(file.additions == 42)
        #expect(file.deletions == 7)
    }

    @Test("VoiceConfigSnapshot decodes and applies local vocabulary & scoped cleanup rules")
    func voiceConfigAndPipeline() throws {
        let json = """
        {
          "ok": true,
          "engine": "hex-local",
          "model": "whisper-large-v3-turbo",
          "vocabulary": ["SwiftUI", "VibemuxStore", "SwiftTerm"],
          "cleanupRules": [
            { "find": "vibe mux", "replace": "vibemux" },
            { "find": "xcode build", "replace": "xcodebuild", "scope": "apple" },
            { "find": "peenpm", "replace": "pnpm", "scope": "web" }
          ],
          "hexAvailable": true,
          "hexPath": "/usr/local/bin/hex",
          "blueboxUrl": "http://127.0.0.1:8765"
        }
        """

        let cfg = try JSONDecoder().decode(VoiceConfigSnapshot.self, from: Data(json.utf8))
        #expect(cfg.engine == .hexLocal)
        #expect(cfg.hexAvailable == true)
        #expect(cfg.vocabulary.count == 3)
        #expect(cfg.cleanupRules.count == 3)

        let processedApple = cfg.applyTextPipeline(
            to: "run xcode build on vibe mux swiftui and vibemuxstore with peenpm",
            appOrProject: "apple-app"
        )
        #expect(processedApple == "run xcodebuild on vibemux SwiftUI and VibemuxStore with peenpm")

        let processedWeb = cfg.applyTextPipeline(
            to: "run peenpm in vibe mux",
            appOrProject: "web-dashboard"
        )
        #expect(processedWeb == "run pnpm in vibemux")
    }

    @Test("VibemuxStore computes blockedAgentCount across statuses and pending approvals")
    @MainActor
    func storeBlockedAgentCountAndSSE() {
        let suiteName = "dev.vibemux.tests.wave2b.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = VibemuxStore(defaults: defaults)
        store.agentStatuses = [
            AgentStatusSnapshot(sessionId: "s1", state: .working, updatedAt: 100),
            AgentStatusSnapshot(sessionId: "s2", state: .blocked, kind: .permission, updatedAt: 200),
            AgentStatusSnapshot(sessionId: "s3", state: .error, updatedAt: 150),
        ]
        store.agentPendingApprovals = [
            PendingApprovalItem(id: "a1", sessionId: "s2", kind: .permission, title: "Allow", message: "Run cmd"),
            PendingApprovalItem(id: "a2", sessionId: "s4", kind: .auth, title: "Sign in", message: "Auth needed"),
        ]

        // Unique blocked/error sessions: s2 (deduped), s3, s4 => 3
        #expect(store.blockedAgentCount == 3)
        #expect(store.sortedAgentStatuses.first?.sessionId == "s2")
        #expect(store.agentPendingApprovals(for: "s2").count == 1)

        // Verify direct SSE decoding for agent.status & approvals.updated
        let statusEv = DaemonClient.decodeSSEEvent(frame: SSEFrame(event: "agent.status", data: #"{"sessionId":"s2"}"#))
        #expect(statusEv == .agentStatus(sessionId: "s2"))

        let approvalEv = DaemonClient.decodeSSEEvent(frame: SSEFrame(event: "approvals.updated", data: #"{"sessionId":"s4"}"#))
        #expect(approvalEv == .approvalsUpdated(sessionId: "s4"))
    }
}
