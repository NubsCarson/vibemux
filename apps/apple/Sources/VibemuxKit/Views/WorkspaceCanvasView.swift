import SwiftUI
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
#elseif os(iOS)
import PhotosUI
import UIKit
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
    private struct ScrollBottomMetrics: Equatable {
        let offsetY: CGFloat
        let contentHeight: CGFloat
        let visibleMaxY: CGFloat

        var distanceFromBottom: CGFloat {
            contentHeight - visibleMaxY
        }
    }

    @Bindable var store: VibemuxStore
    public let showInlineHeader: Bool
    public let paneId: UUID?
    public let paneSessionId: String?
    public let paneTerminalMode: TerminalRenderMode?
    public let isActivePane: Bool
    @Environment(\.colorScheme) private var colorScheme

    @State private var draft: String
    @State private var selectedRoute: ComposerRoute = .direct
    @State private var showRoutePicker = false
    @State private var isRoutePillHovered = false
    @State private var hoveredPopoverRoute: ComposerRoute?
    @State private var autoFollow = true
    @State private var dictatePulse = false
    @State private var isDropTargeted = false
    @State private var findQuery = ""
    @State private var activeMatchIndex = 0
    @State private var showVaultPicker = false
    @State private var vaultPickerQuery = ""
    @State private var dismissedVaultTrigger = false
    #if os(iOS)
    @State private var selectedPhotoItem: PhotosPickerItem?
    #endif
    @FocusState private var composerFocused: Bool

    public init(
        store: VibemuxStore,
        showInlineHeader: Bool = false,
        initialDraft: String = "",
        paneId: UUID? = nil,
        paneSessionId: String? = nil,
        paneTerminalMode: TerminalRenderMode? = nil,
        isActivePane: Bool = true
    ) {
        self.store = store
        self.showInlineHeader = showInlineHeader
        self.paneId = paneId
        self.paneSessionId = paneSessionId
        self.paneTerminalMode = paneTerminalMode
        self.isActivePane = isActivePane
        _draft = State(initialValue: initialDraft)
    }

    private var resolvedSession: SessionRecord? {
        if let paneSessionId {
            return store.session(for: paneSessionId) ?? store.selectedSession
        }
        return store.selectedSession
    }

    private var resolvedTerminalMode: TerminalRenderMode {
        paneTerminalMode ?? store.terminalMode
    }

    private func updateTerminalMode(_ mode: TerminalRenderMode) {
        if let paneId {
            store.setTerminalMode(mode, forPane: paneId)
        } else {
            store.terminalMode = mode
        }
    }

    public var body: some View {
        ZStack {
            VibemuxTheme.canvasBackground(for: colorScheme)
                .ignoresSafeArea()

            if case .offline(let reason) = store.connectionState, store.snapshot == nil {
                OfflineEmptyStateView(store: store, reason: reason)
            } else if let session = resolvedSession {
                VStack(spacing: 0) {
                    if let paneId, store.splitState.isSplit {
                        splitPaneHeaderBar(paneId: paneId, session: session)
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                    }
                    sessionWorkspace(session)
                }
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
        .overlay {
            if paneId != nil && store.splitState.isSplit {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .strokeBorder(
                        isActivePane
                            ? Color.accentColor.opacity(colorScheme == .dark ? 0.72 : 0.62)
                            : VibemuxTheme.hairline(for: colorScheme),
                        lineWidth: isActivePane ? 1.5 : 0.75
                    )
                    .allowsHitTesting(false)
            }
        }
        .contentShape(Rectangle())
        .simultaneousGesture(
            TapGesture().onEnded {
                if let paneId, !isActivePane {
                    store.focusPane(paneId)
                }
            }
        )
        .onChange(of: resolvedSession?.id) { _, _ in
            selectedRoute = .direct
            activeMatchIndex = 0
            if isActivePane {
                store.voice.activeRoute = .direct
            }
            showRoutePicker = false
            showVaultPicker = false
            dismissedVaultTrigger = false
            #if os(macOS)
            if isActivePane && !store.voice.isOpen && resolvedTerminalMode != .terminal {
                composerFocused = true
            }
            #endif
        }
        .onChange(of: draft) { _, nextDraft in
            guard isActivePane else { return }
            if let triggerQuery = VaultTriggerDetector.extractTriggerQuery(from: nextDraft) {
                vaultPickerQuery = triggerQuery
                if !dismissedVaultTrigger && !showVaultPicker {
                    showVaultPicker = true
                }
            } else {
                dismissedVaultTrigger = false
            }
        }
        .onChange(of: showVaultPicker) { oldOpen, isOpen in
            if oldOpen && !isOpen && VaultTriggerDetector.extractTriggerQuery(from: draft) != nil {
                dismissedVaultTrigger = true
            }
        }
        .onChange(of: findQuery) { _, _ in
            activeMatchIndex = 0
        }
        .onChange(of: resolvedTerminalMode) { _, _ in
            activeMatchIndex = 0
        }
        .onChange(of: selectedRoute) { _, newRoute in
            if isActivePane {
                store.voice.activeRoute = newRoute
            }
        }
        .onChange(of: store.voice.isOpen) { _, open in
            if open {
                composerFocused = false
            }
        }
        .onChange(of: store.voice.pendingDraftTranscript) { _, nextTranscript in
            guard isActivePane, let text = nextTranscript, !text.isEmpty else { return }
            if draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                draft = text
            } else {
                draft += " \(text)"
            }
            store.voice.pendingDraftTranscript = nil
            composerFocused = true
        }
        #if os(iOS)
        .onChange(of: selectedPhotoItem) { _, item in
            guard let item, let sessionId = resolvedSession?.id else { return }
            Task {
                await handleSelectedPhotoItem(item, sessionId: sessionId)
                selectedPhotoItem = nil
            }
        }
        #endif
    }

    // MARK: - Split Pane Compact Header Bar (Shown when 2–4 Panes Open)

    private func splitPaneHeaderBar(paneId: UUID, session: SessionRecord) -> some View {
        let projectName = store.displayTitle(for: session)
        let status = store.effectiveStatus(for: session)
        let sessionLabel = session.isCoordinator
            ? "Vibe Coordinator"
            : (session.isRoot
                ? projectName
                : "\(projectName) · \(session.branch.isEmpty ? session.id : session.branch)")

        return HStack(spacing: 8) {
            Circle()
                .fill(isActivePane ? Color.accentColor : VibemuxTheme.slate.opacity(0.45))
                .frame(width: 6.5, height: 6.5)

            Menu {
                if let coord = store.coordinatorSession {
                    Button {
                        store.assignSession(coord.id, toPane: paneId)
                        store.focusPane(paneId)
                    } label: {
                        let label = "Vibe Coordinator (\(store.coordinatorBrainBadge))"
                        if coord.id == session.id {
                            Label(label, systemImage: "checkmark")
                        } else {
                            Label(label, systemImage: "sparkles")
                        }
                    }
                    Divider()
                }
                ForEach(store.orderedVisibleSessions) { candidate in
                    let pName = store.displayTitle(for: candidate)
                    let cLabel = candidate.isRoot
                        ? "\(pName) (root · \(candidate.harness.displayName))"
                        : "\(pName) · \(candidate.branch.isEmpty ? candidate.id : candidate.branch) (\(candidate.harness.displayName))"
                    Button {
                        store.assignSession(candidate.id, toPane: paneId)
                        store.focusPane(paneId)
                    } label: {
                        if candidate.id == session.id {
                            Label(cLabel, systemImage: "checkmark")
                        } else {
                            Text(cLabel)
                        }
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    StatusDotView(status: status, size: 5)
                    Text(sessionLabel)
                        .font(.system(size: 11.5, weight: isActivePane ? .semibold : .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(session.harness.displayName)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 8.5, weight: .semibold))
                        .foregroundStyle(.tertiary)
                }
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize(horizontal: false, vertical: true)

            Spacer(minLength: 4)

            Picker(
                "Pane Mode",
                selection: Binding(
                    get: { resolvedTerminalMode },
                    set: { next in
                        store.focusPane(paneId)
                        updateTerminalMode(next)
                    }
                )
            ) {
                ForEach(TerminalRenderMode.allCases) { mode in
                    Text(mode.rawValue).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .controlSize(.mini)
            .frame(width: 172)

            Button {
                _ = store.closePane(paneId)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 20, height: 20)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Close Pane (⇧⌘W)")
        }
        .padding(.horizontal, 10)
        .frame(height: 34)
        .background(
            isActivePane
                ? Color.accentColor.opacity(colorScheme == .dark ? 0.11 : 0.08)
                : VibemuxTheme.subtleFill(for: colorScheme).opacity(0.65)
        )
    }

    // MARK: - Active Session Canvas

    private func sessionWorkspace(_ session: SessionRecord) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })
        let status = store.effectiveStatus(for: session)
        let oscState = store.effectiveOscState(for: session)
        let oscMessage = store.effectiveOscMessage(for: session)
        let rawText = store.effectiveText(for: session)
        let attachments = store.pendingAttachments(for: session.id)
        let vaultAttachments = store.pendingVaultAttachments(for: session.id)
        let queueClearance: CGFloat = session.queuedPrompts.isEmpty ? 0 : 48
        let attachmentClearance: CGFloat = (attachments.isEmpty && vaultAttachments.isEmpty) ? 0 : 44
        let baseClearance: CGFloat = 104 + queueClearance + attachmentClearance
        #if os(macOS)
        let voiceOverlayClearance: CGFloat = (isActivePane && store.voice.isLiveVoiceActive) ? 156 : 0
        #else
        let voiceOverlayClearance: CGFloat = 0
        #endif
        let composerClearance: CGFloat = baseClearance + voiceOverlayClearance
        let palette = AnsiTerminalPalette.palette(for: colorScheme)
        let isFindVisible = isActivePane && store.showInChatFind
        let cleanItems = resolvedTerminalMode == .clean
            ? AnsiParser.parseCleanItems(rawText, palette: palette, fontSize: 13)
            : []
        let rawLines = resolvedTerminalMode != .clean
            ? AnsiParser.parseLines(rawText, palette: palette, fontSize: 12)
            : []
        let findMatches = computeFindMatches(
            mode: resolvedTerminalMode,
            cleanItems: cleanItems,
            rawLines: rawLines
        )
        let activeMatchTargetId: String? = {
            guard isFindVisible, !findMatches.isEmpty else { return nil }
            let clamped = min(max(activeMatchIndex, 0), findMatches.count - 1)
            return findMatches[clamped].targetId
        }()
        let matchedTargetIds = isFindVisible ? Set(findMatches.map(\.targetId)) : Set<String>()

        return VStack(spacing: 0) {
            if session.isCoordinator {
                coordinatorHeaderStrip(status: status)
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }

            if isFindVisible {
                InChatFindBarView(
                    query: $findQuery,
                    focusTrigger: store.inChatFindFocusTrigger,
                    activeMatchIndex: activeMatchIndex,
                    totalMatches: findMatches.count,
                    placeholder: resolvedTerminalMode == .terminal
                        ? "Find in session output (jumps to Raw)…"
                        : "Find in session output…",
                    onPrevious: {
                        guard !findMatches.isEmpty else { return }
                        if resolvedTerminalMode == .terminal {
                            updateTerminalMode(.raw)
                        }
                        activeMatchIndex = InChatSearchMatcher.steppedIndex(
                            current: activeMatchIndex,
                            delta: -1,
                            total: findMatches.count
                        )
                    },
                    onNext: {
                        guard !findMatches.isEmpty else { return }
                        if resolvedTerminalMode == .terminal {
                            updateTerminalMode(.raw)
                        }
                        activeMatchIndex = InChatSearchMatcher.steppedIndex(
                            current: activeMatchIndex,
                            delta: 1,
                            total: findMatches.count
                        )
                    },
                    onDismiss: {
                        findQuery = ""
                        activeMatchIndex = 0
                        store.closeInChatFind()
                    }
                )
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.55))
                .transition(.move(edge: .top).combined(with: .opacity))
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }

            ZStack {
                if resolvedTerminalMode == .terminal {
                    InteractiveTerminalView(
                        sessionId: session.id,
                        bufferEpoch: store.sessionBufferEpochs[session.id] ?? 0,
                        fullText: rawText,
                        fontSize: CGFloat(store.daemonConfig?.config.terminal.fontSize ?? 13),
                        isFocusedPane: isActivePane,
                        enginePreference: store.terminalEnginePreference,
                        daemonBaseURL: store.config.baseURL,
                        daemonBearerToken: store.config.bearerToken,
                        onSendRaw: { raw in
                            store.sendRawInput(sessionId: session.id, text: raw)
                        },
                        onResize: { cols, rows in
                            store.scheduleResize(sessionId: session.id, cols: cols, rows: rows)
                        }
                    )
                    .overlay(alignment: .top) {
                        if status == .blocked || oscState == .blocked || status == .working || oscState == .working {
                            floatingOscStatusCapsule(
                                sessionId: session.id,
                                status: status,
                                oscState: oscState,
                                message: oscMessage
                            )
                            .padding(.top, 10)
                            .padding(.horizontal, 16)
                            .transition(.move(edge: .top).combined(with: .opacity))
                        }
                    }
                } else {
                    outputStreamView(
                        session: session,
                        rawText: rawText,
                        cleanItems: cleanItems,
                        rawLines: rawLines,
                        matchedTargetIds: matchedTargetIds,
                        activeMatchTargetId: activeMatchTargetId,
                        composerClearance: composerClearance
                    )
                    .overlay(alignment: .top) {
                        if status == .blocked || oscState == .blocked || status == .working || oscState == .working {
                            floatingOscStatusCapsule(
                                sessionId: session.id,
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
                            projectName: session.isCoordinator ? "Vibe Coordinator" : (project?.name ?? session.projectId),
                            status: status
                        )
                        .padding(.horizontal, 16)
                        .padding(.bottom, 16)
                    }
                }
            }
        }
        .animation(.spring(response: 0.22, dampingFraction: 0.88), value: isFindVisible)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: status)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: oscState)
        .animation(.spring(response: 0.30, dampingFraction: 0.86), value: store.voice.isLiveVoiceActive)
        #if os(iOS)
        .sheet(
            isPresented: Binding(
                get: { isActivePane && store.voice.isLiveVoiceActive && !session.archived },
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

    // MARK: - Vibe Coordinator Header Strip (Auto | Claude | Codex Switcher + Control-Plane Context)

    private func coordinatorHeaderStrip(status: SessionDisplayStatus) -> some View {
        let ctx = store.coordinatorContextSummary
        let postureTint = VibemuxTheme.postureColor(for: ctx.posture)

        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 10) {
                HStack(spacing: 8) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: [VibemuxTheme.cyan.opacity(0.26), VibemuxTheme.violet.opacity(0.22)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .frame(width: 28, height: 28)
                        Image(systemName: "sparkles")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.cyan)
                    }

                    VStack(alignment: .leading, spacing: 1) {
                        HStack(spacing: 6) {
                            Text("Vibe Coordinator")
                                .font(.system(size: 13, weight: .semibold))
                                .lineLimit(1)
                            StatusDotView(status: status, size: 5.5)
                        }
                        Text("Active brain: \(store.coordinatorBrainBadge)")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 8)

                // Clean Auto | Claude | Codex Liquid Glass Brain Switcher Pill
                HStack(spacing: 2) {
                    ForEach(CoordinatorBrain.allCases) { brain in
                        let isSelected = store.coordinatorBrain == brain
                        Button {
                            guard brain != store.coordinatorBrain else { return }
                            PlatformHaptics.lightImpact()
                            Task { _ = await store.setCoordinatorBrain(brain) }
                        } label: {
                            HStack(spacing: 4) {
                                if isSelected && store.isUpdatingCoordinatorBrain {
                                    ProgressView()
                                        .controlSize(.mini)
                                }
                                Text(brain.displayName)
                                    .font(.system(size: 11.5, weight: isSelected ? .semibold : .medium))
                                    .lineLimit(1)
                            }
                            .foregroundStyle(
                                isSelected
                                    ? (colorScheme == .dark ? Color.white : Color.primary)
                                    : (colorScheme == .dark ? Color.white.opacity(0.68) : Color.secondary)
                            )
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4.5)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(
                                        isSelected
                                            ? VibemuxTheme.cyan.opacity(colorScheme == .dark ? 0.28 : 0.20)
                                            : .clear
                                    )
                            )
                            .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(store.isUpdatingCoordinatorBrain)
                    }
                }
                .padding(3)
                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                .fixedSize()
            }

            // Live Control-Plane Context Strip
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    coordinatorContextChip(
                        symbol: "folder",
                        text: "\(ctx.projects) repo\(ctx.projects == 1 ? "" : "s")",
                        tint: .secondary
                    )
                    coordinatorContextChip(
                        symbol: "network",
                        text: "\(ctx.onlineNodes) online device\(ctx.onlineNodes == 1 ? "" : "s")",
                        tint: ctx.onlineNodes > 0 ? VibemuxTheme.emerald : .secondary
                    )
                    if ctx.sshHosts > 0 {
                        coordinatorContextChip(
                            symbol: "apple.terminal",
                            text: "\(ctx.sshHosts) SSH",
                            tint: VibemuxTheme.cyan
                        )
                    }
                    coordinatorContextChip(
                        symbol: "bubble.left.and.text.bubble.right",
                        text: "\(ctx.discoveredChats) chats",
                        tint: VibemuxTheme.violet
                    )
                    coordinatorContextChip(
                        symbol: ctx.posture.sfSymbol,
                        text: "\(ctx.posture.displayName) posture",
                        tint: postureTint
                    )
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.68))
    }

    private func coordinatorContextChip(symbol: String, text: String, tint: Color) -> some View {
        HStack(spacing: 4) {
            Image(systemName: symbol)
                .font(.system(size: 9.5, weight: .semibold))
                .foregroundStyle(tint)
            Text(text)
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3.5)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
        .fixedSize()
    }

    // MARK: - Floating Translucent OSC 7501 Status Capsule (Blocked / Working ONLY)

    private func floatingOscStatusCapsule(
        sessionId: String,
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
                        Task { await store.sendKey(.enter, sessionId: sessionId) }
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
                    .buttonStyle(.plain)

                    Button("C-c") {
                        PlatformHaptics.lightImpact()
                        Task { await store.sendKey(.ctrlC, sessionId: sessionId) }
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

    private func computeFindMatches(
        mode: TerminalRenderMode,
        cleanItems: [AnsiCleanItem],
        rawLines: [AnsiTerminalLine]
    ) -> [InChatSearchMatch] {
        guard !findQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return []
        }
        if mode == .clean {
            let entries: [(id: String, text: String)] = cleanItems.map { item in
                switch item {
                case .block(let block):
                    return (item.id, block.lines.map(\.plainText).joined(separator: "\n"))
                case .card(let card):
                    var parts: [String] = [card.title]
                    if let badge = card.badge { parts.append(badge) }
                    if let subtitle = card.subtitle { parts.append(subtitle) }
                    parts.append(contentsOf: card.lines.map(\.plainText))
                    return (item.id, parts.joined(separator: "\n"))
                }
            }
            return InChatSearchMatcher.matchItems(entries, query: findQuery)
        } else {
            let entries = rawLines.map { ("raw-\($0.id)", $0.plainText) }
            return InChatSearchMatcher.matchItems(entries, query: findQuery)
        }
    }

    private func outputStreamView(
        session: SessionRecord,
        rawText: String,
        cleanItems: [AnsiCleanItem],
        rawLines: [AnsiTerminalLine],
        matchedTargetIds: Set<String>,
        activeMatchTargetId: String?,
        composerClearance: CGFloat
    ) -> some View {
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
                        switch resolvedTerminalMode {
                        case .clean:
                            cleanBlocksCanvas(
                                session: session,
                                rawText: rawText,
                                items: cleanItems,
                                matchedTargetIds: matchedTargetIds,
                                activeMatchTargetId: activeMatchTargetId,
                                topClearance: topClearance,
                                composerClearance: composerClearance
                            )
                        case .raw, .terminal:
                            rawLinesCanvas(
                                lines: rawLines,
                                matchedTargetIds: matchedTargetIds,
                                activeMatchTargetId: activeMatchTargetId,
                                topClearance: topClearance,
                                composerClearance: composerClearance
                            )
                        }
                    }
                }
                .defaultScrollAnchor(.bottom)
                .background(VibemuxTheme.terminalSurface(for: colorScheme))
                .onScrollGeometryChange(for: ScrollBottomMetrics.self) { geo in
                    ScrollBottomMetrics(
                        offsetY: geo.contentOffset.y,
                        contentHeight: geo.contentSize.height,
                        visibleMaxY: geo.visibleRect.maxY
                    )
                } action: { oldMetrics, newMetrics in
                    if newMetrics.distanceFromBottom <= 64 {
                        if !autoFollow { autoFollow = true }
                    } else if newMetrics.offsetY < oldMetrics.offsetY - 2 && newMetrics.distanceFromBottom > 64 {
                        if autoFollow { autoFollow = false }
                    }
                }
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
                .onChange(of: resolvedTerminalMode) { _, _ in
                    if let targetId = activeMatchTargetId {
                        autoFollow = false
                        proxy.scrollTo(targetId, anchor: .center)
                    } else {
                        autoFollow = true
                        proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                    }
                }
                .onChange(of: activeMatchTargetId) { _, targetId in
                    guard let targetId else { return }
                    autoFollow = false
                    withAnimation(.easeInOut(duration: 0.18)) {
                        proxy.scrollTo(targetId, anchor: .center)
                    }
                }
                .onAppear {
                    if let targetId = activeMatchTargetId {
                        autoFollow = false
                        proxy.scrollTo(targetId, anchor: .center)
                    } else {
                        autoFollow = true
                        proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                    }
                }

                if !autoFollow && !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button {
                        PlatformHaptics.lightImpact()
                        autoFollow = true
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.86)) {
                            proxy.scrollTo("__terminal_bottom__", anchor: .bottom)
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.down")
                                .font(.system(size: 10.5, weight: .bold))
                            Text("Latest")
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                        .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.92) : Color.primary)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                        .shadow(color: .black.opacity(0.22), radius: 10, y: 4)
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, 20)
                    .padding(.bottom, (session.queuedPrompts.isEmpty ? 74 : 122) + {
                        #if os(macOS)
                        return store.voice.isLiveVoiceActive ? 152 : 0
                        #else
                        return 0
                        #endif
                    }())
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .help("Scroll to latest output")
                }
            }
            .animation(.spring(response: 0.24, dampingFraction: 0.86), value: autoFollow)
        }
    }

    // MARK: - Clean Mode (T3 Code / Conductor Scannable Blocks & Collapsible Tool Cards)

    private func cleanBlocksCanvas(
        session: SessionRecord,
        rawText: String,
        items: [AnsiCleanItem],
        matchedTargetIds: Set<String>,
        activeMatchTargetId: String?,
        topClearance: CGFloat,
        composerClearance: CGFloat
    ) -> some View {
        LazyVStack(alignment: .leading, spacing: 12) {
            if items.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(
                        session.isCoordinator
                            ? "Vibe Coordinator ready (\(store.coordinatorBrainBadge))"
                            : "\(session.harness.displayName) session ready"
                    )
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.secondary)
                    Text(
                        session.isCoordinator
                            ? "Ask across all workspaces, SSH machines, and local chats — or @mention any harness or remote node."
                            : "Send a prompt below or @mention a harness or remote node."
                    )
                    .font(.system(size: 12.5))
                    .foregroundStyle(.tertiary)
                    if !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button("Inspect raw shell output") {
                            updateTerminalMode(.raw)
                        }
                        .font(.system(size: 12, weight: .medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(Color.accentColor)
                        .padding(.top, 2)
                    }
                }
                .padding(.top, 28)
            } else {
                ForEach(items) { item in
                    let isMatch = matchedTargetIds.contains(item.id)
                    let isActive = activeMatchTargetId == item.id
                    switch item {
                    case .block(let block):
                        cleanBlockRow(block)
                            .padding(isMatch ? 6 : 0)
                            .background(
                                isMatch
                                    ? RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .fill(VibemuxTheme.amber.opacity(isActive ? 0.16 : 0.08))
                                    : nil
                            )
                            .overlay(
                                isMatch
                                    ? RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .strokeBorder(
                                            VibemuxTheme.amber.opacity(isActive ? 0.85 : 0.38),
                                            lineWidth: isActive ? 1.5 : 1
                                        )
                                    : nil
                            )
                            .id(item.id)
                    case .card(let card):
                        CleanCollapsibleCardView(
                            card: card,
                            isSearchMatch: isMatch,
                            isActiveSearchMatch: isActive
                        )
                        .id(item.id)
                    }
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
        lines: [AnsiTerminalLine],
        matchedTargetIds: Set<String>,
        activeMatchTargetId: String?,
        topClearance: CGFloat,
        composerClearance: CGFloat
    ) -> some View {
        LazyVStack(alignment: .leading, spacing: 3) {
            if lines.isEmpty {
                Text("Waiting for raw PTY stream…")
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(.tertiary)
                    .padding(.top, 24)
                    .padding(.horizontal, 20)
            } else {
                ForEach(lines) { line in
                    let rowId = "raw-\(line.id)"
                    let isMatch = matchedTargetIds.contains(rowId)
                    let isActive = activeMatchTargetId == rowId
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(line.lineNumber)")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(isActive ? VibemuxTheme.amber : .secondary.opacity(0.35))
                            .frame(width: 36, alignment: .trailing)
                            .accessibilityHidden(true)

                        Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                            .lineSpacing(4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, isMatch ? 2 : 0)
                    .background(
                        isMatch
                            ? VibemuxTheme.amber.opacity(isActive ? 0.22 : 0.10)
                            : Color.clear
                    )
                    .overlay(alignment: .leading) {
                        if isActive {
                            Rectangle()
                                .fill(VibemuxTheme.amber)
                                .frame(width: 3)
                        }
                    }
                    .id(rowId)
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
        let attachments = store.pendingAttachments(for: session.id)
        let vaultAttachments = store.pendingVaultAttachments(for: session.id)
        let canSend = (!trimmedDraft.isEmpty || !attachments.isEmpty || !vaultAttachments.isEmpty) && !session.archived

        return LiquidGlassGroup(spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                #if os(macOS)
                // Floating Liquid Glass Live Voice Studio panel directly above composer (Live Voice ONLY, never Dictate)
                if isActivePane && store.voice.isLiveVoiceActive && !session.archived {
                    VoiceModeOverlayView(
                        voice: store.voice,
                        session: session,
                        selectedRoute: selectedRoute,
                        isComposerFocused: composerFocused
                    )
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }
                #endif

                // Pending uploaded attachment chips + Nubstack @vault memory & zero-leak secret pointer chips
                if !attachments.isEmpty || !vaultAttachments.isEmpty || store.isUploadingAttachment {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(vaultAttachments) { entry in
                                let tint = entry.isSecret ? VibemuxTheme.emerald : VibemuxTheme.workingBlue
                                HStack(spacing: 6) {
                                    Image(systemName: entry.isSecret ? "lock.shield.fill" : "cube.transparent")
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(tint)
                                    Text(entry.chipTitle)
                                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                                        .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.92) : Color.primary)
                                        .lineLimit(1)
                                    Button {
                                        PlatformHaptics.lightImpact()
                                        store.removePendingVaultAttachment(id: entry.id, sessionId: session.id)
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.60) : Color.secondary)
                                    }
                                    .buttonStyle(.plain)
                                    .help(entry.isSecret ? "Remove secret pointer" : "Remove vault context")
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                                .overlay(
                                    Capsule()
                                        .strokeBorder(tint.opacity(0.32), lineWidth: 0.75)
                                        .allowsHitTesting(false)
                                )
                            }

                            ForEach(attachments) { att in
                                HStack(spacing: 6) {
                                    Image(systemName: att.isImage ? "photo.fill" : "doc.fill")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(VibemuxTheme.cyan)
                                    Text(att.filename)
                                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                                        .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.92) : Color.primary)
                                        .lineLimit(1)
                                    Text(att.formattedBytes)
                                        .font(.system(size: 10, design: .monospaced))
                                        .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.58) : Color.secondary)
                                    Button {
                                        PlatformHaptics.lightImpact()
                                        store.removePendingAttachment(id: att.id, sessionId: session.id)
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.60) : Color.secondary)
                                    }
                                    .buttonStyle(.plain)
                                    .help("Remove attachment")
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                            }

                            if store.isUploadingAttachment {
                                HStack(spacing: 6) {
                                    ProgressView().controlSize(.mini)
                                    Text("Uploading…")
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 5)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                            }
                        }
                    }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                }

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
                                    Task { await store.steerQueuedPrompt(queued.id, sessionId: session.id) }
                                }
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.workingBlue)
                                .buttonStyle(.plain)

                                Button {
                                    PlatformHaptics.lightImpact()
                                    Task { await store.cancelQueuedPrompt(queued.id, sessionId: session.id) }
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
                HStack(alignment: .bottom, spacing: 7) {
                    routePickerPill(defaultHarness: session.harness, disabled: session.archived)

                    attachComposerButton(sessionId: session.id, disabled: session.archived)

                    vaultComposerButton(sessionId: session.id, disabled: session.archived)

                    TextField(
                        session.archived
                            ? "Session archived"
                            : (session.isCoordinator ? "Ask Vibe Coordinator across all repos & devices…" : "Message \(projectName)…"),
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
                        submitDraft(mode: .auto, sessionId: session.id)
                    }

                    if canSend && status == .working {
                        Button {
                            PlatformHaptics.lightImpact()
                            submitDraft(mode: .immediate, sessionId: session.id)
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
                        submitDraft(mode: .auto, sessionId: session.id)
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
                .overlay(
                    RoundedRectangle(cornerRadius: 21, style: .continuous)
                        .strokeBorder(
                            isDropTargeted ? VibemuxTheme.emerald : .clear,
                            lineWidth: isDropTargeted ? 1.8 : 0
                        )
                        .allowsHitTesting(false)
                )
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.36 : 0.11), radius: 22, y: 7)
                #if os(macOS)
                .onDrop(of: [.image, .fileURL], isTargeted: $isDropTargeted) { providers in
                    handleDroppedProviders(providers, sessionId: session.id)
                }
                .onPasteCommand(of: [.png, .tiff, .image, .fileURL]) { providers in
                    _ = handleDroppedProviders(providers, sessionId: session.id)
                }
                #endif
            }
        }
        .frame(maxWidth: 780)
    }

    @ViewBuilder
    private func attachComposerButton(sessionId: String, disabled: Bool) -> some View {
        #if os(macOS)
        Menu {
            Button {
                chooseAndUploadAttachment(sessionId: sessionId)
            } label: {
                Label("Attach Image or File…", systemImage: "paperclip")
            }

            Button {
                pasteImageFromClipboard(sessionId: sessionId)
            } label: {
                Label("Paste Image from Clipboard", systemImage: "doc.on.clipboard")
            }
        } label: {
            Image(systemName: "paperclip")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(.secondary)
                .frame(width: 28, height: 28)
                .contentShape(Circle())
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .disabled(disabled || store.isUploadingAttachment)
        .help("Attach image/file or drop screenshots here (⌘V paste supported)")
        #elseif os(iOS)
        PhotosPicker(selection: $selectedPhotoItem, matching: .images, photoLibrary: .shared()) {
            Image(systemName: "photo.badge.plus")
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(.secondary)
                .frame(width: 28, height: 28)
                .contentShape(Circle())
        }
        .disabled(disabled || store.isUploadingAttachment)
        .accessibilityLabel("Attach Photo or Screenshot")
        #endif
    }

    @ViewBuilder
    private func vaultComposerButton(sessionId: String, disabled: Bool) -> some View {
        let hasVaultItems = !store.pendingVaultAttachments(for: sessionId).isEmpty
        let isVaultLive = store.vaultStatus?.available == true

        let button = Button {
            PlatformHaptics.lightImpact()
            vaultPickerQuery = VaultTriggerDetector.extractTriggerQuery(from: draft) ?? ""
            showVaultPicker.toggle()
        } label: {
            Image(systemName: "cube.transparent")
                .font(.system(size: 13, weight: (showVaultPicker || hasVaultItems) ? .semibold : .medium))
                .foregroundStyle(
                    (showVaultPicker || hasVaultItems)
                        ? VibemuxTheme.workingBlue
                        : (isVaultLive ? VibemuxTheme.workingBlue.opacity(0.85) : .secondary)
                )
                .frame(width: 28, height: 28)
                .background(
                    (showVaultPicker || hasVaultItems)
                        ? VibemuxTheme.workingBlue.opacity(0.14)
                        : Color.clear,
                    in: Circle()
                )
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(disabled)
        .help("Insert Nubstack @vault memory or safe secret pointer")
        .accessibilityLabel("Nubstack Vault")

        #if os(macOS)
        button
            .popover(isPresented: $showVaultPicker, arrowEdge: .top) {
                VaultPickerPopover(
                    store: store,
                    initialQuery: vaultPickerQuery,
                    isSheet: false,
                    onSelectItem: { item in
                        store.addPendingVaultItem(item, sessionId: sessionId)
                        draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                        showVaultPicker = false
                        composerFocused = true
                    },
                    onSelectSecret: { secret in
                        store.addPendingVaultSecret(secret, sessionId: sessionId)
                        draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                        showVaultPicker = false
                        composerFocused = true
                    },
                    onDismiss: {
                        showVaultPicker = false
                    }
                )
            }
        #elseif os(iOS)
        button
            .sheet(isPresented: $showVaultPicker) {
                VaultPickerPopover(
                    store: store,
                    initialQuery: vaultPickerQuery,
                    isSheet: true,
                    onSelectItem: { item in
                        store.addPendingVaultItem(item, sessionId: sessionId)
                        draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                        showVaultPicker = false
                        composerFocused = true
                    },
                    onSelectSecret: { secret in
                        store.addPendingVaultSecret(secret, sessionId: sessionId)
                        draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                        showVaultPicker = false
                        composerFocused = true
                    },
                    onDismiss: {
                        showVaultPicker = false
                    }
                )
                .presentationDetents([.medium, .large])
            }
        #else
        button
        #endif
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

    private func submitDraft(mode: SendMode, sessionId: String) {
        let composed = selectedRoute.composePrompt(draft) ?? ""
        let hasAttachments = !store.pendingAttachments(for: sessionId).isEmpty
        let hasVaultAttachments = !store.pendingVaultAttachments(for: sessionId).isEmpty
        guard !composed.isEmpty || hasAttachments || hasVaultAttachments else { return }

        let promptToSend = composed.isEmpty ? (selectedRoute.mentionPrefix ?? "") : composed
        draft = ""
        showVaultPicker = false
        dismissedVaultTrigger = false
        Task {
            await store.sendPrompt(text: promptToSend, mode: mode, sessionId: sessionId)
        }
    }

    // MARK: - Attachment Upload Helpers (macOS Drop / Paste / File Picker & iOS PhotosPicker)

    nonisolated private static func inferMimeType(for filename: String, fallback: String = "image/png") -> String {
        let ext = URL(fileURLWithPath: filename).pathExtension.lowercased()
        switch ext {
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "pdf": return "application/pdf"
        case "txt", "md", "log", "json", "swift", "ts", "tsx", "lua": return "text/plain"
        default: return fallback
        }
    }

    nonisolated private static func detectImageMimeType(from data: Data) -> (mime: String, ext: String) {
        if data.count >= 8, data.prefix(8) == Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
            return ("image/png", "png")
        }
        if data.count >= 3, data[0] == 0xFF, data[1] == 0xD8, data[2] == 0xFF {
            return ("image/jpeg", "jpg")
        }
        if data.count >= 6,
           String(decoding: data.prefix(6), as: UTF8.self).hasPrefix("GIF8")
        {
            return ("image/gif", "gif")
        }
        if data.count >= 12,
           String(decoding: data.prefix(4), as: UTF8.self) == "RIFF",
           String(decoding: data[8 ..< 12], as: UTF8.self) == "WEBP"
        {
            return ("image/webp", "webp")
        }
        return ("image/png", "png")
    }

    #if os(macOS)
    private func chooseAndUploadAttachment(sessionId: String) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.allowedContentTypes = [.png, .jpeg, .webP, .gif, .pdf, .plainText]
        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            uploadLocalFileURL(url, sessionId: sessionId)
        }
    }

    private func pasteImageFromClipboard(sessionId: String) {
        let pb = NSPasteboard.general
        if let pngData = pb.data(forType: .png), !pngData.isEmpty {
            let name = "clipboard-\(Int(Date().timeIntervalSince1970)).png"
            Task { _ = await store.uploadAttachment(sessionId: sessionId, filename: name, mimeType: "image/png", data: pngData) }
            return
        }
        if let tiffData = pb.data(forType: .tiff),
           let rep = NSBitmapImageRep(data: tiffData),
           let pngData = rep.representation(using: .png, properties: [:])
        {
            let name = "clipboard-\(Int(Date().timeIntervalSince1970)).png"
            Task { _ = await store.uploadAttachment(sessionId: sessionId, filename: name, mimeType: "image/png", data: pngData) }
            return
        }
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: nil) as? [URL], !urls.isEmpty {
            for url in urls where url.isFileURL {
                uploadLocalFileURL(url, sessionId: sessionId)
            }
            return
        }
        store.showBanner(.info, "No image or file on clipboard")
    }

    private func uploadLocalFileURL(_ url: URL, sessionId: String) {
        guard let data = try? Data(contentsOf: url), !data.isEmpty else {
            store.showBanner(.error, "Could not read \(url.lastPathComponent)")
            return
        }
        let filename = url.lastPathComponent
        let mime = Self.inferMimeType(for: filename, fallback: Self.detectImageMimeType(from: data).mime)
        Task {
            _ = await store.uploadAttachment(sessionId: sessionId, filename: filename, mimeType: mime, data: data)
        }
    }

    private func handleDroppedProviders(_ providers: [NSItemProvider], sessionId: String) -> Bool {
        var accepted = false
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
                accepted = true
                let storeRef = store
                provider.loadDataRepresentation(forTypeIdentifier: UTType.fileURL.identifier) { data, _ in
                    guard let data,
                          let str = String(data: data, encoding: .utf8),
                          let url = URL(string: str),
                          url.isFileURL,
                          let fileData = try? Data(contentsOf: url),
                          !fileData.isEmpty
                    else { return }
                    let filename = url.lastPathComponent
                    let mime = Self.inferMimeType(for: filename, fallback: Self.detectImageMimeType(from: fileData).mime)
                    Task { @MainActor in
                        _ = await storeRef.uploadAttachment(
                            sessionId: sessionId,
                            filename: filename,
                            mimeType: mime,
                            data: fileData
                        )
                    }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.png.identifier) {
                accepted = true
                let storeRef = store
                provider.loadDataRepresentation(forTypeIdentifier: UTType.png.identifier) { data, _ in
                    guard let data, !data.isEmpty else { return }
                    let name = "screenshot-\(Int(Date().timeIntervalSince1970)).png"
                    Task { @MainActor in
                        _ = await storeRef.uploadAttachment(
                            sessionId: sessionId,
                            filename: name,
                            mimeType: "image/png",
                            data: data
                        )
                    }
                }
            } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                accepted = true
                let storeRef = store
                provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, _ in
                    guard let data, !data.isEmpty else { return }
                    let finalData: Data
                    let mime: String
                    let ext: String
                    if let rep = NSBitmapImageRep(data: data),
                       let png = rep.representation(using: .png, properties: [:])
                    {
                        finalData = png
                        mime = "image/png"
                        ext = "png"
                    } else {
                        let detected = Self.detectImageMimeType(from: data)
                        finalData = data
                        mime = detected.mime
                        ext = detected.ext
                    }
                    let name = "image-\(Int(Date().timeIntervalSince1970)).\(ext)"
                    Task { @MainActor in
                        _ = await storeRef.uploadAttachment(
                            sessionId: sessionId,
                            filename: name,
                            mimeType: mime,
                            data: finalData
                        )
                    }
                }
            }
        }
        return accepted
    }
    #elseif os(iOS)
    private func handleSelectedPhotoItem(_ item: PhotosPickerItem, sessionId: String) async {
        guard let rawData = try? await item.loadTransferable(type: Data.self), !rawData.isEmpty else {
            store.showBanner(.error, "Could not load selected photo")
            return
        }
        let detected = Self.detectImageMimeType(from: rawData)
        let uploadData: Data
        let mime: String
        let ext: String
        // Convert HEIC / unknown formats cleanly to JPEG so daemon allowlist always accepts
        if detected.mime == "image/png" || detected.mime == "image/jpeg" || detected.mime == "image/webp" || detected.mime == "image/gif" {
            let isGenuinePNG = rawData.prefix(8) == Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
            let isGenuineJPG = rawData.count >= 3 && rawData[0] == 0xFF && rawData[1] == 0xD8
            if isGenuinePNG || isGenuineJPG || detected.mime == "image/webp" || detected.mime == "image/gif" {
                uploadData = rawData
                mime = detected.mime
                ext = detected.ext
            } else if let img = UIImage(data: rawData), let jpg = img.jpegData(compressionQuality: 0.88) {
                uploadData = jpg
                mime = "image/jpeg"
                ext = "jpg"
            } else {
                uploadData = rawData
                mime = "image/png"
                ext = "png"
            }
        } else if let img = UIImage(data: rawData), let jpg = img.jpegData(compressionQuality: 0.88) {
            uploadData = jpg
            mime = "image/jpeg"
            ext = "jpg"
        } else {
            uploadData = rawData
            mime = "image/png"
            ext = "png"
        }
        let filename = "iphone-\(Int(Date().timeIntervalSince1970)).\(ext)"
        _ = await store.uploadAttachment(
            sessionId: sessionId,
            filename: filename,
            mimeType: mime,
            data: uploadData
        )
    }
    #endif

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

// MARK: - Structured Collapsible Tool-Call / Turn Card (T3 Code Clean Mode)

public struct CleanCollapsibleCardView: View {
    public let card: AnsiCleanCard
    public let isSearchMatch: Bool
    public let isActiveSearchMatch: Bool
    @Environment(\.colorScheme) private var colorScheme
    @State private var isExpanded: Bool

    public init(
        card: AnsiCleanCard,
        isSearchMatch: Bool = false,
        isActiveSearchMatch: Bool = false
    ) {
        self.card = card
        self.isSearchMatch = isSearchMatch
        self.isActiveSearchMatch = isActiveSearchMatch
        _isExpanded = State(initialValue: card.defaultExpanded || isActiveSearchMatch)
    }

    private var accentColor: Color {
        switch card.kind {
        case .toolCall:
            return VibemuxTheme.cyan
        case .fileEdit:
            return VibemuxTheme.violet
        case .testSummary:
            return card.badge?.lowercased() == "failed" ? VibemuxTheme.rose : VibemuxTheme.emerald
        case .commandOutput:
            return VibemuxTheme.workingBlue
        }
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                PlatformHaptics.lightImpact()
                withAnimation(.spring(response: 0.24, dampingFraction: 0.88)) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundStyle(.secondary)
                        .frame(width: 12)

                    Image(systemName: card.kind.sfSymbol)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(accentColor)

                    Text(card.title)
                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                        .truncationMode(.middle)

                    if let badge = card.badge, !badge.isEmpty {
                        Text(badge)
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(accentColor)
                            .padding(.horizontal, 6.5)
                            .padding(.vertical, 2)
                            .background(accentColor.opacity(0.14), in: Capsule())
                            .fixedSize()
                    }

                    Spacer(minLength: 6)

                    if !isExpanded, let subtitle = card.subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(maxWidth: 260, alignment: .trailing)
                    } else {
                        Text("\(card.lines.count)L")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .fixedSize()
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8.5)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded {
                Divider()
                    .overlay(VibemuxTheme.hairline(for: colorScheme))

                VStack(alignment: .leading, spacing: 3) {
                    ForEach(card.lines) { line in
                        Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                            .lineSpacing(4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                }
                .padding(.horizontal, 13)
                .padding(.vertical, 10)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(
                    isActiveSearchMatch
                        ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.16 : 0.14)
                        : VibemuxTheme.subtleFill(for: colorScheme)
                )
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(
                    isActiveSearchMatch
                        ? VibemuxTheme.amber.opacity(0.85)
                        : (isSearchMatch
                            ? VibemuxTheme.amber.opacity(0.42)
                            : (isExpanded
                                ? accentColor.opacity(colorScheme == .dark ? 0.28 : 0.24)
                                : VibemuxTheme.hairline(for: colorScheme))),
                    lineWidth: isActiveSearchMatch ? 1.5 : (isSearchMatch ? 1.1 : 0.75)
                )
                .allowsHitTesting(false)
        )
        .onChange(of: isActiveSearchMatch) { _, active in
            if active && !isExpanded {
                isExpanded = true
            }
        }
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
