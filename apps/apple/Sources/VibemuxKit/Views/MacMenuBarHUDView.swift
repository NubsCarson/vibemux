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
        let blocked = visible.filter {
            store.effectiveStatus(for: $0) == .blocked || store.effectiveOscState(for: $0) == .blocked
        }
        let blockedIDs = Set(blocked.map(\.id))
        let working = visible.filter {
            !blockedIDs.contains($0.id) && store.effectiveStatus(for: $0) == .working
        }
        let approvals = store.pendingApprovals.count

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
        } else if approvals > 0 || !blocked.isEmpty || !working.isEmpty {
            Divider()

            if approvals > 0 {
                Button(approvals == 1 ? "Review 1 Pending Approval…" : "Review \(approvals) Pending Approvals…") {
                    store.activeSheet = .mesh
                    onOpenMainWindow()
                }
            }

            ForEach(blocked.prefix(3)) { session in
                sessionButton(session, status: .blocked)
            }

            ForEach(working.prefix(max(0, 3 - blocked.count))) { session in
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
