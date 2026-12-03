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
            case .mac: "http://100.x.y.z:4390 or ssh://macbook-pro"
            case .windowsPc: "http://100.x.y.z:4390 or ssh://win-pc"
            case .linuxVps: "ssh://vps-alias or http://100.x.y.z:4390"
            case .raspberryPi: "ssh://pi@raspberrypi.local"
            case .sshMachine: "ssh://elizavps"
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

    // Wave E: Inline VNC / noVNC Screen URL editor state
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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Devices, SSH & Approvals")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Multi-Mac, PC, Linux VPS, SSH machines & human approvals")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)

                addActionMenu
                    .menuStyle(.button)
                    .controlSize(.small)
                    .fixedSize()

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

            Divider().opacity(0.35)
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    safetyPostureCard

                    if showPairPeerMac { pairPeerMacCard }
                    if showRegisterNode { registerNodeCard }
                    if showDispatchForm { dispatchCard }
                    if showAttachMcp { attachMcpCard }

                    // Pending Human Approvals (always surfaced first!)
                    if !store.pendingApprovals.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 6) {
                                Image(systemName: "hand.raised.fill")
                                    .font(.system(size: 11.5))
                                    .foregroundStyle(VibemuxTheme.amber)
                                Text("Pending Approvals (\(store.pendingApprovals.count))")
                                    .font(.system(size: 12.5, weight: .semibold))
                            }
                            ForEach(store.pendingApprovals) { task in
                                taskRow(task, highlightApproval: true)
                            }
                        }
                    }

                    // Mesh Nodes / Devices
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Text("DEVICES & MESH NODES (\(store.nodes.count))")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)
                            Spacer(minLength: 4)

                            Button {
                                PlatformHaptics.lightImpact()
                                withAnimation(.easeInOut(duration: 0.16)) {
                                    showPairPeerMac.toggle()
                                    if showPairPeerMac {
                                        showRegisterNode = false
                                        showDispatchForm = false
                                        showAttachMcp = false
                                    }
                                }
                            } label: {
                                Label("Pair Peer Mac", systemImage: "laptopcomputer.and.arrow.down")
                                    .font(.system(size: 11, weight: .semibold))
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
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
                                            .font(.system(size: 10.5, weight: .semibold))
                                    }
                                    Text(store.isPingingNodes ? "Pinging…" : "Ping All")
                                        .font(.system(size: 11, weight: .semibold))
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(VibemuxTheme.emerald)
                            .controlSize(.small)
                            .disabled(store.isPingingNodes || store.nodes.isEmpty)
                            .fixedSize()
                        }

                        if store.nodes.isEmpty {
                            Text("No remote devices added yet. Pair another Mac or click Add → Add Device to connect a PC, Linux VPS, Raspberry Pi, or SSH box.")
                                .font(.system(size: 12))
                                .foregroundStyle(.tertiary)
                                .padding(.vertical, 6)
                        } else {
                            ForEach(store.nodes) { node in
                                nodeRow(node)
                            }
                        }
                    }

                    // Auto-discovered SSH Hosts (~/.ssh/config)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("SSH MACHINES (~/.SSH/CONFIG)")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)
                            Spacer()
                            if store.isLoadingSshHosts {
                                ProgressView().controlSize(.mini)
                            } else {
                                Button {
                                    Task { await store.refreshSshHosts() }
                                } label: {
                                    Image(systemName: "arrow.clockwise")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                                .help("Rescan ~/.ssh/config")
                            }
                        }

                        if store.sshHosts.isEmpty {
                            Text("No hosts found in ~/.ssh/config.")
                                .font(.system(size: 12))
                                .foregroundStyle(.tertiary)
                                .padding(.vertical, 4)
                        } else {
                            ForEach(store.sshHosts) { host in
                                sshHostRow(host)
                            }
                        }
                    }

                    // Attached MCP Servers (Bluebox, Nubstack, Smthrs, Custom)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("MCP SERVERS (\(store.mcpAttachments.count))")
                            .font(.system(size: 10.5, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(.secondary)

                        if store.mcpAttachments.isEmpty {
                            Text("No MCP servers attached. Attach Bluebox (:4290), Nubstack, or Smthrs.")
                                .font(.system(size: 12))
                                .foregroundStyle(.tertiary)
                                .padding(.vertical, 6)
                        } else {
                            ForEach(store.mcpAttachments) { mcp in
                                mcpRow(mcp)
                            }
                        }
                    }

                    // Bridge Tasks History
                    let otherTasks = store.tasks.filter { $0.status != .pendingApproval }
                    if !otherTasks.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("RECENT BRIDGE TASKS")
                                .font(.system(size: 10.5, weight: .semibold))
                                .tracking(0.5)
                                .foregroundStyle(.secondary)

                            ForEach(otherTasks.prefix(20)) { task in
                                taskRow(task, highlightApproval: false)
                            }
                        }
                    }
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: isPopover ? 520 : 640, height: isPopover ? 500 : 580)
        #else
        .navigationTitle("Devices & SSH")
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
    }

    private var safetyPostureCard: some View {
        let posture = store.safetyPosture
        let tint = VibemuxTheme.postureColor(for: posture)
        let isAutonomous = posture == .autonomous

        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: posture.sfSymbol)
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(tint)
                Text("SAFETY POSTURE")
                    .font(.system(size: 10.5, weight: .semibold))
                    .tracking(0.5)
                    .foregroundStyle(.secondary)
                Spacer()
                if store.isUpdatingPosture {
                    ProgressView().controlSize(.mini)
                } else {
                    Text(posture.displayName)
                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                        .foregroundStyle(tint)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(tint.opacity(0.15), in: Capsule())
                }
            }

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
                ForEach(SafetyPosture.allCases) { mode in
                    Text(mode.displayName).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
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
                    .foregroundStyle(isAutonomous ? VibemuxTheme.amber : .secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .background(
            isAutonomous
                ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.12 : 0.14)
                : VibemuxTheme.subtleFill(for: colorScheme),
            in: RoundedRectangle(cornerRadius: 11, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 11, style: .continuous)
                .strokeBorder(
                    isAutonomous ? VibemuxTheme.amber.opacity(0.45) : VibemuxTheme.hairline(for: colorScheme),
                    lineWidth: isAutonomous ? 1 : 0.75
                )
        )
    }

    private var addActionMenu: some View {
        Menu {
            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    showPairPeerMac.toggle()
                    if showPairPeerMac {
                        showRegisterNode = false
                        showDispatchForm = false
                        showAttachMcp = false
                    }
                }
            } label: {
                Label("Pair Peer Mac", systemImage: "laptopcomputer.and.arrow.down")
            }

            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    showRegisterNode.toggle()
                    if showRegisterNode {
                        showPairPeerMac = false
                        showDispatchForm = false
                        showAttachMcp = false
                    }
                }
            } label: {
                Label("Add Device / SSH Machine", systemImage: "laptopcomputer.badge.plus")
            }

            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    showDispatchForm.toggle()
                    if showDispatchForm {
                        showPairPeerMac = false
                        showRegisterNode = false
                        showAttachMcp = false
                        if targetNodeId.isEmpty { targetNodeId = store.nodes.first?.id ?? "" }
                    }
                }
            } label: {
                Label("Dispatch Remote Prompt", systemImage: "paperplane")
            }

            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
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
            Label("Add", systemImage: "plus")
                .font(.system(size: 11.5, weight: .medium))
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

        return VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 8) {
                Image(systemName: "laptopcomputer.and.arrow.down")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.cyan)
                Text("Pair Peer Mac")
                    .font(.system(size: 13, weight: .semibold))
                Spacer()
                if store.bonjour.isBrowsing {
                    HStack(spacing: 4) {
                        ProgressView().controlSize(.mini)
                        Text("Scanning LAN")
                            .font(.system(size: 10.5))
                            .foregroundStyle(.secondary)
                    }
                }
            }

            // Tap a Bonjour-discovered Mac to pair it directly
            if !store.bonjour.discoveredMacs.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("NEARBY MACS ON WI-FI (TAP TO SELECT)")
                        .font(.system(size: 9.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(.secondary)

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
                                    HStack(spacing: 5) {
                                        Image(systemName: "laptopcomputer")
                                            .font(.system(size: 10.5, weight: .semibold))
                                            .foregroundStyle(isSelected ? VibemuxTheme.emerald : VibemuxTheme.cyan)
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(mac.displayName)
                                                .font(.system(size: 11, weight: .semibold))
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                            if let url = mac.baseURL {
                                                Text(url)
                                                    .font(.system(size: 9.5, design: .monospaced))
                                                    .foregroundStyle(.secondary)
                                                    .lineLimit(1)
                                            }
                                        }
                                    }
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 5)
                                    .background(
                                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                                            .fill(
                                                isSelected
                                                    ? VibemuxTheme.emerald.opacity(0.16)
                                                    : VibemuxTheme.subtleFill(for: colorScheme)
                                            )
                                    )
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                                            .strokeBorder(
                                                isSelected ? VibemuxTheme.emerald.opacity(0.45) : VibemuxTheme.hairline(for: colorScheme),
                                                lineWidth: 0.75
                                            )
                                    )
                                }
                                .buttonStyle(.plain)
                                .fixedSize()
                            }
                        }
                    }
                }
            }

            if let mac = selectedBonjourMac {
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Selected: \(mac.displayName)")
                            .font(.system(size: 11.5, weight: .semibold))
                        Text(mac.baseURL ?? "Resolving address…")
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    TextField("Pairing Code (VBM-…)", text: $bonjourPairCode)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 11.5, design: .monospaced))
                        .frame(width: 170)
                        #if os(iOS)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        #endif
                }
                .padding(8)
                .background(VibemuxTheme.emerald.opacity(0.08), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Or paste Peer Mac Pairing URL")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button {
                        if let clip = PlatformClipboard.read()?.trimmingCharacters(in: .whitespacesAndNewlines),
                           !clip.isEmpty
                        {
                            peerPairingUrl = clip
                        }
                    } label: {
                        Label("Paste", systemImage: "doc.on.clipboard")
                            .font(.system(size: 10.5, weight: .medium))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                }

                TextField("http://100.x.y.z:4390/#pair=… or vibemux://pair#pair=…", text: $peerPairingUrl)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 11.5, design: .monospaced))
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    #endif
            }

            HStack(spacing: 8) {
                TextField("Optional Name (e.g. Mac Studio)", text: $peerNodeName)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 11.5))
                TextField("Optional ID (e.g. mac-studio)", text: $peerNodeId)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 11.5, design: .monospaced))
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    #endif
            }

            HStack {
                Spacer()
                Button("Cancel") {
                    showPairPeerMac = false
                    selectedBonjourMac = nil
                    bonjourPairCode = ""
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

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
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.cyan)
                .controlSize(.small)
                .disabled(effectivePairingUrl.isEmpty || store.isPairingPeerNode)
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(VibemuxTheme.cyan.opacity(0.28), lineWidth: 0.75)
        )
    }

    private func sshHostRow(_ host: SshHostRecord) -> some View {
        let alreadyAdded = store.nodes.contains(where: {
            $0.id.caseInsensitiveCompare(host.alias) == .orderedSame
                || $0.endpoint.caseInsensitiveCompare(host.endpoint) == .orderedSame
        })
        let isOpening = openingSshHost == host.alias

        return HStack(spacing: 10) {
            Image(systemName: "apple.terminal")
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(VibemuxTheme.cyan)
                .frame(width: 24, height: 24)
                .background(VibemuxTheme.cyan.opacity(0.14), in: RoundedRectangle(cornerRadius: 6, style: .continuous))

            VStack(alignment: .leading, spacing: 2) {
                Text(host.alias)
                    .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                    .lineLimit(1)
                Text(host.connectionSummary)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }

            Spacer(minLength: 6)

            Button {
                PlatformHaptics.lightImpact()
                openBootstrapScript(host: host.alias, kind: .linuxVps)
            } label: {
                Label("Setup Script", systemImage: "doc.text")
                    .font(.system(size: 10.5, weight: .semibold))
                    .lineLimit(1)
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .fixedSize()

            if !alreadyAdded {
                Button("Add Device") {
                    PlatformHaptics.lightImpact()
                    withAnimation(.easeInOut(duration: 0.16)) {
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
                .buttonStyle(.bordered)
                .controlSize(.small)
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
                    Label("Open SSH Terminal", systemImage: "terminal")
                        .font(.system(size: 11, weight: .semibold))
                        .lineLimit(1)
                }
            }
            .buttonStyle(.borderedProminent)
            .tint(VibemuxTheme.cyan)
            .controlSize(.small)
            .disabled(isOpening)
            .fixedSize()
        }
        .padding(10)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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

        return VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 10) {
                Image(systemName: sshTarget != nil ? "apple.terminal" : node.kind.sfSymbol)
                    .font(.system(size: 14))
                    .foregroundStyle(node.online ? VibemuxTheme.emerald : .secondary)
                    .frame(width: 22)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(node.name)
                            .font(.system(size: 13, weight: .semibold))
                            .lineLimit(1)
                            .truncationMode(.tail)
                        Text(node.id)
                            .font(.system(size: 10.5, design: .monospaced))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Text(sshTarget != nil ? "SSH" : node.kind.displayName)
                            .font(.system(size: 10, design: .monospaced))
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                            .fixedSize()

                        if node.hasToken == true {
                            HStack(spacing: 3) {
                                Image(systemName: "lock.fill")
                                    .font(.system(size: 8))
                                Text("Paired")
                                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            }
                            .foregroundStyle(VibemuxTheme.cyan)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(VibemuxTheme.cyan.opacity(0.14), in: Capsule())
                            .fixedSize()
                        }

                        if let vnc = node.vncUrl, !vnc.isEmpty {
                            let isNoVNC = WebPreviewURLValidator.isEmbeddedNoVNCURL(vnc)
                            HStack(spacing: 3) {
                                Image(systemName: "display")
                                    .font(.system(size: 8))
                                Text(isNoVNC ? "noVNC" : "VNC")
                                    .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            }
                            .foregroundStyle(isNoVNC ? VibemuxTheme.cyan : VibemuxTheme.violet)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background((isNoVNC ? VibemuxTheme.cyan : VibemuxTheme.violet).opacity(0.14), in: Capsule())
                            .fixedSize()
                        }

                        if let ping {
                            if ping.reachable {
                                Text(ping.formattedLatency)
                                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.emerald)
                                    .padding(.horizontal, 6.5)
                                    .padding(.vertical, 1.5)
                                    .background(VibemuxTheme.emerald.opacity(0.16), in: Capsule())
                                    .fixedSize()
                            } else {
                                Text("Unreachable")
                                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(VibemuxTheme.rose)
                                    .padding(.horizontal, 6.5)
                                    .padding(.vertical, 1.5)
                                    .background(VibemuxTheme.rose.opacity(0.14), in: Capsule())
                                    .help(ping.error ?? "Unable to reach node")
                                    .fixedSize()
                            }
                        }
                    }
                    HStack(spacing: 6) {
                        if !node.endpoint.isEmpty {
                            Text(node.endpoint)
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.tertiary)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        if !node.capabilities.isEmpty {
                            Text(node.capabilities.joined(separator: " · "))
                                .font(.system(size: 11, design: .monospaced))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        }
                    }
                }

                Spacer(minLength: 4)

                // Wave E: 1-Click Remote Screen (noVNC opens inside WebPreviewPaneView; vnc:// opens native Screen Sharing)
                let configuredScreenUrl = node.vncUrl?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let hasConfiguredScreen = !configuredScreenUrl.isEmpty
                HStack(spacing: 4) {
                    Button {
                        PlatformHaptics.lightImpact()
                        if hasConfiguredScreen {
                            openRemoteScreen(for: node, rawUrl: configuredScreenUrl)
                        } else {
                            withAnimation(.easeInOut(duration: 0.16)) {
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
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .tint(hasConfiguredScreen ? VibemuxTheme.cyan : nil)
                    .controlSize(.mini)
                    .fixedSize()
                    .help(
                        hasConfiguredScreen
                            ? (WebPreviewURLValidator.isEmbeddedNoVNCURL(configuredScreenUrl)
                                ? "Open noVNC live inside Vibemux Preview"
                                : "Open native VNC / Screen Sharing (\(configuredScreenUrl))")
                            : "Configure VNC or noVNC screen URL"
                    )

                    if hasConfiguredScreen {
                        Button {
                            PlatformHaptics.lightImpact()
                            withAnimation(.easeInOut(duration: 0.16)) {
                                if editingScreenNodeId == node.id {
                                    editingScreenNodeId = nil
                                } else {
                                    editingScreenNodeId = node.id
                                    screenUrlDraft = configuredScreenUrl
                                }
                            }
                        } label: {
                            Image(systemName: "slider.horizontal.3")
                                .font(.system(size: 9.5, weight: .semibold))
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.mini)
                        .help("Edit VNC / noVNC screen URL")
                    }
                }

                if supportsBootstrap {
                    let hostArg = (sshTarget?.isEmpty == false ? sshTarget! : node.id)
                    let bootstrapKind: NodeDisplayKind = switch node.kind {
                    case .raspberryPi: .raspberryPi
                    case .mac: .mac
                    default: .linuxVps
                    }
                    Button {
                        PlatformHaptics.lightImpact()
                        openBootstrapScript(host: hostArg, kind: bootstrapKind)
                    } label: {
                        Label("Setup Script", systemImage: "doc.text")
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                    .fixedSize()
                }

                if let sshTarget, !sshTarget.isEmpty {
                    Button {
                        PlatformHaptics.lightImpact()
                        Task {
                            openingSshHost = sshTarget
                            let session = await store.openSshSession(host: sshTarget)
                            openingSshHost = nil
                            if let session {
                                onOpenSshSession?(session)
                                dismiss()
                            }
                        }
                    } label: {
                        Label("SSH", systemImage: "terminal")
                            .font(.system(size: 10.5, weight: .semibold))
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.mini)
                    .fixedSize()
                }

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

            if let ping, !ping.detectedClis.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 5) {
                        Text("CLI:")
                            .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(.tertiary)
                        ForEach(ping.detectedClis, id: \.self) { cli in
                            Text(cli)
                                .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                .foregroundStyle(VibemuxTheme.emerald)
                                .padding(.horizontal, 6.5)
                                .padding(.vertical, 2)
                                .background(VibemuxTheme.emerald.opacity(0.12), in: Capsule())
                                .fixedSize()
                        }
                    }
                    .padding(.leading, 32)
                }
            } else if let ping, !ping.reachable, let err = ping.error, !err.isEmpty {
                Text(err)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.rose.opacity(0.9))
                    .lineLimit(2)
                    .padding(.leading, 32)
            }

            if editingScreenNodeId == node.id {
                inlineScreenUrlEditor(for: node)
            }
        }
        .padding(10)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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

        return VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                Image(systemName: "display")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.cyan)
                Text("REMOTE SCREEN URL (VNC:// OR HTTP(S):// NOVNC)")
                    .font(.system(size: 9.5, weight: .semibold))
                    .tracking(0.4)
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 6) {
                TextField("vnc://mac-studio.local or http://100.x.y.z:6080/vnc.html", text: $screenUrlDraft)
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 11.5, design: .monospaced))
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
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(store.isUpdatingNodeScreen)
                }

                Button("Cancel") {
                    editingScreenNodeId = nil
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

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
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.cyan)
                .controlSize(.small)
                .disabled(!isValidOrEmpty || store.isUpdatingNodeScreen)
            }

            if !isValidOrEmpty {
                Text("URL must start with vnc://, http://, or https://")
                    .font(.system(size: 10.5))
                    .foregroundStyle(VibemuxTheme.amber)
            }
        }
        .padding(9)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme).opacity(0.65), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .strokeBorder(VibemuxTheme.cyan.opacity(0.28), lineWidth: 0.75)
        )
        .padding(.leading, 32)
    }

    private func mcpRow(_ mcp: McpAttachmentRecord) -> some View {
        let tint = VibemuxTheme.mcpColor(for: mcp.kind)

        return HStack(spacing: 10) {
            Image(systemName: mcp.kind.sfSymbol)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(tint)
                .frame(width: 26, height: 26)
                .background(tint.opacity(0.14), in: RoundedRectangle(cornerRadius: 7, style: .continuous))

            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(mcp.name.isEmpty ? mcp.kind.displayName : mcp.name)
                        .font(.system(size: 12.5, weight: .semibold))
                        .lineLimit(1)
                        .truncationMode(.tail)

                    Text(mcp.kind.rawValue)
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(tint)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1.5)
                        .background(tint.opacity(0.14), in: Capsule())
                        .fixedSize()

                    Text(mcp.transport.displayName)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .fixedSize()
                }

                Text(mcp.commandOrUrl)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }

            Spacer(minLength: 4)

            if mcp.toolsCount > 0 {
                Text("\(mcp.toolsCount) tools")
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .fixedSize()
            }
        }
        .padding(10)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func taskRow(_ task: BridgeTaskRecord, highlightApproval: Bool) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer(minLength: 4)
                Text(task.status.displayName)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(taskColor(task.status))
                    .padding(.horizontal, 6.5)
                    .padding(.vertical, 2)
                    .background(taskColor(task.status).opacity(0.14), in: Capsule())
                    .fixedSize()
            }

            Text(task.prompt)
                .font(.system(size: 12))
                .foregroundStyle(.primary.opacity(0.92))
                .lineLimit(3)

            if !task.response.isEmpty {
                Text(task.response)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }

            if highlightApproval {
                HStack(spacing: 8) {
                    Button("Approve") {
                        PlatformHaptics.success()
                        Task { await store.approveBridgeTask(task.id) }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(VibemuxTheme.emerald)
                    .controlSize(.small)

                    Button("Reject") {
                        PlatformHaptics.warning()
                        Task { await store.rejectBridgeTask(task.id) }
                    }
                    .buttonStyle(.bordered)
                    .tint(VibemuxTheme.rose)
                    .controlSize(.small)

                    Spacer()
                    Text(VibemuxFormat.relativeTime(fromEpochMs: task.createdAt))
                        .font(.system(size: 10.5))
                        .foregroundStyle(.tertiary)
                }
                .padding(.top, 2)
            }
        }
        .padding(11)
        .background(
            highlightApproval
                ? VibemuxTheme.amber.opacity(colorScheme == .dark ? 0.12 : 0.14)
                : VibemuxTheme.subtleFill(for: colorScheme),
            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(
                    highlightApproval ? VibemuxTheme.amber.opacity(0.35) : .clear,
                    lineWidth: 1
                )
        )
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
        VStack(alignment: .leading, spacing: 12) {
            Text("Add Device")
                .font(.system(size: 13, weight: .semibold))

            // 5-preset device type bar (Mac, Windows PC, Linux / VPS, Raspberry Pi, SSH Machine)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(DevicePreset.allCases) { preset in
                        let isSelected = devicePreset == preset
                        Button {
                            PlatformHaptics.lightImpact()
                            devicePreset = preset
                            nodeCapabilities = preset.defaultCapabilities
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: preset.sfSymbol)
                                    .font(.system(size: 10.5, weight: .semibold))
                                Text(preset.rawValue)
                                    .font(.system(size: 11, weight: isSelected ? .semibold : .medium))
                                    .lineLimit(1)
                            }
                            .foregroundStyle(isSelected ? Color.accentColor : .secondary)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5.5)
                            .background(
                                Capsule(style: .continuous)
                                    .fill(isSelected ? Color.accentColor.opacity(0.16) : VibemuxTheme.subtleFill(for: colorScheme))
                            )
                            .overlay(
                                Capsule(style: .continuous)
                                    .strokeBorder(isSelected ? Color.accentColor.opacity(0.45) : .clear, lineWidth: 0.75)
                            )
                        }
                        .buttonStyle(.plain)
                        .fixedSize()
                    }
                }
            }

            // 1-click quick-fill from ~/.ssh/config hosts
            if !store.sshHosts.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("Quick-fill from ~/.ssh/config:")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(.secondary)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(store.sshHosts) { host in
                                Button {
                                    PlatformHaptics.lightImpact()
                                    devicePreset = .sshMachine
                                    nodeId = host.alias
                                    nodeName = host.alias
                                    nodeEndpoint = host.endpoint
                                    nodeCapabilities = DevicePreset.sshMachine.defaultCapabilities
                                } label: {
                                    HStack(spacing: 4) {
                                        Image(systemName: "apple.terminal")
                                            .font(.system(size: 9.5))
                                            .foregroundStyle(VibemuxTheme.cyan)
                                        Text(host.alias)
                                            .font(.system(size: 11, weight: .medium, design: .monospaced))
                                    }
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 4)
                                    .background(VibemuxTheme.cyan.opacity(0.12), in: Capsule())
                                }
                                .buttonStyle(.plain)
                                .fixedSize()
                            }
                        }
                    }
                }
            }

            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Device ID").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. macbook-pro or elizavps", text: $nodeId)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Name").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. MacBook Pro M4 / Eliza VPS", text: $nodeName)
                        .textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Endpoint").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField(devicePreset.endpointPlaceholder, text: $nodeEndpoint)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
                GridRow {
                    Text("Harnesses").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("claude,codex,shell", text: $nodeCapabilities)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12, design: .monospaced))
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        #endif
                }
            }

            HStack {
                if nodeEndpoint.lowercased().hasPrefix("ssh://") || devicePreset == .sshMachine {
                    let targetHost = nodeEndpoint.lowercased().hasPrefix("ssh://")
                        ? String(nodeEndpoint.dropFirst("ssh://".count))
                        : nodeId.trimmingCharacters(in: .whitespacesAndNewlines)
                    Button {
                        PlatformHaptics.lightImpact()
                        Task {
                            if let session = await store.openSshSession(host: targetHost) {
                                onOpenSshSession?(session)
                                dismiss()
                            }
                        }
                    } label: {
                        Label("Open SSH Terminal", systemImage: "terminal")
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(targetHost.isEmpty)
                }

                Spacer()

                Button("Cancel") { showRegisterNode = false }.buttonStyle(.bordered).controlSize(.small)
                Button("Add Device") {
                    let caps = nodeCapabilities
                        .split(separator: ",")
                        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .filter { !$0.isEmpty }
                    let cleanedId = nodeId.trimmingCharacters(in: .whitespacesAndNewlines)
                    let cleanedName = nodeName.trimmingCharacters(in: .whitespacesAndNewlines)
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
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(nodeId.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10))
    }

    private var dispatchCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Dispatch Cross-Machine Prompt")
                .font(.system(size: 12.5, weight: .semibold))
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Target Node").font(.system(size: 12)).foregroundStyle(.secondary)
                    if store.nodes.isEmpty {
                        TextField("node-id", text: $targetNodeId).textFieldStyle(.roundedBorder)
                    } else {
                        Picker("Node", selection: $targetNodeId) {
                            ForEach(store.nodes) { n in Text("\(n.name) (\(n.id))").tag(n.id) }
                        }
                        .labelsHidden()
                    }
                }
                GridRow {
                    Text("Harness").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("codex / claude / agy", text: $targetHarness).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Prompt").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("Instruction to execute remotely…", text: $dispatchPrompt).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Approval").font(.system(size: 12)).foregroundStyle(.secondary)
                    Toggle("Require human approval before dispatch", isOn: $requiresApproval)
                        .font(.system(size: 12))
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { showDispatchForm = false }.buttonStyle(.bordered).controlSize(.small)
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
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(targetNodeId.isEmpty || dispatchPrompt.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10))
    }

    private var attachMcpCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Attach MCP Server")
                .font(.system(size: 12.5, weight: .semibold))
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Kind").font(.system(size: 12)).foregroundStyle(.secondary)
                    Picker("Kind", selection: $mcpKind) {
                        ForEach(McpAttachmentKind.allCases) { k in
                            Label(k.displayName, systemImage: k.sfSymbol).tag(k)
                        }
                    }
                    .labelsHidden()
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
                    Text("Name").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. Bluebox Voice", text: $mcpName).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Transport").font(.system(size: 12)).foregroundStyle(.secondary)
                    Picker("Transport", selection: $mcpTransport) {
                        ForEach(McpTransportKind.allCases) { t in Text(t.displayName).tag(t) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                GridRow {
                    Text(mcpTransport == .http ? "Endpoint" : "Command").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField(
                        mcpTransport == .http ? "http://127.0.0.1:4290/mcp" : "nubstack mcp",
                        text: $mcpCommandOrUrl
                    )
                    .textFieldStyle(.roundedBorder)
                    .font(.system(size: 12, design: .monospaced))
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { showAttachMcp = false }.buttonStyle(.bordered).controlSize(.small)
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
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
                .disabled(mcpName.trimmingCharacters(in: .whitespaces).isEmpty || mcpCommandOrUrl.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(12)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10))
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
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Setup Script · \(initialHost)")
                        .font(.system(size: 14.5, weight: .semibold))
                    Text("Read-only install command & service unit for remote node setup")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            Divider().opacity(0.35)
            #endif

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Picker("Target Platform", selection: $selectedKind) {
                        ForEach(supportedKinds) { kind in
                            Text(kind.displayName).tag(kind)
                        }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                    .onChange(of: selectedKind) { _, nextKind in
                        Task {
                            _ = await store.fetchNodeBootstrapScript(host: initialHost, kind: nextKind)
                        }
                    }

                    if store.isLoadingBootstrapScript && script == nil {
                        HStack(spacing: 8) {
                            ProgressView().controlSize(.small)
                            Text("Generating setup script for \(initialHost)…")
                                .font(.system(size: 12))
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 28)
                    } else if let script {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("1-LINE INSTALL COMMAND")
                                    .font(.system(size: 10, weight: .semibold))
                                    .tracking(0.5)
                                    .foregroundStyle(.secondary)
                                Spacer()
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
                                        .font(.system(size: 11, weight: .semibold))
                                }
                                .buttonStyle(.borderedProminent)
                                .tint(copiedInstall ? VibemuxTheme.emerald : VibemuxTheme.cyan)
                                .controlSize(.mini)
                            }

                            ScrollView(.horizontal, showsIndicators: false) {
                                Text(script.installCommand)
                                    .font(.system(size: 11.5, design: .monospaced))
                                    .textSelection(.enabled)
                                    .padding(10)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(VibemuxTheme.terminalSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            )
                        }

                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("SERVICE UNIT · \(script.serviceFileName)")
                                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                                    .foregroundStyle(.secondary)
                                Spacer()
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
                                        .font(.system(size: 11, weight: .semibold))
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }

                            ScrollView([.horizontal, .vertical], showsIndicators: true) {
                                Text(script.serviceContent)
                                    .font(.system(size: 11, design: .monospaced))
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                            }
                            .frame(minHeight: 140, maxHeight: 230)
                            .background(VibemuxTheme.terminalSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 8, style: .continuous)
                                    .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                            )
                        }

                        if !script.notes.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("NOTES")
                                    .font(.system(size: 10, weight: .semibold))
                                    .tracking(0.5)
                                    .foregroundStyle(.secondary)
                                ForEach(script.notes, id: \.self) { note in
                                    HStack(alignment: .top, spacing: 6) {
                                        Text("•")
                                            .foregroundStyle(VibemuxTheme.cyan)
                                        Text(note)
                                            .font(.system(size: 11.5))
                                            .foregroundStyle(.secondary)
                                            .fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        }
                    } else {
                        Text("Unable to load setup script for \(initialHost).")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 16)
                    }
                }
                .padding(16)
            }
        }
        #if os(macOS)
        .frame(width: 580, height: 500)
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
