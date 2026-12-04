#if os(macOS)
import AppKit
import SwiftUI

/// Sleek native macOS Menu Bar Live HUD popover for instant Safety Posture switching, 1-click Bridge Approvals, session jumping, quota readout, and Live Voice launch.
public struct MacMenuBarHUDView: View {
    @Bindable var store: VibemuxStore
    public let onOpenMainWindow: () -> Void
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore, onOpenMainWindow: @escaping () -> Void = {}) {
        self.store = store
        self.onOpenMainWindow = onOpenMainWindow
    }

    private var blockedSessions: [SessionRecord] {
        store.sessions.filter { !$0.archived && (store.effectiveStatus(for: $0) == .blocked || store.effectiveOscState(for: $0) == .blocked) }
    }

    private var hasAttentionNeeded: Bool {
        !store.pendingApprovals.isEmpty || !blockedSessions.isEmpty
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            // Header: Live Status + Open Main Window
            HStack(spacing: 8) {
                Circle()
                    .fill(
                        !store.connectionState.isOnline
                            ? VibemuxTheme.rose
                            : (hasAttentionNeeded ? VibemuxTheme.amber : VibemuxTheme.emerald)
                    )
                    .frame(width: 8, height: 8)

                VStack(alignment: .leading, spacing: 1) {
                    Text("Vibemux")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    Text(statusSubtitle)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                }

                Spacer()

                VibemuxGlassButton("Open", systemImage: "macwindow", compact: true) {
                    onOpenMainWindow()
                }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            // Prominent Pinned Vibe Coordinator Action
            Button {
                store.selectCoordinator()
                onOpenMainWindow()
            } label: {
                HStack(spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                            .frame(width: 28, height: 28)
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                            .frame(width: 28, height: 28)
                        Image(systemName: "sparkles")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    }

                    VStack(alignment: .leading, spacing: 1.5) {
                        Text("Open Vibe Coordinator")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text(store.coordinatorBrainBadge)
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }

                    Spacer()

                    VibemuxGlassBadge("⌘0")
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .vibemuxSmokedGlassSurface(cornerRadius: 11, colorScheme: colorScheme, interactive: true)
                .contentShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
            .buttonStyle(.plain)
            .focusEffectDisabled()

            // Safety Posture 3-Segment Liquid Glass Switcher
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Image(systemName: store.safetyPosture.sfSymbol)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.postureColor(for: store.safetyPosture))
                    Text("SAFETY POSTURE")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    if store.safetyPosture == .autonomous {
                        VibemuxGlassBadge("AUTO-EXEC", tint: VibemuxTheme.amber)
                    }
                }

                VibemuxGlassSegmentedControl(
                    options: SafetyPosture.allCases,
                    selection: Binding(
                        get: { store.safetyPosture },
                        set: { next in
                            guard next != store.safetyPosture else { return }
                            Task { _ = await store.setSafetyPosture(next) }
                        }
                    ),
                    size: .compact,
                    fullWidth: true,
                    tint: { $0 == .autonomous ? VibemuxTheme.amber : nil }
                ) { posture in
                    posture.displayName
                }
                .disabled(store.isUpdatingPosture)
            }

            // 1-Click Pending Approvals
            if !store.pendingApprovals.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 5) {
                        Image(systemName: "hand.raised.fill")
                            .font(.system(size: 10.5))
                            .foregroundStyle(VibemuxTheme.amber)
                        Text("PENDING APPROVALS (\(store.pendingApprovals.count))")
                            .font(.system(size: 10, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(VibemuxTheme.amber)
                    }

                    ForEach(store.pendingApprovals.prefix(3)) { task in
                        VibemuxGlassCard(cornerRadius: 10, padding: 9, tint: VibemuxTheme.amber) {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                                    .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .lineLimit(1)
                                Text(task.prompt)
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(2)
                                LiquidGlassGroup(spacing: 6) {
                                    HStack(spacing: 6) {
                                        Button("Approve") {
                                            Task { await store.approveBridgeTask(task.id) }
                                        }
                                        .vibemuxPillButton(prominent: true, compact: true, tint: VibemuxTheme.emerald)

                                        Button("Reject") {
                                            Task { await store.rejectBridgeTask(task.id) }
                                        }
                                        .vibemuxPillButton(destructive: true, compact: true)

                                        Spacer()
                                    }
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }

            // Active Sessions Jump List
            VStack(alignment: .leading, spacing: 4) {
                Text("ACTIVE SESSIONS")
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                let visible = Array(store.orderedVisibleSessions.prefix(5))
                if visible.isEmpty {
                    Text("No active sessions")
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .padding(.vertical, 3)
                } else {
                    ForEach(visible) { sess in
                        let projName = store.projects.first(where: { $0.id == sess.projectId })?.name ?? sess.projectId
                        let st = store.effectiveStatus(for: sess)
                        Button {
                            store.selectSession(sess.id)
                            onOpenMainWindow()
                        } label: {
                            HStack(spacing: 7) {
                                StatusDotView(status: st, size: 5.5)
                                Text(sess.isRoot ? projName : "\(projName) · \(sess.branch.isEmpty ? sess.id : sess.branch)")
                                    .font(.system(size: 12, weight: sess.id == store.selectedSessionId ? .semibold : .regular))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                Spacer(minLength: 4)
                                Text(st.label)
                                    .font(.system(size: 10, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.statusColor(for: st))
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(
                                RoundedRectangle(cornerRadius: 6, style: .continuous)
                                    .fill(sess.id == store.selectedSessionId ? VibemuxTheme.selectionFill(for: colorScheme) : .clear)
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Quota % Readout
            if let acc = store.activeAccount {
                let clampedFraction = min(max(acc.fiveHourFraction, 0), 1)
                VibemuxGlassCard(cornerRadius: 10, padding: 9) {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Image(systemName: "gauge.with.dots.needle.67percent")
                                .font(.system(size: 10.5))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            Text(acc.label.isEmpty ? acc.provider.cliLabel : acc.label)
                                .font(.system(size: 11, weight: .medium))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Spacer()
                            Text("\(acc.fiveHourPercent)% 5h")
                                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.quotaColor(for: clampedFraction))
                        }

                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule()
                                    .fill(VibemuxTheme.hairline(for: colorScheme))
                                Capsule()
                                    .fill(VibemuxTheme.quotaColor(for: clampedFraction))
                                    .frame(width: clampedFraction > 0 ? max(4, geo.size.width * clampedFraction) : 0)
                            }
                        }
                        .frame(height: 4)
                    }
                }
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            // 1-Click Start Live Voice Mode + Refresh
            LiquidGlassGroup(spacing: 8) {
                HStack(spacing: 8) {
                    Button {
                        if store.selectedSession == nil {
                            store.selectCoordinator()
                        }
                        onOpenMainWindow()
                        if !store.voice.isLiveVoiceActive {
                            store.voice.toggleLiveVoice()
                        }
                    } label: {
                        Label(
                            store.voice.isLiveVoiceActive ? "Live Voice Active" : "Start Live Voice",
                            systemImage: "waveform"
                        )
                    }
                    .vibemuxPillButton(
                        prominent: true,
                        tint: store.voice.isLiveVoiceActive ? VibemuxTheme.emerald : nil,
                        fullWidth: true
                    )
                    .disabled(store.selectedSession == nil && store.coordinatorSession == nil)

                    VibemuxGlassIconButton(
                        systemImage: "arrow.clockwise",
                        size: 30,
                        iconSize: 11.5,
                        accessibilityLabel: "Refresh daemon snapshot"
                    ) {
                        Task { await store.refreshSnapshot() }
                    }
                    .help("Refresh daemon snapshot")
                }
            }
        }
        .padding(14)
        .frame(width: 332)
        .preferredColorScheme(store.appAppearance.colorScheme)
    }

    private var statusSubtitle: String {
        if !store.connectionState.isOnline {
            return "Daemon offline"
        }
        if !store.pendingApprovals.isEmpty {
            return "\(store.pendingApprovals.count) approval\(store.pendingApprovals.count == 1 ? "" : "s") pending"
        }
        if !blockedSessions.isEmpty {
            return "\(blockedSessions.count) session\(blockedSessions.count == 1 ? "" : "s") blocked"
        }
        return "Live · \(store.orderedVisibleSessions.count) active"
    }
}
#endif
