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

    public init(store: VibemuxStore) {
        self.store = store
        _baseURL = State(initialValue: store.config.baseURL)
        _bearerToken = State(initialValue: store.config.bearerToken)
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Connection & Daemon")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Configure local loopback or paired Tailscale daemon endpoint")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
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

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Daemon URL")
                            .font(.system(size: 12, weight: .medium))
                        TextField("http://127.0.0.1:4390", text: $baseURL)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))

                        Text("Bearer Token (optional on loopback; vbm_* for paired devices)")
                            .font(.system(size: 12, weight: .medium))
                            .padding(.top, 4)
                        SecureField("Optional Bearer token", text: $bearerToken)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))

                        HStack(spacing: 8) {
                            Button("Reset Localhost") {
                                baseURL = DaemonConnectionConfig.defaultLoopbackURL
                                bearerToken = ""
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)

                            Spacer()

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
                            .disabled(isTesting)
                        }
                        .padding(.top, 4)

                        if let testStatus {
                            Text(testStatus)
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.amber)
                        }
                    }

                    if let daemon = store.snapshot?.daemon {
                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        VStack(alignment: .leading, spacing: 8) {
                            Text("LIVE DAEMON")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)

                            HStack(spacing: 14) {
                                Label("PID \(daemon.pid)", systemImage: "cpu")
                                Label("Port \(daemon.port)", systemImage: "network")
                                Label(VibemuxFormat.uptime(daemon.uptimeMs), systemImage: "clock")
                            }
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(.secondary)

                            if !daemon.harnesses.isEmpty {
                                HStack(spacing: 6) {
                                    ForEach(daemon.harnesses) { h in
                                        HStack(spacing: 4) {
                                            Circle()
                                                .fill(h.available ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.5))
                                                .frame(width: 6, height: 6)
                                            Text(h.id.rawValue)
                                                .font(.system(size: 11, design: .monospaced))
                                        }
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 3)
                                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 390)
        #endif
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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("New Project")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Register a repository and launch its canonical root session")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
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

            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Repository Path").font(.system(size: 12, weight: .medium))
                    HStack(spacing: 8) {
                        TextField("/Users/you/code/my-project", text: $rootPath)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12.5, design: .monospaced))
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
                }

                HStack(spacing: 12) {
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
                    }
                }

                Toggle("Auto-merge verified worktrees into default branch", isOn: $autoMerge)
                    .font(.system(size: 12))

                Spacer(minLength: 4)

                HStack {
                    Spacer()
                    Button("Cancel") { dismiss() }
                        .buttonStyle(.bordered)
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
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || rootPath.trimmingCharacters(in: .whitespaces).isEmpty || isSubmitting)
                }
            }
            .padding(16)
        }
        #if os(macOS)
        .frame(width: 460, height: 340)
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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Spawn Sub-Agent")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Launch a persistent child agent under a project root")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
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

                HStack(spacing: 12) {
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

                Spacer(minLength: 4)

                HStack {
                    Spacer()
                    Button("Cancel") { dismiss() }
                        .buttonStyle(.bordered)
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
                    .disabled(selectedProjectId.isEmpty || isSubmitting)
                }
            }
            .padding(16)
        }
        #if os(macOS)
        .frame(width: 440, height: 340)
        #endif
    }
}
