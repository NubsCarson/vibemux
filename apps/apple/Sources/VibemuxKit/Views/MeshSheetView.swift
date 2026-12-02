import SwiftUI

public struct MeshSheetView: View {
    @Bindable var store: VibemuxStore
    public let isPopover: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var showRegisterNode = false
    @State private var showDispatchForm = false
    @State private var showAttachMcp = false

    // Register Node fields
    @State private var nodeId = ""
    @State private var nodeName = ""
    @State private var nodeKind: NodeDisplayKind = .mac
    @State private var nodeEndpoint = ""
    @State private var nodeCapabilities = "claude,codex"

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

    public init(store: VibemuxStore, isPopover: Bool = false) {
        self.store = store
        self.isPopover = isPopover
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Mesh, Approvals & MCP")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Cross-machine nodes, human approvals & attached MCP servers")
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

                    // Mesh Nodes
                    VStack(alignment: .leading, spacing: 8) {
                        Text("MESH NODES (\(store.nodes.count))")
                            .font(.system(size: 10.5, weight: .semibold))
                            .tracking(0.5)
                            .foregroundStyle(.secondary)

                        if store.nodes.isEmpty {
                            Text("No remote nodes registered yet.")
                                .font(.system(size: 12))
                                .foregroundStyle(.tertiary)
                                .padding(.vertical, 6)
                        } else {
                            ForEach(store.nodes) { node in
                                nodeRow(node)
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
        .frame(width: isPopover ? 488 : 620, height: isPopover ? 460 : 540)
        #else
        .navigationTitle("Mesh & MCP")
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
    }

    private var addActionMenu: some View {
        Menu {
            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    showDispatchForm.toggle()
                    if showDispatchForm {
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
                    showRegisterNode.toggle()
                    if showRegisterNode {
                        showDispatchForm = false
                        showAttachMcp = false
                    }
                }
            } label: {
                Label("Add Mesh Node", systemImage: "plus.circle")
            }

            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    showAttachMcp.toggle()
                    if showAttachMcp {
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

    private func nodeRow(_ node: NodeRecord) -> some View {
        HStack(spacing: 10) {
            Image(systemName: node.kind.sfSymbol)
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
                    Text(node.kind.displayName)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                        .fixedSize()
                }
                if !node.capabilities.isEmpty {
                    Text(node.capabilities.joined(separator: " · "))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.tail)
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
        .padding(10)
        .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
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
        VStack(alignment: .leading, spacing: 10) {
            Text("Register Mesh Node")
                .font(.system(size: 12.5, weight: .semibold))
            Grid(alignment: .leading, horizontalSpacing: 10, verticalSpacing: 8) {
                GridRow {
                    Text("Node ID").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. gpu-box", text: $nodeId).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Name").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("e.g. Windows RTX 5090", text: $nodeName).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Kind").font(.system(size: 12)).foregroundStyle(.secondary)
                    Picker("Kind", selection: $nodeKind) {
                        ForEach(NodeDisplayKind.allCases) { k in Text(k.displayName).tag(k) }
                    }
                    .labelsHidden()
                }
                GridRow {
                    Text("Endpoint").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("Optional http://100.x.y.z:4390", text: $nodeEndpoint).textFieldStyle(.roundedBorder)
                }
                GridRow {
                    Text("Capabilities").font(.system(size: 12)).foregroundStyle(.secondary)
                    TextField("Comma-separated (claude,codex,gpu)", text: $nodeCapabilities).textFieldStyle(.roundedBorder)
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { showRegisterNode = false }.buttonStyle(.bordered).controlSize(.small)
                Button("Register") {
                    let caps = nodeCapabilities
                        .split(separator: ",")
                        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .filter { !$0.isEmpty }
                    Task {
                        if await store.registerNode(
                            id: nodeId.trimmingCharacters(in: .whitespacesAndNewlines),
                            name: nodeName.trimmingCharacters(in: .whitespacesAndNewlines),
                            kind: nodeKind,
                            endpoint: nodeEndpoint,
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
                .disabled(nodeId.trimmingCharacters(in: .whitespaces).isEmpty || nodeName.trimmingCharacters(in: .whitespaces).isEmpty)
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
