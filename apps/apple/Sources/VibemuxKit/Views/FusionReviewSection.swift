import SwiftUI

struct FusionReviewSection: View {
    let projectId: String
    let store: VibemuxStore
    @Environment(\.colorScheme) private var scheme
    @State private var scope = FusionScope.workingTree

    var body: some View {
        let context = FusionContext(endpoint: store.config.baseURL, projectId: projectId, scope: scope)
        VibemuxGlassCard(cornerRadius: 16, padding: 15) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Label("Smithers Fusions", systemImage: "person.2")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: scheme))
                        .accessibilityAddTraits(.isHeader)

                    Spacer(minLength: 8)

                    Picker("Review diff", selection: $scope) {
                        ForEach(FusionScope.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.menu)
                    .labelsHidden()
                    .accessibilityIdentifier("fusion.scope")
                }

                FusionReviewControls(context: context, client: store.client)
                    .id(context)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

private struct FusionResultDetail: Identifiable {
    let title: String
    let text: String
    var id: String { title }
}

private struct FusionReviewControls: View {
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var colorScheme
    @State private var model: FusionReviewModel
    @State private var detail: FusionResultDetail?

    init(context: FusionContext, client: DaemonClient) {
        _model = State(initialValue: FusionReviewModel(context: context, client: client))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let snapshot = model.overview {
                Text(snapshot.diffPreview.hasDiff ? snapshot.diffPreview.summary : (snapshot.diffPreview.reason ?? snapshot.diffPreview.summary))
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .accessibilityIdentifier("fusion.preview")

                VStack(alignment: .leading, spacing: 8) {
                    ForEach(FusionProvider.allCases, id: \.self) { provider in
                        authRow(provider, auth: snapshot.fusion.providers.first { $0.provider == provider })
                    }
                }

                if !snapshot.fusion.available, snapshot.fusion.status != "providers_unavailable", let reason = snapshot.fusion.reason {
                    Text(reason)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            } else if model.overviewError == nil {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.mini)
                    Text("Checking diff and CLI logins…")
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }

            LiquidGlassGroup(spacing: 8) {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { reviewButton; refreshButton }
                    VStack(alignment: .leading, spacing: 8) { reviewButton; refreshButton }
                }
            }

            if let error = model.startError ?? model.overviewError ?? model.pollError {
                Text(error)
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.rose)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(VibemuxTheme.rose.opacity(0.10), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .accessibilityIdentifier("fusion.error")
            }

            if let run = model.selected { runDetails(run) }

            if !model.runs.isEmpty {
                DisclosureGroup("Review history (\(model.runs.count))") {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(model.runs) { run in
                            let isSelected = model.selectedId == run.id
                            Button {
                                PlatformHaptics.lightImpact()
                                model.selectedId = run.id
                            } label: {
                                HStack(spacing: 8) {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("\(run.scope.title) · \(run.status.rawValue.capitalized)")
                                            .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        Text(Date(timeIntervalSince1970: run.createdAt / 1000), format: .dateTime.month().day().hour().minute())
                                            .font(.system(size: 10.5, design: .monospaced))
                                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    }
                                    Spacer(minLength: 4)
                                    if isSelected {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 10, weight: .semibold))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    }
                                }
                                .padding(.horizontal, 10)
                                .padding(.vertical, 7)
                                .background(
                                    RoundedRectangle(cornerRadius: 9, style: .continuous)
                                        .fill(isSelected ? VibemuxTheme.selectionFill(for: colorScheme) : VibemuxTheme.subtleFill(for: colorScheme))
                                )
                                .contentShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("fusion.history.\(run.id)")
                        }
                    }
                    .padding(.top, 6)
                }
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .accessibilityIdentifier("fusion.history")
            }
        }
        .task(id: phase) {
            if phase == .active { await model.refresh() }
        }
        .task(id: phase == .active ? model.runningIds : []) {
            if phase == .active { await model.pollRunning() }
        }
        .sheet(item: $detail) { item in
            VStack(spacing: 0) {
                VibemuxSheetHeader(item.title, onDismiss: { detail = nil })
                    .background(VibemuxTheme.elevatedSurface(for: colorScheme))

                ScrollView {
                    Text(item.text)
                        .font(.system(size: 13))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .textSelection(.enabled)
                }
            }
            .background(VibemuxTheme.canvasBackground(for: colorScheme))
            #if os(macOS)
            .frame(minWidth: 460, minHeight: 380)
            #endif
        }
    }

    private var reviewButton: some View {
        Button {
            PlatformHaptics.lightImpact()
            Task { await model.start() }
        } label: {
            HStack(spacing: 5) {
                if model.starting {
                    ProgressView().controlSize(.mini)
                } else {
                    Image(systemName: "doc.text.magnifyingglass")
                        .font(.system(size: 10.5, weight: .semibold))
                }
                Text(model.starting ? "Starting review…" : "Review with Claude + Codex")
                    .lineLimit(1)
            }
        }
        .vibemuxPillButton(prominent: true, compact: true)
        .disabled(!model.canStart)
        .accessibilityIdentifier("fusion.start")
    }

    private var refreshButton: some View {
        Button {
            PlatformHaptics.lightImpact()
            Task { await model.refresh() }
        } label: {
            HStack(spacing: 4) {
                if model.refreshing {
                    ProgressView().controlSize(.mini)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 10, weight: .semibold))
                }
                Text("Refresh")
                    .lineLimit(1)
            }
        }
        .vibemuxPillButton(prominent: false, compact: true)
        .disabled(model.refreshing || model.starting)
        .accessibilityLabel("Refresh diff and CLI logins")
        .accessibilityIdentifier("fusion.refresh")
    }

    @ViewBuilder
    private func authRow(_ provider: FusionProvider, auth: FusionProviderAuth?) -> some View {
        let state = auth?.state ?? .unknown
        let dotColor: Color = switch state {
        case .signedIn: VibemuxTheme.emerald
        case .signedOut, .notInstalled: VibemuxTheme.amber
        case .unknown: VibemuxTheme.slate
        }

        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 6, height: 6)
                Text("\(provider.cliName) · \(state.label)")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .accessibilityIdentifier("fusion.auth.\(provider.rawValue)")
            }
            if state != .signedIn {
                let instruction = switch state {
                case .signedOut: "Reviews use the CLI account on this Mac. In Terminal, activate the profile used by Smithers, run \(provider.loginCommand), then tap Refresh."
                case .notInstalled: "Install \(provider.cliName) on the Mac running Vibemux, then run \(provider.loginCommand) in Terminal."
                case .unknown: "Check \(provider.statusCommand) in Terminal on the Mac running Vibemux, then tap Refresh."
                case .signedIn: ""
                }
                Text(instruction)
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .textSelection(.enabled)
                    .padding(.leading, 12)
                    .accessibilityIdentifier("fusion.login.\(provider.rawValue)")
            }
        }
    }

    @ViewBuilder
    private func runDetails(_ run: FusionRun) -> some View {
        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

        HStack(spacing: 8) {
            Text("Review \(run.status.rawValue.capitalized)")
                .font(.system(size: 13.5, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .accessibilityValue(run.id)
                .accessibilityIdentifier("fusion.status")
            Spacer(minLength: 6)
            Text(run.id)
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                .textSelection(.enabled)
                .lineLimit(1)
                .truncationMode(.middle)
                .accessibilityIdentifier("fusion.runId")
        }

        Text("\(run.scope.title) · \(run.diffSummary)")
            .font(.system(size: 11.5))
            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

        if let error = run.error {
            Text(error)
                .font(.system(size: 11.5))
                .foregroundStyle(VibemuxTheme.rose)
                .accessibilityIdentifier("fusion.runError")
        }

        VStack(spacing: 7) {
            ForEach(run.panelists, id: \.model) { panel in
                resultRow(
                    title: panel.model.cliName + " review",
                    status: panel.status,
                    text: panel.answer,
                    error: panel.error,
                    id: "fusion.result." + panel.model.rawValue
                )
            }
            resultRow(
                title: "Synthesis · " + run.judge.model.cliName,
                status: run.judge.status,
                text: run.judge.synthesis,
                error: run.judge.error,
                id: "fusion.synthesis"
            )
        }
    }

    private func resultRow(title: String, status: FusionStatus, text: String, error: String?, id: String) -> some View {
        let fullText = [text, error ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        return Button {
            PlatformHaptics.lightImpact()
            detail = FusionResultDetail(title: title, text: fullText)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 4)
                    if !fullText.isEmpty {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    }
                }
                Text(fullText.isEmpty ? status.rawValue.capitalized : fullText)
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(2)
            }
            .padding(.horizontal, 11)
            .padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(VibemuxTheme.subtleFill(for: colorScheme)))
            .overlay(
                shape.strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .disabled(fullText.isEmpty)
        .accessibilityLabel(title)
        .accessibilityValue(fullText.isEmpty ? status.rawValue.capitalized : fullText)
        .accessibilityIdentifier(id)
    }
}
