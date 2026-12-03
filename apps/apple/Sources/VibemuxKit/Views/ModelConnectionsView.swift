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
    @State private var connections: [ModelConnection] = []
    @State private var loading = true
    @State private var error: String?
    @State private var editor: ModelEditorTarget?
    @State private var deletion: ModelConnection?
    @State private var testing: Set<String> = []
    @State private var results: [String: String] = [:]

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("Model Connections").font(.headline)
                Spacer()
                Button("Add Connection") { editor = .add }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("models.add")
            }
            Text("OpenCode CLI connects from the daemon host. For a model running on another device, use that device’s LAN address.")
                .font(.footnote).foregroundStyle(.secondary)
            if loading { ProgressView("Loading connections…").font(.footnote) }
            if let error {
                Text(error).font(.footnote).accessibilityIdentifier("models.error")
                Button("Reload connections") { Task { await load() } }
            }
            ForEach(connections) { connection in
                VStack(alignment: .leading, spacing: 4) {
                    Text(connection.name).font(.subheadline.weight(.semibold))
                        .accessibilityIdentifier("models.name.\(connection.id)")
                    Text(connection.modelId).font(.caption.monospaced())
                    Text(connection.baseUrl).font(.caption).foregroundStyle(.secondary)
                    Text(connection.hasApiKey ? "API key saved on host" : "Keyless")
                        .font(.caption).foregroundStyle(.secondary)
                    HStack {
                        Button("Edit") { editor = .edit(connection) }
                            .accessibilityIdentifier("models.edit.\(connection.id)")
                        Button(testing.contains(connection.id) ? "Checking…" : "Test Connection") {
                            Task { await test(connection) }
                        }
                        .disabled(testing.contains(connection.id))
                        .accessibilityIdentifier("models.test.\(connection.id)")
                        Spacer()
                        Button(role: .destructive) { deletion = connection } label: {
                            Image(systemName: "trash")
                        }
                        .accessibilityLabel("Delete " + connection.name)
                        .accessibilityIdentifier("models.delete.\(connection.id)")
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    if let result = results[connection.id] {
                        Text(result).font(.footnote)
                            .accessibilityIdentifier("models.testStatus.\(connection.id)")
                    }
                }
                .padding(.vertical, 4)
            }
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
    @State private var draft: ModelConnectionDraft
    @State private var saving = false
    @State private var error: String?

    init(client: DaemonClient, host: String, original: ModelConnection?, saved: @escaping (ModelConnection) -> Void) {
        self.client = client
        self.host = host
        self.saved = saved
        _draft = State(initialValue: ModelConnectionDraft(original))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("OpenAI-compatible endpoint") {
                    LabeledContent("Name") {
                        TextField("Local model", text: $draft.name)
                            .accessibilityIdentifier("models.name")
                    }
                    LabeledContent("Base URL") {
                        TextField("http://192.168.1.10:8080/v1", text: $draft.baseUrl)
                            #if os(iOS)
                            .keyboardType(.URL).textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("models.baseURL")
                    }
                    LabeledContent("Model ID") {
                        TextField("Model ID from the server", text: $draft.modelId)
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("models.modelId")
                    }
                }
                Section("Credentials") {
                    SecureField(draft.original?.hasApiKey == true ? "Replacement API key (optional)" : "API key (optional)", text: $draft.apiKey)
                        .disabled(draft.removeKey)
                        .accessibilityIdentifier("models.apiKey")
                    if draft.original?.hasApiKey == true {
                        Toggle("Remove saved key", isOn: $draft.removeKey)
                            .accessibilityIdentifier("models.clearKey")
                    }
                }
                if let message = error ?? (!draft.baseUrl.isEmpty && !draft.name.isEmpty && !draft.modelId.isEmpty
                                             ? draft.validationMessage(daemonURL: host) : nil) {
                    Text(message).font(.footnote).accessibilityIdentifier("models.formError")
                }
            }
            .formStyle(.grouped)
            .disabled(saving)
            .navigationTitle(draft.original == nil ? "Add Model Connection" : "Edit Model Connection")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : "Save") {
                        Task {
                            guard !saving else { return }
                            saving = true
                            defer { saving = false }
                            do {
                                let connection = try await client.saveModelConnection(draft, host: host)
                                draft.apiKey = ""
                                saved(connection)
                            } catch { self.error = error.localizedDescription }
                        }
                    }
                    .disabled(saving || draft.validationMessage(daemonURL: host) != nil)
                    .accessibilityIdentifier("models.save")
                }
            }
        }
        .interactiveDismissDisabled(saving)
        #if os(macOS)
        .frame(minWidth: 450, minHeight: 380)
        #endif
    }
}

struct OpenCodeConnectionPicker: View {
    let store: VibemuxStore
    let inherit: Bool
    @Binding var selected: String
    @State private var choices: [ModelConnection] = []
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Picker("Model connection", selection: $selected) {
                Text(inherit ? "Project default" : "OpenCode configuration").tag("")
                ForEach(choices) { connection in
                    Text("\(connection.name) · \(connection.modelId)").tag(connection.id)
                }
            }
            .accessibilityIdentifier("session.modelConnection")
            if let cli = store.snapshot?.daemon.harnesses.first(where: { $0.id == .opencode }) {
                Text(cli.available ? "OpenCode CLI on host" + (cli.version.map { " · " + $0 } ?? "") : "OpenCode CLI is unavailable on the daemon host.")
                    .font(.footnote).foregroundStyle(.secondary)
                    .accessibilityIdentifier("session.opencodeStatus")
            }
            if let error {
                Text(error).font(.footnote)
                Button("Reload model connections") { Task { await load() } }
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
