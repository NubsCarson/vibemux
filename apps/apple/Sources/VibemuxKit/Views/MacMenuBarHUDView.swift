#if os(macOS)
import AppKit
import SwiftUI

public struct MacMenuBarHUDView: View {
    @Bindable var store: VibemuxStore
    public let onOpenMainWindow: () -> Void

    public init(store: VibemuxStore, onOpenMainWindow: @escaping () -> Void = {}) {
        self.store = store
        self.onOpenMainWindow = onOpenMainWindow
    }

    public var body: some View {
        let isOnline = store.connectionState.isOnline
        let visible = store.orderedVisibleSessions.filter { !$0.archived }
        let blockedCount = store.blockedAgentCount
        let blockedSnapshots = store.blockedAgentStatuses
        let blockedSessionIDs = Set(blockedSnapshots.map(\.sessionId))
        let fallbackBlocked = visible.filter {
            !blockedSessionIDs.contains($0.id) && (store.effectiveStatus(for: $0) == .blocked || store.effectiveOscState(for: $0) == .blocked)
        }
        let allBlockedIDs = blockedSessionIDs.union(fallbackBlocked.map(\.id))
        let working = visible.filter {
            !allBlockedIDs.contains($0.id) && store.effectiveStatus(for: $0) == .working
        }
        let bridgeApprovals = store.pendingApprovals.count
        let sessionApprovals = store.agentPendingApprovals

        if isOnline && blockedCount > 0 {
            Text("\(blockedCount) Blocked · Needs Attention")
            Divider()
        }

        Button("Open Vibemux", action: onOpenMainWindow)

        Button("Vibe Coordinator") {
            store.selectCoordinator()
            onOpenMainWindow()
        }
        .keyboardShortcut("0")
        .disabled(!isOnline || store.coordinatorSession == nil)

        if !isOnline {
            Divider()
            Button("Reconnect to Daemon") {
                store.retryConnection()
            }
        } else if !sessionApprovals.isEmpty || !blockedSnapshots.isEmpty || !fallbackBlocked.isEmpty || bridgeApprovals > 0 || !working.isEmpty {
            Divider()

            ForEach(sessionApprovals.prefix(3)) { approval in
                Menu("⚠ \(sessionLabel(for: approval.sessionId)) · \(approval.kind.displayName)") {
                    Text(approval.title)
                    if !approval.message.isEmpty {
                        Text(approval.message)
                    }
                    Divider()
                    Button("Approve") {
                        Task {
                            _ = await store.respondToApproval(
                                sessionId: approval.sessionId,
                                approvalId: approval.id,
                                decision: .approve
                            )
                        }
                    }
                    Button("Deny") {
                        Task {
                            _ = await store.respondToApproval(
                                sessionId: approval.sessionId,
                                approvalId: approval.id,
                                decision: .deny
                            )
                        }
                    }
                    Divider()
                    Button("Quick Peek…") {
                        store.activeSheet = .agentPeek(sessionId: approval.sessionId)
                        onOpenMainWindow()
                    }
                    Button("Jump to Session") {
                        store.selectSession(approval.sessionId)
                        onOpenMainWindow()
                    }
                }
            }

            ForEach(blockedSnapshots.prefix(3)) { status in
                if !sessionApprovals.contains(where: { $0.sessionId == status.sessionId }) {
                    Button("⚠ \(sessionLabel(for: status.sessionId)) · \(status.kind?.displayName ?? status.state.label)") {
                        store.selectSession(status.sessionId)
                        onOpenMainWindow()
                    }
                }
            }

            ForEach(fallbackBlocked.prefix(3)) { session in
                sessionButton(session, status: .blocked)
            }

            if bridgeApprovals > 0 {
                Button(bridgeApprovals == 1 ? "Review 1 Bridge Approval…" : "Review \(bridgeApprovals) Bridge Approvals…") {
                    store.activeSheet = .mesh
                    onOpenMainWindow()
                }
            }

            ForEach(working.prefix(max(0, 3 - blockedCount))) { session in
                sessionButton(session, status: .working)
            }
        }

        Divider()

        Button(store.voice.isLiveVoiceActive ? "Open Live Voice" : "Start Live Voice") {
            if store.selectedSession == nil {
                store.selectCoordinator()
            }
            onOpenMainWindow()
            if !store.voice.isLiveVoiceActive {
                store.voice.toggleLiveVoice()
            }
        }
        .disabled(!isOnline || (store.selectedSession == nil && store.coordinatorSession == nil))

        Menu("Controls") {
            if isOnline {
                Text("\(store.safetyPosture.displayName) safety mode")

                Button("Mesh & Approvals…") {
                    store.activeSheet = .mesh
                    onOpenMainWindow()
                }

                Button("Quotas & Failover…") {
                    store.activeSheet = .quotas
                    onOpenMainWindow()
                }

                Button("Rex Sessions…") {
                    store.activeSheet = .rexSessions
                    onOpenMainWindow()
                }

                if let ka = store.keepAwakeStatus, ka.supported {
                    Divider()
                    Button(ka.enabled ? "Disable Keep-Awake (\(ka.active ? "Active" : "Armed"))" : "Enable Keep-Awake") {
                        Task { _ = await store.setKeepAwakeEnabled(!ka.enabled) }
                    }
                }
            }

            Button("Connection Settings…") {
                store.activeSheet = .settings
                onOpenMainWindow()
            }
            .keyboardShortcut(",")

            if isOnline {
                Button("Refresh") {
                    Task { await store.refreshSnapshot() }
                }
                .keyboardShortcut("r")
            }
        }

        Divider()

        Button("Quit Vibemux") {
            NSApp.terminate(nil)
        }
        .keyboardShortcut("q")
    }

    private func sessionLabel(for sessionId: String) -> String {
        if let session = store.sessions.first(where: { $0.id == sessionId }) {
            let project = store.projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
            let branch = session.branch.isEmpty ? session.id : session.branch
            return session.isRoot ? project : "\(project) · \(branch)"
        }
        return sessionId
    }

    private func sessionButton(_ session: SessionRecord, status: SessionDisplayStatus) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
        let branch = session.branch.isEmpty ? session.id : session.branch
        let title = session.isRoot ? project : "\(project) · \(branch)"
        return Button("\(title) · \(status.label)") {
            store.selectSession(session.id)
            onOpenMainWindow()
        }
    }
}
#endif
