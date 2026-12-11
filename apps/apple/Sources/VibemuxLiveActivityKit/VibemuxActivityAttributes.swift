import Foundation
#if os(iOS)
import ActivityKit
#endif

public enum Osc7501State: String, Codable, Sendable, CaseIterable, Hashable {
    case idle
    case working
    case blocked
    case done
}

#if os(iOS)
public struct VibemuxActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable, Sendable {
        public var sessionTitle: String
        public var harness: String
        public var oscState: Osc7501State
        public var oscMessage: String
        public var pendingApprovals: Int
        public var progress: Double
        public var blockedCount: Int
        public var coolingCacheCount: Int
        public var blockedChildCount: Int

        public init(
            sessionTitle: String,
            harness: String,
            oscState: Osc7501State,
            oscMessage: String,
            pendingApprovals: Int,
            progress: Double,
            blockedCount: Int = 0,
            coolingCacheCount: Int = 0,
            blockedChildCount: Int = 0
        ) {
            self.sessionTitle = sessionTitle
            self.harness = harness
            self.oscState = oscState
            self.oscMessage = oscMessage
            self.pendingApprovals = pendingApprovals
            self.progress = progress
            self.blockedCount = blockedCount
            self.coolingCacheCount = coolingCacheCount
            self.blockedChildCount = blockedChildCount
        }

        private enum CodingKeys: String, CodingKey {
            case sessionTitle
            case harness
            case oscState
            case oscMessage
            case pendingApprovals
            case progress
            case blockedCount
            case coolingCacheCount
            case blockedChildCount
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.sessionTitle = try c.decode(String.self, forKey: .sessionTitle)
            self.harness = try c.decode(String.self, forKey: .harness)
            self.oscState = try c.decode(Osc7501State.self, forKey: .oscState)
            self.oscMessage = try c.decode(String.self, forKey: .oscMessage)
            self.pendingApprovals = try c.decodeIfPresent(Int.self, forKey: .pendingApprovals) ?? 0
            self.progress = try c.decodeIfPresent(Double.self, forKey: .progress) ?? 0
            self.blockedCount = try c.decodeIfPresent(Int.self, forKey: .blockedCount) ?? 0
            self.coolingCacheCount = try c.decodeIfPresent(Int.self, forKey: .coolingCacheCount) ?? 0
            self.blockedChildCount = try c.decodeIfPresent(Int.self, forKey: .blockedChildCount) ?? 0
        }
    }

    public var sessionId: String

    public init(sessionId: String) {
        self.sessionId = sessionId
    }
}
#endif
