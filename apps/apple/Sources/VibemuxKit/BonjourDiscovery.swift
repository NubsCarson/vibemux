import Foundation
import Network
import Observation

// MARK: - Discovered Bonjour Mac Model

public struct DiscoveredBonjourMac: Identifiable, Hashable, Sendable {
    public let id: String
    public let name: String
    public let host: String?
    public let port: Int?
    public let baseURL: String?

    public init(
        id: String,
        name: String,
        host: String? = nil,
        port: Int? = nil,
        baseURL: String? = nil
    ) {
        self.id = id
        self.name = name
        self.host = host
        self.port = port
        self.baseURL = baseURL
    }

    /// Clean human-friendly Mac name (strips trailing " Vibemux" service label).
    public var displayName: String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.lowercased().hasSuffix(" vibemux") {
            let stripped = String(trimmed.dropLast(" vibemux".count)).trimmingCharacters(in: .whitespacesAndNewlines)
            if !stripped.isEmpty { return stripped }
        }
        return trimmed.isEmpty ? (host ?? id) : trimmed
    }

    public static func formatBaseURL(host rawHost: String, port: Int) -> String? {
        let cleaned = stripScopeIdentifier(from: rawHost).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty, port > 0, port <= 65535 else { return nil }
        let hostPart: String
        if cleaned.contains(":"), !cleaned.hasPrefix("[") {
            hostPart = "[\(cleaned)]"
        } else {
            hostPart = cleaned
        }
        return "http://\(hostPart):\(port)"
    }

    private static func stripScopeIdentifier(from host: String) -> String {
        if let pct = host.firstIndex(of: "%") {
            return String(host[..<pct])
        }
        if host.hasSuffix(".") {
            return String(host.dropLast())
        }
        return host
    }
}

// MARK: - Serialized Network.framework Browser Engine

private final class BonjourBrowserEngine: @unchecked Sendable {
    private let queue = DispatchQueue(label: "dev.vibemux.apple.bonjour", qos: .userInitiated)
    private let serviceType: String
    private let onUpdate: @Sendable ([DiscoveredBonjourMac], Bool, String?) -> Void

    private var browser: NWBrowser?
    private var resolvedById: [String: DiscoveredBonjourMac] = [:]
    private var probesById: [String: NWConnection] = [:]
    private var isBrowsing = false
    private var lastError: String?

    init(
        serviceType: String = "_vibemux._tcp",
        onUpdate: @escaping @Sendable ([DiscoveredBonjourMac], Bool, String?) -> Void
    ) {
        self.serviceType = serviceType
        self.onUpdate = onUpdate
    }

    func start() {
        queue.async { [weak self] in
            guard let self, self.browser == nil else { return }

            let descriptor = NWBrowser.Descriptor.bonjour(type: self.serviceType, domain: "local.")
            let params = NWParameters.tcp
            params.includePeerToPeer = true

            let browser = NWBrowser(for: descriptor, using: params)
            self.browser = browser

            browser.stateUpdateHandler = { [weak self] state in
                guard let self else { return }
                switch state {
                case .ready:
                    self.isBrowsing = true
                    self.lastError = nil
                    self.emit()
                case .failed(let error):
                    self.isBrowsing = false
                    self.lastError = error.localizedDescription
                    self.emit()
                case .cancelled:
                    self.isBrowsing = false
                    self.emit()
                default:
                    break
                }
            }

            browser.browseResultsChangedHandler = { [weak self] results, _ in
                guard let self else { return }
                self.handleResults(results)
            }

            browser.start(queue: self.queue)
        }
    }

    func stop() {
        queue.async { [weak self] in
            guard let self else { return }
            self.browser?.cancel()
            self.browser = nil
            for probe in self.probesById.values {
                probe.cancel()
            }
            self.probesById.removeAll()
            self.isBrowsing = false
            self.emit()
        }
    }

    private func handleResults(_ results: Set<NWBrowser.Result>) {
        var currentIds = Set<String>()

        for result in results {
            guard case .service(let name, let type, let domain, _) = result.endpoint else {
                continue
            }
            let id = "\(name).\(type)\(domain)"
            currentIds.insert(id)

            if resolvedById[id] == nil {
                resolvedById[id] = DiscoveredBonjourMac(id: id, name: name)
            }

            if resolvedById[id]?.baseURL == nil, probesById[id] == nil {
                resolve(id: id, name: name, endpoint: result.endpoint)
            }
        }

        // Remove services no longer advertised
        for staleId in Array(resolvedById.keys) where !currentIds.contains(staleId) {
            resolvedById.removeValue(forKey: staleId)
            probesById[staleId]?.cancel()
            probesById.removeValue(forKey: staleId)
        }

        emit()
    }

    private func resolve(id: String, name: String, endpoint: NWEndpoint) {
        let params = NWParameters.tcp
        params.includePeerToPeer = true
        let connection = NWConnection(to: endpoint, using: params)
        probesById[id] = connection

        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection else { return }
            switch state {
            case .ready:
                if let remote = connection.currentPath?.remoteEndpoint,
                   case .hostPort(let host, let port) = remote
                {
                    let rawHost = Self.extractHostString(host)
                    let portValue = Int(port.rawValue)
                    let url = rawHost.flatMap { DiscoveredBonjourMac.formatBaseURL(host: $0, port: portValue) }
                    self.resolvedById[id] = DiscoveredBonjourMac(
                        id: id,
                        name: name,
                        host: rawHost,
                        port: portValue,
                        baseURL: url
                    )
                    self.emit()
                }
                self.probesById.removeValue(forKey: id)
                connection.cancel()
            case .failed, .cancelled:
                if self.probesById[id] === connection {
                    self.probesById.removeValue(forKey: id)
                }
            default:
                break
            }
        }

        connection.start(queue: queue)

        // Safety timeout so probe sockets never linger if a host is temporarily unreachable
        queue.asyncAfter(deadline: .now() + 5.0) { [weak self, weak connection] in
            guard let self, let connection, self.probesById[id] === connection else { return }
            self.probesById.removeValue(forKey: id)
            connection.cancel()
        }
    }

    private static func extractHostString(_ host: NWEndpoint.Host) -> String? {
        switch host {
        case .ipv4(let addr):
            return "\(addr)"
        case .ipv6(let addr):
            return "\(addr)"
        case .name(let hostname, _):
            return hostname
        @unknown default:
            return nil
        }
    }

    private func emit() {
        let sorted = resolvedById.values.sorted { lhs, rhs in
            if (lhs.baseURL != nil) != (rhs.baseURL != nil) {
                return lhs.baseURL != nil
            }
            return lhs.displayName.localizedCaseInsensitiveCompare(rhs.displayName) == .orderedAscending
        }
        onUpdate(sorted, isBrowsing, lastError)
    }
}

// MARK: - Main-Actor Observable Bonjour Discovery

@MainActor
@Observable
public final class BonjourDiscovery {
    public var discoveredMacs: [DiscoveredBonjourMac] = []
    public var isBrowsing: Bool = false
    public var lastError: String?

    private var engine: BonjourBrowserEngine?

    public init() {}

    public func start() {
        guard engine == nil else { return }
        isBrowsing = true
        lastError = nil

        let browserEngine = BonjourBrowserEngine(serviceType: "_vibemux._tcp") { [weak self] macs, browsing, error in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.discoveredMacs = macs
                self.isBrowsing = browsing
                self.lastError = error
            }
        }
        self.engine = browserEngine
        browserEngine.start()
    }

    public func stop() {
        engine?.stop()
        engine = nil
        isBrowsing = false
    }
}
