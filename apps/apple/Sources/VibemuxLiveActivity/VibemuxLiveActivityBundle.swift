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
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: VibemuxActivityAttributes.self) { context in
            lockScreenView(state: context.state)
                .activityBackgroundTint(Color(red: 0.06, green: 0.075, blue: 0.105).opacity(0.92))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 6) {
                        statusDot(for: context.state.oscState)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(context.state.sessionTitle)
                                .font(.caption.weight(.semibold))
                                .lineLimit(1)
                            Text(context.state.harness)
                                .font(.caption2.monospaced())
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.leading, 4)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    let attentionCount = max(context.state.blockedCount, context.state.pendingApprovals)
                    if attentionCount > 0 {
                        HStack(spacing: 4) {
                            Image(systemName: "hand.raised.fill")
                                .font(.caption2)
                            Text(context.state.blockedCount > 0 ? "\(attentionCount) Blocked" : "\(attentionCount)")
                                .font(.caption.weight(.bold).monospaced())
                        }
                        .foregroundStyle(Color(red: 0.95, green: 0.66, blue: 0.22))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(
                            Color(red: 0.95, green: 0.66, blue: 0.22).opacity(0.18),
                            in: Capsule()
                        )
                    } else {
                        Text(stateLabel(for: context.state.oscState))
                            .font(.caption2.weight(.semibold).monospaced())
                            .foregroundStyle(stateColor(for: context.state.oscState))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(
                                stateColor(for: context.state.oscState).opacity(0.18),
                                in: Capsule()
                            )
                    }
                }

                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 7) {
                        Text(context.state.oscMessage)
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.92))
                            .lineLimit(2)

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
                let attentionCount = max(context.state.blockedCount, context.state.pendingApprovals)
                if attentionCount > 0 {
                    Text("\(attentionCount)!")
                        .font(.caption2.weight(.bold).monospaced())
                        .foregroundStyle(Color(red: 0.95, green: 0.66, blue: 0.22))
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
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: harnessSymbol(for: state.harness))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tint)
                    .frame(width: 26, height: 26)
                    .background(tint.opacity(0.18), in: Circle())

                VStack(alignment: .leading, spacing: 1) {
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
                            .background(tint.opacity(0.18), in: Capsule())
                    }
                    Text(state.oscMessage)
                        .font(.caption)
                        .foregroundStyle(.white.opacity(0.82))
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                let attentionCount = max(state.blockedCount, state.pendingApprovals)
                if attentionCount > 0 {
                    HStack(spacing: 3) {
                        Image(systemName: "hand.raised.fill")
                            .font(.caption2)
                        Text(state.blockedCount > 0 ? "\(attentionCount) Blocked" : "\(attentionCount)")
                            .font(.caption.weight(.bold).monospaced())
                    }
                    .foregroundStyle(Color(red: 0.95, green: 0.66, blue: 0.22))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Color(red: 0.95, green: 0.66, blue: 0.22).opacity(0.20), in: Capsule())
                }
            }

            ProgressView(value: min(max(state.progress, 0), 1))
                .tint(tint)
                .progressViewStyle(.linear)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 13)
    }

    private func statusDot(for state: Osc7501State) -> some View {
        Circle()
            .fill(stateColor(for: state))
            .frame(width: 8, height: 8)
    }

    private func stateColor(for state: Osc7501State) -> Color {
        switch state {
        case .working: Color(red: 0.26, green: 0.58, blue: 0.98)
        case .blocked: Color(red: 0.95, green: 0.66, blue: 0.22)
        case .done, .idle: Color(red: 0.22, green: 0.78, blue: 0.52)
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
