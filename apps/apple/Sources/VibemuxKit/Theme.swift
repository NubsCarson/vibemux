import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Conductor × Rex Adaptive Native Palette

public enum VibemuxTheme {
    public static func canvasBackground(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.055, green: 0.063, blue: 0.078) // Calm obsidian #0E1014
            : Color(red: 0.975, green: 0.978, blue: 0.985)
    }

    public static func terminalSurface(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.043, green: 0.050, blue: 0.065) // Deep obsidian #0B0D11
            : Color(red: 0.960, green: 0.964, blue: 0.974)
    }

    public static func elevatedSurface(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.085, green: 0.095, blue: 0.118)
            : Color(red: 1.0, green: 1.0, blue: 1.0)
    }

    public static func hairline(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.08)
            : Color.black.opacity(0.08)
    }

    public static func subtleFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.055)
            : Color.black.opacity(0.045)
    }

    public static func selectionFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.10)
            : Color.accentColor.opacity(0.12)
    }

    public static let emerald = Color(red: 0.24, green: 0.78, blue: 0.54)
    public static let workingBlue = Color(red: 0.34, green: 0.62, blue: 0.98)
    public static let amber = Color(red: 0.94, green: 0.68, blue: 0.25)
    public static let rose = Color(red: 0.91, green: 0.38, blue: 0.42)
    public static let slate = Color(red: 0.53, green: 0.58, blue: 0.66)

    public static func statusColor(for status: SessionDisplayStatus) -> Color {
        switch status {
        case .idle: emerald
        case .working: workingBlue
        case .blocked: amber
        case .done: slate
        case .archived: slate.opacity(0.55)
        }
    }

    public static func oscColor(for state: Osc7501State) -> Color {
        switch state {
        case .idle: emerald
        case .working: workingBlue
        case .blocked: amber
        case .done: slate
        }
    }

    public static func quotaColor(for fraction: Double) -> Color {
        if fraction >= 0.90 { return rose }
        if fraction >= 0.72 { return amber }
        return emerald
    }

    public static func worktreeColor(for status: WorktreeStatus) -> Color {
        switch status {
        case .active: workingBlue
        case .dirty: amber
        case .verified: emerald
        case .merged: emerald
        case .backedUp: Color(red: 0.54, green: 0.68, blue: 0.96)
        case .pruned: slate
        }
    }
}

// MARK: - Live Pulsing OSC 7501 Status Dot

public struct StatusDotView: View {
    public let status: SessionDisplayStatus
    public let size: CGFloat
    @State private var pulse = false

    public init(status: SessionDisplayStatus, size: CGFloat = 7) {
        self.status = status
        self.size = size
    }

    public var body: some View {
        let color = VibemuxTheme.statusColor(for: status)
        ZStack {
            if status == .working {
                Circle()
                    .fill(color.opacity(pulse ? 0.12 : 0.45))
                    .frame(width: size * 2.1, height: size * 2.1)
                    .scaleEffect(pulse ? 1.25 : 0.75)
                    .animation(.easeInOut(duration: 1.15).repeatForever(autoreverses: true), value: pulse)
            }
            Circle()
                .fill(color)
                .frame(width: size, height: size)
        }
        .frame(width: size * 2, height: size * 2)
        .onAppear {
            if status == .working {
                pulse = true
            }
        }
        .onChange(of: status) { _, newValue in
            pulse = (newValue == .working)
        }
        .accessibilityLabel(status.label)
    }
}

// MARK: - Native CoreImage QR Code Renderer (macOS + iOS)

public struct QRCodeImageView: View {
    public let payload: String
    public let dimension: CGFloat

    public init(payload: String, dimension: CGFloat = 200) {
        self.payload = payload
        self.dimension = dimension
    }

    public var body: some View {
        Group {
            if let rendered = Self.renderQRImage(for: payload) {
                rendered
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
            } else {
                RoundedRectangle(cornerRadius: 10)
                    .fill(Color.secondary.opacity(0.15))
                    .overlay {
                        Image(systemName: "qrcode")
                            .font(.largeTitle)
                            .foregroundStyle(.secondary)
                    }
            }
        }
        .frame(width: dimension, height: dimension)
        .padding(12)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 2)
    }

    private static func renderQRImage(for string: String) -> Image? {
        guard let data = string.data(using: .utf8) else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = data
        filter.correctionLevel = "M"

        guard let outputImage = filter.outputImage else { return nil }
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        let context = CIContext()
        guard let cgImage = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        #if os(macOS)
        let nsImage = NSImage(cgImage: cgImage, size: NSSize(width: scaled.extent.width, height: scaled.extent.height))
        return Image(nsImage: nsImage)
        #elseif os(iOS)
        let uiImage = UIImage(cgImage: cgImage)
        return Image(uiImage: uiImage)
        #else
        return nil
        #endif
    }
}

// MARK: - Cross-Platform Clipboard & Formatting Helpers

public enum PlatformClipboard {
    public static func copy(_ string: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
        #elseif os(iOS)
        UIPasteboard.general.string = string
        #endif
    }
}

public enum VibemuxFormat {
    public static func relativeTime(fromEpochMs ms: Double) -> String {
        guard ms > 0 else { return "—" }
        let date = Date(timeIntervalSince1970: ms / 1000.0)
        let formatter = RelativeDateTimeFormatter()
        formatter.unitsStyle = .abbreviated
        return formatter.localizedString(for: date, relativeTo: Date())
    }

    public static func uptime(_ uptimeMs: Double) -> String {
        let totalSec = max(0, Int(uptimeMs / 1000))
        let hours = totalSec / 3600
        let mins = (totalSec % 3600) / 60
        let secs = totalSec % 60
        if hours > 0 { return "\(hours)h \(mins)m" }
        if mins > 0 { return "\(mins)m \(secs)s" }
        return "\(secs)s"
    }

    public static func megabytes(_ mb: Double) -> String {
        if mb >= 1024 {
            return String(format: "%.1f GB", mb / 1024.0)
        }
        return "\(Int(mb.rounded())) MB"
    }
}
