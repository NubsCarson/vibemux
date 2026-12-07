import AVFoundation
import Foundation
import Observation
import Speech
import SwiftUI
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Voice Mode State & Input Mode

public enum VoiceInputMode: Equatable, Sendable {
    case idle
    case dictate
    case liveConversation
}

public enum VoiceModeState: Equatable, Sendable {
    case idle
    case listening
    case transcribing
    case waitingForAgent
    case speaking
    case error(String)

    public var isListening: Bool {
        if case .listening = self { return true }
        return false
    }

    public var isTranscribing: Bool {
        if case .transcribing = self { return true }
        return false
    }

    public var isWaitingForAgent: Bool {
        if case .waitingForAgent = self { return true }
        return false
    }

    public var isSpeaking: Bool {
        if case .speaking = self { return true }
        return false
    }

    public var isBusy: Bool {
        switch self {
        case .idle, .error:
            false
        case .listening, .transcribing, .waitingForAgent, .speaking:
            true
        }
    }

    public var errorMessage: String? {
        if case .error(let msg) = self { return msg }
        return nil
    }
}

// MARK: - Pure 16 kHz Mono PCM16 WAV Encoder

public enum VoiceAudioCodec {
    public static let targetSampleRate: Int = 16_000

    /// Encodes mono or multi-channel 16-bit signed PCM samples into a canonical RIFF/WAVE file.
    public static func encodePcm16Wav(
        samples: [Int16],
        sampleRate: Int = targetSampleRate,
        channels: Int = 1
    ) -> Data {
        let safeChannels = max(1, channels)
        let safeRate = max(8_000, sampleRate)
        let bitsPerSample: UInt16 = 16
        let bytesPerSample = Int(bitsPerSample / 8)
        let blockAlign = UInt16(safeChannels * bytesPerSample)
        let byteRate = UInt32(safeRate * Int(blockAlign))
        let dataByteCount = UInt32(samples.count * bytesPerSample)
        let riffChunkSize = UInt32(36) &+ dataByteCount

        var data = Data()
        data.reserveCapacity(44 + Int(dataByteCount))

        // RIFF header
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // "RIFF"
        appendLittleEndian(riffChunkSize, to: &data)
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // "WAVE"

        // fmt subchunk (PCM = 1)
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // "fmt "
        appendLittleEndian(UInt32(16), to: &data)
        appendLittleEndian(UInt16(1), to: &data) // PCM
        appendLittleEndian(UInt16(safeChannels), to: &data)
        appendLittleEndian(UInt32(safeRate), to: &data)
        appendLittleEndian(byteRate, to: &data)
        appendLittleEndian(blockAlign, to: &data)
        appendLittleEndian(bitsPerSample, to: &data)

        // data subchunk
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // "data"
        appendLittleEndian(dataByteCount, to: &data)

        for sample in samples {
            appendLittleEndian(sample, to: &data)
        }
        return data
    }

    /// Downsamples / resamples normalized Float32 mono audio to 16 kHz mono PCM16 WAV.
    public static func encodePcm16Wav(
        floatSamples: [Float],
        inputSampleRate: Double,
        targetSampleRate: Int = targetSampleRate
    ) -> Data {
        let pcm16 = resampleFloatToInt16(
            floatSamples,
            inputSampleRate: inputSampleRate,
            targetSampleRate: targetSampleRate
        )
        return encodePcm16Wav(samples: pcm16, sampleRate: targetSampleRate, channels: 1)
    }

    /// Resamples normalized Float32 samples to Int16 PCM using linear interpolation.
    public static func resampleFloatToInt16(
        _ samples: [Float],
        inputSampleRate: Double,
        targetSampleRate: Int = targetSampleRate
    ) -> [Int16] {
        guard !samples.isEmpty, inputSampleRate > 0, targetSampleRate > 0 else {
            return []
        }

        if abs(inputSampleRate - Double(targetSampleRate)) < 1.0 {
            return samples.map(floatToInt16)
        }

        let ratio = inputSampleRate / Double(targetSampleRate)
        let outCount = max(1, Int((Double(samples.count) / ratio).rounded(.down)))
        var out: [Int16] = []
        out.reserveCapacity(outCount)

        for idx in 0 ..< outCount {
            let srcPos = Double(idx) * ratio
            let i0 = Int(srcPos)
            let frac = Float(srcPos - Double(i0))
            let s0 = samples[min(i0, samples.count - 1)]
            let s1 = samples[min(i0 + 1, samples.count - 1)]
            let interp = s0 + (s1 - s0) * frac
            out.append(floatToInt16(interp))
        }
        return out
    }

    /// Normalizes a linear RMS amplitude (`0...1`) into a visually expressive dB-scaled meter (`0...1`).
    public static func normalizedMeterLevel(fromRms rms: Float) -> Float {
        let clamped = max(rms, 1e-5)
        let db = 20.0 * log10(clamped)
        return max(0, min(1, (db + 50.0) / 44.0))
    }

    private static func floatToInt16(_ value: Float) -> Int16 {
        let clamped = max(-1.0, min(1.0, value))
        if clamped <= -1.0 { return Int16.min }
        return Int16((clamped * Float(Int16.max)).rounded())
    }

    private static func appendLittleEndian<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
        var le = value.littleEndian
        withUnsafeBytes(of: &le) { bytes in
            data.append(contentsOf: bytes)
        }
    }
}

/// Top-level convenience helper matching `encodePcm16Wav`.
public func encodePcm16Wav(samples: [Int16], sampleRate: Int = VoiceAudioCodec.targetSampleRate) -> Data {
    VoiceAudioCodec.encodePcm16Wav(samples: samples, sampleRate: sampleRate, channels: 1)
}

// MARK: - Spoken Agent Reply Extractor

public enum VoiceReplyFormatter {
    public static let defaultMaxLength = 360

    private static let genericOscStates: Set<String> = [
        "idle", "working", "done", "ready", "blocked", "running", "ok",
    ]

    /// Extracts a clean, natural, ANSI-free, code-free spoken reply (<= 360 chars) from terminal deltas and OSC 7501 messages.
    public static func extractSpokenReply(
        before: String,
        after: String,
        oscMessage: String = "",
        userPrompt: String = "",
        maxLength: Int = defaultMaxLength
    ) -> String {
        let cap = max(24, maxLength)
        let rawDelta = computeDelta(before: before, after: after)
        let cleanedDelta = cleanForSpeech(rawDelta, echoedPrompt: userPrompt)

        if hasSubstantiveSpeech(cleanedDelta) {
            return truncateNaturally(cleanedDelta, maxLength: cap)
        }

        let cleanedOsc = cleanForSpeech(oscMessage, echoedPrompt: userPrompt)
        if hasSubstantiveSpeech(cleanedOsc),
           !genericOscStates.contains(cleanedOsc.lowercased())
        {
            return truncateNaturally(cleanedOsc, maxLength: cap)
        }

        return ""
    }

    private static func computeDelta(before: String, after: String) -> String {
        guard !after.isEmpty else { return "" }
        if before.isEmpty {
            return after
        }
        if after == before {
            return ""
        }
        if after.hasPrefix(before) {
            return String(after.dropFirst(before.count))
        }

        // Handle rolling buffer truncation: anchor on the trailing suffix of `before`.
        let suffixLens = [240, 120, 60, 24]
        for len in suffixLens where before.count >= len {
            let anchor = String(before.suffix(len))
            if let range = after.range(of: anchor, options: .backwards) {
                return String(after[range.upperBound...])
            }
        }

        // Last-line fallback anchor
        if let lastLine = before
            .split(separator: "\n", omittingEmptySubsequences: true)
            .last
            .map(String.init),
            lastLine.count >= 10,
            let range = after.range(of: lastLine, options: .backwards)
        {
            return String(after[range.upperBound...])
        }

        return after
    }

    private static func cleanForSpeech(_ raw: String, echoedPrompt: String = "") -> String {
        guard !raw.isEmpty else { return "" }

        let stripped = AnsiParser.stripANSI(raw)
        let withoutFences = stripFencedCodeBlocks(stripped)
        let normalizedPrompt = collapseSpaces(echoedPrompt).lowercased()

        let rawLines = withoutFences.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var sentences: [String] = []
        sentences.reserveCapacity(rawLines.count)

        for rawLine in rawLines {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { continue }
            if AnsiParser.isCleanModeNoiseLine(trimmed) { continue }
            if isNonSpokenTerminalLine(trimmed) { continue }

            let spokenLine = sanitizeProseLine(trimmed)
            guard hasSubstantiveSpeech(spokenLine) else { continue }
            if !normalizedPrompt.isEmpty {
                let normalizedLine = spokenLine.lowercased()
                if normalizedLine == normalizedPrompt {
                    continue
                }
            }
            sentences.append(spokenLine)
        }

        guard !sentences.isEmpty else { return "" }

        var joined = ""
        for segment in sentences {
            if joined.isEmpty {
                joined = segment
            } else {
                let endsPunct = joined.last.map { ".!?:;".contains($0) } ?? false
                joined += endsPunct ? " \(segment)" : ". \(segment)"
            }
        }

        return collapseSpaces(joined)
    }

    private static func stripFencedCodeBlocks(_ text: String) -> String {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var out: [String] = []
        out.reserveCapacity(lines.count)
        var inFence = false

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
                inFence.toggle()
                continue
            }
            if !inFence {
                out.append(line)
            }
        }
        return out.joined(separator: "\n")
    }

    private static func isNonSpokenTerminalLine(_ trimmed: String) -> Bool {
        // Command prompt echoes
        if trimmed.hasPrefix("$ ") || trimmed.hasPrefix("❯ ") || trimmed.hasPrefix("› ") {
            return true
        }
        // Git diff / patch noise
        if trimmed.hasPrefix("diff --git ")
            || trimmed.hasPrefix("index ")
            || trimmed.hasPrefix("+++ ")
            || trimmed.hasPrefix("--- ")
            || trimmed.hasPrefix("@@ ")
            || trimmed.hasPrefix("@@")
        {
            return true
        }
        // Diff content lines (e.g. "+    let x = 1" or "-    return nil")
        if (trimmed.hasPrefix("+") || trimmed.hasPrefix("-")),
           trimmed.count > 2,
           let second = trimmed.dropFirst().first,
           second == " " || second == "\t"
        {
            let rest = trimmed.dropFirst().trimmingCharacters(in: .whitespaces)
            if rest.contains("{") || rest.contains("}") || rest.contains(";") || rest.contains("()") || rest.contains("->") || rest.hasPrefix("import ") || rest.hasPrefix("func ") || rest.hasPrefix("let ") || rest.hasPrefix("const ") {
                return true
            }
        }
        // Pure URL lines
        if (trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://")), !trimmed.contains(" ") {
            return true
        }
        // Stack trace lines
        if trimmed.hasPrefix("at ") && (trimmed.contains(":") && (trimmed.contains("(") || trimmed.contains("/"))) {
            return true
        }
        // Box-drawing / table borders / pure JSON punctuation
        let nonDecorative = trimmed.unicodeScalars.filter { scalar in
            let v = scalar.value
            if v >= 0x2500 && v <= 0x257F { return false } // Box Drawing
            if v >= 0x2800 && v <= 0x28FF { return false } // Braille spinners
            return !CharacterSet.whitespacesAndNewlines.contains(scalar)
        }
        if nonDecorative.isEmpty {
            return true
        }
        let punctuationOnly = nonDecorative.allSatisfy { scalar in
            "{}[](),:;=|-_~*`<>\\/+".unicodeScalars.contains(scalar)
        }
        if punctuationOnly {
            return true
        }
        // Indented / JSON key-value lines like `"status": "ok",`
        if trimmed.hasPrefix("\"") && trimmed.contains("\":") {
            return true
        }
        return false
    }

    private static func sanitizeProseLine(_ line: String) -> String {
        var s = line

        // Remove braille spinner glyphs anywhere in line
        s = String(s.unicodeScalars.filter { !($0.value >= 0x2800 && $0.value <= 0x28FF) })

        // Strip leading markdown headings, blockquotes, bullets, or status symbols
        while let first = s.first, "#>•*-✓✔✗✖⚠ℹ●▪▸▹".contains(first) {
            s.removeFirst()
            s = s.trimmingCharacters(in: .whitespaces)
        }
        // Strip leading numbered list marker like "1. " or "2) "
        if let match = s.range(of: #"^\d{1,2}[\.\)]\s+"#, options: .regularExpression) {
            s.removeSubrange(match)
        }

        // Markdown links [label](url) -> label
        s = s.replacingOccurrences(
            of: #"\[([^\]]+)\]\((https?://[^\)]+)\)"#,
            with: "$1",
            options: .regularExpression
        )

        // Remove bare inline URLs so TTS doesn't read raw URLs aloud
        s = s.replacingOccurrences(
            of: #"https?://\S+"#,
            with: "",
            options: .regularExpression
        )

        // Remove inline code fences / markdown emphasis
        s = s.replacingOccurrences(of: "**", with: "")
        s = s.replacingOccurrences(of: "__", with: "")
        s = s.replacingOccurrences(of: "`", with: "")

        // Collapse duplicate punctuation & whitespace
        s = collapseSpaces(s)
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func hasSubstantiveSpeech(_ text: String) -> Bool {
        let alphaNumCount = text.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.count
        return alphaNumCount >= 3
    }

    private static func collapseSpaces(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+([,\.\!\?;:])"#, with: "$1", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func truncateNaturally(_ text: String, maxLength: Int) -> String {
        guard text.count > maxLength else { return text }

        let limitIdx = text.index(text.startIndex, offsetBy: maxLength)
        let prefix = String(text[..<limitIdx])

        // Prefer ending cleanly on the last sentence boundary past 45% of cap
        let minSentenceLen = Int(Double(maxLength) * 0.45)
        if let boundary = prefix.lastIndex(where: { $0 == "." || $0 == "!" || $0 == "?" }) {
            let endIdx = prefix.index(after: boundary)
            let candidate = String(prefix[..<endIdx]).trimmingCharacters(in: .whitespaces)
            if candidate.count >= minSentenceLen && candidate.count <= maxLength {
                return candidate
            }
        }

        // Otherwise break cleanly at last word boundary and append ellipsis
        let ellipsisBudget = max(1, maxLength - 1)
        let cutIdx = text.index(text.startIndex, offsetBy: ellipsisBudget)
        let rawSlice = String(text[..<cutIdx])
        if let lastSpace = rawSlice.lastIndex(of: " "),
           rawSlice.distance(from: rawSlice.startIndex, to: lastSpace) >= max(8, ellipsisBudget / 2)
        {
            let trimmed = String(rawSlice[..<lastSpace])
                .trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(.init(charactersIn: ",;:-")))
            return "\(trimmed)…"
        }
        return "\(rawSlice.trimmingCharacters(in: .whitespacesAndNewlines))…"
    }
}

// MARK: - Thread-Safe Native Microphone Capture (AVAudioEngine + AVAudioConverter)

private struct VoiceCaptureMetrics: Sendable {
    let level: Float
    let hasDetectedSpeech: Bool
    let silenceDuration: TimeInterval
    let elapsedDuration: TimeInterval
    let sampleCount: Int
}

private final class VoiceCaptureBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var samples: [Int16] = []
    private var latestLevel: Float = 0
    private var hasDetectedSpeech = false
    private var accumulatedSpeechSeconds: TimeInterval = 0
    private var lastSpeechTime: TimeInterval?
    private let startTime: TimeInterval
    private let maxSamples: Int

    // VAD constants (16 kHz mono)
    private let speechLevelThreshold: Float = 0.16
    private let minSpeechSeconds: TimeInterval = 0.14

    init(maxDurationSeconds: Int = 60) {
        self.startTime = ProcessInfo.processInfo.systemUptime
        self.maxSamples = VoiceAudioCodec.targetSampleRate * maxDurationSeconds
        self.samples.reserveCapacity(VoiceAudioCodec.targetSampleRate * 8)
    }

    func append(pcm16 chunk: [Int16]) {
        guard !chunk.isEmpty else { return }

        // Compute RMS on the audio thread before taking the lock
        var sumSq: Double = 0
        for s in chunk {
            let norm = Double(s) / 32768.0
            sumSq += norm * norm
        }
        let rms = Float(sqrt(sumSq / Double(chunk.count)))
        let level = VoiceAudioCodec.normalizedMeterLevel(fromRms: rms)
        let chunkDuration = Double(chunk.count) / Double(VoiceAudioCodec.targetSampleRate)
        let now = ProcessInfo.processInfo.systemUptime

        lock.lock()
        defer { lock.unlock() }

        let remaining = maxSamples - samples.count
        if remaining > 0 {
            if chunk.count <= remaining {
                samples.append(contentsOf: chunk)
            } else {
                samples.append(contentsOf: chunk.prefix(remaining))
            }
        }

        // Light smoothing for fluid waveform motion
        latestLevel = max(level, latestLevel * 0.55)

        if level >= speechLevelThreshold {
            accumulatedSpeechSeconds += chunkDuration
            if accumulatedSpeechSeconds >= minSpeechSeconds {
                hasDetectedSpeech = true
                lastSpeechTime = now
            }
        }
    }

    func snapshotMetrics() -> VoiceCaptureMetrics {
        let now = ProcessInfo.processInfo.systemUptime
        lock.lock()
        defer { lock.unlock() }

        let silence: TimeInterval
        if hasDetectedSpeech, let lastSpeech = lastSpeechTime {
            silence = max(0, now - lastSpeech)
        } else {
            silence = 0
        }
        return VoiceCaptureMetrics(
            level: latestLevel,
            hasDetectedSpeech: hasDetectedSpeech,
            silenceDuration: silence,
            elapsedDuration: max(0, now - startTime),
            sampleCount: samples.count
        )
    }

    func drainSamples() -> [Int16] {
        lock.lock()
        defer { lock.unlock() }
        let out = samples
        samples.removeAll(keepingCapacity: false)
        return out
    }
}

private enum VoiceCaptureError: LocalizedError {
    case noAudioInput
    case invalidTargetFormat

    var errorDescription: String? {
        switch self {
        case .noAudioInput:
            "No active microphone input device was found."
        case .invalidTargetFormat:
            "Unable to initialize 16 kHz PCM audio capture format."
        }
    }
}

private final class VoiceAudioCaptureSession: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let captureBuffer = VoiceCaptureBuffer(maxDurationSeconds: 60)
    private var isRunning = false

    func start() throws {
        guard !isRunning else { return }

        #if os(iOS)
        try Self.configureIOSAudioSession()
        #endif

        let inputNode = engine.inputNode
        var inputFormat = inputNode.outputFormat(forBus: 0)
        if inputFormat.sampleRate <= 0 || inputFormat.channelCount == 0 {
            inputFormat = inputNode.inputFormat(forBus: 0)
        }
        guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0 else {
            throw VoiceCaptureError.noAudioInput
        }

        guard let targetFormat = AVAudioFormat(
            commonFormat: .pcmFormatInt16,
            sampleRate: Double(VoiceAudioCodec.targetSampleRate),
            channels: 1,
            interleaved: true
        ) else {
            throw VoiceCaptureError.invalidTargetFormat
        }

        let converter = AVAudioConverter(from: inputFormat, to: targetFormat)
        let bufferStore = self.captureBuffer
        let sourceSampleRate = inputFormat.sampleRate

        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { pcmBuffer, _ in
            guard pcmBuffer.frameLength > 0 else { return }

            if let converter {
                let ratio = Double(VoiceAudioCodec.targetSampleRate) / max(1.0, sourceSampleRate)
                let outCapacity = AVAudioFrameCount(max(128, ceil(Double(pcmBuffer.frameLength) * ratio) + 64))
                if let converted = AVAudioPCMBuffer(pcmFormat: targetFormat, frameCapacity: outCapacity) {
                    var error: NSError?
                    var consumed = false
                    let status = converter.convert(to: converted, error: &error) { _, outStatus in
                        if consumed {
                            outStatus.pointee = .noDataNow
                            return nil
                        }
                        consumed = true
                        outStatus.pointee = .haveData
                        return pcmBuffer
                    }
                    if error == nil,
                       status != .error,
                       converted.frameLength > 0,
                       let int16Ptr = converted.int16ChannelData?[0]
                    {
                        let count = Int(converted.frameLength)
                        let chunk = Array(UnsafeBufferPointer(start: int16Ptr, count: count))
                        bufferStore.append(pcm16: chunk)
                        return
                    }
                }
            }

            // Fallback manual resampling if AVAudioConverter is unavailable on virtual devices
            if let floatPtr = pcmBuffer.floatChannelData?[0] {
                let count = Int(pcmBuffer.frameLength)
                let floats = Array(UnsafeBufferPointer(start: floatPtr, count: count))
                let chunk = VoiceAudioCodec.resampleFloatToInt16(
                    floats,
                    inputSampleRate: sourceSampleRate,
                    targetSampleRate: VoiceAudioCodec.targetSampleRate
                )
                bufferStore.append(pcm16: chunk)
            } else if let int16Ptr = pcmBuffer.int16ChannelData?[0] {
                let count = Int(pcmBuffer.frameLength)
                let raw = Array(UnsafeBufferPointer(start: int16Ptr, count: count))
                let floats = raw.map { Float($0) / 32768.0 }
                let chunk = VoiceAudioCodec.resampleFloatToInt16(
                    floats,
                    inputSampleRate: sourceSampleRate,
                    targetSampleRate: VoiceAudioCodec.targetSampleRate
                )
                bufferStore.append(pcm16: chunk)
            }
        }

        engine.prepare()
        try engine.start()
        isRunning = true
    }

    func metrics() -> VoiceCaptureMetrics {
        captureBuffer.snapshotMetrics()
    }

    func stopAndDrain() -> [Int16] {
        if isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
            engine.reset()
            isRunning = false
        }
        return captureBuffer.drainSamples()
    }

    #if os(iOS)
    static func configureIOSAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
            .playAndRecord,
            mode: .voiceChat,
            options: [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP]
        )
        try session.setActive(true, options: .notifyOthersOnDeactivation)
    }

    static func deactivateIOSAudioSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    #endif
}

private final class VoicePlayerDelegate: NSObject, AVAudioPlayerDelegate, @unchecked Sendable {
    private let onFinish: @Sendable (Bool) -> Void

    init(onFinish: @escaping @Sendable (Bool) -> Void) {
        self.onFinish = onFinish
        super.init()
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        onFinish(flag)
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: (any Error)?) {
        onFinish(false)
    }
}

// MARK: - Main-Actor Observable Voice Mode Controller

@MainActor
@Observable
public final class VoiceModeController {
    // Public Observable UI State
    public var isOpen = false
    public var inputMode: VoiceInputMode = .idle
    public var state: VoiceModeState = .idle
    public var health: VoiceHealthResponse?
    public var isLoadingHealth = false
    public var micPermissionDenied = false

    public var inputLevel: Float = 0
    public var outputLevel: Float = 0
    public var waveformLevels: [Float] = Array(repeating: 0.04, count: 24)

    public var transcript: String = ""
    public var lastSpokenReply: String = ""
    public var pendingDraftTranscript: String?

    public var lastSttEngine: String?
    public var lastSttLatencyMs: Double?
    public var lastTtsEngine: String?
    public var lastTtsLatencyMs: Double?

    public var activeRoute: ComposerRoute = .direct

    /// Configurable quiescence fallback delay (default 1.8s) for CLIs/shells without OSC 7501 completion signals.
    public var replyQuiescenceNanoseconds: UInt64 = 1_800_000_000

    public var isDictating: Bool {
        inputMode == .dictate && (state == .listening || state == .transcribing)
    }

    public var isLiveVoiceActive: Bool {
        isOpen && inputMode == .liveConversation
    }

    // Persisted Preferences
    public var selectedVoiceId: String {
        didSet { defaults.set(selectedVoiceId, forKey: Keys.selectedVoiceId) }
    }

    public var selectedTtsModel: String {
        didSet { defaults.set(selectedTtsModel, forKey: Keys.selectedTtsModel) }
    }

    public var handsFreeLoop: Bool {
        didSet { defaults.set(handsFreeLoop, forKey: Keys.handsFreeLoop) }
    }

    public var autoSpeakReplies: Bool {
        didSet { defaults.set(autoSpeakReplies, forKey: Keys.autoSpeakReplies) }
    }

    public var autoSend: Bool {
        didSet { defaults.set(autoSend, forKey: Keys.autoSend) }
    }

    public var speechSpeed: Double {
        didSet { defaults.set(speechSpeed, forKey: Keys.speechSpeed) }
    }

    // Wave 2B: Voice Engine Config, Custom Vocabulary/Cleanup & Standalone Apple Speech
    public var voiceConfig: VoiceConfigSnapshot = .default
    public var selectedEngine: VoiceEngineMode {
        didSet { defaults.set(selectedEngine.rawValue, forKey: Keys.selectedEngine) }
    }
    public var localVoiceHistory: [VoiceHistoryEntry] = []

    public var effectiveVoiceHistory: [VoiceHistoryEntry] {
        if let store, !store.voiceHistory.isEmpty {
            return store.voiceHistory
        }
        return localVoiceHistory
    }

    public var availableVoiceEngines: [VoiceEngineMode] {
        var list: [VoiceEngineMode] = [.native]
        if voiceConfig.hexAvailable {
            list.append(.hexLocal)
        }
        list.append(.bluebox)
        return list
    }

    // Internal Dependencies & Tasks
    weak var store: VibemuxStore?
    private let defaults: UserDefaults

    private var captureSession: VoiceAudioCaptureSession?
    private var capturePollTask: Task<Void, Never>?

    private var audioPlayer: AVAudioPlayer?
    private var playerDelegate: VoicePlayerDelegate?
    private var playbackMeterTask: Task<Void, Never>?
    private var activeWorkTask: Task<Void, Never>?

    // Agent Reply Tracking (Live Conversation ONLY)
    private var waitingSessionId: String?
    private var baselineOutput: String = ""
    private var lastSentVoicePrompt: String = ""
    private var sawWorkingTransition = false
    private var lastObservedText: String = ""
    private var lastObservedOscMessage: String = ""
    private var replySettleTask: Task<Void, Never>?
    private var waitingTimeoutTask: Task<Void, Never>?

    private enum Keys {
        static let selectedVoiceId = "dev.vibemux.apple.voice.selectedVoiceId"
        static let selectedTtsModel = "dev.vibemux.apple.voice.selectedTtsModel"
        static let handsFreeLoop = "dev.vibemux.apple.voice.handsFreeLoop"
        static let autoSpeakReplies = "dev.vibemux.apple.voice.autoSpeakReplies"
        static let autoSend = "dev.vibemux.apple.voice.autoSend"
        static let speechSpeed = "dev.vibemux.apple.voice.speechSpeed"
        static let selectedEngine = "dev.vibemux.apple.voice.selectedEngine"
    }

    public static let fallbackVoices: [VoiceOption] = [
        VoiceOption(id: "am_michael", name: "Michael", description: "Warm studio male", language: "en", engine: "kokoro"),
        VoiceOption(id: "af_heart", name: "Heart", description: "Natural expressive female", language: "en", engine: "kokoro"),
        VoiceOption(id: "am_puck", name: "Puck", description: "Crisp energetic male", language: "en", engine: "kokoro"),
        VoiceOption(id: "bf_isabella", name: "Isabella", description: "Calm British female", language: "en-gb", engine: "kokoro"),
    ]

    public static let fallbackTtsModels: [String] = ["paradee-8m", "kokoro-82m"]

    private static let autoStopSilenceSeconds: TimeInterval = 1.35
    private static let dictateAutoStopSilenceSeconds: TimeInterval = 1.65
    private static let maxCaptureSeconds: TimeInterval = 60.0

    public init(store: VibemuxStore? = nil, defaults: UserDefaults = .standard) {
        self.store = store
        self.defaults = defaults
        self.selectedVoiceId = defaults.string(forKey: Keys.selectedVoiceId)?.nilIfEmpty ?? "am_michael"
        self.selectedTtsModel = defaults.string(forKey: Keys.selectedTtsModel)?.nilIfEmpty ?? "paradee-8m"
        self.handsFreeLoop = defaults.object(forKey: Keys.handsFreeLoop) as? Bool ?? true
        self.autoSpeakReplies = defaults.object(forKey: Keys.autoSpeakReplies) as? Bool ?? true
        self.autoSend = defaults.object(forKey: Keys.autoSend) as? Bool ?? true
        let savedSpeed = defaults.double(forKey: Keys.speechSpeed)
        self.speechSpeed = savedSpeed > 0 ? savedSpeed : 1.0
        if let rawEngine = defaults.string(forKey: Keys.selectedEngine),
           let parsed = VoiceEngineMode(rawValue: rawEngine)
        {
            self.selectedEngine = parsed
        } else {
            self.selectedEngine = .native
        }
    }

    public func applyVoiceConfig(_ config: VoiceConfigSnapshot) {
        self.voiceConfig = config
        if config.engine == .hexLocal && !config.hexAvailable {
            self.selectedEngine = .native
        } else {
            self.selectedEngine = config.engine
        }
    }

    public func selectVoiceEngine(_ engine: VoiceEngineMode) {
        if engine == .hexLocal && !voiceConfig.hexAvailable {
            selectedEngine = .native
            return
        }
        selectedEngine = engine
        if let store {
            Task { _ = await store.updateVoiceConfig(engine: engine) }
        }
    }

    public func applyLocalVocabularyAndCleanup(to rawText: String, appOrProject: String = "") -> String {
        voiceConfig.applyTextPipeline(to: rawText, appOrProject: appOrProject)
    }

    public func fetchHistory(query: String? = nil) async {
        if let store {
            await store.fetchVoiceHistory(query: query)
            self.localVoiceHistory = store.voiceHistory
        }
    }

    // MARK: - Derived Display Properties

    public var availableVoices: [VoiceOption] {
        if let live = health?.voices, !live.isEmpty {
            return live
        }
        return Self.fallbackVoices
    }

    public var availableTtsModels: [String] {
        if let live = health?.ttsModels, !live.isEmpty {
            return live
        }
        return Self.fallbackTtsModels
    }

    public var selectedVoiceDisplayName: String {
        if let match = availableVoices.first(where: { $0.id == selectedVoiceId }) {
            return match.name
        }
        return Self.friendlyVoiceLabel(for: selectedVoiceId)
    }

    public var activeAudioLevel: Float {
        switch state {
        case .listening: inputLevel
        case .speaking: outputLevel
        default: 0
        }
    }

    public static func friendlyModelLabel(for modelId: String) -> String {
        let lower = modelId.lowercased()
        switch lower {
        case "paradee-8m": return "Paradee-8M"
        case "kokoro-82m": return "Kokoro-82M"
        case "phonon-2": return "Phonon-2"
        default:
            return modelId
                .split(separator: "-")
                .map { part in
                    let str = String(part)
                    if str.allSatisfy({ $0.isNumber || $0 == "m" || $0 == "M" || $0 == "b" || $0 == "B" }) {
                        return str.uppercased()
                    }
                    return str.prefix(1).uppercased() + str.dropFirst()
                }
                .joined(separator: "-")
        }
    }

    public static func friendlyVoiceLabel(for voiceId: String) -> String {
        let parts = voiceId.split(separator: "_")
        let raw = parts.count >= 2 ? String(parts[1]) : voiceId
        return raw.prefix(1).uppercased() + raw.dropFirst()
    }

    // MARK: - Public Lifecycle & Controls

    /// Toggles fast local Bluebox STT dictation directly into the composer TextField (NEVER speaks back or opens Live Voice overlay).
    public func toggleDictate() {
        if inputMode == .dictate {
            switch state {
            case .listening:
                stopListeningAndTranscribe()
            case .transcribing:
                cancelDictate()
            default:
                cancelDictate()
            }
        } else {
            startDictate()
        }
    }

    /// Begins fast inline Dictate STT recording into the composer box.
    public func startDictate() {
        if isOpen {
            close()
        }
        stopAllAudioAndWatchers()
        inputMode = .dictate
        isOpen = false
        PlatformHaptics.lightImpact()

        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            guard let self else { return }
            if self.health?.available != true {
                let ok = await self.refreshHealth(surfaceErrorsInState: false)
                guard !Task.isCancelled, self.inputMode == .dictate else { return }
                if !ok {
                    let msg = self.health?.error?.nilIfEmpty ?? "Bluebox Voice OS is offline — start Bluebox on :4290 to dictate."
                    self.inputMode = .idle
                    self.state = .idle
                    self.store?.showBanner(.error, msg)
                    return
                }
            }
            guard !Task.isCancelled, self.inputMode == .dictate else { return }
            await self.startListening(for: .dictate)
        }
    }

    public func cancelDictate() {
        guard inputMode == .dictate else { return }
        stopAllAudioAndWatchers()
        inputMode = .idle
        state = .idle
        #if os(iOS)
        VoiceAudioCaptureSession.deactivateIOSAudioSession()
        #endif
    }

    /// Toggles full two-way Conversational Live Voice Mode (Waveform icon / ⇧⌘V).
    public func toggleLiveVoice(route: ComposerRoute? = nil) {
        if let route {
            activeRoute = route
        }
        if isOpen && inputMode == .liveConversation {
            close()
        } else {
            open(autoStartListening: true)
        }
    }

    public func toggleOpen(route: ComposerRoute? = nil) {
        toggleLiveVoice(route: route)
    }

    public func open(autoStartListening: Bool = true) {
        if inputMode == .dictate {
            cancelDictate()
        }
        inputMode = .liveConversation
        withAnimation(.spring(response: 0.30, dampingFraction: 0.86)) {
            isOpen = true
        }
        PlatformHaptics.lightImpact()
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            guard let self else { return }
            let ok = await self.refreshHealth(surfaceErrorsInState: true)
            guard !Task.isCancelled, self.isOpen, self.inputMode == .liveConversation else { return }
            if ok && autoStartListening {
                await self.startListening(for: .liveConversation)
            }
        }
    }

    public func close() {
        stopAllAudioAndWatchers()
        withAnimation(.spring(response: 0.24, dampingFraction: 0.88)) {
            isOpen = false
            inputMode = .idle
            state = .idle
        }
        #if os(iOS)
        VoiceAudioCaptureSession.deactivateIOSAudioSession()
        #endif
    }

    /// Cancels any active capture, transcription, wait, or speech; closes Voice Mode if already idle.
    public func cancel() {
        if inputMode == .dictate {
            cancelDictate()
            return
        }
        if state == .idle {
            close()
            return
        }
        stopAllAudioAndWatchers()
        state = .idle
    }

    @discardableResult
    public func refreshHealth(surfaceErrorsInState: Bool = true) async -> Bool {
        guard let store else { return false }
        isLoadingHealth = true
        defer { isLoadingHealth = false }

        do {
            let response = try await store.client.fetchVoiceHealth()
            self.health = response
            reconcileDefaults(with: response)
            if !response.available {
                let reason = response.error?.nilIfEmpty ?? "Bluebox Voice OS is offline at \(response.blueboxUrl.isEmpty ? "127.0.0.1:4290" : response.blueboxUrl)."
                if surfaceErrorsInState {
                    self.state = .error(reason)
                }
                return false
            }
            if case .error = state, !micPermissionDenied {
                state = .idle
            }
            return true
        } catch {
            if surfaceErrorsInState {
                self.state = .error(error.localizedDescription)
            }
            return false
        }
    }

    public func primaryActionTapped() {
        PlatformHaptics.lightImpact()
        if inputMode == .dictate {
            toggleDictate()
            return
        }
        switch state {
        case .idle, .error:
            activeWorkTask?.cancel()
            activeWorkTask = Task { [weak self] in
                guard let self else { return }
                if self.health?.available != true {
                    let ok = await self.refreshHealth(surfaceErrorsInState: true)
                    guard ok else { return }
                }
                await self.startListening(for: .liveConversation)
            }
        case .listening:
            stopListeningAndTranscribe()
        case .speaking:
            bargeInAndListen()
        case .transcribing, .waitingForAgent:
            cancel()
        }
    }

    public func bargeInAndListen() {
        guard isOpen && inputMode == .liveConversation else { return }
        PlatformHaptics.lightImpact()
        stopPlaybackOnly()
        cancelReplyWatchers()
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            await self?.startListening(for: .liveConversation)
        }
    }

    public func startListening() async {
        await startListening(for: inputMode == .dictate ? .dictate : .liveConversation)
    }

    public func startListening(for mode: VoiceInputMode) async {
        switch mode {
        case .idle:
            return
        case .dictate:
            guard !isOpen, inputMode == .dictate else { return }
        case .liveConversation:
            guard isOpen, inputMode == .liveConversation else { return }
        }

        stopAllAudioAndWatchers()

        let permitted = await requestMicrophonePermission()
        guard !Task.isCancelled else { return }
        if mode == .dictate, (isOpen || inputMode != .dictate) { return }
        if mode == .liveConversation, (!isOpen || inputMode != .liveConversation) { return }

        guard permitted else {
            micPermissionDenied = true
            #if os(macOS)
            let denialMessage = "Microphone permission denied. Enable Vibemux in Privacy & Security → Microphone."
            #else
            let denialMessage = "Microphone permission denied. Enable Microphone access in iOS Settings."
            #endif
            if mode == .dictate {
                inputMode = .idle
                state = .idle
                store?.showBanner(.error, denialMessage)
            } else {
                state = .error(denialMessage)
            }
            return
        }
        micPermissionDenied = false

        let session = VoiceAudioCaptureSession()
        do {
            try session.start()
        } catch {
            if mode == .dictate {
                inputMode = .idle
                state = .idle
                store?.showBanner(.error, error.localizedDescription)
            } else {
                state = .error(error.localizedDescription)
            }
            return
        }

        self.captureSession = session
        self.inputLevel = 0
        self.outputLevel = 0
        self.resetWaveform(baseline: 0.06)
        self.state = .listening

        capturePollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 50_000_000)
                guard let self, !Task.isCancelled else { return }
                guard self.state == .listening, let activeCapture = self.captureSession else { return }

                let m = activeCapture.metrics()
                self.inputLevel = m.level
                self.pushWaveformLevel(max(0.05, m.level))

                // Auto-Silence VAD (both Dictate & Hands-Free Live Voice) or safety cap at 60s
                let silenceThreshold = mode == .dictate
                    ? Self.dictateAutoStopSilenceSeconds
                    : Self.autoStopSilenceSeconds
                let autoStopEnabled = mode == .dictate || self.handsFreeLoop
                let silenceTriggered = autoStopEnabled
                    && m.hasDetectedSpeech
                    && m.silenceDuration >= silenceThreshold
                let maxLengthReached = m.elapsedDuration >= Self.maxCaptureSeconds

                if silenceTriggered || maxLengthReached {
                    self.stopListeningAndTranscribe()
                    return
                }
            }
        }
    }

    public func stopListeningAndTranscribe() {
        capturePollTask?.cancel()
        capturePollTask = nil

        let mode = inputMode
        guard let capture = captureSession else {
            if state == .listening {
                state = .idle
                if mode == .dictate {
                    inputMode = .idle
                }
            }
            return
        }
        captureSession = nil
        let pcmSamples = capture.stopAndDrain()
        inputLevel = 0

        // Require at least ~200ms of audio before hitting STT
        guard pcmSamples.count >= 3_200 else {
            resetWaveform(baseline: 0.04)
            state = .idle
            if mode == .dictate {
                inputMode = .idle
                #if os(iOS)
                VoiceAudioCaptureSession.deactivateIOSAudioSession()
                #endif
            }
            return
        }

        let wavData = VoiceAudioCodec.encodePcm16Wav(
            samples: pcmSamples,
            sampleRate: VoiceAudioCodec.targetSampleRate,
            channels: 1
        )

        state = .transcribing
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            await self?.runTranscriptionAndDispatch(wavData: wavData, mode: mode)
        }
    }

    public func testVoice() {
        PlatformHaptics.lightImpact()
        stopAllAudioAndWatchers()
        let sample = "Vibemux voice mode is live."
        lastSpokenReply = sample
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            guard let self else { return }
            if self.health == nil {
                _ = await self.refreshHealth(surfaceErrorsInState: true)
            }
            await self.synthesizeAndSpeak(text: sample, resumeListeningAfter: false)
        }
    }

    public func speakLatestReply() {
        guard let store else { return }
        PlatformHaptics.lightImpact()
        stopAllAudioAndWatchers()

        let textToSpeak: String
        if let session = store.selectedSession {
            let extracted = VoiceReplyFormatter.extractSpokenReply(
                before: "",
                after: store.effectiveText(for: session),
                oscMessage: store.effectiveOscMessage(for: session)
            )
            textToSpeak = extracted.isEmpty ? lastSpokenReply : extracted
        } else {
            textToSpeak = lastSpokenReply
        }

        let trimmed = textToSpeak.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            state = .error("No agent reply available to speak yet.")
            return
        }

        lastSpokenReply = trimmed
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            await self?.synthesizeAndSpeak(text: trimmed, resumeListeningAfter: false)
        }
    }

    public func openMicrophoneSettings() {
        #if os(macOS)
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
            NSWorkspace.shared.open(url)
        }
        #elseif os(iOS)
        if let url = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(url)
        }
        #endif
    }

    // MARK: - Session Output Observer (Duplex Agent Reply Loop — Live Conversation ONLY)

    public func beginWaitingForAgentReply(sessionId: String, baseline: String, prompt: String = "") {
        guard isOpen, inputMode == .liveConversation else { return }
        cancelReplyWatchers()
        waitingSessionId = sessionId
        baselineOutput = baseline
        lastSentVoicePrompt = prompt
        lastObservedText = baseline
        lastObservedOscMessage = ""
        sawWorkingTransition = false
        state = .waitingForAgent
        armWaitingTimeout(for: sessionId)
    }

    public func handleSessionUpdate(
        sessionId: String,
        text: String,
        status: SessionDisplayStatus,
        oscState: Osc7501State,
        oscMessage: String
    ) {
        // Strict isolation: Dictate mode NEVER watches session output or speaks back!
        guard isOpen,
              inputMode == .liveConversation,
              state == .waitingForAgent,
              waitingSessionId == sessionId
        else { return }

        if status == .working || oscState == .working {
            sawWorkingTransition = true
        }

        let textChanged = (text != lastObservedText) && (text != baselineOutput)
        if textChanged {
            lastObservedText = text
        }
        lastObservedOscMessage = oscMessage

        let extracted = VoiceReplyFormatter.extractSpokenReply(
            before: baselineOutput,
            after: text,
            oscMessage: oscMessage,
            userPrompt: lastSentVoicePrompt
        )

        let explicitCompletion = (status == .done || status == .blocked || oscState == .done || oscState == .blocked)
            || (sawWorkingTransition && (status == .idle || oscState == .idle))

        if explicitCompletion && !extracted.isEmpty {
            triggerSpokenReply(extracted)
            return
        }

        // Quiescence fallback (~1.8s after new non-empty output chunks arrive):
        // Works reliably even for standard Claude/Codex/Shell sessions without OSC 7501 completion signals!
        if textChanged && !extracted.isEmpty {
            replySettleTask?.cancel()
            let settleNs = replyQuiescenceNanoseconds
            replySettleTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: settleNs)
                guard let self, !Task.isCancelled else { return }
                guard self.isOpen,
                      self.inputMode == .liveConversation,
                      self.state == .waitingForAgent,
                      self.waitingSessionId == sessionId
                else { return }

                let latestText: String
                let latestOsc: String
                if let store = self.store, let session = store.sessions.first(where: { $0.id == sessionId }) {
                    let storeText = store.effectiveText(for: session)
                    latestText = storeText.count >= self.lastObservedText.count ? storeText : self.lastObservedText
                    let storeOsc = store.effectiveOscMessage(for: session)
                    latestOsc = storeOsc.isEmpty ? self.lastObservedOscMessage : storeOsc
                } else {
                    latestText = self.lastObservedText
                    latestOsc = self.lastObservedOscMessage
                }

                let finalReply = VoiceReplyFormatter.extractSpokenReply(
                    before: self.baselineOutput,
                    after: latestText,
                    oscMessage: latestOsc,
                    userPrompt: self.lastSentVoicePrompt
                )
                if !finalReply.isEmpty {
                    self.triggerSpokenReply(finalReply)
                }
            }
        }
    }

    // MARK: - Internal Pipeline

    private func runTranscriptionAndDispatch(wavData: Data, mode: VoiceInputMode) async {
        let projectLabel = store?.selectedProject?.name ?? store?.selectedSession?.projectId ?? ""
        let approxDurationMs = Double(max(0, wavData.count - 44)) / (Double(VoiceAudioCodec.targetSampleRate) * 2.0) * 1000.0
        let startTs = Date()

        do {
            let resolvedText: String
            switch selectedEngine {
            case .hexLocal where voiceConfig.hexAvailable:
                if let store {
                    do {
                        let res = try await store.transcribeWithDaemonHex(
                            audioWavData: wavData,
                            appOrProject: projectLabel,
                            durationMs: approxDurationMs
                        )
                        self.lastSttEngine = res.engine ?? "hex-local"
                        self.lastSttLatencyMs = res.durationMs ?? (Date().timeIntervalSince(startTs) * 1000.0)
                        resolvedText = res.text
                    } catch {
                        // Clean fallback to on-device Apple Speech
                        let nativeRaw = try await transcribeWithAppleSpeech(wavData: wavData)
                        self.lastSttEngine = "native-fallback"
                        self.lastSttLatencyMs = Date().timeIntervalSince(startTs) * 1000.0
                        resolvedText = applyLocalVocabularyAndCleanup(to: nativeRaw, appOrProject: projectLabel)
                        if !nativeRaw.isEmpty {
                            if let entry = await store.logNativeDictation(rawText: nativeRaw, appOrProject: projectLabel, durationMs: approxDurationMs) {
                                localVoiceHistory.insert(entry, at: 0)
                            }
                        }
                    }
                } else {
                    let nativeRaw = try await transcribeWithAppleSpeech(wavData: wavData)
                    self.lastSttEngine = "native"
                    self.lastSttLatencyMs = Date().timeIntervalSince(startTs) * 1000.0
                    resolvedText = applyLocalVocabularyAndCleanup(to: nativeRaw, appOrProject: projectLabel)
                }

            case .bluebox:
                if let store {
                    do {
                        let sttModel = health?.defaultSttModel.nilIfEmpty
                        let response = try await store.client.transcribeVoice(wavData: wavData, model: sttModel)
                        self.lastSttEngine = response.engine ?? sttModel ?? "bluebox"
                        self.lastSttLatencyMs = response.latencyMs
                        resolvedText = applyLocalVocabularyAndCleanup(to: response.text, appOrProject: projectLabel)
                    } catch {
                        let nativeRaw = try await transcribeWithAppleSpeech(wavData: wavData)
                        self.lastSttEngine = "native-fallback"
                        self.lastSttLatencyMs = Date().timeIntervalSince(startTs) * 1000.0
                        resolvedText = applyLocalVocabularyAndCleanup(to: nativeRaw, appOrProject: projectLabel)
                        if !nativeRaw.isEmpty {
                            _ = await store.logNativeDictation(rawText: nativeRaw, appOrProject: projectLabel, durationMs: approxDurationMs)
                        }
                    }
                } else {
                    let nativeRaw = try await transcribeWithAppleSpeech(wavData: wavData)
                    self.lastSttEngine = "native"
                    self.lastSttLatencyMs = Date().timeIntervalSince(startTs) * 1000.0
                    resolvedText = applyLocalVocabularyAndCleanup(to: nativeRaw, appOrProject: projectLabel)
                }

            case .native, .hexLocal:
                let nativeRaw = try await transcribeWithAppleSpeech(wavData: wavData)
                self.lastSttEngine = "native"
                self.lastSttLatencyMs = Date().timeIntervalSince(startTs) * 1000.0
                resolvedText = applyLocalVocabularyAndCleanup(to: nativeRaw, appOrProject: projectLabel)
                if !nativeRaw.isEmpty, let store {
                    if let entry = await store.logNativeDictation(rawText: nativeRaw, appOrProject: projectLabel, durationMs: approxDurationMs) {
                        localVoiceHistory.insert(entry, at: 0)
                    }
                }
            }

            guard !Task.isCancelled else { return }
            let cleaned = resolvedText.trimmingCharacters(in: .whitespacesAndNewlines)
            await processTranscribedText(cleaned, mode: mode)
        } catch {
            guard !Task.isCancelled else { return }
            if mode == .dictate {
                inputMode = .idle
                state = .idle
                store?.showBanner(.error, error.localizedDescription)
                #if os(iOS)
                VoiceAudioCaptureSession.deactivateIOSAudioSession()
                #endif
            } else {
                state = .error(error.localizedDescription)
            }
        }
    }

    /// 100% standalone on-device Apple Speech recognition from a PCM16 WAV buffer (zero external binaries).
    private func transcribeWithAppleSpeech(wavData: Data) async throws -> String {
        let authStatus = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { status in
                continuation.resume(returning: status)
            }
        }
        guard authStatus == .authorized else {
            throw NSError(
                domain: "VibemuxVoice",
                code: 401,
                userInfo: [NSLocalizedDescriptionKey: "Speech Recognition permission is required for Native Apple Speech."]
            )
        }

        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("vibemux-dictate-\(UUID().uuidString).wav")
        try wavData.write(to: tempURL, options: .atomic)
        defer { try? FileManager.default.removeItem(at: tempURL) }

        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "en-US")) ?? SFSpeechRecognizer(),
              recognizer.isAvailable
        else {
            throw NSError(
                domain: "VibemuxVoice",
                code: 503,
                userInfo: [NSLocalizedDescriptionKey: "On-device Apple Speech recognizer is currently unavailable."]
            )
        }

        let request = SFSpeechURLRecognitionRequest(url: tempURL)
        request.shouldReportPartialResults = false
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }

        return try await withCheckedThrowingContinuation { continuation in
            var resumed = false
            recognizer.recognitionTask(with: request) { result, error in
                guard !resumed else { return }
                if let error {
                    resumed = true
                    continuation.resume(throwing: error)
                } else if let result, result.isFinal {
                    resumed = true
                    continuation.resume(returning: result.bestTranscription.formattedString)
                }
            }
        }
    }

    /// Processes a completed STT transcript strictly according to `VoiceInputMode` (`.dictate` inserts into composer ONLY; `.liveConversation` sends & speaks back).
    public func processTranscribedText(_ rawText: String, mode: VoiceInputMode) async {
        let projectLabel = store?.selectedProject?.name ?? store?.selectedSession?.projectId ?? ""
        let cleaned = applyLocalVocabularyAndCleanup(to: rawText, appOrProject: projectLabel)

        switch mode {
        case .idle:
            state = .idle
            return

        case .dictate:
            // Dictate NEVER opens the full studio overlay, NEVER auto-sends, and NEVER speaks back!
            if !cleaned.isEmpty {
                transcript = cleaned
                pendingDraftTranscript = cleaned
                PlatformHaptics.success()
            }
            inputMode = .idle
            state = .idle
            #if os(iOS)
            VoiceAudioCaptureSession.deactivateIOSAudioSession()
            #endif
            return

        case .liveConversation:
            guard isOpen, inputMode == .liveConversation else { return }

            guard !cleaned.isEmpty else {
                transcript = ""
                if handsFreeLoop {
                    try? await Task.sleep(nanoseconds: 350_000_000)
                    guard !Task.isCancelled, isOpen, inputMode == .liveConversation else { return }
                    await startListening(for: .liveConversation)
                } else {
                    state = .idle
                }
                return
            }

            transcript = cleaned
            PlatformHaptics.success()

            if autoSend, let store, let session = store.selectedSession, !session.archived {
                let finalPrompt = activeRoute.composePrompt(cleaned) ?? cleaned
                let baseline = store.effectiveText(for: session)

                if autoSpeakReplies {
                    beginWaitingForAgentReply(sessionId: session.id, baseline: baseline, prompt: finalPrompt)
                } else {
                    state = .idle
                }

                await store.sendPrompt(text: finalPrompt, mode: .auto)

                if autoSpeakReplies,
                   state == .waitingForAgent,
                   let refreshedSession = store.sessions.first(where: { $0.id == session.id })
                {
                    handleSessionUpdate(
                        sessionId: session.id,
                        text: store.effectiveText(for: refreshedSession),
                        status: store.effectiveStatus(for: refreshedSession),
                        oscState: store.effectiveOscState(for: refreshedSession),
                        oscMessage: store.effectiveOscMessage(for: refreshedSession)
                    )
                } else if !autoSpeakReplies && handsFreeLoop && isOpen && inputMode == .liveConversation {
                    try? await Task.sleep(nanoseconds: 350_000_000)
                    guard !Task.isCancelled, isOpen, inputMode == .liveConversation else { return }
                    await startListening(for: .liveConversation)
                }
            } else {
                pendingDraftTranscript = cleaned
                state = .idle
            }
        }
    }

    private func armWaitingTimeout(for sessionId: String) {
        waitingTimeoutTask?.cancel()
        waitingTimeoutTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 90_000_000_000)
            guard let self, !Task.isCancelled else { return }
            guard self.state == .waitingForAgent, self.waitingSessionId == sessionId else { return }
            self.cancelReplyWatchers()
            self.state = .idle
        }
    }

    private func triggerSpokenReply(_ reply: String) {
        guard isOpen, inputMode == .liveConversation else { return }
        cancelReplyWatchers()
        lastSpokenReply = reply
        let shouldResume = handsFreeLoop
        activeWorkTask?.cancel()
        activeWorkTask = Task { [weak self] in
            await self?.synthesizeAndSpeak(text: reply, resumeListeningAfter: shouldResume)
        }
    }

    private func synthesizeAndSpeak(text: String, resumeListeningAfter: Bool) async {
        guard let store else {
            state = .idle
            return
        }

        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            state = .idle
            return
        }

        state = .speaking
        outputLevel = 0.08
        resetWaveform(baseline: 0.08)

        do {
            let result = try await store.client.speakVoice(
                text: trimmed,
                voiceId: selectedVoiceId,
                modelId: selectedTtsModel,
                speed: speechSpeed
            )
            guard !Task.isCancelled, isOpen, inputMode == .liveConversation else { return }

            self.lastTtsEngine = result.engine ?? selectedTtsModel
            self.lastTtsLatencyMs = result.latencyMs

            guard !result.audioData.isEmpty else {
                state = .error("Bluebox returned empty audio payload.")
                return
            }

            try playWavAudio(result.audioData, resumeListeningAfter: resumeListeningAfter)
        } catch {
            guard !Task.isCancelled else { return }
            state = .error(error.localizedDescription)
        }
    }

    private func playWavAudio(_ data: Data, resumeListeningAfter: Bool) throws {
        stopPlaybackOnly()

        #if os(iOS)
        try? VoiceAudioCaptureSession.configureIOSAudioSession()
        #endif

        let player = try AVAudioPlayer(data: data)
        player.isMeteringEnabled = true

        let delegate = VoicePlayerDelegate { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.handlePlaybackFinished(resumeListeningAfter: resumeListeningAfter)
            }
        }
        player.delegate = delegate
        player.prepareToPlay()

        self.audioPlayer = player
        self.playerDelegate = delegate
        self.state = .speaking

        guard player.play() else {
            self.audioPlayer = nil
            self.playerDelegate = nil
            throw DaemonClientError.networkError("Unable to start audio playback.")
        }

        playbackMeterTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 45_000_000)
                guard let self, !Task.isCancelled else { return }
                guard self.state == .speaking, let activePlayer = self.audioPlayer, activePlayer.isPlaying else {
                    return
                }
                activePlayer.updateMeters()
                let powerDb = activePlayer.averagePower(forChannel: 0)
                let normalized = max(0, min(1, (powerDb + 48.0) / 44.0))
                self.outputLevel = normalized
                self.pushWaveformLevel(max(0.06, normalized))
            }
        }
    }

    private func handlePlaybackFinished(resumeListeningAfter: Bool) {
        stopPlaybackOnly()
        resetWaveform(baseline: 0.04)

        guard isOpen, inputMode == .liveConversation else {
            state = .idle
            return
        }

        if resumeListeningAfter && handsFreeLoop {
            state = .idle
            activeWorkTask?.cancel()
            activeWorkTask = Task { [weak self] in
                // Brief acoustic echo tail guard before reopening the microphone
                try? await Task.sleep(nanoseconds: 340_000_000)
                guard let self, !Task.isCancelled, self.isOpen, self.inputMode == .liveConversation, self.handsFreeLoop else { return }
                await self.startListening(for: .liveConversation)
            }
        } else {
            state = .idle
        }
    }

    private func requestMicrophonePermission() async -> Bool {
        #if os(macOS)
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized:
            return true
        case .notDetermined:
            return await AVCaptureDevice.requestAccess(for: .audio)
        case .denied, .restricted:
            return false
        @unknown default:
            return false
        }
        #elseif os(iOS)
        switch AVAudioApplication.shared.recordPermission {
        case .granted:
            return true
        case .undetermined:
            return await AVAudioApplication.requestRecordPermission()
        case .denied:
            return false
        @unknown default:
            return false
        }
        #else
        return false
        #endif
    }

    private func reconcileDefaults(with health: VoiceHealthResponse) {
        let hasSavedVoice = defaults.string(forKey: Keys.selectedVoiceId)?.nilIfEmpty != nil
        if !health.voices.isEmpty {
            let currentMatchesLive = health.voices.contains(where: { $0.id == selectedVoiceId })
            if !hasSavedVoice, !health.defaultVoiceId.isEmpty {
                selectedVoiceId = health.defaultVoiceId
            } else if !currentMatchesLive {
                if !health.defaultVoiceId.isEmpty {
                    selectedVoiceId = health.defaultVoiceId
                } else if let heart = health.voices.first(where: { $0.id == "af_heart" }) {
                    selectedVoiceId = heart.id
                } else if let michael = health.voices.first(where: { $0.id == "am_michael" }) {
                    selectedVoiceId = michael.id
                } else if let first = health.voices.first {
                    selectedVoiceId = first.id
                }
            }
        }

        let hasSavedModel = defaults.string(forKey: Keys.selectedTtsModel)?.nilIfEmpty != nil
        if !health.ttsModels.isEmpty {
            if !hasSavedModel, !health.defaultTtsModel.isEmpty {
                selectedTtsModel = health.defaultTtsModel
            } else if !health.ttsModels.contains(selectedTtsModel) {
                if !health.defaultTtsModel.isEmpty {
                    selectedTtsModel = health.defaultTtsModel
                } else if let first = health.ttsModels.first {
                    selectedTtsModel = first
                }
            }
        }
    }

    private func pushWaveformLevel(_ level: Float) {
        var next = waveformLevels
        if next.count >= 24 {
            next.removeFirst()
        }
        next.append(max(0.04, min(1.0, level)))
        waveformLevels = next
    }

    private func resetWaveform(baseline: Float) {
        waveformLevels = Array(repeating: baseline, count: 24)
    }

    private func stopPlaybackOnly() {
        playbackMeterTask?.cancel()
        playbackMeterTask = nil
        audioPlayer?.stop()
        audioPlayer = nil
        playerDelegate = nil
        outputLevel = 0
    }

    private func cancelReplyWatchers() {
        replySettleTask?.cancel()
        replySettleTask = nil
        waitingTimeoutTask?.cancel()
        waitingTimeoutTask = nil
        waitingSessionId = nil
        sawWorkingTransition = false
        lastSentVoicePrompt = ""
        lastObservedText = ""
        lastObservedOscMessage = ""
    }

    private func stopAllAudioAndWatchers() {
        activeWorkTask?.cancel()
        activeWorkTask = nil
        capturePollTask?.cancel()
        capturePollTask = nil
        if let capture = captureSession {
            _ = capture.stopAndDrain()
            captureSession = nil
        }
        inputLevel = 0
        stopPlaybackOnly()
        cancelReplyWatchers()
        resetWaveform(baseline: 0.04)
    }
}

private extension String {
    var nilIfEmpty: String? {
        isEmpty ? nil : self
    }
}
