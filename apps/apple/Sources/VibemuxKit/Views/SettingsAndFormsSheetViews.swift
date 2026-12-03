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
    @State private var tlsFingerprintSha256: String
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
    @State private var allowControlByEnrollmentId: [String: Bool] = [:]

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
        _tlsFingerprintSha256 = State(initialValue: store.config.tlsFingerprintSha256 ?? "")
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

                        let normalizedPin = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
                        let isPinnedTLS = baseURL.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("https://")
                            && HostTLSCertificatePinner.isValidSHA256Fingerprint(normalizedPin)

                        if isPinnedTLS, let shortFP = HostTLSCertificatePinner.shortFingerprint(normalizedPin) {
                            HStack(spacing: 8) {
                                Image(systemName: "lock.shield.fill")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("TLS Cert-Pinned (Mullvad-Friendly LAN)")
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.emerald)
                                    Text("Host Leaf SHA-256: \(shortFP)…")
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 6)
                                Button("Clear Pin") {
                                    tlsFingerprintSha256 = ""
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(VibemuxTheme.emerald.opacity(0.11), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .accessibilityIdentifier("settings.tlsPinnedStatus")
                        } else if let hostBootstrapFP = store.bootstrapStatus?.tlsFingerprintSha256,
                                  let shortFP = HostTLSCertificatePinner.shortFingerprint(hostBootstrapFP)
                        {
                            HStack(spacing: 8) {
                                Image(systemName: "lock.shield.fill")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("TLS Cert-Pinned (Mullvad-Friendly LAN)")
                                        .font(.system(size: 11.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.emerald)
                                    Text("Host Cert SHA-256: \(shortFP)…")
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer(minLength: 0)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7)
                            .background(VibemuxTheme.emerald.opacity(0.11), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .accessibilityIdentifier("settings.hostTlsPinnedStatus")
                        }

                        Text("Pinned Host TLS SHA-256 Fingerprint (optional; set automatically via QR)")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 2)
                        TextField("Optional 64-hex SHA-256 leaf cert fingerprint", text: $tlsFingerprintSha256)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 11.5, design: .monospaced))
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif

                        HStack(spacing: 8) {
                            Button("Reset Localhost") {
                                baseURL = DaemonConnectionConfig.defaultLoopbackURL
                                bearerToken = ""
                                tlsFingerprintSha256 = ""
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .lineLimit(1)

                            Spacer(minLength: 8)

                            Button(isTesting ? "Connecting…" : "Save & Connect") {
                                Task {
                                    isTesting = true
                                    testStatus = nil
                                    let ok = await store.applyConnection(
                                        baseURL: baseURL,
                                        bearerToken: bearerToken,
                                        tlsFingerprintSha256: tlsFingerprintSha256
                                    )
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

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    // Pillar A: Opt-In Same-Owner iCloud Keychain Bootstrap, Pending Approvals & Revocable Device Grants
                    cloudBootstrapAndGrantsSection

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    ModelConnectionsSection(client: store.client, host: store.config.baseURL)
                        .id(store.config.baseURL)

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    // Appearance Preference (Obsidian Dark default + System / Light)
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Appearance")
                                .font(.system(size: 12, weight: .medium))
                            Text("Obsidian dark Liquid Glass is the default")
                                .font(.system(size: 10.5))
                                .foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 8)
                        Picker("Appearance", selection: $store.appAppearance) {
                            ForEach(AppAppearance.allCases) { appearance in
                                Text(appearance.displayName).tag(appearance)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        .frame(width: 196)
                    }

                    Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                    // Wave E: Compact Local Ecosystem Status Row (Vibemux · Bluebox · Nubstack)
                    localEcosystemStatusRow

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
                                                Text(h.id.launchLabel)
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
            await store.refreshVaultStatus(silent: true)
            store.refreshCloudPairingCapability()
            if store.connectionState.isOnline {
                _ = await store.fetchBootstrapStatus(silent: true)
                #if os(macOS)
                _ = await store.fetchDeviceGrants(silent: true)
                _ = await store.fetchPendingEnrollments(silent: true)
                #endif
            }
        }
    }

    private var cloudBootstrapAndGrantsSection: some View {
        let capability = store.cloudPairingCapability
        let isReady = capability.isReady
        let isBootstrapEnabled = store.bootstrapStatus?.enabled == true
        let transportClass = BootstrapTransportSecurity.classify(baseURL: store.config.baseURL)

        let optInBinding = Binding<Bool>(
            get: { isReady && (store.cloudBootstrapOptIn || isBootstrapEnabled) },
            set: { next in
                Task {
                    if next {
                        _ = await store.enableBootstrap(ttlHours: 24, rotate: true)
                    } else {
                        _ = await store.disableBootstrap()
                    }
                }
            }
        )

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Text("SAME-OWNER AUTO-PAIRING & DEVICE GRANTS")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.secondary)
                Spacer()
                if store.isLoadingBootstrap || store.isMutatingBootstrap || store.isLoadingDeviceGrants {
                    ProgressView().controlSize(.mini)
                } else if store.connectionState.isOnline {
                    Button {
                        Task {
                            _ = await store.fetchBootstrapStatus(silent: false)
                            #if os(macOS)
                            _ = await store.fetchDeviceGrants(silent: false)
                            _ = await store.fetchPendingEnrollments(silent: false)
                            #endif
                        }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Refresh iCloud Bootstrap Status, Pending Approvals & Device Grants")
                }
            }

            // Explicit Opt-In Toggle + Honest Signing Gate
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Same-Owner Auto-Pairing (iCloud Keychain)")
                            .font(.system(size: 12.5, weight: .semibold))
                        Text("Opt-in (OFF by default). Syncs ONLY a revocable vbm_boot_* secret — never AI provider credentials or your host admin token.")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 8)
                    Toggle("Enable Same-Owner Auto-Pairing", isOn: optInBinding)
                        .labelsHidden()
                        .disabled(!isReady || !store.connectionState.isOnline || store.isMutatingBootstrap)
                }

                switch capability {
                case .ready(let accessGroup):
                    HStack(spacing: 6) {
                        Circle()
                            .fill(VibemuxTheme.emerald)
                            .frame(width: 6.5, height: 6.5)
                        Text("Shared Keychain Group: \(accessGroup)")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    if !transportClass.isProtected {
                        HStack(alignment: .top, spacing: 6) {
                            Image(systemName: "lock.trianglebadge.exclamationmark")
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.amber)
                            Text("Unverified HTTP endpoint: bootstrap redeem & claim require HTTPS/TLS, loopback, or positively verified Tailscale peer (426 otherwise). QR pairing remains available.")
                                .font(.system(size: 10.5))
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                case .unavailable(let reason):
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .top, spacing: 6) {
                            Image(systemName: "key.slash")
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.amber)
                                .padding(.top, 1)
                            Text(reason)
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Button {
                            store.activeSheet = .pair
                        } label: {
                            Label("Open QR Pairing", systemImage: "qrcode")
                                .font(.system(size: 11.5, weight: .medium))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                    }
                }

                if let err = store.cloudBootstrapError, !err.isEmpty {
                    Text(err)
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.rose)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(11)
            .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
            )

            #if os(macOS)
            // Mac-Side Mandatory Local Approvals Queue (with 6-digit SAS Code + Scope Selector)
            if !store.pendingEnrollments.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("PENDING DEVICE APPROVALS (\(store.pendingEnrollments.count))")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.amber)

                    ForEach(store.pendingEnrollments) { pending in
                        let allowControlBinding = Binding<Bool>(
                            get: { allowControlByEnrollmentId[pending.enrollmentId] ?? false },
                            set: { allowControlByEnrollmentId[pending.enrollmentId] = $0 }
                        )
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(pending.deviceLabel)
                                        .font(.system(size: 12.5, weight: .semibold))
                                    Text("Key: \(pending.deviceKeyFingerprint)")
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text("VERIFY CODE")
                                        .font(.system(size: 9, weight: .semibold))
                                        .foregroundStyle(.secondary)
                                    Text(pending.approvalCode)
                                        .font(.system(size: 15, weight: .bold, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.emerald)
                                }
                            }

                            Toggle("Allow Window Glass Remote Control (glass:control)", isOn: allowControlBinding)
                                .font(.system(size: 11))

                            HStack(spacing: 8) {
                                Spacer()
                                Button("Deny", role: .destructive) {
                                    Task { _ = await store.denyPendingEnrollment(enrollmentId: pending.enrollmentId) }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .disabled(store.decidingEnrollmentId == pending.enrollmentId)

                                Button(allowControlBinding.wrappedValue ? "Approve (Watch + Control)" : "Approve (Watch-Only)") {
                                    let allow = allowControlBinding.wrappedValue
                                    Task {
                                        _ = await store.approvePendingEnrollment(
                                            enrollmentId: pending.enrollmentId,
                                            allowGlassControl: allow
                                        )
                                    }
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(VibemuxTheme.emerald)
                                .controlSize(.small)
                                .disabled(store.decidingEnrollmentId == pending.enrollmentId)
                            }
                        }
                        .padding(10)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .strokeBorder(VibemuxTheme.amber.opacity(0.35), lineWidth: 1)
                        )
                    }
                }
            }

            // Paired Device Grants List (One-Tap Revoke Per Phone!)
            VStack(alignment: .leading, spacing: 6) {
                let activeGrants = store.deviceGrants.filter { $0.isActive() }
                HStack {
                    Text("PAIRED DEVICE GRANTS (\(activeGrants.count) active)")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(.secondary)
                    Spacer()
                }

                if store.deviceGrants.isEmpty {
                    Text("No paired mobile device grants yet. Pair via QR or opt-in iCloud Keychain bootstrap.")
                        .font(.system(size: 11))
                        .foregroundStyle(.tertiary)
                        .padding(.vertical, 4)
                } else {
                    ForEach(store.deviceGrants) { grant in
                        let active = grant.isActive()
                        HStack(spacing: 10) {
                            Circle()
                                .fill(active ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                                .frame(width: 7, height: 7)

                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text(grant.deviceLabel)
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(active ? .primary : .secondary)
                                    Text(grant.source)
                                        .font(.system(size: 9.5, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 5)
                                        .padding(.vertical, 1)
                                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                                }
                                Text("Scopes: \(grant.scopes.joined(separator: ", "))")
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }

                            Spacer(minLength: 6)

                            if active {
                                Button(store.revokingGrantId == grant.grantId ? "Revoking…" : "Revoke", role: .destructive) {
                                    Task { _ = await store.revokeDeviceGrant(grantId: grant.grantId) }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                                .tint(VibemuxTheme.rose)
                                .disabled(store.revokingGrantId == grant.grantId)
                            } else {
                                Text("Revoked")
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(.tertiary)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
            }
            #endif
        }
    }

    private var localEcosystemStatusRow: some View {
        let vibemuxOnline = store.connectionState.isOnline
        let vibemuxDetail = store.snapshot.map { ":\($0.daemon.port)" } ?? (vibemuxOnline ? "Live" : "Offline")

        let blueboxAvailable = store.voice.health?.available == true
            || store.mcpAttachments.contains(where: { $0.kind == .bluebox && $0.status == .attached })
        let blueboxDetail = blueboxAvailable ? "Ready" : "Idle"

        let vault = store.vaultStatus
        let nubstackAvailable = vault?.available == true
        let nubstackDetail: String = {
            guard let vault, vault.available else { return "Not Found" }
            if vault.daemonListening {
                return "\(vault.itemCount) · Live"
            }
            return "\(vault.itemCount) items"
        }()

        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("LOCAL ECOSYSTEM")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.secondary)
                Spacer()
                if store.isLoadingVaultStatus {
                    ProgressView().controlSize(.mini)
                } else {
                    Button {
                        Task { await store.refreshVaultStatus(silent: false) }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Refresh Local Ecosystem Status")
                }
            }

            HStack(spacing: 8) {
                ecosystemStatusPill(
                    name: "Vibemux",
                    detail: vibemuxDetail,
                    symbol: "terminal",
                    online: vibemuxOnline
                )
                ecosystemStatusPill(
                    name: "Bluebox",
                    detail: blueboxDetail,
                    symbol: "waveform",
                    online: blueboxAvailable
                )
                ecosystemStatusPill(
                    name: "Nubstack",
                    detail: nubstackDetail,
                    symbol: "cube.transparent",
                    online: nubstackAvailable
                )
            }
        }
    }

    private func ecosystemStatusPill(
        name: String,
        detail: String,
        symbol: String,
        online: Bool
    ) -> some View {
        HStack(spacing: 6) {
            Image(systemName: symbol)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Circle()
                        .fill(online ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                        .frame(width: 5.5, height: 5.5)
                    Text(name)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                }
                Text(detail)
                    .font(.system(size: 9.5, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6.5)
        .frame(maxWidth: .infinity)
        .background(
            VibemuxTheme.subtleFill(for: colorScheme),
            in: RoundedRectangle(cornerRadius: 9, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
        )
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
    @State private var selectedModelConnection = ""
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
                                    Text(h.launchLabel).tag(h)
                                }
                            }
                            .labelsHidden()
                            .accessibilityIdentifier("session.harness")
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

                    if harness == .opencode {
                        OpenCodeConnectionPicker(store: store, inherit: false, selected: $selectedModelConnection)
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
                                    autoMerge: autoMerge,
                                    modelConnectionId: harness == .opencode ? selectedModelConnection : nil
                                )
                                isSubmitting = false
                                if ok { dismiss() }
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .lineLimit(1)
                        .accessibilityIdentifier("project.create")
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
    @State private var selectedModelConnection = ""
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
                                    Text(h.launchLabel).tag(h)
                                }
                            }
                            .labelsHidden()
                            .accessibilityIdentifier("session.harness")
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

                    if harness == .opencode {
                        OpenCodeConnectionPicker(store: store, inherit: true, selected: $selectedModelConnection)
                    } else if !store.accounts.isEmpty {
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
                                    accountId: harness == .opencode || selectedAccountId.isEmpty ? nil : selectedAccountId,
                                    modelConnectionId: harness == .opencode ? selectedModelConnection : nil
                                )
                                isSubmitting = false
                                if ok { dismiss() }
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .lineLimit(1)
                        .accessibilityIdentifier("session.spawn")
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

// MARK: - Wave E: New Antigravity Chat Sheet

public struct NewAntigravityChatSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var title = ""
    @State private var prompt = ""
    @State private var modelTier: AntigravityModelTier = .flash
    @State private var tagsText = ""
    @FocusState private var promptFocused: Bool

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            HStack {
                HStack(spacing: 8) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(VibemuxTheme.violet.opacity(0.18))
                            .frame(width: 28, height: 28)
                        Image(systemName: "sparkles")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.violet)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("New Antigravity Chat")
                            .font(.system(size: 15, weight: .semibold))
                        Text("Start a new local Antigravity conversation directly from Vibemux")
                            .font(.system(size: 11.5))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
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
                VStack(alignment: .leading, spacing: 13) {
                    if let errorText = store.antigravityCreateError, !errorText.isEmpty {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.amber)
                                .padding(.top, 1)
                            Text(errorText)
                                .font(.system(size: 12))
                                .foregroundStyle(.primary.opacity(0.92))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.14 : 0.12), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 9, style: .continuous)
                                .strokeBorder(VibemuxTheme.amber.opacity(0.38), lineWidth: 0.75)
                        )
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Model Tier")
                            .font(.system(size: 12, weight: .medium))
                        Picker("Model Tier", selection: $modelTier) {
                            ForEach(AntigravityModelTier.allCases) { tier in
                                Text(tier.displayName).tag(tier)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Prompt")
                            .font(.system(size: 12, weight: .medium))
                        TextEditor(text: $prompt)
                            .font(.system(size: 13))
                            .focused($promptFocused)
                            .frame(minHeight: 112, maxHeight: 170)
                            .padding(6)
                            .background(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .fill(VibemuxTheme.terminalSurface(for: colorScheme))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            )
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Title (optional)")
                            .font(.system(size: 12, weight: .medium))
                        TextField("Auto-titled from prompt if blank", text: $title)
                            .textFieldStyle(.roundedBorder)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        Text("Tags (optional, comma-separated)")
                            .font(.system(size: 12, weight: .medium))
                        TextField("e.g. swift, preview, refactor", text: $tagsText)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12, design: .monospaced))
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            #endif
                    }

                    HStack {
                        Spacer()
                        Button("Cancel") { dismiss() }
                            .buttonStyle(.bordered)
                            .lineLimit(1)

                        Button {
                            submit()
                        } label: {
                            HStack(spacing: 6) {
                                if store.isCreatingAntigravityChat {
                                    ProgressView().controlSize(.mini)
                                } else {
                                    Image(systemName: "sparkles")
                                }
                                Text(store.isCreatingAntigravityChat ? "Starting…" : "Start Antigravity Chat")
                            }
                            .lineLimit(1)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(VibemuxTheme.violet)
                        .disabled(prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isCreatingAntigravityChat)
                    }
                    .padding(.top, 6)
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 480, height: 420)
        #else
        .navigationTitle("New Antigravity Chat")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .onAppear {
            store.antigravityCreateError = nil
            promptFocused = true
        }
    }

    private func submit() {
        let trimmedPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedPrompt.isEmpty else { return }
        let parsedTags = tagsText
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        Task {
            if await store.createAntigravityChat(
                prompt: trimmedPrompt,
                title: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : title,
                model: modelTier,
                tags: parsedTags.isEmpty ? nil : parsedTags
            ) != nil {
                dismiss()
            }
        }
    }
}
