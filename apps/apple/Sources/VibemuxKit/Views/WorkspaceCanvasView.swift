import SwiftUI
#if os(macOS)
import AppKit
#endif

public enum ComposerRoute: Hashable, Sendable {
    case direct
    case harness(HarnessId)
    case node(String)
    case nodeHarness(nodeId: String, harness: HarnessId)

    public func label(defaultHarness: HarnessId) -> String {
        switch self {
        case .direct:
            defaultHarness.displayName
        case .harness(let h):
            h.displayName
        case .node(let id):
            "@\(id)"
        case .nodeHarness(let nodeId, let h):
            "\(nodeId) · \(h.displayName)"
        }
    }

    public var mentionPrefix: String? {
        switch self {
        case .direct: nil
        case .harness(let h): h.mentionTag
        case .node(let id): "@\(id)"
        case .nodeHarness(let nodeId, let h): "@\(nodeId):\(h.rawValue)"
        }
    }

    /// Formats a draft message with the active route's `@mention` prefix (if not already addressed).
    public func composePrompt(_ rawDraft: String) -> String? {
        let trimmed = rawDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        if let prefix = mentionPrefix, !trimmed.hasPrefix("@") {
            return "\(prefix) \(trimmed)"
        }
        return trimmed
    }

    /// Resolves selectable harnesses for a registered mesh node (supporting multi-MacBook same-harness routing).
    public static func selectableHarnesses(for node: NodeRecord) -> [HarnessId] {
        let source = node.allowedCapabilities ?? node.capabilities
        var result: [HarnessId] = []
        for raw in source {
            let normalized = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let mapped: HarnessId? = switch normalized {
            case "claude": .claude
            case "codex": .codex
            case "agy", "antigravity": .agy
            case "shell", "ssh": .shell
            case "docker": .docker
            default: nil
            }
            if let mapped, !result.contains(mapped) {
                result.append(mapped)
            }
        }
        if node.endpoint.lowercased().hasPrefix("ssh://"), !result.contains(.shell) {
            result.append(.shell)
        }
        return result
    }
}

public struct WorkspaceCanvasView: View {
    @Bindable var store: VibemuxStore
    public let showInlineHeader: Bool
    @Environment(\.colorScheme) private var colorScheme

    @State private var draft: String
    @State private var selectedRoute: ComposerRoute = .direct
    @State private var showRoutePicker = false
    @State private var isRoutePillHovered = false
    @State private var hoveredPopoverRoute: ComposerRoute?
    @State private var autoFollow = true
    @State private var dictatePulse = false
    @FocusState private var composerFocused: Bool

    public init(store: VibemuxStore, showInlineHeader: Bool = false, initialDraft: String = "") {
        self.store = store
        self.showInlineHeader = showInlineHeader
        _draft = State(initialValue: initialDraft)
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
            store.voice.activeRoute = .direct
            showRoutePicker = false
            #if os(macOS)
            if !store.voice.isOpen {
                composerFocused = true
            }
            #endif
        }
        .onChange(of: selectedRoute) { _, newRoute in
            store.voice.activeRoute = newRoute
        }
        .onChange(of: store.voice.isOpen) { _, open in
            if open {
                composerFocused = false
            }
        }
        .onChange(of: store.voice.pendingDraftTranscript) { _, nextTranscript in
            guard let text = nextTranscript, !text.isEmpty else { return }
            if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                draft = text
            } else {
                draft += " \(text)"
            }
            store.voice.pendingDraftTranscript = nil
            composerFocused = true
        }
    }

    // MARK: - Active Session Canvas

    private func sessionWorkspace(_ session: SessionRecord) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })
        let status = store.effectiveStatus(for: session)
        let oscState = store.effectiveOscState(for: session)
        let oscMessage = store.effectiveOscMessage(for: session)
        let rawText = store.effectiveText(for: session)
        let baseClearance: CGFloat = session.queuedPrompts.isEmpty ? 104 : 152
        #if os(macOS)
        let voiceOverlayClearance: CGFloat = store.voice.isLiveVoiceActive ? 156 : 0
        #else
        let voiceOverlayClearance: CGFloat = 0
        #endif
        let composerClearance: CGFloat = baseClearance + voiceOverlayClearance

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
                LinearGradient(
                    colors: [
                        .clear,
                        VibemuxTheme.canvasBackground(for: colorScheme).opacity(colorScheme == .dark ? 0.82 : 0.72),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
                .frame(height: 82)
                .allowsHitTesting(false)
            }
            .overlay(alignment: .bottom) {
                floatingLiquidGlassComposer(
                    session: session,
                    projectName: project?.name ?? session.projectId,
                    status: status
                )
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: status)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: oscState)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: store.voice.isLiveVoiceActive)
        #if os(iOS)
        .sheet(
            isPresented: Binding(
                get: { store.voice.isLiveVoiceActive && !session.archived },
                set: { presented in
                    if !presented && store.voice.isLiveVoiceActive {
                        store.voice.close()
                    }
                }
            )
        ) {
            IOSLiveVoiceSheetView(
                voice: store.voice,
                session: session,
                selectedRoute: selectedRoute
            )
        }
        #endif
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
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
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
                    .padding(.bottom, (session.queuedPrompts.isEmpty ? 74 : 122) + {
                        #if os(macOS)
                        return store.voice.isLiveVoiceActive ? 152 : 0
                        #else
                        return 0
                        #endif
                    }())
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
            VStack(alignment: .leading, spacing: 10) {
                #if os(macOS)
                // Floating Liquid Glass Live Voice Studio panel directly above composer (Live Voice ONLY, never Dictate)
                if store.voice.isLiveVoiceActive && !session.archived {
                    VoiceModeOverlayView(
                        voice: store.voice,
                        session: session,
                        selectedRoute: selectedRoute,
                        isComposerFocused: composerFocused
                    )
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                #endif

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
                            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                            .shadow(color: .black.opacity(colorScheme == .dark ? 0.24 : 0.08), radius: 12, y: 4)
                        }
                    }
                }

                // Main floating smoked Liquid Glass capsule (pixel-aligned 28pt centerline across all controls)
                HStack(alignment: .bottom, spacing: 8) {
                    routePickerPill(defaultHarness: session.harness, disabled: session.archived)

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
                    .frame(minHeight: 28, alignment: .center)
                    .onSubmit {
                        submitDraft(mode: .auto)
                    }

                    if canSend && status == .working {
                        Button {
                            PlatformHaptics.lightImpact()
                            submitDraft(mode: .immediate)
                        } label: {
                            Text("Steer")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.amber)
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                                .background(VibemuxTheme.amber.opacity(0.16), in: Capsule())
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .focusEffectDisabled()
                        .fixedSize()
                        .help("Send immediately without queuing")
                    }

                    dictateComposerButton(disabled: session.archived)

                    liveVoiceComposerButton(disabled: session.archived)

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
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .focusEffectDisabled()
                    .disabled(!canSend)
                    .help("Send Prompt (Return)")
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 7)
                .vibemuxSmokedGlassSurface(cornerRadius: 21, colorScheme: colorScheme, interactive: false)
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.36 : 0.11), radius: 22, y: 7)
            }
        }
        .frame(maxWidth: 780)
    }

    @ViewBuilder
    private func routePickerPill(defaultHarness: HarnessId, disabled: Bool) -> some View {
        #if os(macOS)
        Button {
            PlatformHaptics.lightImpact()
            showRoutePicker.toggle()
        } label: {
            routePickerPillLabel(defaultHarness: defaultHarness)
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(disabled)
        .fixedSize()
        .onHover { hovering in
            isRoutePillHovered = hovering
        }
        .popover(isPresented: $showRoutePicker, arrowEdge: .top) {
            routePickerPopoverContent(defaultHarness: defaultHarness)
        }
        .help("Select target harness or device")
        #else
        // Native iOS 26 floating Glass Menu — zero clipping on iPhone, exact 28pt height pill matching Message…
        Menu {
            Button {
                PlatformHaptics.lightImpact()
                selectedRoute = .direct
            } label: {
                let title = "\(defaultHarness.displayName) (Session)"
                if selectedRoute == .direct {
                    Label(title, systemImage: "checkmark")
                } else {
                    Label(title, systemImage: "terminal")
                }
            }

            Section("This Mac") {
                ForEach([HarnessId.claude, .codex, .agy, .shell], id: \.self) { h in
                    let route = ComposerRoute.harness(h)
                    Button {
                        PlatformHaptics.lightImpact()
                        selectedRoute = route
                    } label: {
                        if selectedRoute == route {
                            Label(h.displayName, systemImage: "checkmark")
                        } else {
                            Label(h.displayName, systemImage: h == .shell ? "apple.terminal" : "sparkles")
                        }
                    }
                }
            }

            if !store.nodes.isEmpty {
                ForEach(store.nodes) { node in
                    let harnesses = ComposerRoute.selectableHarnesses(for: node)
                    Section("\(node.name) (\(node.online ? "Online" : "Offline"))") {
                        if harnesses.isEmpty {
                            let route = ComposerRoute.node(node.id)
                            Button {
                                PlatformHaptics.lightImpact()
                                selectedRoute = route
                            } label: {
                                if selectedRoute == route {
                                    Label(node.name, systemImage: "checkmark")
                                } else {
                                    Label(node.name, systemImage: node.kind.sfSymbol)
                                }
                            }
                        } else {
                            ForEach(harnesses, id: \.self) { h in
                                let route = ComposerRoute.nodeHarness(nodeId: node.id, harness: h)
                                Button {
                                    PlatformHaptics.lightImpact()
                                    selectedRoute = route
                                } label: {
                                    let title = "\(node.id) · \(h.displayName)"
                                    if selectedRoute == route {
                                        Label(title, systemImage: "checkmark")
                                    } else {
                                        Label(title, systemImage: h == .shell ? "apple.terminal" : node.kind.sfSymbol)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } label: {
            routePickerPillLabel(defaultHarness: defaultHarness)
        }
        .disabled(disabled)
        .fixedSize()
        #endif
    }

    private func routePickerPillLabel(defaultHarness: HarnessId) -> some View {
        let isDefault = selectedRoute == .direct
        let fillColor: Color = {
            if !isDefault {
                return Color.accentColor.opacity(isRoutePillHovered ? 0.22 : 0.15)
            }
            if colorScheme == .dark {
                return Color.white.opacity(isRoutePillHovered ? 0.13 : 0.08)
            }
            return Color.black.opacity(isRoutePillHovered ? 0.09 : 0.055)
        }()

        return HStack(spacing: 4) {
            Text(selectedRoute.label(defaultHarness: defaultHarness))
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(
                    isDefault
                        ? (colorScheme == .dark ? Color.white.opacity(0.86) : Color.primary.opacity(0.84))
                        : Color.accentColor
                )
                .lineLimit(1)

            Image(systemName: "chevron.down")
                .font(.system(size: 8.5, weight: .semibold))
                .foregroundStyle(
                    isDefault
                        ? Color.secondary.opacity(0.75)
                        : Color.accentColor.opacity(0.85)
                )
        }
        .padding(.horizontal, 10)
        .frame(height: 28)
        .background(Capsule(style: .continuous).fill(fillColor))
        .overlay(
            Capsule(style: .continuous)
                .strokeBorder(
                    isDefault
                        ? Color.primary.opacity(colorScheme == .dark ? 0.12 : 0.09)
                        : Color.accentColor.opacity(0.30),
                    lineWidth: 0.75
                )
                .allowsHitTesting(false)
        )
        .clipShape(Capsule(style: .continuous))
        .contentShape(Capsule(style: .continuous))
    }

    private func routePickerPopoverContent(defaultHarness: HarnessId) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 3) {
                routeOptionRow(
                    route: .direct,
                    title: defaultHarness.displayName,
                    detail: "Session",
                    symbol: "terminal",
                    onlineDot: nil
                )

                Divider()
                    .opacity(0.35)
                    .padding(.vertical, 3)

                Text("THIS MAC")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.tertiary)
                    .padding(.horizontal, 8)
                    .padding(.bottom, 1)

                ForEach([HarnessId.claude, .codex, .agy, .shell], id: \.self) { h in
                    routeOptionRow(
                        route: .harness(h),
                        title: h.displayName,
                        detail: h.mentionTag,
                        symbol: h == .shell ? "apple.terminal" : "sparkles",
                        onlineDot: nil
                    )
                }

                if !store.nodes.isEmpty {
                    ForEach(store.nodes) { node in
                        let harnesses = ComposerRoute.selectableHarnesses(for: node)

                        Divider()
                            .opacity(0.35)
                            .padding(.vertical, 3)

                        HStack(spacing: 5) {
                            Image(systemName: node.kind.sfSymbol)
                                .font(.system(size: 9))
                                .foregroundStyle(.tertiary)
                            Text(node.name.uppercased())
                                .font(.system(size: 9.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.tertiary)
                                .lineLimit(1)
                            Circle()
                                .fill(node.online ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.55))
                                .frame(width: 5, height: 5)
                        }
                        .padding(.horizontal, 8)
                        .padding(.bottom, 1)

                        if harnesses.isEmpty {
                            routeOptionRow(
                                route: .node(node.id),
                                title: node.name,
                                detail: "@\(node.id)",
                                symbol: node.kind.sfSymbol,
                                onlineDot: node.online
                            )
                        } else {
                            ForEach(harnesses, id: \.self) { h in
                                routeOptionRow(
                                    route: .nodeHarness(nodeId: node.id, harness: h),
                                    title: "\(node.id) · \(h.displayName)",
                                    detail: "@\(node.id):\(h.rawValue)",
                                    symbol: h == .shell ? "apple.terminal" : "sparkles",
                                    onlineDot: nil
                                )
                            }
                        }
                    }
                }
            }
            .padding(8)
        }
        .frame(width: 268)
        .frame(maxHeight: 380)
    }

    private func routeOptionRow(
        route: ComposerRoute,
        title: String,
        detail: String,
        symbol: String,
        onlineDot: Bool?
    ) -> some View {
        let isSelected = selectedRoute == route
        let isHovered = hoveredPopoverRoute == route

        return Button {
            PlatformHaptics.lightImpact()
            selectedRoute = route
            showRoutePicker = false
            composerFocused = true
        } label: {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(isSelected ? Color.accentColor : .secondary)
                    .frame(width: 16)

                Text(title)
                    .font(.system(size: 12.5, weight: isSelected ? .semibold : .regular))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                if let onlineDot {
                    Circle()
                        .fill(onlineDot ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.55))
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 6)

                Text(detail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)

                Image(systemName: "checkmark")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .opacity(isSelected ? 1 : 0)
                    .frame(width: 12)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(
                        isSelected
                            ? Color.accentColor.opacity(0.14)
                            : (isHovered ? Color.primary.opacity(0.07) : .clear)
                    )
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredPopoverRoute = hovering ? route : (hoveredPopoverRoute == route ? nil : hoveredPopoverRoute)
        }
        #endif
    }

    private var hasBlueboxAttached: Bool {
        store.mcpAttachments.contains(where: { $0.kind == .bluebox }) || store.voice.health?.available == true
    }

    private var voiceButtonAccent: Color {
        switch store.voice.state {
        case .listening:
            VibemuxTheme.emerald
        case .transcribing, .waitingForAgent:
            VibemuxTheme.indigo
        case .speaking:
            VibemuxTheme.violet
        case .error:
            VibemuxTheme.rose
        case .idle:
            VibemuxTheme.cyan
        }
    }

    /// Fast local Bluebox STT dictation directly into the text composer ONLY (subtle inline pulsing mic, zero overlay).
    private func dictateComposerButton(disabled: Bool) -> some View {
        let isListening = store.voice.inputMode == .dictate && store.voice.state == .listening
        let isTranscribing = store.voice.inputMode == .dictate && store.voice.state == .transcribing
        let isActive = isListening || isTranscribing
        let accent = isListening ? VibemuxTheme.rose : VibemuxTheme.indigo

        return Button {
            store.voice.toggleDictate()
        } label: {
            ZStack {
                if isListening {
                    Circle()
                        .fill(accent.opacity(dictatePulse ? 0.14 : 0.30))
                        .frame(width: 28, height: 28)
                        .scaleEffect(dictatePulse ? 1.16 : 0.94)
                        .animation(.easeInOut(duration: 0.85).repeatForever(autoreverses: true), value: dictatePulse)
                }
                if isActive {
                    Circle()
                        .strokeBorder(accent.opacity(0.68), lineWidth: 1)
                        .frame(width: 28, height: 28)
                }

                if isTranscribing {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(accent)
                } else {
                    Image(systemName: isListening ? "mic.fill" : "mic")
                        .font(.system(size: 13, weight: isListening ? .semibold : .medium))
                        .foregroundStyle(isListening ? accent : .secondary)
                }
            }
            .frame(width: 28, height: 28)
            .shadow(color: isListening ? accent.opacity(0.42) : .clear, radius: 6)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(disabled)
        .onChange(of: isListening) { _, listening in
            dictatePulse = listening
        }
        .onAppear {
            dictatePulse = isListening
        }
        .help(isListening ? "Stop dictating and insert text" : "Dictate into message box (local STT)")
    }

    /// Full two-way Conversational Live Voice Mode (talk to your agent and have it talk back via Bluebox).
    private func liveVoiceComposerButton(disabled: Bool) -> some View {
        let isActive = store.voice.isLiveVoiceActive
        let accent = voiceButtonAccent

        return Button {
            composerFocused = false
            store.voice.toggleLiveVoice(route: selectedRoute)
        } label: {
            ZStack {
                if isActive {
                    Circle()
                        .fill(accent.opacity(colorScheme == .dark ? 0.24 : 0.16))
                        .frame(width: 28, height: 28)
                    Circle()
                        .strokeBorder(accent.opacity(store.voice.state.isBusy ? 0.72 : 0.42), lineWidth: 1)
                        .frame(width: 28, height: 28)
                }

                Image(systemName: "waveform")
                    .font(.system(size: 13.5, weight: isActive ? .semibold : .medium))
                    .foregroundStyle(
                        isActive
                            ? accent
                            : (hasBlueboxAttached ? VibemuxTheme.cyan : .secondary)
                    )
            }
            .frame(width: 28, height: 28)
            .shadow(color: isActive && store.voice.state.isBusy ? accent.opacity(0.45) : .clear, radius: 6)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(disabled)
        .animation(.easeInOut(duration: 0.2), value: isActive)
        .help(isActive ? "Close Conversational Live Voice (⇧⌘V)" : "Start Conversational Live Voice (⇧⌘V)")
    }

    private func submitDraft(mode: SendMode) {
        guard let finalText = selectedRoute.composePrompt(draft) else { return }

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
                        .foregroundStyle(.primary)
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
                            .lineLimit(1)
                    }
                    .vibemuxGlassButtonStyle(prominent: true)

                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Label("Pair", systemImage: "qrcode")
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                    }
                    .vibemuxGlassButtonStyle(prominent: false)

                    Button {
                        store.activeSheet = .settings
                    } label: {
                        Text("Settings")
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                    }
                    .vibemuxGlassButtonStyle(prominent: false)
                }
            }
        }
        .padding(32)
    }
}
