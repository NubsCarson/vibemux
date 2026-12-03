import SwiftUI

struct FusionReviewSection: View {
    let projectId: String
    let store: VibemuxStore
    @Environment(\.colorScheme) private var scheme
    @State private var scope = FusionScope.workingTree

    var body: some View {
        let context = FusionContext(endpoint: store.config.baseURL, projectId: projectId, scope: scope)
        VStack(alignment: .leading, spacing: 12) {
            Label("Smithers Fusions", systemImage: "person.2")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Picker("Review diff", selection: $scope) {
                ForEach(FusionScope.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("fusion.scope")

            FusionReviewControls(context: context, client: store.client)
                .id(context)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(VibemuxTheme.cardSurface(for: scheme), in: RoundedRectangle(cornerRadius: 14))
    }
}

private struct FusionResultDetail: Identifiable {
    let title: String
    let text: String
    var id: String { title }
}

private struct FusionReviewControls: View {
    @Environment(\.scenePhase) private var phase
    @State private var model: FusionReviewModel
    @State private var detail: FusionResultDetail?

    init(context: FusionContext, client: DaemonClient) {
        _model = State(initialValue: FusionReviewModel(context: context, client: client))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let snapshot = model.overview {
                Text(snapshot.diffPreview.hasDiff ? snapshot.diffPreview.summary : (snapshot.diffPreview.reason ?? snapshot.diffPreview.summary))
                    .font(.subheadline)
                    .accessibilityIdentifier("fusion.preview")
                ForEach(FusionProvider.allCases, id: \.self) { provider in
                    authRow(provider, auth: snapshot.fusion.providers.first { $0.provider == provider })
                }
                if !snapshot.fusion.available, snapshot.fusion.status != "providers_unavailable", let reason = snapshot.fusion.reason {
                    Text(reason).font(.footnote).foregroundStyle(.secondary)
                }
            } else if model.overviewError == nil {
                ProgressView("Checking diff and CLI logins…").font(.subheadline)
            }
            ViewThatFits(in: .horizontal) {
                HStack { reviewButton; refreshButton }
                VStack(alignment: .leading) { reviewButton; refreshButton }
            }
            if let error = model.startError ?? model.overviewError ?? model.pollError {
                Text(error).font(.footnote).foregroundStyle(.secondary)
                    .accessibilityIdentifier("fusion.error")
            }
            if let run = model.selected { runDetails(run) }
            if !model.runs.isEmpty {
                DisclosureGroup("Review history (\(model.runs.count))") {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(model.runs) { run in
                            Button {
                                model.selectedId = run.id
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("\(run.scope.title) · \(run.status.rawValue.capitalized)")
                                    Text(Date(timeIntervalSince1970: run.createdAt / 1000), format: .dateTime.month().day().hour().minute())
                                        .font(.caption)
                                }
                            }
                            .accessibilityIdentifier("fusion.history.\(run.id)")
                        }
                    }
                }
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
            NavigationStack {
                ScrollView {
                    Text(item.text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                        .textSelection(.enabled)
                }
                .navigationTitle(item.title)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { detail = nil }
                    }
                }
            }
            #if os(macOS)
            .frame(minWidth: 440, minHeight: 360)
            #endif
        }
    }

    private var reviewButton: some View {
        Button {
            Task { await model.start() }
        } label: {
            Text(model.starting ? "Starting review…" : "Review with Claude + Codex")
        }
        .vibemuxGlassButtonStyle(prominent: true)
        .disabled(!model.canStart)
        .accessibilityIdentifier("fusion.start")
    }

    private var refreshButton: some View {
        Button("Refresh") { Task { await model.refresh() } }
            .disabled(model.refreshing || model.starting)
            .accessibilityLabel("Refresh diff and CLI logins")
            .accessibilityIdentifier("fusion.refresh")
    }

    @ViewBuilder
    private func authRow(_ provider: FusionProvider, auth: FusionProviderAuth?) -> some View {
        let state = auth?.state ?? .unknown
        VStack(alignment: .leading, spacing: 3) {
            Text("\(provider.cliName) · \(state.label)")
                .font(.subheadline.weight(.medium))
                .accessibilityIdentifier("fusion.auth.\(provider.rawValue)")
            if state != .signedIn {
                let instruction = switch state {
                case .signedOut: "Reviews use the CLI account on this Mac. In Terminal, activate the profile used by Smithers, run \(provider.loginCommand), then tap Refresh."
                case .notInstalled: "Install \(provider.cliName) on the Mac running Vibemux, then run \(provider.loginCommand) in Terminal."
                case .unknown: "Check \(provider.statusCommand) in Terminal on the Mac running Vibemux, then tap Refresh."
                case .signedIn: ""
                }
                Text(instruction)
                    .font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
                    .accessibilityIdentifier("fusion.login.\(provider.rawValue)")
            }
        }
    }

    @ViewBuilder
    private func runDetails(_ run: FusionRun) -> some View {
        Divider()
        Text("Review \(run.status.rawValue.capitalized)")
            .font(.headline)
            .accessibilityValue(run.id)
            .accessibilityIdentifier("fusion.status")
        Text(run.id)
            .font(.caption.monospaced())
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
            .accessibilityIdentifier("fusion.runId")
        Text("\(run.scope.title) · \(run.diffSummary)")
            .font(.footnote).foregroundStyle(.secondary)
        if let error = run.error {
            Text(error).font(.footnote)
                .accessibilityIdentifier("fusion.runError")
        }
        ForEach(run.panelists, id: \.model) { panel in
            resultRow(title: panel.model.cliName + " review", status: panel.status,
                      text: panel.answer, error: panel.error, id: "fusion.result." + panel.model.rawValue)
        }
        resultRow(title: "Synthesis · " + run.judge.model.cliName, status: run.judge.status,
                  text: run.judge.synthesis, error: run.judge.error, id: "fusion.synthesis")
    }

    private func resultRow(title: String, status: FusionStatus, text: String, error: String?, id: String) -> some View {
        let fullText = [text, error ?? ""].filter { !$0.isEmpty }.joined(separator: "\n\n")
        return Button {
            detail = FusionResultDetail(title: title, text: fullText)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(title).font(.subheadline.weight(.semibold))
                    Spacer()
                    if !fullText.isEmpty { Image(systemName: "chevron.right").font(.caption) }
                }
                Text(fullText.isEmpty ? status.rawValue.capitalized : fullText)
                    .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .buttonStyle(.plain)
        .disabled(fullText.isEmpty)
        .accessibilityLabel(title)
        .accessibilityValue(fullText.isEmpty ? status.rawValue.capitalized : fullText)
        .accessibilityIdentifier(id)
    }
}
