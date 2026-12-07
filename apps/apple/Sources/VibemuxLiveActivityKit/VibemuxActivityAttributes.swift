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

        public init(
            sessionTitle: String,
            harness: String,
            oscState: Osc7501State,
            oscMessage: String,
            pendingApprovals: Int,
            progress: Double,
            blockedCount: Int = 0
        ) {
            self.sessionTitle = sessionTitle
            self.harness = harness
            self.oscState = oscState
            self.oscMessage = oscMessage
            self.pendingApprovals = pendingApprovals
            self.progress = progress
            self.blockedCount = blockedCount
        }
    }

    public var sessionId: String

    public init(sessionId: String) {
        self.sessionId = sessionId
    }
}
#endif
