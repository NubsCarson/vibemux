import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Apple Liquid Glass Adaptive Palette (macOS 26 Tahoe & iOS 26)

public enum VibemuxTheme {
    /// Native system window canvas so macOS Tahoe / iOS 26 translucency & vibrancy shine through.
    public static func canvasBackground(for scheme: ColorScheme) -> Color {
        #if os(macOS)
        Color(nsColor: .windowBackgroundColor)
        #elseif os(iOS)
        Color(uiColor: .systemBackground)
        #else
        scheme == .dark ? Color.black : Color.white
        #endif
    }

    /// Deep calm reading surface layered subtly over system chrome (zero muddy opaque #101218 slabs).
    public static func terminalSurface(for scheme: ColorScheme) -> Color {
        #if os(macOS)
        scheme == .dark
            ? Color(nsColor: .textBackgroundColor).opacity(0.42)
            : Color(nsColor: .textBackgroundColor).opacity(0.65)
        #elseif os(iOS)
        scheme == .dark
            ? Color(uiColor: .secondarySystemBackground).opacity(0.55)
            : Color(uiColor: .secondarySystemGroupedBackground)
        #else
        scheme == .dark ? Color.black.opacity(0.5) : Color.white
        #endif
    }

    public static func elevatedSurface(for scheme: ColorScheme) -> Color {
        #if os(macOS)
        Color(nsColor: .controlBackgroundColor).opacity(scheme == .dark ? 0.55 : 0.78)
        #elseif os(iOS)
        Color(uiColor: .secondarySystemGroupedBackground)
        #else
        scheme == .dark ? Color.white.opacity(0.06) : Color.white
        #endif
    }

    public static func hairline(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.09)
            : Color.black.opacity(0.08)
    }

    public static func specularBorder(for scheme: ColorScheme) -> LinearGradient {
        LinearGradient(
            colors: scheme == .dark
                ? [Color.white.opacity(0.22), Color.white.opacity(0.06)]
                : [Color.white.opacity(0.85), Color.black.opacity(0.08)],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    /// Subtle smoked dark glass backing so translucent Tahoe / iOS 26 chrome stays high-contrast over bright windows.
    public static func smokedGlassFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 0.09, green: 0.10, blue: 0.135).opacity(0.86)
            : Color.white.opacity(0.88)
    }

    public static func diffAdditionForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? emerald : Color(red: 0.08, green: 0.48, blue: 0.26)
    }

    public static func diffDeletionForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? rose : Color(red: 0.76, green: 0.16, blue: 0.22)
    }

    public static func subtleFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.06)
            : Color.black.opacity(0.045)
    }

    public static func selectionFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.11)
            : Color.accentColor.opacity(0.12)
    }

    public static let emerald = Color(red: 0.22, green: 0.78, blue: 0.52)
    public static let workingBlue = Color(red: 0.26, green: 0.58, blue: 0.98)
    public static let cyan = Color(red: 0.20, green: 0.76, blue: 0.88)
    public static let indigo = Color(red: 0.44, green: 0.46, blue: 0.96)
    public static let violet = Color(red: 0.64, green: 0.44, blue: 0.96)
    public static let amber = Color(red: 0.95, green: 0.66, blue: 0.22)
    public static let rose = Color(red: 0.92, green: 0.36, blue: 0.42)
    public static let slate = Color(red: 0.54, green: 0.58, blue: 0.66)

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
        case .backedUp: Color(red: 0.46, green: 0.66, blue: 0.96)
        case .pruned: slate
        }
    }

    public static func mcpColor(for kind: McpAttachmentKind) -> Color {
        switch kind {
        case .bluebox: cyan
        case .nubstack: workingBlue
        case .smthrs: emerald
        case .custom: slate
        }
    }

    public static func chatSourceColor(for source: DiscoveredChatSource) -> Color {
        switch source {
        case .antigravity: violet
        case .claude: amber
        case .codex: emerald
        }
    }

    public static func postureColor(for posture: SafetyPosture) -> Color {
        switch posture {
        case .paranoid: workingBlue
        case .supervised: emerald
        case .autonomous: amber
        }
    }
}

// MARK: - macOS 26 / iOS 26 Liquid Glass Primitives (with macOS 15 / iOS 18 Material Fallback)

public struct LiquidGlassGroup<Content: View>: View {
    private let spacing: CGFloat
    private let content: Content

    public init(spacing: CGFloat = 10, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    public var body: some View {
        if #available(macOS 26.0, iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) {
                content
            }
        } else {
            content
        }
    }
}

public extension View {
    /// Applies authentic macOS 26 / iOS 26 Liquid Glass rounded rectangle surface with graceful `.ultraThinMaterial` fallback.
    @ViewBuilder
    func vibemuxGlassSurface(
        cornerRadius: CGFloat = 22,
        interactive: Bool = false,
        tint: Color? = nil
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        if #available(macOS 26.0, iOS 26.0, *) {
            let base: Glass = interactive ? .regular.interactive() : .regular
            let styled: Glass = tint.map { base.tint($0) } ?? base
            self
                .glassEffect(styled, in: shape)
                .overlay(
                    shape.strokeBorder(Color.white.opacity(0.14), lineWidth: 0.5)
                        .allowsHitTesting(false)
                )
        } else {
            self
                .background(.ultraThinMaterial, in: shape)
                .overlay(
                    shape.strokeBorder(Color.white.opacity(0.14), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Applies smoked dark/light backing layered cleanly with Liquid Glass and specular border (prevents background text bleed).
    @ViewBuilder
    func vibemuxSmokedGlassSurface(
        cornerRadius: CGFloat = 22,
        colorScheme: ColorScheme,
        interactive: Bool = false
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        let fill = VibemuxTheme.smokedGlassFill(for: colorScheme)
        if #available(macOS 26.0, iOS 26.0, *) {
            let base: Glass = interactive ? .regular.interactive() : .regular
            self
                .background(shape.fill(fill))
                .glassEffect(base, in: shape)
                .overlay(
                    shape.strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.85)
                        .allowsHitTesting(false)
                )
        } else {
            self
                .background(.ultraThinMaterial, in: shape)
                .background(shape.fill(fill))
                .overlay(
                    shape.strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.85)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Applies smoked dark/light capsule backing layered cleanly with Liquid Glass and specular border.
    @ViewBuilder
    func vibemuxSmokedGlassCapsule(
        colorScheme: ColorScheme,
        interactive: Bool = false
    ) -> some View {
        let fill = VibemuxTheme.smokedGlassFill(for: colorScheme)
        if #available(macOS 26.0, iOS 26.0, *) {
            let base: Glass = interactive ? .regular.interactive() : .regular
            self
                .background(Capsule().fill(fill))
                .glassEffect(base, in: .capsule)
                .overlay(
                    Capsule()
                        .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        } else {
            self
                .background(.ultraThinMaterial, in: Capsule())
                .background(Capsule().fill(fill))
                .overlay(
                    Capsule()
                        .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Applies authentic macOS 26 / iOS 26 Liquid Glass capsule surface with graceful `.ultraThinMaterial` fallback.
    @ViewBuilder
    func vibemuxGlassCapsule(
        interactive: Bool = false,
        tint: Color? = nil
    ) -> some View {
        if #available(macOS 26.0, iOS 26.0, *) {
            let base: Glass = interactive ? .regular.interactive() : .regular
            let styled: Glass = tint.map { base.tint($0) } ?? base
            self.glassEffect(styled, in: .capsule)
        } else {
            self
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(
                    Capsule().strokeBorder(Color.white.opacity(0.15), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Applies authentic macOS 26 / iOS 26 Liquid Glass circle surface with graceful `.ultraThinMaterial` fallback.
    @ViewBuilder
    func vibemuxGlassCircle(
        interactive: Bool = true,
        tint: Color? = nil
    ) -> some View {
        if #available(macOS 26.0, iOS 26.0, *) {
            let base: Glass = interactive ? .regular.interactive() : .regular
            let styled: Glass = tint.map { base.tint($0) } ?? base
            self.glassEffect(styled, in: .circle)
        } else {
            self
                .background(.ultraThinMaterial, in: Circle())
                .overlay(
                    Circle().strokeBorder(Color.white.opacity(0.15), lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Uses native Liquid Glass button style on macOS 26 / iOS 26, falling back to bordered styles on 15 / 18.
    @ViewBuilder
    func vibemuxGlassButtonStyle(prominent: Bool = false) -> some View {
        if #available(macOS 26.0, iOS 26.0, *) {
            if prominent {
                self.buttonStyle(.glassProminent)
            } else {
                self.buttonStyle(.glass)
            }
        } else {
            if prominent {
                self.buttonStyle(.borderedProminent)
            } else {
                self.buttonStyle(.bordered)
            }
        }
    }
}

// MARK: - Live Pulsing OSC 7501 Status Dot

public struct StatusDotView: View {
    public let status: SessionDisplayStatus
    public let size: CGFloat
    @State private var pulse = false

    public init(status: SessionDisplayStatus, size: CGFloat = 6.5) {
        self.status = status
        self.size = size
    }

    public var body: some View {
        let color = VibemuxTheme.statusColor(for: status)
        ZStack {
            if status == .working {
                Circle()
                    .fill(color.opacity(pulse ? 0.10 : 0.44))
                    .frame(width: size * 2.15, height: size * 2.15)
                    .scaleEffect(pulse ? 1.28 : 0.76)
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
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(Color.secondary.opacity(0.15))
                    .overlay {
                        Image(systemName: "qrcode")
                            .font(.largeTitle)
                            .foregroundStyle(.secondary)
                    }
            }
        }
        .frame(width: dimension, height: dimension)
        .padding(14)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .shadow(color: .black.opacity(0.14), radius: 12, y: 4)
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

// MARK: - Cross-Platform Clipboard, Haptics & Formatting Helpers

public enum PlatformClipboard {
    public static func copy(_ string: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
        #elseif os(iOS)
        UIPasteboard.general.string = string
        #endif
    }

    public static func read() -> String? {
        #if os(macOS)
        return NSPasteboard.general.string(forType: .string)
        #elseif os(iOS)
        return UIPasteboard.general.string
        #else
        return nil
        #endif
    }
}

@MainActor
public enum PlatformHaptics {
    public static func success() {
        #if os(iOS)
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.success)
        #endif
    }

    public static func warning() {
        #if os(iOS)
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.warning)
        #endif
    }

    public static func lightImpact() {
        #if os(iOS)
        let generator = UIImpactFeedbackGenerator(style: .light)
        generator.prepare()
        generator.impactOccurred()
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
