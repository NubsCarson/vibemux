#if os(iOS)
@preconcurrency import AVFoundation
import SwiftUI
import UIKit

/// Native AVFoundation QR Scanner for `#pair=` and `vibemux://pair?...` links with graceful Simulator / permission fallback.
public struct IOSQRScannerView: View {
    public let onScanned: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var authStatus: AVAuthorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var hasCameraHardware: Bool = AVCaptureDevice.default(for: .video) != nil

    public init(onScanned: @escaping (String) -> Void) {
        self.onScanned = onScanned
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()

                if !hasCameraHardware {
                    fallbackView(
                        symbol: "camera.metering.unknown",
                        title: "Camera Unavailable",
                        message: "No camera hardware detected (for example, in Simulator). Paste your #pair= link from the clipboard instead."
                    )
                } else if authStatus == .authorized {
                    QRScannerCameraRepresentable { payload in
                        PlatformHaptics.success()
                        onScanned(payload)
                        dismiss()
                    }
                    .ignoresSafeArea()

                    // Subtle translucent Liquid Glass reticle & hint
                    VStack {
                        Spacer()
                        RoundedRectangle(cornerRadius: 24, style: .continuous)
                            .strokeBorder(Color.white.opacity(0.75), lineWidth: 2)
                            .frame(width: 248, height: 248)
                            .shadow(color: .black.opacity(0.35), radius: 14)

                        Text("Point at your Mac's Vibemux pairing QR code")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 9)
                            .vibemuxGlassCapsule(interactive: false)
                            .padding(.top, 24)
                        Spacer()
                    }
                    .allowsHitTesting(false)
                } else if authStatus == .notDetermined {
                    VStack(spacing: 14) {
                        ProgressView()
                            .tint(.white)
                        Text("Requesting Camera Access…")
                            .font(.subheadline)
                            .foregroundStyle(.white.opacity(0.85))
                    }
                    .task {
                        let granted = await AVCaptureDevice.requestAccess(for: .video)
                        authStatus = granted ? .authorized : .denied
                    }
                } else {
                    fallbackView(
                        symbol: "camera.fill",
                        title: "Camera Access Needed",
                        message: "Allow camera access in Settings to scan QR codes, or paste your #pair= link directly."
                    )
                }
            }
            .navigationTitle("Scan Pairing QR")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancel") {
                        dismiss()
                    }
                }
            }
        }
    }

    private func fallbackView(symbol: String, title: String, message: String) -> some View {
        VStack(spacing: 16) {
            Image(systemName: symbol)
                .font(.system(size: 36, weight: .light))
                .foregroundStyle(.secondary)
            Text(title)
                .font(.headline)
                .foregroundStyle(.white)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.white.opacity(0.72))
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)

            if let clip = PlatformClipboard.read(), !clip.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Button {
                    PlatformHaptics.lightImpact()
                    onScanned(clip)
                    dismiss()
                } label: {
                    Label("Use Clipboard Link", systemImage: "doc.on.clipboard")
                }
                .vibemuxGlassButtonStyle(prominent: true)
            }
        }
        .padding(24)
    }
}

private struct QRScannerCameraRepresentable: UIViewControllerRepresentable {
    let onDetect: @MainActor (String) -> Void

    func makeUIViewController(context: Context) -> QRScannerViewController {
        QRScannerViewController(onDetect: onDetect)
    }

    func updateUIViewController(_ uiViewController: QRScannerViewController, context: Context) {}
}

@MainActor
private final class QRScannerViewController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let onDetect: @MainActor (String) -> Void
    private let captureSession = AVCaptureSession()
    private var previewLayer: AVCaptureVideoPreviewLayer?
    private var hasDelivered = false

    init(onDetect: @escaping @MainActor (String) -> Void) {
        self.onDetect = onDetect
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        configureCaptureSession()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        previewLayer?.frame = view.bounds
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        let session = captureSession
        DispatchQueue.global(qos: .userInitiated).async {
            if !session.isRunning {
                session.startRunning()
            }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        let session = captureSession
        DispatchQueue.global(qos: .userInitiated).async {
            if session.isRunning {
                session.stopRunning()
            }
        }
    }

    private func configureCaptureSession() {
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              captureSession.canAddInput(input)
        else { return }
        captureSession.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard captureSession.canAddOutput(output) else { return }
        captureSession.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: DispatchQueue.main)
        output.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: captureSession)
        preview.videoGravity = .resizeAspectFill
        preview.frame = view.bounds
        view.layer.addSublayer(preview)
        self.previewLayer = preview
    }

    nonisolated func metadataOutput(
        _ output: AVCaptureMetadataOutput,
        didOutput metadataObjects: [AVMetadataObject],
        from connection: AVCaptureConnection
    ) {
        guard let object = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
              object.type == .qr,
              let value = object.stringValue,
              !value.isEmpty
        else { return }

        Task { @MainActor [weak self] in
            guard let self, !self.hasDelivered else { return }
            self.hasDelivered = true
            let session = self.captureSession
            DispatchQueue.global(qos: .userInitiated).async {
                session.stopRunning()
            }
            self.onDetect(value)
        }
    }
}
#endif
