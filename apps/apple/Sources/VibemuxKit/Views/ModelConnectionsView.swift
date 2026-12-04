import SwiftUI

private enum ModelEditorTarget: Identifiable {
    case add, edit(ModelConnection)
    var connection: ModelConnection? {
        if case .edit(let connection) = self { return connection }
        return nil
    }
    var id: String { connection?.id ?? "new" }
}

struct ModelConnectionsSection: View {
    let client: DaemonClient
    let host: String
    @Environment(\.colorScheme) private var colorScheme
    @State private var connections: [ModelConnection] = []
    @State private var loading = true
    @State private var error: String?
    @State private var editor: ModelEditorTarget?
    @State private var deletion: ModelConnection?
    @State private var testing: Set<String> = []
    @State private var results: [String: String] = [:]

    var body: some View {
        VibemuxGlassSection("Model Providers", icon: "cpu", card: false) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Connect local or OpenAI-compatible endpoints (Ollama, LM Studio, or LAN servers).")
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)

                if loading {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.mini)
                        Text("Loading providers…")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .padding(.vertical, 4)
                }

                if let error {
                    VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.rose) {
                        HStack(alignment: .center, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.rose)
                            Text(error)
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("models.error")
                            Spacer(minLength: 6)
                            VibemuxGlassButton("Reload", compact: true) {
                                Task { await load() }
                            }
                        }
                    }
                }

                if !loading && error == nil && connections.isEmpty {
                    VibemuxGlassCard(cornerRadius: 11, padding: 12) {
                        Text("No custom model endpoints added yet.")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }

                ForEach(connections) { connection in
                    VibemuxGlassCard(cornerRadius: 12, padding: 11) {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                Text(connection.name)
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .accessibilityIdentifier("models.name.\(connection.id)")

                                Spacer(minLength: 6)

                                VibemuxGlassBadge(
                                    connection.hasApiKey ? "Key Saved" : "No Key",
                                    icon: connection.hasApiKey ? "key.fill" : nil,
                                    tint: connection.hasApiKey ? VibemuxTheme.emerald : nil,
                                    monospaced: false
                                )
                            }

                            VStack(alignment: .leading, spacing: 2) {
                                Text(connection.modelId)
                                    .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Text(connection.baseUrl)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }

                            LiquidGlassGroup(spacing: 6) {
                                HStack(spacing: 6) {
                                    Button("Edit") { editor = .edit(connection) }
                                        .vibemuxPillButton(compact: true)
                                        .accessibilityIdentifier("models.edit.\(connection.id)")

                                    Button(testing.contains(connection.id) ? "Testing…" : "Test") {
                                        Task { await test(connection) }
                                    }
                                    .vibemuxPillButton(compact: true)
                                    .disabled(testing.contains(connection.id))
                                    .accessibilityIdentifier("models.test.\(connection.id)")

                                    Spacer()

                                    Button(role: .destructive) { deletion = connection } label: {
                                        Image(systemName: "trash")
                                    }
                                    .vibemuxPillButton(destructive: true, compact: true)
                                    .accessibilityLabel("Delete " + connection.name)
                                    .accessibilityIdentifier("models.delete.\(connection.id)")
                                }
                            }

                            if let result = results[connection.id] {
                                let isVerified = result.hasPrefix("Verified")
                                HStack(alignment: .top, spacing: 6) {
                                    Image(systemName: isVerified ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                        .font(.system(size: 11))
                                        .foregroundStyle(isVerified ? VibemuxTheme.emerald : VibemuxTheme.rose)
                                        .padding(.top, 1)
                                    Text(result)
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(isVerified ? VibemuxTheme.emerald : VibemuxTheme.rose)
                                        .fixedSize(horizontal: false, vertical: true)
                                        .accessibilityIdentifier("models.testStatus.\(connection.id)")
                                }
                            }
                        }
                    }
                }
            }
        } trailing: {
            VibemuxGlassButton("Add", systemImage: "plus", compact: true) {
                editor = .add
            }
            .accessibilityIdentifier("models.add")
        }
        .task { await load() }
        .sheet(item: $editor) { target in
            ModelConnectionEditor(client: client, host: host, original: target.connection) { saved in
                if let i = connections.firstIndex(where: { $0.id == saved.id }) {
                    connections[i] = saved
                } else {
                    connections.append(saved)
                }
                results[saved.id] = nil
                editor = nil
            }
            .preferredColorScheme(colorScheme)
        }
        .alert("Delete model connection?", isPresented: Binding(get: { deletion != nil }, set: { if !$0 { deletion = nil } }),
               presenting: deletion) { connection in
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) {
                Task {
                    do {
                        try await client.deleteModelConnection(connection.id, host: host)
                        connections.removeAll { $0.id == connection.id }
                        results[connection.id] = nil
                    } catch { self.error = error.localizedDescription }
                }
            }
        } message: { connection in
            Text("Remove \(connection.name) and its saved credentials from the daemon host?")
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let fetched = try await client.fetchModelConnections()
            guard !Task.isCancelled else { return }
            connections = fetched
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func test(_ connection: ModelConnection) async {
        guard testing.insert(connection.id).inserted else { return }
        defer { testing.remove(connection.id) }
        do {
            try await client.checkModelConnection(connection, host: host)
            if connections.contains(connection) {
                results[connection.id] = "Verified · the endpoint lists \(connection.modelId)."
            }
        } catch {
            if connections.contains(connection) {
                results[connection.id] = "Model check failed · " + error.localizedDescription
            }
        }
    }
}

private struct ModelConnectionEditor: View {
    let client: DaemonClient
    let host: String
    let saved: (ModelConnection) -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @State private var draft: ModelConnectionDraft
    @State private var saving = false
    @State private var error: String?

    init(client: DaemonClient, host: String, original: ModelConnection?, saved: @escaping (ModelConnection) -> Void) {
        self.client = client
        self.host = host
        self.saved = saved
        _draft = State(initialValue: ModelConnectionDraft(original))
    }

    private var titleText: String {
        draft.original == nil ? "Add Model Provider" : "Edit Model Provider"
    }

    private var validationErrorText: String? {
        if let error { return error }
        if !draft.baseUrl.isEmpty && !draft.name.isEmpty && !draft.modelId.isEmpty {
            return draft.validationMessage(daemonURL: host)
        }
        return nil
    }

    private var canSave: Bool {
        !saving && draft.validationMessage(daemonURL: host) == nil
    }

    var body: some View {
        #if os(iOS)
        NavigationStack {
            editorContent
                .navigationTitle(titleText)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }.disabled(saving)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saving ? "Saving…" : "Save") {
                            saveConnection()
                        }
                        .disabled(!canSave)
                        .accessibilityIdentifier("models.save")
                    }
                }
        }
        .interactiveDismissDisabled(saving)
        #else
        VStack(spacing: 0) {
            VibemuxSheetHeader(
                titleText,
                subtitle: "OpenAI-compatible API endpoint",
                showCloseButton: !saving
            )

            editorContent

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .vibemuxPillButton()
                    .disabled(saving)
                Button(saving ? "Saving…" : "Save") {
                    saveConnection()
                }
                .vibemuxPillButton(prominent: true)
                .disabled(!canSave)
                .accessibilityIdentifier("models.save")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .interactiveDismissDisabled(saving)
        .frame(minWidth: 460, idealWidth: 480, minHeight: 420)
        #endif
    }

    private var editorContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VibemuxGlassSection("Endpoint", icon: "network") {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Name")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        VibemuxGlassTextField("Local model", text: $draft.name)
                            .accessibilityIdentifier("models.name")
                    }

                    VStack(alignment: .leading, spacing: 5) {
                        Text("Base URL")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        VibemuxGlassTextField(
                            "http://192.168.1.10:8080/v1",
                            text: $draft.baseUrl,
                            icon: "link",
                            monospaced: true
                        )
                        #if os(iOS)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        #endif
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("models.baseURL")
                    }

                    VStack(alignment: .leading, spacing: 5) {
                        Text("Model ID")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        VibemuxGlassTextField(
                            "Model ID from the server",
                            text: $draft.modelId,
                            icon: "cpu",
                            monospaced: true
                        )
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("models.modelId")
                    }
                }

                VibemuxGlassSection("API Key", icon: "key") {
                    VibemuxGlassTextField(
                        draft.original?.hasApiKey == true ? "Replacement API key (optional)" : "API key (optional)",
                        text: $draft.apiKey,
                        isSecure: true,
                        icon: "lock",
                        monospaced: true
                    )
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
                    .disabled(draft.removeKey)
                    .accessibilityIdentifier("models.apiKey")

                    if draft.original?.hasApiKey == true {
                        Toggle("Remove saved key", isOn: $draft.removeKey)
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .accessibilityIdentifier("models.clearKey")
                    }
                }

                if let message = validationErrorText {
                    VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.amber) {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.amber)
                                .padding(.top, 1)
                            Text(message)
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("models.formError")
                        }
                    }
                }
            }
            .padding(16)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        .disabled(saving)
    }

    private func saveConnection() {
        Task {
            guard !saving else { return }
            saving = true
            defer { saving = false }
            do {
                let connection = try await client.saveModelConnection(draft, host: host)
                draft.apiKey = ""
                saved(connection)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

struct OpenCodeConnectionPicker: View {
    let store: VibemuxStore
    let inherit: Bool
    @Binding var selected: String
    @Environment(\.colorScheme) private var colorScheme
    @State private var choices: [ModelConnection] = []
    @State private var error: String?

    var body: some View {
        VibemuxGlassCard(cornerRadius: 11, padding: 10) {
            VStack(alignment: .leading, spacing: 7) {
                HStack(spacing: 8) {
                    Text("Model Connection")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 6)
                    Picker("Model connection", selection: $selected) {
                        Text(inherit ? "Project default" : "OpenCode configuration").tag("")
                        ForEach(choices) { connection in
                            Text("\(connection.name) · \(connection.modelId)").tag(connection.id)
                        }
                    }
                    .labelsHidden()
                    .pickerStyle(.menu)
                    .accessibilityIdentifier("session.modelConnection")
                }

                if let cli = store.snapshot?.daemon.harnesses.first(where: { $0.id == .opencode }) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(cli.available ? VibemuxTheme.emerald : VibemuxTheme.amber)
                            .frame(width: 6, height: 6)
                        Text(cli.available ? "OpenCode ready" + (cli.version.map { " · " + $0 } ?? "") : "OpenCode CLI not found on host.")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .accessibilityIdentifier("session.opencodeStatus")
                    }
                }

                if let error {
                    HStack(spacing: 8) {
                        Text(error)
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.rose)
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 4)
                        VibemuxGlassButton("Reload", compact: true) {
                            Task { await load() }
                        }
                    }
                }
            }
        }
        .task(id: store.config.baseURL) { await load() }
    }

    private func load() async {
        do {
            let fetched = try await store.client.fetchModelConnections()
            guard !Task.isCancelled else { return }
            choices = fetched
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
