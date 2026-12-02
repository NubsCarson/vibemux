#if os(iOS)
import SwiftUI

public struct IOSRootView: View {
    @Bindable var store: VibemuxStore
    @State private var selectedTab = 0
    @State private var busyWorktreeId: String?

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        ZStack(alignment: .top) {
            tabContent

            if let banner = store.banner {
                iosBannerToast(banner)
                    .padding(.top, 8)
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(30)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: store.banner?.id)
        .sheet(item: $store.activeSheet) { sheet in
            NavigationStack {
                switch sheet {
                case .quotas:
                    QuotasSheetView(store: store)
                case .worktrees:
                    WorktreesSheetView(store: store)
                case .mesh:
                    MeshSheetView(store: store)
                case .pair:
                    PairSheetView(store: store, initialMode: .connect)
                case .settings:
                    SettingsSheetView(store: store)
                case .newProject:
                    NewProjectSheetView(store: store)
                case .spawnSubAgent(let projectId):
                    SpawnSubAgentSheetView(store: store, initialProjectId: projectId)
                }
            }
        }
        .onAppear {
            store.start()
        }
    }

    @ViewBuilder
    private var tabContent: some View {
        let baseTabs = TabView(selection: $selectedTab) {
            sessionsTab
                .tabItem {
                    Label("Sessions", systemImage: "terminal")
                }
                .tag(0)

            approvalsTab
                .tabItem {
                    Label("Approvals", systemImage: "hand.raised")
                }
                .badge(store.pendingApprovals.count)
                .tag(1)

            quotasTab
                .tabItem {
                    Label("Quotas", systemImage: "gauge.with.dots.needle.67percent")
                }
                .tag(2)
        }

        if #available(iOS 26.0, *) {
            baseTabs
                .tabBarMinimizeBehavior(.onScrollDown)
        } else {
            baseTabs
        }
    }

    // MARK: - Tab 1: Sessions

    private var sessionsTab: some View {
        NavigationStack {
            Group {
                if case .offline(let reason) = store.connectionState, store.snapshot == nil {
                    OfflineEmptyStateView(store: store, reason: reason)
                } else if store.projects.isEmpty {
                    ContentUnavailableView {
                        Label("No Projects Yet", systemImage: "terminal")
                    } description: {
                        Text("Pair with your Mac daemon over Wi-Fi or Tailscale, or register a project.")
                    } actions: {
                        Button {
                            store.activeSheet = .pair
                        } label: {
                            Label("Pair with Mac", systemImage: "qrcode.viewfinder")
                        }
                        .vibemuxGlassButtonStyle(prominent: true)
                    }
                } else {
                    List {
                        ForEach(store.projects) { project in
                            Section {
                                if let root = store.rootSession(for: project) {
                                    NavigationLink {
                                        IOSSessionDetailView(
                                            store: store,
                                            sessionId: root.id,
                                            title: project.name,
                                            subtitle: "\(root.harness.displayName) · \(root.branch.isEmpty ? project.defaultBranch : root.branch)"
                                        )
                                    } label: {
                                        iosSessionRow(
                                            session: root,
                                            title: project.name,
                                            subtitle: root.branch.isEmpty ? project.defaultBranch : root.branch,
                                            isChild: false
                                        )
                                    }
                                }

                                ForEach(store.childSessions(for: project.id)) { child in
                                    NavigationLink {
                                        IOSSessionDetailView(
                                            store: store,
                                            sessionId: child.id,
                                            title: child.branch.isEmpty ? child.id : child.branch,
                                            subtitle: "\(project.name) · \(child.harness.displayName)"
                                        )
                                    } label: {
                                        iosSessionRow(
                                            session: child,
                                            title: child.harness.displayName,
                                            subtitle: child.branch.isEmpty ? child.id : child.branch,
                                            isChild: true
                                        )
                                    }
                                }
                            } header: {
                                HStack {
                                    Text(project.name)
                                    Spacer()
                                    Button {
                                        store.activeSheet = .spawnSubAgent(projectId: project.id)
                                    } label: {
                                        Image(systemName: "plus")
                                            .font(.caption.weight(.semibold))
                                    }
                                }
                            }
                        }
                    }
                    .listStyle(.insetGrouped)
                    .refreshable {
                        await store.refreshSnapshot()
                    }
                }
            }
            .navigationTitle("Vibemux")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(store.connectionState.isOnline ? VibemuxTheme.emerald : VibemuxTheme.amber)
                            .frame(width: 7.5, height: 7.5)
                        Text(store.connectionState.isOnline ? "Live" : "Offline")
                            .font(.caption.weight(.medium).monospaced())
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .vibemuxGlassCapsule(interactive: false)
                }

                ToolbarItemGroup(placement: .topBarTrailing) {
                    Menu {
                        Button {
                            store.activeSheet = .newProject
                        } label: {
                            Label("New Project", systemImage: "folder.badge.plus")
                        }
                        Button {
                            store.activeSheet = .spawnSubAgent(projectId: store.selectedProject?.id)
                        } label: {
                            Label("Spawn Sub-Agent", systemImage: "plus.rectangle.on.rectangle")
                        }
                        .disabled(store.projects.isEmpty)
                    } label: {
                        Image(systemName: "plus")
                    }

                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode.viewfinder")
                    }

                    Button {
                        store.activeSheet = .settings
                    } label: {
                        Image(systemName: "gearshape")
                    }
                }
            }
        }
    }

    private func iosSessionRow(
        session: SessionRecord,
        title: String,
        subtitle: String,
        isChild: Bool
    ) -> some View {
        let status = store.effectiveStatus(for: session)
        return HStack(spacing: 10) {
            if isChild {
                Text("↳")
                    .font(.caption.monospaced())
                    .foregroundStyle(.tertiary)
                    .padding(.leading, 4)
            }

            StatusDotView(status: status, size: isChild ? 6 : 7)

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title)
                        .font(.subheadline.weight(isChild ? .medium : .semibold))
                    Text(session.harness.rawValue)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(Color.primary.opacity(0.06), in: Capsule())
                }
                Text(subtitle)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer()

            if !session.queuedPrompts.isEmpty {
                Text("\(session.queuedPrompts.count)")
                    .font(.caption2.weight(.semibold).monospaced())
                    .foregroundStyle(VibemuxTheme.workingBlue)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.workingBlue.opacity(0.14), in: Capsule())
            }

            Text(status.label)
                .font(.caption2.weight(.medium).monospaced())
                .foregroundStyle(VibemuxTheme.statusColor(for: status))
        }
        .padding(.vertical, 2)
    }

    // MARK: - Tab 2: Approvals, Mesh & MCP

    private var approvalsTab: some View {
        NavigationStack {
            List {
                if store.pendingApprovals.isEmpty {
                    Section("Human Approvals") {
                        Label("All caught up — no pending approvals", systemImage: "checkmark.shield")
                            .foregroundStyle(.secondary)
                    }
                } else {
                    Section("Needs Approval (\(store.pendingApprovals.count))") {
                        ForEach(store.pendingApprovals) { task in
                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                                        .font(.caption.weight(.semibold).monospaced())
                                        .foregroundStyle(.secondary)
                                    Spacer()
                                    Text(VibemuxFormat.relativeTime(fromEpochMs: task.createdAt))
                                        .font(.caption2)
                                        .foregroundStyle(.tertiary)
                                }

                                Text(task.prompt)
                                    .font(.body)

                                HStack(spacing: 10) {
                                    Button {
                                        PlatformHaptics.success()
                                        Task { await store.approveBridgeTask(task.id) }
                                    } label: {
                                        Label("Approve", systemImage: "checkmark")
                                            .frame(maxWidth: .infinity)
                                    }
                                    .vibemuxGlassButtonStyle(prominent: true)
                                    .tint(VibemuxTheme.emerald)

                                    Button(role: .destructive) {
                                        PlatformHaptics.warning()
                                        Task { await store.rejectBridgeTask(task.id) }
                                    } label: {
                                        Label("Reject", systemImage: "xmark")
                                            .frame(maxWidth: .infinity)
                                    }
                                    .vibemuxGlassButtonStyle(prominent: false)
                                    .tint(VibemuxTheme.rose)
                                }
                            }
                            .padding(.vertical, 6)
                        }
                    }
                }

                Section("Mesh Nodes (\(store.nodes.count))") {
                    if store.nodes.isEmpty {
                        Text("No remote nodes registered")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.nodes) { node in
                            HStack(spacing: 10) {
                                Image(systemName: node.kind.sfSymbol)
                                    .foregroundStyle(node.online ? VibemuxTheme.emerald : .secondary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(node.name)
                                        .font(.subheadline.weight(.medium))
                                    Text(node.capabilities.joined(separator: " · "))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Toggle(
                                    "",
                                    isOn: Binding(
                                        get: { node.online },
                                        set: { val in
                                            PlatformHaptics.lightImpact()
                                            Task { await store.setNodeOnline(node.id, online: val) }
                                        }
                                    )
                                )
                                .labelsHidden()
                            }
                        }
                    }
                }

                if !store.mcpAttachments.isEmpty {
                    Section("MCP Servers (\(store.mcpAttachments.count))") {
                        ForEach(store.mcpAttachments) { mcp in
                            let tint = VibemuxTheme.mcpColor(for: mcp.kind)
                            HStack(spacing: 10) {
                                Image(systemName: mcp.kind.sfSymbol)
                                    .foregroundStyle(tint)
                                    .frame(width: 24)
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 6) {
                                        Text(mcp.name.isEmpty ? mcp.kind.displayName : mcp.name)
                                            .font(.subheadline.weight(.medium))
                                        Text(mcp.kind.rawValue)
                                            .font(.caption2.weight(.semibold).monospaced())
                                            .foregroundStyle(tint)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 1.5)
                                            .background(tint.opacity(0.14), in: Capsule())
                                    }
                                    Text(mcp.commandOrUrl)
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                            }
                        }
                    }
                }
            }
            .listStyle(.insetGrouped)
            .refreshable { await store.refreshSnapshot() }
            .navigationTitle("Approvals")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        store.activeSheet = .mesh
                    } label: {
                        Image(systemName: "plus")
                    }
                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode.viewfinder")
                    }
                }
            }
        }
    }

    // MARK: - Tab 3: Quotas & Worktrees

    private var quotasTab: some View {
        NavigationStack {
            List {
                if let policy = store.snapshot?.quotaPolicy {
                    Section("Failover Policy") {
                        Toggle(
                            "Cross-Provider Failover",
                            isOn: Binding(
                                get: { policy.allowCrossProviderFailover },
                                set: { next in
                                    PlatformHaptics.lightImpact()
                                    Task { await store.setCrossProviderFailover(next) }
                                }
                            )
                        )
                        if !policy.blockedReason.isEmpty {
                            Label(policy.blockedReason, systemImage: "exclamationmark.triangle.fill")
                                .font(.caption)
                                .foregroundStyle(VibemuxTheme.amber)
                        }
                    }
                }

                Section("CLI Accounts (\(store.accounts.count))") {
                    if store.accounts.isEmpty {
                        Text("No quota profiles configured")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.accounts) { acc in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(acc.label.isEmpty ? acc.id : acc.label)
                                        .font(.subheadline.weight(.semibold))
                                    Text(acc.provider.cliLabel)
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Color.primary.opacity(0.06), in: Capsule())
                                    Spacer()
                                    if acc.isInCooldown() {
                                        Text("Cooldown \(acc.remainingCooldownSeconds())s")
                                            .font(.caption.weight(.medium).monospaced())
                                            .foregroundStyle(VibemuxTheme.amber)
                                    } else {
                                        Text("\(acc.fiveHourPercent)% 5h")
                                            .font(.caption.monospaced())
                                            .foregroundStyle(.secondary)
                                    }
                                }

                                ProgressView(value: acc.fiveHourFraction)
                                    .tint(VibemuxTheme.quotaColor(for: acc.fiveHourFraction))

                                HStack {
                                    Text("Weekly: \(acc.weeklyPercent)%")
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.tertiary)
                                    Spacer()
                                    if !acc.isInCooldown() {
                                        Button("Rate-Limit 60s") {
                                            PlatformHaptics.warning()
                                            Task { await store.markAccountRateLimited(acc.id, cooldownSeconds: 60) }
                                        }
                                        .font(.caption.weight(.medium))
                                    }
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }

                if let disk = store.snapshot?.disk {
                    Section("Disk Budget") {
                        LabeledContent("Free Disk", value: disk.freeDiskFormatted)
                        LabeledContent("Worktrees Used", value: VibemuxFormat.megabytes(disk.totalUsedMb))
                        LabeledContent("Dirty Worktrees", value: "\(store.dirtyWorktreeCount)")
                    }
                }

                Section {
                    if store.worktrees.isEmpty {
                        Text("No worktrees tracked")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.worktrees) { wt in
                            VStack(alignment: .leading, spacing: 8) {
                                HStack {
                                    Text(wt.branch)
                                        .font(.subheadline.weight(.semibold).monospaced())
                                    Spacer()
                                    Text(wt.status.displayName)
                                        .font(.caption2.weight(.semibold).monospaced())
                                        .foregroundStyle(VibemuxTheme.worktreeColor(for: wt.status))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(VibemuxTheme.worktreeColor(for: wt.status).opacity(0.14), in: Capsule())
                                }

                                HStack(spacing: 8) {
                                    Text(VibemuxFormat.megabytes(wt.sizeMb))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                    if wt.unpushedCommits > 0 {
                                        Text("\(wt.unpushedCommits) unpushed")
                                            .font(.caption.monospaced())
                                            .foregroundStyle(VibemuxTheme.amber)
                                    }
                                    Spacer()
                                    if !wt.pruned {
                                        Button("Verify") {
                                            PlatformHaptics.lightImpact()
                                            Task {
                                                busyWorktreeId = wt.id
                                                _ = await store.verifyWorktree(wt.id, target: .quick)
                                                busyWorktreeId = nil
                                            }
                                        }
                                        .font(.caption.weight(.medium))
                                        .disabled(busyWorktreeId == wt.id)

                                        Button("Backup") {
                                            PlatformHaptics.lightImpact()
                                            Task {
                                                busyWorktreeId = wt.id
                                                await store.backupWorktree(wt.id)
                                                busyWorktreeId = nil
                                            }
                                        }
                                        .font(.caption.weight(.medium))
                                        .disabled(busyWorktreeId == wt.id)
                                    }
                                }
                            }
                            .padding(.vertical, 3)
                        }
                    }

                    Button {
                        PlatformHaptics.lightImpact()
                        Task { await store.scanWorktrees() }
                    } label: {
                        Label("Scan Worktrees", systemImage: "arrow.triangle.2.circlepath")
                    }
                } header: {
                    Text("Worktrees (\(store.activeWorktreeCount))")
                }
            }
            .listStyle(.insetGrouped)
            .refreshable { await store.refreshSnapshot() }
            .navigationTitle("Quotas")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode.viewfinder")
                    }
                    Button {
                        store.activeSheet = .settings
                    } label: {
                        Image(systemName: "gearshape")
                    }
                }
            }
        }
    }

    private func iosBannerToast(_ banner: VibemuxBanner) -> some View {
        let accent: Color = switch banner.kind {
        case .info: VibemuxTheme.workingBlue
        case .success: VibemuxTheme.emerald
        case .warning: VibemuxTheme.amber
        case .error: VibemuxTheme.rose
        }
        let icon: String = switch banner.kind {
        case .info: "info.circle.fill"
        case .success: "checkmark.circle.fill"
        case .warning: "exclamationmark.triangle.fill"
        case .error: "xmark.octagon.fill"
        }

        return HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.subheadline)
                .foregroundStyle(accent)
            Text(banner.message)
                .font(.footnote.weight(.medium))
                .lineLimit(2)
            Spacer(minLength: 4)
            Button {
                withAnimation { store.banner = nil }
            } label: {
                Image(systemName: "xmark")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .vibemuxGlassCapsule(interactive: false)
        .shadow(color: .black.opacity(0.18), radius: 14, y: 5)
    }
}

private struct IOSSessionDetailView: View {
    @Bindable var store: VibemuxStore
    let sessionId: String
    let title: String
    let subtitle: String
    @State private var showDiffSheet = false

    var body: some View {
        WorkspaceCanvasView(store: store, showInlineHeader: false)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text(title)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                        Text(subtitle)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        PlatformHaptics.lightImpact()
                        withAnimation(.easeInOut(duration: 0.16)) {
                            store.terminalMode = store.terminalMode == .clean ? .raw : .clean
                        }
                    } label: {
                        Text(store.terminalMode.rawValue)
                            .font(.caption.weight(.semibold))
                    }

                    Button {
                        PlatformHaptics.lightImpact()
                        showDiffSheet = true
                        Task { await store.loadDiffAndCheckpoints() }
                    } label: {
                        Image(systemName: "doc.text.magnifyingglass")
                    }

                    Menu {
                        Button {
                            Task { await store.sendKey(.enter) }
                        } label: {
                            Label("Send Enter", systemImage: "return")
                        }
                        Button {
                            Task { await store.sendKey(.ctrlC) }
                        } label: {
                            Label("Send Ctrl-C", systemImage: "stop.circle")
                        }
                        Button {
                            Task { await store.sendKey(.escape) }
                        } label: {
                            Label("Send Escape", systemImage: "escape")
                        }
                        Divider()
                        Button(role: .destructive) {
                            Task { await store.stopSession(sessionId) }
                        } label: {
                            Label("Stop Session", systemImage: "power")
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                }
            }
            .sheet(isPresented: $showDiffSheet) {
                NavigationStack {
                    DiffInspectorView(store: store)
                        .navigationTitle("Diff & Checkpoints")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar {
                            ToolbarItem(placement: .topBarTrailing) {
                                Button("Done") { showDiffSheet = false }
                            }
                        }
                }
            }
            .onAppear {
                store.selectSession(sessionId)
            }
    }
}
#endif
