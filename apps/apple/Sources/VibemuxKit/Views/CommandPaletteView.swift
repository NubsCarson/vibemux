import SwiftUI

public struct CommandPaletteView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    @State private var query = ""
    @State private var searchHits: [SearchHit] = []
    @State private var isSearching = false
    @State private var searchTask: Task<Void, Never>?
    @FocusState private var fieldFocused: Bool

    public init(store: VibemuxStore) {
        self.store = store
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

                    TextField("Jump to session, run command, or search transcripts…", text: $query)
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
                        if !filteredSessions.isEmpty {
                            sectionHeader("Sessions")
                            ForEach(filteredSessions) { session in
                                sessionRow(session)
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

                        if filteredSessions.isEmpty && filteredCommands.isEmpty && searchHits.isEmpty && !isSearching {
                            Text("No matches for “\(query)”")
                                .font(.system(size: 12.5))
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity, alignment: .center)
                                .padding(.vertical, 28)
                        }
                    }
                    .padding(10)
                }
                .frame(maxHeight: 380)
            }
            .frame(maxWidth: 560)
            .background(
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(
                        colorScheme == .dark
                            ? Color(red: 0.09, green: 0.10, blue: 0.135).opacity(0.92)
                            : Color.white.opacity(0.92)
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

    private func sessionRow(_ session: SessionRecord) -> some View {
        let projectName = store.projects.first(where: { $0.id == session.projectId })?.name ?? session.projectId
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
                title: "Refresh Snapshot",
                subtitle: "Sync state from vibemux daemon",
                symbol: "arrow.clockwise",
                shortcut: "⌘R",
                action: { Task { await store.refreshSnapshot() } }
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

    private var filteredSessions: [SessionRecord] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let base = store.sessions.filter { !$0.archived }
        guard !q.isEmpty else { return Array(base.prefix(6)) }
        return base.filter { session in
            let projName = store.projects.first(where: { $0.id == session.projectId })?.name.lowercased() ?? ""
            return session.id.lowercased().contains(q)
                || projName.contains(q)
                || session.branch.lowercased().contains(q)
                || session.harness.rawValue.contains(q)
        }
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
        if let firstSession = filteredSessions.first {
            store.selectSession(firstSession.id)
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
