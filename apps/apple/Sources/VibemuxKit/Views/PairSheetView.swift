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
        .frame(width: 460, height: 500)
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
                await store.generatePairingCode()
            }
        }
    }

    // MARK: - Share QR (Host)

    private var shareQRView: some View {
        VStack(spacing: 14) {
            if store.isLoadingPairing {
                ProgressView("Generating pairing grant…")
                    .padding(.vertical, 48)
            } else if let pairing = store.activePairing {
                QRCodeImageView(payload: pairing.fragmentUrl, dimension: 196)

                HStack(spacing: 8) {
                    Text(pairing.network.preferredKind.displayName)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2.5)
                        .background(VibemuxTheme.emerald.opacity(0.14), in: Capsule())

                    Text(pairing.network.baseUrl)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(.secondary)
                }

                HStack(spacing: 8) {
                    Text(pairing.code)
                        .font(.system(size: 14, weight: .semibold, design: .monospaced))
                        .textSelection(.enabled)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6))

                    Button {
                        PlatformClipboard.copy(pairing.fragmentUrl)
                        PlatformHaptics.lightImpact()
                        copiedLink = true
                        Task {
                            try? await Task.sleep(nanoseconds: 1_800_000_000)
                            copiedLink = false
                        }
                    } label: {
                        Label(copiedLink ? "Copied" : "Copy Link", systemImage: copiedLink ? "checkmark" : "doc.on.doc")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .vibemuxGlassButtonStyle(prominent: true)
                    .controlSize(.small)

                    Button {
                        Task { await store.generatePairingCode(overrideBaseURL: overrideBaseURL) }
                    } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .vibemuxGlassButtonStyle(prominent: false)
                    .controlSize(.small)
                    .help("Generate new pairing code")
                }

                DisclosureGroup("Override Host URL (Tailscale / LAN)") {
                    HStack(spacing: 8) {
                        TextField("http://100.x.y.z:4390", text: $overrideBaseURL)
                            .textFieldStyle(.roundedBorder)
                            .font(.system(size: 12, design: .monospaced))
                        Button("Regenerate") {
                            Task { await store.generatePairingCode(overrideBaseURL: overrideBaseURL) }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                    }
                    .padding(.top, 6)
                }
                .font(.system(size: 11.5))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 16)
            } else {
                VStack(spacing: 10) {
                    Text("Generate a one-time pairing QR code for iPhone, iPad, or another Mac.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button("Generate QR Code") {
                        Task { await store.generatePairingCode(overrideBaseURL: overrideBaseURL) }
                    }
                    .vibemuxGlassButtonStyle(prominent: true)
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

                TextField("http://10.0.0.243:4390/#pair=eyJ...", text: $rawPairInput, axis: .vertical)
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
                .vibemuxGlassButtonStyle(prominent: true)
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
