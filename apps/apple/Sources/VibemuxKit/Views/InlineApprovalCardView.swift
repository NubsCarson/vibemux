import SwiftUI

public struct InlineApprovalCardView: View {
    @Bindable var store: VibemuxStore
    public let approval: PendingApprovalItem
    public let compact: Bool
    public let onResolved: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @State private var feedbackText: String = ""

    public init(
        store: VibemuxStore,
        approval: PendingApprovalItem,
        compact: Bool = false,
        onResolved: (() -> Void)? = nil
    ) {
        self.store = store
        self.approval = approval
        self.compact = compact
        self.onResolved = onResolved
    }

    private var accentColor: Color {
        switch approval.kind {
        case .permission: VibemuxTheme.amber
        case .question: VibemuxTheme.workingBlue
        case .auth: VibemuxTheme.rose
        }
    }

    private var isBusy: Bool {
        store.busyApprovalId == approval.id || store.busyApprovalId == approval.sessionId
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: compact ? 8 : 10) {
            // Header row: kind badge + title + optional toolName
            HStack(spacing: 8) {
                HStack(spacing: 5) {
                    Image(systemName: approval.kind.sfSymbol)
                        .font(.system(size: 10.5, weight: .semibold))
                    Text(approval.kind.displayName.uppercased())
                        .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                }
                .foregroundStyle(accentColor)
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(accentColor.opacity(0.16), in: Capsule())

                Text(approval.title)
                    .font(.system(size: compact ? 12.5 : 13.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(2)

                Spacer(minLength: 4)

                if let toolName = approval.toolName, !toolName.isEmpty {
                    Text(toolName)
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(
                            (colorScheme == .dark ? Color.white.opacity(0.08) : Color.black.opacity(0.06)),
                            in: Capsule()
                        )
                }
            }

            if !approval.message.isEmpty {
                Text(approval.message)
                    .font(.system(size: compact ? 11.5 : 12.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }

            if let command = approval.commandPreview, !command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(command)
                        .font(.system(size: 11, weight: .medium, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .textSelection(.enabled)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    (colorScheme == .dark
                        ? Color(red: 14.0 / 255.0, green: 16.0 / 255.0, blue: 22.0 / 255.0)
                        : Color.black.opacity(0.05)),
                    in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(accentColor.opacity(0.24), lineWidth: 1)
                )
            }

            if let options = approval.options, !options.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(options, id: \.self) { option in
                            Button {
                                feedbackText = option
                            } label: {
                                Text(option)
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 4)
                                    .background(
                                        (colorScheme == .dark ? Color.white.opacity(0.09) : Color.black.opacity(0.06)),
                                        in: Capsule()
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }

            // Optional feedback / answer input
            HStack(spacing: 8) {
                TextField(
                    approval.kind == .question ? "Type your answer…" : "Optional feedback or answer…",
                    text: $feedbackText
                )
                .textFieldStyle(.plain)
                .font(.system(size: 12))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(
                    (colorScheme == .dark ? Color.white.opacity(0.06) : Color.black.opacity(0.05)),
                    in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                )
                .onSubmit {
                    if !feedbackText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        submit(.answer)
                    }
                }
            }

            // Action buttons
            HStack(spacing: 8) {
                Button {
                    submit(.approve)
                } label: {
                    HStack(spacing: 5) {
                        if isBusy {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 11.5, weight: .semibold))
                        }
                        Text("Approve")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(VibemuxTheme.emerald, in: Capsule())
                }
                .buttonStyle(.plain)
                .disabled(isBusy)

                Button {
                    submit(.deny)
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 11.5, weight: .semibold))
                        Text("Deny")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(VibemuxTheme.rose)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(VibemuxTheme.rose.opacity(0.16), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.rose.opacity(0.35), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .disabled(isBusy)

                Button {
                    submit(.answer)
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 10.5, weight: .semibold))
                        Text("Send Answer")
                            .font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(VibemuxTheme.workingBlue)
                    .padding(.horizontal, 11)
                    .padding(.vertical, 6)
                    .background(VibemuxTheme.workingBlue.opacity(0.15), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(VibemuxTheme.workingBlue.opacity(0.32), lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .disabled(isBusy || feedbackText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                Spacer()
            }
        }
        .padding(compact ? 11 : 14)
        .background(
            (colorScheme == .dark
                ? Color(red: 22.0 / 255.0, green: 25.0 / 255.0, blue: 33.0 / 255.0)
                : Color(red: 247.0 / 255.0, green: 248.0 / 255.0, blue: 251.0 / 255.0)),
            in: RoundedRectangle(cornerRadius: 12, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(accentColor.opacity(colorScheme == .dark ? 0.42 : 0.35), lineWidth: 1.2)
        )
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.28 : 0.06), radius: 8, y: 3)
    }

    private func submit(_ decision: ApprovalResponseDecision) {
        let draft = feedbackText
        Task {
            let ok = await store.respondToApproval(
                sessionId: approval.sessionId,
                approvalId: approval.id,
                decision: decision,
                feedback: draft
            )
            if ok {
                feedbackText = ""
                onResolved?()
            }
        }
    }
}
