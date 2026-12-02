import fs from "node:fs";
import path from "node:path";
import {
  MAX_VOICE_AUDIO_BYTES,
  type VoiceHealthResponse,
  type VoiceOption,
  type VoiceTranscribeResult,
} from "@vibemux/daemon";
import {
  DaemonHttpError,
  buildAuthHeaders,
  daemonErrorResult,
  daemonRequest,
  lstatIfPresent,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

const VOICE_REQUEST_TIMEOUT_MS = 30_000;

const AUDIO_EXTENSION_MIMES: Readonly<Record<string, string>> = {
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm",
  ".pcm": "audio/pcm",
  ".raw": "audio/pcm",
};

interface VoiceListResponse {
  readonly ok: boolean;
  readonly voices: readonly VoiceOption[];
  readonly available: boolean;
  readonly blueboxUrl: string;
  readonly error?: string;
}

interface VoiceSpeakJsonResponse {
  readonly ok: boolean;
  readonly audioBase64: string;
  readonly mimeType: string;
  readonly engine: string;
  readonly voiceId: string;
  readonly latencyMs: number;
  readonly text: string;
}

function inferAudioMimeType(filePath: string): string {
  return AUDIO_EXTENSION_MIMES[path.extname(filePath).toLowerCase()] ?? "audio/wav";
}

function readRegularAudioFile(filePath: string): Buffer {
  const stat = lstatIfPresent(filePath);
  if (!stat) {
    throw new Error(`Audio file not found: ${filePath}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing non-regular or symlink audio file: ${filePath}`);
  }
  if (stat.size === 0) {
    throw new Error(`Audio file is empty: ${filePath}`);
  }
  if (stat.size > MAX_VOICE_AUDIO_BYTES) {
    throw new Error(`Audio file exceeds ${String(MAX_VOICE_AUDIO_BYTES)} bytes (${String(stat.size)} bytes).`);
  }
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(filePath, flags);
  try {
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new Error(`Refusing non-regular audio file: ${filePath}`);
    }
    if (fdStat.size === 0) {
      throw new Error(`Audio file is empty: ${filePath}`);
    }
    if (fdStat.size > MAX_VOICE_AUDIO_BYTES) {
      throw new Error(`Audio file exceeds ${String(MAX_VOICE_AUDIO_BYTES)} bytes (${String(fdStat.size)} bytes).`);
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function assertWritableRegularOutputPath(outPath: string): void {
  const existing = lstatIfPresent(outPath);
  if (existing) {
    if (existing.isSymbolicLink()) {
      throw new Error(`Refusing to overwrite symlink output path: ${outPath}`);
    }
    if (existing.isDirectory()) {
      throw new Error(`Output path is a directory: ${outPath}`);
    }
  }
}

function writeRegularOutputFile(outPath: string, bytes: Buffer): void {
  assertWritableRegularOutputPath(outPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_TRUNC |
    (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(outPath, flags, 0o644);
  try {
    fs.writeFileSync(fd, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

function parseOptionalSpeed(
  raw: string | undefined,
): { readonly ok: true; readonly value?: number } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true };
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(parsed) || parsed < 0.5 || parsed > 2.0) {
    return { ok: false, message: `Flag --speed must be a number between 0.5 and 2.0, got "${raw}".` };
  }
  return { ok: true, value: parsed };
}

async function parseErrorResponse(res: Response, method: string, apiPath: string): Promise<DaemonHttpError> {
  const text = await res.text();
  let parsed: unknown;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { error: text.trim() };
    }
  }
  const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  const message =
    typeof record.error === "string" && record.error.trim().length > 0
      ? record.error
      : `Daemon request ${method} ${apiPath} failed with HTTP ${String(res.status)}`;
  const code = typeof record.code === "string" && record.code.length > 0 ? record.code : `HTTP_${String(res.status)}`;
  return new DaemonHttpError(res.status, code, message, parsed);
}

async function fetchBinarySpeak(options: {
  readonly baseUrl: string;
  readonly token?: string;
  readonly dataDir?: string;
  readonly text: string;
  readonly voiceId?: string;
  readonly modelId?: string;
  readonly speed?: number;
}): Promise<{
  readonly audio: Buffer;
  readonly mimeType: string;
  readonly engine: string;
  readonly voiceId: string;
  readonly latencyMs: number;
}> {
  const apiPath = "/api/voice/speak";
  const url = `${options.baseUrl}${apiPath}`;
  const headers: Record<string, string> = {
    accept: "audio/wav",
    "content-type": "application/json",
    ...buildAuthHeaders(options.token, { baseUrl: options.baseUrl, dataDir: options.dataDir }),
  };
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: options.text,
        ...(options.voiceId !== undefined ? { voiceId: options.voiceId } : {}),
        ...(options.modelId !== undefined ? { modelId: options.modelId } : {}),
        ...(options.speed !== undefined ? { speed: options.speed } : {}),
      }),
      signal: AbortSignal.timeout(VOICE_REQUEST_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonHttpError(
      0,
      "DAEMON_UNREACHABLE",
      `Cannot reach vibemux daemon at ${options.baseUrl} (${detail}). Start it with "vibemux daemon start".`,
    );
  }
  if (!response.ok) {
    throw await parseErrorResponse(response, "POST", apiPath);
  }
  const audio = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/wav";
  const engine = response.headers.get("x-vibemux-voice-engine")?.trim() || options.modelId || "paradee-8m";
  const voiceId = response.headers.get("x-vibemux-voice-id")?.trim() || options.voiceId || "af_heart";
  const rawLatency = Number(response.headers.get("x-vibemux-voice-latency-ms") ?? "");
  const latencyMs = Number.isFinite(rawLatency) && rawLatency >= 0 ? rawLatency : 0;
  return { audio, mimeType, engine, voiceId, latencyMs };
}

async function fetchBinaryTranscribe(options: {
  readonly baseUrl: string;
  readonly token?: string;
  readonly dataDir?: string;
  readonly audio: Buffer;
  readonly mimeType: string;
  readonly model?: string;
  readonly language?: string;
}): Promise<VoiceTranscribeResult> {
  const params = new URLSearchParams();
  if (options.model) params.set("model", options.model);
  if (options.language) params.set("language", options.language);
  const query = params.toString();
  const apiPath = `/api/voice/transcribe${query.length > 0 ? `?${query}` : ""}`;
  const url = `${options.baseUrl}${apiPath}`;
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": options.mimeType,
    ...buildAuthHeaders(options.token, { baseUrl: options.baseUrl, dataDir: options.dataDir }),
  };
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: new Uint8Array(options.audio),
      signal: AbortSignal.timeout(VOICE_REQUEST_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonHttpError(
      0,
      "DAEMON_UNREACHABLE",
      `Cannot reach vibemux daemon at ${options.baseUrl} (${detail}). Start it with "vibemux daemon start".`,
    );
  }
  if (!response.ok) {
    throw await parseErrorResponse(response, "POST", apiPath);
  }
  const text = await response.text();
  try {
    return JSON.parse(text) as VoiceTranscribeResult;
  } catch {
    throw new DaemonHttpError(response.status, "INVALID_RESPONSE", "Daemon returned malformed JSON from /api/voice/transcribe");
  }
}

export const voiceCommand = defineCommand({
  name: "voice",
  summary: "Inspect local Bluebox voice relay, list voices, synthesize WAV speech, or transcribe audio",
  usage:
    'pnpm cli voice <status|voices|speak --text "..." [--voice af_heart] [--model paradee-8m|kokoro-82m] [--speed 1.0] [--out file.wav]|transcribe --file audio.wav [--model phonon-2] [--language en]> [--url <url>] [--token <tok>] [--data-dir <dir>] [--json]',
  flags: {
    text: { kind: "string", description: "Text to synthesize (for voice speak)" },
    voice: { kind: "string", description: "Bluebox voice ID (e.g. af_heart, am_michael)" },
    model: { kind: "string", description: "TTS model (paradee-8m, kokoro-82m) or STT model (phonon-2, parakeet-v3, faster-whisper)" },
    speed: { kind: "string", description: "Optional speech speed multiplier (0.5 to 2.0)" },
    out: { kind: "string", short: "o", description: "Output WAV file path (for voice speak)" },
    file: { kind: "string", short: "f", description: "Input audio file path (for voice transcribe)" },
    language: { kind: "string", description: "Optional ISO language hint (for voice transcribe)" },
    url: { kind: "string", description: "Vibemux daemon base URL override" },
    token: { kind: "string", description: "Bearer token override for daemon requests" },
    "data-dir": { kind: "string", description: "Vibemux data directory for loopback admin.token auto-discovery" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const sub = positionals[0] ?? "status";
    const dataDir = flags["data-dir"]?.trim() || undefined;
    const token = flags.token?.trim() || undefined;
    try {
      const baseUrl = flags.url ? resolveDaemonUrl({ url: flags.url }) : resolveDaemonUrl();

      if (sub === "status") {
        const res = await daemonRequest<VoiceHealthResponse>("GET", "/api/voice/health", {
          baseUrl,
          token,
          dataDir,
        });
        const lines = [
          `Bluebox voice relay: ${res.available ? "available" : "unavailable"} (${res.blueboxUrl})`,
          `Defaults: tts=${res.defaultTtsModel}  stt=${res.defaultSttModel}  voice=${res.defaultVoiceId}`,
          `Voices: ${String(res.voices.length)}`,
          ...(res.error ? [`Error: ${res.error}`] : []),
        ];
        return { ok: true, data: res, lines };
      }

      if (sub === "voices") {
        const res = await daemonRequest<VoiceListResponse>("GET", "/api/voice/voices", {
          baseUrl,
          token,
          dataDir,
        });
        const lines: string[] = [];
        if (!res.available) {
          lines.push(`Bluebox voice service unavailable (${res.blueboxUrl})${res.error ? `: ${res.error}` : ""}`);
        } else if (res.voices.length === 0) {
          lines.push(`No voices reported by Bluebox (${res.blueboxUrl}).`);
        } else {
          for (const voice of res.voices) {
            const lang = voice.language ?? "-";
            const eng = voice.engine ?? "-";
            const desc = voice.description ? `  ${voice.description}` : "";
            lines.push(`${voice.id}  ${voice.name}  [${lang}]  (${eng})${desc}`);
          }
        }
        return { ok: true, data: res, lines };
      }

      if (sub === "speak") {
        const text = (flags.text ?? positionals.slice(1).join(" ")).trim();
        if (text.length === 0) {
          return { ok: false, message: 'Usage: vibemux voice speak --text "..." [--voice af_heart] [--model paradee-8m] [--out file.wav]', exitCode: 2 };
        }
        const speedParsed = parseOptionalSpeed(flags.speed);
        if (!speedParsed.ok) {
          return { ok: false, message: speedParsed.message, exitCode: 2 };
        }
        const voiceId = flags.voice?.trim() || undefined;
        const modelId = flags.model?.trim() || undefined;

        if (flags.out && flags.out.trim().length > 0) {
          const outPath = path.resolve(ctx.cwd, flags.out.trim());
          assertWritableRegularOutputPath(outPath);
          const result = await fetchBinarySpeak({
            baseUrl,
            token,
            dataDir,
            text,
            voiceId,
            modelId,
            speed: speedParsed.value,
          });
          writeRegularOutputFile(outPath, result.audio);
          return {
            ok: true,
            data: {
              ok: true,
              outputPath: outPath,
              bytes: result.audio.length,
              mimeType: result.mimeType,
              engine: result.engine,
              voiceId: result.voiceId,
              latencyMs: result.latencyMs,
            },
            lines: [
              `Synthesized ${String(result.audio.length)} bytes (${result.engine}, voice=${result.voiceId}, ${String(result.latencyMs)}ms) -> ${outPath}`,
            ],
          };
        }

        const result = await daemonRequest<VoiceSpeakJsonResponse>("POST", "/api/voice/speak?format=json", {
          baseUrl,
          token,
          dataDir,
          body: {
            text,
            ...(voiceId !== undefined ? { voiceId } : {}),
            ...(modelId !== undefined ? { modelId } : {}),
            ...(speedParsed.value !== undefined ? { speed: speedParsed.value } : {}),
          },
        });
        const decodedBytes = Buffer.from(result.audioBase64, "base64").length;
        return {
          ok: true,
          data: {
            ...result,
            bytes: decodedBytes,
          },
          lines: [
            `Synthesized ${String(decodedBytes)} bytes (${result.engine}, voice=${result.voiceId}, ${String(result.latencyMs)}ms). Pass --out <file.wav> to save audio.`,
          ],
        };
      }

      if (sub === "transcribe") {
        const rawFile = (flags.file ?? positionals[1] ?? "").trim();
        if (rawFile.length === 0) {
          return { ok: false, message: "Usage: vibemux voice transcribe --file <audio.wav> [--model phonon-2] [--language en]", exitCode: 2 };
        }
        const filePath = path.resolve(ctx.cwd, rawFile);
        const audio = readRegularAudioFile(filePath);
        const mimeType = inferAudioMimeType(filePath);
        const model = flags.model?.trim() || undefined;
        const language = flags.language?.trim() || undefined;
        const result = await fetchBinaryTranscribe({
          baseUrl,
          token,
          dataDir,
          audio,
          mimeType,
          model,
          language,
        });
        const lines = [
          result.text.length > 0 ? result.text : "(empty transcript)",
          `engine=${result.engine ?? "-"}  language=${result.language ?? "-"}  latencyMs=${result.latencyMs !== undefined ? String(result.latencyMs) : "-"}`,
        ];
        return { ok: true, data: result, lines };
      }

      return {
        ok: false,
        message: `Unknown voice subcommand "${sub}". Use: status, voices, speak, transcribe.`,
        exitCode: 2,
      };
    } catch (error) {
      return daemonErrorResult(error);
    }
  },
});
