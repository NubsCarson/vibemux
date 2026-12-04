import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - App Appearance Preference (Dark Obsidian Default + System / Light)

public enum AppAppearance: String, CaseIterable, Identifiable, Codable, Sendable {
    case dark
    case system
    case light

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .dark: "Dark"
        case .system: "System"
        case .light: "Light"
        }
    }

    public var colorScheme: ColorScheme? {
        switch self {
        case .dark: .dark
        case .system: nil
        case .light: .light
        }
    }

    public static let defaultsKey = "vibemux.appAppearance"

    public static func load(from defaults: UserDefaults = .standard) -> AppAppearance {
        guard let raw = defaults.string(forKey: defaultsKey),
              let parsed = AppAppearance(rawValue: raw)
        else {
            return .dark
        }
        return parsed
    }

    public func save(to defaults: UserDefaults = .standard) {
        defaults.set(rawValue, forKey: Self.defaultsKey)
    }
}

public enum VibemuxMotion {
    public static let panelSpring = Animation.spring(response: 0.28, dampingFraction: 0.86)
    public static let controlSpring = Animation.spring(response: 0.22, dampingFraction: 0.82)
}

// MARK: - Apple Liquid Glass Obsidian Monochrome Palette (macOS 26 Tahoe & iOS 26)

public enum VibemuxTheme {
    // Deep Obsidian Neutral Surfaces (#0B0C0E / #111215 / #17191D)
    public static let obsidianCanvas = Color(red: 11.0 / 255.0, green: 12.0 / 255.0, blue: 14.0 / 255.0)
    public static let obsidianSurface = Color(red: 17.0 / 255.0, green: 18.0 / 255.0, blue: 21.0 / 255.0)
    public static let obsidianElevated = Color(red: 23.0 / 255.0, green: 25.0 / 255.0, blue: 29.0 / 255.0)

    // Clean Neutral Ink Hierarchy (Dark: #F4F5F7 / #9BA1AE / #787E8C; Light: #111215 / #525866 / #6E7482)
    public static func primaryInk(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 244.0 / 255.0, green: 245.0 / 255.0, blue: 247.0 / 255.0)
            : Color(red: 17.0 / 255.0, green: 18.0 / 255.0, blue: 21.0 / 255.0)
    }

    public static func secondaryInk(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 155.0 / 255.0, green: 161.0 / 255.0, blue: 174.0 / 255.0)
            : Color(red: 82.0 / 255.0, green: 88.0 / 255.0, blue: 102.0 / 255.0)
    }

    public static func tertiaryInk(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 120.0 / 255.0, green: 126.0 / 255.0, blue: 140.0 / 255.0)
            : Color(red: 110.0 / 255.0, green: 116.0 / 255.0, blue: 130.0 / 255.0)
    }

    /// Deep obsidian window canvas in dark mode; native system surface in light mode.
    public static func canvasBackground(for scheme: ColorScheme) -> Color {
        if scheme == .dark {
            return obsidianCanvas
        }
        #if os(macOS)
        return Color(nsColor: .windowBackgroundColor)
        #elseif os(iOS)
        return Color(uiColor: .systemBackground)
        #else
        return Color.white
        #endif
    }

    /// Calm obsidian reading surface layered cleanly under cards and transcripts.
    public static func terminalSurface(for scheme: ColorScheme) -> Color {
        if scheme == .dark {
            return obsidianCanvas
        }
        #if os(macOS)
        return Color(nsColor: .textBackgroundColor).opacity(0.68)
        #elseif os(iOS)
        return Color(uiColor: .secondarySystemGroupedBackground)
        #else
        return Color.white
        #endif
    }

    public static func elevatedSurface(for scheme: ColorScheme) -> Color {
        if scheme == .dark {
            return obsidianSurface
        }
        #if os(macOS)
        return Color(nsColor: .controlBackgroundColor).opacity(0.82)
        #elseif os(iOS)
        return Color(uiColor: .secondarySystemGroupedBackground)
        #else
        return Color.white
        #endif
    }

    public static func cardSurface(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? obsidianSurface
            : Color.black.opacity(0.032)
    }

    public static func hoverSurface(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? obsidianElevated
            : Color.black.opacity(0.055)
    }

    public static func hairline(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.08)
            : Color.black.opacity(0.08)
    }

    /// Subtle 1pt top-lit Liquid Glass specular rim (0.18 -> 0.04 in dark mode).
    public static func specularBorder(for scheme: ColorScheme) -> LinearGradient {
        LinearGradient(
            colors: scheme == .dark
                ? [Color.white.opacity(0.18), Color.white.opacity(0.04)]
                : [Color.white.opacity(0.88), Color.black.opacity(0.08)],
            startPoint: .top,
            endPoint: .bottom
        )
    }

    /// Obsidian smoked glass backing so translucent Tahoe / iOS 26 chrome stays calm and high-contrast.
    public static func smokedGlassFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? obsidianSurface.opacity(0.90)
            : Color.white.opacity(0.90)
    }

    public static func diffAdditionForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? emerald : Color(red: 0.08, green: 0.48, blue: 0.26)
    }

    public static func diffDeletionForeground(for scheme: ColorScheme) -> Color {
        scheme == .dark ? rose : Color(red: 0.76, green: 0.16, blue: 0.22)
    }

    public static func subtleFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? obsidianElevated.opacity(0.76)
            : Color.black.opacity(0.045)
    }

    public static func selectionFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.09)
            : Color.black.opacity(0.07)
    }

    /// Solid opaque backing for pinned sidebar docks so scrolling rows never bleed through.
    public static func sidebarFooterBackground(for scheme: ColorScheme) -> Color {
        if scheme == .dark {
            return obsidianCanvas
        }
        #if os(macOS)
        return Color(nsColor: .windowBackgroundColor)
        #elseif os(iOS)
        return Color(uiColor: .secondarySystemBackground)
        #else
        return Color.white
        #endif
    }

    /// Recessed surface fill for Liquid Glass text fields and multiline editors.
    public static func fieldSurface(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? obsidianElevated
            : Color.black.opacity(0.045)
    }

    /// Crisp hairline border shown when a Liquid Glass text input has focus.
    public static func fieldFocusBorder(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color.white.opacity(0.30)
            : Color.black.opacity(0.28)
    }

    /// Recessed smoked capsule track behind sliding segmented controls (#121419 dark / 6% black light).
    public static func segmentedTrackFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 18.0 / 255.0, green: 20.0 / 255.0, blue: 25.0 / 255.0)
            : Color.black.opacity(0.06)
    }

    /// Elevated active pill backing inside segmented controls (#252933 dark / pure white light).
    public static func segmentedPillFill(for scheme: ColorScheme) -> Color {
        scheme == .dark
            ? Color(red: 37.0 / 255.0, green: 41.0 / 255.0, blue: 51.0 / 255.0)
            : Color.white
    }

    // Earned Semantic Colors ONLY: Emerald (Live/Connected/Passed), Amber (Blocked/Approval/Warning), Rose (Failed/Error/Destructive)
    public static let emerald = Color(red: 0.22, green: 0.78, blue: 0.52)
    public static let amber = Color(red: 0.94, green: 0.66, blue: 0.24)
    public static let rose = Color(red: 0.90, green: 0.36, blue: 0.40)
    public static let slate = Color(red: 142.0 / 255.0, green: 146.0 / 255.0, blue: 155.0 / 255.0)

    // Restrained secondary tokens retained for API compatibility (monochrome/neutral or voice audio accents)
    public static let workingBlue = Color(red: 0.56, green: 0.60, blue: 0.68)
    public static let cyan = Color(red: 0.68, green: 0.72, blue: 0.78)
    public static let indigo = Color(red: 0.58, green: 0.60, blue: 0.68)
    public static let violet = Color(red: 0.64, green: 0.66, blue: 0.72)

    public static func statusColor(for status: SessionDisplayStatus) -> Color {
        switch status {
        case .idle: emerald
        case .working: emerald
        case .blocked: amber
        case .done: slate
        case .archived: slate.opacity(0.55)
        }
    }

    public static func oscColor(for state: Osc7501State) -> Color {
        switch state {
        case .idle: emerald
        case .working: emerald
        case .blocked: amber
        case .done: slate
        }
    }

    public static func quotaColor(for fraction: Double) -> Color {
        if fraction >= 0.90 { return rose }
        if fraction >= 0.72 { return amber }
        return slate
    }

    public static func worktreeColor(for status: WorktreeStatus) -> Color {
        switch status {
        case .active: slate
        case .dirty: amber
        case .verified: emerald
        case .merged: emerald
        case .backedUp: slate
        case .pruned: slate.opacity(0.65)
        }
    }

    public static func mcpColor(for kind: McpAttachmentKind) -> Color {
        switch kind {
        case .bluebox, .nubstack, .smthrs, .custom:
            slate
        }
    }

    public static func chatSourceColor(for source: DiscoveredChatSource) -> Color {
        switch source {
        case .antigravity, .claude, .codex:
            slate
        }
    }

    public static func postureColor(for posture: SafetyPosture) -> Color {
        switch posture {
        case .paranoid: slate
        case .supervised: slate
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

    /// Applies tinted smoked obsidian/light Liquid Glass with a 1pt top-lit specular rim and guaranteed ink contrast.
    @ViewBuilder
    func vibemuxSmokedGlassSurface(
        cornerRadius: CGFloat = 22,
        colorScheme: ColorScheme,
        interactive: Bool = false
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        let fill = VibemuxTheme.smokedGlassFill(for: colorScheme)
        if #available(macOS 26.0, iOS 26.0, *) {
            let tint = colorScheme == .dark
                ? VibemuxTheme.obsidianSurface.opacity(0.78)
                : Color.white.opacity(0.78)
            let styled: Glass = interactive
                ? .regular.tint(tint).interactive()
                : .regular.tint(tint)
            self
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .glassEffect(styled, in: shape)
                .overlay(
                    shape.strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                        .allowsHitTesting(false)
                )
        } else {
            self
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .background(shape.fill(fill))
                .background(.ultraThinMaterial, in: shape)
                .overlay(
                    shape.strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                        .allowsHitTesting(false)
                )
        }
    }

    /// Applies tinted smoked obsidian/light capsule Liquid Glass with a 1pt top-lit specular rim and guaranteed ink contrast.
    @ViewBuilder
    func vibemuxSmokedGlassCapsule(
        colorScheme: ColorScheme,
        interactive: Bool = false
    ) -> some View {
        let fill = VibemuxTheme.smokedGlassFill(for: colorScheme)
        if #available(macOS 26.0, iOS 26.0, *) {
            let tint = colorScheme == .dark
                ? VibemuxTheme.obsidianSurface.opacity(0.78)
                : Color.white.opacity(0.78)
            let styled: Glass = interactive
                ? .regular.tint(tint).interactive()
                : .regular.tint(tint)
            self
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .glassEffect(styled, in: .capsule)
                .overlay(
                    Capsule()
                        .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                        .allowsHitTesting(false)
                )
        } else {
            self
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .background(Capsule().fill(fill))
                .background(.ultraThinMaterial, in: Capsule())
                .overlay(
                    Capsule()
                        .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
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

    private final class QRImageCache: @unchecked Sendable {
        static let shared = QRImageCache()

        private let lock = NSLock()
        private let ciContext = CIContext()
        private var lastPayload: String?
        private var lastCGImage: CGImage?

        func cgImage(for string: String) -> CGImage? {
            lock.lock()
            if lastPayload == string, let cached = lastCGImage {
                lock.unlock()
                return cached
            }
            lock.unlock()

            guard let data = string.data(using: .utf8) else { return nil }
            let filter = CIFilter.qrCodeGenerator()
            filter.message = data
            filter.correctionLevel = "M"

            guard let outputImage = filter.outputImage else { return nil }
            let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 10, y: 10))

            lock.lock()
            defer { lock.unlock() }
            if lastPayload == string, let cached = lastCGImage {
                return cached
            }
            guard let cgImage = ciContext.createCGImage(scaled, from: scaled.extent) else { return nil }
            lastPayload = string
            lastCGImage = cgImage
            return cgImage
        }
    }

    private static func renderQRImage(for string: String) -> Image? {
        guard let cgImage = QRImageCache.shared.cgImage(for: string) else { return nil }
        #if os(macOS)
        let nsImage = NSImage(
            cgImage: cgImage,
            size: NSSize(width: cgImage.width, height: cgImage.height)
        )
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
    private final class RelativeFormatterBox: @unchecked Sendable {
        static let shared = RelativeFormatterBox()
        private let lock = NSLock()
        private let formatter: RelativeDateTimeFormatter

        private init() {
            let f = RelativeDateTimeFormatter()
            f.unitsStyle = .abbreviated
            self.formatter = f
        }

        func string(for date: Date, relativeTo now: Date) -> String {
            lock.lock()
            defer { lock.unlock() }
            return formatter.localizedString(for: date, relativeTo: now)
        }
    }

    public static func relativeTime(fromEpochMs ms: Double) -> String {
        guard ms > 0 else { return "—" }
        let date = Date(timeIntervalSince1970: ms / 1000.0)
        return RelativeFormatterBox.shared.string(for: date, relativeTo: Date())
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
