import SwiftUI

public struct SidebarView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            Color.clear
                .frame(height: 26)
            #endif
            headerBar
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    if store.projects.isEmpty {
                        emptyProjectsHint
                    } else {
                        ForEach(store.projects) { project in
                            projectSection(project)
                        }
                    }

                    let archivedCount = store.sessions.filter(\.archived).count
                    if archivedCount > 0 {
                        Button {
                            withAnimation(.easeInOut(duration: 0.16)) {
                                store.showArchivedSessions.toggle()
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: store.showArchivedSessions ? "eye.slash" : "archivebox")
                                    .font(.system(size: 10.5))
                                Text(store.showArchivedSessions ? "Hide archived" : "Show \(archivedCount) archived")
                                    .font(.system(size: 11, weight: .medium))
                            }
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 8)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 10)
            }

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            bottomUtilityStrip
        }
        #if os(macOS)
        .background(.ultraThinMaterial)
        #else
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #endif
    }

    // MARK: - Header

    private var headerBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(connectionDotColor)
                    .frame(width: 7, height: 7)
                Text("vibemux")
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                    .tracking(-0.2)
            }

            Spacer(minLength: 4)

            Button {
                store.showCommandPalette = true
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 10.5, weight: .medium))
                    Text("⌘K")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                }
                .foregroundStyle(.secondary)
                .padding(.horizontal, 7)
                .padding(.vertical, 3.5)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .buttonStyle(.plain)
            .help("Command Palette (⌘K)")

            Button {
                store.activeSheet = .newProject
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 24, height: 24)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .buttonStyle(.plain)
            .help("New Project (⌘N)")
        }
        .padding(.horizontal, 12)
        .frame(height: 42)
    }

    private var connectionDotColor: Color {
        switch store.connectionState {
        case .connected: VibemuxTheme.emerald
        case .connecting, .reconnecting: VibemuxTheme.amber
        case .offline: VibemuxTheme.rose
        }
    }

    // MARK: - Project & Sub-Agent Tree

    private func projectSection(_ project: ProjectRecord) -> some View {
        let root = store.rootSession(for: project)
        let children = store.childSessions(for: project.id)
        let rootSelected = root != nil && store.selectedSessionId == root?.id
        let rootStatus = root.map { store.effectiveStatus(for: $0) } ?? .idle

        return VStack(alignment: .leading, spacing: 2) {
            Button {
                if let root {
                    store.selectSession(root.id)
                }
            } label: {
                HStack(spacing: 7) {
                    StatusDotView(status: rootStatus, size: 6.5)

                    Text(project.name)
                        .font(.system(size: 13, weight: rootSelected ? .semibold : .medium))
                        .foregroundStyle(.primary)
                        .lineLimit(1)

                    Spacer(minLength: 4)

                    if let root, !root.queuedPrompts.isEmpty {
                        Text("\(root.queuedPrompts.count)")
                            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.workingBlue)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(VibemuxTheme.workingBlue.opacity(0.14), in: Capsule())
                    }

                    Text(root?.branch.isEmpty == false ? (root?.branch ?? project.defaultBranch) : project.defaultBranch)
                        .font(.system(size: 10.5, weight: .regular, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .padding(.horizontal, 5.5)
                        .padding(.vertical, 1.5)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 6.5)
                .background(
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(rootSelected ? VibemuxTheme.selectionFill(for: colorScheme) : .clear)
                )
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .contextMenu {
                Button("Spawn Sub-Agent…") {
                    store.activeSheet = .spawnSubAgent(projectId: project.id)
                }
                if let root {
                    Button("Open Diff Inspector") {
                        store.selectSession(root.id)
                        if !store.showDiffInspector { store.toggleDiffInspector() }
                    }
                    Divider()
                    Button("Stop Root Session") {
                        Task { await store.stopSession(root.id) }
                    }
                }
            }

            if !children.isEmpty {
                VStack(alignment: .leading, spacing: 1.5) {
                    ForEach(children) { child in
                        childRow(child)
                    }
                }
                .padding(.leading, 14)
            }
        }
        .padding(.bottom, 3)
    }

    private func childRow(_ session: SessionRecord) -> some View {
        let isSelected = store.selectedSessionId == session.id
        let status = store.effectiveStatus(for: session)
        let label = session.branch.isEmpty ? session.id : session.branch

        return Button {
            store.selectSession(session.id)
        } label: {
            HStack(spacing: 6) {
                Text("↳")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.tertiary)

                StatusDotView(status: status, size: 5.5)

                Text(session.harness.rawValue)
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(session.archived ? .tertiary : .secondary)

                Text("·")
                    .font(.system(size: 11))
                    .foregroundStyle(.tertiary)

                Text(label)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(session.archived ? Color.secondary.opacity(0.55) : Color.primary.opacity(0.86))
                    .lineLimit(1)

                Spacer(minLength: 2)

                if !session.queuedPrompts.isEmpty {
                    Text("\(session.queuedPrompts.count)")
                        .font(.system(size: 9, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.workingBlue)
                }
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(isSelected ? VibemuxTheme.selectionFill(for: colorScheme) : .clear)
            )
            .opacity(session.archived ? 0.6 : 1.0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Send Ctrl-C") {
                store.selectSession(session.id)
                Task { await store.sendKey(.ctrlC) }
            }
            Button("Stop Session") {
                Task { await store.stopSession(session.id) }
            }
            Divider()
            if session.archived {
                Button("Reopen Session") {
                    Task { await store.reopenSession(session.id) }
                }
            } else {
                Button("Archive Session") {
                    Task { await store.archiveSession(session.id) }
                }
            }
        }
    }

    private var emptyProjectsHint: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(store.connectionState.isOnline ? "No projects yet" : "Daemon disconnected")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.secondary)
            if store.connectionState.isOnline {
                Button {
                    store.activeSheet = .newProject
                } label: {
                    Label("Add Project", systemImage: "folder.badge.plus")
                        .font(.system(size: 12, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 18)
    }

    // MARK: - Bottom Utility Strip

    private var bottomUtilityStrip: some View {
        VStack(spacing: 4) {
            quotaStripButton
            worktreesStripButton
            meshStripButton

            Divider()
                .overlay(VibemuxTheme.hairline(for: colorScheme))
                .padding(.top, 2)

            HStack(spacing: 6) {
                Button {
                    store.activeSheet = .pair
                } label: {
                    Label("Pair", systemImage: "qrcode")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 4)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("Pair Mobile / Remote Device")

                Button {
                    store.activeSheet = .settings
                } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 24, height: 22)
                        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                }
                .buttonStyle(.plain)
                .help("Connection Settings (⌘,)")

                Spacer()

                if let version = store.snapshot?.version {
                    Text("v\(version)")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                }
            }
            .padding(.top, 2)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }

    private var quotaStripButton: some View {
        Button {
            store.activeSheet = .quotas
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    if let acc = store.activeAccount {
                        let label = acc.label.isEmpty ? acc.provider.cliLabel : acc.label
                        Text(label)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.primary.opacity(0.9))
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        if acc.isInCooldown() {
                            Text("cooldown")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.amber)
                        } else {
                            Text("\(acc.fiveHourPercent)% 5h")
                                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                    } else {
                        Text("Quotas")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(.secondary)
                        Spacer()
                        Text("Configure")
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(.tertiary)
                    }
                }

                GeometryReader { geo in
                    let fraction = store.activeAccount?.fiveHourFraction ?? 0
                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(VibemuxTheme.subtleFill(for: colorScheme))
                        Capsule()
                            .fill(VibemuxTheme.quotaColor(for: fraction))
                            .frame(width: max(fraction > 0 ? 4 : 0, geo.size.width * fraction))
                    }
                }
                .frame(height: 3)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.75), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var worktreesStripButton: some View {
        let dirty = store.dirtyWorktreeCount
        let disk = store.snapshot?.disk

        return Button {
            store.activeSheet = .worktrees
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 10.5))
                    .foregroundStyle(dirty > 0 ? VibemuxTheme.amber : .secondary)

                Text(dirty > 0 ? "\(dirty) dirty" : "\(store.activeWorktreeCount) clean")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(dirty > 0 ? .primary : .secondary)

                Spacer(minLength: 4)

                if let disk {
                    Text(disk.freeDiskFormatted)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(disk.isLowDisk ? VibemuxTheme.amber : .secondary)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(VibemuxTheme.subtleFill(for: colorScheme).opacity(0.55), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var meshStripButton: some View {
        let pending = store.pendingApprovals.count

        return Button {
            store.activeSheet = .mesh
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "network")
                    .font(.system(size: 10.5))
                    .foregroundStyle(pending > 0 ? VibemuxTheme.amber : .secondary)

                Text("Mesh · \(store.onlineNodeCount)")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(.secondary)

                Spacer(minLength: 4)

                if pending > 0 {
                    Text("\(pending) pending")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(Color.black.opacity(0.88))
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.amber, in: Capsule())
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(
                (pending > 0 ? VibemuxTheme.amber.opacity(0.14) : VibemuxTheme.subtleFill(for: colorScheme).opacity(0.55)),
                in: RoundedRectangle(cornerRadius: 7, style: .continuous)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
