import SwiftUI

public struct DiscoveredChatView: View {
    @Bindable var store: VibemuxStore
    public let chat: DiscoveredChatSummary
    public let onOpenLiveSession: ((SessionRecord) -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @State private var localDetail: DiscoveredChatDetail?
    @State private var localLoading = false
    @State private var localError: String?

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

    private var isLoading: Bool {
        localLoading || (store.selectedDiscoveredChat?.compositeId == chat.compositeId && store.isLoadingDiscoveredChatDetail)
    }

    private var activeError: String? {
        localError ?? (store.selectedDiscoveredChat?.compositeId == chat.compositeId ? store.discoveredChatError : nil)
    }

    public var body: some View {
        ZStack {
            VibemuxTheme.canvasBackground(for: colorScheme)
                .ignoresSafeArea()

            VStack(spacing: 0) {
                headerBanner

                Divider()
                    .opacity(0.28)

                transcriptBody
            }
        }
        .task(id: chat.compositeId) {
            guard detail == nil else { return }
            await loadDetailLocally()
        }
    }

    private func loadDetailLocally() async {
        localLoading = true
        localError = nil
        do {
            let loaded = try await store.client.fetchDiscoveredChatDetail(source: chat.source, id: chat.id)
            guard !Task.isCancelled else { return }
            localDetail = loaded
        } catch {
            guard !Task.isCancelled else { return }
            localError = error.localizedDescription
        }
        localLoading = false
    }

    // MARK: - Header Summary & Primary Action

    private var headerBanner: some View {
        let summary = detail?.summary ?? chat

        return HStack(alignment: .center, spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(sourceColor.opacity(colorScheme == .dark ? 0.18 : 0.13))
                    .frame(width: 34, height: 34)
                Image(systemName: summary.source.sfSymbol)
                    .font(.system(size: 14.5, weight: .semibold))
                    .foregroundStyle(sourceColor)
            }

            VStack(alignment: .leading, spacing: 3) {
                Text(summary.cleanTitle)
                    .font(.system(size: 14, weight: .semibold))
                    .lineLimit(1)
                    .truncationMode(.tail)

                HStack(spacing: 6) {
                    Text(summary.source.displayName)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(sourceColor)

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

            primaryActionButton(for: summary)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.65))
    }

    @ViewBuilder
    private func primaryActionButton(for summary: DiscoveredChatSummary) -> some View {
        if summary.resumable {
            Button {
                PlatformHaptics.lightImpact()
                Task {
                    if let session = await store.resumeDiscoveredChat(summary) {
                        onOpenLiveSession?(session)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    if store.isResumingDiscoveredChat {
                        ProgressView()
                            .controlSize(.mini)
                    } else {
                        Image(systemName: "play.fill")
                            .font(.system(size: 10.5, weight: .bold))
                    }
                    Text(store.isResumingDiscoveredChat ? "Resuming…" : "Resume in Vibemux")
                        .font(.system(size: 12, weight: .semibold))
                        .lineLimit(1)
                }
            }
            .vibemuxGlassButtonStyle(prominent: true)
            .tint(sourceColor)
            .disabled(store.isResumingDiscoveredChat)
            .fixedSize()
        } else {
            Button {
                PlatformHaptics.lightImpact()
                Task {
                    if let session = await store.openWorkspaceForDiscoveredChat(summary) {
                        onOpenLiveSession?(session)
                    }
                }
            } label: {
                Label("Open Workspace", systemImage: "folder")
                    .font(.system(size: 12, weight: .semibold))
                    .lineLimit(1)
            }
            .vibemuxGlassButtonStyle(prominent: true)
            .tint(sourceColor)
            .fixedSize()
        }
    }

    // MARK: - Conversation Transcript

    @ViewBuilder
    private var transcriptBody: some View {
        if isLoading && detail == nil {
            VStack(spacing: 12) {
                ProgressView()
                    .controlSize(.small)
                Text("Loading \(chat.source.displayName) transcript…")
                    .font(.system(size: 12.5))
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = activeError, detail == nil {
            VStack(spacing: 12) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 24, weight: .light))
                    .foregroundStyle(VibemuxTheme.amber)
                Text("Unable to load chat transcript")
                    .font(.system(size: 14, weight: .semibold))
                Text(error)
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
                Button("Retry") {
                    Task { await loadDetailLocally() }
                }
                .vibemuxGlassButtonStyle(prominent: false)
            }
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let loaded = detail {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if loaded.truncated {
                        HStack(spacing: 6) {
                            Image(systemName: "clock.arrow.circlepath")
                                .font(.system(size: 11))
                            Text("Showing latest \(loaded.messages.count) messages (secret-scrubbed)")
                                .font(.system(size: 11))
                        }
                        .foregroundStyle(.secondary)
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
                                .foregroundStyle(.secondary)
                            if !loaded.summary.preview.isEmpty {
                                Text(loaded.summary.preview)
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(.tertiary)
                                    .multilineTextAlignment(.center)
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 40)
                    } else {
                        ForEach(Array(loaded.messages.enumerated()), id: \.offset) { _, message in
                            messageBubble(message)
                        }
                    }

                    Color.clear.frame(height: 24)
                }
                .padding(.horizontal, 20)
                .padding(.top, 16)
                .frame(maxWidth: 840)
                .frame(maxWidth: .infinity, alignment: .center)
            }
            .background(VibemuxTheme.terminalSurface(for: colorScheme))
        } else {
            VStack(spacing: 10) {
                Text(chat.preview.isEmpty ? "Select a chat to read its messages." : chat.preview)
                    .font(.system(size: 13))
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 420)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func messageBubble(_ message: DiscoveredChatMessage) -> some View {
        let isUser = message.isUser
        let bubbleShape = RoundedRectangle(cornerRadius: 16, style: .continuous)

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
                    } else {
                        Text("You")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }

                    if let ts = message.timestamp, ts > 0 {
                        Text(VibemuxFormat.relativeTime(fromEpochMs: ts))
                            .font(.system(size: 10))
                            .foregroundStyle(.tertiary)
                    }
                }
                .padding(.horizontal, 4)

                Text(message.text)
                    .font(.system(size: 13))
                    .lineSpacing(3.5)
                    .foregroundStyle(.primary.opacity(colorScheme == .dark ? 0.92 : 0.90))
                    .textSelection(.enabled)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(
                        bubbleShape.fill(
                            isUser
                                ? Color.accentColor.opacity(colorScheme == .dark ? 0.22 : 0.13)
                                : VibemuxTheme.smokedGlassFill(for: colorScheme).opacity(colorScheme == .dark ? 0.72 : 0.90)
                        )
                    )
                    .overlay(
                        bubbleShape.strokeBorder(
                            isUser
                                ? Color.accentColor.opacity(colorScheme == .dark ? 0.36 : 0.24)
                                : VibemuxTheme.hairline(for: colorScheme),
                            lineWidth: 0.75
                        )
                    )
            }
            .frame(maxWidth: 620, alignment: isUser ? .trailing : .leading)

            if !isUser {
                Spacer(minLength: 36)
            }
        }
    }
}
