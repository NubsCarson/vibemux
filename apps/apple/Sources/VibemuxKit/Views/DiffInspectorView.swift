import SwiftUI

public struct DiffInspectorView: View {
    public enum Tab: String, CaseIterable, Identifiable {
        case files = "Files"
        case changes = "Changes"
        case checkpoints = "Checkpoints"
        public var id: String { rawValue }
    }

    @Bindable var store: VibemuxStore
    public let embeddedInInspector: Bool
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    @State private var selectedTab: Tab = .files
    @State private var selectedFilePath: String?
    @State private var selectedReviewFilePath: String?
    @State private var pendingRevertFilePath: String?
    @State private var pendingRestoreCheckpoint: SessionCheckpointRecord?
    @State private var pendingRollbackTurn: Int?
    @State private var commentingLineId: Int?
    @State private var commentDraft = ""
    @State private var hoveredLineId: Int?
    @State private var isSendingComments = false
    @State private var showGitShipSheet = false
    @State private var initialShipAction: GitShipActionKind = .commitPushPr
    @FocusState private var commentFieldFocused: Bool

    public init(store: VibemuxStore, embeddedInInspector: Bool = false) {
        self.store = store
        self.embeddedInInspector = embeddedInInspector
    }

    private var activeGitShipStatus: GitShipStatus? {
        guard let sid = store.selectedSessionId else { return nil }
        return store.gitShipStatus(for: sid)
    }

    public var body: some View {
        VStack(spacing: 0) {
            inspectorHeader
            Divider().opacity(0.35)

            if let error = store.diffError {
                errorBanner(error)
            }

            if store.isLoadingDiff && store.currentDiff == nil && store.checkpoints.isEmpty && store.diffReviewFiles.isEmpty {
                Spacer()
                ProgressView()
                    .controlSize(.small)
                Spacer()
            } else {
                switch selectedTab {
                case .files:
                    filesReviewView
                case .changes:
                    changesView
                case .checkpoints:
                    checkpointsView
                }
            }
        }
        .background(embeddedInInspector ? Color.clear : VibemuxTheme.canvasBackground(for: colorScheme))
        .sheet(isPresented: $showGitShipSheet) {
            if let sid = store.selectedSessionId {
                GitShipSheetView(
                    store: store,
                    sessionId: sid,
                    initialAction: initialShipAction
                )
                .preferredColorScheme(store.appAppearance.colorScheme)
            }
        }
        .onAppear {
            if let sid = store.selectedSessionId, store.gitShipStatus(for: sid) == nil {
                Task { _ = await store.refreshGitShipStatus(sessionId: sid, silent: true) }
            }
            if let pid = store.selectedProject?.id {
                Task { await store.fetchDiffFiles(projectId: pid) }
            }
        }
        .alert(
            "Revert File Changes?",
            isPresented: Binding(
                get: { pendingRevertFilePath != nil },
                set: { if !$0 { pendingRevertFilePath = nil } }
            )
        ) {
            Button("Cancel", role: .cancel) {
                pendingRevertFilePath = nil
            }
            Button("Revert", role: .destructive) {
                if let path = pendingRevertFilePath, let pid = store.selectedProject?.id {
                    pendingRevertFilePath = nil
                    Task { _ = await store.performDiffFileAction(projectId: pid, path: path, action: .revert) }
                }
            }
        } message: {
            Text("Discard all unstaged modifications to \(pendingRevertFilePath ?? "this file")? This cannot be undone.")
        }
        .alert(
            "Restore Checkpoint?",
            isPresented: Binding(
                get: { pendingRestoreCheckpoint != nil },
                set: { if !$0 { pendingRestoreCheckpoint = nil } }
            ),
            presenting: pendingRestoreCheckpoint
        ) { cp in
            Button("Cancel", role: .cancel) {
                pendingRestoreCheckpoint = nil
            }
            Button("Restore", role: .destructive) {
                pendingRestoreCheckpoint = nil
                if let sid = store.selectedSessionId {
                    Task {
                        _ = await store.restoreCheckpoint(
                            sessionId: sid,
                            checkpointId: cp.id,
                            force: false,
                            rollbackConversation: false
                        )
                    }
                }
            }
        } message: { cp in
            Text("Restore worktree to checkpoint turn \(cp.turn) (\(cp.id))?")
        }
        .alert(
            "Rollback to Turn \(pendingRollbackTurn ?? 0)?",
            isPresented: Binding(
                get: { pendingRollbackTurn != nil },
                set: { if !$0 { pendingRollbackTurn = nil } }
            )
        ) {
            Button("Cancel", role: .cancel) {
                pendingRollbackTurn = nil
            }
            Button("Rollback", role: .destructive) {
                if let turn = pendingRollbackTurn {
                    pendingRollbackTurn = nil
                    Task { _ = await store.rollbackSelectedSession(to: turn) }
                }
            }
        } message: {
            Text("This restores the session's worktree to checkpoint turn \(pendingRollbackTurn ?? 0) and records a new rollback checkpoint.")
        }
    }

    // MARK: - Header

    private var inspectorHeader: some View {
        HStack(spacing: 8) {
            VibemuxGlassSegmentedControl(
                options: Tab.allCases,
                selection: $selectedTab,
                size: .compact
            ) { tab in
                tab.rawValue
            }

            Spacer()

            LiquidGlassGroup(spacing: 6) {
                HStack(spacing: 6) {
                    VibemuxGlassIconButton(
                        systemImage: "arrow.clockwise",
                        size: 24,
                        iconSize: 10.5,
                        accessibilityLabel: "Refresh Diff & Checkpoints"
                    ) {
                        Task {
                            await store.loadDiffAndCheckpoints()
                            if let pid = store.selectedProject?.id {
                                await store.fetchDiffFiles(projectId: pid)
                            }
                        }
                    }
                    .help("Refresh Diff & Checkpoints")

                    if embeddedInInspector {
                        VibemuxGlassIconButton(
                            systemImage: "xmark",
                            size: 24,
                            iconSize: 10,
                            accessibilityLabel: "Close Diff Inspector"
                        ) {
                            store.toggleDiffInspector()
                        }
                        .help("Close Diff Inspector (⌘D)")
                    }
                }
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 44)
    }

    // MARK: - Error Banner (Surfaces 409 WORKTREE_SHARED Cleanly)

    private func errorBanner(_ message: String) -> some View {
        let isSharedConflict = message.contains("WORKTREE_SHARED")
        return HStack(alignment: .top, spacing: 8) {
            Image(systemName: isSharedConflict ? "exclamationmark.shield.fill" : "exclamationmark.triangle.fill")
                .font(.system(size: 12))
                .foregroundStyle(isSharedConflict ? VibemuxTheme.amber : VibemuxTheme.rose)
                .padding(.top, 1)

            VStack(alignment: .leading, spacing: 2) {
                if isSharedConflict {
                    Text("Shared Worktree Guard (409)")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.amber)
                }
                Text(message)
                    .font(.system(size: 11.5))
                    .foregroundStyle(.primary.opacity(0.9))
                    .textSelection(.enabled)
            }
            Spacer(minLength: 4)
        }
        .padding(10)
        .background((isSharedConflict ? VibemuxTheme.amber : VibemuxTheme.rose).opacity(0.12))
        .overlay(alignment: .bottom) {
            Rectangle().fill(VibemuxTheme.hairline(for: colorScheme)).frame(height: 0.5)
        }
    }

    // MARK: - Changes Tab

    private var changesView: some View {
        VStack(spacing: 0) {
            scopeAndShipHeaderBar

            if store.activeDiffScope == .turn {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                turnRangeBar
            }
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            if let diff = store.currentDiff {
                if diff.files.isEmpty && diff.patch.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    emptyDiffState
                } else {
                    if !diff.files.isEmpty {
                        fileStatsList(diff.files)
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                    }
                    unifiedPatchView(diff)
                }
            } else {
                emptyDiffState
            }
        }
    }

    private var scopeAndShipHeaderBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                VibemuxGlassSegmentedControl(
                    options: GitDiffScope.allCases,
                    selection: Binding(
                        get: { store.activeDiffScope },
                        set: { nextScope in
                            selectedFilePath = nil
                            store.setDiffScope(nextScope)
                        }
                    ),
                    size: .compact,
                    fullWidth: true
                ) { scope in
                    scope.displayName
                }
            }

            if let status = activeGitShipStatus, status.isRepo {
                gitShipActionBar(status: status)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func gitShipActionBar(status: GitShipStatus) -> some View {
        let primaryAction = status.quickAction.shipActionKind ?? .commit
        let isActionable = status.quickAction != .none

        return HStack(spacing: 7) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Image(systemName: "arrow.triangle.branch")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text(status.branch ?? "detached")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)

                    if status.aheadCount > 0 {
                        Text("↑\(status.aheadCount)")
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.emerald)
                    }
                    if status.behindCount > 0 {
                        Text("↓\(status.behindCount)")
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.amber)
                    }
                }

                if let pr = status.pr, let url = URL(string: pr.url) {
                    Button {
                        openURL(url)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.up.right.square")
                                .font(.system(size: 9))
                            Text("PR #\(pr.number) · \(pr.isDraft ? "Draft" : pr.state.rawValue.capitalized)")
                                .font(.system(size: 10, weight: .medium))
                                .lineLimit(1)
                        }
                        .foregroundStyle(VibemuxTheme.emerald)
                    }
                    .buttonStyle(.plain)
                } else if let hint = status.quickActionHint, !hint.isEmpty {
                    Text(hint)
                        .font(.system(size: 10))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .lineLimit(1)
                } else if status.dirty {
                    Text("\(status.files.count) changed file\(status.files.count == 1 ? "" : "s")")
                        .font(.system(size: 10))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }

            Spacer(minLength: 4)

            // 1-Click Git Ship Split CTA (Primary button + Split menu for alternate actions)
            HStack(spacing: 3) {
                VibemuxGlassButton(
                    status.quickAction == .none ? "Git Ship" : status.quickAction.displayTitle,
                    systemImage: status.quickAction.sfSymbol,
                    prominent: isActionable,
                    compact: true
                ) {
                    initialShipAction = primaryAction
                    showGitShipSheet = true
                }
                .disabled(store.isRunningGitShip)

                Menu {
                    ForEach(GitShipActionKind.allCases) { kind in
                        Button {
                            PlatformHaptics.lightImpact()
                            initialShipAction = kind
                            showGitShipSheet = true
                        } label: {
                            Label(kind.displayTitle, systemImage: kind.sfSymbol)
                        }
                    }
                } label: {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 9.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(VibemuxTheme.subtleFill(for: colorScheme)))
                        .overlay(
                            Circle()
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                .allowsHitTesting(false)
                        )
                }
                #if os(macOS)
                .menuStyle(.borderlessButton)
                #endif
                .fixedSize()
                .help("Choose Git Ship action")
            }
        }
    }

    private var turnRangeBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 4) {
                Text("From")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .fixedSize()
                Picker("From", selection: Binding(
                    get: { store.diffFromTurn ?? -1 },
                    set: { newVal in
                        store.diffFromTurn = newVal == -1 ? nil : newVal
                        Task { await store.loadDiffAndCheckpoints() }
                    }
                )) {
                    Text("Latest").tag(-1)
                    ForEach(store.checkpoints) { cp in
                        Text("Turn \(cp.turn)").tag(cp.turn)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .controlSize(.small)
            }

            Image(systemName: "arrow.right")
                .font(.system(size: 10))
                .foregroundStyle(.tertiary)

            HStack(spacing: 4) {
                Text("To")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .fixedSize()
                Picker("To", selection: Binding(
                    get: { store.diffToTurn ?? -1 },
                    set: { newVal in
                        store.diffToTurn = newVal == -1 ? nil : newVal
                        Task { await store.loadDiffAndCheckpoints() }
                    }
                )) {
                    Text("Working Tree").tag(-1)
                    ForEach(store.checkpoints) { cp in
                        Text("Turn \(cp.turn)").tag(cp.turn)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .controlSize(.small)
            }

            Spacer(minLength: 4)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }

    private func fileStatsList(_ files: [DiffFileStat]) -> some View {
        let allComments = store.diffComments()
        return ScrollView {
            VStack(spacing: 2) {
                ForEach(files) { file in
                    let isSelected = selectedFilePath == file.path
                    let fileCommentCount = allComments.filter { $0.filePath == file.path }.count
                    Button {
                        selectedFilePath = isSelected ? nil : file.path
                    } label: {
                        HStack(spacing: 6) {
                            Text(file.path)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(.primary)
                                .lineLimit(1)
                                .truncationMode(.middle)

                            Spacer(minLength: 4)

                            if fileCommentCount > 0 {
                                VibemuxGlassBadge("\(fileCommentCount)", icon: "text.bubble.fill")
                            }

                            if file.additions > 0 {
                                Text("+\(file.additions)")
                                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.diffAdditionForeground(for: colorScheme))
                                    .fixedSize()
                            }
                            if file.deletions > 0 {
                                Text("-\(file.deletions)")
                                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.diffDeletionForeground(for: colorScheme))
                                    .fixedSize()
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(isSelected ? VibemuxTheme.selectionFill(for: colorScheme) : .clear)
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 6)
        }
        .frame(height: min(CGFloat(files.count) * 32 + 16, 148))
    }

    private func unifiedPatchView(_ diff: SessionDiffResult) -> some View {
        let patchText = filteredPatch(diff.patch, filePath: selectedFilePath)
        let parsedLines = DiffPatchParser.parse(patchText, fallbackFilePath: selectedFilePath ?? diff.files.first?.path)
        let comments = store.diffComments()

        return VStack(spacing: 0) {
            if diff.truncated {
                HStack(spacing: 6) {
                    Image(systemName: "scissors")
                        .font(.system(size: 10.5))
                    Text("Diff output truncated by daemon")
                        .font(.system(size: 11))
                    Spacer()
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 5)
                .background(VibemuxTheme.subtleFill(for: colorScheme))
            }

            HStack(spacing: 6) {
                Image(systemName: "text.bubble")
                    .font(.system(size: 10))
                    .foregroundStyle(.tertiary)
                Text("Click any diff line to add an inline review comment")
                    .font(.system(size: 10.5))
                    .foregroundStyle(.tertiary)
                Spacer()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 5)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.45))

            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(parsedLines) { parsed in
                        let lineComments: [DiffReviewComment] = {
                            guard let anchor = parsed.anchorLineNumber else { return [] }
                            return comments.filter {
                                $0.filePath == parsed.filePath
                                    && $0.lineNumber == anchor
                                    && $0.lineKind == parsed.kind
                            }
                        }()

                        diffLineRow(parsed, hasComments: !lineComments.isEmpty)

                        if !lineComments.isEmpty {
                            ForEach(lineComments) { comment in
                                inlineCommentPill(comment)
                            }
                        }

                        if commentingLineId == parsed.id, let anchor = parsed.anchorLineNumber {
                            inlineCommentEditor(for: parsed, lineNumber: anchor)
                        }
                    }
                }
                .padding(.vertical, 8)
            }
            .background(VibemuxTheme.terminalSurface(for: colorScheme))

            if !comments.isEmpty {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                sendReviewCommentsBar(comments: comments)
            }
        }
    }

    private func diffLineRow(_ line: ParsedDiffLine, hasComments: Bool) -> some View {
        let fg: Color
        let bg: Color
        let weight: Font.Weight

        switch line.kind {
        case .fileHeader:
            fg = .secondary
            bg = VibemuxTheme.subtleFill(for: colorScheme)
            weight = .semibold
        case .hunkHeader:
            fg = VibemuxTheme.workingBlue
            bg = VibemuxTheme.workingBlue.opacity(0.08)
            weight = .medium
        case .addition:
            fg = VibemuxTheme.diffAdditionForeground(for: colorScheme)
            bg = VibemuxTheme.emerald.opacity(colorScheme == .dark ? 0.11 : 0.14)
            weight = .regular
        case .deletion:
            fg = VibemuxTheme.diffDeletionForeground(for: colorScheme)
            bg = VibemuxTheme.rose.opacity(colorScheme == .dark ? 0.11 : 0.14)
            weight = .regular
        case .context:
            fg = .primary.opacity(0.84)
            bg = .clear
            weight = .regular
        }

        let isHovered = hoveredLineId == line.id
        let isEditing = commentingLineId == line.id
        let gutterNum = line.anchorLineNumber.map(String.init) ?? ""

        return Button {
            guard line.isCommentable else { return }
            PlatformHaptics.lightImpact()
            withAnimation(.easeInOut(duration: 0.16)) {
                if commentingLineId == line.id {
                    commentingLineId = nil
                    commentDraft = ""
                } else {
                    commentingLineId = line.id
                    commentDraft = ""
                    commentFieldFocused = true
                }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                HStack(spacing: 3) {
                    if line.isCommentable {
                        Image(systemName: hasComments ? "text.bubble.fill" : "plus.bubble")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(
                                hasComments
                                    ? VibemuxTheme.cyan
                                    : (isHovered || isEditing ? Color.accentColor : Color.secondary.opacity(0.28))
                            )
                            .frame(width: 12)
                    } else {
                        Color.clear.frame(width: 12, height: 1)
                    }

                    Text(gutterNum)
                        .font(.system(size: 9.5, design: .monospaced))
                        .foregroundStyle(.secondary.opacity(0.45))
                        .frame(width: 28, alignment: .trailing)
                }

                Text(line.rawText.isEmpty ? " " : line.rawText)
                    .font(.system(size: 11.5, weight: weight, design: .monospaced))
                    .foregroundStyle(fg)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(
                isEditing
                    ? Color.accentColor.opacity(colorScheme == .dark ? 0.16 : 0.12)
                    : (isHovered && line.isCommentable ? VibemuxTheme.selectionFill(for: colorScheme).opacity(0.55) : bg)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!line.isCommentable)
        #if os(macOS)
        .onHover { hovering in
            if line.isCommentable {
                hoveredLineId = hovering ? line.id : (hoveredLineId == line.id ? nil : hoveredLineId)
            }
        }
        #endif
    }

    private func inlineCommentEditor(for line: ParsedDiffLine, lineNumber: Int) -> some View {
        let canSave = !commentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty

        return VibemuxGlassCard(cornerRadius: 12, padding: 10, useGlass: true) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "text.bubble.fill")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text("\(line.filePath):\(lineNumber)")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                }

                TextField("Leave an inline review note for the agent…", text: $commentDraft, axis: .vertical)
                    .font(.system(size: 12))
                    .lineLimit(2 ... 5)
                    .focused($commentFieldFocused)
                    .vibemuxGlassField(
                        colorScheme: colorScheme,
                        cornerRadius: 9,
                        isFocused: commentFieldFocused,
                        compact: true
                    )
                    .onSubmit {
                        saveInlineComment(for: line, lineNumber: lineNumber)
                    }

                LiquidGlassGroup(spacing: 8) {
                    HStack(spacing: 8) {
                        Spacer()
                        VibemuxGlassButton("Cancel", compact: true) {
                            withAnimation(.easeInOut(duration: 0.14)) {
                                commentingLineId = nil
                                commentDraft = ""
                            }
                        }

                        VibemuxGlassButton("Add Comment", prominent: true, compact: true) {
                            saveInlineComment(for: line, lineNumber: lineNumber)
                        }
                        .disabled(!canSave)
                    }
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
    }

    private func saveInlineComment(for line: ParsedDiffLine, lineNumber: Int) {
        let trimmed = commentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let comment = DiffReviewComment(
            filePath: line.filePath,
            lineNumber: lineNumber,
            lineKind: line.kind,
            linePreview: line.rawText,
            body: trimmed
        )
        store.addDiffComment(comment)
        PlatformHaptics.success()
        withAnimation(.easeInOut(duration: 0.16)) {
            commentingLineId = nil
            commentDraft = ""
        }
    }

    private func inlineCommentPill(_ comment: DiffReviewComment) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "text.bubble.fill")
                .font(.system(size: 10.5))
                .foregroundStyle(VibemuxTheme.cyan)
                .padding(.top, 2)

            VStack(alignment: .leading, spacing: 3) {
                Text(comment.locationLabel)
                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.cyan)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Text(comment.body)
                    .font(.system(size: 12))
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Spacer(minLength: 4)

            Button {
                PlatformHaptics.lightImpact()
                withAnimation(.easeInOut(duration: 0.14)) {
                    store.removeDiffComment(id: comment.id)
                }
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(.secondary)
                    .frame(width: 18, height: 18)
            }
            .buttonStyle(.plain)
            .help("Delete review comment")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .fill(VibemuxTheme.cyan.opacity(colorScheme == .dark ? 0.14 : 0.11))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .strokeBorder(VibemuxTheme.cyan.opacity(0.32), lineWidth: 0.75)
        )
        .padding(.leading, 36)
        .padding(.trailing, 10)
        .padding(.vertical, 4)
    }

    private func sendReviewCommentsBar(comments: [DiffReviewComment]) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text("\(comments.count) inline comment\(comments.count == 1 ? "" : "s")")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("Line-pinned review ready")
                    .font(.system(size: 10))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }

            Spacer(minLength: 6)

            LiquidGlassGroup(spacing: 8) {
                HStack(spacing: 8) {
                    VibemuxGlassButton("Clear", compact: true) {
                        if let sid = store.selectedSessionId {
                            store.diffCommentsBySession.removeValue(forKey: sid)
                        }
                    }

                    Button {
                        PlatformHaptics.success()
                        Task {
                            isSendingComments = true
                            _ = await store.sendDiffCommentsToActiveSession()
                            isSendingComments = false
                        }
                    } label: {
                        Label(
                            isSendingComments
                                ? "Sending…"
                                : "Send \(comments.count) to Agent",
                            systemImage: "paperplane.fill"
                        )
                        .lineLimit(1)
                        .fixedSize()
                    }
                    .vibemuxPillButton(prominent: true, compact: true)
                    .disabled(isSendingComments || store.selectedSession == nil)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme))
    }

    private func filteredPatch(_ patch: String, filePath: String?) -> String {
        guard let filePath else { return patch }
        let chunks = patch.components(separatedBy: "\ndiff --git ")
        guard chunks.count > 1 else { return patch }
        for (idx, chunk) in chunks.enumerated() {
            let full = idx == 0 ? chunk : "diff --git " + chunk
            if full.contains("b/\(filePath)") || full.contains("a/\(filePath)") {
                return full
            }
        }
        return patch
    }

    private var emptyDiffState: some View {
        VStack(spacing: 10) {
            Spacer()
            Image(systemName: "checkmark.circle")
                .font(.system(size: 22, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 48, height: 48)
                .vibemuxGlassCircle(interactive: false)
            Text("Working tree clean")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            Text("No file modifications in the selected turn range.")
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            Spacer()
        }
        .padding(20)
    }

    // MARK: - Checkpoints Tab

    private var checkpointsView: some View {
        Group {
            if store.checkpoints.isEmpty {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.system(size: 22, weight: .light))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 48, height: 48)
                        .vibemuxGlassCircle(interactive: false)
                    Text("No checkpoints yet")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text("Turn checkpoints are captured automatically as the session runs.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .multilineTextAlignment(.center)
                    Spacer()
                }
                .padding(24)
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(store.checkpoints.reversed()) { cp in
                            VibemuxGlassCard(cornerRadius: 12, padding: 11) {
                                VStack(alignment: .leading, spacing: 7) {
                                    HStack(spacing: 6) {
                                        Text("Turn \(cp.turn)")
                                            .font(.system(size: 12.5, weight: .semibold))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                            .fixedSize()
                                        VibemuxGlassBadge(cp.shortSha)
                                        Spacer(minLength: 4)
                                        Text(VibemuxFormat.relativeTime(fromEpochMs: cp.createdAt))
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                            .lineLimit(1)
                                            .fixedSize()
                                    }

                                    if !cp.label.isEmpty {
                                        Text(cp.label)
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .lineLimit(2)
                                    }

                                    LiquidGlassGroup(spacing: 8) {
                                        HStack(spacing: 8) {
                                            VibemuxGlassButton("Inspect Diff", compact: true) {
                                                store.activeDiffScope = .turn
                                                store.diffFromTurn = cp.turn
                                                store.diffToTurn = nil
                                                selectedTab = .changes
                                                Task {
                                                    await store.loadDiffAndCheckpoints(
                                                        scope: .turn,
                                                        fromTurn: cp.turn,
                                                        toTurn: nil
                                                    )
                                                }
                                            }

                                            Spacer(minLength: 4)

                                            VibemuxGlassButton(
                                                "Restore",
                                                compact: true,
                                                tint: VibemuxTheme.workingBlue
                                            ) {
                                                pendingRestoreCheckpoint = cp
                                            }

                                            VibemuxGlassButton(
                                                "Rollback to Turn \(cp.turn)",
                                                compact: true,
                                                tint: VibemuxTheme.amber
                                            ) {
                                                pendingRollbackTurn = cp.turn
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .padding(12)
                }
            }
        }
    }

    // MARK: - Wave 2B: File-Level Diff Review (Stage / Unstage / Revert)

    private var filesReviewView: some View {
        let files = store.diffReviewFiles
        let activeFile: DiffReviewFile? = {
            if let path = selectedReviewFilePath, let match = files.first(where: { $0.path == path }) {
                return match
            }
            return files.first
        }()

        return Group {
            if store.isLoadingDiffFiles && files.isEmpty {
                VStack {
                    Spacer()
                    ProgressView().controlSize(.small)
                    Spacer()
                }
            } else if files.isEmpty {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "checkmark.circle")
                        .font(.system(size: 26, weight: .light))
                        .foregroundStyle(VibemuxTheme.emerald)
                    Text("Working tree clean")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    if !store.diffReviewBranch.isEmpty {
                        Text("Branch: \(store.diffReviewBranch)")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    Spacer()
                }
                .frame(maxWidth: .infinity)
            } else {
                VStack(spacing: 0) {
                    // Changed files list
                    ScrollView {
                        LazyVStack(spacing: 4) {
                            ForEach(files) { file in
                                let isSelected = activeFile?.path == file.path
                                let isBusy = store.busyDiffFilePath == file.path
                                HStack(spacing: 7) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack(spacing: 5) {
                                            Text(file.fileName)
                                                .font(.system(size: 12, weight: isSelected ? .semibold : .medium, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                .lineLimit(1)

                                            if file.staged {
                                                Text("STAGED")
                                                    .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                                                    .foregroundStyle(VibemuxTheme.emerald)
                                                    .padding(.horizontal, 4.5)
                                                    .padding(.vertical, 1)
                                                    .background(VibemuxTheme.emerald.opacity(0.16), in: Capsule())
                                            }
                                            if file.unstaged {
                                                Text("UNSTAGED")
                                                    .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                                                    .foregroundStyle(VibemuxTheme.amber)
                                                    .padding(.horizontal, 4.5)
                                                    .padding(.vertical, 1)
                                                    .background(VibemuxTheme.amber.opacity(0.16), in: Capsule())
                                            }
                                        }

                                        if !file.directoryPath.isEmpty {
                                            Text(file.directoryPath)
                                                .font(.system(size: 10, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                                .lineLimit(1)
                                                .truncationMode(.head)
                                        }
                                    }

                                    Spacer(minLength: 4)

                                    HStack(spacing: 4) {
                                        if file.additions > 0 {
                                            Text("+\(file.additions)")
                                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.emerald)
                                        }
                                        if file.deletions > 0 {
                                            Text("-\(file.deletions)")
                                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.rose)
                                        }
                                    }

                                    if let pid = store.selectedProject?.id {
                                        if isBusy {
                                            ProgressView().controlSize(.mini)
                                        } else {
                                            Button {
                                                let action: DiffFileActionKind = file.staged && !file.unstaged ? .unstage : .stage
                                                Task { _ = await store.performDiffFileAction(projectId: pid, path: file.path, action: action) }
                                            } label: {
                                                Text(file.staged && !file.unstaged ? "Unstage" : "Stage")
                                                    .font(.system(size: 10, weight: .semibold))
                                                    .foregroundStyle(file.staged && !file.unstaged ? VibemuxTheme.amber : VibemuxTheme.emerald)
                                                    .padding(.horizontal, 7)
                                                    .padding(.vertical, 3)
                                                    .background(
                                                        (file.staged && !file.unstaged ? VibemuxTheme.amber : VibemuxTheme.emerald).opacity(0.15),
                                                        in: Capsule()
                                                    )
                                            }
                                            .buttonStyle(.plain)

                                            Button {
                                                pendingRevertFilePath = file.path
                                            } label: {
                                                Image(systemName: "arrow.uturn.backward")
                                                    .font(.system(size: 10, weight: .semibold))
                                                    .foregroundStyle(VibemuxTheme.rose)
                                                    .padding(4.5)
                                                    .background(VibemuxTheme.rose.opacity(0.14), in: Circle())
                                            }
                                            .buttonStyle(.plain)
                                            .help("Revert \(file.fileName)")
                                        }
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(
                                    (isSelected
                                        ? (colorScheme == .dark ? Color.white.opacity(0.10) : Color.black.opacity(0.08))
                                        : Color.clear),
                                    in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                                )
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    selectedReviewFilePath = file.path
                                }
                            }
                        }
                        .padding(8)
                    }
                    .frame(maxHeight: 200)

                    Divider().opacity(0.35)

                    // Colored monospace diff lines for active file
                    if let file = activeFile {
                        ScrollView([.vertical, .horizontal]) {
                            LazyVStack(alignment: .leading, spacing: 0) {
                                if file.binary {
                                    Text("Binary file — diff preview unavailable.")
                                        .font(.system(size: 11.5, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .padding(12)
                                } else {
                                    let lines = file.diff.components(separatedBy: "\n")
                                    ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                                        diffColoredLine(line)
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.vertical, 6)
                        }
                        .background(
                            colorScheme == .dark
                                ? Color(red: 13.0 / 255.0, green: 15.0 / 255.0, blue: 20.0 / 255.0)
                                : Color.black.opacity(0.03)
                        )
                    }
                }
            }
        }
    }

    private func diffColoredLine(_ line: String) -> some View {
        let fg: Color
        let bg: Color
        if line.hasPrefix("@@") {
            fg = VibemuxTheme.cyan
            bg = VibemuxTheme.cyan.opacity(colorScheme == .dark ? 0.12 : 0.08)
        } else if line.hasPrefix("+") && !line.hasPrefix("+++") {
            fg = VibemuxTheme.emerald
            bg = VibemuxTheme.emerald.opacity(colorScheme == .dark ? 0.13 : 0.09)
        } else if line.hasPrefix("-") && !line.hasPrefix("---") {
            fg = VibemuxTheme.rose
            bg = VibemuxTheme.rose.opacity(colorScheme == .dark ? 0.13 : 0.09)
        } else {
            fg = VibemuxTheme.secondaryInk(for: colorScheme)
            bg = .clear
        }

        return Text(line.isEmpty ? " " : line)
            .font(.system(size: 11, design: .monospaced))
            .foregroundStyle(fg)
            .textSelection(.enabled)
            .padding(.horizontal, 10)
            .padding(.vertical, 1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(bg)
    }
}


// MARK: - 1-Click Git Ship Sheet (Obsidian Liquid Glass)

public struct GitShipSheetView: View {
    @Bindable var store: VibemuxStore
    public let sessionId: String
    public let initialAction: GitShipActionKind

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    @State private var selectedAction: GitShipActionKind
    @State private var commitMessage = ""
    @State private var prTitle = ""
    @State private var prBody = ""
    @State private var prDraft = false
    @State private var featureBranchName = ""
    @State private var stageAll = true
    @State private var isGeneratingCommit = false
    @State private var isGeneratingPr = false
    @State private var shipResult: GitShipActionResult?

    public init(store: VibemuxStore, sessionId: String, initialAction: GitShipActionKind) {
        self.store = store
        self.sessionId = sessionId
        self.initialAction = initialAction
        _selectedAction = State(initialValue: initialAction)
    }

    private var status: GitShipStatus? {
        store.gitShipStatus(for: sessionId)
    }

    private var livePhases: [GitActionProgressStreamEvent] {
        store.gitShipPhasesBySessionId[sessionId] ?? []
    }

    private var progressMessage: String? {
        store.gitShipProgressBySessionId[sessionId]
    }

    private var activePr: GitPullRequestInfo? {
        shipResult?.pr ?? status?.pr
    }

    public var body: some View {
        VStack(spacing: 0) {
            VibemuxSheetHeader(
                "Git Ship",
                subtitle: headerSubtitle,
                onDismiss: { dismiss() }
            ) {
                if let status, let templatePath = status.prTemplatePath, !templatePath.isEmpty {
                    VibemuxGlassBadge(templatePath, icon: "doc.plaintext")
                }
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let status {
                        branchOverviewCard(status: status)
                    }

                    VibemuxGlassSection("Action", icon: "arrow.triangle.pull", card: false) {
                        ScrollView(.horizontal, showsIndicators: false) {
                            VibemuxGlassSegmentedControl(
                                options: GitShipActionKind.allCases,
                                selection: $selectedAction,
                                size: .compact
                            ) { kind in
                                kind.shortTitle
                            }
                        }
                    }

                    if selectedAction.includesCommit {
                        commitSection
                    }

                    if selectedAction.includesPr {
                        pullRequestSection
                    }

                    if let status, status.isDefaultBranch && (selectedAction.includesPr || selectedAction == .commitPush) {
                        VibemuxGlassSection("Feature Branch (Optional)", icon: "arrow.triangle.branch") {
                            VibemuxGlassTextField(
                                "feat/my-changes (leave empty to stay on \(status.defaultBranch))",
                                text: $featureBranchName,
                                monospaced: true,
                                compact: true
                            )
                        }
                    }

                    if !livePhases.isEmpty || (progressMessage != nil && store.isRunningGitShip) || shipResult != nil {
                        progressSection
                    }

                    if let pr = activePr, let url = URL(string: pr.url) {
                        VibemuxGlassCard(cornerRadius: 12, padding: 12, tint: VibemuxTheme.emerald) {
                            HStack(spacing: 10) {
                                Image(systemName: "checkmark.circle.fill")
                                    .font(.system(size: 15))
                                    .foregroundStyle(VibemuxTheme.emerald)

                                VStack(alignment: .leading, spacing: 2) {
                                    Text("Pull Request #\(pr.number)\(pr.isDraft ? " (Draft)" : "")")
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    Text(pr.title.isEmpty ? pr.url : pr.title)
                                        .font(.system(size: 11))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .lineLimit(1)
                                }

                                Spacer(minLength: 6)

                                VibemuxGlassButton(
                                    "Open PR",
                                    systemImage: "arrow.up.right.square",
                                    prominent: true,
                                    compact: true
                                ) {
                                    openURL(url)
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 10) {
                if let progressMessage, !progressMessage.isEmpty {
                    Text(progressMessage)
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }

                Spacer(minLength: 6)

                VibemuxGlassButton("Close") {
                    dismiss()
                }
                .disabled(store.isRunningGitShip)

                VibemuxGlassButton(
                    store.isRunningGitShip ? "Running…" : selectedAction.displayTitle,
                    systemImage: selectedAction.sfSymbol,
                    prominent: true
                ) {
                    executeShip()
                }
                .disabled(store.isRunningGitShip)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 540, height: 580)
        #endif
        .onAppear {
            Task {
                if store.gitShipStatus(for: sessionId) == nil {
                    _ = await store.refreshGitShipStatus(sessionId: sessionId, silent: true)
                }
                if prBody.isEmpty, let template = store.gitShipStatus(for: sessionId)?.prTemplate {
                    prBody = template
                }
            }
        }
    }

    private var headerSubtitle: String {
        guard let status else { return "Commit, push, and open pull requests" }
        let branch = status.branch ?? "detached"
        let base = status.defaultBranch
        return "\(branch) → \(base) · \(status.files.count) changed file\(status.files.count == 1 ? "" : "s")"
    }

    private func branchOverviewCard(status: GitShipStatus) -> some View {
        VibemuxGlassCard(cornerRadius: 12, padding: 11) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                VStack(alignment: .leading, spacing: 2) {
                    Text(status.branch ?? "Detached HEAD")
                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text(
                        status.upstreamRef.map { "Upstream: \($0)" }
                            ?? (status.primaryRemote.map { "Remote: \($0)" } ?? "Local repository")
                    )
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }

                Spacer(minLength: 6)

                if status.dirty {
                    VibemuxGlassBadge("\(status.files.count) dirty", tint: VibemuxTheme.amber, monospaced: false)
                }
                if status.aheadCount > 0 {
                    VibemuxGlassBadge("↑\(status.aheadCount)", tint: VibemuxTheme.emerald)
                }
                if status.behindCount > 0 {
                    VibemuxGlassBadge("↓\(status.behindCount)", tint: VibemuxTheme.amber)
                }
            }
        }
    }

    private var commitSection: some View {
        VibemuxGlassSection("Commit Message", icon: "checkmark.circle") {
            VibemuxGlassTextEditor(
                "Describe your changes…",
                text: $commitMessage,
                monospaced: false,
                minHeight: 74
            )

            Toggle(isOn: $stageAll) {
                Text("Stage all modified & untracked files")
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .toggleStyle(.switch)
        } trailing: {
            VibemuxGlassButton(
                isGeneratingCommit ? "Generating…" : "Generate",
                systemImage: "text.badge.plus",
                compact: true
            ) {
                isGeneratingCommit = true
                Task {
                    if let res = await store.generateGitMessage(sessionId: sessionId, kind: .commit) {
                        commitMessage = res.message
                    }
                    isGeneratingCommit = false
                }
            }
            .disabled(isGeneratingCommit || store.isRunningGitShip)
        }
    }

    private var pullRequestSection: some View {
        VibemuxGlassSection("Pull Request", icon: "arrow.triangle.pull") {
            VibemuxGlassTextField(
                "Pull request title",
                text: $prTitle,
                compact: false
            )

            VibemuxGlassTextEditor(
                "Pull request description…",
                text: $prBody,
                monospaced: false,
                minHeight: 110
            )

            Toggle(isOn: $prDraft) {
                Text("Create as Draft PR")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }
            .toggleStyle(.switch)
        } trailing: {
            VibemuxGlassButton(
                isGeneratingPr ? "Generating…" : "Generate",
                systemImage: "text.badge.plus",
                compact: true
            ) {
                isGeneratingPr = true
                Task {
                    if let res = await store.generateGitMessage(sessionId: sessionId, kind: .pr) {
                        prTitle = res.title
                        prBody = res.body
                    }
                    isGeneratingPr = false
                }
            }
            .disabled(isGeneratingPr || store.isRunningGitShip)
        }
    }

    private var progressSection: some View {
        VibemuxGlassSection("Ship Progress", icon: "list.bullet.rectangle") {
            if !livePhases.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(livePhases.enumerated()), id: \.offset) { _, event in
                        HStack(spacing: 8) {
                            phaseStatusIcon(event.status)
                            Text(event.phase.displayName)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text(event.message)
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(2)
                            Spacer(minLength: 4)
                        }
                    }
                }
            } else if let result = shipResult {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(result.phases.enumerated()), id: \.offset) { _, phase in
                        HStack(spacing: 8) {
                            phaseStatusIcon(phase.status)
                            Text(phase.phase.displayName)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text(phase.message)
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(2)
                            Spacer(minLength: 4)
                        }
                    }
                }
            } else if let progressMessage {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini)
                    Text(progressMessage)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
        }
    }

    @ViewBuilder
    private func phaseStatusIcon(_ status: GitShipProgressStatus) -> some View {
        switch status {
        case .started:
            ProgressView().controlSize(.mini)
        case .completed:
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 12))
                .foregroundStyle(VibemuxTheme.emerald)
        case .failed:
            Image(systemName: "xmark.octagon.fill")
                .font(.system(size: 12))
                .foregroundStyle(VibemuxTheme.rose)
        }
    }

    private func executeShip() {
        let trimmedBranch = featureBranchName.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedCommit = commitMessage.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPrTitle = prTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPrBody = prBody.trimmingCharacters(in: .whitespacesAndNewlines)

        let input = GitShipActionInput(
            action: selectedAction,
            expectedBranch: status?.branch,
            remote: status?.primaryRemote,
            createFeatureBranch: trimmedBranch.isEmpty ? nil : trimmedBranch,
            commitMessage: trimmedCommit.isEmpty ? nil : trimmedCommit,
            prTitle: trimmedPrTitle.isEmpty ? nil : trimmedPrTitle,
            prBody: trimmedPrBody.isEmpty ? nil : trimmedPrBody,
            prDraft: selectedAction.includesPr ? prDraft : nil,
            prBaseBranch: selectedAction.includesPr ? status?.defaultBranch : nil,
            stageAll: selectedAction.includesCommit ? stageAll : nil
        )
        Task {
            let res = await store.runGitShip(sessionId: sessionId, input: input)
            shipResult = res
        }
    }
}
