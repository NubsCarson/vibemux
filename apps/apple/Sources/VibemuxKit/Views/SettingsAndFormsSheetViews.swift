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
            _defaultTerminalMode = State(initialValue: Self.terminalRenderMode(from: resp.config.terminal.defaultMode))
            _initLuaRaw = State(initialValue: resp.initLuaRaw ?? "")
            _didHydrateConfig = State(initialValue: true)
        }
    }

    private static func terminalRenderMode(from raw: String) -> TerminalRenderMode {
        switch raw.lowercased() {
        case "raw": .raw
        case "terminal": .terminal
        default: .clean
        }
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Connection & Settings",
                subtitle: "Local loopback, paired Tailscale daemon, appearance & config"
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    daemonConnectionSection

                    cloudBootstrapAndGrantsSection

                    ModelConnectionsSection(client: store.client, host: store.config.baseURL)
                        .id(store.config.baseURL)

                    appearanceAndTerminalSection

                    localEcosystemStatusRow

                    if let daemon = store.snapshot?.daemon {
                        liveDaemonSection(daemon)
                    }

                    notificationsAndInitLuaSection
                }
                .padding(16)
            }
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 580, height: 740)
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

    // MARK: - Daemon Connection Section

    private var daemonConnectionSection: some View {
        let normalizedPin = HostTLSCertificatePinner.normalizeFingerprint(tlsFingerprintSha256)
        let isPinnedTLS = baseURL.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().hasPrefix("https://")
            && HostTLSCertificatePinner.isValidSHA256Fingerprint(normalizedPin)

        return VibemuxGlassSection("Daemon Connection", icon: "network") {
            VStack(alignment: .leading, spacing: 5) {
                Text("Daemon URL")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                VibemuxGlassTextField("http://127.0.0.1:4390", text: $baseURL, icon: "link", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    #endif
            }

            VStack(alignment: .leading, spacing: 5) {
                Text("Bearer Token (optional on loopback; vbm_* for paired devices)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)
                VibemuxGlassTextField("Optional Bearer token", text: $bearerToken, isSecure: true, icon: "key", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            if isPinnedTLS, let shortFP = HostTLSCertificatePinner.shortFingerprint(normalizedPin) {
                tlsPinnedBanner(
                    detail: "Host Leaf SHA-256: \(shortFP)…",
                    showClearButton: true,
                    accessibilityId: "settings.tlsPinnedStatus"
                )
            } else if let hostBootstrapFP = store.bootstrapStatus?.tlsFingerprintSha256,
                      let shortFP = HostTLSCertificatePinner.shortFingerprint(hostBootstrapFP)
            {
                tlsPinnedBanner(
                    detail: "Host Cert SHA-256: \(shortFP)…",
                    showClearButton: false,
                    accessibilityId: "settings.hostTlsPinnedStatus"
                )
            }

            VStack(alignment: .leading, spacing: 5) {
                Text("Pinned Host TLS SHA-256 Fingerprint (optional; set automatically via QR)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)
                VibemuxGlassTextField(
                    "Optional 64-hex SHA-256 leaf cert fingerprint",
                    text: $tlsFingerprintSha256,
                    icon: "lock.shield",
                    monospaced: true,
                    compact: true
                )
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                #endif
            }

            HStack(spacing: 8) {
                Button("Reset Localhost") {
                    baseURL = DaemonConnectionConfig.defaultLoopbackURL
                    bearerToken = ""
                    tlsFingerprintSha256 = ""
                }
                .vibemuxPillButton(compact: true)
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
                .vibemuxPillButton(prominent: true, compact: true)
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
    }

    // MARK: - Appearance & Terminal Section

    private var appearanceAndTerminalSection: some View {
        let engineCaps = store.terminalEngineCapabilities
        let isMetal = engineCaps.usesGhosttyMetal
        let badgeTint = isMetal ? VibemuxTheme.emerald : VibemuxTheme.slate

        return VibemuxGlassSection("Appearance & Terminal", icon: "paintbrush") {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Appearance")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text("Obsidian dark Liquid Glass is the default")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                Spacer(minLength: 8)
                VibemuxGlassSegmentedControl(
                    options: AppAppearance.allCases,
                    selection: $store.appAppearance,
                    size: .compact
                ) { $0.displayName }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 10) {
                Text("Default Terminal Mode")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
                Spacer(minLength: 6)
                VibemuxGlassSegmentedControl(
                    options: TerminalRenderMode.allCases,
                    selection: $defaultTerminalMode,
                    size: .compact
                ) { $0.rawValue }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Text("Terminal Engine")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer()
                    VibemuxGlassBadge(
                        engineCaps.activeEngineLabel,
                        icon: isMetal ? "sparkles" : "apple.terminal",
                        tint: badgeTint
                    )
                }

                VibemuxGlassSegmentedControl(
                    options: TerminalEnginePreference.allCases,
                    selection: $store.terminalEnginePreference,
                    size: .compact,
                    fullWidth: true
                ) { $0.displayName }

                if !engineCaps.isGhosttyKitLinked {
                    Text("GhosttyKit Metal engine is not linked in this build; using SwiftTerm VT100.")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    // MARK: - Live Daemon Section

    private func liveDaemonSection(_ daemon: DaemonRuntimeInfo) -> some View {
        VibemuxGlassSection("Live Daemon", icon: "cpu") {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 14) {
                    Label("PID \(daemon.pid)", systemImage: "cpu").fixedSize()
                    Label("Port \(daemon.port)", systemImage: "network").fixedSize()
                    Label(VibemuxFormat.uptime(daemon.uptimeMs), systemImage: "clock").fixedSize()
                }
                .font(.system(size: 11.5, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }

            if !daemon.harnesses.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(daemon.harnesses) { h in
                            VibemuxGlassBadge(
                                h.id.launchLabel,
                                dotColor: h.available ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.5)
                            )
                        }
                    }
                }
            }
        }
    }

    // MARK: - Notifications & init.lua Section

    private var notificationsAndInitLuaSection: some View {
        VibemuxGlassSection("Push Webhooks (ntfy) & init.lua", icon: "bell.badge") {
            VStack(alignment: .leading, spacing: 5) {
                Text("ntfy / Push Webhook URL")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                VibemuxGlassTextField("https://ntfy.sh/vibemux-alerts", text: $webhookUrl, icon: "bell", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    #endif
            }

            VStack(alignment: .leading, spacing: 5) {
                Text("Webhook Bearer Token (optional; leave \"***\" to preserve existing)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .fixedSize(horizontal: false, vertical: true)
                VibemuxGlassTextField("Optional Bearer token", text: $webhookBearer, icon: "key", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            VStack(alignment: .leading, spacing: 7) {
                Toggle("Notify on OSC 7501 Blocked (agent needs input)", isOn: $notifyOnBlocked)
                    .font(.system(size: 12))
                Toggle("Notify on Pending Bridge Approval", isOn: $notifyOnApproval)
                    .font(.system(size: 12))
                Toggle("Notify on Session Done", isOn: $notifyOnDone)
                    .font(.system(size: 12))
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(store.daemonConfig?.initLuaPath ?? "~/.vibemux/init.lua")
                        .font(.system(size: 11.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                    if initLuaRaw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button("Insert Template") {
                            initLuaRaw = Self.starterInitLua
                        }
                        .vibemuxPillButton(compact: true)
                    }
                }

                VibemuxGlassTextEditor(
                    "-- Optional ~/.vibemux/init.lua",
                    text: $initLuaRaw,
                    monospaced: true,
                    minHeight: 108
                )
                .frame(maxHeight: 148)
            }

            HStack {
                Spacer()
                Button(store.isSavingDaemonConfig ? "Saving…" : "Save Config & init.lua") {
                    saveWebhookAndInitLua()
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(store.isSavingDaemonConfig)
            }
            .padding(.top, 2)
        } trailing: {
            if store.isLoadingDaemonConfig {
                ProgressView().controlSize(.mini)
            }
        }
    }

    // MARK: - Same-Owner Auto-Pairing & Device Grants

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

        return VibemuxGlassSection("Same-Owner Auto-Pairing & Device Grants", icon: "key.icloud", card: false) {
            VStack(alignment: .leading, spacing: 10) {
                // Explicit Opt-In Toggle + Honest Signing Gate
                VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Same-Owner Auto-Pairing (iCloud Keychain)")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                Text("Opt-in (OFF by default). Syncs ONLY a revocable vbm_boot_* secret — never AI provider credentials or your host admin token.")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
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
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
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
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        case .unavailable(let reason):
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(alignment: .top, spacing: 6) {
                                    Image(systemName: "key.slash")
                                        .font(.system(size: 11.5))
                                        .foregroundStyle(VibemuxTheme.amber)
                                        .padding(.top, 1)
                                    Text(reason)
                                        .font(.system(size: 11))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                VibemuxGlassButton("Open QR Pairing", systemImage: "qrcode", compact: true) {
                                    store.activeSheet = .pair
                                }
                            }
                        }

                        if let err = store.cloudBootstrapError, !err.isEmpty {
                            Text(err)
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.rose)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }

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
                            VibemuxGlassCard(cornerRadius: 12, padding: 11, tint: VibemuxTheme.amber) {
                                VStack(alignment: .leading, spacing: 8) {
                                    HStack(spacing: 8) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(pending.deviceLabel)
                                                .font(.system(size: 12.5, weight: .semibold))
                                            Text("Key: \(pending.deviceKeyFingerprint)")
                                                .font(.system(size: 10.5, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        }
                                        Spacer()
                                        VStack(alignment: .trailing, spacing: 2) {
                                            Text("VERIFY CODE")
                                                .font(.system(size: 9, weight: .semibold))
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            Text(pending.approvalCode)
                                                .font(.system(size: 15, weight: .bold, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.emerald)
                                        }
                                    }

                                    Toggle("Allow Window Glass Remote Control (glass:control)", isOn: allowControlBinding)
                                        .font(.system(size: 11.5))

                                    LiquidGlassGroup(spacing: 8) {
                                        HStack(spacing: 8) {
                                            Spacer()
                                            Button("Deny", role: .destructive) {
                                                let enrollmentId = pending.enrollmentId
                                                Task {
                                                    if await store.denyPendingEnrollment(enrollmentId: enrollmentId) {
                                                        allowControlByEnrollmentId.removeValue(forKey: enrollmentId)
                                                    }
                                                }
                                            }
                                            .vibemuxPillButton(destructive: true, compact: true)
                                            .disabled(store.decidingEnrollmentId == pending.enrollmentId)

                                            Button(allowControlBinding.wrappedValue ? "Approve (Watch + Control)" : "Approve (Watch-Only)") {
                                                let enrollmentId = pending.enrollmentId
                                                let allow = allowControlBinding.wrappedValue
                                                Task {
                                                    if await store.approvePendingEnrollment(
                                                        enrollmentId: enrollmentId,
                                                        allowGlassControl: allow
                                                    ) {
                                                        allowControlByEnrollmentId.removeValue(forKey: enrollmentId)
                                                    }
                                                }
                                            }
                                            .vibemuxPillButton(prominent: true, compact: true, tint: VibemuxTheme.emerald)
                                            .disabled(store.decidingEnrollmentId == pending.enrollmentId)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Paired Device Grants List (One-Tap Revoke Per Device)
                VStack(alignment: .leading, spacing: 6) {
                    let activeGrants = store.deviceGrants.filter { $0.isActive() }
                    Text("PAIRED DEVICE GRANTS (\(activeGrants.count) active)")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    if store.deviceGrants.isEmpty {
                        VibemuxGlassCard(cornerRadius: 11, padding: 10) {
                            Text("No paired mobile device grants yet. Pair via QR or opt-in iCloud Keychain bootstrap.")
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    } else {
                        ForEach(store.deviceGrants) { grant in
                            let active = grant.isActive()
                            VibemuxGlassCard(cornerRadius: 11, padding: 10) {
                                HStack(spacing: 10) {
                                    Circle()
                                        .fill(active ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                                        .frame(width: 7, height: 7)

                                    VStack(alignment: .leading, spacing: 2) {
                                        HStack(spacing: 6) {
                                            Text(grant.deviceLabel)
                                                .font(.system(size: 12, weight: .semibold))
                                                .foregroundStyle(active ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                                            VibemuxGlassBadge(grant.source)
                                        }
                                        Text("Scopes: \(grant.scopes.joined(separator: ", "))")
                                            .font(.system(size: 10.5, design: .monospaced))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .lineLimit(1)
                                    }

                                    Spacer(minLength: 6)

                                    if active {
                                        Button(store.revokingGrantId == grant.grantId ? "Revoking…" : "Revoke", role: .destructive) {
                                            Task { _ = await store.revokeDeviceGrant(grantId: grant.grantId) }
                                        }
                                        .vibemuxPillButton(destructive: true, compact: true)
                                        .disabled(store.revokingGrantId == grant.grantId)
                                    } else {
                                        VibemuxGlassBadge("Revoked")
                                    }
                                }
                            }
                        }
                    }
                }
                #endif
            }
        } trailing: {
            if store.isLoadingBootstrap || store.isMutatingBootstrap || store.isLoadingDeviceGrants {
                ProgressView().controlSize(.mini)
            } else if store.connectionState.isOnline {
                VibemuxGlassIconButton(
                    systemImage: "arrow.clockwise",
                    size: 22,
                    accessibilityLabel: "Refresh Auto-Pairing & Device Grants"
                ) {
                    Task {
                        _ = await store.fetchBootstrapStatus(silent: false)
                        #if os(macOS)
                        _ = await store.fetchDeviceGrants(silent: false)
                        _ = await store.fetchPendingEnrollments(silent: false)
                        #endif
                    }
                }
                .help("Refresh iCloud Bootstrap Status, Pending Approvals & Device Grants")
            }
        }
    }

    // MARK: - Local Ecosystem Section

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

        return VibemuxGlassSection("Local Ecosystem", icon: "square.stack.3d.up", card: false) {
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
        } trailing: {
            if store.isLoadingVaultStatus {
                ProgressView().controlSize(.mini)
            } else {
                VibemuxGlassIconButton(
                    systemImage: "arrow.clockwise",
                    size: 22,
                    accessibilityLabel: "Refresh Local Ecosystem Status"
                ) {
                    Task { await store.refreshVaultStatus(silent: false) }
                }
                .help("Refresh Local Ecosystem Status")
            }
        }
    }

    private func ecosystemStatusPill(
        name: String,
        detail: String,
        symbol: String,
        online: Bool
    ) -> some View {
        VibemuxGlassCard(cornerRadius: 11, padding: 9) {
            HStack(spacing: 7) {
                Image(systemName: symbol)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 4) {
                        Circle()
                            .fill(online ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                            .frame(width: 5.5, height: 5.5)
                        Text(name)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                    }
                    Text(detail)
                        .font(.system(size: 9.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
        }
    }

    private func tlsPinnedBanner(
        detail: String,
        showClearButton: Bool,
        accessibilityId: String
    ) -> some View {
        VibemuxGlassCard(cornerRadius: 10, padding: 10, tint: VibemuxTheme.emerald) {
            HStack(spacing: 8) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.emerald)
                VStack(alignment: .leading, spacing: 1) {
                    Text("TLS Cert-Pinned (Mullvad-Friendly LAN)")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                    Text(detail)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                Spacer(minLength: showClearButton ? 6 : 0)
                if showClearButton {
                    Button("Clear Pin") {
                        tlsFingerprintSha256 = ""
                    }
                    .vibemuxPillButton(compact: true)
                }
            }
        }
        .accessibilityIdentifier(accessibilityId)
    }

    private func hydrateFromDaemonConfig() {
        guard !didHydrateConfig, let resp = store.daemonConfig else { return }
        didHydrateConfig = true
        webhookUrl = resp.config.notifications.webhookUrl ?? ""
        webhookBearer = resp.config.notifications.webhookBearer ?? ""
        notifyOnBlocked = resp.config.notifications.onBlocked
        notifyOnApproval = resp.config.notifications.onApproval
        notifyOnDone = resp.config.notifications.onDone
        defaultTerminalMode = Self.terminalRenderMode(from: resp.config.terminal.defaultMode)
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

    private var canSubmit: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty
            && !rootPath.trimmingCharacters(in: .whitespaces).isEmpty
            && !isSubmitting
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "New Project",
                subtitle: "Register a repository and launch its canonical root session"
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSection("Repository", icon: "folder") {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Repository Path")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            HStack(spacing: 8) {
                                VibemuxGlassTextField("/path/to/my-project", text: $rootPath, icon: "folder", monospaced: true)
                                    #if os(iOS)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    #endif
                                #if os(macOS)
                                VibemuxGlassButton("Browse…", systemImage: "folder.badge.plus", compact: true) {
                                    chooseFolder()
                                }
                                #endif
                            }
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Project Name")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField("e.g. vibemux", text: $name)
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }
                    }

                    VibemuxGlassSection("Session Defaults", icon: "terminal") {
                        HStack(alignment: .top, spacing: 12) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Root Harness")
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Picker("Harness", selection: $harness) {
                                    ForEach(HarnessId.allCases) { h in
                                        Text(h.launchLabel).tag(h)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                                .accessibilityIdentifier("session.harness")
                            }

                            VStack(alignment: .leading, spacing: 5) {
                                Text("Default Branch")
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                VibemuxGlassTextField("develop", text: $defaultBranch, icon: "arrow.triangle.branch", monospaced: true, compact: true)
                                    #if os(iOS)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    #endif
                            }
                        }

                        if harness == .opencode {
                            OpenCodeConnectionPicker(store: store, inherit: false, selected: $selectedModelConnection)
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        Toggle("Auto-merge verified worktrees into default branch", isOn: $autoMerge)
                            .font(.system(size: 12))
                    }
                }
                .padding(16)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .vibemuxPillButton()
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
                .vibemuxPillButton(prominent: true)
                .lineLimit(1)
                .accessibilityIdentifier("project.create")
                .disabled(!canSubmit)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 480, height: 430)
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
            VibemuxSheetHeader(
                "Spawn Sub-Agent",
                subtitle: "Launch a persistent child agent under a project root"
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSection("Target & Harness", icon: "plus.rectangle.on.rectangle") {
                        HStack(spacing: 10) {
                            Text("Project")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Spacer(minLength: 8)
                            Picker("Project", selection: $selectedProjectId) {
                                ForEach(store.projects) { project in
                                    Text(project.name).tag(project.id)
                                }
                            }
                            .labelsHidden()
                            .pickerStyle(.menu)
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        HStack(alignment: .center, spacing: 12) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Harness")
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Picker("Harness", selection: $harness) {
                                    ForEach(HarnessId.allCases) { h in
                                        Text(h.launchLabel).tag(h)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                                .accessibilityIdentifier("session.harness")
                            }

                            Spacer(minLength: 8)

                            VStack(alignment: .leading, spacing: 4) {
                                Text("Permissions")
                                    .font(.system(size: 11.5, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Picker("Permissions", selection: $permissionMode) {
                                    ForEach(PermissionMode.allCases) { m in
                                        Text(m.displayName).tag(m)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                            }
                        }
                    }

                    VibemuxGlassSection("Branch & Profile", icon: "arrow.triangle.branch") {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Feature Branch (optional)")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField("e.g. feat/quota-failover", text: $branch, icon: "arrow.triangle.branch", monospaced: true)
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }

                        if harness == .opencode {
                            OpenCodeConnectionPicker(store: store, inherit: true, selected: $selectedModelConnection)
                        } else if !store.accounts.isEmpty {
                            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                            HStack(spacing: 10) {
                                Text("Account Profile")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Spacer(minLength: 8)
                                Picker("Account", selection: $selectedAccountId) {
                                    Text("Auto (Active Policy)").tag("")
                                    ForEach(store.accounts) { acc in
                                        Text("\(acc.label.isEmpty ? acc.id : acc.label) (\(acc.provider.cliLabel))").tag(acc.id)
                                    }
                                }
                                .labelsHidden()
                                .pickerStyle(.menu)
                            }
                        }
                    }
                }
                .padding(16)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .vibemuxPillButton()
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
                .vibemuxPillButton(prominent: true)
                .lineLimit(1)
                .accessibilityIdentifier("session.spawn")
                .disabled(selectedProjectId.isEmpty || isSubmitting)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 460, height: 420)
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

// MARK: - New Antigravity Chat Sheet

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
            VibemuxSheetHeader(
                "New Antigravity Chat",
                subtitle: "Start a local Antigravity conversation"
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let errorText = store.antigravityCreateError, !errorText.isEmpty {
                        VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.amber) {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.amber)
                                    .padding(.top, 1)
                                Text(errorText)
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }

                    VibemuxGlassSection("Model Tier", icon: "sparkles") {
                        VibemuxGlassSegmentedControl(
                            options: AntigravityModelTier.allCases,
                            selection: $modelTier,
                            fullWidth: true
                        ) { $0.displayName }
                    }

                    VibemuxGlassSection("Prompt", icon: "text.alignleft") {
                        ZStack(alignment: .topLeading) {
                            if prompt.isEmpty {
                                Text("Describe what you want Antigravity to work on…")
                                    .font(.system(size: 12.5))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .padding(.horizontal, 13)
                                    .padding(.vertical, 10)
                                    .allowsHitTesting(false)
                            }
                            TextEditor(text: $prompt)
                                .font(.system(size: 12.5))
                                .focused($promptFocused)
                                .vibemuxGlassTextEditor(
                                    colorScheme: colorScheme,
                                    isFocused: promptFocused,
                                    minHeight: 112
                                )
                                .frame(maxHeight: 168)
                        }
                    }

                    VibemuxGlassSection("Metadata", icon: "tag") {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Title (optional)")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField("Auto-titled from prompt if blank", text: $title)
                        }

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Tags (optional, comma-separated)")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField("e.g. swift, preview, refactor", text: $tagsText, icon: "number", monospaced: true)
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }
                    }
                }
                .padding(16)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .vibemuxPillButton()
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
                .vibemuxPillButton(prominent: true)
                .disabled(prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isCreatingAntigravityChat)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 500, height: 500)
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
