// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { scrubSecrets } from "@vibemux/core";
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
