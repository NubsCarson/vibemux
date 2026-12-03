import Foundation

// MARK: - Window Glass Domain Models (Matches @vibemux/daemon Locked Milestone 1 Contract)

public enum GlassSourceKind: String, Codable, Sendable, Hashable {
    case syntheticInApp = "synthetic_in_app"
    case externalWindow = "external_window"

    public var displayName: String {
        switch self {
        case .syntheticInApp: "Synthetic In-App Window"
        case .externalWindow: "External Window"
        }
    }
}

public enum GlassCodec: String, Codable, Sendable, Hashable, CaseIterable, Identifiable {
    case h264
    case hevc

    public var id: String { rawValue }

    public var wireId: UInt8 {
        switch self {
        case .h264: 1
        case .hevc: 2
        }
    }

    public init?(wireId: UInt8) {
        switch wireId {
        case 1: self = .h264
        case 2: self = .hevc
        default: return nil
        }
    }

    public var displayName: String {
        switch self {
        case .h264: "H.264"
        case .hevc: "HEVC"
        }
    }
}

public enum GlassSessionStatus: String, Codable, Sendable, Hashable {
    case watching
    case controlled
    case stopped

    public var displayName: String {
        switch self {
        case .watching: "Watching"
        case .controlled: "Controlled"
        case .stopped: "Stopped"
        }
    }
}

public enum GlassStopReason: String, Codable, Sendable, Hashable {
    case hostStopped = "host_stopped"
    case controllerStopped = "controller_stopped"
    case screenLocked = "screen_locked"
    case windowClosed = "window_closed"
    case daemonShutdown = "daemon_shutdown"

    public var displayName: String {
        switch self {
        case .hostStopped: "Stopped by Mac Host"
        case .controllerStopped: "Stopped by Controller"
        case .screenLocked: "Mac Screen Locked"
        case .windowClosed: "Window Closed"
        case .daemonShutdown: "Daemon Shut Down"
        }
    }
}

/// Viewer-safe window identity. Never carries host-only `windowToken` or `hostSecret`.
/// Viewer control binding ALWAYS verifies `(windowId, windowInstanceId, ownerPid)` — never PID alone.
public struct GlassWindowIdentity: Codable, Sendable, Hashable {
    public let windowId: String
    public let windowInstanceId: String
    public let ownerPid: Int
    public let appBundleId: String
    public let title: String
    public let sourceKind: GlassSourceKind
    public let widthPx: Int
    public let heightPx: Int
    public let scaleFactor: Double
    public let focused: Bool
    public let windowMinimized: Bool
    public let secureInputActive: Bool
    public let screenLocked: Bool

    public init(
        windowId: String,
        windowInstanceId: String,
        ownerPid: Int,
        appBundleId: String,
        title: String,
        sourceKind: GlassSourceKind,
        widthPx: Int,
        heightPx: Int,
        scaleFactor: Double = 2.0,
        focused: Bool = true,
        windowMinimized: Bool = false,
        secureInputActive: Bool = false,
        screenLocked: Bool = false
    ) {
        self.windowId = windowId
        self.windowInstanceId = windowInstanceId
        self.ownerPid = ownerPid
        self.appBundleId = appBundleId
        self.title = title
        self.sourceKind = sourceKind
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.scaleFactor = scaleFactor
        self.focused = focused
        self.windowMinimized = windowMinimized
        self.secureInputActive = secureInputActive
        self.screenLocked = screenLocked
    }

    private enum CodingKeys: String, CodingKey {
        case windowId, windowInstanceId, ownerPid, appBundleId, title, sourceKind
        case widthPx, heightPx, scaleFactor, focused, windowMinimized, secureInputActive, screenLocked
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        windowId = try c.decode(String.self, forKey: .windowId)
        windowInstanceId = try c.decode(String.self, forKey: .windowInstanceId)
        ownerPid = try c.decode(Int.self, forKey: .ownerPid)
        appBundleId = try c.decode(String.self, forKey: .appBundleId)
        title = try c.decode(String.self, forKey: .title)
        sourceKind = try c.decode(GlassSourceKind.self, forKey: .sourceKind)
        widthPx = try c.decode(Int.self, forKey: .widthPx)
        heightPx = try c.decode(Int.self, forKey: .heightPx)
        scaleFactor = try c.decodeIfPresent(Double.self, forKey: .scaleFactor) ?? 2.0
        focused = try c.decodeIfPresent(Bool.self, forKey: .focused) ?? true
        windowMinimized = try c.decodeIfPresent(Bool.self, forKey: .windowMinimized) ?? false
        secureInputActive = try c.decodeIfPresent(Bool.self, forKey: .secureInputActive) ?? false
        screenLocked = try c.decodeIfPresent(Bool.self, forKey: .screenLocked) ?? false
    }
}

public struct GlassSessionState: Codable, Sendable, Hashable, Identifiable {
    public let sessionId: String
    public let window: GlassWindowIdentity
    public let status: GlassSessionStatus
    public let stopReason: GlassStopReason?
    public let epoch: Int
    public let controllerClientId: String?
    public let controllerGrantId: String?
    public let controllerLabel: String?
    public let accessibilityGranted: Bool
    public let codec: GlassCodec
    public let fps: Int
    public let frameSeq: Int
    public let keyframeRequestedSeq: Int
    public let lastInputSeq: Int
    public let droppedFrames: Int
    public let viewerCount: Int
    public let createdAt: Double
    public let updatedAt: Double

    public var id: String { sessionId }

    public var isWatchOnlyDueToAccessibility: Bool {
        window.sourceKind == .externalWindow && !accessibilityGranted
    }

    public init(
        sessionId: String,
        window: GlassWindowIdentity,
        status: GlassSessionStatus,
        stopReason: GlassStopReason? = nil,
        epoch: Int,
        controllerClientId: String? = nil,
        controllerGrantId: String? = nil,
        controllerLabel: String? = nil,
        accessibilityGranted: Bool = true,
        codec: GlassCodec = .h264,
        fps: Int = 60,
        frameSeq: Int = 0,
        keyframeRequestedSeq: Int = 0,
        lastInputSeq: Int = 0,
        droppedFrames: Int = 0,
        viewerCount: Int = 0,
        createdAt: Double = Date().timeIntervalSince1970 * 1000.0,
        updatedAt: Double = Date().timeIntervalSince1970 * 1000.0
    ) {
        self.sessionId = sessionId
        self.window = window
        self.status = status
        self.stopReason = stopReason
        self.epoch = epoch
        self.controllerClientId = controllerClientId
        self.controllerGrantId = controllerGrantId
        self.controllerLabel = controllerLabel
        self.accessibilityGranted = accessibilityGranted
        self.codec = codec
        self.fps = fps
        self.frameSeq = frameSeq
        self.keyframeRequestedSeq = keyframeRequestedSeq
        self.lastInputSeq = lastInputSeq
        self.droppedFrames = droppedFrames
        self.viewerCount = viewerCount
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    private enum CodingKeys: String, CodingKey {
        case sessionId, window, status, stopReason, epoch
        case controllerClientId, controllerGrantId, controllerLabel
        case accessibilityGranted
        case codec, fps, frameSeq, keyframeRequestedSeq, lastInputSeq
        case droppedFrames, viewerCount, createdAt, updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sessionId = try c.decode(String.self, forKey: .sessionId)
        let decodedWindow = try c.decode(GlassWindowIdentity.self, forKey: .window)
        window = decodedWindow
        status = try c.decode(GlassSessionStatus.self, forKey: .status)
        stopReason = try c.decodeIfPresent(GlassStopReason.self, forKey: .stopReason)
        epoch = try c.decode(Int.self, forKey: .epoch)
        controllerClientId = try c.decodeIfPresent(String.self, forKey: .controllerClientId)
        controllerGrantId = try c.decodeIfPresent(String.self, forKey: .controllerGrantId)
        controllerLabel = try c.decodeIfPresent(String.self, forKey: .controllerLabel)
        accessibilityGranted = try c.decodeIfPresent(Bool.self, forKey: .accessibilityGranted)
            ?? (decodedWindow.sourceKind != .externalWindow)
        codec = try c.decodeIfPresent(GlassCodec.self, forKey: .codec) ?? .h264
        fps = try c.decodeIfPresent(Int.self, forKey: .fps) ?? 60
        frameSeq = try c.decodeIfPresent(Int.self, forKey: .frameSeq) ?? 0
        keyframeRequestedSeq = try c.decodeIfPresent(Int.self, forKey: .keyframeRequestedSeq) ?? 0
        lastInputSeq = try c.decodeIfPresent(Int.self, forKey: .lastInputSeq) ?? 0
        droppedFrames = try c.decodeIfPresent(Int.self, forKey: .droppedFrames) ?? 0
        viewerCount = try c.decodeIfPresent(Int.self, forKey: .viewerCount) ?? 0
        createdAt = try c.decodeIfPresent(Double.self, forKey: .createdAt) ?? 0
        updatedAt = try c.decodeIfPresent(Double.self, forKey: .updatedAt) ?? 0
    }
}

public enum GlassInputKind: String, Codable, Sendable, Hashable {
    case click
    case move
    case down
    case up
    case scroll
    case text
    case key
}

public enum GlassMouseButton: String, Codable, Sendable, Hashable {
    case left
    case right
}

public enum GlassKeyModifier: String, Codable, Sendable, Hashable {
    case shift
    case control
    case option
    case command
}

public struct GlassInputEvent: Codable, Sendable, Hashable {
    public let kind: GlassInputKind
    public let xNorm: Double?
    public let yNorm: Double?
    public let button: GlassMouseButton?
    public let deltaX: Double?
    public let deltaY: Double?
    public let text: String?
    public let key: String?
    public let modifiers: [GlassKeyModifier]?

    public init(
        kind: GlassInputKind,
        xNorm: Double? = nil,
        yNorm: Double? = nil,
        button: GlassMouseButton? = nil,
        deltaX: Double? = nil,
        deltaY: Double? = nil,
        text: String? = nil,
        key: String? = nil,
        modifiers: [GlassKeyModifier]? = nil
    ) {
        self.kind = kind
        self.xNorm = xNorm
        self.yNorm = yNorm
        self.button = button
        self.deltaX = deltaX
        self.deltaY = deltaY
        self.text = text
        self.key = key
        self.modifiers = modifiers
    }

    public static func click(xNorm: Double, yNorm: Double, button: GlassMouseButton = .left) -> GlassInputEvent {
        GlassInputEvent(
            kind: .click,
            xNorm: min(max(xNorm, 0.0), 1.0),
            yNorm: min(max(yNorm, 0.0), 1.0),
            button: button
        )
    }

    public static func scroll(xNorm: Double, yNorm: Double, deltaX: Double, deltaY: Double) -> GlassInputEvent {
        GlassInputEvent(
            kind: .scroll,
            xNorm: min(max(xNorm, 0.0), 1.0),
            yNorm: min(max(yNorm, 0.0), 1.0),
            deltaX: deltaX,
            deltaY: deltaY
        )
    }

    public static func text(_ text: String) -> GlassInputEvent {
        GlassInputEvent(kind: .text, text: text)
    }

    public static func key(_ key: String, modifiers: [GlassKeyModifier] = []) -> GlassInputEvent {
        GlassInputEvent(kind: .key, key: key, modifiers: modifiers.isEmpty ? nil : modifiers)
    }
}

// MARK: - HTTP & SSE Envelopes

public struct GlassSessionsListResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessions: [GlassSessionState]
}

public struct GlassSessionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: GlassSessionState
}

public struct GlassCreateSessionRequest: Codable, Sendable, Hashable {
    public let windowId: String
    public let windowInstanceId: String?
    public let windowToken: String?
    public let ownerPid: Int
    public let appBundleId: String
    public let title: String
    public let sourceKind: GlassSourceKind
    public let widthPx: Int
    public let heightPx: Int
    public let scaleFactor: Double?
    public let focused: Bool?
    public let windowMinimized: Bool?
    public let secureInputActive: Bool?
    public let screenLocked: Bool?
    public let codec: GlassCodec?
    public let fps: Int?
    public let externalWindowOptIn: Bool?
    public let pickerConsentVerified: Bool?
    public let screenRecordingGranted: Bool?
    public let accessibilityGranted: Bool?

    public init(
        windowId: String,
        windowInstanceId: String? = nil,
        windowToken: String? = nil,
        ownerPid: Int,
        appBundleId: String,
        title: String,
        sourceKind: GlassSourceKind = .syntheticInApp,
        widthPx: Int,
        heightPx: Int,
        scaleFactor: Double? = 2.0,
        focused: Bool? = true,
        windowMinimized: Bool? = nil,
        secureInputActive: Bool? = false,
        screenLocked: Bool? = false,
        codec: GlassCodec? = .h264,
        fps: Int? = 60,
        externalWindowOptIn: Bool? = nil,
        pickerConsentVerified: Bool? = nil,
        screenRecordingGranted: Bool? = nil,
        accessibilityGranted: Bool? = nil
    ) {
        self.windowId = windowId
        self.windowInstanceId = windowInstanceId
        self.windowToken = windowToken
        self.ownerPid = ownerPid
        self.appBundleId = appBundleId
        self.title = title
        self.sourceKind = sourceKind
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.scaleFactor = scaleFactor
        self.focused = focused
        self.windowMinimized = windowMinimized
        self.secureInputActive = secureInputActive
        self.screenLocked = screenLocked
        self.codec = codec
        self.fps = fps
        self.externalWindowOptIn = externalWindowOptIn
        self.pickerConsentVerified = pickerConsentVerified
        self.screenRecordingGranted = screenRecordingGranted
        self.accessibilityGranted = accessibilityGranted
    }
}

public struct GlassCreateSessionResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: GlassSessionState
    public let hostSecret: String
}

public struct GlassStateUpdateRequest: Codable, Sendable, Hashable {
    public let focused: Bool?
    public let windowMinimized: Bool?
    public let windowClosed: Bool?
    public let secureInputActive: Bool?
    public let screenLocked: Bool?
    public let accessibilityGranted: Bool?
    public let widthPx: Int?
    public let heightPx: Int?
    public let scaleFactor: Double?
    public let title: String?
    public let fps: Int?

    public init(
        focused: Bool? = nil,
        windowMinimized: Bool? = nil,
        windowClosed: Bool? = nil,
        secureInputActive: Bool? = nil,
        screenLocked: Bool? = nil,
        accessibilityGranted: Bool? = nil,
        widthPx: Int? = nil,
        heightPx: Int? = nil,
        scaleFactor: Double? = nil,
        title: String? = nil,
        fps: Int? = nil
    ) {
        self.focused = focused
        self.windowMinimized = windowMinimized
        self.windowClosed = windowClosed
        self.secureInputActive = secureInputActive
        self.screenLocked = screenLocked
        self.accessibilityGranted = accessibilityGranted
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.scaleFactor = scaleFactor
        self.title = title
        self.fps = fps
    }
}

public struct GlassFrameUploadResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let frameSeq: Int
    public let deliveredViewers: Int
    public let droppedFrames: Int
    public let totalDroppedFrames: Int
    public let serverRelayUs: Int
}

public struct GlassKeyframeResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let sessionId: String
    public let keyframeRequestedSeq: Int
}

public struct GlassControlResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let session: GlassSessionState
    public let controlEpoch: Int
}

public struct GlassInputAcceptedResponse: Codable, Sendable, Hashable {
    public let ok: Bool
    public let accepted: Bool
    public let inputSeq: Int
    public let controlEpoch: Int
    public let receivedAtMs: Double
}

public struct GlassHostInputEnvelope: Codable, Sendable, Hashable {
    public let sessionId: String?
    public let clientId: String?
    public let controlEpoch: Int?
    public let windowId: String?
    public let windowInstanceId: String?
    public let expectedWindowId: String?
    public let expectedWindowInstanceId: String?
    public let expectedOwnerPid: Int?
    public let inputSeq: Int
    public let clientSentMs: Double?
    public let event: GlassInputEvent
}

public struct GlassHostKeyframeEnvelope: Codable, Sendable, Hashable {
    public let sessionId: String?
    public let keyframeRequestedSeq: Int
    public let clientId: String?
}

public struct GlassHostControlEnvelope: Codable, Sendable, Hashable {
    public let sessionId: String?
    public let session: GlassSessionState?
    public let epoch: Int?
    public let status: GlassSessionStatus?
    public let controllerClientId: String?
    public let controllerLabel: String?
    public let reason: String?
}

public struct GlassHostStopEnvelope: Codable, Sendable, Hashable {
    public let sessionId: String?
    public let stopReason: GlassStopReason?
    public let reason: String?
    public let session: GlassSessionState?
}

public enum GlassHostSSEEvent: Sendable, Hashable {
    case ready(ts: Double)
    case input(GlassHostInputEnvelope)
    case keyframe(GlassHostKeyframeEnvelope)
    case control(GlassHostControlEnvelope)
    case stop(GlassHostStopEnvelope)
}

// MARK: - 48-Byte Big-Endian `VGLS` Binary Frame Codec

public struct GlassFrameFlags: OptionSet, Sendable, Hashable {
    public let rawValue: UInt8

    public init(rawValue: UInt8) {
        self.rawValue = rawValue
    }

    public static let keyframe = GlassFrameFlags(rawValue: 1 << 0)
    public static let codecConfig = GlassFrameFlags(rawValue: 1 << 1)
}

public struct GlassFrameHeader: Sendable, Hashable {
    public static let magicBytes: [UInt8] = [0x56, 0x47, 0x4C, 0x53] // "VGLS"
    public static let headerByteCount = 48
    public static let currentVersion: UInt8 = 1
    public static let maxPayloadBytes: UInt32 = 4 * 1024 * 1024 // 4 MiB

    public let version: UInt8
    public let flags: GlassFrameFlags
    public let codec: GlassCodec
    public let frameSeq: UInt32
    public let echoInputSeq: UInt32
    public let captureMs: UInt64
    public let encodeUs: UInt32
    public let serverRelayUs: UInt32
    public let widthPx: UInt32
    public let heightPx: UInt32
    public let payloadLen: UInt32
    public let controlEpoch: UInt32

    public init(
        version: UInt8 = GlassFrameHeader.currentVersion,
        flags: GlassFrameFlags,
        codec: GlassCodec,
        frameSeq: UInt32,
        echoInputSeq: UInt32,
        captureMs: UInt64,
        encodeUs: UInt32,
        serverRelayUs: UInt32 = 0,
        widthPx: UInt32,
        heightPx: UInt32,
        payloadLen: UInt32,
        controlEpoch: UInt32
    ) {
        self.version = version
        self.flags = flags
        self.codec = codec
        self.frameSeq = frameSeq
        self.echoInputSeq = echoInputSeq
        self.captureMs = captureMs
        self.encodeUs = encodeUs
        self.serverRelayUs = serverRelayUs
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.payloadLen = payloadLen
        self.controlEpoch = controlEpoch
    }
}

public struct GlassFramePacket: Sendable, Hashable {
    public let header: GlassFrameHeader
    public let payload: Data

    public init(header: GlassFrameHeader, payload: Data) {
        self.header = header
        self.payload = payload
    }
}

public enum GlassBinaryCodecError: Error, LocalizedError, Equatable, Sendable {
    case truncatedHeader(actualBytes: Int)
    case invalidMagic
    case unsupportedVersion(UInt8)
    case unknownCodec(UInt8)
    case payloadTooLarge(UInt32)
    case truncatedPayload(expected: Int, actual: Int)
    case payloadLengthMismatch(headerLen: UInt32, actualLen: Int)

    public var errorDescription: String? {
        switch self {
        case .truncatedHeader(let actual):
            "VGLS header truncated (\(actual) bytes, need \(GlassFrameHeader.headerByteCount))."
        case .invalidMagic:
            "Invalid VGLS packet magic."
        case .unsupportedVersion(let v):
            "Unsupported VGLS version \(v)."
        case .unknownCodec(let c):
            "Unknown VGLS codec id \(c)."
        case .payloadTooLarge(let len):
            "VGLS payload exceeds 4 MiB limit (\(len) bytes)."
        case .truncatedPayload(let expected, let actual):
            "VGLS payload truncated (\(actual)/\(expected) bytes)."
        case .payloadLengthMismatch(let headerLen, let actualLen):
            "VGLS payload length mismatch (header \(headerLen) != actual \(actualLen))."
        }
    }
}

public enum GlassBinaryFrameCodec {
    public static func encode(_ packet: GlassFramePacket) throws -> Data {
        let payloadCount = packet.payload.count
        guard payloadCount <= Int(GlassFrameHeader.maxPayloadBytes) else {
            throw GlassBinaryCodecError.payloadTooLarge(UInt32(clamping: payloadCount))
        }
        let payloadLen = UInt32(payloadCount)
        if packet.header.payloadLen != 0 && packet.header.payloadLen != payloadLen {
            throw GlassBinaryCodecError.payloadLengthMismatch(headerLen: packet.header.payloadLen, actualLen: payloadCount)
        }

        var data = Data(capacity: GlassFrameHeader.headerByteCount + payloadCount)
        var headerBytes = [UInt8](repeating: 0, count: GlassFrameHeader.headerByteCount)
        headerBytes[0] = GlassFrameHeader.magicBytes[0]
        headerBytes[1] = GlassFrameHeader.magicBytes[1]
        headerBytes[2] = GlassFrameHeader.magicBytes[2]
        headerBytes[3] = GlassFrameHeader.magicBytes[3]
        headerBytes[4] = packet.header.version
        headerBytes[5] = packet.header.flags.rawValue
        headerBytes[6] = packet.header.codec.wireId
        headerBytes[7] = 0
        writeUInt32BE(&headerBytes, offset: 8, packet.header.frameSeq)
        writeUInt32BE(&headerBytes, offset: 12, packet.header.echoInputSeq)
        writeUInt64BE(&headerBytes, offset: 16, packet.header.captureMs)
        writeUInt32BE(&headerBytes, offset: 24, packet.header.encodeUs)
        writeUInt32BE(&headerBytes, offset: 28, packet.header.serverRelayUs)
        writeUInt32BE(&headerBytes, offset: 32, packet.header.widthPx)
        writeUInt32BE(&headerBytes, offset: 36, packet.header.heightPx)
        writeUInt32BE(&headerBytes, offset: 40, payloadLen)
        writeUInt32BE(&headerBytes, offset: 44, packet.header.controlEpoch)
        data.append(contentsOf: headerBytes)
        data.append(packet.payload)
        return data
    }

    public static func decodeHeader(_ data: Data) throws -> GlassFrameHeader {
        try decodeHeader(data, at: 0)
    }

    public static func decodeHeader(_ data: Data, at relativeOffset: Int) throws -> GlassFrameHeader {
        let available = max(0, data.count - relativeOffset)
        guard relativeOffset >= 0, available >= GlassFrameHeader.headerByteCount else {
            throw GlassBinaryCodecError.truncatedHeader(actualBytes: available)
        }

        return try data.withUnsafeBytes { raw in
            guard let base = raw.bindMemory(to: UInt8.self).baseAddress else {
                throw GlassBinaryCodecError.truncatedHeader(actualBytes: 0)
            }
            let ptr = base.advanced(by: relativeOffset)
            guard ptr[0] == GlassFrameHeader.magicBytes[0],
                  ptr[1] == GlassFrameHeader.magicBytes[1],
                  ptr[2] == GlassFrameHeader.magicBytes[2],
                  ptr[3] == GlassFrameHeader.magicBytes[3]
            else {
                throw GlassBinaryCodecError.invalidMagic
            }

            let version = ptr[4]
            guard version == GlassFrameHeader.currentVersion else {
                throw GlassBinaryCodecError.unsupportedVersion(version)
            }
            let flags = GlassFrameFlags(rawValue: ptr[5])
            let codecRaw = ptr[6]
            guard let codec = GlassCodec(wireId: codecRaw) else {
                throw GlassBinaryCodecError.unknownCodec(codecRaw)
            }

            let frameSeq = readUInt32BE(ptr, offset: 8)
            let echoInputSeq = readUInt32BE(ptr, offset: 12)
            let captureMs = readUInt64BE(ptr, offset: 16)
            let encodeUs = readUInt32BE(ptr, offset: 24)
            let serverRelayUs = readUInt32BE(ptr, offset: 28)
            let widthPx = readUInt32BE(ptr, offset: 32)
            let heightPx = readUInt32BE(ptr, offset: 36)
            let payloadLen = readUInt32BE(ptr, offset: 40)
            let controlEpoch = readUInt32BE(ptr, offset: 44)

            guard payloadLen <= GlassFrameHeader.maxPayloadBytes else {
                throw GlassBinaryCodecError.payloadTooLarge(payloadLen)
            }

            return GlassFrameHeader(
                version: version,
                flags: flags,
                codec: codec,
                frameSeq: frameSeq,
                echoInputSeq: echoInputSeq,
                captureMs: captureMs,
                encodeUs: encodeUs,
                serverRelayUs: serverRelayUs,
                widthPx: widthPx,
                heightPx: heightPx,
                payloadLen: payloadLen,
                controlEpoch: controlEpoch
            )
        }
    }

    public static func decode(_ data: Data) throws -> GlassFramePacket {
        let header = try decodeHeader(data)
        let expectedTotal = GlassFrameHeader.headerByteCount + Int(header.payloadLen)
        guard data.count >= expectedTotal else {
            throw GlassBinaryCodecError.truncatedPayload(
                expected: Int(header.payloadLen),
                actual: max(0, data.count - GlassFrameHeader.headerByteCount)
            )
        }
        let payloadStart = data.startIndex + GlassFrameHeader.headerByteCount
        let payloadEnd = payloadStart + Int(header.payloadLen)
        return GlassFramePacket(header: header, payload: Data(data[payloadStart ..< payloadEnd]))
    }

    private static func writeUInt32BE(_ bytes: inout [UInt8], offset: Int, _ value: UInt32) {
        bytes[offset] = UInt8((value >> 24) & 0xFF)
        bytes[offset + 1] = UInt8((value >> 16) & 0xFF)
        bytes[offset + 2] = UInt8((value >> 8) & 0xFF)
        bytes[offset + 3] = UInt8(value & 0xFF)
    }

    private static func writeUInt64BE(_ bytes: inout [UInt8], offset: Int, _ value: UInt64) {
        writeUInt32BE(&bytes, offset: offset, UInt32(truncatingIfNeeded: value >> 32))
        writeUInt32BE(&bytes, offset: offset + 4, UInt32(truncatingIfNeeded: value))
    }

    private static func readUInt32BE(_ ptr: UnsafePointer<UInt8>, offset: Int) -> UInt32 {
        let b0 = UInt32(ptr[offset]) << 24
        let b1 = UInt32(ptr[offset + 1]) << 16
        let b2 = UInt32(ptr[offset + 2]) << 8
        let b3 = UInt32(ptr[offset + 3])
        return b0 | b1 | b2 | b3
    }

    private static func readUInt64BE(_ ptr: UnsafePointer<UInt8>, offset: Int) -> UInt64 {
        let hi = UInt64(readUInt32BE(ptr, offset: offset))
        let lo = UInt64(readUInt32BE(ptr, offset: offset + 4))
        return (hi << 32) | lo
    }
}

/// Incremental streaming parser for continuous `application/vnd.vibemux.window-glass+vgls` byte streams.
/// Uses an amortized O(1) read cursor (`readOffset`) that compacts only when
/// `readOffset >= 65536 || readOffset >= buffer.count` to avoid O(N²) front-shifts at 60fps.
public struct GlassBinaryStreamParser: Sendable {
    public static let compactionThreshold = 65_536

    private var buffer = Data()
    private var readOffset = 0

    public init() {}

    public var bufferedUnreadBytes: Int {
        max(0, buffer.count - readOffset)
    }

    public mutating func append(_ chunk: Data) throws -> [GlassFramePacket] {
        if !chunk.isEmpty {
            if readOffset >= buffer.count {
                buffer.removeAll(keepingCapacity: true)
                readOffset = 0
            }
            buffer.append(chunk)
        }

        var packets: [GlassFramePacket] = []
        defer { compactIfNeeded() }

        while buffer.count - readOffset >= GlassFrameHeader.headerByteCount {
            let header = try GlassBinaryFrameCodec.decodeHeader(buffer, at: readOffset)
            let totalLen = GlassFrameHeader.headerByteCount + Int(header.payloadLen)
            guard buffer.count - readOffset >= totalLen else {
                break
            }
            let payloadStart = buffer.startIndex + readOffset + GlassFrameHeader.headerByteCount
            let payloadEnd = payloadStart + Int(header.payloadLen)
            let payload = Data(buffer[payloadStart ..< payloadEnd])
            packets.append(GlassFramePacket(header: header, payload: payload))
            readOffset += totalLen
        }
        return packets
    }

    public mutating func reset() {
        buffer.removeAll(keepingCapacity: true)
        readOffset = 0
    }

    private mutating func compactIfNeeded() {
        if readOffset >= buffer.count {
            buffer.removeAll(keepingCapacity: true)
            readOffset = 0
        } else if readOffset >= Self.compactionThreshold {
            buffer.removeSubrange(buffer.startIndex ..< (buffer.startIndex + readOffset))
            readOffset = 0
        }
    }
}

// MARK: - Honest Latency Metrics (Strictly Separating Sub-Stage Timers, Headless Decode Ack & Display Transaction Ack)

/// Tracks Window Glass performance telemetry with strict methodological honesty (#247, #252, #253):
/// - **Sub-stage timers (`encodeMs`, `transportMs`)** measure only VideoToolbox encode duration
///   and daemon relay/transport duration — they are NEVER labeled "glass-to-glass".
/// - **Display-layer transaction ack (`displayTransactionAckP50Ms`, `displayTransactionAckP95Ms`, `displayTransactionSampleCount`)**
///   measures local monotonic time from sending `inputSeq = N` until `CATransaction` completion after
///   `AVSampleBufferDisplayLayer.sampleBufferRenderer.enqueue` on a real attached display layer
///   (`input-to-display-transaction-ack`). It explicitly does NOT prove physical panel scanout or optical glass-to-glass latency.
/// - **Headless decode ack (`headlessDecodeAckP50Ms`, `headlessDecodeAckP95Ms`, `headlessSampleCount`)**
///   measures local monotonic time when `displayLayer == nil` (`input-to-headless-decode-ack`) and NEVER
///   populates `displayTransactionSampleCount`.
public struct GlassLatencyMetrics: Sendable, Equatable {
    public static let displayTransactionMetricLabel = "input-to-display-transaction-ack"
    public static let headlessDecodeMetricLabel = "input-to-headless-decode-ack"
    public static let maxSampleWindow = 256

    // Sub-stage timers (NEVER labeled "glass-to-glass")
    public var encodeMs: Double = 0
    public var transportMs: Double = 0

    // Display-layer transaction commit ack samples (populated ONLY when displayLayer != nil)
    public private(set) var displayTransactionAckSamplesMs: [Double] = []
    public private(set) var lastDisplayTransactionAckMs: Double?

    // Headless decode ack samples (populated ONLY when displayLayer == nil; never mixed into display samples)
    public private(set) var headlessDecodeAckSamplesMs: [Double] = []
    public private(set) var lastHeadlessDecodeAckMs: Double?

    // Frame delivery, backpressure drops, resyncs, and reconnect tracking
    public var droppedFrames: Int = 0
    public var discardedDependentFrames: Int = 0
    public var resyncCount: Int = 0
    public var receivedFrames: Int = 0
    public var fps: Double = 0
    public var reconnectCount: Int = 0
    public var lastFrameSeq: UInt32 = 0
    public var lastEchoInputSeq: UInt32 = 0

    // Pending input timestamps (inputSeq -> local monotonic nanoseconds)
    private var pendingInputsNs: [UInt32: UInt64] = [:]
    private var recentFrameTimestampsNs: [UInt64] = []

    public init() {}

    public var displayTransactionSampleCount: Int {
        displayTransactionAckSamplesMs.count
    }

    public var displayTransactionAckP50Ms: Double? {
        Self.percentile(displayTransactionAckSamplesMs, p: 0.50)
    }

    public var displayTransactionAckP95Ms: Double? {
        Self.percentile(displayTransactionAckSamplesMs, p: 0.95)
    }

    public var headlessSampleCount: Int {
        headlessDecodeAckSamplesMs.count
    }

    public var headlessDecodeAckP50Ms: Double? {
        Self.percentile(headlessDecodeAckSamplesMs, p: 0.50)
    }

    public var headlessDecodeAckP95Ms: Double? {
        Self.percentile(headlessDecodeAckSamplesMs, p: 0.95)
    }

    public mutating func recordInputSent(inputSeq: UInt32, nowNs: UInt64 = DispatchTime.now().uptimeNanoseconds) {
        pendingInputsNs[inputSeq] = nowNs
        if pendingInputsNs.count > 128 {
            let sortedKeys = pendingInputsNs.keys.sorted()
            for key in sortedKeys.prefix(pendingInputsNs.count - 128) {
                pendingInputsNs.removeValue(forKey: key)
            }
        }
    }

    /// Records a received + decoded frame header (sub-stage encode & relay timers + sequence gap drop tracking).
    public mutating func recordFrameReceived(
        header: GlassFrameHeader,
        nowNs: UInt64 = DispatchTime.now().uptimeNanoseconds
    ) {
        encodeMs = Double(header.encodeUs) / 1000.0
        transportMs = Double(header.serverRelayUs) / 1000.0
        if !header.flags.contains(.codecConfig) {
            if lastFrameSeq > 0 && header.frameSeq > lastFrameSeq + 1 {
                droppedFrames += Int(header.frameSeq - lastFrameSeq - 1)
            }
            if header.frameSeq > lastFrameSeq {
                lastFrameSeq = header.frameSeq
            }
            receivedFrames += 1
            recentFrameTimestampsNs.append(nowNs)
            let cutoff = nowNs > 1_000_000_000 ? nowNs - 1_000_000_000 : 0
            recentFrameTimestampsNs.removeAll { $0 < cutoff }
            fps = Double(recentFrameTimestampsNs.count)
        }
        lastEchoInputSeq = max(lastEchoInputSeq, header.echoInputSeq)
    }

    /// Records `CATransaction` completion after `AVSampleBufferDisplayLayer` enqueue (`displayLayer != nil`).
    /// Does NOT claim physical panel scanout or optical glass-to-glass latency.
    @discardableResult
    public mutating func recordDisplayTransactionCommitted(
        echoInputSeq: UInt32,
        committedAtNs: UInt64 = DispatchTime.now().uptimeNanoseconds
    ) -> [Double] {
        let recorded = resolvePendingInputs(echoInputSeq: echoInputSeq, completedAtNs: committedAtNs)
        for ms in recorded {
            recordDisplayTransactionAckSample(ms)
        }
        return recorded
    }

    /// Records headless decode completion when `displayLayer == nil`.
    /// NEVER increments `displayTransactionSampleCount`.
    @discardableResult
    public mutating func recordHeadlessFrameDecoded(
        echoInputSeq: UInt32,
        decodedAtNs: UInt64 = DispatchTime.now().uptimeNanoseconds
    ) -> [Double] {
        let recorded = resolvePendingInputs(echoInputSeq: echoInputSeq, completedAtNs: decodedAtNs)
        for ms in recorded {
            recordHeadlessDecodeAckSample(ms)
        }
        return recorded
    }

    private mutating func resolvePendingInputs(echoInputSeq: UInt32, completedAtNs: UInt64) -> [Double] {
        guard echoInputSeq > 0, !pendingInputsNs.isEmpty else { return [] }
        let matched = pendingInputsNs.keys.filter { $0 <= echoInputSeq }.sorted()
        var recorded: [Double] = []
        for seq in matched {
            if let sentNs = pendingInputsNs.removeValue(forKey: seq), completedAtNs >= sentNs {
                let rttMs = Double(completedAtNs - sentNs) / 1_000_000.0
                recorded.append(rttMs)
            }
        }
        return recorded
    }

    public mutating func recordDisplayTransactionAckSample(_ ms: Double) {
        guard ms.isFinite, ms >= 0 else { return }
        lastDisplayTransactionAckMs = ms
        displayTransactionAckSamplesMs.append(ms)
        if displayTransactionAckSamplesMs.count > Self.maxSampleWindow {
            displayTransactionAckSamplesMs.removeFirst(displayTransactionAckSamplesMs.count - Self.maxSampleWindow)
        }
    }

    public mutating func recordHeadlessDecodeAckSample(_ ms: Double) {
        guard ms.isFinite, ms >= 0 else { return }
        lastHeadlessDecodeAckMs = ms
        headlessDecodeAckSamplesMs.append(ms)
        if headlessDecodeAckSamplesMs.count > Self.maxSampleWindow {
            headlessDecodeAckSamplesMs.removeFirst(headlessDecodeAckSamplesMs.count - Self.maxSampleWindow)
        }
    }

    public mutating func syncServerDroppedFrames(_ serverTotal: Int) {
        if serverTotal > droppedFrames {
            droppedFrames = serverTotal
        }
    }

    public mutating func recordDiscardedDependentFrame() {
        discardedDependentFrames += 1
    }

    public mutating func recordKeyframeResync() {
        resyncCount += 1
    }

    public mutating func recordReconnect() {
        reconnectCount += 1
        // Drop stale sequence baseline on reconnect so keyframe jumps aren't miscounted as frame loss.
        lastFrameSeq = 0
    }

    public func makeBenchmarkReport(
        codec: GlassCodec,
        widthPx: Int,
        heightPx: Int,
        fps: Int,
        measuredActiveFps: Double? = nil,
        usingHardwareEncoder: Bool,
        transportSecurity: String,
        transportRelayKind: String = "m1_http_prototype_relay",
        coalescedFrames: Int = 0,
        overrunTicks: Int = 0
    ) -> GlassBenchmarkReport {
        let label = displayTransactionSampleCount > 0
            ? Self.displayTransactionMetricLabel
            : Self.headlessDecodeMetricLabel
        return GlassBenchmarkReport(
            metricLabel: label,
            codec: codec,
            resolution: "\(widthPx)x\(heightPx)",
            widthPx: widthPx,
            heightPx: heightPx,
            fps: fps,
            measuredActiveFps: measuredActiveFps ?? self.fps,
            usingHardwareEncoder: usingHardwareEncoder,
            transportSecurity: transportSecurity,
            transportRelayKind: transportRelayKind,
            encodeSubStageMs: encodeMs,
            transportSubStageMs: transportMs,
            displayTransactionAckP50Ms: displayTransactionAckP50Ms,
            displayTransactionAckP95Ms: displayTransactionAckP95Ms,
            displayTransactionSampleCount: displayTransactionSampleCount,
            headlessDecodeAckP50Ms: headlessDecodeAckP50Ms,
            headlessDecodeAckP95Ms: headlessDecodeAckP95Ms,
            headlessSampleCount: headlessSampleCount,
            droppedFrames: droppedFrames,
            discardedDependentFrames: discardedDependentFrames,
            resyncCount: resyncCount,
            reconnectCount: reconnectCount,
            coalescedFrames: coalescedFrames,
            overrunTicks: overrunTicks
        )
    }

    public mutating func reset() {
        self = GlassLatencyMetrics()
    }

    public static func percentile(_ samples: [Double], p: Double) -> Double? {
        guard !samples.isEmpty else { return nil }
        let sorted = samples.sorted()
        let clampedP = min(max(p, 0.0), 1.0)
        if sorted.count == 1 { return sorted[0] }
        let rank = clampedP * Double(sorted.count - 1)
        let lower = Int(floor(rank))
        let upper = Int(ceil(rank))
        if lower == upper { return sorted[lower] }
        let weight = rank - Double(lower)
        return sorted[lower] * (1.0 - weight) + sorted[upper] * weight
    }
}

/// Complete, self-describing Window Glass measurement snapshot tying every `input-to-display-transaction-ack`
/// and `input-to-headless-decode-ack` distribution and sub-stage timer explicitly to codec, resolution, target fps,
/// measured active fps, actual hardware encoder selection, transport security, M1 HTTP prototype relay label,
/// and recovery/coalescing counters (#252, #253, #254).
/// Never labeled "glass-to-glass" and never claims zero-copy or QUIC transport.
public struct GlassBenchmarkReport: Codable, Sendable, Equatable {
    public let metricLabel: String
    public let codec: GlassCodec
    public let resolution: String
    public let widthPx: Int
    public let heightPx: Int
    public let fps: Int
    public let measuredActiveFps: Double
    public let usingHardwareEncoder: Bool
    public let transportSecurity: String
    public let transportRelayKind: String
    public let encodeSubStageMs: Double
    public let transportSubStageMs: Double
    public let displayTransactionAckP50Ms: Double?
    public let displayTransactionAckP95Ms: Double?
    public let displayTransactionSampleCount: Int
    public let headlessDecodeAckP50Ms: Double?
    public let headlessDecodeAckP95Ms: Double?
    public let headlessSampleCount: Int
    public let droppedFrames: Int
    public let discardedDependentFrames: Int
    public let resyncCount: Int
    public let reconnectCount: Int
    public let coalescedFrames: Int
    public let overrunTicks: Int

    public init(
        metricLabel: String = GlassLatencyMetrics.displayTransactionMetricLabel,
        codec: GlassCodec,
        resolution: String,
        widthPx: Int,
        heightPx: Int,
        fps: Int,
        measuredActiveFps: Double = 0,
        usingHardwareEncoder: Bool,
        transportSecurity: String,
        transportRelayKind: String = "m1_http_prototype_relay",
        encodeSubStageMs: Double,
        transportSubStageMs: Double,
        displayTransactionAckP50Ms: Double?,
        displayTransactionAckP95Ms: Double?,
        displayTransactionSampleCount: Int,
        headlessDecodeAckP50Ms: Double?,
        headlessDecodeAckP95Ms: Double?,
        headlessSampleCount: Int,
        droppedFrames: Int,
        discardedDependentFrames: Int,
        resyncCount: Int,
        reconnectCount: Int,
        coalescedFrames: Int = 0,
        overrunTicks: Int = 0
    ) {
        self.metricLabel = metricLabel
        self.codec = codec
        self.resolution = resolution
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.fps = fps
        self.measuredActiveFps = measuredActiveFps
        self.usingHardwareEncoder = usingHardwareEncoder
        self.transportSecurity = transportSecurity
        self.transportRelayKind = transportRelayKind
        self.encodeSubStageMs = encodeSubStageMs
        self.transportSubStageMs = transportSubStageMs
        self.displayTransactionAckP50Ms = displayTransactionAckP50Ms
        self.displayTransactionAckP95Ms = displayTransactionAckP95Ms
        self.displayTransactionSampleCount = displayTransactionSampleCount
        self.headlessDecodeAckP50Ms = headlessDecodeAckP50Ms
        self.headlessDecodeAckP95Ms = headlessDecodeAckP95Ms
        self.headlessSampleCount = headlessSampleCount
        self.droppedFrames = droppedFrames
        self.discardedDependentFrames = discardedDependentFrames
        self.resyncCount = resyncCount
        self.reconnectCount = reconnectCount
        self.coalescedFrames = coalescedFrames
        self.overrunTicks = overrunTicks
    }
}
