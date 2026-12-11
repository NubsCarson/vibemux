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
    @State private var hoveredRowId: String?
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
            Color.black.opacity(colorScheme == .dark ? 0.58 : 0.26)
                .ignoresSafeArea()
                .onTapGesture {
                    dismiss()
                }

            VStack(spacing: 0) {
                // Search Bar
                HStack(spacing: 10) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(
                            fieldFocused
                                ? VibemuxTheme.primaryInk(for: colorScheme)
                                : VibemuxTheme.secondaryInk(for: colorScheme)
                        )

                    TextField("Search Vibe Coordinator, local chats, workspaces, SSH hosts, or commands…", text: $query)
                        .textFieldStyle(.plain)
                        .font(.system(size: 14))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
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
                                .font(.system(size: 13))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        }
                        .buttonStyle(.plain)
                    }

                    VibemuxGlassBadge("ESC")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 13)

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

                        if !filteredProjectScripts.isEmpty {
                            sectionHeader("Project Scripts")
                            ForEach(filteredProjectScripts) { script in
                                projectScriptRow(script)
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
                            && filteredProjectScripts.isEmpty
                            && filteredCommands.isEmpty
                            && searchHits.isEmpty
                            && !isSearching
                        {
                            VStack(spacing: 6) {
                                Image(systemName: "magnifyingglass")
                                    .font(.system(size: 18, weight: .light))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                Text("No matches for “\(query)”")
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            }
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 32)
                        }
                    }
                    .padding(10)
                }
                .clipped()
                .frame(maxHeight: 430)
            }
            .frame(maxWidth: 610)
            .vibemuxSmokedGlassSurface(cornerRadius: 18, colorScheme: colorScheme)
            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.56 : 0.18), radius: 36, y: 18)
            .padding(24)
        }
        .onAppear {
            fieldFocused = true
            if let projectId = store.selectedProject?.id,
               store.projectScripts(for: projectId).isEmpty
            {
                Task { _ = await store.refreshProjectScripts(projectId: projectId, silent: true) }
            }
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
            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            .padding(.horizontal, 8)
            .padding(.top, 7)
            .padding(.bottom, 2)
    }

    private var coordinatorRow: some View {
        let rowId = "coordinator"
        let isHovered = hoveredRowId == rowId
        let status = store.coordinatorSession.map { store.effectiveStatus(for: $0) } ?? .idle
        let ctx = store.coordinatorContextSummary

        return Button {
            store.selectCoordinator()
            dismiss()
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "command")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 6) {
                        Text("Vibe Coordinator")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        StatusDotView(status: status, size: 5)
                    }
                    Text("\(ctx.projects) repos · \(ctx.onlineNodes) online · \(ctx.discoveredChats) chats · \(ctx.posture.displayName)")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                VibemuxGlassBadge(store.coordinatorBrainBadge)
                VibemuxGlassBadge("⌘0")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func discoveredChatRow(_ chat: DiscoveredChatSummary) -> some View {
        let rowId = "chat:\(chat.compositeId)"
        let isHovered = hoveredRowId == rowId
        let isLive = ChatMarkdownParser.isRecentlyActive(updatedAtMs: chat.updatedAt, runState: chat.runState)

        return Button {
            store.selectDiscoveredChat(chat)
            dismiss()
        } label: {
            HStack(spacing: 9) {
                Image(systemName: chat.source.sfSymbol)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 6) {
                        Text(chat.cleanTitle)
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)
                        if isLive {
                            Circle()
                                .fill(VibemuxTheme.emerald)
                                .frame(width: 5.5, height: 5.5)
                        }
                    }

                    HStack(spacing: 5) {
                        Text(chat.source.displayName)
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        if let proj = chat.subtitleLabel {
                            Text("·")
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            Text(proj)
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                .lineLimit(1)
                        }
                    }
                }

                Spacer(minLength: 6)

                Text(VibemuxFormat.relativeTime(fromEpochMs: chat.updatedAt))
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .fixedSize()
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func sshHostRow(_ host: SshHostRecord) -> some View {
        let rowId = "ssh:\(host.alias)"
        let isHovered = hoveredRowId == rowId

        return Button {
            dismiss()
            Task { _ = await store.openSshSession(host: host.alias) }
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "apple.terminal")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 20)
                Text(host.alias)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Spacer()
                Text(host.connectionSummary)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)
                VibemuxGlassBadge("SSH")
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func sessionRow(_ session: SessionRecord) -> some View {
        let rowId = "session:\(session.id)"
        let isHovered = hoveredRowId == rowId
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
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("/")
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                Text(session.isRoot ? "root" : session.id)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Spacer()
                Text("\(session.harness.rawValue) · \(session.branch)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func projectScriptRow(_ script: ProjectScript) -> some View {
        let rowId = "script:\(script.id)"
        let isHovered = hoveredRowId == rowId
        let projectId = store.selectedProject?.id

        return Button {
            dismiss()
            if let projectId {
                Task {
                    _ = await store.runProjectScript(
                        projectId: projectId,
                        scriptId: script.id,
                        sessionId: store.selectedSessionId
                    )
                }
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: script.icon.sfSymbol)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.emerald)
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 1) {
                    Text(script.name)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text(script.command)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }

                Spacer(minLength: 6)

                VibemuxGlassBadge("Script", monospaced: false)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func commandRow(_ cmd: QuickCommand) -> some View {
        let rowId = "cmd:\(cmd.id)"
        let isHovered = hoveredRowId == rowId

        return Button {
            dismiss()
            cmd.action()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: cmd.symbol)
                    .font(.system(size: 12.5))
                    .foregroundStyle(
                        isHovered
                            ? VibemuxTheme.primaryInk(for: colorScheme)
                            : VibemuxTheme.secondaryInk(for: colorScheme)
                    )
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 1) {
                    Text(cmd.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text(cmd.subtitle)
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }

                Spacer(minLength: 6)

                if let shortcut = cmd.shortcut {
                    VibemuxGlassBadge(shortcut)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                isHovered ? VibemuxTheme.hoverSurface(for: colorScheme) : Color.clear,
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func transcriptHitRow(_ hit: SearchHit) -> some View {
        let rowId = "hit:\(hit.id)"
        let isHovered = hoveredRowId == rowId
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
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer()
                    Text(VibemuxFormat.relativeTime(fromEpochMs: hit.updatedAt))
                        .font(.system(size: 10))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }
                Text(cleanSnippet)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(2)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7.5)
            .background(
                rowBackground(isHovered: isHovered),
                in: RoundedRectangle(cornerRadius: 8, style: .continuous)
            )
            .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredRowId = hovering ? rowId : (hoveredRowId == rowId ? nil : hoveredRowId)
        }
        #endif
    }

    private func rowBackground(isHovered: Bool) -> Color {
        isHovered
            ? VibemuxTheme.hoverSurface(for: colorScheme)
            : VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45)
    }

    // MARK: - Filtering & Live FTS5 Search

    private var allCommands: [QuickCommand] {
        var list: [QuickCommand] = []
        if let active = store.selectedSession, !active.isCoordinator, !active.archived {
            let isPlan = active.effectiveInteractionMode == .plan
            list.append(
                QuickCommand(
                    id: "toggle-plan-mode",
                    title: isPlan ? "Switch to Build Mode" : "Toggle Plan Mode",
                    subtitle: isPlan
                        ? "Exit Plan Mode and return to Build Mode for this session"
                        : "Enter Plan Mode to draft a reviewable plan before making edits",
                    symbol: "list.bullet.clipboard",
                    shortcut: nil,
                    action: {
                        Task {
                            _ = await store.setSessionInteractionMode(
                                sessionId: active.id,
                                mode: isPlan ? .build : .plan
                            )
                        }
                    }
                )
            )

            if active.harness.supportsStructuredMode {
                let nextRunner: RunnerMode = active.isStructuredMode ? .pty : .structured
                list.append(
                    QuickCommand(
                        id: "toggle-runner-mode",
                        title: active.isStructuredMode ? "Switch Session to PTY Mode" : "Switch Session to Structured Mode",
                        subtitle: active.isStructuredMode
                            ? "Use direct terminal PTY runner for this session"
                            : "Enable structured turns, plans, approvals, and provider hot-swap",
                        symbol: active.isStructuredMode ? "apple.terminal" : "rectangle.stack",
                        shortcut: nil,
                        action: {
                            Task {
                                _ = await store.setSessionRunnerMode(
                                    sessionId: active.id,
                                    mode: nextRunner
                                )
                            }
                        }
                    )
                )
            }

            let alwaysResumeOn = store.isAlwaysResumeEnabled(for: active)
            list.append(
                QuickCommand(
                    id: "toggle-always-resume",
                    title: alwaysResumeOn ? "Disable Always-Resume Watchdog" : "Enable Always-Resume Watchdog",
                    subtitle: "Auto-resume this session after transient 5xx errors or rate-limit resets",
                    symbol: alwaysResumeOn ? "arrow.clockwise.circle.fill" : "arrow.clockwise.circle",
                    shortcut: nil,
                    action: {
                        Task {
                            _ = await store.setSessionAlwaysResume(
                                sessionId: active.id,
                                enabled: !alwaysResumeOn
                            )
                        }
                    }
                )
            )

            list.append(
                QuickCommand(
                    id: "session-program-resume",
                    title: "Program Resume (OSC 7577)",
                    subtitle: "Inspect or execute verified OSC 7577 resume commands & trust policy",
                    symbol: "checkmark.shield",
                    shortcut: nil,
                    action: {
                        store.activeSheet = .sessionResume(sessionId: active.id)
                    }
                )
            )
        }

        if let ka = store.keepAwakeStatus, ka.supported {
            list.append(
                QuickCommand(
                    id: "toggle-keep-awake",
                    title: ka.enabled ? "Disable Keep-Awake Guard" : "Enable Keep-Awake Guard",
                    subtitle: ka.summaryText,
                    symbol: ka.active ? "cup.and.saucer.fill" : "cup.and.saucer",
                    shortcut: nil,
                    action: {
                        Task { _ = await store.setKeepAwakeEnabled(!ka.enabled) }
                    }
                )
            )
        }

        list.append(contentsOf: [
            QuickCommand(
                id: "rex-sessions",
                title: "Open Rex Sessions Bridge",
                subtitle: "Inspect Rex sessions, switch blocks, capture output, and send input",
                symbol: "rectangle.3.group",
                shortcut: nil,
                action: { store.activeSheet = .rexSessions }
            ),
            QuickCommand(
                id: "open-coordinator",
                title: "Open Vibe Coordinator",
                subtitle: "Jump to the pinned master chat across all repos & devices",
                symbol: "command",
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
                subtitle: "Open embedded live web preview & 1-click Screenshot → Agent",
                symbol: "globe",
                shortcut: "⌘B",
                action: { store.toggleWebPreview() }
            ),
            QuickCommand(
                id: "new-antigravity",
                title: "New Antigravity Chat",
                subtitle: "Start a local Antigravity conversation with Flash, Pro, or Flash Lite",
                symbol: "square.and.pencil",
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
        ])
        return list
    }

    private var filteredProjectScripts: [ProjectScript] {
        guard let projectId = store.selectedProject?.id,
              store.selectedSession?.isCoordinator != true
        else { return [] }
        let scripts = store.projectScripts(for: projectId)
        guard !scripts.isEmpty else { return [] }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return Array(scripts.prefix(6)) }
        if q == "script" || q == "scripts" || q == "run" {
            return scripts
        }
        return scripts.filter { script in
            script.name.lowercased().contains(q)
                || script.command.lowercased().contains(q)
                || script.id.lowercased().contains(q)
        }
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
        } else if let firstScript = filteredProjectScripts.first, let projectId = store.selectedProject?.id {
            dismiss()
            Task {
                _ = await store.runProjectScript(
                    projectId: projectId,
                    scriptId: firstScript.id,
                    sessionId: store.selectedSessionId
                )
            }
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
