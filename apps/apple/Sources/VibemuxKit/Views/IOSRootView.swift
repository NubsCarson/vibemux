#if os(iOS)
import SwiftUI

public struct IOSRootView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var selectedTab = 0
    @State private var busyWorktreeId: String?
    @State private var showOnboardingQRScanner = false
    @State private var navPath = NavigationPath()

    private struct SessionRoute: Hashable {
        let sessionId: String
        let title: String
        let subtitle: String
    }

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
        .preferredColorScheme(store.appAppearance.colorScheme)
        .sheet(item: $store.activeSheet) { sheet in
            NavigationStack {
                switch sheet {
                case .quotas:
                    QuotasSheetView(store: store)
                case .accountReauth(let accountId):
                    AccountReauthSheetView(store: store, accountId: accountId)
                case .worktrees:
                    WorktreesSheetView(store: store)
                case .mesh:
                    MeshSheetView(store: store) { openedSession in
                        let projName = store.projects.first(where: { $0.id == openedSession.projectId })?.name ?? openedSession.projectId
                        selectedTab = 0
                        navPath.append(SessionRoute(
                            sessionId: openedSession.id,
                            title: projName,
                            subtitle: openedSession.branch.isEmpty ? "ssh" : openedSession.branch
                        ))
                    }
                case .pair:
                    PairSheetView(store: store, initialMode: .connect)
                case .settings:
                    SettingsSheetView(store: store)
                case .newProject:
                    NewProjectSheetView(store: store)
                case .spawnSubAgent(let projectId):
                    SpawnSubAgentSheetView(store: store, initialProjectId: projectId)
                case .newAntigravityChat:
                    NewAntigravityChatSheetView(store: store)
                case .windowGlass:
                    WindowGlassViewerView(store: store)
                }
            }
        }
        .sheet(isPresented: $store.showWebPreview) {
            WebPreviewPaneView(store: store, isSheet: true)
        }
        .sheet(isPresented: $showOnboardingQRScanner) {
            IOSQRScannerView { scanned in
                Task {
                    _ = await store.redeemPairingLink(scanned, deviceLabel: "vibemux-ios")
                }
            }
        }
        .onAppear {
            store.start()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                store.handleAppDidBecomeActive()
            } else if phase == .background || phase == .inactive {
                store.handleAppDidEnterBackgroundOrInactive()
            }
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

            automationsTab
                .tabItem {
                    Label("Automations", systemImage: "calendar.badge.clock")
                }
                .tag(3)
        }

        if #available(iOS 26.0, *) {
            baseTabs
                .tabBarMinimizeBehavior(.onScrollDown)
        } else {
            baseTabs
        }
    }

    // MARK: - Tab 1: Sessions & Recent Chats

    private var sessionsTab: some View {
        NavigationStack(path: $navPath) {
            Group {
                if store.isUnpairedMobileClient {
                    unpairedOnboardingView
                } else if case .offline(let reason) = store.connectionState, store.snapshot == nil {
                    OfflineEmptyStateView(store: store, reason: reason)
                } else if store.projects.isEmpty && store.discoveredChats.isEmpty && store.coordinatorSession == nil && !store.connectionState.isOnline {
                    ContentUnavailableView {
                        Label("No Workspaces Yet", systemImage: "terminal")
                    } description: {
                        Text("Pair with your Mac daemon over Wi-Fi or Tailscale, or register a workspace.")
                    } actions: {
                        Button {
                            store.openPairSheet()
                        } label: {
                            Label("Pair with Mac", systemImage: "qrcode.viewfinder")
                        }
                        .vibemuxGlassButtonStyle(prominent: true)
                    }
                } else {
                    List {
                        // Section 0: Pinned Top-Level Vibe Coordinator Liquid Glass Card
                        Section {
                            NavigationLink(
                                value: SessionRoute(
                                    sessionId: SessionRecord.coordinatorSessionId,
                                    title: "Vibe Coordinator",
                                    subtitle: store.coordinatorBrainBadge
                                )
                            ) {
                                iosCoordinatorPinnedCard
                            }
                            .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                            .listRowBackground(Color.clear)
                        }

                        // Section 1: Real Local Recent Chats (Antigravity, Claude Code, Codex)
                        if !store.discoveredChats.isEmpty {
                            Section {
                                ForEach(store.discoveredChats.prefix(15), id: \.compositeId) { chat in
                                    NavigationLink {
                                        DiscoveredChatView(store: store, chat: chat) { liveSession in
                                            let title = store.displayTitle(for: liveSession)
                                            let subtitle = liveSession.isCoordinator
                                                ? store.coordinatorBrainBadge
                                                : (liveSession.branch.isEmpty ? liveSession.harness.displayName : liveSession.branch)
                                            navPath.append(SessionRoute(
                                                sessionId: liveSession.id,
                                                title: title,
                                                subtitle: subtitle
                                            ))
                                        }
                                        .toolbar(.hidden, for: .tabBar)
                                        .navigationTitle(chat.source.displayName)
                                        .navigationBarTitleDisplayMode(.inline)
                                    } label: {
                                        iosDiscoveredChatRow(chat)
                                    }
                                }
                            } header: {
                                HStack {
                                    Text("Recent Chats")
                                    Spacer()
                                    if store.isLoadingDiscoveredChats {
                                        ProgressView().controlSize(.mini)
                                    } else if store.connectionState.isOnline {
                                        Button {
                                            PlatformHaptics.lightImpact()
                                            store.activeSheet = .newAntigravityChat
                                        } label: {
                                            Label("New", systemImage: "sparkles")
                                                .font(.caption.weight(.semibold))
                                                .foregroundStyle(.secondary)
                                        }
                                        .textCase(nil)
                                    }
                                }
                            }
                        }

                        // Section 2: Git Workspaces (clean folder/terminal icon + repo name + branch ONLY)
                        if !store.projects.isEmpty {
                            Section("Workspaces") {
                                ForEach(store.projects) { project in
                                    if let root = store.rootSession(for: project) {
                                        let branch = root.branch.isEmpty ? project.defaultBranch : root.branch
                                        NavigationLink(
                                            value: SessionRoute(
                                                sessionId: root.id,
                                                title: project.name,
                                                subtitle: branch
                                            )
                                        ) {
                                            iosWorkspaceRow(
                                                session: root,
                                                name: project.name,
                                                branch: branch
                                            )
                                        }
                                    }

                                    ForEach(store.childSessions(for: project.id)) { child in
                                        let branch = child.branch.isEmpty ? child.id : child.branch
                                        NavigationLink(
                                            value: SessionRoute(
                                                sessionId: child.id,
                                                title: branch,
                                                subtitle: project.name
                                            )
                                        ) {
                                            iosChildSessionRow(
                                                session: child,
                                                label: branch
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .listStyle(.insetGrouped)
                    .refreshable {
                        await store.refreshSnapshot()
                        await store.refreshDiscoveredChats()
                    }
                }
            }
            .navigationDestination(for: SessionRoute.self) { route in
                IOSSessionDetailView(
                    store: store,
                    sessionId: route.sessionId,
                    title: route.title,
                    subtitle: route.subtitle
                )
            }
            .navigationTitle("Vibemux")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(
                                store.isUnpairedMobileClient
                                    ? VibemuxTheme.cyan
                                    : (store.connectionState.isOnline ? VibemuxTheme.emerald : VibemuxTheme.amber)
                            )
                            .frame(width: 7.5, height: 7.5)
                        Text(
                            store.isUnpairedMobileClient
                                ? "Ready to Pair"
                                : (store.connectionState.isOnline ? "Live" : "Offline")
                        )
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    }
                    .fixedSize()
                }

                ToolbarItemGroup(placement: .topBarTrailing) {
                    if !store.isUnpairedMobileClient {
                        Button {
                            PlatformHaptics.lightImpact()
                            store.activeSheet = .windowGlass
                        } label: {
                            Image(systemName: "macwindow.on.rectangle")
                        }
                        .accessibilityLabel("Window Glass")
                        .accessibilityIdentifier("glass.openButton")

                        Menu {
                            Button {
                                store.activeSheet = .newAntigravityChat
                            } label: {
                                Label("New Antigravity Chat", systemImage: "sparkles")
                            }
                            Button {
                                store.activeSheet = .newProject
                            } label: {
                                Label("New Workspace", systemImage: "folder.badge.plus")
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
                    }

                    Button {
                        store.openPairSheet()
                    } label: {
                        Image(systemName: "qrcode.viewfinder")
                    }

                    Button {
                        store.activeSheet = .settings
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Settings")
                    .accessibilityIdentifier("workspace.settings")
                }
            }
        }
    }

    // MARK: - Clean Unpaired iPhone Onboarding (Bonjour + Scan QR + Paste Link — ZERO 127.0.0.1 offline error!)

    private var unpairedOnboardingView: some View {
        ScrollView {
            VStack(spacing: 24) {
                VStack(spacing: 12) {
                    ZStack {
                        Circle()
                            .fill(
                                RadialGradient(
                                    colors: [VibemuxTheme.cyan.opacity(0.28), VibemuxTheme.emerald.opacity(0.08), .clear],
                                    center: .center,
                                    startRadius: 6,
                                    endRadius: 52
                                )
                            )
                            .frame(width: 100, height: 100)

                        Image(systemName: "laptopcomputer.and.iphone")
                            .font(.system(size: 32, weight: .light))
                            .foregroundStyle(VibemuxTheme.cyan)
                            .frame(width: 72, height: 72)
                            .vibemuxGlassCircle(interactive: false)
                    }

                    Text("Connect to Your Mac")
                        .font(.title2.weight(.bold))

                    Text("Pair with Vibemux on your Mac over Wi-Fi or Tailscale to browse your real chats, workspaces, SSH machines, and live voice.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 12)
                }
                .padding(.top, 16)

                if let statusMsg = store.pairingStatusMessage {
                    HStack(spacing: 10) {
                        ProgressView()
                            .controlSize(.small)
                        Text(statusMsg)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.primary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)
                }

                // Nearby Bonjour Macs (_vibemux._tcp)
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) {
                        Text("NEARBY MACS ON WI-FI")
                            .font(.caption2.weight(.semibold))
                            .tracking(0.6)
                            .foregroundStyle(.secondary)
                        Spacer()
                        if store.bonjour.isBrowsing {
                            ProgressView()
                                .controlSize(.mini)
                        }
                    }

                    if store.bonjour.discoveredMacs.isEmpty {
                        HStack(spacing: 10) {
                            Image(systemName: "wifi")
                                .font(.subheadline)
                                .foregroundStyle(VibemuxTheme.cyan)
                            Text("Searching your Wi-Fi for Macs running Vibemux…")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                            Spacer()
                        }
                        .padding(14)
                        .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)
                    } else {
                        VStack(spacing: 8) {
                            ForEach(store.bonjour.discoveredMacs) { mac in
                                Button {
                                    PlatformHaptics.lightImpact()
                                    store.openPairSheet(
                                        prefilledBaseURL: mac.baseURL,
                                        macName: mac.displayName
                                    )
                                } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: "laptopcomputer")
                                            .font(.title3)
                                            .foregroundStyle(VibemuxTheme.emerald)
                                            .frame(width: 34, height: 34)
                                            .background(VibemuxTheme.emerald.opacity(0.14), in: Circle())

                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(mac.displayName)
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                            Text(mac.baseURL ?? "Resolving local network address…")
                                                .font(.caption.monospaced())
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }

                                        Spacer()

                                        Image(systemName: "chevron.right")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(.tertiary)
                                    }
                                    .padding(14)
                                    .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme, interactive: true)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                // Primary Pairing CTAs (iCloud Keychain shown ONLY when signed with shared access group & valid record exists)
                LiquidGlassGroup(spacing: 12) {
                    VStack(spacing: 12) {
                        if let pending = store.activePendingBootstrapEnrollment {
                            VStack(alignment: .leading, spacing: 8) {
                                HStack(spacing: 8) {
                                    ProgressView().controlSize(.small)
                                    Text("Waiting for Mac Approval…")
                                        .font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Button("Cancel") {
                                        store.cancelPendingBootstrapEnrollment()
                                    }
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(.secondary)
                                }
                                HStack {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Confirm this 6-digit code in Vibemux Settings on your Mac:")
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                        Text("Key: \(pending.deviceKeyFingerprint)")
                                            .font(.caption2.monospaced())
                                            .foregroundStyle(.tertiary)
                                    }
                                    Spacer()
                                    Text(pending.approvalCode)
                                        .font(.title2.weight(.bold).monospaced())
                                        .foregroundStyle(VibemuxTheme.emerald)
                                }
                            }
                            .padding(14)
                            .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme)
                        } else if store.cloudPairingCapability.isReady, let synced = store.syncedBootstrapRecord {
                            Button {
                                PlatformHaptics.lightImpact()
                                Task {
                                    _ = await store.redeemBootstrap(deviceLabel: store.clientLabel)
                                }
                            } label: {
                                Label(
                                    store.isRedeemingCloudBootstrap
                                        ? "Requesting Mac Approval…"
                                        : "Connect via iCloud Keychain (\(synced.hostName))",
                                    systemImage: "key.icloud"
                                )
                                .font(.headline)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                            }
                            .vibemuxGlassButtonStyle(prominent: true)
                            .disabled(store.isRedeemingCloudBootstrap)
                        }

                        Button {
                            PlatformHaptics.lightImpact()
                            showOnboardingQRScanner = true
                        } label: {
                            Label("Scan Mac QR", systemImage: "qrcode.viewfinder")
                                .font(.headline)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                        }
                        .vibemuxGlassButtonStyle(prominent: true)

                        Button {
                            PlatformHaptics.lightImpact()
                            if let clip = PlatformClipboard.read(),
                               (try? PairingFragmentPayload.decode(from: clip)) != nil
                            {
                                Task {
                                    _ = await store.redeemPairingLink(clip, deviceLabel: "vibemux-ios")
                                }
                            } else {
                                store.openPairSheet()
                            }
                        } label: {
                            Label("Paste Pairing Link", systemImage: "doc.on.clipboard")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 5)
                        }
                        .vibemuxGlassButtonStyle(prominent: false)
                    }
                }

                Button("Manual Daemon URL & Token") {
                    store.activeSheet = .settings
                }
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.top, 4)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 32)
        }
        .onAppear {
            store.refreshCloudPairingCapability()
            store.bonjour.start()
        }
    }

    private var iosCoordinatorPinnedCard: some View {
        let status = store.coordinatorSession.map { store.effectiveStatus(for: $0) } ?? .idle
        let ctx = store.coordinatorContextSummary
        let subtitle: String = {
            var parts = [
                store.coordinatorBrainBadge,
                "\(ctx.projects) repo\(ctx.projects == 1 ? "" : "s")",
                "\(ctx.onlineNodes) online",
            ]
            if ctx.sshHosts > 0 {
                parts.append("\(ctx.sshHosts) SSH")
            }
            parts.append(ctx.posture.displayName)
            return parts.joined(separator: " · ")
        }()

        return HStack(spacing: 12) {
            ZStack {
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                    .frame(width: 40, height: 40)
                RoundedRectangle(cornerRadius: 11, style: .continuous)
                    .strokeBorder(VibemuxTheme.specularBorder(for: colorScheme), lineWidth: 1)
                    .frame(width: 40, height: 40)
                Image(systemName: "sparkles")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            }

            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text("Vibe Coordinator")
                        .font(.headline)
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                    StatusDotView(status: status, size: 6)
                }

                Text(subtitle)
                    .font(.caption.monospaced())
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.tail)
            }

            Spacer(minLength: 4)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .vibemuxSmokedGlassSurface(cornerRadius: 16, colorScheme: colorScheme, interactive: true)
    }

    private func iosDiscoveredChatRow(_ chat: DiscoveredChatSummary) -> some View {
        let isLive = ChatMarkdownParser.isRecentlyActive(updatedAtMs: chat.updatedAt, runState: chat.runState)

        return HStack(alignment: .center, spacing: 11) {
            ZStack {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(VibemuxTheme.subtleFill(for: colorScheme))
                    .frame(width: 28, height: 28)
                Image(systemName: chat.source.sfSymbol)
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(chat.cleanTitle)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Spacer(minLength: 4)
                    if isLive {
                        Circle()
                            .fill(VibemuxTheme.emerald)
                            .frame(width: 6, height: 6)
                    }
                    Text(VibemuxFormat.relativeTime(fromEpochMs: chat.updatedAt))
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .fixedSize()
                }

                HStack(spacing: 5) {
                    Text(chat.source.displayName)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.secondary)
                    if let project = chat.subtitleLabel {
                        Text("·")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                        Text(project)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
            }
        }
        .padding(.vertical, 2)
    }

    private func iosWorkspaceRow(
        session: SessionRecord,
        name: String,
        branch: String
    ) -> some View {
        let status = store.effectiveStatus(for: session)

        return HStack(spacing: 11) {
            Image(systemName: status == .working ? "terminal.fill" : "folder")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(status == .working || status == .blocked ? VibemuxTheme.statusColor(for: status) : .secondary)
                .frame(width: 24)

            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .truncationMode(.tail)
                Text(branch)
                    .font(.caption.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }

            Spacer(minLength: 4)

            if !session.queuedPrompts.isEmpty {
                Text("\(session.queuedPrompts.count)")
                    .font(.caption2.weight(.semibold).monospaced())
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())
                    .fixedSize()
            }

            if status == .working || status == .blocked {
                StatusDotView(status: status, size: 6.5)
            }
        }
        .padding(.vertical, 2)
    }

    private func iosChildSessionRow(
        session: SessionRecord,
        label: String
    ) -> some View {
        let status = store.effectiveStatus(for: session)
        return HStack(spacing: 10) {
            Text("↳")
                .font(.caption.monospaced())
                .foregroundStyle(.tertiary)
                .padding(.leading, 6)

            StatusDotView(status: status, size: 6)

            Text(label)
                .font(.subheadline.monospaced())
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 4)

            Text(status.label)
                .font(.caption2.weight(.medium).monospaced())
                .foregroundStyle(VibemuxTheme.statusColor(for: status))
                .lineLimit(1)
                .fixedSize()
        }
        .padding(.vertical, 2)
    }

    // MARK: - Tab 2: Approvals, Mesh & MCP

    private var approvalsTab: some View {
        NavigationStack {
            List {
                Section {
                    Picker(
                        "Safety Posture",
                        selection: Binding(
                            get: { store.safetyPosture },
                            set: { next in
                                guard next != store.safetyPosture else { return }
                                PlatformHaptics.lightImpact()
                                Task { _ = await store.setSafetyPosture(next) }
                            }
                        )
                    ) {
                        ForEach(SafetyPosture.allCases) { posture in
                            Text(posture.displayName).tag(posture)
                        }
                    }
                    .pickerStyle(.segmented)
                    .disabled(store.isUpdatingPosture)

                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: store.safetyPosture.sfSymbol)
                            .font(.caption)
                            .foregroundStyle(VibemuxTheme.postureColor(for: store.safetyPosture))
                            .padding(.top, 1)
                        Text(store.safetyPosture.summary)
                            .font(.caption)
                            .foregroundStyle(store.safetyPosture == .autonomous ? VibemuxTheme.amber : .secondary)
                    }
                } header: {
                    Text("Safety Posture")
                }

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
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                    Spacer(minLength: 6)
                                    Text(VibemuxFormat.relativeTime(fromEpochMs: task.createdAt))
                                        .font(.caption2)
                                        .foregroundStyle(.tertiary)
                                        .fixedSize()
                                }

                                Text(task.prompt)
                                    .font(.body)
                                    .fixedSize(horizontal: false, vertical: true)

                                HStack(spacing: 10) {
                                    Button {
                                        PlatformHaptics.success()
                                        Task { await store.approveBridgeTask(task.id) }
                                    } label: {
                                        Label("Approve", systemImage: "checkmark")
                                            .lineLimit(1)
                                            .frame(maxWidth: .infinity)
                                    }
                                    .vibemuxGlassButtonStyle(prominent: true)
                                    .tint(VibemuxTheme.emerald)

                                    Button(role: .destructive) {
                                        PlatformHaptics.warning()
                                        Task { await store.rejectBridgeTask(task.id) }
                                    } label: {
                                        Label("Reject", systemImage: "xmark")
                                            .lineLimit(1)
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
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                    Text(node.capabilities.joined(separator: " · "))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                }
                                Spacer()
                                if let vncUrl = node.vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !vncUrl.isEmpty {
                                    Button {
                                        PlatformHaptics.lightImpact()
                                        if WebPreviewURLValidator.isEmbeddedNoVNCURL(vncUrl) {
                                            store.openWebPreview(url: vncUrl, title: "\(node.name) · Screen")
                                        } else if let target = WebPreviewURLValidator.validatedScreenURL(vncUrl) {
                                            openURL(target)
                                        }
                                    } label: {
                                        Image(systemName: "display")
                                            .font(.caption.weight(.semibold))
                                    }
                                    .buttonStyle(.bordered)
                                    .tint(VibemuxTheme.cyan)
                                    .controlSize(.small)
                                    .accessibilityLabel("Open Screen for \(node.name)")
                                }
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

                if !store.sshHosts.isEmpty {
                    Section("SSH Machines (\(store.sshHosts.count))") {
                        ForEach(store.sshHosts) { host in
                            HStack(spacing: 10) {
                                Image(systemName: "apple.terminal")
                                    .foregroundStyle(VibemuxTheme.cyan)
                                    .frame(width: 24)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(host.alias)
                                        .font(.subheadline.weight(.semibold))
                                        .lineLimit(1)
                                    Text(host.connectionSummary)
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                                Spacer()
                                Button("SSH") {
                                    PlatformHaptics.lightImpact()
                                    Task {
                                        if let session = await store.openSshSession(host: host.alias) {
                                            selectedTab = 0
                                            navPath.append(SessionRoute(
                                                sessionId: session.id,
                                                title: host.alias,
                                                subtitle: "ssh"
                                            ))
                                        }
                                    }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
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
                                            .lineLimit(1)
                                            .truncationMode(.tail)
                                        Text(mcp.kind.rawValue)
                                            .font(.caption2.weight(.semibold).monospaced())
                                            .foregroundStyle(tint)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 1.5)
                                            .background(tint.opacity(0.14), in: Capsule())
                                            .fixedSize()
                                    }
                                    Text(mcp.commandOrUrl)
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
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
                                HStack(spacing: 6) {
                                    Text(acc.label.isEmpty ? acc.id : acc.label)
                                        .font(.subheadline.weight(.semibold))
                                        .lineLimit(1)
                                        .truncationMode(.tail)
                                    Text(acc.provider.cliLabel)
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Color.primary.opacity(0.06), in: Capsule())
                                        .fixedSize()
                                    Spacer(minLength: 4)
                                    if acc.isInCooldown() {
                                        Text("Cooldown \(acc.remainingCooldownSeconds())s")
                                            .font(.caption.weight(.medium).monospaced())
                                            .foregroundStyle(VibemuxTheme.amber)
                                            .lineLimit(1)
                                            .fixedSize()
                                    } else {
                                        Text("\(acc.fiveHourPercent)% 5h")
                                            .font(.caption.monospaced())
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                            .fixedSize()
                                    }
                                }

                                ProgressView(value: acc.fiveHourFraction)
                                    .tint(VibemuxTheme.quotaColor(for: acc.fiveHourFraction))

                                HStack(spacing: 6) {
                                    let authProfile = store.resolvedAccountAuthProfile(for: acc)
                                    let authState = authProfile.authState

                                    HStack(spacing: 3) {
                                        Image(systemName: authState.systemImage)
                                            .font(.caption2.weight(.semibold))
                                        Text(authState.label)
                                            .font(.caption2.weight(.semibold).monospaced())
                                    }
                                    .foregroundStyle(authState.tintColor)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(authState.tintColor.opacity(0.14), in: Capsule())
                                    .fixedSize()

                                    HStack(spacing: 3) {
                                        Image(systemName: "lock.rectangle.stack")
                                            .font(.caption2)
                                        Text(authProfile.shortProfileUUID)
                                            .font(.caption2.monospaced())
                                    }
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color.primary.opacity(0.06), in: Capsule())
                                    .fixedSize()

                                    Spacer(minLength: 4)

                                    Button("Re-Auth") {
                                        PlatformHaptics.lightImpact()
                                        store.activeSheet = .accountReauth(accountId: acc.id)
                                    }
                                    .buttonStyle(.bordered)
                                    .controlSize(.mini)
                                    .font(.caption.weight(.medium))
                                    .accessibilityIdentifier("account.reauth.\(acc.id)")
                                }

                                HStack {
                                    Text("Weekly: \(acc.weeklyPercent)%")
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.tertiary)
                                        .fixedSize()
                                    Spacer()
                                    if !acc.isInCooldown() {
                                        Button("Rate-Limit 60s") {
                                            PlatformHaptics.warning()
                                            Task { await store.markAccountRateLimited(acc.id, cooldownSeconds: 60) }
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.mini)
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
                                HStack(spacing: 6) {
                                    Text(wt.branch)
                                        .font(.subheadline.weight(.semibold).monospaced())
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                    Spacer(minLength: 4)
                                    Text(wt.status.displayName)
                                        .font(.caption2.weight(.semibold).monospaced())
                                        .foregroundStyle(VibemuxTheme.worktreeColor(for: wt.status))
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(VibemuxTheme.worktreeColor(for: wt.status).opacity(0.14), in: Capsule())
                                        .fixedSize()
                                }

                                HStack(spacing: 8) {
                                    Text(VibemuxFormat.megabytes(wt.sizeMb))
                                        .font(.caption.monospaced())
                                        .foregroundStyle(.secondary)
                                        .fixedSize()
                                    if wt.unpushedCommits > 0 {
                                        Text("\(wt.unpushedCommits) unpushed")
                                            .font(.caption.monospaced())
                                            .foregroundStyle(VibemuxTheme.amber)
                                            .fixedSize()
                                    }
                                    Spacer(minLength: 4)
                                    if !wt.pruned {
                                        Button("Verify") {
                                            PlatformHaptics.lightImpact()
                                            Task {
                                                busyWorktreeId = wt.id
                                                _ = await store.verifyWorktree(wt.id, target: .quick)
                                                busyWorktreeId = nil
                                            }
                                        }
                                        .buttonStyle(.bordered)
                                        .controlSize(.mini)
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
                                        .buttonStyle(.bordered)
                                        .controlSize(.mini)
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
            .refreshable {
                await store.refreshSnapshot()
                await store.fetchAccountAuthProfiles(silent: true)
            }
            .task {
                await store.fetchAccountAuthProfiles(silent: true)
            }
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
                    .accessibilityLabel("Settings")
                    .accessibilityIdentifier("workspace.settings")
                }
            }
        }
    }

    // MARK: - Tab 4: Automations (Local Smithers Flow Schedules)

    private var automationsTab: some View {
        NavigationStack {
            AutomationsView(store: store)
                .navigationTitle("Automations")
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
                        .accessibilityLabel("Settings")
                        .accessibilityIdentifier("workspace.settings")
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
        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: false)
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.30 : 0.14), radius: 14, y: 5)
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
            .safeAreaInset(edge: .top, spacing: 0) {
                HStack {
                    Picker("Output Mode", selection: $store.terminalMode) {
                        ForEach(TerminalRenderMode.allCases) { mode in
                            Text(mode.rawValue).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 6)
                .background(.ultraThinMaterial)
                .overlay(alignment: .bottom) {
                    Divider().opacity(0.28)
                }
            }
            .toolbar(.hidden, for: .tabBar)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text(title)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                            .truncationMode(.tail)
                        Text(subtitle)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    .frame(maxWidth: 168)
                }

                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        PlatformHaptics.lightImpact()
                        store.toggleWebPreview()
                    } label: {
                        Image(systemName: "globe")
                            .foregroundStyle(.primary)
                    }
                    .accessibilityLabel("Live Web Preview")

                    Button {
                        PlatformHaptics.lightImpact()
                        store.toggleInChatFind()
                    } label: {
                        Image(systemName: "magnifyingglass")
                            .foregroundStyle(store.showInChatFind ? VibemuxTheme.amber : .primary)
                    }
                    .accessibilityLabel("Find in Output")

                    Button {
                        PlatformHaptics.lightImpact()
                        store.voice.toggleLiveVoice()
                    } label: {
                        Image(systemName: store.voice.isLiveVoiceActive ? "waveform.circle.fill" : "waveform")
                            .foregroundStyle(store.voice.isLiveVoiceActive ? VibemuxTheme.emerald : .primary)
                    }
                    .accessibilityLabel(store.voice.isLiveVoiceActive ? "Close Live Voice" : "Open Live Voice")

                    if sessionId != SessionRecord.coordinatorSessionId {
                        Button {
                            PlatformHaptics.lightImpact()
                            showDiffSheet = true
                            Task { await store.loadDiffAndCheckpoints() }
                        } label: {
                            Image(systemName: "doc.text.magnifyingglass")
                        }
                    }

                    Menu {
                        let isControlling = store.isControllingSession(sessionId)
                        Button {
                            Task { await store.sendKey(.enter, sessionId: sessionId) }
                        } label: {
                            Label("Send Enter", systemImage: "return")
                        }
                        .disabled(!isControlling)

                        Button {
                            Task { await store.sendKey(.ctrlC, sessionId: sessionId) }
                        } label: {
                            Label("Send Ctrl-C", systemImage: "stop.circle")
                        }
                        .disabled(!isControlling)

                        Button {
                            Task { await store.sendKey(.escape, sessionId: sessionId) }
                        } label: {
                            Label("Send Escape", systemImage: "escape")
                        }
                        .disabled(!isControlling)

                        if isControlling {
                            Divider()
                            Button {
                                Task { _ = await store.releaseSessionControl(sessionId: sessionId) }
                            } label: {
                                Label("Release Control", systemImage: "eye")
                            }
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
                if sessionId == SessionRecord.coordinatorSessionId {
                    store.selectCoordinator()
                } else {
                    store.selectSession(sessionId)
                }
                Task { _ = await store.refreshSessionControl(sessionId: sessionId) }
            }
            .onDisappear {
                if store.isControllingSession(sessionId) {
                    Task { _ = await store.releaseSessionControl(sessionId: sessionId, silent: true) }
                }
                if store.voice.isOpen {
                    store.voice.close()
                }
            }
    }
}
#endif
