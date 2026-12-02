import SwiftUI

public struct MeshSheetView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var showRegisterNode = false
    @State private var showDispatchForm = false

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

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Mesh & Approvals")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Cross-machine agent nodes & human-gated bridge tasks")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
                Spacer()

                Button {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        showDispatchForm.toggle()
                        if showDispatchForm {
                            showRegisterNode = false
                            if targetNodeId.isEmpty { targetNodeId = store.nodes.first?.id ?? "" }
                        }
                    }
                } label: {
                    Label("Dispatch", systemImage: "paperplane")
                        .font(.system(size: 11.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Button {
                    withAnimation(.easeInOut(duration: 0.16)) {
                        showRegisterNode.toggle()
                        if showRegisterNode { showDispatchForm = false }
                    }
                } label: {
                    Label("Add Node", systemImage: "plus")
                        .font(.system(size: 11.5, weight: .medium))
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Button {
                    dismiss()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)

            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if showRegisterNode { registerNodeCard }
                    if showDispatchForm { dispatchCard }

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
                                .padding(.vertical, 8)
                        } else {
                            ForEach(store.nodes) { node in
                                nodeRow(node)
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
        .frame(width: 600, height: 520)
        #endif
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
                    Text(node.id)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(.secondary)
                    Text(node.kind.displayName)
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(.tertiary)
                }
                if !node.capabilities.isEmpty {
                    Text(node.capabilities.joined(separator: " · "))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            Spacer()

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
        .background(VibemuxTheme.elevatedSurface(for: colorScheme), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 9, style: .continuous)
                .stroke(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
        )
    }

    private func taskRow(_ task: BridgeTaskRecord, highlightApproval: Bool) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 6) {
                Text("\(task.sourceHarness) → \(task.targetNodeId)/\(task.targetHarness)")
                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                Spacer()
                Text(task.status.displayName)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(taskColor(task.status))
                    .padding(.horizontal, 6.5)
                    .padding(.vertical, 2)
                    .background(taskColor(task.status).opacity(0.14), in: Capsule())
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
                : VibemuxTheme.elevatedSurface(for: colorScheme),
            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .stroke(
                    highlightApproval ? VibemuxTheme.amber.opacity(0.35) : VibemuxTheme.hairline(for: colorScheme),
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
                    TextField("Optional http://100.x.y.z:4290", text: $nodeEndpoint).textFieldStyle(.roundedBorder)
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
}
