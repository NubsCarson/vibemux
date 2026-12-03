import Foundation
import Observation
import SwiftUI

// MARK: - Window Glass Viewer Controller (Watch-First, Explicit Take Over, Honest Telemetry)

@MainActor
@Observable
public final class WindowGlassViewerController {
    public var sessions: [GlassSessionState] = []
    public var activeSession: GlassSessionState?
    public var isLoadingSessions = false
    public var isStreaming = false
    public var isMutatingControl = false
    public var isControlling = false
    public var activeControlEpoch: Int?
    public var statusError: String?
    public var showTelemetryHUD = true
    public var composerText = ""
    public var metrics = GlassLatencyMetrics()

    public let displayController = WindowGlassDisplayController()

    private var streamTask: Task<Void, Never>?
    private var autoKeyframeTask: Task<Void, Never>?
    private var nextInputSeq: UInt32 = 0
    private var lastAutoKeyframeRequestNs: UInt64 = 0
    private weak var boundStore: VibemuxStore?

    public init() {
        displayController.onDisplayTransactionCommitted = { [weak self] echoSeq, committedNs in
            guard let self else { return }
            self.metrics.recordDisplayTransactionCommitted(echoInputSeq: echoSeq, committedAtNs: committedNs)
        }
        displayController.onHeadlessFrameDecoded = { [weak self] echoSeq, decodedNs in
            guard let self else { return }
            self.metrics.recordHeadlessFrameDecoded(echoInputSeq: echoSeq, decodedAtNs: decodedNs)
        }
        displayController.onDecodeError = { [weak self] message in
            guard let self else { return }
            self.statusError = message
        }
        displayController.onDependentFrameDiscarded = { [weak self] in
            self?.metrics.recordDiscardedDependentFrame()
        }
        displayController.onKeyframeResyncCompleted = { [weak self] in
            self?.metrics.recordKeyframeResync()
        }
        displayController.onKeyframeResyncNeeded = { [weak self] in
            self?.requestAutoKeyframeIfAllowed()
        }
    }

    private func requestAutoKeyframeIfAllowed() {
        guard let session = activeSession, let store = boundStore else { return }
        let nowNs = DispatchTime.now().uptimeNanoseconds
        // Rate-limit automatic keyframe resync requests to at most once every 300ms (#252).
        guard nowNs &- lastAutoKeyframeRequestNs >= 300_000_000 else { return }
        lastAutoKeyframeRequestNs = nowNs
        autoKeyframeTask?.cancel()
        autoKeyframeTask = Task { [weak self] in
            guard !Task.isCancelled else { return }
            _ = try? await store.client.requestWindowGlassKeyframe(
                sessionId: session.sessionId,
                clientId: store.clientId
            )
            if self?.activeSession?.sessionId != session.sessionId {
                return
            }
        }
    }

    public var isWatchMode: Bool {
        !isControlling
    }

    public func bind(store: VibemuxStore) {
        boundStore = store
    }

    public func refreshSessions() async {
        guard let store = boundStore else { return }
        isLoadingSessions = true
        statusError = nil
        defer { isLoadingSessions = false }
        do {
            let list = try await store.client.fetchWindowGlassSessions(includeStopped: false)
            sessions = list
            if let current = activeSession,
               let refreshed = list.first(where: { $0.sessionId == current.sessionId })
            {
                activeSession = refreshed
                metrics.syncServerDroppedFrames(refreshed.droppedFrames)
                if refreshed.status == .stopped {
                    disconnectStream(clearSelection: false)
                }
            }
        } catch {
            statusError = error.localizedDescription
        }
    }

    /// Opens a shared session strictly in **Watch mode** (`Watching · Zero Input`).
    public func openWatchStream(for session: GlassSessionState) {
        disconnectStream(clearSelection: false)
        activeSession = session
        isControlling = false
        activeControlEpoch = nil
        statusError = nil
        metrics.reset()
        metrics.syncServerDroppedFrames(session.droppedFrames)
        startStream(sessionId: session.sessionId, role: "watch", isReconnect: false)
    }

    public func disconnectStream(clearSelection: Bool = true) {
        streamTask?.cancel()
        streamTask = nil
        autoKeyframeTask?.cancel()
        autoKeyframeTask = nil
        isStreaming = false
        isControlling = false
        activeControlEpoch = nil
        displayController.flush(removeImage: clearSelection)
        if clearSelection {
            activeSession = nil
        }
    }

    /// Explicit reconnect: NEVER silently reclaims control; resets to Watch mode and requests a fresh keyframe!
    public func reconnectAndRequestKeyframe() async {
        guard let session = activeSession, let store = boundStore else { return }
        streamTask?.cancel()
        streamTask = nil
        autoKeyframeTask?.cancel()
        autoKeyframeTask = nil
        isControlling = false
        activeControlEpoch = nil
        displayController.flush(removeImage: false)
        metrics.recordReconnect()
        statusError = nil

        startStream(sessionId: session.sessionId, role: "watch", isReconnect: true)
        _ = try? await store.client.requestWindowGlassKeyframe(
            sessionId: session.sessionId,
            clientId: store.clientId
        )
    }

    /// Explicit Take Over bound strictly to `(windowId, windowInstanceId, ownerPid)`.
    public func takeOverControl() async {
        guard let session = activeSession, let store = boundStore else { return }
        isMutatingControl = true
        statusError = nil
        defer { isMutatingControl = false }

        do {
            let resp = try await store.client.takeOverWindowGlass(
                sessionId: session.sessionId,
                clientId: store.clientId,
                label: store.clientLabel,
                expectedWindowId: session.window.windowId,
                expectedWindowInstanceId: session.window.windowInstanceId,
                expectedOwnerPid: session.window.ownerPid
            )
            guard activeSession?.sessionId == session.sessionId else { return }
            activeSession = resp.session
            activeControlEpoch = resp.controlEpoch
            isControlling = true
            // Keep the already-live stream open across Take Over so we never trigger a disconnect-release
            // race or a mid-stream keyframe glitch; only start streaming if not currently connected.
            if !isStreaming || streamTask == nil {
                startStream(sessionId: session.sessionId, role: "control", isReconnect: false)
            }
            PlatformHaptics.success()
        } catch {
            guard activeSession?.sessionId == session.sessionId else { return }
            isControlling = false
            activeControlEpoch = nil
            if let clientErr = error as? DaemonClientError, clientErr.errorCode == "INSUFFICIENT_SCOPE" {
                statusError = "This device grant is Watch-only (glass:watch). Approve glass:control on Mac to enable Take Over."
            } else if let clientErr = error as? DaemonClientError, clientErr.errorCode == "ACCESSIBILITY_REQUIRED" {
                statusError = "Watch Mode · Grant Accessibility in System Settings on Mac for interactive control."
            } else {
                statusError = error.localizedDescription
            }
            PlatformHaptics.warning()
        }
    }

    public func releaseControl() async {
        guard let session = activeSession, let store = boundStore else { return }
        isMutatingControl = true
        defer { isMutatingControl = false }
        let epoch = activeControlEpoch
        isControlling = false
        activeControlEpoch = nil

        do {
            let resp = try await store.client.releaseWindowGlassControl(
                sessionId: session.sessionId,
                clientId: store.clientId,
                controlEpoch: epoch
            )
            guard activeSession?.sessionId == session.sessionId else { return }
            activeSession = resp.session
            if !isStreaming || streamTask == nil {
                startStream(sessionId: session.sessionId, role: "watch", isReconnect: false)
            }
            PlatformHaptics.lightImpact()
        } catch {
            guard activeSession?.sessionId == session.sessionId else { return }
            statusError = error.localizedDescription
        }
    }

    public func stopActiveSession() async {
        guard let session = activeSession, let store = boundStore else { return }
        isMutatingControl = true
        defer { isMutatingControl = false }
        do {
            _ = try await store.client.stopWindowGlassSession(
                sessionId: session.sessionId,
                clientId: store.clientId,
                reason: .controllerStopped
            )
            disconnectStream(clearSelection: true)
            await refreshSessions()
        } catch {
            statusError = error.localizedDescription
        }
    }

    public func sendInput(_ event: GlassInputEvent) async {
        guard isControlling,
              let epoch = activeControlEpoch,
              let session = activeSession,
              let store = boundStore
        else { return }

        nextInputSeq &+= 1
        let seq = nextInputSeq
        let sentNs = DispatchTime.now().uptimeNanoseconds
        metrics.recordInputSent(inputSeq: seq, nowNs: sentNs)

        do {
            _ = try await store.client.sendWindowGlassInput(
                sessionId: session.sessionId,
                clientId: store.clientId,
                controlEpoch: epoch,
                expectedWindowId: session.window.windowId,
                expectedWindowInstanceId: session.window.windowInstanceId,
                expectedOwnerPid: session.window.ownerPid,
                inputSeq: Int(seq),
                clientSentMs: Date().timeIntervalSince1970 * 1000.0,
                event: event
            )
            statusError = nil
        } catch {
            if let clientErr = error as? DaemonClientError,
               clientErr.httpStatus == 409 || clientErr.httpStatus == 403 || clientErr.httpStatus == 401
            {
                // Fail-closed: drop straight back to Watch mode on any safety / epoch / scope denial.
                isControlling = false
                activeControlEpoch = nil
            }
            statusError = error.localizedDescription
            PlatformHaptics.warning()
        }
    }

    public func sendComposerText() async {
        let trimmed = composerText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        composerText = ""
        await sendInput(.text(trimmed))
    }

    private func startStream(sessionId: String, role: String, isReconnect: Bool) {
        guard let store = boundStore else { return }
        streamTask?.cancel()
        displayController.flush(removeImage: false)
        isStreaming = true

        streamTask = Task { [weak self] in
            let stream = await store.client.windowGlassFrameStream(
                sessionId: sessionId,
                clientId: store.clientId,
                role: role
            )
            do {
                for try await packet in stream {
                    guard let self, !Task.isCancelled else { break }
                    self.metrics.recordFrameReceived(header: packet.header)
                    _ = self.displayController.enqueue(packet: packet)
                    if self.isControlling,
                       let activeEpoch = self.activeControlEpoch,
                       packet.header.controlEpoch > 0,
                       Int(packet.header.controlEpoch) != activeEpoch
                    {
                        self.isControlling = false
                        self.activeControlEpoch = nil
                    }
                }
                guard let self, !Task.isCancelled else { return }
                self.isStreaming = false
                if self.isControlling {
                    // NEVER silently keep or reclaim control across disconnect!
                    self.isControlling = false
                    self.activeControlEpoch = nil
                }
            } catch {
                guard let self, !Task.isCancelled else { return }
                self.isStreaming = false
                self.isControlling = false
                self.activeControlEpoch = nil
                if !isReconnect {
                    self.statusError = "Stream ended: \(error.localizedDescription)"
                }
            }
        }
    }
}

// MARK: - Cross-Platform Obsidian Liquid Glass Window Glass Viewer

public struct WindowGlassViewerView: View {
    @Bindable var store: VibemuxStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    @State private var viewer = WindowGlassViewerController()
    @State private var zoomScale: CGFloat = 1.0
    @State private var committedZoomScale: CGFloat = 1.0
    @State private var panOffset: CGSize = .zero
    @State private var committedPanOffset: CGSize = .zero

    public init(store: VibemuxStore) {
        self.store = store
    }

    public var body: some View {
        VStack(spacing: 0) {
            #if os(macOS)
            macHeaderBar
            Divider().overlay(VibemuxTheme.hairline(for: colorScheme))
            #endif

            if let session = viewer.activeSession {
                liveViewport(session: session)
            } else {
                sessionPickerView
            }
        }
        .background(VibemuxTheme.obsidianCanvas)
        #if os(macOS)
        .frame(minWidth: 720, minHeight: 540)
        #else
        .navigationTitle(viewer.activeSession?.window.title ?? "Window Glass")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                if viewer.activeSession != nil {
                    Button {
                        viewer.disconnectStream(clearSelection: true)
                    } label: {
                        Label("Sessions", systemImage: "chevron.left")
                    }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Done") {
                    viewer.disconnectStream(clearSelection: true)
                    dismiss()
                }
            }
        }
        #endif
        .task {
            viewer.bind(store: store)
            await viewer.refreshSessions()
        }
        .onDisappear {
            viewer.disconnectStream(clearSelection: true)
        }
    }

    #if os(macOS)
    private var macHeaderBar: some View {
        HStack(spacing: 10) {
            if viewer.activeSession != nil {
                VibemuxGlassButton("Sessions", systemImage: "chevron.left", compact: true) {
                    viewer.disconnectStream(clearSelection: true)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(viewer.activeSession?.window.title ?? "Window Glass")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Text("Single-window stream · Watch-first")
                    .font(.system(size: 11))
                    .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
            }
            Spacer()
            VibemuxGlassIconButton(
                systemImage: "xmark",
                size: 24,
                iconSize: 9.5,
                accessibilityLabel: "Close Window Glass"
            ) {
                viewer.disconnectStream(clearSelection: true)
                dismiss()
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(VibemuxTheme.elevatedSurface(for: colorScheme))
    }
    #endif

    // MARK: - Active Shared Sessions Picker

    private var sessionPickerView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("SHARED WINDOWS")
                        .font(.system(size: 10.5, weight: .semibold))
                        .tracking(0.6)
                        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                    Spacer()
                    if viewer.isLoadingSessions {
                        ProgressView().controlSize(.mini)
                    } else {
                        VibemuxGlassButton("Refresh", systemImage: "arrow.clockwise", compact: true) {
                            Task { await viewer.refreshSessions() }
                        }
                    }
                }

                if let err = viewer.statusError {
                    Text(err)
                        .font(.system(size: 12))
                        .foregroundStyle(VibemuxTheme.rose)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(VibemuxTheme.rose.opacity(0.10), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }

                if viewer.sessions.isEmpty && !viewer.isLoadingSessions {
                    VibemuxGlassCard(cornerRadius: 16, padding: 28, useGlass: true) {
                        VStack(spacing: 12) {
                            Image(systemName: "macwindow.on.rectangle")
                                .font(.system(size: 26, weight: .light))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .frame(width: 54, height: 54)
                                .vibemuxGlassCircle(interactive: false)
                            Text("No Active Window Glass Sessions")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            Text("Open Window Glass on your Mac to share a live window or start an interactive sandbox session.")
                                .font(.system(size: 12.5))
                                .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 12)
                        }
                        .padding(.vertical, 16)
                        .frame(maxWidth: .infinity)
                    }
                } else {
                    VStack(spacing: 10) {
                        ForEach(viewer.sessions) { session in
                            Button {
                                PlatformHaptics.lightImpact()
                                resetViewportTransform()
                                viewer.openWatchStream(for: session)
                            } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .fill(VibemuxTheme.hoverSurface(for: colorScheme))
                                            .frame(width: 38, height: 38)
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .strokeBorder(VibemuxTheme.hairline(for: colorScheme), lineWidth: 0.75)
                                            .frame(width: 38, height: 38)
                                        Image(systemName: "macwindow")
                                            .font(.system(size: 16, weight: .medium))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                    }

                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(session.window.title)
                                            .font(.system(size: 13.5, weight: .semibold))
                                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                                            .lineLimit(1)
                                        Text("\(session.window.sourceKind.displayName) · \(session.window.widthPx)×\(session.window.heightPx) · \(session.codec.displayName) · \(session.isWatchOnlyDueToAccessibility ? "Watch Mode" : session.status.displayName) · F#\(session.frameSeq)")
                                            .font(.system(size: 11, design: .monospaced))
                                            .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
                                            .lineLimit(1)
                                    }

                                    Spacer()

                                    VibemuxGlassBadge("Watch", monospaced: false)
                                }
                                .padding(12)
                                .vibemuxSmokedGlassSurface(cornerRadius: 14, colorScheme: colorScheme, interactive: true)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(16)
        }
        .accessibilityIdentifier("glass.sessionList")
    }

    // MARK: - Live AVSampleBufferDisplayLayer Viewport + Watch/Take Over Controls + Telemetry HUD

    private func liveViewport(session: GlassSessionState) -> some View {
        ZStack(alignment: .top) {
            GeometryReader { geo in
                let aspect = CGFloat(max(1, session.window.widthPx)) / CGFloat(max(1, session.window.heightPx))
                let fitted = aspectFittedRect(container: geo.size, aspect: aspect)

                ZStack {
                    VibemuxTheme.obsidianCanvas.ignoresSafeArea()

                    WindowGlassDisplayView(controller: viewer.displayController)
                        .frame(width: fitted.width, height: fitted.height)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10, style: .continuous)
                                .strokeBorder(
                                    viewer.isControlling
                                        ? VibemuxTheme.emerald.opacity(0.55)
                                        : VibemuxTheme.hairline(for: colorScheme),
                                    lineWidth: viewer.isControlling ? 1.5 : 1.0
                                )
                        )
                        .contentShape(Rectangle())
                        .onTapGesture { location in
                            guard viewer.isControlling else { return }
                            let xNorm = Double(location.x / max(1, fitted.width))
                            let yNorm = Double(location.y / max(1, fitted.height))
                            PlatformHaptics.lightImpact()
                            Task { await viewer.sendInput(.click(xNorm: xNorm, yNorm: yNorm)) }
                        }
                        .scaleEffect(zoomScale)
                        .offset(panOffset)
                        .gesture(viewportGestures)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }

            // Top Floating Watch / Control Chrome + Telemetry HUD
            VStack(spacing: 8) {
                topStatusAndControlBar(session: session)

                if session.isWatchOnlyDueToAccessibility {
                    HStack(spacing: 7) {
                        Image(systemName: "eye.fill")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(VibemuxTheme.amber)
                        Text("Watch Mode · Grant Accessibility in System Settings on Mac for interactive control.")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(VibemuxTheme.amber.opacity(0.15), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(VibemuxTheme.amber.opacity(0.35), lineWidth: 1)
                    )
                    .accessibilityIdentifier("glass.accessibilityWatchOnlyBanner")
                }

                if viewer.showTelemetryHUD {
                    telemetryHudCard(session: session)
                }

                if let err = viewer.statusError {
                    Text(err)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(VibemuxTheme.rose)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme)
                }
            }
            .padding(.top, 10)
            .padding(.horizontal, 12)

            // Bottom Floating Native Obsidian Liquid Glass Composer Pill (Active Only in Controlled Mode)
            if viewer.isControlling {
                VStack {
                    Spacer()
                    floatingComposerPill
                        .padding(.horizontal, 12)
                        .padding(.bottom, 12)
                }
            }
        }
    }

    private func topStatusAndControlBar(session: GlassSessionState) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Circle()
                    .fill(viewer.isControlling ? VibemuxTheme.emerald : VibemuxTheme.slate)
                    .frame(width: 7, height: 7)
                Text(
                    viewer.isControlling
                        ? "Controlling · Epoch #\(viewer.activeControlEpoch ?? session.epoch)"
                        : "Watch Mode"
                )
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .vibemuxSmokedGlassCapsule(colorScheme: colorScheme)
            .accessibilityIdentifier("glass.watchBadge")

            Spacer(minLength: 4)

            LiquidGlassGroup(spacing: 6) {
                HStack(spacing: 6) {
                    if zoomScale != 1.0 || panOffset != .zero {
                        VibemuxGlassButton(String(format: "%.1fx", zoomScale), compact: true) {
                            withAnimation(VibemuxMotion.controlSpring) {
                                resetViewportTransform()
                            }
                        }
                    }

                    VibemuxGlassIconButton(
                        systemImage: "waveform.path.ecg",
                        size: 28,
                        iconSize: 12,
                        tint: viewer.showTelemetryHUD ? VibemuxTheme.primaryInk(for: colorScheme) : nil,
                        accessibilityLabel: "Toggle Telemetry HUD"
                    ) {
                        withAnimation(VibemuxMotion.controlSpring) {
                            viewer.showTelemetryHUD.toggle()
                        }
                    }
                    .help("Toggle Telemetry HUD")

                    VibemuxGlassIconButton(
                        systemImage: "arrow.clockwise",
                        size: 28,
                        iconSize: 11.5,
                        accessibilityLabel: "Reconnect and Request Keyframe"
                    ) {
                        Task { await viewer.reconnectAndRequestKeyframe() }
                    }
                    .help("Reconnect & Request Keyframe (stays in Watch Mode)")
                    .accessibilityIdentifier("glass.reconnectButton")

                    if viewer.isControlling {
                        VibemuxGlassButton("Release", compact: true) {
                            Task { await viewer.releaseControl() }
                        }
                        .disabled(viewer.isMutatingControl)
                        .accessibilityIdentifier("glass.releaseButton")

                        VibemuxGlassIconButton(
                            systemImage: "stop.fill",
                            size: 28,
                            iconSize: 10.5,
                            tint: VibemuxTheme.rose,
                            accessibilityLabel: "Stop Sharing"
                        ) {
                            Task { await viewer.stopActiveSession() }
                        }
                        .disabled(viewer.isMutatingControl)
                        .accessibilityIdentifier("glass.stopButton")
                    } else {
                        VibemuxGlassButton(
                            "Take Over",
                            systemImage: "hand.tap.fill",
                            prominent: true,
                            compact: true
                        ) {
                            Task { await viewer.takeOverControl() }
                        }
                        .disabled(viewer.isMutatingControl)
                        .accessibilityIdentifier("glass.takeOverButton")
                    }
                }
            }
        }
    }

    private func telemetryHudCard(session: GlassSessionState) -> some View {
        let p50Text = viewer.metrics.displayTransactionAckP50Ms.map { String(format: "%.1fms", $0) } ?? "—"
        let p95Text = viewer.metrics.displayTransactionAckP95Ms.map { String(format: "%.1fms", $0) } ?? "—"

        return VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 10) {
                Text("Encode (sub-stage): \(String(format: "%.1fms", viewer.metrics.encodeMs))")
                Text("Transport (sub-stage): \(String(format: "%.1fms", viewer.metrics.transportMs))")
                Spacer(minLength: 4)
                Text("\(session.codec.displayName) · \(String(format: "%.0f", viewer.metrics.fps)) fps")
            }
            .lineLimit(1)
            .minimumScaleFactor(0.75)

            HStack(spacing: 10) {
                Text("Display Tx Ack: p50 \(p50Text) / p95 \(p95Text) (\(viewer.metrics.displayTransactionSampleCount) samples)")
                    .foregroundStyle(VibemuxTheme.primaryInk(for: colorScheme))
                Spacer(minLength: 4)
                Text("Drop \(viewer.metrics.droppedFrames) · Disc \(viewer.metrics.discardedDependentFrames) · Resync \(viewer.metrics.resyncCount) · Reconn \(viewer.metrics.reconnectCount)")
                    .foregroundStyle(
                        (viewer.metrics.droppedFrames > 0 || viewer.metrics.discardedDependentFrames > 0)
                            ? VibemuxTheme.amber
                            : VibemuxTheme.secondaryInk(for: colorScheme)
                    )
            }
            .lineLimit(1)
            .minimumScaleFactor(0.75)
        }
        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
        .foregroundStyle(VibemuxTheme.secondaryInk(for: colorScheme))
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .vibemuxSmokedGlassSurface(cornerRadius: 12, colorScheme: colorScheme)
        .accessibilityIdentifier("glass.latencyHud")
    }

    private var floatingComposerPill: some View {
        let isComposerEmpty = viewer.composerText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return HStack(spacing: 8) {
            Button {
                Task { await viewer.sendInput(.scroll(xNorm: 0.5, yNorm: 0.5, deltaX: 0, deltaY: -120)) }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 11.5, weight: .semibold))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)

            Button {
                Task { await viewer.sendInput(.scroll(xNorm: 0.5, yNorm: 0.5, deltaX: 0, deltaY: 120)) }
            } label: {
                Image(systemName: "arrow.down")
                    .font(.system(size: 11.5, weight: .semibold))
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)

            TextField("Send text to controlled window…", text: $viewer.composerText)
                .textFieldStyle(.plain)
                .font(.system(size: 13, design: .monospaced))
                #if os(iOS)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                #endif
                .onSubmit {
                    Task { await viewer.sendComposerText() }
                }
                .accessibilityIdentifier("glass.composerInput")

            Button {
                Task { await viewer.sendComposerText() }
            } label: {
                Image(systemName: "arrow.up.circle.fill")
                    .font(.system(size: 20))
                    .foregroundStyle(isComposerEmpty ? VibemuxTheme.slate : VibemuxTheme.emerald)
            }
            .buttonStyle(.plain)
            .disabled(isComposerEmpty)
            .accessibilityIdentifier("glass.composerSend")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .vibemuxSmokedGlassCapsule(colorScheme: colorScheme, interactive: true)
    }

    private var viewportGestures: some Gesture {
        let magnify = MagnifyGesture()
            .onChanged { value in
                let raw = committedZoomScale * value.magnification
                zoomScale = min(max(raw, 0.75), 3.0)
            }
            .onEnded { _ in
                committedZoomScale = zoomScale
            }

        let drag = DragGesture(minimumDistance: 12)
            .onChanged { value in
                if zoomScale > 1.01 || viewer.isWatchMode {
                    panOffset = CGSize(
                        width: committedPanOffset.width + value.translation.width,
                        height: committedPanOffset.height + value.translation.height
                    )
                }
            }
            .onEnded { value in
                if zoomScale > 1.01 || viewer.isWatchMode {
                    committedPanOffset = panOffset
                } else if viewer.isControlling {
                    let dy = Double(-value.translation.height)
                    if abs(dy) >= 12 {
                        Task { await viewer.sendInput(.scroll(xNorm: 0.5, yNorm: 0.5, deltaX: 0, deltaY: dy)) }
                    }
                }
            }

        return SimultaneousGesture(magnify, drag)
    }

    private func resetViewportTransform() {
        zoomScale = 1.0
        committedZoomScale = 1.0
        panOffset = .zero
        committedPanOffset = .zero
    }

    private func aspectFittedRect(container: CGSize, aspect: CGFloat) -> CGSize {
        guard container.width > 0, container.height > 0 else { return .zero }
        let containerAspect = container.width / container.height
        if containerAspect > aspect {
            let h = container.height
            return CGSize(width: h * aspect, height: h)
        } else {
            let w = container.width
            return CGSize(width: w, height: w / aspect)
        }
    }
}
