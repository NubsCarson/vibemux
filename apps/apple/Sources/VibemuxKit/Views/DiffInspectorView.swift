import SwiftUI

public struct DiffInspectorView: View {
    public enum Tab: String, CaseIterable, Identifiable {
        case changes = "Changes"
        case checkpoints = "Checkpoints"
        public var id: String { rawValue }
    }

    @Bindable var store: VibemuxStore
    public let embeddedInInspector: Bool
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedTab: Tab = .changes
    @State private var selectedFilePath: String?
    @State private var pendingRollbackTurn: Int?
    @State private var commentingLineId: Int?
    @State private var commentDraft = ""
    @State private var hoveredLineId: Int?
    @State private var isSendingComments = false
    @FocusState private var commentFieldFocused: Bool

    public init(store: VibemuxStore, embeddedInInspector: Bool = false) {
        self.store = store
        self.embeddedInInspector = embeddedInInspector
    }

    public var body: some View {
        VStack(spacing: 0) {
            inspectorHeader
            Divider().opacity(0.35)

            if let error = store.diffError {
                errorBanner(error)
            }

            if store.isLoadingDiff && store.currentDiff == nil && store.checkpoints.isEmpty {
                Spacer()
                ProgressView()
                    .controlSize(.small)
                Spacer()
            } else {
                switch selectedTab {
                case .changes:
                    changesView
                case .checkpoints:
                    checkpointsView
                }
            }
        }
        .background(embeddedInInspector ? Color.clear : VibemuxTheme.canvasBackground(for: colorScheme))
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
            Picker("", selection: $selectedTab) {
                ForEach(Tab.allCases) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .frame(maxWidth: 196)

            Spacer()

            Button {
                Task { await store.loadDiffAndCheckpoints() }
            } label: {
                Image(systemName: "arrow.clockwise")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                    .frame(width: 24, height: 24)
            }
            .buttonStyle(.plain)
            .help("Refresh Diff & Checkpoints")

            if embeddedInInspector {
                Button {
                    store.toggleDiffInspector()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.secondary)
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
                .help("Close Diff Inspector (⌘D)")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 42)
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
            turnRangeBar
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
                                HStack(spacing: 3) {
                                    Image(systemName: "text.bubble.fill")
                                        .font(.system(size: 8.5))
                                    Text("\(fileCommentCount)")
                                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                }
                                .foregroundStyle(VibemuxTheme.cyan)
                                .padding(.horizontal, 5.5)
                                .padding(.vertical, 1.5)
                                .background(VibemuxTheme.cyan.opacity(0.14), in: Capsule())
                                .fixedSize()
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

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "text.bubble.fill")
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.cyan)
                Text("\(line.filePath):\(lineNumber)")
                    .font(.system(size: 11, weight: .semibold, design: .monospaced))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer()
            }

            TextField("Leave an inline review note for the agent…", text: $commentDraft, axis: .vertical)
                .textFieldStyle(.plain)
                .font(.system(size: 12))
                .lineLimit(2 ... 5)
                .focused($commentFieldFocused)
                .padding(8)
                .background(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(VibemuxTheme.canvasBackground(for: colorScheme).opacity(0.75))
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                )
                .onSubmit {
                    saveInlineComment(for: line, lineNumber: lineNumber)
                }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(.easeInOut(duration: 0.14)) {
                        commentingLineId = nil
                        commentDraft = ""
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Button("Add Comment") {
                    saveInlineComment(for: line, lineNumber: lineNumber)
                }
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.cyan)
                .controlSize(.small)
                .disabled(!canSave)
            }
        }
        .padding(10)
        .background(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .fill(VibemuxTheme.smokedGlassFill(for: colorScheme))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(VibemuxTheme.cyan.opacity(0.42), lineWidth: 1)
        )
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
                Text("Line-pinned review ready")
                    .font(.system(size: 10))
                    .foregroundStyle(.secondary)
            }

            Spacer(minLength: 6)

            Button("Clear") {
                if let sid = store.selectedSessionId {
                    store.diffCommentsBySession.removeValue(forKey: sid)
                }
            }
            .buttonStyle(.bordered)
            .controlSize(.small)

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
                .font(.system(size: 11.5, weight: .semibold))
                .lineLimit(1)
                .fixedSize()
            }
            .buttonStyle(.borderedProminent)
            .tint(VibemuxTheme.cyan)
            .controlSize(.small)
            .disabled(isSendingComments || store.selectedSession == nil)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(.ultraThinMaterial)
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
        VStack(spacing: 8) {
            Spacer()
            Image(systemName: "checkmark.circle")
                .font(.system(size: 22, weight: .light))
                .foregroundStyle(.secondary)
            Text("Working tree clean")
                .font(.system(size: 13, weight: .medium))
            Text("No file modifications in the selected turn range.")
                .font(.system(size: 11.5))
                .foregroundStyle(.secondary)
            Spacer()
        }
        .padding(20)
    }

    // MARK: - Checkpoints Tab

    private var checkpointsView: some View {
        Group {
            if store.checkpoints.isEmpty {
                VStack(spacing: 8) {
                    Spacer()
                    Image(systemName: "clock.arrow.circlepath")
                        .font(.system(size: 22, weight: .light))
                        .foregroundStyle(.secondary)
                    Text("No checkpoints yet")
                        .font(.system(size: 13, weight: .medium))
                    Text("Turn checkpoints are captured automatically as the session runs.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Spacer()
                }
                .padding(24)
            } else {
                ScrollView {
                    LazyVStack(spacing: 8) {
                        ForEach(store.checkpoints.reversed()) { cp in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 6) {
                                    Text("Turn \(cp.turn)")
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .fixedSize()
                                    Text(cp.shortSha)
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 1.5)
                                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4))
                                        .fixedSize()
                                    Spacer(minLength: 4)
                                    Text(VibemuxFormat.relativeTime(fromEpochMs: cp.createdAt))
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(.tertiary)
                                        .lineLimit(1)
                                        .fixedSize()
                                }

                                if !cp.label.isEmpty {
                                    Text(cp.label)
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(2)
                                }

                                HStack(spacing: 8) {
                                    Button("Inspect Diff") {
                                        store.diffFromTurn = cp.turn
                                        store.diffToTurn = nil
                                        selectedTab = .changes
                                        Task { await store.loadDiffAndCheckpoints(fromTurn: cp.turn, toTurn: nil) }
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.mini)
                                    .lineLimit(1)

                                    Spacer(minLength: 4)

                                    Button("Rollback to Turn \(cp.turn)") {
                                        pendingRollbackTurn = cp.turn
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.mini)
                                    .tint(VibemuxTheme.amber)
                                    .lineLimit(1)
                                }
                            }
                            .padding(10)
                            .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    }
                    .padding(12)
                }
            }
        }
    }
}
