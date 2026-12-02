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
    @State private var deviceLabel: String
    @State private var redeemError: String?
    @State private var isRedeeming = false
    @State private var copiedLink = false
    #if os(iOS)
    @State private var showQRScanner = false
    #endif

    public init(store: VibemuxStore, initialMode: Mode? = nil) {
        self.store = store
        #if os(iOS)
        _mode = State(initialValue: initialMode ?? .connect)
        _deviceLabel = State(initialValue: "vibemux-ios")
        #else
        _mode = State(initialValue: initialMode ?? .share)
        _deviceLabel = State(initialValue: "vibemux-mac")
        #endif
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

            Divider().opacity(0.35)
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
            if mode == .share, store.activePairing == nil, store.connectionState.isOnline {
                await store.generatePairingCode(overrideBaseURL: nil)
            }
        }
        .onChange(of: mode) { _, next in
            if next == .share, store.activePairing == nil, store.connectionState.isOnline {
                Task { await store.generatePairingCode(overrideBaseURL: nil) }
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
                    let tsURL = "http://\(tsIp):\(port)"
                    let lanURL = "http://\(lanIp):\(port)"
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
                            Task {
                                try? await Task.sleep(nanoseconds: 1_800_000_000)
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

    // MARK: - Redeem #pair= Fragment or vibemux://pair

    private var connectPairView: some View {
        let parsed = try? PairingFragmentPayload.decode(from: rawPairInput)

        return VStack(alignment: .leading, spacing: 14) {
            #if os(iOS)
            HStack(spacing: 10) {
                Button {
                    PlatformHaptics.lightImpact()
                    showQRScanner = true
                } label: {
                    Label("Scan QR Code", systemImage: "qrcode.viewfinder")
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

            VStack(alignment: .leading, spacing: 6) {
                Text("Pairing Link (#pair= or vibemux://pair)")
                    .font(.system(size: 12.5, weight: .semibold))

                TextField("Paste #pair= or vibemux://pair link…", text: $rawPairInput, axis: .vertical)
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
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(VibemuxTheme.emerald)
                        Text("Valid pairing link")
                            .font(.system(size: 12, weight: .medium))
                    }
                    Text("Daemon: \(parsed.url)")
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                    Text("Code: \(parsed.code)")
                        .font(.system(size: 11.5, design: .monospaced))
                        .foregroundStyle(.secondary)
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

            if let redeemError {
                Text(redeemError)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.rose)
            }

            HStack {
                Spacer()
                Button(isRedeeming ? "Pairing…" : "Redeem & Connect") {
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
        isRedeeming = true
        redeemError = nil
        let label = deviceLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let result = await store.redeemPairingLink(
            rawPairInput,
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
