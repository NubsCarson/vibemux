import SwiftUI

public struct WorktreesSheetView: View {
    @Bindable var store: VibemuxStore
    public let isPopover: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var isScanning = false
    @State private var busyWorktreeId: String?
    @State private var actionAlert: String?

    public init(store: VibemuxStore, isPopover: Bool = false) {
        self.store = store
        self.isPopover = isPopover
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Worktrees & Disk",
                subtitle: "Branch backups, verification, merge & cleanup",
                showCloseButton: !isPopover
            ) {
                VibemuxGlassButton(
                    isScanning ? "Scanning…" : "Scan",
                    systemImage: "arrow.triangle.2.circlepath",
                    compact: true
                ) {
                    Task {
                        isScanning = true
                        await store.scanWorktrees()
                        isScanning = false
                    }
                }
                .disabled(isScanning)
            }
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let disk = store.snapshot?.disk {
                        diskSummaryBar(disk)
                    }

                    if let alert = actionAlert {
                        VibemuxGlassCard(cornerRadius: 11, padding: 11, tint: VibemuxTheme.amber) {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "shield.lefthalf.filled")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.amber)
                                    .padding(.top, 1)
                                Text(alert)
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .textSelection(.enabled)
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 6)
                                VibemuxGlassIconButton(
                                    systemImage: "xmark",
                                    size: 20,
                                    iconSize: 8.5,
                                    accessibilityLabel: "Dismiss alert"
                                ) {
                                    actionAlert = nil
                                }
                            }
                        }
                    }

                    if store.worktrees.isEmpty {
                        VibemuxGlassCard(cornerRadius: 14, padding: 26) {
                            VStack(spacing: 8) {
                                Image(systemName: "arrow.triangle.branch")
                                    .font(.system(size: 24, weight: .light))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                Text("No worktrees found")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                Text("Run Scan to inspect git worktrees for your projects.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .multilineTextAlignment(.center)
                            }
                            .frame(maxWidth: .infinity)
                        }
                    } else {
                        VibemuxGlassSection("Git Worktrees (\(store.worktrees.count))", icon: "arrow.triangle.branch", card: false) {
                            VStack(spacing: 8) {
                                ForEach(store.worktrees) { wt in
                                    worktreeRow(wt)
                                }
                            }
                        }
                    }
                }
                .padding(16)
            }
            .clipped()
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: isPopover ? 496 : 610, height: isPopover ? 450 : 520)
        #else
        .navigationTitle("Worktrees & Disk")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(isScanning ? "Scanning…" : "Scan") {
                    Task {
                        isScanning = true
                        await store.scanWorktrees()
                        isScanning = false
                    }
                }
                .disabled(isScanning)
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
    }

    private func diskSummaryBar(_ disk: DiskSnapshot) -> some View {
        HStack(spacing: 8) {
            metricTile("Free", value: disk.freeDiskFormatted, accent: disk.isLowDisk ? VibemuxTheme.amber : VibemuxTheme.emerald)
            metricTile("Used", value: VibemuxFormat.megabytes(disk.totalUsedMb), accent: VibemuxTheme.primaryInk(for: colorScheme))
            metricTile("Reclaimed", value: VibemuxFormat.megabytes(disk.reclaimedMb), accent: VibemuxTheme.workingBlue)
            metricTile("Min Free", value: VibemuxFormat.megabytes(disk.minFreeDiskMb), accent: VibemuxTheme.secondaryInk(for: colorScheme))
        }
    }

    private func metricTile(_ label: String, value: String, accent: Color) -> some View {
        VibemuxGlassCard(cornerRadius: 11, padding: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(label.uppercased())
                    .font(.system(size: 9, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                Text(value)
                    .font(.system(size: 13, weight: .semibold, design: .monospaced))
                    .foregroundStyle(accent)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func worktreeRow(_ wt: WorktreeRecord) -> some View {
        let isBusy = busyWorktreeId == wt.id
        let color = VibemuxTheme.worktreeColor(for: wt.status)

        return VibemuxGlassCard(cornerRadius: 12, padding: 12) {
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 7) {
                    Text(wt.branch)
                        .font(.system(size: 13, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)

                    VibemuxGlassBadge(wt.status.displayName, tint: color)

                    if wt.unpushedCommits > 0 {
                        VibemuxGlassBadge("\(wt.unpushedCommits) unpushed", tint: VibemuxTheme.amber)
                    }

                    if wt.backedUp {
                        Image(systemName: "checkmark.shield.fill")
                            .font(.system(size: 11.5))
                            .foregroundStyle(VibemuxTheme.emerald)
                            .help("Safe backup recorded: \(wt.backupRef)")
                    }

                    Spacer(minLength: 4)

                    Text(VibemuxFormat.megabytes(wt.sizeMb))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize()
                }

                if !wt.pruned {
                    LiquidGlassGroup(spacing: 6) {
                        HStack(spacing: 6) {
                            Menu {
                                ForEach(VerifyTarget.allCases) { target in
                                    Button("Target: \(target.rawValue)") {
                                        Task {
                                            busyWorktreeId = wt.id
                                            _ = await store.verifyWorktree(wt.id, target: target)
                                            busyWorktreeId = nil
                                        }
                                    }
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: "checkmark.seal")
                                        .font(.system(size: 10, weight: .medium))
                                    Text("Verify")
                                        .font(.system(size: 11, weight: .medium))
                                    Image(systemName: "chevron.down")
                                        .font(.system(size: 8.5, weight: .semibold))
                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                }
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4.5)
                                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                            }
                            #if os(macOS)
                            .menuStyle(.borderlessButton)
                            #endif
                            .menuIndicator(.hidden)
                            .fixedSize()
                            .disabled(isBusy)

                            Button("Backup") {
                                Task {
                                    busyWorktreeId = wt.id
                                    await store.backupWorktree(wt.id)
                                    busyWorktreeId = nil
                                }
                            }
                            .vibemuxPillButton(compact: true)
                            .help("Create a safe git backup before cleanup")
                            .disabled(isBusy)

                            Button("Merge") {
                                Task {
                                    busyWorktreeId = wt.id
                                    await store.mergeWorktree(wt.id)
                                    busyWorktreeId = nil
                                }
                            }
                            .vibemuxPillButton(compact: true)
                            .help("Merge verified branch into the default branch")
                            .disabled(isBusy || wt.dirty || !wt.testsPassed)

                            Spacer()

                            Button("Prune") {
                                Task {
                                    busyWorktreeId = wt.id
                                    if let err = await store.pruneWorktree(wt.id) {
                                        actionAlert = err
                                    }
                                    busyWorktreeId = nil
                                }
                            }
                            .vibemuxPillButton(destructive: true, compact: true)
                            .help("Remove this worktree folder safely")
                            .disabled(isBusy)
                        }
                    }
                }
            }
        }
        .opacity(wt.pruned ? 0.55 : 1.0)
    }
}
