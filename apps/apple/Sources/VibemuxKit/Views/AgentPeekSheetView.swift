import SwiftUI

public struct AgentPeekSheetView: View {
    @Bindable var store: VibemuxStore
    public let sessionId: String
    public let onOpenSession: ((String) -> Void)?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var peek: AgentPeekResponse?
    @State private var isLoading = true
    @State private var promptDraft = ""
    @State private var isSendingPrompt = false

    public init(
        store: VibemuxStore,
        sessionId: String,
        onOpenSession: ((String) -> Void)? = nil
    ) {
        self.store = store
        self.sessionId = sessionId
        self.onOpenSession = onOpenSession
    }

    private var sessionRecord: SessionRecord? {
        store.sessions.first(where: { $0.id == sessionId })
    }

    private var headerTitle: String {
        if let sessionRecord {
            return store.displayTitle(for: sessionRecord)
        }
        if let title = peek?.status.title, !title.isEmpty {
            return title
        }
        return sessionId
    }

    private var currentState: AgentRunState {
        peek?.status.state ?? store.agentStatus(for: sessionId)?.state ?? .idle
    }

    private var activeApprovals: [PendingApprovalItem] {
        let fromStore = store.agentPendingApprovals(for: sessionId)
        if !fromStore.isEmpty { return fromStore }
        return peek?.pendingApprovals ?? []
    }

    private var stateColor: Color {
        switch currentState {
        case .blocked: VibemuxTheme.amber
        case .error: VibemuxTheme.rose
        case .working: VibemuxTheme.emerald
        case .done: VibemuxTheme.emerald
        case .idle: VibemuxTheme.slate
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            // Header
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text(headerTitle)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)

                        HStack(spacing: 4) {
                            Image(systemName: currentState.sfSymbol)
                                .font(.system(size: 9.5, weight: .semibold))
                            Text(currentState.label)
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                        }
                        .foregroundStyle(stateColor)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .background(stateColor.opacity(0.16), in: Capsule())
                    }

                    Text(sessionId)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }

                Spacer()

                Button {
                    Task { await loadPeek() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 28, height: 28)
                        .background(
                            (colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.06)),
                            in: Circle()
                        )
                }
                .buttonStyle(.plain)
                .help("Refresh Peek")

                Button {
                    store.selectSession(sessionId)
                    onOpenSession?(sessionId)
                    dismiss()
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.up.right.square")
                            .font(.system(size: 11, weight: .semibold))
                        Text("Open Session")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 6)
                    .background(VibemuxTheme.workingBlue, in: Capsule())
                }
                .buttonStyle(.plain)

                #if os(macOS)
                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 26, height: 26)
                        .background(
                            (colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.06)),
                            in: Circle()
                        )
                }
                .buttonStyle(.plain)
                #endif
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().opacity(0.35)

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !activeApprovals.isEmpty {
                        ForEach(activeApprovals) { approval in
                            InlineApprovalCardView(store: store, approval: approval) {
                                Task { await loadPeek() }
                            }
                        }
                    }

                    // Live output tail
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("LIVE OUTPUT TAIL")
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Spacer()
                            if isLoading {
                                ProgressView().controlSize(.mini)
                            }
                        }

                        let rawOutput = peek?.output.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                        let tailText = rawOutput.isEmpty
                            ? (isLoading ? "Loading live output…" : "No recent output captured yet.")
                            : String(rawOutput.suffix(6000))

                        ScrollView([.vertical, .horizontal]) {
                            Text(tailText)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(12)
                        }
                        .frame(minHeight: 190, maxHeight: 340)
                        .background(
                            (colorScheme == .dark
                                ? Color(red: 13.0 / 255.0, green: 15.0 / 255.0, blue: 20.0 / 255.0)
                                : Color.black.opacity(0.045)),
                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                        )
                    }
                }
                .padding(16)
            }

            Divider().opacity(0.35)

            // Quick put prompt bar
            HStack(spacing: 8) {
                TextField("Send quick prompt / wake agent…", text: $promptDraft)
                    .textFieldStyle(.plain)
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .padding(.horizontal, 11)
                    .padding(.vertical, 8)
                    .background(
                        (colorScheme == .dark ? Color.white.opacity(0.07) : Color.black.opacity(0.05)),
                        in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    )
                    .onSubmit {
                        sendQuickPrompt()
                    }

                Button {
                    sendQuickPrompt()
                } label: {
                    HStack(spacing: 5) {
                        if isSendingPrompt {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "paperplane.fill")
                                .font(.system(size: 11, weight: .semibold))
                        }
                        Text("Send")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 8)
                    .background(
                        promptDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                            ? VibemuxTheme.slate.opacity(0.45)
                            : VibemuxTheme.workingBlue,
                        in: RoundedRectangle(cornerRadius: 9, style: .continuous)
                    )
                }
                .buttonStyle(.plain)
                .disabled(isSendingPrompt || promptDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        #if os(macOS)
        .frame(minWidth: 560, idealWidth: 640, minHeight: 440, idealHeight: 540)
        #endif
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .preferredColorScheme(store.appAppearance.colorScheme)
        .task(id: sessionId) {
            await loadPeek()
        }
    }

    private func loadPeek() async {
        isLoading = true
        defer { isLoading = false }
        if let res = await store.peekSession(sessionId) {
            self.peek = res
        }
    }

    private func sendQuickPrompt() {
        let text = promptDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !isSendingPrompt else { return }
        isSendingPrompt = true
        Task {
            defer { isSendingPrompt = false }
            let ok = await store.putPrompt(sessionId: sessionId, text: text)
            if ok {
                promptDraft = ""
                try? await Task.sleep(nanoseconds: 250_000_000)
                await loadPeek()
            }
        }
    }
}
