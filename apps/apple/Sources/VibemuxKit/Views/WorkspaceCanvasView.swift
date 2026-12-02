import SwiftUI
#if os(macOS)
import AppKit
#endif

public struct WorkspaceCanvasView: View {
    private enum ComposerRoute: Hashable {
        case direct
        case harness(HarnessId)
        case node(String)

        func label(defaultHarness: HarnessId) -> String {
            switch self {
            case .direct:
                defaultHarness.displayName
            case .harness(let h):
                h.displayName
            case .node(let id):
                "@\(id)"
            }
        }

        var mentionPrefix: String? {
            switch self {
            case .direct: nil
            case .harness(let h): h.mentionTag
            case .node(let id): "@\(id)"
            }
        }
    }

    @Bindable var store: VibemuxStore
    public let showInlineHeader: Bool
    @Environment(\.colorScheme) private var colorScheme

    @State private var draft = ""
    @State private var selectedRoute: ComposerRoute = .direct
    @State private var autoFollow = true
    @FocusState private var composerFocused: Bool

    public init(store: VibemuxStore, showInlineHeader: Bool = false) {
        self.store = store
        self.showInlineHeader = showInlineHeader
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
        .onChange(of: store.selectedSessionId) { _, _ in
            selectedRoute = .direct
            #if os(macOS)
            composerFocused = true
            #endif
        }
    }

    // MARK: - Active Session Canvas

    private func sessionWorkspace(_ session: SessionRecord) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })
        let status = store.effectiveStatus(for: session)
        let oscState = store.effectiveOscState(for: session)
        let oscMessage = store.effectiveOscMessage(for: session)
        let rawText = store.effectiveText(for: session)
        let composerClearance: CGFloat = session.queuedPrompts.isEmpty ? 96 : 144

        return ZStack {
            outputStreamView(
                session: session,
                rawText: rawText,
                composerClearance: composerClearance
            )
            .overlay(alignment: .top) {
                if status == .blocked || oscState == .blocked || status == .working || oscState == .working {
                    floatingOscStatusCapsule(
                        status: status,
                        oscState: oscState,
                        message: oscMessage
                    )
                    .padding(.top, 12)
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
            }
            .overlay(alignment: .bottom) {
                floatingLiquidGlassComposer(
                    session: session,
                    projectName: project?.name ?? session.projectId,
                    status: status
                )
                .padding(.horizontal, 16)
                .padding(.bottom, 14)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: status)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: oscState)
    }

    // MARK: - Floating Translucent OSC 7501 Status Capsule (Blocked / Working ONLY)

    private func floatingOscStatusCapsule(
        status: SessionDisplayStatus,
        oscState: Osc7501State,
        message: String
    ) -> some View {
        let isBlocked = (status == .blocked || oscState == .blocked)
        let displayMessage = message.isEmpty
            ? (isBlocked ? "Awaiting confirmation" : "Working…")
            : message

        return LiquidGlassGroup(spacing: 8) {
            HStack(spacing: 8) {
                StatusDotView(status: isBlocked ? .blocked : .working, size: 5.5)

                Text(displayMessage)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.92) : Color.primary)
                    .lineLimit(1)
                    .truncationMode(.tail)

                if isBlocked {
                    Divider()
                        .frame(height: 12)
                        .opacity(0.35)

                    Button("Enter") {
                        PlatformHaptics.lightImpact()
                        Task { await store.sendKey(.enter) }
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
                    .buttonStyle(.plain)

                    Button("C-c") {
                        PlatformHaptics.lightImpact()
                        Task { await store.sendKey(.ctrlC) }
                    }
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.rose)
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .background(
                Capsule()
                    .fill(
                        colorScheme == .dark
                            ? Color(red: 0.09, green: 0.105, blue: 0.145).opacity(0.84)
                            : Color.white.opacity(0.84)
                    )
            )
            .overlay(
                Capsule()
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.75)
            )
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.30 : 0.10), radius: 14, y: 5)
        }
        .frame(maxWidth: 560)
    }

    // MARK: - Clean vs Raw Stream View

    private func outputStreamView(
        session: SessionRecord,
        rawText: String,
        composerClearance: CGFloat
    ) -> some View {
        let palette = AnsiTerminalPalette.palette(for: colorScheme)
        let isFloatingBadgeVisible = {
            let st = store.effectiveStatus(for: session)
            let osc = store.effectiveOscState(for: session)
            return st == .blocked || osc == .blocked || st == .working || osc == .working
        }()
        let topClearance: CGFloat = isFloatingBadgeVisible ? 54 : 18

        return ScrollViewReader { proxy in
            ZStack(alignment: .bottomTrailing) {
                ScrollView {
                    Group {
                        switch store.terminalMode {
                        case .clean:
                            cleanBlocksCanvas(
                                session: session,
                                rawText: rawText,
                                palette: palette,
                                topClearance: topClearance,
                                composerClearance: composerClearance
                            )
                        case .raw:
                            rawLinesCanvas(
                                rawText: rawText,
                                palette: palette,
                                topClearance: topClearance,
                                composerClearance: composerClearance
                            )
                        }
                    }
                }
                .background(VibemuxTheme.terminalSurface(for: colorScheme))
                .onChange(of: rawText.count) { _, _ in
                    if autoFollow {
                        withAnimation(.easeOut(duration: 0.14)) {
                            proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                        }
                    }
                }
                .onChange(of: session.id) { _, _ in
                    autoFollow = true
                    proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                }
                .onChange(of: store.terminalMode) { _, _ in
                    proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                }
                .onAppear {
                    proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                }

                if !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button {
                        PlatformHaptics.lightImpact()
                        autoFollow = true
                        withAnimation(.easeOut(duration: 0.18)) {
                            proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                        }
                    } label: {
                        Image(systemName: "arrow.down")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.secondary)
                            .frame(width: 30, height: 30)
                    }
                    .buttonStyle(.plain)
                    .vibemuxGlassCircle(interactive: true)
                    .shadow(color: .black.opacity(0.14), radius: 8, y: 3)
                    .padding(.trailing, 20)
                    .padding(.bottom, composerClearance + 2)
                    .help("Scroll to latest output")
                }
            }
        }
    }

    // MARK: - Clean Mode (T3 Code / Conductor Scannable Blocks)

    private func cleanBlocksCanvas(
        session: SessionRecord,
        rawText: String,
        palette: AnsiTerminalPalette,
        topClearance: CGFloat,
        composerClearance: CGFloat
    ) -> some View {
        let blocks = AnsiParser.parseCleanBlocks(rawText, palette: palette, fontSize: 13)

        return LazyVStack(alignment: .leading, spacing: 14) {
            if blocks.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(session.harness.displayName) session ready")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(.secondary)
                    Text("Send a prompt below or @mention a harness or remote node.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(.tertiary)
                    if !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button("Inspect raw shell output") {
                            store.terminalMode = .raw
                        }
                        .font(.system(size: 12, weight: .medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(Color.accentColor)
                        .padding(.top, 2)
                    }
                }
                .padding(.top, 28)
            } else {
                ForEach(blocks) { block in
                    cleanBlockRow(block)
                        .id("clean-\(block.id)")
                }
            }

            Color.clear
                .frame(height: composerClearance)
                .id("__terminal_bottom__")
        }
        .padding(.horizontal, 24)
        .padding(.top, topClearance)
        .frame(maxWidth: 920, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .center)
    }

    @ViewBuilder
    private func cleanBlockRow(_ block: AnsiCleanBlock) -> some View {
        switch block.kind {
        case .command:
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Color.accentColor.opacity(0.85))
                if let line = block.lines.first {
                    Text(line.attributed)
                        .font(.system(size: 13, weight: .medium, design: .monospaced))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(
                VibemuxTheme.subtleFill(for: colorScheme),
                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
            )

        case .statusSuccess, .statusWarning, .statusError:
            let accent: Color = switch block.kind {
            case .statusSuccess: VibemuxTheme.emerald
            case .statusWarning: VibemuxTheme.amber
            case .statusError: VibemuxTheme.rose
            default: .secondary
            }
            HStack(alignment: .top, spacing: 10) {
                Capsule()
                    .fill(accent)
                    .frame(width: 2.5)
                    .padding(.vertical, 2)

                VStack(alignment: .leading, spacing: 4) {
                    ForEach(block.lines) { line in
                        Text(line.attributed)
                            .lineSpacing(4.5)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                }
            }
            .padding(.vertical, 2)

        case .output:
            VStack(alignment: .leading, spacing: 3.5) {
                ForEach(block.lines) { line in
                    Text(line.attributed)
                        .lineSpacing(4.5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            }
        }
    }

    // MARK: - Raw Mode (Full Faithful Line-Numbered ANSI Stream)

    private func rawLinesCanvas(
        rawText: String,
        palette: AnsiTerminalPalette,
        topClearance: CGFloat,
        composerClearance: CGFloat
    ) -> some View {
        let lines = AnsiParser.parseLines(rawText, palette: palette, fontSize: 12)

        return LazyVStack(alignment: .leading, spacing: 3) {
            if lines.isEmpty {
                Text("Waiting for raw PTY stream…")
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .padding(.top, 24)
                    .padding(.horizontal, 20)
            } else {
                ForEach(lines) { line in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(line.lineNumber)")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(.secondary.opacity(0.35))
                            .frame(width: 36, alignment: .trailing)
                            .accessibilityHidden(true)

                        Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                            .lineSpacing(4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    .padding(.horizontal, 16)
                    .id("raw-\(line.id)")
                }
            }

            Color.clear
                .frame(height: composerClearance)
                .id("__terminal_bottom__")
        }
        .padding(.top, topClearance)
    }

    // MARK: - Floating Liquid Glass Composer Capsule

    private func floatingLiquidGlassComposer(
        session: SessionRecord,
        projectName: String,
        status: SessionDisplayStatus
    ) -> some View {
        let trimmedDraft = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let canSend = !trimmedDraft.isEmpty && !session.archived

        return LiquidGlassGroup(spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                // Stacked whisper-thin translucent queued prompt pill(s) ONLY when queue is non-empty
                if !session.queuedPrompts.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(session.queuedPrompts.prefix(3)) { queued in
                            HStack(spacing: 8) {
                                Text("Queued")
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.workingBlue)

                                Text("·")
                                    .foregroundStyle(.tertiary)

                                Text(queued.text)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(.primary.opacity(0.86))
                                    .lineLimit(1)
                                    .truncationMode(.tail)

                                Spacer(minLength: 6)

                                Button("Steer") {
                                    PlatformHaptics.lightImpact()
                                    Task { await store.steerQueuedPrompt(queued.id) }
                                }
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.workingBlue)
                                .buttonStyle(.plain)

                                Button {
                                    PlatformHaptics.lightImpact()
                                    Task { await store.cancelQueuedPrompt(queued.id) }
                                } label: {
                                    Image(systemName: "xmark")
                                        .font(.system(size: 9.5, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                        .frame(width: 18, height: 18)
                                }
                                .buttonStyle(.plain)
                                .help("Cancel queued prompt")
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 6.5)
                            .vibemuxGlassCapsule(interactive: false)
                        }
                    }
                }

                // Main floating Liquid Glass capsule (ZERO 4-chip soup!)
                HStack(alignment: .bottom, spacing: 8) {
                    routeMenuPill(defaultHarness: session.harness)
                        .padding(.bottom, 2)

                    TextField(
                        session.archived ? "Session archived" : "Message \(projectName)…",
                        text: $draft,
                        axis: .vertical
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .lineLimit(1 ... 5)
                    .focused($composerFocused)
                    .disabled(session.archived)
                    .padding(.vertical, 5)
                    .onSubmit {
                        submitDraft(mode: .auto)
                    }

                    if canSend && status == .working {
                        Button("Steer") {
                            PlatformHaptics.lightImpact()
                            submitDraft(mode: .immediate)
                        }
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.amber)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(VibemuxTheme.amber.opacity(0.15), in: Capsule())
                        .buttonStyle(.plain)
                        .padding(.bottom, 2)
                        .help("Send immediately without queuing")
                    }

                    Button {
                        triggerVoiceDictation()
                    } label: {
                        Image(systemName: hasBlueboxAttached ? "waveform" : "mic")
                            .font(.system(size: 13.5, weight: .medium))
                            .foregroundStyle(hasBlueboxAttached ? VibemuxTheme.cyan : .secondary)
                            .frame(width: 28, height: 28)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .disabled(session.archived)
                    .padding(.bottom, 1)
                    .help(hasBlueboxAttached ? "Bluebox Voice / Dictation" : "Dictate Prompt")

                    Button {
                        PlatformHaptics.lightImpact()
                        submitDraft(mode: .auto)
                    } label: {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(canSend ? Color.white : Color.secondary.opacity(0.55))
                            .frame(width: 28, height: 28)
                            .background(
                                canSend ? Color.accentColor : Color.primary.opacity(0.08),
                                in: Circle()
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(!canSend)
                    .padding(.bottom, 1)
                    .help("Send Prompt (Return)")
                }
                .padding(.leading, 10)
                .padding(.trailing, 8)
                .padding(.vertical, 7)
                .vibemuxGlassSurface(cornerRadius: 22, interactive: false)
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.09), radius: 18, y: 6)
            }
        }
        .frame(maxWidth: 780)
    }

    private func routeMenuPill(defaultHarness: HarnessId) -> some View {
        Menu {
            Button {
                selectedRoute = .direct
            } label: {
                Label("\(defaultHarness.displayName) (Session)", systemImage: selectedRoute == .direct ? "checkmark" : "terminal")
            }

            Divider()

            ForEach([HarnessId.claude, .codex, .agy, .shell], id: \.self) { h in
                Button {
                    selectedRoute = .harness(h)
                } label: {
                    Label("\(h.displayName) (\(h.mentionTag))", systemImage: selectedRoute == .harness(h) ? "checkmark" : "sparkles")
                }
            }

            if !store.nodes.isEmpty {
                Divider()
                ForEach(store.nodes) { node in
                    Button {
                        selectedRoute = .node(node.id)
                    } label: {
                        Label("@\(node.id) · \(node.name)", systemImage: node.kind.sfSymbol)
                    }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(selectedRoute.label(defaultHarness: defaultHarness))
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(selectedRoute == .direct ? .secondary : Color.accentColor)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8.5, weight: .semibold))
                    .foregroundStyle(.tertiary)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .background(
                selectedRoute == .direct
                    ? Color.primary.opacity(0.065)
                    : Color.accentColor.opacity(0.14),
                in: Capsule()
            )
        }
        #if os(macOS)
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        #endif
        .fixedSize()
        .help("Select target harness or mesh node")
    }

    private var hasBlueboxAttached: Bool {
        store.mcpAttachments.contains(where: { $0.kind == .bluebox })
    }

    private func triggerVoiceDictation() {
        composerFocused = true
        #if os(macOS)
        let started = NSApp.sendAction(Selector(("startDictation:")), to: nil, from: nil)
        if !started {
            store.showBanner(.info, "Press Fn twice for macOS Dictation or attach Bluebox Voice MCP")
        }
        #else
        PlatformHaptics.lightImpact()
        store.showBanner(.info, "Tap the keyboard microphone to dictate")
        #endif
    }

    private func submitDraft(mode: SendMode) {
        let raw = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return }

        let finalText: String
        if let prefix = selectedRoute.mentionPrefix, !raw.hasPrefix("@") {
            finalText = "\(prefix) \(raw)"
        } else {
            finalText = raw
        }

        draft = ""
        Task {
            await store.sendPrompt(text: finalText, mode: mode)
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
                .vibemuxGlassButtonStyle(prominent: true)

                Button {
                    store.showCommandPalette = true
                } label: {
                    Text("⌘K Palette")
                }
                .vibemuxGlassButtonStyle(prominent: false)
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
    @State private var copiedCommand = false

    private let launchCommand = "pnpm cli daemon start"

    public init(store: VibemuxStore, reason: String) {
        self.store = store
        self.reason = reason
    }

    public var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "bolt.horizontal.circle")
                .font(.system(size: 32, weight: .light))
                .foregroundStyle(.secondary)
                .frame(width: 60, height: 60)
                .vibemuxGlassCircle(interactive: false)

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

            HStack(spacing: 10) {
                Text(launchCommand)
                    .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                    .textSelection(.enabled)

                Button {
                    PlatformClipboard.copy(launchCommand)
                    PlatformHaptics.lightImpact()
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
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .vibemuxGlassCapsule(interactive: false)

            LiquidGlassGroup(spacing: 10) {
                HStack(spacing: 10) {
                    Button {
                        store.retryConnection()
                    } label: {
                        Label("Retry", systemImage: "arrow.clockwise")
                    }
                    .vibemuxGlassButtonStyle(prominent: true)

                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Label("Pair", systemImage: "qrcode")
                            .lineLimit(1)
                    }
                    .vibemuxGlassButtonStyle(prominent: false)

                    Button {
                        store.activeSheet = .settings
                    } label: {
                        Text("Settings")
                    }
                    .vibemuxGlassButtonStyle(prominent: false)
                }
            }
        }
        .padding(32)
    }
}
