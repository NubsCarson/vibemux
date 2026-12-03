// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { randomBytes, randomUUID } from "node:crypto";
import { callerHasScope, constantTimeHashEquals, type ApiCallerIdentity } from "./deviceGrants.ts";

export const GLASS_FRAME_MAGIC = "VGLS";
export const GLASS_FRAME_MAGIC_BYTES = [0x56, 0x47, 0x4c, 0x53] as const;
export const GLASS_FRAME_HEADER_BYTES = 48;
export const GLASS_FRAME_VERSION = 1;
export const GLASS_FRAME_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const GLASS_VIEWER_BACKPRESSURE_BYTES = 256 * 1024;
export const GLASS_STREAM_CONTENT_TYPE = "application/vnd.vibemux.window-glass+vgls";
export const GLASS_RELAY_TRANSPORT_KIND = "m1_http_prototype";

export const GLASS_FLAG_KEYFRAME = 1 << 0;
export const GLASS_FLAG_CODEC_CONFIG = 1 << 1;

export const GLASS_CODEC_H264 = 1;
export const GLASS_CODEC_HEVC = 2;

export type GlassCodec = "h264" | "hevc";
export type GlassSourceKind = "synthetic_in_app" | "external_window";
export type GlassSessionStatus = "watching" | "controlled" | "stopped";
export type GlassStopReason =
  | "host_stopped"
  | "controller_stopped"
  | "screen_locked"
  | "window_closed"
  | "daemon_shutdown"
  | null;
export type GlassViewerRole = "watch" | "control";
export type GlassInputEventKind = "click" | "move" | "down" | "up" | "scroll" | "text" | "key";
export type GlassInputModifier = "shift" | "control" | "option" | "command";

export interface GlassWindowIdentity {
  readonly windowId: string;
  readonly windowInstanceId: string;
  readonly ownerPid: number;
  readonly appBundleId: string;
  readonly title: string;
  readonly sourceKind: GlassSourceKind;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly scaleFactor: number;
  readonly focused: boolean;
  readonly windowMinimized: boolean;
  readonly secureInputActive: boolean;
  readonly screenLocked: boolean;
}

export interface GlassSessionState {
  readonly sessionId: string;
  readonly window: GlassWindowIdentity;
  readonly status: GlassSessionStatus;
  readonly stopReason: GlassStopReason;
  readonly epoch: number;
  readonly controllerClientId: string | null;
  readonly controllerGrantId: string | null;
  readonly controllerLabel: string | null;
  readonly codec: GlassCodec;
  readonly fps: number;
  readonly frameSeq: number;
  readonly keyframeRequestedSeq: number;
  readonly lastInputSeq: number;
  readonly droppedFrames: number;
  readonly viewerCount: number;
  readonly legacySyntheticDemoAllowed: boolean;
  readonly accessibilityGranted: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface GlassFrameHeader {
  readonly version: number;
  readonly flags: number;
  readonly isKeyframe: boolean;
  readonly isCodecConfig: boolean;
  readonly codec: GlassCodec;
  readonly frameSeq: number;
  readonly echoInputSeq: number;
  readonly captureMs: number;
  readonly encodeUs: number;
  readonly serverRelayUs: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly payloadLen: number;
  readonly controlEpoch: number;
}

export interface GlassFrameEncodeInput {
  readonly version?: number;
  readonly flags?: number;
  readonly isKeyframe?: boolean;
  readonly isCodecConfig?: boolean;
  readonly codec: GlassCodec;
  readonly frameSeq: number;
  readonly echoInputSeq: number;
  readonly captureMs: number;
  readonly encodeUs: number;
  readonly serverRelayUs: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly controlEpoch: number;
}

export interface DecodedGlassFramePacket {
  readonly header: GlassFrameHeader;
  readonly payload: Buffer;
  readonly totalBytes: number;
}

export interface GlassInputEvent {
  readonly kind: GlassInputEventKind;
  readonly xNorm?: number;
  readonly yNorm?: number;
  readonly button?: "left" | "right";
  readonly deltaX?: number;
  readonly deltaY?: number;
  readonly text?: string;
  readonly key?: string;
  readonly modifiers?: readonly GlassInputModifier[];
}

export interface CreateGlassSessionInput {
  readonly windowId: string;
  readonly windowInstanceId?: string;
  readonly windowToken?: string;
  readonly ownerPid: number;
  readonly appBundleId: string;
  readonly title: string;
  readonly sourceKind: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly scaleFactor?: number;
  readonly focused?: boolean;
  readonly windowMinimized?: boolean;
  readonly secureInputActive?: boolean;
  readonly screenLocked?: boolean;
  readonly codec?: string;
  readonly fps?: number;
  readonly allowLegacySyntheticDemo?: boolean;
  readonly externalWindowOptIn?: boolean;
  readonly pickerConsentVerified?: boolean;
  readonly screenRecordingGranted?: boolean;
  readonly accessibilityGranted?: boolean;
}

export interface UpdateGlassSessionStateInput {
  readonly focused?: boolean;
  readonly windowMinimized?: boolean;
  readonly windowClosed?: boolean;
  readonly accessibilityGranted?: boolean;
  readonly secureInputActive?: boolean;
  readonly screenLocked?: boolean;
  readonly widthPx?: number;
  readonly heightPx?: number;
  readonly scaleFactor?: number;
  readonly title?: string;
  readonly fps?: number;
}

export interface IngestGlassFrameInput {
  readonly frameSeq?: number;
  readonly codec?: GlassCodec;
  readonly flags: number;
  readonly captureMs: number;
  readonly encodeUs: number;
  readonly echoInputSeq: number;
  readonly widthPx?: number;
  readonly heightPx?: number;
}

export interface IngestGlassFrameResult {
  readonly ok: true;
  readonly frameSeq: number;
  readonly deliveredViewers: number;
  readonly droppedFrames: number;
  readonly totalDroppedFrames: number;
  readonly serverRelayUs: number;
}

export interface GlassTakeoverInput {
  readonly clientId: string;
  readonly label?: string;
  readonly expectedWindowId: string;
  readonly expectedWindowInstanceId: string;
  readonly expectedOwnerPid?: number;
}

export interface GlassReleaseInput {
  readonly clientId: string;
  readonly controlEpoch?: number;
}

export interface GlassSubmitInputRequest {
  readonly clientId: string;
  readonly controlEpoch: number;
  readonly expectedWindowId: string;
  readonly expectedWindowInstanceId: string;
  readonly expectedOwnerPid?: number;
  readonly inputSeq: number;
  readonly clientSentMs: number;
  readonly event: GlassInputEvent;
}

export interface GlassSubmitInputResponse {
  readonly ok: true;
  readonly accepted: true;
  readonly inputSeq: number;
  readonly controlEpoch: number;
  readonly receivedAtMs: number;
}

export interface GlassHostInputEvent {
  readonly event: "glass.input";
  readonly data: {
    readonly sessionId: string;
    readonly controlEpoch: number;
    readonly clientId: string;
    readonly grantId: string | null;
    readonly inputSeq: number;
    readonly clientSentMs: number;
    readonly receivedAtMs: number;
    readonly windowId: string;
    readonly windowInstanceId: string;
    readonly event: GlassInputEvent;
  };
}

export interface GlassHostKeyframeEvent {
  readonly event: "glass.keyframe";
  readonly data: {
    readonly sessionId: string;
    readonly keyframeRequestedSeq: number;
    readonly requestedByClientId: string | null;
    readonly ts: number;
  };
}

export interface GlassHostControlEvent {
  readonly event: "glass.control";
  readonly data: {
    readonly sessionId: string;
    readonly status: GlassSessionStatus;
    readonly epoch: number;
    readonly controllerClientId: string | null;
    readonly controllerGrantId: string | null;
    readonly controllerLabel: string | null;
    readonly reason: string;
    readonly ts: number;
  };
}

export interface GlassHostStopEvent {
  readonly event: "glass.stop";
  readonly data: {
    readonly sessionId: string;
    readonly status: "stopped";
    readonly stopReason: GlassStopReason;
    readonly epoch: number;
    readonly ts: number;
  };
}

export type GlassHostSseEvent =
  | GlassHostInputEvent
  | GlassHostKeyframeEvent
  | GlassHostControlEvent
  | GlassHostStopEvent;

export interface GlassViewerSink {
  readonly clientId: string;
  readonly role: GlassViewerRole;
  readonly callerKind?: ApiCallerIdentity["kind"];
  readonly grantId: string | null;
  readonly legacyTokenId?: string | null;
  readonly getQueuedBytes: () => number;
  readonly write: (packet: Buffer) => void;
  readonly writeFrame?: (header: Buffer, payload: Buffer) => void;
  readonly close: () => void;
}

export class WindowGlassError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "WindowGlassError";
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

function clampUint32(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(0xffffffff, Math.trunc(value)) >>> 0;
}

function clampEpochMs(value: number): bigint {
  if (!Number.isFinite(value) || value <= 0) return 0n;
  return BigInt(Math.trunc(value));
}

/** @throws {never} */
export function parseGlassCodec(raw: unknown): GlassCodec | undefined {
  if (typeof raw === "number") {
    if (raw === GLASS_CODEC_H264) return "h264";
    if (raw === GLASS_CODEC_HEVC) return "hevc";
    return undefined;
  }
  if (typeof raw !== "string") return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "h264" || normalized === "avc" || normalized === "1") return "h264";
  if (normalized === "hevc" || normalized === "h265" || normalized === "2") return "hevc";
  return undefined;
}

const DIGITS_ONLY_RE = /^\d+$/;

/** @throws {never} */
export function parseGlassFlagsHeader(raw: string | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return 0;
  if (DIGITS_ONLY_RE.test(trimmed)) {
    return Number.parseInt(trimmed, 10) & 0xff;
  }
  let mask = 0;
  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (token === "keyframe" || token === "idr") mask |= GLASS_FLAG_KEYFRAME;
    if (token === "codecconfig" || token === "codec_config" || token === "config") mask |= GLASS_FLAG_CODEC_CONFIG;
  }
  return mask;
}

function writeGlassFrameHeader(
  target: Buffer,
  input: GlassFrameEncodeInput,
  payloadByteLength: number,
  version: number,
): void {
  let flags = (input.flags ?? 0) & 0xff;
  if (input.isKeyframe) flags |= GLASS_FLAG_KEYFRAME;
  if (input.isCodecConfig) flags |= GLASS_FLAG_CODEC_CONFIG;
  const codecByte = input.codec === "hevc" ? GLASS_CODEC_HEVC : GLASS_CODEC_H264;
  target[0] = GLASS_FRAME_MAGIC_BYTES[0];
  target[1] = GLASS_FRAME_MAGIC_BYTES[1];
  target[2] = GLASS_FRAME_MAGIC_BYTES[2];
  target[3] = GLASS_FRAME_MAGIC_BYTES[3];
  target[4] = version & 0xff;
  target[5] = flags & 0xff;
  target[6] = codecByte;
  target[7] = 0;
  target.writeUInt32BE(clampUint32(input.frameSeq), 8);
  target.writeUInt32BE(clampUint32(input.echoInputSeq), 12);
  target.writeBigUInt64BE(clampEpochMs(input.captureMs), 16);
  target.writeUInt32BE(clampUint32(input.encodeUs), 24);
  target.writeUInt32BE(clampUint32(input.serverRelayUs), 28);
  target.writeUInt32BE(clampUint32(input.widthPx), 32);
  target.writeUInt32BE(clampUint32(input.heightPx), 36);
  target.writeUInt32BE(payloadByteLength >>> 0, 40);
  target.writeUInt32BE(clampUint32(input.controlEpoch), 44);
}

function validateGlassFrameEncodeArgs(input: GlassFrameEncodeInput, payloadByteLength: number): number {
  if (payloadByteLength > GLASS_FRAME_MAX_PAYLOAD_BYTES) {
    throw new WindowGlassError(
      413,
      "FRAME_TOO_LARGE",
      `Frame payload exceeds maximum ${String(GLASS_FRAME_MAX_PAYLOAD_BYTES)} bytes`,
    );
  }
  const version = input.version ?? GLASS_FRAME_VERSION;
  if (version !== GLASS_FRAME_VERSION) {
    throw new WindowGlassError(400, "UNSUPPORTED_FRAME_VERSION", `Unsupported VGLS version: ${String(version)}`);
  }
  return version;
}

function encodeGlassFrameHeader(input: GlassFrameEncodeInput, payloadByteLength: number): Buffer {
  const version = validateGlassFrameEncodeArgs(input, payloadByteLength);
  const header = Buffer.allocUnsafe(GLASS_FRAME_HEADER_BYTES);
  writeGlassFrameHeader(header, input, payloadByteLength, version);
  return header;
}

function concatGlassFrame(header: Buffer, payload: Buffer): Buffer {
  if (payload.byteLength === 0) return header;
  const packet = Buffer.allocUnsafe(GLASS_FRAME_HEADER_BYTES + payload.byteLength);
  header.copy(packet, 0, 0, GLASS_FRAME_HEADER_BYTES);
  payload.copy(packet, GLASS_FRAME_HEADER_BYTES);
  return packet;
}

export function encodeGlassFramePacket(input: GlassFrameEncodeInput, payload: Uint8Array | Buffer): Buffer {
  const version = validateGlassFrameEncodeArgs(input, payload.byteLength);
  const packet = Buffer.allocUnsafe(GLASS_FRAME_HEADER_BYTES + payload.byteLength);
  writeGlassFrameHeader(packet, input, payload.byteLength, version);
  if (payload.byteLength > 0) {
    if (Buffer.isBuffer(payload)) {
      payload.copy(packet, GLASS_FRAME_HEADER_BYTES);
    } else {
      packet.set(payload, GLASS_FRAME_HEADER_BYTES);
    }
  }
  return packet;
}

export function decodeGlassFramePacket(raw: Uint8Array | Buffer, offset = 0): DecodedGlassFramePacket {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (offset < 0 || buf.byteLength - offset < GLASS_FRAME_HEADER_BYTES) {
    throw new WindowGlassError(400, "INVALID_GLASS_FRAME", "Buffer too short for 48-byte VGLS header");
  }
  if (
    buf[offset] !== GLASS_FRAME_MAGIC_BYTES[0] ||
    buf[offset + 1] !== GLASS_FRAME_MAGIC_BYTES[1] ||
    buf[offset + 2] !== GLASS_FRAME_MAGIC_BYTES[2] ||
    buf[offset + 3] !== GLASS_FRAME_MAGIC_BYTES[3]
  ) {
    throw new WindowGlassError(400, "INVALID_GLASS_MAGIC", "Invalid VGLS packet magic");
  }
  const version = buf[offset + 4] ?? 0;
  if (version !== GLASS_FRAME_VERSION) {
    throw new WindowGlassError(400, "UNSUPPORTED_FRAME_VERSION", `Unsupported VGLS version ${String(version)}`);
  }
  const flags = buf[offset + 5] ?? 0;
  const codec = parseGlassCodec(buf[offset + 6] ?? 0);
  if (codec === undefined) {
    throw new WindowGlassError(400, "INVALID_GLASS_CODEC", `Unsupported VGLS codec byte ${String(buf[offset + 6])}`);
  }
  const frameSeq = buf.readUInt32BE(offset + 8);
  const echoInputSeq = buf.readUInt32BE(offset + 12);
  const captureMs = Number(buf.readBigUInt64BE(offset + 16));
  const encodeUs = buf.readUInt32BE(offset + 24);
  const serverRelayUs = buf.readUInt32BE(offset + 28);
  const widthPx = buf.readUInt32BE(offset + 32);
  const heightPx = buf.readUInt32BE(offset + 36);
  const payloadLen = buf.readUInt32BE(offset + 40);
  const controlEpoch = buf.readUInt32BE(offset + 44);
  if (payloadLen > GLASS_FRAME_MAX_PAYLOAD_BYTES) {
    throw new WindowGlassError(413, "FRAME_TOO_LARGE", `VGLS payloadLen ${String(payloadLen)} exceeds max`);
  }
  const totalBytes = GLASS_FRAME_HEADER_BYTES + payloadLen;
  if (buf.byteLength - offset < totalBytes) {
    throw new WindowGlassError(400, "TRUNCATED_GLASS_FRAME", "Truncated VGLS frame payload");
  }
  const payload = Buffer.from(buf.subarray(offset + GLASS_FRAME_HEADER_BYTES, offset + totalBytes));
  return {
    header: {
      version,
      flags,
      isKeyframe: (flags & GLASS_FLAG_KEYFRAME) !== 0,
      isCodecConfig: (flags & GLASS_FLAG_CODEC_CONFIG) !== 0,
      codec,
      frameSeq,
      echoInputSeq,
      captureMs,
      encodeUs,
      serverRelayUs,
      widthPx,
      heightPx,
      payloadLen,
      controlEpoch,
    },
    payload,
    totalBytes,
  };
}

function restampPacketControlEpoch(packet: Buffer, controlEpoch: number): Buffer {
  const stampedEpoch = clampUint32(controlEpoch);
  if (packet.byteLength >= GLASS_FRAME_HEADER_BYTES && packet.readUInt32BE(44) === stampedEpoch) {
    return packet;
  }
  const copy = Buffer.allocUnsafe(packet.byteLength);
  packet.copy(copy);
  copy.writeUInt32BE(stampedEpoch, 44);
  return copy;
}

const VALID_INPUT_KINDS = new Set<GlassInputEventKind>(["click", "move", "down", "up", "scroll", "text", "key"]);

function normalizeModifiers(raw: unknown): readonly GlassInputModifier[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: GlassInputModifier[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const lowered = item.trim().toLowerCase();
    if (lowered === "shift") out.push("shift");
    else if (lowered === "control" || lowered === "ctrl") out.push("control");
    else if (lowered === "option" || lowered === "alt") out.push("option");
    else if (lowered === "command" || lowered === "meta" || lowered === "cmd") out.push("command");
  }
  return out;
}

export function validateGlassInputEvent(raw: unknown): GlassInputEvent {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new WindowGlassError(400, "INVALID_INPUT_EVENT", "event object is required");
  }
  const record = raw as Record<string, unknown>;
  const rawKind = typeof record.kind === "string" ? record.kind.trim().toLowerCase() : "";
  if (!VALID_INPUT_KINDS.has(rawKind as GlassInputEventKind)) {
    throw new WindowGlassError(400, "INVALID_INPUT_EVENT", `Unsupported input event kind: ${JSON.stringify(rawKind)}`);
  }
  const kind = rawKind as GlassInputEventKind;
  const xNorm = typeof record.xNorm === "number" && Number.isFinite(record.xNorm) ? record.xNorm : undefined;
  const yNorm = typeof record.yNorm === "number" && Number.isFinite(record.yNorm) ? record.yNorm : undefined;
  if ((xNorm !== undefined && (xNorm < 0 || xNorm > 1)) || (yNorm !== undefined && (yNorm < 0 || yNorm > 1))) {
    throw new WindowGlassError(400, "INVALID_INPUT_COORDS", "xNorm and yNorm must be within [0, 1]");
  }
  const rawButton = typeof record.button === "string" ? record.button.trim().toLowerCase() : undefined;
  const button = rawButton === "left" || rawButton === "right" ? rawButton : undefined;
  const deltaX = typeof record.deltaX === "number" && Number.isFinite(record.deltaX) ? record.deltaX : undefined;
  const deltaY = typeof record.deltaY === "number" && Number.isFinite(record.deltaY) ? record.deltaY : undefined;
  const text = typeof record.text === "string" ? record.text : undefined;
  if (text !== undefined && text.length > 4096) {
    throw new WindowGlassError(400, "INVALID_INPUT_TEXT", "text payload exceeds 4096 characters");
  }
  const key = typeof record.key === "string" && record.key.trim().length > 0 ? record.key.trim().slice(0, 64) : undefined;
  const modifiers = normalizeModifiers(record.modifiers);
  return {
    kind,
    ...(xNorm !== undefined ? { xNorm } : {}),
    ...(yNorm !== undefined ? { yNorm } : {}),
    ...(button !== undefined ? { button } : {}),
    ...(deltaX !== undefined ? { deltaX } : {}),
    ...(deltaY !== undefined ? { deltaY } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(key !== undefined ? { key } : {}),
    ...(modifiers !== undefined ? { modifiers } : {}),
  };
}

interface MutableGlassWindowIdentity {
  windowId: string;
  windowInstanceId: string;
  ownerPid: number;
  appBundleId: string;
  title: string;
  sourceKind: GlassSourceKind;
  widthPx: number;
  heightPx: number;
  scaleFactor: number;
  focused: boolean;
  windowMinimized: boolean;
  secureInputActive: boolean;
  screenLocked: boolean;
}

interface RegisteredViewer extends GlassViewerSink {
  readonly viewerId: string;
}

interface StoredGlassFrame {
  readonly header: Buffer;
  readonly payload: Buffer;
  combined: Buffer | null;
}

interface GlassSessionInternal {
  readonly sessionId: string;
  readonly hostSecret: string;
  readonly windowToken: string | null;
  readonly legacySyntheticDemoAllowed: boolean;
  accessibilityGranted: boolean;
  readonly window: MutableGlassWindowIdentity;
  status: GlassSessionStatus;
  stopReason: GlassStopReason;
  epoch: number;
  controllerClientId: string | null;
  controllerCallerKind: ApiCallerIdentity["kind"] | null;
  controllerGrantId: string | null;
  controllerLegacyTokenId: string | null;
  controllerLabel: string | null;
  codec: GlassCodec;
  fps: number;
  frameSeq: number;
  keyframeRequestedSeq: number;
  lastInputSeq: number;
  droppedFrames: number;
  readonly createdAt: number;
  updatedAt: number;
  latestCodecConfigFrame: StoredGlassFrame | null;
  latestKeyframeFrame: StoredGlassFrame | null;
  latestKeyframeFrameSeq: number;
  latestCodecConfigAndKeyframeSame: boolean;
  readonly viewers: Map<string, RegisteredViewer>;
  readonly hostEventListeners: Set<(event: GlassHostSseEvent) => void>;
}

function toPublicSessionState(session: GlassSessionInternal): GlassSessionState {
  return {
    sessionId: session.sessionId,
    window: {
      windowId: session.window.windowId,
      windowInstanceId: session.window.windowInstanceId,
      ownerPid: session.window.ownerPid,
      appBundleId: session.window.appBundleId,
      title: session.window.title,
      sourceKind: session.window.sourceKind,
      widthPx: session.window.widthPx,
      heightPx: session.window.heightPx,
      scaleFactor: session.window.scaleFactor,
      focused: session.window.focused,
      windowMinimized: session.window.windowMinimized,
      secureInputActive: session.window.secureInputActive,
      screenLocked: session.window.screenLocked,
    },
    status: session.status,
    stopReason: session.stopReason,
    epoch: session.epoch,
    controllerClientId: session.controllerClientId,
    controllerGrantId: session.controllerGrantId,
    controllerLabel: session.controllerLabel,
    codec: session.codec,
    fps: session.fps,
    frameSeq: session.frameSeq,
    keyframeRequestedSeq: session.keyframeRequestedSeq,
    lastInputSeq: session.lastInputSeq,
    droppedFrames: session.droppedFrames,
    viewerCount: session.viewers.size,
    legacySyntheticDemoAllowed: session.legacySyntheticDemoAllowed,
    accessibilityGranted: session.accessibilityGranted,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

function requireNonEmptyString(value: unknown, code: string, fieldName: string, maxLen = 256): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new WindowGlassError(400, code, `${fieldName} is required`);
  }
  return value.trim().slice(0, maxLen);
}

function requirePositiveInt(value: unknown, code: string, fieldName: string, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > max) {
    throw new WindowGlassError(400, code, `${fieldName} must be an integer between 1 and ${String(max)}`);
  }
  return value;
}

export class WindowGlassManager {
  private readonly sessions = new Map<string, GlassSessionInternal>();

  private getSessionOrThrow(sessionId: string): GlassSessionInternal {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new WindowGlassError(404, "WINDOW_GLASS_SESSION_NOT_FOUND", `Window Glass session not found: ${sessionId}`);
    }
    return session;
  }

  private assertOptionalHostSecret(session: GlassSessionInternal, hostSecret?: string): void {
    if (hostSecret === undefined || hostSecret.trim().length === 0) return;
    if (!constantTimeHashEquals(session.hostSecret, hostSecret.trim())) {
      throw new WindowGlassError(403, "INVALID_HOST_SECRET", "X-Glass-Host-Secret does not match session host");
    }
  }

  private emitHostEvent(session: GlassSessionInternal, event: GlassHostSseEvent): void {
    if (session.hostEventListeners.size === 0) return;
    for (const listener of session.hostEventListeners) {
      try {
        listener(event);
      } catch {
        session.hostEventListeners.delete(listener);
      }
    }
  }

  private emitControlChange(session: GlassSessionInternal, reason: string, ts = Date.now()): void {
    this.emitHostEvent(session, {
      event: "glass.control",
      data: {
        sessionId: session.sessionId,
        status: session.status,
        epoch: session.epoch,
        controllerClientId: session.controllerClientId,
        controllerGrantId: session.controllerGrantId,
        controllerLabel: session.controllerLabel,
        reason,
        ts,
      },
    });
  }

  private closeAllViewers(session: GlassSessionInternal): void {
    if (session.viewers.size === 0) return;
    const activeViewers = [...session.viewers.values()];
    session.viewers.clear();
    for (const viewer of activeViewers) {
      try {
        viewer.close();
      } catch {
        continue;
      }
    }
  }

  private assertCallerCanAccessSession(session: GlassSessionInternal, caller?: ApiCallerIdentity): void {
    if (!caller || caller.kind !== "paired_legacy") return;
    if (session.window.sourceKind !== "synthetic_in_app" || !session.legacySyntheticDemoAllowed) {
      throw new WindowGlassError(
        403,
        "GLASS_GRANT_REQUIRED",
        "Legacy QR paired tokens require an approved per-device Window Glass grant unless the host explicitly opts this synthetic demo in",
      );
    }
  }

  private isCallerActiveController(
    session: GlassSessionInternal,
    caller: ApiCallerIdentity,
    clientId?: string,
  ): boolean {
    if (session.status !== "controlled" || session.controllerCallerKind === null) return false;
    if (session.controllerCallerKind !== caller.kind) return false;
    if (clientId !== undefined && session.controllerClientId !== clientId) return false;
    if (caller.kind === "device_grant") {
      return session.controllerGrantId !== null && session.controllerGrantId === caller.grantId;
    }
    if (caller.kind === "paired_legacy") {
      return session.controllerLegacyTokenId === (caller.legacyTokenId ?? null);
    }
    return true;
  }

  private releaseActiveControl(session: GlassSessionInternal, reason: string, now = Date.now()): boolean {
    if (session.status !== "controlled" && session.controllerClientId === null) {
      return false;
    }
    session.status = "watching";
    session.controllerClientId = null;
    session.controllerCallerKind = null;
    session.controllerGrantId = null;
    session.controllerLegacyTokenId = null;
    session.controllerLabel = null;
    session.epoch += 1;
    session.updatedAt = now;
    this.emitControlChange(session, reason, now);
    return true;
  }

  private stopSessionInternal(session: GlassSessionInternal, reason: Exclude<GlassStopReason, null>, now = Date.now()): void {
    if (session.status === "stopped") return;
    const hadController = session.controllerClientId !== null;
    session.status = "stopped";
    session.stopReason = reason;
    session.controllerClientId = null;
    session.controllerCallerKind = null;
    session.controllerGrantId = null;
    session.controllerLegacyTokenId = null;
    session.controllerLabel = null;
    session.epoch += 1;
    session.updatedAt = now;
    session.latestCodecConfigFrame = null;
    session.latestKeyframeFrame = null;
    session.latestCodecConfigAndKeyframeSame = false;
    if (hadController) {
      this.emitControlChange(session, reason, now);
    }
    this.emitHostEvent(session, {
      event: "glass.stop",
      data: {
        sessionId: session.sessionId,
        status: "stopped",
        stopReason: reason,
        epoch: session.epoch,
        ts: now,
      },
    });
    this.closeAllViewers(session);
  }

  listSessions(includeStopped = false, caller?: ApiCallerIdentity): GlassSessionState[] {
    const out: GlassSessionState[] = [];
    for (const session of this.sessions.values()) {
      if (!includeStopped && session.status === "stopped") continue;
      if (
        caller?.kind === "paired_legacy" &&
        (session.window.sourceKind !== "synthetic_in_app" || !session.legacySyntheticDemoAllowed)
      ) {
        continue;
      }
      out.push(toPublicSessionState(session));
    }
    return out;
  }

  getSession(sessionId: string, caller?: ApiCallerIdentity): GlassSessionState {
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    return toPublicSessionState(session);
  }

  createSession(input: CreateGlassSessionInput): {
    readonly ok: true;
    readonly session: GlassSessionState;
    readonly hostSecret: string;
  } {
    const rawSource = typeof input.sourceKind === "string" ? input.sourceKind.trim() : "";
    let sourceKind: GlassSourceKind;
    if (rawSource === "synthetic_in_app") {
      sourceKind = "synthetic_in_app";
    } else if (rawSource === "external_window") {
      if (
        input.externalWindowOptIn !== true ||
        input.pickerConsentVerified !== true ||
        input.screenRecordingGranted !== true
      ) {
        throw new WindowGlassError(
          403,
          "EXTERNAL_WINDOW_CONSENT_REQUIRED",
          "External window capture requires explicit externalWindowOptIn, pickerConsentVerified, and screenRecordingGranted consent",
        );
      }
      sourceKind = "external_window";
    } else {
      throw new WindowGlassError(
        400,
        "INVALID_SOURCE_KIND",
        `Unsupported Window Glass sourceKind ${JSON.stringify(rawSource)}; expected synthetic_in_app or external_window`,
      );
    }
    const windowId = requireNonEmptyString(input.windowId, "INVALID_WINDOW_ID", "windowId");
    const appBundleId = requireNonEmptyString(input.appBundleId, "INVALID_APP_BUNDLE_ID", "appBundleId");
    const title = requireNonEmptyString(input.title, "INVALID_WINDOW_TITLE", "title", 512);
    const ownerPid = requirePositiveInt(input.ownerPid, "INVALID_OWNER_PID", "ownerPid", 1_000_000_000);
    const widthPx = requirePositiveInt(input.widthPx, "INVALID_DIMENSIONS", "widthPx", 16384);
    const heightPx = requirePositiveInt(input.heightPx, "INVALID_DIMENSIONS", "heightPx", 16384);
    const windowInstanceId =
      typeof input.windowInstanceId === "string" && input.windowInstanceId.trim().length > 0
        ? input.windowInstanceId.trim().slice(0, 128)
        : randomUUID();
    const windowToken =
      typeof input.windowToken === "string" && input.windowToken.trim().length > 0 ? input.windowToken.trim() : null;
    const scaleFactor =
      typeof input.scaleFactor === "number" && Number.isFinite(input.scaleFactor) && input.scaleFactor >= 0.5 && input.scaleFactor <= 8
        ? input.scaleFactor
        : 2;
    const codec = input.codec !== undefined ? parseGlassCodec(input.codec) : "h264";
    if (codec === undefined) {
      throw new WindowGlassError(400, "INVALID_GLASS_CODEC", `Unsupported codec ${JSON.stringify(input.codec)}`);
    }
    const fps =
      typeof input.fps === "number" && Number.isInteger(input.fps) && input.fps >= 1 && input.fps <= 120 ? input.fps : 60;
    const screenLocked = input.screenLocked === true;
    const windowMinimized = input.windowMinimized === true;
    const accessibilityGranted =
      sourceKind === "external_window" ? input.accessibilityGranted === true : input.accessibilityGranted ?? true;
    const legacySyntheticDemoAllowed =
      sourceKind === "synthetic_in_app" && input.allowLegacySyntheticDemo === true;
    const now = Date.now();
    const sessionId = `wg_${randomBytes(12).toString("hex")}`;
    const hostSecret = `vbm_wgh_${randomBytes(24).toString("hex")}`;
    const session: GlassSessionInternal = {
      sessionId,
      hostSecret,
      windowToken,
      legacySyntheticDemoAllowed,
      accessibilityGranted,
      window: {
        windowId,
        windowInstanceId,
        ownerPid,
        appBundleId,
        title,
        sourceKind,
        widthPx,
        heightPx,
        scaleFactor,
        focused: input.focused ?? !windowMinimized,
        windowMinimized,
        secureInputActive: input.secureInputActive ?? false,
        screenLocked,
      },
      status: screenLocked ? "stopped" : "watching",
      stopReason: screenLocked ? "screen_locked" : null,
      epoch: 0,
      controllerClientId: null,
      controllerCallerKind: null,
      controllerGrantId: null,
      controllerLegacyTokenId: null,
      controllerLabel: null,
      codec,
      fps,
      frameSeq: 0,
      keyframeRequestedSeq: 0,
      lastInputSeq: 0,
      droppedFrames: 0,
      createdAt: now,
      updatedAt: now,
      latestCodecConfigFrame: null,
      latestKeyframeFrame: null,
      latestKeyframeFrameSeq: 0,
      latestCodecConfigAndKeyframeSame: false,
      viewers: new Map(),
      hostEventListeners: new Set(),
    };
    this.sessions.set(sessionId, session);
    return { ok: true, session: toPublicSessionState(session), hostSecret };
  }

  updateSessionState(
    sessionId: string,
    patch: UpdateGlassSessionStateInput,
    hostSecret?: string,
  ): { readonly ok: true; readonly session: GlassSessionState } {
    const session = this.getSessionOrThrow(sessionId);
    this.assertOptionalHostSecret(session, hostSecret);
    const now = Date.now();
    if (typeof patch.focused === "boolean") session.window.focused = patch.focused;
    if (typeof patch.windowMinimized === "boolean") session.window.windowMinimized = patch.windowMinimized;
    if (typeof patch.accessibilityGranted === "boolean") session.accessibilityGranted = patch.accessibilityGranted;
    if (typeof patch.secureInputActive === "boolean") session.window.secureInputActive = patch.secureInputActive;
    if (typeof patch.screenLocked === "boolean") session.window.screenLocked = patch.screenLocked;
    if (typeof patch.widthPx === "number" && Number.isInteger(patch.widthPx) && patch.widthPx > 0 && patch.widthPx <= 16384) {
      session.window.widthPx = patch.widthPx;
    }
    if (typeof patch.heightPx === "number" && Number.isInteger(patch.heightPx) && patch.heightPx > 0 && patch.heightPx <= 16384) {
      session.window.heightPx = patch.heightPx;
    }
    if (typeof patch.scaleFactor === "number" && Number.isFinite(patch.scaleFactor) && patch.scaleFactor >= 0.5 && patch.scaleFactor <= 8) {
      session.window.scaleFactor = patch.scaleFactor;
    }
    if (typeof patch.title === "string" && patch.title.trim().length > 0) {
      session.window.title = patch.title.trim().slice(0, 512);
    }
    if (typeof patch.fps === "number" && Number.isInteger(patch.fps) && patch.fps >= 1 && patch.fps <= 120) {
      session.fps = patch.fps;
    }
    session.updatedAt = now;

    if (patch.windowClosed === true) {
      this.stopSessionInternal(session, "window_closed", now);
    } else if (session.window.screenLocked) {
      this.stopSessionInternal(session, "screen_locked", now);
    } else if (
      session.status === "controlled" &&
      (!session.window.focused ||
        session.window.windowMinimized ||
        session.window.secureInputActive ||
        (session.window.sourceKind === "external_window" && !session.accessibilityGranted))
    ) {
      const reason = session.window.secureInputActive
        ? "secure_input_active"
        : session.window.sourceKind === "external_window" && !session.accessibilityGranted
          ? "accessibility_revoked"
          : session.window.windowMinimized
            ? "window_minimized"
            : "focus_lost";
      this.releaseActiveControl(session, reason, now);
    }
    return { ok: true, session: toPublicSessionState(session) };
  }

  stopSession(
    sessionId: string,
    caller: ApiCallerIdentity,
    options?: { readonly clientId?: string; readonly reason?: string; readonly hostSecret?: string },
  ): { readonly ok: true; readonly session: GlassSessionState } {
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    let stopReason: Exclude<GlassStopReason, null>;
    if (caller.kind === "admin") {
      this.assertOptionalHostSecret(session, options?.hostSecret);
      stopReason = options?.reason === "window_closed" ? "window_closed" : "host_stopped";
    } else if (this.isCallerActiveController(session, caller, options?.clientId)) {
      stopReason = "controller_stopped";
    } else {
      throw new WindowGlassError(
        403,
        "ADMIN_REQUIRED",
        "Only host admin or the active controller may stop this Window Glass session",
      );
    }
    this.stopSessionInternal(session, stopReason);
    return { ok: true, session: toPublicSessionState(session) };
  }

  ingestFrame(
    sessionId: string,
    meta: IngestGlassFrameInput,
    payload: Buffer,
    hostSecret?: string,
  ): IngestGlassFrameResult {
    const startNs = process.hrtime.bigint();
    const session = this.getSessionOrThrow(sessionId);
    this.assertOptionalHostSecret(session, hostSecret);
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Cannot ingest frames into a stopped Window Glass session");
    }
    if (payload.byteLength > GLASS_FRAME_MAX_PAYLOAD_BYTES) {
      throw new WindowGlassError(
        413,
        "FRAME_TOO_LARGE",
        `Frame payload exceeds maximum ${String(GLASS_FRAME_MAX_PAYLOAD_BYTES)} bytes`,
      );
    }
    const frameSeq = meta.frameSeq !== undefined && Number.isInteger(meta.frameSeq) && meta.frameSeq >= 0
      ? meta.frameSeq
      : session.frameSeq + 1;
    const codec = meta.codec ?? session.codec;
    const widthPx = meta.widthPx && meta.widthPx > 0 ? meta.widthPx : session.window.widthPx;
    const heightPx = meta.heightPx && meta.heightPx > 0 ? meta.heightPx : session.window.heightPx;
    const isKeyframe = (meta.flags & GLASS_FLAG_KEYFRAME) !== 0;
    const isCodecConfig = (meta.flags & GLASS_FLAG_CODEC_CONFIG) !== 0;
    const now = Date.now();
    session.frameSeq = frameSeq;
    session.codec = codec;
    session.window.widthPx = widthPx;
    session.window.heightPx = heightPx;
    session.updatedAt = now;

    const serverRelayUs = clampUint32(Number((process.hrtime.bigint() - startNs) / 1000n));
    const shouldCacheFrame = isCodecConfig || isKeyframe;
    if (!shouldCacheFrame && session.viewers.size === 0) {
      return {
        ok: true,
        frameSeq,
        deliveredViewers: 0,
        droppedFrames: 0,
        totalDroppedFrames: session.droppedFrames,
        serverRelayUs,
      };
    }

    const encodeInput: GlassFrameEncodeInput = {
      flags: meta.flags,
      isKeyframe,
      isCodecConfig,
      codec,
      frameSeq,
      echoInputSeq: meta.echoInputSeq,
      captureMs: meta.captureMs,
      encodeUs: meta.encodeUs,
      serverRelayUs,
      widthPx,
      heightPx,
      controlEpoch: session.epoch,
    };

    let header: Buffer | null = shouldCacheFrame ? encodeGlassFrameHeader(encodeInput, payload.byteLength) : null;
    const storedFrame: StoredGlassFrame | null =
      shouldCacheFrame && header !== null ? { header, payload, combined: null } : null;
    if (storedFrame !== null) {
      if (isCodecConfig && isKeyframe) {
        session.latestCodecConfigFrame = storedFrame;
        session.latestKeyframeFrame = storedFrame;
        session.latestKeyframeFrameSeq = frameSeq;
        session.latestCodecConfigAndKeyframeSame = true;
      } else if (isCodecConfig) {
        session.latestCodecConfigFrame = storedFrame;
        session.latestCodecConfigAndKeyframeSame = false;
      } else {
        session.latestKeyframeFrame = storedFrame;
        session.latestKeyframeFrameSeq = frameSeq;
        session.latestCodecConfigAndKeyframeSame = false;
      }
    }

    let combinedPacket: Buffer | null = null;
    let deliveredViewers = 0;
    let droppedNow = 0;
    for (const [viewerId, viewer] of session.viewers) {
      if (!isKeyframe && !isCodecConfig && viewer.getQueuedBytes() > GLASS_VIEWER_BACKPRESSURE_BYTES) {
        droppedNow += 1;
        session.droppedFrames += 1;
        continue;
      }
      header ??= encodeGlassFrameHeader(encodeInput, payload.byteLength);
      try {
        if (viewer.writeFrame !== undefined) {
          viewer.writeFrame(header, payload);
        } else {
          if (combinedPacket === null) {
            combinedPacket = concatGlassFrame(header, payload);
            if (storedFrame !== null) {
              storedFrame.combined = combinedPacket;
            }
          }
          viewer.write(combinedPacket);
        }
        deliveredViewers += 1;
      } catch {
        session.viewers.delete(viewerId);
      }
    }

    return {
      ok: true,
      frameSeq,
      deliveredViewers,
      droppedFrames: droppedNow,
      totalDroppedFrames: session.droppedFrames,
      serverRelayUs,
    };
  }

  attachViewer(
    sessionId: string,
    sink: GlassViewerSink,
    caller?: ApiCallerIdentity,
  ): { readonly session: GlassSessionState; readonly detach: () => void } {
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Window Glass session is stopped");
    }
    const viewerId = `vw_${randomBytes(8).toString("hex")}`;
    const resolvedCallerKind = sink.callerKind ?? caller?.kind;
    const resolvedLegacyTokenId =
      sink.legacyTokenId ?? (caller?.kind === "paired_legacy" ? (caller.legacyTokenId ?? null) : null);
    const registered: RegisteredViewer = {
      ...sink,
      ...(resolvedCallerKind !== undefined ? { callerKind: resolvedCallerKind } : {}),
      legacyTokenId: resolvedLegacyTokenId,
      viewerId,
    };
    session.viewers.set(viewerId, registered);

    const writeStoredFrame = (frame: StoredGlassFrame): void => {
      try {
        if (registered.writeFrame !== undefined) {
          registered.writeFrame(restampPacketControlEpoch(frame.header, session.epoch), frame.payload);
        } else {
          frame.combined ??= concatGlassFrame(frame.header, frame.payload);
          registered.write(restampPacketControlEpoch(frame.combined, session.epoch));
        }
      } catch {
        session.viewers.delete(viewerId);
      }
    };

    if (session.latestCodecConfigFrame !== null) {
      writeStoredFrame(session.latestCodecConfigFrame);
    }
    if (
      session.viewers.has(viewerId) &&
      session.latestKeyframeFrame !== null &&
      !session.latestCodecConfigAndKeyframeSame
    ) {
      writeStoredFrame(session.latestKeyframeFrame);
    }

    if (session.viewers.has(viewerId) && session.frameSeq > session.latestKeyframeFrameSeq) {
      const now = Date.now();
      session.keyframeRequestedSeq += 1;
      session.updatedAt = now;
      this.emitHostEvent(session, {
        event: "glass.keyframe",
        data: {
          sessionId: session.sessionId,
          keyframeRequestedSeq: session.keyframeRequestedSeq,
          requestedByClientId: sink.clientId,
          ts: now,
        },
      });
    }

    let detached = false;
    const matchesActiveController = (viewer: RegisteredViewer): boolean => {
      if (session.status !== "controlled") return false;
      if (session.controllerClientId !== viewer.clientId) return false;
      if (viewer.callerKind !== undefined && session.controllerCallerKind !== viewer.callerKind) return false;
      if (session.controllerCallerKind === "device_grant" && session.controllerGrantId !== viewer.grantId) return false;
      if (
        session.controllerCallerKind === "paired_legacy" &&
        session.controllerLegacyTokenId !== (viewer.legacyTokenId ?? null)
      ) {
        return false;
      }
      return true;
    };
    const detach = (): void => {
      if (detached) return;
      detached = true;
      session.viewers.delete(viewerId);
      if (matchesActiveController(registered)) {
        let hasOtherStreamForController = false;
        for (const other of session.viewers.values()) {
          if (matchesActiveController(other)) {
            hasOtherStreamForController = true;
            break;
          }
        }
        if (!hasOtherStreamForController) {
          this.releaseActiveControl(session, "controller_disconnected");
        }
      }
    };

    return { session: toPublicSessionState(session), detach };
  }

  subscribeHostEvents(
    sessionId: string,
    listener: (event: GlassHostSseEvent) => void,
    hostSecret?: string,
  ): { readonly session: GlassSessionState; readonly unsubscribe: () => void } {
    const session = this.getSessionOrThrow(sessionId);
    this.assertOptionalHostSecret(session, hostSecret);
    session.hostEventListeners.add(listener);
    return {
      session: toPublicSessionState(session),
      unsubscribe: () => {
        session.hostEventListeners.delete(listener);
      },
    };
  }

  requestKeyframe(
    sessionId: string,
    clientId?: string,
    caller?: ApiCallerIdentity,
  ): { readonly ok: true; readonly sessionId: string; readonly keyframeRequestedSeq: number } {
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Cannot request keyframe on a stopped session");
    }
    session.keyframeRequestedSeq += 1;
    const now = Date.now();
    session.updatedAt = now;
    this.emitHostEvent(session, {
      event: "glass.keyframe",
      data: {
        sessionId: session.sessionId,
        keyframeRequestedSeq: session.keyframeRequestedSeq,
        requestedByClientId: clientId?.trim() || null,
        ts: now,
      },
    });
    return { ok: true, sessionId: session.sessionId, keyframeRequestedSeq: session.keyframeRequestedSeq };
  }

  takeOverControl(
    sessionId: string,
    input: GlassTakeoverInput,
    caller: ApiCallerIdentity,
  ): { readonly ok: true; readonly session: GlassSessionState; readonly controlEpoch: number } {
    if (!callerHasScope(caller, "glass:control")) {
      throw new WindowGlassError(403, "INSUFFICIENT_SCOPE", "Device grant lacks required glass:control scope");
    }
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    const clientId = requireNonEmptyString(input.clientId, "INVALID_CLIENT_ID", "clientId", 128);
    if (session.window.screenLocked || session.stopReason === "screen_locked") {
      throw new WindowGlassError(409, "SCREEN_LOCKED", "Cannot take over control while host screen is locked");
    }
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Cannot take over control of a stopped session");
    }
    if (session.window.sourceKind === "external_window" && !session.accessibilityGranted) {
      throw new WindowGlassError(
        409,
        "ACCESSIBILITY_REQUIRED",
        "External window interactive control requires macOS Accessibility permission on the host; Watch-Only remains available",
      );
    }
    if (session.window.secureInputActive) {
      throw new WindowGlassError(409, "SECURE_INPUT_ACTIVE", "Cannot take over control while secure input is active");
    }
    if (!session.window.focused || session.window.windowMinimized) {
      throw new WindowGlassError(
        409,
        "WINDOW_NOT_FOCUSED",
        "Cannot take over control while target window is not focused or is minimized",
      );
    }
    if (
      input.expectedWindowId !== session.window.windowId ||
      input.expectedWindowInstanceId !== session.window.windowInstanceId ||
      (input.expectedOwnerPid !== undefined && input.expectedOwnerPid !== session.window.ownerPid)
    ) {
      throw new WindowGlassError(
        409,
        "WINDOW_IDENTITY_MISMATCH",
        "Expected windowId/windowInstanceId does not match the active Window Glass target",
      );
    }

    const now = Date.now();
    const fallbackLabel = caller.kind === "device_grant" ? caller.deviceLabel : "Local Host";
    const label =
      typeof input.label === "string" && input.label.trim().length > 0 ? input.label.trim().slice(0, 128) : fallbackLabel;
    session.epoch += 1;
    session.status = "controlled";
    session.controllerClientId = clientId;
    session.controllerCallerKind = caller.kind;
    session.controllerGrantId = caller.kind === "device_grant" ? caller.grantId : null;
    session.controllerLegacyTokenId = caller.kind === "paired_legacy" ? (caller.legacyTokenId ?? null) : null;
    session.controllerLabel = label;
    session.updatedAt = now;
    this.emitControlChange(session, "takeover", now);
    return { ok: true, session: toPublicSessionState(session), controlEpoch: session.epoch };
  }

  releaseControl(
    sessionId: string,
    input: GlassReleaseInput,
    caller: ApiCallerIdentity,
  ): { readonly ok: true; readonly session: GlassSessionState; readonly controlEpoch: number } {
    if (!callerHasScope(caller, "glass:control")) {
      throw new WindowGlassError(403, "INSUFFICIENT_SCOPE", "Device grant lacks required glass:control scope");
    }
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    const clientId = requireNonEmptyString(input.clientId, "INVALID_CLIENT_ID", "clientId", 128);
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Window Glass session is stopped");
    }
    if (input.controlEpoch !== undefined && input.controlEpoch !== session.epoch) {
      throw new WindowGlassError(409, "STALE_CONTROL_EPOCH", "Stale controlEpoch on control release", {
        currentEpoch: session.epoch,
      });
    }
    if (session.status === "watching") {
      return { ok: true, session: toPublicSessionState(session), controlEpoch: session.epoch };
    }
    const isOwner = caller.kind === "admin" || this.isCallerActiveController(session, caller, clientId);
    if (!isOwner) {
      throw new WindowGlassError(409, "CONTROL_REQUIRED", "Only the active controller or host admin can release control");
    }
    this.releaseActiveControl(session, "released");
    return { ok: true, session: toPublicSessionState(session), controlEpoch: session.epoch };
  }

  submitInput(
    sessionId: string,
    request: GlassSubmitInputRequest,
    caller: ApiCallerIdentity,
  ): GlassSubmitInputResponse {
    if (!callerHasScope(caller, "glass:control")) {
      throw new WindowGlassError(403, "INSUFFICIENT_SCOPE", "Device grant lacks required glass:control scope");
    }
    const session = this.getSessionOrThrow(sessionId);
    this.assertCallerCanAccessSession(session, caller);
    const clientId = requireNonEmptyString(request.clientId, "INVALID_CLIENT_ID", "clientId", 128);
    if (!Number.isInteger(request.controlEpoch) || request.controlEpoch < 0) {
      throw new WindowGlassError(400, "INVALID_CONTROL_EPOCH", "controlEpoch must be a non-negative integer");
    }
    if (!Number.isInteger(request.inputSeq) || request.inputSeq < 0) {
      throw new WindowGlassError(400, "INVALID_INPUT_SEQ", "inputSeq must be a non-negative integer");
    }
    const event = validateGlassInputEvent(request.event);

    if (session.window.screenLocked || session.stopReason === "screen_locked") {
      throw new WindowGlassError(409, "SCREEN_LOCKED", "Input blocked because host screen is locked");
    }
    if (session.status === "stopped") {
      throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Input blocked because Window Glass session is stopped");
    }
    if (session.window.sourceKind === "external_window" && !session.accessibilityGranted) {
      throw new WindowGlassError(
        409,
        "ACCESSIBILITY_REQUIRED",
        "Input blocked because external window control requires macOS Accessibility permission on the host",
      );
    }
    if (session.window.secureInputActive) {
      throw new WindowGlassError(409, "SECURE_INPUT_ACTIVE", "Input blocked while macOS secure input is active");
    }
    if (!session.window.focused || session.window.windowMinimized) {
      throw new WindowGlassError(409, "WINDOW_NOT_FOCUSED", "Input blocked because target window is not focused or is minimized");
    }
    if (
      request.expectedWindowId !== session.window.windowId ||
      request.expectedWindowInstanceId !== session.window.windowInstanceId ||
      (request.expectedOwnerPid !== undefined && request.expectedOwnerPid !== session.window.ownerPid)
    ) {
      throw new WindowGlassError(
        409,
        "WINDOW_IDENTITY_MISMATCH",
        "Input blocked because target window identity does not match",
      );
    }
    if (session.epoch > 0 && request.controlEpoch !== session.epoch) {
      throw new WindowGlassError(409, "STALE_CONTROL_EPOCH", "Input blocked due to stale controlEpoch", {
        currentEpoch: session.epoch,
      });
    }
    const callerGrantId = caller.kind === "device_grant" ? caller.grantId : null;
    if (!this.isCallerActiveController(session, caller, clientId)) {
      throw new WindowGlassError(
        409,
        "CONTROL_REQUIRED",
        "Watch mode is read-only; acquire Take Over control before sending input",
      );
    }

    const receivedAtMs = Date.now();
    session.lastInputSeq = request.inputSeq;
    session.updatedAt = receivedAtMs;
    this.emitHostEvent(session, {
      event: "glass.input",
      data: {
        sessionId: session.sessionId,
        controlEpoch: session.epoch,
        clientId,
        grantId: callerGrantId,
        inputSeq: request.inputSeq,
        clientSentMs: Number.isFinite(request.clientSentMs) ? Math.trunc(request.clientSentMs) : receivedAtMs,
        receivedAtMs,
        windowId: session.window.windowId,
        windowInstanceId: session.window.windowInstanceId,
        event,
      },
    });
    return {
      ok: true,
      accepted: true,
      inputSeq: request.inputSeq,
      controlEpoch: session.epoch,
      receivedAtMs,
    };
  }

  revokeGrant(grantId: string): readonly string[] {
    const affected = new Set<string>();
    for (const session of this.sessions.values()) {
      for (const [viewerId, viewer] of session.viewers) {
        if (viewer.grantId === grantId) {
          session.viewers.delete(viewerId);
          affected.add(session.sessionId);
          try {
            viewer.close();
          } catch {
            continue;
          }
        }
      }
      if (session.status === "controlled" && session.controllerGrantId === grantId) {
        this.releaseActiveControl(session, "grant_revoked");
        affected.add(session.sessionId);
      }
    }
    return [...affected];
  }

  /** @throws {never} */
  shutdown(): void {
    const now = Date.now();
    for (const session of this.sessions.values()) {
      this.stopSessionInternal(session, "daemon_shutdown", now);
      session.hostEventListeners.clear();
    }
  }
}
