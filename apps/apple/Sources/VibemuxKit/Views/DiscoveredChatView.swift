import SwiftUI

// MARK: - Rich Markdown & Fenced Code Block Parser

public enum ChatMarkdownSegment: Equatable, Sendable {
    case prose(String)
    case codeBlock(language: String?, code: String)
}

public enum ChatMarkdownParser {
    /// Splits a chat message into ordered prose blocks and fenced ``` code blocks.
    public static func parse(_ raw: String) -> [ChatMarkdownSegment] {
        guard !raw.isEmpty else { return [] }
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
        let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)

        var segments: [ChatMarkdownSegment] = []
        var proseLines: [String] = []
        var codeLines: [String] = []
        var inCodeFence = false
        var activeLanguage: String?

        func flushProse() {
            let joined = proseLines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty {
                segments.append(.prose(joined))
            }
            proseLines.removeAll(keepingCapacity: true)
        }

        func flushCode() {
            let joined = codeLines.joined(separator: "\n")
            segments.append(.codeBlock(language: activeLanguage, code: joined))
            codeLines.removeAll(keepingCapacity: true)
            activeLanguage = nil
        }

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                if inCodeFence {
                    flushCode()
                    inCodeFence = false
                } else {
                    flushProse()
                    let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespacesAndNewlines)
                    activeLanguage = lang.isEmpty ? nil : lang
                    inCodeFence = true
                }
            } else if inCodeFence {
                codeLines.append(line)
            } else {
                proseLines.append(line)
            }
        }

        if inCodeFence {
            flushCode()
        } else {
            flushProse()
        }

        return segments
    }

    /// True when the chat updated within the last 2 minutes (or reports RUNNING).
    public static func isRecentlyActive(
        updatedAtMs: Double,
        runState: String? = nil,
        nowMs: Double = Date().timeIntervalSince1970 * 1000
    ) -> Bool {
        if let state = runState?.trimmingCharacters(in: .whitespacesAndNewlines).uppercased(),
           state == "RUNNING" || state == "WORKING"
        {
            return true
        }
        guard updatedAtMs > 0 else { return false }
        let ageMs = nowMs - updatedAtMs
        return ageMs >= -30_000 && ageMs <= 120_000
    }
}

// MARK: - Bounded LRU Cache for Chat Markdown Parsing (Zero Per-Keystroke Re-Parse)

@MainActor
private final class ChatMarkdownCache {
    static let shared = ChatMarkdownCache()

    private struct Key: Hashable {
        let utf8Count: Int
        let hash: Int
    }

    private struct SegmentEntry {
        let text: String
        let segments: [ChatMarkdownSegment]
        var lastUsedTick: UInt64
    }

    private struct InlineEntry {
        let line: String
        let attributed: AttributedString?
        var lastUsedTick: UInt64
    }

    private static let maxSegmentEntries = 256
    private static let maxInlineEntries = 512

    private var tick: UInt64 = 0
    private var segmentCache: [Key: SegmentEntry] = [:]
    private var inlineCache: [Key: InlineEntry] = [:]

    func segments(for text: String) -> [ChatMarkdownSegment] {
        guard !text.isEmpty else { return [] }
        let key = Key(utf8Count: text.utf8.count, hash: text.hashValue)
        tick &+= 1
        if var cached = segmentCache[key], cached.text == text {
            cached.lastUsedTick = tick
            segmentCache[key] = cached
            return cached.segments
        }
        let parsed = ChatMarkdownParser.parse(text)
        segmentCache[key] = SegmentEntry(text: text, segments: parsed, lastUsedTick: tick)
        if segmentCache.count > Self.maxSegmentEntries,
           let oldest = segmentCache.min(by: { $0.value.lastUsedTick < $1.value.lastUsedTick })?.key
        {
            segmentCache.removeValue(forKey: oldest)
        }
        return parsed
    }

    func inlineMarkdown(for line: String) -> AttributedString? {
        guard !line.isEmpty else { return nil }
        let key = Key(utf8Count: line.utf8.count, hash: line.hashValue)
        tick &+= 1
        if var cached = inlineCache[key], cached.line == line {
            cached.lastUsedTick = tick
            inlineCache[key] = cached
            return cached.attributed
        }
        let opts = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace
        )
        let parsed = try? AttributedString(markdown: line, options: opts)
        inlineCache[key] = InlineEntry(line: line, attributed: parsed, lastUsedTick: tick)
        if inlineCache.count > Self.maxInlineEntries,
           let oldest = inlineCache.min(by: { $0.value.lastUsedTick < $1.value.lastUsedTick })?.key
        {
            inlineCache.removeValue(forKey: oldest)
        }
        return parsed
    }
}

// MARK: - Discovered Local Chat Transcript View (Live Tailing + Markdown + Inline Continue/Handoff)

public struct DiscoveredChatView: View {
    private struct ScrollBottomMetrics: Equatable {
        let offsetY: CGFloat
        let contentHeight: CGFloat
        let visibleMaxY: CGFloat

        var distanceFromBottom: CGFloat {
            contentHeight - visibleMaxY
        }
    }

    @Bindable var store: VibemuxStore
    public let chat: DiscoveredChatSummary
    public let onOpenLiveSession: ((SessionRecord) -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @State private var localDetail: DiscoveredChatDetail?
    @State private var localLoading = false
    @State private var localError: String?

    // Sticky-bottom auto-follow + unread pill
    @State private var autoFollow = true
    @State private var unreadCount = 0
    @State private var lastObservedMessageCount = 0
    @State private var livePulse = false

    // Inline continue / handoff composer
    @State private var continueDraft = ""
    @State private var agDraft = AntigravityDraftState()
    @State private var isCheckingEligibility = false
    @FocusState private var composerFocused: Bool

    // In-Chat ⌘F Find state
    @State private var findQuery = ""
    @State private var activeMatchIndex = 0

    public init(
        store: VibemuxStore,
        chat: DiscoveredChatSummary,
        onOpenLiveSession: ((SessionRecord) -> Void)? = nil
    ) {
        self.store = store
        self.chat = chat
        self.onOpenLiveSession = onOpenLiveSession
    }

    private var sourceColor: Color {
        VibemuxTheme.chatSourceColor(for: chat.source)
    }

    private var detail: DiscoveredChatDetail? {
        if let localDetail, localDetail.summary.id == chat.id, localDetail.summary.source == chat.source {
            return localDetail
        }
        if let loaded = store.selectedDiscoveredChatDetail,
           loaded.summary.id == chat.id,
           loaded.summary.source == chat.source
        {
            return loaded
        }
        return nil
    }

    private var activeSummary: DiscoveredChatSummary {
        detail?.summary
            ?? store.discoveredChats.first(where: { $0.compositeId == chat.compositeId })
            ?? chat
    }

    private var isLiveChat: Bool {
        ChatMarkdownParser.isRecentlyActive(
            updatedAtMs: activeSummary.updatedAt,
            runState: activeSummary.runState
        )
    }

    private var isLoading: Bool {
        localLoading || (store.selectedDiscoveredChat?.compositeId == chat.compositeId && store.isLoadingDiscoveredChatDetail)
    }

    private var activeError: String? {
        localError ?? (store.selectedDiscoveredChat?.compositeId == chat.compositeId ? store.discoveredChatError : nil)
    }

    private var antigravityEligibility: AntigravityContinuationEligibility? {
        guard chat.source == .antigravity else { return nil }
        return store.antigravityEligibilityById[chat.id] ?? detail?.continuation
    }

    public var body: some View {
        let matches = store.showInChatFind ? currentMatches : []
        let activeMatchId: String? = {
            guard !matches.isEmpty else { return nil }
            let idx = min(max(activeMatchIndex, 0), matches.count - 1)
            return matches[idx].targetId
        }()
        let matchedIds = matches.isEmpty ? Set<String>() : Set(matches.map(\.targetId))

        return ZStack {
            VibemuxTheme.canvasBackground(for: colorScheme)
                .ignoresSafeArea()

            VStack(spacing: 0) {
                headerBanner

                if chat.source == .antigravity {
                    Divider()
                        .opacity(0.22)
                    antigravityIdentityStrip
                }

                if store.showInChatFind {
                    InChatFindBarView(
                        query: $findQuery,
                        focusTrigger: store.inChatFindFocusTrigger,
                        activeMatchIndex: activeMatchIndex,
                        totalMatches: matches.count,
                        placeholder: "Find in chat transcript…",
                        onPrevious: { stepMatch(delta: -1, total: matches.count) },
                        onNext: { stepMatch(delta: 1, total: matches.count) },
                        onDismiss: { dismissFindBar() }
                    )
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.55))
                    .transition(.move(edge: .top).combined(with: .opacity))
                }

                Divider()
                    .opacity(0.28)

                transcriptBody(matchedIds: matchedIds, activeMatchTargetId: activeMatchId)

                Divider()
                    .opacity(0.28)

                bottomComposerBar
            }
        }
        .animation(VibemuxMotion.panelSpring, value: store.showInChatFind)
        .task(id: chat.compositeId) {
            autoFollow = true
            unreadCount = 0
            continueDraft = ""
            agDraft.resetForConversation(chat.id)
            activeMatchIndex = 0
            lastObservedMessageCount = detail?.messages.count ?? 0
            if detail == nil {
                await loadDetailLocally(silent: false)
            }
            if chat.source == .antigravity {
                await refreshAntigravityEligibility(silent: antigravityEligibility != nil)
            }
        }
        .onChange(of: findQuery) { _, _ in
            activeMatchIndex = 0
        }
        .onChange(of: store.chatsUpdateVersion) { _, _ in
            Task {
                await loadDetailLocally(silent: true)
                if chat.source == .antigravity {
                    await refreshAntigravityEligibility(silent: true)
                }
            }
        }
        .onAppear {
            if isLiveChat {
                livePulse = true
            }
        }
        .onChange(of: isLiveChat) { _, active in
            livePulse = active
        }
    }

    private var currentMatches: [InChatSearchMatch] {
        guard let loaded = detail, !findQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return []
        }
        let items = loaded.messages.enumerated().map { ("msg-\($0.offset)", $0.element.text) }
        return InChatSearchMatcher.matchItems(items, query: findQuery)
    }

    private func stepMatch(delta: Int, total: Int) {
        guard total > 0 else { return }
        activeMatchIndex = InChatSearchMatcher.steppedIndex(current: activeMatchIndex, delta: delta, total: total)
    }

    private func dismissFindBar() {
        findQuery = ""
        activeMatchIndex = 0
        store.closeInChatFind()
    }

    private func loadDetailLocally(silent: Bool) async {
        if !silent {
            localLoading = true
            localError = nil
        }
        do {
            let loaded = try await store.client.fetchDiscoveredChatDetail(source: chat.source, id: chat.id)
            guard !Task.isCancelled else { return }
            localDetail = loaded
            if chat.source == .antigravity, let continuation = loaded.continuation {
                store.antigravityEligibilityById[chat.id] = continuation
            }
        } catch {
            guard !Task.isCancelled else { return }
            if !silent {
                localError = error.localizedDescription
            }
        }
        if !silent {
            localLoading = false
        }
    }

    private func refreshAntigravityEligibility(silent: Bool) async {
        guard chat.source == .antigravity else { return }
        if !silent {
            isCheckingEligibility = true
        }
        defer {
            if !silent {
                isCheckingEligibility = false
            }
        }
        _ = await store.fetchAntigravityEligibility(id: chat.id, silent: true)
    }

    // MARK: - Antigravity Verified Identity Strip

    private var antigravityIdentityStrip: some View {
        let eligibility = antigravityEligibility
        let idPrefix = eligibility?.shortConversationId ?? String(chat.id.prefix(8))
        let accountHost = eligibility?.accountHost.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let workspaceLabel = eligibility?.workspaceDisplayLabel
            ?? (activeSummary.subtitleLabel ?? "Outside of project")
        let dotColor: Color = {
            guard let eligibility else { return VibemuxTheme.slate }
            if !eligibility.eligible { return VibemuxTheme.rose }
            return eligibility.turnActive ? VibemuxTheme.amber : VibemuxTheme.emerald
        }()
        let statusLabel: String = {
            if isCheckingEligibility && eligibility == nil { return "Verifying…" }
            guard let eligibility else { return "Unverified" }
            if !eligibility.eligible { return "Read-only" }
            return eligibility.normalizedRunStateLabel
        }()

        return HStack(spacing: 8) {
            Circle()
                .fill(dotColor)
                .frame(width: 6, height: 6)

            Text(statusLabel)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(
                    eligibility?.turnActive == true
                        ? VibemuxTheme.amber
                        : VibemuxTheme.primaryInk(for: colorScheme).opacity(0.90)
                )
                .fixedSize()

            Text("·")
                .foregroundStyle(.tertiary)

            Text("ID \(idPrefix)")
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .fixedSize()

            if !accountHost.isEmpty {
                Text("·")
                    .foregroundStyle(.tertiary)
                Text(accountHost)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }

            Text("·")
                .foregroundStyle(.tertiary)

            Text(workspaceLabel)
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 6)

            if let mode = eligibility?.bridgeMode, !mode.isEmpty, mode != "unavailable" {
                VibemuxGlassBadge(mode == "sidecar_socket" ? "sidecar" : mode)
            }

            if isCheckingEligibility {
                ProgressView()
                    .controlSize(.mini)
                    .frame(width: 22, height: 22)
            } else {
                VibemuxGlassIconButton(
                    systemImage: "arrow.clockwise",
                    size: 22,
                    iconSize: 9.5,
                    accessibilityLabel: "Re-verify Antigravity continuation eligibility"
                ) {
                    Task { await refreshAntigravityEligibility(silent: false) }
                }
                .help("Re-verify Antigravity continuation eligibility")
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 7)
        .background(VibemuxTheme.canvasBackground(for: colorScheme).opacity(0.92))
    }

    // MARK: - Header Summary, Pulsing Live Badge & Primary Action

    private var headerBanner: some View {
        let summary = activeSummary

        return HStack(alignment: .center, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                    .frame(width: 34, height: 34)
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    .frame(width: 34, height: 34)
                Image(systemName: summary.source.sfSymbol)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    Text(summary.cleanTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    if isLiveChat {
                        liveBadgePill
                    }
                }

                HStack(spacing: 6) {
                    Text(summary.source.displayName)
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    if let project = summary.subtitleLabel {
                        Text("·")
                            .foregroundStyle(.tertiary)
                        Text(project)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    if let device = summary.deviceName, !device.isEmpty {
                        Text("·")
                            .foregroundStyle(.tertiary)
                        Text(device)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                    }

                    Text("·")
                        .foregroundStyle(.tertiary)

                    Text(VibemuxFormat.relativeTime(fromEpochMs: summary.updatedAt))
                        .font(.system(size: 10.5))
                        .foregroundStyle(.tertiary)
                        .fixedSize()
                }
            }

            Spacer(minLength: 8)

            LiquidGlassGroup(spacing: 6) {
                HStack(spacing: 6) {
                    if summary.source == .antigravity {
                        let isPinned = store.antigravityPinnedIds.contains(summary.id)
                        let isStarred = store.antigravityStarredIds.contains(summary.id)

                        VibemuxGlassIconButton(
                            systemImage: isPinned ? "pin.fill" : "pin",
                            size: 28,
                            iconSize: 11.5,
                            tint: isPinned ? VibemuxTheme.primaryInk(for: colorScheme) : nil,
                            accessibilityLabel: isPinned ? "Unpin Chat" : "Pin Chat"
                        ) {
                            Task { _ = await store.updateAntigravityChat(id: summary.id, pinned: !isPinned) }
                        }
                        .help(isPinned ? "Unpin Antigravity Chat" : "Pin Antigravity Chat")

                        VibemuxGlassIconButton(
                            systemImage: isStarred ? "star.fill" : "star",
                            size: 28,
                            iconSize: 11.5,
                            tint: isStarred ? VibemuxTheme.amber : nil,
                            accessibilityLabel: isStarred ? "Unstar Chat" : "Star Chat"
                        ) {
                            Task { _ = await store.updateAntigravityChat(id: summary.id, starred: !isStarred) }
                        }
                        .help(isStarred ? "Unstar Antigravity Chat" : "Star Antigravity Chat")
                    }

                    VibemuxGlassIconButton(
                        systemImage: "magnifyingglass",
                        size: 28,
                        iconSize: 12,
                        tint: store.showInChatFind ? VibemuxTheme.amber : nil,
                        accessibilityLabel: "Find in Chat"
                    ) {
                        store.toggleInChatFind()
                    }
                    .help("Find in Chat (⌘F)")

                    primaryActionButton(for: summary)
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.65))
    }

    private var liveBadgePill: some View {
        HStack(spacing: 5) {
            ZStack {
                Circle()
                    .fill(VibemuxTheme.emerald.opacity(livePulse ? 0.14 : 0.48))
                    .frame(width: 11, height: 11)
                    .scaleEffect(livePulse ? 1.28 : 0.78)
                    .animation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true), value: livePulse)
                Circle()
                    .fill(VibemuxTheme.emerald)
                    .frame(width: 5.5, height: 5.5)
            }
            Text("Live")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(VibemuxTheme.emerald)
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 2.5)
        .background(VibemuxTheme.emerald.opacity(colorScheme == .dark ? 0.16 : 0.12), in: Capsule())
        .overlay(
            Capsule()
                .strokeBorder(VibemuxTheme.emerald.opacity(0.32), lineWidth: 0.75)
        )
        .fixedSize()
    }

    @ViewBuilder
    private func primaryActionButton(for summary: DiscoveredChatSummary) -> some View {
        if summary.source == .antigravity {
            // Separate explicit Handoff to Coordinator action (NEVER triggered by same-ID composer).
            Button {
                PlatformHaptics.lightImpact()
                Task {
                    if let session = await store.handoffDiscoveredChatToCoordinator(summary) {
                        onOpenLiveSession?(session)
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    if store.isHandingOffDiscoveredChat {
                        ProgressView()
                            .controlSize(.mini)
                    } else {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    Text(store.isHandingOffDiscoveredChat ? "Handing off…" : "Handoff to Coordinator")
                        .lineLimit(1)
                }
            }
            .vibemuxPillButton(prominent: false, compact: true)
            .disabled(store.isHandingOffDiscoveredChat)
            .fixedSize()
            .help("Hand off summary context to Vibe Coordinator")
        } else if summary.resumable {
            Button {
                PlatformHaptics.lightImpact()
                Task {
                    if let session = await store.resumeDiscoveredChat(summary) {
                        onOpenLiveSession?(session)
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    if store.isResumingDiscoveredChat {
                        ProgressView()
                            .controlSize(.mini)
                    } else {
                        Image(systemName: "play.fill")
                            .font(.system(size: 10, weight: .bold))
                    }
                    Text(store.isResumingDiscoveredChat ? "Resuming…" : "Resume in Vibemux")
                        .lineLimit(1)
                }
            }
            .vibemuxPillButton(prominent: true, compact: true)
            .disabled(store.isResumingDiscoveredChat)
            .fixedSize()
        } else {
            VibemuxGlassButton("Open Workspace", systemImage: "folder", compact: true) {
                Task {
                    if let session = await store.openWorkspaceForDiscoveredChat(summary) {
                        onOpenLiveSession?(session)
                    }
                }
            }
            .fixedSize()
        }
    }

    // MARK: - Conversation Transcript (Pinned-to-Bottom + Live Auto-Follow + Floating ↓ Latest Pill)

    @ViewBuilder
    private func transcriptBody(
        matchedIds: Set<String>,
        activeMatchTargetId: String?
    ) -> some View {
        if isLoading && detail == nil {
            VStack(spacing: 12) {
                ProgressView()
                    .controlSize(.small)
                Text("Loading \(chat.source.displayName) transcript…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = activeError, detail == nil {
            VStack(spacing: 12) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(VibemuxTheme.amber)
                Text("Unable to load chat transcript")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text(error)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
                VibemuxGlassButton("Retry", systemImage: "arrow.clockwise") {
                    Task { await loadDetailLocally(silent: false) }
                }
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let loaded = detail {
            let messageCount = loaded.messages.count
            let lastMessageLength = loaded.messages.last?.text.count ?? 0

            ScrollViewReader { proxy in
                ZStack(alignment: .bottom) {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            if loaded.truncated {
                                HStack(spacing: 6) {
                                    Image(systemName: "clock.arrow.circlepath")
                                        .font(.system(size: 11))
                                    Text("Showing latest \(loaded.messages.count) messages (secret-scrubbed)")
                                        .font(.system(size: 11))
                                }
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                                .frame(maxWidth: .infinity, alignment: .center)
                                .padding(.top, 6)
                            }

                            if loaded.messages.isEmpty {
                                VStack(spacing: 8) {
                                    Text("No text messages found in this chat log.")
                                        .font(.system(size: 13))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    if !loaded.summary.preview.isEmpty {
                                        Text(loaded.summary.preview)
                                            .font(.system(size: 12.5))
                                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                            .multilineTextAlignment(.center)
                                    }
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 40)
                            } else {
                                ForEach(Array(loaded.messages.enumerated()), id: \.offset) { idx, message in
                                    let rowId = "msg-\(idx)"
                                    messageBubble(
                                        message,
                                        isSearchMatch: matchedIds.contains(rowId),
                                        isActiveSearchMatch: activeMatchTargetId == rowId
                                    )
                                    .id(rowId)
                                }
                            }

                            Color.clear
                                .frame(height: 20)
                                .id("__chat_bottom__")
                        }
                        .padding(.horizontal, 20)
                        .padding(.top, 16)
                        .frame(maxWidth: 860)
                        .frame(maxWidth: .infinity, alignment: .center)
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
                        if newMetrics.distanceFromBottom <= 56 {
                            if !autoFollow { autoFollow = true }
                            if unreadCount != 0 { unreadCount = 0 }
                        } else if newMetrics.offsetY < oldMetrics.offsetY - 2 && newMetrics.distanceFromBottom > 56 {
                            if autoFollow { autoFollow = false }
                        }
                    }
                    .onAppear {
                        lastObservedMessageCount = messageCount
                        proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                    }
                    .onChange(of: chat.compositeId) { _, _ in
                        autoFollow = true
                        unreadCount = 0
                        lastObservedMessageCount = messageCount
                        proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                    }
                    .onChange(of: messageCount) { oldCount, newCount in
                        if oldCount == 0 && newCount > 0 {
                            autoFollow = true
                            unreadCount = 0
                            proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                        } else if newCount > oldCount {
                            if autoFollow {
                                withAnimation(.easeOut(duration: 0.16)) {
                                    proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                                }
                            } else {
                                unreadCount += (newCount - oldCount)
                            }
                        }
                        lastObservedMessageCount = newCount
                    }
                    .onChange(of: lastMessageLength) { _, _ in
                        if autoFollow && messageCount > 0 {
                            withAnimation(.easeOut(duration: 0.12)) {
                                proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                            }
                        }
                    }
                    .onChange(of: activeMatchTargetId) { _, targetId in
                        guard let targetId else { return }
                        autoFollow = false
                        withAnimation(.easeInOut(duration: 0.18)) {
                            proxy.scrollTo(targetId, anchor: .center)
                        }
                    }

                    // Crisp floating Liquid Glass "↓ Latest" pill when reading history
                    if !autoFollow {
                        Button {
                            PlatformHaptics.lightImpact()
                            autoFollow = true
                            unreadCount = 0
                            withAnimation(.spring(response: 0.26, dampingFraction: 0.86)) {
                                proxy.scrollTo("__chat_bottom__", anchor: .bottom)
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "arrow.down")
                                    .font(.system(size: 11, weight: .bold))
                                Text("Latest")
                                    .font(.system(size: 12, weight: .semibold))
                                if unreadCount > 0 {
                                    Text("\(unreadCount)")
                                        .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                                        .foregroundStyle(.white)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1.5)
                                        .background(VibemuxTheme.emerald, in: Capsule())
                                }
                            }
                            .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.94) : Color.primary)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                            .shadow(color: .black.opacity(colorScheme == .dark ? 0.34 : 0.14), radius: 14, y: 5)
                        }
                        .buttonStyle(.plain)
                        .padding(.bottom, 14)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                    }
                }
                .animation(.spring(response: 0.25, dampingFraction: 0.86), value: autoFollow)
            }
        } else {
            VStack(spacing: 10) {
                Text(chat.preview.isEmpty ? "Select a chat to read its messages." : chat.preview)
                    .font(.system(size: 13))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: - Rich Markdown + Copyable Fenced Code Block Message Bubble

    private func messageBubble(
        _ message: DiscoveredChatMessage,
        isSearchMatch: Bool = false,
        isActiveSearchMatch: Bool = false
    ) -> some View {
        let isUser = message.isUser
        let bubbleShape = RoundedRectangle(cornerRadius: 16, style: .continuous)
        let segments = ChatMarkdownCache.shared.segments(for: message.text)

        return HStack(alignment: .top, spacing: 10) {
            if isUser {
                Spacer(minLength: 48)
            }

            VStack(alignment: isUser ? .trailing : .leading, spacing: 5) {
                HStack(spacing: 6) {
                    if !isUser {
                        Image(systemName: chat.source.sfSymbol)
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(sourceColor)
                        Text(chat.source.displayName)
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(sourceColor)
                    } else if let caption = message.attributionCaption {
                        Text("You")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Text("·")
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(caption)
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    } else {
                        Text("You")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }

                    if let ts = message.timestamp, ts > 0 {
                        Text(VibemuxFormat.relativeTime(fromEpochMs: ts))
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }

                    if isActiveSearchMatch {
                        Text("Match")
                            .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.amber)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1)
                            .background(VibemuxTheme.amber.opacity(0.18), in: Capsule())
                    }
                }
                .padding(.horizontal, 4)

                VStack(alignment: .leading, spacing: 10) {
                    if segments.isEmpty {
                        Text(message.text)
                            .font(.system(size: 13))
                            .lineSpacing(3.5)
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                            .textSelection(.enabled)
                    } else {
                        ForEach(Array(segments.enumerated()), id: \.offset) { _, segment in
                            switch segment {
                            case .prose(let prose):
                                MarkdownProseBlockView(text: prose, colorScheme: colorScheme)
                            case .codeBlock(let language, let code):
                                CopyableCodeCardView(language: language, code: code, colorScheme: colorScheme)
                            }
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 11)
                .background(
                    bubbleShape.fill(
                        isActiveSearchMatch
                            ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.16 : 0.14)
                            : (isUser
                                ? Color.accentColor.opacity(colorScheme == .dark ? 0.22 : 0.13)
                                : VibemuxTheme.smokedGlassFill(for: colorScheme).opacity(colorScheme == .dark ? 0.76 : 0.92))
                    )
                )
                .overlay(
                    bubbleShape.strokeBorder(
                        isActiveSearchMatch
                            ? VibemuxTheme.amber.opacity(0.85)
                            : (isSearchMatch
                                ? VibemuxTheme.amber.opacity(0.42)
                                : (isUser
                                    ? Color.accentColor.opacity(colorScheme == .dark ? 0.36 : 0.24)
                                    : VibemuxTheme.hairline(for: colorScheme))),
                        lineWidth: isActiveSearchMatch ? 1.6 : (isSearchMatch ? 1.1 : 0.75)
                    )
                )
            }
            .frame(maxWidth: 660, alignment: isUser ? .trailing : .leading)

            if !isUser {
                Spacer(minLength: 32)
            }
        }
    }

    // MARK: - Bottom Continue / Handoff Composer Bar

    private var bottomComposerBar: some View {
        let summary = activeSummary

        return Group {
            if summary.source == .antigravity {
                antigravitySameIdComposerBar(summary: summary)
            } else if summary.resumable {
                resumableComposerBar(summary: summary)
            } else {
                handoffCoordinatorBar(summary: summary)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.75))
    }

    private func antigravitySameIdComposerBar(summary: DiscoveredChatSummary) -> some View {
        let eligibility = antigravityEligibility
        let isEligible = eligibility?.eligible == true
        let isTurnActive = eligibility?.turnActive == true
        let canSend = agDraft.canSend(eligibility: eligibility) && !store.isContinuingAntigravityChat

        return LiquidGlassGroup(spacing: 8) {
            VStack(alignment: .leading, spacing: 7) {
                if let eligibility {
                    if !eligibility.eligible {
                        // Honest read-only / ineligible notice (NO silent replacement chat, NO false resume)
                        HStack(spacing: 8) {
                            Image(systemName: "lock.circle")
                                .font(.system(size: 13, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Text(eligibility.reason ?? "This Antigravity conversation is not eligible for direct same-ID continuation.")
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 8)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    } else if isTurnActive {
                        HStack(spacing: 8) {
                            Circle()
                                .fill(VibemuxTheme.amber)
                                .frame(width: 6, height: 6)
                            Text("Turn in progress")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.amber)

                            Spacer(minLength: 8)

                            Button {
                                PlatformHaptics.lightImpact()
                                agDraft.allowWhileActive.toggle()
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: agDraft.allowWhileActive ? "checkmark.circle.fill" : "circle")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(
                                            agDraft.allowWhileActive
                                                ? VibemuxTheme.amber
                                                : VibemuxTheme.secondaryInk(for: colorScheme)
                                        )
                                    Text("Queue While Running")
                                        .font(.system(size: 11, weight: .semibold))
                                        .foregroundStyle(
                                            agDraft.allowWhileActive
                                                ? VibemuxTheme.primaryInk(for: colorScheme)
                                                : VibemuxTheme.secondaryInk(for: colorScheme)
                                        )
                                }
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(
                                    agDraft.allowWhileActive
                                        ? VibemuxTheme.amber.opacity(0.16)
                                        : VibemuxTheme.subtleFill(for: colorScheme),
                                    in: Capsule()
                                )
                            }
                            .buttonStyle(.plain)
                            .focusEffectDisabled()
                        }
                        .padding(.horizontal, 6)
                    }
                } else {
                    HStack(spacing: 7) {
                        ProgressView()
                            .controlSize(.mini)
                        Text("Verifying Antigravity conversation identity and continuation eligibility…")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .padding(.horizontal, 6)
                }

                HStack(alignment: .bottom, spacing: 8) {
                    TextField(
                        isEligible
                            ? "Continue Antigravity \(eligibility?.shortConversationId ?? String(summary.id.prefix(8)))…"
                            : "Direct continuation unavailable",
                        text: Binding(
                            get: { agDraft.text },
                            set: { agDraft.updateDraft($0) }
                        ),
                        axis: .vertical
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1 ... 4)
                    .focused($composerFocused)
                    .disabled(!isEligible || agDraft.isSending || store.isContinuingAntigravityChat)
                    .padding(.vertical, 5)
                    .frame(minHeight: 28, alignment: .center)
                    .onSubmit {
                        sendAntigravitySameId(summary: summary)
                    }

                    Button {
                        sendAntigravitySameId(summary: summary)
                    } label: {
                        if agDraft.isSending || store.isContinuingAntigravityChat {
                            ProgressView()
                                .controlSize(.mini)
                                .frame(width: 28, height: 28)
                        } else {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 13, weight: .bold))
                                .foregroundStyle(
                                    canSend
                                        ? (colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                                        : Color.secondary.opacity(0.45)
                                )
                                .frame(width: 28, height: 28)
                                .background(
                                    canSend
                                        ? (colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface)
                                        : Color.primary.opacity(0.08),
                                    in: Circle()
                                )
                        }
                    }
                    .buttonStyle(.plain)
                    .focusEffectDisabled()
                    .disabled(!canSend)
                    .help(
                        isTurnActive && !agDraft.allowWhileActive
                            ? "Turn in progress — enable Queue While Running to send"
                            : "Send directly to this Antigravity conversation"
                    )
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .vibemuxSmokedGlassSurface(cornerRadius: 20, colorScheme: colorScheme, interactive: false)
                .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.08), radius: 14, y: 4)
                .opacity(isEligible ? 1.0 : 0.65)
            }
            .frame(maxWidth: 820)
            .frame(maxWidth: .infinity)
        }
    }

    private func sendAntigravitySameId(summary: DiscoveredChatSummary) {
        guard !store.isContinuingAntigravityChat else { return }
        guard let payload = agDraft.beginSend(eligibility: antigravityEligibility) else { return }
        PlatformHaptics.lightImpact()
        Task {
            let result = await store.continueAntigravityChat(
                id: summary.id,
                text: payload.text,
                idempotencyKey: payload.idempotencyKey,
                allowWhileActive: payload.allowWhileActive
            )
            switch result {
            case .success:
                agDraft.finishSend(succeeded: true)
                await loadDetailLocally(silent: true)
            case .failure:
                // Keep draft text & stable idempotencyKey intact for safe retry
                agDraft.finishSend(succeeded: false)
            }
        }
    }

    private func resumableComposerBar(summary: DiscoveredChatSummary) -> some View {
        let trimmed = continueDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let busy = store.isResumingDiscoveredChat || store.isHandingOffDiscoveredChat

        return LiquidGlassGroup(spacing: 8) {
            HStack(alignment: .bottom, spacing: 8) {
                TextField(
                    "Continue \(summary.source.displayName) chat in Vibemux…",
                    text: $continueDraft,
                    axis: .vertical
                )
                .textFieldStyle(.plain)
                .font(.system(size: 13.5))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1 ... 4)
                .focused($composerFocused)
                .disabled(busy)
                .padding(.vertical, 5)
                .frame(minHeight: 28, alignment: .center)
                .onSubmit {
                    sendContinueResume(summary: summary)
                }

                Button {
                    PlatformHaptics.lightImpact()
                    Task {
                        let extra = trimmed.isEmpty ? nil : trimmed
                        continueDraft = ""
                        if let session = await store.handoffDiscoveredChatToCoordinator(summary, prompt: extra) {
                            onOpenLiveSession?(session)
                        }
                    }
                } label: {
                    Image(systemName: "sparkles")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 28, height: 28)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Circle())
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .focusEffectDisabled()
                .disabled(busy)
                .help("Continue in Vibe Coordinator")

                Button {
                    sendContinueResume(summary: summary)
                } label: {
                    if store.isResumingDiscoveredChat {
                        ProgressView()
                            .controlSize(.mini)
                            .frame(width: 28, height: 28)
                    } else {
                        Image(systemName: "arrow.up")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(
                                !trimmed.isEmpty
                                    ? (colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                                    : Color.secondary.opacity(0.45)
                            )
                            .frame(width: 28, height: 28)
                            .background(
                                !trimmed.isEmpty
                                    ? (colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface)
                                    : Color.primary.opacity(0.08),
                                in: Circle()
                            )
                    }
                }
                .buttonStyle(.plain)
                .focusEffectDisabled()
                .disabled(trimmed.isEmpty || busy)
                .help("Resume chat and send message")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .vibemuxSmokedGlassSurface(cornerRadius: 20, colorScheme: colorScheme, interactive: false)
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.08), radius: 14, y: 4)
            .frame(maxWidth: 820)
            .frame(maxWidth: .infinity)
        }
    }

    private func handoffCoordinatorBar(summary: DiscoveredChatSummary) -> some View {
        let busy = store.isHandingOffDiscoveredChat

        return LiquidGlassGroup(spacing: 8) {
            HStack(alignment: .center, spacing: 10) {
                TextField(
                    "Optional note for Vibe Coordinator…",
                    text: $continueDraft,
                    axis: .vertical
                )
                .textFieldStyle(.plain)
                .font(.system(size: 13))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1 ... 3)
                .focused($composerFocused)
                .disabled(busy)
                .padding(.vertical, 4)
                .frame(minHeight: 28, alignment: .center)
                .onSubmit {
                    triggerCoordinatorHandoff(summary: summary)
                }

                Button {
                    triggerCoordinatorHandoff(summary: summary)
                } label: {
                    HStack(spacing: 6) {
                        if busy {
                            ProgressView()
                                .controlSize(.mini)
                        } else {
                            Image(systemName: "sparkles")
                                .font(.system(size: 11, weight: .semibold))
                        }
                        Text(busy ? "Handing off…" : "Continue in Vibe Coordinator")
                            .lineLimit(1)
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(busy)
                .fixedSize()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .vibemuxSmokedGlassSurface(cornerRadius: 20, colorScheme: colorScheme, interactive: false)
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.08), radius: 14, y: 4)
            .frame(maxWidth: 820)
            .frame(maxWidth: .infinity)
        }
    }

    private func sendContinueResume(summary: DiscoveredChatSummary) {
        let prompt = continueDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty, !store.isResumingDiscoveredChat else { return }
        PlatformHaptics.lightImpact()
        continueDraft = ""
        Task {
            if let session = await store.resumeDiscoveredChatAndSend(summary, prompt: prompt) {
                onOpenLiveSession?(session)
            }
        }
    }

    private func triggerCoordinatorHandoff(summary: DiscoveredChatSummary) {
        guard !store.isHandingOffDiscoveredChat else { return }
        PlatformHaptics.lightImpact()
        let note = continueDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        continueDraft = ""
        Task {
            if let session = await store.handoffDiscoveredChatToCoordinator(
                summary,
                prompt: note.isEmpty ? nil : note
            ) {
                onOpenLiveSession?(session)
            }
        }
    }
}

// MARK: - Markdown Prose & Copyable Obsidian Code Block Views

private struct MarkdownProseBlockView: View {
    let text: String
    let colorScheme: ColorScheme

    var body: some View {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let primaryInk = VibemuxTheme.primaryInk(for: colorScheme)
        let bodyInk = colorScheme == .dark ? primaryInk.opacity(0.95) : primaryInk.opacity(0.92)
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, rawLine in
                let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
                if trimmed.isEmpty {
                    Spacer().frame(height: 3)
                } else if trimmed.hasPrefix("### ") {
                    inlineMarkdownText(String(trimmed.dropFirst(4)))
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(primaryInk)
                        .fixedSize(horizontal: false, vertical: true)
                } else if trimmed.hasPrefix("## ") {
                    inlineMarkdownText(String(trimmed.dropFirst(3)))
                        .font(.system(size: 14.5, weight: .semibold))
                        .foregroundStyle(primaryInk)
                        .fixedSize(horizontal: false, vertical: true)
                } else if trimmed.hasPrefix("# ") {
                    inlineMarkdownText(String(trimmed.dropFirst(2)))
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(primaryInk)
                        .fixedSize(horizontal: false, vertical: true)
                } else if trimmed.hasPrefix("|") && trimmed.filter({ $0 == "|" }).count >= 2 {
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(rawLine)
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(bodyInk)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                } else if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        Text("•")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        inlineMarkdownText(String(trimmed.dropFirst(2)))
                            .font(.system(size: 13))
                            .lineSpacing(3.5)
                            .foregroundStyle(bodyInk)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.leading, 4)
                } else {
                    inlineMarkdownText(rawLine)
                        .font(.system(size: 13))
                        .lineSpacing(3.5)
                        .foregroundStyle(bodyInk)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func inlineMarkdownText(_ line: String) -> some View {
        if let attributed = ChatMarkdownCache.shared.inlineMarkdown(for: line) {
            Text(attributed)
        } else {
            Text(line)
        }
    }
}

private struct CopyableCodeCardView: View {
    let language: String?
    let code: String
    let colorScheme: ColorScheme
    @State private var copied = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 11, style: .continuous)
        let cardFill = colorScheme == .dark
            ? VibemuxTheme.obsidianCanvas
            : Color(red: 0.09, green: 0.10, blue: 0.12)

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                HStack(spacing: 5) {
                    Image(systemName: "chevron.left.forwardslash.chevron.right")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.cyan.opacity(0.85))
                    Text((language?.isEmpty == false ? language! : "code").lowercased())
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Color.white.opacity(0.68))
                }

                Spacer()

                Button {
                    PlatformClipboard.copy(code)
                    PlatformHaptics.lightImpact()
                    copied = true
                    Task {
                        try? await Task.sleep(nanoseconds: 1_400_000_000)
                        copied = false
                    }
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: copied ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 9.5, weight: .semibold))
                        Text(copied ? "Copied" : "Copy")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .foregroundStyle(copied ? VibemuxTheme.emerald : Color.white.opacity(0.78))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3.5)
                    .background(Color.white.opacity(0.08), in: Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 6.5)
            .background(Color.white.opacity(0.04))

            Rectangle()
                .fill(Color.white.opacity(0.08))
                .frame(height: 0.5)

            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(size: 12.5, design: .monospaced))
                    .foregroundStyle(Color(red: 236.0 / 255.0, green: 238.0 / 255.0, blue: 242.0 / 255.0))
                    .lineSpacing(3.5)
                    .fixedSize(horizontal: true, vertical: false)
                    .textSelection(.enabled)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
            }
        }
        .background(shape.fill(cardFill))
        .overlay(
            shape.strokeBorder(Color.white.opacity(0.11), lineWidth: 0.75)
        )
        .clipShape(shape)
    }
}

// MARK: - Shared Liquid Glass In-Chat Find Bar (⌘F on macOS + Magnifying Glass on Mac & iOS)

public struct InChatFindBarView: View {
    @Binding public var query: String
    public let focusTrigger: Int
    public let activeMatchIndex: Int
    public let totalMatches: Int
    public let placeholder: String
    public let onPrevious: () -> Void
    public let onNext: () -> Void
    public let onDismiss: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @FocusState private var isFieldFocused: Bool

    public init(
        query: Binding<String>,
        focusTrigger: Int = 0,
        activeMatchIndex: Int,
        totalMatches: Int,
        placeholder: String = "Find in transcript…",
        onPrevious: @escaping () -> Void,
        onNext: @escaping () -> Void,
        onDismiss: @escaping () -> Void
    ) {
        self._query = query
        self.focusTrigger = focusTrigger
        self.activeMatchIndex = activeMatchIndex
        self.totalMatches = totalMatches
        self.placeholder = placeholder
        self.onPrevious = onPrevious
        self.onNext = onNext
        self.onDismiss = onDismiss
    }

    private var hasQuery: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var countText: String {
        guard hasQuery else { return "" }
        if totalMatches == 0 { return "0 / 0" }
        return InChatSearchMatcher.counterLabel(activeIndex: activeMatchIndex, total: totalMatches)
    }

    public var body: some View {
        LiquidGlassGroup(spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(hasQuery ? VibemuxTheme.amber : VibemuxTheme.secondaryInk(for: colorScheme))

                TextField(placeholder, text: $query)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .focused($isFieldFocused)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    #endif
                    .onSubmit {
                        if totalMatches > 0 {
                            onNext()
                        }
                    }

                if hasQuery {
                    Button {
                        query = ""
                        isFieldFocused = true
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Clear search")

                    Text(countText)
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(totalMatches > 0 ? VibemuxTheme.amber : .secondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .background(
                            (totalMatches > 0 ? VibemuxTheme.amber : Color.secondary).opacity(0.14),
                            in: Capsule()
                        )
                        .fixedSize()
                }

                Divider()
                    .frame(height: 14)
                    .opacity(0.32)

                Button {
                    PlatformHaptics.lightImpact()
                    onPrevious()
                } label: {
                    Image(systemName: "chevron.up")
                        .font(.system(size: 11, weight: .semibold))
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(totalMatches == 0)
                .foregroundStyle(totalMatches > 0 ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.tertiaryInk(for: colorScheme))
                .help("Previous Match")
                .accessibilityLabel("Previous Match")

                Button {
                    PlatformHaptics.lightImpact()
                    onNext()
                } label: {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(totalMatches == 0)
                .foregroundStyle(totalMatches > 0 ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.tertiaryInk(for: colorScheme))
                .help("Next Match")
                .accessibilityLabel("Next Match")

                Button {
                    PlatformHaptics.lightImpact()
                    onDismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Close Find Bar (Esc)")
                .accessibilityLabel("Close Find Bar")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .vibemuxSmokedGlassSurface(cornerRadius: 14, colorScheme: colorScheme, interactive: false)
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.26 : 0.09), radius: 12, y: 4)
            .frame(maxWidth: 680)
            .frame(maxWidth: .infinity)
        }
        .onAppear {
            isFieldFocused = true
        }
        .onChange(of: focusTrigger) { _, _ in
            isFieldFocused = true
        }
        #if os(macOS)
        .onExitCommand {
            onDismiss()
        }
        #endif
    }
}
