import SwiftUI
#if os(macOS)
import AppKit
#endif

// MARK: - Connection & Settings Sheet

public struct SettingsSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var baseURL: String
    @State private var bearerToken: String
    @State private var isTesting = false
    @State private var testStatus: String?

    // Wave B: Push Webhook (ntfy / Generic) & ~/.vibemux/init.lua state
    @State private var webhookUrl = ""
    @State private var webhookBearer = ""
    @State private var notifyOnBlocked = true
    @State private var notifyOnApproval = true
    @State private var notifyOnDone = false
    @State private var defaultTerminalMode: TerminalRenderMode = .clean
    @State private var initLuaRaw = ""
    @State private var didHydrateConfig = false

    private static let starterInitLua = """
    vibemux.setup {
      terminal = {
        defaultMode = "clean",
        fontSize = 13,
      },
      notifications = {
        onBlocked = true,
        onApproval = true,
        onDone = false,
      },
    }
    """

    public init(store: VibemuxStore) {
        self.store = store
        _baseURL = State(initialValue: store.config.baseURL)
        _bearerToken = State(initialValue: store.config.bearerToken)
        if let resp = store.daemonConfig {
            _webhookUrl = State(initialValue: resp.config.notifications.webhookUrl ?? "")
            _webhookBearer = State(initialValue: resp.config.notifications.webhookBearer ?? "")
            _notifyOnBlocked = State(initialValue: resp.config.notifications.onBlocked)
            _notifyOnApproval = State(initialValue: resp.config.notifications.onApproval)
            _notifyOnDone = State(initialValue: resp.config.notifications.onDone)
            let initialMode: TerminalRenderMode = switch resp.config.terminal.defaultMode.lowercased() {
            case "raw": .raw
            case "terminal": .terminal
            default: .clean
            }
            _defaultTerminalMode = State(initialValue: initialMode)
            _initLuaRaw = State(initialValue: resp.initLuaRaw ?? "")
            _didHydrateConfig = State(initialValue: true)
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Connection & Daemon")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Configure local loopback or paired Tailscale daemon endpoint")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Daemon URL")
                            .font(.system(size: 12, weight: .medium))
                        TextField("http://127.0.0.1:4390", text: $baseURL)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            #endif

                        Text("Bearer Token (optional on loopback; vbm_* for paired devices)")
                            .font(.system(size: 12, weight: .medium))
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 4)
                        SecureField("Optional Bearer token", text: $bearerToken)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif

                        HStack(spacing: 8) {
                            Button("Reset Localhost") {
                                baseURL = DaemonConnectionConfig.defaultLoopbackURL
                                bearerToken = ""
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .lineLimit(1)

                            Spacer(minLength: 8)

                            Button(isTesting ? "Connecting…" : "Save & Connect") {
                                Task {
                                    isTesting = true
                                    testStatus = nil
                                    let ok = await store.applyConnection(baseURL: baseURL, bearerToken: bearerToken)
                                    isTesting = false
                                    if ok {
                                        dismiss()
                                    } else {
                                        testStatus = "Saved, but unable to reach daemon right now."
                                    }
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                            .lineLimit(1)
                            .disabled(isTesting)
                        }
                        .padding(.top, 4)

                        if let testStatus {
                            Text(testStatus)
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.amber)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }

                    if let daemon = store.snapshot?.daemon {
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        VStack(alignment: .leading, spacing: 8) {
                            Text("LIVE DAEMON")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)

                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 14) {
                                    Label("PID \(daemon.pid)", systemImage: "cpu").fixedSize()
                                    Label("Port \(daemon.port)", systemImage: "network").fixedSize()
                                    Label(VibemuxFormat.uptime(daemon.uptimeMs), systemImage: "clock").fixedSize()
                                }
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(.secondary)
                            }

                            if !daemon.harnesses.isEmpty {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        ForEach(daemon.harnesses) { h in
                                            HStack(spacing: 4) {
                                                Circle()
                                                    .fill(h.available ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.5))
                                                    .frame(width: 6, height: 6)
                                                Text(h.id.rawValue)
                                                    .font(.system(size: 11, design: .monospaced))
                                                    .lineLimit(1)
                                            }
                                            .padding(.horizontal, 7)
                                            .padding(.vertical, 3)
                                            .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                                            .fixedSize()
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    // Wave B: User-Owned Push Notifications (ntfy / Webhook) + ~/.vibemux/init.lua
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text("PUSH WEBHOOKS (NTFY) & INIT.LUA")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)
                            Spacer()
                            if store.isLoadingDaemonConfig {
                                ProgressView().controlSize(.mini)
                            }
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Text("ntfy / Push Webhook URL")
                                .font(.system(size: 12, weight: .medium))
                            TextField("https://ntfy.sh/vibemux-alerts", text: $webhookUrl)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12, design: .monospaced))
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                                #endif

                            Text("Webhook Bearer Token (optional; leave \"***\" to preserve existing)")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(.secondary)
                                .padding(.top, 2)
                            TextField("Optional Bearer token", text: $webhookBearer)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12, design: .monospaced))
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            Toggle("Notify on OSC 7501 Blocked (agent needs input)", isOn: $notifyOnBlocked)
                                .font(.system(size: 12))
                            Toggle("Notify on Pending Bridge Approval", isOn: $notifyOnApproval)
                                .font(.system(size: 12))
                            Toggle("Notify on Session Done", isOn: $notifyOnDone)
                                .font(.system(size: 12))
                        }
                        .padding(10)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

                        HStack(spacing: 10) {
                            Text("Default Terminal Mode")
                                .font(.system(size: 12, weight: .medium))
                            Spacer()
                            Picker("Default Mode", selection: $defaultTerminalMode) {
                                ForEach(TerminalRenderMode.allCases) { mode in
                                    Text(mode.rawValue).tag(mode)
                                }
                            }
                            .pickerStyle(.segmented)
                            .labelsHidden()
                            .frame(width: 196)
                        }

                        // Wave D: Terminal Engine Status Badge & Preference (GhosttyKit Metal GPU / SwiftTerm VT100)
                        VStack(alignment: .leading, spacing: 8) {
                            let engineCaps = store.terminalEngineCapabilities
                            let isMetal = engineCaps.usesGhosttyMetal
                            let badgeTint = isMetal ? VibemuxTheme.emerald : VibemuxTheme.cyan

                            HStack(spacing: 8) {
                                Text("Terminal Engine")
                                    .font(.system(size: 12, weight: .medium))
                                Spacer()
                                HStack(spacing: 5) {
                                    Image(systemName: isMetal ? "sparkles" : "apple.terminal")
                                        .font(.system(size: 10, weight: .semibold))
                                    Text(engineCaps.activeEngineLabel)
                                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                        .lineLimit(1)
                                }
                                .foregroundStyle(badgeTint)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(badgeTint.opacity(0.14), in: Capsule())
                                .overlay(
                                    Capsule()
                                        .strokeBorder(badgeTint.opacity(0.32), lineWidth: 0.75)
                                )
                                .fixedSize()
                            }

                            Picker("Engine Preference", selection: $store.terminalEnginePreference) {
                                ForEach(TerminalEnginePreference.allCases) { pref in
                                    Text(pref.displayName).tag(pref)
                                }
                            }
                            .pickerStyle(.segmented)
                            .labelsHidden()

                            if !engineCaps.isGhosttyKitLinked {
                                Text("Optional Metal GPU engine: run ./scripts/build-ghosttykit.sh to link GhosttyKit.xcframework.")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(10)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))

                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text(store.daemonConfig?.initLuaPath ?? "~/.vibemux/init.lua")
                                    .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                Spacer()
                                if initLuaRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                    Button("Insert Template") {
                                        initLuaRaw = Self.starterInitLua
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.mini)
                                }
                            }

                            TextEditor(text: $initLuaRaw)
                                .font(.system(size: 11.5, design: .monospaced))
                                .frame(minHeight: 96, maxHeight: 132)
                                .padding(6)
                                .background(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .fill(VibemuxTheme.terminalSurface(for: colorScheme))
                                )
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                )
                        }

                        HStack {
                            Spacer()
                            Button(store.isSavingDaemonConfig ? "Saving…" : "Save Config & init.lua") {
                                saveWebhookAndInitLua()
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                            .disabled(store.isSavingDaemonConfig)
                        }
                    }
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 560, height: 740)
        #else
        .navigationTitle("Connection & Config")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task {
            if store.daemonConfig == nil {
                await store.refreshDaemonConfig()
            }
            hydrateFromDaemonConfig()
        }
    }

    private func hydrateFromDaemonConfig() {
        guard !didHydrateConfig, let resp = store.daemonConfig else { return }
        didHydrateConfig = true
        webhookUrl = resp.config.notifications.webhookUrl ?? ""
        webhookBearer = resp.config.notifications.webhookBearer ?? ""
        notifyOnBlocked = resp.config.notifications.onBlocked
        notifyOnApproval = resp.config.notifications.onApproval
        notifyOnDone = resp.config.notifications.onDone
        switch resp.config.terminal.defaultMode.lowercased() {
        case "raw": defaultTerminalMode = .raw
        case "terminal": defaultTerminalMode = .terminal
        default: defaultTerminalMode = .clean
        }
        initLuaRaw = resp.initLuaRaw ?? ""
    }

    private func saveWebhookAndInitLua() {
        var nextConfig = store.daemonConfig?.config ?? DaemonUserConfig()
        let cleanedUrl = webhookUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanedBearer = webhookBearer.trimmingCharacters(in: .whitespacesAndNewlines)
        nextConfig.notifications = DaemonNotificationsConfig(
            webhookUrl: cleanedUrl,
            webhookBearer: cleanedBearer,
            onBlocked: notifyOnBlocked,
            onApproval: notifyOnApproval,
            onDone: notifyOnDone
        )
        nextConfig.terminal.defaultMode = defaultTerminalMode.wireValue
        let luaPayload: String? = initLuaRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? nil
            : initLuaRaw
        Task {
            _ = await store.saveDaemonConfig(config: nextConfig, initLuaRaw: luaPayload)
        }
    }
}

// MARK: - New Project Sheet

public struct NewProjectSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var name = ""
    @State private var rootPath = ""
    @State private var harness: HarnessId = .claude
    @State private var defaultBranch = "develop"
    @State private var autoMerge = false
    @State private var isSubmitting = false

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("New Project")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Register a repository and launch its canonical root session")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Repository Path").font(.system(size: 12, weight: .medium))
                        HStack(spacing: 8) {
                            TextField("/Users/you/code/my-project", text: $rootPath)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12.5, design: .monospaced))
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                            #if os(macOS)
                            Button("Browse…") {
                                chooseFolder()
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.regular)
                            #endif
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Project Name").font(.system(size: 12, weight: .medium))
                        TextField("e.g. vibemux", text: $name)
                            .textFieldStyle(.roundedBorder)
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                    }

                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Root Harness").font(.system(size: 12, weight: .medium))
                            Picker("Harness", selection: $harness) {
                                ForEach(HarnessId.allCases) { h in
                                    Text(h.displayName).tag(h)
                                }
                            }
                            .labelsHidden()
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Default Branch").font(.system(size: 12, weight: .medium))
                            TextField("develop", text: $defaultBranch)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12.5, design: .monospaced))
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }
                    }

                    Toggle("Auto-merge verified worktrees into default branch", isOn: $autoMerge)
                        .font(.system(size: 12))

                    HStack {
                        Spacer()
                        Button("Cancel") { dismiss() }
                            .buttonStyle(.bordered)
                            .lineLimit(1)
                        Button(isSubmitting ? "Creating…" : "Create Project") {
                            Task {
                                isSubmitting = true
                                let ok = await store.registerProject(
                                    name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                                    rootPath: rootPath.trimmingCharacters(in: .whitespacesAndNewlines),
                                    harness: harness,
                                    defaultBranch: defaultBranch,
                                    autoMerge: autoMerge
                                )
                                isSubmitting = false
                                if ok { dismiss() }
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .lineLimit(1)
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || rootPath.trimmingCharacters(in: .whitespaces).isEmpty || isSubmitting)
                    }
                    .padding(.top, 8)
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 348)
        #else
        .navigationTitle("New Project")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
    }

    #if os(macOS)
    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url {
            rootPath = url.path
            if name.trimmingCharacters(in: .whitespaces).isEmpty {
                name = url.lastPathComponent
            }
        }
    }
    #endif
}

// MARK: - Spawn Sub-Agent Sheet

public struct SpawnSubAgentSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedProjectId: String
    @State private var harness: HarnessId = .codex
    @State private var permissionMode: PermissionMode = .autoEdits
    @State private var branch = ""
    @State private var selectedAccountId = ""
    @State private var isSubmitting = false

    public init(store: VibemuxStore, initialProjectId: String?) {
        self.store = store
        let fallback = initialProjectId
            ?? store.selectedProject?.id
            ?? store.projects.first?.id
            ?? ""
        _selectedProjectId = State(initialValue: fallback)
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Spawn Sub-Agent")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Launch a persistent child agent under a project root")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Project").font(.system(size: 12, weight: .medium))
                        Picker("Project", selection: $selectedProjectId) {
                            ForEach(store.projects) { project in
                                Text(project.name).tag(project.id)
                            }
                        }
                        .labelsHidden()
                    }

                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Harness").font(.system(size: 12, weight: .medium))
                            Picker("Harness", selection: $harness) {
                                ForEach(HarnessId.allCases) { h in
                                    Text(h.displayName).tag(h)
                                }
                            }
                            .labelsHidden()
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Permissions").font(.system(size: 12, weight: .medium))
                            Picker("Permissions", selection: $permissionMode) {
                                ForEach(PermissionMode.allCases) { m in
                                    Text(m.displayName).tag(m)
                                }
                            }
                            .labelsHidden()
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Feature Branch (optional)").font(.system(size: 12, weight: .medium))
                        TextField("e.g. feat/quota-failover", text: $branch)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                    }

                    if !store.accounts.isEmpty {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Account Profile").font(.system(size: 12, weight: .medium))
                            Picker("Account", selection: $selectedAccountId) {
                                Text("Auto (Active Policy)").tag("")
                                ForEach(store.accounts) { acc in
                                    Text("\(acc.label.isEmpty ? acc.id : acc.label) (\(acc.provider.cliLabel))").tag(acc.id)
                                }
                            }
                            .labelsHidden()
                        }
                    }

                    HStack {
                        Spacer()
                        Button("Cancel") { dismiss() }
                            .buttonStyle(.bordered)
                            .lineLimit(1)
                        Button(isSubmitting ? "Spawning…" : "Spawn Sub-Agent") {
                            Task {
                                isSubmitting = true
                                let ok = await store.spawnSubAgent(
                                    projectId: selectedProjectId,
                                    harness: harness,
                                    permissionMode: permissionMode,
                                    branch: branch,
                                    accountId: selectedAccountId.isEmpty ? nil : selectedAccountId
                                )
                                isSubmitting = false
                                if ok { dismiss() }
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .lineLimit(1)
                        .disabled(selectedProjectId.isEmpty || isSubmitting)
                    }
                    .padding(.top, 8)
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 440, height: 348)
        #else
        .navigationTitle("Spawn Sub-Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
    }
}
