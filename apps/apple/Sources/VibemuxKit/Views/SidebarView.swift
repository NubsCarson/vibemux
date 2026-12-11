#if os(macOS)
import SwiftUI

public struct SidebarView: View {
    private enum SidebarItem: Hashable {
        case coordinator
        case automations
        case discoveredChat(String)
        case session(String)
    }

    private enum FooterChip: Hashable {
        case quotas
        case worktrees
        case mesh
    }

    private static let defaultRecentChatsLimit = 5

    @Bindable var store: VibemuxStore
    public let onRemoveWorkspace: ((ProjectRecord) -> Void)?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.controlActiveState) private var controlActiveState
    @State private var hoveredChip: FooterChip?
    @State private var showQuotasPopover = false
    @State private var showWorktreesPopover = false
    @State private var showMeshPopover = false
    @State private var showAllRecentChats = false
    @State private var showToolsGroup = false
    @State private var pendingRemovalProject: ProjectRecord?

    public init(
        store: VibemuxStore,
        onRemoveWorkspace: ((ProjectRecord) -> Void)? = nil
    ) {
        self.store = store
        self.onRemoveWorkspace = onRemoveWorkspace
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
        VStack(spacing: 0) {
            List(selection: selectionBinding) {
                // Section -1: Needs Attention / Blocked Agents (pinned at very top whenever any agent is blocked)
                if store.blockedAgentCount > 0 {
                    needsAttentionSection
                }

                // Section 0: Vibe Coordinator (⌘0)
                Section {
                    coordinatorSidebarRow
                        .tag(SidebarItem.coordinator)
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
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Spacer()
                        if store.connectionState.isOnline {
                            Button {
                                store.activeSheet = .newProject
                            } label: {
                                Image(systemName: "plus")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            }
                            .buttonStyle(.plain)
                            .help("Add Workspace (⌘N)")
                        }
                    }
                }

                // Section 3: Collapsible Workspace Tools (Automations, Mesh, Quotas, Window Glass)
                toolsDisclosureSection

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
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .listStyle(.sidebar)
            .clipped()
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            sidebarFooterDock
        }
        .alert(
            "Remove Workspace?",
            isPresented: Binding(
                get: { pendingRemovalProject != nil },
                set: { if !$0 { pendingRemovalProject = nil } }
            ),
            presenting: pendingRemovalProject
        ) { project in
            Button("Remove", role: .destructive) {
                pendingRemovalProject = nil
                onRemoveWorkspace?(project)
            }
            Button("Cancel", role: .cancel) {
                pendingRemovalProject = nil
            }
        } message: { project in
            Text("Remove \"\(project.name)\" from Vibemux? Files on disk will not be deleted.")
        }
    }

    // MARK: - Selection Helpers

    private func isRowSelected(_ item: SidebarItem) -> Bool {
        selectionBinding.wrappedValue == item
    }

    private func usesActiveSelectionInk(for item: SidebarItem) -> Bool {
        isRowSelected(item) && controlActiveState != .inactive
    }

    // MARK: - Needs Attention / Blocked Agents Section

    private var needsAttentionSection: some View {
        let blockedList: [AgentStatusSnapshot] = {
            var seen = Set<String>()
            var result: [AgentStatusSnapshot] = []
            for item in store.blockedAgentStatuses {
                if seen.insert(item.sessionId).inserted {
                    result.append(item)
                }
            }
            for approval in store.agentPendingApprovals where seen.insert(approval.sessionId).inserted {
                result.append(
                    AgentStatusSnapshot(
                        sessionId: approval.sessionId,
                        projectId: approval.projectId,
                        state: .blocked,
                        kind: approval.kind,
                        title: approval.title,
                        msg: approval.message,
                        updatedAt: approval.createdAt
                    )
                )
            }
            for sess in store.orderedVisibleSessions where !sess.archived {
                if (store.effectiveStatus(for: sess) == .blocked || store.effectiveOscState(for: sess) == .blocked),
                   seen.insert(sess.id).inserted
                {
                    result.append(
                        AgentStatusSnapshot(
                            sessionId: sess.id,
                            projectId: sess.projectId,
                            state: .blocked,
                            kind: .permission,
                            title: store.displayTitle(for: sess),
                            msg: store.effectiveOscMessage(for: sess),
                            updatedAt: sess.updatedAt
                        )
                    )
                }
            }
            return result
        }()

        return Section {
            ForEach(blockedList) { item in
                blockedAgentRow(item)
                    .tag(SidebarItem.session(item.sessionId))
                    .listRowSeparator(.hidden)
            }
        } header: {
            HStack(spacing: 6) {
                Circle()
                    .fill(VibemuxTheme.amber)
                    .frame(width: 6, height: 6)
                Text("Needs Attention")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.amber)
                Spacer()
                Text("\(store.blockedAgentCount)")
                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.amber)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(VibemuxTheme.amber.opacity(0.16), in: Capsule())
            }
        }
    }

    private func blockedAgentRow(_ item: AgentStatusSnapshot) -> some View {
        let highlightInk = usesActiveSelectionInk(for: .session(item.sessionId))
        let session = store.sessions.first(where: { $0.id == item.sessionId })
        let title: String = {
            if let session {
                return store.displayTitle(for: session)
            }
            return item.title.isEmpty ? item.sessionId : item.title
        }()
        let badgeKind = item.kind ?? store.agentPendingApprovals(for: item.sessionId).first?.kind ?? .permission
        let tint: Color = item.state == .error ? VibemuxTheme.rose : VibemuxTheme.amber

        return HStack(spacing: 7) {
            Image(systemName: badgeKind.sfSymbol)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(highlightInk ? Color.white : tint)
                .frame(width: 15)

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Text(title)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)

                    Text(badgeKind.displayName.lowercased())
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(highlightInk ? Color.white : tint)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(
                            (highlightInk ? Color.white.opacity(0.22) : tint.opacity(0.16)),
                            in: Capsule()
                        )
                        .fixedSize()
                }

                if !item.msg.isEmpty {
                    Text(item.msg)
                        .font(.system(size: 10.5))
                        .foregroundStyle(highlightInk ? Color.white.opacity(0.82) : VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }

            Spacer(minLength: 4)

            Button {
                store.activeSheet = .agentPeek(sessionId: item.sessionId)
            } label: {
                Text("Peek")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(highlightInk ? Color.white : tint)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(
                        (highlightInk ? Color.white.opacity(0.22) : tint.opacity(0.14)),
                        in: Capsule()
                    )
            }
            .buttonStyle(.plain)
            .help("Quick Peek & Approve")
        }
        .padding(.vertical, 2.5)
    }

    // MARK: - Collapsible Tools Section

    private var toolsDisclosureSection: some View {
        Section {
            DisclosureGroup(isExpanded: $showToolsGroup) {
                automationsSidebarRow
                    .tag(SidebarItem.automations)
                    .listRowSeparator(.hidden)

                toolActionRow(
                    title: "Mesh & Approvals",
                    systemImage: "network",
                    badge: store.totalAttentionApprovalsCount > 0 ? "\(store.totalAttentionApprovalsCount)" : nil
                ) {
                    store.activeSheet = .mesh
                }

                toolActionRow(
                    title: "Quotas & Failover",
                    systemImage: "gauge.with.dots.needle.67percent",
                    badge: store.activeAccount.map { "\($0.fiveHourPercent)%" }
                ) {
                    store.activeSheet = .quotas
                }

                toolActionRow(
                    title: "Window Glass",
                    systemImage: "macwindow.on.rectangle",
                    badge: nil
                ) {
                    store.activeSheet = .windowGlass
                }

                toolActionRow(
                    title: "Rex Sessions",
                    systemImage: "rectangle.3.group",
                    badge: store.rexStatus?.running == true
                        ? (store.rexStatus?.sessionCount.map { "\($0)" } ?? "Live")
                        : nil
                ) {
                    store.activeSheet = .rexSessions
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "wrench.and.screwdriver")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text("Tools")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
        }
    }

    private func toolActionRow(
        title: String,
        systemImage: String,
        badge: String?,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: systemImage)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 15)
                Text(title)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let badge {
                    VibemuxGlassBadge(badge)
                }
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowSeparator(.hidden)
    }

    // MARK: - Live Agent Status Indicator

    @ViewBuilder
    private func liveStatusIndicator(for session: SessionRecord, highlightInk: Bool) -> some View {
        let liveState = store.agentStatus(for: session.id)?.state
        let displayStatus = store.effectiveStatus(for: session)
        let effectiveRunState: AgentRunState = {
            if let liveState { return liveState }
            switch displayStatus {
            case .blocked: return .blocked
            case .working: return .working
            case .done: return .done
            case .idle, .archived: return .idle
            }
        }()

        switch effectiveRunState {
        case .blocked:
            Circle()
                .fill(highlightInk ? Color.white : VibemuxTheme.amber)
                .frame(width: 6, height: 6)
        case .error:
            Circle()
                .fill(highlightInk ? Color.white : VibemuxTheme.rose)
                .frame(width: 6, height: 6)
        case .working:
            Circle()
                .fill(highlightInk ? Color.white : VibemuxTheme.emerald)
                .frame(width: 6, height: 6)
        case .done:
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(highlightInk ? Color.white.opacity(0.9) : VibemuxTheme.emerald)
        case .idle:
            Circle()
                .fill(highlightInk ? Color.white.opacity(0.45) : VibemuxTheme.slate.opacity(0.45))
                .frame(width: 5, height: 5)
        }
    }

    // MARK: - Vibe Coordinator Sidebar Row (⌘0)

    private var coordinatorSidebarRow: some View {
        let isSelected = isRowSelected(.coordinator)
        let highlightInk = usesActiveSelectionInk(for: .coordinator)
        let status = store.coordinatorSession.map { store.effectiveStatus(for: $0) } ?? .idle

        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: "command")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(
                    highlightInk
                        ? Color.white
                        : (isSelected ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                )
                .frame(width: 15, height: 15)
                .padding(.top, 1.5)

            VStack(alignment: .leading, spacing: 1.5) {
                HStack(spacing: 4) {
                    Text("Vibe Coordinator")
                        .font(.system(size: 12.5, weight: isSelected ? .semibold : .medium))
                        .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .layoutPriority(1)

                    Spacer(minLength: 4)

                    Text("⌘0")
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(highlightInk ? Color.white.opacity(0.76) : VibemuxTheme.tertiaryInk(for: colorScheme))
                        .fixedSize()
                }

                HStack(spacing: 5) {
                    StatusDotView(status: status, size: 5)
                    Text(store.coordinatorBrainBadge)
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(highlightInk ? Color.white.opacity(0.84) : VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: - Automations Sidebar Row

    private var automationsSidebarRow: some View {
        let isSelected = isRowSelected(.automations)
        let highlightInk = usesActiveSelectionInk(for: .automations)
        let activeTriggers = store.currentAutomationsResponse()?.triggers.filter(\.enabled).count ?? 0
        return HStack(spacing: 8) {
            Image(systemName: "calendar.badge.clock")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(
                    highlightInk
                        ? Color.white
                        : (isSelected ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                )
                .frame(width: 15)

            Text("Automations")
                .font(.system(size: 12.5, weight: isSelected ? .semibold : .medium))
                .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)

            Spacer(minLength: 4)

            if activeTriggers > 0 {
                VibemuxGlassBadge("\(activeTriggers)")
            }
        }
        .padding(.vertical, 2)
    }

    // MARK: - Recent Local Chats Section

    private var recentChatsSection: some View {
        let visibleChats = showAllRecentChats
            ? store.discoveredChats
            : Array(store.discoveredChats.prefix(Self.defaultRecentChatsLimit))

        return Section {
            if store.discoveredChats.isEmpty && store.isLoadingDiscoveredChats {
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.mini)
                    Text("Scanning local chats…")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .padding(.vertical, 2)
            } else if store.discoveredChats.isEmpty {
                Button {
                    store.activeSheet = .newAntigravityChat
                } label: {
                    Label("New Antigravity Chat…", systemImage: "square.and.pencil")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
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

                if store.discoveredChats.count > Self.defaultRecentChatsLimit {
                    Button {
                        withAnimation(VibemuxMotion.controlSpring) {
                            showAllRecentChats.toggle()
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(showAllRecentChats ? "Show fewer" : "Show all \(store.discoveredChats.count)")
                                .font(.system(size: 10.5, weight: .medium))
                            Image(systemName: showAllRecentChats ? "chevron.up" : "chevron.down")
                                .font(.system(size: 8.5, weight: .semibold))
                        }
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                        .overlay(
                            Capsule()
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                .allowsHitTesting(false)
                        )
                    }
                    .buttonStyle(.plain)
                    .focusEffectDisabled()
                    .padding(.vertical, 2)
                    .listRowSeparator(.hidden)
                }
            }
        } header: {
            HStack(spacing: 6) {
                Text("Recent Chats")
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Spacer()
                if store.connectionState.isOnline {
                    Button {
                        store.activeSheet = .newAntigravityChat
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .buttonStyle(.plain)
                    .help("New Antigravity Chat")
                }
                Button {
                    Task { await store.refreshDiscoveredChats() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .buttonStyle(.plain)
                .help("Rescan Antigravity, Claude Code & Codex chats")
            }
        }
    }

    private func recentChatRow(_ chat: DiscoveredChatSummary) -> some View {
        let highlightInk = usesActiveSelectionInk(for: .discoveredChat(chat.compositeId))
        let isLive = ChatMarkdownParser.isRecentlyActive(updatedAtMs: chat.updatedAt, runState: chat.runState)

        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: chat.source.sfSymbol)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 15, height: 15)
                .padding(.top, 1.5)

            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text(chat.cleanTitle)
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.primaryInk(for: colorScheme))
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
                        .foregroundStyle(highlightInk ? Color.white.opacity(0.76) : VibemuxTheme.tertiaryInk(for: colorScheme))
                        .lineLimit(1)
                        .fixedSize()
                }

                HStack(spacing: 4) {
                    if let proj = chat.subtitleLabel {
                        Text(proj)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(highlightInk ? Color.white.opacity(0.84) : VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    } else {
                        Text(chat.source.displayName)
                            .font(.system(size: 10.5))
                            .foregroundStyle(highlightInk ? Color.white.opacity(0.84) : VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                    }

                    if chat.resumable {
                        Text("·")
                            .foregroundStyle(highlightInk ? Color.white.opacity(0.68) : VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(chat.source.displayName)
                            .font(.system(size: 10))
                            .foregroundStyle(highlightInk ? Color.white.opacity(0.76) : VibemuxTheme.tertiaryInk(for: colorScheme))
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
                    Button("Program Resume (OSC 7577)…") {
                        store.activeSheet = .sessionResume(sessionId: root.id)
                    }
                    let rootAlwaysResume = store.isAlwaysResumeEnabled(for: root)
                    Button(rootAlwaysResume ? "Disable Always-Resume" : "Enable Always-Resume") {
                        Task { _ = await store.setSessionAlwaysResume(sessionId: root.id, enabled: !rootAlwaysResume) }
                    }
                    Divider()
                    Button("Stop Root Session") {
                        Task { await store.stopSession(root.id) }
                    }
                    if onRemoveWorkspace != nil && project.id != SessionRecord.coordinatorSessionId {
                        Divider()
                        Button("Remove Workspace", role: .destructive) {
                            pendingRemovalProject = project
                        }
                    }
                }
        } else {
            HStack(spacing: 7) {
                Image(systemName: "folder")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 15)
                Text(project.name)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer()
                if !project.defaultBranch.isEmpty {
                    Text(project.defaultBranch)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
            .contextMenu {
                Button("Spawn Sub-Agent…") {
                    store.activeSheet = .spawnSubAgent(projectId: project.id)
                }
                if onRemoveWorkspace != nil && project.id != SessionRecord.coordinatorSessionId {
                    Divider()
                    Button("Remove Workspace", role: .destructive) {
                        pendingRemovalProject = project
                    }
                }
            }
        }

        ForEach(children) { child in
            childSessionRow(child, siblings: children)
                .tag(SidebarItem.session(child.id))
                .contextMenu {
                    Button("Send Ctrl-C") {
                        store.selectSession(child.id)
                        Task { await store.sendKey(.ctrlC) }
                    }
                    Button("Program Resume (OSC 7577)…") {
                        store.activeSheet = .sessionResume(sessionId: child.id)
                    }
                    let childAlwaysResume = store.isAlwaysResumeEnabled(for: child)
                    Button(childAlwaysResume ? "Disable Always-Resume" : "Enable Always-Resume") {
                        Task { _ = await store.setSessionAlwaysResume(sessionId: child.id, enabled: !childAlwaysResume) }
                    }
                    Button("Stop Session") {
                        Task { await store.stopSession(child.id) }
                    }
                    Divider()
                    Button("Close Session (Undoable)", role: .destructive) {
                        Task { _ = await store.closeSessionWithUndo(sessionId: child.id) }
                    }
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
        let highlightInk = usesActiveSelectionInk(for: .session(root.id))
        let status = store.effectiveStatus(for: root)
        let branch = root.branch.isEmpty ? project.defaultBranch : root.branch

        return HStack(spacing: 8) {
            Image(systemName: status == .working ? "terminal.fill" : "folder")
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(
                    highlightInk
                        ? Color.white
                        : (status == .working || status == .blocked
                            ? VibemuxTheme.statusColor(for: status)
                            : VibemuxTheme.secondaryInk(for: colorScheme))
                )
                .frame(width: 15)

            Text(project.name)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(highlightInk ? Color.white : VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)
                .truncationMode(.tail)
                .layoutPriority(1)

            Spacer(minLength: 4)

            if !root.queuedPrompts.isEmpty {
                VibemuxGlassBadge("\(root.queuedPrompts.count)")
            }

            liveStatusIndicator(for: root, highlightInk: highlightInk)

            if !branch.isEmpty {
                Text(branch)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(highlightInk ? Color.white.opacity(0.82) : VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        }
        .padding(.vertical, 1.5)
    }

    private func childSessionRow(_ session: SessionRecord, siblings: [SessionRecord]) -> some View {
        let highlightInk = usesActiveSelectionInk(for: .session(session.id))
        let label = Self.childDisplayLabel(for: session, siblings: siblings)
        let branchSummary = session.branch.trimmingCharacters(in: .whitespacesAndNewlines)

        return HStack(spacing: 6) {
            Text("↳")
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(highlightInk ? Color.white.opacity(0.72) : VibemuxTheme.tertiaryInk(for: colorScheme))

            liveStatusIndicator(for: session, highlightInk: highlightInk)

            Text(label)
                .font(.system(size: 11.5, design: .monospaced))
                .foregroundStyle(
                    highlightInk
                        ? Color.white
                        : (session.archived
                            ? VibemuxTheme.tertiaryInk(for: colorScheme)
                            : VibemuxTheme.primaryInk(for: colorScheme))
                )
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 2)

            if !session.queuedPrompts.isEmpty {
                Text("\(session.queuedPrompts.count)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(highlightInk ? Color.white.opacity(0.84) : VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize()
            }
        }
        .padding(.leading, 10)
        .opacity(session.archived ? 0.58 : 1.0)
        .help(
            branchSummary.isEmpty
                ? "\(session.harness.displayName) · \(session.id)"
                : "\(session.harness.displayName) · \(branchSummary) · \(session.id)"
        )
    }

    /// Disambiguates child session rows when branch is empty or duplicated across siblings in the same workspace.
    internal static func childDisplayLabel(for session: SessionRecord, siblings: [SessionRecord]) -> String {
        let rawBranch = session.branch.trimmingCharacters(in: .whitespacesAndNewlines)
        let suffix = shortSessionSuffix(session.id)

        guard !rawBranch.isEmpty else {
            return "\(session.harness.displayName) · \(suffix)"
        }

        let sameBranchSiblings = siblings.filter {
            $0.branch.trimmingCharacters(in: .whitespacesAndNewlines) == rawBranch
        }
        guard sameBranchSiblings.count > 1 else {
            return rawBranch
        }

        let sameHarnessCount = sameBranchSiblings.filter { $0.harness == session.harness }.count
        if sameHarnessCount <= 1 {
            return "\(rawBranch) · \(session.harness.displayName)"
        }
        return "\(session.harness.displayName) · \(suffix)"
    }

    private static func shortSessionSuffix(_ sessionId: String) -> String {
        let trimmed = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        if let lastPart = trimmed.split(separator: "-").last, !lastPart.isEmpty {
            let segment = String(lastPart)
            if segment.count <= 6 {
                return segment
            }
            return String(segment.suffix(4))
        }
        return String(trimmed.suffix(4))
    }

    private var emptyProjectsRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(store.connectionState.isOnline ? "No workspaces yet" : "Daemon offline")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            if store.connectionState.isOnline {
                VibemuxGlassButton(
                    "Add Workspace",
                    systemImage: "folder.badge.plus",
                    compact: true
                ) {
                    store.activeSheet = .newProject
                }
            }
        }
        .padding(.vertical, 10)
        .listRowSeparator(.hidden)
    }

    // MARK: - Compact Pinned Obsidian Liquid Glass Footer Dock (~64pt, Zero Overlap)

    private var sidebarFooterDock: some View {
        VStack(spacing: 0) {
            Rectangle()
                .fill(VibemuxTheme.hairline(for: colorScheme))
                .frame(height: 1)

            VStack(spacing: 5) {
                // Row 1: Single compact interactive Obsidian pill strip (Quotas · Worktrees · Mesh)
                HStack(spacing: 5) {
                    quotasDockChip
                    worktreesDockChip
                    meshDockChip
                }

                // Row 2: Slim connection utility bar + Settings gear (⌘,)
                HStack(spacing: 6) {
                    Circle()
                        .fill(connectionDotColor)
                        .frame(width: 6, height: 6)

                    Text(connectionFooterLabel)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Spacer(minLength: 4)

                    KeepAwakeIndicatorChip(store: store, compact: true)

                    VibemuxGlassIconButton(
                        systemImage: "gearshape",
                        size: 20,
                        iconSize: 10,
                        accessibilityLabel: "Connection Settings"
                    ) {
                        store.activeSheet = .settings
                    }
                    .help("Connection Settings (⌘,)")
                }
                .frame(height: 20)
                .padding(.horizontal, 2)
            }
            .padding(.horizontal, 10)
            .padding(.top, 7)
            .padding(.bottom, 7)
        }
        .background(VibemuxTheme.sidebarFooterBackground(for: colorScheme))
    }

    private var quotasDockChip: some View {
        let account = store.activeAccount
        let fraction = min(max(account?.fiveHourFraction ?? 0, 0), 1)
        let inCooldown = account?.isInCooldown() ?? false
        let dotColor: Color = if account == nil {
            VibemuxTheme.slate.opacity(0.55)
        } else if inCooldown {
            VibemuxTheme.amber
        } else if fraction >= 0.72 {
            VibemuxTheme.quotaColor(for: fraction)
        } else {
            VibemuxTheme.emerald
        }
        let chipText: String = if let account {
            inCooldown ? "Cool" : "\(account.fiveHourPercent)%"
        } else {
            "Quotas"
        }
        let tooltip: String = {
            guard let account else { return "Quotas & Failover" }
            let name = account.label.isEmpty ? account.provider.cliLabel : account.label
            return inCooldown
                ? "Quotas — \(name) in cooldown"
                : "Quotas — \(name): \(account.fiveHourPercent)% of 5h window"
        }()

        return dockChipButton(
            chip: .quotas,
            isActive: showQuotasPopover,
            helpText: tooltip
        ) {
            showQuotasPopover.toggle()
        } label: {
            HStack(spacing: 4) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 4.5, height: 4.5)
                Image(systemName: "gauge.with.dots.needle.67percent")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text(chipText)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(inCooldown ? VibemuxTheme.amber : VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
        }
        .popover(isPresented: $showQuotasPopover, arrowEdge: .trailing) {
            QuotasSheetView(store: store, isPopover: true)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    private var worktreesDockChip: some View {
        let dirty = store.dirtyWorktreeCount
        let active = store.activeWorktreeCount
        let disk = store.snapshot?.disk
        let countLabel = dirty > 0 ? "\(dirty)" : "\(active)"
        let tooltip: String = {
            var parts = [dirty > 0 ? "\(dirty) dirty worktree\(dirty == 1 ? "" : "s")" : "\(active) worktree\(active == 1 ? "" : "s")"]
            if let disk {
                parts.append("\(disk.freeDiskFormatted) free")
            }
            return "Worktrees — " + parts.joined(separator: " · ")
        }()

        return dockChipButton(
            chip: .worktrees,
            isActive: showWorktreesPopover,
            helpText: tooltip
        ) {
            showWorktreesPopover.toggle()
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text(countLabel)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                if dirty > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5, height: 5)
                }
            }
        }
        .popover(isPresented: $showWorktreesPopover, arrowEdge: .trailing) {
            WorktreesSheetView(store: store, isPopover: true)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    private var meshDockChip: some View {
        let online = store.onlineNodeCount
        let pending = store.pendingApprovals.count
        let tooltip: String = {
            var parts = ["\(online) online node\(online == 1 ? "" : "s")"]
            if pending > 0 {
                parts.append("\(pending) pending approval\(pending == 1 ? "" : "s")")
            }
            if !store.mcpAttachments.isEmpty {
                parts.append("\(store.mcpAttachments.count) MCP")
            }
            return "Mesh — " + parts.joined(separator: " · ")
        }()

        return dockChipButton(
            chip: .mesh,
            isActive: showMeshPopover,
            helpText: tooltip
        ) {
            showMeshPopover.toggle()
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "network")
                    .font(.system(size: 9.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text("\(online)")
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                if pending > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5, height: 5)
                }
            }
        }
        .popover(isPresented: $showMeshPopover, arrowEdge: .trailing) {
            MeshSheetView(store: store, isPopover: true)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    private func dockChipButton<Label: View>(
        chip: FooterChip,
        isActive: Bool,
        helpText: String,
        action: @escaping () -> Void,
        @ViewBuilder label: () -> Label
    ) -> some View {
        let isHovered = (hoveredChip == chip)
        let fill: Color = if colorScheme == .dark {
            (isActive || isHovered)
                ? Color(red: 38.0 / 255.0, green: 42.0 / 255.0, blue: 52.0 / 255.0)
                : Color(red: 28.0 / 255.0, green: 31.0 / 255.0, blue: 38.0 / 255.0)
        } else {
            Color.black.opacity((isActive || isHovered) ? 0.10 : 0.06)
        }

        return Button(action: action) {
            label()
                .padding(.horizontal, 6)
                .frame(maxWidth: .infinity)
                .frame(height: 24)
                .background { dockChipBackground(fill: fill, isActive: isActive) }
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .onHover { hovering in
            if hovering {
                hoveredChip = chip
            } else if hoveredChip == chip {
                hoveredChip = nil
            }
        }
        .help(helpText)
    }

    @ViewBuilder
    private func dockChipBackground(fill: Color, isActive: Bool) -> some View {
        let borderStyle: AnyShapeStyle = isActive
            ? AnyShapeStyle(colorScheme == .dark ? Color.white.opacity(0.24) : Color.black.opacity(0.20))
            : AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))

        Capsule()
            .fill(fill)
            .overlay(
                Capsule()
                    .strokeBorder(borderStyle, lineWidth: 1)
                    .allowsHitTesting(false)
            )
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.22 : 0.04), radius: 2, y: 1)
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
            if let v = store.snapshot?.version, !v.isEmpty {
                return "Live · v\(v)"
            }
            return "Live"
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
