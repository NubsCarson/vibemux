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
    @State private var showTtsModelPicker = false
    @State private var isTtsModelPillHovered = false
    @State private var hoveredTtsModelId: String?
    @State private var showEnginePicker = false
    @State private var showDictationHistory = false
    @State private var historySearchQuery = ""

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
                    .fill(VibemuxTheme.smokedGlassFill(for: colorScheme))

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
            Image(systemName: "ellipsis.bubble")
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
                VibemuxGlassBadge(badgeText, tint: accentSecondary)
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

                LiquidGlassGroup(spacing: 8) {
                    HStack(spacing: 8) {
                        if voice.micPermissionDenied {
                            VibemuxGlassButton("Open Mic Settings", systemImage: "gearshape.fill", prominent: true, compact: true) {
                                voice.openMicrophoneSettings()
                            }
                        }

                        VibemuxGlassButton("Retry", systemImage: "arrow.clockwise", compact: true) {
                            Task { _ = await voice.refreshHealth() }
                        }
                    }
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
        VibemuxGlassIconButton(
            systemImage: "xmark",
            size: 28,
            iconSize: 10.5,
            accessibilityLabel: "Close Voice Mode"
        ) {
            voice.close()
        }
        .help("Close Voice Mode (Esc)")
    }

    // MARK: - Wave 2B: Voice Engine Picker & Dictation History Popovers

    private var voiceEnginePickerPill: some View {
        Button {
            PlatformHaptics.lightImpact()
            showEnginePicker.toggle()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: voice.selectedEngine.sfSymbol)
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(VibemuxTheme.cyan)
                Text(voice.selectedEngine.shortLabel)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(primaryInk)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 8.5, weight: .semibold))
                    .foregroundStyle(tertiaryInk)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 5.5)
            .background(pillFill, in: Capsule())
            .overlay(Capsule().strokeBorder(pillBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .help("Select Speech-to-Text Engine (Native Apple Speech / Local Hex Metal / Bluebox)")
        .popover(isPresented: $showEnginePicker, arrowEdge: .top) {
            VStack(alignment: .leading, spacing: 6) {
                Text("VOICE ENGINE")
                    .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(secondaryInk)
                    .padding(.horizontal, 8)
                    .padding(.top, 4)

                ForEach(voice.availableVoiceEngines) { engine in
                    let isSelected = voice.selectedEngine == engine
                    Button {
                        voice.selectVoiceEngine(engine)
                        showEnginePicker = false
                    } label: {
                        HStack(spacing: 8) {
                            Image(systemName: engine.sfSymbol)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(isSelected ? VibemuxTheme.cyan : secondaryInk)
                                .frame(width: 16)
                            Text(engine.displayName)
                                .font(.system(size: 12, weight: isSelected ? .semibold : .medium))
                                .foregroundStyle(primaryInk)
                            Spacer(minLength: 10)
                            if isSelected {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 10.5, weight: .bold))
                                    .foregroundStyle(VibemuxTheme.emerald)
                            }
                        }
                        .padding(.horizontal, 8)
                        .padding(.vertical, 6)
                        .background(
                            isSelected ? VibemuxTheme.cyan.opacity(0.14) : Color.clear,
                            in: RoundedRectangle(cornerRadius: 8, style: .continuous)
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }

                if !voice.voiceConfig.vocabulary.isEmpty || !voice.voiceConfig.cleanupRules.isEmpty {
                    Divider().opacity(0.35)
                    Text("\(voice.voiceConfig.vocabulary.count) coding terms · \(voice.voiceConfig.cleanupRules.count) cleanup rules")
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundStyle(tertiaryInk)
                        .padding(.horizontal, 8)
                        .padding(.bottom, 2)
                }
            }
            .padding(10)
            .frame(minWidth: 230)
            .preferredColorScheme(colorScheme)
        }
    }

    private var dictationHistoryPill: some View {
        Button {
            PlatformHaptics.lightImpact()
            showDictationHistory.toggle()
            if showDictationHistory {
                Task { await voice.fetchHistory(query: historySearchQuery) }
            }
        } label: {
            HStack(spacing: 4.5) {
                Image(systemName: "clock.arrow.circlepath")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundStyle(secondaryInk)
                Text("History")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(primaryInk)
            }
            .padding(.horizontal, 9)
            .padding(.vertical, 5.5)
            .background(pillFill, in: Capsule())
            .overlay(Capsule().strokeBorder(pillBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .help("Search Dictation History")
        .popover(isPresented: $showDictationHistory, arrowEdge: .top) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 11))
                        .foregroundStyle(tertiaryInk)
                    TextField("Search dictation history…", text: $historySearchQuery)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12))
                        .foregroundStyle(primaryInk)
                        .onChange(of: historySearchQuery) { _, next in
                            Task { await voice.fetchHistory(query: next) }
                        }
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(pillFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(pillBorder, lineWidth: 1))

                let filtered: [VoiceHistoryEntry] = {
                    let q = historySearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                    guard !q.isEmpty else { return voice.effectiveVoiceHistory }
                    return voice.effectiveVoiceHistory.filter {
                        $0.text.lowercased().contains(q) || $0.appOrProject.lowercased().contains(q)
                    }
                }()

                if filtered.isEmpty {
                    Text("No dictation entries yet.")
                        .font(.system(size: 11.5))
                        .foregroundStyle(secondaryInk)
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.vertical, 18)
                } else {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 6) {
                            ForEach(filtered.prefix(30)) { entry in
                                Button {
                                    voice.pendingDraftTranscript = entry.text
                                    showDictationHistory = false
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(entry.text)
                                            .font(.system(size: 12))
                                            .foregroundStyle(primaryInk)
                                            .lineLimit(3)
                                            .multilineTextAlignment(.leading)

                                        HStack(spacing: 6) {
                                            Text(entry.engine)
                                                .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                                                .foregroundStyle(VibemuxTheme.cyan)
                                            if !entry.appOrProject.isEmpty {
                                                Text(entry.appOrProject)
                                                    .font(.system(size: 9.5, design: .monospaced))
                                                    .foregroundStyle(tertiaryInk)
                                            }
                                            Spacer()
                                            if entry.createdAt > 0 {
                                                Text(VibemuxFormat.relativeTime(fromEpochMs: entry.createdAt))
                                                    .font(.system(size: 9.5))
                                                    .foregroundStyle(tertiaryInk)
                                            }
                                        }
                                    }
                                    .padding(8)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(pillFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    .frame(maxHeight: 240)
                }
            }
            .padding(12)
            .frame(width: 310)
            .preferredColorScheme(colorScheme)
        }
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
            voiceEnginePickerPill
            voicePickerPill
            ttsEngineControl
            dictationHistoryPill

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

            LiquidGlassGroup(spacing: 6) {
                HStack(spacing: 6) {
                    VibemuxGlassIconButton(
                        systemImage: "text.bubble",
                        size: 26,
                        iconSize: 11,
                        accessibilityLabel: "Speak latest agent reply"
                    ) {
                        voice.speakLatestReply()
                    }
                    .help("Speak latest agent reply")

                    VibemuxGlassButton("Test", systemImage: "play.fill", compact: true) {
                        voice.testVoice()
                    }
                    .fixedSize()
                    .help("Play a quick Bluebox voice check")
                }
            }
        }
    }

    // Custom popover pill on macOS (zero NSPopUpButton clipping) + native Liquid Glass Menu on iOS (zero mobile clipping)
    @ViewBuilder
    private var voicePickerPill: some View {
        #if os(macOS)
        Button {
            PlatformHaptics.lightImpact()
            showVoicePicker.toggle()
        } label: {
            voicePickerPillLabel
        }
        .buttonStyle(.plain)
        .focusEffectDisabled()
        .fixedSize()
        .onHover { hovering in
            isVoicePillHovered = hovering
        }
        .popover(isPresented: $showVoicePicker, arrowEdge: .top) {
            voicePickerPopoverContent
        }
        .help("Choose Bluebox neural voice")
        #else
        Menu {
            ForEach(voice.availableVoices) { option in
                Button {
                    PlatformHaptics.lightImpact()
                    voice.selectedVoiceId = option.id
                } label: {
                    let label = option.cloned == true ? "\(option.name) (Cloned)" : option.name
                    if option.id == voice.selectedVoiceId {
                        Label(label, systemImage: "checkmark")
                    } else {
                        Label(label, systemImage: option.cloned == true ? "person.wave.2" : "waveform")
                    }
                }
            }
        } label: {
            voicePickerPillLabel
        }
        .fixedSize()
        #endif
    }

    private var voicePickerPillLabel: some View {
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
                                Image(systemName: option.cloned == true ? "person.wave.2" : "waveform")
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
                            Image(systemName: isFast ? "bolt.fill" : "waveform")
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
            #if os(macOS)
            Button {
                PlatformHaptics.lightImpact()
                showTtsModelPicker.toggle()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "waveform.path.ecg")
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(secondaryInk)
                    Text(VoiceModeController.friendlyModelLabel(for: voice.selectedTtsModel))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(primaryInk)
                        .lineLimit(1)
                    Image(systemName: "chevron.down")
                        .font(.system(size: 8, weight: .semibold))
                        .foregroundStyle(tertiaryInk)
                }
                .padding(.horizontal, 9)
                .frame(height: 26)
                .background(
                    Capsule(style: .continuous)
                        .fill(isTtsModelPillHovered ? Color.primary.opacity(colorScheme == .dark ? 0.13 : 0.08) : pillFill)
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
            .onHover { hovering in
                withAnimation(VibemuxMotion.controlSpring) {
                    isTtsModelPillHovered = hovering
                }
            }
            .popover(isPresented: $showTtsModelPicker, arrowEdge: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("SYNTHESIS ENGINE")
                        .font(.system(size: 9.5, weight: .semibold))
                        .tracking(0.5)
                        .foregroundStyle(.tertiary)
                        .padding(.horizontal, 8)
                        .padding(.bottom, 2)

                    ForEach(models, id: \.self) { modelId in
                        let isSelected = modelId == voice.selectedTtsModel
                        let isHovered = hoveredTtsModelId == modelId
                        Button {
                            PlatformHaptics.lightImpact()
                            voice.selectedTtsModel = modelId
                            showTtsModelPicker = false
                        } label: {
                            HStack(spacing: 8) {
                                Text(VoiceModeController.friendlyModelLabel(for: modelId))
                                    .font(.system(size: 12, weight: isSelected ? .semibold : .regular))
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                Spacer(minLength: 8)
                                Image(systemName: "checkmark")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(.primary)
                                    .opacity(isSelected ? 1 : 0)
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 7, style: .continuous)
                                    .fill(
                                        isSelected
                                            ? VibemuxTheme.selectionFill(for: colorScheme)
                                            : (isHovered ? Color.primary.opacity(0.07) : .clear)
                                    )
                            )
                            .contentShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .onHover { hovering in
                            hoveredTtsModelId = hovering ? modelId : (hoveredTtsModelId == modelId ? nil : hoveredTtsModelId)
                        }
                    }
                }
                .padding(8)
                .frame(width: 210)
            }
            #else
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
                        .foregroundStyle(secondaryInk)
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
            .fixedSize()
            #endif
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

#if os(iOS)
// MARK: - Full-Height iOS 26 Liquid Glass Live Voice Conversation Sheet

public struct IOSLiveVoiceSheetView: View {
    @Bindable var voice: VoiceModeController
    public let session: SessionRecord
    public let selectedRoute: ComposerRoute

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dismiss) private var dismiss

    private static let barCount = 24

    public init(
        voice: VoiceModeController,
        session: SessionRecord,
        selectedRoute: ComposerRoute
    ) {
        self.voice = voice
        self.session = session
        self.selectedRoute = selectedRoute
    }

    private var accentPrimary: Color {
        switch voice.state {
        case .listening: VibemuxTheme.emerald
        case .transcribing, .waitingForAgent: VibemuxTheme.indigo
        case .speaking: VibemuxTheme.violet
        case .error: VibemuxTheme.rose
        case .idle: VibemuxTheme.cyan
        }
    }

    private var accentSecondary: Color {
        switch voice.state {
        case .listening: VibemuxTheme.cyan
        case .transcribing, .waitingForAgent: VibemuxTheme.workingBlue
        case .speaking: VibemuxTheme.emerald
        case .error: VibemuxTheme.amber
        case .idle: VibemuxTheme.workingBlue
        }
    }

    private var routeLabel: String {
        selectedRoute.label(defaultHarness: session.harness)
    }

    public var body: some View {
        NavigationStack {
            ZStack {
                VibemuxTheme.canvasBackground(for: colorScheme)
                    .ignoresSafeArea()

                RadialGradient(
                    colors: [
                        accentPrimary.opacity(colorScheme == .dark ? 0.24 : 0.14),
                        accentSecondary.opacity(colorScheme == .dark ? 0.10 : 0.06),
                        .clear,
                    ],
                    center: UnitPoint(x: 0.5, y: 0.30),
                    startRadius: 12,
                    endRadius: 340
                )
                .ignoresSafeArea()
                .animation(.easeInOut(duration: 0.35), value: voice.state)

                VStack(spacing: 20) {
                    Spacer(minLength: 8)

                    // Breathing Luminescent Orb
                    largeInteractiveOrb

                    // Status & Engine Badge
                    VStack(spacing: 6) {
                        Text(headline)
                            .font(.title3.weight(.semibold))
                            .multilineTextAlignment(.center)

                        HStack(spacing: 6) {
                            Text(routeLabel)
                                .font(.caption.weight(.semibold).monospaced())
                                .foregroundStyle(accentSecondary)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 3)
                                .background(accentSecondary.opacity(0.14), in: Capsule())

                            Text(VoiceModeController.friendlyModelLabel(for: voice.selectedTtsModel))
                                .font(.caption.weight(.medium).monospaced())
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 3)
                                .background(VibemuxTheme.subtleFill(for: colorScheme), in: Capsule())

                            if let ms = voice.lastTtsLatencyMs, voice.state.isSpeaking, ms > 0 {
                                Text("\(Int(ms.rounded()))ms")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(.tertiary)
                            }
                        }
                    }

                    // Live 24-Bar Waveform
                    liveWaveform

                    // Conversational Exchange Cards
                    conversationTranscriptBox
                        .padding(.horizontal, 20)

                    Spacer(minLength: 8)

                    // Controls Dock
                    bottomControlDock
                        .padding(.horizontal, 16)
                        .padding(.bottom, 12)
                }
            }
            .navigationTitle("Live Voice")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Menu {
                        Section("Bluebox Voices") {
                            ForEach(voice.availableVoices) { option in
                                Button {
                                    PlatformHaptics.lightImpact()
                                    voice.selectedVoiceId = option.id
                                } label: {
                                    let title = option.cloned == true ? "\(option.name) ★" : option.name
                                    if option.id == voice.selectedVoiceId {
                                        Label(title, systemImage: "checkmark")
                                    } else {
                                        Label(title, systemImage: option.cloned == true ? "person.wave.2" : "waveform")
                                    }
                                }
                            }
                        }

                        Section("TTS Engine") {
                            ForEach(voice.availableTtsModels, id: \.self) { modelId in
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
                        }

                        Section {
                            Button {
                                voice.testVoice()
                            } label: {
                                Label("Test Voice", systemImage: "play.fill")
                            }
                            Button {
                                voice.speakLatestReply()
                            } label: {
                                Label("Replay Last Reply", systemImage: "text.bubble")
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "person.wave.2")
                            Text(voice.selectedVoiceDisplayName)
                                .lineLimit(1)
                        }
                        .font(.subheadline.weight(.medium))
                    }
                }

                ToolbarItem(placement: .topBarTrailing) {
                    Button("End") {
                        voice.close()
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .onDisappear {
            if voice.isLiveVoiceActive {
                voice.close()
            }
        }
    }

    private var largeInteractiveOrb: some View {
        let level = CGFloat(voice.activeAudioLevel)
        let outerScale: CGFloat = voice.state.isBusy ? (1.06 + level * 0.36) : 0.96
        let ringOpacity: Double = voice.state.isBusy ? (0.34 + Double(level) * 0.35) : 0.14

        return Button {
            voice.primaryActionTapped()
        } label: {
            ZStack {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                accentPrimary.opacity(ringOpacity),
                                accentSecondary.opacity(ringOpacity * 0.4),
                                .clear,
                            ],
                            center: .center,
                            startRadius: 16,
                            endRadius: 84
                        )
                    )
                    .frame(width: 164, height: 164)
                    .scaleEffect(outerScale)
                    .animation(.interpolatingSpring(stiffness: 200, damping: 18), value: voice.activeAudioLevel)

                Circle()
                    .fill(
                        LinearGradient(
                            colors: [
                                accentPrimary.opacity(colorScheme == .dark ? 0.50 : 0.32),
                                accentSecondary.opacity(colorScheme == .dark ? 0.28 : 0.18),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .frame(width: 112, height: 112)
                    .vibemuxGlassCircle(interactive: true, tint: accentPrimary.opacity(0.22))
                    .shadow(color: accentPrimary.opacity(voice.state.isBusy ? 0.42 : 0.14), radius: 22, y: 6)

                switch voice.state {
                case .listening:
                    Image(systemName: "waveform")
                        .font(.system(size: 38, weight: .semibold))
                        .foregroundStyle(.white)
                case .transcribing:
                    ProgressView()
                        .controlSize(.large)
                        .tint(.white)
                case .waitingForAgent:
                    Image(systemName: "ellipsis.bubble")
                        .font(.system(size: 36, weight: .semibold))
                        .foregroundStyle(.white)
                case .speaking:
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.system(size: 36, weight: .semibold))
                        .foregroundStyle(.white)
                case .error:
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 34, weight: .semibold))
                        .foregroundStyle(VibemuxTheme.rose)
                case .idle:
                    Image(systemName: "mic.fill")
                        .font(.system(size: 36, weight: .semibold))
                        .foregroundStyle(.white)
                }
            }
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
    }

    private var liveWaveform: some View {
        let isThinking = voice.state.isTranscribing || voice.state.isWaitingForAgent
        return TimelineView(.animation(minimumInterval: 0.08, paused: !isThinking)) { timeline in
            let phase = timeline.date.timeIntervalSinceReferenceDate * 4.2
            HStack(alignment: .center, spacing: 4) {
                ForEach(0 ..< Self.barCount, id: \.self) { index in
                    let normX = Double(index) / Double(max(1, Self.barCount - 1))
                    let centerWeight = 0.45 + 0.55 * sin(normX * .pi)
                    let height: CGFloat = {
                        if isThinking {
                            let wave = 0.25 + 0.58 * (0.5 + 0.5 * sin(phase + Double(index) * 0.42))
                            return max(6, min(42, CGFloat(wave * centerWeight) * 38))
                        }
                        if voice.state == .idle || voice.state.errorMessage != nil {
                            return max(6, CGFloat(0.16 + 0.16 * sin(normX * .pi)) * 28)
                        }
                        let src = voice.waveformLevels
                        guard !src.isEmpty else { return 6 }
                        let idx = min(src.count - 1, max(0, index * src.count / Self.barCount))
                        let shaped = pow(max(0.05, Double(src[idx])), 0.78) * centerWeight
                        return max(6, min(42, CGFloat(shaped) * 40 + 4))
                    }()

                    Capsule(style: .continuous)
                        .fill(
                            LinearGradient(
                                colors: [accentPrimary, accentSecondary],
                                startPoint: .bottom,
                                endPoint: .top
                            )
                        )
                        .opacity(voice.state == .idle ? 0.35 : 0.94)
                        .frame(width: 4, height: height)
                }
            }
            .frame(height: 44)
            .animation(.interpolatingSpring(stiffness: 240, damping: 22), value: voice.waveformLevels)
        }
    }

    @ViewBuilder
    private var conversationTranscriptBox: some View {
        if case .error(let message) = voice.state {
            VStack(spacing: 10) {
                Text(message)
                    .font(.subheadline)
                    .foregroundStyle(VibemuxTheme.rose)
                    .multilineTextAlignment(.center)

                LiquidGlassGroup(spacing: 10) {
                    HStack(spacing: 10) {
                        if voice.micPermissionDenied {
                            VibemuxGlassButton("Mic Settings", systemImage: "gearshape.fill", prominent: true) {
                                voice.openMicrophoneSettings()
                            }
                        }
                        VibemuxGlassButton("Retry", systemImage: "arrow.clockwise") {
                            Task { _ = await voice.refreshHealth() }
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity)
            .vibemuxSmokedGlassSurface(cornerRadius: 18, colorScheme: colorScheme)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                if !voice.transcript.isEmpty {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("YOU")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.tertiary)
                        Text(voice.transcript)
                            .font(.subheadline)
                            .foregroundStyle(.primary)
                            .lineLimit(3)
                    }
                }

                if !voice.lastSpokenReply.isEmpty {
                    if !voice.transcript.isEmpty {
                        Divider().opacity(0.28)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 5) {
                            Image(systemName: "speaker.wave.2.fill")
                                .font(.caption2)
                                .foregroundStyle(VibemuxTheme.violet)
                            Text(routeLabel.uppercased())
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(VibemuxTheme.violet)
                        }
                        Text(voice.lastSpokenReply)
                            .font(.subheadline)
                            .foregroundStyle(.primary.opacity(0.92))
                            .lineLimit(4)
                    }
                }

                if voice.transcript.isEmpty && voice.lastSpokenReply.isEmpty {
                    Text(emptyHint)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .vibemuxSmokedGlassSurface(cornerRadius: 18, colorScheme: colorScheme)
        }
    }

    private var bottomControlDock: some View {
        LiquidGlassGroup(spacing: 10) {
            VStack(spacing: 12) {
                HStack(spacing: 10) {
                    VibemuxGlassButton(
                        "Hands-Free",
                        systemImage: "infinity",
                        prominent: voice.handsFreeLoop,
                        compact: true,
                        tint: voice.handsFreeLoop ? VibemuxTheme.emerald : nil
                    ) {
                        voice.handsFreeLoop.toggle()
                    }

                    VibemuxGlassButton(
                        "Speak Back",
                        systemImage: voice.autoSpeakReplies ? "speaker.wave.2" : "speaker.slash",
                        prominent: voice.autoSpeakReplies,
                        compact: true,
                        tint: voice.autoSpeakReplies ? VibemuxTheme.violet : nil
                    ) {
                        voice.autoSpeakReplies.toggle()
                    }
                }

                VibemuxGlassButton(
                    primaryButtonTitle,
                    systemImage: primaryButtonSymbol,
                    prominent: true,
                    tint: accentPrimary,
                    fullWidth: true
                ) {
                    voice.primaryActionTapped()
                }
            }
        }
    }

    private var headline: String {
        switch voice.state {
        case .listening: "Listening…"
        case .transcribing: "Transcribing…"
        case .waitingForAgent: "\(routeLabel) is thinking…"
        case .speaking: "\(routeLabel) is speaking"
        case .error: voice.micPermissionDenied ? "Microphone Access Needed" : "Bluebox Offline"
        case .idle: "Ready to Talk"
        }
    }

    private var emptyHint: String {
        switch voice.state {
        case .listening:
            "Speak naturally — when you pause, \(routeLabel) will answer aloud."
        case .waitingForAgent:
            "Waiting for \(routeLabel) to reply aloud…"
        default:
            "Tap the orb below to start a live two-way voice conversation."
        }
    }

    private var primaryButtonTitle: String {
        switch voice.state {
        case .listening: "Send Now"
        case .speaking: "Interrupt"
        case .transcribing, .waitingForAgent: "Cancel"
        case .idle, .error: "Start Listening"
        }
    }

    private var primaryButtonSymbol: String {
        switch voice.state {
        case .listening: "arrow.up.circle.fill"
        case .speaking: "hand.raised.fill"
        case .transcribing, .waitingForAgent: "stop.circle.fill"
        case .idle, .error: "mic.fill"
        }
    }
}
#endif
