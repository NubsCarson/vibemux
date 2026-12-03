#if os(macOS)
import AppKit
import CoreGraphics
import CoreText
import CoreVideo
import Foundation
import Observation
import SwiftUI

// MARK: - Pure Synthetic Window State (Zero Permissions, Zero CGEvent!)

public struct SyntheticGlassTargetRect: Sendable, Equatable {
    public let id: String
    public let label: String
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double

    public init(id: String, label: String, x: Double, y: Double, width: Double, height: Double) {
        self.id = id
        self.label = label
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }

    public func contains(xNorm: Double, yNorm: Double) -> Bool {
        xNorm >= x && xNorm <= (x + width) && yNorm >= y && yNorm <= (y + height)
    }
}

public struct SyntheticGlassWindowState: Sendable, Equatable {
    public static let defaultWidthPx = 960
    public static let defaultHeightPx = 600

    public static let targetButtons: [SyntheticGlassTargetRect] = [
        SyntheticGlassTargetRect(id: "A", label: "Button A", x: 0.04, y: 0.14, width: 0.28, height: 0.11),
        SyntheticGlassTargetRect(id: "B", label: "Button B", x: 0.36, y: 0.14, width: 0.28, height: 0.11),
        SyntheticGlassTargetRect(id: "C", label: "Button C", x: 0.68, y: 0.14, width: 0.28, height: 0.11),
    ]

    public static let sampleCodeLines: [String] = [
        "01  // Window Glass Milestone 1 · Synthetic In-App Surface (Zero OS Permissions)",
        "02  import AVFoundation",
        "03  import VideoToolbox",
        "04",
        "05  struct GlassFrameHeader: Sendable {",
        "06      static let magic = \"VGLS\" // 48-byte big-endian wire header",
        "07      let frameSeq: UInt32",
        "08      let echoInputSeq: UInt32   // echoed on very next rendered frame",
        "09      let encodeUs: UInt32       // sub-stage VideoToolbox timer",
        "10      let serverRelayUs: UInt32  // sub-stage daemon relay timer",
        "11      let controlEpoch: UInt32   // fenced by (windowId, windowInstanceId, pid)",
        "12  }",
        "13",
        "14  func validateInput(_ session: GlassSessionState, _ req: WindowGlassControlRequest) -> Bool {",
        "15      guard session.status == .controlled, !session.window.screenLocked else { return false }",
        "16      guard session.window.focused, !session.window.secureInputActive else { return false }",
        "17      return session.window.windowInstanceId == req.expectedWindowInstanceId",
        "18          && session.window.windowId == req.expectedWindowId",
        "19          && session.epoch == req.controlEpoch",
        "20  }",
        "21",
        "22  // Scrollable telemetry check — pinch-zoom on iPhone to inspect 11pt crispness.",
        "23  // Input-to-present/ack latency is measured on one local monotonic clock.",
        "24  // True optical glass-to-glass latency is NEVER claimed from software timers.",
    ]

    public var buttonACount: Int = 0
    public var buttonBCount: Int = 0
    public var buttonCCount: Int = 0
    public var echoedText: String = "Ready for input…"
    public var textEventCount: Int = 0
    public var scrollOffset: Double = 0.0 // 0...1000
    public var frameSeq: UInt32 = 0
    public var lastInputSeq: UInt32 = 0
    public var lastClickNorm: CGPoint?
    public var lastActionSummary: String = "Idle (Watch mode)"

    public init() {}

    public mutating func apply(input: GlassInputEvent, inputSeq: UInt32) {
        if inputSeq > lastInputSeq {
            lastInputSeq = inputSeq
        }
        switch input.kind {
        case .click, .down:
            let x = min(max(input.xNorm ?? 0.5, 0.0), 1.0)
            let y = min(max(input.yNorm ?? 0.5, 0.0), 1.0)
            lastClickNorm = CGPoint(x: x, y: y)
            if Self.targetButtons[0].contains(xNorm: x, yNorm: y) {
                buttonACount += 1
                lastActionSummary = "Clicked A (#\(buttonACount)) · seq \(lastInputSeq)"
            } else if Self.targetButtons[1].contains(xNorm: x, yNorm: y) {
                buttonBCount += 1
                lastActionSummary = "Clicked B (#\(buttonBCount)) · seq \(lastInputSeq)"
            } else if Self.targetButtons[2].contains(xNorm: x, yNorm: y) {
                buttonCCount += 1
                lastActionSummary = "Clicked C (#\(buttonCCount)) · seq \(lastInputSeq)"
            } else {
                lastActionSummary = String(format: "Tap (%.2f, %.2f) · seq %u", x, y, lastInputSeq)
            }
        case .scroll:
            let dy = input.deltaY ?? 0
            scrollOffset = min(max(scrollOffset + dy, 0.0), 1000.0)
            lastActionSummary = String(format: "Scroll %.0f · seq %u", scrollOffset, lastInputSeq)
        case .text:
            let incoming = input.text ?? ""
            if !incoming.isEmpty {
                if textEventCount == 0 {
                    echoedText = incoming
                } else {
                    let combined = echoedText + " " + incoming
                    echoedText = String(combined.suffix(120))
                }
                textEventCount += 1
                lastActionSummary = "Text (\(incoming.count) chars) · seq \(lastInputSeq)"
            }
        case .key:
            let keyName = (input.key ?? "").lowercased()
            if keyName == "backspace" || keyName == "delete" {
                if !echoedText.isEmpty {
                    echoedText.removeLast()
                }
            } else if keyName == "escape" {
                echoedText = ""
            } else if keyName == "arrowdown" || keyName == "down" {
                scrollOffset = min(scrollOffset + 60, 1000)
            } else if keyName == "arrowup" || keyName == "up" {
                scrollOffset = max(scrollOffset - 60, 0)
            } else if keyName == "enter" || keyName == "return" {
                echoedText += " ⏎"
            }
            lastActionSummary = "Key \(input.key ?? "?") · seq \(lastInputSeq)"
        case .move, .up:
            if let x = input.xNorm, let y = input.yNorm {
                lastClickNorm = CGPoint(x: min(max(x, 0), 1), y: min(max(y, 0), 1))
            }
        }
    }
}

// MARK: - CoreGraphics -> IOSurface CVPixelBuffer Renderer (Crisp 11pt Monospace + Buttons + Echo Seq)

public enum SyntheticGlassRenderer {
    private struct CachedCTFont: @unchecked Sendable {
        let font: CTFont
        let ascent: CGFloat

        init(name: String, size: CGFloat) {
            let ctFont = CTFontCreateWithName(name as CFString, size, nil)
            self.font = ctFont
            self.ascent = CTFontGetAscent(ctFont)
        }
    }

    private enum FontSlot {
        static let headerBold = CachedCTFont(name: "Menlo-Bold", size: 12.5)
        static let targetTitle = CachedCTFont(name: "Menlo-Bold", size: 13.0)
        static let targetSubtitle = CachedCTFont(name: "Menlo-Regular", size: 11.5)
        static let codeLine = CachedCTFont(name: "Menlo-Regular", size: 11.0)
        static let echoMeta = CachedCTFont(name: "Menlo-Bold", size: 10.5)
        static let echoText = CachedCTFont(name: "Menlo-Regular", size: 13.0)
    }

    private static let deviceRGBColorSpace: CGColorSpace = CGColorSpaceCreateDeviceRGB()

    private enum Palette {
        static let backdrop = makeColor(11.0 / 255.0, 12.0 / 255.0, 14.0 / 255.0, 1.0)
        static let surface = makeColor(17.0 / 255.0, 18.0 / 255.0, 21.0 / 255.0, 1.0)
        static let elevated = makeColor(23.0 / 255.0, 25.0 / 255.0, 29.0 / 255.0, 1.0)
        static let codeSurface = makeColor(14.0 / 255.0, 15.0 / 255.0, 18.0 / 255.0, 1.0)
        static let primaryInk = makeColor(0.96, 0.96, 0.97, 1.0)
        static let codeInk = makeColor(0.95, 0.96, 0.97, 1.0)
        static let secondaryInk = makeColor(0.56, 0.57, 0.61, 1.0)
        static let emerald = makeColor(0.22, 0.78, 0.52, 1.0)
        static let emeraldBorder = makeColor(0.22, 0.78, 0.52, 0.65)
        static let emeraldCrosshair = makeColor(0.22, 0.78, 0.52, 0.85)
        static let hairline14 = makeColor(1.0, 1.0, 1.0, 0.14)
        static let hairline10 = makeColor(1.0, 1.0, 1.0, 0.10)
        static let scrollTrack = makeColor(1.0, 1.0, 1.0, 0.08)
        static let scrollThumb = makeColor(0.92, 0.93, 0.95, 0.72)

        private static func makeColor(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat) -> CGColor {
            CGColor(colorSpace: deviceRGBColorSpace, components: [r, g, b, a])
                ?? CGColor(red: r, green: g, blue: b, alpha: a)
        }
    }

    public static func render(
        state: SyntheticGlassWindowState,
        codec: GlassCodec,
        statusLabel: String,
        into pixelBuffer: CVPixelBuffer
    ) {
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let w = CGFloat(width)
        let h = CGFloat(height)

        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let base = CVPixelBufferGetBaseAddress(pixelBuffer) else { return }
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

        guard let cg = CGContext(
            data: base,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: deviceRGBColorSpace,
            bitmapInfo: bitmapInfo
        ) else {
            return
        }

        // Flip to top-left origin matching normalized UI coordinates (0,0 = top-left).
        cg.translateBy(x: 0, y: h)
        cg.scaleBy(x: 1.0, y: -1.0)

        // 1. Deep Obsidian backdrop (#0B0C0E)
        cg.setFillColor(Palette.backdrop)
        cg.fill(CGRect(x: 0, y: 0, width: w, height: h))

        // 2. Top status header bar
        let headerRect = CGRect(x: w * 0.04, y: h * 0.03, width: w * 0.92, height: h * 0.085)
        fillRoundedRect(
            cg,
            rect: headerRect,
            radius: 10,
            fill: Palette.surface,
            stroke: Palette.hairline14
        )

        drawText(
            cg,
            "WINDOW GLASS · \(statusLabel.uppercased()) · \(codec.displayName)",
            at: CGPoint(x: headerRect.minX + 14, y: headerRect.minY + 14),
            font: FontSlot.headerBold,
            color: Palette.primaryInk
        )

        let seqBadgeText = "FRAME #\(state.frameSeq)   ECHO INPUT #\(state.lastInputSeq)"
        drawText(
            cg,
            seqBadgeText,
            at: CGPoint(x: headerRect.maxX - 270, y: headerRect.minY + 14),
            font: FontSlot.headerBold,
            color: Palette.emerald
        )

        // 3. Interactive Target Buttons A, B, C
        for (idx, target) in SyntheticGlassWindowState.targetButtons.enumerated() {
            let count: Int = switch idx {
            case 0: state.buttonACount
            case 1: state.buttonBCount
            default: state.buttonCCount
            }
            let rect = CGRect(
                x: target.x * w,
                y: target.y * h,
                width: target.width * w,
                height: target.height * h
            )
            let isHit = count > 0
            fillRoundedRect(
                cg,
                rect: rect,
                radius: 11,
                fill: Palette.elevated,
                stroke: isHit ? Palette.emeraldBorder : Palette.hairline14
            )
            drawText(
                cg,
                "TARGET \(target.id)",
                at: CGPoint(x: rect.minX + 16, y: rect.minY + 12),
                font: FontSlot.targetTitle,
                color: Palette.primaryInk
            )
            drawText(
                cg,
                "Clicks: \(count)",
                at: CGPoint(x: rect.minX + 16, y: rect.minY + 34),
                font: FontSlot.targetSubtitle,
                color: isHit ? Palette.emerald : Palette.secondaryInk
            )
        }

        // 4. Crisp 11pt Monospace Code Pane + Scroll Bar
        let codeRect = CGRect(x: w * 0.04, y: h * 0.28, width: w * 0.92, height: h * 0.49)
        fillRoundedRect(
            cg,
            rect: codeRect,
            radius: 11,
            fill: Palette.codeSurface,
            stroke: Palette.hairline10
        )

        let lineHeight: CGFloat = 17.5
        let visibleLines = max(1, Int((codeRect.height - 24) / lineHeight))
        let totalLines = SyntheticGlassWindowState.sampleCodeLines.count
        let maxStartLine = max(0, totalLines - visibleLines)
        let startLine = Int(((state.scrollOffset / 1000.0) * Double(maxStartLine)).rounded())

        cg.saveGState()
        cg.clip(to: codeRect.insetBy(dx: 12, dy: 10))
        for row in 0 ..< visibleLines {
            let lineIndex = startLine + row
            guard lineIndex < totalLines else { break }
            let line = SyntheticGlassWindowState.sampleCodeLines[lineIndex]
            let isComment = line.contains("//")
            drawText(
                cg,
                line,
                at: CGPoint(x: codeRect.minX + 14, y: codeRect.minY + 12 + CGFloat(row) * lineHeight),
                font: FontSlot.codeLine,
                color: isComment ? Palette.secondaryInk : Palette.codeInk
            )
        }
        cg.restoreGState()

        // Scroll Offset Track & Thumb
        let trackRect = CGRect(x: codeRect.maxX - 12, y: codeRect.minY + 12, width: 5, height: codeRect.height - 24)
        fillRoundedRect(
            cg,
            rect: trackRect,
            radius: 2.5,
            fill: Palette.scrollTrack,
            stroke: nil
        )
        let thumbHeight = max(24, trackRect.height * 0.28)
        let thumbY = trackRect.minY + (trackRect.height - thumbHeight) * CGFloat(state.scrollOffset / 1000.0)
        fillRoundedRect(
            cg,
            rect: CGRect(x: trackRect.minX, y: thumbY, width: trackRect.width, height: thumbHeight),
            radius: 2.5,
            fill: Palette.scrollThumb,
            stroke: nil
        )

        // 5. Live Text Echo Box + Scroll Telemetry
        let echoRect = CGRect(x: w * 0.04, y: h * 0.80, width: w * 0.92, height: h * 0.16)
        fillRoundedRect(
            cg,
            rect: echoRect,
            radius: 11,
            fill: Palette.surface,
            stroke: Palette.hairline14
        )
        drawText(
            cg,
            "TEXT ECHO (\(state.textEventCount))   ·   SCROLL \(Int(state.scrollOffset))/1000   ·   \(state.lastActionSummary)",
            at: CGPoint(x: echoRect.minX + 14, y: echoRect.minY + 12),
            font: FontSlot.echoMeta,
            color: Palette.secondaryInk
        )
        drawText(
            cg,
            "> \(state.echoedText)_",
            at: CGPoint(x: echoRect.minX + 14, y: echoRect.minY + 36),
            font: FontSlot.echoText,
            color: Palette.primaryInk
        )

        // 6. Subtle tap crosshair when a click landed
        if let click = state.lastClickNorm {
            let cx = click.x * w
            let cy = click.y * h
            cg.setStrokeColor(Palette.emeraldCrosshair)
            cg.setLineWidth(1.5)
            cg.strokeEllipse(in: CGRect(x: cx - 7, y: cy - 7, width: 14, height: 14))
        }
    }

    private static func fillRoundedRect(
        _ cg: CGContext,
        rect: CGRect,
        radius: CGFloat,
        fill: CGColor,
        stroke: CGColor?
    ) {
        let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
        cg.addPath(path)
        cg.setFillColor(fill)
        cg.fillPath()
        if let stroke {
            cg.addPath(path)
            cg.setStrokeColor(stroke)
            cg.setLineWidth(1.0)
            cg.strokePath()
        }
    }

    private static func drawText(
        _ cg: CGContext,
        _ text: String,
        at point: CGPoint,
        font: CachedCTFont,
        color: CGColor
    ) {
        let attrs: [CFString: Any] = [
            kCTFontAttributeName: font.font,
            kCTForegroundColorAttributeName: color,
        ]
        guard let attrString = CFAttributedStringCreate(
            kCFAllocatorDefault,
            text as CFString,
            attrs as CFDictionary
        ) else {
            return
        }
        let line = CTLineCreateWithAttributedString(attrString)
        cg.saveGState()
        cg.textMatrix = CGAffineTransform(scaleX: 1.0, y: -1.0)
        cg.textPosition = CGPoint(x: point.x, y: point.y + font.ascent)
        CTLineDraw(line, cg)
        cg.restoreGState()
    }
}

// MARK: - Monotonic Single-In-Flight Publisher Coalescing State (#254)

/// Bounded newest-dirty pacing state guaranteeing at most ONE in-flight encode+upload
/// at any time, coalescing intermediate updates without building unbounded queues or
/// racing concurrent frame uploads out of order (#254).
public struct GlassFramePacingState: Sendable, Equatable {
    public var dirty: Bool = false
    public var pendingKeyframe: Bool = false
    public var latestEchoInputSeq: UInt32 = 0
    public var inFlight: Bool = false
    public var coalescedFrames: Int = 0
    public var overrunTicks: Int = 0
    public var activePublishedFrames: Int = 0
    public var idleHeartbeatFrames: Int = 0

    public init() {}

    public mutating func markDirty(echoInputSeq: UInt32, forceKeyframe: Bool = false) {
        if dirty || inFlight {
            coalescedFrames += 1
        }
        dirty = true
        if forceKeyframe {
            pendingKeyframe = true
        }
        if echoInputSeq > latestEchoInputSeq {
            latestEchoInputSeq = echoInputSeq
        }
    }

    public mutating func beginPublish(isHeartbeat: Bool) -> (echoInputSeq: UInt32, forceKeyframe: Bool, wasActiveDirty: Bool) {
        let wasActive = dirty || pendingKeyframe || !isHeartbeat
        let key = pendingKeyframe
        let seq = latestEchoInputSeq
        dirty = false
        pendingKeyframe = false
        inFlight = true
        return (seq, key, wasActive)
    }

    public mutating func finishPublish(wasActiveDirty: Bool, missedDeadline: Bool) {
        inFlight = false
        if wasActiveDirty {
            activePublishedFrames += 1
        } else {
            idleHeartbeatFrames += 1
        }
        if missedDeadline {
            overrunTicks += 1
        }
    }
}

// MARK: - Synthetic Window Host Controller (Single Serialized Monotonic Publisher; M1 HTTP Prototype Relay)

@MainActor
@Observable
public final class SyntheticGlassHostController {
    public let windowId = "synthetic-glass-studio"
    public let windowInstanceId = UUID().uuidString.lowercased()
    public let transportRelayKind = "m1_http_prototype_relay"

    public var state = SyntheticGlassWindowState()
    public var selectedCodec: GlassCodec = .h264
    public var session: GlassSessionState?
    public var isSharing = false
    public var isStarting = false
    public var statusMessage: String?
    public var lastEncodeMs: Double = 0
    public var lastServerRelayMs: Double = 0
    public var totalDroppedFrames: Int = 0
    /// Measured FPS strictly from active changing frames (separate from idle heartbeat cadence; #254).
    public var measuredActiveFps: Double = 0
    public var coalescedFrames: Int = 0
    public var overrunTicks: Int = 0
    public var usingHardwareEncoder: Bool = false

    // Real macOS focus & safety + explicit debug simulation toggles
    public var windowFocused: Bool = true
    public var systemScreenLocked: Bool = false
    public var systemSecureInputActive: Bool = false
    public var simulateScreenLocked: Bool = false
    public var simulateFocusLost: Bool = false
    public var simulateSecureInput: Bool = false

    private var hostSecret: String?
    private var encoder: WindowGlassHardwareEncoder?
    private var pixelBuffer: CVPixelBuffer?
    private let safetyMonitor = WindowGlassSystemSafetyMonitor()
    private let accessGuard = WindowGlassAccessGuard()
    private var hostEventsTask: Task<Void, Never>?
    private var frameLoopTask: Task<Void, Never>?
    private var pacing = GlassFramePacingState()
    private var wakeContinuation: CheckedContinuation<Void, Never>?
    private var wakeToken: UInt64 = 0
    private var recentActiveFrameTimesNs: [UInt64] = []
    private weak var boundStore: VibemuxStore?

    public init() {}

    public var effectiveFocused: Bool {
        windowFocused && !simulateFocusLost
    }

    public var effectiveSecureInput: Bool {
        systemSecureInputActive || simulateSecureInput
    }

    public var effectiveScreenLocked: Bool {
        systemScreenLocked || simulateScreenLocked
    }

    public var controlStripHeadline: String {
        guard isSharing, let session else {
            return "Window Glass · Ready (Not Sharing)"
        }
        switch session.status {
        case .watching:
            return "Window Glass · Watching (\(session.viewerCount))"
        case .controlled:
            let who = session.controllerLabel ?? session.controllerClientId ?? "Remote"
            return "Window Glass · Controlled by \(who)"
        case .stopped:
            return "Window Glass · Stopped"
        }
    }

    private func resumeWakeContinuation(matchingToken expectedToken: UInt64? = nil) {
        if let expectedToken, expectedToken != wakeToken {
            return
        }
        if let wake = wakeContinuation {
            wakeContinuation = nil
            wake.resume()
        }
    }

    private func signalPublisherDirty(forceKeyframe: Bool = false) {
        pacing.markDirty(echoInputSeq: state.lastInputSeq, forceKeyframe: forceKeyframe)
        coalescedFrames = pacing.coalescedFrames
        resumeWakeContinuation()
    }

    public func startSharing(store: VibemuxStore) async {
        guard !isSharing, !isStarting else { return }
        isStarting = true
        statusMessage = nil
        boundStore = store
        defer { isStarting = false }

        var createdEncoder: WindowGlassHardwareEncoder?
        do {
            let width = SyntheticGlassWindowState.defaultWidthPx
            let height = SyntheticGlassWindowState.defaultHeightPx
            let pb = try WindowGlassPixelBufferFactory.makeIOSurfaceBGRA(width: width, height: height)
            let enc = try WindowGlassHardwareEncoder(
                codec: selectedCodec,
                width: width,
                height: height,
                targetFps: 60
            )
            createdEncoder = enc
            let req = GlassCreateSessionRequest(
                windowId: windowId,
                windowInstanceId: windowInstanceId,
                windowToken: UUID().uuidString,
                ownerPid: Int(ProcessInfo.processInfo.processIdentifier),
                appBundleId: Bundle.main.bundleIdentifier ?? "dev.vibemux.mac",
                title: "Window Glass · Synthetic Studio",
                sourceKind: .syntheticInApp,
                widthPx: width,
                heightPx: height,
                scaleFactor: 2.0,
                focused: effectiveFocused,
                secureInputActive: effectiveSecureInput,
                screenLocked: effectiveScreenLocked,
                codec: selectedCodec,
                fps: 60
            )
            let created = try await store.client.createWindowGlassSession(req)
            self.pixelBuffer = pb
            self.encoder = enc
            self.usingHardwareEncoder = enc.usingHardwareEncoder
            self.session = created.session
            self.hostSecret = created.hostSecret
            self.isSharing = true
            self.pacing = GlassFramePacingState()
            self.pacing.markDirty(echoInputSeq: state.lastInputSeq, forceKeyframe: true)
            self.totalDroppedFrames = 0
            self.coalescedFrames = 0
            self.overrunTicks = 0
            self.measuredActiveFps = 0
            self.recentActiveFrameTimesNs.removeAll()

            safetyMonitor.start { [weak self] locked, secureInput in
                guard let self else { return }
                self.systemScreenLocked = locked
                self.systemSecureInputActive = secureInput
                Task { await self.pushSafetyState() }
            }

            startHostEventsLoop(store: store, sessionId: created.session.sessionId, hostSecret: created.hostSecret)
            startSerializedPublisherLoop()
        } catch {
            createdEncoder?.invalidate()
            statusMessage = error.localizedDescription
            store.showBanner(.error, "Window Glass start failed: \(error.localizedDescription)")
        }
    }

    public func stopSharing(reason: GlassStopReason = .hostStopped) async {
        let activeSessionId = session?.sessionId
        let secret = hostSecret
        let store = boundStore

        isSharing = false
        resumeWakeContinuation()
        frameLoopTask?.cancel()
        frameLoopTask = nil
        hostEventsTask?.cancel()
        hostEventsTask = nil
        safetyMonitor.stop()
        encoder?.invalidate()
        encoder = nil
        pixelBuffer = nil
        measuredActiveFps = 0

        if let activeSessionId, let store {
            _ = try? await store.client.stopWindowGlassSession(
                sessionId: activeSessionId,
                reason: reason,
                hostSecret: secret
            )
        }
        hostSecret = nil
        if let current = session {
            session = GlassSessionState(
                sessionId: current.sessionId,
                window: current.window,
                status: .stopped,
                stopReason: reason,
                epoch: current.epoch + 1,
                codec: current.codec,
                fps: current.fps,
                frameSeq: Int(state.frameSeq),
                keyframeRequestedSeq: current.keyframeRequestedSeq,
                lastInputSeq: Int(state.lastInputSeq),
                droppedFrames: totalDroppedFrames,
                viewerCount: 0,
                createdAt: current.createdAt,
                updatedAt: Date().timeIntervalSince1970 * 1000.0
            )
        }
    }

    public func handleLocalInteraction(_ event: GlassInputEvent) {
        state.apply(input: event, inputSeq: state.lastInputSeq)
        signalPublisherDirty(forceKeyframe: false)
    }

    public func setLocalScrollOffset(_ offset: Double) {
        let clamped = min(max(offset, 0.0), 1000.0)
        guard clamped != state.scrollOffset else { return }
        state.scrollOffset = clamped
        signalPublisherDirty(forceKeyframe: false)
    }

    public func pushSafetyState() async {
        guard isSharing, let activeSession = session, let store = boundStore else { return }
        let locked = effectiveScreenLocked
        let focused = effectiveFocused
        let secureInput = effectiveSecureInput
        do {
            let updated = try await store.client.updateWindowGlassState(
                sessionId: activeSession.sessionId,
                hostSecret: hostSecret,
                state: GlassStateUpdateRequest(
                    focused: focused,
                    secureInputActive: secureInput,
                    screenLocked: locked
                )
            )
            session = updated
            if locked || updated.status == .stopped {
                statusMessage = locked ? "Screen lock detected — sharing halted." : "Session stopped."
                await stopSharing(reason: .screenLocked)
            } else {
                signalPublisherDirty(forceKeyframe: false)
            }
        } catch {
            statusMessage = error.localizedDescription
        }
    }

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
        case .ready:
            signalPublisherDirty(forceKeyframe: true)
        case .keyframe:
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
                    codec: current.codec,
                    fps: current.fps,
                    frameSeq: Int(state.frameSeq),
                    keyframeRequestedSeq: current.keyframeRequestedSeq,
                    lastInputSeq: Int(state.lastInputSeq),
                    droppedFrames: totalDroppedFrames,
                    viewerCount: current.viewerCount,
                    createdAt: current.createdAt,
                    updatedAt: Date().timeIntervalSince1970 * 1000.0
                )
            }
            signalPublisherDirty(forceKeyframe: false)
        case .input(let env):
            guard let currentSession = session else { return }
            let controlReq = WindowGlassControlRequest(
                clientId: env.clientId ?? currentSession.controllerClientId ?? "",
                controlEpoch: env.controlEpoch ?? currentSession.epoch,
                expectedWindowId: env.windowId ?? env.expectedWindowId ?? currentSession.window.windowId,
                expectedWindowInstanceId: env.windowInstanceId ?? env.expectedWindowInstanceId ?? currentSession.window.windowInstanceId,
                expectedOwnerPid: env.expectedOwnerPid ?? currentSession.window.ownerPid
            )
            let decision = accessGuard.validateInput(
                session: currentSession,
                request: controlReq,
                systemScreenLocked: effectiveScreenLocked,
                systemSecureInputActive: effectiveSecureInput
            )
            guard decision.isAllowed else {
                statusMessage = decision.denialReason?.errorDescription
                return
            }
            // Route verified input strictly to VibemuxMac's OWN SyntheticGlassWindowState (ZERO CGEvent!)
            // and wake the single serialized publisher immediately (zero concurrent upload races!).
            state.apply(input: env.event, inputSeq: UInt32(max(0, env.inputSeq)))
            signalPublisherDirty(forceKeyframe: false)
        case .stop(let env):
            let reason = env.stopReason ?? .hostStopped
            statusMessage = reason.displayName
            Task { await stopSharing(reason: reason) }
        }
    }

    /// Single serialized publisher loop paced by `ContinuousClock` monotonic deadlines (#254).
    /// Guarantees at most ONE in-flight encode+upload at any time, wakes immediately when
    /// dirty input arrives while idle, coalesces rapid changes into the single newest-dirty marker,
    /// and tracks `overrunTicks`, `coalescedFrames`, and `measuredActiveFps` honestly.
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
                        // Snap forward after idle period so first active frame emits immediately with zero catch-up burst.
                        nextDeadline = slotStart
                    }
                    let targetEnd = nextDeadline.advanced(by: frameInterval)
                    let isHeartbeatOnly = !hasActiveWork
                    let work = self.pacing.beginPublish(isHeartbeat: isHeartbeatOnly)

                    await self.encodeAndUploadSingleFrame(
                        echoInputSeq: work.echoInputSeq,
                        forceKeyframe: work.forceKeyframe,
                        isActiveDirty: work.wasActiveDirty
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
                    // Wait until either next idle heartbeat OR immediate wake from dirty input/keyframe!
                    let wakeupDeadline = lastHeartbeatAt.advanced(by: idleHeartbeatInterval)
                    await self.waitUntilWakeOr(deadline: wakeupDeadline, clock: clock)
                }
            }
        }
    }

    private func waitUntilWakeOr(deadline: ContinuousClock.Instant, clock: ContinuousClock) async {
        guard !pacing.dirty, !pacing.pendingKeyframe, isSharing, !Task.isCancelled else { return }
        wakeToken &+= 1
        let token = wakeToken
        let timerTask = Task { [weak self] in
            do {
                try await clock.sleep(until: deadline)
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            await MainActor.run {
                self?.resumeWakeContinuation(matchingToken: token)
            }
        }
        await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                if pacing.dirty || pacing.pendingKeyframe || !isSharing || Task.isCancelled {
                    continuation.resume()
                } else {
                    wakeContinuation = continuation
                }
            }
        } onCancel: {
            Task { @MainActor [weak self] in
                self?.resumeWakeContinuation(matchingToken: token)
            }
        }
        timerTask.cancel()
    }

    private func encodeAndUploadSingleFrame(
        echoInputSeq: UInt32,
        forceKeyframe: Bool,
        isActiveDirty: Bool
    ) async {
        guard isSharing,
              let activeSession = session,
              let store = boundStore,
              let encoder,
              let pixelBuffer
        else { return }

        state.frameSeq &+= 1
        let statusTag: String = {
            if effectiveScreenLocked { return "LOCKED" }
            if effectiveSecureInput { return "SECURE INPUT PAUSED" }
            if !effectiveFocused { return "UNFOCUSED" }
            return activeSession.status == .controlled
                ? "CONTROLLED BY \(activeSession.controllerLabel ?? "REMOTE")"
                : "WATCHING"
        }()

        SyntheticGlassRenderer.render(
            state: state,
            codec: selectedCodec,
            statusLabel: statusTag,
            into: pixelBuffer
        )

        do {
            let chunks = try encoder.encode(
                pixelBuffer: pixelBuffer,
                echoInputSeq: echoInputSeq,
                captureMs: UInt64(Date().timeIntervalSince1970 * 1000.0),
                forceKeyframe: forceKeyframe
            )
            for chunk in chunks {
                lastEncodeMs = Double(chunk.encodeUs) / 1000.0
                let resp = try await store.client.uploadWindowGlassFrame(
                    sessionId: activeSession.sessionId,
                    hostSecret: hostSecret,
                    chunk: chunk
                )
                lastServerRelayMs = Double(resp.serverRelayUs) / 1000.0
                totalDroppedFrames = resp.totalDroppedFrames
            }
            if isActiveDirty {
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
}

// MARK: - Window Glass Host Studio View (macOS: Synthetic Demo + M2 Real Single-Window Picker)

public enum WindowGlassHostMode: String, CaseIterable, Identifiable, Sendable {
    case syntheticDemo = "Synthetic Demo (Zero Permissions)"
    case externalWindow = "Real Mac Window (System Picker)"

    public var id: String { rawValue }
}

private final class WeakNSWindowBox {
    weak var window: NSWindow?
}

private struct HostWindowAccessor: NSViewRepresentable {
    let box: WeakNSWindowBox

    func makeNSView(context: Context) -> NSView {
        let view = NSView(frame: .zero)
        DispatchQueue.main.async { [weak view] in
            box.window = view?.window
        }
        return view
    }

    func updateNSView(_ nsView: NSView, context: Context) {
        if let window = nsView.window, box.window !== window {
            box.window = window
        }
    }
}

public struct SyntheticGlassWindowView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.colorScheme) private var colorScheme
    @State private var hostMode: WindowGlassHostMode = .syntheticDemo
    @State private var host = SyntheticGlassHostController()
    @State private var externalHost = ExternalWindowGlassHostController()
    @State private var localInputDraft = ""
    @State private var hostWindowBox = WeakNSWindowBox()

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            modePickerBar
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            switch hostMode {
            case .syntheticDemo:
                controlStrip
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                syntheticCanvas
            case .externalWindow:
                externalControlStrip
                Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
                externalWindowCanvas
            }
        }
        .background(VibemuxTheme.obsidianCanvas)
        .background(HostWindowAccessor(box: hostWindowBox).frame(width: 0, height: 0))
        .frame(minWidth: 780, minHeight: 560)
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification)) { note in
            if let ownWindow = hostWindowBox.window,
               let activeWindow = note.object as? NSWindow,
               activeWindow !== ownWindow
            {
                return
            }
            host.windowFocused = true
            if host.isSharing {
                Task { await host.pushSafetyState() }
            }
            if hostMode == .externalWindow {
                externalHost.refreshPermissions()
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { note in
            if let ownWindow = hostWindowBox.window,
               let resignedWindow = note.object as? NSWindow,
               resignedWindow !== ownWindow
            {
                return
            }
            host.windowFocused = false
            if host.isSharing {
                Task { await host.pushSafetyState() }
            }
        }
        .onChange(of: hostMode) { _, next in
            if next == .externalWindow {
                externalHost.refreshPermissions()
                if host.isSharing {
                    Task { await host.stopSharing(reason: .hostStopped) }
                }
            } else if externalHost.isSharing {
                Task { await externalHost.stopSharing(reason: .hostStopped) }
            }
        }
        .onDisappear {
            Task {
                await host.stopSharing(reason: .windowClosed)
                await externalHost.stopSharing(reason: .hostStopped)
            }
        }
    }

    private var modePickerBar: some View {
        HStack(spacing: 12) {
            Picker("Window Glass Mode", selection: $hostMode) {
                ForEach(WindowGlassHostMode.allCases) { mode in
                    Text(mode.rawValue).tag(mode)
                }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .accessibilityIdentifier("glass.hostModePicker")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(VibemuxTheme.obsidianSurface)
    }

    private var externalControlStrip: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Circle()
                    .fill(externalStatusDotColor)
                    .frame(width: 8, height: 8)
                Text(externalHost.controlStripHeadline)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme)

            if externalHost.isSharing {
                HStack(spacing: 10) {
                    Text(String(format: "%.0f active fps", externalHost.measuredActiveFps))
                    Text(externalHost.usingHardwareEncoder ? "HW Enc" : "SW Enc")
                    Text("F#\(externalHost.frameSeq)")
                    Text("Echo#\(externalHost.lastInputSeq)")
                    Text(String(format: "Enc %.1fms", externalHost.lastEncodeMs))
                    if externalHost.totalDroppedFrames > 0 || externalHost.coalescedFrames > 0 {
                        Text("Drop \(externalHost.totalDroppedFrames) · Coal \(externalHost.coalescedFrames)")
                            .foregroundStyle(VibemuxTheme.amber)
                    }
                }
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .lineLimit(1)
            } else {
                Picker("Codec", selection: $externalHost.selectedCodec) {
                    ForEach(GlassCodec.allCases) { codec in
                        Text(codec.displayName).tag(codec)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 120)
            }

            Spacer(minLength: 8)

            Button {
                externalHost.refreshPermissions()
            } label: {
                Image(systemName: "arrow.clockwise")
                    .font(.system(size: 11.5, weight: .medium))
            }
            .buttonStyle(.bordered)
            .controlSize(.small)
            .help("Refresh read-only Screen Recording & Accessibility permission status")

            if externalHost.isSharing {
                Button(role: .destructive) {
                    Task { await externalHost.stopSharing(reason: .hostStopped) }
                } label: {
                    Label("Stop Sharing", systemImage: "stop.circle.fill")
                        .font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.rose)
                .controlSize(.small)
                .accessibilityIdentifier("glass.stopButton")
            } else {
                Button {
                    externalHost.presentSingleWindowPicker(store: store)
                } label: {
                    Label(
                        externalHost.isStarting ? "Starting…" : "Pick Mac Window",
                        systemImage: "macwindow.badge.plus"
                    )
                    .font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.emerald)
                .controlSize(.small)
                .disabled(externalHost.isStarting || !store.connectionState.isOnline)
                .accessibilityIdentifier("glass.pickExternalWindowButton")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(VibemuxTheme.obsidianSurface)
    }

    private var externalWindowCanvas: some View {
        VStack(alignment: .leading, spacing: 14) {
            // Read-only macOS Permission Posture (NEVER alters TCC automatically)
            HStack(spacing: 10) {
                permissionPill(
                    title: "Screen Recording",
                    granted: externalHost.screenRecordingGranted,
                    detail: externalHost.screenRecordingGranted ? "Granted (Single-Window Picker)" : "Required in System Settings"
                )
                permissionPill(
                    title: "Accessibility",
                    granted: externalHost.accessibilityGranted,
                    detail: externalHost.accessibilityGranted ? "Granted (Fenced Control Ready)" : "Not Granted (Watch-Only)"
                )
            }

            if !externalHost.screenRecordingGranted {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.shield.fill")
                        .foregroundStyle(VibemuxTheme.amber)
                    Text(ExternalWindowPermissionProbe.screenRecordingGuidance)
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                }
                .padding(12)
                .background(VibemuxTheme.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            if let watchOnlyText = externalHost.watchOnlyBannerText {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "eye.fill")
                        .foregroundStyle(VibemuxTheme.amber)
                    Text(watchOnlyText)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                }
                .padding(12)
                .background(VibemuxTheme.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityIdentifier("glass.hostWatchOnlyAccessibilityBanner")
            }

            if let message = externalHost.statusMessage, message != externalHost.watchOnlyBannerText {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle")
                        .foregroundStyle(VibemuxTheme.amber)
                    Text(message)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if let target = externalHost.selectedTarget, externalHost.isSharing {
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text("ACTIVE SINGLE-WINDOW CAPTURE (SCREENCAPTUREKIT)")
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Spacer()
                        Text(externalHost.windowFocused ? "FOCUSED" : (externalHost.windowMinimized ? "MINIMIZED" : "UNFOCUSED"))
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .foregroundStyle(externalHost.windowFocused ? VibemuxTheme.emerald : VibemuxTheme.amber)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 2)
                            .background(
                                (externalHost.windowFocused ? VibemuxTheme.emerald : VibemuxTheme.amber).opacity(0.14),
                                in: Capsule()
                            )
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text(target.title)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                        Text("Bundle: \(target.appBundleId) · PID \(target.ownerPid) · Window #\(target.windowId)")
                            .font(.system(size: 11.5, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        Text(String(format: "Live Frame: %.0f×%.0f @ (%.0f, %.0f) · Scale %.1fx", target.frame.width, target.frame.height, target.frame.minX, target.frame.minY, target.scaleFactor))
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(VibemuxTheme.obsidianCanvas, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                    )

                    Text("Strict input fence active: remote input is allowed ONLY when Accessibility is granted, this exact window & PID are frontmost, visible, not minimized, Secure Input is off, screen is unlocked, and coordinates clamp inside the window rect.")
                        .font(.system(size: 11))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .background(VibemuxTheme.obsidianSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                VStack(spacing: 12) {
                    Image(systemName: "macwindow.on.rectangle")
                        .font(.system(size: 32, weight: .light))
                        .foregroundStyle(.secondary)
                    Text("Single-Window Capture via Apple System Picker")
                        .font(.system(size: 15, weight: .semibold))
                    Text("Click Pick Mac Window to open macOS's official SCContentSharingPicker locked strictly to a single window (never full display). Streams cleanly in Watch-Only mode if Accessibility is not granted.")
                        .font(.system(size: 12))
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 520)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 44)
                .background(VibemuxTheme.obsidianSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }

            Spacer(minLength: 0)
        }
        .padding(16)
    }

    private func permissionPill(title: String, granted: Bool, detail: String) -> some View {
        HStack(spacing: 8) {
            Circle()
                .fill(granted ? VibemuxTheme.emerald : VibemuxTheme.amber)
                .frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.system(size: 11.5, weight: .semibold))
                Text(detail)
                    .font(.system(size: 10.5, design: .monospaced))
                    .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(VibemuxTheme.obsidianSurface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
        )
    }

    private var externalStatusDotColor: Color {
        if !externalHost.isSharing { return VibemuxTheme.slate }
        if externalHost.systemScreenLocked || externalHost.systemSecureInputActive { return VibemuxTheme.rose }
        if !externalHost.accessibilityGranted || !externalHost.windowFocused || externalHost.windowMinimized { return VibemuxTheme.amber }
        if externalHost.session?.status == .controlled { return VibemuxTheme.emerald }
        return VibemuxTheme.slate
    }

    private var controlStrip: some View {
        HStack(spacing: 10) {
            HStack(spacing: 6) {
                Circle()
                    .fill(statusDotColor)
                    .frame(width: 8, height: 8)
                Text(host.controlStripHeadline)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme)

            if host.isSharing {
                HStack(spacing: 10) {
                    Text(String(format: "%.0f active fps", host.measuredActiveFps))
                    Text(host.usingHardwareEncoder ? "HW Enc" : "SW Enc")
                    Text("F#\(host.state.frameSeq)")
                    Text("Echo#\(host.state.lastInputSeq)")
                    Text(String(format: "Enc %.1fms", host.lastEncodeMs))
                    if host.totalDroppedFrames > 0 || host.coalescedFrames > 0 {
                        Text("Drop \(host.totalDroppedFrames) · Coal \(host.coalescedFrames)")
                            .foregroundStyle(VibemuxTheme.amber)
                    }
                }
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                .lineLimit(1)
            } else {
                Picker("Codec", selection: $host.selectedCodec) {
                    ForEach(GlassCodec.allCases) { codec in
                        Text(codec.displayName).tag(codec)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                .frame(width: 120)
            }

            Spacer(minLength: 8)

            Menu {
                Toggle("Simulate Screen Lock", isOn: $host.simulateScreenLocked)
                Toggle("Simulate Focus Loss", isOn: $host.simulateFocusLost)
                Toggle("Simulate Secure Input", isOn: $host.simulateSecureInput)
                Divider()
                Text("Zero Screen Recording / Accessibility permissions used.")
            } label: {
                Label("Safety", systemImage: "shield.lefthalf.filled")
                    .font(.system(size: 11.5, weight: .medium))
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .onChange(of: host.simulateScreenLocked) { _, _ in
                Task { await host.pushSafetyState() }
            }
            .onChange(of: host.simulateFocusLost) { _, _ in
                Task { await host.pushSafetyState() }
            }
            .onChange(of: host.simulateSecureInput) { _, _ in
                Task { await host.pushSafetyState() }
            }

            if host.isSharing {
                Button(role: .destructive) {
                    Task { await host.stopSharing(reason: .hostStopped) }
                } label: {
                    Label("Stop Sharing", systemImage: "stop.circle.fill")
                        .font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.rose)
                .controlSize(.small)
                .accessibilityIdentifier("glass.stopButton")
            } else {
                Button {
                    Task { await host.startSharing(store: store) }
                } label: {
                    Label(host.isStarting ? "Starting…" : "Start Sharing", systemImage: "play.fill")
                        .font(.system(size: 12, weight: .semibold))
                }
                .buttonStyle(.borderedProminent)
                .tint(VibemuxTheme.emerald)
                .controlSize(.small)
                .disabled(host.isStarting || !store.connectionState.isOnline)
                .accessibilityIdentifier("glass.openButton")
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(VibemuxTheme.obsidianSurface)
    }

    private var syntheticCanvas: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let message = host.statusMessage {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle")
                        .foregroundStyle(VibemuxTheme.amber)
                    Text(message)
                        .font(.system(size: 11.5))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(VibemuxTheme.subtleFill(for: colorScheme), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            // Target Buttons A, B, C (interactive locally + remotely!)
            HStack(spacing: 12) {
                syntheticTargetButton(id: "A", count: host.state.buttonACount, x: 0.18, y: 0.19)
                syntheticTargetButton(id: "B", count: host.state.buttonBCount, x: 0.50, y: 0.19)
                syntheticTargetButton(id: "C", count: host.state.buttonCCount, x: 0.82, y: 0.19)
            }

            // Crisp 11pt Monospace Code Pane + Scroll Controls
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("SYNTHETIC 11PT MONOSPACE CODE SURFACE (ZERO OS PERMISSIONS)")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    Text("Echo Input #\(host.state.lastInputSeq)")
                        .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.emerald)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(VibemuxTheme.emerald.opacity(0.14), in: Capsule())
                }

                VStack(alignment: .leading, spacing: 3) {
                    let maxStart = max(0, SyntheticGlassWindowState.sampleCodeLines.count - 12)
                    let startIndex = Int(((host.state.scrollOffset / 1000.0) * Double(maxStart)).rounded())
                    let slice = SyntheticGlassWindowState.sampleCodeLines.dropFirst(startIndex).prefix(12)
                    ForEach(Array(slice.enumerated()), id: \.offset) { _, line in
                        Text(line)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(line.contains("//") ? VibemuxTheme.secondaryInk(for: colorScheme) : VibemuxTheme.primaryInk(for: colorScheme))
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(VibemuxTheme.obsidianCanvas, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
                )

                HStack(spacing: 10) {
                    Text("Scroll Offset: \(Int(host.state.scrollOffset))/1000")
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Slider(
                        value: Binding(
                            get: { host.state.scrollOffset },
                            set: { host.setLocalScrollOffset($0) }
                        ),
                        in: 0 ... 1000
                    )
                }
            }
            .padding(12)
            .background(VibemuxTheme.obsidianSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

            // Live Text Echo Box
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("LIVE TEXT INPUT ECHO (\(host.state.textEventCount) events)")
                        .font(.system(size: 10, weight: .semibold, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    Text(host.state.lastActionSummary)
                        .font(.system(size: 10.5, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                }
                Text("> \(host.state.echoedText)")
                    .font(.system(size: 12.5, weight: .medium, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(VibemuxTheme.obsidianCanvas, in: RoundedRectangle(cornerRadius: 8, style: .continuous))

                HStack(spacing: 8) {
                    TextField("Local echo test text…", text: $localInputDraft)
                        .textFieldStyle(.roundedBorder)
                        .font(.system(size: 12, design: .monospaced))
                        .onSubmit {
                            sendLocalDraft()
                        }
                    Button("Echo") {
                        sendLocalDraft()
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(localInputDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .padding(12)
            .background(VibemuxTheme.obsidianSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))

            Spacer(minLength: 0)
        }
        .padding(16)
    }

    private func syntheticTargetButton(id: String, count: Int, x: Double, y: Double) -> some View {
        Button {
            host.handleLocalInteraction(.click(xNorm: x, yNorm: y))
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text("TARGET \(id)")
                    .font(.system(size: 12.5, weight: .semibold, design: .monospaced))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("Clicks: \(count)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(count > 0 ? VibemuxTheme.emerald : VibemuxTheme.secondaryInk(for: colorScheme))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(VibemuxTheme.obsidianElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(count > 0 ? VibemuxTheme.emerald.opacity(0.45) : VibemuxTheme.hairline(for: colorScheme), lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
    }

    private func sendLocalDraft() {
        let trimmed = localInputDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        host.handleLocalInteraction(.text(trimmed))
        localInputDraft = ""
    }

    private var statusDotColor: Color {
        if !host.isSharing { return VibemuxTheme.slate }
        if host.effectiveScreenLocked || host.effectiveSecureInput { return VibemuxTheme.rose }
        if !host.effectiveFocused { return VibemuxTheme.amber }
        if host.session?.status == .controlled { return VibemuxTheme.emerald }
        return VibemuxTheme.slate
    }
}
#endif
