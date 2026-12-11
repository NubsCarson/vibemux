import SwiftUI

// MARK: - Rex Bridge Sessions & Blocks Viewer / Switcher (Obsidian Liquid Glass)

public struct RexSessionsSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    @State private var selectedSessionId: String?
    @State private var selectedBlockId: String?
    @State private var captureLines: Int = 200
    @State private var sendDraft: String = ""
    @State private var submitOnSend: Bool = true

    public init(store: VibemuxStore) {
        self.store = store
    }

    private var activeSession: RexSessionSummary? {
        if let id = selectedSessionId {
            if let inspected = store.inspectedRexSession, inspected.id == id {
                return inspected
            }
            if let match = store.rexSessions.first(where: { $0.id == id }) {
                return match
            }
        }
        return store.inspectedRexSession ?? store.rexSessions.first
    }

    private var activeBlock: RexBlockSummary? {
        guard let session = activeSession else { return nil }
        if let blockId = selectedBlockId,
           let match = session.blocks.first(where: { $0.id == blockId })
        {
            return match
        }
        return session.blocks.first
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Rex Sessions",
                subtitle: headerSubtitle,
                trailing: {
                    headerStatusControls
                }
            )
            #endif

            if store.isLoadingRex && store.rexStatus == nil {
                VStack(spacing: 12) {
                    ProgressView().controlSize(.small)
                    Text("Connecting to Rex bridge…")
                        .font(.system(size: 12.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let status = store.rexStatus, (!status.available || !status.running) {
                unavailableState(status: status)
            } else if store.rexSessions.isEmpty {
                emptySessionsState
            } else {
                #if os(macOS)
                HSplitView {
                    sessionListPane
                        .frame(minWidth: 210, idealWidth: 235, maxWidth: 280)
                    sessionDetailPane
                        .frame(minWidth: 420, maxWidth: .infinity, maxHeight: .infinity)
                }
                #else
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        iosStatusCard
                        sessionPickerStrip
                        sessionDetailPane
                    }
                    .padding(16)
                }
                #endif
            }
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 780, height: 560)
        #else
        .navigationTitle("Rex Sessions")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    Task { await reloadAll() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
                .disabled(store.isLoadingRex)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task {
            await reloadAll()
        }
    }

    private var headerSubtitle: String {
        guard let status = store.rexStatus else { return "Optional Rex terminal bridge" }
        var parts: [String] = []
        if let version = status.version, !version.isEmpty {
            parts.append("v\(version)")
        }
        if let ts = status.tailscaleState, !ts.isEmpty {
            parts.append("Tailscale: \(ts)")
        }
        if let endpoint = status.endpoint, !endpoint.isEmpty {
            parts.append(endpoint)
        }
        return parts.isEmpty ? status.statusLabel : parts.joined(separator: " · ")
    }

    private var headerStatusControls: some View {
        HStack(spacing: 8) {
            if let status = store.rexStatus {
                VibemuxGlassBadge(
                    status.statusLabel,
                    tint: status.running ? VibemuxTheme.emerald : (status.available ? VibemuxTheme.amber : nil),
                    monospaced: true
                )
            }

            VibemuxGlassIconButton(
                systemImage: "arrow.clockwise",
                size: 26,
                iconSize: 11,
                accessibilityLabel: "Refresh Rex Sessions"
            ) {
                Task { await reloadAll() }
            }
            .disabled(store.isLoadingRex)
            .help("Refresh Rex bridge status & sessions")
        }
    }

    #if os(iOS)
    private var iosStatusCard: some View {
        VibemuxGlassCard(cornerRadius: 12, padding: 12) {
            HStack(spacing: 10) {
                Circle()
                    .fill(store.rexStatus?.running == true ? VibemuxTheme.emerald : VibemuxTheme.amber)
                    .frame(width: 7, height: 7)
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.rexStatus?.running == true ? "Rex Bridge Connected" : "Rex Bridge")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text(headerSubtitle)
                        .font(.caption.monospaced())
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }
                Spacer()
                if let status = store.rexStatus {
                    VibemuxGlassBadge(
                        status.statusLabel,
                        tint: status.running ? VibemuxTheme.emerald : nil
                    )
                }
            }
        }
    }

    private var sessionPickerStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(store.rexSessions) { sess in
                    let isSelected = activeSession?.id == sess.id
                    Button {
                        PlatformHaptics.lightImpact()
                        selectSession(sess)
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "rectangle.3.group")
                                .font(.system(size: 11, weight: .medium))
                            Text(sess.displayLabel)
                                .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
                                .lineLimit(1)
                            VibemuxGlassBadge("\(sess.blockCount)")
                        }
                        .foregroundStyle(
                            isSelected
                                ? VibemuxTheme.primaryInk(for: colorScheme)
                                : VibemuxTheme.secondaryInk(for: colorScheme)
                        )
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(
                            Capsule().fill(
                                isSelected
                                    ? VibemuxTheme.segmentedPillFill(for: colorScheme)
                                    : VibemuxTheme.subtleFill(for: colorScheme)
                            )
                        )
                        .overlay(
                            Capsule()
                                .strokeBorder(
                                    isSelected
                                        ? AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
                                        : AnyShapeStyle(VibemuxTheme.hairline(for: colorScheme)),
                                    lineWidth: 1
                                )
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
    #endif

    // MARK: - Session List (macOS Left Column)

    private var sessionListPane: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 6) {
                Text("SESSIONS (\(store.rexSessions.count))")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 8)
                    .padding(.top, 4)

                ForEach(store.rexSessions) { sess in
                    let isSelected = activeSession?.id == sess.id
                    Button {
                        selectSession(sess)
                    } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Image(systemName: "terminal")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(
                                        isSelected
                                            ? VibemuxTheme.emerald
                                            : VibemuxTheme.secondaryInk(for: colorScheme)
                                    )
                                Text(sess.displayLabel)
                                    .font(.system(size: 12.5, weight: isSelected ? .semibold : .medium))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                Spacer(minLength: 4)
                                VibemuxGlassBadge("\(sess.blockCount)")
                            }

                            if let cwd = sess.cwd, !cwd.isEmpty {
                                Text(cwd)
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .fill(
                                    isSelected
                                        ? VibemuxTheme.selectionFill(for: colorScheme)
                                        : VibemuxTheme.cardSurface(for: colorScheme).opacity(0.6)
                                )
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(
                                    isSelected
                                        ? AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
                                        : AnyShapeStyle(VibemuxTheme.hairline(for: colorScheme)),
                                    lineWidth: 1
                                )
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(12)
        }
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.45))
    }

    // MARK: - Block Switcher, Captured Output & Send Bar

    private var sessionDetailPane: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let session = activeSession {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(session.displayLabel)
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            if let st = session.status, !st.isEmpty {
                                VibemuxGlassBadge(st, tint: st.lowercased() == "running" ? VibemuxTheme.emerald : nil)
                            }
                        }
                        Text(session.cwd ?? session.id)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }

                    Spacer(minLength: 6)

                    if let block = activeBlock {
                        VibemuxGlassButton(
                            store.isCapturingRexBlockId == block.id ? "Capturing…" : "Capture",
                            systemImage: "arrow.clockwise",
                            compact: true
                        ) {
                            Task { _ = await store.captureRexBlock(blockId: block.id, lines: captureLines) }
                        }
                        .disabled(store.isCapturingRexBlockId == block.id)
                    }
                }

                // Block chips switcher
                if !session.blocks.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(session.blocks) { block in
                                let isSelected = activeBlock?.id == block.id
                                Button {
                                    PlatformHaptics.lightImpact()
                                    selectedBlockId = block.id
                                    Task { _ = await store.captureRexBlock(blockId: block.id, lines: captureLines) }
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: "rectangle.inset.filled")
                                            .font(.system(size: 9.5))
                                        Text(block.displayTitle)
                                            .font(.system(size: 11, weight: isSelected ? .semibold : .medium, design: .monospaced))
                                            .lineLimit(1)
                                    }
                                    .foregroundStyle(
                                        isSelected
                                            ? VibemuxTheme.primaryInk(for: colorScheme)
                                            : VibemuxTheme.secondaryInk(for: colorScheme)
                                    )
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 5)
                                    .background(
                                        Capsule().fill(
                                            isSelected
                                                ? VibemuxTheme.segmentedPillFill(for: colorScheme)
                                                : VibemuxTheme.subtleFill(for: colorScheme)
                                        )
                                    )
                                    .overlay(
                                        Capsule()
                                            .strokeBorder(
                                                isSelected
                                                    ? AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
                                                    : AnyShapeStyle(VibemuxTheme.hairline(for: colorScheme)),
                                                lineWidth: 1
                                            )
                                    )
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                } else {
                    Text("This Rex session has no active blocks.")
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }

                if let err = store.rexError, !err.isEmpty {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.amber)
                        Text(err)
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.amber)
                            .lineLimit(2)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(VibemuxTheme.amber.opacity(0.10), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }

                // Captured terminal output viewport
                if let block = activeBlock {
                    let captured = store.rexCapturedOutputByBlockId[block.id] ?? ""
                    VStack(spacing: 0) {
                        HStack(spacing: 8) {
                            Text("Block \(block.id)")
                                .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            if let cwd = block.cwd, !cwd.isEmpty {
                                Text("· \(cwd)")
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            Spacer()
                            Picker("Lines", selection: $captureLines) {
                                Text("80L").tag(80)
                                Text("200L").tag(200)
                                Text("500L").tag(500)
                            }
                            .pickerStyle(.menu)
                            .labelsHidden()
                            .controlSize(.mini)
                            .onChange(of: captureLines) { _, nextLines in
                                Task { _ = await store.captureRexBlock(blockId: block.id, lines: nextLines) }
                            }

                            if !captured.isEmpty {
                                Button {
                                    PlatformClipboard.copy(captured)
                                    store.showBanner(.info, "Copied Rex block output")
                                } label: {
                                    Image(systemName: "doc.on.doc")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                }
                                .buttonStyle(.plain)
                                .help("Copy block output")
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.85))

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        ScrollView([.vertical, .horizontal]) {
                            Text(
                                captured.isEmpty
                                    ? (store.isCapturingRexBlockId == block.id ? "Capturing output…" : "No output captured yet. Tap Capture to read block scrollback.")
                                    : AnsiParser.stripANSI(captured)
                            )
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(
                                captured.isEmpty
                                    ? VibemuxTheme.tertiaryInk(for: colorScheme)
                                    : VibemuxTheme.primaryInk(for: colorScheme)
                            )
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                        }
                        .frame(minHeight: 220, maxHeight: .infinity)
                        .background(VibemuxTheme.terminalSurface(for: colorScheme))
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                    )

                    // Send input bar
                    HStack(spacing: 8) {
                        TextField("Send command or input to Rex block…", text: $sendDraft)
                            .textFieldStyle(.plain)
                            .font(.system(size: 12.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .padding(.horizontal, 11)
                            .padding(.vertical, 7)
                            .background(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(VibemuxTheme.fieldSurface(for: colorScheme))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )
                            .onSubmit {
                                sendToActiveBlock(block)
                            }

                        Toggle("↵", isOn: $submitOnSend)
                            .toggleStyle(.button)
                            .controlSize(.small)
                            .help("Press Enter after sending text")

                        VibemuxGlassButton(
                            store.isSendingRexBlockId == block.id ? "Sending…" : "Send",
                            systemImage: "paperplane.fill",
                            prominent: true,
                            compact: true
                        ) {
                            sendToActiveBlock(block)
                        }
                        .disabled(store.isSendingRexBlockId == block.id || (sendDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !submitOnSend))
                    }
                }
            }
        }
        .padding(14)
    }

    // MARK: - Empty / Unavailable States

    private func unavailableState(status: RexBridgeStatusResponse) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "rectangle.3.group")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

            Text(status.available ? "Rex Daemon Not Running" : "Rex Bridge Not Installed")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

            Text(
                status.error
                    ?? (status.available
                        ? "Rex CLI is installed, but no Rex daemon is running right now."
                        : "Install the optional `rex` CLI (or set VIBEMUX_REX_BIN) to inspect and control Rex sessions from Vibemux.")
            )
            .font(.system(size: 12))
            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            .multilineTextAlignment(.center)
            .frame(maxWidth: 380)

            if let path = status.binaryPath, !path.isEmpty {
                VibemuxGlassBadge(path, monospaced: true)
            }

            VibemuxGlassButton("Retry", systemImage: "arrow.clockwise", compact: true) {
                Task { await reloadAll() }
            }
            .padding(.top, 4)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptySessionsState: some View {
        VStack(spacing: 12) {
            Image(systemName: "terminal")
                .font(.system(size: 26, weight: .light))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            Text("No Active Rex Sessions")
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            Text("Start a session in Rex and refresh to inspect blocks and send input directly.")
                .font(.system(size: 12))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)
            VibemuxGlassButton("Refresh", systemImage: "arrow.clockwise", compact: true) {
                Task { await reloadAll() }
            }
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Actions

    private func reloadAll() async {
        await store.refreshRexBridge(silent: true)
        if let first = activeSession ?? store.rexSessions.first {
            selectedSessionId = first.id
            if let detailed = await store.inspectRexSession(id: first.id) {
                if let firstBlock = detailed.blocks.first(where: { $0.id == selectedBlockId }) ?? detailed.blocks.first {
                    selectedBlockId = firstBlock.id
                    _ = await store.captureRexBlock(blockId: firstBlock.id, lines: captureLines)
                }
            }
        }
    }

    private func selectSession(_ session: RexSessionSummary) {
        selectedSessionId = session.id
        selectedBlockId = session.blocks.first?.id
        Task {
            if let detailed = await store.inspectRexSession(id: session.id),
               let firstBlock = detailed.blocks.first
            {
                selectedBlockId = firstBlock.id
                _ = await store.captureRexBlock(blockId: firstBlock.id, lines: captureLines)
            }
        }
    }

    private func sendToActiveBlock(_ block: RexBlockSummary) {
        let payload = sendDraft
        let submit = submitOnSend
        sendDraft = ""
        Task {
            let ok = await store.sendToRexBlock(blockId: block.id, text: payload, submit: submit)
            if !ok {
                sendDraft = payload
            }
        }
    }
}
