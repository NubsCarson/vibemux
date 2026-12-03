#if os(macOS)
import SwiftUI

public struct SidebarView: View {
    private enum SidebarItem: Hashable {
        case coordinator
        case automations
        case discoveredChat(String)
        case session(String)
    }

    private enum FooterRow: Hashable {
        case quotas
        case worktrees
        case mesh
    }

    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openWindow) private var openWindow
    @State private var hoveredRow: FooterRow?
    @State private var showQuotasPopover = false
    @State private var showWorktreesPopover = false
    @State private var showMeshPopover = false
    @State private var showAllRecentChats = false

    public init(store: VibemuxStore) {
        self.store = store
    }

    private var selectionBinding: Binding<SidebarItem?> {
        Binding(
            get: {
                if store.showAutomations {
                    return .automations
                }
                if let chat = store.selectedDiscoveredChat {
                    return .discoveredChat(chat.compositeId)
                }
                if store.selectedSessionId == SessionRecord.coordinatorSessionId {
                    return .coordinator
                }
                if let sid = store.selectedSessionId {
                    return .session(sid)
                }
                return nil
            },
            set: { next in
                guard let next else { return }
                switch next {
                case .coordinator:
                    store.selectCoordinator()
                case .automations:
                    store.selectAutomations()
                case .discoveredChat(let compositeId):
                    if let chat = store.discoveredChats.first(where: { $0.compositeId == compositeId }) {
                        store.selectDiscoveredChat(chat)
                    }
                case .session(let sid):
                    store.selectSession(sid)
                }
            }
        )
    }

    public var body: some View {
        List(selection: selectionBinding) {
            // Section 0: Pinned Top-Level Vibe Coordinator Master Chat (⌘0) + Automations
            Section {
                coordinatorPinnedCard
                    .tag(SidebarItem.coordinator)
                    .listRowInsets(EdgeInsets(top: 4, leading: 6, bottom: 4, trailing: 6))
                    .listRowSeparator(.hidden)
                    .contextMenu {
                        Menu("Switch Brain") {
                            ForEach(CoordinatorBrain.allCases) { brain in
                                Button {
                                    Task { _ = await store.setCoordinatorBrain(brain) }
                                } label: {
                                    if store.coordinatorBrain == brain {
                                        Label(brain.displayName, systemImage: "checkmark")
                                    } else {
                                        Text(brain.displayName)
                                    }
                                }
                            }
                        }
                        Button("Start Live Voice") {
                            store.selectCoordinator()
                            if !store.voice.isLiveVoiceActive {
                                store.voice.toggleLiveVoice()
                            }
                        }
                        if let coord = store.coordinatorSession {
                            Divider()
                            Button("Stop Coordinator Session") {
                                Task { await store.stopSession(coord.id) }
                            }
                        }
                    }

                automationsSidebarRow
                    .tag(SidebarItem.automations)
                    .listRowSeparator(.hidden)

                windowGlassDemoSidebarRow
                    .listRowSeparator(.hidden)
            }

            // Section 1: Real Local Recent Chats (Antigravity, Claude Code, Codex)
            if !store.discoveredChats.isEmpty || store.isLoadingDiscoveredChats || store.connectionState.isOnline {
                recentChatsSection
            }

            // Section 2: Git Workspaces (clean folder/terminal icon + repo name + branch ONLY)
            Section {
                if store.projects.isEmpty {
                    emptyProjectsRow
                } else {
                    ForEach(store.projects) { project in
                        workspaceRows(project)
                    }
                }
            } header: {
                HStack {
                    Text("Workspaces")
                    Spacer()
                    if store.connectionState.isOnline {
                        Button {
                            store.activeSheet = .newProject
                        } label: {
                            Image(systemName: "plus")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(.tertiary)
                        }
                        .buttonStyle(.plain)
                        .help("Add Workspace (⌘N)")
                    }
                }
            }

            let archivedCount = store.sessions.filter(\.archived).count
            if archivedCount > 0 {
                Section {
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            store.showArchivedSessions.toggle()
                        }
                    } label: {
                        Label(
                            store.showArchivedSessions ? "Hide archived" : "Show \(archivedCount) archived",
                            systemImage: store.showArchivedSessions ? "eye.slash" : "archivebox"
                        )
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            whisperQuietFooter
        }
    }

    // MARK: - Pinned Top-Level Vibe Coordinator Obsidian Glass Card (⌘0)

    private var coordinatorPinnedCard: some View {
        let isSelected = store.isCoordinatorSelected
        let status = store.coordinatorSession.map { store.effectiveStatus(for: $0) } ?? .idle
        let cardShape = RoundedRectangle(cornerRadius: 12, style: .continuous)

        return HStack(spacing: 9) {
            ZStack {
                RoundedRectangle(cornerRadius: 8.5, style: .continuous)
                    .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                    .frame(width: 28, height: 28)
                RoundedRectangle(cornerRadius: 8.5, style: .continuous)
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    .frame(width: 28, height: 28)
                Image(systemName: "sparkles")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }

            VStack(alignment: .leading, spacing: 2.5) {
                HStack(spacing: 5) {
                    Text("Vibe Coordinator")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .layoutPriority(1)

                    Spacer(minLength: 4)

                    Text("⌘0")
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .fixedSize()
                }

                HStack(spacing: 5) {
                    StatusDotView(status: status, size: 5)
                    Text(store.coordinatorBrainBadge)
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 8)
        .background(
            cardShape.fill(
                isSelected
                    ? VibemuxTheme.hoverSurface(for: colorScheme)
                    : VibemuxTheme.smokedGlassFill(for: colorScheme).opacity(colorScheme == .dark ? 0.72 : 0.80)
            )
        )
        .overlay(
            cardShape.strokeBorder(
                isSelected
                    ? AnyShapeStyle(colorScheme == .dark ? Color.white.opacity(0.20) : Color.black.opacity(0.16))
                    : AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme)),
                lineWidth: 1.0
            )
            .allowsHitTesting(false)
        )
    }

    // MARK: - Automations Sidebar Row

    private var automationsSidebarRow: some View {
        let activeTriggers = store.currentAutomationsResponse()?.triggers.filter(\.enabled).count ?? 0
        return HStack(spacing: 8) {
            Image(systemName: "calendar.badge.clock")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(store.showAutomations ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 15)

            Text("Automations")
                .font(.system(size: 12.5, weight: store.showAutomations ? .semibold : .medium))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)

            Spacer(minLength: 4)

            if activeTriggers > 0 {
                Text("\(activeTriggers)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                    .fixedSize()
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: - Window Glass Demo Sidebar Action

    private var windowGlassDemoSidebarRow: some View {
        Button {
            openWindow(id: "window-glass-demo")
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "macwindow.on.rectangle")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 15)

                Text("Window Glass Demo")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)

                Spacer(minLength: 4)
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Open Milestone 1 Synthetic Window Glass Demo (Zero OS Permissions)")
        .accessibilityIdentifier("glass.openButton")
    }

    // MARK: - Recent Local Chats Section

    private var recentChatsSection: some View {
        let visibleChats = showAllRecentChats
            ? store.discoveredChats
            : Array(store.discoveredChats.prefix(10))

        return Section {
            if store.discoveredChats.isEmpty && store.isLoadingDiscoveredChats {
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.mini)
                    Text("Scanning local chats…")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
                .padding(.vertical, 2)
            } else if store.discoveredChats.isEmpty {
                Button {
                    store.activeSheet = .newAntigravityChat
                } label: {
                    Label("New Antigravity Chat…", systemImage: "sparkles")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .padding(.vertical, 2)
            } else {
                ForEach(visibleChats, id: \.compositeId) { chat in
                    recentChatRow(chat)
                        .tag(SidebarItem.discoveredChat(chat.compositeId))
                        .contextMenu {
                            Button("Continue in Vibe Coordinator") {
                                Task { _ = await store.handoffDiscoveredChatToCoordinator(chat) }
                            }
                            if chat.resumable {
                                Button("Resume in Vibemux") {
                                    Task { _ = await store.resumeDiscoveredChat(chat) }
                                }
                            } else {
                                Button("Open Workspace") {
                                    Task { _ = await store.openWorkspaceForDiscoveredChat(chat) }
                                }
                            }
                            if chat.source == .antigravity {
                                let isPinned = store.antigravityPinnedIds.contains(chat.id)
                                let isStarred = store.antigravityStarredIds.contains(chat.id)
                                Divider()
                                Button {
                                    Task { _ = await store.updateAntigravityChat(id: chat.id, pinned: !isPinned) }
                                } label: {
                                    Label(isPinned ? "Unpin Chat" : "Pin Chat", systemImage: isPinned ? "pin.slash" : "pin")
                                }
                                Button {
                                    Task { _ = await store.updateAntigravityChat(id: chat.id, starred: !isStarred) }
                                } label: {
                                    Label(isStarred ? "Unstar Chat" : "Star Chat", systemImage: isStarred ? "star.slash" : "star")
                                }
                            }
                            Divider()
                            Button("Refresh Recent Chats") {
                                Task { await store.refreshDiscoveredChats() }
                            }
                        }
                }

                if store.discoveredChats.count > 10 {
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            showAllRecentChats.toggle()
                        }
                    } label: {
                        Text(showAllRecentChats ? "Show fewer" : "Show all \(store.discoveredChats.count) chats")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .padding(.vertical, 1)
                }
            }
        } header: {
            HStack(spacing: 6) {
                Text("Recent Chats")
                Spacer()
                if store.connectionState.isOnline {
                    Button {
                        store.activeSheet = .newAntigravityChat
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.tertiary)
                    }
                    .buttonStyle(.plain)
                    .help("New Antigravity Chat")
                }
                Button {
                    Task { await store.refreshDiscoveredChats() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(.tertiary)
                }
                .buttonStyle(.plain)
                .help("Rescan Antigravity, Claude Code & Codex chats")
            }
        }
    }

    private func recentChatRow(_ chat: DiscoveredChatSummary) -> some View {
        let isLive = ChatMarkdownParser.isRecentlyActive(updatedAtMs: chat.updatedAt, runState: chat.runState)

        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: chat.source.sfSymbol)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 15, height: 15)
                .padding(.top, 1.5)

            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(chat.cleanTitle)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .layoutPriority(1)

                    Spacer(minLength: 4)

                    if isLive {
                        Circle()
                            .fill(VibemuxTheme.emerald)
                            .frame(width: 5.5, height: 5.5)
                    }

                    Text(VibemuxFormat.relativeTime(fromEpochMs: chat.updatedAt))
                        .font(.system(size: 10))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .lineLimit(1)
                        .fixedSize()
                }

                HStack(spacing: 4) {
                    if let proj = chat.subtitleLabel {
                        Text(proj)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    } else {
                        Text(chat.source.displayName)
                            .font(.system(size: 10.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                    }

                    if chat.resumable {
                        Text("·")
                            .foregroundStyle(.quaternary)
                        Text(chat.source.displayName)
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .lineLimit(1)
                    }
                }
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: - Workspaces & Sub-Agent Tree

    @ViewBuilder
    private func workspaceRows(_ project: ProjectRecord) -> some View {
        let root = store.rootSession(for: project)
        let children = store.childSessions(for: project.id)

        if let root {
            workspaceRootRow(project: project, root: root)
                .tag(SidebarItem.session(root.id))
                .contextMenu {
                    Button("Spawn Sub-Agent…") {
                        store.activeSheet = .spawnSubAgent(projectId: project.id)
                    }
                    Button("Open Diff Inspector") {
                        store.selectSession(root.id)
                        if !store.showDiffInspector { store.toggleDiffInspector() }
                    }
                    Divider()
                    Button("Stop Root Session") {
                        Task { await store.stopSession(root.id) }
                    }
                }
        } else {
            HStack(spacing: 7) {
                Image(systemName: "folder")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.secondary)
                    .frame(width: 15)
                Text(project.name)
                    .font(.system(size: 13, weight: .medium))
                    .lineLimit(1)
                Spacer()
                Text(project.defaultBranch)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(.tertiary)
            }
            .contextMenu {
                Button("Spawn Sub-Agent…") {
                    store.activeSheet = .spawnSubAgent(projectId: project.id)
                }
            }
        }

        ForEach(children) { child in
            childSessionRow(child)
                .tag(SidebarItem.session(child.id))
                .contextMenu {
                    Button("Send Ctrl-C") {
                        store.selectSession(child.id)
                        Task { await store.sendKey(.ctrlC) }
                    }
                    Button("Stop Session") {
                        Task { await store.stopSession(child.id) }
                    }
                    Divider()
                    if child.archived {
                        Button("Reopen Session") {
                            Task { await store.reopenSession(child.id) }
                        }
                    } else {
                        Button("Archive Session") {
                            Task { await store.archiveSession(child.id) }
                        }
                    }
                }
        }
    }

    private func workspaceRootRow(project: ProjectRecord, root: SessionRecord) -> some View {
        let status = store.effectiveStatus(for: root)
        let branch = root.branch.isEmpty ? project.defaultBranch : root.branch

        return HStack(spacing: 7) {
            Image(systemName: status == .working ? "terminal.fill" : "folder")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(status == .working || status == .blocked ? VibemuxTheme.statusColor(for: status) : .secondary)
                .frame(width: 15)

            Text(project.name)
                .font(.system(size: 13, weight: .medium))
                .lineLimit(1)
                .truncationMode(.tail)
                .layoutPriority(1)

            Spacer(minLength: 4)

            if !root.queuedPrompts.isEmpty {
                Text("\(root.queuedPrompts.count)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                    .fixedSize()
            }

            if status == .working || status == .blocked {
                StatusDotView(status: status, size: 5.5)
            }

            Text(branch)
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.vertical, 1.5)
    }

    private func childSessionRow(_ session: SessionRecord) -> some View {
        let status = store.effectiveStatus(for: session)
        let label = session.branch.isEmpty ? session.id : session.branch

        return HStack(spacing: 6) {
            Text("↳")
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(.quaternary)

            StatusDotView(status: status, size: 5)

            Text(label)
                .font(.system(size: 11.5, design: .monospaced))
                .foregroundStyle(session.archived ? .tertiary : .primary)
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 2)

            if !session.queuedPrompts.isEmpty {
                Text("\(session.queuedPrompts.count)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .fixedSize()
            }
        }
        .padding(.leading, 10)
        .opacity(session.archived ? 0.58 : 1.0)
    }

    private var emptyProjectsRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(store.connectionState.isOnline ? "No projects yet" : "Daemon offline")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.secondary)
            if store.connectionState.isOnline {
                Button {
                    store.activeSheet = .newProject
                } label: {
                    Label("Add Project", systemImage: "folder.badge.plus")
                        .font(.system(size: 11.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(.vertical, 10)
        .listRowSeparator(.hidden)
    }

    // MARK: - Whisper-Quiet Native Sidebar Footer (Zero Bordered Card Soup)

    private var whisperQuietFooter: some View {
        VStack(spacing: 0) {
            Divider().opacity(0.35)

            VStack(spacing: 1) {
                quotaFooterRow
                worktreesFooterRow
                meshFooterRow
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)

            Divider().opacity(0.22)

            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(connectionDotColor)
                        .frame(width: 6, height: 6)
                    Text(connectionFooterLabel)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                Button {
                    store.activeSheet = .newProject
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("New Project (⌘N)")

                Button {
                    store.activeSheet = .settings
                } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Connection Settings (⌘,)")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
    }

    private var quotaFooterRow: some View {
        let account = store.activeAccount
        let fraction = account?.fiveHourFraction ?? 0
        let inCooldown = account?.isInCooldown() ?? false

        return Button {
            showQuotasPopover.toggle()
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 7) {
                    Image(systemName: "gauge.with.dots.needle.67percent")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .frame(width: 14)

                    Text(account.map { $0.label.isEmpty ? $0.provider.cliLabel : $0.label } ?? "Quotas")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.primary.opacity(0.88))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Spacer(minLength: 4)

                    if let account {
                        if inCooldown {
                            Text("cooldown")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.amber)
                                .fixedSize()
                        } else {
                            Text("\(account.fiveHourPercent)%")
                                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .fixedSize()
                        }
                    } else {
                        Text("—")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .fixedSize()
                    }
                }

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(Color.primary.opacity(0.08))
                        Capsule()
                            .fill(inCooldown ? VibemuxTheme.amber : VibemuxTheme.quotaColor(for: fraction))
                            .frame(width: max(fraction > 0 ? 3 : 0, geo.size.width * fraction))
                    }
                }
                .frame(height: 2.5)
                .padding(.leading, 21)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .quotas ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .quotas : (hoveredRow == .quotas ? nil : hoveredRow) }
        .popover(isPresented: $showQuotasPopover, arrowEdge: .trailing) {
            QuotasSheetView(store: store, isPopover: true)
        }
    }

    private var worktreesFooterRow: some View {
        let dirty = store.dirtyWorktreeCount
        let disk = store.snapshot?.disk

        return Button {
            showWorktreesPopover.toggle()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .frame(width: 14)

                Text(dirty > 0 ? "\(dirty) dirty" : "\(store.activeWorktreeCount) worktrees")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.primary.opacity(0.84))
                    .lineLimit(1)

                if dirty > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 4)

                if let disk {
                    Text(disk.freeDiskFormatted)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(disk.isLowDisk ? VibemuxTheme.amber : .secondary)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .worktrees ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .worktrees : (hoveredRow == .worktrees ? nil : hoveredRow) }
        .popover(isPresented: $showWorktreesPopover, arrowEdge: .trailing) {
            WorktreesSheetView(store: store, isPopover: true)
        }
    }

    private var meshFooterRow: some View {
        let pending = store.pendingApprovals.count

        return Button {
            showMeshPopover.toggle()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "network")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .frame(width: 14)

                Text("Mesh · \(store.onlineNodeCount)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.primary.opacity(0.84))
                    .lineLimit(1)

                if pending > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 4)

                if pending > 0 {
                    Text("\(pending)")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.amber)
                        .fixedSize()
                } else if !store.mcpAttachments.isEmpty {
                    Text("\(store.mcpAttachments.count) MCP")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .fixedSize()
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .mesh ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .mesh : (hoveredRow == .mesh ? nil : hoveredRow) }
        .popover(isPresented: $showMeshPopover, arrowEdge: .trailing) {
            MeshSheetView(store: store, isPopover: true)
        }
    }

    private var connectionDotColor: Color {
        switch store.connectionState {
        case .connected: VibemuxTheme.emerald
        case .connecting, .reconnecting: VibemuxTheme.amber
        case .offline: VibemuxTheme.rose
        }
    }

    private var connectionFooterLabel: String {
        switch store.connectionState {
        case .connected:
            if let v = store.snapshot?.version {
                return "v\(v)"
            }
            return "Connected"
        case .connecting:
            return "Connecting…"
        case .reconnecting:
            return "Reconnecting…"
        case .offline:
            return "Offline"
        }
    }
}
#endif
