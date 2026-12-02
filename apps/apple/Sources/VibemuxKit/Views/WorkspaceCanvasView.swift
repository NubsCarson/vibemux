import SwiftUI

public struct WorkspaceCanvasView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    @State private var draft = ""
    @State private var autoFollow = true
    @FocusState private var composerFocused: Bool

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        ZStack {
            VibemuxTheme.canvasBackground(for: colorScheme)
                .ignoresSafeArea()

            if case .offline(let reason) = store.connectionState, store.snapshot == nil {
                OfflineEmptyStateView(store: store, reason: reason)
            } else if let session = store.selectedSession {
                sessionWorkspace(session)
            } else if case .connecting = store.connectionState {
                VStack(spacing: 12) {
                    ProgressView()
                        .controlSize(.small)
                    Text("Connecting to \(store.config.baseURL)…")
                        .font(.system(size: 12.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                }
            } else {
                emptyWorkspace
            }
        }
    }

    // MARK: - Active Session Canvas

    private func sessionWorkspace(_ session: SessionRecord) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })
        let status = store.effectiveStatus(for: session)
        let oscState = store.effectiveOscState(for: session)
        let oscMessage = store.effectiveOscMessage(for: session)
        let rawText = store.effectiveText(for: session)

        return VStack(spacing: 0) {
            topHeader(session: session, project: project, status: status)
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            if status == .blocked || oscState == .blocked {
                blockedBanner(message: oscMessage)
            }

            terminalCanvas(session: session, rawText: rawText)
                .overlay(alignment: .bottom) {
                    composerBar(session: session, status: status)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 14)
                }
        }
    }

    // MARK: - Minimal 42pt Header

    private func topHeader(
        session: SessionRecord,
        project: ProjectRecord?,
        status: SessionDisplayStatus
    ) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Text(project?.name ?? session.projectId)
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                Text("/")
                    .font(.system(size: 12))
                    .foregroundStyle(.tertiary)

                Text(session.isRoot ? "root" : session.id)
                    .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)

                Text("·")
                    .foregroundStyle(.tertiary)

                Text(session.harness.rawValue)
                    .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(.secondary)

                if !session.branch.isEmpty {
                    Text("·")
                        .foregroundStyle(.tertiary)
                    Text(session.branch)
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                // Subtle inline OSC 7501 status pill
                HStack(spacing: 5) {
                    StatusDotView(status: status, size: 5.5)
                    Text(status.label.lowercased())
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.statusColor(for: status))
                }
                .padding(.horizontal, 7)
                .padding(.vertical, 2.5)
                .background(
                    VibemuxTheme.statusColor(for: status).opacity(0.12),
                    in: Capsule()
                )
            }

            Spacer(minLength: 8)

            // Right side: ONLY 3 quiet buttons (Diff, + Sub-Agent, ••• menu)
            HStack(spacing: 6) {
                Button {
                    store.toggleDiffInspector()
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "doc.text.magnifyingglass")
                            .font(.system(size: 11))
                        Text("Diff")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .foregroundStyle(store.showDiffInspector ? Color.accentColor : .secondary)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4.5)
                    .background(
                        store.showDiffInspector
                            ? Color.accentColor.opacity(0.14)
                            : VibemuxTheme.subtleFill(for: colorScheme),
                        in: RoundedRectangle(cornerRadius: 6, style: .continuous)
                    )
                }
                .buttonStyle(.plain)
                .help("Toggle Diff Inspector (⌘D)")

                Button {
                    store.activeSheet = .spawnSubAgent(projectId: project?.id)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus")
                            .font(.system(size: 10.5, weight: .semibold))
                        Text("Sub-Agent")
                            .font(.system(size: 11.5, weight: .medium))
                    }
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4.5)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("Spawn Sub-Agent (⌘T)")

                Menu {
                    Button {
                        Task { await store.sendKey(.ctrlC) }
                    } label: {
                        Label("Send C-c", systemImage: "stop.circle")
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

                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Label("Pair Mobile", systemImage: "qrcode")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 26, height: 24)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .help("Session Actions")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 42)
    }

    // MARK: - OSC 7501 Blocked Notice

    private func blockedBanner(message: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.amber)

            Text(message.isEmpty ? "Agent paused and awaiting input" : message)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.primary.opacity(0.92))
                .lineLimit(1)
                .truncationMode(.tail)

            Spacer(minLength: 8)

            Button("Enter") {
                Task { await store.sendKey(.enter) }
            }
            .buttonStyle(.bordered)
            .controlSize(.mini)

            Button("C-c") {
                Task { await store.sendKey(.ctrlC) }
            }
            .buttonStyle(.bordered)
            .controlSize(.mini)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.14 : 0.18))
        .overlay(alignment: .bottom) {
            Rectangle().fill(VibemuxTheme.amber.opacity(0.32)).frame(height: 0.5)
        }
    }

    // MARK: - Deep Calm Obsidian Monospace Terminal

    private func terminalCanvas(session: SessionRecord, rawText: String) -> some View {
        let palette = AnsiTerminalPalette.palette(for: colorScheme)
        let lines = AnsiParser.parseLines(rawText, palette: palette, fontSize: 12.5)
        let composerClearance: CGFloat = session.queuedPrompts.isEmpty ? 120 : 168

        return ScrollViewReader { proxy in
            ZStack(alignment: .bottomTrailing) {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 4) {
                        if lines.isEmpty {
                            Text("Session ready · waiting for terminal output…")
                                .font(.system(size: 12.5, design: .monospaced))
                                .foregroundStyle(.tertiary)
                                .padding(.top, 24)
                                .padding(.horizontal, 20)
                        } else {
                            ForEach(lines) { line in
                                HStack(alignment: .firstTextBaseline, spacing: 12) {
                                    Text("\(line.lineNumber)")
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.secondary.opacity(0.35))
                                        .frame(width: 34, alignment: .trailing)
                                        .accessibilityHidden(true)

                                    Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                                        .lineSpacing(4.5)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .textSelection(.enabled)
                                }
                                .padding(.horizontal, 14)
                                .id(line.id)
                            }
                        }

                        Color.clear
                            .frame(height: composerClearance)
                            .id("__terminal_bottom__")
                    }
                    .padding(.top, 14)
                }
                .background(VibemuxTheme.terminalSurface(for: colorScheme))
                .onChange(of: rawText.count) { _, _ in
                    if autoFollow {
                        withAnimation(.easeOut(duration: 0.12)) {
                            proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                        }
                    }
                }
                .onChange(of: session.id) { _, _ in
                    autoFollow = true
                    proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                }
                .onAppear {
                    proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                }

                if !lines.isEmpty {
                    Button {
                        autoFollow = true
                        withAnimation(.easeOut(duration: 0.18)) {
                            proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                        }
                    } label: {
                        Image(systemName: autoFollow ? "arrow.down.to.line" : "arrow.down")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 28, height: 28)
                            .background(.ultraThinMaterial, in: Circle())
                            .overlay(Circle().stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, 18)
                    .padding(.bottom, composerClearance + 4)
                    .help("Scroll to latest output")
                }
            }
        }
    }

    // MARK: - Floating Conductor Composer Bar

    private func composerBar(session: SessionRecord, status: SessionDisplayStatus) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            // Stacked 1-line queued prompt pills
            if !session.queuedPrompts.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(session.queuedPrompts) { queued in
                        HStack(spacing: 8) {
                            Image(systemName: "clock")
                                .font(.system(size: 10))
                                .foregroundStyle(VibemuxTheme.workingBlue)

                            Text(queued.text)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(.primary.opacity(0.9))
                                .lineLimit(1)
                                .truncationMode(.tail)

                            Spacer(minLength: 6)

                            Button("Steer") {
                                Task { await store.steerQueuedPrompt(queued.id) }
                            }
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.workingBlue)
                            .buttonStyle(.plain)

                            Button {
                                Task { await store.cancelQueuedPrompt(queued.id) }
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 9.5, weight: .semibold))
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .help("Cancel queued prompt")
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 5.5)
                        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                        )
                    }
                }
            }

            // Floating composer card
            VStack(spacing: 6) {
                HStack(spacing: 5) {
                    ForEach(mentionTargets, id: \.self) { tag in
                        Button {
                            insertMention(tag)
                        } label: {
                            Text(tag)
                                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2.5)
                                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    Spacer()
                    if session.archived {
                        Text("Archived")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(.tertiary)
                    }
                }

                HStack(spacing: 8) {
                    TextField(
                        "Prompt \(session.harness.displayName) or @mention…",
                        text: $draft
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 13))
                    .focused($composerFocused)
                    .disabled(session.archived)
                    .onSubmit {
                        submitDraft(mode: .auto)
                    }

                    if !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && status == .working {
                        Button("Steer Now") {
                            submitDraft(mode: .immediate)
                        }
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.amber)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(VibemuxTheme.amber.opacity(0.14), in: Capsule())
                        .buttonStyle(.plain)
                        .help("Send immediately without queuing")
                    }

                    Button {
                        submitDraft(mode: .auto)
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 21))
                            .foregroundStyle(
                                draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || session.archived
                                    ? Color.secondary.opacity(0.35)
                                    : Color.accentColor
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || session.archived)
                    .help("Send Prompt (Return)")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
            )
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.34 : 0.08), radius: 14, y: 4)
        }
        .frame(maxWidth: 880)
    }

    private var mentionTargets: [String] {
        var tags = ["@claude", "@codex", "@agy"]
        if let firstNode = store.nodes.first {
            tags.append("@\(firstNode.id)")
        } else {
            tags.append("@node")
        }
        return tags
    }

    private func insertMention(_ tag: String) {
        if draft.isEmpty {
            draft = "\(tag) "
        } else if draft.hasSuffix(" ") {
            draft += "\(tag) "
        } else {
            draft += " \(tag) "
        }
        composerFocused = true
    }

    private func submitDraft(mode: SendMode) {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        Task {
            await store.sendPrompt(text: text, mode: mode)
        }
    }

    // MARK: - Empty Connected Workspace

    private var emptyWorkspace: some View {
        VStack(spacing: 14) {
            Image(systemName: "terminal")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(.secondary)

            Text("No active session")
                .font(.system(size: 16, weight: .semibold))

            Text("Add a repository to launch its root agent session, or open the Command Palette.")
                .font(.system(size: 13))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)

            HStack(spacing: 10) {
                Button {
                    store.activeSheet = .newProject
                } label: {
                    Label("New Project", systemImage: "plus")
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.regular)

                Button {
                    store.showCommandPalette = true
                } label: {
                    Text("⌘K Palette")
                }
                .buttonStyle(.bordered)
            }
            .padding(.top, 4)
        }
        .padding(32)
    }
}

// MARK: - Graceful Offline State (Zero Fake Data)

public struct OfflineEmptyStateView: View {
    @Bindable var store: VibemuxStore
    public let reason: String
    @Environment(\.colorScheme) private var colorScheme
    @State private var copiedCommand = false

    private let launchCommand = "pnpm cli daemon start"

    public init(store: VibemuxStore, reason: String) {
        self.store = store
        self.reason = reason
    }

    public var body: some View {
        VStack(spacing: 18) {
            ZStack {
                Circle()
                    .fill(VibemuxTheme.subtleFill(for: colorScheme))
                    .frame(width: 56, height: 56)
                Image(systemName: "bolt.horizontal.circle")
                    .font(.system(size: 24, weight: .regular))
                    .foregroundStyle(.secondary)
            }

            VStack(spacing: 6) {
                Text("Vibemux Daemon Offline")
                    .font(.system(size: 17, weight: .semibold))

                Text("Unable to reach \(store.config.baseURL)")
                    .font(.system(size: 12.5, design: .monospaced))
                    .foregroundStyle(.secondary)

                Text(reason)
                    .font(.system(size: 12))
                    .foregroundStyle(.tertiary)
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .frame(maxWidth: 420)
            }

            // Copyable launch command
            HStack(spacing: 10) {
                Text(launchCommand)
                    .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                    .textSelection(.enabled)

                Button {
                    PlatformClipboard.copy(launchCommand)
                    copiedCommand = true
                    Task {
                        try? await Task.sleep(nanoseconds: 1_800_000_000)
                        copiedCommand = false
                    }
                } label: {
                    Image(systemName: copiedCommand ? "checkmark" : "doc.on.doc")
                        .font(.system(size: 11.5))
                        .foregroundStyle(copiedCommand ? VibemuxTheme.emerald : .secondary)
                }
                .buttonStyle(.plain)
                .help("Copy command")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
            )

            HStack(spacing: 10) {
                Button {
                    store.retryConnection()
                } label: {
                    Label("Retry", systemImage: "arrow.clockwise")
                }
                .buttonStyle(.borderedProminent)

                Button {
                    store.activeSheet = .pair
                } label: {
                    Label("Pair / Connect", systemImage: "qrcode")
                }
                .buttonStyle(.bordered)

                Button {
                    store.activeSheet = .settings
                } label: {
                    Text("Settings")
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(32)
    }
}
