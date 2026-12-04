import SwiftUI

// MARK: - Animated Sliding-Glass Segmented Control

/// Modern Obsidian Liquid Glass capsule segmented switcher with `matchedGeometryEffect` sliding active pill.
/// Replaces legacy `.pickerStyle(.segmented)` controls across macOS and iOS.
public struct VibemuxGlassSegmentedControl<Option: Hashable & Identifiable>: View {
    public enum Size: Sendable, Hashable {
        case compact
        case regular
    }

    private let options: [Option]
    @Binding private var selection: Option
    private let size: Size
    private let fullWidth: Bool
    private let monospaced: Bool
    private let icon: ((Option) -> String?)?
    private let tint: ((Option) -> Color?)?
    private let title: (Option) -> String

    @Namespace private var activePillNamespace
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled
    @State private var hoveredOption: Option?

    public init(
        options: [Option],
        selection: Binding<Option>,
        size: Size = .regular,
        fullWidth: Bool = false,
        monospaced: Bool = false,
        icon: ((Option) -> String?)? = nil,
        tint: ((Option) -> Color?)? = nil,
        title: @escaping (Option) -> String
    ) {
        self.options = options
        self._selection = selection
        self.size = size
        self.fullWidth = fullWidth
        self.monospaced = monospaced
        self.icon = icon
        self.tint = tint
        self.title = title
    }

    private var trackPadding: CGFloat {
        size == .compact ? 2.5 : 3
    }

    private var fontSize: CGFloat {
        size == .compact ? 11 : 12
    }

    private var verticalPadding: CGFloat {
        size == .compact ? 4 : 5.5
    }

    private var horizontalPadding: CGFloat {
        size == .compact ? 9.5 : 12
    }

    public var body: some View {
        HStack(spacing: 2) {
            ForEach(options) { option in
                segmentButton(for: option)
            }
        }
        .padding(trackPadding)
        .background(
            Capsule()
                .fill(VibemuxTheme.segmentedTrackFill(for: colorScheme))
        )
        .overlay(
            Capsule()
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                .allowsHitTesting(false)
        )
        .fixedSize(horizontal: !fullWidth, vertical: true)
        .opacity(isEnabled ? 1.0 : 0.5)
    }

    private func segmentButton(for option: Option) -> some View {
        let isSelected = (selection == option)
        let isHovered = (hoveredOption == option)
        let activeTint = isSelected ? tint?(option) : nil
        let symbolName = icon?(option)

        return Button {
            guard selection != option else { return }
            PlatformHaptics.lightImpact()
            withAnimation(VibemuxMotion.controlSpring) {
                selection = option
            }
        } label: {
            HStack(spacing: 4) {
                if let symbolName {
                    Image(systemName: symbolName)
                        .font(.system(size: fontSize - 1, weight: isSelected ? .bold : .medium))
                }
                Text(title(option))
                    .font(
                        .system(
                            size: fontSize,
                            weight: isSelected ? .bold : .medium,
                            design: monospaced ? .monospaced : .default
                        )
                    )
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            .foregroundStyle(segmentForeground(isSelected: isSelected, isHovered: isHovered, activeTint: activeTint))
            .padding(.horizontal, horizontalPadding)
            .padding(.vertical, verticalPadding)
            .frame(maxWidth: fullWidth ? .infinity : nil)
            .background {
                if isSelected {
                    activePillBackground(activeTint: activeTint)
                        .matchedGeometryEffect(id: "vibemux.segmented.activePill", in: activePillNamespace)
                } else if isHovered {
                    Capsule()
                        .fill(VibemuxTheme.hoverSurface(for: colorScheme).opacity(0.70))
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        #if os(macOS)
        .onHover { hovering in
            if hovering {
                hoveredOption = option
            } else if hoveredOption == option {
                hoveredOption = nil
            }
        }
        #endif
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
    }

    private func segmentForeground(isSelected: Bool, isHovered: Bool, activeTint: Color?) -> Color {
        if isSelected {
            if let activeTint {
                return activeTint
            }
            return VibemuxTheme.primaryInk(for: colorScheme)
        }
        if isHovered {
            return VibemuxTheme.primaryInk(for: colorScheme).opacity(0.92)
        }
        return VibemuxTheme.secondaryInk(for: colorScheme)
    }

    @ViewBuilder
    private func activePillBackground(activeTint: Color?) -> some View {
        let borderStyle: AnyShapeStyle = if let activeTint {
            AnyShapeStyle(activeTint.opacity(colorScheme == .dark ? 0.52 : 0.44))
        } else {
            AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
        }

        ZStack {
            Capsule()
                .fill(VibemuxTheme.segmentedPillFill(for: colorScheme))
            if let activeTint {
                Capsule()
                    .fill(activeTint.opacity(colorScheme == .dark ? 0.20 : 0.14))
            }
        }
        .overlay(
            Capsule()
                .strokeBorder(borderStyle, lineWidth: 1)
                .allowsHitTesting(false)
        )
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.34 : 0.10), radius: 3.5, y: 1.5)
    }
}

// MARK: - Obsidian Liquid Glass Pill Buttons

/// Cohesive macOS 26 / iOS 26 Liquid Glass capsule button style replacing legacy `.bordered` rectangles.
public struct VibemuxLiquidButtonStyle: ButtonStyle {
    public let prominent: Bool
    public let destructive: Bool
    public let compact: Bool
    public let tint: Color?
    public let fullWidth: Bool

    public init(
        prominent: Bool = false,
        destructive: Bool = false,
        compact: Bool = false,
        tint: Color? = nil,
        fullWidth: Bool = false
    ) {
        self.prominent = prominent
        self.destructive = destructive
        self.compact = compact
        self.tint = tint
        self.fullWidth = fullWidth
    }

    public func makeBody(configuration: Configuration) -> some View {
        StyledButtonContent(
            configuration: configuration,
            prominent: prominent,
            destructive: destructive,
            compact: compact,
            tint: tint,
            fullWidth: fullWidth
        )
    }

    private struct StyledButtonContent: View {
        let configuration: Configuration
        let prominent: Bool
        let destructive: Bool
        let compact: Bool
        let tint: Color?
        let fullWidth: Bool

        @Environment(\.colorScheme) private var colorScheme
        @Environment(\.isEnabled) private var isEnabled
        @State private var isHovered = false

        private var fontSize: CGFloat {
            compact ? 11 : 12
        }

        private var horizontalPadding: CGFloat {
            compact ? 10 : 13
        }

        private var verticalPadding: CGFloat {
            compact ? 4.5 : 6.5
        }

        var body: some View {
            configuration.label
                .font(.system(size: fontSize, weight: prominent ? .semibold : .medium))
                .foregroundStyle(foregroundColor)
                .padding(.horizontal, horizontalPadding)
                .padding(.vertical, verticalPadding)
                .frame(maxWidth: fullWidth ? .infinity : nil)
                .background { pillBackground }
                .contentShape(Capsule())
                .scaleEffect(configuration.isPressed ? 0.97 : 1.0)
                .opacity(isEnabled ? (configuration.isPressed ? 0.86 : 1.0) : 0.45)
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
                .animation(.easeOut(duration: 0.12), value: isHovered)
                #if os(macOS)
                .onHover { isHovered = $0 }
                #endif
        }

        private var foregroundColor: Color {
            if destructive {
                if prominent {
                    return Color.white
                }
                return colorScheme == .dark
                    ? VibemuxTheme.rose
                    : VibemuxTheme.diffDeletionForeground(for: .light)
            }
            if prominent {
                if tint != nil {
                    return Color.white
                }
                return colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white
            }
            if let tint {
                return tint
            }
            return VibemuxTheme.primaryInk(for: colorScheme)
        }

        private var secondaryDarkSurface: Color {
            isHovered
                ? Color(red: 38.0 / 255.0, green: 42.0 / 255.0, blue: 52.0 / 255.0)
                : Color(red: 28.0 / 255.0, green: 31.0 / 255.0, blue: 38.0 / 255.0)
        }

        private var borderStyle: AnyShapeStyle {
            if destructive {
                return AnyShapeStyle(
                    prominent
                        ? Color.white.opacity(isHovered ? 0.32 : 0.22)
                        : VibemuxTheme.rose.opacity(isHovered ? 0.54 : 0.36)
                )
            }
            if prominent {
                if tint != nil {
                    return AnyShapeStyle(Color.white.opacity(isHovered ? 0.32 : 0.22))
                }
                return AnyShapeStyle(
                    colorScheme == .dark
                        ? Color.white.opacity(0.42)
                        : Color.white.opacity(0.14)
                )
            }
            if let tint {
                return AnyShapeStyle(tint.opacity(isHovered ? 0.50 : 0.34))
            }
            return AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
        }

        private var shadowOpacity: Double {
            if prominent {
                return colorScheme == .dark ? 0.28 : 0.16
            }
            return colorScheme == .dark ? 0.22 : 0.04
        }

        @ViewBuilder
        private var pillBackground: some View {
            ZStack {
                if destructive {
                    if prominent {
                        Capsule().fill(VibemuxTheme.obsidianCanvas)
                        Capsule().fill(VibemuxTheme.rose.opacity(isHovered ? 1.0 : 0.90))
                    } else if colorScheme == .dark {
                        Capsule().fill(secondaryDarkSurface)
                        Capsule().fill(VibemuxTheme.rose.opacity(isHovered ? 0.22 : 0.13))
                    } else {
                        Capsule().fill(VibemuxTheme.rose.opacity(isHovered ? 0.17 : 0.10))
                    }
                } else if prominent {
                    if let tint {
                        Capsule().fill(VibemuxTheme.obsidianCanvas)
                        Capsule().fill(tint.opacity(isHovered ? 1.0 : 0.90))
                    } else if colorScheme == .dark {
                        Capsule().fill(isHovered ? Color.white : Color(white: 0.95))
                    } else {
                        Capsule().fill(
                            isHovered
                                ? VibemuxTheme.obsidianCanvas
                                : Color(red: 20.0 / 255.0, green: 22.0 / 255.0, blue: 26.0 / 255.0)
                        )
                    }
                } else if let tint {
                    if colorScheme == .dark {
                        Capsule().fill(secondaryDarkSurface)
                        Capsule().fill(tint.opacity(isHovered ? 0.22 : 0.13))
                    } else {
                        Capsule().fill(tint.opacity(isHovered ? 0.16 : 0.10))
                    }
                } else {
                    Capsule().fill(
                        colorScheme == .dark
                            ? secondaryDarkSurface
                            : Color.black.opacity(isHovered ? 0.10 : 0.06)
                    )
                }
            }
            .overlay(
                Capsule()
                    .strokeBorder(borderStyle, lineWidth: 1)
                    .allowsHitTesting(false)
            )
            .shadow(color: .black.opacity(shadowOpacity), radius: prominent ? 4.5 : 2.5, y: prominent ? 1.5 : 1)
        }
    }
}

public struct VibemuxGlassButtonLabel: View {
    private let title: String
    private let systemImage: String?

    public init(_ title: String, systemImage: String? = nil) {
        self.title = title
        self.systemImage = systemImage
    }

    public var body: some View {
        HStack(spacing: 5) {
            if let systemImage {
                Image(systemName: systemImage)
            }
            Text(title)
                .lineLimit(1)
        }
    }
}

/// Convenience Liquid Glass capsule button with monochrome/semantic prominence and tactile press feedback.
public struct VibemuxGlassButton<Label: View>: View {
    private let prominent: Bool
    private let destructive: Bool
    private let compact: Bool
    private let tint: Color?
    private let fullWidth: Bool
    private let action: () -> Void
    private let label: Label

    public init(
        prominent: Bool = false,
        destructive: Bool = false,
        compact: Bool = false,
        tint: Color? = nil,
        fullWidth: Bool = false,
        action: @escaping () -> Void,
        @ViewBuilder label: () -> Label
    ) {
        self.prominent = prominent
        self.destructive = destructive
        self.compact = compact
        self.tint = tint
        self.fullWidth = fullWidth
        self.action = action
        self.label = label()
    }

    public var body: some View {
        Button {
            PlatformHaptics.lightImpact()
            action()
        } label: {
            label
        }
        .vibemuxPillButton(
            prominent: prominent,
            destructive: destructive,
            compact: compact,
            tint: tint,
            fullWidth: fullWidth
        )
    }
}

public extension VibemuxGlassButton where Label == VibemuxGlassButtonLabel {
    init(
        _ title: String,
        systemImage: String? = nil,
        prominent: Bool = false,
        destructive: Bool = false,
        compact: Bool = false,
        tint: Color? = nil,
        fullWidth: Bool = false,
        action: @escaping () -> Void
    ) {
        self.init(
            prominent: prominent,
            destructive: destructive,
            compact: compact,
            tint: tint,
            fullWidth: fullWidth,
            action: action
        ) {
            VibemuxGlassButtonLabel(title, systemImage: systemImage)
        }
    }
}

/// Circular Obsidian Liquid Glass icon button for sheet close actions, utility gears, and compact triggers.
public struct VibemuxGlassIconButton: View {
    private let systemImage: String
    private let size: CGFloat
    private let iconSize: CGFloat
    private let tint: Color?
    private let accessibilityLabelText: String?
    private let action: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled
    @State private var isHovered = false

    public init(
        systemImage: String,
        size: CGFloat = 26,
        iconSize: CGFloat? = nil,
        tint: Color? = nil,
        accessibilityLabel: String? = nil,
        action: @escaping () -> Void
    ) {
        self.systemImage = systemImage
        self.size = size
        self.iconSize = iconSize ?? max(9.5, size * 0.42)
        self.tint = tint
        self.accessibilityLabelText = accessibilityLabel
        self.action = action
    }

    public var body: some View {
        Button {
            PlatformHaptics.lightImpact()
            action()
        } label: {
            Image(systemName: systemImage)
                .font(.system(size: iconSize, weight: .semibold))
                .foregroundStyle(glyphForeground)
                .frame(width: size, height: size)
                .background { circleBackground }
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .opacity(isEnabled ? 1.0 : 0.45)
        .animation(.easeOut(duration: 0.12), value: isHovered)
        #if os(macOS)
        .onHover { isHovered = $0 }
        #endif
        .accessibilityLabel(accessibilityLabelText ?? systemImage)
    }

    private var glyphForeground: Color {
        if let tint {
            return tint
        }
        if colorScheme == .dark {
            return isHovered
                ? VibemuxTheme.primaryInk(for: .dark)
                : Color(red: 216.0 / 255.0, green: 220.0 / 255.0, blue: 230.0 / 255.0)
        }
        return isHovered
            ? VibemuxTheme.primaryInk(for: .light)
            : VibemuxTheme.secondaryInk(for: .light)
    }

    @ViewBuilder
    private var circleBackground: some View {
        let fill: Color = if colorScheme == .dark {
            isHovered
                ? Color(red: 40.0 / 255.0, green: 45.0 / 255.0, blue: 56.0 / 255.0)
                : Color(red: 28.0 / 255.0, green: 31.0 / 255.0, blue: 39.0 / 255.0)
        } else {
            Color.black.opacity(isHovered ? 0.11 : 0.06)
        }
        Circle()
            .fill(fill)
            .overlay(
                Circle()
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    .allowsHitTesting(false)
            )
            .shadow(color: .black.opacity(colorScheme == .dark ? 0.24 : 0.05), radius: 2.5, y: 1)
    }
}

// MARK: - Recessed Obsidian Liquid Glass Fields & Editors

/// Single-line recessed Obsidian Liquid Glass text input with built-in focus rim (supports secure entry).
public struct VibemuxGlassTextField: View {
    private let placeholder: String
    @Binding private var text: String
    private let isSecure: Bool
    private let icon: String?
    private let monospaced: Bool
    private let compact: Bool
    private let cornerRadius: CGFloat
    private let onSubmit: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    @FocusState private var isFocused: Bool

    public init(
        _ placeholder: String,
        text: Binding<String>,
        isSecure: Bool = false,
        icon: String? = nil,
        monospaced: Bool = false,
        compact: Bool = false,
        cornerRadius: CGFloat = 10,
        onSubmit: (() -> Void)? = nil
    ) {
        self.placeholder = placeholder
        self._text = text
        self.isSecure = isSecure
        self.icon = icon
        self.monospaced = monospaced
        self.compact = compact
        self.cornerRadius = cornerRadius
        self.onSubmit = onSubmit
    }

    public var body: some View {
        HStack(spacing: 7) {
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: compact ? 11 : 12, weight: .medium))
                    .foregroundStyle(
                        isFocused
                            ? VibemuxTheme.primaryInk(for: colorScheme)
                            : VibemuxTheme.secondaryInk(for: colorScheme)
                    )
            }

            Group {
                if isSecure {
                    SecureField(
                        placeholder,
                        text: $text,
                        prompt: Text(placeholder)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    )
                } else {
                    TextField(
                        placeholder,
                        text: $text,
                        prompt: Text(placeholder)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    )
                }
            }
            .textFieldStyle(.plain)
            .font(.system(size: compact ? 11.5 : 12.5, design: monospaced ? .monospaced : .default))
            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            .tint(VibemuxTheme.primaryInk(for: colorScheme))
            .focused($isFocused)
            .onSubmit {
                onSubmit?()
            }
        }
        .padding(.horizontal, compact ? 9 : 11)
        .padding(.vertical, compact ? 6 : 8)
        .background(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(VibemuxTheme.fieldSurface(for: colorScheme))
        )
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(
                    isFocused
                        ? VibemuxTheme.fieldFocusBorder(for: colorScheme)
                        : VibemuxTheme.hairline(for: colorScheme),
                    lineWidth: 1
                )
                .allowsHitTesting(false)
        )
        .animation(.easeOut(duration: 0.14), value: isFocused)
    }
}

/// Multiline recessed Obsidian Liquid Glass text editor with placeholder support and clean focus border.
public struct VibemuxGlassTextEditor: View {
    private let placeholder: String
    @Binding private var text: String
    private let monospaced: Bool
    private let minHeight: CGFloat
    private let cornerRadius: CGFloat

    @Environment(\.colorScheme) private var colorScheme
    @FocusState private var isFocused: Bool

    public init(
        _ placeholder: String = "",
        text: Binding<String>,
        monospaced: Bool = false,
        minHeight: CGFloat = 84,
        cornerRadius: CGFloat = 10
    ) {
        self.placeholder = placeholder
        self._text = text
        self.monospaced = monospaced
        self.minHeight = minHeight
        self.cornerRadius = cornerRadius
    }

    public var body: some View {
        ZStack(alignment: .topLeading) {
            TextEditor(text: $text)
                .font(.system(size: 12, design: monospaced ? .monospaced : .default))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .tint(VibemuxTheme.primaryInk(for: colorScheme))
                .scrollContentBackground(.hidden)
                .focused($isFocused)
                .vibemuxGlassTextEditor(
                    colorScheme: colorScheme,
                    cornerRadius: cornerRadius,
                    isFocused: isFocused,
                    minHeight: minHeight
                )

            if text.isEmpty && !placeholder.isEmpty {
                Text(placeholder)
                    .font(.system(size: 12, design: monospaced ? .monospaced : .default))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                    .padding(.horizontal, 13)
                    .padding(.vertical, 10)
                    .allowsHitTesting(false)
            }
        }
    }
}

// MARK: - Cards, Sections, Sheet Headers & Hairline Badges

/// Calm Obsidian elevated surface card with 1pt specular rim (and optional Liquid Glass elevation or semantic tint).
public struct VibemuxGlassCard<Content: View>: View {
    private let cornerRadius: CGFloat
    private let padding: CGFloat
    private let tint: Color?
    private let useGlass: Bool
    private let interactive: Bool
    private let content: Content

    @Environment(\.colorScheme) private var colorScheme

    public init(
        cornerRadius: CGFloat = 14,
        padding: CGFloat = 12,
        tint: Color? = nil,
        useGlass: Bool = false,
        interactive: Bool = false,
        @ViewBuilder content: () -> Content
    ) {
        self.cornerRadius = cornerRadius
        self.padding = padding
        self.tint = tint
        self.useGlass = useGlass
        self.interactive = interactive
        self.content = content()
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        if useGlass {
            content
                .padding(padding)
                .vibemuxSmokedGlassSurface(
                    cornerRadius: cornerRadius,
                    colorScheme: colorScheme,
                    interactive: interactive
                )
        } else {
            let fill: Color = if let tint {
                tint.opacity(colorScheme == .dark ? 0.11 : 0.08)
            } else {
                VibemuxTheme.cardSurface(for: colorScheme)
            }
            let stroke: AnyShapeStyle = if let tint {
                AnyShapeStyle(tint.opacity(colorScheme == .dark ? 0.34 : 0.28))
            } else {
                AnyShapeStyle(VibemuxTheme.specularBorder(for: colorScheme))
            }

            content
                .padding(padding)
                .background(shape.fill(fill))
                .overlay(
                    shape.strokeBorder(stroke, lineWidth: 1)
                        .allowsHitTesting(false)
                )
        }
    }
}

/// Labeled section container replacing stock `Form` / `GroupBox` chrome with calm tracked micro-headers and Obsidian cards.
public struct VibemuxGlassSection<Content: View, Trailing: View>: View {
    private let title: String
    private let icon: String?
    private let card: Bool
    private let cardPadding: CGFloat
    private let tint: Color?
    private let content: Content
    private let trailing: Trailing

    @Environment(\.colorScheme) private var colorScheme

    public init(
        _ title: String,
        icon: String? = nil,
        card: Bool = true,
        cardPadding: CGFloat = 12,
        tint: Color? = nil,
        @ViewBuilder content: () -> Content,
        @ViewBuilder trailing: () -> Trailing
    ) {
        self.title = title
        self.icon = icon
        self.card = card
        self.cardPadding = cardPadding
        self.tint = tint
        self.content = content()
        self.trailing = trailing()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(tint ?? VibemuxTheme.secondaryInk(for: colorScheme))
                }
                Text(title.uppercased())
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.6)
                    .foregroundStyle(tint ?? VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)

                Spacer(minLength: 6)

                trailing
            }

            if card {
                VibemuxGlassCard(padding: cardPadding, tint: tint) {
                    VStack(alignment: .leading, spacing: 8) {
                        content
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                content
            }
        }
    }
}

public extension VibemuxGlassSection where Trailing == EmptyView {
    init(
        _ title: String,
        icon: String? = nil,
        card: Bool = true,
        cardPadding: CGFloat = 12,
        tint: Color? = nil,
        @ViewBuilder content: () -> Content
    ) {
        self.init(
            title,
            icon: icon,
            card: card,
            cardPadding: cardPadding,
            tint: tint,
            content: content,
            trailing: { EmptyView() }
        )
    }
}

/// Consistent Obsidian Liquid Glass sheet/popover header with optional subtitle, trailing action/badge, and circular glass close button.
public struct VibemuxSheetHeader<Trailing: View>: View {
    private let title: String
    private let subtitle: String?
    private let showCloseButton: Bool
    private let showDivider: Bool
    private let onDismiss: (() -> Void)?
    private let trailing: Trailing

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    public init(
        _ title: String,
        subtitle: String? = nil,
        showCloseButton: Bool = true,
        showDivider: Bool = true,
        onDismiss: (() -> Void)? = nil,
        @ViewBuilder trailing: () -> Trailing
    ) {
        self.title = title
        self.subtitle = subtitle
        self.showCloseButton = showCloseButton
        self.showDivider = showDivider
        self.onDismiss = onDismiss
        self.trailing = trailing()
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)

                    if let subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                }

                Spacer(minLength: 8)

                trailing

                if showCloseButton {
                    VibemuxGlassIconButton(
                        systemImage: "xmark",
                        size: 24,
                        iconSize: 9.5,
                        accessibilityLabel: "Close"
                    ) {
                        if let onDismiss {
                            onDismiss()
                        } else {
                            dismiss()
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            if showDivider {
                Divider()
                    .overlay(VibemuxTheme.hairline(for: colorScheme))
            }
        }
    }
}

public extension VibemuxSheetHeader where Trailing == EmptyView {
    init(
        _ title: String,
        subtitle: String? = nil,
        showCloseButton: Bool = true,
        showDivider: Bool = true,
        onDismiss: (() -> Void)? = nil
    ) {
        self.init(
            title,
            subtitle: subtitle,
            showCloseButton: showCloseButton,
            showDivider: showDivider,
            onDismiss: onDismiss,
            trailing: { EmptyView() }
        )
    }
}

/// Monochrome or earned-semantic hairline capsule badge.
public struct VibemuxGlassBadge: View {
    private let text: String
    private let icon: String?
    private let dotColor: Color?
    private let tint: Color?
    private let monospaced: Bool

    @Environment(\.colorScheme) private var colorScheme

    public init(
        _ text: String,
        icon: String? = nil,
        dotColor: Color? = nil,
        tint: Color? = nil,
        monospaced: Bool = true
    ) {
        self.text = text
        self.icon = icon
        self.dotColor = dotColor
        self.tint = tint
        self.monospaced = monospaced
    }

    public var body: some View {
        let fill: Color = if let tint {
            tint.opacity(colorScheme == .dark ? 0.16 : 0.12)
        } else {
            VibemuxTheme.subtleFill(for: colorScheme)
        }
        let border: Color = if let tint {
            tint.opacity(colorScheme == .dark ? 0.36 : 0.30)
        } else {
            VibemuxTheme.hairline(for: colorScheme)
        }
        let foreground: Color = tint ?? VibemuxTheme.secondaryInk(for: colorScheme)

        HStack(spacing: 4) {
            if let dotColor {
                Circle()
                    .fill(dotColor)
                    .frame(width: 5, height: 5)
            }
            if let icon {
                Image(systemName: icon)
                    .font(.system(size: 9.5, weight: .semibold))
            }
            Text(text)
                .font(.system(size: 10, weight: .semibold, design: monospaced ? .monospaced : .default))
                .lineLimit(1)
        }
        .foregroundStyle(foreground)
        .padding(.horizontal, 7)
        .padding(.vertical, 2.5)
        .background(Capsule().fill(fill))
        .overlay(
            Capsule()
                .strokeBorder(border, lineWidth: 0.75)
                .allowsHitTesting(false)
        )
        .fixedSize()
    }
}

// MARK: - View Modifier Convenience Extensions

public extension View {
    /// Applies the cohesive Obsidian Liquid Glass capsule button style, replacing `.buttonStyle(.bordered)`.
    func vibemuxPillButton(
        prominent: Bool = false,
        destructive: Bool = false,
        compact: Bool = false,
        tint: Color? = nil,
        fullWidth: Bool = false
    ) -> some View {
        self.buttonStyle(
            VibemuxLiquidButtonStyle(
                prominent: prominent,
                destructive: destructive,
                compact: compact,
                tint: tint,
                fullWidth: fullWidth
            )
        )
    }

    /// Applies sleek recessed Obsidian Liquid Glass input chrome, replacing `.textFieldStyle(.roundedBorder)`.
    func vibemuxGlassField(
        colorScheme: ColorScheme,
        cornerRadius: CGFloat = 10,
        isFocused: Bool = false,
        compact: Bool = false
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return self
            .textFieldStyle(.plain)
            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            .tint(VibemuxTheme.primaryInk(for: colorScheme))
            .padding(.horizontal, compact ? 9 : 11)
            .padding(.vertical, compact ? 6 : 8)
            .background(shape.fill(VibemuxTheme.fieldSurface(for: colorScheme)))
            .overlay(
                shape.strokeBorder(
                    isFocused
                        ? VibemuxTheme.fieldFocusBorder(for: colorScheme)
                        : VibemuxTheme.hairline(for: colorScheme),
                    lineWidth: 1
                )
                .allowsHitTesting(false)
            )
            .animation(.easeOut(duration: 0.14), value: isFocused)
    }

    /// Applies recessed Obsidian Liquid Glass chrome to a multiline `TextEditor`.
    func vibemuxGlassTextEditor(
        colorScheme: ColorScheme,
        cornerRadius: CGFloat = 10,
        isFocused: Bool = false,
        minHeight: CGFloat = 84
    ) -> some View {
        let shape = RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
        return self
            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            .tint(VibemuxTheme.primaryInk(for: colorScheme))
            .scrollContentBackground(.hidden)
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .frame(minHeight: minHeight)
            .background(shape.fill(VibemuxTheme.fieldSurface(for: colorScheme)))
            .overlay(
                shape.strokeBorder(
                    isFocused
                        ? VibemuxTheme.fieldFocusBorder(for: colorScheme)
                        : VibemuxTheme.hairline(for: colorScheme),
                    lineWidth: 1
                )
                .allowsHitTesting(false)
            )
            .animation(.easeOut(duration: 0.14), value: isFocused)
    }
}
