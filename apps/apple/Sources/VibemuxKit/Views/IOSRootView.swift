#if os(iOS)
import SwiftUI

public struct IOSRootView: View {
    private static let defaultRecentChatsLimit = 6

    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var selectedTab = 0
    @State private var busyWorktreeId: String?
    @State private var showOnboardingQRScanner = false
    @State private var showAllRecentChats = false
    @State private var pendingRemovalProject: ProjectRecord?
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

            if !store.undoCloseEntries.isEmpty {
                VStack {
                    Spacer()
                    UndoCloseBannerStack(store: store)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 64)
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .zIndex(28)
            }
        }
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: store.banner?.id)
        .animation(.spring(response: 0.28, dampingFraction: 0.88), value: store.undoCloseEntries.count)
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
                case .agentPeek(let sessionId):
                    AgentPeekSheetView(store: store, sessionId: sessionId) { openedId in
                        if let sess = store.sessions.first(where: { $0.id == openedId }) {
                            let projName = store.projects.first(where: { $0.id == sess.projectId })?.name ?? sess.projectId
                            selectedTab = 0
                            navPath.append(SessionRoute(
                                sessionId: sess.id,
                                title: projName,
                                subtitle: sess.branch.isEmpty ? sess.harness.displayName : sess.branch
                            ))
                        }
                    }
                case .rexSessions:
                    RexSessionsSheetView(store: store)
                case .sessionResume(let sessionId):
                    SessionResumeSheetView(store: store, sessionId: sessionId)
                }
            }
            .preferredColorScheme(store.appAppearance.colorScheme)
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
        .alert(
            "Remove Workspace?",
            isPresented: Binding(
                get: { pendingRemovalProject != nil },
                set: { if !$0 { pendingRemovalProject = nil } }
            ),
            presenting: pendingRemovalProject
        ) { project in
            Button("Remove", role: .destructive) {
                pendingRemovalProject = nil
                PlatformHaptics.warning()
                Task { _ = await store.deleteProject(project) }
            }
            Button("Cancel", role: .cancel) {
                pendingRemovalProject = nil
            }
        } message: { project in
            Text("Remove \"\(project.name)\" from Vibemux? Files on disk will not be deleted.")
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
                .badge(store.totalAttentionApprovalsCount)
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
                        VibemuxGlassButton("Pair with Mac", systemImage: "qrcode.viewfinder", prominent: true) {
                            store.openPairSheet()
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(VibemuxTheme.canvasBackground(for: colorScheme))
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 18) {
                            // Section 0: Pinned Top-Level Vibe Coordinator Obsidian Glass Card
                            NavigationLink(
                                value: SessionRoute(
                                    sessionId: SessionRecord.coordinatorSessionId,
                                    title: "Vibe Coordinator",
                                    subtitle: store.coordinatorBrainBadge
                                )
                            ) {
                                iosCoordinatorPinnedCard
                            }
                            .buttonStyle(.plain)

                            // Section 1: Real Local Recent Chats (Antigravity, Claude Code, Codex — capped at 6 with expand toggle)
                            if !store.discoveredChats.isEmpty {
                                let visibleChats = showAllRecentChats
                                    ? store.discoveredChats
                                    : Array(store.discoveredChats.prefix(Self.defaultRecentChatsLimit))

                                VibemuxGlassSection(
                                    "Recent Chats",
                                    icon: "bubble.left.and.text.bubble.right",
                                    cardPadding: 0
                                ) {
                                    VStack(spacing: 0) {
                                        ForEach(Array(visibleChats.enumerated()), id: \.element.compositeId) { index, chat in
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
                                                    .padding(.horizontal, 13)
                                                    .padding(.vertical, 10)
                                                    .contentShape(Rectangle())
                                            }
                                            .buttonStyle(.plain)

                                            if index < visibleChats.count - 1 {
                                                Divider()
                                                    .overlay(VibemuxTheme.hairline(for: colorScheme))
                                                    .padding(.leading, 52)
                                            }
                                        }

                                        if store.discoveredChats.count > Self.defaultRecentChatsLimit {
                                            Divider()
                                                .overlay(VibemuxTheme.hairline(for: colorScheme))

                                            Button {
                                                PlatformHaptics.lightImpact()
                                                withAnimation(VibemuxMotion.controlSpring) {
                                                    showAllRecentChats.toggle()
                                                }
                                            } label: {
                                                HStack(spacing: 5) {
                                                    Text(showAllRecentChats ? "Show fewer" : "Show all \(store.discoveredChats.count)")
                                                        .font(.system(size: 11.5, weight: .semibold))
                                                    Image(systemName: showAllRecentChats ? "chevron.up" : "chevron.down")
                                                        .font(.system(size: 9.5, weight: .semibold))
                                                }
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                .frame(maxWidth: .infinity)
                                                .padding(.vertical, 9)
                                                .contentShape(Rectangle())
                                            }
                                            .buttonStyle(.plain)
                                        }
                                    }
                                } trailing: {
                                    if store.isLoadingDiscoveredChats {
                                        ProgressView().controlSize(.mini)
                                    } else if store.connectionState.isOnline {
                                        VibemuxGlassButton("New", systemImage: "square.and.pencil", compact: true) {
                                            store.activeSheet = .newAntigravityChat
                                        }
                                    }
                                }
                            }

                            // Section 2: Git Workspaces & Disambiguated Sub-Agents
                            if !store.projects.isEmpty {
                                VibemuxGlassSection(
                                    "Workspaces",
                                    icon: "folder",
                                    cardPadding: 0
                                ) {
                                    VStack(spacing: 0) {
                                        ForEach(Array(store.projects.enumerated()), id: \.element.id) { projectIndex, project in
                                            let root = store.rootSession(for: project)
                                            let children = store.childSessions(for: project.id)

                                            if let root {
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
                                                    .padding(.horizontal, 13)
                                                    .padding(.vertical, 10)
                                                    .contentShape(Rectangle())
                                                }
                                                .buttonStyle(.plain)
                                                .contextMenu {
                                                    iosWorkspaceContextMenu(for: project)
                                                }
                                            } else {
                                                HStack(spacing: 11) {
                                                    Image(systemName: "folder")
                                                        .font(.system(size: 14, weight: .medium))
                                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                        .frame(width: 24)
                                                    VStack(alignment: .leading, spacing: 2) {
                                                        Text(project.name)
                                                            .font(.subheadline.weight(.semibold))
                                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                            .lineLimit(1)
                                                        if !project.defaultBranch.isEmpty {
                                                            Text(project.defaultBranch)
                                                                .font(.caption.monospaced())
                                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                                .lineLimit(1)
                                                        }
                                                    }
                                                    Spacer(minLength: 4)
                                                }
                                                .padding(.horizontal, 13)
                                                .padding(.vertical, 10)
                                                .contentShape(Rectangle())
                                                .contextMenu {
                                                    iosWorkspaceContextMenu(for: project)
                                                }
                                            }

                                            ForEach(children) { child in
                                                let label = Self.childDisplayLabel(for: child, siblings: children)
                                                Divider()
                                                    .overlay(VibemuxTheme.hairline(for: colorScheme))
                                                    .padding(.leading, 44)

                                                NavigationLink(
                                                    value: SessionRoute(
                                                        sessionId: child.id,
                                                        title: label,
                                                        subtitle: project.name
                                                    )
                                                ) {
                                                    iosChildSessionRow(
                                                        session: child,
                                                        label: label
                                                    )
                                                    .padding(.horizontal, 13)
                                                    .padding(.vertical, 9)
                                                    .contentShape(Rectangle())
                                                }
                                                .buttonStyle(.plain)
                                            }

                                            if projectIndex < store.projects.count - 1 {
                                                Divider()
                                                    .overlay(VibemuxTheme.hairline(for: colorScheme))
                                                    .padding(.leading, 13)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                    .background(VibemuxTheme.canvasBackground(for: colorScheme))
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

                        if !store.isUnpairedMobileClient {
                            KeepAwakeIndicatorChip(store: store, compact: true)
                        }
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
                                Label("New Antigravity Chat", systemImage: "square.and.pencil")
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
                            Divider()
                            Button {
                                store.activeSheet = .rexSessions
                            } label: {
                                Label("Rex Sessions", systemImage: "rectangle.3.group")
                            }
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
                            VibemuxGlassButton(
                                store.isRedeemingCloudBootstrap
                                    ? "Requesting Mac Approval…"
                                    : "Connect via iCloud Keychain (\(synced.hostName))",
                                systemImage: "key.icloud",
                                prominent: true,
                                fullWidth: true
                            ) {
                                Task {
                                    _ = await store.redeemBootstrap(deviceLabel: store.clientLabel)
                                }
                            }
                            .disabled(store.isRedeemingCloudBootstrap)
                        }

                        VibemuxGlassButton(
                            "Scan Mac QR",
                            systemImage: "qrcode.viewfinder",
                            prominent: true,
                            fullWidth: true
                        ) {
                            showOnboardingQRScanner = true
                        }

                        VibemuxGlassButton(
                            "Paste Pairing Link",
                            systemImage: "doc.on.clipboard",
                            fullWidth: true
                        ) {
                            if let clip = PlatformClipboard.read(),
                               (try? PairingFragmentPayload.decode(from: clip)) != nil
                            {
                                Task {
                                    _ = await store.redeemPairingLink(clip, deviceLabel: "vibemux-ios")
                                }
                            } else {
                                store.openPairSheet()
                            }
                        }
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

        return VibemuxGlassCard(cornerRadius: 14, padding: 13) {
            HStack(spacing: 11) {
                Image(systemName: "command")
                    .font(.system(size: 15.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .frame(width: 24)

                VStack(alignment: .leading, spacing: 2.5) {
                    HStack(spacing: 6) {
                        Text("Vibe Coordinator")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                        StatusDotView(status: status, size: 5.5)
                    }

                    Text(subtitle)
                        .font(.caption.monospaced())
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.tail)
                }

                Spacer(minLength: 4)

                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
            }
            .contentShape(Rectangle())
        }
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
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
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
                        .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        .fixedSize()
                }

                HStack(spacing: 5) {
                    Text(chat.source.displayName)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    if let project = chat.subtitleLabel {
                        Text("·")
                            .font(.caption2)
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        Text(project)
                            .font(.caption.monospaced())
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                }
            }

            Image(systemName: "chevron.right")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        }
    }

    @ViewBuilder
    private func iosWorkspaceContextMenu(for project: ProjectRecord) -> some View {
        Button {
            store.activeSheet = .spawnSubAgent(projectId: project.id)
        } label: {
            Label("Spawn Sub-Agent", systemImage: "plus.rectangle.on.rectangle")
        }

        if project.id != SessionRecord.coordinatorSessionId {
            Divider()
            Button(role: .destructive) {
                pendingRemovalProject = project
            } label: {
                Label("Remove Workspace", systemImage: "trash")
            }
        }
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
                .foregroundStyle(status == .working || status == .blocked ? VibemuxTheme.statusColor(for: status) : VibemuxTheme.secondaryInk(for: colorScheme))
                .frame(width: 24)

            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.tail)
                Text(branch)
                    .font(.caption.monospaced())
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                    .truncationMode(.middle)
            }

            Spacer(minLength: 4)

            if !session.queuedPrompts.isEmpty {
                VibemuxGlassBadge("\(session.queuedPrompts.count)")
            }

            if status == .working || status == .blocked {
                StatusDotView(status: status, size: 6.5)
            }

            Image(systemName: "chevron.right")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        }
    }

    private func iosChildSessionRow(
        session: SessionRecord,
        label: String
    ) -> some View {
        let status = store.effectiveStatus(for: session)
        return HStack(spacing: 10) {
            Text("↳")
                .font(.caption.monospaced())
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                .padding(.leading, 6)

            StatusDotView(status: status, size: 6)

            Text(label)
                .font(.subheadline.monospaced())
                .foregroundStyle(session.archived ? VibemuxTheme.tertiaryInk(for: colorScheme) : VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)
                .truncationMode(.middle)

            Spacer(minLength: 4)

            Text(status.label)
                .font(.caption2.weight(.medium).monospaced())
                .foregroundStyle(VibemuxTheme.statusColor(for: status))
                .lineLimit(1)
                .fixedSize()

            Image(systemName: "chevron.right")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
        }
        .opacity(session.archived ? 0.60 : 1.0)
    }

    /// Disambiguates child session rows when branch is empty or duplicated across siblings in the same workspace.
    internal static func childDisplayLabel(for session: SessionRecord, siblings: [SessionRecord]) -> String {
        let rawBranch = session.branch.trimmingCharacters(in: .whitespacesAndNewlines)
        let suffix = shortSessionSuffix(session.id)

        guard !rawBranch.isEmpty else {
            return "\(session.harness.displayName) · \(suffix)"
        }

        let sameBranchSiblings = siblings.filter {
            $0.branch.trimmingCharacters(in: .whitespacesAndNewlines) == rawBranch
        }
        guard sameBranchSiblings.count > 1 else {
            return rawBranch
        }

        let sameHarnessCount = sameBranchSiblings.filter { $0.harness == session.harness }.count
        if sameHarnessCount <= 1 {
            return "\(rawBranch) · \(session.harness.displayName)"
        }
        return "\(session.harness.displayName) · \(suffix)"
    }

    private static func shortSessionSuffix(_ sessionId: String) -> String {
        let trimmed = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        if let lastPart = trimmed.split(separator: "-").last, !lastPart.isEmpty {
            let segment = String(lastPart)
            if segment.count <= 6 {
                return segment
            }
            return String(segment.suffix(4))
        }
        return String(trimmed.suffix(4))
    }

    // MARK: - Tab 2: Approvals, Mesh & MCP

    private var approvalsTab: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    VibemuxGlassSection(
                        "Safety Posture",
                        icon: store.safetyPosture.sfSymbol,
                        tint: store.safetyPosture == .autonomous ? VibemuxTheme.amber : nil
                    ) {
                        VibemuxGlassSegmentedControl(
                            options: SafetyPosture.allCases,
                            selection: Binding(
                                get: { store.safetyPosture },
                                set: { next in
                                    guard next != store.safetyPosture else { return }
                                    Task { _ = await store.setSafetyPosture(next) }
                                }
                            ),
                            size: .regular,
                            fullWidth: true,
                            tint: { $0 == .autonomous ? VibemuxTheme.amber : nil }
                        ) { posture in
                            posture.displayName
                        }
                        .disabled(store.isUpdatingPosture)

                        HStack(alignment: .top, spacing: 6) {
                            Image(systemName: store.safetyPosture.sfSymbol)
                                .font(.caption)
                                .foregroundStyle(VibemuxTheme.postureColor(for: store.safetyPosture))
                                .padding(.top, 1)
                            Text(store.safetyPosture.summary)
                                .font(.caption)
                                .foregroundStyle(store.safetyPosture == .autonomous ? VibemuxTheme.amber : VibemuxTheme.secondaryInk(for: colorScheme))
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }

                    if !store.agentPendingApprovals.isEmpty {
                        VibemuxGlassSection(
                            "Blocked Agents (\(store.agentPendingApprovals.count))",
                            icon: "exclamationmark.bubble.fill",
                            card: false,
                            tint: VibemuxTheme.amber
                        ) {
                            VStack(spacing: 10) {
                                ForEach(store.agentPendingApprovals) { approval in
                                    VStack(alignment: .leading, spacing: 6) {
                                        HStack {
                                            Text(approval.sessionId)
                                                .font(.caption.weight(.semibold).monospaced())
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            Spacer()
                                            Button("Peek") {
                                                store.activeSheet = .agentPeek(sessionId: approval.sessionId)
                                            }
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(VibemuxTheme.amber)
                                        }
                                        InlineApprovalCardView(store: store, approval: approval, compact: true)
                                    }
                                }
                            }
                        }
                    }

                    if store.pendingApprovals.isEmpty && store.agentPendingApprovals.isEmpty {
                        VibemuxGlassSection("Human Approvals", icon: "checkmark.shield") {
                            HStack(spacing: 8) {
                                Image(systemName: "checkmark.shield")
                                    .foregroundStyle(VibemuxTheme.emerald)
                                Text("All caught up — no pending approvals")
                                    .font(.subheadline)
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            }
                            .padding(.vertical, 2)
                        }
                    } else {
                        VibemuxGlassSection(
                            "Needs Approval (\(store.pendingApprovals.count))",
                            icon: "hand.raised.fill",
                            card: false,
                            tint: VibemuxTheme.amber
                        ) {
                            VStack(spacing: 10) {
                                ForEach(store.pendingApprovals) { task in
                                    VibemuxGlassCard(cornerRadius: 14, padding: 13, tint: VibemuxTheme.amber) {
                                        VStack(alignment: .leading, spacing: 10) {
                                            HStack {
                                                Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                                                    .font(.caption.weight(.semibold).monospaced())
                                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                    .lineLimit(1)
                                                    .truncationMode(.middle)
                                                Spacer(minLength: 6)
                                                Text(VibemuxFormat.relativeTime(fromEpochMs: task.createdAt))
                                                    .font(.caption2)
                                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                                    .fixedSize()
                                            }

                                            Text(task.prompt)
                                                .font(.subheadline)
                                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                .fixedSize(horizontal: false, vertical: true)

                                            LiquidGlassGroup(spacing: 10) {
                                                HStack(spacing: 10) {
                                                    VibemuxGlassButton(
                                                        "Approve",
                                                        systemImage: "checkmark",
                                                        prominent: true,
                                                        tint: VibemuxTheme.emerald,
                                                        fullWidth: true
                                                    ) {
                                                        PlatformHaptics.success()
                                                        Task { await store.approveBridgeTask(task.id) }
                                                    }

                                                    VibemuxGlassButton(
                                                        "Reject",
                                                        systemImage: "xmark",
                                                        destructive: true,
                                                        fullWidth: true
                                                    ) {
                                                        PlatformHaptics.warning()
                                                        Task { await store.rejectBridgeTask(task.id) }
                                                    }
                                                }
                                            }
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                }
                            }
                        }
                    }

                    VibemuxGlassSection(
                        "Mesh Nodes (\(store.nodes.count))",
                        icon: "network",
                        cardPadding: 0
                    ) {
                        if store.nodes.isEmpty {
                            Text("No remote nodes registered")
                                .font(.subheadline)
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .padding(13)
                        } else {
                            VStack(spacing: 0) {
                                ForEach(Array(store.nodes.enumerated()), id: \.element.id) { index, node in
                                    HStack(spacing: 10) {
                                        Image(systemName: node.kind.sfSymbol)
                                            .foregroundStyle(node.online ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                                            .frame(width: 24)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(node.name)
                                                .font(.subheadline.weight(.medium))
                                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                .lineLimit(1)
                                                .truncationMode(.tail)
                                            Text(node.capabilities.joined(separator: " · "))
                                                .font(.caption.monospaced())
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                .lineLimit(1)
                                                .truncationMode(.tail)
                                        }
                                        Spacer(minLength: 6)
                                        if let vncUrl = node.vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !vncUrl.isEmpty {
                                            VibemuxGlassIconButton(
                                                systemImage: "display",
                                                size: 30,
                                                iconSize: 12,
                                                accessibilityLabel: "Open Screen for \(node.name)"
                                            ) {
                                                if WebPreviewURLValidator.isEmbeddedNoVNCURL(vncUrl) {
                                                    store.openWebPreview(url: vncUrl, title: "\(node.name) · Screen")
                                                } else if let target = WebPreviewURLValidator.validatedScreenURL(vncUrl) {
                                                    openURL(target)
                                                }
                                            }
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
                                    .padding(.horizontal, 13)
                                    .padding(.vertical, 10)

                                    if index < store.nodes.count - 1 {
                                        Divider()
                                            .overlay(VibemuxTheme.hairline(for: colorScheme))
                                            .padding(.leading, 47)
                                    }
                                }
                            }
                        }
                    }

                    if !store.sshHosts.isEmpty {
                        VibemuxGlassSection(
                            "SSH Machines (\(store.sshHosts.count))",
                            icon: "apple.terminal",
                            cardPadding: 0
                        ) {
                            VStack(spacing: 0) {
                                ForEach(Array(store.sshHosts.enumerated()), id: \.element.id) { index, host in
                                    HStack(spacing: 10) {
                                        Image(systemName: "apple.terminal")
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .frame(width: 24)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(host.alias)
                                                .font(.subheadline.weight(.semibold))
                                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                .lineLimit(1)
                                            Text(host.connectionSummary)
                                                .font(.caption.monospaced())
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                .lineLimit(1)
                                                .truncationMode(.middle)
                                        }
                                        Spacer(minLength: 6)
                                        VibemuxGlassButton("SSH", compact: true) {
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
                                    }
                                    .padding(.horizontal, 13)
                                    .padding(.vertical, 10)

                                    if index < store.sshHosts.count - 1 {
                                        Divider()
                                            .overlay(VibemuxTheme.hairline(for: colorScheme))
                                            .padding(.leading, 47)
                                    }
                                }
                            }
                        }
                    }

                    if !store.mcpAttachments.isEmpty {
                        VibemuxGlassSection(
                            "MCP Servers (\(store.mcpAttachments.count))",
                            icon: "puzzlepiece.extension",
                            cardPadding: 0
                        ) {
                            VStack(spacing: 0) {
                                ForEach(Array(store.mcpAttachments.enumerated()), id: \.element.id) { index, mcp in
                                    let tint = VibemuxTheme.mcpColor(for: mcp.kind)
                                    HStack(spacing: 10) {
                                        Image(systemName: mcp.kind.sfSymbol)
                                            .foregroundStyle(tint)
                                            .frame(width: 24)
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(spacing: 6) {
                                                Text(mcp.name.isEmpty ? mcp.kind.displayName : mcp.name)
                                                    .font(.subheadline.weight(.medium))
                                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                    .lineLimit(1)
                                                    .truncationMode(.tail)
                                                VibemuxGlassBadge(mcp.kind.rawValue)
                                            }
                                            Text(mcp.commandOrUrl)
                                                .font(.caption.monospaced())
                                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                .lineLimit(1)
                                                .truncationMode(.middle)
                                        }
                                        Spacer()
                                    }
                                    .padding(.horizontal, 13)
                                    .padding(.vertical, 10)

                                    if index < store.mcpAttachments.count - 1 {
                                        Divider()
                                            .overlay(VibemuxTheme.hairline(for: colorScheme))
                                            .padding(.leading, 47)
                                    }
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(VibemuxTheme.canvasBackground(for: colorScheme))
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
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    if let policy = store.snapshot?.quotaPolicy {
                        VibemuxGlassSection("Failover Policy", icon: "arrow.triangle.branch") {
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
                            .font(.subheadline)
                            if !policy.blockedReason.isEmpty {
                                Label(policy.blockedReason, systemImage: "exclamationmark.triangle.fill")
                                    .font(.caption)
                                    .foregroundStyle(VibemuxTheme.amber)
                            }
                        }
                    }

                    VibemuxGlassSection(
                        "CLI Accounts (\(store.accounts.count))",
                        icon: "person.badge.key",
                        card: store.accounts.isEmpty
                    ) {
                        if store.accounts.isEmpty {
                            Text("No quota profiles configured")
                                .font(.subheadline)
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        } else {
                            VStack(spacing: 10) {
                                ForEach(store.accounts) { acc in
                                    let clampedFraction = min(max(acc.fiveHourFraction, 0), 1)
                                    let authProfile = store.resolvedAccountAuthProfile(for: acc)
                                    let authState = authProfile.authState

                                    VibemuxGlassCard(cornerRadius: 14, padding: 13) {
                                        VStack(alignment: .leading, spacing: 9) {
                                            HStack(spacing: 6) {
                                                Text(acc.label.isEmpty ? acc.id : acc.label)
                                                    .font(.subheadline.weight(.semibold))
                                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                    .lineLimit(1)
                                                    .truncationMode(.tail)
                                                VibemuxGlassBadge(acc.provider.cliLabel)
                                                Spacer(minLength: 4)
                                                if acc.isInCooldown() {
                                                    Text("Cooldown \(acc.remainingCooldownSeconds())s")
                                                        .font(.caption.weight(.semibold).monospaced())
                                                        .foregroundStyle(VibemuxTheme.amber)
                                                        .lineLimit(1)
                                                        .fixedSize()
                                                } else {
                                                    Text("\(acc.fiveHourPercent)% 5h")
                                                        .font(.caption.weight(.semibold).monospaced())
                                                        .foregroundStyle(VibemuxTheme.quotaColor(for: clampedFraction))
                                                        .lineLimit(1)
                                                        .fixedSize()
                                                }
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
                                            .frame(height: 5)

                                            HStack(spacing: 6) {
                                                VibemuxGlassBadge(
                                                    authState.label,
                                                    icon: authState.systemImage,
                                                    tint: authState.tintColor
                                                )

                                                VibemuxGlassBadge(
                                                    authProfile.shortProfileUUID,
                                                    icon: "lock.rectangle.stack"
                                                )

                                                Spacer(minLength: 4)

                                                VibemuxGlassButton("Re-Auth", compact: true) {
                                                    store.activeSheet = .accountReauth(accountId: acc.id)
                                                }
                                                .accessibilityIdentifier("account.reauth.\(acc.id)")
                                            }

                                            HStack {
                                                Text("Weekly: \(acc.weeklyPercent)%")
                                                    .font(.caption2.monospaced())
                                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                                    .fixedSize()
                                                Spacer()
                                                if !acc.isInCooldown() {
                                                    VibemuxGlassButton(
                                                        "Rate-Limit 60s",
                                                        compact: true,
                                                        tint: VibemuxTheme.amber
                                                    ) {
                                                        PlatformHaptics.warning()
                                                        Task { await store.markAccountRateLimited(acc.id, cooldownSeconds: 60) }
                                                    }
                                                }
                                            }
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                }
                            }
                        }
                    }

                    if let disk = store.snapshot?.disk {
                        VibemuxGlassSection("Disk Budget", icon: "internaldrive") {
                            HStack(spacing: 10) {
                                diskMetricCell(label: "Free Disk", value: disk.freeDiskFormatted, tint: VibemuxTheme.primaryInk(for: colorScheme))
                                Divider().frame(height: 28).overlay(VibemuxTheme.hairline(for: colorScheme))
                                diskMetricCell(label: "Worktrees", value: VibemuxFormat.megabytes(disk.totalUsedMb), tint: VibemuxTheme.primaryInk(for: colorScheme))
                                Divider().frame(height: 28).overlay(VibemuxTheme.hairline(for: colorScheme))
                                diskMetricCell(
                                    label: "Dirty",
                                    value: "\(store.dirtyWorktreeCount)",
                                    tint: store.dirtyWorktreeCount > 0 ? VibemuxTheme.amber : VibemuxTheme.primaryInk(for: colorScheme)
                                )
                            }
                        }
                    }

                    VibemuxGlassSection(
                        "Worktrees (\(store.activeWorktreeCount))",
                        icon: "square.stack.3d.up",
                        card: store.worktrees.isEmpty
                    ) {
                        if store.worktrees.isEmpty {
                            Text("No worktrees tracked")
                                .font(.subheadline)
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        } else {
                            VStack(spacing: 10) {
                                ForEach(store.worktrees) { wt in
                                    VibemuxGlassCard(cornerRadius: 14, padding: 13) {
                                        VStack(alignment: .leading, spacing: 9) {
                                            HStack(spacing: 6) {
                                                Text(wt.branch)
                                                    .font(.subheadline.weight(.semibold).monospaced())
                                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                    .lineLimit(1)
                                                    .truncationMode(.middle)
                                                Spacer(minLength: 4)
                                                VibemuxGlassBadge(
                                                    wt.status.displayName,
                                                    tint: VibemuxTheme.worktreeColor(for: wt.status)
                                                )
                                            }

                                            HStack(spacing: 8) {
                                                Text(VibemuxFormat.megabytes(wt.sizeMb))
                                                    .font(.caption.monospaced())
                                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                    .fixedSize()
                                                if wt.unpushedCommits > 0 {
                                                    Text("\(wt.unpushedCommits) unpushed")
                                                        .font(.caption.monospaced())
                                                        .foregroundStyle(VibemuxTheme.amber)
                                                        .fixedSize()
                                                }
                                                Spacer(minLength: 4)
                                                if !wt.pruned {
                                                    LiquidGlassGroup(spacing: 6) {
                                                        HStack(spacing: 6) {
                                                            VibemuxGlassButton("Verify", compact: true) {
                                                                Task {
                                                                    busyWorktreeId = wt.id
                                                                    _ = await store.verifyWorktree(wt.id, target: .quick)
                                                                    busyWorktreeId = nil
                                                                }
                                                            }
                                                            .disabled(busyWorktreeId == wt.id)

                                                            VibemuxGlassButton("Backup", compact: true) {
                                                                Task {
                                                                    busyWorktreeId = wt.id
                                                                    await store.backupWorktree(wt.id)
                                                                    busyWorktreeId = nil
                                                                }
                                                            }
                                                            .disabled(busyWorktreeId == wt.id)
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                }
                            }
                        }
                    } trailing: {
                        VibemuxGlassButton("Scan", systemImage: "arrow.triangle.2.circlepath", compact: true) {
                            Task { await store.scanWorktrees() }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(VibemuxTheme.canvasBackground(for: colorScheme))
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

    private func diskMetricCell(label: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            Text(value)
                .font(.system(size: 13.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(tint)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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
    @Environment(\.colorScheme) private var colorScheme
    @State private var showDiffSheet = false

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                VibemuxGlassSegmentedControl(
                    options: TerminalRenderMode.allCases,
                    selection: $store.terminalMode,
                    size: .compact,
                    fullWidth: true
                ) { mode in
                    mode.rawValue
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)

                Rectangle()
                    .fill(VibemuxTheme.hairline(for: colorScheme))
                    .frame(height: 1)
            }
            .background(VibemuxTheme.sidebarFooterBackground(for: colorScheme))

            WorkspaceCanvasView(
                store: store,
                showInlineHeader: false,
                onOpenDiff: { _ in
                    showDiffSheet = true
                    Task { await store.loadDiffAndCheckpoints() }
                }
            )
                .clipped()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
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
                        if let active = store.session(for: sessionId), !active.isCoordinator, !active.archived {
                            let isPlan = active.effectiveInteractionMode == .plan
                            Button {
                                Task {
                                    _ = await store.setSessionInteractionMode(
                                        sessionId: sessionId,
                                        mode: isPlan ? .build : .plan
                                    )
                                }
                            } label: {
                                Label(
                                    isPlan ? "Switch to Build Mode" : "Switch to Plan Mode",
                                    systemImage: isPlan ? "hammer" : "list.bullet.clipboard"
                                )
                            }

                            if active.harness.supportsStructuredMode {
                                Button {
                                    Task {
                                        _ = await store.setSessionRunnerMode(
                                            sessionId: sessionId,
                                            mode: active.isStructuredMode ? .pty : .structured
                                        )
                                    }
                                } label: {
                                    Label(
                                        active.isStructuredMode ? "Switch to PTY Mode" : "Switch to Structured Mode",
                                        systemImage: active.isStructuredMode ? "apple.terminal" : "rectangle.stack"
                                    )
                                }
                            }

                            let scripts = store.projectScripts(for: active.projectId)
                            if !scripts.isEmpty {
                                Section("Project Scripts") {
                                    ForEach(scripts) { script in
                                        Button {
                                            Task {
                                                _ = await store.runProjectScript(
                                                    projectId: active.projectId,
                                                    scriptId: script.id,
                                                    sessionId: sessionId
                                                )
                                            }
                                        } label: {
                                            Label(script.name, systemImage: script.icon.sfSymbol)
                                        }
                                    }
                                }
                            }

                            Divider()

                            let alwaysResumeOn = store.isAlwaysResumeEnabled(for: active)
                            Button {
                                Task {
                                    _ = await store.setSessionAlwaysResume(
                                        sessionId: sessionId,
                                        enabled: !alwaysResumeOn
                                    )
                                }
                            } label: {
                                Label(
                                    alwaysResumeOn ? "Disable Always-Resume" : "Enable Always-Resume",
                                    systemImage: alwaysResumeOn ? "arrow.clockwise.circle.fill" : "arrow.clockwise.circle"
                                )
                            }

                            Button {
                                store.activeSheet = .sessionResume(sessionId: sessionId)
                            } label: {
                                Label("Program Resume (OSC 7577)", systemImage: "checkmark.shield")
                            }

                            Divider()
                        }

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
                        if let active = store.session(for: sessionId), !active.isRoot {
                            Button(role: .destructive) {
                                Task { _ = await store.closeSessionWithUndo(sessionId: sessionId) }
                            } label: {
                                Label("Close Session (Undoable)", systemImage: "xmark.circle")
                            }
                        }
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
                .preferredColorScheme(store.appAppearance.colorScheme)
            }
            .onAppear {
                if sessionId == SessionRecord.coordinatorSessionId {
                    store.selectCoordinator()
                } else {
                    store.selectSession(sessionId)
                }
                Task {
                    _ = await store.refreshSessionControl(sessionId: sessionId)
                    if let sess = store.session(for: sessionId) {
                        if sess.isStructuredMode {
                            _ = await store.refreshSessionTurns(sessionId: sessionId, silent: true)
                        }
                        if !sess.isCoordinator {
                            _ = await store.refreshProjectScripts(projectId: sess.projectId, silent: true)
                        }
                    }
                }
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
