import SwiftUI

// MARK: - Pure Search Matching Helpers (Unit-Testable)

public enum CommandPaletteMatcher {
    public static func matchesCoordinator(query: String, brainBadge: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return true }
        let haystacks = [
            "vibe coordinator",
            "vibe-coordinator",
            "coordinator",
            "master chat",
            "omni",
            brainBadge.lowercased(),
            "auto",
            "claude",
            "codex",
        ]
        return haystacks.contains(where: { $0.contains(q) })
    }

    public static func filterDiscoveredChats(
        _ chats: [DiscoveredChatSummary],
        query: String,
        emptyLimit: Int = 6
    ) -> [DiscoveredChatSummary] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else {
            return Array(chats.prefix(emptyLimit))
        }
        return chats.filter { chat in
            chat.cleanTitle.lowercased().contains(q)
                || chat.preview.lowercased().contains(q)
                || chat.source.rawValue.lowercased().contains(q)
                || chat.source.displayName.lowercased().contains(q)
                || (chat.projectName?.lowercased().contains(q) ?? false)
                || (chat.cwd?.lowercased().contains(q) ?? false)
                || (chat.deviceName?.lowercased().contains(q) ?? false)
                || chat.id.lowercased().contains(q)
        }
    }

    public static func filterSessions(
        _ sessions: [SessionRecord],
        projects: [ProjectRecord],
        query: String,
        emptyLimit: Int = 6
    ) -> [SessionRecord] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let base = sessions.filter { !$0.archived && !$0.isCoordinator }
        guard !q.isEmpty else { return Array(base.prefix(emptyLimit)) }
        return base.filter { session in
            let projName = projects.first(where: { $0.id == session.projectId })?.name.lowercased() ?? ""
            return session.id.lowercased().contains(q)
                || projName.contains(q)
                || session.branch.lowercased().contains(q)
                || session.harness.rawValue.lowercased().contains(q)
                || session.harness.displayName.lowercased().contains(q)
        }
    }

    public static func filterSshHosts(
        _ hosts: [SshHostRecord],
        query: String,
        emptyLimit: Int = 4
    ) -> [SshHostRecord] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return Array(hosts.prefix(emptyLimit)) }
        if q == "ssh" { return hosts }
        return hosts.filter { host in
            host.alias.lowercased().contains(q)
                || (host.hostname?.lowercased().contains(q) ?? false)
                || (host.user?.lowercased().contains(q) ?? false)
                || host.endpoint.lowercased().contains(q)
                || host.connectionSummary.lowercased().contains(q)
        }
    }
}

// MARK: - Command Palette View (⌘K)

public struct CommandPaletteView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    @State private var query: String
    @State private var searchHits: [SearchHit] = []
    @State private var isSearching = false
    @State private var searchTask: Task<Void, Never>?
    @FocusState private var fieldFocused: Bool

    public init(store: VibemuxStore, initialQuery: String = "") {
        self.store = store
        _query = State(initialValue: initialQuery)
    }

    private struct QuickCommand: Identifiable {
        let id: String
        let title: String
        let subtitle: String
        let symbol: String
        let shortcut: String?
        let action: @MainActor () -> Void
    }

    public var body: some View {
        ZStack {
            Color.black.opacity(colorScheme == .dark ? 0.55 : 0.28)
                .ignoresSafeArea()
                .onTapGesture {
                    dismiss()
                }

            VStack(spacing: 0) {
                // Search Bar
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.secondary)

                    TextField("Search Vibe Coordinator, local chats, workspaces, SSH hosts, or commands…", text: $query)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .focused($fieldFocused)
                        .onSubmit {
                            runTopMatch()
                        }

                    if isSearching {
                        ProgressView()
                            .controlSize(.mini)
                    } else if !query.isEmpty {
                        Button {
                            query = ""
                            searchHits = []
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(.tertiary)
                        }
                        .buttonStyle(.plain)
                    }

                    Text("ESC")
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4))
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                // Results
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        if showCoordinatorMatch {
                            sectionHeader("Vibe Coordinator")
                            coordinatorRow
                        }

                        if !filteredDiscoveredChats.isEmpty {
                            sectionHeader("Local Chats (\(filteredDiscoveredChats.count))")
                            ForEach(filteredDiscoveredChats, id: \.compositeId) { chat in
                                discoveredChatRow(chat)
                            }
                        }

                        if !filteredSessions.isEmpty {
                            sectionHeader("Workspaces & Sessions")
                            ForEach(filteredSessions) { session in
                                sessionRow(session)
                            }
                        }

                        if !filteredSshHosts.isEmpty {
                            sectionHeader("SSH Machines")
                            ForEach(filteredSshHosts) { host in
                                sshHostRow(host)
                            }
                        }

                        if !filteredCommands.isEmpty {
                            sectionHeader("Commands")
                            ForEach(filteredCommands) { cmd in
                                commandRow(cmd)
                            }
                        }

                        if !searchHits.isEmpty {
                            sectionHeader("Transcript Matches")
                            ForEach(searchHits) { hit in
                                transcriptHitRow(hit)
                            }
                        }

                        if !showCoordinatorMatch
                            && filteredDiscoveredChats.isEmpty
                            && filteredSessions.isEmpty
                            && filteredSshHosts.isEmpty
                            && filteredCommands.isEmpty
                            && searchHits.isEmpty
                            && !isSearching
                        {
                            Text("No matches for “\(query)”")
                                .font(.system(size: 12.5))
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .center)
                                .padding(.vertical, 28)
                        }
                    }
                    .padding(10)
                }
                .frame(maxHeight: 420)
            }
            .frame(maxWidth: 600)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(
                        colorScheme == .dark
                            ? Color(red: 0.09, green: 0.10, blue: 0.135).opacity(0.94)
                            : Color.white.opacity(0.94)
                    )
            )
            .overlay(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.85)
            )
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.52 : 0.18), radius: 34, y: 16)
            .padding(24)
        }
        .onAppear {
            fieldFocused = true
        }
        #if os(macOS)
        .onExitCommand {
            dismiss()
        }
        #endif
        .onChange(of: query) { _, newValue in
            triggerLiveSearch(newValue)
        }
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title.uppercased())
            .font(.system(size: 10, weight: .semibold))
            .tracking(0.6)
            .foregroundStyle(.tertiary)
            .padding(.horizontal, 8)
            .padding(.top, 6)
            .padding(.bottom, 2)
    }

    private var coordinatorRow: some View {
        let status = store.coordinatorSession.map { store.effectiveStatus(for: $0) } ?? .idle
        let ctx = store.coordinatorContextSummary

        return Button {
            store.selectCoordinator()
            dismiss()
        } label: {
            HStack(spacing: 10) {
                ZStack {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [VibemuxTheme.cyan.opacity(0.30), VibemuxTheme.violet.opacity(0.24)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                        .frame(width: 24, height: 24)
                    Image(systemName: "sparkles")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.cyan)
                }

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 6) {
                        Text("Vibe Coordinator")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.primary)
                        StatusDotView(status: status, size: 5)
                    }
                    Text("\(ctx.projects) repos · \(ctx.onlineNodes) online · \(ctx.discoveredChats) chats · \(ctx.posture.displayName)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                Text(store.coordinatorBrainBadge)
                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.cyan)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2.5)
                    .background(VibemuxTheme.cyan.opacity(0.15), in: Capsule())

                Text("⌘0")
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4))
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(
                VibemuxTheme.cyan.opacity(colorScheme == .dark ? 0.12 : 0.08),
                in: RoundedRectangle(cornerRadius: 9, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .strokeBorder(VibemuxTheme.cyan.opacity(0.28), lineWidth: 0.75)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func discoveredChatRow(_ chat: DiscoveredChatSummary) -> some View {
        let tint = VibemuxTheme.chatSourceColor(for: chat.source)
        let isLive = ChatMarkdownParser.isRecentlyActive(updatedAtMs: chat.updatedAt, runState: chat.runState)

        return Button {
            store.selectDiscoveredChat(chat)
            dismiss()
        } label: {
            HStack(spacing: 9) {
                Image(systemName: chat.source.sfSymbol)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(tint)
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 6) {
                        Text(chat.cleanTitle)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                        if isLive {
                            Text("Live")
                                .font(.system(size: 9.5, weight: .bold))
                                .foregroundStyle(VibemuxTheme.emerald)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 1)
                                .background(VibemuxTheme.emerald.opacity(0.15), in: Capsule())
                        }
                    }

                    HStack(spacing: 5) {
                        Text(chat.source.displayName)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(tint)
                        if let proj = chat.subtitleLabel {
                            Text("·")
                                .foregroundStyle(.tertiary)
                            Text(proj)
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }

                Spacer(minLength: 6)

                Text(VibemuxFormat.relativeTime(fromEpochMs: chat.updatedAt))
                    .font(.system(size: 10.5))
                    .foregroundStyle(.tertiary)
                    .fixedSize()
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func sshHostRow(_ host: SshHostRecord) -> some View {
        Button {
            dismiss()
            Task { _ = await store.openSshSession(host: host.alias) }
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "apple.terminal")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.cyan)
                    .frame(width: 20)
                Text(host.alias)
                    .font(.system(size: 13, weight: .medium))
                Spacer()
                Text(host.connectionSummary)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text("SSH")
                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.cyan)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.cyan.opacity(0.14), in: Capsule())
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func sessionRow(_ session: SessionRecord) -> some View {
        let projectName = store.displayTitle(for: session)
        let status = store.effectiveStatus(for: session)

        return Button {
            store.selectSession(session.id)
            dismiss()
        } label: {
            HStack(spacing: 9) {
                StatusDotView(status: status, size: 6)
                Text(projectName)
                    .font(.system(size: 13, weight: .medium))
                Text("/")
                    .foregroundStyle(.tertiary)
                Text(session.isRoot ? "root" : session.id)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(.secondary)
                Spacer()
                Text("\(session.harness.rawValue) · \(session.branch)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func commandRow(_ cmd: QuickCommand) -> some View {
        Button {
            dismiss()
            cmd.action()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: cmd.symbol)
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
                    .frame(width: 18)

                VStack(alignment: .leading, spacing: 1) {
                    Text(cmd.title)
                        .font(.system(size: 13, weight: .medium))
                    Text(cmd.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                }

                Spacer()

                if let shortcut = cmd.shortcut {
                    Text(shortcut)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4))
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func transcriptHitRow(_ hit: SearchHit) -> some View {
        let projectName = store.projects.first(where: { $0.id == hit.projectId })?.name ?? hit.projectId
        let cleanSnippet = AnsiParser.stripANSI(hit.snippet)

        return Button {
            store.selectSession(hit.sessionId)
            dismiss()
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Image(systemName: "text.magnifyingglass")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.workingBlue)
                    Text("\(projectName) · \(hit.sessionId)")
                        .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                    Spacer()
                    Text(VibemuxFormat.relativeTime(fromEpochMs: hit.updatedAt))
                        .font(.system(size: 10))
                        .foregroundStyle(.tertiary)
                }
                Text(cleanSnippet)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45), in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: - Filtering & Live FTS5 Search

    private var allCommands: [QuickCommand] {
        [
            QuickCommand(
                id: "open-coordinator",
                title: "Open Vibe Coordinator",
                subtitle: "Jump to the pinned master chat across all repos & devices",
                symbol: "sparkles",
                shortcut: "⌘0",
                action: { store.selectCoordinator() }
            ),
            QuickCommand(
                id: "coordinator-brain-auto",
                title: "Coordinator Brain: Auto",
                subtitle: "Automatically pick Claude or Codex based on availability & quota",
                symbol: "cpu",
                shortcut: nil,
                action: { Task { _ = await store.setCoordinatorBrain(.auto) } }
            ),
            QuickCommand(
                id: "coordinator-brain-claude",
                title: "Coordinator Brain: Claude",
                subtitle: "Pin Vibe Coordinator to Claude Code",
                symbol: "bubble.left.and.text.bubble.right",
                shortcut: nil,
                action: { Task { _ = await store.setCoordinatorBrain(.claude) } }
            ),
            QuickCommand(
                id: "coordinator-brain-codex",
                title: "Coordinator Brain: Codex",
                subtitle: "Pin Vibe Coordinator to OpenAI Codex CLI",
                symbol: "chevron.left.forwardslash.chevron.right",
                shortcut: nil,
                action: { Task { _ = await store.setCoordinatorBrain(.codex) } }
            ),
            QuickCommand(
                id: "quotas",
                title: "Open Quotas & Failover",
                subtitle: "Inspect 5h/weekly limits, cooldowns, and cross-provider policy",
                symbol: "gauge.with.dots.needle.67percent",
                shortcut: nil,
                action: { store.activeSheet = .quotas }
            ),
            QuickCommand(
                id: "scan-worktrees",
                title: "Scan Worktrees",
                subtitle: "Refresh git worktrees, dirty status, and free disk budget",
                symbol: "arrow.triangle.branch",
                shortcut: nil,
                action: {
                    store.activeSheet = .worktrees
                    Task { await store.scanWorktrees() }
                }
            ),
            QuickCommand(
                id: "mesh",
                title: "Open Mesh & Approvals",
                subtitle: "Approve cross-machine prompts and manage mesh nodes",
                symbol: "network",
                shortcut: nil,
                action: { store.activeSheet = .mesh }
            ),
            QuickCommand(
                id: "pair",
                title: "Pair Mobile QR",
                subtitle: "Generate QR code or redeem a #pair= link",
                symbol: "qrcode",
                shortcut: "⌘P",
                action: { store.activeSheet = .pair }
            ),
            QuickCommand(
                id: "new-project",
                title: "New Project",
                subtitle: "Register a repository and start its root session",
                symbol: "folder.badge.plus",
                shortcut: "⌘N",
                action: { store.activeSheet = .newProject }
            ),
            QuickCommand(
                id: "spawn-subagent",
                title: "Spawn Sub-Agent",
                subtitle: "Launch a child agent in an isolated branch/worktree",
                symbol: "plus.rectangle.on.rectangle",
                shortcut: "⌘T",
                action: { store.activeSheet = .spawnSubAgent(projectId: store.selectedProject?.id) }
            ),
            QuickCommand(
                id: "toggle-voice",
                title: "Toggle Bluebox Voice Mode",
                subtitle: "Hands-free speech transcription and neural voice replies",
                symbol: "waveform",
                shortcut: "⇧⌘V",
                action: { store.toggleVoiceMode() }
            ),
            QuickCommand(
                id: "toggle-preview",
                title: "Toggle Live Web Preview",
                subtitle: "Open embedded WKWebView dev-server preview & 1-click Screenshot → Agent",
                symbol: "globe",
                shortcut: "⌘B",
                action: { store.toggleWebPreview() }
            ),
            QuickCommand(
                id: "new-antigravity",
                title: "New Antigravity Chat",
                subtitle: "Start a local Antigravity conversation with Flash, Pro, or Flash Lite",
                symbol: "sparkles",
                shortcut: nil,
                action: { store.activeSheet = .newAntigravityChat }
            ),
            QuickCommand(
                id: "toggle-diff",
                title: "Toggle Diff Inspector",
                subtitle: "Show or hide git changes, inline comments, and turn checkpoints",
                symbol: "doc.text.magnifyingglass",
                shortcut: "⌘D",
                action: { store.toggleDiffInspector() }
            ),
            QuickCommand(
                id: "split-right",
                title: "Split Pane Right",
                subtitle: "Open a second live session pane side-by-side",
                symbol: "rectangle.split.2x1",
                shortcut: "⌘\\",
                action: { _ = store.splitActivePane(axis: .horizontal) }
            ),
            QuickCommand(
                id: "split-down",
                title: "Split Pane Down",
                subtitle: "Stack another live session pane vertically",
                symbol: "rectangle.split.1x2",
                shortcut: "⇧⌘\\",
                action: { _ = store.splitActivePane(axis: .vertical) }
            ),
            QuickCommand(
                id: "cycle-terminal",
                title: "Cycle Clean / Raw / Terminal Mode",
                subtitle: "Switch between collapsible cards, raw ANSI, and interactive VT100",
                symbol: "apple.terminal",
                shortcut: "⌥⌘R",
                action: { store.cycleTerminalMode() }
            ),
            QuickCommand(
                id: "refresh",
                title: "Refresh Snapshot & Chats",
                subtitle: "Sync state and local chats from vibemux daemon",
                symbol: "arrow.clockwise",
                shortcut: "⌘R",
                action: {
                    Task {
                        await store.refreshSnapshot()
                        await store.refreshDiscoveredChats()
                    }
                }
            ),
            QuickCommand(
                id: "settings",
                title: "Connection Settings",
                subtitle: "Configure daemon URL and Bearer token",
                symbol: "gearshape",
                shortcut: "⌘,",
                action: { store.activeSheet = .settings }
            ),
        ]
    }

    private var showCoordinatorMatch: Bool {
        CommandPaletteMatcher.matchesCoordinator(query: query, brainBadge: store.coordinatorBrainBadge)
    }

    private var filteredDiscoveredChats: [DiscoveredChatSummary] {
        CommandPaletteMatcher.filterDiscoveredChats(store.discoveredChats, query: query, emptyLimit: 5)
    }

    private var filteredSessions: [SessionRecord] {
        CommandPaletteMatcher.filterSessions(store.sessions, projects: store.projects, query: query, emptyLimit: 6)
    }

    private var filteredSshHosts: [SshHostRecord] {
        CommandPaletteMatcher.filterSshHosts(store.sshHosts, query: query, emptyLimit: 4)
    }

    private var filteredCommands: [QuickCommand] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return allCommands }
        return allCommands.filter {
            $0.title.lowercased().contains(q) || $0.subtitle.lowercased().contains(q)
        }
    }

    private func triggerLiveSearch(_ raw: String) {
        searchTask?.cancel()
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else {
            searchHits = []
            isSearching = false
            return
        }
        isSearching = true
        searchTask = Task {
            try? await Task.sleep(nanoseconds: 180_000_000)
            guard !Task.isCancelled else { return }
            let hits = await store.searchTranscripts(trimmed)
            guard !Task.isCancelled else { return }
            searchHits = hits
            isSearching = false
        }
    }

    private func runTopMatch() {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if showCoordinatorMatch && (q.isEmpty || "vibe coordinator".contains(q) || filteredDiscoveredChats.isEmpty) {
            store.selectCoordinator()
            dismiss()
        } else if let firstChat = filteredDiscoveredChats.first {
            store.selectDiscoveredChat(firstChat)
            dismiss()
        } else if let firstSession = filteredSessions.first {
            store.selectSession(firstSession.id)
            dismiss()
        } else if let firstHost = filteredSshHosts.first {
            dismiss()
            Task { _ = await store.openSshSession(host: firstHost.alias) }
        } else if showCoordinatorMatch {
            store.selectCoordinator()
            dismiss()
        } else if let firstCmd = filteredCommands.first {
            dismiss()
            firstCmd.action()
        } else if let firstHit = searchHits.first {
            store.selectSession(firstHit.sessionId)
            dismiss()
        }
    }

    private func dismiss() {
        searchTask?.cancel()
        store.showCommandPalette = false
    }
}
