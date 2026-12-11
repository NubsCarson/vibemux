// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Duration, Effect, Fiber } from "effect";
import {
  scrubSecrets,
  validVoiceSelection,
  type VoiceEngine as CoreVoiceEngine,
  type ValidVoiceSelection,
} from "@vibemux/core";
import { DaemonError, type McpAttachmentRecord } from "./types.vibe";

export const DEFAULT_BLUEBOX_URL = "http://127.0.0.1:4290";
export const DEFAULT_VOICE_TTS_MODEL = "paradee-8m";
export const DEFAULT_VOICE_STT_MODEL = "phonon-2";
export const DEFAULT_VOICE_ID = "af_heart";
export const VOICE_TTS_MODELS = ["paradee-8m", "kokoro-82m"] as const;
export const VOICE_STT_MODELS = ["phonon-2", "parakeet-v3", "faster-whisper"] as const;
export const DEFAULT_SPOKEN_MAX_CHARS = 380;
export const HARD_SPOKEN_MAX_CHARS = 400;
export const MAX_VOICE_AUDIO_BYTES = 12 * 1024 * 1024;
export const MAX_VOICE_TRANSCRIBE_JSON_BYTES = 16 * 1024 * 1024;

const CARTESIA_VERSION = "2026-08-14";
const VOICE_PROBE_TIMEOUT_MS = 2_500;
const VOICE_SYNTH_TIMEOUT_MS = 30_000;
const VOICE_TRANSCRIBE_TIMEOUT_MS = 30_000;
const MAX_SYNTH_RESPONSE_BYTES = 32 * 1024 * 1024;

const LOOPBACK_BLUEBOX_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const ALLOWED_BLUEBOX_VOICE_PATHS = new Set<BlueboxVoiceEndpointPath>([
  "/health",
  "/voices",
  "/tts/bytes",
  "/stt/transcribe",
]);
const SAFE_IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,80}$/;
const SAFE_LANGUAGE_RE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

type BlueboxVoiceEndpointPath = "/health" | "/voices" | "/tts/bytes" | "/stt/transcribe";

export interface VoiceOption {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly language?: string;
  readonly engine?: string;
  readonly cloned?: boolean;
}

export interface VoiceHealthResponse {
  readonly available: boolean;
  readonly blueboxUrl: string;
  readonly defaultTtsModel: string;
  readonly defaultSttModel: string;
  readonly defaultVoiceId: string;
  readonly ttsModels: readonly string[];
  readonly sttModels: readonly string[];
  readonly voices: readonly VoiceOption[];
  readonly hex?: HexAvailabilityStatus;
  readonly error?: string;
}

export interface VoiceSpeakInput {
  readonly text: string;
  readonly voiceId?: string;
  readonly modelId?: string;
  readonly speed?: number;
}

export interface VoiceSpeakResult {
  readonly audio: Buffer;
  readonly contentType: "audio/wav";
  readonly engine: string;
  readonly voiceId: string;
  readonly latencyMs: number;
  readonly sanitizedText: string;
}

export interface VoiceTranscribeInput {
  readonly audio: Buffer;
  readonly mimeType?: string;
  readonly model?: string;
  readonly language?: string;
}

export interface VoiceTranscribeResult {
  readonly ok: true;
  readonly text: string;
  readonly duration?: number;
  readonly language?: string;
  readonly engine?: string;
  readonly latencyMs?: number;
  readonly isFinal: boolean;
}

export interface ResolveBlueboxUrlOptions {
  readonly blueboxUrl?: string;
  readonly envBlueboxUrl?: string;
  readonly mcpAttachments?: readonly McpAttachmentRecord[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeHeaderValue(raw: string, fallback: string): string {
  let out = "";
  for (let i = 0; i < raw.length && out.length < 128; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += raw[i];
    }
  }
  const trimmed = out.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function stripAnsiAndControlChars(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input.charCodeAt(i);
    if (ch === 0x1b) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : -1;
      if (next === 0x5d || next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
        i += 2;
        while (i < input.length) {
          const cur = input.charCodeAt(i);
          if (cur === 0x07) {
            i += 1;
            break;
          }
          if (cur === 0x1b && i + 1 < input.length && input.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (next === 0x5b) {
        i += 2;
        while (i < input.length) {
          const cur = input.charCodeAt(i);
          i += 1;
          if (cur >= 0x40 && cur <= 0x7e) {
            break;
          }
        }
        continue;
      }
      i += next === -1 ? 1 : 2;
      continue;
    }
    if ((ch < 0x20 && ch !== 0x09 && ch !== 0x0a && ch !== 0x0d) || ch === 0x7f) {
      i += 1;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function assertLoopbackRawAuthority(trimmedUrl: string): void {
  if (!trimmedUrl.toLowerCase().startsWith("http://")) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Bluebox voice URL must begin with http://",
    });
  }
  const afterScheme = trimmedUrl.slice("http://".length);
  const slashIdx = afterScheme.search(/[/?#]/);
  const authority = slashIdx >= 0 ? afterScheme.slice(0, slashIdx) : afterScheme;
  if (authority.includes("@")) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Bluebox voice URL must not embed credentials",
    });
  }
  let rawHost = authority.toLowerCase();
  if (rawHost.startsWith("[")) {
    const closeIdx = rawHost.indexOf("]");
    if (closeIdx < 0) {
      throw new DaemonError({
        status: 403,
        code: "BLUEBOX_LOOPBACK_ONLY",
        message: "Invalid IPv6 host in Bluebox voice URL",
      });
    }
    rawHost = rawHost.slice(0, closeIdx + 1);
  } else {
    const colonIdx = rawHost.indexOf(":");
    if (colonIdx >= 0) {
      rawHost = rawHost.slice(0, colonIdx);
    }
  }
  if (rawHost !== "127.0.0.1" && rawHost !== "localhost" && rawHost !== "[::1]") {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: `Refused non-loopback Bluebox host "${rawHost}"; only 127.0.0.1, localhost, and [::1] over http: are allowed`,
    });
  }
}

export function assertLoopbackBlueboxUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Bluebox voice URL must not be empty",
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Invalid Bluebox voice URL",
    });
  }
  if (parsed.protocol !== "http:") {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: `Refused Bluebox URL protocol "${parsed.protocol}"; only loopback http: is allowed`,
    });
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Bluebox voice URL must not embed credentials",
    });
  }
  if (parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: "Bluebox base URL must not contain query parameters or fragments",
    });
  }
  assertLoopbackRawAuthority(trimmed);
  const normalizedHost = parsed.hostname.toLowerCase();
  if (!LOOPBACK_BLUEBOX_HOSTS.has(normalizedHost)) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: `Refused non-loopback Bluebox host "${normalizedHost}"`,
    });
  }
  if (parsed.port.length > 0) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new DaemonError({
        status: 403,
        code: "BLUEBOX_LOOPBACK_ONLY",
        message: `Invalid Bluebox port "${parsed.port}"`,
      });
    }
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.length > 0 && cleanPath !== "/mcp") {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_LOOPBACK_ONLY",
      message: `Refused Bluebox base URL path "${cleanPath}"; only root or /mcp base URLs are permitted`,
    });
  }
  return parsed.origin;
}

export function resolveBlueboxVoiceBaseUrl(options?: ResolveBlueboxUrlOptions): string {
  const fromOption = options?.blueboxUrl?.trim();
  if (fromOption && fromOption.length > 0) {
    return assertLoopbackBlueboxUrl(fromOption);
  }
  const envCandidate = options?.envBlueboxUrl !== undefined ? options.envBlueboxUrl : process.env.VIBEMUX_BLUEBOX_URL;
  const fromEnv = envCandidate?.trim();
  if (fromEnv && fromEnv.length > 0) {
    return assertLoopbackBlueboxUrl(fromEnv);
  }
  if (options?.mcpAttachments) {
    const attached = options.mcpAttachments.find(
      (item) => item.kind === "bluebox" && item.transport === "http" && item.commandOrUrl.trim().length > 0,
    );
    if (attached) {
      return assertLoopbackBlueboxUrl(attached.commandOrUrl);
    }
  }
  return DEFAULT_BLUEBOX_URL;
}

function buildBlueboxVoiceEndpointUrl(
  rawBaseUrl: string,
  endpointPath: BlueboxVoiceEndpointPath,
  query?: Readonly<Record<string, string | undefined>>,
): string {
  if (!ALLOWED_BLUEBOX_VOICE_PATHS.has(endpointPath)) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_ENDPOINT_FORBIDDEN",
      message: `Bluebox endpoint "${endpointPath}" is blocked by the Airgap voice allowlist`,
    });
  }
  const origin = assertLoopbackBlueboxUrl(rawBaseUrl);
  const target = new URL(`${origin}${endpointPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value.length > 0) {
        target.searchParams.set(key, value);
      }
    }
  }
  if (target.origin !== origin || !ALLOWED_BLUEBOX_VOICE_PATHS.has(target.pathname as BlueboxVoiceEndpointPath)) {
    throw new DaemonError({
      status: 403,
      code: "BLUEBOX_ENDPOINT_FORBIDDEN",
      message: "Resolved Bluebox voice endpoint violated loopback allowlist",
    });
  }
  return target.toString();
}

export function sanitizeSpokenText(raw: string, maxChars = DEFAULT_SPOKEN_MAX_CHARS): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const effectiveCap = Math.min(
    HARD_SPOKEN_MAX_CHARS,
    Math.max(1, Math.floor(Number.isFinite(maxChars) ? maxChars : DEFAULT_SPOKEN_MAX_CHARS)),
  );
  const preScrubbed = scrubSecrets(raw);
  const noAnsi = stripAnsiAndControlChars(preScrubbed);
  const scrubbed = scrubSecrets(noAnsi);
  const withoutCodeBlocks = scrubbed.replace(/```[\s\S]*?```/g, " ");
  const hasProseOutsideCode = withoutCodeBlocks.replace(/`+/g, "").trim().length > 0;
  const codeCleaned = hasProseOutsideCode ? withoutCodeBlocks : scrubbed.replace(/```[^\n]*\n?/g, " ");
  const collapsed = codeCleaned.replace(/`+/g, "").replace(/\s+/g, " ").trim();
  if (collapsed.length <= effectiveCap) {
    return collapsed;
  }
  let truncated = collapsed.slice(0, effectiveCap);
  const lastCode = truncated.charCodeAt(truncated.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    truncated = truncated.slice(0, -1);
  }
  const lastSpace = truncated.lastIndexOf(" ");
  if (lastSpace >= Math.floor(effectiveCap * 0.7)) {
    const tail = truncated.slice(lastSpace);
    if (!tail.includes("[REDACTED:")) {
      truncated = truncated.slice(0, lastSpace);
    }
  }
  return truncated.trimEnd();
}

function parseVoiceOption(raw: unknown): VoiceOption | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (id.length === 0) return undefined;
  const nameRaw = typeof raw.name === "string" ? raw.name.trim() : "";
  const name = nameRaw.length > 0 ? nameRaw : id;
  const description = typeof raw.description === "string" && raw.description.trim().length > 0 ? raw.description.trim() : undefined;
  const language = typeof raw.language === "string" && raw.language.trim().length > 0 ? raw.language.trim() : undefined;
  const engine = typeof raw.engine === "string" && raw.engine.trim().length > 0 ? raw.engine.trim() : undefined;
  const cloned = typeof raw.cloned === "boolean" ? raw.cloned : undefined;
  return {
    id,
    name,
    ...(description !== undefined ? { description } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(engine !== undefined ? { engine } : {}),
    ...(cloned !== undefined ? { cloned } : {}),
  };
}

function parseVoicesPayload(raw: unknown): readonly VoiceOption[] {
  let list: readonly unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (isPlainRecord(raw)) {
    if (Array.isArray(raw.data)) {
      list = raw.data;
    } else if (Array.isArray(raw.voices)) {
      list = raw.voices;
    }
  }
  const voices: VoiceOption[] = [];
  for (const item of list) {
    const parsed = parseVoiceOption(item);
    if (parsed) voices.push(parsed);
  }
  return voices;
}

async function readErrorSnippet(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (text.length === 0) return `HTTP ${String(res.status)}`;
    try {
      const parsed: unknown = JSON.parse(text);
      if (isPlainRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim().length > 0) {
        return scrubSecrets(parsed.error.trim().slice(0, 300));
      }
    } catch {
      return scrubSecrets(text.slice(0, 300));
    }
    return scrubSecrets(text.slice(0, 300));
  } catch {
    return `HTTP ${String(res.status)}`;
  }
}

function buildOfflineHealth(blueboxUrl: string, error: string): VoiceHealthResponse {
  return {
    available: false,
    blueboxUrl,
    defaultTtsModel: DEFAULT_VOICE_TTS_MODEL,
    defaultSttModel: DEFAULT_VOICE_STT_MODEL,
    defaultVoiceId: DEFAULT_VOICE_ID,
    ttsModels: [...VOICE_TTS_MODELS],
    sttModels: [...VOICE_STT_MODELS],
    voices: [],
    error: scrubSecrets(error),
  };
}

export async function probeBlueboxVoice(rawBaseUrl: string): Promise<VoiceHealthResponse> {
  const blueboxUrl = assertLoopbackBlueboxUrl(rawBaseUrl);
  const healthUrl = buildBlueboxVoiceEndpointUrl(blueboxUrl, "/health");

  let healthRes: Response;
  try {
    healthRes = await fetch(healthUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(VOICE_PROBE_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return buildOfflineHealth(
      blueboxUrl,
      `Bluebox voice service unreachable at ${blueboxUrl} (${detail}). Start Bluebox on :4290 to enable voice mode.`,
    );
  }

  if (!healthRes.ok) {
    const detail = await readErrorSnippet(healthRes);
    return buildOfflineHealth(
      blueboxUrl,
      `Bluebox health check failed at ${blueboxUrl} (HTTP ${String(healthRes.status)}: ${detail}).`,
    );
  }

  let healthBody: unknown;
  try {
    healthBody = await healthRes.json();
  } catch {
    return buildOfflineHealth(blueboxUrl, `Bluebox health check at ${blueboxUrl} returned malformed JSON.`);
  }
  if (!isPlainRecord(healthBody) || healthBody.ok === false) {
    return buildOfflineHealth(blueboxUrl, `Bluebox at ${blueboxUrl} reported unhealthy status.`);
  }

  const voicesUrl = buildBlueboxVoiceEndpointUrl(blueboxUrl, "/voices");
  let voices: readonly VoiceOption[] = [];
  try {
    const voicesRes = await fetch(voicesUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(VOICE_PROBE_TIMEOUT_MS),
    });
    if (voicesRes.ok) {
      const voicesJson: unknown = await voicesRes.json().catch(() => undefined);
      voices = parseVoicesPayload(voicesJson);
    } else {
      await voicesRes.body?.cancel().catch(() => undefined);
    }
  } catch {
    voices = [];
  }

  return {
    available: true,
    blueboxUrl,
    defaultTtsModel: DEFAULT_VOICE_TTS_MODEL,
    defaultSttModel: DEFAULT_VOICE_STT_MODEL,
    defaultVoiceId: DEFAULT_VOICE_ID,
    ttsModels: [...VOICE_TTS_MODELS],
    sttModels: [...VOICE_STT_MODELS],
    voices,
  };
}

export async function synthesizeBlueboxSpeech(
  rawBaseUrl: string,
  input: VoiceSpeakInput,
): Promise<VoiceSpeakResult> {
  const blueboxUrl = assertLoopbackBlueboxUrl(rawBaseUrl);
  const sanitizedText = sanitizeSpokenText(input.text);
  if (sanitizedText.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_VOICE_TEXT",
      message: "Voice synthesis requires non-empty spoken text",
    });
  }

  const voiceId = input.voiceId?.trim() || DEFAULT_VOICE_ID;
  if (!SAFE_IDENTIFIER_RE.test(voiceId)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_VOICE_ID",
      message: `Invalid voiceId "${voiceId}"`,
    });
  }

  const modelId = input.modelId?.trim() || DEFAULT_VOICE_TTS_MODEL;
  if (!SAFE_IDENTIFIER_RE.test(modelId)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_VOICE_MODEL",
      message: `Invalid modelId "${modelId}"`,
    });
  }

  let speed: number | undefined;
  if (input.speed !== undefined) {
    if (typeof input.speed !== "number" || !Number.isFinite(input.speed) || input.speed < 0.5 || input.speed > 2.0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_VOICE_SPEED",
        message: "Voice speed must be a finite number between 0.5 and 2.0",
      });
    }
    speed = input.speed;
  }

  const targetUrl = buildBlueboxVoiceEndpointUrl(blueboxUrl, "/tts/bytes");
  const requestBody: Record<string, unknown> = {
    model_id: modelId,
    transcript: sanitizedText,
    voice: { mode: "id", id: voiceId },
    output_format: { container: "wav", encoding: "pcm_s16le", sample_rate: 24000 },
  };
  if (speed !== undefined) {
    requestBody.generation_config = { speed };
  }

  const startedAt = Date.now();
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cartesia-version": CARTESIA_VERSION,
      },
      body: JSON.stringify(requestBody),
      redirect: "error",
      signal: AbortSignal.timeout(VOICE_SYNTH_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonError({
      status: 503,
      code: "BLUEBOX_UNAVAILABLE",
      message: scrubSecrets(`Bluebox TTS unreachable at ${blueboxUrl}: ${detail}`),
    });
  }

  if (!res.ok) {
    const detail = await readErrorSnippet(res);
    throw new DaemonError({
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      code: "BLUEBOX_TTS_ERROR",
      message: `Bluebox TTS failed (${String(res.status)}): ${detail}`,
    });
  }

  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length === 0) {
    throw new DaemonError({
      status: 502,
      code: "BLUEBOX_TTS_ERROR",
      message: "Bluebox TTS returned empty audio payload",
    });
  }
  if (audio.length > MAX_SYNTH_RESPONSE_BYTES) {
    throw new DaemonError({
      status: 502,
      code: "BLUEBOX_TTS_ERROR",
      message: "Bluebox TTS response exceeded safety size limit",
    });
  }

  const engine = sanitizeHeaderValue(res.headers.get("x-bluebox-engine") ?? "", modelId);
  const resolvedVoiceId = sanitizeHeaderValue(res.headers.get("x-bluebox-voice-id") ?? "", voiceId);
  const parsedLatency = Number(res.headers.get("x-bluebox-latency-ms") ?? "");
  const latencyMs =
    Number.isFinite(parsedLatency) && parsedLatency >= 0 ? parsedLatency : Math.max(0, Date.now() - startedAt);

  return {
    audio,
    contentType: "audio/wav",
    engine,
    voiceId: resolvedVoiceId,
    latencyMs,
    sanitizedText,
  };
}

function normalizeAudioMimeType(raw: string | undefined): string {
  if (raw === undefined || raw.trim().length === 0) return "audio/wav";
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base.length === 0) return "audio/wav";
  if ((base.startsWith("audio/") || base === "application/octet-stream") && /^[a-z0-9.+/-]{3,64}$/.test(base)) {
    return base;
  }
  throw new DaemonError({
    status: 400,
    code: "INVALID_AUDIO_MIME",
    message: `Unsupported audio MIME type "${raw}"`,
  });
}

export function decodeVoiceAudioBase64(rawBase64: string): Buffer {
  const trimmed = rawBase64.trim();
  let payload = trimmed;
  if (trimmed.startsWith("data:")) {
    const commaIdx = trimmed.indexOf(",");
    if (commaIdx < 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_AUDIO_BASE64",
        message: "Malformed base64 audio data URI",
      });
    }
    payload = trimmed.slice(commaIdx + 1);
  }
  const compact = payload.replace(/\s+/g, "");
  if (compact.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_AUDIO",
      message: "Audio payload must not be empty",
    });
  }
  const estimatedBytes = Math.floor((compact.length * 3) / 4);
  if (estimatedBytes > MAX_VOICE_AUDIO_BYTES + 3) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Audio payload exceeds ${String(MAX_VOICE_AUDIO_BYTES)} bytes`,
    });
  }
  if (compact.length % 4 !== 0 || !STRICT_BASE64_RE.test(compact)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_AUDIO_BASE64",
      message: "Malformed base64 audio payload",
    });
  }
  const decoded = Buffer.from(compact, "base64");
  if (decoded.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_AUDIO",
      message: "Audio payload must not be empty",
    });
  }
  if (decoded.length > MAX_VOICE_AUDIO_BYTES) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Audio payload exceeds ${String(MAX_VOICE_AUDIO_BYTES)} bytes`,
    });
  }
  return decoded;
}

export async function transcribeBlueboxAudio(
  rawBaseUrl: string,
  input: VoiceTranscribeInput,
): Promise<VoiceTranscribeResult> {
  const blueboxUrl = assertLoopbackBlueboxUrl(rawBaseUrl);
  if (!Buffer.isBuffer(input.audio) || input.audio.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_AUDIO",
      message: "Audio payload must not be empty",
    });
  }
  if (input.audio.length > MAX_VOICE_AUDIO_BYTES) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Audio payload exceeds ${String(MAX_VOICE_AUDIO_BYTES)} bytes`,
    });
  }

  const mimeType = normalizeAudioMimeType(input.mimeType);
  const model = input.model?.trim();
  if (model !== undefined && model.length > 0 && !SAFE_IDENTIFIER_RE.test(model)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_STT_MODEL",
      message: `Invalid STT model "${model}"`,
    });
  }
  const language = input.language?.trim();
  if (language !== undefined && language.length > 0 && !SAFE_LANGUAGE_RE.test(language)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_LANGUAGE",
      message: `Invalid language code "${language}"`,
    });
  }

  const targetUrl = buildBlueboxVoiceEndpointUrl(blueboxUrl, "/stt/transcribe", {
    ...(model && model.length > 0 ? { model } : {}),
    ...(language && language.length > 0 ? { language } : {}),
  });

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "content-type": mimeType,
      },
      body: new Uint8Array(input.audio),
      redirect: "error",
      signal: AbortSignal.timeout(VOICE_TRANSCRIBE_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonError({
      status: 503,
      code: "BLUEBOX_UNAVAILABLE",
      message: scrubSecrets(`Bluebox STT unreachable at ${blueboxUrl}: ${detail}`),
    });
  }

  if (!res.ok) {
    const detail = await readErrorSnippet(res);
    throw new DaemonError({
      status: res.status >= 400 && res.status < 500 ? res.status : 502,
      code: "BLUEBOX_STT_ERROR",
      message: `Bluebox STT failed (${String(res.status)}): ${detail}`,
    });
  }

  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new DaemonError({
      status: 502,
      code: "BLUEBOX_STT_ERROR",
      message: "Bluebox STT returned malformed JSON",
    });
  }
  if (!isPlainRecord(parsed)) {
    throw new DaemonError({
      status: 502,
      code: "BLUEBOX_STT_ERROR",
      message: "Bluebox STT response must be a JSON object",
    });
  }

  const text = scrubSecrets(typeof parsed.text === "string" ? parsed.text : "");
  const duration = typeof parsed.duration === "number" && Number.isFinite(parsed.duration) ? parsed.duration : undefined;
  const resolvedLanguage =
    typeof parsed.language === "string" && parsed.language.trim().length > 0 ? parsed.language.trim() : undefined;
  const engine = typeof parsed.engine === "string" && parsed.engine.trim().length > 0 ? parsed.engine.trim() : undefined;
  const latencyMs = typeof parsed.latencyMs === "number" && Number.isFinite(parsed.latencyMs) ? parsed.latencyMs : undefined;
  const isFinal = typeof parsed.isFinal === "boolean" ? parsed.isFinal : true;

  return {
    ok: true,
    text,
    ...(duration !== undefined ? { duration } : {}),
    ...(resolvedLanguage !== undefined ? { language: resolvedLanguage } : {}),
    ...(engine !== undefined ? { engine } : {}),
    ...(latencyMs !== undefined ? { latencyMs } : {}),
    isFinal,
  };
}

export type VoiceEngineMode = "native" | "hex-local" | "bluebox";

export interface VoiceCleanupRule {
  readonly find: string;
  readonly replace: string;
  readonly scope?: string;
}

export interface VoiceHistoryEntry {
  readonly id: string;
  readonly text: string;
  readonly rawText: string;
  readonly engine: string;
  readonly appOrProject: string;
  readonly durationMs: number;
  readonly createdAt: number;
}

export interface VoiceConfigData {
  readonly engine: VoiceEngineMode;
  readonly model: string;
  readonly vocabulary: readonly string[];
  readonly cleanupRules: readonly VoiceCleanupRule[];
}

export interface VoiceConfigResponse extends VoiceConfigData {
  readonly ok: true;
  readonly hexAvailable: boolean;
  readonly hexPath: string | null;
}

export interface VoiceConfigPatch {
  readonly engine?: VoiceEngineMode;
  readonly model?: string;
  readonly vocabulary?: readonly string[];
  readonly cleanupRules?: readonly VoiceCleanupRule[];
}

export interface VoiceStateOptions {
  readonly statePath?: string;
  readonly dataDir?: string;
  readonly now?: () => number;
  readonly env?: NodeJS.ProcessEnv;
}

export const DEFAULT_HEX_MODEL = "whisper-large-v3-turbo";
export const MAX_VOICE_HISTORY_ENTRIES = 200;
export const VOICE_HISTORY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const DEFAULT_VOICE_VOCABULARY: readonly string[] = [
  "vibemux",
  "TypeScript",
  "Vitest",
  "OSC 7501",
  "worktree",
  "MCP",
  "SwiftUI",
  "SQLite",
  "pnpm",
  "daemon",
  "JSON-RPC",
  "WebSocket",
  "SSE",
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isExecutableBinary(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function detectHexBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.VIBEMUX_HEX_BIN?.trim();
  if (explicit && isExecutableBinary(explicit)) {
    return explicit;
  }
  const fixedCandidates = ["/opt/homebrew/bin/hex", "/usr/local/bin/hex"];
  for (const candidate of fixedCandidates) {
    if (isExecutableBinary(candidate)) return candidate;
  }
  const pathDirs = (env.PATH ?? "").split(":").filter((dir) => dir.length > 0);
  for (const dir of pathDirs) {
    const full = join(dir, "hex");
    if (isExecutableBinary(full)) return full;
  }
  return null;
}

const VOICE_ENGINE_TO_CORE: Readonly<Record<VoiceEngineMode, CoreVoiceEngine>> = {
  native: "VoiceNative",
  "hex-local": "VoiceHexLocal",
  bluebox: "VoiceBluebox",
};

export function assertValidVoiceSelection(engine: VoiceEngineMode, hexAvailable: boolean): ValidVoiceSelection {
  const candidate = {
    engine: VOICE_ENGINE_TO_CORE[engine],
    hexAvailable,
  };
  if (!validVoiceSelection(candidate)) {
    throw new DaemonError({
      status: 400,
      code: "HEX_NOT_AVAILABLE",
      message: "Cannot select hex-local voice engine when Hex binary is not installed",
    });
  }
  return candidate;
}

export function parseVoiceEngineMode(raw: unknown): VoiceEngineMode | null {
  if (raw === "native" || raw === "hex-local" || raw === "bluebox") {
    return raw;
  }
  return null;
}

export function applyVoiceTextPipeline(
  rawText: string,
  vocabulary: readonly string[],
  cleanupRules: readonly VoiceCleanupRule[],
  appOrProject = "",
): string {
  let out = rawText;
  const scopeLower = appOrProject.trim().toLowerCase();

  for (const rule of cleanupRules) {
    if (!rule.find || rule.find.length === 0) continue;
    const ruleScope = rule.scope?.trim().toLowerCase() ?? "";
    if (ruleScope.length > 0 && scopeLower !== ruleScope && !scopeLower.includes(ruleScope)) {
      continue;
    }
    const re = new RegExp(escapeRegExp(rule.find), "gi");
    out = out.replace(re, () => rule.replace);
  }

  for (const term of vocabulary) {
    const trimmed = term.trim();
    if (trimmed.length === 0) continue;
    const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(trimmed)}(?![A-Za-z0-9_])`, "gi");
    out = out.replace(re, () => trimmed);
  }

  return scrubSecrets(out).trim();
}

export function resolveDefaultVoiceStatePath(dataDir?: string): string {
  if (dataDir && dataDir.trim().length > 0) {
    return join(dataDir, "voice-state.json");
  }
  return join(homedir(), ".vibemux", "voice-state.json");
}

interface PersistedVoiceStateFile {
  readonly version: number;
  readonly config: VoiceConfigData;
  readonly history: readonly VoiceHistoryEntry[];
}

export class VoiceStateManager {
  readonly statePath: string;
  private readonly now: () => number;
  private readonly env: NodeJS.ProcessEnv;
  private config: VoiceConfigData;
  private history: VoiceHistoryEntry[];

  constructor(options: VoiceStateOptions = {}) {
    this.statePath = options.statePath ?? resolveDefaultVoiceStatePath(options.dataDir);
    this.now = options.now ?? (() => Date.now());
    this.env = options.env ?? process.env;
    this.config = {
      engine: "native",
      model: DEFAULT_HEX_MODEL,
      vocabulary: [...DEFAULT_VOICE_VOCABULARY],
      cleanupRules: [],
    };
    this.history = [];
    this.loadFromDisk();
  }

  getConfig(): VoiceConfigResponse {
    const hexPath = detectHexBinary(this.env);
    return {
      ok: true,
      engine: this.config.engine,
      model: this.config.model,
      vocabulary: [...this.config.vocabulary],
      cleanupRules: [...this.config.cleanupRules],
      hexAvailable: hexPath !== null,
      hexPath,
    };
  }

  updateConfig(patch: VoiceConfigPatch): VoiceConfigResponse {
    const nextEngine = patch.engine ?? this.config.engine;
    const hexAvailable = detectHexBinary(this.env) !== null;
    assertValidVoiceSelection(nextEngine, hexAvailable);
    const nextModel =
      patch.model !== undefined && patch.model.trim().length > 0
        ? patch.model.trim().slice(0, 80)
        : this.config.model;
    const nextVocabulary =
      patch.vocabulary !== undefined
        ? patch.vocabulary
            .map((v) => v.trim())
            .filter((v) => v.length > 0)
            .slice(0, 500)
        : this.config.vocabulary;
    const nextCleanupRules =
      patch.cleanupRules !== undefined
        ? patch.cleanupRules
            .filter((r) => typeof r.find === "string" && r.find.length > 0 && typeof r.replace === "string")
            .slice(0, 200)
            .map((r) => ({
              find: r.find.slice(0, 200),
              replace: r.replace.slice(0, 200),
              ...(r.scope !== undefined && r.scope.trim().length > 0 ? { scope: r.scope.trim().slice(0, 100) } : {}),
            }))
        : this.config.cleanupRules;

    this.config = {
      engine: nextEngine,
      model: nextModel,
      vocabulary: nextVocabulary,
      cleanupRules: nextCleanupRules,
    };
    this.persistSync();
    return this.getConfig();
  }

  processAndRecordTranscript(input: {
    readonly rawText: string;
    readonly engine?: string;
    readonly appOrProject?: string;
    readonly durationMs?: number;
  }): VoiceHistoryEntry {
    const appOrProject = (input.appOrProject ?? "").trim().slice(0, 128);
    const rawText = scrubSecrets(input.rawText).trim();
    const text = applyVoiceTextPipeline(
      rawText,
      this.config.vocabulary,
      this.config.cleanupRules,
      appOrProject,
    );
    const entry: VoiceHistoryEntry = {
      id: `vox_${randomUUID().slice(0, 12)}`,
      text,
      rawText,
      engine: input.engine ?? this.config.engine,
      appOrProject,
      durationMs: Math.max(0, Math.round(input.durationMs ?? 0)),
      createdAt: this.now(),
    };
    this.pruneHistory();
    this.history.unshift(entry);
    if (this.history.length > MAX_VOICE_HISTORY_ENTRIES) {
      this.history.length = MAX_VOICE_HISTORY_ENTRIES;
    }
    this.persistSync();
    return entry;
  }

  listHistory(query?: string, limit = MAX_VOICE_HISTORY_ENTRIES): readonly VoiceHistoryEntry[] {
    this.pruneHistory();
    const q = query?.trim().toLowerCase() ?? "";
    const filtered =
      q.length === 0
        ? this.history
        : this.history.filter(
            (item) =>
              item.text.toLowerCase().includes(q) ||
              item.rawText.toLowerCase().includes(q) ||
              item.appOrProject.toLowerCase().includes(q),
          );
    const cap = Math.max(1, Math.min(MAX_VOICE_HISTORY_ENTRIES, Math.floor(limit)));
    return filtered.slice(0, cap);
  }

  private pruneHistory(): void {
    const cutoff = this.now() - VOICE_HISTORY_RETENTION_MS;
    this.history = this.history.filter((entry) => entry.createdAt >= cutoff);
  }

  private loadFromDisk(): void {
    if (!existsSync(this.statePath)) return;
    try {
      const raw = readFileSync(this.statePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return;
      if (isPlainRecord(parsed.config)) {
        const cfg = parsed.config;
        const parsedEngine = parseVoiceEngineMode(cfg.engine) ?? "native";
        const hexAvailable = detectHexBinary(this.env) !== null;
        const engine = validVoiceSelection({
          engine: VOICE_ENGINE_TO_CORE[parsedEngine],
          hexAvailable,
        })
          ? parsedEngine
          : "native";
        const model = typeof cfg.model === "string" && cfg.model.trim().length > 0 ? cfg.model.trim() : DEFAULT_HEX_MODEL;
        const vocabulary = Array.isArray(cfg.vocabulary)
          ? cfg.vocabulary.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          : [...DEFAULT_VOICE_VOCABULARY];
        const cleanupRules: VoiceCleanupRule[] = [];
        if (Array.isArray(cfg.cleanupRules)) {
          for (const rule of cfg.cleanupRules) {
            if (!isPlainRecord(rule)) continue;
            if (typeof rule.find !== "string" || rule.find.length === 0 || typeof rule.replace !== "string") continue;
            cleanupRules.push({
              find: rule.find,
              replace: rule.replace,
              ...(typeof rule.scope === "string" && rule.scope.length > 0 ? { scope: rule.scope } : {}),
            });
          }
        }
        this.config = { engine, model, vocabulary, cleanupRules };
      }
      if (Array.isArray(parsed.history)) {
        const loaded: VoiceHistoryEntry[] = [];
        for (const item of parsed.history) {
          if (!isPlainRecord(item)) continue;
          if (typeof item.id !== "string" || typeof item.text !== "string") continue;
          loaded.push({
            id: item.id,
            text: item.text,
            rawText: typeof item.rawText === "string" ? item.rawText : item.text,
            engine: typeof item.engine === "string" ? item.engine : "native",
            appOrProject: typeof item.appOrProject === "string" ? item.appOrProject : "",
            durationMs: typeof item.durationMs === "number" && Number.isFinite(item.durationMs) ? item.durationMs : 0,
            createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : this.now(),
          });
        }
        this.history = loaded.slice(0, MAX_VOICE_HISTORY_ENTRIES);
        this.pruneHistory();
      }
    } catch {
      return;
    }
  }

  private persistSync(): void {
    const dir = dirname(this.statePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload: PersistedVoiceStateFile = {
      version: 1,
      config: this.config,
      history: this.history,
    };
    const tmpPath = `${this.statePath}.tmp.${String(process.pid)}.${randomBytes(4).toString("hex")}`;
    try {
      writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
      try {
        chmodSync(tmpPath, 0o600);
      } catch {
        return;
      }
      renameSync(tmpPath, this.statePath);
    } catch (error) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        throw error;
      }
      throw error;
    }
  }
}

export interface HexEmbeddedEndpoint {
  readonly url: string;
  readonly token: string;
  readonly apiVersion: "2";
  readonly pid: number;
}

export interface HexAdapterOptions {
  readonly binaryPath?: string | null;
  readonly args?: readonly string[];
  readonly startupTimeoutMs?: number;
  readonly shutdownTimeoutMs?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly env?: NodeJS.ProcessEnv;
}

export interface HexTranscriptionOutput {
  readonly transcript: string;
  readonly processed?: string;
  readonly durationMs: number;
}

export interface HexCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type HexCommandRunner = (
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
) => Promise<HexCommandResult>;

export interface HexLocalApiDiscovery {
  readonly url: string;
  readonly token?: string;
  readonly source: "explicit" | "env" | "file";
  readonly filePath?: string;
  readonly version?: string;
  readonly pid?: number;
}

export interface HexAvailabilityStatus {
  readonly binaryAvailable: boolean;
  readonly binaryPath: string | null;
  readonly version?: string;
  readonly mcpAvailable: boolean;
  readonly localApiAvailable: boolean;
  readonly localApiUrl: string | null;
  readonly processingAvailable: boolean;
  readonly error?: string;
}

export interface HexProbeOptions {
  readonly binaryPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly platform?: NodeJS.Platform;
  readonly localApiUrl?: string | null;
  readonly localApiToken?: string;
  readonly localApiFile?: string | null;
  readonly runner?: HexCommandRunner;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

export interface HexProcessingInput {
  readonly text: string;
  readonly mode?: string;
  readonly appOrProject?: string;
}

export interface HexProcessingResult {
  readonly ok: boolean;
  readonly usedHex: boolean;
  readonly fallback: boolean;
  readonly text: string;
  readonly rawText: string;
  readonly engine: "hex-local-http" | "fallback";
  readonly statusCode?: number;
  readonly reason?: string;
}

const HEX_CLI_PROBE_TIMEOUT_MS = 2_000;
const HEX_LOCAL_HTTP_PROBE_TIMEOUT_MS = 1_500;
const HEX_PROCESSING_TIMEOUT_MS = 10_000;
const HEX_VERSION_RE = /(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?)/;

function defaultExecHex(
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
): Promise<HexCommandResult> {
  const timeout = Math.max(250, Math.min(10_000, Math.floor(options?.timeoutMs ?? HEX_CLI_PROBE_TIMEOUT_MS)));
  return new Promise<HexCommandResult>((resolvePromise) => {
    execFile(
      binary,
      [...args],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: 512 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ stdout: stdout ?? "", stderr: stderr ?? "", exitCode: 0 });
          return;
        }
        const errWithCode = error as { readonly code?: unknown };
        const exitCode = typeof errWithCode.code === "number" ? errWithCode.code : 1;
        resolvePromise({ stdout: stdout ?? "", stderr: stderr || error.message, exitCode });
      },
    );
  });
}

export function assertLoopbackHexLocalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new DaemonError({
      status: 403,
      code: "HEX_LOOPBACK_ONLY",
      message: "Hex local HTTP URL must not be empty",
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DaemonError({
      status: 403,
      code: "HEX_LOOPBACK_ONLY",
      message: "Invalid Hex local HTTP URL",
    });
  }
  if (parsed.protocol !== "http:") {
    throw new DaemonError({
      status: 403,
      code: "HEX_LOOPBACK_ONLY",
      message: `Refused Hex local API protocol "${parsed.protocol}"; only loopback http: is allowed`,
    });
  }
  if (parsed.username.length > 0 || parsed.password.length > 0 || parsed.search.length > 0 || parsed.hash.length > 0) {
    throw new DaemonError({
      status: 403,
      code: "HEX_LOOPBACK_ONLY",
      message: "Hex local API URL must not embed credentials, queries, or fragments",
    });
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOOPBACK_BLUEBOX_HOSTS.has(host)) {
    throw new DaemonError({
      status: 403,
      code: "HEX_LOOPBACK_ONLY",
      message: `Refused non-loopback Hex host "${host}"; only 127.0.0.1, localhost, and [::1] are allowed`,
    });
  }
  return parsed.origin;
}

function defaultHexLocalApiCandidateFiles(
  homeDir: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): readonly string[] {
  if (platform === "darwin") {
    return [join(homeDir, "Library", "Application Support", "hex", "local-api.json")];
  }
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || join(homeDir, "AppData", "Roaming");
    return [join(appData, "hex", "local-api.json")];
  }
  const xdgData = env.XDG_DATA_HOME?.trim() || join(homeDir, ".local", "share");
  return [
    join(xdgData, "hex", "local-api.json"),
    join(homeDir, ".config", "hex", "local-api.json"),
  ];
}

function readHexLocalApiFile(filePath: string): HexLocalApiDiscovery | null {
  try {
    const stat = lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size === 0 || stat.size > 64 * 1024) {
      return null;
    }
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return null;
    const rawUrl =
      typeof parsed.url === "string" && parsed.url.trim().length > 0
        ? parsed.url.trim()
        : typeof parsed.baseUrl === "string" && parsed.baseUrl.trim().length > 0
          ? parsed.baseUrl.trim()
          : typeof parsed.port === "number" && Number.isInteger(parsed.port) && parsed.port > 0 && parsed.port <= 65535
            ? `http://127.0.0.1:${String(parsed.port)}`
            : "";
    if (rawUrl.length === 0) return null;
    const url = assertLoopbackHexLocalUrl(rawUrl);
    const token = typeof parsed.token === "string" && parsed.token.trim().length > 0 ? parsed.token.trim() : undefined;
    const version =
      typeof parsed.version === "string" && parsed.version.trim().length > 0
        ? parsed.version.trim()
        : typeof parsed.apiVersion === "string" && parsed.apiVersion.trim().length > 0
          ? parsed.apiVersion.trim()
          : undefined;
    const pid = typeof parsed.pid === "number" && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : undefined;
    return {
      url,
      ...(token !== undefined ? { token } : {}),
      source: "file",
      filePath,
      ...(version !== undefined ? { version } : {}),
      ...(pid !== undefined ? { pid } : {}),
    };
  } catch {
    return null;
  }
}

export function discoverHexLocalApi(options: HexProbeOptions = {}): HexLocalApiDiscovery | null {
  const env = options.env ?? process.env;
  if (options.localApiUrl === null) {
    return null;
  }
  if (typeof options.localApiUrl === "string" && options.localApiUrl.trim().length > 0) {
    const url = assertLoopbackHexLocalUrl(options.localApiUrl);
    const token = options.localApiToken?.trim() || env.VIBEMUX_HEX_LOCAL_API_TOKEN?.trim() || undefined;
    return {
      url,
      ...(token !== undefined ? { token } : {}),
      source: "explicit",
    };
  }
  const envUrl = env.VIBEMUX_HEX_LOCAL_API_URL?.trim();
  if (envUrl && envUrl.length > 0) {
    const url = assertLoopbackHexLocalUrl(envUrl);
    const token = options.localApiToken?.trim() || env.VIBEMUX_HEX_LOCAL_API_TOKEN?.trim() || undefined;
    return {
      url,
      ...(token !== undefined ? { token } : {}),
      source: "env",
    };
  }
  if (options.localApiFile === null) {
    return null;
  }
  const explicitFile = options.localApiFile?.trim() || env.VIBEMUX_HEX_LOCAL_API_FILE?.trim();
  if (explicitFile) {
    return readHexLocalApiFile(explicitFile);
  }
  const resolvedHome = options.homeDir ?? homedir();
  const resolvedPlatform = options.platform ?? process.platform;
  for (const candidate of defaultHexLocalApiCandidateFiles(resolvedHome, resolvedPlatform, env)) {
    const discovered = readHexLocalApiFile(candidate);
    if (discovered) return discovered;
  }
  return null;
}

export async function probeHexLocalService(options: HexProbeOptions = {}): Promise<HexAvailabilityStatus> {
  const env = options.env ?? process.env;
  const binaryPath = options.binaryPath !== undefined ? options.binaryPath : detectHexBinary(env);
  const runner = options.runner ?? defaultExecHex;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? HEX_LOCAL_HTTP_PROBE_TIMEOUT_MS;

  let version: string | undefined;
  let mcpAvailable = false;
  if (binaryPath) {
    const [verRes, mcpRes] = await Promise.all([
      runner(binaryPath, ["--version"], { timeoutMs: HEX_CLI_PROBE_TIMEOUT_MS }),
      runner(binaryPath, ["mcp", "--help"], { timeoutMs: HEX_CLI_PROBE_TIMEOUT_MS }),
    ]);
    if (verRes.exitCode === 0) {
      const match = HEX_VERSION_RE.exec(verRes.stdout.trim());
      version = match?.[1] ?? (verRes.stdout.trim().split(/\s+/)[0] || undefined);
    }
    mcpAvailable = mcpRes.exitCode === 0;
  }

  let discovered: HexLocalApiDiscovery | null;
  try {
    discovered = discoverHexLocalApi(options);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      binaryAvailable: binaryPath !== null,
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      mcpAvailable,
      localApiAvailable: false,
      localApiUrl: null,
      processingAvailable: false,
      error: scrubSecrets(detail),
    };
  }

  if (!discovered) {
    return {
      binaryAvailable: binaryPath !== null,
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      mcpAvailable,
      localApiAvailable: false,
      localApiUrl: null,
      processingAvailable: false,
    };
  }

  const headers: Record<string, string> = { accept: "application/json" };
  if (discovered.token) {
    headers.authorization = `Bearer ${discovered.token}`;
  }

  try {
    const res = await fetchFn(`${discovered.url}/health`, {
      method: "GET",
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const detail = await readErrorSnippet(res);
      return {
        binaryAvailable: binaryPath !== null,
        binaryPath,
        ...(version !== undefined ? { version } : {}),
        mcpAvailable,
        localApiAvailable: false,
        localApiUrl: discovered.url,
        processingAvailable: false,
        error: `Hex local HTTP health check failed (HTTP ${String(res.status)}: ${detail})`,
      };
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const bodyObj = isPlainRecord(body) ? body : null;
    const serverVersion =
      (bodyObj && typeof bodyObj.version === "string" && bodyObj.version.trim().length > 0
        ? bodyObj.version.trim()
        : undefined) ??
      discovered.version ??
      version;
    const processingFlag = bodyObj && typeof bodyObj.processing === "boolean" ? bodyObj.processing : true;
    const processingEnabledFlag =
      bodyObj && typeof bodyObj.processingEnabled === "boolean" ? bodyObj.processingEnabled : true;
    return {
      binaryAvailable: binaryPath !== null,
      binaryPath,
      ...(serverVersion !== undefined ? { version: serverVersion } : {}),
      mcpAvailable,
      localApiAvailable: true,
      localApiUrl: discovered.url,
      processingAvailable: processingFlag && processingEnabledFlag,
    };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      binaryAvailable: binaryPath !== null,
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      mcpAvailable,
      localApiAvailable: false,
      localApiUrl: discovered.url,
      processingAvailable: false,
      error: scrubSecrets(`Hex local HTTP API offline at ${discovered.url}: ${detail}`),
    };
  }
}

export async function processTextWithHexLocalHttp(
  input: HexProcessingInput,
  options: HexProbeOptions = {},
): Promise<HexProcessingResult> {
  const rawText = scrubSecrets(input.text).trim();
  if (rawText.length === 0) {
    return {
      ok: true,
      usedHex: false,
      fallback: true,
      text: "",
      rawText: "",
      engine: "fallback",
      reason: "empty_text",
    };
  }

  let discovered: HexLocalApiDiscovery | null;
  try {
    discovered = discoverHexLocalApi(options);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      reason: scrubSecrets(detail),
    };
  }

  if (!discovered) {
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      reason: "hex_local_api_not_configured",
    };
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (discovered.token) {
    headers.authorization = `Bearer ${discovered.token}`;
  }
  const mode = input.mode?.trim() || "global";
  const bodyPayload: Record<string, unknown> = {
    text: rawText,
    mode,
    ...(input.appOrProject && input.appOrProject.trim().length > 0 ? { app: input.appOrProject.trim() } : {}),
  };

  let res: Response;
  try {
    res = await fetchFn(`${discovered.url}/processing`, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyPayload),
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? HEX_PROCESSING_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      reason: scrubSecrets(`Hex local HTTP /processing unreachable: ${detail}`),
    };
  }

  if (!res.ok) {
    const detail = await readErrorSnippet(res);
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      statusCode: res.status,
      reason: `Hex /processing returned HTTP ${String(res.status)}: ${detail}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      statusCode: res.status,
      reason: "Hex /processing returned malformed JSON",
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      statusCode: res.status,
      reason: "Hex /processing returned non-object JSON",
    };
  }

  const candidate =
    typeof parsed.processed === "string"
      ? parsed.processed
      : typeof parsed.text === "string"
        ? parsed.text
        : typeof parsed.output === "string"
          ? parsed.output
          : null;

  if (candidate === null) {
    return {
      ok: false,
      usedHex: false,
      fallback: true,
      text: rawText,
      rawText,
      engine: "fallback",
      statusCode: res.status,
      reason: "Hex /processing response missing processed/text field",
    };
  }

  return {
    ok: true,
    usedHex: true,
    fallback: false,
    text: scrubSecrets(candidate).trim(),
    rawText,
    engine: "hex-local-http",
    statusCode: res.status,
  };
}

const HEX_MAX_HANDSHAKE_BYTES = 16 * 1024;
const HEX_DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const HEX_DEFAULT_SHUTDOWN_TIMEOUT_MS = 3_000;

export function decodeHexEmbeddedHandshake(line: string, expectedPid?: number): HexEmbeddedEndpoint {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service returned malformed startup JSON",
    });
  }
  if (!isPlainRecord(parsed)) {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service startup handshake must be a JSON object",
    });
  }
  if (parsed.apiVersion !== "2") {
    const verLabel = typeof parsed.apiVersion === "string" || typeof parsed.apiVersion === "number" ? String(parsed.apiVersion) : "unknown";
    throw new DaemonError({
      status: 502,
      code: "HEX_INCOMPATIBLE_API",
      message: `Hex embedded API version ${verLabel} is not supported (expected "2")`,
    });
  }
  const url = typeof parsed.url === "string" ? parsed.url : "";
  const token = typeof parsed.token === "string" ? parsed.token : "";
  const pid = typeof parsed.pid === "number" && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : -1;
  if (parsed.type !== "ready" || url.length === 0 || token.length === 0 || pid <= 0) {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service returned incomplete startup handshake",
    });
  }
  if (expectedPid !== undefined && pid !== expectedPid) {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service reported mismatched process identifier",
    });
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service URL is invalid",
    });
  }
  if (parsedUrl.protocol !== "http:" || parsedUrl.hostname !== "127.0.0.1" || parsedUrl.username || parsedUrl.password) {
    throw new DaemonError({
      status: 502,
      code: "HEX_INVALID_HANDSHAKE",
      message: "Hex embedded service URL must be an authenticated 127.0.0.1 HTTP endpoint",
    });
  }
  return { url: url.replace(/\/+$/, ""), token, apiVersion: "2", pid };
}

function waitForChildExit(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (exited: boolean): void => {
      if (settled) return;
      settled = true;
      void Effect.runPromise(Fiber.interrupt(timerFiber));
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = (): void => finish(true);
    const timerFiber = Effect.runFork(
      Effect.sleep(Duration.millis(timeoutMs)).pipe(
        Effect.andThen(Effect.sync(() => finish(false))),
      ),
    );
    child.once("exit", onExit);
    if (child.exitCode !== null || child.signalCode !== null) finish(true);
  });
}

function readHexHandshakeLine(
  child: ChildProcessWithoutNullStreams,
  timeoutMs: number,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let buf = Buffer.alloc(0);
    let stderr = "";
    const finish = (result: { readonly line: string } | { readonly error: Error }): void => {
      if (settled) return;
      settled = true;
      void Effect.runPromise(Fiber.interrupt(timerFiber));
      child.stdout.off("data", onData);
      child.stderr.off("data", onStderr);
      child.off("error", onError);
      child.off("exit", onExit);
      if ("line" in result) resolve(result.line);
      else reject(result.error);
    };
    const onData = (chunk: Buffer): void => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > HEX_MAX_HANDSHAKE_BYTES) {
        finish({
          error: new DaemonError({
            status: 502,
            code: "HEX_INVALID_HANDSHAKE",
            message: "Hex startup handshake exceeded size limit",
          }),
        });
        return;
      }
      const nl = buf.indexOf(0x0a);
      if (nl >= 0) {
        finish({ line: buf.subarray(0, nl).toString("utf8") });
      }
    };
    const onStderr = (chunk: Buffer): void => {
      stderr = `${stderr}${chunk.toString("utf8")}`.slice(-4096);
    };
    const onError = (err: Error): void => {
      finish({
        error: new DaemonError({
          status: 503,
          code: "HEX_UNAVAILABLE",
          message: `Failed to start Hex helper: ${err.message}`,
        }),
      });
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      finish({
        error: new DaemonError({
          status: 503,
          code: "HEX_EXITED",
          message: `Hex helper exited before ready (${String(code ?? signal ?? "unknown")})${stderr.trim() ? `: ${stderr.trim()}` : ""}`,
        }),
      });
    };
    const timerFiber = Effect.runFork(
      Effect.sleep(Duration.millis(timeoutMs)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            finish({
              error: new DaemonError({
                status: 504,
                code: "HEX_STARTUP_TIMEOUT",
                message: `Hex embedded helper did not become ready within ${String(timeoutMs)}ms`,
              }),
            });
          }),
        ),
      ),
    );
    child.stdout.on("data", onData);
    child.stderr.on("data", onStderr);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

export class HexEmbeddedAdapter {
  private readonly options: HexAdapterOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private endpoint: HexEmbeddedEndpoint | null = null;
  private starting: Promise<HexEmbeddedEndpoint> | null = null;

  constructor(options: HexAdapterOptions = {}) {
    this.options = options;
  }

  getBinaryPath(): string | null {
    if (this.options.binaryPath !== undefined) return this.options.binaryPath;
    return detectHexBinary(this.options.env ?? process.env);
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null && this.endpoint !== null;
  }

  private async ensureStarted(): Promise<HexEmbeddedEndpoint> {
    if (this.isRunning() && this.endpoint !== null) {
      return this.endpoint;
    }
    if (this.starting !== null) {
      return this.starting;
    }
    const bin = this.getBinaryPath();
    if (!bin) {
      throw new DaemonError({
        status: 503,
        code: "HEX_UNAVAILABLE",
        message: "Hex local voice engine binary is not installed",
      });
    }

    this.starting = (async () => {
      const args = this.options.args ?? ["service", "--embedded"];
      const child = spawn(bin, [...args], {
        env: this.options.env ?? process.env,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.child = child;
      try {
        const line = await readHexHandshakeLine(child, this.options.startupTimeoutMs ?? HEX_DEFAULT_STARTUP_TIMEOUT_MS);
        const endpoint = decodeHexEmbeddedHandshake(line, child.pid);
        child.stdout.resume();
        child.stderr.resume();
        child.once("exit", () => {
          if (this.child === child) {
            this.child = null;
            this.endpoint = null;
          }
        });
        this.endpoint = endpoint;
        return endpoint;
      } catch (error) {
        await this.stopChild(child);
        if (this.child === child) {
          this.child = null;
          this.endpoint = null;
        }
        throw error;
      } finally {
        this.starting = null;
      }
    })();

    return this.starting;
  }

  async transcribeWav(input: {
    readonly audio: Buffer;
    readonly model?: string;
    readonly language?: string;
    readonly contentType?: string;
    readonly process?: "global" | boolean;
  }): Promise<HexTranscriptionOutput> {
    if (!Buffer.isBuffer(input.audio) || input.audio.length === 0) {
      throw new DaemonError({
        status: 400,
        code: "EMPTY_AUDIO",
        message: "Audio payload must not be empty",
      });
    }
    const endpoint = await this.ensureStarted();
    const query = new URLSearchParams({ model: input.model?.trim() || DEFAULT_HEX_MODEL });
    if (input.language && input.language.trim().length > 0) {
      query.set("language", input.language.trim());
    }
    if (input.process === true || input.process === "global") {
      query.set("process", "global");
    }
    const fetchFn = this.options.fetchImpl ?? globalThis.fetch;
    const startedAt = Date.now();
    let res: Response;
    try {
      res = await fetchFn(`${endpoint.url}/transcriptions?${query.toString()}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${endpoint.token}`,
          "content-type": input.contentType ?? "audio/wav",
        },
        body: new Uint8Array(input.audio),
        signal: AbortSignal.timeout(VOICE_TRANSCRIBE_TIMEOUT_MS),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new DaemonError({
        status: 503,
        code: "HEX_REQUEST_FAILED",
        message: `Hex embedded transcription failed: ${detail}`,
      });
    }
    if (!res.ok) {
      const detail = await readErrorSnippet(res);
      throw new DaemonError({
        status: res.status >= 400 && res.status < 500 ? res.status : 502,
        code: "HEX_STT_ERROR",
        message: `Hex transcription failed (${String(res.status)}): ${detail}`,
      });
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      throw new DaemonError({
        status: 502,
        code: "HEX_INVALID_RESPONSE",
        message: "Hex returned malformed JSON",
      });
    }
    if (!isPlainRecord(parsed) || typeof parsed.transcript !== "string") {
      throw new DaemonError({
        status: 502,
        code: "HEX_INVALID_RESPONSE",
        message: "Hex transcription response missing transcript field",
      });
    }
    const durationMs =
      typeof parsed.durationMs === "number" && Number.isFinite(parsed.durationMs) && parsed.durationMs >= 0
        ? Math.round(parsed.durationMs)
        : Math.max(0, Date.now() - startedAt);
    const processed =
      typeof parsed.processed === "string" && parsed.processed.trim().length > 0
        ? scrubSecrets(parsed.processed).trim()
        : undefined;
    return {
      transcript: parsed.transcript,
      ...(processed !== undefined ? { processed } : {}),
      durationMs,
    };
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.endpoint = null;
    if (child) {
      await this.stopChild(child);
    }
  }

  private async stopChild(child: ChildProcessWithoutNullStreams): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      child.stdin.end();
    } catch {
      void 0;
    }
    if (await waitForChildExit(child, this.options.shutdownTimeoutMs ?? HEX_DEFAULT_SHUTDOWN_TIMEOUT_MS)) {
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      return;
    }
    if (await waitForChildExit(child, 1000)) return;
    try {
      child.kill("SIGKILL");
    } catch {
      return;
    }
    await waitForChildExit(child, 1000);
  }
}
