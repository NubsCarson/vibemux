import Foundation

struct ModelConnection: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let baseUrl: String
    let modelId: String
    let hasApiKey: Bool
}

struct ModelConnectionsResponse: Decodable {
    let connections: [ModelConnection]
}

struct ModelConnectionResponse: Decodable {
    let connection: ModelConnection
}

struct ModelConnectionMutation: Encodable {
    let name: String
    let baseUrl: String
    let modelId: String
    let apiKey: String?
}

struct ModelConnectionDraft {
    var name: String
    var baseUrl: String
    var modelId: String
    var apiKey = ""
    var removeKey = false
    let original: ModelConnection?

    init(_ original: ModelConnection? = nil) {
        self.original = original
        name = original?.name ?? ""
        baseUrl = original?.baseUrl ?? ""
        modelId = original?.modelId ?? ""
    }

    var mutation: ModelConnectionMutation {
        let key = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        return ModelConnectionMutation(name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                                       baseUrl: baseUrl.trimmingCharacters(in: .whitespacesAndNewlines),
                                       modelId: modelId.trimmingCharacters(in: .whitespacesAndNewlines),
                                       apiKey: removeKey ? "" : (key.isEmpty ? nil : key))
    }

    func validationMessage(daemonURL: String) -> String? {
        let body = mutation
        guard !body.name.isEmpty, !body.baseUrl.isEmpty, !body.modelId.isEmpty else { return "Enter a name, base URL, and model ID." }
        guard let parts = URLComponents(string: body.baseUrl),
              let scheme = parts.scheme?.lowercased(), ["https", "http"].contains(scheme),
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil else {
            return "Enter an HTTP or HTTPS base URL without credentials, a query, or a fragment."
        }
        if let key = body.apiKey, !key.isEmpty, !Self.canSendKey(toDaemon: daemonURL) {
            return "Connect to the Vibemux daemon over HTTPS to send an API key."
        }
        if (original?.hasApiKey == true && !removeKey || body.apiKey?.isEmpty == false),
           scheme != "https", !Self.isLiteralLoopback(host) {
            return "Use HTTPS for an API key sent to another device."
        }
        if let original, original.hasApiKey, original.baseUrl != body.baseUrl, body.apiKey == nil {
            return "Enter a key for the new URL, or remove the saved key."
        }
        return nil
    }

    private static func isLiteralLoopback(_ host: String) -> Bool {
        if host == "[::1]" || host == "::1" { return true }
        let octets = host.split(separator: ".", omittingEmptySubsequences: false)
        return octets.count == 4 && octets.first == "127" && octets.allSatisfy { part in
            guard let byte = UInt8(part) else { return false }
            return String(byte) == part
        }
    }

    static func canSendKey(toDaemon endpoint: String) -> Bool {
        URLComponents(string: endpoint)?.scheme?.lowercased() == "https" || DaemonConnectionConfig.isLoopbackURL(endpoint)
    }
}
