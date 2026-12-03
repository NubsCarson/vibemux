import AVFoundation
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import QuartzCore
import SwiftUI
import VideoToolbox
#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif

// MARK: - Encoded Output & Errors

public struct GlassEncodedChunk: Sendable, Hashable {
    public let codec: GlassCodec
    public let flags: GlassFrameFlags
    public let frameSeq: UInt32
    public let echoInputSeq: UInt32
    public let captureMs: UInt64
    public let encodeUs: UInt32
    public let widthPx: UInt32
    public let heightPx: UInt32
    public let payload: Data

    public init(
        codec: GlassCodec,
        flags: GlassFrameFlags,
        frameSeq: UInt32,
        echoInputSeq: UInt32,
        captureMs: UInt64,
        encodeUs: UInt32,
        widthPx: UInt32,
        heightPx: UInt32,
        payload: Data
    ) {
        self.codec = codec
        self.flags = flags
        self.frameSeq = frameSeq
        self.echoInputSeq = echoInputSeq
        self.captureMs = captureMs
        self.encodeUs = encodeUs
        self.widthPx = widthPx
        self.heightPx = heightPx
        self.payload = payload
    }

    public func toPacket(controlEpoch: UInt32 = 0, serverRelayUs: UInt32 = 0) -> GlassFramePacket {
        GlassFramePacket(
            header: GlassFrameHeader(
                flags: flags,
                codec: codec,
                frameSeq: frameSeq,
                echoInputSeq: echoInputSeq,
                captureMs: captureMs,
                encodeUs: encodeUs,
                serverRelayUs: serverRelayUs,
                widthPx: widthPx,
                heightPx: heightPx,
                payloadLen: UInt32(payload.count),
                controlEpoch: controlEpoch
            ),
            payload: payload
        )
    }
}

public enum WindowGlassVideoError: Error, LocalizedError, Sendable {
    case invalidDimensions(Int, Int)
    case pixelBufferCreationFailed(CVReturn)
    case encoderSessionCreationFailed(OSStatus)
    case encoderEncodeFailed(OSStatus)
    case encoderMissingData
    case formatDescriptionCreationFailed(OSStatus)
    case missingCodecConfig
    case blockBufferCreationFailed(OSStatus)
    case sampleBufferCreationFailed(OSStatus)
    case decoderSessionCreationFailed(OSStatus)
    case decoderDecodeFailed(OSStatus)
    case decoderNoPixelBuffer

    public var errorDescription: String? {
        switch self {
        case .invalidDimensions(let w, let h):
            "Invalid video dimensions \(w)x\(h)."
        case .pixelBufferCreationFailed(let status):
            "Failed to allocate IOSurface CVPixelBuffer (\(status))."
        case .encoderSessionCreationFailed(let status):
            "VTCompressionSessionCreate failed (OSStatus \(status))."
        case .encoderEncodeFailed(let status):
            "VTCompressionSession encode failed (OSStatus \(status))."
        case .encoderMissingData:
            "VideoToolbox emitted an empty compressed sample buffer."
        case .formatDescriptionCreationFailed(let status):
            "CMVideoFormatDescription creation failed (OSStatus \(status))."
        case .missingCodecConfig:
            "Decoder has not received codec parameter sets (SPS/PPS/VPS) yet."
        case .blockBufferCreationFailed(let status):
            "CMBlockBuffer creation failed (OSStatus \(status))."
        case .sampleBufferCreationFailed(let status):
            "CMSampleBuffer creation failed (OSStatus \(status))."
        case .decoderSessionCreationFailed(let status):
            "VTDecompressionSessionCreate failed (OSStatus \(status))."
        case .decoderDecodeFailed(let status):
            "VTDecompressionSession decode failed (OSStatus \(status))."
        case .decoderNoPixelBuffer:
            "Hardware decoder did not produce a CVPixelBuffer."
        }
    }
}

// MARK: - IOSurface-Backed BGRA PixelBuffer Factory

public enum WindowGlassPixelBufferFactory {
    /// Allocates an `IOSurface`-backed `kCVPixelFormatType_32BGRA` `CVPixelBuffer` compatible with
    /// CoreGraphics, Metal, and hardware VideoToolbox encoding. Requires ZERO permissions.
    public static func makeIOSurfaceBGRA(width: Int, height: Int) throws -> CVPixelBuffer {
        let evenW = max(16, (width / 2) * 2)
        let evenH = max(16, (height / 2) * 2)
        let attrs: [CFString: Any] = [
            kCVPixelBufferCGImageCompatibilityKey: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey: true,
            kCVPixelBufferMetalCompatibilityKey: true,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as [CFString: Any],
        ]
        var pixelBuffer: CVPixelBuffer?
        let status = CVPixelBufferCreate(
            kCFAllocatorDefault,
            evenW,
            evenH,
            kCVPixelFormatType_32BGRA,
            attrs as CFDictionary,
            &pixelBuffer
        )
        guard status == kCVReturnSuccess, let buffer = pixelBuffer else {
            throw WindowGlassVideoError.pixelBufferCreationFailed(status)
        }
        return buffer
    }
}

// MARK: - Annex-B <-> AVCC/HVCC NAL Framing Helpers

public enum GlassNALFraming {
    public static let annexBStartCode: [UInt8] = [0x00, 0x00, 0x00, 0x01]

    /// Finds raw NAL unit byte ranges inside an Annex-B byte buffer without copying the input.
    static func annexBNALURanges(in bytes: UnsafeBufferPointer<UInt8>) -> [Range<Int>] {
        let count = bytes.count
        guard count >= 4 else { return [] }

        var starts: [(startCodeOffset: Int, nalStart: Int)] = []
        starts.reserveCapacity(4)
        var i = 0
        while i + 2 < count {
            if bytes[i] == 0x00 && bytes[i + 1] == 0x00 {
                if i + 3 < count && bytes[i + 2] == 0x00 && bytes[i + 3] == 0x01 {
                    starts.append((i, i + 4))
                    i += 4
                    continue
                } else if bytes[i + 2] == 0x01 {
                    starts.append((i, i + 3))
                    i += 3
                    continue
                }
            }
            i += 1
        }

        guard !starts.isEmpty else {
            return []
        }

        var ranges: [Range<Int>] = []
        ranges.reserveCapacity(starts.count)
        for idx in 0 ..< starts.count {
            let nalStart = starts[idx].nalStart
            let nalEnd = (idx + 1 < starts.count) ? starts[idx + 1].startCodeOffset : count
            if nalEnd > nalStart {
                ranges.append(nalStart ..< nalEnd)
            }
        }
        return ranges
    }

    /// Splits an Annex-B bitstream (`00 00 00 01` or `00 00 01` start codes) into raw NAL units.
    public static func splitAnnexBNALUnits(_ data: Data) -> [Data] {
        guard data.count >= 4 else { return [] }
        return data.withUnsafeBytes { raw -> [Data] in
            let bytes = raw.bindMemory(to: UInt8.self)
            guard let base = bytes.baseAddress else { return [] }
            let ranges = annexBNALURanges(in: bytes)
            guard !ranges.isEmpty else { return [] }
            var nalUnits: [Data] = []
            nalUnits.reserveCapacity(ranges.count)
            for range in ranges {
                nalUnits.append(Data(bytes: base.advanced(by: range.lowerBound), count: range.count))
            }
            return nalUnits
        }
    }

    /// Converts length-prefixed AVCC/HVCC NAL units directly from an unsafe byte buffer into Annex-B
    /// with zero intermediate `[UInt8]` or `Data` copies.
    static func lengthPrefixedToAnnexB(bytes: UnsafeBufferPointer<UInt8>, nalLengthSize: Int = 4) -> Data {
        let count = bytes.count
        guard count > nalLengthSize, nalLengthSize > 0, let base = bytes.baseAddress else {
            return Data()
        }
        var output = Data(capacity: count + 16)
        var offset = 0
        while offset + nalLengthSize <= count {
            var length = 0
            for b in 0 ..< nalLengthSize {
                length = (length << 8) | Int(bytes[offset + b])
            }
            offset += nalLengthSize
            guard length > 0, offset + length <= count else { break }
            output.append(contentsOf: annexBStartCode)
            output.append(base.advanced(by: offset), count: length)
            offset += length
        }
        return output
    }

    /// Converts 4-byte big-endian length-prefixed AVCC/HVCC NAL units into an Annex-B byte stream.
    public static func lengthPrefixedToAnnexB(_ data: Data, nalLengthSize: Int = 4) -> Data {
        data.withUnsafeBytes { raw in
            lengthPrefixedToAnnexB(bytes: raw.bindMemory(to: UInt8.self), nalLengthSize: nalLengthSize)
        }
    }

    /// Converts raw NAL unit slices into a 4-byte big-endian length-prefixed AVCC/HVCC payload.
    public static func nalUnitsToLengthPrefixed(_ nalUnits: [Data]) -> Data {
        let totalBytes = nalUnits.reduce(0) { $0 + 4 + $1.count }
        var output = Data(capacity: totalBytes)
        for nalu in nalUnits where !nalu.isEmpty {
            var bigLen = UInt32(nalu.count).bigEndian
            withUnsafeBytes(of: &bigLen) { output.append(contentsOf: $0) }
            output.append(nalu)
        }
        return output
    }

    /// Wraps parameter sets into an Annex-B codec config payload.
    public static func parameterSetsToAnnexB(_ parameterSets: [Data]) -> Data {
        let total = parameterSets.reduce(0) { $0 + 4 + $1.count }
        var out = Data(capacity: total)
        for ps in parameterSets where !ps.isEmpty {
            out.append(contentsOf: annexBStartCode)
            out.append(ps)
        }
        return out
    }

    static func isParameterSetNALU(firstByte: UInt8, codec: GlassCodec) -> Bool {
        switch codec {
        case .h264:
            let nalType = firstByte & 0x1F
            return nalType == 7 || nalType == 8
        case .hevc:
            let nalType = (firstByte >> 1) & 0x3F
            return nalType == 32 || nalType == 33 || nalType == 34
        }
    }

    public static func isParameterSetNALU(_ nalu: Data, codec: GlassCodec) -> Bool {
        guard let first = nalu.first else { return false }
        return isParameterSetNALU(firstByte: first, codec: codec)
    }

    public static func extractParameterSets(from formatDesc: CMFormatDescription, codec: GlassCodec) -> [Data] {
        var result: [Data] = []
        switch codec {
        case .h264:
            var count: Int = 0
            CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                formatDesc,
                parameterSetIndex: 0,
                parameterSetPointerOut: nil,
                parameterSetSizeOut: nil,
                parameterSetCountOut: &count,
                nalUnitHeaderLengthOut: nil
            )
            for idx in 0 ..< count {
                var ptr: UnsafePointer<UInt8>?
                var size: Int = 0
                let status = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                    formatDesc,
                    parameterSetIndex: idx,
                    parameterSetPointerOut: &ptr,
                    parameterSetSizeOut: &size,
                    parameterSetCountOut: nil,
                    nalUnitHeaderLengthOut: nil
                )
                if status == noErr, let ptr, size > 0 {
                    result.append(Data(bytes: ptr, count: size))
                }
            }
        case .hevc:
            var count: Int = 0
            CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(
                formatDesc,
                parameterSetIndex: 0,
                parameterSetPointerOut: nil,
                parameterSetSizeOut: nil,
                parameterSetCountOut: &count,
                nalUnitHeaderLengthOut: nil
            )
            for idx in 0 ..< count {
                var ptr: UnsafePointer<UInt8>?
                var size: Int = 0
                let status = CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(
                    formatDesc,
                    parameterSetIndex: idx,
                    parameterSetPointerOut: &ptr,
                    parameterSetSizeOut: &size,
                    parameterSetCountOut: nil,
                    nalUnitHeaderLengthOut: nil
                )
                if status == noErr, let ptr, size > 0 {
                    result.append(Data(bytes: ptr, count: size))
                }
            }
        }
        return result
    }

    public static func makeFormatDescription(
        codec: GlassCodec,
        parameterSets: [Data]
    ) throws -> CMVideoFormatDescription {
        let nonEmpty = parameterSets.filter { !$0.isEmpty }
        guard !nonEmpty.isEmpty else {
            throw WindowGlassVideoError.missingCodecConfig
        }

        // Flatten parameter sets into one contiguous byte buffer so all pointers remain valid across the C call.
        var contiguous: [UInt8] = []
        var offsets: [Int] = []
        var sizes: [Int] = []
        for ps in nonEmpty {
            offsets.append(contiguous.count)
            sizes.append(ps.count)
            contiguous.append(contentsOf: ps)
        }

        var formatDescription: CMVideoFormatDescription?
        let status: OSStatus = contiguous.withUnsafeBufferPointer { buffer in
            guard let base = buffer.baseAddress else { return kCMFormatDescriptionError_InvalidParameter }
            let pointers: [UnsafePointer<UInt8>] = offsets.map { base.advanced(by: $0) }
            return pointers.withUnsafeBufferPointer { ptrBuf in
                sizes.withUnsafeBufferPointer { sizeBuf in
                    switch codec {
                    case .h264:
                        return CMVideoFormatDescriptionCreateFromH264ParameterSets(
                            allocator: kCFAllocatorDefault,
                            parameterSetCount: nonEmpty.count,
                            parameterSetPointers: ptrBuf.baseAddress!,
                            parameterSetSizes: sizeBuf.baseAddress!,
                            nalUnitHeaderLength: 4,
                            formatDescriptionOut: &formatDescription
                        )
                    case .hevc:
                        return CMVideoFormatDescriptionCreateFromHEVCParameterSets(
                            allocator: kCFAllocatorDefault,
                            parameterSetCount: nonEmpty.count,
                            parameterSetPointers: ptrBuf.baseAddress!,
                            parameterSetSizes: sizeBuf.baseAddress!,
                            nalUnitHeaderLength: 4,
                            extensions: nil,
                            formatDescriptionOut: &formatDescription
                        )
                    }
                }
            }
        }

        guard status == noErr, let desc = formatDescription else {
            throw WindowGlassVideoError.formatDescriptionCreationFailed(status)
        }
        return desc
    }
}

// MARK: - macOS Hardware VideoToolbox Encoder

#if os(macOS)
/// Real hardware-accelerated VideoToolbox `VTCompressionSession` encoder for macOS.
/// Encodes `IOSurface`-backed `CVPixelBuffer`s (32BGRA) into low-latency H.264 or HEVC
/// with `RealTime = true`, `AllowFrameReordering = false`, and on-demand keyframe forcing.
public final class WindowGlassHardwareEncoder: @unchecked Sendable {
    public let codec: GlassCodec
    public let width: Int
    public let height: Int
    public let targetFps: Int
    public let bitrateBps: Int
    /// Actual hardware encoder selection queried via `kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder`
    /// after `VTCompressionSessionPrepareToEncodeFrames`. Never assumes hardware acceleration from the request hint alone.
    public private(set) var usingHardwareEncoder: Bool = false

    private let lock = NSLock()
    private let forceKeyFrameProperties: CFDictionary = [kVTEncodeFrameOptionKey_ForceKeyFrame: kCFBooleanTrue] as CFDictionary
    private var compressionSession: VTCompressionSession?
    private var frameCounter: UInt32 = 0
    private var lastCodecConfigPayload: Data?

    public init(
        codec: GlassCodec = .h264,
        width: Int,
        height: Int,
        targetFps: Int = 60,
        bitrateBps: Int = 6_000_000
    ) throws {
        let evenW = (width / 2) * 2
        let evenH = (height / 2) * 2
        guard evenW >= 16, evenH >= 16 else {
            throw WindowGlassVideoError.invalidDimensions(width, height)
        }
        self.codec = codec
        self.width = evenW
        self.height = evenH
        self.targetFps = max(1, min(targetFps, 120))
        self.bitrateBps = max(500_000, bitrateBps)
        try createSessionLocked()
    }

    deinit {
        invalidate()
    }

    private func createSessionLocked() throws {
        let cmCodec: CMVideoCodecType = (codec == .hevc) ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264
        let encoderSpec: [CFString: Any] = [
            kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: true,
        ]
        let sourceAttrs: [CFString: Any] = [
            kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey: width,
            kCVPixelBufferHeightKey: height,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as [CFString: Any],
        ]

        var sessionOut: VTCompressionSession?
        let status = VTCompressionSessionCreate(
            allocator: kCFAllocatorDefault,
            width: Int32(width),
            height: Int32(height),
            codecType: cmCodec,
            encoderSpecification: encoderSpec as CFDictionary,
            imageBufferAttributes: sourceAttrs as CFDictionary,
            compressedDataAllocator: nil,
            outputCallback: nil,
            refcon: nil,
            compressionSessionOut: &sessionOut
        )
        guard status == noErr, let session = sessionOut else {
            throw WindowGlassVideoError.encoderSessionCreationFailed(status)
        }

        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
        VTSessionSetProperty(
            session,
            key: kVTCompressionPropertyKey_ExpectedFrameRate,
            value: NSNumber(value: targetFps)
        )
        VTSessionSetProperty(
            session,
            key: kVTCompressionPropertyKey_MaxKeyFrameInterval,
            value: NSNumber(value: max(30, targetFps * 2))
        )
        VTSessionSetProperty(
            session,
            key: kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration,
            value: NSNumber(value: 2.0)
        )
        VTSessionSetProperty(
            session,
            key: kVTCompressionPropertyKey_AverageBitRate,
            value: NSNumber(value: bitrateBps)
        )
        let profileLevel: CFString = (codec == .hevc)
            ? kVTProfileLevel_HEVC_Main_AutoLevel
            : kVTProfileLevel_H264_High_AutoLevel
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ProfileLevel, value: profileLevel)

        let prepareStatus = VTCompressionSessionPrepareToEncodeFrames(session)
        guard prepareStatus == noErr else {
            VTCompressionSessionInvalidate(session)
            throw WindowGlassVideoError.encoderSessionCreationFailed(prepareStatus)
        }

        // Query actual VideoToolbox hardware encoder selection after preparation (#252).
        var rawProp: Unmanaged<CFTypeRef>?
        let hwStatus = withUnsafeMutablePointer(to: &rawProp) { ptr in
            VTSessionCopyProperty(
                session,
                key: kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder,
                allocator: kCFAllocatorDefault,
                valueOut: ptr
            )
        }
        if hwStatus == noErr, let cfValue = rawProp?.takeRetainedValue() {
            if let num = cfValue as? NSNumber {
                usingHardwareEncoder = num.boolValue
            } else if CFGetTypeID(cfValue) == CFBooleanGetTypeID() {
                usingHardwareEncoder = CFBooleanGetValue(unsafeDowncast(cfValue, to: CFBoolean.self))
            } else {
                usingHardwareEncoder = false
            }
        } else {
            usingHardwareEncoder = false
        }

        compressionSession = session
    }

    /// Encodes a single `CVPixelBuffer` synchronously-completed through VideoToolbox so low-latency
    /// streaming & automated tests receive deterministic chunks with honest `encodeUs` sub-stage timing.
    public func encode(
        pixelBuffer: CVPixelBuffer,
        echoInputSeq: UInt32 = 0,
        captureMs: UInt64 = UInt64(Date().timeIntervalSince1970 * 1000.0),
        forceKeyframe: Bool = false
    ) throws -> [GlassEncodedChunk] {
        lock.lock()
        defer { lock.unlock() }

        guard let session = compressionSession else {
            throw WindowGlassVideoError.encoderSessionCreationFailed(kVTInvalidSessionErr)
        }

        frameCounter &+= 1
        let assignedSeq = frameCounter
        let pts = CMTime(value: CMTimeValue(assignedSeq), timescale: CMTimeScale(max(1, targetFps)))
        let duration = CMTime(value: 1, timescale: CMTimeScale(max(1, targetFps)))
        let shouldForceKey = forceKeyframe || assignedSeq == 1
        let frameProps: CFDictionary? = shouldForceKey ? forceKeyFrameProperties : nil

        let encodeStartNs = DispatchTime.now().uptimeNanoseconds

        final class CaptureBox: @unchecked Sendable {
            var chunks: [GlassEncodedChunk] = []
            var error: Error?
            var latestConfig: Data?
        }
        let box = CaptureBox()
        box.latestConfig = lastCodecConfigPayload

        let codec = self.codec
        let widthPx = UInt32(CVPixelBufferGetWidth(pixelBuffer))
        let heightPx = UInt32(CVPixelBufferGetHeight(pixelBuffer))

        let encodeStatus = VTCompressionSessionEncodeFrame(
            session,
            imageBuffer: pixelBuffer,
            presentationTimeStamp: pts,
            duration: duration,
            frameProperties: frameProps,
            infoFlagsOut: nil
        ) { status, _, sampleBuffer in
            let elapsedNs = DispatchTime.now().uptimeNanoseconds &- encodeStartNs
            let encodeUs = UInt32(clamping: elapsedNs / 1_000)

            guard status == noErr else {
                box.error = WindowGlassVideoError.encoderEncodeFailed(status)
                return
            }
            guard let sampleBuffer, CMSampleBufferDataIsReady(sampleBuffer) else {
                box.error = WindowGlassVideoError.encoderMissingData
                return
            }

            let isKeyframe = Self.sampleBufferIsKeyframe(sampleBuffer)
            if let formatDesc = CMSampleBufferGetFormatDescription(sampleBuffer) {
                let paramSets = GlassNALFraming.extractParameterSets(from: formatDesc, codec: codec)
                if !paramSets.isEmpty {
                    let configPayload = GlassNALFraming.parameterSetsToAnnexB(paramSets)
                    if isKeyframe || box.latestConfig != configPayload {
                        box.latestConfig = configPayload
                        box.chunks.append(GlassEncodedChunk(
                            codec: codec,
                            flags: [.codecConfig],
                            frameSeq: assignedSeq,
                            echoInputSeq: echoInputSeq,
                            captureMs: captureMs,
                            encodeUs: encodeUs,
                            widthPx: widthPx,
                            heightPx: heightPx,
                            payload: configPayload
                        ))
                    }
                }
            }

            guard let blockBuffer = CMSampleBufferGetDataBuffer(sampleBuffer) else {
                box.error = WindowGlassVideoError.encoderMissingData
                return
            }
            var lengthAtOffset: Int = 0
            var totalLength: Int = 0
            var dataPointer: UnsafeMutablePointer<CChar>?
            let blockStatus = CMBlockBufferGetDataPointer(
                blockBuffer,
                atOffset: 0,
                lengthAtOffsetOut: &lengthAtOffset,
                totalLengthOut: &totalLength,
                dataPointerOut: &dataPointer
            )
            guard blockStatus == kCMBlockBufferNoErr, totalLength > 0 else {
                box.error = WindowGlassVideoError.encoderMissingData
                return
            }

            let annexBPayload: Data
            if let dataPointer, lengthAtOffset >= totalLength {
                let rawBytes = UnsafeBufferPointer<UInt8>(
                    start: UnsafeRawPointer(dataPointer).assumingMemoryBound(to: UInt8.self),
                    count: totalLength
                )
                annexBPayload = GlassNALFraming.lengthPrefixedToAnnexB(bytes: rawBytes)
            } else {
                var contiguous = Data(count: totalLength)
                let copyStatus = contiguous.withUnsafeMutableBytes { dst in
                    guard let base = dst.baseAddress else { return kCMBlockBufferBadLengthParameterErr }
                    return CMBlockBufferCopyDataBytes(blockBuffer, atOffset: 0, dataLength: totalLength, destination: base)
                }
                guard copyStatus == kCMBlockBufferNoErr else {
                    box.error = WindowGlassVideoError.encoderMissingData
                    return
                }
                annexBPayload = GlassNALFraming.lengthPrefixedToAnnexB(contiguous)
            }
            guard !annexBPayload.isEmpty else {
                box.error = WindowGlassVideoError.encoderMissingData
                return
            }

            box.chunks.append(GlassEncodedChunk(
                codec: codec,
                flags: isKeyframe ? [.keyframe] : [],
                frameSeq: assignedSeq,
                echoInputSeq: echoInputSeq,
                captureMs: captureMs,
                encodeUs: encodeUs,
                widthPx: widthPx,
                heightPx: heightPx,
                payload: annexBPayload
            ))
        }

        guard encodeStatus == noErr else {
            throw WindowGlassVideoError.encoderEncodeFailed(encodeStatus)
        }

        let completeStatus = VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: pts)
        guard completeStatus == noErr else {
            throw WindowGlassVideoError.encoderEncodeFailed(completeStatus)
        }

        if let err = box.error {
            throw err
        }
        lastCodecConfigPayload = box.latestConfig
        return box.chunks
    }

    public func invalidate() {
        lock.lock()
        defer { lock.unlock() }
        if let session = compressionSession {
            VTCompressionSessionInvalidate(session)
            compressionSession = nil
        }
        lastCodecConfigPayload = nil
    }

    private static func sampleBufferIsKeyframe(_ sampleBuffer: CMSampleBuffer) -> Bool {
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[CFString: Any]],
              let first = attachments.first
        else {
            return true
        }
        let notSync = (first[kCMSampleAttachmentKey_NotSync] as? Bool) ?? false
        return !notSync
    }
}
#endif

// MARK: - Cross-Platform Hardware Decoder (CMSampleBuffer -> AVSampleBufferDisplayLayer & VTDecompressionSession)

public enum GlassDecoderPacketOutcome {
    case codecConfigLoaded
    case discardedAwaitingKeyframe(gapDetected: Bool, needsKeyframeRequest: Bool)
    case sampleBuffer(CMSampleBuffer, didResync: Bool)
}

/// Reconstructs `CMVideoFormatDescription` from `.codecConfig` packets and turns compressed
/// H.264/HEVC access units from the M1 HTTP prototype relay into `CMSampleBuffer`s for
/// `AVSampleBufferDisplayLayer` (without UIImage/NSImage bitmap conversion),
/// plus supports real hardware `VTDecompressionSession` pixel-buffer decoding for verification.
/// Enforces clean keyframe resync on connect, reconnect, or any non-contiguous `frameSeq` gap
/// so corrupted dependent macroblocks are NEVER decoded (#252).
public final class WindowGlassHardwareDecoder: @unchecked Sendable {
    private let lock = NSLock()
    private var activeCodec: GlassCodec?
    private var formatDescription: CMVideoFormatDescription?
    private var decompressionSession: VTDecompressionSession?
    private var decodedFrameCount: Int64 = 0
    private var _lastAcceptedFrameSeq: UInt32 = 0
    private var _awaitingKeyframe: Bool = true
    private var _hasCompletedInitialSync: Bool = false
    private var _discardedDependentFrames: Int = 0
    private var _resyncCount: Int = 0

    public init() {}

    deinit {
        invalidate()
    }

    public var hasFormatDescription: Bool {
        lock.lock()
        defer { lock.unlock() }
        return formatDescription != nil
    }

    public var currentCodec: GlassCodec? {
        lock.lock()
        defer { lock.unlock() }
        return activeCodec
    }

    public var lastAcceptedFrameSeq: UInt32 {
        lock.lock()
        defer { lock.unlock() }
        return _lastAcceptedFrameSeq
    }

    public var awaitingKeyframe: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _awaitingKeyframe
    }

    public var discardedDependentFrames: Int {
        lock.lock()
        defer { lock.unlock() }
        return _discardedDependentFrames
    }

    public var resyncCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return _resyncCount
    }

    /// Explicitly marks the stream as needing a fresh keyframe (e.g. on reconnect or display flush).
    public func markAwaitingKeyframe() {
        lock.lock()
        defer { lock.unlock() }
        _awaitingKeyframe = true
        _lastAcceptedFrameSeq = 0
    }

    /// Processes a `GlassFramePacket` with full sequence-gap detection & keyframe resync gating (#252):
    /// - `.codecConfig` loads `CMVideoFormatDescription`
    /// - On connect, reconnect, or any non-contiguous `frameSeq > lastAcceptedFrameSeq + 1`:
    ///   sets `awaitingKeyframe = true`, discards dependent non-keyframe packets cleanly (`discardedDependentFrames += 1`),
    ///   and signals `needsKeyframeRequest = true` so the viewer requests a fresh IDR.
    /// - Resumes decoding ONLY once current `codecConfig` is loaded AND a fresh `.keyframe` arrives (`resyncCount += 1`).
    public func ingestPacket(_ packet: GlassFramePacket) throws -> GlassDecoderPacketOutcome {
        lock.lock()
        defer { lock.unlock() }

        let codec = packet.header.codec
        let isCodecConfig = packet.header.flags.contains(.codecConfig)
        let isKeyframe = packet.header.flags.contains(.keyframe)

        // Scan Annex-B NAL unit ranges directly inside `packet.payload` with zero intermediate copies.
        var allRanges: [Range<Int>] = []
        var paramRanges: [Range<Int>] = []
        var vclRanges: [Range<Int>] = []
        packet.payload.withUnsafeBytes { raw in
            let bytes = raw.bindMemory(to: UInt8.self)
            allRanges = GlassNALFraming.annexBNALURanges(in: bytes)
            paramRanges.reserveCapacity(3)
            vclRanges.reserveCapacity(allRanges.count)
            for range in allRanges {
                if GlassNALFraming.isParameterSetNALU(firstByte: bytes[range.lowerBound], codec: codec) {
                    paramRanges.append(range)
                } else {
                    vclRanges.append(range)
                }
            }
        }

        func materializeRanges(_ ranges: [Range<Int>]) -> [Data] {
            packet.payload.withUnsafeBytes { raw -> [Data] in
                guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return [] }
                return ranges.map { Data(bytes: base.advanced(by: $0.lowerBound), count: $0.count) }
            }
        }

        if isCodecConfig {
            let effectiveRanges = paramRanges.isEmpty ? allRanges : paramRanges
            let desc = try GlassNALFraming.makeFormatDescription(
                codec: codec,
                parameterSets: materializeRanges(effectiveRanges)
            )
            setFormatDescriptionLocked(desc, codec: codec)
            return .codecConfigLoaded
        }

        // Also gracefully accept inline parameter sets if present in a keyframe.
        if !paramRanges.isEmpty && (formatDescription == nil || activeCodec != codec) {
            let desc = try GlassNALFraming.makeFormatDescription(
                codec: codec,
                parameterSets: materializeRanges(paramRanges)
            )
            setFormatDescriptionLocked(desc, codec: codec)
        }

        // Require codec config before decoding any access unit.
        guard let formatDesc = formatDescription else {
            _awaitingKeyframe = true
            if !isKeyframe {
                _discardedDependentFrames += 1
            }
            return .discardedAwaitingKeyframe(gapDetected: true, needsKeyframeRequest: true)
        }

        // Detect dropped interframes via non-contiguous frameSeq!
        let seq = packet.header.frameSeq
        let gapDetected = _lastAcceptedFrameSeq > 0 && seq > _lastAcceptedFrameSeq + 1

        if !isKeyframe {
            if _awaitingKeyframe || gapDetected {
                let firstTransitionToAwait = !_awaitingKeyframe && gapDetected
                _awaitingKeyframe = true
                _discardedDependentFrames += 1
                return .discardedAwaitingKeyframe(
                    gapDetected: gapDetected,
                    needsKeyframeRequest: firstTransitionToAwait || gapDetected
                )
            }
        }

        var didResync = false
        if isKeyframe {
            if _awaitingKeyframe {
                _awaitingKeyframe = false
                if _hasCompletedInitialSync || gapDetected {
                    _resyncCount += 1
                    didResync = true
                }
                _hasCompletedInitialSync = true
            }
        }

        let sampleBuffer = try buildSampleBufferLocked(
            packet: packet,
            vclRanges: vclRanges,
            formatDesc: formatDesc
        )
        _lastAcceptedFrameSeq = seq
        return .sampleBuffer(sampleBuffer, didResync: didResync)
    }

    /// Convenience wrapper returning a display-ready `CMSampleBuffer` (or `nil` for codec config / discarded dependent frames).
    public func makeSampleBuffer(from packet: GlassFramePacket) throws -> CMSampleBuffer? {
        switch try ingestPacket(packet) {
        case .codecConfigLoaded, .discardedAwaitingKeyframe:
            return nil
        case .sampleBuffer(let sb, _):
            return sb
        }
    }

    private func buildSampleBufferLocked(
        packet: GlassFramePacket,
        vclRanges: [Range<Int>],
        formatDesc: CMVideoFormatDescription
    ) throws -> CMSampleBuffer {
        let blockCount: Int
        if !vclRanges.isEmpty {
            blockCount = vclRanges.reduce(0) { $0 + 4 + $1.count }
        } else if !packet.payload.isEmpty {
            blockCount = packet.payload.count
        } else {
            throw WindowGlassVideoError.encoderMissingData
        }

        var blockBufferOut: CMBlockBuffer?
        let allocStatus = CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault,
            memoryBlock: nil,
            blockLength: blockCount,
            blockAllocator: kCFAllocatorDefault,
            customBlockSource: nil,
            offsetToData: 0,
            dataLength: blockCount,
            flags: 0,
            blockBufferOut: &blockBufferOut
        )
        guard allocStatus == kCMBlockBufferNoErr, let blockBuffer = blockBufferOut else {
            throw WindowGlassVideoError.blockBufferCreationFailed(allocStatus)
        }

        let copyStatus: OSStatus = packet.payload.withUnsafeBytes { rawBuf in
            guard let srcBase = rawBuf.baseAddress else { return kCMBlockBufferBadLengthParameterErr }
            if vclRanges.isEmpty {
                return CMBlockBufferReplaceDataBytes(
                    with: srcBase,
                    blockBuffer: blockBuffer,
                    offsetIntoDestination: 0,
                    dataLength: blockCount
                )
            }

            // Write 4-byte BE length prefixes + VCL NAL units directly into the CMBlockBuffer (1 copy total).
            var dstLengthAtOffset = 0
            var dstPointer: UnsafeMutablePointer<CChar>?
            let ptrStatus = CMBlockBufferGetDataPointer(
                blockBuffer,
                atOffset: 0,
                lengthAtOffsetOut: &dstLengthAtOffset,
                totalLengthOut: nil,
                dataPointerOut: &dstPointer
            )
            if ptrStatus == kCMBlockBufferNoErr, let dstPointer, dstLengthAtOffset >= blockCount {
                let dstBytes = UnsafeMutableRawPointer(dstPointer).assumingMemoryBound(to: UInt8.self)
                var writeOffset = 0
                for range in vclRanges {
                    let len = UInt32(range.count)
                    dstBytes[writeOffset] = UInt8((len >> 24) & 0xFF)
                    dstBytes[writeOffset + 1] = UInt8((len >> 16) & 0xFF)
                    dstBytes[writeOffset + 2] = UInt8((len >> 8) & 0xFF)
                    dstBytes[writeOffset + 3] = UInt8(len & 0xFF)
                    writeOffset += 4
                    memcpy(dstBytes.advanced(by: writeOffset), srcBase.advanced(by: range.lowerBound), range.count)
                    writeOffset += range.count
                }
                return kCMBlockBufferNoErr
            }

            var writeOffset = 0
            for range in vclRanges {
                var bigLen = UInt32(range.count).bigEndian
                let lenStatus = withUnsafeBytes(of: &bigLen) { lenBuf -> OSStatus in
                    guard let lenBase = lenBuf.baseAddress else { return kCMBlockBufferBadLengthParameterErr }
                    return CMBlockBufferReplaceDataBytes(
                        with: lenBase,
                        blockBuffer: blockBuffer,
                        offsetIntoDestination: writeOffset,
                        dataLength: 4
                    )
                }
                guard lenStatus == kCMBlockBufferNoErr else { return lenStatus }
                writeOffset += 4
                let dataStatus = CMBlockBufferReplaceDataBytes(
                    with: srcBase.advanced(by: range.lowerBound),
                    blockBuffer: blockBuffer,
                    offsetIntoDestination: writeOffset,
                    dataLength: range.count
                )
                guard dataStatus == kCMBlockBufferNoErr else { return dataStatus }
                writeOffset += range.count
            }
            return kCMBlockBufferNoErr
        }
        guard copyStatus == kCMBlockBufferNoErr else {
            throw WindowGlassVideoError.blockBufferCreationFailed(copyStatus)
        }

        decodedFrameCount += 1
        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: 60),
            presentationTimeStamp: CMTime(value: decodedFrameCount, timescale: 60),
            decodeTimeStamp: .invalid
        )
        var sampleSize = blockCount
        var sampleBufferOut: CMSampleBuffer?
        let sbStatus = CMSampleBufferCreateReady(
            allocator: kCFAllocatorDefault,
            dataBuffer: blockBuffer,
            formatDescription: formatDesc,
            sampleCount: 1,
            sampleTimingEntryCount: 1,
            sampleTimingArray: &timing,
            sampleSizeEntryCount: 1,
            sampleSizeArray: &sampleSize,
            sampleBufferOut: &sampleBufferOut
        )
        guard sbStatus == noErr, let sampleBuffer = sampleBufferOut else {
            throw WindowGlassVideoError.sampleBufferCreationFailed(sbStatus)
        }

        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: true) {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(
                dict,
                Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
            )
            if !packet.header.flags.contains(.keyframe) {
                CFDictionarySetValue(
                    dict,
                    Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
                    Unmanaged.passUnretained(kCFBooleanTrue).toOpaque()
                )
            }
        }

        return sampleBuffer
    }

    /// Decodes a `GlassFramePacket` through a real hardware `VTDecompressionSession` into a `CVPixelBuffer`.
    /// Returns `nil` for `.codecConfig` packets (which initialize the decoder session).
    public func decodeToPixelBuffer(from packet: GlassFramePacket) throws -> CVPixelBuffer? {
        guard let sampleBuffer = try makeSampleBuffer(from: packet) else {
            return nil
        }

        lock.lock()
        defer { lock.unlock() }

        guard let formatDesc = formatDescription else {
            throw WindowGlassVideoError.missingCodecConfig
        }
        let session = try ensureDecompressionSessionLocked(formatDesc: formatDesc)

        final class DecodeBox: @unchecked Sendable {
            var pixelBuffer: CVPixelBuffer?
            var error: Error?
        }
        let box = DecodeBox()

        let decodeStatus = VTDecompressionSessionDecodeFrame(
            session,
            sampleBuffer: sampleBuffer,
            flags: [],
            infoFlagsOut: nil
        ) { status, _, imageBuffer, _, _ in
            guard status == noErr else {
                box.error = WindowGlassVideoError.decoderDecodeFailed(status)
                return
            }
            box.pixelBuffer = imageBuffer
        }
        guard decodeStatus == noErr else {
            throw WindowGlassVideoError.decoderDecodeFailed(decodeStatus)
        }

        let waitStatus = VTDecompressionSessionWaitForAsynchronousFrames(session)
        guard waitStatus == noErr else {
            throw WindowGlassVideoError.decoderDecodeFailed(waitStatus)
        }

        if let err = box.error {
            throw err
        }
        guard let pb = box.pixelBuffer else {
            throw WindowGlassVideoError.decoderNoPixelBuffer
        }
        return pb
    }

    public func reset() {
        lock.lock()
        defer { lock.unlock() }
        invalidateLocked()
    }

    public func invalidate() {
        lock.lock()
        defer { lock.unlock() }
        invalidateLocked()
    }

    private func setFormatDescriptionLocked(_ desc: CMVideoFormatDescription, codec: GlassCodec) {
        if let existing = decompressionSession,
           !VTDecompressionSessionCanAcceptFormatDescription(existing, formatDescription: desc)
        {
            VTDecompressionSessionInvalidate(existing)
            decompressionSession = nil
        }
        formatDescription = desc
        activeCodec = codec
    }

    private func ensureDecompressionSessionLocked(formatDesc: CMVideoFormatDescription) throws -> VTDecompressionSession {
        if let existing = decompressionSession,
           VTDecompressionSessionCanAcceptFormatDescription(existing, formatDescription: formatDesc)
        {
            return existing
        }
        if let old = decompressionSession {
            VTDecompressionSessionInvalidate(old)
            decompressionSession = nil
        }

        let attrs: [CFString: Any] = [
            kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
            kCVPixelBufferIOSurfacePropertiesKey: [:] as [CFString: Any],
        ]
        var sessionOut: VTDecompressionSession?
        let status = VTDecompressionSessionCreate(
            allocator: kCFAllocatorDefault,
            formatDescription: formatDesc,
            decoderSpecification: nil,
            imageBufferAttributes: attrs as CFDictionary,
            outputCallback: nil,
            decompressionSessionOut: &sessionOut
        )
        guard status == noErr, let created = sessionOut else {
            throw WindowGlassVideoError.decoderSessionCreationFailed(status)
        }
        decompressionSession = created
        return created
    }

    private func invalidateLocked() {
        if let session = decompressionSession {
            VTDecompressionSessionInvalidate(session)
            decompressionSession = nil
        }
        formatDescription = nil
        activeCodec = nil
        decodedFrameCount = 0
        _lastAcceptedFrameSeq = 0
        _awaitingKeyframe = true
    }
}

// MARK: - Live AVSampleBufferDisplayLayer Controller & SwiftUI View (Direct CMSampleBuffer Enqueue; M1 HTTP Prototype Relay)

@MainActor
public final class WindowGlassDisplayController {
    public let decoder = WindowGlassHardwareDecoder()
    public weak var displayLayer: AVSampleBufferDisplayLayer?
    /// Fires ONLY when a real `AVSampleBufferDisplayLayer` is attached (`displayLayer != nil`)
    /// and `CATransaction` commits after `sampleBufferRenderer.enqueue`.
    /// Measures `input-to-display-transaction-ack` — explicitly NOT physical panel scanout or optical glass-to-glass.
    public var onDisplayTransactionCommitted: ((UInt32, UInt64) -> Void)?
    /// Fires ONLY when `displayLayer == nil` (headless decode verification).
    /// NEVER emits `onDisplayTransactionCommitted` or populates display-transaction sample counts (#253).
    public var onHeadlessFrameDecoded: ((UInt32, UInt64) -> Void)?
    public var onDecodeError: ((String) -> Void)?
    public var onKeyframeResyncNeeded: (() -> Void)?
    public var onDependentFrameDiscarded: (() -> Void)?
    public var onKeyframeResyncCompleted: (() -> Void)?

    private let obsidianBackgroundColor = CGColor(red: 11.0 / 255.0, green: 12.0 / 255.0, blue: 14.0 / 255.0, alpha: 1.0)

    public init() {}

    public func attach(layer: AVSampleBufferDisplayLayer) {
        guard displayLayer !== layer else { return }
        self.displayLayer = layer
        layer.videoGravity = .resizeAspect
        layer.backgroundColor = obsidianBackgroundColor
    }

    /// Feeds a `VGLS` packet straight into `AVSampleBufferDisplayLayer` (Metal compositor).
    /// On any non-contiguous `frameSeq` gap, flushes the display layer, discards dependent interframes
    /// cleanly, and signals `onKeyframeResyncNeeded` so a fresh IDR is requested (#252).
    /// Strictly separates headless decode ack (`displayLayer == nil`) from display-transaction commit ack (`displayLayer != nil`) (#253).
    @discardableResult
    public func enqueue(packet: GlassFramePacket) -> Bool {
        do {
            let outcome = try decoder.ingestPacket(packet)
            switch outcome {
            case .codecConfigLoaded:
                return true
            case .discardedAwaitingKeyframe(let gapDetected, let needsKeyframeRequest):
                if gapDetected {
                    displayLayer?.sampleBufferRenderer.flush()
                }
                onDependentFrameDiscarded?()
                if needsKeyframeRequest {
                    onKeyframeResyncNeeded?()
                }
                return false
            case .sampleBuffer(let sampleBuffer, let didResync):
                if didResync {
                    onKeyframeResyncCompleted?()
                }
                guard let layer = displayLayer else {
                    // Headless path (no attached CALayer): emit ONLY headless decode ack — NEVER display transaction ack!
                    let nowNs = DispatchTime.now().uptimeNanoseconds
                    onHeadlessFrameDecoded?(packet.header.echoInputSeq, nowNs)
                    return true
                }

                let renderer = layer.sampleBufferRenderer
                if renderer.status == .failed {
                    renderer.flush()
                }

                let echoSeq = packet.header.echoInputSeq
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                CATransaction.setCompletionBlock { [weak self] in
                    let committedNs = DispatchTime.now().uptimeNanoseconds
                    self?.onDisplayTransactionCommitted?(echoSeq, committedNs)
                }
                renderer.enqueue(sampleBuffer)
                CATransaction.commit()
                return true
            }
        } catch {
            onDecodeError?(error.localizedDescription)
            return false
        }
    }

    public func flush(removeImage: Bool = false) {
        if let renderer = displayLayer?.sampleBufferRenderer {
            if removeImage {
                renderer.flush(removingDisplayedImage: true, completionHandler: nil)
            } else {
                renderer.flush()
            }
        }
        decoder.reset()
    }
}

#if os(macOS)
public final class WindowGlassDisplayHostView: NSView {
    public let sampleBufferLayer = AVSampleBufferDisplayLayer()

    public override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        layer = sampleBufferLayer
        sampleBufferLayer.videoGravity = .resizeAspect
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    public override func layout() {
        super.layout()
        sampleBufferLayer.frame = bounds
    }
}

public struct WindowGlassDisplayView: NSViewRepresentable {
    public let controller: WindowGlassDisplayController

    public init(controller: WindowGlassDisplayController) {
        self.controller = controller
    }

    public func makeNSView(context: Context) -> WindowGlassDisplayHostView {
        let view = WindowGlassDisplayHostView(frame: .zero)
        controller.attach(layer: view.sampleBufferLayer)
        return view
    }

    public func updateNSView(_ nsView: WindowGlassDisplayHostView, context: Context) {
        controller.attach(layer: nsView.sampleBufferLayer)
    }
}
#elseif os(iOS)
public final class WindowGlassDisplayHostView: UIView {
    public override class var layerClass: AnyClass {
        AVSampleBufferDisplayLayer.self
    }

    public var sampleBufferLayer: AVSampleBufferDisplayLayer {
        layer as! AVSampleBufferDisplayLayer
    }

    public override init(frame: CGRect) {
        super.init(frame: frame)
        sampleBufferLayer.videoGravity = .resizeAspect
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
}

public struct WindowGlassDisplayView: UIViewRepresentable {
    public let controller: WindowGlassDisplayController

    public init(controller: WindowGlassDisplayController) {
        self.controller = controller
    }

    public func makeUIView(context: Context) -> WindowGlassDisplayHostView {
        let view = WindowGlassDisplayHostView(frame: .zero)
        controller.attach(layer: view.sampleBufferLayer)
        return view
    }

    public func updateUIView(_ uiView: WindowGlassDisplayHostView, context: Context) {
        controller.attach(layer: uiView.sampleBufferLayer)
    }
}
#endif
