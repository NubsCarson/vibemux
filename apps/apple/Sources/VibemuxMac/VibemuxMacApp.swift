import SwiftUI
import VibemuxKit

@main
struct VibemuxMacApp: App {
    @State private var store = VibemuxStore()

    var body: some Scene {
        WindowGroup {
            MacWorkspaceRootView(store: store)
                .frame(minWidth: 960, minHeight: 620)
                .onOpenURL { url in
                    handleIncomingURL(url)
                }
        }
        .windowStyle(.automatic)
        .windowToolbarStyle(.unified(showsTitle: true))
        .defaultSize(width: 1360, height: 860)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Project…") {
                    store.activeSheet = .newProject
                }
                .keyboardShortcut("n", modifiers: .command)

                Button("Spawn Sub-Agent…") {
                    store.activeSheet = .spawnSubAgent(projectId: store.selectedProject?.id)
                }
                .keyboardShortcut("t", modifiers: .command)
            }

            CommandGroup(replacing: .printItem) {
                Button("Pair Mobile QR…") {
                    store.activeSheet = .pair
                }
                .keyboardShortcut("p", modifiers: .command)
            }

            CommandGroup(replacing: .appSettings) {
                Button("Connection Settings…") {
                    store.activeSheet = .settings
                }
                .keyboardShortcut(",", modifiers: .command)
            }

            CommandMenu("Control Plane") {
                Button("Command Palette…") {
                    store.showCommandPalette.toggle()
                }
                .keyboardShortcut("k", modifiers: .command)

                Button("Toggle Diff Inspector") {
                    store.toggleDiffInspector()
                }
                .keyboardShortcut("d", modifiers: .command)

                Button("Toggle Voice Mode") {
                    store.toggleVoiceMode()
                }
                .keyboardShortcut("v", modifiers: [.command, .shift])
                .disabled(store.selectedSession == nil)

                Button("Toggle Clean / Raw Output") {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        store.terminalMode = store.terminalMode == .clean ? .raw : .clean
                    }
                }
                .keyboardShortcut("r", modifiers: [.command, .option])

                Button("Refresh Snapshot") {
                    Task { await store.refreshSnapshot() }
                }
                .keyboardShortcut("r", modifiers: .command)

                Divider()

                Button("Quotas & Failover…") {
                    store.activeSheet = .quotas
                }
                Button("Worktrees & Disk…") {
                    store.activeSheet = .worktrees
                }
                Button("Mesh, Approvals & MCP…") {
                    store.activeSheet = .mesh
                }
                Button("Pair Mobile QR…") {
                    store.activeSheet = .pair
                }
            }

            CommandMenu("Session") {
                Button("Send Ctrl-C") {
                    Task { await store.sendKey(.ctrlC) }
                }
                .disabled(store.selectedSession == nil)

                Button("Send Escape") {
                    Task { await store.sendKey(.escape) }
                }
                .disabled(store.selectedSession == nil)

                Divider()

                Button("Stop Session") {
                    if let sid = store.selectedSessionId {
                        Task { await store.stopSession(sid) }
                    }
                }
                .disabled(store.selectedSession == nil)

                Divider()

                ForEach(1 ... 9, id: \.self) { slot in
                    let target = store.orderedVisibleSessions.indices.contains(slot - 1)
                        ? store.orderedVisibleSessions[slot - 1]
                        : nil
                    Button(sessionShortcutLabel(slot: slot, session: target)) {
                        store.selectSessionByIndex(slot)
                    }
                    .keyboardShortcut(KeyEquivalent(Character("\(slot)")), modifiers: .command)
                    .disabled(target == nil)
                }
            }
        }
    }

    private func sessionShortcutLabel(slot: Int, session: SessionRecord?) -> String {
        guard let session else { return "Session \(slot)" }
        let projectName = store.projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
        if session.isRoot {
            return "\(slot). \(projectName) (root)"
        }
        let branchLabel = session.branch.isEmpty ? session.id : session.branch
        return "\(slot). \(projectName) · \(branchLabel)"
    }

    private func handleIncomingURL(_ url: URL) {
        let raw = url.absoluteString
        guard raw.contains("#pair=") || url.scheme?.lowercased() == "vibemux" else { return }
        Task {
            _ = await store.redeemPairingLink(raw, deviceLabel: "vibemux-mac")
        }
    }
}
