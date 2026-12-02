#if os(macOS)
import SwiftUI

public struct SidebarView: View {
    private enum FooterRow: Hashable {
        case quotas
        case worktrees
        case mesh
    }

    @Bindable var store: VibemuxStore
    @State private var hoveredRow: FooterRow?
    @State private var showQuotasPopover = false
    @State private var showWorktreesPopover = false
    @State private var showMeshPopover = false

    public init(store: VibemuxStore) {
        self.store = store
    }

    private var selectionBinding: Binding<String?> {
        Binding(
            get: { store.selectedSessionId },
            set: { newId in
                if let newId {
                    store.selectSession(newId)
                }
            }
        )
    }

    public var body: some View {
        List(selection: selectionBinding) {
            if store.projects.isEmpty {
                emptyProjectsRow
            } else {
                ForEach(store.projects) { project in
                    projectSection(project)
                }
            }

            let archivedCount = store.sessions.filter(\.archived).count
            if archivedCount > 0 {
                Section {
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            store.showArchivedSessions.toggle()
                        }
                    } label: {
                        Label(
                            store.showArchivedSessions ? "Hide archived" : "Show \(archivedCount) archived",
                            systemImage: store.showArchivedSessions ? "eye.slash" : "archivebox"
                        )
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            whisperQuietFooter
        }
    }

    // MARK: - Project & Sub-Agent Tree

    @ViewBuilder
    private func projectSection(_ project: ProjectRecord) -> some View {
        let root = store.rootSession(for: project)
        let children = store.childSessions(for: project.id)

        Section {
            if let root {
                projectRootRow(project: project, root: root)
                    .tag(root.id)
                    .contextMenu {
                        Button("Spawn Sub-Agent…") {
                            store.activeSheet = .spawnSubAgent(projectId: project.id)
                        }
                        Button("Open Diff Inspector") {
                            store.selectSession(root.id)
                            if !store.showDiffInspector { store.toggleDiffInspector() }
                        }
                        Divider()
                        Button("Stop Root Session") {
                            Task { await store.stopSession(root.id) }
                        }
                    }
            } else {
                HStack(spacing: 7) {
                    Circle()
                        .fill(VibemuxTheme.slate.opacity(0.45))
                        .frame(width: 6, height: 6)
                    Text(project.name)
                        .font(.system(size: 13, weight: .medium))
                        .lineLimit(1)
                    Spacer()
                    Text(project.defaultBranch)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.tertiary)
                }
                .contextMenu {
                    Button("Spawn Sub-Agent…") {
                        store.activeSheet = .spawnSubAgent(projectId: project.id)
                    }
                }
            }

            ForEach(children) { child in
                childSessionRow(child)
                    .tag(child.id)
                    .contextMenu {
                        Button("Send Ctrl-C") {
                            store.selectSession(child.id)
                            Task { await store.sendKey(.ctrlC) }
                        }
                        Button("Stop Session") {
                            Task { await store.stopSession(child.id) }
                        }
                        Divider()
                        if child.archived {
                            Button("Reopen Session") {
                                Task { await store.reopenSession(child.id) }
                            }
                        } else {
                            Button("Archive Session") {
                                Task { await store.archiveSession(child.id) }
                            }
                        }
                    }
            }
        }
    }

    private func projectRootRow(project: ProjectRecord, root: SessionRecord) -> some View {
        let status = store.effectiveStatus(for: root)
        let branch = root.branch.isEmpty ? project.defaultBranch : root.branch

        return HStack(spacing: 7) {
            StatusDotView(status: status, size: 6)

            Text(project.name)
                .font(.system(size: 13, weight: .medium))
                .lineLimit(1)
                .truncationMode(.tail)
                .layoutPriority(1)

            Spacer(minLength: 4)

            if !root.queuedPrompts.isEmpty {
                Text("\(root.queuedPrompts.count)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.workingBlue)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(VibemuxTheme.workingBlue.opacity(0.14), in: Capsule())
                    .fixedSize()
            }

            Text(branch)
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
        }
        .padding(.vertical, 1.5)
    }

    private func childSessionRow(_ session: SessionRecord) -> some View {
        let status = store.effectiveStatus(for: session)
        let label = session.branch.isEmpty ? session.id : session.branch

        return HStack(spacing: 6) {
            Text("↳")
                .font(.system(size: 10.5, design: .monospaced))
                .foregroundStyle(.quaternary)

            StatusDotView(status: status, size: 5)

            Text(session.harness.rawValue)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(session.archived ? .tertiary : .secondary)
                .lineLimit(1)
                .fixedSize()

            Text("·")
                .font(.system(size: 11))
                .foregroundStyle(.quaternary)

            Text(label)
                .font(.system(size: 11, design: .monospaced))
                .foregroundStyle(session.archived ? .tertiary : .primary)
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 2)

            if !session.queuedPrompts.isEmpty {
                Text("\(session.queuedPrompts.count)")
                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.workingBlue)
                    .fixedSize()
            }
        }
        .padding(.leading, 10)
        .opacity(session.archived ? 0.58 : 1.0)
    }

    private var emptyProjectsRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(store.connectionState.isOnline ? "No projects yet" : "Daemon offline")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(.secondary)
            if store.connectionState.isOnline {
                Button {
                    store.activeSheet = .newProject
                } label: {
                    Label("Add Project", systemImage: "folder.badge.plus")
                        .font(.system(size: 11.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(.vertical, 10)
        .listRowSeparator(.hidden)
    }

    // MARK: - Whisper-Quiet Native Sidebar Footer (Zero Bordered Card Soup)

    private var whisperQuietFooter: some View {
        VStack(spacing: 0) {
            Divider().opacity(0.35)

            VStack(spacing: 1) {
                quotaFooterRow
                worktreesFooterRow
                meshFooterRow
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)

            Divider().opacity(0.22)

            HStack(spacing: 8) {
                HStack(spacing: 6) {
                    Circle()
                        .fill(connectionDotColor)
                        .frame(width: 6, height: 6)
                    Text(connectionFooterLabel)
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }

                Spacer(minLength: 4)

                Button {
                    store.activeSheet = .newProject
                } label: {
                    Image(systemName: "plus")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("New Project (⌘N)")

                Button {
                    store.activeSheet = .settings
                } label: {
                    Image(systemName: "gearshape")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 22, height: 22)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Connection Settings (⌘,)")
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
        }
    }

    private var quotaFooterRow: some View {
        let account = store.activeAccount
        let fraction = account?.fiveHourFraction ?? 0
        let inCooldown = account?.isInCooldown() ?? false

        return Button {
            showQuotasPopover.toggle()
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 7) {
                    Image(systemName: "gauge.with.dots.needle.67percent")
                        .font(.system(size: 11))
                        .foregroundStyle(.secondary)
                        .frame(width: 14)

                    Text(account.map { $0.label.isEmpty ? $0.provider.cliLabel : $0.label } ?? "Quotas")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.primary.opacity(0.88))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Spacer(minLength: 4)

                    if let account {
                        if inCooldown {
                            Text("cooldown")
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.amber)
                                .fixedSize()
                        } else {
                            Text("\(account.fiveHourPercent)%")
                                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .fixedSize()
                        }
                    } else {
                        Text("—")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .fixedSize()
                    }
                }

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule()
                            .fill(Color.primary.opacity(0.08))
                        Capsule()
                            .fill(inCooldown ? VibemuxTheme.amber : VibemuxTheme.quotaColor(for: fraction))
                            .frame(width: max(fraction > 0 ? 3 : 0, geo.size.width * fraction))
                    }
                }
                .frame(height: 2.5)
                .padding(.leading, 21)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5.5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .quotas ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .quotas : (hoveredRow == .quotas ? nil : hoveredRow) }
        .popover(isPresented: $showQuotasPopover, arrowEdge: .trailing) {
            QuotasSheetView(store: store, isPopover: true)
        }
    }

    private var worktreesFooterRow: some View {
        let dirty = store.dirtyWorktreeCount
        let disk = store.snapshot?.disk

        return Button {
            showWorktreesPopover.toggle()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "arrow.triangle.branch")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .frame(width: 14)

                Text(dirty > 0 ? "\(dirty) dirty" : "\(store.activeWorktreeCount) worktrees")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.primary.opacity(0.84))
                    .lineLimit(1)

                if dirty > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 4)

                if let disk {
                    Text(disk.freeDiskFormatted)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(disk.isLowDisk ? VibemuxTheme.amber : .secondary)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .worktrees ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .worktrees : (hoveredRow == .worktrees ? nil : hoveredRow) }
        .popover(isPresented: $showWorktreesPopover, arrowEdge: .trailing) {
            WorktreesSheetView(store: store, isPopover: true)
        }
    }

    private var meshFooterRow: some View {
        let pending = store.pendingApprovals.count

        return Button {
            showMeshPopover.toggle()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: "network")
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .frame(width: 14)

                Text("Mesh · \(store.onlineNodeCount)")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(.primary.opacity(0.84))
                    .lineLimit(1)

                if pending > 0 {
                    Circle()
                        .fill(VibemuxTheme.amber)
                        .frame(width: 5.5, height: 5.5)
                }

                Spacer(minLength: 4)

                if pending > 0 {
                    Text("\(pending)")
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.amber)
                        .fixedSize()
                } else if !store.mcpAttachments.isEmpty {
                    Text("\(store.mcpAttachments.count) MCP")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .fixedSize()
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(hoveredRow == .mesh ? Color.primary.opacity(0.06) : .clear)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { isHovered in hoveredRow = isHovered ? .mesh : (hoveredRow == .mesh ? nil : hoveredRow) }
        .popover(isPresented: $showMeshPopover, arrowEdge: .trailing) {
            MeshSheetView(store: store, isPopover: true)
        }
    }

    private var connectionDotColor: Color {
        switch store.connectionState {
        case .connected: VibemuxTheme.emerald
        case .connecting, .reconnecting: VibemuxTheme.amber
        case .offline: VibemuxTheme.rose
        }
    }

    private var connectionFooterLabel: String {
        switch store.connectionState {
        case .connected:
            if let v = store.snapshot?.version {
                return "v\(v)"
            }
            return "Connected"
        case .connecting:
            return "Connecting…"
        case .reconnecting:
            return "Reconnecting…"
        case .offline:
            return "Offline"
        }
    }
}
#endif
