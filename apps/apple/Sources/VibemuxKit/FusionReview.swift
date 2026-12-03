import Foundation
import Observation

enum FusionScope: String, Codable, CaseIterable, Identifiable {
    case workingTree = "working_tree"
    case staged
    case lastCommit = "last_commit"

    var id: Self { self }
    var title: String {
        switch self {
        case .workingTree: "Working tree"
        case .staged: "Staged changes"
        case .lastCommit: "Last commit"
        }
    }
}

enum FusionProvider: String, Codable, CaseIterable {
    case claude = "claude-code"
    case codex

    var cliName: String { self == .claude ? "Claude Code CLI" : "Codex CLI" }
    var loginCommand: String { self == .claude ? "claude auth login" : "codex login" }
    var statusCommand: String { self == .claude ? "claude auth status" : "codex login status" }
}

enum FusionAuthState: String, Decodable {
    case signedIn = "signed_in"
    case signedOut = "signed_out"
    case unknown
    case notInstalled = "not_installed"

    var label: String {
        switch self {
        case .signedIn: "Signed in"
        case .signedOut: "Signed out"
        case .unknown: "Status unavailable"
        case .notInstalled: "Not installed"
        }
    }
}

struct FusionProviderAuth: Decodable {
    let provider: FusionProvider
    let installed: Bool
    let authenticated: Bool
    let authState: FusionAuthState?
    var state: FusionAuthState {
        if let authState { return authState }
        if !installed { return .notInstalled }
        return authenticated ? .signedIn : .signedOut
    }
}

struct FusionCapability: Decodable {
    let available: Bool
    let status: String
    let providers: [FusionProviderAuth]
    let reason: String?

    var ready: Bool {
        available && FusionProvider.allCases.allSatisfy { provider in
            providers.contains { $0.provider == provider && $0.installed && $0.authenticated && $0.state == .signedIn }
        }
    }
}

struct FusionPreview: Decodable {
    let scope: FusionScope
    let hasDiff: Bool
    let diffHash: String
    let summary: String
    let files: [String]
    let truncated: Bool
    let reason: String?
}

enum FusionStatus: String, Decodable {
    case running, completed, failed
}

struct FusionPanelResult: Decodable {
    let model: FusionProvider
    let status: FusionStatus
    let answer: String
    let error: String?
}

struct FusionSynthesis: Decodable {
    let model: FusionProvider
    let status: FusionStatus
    let synthesis: String
    let error: String?
}

struct FusionRun: Decodable, Identifiable {
    let id: String
    let projectId: String
    let idempotencyKey: String
    let scope: FusionScope
    let diffHash: String
    let diffSummary: String
    let status: FusionStatus
    let createdAt: Double
    let updatedAt: Double
    let panelists: [FusionPanelResult]
    let judge: FusionSynthesis
    let error: String?
}

struct FusionOverview: Decodable {
    let projectId: String
    let fusion: FusionCapability
    let diffPreview: FusionPreview
    let runs: [FusionRun]
}

struct FusionRunResponse: Decodable {
    let run: FusionRun
}

struct FusionReviewRequest: Encodable {
    let projectId: String
    let scope: FusionScope
    let diffHash: String
    let idempotencyKey: String
}

struct FusionContext: Hashable {
    let endpoint: String
    let projectId: String
    let scope: FusionScope

    func intentSlot(diffHash: String) -> String {
        let components = [endpoint, projectId, scope.rawValue, diffHash]
        return "vibemux.fusion.pending." + components.map { Data($0.utf8).base64EncodedString() }.joined(separator: ".")
    }
}

@MainActor @Observable
final class FusionReviewModel {
    let context: FusionContext
    let client: DaemonClient
    private let defaults: UserDefaults
    private var refreshGeneration = 0
    private(set) var overview: FusionOverview?
    private(set) var runs: [FusionRun] = []
    var selectedId: String?
    private(set) var starting = false
    private(set) var refreshing = false
    private(set) var overviewError: String?
    private(set) var startError: String?
    private(set) var pollError: String?

    init(context: FusionContext, client: DaemonClient, defaults: UserDefaults = .standard) {
        self.context = context
        self.client = client
        self.defaults = defaults
    }

    var selected: FusionRun? { runs.first { $0.id == selectedId } }
    var runningIds: [String] { runs.filter { $0.status == .running }.map(\.id) }
    var canStart: Bool {
        guard !starting, !refreshing, overviewError == nil, let overview, overview.fusion.ready,
              overview.diffPreview.hasDiff, !overview.diffPreview.diffHash.isEmpty else { return false }
        return !runs.contains { $0.status == .running && $0.scope == context.scope && $0.diffHash == overview.diffPreview.diffHash }
    }

    func refresh() async {
        refreshGeneration += 1
        let generation = refreshGeneration
        refreshing = true
        defer { if generation == refreshGeneration { refreshing = false } }
        do {
            let snapshot = try await client.fetchFusions(projectId: context.projectId, scope: context.scope)
            guard !Task.isCancelled, generation == refreshGeneration else { return }
            guard snapshot.projectId == context.projectId, snapshot.diffPreview.scope == context.scope else {
                throw DaemonClientError.decodingError("The daemon returned a different project or diff scope.")
            }
            overview = snapshot
            overviewError = nil
            startError = nil
            for run in snapshot.runs where run.projectId == context.projectId {
                update(run)
                acknowledge(diffHash: run.diffHash, scope: run.scope, key: run.idempotencyKey)
            }
            if selectedId == nil { selectedId = runs.first?.id }
        } catch {
            if !Task.isCancelled && generation == refreshGeneration { overviewError = error.localizedDescription }
        }
    }

    func start() async {
        guard canStart, let preview = overview?.diffPreview else { return }
        starting = true
        defer { starting = false }
        let slot = context.intentSlot(diffHash: preview.diffHash)
        let key = defaults.string(forKey: slot) ?? UUID().uuidString
        defaults.set(key, forKey: slot)
        startError = nil
        do {
            let run = try await client.startFusionReview(.init(
                projectId: context.projectId, scope: context.scope, diffHash: preview.diffHash, idempotencyKey: key
            )).run
            guard run.projectId == context.projectId, run.scope == context.scope, run.diffHash == preview.diffHash else {
                throw DaemonClientError.decodingError("The daemon acknowledged a different diff. Refresh the preview.")
            }
            update(run)
            selectedId = run.id
            acknowledge(diffHash: preview.diffHash, scope: context.scope, key: key)
        } catch {
            startError = error.localizedDescription
        }
    }

    func pollRunning() async {
        var delay = 2
        while !Task.isCancelled && !runningIds.isEmpty {
            do {
                try await Task.sleep(for: .seconds(delay))
                for id in runningIds {
                    let run = try await client.fetchFusionRun(projectId: context.projectId, id: id).run
                    try Task.checkCancellation()
                    guard run.id == id, run.projectId == context.projectId else {
                        throw DaemonClientError.decodingError("The daemon returned a different review.")
                    }
                    update(run)
                }
                pollError = nil
                delay = 2
            } catch {
                guard !Task.isCancelled else { return }
                pollError = error.localizedDescription
                delay = min(delay * 2, 16)
            }
        }
    }

    private func update(_ run: FusionRun) {
        if let index = runs.firstIndex(where: { $0.id == run.id }) {
            let previous = runs[index]
            guard run.updatedAt >= previous.updatedAt,
                  !(previous.status != .running && run.status == .running) else { return }
            runs[index] = run
        } else {
            runs.append(run)
            runs.sort { $0.createdAt > $1.createdAt }
        }
    }

    private func acknowledge(diffHash: String, scope: FusionScope, key: String) {
        let owned = FusionContext(endpoint: context.endpoint, projectId: context.projectId, scope: scope)
        let slot = owned.intentSlot(diffHash: diffHash)
        if defaults.string(forKey: slot) == key { defaults.removeObject(forKey: slot) }
    }
}
