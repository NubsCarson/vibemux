import Foundation
import SwiftTerm
import SwiftUI
#if canImport(GhosttyKit)
import GhosttyKit
import QuartzCore
#endif
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Terminal Engine Preference & Capabilities (GhosttyKit Metal GPU + SwiftTerm VT100 Fallback)

public enum TerminalEnginePreference: String, Codable, Sendable, CaseIterable, Hashable, Identifiable {
    case auto
    case ghosttyMetal
    case swiftTerm

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .auto: "Auto"
        case .ghosttyMetal: "Ghostty Metal"
        case .swiftTerm: "SwiftTerm"
        }
    }
}

public struct TerminalEngineCapabilities: Equatable, Sendable {
    public let isGhosttyKitLinked: Bool
    public let preference: TerminalEnginePreference

    public var usesGhosttyMetal: Bool {
        guard isGhosttyKitLinked else { return false }
        switch preference {
        case .auto, .ghosttyMetal:
            return true
        case .swiftTerm:
            return false
        }
    }

    public var activeEngineLabel: String {
        usesGhosttyMetal ? "GhosttyKit · Metal GPU" : "SwiftTerm · VT100"
    }

    public init(
        isGhosttyKitLinked: Bool = TerminalEngineCapabilities.compiledWithGhosttyKit,
        preference: TerminalEnginePreference = .auto
    ) {
        self.isGhosttyKitLinked = isGhosttyKitLinked
        self.preference = preference
    }

    public static var compiledWithGhosttyKit: Bool {
        #if canImport(GhosttyKit)
        return true
        #else
        return false
        #endif
    }

    public static var current: TerminalEngineCapabilities {
        TerminalEngineCapabilities(
            isGhosttyKitLinked: compiledWithGhosttyKit,
            preference: .auto
        )
    }
}

public enum GhosttyMetalLaunchCommand {
    /// Builds a shell-safe `vibemux attach-pty <sessionId>` command for a GhosttyKit Metal surface.
    public static func commandLine(sessionId: String) -> String {
        let trimmed = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
        let escaped = shellSingleQuoted(trimmed)
        return "vibemux attach-pty \(escaped)"
    }

    public static func shellSingleQuoted(_ raw: String) -> String {
        "'\(raw.replacingOccurrences(of: "'", with: "'\"'\"'"))'"
    }
}

// MARK: - Terminal Surface Protocol (GhosttyKit Metal GPU & SwiftTerm VT100)

@MainActor
public protocol TerminalSurfaceProtocol: AnyObject {
    func feedTerminalText(_ text: String)
    func resetTerminalSurface()
    func applyTerminalTheme(colorScheme: ColorScheme, fontSize: CGFloat)
    func focusTerminalSurface()
}

public enum TerminalDeltaUpdate: Equatable, Sendable {
    case none
    case resetAndFeed(String)
    case feedDelta(String)
}

/// Computes exact incremental PTY deltas for VT100 terminal feeding without double-printing or drops.
public struct TerminalDeltaTracker: Sendable {
    public private(set) var lastSessionId: String?
    public private(set) var lastEpoch: Int = -1
    public private(set) var lastText: String = ""

    public init() {}

    public mutating func computeUpdate(
        sessionId: String,
        epoch: Int,
        fullText: String
    ) -> TerminalDeltaUpdate {
        if lastSessionId != sessionId || lastEpoch != epoch {
            lastSessionId = sessionId
            lastEpoch = epoch
            lastText = fullText
            return .resetAndFeed(fullText)
        }
        if fullText == lastText {
            return .none
        }
        if lastText.isEmpty {
            lastText = fullText
            return .feedDelta(fullText)
        }
        let prevUTF8Count = lastText.utf8.count
        let nextUTF8Count = fullText.utf8.count
        if nextUTF8Count > prevUTF8Count,
           let splitIdx = fullText.utf8.index(
               fullText.utf8.startIndex,
               offsetBy: prevUTF8Count,
               limitedBy: fullText.utf8.endIndex
           ),
           fullText[..<splitIdx] == lastText
        {
            let delta = String(fullText[splitIdx...])
            lastText = fullText
            return delta.isEmpty ? .none : .feedDelta(delta)
        }
        if fullText.hasPrefix(lastText) {
            let delta = String(fullText.dropFirst(lastText.count))
            lastText = fullText
            return delta.isEmpty ? .none : .feedDelta(delta)
        }

        // Rolling buffer truncation fallback: anchor on trailing suffix of last delivered text
        for anchorLen in [256, 128, 64, 24] where lastText.count >= anchorLen {
            let anchor = String(lastText.suffix(anchorLen))
            if let range = fullText.range(of: anchor, options: .backwards) {
                let delta = String(fullText[range.upperBound...])
                lastText = fullText
                return delta.isEmpty ? .none : .feedDelta(delta)
            }
        }

        lastText = fullText
        return .resetAndFeed(fullText)
    }
}

// MARK: - SwiftTerm Palette Adapter

private enum SwiftTermPaletteBuilder {
    static func ansiColors(for colorScheme: ColorScheme) -> [SwiftTerm.Color] {
        let hexList: [(UInt16, UInt16, UInt16)] = colorScheme == .dark
            ? [
                (0x3F, 0x47, 0x57), // 0 black
                (0xF0, 0x70, 0x75), // 1 red
                (0x73, 0xD6, 0x9E), // 2 green
                (0xF2, 0xC4, 0x6B), // 3 yellow
                (0x78, 0xB0, 0xFA), // 4 blue
                (0xC7, 0x94, 0xF5), // 5 magenta
                (0x6B, 0xD6, 0xE0), // 6 cyan
                (0xD6, 0xDB, 0xE6), // 7 white
                (0x75, 0x80, 0x94), // 8 bright black
                (0xFC, 0x91, 0x94), // 9 bright red
                (0x94, 0xEB, 0xB8), // 10 bright green
                (0xFA, 0xD9, 0x8C), // 11 bright yellow
                (0x99, 0xC9, 0xFF), // 12 bright blue
                (0xDB, 0xB3, 0xFC), // 13 bright magenta
                (0x8F, 0xEB, 0xF2), // 14 bright cyan
                (0xF5, 0xF7, 0xFC), // 15 bright white
            ]
            : [
                (0x26, 0x2B, 0x36), // 0 black
                (0xC7, 0x2B, 0x36), // 1 red
                (0x1C, 0x85, 0x4A), // 2 green
                (0xA6, 0x70, 0x0A), // 3 yellow
                (0x24, 0x63, 0xD1), // 4 blue
                (0x87, 0x38, 0xBF), // 5 magenta
                (0x0F, 0x7A, 0x8F), // 6 cyan
                (0x6E, 0x78, 0x87), // 7 white
                (0x6B, 0x73, 0x82), // 8 bright black
                (0xDB, 0x3D, 0x45), // 9 bright red
                (0x24, 0x9E, 0x59), // 10 bright green
                (0xBD, 0x82, 0x0F), // 11 bright yellow
                (0x33, 0x78, 0xE6), // 12 bright blue
                (0x9E, 0x4A, 0xD6), // 13 bright magenta
                (0x17, 0x8F, 0xA6), // 14 bright cyan
                (0x38, 0x40, 0x4D), // 15 bright white
            ]
        return hexList.map { SwiftTerm.Color(red8: $0.0, green8: $0.1, blue8: $0.2) }
    }
}

// MARK: - SwiftTerm Surface Adapter Conforming to TerminalSurfaceProtocol

@MainActor
private final class SwiftTermSurfaceAdapter: TerminalSurfaceProtocol {
    weak var terminalView: SwiftTerm.TerminalView?
    private var appliedScheme: ColorScheme?
    private var appliedFontSize: CGFloat = 0

    init(terminalView: SwiftTerm.TerminalView) {
        self.terminalView = terminalView
    }

    func feedTerminalText(_ text: String) {
        guard !text.isEmpty, let terminalView else { return }
        // Normalize bare LF -> CRLF when daemon snapshots store Unix newlines without CR
        let normalized = Self.normalizeForVT100(text)
        terminalView.feed(text: normalized)
    }

    func resetTerminalSurface() {
        // VT100 RIS (Reset to Initial State) + clear scrollback & home cursor
        terminalView?.feed(text: "\u{1B}c\u{1B}[3J\u{1B}[H")
    }

    func applyTerminalTheme(colorScheme: ColorScheme, fontSize: CGFloat) {
        guard let terminalView else { return }
        let clampedFontSize = min(max(fontSize, 9), 32)
        if appliedScheme == colorScheme && abs(appliedFontSize - clampedFontSize) < 0.1 {
            return
        }
        appliedScheme = colorScheme
        appliedFontSize = clampedFontSize

        #if os(macOS)
        let bg = colorScheme == .dark
            ? NSColor(red: 11.0 / 255.0, green: 12.0 / 255.0, blue: 14.0 / 255.0, alpha: 1.0)
            : NSColor(red: 0.973, green: 0.978, blue: 0.988, alpha: 1.0)
        let fg = colorScheme == .dark
            ? NSColor(red: 236.0 / 255.0, green: 238.0 / 255.0, blue: 242.0 / 255.0, alpha: 1.0)
            : NSColor(red: 0.118, green: 0.137, blue: 0.176, alpha: 1.0)
        let caret = colorScheme == .dark
            ? NSColor(red: 0.28, green: 0.84, blue: 0.62, alpha: 1.0)
            : NSColor(red: 0.14, green: 0.45, blue: 0.88, alpha: 1.0)
        terminalView.font = NSFont.monospacedSystemFont(ofSize: clampedFontSize, weight: .regular)
        terminalView.nativeBackgroundColor = bg
        terminalView.nativeForegroundColor = fg
        terminalView.caretColor = caret
        terminalView.selectedTextBackgroundColor = colorScheme == .dark
            ? NSColor(red: 0.24, green: 0.44, blue: 0.72, alpha: 0.42)
            : NSColor(red: 0.24, green: 0.52, blue: 0.92, alpha: 0.26)
        #elseif os(iOS)
        let bg = colorScheme == .dark
            ? UIColor(red: 11.0 / 255.0, green: 12.0 / 255.0, blue: 14.0 / 255.0, alpha: 1.0)
            : UIColor(red: 0.973, green: 0.978, blue: 0.988, alpha: 1.0)
        let fg = colorScheme == .dark
            ? UIColor(red: 236.0 / 255.0, green: 238.0 / 255.0, blue: 242.0 / 255.0, alpha: 1.0)
            : UIColor(red: 0.118, green: 0.137, blue: 0.176, alpha: 1.0)
        let caret = colorScheme == .dark
            ? UIColor(red: 0.28, green: 0.84, blue: 0.62, alpha: 1.0)
            : UIColor(red: 0.14, green: 0.45, blue: 0.88, alpha: 1.0)
        terminalView.font = UIFont.monospacedSystemFont(ofSize: clampedFontSize, weight: .regular)
        terminalView.nativeBackgroundColor = bg
        terminalView.nativeForegroundColor = fg
        terminalView.caretColor = caret
        terminalView.selectedTextBackgroundColor = colorScheme == .dark
            ? UIColor(red: 0.24, green: 0.44, blue: 0.72, alpha: 0.42)
            : UIColor(red: 0.24, green: 0.52, blue: 0.92, alpha: 0.26)
        #endif

        terminalView.installColors(SwiftTermPaletteBuilder.ansiColors(for: colorScheme))
    }

    func focusTerminalSurface() {
        #if os(macOS)
        terminalView?.window?.makeFirstResponder(terminalView)
        #elseif os(iOS)
        _ = terminalView?.becomeFirstResponder()
        #endif
    }

    static func normalizeForVT100(_ input: String) -> String {
        guard input.contains("\n") else { return input }
        // Real PTY streams (node-pty ONLCR) already emit CRLF, and interactive TUIs
        // (Claude Code / Codex) intentionally emit bare LF (cursor-down without CR)
        // alongside ANSI CSI sequences to draw aligned boxes and columns.
        if input.contains("\r\n") || input.contains("\u{1B}[") {
            return input
        }
        // Plain non-ANSI, non-CR snapshot: convert bare LF -> CRLF for VT100 display.
        var result = String()
        result.reserveCapacity(input.count + 32)
        var prevWasCR = false
        for scalar in input.unicodeScalars {
            if scalar == "\n" && !prevWasCR {
                result.append("\r")
            }
            result.unicodeScalars.append(scalar)
            prevWasCR = (scalar == "\r")
        }
        return result
    }
}

// MARK: - Shared Coordinator for SwiftTerm.TerminalViewDelegate

@MainActor
public final class InteractiveTerminalCoordinator: NSObject, TerminalViewDelegate {
    private static let resizeDebounceNanoseconds: UInt64 = 80_000_000
    private static let initialLayoutFallbackNanoseconds: UInt64 = 120_000_000

    var sessionId: String
    var isReadOnlyWatchMode: Bool
    var onSendRaw: (String) -> Void
    var onResize: (Int, Int) -> Void
    var deltaTracker = TerminalDeltaTracker()
    fileprivate var surface: SwiftTermSurfaceAdapter?

    private var lastReportedCols = 0
    private var lastReportedRows = 0
    private var lastObservedCols = 0
    private var lastObservedRows = 0
    private var pendingResizeCols = 0
    private var pendingResizeRows = 0
    private var resizeDebounceTask: Task<Void, Never>?

    private var hasCompletedInitialLayout = false
    private var pendingInitialSync: (sessionId: String, epoch: Int, fullText: String)?
    private var initialLayoutFallbackTask: Task<Void, Never>?

    init(
        sessionId: String,
        isReadOnlyWatchMode: Bool = false,
        onSendRaw: @escaping (String) -> Void,
        onResize: @escaping (Int, Int) -> Void
    ) {
        self.sessionId = sessionId
        self.isReadOnlyWatchMode = isReadOnlyWatchMode
        self.onSendRaw = onSendRaw
        self.onResize = onResize
    }

    func sync(
        sessionId: String,
        epoch: Int,
        fullText: String,
        colorScheme: ColorScheme,
        fontSize: CGFloat,
        isReadOnlyWatchMode: Bool,
        onSendRaw: @escaping (String) -> Void,
        onResize: @escaping (Int, Int) -> Void
    ) {
        let sessionChanged = self.sessionId != sessionId
        let exitedWatchMode = self.isReadOnlyWatchMode && !isReadOnlyWatchMode

        self.sessionId = sessionId
        self.isReadOnlyWatchMode = isReadOnlyWatchMode
        self.onSendRaw = onSendRaw
        self.onResize = onResize

        if isReadOnlyWatchMode {
            resizeDebounceTask?.cancel()
            resizeDebounceTask = nil
        } else if sessionChanged || exitedWatchMode {
            lastReportedCols = 0
            lastReportedRows = 0
            pendingResizeCols = 0
            pendingResizeRows = 0
            resizeDebounceTask?.cancel()
            resizeDebounceTask = nil
            if hasCompletedInitialLayout, lastObservedCols >= 20, lastObservedRows >= 5 {
                scheduleDebouncedResize(cols: lastObservedCols, rows: lastObservedRows)
            }
        }

        // Apply theme & font metrics immediately so SwiftTerm calculates exact column counts on layout.
        surface?.applyTerminalTheme(colorScheme: colorScheme, fontSize: fontSize)

        if !hasCompletedInitialLayout {
            if let bounds = surface?.terminalView?.bounds, bounds.width >= 40, bounds.height >= 40 {
                hasCompletedInitialLayout = true
                initialLayoutFallbackTask?.cancel()
                initialLayoutFallbackTask = nil
                pendingInitialSync = nil
            } else {
                pendingInitialSync = (sessionId, epoch, fullText)
                scheduleInitialLayoutFallbackIfNeeded()
                return
            }
        }

        applyDeltaSync(sessionId: sessionId, epoch: epoch, fullText: fullText)
    }

    func markLayoutReadyAndFlush() {
        guard !hasCompletedInitialLayout else { return }
        hasCompletedInitialLayout = true
        initialLayoutFallbackTask?.cancel()
        initialLayoutFallbackTask = nil
        if let pending = pendingInitialSync {
            pendingInitialSync = nil
            applyDeltaSync(sessionId: pending.sessionId, epoch: pending.epoch, fullText: pending.fullText)
        }
    }

    func tearDown() {
        resizeDebounceTask?.cancel()
        resizeDebounceTask = nil
        initialLayoutFallbackTask?.cancel()
        initialLayoutFallbackTask = nil
        pendingInitialSync = nil
    }

    private func scheduleInitialLayoutFallbackIfNeeded() {
        guard initialLayoutFallbackTask == nil else { return }
        initialLayoutFallbackTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: Self.initialLayoutFallbackNanoseconds)
            guard !Task.isCancelled, let self else { return }
            self.initialLayoutFallbackTask = nil
            self.markLayoutReadyAndFlush()
        }
    }

    private func applyDeltaSync(sessionId: String, epoch: Int, fullText: String) {
        let update = deltaTracker.computeUpdate(
            sessionId: sessionId,
            epoch: epoch,
            fullText: fullText
        )
        switch update {
        case .none:
            break
        case .resetAndFeed(let text):
            surface?.resetTerminalSurface()
            surface?.feedTerminalText(text)
        case .feedDelta(let delta):
            surface?.feedTerminalText(delta)
        }
    }

    private func scheduleDebouncedResize(cols: Int, rows: Int) {
        // HARD INVARIANT: Watch mode NEVER emits PTY resize requests.
        guard !isReadOnlyWatchMode else {
            resizeDebounceTask?.cancel()
            resizeDebounceTask = nil
            return
        }
        guard cols >= 20, rows >= 5 else { return }
        if cols == lastReportedCols && rows == lastReportedRows && resizeDebounceTask == nil {
            return
        }
        if cols == pendingResizeCols && rows == pendingResizeRows && resizeDebounceTask != nil {
            return
        }

        pendingResizeCols = cols
        pendingResizeRows = rows
        resizeDebounceTask?.cancel()
        let targetSessionId = sessionId
        resizeDebounceTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: Self.resizeDebounceNanoseconds)
            guard !Task.isCancelled, let self else { return }
            self.resizeDebounceTask = nil
            guard !self.isReadOnlyWatchMode, self.sessionId == targetSessionId else { return }
            let finalCols = self.pendingResizeCols
            let finalRows = self.pendingResizeRows
            guard finalCols >= 20, finalRows >= 5 else { return }
            guard finalCols != self.lastReportedCols || finalRows != self.lastReportedRows else { return }
            self.lastReportedCols = finalCols
            self.lastReportedRows = finalRows
            self.onResize(finalCols, finalRows)
        }
    }

    // MARK: - TerminalViewDelegate

    public func sizeChanged(source: SwiftTerm.TerminalView, newCols: Int, newRows: Int) {
        if newCols >= 20, newRows >= 5 {
            lastObservedCols = newCols
            lastObservedRows = newRows
        }
        if !hasCompletedInitialLayout, source.bounds.width >= 40, source.bounds.height >= 40 {
            markLayoutReadyAndFlush()
        }
        // HARD INVARIANT: Watch mode NEVER emits PTY resize requests.
        guard !isReadOnlyWatchMode else {
            resizeDebounceTask?.cancel()
            resizeDebounceTask = nil
            return
        }
        guard newCols >= 20, newRows >= 5 else { return }
        scheduleDebouncedResize(cols: newCols, rows: newRows)
    }

    public func setTerminalTitle(source: SwiftTerm.TerminalView, title: String) {}

    public func hostCurrentDirectoryUpdate(source: SwiftTerm.TerminalView, directory: String?) {}

    public func send(source: SwiftTerm.TerminalView, data: ArraySlice<UInt8>) {
        // HARD INVARIANT: Watch mode NEVER sends keyboard input.
        guard !isReadOnlyWatchMode else { return }
        guard !data.isEmpty else { return }
        let bytes = Array(data)
        let text = String(decoding: bytes, as: UTF8.self)
        if !text.isEmpty {
            onSendRaw(text)
        }
    }

    public func scrolled(source: SwiftTerm.TerminalView, position: Double) {}

    public func rangeChanged(source: SwiftTerm.TerminalView, startY: Int, endY: Int) {}

    public func clipboardCopy(source: SwiftTerm.TerminalView, content: Data) {
        if let str = String(data: content, encoding: .utf8), !str.isEmpty {
            PlatformClipboard.copy(str)
        }
    }
}

// MARK: - Platform SwiftUI Representable Wrappers

#if os(macOS)
private final class VibemuxMacTerminalView: SwiftTerm.TerminalView {
    var onValidBoundsLaidOut: (() -> Void)?
    private var didNotifyValidLayout = false

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        notifyValidLayoutIfNeeded(size: newSize)
    }

    override func layout() {
        super.layout()
        notifyValidLayoutIfNeeded(size: bounds.size)
    }

    private func notifyValidLayoutIfNeeded(size: CGSize) {
        guard !didNotifyValidLayout, size.width >= 40, size.height >= 40 else { return }
        didNotifyValidLayout = true
        onValidBoundsLaidOut?()
    }
}

private struct SwiftTermPlatformView: NSViewRepresentable {
    let sessionId: String
    let bufferEpoch: Int
    let fullText: String
    let colorScheme: ColorScheme
    let fontSize: CGFloat
    let isFocusedPane: Bool
    let isReadOnlyWatchMode: Bool
    let onSendRaw: (String) -> Void
    let onResize: (Int, Int) -> Void

    func makeCoordinator() -> InteractiveTerminalCoordinator {
        InteractiveTerminalCoordinator(
            sessionId: sessionId,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
    }

    func makeNSView(context: Context) -> VibemuxMacTerminalView {
        let view = VibemuxMacTerminalView(frame: .zero)
        view.autoresizingMask = [.width, .height]
        view.terminalDelegate = context.coordinator
        view.optionAsMetaKey = true
        view.allowMouseReporting = true
        let adapter = SwiftTermSurfaceAdapter(terminalView: view)
        context.coordinator.surface = adapter
        let coordinator = context.coordinator
        view.onValidBoundsLaidOut = { [weak coordinator] in
            coordinator?.markLayoutReadyAndFlush()
        }
        coordinator.sync(
            sessionId: sessionId,
            epoch: bufferEpoch,
            fullText: fullText,
            colorScheme: colorScheme,
            fontSize: fontSize,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
        return view
    }

    func updateNSView(_ nsView: VibemuxMacTerminalView, context: Context) {
        context.coordinator.sync(
            sessionId: sessionId,
            epoch: bufferEpoch,
            fullText: fullText,
            colorScheme: colorScheme,
            fontSize: fontSize,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
        if isFocusedPane, !isReadOnlyWatchMode, nsView.window?.firstResponder == nil {
            context.coordinator.surface?.focusTerminalSurface()
        }
    }

    static func dismantleNSView(_ nsView: VibemuxMacTerminalView, coordinator: InteractiveTerminalCoordinator) {
        nsView.onValidBoundsLaidOut = nil
        coordinator.tearDown()
    }
}
#elseif os(iOS)
private final class VibemuxIOSTerminalView: SwiftTerm.TerminalView {
    var onValidBoundsLaidOut: (() -> Void)?
    private var didNotifyValidLayout = false

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !didNotifyValidLayout, bounds.width >= 40, bounds.height >= 40 else { return }
        didNotifyValidLayout = true
        onValidBoundsLaidOut?()
    }
}

private struct SwiftTermPlatformView: UIViewRepresentable {
    let sessionId: String
    let bufferEpoch: Int
    let fullText: String
    let colorScheme: ColorScheme
    let fontSize: CGFloat
    let isFocusedPane: Bool
    let isReadOnlyWatchMode: Bool
    let onSendRaw: (String) -> Void
    let onResize: (Int, Int) -> Void

    func makeCoordinator() -> InteractiveTerminalCoordinator {
        InteractiveTerminalCoordinator(
            sessionId: sessionId,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
    }

    func makeUIView(context: Context) -> VibemuxIOSTerminalView {
        let view = VibemuxIOSTerminalView(frame: .zero)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.terminalDelegate = context.coordinator
        view.optionAsMetaKey = true
        view.isUserInteractionEnabled = !isReadOnlyWatchMode
        let adapter = SwiftTermSurfaceAdapter(terminalView: view)
        context.coordinator.surface = adapter
        let coordinator = context.coordinator
        view.onValidBoundsLaidOut = { [weak coordinator] in
            coordinator?.markLayoutReadyAndFlush()
        }
        coordinator.sync(
            sessionId: sessionId,
            epoch: bufferEpoch,
            fullText: fullText,
            colorScheme: colorScheme,
            fontSize: fontSize,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
        return view
    }

    func updateUIView(_ uiView: VibemuxIOSTerminalView, context: Context) {
        if uiView.isUserInteractionEnabled == isReadOnlyWatchMode {
            uiView.isUserInteractionEnabled = !isReadOnlyWatchMode
            if isReadOnlyWatchMode && uiView.isFirstResponder {
                _ = uiView.resignFirstResponder()
            }
        }
        context.coordinator.sync(
            sessionId: sessionId,
            epoch: bufferEpoch,
            fullText: fullText,
            colorScheme: colorScheme,
            fontSize: fontSize,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
    }

    static func dismantleUIView(_ uiView: VibemuxIOSTerminalView, coordinator: InteractiveTerminalCoordinator) {
        uiView.onValidBoundsLaidOut = nil
        coordinator.tearDown()
    }
}
#endif

// MARK: - Real GhosttyKit Metal GPU Surface Bridge (Compiled When Frameworks/GhosttyKit.xcframework Exists)

#if canImport(GhosttyKit)
@MainActor
private final class GhosttyRuntimeManager {
    static let shared = GhosttyRuntimeManager()

    private(set) var app: ghostty_app_t?
    private var config: ghostty_config_t?
    private var initialized = false

    private init() {}

    func ensureApp() -> ghostty_app_t? {
        if let app { return app }
        if !initialized {
            _ = ghostty_init(UInt(CommandLine.argc), CommandLine.unsafeArgv)
            initialized = true
        }
        guard let cfg = ghostty_config_new() else { return nil }
        ghostty_config_load_default_files(cfg)
        ghostty_config_finalize(cfg)

        var runtimeCfg = ghostty_runtime_config_s()
        runtimeCfg.userdata = Unmanaged.passUnretained(self).toOpaque()
        runtimeCfg.supports_selection_clipboard = true
        runtimeCfg.wakeup_cb = { _ in
            Task { @MainActor in
                if let app = GhosttyRuntimeManager.shared.app {
                    ghostty_app_tick(app)
                }
            }
        }
        runtimeCfg.action_cb = { _, _, _ in false }
        runtimeCfg.read_clipboard_cb = { _, _, _ in false }
        runtimeCfg.confirm_read_clipboard_cb = { _, _, _, _ in }
        runtimeCfg.write_clipboard_cb = { _, _, content, len, _ in
            guard let content, len > 0 else { return }
            let ptr = content.pointee.data
            if let ptr {
                let text = String(cString: ptr)
                Task { @MainActor in
                    PlatformClipboard.copy(text)
                }
            }
        }
        runtimeCfg.close_surface_cb = { _, _ in }

        guard let createdApp = ghostty_app_new(&runtimeCfg, cfg) else {
            ghostty_config_free(cfg)
            return nil
        }
        self.config = cfg
        self.app = createdApp
        return createdApp
    }
}

@MainActor
private final class GhosttyMetalSurfaceAdapter: TerminalSurfaceProtocol {
    var surface: ghostty_surface_t?
    var sessionId: String
    var daemonBaseURL: String
    var daemonBearerToken: String
    var onFocusRequest: (() -> Void)?

    init(sessionId: String, daemonBaseURL: String, daemonBearerToken: String) {
        self.sessionId = sessionId
        self.daemonBaseURL = daemonBaseURL
        self.daemonBearerToken = daemonBearerToken
    }

    func feedTerminalText(_ text: String) {
        // GhosttyKit spawns `vibemux attach-pty <sessionId>` directly into its own Metal PTY surface,
        // so live stream bytes arrive natively over the attached PTY; manual writes forward via ghostty_surface_text.
        guard !text.isEmpty, let surface else { return }
        text.withCString { cstr in
            ghostty_surface_text(surface, cstr, UInt(text.utf8.count))
        }
    }

    func resetTerminalSurface() {
        guard let surface else { return }
        ghostty_surface_refresh(surface)
    }

    func applyTerminalTheme(colorScheme: ColorScheme, fontSize: CGFloat) {
        guard let surface else { return }
        let scheme: ghostty_color_scheme_e = colorScheme == .dark
            ? GHOSTTY_COLOR_SCHEME_DARK
            : GHOSTTY_COLOR_SCHEME_LIGHT
        ghostty_surface_set_color_scheme(surface, scheme)
        ghostty_surface_refresh(surface)
    }

    func focusTerminalSurface() {
        if let surface {
            ghostty_surface_set_focus(surface, true)
        }
        onFocusRequest?()
    }

    func destroySurface() {
        if let surface {
            ghostty_surface_free(surface)
            self.surface = nil
        }
    }
}

#if os(macOS)
private final class GhosttyMetalHostNSView: NSView {
    var surface: ghostty_surface_t?
    var onResizeCallback: ((Int, Int) -> Void)?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer = CAMetalLayer()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var acceptsFirstResponder: Bool { true }

    override func becomeFirstResponder() -> Bool {
        if let surface { ghostty_surface_set_focus(surface, true) }
        return super.becomeFirstResponder()
    }

    override func resignFirstResponder() -> Bool {
        if let surface { ghostty_surface_set_focus(surface, false) }
        return super.resignFirstResponder()
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        syncSurfaceMetrics()
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        syncSurfaceMetrics()
    }

    func syncSurfaceMetrics() {
        guard let surface else { return }
        let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0
        if let metalLayer = layer as? CAMetalLayer {
            metalLayer.contentsScale = scale
        }
        ghostty_surface_set_content_scale(surface, scale, scale)
        let widthPx = max(1, UInt32((bounds.width * scale).rounded()))
        let heightPx = max(1, UInt32((bounds.height * scale).rounded()))
        ghostty_surface_set_size(surface, widthPx, heightPx)
        let size = ghostty_surface_size(surface)
        if size.columns >= 20, size.rows >= 5 {
            onResizeCallback?(Int(size.columns), Int(size.rows))
        }
    }

    override func keyDown(with event: NSEvent) {
        guard let surface else {
            super.keyDown(with: event)
            return
        }
        if let chars = event.characters, !chars.isEmpty {
            chars.withCString { cstr in
                ghostty_surface_text(surface, cstr, UInt(chars.utf8.count))
            }
        }
    }
}

@MainActor
private final class GhosttyMetalCoordinator {
    var sessionId: String
    var adapter: GhosttyMetalSurfaceAdapter
    weak var hostView: GhosttyMetalHostNSView?

    init(sessionId: String, daemonBaseURL: String, daemonBearerToken: String) {
        self.sessionId = sessionId
        self.adapter = GhosttyMetalSurfaceAdapter(
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken
        )
    }

    func attachSurface(
        to view: GhosttyMetalHostNSView,
        sessionId: String,
        daemonBaseURL: String,
        daemonBearerToken: String,
        colorScheme: ColorScheme,
        fontSize: CGFloat,
        onResize: @escaping (Int, Int) -> Void
    ) {
        adapter.destroySurface()
        self.sessionId = sessionId
        self.hostView = view
        view.onResizeCallback = onResize

        guard let app = GhosttyRuntimeManager.shared.ensureApp() else { return }
        var cfg = ghostty_surface_config_new()
        cfg.platform_tag = GHOSTTY_PLATFORM_MACOS
        cfg.platform = ghostty_platform_u(
            macos: ghostty_platform_macos_s(
                nsview: Unmanaged.passUnretained(view).toOpaque()
            )
        )
        cfg.userdata = Unmanaged.passUnretained(adapter).toOpaque()
        cfg.scale_factor = Double(view.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0)
        cfg.font_size = Float(fontSize)

        let command = GhosttyMetalLaunchCommand.commandLine(sessionId: sessionId)
        var envVars: [ghostty_env_var_s] = []
        let envPairs: [(String, String)] = [
            ("VIBEMUX_URL", daemonBaseURL),
            ("VIBEMUX_TOKEN", daemonBearerToken),
        ].filter { !$0.1.isEmpty }
        var cStrings: [UnsafeMutablePointer<CChar>] = []
        for (key, value) in envPairs {
            if let k = strdup(key), let v = strdup(value) {
                cStrings.append(k)
                cStrings.append(v)
                envVars.append(ghostty_env_var_s(key: k, value: v))
            }
        }
        defer {
            for ptr in cStrings { free(ptr) }
        }

        command.withCString { cmdCStr in
            cfg.command = cmdCStr
            envVars.withUnsafeMutableBufferPointer { envBuf in
                cfg.env_vars = envBuf.baseAddress
                cfg.env_var_count = envBuf.count
                if let surface = ghostty_surface_new(app, &cfg) {
                    adapter.surface = surface
                    view.surface = surface
                    adapter.onFocusRequest = { [weak view] in
                        view?.window?.makeFirstResponder(view)
                    }
                    adapter.applyTerminalTheme(colorScheme: colorScheme, fontSize: fontSize)
                    view.syncSurfaceMetrics()
                }
            }
        }
    }

    func tearDown() {
        hostView?.surface = nil
        hostView?.onResizeCallback = nil
        adapter.destroySurface()
    }
}

private struct GhosttyMetalTerminalView: NSViewRepresentable {
    let sessionId: String
    let daemonBaseURL: String
    let daemonBearerToken: String
    let colorScheme: ColorScheme
    let fontSize: CGFloat
    let isFocusedPane: Bool
    let onResize: (Int, Int) -> Void

    func makeCoordinator() -> GhosttyMetalCoordinator {
        GhosttyMetalCoordinator(
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken
        )
    }

    func makeNSView(context: Context) -> GhosttyMetalHostNSView {
        let view = GhosttyMetalHostNSView(frame: .zero)
        view.autoresizingMask = [.width, .height]
        context.coordinator.attachSurface(
            to: view,
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken,
            colorScheme: colorScheme,
            fontSize: fontSize,
            onResize: onResize
        )
        return view
    }

    func updateNSView(_ nsView: GhosttyMetalHostNSView, context: Context) {
        if context.coordinator.sessionId != sessionId {
            context.coordinator.attachSurface(
                to: nsView,
                sessionId: sessionId,
                daemonBaseURL: daemonBaseURL,
                daemonBearerToken: daemonBearerToken,
                colorScheme: colorScheme,
                fontSize: fontSize,
                onResize: onResize
            )
        } else {
            context.coordinator.adapter.applyTerminalTheme(colorScheme: colorScheme, fontSize: fontSize)
            nsView.syncSurfaceMetrics()
        }
        if isFocusedPane, nsView.window?.firstResponder == nil {
            context.coordinator.adapter.focusTerminalSurface()
        }
    }

    static func dismantleNSView(_ nsView: GhosttyMetalHostNSView, coordinator: GhosttyMetalCoordinator) {
        coordinator.tearDown()
    }
}
#elseif os(iOS)
private final class GhosttyMetalHostUIView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }

    var surface: ghostty_surface_t?
    var onResizeCallback: ((Int, Int) -> Void)?

    override var canBecomeFirstResponder: Bool { true }

    override func layoutSubviews() {
        super.layoutSubviews()
        syncSurfaceMetrics()
    }

    func syncSurfaceMetrics() {
        guard let surface else { return }
        let scale = window?.screen.scale ?? UIScreen.main.scale
        if let metalLayer = layer as? CAMetalLayer {
            metalLayer.contentsScale = scale
        }
        ghostty_surface_set_content_scale(surface, scale, scale)
        let widthPx = max(1, UInt32((bounds.width * scale).rounded()))
        let heightPx = max(1, UInt32((bounds.height * scale).rounded()))
        ghostty_surface_set_size(surface, widthPx, heightPx)
        let size = ghostty_surface_size(surface)
        if size.columns >= 20, size.rows >= 5 {
            onResizeCallback?(Int(size.columns), Int(size.rows))
        }
    }
}

@MainActor
private final class GhosttyMetalIOSCoordinator {
    var sessionId: String
    var adapter: GhosttyMetalSurfaceAdapter

    init(sessionId: String, daemonBaseURL: String, daemonBearerToken: String) {
        self.sessionId = sessionId
        self.adapter = GhosttyMetalSurfaceAdapter(
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken
        )
    }

    func attachSurface(
        to view: GhosttyMetalHostUIView,
        sessionId: String,
        daemonBaseURL: String,
        daemonBearerToken: String,
        colorScheme: ColorScheme,
        fontSize: CGFloat,
        onResize: @escaping (Int, Int) -> Void
    ) {
        adapter.destroySurface()
        self.sessionId = sessionId
        view.onResizeCallback = onResize

        guard let app = GhosttyRuntimeManager.shared.ensureApp() else { return }
        var cfg = ghostty_surface_config_new()
        cfg.platform_tag = GHOSTTY_PLATFORM_IOS
        cfg.platform = ghostty_platform_u(
            ios: ghostty_platform_ios_s(
                uiview: Unmanaged.passUnretained(view).toOpaque()
            )
        )
        cfg.userdata = Unmanaged.passUnretained(adapter).toOpaque()
        cfg.scale_factor = Double(view.window?.screen.scale ?? UIScreen.main.scale)
        cfg.font_size = Float(fontSize)

        let command = GhosttyMetalLaunchCommand.commandLine(sessionId: sessionId)
        command.withCString { cmdCStr in
            cfg.command = cmdCStr
            if let surface = ghostty_surface_new(app, &cfg) {
                adapter.surface = surface
                view.surface = surface
                adapter.onFocusRequest = { [weak view] in
                    _ = view?.becomeFirstResponder()
                }
                adapter.applyTerminalTheme(colorScheme: colorScheme, fontSize: fontSize)
                view.syncSurfaceMetrics()
            }
        }
    }

    func tearDown() {
        adapter.destroySurface()
    }
}

private struct GhosttyMetalTerminalView: UIViewRepresentable {
    let sessionId: String
    let daemonBaseURL: String
    let daemonBearerToken: String
    let colorScheme: ColorScheme
    let fontSize: CGFloat
    let isFocusedPane: Bool
    let onResize: (Int, Int) -> Void

    func makeCoordinator() -> GhosttyMetalIOSCoordinator {
        GhosttyMetalIOSCoordinator(
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken
        )
    }

    func makeUIView(context: Context) -> GhosttyMetalHostUIView {
        let view = GhosttyMetalHostUIView(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
        context.coordinator.attachSurface(
            to: view,
            sessionId: sessionId,
            daemonBaseURL: daemonBaseURL,
            daemonBearerToken: daemonBearerToken,
            colorScheme: colorScheme,
            fontSize: fontSize,
            onResize: onResize
        )
        return view
    }

    func updateUIView(_ uiView: GhosttyMetalHostUIView, context: Context) {
        if context.coordinator.sessionId != sessionId {
            context.coordinator.attachSurface(
                to: uiView,
                sessionId: sessionId,
                daemonBaseURL: daemonBaseURL,
                daemonBearerToken: daemonBearerToken,
                colorScheme: colorScheme,
                fontSize: fontSize,
                onResize: onResize
            )
        } else {
            context.coordinator.adapter.applyTerminalTheme(colorScheme: colorScheme, fontSize: fontSize)
            uiView.syncSurfaceMetrics()
        }
    }

    static func dismantleUIView(_ uiView: GhosttyMetalHostUIView, coordinator: GhosttyMetalIOSCoordinator) {
        uiView.surface = nil
        uiView.onResizeCallback = nil
        coordinator.tearDown()
    }
}
#endif
#endif

// MARK: - Public Cross-Platform Interactive VT100/XTerm Terminal View (GhosttyKit Metal + SwiftTerm Fallback)

public struct InteractiveTerminalView: View {
    public let sessionId: String
    public let bufferEpoch: Int
    public let fullText: String
    public let fontSize: CGFloat
    public let isFocusedPane: Bool
    public let isReadOnlyWatchMode: Bool
    public let hostCols: Int
    public let hostRows: Int
    public let enginePreference: TerminalEnginePreference
    public let daemonBaseURL: String
    public let daemonBearerToken: String
    public let onSendRaw: (String) -> Void
    public let onResize: (Int, Int) -> Void
    public let onRequestTakeOver: (() -> Void)?

    @Environment(\.colorScheme) private var colorScheme
    #if os(iOS)
    @State private var watchZoomScale: CGFloat = 1.0
    @State private var gestureMagnification: CGFloat = 1.0
    @State private var watchViewportSize: CGSize = .zero
    #endif

    public init(
        sessionId: String,
        bufferEpoch: Int = 0,
        fullText: String,
        fontSize: CGFloat = 13,
        isFocusedPane: Bool = true,
        isReadOnlyWatchMode: Bool = false,
        hostCols: Int = 120,
        hostRows: Int = 36,
        enginePreference: TerminalEnginePreference = .auto,
        daemonBaseURL: String = DaemonConnectionConfig.defaultLoopbackURL,
        daemonBearerToken: String = "",
        onSendRaw: @escaping (String) -> Void,
        onResize: @escaping (Int, Int) -> Void,
        onRequestTakeOver: (() -> Void)? = nil
    ) {
        self.sessionId = sessionId
        self.bufferEpoch = bufferEpoch
        self.fullText = fullText
        self.fontSize = fontSize
        self.isFocusedPane = isFocusedPane
        self.isReadOnlyWatchMode = isReadOnlyWatchMode
        self.hostCols = max(20, hostCols)
        self.hostRows = max(5, hostRows)
        self.enginePreference = enginePreference
        self.daemonBaseURL = daemonBaseURL
        self.daemonBearerToken = daemonBearerToken
        self.onSendRaw = onSendRaw
        self.onResize = onResize
        self.onRequestTakeOver = onRequestTakeOver
    }

    private var capabilities: TerminalEngineCapabilities {
        TerminalEngineCapabilities(preference: enginePreference)
    }

    private var terminalBackgroundColor: SwiftUI.Color {
        colorScheme == .dark
            ? VibemuxTheme.obsidianCanvas
            : SwiftUI.Color(red: 0.973, green: 0.978, blue: 0.988)
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(iOS)
            if isReadOnlyWatchMode {
                iosWatchModeZoomableCanvas
            } else {
                interactiveTerminalSurface
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(terminalBackgroundColor)
                iosTerminalQuickKeysBar
            }
            #else
            interactiveTerminalSurface
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(terminalBackgroundColor)
            #endif
        }
    }

    @ViewBuilder
    private var interactiveTerminalSurface: some View {
        #if canImport(GhosttyKit)
        if capabilities.usesGhosttyMetal && !isReadOnlyWatchMode {
            GhosttyMetalTerminalView(
                sessionId: sessionId,
                daemonBaseURL: daemonBaseURL,
                daemonBearerToken: daemonBearerToken,
                colorScheme: colorScheme,
                fontSize: fontSize,
                isFocusedPane: isFocusedPane,
                onResize: onResize
            )
        } else {
            SwiftTermPlatformView(
                sessionId: sessionId,
                bufferEpoch: bufferEpoch,
                fullText: fullText,
                colorScheme: colorScheme,
                fontSize: fontSize,
                isFocusedPane: isFocusedPane,
                isReadOnlyWatchMode: isReadOnlyWatchMode,
                onSendRaw: onSendRaw,
                onResize: onResize
            )
        }
        #else
        SwiftTermPlatformView(
            sessionId: sessionId,
            bufferEpoch: bufferEpoch,
            fullText: fullText,
            colorScheme: colorScheme,
            fontSize: fontSize,
            isFocusedPane: isFocusedPane,
            isReadOnlyWatchMode: isReadOnlyWatchMode,
            onSendRaw: onSendRaw,
            onResize: onResize
        )
        #endif
    }

    #if os(iOS)
    private var effectiveWatchScale: CGFloat {
        min(max(watchZoomScale * gestureMagnification, 0.55), 2.0)
    }

    private var iosWatchModeZoomableCanvas: some View {
        let baseWidth = max(CGFloat(hostCols) * fontSize * 0.62 + 24, max(watchViewportSize.width, 360))
        let baseHeight = max(CGFloat(hostRows) * fontSize * 1.38 + 24, max(watchViewportSize.height, 420))
        let scale = effectiveWatchScale
        let fitScale: CGFloat = {
            guard watchViewportSize.width > 40, baseWidth > 0 else { return 0.65 }
            return min(max(watchViewportSize.width / baseWidth, 0.55), 1.0)
        }()
        let isFitted = abs(scale - fitScale) < 0.04 && fitScale < 0.96

        return VStack(spacing: 0) {
            ZStack(alignment: .topTrailing) {
                ScrollView([.horizontal, .vertical], showsIndicators: true) {
                    SwiftTermPlatformView(
                        sessionId: sessionId,
                        bufferEpoch: bufferEpoch,
                        fullText: fullText,
                        colorScheme: colorScheme,
                        fontSize: fontSize,
                        isFocusedPane: false,
                        isReadOnlyWatchMode: true,
                        onSendRaw: { _ in },
                        onResize: { _, _ in }
                    )
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .frame(width: baseWidth, height: baseHeight)
                    .scaleEffect(scale, anchor: .topLeading)
                    .frame(
                        width: max(baseWidth * scale, watchViewportSize.width),
                        height: max(baseHeight * scale, watchViewportSize.height),
                        alignment: .topLeading
                    )
                }
                .background(terminalBackgroundColor)
                .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                    watchViewportSize = size
                }
                .simultaneousGesture(
                    MagnifyGesture()
                        .onChanged { value in
                            gestureMagnification = value.magnification
                        }
                        .onEnded { value in
                            watchZoomScale = min(max(watchZoomScale * value.magnification, 0.55), 2.0)
                            gestureMagnification = 1.0
                        }
                )

                // Compact Obsidian Fit / 100% Zoom Pill (local view-only zoom, zero PTY resize)
                HStack(spacing: 4) {
                    Button {
                        PlatformHaptics.lightImpact()
                        withAnimation(VibemuxMotion.controlSpring) {
                            watchZoomScale = isFitted ? 1.0 : fitScale
                            gestureMagnification = 1.0
                        }
                    } label: {
                        Text(isFitted ? "100%" : "Fit")
                            .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)

                    Text("\(Int((scale * 100).rounded()))%")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                        .padding(.trailing, 8)
                }
                .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
                .padding(.top, 10)
                .padding(.trailing, 12)
            }

            // Calm Watch-Mode Read-Only Footer
            HStack(spacing: 10) {
                Image(systemName: "eye")
                    .font(.system(size: 11.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                Text("Watch mode — tap Take Over to type")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let onRequestTakeOver {
                    Button {
                        PlatformHaptics.lightImpact()
                        onRequestTakeOver()
                    } label: {
                        Text("Take Over")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(colorScheme == .dark ? VibemuxTheme.obsidianCanvas : Color.white)
                            .padding(.horizontal, 11)
                            .padding(.vertical, 5)
                            .background(
                                colorScheme == .dark ? VibemuxTheme.primaryInk(for: .dark) : VibemuxTheme.obsidianSurface,
                                in: Capsule()
                            )
                    }
                    .buttonStyle(.plain)
                    .fixedSize()
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(VibemuxTheme.elevatedSurface(for: colorScheme))
            .overlay(alignment: .top) {
                Divider().opacity(0.28)
            }
        }
    }

    private var iosTerminalQuickKeysBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                quickKeyButton("ESC", raw: "\u{1B}")
                quickKeyButton("TAB", raw: "\t")
                quickKeyButton("CTRL-C", raw: "\u{03}", tint: VibemuxTheme.rose)
                quickKeyButton("CTRL-D", raw: "\u{04}")
                quickKeyButton("CTRL-Z", raw: "\u{1A}")
                quickKeyButton("↑", raw: "\u{1B}[A")
                quickKeyButton("↓", raw: "\u{1B}[B")
                quickKeyButton("←", raw: "\u{1B}[D")
                quickKeyButton("→", raw: "\u{1B}[C")
                quickKeyButton("ENTER", raw: "\r", tint: VibemuxTheme.emerald)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
        }
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) {
            Divider().opacity(0.3)
        }
    }

    private func quickKeyButton(_ title: String, raw: String, tint: SwiftUI.Color? = nil) -> some View {
        Button {
            PlatformHaptics.lightImpact()
            onSendRaw(raw)
        } label: {
            Text(title)
                .font(.system(size: 11, weight: .semibold, design: .monospaced))
                .foregroundStyle(tint ?? VibemuxTheme.primaryInk(for: colorScheme))
                .padding(.horizontal, 9)
                .padding(.vertical, 5)
                .background(
                    (tint ?? SwiftUI.Color.primary).opacity(0.10),
                    in: RoundedRectangle(cornerRadius: 7, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .fixedSize()
    }
    #endif
}
