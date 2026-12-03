import Foundation
#if os(macOS)
import AppKit
import Carbon.HIToolbox
#endif

// MARK: - Fail-Closed Window Glass Access Guard (Pure, Deterministic & Testable)

public enum WindowGlassDenialReason: String, Sendable, Equatable, LocalizedError {
    case windowGlassStopped = "WINDOW_GLASS_STOPPED"
    case accessibilityRequired = "ACCESSIBILITY_REQUIRED"
    case screenLocked = "SCREEN_LOCKED"
    case secureInputActive = "SECURE_INPUT_ACTIVE"
    case windowNotFocused = "WINDOW_NOT_FOCUSED"
    case windowIdentityMismatch = "WINDOW_IDENTITY_MISMATCH"
    case controlRequired = "CONTROL_REQUIRED"
    case staleControlEpoch = "STALE_CONTROL_EPOCH"

    public var errorDescription: String? {
        switch self {
        case .windowGlassStopped:
            "Window Glass session is stopped."
        case .accessibilityRequired:
            "Watch-Only · Grant Accessibility in System Settings on Mac for interactive control."
        case .screenLocked:
            "Mac screen is locked — remote input halted."
        case .secureInputActive:
            "macOS Secure Event Input is active (password / keychain field) — remote input halted."
        case .windowNotFocused:
            "Shared window is not focused or is minimized — remote input blocked."
        case .windowIdentityMismatch:
            "Window identity mismatch (windowId, windowInstanceId, and ownerPid must all match; PID alone is never trusted)."
        case .controlRequired:
            "Session is in Watch mode — explicit Take Over control is required before sending input."
        case .staleControlEpoch:
            "Stale control epoch — remote control was released or superseded."
        }
    }
}

public enum WindowGlassGuardDecision: Sendable, Equatable {
    case allowed
    case denied(WindowGlassDenialReason)

    public var isAllowed: Bool {
        if case .allowed = self { return true }
        return false
    }

    public var denialReason: WindowGlassDenialReason? {
        if case .denied(let reason) = self { return reason }
        return nil
    }
}

public struct WindowGlassControlRequest: Sendable, Equatable {
    public let clientId: String
    public let controlEpoch: Int
    public let expectedWindowId: String
    public let expectedWindowInstanceId: String
    public let expectedOwnerPid: Int

    public init(
        clientId: String,
        controlEpoch: Int,
        expectedWindowId: String,
        expectedWindowInstanceId: String,
        expectedOwnerPid: Int
    ) {
        self.clientId = clientId
        self.controlEpoch = controlEpoch
        self.expectedWindowId = expectedWindowId
        self.expectedWindowInstanceId = expectedWindowInstanceId
        self.expectedOwnerPid = expectedOwnerPid
    }
}

/// Fail-closed authorization guard for Window Glass control takeover & input routing.
/// Enforces:
/// 1. Session active (not stopped)
/// 2. Screen NOT locked
/// 3. Secure Event Input NOT active (`IsSecureEventInputEnabled()` on macOS)
/// 4. Target window IS focused
/// 5. Exact `(windowId, windowInstanceId, ownerPid)` triple match — PID alone is NEVER sufficient!
/// 6. Active controller & exact `controlEpoch` match for input dispatch.
public struct WindowGlassAccessGuard: Sendable {
    public init() {}

    /// Evaluates whether a viewer is permitted to acquire Take Over control of `session`.
    public func validateTakeOver(
        session: GlassSessionState,
        expectedWindowId: String,
        expectedWindowInstanceId: String,
        expectedOwnerPid: Int? = nil,
        systemScreenLocked: Bool = false,
        systemSecureInputActive: Bool = false
    ) -> WindowGlassGuardDecision {
        if session.status == .stopped || session.stopReason != nil {
            return .denied(.windowGlassStopped)
        }
        if session.window.sourceKind == .externalWindow && !session.accessibilityGranted {
            return .denied(.accessibilityRequired)
        }
        if session.window.screenLocked || systemScreenLocked {
            return .denied(.screenLocked)
        }
        if session.window.secureInputActive || systemSecureInputActive {
            return .denied(.secureInputActive)
        }
        if !session.window.focused || session.window.windowMinimized {
            return .denied(.windowNotFocused)
        }
        if !matchesWindowIdentity(
            actual: session.window,
            expectedWindowId: expectedWindowId,
            expectedWindowInstanceId: expectedWindowInstanceId,
            expectedOwnerPid: expectedOwnerPid ?? session.window.ownerPid
        ) {
            return .denied(.windowIdentityMismatch)
        }
        return .allowed
    }

    /// Evaluates whether an incoming input event may be delivered to the target window.
    public func validateInput(
        session: GlassSessionState,
        request: WindowGlassControlRequest,
        systemScreenLocked: Bool = false,
        systemSecureInputActive: Bool = false
    ) -> WindowGlassGuardDecision {
        if session.status == .stopped || session.stopReason != nil {
            return .denied(.windowGlassStopped)
        }
        if session.window.sourceKind == .externalWindow && !session.accessibilityGranted {
            return .denied(.accessibilityRequired)
        }
        if session.window.screenLocked || systemScreenLocked {
            return .denied(.screenLocked)
        }
        if session.window.secureInputActive || systemSecureInputActive {
            return .denied(.secureInputActive)
        }
        if !session.window.focused || session.window.windowMinimized {
            return .denied(.windowNotFocused)
        }
        if !matchesWindowIdentity(
            actual: session.window,
            expectedWindowId: request.expectedWindowId,
            expectedWindowInstanceId: request.expectedWindowInstanceId,
            expectedOwnerPid: request.expectedOwnerPid
        ) {
            return .denied(.windowIdentityMismatch)
        }
        guard session.status == .controlled,
              let controllerId = session.controllerClientId,
              !controllerId.isEmpty,
              controllerId == request.clientId
        else {
            return .denied(.controlRequired)
        }
        guard request.controlEpoch == session.epoch else {
            return .denied(.staleControlEpoch)
        }
        return .allowed
    }

    /// Strict triple identity check: windowId + windowInstanceId + ownerPid must all match.
    /// Matching PID alone with a different `windowInstanceId` or `windowId` ALWAYS fails closed.
    public func matchesWindowIdentity(
        actual: GlassWindowIdentity,
        expectedWindowId: String,
        expectedWindowInstanceId: String,
        expectedOwnerPid: Int
    ) -> Bool {
        guard !actual.windowId.isEmpty,
              !actual.windowInstanceId.isEmpty,
              actual.ownerPid > 0
        else {
            return false
        }
        return actual.windowId == expectedWindowId
            && actual.windowInstanceId == expectedWindowInstanceId
            && actual.ownerPid == expectedOwnerPid
    }
}

// MARK: - Live macOS System Safety Monitor (Screen Lock + Carbon Secure Event Input — ZERO Permissions!)

#if os(macOS)
@MainActor
public final class WindowGlassSystemSafetyMonitor {
    public private(set) var isScreenLocked: Bool = false
    public private(set) var isSecureInputActive: Bool = false

    private final class CleanupBag: @unchecked Sendable {
        private let lock = NSLock()
        private var distributedObservers: [NSObjectProtocol] = []
        private var workspaceObservers: [NSObjectProtocol] = []
        private var pollTask: Task<Void, Never>?

        func set(
            distributed: [NSObjectProtocol],
            workspace: [NSObjectProtocol],
            pollTask: Task<Void, Never>
        ) {
            cleanup()
            lock.lock()
            distributedObservers = distributed
            workspaceObservers = workspace
            self.pollTask = pollTask
            lock.unlock()
        }

        func cleanup() {
            lock.lock()
            let dist = distributedObservers
            let ws = workspaceObservers
            let task = pollTask
            distributedObservers.removeAll()
            workspaceObservers.removeAll()
            pollTask = nil
            lock.unlock()

            task?.cancel()
            if !dist.isEmpty {
                let dnc = DistributedNotificationCenter.default()
                for obs in dist { dnc.removeObserver(obs) }
            }
            if !ws.isEmpty {
                let wsnc = NSWorkspace.shared.notificationCenter
                for obs in ws { wsnc.removeObserver(obs) }
            }
        }

        deinit {
            cleanup()
        }
    }

    private let cleanupBag = CleanupBag()
    private var onChange: ((Bool, Bool) -> Void)?

    public init() {}

    /// Reads real macOS Carbon HIToolbox `IsSecureEventInputEnabled()`. Requires ZERO permissions.
    public static func querySystemSecureEventInputEnabled() -> Bool {
        IsSecureEventInputEnabled()
    }

    public func start(onChange: @escaping (Bool, Bool) -> Void) {
        stop()
        self.onChange = onChange
        self.isSecureInputActive = Self.querySystemSecureEventInputEnabled()

        let dnc = DistributedNotificationCenter.default()
        let lockObs = dnc.addObserver(
            forName: NSNotification.Name("com.apple.screenIsLocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateScreenLocked(true)
            }
        }

        let unlockObs = dnc.addObserver(
            forName: NSNotification.Name("com.apple.screenIsUnlocked"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateScreenLocked(false)
            }
        }

        let wsnc = NSWorkspace.shared.notificationCenter
        let resignObs = wsnc.addObserver(
            forName: NSWorkspace.sessionDidResignActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateScreenLocked(true)
            }
        }

        let becomeActiveObs = wsnc.addObserver(
            forName: NSWorkspace.sessionDidBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateScreenLocked(false)
            }
        }

        // Poll IsSecureEventInputEnabled() at 250ms so password/Keychain fields immediately halt input.
        let pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 250_000_000)
                guard !Task.isCancelled, let self else { break }
                let active = Self.querySystemSecureEventInputEnabled()
                if active != self.isSecureInputActive {
                    self.isSecureInputActive = active
                    self.onChange?(self.isScreenLocked, self.isSecureInputActive)
                }
            }
        }

        cleanupBag.set(
            distributed: [lockObs, unlockObs],
            workspace: [resignObs, becomeActiveObs],
            pollTask: pollTask
        )
    }

    public func stop() {
        cleanupBag.cleanup()
        onChange = nil
    }

    private func updateScreenLocked(_ locked: Bool) {
        guard locked != isScreenLocked else { return }
        isScreenLocked = locked
        onChange?(isScreenLocked, isSecureInputActive)
    }
}
#endif
