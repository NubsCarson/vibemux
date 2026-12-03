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
                    Text(statusSubtitle)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer()

                Button {
                    onOpenMainWindow()
                } label: {
                    Label("Open", systemImage: "macwindow")
                        .font(.system(size: 11, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }

            Divider().opacity(0.35)

            // Prominent Pinned Vibe Coordinator Action
            Button {
                store.selectCoordinator()
                onOpenMainWindow()
            } label: {
                HStack(spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(
                                LinearGradient(
                                    colors: [VibemuxTheme.cyan.opacity(0.30), VibemuxTheme.violet.opacity(0.24)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                            )
                            .frame(width: 28, height: 28)
                        Image(systemName: "sparkles")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.cyan)
                    }

                    VStack(alignment: .leading, spacing: 1.5) {
                        Text("Open Vibe Coordinator")
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.94) : Color.primary)
                        Text(store.coordinatorBrainBadge)
                            .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.cyan)
                    }

                    Spacer()

                    Text("⌘0")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.66) : Color.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4))
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .vibemuxSmokedGlassSurface(cornerRadius: 11, colorScheme: colorScheme, interactive: true)
                .contentShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            }
            .buttonStyle(.plain)

            // Safety Posture 3-Segment Switcher
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Image(systemName: store.safetyPosture.sfSymbol)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.postureColor(for: store.safetyPosture))
                    Text("SAFETY POSTURE")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(.secondary)
                    Spacer()
                    if store.safetyPosture == .autonomous {
                        Text("AUTO-EXEC")
                            .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.amber)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(VibemuxTheme.amber.opacity(0.16), in: Capsule())
                    }
                }

                Picker(
                    "Posture",
                    selection: Binding(
                        get: { store.safetyPosture },
                        set: { next in
                            guard next != store.safetyPosture else { return }
                            Task { _ = await store.setSafetyPosture(next) }
                        }
                    )
                ) {
                    ForEach(SafetyPosture.allCases) { posture in
                        Text(posture.displayName).tag(posture)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .controlSize(.small)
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
                        VStack(alignment: .leading, spacing: 6) {
                            Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                                .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Text(task.prompt)
                                .font(.system(size: 11.5))
                                .lineLimit(2)
                            HStack(spacing: 6) {
                                Button("Approve") {
                                    Task { await store.approveBridgeTask(task.id) }
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(VibemuxTheme.emerald)
                                .controlSize(.mini)

                                Button("Reject") {
                                    Task { await store.rejectBridgeTask(task.id) }
                                }
                                .buttonStyle(.bordered)
                                .tint(VibemuxTheme.rose)
                                .controlSize(.mini)

                                Spacer()
                            }
                        }
                        .padding(8)
                        .background(VibemuxTheme.amber.opacity(0.11), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .strokeBorder(VibemuxTheme.amber.opacity(0.32), lineWidth: 0.75)
                        )
                    }
                }
            }

            // Active Sessions Jump List
            VStack(alignment: .leading, spacing: 4) {
                Text("ACTIVE SESSIONS")
                    .font(.system(size: 10, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.secondary)

                let visible = Array(store.orderedVisibleSessions.prefix(5))
                if visible.isEmpty {
                    Text("No active sessions")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.tertiary)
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
                                    .foregroundStyle(.primary)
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
                VStack(alignment: .leading, spacing: 5) {
                    HStack {
                        Image(systemName: "gauge.with.dots.needle.67percent")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                        Text(acc.label.isEmpty ? acc.provider.cliLabel : acc.label)
                            .font(.system(size: 11, weight: .medium))
                        Spacer()
                        Text("\(acc.fiveHourPercent)% 5h")
                            .font(.system(size: 11, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.quotaColor(for: acc.fiveHourFraction))
                    }
                    ProgressView(value: acc.fiveHourFraction)
                        .tint(VibemuxTheme.quotaColor(for: acc.fiveHourFraction))
                        .controlSize(.small)
                }
                .padding(8)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            Divider().opacity(0.35)

            // 1-Click Start Live Voice Mode + Refresh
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
                    .font(.system(size: 12, weight: .semibold))
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(store.voice.isLiveVoiceActive ? VibemuxTheme.emerald : VibemuxTheme.cyan)
                .controlSize(.regular)
                .disabled(store.selectedSession == nil && store.coordinatorSession == nil)

                Button {
                    Task { await store.refreshSnapshot() }
                } label: {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 11.5))
                }
                .buttonStyle(.bordered)
                .controlSize(.regular)
                .help("Refresh daemon snapshot")
            }
        }
        .padding(14)
        .frame(width: 332)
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
