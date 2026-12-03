import SwiftUI

public struct PairSheetView: View {
    public enum Mode: String, CaseIterable, Identifiable {
        case share = "Share QR"
        case connect = "Connect (#pair=)"
        public var id: String { rawValue }
    }

    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var mode: Mode
    @State private var overrideBaseURL = ""
    @State private var rawPairInput = ""
    @State private var manualHostURL = ""
    @State private var deviceLabel: String
    @State private var redeemError: String?
    @State private var isRedeeming = false
    @State private var copiedLink = false
    @State private var copyFeedbackTask: Task<Void, Never>?
    @FocusState private var pairInputFocused: Bool
    #if os(iOS)
    @State private var showQRScanner: Bool
    #endif

    public init(store: VibemuxStore, initialMode: Mode? = nil, autoStartScanner: Bool = false) {
        self.store = store
        #if os(iOS)
        _mode = State(initialValue: initialMode ?? .connect)
        _deviceLabel = State(initialValue: "vibemux-ios")
        _showQRScanner = State(initialValue: autoStartScanner)
        #else
        _mode = State(initialValue: initialMode ?? .share)
        _deviceLabel = State(initialValue: "vibemux-mac")
        #endif
        _manualHostURL = State(initialValue: store.prefilledPairBaseURL ?? "")
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Pair Device",
                subtitle: "One-time code exchanged for a scoped vbm_ Bearer token"
            )
            #endif

            VibemuxGlassSegmentedControl(
                options: Mode.allCases,
                selection: $mode,
                fullWidth: true
            ) { $0.rawValue }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            ScrollView {
                switch mode {
                case .share:
                    shareQRView
                case .connect:
                    connectPairView
                }
            }
            .clipped()
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 480, height: 576)
        #else
        .navigationTitle("Pair Device")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        .sheet(isPresented: $showQRScanner) {
            IOSQRScannerView { scanned in
                rawPairInput = scanned
                if (try? PairingFragmentPayload.decode(from: scanned)) != nil {
                    Task { await redeemCurrentInput() }
                }
            }
        }
        #endif
        .task {
            store.refreshCloudPairingCapability()
            if mode == .share, store.activePairing == nil, store.connectionState.isOnline {
                await store.generatePairingCode(overrideBaseURL: nil)
            }
            if mode == .connect {
                store.bonjour.start()
            }
        }
        .onChange(of: mode) { _, next in
            if next == .share, store.activePairing == nil, store.connectionState.isOnline {
                Task { await store.generatePairingCode(overrideBaseURL: nil) }
            }
            if next == .connect {
                store.bonjour.start()
            }
        }
        .onDisappear {
            copyFeedbackTask?.cancel()
            copyFeedbackTask = nil
            if !store.isUnpairedMobileClient {
                store.bonjour.stop()
            }
        }
    }

    // MARK: - Share QR (Host)

    private var shareQRView: some View {
        let trimmedOverride = overrideBaseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        let effectiveOverride: String? = trimmedOverride.isEmpty ? nil : trimmedOverride

        return VStack(spacing: 14) {
            if !store.connectionState.isOnline && store.activePairing == nil {
                VibemuxGlassCard(cornerRadius: 14, padding: 28) {
                    VStack(spacing: 10) {
                        Image(systemName: "bolt.horizontal.circle")
                            .font(.system(size: 28, weight: .light))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Text("Daemon offline")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text("Start the Vibemux daemon on this Mac to mint a single-use Tailscale or LAN pairing QR code.")
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                }
            } else if store.isLoadingPairing {
                VibemuxGlassCard(cornerRadius: 14, padding: 36) {
                    ProgressView("Auto-detecting Tailscale / LAN & minting QR…")
                        .font(.system(size: 12))
                        .frame(maxWidth: .infinity)
                }
            } else if let pairing = store.activePairing {
                let isLoopback = pairing.network.preferredKind == .loopback
                    || DaemonConnectionConfig.isLoopbackURL(pairing.network.baseUrl)
                let badgeColor: Color = isLoopback ? VibemuxTheme.amber : VibemuxTheme.emerald
                let isHTTPS = pairing.network.baseUrl.lowercased().hasPrefix("https://")
                let pinnedFingerprint = pairing.effectiveTLSFingerprintSha256
                let shortPinnedFingerprint = HostTLSCertificatePinner.shortFingerprint(pinnedFingerprint)
                let isTLSPinned = isHTTPS && HostTLSCertificatePinner.isValidSHA256Fingerprint(pinnedFingerprint)
                let schemePrefix = isHTTPS ? "https" : "http"

                QRCodeImageView(payload: pairing.fragmentUrl, dimension: 196)
                    .padding(.top, 4)

                HStack(spacing: 8) {
                    VibemuxGlassBadge(
                        pairing.network.preferredKind.displayName,
                        dotColor: badgeColor,
                        tint: badgeColor
                    )

                    Text(pairing.network.baseUrl)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }

                if isTLSPinned, let shortPinnedFingerprint {
                    VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.emerald) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Image(systemName: "lock.shield.fill")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                Text("TLS Cert-Pinned (Mullvad-Friendly LAN)")
                                    .font(.system(size: 11.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.85)
                            }
                            Text("SHA-256: \(shortPinnedFingerprint)…")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            if let postureSummary = pairing.network.lanPosture?.summary, !postureSummary.isEmpty {
                                Text(postureSummary)
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .accessibilityIdentifier("pair.tlsPinnedStatus")
                }

                if isLoopback {
                    VibemuxGlassCard(cornerRadius: 11, padding: 10, tint: VibemuxTheme.amber) {
                        HStack(alignment: .top, spacing: 7) {
                            Image(systemName: "wifi.exclamationmark")
                                .font(.system(size: 11.5))
                                .foregroundStyle(VibemuxTheme.amber)
                                .padding(.top, 1)
                            Text("Loopback address isn't reachable from iPhone. Connect Wi-Fi or Tailscale, or enter your Mac's LAN/Tailscale URL below.")
                                .font(.system(size: 11))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }

                // Quick Tailscale / LAN switcher when multiple reachable addresses exist
                if let port = store.snapshot?.daemon.port,
                   let tsIp = pairing.network.tailscaleIp,
                   let lanIp = pairing.network.lanIp
                {
                    let tsURL = "\(schemePrefix)://\(tsIp):\(port)"
                    let lanURL = "\(schemePrefix)://\(lanIp):\(port)"
                    LiquidGlassGroup(spacing: 6) {
                        HStack(spacing: 6) {
                            Button("Tailscale") {
                                overrideBaseURL = tsURL
                                Task { await store.generatePairingCode(overrideBaseURL: tsURL) }
                            }
                            .vibemuxPillButton(compact: true, tint: pairing.network.baseUrl == tsURL ? VibemuxTheme.emerald : nil)

                            Button("Wi-Fi LAN") {
                                overrideBaseURL = lanURL
                                Task { await store.generatePairingCode(overrideBaseURL: lanURL) }
                            }
                            .vibemuxPillButton(compact: true, tint: pairing.network.baseUrl == lanURL ? VibemuxTheme.emerald : nil)
                        }
                    }
                }

                VStack(spacing: 10) {
                    Text(pairing.code)
                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(VibemuxTheme.fieldSurface(for: colorScheme), in: Capsule())
                        .overlay(
                            Capsule()
                                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                        )

                    LiquidGlassGroup(spacing: 8) {
                        HStack(spacing: 8) {
                            Button {
                                PlatformClipboard.copy(pairing.fragmentUrl)
                                PlatformHaptics.lightImpact()
                                copiedLink = true
                                copyFeedbackTask?.cancel()
                                copyFeedbackTask = Task {
                                    try? await Task.sleep(for: .milliseconds(1800))
                                    guard !Task.isCancelled else { return }
                                    copiedLink = false
                                }
                            } label: {
                                Label(copiedLink ? "Copied Link" : "Copy Link", systemImage: copiedLink ? "checkmark" : "doc.on.doc")
                                    .lineLimit(1)
                            }
                            .vibemuxPillButton(
                                prominent: true,
                                compact: true,
                                tint: copiedLink ? VibemuxTheme.emerald : nil
                            )

                            Button {
                                Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                            } label: {
                                Label("Refresh", systemImage: "arrow.clockwise")
                                    .lineLimit(1)
                            }
                            .vibemuxPillButton(compact: true)
                            .help("Generate new single-use pairing code")
                        }
                    }
                }

                VibemuxGlassCard(cornerRadius: 12, padding: 11) {
                    DisclosureGroup("Custom Host URL (optional)") {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 8) {
                                VibemuxGlassTextField(
                                    "Auto-detect Tailscale / LAN URL",
                                    text: $overrideBaseURL,
                                    icon: "link",
                                    monospaced: true,
                                    compact: true
                                )
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                                #endif

                                Button("Apply") {
                                    Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                                }
                                .vibemuxPillButton(compact: true)
                            }

                            if !trimmedOverride.isEmpty {
                                Button("Use Daemon Auto-Detect") {
                                    overrideBaseURL = ""
                                    Task { await store.generatePairingCode(overrideBaseURL: nil) }
                                }
                                .vibemuxPillButton(compact: true)
                            } else {
                                Text("Leave blank to let the daemon auto-detect your Tailscale or Wi-Fi LAN address for 1-scan iPhone pairing.")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .padding(.top, 8)
                    }
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            } else {
                VibemuxGlassCard(cornerRadius: 14, padding: 28) {
                    VStack(spacing: 12) {
                        Text("Generate a one-time pairing QR code for iPhone, iPad, or another Mac. The daemon automatically detects your Tailscale or Wi-Fi LAN address.")
                            .font(.system(size: 12.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .multilineTextAlignment(.center)
                        VibemuxGlassButton("Generate QR Code", systemImage: "qrcode", prominent: true) {
                            Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
        }
        .padding(16)
    }

    // MARK: - Redeem #pair= Fragment, vibemux://pair, or Bonjour Mac + Code

    private var resolvedLinkInput: String {
        let trimmedInput = rawPairInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if (try? PairingFragmentPayload.decode(from: trimmedInput)) != nil {
            return trimmedInput
        }
        let trimmedHost = manualHostURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmedHost.isEmpty,
           !trimmedInput.isEmpty,
           !trimmedInput.contains("://"),
           !trimmedInput.contains("#")
        {
            var comps = URLComponents()
            comps.scheme = "vibemux"
            comps.host = "pair"
            comps.queryItems = [
                URLQueryItem(name: "url", value: DaemonConnectionConfig.normalizeBaseURL(trimmedHost)),
                URLQueryItem(name: "code", value: trimmedInput),
            ]
            if let assembled = comps.string {
                return assembled
            }
        }
        return trimmedInput
    }

    private var connectPairView: some View {
        let effectiveLink = resolvedLinkInput
        let parsed = try? PairingFragmentPayload.decode(from: effectiveLink)

        return VStack(alignment: .leading, spacing: 14) {
            // Same-Owner iCloud Keychain Bootstrap (Shown ONLY when capability is .ready AND a valid synced record exists)
            if let pending = store.activePendingBootstrapEnrollment {
                VibemuxGlassCard(cornerRadius: 13, padding: 12, useGlass: true) {
                    VStack(alignment: .leading, spacing: 9) {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("Waiting for Mac Approval…")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer()
                            Button("Cancel") {
                                store.cancelPendingBootstrapEnrollment()
                            }
                            .vibemuxPillButton(compact: true)
                        }
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Confirm this 6-digit code in Vibemux Settings on your Mac:")
                                    .font(.system(size: 11))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Text("Key: \(pending.deviceKeyFingerprint) · \(BootstrapTransportSecurity.displayLabel(forServerValue: pending.transportSecurity))")
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            Spacer()
                            Text(pending.approvalCode)
                                .font(.system(size: 20, weight: .bold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.emerald)
                        }
                    }
                }
            } else if store.cloudPairingCapability.isReady, let synced = store.syncedBootstrapRecord {
                VibemuxGlassCard(cornerRadius: 13, padding: 12, useGlass: true) {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 8) {
                            Image(systemName: "key.icloud.fill")
                                .font(.system(size: 15))
                                .foregroundStyle(VibemuxTheme.emerald)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Same-Owner Mac Found in iCloud Keychain")
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                Text("\(synced.hostName) · \(synced.primaryEndpoint ?? "")")
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                                if synced.isTLSCertPinned, let shortFP = synced.shortTLSFingerprint {
                                    Label("TLS Cert-Pinned (Mullvad-Friendly LAN) · \(shortFP)…", systemImage: "lock.shield.fill")
                                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                                        .foregroundStyle(VibemuxTheme.emerald)
                                        .lineLimit(1)
                                }
                            }
                            Spacer()
                        }

                        Button {
                            PlatformHaptics.lightImpact()
                            Task {
                                _ = await store.redeemBootstrap(deviceLabel: deviceLabel)
                            }
                        } label: {
                            Label(
                                store.isRedeemingCloudBootstrap ? "Requesting Mac Approval…" : "Connect via iCloud Keychain",
                                systemImage: "key.icloud"
                            )
                        }
                        .vibemuxPillButton(prominent: true, fullWidth: true)
                        .disabled(store.isRedeemingCloudBootstrap)
                    }
                }
            }

            #if os(iOS)
            LiquidGlassGroup(spacing: 8) {
                HStack(spacing: 8) {
                    Button {
                        PlatformHaptics.lightImpact()
                        showQRScanner = true
                    } label: {
                        Label("Scan Mac QR", systemImage: "qrcode.viewfinder")
                    }
                    .vibemuxPillButton(prominent: true, fullWidth: true)

                    Button {
                        if let clip = PlatformClipboard.read(), !clip.isEmpty {
                            PlatformHaptics.lightImpact()
                            rawPairInput = clip
                        }
                    } label: {
                        Label("Paste", systemImage: "doc.on.clipboard")
                    }
                    .vibemuxPillButton()
                }
            }
            #endif

            // Nearby Macs via Bonjour (_vibemux._tcp)
            if !store.bonjour.discoveredMacs.isEmpty {
                VibemuxGlassSection("Nearby Macs on Wi-Fi", icon: "wifi", card: false) {
                    VStack(spacing: 6) {
                        ForEach(store.bonjour.discoveredMacs) { mac in
                            let isSelected = mac.baseURL != nil && manualHostURL == mac.baseURL
                            Button {
                                PlatformHaptics.lightImpact()
                                if let url = mac.baseURL {
                                    manualHostURL = url
                                    store.prefilledPairBaseURL = url
                                    store.prefilledPairMacName = mac.displayName
                                }
                            } label: {
                                VibemuxGlassCard(
                                    cornerRadius: 11,
                                    padding: 10,
                                    tint: isSelected ? VibemuxTheme.emerald : nil
                                ) {
                                    HStack(spacing: 10) {
                                        Image(systemName: "laptopcomputer")
                                            .font(.system(size: 13.5, weight: .medium))
                                            .foregroundStyle(isSelected ? VibemuxTheme.emerald : VibemuxTheme.slate)
                                            .frame(width: 22)

                                        VStack(alignment: .leading, spacing: 1.5) {
                                            Text(mac.displayName)
                                                .font(.system(size: 12.5, weight: .semibold))
                                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                .lineLimit(1)
                                            Text(mac.baseURL ?? "Resolving local address…")
                                                .font(.system(size: 11, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                .lineLimit(1)
                                        }

                                        Spacer()

                                        if isSelected {
                                            Image(systemName: "checkmark.circle.fill")
                                                .foregroundStyle(VibemuxTheme.emerald)
                                        }
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }

            VibemuxGlassSection("Pairing Details", icon: "qrcode") {
                if !manualHostURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text(store.prefilledPairMacName.map { "Selected Mac: \($0)" } ?? "Target Mac URL")
                                .font(.system(size: 11.5, weight: .medium))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Spacer()
                            Button("Clear") {
                                manualHostURL = ""
                                store.prefilledPairBaseURL = nil
                                store.prefilledPairMacName = nil
                            }
                            .vibemuxPillButton(compact: true)
                        }
                        VibemuxGlassTextField("http://192.168.x.x:4390", text: $manualHostURL, icon: "link", monospaced: true)
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            #endif
                    }
                }

                VStack(alignment: .leading, spacing: 5) {
                    Text(manualHostURL.isEmpty ? "Pairing Link (#pair= or vibemux://pair)" : "Pairing Code or #pair= Link")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    TextField(
                        manualHostURL.isEmpty
                            ? "Paste #pair= or vibemux://pair link…"
                            : "Enter pairing code (VBM-…) or paste #pair= link…",
                        text: $rawPairInput,
                        axis: .vertical
                    )
                    .font(.system(size: 12, design: .monospaced))
                    .lineLimit(2 ... 4)
                    .focused($pairInputFocused)
                    .vibemuxGlassField(colorScheme: colorScheme, isFocused: pairInputFocused)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
                }

                VStack(alignment: .leading, spacing: 5) {
                    Text("Device Label")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("vibemux-ios", text: $deviceLabel, icon: "iphone")
                }
            }

            if let parsed {
                VibemuxGlassCard(cornerRadius: 11, padding: 11, tint: VibemuxTheme.emerald) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 6) {
                            Image(systemName: parsed.isTLSCertPinned ? "lock.shield.fill" : "checkmark.circle.fill")
                                .foregroundStyle(VibemuxTheme.emerald)
                            Text(parsed.isTLSCertPinned ? "TLS Cert-Pinned (Mullvad-Friendly LAN)" : "Ready to pair")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        }
                        Text("Daemon: \(parsed.url)")
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        if let shortFP = parsed.shortTLSFingerprint {
                            Text("Cert SHA-256: \(shortFP)…")
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.emerald)
                        }
                        Text("Code: \(parsed.code)")
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }

            if isRedeeming || store.pairingStatusMessage != nil {
                VibemuxGlassCard(cornerRadius: 11, padding: 11) {
                    HStack(spacing: 10) {
                        ProgressView()
                            .controlSize(.small)
                        Text(store.pairingStatusMessage ?? "Connecting to Mac (allow Local Network if prompted)…")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else if let redeemError {
                VibemuxGlassCard(cornerRadius: 11, padding: 11, tint: VibemuxTheme.rose) {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.rose)
                            .padding(.top, 1)
                        Text(redeemError)
                            .font(.system(size: 12))
                            .foregroundStyle(VibemuxTheme.rose)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }

            HStack {
                Spacer()
                Button(isRedeeming ? "Connecting…" : "Redeem & Connect") {
                    Task { await redeemCurrentInput() }
                }
                .vibemuxPillButton(prominent: true)
                .disabled(parsed == nil || isRedeeming)
            }
        }
        .padding(16)
    }

    private func redeemCurrentInput() async {
        guard !isRedeeming else { return }
        isRedeeming = true
        redeemError = nil
        let label = deviceLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = await store.redeemPairingLink(
            resolvedLinkInput,
            deviceLabel: label.isEmpty ? "vibemux-apple" : label
        )
        isRedeeming = false
        switch result {
        case .success:
            PlatformHaptics.success()
            dismiss()
        case .failure(let error):
            PlatformHaptics.warning()
            redeemError = error.localizedDescription
        }
    }
}
