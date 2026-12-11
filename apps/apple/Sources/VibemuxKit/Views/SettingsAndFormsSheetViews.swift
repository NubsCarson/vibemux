import SwiftUI
#if os(macOS)
import AppKit
#endif

// MARK: - Settings Sheet

public struct SettingsSheetView: View {
    private enum SettingsTab: String, CaseIterable, Identifiable {
        case general = "General"
        case devices = "Devices"
        case advanced = "Advanced"

        var id: String { rawValue }
    }

    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var selectedTab: SettingsTab = .general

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
    @State private var hasUnsavedGeneralChanges = false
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
            VibemuxSheetHeader("Settings", subtitle: nil, showDivider: false)
            #endif

            VibemuxGlassSegmentedControl(
                options: SettingsTab.allCases,
                selection: $selectedTab,
                fullWidth: true
            ) { $0.rawValue }
            .padding(.horizontal, 16)
            #if os(iOS)
            .padding(.top, 10)
            #endif
            .padding(.bottom, 10)
            .background(VibemuxTheme.canvasBackground(for: colorScheme))

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch selectedTab {
                    case .general:
                        generalTabContent
                    case .devices:
                        devicesTabContent
                    case .advanced:
                        advancedTabContent
                    }
                }
                .padding(16)
            }
            .clipped()
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 540, height: 620)
        #else
        .navigationTitle("Settings")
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
            await store.refreshRexBridge(silent: true)
            _ = await store.refreshKeepAwakeStatus(silent: true)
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

    // MARK: - Tab 1: General

    @ViewBuilder
    private var generalTabContent: some View {
        appearanceAndViewSection
        notificationsSection
        localServicesSection
        ModelConnectionsSection(client: store.client, host: store.config.baseURL)
            .id(store.config.baseURL)
    }

    private var appearanceAndViewSection: some View {
        let engineCaps = store.terminalEngineCapabilities
        let defaultViewBinding = Binding<TerminalRenderMode>(
            get: { defaultTerminalMode },
            set: { next in
                guard next != defaultTerminalMode else { return }
                defaultTerminalMode = next
                persistGeneralPreferenceChange()
            }
        )

        return VibemuxGlassSection("Appearance & View", icon: "paintbrush") {
            HStack(spacing: 10) {
                Text("Appearance")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Spacer(minLength: 8)
                VibemuxGlassSegmentedControl(
                    options: AppAppearance.allCases,
                    selection: $store.appAppearance,
                    size: .compact
                ) { $0.displayName }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 10) {
                Text("Default View")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 8)
                VibemuxGlassSegmentedControl(
                    options: TerminalRenderMode.allCases,
                    selection: defaultViewBinding,
                    size: .compact
                ) { $0.rawValue }
            }

            if engineCaps.isGhosttyKitLinked {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                HStack(spacing: 10) {
                    Text("Terminal Engine")
                        .font(.system(size: 12.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Spacer(minLength: 8)
                    VibemuxGlassSegmentedControl(
                        options: TerminalEnginePreference.allCases,
                        selection: $store.terminalEnginePreference,
                        size: .compact
                    ) { $0.displayName }
                }
            }

            if let ka = store.keepAwakeStatus, ka.supported {
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                Toggle(
                    isOn: Binding(
                        get: { ka.enabled },
                        set: { next in
                            Task { _ = await store.setKeepAwakeEnabled(next) }
                        }
                    )
                ) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Keep Mac Awake While Working")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text(ka.summaryText)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(ka.active ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }
                .disabled(store.isUpdatingKeepAwake)
            }
        }
    }

    private var notificationsSection: some View {
        let blockedBinding = Binding<Bool>(
            get: { notifyOnBlocked },
            set: { next in
                notifyOnBlocked = next
                persistGeneralPreferenceChange()
            }
        )
        let approvalBinding = Binding<Bool>(
            get: { notifyOnApproval },
            set: { next in
                notifyOnApproval = next
                persistGeneralPreferenceChange()
            }
        )
        let doneBinding = Binding<Bool>(
            get: { notifyOnDone },
            set: { next in
                notifyOnDone = next
                persistGeneralPreferenceChange()
            }
        )

        return VibemuxGlassSection("Notifications", icon: "bell") {
            VStack(alignment: .leading, spacing: 9) {
                Toggle("Agent needs input", isOn: blockedBinding)
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Toggle("Approval requested", isOn: approvalBinding)
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Toggle("Task finished", isOn: doneBinding)
                    .font(.system(size: 12.5))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }
        } trailing: {
            if store.isLoadingDaemonConfig || store.isSavingDaemonConfig {
                ProgressView().controlSize(.mini)
            } else if hasUnsavedGeneralChanges {
                Button("Save") {
                    saveGeneralPreferences()
                }
                .vibemuxPillButton(prominent: true, compact: true)
            }
        }
    }

    private var localServicesSection: some View {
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

        let rexRunning = store.rexStatus?.running == true
        let rexDetail = store.rexStatus?.statusLabel ?? "Idle"

        return VibemuxGlassSection("Local Services", icon: "square.stack.3d.up", card: false) {
            VStack(spacing: 8) {
                HStack(spacing: 8) {
                    localServicePill(
                        name: "Vibemux",
                        detail: vibemuxDetail,
                        online: vibemuxOnline
                    )
                    localServicePill(
                        name: "Bluebox Voice",
                        detail: blueboxDetail,
                        online: blueboxAvailable
                    )
                }
                HStack(spacing: 8) {
                    localServicePill(
                        name: "Nubstack Vault",
                        detail: nubstackDetail,
                        online: nubstackAvailable
                    )
                    Button {
                        store.activeSheet = .rexSessions
                    } label: {
                        localServicePill(
                            name: "Rex Bridge",
                            detail: rexDetail,
                            online: rexRunning
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        } trailing: {
            if store.isLoadingVaultStatus {
                ProgressView().controlSize(.mini)
            } else {
                VibemuxGlassIconButton(
                    systemImage: "arrow.clockwise",
                    size: 22,
                    accessibilityLabel: "Refresh Local Services"
                ) {
                    Task { await store.refreshVaultStatus(silent: false) }
                }
                .help("Refresh local service status")
            }
        }
    }

    private func localServicePill(
        name: String,
        detail: String,
        online: Bool
    ) -> some View {
        VibemuxGlassCard(cornerRadius: 11, padding: 9) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Circle()
                        .fill(online ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                        .frame(width: 6, height: 6)
                    Text(name)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
                Text(detail)
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: - Tab 2: Devices

    @ViewBuilder
    private var devicesTabContent: some View {
        pairingAndBootstrapSection

        #if os(macOS)
        if !store.pendingEnrollments.isEmpty {
            pendingApprovalsSection
        }

        pairedDevicesSection
        #endif
    }

    private var pairingAndBootstrapSection: some View {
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

        return VibemuxGlassSection("Pairing", icon: "iphone.and.arrow.forward", card: false) {
            VStack(alignment: .leading, spacing: 10) {
                // Quick Pair CTA
                VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                    HStack(spacing: 12) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Pair a Device")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text("Scan a one-time QR code to connect your phone, tablet, or another Mac.")
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 8)
                        VibemuxGlassButton("Pair iPhone or iPad…", systemImage: "qrcode", prominent: true, compact: true) {
                            store.activeSheet = .pair
                        }
                        .fixedSize()
                    }
                }

                // iCloud Auto-Pairing
                VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 10) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("iCloud Auto-Pairing")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                Text("Automatically recognize this Mac from your iPhone or iPad signed into the same Apple Account.")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer(minLength: 8)
                            Toggle("Enable iCloud Auto-Pairing", isOn: optInBinding)
                                .labelsHidden()
                                .disabled(!isReady || !store.connectionState.isOnline || store.isMutatingBootstrap)
                        }

                        if !isReady {
                            HStack(spacing: 6) {
                                Image(systemName: "info.circle")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.amber)
                                Text("Not available in this build — use QR pairing above.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            }
                        } else if !transportClass.isProtected {
                            HStack(alignment: .top, spacing: 6) {
                                Image(systemName: "lock.trianglebadge.exclamationmark")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.amber)
                                    .padding(.top, 1)
                                Text("Auto-pairing requires HTTPS or verified Tailscale. QR pairing works anytime.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }

                        if let err = store.cloudBootstrapError, !err.isEmpty {
                            Text(err)
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.rose)
                                .fixedSize(horizontal: false, vertical: true)
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        DisclosureGroup("Technical Details") {
                            VStack(alignment: .leading, spacing: 7) {
                                Text("Syncs only a revocable vbm_boot_* pairing secret in iCloud Keychain — never AI provider credentials or your host admin token.")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)

                                switch capability {
                                case .ready(let accessGroup):
                                    HStack(spacing: 6) {
                                        Circle()
                                            .fill(VibemuxTheme.emerald)
                                            .frame(width: 6, height: 6)
                                        Text("Shared Keychain Group: \(accessGroup)")
                                            .font(.system(size: 10.5, design: .monospaced))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .lineLimit(1)
                                            .truncationMode(.middle)
                                    }
                                    if !transportClass.isProtected {
                                        Text("Transport security: bootstrap redeem & claim require HTTPS/TLS, loopback, or a verified Tailscale peer.")
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                case .unavailable(let reason):
                                    Text(reason)
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            .padding(.top, 6)
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }
            }
        } trailing: {
            if store.isLoadingBootstrap || store.isMutatingBootstrap || store.isLoadingDeviceGrants {
                ProgressView().controlSize(.mini)
            } else if store.connectionState.isOnline {
                VibemuxGlassIconButton(
                    systemImage: "arrow.clockwise",
                    size: 22,
                    accessibilityLabel: "Refresh Pairing & Devices"
                ) {
                    Task {
                        _ = await store.fetchBootstrapStatus(silent: false)
                        #if os(macOS)
                        _ = await store.fetchDeviceGrants(silent: false)
                        _ = await store.fetchPendingEnrollments(silent: false)
                        #endif
                    }
                }
                .help("Refresh pairing status and connected devices")
            }
        }
    }

    #if os(macOS)
    private var pendingApprovalsSection: some View {
        VibemuxGlassSection(
            "Pending Approvals (\(store.pendingEnrollments.count))",
            icon: "hand.raised.fill",
            card: false,
            tint: VibemuxTheme.amber
        ) {
            VStack(spacing: 8) {
                ForEach(store.pendingEnrollments) { pending in
                    let allowControlBinding = Binding<Bool>(
                        get: { allowControlByEnrollmentId[pending.enrollmentId] ?? false },
                        set: { allowControlByEnrollmentId[pending.enrollmentId] = $0 }
                    )

                    VibemuxGlassCard(cornerRadius: 12, padding: 12, tint: VibemuxTheme.amber) {
                        VStack(alignment: .leading, spacing: 9) {
                            HStack(spacing: 8) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(pending.deviceLabel)
                                        .font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    Text("Key \(pending.deviceKeyFingerprint)")
                                        .font(.system(size: 10.5, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                }
                                Spacer()
                                VStack(alignment: .trailing, spacing: 2) {
                                    Text("CODE")
                                        .font(.system(size: 9, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    Text(pending.approvalCode)
                                        .font(.system(size: 16, weight: .bold, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.emerald)
                                }
                            }

                            Toggle("Allow remote screen control", isOn: allowControlBinding)
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))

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

                                    Button(allowControlBinding.wrappedValue ? "Approve · Full Control" : "Approve") {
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
    }

    private var pairedDevicesSection: some View {
        let activeCount = store.deviceGrants.filter { $0.isActive() }.count

        return VibemuxGlassSection("Paired Devices (\(activeCount))", icon: "checkmark.shield", card: false) {
            if store.deviceGrants.isEmpty {
                VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                    Text("No paired devices yet.")
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                VStack(spacing: 8) {
                    ForEach(store.deviceGrants) { grant in
                        let active = grant.isActive()
                        let hasFullControl = grant.scopes.contains(DeviceGrantScope.glassControl.rawValue)

                        VibemuxGlassCard(cornerRadius: 11, padding: 11) {
                            HStack(spacing: 10) {
                                Circle()
                                    .fill(active ? VibemuxTheme.emerald : VibemuxTheme.slate.opacity(0.45))
                                    .frame(width: 7, height: 7)

                                VStack(alignment: .leading, spacing: 4) {
                                    Text(grant.deviceLabel)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(active ? VibemuxTheme.primaryInk(for: colorScheme) : VibemuxTheme.secondaryInk(for: colorScheme))
                                        .lineLimit(1)

                                    HStack(spacing: 6) {
                                        VibemuxGlassBadge(
                                            hasFullControl ? "Full Control" : "Watch Only",
                                            tint: active && hasFullControl ? VibemuxTheme.emerald : nil,
                                            monospaced: false
                                        )
                                        .help("Scopes: \(grant.scopes.joined(separator: ", "))")

                                        VibemuxGlassBadge(
                                            friendlyGrantSource(grant.source),
                                            monospaced: false
                                        )
                                    }
                                }

                                Spacer(minLength: 6)

                                if active {
                                    Button(store.revokingGrantId == grant.grantId ? "Revoking…" : "Revoke", role: .destructive) {
                                        Task { _ = await store.revokeDeviceGrant(grantId: grant.grantId) }
                                    }
                                    .vibemuxPillButton(destructive: true, compact: true)
                                    .disabled(store.revokingGrantId == grant.grantId)
                                } else {
                                    VibemuxGlassBadge("Revoked", monospaced: false)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func friendlyGrantSource(_ raw: String) -> String {
        let lower = raw.lowercased()
        if lower.contains("cloud") || lower.contains("bootstrap") {
            return "iCloud"
        }
        if lower.contains("qr") || lower.contains("pair") {
            return "QR"
        }
        return raw
    }
    #endif

    // MARK: - Tab 3: Advanced

    @ViewBuilder
    private var advancedTabContent: some View {
        daemonConnectionSection

        if let daemon = store.snapshot?.daemon {
            daemonRuntimeSection(daemon)
        }

        pushWebhooksSection
        ResumeTrustPolicySection(store: store)
        configFileSection
        terminalEngineAdvancedSection
    }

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
                Text("Bearer Token (optional on localhost)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                VibemuxGlassTextField("Optional token", text: $bearerToken, isSecure: true, icon: "key", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            if isPinnedTLS, let shortFP = HostTLSCertificatePinner.shortFingerprint(normalizedPin) {
                tlsPinnedBanner(
                    detail: "SHA-256: \(shortFP)…",
                    showClearButton: true,
                    accessibilityId: "settings.tlsPinnedStatus"
                )
            } else if let hostBootstrapFP = store.bootstrapStatus?.tlsFingerprintSha256,
                      let shortFP = HostTLSCertificatePinner.shortFingerprint(hostBootstrapFP)
            {
                tlsPinnedBanner(
                    detail: "Host SHA-256: \(shortFP)…",
                    showClearButton: false,
                    accessibilityId: "settings.hostTlsPinnedStatus"
                )
            }

            VStack(alignment: .leading, spacing: 5) {
                Text("Pinned TLS Fingerprint (optional)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                VibemuxGlassTextField(
                    "64-char SHA-256 (auto-filled by QR)",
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

    private func daemonRuntimeSection(_ daemon: DaemonRuntimeInfo) -> some View {
        VibemuxGlassSection("Daemon Runtime", icon: "cpu") {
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

    private var pushWebhooksSection: some View {
        VibemuxGlassSection("Push Webhooks (ntfy)", icon: "bell.badge") {
            VStack(alignment: .leading, spacing: 5) {
                Text("Webhook URL")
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
                Text("Bearer Token (optional)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                VibemuxGlassTextField("Leave *** to keep existing", text: $webhookBearer, isSecure: true, icon: "key", monospaced: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            HStack {
                Spacer()
                Button(store.isSavingDaemonConfig ? "Saving…" : "Save Webhook") {
                    saveWebhookOnly()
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

    private var configFileSection: some View {
        VibemuxGlassSection("Config File (init.lua)", icon: "doc.text") {
            VStack(alignment: .leading, spacing: 8) {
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
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .frame(maxHeight: 156)

                HStack {
                    Spacer()
                    Button(store.isSavingDaemonConfig ? "Saving…" : "Save Config") {
                        saveWebhookAndInitLua()
                    }
                    .vibemuxPillButton(prominent: true, compact: true)
                    .disabled(store.isSavingDaemonConfig)
                }
            }
        }
    }

    private var terminalEngineAdvancedSection: some View {
        let engineCaps = store.terminalEngineCapabilities
        let isMetal = engineCaps.usesGhosttyMetal
        let badgeTint = isMetal ? VibemuxTheme.emerald : VibemuxTheme.slate

        return VibemuxGlassSection("Terminal Engine", icon: "apple.terminal") {
            VStack(alignment: .leading, spacing: 8) {
                VibemuxGlassSegmentedControl(
                    options: TerminalEnginePreference.allCases,
                    selection: $store.terminalEnginePreference,
                    size: .compact,
                    fullWidth: true
                ) { $0.displayName }

                if !engineCaps.isGhosttyKitLinked {
                    Text("Using SwiftTerm VT100 in this build.")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
        } trailing: {
            VibemuxGlassBadge(
                engineCaps.activeEngineLabel,
                icon: isMetal ? "bolt.fill" : "apple.terminal",
                tint: badgeTint
            )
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
                    Text("Encrypted · Cert-Pinned")
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .lineLimit(1)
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

    // MARK: - Config Persistence Helpers

    private func hydrateFromDaemonConfig() {
        guard !didHydrateConfig, let resp = store.daemonConfig else { return }
        didHydrateConfig = true
        webhookUrl = resp.config.notifications.webhookUrl ?? ""
        webhookBearer = resp.config.notifications.webhookBearer ?? ""
        if !hasUnsavedGeneralChanges {
            notifyOnBlocked = resp.config.notifications.onBlocked
            notifyOnApproval = resp.config.notifications.onApproval
            notifyOnDone = resp.config.notifications.onDone
            defaultTerminalMode = Self.terminalRenderMode(from: resp.config.terminal.defaultMode)
        }
        initLuaRaw = resp.initLuaRaw ?? ""
    }

    private func persistGeneralPreferenceChange() {
        hasUnsavedGeneralChanges = true
        if didHydrateConfig && store.connectionState.isOnline {
            saveGeneralPreferences()
        }
    }

    private func saveGeneralPreferences() {
        var nextConfig = store.daemonConfig?.config ?? DaemonUserConfig()
        nextConfig.notifications = DaemonNotificationsConfig(
            webhookUrl: nextConfig.notifications.webhookUrl ?? "",
            webhookBearer: nextConfig.notifications.webhookBearer ?? "",
            onBlocked: notifyOnBlocked,
            onApproval: notifyOnApproval,
            onDone: notifyOnDone
        )
        nextConfig.terminal.defaultMode = defaultTerminalMode.wireValue
        Task {
            let ok = await store.saveDaemonConfig(config: nextConfig, initLuaRaw: nil)
            if ok {
                hasUnsavedGeneralChanges = false
            }
        }
    }

    private func saveWebhookOnly() {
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
        Task {
            let ok = await store.saveDaemonConfig(config: nextConfig, initLuaRaw: nil)
            if ok {
                hasUnsavedGeneralChanges = false
            }
        }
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
            let ok = await store.saveDaemonConfig(config: nextConfig, initLuaRaw: luaPayload)
            if ok {
                hasUnsavedGeneralChanges = false
            }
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
    @State private var defaultBranch = ""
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
            VibemuxSheetHeader("New Project", subtitle: nil)
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSection("Project", icon: "folder") {
                        VStack(alignment: .leading, spacing: 5) {
                            Text("Folder")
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
                            Text("Name")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            VibemuxGlassTextField("e.g. my-app", text: $name)
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                #endif
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        HStack(spacing: 10) {
                            Text("Agent")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer(minLength: 8)
                            Picker("Agent", selection: $harness) {
                                ForEach(HarnessId.allCases) { h in
                                    Text(h.launchLabel).tag(h)
                                }
                            }
                            .labelsHidden()
                            .pickerStyle(.menu)
                            .accessibilityIdentifier("session.harness")
                        }

                        if harness == .opencode {
                            OpenCodeConnectionPicker(store: store, inherit: false, selected: $selectedModelConnection)
                        }
                    }

                    VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                        DisclosureGroup("Advanced Options") {
                            VStack(alignment: .leading, spacing: 10) {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("Default Branch")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    VibemuxGlassTextField(
                                        "Auto-detect (main)",
                                        text: $defaultBranch,
                                        icon: "arrow.triangle.branch",
                                        monospaced: true,
                                        compact: true
                                    )
                                    #if os(iOS)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    #endif
                                }

                                Toggle("Auto-merge verified branches", isOn: $autoMerge)
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            }
                            .padding(.top, 8)
                        }
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }
                .padding(16)
            }
            .clipped()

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
        .frame(width: 460, height: 396)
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
    @State private var initialTask = ""
    @State private var permissionMode: PermissionMode = .autoEdits
    @State private var branch = ""
    @State private var selectedAccountId = ""
    @State private var isSubmitting = false
    @FocusState private var taskFocused: Bool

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
            VibemuxSheetHeader("Spawn Sub-Agent", subtitle: nil)
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSection("Sub-Agent", icon: "plus.rectangle.on.rectangle") {
                        HStack(spacing: 10) {
                            Text("Workspace")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer(minLength: 8)
                            Picker("Workspace", selection: $selectedProjectId) {
                                ForEach(store.projects) { project in
                                    Text(project.name).tag(project.id)
                                }
                            }
                            .labelsHidden()
                            .pickerStyle(.menu)
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        HStack(spacing: 10) {
                            Text("Agent")
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer(minLength: 8)
                            Picker("Agent", selection: $harness) {
                                ForEach(HarnessId.allCases) { h in
                                    Text(h.launchLabel).tag(h)
                                }
                            }
                            .labelsHidden()
                            .pickerStyle(.menu)
                            .accessibilityIdentifier("session.harness")
                        }

                        if harness == .opencode {
                            OpenCodeConnectionPicker(store: store, inherit: true, selected: $selectedModelConnection)
                        }

                        Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

                        VStack(alignment: .leading, spacing: 5) {
                            Text("Initial Task (optional)")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                            TextField(
                                "What should this agent work on first?",
                                text: $initialTask,
                                axis: .vertical
                            )
                            .font(.system(size: 12.5))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(2 ... 4)
                            .focused($taskFocused)
                            .vibemuxGlassField(colorScheme: colorScheme, isFocused: taskFocused)
                        }
                    }

                    VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                        DisclosureGroup("Options") {
                            VStack(alignment: .leading, spacing: 10) {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("Branch Name (optional)")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    VibemuxGlassTextField(
                                        "e.g. feat/my-task",
                                        text: $branch,
                                        icon: "arrow.triangle.branch",
                                        monospaced: true,
                                        compact: true
                                    )
                                    #if os(iOS)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    #endif
                                }

                                HStack(spacing: 10) {
                                    Text("Permissions")
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    Spacer(minLength: 8)
                                    Picker("Permissions", selection: $permissionMode) {
                                        ForEach(PermissionMode.allCases) { m in
                                            Text(m.displayName).tag(m)
                                        }
                                    }
                                    .labelsHidden()
                                    .pickerStyle(.menu)
                                }

                                if harness != .opencode && !store.accounts.isEmpty {
                                    HStack(spacing: 10) {
                                        Text("Account Override")
                                            .font(.system(size: 12, weight: .medium))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                        Spacer(minLength: 8)
                                        Picker("Account Override", selection: $selectedAccountId) {
                                            Text("Auto").tag("")
                                            ForEach(store.accounts) { acc in
                                                Text("\(acc.label.isEmpty ? acc.id : acc.label) (\(acc.provider.cliLabel))").tag(acc.id)
                                            }
                                        }
                                        .labelsHidden()
                                        .pickerStyle(.menu)
                                    }
                                }
                            }
                            .padding(.top, 8)
                        }
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }
                .padding(16)
            }
            .clipped()

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .vibemuxPillButton()
                    .lineLimit(1)
                Button(isSubmitting ? "Spawning…" : "Spawn Sub-Agent") {
                    Task {
                        isSubmitting = true
                        let trimmedTask = initialTask.trimmingCharacters(in: .whitespacesAndNewlines)
                        let ok = await store.spawnSubAgent(
                            projectId: selectedProjectId,
                            harness: harness,
                            permissionMode: permissionMode,
                            branch: branch,
                            accountId: harness == .opencode || selectedAccountId.isEmpty ? nil : selectedAccountId,
                            modelConnectionId: harness == .opencode ? selectedModelConnection : nil
                        )
                        if ok && !trimmedTask.isEmpty, let spawnedId = store.selectedSessionId {
                            await store.sendPrompt(text: trimmedTask, sessionId: spawnedId)
                        }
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
        .frame(width: 460, height: 416)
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
            VibemuxSheetHeader("New Antigravity Chat", subtitle: nil)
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

                    VibemuxGlassSection("Model", icon: "cpu") {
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
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .focused($promptFocused)
                                .vibemuxGlassTextEditor(
                                    colorScheme: colorScheme,
                                    isFocused: promptFocused,
                                    minHeight: 112
                                )
                                .frame(maxHeight: 168)
                        }
                    }

                    VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                        DisclosureGroup("Options (optional)") {
                            VStack(alignment: .leading, spacing: 10) {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text("Title")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    VibemuxGlassTextField("Auto-titled from prompt", text: $title, compact: true)
                                }

                                VStack(alignment: .leading, spacing: 5) {
                                    Text("Tags (comma-separated)")
                                        .font(.system(size: 11.5, weight: .medium))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    VibemuxGlassTextField("e.g. swift, preview, refactor", text: $tagsText, icon: "number", monospaced: true, compact: true)
                                        #if os(iOS)
                                        .textInputAutocapitalization(.never)
                                        .autocorrectionDisabled()
                                        #endif
                                }
                            }
                            .padding(.top, 8)
                        }
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                }
                .padding(16)
            }
            .clipped()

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
                            Image(systemName: "square.and.pencil")
                        }
                        Text(store.isCreatingAntigravityChat ? "Starting…" : "Start Chat")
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
        .frame(width: 480, height: 430)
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
