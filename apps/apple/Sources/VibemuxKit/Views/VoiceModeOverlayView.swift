import SwiftUI

public struct VoiceModeOverlayView: View {
    @Bindable var voice: VoiceModeController
    public let session: SessionRecord
    public let selectedRoute: ComposerRoute
    public let isComposerFocused: Bool

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var showVoicePicker = false
    @State private var isVoicePillHovered = false
    @State private var hoveredVoiceId: String?

    private static let barCount = 24

    public init(
        voice: VoiceModeController,
        session: SessionRecord,
        selectedRoute: ComposerRoute,
        isComposerFocused: Bool = false
    ) {
        self.voice = voice
        self.session = session
        self.selectedRoute = selectedRoute
        self.isComposerFocused = isComposerFocused
    }

    private var isCompactWidth: Bool {
        #if os(iOS)
        horizontalSizeClass == .compact
        #else
        false
        #endif
    }

    private var primaryInk: Color {
        colorScheme == .dark ? Color.white.opacity(0.94) : Color.primary
    }

    private var secondaryInk: Color {
        colorScheme == .dark ? Color.white.opacity(0.70) : Color.primary.opacity(0.68)
    }

    private var tertiaryInk: Color {
        colorScheme == .dark ? Color.white.opacity(0.46) : Color.primary.opacity(0.45)
    }

    private var pillFill: Color {
        colorScheme == .dark ? Color.white.opacity(0.075) : Color.black.opacity(0.05)
    }

    private var pillBorder: Color {
        colorScheme == .dark ? Color.white.opacity(0.14) : Color.black.opacity(0.09)
    }

    private var accentPrimary: Color {
        switch voice.state {
        case .listening:
            VibemuxTheme.emerald
        case .transcribing, .waitingForAgent:
            VibemuxTheme.indigo
        case .speaking:
            VibemuxTheme.violet
        case .error:
            VibemuxTheme.rose
        case .idle:
            VibemuxTheme.cyan
        }
    }

    private var accentSecondary: Color {
        switch voice.state {
        case .listening:
            VibemuxTheme.cyan
        case .transcribing, .waitingForAgent:
            VibemuxTheme.workingBlue
        case .speaking:
            VibemuxTheme.emerald
        case .error:
            VibemuxTheme.amber
        case .idle:
            VibemuxTheme.workingBlue
        }
    }

    private var routeLabel: String {
        selectedRoute.label(defaultHarness: session.harness)
    }

    public var body: some View {
        let cardShape = RoundedRectangle(cornerRadius: 22, style: .continuous)

        VStack(alignment: .leading, spacing: 0) {
            studioMainRow
                .padding(.horizontal, isCompactWidth ? 12 : 16)
                .padding(.top, 13)
                .padding(.bottom, 12)

            Rectangle()
                .fill(colorScheme == .dark ? Color.white.opacity(0.09) : Color.black.opacity(0.08))
                .frame(height: 0.75)
                .padding(.horizontal, isCompactWidth ? 12 : 16)

            studioControlStrip
                .padding(.horizontal, isCompactWidth ? 10 : 14)
                .padding(.vertical, 9)
        }
        .background {
            ZStack {
                cardShape
                    .fill(
                        colorScheme == .dark
                            ? Color(red: 0.088, green: 0.098, blue: 0.132).opacity(0.92)
                            : Color.white.opacity(0.92)
                    )

                // Subtle Apple-style ambient luminance radiating from the live audio orb
                cardShape
                    .fill(
                        RadialGradient(
                            colors: [
                                accentPrimary.opacity(voice.state.isBusy ? (colorScheme == .dark ? 0.16 : 0.12) : 0.06),
                                accentSecondary.opacity(voice.state.isBusy ? 0.06 : 0.02),
                                .clear,
                            ],
                            center: UnitPoint(x: 0.08, y: 0.34),
                            startRadius: 8,
                            endRadius: 320
                        )
                    )

                // Top specular glass sheen
                cardShape
                    .fill(
                        LinearGradient(
                            colors: [
                                Color.white.opacity(colorScheme == .dark ? 0.06 : 0.45),
                                .clear,
                            ],
                            startPoint: .top,
                            endPoint: UnitPoint(x: 0.5, y: 0.35)
                        )
                    )
            }
        }
        .clipShape(cardShape)
        .overlay(
            cardShape
                .strokeBorder(
                    LinearGradient(
                        colors: [
                            Color.white.opacity(colorScheme == .dark ? 0.24 : 0.85),
                            accentPrimary.opacity(voice.state.isBusy ? 0.42 : 0.18),
                            Color.white.opacity(colorScheme == .dark ? 0.07 : 0.12),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 0.95
                )
                .allowsHitTesting(false)
        )
        .shadow(color: .black.opacity(colorScheme == .dark ? 0.48 : 0.14), radius: 28, y: 12)
        .shadow(color: accentPrimary.opacity(voice.state.isBusy ? 0.18 : 0.04), radius: 20, y: 4)
        #if os(macOS)
        .onExitCommand {
            voice.cancel()
        }
        #endif
    }

    // MARK: - Top Studio Row (Orb + Live Reactive Waveform + Transcript + Primary Action)

    private var studioMainRow: some View {
        HStack(alignment: .center, spacing: isCompactWidth ? 10 : 14) {
            reactiveAudioOrb

            VStack(alignment: .leading, spacing: 6) {
                statusHeaderRow
                waveformBarView
                captionOrErrorRow
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            HStack(spacing: 7) {
                primaryActionPill
                dismissButton
            }
        }
    }

    private var reactiveAudioOrb: some View {
        let level = CGFloat(voice.activeAudioLevel)
        let haloScale: CGFloat = voice.state.isBusy ? (1.04 + level * 0.34) : 0.96
        let haloOpacity: Double = voice.state.isBusy ? (0.30 + Double(level) * 0.34) : 0.10

        return Button {
            voice.primaryActionTapped()
        } label: {
            ZStack {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                accentPrimary.opacity(haloOpacity),
                                accentSecondary.opacity(haloOpacity * 0.45),
                                .clear,
                            ],
                            center: .center,
                            startRadius: 6,
                            endRadius: 29
                        )
                    )
                    .frame(width: 54, height: 54)
                    .scaleEffect(haloScale)
                    .animation(.interpolatingSpring(stiffness: 220, damping: 18), value: voice.activeAudioLevel)

                Circle()
                    .fill(
                        LinearGradient(
                            colors: [
                                accentPrimary.opacity(colorScheme == .dark ? 0.42 : 0.28),
                                accentSecondary.opacity(colorScheme == .dark ? 0.22 : 0.15),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 44, height: 44)
                    .overlay(
                        Circle()
                            .strokeBorder(
                                LinearGradient(
                                    colors: [
                                        Color.white.opacity(colorScheme == .dark ? 0.46 : 0.85),
                                        accentPrimary.opacity(0.45),
                                    ],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                ),
                                lineWidth: 1.0
                            )
                    )
                    .shadow(color: accentPrimary.opacity(voice.state.isBusy ? 0.35 : 0.10), radius: 10, y: 2)

                orbSymbol
            }
            .frame(width: 48, height: 48)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .help(orbTooltip)
    }

    @ViewBuilder
    private var orbSymbol: some View {
        switch voice.state {
        case .listening:
            Image(systemName: "waveform")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(colorScheme == .dark ? Color.white : accentPrimary)
        case .transcribing:
            ProgressView()
                .controlSize(.small)
                .tint(colorScheme == .dark ? .white : accentPrimary)
        case .waitingForAgent:
            Image(systemName: "sparkles")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(colorScheme == .dark ? Color.white : accentPrimary)
        case .speaking:
            Image(systemName: "speaker.wave.2.fill")
                .font(.system(size: 15.5, weight: .semibold))
                .foregroundStyle(colorScheme == .dark ? Color.white : accentPrimary)
        case .error:
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 15.5, weight: .semibold))
                .foregroundStyle(VibemuxTheme.rose)
        case .idle:
            Image(systemName: "mic.fill")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.94) : accentPrimary)
        }
    }

    private var orbTooltip: String {
        switch voice.state {
        case .idle, .error: "Start Listening"
        case .listening: "Stop & Send"
        case .speaking: "Interrupt & Listen"
        case .transcribing, .waitingForAgent: "Cancel"
        }
    }

    private var statusHeaderRow: some View {
        HStack(spacing: 7) {
            Circle()
                .fill(accentPrimary)
                .frame(width: 6.5, height: 6.5)
                .shadow(color: accentPrimary.opacity(0.75), radius: 4)

            Text(statusHeadline)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(primaryInk)
                .lineLimit(1)
                .truncationMode(.tail)

            if let badgeText = statusTelemetryBadge {
                Text(badgeText)
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(accentSecondary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(accentSecondary.opacity(colorScheme == .dark ? 0.18 : 0.12), in: Capsule())
                    .overlay(
                        Capsule()
                            .strokeBorder(accentSecondary.opacity(0.28), lineWidth: 0.6)
                            .allowsHitTesting(false)
                    )
                    .lineLimit(1)
                    .fixedSize()
            }

            if voice.isLoadingHealth {
                ProgressView()
                    .controlSize(.mini)
            }
        }
    }

    private var statusHeadline: String {
        switch voice.state {
        case .idle:
            if voice.health?.available == true {
                return "Bluebox Voice Ready"
            }
            return "Voice Mode"
        case .listening:
            return "Listening…"
        case .transcribing:
            let engine = VoiceModeController.friendlyModelLabel(
                for: voice.lastSttEngine ?? voice.health?.defaultSttModel ?? "phonon-2"
            )
            return "Transcribing (\(engine))…"
        case .waitingForAgent:
            return "Thinking (\(routeLabel))…"
        case .speaking:
            let engine = VoiceModeController.friendlyModelLabel(
                for: voice.lastTtsEngine ?? voice.selectedTtsModel
            )
            if let ms = voice.lastTtsLatencyMs, ms > 0 {
                return "Speaking (\(engine)) · \(Int(ms.rounded()))ms"
            }
            return "Speaking (\(engine))"
        case .error:
            return voice.micPermissionDenied ? "Microphone Access Needed" : "Voice Mode Offline"
        }
    }

    private var statusTelemetryBadge: String? {
        switch voice.state {
        case .listening:
            return voice.handsFreeLoop ? "Auto-Send" : "Tap Send"
        case .transcribing:
            return "16 kHz WAV"
        case .waitingForAgent:
            return voice.autoSpeakReplies ? "Auto-Speak" : nil
        case .speaking:
            return voice.selectedVoiceDisplayName
        case .idle:
            if let ms = voice.lastSttLatencyMs, ms > 0 {
                return "STT \(Int(ms.rounded()))ms"
            }
            return voice.health?.available == true ? "Bluebox Live" : nil
        case .error:
            return nil
        }
    }

    // MARK: - 24-Bar Reactive Liquid Glass Waveform

    private var waveformBarView: some View {
        let isThinking = voice.state.isTranscribing || voice.state.isWaitingForAgent
        return TimelineView(.animation(minimumInterval: 0.08, paused: !isThinking)) { timeline in
            let phase = timeline.date.timeIntervalSinceReferenceDate * 4.2
            HStack(alignment: .center, spacing: isCompactWidth ? 2.5 : 3.5) {
                ForEach(0 ..< Self.barCount, id: \.self) { index in
                    let height = barHeight(for: index, isThinking: isThinking, phase: phase)
                    Capsule(style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [accentPrimary, accentSecondary],
                                startPoint: .bottom,
                                endPoint: .top
                            )
                        )
                        .opacity(voice.state == .idle ? 0.38 : 0.94)
                        .frame(width: isCompactWidth ? 2.5 : 3.2, height: height)
                }
            }
            .frame(height: 26, alignment: .center)
            .animation(.interpolatingSpring(stiffness: 260, damping: 22), value: voice.waveformLevels)
        }
    }

    private func barHeight(for index: Int, isThinking: Bool, phase: Double) -> CGFloat {
        let normX = Double(index) / Double(max(1, Self.barCount - 1))
        let centerWeight = 0.48 + 0.52 * sin(normX * .pi)

        if isThinking {
            let wave = 0.25 + 0.58 * (0.5 + 0.5 * sin(phase + Double(index) * 0.42))
            return max(4.5, min(26, CGFloat(wave * centerWeight) * 24))
        }

        if voice.state == .idle {
            let resting = 0.18 + 0.18 * sin(normX * .pi)
            return max(4.5, CGFloat(resting) * 20)
        }

        if case .error = voice.state {
            return 4.5
        }

        let source = voice.waveformLevels
        guard !source.isEmpty else { return 5 }
        let sampleIndex = min(source.count - 1, max(0, index * source.count / Self.barCount))
        let rawLevel = Double(source[sampleIndex])
        let shaped = pow(max(0.05, rawLevel), 0.78) * centerWeight
        return max(4.5, min(26, CGFloat(shaped) * 25 + 3.5))
    }

    // MARK: - Live Transcript / Spoken Reply / Error Action

    @ViewBuilder
    private var captionOrErrorRow: some View {
        if case .error(let message) = voice.state {
            VStack(alignment: .leading, spacing: 6) {
                Text(message)
                    .font(.system(size: 11.5))
                    .foregroundStyle(VibemuxTheme.rose.opacity(colorScheme == .dark ? 0.96 : 0.90))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)

                HStack(spacing: 8) {
                    if voice.micPermissionDenied {
                        Button {
                            voice.openMicrophoneSettings()
                        } label: {
                            Label("Open Mic Settings", systemImage: "gearshape.fill")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 4.5)
                                .background(VibemuxTheme.workingBlue, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }

                    Button {
                        Task { _ = await voice.refreshHealth() }
                    } label: {
                        Label("Retry", systemImage: "arrow.clockwise")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(primaryInk)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4.5)
                            .background(pillFill, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        } else if voice.state.isSpeaking && !voice.lastSpokenReply.isEmpty {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Image(systemName: "speaker.wave.1.fill")
                    .font(.system(size: 10))
                    .foregroundStyle(VibemuxTheme.violet)
                Text(voice.lastSpokenReply)
                    .font(.system(size: 12))
                    .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.88) : Color.primary.opacity(0.86))
                    .lineLimit(2)
                    .truncationMode(.tail)
            }
        } else if !voice.transcript.isEmpty {
            Text("“\(voice.transcript)”")
                .font(.system(size: 12, weight: .regular))
                .foregroundStyle(colorScheme == .dark ? Color.white.opacity(0.90) : Color.primary.opacity(0.88))
                .lineLimit(2)
                .truncationMode(.tail)
        } else {
            Text(idleOrActiveHint)
                .font(.system(size: 11.5))
                .foregroundStyle(secondaryInk)
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }

    private var idleOrActiveHint: String {
        switch voice.state {
        case .listening:
            return voice.handsFreeLoop
                ? "Speak naturally — pauses send to \(routeLabel) automatically"
                : "Speak naturally, then tap Send"
        case .transcribing:
            return "Decoding 16 kHz audio via local Bluebox relay…"
        case .waitingForAgent:
            return voice.autoSpeakReplies
                ? "Will read \(routeLabel)’s reply aloud automatically"
                : "Prompt sent to \(routeLabel)"
        case .speaking:
            return "Tap Interrupt or Space to barge in"
        case .idle:
            return "Tap Listen to speak directly with \(routeLabel)"
        case .error:
            return ""
        }
    }

    // MARK: - Primary Action Pill & Dismiss

    @ViewBuilder
    private var primaryActionPill: some View {
        let button = Button {
            voice.primaryActionTapped()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: primaryActionSymbol)
                    .font(.system(size: 11, weight: .bold))
                Text(primaryActionTitle)
                    .font(.system(size: 11.5, weight: .semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(primaryActionForeground)
            .padding(.horizontal, isCompactWidth ? 11 : 13)
            .frame(height: 30)
            .background(primaryActionBackground, in: Capsule(style: .continuous))
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(primaryActionBorder, lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(Capsule(style: .continuous))
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .fixedSize()
        .help(primaryActionHelp)

        #if os(macOS)
        if !isComposerFocused {
            button.keyboardShortcut(.space, modifiers: [])
        } else {
            button
        }
        #else
        button
        #endif
    }

    private var primaryActionTitle: String {
        switch voice.state {
        case .listening: "Send"
        case .speaking: "Interrupt"
        case .transcribing, .waitingForAgent: "Cancel"
        case .idle, .error: "Listen"
        }
    }

    private var primaryActionSymbol: String {
        switch voice.state {
        case .listening: "arrow.up"
        case .speaking: "hand.raised.fill"
        case .transcribing, .waitingForAgent: "stop.fill"
        case .idle, .error: "mic.fill"
        }
    }

    private var primaryActionForeground: Color {
        switch voice.state {
        case .listening, .idle, .error:
            Color.white
        case .speaking:
            colorScheme == .dark ? Color.white : VibemuxTheme.violet
        case .transcribing, .waitingForAgent:
            primaryInk
        }
    }

    private var primaryActionBackground: Color {
        switch voice.state {
        case .listening:
            VibemuxTheme.emerald
        case .idle, .error:
            VibemuxTheme.cyan
        case .speaking:
            VibemuxTheme.violet.opacity(colorScheme == .dark ? 0.42 : 0.16)
        case .transcribing, .waitingForAgent:
            pillFill
        }
    }

    private var primaryActionBorder: Color {
        switch voice.state {
        case .listening:
            Color.white.opacity(0.28)
        case .idle, .error:
            Color.white.opacity(0.24)
        case .speaking:
            VibemuxTheme.violet.opacity(0.55)
        case .transcribing, .waitingForAgent:
            pillBorder
        }
    }

    private var primaryActionHelp: String {
        switch voice.state {
        case .listening: "Stop recording and transcribe now (Space)"
        case .speaking: "Stop playback and listen immediately (Space)"
        case .transcribing, .waitingForAgent: "Cancel current voice turn (Esc)"
        case .idle, .error: "Start listening (Space)"
        }
    }

    private var dismissButton: some View {
        Button {
            voice.close()
        } label: {
            Image(systemName: "xmark")
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(secondaryInk)
                .frame(width: 28, height: 28)
                .background(pillFill, in: Circle())
                .overlay(
                    Circle()
                        .strokeBorder(pillBorder, lineWidth: 0.65)
                        .allowsHitTesting(false)
                )
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .help("Close Voice Mode (Esc)")
    }

    // MARK: - Bottom Studio Control Strip

    private var studioControlStrip: some View {
        Group {
            if isCompactWidth {
                ScrollView(.horizontal, showsIndicators: false) {
                    controlStripItems
                }
            } else {
                controlStripItems
            }
        }
    }

    private var controlStripItems: some View {
        HStack(spacing: 7) {
            voicePickerPill
            ttsEngineControl

            togglePill(
                title: "Hands-Free",
                symbol: "infinity",
                isOn: voice.handsFreeLoop,
                tint: VibemuxTheme.emerald,
                help: "Auto-send after silence and resume listening after replies"
            ) {
                PlatformHaptics.lightImpact()
                voice.handsFreeLoop.toggle()
            }

            togglePill(
                title: "Speak",
                symbol: voice.autoSpeakReplies ? "speaker.wave.2" : "speaker.slash",
                isOn: voice.autoSpeakReplies,
                tint: VibemuxTheme.violet,
                help: "Synthesize and read agent replies aloud via Bluebox"
            ) {
                PlatformHaptics.lightImpact()
                voice.autoSpeakReplies.toggle()
            }

            if !isCompactWidth {
                Spacer(minLength: 6)
            }

            Button {
                voice.speakLatestReply()
            } label: {
                Image(systemName: "text.bubble")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(secondaryInk)
                    .frame(width: 26, height: 26)
                    .background(pillFill, in: Circle())
                    .overlay(
                        Circle()
                            .strokeBorder(pillBorder, lineWidth: 0.65)
                            .allowsHitTesting(false)
                    )
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .focusEffectDisabled()
            .help("Speak latest agent reply")

            Button {
                voice.testVoice()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "play.fill")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(VibemuxTheme.cyan)
                    Text("Test")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(primaryInk)
                        .lineLimit(1)
                }
                .padding(.horizontal, 10)
                .frame(height: 26)
                .background(pillFill, in: Capsule(style: .continuous))
                .overlay(
                    Capsule(style: .continuous)
                        .strokeBorder(pillBorder, lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
                .contentShape(Capsule(style: .continuous))
            }
            .buttonStyle(.plain)
            .focusEffectDisabled()
            .fixedSize()
            .help("Play a quick Bluebox voice check")
        }
    }

    // Custom popover pill matching WorkspaceCanvasView's routePickerPill (zero macOS NSPopUpButton clipping)
    private var voicePickerPill: some View {
        Button {
            PlatformHaptics.lightImpact()
            showVoicePicker.toggle()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "person.wave.2")
                    .font(.system(size: 10.5, weight: .medium))
                    .foregroundStyle(VibemuxTheme.cyan)
                Text(voice.selectedVoiceDisplayName)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(primaryInk)
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(.system(size: 8.5, weight: .semibold))
                    .foregroundStyle(tertiaryInk)
            }
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(
                Capsule(style: .continuous)
                    .fill(
                        colorScheme == .dark
                            ? Color.white.opacity(isVoicePillHovered ? 0.13 : 0.085)
                            : Color.black.opacity(isVoicePillHovered ? 0.09 : 0.055)
                    )
            )
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(pillBorder, lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(Capsule(style: .continuous))
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .fixedSize()
        #if os(macOS)
        .onHover { hovering in
            isVoicePillHovered = hovering
        }
        #endif
        .popover(isPresented: $showVoicePicker, arrowEdge: .top) {
            voicePickerPopoverContent
                #if os(iOS)
                .presentationCompactAdaptation(.popover)
                #endif
        }
        .help("Choose Bluebox neural voice")
    }

    private var voicePickerPopoverContent: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("BLUEBOX VOICES")
                .font(.system(size: 9.5, weight: .semibold))
                .tracking(0.5)
                .foregroundStyle(.tertiary)
                .padding(.horizontal, 8)
                .padding(.bottom, 2)

            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(voice.availableVoices) { option in
                        let isSelected = option.id == voice.selectedVoiceId
                        let isHovered = hoveredVoiceId == option.id
                        Button {
                            PlatformHaptics.lightImpact()
                            voice.selectedVoiceId = option.id
                            showVoicePicker = false
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: option.cloned == true ? "sparkles" : "waveform")
                                    .font(.system(size: 11, weight: .medium))
                                    .foregroundStyle(isSelected ? VibemuxTheme.cyan : .secondary)
                                    .frame(width: 15)

                                VStack(alignment: .leading, spacing: 1) {
                                    Text(option.name)
                                        .font(.system(size: 12.5, weight: isSelected ? .semibold : .regular))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    if let desc = option.description, !desc.isEmpty {
                                        Text(desc)
                                            .font(.system(size: 10.5))
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                }

                                Spacer(minLength: 6)

                                if let lang = option.language, !lang.isEmpty {
                                    Text(lang.uppercased())
                                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                                        .foregroundStyle(.tertiary)
                                }

                                Image(systemName: "checkmark")
                                    .font(.system(size: 10.5, weight: .semibold))
                                    .foregroundStyle(VibemuxTheme.cyan)
                                    .opacity(isSelected ? 1 : 0)
                                    .frame(width: 12)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(
                                        isSelected
                                            ? VibemuxTheme.cyan.opacity(0.14)
                                            : (isHovered ? Color.primary.opacity(0.07) : .clear)
                                    )
                            )
                            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        #if os(macOS)
                        .onHover { hovering in
                            hoveredVoiceId = hovering ? option.id : (hoveredVoiceId == option.id ? nil : hoveredVoiceId)
                        }
                        #endif
                    }
                }
            }
            .frame(maxHeight: 260)
        }
        .padding(8)
        .frame(width: 248)
    }

    @ViewBuilder
    private var ttsEngineControl: some View {
        let models = voice.availableTtsModels
        if models.count == 2 {
            HStack(spacing: 2) {
                ForEach(models, id: \.self) { modelId in
                    let isSelected = voice.selectedTtsModel == modelId
                    let isFast = modelId.lowercased().contains("paradee")
                    let selectedTint = isFast ? VibemuxTheme.cyan : VibemuxTheme.violet
                    Button {
                        PlatformHaptics.lightImpact()
                        voice.selectedTtsModel = modelId
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: isFast ? "bolt.fill" : "sparkles")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundStyle(isSelected ? selectedTint : tertiaryInk)
                            Text(VoiceModeController.friendlyModelLabel(for: modelId))
                                .font(.system(size: 10.5, weight: isSelected ? .semibold : .medium))
                                .foregroundStyle(isSelected ? primaryInk : secondaryInk)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 8.5)
                        .frame(height: 22)
                        .background(
                            Capsule(style: .continuous)
                                .fill(
                                    isSelected
                                        ? selectedTint.opacity(colorScheme == .dark ? 0.24 : 0.16)
                                        : .clear
                                )
                        )
                        .overlay(
                            Capsule(style: .continuous)
                                .strokeBorder(isSelected ? selectedTint.opacity(0.42) : .clear, lineWidth: 0.65)
                                .allowsHitTesting(false)
                        )
                        .contentShape(Capsule(style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .focusEffectDisabled()
                    .fixedSize()
                }
            }
            .padding(2)
            .background(pillFill, in: Capsule(style: .continuous))
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(pillBorder, lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .help("Switch between ultra-fast Paradee-8M and natural Kokoro-82M synthesis")
        } else {
            Menu {
                ForEach(models, id: \.self) { modelId in
                    Button {
                        PlatformHaptics.lightImpact()
                        voice.selectedTtsModel = modelId
                    } label: {
                        let label = VoiceModeController.friendlyModelLabel(for: modelId)
                        if modelId == voice.selectedTtsModel {
                            Label(label, systemImage: "checkmark")
                        } else {
                            Text(label)
                        }
                    }
                }
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "waveform.path.ecg")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(VibemuxTheme.violet)
                    Text(VoiceModeController.friendlyModelLabel(for: voice.selectedTtsModel))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(primaryInk)
                        .lineLimit(1)
                }
                .padding(.horizontal, 9)
                .frame(height: 26)
                .background(pillFill, in: Capsule(style: .continuous))
                .overlay(
                    Capsule(style: .continuous)
                        .strokeBorder(pillBorder, lineWidth: 0.75)
                        .allowsHitTesting(false)
                )
            }
            #if os(macOS)
            .menuStyle(.borderlessButton)
            #endif
            .fixedSize()
        }
    }

    private func togglePill(
        title: String,
        symbol: String,
        isOn: Bool,
        tint: Color,
        help: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: symbol)
                    .font(.system(size: 10, weight: .semibold))
                Text(title)
                    .font(.system(size: 11, weight: isOn ? .semibold : .medium))
                    .lineLimit(1)
            }
            .foregroundStyle(isOn ? tint : secondaryInk)
            .padding(.horizontal, 9.5)
            .frame(height: 26)
            .background(
                Capsule(style: .continuous)
                    .fill(
                        isOn
                            ? tint.opacity(colorScheme == .dark ? 0.18 : 0.13)
                            : pillFill
                    )
            )
            .overlay(
                Capsule(style: .continuous)
                    .strokeBorder(isOn ? tint.opacity(0.42) : pillBorder, lineWidth: 0.75)
                    .allowsHitTesting(false)
            )
            .contentShape(Capsule(style: .continuous))
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .fixedSize()
        .help(help)
    }
}
