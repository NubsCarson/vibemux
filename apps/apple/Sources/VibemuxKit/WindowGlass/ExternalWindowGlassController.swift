import CoreGraphics
import Foundation
#if os(macOS)
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import CoreMedia
import CoreVideo
import Observation
import ScreenCaptureKit
#endif

// MARK: - Pure, Unit-Testable External Single-Window Input Fence (Cross-Platform)

public struct ExternalWindowTarget: Sendable, Equatable {
    public let windowId: UInt32
    public let windowInstanceId: String
    public let ownerPid: Int
    public let appBundleId: String
    public let title: String
    public let frame: CGRect
    public let scaleFactor: Double

    public init(
        windowId: UInt32,
        windowInstanceId: String,
        ownerPid: Int,
        appBundleId: String,
        title: String,
        frame: CGRect,
        scaleFactor: Double = 2.0
    ) {
        self.windowId = windowId
        self.windowInstanceId = windowInstanceId
        self.ownerPid = ownerPid
        self.appBundleId = appBundleId
        self.title = title
        self.frame = frame
        self.scaleFactor = scaleFactor
    }
}

public struct ExternalWindowLiveSnapshot: Sendable, Equatable {
    public let accessibilityGranted: Bool
    public let frontmostPid: Int?
    public let frontmostWindowId: UInt32?
    public let windowVisible: Bool
    public let windowMinimized: Bool
    public let windowClosed: Bool
    public let secureInputActive: Bool
    public let screenLocked: Bool
    public let selectedWindowFrame: CGRect

    public init(
        accessibilityGranted: Bool,
        frontmostPid: Int?,
        frontmostWindowId: UInt32?,
        windowVisible: Bool,
        windowMinimized: Bool,
        windowClosed: Bool = false,
        secureInputActive: Bool,
        screenLocked: Bool,
        selectedWindowFrame: CGRect
    ) {
        self.accessibilityGranted = accessibilityGranted
        self.frontmostPid = frontmostPid
        self.frontmostWindowId = frontmostWindowId
        self.windowVisible = windowVisible
        self.windowMinimized = windowMinimized
        self.windowClosed = windowClosed
        self.secureInputActive = secureInputActive
        self.screenLocked = screenLocked
        self.selectedWindowFrame = selectedWindowFrame
    }
}

public enum ExternalWindowFenceDenialReason: String, Sendable, Equatable, LocalizedError {
    case accessibilityRequired = "ACCESSIBILITY_REQUIRED"
    case screenLocked = "SCREEN_LOCKED"
    case secureInputActive = "SECURE_INPUT_ACTIVE"
    case windowClosed = "WINDOW_CLOSED"
    case windowMinimized = "WINDOW_MINIMIZED"
    case windowNotVisible = "WINDOW_NOT_VISIBLE"
    case frontmostPidMismatch = "FRONTMOST_PID_MISMATCH"
    case frontmostWindowMismatch = "FRONTMOST_WINDOW_MISMATCH"
    case invalidWindowFrame = "INVALID_WINDOW_FRAME"
    case invalidCoordinate = "INVALID_COORDINATE"

    public var errorDescription: String? {
        switch self {
        case .accessibilityRequired:
            "Watch-Only · Grant Accessibility in System Settings for Interactive Control"
        case .screenLocked:
            "Mac screen is locked — external window input blocked."
        case .secureInputActive:
            "macOS Secure Event Input is active — external window input blocked."
        case .windowClosed:
            "Selected window was closed — external window input blocked."
        case .windowMinimized:
            "Selected window is minimized — external window input blocked."
        case .windowNotVisible:
            "Selected window is not visible on screen — external window input blocked."
        case .frontmostPidMismatch:
            "Selected window's app is not frontmost — background input is strictly forbidden."
        case .frontmostWindowMismatch:
            "Selected window is not the frontmost window — background input is strictly forbidden."
        case .invalidWindowFrame:
            "Selected window bounds are invalid — cannot clamp input safely."
        case .invalidCoordinate:
            "Normalized input coordinate is non-finite."
        }
    }
}

public enum ExternalWindowFenceDecision: Sendable, Equatable {
    case allowed(screenPoint: CGPoint, clampedXNorm: Double, clampedYNorm: Double)
    case denied(ExternalWindowFenceDenialReason)

    public var isAllowed: Bool {
        if case .allowed = self { return true }
        return false
    }

    public var denialReason: ExternalWindowFenceDenialReason? {
        if case .denied(let reason) = self { return reason }
        return nil
    }

    public var screenPoint: CGPoint? {
        if case .allowed(let pt, _, _) = self { return pt }
        return nil
    }
}

/// Fail-closed input fence enforcing ALL Milestone 2 invariants before any `CGEvent` synthesis:
/// 1. `accessibilityGranted == true`
/// 2. `!screenLocked` and `!secureInputActive`
/// 3. `!windowClosed`, `!windowMinimized`, and `windowVisible == true`
/// 4. `frontmostPid == selectedWindow.ownerPid` (ZERO background app input)
/// 5. `frontmostWindowId == selectedWindow.windowId` (ZERO background window input even within same PID)
/// 6. Clamps `(xNorm, yNorm)` strictly inside `[0.0, 1.0]` AND strictly inside `selectedWindowFrame` (`CGRect.contains == true`).
public struct ExternalWindowInputFence: Sendable {
    public static let watchOnlyAccessibilityBanner =
        "Watch-Only · Grant Accessibility in System Settings for Interactive Control"

    public init() {}

    public static func evaluate(
        selectedWindow: ExternalWindowTarget,
        snapshot: ExternalWindowLiveSnapshot,
        xNorm: Double = 0.5,
        yNorm: Double = 0.5
    ) -> ExternalWindowFenceDecision {
        guard snapshot.accessibilityGranted else {
            return .denied(.accessibilityRequired)
        }
        guard !snapshot.screenLocked else {
            return .denied(.screenLocked)
        }
        guard !snapshot.secureInputActive else {
            return .denied(.secureInputActive)
        }
        guard !snapshot.windowClosed else {
            return .denied(.windowClosed)
        }
        guard !snapshot.windowMinimized else {
            return .denied(.windowMinimized)
        }
        guard snapshot.windowVisible else {
            return .denied(.windowNotVisible)
        }
        guard selectedWindow.ownerPid > 0, snapshot.frontmostPid == selectedWindow.ownerPid else {
            return .denied(.frontmostPidMismatch)
        }
        guard selectedWindow.windowId > 0, snapshot.frontmostWindowId == selectedWindow.windowId else {
            return .denied(.frontmostWindowMismatch)
        }

        let frame = snapshot.selectedWindowFrame
        guard !frame.isNull,
              !frame.isInfinite,
              frame.origin.x.isFinite,
              frame.origin.y.isFinite,
              frame.width.isFinite,
              frame.height.isFinite,
              frame.width >= 2.0,
              frame.height >= 2.0
        else {
            return .denied(.invalidWindowFrame)
        }

        guard xNorm.isFinite, yNorm.isFinite else {
            return .denied(.invalidCoordinate)
        }

        let clampedX = min(max(xNorm, 0.0), 1.0)
        let clampedY = min(max(yNorm, 0.0), 1.0)

        // Keep the synthesized point strictly inside half-open `CGRect.contains` bounds `[minX, maxX) x [minY, maxY)`.
        let maxInsideX = max(frame.minX, frame.maxX - 1.0)
        let maxInsideY = max(frame.minY, frame.maxY - 1.0)
        let px = min(max(frame.minX + CGFloat(clampedX) * frame.width, frame.minX), maxInsideX)
        let py = min(max(frame.minY + CGFloat(clampedY) * frame.height, frame.minY), maxInsideY)

        return .allowed(
            screenPoint: CGPoint(x: px, y: py),
            clampedXNorm: clampedX,
            clampedYNorm: clampedY
        )
    }
}

#if os(macOS)

// MARK: - macOS Read-Only Permission & Live Window Inspector (ZERO TCC Mutations)

public enum ExternalWindowPermissionProbe {
    /// Read-only Screen Recording permission check. NEVER modifies macOS privacy/TCC settings.
    public static func isScreenRecordingGranted() -> Bool {
        CGPreflightScreenCaptureAccess()
    }

    /// Read-only Accessibility permission check. NEVER prompts or alters macOS TCC settings.
    public static func isAccessibilityGranted() -> Bool {
        AXIsProcessTrusted()
    }

    public static let screenRecordingGuidance =
        "Screen Recording permission is required to capture a single external Mac window. Enable Vibemux in System Settings → Privacy & Security → Screen & System Audio Recording, then click Pick Mac Window."
}

private struct ExternalWindowListInspection: Sendable {
    let frontmostPid: Int?
    let frontmostWindowId: UInt32?
    let windowVisible: Bool
    let windowMinimized: Bool
    let windowClosed: Bool
    let liveFrame: CGRect
    let liveTitle: String?
}

private enum ExternalWindowCGInspector {
    static func inspect(
        targetWindowId: UInt32,
        fallbackFrame: CGRect
    ) -> ExternalWindowListInspection {
        let frontmostPid = NSWorkspace.shared.frontmostApplication.map { Int($0.processIdentifier) }
        let onScreenRaw = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] ?? []

        var frontmostWindowId: UInt32?
        var targetFoundOnScreen = false
        var liveFrame = fallbackFrame
        var liveTitle: String?

        for info in onScreenRaw {
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            let alpha = (info[kCGWindowAlpha as String] as? Double) ?? 1.0
            let widNumber = info[kCGWindowNumber as String] as? NSNumber
            let pidNumber = info[kCGWindowOwnerPID as String] as? NSNumber
            guard let wid = widNumber?.uint32Value, let pid = pidNumber?.intValue else { continue }

            let bounds = parseBounds(info[kCGWindowBounds as String])

            // First visible normal-layer window owned by the frontmost app is the active frontmost window.
            if frontmostWindowId == nil,
               layer == 0,
               alpha > 0.01,
               let fp = frontmostPid,
               pid == fp,
               let bounds,
               bounds.width >= 2,
               bounds.height >= 2
            {
                frontmostWindowId = wid
            }

            if wid == targetWindowId {
                targetFoundOnScreen = alpha > 0.01
                if let bounds, bounds.width >= 2, bounds.height >= 2 {
                    liveFrame = bounds
                }
                if let name = info[kCGWindowName as String] as? String, !name.isEmpty {
                    liveTitle = name
                }
            }
        }

        if targetFoundOnScreen {
            return ExternalWindowListInspection(
                frontmostPid: frontmostPid,
                frontmostWindowId: frontmostWindowId,
                windowVisible: true,
                windowMinimized: false,
                windowClosed: false,
                liveFrame: liveFrame,
                liveTitle: liveTitle
            )
        }

        // Distinguish minimized/hidden window (still exists in `.optionAll`) from permanently closed window.
        let allWindowsRaw = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []
        let existsInAll = allWindowsRaw.contains { info in
            (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value == targetWindowId
        }

        return ExternalWindowListInspection(
            frontmostPid: frontmostPid,
            frontmostWindowId: frontmostWindowId,
            windowVisible: false,
            windowMinimized: existsInAll,
            windowClosed: !existsInAll,
            liveFrame: liveFrame,
            liveTitle: liveTitle
        )
    }

    static func resolveFallbackWindow(matching contentRect: CGRect) -> ExternalWindowTarget? {
        let onScreenRaw = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) as? [[String: Any]] ?? []

        var bestMatch: (score: CGFloat, target: ExternalWindowTarget)?
        for info in onScreenRaw {
            let layer = (info[kCGWindowLayer as String] as? Int) ?? 0
            guard layer == 0,
                  let wid = (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value,
                  let pid = (info[kCGWindowOwnerPID as String] as? NSNumber)?.intValue,
                  let bounds = parseBounds(info[kCGWindowBounds as String]),
                  bounds.width >= 16,
                  bounds.height >= 16
            else { continue }

            let score = abs(bounds.minX - contentRect.minX)
                + abs(bounds.minY - contentRect.minY)
                + abs(bounds.width - contentRect.width)
                + abs(bounds.height - contentRect.height)

            let app = NSRunningApplication(processIdentifier: pid_t(pid))
            let bundleId = app?.bundleIdentifier ?? (info[kCGWindowOwnerName as String] as? String ?? "unknown.app")
            let rawTitle = (info[kCGWindowName as String] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let ownerName = (info[kCGWindowOwnerName as String] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = (rawTitle?.isEmpty == false) ? rawTitle! : (ownerName ?? "Window #\(wid)")

            let target = ExternalWindowTarget(
                windowId: wid,
                windowInstanceId: UUID().uuidString.lowercased(),
                ownerPid: pid,
                appBundleId: bundleId,
                title: title,
                frame: bounds,
                scaleFactor: Double(NSScreen.main?.backingScaleFactor ?? 2.0)
            )
            if bestMatch == nil || score < bestMatch!.score {
                bestMatch = (score, target)
            }
        }
        return bestMatch?.target
    }

    private static func parseBounds(_ raw: Any?) -> CGRect? {
        guard let dict = raw as? NSDictionary else { return nil }
        return CGRect(dictionaryRepresentation: dict)
    }
}

// MARK: - Tightly Fenced CGEvent Synthesizer (ONLY Invoked After Fence & Accessibility Pass!)

private enum ExternalWindowCGEventSynthesizer {
    static func synthesize(
        event: GlassInputEvent,
        clampedScreenPoint: CGPoint
    ) {
        guard AXIsProcessTrusted() else { return }
        let source = CGEventSource(stateID: .hidSystemState)

        switch event.kind {
        case .move:
            if let move = CGEvent(
                mouseEventSource: source,
                mouseType: .mouseMoved,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: .left
            ) {
                move.post(tap: .cghidEventTap)
            }

        case .down:
            let isRight = event.button == .right
            if let down = CGEvent(
                mouseEventSource: source,
                mouseType: isRight ? .rightMouseDown : .leftMouseDown,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: isRight ? .right : .left
            ) {
                down.post(tap: .cghidEventTap)
            }

        case .up:
            let isRight = event.button == .right
            if let up = CGEvent(
                mouseEventSource: source,
                mouseType: isRight ? .rightMouseUp : .leftMouseUp,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: isRight ? .right : .left
            ) {
                up.post(tap: .cghidEventTap)
            }

        case .click:
            let isRight = event.button == .right
            let button: CGMouseButton = isRight ? .right : .left
            let downType: CGEventType = isRight ? .rightMouseDown : .leftMouseDown
            let upType: CGEventType = isRight ? .rightMouseUp : .leftMouseUp
            if let down = CGEvent(
                mouseEventSource: source,
                mouseType: downType,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: button
            ) {
                down.setIntegerValueField(.mouseEventClickState, value: 1)
                down.post(tap: .cghidEventTap)
            }
            if let up = CGEvent(
                mouseEventSource: source,
                mouseType: upType,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: button
            ) {
                up.setIntegerValueField(.mouseEventClickState, value: 1)
                up.post(tap: .cghidEventTap)
            }

        case .scroll:
            // Move cursor strictly inside the fenced window first so scroll never leaks to another window.
            if let move = CGEvent(
                mouseEventSource: source,
                mouseType: .mouseMoved,
                mouseCursorPosition: clampedScreenPoint,
                mouseButton: .left
            ) {
                move.post(tap: .cghidEventTap)
            }
            let dy = Int32(clamping: Int((-(event.deltaY ?? 0)).rounded()))
            let dx = Int32(clamping: Int((-(event.deltaX ?? 0)).rounded()))
            if let scroll = CGEvent(
                scrollWheelEvent2Source: source,
                units: .pixel,
                wheelCount: 2,
                wheel1: dy,
                wheel2: dx,
                wheel3: 0
            ) {
                scroll.location = clampedScreenPoint
                scroll.post(tap: .cghidEventTap)
            }

        case .text:
            guard let rawText = event.text, !rawText.isEmpty else { return }
            let utf16 = Array(rawText.utf16)
            let chunkSize = 16
            var offset = 0
            while offset < utf16.count {
                let end = min(offset + chunkSize, utf16.count)
                var slice = Array(utf16[offset ..< end])
                if let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true) {
                    down.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
                    down.post(tap: .cghidEventTap)
                }
                if let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) {
                    up.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: &slice)
                    up.post(tap: .cghidEventTap)
                }
                offset = end
            }

        case .key:
            guard let rawKey = event.key, !rawKey.isEmpty else { return }
            let flags = modifierFlags(for: event.modifiers ?? [])
            if let keyCode = keyCodeForName(rawKey) {
                if let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true) {
                    down.flags = flags
                    down.post(tap: .cghidEventTap)
                }
                if let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false) {
                    up.flags = flags
                    up.post(tap: .cghidEventTap)
                }
            } else if rawKey.count == 1 {
                var chars = Array(rawKey.utf16)
                if let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true) {
                    down.flags = flags
                    down.keyboardSetUnicodeString(stringLength: chars.count, unicodeString: &chars)
                    down.post(tap: .cghidEventTap)
                }
                if let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) {
                    up.flags = flags
                    up.keyboardSetUnicodeString(stringLength: chars.count, unicodeString: &chars)
                    up.post(tap: .cghidEventTap)
                }
            }
        }
    }

    private static func modifierFlags(for modifiers: [GlassKeyModifier]) -> CGEventFlags {
        var flags: CGEventFlags = []
        for mod in modifiers {
            switch mod {
            case .shift: flags.insert(.maskShift)
            case .control: flags.insert(.maskControl)
            case .option: flags.insert(.maskAlternate)
            case .command: flags.insert(.maskCommand)
            }
        }
        return flags
    }

    private static func keyCodeForName(_ raw: String) -> CGKeyCode? {
        switch raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
        case "enter", "return": CGKeyCode(kVK_Return)
        case "tab": CGKeyCode(kVK_Tab)
        case "space", " ": CGKeyCode(kVK_Space)
        case "backspace", "delete": CGKeyCode(kVK_Delete)
        case "forwarddelete": CGKeyCode(kVK_ForwardDelete)
        case "escape", "esc": CGKeyCode(kVK_Escape)
        case "arrowleft", "left": CGKeyCode(kVK_LeftArrow)
        case "arrowright", "right": CGKeyCode(kVK_RightArrow)
        case "arrowdown", "down": CGKeyCode(kVK_DownArrow)
        case "arrowup", "up": CGKeyCode(kVK_UpArrow)
        case "home": CGKeyCode(kVK_Home)
        case "end": CGKeyCode(kVK_End)
        case "pageup": CGKeyCode(kVK_PageUp)
        case "pagedown": CGKeyCode(kVK_PageDown)
        case "a": CGKeyCode(kVK_ANSI_A)
        case "b": CGKeyCode(kVK_ANSI_B)
        case "c": CGKeyCode(kVK_ANSI_C)
        case "d": CGKeyCode(kVK_ANSI_D)
        case "e": CGKeyCode(kVK_ANSI_E)
        case "f": CGKeyCode(kVK_ANSI_F)
        case "g": CGKeyCode(kVK_ANSI_G)
        case "h": CGKeyCode(kVK_ANSI_H)
        case "i": CGKeyCode(kVK_ANSI_I)
        case "j": CGKeyCode(kVK_ANSI_J)
        case "k": CGKeyCode(kVK_ANSI_K)
        case "l": CGKeyCode(kVK_ANSI_L)
        case "m": CGKeyCode(kVK_ANSI_M)
        case "n": CGKeyCode(kVK_ANSI_N)
        case "o": CGKeyCode(kVK_ANSI_O)
        case "p": CGKeyCode(kVK_ANSI_P)
        case "q": CGKeyCode(kVK_ANSI_Q)
        case "r": CGKeyCode(kVK_ANSI_R)
        case "s": CGKeyCode(kVK_ANSI_S)
        case "t": CGKeyCode(kVK_ANSI_T)
        case "u": CGKeyCode(kVK_ANSI_U)
        case "v": CGKeyCode(kVK_ANSI_V)
        case "w": CGKeyCode(kVK_ANSI_W)
        case "x": CGKeyCode(kVK_ANSI_X)
        case "y": CGKeyCode(kVK_ANSI_Y)
        case "z": CGKeyCode(kVK_ANSI_Z)
        default: nil
        }
    }
}

// MARK: - Newest-Wins Thread-Safe PixelBuffer Slot (Zero Unbounded Queues)

private final class LatestExternalPixelBufferSlot: @unchecked Sendable {
    private let lock = NSLock()
    private var latestBuffer: CVPixelBuffer?
    private var latestCaptureMs: UInt64 = 0
    private var hasNewFrame = false
    private var droppedOverwriteCount = 0

    func store(_ pixelBuffer: CVPixelBuffer, captureMs: UInt64) -> Int {
        lock.lock()
        if hasNewFrame {
            droppedOverwriteCount += 1
        }
        latestBuffer = pixelBuffer
        latestCaptureMs = captureMs
        hasNewFrame = true
        let dropped = droppedOverwriteCount
        lock.unlock()
        return dropped
    }

    func takeLatest(allowReuseIfClean: Bool) -> (pixelBuffer: CVPixelBuffer, captureMs: UInt64, wasNew: Bool)? {
        lock.lock()
        defer { lock.unlock() }
        guard let pb = latestBuffer else { return nil }
        if !hasNewFrame && !allowReuseIfClean {
            return nil
        }
        let wasNew = hasNewFrame
        hasNewFrame = false
        return (pb, latestCaptureMs, wasNew)
    }

    func clear() {
        lock.lock()
        latestBuffer = nil
        latestCaptureMs = 0
        hasNewFrame = false
        droppedOverwriteCount = 0
        lock.unlock()
    }
}

// MARK: - ScreenCaptureKit Picker & Stream Delegate Bridges

private struct UncheckedSendableSCContentFilter: @unchecked Sendable {
    let value: SCContentFilter
}

private final class ExternalWindowPickerObserverBridge: NSObject, SCContentSharingPickerObserver, @unchecked Sendable {
    private let onDidSelectFilter: @Sendable (UncheckedSendableSCContentFilter) -> Void
    private let onDidCancel: @Sendable () -> Void
    private let onDidFail: @Sendable (Error) -> Void

    init(
        onDidSelectFilter: @escaping @Sendable (UncheckedSendableSCContentFilter) -> Void,
        onDidCancel: @escaping @Sendable () -> Void,
        onDidFail: @escaping @Sendable (Error) -> Void
    ) {
        self.onDidSelectFilter = onDidSelectFilter
        self.onDidCancel = onDidCancel
        self.onDidFail = onDidFail
    }

    func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) {
        onDidCancel()
    }

    func contentSharingPicker(
        _ picker: SCContentSharingPicker,
        didUpdateWith filter: SCContentFilter,
        for stream: SCStream?
    ) {
        onDidSelectFilter(UncheckedSendableSCContentFilter(value: filter))
    }

    func contentSharingPickerStartDidFailWithError(_ error: any Error) {
        onDidFail(error)
    }
}

private final class ExternalWindowStreamOutputBridge: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let slot: LatestExternalPixelBufferSlot
    private let onFrameAvailable: @Sendable () -> Void
    private let onStreamStopped: @Sendable (Error?) -> Void

    init(
        slot: LatestExternalPixelBufferSlot,
        onFrameAvailable: @escaping @Sendable () -> Void,
        onStreamStopped: @escaping @Sendable (Error?) -> Void
    ) {
        self.slot = slot
        self.onFrameAvailable = onFrameAvailable
        self.onStreamStopped = onStreamStopped
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, CMSampleBufferIsValid(sampleBuffer) else { return }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
           let first = attachments.first,
           let rawStatus = first[.status] as? Int,
           let status = SCFrameStatus(rawValue: rawStatus),
           status != .complete
        {
            return
        }
        guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let nowMs = UInt64(Date().timeIntervalSince1970 * 1000.0)
        _ = slot.store(pixelBuffer, captureMs: nowMs)
        onFrameAvailable()
    }

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        onStreamStopped(error)
    }
}

// MARK: - Milestone 2 External Single-Window Host Controller (macOS)

@MainActor
@Observable
public final class ExternalWindowGlassHostController {
    public var selectedCodec: GlassCodec = .h264
    public var screenRecordingGranted: Bool = ExternalWindowPermissionProbe.isScreenRecordingGranted()
    public var accessibilityGranted: Bool = ExternalWindowPermissionProbe.isAccessibilityGranted()

    public var selectedTarget: ExternalWindowTarget?
    public var session: GlassSessionState?
    public var isPickerPresented: Bool = false
    public var isSharing: Bool = false
    public var isStarting: Bool = false
    public var statusMessage: String?

    public var usingHardwareEncoder: Bool = false
    public var frameSeq: UInt32 = 0
    public var lastInputSeq: UInt32 = 0
    public var lastEncodeMs: Double = 0
    public var lastServerRelayMs: Double = 0
    public var totalDroppedFrames: Int = 0
    public var measuredActiveFps: Double = 0
    public var coalescedFrames: Int = 0
    public var overrunTicks: Int = 0

    public var windowFocused: Bool = false
    public var windowMinimized: Bool = false
    public var windowVisible: Bool = false
    public var systemScreenLocked: Bool = false
    public var systemSecureInputActive: Bool = false
    public var lastFenceDenial: ExternalWindowFenceDenialReason?

    private var hostSecret: String?
    private var scStream: SCStream?
    private var streamOutputBridge: ExternalWindowStreamOutputBridge?
    private var pickerObserverBridge: ExternalWindowPickerObserverBridge?
    private let captureQueue = DispatchQueue(label: "dev.vibemux.windowglass.sck.capture", qos: .userInteractive)
    private let frameSlot = LatestExternalPixelBufferSlot()
    private var encoder: WindowGlassHardwareEncoder?
    private let safetyMonitor = WindowGlassSystemSafetyMonitor()
    private let accessGuard = WindowGlassAccessGuard()
    private var workspaceActivateObserver: NSObjectProtocol?
    private var hostEventsTask: Task<Void, Never>?
    private var frameLoopTask: Task<Void, Never>?
    private var windowPollTask: Task<Void, Never>?
    private var pacing = GlassFramePacingState()
    private var wakeContinuation: CheckedContinuation<Void, Never>?
    private var recentActiveFrameTimesNs: [UInt64] = []
    private weak var boundStore: VibemuxStore?

    // Last pushed safety state snapshot to emit daemon `/state` updates immediately on any transition
    private var lastPushedFocused: Bool?
    private var lastPushedMinimized: Bool?
    private var lastPushedSecureInput: Bool?
    private var lastPushedScreenLocked: Bool?
    private var lastPushedAccessibility: Bool?
    private var lastPushedWidthPx: Int?
    private var lastPushedHeightPx: Int?

    public init() {}

    public var isWatchOnlyDueToAccessibility: Bool {
        !accessibilityGranted
    }

    public var watchOnlyBannerText: String? {
        guard !accessibilityGranted else { return nil }
        return ExternalWindowInputFence.watchOnlyAccessibilityBanner
    }

    public var controlStripHeadline: String {
        guard isSharing, let session else {
            return "External Window · Ready (Single-Window Picker)"
        }
        if !accessibilityGranted {
            return "External Window · Watch-Only (\(session.viewerCount))"
        }
        switch session.status {
        case .watching:
            return "External Window · Watching (\(session.viewerCount))"
        case .controlled:
            let who = session.controllerLabel ?? session.controllerClientId ?? "Remote"
            return "External Window · Controlled by \(who)"
        case .stopped:
            return "External Window · Stopped"
        }
    }

    /// Read-only permission refresh (NEVER modifies TCC or triggers automated prompts).
    public func refreshPermissions() {
        screenRecordingGranted = ExternalWindowPermissionProbe.isScreenRecordingGranted()
        accessibilityGranted = ExternalWindowPermissionProbe.isAccessibilityGranted()
    }

    /// Presents Apple's official `SCContentSharingPicker` restricted STRICTLY to `.singleWindow` mode.
    public func presentSingleWindowPicker(store: VibemuxStore) {
        boundStore = store
        refreshPermissions()

        guard screenRecordingGranted else {
            statusMessage = ExternalWindowPermissionProbe.screenRecordingGuidance
            return
        }

        statusMessage = nil
        isPickerPresented = true

        let picker = SCContentSharingPicker.shared
        detachPickerObserver()

        let bridge = ExternalWindowPickerObserverBridge(
            onDidSelectFilter: { [weak self] boxedFilter in
                Task { @MainActor [weak self] in
                    await self?.handlePickerSelected(filter: boxedFilter.value)
                }
            },
            onDidCancel: { [weak self] in
                Task { @MainActor [weak self] in
                    self?.isPickerPresented = false
                    self?.detachPickerObserver()
                    if self?.isSharing == false {
                        self?.statusMessage = "Window selection cancelled."
                    }
                }
            },
            onDidFail: { [weak self] error in
                Task { @MainActor [weak self] in
                    self?.isPickerPresented = false
                    self?.detachPickerObserver()
                    self?.statusMessage = "Window picker failed: \(error.localizedDescription)"
                }
            }
        )
        pickerObserverBridge = bridge

        var pickerConfig = SCContentSharingPickerConfiguration()
        // Hard invariant: SINGLE WINDOW ONLY — never full display or multi-window!
        pickerConfig.allowedPickerModes = [.singleWindow]
        pickerConfig.allowsChangingSelectedContent = false
        picker.defaultConfiguration = pickerConfig
        picker.maximumStreamCount = 1
        picker.add(bridge)
        picker.isActive = true
        picker.present(using: .window)
    }

    public func stopSharing(reason: GlassStopReason = .hostStopped) async {
        let activeSessionId = session?.sessionId
        let secret = hostSecret
        let store = boundStore
        let streamToStop = scStream

        isSharing = false
        isStarting = false
        isPickerPresented = false
        scStream = nil
        streamOutputBridge = nil
        detachPickerObserver()

        if let wake = wakeContinuation {
            wakeContinuation = nil
            wake.resume()
        }

        frameLoopTask?.cancel()
        frameLoopTask = nil
        hostEventsTask?.cancel()
        hostEventsTask = nil
        windowPollTask?.cancel()
        windowPollTask = nil

        if let obs = workspaceActivateObserver {
            NSWorkspace.shared.notificationCenter.removeObserver(obs)
            workspaceActivateObserver = nil
        }

        safetyMonitor.stop()
        frameSlot.clear()
        encoder?.invalidate()
        encoder = nil
        measuredActiveFps = 0

        if let streamToStop {
            try? await streamToStop.stopCapture()
        }

        if let activeSessionId, let store {
            _ = try? await store.client.stopWindowGlassSession(
                sessionId: activeSessionId,
                reason: reason,
                hostSecret: secret
            )
        }

        hostSecret = nil
        lastPushedFocused = nil
        lastPushedMinimized = nil
        lastPushedSecureInput = nil
        lastPushedScreenLocked = nil
        lastPushedAccessibility = nil
        lastPushedWidthPx = nil
        lastPushedHeightPx = nil

        if let current = session {
            session = GlassSessionState(
                sessionId: current.sessionId,
                window: current.window,
                status: .stopped,
                stopReason: reason,
                epoch: current.epoch + 1,
                accessibilityGranted: accessibilityGranted,
                codec: current.codec,
                fps: current.fps,
                frameSeq: Int(frameSeq),
                keyframeRequestedSeq: current.keyframeRequestedSeq,
                lastInputSeq: Int(lastInputSeq),
                droppedFrames: totalDroppedFrames,
                viewerCount: 0,
                createdAt: current.createdAt,
                updatedAt: Date().timeIntervalSince1970 * 1000.0
            )
        }
    }

    // MARK: - Picker Resolution & SCStream Startup

    private func detachPickerObserver() {
        let picker = SCContentSharingPicker.shared
        if let bridge = pickerObserverBridge {
            picker.remove(bridge)
            pickerObserverBridge = nil
        }
        picker.isActive = false
    }

    private func handlePickerSelected(filter: SCContentFilter) async {
        isPickerPresented = false
        detachPickerObserver()

        guard let store = boundStore else { return }

        // Enforce single-window invariant strictly: reject any display or multi-window filter!
        guard filter.style == .window else {
            statusMessage = "Only single-window capture is permitted (full display capture is blocked)."
            return
        }

        guard let target = resolveSelectedWindowTarget(from: filter) else {
            statusMessage = "Could not identify the selected window safely — refusing broad capture."
            return
        }

        if isSharing {
            await stopSharing(reason: .hostStopped)
        }

        await startCapturingSelectedWindow(target: target, filter: filter, store: store)
    }

    private func resolveSelectedWindowTarget(from filter: SCContentFilter) -> ExternalWindowTarget? {
        let scale = max(1.0, Double(filter.pointPixelScale))
        if #available(macOS 15.2, *) {
            let windows = filter.includedWindows
            guard windows.count == 1, let scWindow = windows.first else {
                return nil
            }
            let ownerPid = Int(scWindow.owningApplication?.processID ?? 0)
            guard ownerPid > 0 else { return nil }
            let appBundleId = scWindow.owningApplication?.bundleIdentifier
                ?? scWindow.owningApplication?.applicationName
                ?? "unknown.app"
            let rawTitle = scWindow.title?.trimmingCharacters(in: .whitespacesAndNewlines)
            let appName = scWindow.owningApplication?.applicationName.trimmingCharacters(in: .whitespacesAndNewlines)
            let title = (rawTitle?.isEmpty == false)
                ? rawTitle!
                : ((appName?.isEmpty == false) ? appName! : "Window #\(scWindow.windowID)")
            let frame = scWindow.frame.width >= 2 ? scWindow.frame : filter.contentRect
            return ExternalWindowTarget(
                windowId: scWindow.windowID,
                windowInstanceId: UUID().uuidString.lowercased(),
                ownerPid: ownerPid,
                appBundleId: appBundleId,
                title: title,
                frame: frame,
                scaleFactor: scale
            )
        } else {
            return ExternalWindowCGInspector.resolveFallbackWindow(matching: filter.contentRect)
        }
    }

    private func startCapturingSelectedWindow(
        target: ExternalWindowTarget,
        filter: SCContentFilter,
        store: VibemuxStore
    ) async {
        guard !isStarting else { return }
        isStarting = true
        statusMessage = nil
        lastFenceDenial = nil
        defer { isStarting = false }

        refreshPermissions()
        guard screenRecordingGranted else {
            statusMessage = ExternalWindowPermissionProbe.screenRecordingGuidance
            return
        }

        let liveInspection = ExternalWindowCGInspector.inspect(
            targetWindowId: target.windowId,
            fallbackFrame: target.frame
        )
        let currentFrame = liveInspection.liveFrame
        let scale = max(1.0, target.scaleFactor)
        let widthPx = Self.alignedEvenDimension(Int((currentFrame.width * scale).rounded()), minVal: 64, maxVal: 2560)
        let heightPx = Self.alignedEvenDimension(Int((currentFrame.height * scale).rounded()), minVal: 64, maxVal: 1600)

        let isFocusedNow = liveInspection.windowVisible
            && !liveInspection.windowMinimized
            && liveInspection.frontmostPid == target.ownerPid
            && liveInspection.frontmostWindowId == target.windowId
        let secureNow = WindowGlassSystemSafetyMonitor.querySystemSecureEventInputEnabled()

        do {
            let enc = try WindowGlassHardwareEncoder(
                codec: selectedCodec,
                width: widthPx,
                height: heightPx,
                targetFps: 60
            )

            let req = GlassCreateSessionRequest(
                windowId: String(target.windowId),
                windowInstanceId: target.windowInstanceId,
                windowToken: UUID().uuidString,
                ownerPid: target.ownerPid,
                appBundleId: target.appBundleId,
                title: target.title,
                sourceKind: .externalWindow,
                widthPx: widthPx,
                heightPx: heightPx,
                scaleFactor: scale,
                focused: isFocusedNow,
                windowMinimized: liveInspection.windowMinimized,
                secureInputActive: secureNow,
                screenLocked: systemScreenLocked,
                codec: selectedCodec,
                fps: 60,
                externalWindowOptIn: true,
                pickerConsentVerified: true,
                screenRecordingGranted: true,
                accessibilityGranted: accessibilityGranted
            )
            let created = try await store.client.createWindowGlassSession(req)

            let streamConfig = SCStreamConfiguration()
            streamConfig.capturesAudio = false
            streamConfig.showsCursor = true
            streamConfig.pixelFormat = kCVPixelFormatType_32BGRA
            streamConfig.minimumFrameInterval = CMTime(value: 1, timescale: 60)
            streamConfig.queueDepth = 3
            streamConfig.width = widthPx
            streamConfig.height = heightPx

            frameSlot.clear()
            let outputBridge = ExternalWindowStreamOutputBridge(
                slot: frameSlot,
                onFrameAvailable: { [weak self] in
                    Task { @MainActor [weak self] in
                        self?.signalPublisherDirty(forceKeyframe: false)
                    }
                },
                onStreamStopped: { [weak self] err in
                    Task { @MainActor [weak self] in
                        guard let self, self.isSharing else { return }
                        if let err {
                            self.statusMessage = "Capture stream stopped: \(err.localizedDescription)"
                        }
                        await self.stopSharing(reason: .windowClosed)
                    }
                }
            )

            let stream = SCStream(filter: filter, configuration: streamConfig, delegate: outputBridge)
            try stream.addStreamOutput(outputBridge, type: .screen, sampleHandlerQueue: captureQueue)
            try await stream.startCapture()

            self.selectedTarget = ExternalWindowTarget(
                windowId: target.windowId,
                windowInstanceId: target.windowInstanceId,
                ownerPid: target.ownerPid,
                appBundleId: target.appBundleId,
                title: target.title,
                frame: currentFrame,
                scaleFactor: scale
            )
            self.scStream = stream
            self.streamOutputBridge = outputBridge
            self.encoder = enc
            self.usingHardwareEncoder = enc.usingHardwareEncoder
            self.session = created.session
            self.hostSecret = created.hostSecret
            self.isSharing = true
            self.frameSeq = 0
            self.lastInputSeq = 0
            self.totalDroppedFrames = 0
            self.coalescedFrames = 0
            self.overrunTicks = 0
            self.measuredActiveFps = 0
            self.recentActiveFrameTimesNs.removeAll()
            self.pacing = GlassFramePacingState()
            self.pacing.markDirty(echoInputSeq: 0, forceKeyframe: true)

            self.windowFocused = isFocusedNow
            self.windowMinimized = liveInspection.windowMinimized
            self.windowVisible = liveInspection.windowVisible
            self.systemSecureInputActive = secureNow
            self.lastPushedFocused = isFocusedNow
            self.lastPushedMinimized = liveInspection.windowMinimized
            self.lastPushedSecureInput = secureNow
            self.lastPushedScreenLocked = systemScreenLocked
            self.lastPushedAccessibility = accessibilityGranted
            self.lastPushedWidthPx = widthPx
            self.lastPushedHeightPx = heightPx

            if !accessibilityGranted {
                statusMessage = ExternalWindowInputFence.watchOnlyAccessibilityBanner
            }

            safetyMonitor.start { [weak self] locked, secureInput in
                guard let self else { return }
                self.systemScreenLocked = locked
                self.systemSecureInputActive = secureInput
                Task { await self.pollAndSyncLiveWindowState() }
            }

            workspaceActivateObserver = NSWorkspace.shared.notificationCenter.addObserver(
                forName: NSWorkspace.didActivateApplicationNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    await self?.pollAndSyncLiveWindowState()
                }
            }

            startWindowStatePollingLoop()
            startHostEventsLoop(store: store, sessionId: created.session.sessionId, hostSecret: created.hostSecret)
            startSerializedPublisherLoop()
        } catch {
            encoder?.invalidate()
            encoder = nil
            scStream = nil
            streamOutputBridge = nil
            statusMessage = error.localizedDescription
            store.showBanner(.error, "External Window Glass start failed: \(error.localizedDescription)")
        }
    }

    // MARK: - Live Focus / Minimize / Close / Security State Sync

    private func startWindowStatePollingLoop() {
        windowPollTask?.cancel()
        windowPollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 150_000_000)
                guard let self, !Task.isCancelled, self.isSharing else { break }
                await self.pollAndSyncLiveWindowState()
            }
        }
    }

    private func pollAndSyncLiveWindowState() async {
        guard isSharing,
              let target = selectedTarget,
              let activeSession = session,
              let store = boundStore
        else { return }

        let axGranted = ExternalWindowPermissionProbe.isAccessibilityGranted()
        accessibilityGranted = axGranted

        let inspection = ExternalWindowCGInspector.inspect(
            targetWindowId: target.windowId,
            fallbackFrame: target.frame
        )
        let secureNow = WindowGlassSystemSafetyMonitor.querySystemSecureEventInputEnabled()
        systemSecureInputActive = secureNow

        if inspection.liveFrame != target.frame || (inspection.liveTitle != nil && inspection.liveTitle != target.title) {
            selectedTarget = ExternalWindowTarget(
                windowId: target.windowId,
                windowInstanceId: target.windowInstanceId,
                ownerPid: target.ownerPid,
                appBundleId: target.appBundleId,
                title: inspection.liveTitle ?? target.title,
                frame: inspection.liveFrame,
                scaleFactor: target.scaleFactor
            )
        }

        let focusedNow = inspection.windowVisible
            && !inspection.windowMinimized
            && !inspection.windowClosed
            && inspection.frontmostPid == target.ownerPid
            && inspection.frontmostWindowId == target.windowId

        windowFocused = focusedNow
        windowMinimized = inspection.windowMinimized
        windowVisible = inspection.windowVisible

        if inspection.windowClosed {
            _ = try? await store.client.updateWindowGlassState(
                sessionId: activeSession.sessionId,
                hostSecret: hostSecret,
                state: GlassStateUpdateRequest(
                    focused: false,
                    windowMinimized: false,
                    windowClosed: true
                )
            )
            statusMessage = "Shared window closed — session stopped."
            await stopSharing(reason: .windowClosed)
            return
        }

        if systemScreenLocked {
            _ = try? await store.client.updateWindowGlassState(
                sessionId: activeSession.sessionId,
                hostSecret: hostSecret,
                state: GlassStateUpdateRequest(
                    focused: false,
                    secureInputActive: secureNow,
                    screenLocked: true
                )
            )
            statusMessage = "Screen lock detected — sharing halted."
            await stopSharing(reason: .screenLocked)
            return
        }

        let changed = focusedNow != lastPushedFocused
            || inspection.windowMinimized != lastPushedMinimized
            || secureNow != lastPushedSecureInput
            || systemScreenLocked != lastPushedScreenLocked
            || axGranted != lastPushedAccessibility

        guard changed else { return }

        lastPushedFocused = focusedNow
        lastPushedMinimized = inspection.windowMinimized
        lastPushedSecureInput = secureNow
        lastPushedScreenLocked = systemScreenLocked
        lastPushedAccessibility = axGranted

        if !axGranted {
            statusMessage = ExternalWindowInputFence.watchOnlyAccessibilityBanner
        } else if statusMessage == ExternalWindowInputFence.watchOnlyAccessibilityBanner {
            statusMessage = nil
        }

        do {
            let updated = try await store.client.updateWindowGlassState(
                sessionId: activeSession.sessionId,
                hostSecret: hostSecret,
                state: GlassStateUpdateRequest(
                    focused: focusedNow,
                    windowMinimized: inspection.windowMinimized,
                    windowClosed: false,
                    secureInputActive: secureNow,
                    screenLocked: systemScreenLocked,
                    accessibilityGranted: axGranted
                )
            )
            session = updated
            if updated.status == .stopped {
                await stopSharing(reason: updated.stopReason ?? .hostStopped)
            }
        } catch {
            statusMessage = error.localizedDescription
        }
    }

    // MARK: - Host SSE Loop & Strictly Fenced CGEvent Dispatch

    private func startHostEventsLoop(store: VibemuxStore, sessionId: String, hostSecret: String) {
        hostEventsTask?.cancel()
        hostEventsTask = Task { [weak self] in
            let stream = await store.client.windowGlassHostEventsStream(
                sessionId: sessionId,
                hostSecret: hostSecret
            )
            do {
                for try await event in stream {
                    guard let self, !Task.isCancelled else { break }
                    self.handleHostSSEEvent(event)
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                if self.isSharing {
                    self.statusMessage = "Host events ended: \(error.localizedDescription)"
                }
            }
        }
    }

    private func handleHostSSEEvent(_ event: GlassHostSSEEvent) {
        switch event {
        case .ready, .keyframe:
            signalPublisherDirty(forceKeyframe: true)

        case .control(let env):
            if let updated = env.session {
                session = updated
            } else if let current = session {
                session = GlassSessionState(
                    sessionId: current.sessionId,
                    window: current.window,
                    status: env.status ?? current.status,
                    stopReason: current.stopReason,
                    epoch: env.epoch ?? current.epoch,
                    controllerClientId: env.controllerClientId,
                    controllerGrantId: current.controllerGrantId,
                    controllerLabel: env.controllerLabel,
                    accessibilityGranted: accessibilityGranted,
                    codec: current.codec,
                    fps: current.fps,
                    frameSeq: Int(frameSeq),
                    keyframeRequestedSeq: current.keyframeRequestedSeq,
                    lastInputSeq: Int(lastInputSeq),
                    droppedFrames: totalDroppedFrames,
                    viewerCount: current.viewerCount,
                    createdAt: current.createdAt,
                    updatedAt: Date().timeIntervalSince1970 * 1000.0
                )
            }

        case .input(let env):
            handleRemoteInput(env)

        case .stop(let env):
            let reason = env.stopReason ?? .hostStopped
            statusMessage = reason.displayName
            Task { await stopSharing(reason: reason) }
        }
    }

    private func handleRemoteInput(_ env: GlassHostInputEnvelope) {
        guard let currentSession = session, let target = selectedTarget else { return }

        // 1. Verify session-level WindowGlassAccessGuard (triple window identity + epoch + active control).
        let controlReq = WindowGlassControlRequest(
            clientId: env.clientId ?? currentSession.controllerClientId ?? "",
            controlEpoch: env.controlEpoch ?? currentSession.epoch,
            expectedWindowId: env.windowId ?? env.expectedWindowId ?? currentSession.window.windowId,
            expectedWindowInstanceId: env.windowInstanceId ?? env.expectedWindowInstanceId ?? currentSession.window.windowInstanceId,
            expectedOwnerPid: env.expectedOwnerPid ?? currentSession.window.ownerPid
        )
        let guardDecision = accessGuard.validateInput(
            session: currentSession,
            request: controlReq,
            systemScreenLocked: systemScreenLocked,
            systemSecureInputActive: WindowGlassSystemSafetyMonitor.querySystemSecureEventInputEnabled()
        )
        guard guardDecision.isAllowed else {
            statusMessage = guardDecision.denialReason?.errorDescription
            return
        }

        // 2. Query LIVE OS state right at input dispatch time and evaluate ExternalWindowInputFence.
        let axGranted = ExternalWindowPermissionProbe.isAccessibilityGranted()
        accessibilityGranted = axGranted
        let liveInspection = ExternalWindowCGInspector.inspect(
            targetWindowId: target.windowId,
            fallbackFrame: target.frame
        )
        let secureNow = WindowGlassSystemSafetyMonitor.querySystemSecureEventInputEnabled()
        let liveSnapshot = ExternalWindowLiveSnapshot(
            accessibilityGranted: axGranted,
            frontmostPid: liveInspection.frontmostPid,
            frontmostWindowId: liveInspection.frontmostWindowId,
            windowVisible: liveInspection.windowVisible,
            windowMinimized: liveInspection.windowMinimized,
            windowClosed: liveInspection.windowClosed,
            secureInputActive: secureNow,
            screenLocked: systemScreenLocked,
            selectedWindowFrame: liveInspection.liveFrame
        )

        let decision = ExternalWindowInputFence.evaluate(
            selectedWindow: target,
            snapshot: liveSnapshot,
            xNorm: env.event.xNorm ?? 0.5,
            yNorm: env.event.yNorm ?? 0.5
        )

        switch decision {
        case .denied(let reason):
            lastFenceDenial = reason
            statusMessage = reason.errorDescription
            Task { await pollAndSyncLiveWindowState() }
            return

        case .allowed(let screenPoint, _, _):
            lastFenceDenial = nil
            let seq = UInt32(max(0, env.inputSeq))
            if seq > lastInputSeq {
                lastInputSeq = seq
            }
            ExternalWindowCGEventSynthesizer.synthesize(
                event: env.event,
                clampedScreenPoint: screenPoint
            )
            signalPublisherDirty(forceKeyframe: false)
        }
    }

    // MARK: - Single Serialized Monotonic-Deadline Publisher (ContinuousClock, 60 Hz Slot)

    private func signalPublisherDirty(forceKeyframe: Bool) {
        pacing.markDirty(echoInputSeq: lastInputSeq, forceKeyframe: forceKeyframe)
        coalescedFrames = pacing.coalescedFrames
        if let wake = wakeContinuation {
            wakeContinuation = nil
            wake.resume()
        }
    }

    private func startSerializedPublisherLoop() {
        frameLoopTask?.cancel()
        frameLoopTask = Task { [weak self] in
            let clock = ContinuousClock()
            let frameInterval = Duration.nanoseconds(16_666_667) // 60 Hz monotonic slot
            let idleHeartbeatInterval = Duration.milliseconds(250)
            var nextDeadline = clock.now
            var lastHeartbeatAt = clock.now

            while !Task.isCancelled {
                guard let self, self.isSharing else { break }

                let now = clock.now
                let hasActiveWork = self.pacing.dirty || self.pacing.pendingKeyframe
                let heartbeatDue = now >= lastHeartbeatAt.advanced(by: idleHeartbeatInterval)

                if hasActiveWork || heartbeatDue {
                    if hasActiveWork && now < nextDeadline {
                        try? await clock.sleep(until: nextDeadline)
                        guard !Task.isCancelled, self.isSharing else { break }
                    }
                    let slotStart = clock.now
                    if slotStart > nextDeadline.advanced(by: frameInterval) {
                        nextDeadline = slotStart
                    }
                    let targetEnd = nextDeadline.advanced(by: frameInterval)
                    let isHeartbeatOnly = !hasActiveWork
                    let work = self.pacing.beginPublish(isHeartbeat: isHeartbeatOnly)

                    await self.encodeAndUploadLatestCapturedFrame(
                        echoInputSeq: work.echoInputSeq,
                        forceKeyframe: work.forceKeyframe,
                        isHeartbeatOnly: isHeartbeatOnly
                    )

                    let afterPublish = clock.now
                    let missedDeadline = work.wasActiveDirty && afterPublish > targetEnd
                    self.pacing.finishPublish(wasActiveDirty: work.wasActiveDirty, missedDeadline: missedDeadline)
                    self.overrunTicks = self.pacing.overrunTicks
                    self.coalescedFrames = self.pacing.coalescedFrames

                    if isHeartbeatOnly {
                        lastHeartbeatAt = afterPublish
                    } else {
                        lastHeartbeatAt = afterPublish
                        nextDeadline = missedDeadline ? afterPublish : targetEnd
                    }
                } else {
                    let wakeupDeadline = lastHeartbeatAt.advanced(by: idleHeartbeatInterval)
                    await self.waitUntilWakeOr(deadline: wakeupDeadline, clock: clock)
                }
            }
        }
    }

    private func waitUntilWakeOr(deadline: ContinuousClock.Instant, clock: ContinuousClock) async {
        guard !pacing.dirty, !pacing.pendingKeyframe, isSharing else { return }
        let timerTask = Task { [weak self] in
            try? await clock.sleep(until: deadline)
            await MainActor.run {
                if let wake = self?.wakeContinuation {
                    self?.wakeContinuation = nil
                    wake.resume()
                }
            }
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            if pacing.dirty || pacing.pendingKeyframe || !isSharing || Task.isCancelled {
                continuation.resume()
            } else {
                wakeContinuation = continuation
            }
        }
        timerTask.cancel()
    }

    private func encodeAndUploadLatestCapturedFrame(
        echoInputSeq: UInt32,
        forceKeyframe: Bool,
        isHeartbeatOnly: Bool
    ) async {
        guard isSharing,
              let activeSession = session,
              let store = boundStore,
              let captured = frameSlot.takeLatest(allowReuseIfClean: forceKeyframe || isHeartbeatOnly)
        else { return }

        let pb = captured.pixelBuffer
        let pbWidth = Self.alignedEvenDimension(CVPixelBufferGetWidth(pb), minVal: 16, maxVal: 4096)
        let pbHeight = Self.alignedEvenDimension(CVPixelBufferGetHeight(pb), minVal: 16, maxVal: 4096)

        var effectiveForceKeyframe = forceKeyframe
        if encoder == nil || encoder?.width != pbWidth || encoder?.height != pbHeight {
            encoder?.invalidate()
            do {
                let rebuilt = try WindowGlassHardwareEncoder(
                    codec: selectedCodec,
                    width: pbWidth,
                    height: pbHeight,
                    targetFps: 60
                )
                encoder = rebuilt
                usingHardwareEncoder = rebuilt.usingHardwareEncoder
                effectiveForceKeyframe = true
                if pbWidth != lastPushedWidthPx || pbHeight != lastPushedHeightPx {
                    lastPushedWidthPx = pbWidth
                    lastPushedHeightPx = pbHeight
                    _ = try? await store.client.updateWindowGlassState(
                        sessionId: activeSession.sessionId,
                        hostSecret: hostSecret,
                        state: GlassStateUpdateRequest(widthPx: pbWidth, heightPx: pbHeight)
                    )
                }
            } catch {
                statusMessage = error.localizedDescription
                return
            }
        }

        guard let encoder else { return }

        do {
            let chunks = try encoder.encode(
                pixelBuffer: pb,
                echoInputSeq: echoInputSeq,
                captureMs: captured.captureMs,
                forceKeyframe: effectiveForceKeyframe
            )
            for chunk in chunks {
                frameSeq = chunk.frameSeq
                lastEncodeMs = Double(chunk.encodeUs) / 1000.0
                let resp = try await store.client.uploadWindowGlassFrame(
                    sessionId: activeSession.sessionId,
                    hostSecret: hostSecret,
                    chunk: chunk
                )
                lastServerRelayMs = Double(resp.serverRelayUs) / 1000.0
                totalDroppedFrames = resp.totalDroppedFrames
            }
            if captured.wasNew {
                let nowNs = DispatchTime.now().uptimeNanoseconds
                recentActiveFrameTimesNs.append(nowNs)
                let cutoff = nowNs > 1_000_000_000 ? nowNs - 1_000_000_000 : 0
                recentActiveFrameTimesNs.removeAll { $0 < cutoff }
                measuredActiveFps = Double(recentActiveFrameTimesNs.count)
            }
        } catch {
            if let clientErr = error as? DaemonClientError,
               clientErr.errorCode == "WINDOW_GLASS_STOPPED" || clientErr.httpStatus == 404
            {
                await stopSharing(reason: .hostStopped)
            } else {
                statusMessage = error.localizedDescription
            }
        }
    }

    private static func alignedEvenDimension(_ value: Int, minVal: Int, maxVal: Int) -> Int {
        let clamped = min(max(value, minVal), maxVal)
        return max(minVal, (clamped / 2) * 2)
    }
}

#endif
