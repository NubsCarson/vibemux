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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Worktrees & Disk")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Zero-data-loss verification, attic backup, merge & prune")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                Button {
                    Task {
                        isScanning = true
                        await store.scanWorktrees()
                        isScanning = false
                    }
                } label: {
                    Label(isScanning ? "Scanning…" : "Scan", systemImage: "arrow.triangle.2.circlepath")
                        .font(.system(size: 12, weight: .medium))
                        .lineLimit(1)
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
                .fixedSize()
                .disabled(isScanning)

                if !isPopover {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let disk = store.snapshot?.disk {
                        diskSummaryBar(disk)
                    }

                    if let alert = actionAlert {
                        HStack(alignment: .top, spacing: 8) {
                            Image(systemName: "shield.lefthalf.filled")
                                .foregroundStyle(VibemuxTheme.amber)
                            Text(alert)
                                .font(.system(size: 12))
                                .textSelection(.enabled)
                            Spacer()
                            Button { actionAlert = nil } label: {
                                Image(systemName: "xmark").font(.system(size: 10))
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(10)
                        .background(VibemuxTheme.amber.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
                    }

                    if store.worktrees.isEmpty {
                        VStack(spacing: 8) {
                            Text("No worktrees tracked")
                                .font(.system(size: 13, weight: .medium))
                            Text("Run Scan to inspect managed and external git worktrees.")
                                .font(.system(size: 12))
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 30)
                    } else {
                        VStack(spacing: 8) {
                            ForEach(store.worktrees) { wt in
                                worktreeRow(wt)
                            }
                        }
                    }
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: isPopover ? 488 : 600, height: isPopover ? 440 : 500)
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
        HStack(spacing: 10) {
            metricTile("Free Disk", value: disk.freeDiskFormatted, accent: disk.isLowDisk ? VibemuxTheme.amber : VibemuxTheme.emerald)
            metricTile("Used", value: VibemuxFormat.megabytes(disk.totalUsedMb), accent: .primary)
            metricTile("Reclaimed", value: VibemuxFormat.megabytes(disk.reclaimedMb), accent: VibemuxTheme.workingBlue)
            metricTile("Min Floor", value: VibemuxFormat.megabytes(disk.minFreeDiskMb), accent: .secondary)
        }
    }

    private func metricTile(_ label: String, value: String, accent: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.system(size: 10.5))
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(value)
                .font(.system(size: 13, weight: .semibold, design: .monospaced))
                .foregroundStyle(accent)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(9)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func worktreeRow(_ wt: WorktreeRecord) -> some View {
        let isBusy = busyWorktreeId == wt.id
        let color = VibemuxTheme.worktreeColor(for: wt.status)

        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(wt.branch)
                    .font(.system(size: 13, weight: .semibold, design: .monospaced))
                    .lineLimit(1)
                    .truncationMode(.middle)

                Text(wt.status.displayName)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(color)
                    .padding(.horizontal, 6.5)
                    .padding(.vertical, 2)
                    .background(color.opacity(0.14), in: Capsule())
                    .fixedSize()

                if wt.unpushedCommits > 0 {
                    Text("\(wt.unpushedCommits) unpushed")
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.amber)
                        .fixedSize()
                }

                if wt.backedUp {
                    Image(systemName: "checkmark.shield.fill")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .help("Safe backup recorded: \(wt.backupRef)")
                }

                Spacer(minLength: 4)

                Text(VibemuxFormat.megabytes(wt.sizeMb))
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .fixedSize()
            }

            if !wt.pruned {
                HStack(spacing: 6) {
                    Menu("Verify") {
                        ForEach(VerifyTarget.allCases) { target in
                            Button("Target: \(target.rawValue)") {
                                Task {
                                    busyWorktreeId = wt.id
                                    _ = await store.verifyWorktree(wt.id, target: target)
                                    busyWorktreeId = nil
                                }
                            }
                        }
                    }
                    .controlSize(.mini)
                    .disabled(isBusy)

                    Button("Backup") {
                        Task {
                            busyWorktreeId = wt.id
                            await store.backupWorktree(wt.id)
                            busyWorktreeId = nil
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                    .disabled(isBusy)

                    Button("Merge") {
                        Task {
                            busyWorktreeId = wt.id
                            await store.mergeWorktree(wt.id)
                            busyWorktreeId = nil
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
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
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                    .tint(VibemuxTheme.rose)
                    .disabled(isBusy)
                }
            }
        }
        .padding(12)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
        )
        .opacity(wt.pruned ? 0.55 : 1.0)
    }
}
