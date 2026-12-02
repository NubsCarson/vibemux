import Foundation
import Observation
import SwiftUI

// MARK: - Navigation & Feedback Types

public enum DaemonConnectionState: Equatable, Sendable {
    case connecting
    case connected
    case reconnecting(String)
    case offline(String)

    public var isOnline: Bool {
        if case .connected = self { return true }
        return false
    }
}

public enum VibemuxSheet: Identifiable, Hashable, Sendable {
    case quotas
    case worktrees
    case mesh
    case pair
    case settings
    case newProject
    case spawnSubAgent(projectId: String?)

    public var id: String {
        switch self {
        case .quotas: "quotas"
        case .worktrees: "worktrees"
        case .mesh: "mesh"
        case .pair: "pair"
        case .settings: "settings"
        case .newProject: "newProject"
        case .spawnSubAgent(let pid): "spawnSubAgent-\(pid ?? "default")"
        }
    }
}

public struct VibemuxBanner: Identifiable, Equatable, Sendable {
    public enum Kind: Sendable, Equatable {
        case info
        case success
        case warning
        case error
    }

    public let id = UUID()
    public let kind: Kind
    public let message: String

    public init(kind: Kind, message: String) {
        self.kind = kind
        self.message = message
    }
}

// MARK: - Observable Main-Actor Store

@MainActor
@Observable
public final class VibemuxStore {
    public let client: DaemonClient
    public let voice: VoiceModeController
    public let bonjour: BonjourDiscovery

    // Connection & Snapshot
    public var config: DaemonConnectionConfig
    public var connectionState: DaemonConnectionState = .connecting
    public var snapshot: ControlPlaneSnapshot?
    public var lastSyncedAt: Date?

    // Selection & UI Chrome
    public var selectedSessionId: String?
    public var selectedDiscoveredChat: DiscoveredChatSummary?
    public var selectedDiscoveredChatDetail: DiscoveredChatDetail?
    public var isLoadingDiscoveredChatDetail = false
    public var discoveredChatError: String?
    public var isResumingDiscoveredChat = false
    public var terminalMode: TerminalRenderMode = .clean
    public var showArchivedSessions = false
    public var showDiffInspector = false
    public var showCommandPalette = false
    public var activeSheet: VibemuxSheet?
    public var banner: VibemuxBanner?

    // Discovered Local Chats & SSH Hosts
    public var discoveredChats: [DiscoveredChatSummary] = []
    public var discoveredChatCounts = DiscoveredChatsCounts()
    public var isLoadingDiscoveredChats = false
    public var sshHosts: [SshHostRecord] = []
    public var isLoadingSshHosts = false

    // Live Terminal Stream State
    public var sessionBuffers: [String: String] = [:]
    public var liveOscStates: [String: Osc7501State] = [:]
    public var liveOscMessages: [String: String] = [:]
    public var liveStatuses: [String: SessionDisplayStatus] = [:]

    // Diff & Checkpoints Inspector State
    public var checkpoints: [SessionCheckpointRecord] = []
    public var currentDiff: SessionDiffResult?
    public var diffFromTurn: Int?
    public var diffToTurn: Int?
    public var isLoadingDiff = false
    public var diffError: String?

    // Pairing State
    public var activePairing: PairingCreateResult?
    public var isLoadingPairing = false
    public var pairingStatusMessage: String?
    public var prefilledPairBaseURL: String?
    public var prefilledPairMacName: String?

    // Internal Tasks
    private var eventsTask: Task<Void, Never>?
    private var sessionStreamTask: Task<Void, Never>?
    private var streamingSessionId: String?
    private var refreshDebounceTask: Task<Void, Never>?
    private var bannerDismissTask: Task<Void, Never>?
    private var discoveredChatDetailTask: Task<Void, Never>?
    private var inFlightPairingRedemptions: [String: Task<Result<PairingRedeemResult, Error>, Never>] = [:]
    private var isStarted = false

    private static let maxBufferChars = 220_000

    public init(config: DaemonConnectionConfig = .loadDefault(), client: DaemonClient? = nil) {
        self.config = config
        self.client = client ?? DaemonClient(config: config)
        self.voice = VoiceModeController()
        self.bonjour = BonjourDiscovery()
        self.voice.store = self
    }

    public var isUnpairedMobileClient: Bool {
        #if os(iOS)
        return config.bearerToken.isEmpty
            && DaemonConnectionConfig.isLoopbackURL(config.baseURL)
            && snapshot == nil
        #else
        return false
        #endif
    }

    public func openPairSheet(prefilledBaseURL: String? = nil, macName: String? = nil) {
        prefilledPairBaseURL = prefilledBaseURL
        prefilledPairMacName = macName
        activeSheet = .pair
    }

    public func toggleVoiceMode() {
        voice.toggleLiveVoice()
    }

    public func toggleDictate() {
        voice.toggleDictate()
    }

    // MARK: - Lifecycle

    public func start() {
        guard !isStarted else { return }
        isStarted = true

        #if os(iOS)
        if isUnpairedMobileClient {
            bonjour.start()
            return
        }
        #endif

        Task {
            await refreshSnapshot(initial: true)
            startEventsLoop()
        }
    }

    public func stop() {
        isStarted = false
        voice.close()
        bonjour.stop()
        eventsTask?.cancel()
        eventsTask = nil
        sessionStreamTask?.cancel()
        sessionStreamTask = nil
        streamingSessionId = nil
        refreshDebounceTask?.cancel()
        refreshDebounceTask = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil
    }

    public func retryConnection() {
        #if os(iOS)
        if isUnpairedMobileClient {
            bonjour.start()
            return
        }
        #endif
        connectionState = .connecting
        eventsTask?.cancel()
        sessionStreamTask?.cancel()
        streamingSessionId = nil
        Task {
            await refreshSnapshot(initial: true)
            startEventsLoop()
        }
    }

    public func applyConnection(baseURL: String, bearerToken: String, persist: Bool = true) async -> Bool {
        let newConfig = DaemonConnectionConfig(baseURL: baseURL, bearerToken: bearerToken)
        self.config = newConfig
        await client.updateConfig(newConfig, persist: persist)
        sessionBuffers.removeAll()
        liveOscStates.removeAll()
        liveOscMessages.removeAll()
        liveStatuses.removeAll()
        discoveredChats = []
        discoveredChatCounts = DiscoveredChatsCounts()
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        sshHosts = []
        currentDiff = nil
        checkpoints = []
        activePairing = nil

        eventsTask?.cancel()
        sessionStreamTask?.cancel()
        streamingSessionId = nil
        connectionState = .connecting

        let ok = await refreshSnapshot(initial: true)
        if ok {
            bonjour.stop()
        }
        startEventsLoop()
        return ok
    }

    // MARK: - Derived View Properties

    public var projects: [ProjectRecord] {
        snapshot?.projects ?? []
    }

    public var sessions: [SessionRecord] {
        snapshot?.sessions ?? []
    }

    public var accounts: [AccountRecord] {
        snapshot?.accounts ?? []
    }

    public var worktrees: [WorktreeRecord] {
        snapshot?.worktrees ?? []
    }

    public var nodes: [NodeRecord] {
        snapshot?.nodes ?? []
    }

    public var tasks: [BridgeTaskRecord] {
        snapshot?.tasks ?? []
    }

    public var mcpAttachments: [McpAttachmentRecord] {
        snapshot?.mcpAttachments ?? []
    }

    public var selectedSession: SessionRecord? {
        guard let id = selectedSessionId else { return nil }
        return sessions.first(where: { $0.id == id })
    }

    public var selectedProject: ProjectRecord? {
        guard let session = selectedSession else { return nil }
        return projects.first(where: { $0.id == session.projectId })
    }

    public func rootSession(for project: ProjectRecord) -> SessionRecord? {
        sessions.first(where: { $0.id == project.rootSessionId })
            ?? sessions.first(where: { $0.projectId == project.id && $0.isRoot })
    }

    public func childSessions(for projectId: String) -> [SessionRecord] {
        sessions
            .filter { $0.projectId == projectId && !$0.isRoot && (showArchivedSessions || !$0.archived) }
            .sorted { $0.createdAt < $1.createdAt }
    }

    /// Ordered list of visible sessions matching sidebar display order (for ⌘1…⌘9 switching).
    public var orderedVisibleSessions: [SessionRecord] {
        var ordered: [SessionRecord] = []
        var seen = Set<String>()
        for project in projects {
            if let root = rootSession(for: project), !seen.contains(root.id) {
                ordered.append(root)
                seen.insert(root.id)
            }
            for child in childSessions(for: project.id) where !seen.contains(child.id) {
                ordered.append(child)
                seen.insert(child.id)
            }
        }
        for session in sessions where (showArchivedSessions || !session.archived) && !seen.contains(session.id) {
            ordered.append(session)
            seen.insert(session.id)
        }
        return ordered
    }

    /// Selects the 1-based session slot (`1...9`) in sidebar display order.
    @discardableResult
    public func selectSessionByIndex(_ oneBasedIndex: Int) -> Bool {
        let index = oneBasedIndex - 1
        let visible = orderedVisibleSessions
        guard index >= 0, index < visible.count else { return false }
        selectSession(visible[index].id)
        return true
    }

    public var activeAccount: AccountRecord? {
        guard let snap = snapshot else { return nil }
        if !snap.quotaPolicy.activeAccountId.isEmpty,
           let match = snap.accounts.first(where: { $0.id == snap.quotaPolicy.activeAccountId })
        {
            return match
        }
        return snap.accounts.first(where: { $0.active }) ?? snap.accounts.first
    }

    public var pendingApprovals: [BridgeTaskRecord] {
        tasks.filter { $0.status == .pendingApproval }
    }

    public var dirtyWorktreeCount: Int {
        worktrees.filter { !$0.pruned && ($0.dirty || $0.status == .dirty) }.count
    }

    public var activeWorktreeCount: Int {
        worktrees.filter { !$0.pruned }.count
    }

    public var onlineNodeCount: Int {
        nodes.filter(\.online).count
    }

    public func effectiveText(for session: SessionRecord) -> String {
        if let streamed = sessionBuffers[session.id], !streamed.isEmpty {
            return streamed
        }
        return session.recentOutput
    }

    public func effectiveStatus(for session: SessionRecord) -> SessionDisplayStatus {
        if session.archived { return .archived }
        return liveStatuses[session.id] ?? session.status
    }

    public func effectiveOscState(for session: SessionRecord) -> Osc7501State {
        liveOscStates[session.id] ?? session.oscState
    }

    public func effectiveOscMessage(for session: SessionRecord) -> String {
        liveOscMessages[session.id] ?? session.oscMessage
    }

    // MARK: - Snapshot & Selection

    @discardableResult
    public func refreshSnapshot(initial: Bool = false) async -> Bool {
        do {
            let snap = try await client.getSnapshot()
            self.snapshot = snap
            self.connectionState = .connected
            self.lastSyncedAt = Date()

            // Reconcile selected session
            if let currentId = selectedSessionId, snap.sessions.contains(where: { $0.id == currentId }) {
                attachSessionStreamIfNeeded(sessionId: currentId)
            } else if let firstProject = snap.projects.first,
                      let root = snap.sessions.first(where: { $0.id == firstProject.rootSessionId })
            {
                selectSession(root.id)
            } else if let firstSession = snap.sessions.first(where: { !$0.archived }) ?? snap.sessions.first {
                selectSession(firstSession.id)
            } else {
                selectedSessionId = nil
                detachSessionStream()
            }

            if showDiffInspector, let sid = selectedSessionId, initial || currentDiff?.sessionId != sid {
                await loadDiffAndCheckpoints()
            }
            if initial || discoveredChats.isEmpty {
                Task { await refreshDiscoveredChats() }
            }
            if initial || sshHosts.isEmpty {
                Task { await refreshSshHosts() }
            }
            if let active = selectedSession {
                voice.handleSessionUpdate(
                    sessionId: active.id,
                    text: effectiveText(for: active),
                    status: effectiveStatus(for: active),
                    oscState: effectiveOscState(for: active),
                    oscMessage: effectiveOscMessage(for: active)
                )
            }
            return true
        } catch {
            let detail = error.localizedDescription
            if snapshot == nil {
                connectionState = .offline(detail)
                if voice.isOpen || voice.isDictating {
                    voice.close()
                }
            } else {
                connectionState = .reconnecting(detail)
            }
            return false
        }
    }

    public func selectSession(_ sessionId: String) {
        let changed = selectedSessionId != sessionId
        selectedDiscoveredChat = nil
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = nil

        selectedSessionId = sessionId
        attachSessionStreamIfNeeded(sessionId: sessionId)

        if changed {
            diffFromTurn = nil
            diffToTurn = nil
            diffError = nil
            currentDiff = nil
            checkpoints = []
            if showDiffInspector {
                Task { await loadDiffAndCheckpoints() }
            }
        }
    }

    // MARK: - Discovered Local Chats (Antigravity, Claude Code, Codex)

    public func refreshDiscoveredChats(limit: Int = 40, source: DiscoveredChatSource? = nil) async {
        isLoadingDiscoveredChats = true
        defer { isLoadingDiscoveredChats = false }
        do {
            let res = try await client.fetchDiscoveredChats(limit: limit, source: source)
            discoveredChats = res.chats
            discoveredChatCounts = res.counts
        } catch {
            // Older daemons without /api/chats/discovered fail silently without disrupting workspaces
        }
    }

    public func selectDiscoveredChat(_ chat: DiscoveredChatSummary) {
        selectedDiscoveredChat = chat
        selectedDiscoveredChatDetail = nil
        discoveredChatError = nil
        isLoadingDiscoveredChatDetail = true

        discoveredChatDetailTask?.cancel()
        discoveredChatDetailTask = Task { [weak self] in
            guard let self else { return }
            await self.loadDiscoveredChatDetail(source: chat.source, id: chat.id)
        }
    }

    public func loadDiscoveredChatDetail(source: DiscoveredChatSource, id: String) async {
        isLoadingDiscoveredChatDetail = true
        discoveredChatError = nil
        do {
            let detail = try await client.fetchDiscoveredChatDetail(source: source, id: id)
            guard !Task.isCancelled else { return }
            if selectedDiscoveredChat?.id == id && selectedDiscoveredChat?.source == source {
                selectedDiscoveredChatDetail = detail
            }
        } catch {
            guard !Task.isCancelled else { return }
            discoveredChatError = error.localizedDescription
        }
        isLoadingDiscoveredChatDetail = false
    }

    @discardableResult
    public func resumeDiscoveredChat(_ chat: DiscoveredChatSummary) async -> SessionRecord? {
        guard chat.resumable else { return nil }
        isResumingDiscoveredChat = true
        defer { isResumingDiscoveredChat = false }
        do {
            let res = try await client.resumeDiscoveredChat(source: chat.source, id: chat.id, cwd: chat.cwd)
            await refreshSnapshot()
            selectSession(res.session.id)
            showBanner(.success, "Resumed \(chat.source.displayName) chat in \(res.project.name)")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    @discardableResult
    public func openWorkspaceForDiscoveredChat(_ chat: DiscoveredChatSummary) async -> SessionRecord? {
        if let cwd = chat.cwd?.trimmingCharacters(in: .whitespacesAndNewlines), !cwd.isEmpty {
            if let existing = projects.first(where: { $0.rootPath == cwd }),
               let root = rootSession(for: existing)
            {
                selectSession(root.id)
                return root
            }
            let inferredName = chat.projectName?.trimmingCharacters(in: .whitespacesAndNewlines)
            let name = (inferredName?.isEmpty == false ? inferredName! : URL(fileURLWithPath: cwd).lastPathComponent)
            let ok = await registerProject(
                name: name.isEmpty ? "workspace" : name,
                rootPath: cwd,
                harness: .claude,
                defaultBranch: "main",
                autoMerge: false
            )
            if ok {
                return selectedSession
            }
            return nil
        }

        if let name = chat.projectName,
           let existing = projects.first(where: { $0.name.localizedCaseInsensitiveCompare(name) == .orderedSame }),
           let root = rootSession(for: existing)
        {
            selectSession(root.id)
            return root
        }

        if let first = projects.first, let root = rootSession(for: first) {
            selectSession(root.id)
            return root
        }
        showBanner(.info, "No workspace path recorded for this chat.")
        return nil
    }

    // MARK: - SSH Config Hosts & Interactive SSH Sessions

    public func refreshSshHosts() async {
        isLoadingSshHosts = true
        defer { isLoadingSshHosts = false }
        do {
            sshHosts = try await client.fetchSshHosts()
        } catch {
            // Graceful fallback on older daemons
        }
    }

    @discardableResult
    public func openSshSession(
        host: String,
        projectId: String? = nil,
        command: String? = nil
    ) async -> SessionRecord? {
        let trimmed = host.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        do {
            let res = try await client.openSshSession(
                host: trimmed,
                projectId: projectId,
                command: command
            )
            await refreshSnapshot()
            selectSession(res.session.id)
            showBanner(.success, "Opened SSH terminal to \(res.host)")
            return res.session
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func toggleDiffInspector() {
        withAnimation(.easeInOut(duration: 0.2)) {
            showDiffInspector.toggle()
        }
        if showDiffInspector {
            Task { await loadDiffAndCheckpoints() }
        }
    }

    // MARK: - SSE Loops

    private func startEventsLoop() {
        eventsTask?.cancel()
        eventsTask = Task { [weak self] in
            var backoffSeconds: Double = 1.0
            while !Task.isCancelled {
                guard let self else { return }
                let stream = await self.client.eventsStream()
                do {
                    for try await event in stream {
                        if Task.isCancelled { return }
                        backoffSeconds = 1.0
                        switch event {
                        case .ready:
                            if !self.connectionState.isOnline {
                                self.connectionState = .connected
                            }
                            await self.refreshSnapshot()
                        case .change(let change):
                            self.scheduleDebouncedRefresh(changedSessionId: change.sessionId)
                        }
                    }
                    // Stream closed gracefully — reconnect shortly
                    if !Task.isCancelled {
                        self.connectionState = self.snapshot == nil
                            ? .offline("Daemon closed event stream.")
                            : .reconnecting("Reconnecting to daemon…")
                    }
                } catch {
                    if Task.isCancelled { return }
                    let msg = error.localizedDescription
                    self.connectionState = self.snapshot == nil
                        ? .offline(msg)
                        : .reconnecting(msg)
                }

                let sleepNs = UInt64(backoffSeconds * 1_000_000_000)
                try? await Task.sleep(nanoseconds: sleepNs)
                backoffSeconds = min(backoffSeconds * 1.8, 8.0)
            }
        }
    }

    private func scheduleDebouncedRefresh(changedSessionId: String?) {
        refreshDebounceTask?.cancel()
        refreshDebounceTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 140_000_000)
            guard let self, !Task.isCancelled else { return }
            await self.refreshSnapshot()
            if self.showDiffInspector,
               let activeId = self.selectedSessionId,
               changedSessionId == nil || changedSessionId == activeId
            {
                await self.loadDiffAndCheckpoints(silent: true)
            }
        }
    }

    private func attachSessionStreamIfNeeded(sessionId: String) {
        guard streamingSessionId != sessionId || sessionStreamTask == nil else { return }
        detachSessionStream()
        streamingSessionId = sessionId

        sessionStreamTask = Task { [weak self] in
            var backoff: Double = 0.8
            while !Task.isCancelled {
                guard let self, self.streamingSessionId == sessionId else { return }
                let stream = await self.client.sessionStream(sessionId: sessionId)
                do {
                    for try await chunk in stream {
                        if Task.isCancelled || self.streamingSessionId != sessionId { return }
                        backoff = 0.8
                        self.applyStreamChunk(chunk, sessionId: sessionId)
                    }
                } catch {
                    if Task.isCancelled { return }
                }
                try? await Task.sleep(nanoseconds: UInt64(backoff * 1_000_000_000))
                backoff = min(backoff * 1.8, 6.0)
            }
        }
    }

    private func detachSessionStream() {
        sessionStreamTask?.cancel()
        sessionStreamTask = nil
        streamingSessionId = nil
    }

    private func applyStreamChunk(_ event: SessionStreamEvent, sessionId: String) {
        if event.seq == 0 {
            sessionBuffers[sessionId] = event.text
        } else if !event.text.isEmpty {
            var next = (sessionBuffers[sessionId] ?? "") + event.text
            if next.count > Self.maxBufferChars {
                next = String(next.suffix(Self.maxBufferChars))
            }
            sessionBuffers[sessionId] = next
        }
        liveOscStates[sessionId] = event.oscState
        liveOscMessages[sessionId] = event.oscMessage
        liveStatuses[sessionId] = event.status

        voice.handleSessionUpdate(
            sessionId: sessionId,
            text: sessionBuffers[sessionId] ?? event.text,
            status: event.status,
            oscState: event.oscState,
            oscMessage: event.oscMessage
        )
    }

    // MARK: - Session Actions

    public func sendPrompt(text: String, mode: SendMode = .auto) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let sessionId = selectedSessionId else { return }
        do {
            let res = try await client.sendToSession(sessionId: sessionId, text: trimmed, submit: true, mode: mode)
            if res.queued == true {
                showBanner(.info, "Queued prompt for next turn")
            } else if let task = res.dispatchedTask {
                if task.status == .pendingApproval {
                    showBanner(.warning, "Dispatched to \(task.targetNodeId) — approval required")
                } else {
                    showBanner(.success, "Dispatched to \(task.targetNodeId) (\(task.targetHarness))")
                }
            }
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func sendKey(_ key: TerminalKey) async {
        guard let sessionId = selectedSessionId else { return }
        do {
            _ = try await client.sendKey(sessionId: sessionId, key: key)
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func steerQueuedPrompt(_ queueId: String) async {
        guard let sessionId = selectedSessionId else { return }
        do {
            _ = try await client.steerQueuedPrompt(sessionId: sessionId, queueId: queueId)
            showBanner(.info, "Steered queued prompt immediately")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func cancelQueuedPrompt(_ queueId: String) async {
        guard let sessionId = selectedSessionId else { return }
        do {
            _ = try await client.cancelQueuedPrompt(sessionId: sessionId, queueId: queueId)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func stopSession(_ sessionId: String) async {
        do {
            _ = try await client.stopSession(sessionId: sessionId)
            showBanner(.info, "Stopped session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func archiveSession(_ sessionId: String) async {
        do {
            _ = try await client.archiveSession(sessionId: sessionId)
            showBanner(.info, "Archived session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func reopenSession(_ sessionId: String) async {
        do {
            _ = try await client.reopenSession(sessionId: sessionId)
            showBanner(.success, "Reopened session")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    // MARK: - Diff & Checkpoints

    public func loadDiffAndCheckpoints(
        fromTurn: Int? = nil,
        toTurn: Int? = nil,
        silent: Bool = false
    ) async {
        guard let sessionId = selectedSessionId else { return }
        if !silent {
            isLoadingDiff = true
        }
        diffError = nil
        let targetFrom = fromTurn ?? diffFromTurn
        let targetTo = toTurn ?? diffToTurn

        do {
            async let cpsTask = client.listCheckpoints(sessionId: sessionId)
            async let diffTask = client.getSessionDiff(sessionId: sessionId, fromTurn: targetFrom, toTurn: targetTo)
            let (cps, diff) = try await (cpsTask, diffTask)
            self.checkpoints = cps
            self.currentDiff = diff
        } catch {
            self.diffError = error.localizedDescription
        }
        isLoadingDiff = false
    }

    public func rollbackSelectedSession(to turn: Int) async -> Bool {
        guard let sessionId = selectedSessionId else { return false }
        diffError = nil
        do {
            let res = try await client.rollbackSession(sessionId: sessionId, turn: turn)
            showBanner(.success, "Rolled back to turn \(res.rolledBackToTurn)")
            diffFromTurn = nil
            diffToTurn = nil
            await loadDiffAndCheckpoints()
            await refreshSnapshot()
            return true
        } catch {
            diffError = error.localizedDescription
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Projects & Sub-Agents

    public func registerProject(
        name: String,
        rootPath: String,
        harness: HarnessId,
        defaultBranch: String,
        autoMerge: Bool
    ) async -> Bool {
        do {
            let created = try await client.registerProject(
                name: name,
                rootPath: rootPath,
                harness: harness,
                defaultBranch: defaultBranch,
                autoMerge: autoMerge
            )
            await refreshSnapshot()
            selectSession(created.rootSession.id)
            showBanner(.success, "Added project \(created.project.name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func spawnSubAgent(
        projectId: String,
        harness: HarnessId,
        permissionMode: PermissionMode,
        branch: String,
        accountId: String?
    ) async -> Bool {
        let parentId = projects.first(where: { $0.id == projectId })?.rootSessionId
        do {
            let spawned = try await client.spawnSession(
                projectId: projectId,
                parentId: parentId,
                harness: harness,
                permissionMode: permissionMode,
                accountId: accountId,
                branch: branch
            )
            await refreshSnapshot()
            selectSession(spawned.id)
            showBanner(.success, "Spawned \(spawned.harness.displayName) sub-agent")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Quotas

    public func registerAccount(
        id: String,
        provider: ProviderId,
        label: String,
        profileDir: String,
        cap5h: Double?,
        capWeekly: Double?
    ) async -> Bool {
        do {
            _ = try await client.registerAccount(
                id: id,
                provider: provider,
                label: label,
                profileDir: profileDir,
                cap5h: cap5h,
                capWeekly: capWeekly
            )
            await refreshSnapshot()
            showBanner(.success, "Registered account \(label.isEmpty ? id : label)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func setCrossProviderFailover(_ allow: Bool) async {
        do {
            _ = try await client.setQuotaPolicy(allowCrossProviderFailover: allow)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func markAccountRateLimited(_ accountId: String, cooldownSeconds: Int = 60, window: RateLimitWindow = .fiveHour) async {
        do {
            let res = try await client.markAccountRateLimited(
                accountId: accountId,
                cooldownSeconds: cooldownSeconds,
                window: window
            )
            if !res.failedOverSessions.isEmpty {
                showBanner(.info, "Failed over \(res.failedOverSessions.count) session(s) to \(res.activeAccountId)")
            } else if !res.blockedReason.isEmpty {
                showBanner(.warning, "Quota blocked: \(res.blockedReason)")
            } else {
                showBanner(.info, "Entered \(cooldownSeconds)s cooldown")
            }
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    // MARK: - Worktrees

    public func scanWorktrees(roots: [String] = []) async {
        do {
            let found = try await client.scanWorktrees(roots: roots)
            showBanner(.success, "Scanned \(found.count) worktree(s)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func verifyWorktree(_ id: String, target: VerifyTarget = .quick) async -> String? {
        do {
            let res = try await client.verifyWorktree(worktreeId: id, target: target)
            showBanner(res.passed ? .success : .warning, res.passed ? "Verification passed (\(target.rawValue))" : "Verification failed (\(target.rawValue))")
            await refreshSnapshot()
            return res.output
        } catch {
            showBanner(.error, error.localizedDescription)
            return nil
        }
    }

    public func mergeWorktree(_ id: String) async {
        do {
            let res = try await client.mergeWorktree(worktreeId: id)
            showBanner(.success, "Merged into \(res.targetBranch)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func backupWorktree(_ id: String) async {
        do {
            let res = try await client.backupWorktree(worktreeId: id)
            showBanner(.success, "Backed up to \(res.backupRef)")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func pruneWorktree(_ id: String) async -> String? {
        do {
            let res = try await client.pruneWorktree(worktreeId: id)
            showBanner(.success, "Pruned worktree (reclaimed \(VibemuxFormat.megabytes(res.reclaimedMb)))")
            await refreshSnapshot()
            return nil
        } catch {
            showBanner(.error, error.localizedDescription)
            return error.localizedDescription
        }
    }

    // MARK: - Mesh & Approvals

    public func registerNode(
        id: String,
        name: String,
        kind: NodeDisplayKind,
        endpoint: String,
        capabilities: [String]
    ) async -> Bool {
        do {
            _ = try await client.registerNode(
                id: id,
                name: name,
                kind: kind,
                endpoint: endpoint,
                capabilities: capabilities
            )
            await refreshSnapshot()
            showBanner(.success, "Registered node \(name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func setNodeOnline(_ nodeId: String, online: Bool) async {
        do {
            _ = try await client.setNodePolicy(nodeId: nodeId, online: online)
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func dispatchBridgeTask(
        targetNodeId: String,
        targetHarness: String,
        prompt: String,
        requiresApproval: Bool
    ) async -> Bool {
        do {
            let task = try await client.dispatchBridgeTask(
                targetNodeId: targetNodeId,
                targetHarness: targetHarness,
                prompt: prompt,
                requiresApproval: requiresApproval
            )
            await refreshSnapshot()
            showBanner(.info, task.status == .pendingApproval ? "Task queued for approval" : "Dispatched bridge task")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    public func approveBridgeTask(_ taskId: String) async {
        do {
            _ = try await client.approveBridgeTask(taskId: taskId)
            showBanner(.success, "Approved task")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func rejectBridgeTask(_ taskId: String) async {
        do {
            _ = try await client.rejectBridgeTask(taskId: taskId)
            showBanner(.info, "Rejected task")
            await refreshSnapshot()
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func attachMcpServer(
        kind: McpAttachmentKind,
        name: String,
        transport: McpTransportKind,
        commandOrUrl: String
    ) async -> Bool {
        do {
            let attachment = try await client.attachMcpServer(
                kind: kind,
                name: name,
                transport: transport,
                commandOrUrl: commandOrUrl
            )
            await refreshSnapshot()
            showBanner(.success, "Attached MCP server \(attachment.name)")
            return true
        } catch {
            showBanner(.error, error.localizedDescription)
            return false
        }
    }

    // MARK: - Pairing

    public func generatePairingCode(overrideBaseURL: String? = nil) async {
        isLoadingPairing = true
        defer { isLoadingPairing = false }
        do {
            activePairing = try await client.createPairing(baseUrl: overrideBaseURL)
        } catch {
            showBanner(.error, error.localizedDescription)
        }
    }

    public func redeemPairingLink(
        _ rawLink: String,
        deviceLabel: String,
        retryDelaysNanoseconds: [UInt64] = [800_000_000, 1_100_000_000, 1_200_000_000]
    ) async -> Result<PairingRedeemResult, Error> {
        let payload: PairingFragmentPayload
        do {
            payload = try PairingFragmentPayload.decode(from: rawLink)
        } catch {
            showBanner(.error, error.localizedDescription)
            return .failure(error)
        }

        // Dedupe concurrent redemptions for the same single-use pairing code
        if let existingTask = inFlightPairingRedemptions[payload.code] {
            return await existingTask.value
        }

        let task = Task<Result<PairingRedeemResult, Error>, Never> { @MainActor [weak self] in
            guard let self else {
                return .failure(DaemonClientError.networkError("Store deallocated during pairing."))
            }
            defer {
                self.inFlightPairingRedemptions.removeValue(forKey: payload.code)
                self.pairingStatusMessage = nil
            }

            self.pairingStatusMessage = "Connecting to Mac…"
            var lastError: Error?

            for attempt in 0 ... retryDelaysNanoseconds.count {
                do {
                    let redeemed = try await self.client.redeemPairing(
                        targetBaseURL: payload.url,
                        code: payload.code,
                        label: deviceLabel
                    )
                    self.pairingStatusMessage = "Connected! Syncing workspace…"
                    _ = await self.applyConnection(baseURL: payload.url, bearerToken: redeemed.token, persist: true)
                    self.prefilledPairBaseURL = nil
                    self.prefilledPairMacName = nil
                    self.showBanner(.success, "Paired with \(payload.url)")
                    return .success(redeemed)
                } catch {
                    lastError = error
                    let canRetry = attempt < retryDelaysNanoseconds.count && DaemonClientError.isTransientLANError(error)
                    if canRetry {
                        self.pairingStatusMessage = "Connecting to Mac (allow Local Network if prompted)…"
                        try? await Task.sleep(nanoseconds: retryDelaysNanoseconds[attempt])
                        continue
                    }
                    break
                }
            }

            let finalError = lastError ?? DaemonClientError.networkError("Pairing failed.")
            self.showBanner(.error, finalError.localizedDescription)
            return .failure(finalError)
        }

        inFlightPairingRedemptions[payload.code] = task
        return await task.value
    }

    // MARK: - Search & Notifications

    public func searchTranscripts(_ query: String) async -> [SearchHit] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 2 else { return [] }
        do {
            return try await client.searchTranscripts(query: trimmed, limit: 20)
        } catch {
            return []
        }
    }

    public func showBanner(_ kind: VibemuxBanner.Kind, _ message: String) {
        bannerDismissTask?.cancel()
        withAnimation(.easeOut(duration: 0.18)) {
            banner = VibemuxBanner(kind: kind, message: message)
        }
        bannerDismissTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 4_200_000_000)
            guard let self, !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.2)) {
                self.banner = nil
            }
        }
    }
}
