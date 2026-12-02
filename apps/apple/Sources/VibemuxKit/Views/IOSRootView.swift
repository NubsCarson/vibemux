#if os(iOS)
import SwiftUI

public struct IOSRootView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @State private var selectedTab = 0

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        TabView(selection: $selectedTab) {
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

            quotasAndDiskTab
                .tabItem {
                    Label("Quotas & Disk", systemImage: "gauge.with.dots.needle.67percent")
                }
                .tag(2)
        }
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
                        Text("Pair with your Mac daemon or add a project to begin.")
                    } actions: {
                        Button("Pair (#pair=)") {
                            store.activeSheet = .pair
                        }
                        .buttonStyle(.borderedProminent)
                    }
                } else {
                    List {
                        ForEach(store.projects) { project in
                            Section(project.name) {
                                if let root = store.rootSession(for: project) {
                                    NavigationLink {
                                        IOSSessionDetailView(store: store, sessionId: root.id)
                                    } label: {
                                        iosSessionRow(session: root, title: "root", branch: root.branch.isEmpty ? project.defaultBranch : root.branch)
                                    }
                                }
                                ForEach(store.childSessions(for: project.id)) { child in
                                    NavigationLink {
                                        IOSSessionDetailView(store: store, sessionId: child.id)
                                    } label: {
                                        iosSessionRow(
                                            session: child,
                                            title: "↳ \(child.harness.rawValue)",
                                            branch: child.branch.isEmpty ? child.id : child.branch
                                        )
                                    }
                                }
                            }
                        }
                    }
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
                            .frame(width: 8, height: 8)
                        Text(store.connectionState.isOnline ? "Live" : "Offline")
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                    }
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode")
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

    private func iosSessionRow(session: SessionRecord, title: String, branch: String) -> some View {
        let status = store.effectiveStatus(for: session)
        return HStack(spacing: 10) {
            StatusDotView(status: status, size: 7)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(title)
                        .font(.subheadline.weight(.medium))
                    Text(session.harness.rawValue)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                }
                Text(branch)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer()
            Text(status.label)
                .font(.caption2.monospaced())
                .foregroundStyle(VibemuxTheme.statusColor(for: status))
        }
    }

    // MARK: - Tab 2: Approvals & Mesh

    private var approvalsTab: some View {
        NavigationStack {
            List {
                if store.pendingApprovals.isEmpty {
                    Section("Approval Queue") {
                        Label("No pending human approvals", systemImage: "checkmark.shield")
                            .foregroundStyle(.secondary)
                    }
                } else {
                    Section("Pending Approvals (\(store.pendingApprovals.count))") {
                        ForEach(store.pendingApprovals) { task in
                            VStack(alignment: .leading, spacing: 8) {
                                Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                                    .font(.caption.weight(.semibold).monospaced())
                                Text(task.prompt)
                                    .font(.subheadline)
                                HStack(spacing: 12) {
                                    Button("Approve") {
                                        Task { await store.approveBridgeTask(task.id) }
                                    }
                                    .buttonStyle(.borderedProminent)
                                    .tint(VibemuxTheme.emerald)
                                    .controlSize(.small)

                                    Button("Reject") {
                                        Task { await store.rejectBridgeTask(task.id) }
                                    }
                                    .buttonStyle(.bordered)
                                    .tint(VibemuxTheme.rose)
                                    .controlSize(.small)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                    }
                }

                Section("Mesh Nodes (\(store.nodes.count))") {
                    if store.nodes.isEmpty {
                        Text("No mesh nodes registered")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.nodes) { node in
                            HStack {
                                Image(systemName: node.kind.sfSymbol)
                                    .foregroundStyle(node.online ? VibemuxTheme.emerald : .secondary)
                                VStack(alignment: .leading) {
                                    Text(node.name).font(.subheadline.weight(.medium))
                                    Text(node.capabilities.joined(separator: " · "))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Toggle(
                                    "",
                                    isOn: Binding(
                                        get: { node.online },
                                        set: { val in Task { await store.setNodeOnline(node.id, online: val) } }
                                    )
                                )
                                .labelsHidden()
                            }
                        }
                    }
                }
            }
            .refreshable { await store.refreshSnapshot() }
            .navigationTitle("Approvals")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode")
                    }
                }
            }
        }
    }

    // MARK: - Tab 3: Quotas & Disk

    private var quotasAndDiskTab: some View {
        NavigationStack {
            List {
                if let policy = store.snapshot?.quotaPolicy {
                    Section("Quota Policy") {
                        Toggle(
                            "Cross-Provider Failover",
                            isOn: Binding(
                                get: { policy.allowCrossProviderFailover },
                                set: { next in Task { await store.setCrossProviderFailover(next) } }
                            )
                        )
                        if !policy.blockedReason.isEmpty {
                            Text("Blocked: \(policy.blockedReason)")
                                .font(.caption)
                                .foregroundStyle(VibemuxTheme.amber)
                        }
                    }
                }

                Section("Accounts") {
                    if store.accounts.isEmpty {
                        Text("No accounts configured")
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(store.accounts) { acc in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(acc.label.isEmpty ? acc.id : acc.label)
                                        .font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Text("\(acc.fiveHourPercent)% 5h · \(acc.weeklyPercent)% wk")
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                }
                                ProgressView(value: acc.fiveHourFraction)
                                    .tint(VibemuxTheme.quotaColor(for: acc.fiveHourFraction))
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }

                if let disk = store.snapshot?.disk {
                    Section("Disk & Worktrees") {
                        LabeledContent("Free Disk", value: disk.freeDiskFormatted)
                        LabeledContent("Worktrees Used", value: VibemuxFormat.megabytes(disk.totalUsedMb))
                        LabeledContent("Dirty Worktrees", value: "\(store.dirtyWorktreeCount)")
                        Button("Scan Worktrees") {
                            Task { await store.scanWorktrees() }
                        }
                    }
                }
            }
            .refreshable { await store.refreshSnapshot() }
            .navigationTitle("Quotas & Disk")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        store.activeSheet = .pair
                    } label: {
                        Image(systemName: "qrcode")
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
}

private struct IOSSessionDetailView: View {
    @Bindable var store: VibemuxStore
    let sessionId: String
    @State private var showDiffSheet = false

    var body: some View {
        WorkspaceCanvasView(store: store)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showDiffSheet = true
                        Task { await store.loadDiffAndCheckpoints() }
                    } label: {
                        Label("Diff", systemImage: "doc.text.magnifyingglass")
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
