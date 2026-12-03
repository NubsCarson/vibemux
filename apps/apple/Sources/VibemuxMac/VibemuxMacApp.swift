import AppKit
import SwiftUI
import VibemuxKit

@main
struct VibemuxMacApp: App {
    @State private var store = VibemuxStore()

    private var needsAttentionBadge: Bool {
        let hasPending = !store.pendingApprovals.isEmpty
        let hasBlocked = store.sessions.contains {
            !$0.archived && (store.effectiveStatus(for: $0) == .blocked || store.effectiveOscState(for: $0) == .blocked)
        }
        return hasPending || hasBlocked
    }

    var body: some Scene {
        WindowGroup("Vibemux", id: "main") {
            MacWorkspaceRootView(store: store)
                .preferredColorScheme(store.appAppearance.colorScheme)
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

                Button("New Antigravity Chat…") {
                    store.activeSheet = .newAntigravityChat
                }
            }

            CommandGroup(replacing: .printItem) {
                Button("Pair Mobile QR…") {
                    store.activeSheet = .pair
                }
                .keyboardShortcut("p", modifiers: .command)
            }

            CommandGroup(replacing: .appSettings) {
                Button("Connection & Config Settings…") {
                    store.activeSheet = .settings
                }
                .keyboardShortcut(",", modifiers: .command)
            }

            CommandMenu("Control Plane") {
                Button("Command Palette…") {
                    store.showCommandPalette.toggle()
                }
                .keyboardShortcut("k", modifiers: .command)

                Button("Find in Chat / Output…") {
                    store.openInChatFind()
                }
                .keyboardShortcut("f", modifiers: .command)

                Button("Toggle Live Web Preview") {
                    store.toggleWebPreview()
                }
                .keyboardShortcut("b", modifiers: .command)

                Button("Toggle Diff Inspector") {
                    store.toggleDiffInspector()
                }
                .keyboardShortcut("d", modifiers: .command)

                Button("Toggle Voice Mode") {
                    store.toggleVoiceMode()
                }
                .keyboardShortcut("v", modifiers: [.command, .shift])
                .disabled(store.selectedSession == nil)

                Button("Cycle Clean / Raw / Terminal") {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        store.cycleTerminalMode()
                    }
                }
                .keyboardShortcut("r", modifiers: [.command, .option])

                Divider()

                Button("Split Right") {
                    _ = store.splitActivePane(axis: .horizontal)
                }
                .keyboardShortcut("\\", modifiers: .command)
                .disabled(!store.splitState.canSplitMore || store.selectedSession == nil)

                Button("Split Down") {
                    _ = store.splitActivePane(axis: .vertical)
                }
                .keyboardShortcut("\\", modifiers: [.command, .shift])
                .disabled(!store.splitState.canSplitMore || store.selectedSession == nil)

                Button("Close Active Pane") {
                    _ = store.closeActivePane()
                }
                .keyboardShortcut("w", modifiers: [.command, .shift])
                .disabled(!store.splitState.isSplit)

                Button("Focus Previous Pane") {
                    store.focusPreviousPane()
                }
                .keyboardShortcut(.leftArrow, modifiers: [.command, .option])
                .disabled(!store.splitState.isSplit)

                Button("Focus Next Pane") {
                    store.focusNextPane()
                }
                .keyboardShortcut(.rightArrow, modifiers: [.command, .option])
                .disabled(!store.splitState.isSplit)

                Divider()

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
                Button("Mesh, Approvals & Posture…") {
                    store.activeSheet = .mesh
                }
                Button("Pair Mobile QR…") {
                    store.activeSheet = .pair
                }
                Button("Window Glass Viewer…") {
                    store.activeSheet = .windowGlass
                }
            }

            VibemuxWindowGlassCommands()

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

                Button("0. Vibe Coordinator") {
                    store.selectCoordinator()
                }
                .keyboardShortcut("0", modifiers: .command)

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

        Window("Window Glass Demo", id: "window-glass-demo") {
            SyntheticGlassWindowView(store: store)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
        .defaultSize(width: 960, height: 680)

        MenuBarExtra {
            MacMenuBarHUDView(store: store) {
                activateMainWindow()
            }
            .preferredColorScheme(store.appAppearance.colorScheme)
        } label: {
            menuBarLabel
        }
        .menuBarExtraStyle(.window)
    }

    @ViewBuilder
    private var menuBarLabel: some View {
        let count = store.pendingApprovals.count
        HStack(spacing: 4) {
            Image(systemName: needsAttentionBadge ? "exclamationmark.triangle.fill" : "terminal.fill")
                .symbolRenderingMode(.palette)
                .foregroundStyle(
                    !store.connectionState.isOnline
                        ? VibemuxTheme.rose
                        : (needsAttentionBadge ? VibemuxTheme.amber : VibemuxTheme.emerald)
                )
            if count > 0 {
                Text("\(count)")
                    .font(.system(size: 11, weight: .bold, design: .monospaced))
            }
        }
    }

    private func activateMainWindow() {
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { $0.canBecomeMain }) {
            window.makeKeyAndOrderFront(nil)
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

private struct VibemuxWindowGlassCommands: Commands {
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        CommandGroup(after: .windowList) {
            Divider()
            Button("Window Glass Demo") {
                openWindow(id: "window-glass-demo")
            }
            .keyboardShortcut("g", modifiers: [.command, .shift])
        }
    }
}
