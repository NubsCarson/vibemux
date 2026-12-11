import AVFoundation
import AVKit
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

    /// Resolves selectable harnesses for a registered mesh node (supporting multi-Mac same-harness routing).
    public static func selectableHarnesses(for node: NodeRecord) -> [HarnessId] {
        let source = node.allowedCapabilities ?? node.capabilities
        var result: [HarnessId] = []
        for raw in source {
            let normalized = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let mapped: HarnessId? = switch normalized {
            case "claude": .claude
            case "codex": .codex
            case "opencode": .opencode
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

// MARK: - Lightweight Bounded LRU Cache for ANSI Clean/Raw Parsing (Zero Per-Keystroke Re-Parse)

@MainActor
private final class TerminalOutputParseCache {
    static let shared = TerminalOutputParseCache()

    private struct CacheKey: Hashable {
        let sessionId: String
        let bufferEpoch: Int
        let utf8Count: Int
        let isDark: Bool
        let fontSizeTenths: Int
    }

    private struct CleanEntry {
        let rawText: String
        let items: [AnsiCleanItem]
        var lastUsedTick: UInt64
    }

    private struct RawEntry {
        let rawText: String
        let lines: [AnsiTerminalLine]
        var lastUsedTick: UInt64
    }

    private static let maxEntries = 16
    private var tick: UInt64 = 0
    private var cleanCache: [CacheKey: CleanEntry] = [:]
    private var rawCache: [CacheKey: RawEntry] = [:]

    func cleanItems(
        sessionId: String,
        bufferEpoch: Int,
        rawText: String,
        colorScheme: ColorScheme,
        fontSize: CGFloat
    ) -> [AnsiCleanItem] {
        guard !rawText.isEmpty else { return [] }
        let key = CacheKey(
            sessionId: sessionId,
            bufferEpoch: bufferEpoch,
            utf8Count: rawText.utf8.count,
            isDark: colorScheme == .dark,
            fontSizeTenths: Int((fontSize * 10).rounded())
        )
        tick &+= 1
        if var cached = cleanCache[key], cached.rawText == rawText {
            cached.lastUsedTick = tick
            cleanCache[key] = cached
            return cached.items
        }
        let palette = AnsiTerminalPalette.palette(for: colorScheme)
        let parsed = AnsiParser.parseCleanItems(rawText, palette: palette, fontSize: fontSize)
        cleanCache[key] = CleanEntry(rawText: rawText, items: parsed, lastUsedTick: tick)
        if cleanCache.count > Self.maxEntries,
           let oldest = cleanCache.min(by: { $0.value.lastUsedTick < $1.value.lastUsedTick })?.key
        {
            cleanCache.removeValue(forKey: oldest)
        }
        return parsed
    }

    func rawLines(
        sessionId: String,
        bufferEpoch: Int,
        rawText: String,
        colorScheme: ColorScheme,
        fontSize: CGFloat
    ) -> [AnsiTerminalLine] {
        guard !rawText.isEmpty else { return [] }
        let key = CacheKey(
            sessionId: sessionId,
            bufferEpoch: bufferEpoch,
            utf8Count: rawText.utf8.count,
            isDark: colorScheme == .dark,
            fontSizeTenths: Int((fontSize * 10).rounded())
        )
        tick &+= 1
        if var cached = rawCache[key], cached.rawText == rawText {
            cached.lastUsedTick = tick
            rawCache[key] = cached
            return cached.lines
        }
        let palette = AnsiTerminalPalette.palette(for: colorScheme)
        let parsed = AnsiParser.parseLines(rawText, palette: palette, fontSize: fontSize)
        rawCache[key] = RawEntry(rawText: rawText, lines: parsed, lastUsedTick: tick)
        if rawCache.count > Self.maxEntries,
           let oldest = rawCache.min(by: { $0.value.lastUsedTick < $1.value.lastUsedTick })?.key
        {
            rawCache.removeValue(forKey: oldest)
        }
        return parsed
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
    public let onOpenDiff: ((String?) -> Void)?
    @Environment(\.colorScheme) private var colorScheme

    @State private var draft: String
    @State private var selectedRoute: ComposerRoute = .direct
    @State private var showRoutePicker = false
    @State private var isRoutePillHovered = false
    @State private var hoveredPopoverRoute: ComposerRoute?
    @State private var showProviderSwapPopover = false
    @State private var showReasoningPopover = false
    @State private var customModelDraft = ""
    @State private var isSwitchingProvider = false
    @State private var isInterruptingTurn = false
    @State private var showAttachPopover = false
    @State private var hoveredAttachAction: String?
    @State private var showPaneSessionPopover = false
    @State private var isPaneSessionHovered = false
    @State private var hoveredPaneSessionId: String?
    @State private var autoFollow = true
    @State private var dictatePulse = false
    @State private var isDropTargeted = false
    @State private var findQuery = ""
    @State private var activeMatchIndex = 0
    @State private var showVaultPicker = false
    @State private var vaultPickerQuery = ""
    @State private var dismissedVaultTrigger = false
    @State private var lightboxAttachment: AttachmentRecord?
    @State private var composerContainerWidth: CGFloat = 0
    @State private var workspaceViewportSize: CGSize = .zero
    #if os(iOS)
    @State private var rawWatchZoomScale: CGFloat = 1.0
    @State private var rawWatchGestureMagnification: CGFloat = 1.0
    @State private var selectedPhotoItem: PhotosPickerItem?
    @State private var showPhotoPicker = false
    @State private var showFileImporter = false
    #endif
    @FocusState private var composerFocused: Bool

    public init(
        store: VibemuxStore,
        showInlineHeader: Bool = false,
        initialDraft: String = "",
        paneId: UUID? = nil,
        paneSessionId: String? = nil,
        paneTerminalMode: TerminalRenderMode? = nil,
        isActivePane: Bool = true,
        onOpenDiff: ((String?) -> Void)? = nil
    ) {
        self.store = store
        self.showInlineHeader = showInlineHeader
        self.paneId = paneId
        self.paneSessionId = paneSessionId
        self.paneTerminalMode = paneTerminalMode
        self.isActivePane = isActivePane
        self.onOpenDiff = onOpenDiff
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
                            ? (colorScheme == .dark ? Color.white.opacity(0.22) : Color.black.opacity(0.18))
                            : VibemuxTheme.hairline(for: colorScheme),
                        lineWidth: isActivePane ? 1.25 : 0.75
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
        .task(id: resolvedSession?.id) {
            if let sid = resolvedSession?.id {
                await store.refreshSessionAttachments(sessionId: sid)
                if resolvedSession?.isCoordinator != true {
                    _ = await store.refreshSessionResumeStatus(sessionId: sid, silent: true)
                    _ = await store.refreshDevServers(sessionId: sid, silent: true)
                }
            }
        }
        .sheet(item: $lightboxAttachment) { attachment in
            AttachmentLightboxSheet(store: store, attachment: attachment)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
        #if os(iOS)
        .photosPicker(
            isPresented: $showPhotoPicker,
            selection: $selectedPhotoItem,
            matching: .any(of: [.images, .videos]),
            photoLibrary: .shared()
        )
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: Self.supportedAttachmentTypes,
            allowsMultipleSelection: true
        ) { result in
            guard let sessionId = resolvedSession?.id else { return }
            switch result {
            case .success(let urls):
                for url in urls {
                    uploadSecurityScopedFileURL(url, sessionId: sessionId)
                }
            case .failure(let error):
                store.showBanner(.error, error.localizedDescription)
            }
        }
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

        return HStack(alignment: .center, spacing: 8) {
            Circle()
                .fill(isActivePane ? VibemuxTheme.primaryInk(for: colorScheme).opacity(0.82) : VibemuxTheme.slate.opacity(0.38))
                .frame(width: 6, height: 6)

            Button {
                PlatformHaptics.lightImpact()
                showPaneSessionPopover.toggle()
            } label: {
                HStack(alignment: .center, spacing: 5) {
                    StatusDotView(status: status, size: 5)
                    Text(sessionLabel)
                        .font(.system(size: 11.5, weight: isActivePane ? .semibold : .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .layoutPriority(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 8.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }
                .padding(.horizontal, 6)
                .frame(height: 24)
                .background(
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .fill(isPaneSessionHovered ? Color.primary.opacity(0.08) : .clear)
                )
                .contentShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .buttonStyle(.plain)
            .focusEffectDisabled()
            .layoutPriority(1)
            #if os(macOS)
            .onHover { hovering in
                withAnimation(VibemuxMotion.controlSpring) {
                    isPaneSessionHovered = hovering
                }
            }
            #endif
            .popover(isPresented: $showPaneSessionPopover, arrowEdge: .bottom) {
                splitPaneSessionPopoverContent(paneId: paneId, currentSession: session)
                    .preferredColorScheme(store.appAppearance.colorScheme)
            }

            Spacer(minLength: 4)

            VibemuxGlassSegmentedControl(
                options: TerminalRenderMode.allCases,
                selection: Binding(
                    get: { resolvedTerminalMode },
                    set: { next in
                        store.focusPane(paneId)
                        updateTerminalMode(next)
                    }
                ),
                size: .compact
            ) { mode in
                mode.rawValue
            }

            VibemuxGlassIconButton(
                systemImage: "xmark",
                size: 22,
                iconSize: 9.5,
                accessibilityLabel: "Close Pane"
            ) {
                _ = store.closePane(paneId)
            }
            .help("Close Pane (⇧⌘W)")
        }
        .padding(.horizontal, 10)
        .frame(height: 34)
        .background(
            isActivePane
                ? VibemuxTheme.elevatedSurface(for: colorScheme)
                : VibemuxTheme.canvasBackground(for: colorScheme)
        )
    }

    private func splitPaneSessionPopoverContent(paneId: UUID, currentSession: SessionRecord) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 3) {
                Text("ASSIGN PANE SESSION")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.bottom, 2)

                if let coord = store.coordinatorSession {
                    splitPaneSessionRow(
                        id: coord.id,
                        title: "Vibe Coordinator",
                        detail: store.coordinatorBrainBadge,
                        symbol: "command",
                        isSelected: coord.id == currentSession.id
                    ) {
                        store.assignSession(coord.id, toPane: paneId)
                        store.focusPane(paneId)
                        showPaneSessionPopover = false
                    }

                    Divider()
                        .opacity(0.32)
                        .padding(.vertical, 3)
                }

                ForEach(store.orderedVisibleSessions) { candidate in
                    let pName = store.displayTitle(for: candidate)
                    let title = candidate.isRoot
                        ? pName
                        : "\(pName) · \(candidate.branch.isEmpty ? candidate.id : candidate.branch)"
                    splitPaneSessionRow(
                        id: candidate.id,
                        title: title,
                        detail: candidate.harness.displayName,
                        symbol: candidate.isRoot ? "folder" : "terminal",
                        isSelected: candidate.id == currentSession.id
                    ) {
                        store.assignSession(candidate.id, toPane: paneId)
                        store.focusPane(paneId)
                        showPaneSessionPopover = false
                    }
                }
            }
            .padding(8)
        }
        .frame(width: 276)
        .frame(maxHeight: 340)
    }

    private func splitPaneSessionRow(
        id: String,
        title: String,
        detail: String,
        symbol: String,
        isSelected: Bool,
        action: @escaping () -> Void
    ) -> some View {
        let isHovered = hoveredPaneSessionId == id
        return Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(isSelected ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 15)

                Text(title)
                    .font(.system(size: 12, weight: isSelected ? .semibold : .regular))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Spacer(minLength: 6)

                Text(detail)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .lineLimit(1)

                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .opacity(isSelected ? 1 : 0)
                    .frame(width: 12)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(
                        isSelected
                            ? VibemuxTheme.selectionFill(for: colorScheme)
                            : (isHovered ? Color.primary.opacity(0.07) : .clear)
                    )
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
        #if os(macOS)
        .onHover { hovering in
            hoveredPaneSessionId = hovering ? id : (hoveredPaneSessionId == id ? nil : hoveredPaneSessionId)
        }
        #endif
    }

    // MARK: - Active Session Canvas

    private func sessionWorkspace(_ session: SessionRecord) -> some View {
        let project = store.projects.first(where: { $0.id == session.projectId })
        let status = store.effectiveStatus(for: session)
        let oscState = store.effectiveOscState(for: session)
        let oscMessage = store.effectiveOscMessage(for: session)
        let rawText = store.effectiveText(for: session)
        let bufferEpoch = store.sessionBufferEpochs[session.id] ?? 0
        let attachments = store.pendingAttachments(for: session.id)
        let vaultAttachments = store.pendingVaultAttachments(for: session.id)
        let queueClearance: CGFloat = session.queuedPrompts.isEmpty
            ? 0
            : CGFloat(min(session.queuedPrompts.count, 3)) * 38 + 14
        let attachmentClearance: CGFloat = (attachments.isEmpty && vaultAttachments.isEmpty && !store.isUploadingAttachment) ? 0 : 56
        let hasStructuredControls = !session.isCoordinator && !session.archived && (session.isStructuredMode || session.harness.supportsStructuredMode)
        let structuredStripClearance: CGFloat = hasStructuredControls ? 38 : 0
        let baseClearance: CGFloat = 124 + queueClearance + attachmentClearance + structuredStripClearance
        #if os(macOS)
        let voiceOverlayClearance: CGFloat = (isActivePane && store.voice.isLiveVoiceActive) ? 164 : 0
        #else
        let voiceOverlayClearance: CGFloat = 0
        #endif
        let composerClearance: CGFloat = baseClearance + voiceOverlayClearance
        let isFindVisible = isActivePane && store.showInChatFind
        let hasFindQuery = isFindVisible && !findQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let cleanItems = resolvedTerminalMode == .clean
            ? TerminalOutputParseCache.shared.cleanItems(
                sessionId: session.id,
                bufferEpoch: bufferEpoch,
                rawText: rawText,
                colorScheme: colorScheme,
                fontSize: 13
            )
            : []
        let needsRawLines = resolvedTerminalMode == .raw || (resolvedTerminalMode == .terminal && hasFindQuery)
        let rawLines = needsRawLines
            ? TerminalOutputParseCache.shared.rawLines(
                sessionId: session.id,
                bufferEpoch: bufferEpoch,
                rawText: rawText,
                colorScheme: colorScheme,
                fontSize: 12.5
            )
            : []
        let findMatches = hasFindQuery
            ? computeFindMatches(
                mode: resolvedTerminalMode,
                cleanItems: cleanItems,
                rawLines: rawLines
            )
            : []
        let activeMatchTargetId: String? = {
            guard isFindVisible, !findMatches.isEmpty else { return nil }
            let clamped = min(max(activeMatchIndex, 0), findMatches.count - 1)
            return findMatches[clamped].targetId
        }()
        let matchedTargetIds = isFindVisible ? Set(findMatches.map(\.targetId)) : Set<String>()
        let configuredTerminalFontSize: CGFloat = {
            let rawSize = CGFloat(store.daemonConfig?.config.terminal.fontSize ?? 13)
            return rawSize >= 9 && rawSize <= 32 ? rawSize : 13
        }()

        return VStack(spacing: 0) {
            if session.isCoordinator {
                coordinatorHeaderStrip(status: status)
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }

            sessionControlBannerBar(for: session)

            SessionUtilityStripView(store: store, session: session)

            if !session.isCoordinator {
                SessionResumeStatusStrip(store: store, sessionId: session.id)
            }

            let sessionApprovals = store.agentPendingApprovals(for: session.id)
            if !sessionApprovals.isEmpty {
                VStack(spacing: 8) {
                    ForEach(sessionApprovals) { approval in
                        InlineApprovalCardView(store: store, approval: approval, compact: true)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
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

            let control = store.controlState(for: session.id)
            let isWatchMode = store.isWatchMode(for: session.id)

            ZStack {
                if resolvedTerminalMode == .terminal {
                    InteractiveTerminalView(
                        sessionId: session.id,
                        bufferEpoch: bufferEpoch,
                        fullText: rawText,
                        fontSize: configuredTerminalFontSize,
                        isFocusedPane: isActivePane,
                        isReadOnlyWatchMode: isWatchMode,
                        hostCols: control?.hostCols ?? 120,
                        hostRows: control?.hostRows ?? 36,
                        enginePreference: store.terminalEnginePreference,
                        daemonBaseURL: store.config.baseURL,
                        daemonBearerToken: store.config.bearerToken,
                        onSendRaw: { raw in
                            store.sendRawInput(sessionId: session.id, text: raw)
                        },
                        onResize: { cols, rows in
                            store.scheduleResize(sessionId: session.id, cols: cols, rows: rows)
                        },
                        onRequestTakeOver: {
                            triggerTakeOver(for: session)
                        }
                    )
                    .overlay(alignment: .top) {
                        if status == .blocked || oscState == .blocked || status == .working || oscState == .working {
                            floatingOscStatusCapsule(
                                sessionId: session.id,
                                status: status,
                                oscState: oscState,
                                message: oscMessage,
                                isWatchMode: isWatchMode
                            )
                            .padding(.top, 10)
                            .padding(.horizontal, 16)
                            .transition(.move(edge: .top).combined(with: .opacity))
                        }
                    }
                } else {
                    let useStructuredTimeline = session.isStructuredMode && resolvedTerminalMode == .clean
                    let isFloatingBadgeVisible = status == .blocked || oscState == .blocked || status == .working || oscState == .working
                    let topClearance: CGFloat = isFloatingBadgeVisible ? 54 : 18

                    Group {
                        if useStructuredTimeline {
                            StructuredTimelineView(
                                store: store,
                                session: session,
                                topClearance: topClearance,
                                composerClearance: isWatchMode ? 96 : composerClearance,
                                onOpenDiff: { _ in
                                    if let onOpenDiff {
                                        onOpenDiff(nil)
                                    } else {
                                        if !store.showDiffInspector {
                                            store.toggleDiffInspector()
                                        } else {
                                            Task { await store.loadDiffAndCheckpoints() }
                                        }
                                    }
                                },
                                onRevisePlan: { _ in
                                    Task {
                                        _ = await store.setSessionInteractionMode(sessionId: session.id, mode: .plan)
                                        composerFocused = true
                                    }
                                }
                            )
                        } else {
                            outputStreamView(
                                session: session,
                                rawText: rawText,
                                cleanItems: cleanItems,
                                rawLines: rawLines,
                                matchedTargetIds: matchedTargetIds,
                                activeMatchTargetId: activeMatchTargetId,
                                composerClearance: isWatchMode ? 96 : composerClearance
                            )
                        }
                    }
                    .overlay(alignment: .top) {
                        if status == .blocked || oscState == .blocked || status == .working || oscState == .working {
                            floatingOscStatusCapsule(
                                sessionId: session.id,
                                status: status,
                                oscState: oscState,
                                message: oscMessage,
                                isWatchMode: isWatchMode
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
                        if isWatchMode {
                            watchModeFooterCapsule(for: session)
                                .padding(.horizontal, 16)
                                .padding(.bottom, 16)
                        } else {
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
            .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                workspaceViewportSize = size
            }
        }
        .animation(VibemuxMotion.panelSpring, value: isFindVisible)
        .animation(VibemuxMotion.panelSpring, value: status)
        .animation(VibemuxMotion.panelSpring, value: oscState)
        .animation(VibemuxMotion.panelSpring, value: store.voice.isLiveVoiceActive)
        .onChange(of: store.composerFocusTrigger) { _, _ in
            if isActivePane {
                composerFocused = true
            }
        }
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
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
        #endif
    }

    // MARK: - Vibe Coordinator Header Strip (Obsidian Monochrome + Single-Line Metadata)

    private func coordinatorHeaderStrip(status: SessionDisplayStatus) -> some View {
        let ctx = store.coordinatorContextSummary
        let metadataText: String = {
            var parts: [String] = [
                "\(ctx.projects) repo\(ctx.projects == 1 ? "" : "s")",
                "\(ctx.onlineNodes) online",
            ]
            if ctx.sshHosts > 0 {
                parts.append("\(ctx.sshHosts) SSH")
            }
            if ctx.discoveredChats > 0 {
                parts.append("\(ctx.discoveredChats) chats")
            }
            return parts.joined(separator: " · ")
        }()

        return HStack(alignment: .center, spacing: 10) {
            HStack(spacing: 9) {
                Image(systemName: "command")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .frame(width: 20)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text("Vibe Coordinator")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                        StatusDotView(status: status, size: 5.5)
                        Text(store.coordinatorBrainBadge)
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                    }

                    HStack(spacing: 5) {
                        Text(metadataText)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)

                        Text("·")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

                        Text(ctx.posture.displayName)
                            .font(.system(size: 11, weight: ctx.posture == .autonomous ? .semibold : .regular, design: .monospaced))
                            .foregroundStyle(
                                ctx.posture == .autonomous
                                    ? VibemuxTheme.amber
                                    : VibemuxTheme.secondaryInk(for: colorScheme)
                            )
                            .lineLimit(1)
                    }
                }
            }

            Spacer(minLength: 8)

            // Calm Obsidian Monochrome Auto | Claude | Codex Brain Switcher
            HStack(spacing: 6) {
                if store.isUpdatingCoordinatorBrain {
                    ProgressView()
                        .controlSize(.mini)
                }
                VibemuxGlassSegmentedControl(
                    options: CoordinatorBrain.allCases,
                    selection: Binding(
                        get: { store.coordinatorBrain },
                        set: { brain in
                            guard brain != store.coordinatorBrain else { return }
                            Task { _ = await store.setCoordinatorBrain(brain) }
                        }
                    ),
                    size: .compact
                ) { brain in
                    brain.displayName
                }
                .disabled(store.isUpdatingCoordinatorBrain)
            }
            .fixedSize()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.88))
    }

    // MARK: - Multi-Client PTY Control Banner (iOS Watch/Controlling & macOS Reclaim)

    private func triggerTakeOver(for session: SessionRecord) {
        let fontSize = Double(store.daemonConfig?.config.terminal.fontSize ?? 13)
        let width = workspaceViewportSize.width > 40 ? Double(workspaceViewportSize.width) : 390.0
        let height = workspaceViewportSize.height > 80 ? Double(workspaceViewportSize.height) : 520.0
        let dims = TerminalDimensionsCalculator.compute(width: width, height: height, fontSize: fontSize)
        Task {
            _ = await store.takeOverSessionControl(
                sessionId: session.id,
                cols: dims.cols,
                rows: dims.rows
            )
        }
    }

    @ViewBuilder
    private func sessionControlBannerBar(for session: SessionRecord) -> some View {
        let control = store.controlState(for: session.id)
        let isUpdating = store.isUpdatingControlSessionIds.contains(session.id)

        if store.requiresExplicitControlLease {
            let isControlling = store.isControllingSession(session.id)
            let hostCols = control?.hostCols ?? 120
            let hostRows = control?.hostRows ?? 36
            let activeCols = control?.activeCols ?? hostCols
            let activeRows = control?.activeRows ?? hostRows

            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(isControlling ? VibemuxTheme.emerald : VibemuxTheme.slate)
                        .frame(width: 6, height: 6)

                    if isControlling {
                        Text("Controlling · \(activeCols)×\(activeRows)")
                            .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                    } else {
                        Text("Watching · Mac \(hostCols)×\(hostRows)")
                            .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                    }

                    Spacer(minLength: 6)

                    if isControlling {
                        Button {
                            PlatformHaptics.lightImpact()
                            Task { _ = await store.releaseSessionControl(sessionId: session.id) }
                        } label: {
                            HStack(spacing: 4) {
                                if isUpdating {
                                    ProgressView().controlSize(.mini)
                                }
                                Text("Release Control")
                                    .lineLimit(1)
                            }
                        }
                        .vibemuxPillButton(prominent: false, compact: true)
                        .disabled(isUpdating)
                        .fixedSize()
                    } else {
                        Button {
                            PlatformHaptics.lightImpact()
                            triggerTakeOver(for: session)
                        } label: {
                            HStack(spacing: 4) {
                                if isUpdating {
                                    ProgressView().controlSize(.mini)
                                }
                                Text("Take Over")
                                    .lineLimit(1)
                            }
                        }
                        .vibemuxPillButton(prominent: true, compact: true)
                        .disabled(isUpdating || session.archived)
                        .fixedSize()
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.92))

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }
        } else if let control, store.isRemoteControlling(session.id) {
            let label = control.controllerLabel?.trimmingCharacters(in: .whitespacesAndNewlines)
            let deviceTitle = (label?.isEmpty == false ? label! : (control.controllerKind == .web ? "Web" : "iPhone"))
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 6, height: 6)

                    Text("Controlled by \(deviceTitle) (\(control.activeCols)×\(control.activeRows))")
                        .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Spacer(minLength: 8)

                    Button {
                        PlatformHaptics.lightImpact()
                        Task { _ = await store.reclaimSessionControl(sessionId: session.id) }
                    } label: {
                        HStack(spacing: 5) {
                            if isUpdating {
                                ProgressView().controlSize(.mini)
                            }
                            Text("Reclaim Control")
                                .lineLimit(1)
                        }
                    }
                    .vibemuxPillButton(prominent: true, compact: true)
                    .disabled(isUpdating)
                    .fixedSize()
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 7)
                .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.94))

                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            }
        }
    }

    private func watchModeFooterCapsule(for session: SessionRecord) -> some View {
        let isUpdating = store.isUpdatingControlSessionIds.contains(session.id)
        return HStack(spacing: 10) {
            Image(systemName: "eye")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

            Text("Watch mode — tap Take Over to type")
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .lineLimit(1)

            Spacer(minLength: 6)

            Button {
                PlatformHaptics.lightImpact()
                triggerTakeOver(for: session)
            } label: {
                HStack(spacing: 4) {
                    if isUpdating {
                        ProgressView().controlSize(.mini)
                    }
                    Text("Take Over")
                        .lineLimit(1)
                }
            }
            .vibemuxPillButton(prominent: true, compact: true)
            .disabled(isUpdating || session.archived)
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.36 : 0.10), radius: 16, y: 6)
        .frame(maxWidth: 780)
    }

    // MARK: - Floating Translucent OSC 7501 Status Capsule (Blocked / Working ONLY)

    private func floatingOscStatusCapsule(
        sessionId: String,
        status: SessionDisplayStatus,
        oscState: Osc7501State,
        message: String,
        isWatchMode: Bool = false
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

                if isBlocked && !isWatchMode {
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
                #if os(iOS)
                let isRawWatchPan = resolvedTerminalMode == .raw && store.isWatchMode(for: session.id)
                let scrollAxes: Axis.Set = isRawWatchPan ? [.horizontal, .vertical] : .vertical
                let hostCols = store.controlState(for: session.id)?.hostCols ?? 120
                let rawCanvasWidth = max(CGFloat(hostCols) * 7.6 + 72, max(workspaceViewportSize.width, 360))
                let rawScale = min(max(rawWatchZoomScale * rawWatchGestureMagnification, 0.55), 2.0)
                let rawFitScale: CGFloat = {
                    guard workspaceViewportSize.width > 40, rawCanvasWidth > 0 else { return 0.65 }
                    return min(max(workspaceViewportSize.width / rawCanvasWidth, 0.55), 1.0)
                }()
                let rawIsFitted = abs(rawScale - rawFitScale) < 0.04 && rawFitScale < 0.96
                #else
                let scrollAxes: Axis.Set = .vertical
                #endif

                ScrollView(scrollAxes) {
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
                            #if os(iOS)
                            if isRawWatchPan {
                                rawLinesCanvas(
                                    lines: rawLines,
                                    matchedTargetIds: matchedTargetIds,
                                    activeMatchTargetId: activeMatchTargetId,
                                    topClearance: topClearance,
                                    composerClearance: composerClearance
                                )
                                .frame(minWidth: rawCanvasWidth, alignment: .leading)
                                .scaleEffect(rawScale, anchor: .topLeading)
                            } else {
                                rawLinesCanvas(
                                    lines: rawLines,
                                    matchedTargetIds: matchedTargetIds,
                                    activeMatchTargetId: activeMatchTargetId,
                                    topClearance: topClearance,
                                    composerClearance: composerClearance
                                )
                            }
                            #else
                            rawLinesCanvas(
                                lines: rawLines,
                                matchedTargetIds: matchedTargetIds,
                                activeMatchTargetId: activeMatchTargetId,
                                topClearance: topClearance,
                                composerClearance: composerClearance
                            )
                            #endif
                        }
                    }
                }
                #if os(iOS)
                .simultaneousGesture(
                    MagnifyGesture()
                        .onChanged { value in
                            guard isRawWatchPan else { return }
                            rawWatchGestureMagnification = value.magnification
                        }
                        .onEnded { value in
                            guard isRawWatchPan else { return }
                            rawWatchZoomScale = min(max(rawWatchZoomScale * value.magnification, 0.55), 2.0)
                            rawWatchGestureMagnification = 1.0
                        }
                )
                .overlay(alignment: .topTrailing) {
                    if isRawWatchPan {
                        HStack(spacing: 4) {
                            Button {
                                PlatformHaptics.lightImpact()
                                withAnimation(VibemuxMotion.controlSpring) {
                                    rawWatchZoomScale = rawIsFitted ? 1.0 : rawFitScale
                                    rawWatchGestureMagnification = 1.0
                                }
                            } label: {
                                Text(rawIsFitted ? "100%" : "Fit")
                                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                            }
                            .buttonStyle(.plain)

                            Text("\(Int((rawScale * 100).rounded()))%")
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .padding(.trailing, 8)
                        }
                        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                        .padding(.top, 10)
                        .padding(.trailing, 12)
                    }
                }
                #endif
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
                    .padding(.bottom, max(80, composerClearance - 24))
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
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme).opacity(0.88))
                    Text(
                        session.isCoordinator
                            ? "Ask across all workspaces, SSH machines, and local chats — or @mention any harness or remote node."
                            : "Send a prompt below or @mention a harness or remote node."
                    )
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    if !rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button("Inspect raw shell output") {
                            updateTerminalMode(.raw)
                        }
                        .font(.system(size: 12, weight: .medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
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
                        cleanBlockRow(block, sessionId: session.id)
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

    private static func linesNeedHorizontalScroll(_ lines: [AnsiTerminalLine], wideThreshold: Int = 104) -> Bool {
        var pipeRows = 0
        for line in lines {
            let text = line.plainText
            if text.contains(where: { "┌┬┐├┼┤└┴┘╔╦╗╠╬╣╚╩╝│║".contains($0) }) {
                return true
            }
            let trimmed = text.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("|") && trimmed.filter({ $0 == "|" }).count >= 2 {
                pipeRows += 1
                if pipeRows >= 2 { return true }
            }
            if text.count >= wideThreshold && !text.contains(" ") {
                return true
            }
        }
        return false
    }

    @ViewBuilder
    private func cleanBlockRow(_ block: AnsiCleanBlock, sessionId: String) -> some View {
        let joinedText = block.lines.map(\.plainText).joined(separator: "\n")
        let inlineAttachments = AttachmentReferenceParser.resolveAttachments(
            from: joinedText,
            available: store.sessionAttachments(for: sessionId)
        )
        let strippedInlineText = inlineAttachments.isEmpty
            ? nil
            : AttachmentReferenceParser.strippingReferences(from: joinedText)

        switch block.kind {
        case .command:
            VStack(alignment: .leading, spacing: 8) {
                if inlineAttachments.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        if let line = block.lines.first {
                            Text(line.attributed)
                                .font(.system(size: 13, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(
                        VibemuxTheme.cardSurface(for: colorScheme),
                        in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            .allowsHitTesting(false)
                    )
                } else {
                    if let remaining = strippedInlineText, !remaining.isEmpty {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            Text(remaining)
                                .font(.system(size: 13, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(
                            VibemuxTheme.cardSurface(for: colorScheme),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                .allowsHitTesting(false)
                        )
                    }
                    inlineAttachmentStrip(inlineAttachments)
                }
            }

        case .statusSuccess, .statusWarning, .statusError:
            let accent: Color = switch block.kind {
            case .statusSuccess: VibemuxTheme.emerald
            case .statusWarning: VibemuxTheme.amber
            case .statusError: VibemuxTheme.rose
            default: VibemuxTheme.secondaryInk(for: colorScheme)
            }
            HStack(alignment: .top, spacing: 10) {
                Capsule()
                    .fill(accent)
                    .frame(width: 2.5)
                    .padding(.vertical, 2)

                VStack(alignment: .leading, spacing: 4) {
                    ForEach(block.lines) { line in
                        Text(line.attributed)
                            .font(.system(size: 13, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineSpacing(4)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                }
            }
            .padding(.vertical, 2)

        case .output:
            VStack(alignment: .leading, spacing: 6) {
                if inlineAttachments.isEmpty {
                    if Self.linesNeedHorizontalScroll(block.lines) {
                        ScrollView(.horizontal, showsIndicators: false) {
                            VStack(alignment: .leading, spacing: 3) {
                                ForEach(block.lines) { line in
                                    Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                                        .font(.system(size: 12.5, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        .lineSpacing(3.5)
                                        .fixedSize(horizontal: true, vertical: false)
                                        .textSelection(.enabled)
                                }
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                        }
                        .background(
                            VibemuxTheme.cardSurface(for: colorScheme),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                .allowsHitTesting(false)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    } else {
                        VStack(alignment: .leading, spacing: 3.5) {
                            ForEach(block.lines) { line in
                                Text(line.attributed)
                                    .font(.system(size: 13, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineSpacing(4)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .textSelection(.enabled)
                            }
                        }
                    }
                } else {
                    if let remaining = strippedInlineText, !remaining.isEmpty {
                        Text(remaining)
                            .font(.system(size: 13))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineSpacing(4)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                    inlineAttachmentStrip(inlineAttachments)
                }
            }
        }
    }

    private func inlineAttachmentStrip(_ attachments: [AttachmentRecord]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(attachments) { att in
                    InlineAttachmentCardView(store: store, attachment: att) {
                        PlatformHaptics.lightImpact()
                        lightboxAttachment = att
                    }
                }
            }
            .padding(.vertical, 2)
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
                    .font(.system(size: 12.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.top, 24)
                    .padding(.horizontal, 20)
            } else {
                ForEach(lines) { line in
                    let rowId = "raw-\(line.id)"
                    let isMatch = matchedTargetIds.contains(rowId)
                    let isActive = activeMatchTargetId == rowId
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(line.lineNumber)")
                            .font(.system(size: 10.5, design: .monospaced).monospacedDigit())
                            .foregroundStyle(isActive ? VibemuxTheme.amber : VibemuxTheme.tertiaryInk(for: colorScheme))
                            .frame(width: 38, alignment: .trailing)
                            .accessibilityHidden(true)

                        Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineSpacing(3.5)
                            .fixedSize(horizontal: false, vertical: true)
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

                // Pending uploaded attachment thumbnails/cards + Nubstack @vault memory & zero-leak secret pointer chips
                if !attachments.isEmpty || !vaultAttachments.isEmpty || store.isUploadingAttachment {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(vaultAttachments) { entry in
                                HStack(spacing: 6) {
                                    Image(systemName: entry.isSecret ? "lock.shield.fill" : "cube.transparent")
                                        .font(.system(size: 10.5, weight: .semibold))
                                        .foregroundStyle(entry.isSecret ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                                    Text(entry.chipTitle)
                                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        .lineLimit(1)
                                    Button {
                                        PlatformHaptics.lightImpact()
                                        store.removePendingVaultAttachment(id: entry.id, sessionId: session.id)
                                    } label: {
                                        Image(systemName: "xmark.circle.fill")
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    }
                                    .buttonStyle(.plain)
                                    .help(entry.isSecret ? "Remove secret pointer" : "Remove vault context")
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                            }

                            ForEach(attachments) { att in
                                ComposerAttachmentChipView(
                                    store: store,
                                    attachment: att,
                                    onTapPreview: {
                                        PlatformHaptics.lightImpact()
                                        lightboxAttachment = att
                                    },
                                    onRemove: {
                                        PlatformHaptics.lightImpact()
                                        store.removePendingAttachment(id: att.id, sessionId: session.id)
                                    }
                                )
                            }

                            if store.isUploadingAttachment {
                                HStack(spacing: 6) {
                                    ProgressView().controlSize(.mini)
                                    Text("Uploading…")
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(.secondary)
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
                            }
                        }
                        .padding(.vertical, 2)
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
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                                Text("·")
                                    .foregroundStyle(.tertiary)

                                Text(queued.text)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme).opacity(0.86))
                                    .lineLimit(1)
                                    .truncationMode(.tail)

                                Spacer(minLength: 6)

                                Button("Steer") {
                                    PlatformHaptics.lightImpact()
                                    Task { await store.steerQueuedPrompt(queued.id, sessionId: session.id) }
                                }
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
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

                // Compact T3-grade Structured Mode / Plan Mode / Provider Hot-Swap / Reasoning Effort / Interrupt Strip
                if !session.isCoordinator && !session.archived && (session.isStructuredMode || session.harness.supportsStructuredMode) {
                    structuredComposerControlStrip(session: session)
                }

                // Main floating smoked Obsidian Liquid Glass capsule (pixel-aligned 28pt centerline; stacks cleanly in narrow split panes)
                let isCompactPane: Bool = {
                    #if os(macOS)
                    return composerContainerWidth > 0 && composerContainerWidth < 430
                    #else
                    return false
                    #endif
                }()
                let isStructuredRunning = session.isStructuredMode && store.isStructuredTurnRunning(for: session.id)
                let placeholderText: String = {
                    if session.archived { return "Session archived" }
                    if session.isCoordinator { return "Ask Vibe Coordinator across all repos & devices…" }
                    if session.effectiveInteractionMode == .plan { return "Plan changes in \(projectName)…" }
                    return "Message \(projectName)…"
                }()

                Group {
                    if isCompactPane {
                        VStack(alignment: .leading, spacing: 6) {
                            TextField(
                                session.archived
                                    ? "Session archived"
                                    : (session.isCoordinator ? "Ask Vibe Coordinator…" : (session.effectiveInteractionMode == .plan ? "Plan in \(projectName)…" : "Message \(projectName)…")),
                                text: $draft,
                                axis: .vertical
                            )
                            .textFieldStyle(.plain)
                            .font(.system(size: 13))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1 ... 5)
                            .focused($composerFocused)
                            .disabled(session.archived)
                            .padding(.horizontal, 4)
                            .padding(.top, 2)
                            .onSubmit {
                                submitDraft(mode: .auto, sessionId: session.id)
                            }

                            HStack(alignment: .center, spacing: 5) {
                                routePickerPill(defaultHarness: session.harness, disabled: session.archived)

                                #if os(macOS)
                                attachComposerButton(sessionId: session.id, disabled: session.archived)

                                vaultComposerButton(sessionId: session.id, disabled: session.archived)
                                #endif

                                Spacer(minLength: 4)

                                if isStructuredRunning {
                                    structuredStopButton(sessionId: session.id)
                                }

                                if canSend && status == .working {
                                    Button {
                                        PlatformHaptics.lightImpact()
                                        submitDraft(mode: .immediate, sessionId: session.id)
                                    } label: {
                                        Text("Steer")
                                            .font(.system(size: 11, weight: .semibold))
                                            .foregroundStyle(VibemuxTheme.amber)
                                            .padding(.horizontal, 8)
                                            .frame(height: 28)
                                            .background(VibemuxTheme.amber.opacity(0.16), in: Capsule())
                                            .contentShape(Capsule())
                                    }
                                    .buttonStyle(.plain)
                                    .focusEffectDisabled()
                                    .fixedSize()
                                }

                                dictateComposerButton(disabled: session.archived)

                                liveVoiceComposerButton(disabled: session.archived)

                                ComposerCircleButton(
                                    help: "Send Prompt (Return)",
                                    accessibilityLabel: "Send Prompt",
                                    disabled: !canSend,
                                    customFill: canSend
                                        ? (colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface)
                                        : Color.primary.opacity(0.08),
                                    action: {
                                        PlatformHaptics.lightImpact()
                                        submitDraft(mode: .auto, sessionId: session.id)
                                    }
                                ) {
                                    Image(systemName: "arrow.up")
                                        .font(.system(size: 12.5, weight: .bold))
                                        .foregroundStyle(
                                            canSend
                                                ? (colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                                                : Color.secondary.opacity(0.45)
                                        )
                                }
                            }
                        }
                    } else {
                        HStack(alignment: .bottom, spacing: 6) {
                            routePickerPill(defaultHarness: session.harness, disabled: session.archived)

                            #if os(macOS)
                            attachComposerButton(sessionId: session.id, disabled: session.archived)

                            vaultComposerButton(sessionId: session.id, disabled: session.archived)
                            #elseif os(iOS)
                            iosPlusAttachMenu(sessionId: session.id, disabled: session.archived)
                            #endif

                            TextField(
                                placeholderText,
                                text: $draft,
                                axis: .vertical
                            )
                            .textFieldStyle(.plain)
                            .font(.system(size: 13.5))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1 ... 5)
                            .focused($composerFocused)
                            .disabled(session.archived)
                            .padding(.vertical, 5.5)
                            .frame(minHeight: 28, alignment: .center)
                            .onSubmit {
                                submitDraft(mode: .auto, sessionId: session.id)
                            }

                            if isStructuredRunning {
                                structuredStopButton(sessionId: session.id)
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

                            ComposerCircleButton(
                                help: "Send Prompt (Return)",
                                accessibilityLabel: "Send Prompt",
                                disabled: !canSend,
                                customFill: canSend
                                    ? (colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface)
                                    : Color.primary.opacity(0.08),
                                action: {
                                    PlatformHaptics.lightImpact()
                                    submitDraft(mode: .auto, sessionId: session.id)
                                }
                            ) {
                                Image(systemName: "arrow.up")
                                    .font(.system(size: 12.5, weight: .bold))
                                    .foregroundStyle(
                                        canSend
                                            ? (colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                                            : Color.secondary.opacity(0.45)
                                    )
                            }
                        }
                    }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 7)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                    composerContainerWidth = width
                }
                .vibemuxSmokedGlassSurface(cornerRadius: 21, colorScheme: colorScheme, interactive: false)
                .overlay(
                    RoundedRectangle(cornerRadius: 21, style: .continuous)
                        .strokeBorder(
                            isDropTargeted ? VibemuxTheme.emerald : .clear,
                            lineWidth: isDropTargeted ? 1.8 : 0
                        )
                        .allowsHitTesting(false)
                )
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.42 : 0.11), radius: 22, y: 8)
                #if os(macOS)
                .onDrop(of: [.image, .movie, .audio, .pdf, .fileURL], isTargeted: $isDropTargeted) { providers in
                    handleDroppedProviders(providers, sessionId: session.id)
                }
                .onPasteCommand(of: [.png, .tiff, .image, .fileURL]) { providers in
                    _ = handleDroppedProviders(providers, sessionId: session.id)
                }
                #elseif os(iOS)
                .sheet(isPresented: $showVaultPicker) {
                    VaultPickerPopover(
                        store: store,
                        initialQuery: vaultPickerQuery,
                        isSheet: true,
                        onSelectItem: { item in
                            store.addPendingVaultItem(item, sessionId: session.id)
                            draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                            showVaultPicker = false
                            composerFocused = true
                        },
                        onSelectSecret: { secret in
                            store.addPendingVaultSecret(secret, sessionId: session.id)
                            draft = VaultTriggerDetector.strippingTrailingTrigger(from: draft)
                            showVaultPicker = false
                            composerFocused = true
                        },
                        onDismiss: {
                            showVaultPicker = false
                        }
                    )
                    .presentationDetents([.medium, .large])
                    .preferredColorScheme(store.appAppearance.colorScheme)
                }
                #endif
            }
        }
        .frame(maxWidth: 780)
    }

    // MARK: - T3-Grade Structured Composer Control Strip (Plan/Build, Provider Hot-Swap, Reasoning, Interrupt)

    private func structuredComposerControlStrip(session: SessionRecord) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                interactionModePill(session: session)

                if session.isStructuredMode {
                    providerHotSwapPill(session: session)
                }

                reasoningEffortPill(session: session)

                if !session.isStructuredMode && session.harness.supportsStructuredMode && resolvedTerminalMode == .clean {
                    structuredRunnerTogglePill(session: session)
                }
            }
            .padding(.horizontal, 4)
            .padding(.vertical, 1)
        }
    }

    private func interactionModePill(session: SessionRecord) -> some View {
        let mode = session.effectiveInteractionMode
        let isPlan = mode == .plan
        return Button {
            PlatformHaptics.lightImpact()
            let next: InteractionMode = isPlan ? .build : .plan
            Task { _ = await store.setSessionInteractionMode(sessionId: session.id, mode: next) }
        } label: {
            HStack(spacing: 4.5) {
                Image(systemName: mode.sfSymbol)
                    .font(.system(size: 10, weight: .semibold))
                Text(mode.displayName)
                    .font(.system(size: 11, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(isPlan ? VibemuxTheme.amber : VibemuxTheme.primaryInk(for: colorScheme))
            .padding(.horizontal, 10)
            .padding(.vertical, 4.5)
            .background(
                Capsule()
                    .fill(
                        isPlan
                            ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.18 : 0.14)
                            : VibemuxTheme.smokedGlassFill(for: colorScheme)
                    )
            )
            .overlay(
                Capsule()
                    .strokeBorder(
                        isPlan
                            ? VibemuxTheme.amber.opacity(0.48)
                            : VibemuxTheme.hairline(for: colorScheme),
                        lineWidth: 0.85
                    )
                    .allowsHitTesting(false)
            )
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .help(isPlan ? "Plan Mode active — click to switch to Build Mode" : "Build Mode active — click to switch to Plan Mode")
    }

    @ViewBuilder
    private func providerHotSwapPill(session: SessionRecord) -> some View {
        let isTurnRunning = store.isStructuredTurnRunning(for: session.id)
        let pillLabel = Group {
            HStack(spacing: 4.5) {
                Image(systemName: "arrow.left.arrow.right")
                    .font(.system(size: 9.5, weight: .semibold))
                Text(session.modelId.map { "\(session.harness.displayName) · \($0)" } ?? session.harness.displayName)
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            }
            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            .padding(.horizontal, 10)
            .padding(.vertical, 4.5)
            .background(Capsule().fill(VibemuxTheme.smokedGlassFill(for: colorScheme)))
            .overlay(
                Capsule()
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.85)
                    .allowsHitTesting(false)
            )
        }

        #if os(macOS)
        Button {
            PlatformHaptics.lightImpact()
            customModelDraft = session.modelId ?? ""
            showProviderSwapPopover.toggle()
        } label: {
            pillLabel
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .popover(isPresented: $showProviderSwapPopover, arrowEdge: .top) {
            providerHotSwapPopoverContent(session: session, isTurnRunning: isTurnRunning)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
        .help(isTurnRunning ? "Wait for active turn to complete before hot-swapping provider" : "Hot-swap provider or model mid-thread")
        #else
        Menu {
            Section(isTurnRunning ? "Turn In Progress" : "Hot-Swap Provider Mid-Thread") {
                ForEach(HarnessId.structuredHarnesses) { target in
                    Button {
                        PlatformHaptics.lightImpact()
                        Task {
                            _ = await store.switchSessionProvider(sessionId: session.id, harness: target)
                        }
                    } label: {
                        if target == session.harness {
                            Label(target.displayName, systemImage: "checkmark")
                        } else {
                            Label(target.displayName, systemImage: routeHarnessSymbol(for: target))
                        }
                    }
                    .disabled(isTurnRunning || target == session.harness)
                }
            }

            Divider()

            Button {
                PlatformHaptics.lightImpact()
                Task { _ = await store.setSessionRunnerMode(sessionId: session.id, mode: .pty) }
            } label: {
                Label("Switch to PTY Mode", systemImage: "apple.terminal")
            }
        } label: {
            pillLabel
        }
        #endif
    }

    #if os(macOS)
    private func providerHotSwapPopoverContent(session: SessionRecord, isTurnRunning: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Text("PROVIDER & MODEL")
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                Spacer()
                if isTurnRunning {
                    VibemuxGlassBadge("Turn Active", dotColor: VibemuxTheme.amber, tint: VibemuxTheme.amber, monospaced: false)
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                ForEach(HarnessId.structuredHarnesses) { target in
                    let isCurrent = target == session.harness
                    Button {
                        guard !isCurrent, !isTurnRunning else { return }
                        isSwitchingProvider = true
                        let trimmedModel = customModelDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                        Task {
                            _ = await store.switchSessionProvider(
                                sessionId: session.id,
                                harness: target,
                                modelId: trimmedModel.isEmpty ? nil : trimmedModel,
                                reasoningEffort: session.reasoningEffort
                            )
                            isSwitchingProvider = false
                            showProviderSwapPopover = false
                        }
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: routeHarnessSymbol(for: target))
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .frame(width: 16)
                            Text(target.displayName)
                                .font(.system(size: 12.5, weight: isCurrent ? .semibold : .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer()
                            if isCurrent {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 10.5, weight: .bold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                            } else {
                                Text("Hand off")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            }
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 6.5)
                        .background(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(isCurrent ? VibemuxTheme.selectionFill(for: colorScheme) : Color.clear)
                        )
                        .contentShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(isTurnRunning || isSwitchingProvider)
                }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            VStack(alignment: .leading, spacing: 6) {
                Text("MODEL OVERRIDE")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

                VibemuxGlassTextField(
                    "Default model (optional)",
                    text: $customModelDraft,
                    monospaced: true,
                    compact: true,
                    onSubmit: {
                        Task {
                            _ = await store.setSessionModelId(sessionId: session.id, modelId: customModelDraft)
                            showProviderSwapPopover = false
                        }
                    }
                )

                HStack(spacing: 6) {
                    VibemuxGlassButton("Default", compact: true) {
                        customModelDraft = ""
                        Task {
                            _ = await store.setSessionModelId(sessionId: session.id, modelId: nil)
                            showProviderSwapPopover = false
                        }
                    }

                    Spacer()

                    VibemuxGlassButton("Apply Model", prominent: true, compact: true) {
                        Task {
                            _ = await store.setSessionModelId(sessionId: session.id, modelId: customModelDraft)
                            showProviderSwapPopover = false
                        }
                    }
                }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            Button {
                showProviderSwapPopover = false
                Task { _ = await store.setSessionRunnerMode(sessionId: session.id, mode: .pty) }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "apple.terminal")
                        .font(.system(size: 11))
                    Text("Switch to PTY Runner")
                        .font(.system(size: 11.5, weight: .medium))
                    Spacer()
                }
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
            }
            .buttonStyle(.plain)
        }
        .padding(12)
        .frame(width: 264)
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
    }
    #endif

    @ViewBuilder
    private func reasoningEffortPill(session: SessionRecord) -> some View {
        let effort = session.reasoningEffort
        let pillLabel = Group {
            HStack(spacing: 4) {
                Image(systemName: "dial.medium")
                    .font(.system(size: 10, weight: .medium))
                Text(effort?.displayName ?? "Effort")
                    .font(.system(size: 11, weight: effort != nil ? .semibold : .medium))
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            }
            .foregroundStyle(
                effort != nil
                    ? VibemuxTheme.primaryInk(for: colorScheme)
                    : VibemuxTheme.secondaryInk(for: colorScheme)
            )
            .padding(.horizontal, 9.5)
            .padding(.vertical, 4.5)
            .background(Capsule().fill(VibemuxTheme.smokedGlassFill(for: colorScheme)))
            .overlay(
                Capsule()
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.85)
                    .allowsHitTesting(false)
            )
        }

        #if os(macOS)
        Button {
            PlatformHaptics.lightImpact()
            showReasoningPopover.toggle()
        } label: {
            pillLabel
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .popover(isPresented: $showReasoningPopover, arrowEdge: .top) {
            VStack(alignment: .leading, spacing: 3) {
                Text("REASONING EFFORT")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.bottom, 2)

                reasoningOptionRow(title: "Default", isSelected: effort == nil) {
                    showReasoningPopover = false
                    Task { _ = await store.setSessionReasoningEffort(sessionId: session.id, effort: nil) }
                }

                ForEach(ReasoningEffort.allCases) { level in
                    reasoningOptionRow(title: level.displayName, isSelected: effort == level) {
                        showReasoningPopover = false
                        Task { _ = await store.setSessionReasoningEffort(sessionId: session.id, effort: level) }
                    }
                }
            }
            .padding(8)
            .frame(width: 176)
            .background(VibemuxTheme.canvasBackground(for: colorScheme))
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
        .help("Select reasoning effort")
        #else
        Menu {
            Button {
                PlatformHaptics.lightImpact()
                Task { _ = await store.setSessionReasoningEffort(sessionId: session.id, effort: nil) }
            } label: {
                if effort == nil {
                    Label("Default", systemImage: "checkmark")
                } else {
                    Text("Default")
                }
            }

            ForEach(ReasoningEffort.allCases) { level in
                Button {
                    PlatformHaptics.lightImpact()
                    Task { _ = await store.setSessionReasoningEffort(sessionId: session.id, effort: level) }
                } label: {
                    if effort == level {
                        Label(level.displayName, systemImage: "checkmark")
                    } else {
                        Text(level.displayName)
                    }
                }
            }
        } label: {
            pillLabel
        }
        #endif
    }

    #if os(macOS)
    private func reasoningOptionRow(title: String, isSelected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title)
                    .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Spacer()
                if isSelected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(VibemuxTheme.emerald)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(isSelected ? VibemuxTheme.selectionFill(for: colorScheme) : Color.clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
    }
    #endif

    private func structuredRunnerTogglePill(session: SessionRecord) -> some View {
        Button {
            PlatformHaptics.lightImpact()
            Task { _ = await store.setSessionRunnerMode(sessionId: session.id, mode: .structured) }
        } label: {
            HStack(spacing: 4.5) {
                Image(systemName: "rectangle.stack")
                    .font(.system(size: 10, weight: .medium))
                Text("Structured")
                    .font(.system(size: 11, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            .padding(.horizontal, 9.5)
            .padding(.vertical, 4.5)
            .background(Capsule().fill(VibemuxTheme.smokedGlassFill(for: colorScheme)))
            .overlay(
                Capsule()
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.85)
                    .allowsHitTesting(false)
            )
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .help("Switch to Structured Turn Timeline mode")
    }

    private func structuredStopButton(sessionId: String) -> some View {
        Button {
            PlatformHaptics.warning()
            isInterruptingTurn = true
            Task {
                _ = await store.interruptSession(sessionId: sessionId)
                isInterruptingTurn = false
            }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "stop.fill")
                    .font(.system(size: 9.5, weight: .bold))
                Text(isInterruptingTurn ? "Stopping…" : "Stop")
                    .font(.system(size: 11, weight: .semibold))
            }
            .foregroundStyle(VibemuxTheme.rose)
            .padding(.horizontal, 9.5)
            .frame(height: 28)
            .background(VibemuxTheme.rose.opacity(0.16), in: Capsule())
            .overlay(
                Capsule()
                    .strokeBorder(VibemuxTheme.rose.opacity(0.36), lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(isInterruptingTurn)
        .fixedSize()
        .help("Interrupt active turn")
    }

    #if os(iOS)
    private func iosPlusAttachMenu(sessionId: String, disabled: Bool) -> some View {
        let hasActiveVault = !store.pendingVaultAttachments(for: sessionId).isEmpty || showVaultPicker
        return Menu {
            Button {
                PlatformHaptics.lightImpact()
                showPhotoPicker = true
            } label: {
                Label("Photos & Videos", systemImage: "photo.on.rectangle")
            }

            Button {
                PlatformHaptics.lightImpact()
                showFileImporter = true
            } label: {
                Label("Choose Files…", systemImage: "folder")
            }

            Divider()

            Button {
                PlatformHaptics.lightImpact()
                vaultPickerQuery = VaultTriggerDetector.extractTriggerQuery(from: draft) ?? ""
                showVaultPicker = true
            } label: {
                Label("Nubstack @vault", systemImage: "cube.transparent")
            }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(hasActiveVault ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 28, height: 28)
                .background(
                    hasActiveVault ? Color.primary.opacity(0.10) : Color.primary.opacity(0.05),
                    in: Circle()
                )
                .contentShape(Circle())
        }
        .disabled(disabled || store.isUploadingAttachment)
        .fixedSize()
        .accessibilityLabel("Attach Media, Files, or Nubstack Vault")
    }
    #endif

    @ViewBuilder
    private func attachComposerButton(sessionId: String, disabled: Bool) -> some View {
        #if os(macOS)
        ComposerCircleButton(
            help: "Attach image, video, audio, or file (⌘V paste supported)",
            accessibilityLabel: "Attach File or Media",
            disabled: disabled || store.isUploadingAttachment,
            customFill: showAttachPopover ? Color.primary.opacity(0.10) : nil,
            action: {
                PlatformHaptics.lightImpact()
                showAttachPopover.toggle()
            }
        ) {
            Image(systemName: "paperclip")
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(showAttachPopover ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
        }
        .popover(isPresented: $showAttachPopover, arrowEdge: .top) {
            VStack(alignment: .leading, spacing: 3) {
                attachPopoverRow(
                    id: "file",
                    title: "Attach Image, Video, or File…",
                    symbol: "paperclip"
                ) {
                    showAttachPopover = false
                    chooseAndUploadAttachment(sessionId: sessionId)
                }

                attachPopoverRow(
                    id: "paste",
                    title: "Paste Image from Clipboard",
                    symbol: "doc.on.clipboard"
                ) {
                    showAttachPopover = false
                    pasteImageFromClipboard(sessionId: sessionId)
                }
            }
            .padding(8)
            .frame(width: 248)
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
        #endif
    }

    #if os(macOS)
    private func attachPopoverRow(
        id: String,
        title: String,
        symbol: String,
        action: @escaping () -> Void
    ) -> some View {
        let isHovered = hoveredAttachAction == id
        return Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 16)
                Text(title)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 4)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 6.5)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(isHovered ? Color.primary.opacity(0.08) : .clear)
            )
            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
        }
        .buttonStyle(.plain)
        .onHover { hovering in
            withAnimation(VibemuxMotion.controlSpring) {
                hoveredAttachAction = hovering ? id : (hoveredAttachAction == id ? nil : hoveredAttachAction)
            }
        }
    }
    #endif

    @ViewBuilder
    private func vaultComposerButton(sessionId: String, disabled: Bool) -> some View {
        let hasVaultItems = !store.pendingVaultAttachments(for: sessionId).isEmpty
        let isActive = showVaultPicker || hasVaultItems

        ComposerCircleButton(
            help: "Insert Nubstack @vault memory or safe secret pointer",
            accessibilityLabel: "Nubstack Vault",
            disabled: disabled,
            customFill: isActive ? Color.primary.opacity(colorScheme == .dark ? 0.13 : 0.09) : nil,
            action: {
                PlatformHaptics.lightImpact()
                vaultPickerQuery = VaultTriggerDetector.extractTriggerQuery(from: draft) ?? ""
                showVaultPicker.toggle()
            }
        ) {
            Image(systemName: "cube.transparent")
                .font(.system(size: 13, weight: isActive ? .semibold : .medium))
                .foregroundStyle(
                    isActive
                        ? VibemuxTheme.primaryInk(for: colorScheme)
                        : VibemuxTheme.secondaryInk(for: colorScheme)
                )
        }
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
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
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
            withAnimation(VibemuxMotion.controlSpring) {
                isRoutePillHovered = hovering
            }
        }
        .popover(isPresented: $showRoutePicker, arrowEdge: .top) {
            routePickerPopoverContent(defaultHarness: defaultHarness)
                .preferredColorScheme(store.appAppearance.colorScheme)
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

            Section(store.pairedHostDisplayName) {
                ForEach([HarnessId.claude, .codex, .opencode, .agy, .shell], id: \.self) { h in
                    let route = ComposerRoute.harness(h)
                    Button {
                        PlatformHaptics.lightImpact()
                        selectedRoute = route
                    } label: {
                        if selectedRoute == route {
                            Label(h.launchLabel, systemImage: "checkmark")
                        } else {
                            Label(h.launchLabel, systemImage: routeHarnessSymbol(for: h))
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
                return colorScheme == .dark
                    ? Color.white.opacity(isRoutePillHovered ? 0.16 : 0.12)
                    : Color.black.opacity(isRoutePillHovered ? 0.12 : 0.08)
            }
            if colorScheme == .dark {
                return Color.white.opacity(isRoutePillHovered ? 0.12 : 0.07)
            }
            return Color.black.opacity(isRoutePillHovered ? 0.08 : 0.05)
        }()

        return HStack(spacing: 4) {
            Text(selectedRoute.label(defaultHarness: defaultHarness))
                .font(.system(size: 12, weight: isDefault ? .medium : .semibold))
                .foregroundStyle(
                    isDefault
                        ? VibemuxTheme.primaryInk(for: colorScheme).opacity(0.88)
                        : VibemuxTheme.primaryInk(for: colorScheme)
                )
                .lineLimit(1)

            Image(systemName: "chevron.down")
                .font(.system(size: 8.5, weight: .semibold))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme).opacity(0.75))
        }
        .padding(.horizontal, 10)
        .frame(height: 28)
        .background(Capsule(style: .continuous).fill(fillColor))
        .overlay(
            Capsule(style: .continuous)
                .strokeBorder(
                    isDefault
                        ? VibemuxTheme.hairline(for: colorScheme)
                        : (colorScheme == .dark ? Color.white.opacity(0.22) : Color.black.opacity(0.18)),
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
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.bottom, 1)

                ForEach([HarnessId.claude, .codex, .opencode, .agy, .shell], id: \.self) { h in
                    routeOptionRow(
                        route: .harness(h),
                        title: h.launchLabel,
                        detail: h.mentionTag,
                        symbol: routeHarnessSymbol(for: h),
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
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            Text(node.name.uppercased())
                                .font(.system(size: 9.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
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
                                    symbol: routeHarnessSymbol(for: h),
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

    private func routeHarnessSymbol(for harness: HarnessId) -> String {
        switch harness {
        case .claude: "bubble.left.and.text.bubble.right"
        case .codex: "chevron.left.forwardslash.chevron.right"
        case .opencode: "terminal"
        case .agy: "cpu"
        case .shell: "apple.terminal"
        case .docker: "shippingbox"
        }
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
                    .foregroundStyle(isSelected ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 16)

                Text(title)
                    .font(.system(size: 12.5, weight: isSelected ? .semibold : .regular))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)

                if let onlineDot {
                    Circle()
                        .fill(onlineDot ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.55))
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 6)

                Text(detail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .lineLimit(1)

                Image(systemName: "checkmark")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .opacity(isSelected ? 1 : 0)
                    .frame(width: 12)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(
                        isSelected
                            ? VibemuxTheme.selectionFill(for: colorScheme)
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
        let accent = isListening ? VibemuxTheme.rose : VibemuxTheme.primaryInk(for: colorScheme)

        return ComposerCircleButton(
            help: isListening ? "Stop dictating and insert text" : "Dictate into message box (local STT)",
            accessibilityLabel: isListening ? "Stop Dictation" : "Dictate",
            disabled: disabled,
            action: {
                store.voice.toggleDictate()
            }
        ) {
            ZStack {
                if isListening {
                    Circle()
                        .fill(accent.opacity(dictatePulse ? 0.14 : 0.28))
                        .frame(width: 28, height: 28)
                        .scaleEffect(dictatePulse ? 1.14 : 0.94)
                        .animation(.easeInOut(duration: 0.85).repeatForever(autoreverses: true), value: dictatePulse)
                }
                if isActive {
                    Circle()
                        .strokeBorder(accent.opacity(0.62), lineWidth: 1)
                        .frame(width: 28, height: 28)
                }

                if isTranscribing {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    Image(systemName: isListening ? "mic.fill" : "mic")
                        .font(.system(size: 13, weight: isListening ? .semibold : .medium))
                        .foregroundStyle(isListening ? accent : VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
            .shadow(color: isListening ? accent.opacity(0.35) : .clear, radius: 6)
        }
        .onChange(of: isListening) { _, listening in
            dictatePulse = listening
        }
        .onAppear {
            dictatePulse = isListening
        }
    }

    /// Full two-way Conversational Live Voice Mode (talk to your agent and have it talk back via Bluebox).
    private func liveVoiceComposerButton(disabled: Bool) -> some View {
        let isActive = store.voice.isLiveVoiceActive
        let accent: Color = {
            if !isActive { return VibemuxTheme.secondaryInk(for: colorScheme) }
            switch store.voice.state {
            case .listening: return VibemuxTheme.emerald
            case .error: return VibemuxTheme.rose
            default: return VibemuxTheme.primaryInk(for: colorScheme)
            }
        }()

        return ComposerCircleButton(
            help: isActive ? "Close Conversational Live Voice (⇧⌘V)" : "Start Conversational Live Voice (⇧⌘V)",
            accessibilityLabel: isActive ? "Close Live Voice" : "Start Live Voice",
            disabled: disabled,
            customFill: isActive ? accent.opacity(colorScheme == .dark ? 0.20 : 0.14) : nil,
            action: {
                composerFocused = false
                store.voice.toggleLiveVoice(route: selectedRoute)
            }
        ) {
            ZStack {
                if isActive {
                    Circle()
                        .strokeBorder(accent.opacity(store.voice.state.isBusy ? 0.65 : 0.36), lineWidth: 1)
                        .frame(width: 28, height: 28)
                }

                Image(systemName: "waveform")
                    .font(.system(size: 13, weight: isActive ? .semibold : .medium))
                    .foregroundStyle(isActive ? accent : VibemuxTheme.secondaryInk(for: colorScheme))
            }
        }
        .animation(VibemuxMotion.controlSpring, value: isActive)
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

    // MARK: - Attachment Upload Helpers (Full Media + Docs on macOS & iOS)

    private static var supportedAttachmentTypes: [UTType] {
        var types: [UTType] = [
            .png, .jpeg, .webP, .gif, .heic,
            .mpeg4Movie, .quickTimeMovie, .movie,
            .mp3, .mpeg4Audio, .wav, .audio,
            .pdf, .plainText, .commaSeparatedText, .json,
        ]
        if let webm = UTType(filenameExtension: "webm") {
            types.append(webm)
        }
        if let md = UTType(filenameExtension: "md") {
            types.append(md)
        }
        return types
    }

    nonisolated private static func inferMimeType(for filename: String, fallback: String = "application/octet-stream") -> String {
        let ext = URL(fileURLWithPath: filename).pathExtension.lowercased()
        switch ext {
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "heic": return "image/heic"
        case "mp4", "m4v": return "video/mp4"
        case "mov": return "video/quicktime"
        case "webm": return "video/webm"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/x-m4a"
        case "wav": return "audio/wav"
        case "pdf": return "application/pdf"
        case "md", "markdown": return "text/markdown"
        case "csv": return "text/csv"
        case "json": return "application/json"
        case "txt", "log", "swift", "ts", "tsx", "lua": return "text/plain"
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
        panel.allowedContentTypes = Self.supportedAttachmentTypes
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
    private struct PickedMovieTransferable: Transferable {
        let url: URL

        static var transferRepresentation: some TransferRepresentation {
            FileRepresentation(contentType: .movie) { movie in
                SentTransferredFile(movie.url)
            } importing: { received in
                let ext = received.file.pathExtension.isEmpty ? "mov" : received.file.pathExtension
                let dest = FileManager.default.temporaryDirectory
                    .appendingPathComponent("vibemux-pick-\(UUID().uuidString).\(ext)")
                if FileManager.default.fileExists(atPath: dest.path) {
                    try? FileManager.default.removeItem(at: dest)
                }
                try FileManager.default.copyItem(at: received.file, to: dest)
                return Self(url: dest)
            }
        }
    }

    private func uploadSecurityScopedFileURL(_ url: URL, sessionId: String) {
        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed {
                url.stopAccessingSecurityScopedResource()
            }
        }
        guard let data = try? Data(contentsOf: url), !data.isEmpty else {
            store.showBanner(.error, "Could not read \(url.lastPathComponent)")
            return
        }
        let filename = url.lastPathComponent
        let mime = Self.inferMimeType(for: filename, fallback: "text/plain")
        Task {
            _ = await store.uploadAttachment(
                sessionId: sessionId,
                filename: filename,
                mimeType: mime,
                data: data
            )
        }
    }

    private func handleSelectedPhotoItem(_ item: PhotosPickerItem, sessionId: String) async {
        let isVideo = item.supportedContentTypes.contains(where: {
            $0.conforms(to: .movie) || $0.conforms(to: .video)
        })
        if isVideo {
            if let picked = try? await item.loadTransferable(type: PickedMovieTransferable.self) {
                defer { try? FileManager.default.removeItem(at: picked.url) }
                if let videoData = try? Data(contentsOf: picked.url), !videoData.isEmpty {
                    let ext = picked.url.pathExtension.lowercased()
                    let mime = ext == "mp4" ? "video/mp4" : (ext == "webm" ? "video/webm" : "video/quicktime")
                    let finalExt = ext.isEmpty ? "mov" : ext
                    let filename = "iphone-video-\(Int(Date().timeIntervalSince1970)).\(finalExt)"
                    _ = await store.uploadAttachment(
                        sessionId: sessionId,
                        filename: filename,
                        mimeType: mime,
                        data: videoData
                    )
                    return
                }
            }
            store.showBanner(.error, "Could not load selected video")
            return
        }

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
                .font(.system(size: 26, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 56, height: 56)
                .vibemuxGlassCircle(interactive: false)

            Text("No active session")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

            Text("Add a repository to launch its root agent session, or open the Command Palette.")
                .font(.system(size: 13))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)

            LiquidGlassGroup(spacing: 10) {
                HStack(spacing: 10) {
                    VibemuxGlassButton("New Project", systemImage: "plus", prominent: true) {
                        store.activeSheet = .newProject
                    }

                    VibemuxGlassButton("⌘K Palette") {
                        store.showCommandPalette = true
                    }
                }
            }
            .padding(.top, 4)
        }
        .padding(32)
    }
}

// MARK: - Reusable Pixel-Centered 28×28 Composer Circle Button

public struct ComposerCircleButton<Label: View>: View {
    public let help: String
    public let accessibilityLabel: String
    public let disabled: Bool
    public let customFill: Color?
    public let action: () -> Void
    private let label: Label

    @State private var isHovered = false

    public init(
        help: String,
        accessibilityLabel: String,
        disabled: Bool = false,
        customFill: Color? = nil,
        action: @escaping () -> Void,
        @ViewBuilder label: () -> Label
    ) {
        self.help = help
        self.accessibilityLabel = accessibilityLabel
        self.disabled = disabled
        self.customFill = customFill
        self.action = action
        self.label = label()
    }

    public var body: some View {
        Button(action: action) {
            label
                .frame(width: 28, height: 28)
                .background(
                    Circle().fill(
                        customFill ?? Color.primary.opacity(isHovered && !disabled ? 0.08 : 0)
                    )
                )
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .disabled(disabled)
        .fixedSize()
        .animation(VibemuxMotion.controlSpring, value: isHovered)
        #if os(macOS)
        .onHover { hovering in
            isHovered = hovering
        }
        .help(help)
        #endif
        .accessibilityLabel(accessibilityLabel)
    }
}

// MARK: - Authenticated Media Thumbnails, Inline Transcript Cards & Fullscreen Lightbox

private struct AuthenticatedAttachmentImageView: View {
    @Bindable var store: VibemuxStore
    let attachment: AttachmentRecord
    let contentMode: ContentMode

    @State private var imageData: Data?
    @State private var didAttempt = false

    var body: some View {
        Group {
            if let data = imageData ?? store.attachmentDataCache[attachment.id],
               let swiftUIImage = Self.decodeImage(from: data)
            {
                swiftUIImage
                    .resizable()
                    .aspectRatio(contentMode: contentMode)
            } else if !didAttempt {
                ZStack {
                    Color.primary.opacity(0.05)
                    ProgressView().controlSize(.mini)
                }
            } else {
                ZStack {
                    Color.primary.opacity(0.05)
                    Image(systemName: "photo")
                        .font(.system(size: 14, weight: .light))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .task(id: attachment.id) {
            if let cached = store.attachmentDataCache[attachment.id] {
                imageData = cached
                didAttempt = true
                return
            }
            imageData = await store.loadAttachmentData(for: attachment)
            didAttempt = true
        }
    }

    private static func decodeImage(from data: Data) -> Image? {
        #if os(macOS)
        guard let ns = NSImage(data: data) else { return nil }
        return Image(nsImage: ns)
        #elseif os(iOS)
        guard let ui = UIImage(data: data) else { return nil }
        return Image(uiImage: ui)
        #else
        return nil
        #endif
    }
}

private struct ComposerAttachmentChipView: View {
    @Bindable var store: VibemuxStore
    let attachment: AttachmentRecord
    let onTapPreview: () -> Void
    let onRemove: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        if attachment.isImage {
            ZStack(alignment: .topTrailing) {
                Button(action: onTapPreview) {
                    AuthenticatedAttachmentImageView(
                        store: store,
                        attachment: attachment,
                        contentMode: .fill
                    )
                    .frame(width: 44, height: 44)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                            .allowsHitTesting(false)
                    )
                }
                .buttonStyle(.plain)
                .help("Preview \(attachment.filename)")

                Button(action: onRemove) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 13))
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(Color.white, Color.black.opacity(0.75))
                }
                .buttonStyle(.plain)
                .offset(x: 4, y: -4)
                .help("Remove attachment")
            }
            .padding(.top, 4)
            .padding(.trailing, 4)
        } else {
            HStack(spacing: 7) {
                Button(action: onTapPreview) {
                    HStack(spacing: 6) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                                .frame(width: 24, height: 24)
                            Image(systemName: attachment.sfSymbol)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(attachment.filename)
                                .font(.system(size: 11, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .lineLimit(1)
                            Text(attachment.formattedBytes)
                                .font(.system(size: 9.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Button(action: onRemove) {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .buttonStyle(.plain)
                .help("Remove attachment")
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .vibemuxSmokedGlassSurface(cornerRadius: 11, colorScheme: colorScheme, interactive: false)
        }
    }
}

private struct InlineAttachmentCardView: View {
    @Bindable var store: VibemuxStore
    let attachment: AttachmentRecord
    let onTap: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Button(action: onTap) {
            if attachment.isImage {
                VStack(alignment: .leading, spacing: 0) {
                    AuthenticatedAttachmentImageView(
                        store: store,
                        attachment: attachment,
                        contentMode: .fill
                    )
                    .frame(width: 220, height: 148)
                    .clipped()

                    HStack(spacing: 6) {
                        Image(systemName: "photo")
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Text(attachment.filename)
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Spacer(minLength: 4)
                        Text(attachment.formattedBytes)
                            .font(.system(size: 9.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 6)
                    .background(VibemuxTheme.cardSurface(for: colorScheme))
                }
                .frame(width: 220)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
            } else {
                HStack(spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                            .frame(width: 34, height: 34)
                        Image(systemName: attachment.isVideo ? "play.fill" : attachment.sfSymbol)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    }

                    VStack(alignment: .leading, spacing: 2) {
                        Text(attachment.filename)
                            .font(.system(size: 12, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Text("\(attachment.kind.rawValue.capitalized) · \(attachment.formattedBytes)")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }

                    Spacer(minLength: 4)

                    Image(systemName: attachment.isVideo ? "arrow.up.left.and.arrow.down.right" : "eye")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 8)
                .frame(minWidth: 210, maxWidth: 290)
                .background(VibemuxTheme.cardSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
            }
        }
        .buttonStyle(.plain)
    }
}

private struct AttachmentLightboxSheet: View {
    @Bindable var store: VibemuxStore
    let attachment: AttachmentRecord
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @State private var player: AVPlayer?

    var body: some View {
        VStack(spacing: 0) {
            VibemuxSheetHeader(
                attachment.filename,
                subtitle: "\(attachment.mimeType) · \(attachment.formattedBytes)",
                onDismiss: { dismiss() }
            ) {
                VibemuxGlassButton("Copy Path", systemImage: "doc.on.doc", compact: true) {
                    PlatformClipboard.copy(attachment.path)
                    store.showBanner(.info, "Copied attachment path")
                }
            }
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))

            Group {
                if attachment.isImage {
                    ScrollView([.horizontal, .vertical]) {
                        AuthenticatedAttachmentImageView(
                            store: store,
                            attachment: attachment,
                            contentMode: .fit
                        )
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .padding(16)
                    }
                } else if attachment.isVideo || attachment.isAudio {
                    if let player {
                        VideoPlayer(player: player)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        ProgressView("Preparing media player…")
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                } else {
                    VStack(spacing: 12) {
                        Image(systemName: "doc.text")
                            .font(.system(size: 32, weight: .light))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Text(attachment.filename)
                            .font(.system(size: 14, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text(attachment.path)
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .multilineTextAlignment(.center)
                            .textSelection(.enabled)
                            .padding(.horizontal, 24)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .background(VibemuxTheme.canvasBackground(for: colorScheme))
        }
        #if os(macOS)
        .frame(minWidth: 640, idealWidth: 760, minHeight: 480, idealHeight: 560)
        #endif
        .onAppear {
            if (attachment.isVideo || attachment.isAudio), let url = store.attachmentURL(for: attachment) {
                var headers: [String: String] = [:]
                let token = store.config.bearerToken.trimmingCharacters(in: .whitespacesAndNewlines)
                if !token.isEmpty {
                    headers["Authorization"] = "Bearer \(token)"
                }
                let asset = AVURLAsset(url: url, options: headers.isEmpty ? nil : ["AVURLAssetHTTPHeaderFieldsKey": headers])
                let avPlayer = AVPlayer(playerItem: AVPlayerItem(asset: asset))
                self.player = avPlayer
                avPlayer.play()
            }
        }
        .onDisappear {
            player?.pause()
            player = nil
        }
    }
}

// MARK: - Structured Collapsible Tool-Call / Turn Card (Monochrome Obsidian Clean Mode)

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

    private var isTestSummary: Bool {
        card.kind == .testSummary
    }

    private var isFailedTest: Bool {
        card.kind == .testSummary && card.badge?.lowercased() == "failed"
    }

    private var iconSymbol: String {
        if isTestSummary {
            return isFailedTest ? "xmark.circle.fill" : "checkmark.circle.fill"
        }
        return card.kind.sfSymbol
    }

    private var iconColor: Color {
        if isTestSummary {
            return isFailedTest ? VibemuxTheme.rose : VibemuxTheme.emerald
        }
        return VibemuxTheme.secondaryInk(for: colorScheme)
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
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .frame(width: 12)

                    Image(systemName: iconSymbol)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(iconColor)

                    Text(card.title)
                        .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)

                    if let badge = card.badge, !badge.isEmpty {
                        Text(badge)
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(
                                isTestSummary
                                    ? (isFailedTest ? VibemuxTheme.rose : VibemuxTheme.emerald)
                                    : VibemuxTheme.secondaryInk(for: colorScheme)
                            )
                            .padding(.horizontal, 6.5)
                            .padding(.vertical, 2)
                            .background(Color.primary.opacity(0.06), in: Capsule())
                            .fixedSize()
                    }

                    Spacer(minLength: 6)

                    if !isExpanded, let subtitle = card.subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(maxWidth: 260, alignment: .trailing)
                    } else {
                        Text("\(card.lines.count)L")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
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

                if shouldScrollHorizontally {
                    ScrollView(.horizontal, showsIndicators: false) {
                        VStack(alignment: .leading, spacing: 3) {
                            ForEach(card.lines) { line in
                                Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                                    .font(.system(size: 12.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineSpacing(3.5)
                                    .fixedSize(horizontal: true, vertical: false)
                                    .textSelection(.enabled)
                            }
                        }
                        .padding(.horizontal, 13)
                        .padding(.vertical, 10)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(card.lines) { line in
                            Text(line.attributed.characters.isEmpty ? AttributedString(" ") : line.attributed)
                                .font(.system(size: 12.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .lineSpacing(3.5)
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .textSelection(.enabled)
                        }
                    }
                    .padding(.horizontal, 13)
                    .padding(.vertical, 10)
                }
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(
                    isActiveSearchMatch
                        ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.16 : 0.14)
                        : VibemuxTheme.cardSurface(for: colorScheme)
                )
        )
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(
                    isActiveSearchMatch
                        ? VibemuxTheme.amber.opacity(0.85)
                        : (isSearchMatch
                            ? VibemuxTheme.amber.opacity(0.42)
                            : VibemuxTheme.hairline(for: colorScheme)),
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

    private var shouldScrollHorizontally: Bool {
        if card.kind == .fileEdit {
            return true
        }
        for line in card.lines {
            let text = line.plainText
            if text.count >= 96 || text.contains(where: { "┌┬┐├┼┤└┴┘╔╦╗╠╬╣╚╩╝│║".contains($0) }) {
                return true
            }
        }
        return false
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
            Image(systemName: "bolt.horizontal.circle")
                .font(.system(size: 32, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 60, height: 60)
                .vibemuxGlassCircle(interactive: false)

            VStack(spacing: 6) {
                Text("Vibemux Daemon Offline")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

                Text("Unable to reach \(store.config.baseURL)")
                    .font(.system(size: 12.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                Text(reason)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
                    .lineLimit(3)
                    .frame(maxWidth: 420)
            }

            HStack(spacing: 10) {
                Text(launchCommand)
                    .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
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
                        .foregroundStyle(copiedCommand ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .buttonStyle(.plain)
                .help("Copy command")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .vibemuxGlassCapsule(interactive: false)

            LiquidGlassGroup(spacing: 10) {
                HStack(spacing: 10) {
                    VibemuxGlassButton("Retry", systemImage: "arrow.clockwise", prominent: true) {
                        store.retryConnection()
                    }

                    VibemuxGlassButton("Pair", systemImage: "qrcode") {
                        store.activeSheet = .pair
                    }

                    VibemuxGlassButton("Settings") {
                        store.activeSheet = .settings
                    }
                }
            }
        }
        .padding(32)
    }
}
