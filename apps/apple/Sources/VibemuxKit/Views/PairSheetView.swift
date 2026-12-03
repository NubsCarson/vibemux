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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Pair Device")
                        .font(.system(size: 15, weight: .semibold))
                    Text("One-time code exchanged for a scoped vbm_ Bearer token")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button {
                    dismiss()
                } label: {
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

            VStack(spacing: 14) {
                Picker("Mode", selection: $mode) {
                    ForEach(Mode.allCases) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .padding(.horizontal, 16)
                .padding(.top, 12)

                ScrollView {
                    switch mode {
                    case .share:
                        shareQRView
                    case .connect:
                        connectPairView
                    }
                }
            }
        }
        #if os(macOS)
        .frame(width: 460, height: 530)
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
                VStack(spacing: 10) {
                    Image(systemName: "bolt.horizontal.circle")
                        .font(.system(size: 28, weight: .light))
                        .foregroundStyle(.secondary)
                    Text("Daemon offline")
                        .font(.system(size: 14, weight: .semibold))
                    Text("Start the Vibemux daemon on this Mac to mint a single-use Tailscale or LAN pairing QR code.")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding(.vertical, 36)
            } else if store.isLoadingPairing {
                ProgressView("Auto-detecting Tailscale / LAN & minting QR…")
                    .font(.system(size: 12))
                    .padding(.vertical, 48)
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

                HStack(spacing: 8) {
                    Text(pairing.network.preferredKind.displayName)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(badgeColor)
                        .padding(.horizontal, 7.5)
                        .padding(.vertical, 2.5)
                        .background(badgeColor.opacity(0.14), in: Capsule())
                        .fixedSize()

                    Text(pairing.network.baseUrl)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }
                .padding(.horizontal, 8)

                if isTLSPinned, let shortPinnedFingerprint {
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
                            .foregroundStyle(.secondary)
                        if let postureSummary = pairing.network.lanPosture?.summary, !postureSummary.isEmpty {
                            Text(postureSummary)
                                .font(.system(size: 10.5))
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(VibemuxTheme.emerald.opacity(0.11), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(.horizontal, 8)
                    .accessibilityIdentifier("pair.tlsPinnedStatus")
                }

                if isLoopback {
                    HStack(alignment: .top, spacing: 7) {
                        Image(systemName: "wifi.exclamationmark")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.amber)
                            .padding(.top, 1)
                        Text("Loopback address isn't reachable from iPhone. Connect Wi-Fi or Tailscale, or enter your Mac's LAN/Tailscale URL below.")
                            .font(.system(size: 11))
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(VibemuxTheme.amber.opacity(0.11), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .padding(.horizontal, 8)
                }

                // Quick Tailscale / LAN switcher when multiple reachable addresses exist
                if let port = store.snapshot?.daemon.port,
                   let tsIp = pairing.network.tailscaleIp,
                   let lanIp = pairing.network.lanIp
                {
                    let tsURL = "\(schemePrefix)://\(tsIp):\(port)"
                    let lanURL = "\(schemePrefix)://\(lanIp):\(port)"
                    HStack(spacing: 6) {
                        Button("Tailscale") {
                            overrideBaseURL = tsURL
                            Task { await store.generatePairingCode(overrideBaseURL: tsURL) }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                        .tint(pairing.network.baseUrl == tsURL ? VibemuxTheme.emerald : nil)

                        Button("Wi-Fi LAN") {
                            overrideBaseURL = lanURL
                            Task { await store.generatePairingCode(overrideBaseURL: lanURL) }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                        .tint(pairing.network.baseUrl == lanURL ? VibemuxTheme.emerald : nil)
                    }
                }

                VStack(spacing: 8) {
                    Text(pairing.code)
                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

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
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                        }
                        #if os(macOS)
                        .buttonStyle(.borderedProminent)
                        #else
                        .vibemuxGlassButtonStyle(prominent: true)
                        #endif
                        .controlSize(.small)

                        Button {
                            Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                        } label: {
                            Label("Refresh", systemImage: "arrow.clockwise")
                                .font(.system(size: 12, weight: .medium))
                                .lineLimit(1)
                        }
                        #if os(macOS)
                        .buttonStyle(.bordered)
                        #else
                        .vibemuxGlassButtonStyle(prominent: false)
                        #endif
                        .controlSize(.small)
                        .help("Generate new single-use pairing code")
                    }
                }

                DisclosureGroup("Custom Host URL (optional)") {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            TextField("Auto-detect Tailscale / LAN URL", text: $overrideBaseURL)
                                .textFieldStyle(.roundedBorder)
                                .font(.system(size: 12, design: .monospaced))
                                #if os(iOS)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                                #endif
                            Button("Apply") {
                                Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                        if !trimmedOverride.isEmpty {
                            Button("Use Daemon Auto-Detect") {
                                overrideBaseURL = ""
                                Task { await store.generatePairingCode(overrideBaseURL: nil) }
                            }
                            .font(.system(size: 11, weight: .medium))
                            .buttonStyle(.plain)
                            .foregroundStyle(Color.accentColor)
                        } else {
                            Text("Leave blank to let the daemon auto-detect your Tailscale or Wi-Fi LAN address for 1-scan iPhone pairing.")
                                .font(.system(size: 10.5))
                                .foregroundStyle(.tertiary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(.top, 6)
                }
                .font(.system(size: 11.5))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 12)
            } else {
                VStack(spacing: 10) {
                    Text("Generate a one-time pairing QR code for iPhone, iPad, or another Mac. The daemon automatically detects your Tailscale or Wi-Fi LAN address.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button("Generate QR Code") {
                        Task { await store.generatePairingCode(overrideBaseURL: effectiveOverride) }
                    }
                    #if os(macOS)
                    .buttonStyle(.borderedProminent)
                    #else
                    .vibemuxGlassButtonStyle(prominent: true)
                    #endif
                }
                .padding(.vertical, 36)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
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
            // Pillar A: Same-Owner iCloud Keychain Bootstrap (Shown ONLY when capability is .ready AND a valid synced record exists!)
            if let pending = store.activePendingBootstrapEnrollment {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("Waiting for Mac Approval…")
                            .font(.system(size: 13, weight: .semibold))
                        Spacer()
                        Button("Cancel") {
                            store.cancelPendingBootstrapEnrollment()
                        }
                        .font(.system(size: 11.5, weight: .medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                    }
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Confirm this 6-digit code in Vibemux Settings on your Mac:")
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                            Text("Key: \(pending.deviceKeyFingerprint) · \(BootstrapTransportSecurity.displayLabel(forServerValue: pending.transportSecurity))")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.tertiary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer()
                        Text(pending.approvalCode)
                            .font(.system(size: 20, weight: .bold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.emerald)
                    }
                }
                .padding(12)
                .vibemuxSmokedGlassSurface(cornerRadius: 12, colorScheme: colorScheme)
            } else if store.cloudPairingCapability.isReady, let synced = store.syncedBootstrapRecord {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        Image(systemName: "key.icloud.fill")
                            .font(.system(size: 15))
                            .foregroundStyle(VibemuxTheme.emerald)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Same-Owner Mac Found in iCloud Keychain")
                                .font(.system(size: 12.5, weight: .semibold))
                            Text("\(synced.hostName) · \(synced.primaryEndpoint ?? "")")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.secondary)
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
                        .frame(maxWidth: .infinity)
                    }
                    #if os(macOS)
                    .buttonStyle(.borderedProminent)
                    #else
                    .vibemuxGlassButtonStyle(prominent: true)
                    #endif
                    .disabled(store.isRedeemingCloudBootstrap)
                }
                .padding(12)
                .vibemuxSmokedGlassSurface(cornerRadius: 12, colorScheme: colorScheme)
            }

            #if os(iOS)
            HStack(spacing: 10) {
                Button {
                    PlatformHaptics.lightImpact()
                    showQRScanner = true
                } label: {
                    Label("Scan Mac QR", systemImage: "qrcode.viewfinder")
                        .frame(maxWidth: .infinity)
                }
                .vibemuxGlassButtonStyle(prominent: true)

                Button {
                    if let clip = PlatformClipboard.read(), !clip.isEmpty {
                        PlatformHaptics.lightImpact()
                        rawPairInput = clip
                    }
                } label: {
                    Label("Paste", systemImage: "doc.on.clipboard")
                }
                .vibemuxGlassButtonStyle(prominent: false)
            }
            #endif

            // Nearby Macs via Bonjour (_vibemux._tcp)
            if !store.bonjour.discoveredMacs.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("NEARBY MACS ON WI-FI")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(.secondary)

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
                            HStack(spacing: 10) {
                                Image(systemName: "laptopcomputer")
                                    .font(.system(size: 13.5, weight: .medium))
                                    .foregroundStyle(isSelected ? VibemuxTheme.emerald : VibemuxTheme.slate)
                                    .frame(width: 22)

                                VStack(alignment: .leading, spacing: 1) {
                                    Text(mac.displayName)
                                        .font(.system(size: 12.5, weight: .semibold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Text(mac.baseURL ?? "Resolving local address…")
                                        .font(.system(size: 11, design: .monospaced))
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }

                                Spacer()

                                if isSelected {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(VibemuxTheme.emerald)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .fill(isSelected ? VibemuxTheme.emerald.opacity(0.12) : VibemuxTheme.subtleFill(for: colorScheme))
                            )
                            .overlay(
                                RoundedRectangle(cornerRadius: 10, style: .continuous)
                                    .strokeBorder(isSelected ? VibemuxTheme.emerald.opacity(0.35) : .clear, lineWidth: 1)
                            )
                            .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if !manualHostURL.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(store.prefilledPairMacName.map { "Selected Mac: \($0)" } ?? "Target Mac URL")
                            .font(.system(size: 11.5, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("Clear") {
                            manualHostURL = ""
                            store.prefilledPairBaseURL = nil
                            store.prefilledPairMacName = nil
                        }
                        .font(.system(size: 11, weight: .medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                    }
                    TextField("http://192.168.x.x:4390", text: $manualHostURL)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        #endif
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                Text(manualHostURL.isEmpty ? "Pairing Link (#pair= or vibemux://pair)" : "Pairing Code or #pair= Link")
                    .font(.system(size: 12.5, weight: .semibold))

                TextField(
                    manualHostURL.isEmpty
                        ? "Paste #pair= or vibemux://pair link…"
                        : "Enter pairing code (VBM-…) or paste #pair= link…",
                    text: $rawPairInput,
                    axis: .vertical
                )
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 12, design: .monospaced))
                .lineLimit(2 ... 4)
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                #endif
            }

            if let parsed {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Image(systemName: parsed.isTLSCertPinned ? "lock.shield.fill" : "checkmark.circle.fill")
                            .foregroundStyle(VibemuxTheme.emerald)
                        Text(parsed.isTLSCertPinned ? "TLS Cert-Pinned (Mullvad-Friendly LAN)" : "Ready to pair")
                            .font(.system(size: 12, weight: .medium))
                    }
                    Text("Daemon: \(parsed.url)")
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                    if let shortFP = parsed.shortTLSFingerprint {
                        Text("Cert SHA-256: \(shortFP)…")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.emerald)
                    }
                    Text("Code: \(parsed.code)")
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(VibemuxTheme.emerald.opacity(0.11), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            VStack(alignment: .leading, spacing: 4) {
                Text("Device Label")
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)
                TextField("vibemux-ios", text: $deviceLabel)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12.5))
            }

            if isRedeeming || store.pairingStatusMessage != nil {
                HStack(spacing: 10) {
                    ProgressView()
                        .controlSize(.small)
                    Text(store.pairingStatusMessage ?? "Connecting to Mac (allow Local Network if prompted)…")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(11)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            } else if let redeemError {
                Text(redeemError)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.rose)
                    .fixedSize(horizontal: false, vertical: true)
            }

            HStack {
                Spacer()
                Button(isRedeeming ? "Connecting…" : "Redeem & Connect") {
                    Task { await redeemCurrentInput() }
                }
                #if os(macOS)
                .buttonStyle(.borderedProminent)
                #else
                .vibemuxGlassButtonStyle(prominent: true)
                #endif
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
