import SwiftUI

// MARK: - T3-Grade Structured Turn Timeline (Obsidian Liquid Glass)

public struct StructuredTimelineView: View {
    private struct ScrollBottomMetrics: Equatable {
        let offsetY: CGFloat
        let contentHeight: CGFloat
        let visibleMaxY: CGFloat

        var distanceFromBottom: CGFloat {
            contentHeight - visibleMaxY
        }
    }

    private enum TimelineEntry: Identifiable {
        case turn(StructuredTurn, items: [StructuredItem])
        case standaloneItem(StructuredItem)

        var id: String {
            switch self {
            case .turn(let turn, _): "turn:\(turn.id)"
            case .standaloneItem(let item): "standalone:\(item.id)"
            }
        }

        var sortTimestamp: Double {
            switch self {
            case .turn(let turn, _): turn.startedAt
            case .standaloneItem(let item): item.createdAt
            }
        }
    }

    @Bindable var store: VibemuxStore
    public let session: SessionRecord
    public let topClearance: CGFloat
    public let composerClearance: CGFloat
    public let onOpenDiff: (String?) -> Void
    public let onRevisePlan: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var autoFollow = true
    @State private var pendingRevertTurn: StructuredTurn?
    @State private var revertConversationAlso = true
    @State private var isReverting = false

    public init(
        store: VibemuxStore,
        session: SessionRecord,
        topClearance: CGFloat = 18,
        composerClearance: CGFloat = 148,
        onOpenDiff: @escaping (String?) -> Void = { _ in },
        onRevisePlan: @escaping (String) -> Void = { _ in }
    ) {
        self.store = store
        self.session = session
        self.topClearance = topClearance
        self.composerClearance = composerClearance
        self.onOpenDiff = onOpenDiff
        self.onRevisePlan = onRevisePlan
    }

    private var turns: [StructuredTurn] {
        store.turns(for: session.id)
    }

    private var allItems: [StructuredItem] {
        store.items(for: session.id)
    }

    private var timelineEntries: [TimelineEntry] {
        var itemsByTurnId: [String: [StructuredItem]] = [:]
        for item in allItems {
            itemsByTurnId[item.turnId, default: []].append(item)
        }
        let knownTurnIds = Set(turns.map(\.id))

        var entries: [TimelineEntry] = turns.map { turn in
            let turnItems = (itemsByTurnId[turn.id] ?? []).sorted { lhs, rhs in
                if lhs.ordinal != rhs.ordinal { return lhs.ordinal < rhs.ordinal }
                if lhs.createdAt != rhs.createdAt { return lhs.createdAt < rhs.createdAt }
                return lhs.id < rhs.id
            }
            return .turn(turn, items: turnItems)
        }

        let orphans = allItems
            .filter { !knownTurnIds.contains($0.turnId) }
            .sorted { lhs, rhs in
                if lhs.createdAt != rhs.createdAt { return lhs.createdAt < rhs.createdAt }
                return lhs.ordinal < rhs.ordinal
            }

        for item in orphans {
            entries.append(.standaloneItem(item))
        }

        if !orphans.isEmpty {
            entries.sort { lhs, rhs in
                if lhs.sortTimestamp != rhs.sortTimestamp {
                    return lhs.sortTimestamp < rhs.sortTimestamp
                }
                return lhs.id < rhs.id
            }
        }
        return entries
    }

    private var contentSignature: String {
        let lastTurn = turns.last
        let lastItem = allItems.last
        let lastLen: Int = {
            guard let lastItem else { return 0 }
            switch lastItem.kind {
            case .assistantMessage(let text, _, _): return text.count
            case .reasoning(let text, _): return text.count
            case .commandExecution(_, let output, _, _): return output?.count ?? 0
            case .proposedPlan(_, let md, _, _): return md.count
            default: return 0
            }
        }()
        return "\(turns.count)-\(allItems.count)-\(lastTurn?.status.rawValue ?? "")-\(lastItem?.updatedAt ?? 0)-\(lastLen)"
    }

    public var body: some View {
        ScrollViewReader { proxy in
            ZStack(alignment: .bottomTrailing) {
                ScrollView(.vertical) {
                    VStack(alignment: .leading, spacing: 18) {
                        if timelineEntries.isEmpty {
                            emptyTimelineState
                        } else {
                            ForEach(timelineEntries) { entry in
                                switch entry {
                                case .turn(let turn, let items):
                                    turnSection(turn: turn, items: items)
                                case .standaloneItem(let item):
                                    StructuredTimelineItemView(
                                        store: store,
                                        session: session,
                                        item: item,
                                        onOpenDiff: onOpenDiff,
                                        onRevisePlan: onRevisePlan
                                    )
                                }
                            }
                        }

                        Color.clear
                            .frame(height: 1)
                            .id("__structured_bottom__")
                    }
                    .frame(maxWidth: 820, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.top, topClearance)
                    .padding(.bottom, composerClearance)
                    .frame(maxWidth: .infinity)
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
                    if newMetrics.distanceFromBottom <= 72 {
                        if !autoFollow { autoFollow = true }
                    } else if newMetrics.offsetY < oldMetrics.offsetY - 2 && newMetrics.distanceFromBottom > 72 {
                        if autoFollow { autoFollow = false }
                    }
                }
                .onChange(of: contentSignature) { _, _ in
                    if autoFollow {
                        withAnimation(.easeOut(duration: 0.14)) {
                            proxy.scrollTo("__structured_bottom__", anchor: .bottom)
                        }
                    }
                }
                .onChange(of: session.id) { _, newId in
                    autoFollow = true
                    proxy.scrollTo("__structured_bottom__", anchor: .bottom)
                    Task { await store.refreshSessionTurns(sessionId: newId, silent: true) }
                }
                .onAppear {
                    autoFollow = true
                    proxy.scrollTo("__structured_bottom__", anchor: .bottom)
                    if turns.isEmpty && allItems.isEmpty {
                        Task { await store.refreshSessionTurns(sessionId: session.id, silent: false) }
                    } else {
                        Task { await store.refreshSessionTurns(sessionId: session.id, silent: true) }
                    }
                }

                if !autoFollow && !timelineEntries.isEmpty {
                    Button {
                        PlatformHaptics.lightImpact()
                        autoFollow = true
                        withAnimation(.spring(response: 0.25, dampingFraction: 0.86)) {
                            proxy.scrollTo("__structured_bottom__", anchor: .bottom)
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "arrow.down")
                                .font(.system(size: 10.5, weight: .bold))
                            Text("Latest")
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                        .shadow(color: .black.opacity(0.22), radius: 10, y: 4)
                    }
                    .buttonStyle(.plain)
                    .padding(.trailing, 20)
                    .padding(.bottom, max(84, composerClearance - 24))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .help("Scroll to latest turn")
                }
            }
            .animation(.spring(response: 0.24, dampingFraction: 0.86), value: autoFollow)
        }
        .sheet(item: $pendingRevertTurn) { turn in
            revertTurnConfirmationSheet(turn: turn)
                .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    // MARK: - Turn Group Section

    private func turnSection(turn: StructuredTurn, items: [StructuredItem]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            turnHeader(turn: turn)

            if items.isEmpty && turn.status.isActive {
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.mini)
                    Text(turn.status == .waiting ? "Waiting for response…" : "Starting turn…")
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .padding(.vertical, 4)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(items) { item in
                        StructuredTimelineItemView(
                            store: store,
                            session: session,
                            item: item,
                            onOpenDiff: onOpenDiff,
                            onRevisePlan: onRevisePlan
                        )
                    }
                }
            }
        }
        .opacity(turn.status == .rolledBack ? 0.58 : 1.0)
    }

    private func turnHeader(turn: StructuredTurn) -> some View {
        HStack(spacing: 6) {
            Text("Turn \(turn.ordinal)")
                .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))

            VibemuxGlassBadge(turnBadgeTitle(turn))

            if turn.interactionMode == .plan {
                VibemuxGlassBadge("Plan", icon: "list.bullet.clipboard", tint: VibemuxTheme.amber, monospaced: false)
            }

            if let effort = turn.reasoningEffort {
                VibemuxGlassBadge(effort.displayName, monospaced: false)
            }

            if let usage = turn.tokenUsage {
                VibemuxGlassBadge(usage.compactLabel)
            }

            turnStatusBadge(turn.status)

            Spacer(minLength: 6)

            if let cpTurn = turn.checkpointTurn, turn.status != .running {
                Button {
                    PlatformHaptics.lightImpact()
                    revertConversationAlso = true
                    pendingRevertTurn = turn
                } label: {
                    HStack(spacing: 3.5) {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.system(size: 9.5, weight: .semibold))
                        Text("Revert")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(VibemuxTheme.subtleFill(for: colorScheme)))
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            .allowsHitTesting(false)
                    )
                }
                .buttonStyle(.plain)
                .help("Revert worktree to checkpoint turn \(cpTurn)")
            }
        }
        .padding(.bottom, 1)
    }

    private func turnBadgeTitle(_ turn: StructuredTurn) -> String {
        if let model = turn.modelId, !model.isEmpty {
            return "\(turn.harness.displayName) · \(model)"
        }
        return turn.harness.displayName
    }

    @ViewBuilder
    private func turnStatusBadge(_ status: StructuredTurnStatus) -> some View {
        switch status {
        case .running:
            HStack(spacing: 4) {
                ProgressView()
                    .controlSize(.mini)
                Text("Live")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Capsule().fill(VibemuxTheme.emerald.opacity(0.14)))
        case .waiting:
            VibemuxGlassBadge("Needs Input", dotColor: VibemuxTheme.amber, tint: VibemuxTheme.amber, monospaced: false)
        case .interrupted:
            VibemuxGlassBadge("Interrupted", monospaced: false)
        case .failed:
            VibemuxGlassBadge("Failed", dotColor: VibemuxTheme.rose, tint: VibemuxTheme.rose, monospaced: false)
        case .rolledBack:
            VibemuxGlassBadge("Reverted", monospaced: false)
        case .completed:
            EmptyView()
        }
    }

    // MARK: - Revert Turn Confirmation Sheet

    private func revertTurnConfirmationSheet(turn: StructuredTurn) -> some View {
        let cpTurn = turn.checkpointTurn ?? turn.ordinal
        return VStack(spacing: 0) {
            VibemuxSheetHeader(
                "Revert to Turn \(turn.ordinal)",
                subtitle: "Restores worktree checkpoint #\(cpTurn)",
                onDismiss: { pendingRevertTurn = nil }
            )

            VStack(alignment: .leading, spacing: 14) {
                VibemuxGlassCard(cornerRadius: 12, padding: 12, tint: VibemuxTheme.amber) {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "arrow.uturn.backward.circle.fill")
                            .font(.system(size: 14))
                            .foregroundStyle(VibemuxTheme.amber)
                            .padding(.top, 1)
                        Text("This resets tracked worktree files back to checkpoint turn \(cpTurn) and records a new rollback checkpoint.")
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                    Toggle(isOn: $revertConversationAlso) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Also revert conversation")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text("Prune turns after turn \(turn.ordinal) from this structured thread.")
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }
                    }
                    .toggleStyle(.switch)
                }

                HStack(spacing: 8) {
                    Spacer()
                    VibemuxGlassButton("Cancel") {
                        pendingRevertTurn = nil
                    }
                    .disabled(isReverting)

                    VibemuxGlassButton(
                        isReverting ? "Reverting…" : "Revert Turn",
                        systemImage: "arrow.uturn.backward",
                        prominent: true,
                        destructive: true
                    ) {
                        let alsoConversation = revertConversationAlso
                        isReverting = true
                        Task {
                            let ok = await store.rollbackSession(
                                sessionId: session.id,
                                to: cpTurn,
                                rollbackConversation: alsoConversation
                            )
                            isReverting = false
                            if ok {
                                pendingRevertTurn = nil
                            }
                        }
                    }
                    .disabled(isReverting)
                }
            }
            .padding(16)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 420)
        #endif
    }

    // MARK: - Empty State

    private var emptyTimelineState: some View {
        let isLoading = store.loadingTurnsSessionIds.contains(session.id)
        return VStack(spacing: 12) {
            if isLoading {
                ProgressView()
                    .controlSize(.small)
                Text("Loading structured timeline…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            } else {
                Image(systemName: "rectangle.stack")
                    .font(.system(size: 22, weight: .light))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .frame(width: 48, height: 48)
                    .vibemuxGlassCircle(interactive: false)

                Text("Structured Thread Ready")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

                Text("Send a prompt below in Build or Plan mode. Tool calls, diffs, approvals, and plans stream as structured cards.")
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 64)
    }
}

// MARK: - Individual Structured Item Renderer

private struct StructuredTimelineItemView: View {
    @Bindable var store: VibemuxStore
    let session: SessionRecord
    let item: StructuredItem
    let onOpenDiff: (String?) -> Void
    let onRevisePlan: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        switch item.kind {
        case .userMessage(let text):
            userMessageCard(text: text)
        case .assistantMessage(let text, let phase, let streaming):
            assistantMessageView(text: text, phase: phase, streaming: streaming)
        case .reasoning(let text, let streaming):
            StructuredReasoningDisclosureView(text: text, streaming: streaming)
        case .commandExecution(let command, let output, let exitCode, let truncated):
            StructuredCommandCardView(
                command: command,
                output: output,
                exitCode: exitCode,
                truncated: truncated == true,
                status: item.status
            )
        case .fileChange(let path, let operation, let additions, let deletions, _, let paths):
            fileChangeChip(
                path: path,
                operation: operation,
                additions: additions,
                deletions: deletions,
                paths: paths
            )
        case .toolCall(let toolName, let inputSummary, let outputSummary):
            StructuredToolCallCardView(
                toolName: toolName,
                inputSummary: inputSummary,
                outputSummary: outputSummary,
                status: item.status
            )
        case .todoList(let steps, let explanation):
            todoListCard(steps: steps, explanation: explanation)
        case .proposedPlan(let planId, let markdown, let streaming, let planStatus):
            StructuredProposedPlanCardView(
                store: store,
                sessionId: session.id,
                planId: planId,
                markdown: markdown,
                streaming: streaming,
                planStatus: planStatus,
                onRevise: { onRevisePlan(planId) }
            )
        case .approvalRequest(let requestId, let approvalKind, let prompt, let reason, let command, let path, let options, let decision):
            StructuredApprovalCardView(
                store: store,
                sessionId: session.id,
                requestId: requestId,
                approvalKind: approvalKind,
                prompt: prompt,
                reason: reason,
                command: command,
                path: path,
                options: options,
                decision: decision,
                status: item.status
            )
        case .userInputRequest(let requestId, let questions, let answers):
            StructuredUserInputCardView(
                store: store,
                sessionId: session.id,
                requestId: requestId,
                questions: questions,
                answers: answers,
                status: item.status
            )
        case .handoff(let fromHarness, let toHarness, let fromModel, let toModel, let summary):
            StructuredHandoffDividerView(
                fromHarness: fromHarness,
                toHarness: toHarness,
                fromModel: fromModel,
                toModel: toModel,
                summary: summary
            )
        case .error(let message, let failureClass, let resetAt):
            errorCard(message: message, failureClass: failureClass, resetAt: resetAt)
        case .unknown(let rawType, let summary):
            unknownItemCard(rawType: rawType, summary: summary)
        }
    }

    // MARK: - User Message

    private func userMessageCard(text: String) -> some View {
        VibemuxGlassCard(cornerRadius: 14, padding: 12) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Text("YOU")
                        .font(.system(size: 9.5, weight: .bold))
                        .tracking(0.6)
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    Spacer(minLength: 4)
                    if item.createdAt > 0 {
                        Text(VibemuxFormat.relativeTime(fromEpochMs: item.createdAt))
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }
                }

                Text(text)
                    .font(.system(size: 13.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Assistant Message

    private func assistantMessageView(text: String, phase: StructuredAssistantPhase?, streaming: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if phase == .commentary {
                Text("COMMENTARY")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            }

            StructuredMarkdownContentView(markdown: text, streaming: streaming)
        }
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    // MARK: - File Change Chip

    private func fileChangeChip(
        path: String,
        operation: StructuredFileOperation,
        additions: Int?,
        deletions: Int?,
        paths: [String]?
    ) -> some View {
        let opColor: Color = switch operation {
        case .create: VibemuxTheme.emerald
        case .delete: VibemuxTheme.rose
        case .modify, .rename: VibemuxTheme.secondaryInk(for: colorScheme)
        }
        let extraCount = max(0, (paths?.count ?? 0) - 1)

        return Button {
            PlatformHaptics.lightImpact()
            onOpenDiff(path.isEmpty ? nil : path)
        } label: {
            HStack(spacing: 7) {
                Text(operation.shortTag)
                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                    .foregroundStyle(opColor)
                    .frame(width: 18, height: 18)
                    .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(opColor.opacity(0.14)))

                Image(systemName: "doc.text")
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                Text(path.isEmpty ? "File change" : path)
                    .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)

                if extraCount > 0 {
                    Text("+\(extraCount) more")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }

                Spacer(minLength: 6)

                if let additions, additions > 0 {
                    Text("+\(additions)")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.diffAdditionForeground(for: colorScheme))
                }
                if let deletions, deletions > 0 {
                    Text("-\(deletions)")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.diffDeletionForeground(for: colorScheme))
                }

                Image(systemName: "chevron.right")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(VibemuxTheme.cardSurface(for: colorScheme))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    .allowsHitTesting(false)
            )
            .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
        .help("Inspect diff in Diff Inspector")
    }

    // MARK: - Todo List

    private func todoListCard(steps: [StructuredTodoStep], explanation: String?) -> some View {
        let doneCount = steps.filter { $0.status == .completed }.count
        return VibemuxGlassCard(cornerRadius: 12, padding: 11) {
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 6) {
                    Image(systemName: "checklist")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text("STEPS")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.6)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer(minLength: 4)
                    VibemuxGlassBadge("\(doneCount)/\(steps.count)")
                }

                if let explanation, !explanation.isEmpty {
                    Text(explanation)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }

                VStack(alignment: .leading, spacing: 5) {
                    ForEach(steps) { step in
                        HStack(alignment: .top, spacing: 7) {
                            todoStepIcon(step.status)
                                .padding(.top, 2)
                            Text(step.text)
                                .font(.system(size: 12))
                                .foregroundStyle(
                                    step.status == .cancelled || step.status == .completed
                                        ? VibemuxTheme.secondaryInk(for: colorScheme)
                                        : VibemuxTheme.primaryInk(for: colorScheme)
                                )
                                .strikethrough(step.status == .cancelled)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder
    private func todoStepIcon(_ status: StructuredTodoStepStatus) -> some View {
        switch status {
        case .completed:
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.emerald)
        case .inProgress:
            Image(systemName: "circle.inset.filled")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.amber)
        case .cancelled:
            Image(systemName: "minus.circle")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        case .pending:
            Image(systemName: "circle")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        }
    }

    // MARK: - Error Card

    private func errorCard(message: String, failureClass: StructuredFailureClass, resetAt: Double?) -> some View {
        VibemuxGlassCard(cornerRadius: 12, padding: 12, tint: VibemuxTheme.rose) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: failureClass == .usageLimit ? "hourglass" : "exclamationmark.triangle.fill")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.rose)
                    Text(failureClass.displayName.uppercased())
                        .font(.system(size: 10, weight: .bold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.rose)
                    Spacer(minLength: 4)
                }

                Text(message)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)

                if failureClass == .usageLimit {
                    HStack(spacing: 6) {
                        Image(systemName: "clock")
                            .font(.system(size: 10))
                            .foregroundStyle(VibemuxTheme.amber)
                        Text(usageLimitResetHint(resetAt: resetAt))
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func usageLimitResetHint(resetAt: Double?) -> String {
        guard let resetAt, resetAt > 0 else {
            return "Quota window reached — wait for cooldown or switch provider mid-thread."
        }
        let nowMs = Date().timeIntervalSince1970 * 1000
        let remainingSec = Int(ceil((resetAt - nowMs) / 1000.0))
        if remainingSec <= 0 {
            return "Cooldown window has elapsed — you can retry now."
        }
        let mins = remainingSec / 60
        let hrs = mins / 60
        if hrs > 0 {
            return "Limit resets in ~\(hrs)h \(mins % 60)m — or switch provider mid-thread."
        }
        if mins > 0 {
            return "Limit resets in ~\(mins)m — or switch provider mid-thread."
        }
        return "Limit resets in ~\(remainingSec)s."
    }

    // MARK: - Unknown Item Fallback

    private func unknownItemCard(rawType: String, summary: String?) -> some View {
        VibemuxGlassCard(cornerRadius: 10, padding: 10) {
            HStack(spacing: 8) {
                VibemuxGlassBadge(rawType)
                Text(summary ?? item.title ?? "Structured event")
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(2)
                Spacer(minLength: 4)
            }
        }
    }
}

// MARK: - Collapsible Reasoning Disclosure

private struct StructuredReasoningDisclosureView: View {
    let text: String
    let streaming: Bool

    @Environment(\.colorScheme) private var colorScheme
    @State private var isExpanded: Bool
    @State private var userToggled = false
    @State private var pulse = false

    init(text: String, streaming: Bool) {
        self.text = text
        self.streaming = streaming
        _isExpanded = State(initialValue: streaming)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                PlatformHaptics.lightImpact()
                userToggled = true
                withAnimation(VibemuxMotion.controlSpring) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 6) {
                    if streaming {
                        Circle()
                            .fill(VibemuxTheme.emerald)
                            .frame(width: 6, height: 6)
                            .opacity(pulse ? 0.35 : 1.0)
                            .animation(.easeInOut(duration: 0.9).repeatForever(autoreverses: true), value: pulse)
                    } else {
                        Image(systemName: "brain")
                            .font(.system(size: 10.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }

                    Text(streaming ? "Thinking…" : "Thinking")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    if !isExpanded, !text.isEmpty {
                        Text("· \(text.count) chars")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }

                    Spacer(minLength: 4)

                    Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded && !text.isEmpty {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                Text(text)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(10)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.65))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                .allowsHitTesting(false)
        )
        .onAppear {
            if streaming { pulse = true }
        }
        .onChange(of: streaming) { _, nowStreaming in
            pulse = nowStreaming
            if !nowStreaming && !userToggled {
                withAnimation(VibemuxMotion.controlSpring) {
                    isExpanded = false
                }
            }
        }
    }
}

// MARK: - Dark Obsidian Command Execution Card (#0B0C0E)

private struct StructuredCommandCardView: View {
    let command: String
    let output: String?
    let exitCode: Int?
    let truncated: Bool
    let status: StructuredItemStatus

    @Environment(\.colorScheme) private var colorScheme
    @State private var isOutputExpanded: Bool
    @State private var copied = false

    init(command: String, output: String?, exitCode: Int?, truncated: Bool, status: StructuredItemStatus) {
        self.command = command
        self.output = output
        self.exitCode = exitCode
        self.truncated = truncated
        self.status = status
        let shouldStartExpanded = status == .running || (exitCode != nil && exitCode != 0)
        _isOutputExpanded = State(initialValue: shouldStartExpanded)
    }

    private var hasOutput: Bool {
        !(output ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Button {
                    guard hasOutput else { return }
                    PlatformHaptics.lightImpact()
                    withAnimation(VibemuxMotion.controlSpring) {
                        isOutputExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text("$")
                            .font(.system(size: 11.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.emerald)

                        Text(command.isEmpty ? "(command)" : command)
                            .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: .dark))
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)

                        Spacer(minLength: 4)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if status == .running {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(VibemuxTheme.primaryInk(for: .dark))
                } else if let exitCode {
                    let isSuccess = exitCode == 0
                    VibemuxGlassBadge(
                        isSuccess ? "exit 0" : "exit \(exitCode)",
                        tint: isSuccess ? VibemuxTheme.emerald : VibemuxTheme.rose
                    )
                }

                Button {
                    PlatformClipboard.copy(command)
                    copied = true
                    Task {
                        try? await Task.sleep(nanoseconds: 1_200_000_000)
                        copied = false
                    }
                } label: {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: .dark))
                        .frame(width: 22, height: 22)
                }
                .buttonStyle(.plain)
                .help("Copy command")

                if hasOutput {
                    Button {
                        PlatformHaptics.lightImpact()
                        withAnimation(VibemuxMotion.controlSpring) {
                            isOutputExpanded.toggle()
                        }
                    } label: {
                        Image(systemName: isOutputExpanded ? "chevron.down" : "chevron.right")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: .dark))
                            .frame(width: 20, height: 20)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 8.5)

            if isOutputExpanded, let output, !output.isEmpty {
                Divider().overlay(Color.white.opacity(0.08))
                ScrollView([.vertical, .horizontal]) {
                    Text(output)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: .dark).opacity(0.88))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                }
                .frame(maxHeight: 240)

                if truncated {
                    HStack(spacing: 5) {
                        Image(systemName: "scissors")
                            .font(.system(size: 9.5))
                        Text("Command output truncated")
                            .font(.system(size: 10))
                    }
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: .dark))
                    .padding(.horizontal, 10)
                    .padding(.bottom, 7)
                }
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(VibemuxTheme.obsidianCanvas)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(
                    exitCode.map { $0 != 0 ? VibemuxTheme.rose.opacity(0.40) : Color.white.opacity(0.11) }
                        ?? Color.white.opacity(0.11),
                    lineWidth: 1
                )
                .allowsHitTesting(false)
        )
    }
}

// MARK: - Tool Call Card

private struct StructuredToolCallCardView: View {
    let toolName: String
    let inputSummary: String?
    let outputSummary: String?
    let status: StructuredItemStatus

    @Environment(\.colorScheme) private var colorScheme
    @State private var isExpanded = false

    private var hasDetails: Bool {
        !(inputSummary ?? "").isEmpty || !(outputSummary ?? "").isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                guard hasDetails else { return }
                PlatformHaptics.lightImpact()
                withAnimation(VibemuxMotion.controlSpring) {
                    isExpanded.toggle()
                }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "wrench.and.screwdriver")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    Text(toolName)
                        .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)

                    if let inputSummary, !inputSummary.isEmpty, !isExpanded {
                        Text(inputSummary)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }

                    Spacer(minLength: 4)

                    if status == .running {
                        ProgressView().controlSize(.mini)
                    } else if status == .failed {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.rose)
                    } else if status == .completed {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.emerald)
                    }

                    if hasDetails {
                        Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if isExpanded && hasDetails {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                VStack(alignment: .leading, spacing: 6) {
                    if let inputSummary, !inputSummary.isEmpty {
                        Text("INPUT")
                            .font(.system(size: 9, weight: .bold))
                            .tracking(0.5)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(inputSummary)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let outputSummary, !outputSummary.isEmpty {
                        Text("OUTPUT")
                            .font(.system(size: 9, weight: .bold))
                            .tracking(0.5)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(outputSummary)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(10)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(VibemuxTheme.cardSurface(for: colorScheme))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                .allowsHitTesting(false)
        )
    }
}

// MARK: - Interactive Proposed Plan Card

private struct StructuredProposedPlanCardView: View {
    @Bindable var store: VibemuxStore
    let sessionId: String
    let planId: String
    let markdown: String
    let streaming: Bool
    let planStatus: StructuredPlanStatus
    let onRevise: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var isExpanded = true
    @State private var isImplementing = false
    @State private var copied = false

    private var statusTint: Color? {
        switch planStatus {
        case .active: VibemuxTheme.amber
        case .implemented: VibemuxTheme.emerald
        case .superseded: nil
        }
    }

    var body: some View {
        VibemuxGlassCard(
            cornerRadius: 14,
            padding: 13,
            tint: planStatus == .active ? VibemuxTheme.amber : nil
        ) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Button {
                        PlatformHaptics.lightImpact()
                        withAnimation(VibemuxMotion.controlSpring) {
                            isExpanded.toggle()
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "list.bullet.clipboard")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(statusTint ?? VibemuxTheme.secondaryInk(for: colorScheme))
                            Text("Proposed Plan")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            VibemuxGlassBadge(planStatus.displayName, tint: statusTint, monospaced: false)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)

                    Spacer(minLength: 6)

                    VibemuxGlassIconButton(
                        systemImage: copied ? "checkmark" : "doc.on.doc",
                        size: 24,
                        iconSize: 10,
                        accessibilityLabel: "Copy Plan"
                    ) {
                        PlatformClipboard.copy(markdown)
                        copied = true
                        store.showBanner(.info, "Copied plan markdown")
                        Task {
                            try? await Task.sleep(nanoseconds: 1_500_000_000)
                            copied = false
                        }
                    }

                    VibemuxGlassIconButton(
                        systemImage: isExpanded ? "chevron.up" : "chevron.down",
                        size: 24,
                        iconSize: 10,
                        accessibilityLabel: isExpanded ? "Collapse Plan" : "Expand Plan"
                    ) {
                        withAnimation(VibemuxMotion.controlSpring) {
                            isExpanded.toggle()
                        }
                    }
                }

                if isExpanded {
                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                    StructuredMarkdownContentView(markdown: markdown, streaming: streaming)
                }

                if !streaming && planStatus == .active {
                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                    LiquidGlassGroup(spacing: 8) {
                        HStack(spacing: 8) {
                            VibemuxGlassButton(
                                isImplementing ? "Implementing…" : "Implement Plan",
                                systemImage: "play.fill",
                                prominent: true,
                                compact: true
                            ) {
                                isImplementing = true
                                Task {
                                    _ = await store.implementPlan(
                                        sessionId: sessionId,
                                        planId: planId,
                                        target: .sameSession
                                    )
                                    isImplementing = false
                                }
                            }
                            .disabled(isImplementing)

                            VibemuxGlassButton(
                                "New Thread",
                                systemImage: "plus.rectangle.on.rectangle",
                                compact: true
                            ) {
                                isImplementing = true
                                Task {
                                    _ = await store.implementPlan(
                                        sessionId: sessionId,
                                        planId: planId,
                                        target: .newSession
                                    )
                                    isImplementing = false
                                }
                            }
                            .disabled(isImplementing)

                            VibemuxGlassButton(
                                "Revise",
                                systemImage: "pencil",
                                compact: true,
                                tint: VibemuxTheme.amber
                            ) {
                                onRevise()
                            }
                            .disabled(isImplementing)

                            Spacer(minLength: 0)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Interactive Inline Approval Card

private struct StructuredApprovalCardView: View {
    @Bindable var store: VibemuxStore
    let sessionId: String
    let requestId: String
    let approvalKind: StructuredApprovalKind
    let prompt: String
    let reason: String?
    let command: String?
    let path: String?
    let options: [StructuredApprovalOption]
    let decision: StructuredApprovalDecision?
    let status: StructuredItemStatus

    @Environment(\.colorScheme) private var colorScheme
    @State private var isSubmitting = false

    private var isPending: Bool {
        decision == nil && (status == .waiting || status == .pending || status == .running)
    }

    private var effectiveOptions: [StructuredApprovalOption] {
        if !options.isEmpty { return options }
        return [
            StructuredApprovalOption(id: "accept", label: "Accept", decision: .accept),
            StructuredApprovalOption(id: "acceptForSession", label: "Allow for Session", decision: .acceptForSession),
            StructuredApprovalOption(id: "decline", label: "Decline", decision: .decline),
        ]
    }

    var body: some View {
        VibemuxGlassCard(
            cornerRadius: 14,
            padding: 13,
            tint: isPending ? VibemuxTheme.amber : nil
        ) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 6) {
                    Image(systemName: isPending ? "hand.raised.fill" : "checkmark.shield.fill")
                        .font(.system(size: 11.5))
                        .foregroundStyle(isPending ? VibemuxTheme.amber : VibemuxTheme.emerald)

                    Text("Approval · \(approvalKind.displayName)")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

                    Spacer(minLength: 4)

                    if let decision {
                        let decisionTint: Color = (decision == .decline || decision == .cancel)
                            ? VibemuxTheme.rose
                            : VibemuxTheme.emerald
                        VibemuxGlassBadge(decision.displayName, tint: decisionTint, monospaced: false)
                    } else if isPending {
                        VibemuxGlassBadge("Pending", dotColor: VibemuxTheme.amber, tint: VibemuxTheme.amber, monospaced: false)
                    }
                }

                if !prompt.isEmpty {
                    Text(prompt)
                        .font(.system(size: 12.5))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let reason, !reason.isEmpty {
                    Text(reason)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let command, !command.isEmpty {
                    Text("$ \(command)")
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: .dark))
                        .textSelection(.enabled)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(VibemuxTheme.obsidianCanvas))
                } else if let path, !path.isEmpty {
                    VibemuxGlassBadge(path, icon: "doc.text")
                }

                if isPending {
                    LiquidGlassGroup(spacing: 8) {
                        HStack(spacing: 8) {
                            ForEach(effectiveOptions) { option in
                                let isPrimary = option.decision == .accept
                                let isDestructive = option.decision == .decline || option.decision == .cancel
                                VibemuxGlassButton(
                                    option.label,
                                    prominent: isPrimary,
                                    destructive: isDestructive,
                                    compact: true
                                ) {
                                    isSubmitting = true
                                    Task {
                                        _ = await store.resolveApproval(
                                            sessionId: sessionId,
                                            requestId: requestId,
                                            decision: option.decision
                                        )
                                        isSubmitting = false
                                    }
                                }
                                .disabled(isSubmitting)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                    .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// MARK: - Interactive Inline User Input Question Card

private struct StructuredUserInputCardView: View {
    @Bindable var store: VibemuxStore
    let sessionId: String
    let requestId: String
    let questions: [StructuredUserInputQuestion]
    let answers: [String: [String]]?
    let status: StructuredItemStatus

    @Environment(\.colorScheme) private var colorScheme
    @State private var selectedByQuestionId: [String: Set<String>] = [:]
    @State private var customTextByQuestionId: [String: String] = [:]
    @State private var isSubmitting = false

    private var isPending: Bool {
        answers == nil && (status == .waiting || status == .pending || status == .running)
    }

    private var compiledAnswers: [String: [String]] {
        var result: [String: [String]] = [:]
        for q in questions {
            var values = Array(selectedByQuestionId[q.id] ?? []).sorted()
            if let custom = customTextByQuestionId[q.id]?.trimmingCharacters(in: .whitespacesAndNewlines),
               !custom.isEmpty
            {
                values.append(custom)
            }
            if !values.isEmpty {
                result[q.id] = values
            }
        }
        return result
    }

    var body: some View {
        VibemuxGlassCard(
            cornerRadius: 14,
            padding: 13,
            tint: isPending ? VibemuxTheme.amber : nil
        ) {
            VStack(alignment: .leading, spacing: 11) {
                HStack(spacing: 6) {
                    Image(systemName: "questionmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(isPending ? VibemuxTheme.amber : VibemuxTheme.emerald)
                    Text("Input Requested")
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 4)
                    if answers != nil {
                        VibemuxGlassBadge("Answered", tint: VibemuxTheme.emerald, monospaced: false)
                    } else if isPending {
                        VibemuxGlassBadge("Waiting", dotColor: VibemuxTheme.amber, tint: VibemuxTheme.amber, monospaced: false)
                    }
                }

                ForEach(questions) { question in
                    VStack(alignment: .leading, spacing: 6) {
                        if let header = question.header, !header.isEmpty {
                            Text(header.uppercased())
                                .font(.system(size: 9.5, weight: .bold))
                                .tracking(0.5)
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        }

                        Text(question.question)
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)

                        if let resolved = answers?[question.id], !resolved.isEmpty {
                            HStack(spacing: 6) {
                                ForEach(resolved, id: \.self) { ans in
                                    VibemuxGlassBadge(ans, tint: VibemuxTheme.emerald, monospaced: false)
                                }
                            }
                        } else if isPending {
                            if let options = question.options, !options.isEmpty {
                                VStack(alignment: .leading, spacing: 5) {
                                    ForEach(options) { option in
                                        let selected = selectedByQuestionId[question.id]?.contains(option.label) == true
                                        Button {
                                            PlatformHaptics.lightImpact()
                                            toggleOption(option.label, for: question)
                                        } label: {
                                            HStack(spacing: 8) {
                                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                                    .font(.system(size: 12))
                                                    .foregroundStyle(
                                                        selected
                                                            ? VibemuxTheme.emerald
                                                            : VibemuxTheme.tertiaryInk(for: colorScheme)
                                                    )
                                                VStack(alignment: .leading, spacing: 1) {
                                                    Text(option.label)
                                                        .font(.system(size: 12, weight: selected ? .semibold : .medium))
                                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                    if let desc = option.description, !desc.isEmpty {
                                                        Text(desc)
                                                            .font(.system(size: 10.5))
                                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                    }
                                                }
                                                Spacer(minLength: 4)
                                            }
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 7)
                                            .background(
                                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                                    .fill(
                                                        selected
                                                            ? VibemuxTheme.emerald.opacity(0.14)
                                                            : VibemuxTheme.subtleFill(for: colorScheme)
                                                    )
                                            )
                                            .overlay(
                                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                                    .strokeBorder(
                                                        selected
                                                            ? VibemuxTheme.emerald.opacity(0.45)
                                                            : VibemuxTheme.hairline(for: colorScheme),
                                                        lineWidth: 0.75
                                                    )
                                            )
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }

                            if question.isOther == true || (question.options ?? []).isEmpty {
                                VibemuxGlassTextField(
                                    question.isOther == true ? "Or type another answer…" : "Type your answer…",
                                    text: Binding(
                                        get: { customTextByQuestionId[question.id] ?? "" },
                                        set: { customTextByQuestionId[question.id] = $0 }
                                    ),
                                    isSecure: question.isSecret == true,
                                    compact: true
                                )
                            }
                        }
                    }
                }

                if isPending {
                    HStack {
                        Spacer()
                        VibemuxGlassButton(
                            isSubmitting ? "Submitting…" : "Submit",
                            systemImage: "paperplane.fill",
                            prominent: true,
                            compact: true
                        ) {
                            let payload = compiledAnswers
                            guard !payload.isEmpty else { return }
                            isSubmitting = true
                            Task {
                                _ = await store.resolveApproval(
                                    sessionId: sessionId,
                                    requestId: requestId,
                                    answers: payload
                                )
                                isSubmitting = false
                            }
                        }
                        .disabled(isSubmitting || compiledAnswers.isEmpty)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func toggleOption(_ label: String, for question: StructuredUserInputQuestion) {
        var current = selectedByQuestionId[question.id] ?? []
        if question.multiSelect == true {
            if current.contains(label) {
                current.remove(label)
            } else {
                current.insert(label)
            }
        } else {
            current = current.contains(label) ? [] : [label]
        }
        selectedByQuestionId[question.id] = current
    }
}

// MARK: - Provider Handoff Divider Pill

private struct StructuredHandoffDividerView: View {
    let fromHarness: HarnessId
    let toHarness: HarnessId
    let fromModel: String?
    let toModel: String?
    let summary: String

    @Environment(\.colorScheme) private var colorScheme
    @State private var showSummary = false

    private var label: String {
        let fromText = fromModel.map { "\(fromHarness.displayName) (\($0))" } ?? fromHarness.displayName
        let toText = toModel.map { "\(toHarness.displayName) (\($0))" } ?? toHarness.displayName
        return "Switched \(fromText) → \(toText) · Context handed off"
    }

    var body: some View {
        VStack(spacing: 6) {
            HStack(spacing: 10) {
                Rectangle()
                    .fill(VibemuxTheme.hairline(for: colorScheme))
                    .frame(height: 1)

                Button {
                    guard !summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
                    PlatformHaptics.lightImpact()
                    withAnimation(VibemuxMotion.controlSpring) {
                        showSummary.toggle()
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.left.arrow.right")
                            .font(.system(size: 9.5, weight: .semibold))
                        Text(label)
                            .font(.system(size: 10.5, weight: .medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(VibemuxTheme.subtleFill(for: colorScheme)))
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            .allowsHitTesting(false)
                    )
                }
                .buttonStyle(.plain)

                Rectangle()
                    .fill(VibemuxTheme.hairline(for: colorScheme))
                    .frame(height: 1)
            }

            if showSummary, !summary.isEmpty {
                VibemuxGlassCard(cornerRadius: 10, padding: 10) {
                    Text(summary)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .padding(.vertical, 4)
    }
}

// MARK: - Crisp Markdown Renderer (Reusing ChatMarkdownParser)

private struct StructuredMarkdownContentView: View {
    let markdown: String
    let streaming: Bool

    @Environment(\.colorScheme) private var colorScheme
    @State private var cursorPulse = false

    var body: some View {
        let segments = ChatMarkdownParser.parse(markdown)
        VStack(alignment: .leading, spacing: 8) {
            if segments.isEmpty && streaming {
                streamingCursor
            } else {
                ForEach(Array(segments.enumerated()), id: \.offset) { idx, segment in
                    let isLast = idx == segments.count - 1
                    switch segment {
                    case .prose(let prose):
                        proseView(prose, showCursor: streaming && isLast)
                    case .codeBlock(let language, let code):
                        codeBlockView(language: language, code: code)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear {
            if streaming { cursorPulse = true }
        }
        .onChange(of: streaming) { _, nowStreaming in
            cursorPulse = nowStreaming
        }
    }

    private var streamingCursor: some View {
        RoundedRectangle(cornerRadius: 1.5, style: .continuous)
            .fill(VibemuxTheme.primaryInk(for: colorScheme))
            .frame(width: 6, height: 14)
            .opacity(cursorPulse ? 0.20 : 0.90)
            .animation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true), value: cursorPulse)
    }

    private func proseView(_ prose: String, showCursor: Bool) -> some View {
        let lines = prose.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        return VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { idx, rawLine in
                let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
                if trimmed.isEmpty {
                    Spacer().frame(height: 3)
                } else if trimmed.hasPrefix("### ") {
                    inlineText(String(trimmed.dropFirst(4)))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.top, 4)
                } else if trimmed.hasPrefix("## ") {
                    inlineText(String(trimmed.dropFirst(3)))
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.top, 5)
                } else if trimmed.hasPrefix("# ") {
                    inlineText(String(trimmed.dropFirst(2)))
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .padding(.top, 6)
                } else if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("•")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        inlineText(String(trimmed.dropFirst(2)))
                            .font(.system(size: 13))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    }
                    .padding(.leading, 4)
                } else if trimmed.hasPrefix("> ") {
                    HStack(alignment: .top, spacing: 8) {
                        Rectangle()
                            .fill(VibemuxTheme.hairline(for: colorScheme))
                            .frame(width: 2)
                        inlineText(String(trimmed.dropFirst(2)))
                            .font(.system(size: 12.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .padding(.leading, 2)
                } else {
                    HStack(alignment: .lastTextBaseline, spacing: 4) {
                        inlineText(rawLine)
                            .font(.system(size: 13))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        if showCursor && idx == lines.count - 1 {
                            streamingCursor
                        }
                    }
                }
            }
        }
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inlineText(_ line: String) -> Text {
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace
        )
        if let attr = try? AttributedString(markdown: line, options: options) {
            return Text(attr)
        }
        return Text(line)
    }

    private func codeBlockView(language: String?, code: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text((language ?? "code").uppercased())
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: .dark))
                Spacer()
                Button {
                    PlatformClipboard.copy(code)
                } label: {
                    HStack(spacing: 3) {
                        Image(systemName: "doc.on.doc")
                            .font(.system(size: 9.5))
                        Text("Copy")
                            .font(.system(size: 10, weight: .medium))
                    }
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: .dark))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(Color.white.opacity(0.03))

            Divider().overlay(Color.white.opacity(0.07))

            ScrollView(.horizontal, showsIndicators: true) {
                Text(code)
                    .font(.system(size: 11.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: .dark))
                    .textSelection(.enabled)
                    .padding(10)
            }
        }
        .background(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(VibemuxTheme.obsidianCanvas)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(Color.white.opacity(0.10), lineWidth: 1)
                .allowsHitTesting(false)
        )
    }
}
