// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { Duration, Effect, Fiber, Schedule } from "effect";
import { VIBEMUX_VERSION, scrubSecrets } from "@vibemux/core";
import {
  MAX_ATTACHMENT_JSON_BYTES,
  decodeAttachmentBase64,
  getMaxAttachmentBytes,
  parseAttachmentMimeType,
} from "./attachments.ts";
import { DaemonError, VibemuxDaemon, type VibemuxDaemonOptions } from "./daemon.vibe";
import { handleMcpJsonRpc } from "./mcp.vibe";
import { registerModelInferencePort, routeModelConnections, routeModelInference, unregisterModelInferencePort } from "./modelConnections.ts";
import { IpRateLimiter } from "./pairing.ts";
import { resolveSmartPairingNetwork, startBonjourAdvertiser } from "./platform.ts";
import {
  PreviewSessionRegistry,
  buildPreviewSetCookieHeader,
  isAllowedPreviewPort,
  parsePreviewCookie,
} from "./preview.ts";
import {
  parseControlClientKind,
  parseRateLimitWindow,
  parseSessionControlRole,
  type McpAttachmentKind,
  type McpTransportKind,
  type PairingNetworkInfo,
  type SessionControlFenceInput,
} from "./types.vibe";
import { parseVaultKindFilter } from "./vault.ts";
import {
  MAX_VOICE_AUDIO_BYTES,
  MAX_VOICE_TRANSCRIBE_JSON_BYTES,
  decodeVoiceAudioBase64,
  probeBlueboxVoice,
  resolveBlueboxVoiceBaseUrl,
  synthesizeBlueboxSpeech,
  transcribeBlueboxAudio,
} from "./voice.ts";
import { assertRealpathContained } from "./worktrees.ts";

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_CONCURRENT_SSE_CLIENTS = 64;
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const SKILL_DISCOVERY_PATHS = new Set(["/SKILL.md", "/.well-known/agent-skills/vibemux/SKILL.md"]);
const PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "x-real-ip",
  "true-client-ip",
] as const;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' http: https:; frame-ancestors 'none'";

const MAX_PREVIEW_RESPONSE_BYTES = 32 * 1024 * 1024;
const PREVIEW_UPSTREAM_TIMEOUT_MS = 15_000;
const PREVIEW_STRIPPED_RESPONSE_HEADERS = new Set([
  "x-frame-options",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "upgrade",
]);
const PREVIEW_FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "range",
  "if-none-match",
  "if-modified-since",
  "user-agent",
  "cache-control",
] as const;

function buildSecurityHeaders(noStore: boolean): Record<string, string> {
  return {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy": CONTENT_SECURITY_POLICY,
    ...(noStore ? { "cache-control": "no-store" } : {}),
  };
}

function isLoopbackBindHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function isLoopbackOrigin(originHeader: string): boolean {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

export function checkDirectLoopbackRequest(req: IncomingMessage): { readonly ok: boolean; readonly reason?: string } {
  const remoteAddress = req.socket.remoteAddress ?? "";
  if (!LOOPBACK_ADDRESSES.has(remoteAddress)) {
    return { ok: false, reason: `Non-loopback socket address rejected: ${remoteAddress}` };
  }
  for (const header of PROXY_HEADERS) {
    if (req.headers[header] !== undefined) {
      return { ok: false, reason: `Proxy header "${header}" rejected on local control plane` };
    }
  }
  const host = req.headers.host;
  if (typeof host !== "string" || !LOOPBACK_HOST_RE.test(host.trim())) {
    return { ok: false, reason: `Non-loopback Host header rejected: ${String(host ?? "")}` };
  }
  const secFetchSite = req.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.trim().toLowerCase() === "cross-site") {
    return { ok: false, reason: 'Cross-site request rejected ("Sec-Fetch-Site: cross-site")' };
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim().length > 0 && !isLoopbackOrigin(origin.trim())) {
    return { ok: false, reason: `Non-loopback Origin header rejected: ${origin}` };
  }
  return { ok: true };
}

function extractBearerHeader(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const trimmed = header.slice("Bearer ".length).trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function verifyAdminBearerToken(req: IncomingMessage, expectedToken: string): boolean {
  if (expectedToken.length === 0) return false;
  const raw = extractBearerHeader(req);
  if (!raw) return false;
  return constantTimeEquals(raw, expectedToken);
}

function verifyBearerToken(
  req: IncomingMessage,
  expectedToken: string,
  daemon?: VibemuxDaemon,
): boolean {
  const raw = extractBearerHeader(req);
  if (!raw) return false;
  if (expectedToken.length > 0 && constantTimeEquals(raw, expectedToken)) {
    return true;
  }
  return daemon ? daemon.verifyPairedToken(raw) : false;
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...buildSecurityHeaders(true),
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(payload);
}

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "Malformed URL path encoding" });
  }
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const declared = req.headers["content-length"];
  if (typeof declared === "string" && /^\d+$/.test(declared.trim())) {
    const declaredBytes = Number.parseInt(declared.trim(), 10);
    if (Number.isSafeInteger(declaredBytes) && declaredBytes > maxBytes) {
      throw new DaemonError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${String(maxBytes)} bytes`,
      });
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const rawChunk of req) {
    const buf = typeof rawChunk === "string" ? Buffer.from(rawChunk, "utf8") : (rawChunk as Buffer);
    total += buf.length;
    if (total > maxBytes) {
      throw new DaemonError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${String(maxBytes)} bytes`,
      });
    }
    chunks.push(buf);
  }
  return total === 0 ? Buffer.alloc(0) : Buffer.concat(chunks, total);
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return {};
  const text = raw.toString("utf8").trim();
  if (text.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new DaemonError({ status: 400, code: "INVALID_JSON", message: "Malformed JSON request body" });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new DaemonError({ status: 400, code: "INVALID_JSON", message: "JSON request body must be an object" });
  }
  return parsed as Record<string, unknown>;
}

function wantsJsonResponse(req: IncomingMessage, url: URL): boolean {
  if (url.searchParams.get("format")?.trim().toLowerCase() === "json") return true;
  const accept = (req.headers.accept ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("audio/") && !accept.includes("*/*");
}

function asOptionalString(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "string" && val.trim().length > 0) return val;
  }
  return undefined;
}

function readModelConnectionId(body: Record<string, unknown>): string | undefined {
  const value = body.modelConnectionId;
  if (value == null) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new DaemonError({ status: 400, code: "INVALID_MODEL_CONNECTION", message: "modelConnectionId must be a saved connection ID." });
  }
  return value.trim();
}

function asOptionalNumber(body: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return undefined;
}

function asOptionalBoolean(body: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "boolean") return val;
  }
  return undefined;
}

function asOptionalStringArray(body: Record<string, unknown>, key: string): string[] | undefined {
  const val = body[key];
  if (!Array.isArray(val)) return undefined;
  return val.filter((item): item is string => typeof item === "string");
}

function parseControlFenceFromBody(body: Record<string, unknown>): SessionControlFenceInput | undefined {
  const clientId = asOptionalString(body, "clientId");
  const rawKind = asOptionalString(body, "clientKind");
  const rawRole = asOptionalString(body, "role");
  const rawEpoch = body.controlEpoch;
  let controlEpoch: number | undefined;
  if (rawEpoch !== undefined && rawEpoch !== null) {
    if (typeof rawEpoch !== "number" || !Number.isInteger(rawEpoch) || rawEpoch < 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_CONTROL_EPOCH",
        message: "controlEpoch must be a non-negative integer",
      });
    }
    controlEpoch = rawEpoch;
  }
  const clientKind = rawKind !== undefined ? parseControlClientKind(rawKind) : undefined;
  if (rawKind !== undefined && clientKind === undefined) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_CLIENT_KIND",
      message: `Unsupported clientKind ${JSON.stringify(rawKind)}; expected mac, ios, web, or cli`,
    });
  }
  const role = rawRole !== undefined ? parseSessionControlRole(rawRole) : undefined;
  if (rawRole !== undefined && role === undefined) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_CONTROL_ROLE",
      message: `Unsupported control role ${JSON.stringify(rawRole)}; expected watch or control`,
    });
  }
  if (clientId === undefined && clientKind === undefined && controlEpoch === undefined && role === undefined) {
    return undefined;
  }
  return {
    ...(clientId !== undefined ? { clientId } : {}),
    ...(clientKind !== undefined ? { clientKind } : {}),
    ...(controlEpoch !== undefined ? { controlEpoch } : {}),
    ...(role !== undefined ? { role } : {}),
  };
}

function asOptionalStringRecord(body: Record<string, unknown>, key: string): Record<string, string> | undefined {
  const val = body[key];
  if (typeof val !== "object" || val === null || Array.isArray(val)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

interface SseTracker {
  active: number;
}

function openSse(
  req: IncomingMessage,
  res: ServerResponse,
  tracker: SseTracker,
  setup: (writeEvent: (event: string, data: unknown) => void) => () => void,
): void {
  if (tracker.active >= MAX_CONCURRENT_SSE_CLIENTS) {
    sendJson(res, 503, { error: "Too many concurrent SSE streams", code: "SSE_LIMIT_REACHED" });
    return;
  }
  tracker.active += 1;
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store, no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });

  let cleaned = false;
  let unsubscribe = (): void => undefined;
  let heartbeatFiber: Fiber.Fiber<unknown, never> | null = null;

  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    tracker.active = Math.max(0, tracker.active - 1);
    unsubscribe();
    if (heartbeatFiber !== null) {
      const fiber = heartbeatFiber;
      heartbeatFiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  };

  const writeRaw = (frame: string): void => {
    if (cleaned || res.writableEnded || res.destroyed) return;
    try {
      res.write(frame);
    } catch {
      cleanup();
    }
  };

  const writeEvent = (event: string, data: unknown): void => {
    writeRaw(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  unsubscribe = setup(writeEvent);
  heartbeatFiber = Effect.runFork(
    Effect.repeat(
      Effect.sync(() => {
        writeRaw(": ping\n\n");
      }),
      Schedule.spaced(Duration.seconds(15)),
    ),
  );

  req.once("close", cleanup);
  res.once("close", cleanup);
  res.once("error", cleanup);
}

function serveStaticFile(staticDir: string, pathname: string, res: ServerResponse, headOnly = false): boolean {
  if (!existsSync(staticDir)) return false;
  const canonicalRoot = realpathSync(staticDir);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const cleanPath = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
  let candidate = resolve(canonicalRoot, cleanPath);
  try {
    candidate = assertRealpathContained(candidate, [canonicalRoot]);
  } catch {
    return false;
  }
  if (!existsSync(candidate) || statSync(candidate).isDirectory()) {
    candidate = join(canonicalRoot, "index.html");
  }
  if (!existsSync(candidate)) return false;
  let canonicalFile: string;
  try {
    canonicalFile = assertRealpathContained(candidate, [canonicalRoot]);
  } catch {
    return false;
  }
  const mime = MIME_TYPES[extname(canonicalFile).toLowerCase()] ?? "application/octet-stream";
  const content = readFileSync(canonicalFile);
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": mime,
    "content-length": String(content.length),
    "cache-control": extname(canonicalFile) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  });
  res.end(headOnly ? undefined : content);
  return true;
}

async function routeVoiceRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  blueboxUrlOverride?: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (
    path !== "/api/voice/health" &&
    path !== "/api/voice/voices" &&
    path !== "/api/voice/speak" &&
    path !== "/api/voice/transcribe"
  ) {
    return false;
  }

  const resolveTarget = (): string =>
    resolveBlueboxVoiceBaseUrl({
      ...(blueboxUrlOverride !== undefined ? { blueboxUrl: blueboxUrlOverride } : {}),
      mcpAttachments: daemon.store.listMcpAttachments(),
    });

  if (method === "GET" && path === "/api/voice/health") {
    const blueboxUrl = resolveTarget();
    sendJson(res, 200, await probeBlueboxVoice(blueboxUrl));
    return true;
  }

  if (method === "GET" && path === "/api/voice/voices") {
    const blueboxUrl = resolveTarget();
    const health = await probeBlueboxVoice(blueboxUrl);
    sendJson(res, 200, {
      ok: true,
      voices: health.voices,
      available: health.available,
      blueboxUrl: health.blueboxUrl,
      ...(health.error !== undefined ? { error: health.error } : {}),
    });
    return true;
  }

  if (method === "POST" && path === "/api/voice/speak") {
    const blueboxUrl = resolveTarget();
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    const voiceId = asOptionalString(body, "voiceId", "voice");
    const modelId = asOptionalString(body, "modelId", "model");
    const hasSpeed = Object.hasOwn(body, "speed") && body.speed !== undefined;
    const speed = hasSpeed ? (typeof body.speed === "number" ? body.speed : Number.NaN) : undefined;
    const result = await synthesizeBlueboxSpeech(blueboxUrl, {
      text,
      ...(voiceId !== undefined ? { voiceId } : {}),
      ...(modelId !== undefined ? { modelId } : {}),
      ...(speed !== undefined ? { speed } : {}),
    });
    if (wantsJsonResponse(req, url)) {
      sendJson(res, 200, {
        ok: true,
        audioBase64: result.audio.toString("base64"),
        mimeType: result.contentType,
        engine: result.engine,
        voiceId: result.voiceId,
        latencyMs: result.latencyMs,
        text: result.sanitizedText,
      });
      return true;
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(true),
      "content-type": result.contentType,
      "content-length": String(result.audio.length),
      "x-vibemux-voice-engine": result.engine,
      "x-vibemux-voice-id": result.voiceId,
      "x-vibemux-voice-latency-ms": String(result.latencyMs),
    });
    res.end(result.audio);
    return true;
  }

  if (method === "POST" && path === "/api/voice/transcribe") {
    const blueboxUrl = resolveTarget();
    const rawContentType = (req.headers["content-type"] ?? "").trim();
    const lowerContentType = rawContentType.toLowerCase();
    const queryModel = url.searchParams.get("model")?.trim() || undefined;
    const queryLanguage = url.searchParams.get("language")?.trim() || undefined;

    if (lowerContentType.includes("application/json")) {
      const body = await readJsonBody(req, MAX_VOICE_TRANSCRIBE_JSON_BYTES);
      const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      const audio = decodeVoiceAudioBase64(audioBase64);
      const mimeType = asOptionalString(body, "mimeType", "contentType");
      const model = asOptionalString(body, "model") ?? queryModel;
      const language = asOptionalString(body, "language") ?? queryLanguage;
      const result = await transcribeBlueboxAudio(blueboxUrl, {
        audio,
        ...(mimeType !== undefined ? { mimeType } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(language !== undefined ? { language } : {}),
      });
      sendJson(res, 200, result);
      return true;
    }

    if (
      lowerContentType.length === 0 ||
      lowerContentType.startsWith("audio/") ||
      lowerContentType.startsWith("application/octet-stream")
    ) {
      const audio = await readRawBody(req, MAX_VOICE_AUDIO_BYTES);
      const mimeType = lowerContentType.startsWith("audio/") ? rawContentType : "audio/wav";
      const result = await transcribeBlueboxAudio(blueboxUrl, {
        audio,
        mimeType,
        ...(queryModel !== undefined ? { model: queryModel } : {}),
        ...(queryLanguage !== undefined ? { language: queryLanguage } : {}),
      });
      sendJson(res, 200, result);
      return true;
    }

    throw new DaemonError({
      status: 415,
      code: "UNSUPPORTED_MEDIA_TYPE",
      message: "POST /api/voice/transcribe accepts audio/* binary bytes or application/json with audioBase64",
    });
  }

  return false;
}

async function routePostureConfigAndAttachmentRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (path === "/api/posture") {
    if (method === "GET") {
      sendJson(res, 200, { ok: true, posture: await daemon.getSafetyPosture() });
      return true;
    }
    if (method === "PUT") {
      const body = await readJsonBody(req);
      const actorHeader = (req.headers["x-vibemux-actor"] ?? "").toString().trim().toLowerCase();
      const bodyActor = asOptionalString(body, "actor")?.trim().toLowerCase();
      const actor =
        actorHeader === "agent" || actorHeader === "actoragent" || bodyActor === "agent" || bodyActor === "actoragent"
          ? "ActorAgent"
          : "ActorHuman";
      const posture = await daemon.setSafetyPosture(asOptionalString(body, "posture") ?? "", actor);
      sendJson(res, 200, { ok: true, posture });
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or PUT /api/posture" }, { allow: "GET, PUT" });
    return true;
  }

  if (path === "/api/config") {
    if (method === "GET") {
      sendJson(res, 200, await daemon.getConfig());
      return true;
    }
    if (method === "PUT") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await daemon.updateConfig(body));
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or PUT /api/config" }, { allow: "GET, PUT" });
    return true;
  }

  const attachmentItemMatch = /^\/api\/sessions\/([^/]+)\/attachments\/([^/]+)$/.exec(path);
  if ((method === "GET" || method === "HEAD") && attachmentItemMatch) {
    const sessionId = safeDecodeParam(attachmentItemMatch[1] ?? "");
    const attachmentId = safeDecodeParam(attachmentItemMatch[2] ?? "");
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
    const isHead = method === "HEAD";
    const { attachment, range } = await daemon.readSessionAttachmentRange(
      sessionId,
      attachmentId,
      rangeHeader,
      isHead,
    );
    if (range.status === 416) {
      res.writeHead(416, {
        ...buildSecurityHeaders(false),
        "accept-ranges": "bytes",
        "content-range": `bytes */${String(range.totalBytes)}`,
        "cache-control": "private, no-store",
      });
      res.end();
      return true;
    }
    if (range.status === 206 && range.start !== undefined && range.end !== undefined) {
      const chunkLen = range.end - range.start + 1;
      res.writeHead(206, {
        ...buildSecurityHeaders(false),
        "content-type": attachment.mimeType,
        "accept-ranges": "bytes",
        "content-range": `bytes ${String(range.start)}-${String(range.end)}/${String(range.totalBytes)}`,
        "content-length": String(chunkLen),
        "content-disposition": `inline; filename="${attachment.filename}"`,
        "cache-control": "private, no-store",
      });
      res.end(isHead ? undefined : range.data);
      return true;
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(false),
      "content-type": attachment.mimeType,
      "accept-ranges": "bytes",
      "content-length": String(range.totalBytes),
      "content-disposition": `inline; filename="${attachment.filename}"`,
      "cache-control": "private, no-store",
    });
    res.end(isHead ? undefined : range.data);
    return true;
  }

  const attachmentsCollectionMatch = /^\/api\/sessions\/([^/]+)\/attachments$/.exec(path);
  if (attachmentsCollectionMatch) {
    const sessionId = safeDecodeParam(attachmentsCollectionMatch[1] ?? "");
    if (method === "GET") {
      sendJson(res, 200, { ok: true, attachments: await daemon.listSessionAttachments(sessionId) });
      return true;
    }
    if (method === "POST") {
      const rawContentType = (req.headers["content-type"] ?? "").trim();
      const lowerContentType = rawContentType.toLowerCase();
      const rawFlag = url.searchParams.get("raw")?.trim().toLowerCase();
      const forceRaw = rawFlag === "1" || rawFlag === "true";
      if (lowerContentType.includes("application/json") && !forceRaw) {
        const body = await readJsonBody(req, MAX_ATTACHMENT_JSON_BYTES);
        const rawMime = asOptionalString(body, "mimeType", "contentType") ?? "";
        const mimeType = parseAttachmentMimeType(rawMime);
        if (mimeType === undefined) {
          throw new DaemonError({
            status: 415,
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: `Unsupported attachment MIME type: ${JSON.stringify(rawMime)}`,
          });
        }
        const dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64 : "";
        const data = decodeAttachmentBase64(dataBase64, getMaxAttachmentBytes(mimeType));
        const filename = asOptionalString(body, "filename");
        const attachment = await daemon.saveSessionAttachment(sessionId, {
          ...(filename !== undefined ? { filename } : {}),
          mimeType,
          data,
        });
        sendJson(res, 201, { ok: true, attachment });
        return true;
      }

      const parsedMime = parseAttachmentMimeType(rawContentType);
      if (parsedMime === undefined) {
        throw new DaemonError({
          status: 415,
          code: "UNSUPPORTED_MEDIA_TYPE",
          message:
            "POST /api/sessions/:id/attachments accepts allowed image, video, audio, pdf, markdown, csv, text, or json payloads",
        });
      }
      const data = await readRawBody(req, getMaxAttachmentBytes(parsedMime));
      const queryFilename = url.searchParams.get("filename")?.trim() || undefined;
      const headerFilename =
        typeof req.headers["x-filename"] === "string" && req.headers["x-filename"].trim().length > 0
          ? req.headers["x-filename"].trim()
          : undefined;
      const filename = queryFilename ?? headerFilename;
      const attachment = await daemon.saveSessionAttachment(sessionId, {
        ...(filename !== undefined ? { filename } : {}),
        mimeType: parsedMime,
        data,
      });
      sendJson(res, 201, { ok: true, attachment });
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or POST" }, { allow: "GET, POST" });
    return true;
  }

  return false;
}

async function routeVaultAndAntigravityRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  previewSessions: PreviewSessionRegistry,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (method === "GET" && path === "/api/vault/status") {
    const status = await daemon.getVaultStatus();
    sendJson(res, 200, { ok: true, ...status });
    return true;
  }

  if (method === "GET" && path === "/api/vault/search") {
    const query = url.searchParams.get("q") ?? "";
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    const rawIncludeSecrets = url.searchParams.get("includeSecrets");
    const includeSecrets =
      rawIncludeSecrets === null
        ? true
        : rawIncludeSecrets.trim().toLowerCase() !== "false" && rawIncludeSecrets.trim() !== "0";
    const kind = parseVaultKindFilter(url.searchParams.get("kind"));
    const result = await daemon.searchVault({
      query,
      ...(parsedLimit !== undefined && Number.isFinite(parsedLimit) ? { limit: parsedLimit } : {}),
      includeSecrets,
      kind,
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  const vaultItemMatch = /^\/api\/vault\/items\/([^/]+)$/.exec(path);
  if (method === "GET" && vaultItemMatch) {
    const itemId = safeDecodeParam(vaultItemMatch[1] ?? "");
    const item = await daemon.getVaultItem(itemId);
    sendJson(res, 200, { ok: true, item });
    return true;
  }

  if (method === "POST" && path === "/api/preview/session") {
    await readJsonBody(req);
    const issued = previewSessions.issue();
    sendJson(
      res,
      200,
      { ok: true, token: issued.token, expiresAt: issued.expiresAt },
      { "set-cookie": buildPreviewSetCookieHeader(issued.token) },
    );
    return true;
  }

  if (method === "POST" && path === "/api/chats/antigravity/create") {
    const body = await readJsonBody(req);
    if (body.model !== undefined && typeof body.model !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "model must be a string" });
    }
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.tags !== undefined && !Array.isArray(body.tags)) {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "tags must be an array of strings" });
    }
    const created = await daemon.createAntigravityChat({
      prompt: typeof body.prompt === "string" ? body.prompt : "",
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      ...(Array.isArray(body.tags)
        ? { tags: body.tags.filter((tag): tag is string => typeof tag === "string") }
        : {}),
    });
    sendJson(res, 201, created);
    return true;
  }

  const agyUpdateMatch = /^\/api\/chats\/antigravity\/([^/]+)$/.exec(path);
  if (method === "PATCH" && agyUpdateMatch) {
    const conversationId = safeDecodeParam(agyUpdateMatch[1] ?? "");
    const body = await readJsonBody(req);
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.pinned !== undefined && typeof body.pinned !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "pinned must be a boolean" });
    }
    if (body.starred !== undefined && typeof body.starred !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "starred must be a boolean" });
    }
    if (body.archived !== undefined && typeof body.archived !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "archived must be a boolean" });
    }
    const updated = await daemon.updateAntigravityChat(conversationId, {
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
      ...(typeof body.starred === "boolean" ? { starred: body.starred } : {}),
      ...(typeof body.archived === "boolean" ? { archived: body.archived } : {}),
    });
    sendJson(res, 200, updated);
    return true;
  }

  const agyEligibilityMatch = /^\/api\/chats\/discovered\/antigravity\/([^/]+)\/eligibility$/.exec(path);
  if (method === "GET" && agyEligibilityMatch) {
    const chatId = safeDecodeParam(agyEligibilityMatch[1] ?? "");
    const eligibility = await daemon.getAntigravityEligibility(chatId);
    sendJson(res, 200, { ok: true, ...eligibility });
    return true;
  }

  const agyContinueMatch = /^\/api\/chats\/discovered\/antigravity\/([^/]+)\/continue$/.exec(path);
  if (method === "POST" && agyContinueMatch) {
    const chatId = safeDecodeParam(agyContinueMatch[1] ?? "");
    const body = await readJsonBody(req);
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.allowWhileActive !== undefined && typeof body.allowWhileActive !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "allowWhileActive must be a boolean" });
    }
    const continued = await daemon.continueAntigravityChat(chatId, {
      text: typeof body.text === "string" ? body.text : "",
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.allowWhileActive === "boolean" ? { allowWhileActive: body.allowWhileActive } : {}),
    });
    sendJson(res, 200, continued);
    return true;
  }

  return false;
}

async function routeSessionControlRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const sessionControlActionMatch =
    /^\/api\/sessions\/([^/]+)\/control(?:\/(takeover|heartbeat|release|reclaim))?$/.exec(path);
  if (!sessionControlActionMatch) return false;

  const sessionId = safeDecodeParam(sessionControlActionMatch[1] ?? "");
  const controlAction = sessionControlActionMatch[2];
  if (method === "GET" && controlAction === undefined) {
    sendJson(res, 200, await daemon.getSessionControl(sessionId));
    return true;
  }
  if (method === "POST" && controlAction === "takeover") {
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.takeOverSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        clientKind: asOptionalString(body, "clientKind") ?? "",
        ...(asOptionalString(body, "label") !== undefined ? { label: asOptionalString(body, "label") } : {}),
        ...(asOptionalNumber(body, "cols") !== undefined ? { cols: asOptionalNumber(body, "cols") } : {}),
        ...(asOptionalNumber(body, "rows") !== undefined ? { rows: asOptionalNumber(body, "rows") } : {}),
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "heartbeat") {
    const body = await readJsonBody(req);
    const controlEpoch = asOptionalNumber(body, "controlEpoch");
    if (controlEpoch === undefined || !Number.isInteger(controlEpoch)) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_CONTROL_EPOCH",
        message: "controlEpoch integer is required for control heartbeat",
      });
    }
    sendJson(
      res,
      200,
      await daemon.heartbeatSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        controlEpoch,
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "release") {
    const body = await readJsonBody(req);
    const controlEpoch = asOptionalNumber(body, "controlEpoch");
    sendJson(
      res,
      200,
      await daemon.releaseSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        ...(controlEpoch !== undefined && Number.isInteger(controlEpoch) ? { controlEpoch } : {}),
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "reclaim") {
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.reclaimSessionControl(sessionId, {
        ...(asOptionalString(body, "clientId") !== undefined ? { clientId: asOptionalString(body, "clientId") } : {}),
        ...(asOptionalString(body, "clientKind") !== undefined ? { clientKind: asOptionalString(body, "clientKind") } : {}),
        ...(asOptionalString(body, "label") !== undefined ? { label: asOptionalString(body, "label") } : {}),
        ...(asOptionalNumber(body, "cols") !== undefined ? { cols: asOptionalNumber(body, "cols") } : {}),
        ...(asOptionalNumber(body, "rows") !== undefined ? { rows: asOptionalNumber(body, "rows") } : {}),
      }),
    );
    return true;
  }
  sendJson(res, 405, { error: "Method Not Allowed on session control endpoint" });
  return true;
}

async function routeAutomationsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (method === "GET" && path === "/api/automations/fusions") {
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const scope = url.searchParams.get("scope") ?? undefined;
    sendJson(res, 200, await daemon.getProjectFusions(projectId, scope));
    return true;
  }
  if (method === "POST" && path === "/api/automations/fusions") {
    const body = await readJsonBody(req);
    const result = await daemon.startProjectFusionReview({
      projectId: asOptionalString(body, "projectId"),
      scope: asOptionalString(body, "scope"),
      diffHash: asOptionalString(body, "diffHash") ?? "",
      idempotencyKey: asOptionalString(body, "idempotencyKey") ?? "",
      judge: asOptionalString(body, "judge"),
    });
    sendJson(res, result.deduplicated ? 200 : 202, result);
    return true;
  }
  const fusionDetailMatch = /^\/api\/automations\/fusions\/([^/]+)$/.exec(path);
  if (method === "GET" && fusionDetailMatch) {
    const runId = safeDecodeParam(fusionDetailMatch[1] ?? "");
    sendJson(res, 200, await daemon.getFusionReview(runId, url.searchParams.get("projectId") ?? undefined));
    return true;
  }
  if (method === "GET" && path === "/api/automations") {
    const projectId = url.searchParams.get("projectId") ?? undefined;
    sendJson(res, 200, await daemon.getProjectAutomations(projectId));
    return true;
  }
  if (method === "POST" && path === "/api/automations/register") {
    const body = await readJsonBody(req);
    const projectId = asOptionalString(body, "projectId");
    const result = await daemon.registerProjectAutomation(projectId, {
      id: asOptionalString(body, "id") ?? "",
      flowId: asOptionalString(body, "flowId") ?? "",
      cron: asOptionalString(body, "cron") ?? "",
      ...(asOptionalString(body, "timezone") !== undefined ? { timezone: asOptionalString(body, "timezone") } : {}),
      ...(asOptionalString(body, "overlap") !== undefined ? { overlap: asOptionalString(body, "overlap") } : {}),
      ...(asOptionalString(body, "catchUp") !== undefined ? { catchUp: asOptionalString(body, "catchUp") } : {}),
      ...(asOptionalNumber(body, "maxCatchUp") !== undefined ? { maxCatchUp: asOptionalNumber(body, "maxCatchUp") } : {}),
      enabled: asOptionalBoolean(body, "enabled") ?? false,
    });
    sendJson(res, 201, result);
    return true;
  }
  const automationBodyActionMatch = /^\/api\/automations\/(pause|resume|fire)$/.exec(path);
  const automationParamActionMatch = /^\/api\/automations\/([^/]+)\/(pause|resume|fire)$/.exec(path);
  if (method === "POST" && (automationBodyActionMatch || automationParamActionMatch)) {
    const action = (automationBodyActionMatch?.[1] ?? automationParamActionMatch?.[2]) ?? "";
    const body = await readJsonBody(req);
    const paramTriggerId = automationParamActionMatch ? safeDecodeParam(automationParamActionMatch[1] ?? "").trim() : "";
    const bodyTriggerId = asOptionalString(body, "triggerId", "id")?.trim() ?? "";
    const triggerId = paramTriggerId.length > 0 ? paramTriggerId : bodyTriggerId;
    const projectId = asOptionalString(body, "projectId");
    if (action === "pause") {
      sendJson(res, 200, await daemon.pauseProjectAutomation(projectId, triggerId));
      return true;
    }
    if (action === "resume") {
      sendJson(res, 200, await daemon.resumeProjectAutomation(projectId, triggerId));
      return true;
    }
    const occurrence = asOptionalNumber(body, "occurrence");
    if (occurrence === undefined || !Number.isSafeInteger(occurrence) || occurrence <= 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_OCCURRENCE",
        message: "occurrence must be an explicit positive integer Unix ms timestamp",
      });
    }
    sendJson(res, 200, await daemon.fireProjectAutomation(projectId, triggerId, occurrence));
    return true;
  }
  return false;
}

async function routeCoordinatorRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
): Promise<boolean> {
  if (path === "/api/coordinator") {
    if (method === "GET") {
      sendJson(res, 200, await daemon.getCoordinator());
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET /api/coordinator" }, { allow: "GET" });
    return true;
  }

  if (path === "/api/coordinator/brain") {
    if (method === "PUT") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await daemon.setCoordinatorBrain(body.brain));
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use PUT /api/coordinator/brain" }, { allow: "PUT" });
    return true;
  }

  if (path === "/api/coordinator/send") {
    if (method === "POST") {
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await daemon.sendCoordinator({
          text: typeof body.text === "string" ? body.text : "",
          mode: asOptionalString(body, "mode"),
          submit: asOptionalBoolean(body, "submit"),
          paste: asOptionalBoolean(body, "paste"),
        }),
      );
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use POST /api/coordinator/send" }, { allow: "POST" });
    return true;
  }

  return false;
}

const modelHttpHelpers = { isLoopback: checkDirectLoopbackRequest, read: readJsonBody, send: sendJson };

async function routeApiRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sseTracker: SseTracker,
  previewSessions: PreviewSessionRegistry,
  authToken: string,
  loopbackOnly: boolean,
  blueboxUrl?: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (path.startsWith("/api/model-connections") && await routeModelConnections(req, res, path, daemon.store.dataDir, modelHttpHelpers)) return true;

  if (path === "/mcp") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "Method Not Allowed; use POST /mcp" }, { allow: "POST" });
      return true;
    }
    const body = await readJsonBody(req);
    const rpcResponse = await handleMcpJsonRpc(daemon, body);
    if (rpcResponse === null) {
      res.writeHead(202, buildSecurityHeaders(true));
      res.end();
      return true;
    }
    sendJson(res, 200, rpcResponse);
    return true;
  }

  if (method === "GET" && path === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      service: "vibemux-daemon",
      version: VIBEMUX_VERSION,
      pid: process.pid,
      uptimeMs: Date.now() - daemon.startedAt,
    });
    return true;
  }

  if (method === "GET" && path === "/api/snapshot") {
    sendJson(res, 200, await daemon.getSnapshot());
    return true;
  }

  if (await routePostureConfigAndAttachmentRequest(daemon, req, res, url)) {
    return true;
  }

  if (method === "GET" && path === "/api/events") {
    openSse(req, res, sseTracker, (writeEvent) => {
      writeEvent("ready", { ts: Date.now() });
      const unsubChanges = daemon.subscribeChanges((event) => writeEvent("change", event));
      const unsubChats = daemon.subscribeChatsUpdates((event) => writeEvent("chats.update", event));
      const unsubCoordinator = daemon.subscribeCoordinatorUpdates((event) => writeEvent("coordinator.update", event));
      const unsubControl = daemon.subscribeControlUpdates((event) => writeEvent("control.update", event));
      return () => {
        unsubChanges();
        unsubChats();
        unsubCoordinator();
        unsubControl();
      };
    });
    return true;
  }

  if (await routeCoordinatorRequest(daemon, req, res, method, path)) {
    return true;
  }

  if (method === "GET" && path === "/api/sessions") {
    sendJson(res, 200, { sessions: await daemon.listSessions() });
    return true;
  }

  if (method === "GET" && path === "/api/search") {
    const q = url.searchParams.get("q") ?? "";
    const limitParam = Number(url.searchParams.get("limit") ?? "25");
    sendJson(res, 200, { results: await daemon.searchTranscripts(q, Number.isFinite(limitParam) ? limitParam : 25) });
    return true;
  }

  if (await routeVaultAndAntigravityRequest(daemon, req, res, url, previewSessions)) {
    return true;
  }

  if (method === "GET" && path === "/api/chats/discovered") {
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    const rawSource = url.searchParams.get("source") ?? undefined;
    const discovered = await daemon.discoverLocalChats({
      ...(parsedLimit !== undefined && Number.isFinite(parsedLimit) ? { limit: parsedLimit } : {}),
      ...(rawSource !== undefined ? { source: rawSource } : {}),
    });
    sendJson(res, 200, { ok: true, ...discovered });
    return true;
  }

  const discoveredResumeMatch = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)\/resume$/.exec(path);
  if (method === "POST" && discoveredResumeMatch) {
    const source = safeDecodeParam(discoveredResumeMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredResumeMatch[2] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.resumeDiscoveredChat(source, chatId, {
      cwd: asOptionalString(body, "cwd"),
      permissionMode: asOptionalString(body, "permissionMode"),
    });
    sendJson(res, 201, result);
    return true;
  }

  const discoveredHandoffMatch = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)\/handoff$/.exec(path);
  if (method === "POST" && discoveredHandoffMatch) {
    const source = safeDecodeParam(discoveredHandoffMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredHandoffMatch[2] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.handoffDiscoveredChat(source, chatId, asOptionalString(body, "prompt"));
    sendJson(res, 200, result);
    return true;
  }

  const discoveredDetailMatch = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)$/.exec(path);
  if (method === "GET" && discoveredDetailMatch) {
    const source = safeDecodeParam(discoveredDetailMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredDetailMatch[2] ?? "");
    const rawMax = url.searchParams.get("maxMessages");
    const parsedMax = rawMax !== null && rawMax.trim().length > 0 ? Number(rawMax) : undefined;
    const chat = await daemon.readDiscoveredChat(
      source,
      chatId,
      parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined,
    );
    sendJson(res, 200, { ok: true, chat });
    return true;
  }

  if (method === "GET" && path === "/api/devices/ssh-hosts") {
    const hosts = await daemon.listSshHosts();
    sendJson(res, 200, { ok: true, hosts });
    return true;
  }

  if (method === "POST" && path === "/api/devices/ssh-session") {
    const body = await readJsonBody(req);
    const result = await daemon.openSshSession({
      host: asOptionalString(body, "host") ?? "",
      projectId: asOptionalString(body, "projectId"),
      command: asOptionalString(body, "command"),
    });
    sendJson(res, 201, result);
    return true;
  }

  if (method === "POST" && path === "/api/ask") {
    const body = await readJsonBody(req);
    const task = await daemon.dispatchBridgeTask({
      idempotencyKey: asOptionalString(body, "idempotencyKey"),
      sourceHarness: asOptionalString(body, "sourceHarness", "fromAgent") ?? "remote-mesh",
      targetNodeId: daemon.localNodeId,
      targetHarness: asOptionalString(body, "targetHarness", "harness", "toAgent") ?? "claude",
      prompt: asOptionalString(body, "prompt") ?? "",
      requiresApproval: false,
      actor: "ActorHuman",
    });
    sendJson(res, 200, { ok: true, task, response: task.response });
    return true;
  }

  if (method === "POST" && path === "/api/projects") {
    const body = await readJsonBody(req);
    const result = await daemon.registerProject({
      id: asOptionalString(body, "id", "projectId"),
      name: asOptionalString(body, "name", "projectId") ?? "",
      rootPath: asOptionalString(body, "rootPath", "repoPath") ?? "",
      harness: asOptionalString(body, "harness"),
      modelConnectionId: readModelConnectionId(body),
      defaultBranch: asOptionalString(body, "defaultBranch"),
      autoMerge: asOptionalBoolean(body, "autoMerge"),
    });
    sendJson(res, 201, result);
    return true;
  }

  if (method === "POST" && path === "/api/sessions") {
    const body = await readJsonBody(req);
    const session = await daemon.spawnSession({
      id: asOptionalString(body, "id", "sessionId"),
      projectId: asOptionalString(body, "projectId") ?? "",
      parentId: asOptionalString(body, "parentId"),
      harness: asOptionalString(body, "harness"),
      modelConnectionId: readModelConnectionId(body),
      permissionMode: asOptionalString(body, "permissionMode"),
      accountId: asOptionalString(body, "accountId"),
      worktreePath: asOptionalString(body, "worktreePath"),
      branch: asOptionalString(body, "branch"),
      cols: asOptionalNumber(body, "cols"),
      rows: asOptionalNumber(body, "rows"),
      command: asOptionalString(body, "command"),
      args: asOptionalStringArray(body, "args"),
      dockerImage: asOptionalString(body, "dockerImage"),
      usePty: asOptionalBoolean(body, "usePty"),
    });
    sendJson(res, 201, { session });
    return true;
  }

  const queueDeleteMatch = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/.exec(path);
  if (method === "DELETE" && queueDeleteMatch) {
    const sessionId = safeDecodeParam(queueDeleteMatch[1] ?? "");
    const queueId = safeDecodeParam(queueDeleteMatch[2] ?? "");
    sendJson(res, 200, await daemon.cancelQueuedPrompt(sessionId, queueId));
    return true;
  }

  const queueSteerMatch = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/.exec(path);
  if (method === "POST" && queueSteerMatch) {
    const sessionId = safeDecodeParam(queueSteerMatch[1] ?? "");
    const queueId = safeDecodeParam(queueSteerMatch[2] ?? "");
    await readJsonBody(req);
    sendJson(res, 200, await daemon.steerQueuedPrompt(sessionId, queueId));
    return true;
  }

  if (await routeSessionControlRequest(daemon, req, res, path)) {
    return true;
  }

  const sessionMatch =
    /^\/api\/sessions\/([^/]+)\/(capture|stream|send|send-key|resize|archive|reopen|stop|checkpoints|diff|rollback|preview-urls)$/.exec(
      path,
    );
  if (sessionMatch) {
    return routeSessionAction(
      daemon,
      req,
      res,
      url,
      safeDecodeParam(sessionMatch[1] ?? ""),
      sessionMatch[2] ?? "",
      sseTracker,
    );
  }

  if (await routeVoiceRequest(daemon, req, res, url, blueboxUrl)) {
    return true;
  }

  if (await routeAccountAuthRequest(daemon, req, res, method, path, authToken, loopbackOnly)) {
    return true;
  }

  return routeControlSubsystems(daemon, req, res, url, method, path);
}

async function routeSessionAction(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sessionId: string,
  action: string,
  sseTracker: SseTracker,
): Promise<boolean> {
  const method = req.method ?? "GET";
  if (method === "GET" && action === "capture") {
    const maxChars = Number(url.searchParams.get("maxChars") ?? "65536");
    sendJson(res, 200, await daemon.captureSession(sessionId, Number.isFinite(maxChars) ? maxChars : 65536));
    return true;
  }
  if (method === "GET" && action === "stream") {
    const captured = await daemon.captureSession(sessionId, 16384);
    const streamClientId = url.searchParams.get("clientId")?.trim() || undefined;
    openSse(req, res, sseTracker, (writeEvent) => {
      writeEvent("chunk", {
        seq: 0,
        text: captured.text,
        oscState: captured.oscState,
        status: captured.status,
        oscMessage: captured.oscMessage,
      });
      const unsubClient = daemon.registerSessionStreamClient(sessionId, streamClientId);
      const unsubStream = daemon.subscribeSessionStream(sessionId, (event) => writeEvent("chunk", event));
      const unsubControl = daemon.subscribeControlUpdates((event) => {
        if (event.sessionId === sessionId) {
          writeEvent("control.update", event);
        }
      });
      return () => {
        unsubControl();
        unsubStream();
        unsubClient();
      };
    });
    return true;
  }
  if (method === "GET" && action === "checkpoints") {
    sendJson(res, 200, { sessionId, checkpoints: await daemon.listSessionCheckpoints(sessionId) });
    return true;
  }
  if (method === "GET" && action === "diff") {
    const rawFrom = url.searchParams.get("from");
    const rawTo = url.searchParams.get("to");
    const fromTurn = rawFrom !== null && rawFrom.trim().length > 0 ? Number(rawFrom) : undefined;
    const toTurn = rawTo !== null && rawTo.trim().length > 0 ? Number(rawTo) : undefined;
    sendJson(
      res,
      200,
      await daemon.getSessionDiff(
        sessionId,
        fromTurn !== undefined && Number.isFinite(fromTurn) ? fromTurn : undefined,
        toTurn !== undefined && Number.isFinite(toTurn) ? toTurn : undefined,
      ),
    );
    return true;
  }
  if (method === "POST" && action === "rollback") {
    const body = await readJsonBody(req);
    const turn = asOptionalNumber(body, "turn");
    if (turn === undefined) {
      throw new DaemonError({ status: 400, code: "INVALID_TURN", message: "Checkpoint turn number is required" });
    }
    sendJson(res, 200, await daemon.rollbackSession(sessionId, turn));
    return true;
  }
  if (method === "POST" && action === "send") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const result = await daemon.sendToSession(sessionId, {
      text: typeof body.text === "string" ? body.text : "",
      submit: asOptionalBoolean(body, "submit") ?? true,
      paste: asOptionalBoolean(body, "paste"),
      fromAgent: asOptionalString(body, "fromAgent"),
      mode: asOptionalString(body, "mode"),
      ...(controlFence !== undefined ? { controlFence } : {}),
    });
    sendJson(res, 200, result);
    return true;
  }
  if (method === "POST" && action === "send-key") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const key = asOptionalString(body, "key") ?? "";
    sendJson(res, 200, await daemon.sendKeyToSession(sessionId, key, controlFence));
    return true;
  }
  if (method === "POST" && action === "resize") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const resized = await daemon.resizeSession(
      sessionId,
      asOptionalNumber(body, "cols") ?? 120,
      asOptionalNumber(body, "rows") ?? 30,
      controlFence,
    );
    sendJson(res, 200, resized);
    return true;
  }
  if (method === "POST" && action === "archive") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.archiveSession(sessionId) });
    return true;
  }
  if (method === "POST" && action === "reopen") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.reopenSession(sessionId) });
    return true;
  }
  if (method === "GET" && action === "preview-urls") {
    sendJson(res, 200, await daemon.getSessionPreviewUrls(sessionId));
    return true;
  }
  if (method === "POST" && action === "stop") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.stopSession(sessionId) });
    return true;
  }
  return false;
}

function enforceAccountReauthAdminAccess(
  req: IncomingMessage,
  res: ServerResponse,
  authToken: string,
  loopbackOnly: boolean,
): boolean {
  if (loopbackOnly) {
    if (req.headers.authorization && !verifyAdminBearerToken(req, authToken)) {
      sendJson(res, 403, {
        error: "Admin VIBEMUX_TOKEN required to manage account re-auth",
        code: "ADMIN_TOKEN_REQUIRED",
      });
      return false;
    }
    return true;
  }
  if (!verifyAdminBearerToken(req, authToken)) {
    sendJson(res, 403, {
      error: "Admin VIBEMUX_TOKEN required to manage account re-auth on non-loopback listener",
      code: "ADMIN_TOKEN_REQUIRED",
    });
    return false;
  }
  return true;
}

async function routeAccountAuthRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
  authToken: string,
  loopbackOnly: boolean,
): Promise<boolean> {
  if (method === "GET" && path === "/api/accounts/auth-profiles") {
    const profiles = await daemon.listAccountAuthProfiles();
    sendJson(res, 200, { ok: true, profiles });
    return true;
  }
  const authStatusMatch = /^\/api\/accounts\/([^/]+)\/auth-status$/.exec(path);
  if (method === "GET" && authStatusMatch) {
    const accountId = safeDecodeParam(authStatusMatch[1] ?? "");
    const profile = await daemon.getAccountAuthStatus(accountId);
    sendJson(res, 200, { ok: true, profile });
    return true;
  }
  const reauthMatch = /^\/api\/accounts\/([^/]+)\/reauth\/(start|status|cancel|verify)$/.exec(path);
  if (!reauthMatch) return false;
  const accountId = safeDecodeParam(reauthMatch[1] ?? "");
  const action = reauthMatch[2] ?? "";
  if (method === "GET" && action === "status") {
    const result = await daemon.getAccountReauthStatus(accountId);
    sendJson(res, 200, { ok: true, run: result.run, profile: result.profile });
    return true;
  }
  if (method === "POST" && action === "start") {
    if (!enforceAccountReauthAdminAccess(req, res, authToken, loopbackOnly)) return true;
    const body = await readJsonBody(req);
    const result = await daemon.startAccountReauth(accountId, body.method);
    sendJson(res, 201, { ok: true, run: result.run, profile: result.profile });
    return true;
  }
  if (method === "POST" && action === "cancel") {
    if (!enforceAccountReauthAdminAccess(req, res, authToken, loopbackOnly)) return true;
    await readJsonBody(req);
    const result = await daemon.cancelAccountReauth(accountId);
    sendJson(res, 200, { ok: true, run: result.run, profile: result.profile });
    return true;
  }
  if (method === "POST" && action === "verify") {
    await readJsonBody(req);
    const result = await daemon.verifyAccountAuth(accountId);
    sendJson(res, 200, { ok: true, profile: result.profile });
    return true;
  }
  return false;
}

async function routeControlSubsystems(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  path: string,
): Promise<boolean> {
  if (method === "POST" && path === "/api/accounts") {
    const body = await readJsonBody(req);
    const account = await daemon.registerAccount({
      id: asOptionalString(body, "id", "accountId") ?? "",
      provider: asOptionalString(body, "provider") ?? "claude",
      label: asOptionalString(body, "label"),
      profileDir: asOptionalString(body, "profileDir"),
      cap5h: asOptionalNumber(body, "cap5h", "fiveHourLimit"),
      capWeekly: asOptionalNumber(body, "capWeekly", "weeklyLimit"),
    });
    sendJson(res, 201, { account });
    return true;
  }

  if (method === "POST" && path === "/api/accounts/policy") {
    const body = await readJsonBody(req);
    const result = await daemon.setQuotaPolicy(asOptionalBoolean(body, "allowCrossProviderFailover") ?? false);
    sendJson(res, 200, result);
    return true;
  }

  const accountMatch = /^\/api\/accounts\/([^/]+)\/(rate-limit|usage)$/.exec(path);
  if (method === "POST" && accountMatch) {
    const accountId = safeDecodeParam(accountMatch[1] ?? "");
    const action = accountMatch[2] ?? "";
    const body = await readJsonBody(req);
    const rawWindow = asOptionalString(body, "window");
    const window = rawWindow !== undefined ? parseRateLimitWindow(rawWindow) : "5h";
    if (window === undefined) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_WINDOW",
        message: `Unsupported quota window ${JSON.stringify(rawWindow)}; expected 5h, weekly, or unknown`,
      });
    }
    if (action === "rate-limit") {
      const result = await daemon.markAccountRateLimited(
        accountId,
        asOptionalNumber(body, "cooldownSeconds") ?? 60,
        window,
      );
      sendJson(res, 200, result);
      return true;
    }
    const result = await daemon.recordAccountUsage(accountId, asOptionalNumber(body, "tokens") ?? 1, window);
    sendJson(res, 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/worktrees") {
    const body = await readJsonBody(req);
    const worktree = await daemon.createManagedWorktree({
      projectId: asOptionalString(body, "projectId") ?? "",
      branch: asOptionalString(body, "branch") ?? "",
      baseBranch: asOptionalString(body, "baseBranch"),
    });
    sendJson(res, 201, { worktree });
    return true;
  }

  if (method === "POST" && path === "/api/worktrees/scan") {
    const body = await readJsonBody(req);
    const worktrees = await daemon.scanWorktrees(asOptionalStringArray(body, "roots") ?? []);
    sendJson(res, 200, { worktrees });
    return true;
  }

  const wtMatch = /^\/api\/worktrees\/([^/]+)\/(verify|merge|backup|prune)$/.exec(path);
  if (method === "POST" && wtMatch) {
    const worktreeId = safeDecodeParam(wtMatch[1] ?? "");
    const action = wtMatch[2] ?? "";
    const body = await readJsonBody(req);
    if (action === "verify") {
      if (body.command !== undefined) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_VERIFY_TARGET",
          message: "Custom shell commands are disabled over HTTP; pass preset target: quick, check, ios, android, or browser",
        });
      }
      sendJson(res, 200, await daemon.verifyWorktree(worktreeId, asOptionalString(body, "target")));
      return true;
    }
    if (action === "merge") {
      sendJson(res, 200, await daemon.mergeWorktree(worktreeId));
      return true;
    }
    if (action === "backup") {
      sendJson(res, 200, await daemon.backupWorktree(worktreeId, asOptionalString(body, "pushRemote")));
      return true;
    }
    sendJson(res, 200, await daemon.pruneWorktree(worktreeId));
    return true;
  }

  if (method === "GET" && path === "/api/nodes") {
    sendJson(res, 200, { ok: true, nodes: await daemon.listNodes() });
    return true;
  }

  if (method === "POST" && path === "/api/nodes") {
    const body = await readJsonBody(req);
    const node = await daemon.registerNode({
      id: asOptionalString(body, "id", "nodeId") ?? "",
      name: asOptionalString(body, "name", "label") ?? "",
      kind: asOptionalString(body, "kind"),
      endpoint: asOptionalString(body, "endpoint"),
      capabilities: asOptionalStringArray(body, "capabilities"),
      allowedCapabilities: asOptionalStringArray(body, "allowedCapabilities"),
    });
    sendJson(res, 201, { node });
    return true;
  }

  if (method === "POST" && path === "/api/nodes/pair-peer") {
    const body = await readJsonBody(req);
    const result = await daemon.pairPeerNode({
      pairingUrl: asOptionalString(body, "pairingUrl", "url") ?? "",
      id: asOptionalString(body, "id", "nodeId"),
      name: asOptionalString(body, "name", "label"),
      kind: asOptionalString(body, "kind"),
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/nodes/ping") {
    const body = await readJsonBody(req);
    const nodeId = asOptionalString(body, "nodeId", "id");
    const result = await daemon.pingNodes(nodeId !== undefined ? { nodeId } : undefined);
    sendJson(res, 200, result);
    return true;
  }

  if (method === "GET" && path === "/api/nodes/bootstrap-script") {
    const host = url.searchParams.get("host") ?? "";
    const kind = url.searchParams.get("kind") ?? undefined;
    const result = await daemon.getNodeBootstrapScript(host, kind);
    sendJson(res, 200, result);
    return true;
  }

  const nodeScreenMatch = /^\/api\/nodes\/([^/]+)\/screen$/.exec(path);
  if (method === "PUT" && nodeScreenMatch) {
    const nodeId = safeDecodeParam(nodeScreenMatch[1] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.setNodeScreenUrl(nodeId, body.vncUrl ?? null);
    sendJson(res, 200, result);
    return true;
  }

  const nodePolicyMatch = /^\/api\/nodes\/([^/]+)\/policy$/.exec(path);
  if (method === "POST" && nodePolicyMatch) {
    const nodeId = safeDecodeParam(nodePolicyMatch[1] ?? "");
    const body = await readJsonBody(req);
    const hasAllowed = Object.hasOwn(body, "allowedCapabilities");
    let allowedCapabilities: readonly string[] | null | undefined;
    if (hasAllowed) {
      if (body.allowedCapabilities === null) {
        allowedCapabilities = null;
      } else if (Array.isArray(body.allowedCapabilities)) {
        allowedCapabilities = body.allowedCapabilities.filter((item): item is string => typeof item === "string");
      } else {
        throw new DaemonError({
          status: 400,
          code: "INVALID_POLICY",
          message: "allowedCapabilities must be an array of strings or null",
        });
      }
    }
    const node = await daemon.setNodePolicy(nodeId, {
      online: asOptionalBoolean(body, "online"),
      ...(hasAllowed ? { allowedCapabilities } : {}),
    });
    sendJson(res, 200, { node });
    return true;
  }

  if (method === "POST" && path === "/api/bridge/dispatch") {
    const body = await readJsonBody(req);
    const task = await daemon.dispatchBridgeTask({
      id: asOptionalString(body, "id", "taskId"),
      idempotencyKey: asOptionalString(body, "idempotencyKey"),
      sourceHarness: asOptionalString(body, "sourceHarness", "fromAgent"),
      targetNodeId: asOptionalString(body, "targetNodeId") ?? "",
      targetHarness: asOptionalString(body, "targetHarness", "toAgent"),
      prompt: asOptionalString(body, "prompt") ?? "",
      requiresApproval: asOptionalBoolean(body, "requiresApproval") ?? false,
      actor: "ActorHuman",
    });
    sendJson(res, 201, { task });
    return true;
  }

  const taskMatch = /^\/api\/bridge\/tasks\/([^/]+)\/(approve|reject)$/.exec(path);
  if (method === "POST" && taskMatch) {
    const taskId = safeDecodeParam(taskMatch[1] ?? "");
    const action = taskMatch[2] ?? "";
    await readJsonBody(req);
    const task =
      action === "approve"
        ? await daemon.approveBridgeTask(taskId, "ActorHuman")
        : await daemon.rejectBridgeTask(taskId, "ActorHuman");
    sendJson(res, 200, { task });
    return true;
  }

  if (method === "POST" && path === "/api/mcp/attachments") {
    const body = await readJsonBody(req);
    const rawKind = asOptionalString(body, "kind") ?? "custom";
    const kind: McpAttachmentKind =
      rawKind === "nubstack" || rawKind === "smthrs" || rawKind === "bluebox" ? rawKind : "custom";
    const rawTransport = asOptionalString(body, "transport") ?? "stdio";
    const transport: McpTransportKind = rawTransport === "http" ? "http" : "stdio";
    const attachment = await daemon.attachMcpServer({
      id: asOptionalString(body, "id"),
      kind,
      name: asOptionalString(body, "name") ?? "",
      transport,
      commandOrUrl: asOptionalString(body, "commandOrUrl") ?? "",
      config: asOptionalStringRecord(body, "config"),
    });
    sendJson(res, 201, { attachment });
    return true;
  }

  if (await routeAutomationsRequest(daemon, req, res, url)) {
    return true;
  }

  return false;
}

function resolveBundledSkillPath(explicitPath?: string): string | undefined {
  const candidates = explicitPath
    ? [resolve(explicitPath)]
    : [
        resolve(import.meta.dirname, "../../../skills/vibemux/SKILL.md"),
        resolve(import.meta.dirname, "../../../../skills/vibemux/SKILL.md"),
      ];
  for (const candidate of candidates) {
    try {
      const stat = lstatSync(candidate);
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      return realpathSync(candidate);
    } catch {
      continue;
    }
  }
  return undefined;
}

function serveAgentSkillDocument(skillPath: string | undefined, res: ServerResponse, headOnly: boolean): void {
  if (!skillPath) {
    sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
    return;
  }
  let content: Buffer;
  try {
    const stat = lstatSync(skillPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
      return;
    }
    content = readFileSync(skillPath);
  } catch {
    sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
    return;
  }
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": "text/markdown; charset=utf-8",
    "content-length": String(content.length),
    "cache-control": "no-cache",
  });
  res.end(headOnly ? undefined : content);
}

export interface StartDaemonServerOptions extends VibemuxDaemonOptions {
  readonly host?: string;
  readonly port?: number;
  readonly token?: string;
  readonly staticDir?: string;
  readonly skillFilePath?: string;
  readonly blueboxUrl?: string;
  readonly daemon?: VibemuxDaemon;
}

export interface RunningDaemonServer {
  readonly daemon: VibemuxDaemon;
  readonly server: Server;
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly close: () => Promise<void>;
}

async function handlePreviewProxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  previewSessions: PreviewSessionRegistry,
  daemon: VibemuxDaemon,
  authToken: string,
  loopbackOnly: boolean,
  boundPort: number,
): Promise<void> {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    sendJson(
      res,
      405,
      { error: "Method Not Allowed; preview proxy supports GET and HEAD only", code: "METHOD_NOT_ALLOWED" },
      { allow: "GET, HEAD" },
    );
    return;
  }

  const match = /^\/preview\/(\d+)(\/.*)?$/.exec(url.pathname);
  if (!match) {
    sendJson(res, 404, { error: `Not found: ${url.pathname}`, code: "NOT_FOUND" });
    return;
  }

  const portStr = match[1] ?? "";
  const restPath = match[2];
  const portNum = Number.parseInt(portStr, 10);

  const queryToken = url.searchParams.get("pt")?.trim();
  const cookieToken = parsePreviewCookie(req.headers.cookie);
  const bearerOk = verifyBearerToken(req, authToken, daemon);
  const loopbackUnauthOk = loopbackOnly && !req.headers.authorization;
  const cookieOk = previewSessions.verify(cookieToken);

  let authenticatedViaQuery = false;
  if (queryToken !== undefined && queryToken.length > 0) {
    if (!previewSessions.verify(queryToken)) {
      sendJson(res, 401, { error: "Invalid or expired preview session token", code: "PREVIEW_AUTH_REQUIRED" });
      return;
    }
    authenticatedViaQuery = true;
  } else if (!cookieOk && !bearerOk && !loopbackUnauthOk) {
    sendJson(res, 401, { error: "Preview authentication required", code: "PREVIEW_AUTH_REQUIRED" });
    return;
  }

  const blockedExtra = new Set<number>([boundPort]);
  if (!isAllowedPreviewPort(portNum, blockedExtra)) {
    sendJson(res, 403, {
      error: `Preview proxy port ${String(portNum)} is blocked`,
      code: "PREVIEW_PORT_BLOCKED",
    });
    return;
  }

  if (authenticatedViaQuery && queryToken) {
    const cleanParams = new URLSearchParams(url.searchParams);
    cleanParams.delete("pt");
    const cleanSearch = cleanParams.toString();
    const targetPath = restPath ?? "/";
    const location = `/preview/${portStr}${targetPath}${cleanSearch.length > 0 ? `?${cleanSearch}` : ""}`;
    res.writeHead(302, {
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      "set-cookie": buildPreviewSetCookieHeader(queryToken),
      location,
    });
    res.end();
    return;
  }

  if (restPath === undefined) {
    const location = `/preview/${portStr}/${url.search}`;
    res.writeHead(302, {
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      location,
    });
    res.end();
    return;
  }

  const upstreamHeaders: Record<string, string> = {};
  for (const headerName of PREVIEW_FORWARDED_REQUEST_HEADERS) {
    const val = req.headers[headerName];
    if (typeof val === "string" && val.length > 0) {
      upstreamHeaders[headerName] = val;
    }
  }

  const upstreamUrl = `http://127.0.0.1:${String(portNum)}${restPath}${url.search}`;
  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(PREVIEW_UPSTREAM_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = scrubSecrets(error instanceof Error ? error.message : String(error));
    sendJson(res, 502, {
      error: `Local preview server on port ${String(portNum)} is unreachable: ${detail}`,
      code: "PREVIEW_UPSTREAM_UNREACHABLE",
    });
    return;
  }

  let bodyBuf: Buffer;
  try {
    bodyBuf = method === "HEAD" ? Buffer.alloc(0) : Buffer.from(await upstreamRes.arrayBuffer());
  } catch {
    sendJson(res, 502, {
      error: `Failed to read response from local preview server on port ${String(portNum)}`,
      code: "PREVIEW_UPSTREAM_UNREACHABLE",
    });
    return;
  }

  if (bodyBuf.length > MAX_PREVIEW_RESPONSE_BYTES) {
    sendJson(res, 502, {
      error: "Preview upstream response exceeds maximum allowed size",
      code: "PREVIEW_RESPONSE_TOO_LARGE",
    });
    return;
  }

  const outHeaders: Record<string, string> = {};
  upstreamRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (PREVIEW_STRIPPED_RESPONSE_HEADERS.has(lower)) return;
    if (lower === "location" && value.startsWith("/") && !value.startsWith("//")) {
      outHeaders[lower] = `/preview/${portStr}${value}`;
      return;
    }
    outHeaders[lower] = value;
  });
  outHeaders["x-vibemux-preview-proxy"] = "1";
  outHeaders["x-content-type-options"] = "nosniff";
  outHeaders["referrer-policy"] = "no-referrer";
  if (method !== "HEAD") {
    outHeaders["content-length"] = String(bodyBuf.length);
  }
  res.writeHead(upstreamRes.status, outHeaders);
  res.end(method === "HEAD" ? undefined : bodyBuf);
}

export async function startDaemonServer(options: StartDaemonServerOptions): Promise<RunningDaemonServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4390;
  let boundPort = requestedPort;
  const loopbackOnly = isLoopbackBindHost(host);
  const authToken = options.token ?? process.env.VIBEMUX_TOKEN ?? "";
  if (!loopbackOnly && authToken.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "AUTH_TOKEN_REQUIRED",
      message: "Binding to a non-loopback host requires VIBEMUX_TOKEN or options.token",
    });
  }

  const ownsDaemon = options.daemon === undefined;
  const daemon = options.daemon ?? new VibemuxDaemon({ ...options, port: requestedPort });
  const pairRateLimiter = new IpRateLimiter(10, 60_000, 4096);
  const previewSessions = new PreviewSessionRegistry();
  const sseTracker: SseTracker = { active: 0 };
  const bundledSkillPath = resolveBundledSkillPath(options.skillFilePath);

  const server = createServer((req, res) => {
    void (async () => {
      try {
        if (loopbackOnly) {
          const preCheck = checkDirectLoopbackRequest(req);
          if (!preCheck.ok) {
            sendJson(res, 403, { error: scrubSecrets(preCheck.reason ?? "Forbidden") });
            return;
          }
        }

        let url: URL;
        try {
          url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
        } catch {
          sendJson(res, 400, { error: "Malformed request URL or Host header", code: "INVALID_REQUEST" });
          return;
        }

        if (url.pathname.startsWith("/api/model-inference/") && await routeModelInference(req, res, url.pathname, daemon.store.dataDir, modelHttpHelpers)) return;
        const method = req.method ?? "GET";
        if ((method === "GET" || method === "HEAD") && SKILL_DISCOVERY_PATHS.has(url.pathname)) {
          serveAgentSkillDocument(bundledSkillPath, res, method === "HEAD");
          return;
        }

        if (url.pathname === "/preview" || url.pathname.startsWith("/preview/")) {
          await handlePreviewProxyRequest(
            req,
            res,
            url,
            previewSessions,
            daemon,
            authToken,
            loopbackOnly,
            boundPort,
          );
          return;
        }

        const isPairCreate = method === "POST" && (url.pathname === "/api/pair/create" || url.pathname === "/api/pairing/create");
        const isPairRedeem = method === "POST" && (url.pathname === "/api/pair/redeem" || url.pathname === "/api/pairing/redeem");
        const isSsePath = url.pathname === "/api/events" || /^\/api\/sessions\/[^/]+\/stream$/.test(url.pathname);
        const isPublicStaticRequest =
          (method === "GET" || method === "HEAD") &&
          Boolean(options.staticDir) &&
          !url.pathname.startsWith("/api/") &&
          !url.pathname.startsWith("/preview/") &&
          url.pathname !== "/preview" &&
          url.pathname !== "/mcp";

        if (isPublicStaticRequest && options.staticDir) {
          if (serveStaticFile(options.staticDir, url.pathname, res, method === "HEAD")) {
            return;
          }
          sendJson(res, 404, { error: `Not found: ${url.pathname}` });
          return;
        }

        if (isSsePath && url.searchParams.has("token")) {
          sendJson(res, 401, {
            error: "Query-string token authentication is disabled; send Authorization: Bearer header",
            code: "QUERY_TOKEN_FORBIDDEN",
          });
          return;
        }

        if (isPairCreate) {
          if (loopbackOnly) {
            if (req.headers.authorization && !verifyAdminBearerToken(req, authToken)) {
              sendJson(res, 401, { error: "Admin VIBEMUX_TOKEN required to create pairing codes" });
              return;
            }
          } else if (!verifyAdminBearerToken(req, authToken)) {
            sendJson(res, 401, { error: "Admin VIBEMUX_TOKEN required to create pairing codes on non-loopback listener" });
            return;
          }
          const body = await readJsonBody(req);
          const explicitBaseUrl = asOptionalString(body, "baseUrl", "url");
          let smartNetwork: PairingNetworkInfo;
          try {
            smartNetwork = resolveSmartPairingNetwork({
              port: boundPort,
              ...(explicitBaseUrl !== undefined ? { overrideBaseUrl: explicitBaseUrl } : {}),
            });
          } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            throw new DaemonError({ status: 400, code: "INVALID_PAIR_URL", message });
          }
          const created = await daemon.createPairingGrant(smartNetwork.baseUrl);
          sendJson(res, 201, { ...created, network: smartNetwork });
          return;
        }

        if (isPairRedeem) {
          if (!pairRateLimiter.consume(req.socket.remoteAddress ?? "")) {
            sendJson(res, 429, { error: "Too many pairing attempts; try again later", code: "RATE_LIMITED" });
            return;
          }
          const body = await readJsonBody(req);
          const redeemed = await daemon.redeemPairingGrant(
            asOptionalString(body, "code") ?? "",
            asOptionalString(body, "label") ?? "mobile-pwa",
          );
          sendJson(res, 200, redeemed);
          return;
        }

        if (loopbackOnly) {
          if (req.headers.authorization && !verifyBearerToken(req, authToken, daemon)) {
            sendJson(res, 401, { error: "Invalid Bearer token" });
            return;
          }
        } else if (!verifyBearerToken(req, authToken, daemon)) {
          sendJson(res, 401, { error: "Bearer token required on non-loopback listener" });
          return;
        }

        const handled = await routeApiRequest(
          daemon,
          req,
          res,
          url,
          sseTracker,
          previewSessions,
          authToken,
          loopbackOnly,
          options.blueboxUrl,
        );
        if (handled) return;

        sendJson(res, 404, { error: `Not found: ${url.pathname}` });
      } catch (error) {
        if (res.headersSent) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (error instanceof DaemonError) {
          sendJson(res, error.status, {
            error: scrubSecrets(error.message),
            code: error.code,
            ...(error.details !== undefined ? error.details : {}),
          });
          return;
        }
        const message = scrubSecrets(error instanceof Error ? error.message : String(error));
        sendJson(res, 500, { error: message, code: "INTERNAL_ERROR" });
      }
    })();
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(requestedPort, host, () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });

  const address = server.address() as AddressInfo | null;
  const actualPort = address ? address.port : requestedPort;
  boundPort = actualPort;
  daemon.setPort(actualPort);
  registerModelInferencePort(daemon.store.dataDir, actualPort);
  server.once("close", () => unregisterModelInferencePort(daemon.store.dataDir, actualPort));
  const bonjour = !loopbackOnly ? startBonjourAdvertiser({ port: actualPort, host }) : undefined;
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${String(actualPort)}`;

  return {
    daemon,
    server,
    host,
    port: actualPort,
    url,
    close: async () => {
      bonjour?.stop();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
      if (ownsDaemon) {
        await daemon.shutdown();
      }
    },
  };
}
