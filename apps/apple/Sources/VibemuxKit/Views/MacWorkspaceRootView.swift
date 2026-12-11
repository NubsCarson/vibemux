#if os(macOS)
import SwiftUI

public struct MacWorkspaceRootView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @State private var columnVisibility: NavigationSplitViewVisibility = .all

    public init(store: VibemuxStore) {
        self.store = store
    }

    private var inspectorBinding: Binding<Bool> {
        Binding(
            get: {
                store.showDiffInspector
                    && !store.showAutomations
                    && store.selectedSession != nil
                    && store.selectedSession?.isCoordinator != true
                    && store.selectedDiscoveredChat == nil
            },
            set: { next in
                if next != store.showDiffInspector {
                    store.toggleDiffInspector()
                }
            }
        )
    }

    public var body: some View {
        ZStack {
            NavigationSplitView(columnVisibility: $columnVisibility) {
                SidebarView(store: store) { project in
                    Task { _ = await store.deleteProject(project) }
                }
                .navigationSplitViewColumnWidth(min: 236, ideal: 268, max: 340)
            } detail: {
                Group {
                    if store.showWebPreview {
                        HSplitView {
                            detailMainContent
                                .frame(minWidth: 420, maxWidth: .infinity, maxHeight: .infinity)
                                .background(VibemuxTheme.canvasBackground(for: colorScheme).ignoresSafeArea())

                            WebPreviewPaneView(store: store, isSheet: false)
                                .frame(minWidth: 340, idealWidth: 460, maxWidth: .infinity, maxHeight: .infinity)
                                .background(VibemuxTheme.canvasBackground(for: colorScheme).ignoresSafeArea())
                                .transition(.move(edge: .trailing).combined(with: .opacity))
                        }
                    } else {
                        detailMainContent
                            .background(VibemuxTheme.canvasBackground(for: colorScheme).ignoresSafeArea())
                    }
                }
                .animation(VibemuxMotion.panelSpring, value: store.showWebPreview)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(VibemuxTheme.canvasBackground(for: colorScheme).ignoresSafeArea())
                .navigationTitle(detailTitle)
                .navigationSubtitle(detailSubtitle)
                .toolbar {
                    if !store.showAutomations && store.selectedSession != nil && store.selectedDiscoveredChat == nil {
                        ToolbarItem(placement: .principal) {
                            VibemuxGlassSegmentedControl(
                                options: TerminalRenderMode.allCases,
                                selection: $store.terminalMode,
                                size: .compact
                            ) { mode in
                                mode.rawValue
                            }
                            .help("Switch between Clean cards, Raw ANSI stream, and Interactive VT100 Terminal (⌥⌘R)")
                        }
                    }

                    ToolbarItemGroup(placement: .primaryAction) {
                        if !store.showAutomations && store.selectedSession != nil && store.selectedDiscoveredChat == nil {
                            if let project = store.selectedProject,
                               store.selectedSession?.isCoordinator != true
                            {
                                let scripts = store.projectScripts(for: project.id)
                                if !scripts.isEmpty {
                                    Menu {
                                        ForEach(scripts) { script in
                                            Button {
                                                Task {
                                                    _ = await store.runProjectScript(
                                                        projectId: project.id,
                                                        scriptId: script.id,
                                                        sessionId: store.selectedSessionId
                                                    )
                                                }
                                            } label: {
                                                Label(
                                                    store.isRunningProjectScriptId == script.id
                                                        ? "\(script.name) (Running…)"
                                                        : script.name,
                                                    systemImage: script.icon.sfSymbol
                                                )
                                            }
                                            .disabled(store.isRunningProjectScriptId == script.id)
                                        }

                                        Divider()

                                        Button {
                                            Task { _ = await store.refreshProjectScripts(projectId: project.id) }
                                        } label: {
                                            Label("Reload Project Scripts", systemImage: "arrow.clockwise")
                                        }
                                    } label: {
                                        Label(
                                            scripts.count == 1 ? scripts[0].name : "Scripts",
                                            systemImage: "play.fill"
                                        )
                                    }
                                    .help("Run project quick scripts (vibemux.json / t3.json / package.json)")
                                }
                            }

                            Menu {
                                Button {
                                    _ = store.splitActivePane(axis: .horizontal)
                                } label: {
                                    Label("Split Right", systemImage: "rectangle.split.2x1")
                                }
                                .disabled(!store.splitState.canSplitMore)

                                Button {
                                    _ = store.splitActivePane(axis: .vertical)
                                } label: {
                                    Label("Split Down", systemImage: "rectangle.split.1x2")
                                }
                                .disabled(!store.splitState.canSplitMore)

                                if store.splitState.isSplit {
                                    Divider()
                                    Button {
                                        store.focusPreviousPane()
                                    } label: {
                                        Label("Focus Previous Pane", systemImage: "arrow.left.square")
                                    }
                                    Button {
                                        store.focusNextPane()
                                    } label: {
                                        Label("Focus Next Pane", systemImage: "arrow.right.square")
                                    }
                                    Divider()
                                    Button(role: .destructive) {
                                        _ = store.closeActivePane()
                                    } label: {
                                        Label("Close Active Pane", systemImage: "xmark.rectangle")
                                    }
                                }
                            } label: {
                                Label(
                                    store.splitState.isSplit ? "Split (\(store.splitState.panes.count))" : "Split",
                                    systemImage: store.splitState.isSplit ? "rectangle.split.2x1.fill" : "rectangle.split.2x1"
                                )
                            }
                            .help("Split Workspace Panes (⌘\\ Split Right, ⇧⌘\\ Split Down, ⇧⌘W Close)")

                            if store.selectedSession?.isCoordinator != true {
                                Button {
                                    store.toggleDiffInspector()
                                } label: {
                                    Label("Diff", systemImage: "doc.text.magnifyingglass")
                                }
                                .help("Toggle Diff & Checkpoints Inspector (⌘D)")
                            }
                        }

                        Button {
                            store.toggleWebPreview()
                        } label: {
                            Label("Preview", systemImage: store.showWebPreview ? "globe.badge.chevron.backward" : "globe")
                        }
                        .help("Toggle Live Web Preview & noVNC Pane (⌘B)")

                        Button {
                            store.showCommandPalette.toggle()
                        } label: {
                            Label("Command Palette", systemImage: "magnifyingglass")
                        }
                        .help("Command Palette (⌘K)")

                        Menu {
                            Button {
                                store.activeSheet = .spawnSubAgent(projectId: store.selectedProject?.id)
                            } label: {
                                Label("New Sub-Agent… (⌘T)", systemImage: "plus.rectangle.on.rectangle")
                            }
                            .disabled(store.projects.isEmpty)

                            Button {
                                store.toggleInChatFind()
                            } label: {
                                Label(store.showInChatFind ? "Hide Find in Chat (⌘F)" : "Find in Chat… (⌘F)", systemImage: "text.magnifyingglass")
                            }
                            .disabled(store.selectedSession == nil && store.selectedDiscoveredChat == nil)

                            Button {
                                store.activeSheet = .pair
                            } label: {
                                Label("Pair Device… (⌘P)", systemImage: "qrcode")
                            }

                            Button {
                                store.activeSheet = .windowGlass
                            } label: {
                                Label("Window Glass…", systemImage: "rectangle.inset.filled.on.rectangle")
                            }

                            Button {
                                store.activeSheet = .rexSessions
                            } label: {
                                Label("Rex Sessions…", systemImage: "rectangle.3.group")
                            }

                            if let session = store.selectedSession {
                                Divider()

                                if !session.isCoordinator {
                                    let alwaysResumeOn = store.isAlwaysResumeEnabled(for: session)
                                    Button {
                                        Task {
                                            _ = await store.setSessionAlwaysResume(
                                                sessionId: session.id,
                                                enabled: !alwaysResumeOn
                                            )
                                        }
                                    } label: {
                                        Label(
                                            alwaysResumeOn ? "Disable Always-Resume" : "Enable Always-Resume",
                                            systemImage: alwaysResumeOn ? "arrow.clockwise.circle.fill" : "arrow.clockwise.circle"
                                        )
                                    }

                                    Button {
                                        store.activeSheet = .sessionResume(sessionId: session.id)
                                    } label: {
                                        Label("Program Resume (OSC 7577)…", systemImage: "checkmark.shield")
                                    }

                                    Divider()
                                }

                                Button {
                                    Task { await store.sendKey(.ctrlC) }
                                } label: {
                                    Label("Send Ctrl-C", systemImage: "stop.circle")
                                }
                                Button {
                                    Task { await store.sendKey(.escape) }
                                } label: {
                                    Label("Send Escape", systemImage: "escape")
                                }
                                Button {
                                    Task { await store.sendKey(.enter) }
                                } label: {
                                    Label("Send Enter", systemImage: "return")
                                }

                                Divider()

                                Button {
                                    Task { await store.stopSession(session.id) }
                                } label: {
                                    Label("Stop Session", systemImage: "power")
                                }

                                if !session.isRoot {
                                    Button(role: .destructive) {
                                        Task { _ = await store.closeSessionWithUndo(sessionId: session.id) }
                                    } label: {
                                        Label("Close Session (Undoable)", systemImage: "xmark.circle")
                                    }

                                    if session.archived {
                                        Button {
                                            Task { await store.reopenSession(session.id) }
                                        } label: {
                                            Label("Reopen Session", systemImage: "arrow.uturn.backward")
                                        }
                                    } else {
                                        Button {
                                            Task { await store.archiveSession(session.id) }
                                        } label: {
                                            Label("Archive Session", systemImage: "archivebox")
                                        }
                                    }
                                }

                                Divider()

                                Button {
                                    PlatformClipboard.copy(session.id)
                                    store.showBanner(.info, "Copied session ID")
                                } label: {
                                    Label("Copy Session ID", systemImage: "doc.on.doc")
                                }
                            }

                            Divider()

                            Button {
                                store.activeSheet = .settings
                            } label: {
                                Label("Settings… (⌘,)", systemImage: "gearshape")
                            }
                        } label: {
                            Label("Session Menu", systemImage: "ellipsis.circle")
                        }
                        .help("Session Actions, New Sub-Agent (⌘T), Find (⌘F) & Pair (⌘P)")
                    }
                }
                .inspector(isPresented: inspectorBinding) {
                    DiffInspectorView(store: store, embeddedInInspector: true)
                        .inspectorColumnWidth(min: 340, ideal: 400, max: 520)
                        .preferredColorScheme(store.appAppearance.colorScheme)
                }
                .animation(VibemuxMotion.panelSpring, value: store.showDiffInspector)
            }
            .navigationSplitViewStyle(.balanced)

            if store.showCommandPalette {
                CommandPaletteView(store: store)
                    .transition(.opacity.combined(with: .scale(scale: 0.98)))
                    .zIndex(20)
            }

            if let banner = store.banner {
                VStack {
                    HStack {
                        Spacer()
                        bannerToast(banner)
                            .padding(.top, 14)
                            .padding(.trailing, 18)
                    }
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .zIndex(30)
            }

            if !store.undoCloseEntries.isEmpty {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        UndoCloseBannerStack(store: store)
                            .padding(.bottom, 18)
                            .padding(.trailing, 18)
                    }
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .zIndex(28)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: store.showCommandPalette)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: store.undoCloseEntries.count)
        .preferredColorScheme(store.appAppearance.colorScheme)
        .sheet(item: $store.activeSheet) { sheet in
            Group {
                switch sheet {
                case .quotas:
                    QuotasSheetView(store: store)
                case .accountReauth(let accountId):
                    AccountReauthSheetView(store: store, accountId: accountId)
                case .worktrees:
                    WorktreesSheetView(store: store)
                case .mesh:
                    MeshSheetView(store: store)
                case .pair:
                    PairSheetView(store: store)
                case .settings:
                    SettingsSheetView(store: store)
                case .newProject:
                    NewProjectSheetView(store: store)
                case .spawnSubAgent(let projectId):
                    SpawnSubAgentSheetView(store: store, initialProjectId: projectId)
                case .newAntigravityChat:
                    NewAntigravityChatSheetView(store: store)
                case .windowGlass:
                    WindowGlassViewerView(store: store)
                case .agentPeek(let sessionId):
                    AgentPeekSheetView(store: store, sessionId: sessionId)
                case .rexSessions:
                    RexSessionsSheetView(store: store)
                case .sessionResume(let sessionId):
                    SessionResumeSheetView(store: store, sessionId: sessionId)
                }
            }
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
        .onAppear {
            store.start()
        }
        .task(id: store.selectedProject?.id) {
            if let projectId = store.selectedProject?.id,
               store.selectedSession?.isCoordinator != true
            {
                _ = await store.refreshProjectScripts(projectId: projectId, silent: true)
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                store.handleAppDidBecomeActive()
            }
        }
    }

    @ViewBuilder
    private var detailMainContent: some View {
        if store.showAutomations {
            AutomationsView(store: store)
        } else if let chat = store.selectedDiscoveredChat {
            DiscoveredChatView(store: store, chat: chat)
        } else {
            workspacePaneGrid
        }
    }

    @ViewBuilder
    private var workspacePaneGrid: some View {
        let panes = store.splitState.panes
        if panes.count <= 1 {
            let first = panes.first
            WorkspaceCanvasView(
                store: store,
                showInlineHeader: false,
                paneId: first?.id,
                paneSessionId: first?.sessionId,
                paneTerminalMode: first?.terminalMode,
                isActivePane: true
            )
        } else if panes.count == 2 {
            splitContainer(axis: store.splitState.primaryAxis) {
                paneCell(panes[0])
                paneCell(panes[1])
            }
            .padding(6)
        } else if panes.count == 3 {
            splitContainer(axis: store.splitState.primaryAxis) {
                paneCell(panes[0])
                splitContainer(axis: store.splitState.secondaryAxis) {
                    paneCell(panes[1])
                    paneCell(panes[2])
                }
            }
            .padding(6)
        } else {
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    paneCell(panes[0])
                    paneCell(panes[1])
                }
                HStack(spacing: 6) {
                    paneCell(panes[2])
                    paneCell(panes[3])
                }
            }
            .padding(6)
        }
    }

    @ViewBuilder
    private func splitContainer<Content: View>(
        axis: SplitAxis,
        @ViewBuilder content: () -> Content
    ) -> some View {
        switch axis {
        case .horizontal:
            HStack(spacing: 6) { content() }
        case .vertical:
            VStack(spacing: 6) { content() }
        }
    }

    private func paneCell(_ pane: WorkspacePane) -> some View {
        WorkspaceCanvasView(
            store: store,
            showInlineHeader: false,
            paneId: pane.id,
            paneSessionId: pane.sessionId,
            paneTerminalMode: pane.terminalMode,
            isActivePane: store.splitState.activePaneId == pane.id
        )
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .id(pane.id)
    }

    private var detailTitle: String {
        if store.showAutomations {
            return "Automations"
        }
        if let chat = store.selectedDiscoveredChat {
            return chat.cleanTitle
        }
        if store.selectedSession?.isCoordinator == true {
            return "Vibe Coordinator"
        }
        if let project = store.selectedProject {
            return project.name
        }
        if let session = store.selectedSession {
            return session.projectId
        }
        return "Vibemux"
    }

    private var detailSubtitle: String {
        if store.showAutomations {
            if let pid = store.selectedAutomationsProjectId,
               let proj = store.projects.first(where: { $0.id == pid })
            {
                return proj.name
            }
            return "Local Smithers Flows"
        }
        if let chat = store.selectedDiscoveredChat {
            var parts: [String] = [chat.source.displayName]
            if let proj = chat.subtitleLabel {
                parts.append(proj)
            }
            if chat.messageCount > 0 {
                parts.append("\(chat.messageCount) messages")
            }
            return parts.joined(separator: " · ")
        }
        guard let session = store.selectedSession else {
            return store.connectionState.isOnline ? "Ready" : "Daemon Offline"
        }
        if session.isCoordinator {
            return "\(store.coordinatorBrainBadge) · \(store.safetyPosture.displayName)"
        }
        var parts: [String] = []
        if !session.isRoot {
            parts.append(session.id)
        }
        if !session.branch.isEmpty {
            parts.append(session.branch)
        } else if let project = store.selectedProject, !project.defaultBranch.isEmpty {
            parts.append(project.defaultBranch)
        }
        return parts.isEmpty ? "Workspace" : parts.joined(separator: " · ")
    }

    private func bannerToast(_ banner: VibemuxBanner) -> some View {
        let accent: Color = switch banner.kind {
        case .info: VibemuxTheme.secondaryInk(for: colorScheme)
        case .success: VibemuxTheme.emerald
        case .warning: VibemuxTheme.amber
        case .error: VibemuxTheme.rose
        }
        let icon: String = switch banner.kind {
        case .info: "info.circle.fill"
        case .success: "checkmark.circle.fill"
        case .warning: "exclamationmark.triangle.fill"
        case .error: "xmark.octagon.fill"
        }

        return HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.system(size: 12.5))
                .foregroundStyle(accent)
            Text(banner.message)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(2)
            Button {
                withAnimation { store.banner = nil }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.12), radius: 14, y: 5)
        .frame(maxWidth: 420)
    }
}
#endif
