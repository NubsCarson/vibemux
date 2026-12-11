#if os(iOS)
import ActivityKit
import SwiftUI
import VibemuxLiveActivityKit
import WidgetKit

@main
struct VibemuxLiveActivityBundle: WidgetBundle {
    var body: some Widget {
        VibemuxLiveActivityWidget()
    }
}

struct VibemuxLiveActivityWidget: Widget {
    private static let obsidianCanvas = Color(red: 11.0 / 255.0, green: 12.0 / 255.0, blue: 14.0 / 255.0)
    private static let obsidianGlass = Color(red: 23.0 / 255.0, green: 25.0 / 255.0, blue: 29.0 / 255.0)
    private static let frostBlue = Color(red: 0.45, green: 0.76, blue: 0.96)
    private static let amberAlert = Color(red: 0.95, green: 0.66, blue: 0.22)
    private static let emeraldLive = Color(red: 0.22, green: 0.78, blue: 0.52)
    private static let workingBlue = Color(red: 0.26, green: 0.58, blue: 0.98)

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VibemuxActivityAttributes.self) { context in
            lockScreenView(state: context.state)
                .activityBackgroundTint(Self.obsidianCanvas.opacity(0.94))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        statusDot(for: context.state.oscState)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(context.state.sessionTitle)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                            Text(context.state.harness)
                                .font(.caption2.monospaced())
                                .foregroundStyle(.white.opacity(0.68))
                        }
                    }
                    .padding(.leading, 4)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    let attentionCount = max(
                        max(context.state.blockedCount, context.state.blockedChildCount),
                        context.state.pendingApprovals
                    )
                    if attentionCount > 0 {
                        obsidianGlassPill(
                            symbol: "hand.raised.fill",
                            label: (context.state.blockedCount > 0 || context.state.blockedChildCount > 0)
                                ? "\(attentionCount) Blocked"
                                : "\(attentionCount)",
                            tint: Self.amberAlert,
                            compact: false
                        )
                    } else {
                        let tint = stateColor(for: context.state.oscState)
                        Text(stateLabel(for: context.state.oscState))
                            .font(.caption2.weight(.semibold).monospaced())
                            .foregroundStyle(tint)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(tint.opacity(0.16), in: Capsule())
                            .overlay(Capsule().strokeBorder(tint.opacity(0.36), lineWidth: 0.75))
                    }
                }

                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(context.state.oscMessage)
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.90))
                            .lineLimit(2)

                        if context.state.coolingCacheCount > 0 || context.state.blockedChildCount > 0 {
                            statusPillsRow(state: context.state, compact: true)
                        }

                        ProgressView(value: min(max(context.state.progress, 0), 1))
                            .tint(stateColor(for: context.state.oscState))
                            .progressViewStyle(.linear)
                    }
                    .padding(.horizontal, 4)
                    .padding(.top, 2)
                }
            } compactLeading: {
                HStack(spacing: 4) {
                    statusDot(for: context.state.oscState)
                    Image(systemName: harnessSymbol(for: context.state.harness))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(stateColor(for: context.state.oscState))
                }
            } compactTrailing: {
                let attentionCount = max(
                    max(context.state.blockedCount, context.state.blockedChildCount),
                    context.state.pendingApprovals
                )
                if attentionCount > 0 {
                    Text("\(attentionCount)!")
                        .font(.caption2.weight(.bold).monospaced())
                        .foregroundStyle(Self.amberAlert)
                } else if context.state.coolingCacheCount > 0 {
                    HStack(spacing: 2) {
                        Image(systemName: "snowflake")
                            .font(.system(size: 9, weight: .semibold))
                        Text("\(context.state.coolingCacheCount)")
                            .font(.caption2.weight(.bold).monospaced())
                    }
                    .foregroundStyle(Self.frostBlue)
                } else {
                    Text(shortStateLabel(for: context.state.oscState))
                        .font(.caption2.weight(.semibold).monospaced())
                        .foregroundStyle(stateColor(for: context.state.oscState))
                }
            } minimal: {
                statusDot(for: context.state.oscState)
            }
            .keylineTint(stateColor(for: context.state.oscState))
        }
    }

    private func lockScreenView(state: VibemuxActivityAttributes.ContentState) -> some View {
        let tint = stateColor(for: state.oscState)
        let attentionCount = max(
            max(state.blockedCount, state.blockedChildCount),
            state.pendingApprovals
        )
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: harnessSymbol(for: state.harness))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tint)
                    .frame(width: 26, height: 26)
                    .background(
                        Circle()
                            .fill(Self.obsidianGlass.opacity(0.85))
                            .overlay(Circle().fill(tint.opacity(0.18)))
                    )
                    .overlay(Circle().strokeBorder(tint.opacity(0.36), lineWidth: 0.75))

                VStack(alignment: .leading, spacing: 1.5) {
                    HStack(spacing: 6) {
                        Text(state.sessionTitle)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(state.harness)
                            .font(.caption2.weight(.semibold).monospaced())
                            .foregroundStyle(tint)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(tint.opacity(0.16), in: Capsule())
                            .overlay(Capsule().strokeBorder(tint.opacity(0.34), lineWidth: 0.75))
                    }
                    Text(state.oscMessage)
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.80))
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                if attentionCount > 0 {
                    obsidianGlassPill(
                        symbol: "hand.raised.fill",
                        label: (state.blockedCount > 0 || state.blockedChildCount > 0)
                            ? "\(attentionCount) Blocked"
                            : "\(attentionCount)",
                        tint: Self.amberAlert,
                        compact: false
                    )
                }
            }

            if state.coolingCacheCount > 0 || state.blockedChildCount > 0 {
                statusPillsRow(state: state, compact: false)
            }

            ProgressView(value: min(max(state.progress, 0), 1))
                .tint(tint)
                .progressViewStyle(.linear)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
        .background(
            LinearGradient(
                colors: [
                    Self.obsidianGlass.opacity(0.55),
                    Self.obsidianCanvas.opacity(0.85),
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        )
    }

    @ViewBuilder
    private func statusPillsRow(
        state: VibemuxActivityAttributes.ContentState,
        compact: Bool
    ) -> some View {
        HStack(spacing: 6) {
            if state.coolingCacheCount > 0 {
                let frostLabel = compact
                    ? "\(state.coolingCacheCount) Cooling"
                    : (state.coolingCacheCount == 1 ? "1 Cooling Cache" : "\(state.coolingCacheCount) Cooling Caches")
                obsidianGlassPill(
                    symbol: "snowflake",
                    label: frostLabel,
                    tint: Self.frostBlue,
                    compact: compact
                )
            }

            if state.blockedChildCount > 0 {
                let childLabel = compact
                    ? (state.blockedChildCount == 1 ? "1 Child Blocked" : "\(state.blockedChildCount) Children Blocked")
                    : (state.blockedChildCount == 1 ? "1 Child Blocked" : "\(state.blockedChildCount) Children Blocked")
                obsidianGlassPill(
                    symbol: "exclamationmark.triangle.fill",
                    label: childLabel,
                    tint: Self.amberAlert,
                    compact: compact
                )
            }

            Spacer(minLength: 0)
        }
    }

    private func obsidianGlassPill(
        symbol: String,
        label: String,
        tint: Color,
        compact: Bool
    ) -> some View {
        HStack(spacing: compact ? 3.5 : 4) {
            Image(systemName: symbol)
                .font(.system(size: compact ? 9.5 : 10, weight: .semibold))
            Text(label)
                .font(.system(size: compact ? 10 : 10.5, weight: .semibold, design: .monospaced))
                .lineLimit(1)
        }
        .foregroundStyle(tint)
        .padding(.horizontal, compact ? 7 : 8)
        .padding(.vertical, compact ? 3 : 3.5)
        .background(
            Capsule()
                .fill(Self.obsidianGlass.opacity(0.78))
                .overlay(Capsule().fill(tint.opacity(0.16)))
        )
        .overlay(
            Capsule()
                .strokeBorder(tint.opacity(0.42), lineWidth: 0.75)
        )
    }

    private func statusDot(for state: Osc7501State) -> some View {
        Circle()
            .fill(stateColor(for: state))
            .frame(width: 8, height: 8)
    }

    private func stateColor(for state: Osc7501State) -> Color {
        switch state {
        case .working: Self.workingBlue
        case .blocked: Self.amberAlert
        case .done, .idle: Self.emeraldLive
        }
    }

    private func stateLabel(for state: Osc7501State) -> String {
        switch state {
        case .working: "Working"
        case .blocked: "Needs Input"
        case .done: "Done"
        case .idle: "Live"
        }
    }

    private func shortStateLabel(for state: Osc7501State) -> String {
        switch state {
        case .working: "RUN"
        case .blocked: "WAIT"
        case .done: "DONE"
        case .idle: "LIVE"
        }
    }

    private func harnessSymbol(for harness: String) -> String {
        let lower = harness.lowercased()
        if lower.contains("claude") { return "sparkles" }
        if lower.contains("codex") { return "chevron.left.forwardslash.chevron.right" }
        return "terminal.fill"
    }
}
#endif
