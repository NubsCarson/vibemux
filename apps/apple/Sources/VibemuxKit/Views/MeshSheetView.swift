import SwiftUI

public struct MeshSheetView: View {
    public enum DevicePreset: String, CaseIterable, Identifiable {
        case mac = "Mac"
        case windowsPc = "Windows PC"
        case linuxVps = "Linux / VPS"
        case raspberryPi = "Raspberry Pi"
        case sshMachine = "SSH Machine"

        public var id: String { rawValue }

        public var nodeKind: NodeDisplayKind {
            switch self {
            case .mac: .mac
            case .windowsPc: .windowsGpu
            case .linuxVps: .linuxVps
            case .raspberryPi: .raspberryPi
            case .sshMachine: .linuxVps
            }
        }

        public var sfSymbol: String {
            switch self {
            case .mac: "laptopcomputer"
            case .windowsPc: "desktopcomputer"
            case .linuxVps: "server.rack"
            case .raspberryPi: "cpu"
            case .sshMachine: "apple.terminal"
            }
        }

        public var defaultCapabilities: String {
            switch self {
            case .mac: "claude,codex,shell"
            case .windowsPc: "codex,claude,shell"
            case .linuxVps: "claude,codex,shell"
            case .raspberryPi: "shell,docker"
            case .sshMachine: "shell,claude,codex"
            }
        }

        public var endpointPlaceholder: String {
            switch self {
            case .mac: "http://100.x.y.z:4390 or ssh://mac-host"
            case .windowsPc: "http://100.x.y.z:4390 or ssh://win-pc"
            case .linuxVps: "ssh://vps-alias or http://100.x.y.z:4390"
            case .raspberryPi: "ssh://pi@raspberrypi.local"
            case .sshMachine: "ssh://dev-vps"
            }
        }
    }

    @Bindable var store: VibemuxStore
    public let isPopover: Bool
    public let onOpenSshSession: ((SessionRecord) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.openURL) private var openURL

    @State private var showRegisterNode = false
    @State private var showPairPeerMac = false
    @State private var showDispatchForm = false
    @State private var showAttachMcp = false
    @State private var openingSshHost: String?

    // Inline VNC / noVNC Screen URL editor state
    @State private var editingScreenNodeId: String?
    @State private var screenUrlDraft = ""

    // Pair Peer Mac fields
    @State private var peerPairingUrl = ""
    @State private var peerNodeId = ""
    @State private var peerNodeName = ""
    @State private var selectedBonjourMac: DiscoveredBonjourMac?
    @State private var bonjourPairCode = ""

    // Setup Script sheet fields
    @State private var showBootstrapSheet = false
    @State private var bootstrapTargetHost = ""
    @State private var bootstrapTargetKind: NodeDisplayKind = .linuxVps

    // Add Device Wizard fields
    @State private var devicePreset: DevicePreset = .mac
    @State private var nodeId = ""
    @State private var nodeName = ""
    @State private var nodeEndpoint = ""
    @State private var nodeCapabilities = "claude,codex,shell"

    // Dispatch fields
    @State private var targetNodeId = ""
    @State private var targetHarness = "codex"
    @State private var dispatchPrompt = ""
    @State private var requiresApproval = true

    // Attach MCP fields
    @State private var mcpKind: McpAttachmentKind = .bluebox
    @State private var mcpName = "Bluebox Voice"
    @State private var mcpTransport: McpTransportKind = .http
    @State private var mcpCommandOrUrl = "http://127.0.0.1:4290/mcp"

    public init(
        store: VibemuxStore,
        isPopover: Bool = false,
        onOpenSshSession: ((SessionRecord) -> Void)? = nil
    ) {
        self.store = store
        self.isPopover = isPopover
        self.onOpenSshSession = onOpenSshSession
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Devices & Approvals",
                subtitle: "Remote Macs, SSH hosts, MCP tools & safety approvals",
                showCloseButton: !isPopover
            ) {
                addActionMenu
                    .menuStyle(.borderlessButton)
                    .menuIndicator(.hidden)
                    .fixedSize()
            }
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    safetyPostureCard

                    if showPairPeerMac { pairPeerMacCard }
                    if showRegisterNode { registerNodeCard }
                    if showDispatchForm { dispatchCard }
                    if showAttachMcp { attachMcpCard }

                    // Pending Human Approvals (always surfaced first)
                    if !store.pendingApprovals.isEmpty {
                        VibemuxGlassSection(
                            "Pending Approvals (\(store.pendingApprovals.count))",
                            icon: "hand.raised.fill",
                            card: false,
                            tint: VibemuxTheme.amber
                        ) {
                            VStack(spacing: 8) {
                                ForEach(store.pendingApprovals) { task in
                                    taskRow(task, highlightApproval: true)
                                }
                            }
                        }
                    }

                    // Remote Devices
                    VibemuxGlassSection("Remote Devices (\(store.nodes.count))", icon: "network", card: false) {
                        if store.nodes.isEmpty {
                            VibemuxGlassCard(cornerRadius: 12, padding: 14) {
                                Text("No remote devices added yet. Pair another Mac or use Add to connect an SSH machine or server.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        } else {
                            VStack(spacing: 8) {
                                ForEach(store.nodes) { node in
                                    nodeRow(node)
                                }
                            }
                        }
                    } trailing: {
                        LiquidGlassGroup(spacing: 6) {
                            HStack(spacing: 6) {
                                VibemuxGlassButton("Pair Mac", systemImage: "laptopcomputer.and.arrow.down", compact: true) {
                                    withAnimation(VibemuxMotion.panelSpring) {
                                        showPairPeerMac.toggle()
                                        if showPairPeerMac {
                                            showRegisterNode = false
                                            showDispatchForm = false
                                            showAttachMcp = false
                                        }
                                    }
                                }
                                .fixedSize()

                                Button {
                                    PlatformHaptics.lightImpact()
                                    Task { _ = await store.pingNodes() }
                                } label: {
                                    HStack(spacing: 5) {
                                        if store.isPingingNodes {
                                            ProgressView().controlSize(.mini)
                                        } else {
                                            Image(systemName: "antenna.radiowaves.left.and.right")
                                        }
                                        Text(store.isPingingNodes ? "Pinging…" : "Ping All")
                                            .lineLimit(1)
                                    }
                                }
                                .vibemuxPillButton(prominent: true, compact: true, tint: VibemuxTheme.emerald)
                                .disabled(store.isPingingNodes || store.nodes.isEmpty)
                                .fixedSize()
                            }
                        }
                    }

                    // Auto-discovered SSH Hosts
                    VibemuxGlassSection("SSH Hosts", icon: "apple.terminal", card: false) {
                        if store.sshHosts.isEmpty {
                            VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                                Text("No hosts found in ~/.ssh/config.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        } else {
                            VStack(spacing: 8) {
                                ForEach(store.sshHosts) { host in
                                    sshHostRow(host)
                                }
                            }
                        }
                    } trailing: {
                        if store.isLoadingSshHosts {
                            ProgressView().controlSize(.mini)
                        } else {
                            VibemuxGlassIconButton(
                                systemImage: "arrow.clockwise",
                                size: 22,
                                accessibilityLabel: "Rescan SSH hosts"
                            ) {
                                Task { await store.refreshSshHosts() }
                            }
                            .help("Rescan ~/.ssh/config")
                        }
                    }

                    // Connected MCP Servers
                    VibemuxGlassSection("MCP Servers (\(store.mcpAttachments.count))", icon: "waveform", card: false) {
                        if store.mcpAttachments.isEmpty {
                            VibemuxGlassCard(cornerRadius: 12, padding: 12) {
                                Text("No MCP servers connected yet.")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        } else {
                            VStack(spacing: 8) {
                                ForEach(store.mcpAttachments) { mcp in
                                    mcpRow(mcp)
                                }
                            }
                        }
                    }

                    // Recent Remote Tasks
                    let otherTasks = store.tasks.filter { $0.status != .pendingApproval }
                    if !otherTasks.isEmpty {
                        VibemuxGlassSection("Recent Tasks", icon: "arrow.left.arrow.right", card: false) {
                            VStack(spacing: 8) {
                                ForEach(otherTasks.prefix(20)) { task in
                                    taskRow(task, highlightApproval: false)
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
        .frame(width: isPopover ? 536 : 656, height: isPopover ? 520 : 600)
        #else
        .navigationTitle("Devices & Approvals")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                addActionMenu
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
        .task {
            await store.refreshSshHosts()
        }
        .onAppear {
            store.bonjour.start()
        }
        .onDisappear {
            if !store.isUnpairedMobileClient {
                store.bonjour.stop()
            }
        }
        .sheet(isPresented: $showBootstrapSheet) {
            Group {
                #if os(iOS)
                NavigationStack {
                    NodeBootstrapScriptSheetView(
                        store: store,
                        initialHost: bootstrapTargetHost,
                        initialKind: bootstrapTargetKind
                    )
                }
                #else
                NodeBootstrapScriptSheetView(
                    store: store,
                    initialHost: bootstrapTargetHost,
                    initialKind: bootstrapTargetKind
                )
                #endif
            }
            .preferredColorScheme(store.appAppearance.colorScheme)
        }
    }

    private var safetyPostureCard: some View {
        let posture = store.safetyPosture
        let tint = VibemuxTheme.postureColor(for: posture)
        let isAutonomous = posture == .autonomous

        return VibemuxGlassCard(cornerRadius: 13, padding: 12, tint: isAutonomous ? VibemuxTheme.amber : nil) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: posture.sfSymbol)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(tint)
                    Text("SAFETY POSTURE")
                        .font(.system(size: 10, weight: .semibold))
                        .tracking(0.6)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    if store.isUpdatingPosture {
                        ProgressView().controlSize(.mini)
                    } else {
                        VibemuxGlassBadge(
                            posture.displayName,
                            tint: isAutonomous ? VibemuxTheme.amber : nil
                        )
                    }
                }

                VibemuxGlassSegmentedControl(
                    options: SafetyPosture.allCases,
                    selection: Binding(
                        get: { store.safetyPosture },
                        set: { next in
                            guard next != store.safetyPosture else { return }
                            PlatformHaptics.lightImpact()
                            Task { _ = await store.setSafetyPosture(next) }
                        }
                    ),
                    fullWidth: true,
                    tint: { $0 == .autonomous ? VibemuxTheme.amber : nil }
                ) { $0.displayName }
                .disabled(store.isUpdatingPosture)

                HStack(alignment: .top, spacing: 6) {
                    if isAutonomous {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(VibemuxTheme.amber)
                            .padding(.top, 1)
                    }
                    Text(posture.summary)
                        .font(.system(size: 11.5))
                        .foregroundStyle(isAutonomous ? VibemuxTheme.amber : VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private var addActionMenu: some View {
        Menu {
            Button {
                withAnimation(VibemuxMotion.panelSpring) {
                    showPairPeerMac.toggle()
                    if showPairPeerMac {
                        showRegisterNode = false
                        showDispatchForm = false
                        showAttachMcp = false
                    }
                }
            } label: {
                Label("Pair Another Mac", systemImage: "laptopcomputer.and.arrow.down")
            }

            Button {
                withAnimation(VibemuxMotion.panelSpring) {
                    showRegisterNode.toggle()
                    if showRegisterNode {
                        showPairPeerMac = false
                        showDispatchForm = false
                        showAttachMcp = false
                    }
                }
            } label: {
                Label("Add Device or SSH Host", systemImage: "laptopcomputer.badge.plus")
            }

            Button {
                withAnimation(VibemuxMotion.panelSpring) {
                    showDispatchForm.toggle()
                    if showDispatchForm {
                        showPairPeerMac = false
                        showRegisterNode = false
                        showAttachMcp = false
                        if targetNodeId.isEmpty { targetNodeId = store.nodes.first?.id ?? "" }
                    }
                }
            } label: {
                Label("Run Remote Task", systemImage: "paperplane")
            }

            Button {
                withAnimation(VibemuxMotion.panelSpring) {
                    showAttachMcp.toggle()
                    if showAttachMcp {
                        showPairPeerMac = false
                        showRegisterNode = false
                        showDispatchForm = false
                    }
                }
            } label: {
                Label("Attach MCP Server", systemImage: "waveform")
            }
        } label: {
            #if os(macOS)
            HStack(spacing: 4.5) {
                Image(systemName: "plus")
                    .font(.system(size: 10.5, weight: .semibold))
                Text("Add")
                    .font(.system(size: 11.5, weight: .medium))
                Image(systemName: "chevron.down")
                    .font(.system(size: 8.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
            #else
            Label("Add", systemImage: "plus")
            #endif
        }
    }

    private func openBootstrapScript(host: String, kind: NodeDisplayKind) {
        let resolvedKind: NodeDisplayKind = switch kind {
        case .linuxVps, .raspberryPi, .mac: kind
        case .windowsGpu, .dockerSwarm: .linuxVps
        }
        bootstrapTargetHost = host
        bootstrapTargetKind = resolvedKind
        showBootstrapSheet = true
        Task {
            _ = await store.fetchNodeBootstrapScript(host: host, kind: resolvedKind)
        }
    }

    private static func slugifyNodeId(_ raw: String) -> String {
        let lower = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let mapped = lower.unicodeScalars.map { scalar -> Character in
            if CharacterSet.alphanumerics.contains(scalar) {
                return Character(scalar)
            }
            return "-"
        }
        let collapsed = String(mapped)
            .split(separator: "-", omittingEmptySubsequences: true)
            .joined(separator: "-")
        return collapsed
    }

    private func buildBonjourPairingURL(mac: DiscoveredBonjourMac, code: String) -> String? {
        guard let baseURL = mac.baseURL?.trimmingCharacters(in: .whitespacesAndNewlines),
              !baseURL.isEmpty
        else { return nil }
        let cleanCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanCode.isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "vibemux"
        components.host = "pair"
        components.queryItems = [
            URLQueryItem(name: "url", value: baseURL),
            URLQueryItem(name: "code", value: cleanCode),
        ]
        return components.string
    }

    private var pairPeerMacCard: some View {
        let bonjourUrlReady = selectedBonjourMac.flatMap { buildBonjourPairingURL(mac: $0, code: bonjourPairCode) }
        let effectivePairingUrl: String = {
            let manual = peerPairingUrl.trimmingCharacters(in: .whitespacesAndNewlines)
            if !manual.isEmpty { return manual }
            return bonjourUrlReady ?? ""
        }()

        return VibemuxGlassSection("Pair Another Mac", icon: "laptopcomputer.and.arrow.down") {
            // Tap a Bonjour-discovered Mac to pair it directly
            if !store.bonjour.discoveredMacs.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("NEARBY MACS ON WI-FI")
                        .font(.system(size: 9.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))

                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(store.bonjour.discoveredMacs) { mac in
                                let isSelected = selectedBonjourMac?.id == mac.id
                                Button {
                                    PlatformHaptics.lightImpact()
                                    selectedBonjourMac = mac
                                    peerNodeName = mac.displayName
                                    peerNodeId = Self.slugifyNodeId(mac.displayName)
                                } label: {
                                    VibemuxGlassCard(
                                        cornerRadius: 10,
                                        padding: 8,
                                        tint: isSelected ? VibemuxTheme.emerald : nil
                                    ) {
                                        HStack(spacing: 6) {
                                            Image(systemName: "laptopcomputer")
                                                .font(.system(size: 10.5, weight: .semibold))
                                                .foregroundStyle(isSelected ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                                            VStack(alignment: .leading, spacing: 1) {
                                                Text(mac.displayName)
                                                    .font(.system(size: 11, weight: .semibold))
                                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                                    .lineLimit(1)
                                                if let url = mac.baseURL {
                                                    Text(url)
                                                        .font(.system(size: 9.5, design: .monospaced))
                                                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                                        .lineLimit(1)
                                                }
                                            }
                                        }
                                    }
                                }
                                .buttonStyle(.plain)
                                .fixedSize()
                            }
                        }
                    }
                }
            }

            if let mac = selectedBonjourMac {
                VibemuxGlassCard(cornerRadius: 10, padding: 9, tint: VibemuxTheme.emerald) {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Selected: \(mac.displayName)")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text(mac.baseURL ?? "Resolving address…")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        }
                        Spacer()
                        VibemuxGlassTextField("Pairing Code (VBM-…)", text: $bonjourPairCode, monospaced: true, compact: true)
                            .frame(width: 175)
                            #if os(iOS)
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            #endif
                    }
                }
            }

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Or paste a pairing link")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    VibemuxGlassButton("Paste", systemImage: "doc.on.clipboard", compact: true) {
                        if let clip = PlatformClipboard.read()?.trimmingCharacters(in: .whitespacesAndNewlines),
                           !clip.isEmpty
                        {
                            peerPairingUrl = clip
                        }
                    }
                }

                VibemuxGlassTextField(
                    "Paste pairing link…",
                    text: $peerPairingUrl,
                    icon: "link",
                    monospaced: true,
                    compact: true
                )
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                #endif
            }

            HStack(spacing: 8) {
                VibemuxGlassTextField("Optional Name (e.g. Mac Studio)", text: $peerNodeName, compact: true)
                VibemuxGlassTextField("Optional ID (e.g. mac-studio)", text: $peerNodeId, monospaced: true, compact: true)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) {
                        showPairPeerMac = false
                        selectedBonjourMac = nil
                        bonjourPairCode = ""
                    }
                }
                .vibemuxPillButton(compact: true)

                Button {
                    PlatformHaptics.lightImpact()
                    Task {
                        if await store.pairPeerNode(
                            pairingUrl: effectivePairingUrl,
                            id: peerNodeId.isEmpty ? nil : peerNodeId,
                            name: peerNodeName.isEmpty ? nil : peerNodeName,
                            kind: .mac
                        ) != nil {
                            peerPairingUrl = ""
                            peerNodeId = ""
                            peerNodeName = ""
                            selectedBonjourMac = nil
                            bonjourPairCode = ""
                            showPairPeerMac = false
                        }
                    }
                } label: {
                    if store.isPairingPeerNode {
                        ProgressView().controlSize(.mini)
                    } else {
                        Label("Pair Peer Mac", systemImage: "link.badge.plus")
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(effectivePairingUrl.isEmpty || store.isPairingPeerNode)
            }
            .padding(.top, 2)
        } trailing: {
            if store.bonjour.isBrowsing {
                HStack(spacing: 4) {
                    ProgressView().controlSize(.mini)
                    Text("Scanning LAN")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
            }
        }
    }

    private func sshHostRow(_ host: SshHostRecord) -> some View {
        let alreadyAdded = store.nodes.contains(where: {
            $0.id.caseInsensitiveCompare(host.alias) == .orderedSame
                || $0.endpoint.caseInsensitiveCompare(host.endpoint) == .orderedSame
        })
        let isOpening = openingSshHost == host.alias

        return VibemuxGlassCard(cornerRadius: 12, padding: 11) {
            HStack(spacing: 10) {
                Image(systemName: "apple.terminal")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .frame(width: 26, height: 26)
                    .background(VibemuxTheme.hoverSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    )

                VStack(alignment: .leading, spacing: 2) {
                    Text(host.alias)
                        .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                    Text(host.connectionSummary)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer(minLength: 6)

                LiquidGlassGroup(spacing: 6) {
                    HStack(spacing: 6) {
                        VibemuxGlassButton("Setup", systemImage: "doc.text", compact: true) {
                            openBootstrapScript(host: host.alias, kind: .linuxVps)
                        }
                        .help("Show setup command for \(host.alias)")
                        .fixedSize()

                        if !alreadyAdded {
                            Button("Add") {
                                PlatformHaptics.lightImpact()
                                withAnimation(VibemuxMotion.panelSpring) {
                                    devicePreset = .sshMachine
                                    nodeId = host.alias
                                    nodeName = host.alias
                                    nodeEndpoint = host.endpoint
                                    nodeCapabilities = DevicePreset.sshMachine.defaultCapabilities
                                    showRegisterNode = true
                                    showPairPeerMac = false
                                    showDispatchForm = false
                                    showAttachMcp = false
                                }
                            }
                            .vibemuxPillButton(compact: true)
                            .fixedSize()
                        }

                        Button {
                            PlatformHaptics.lightImpact()
                            Task {
                                openingSshHost = host.alias
                                let session = await store.openSshSession(host: host.alias)
                                openingSshHost = nil
                                if let session {
                                    onOpenSshSession?(session)
                                    dismiss()
                                }
                            }
                        } label: {
                            if isOpening {
                                ProgressView().controlSize(.mini)
                            } else {
                                Label("SSH", systemImage: "terminal")
                                    .lineLimit(1)
                            }
                        }
                        .vibemuxPillButton(prominent: true, compact: true)
                        .disabled(isOpening)
                        .fixedSize()
                    }
                }
            }
        }
    }

    private func nodeRow(_ node: NodeRecord) -> some View {
        let sshTarget: String? = {
            if node.endpoint.lowercased().hasPrefix("ssh://") {
                return String(node.endpoint.dropFirst("ssh://".count))
            }
            return nil
        }()
        let ping = store.nodePingResults[node.id]
        let supportsBootstrap = sshTarget != nil
            || node.kind == .linuxVps
            || node.kind == .raspberryPi
            || node.kind == .mac

        return VibemuxGlassCard(cornerRadius: 12, padding: 11) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Image(systemName: sshTarget != nil ? "apple.terminal" : node.kind.sfSymbol)
                        .font(.system(size: 13.5))
                        .foregroundStyle(node.online ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
                        .frame(width: 24)

                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(node.name)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                .lineLimit(1)
                                .truncationMode(.tail)
                            Text(node.id)
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .lineLimit(1)
                            Text(sshTarget != nil ? "SSH" : node.kind.displayName)
                                .font(.system(size: 10, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                .lineLimit(1)
                                .fixedSize()

                            if node.hasToken == true {
                                VibemuxGlassBadge("Paired", icon: "lock.fill")
                            }

                            if let vnc = node.vncUrl, !vnc.isEmpty {
                                let isNoVNC = WebPreviewURLValidator.isEmbeddedNoVNCURL(vnc)
                                VibemuxGlassBadge(isNoVNC ? "noVNC" : "VNC", icon: "display")
                            }

                            if let ping {
                                if ping.reachable {
                                    VibemuxGlassBadge(ping.formattedLatency, tint: VibemuxTheme.emerald)
                                } else {
                                    VibemuxGlassBadge("Unreachable", tint: VibemuxTheme.rose)
                                        .help(ping.error ?? "Unable to reach node")
                                }
                            }
                        }

                        HStack(spacing: 6) {
                            if !node.endpoint.isEmpty {
                                Text(node.endpoint)
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            if !node.capabilities.isEmpty {
                                Text(node.capabilities.joined(separator: " · "))
                                    .font(.system(size: 10.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                            }
                        }
                    }

                    Spacer(minLength: 4)

                    Toggle(
                        "",
                        isOn: Binding(
                            get: { node.online },
                            set: { online in Task { await store.setNodeOnline(node.id, online: online) } }
                        )
                    )
                    .labelsHidden()
                    .toggleStyle(.switch)
                    .controlSize(.small)
                }

                // Action pill row cleanly aligned under node info
                let configuredScreenUrl = node.vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let hasConfiguredScreen = !configuredScreenUrl.isEmpty

                LiquidGlassGroup(spacing: 6) {
                    HStack(spacing: 6) {
                        Button {
                            PlatformHaptics.lightImpact()
                            if hasConfiguredScreen {
                                openRemoteScreen(for: node, rawUrl: configuredScreenUrl)
                            } else {
                                withAnimation(VibemuxMotion.panelSpring) {
                                    if editingScreenNodeId == node.id {
                                        editingScreenNodeId = nil
                                    } else {
                                        editingScreenNodeId = node.id
                                        screenUrlDraft = configuredScreenUrl
                                    }
                                }
                            }
                        } label: {
                            Label("Screen", systemImage: "display")
                        }
                        .vibemuxPillButton(compact: true, tint: hasConfiguredScreen ? VibemuxTheme.emerald : nil)
                        .fixedSize()
                        .help(
                            hasConfiguredScreen
                                ? (WebPreviewURLValidator.isEmbeddedNoVNCURL(configuredScreenUrl)
                                    ? "Open noVNC live inside Vibemux Preview"
                                    : "Open native VNC / Screen Sharing (\(configuredScreenUrl))")
                                : "Configure VNC or noVNC screen URL"
                        )

                        if hasConfiguredScreen {
                            VibemuxGlassIconButton(
                                systemImage: "slider.horizontal.3",
                                size: 24,
                                iconSize: 10,
                                accessibilityLabel: "Edit VNC / noVNC screen URL"
                            ) {
                                withAnimation(VibemuxMotion.panelSpring) {
                                    if editingScreenNodeId == node.id {
                                        editingScreenNodeId = nil
                                    } else {
                                        editingScreenNodeId = node.id
                                        screenUrlDraft = configuredScreenUrl
                                    }
                                }
                            }
                            .help("Edit VNC / noVNC screen URL")
                        }

                        if supportsBootstrap {
                            let hostArg = (sshTarget?.isEmpty == false ? sshTarget! : node.id)
                            let bootstrapKind: NodeDisplayKind = switch node.kind {
                            case .raspberryPi: .raspberryPi
                            case .mac: .mac
                            default: .linuxVps
                            }
                            VibemuxGlassButton("Setup", systemImage: "doc.text", compact: true) {
                                openBootstrapScript(host: hostArg, kind: bootstrapKind)
                            }
                            .help("Show setup command")
                            .fixedSize()
                        }

                        if let sshTarget, !sshTarget.isEmpty {
                            VibemuxGlassButton("SSH", systemImage: "terminal", compact: true) {
                                Task {
                                    openingSshHost = sshTarget
                                    let session = await store.openSshSession(host: sshTarget)
                                    openingSshHost = nil
                                    if let session {
                                        onOpenSshSession?(session)
                                        dismiss()
                                    }
                                }
                            }
                            .fixedSize()
                        }

                        Spacer(minLength: 0)
                    }
                    .padding(.leading, 34)
                }

                if let ping, !ping.detectedClis.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 5) {
                            Text("CLI:")
                                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            ForEach(ping.detectedClis, id: \.self) { cli in
                                VibemuxGlassBadge(cli, tint: VibemuxTheme.emerald)
                            }
                        }
                        .padding(.leading, 34)
                    }
                } else if let ping, !ping.reachable, let err = ping.error, !err.isEmpty {
                    Text(err)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.rose.opacity(0.9))
                        .lineLimit(2)
                        .padding(.leading, 34)
                }

                if editingScreenNodeId == node.id {
                    inlineScreenUrlEditor(for: node)
                }
            }
        }
    }

    private func openRemoteScreen(for node: NodeRecord, rawUrl: String) {
        if WebPreviewURLValidator.isEmbeddedNoVNCURL(rawUrl) {
            store.openWebPreview(url: rawUrl, title: "\(node.name) · Screen")
            dismiss()
            return
        }
        if let vnc = WebPreviewURLValidator.validatedScreenURL(rawUrl) {
            openURL(vnc)
        } else {
            store.showBanner(.error, "Invalid screen URL: \(rawUrl)")
        }
    }

    private func inlineScreenUrlEditor(for node: NodeRecord) -> some View {
        let trimmed = screenUrlDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        let isValidOrEmpty = trimmed.isEmpty || WebPreviewURLValidator.validatedScreenURL(trimmed) != nil

        return VibemuxGlassCard(cornerRadius: 10, padding: 10) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "display")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Text("REMOTE SCREEN URL")
                        .font(.system(size: 9.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }

                HStack(spacing: 6) {
                    VibemuxGlassTextField(
                        "vnc://host.local or https://host/vnc.html",
                        text: $screenUrlDraft,
                        icon: "display",
                        monospaced: true,
                        compact: true
                    )
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    #endif

                    if let existing = node.vncUrl, !existing.isEmpty {
                        Button("Clear") {
                            Task {
                                if await store.setNodeScreenUrl(nodeId: node.id, vncUrl: nil) != nil {
                                    screenUrlDraft = ""
                                    editingScreenNodeId = nil
                                }
                            }
                        }
                        .vibemuxPillButton(compact: true)
                        .disabled(store.isUpdatingNodeScreen)
                    }

                    Button("Cancel") {
                        editingScreenNodeId = nil
                    }
                    .vibemuxPillButton(compact: true)

                    Button(store.isUpdatingNodeScreen ? "Saving…" : "Save") {
                        Task {
                            if await store.setNodeScreenUrl(
                                nodeId: node.id,
                                vncUrl: trimmed.isEmpty ? nil : trimmed
                            ) != nil {
                                editingScreenNodeId = nil
                            }
                        }
                    }
                    .vibemuxPillButton(prominent: true, compact: true)
                    .disabled(!isValidOrEmpty || store.isUpdatingNodeScreen)
                }

                if !isValidOrEmpty {
                    Text("Use a vnc://, http://, or https:// address.")
                        .font(.system(size: 10.5))
                        .foregroundStyle(VibemuxTheme.amber)
                }
            }
        }
        .padding(.leading, 34)
    }

    private func mcpRow(_ mcp: McpAttachmentRecord) -> some View {
        let tint = VibemuxTheme.mcpColor(for: mcp.kind)

        return VibemuxGlassCard(cornerRadius: 12, padding: 11) {
            HStack(spacing: 10) {
                Image(systemName: mcp.kind.sfSymbol)
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(tint)
                    .frame(width: 26, height: 26)
                    .background(VibemuxTheme.hoverSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 7, style: .continuous)
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                    )

                VStack(alignment: .leading, spacing: 2.5) {
                    HStack(spacing: 6) {
                        Text(mcp.name.isEmpty ? mcp.kind.displayName : mcp.name)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                            .truncationMode(.tail)

                        VibemuxGlassBadge(mcp.kind.rawValue)

                        Text(mcp.transport.displayName)
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                            .fixedSize()
                    }

                    Text(mcp.commandOrUrl)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                }

                Spacer(minLength: 4)

                if mcp.toolsCount > 0 {
                    VibemuxGlassBadge("\(mcp.toolsCount) tools")
                }
            }
        }
    }

    private func taskRow(_ task: BridgeTaskRecord, highlightApproval: Bool) -> some View {
        VibemuxGlassCard(cornerRadius: 12, padding: 11, tint: highlightApproval ? VibemuxTheme.amber : nil) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                        .font(.system(size: 12, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer(minLength: 4)
                    VibemuxGlassBadge(task.status.displayName, tint: taskColor(task.status))
                }

                Text(task.prompt)
                    .font(.system(size: 12))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme).opacity(0.92))
                    .lineLimit(3)

                if !task.response.isEmpty {
                    Text(task.response)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .lineLimit(2)
                }

                if highlightApproval {
                    LiquidGlassGroup(spacing: 8) {
                        HStack(spacing: 8) {
                            Button("Approve") {
                                PlatformHaptics.success()
                                Task { await store.approveBridgeTask(task.id) }
                            }
                            .vibemuxPillButton(prominent: true, compact: true, tint: VibemuxTheme.emerald)

                            Button("Reject") {
                                PlatformHaptics.warning()
                                Task { await store.rejectBridgeTask(task.id) }
                            }
                            .vibemuxPillButton(destructive: true, compact: true)

                            Spacer()
                            Text(VibemuxFormat.relativeTime(fromEpochMs: task.createdAt))
                                .font(.system(size: 10.5))
                                .foregroundStyle(VibemuxTheme.tertiaryInk(for: colorScheme))
                        }
                    }
                    .padding(.top, 2)
                }
            }
        }
    }

    private func taskColor(_ status: BridgeTaskDisplayStatus) -> Color {
        switch status {
        case .pendingApproval: VibemuxTheme.amber
        case .queued, .running: VibemuxTheme.workingBlue
        case .completed: VibemuxTheme.emerald
        case .failed, .rejected: VibemuxTheme.rose
        }
    }

    private var registerNodeCard: some View {
        let presetBinding = Binding<DevicePreset>(
            get: { devicePreset },
            set: { next in
                devicePreset = next
                nodeCapabilities = next.defaultCapabilities
            }
        )

        return VibemuxGlassSection("Add Device", icon: "laptopcomputer.badge.plus") {
            // 5-preset device type segmented switcher
            ScrollView(.horizontal, showsIndicators: false) {
                VibemuxGlassSegmentedControl(
                    options: DevicePreset.allCases,
                    selection: presetBinding,
                    size: .compact,
                    icon: { $0.sfSymbol }
                ) { $0.rawValue }
            }

            // 1-click quick-fill from ~/.ssh/config hosts
            if !store.sshHosts.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Quick-fill from ~/.ssh/config:")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(store.sshHosts) { host in
                                VibemuxGlassButton(host.alias, systemImage: "apple.terminal", compact: true) {
                                    devicePreset = .sshMachine
                                    nodeId = host.alias
                                    nodeName = host.alias
                                    nodeEndpoint = host.endpoint
                                    nodeCapabilities = DevicePreset.sshMachine.defaultCapabilities
                                }
                                .fixedSize()
                            }
                        }
                    }
                }
            }

            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Name")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("e.g. Mac Studio or Linux VPS", text: $nodeName, compact: true)
                }
                GridRow {
                    Text("Address")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField(devicePreset.endpointPlaceholder, text: $nodeEndpoint, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("ID (optional)")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("Auto-generated from name", text: $nodeId, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Agents")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("claude,codex,shell", text: $nodeCapabilities, monospaced: true, compact: true)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
            }

            HStack(spacing: 8) {
                if nodeEndpoint.lowercased().hasPrefix("ssh://") || devicePreset == .sshMachine {
                    let targetHost = nodeEndpoint.lowercased().hasPrefix("ssh://")
                        ? String(nodeEndpoint.dropFirst("ssh://".count))
                        : nodeId.trimmingCharacters(in: .whitespacesAndNewlines)
                    VibemuxGlassButton("Open SSH Terminal", systemImage: "terminal", compact: true) {
                        Task {
                            if let session = await store.openSshSession(host: targetHost) {
                                onOpenSshSession?(session)
                                dismiss()
                            }
                        }
                    }
                    .disabled(targetHost.isEmpty)
                }

                Spacer()

                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) { showRegisterNode = false }
                }
                .vibemuxPillButton(compact: true)

                Button("Add Device") {
                    let caps = nodeCapabilities
                        .split(separator: ",")
                        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .filter { !$0.isEmpty }
                    let cleanedName = nodeName.trimmingCharacters(in: .whitespacesAndNewlines)
                    let rawId = nodeId.trimmingCharacters(in: .whitespacesAndNewlines)
                    let cleanedId = rawId.isEmpty ? Self.slugifyNodeId(cleanedName) : rawId
                    let cleanedEndpoint: String = {
                        let raw = nodeEndpoint.trimmingCharacters(in: .whitespacesAndNewlines)
                        if devicePreset == .sshMachine && !raw.isEmpty && !raw.contains("://") {
                            return "ssh://\(raw)"
                        }
                        if devicePreset == .sshMachine && raw.isEmpty && !cleanedId.isEmpty {
                            return "ssh://\(cleanedId)"
                        }
                        return raw
                    }()
                    Task {
                        if await store.registerNode(
                            id: cleanedId,
                            name: cleanedName.isEmpty ? cleanedId : cleanedName,
                            kind: devicePreset.nodeKind,
                            endpoint: cleanedEndpoint,
                            capabilities: caps
                        ) {
                            nodeId = ""
                            nodeName = ""
                            nodeEndpoint = ""
                            showRegisterNode = false
                        }
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(
                    nodeId.trimmingCharacters(in: .whitespaces).isEmpty
                        && nodeName.trimmingCharacters(in: .whitespaces).isEmpty
                )
            }
            .padding(.top, 2)
        }
    }

    private var dispatchCard: some View {
        VibemuxGlassSection("Run Remote Task", icon: "paperplane") {
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Device")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    if store.nodes.isEmpty {
                        VibemuxGlassTextField("device-id", text: $targetNodeId, monospaced: true, compact: true)
                    } else {
                        Picker("Device", selection: $targetNodeId) {
                            ForEach(store.nodes) { n in Text("\(n.name) (\(n.id))").tag(n.id) }
                        }
                        .labelsHidden()
                        .pickerStyle(.menu)
                    }
                }
                GridRow {
                    Text("Agent")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("codex / claude / agy", text: $targetHarness, monospaced: true, compact: true)
                }
                GridRow {
                    Text("Task")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("Instruction to run remotely…", text: $dispatchPrompt, compact: true)
                }
                GridRow {
                    Text("Approval")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Toggle("Ask before running", isOn: $requiresApproval)
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                }
            }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) { showDispatchForm = false }
                }
                .vibemuxPillButton(compact: true)

                Button("Dispatch") {
                    Task {
                        if await store.dispatchBridgeTask(
                            targetNodeId: targetNodeId.trimmingCharacters(in: .whitespacesAndNewlines),
                            targetHarness: targetHarness.trimmingCharacters(in: .whitespacesAndNewlines),
                            prompt: dispatchPrompt.trimmingCharacters(in: .whitespacesAndNewlines),
                            requiresApproval: requiresApproval
                        ) {
                            dispatchPrompt = ""
                            showDispatchForm = false
                        }
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(targetNodeId.isEmpty || dispatchPrompt.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.top, 2)
        }
    }

    private var attachMcpCard: some View {
        VibemuxGlassSection("Attach MCP Server", icon: "waveform") {
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Kind")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Picker("Kind", selection: $mcpKind) {
                        ForEach(McpAttachmentKind.allCases) { k in
                            Label(k.displayName, systemImage: k.sfSymbol).tag(k)
                        }
                    }
                    .labelsHidden()
                    .pickerStyle(.menu)
                    .onChange(of: mcpKind) { _, next in
                        switch next {
                        case .bluebox:
                            mcpName = "Bluebox Voice"
                            mcpTransport = .http
                            mcpCommandOrUrl = "http://127.0.0.1:4290/mcp"
                        case .nubstack:
                            mcpName = "Nubstack"
                            mcpTransport = .stdio
                            mcpCommandOrUrl = "nubstack mcp"
                        case .smthrs:
                            mcpName = "Smthrs"
                            mcpTransport = .stdio
                            mcpCommandOrUrl = "smthrs mcp serve"
                        case .custom:
                            mcpName = ""
                            mcpCommandOrUrl = ""
                        }
                    }
                }
                GridRow {
                    Text("Name")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField("e.g. Bluebox Voice", text: $mcpName, compact: true)
                }
                GridRow {
                    Text("Transport")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassSegmentedControl(
                        options: McpTransportKind.allCases,
                        selection: $mcpTransport,
                        size: .compact
                    ) { $0.displayName }
                }
                GridRow {
                    Text(mcpTransport == .http ? "Endpoint" : "Command")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    VibemuxGlassTextField(
                        mcpTransport == .http ? "http://127.0.0.1:4290/mcp" : "nubstack mcp",
                        text: $mcpCommandOrUrl,
                        monospaced: true,
                        compact: true
                    )
                }
            }

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") {
                    withAnimation(VibemuxMotion.panelSpring) { showAttachMcp = false }
                }
                .vibemuxPillButton(compact: true)

                Button("Attach") {
                    Task {
                        if await store.attachMcpServer(
                            kind: mcpKind,
                            name: mcpName,
                            transport: mcpTransport,
                            commandOrUrl: mcpCommandOrUrl
                        ) {
                            showAttachMcp = false
                        }
                    }
                }
                .vibemuxPillButton(prominent: true, compact: true)
                .disabled(mcpName.trimmingCharacters(in: .whitespaces).isEmpty || mcpCommandOrUrl.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(.top, 2)
        }
    }
}

// MARK: - Read-Only Node Bootstrap Setup Script Sheet (Linux VPS / Raspberry Pi / Mac)

private struct NodeBootstrapScriptSheetView: View {
    @Bindable var store: VibemuxStore
    let initialHost: String
    @State private var selectedKind: NodeDisplayKind
    @State private var copiedInstall = false
    @State private var copiedService = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    private let supportedKinds: [NodeDisplayKind] = [.linuxVps, .raspberryPi, .mac]

    init(store: VibemuxStore, initialHost: String, initialKind: NodeDisplayKind) {
        self.store = store
        self.initialHost = initialHost
        let normalized: NodeDisplayKind = switch initialKind {
        case .linuxVps, .raspberryPi, .mac: initialKind
        default: .linuxVps
        }
        _selectedKind = State(initialValue: normalized)
    }

    private var script: NodeBootstrapScriptResponse? {
        guard let active = store.activeBootstrapScript,
              active.host == initialHost
        else { return nil }
        return active
    }

    var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            VibemuxSheetHeader(
                "Setup · \(initialHost)",
                subtitle: "Copy-and-paste install command for this machine"
            )
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VibemuxGlassSegmentedControl(
                        options: supportedKinds,
                        selection: $selectedKind,
                        fullWidth: true
                    ) { $0.displayName }
                    .onChange(of: selectedKind) { _, nextKind in
                        Task {
                            _ = await store.fetchNodeBootstrapScript(host: initialHost, kind: nextKind)
                        }
                    }

                    if store.isLoadingBootstrapScript && script == nil {
                        VibemuxGlassCard(cornerRadius: 12, padding: 24) {
                            HStack(spacing: 8) {
                                ProgressView().controlSize(.small)
                                Text("Generating setup script for \(initialHost)…")
                                    .font(.system(size: 12))
                                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                            }
                            .frame(maxWidth: .infinity, alignment: .center)
                        }
                    } else if let script {
                        VibemuxGlassSection("Install Command", icon: "terminal") {
                            ScrollView(.horizontal, showsIndicators: false) {
                                Text(script.installCommand)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .textSelection(.enabled)
                                    .padding(10)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(VibemuxTheme.terminalSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )
                        } trailing: {
                            Button {
                                PlatformClipboard.copy(script.installCommand)
                                PlatformHaptics.lightImpact()
                                copiedInstall = true
                                Task {
                                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                                    copiedInstall = false
                                }
                            } label: {
                                Label(copiedInstall ? "Copied" : "Copy Command", systemImage: copiedInstall ? "checkmark" : "doc.on.doc")
                            }
                            .vibemuxPillButton(
                                prominent: true,
                                compact: true,
                                tint: copiedInstall ? VibemuxTheme.emerald : nil
                            )
                        }

                        VibemuxGlassSection("Service File · \(script.serviceFileName)", icon: "doc.text") {
                            ScrollView([.horizontal, .vertical], showsIndicators: true) {
                                Text(script.serviceContent)
                                    .font(.system(size: 11, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                            }
                            .frame(minHeight: 140, maxHeight: 230)
                            .background(VibemuxTheme.terminalSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 9, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                            )
                        } trailing: {
                            Button {
                                PlatformClipboard.copy(script.serviceContent)
                                PlatformHaptics.lightImpact()
                                copiedService = true
                                Task {
                                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                                    copiedService = false
                                }
                            } label: {
                                Label(copiedService ? "Copied" : "Copy Service", systemImage: copiedService ? "checkmark" : "doc.on.doc")
                            }
                            .vibemuxPillButton(
                                compact: true,
                                tint: copiedService ? VibemuxTheme.emerald : nil
                            )
                        }

                        if !script.notes.isEmpty {
                            VibemuxGlassSection("Notes", icon: "info.circle") {
                                ForEach(script.notes, id: \.self) { note in
                                    HStack(alignment: .top, spacing: 6) {
                                        Text("•")
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                        Text(note)
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                    } else {
                        VibemuxGlassCard(cornerRadius: 12, padding: 18) {
                            Text("Unable to load setup script for \(initialHost).")
                                .font(.system(size: 12))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .frame(maxWidth: .infinity, alignment: .center)
                        }
                    }
                }
                .padding(16)
            }
        }
        .background(VibemuxTheme.canvasBackground(for: colorScheme))
        #if os(macOS)
        .frame(width: 590, height: 520)
        #else
        .navigationTitle("Setup \(initialHost)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") { dismiss() }
            }
        }
        #endif
    }
}
