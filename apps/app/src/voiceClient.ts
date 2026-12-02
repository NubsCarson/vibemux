// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { filterCleanAnsiLines, parseAnsiLines } from "./ansi.ts";
import {
  type VoiceSessionStatus,
  type VoiceSpeakOutcome,
  type VoiceSpeakRequest,
  type VoiceTranscribeOutcome,
} from "./types.ts";

export const VOICE_LEVEL_BAR_COUNT = 16;
export const IDLE_VOICE_LEVELS: readonly number[] = Array.from({ length: VOICE_LEVEL_BAR_COUNT }, () => 0);
export const MAX_SPOKEN_REPLY_CHARS = 360;

const MAX_CAPTURE_SECONDS = 90;
const MIN_CAPTURE_SECONDS = 0.05;
const OVERLAP_WINDOW_CHARS = 128;

interface WindowWithWebkitAudio extends Window {
  readonly webkitAudioContext?: typeof AudioContext;
}

export interface VoiceControllerSnapshot {
  readonly status: VoiceSessionStatus;
  readonly levels: readonly number[];
  readonly error: string | null;
  readonly transcript: string;
  readonly engineMeta: string;
}

export interface VoiceSessionControllerOptions {
  readonly transcribe: (audioWav: Uint8Array) => Promise<VoiceTranscribeOutcome>;
  readonly speak: (request: VoiceSpeakRequest) => Promise<VoiceSpeakOutcome>;
  readonly onStateChange?: (snapshot: VoiceControllerSnapshot) => void;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function clampUnitSample(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value > 1) return 1;
  if (value < -1) return -1;
  return value;
}

function resampleMonoFloat32(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number,
): Float32Array {
  if (samples.length === 0 || inputSampleRate === targetSampleRate) {
    return samples;
  }
  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(outputLength);

  if (ratio > 1) {
    for (let outIdx = 0; outIdx < outputLength; outIdx += 1) {
      const start = Math.floor(outIdx * ratio);
      const rawEnd = Math.floor((outIdx + 1) * ratio);
      const end = Math.min(samples.length, Math.max(start + 1, rawEnd));
      let sum = 0;
      let count = 0;
      for (let i = start; i < end; i += 1) {
        sum += clampUnitSample(samples[i] ?? 0);
        count += 1;
      }
      result[outIdx] = count > 0 ? sum / count : 0;
    }
    return result;
  }

  for (let outIdx = 0; outIdx < outputLength; outIdx += 1) {
    const srcPos = outIdx * ratio;
    const left = Math.min(samples.length - 1, Math.floor(srcPos));
    const right = Math.min(samples.length - 1, left + 1);
    const frac = srcPos - left;
    const a = clampUnitSample(samples[left] ?? 0);
    const b = clampUnitSample(samples[right] ?? 0);
    result[outIdx] = a + (b - a) * frac;
  }
  return result;
}

export function encodePcm16Wav(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000,
): Uint8Array {
  const safeInputRate =
    Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? Math.round(inputSampleRate) : 16000;
  const safeTargetRate =
    Number.isFinite(targetSampleRate) && targetSampleRate > 0 ? Math.round(targetSampleRate) : 16000;
  const resampled = resampleMonoFloat32(samples, safeInputRate, safeTargetRate);
  const numChannels = 1;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = safeTargetRate * blockAlign;
  const dataSize = resampled.length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeTargetRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i += 1) {
    const sample = clampUnitSample(resampled[i] ?? 0);
    const pcm = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    view.setInt16(offset, Math.max(-32768, Math.min(32767, pcm)), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function sliceTerminalDelta(before: string, after: string): string {
  if (!before) return after;
  if (after.startsWith(before)) {
    return after.slice(before.length);
  }
  const anchorLength = Math.min(before.length, OVERLAP_WINDOW_CHARS);
  if (anchorLength >= 16) {
    const anchor = before.slice(before.length - anchorLength);
    const foundAt = after.lastIndexOf(anchor);
    if (foundAt >= 0) {
      return after.slice(foundAt + anchor.length);
    }
  }
  return after;
}

const DIFF_OR_TRACE_LINE_RE =
  /^(?:diff --git\s|index [0-9a-f]+\.\.[0-9a-f]+|--- a\/|\+\+\+ b\/|@@\s[-+0-9,\s]+@@|at\s+\S+\s+\([^)]+:\d+:\d+\)$|[+-]{3,}\s*$|[│┌┐└┘├┤┬┴┼╭╮╰╯─━═]+$)/;

function cleanSpokenLine(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+•]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function stripRawToSpokenProse(raw: string): string {
  const parsed = filterCleanAnsiLines(parseAnsiLines(raw));
  const kept: string[] = [];
  let inCodeFence = false;

  for (const line of parsed) {
    let plain = "";
    for (const seg of line.segments) {
      plain += seg.text;
    }
    const trimmed = plain.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence || trimmed.length === 0) continue;
    if (DIFF_OR_TRACE_LINE_RE.test(trimmed)) continue;
    const cleaned = cleanSpokenLine(trimmed);
    if (cleaned.length > 0) {
      kept.push(cleaned);
    }
  }

  return kept.join(" ").replace(/\s+/g, " ").trim();
}

function capSpokenText(text: string, maxChars = MAX_SPOKEN_REPLY_CHARS): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const slice = trimmed.slice(0, Math.max(1, maxChars - 1));
  const sentenceEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (sentenceEnd >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }
  const wordEnd = slice.lastIndexOf(" ");
  if (wordEnd >= Math.floor(maxChars * 0.6)) {
    return `${slice.slice(0, wordEnd).trimEnd()}…`;
  }
  return `${slice.trimEnd()}…`;
}

export function extractSpokenReply(before: string, after: string, oscMessage: string): string {
  const delta = sliceTerminalDelta(before, after);
  const fromDelta = stripRawToSpokenProse(delta);
  if (fromDelta.length > 0) {
    return capSpokenText(fromDelta, MAX_SPOKEN_REPLY_CHARS);
  }
  const fromOsc = stripRawToSpokenProse(oscMessage);
  return capSpokenText(fromOsc, MAX_SPOKEN_REPLY_CHARS);
}

function mergeFloat32Chunks(chunks: readonly Float32Array[], totalLength: number): Float32Array {
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function formatEngineMeta(engine: string | undefined, latencyMs: number | undefined): string {
  const parts: string[] = [];
  if (engine && engine.trim().length > 0) parts.push(engine.trim());
  if (typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs >= 0) {
    parts.push(`${Math.round(latencyMs)}ms`);
  }
  return parts.join(" · ");
}

function describeMicError(error: unknown): string {
  if (error instanceof DOMException || error instanceof Error) {
    if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") {
      return "Microphone permission denied — allow mic access in browser settings and try again.";
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      return "No microphone found — connect an audio input device and retry.";
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      return "Microphone is busy in another application — release it and retry.";
    }
    if (error.message.trim().length > 0) {
      return `Microphone error: ${error.message.trim()}`;
    }
  }
  return "Unable to access microphone — check browser audio permissions.";
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  if (typeof window.AudioContext === "function") return window.AudioContext;
  const webkit = (window as WindowWithWebkitAudio).webkitAudioContext;
  return typeof webkit === "function" ? webkit : null;
}

function computeBarLevels(
  analyser: AnalyserNode,
  freqData: Uint8Array<ArrayBuffer>,
  timeData: Float32Array<ArrayBuffer>,
): readonly number[] {
  analyser.getByteFrequencyData(freqData);
  analyser.getFloatTimeDomainData(timeData);

  let energySum = 0;
  for (let i = 0; i < timeData.length; i += 1) {
    const sample = timeData[i] ?? 0;
    energySum += sample * sample;
  }
  const rms = Math.min(1, Math.sqrt(energySum / Math.max(1, timeData.length)) * 3.2);
  const usableBins = Math.min(freqData.length, 64);
  const binStep = Math.max(1, Math.floor((usableBins - 1) / VOICE_LEVEL_BAR_COUNT));

  const levels: number[] = [];
  for (let bar = 0; bar < VOICE_LEVEL_BAR_COUNT; bar += 1) {
    const start = 1 + bar * binStep;
    const end = Math.min(freqData.length, start + binStep);
    let bandEnergy = 0;
    let count = 0;
    for (let idx = start; idx < end; idx += 1) {
      const normalized = (freqData[idx] ?? 0) / 255;
      bandEnergy += normalized * normalized;
      count += 1;
    }
    const bandRms = count > 0 ? Math.sqrt(bandEnergy / count) : 0;
    const blended = Math.min(1, Math.max(0.08, bandRms * 0.72 + rms * 0.45));
    levels.push(Number(blended.toFixed(3)));
  }
  return levels;
}

function computeFallbackSpeakingLevels(timeSec: number): readonly number[] {
  const phase = timeSec * 6.5;
  const levels: number[] = [];
  for (let i = 0; i < VOICE_LEVEL_BAR_COUNT; i += 1) {
    const centerBias = 1 - Math.abs(i - (VOICE_LEVEL_BAR_COUNT - 1) / 2) / (VOICE_LEVEL_BAR_COUNT * 0.65);
    const wave = 0.5 + 0.5 * Math.sin(phase + i * 0.55) * Math.cos(phase * 0.47 - i * 0.25);
    const level = Math.min(1, Math.max(0.14, (0.26 + wave * 0.62) * Math.max(0.45, centerBias)));
    levels.push(Number(level.toFixed(3)));
  }
  return levels;
}

function computeWavPlaybackLevels(audioBytes: Uint8Array, currentTimeSec: number): readonly number[] {
  if (
    audioBytes.byteLength <= 44 ||
    readAscii(audioBytes, 0, 4) !== "RIFF" ||
    readAscii(audioBytes, 8, 4) !== "WAVE"
  ) {
    return computeFallbackSpeakingLevels(currentTimeSec);
  }
  const view = new DataView(audioBytes.buffer, audioBytes.byteOffset, audioBytes.byteLength);
  const bitsPerSample = view.getUint16(34, true);
  const sampleRate = view.getUint32(24, true);
  if (bitsPerSample !== 16 || sampleRate <= 0) {
    return computeFallbackSpeakingLevels(currentTimeSec);
  }
  const totalSamples = Math.floor((audioBytes.byteLength - 44) / 2);
  if (totalSamples < VOICE_LEVEL_BAR_COUNT) {
    return computeFallbackSpeakingLevels(currentTimeSec);
  }
  const windowSamples = Math.min(totalSamples, 2048);
  const centerSample = Math.floor(Math.max(0, currentTimeSec) * sampleRate);
  const startSample = Math.max(0, Math.min(totalSamples - windowSamples, centerSample));
  const perBar = Math.max(1, Math.floor(windowSamples / VOICE_LEVEL_BAR_COUNT));
  const levels: number[] = [];

  for (let bar = 0; bar < VOICE_LEVEL_BAR_COUNT; bar += 1) {
    const segStart = startSample + bar * perBar;
    const segEnd = Math.min(totalSamples, segStart + perBar);
    let sumSq = 0;
    let count = 0;
    for (let s = segStart; s < segEnd; s += 1) {
      const normalized = view.getInt16(44 + s * 2, true) / 32768;
      sumSq += normalized * normalized;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    const level = Math.min(1, Math.max(0.14, rms * 3.4));
    levels.push(Number(level.toFixed(3)));
  }
  return levels;
}

export class VoiceSessionController {
  private readonly options: VoiceSessionControllerOptions;
  private readonly listeners = new Set<(snapshot: VoiceControllerSnapshot) => void>();
  private snapshot: VoiceControllerSnapshot = {
    status: "idle",
    levels: IDLE_VOICE_LEVELS,
    error: null,
    transcript: "",
    engineMeta: "",
  };
  private operationId = 0;
  private mediaStream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGainNode: GainNode | null = null;
  private captureChunks: Float32Array[] = [];
  private capturedSamples = 0;
  private captureSampleRate = 16000;
  private playbackAudio: HTMLAudioElement | null = null;
  private playbackUrl: string | null = null;

  constructor(options: VoiceSessionControllerOptions) {
    this.options = options;
  }

  subscribe(listener: (snapshot: VoiceControllerSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): VoiceControllerSnapshot {
    return this.snapshot;
  }

  private update(patch: Partial<VoiceControllerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.options.onStateChange?.(this.snapshot);
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }

  private releaseCaptureResources(): void {
    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      this.processorNode.disconnect();
      this.processorNode = null;
    }
    if (this.muteGainNode) {
      this.muteGainNode.disconnect();
      this.muteGainNode = null;
    }
    if (this.analyserNode) {
      this.analyserNode.disconnect();
      this.analyserNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      if (ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
    }
  }

  private releasePlaybackResources(): void {
    if (this.playbackAudio) {
      const audio = this.playbackAudio;
      this.playbackAudio = null;
      audio.onplaying = null;
      audio.ontimeupdate = null;
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
    }
    if (this.playbackUrl) {
      URL.revokeObjectURL(this.playbackUrl);
      this.playbackUrl = null;
    }
  }

  async startListening(): Promise<boolean> {
    this.operationId += 1;
    const op = this.operationId;
    this.releasePlaybackResources();
    this.releaseCaptureResources();
    this.captureChunks = [];
    this.capturedSamples = 0;

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: "Microphone capture requires localhost or HTTPS in a supported browser.",
      });
      return false;
    }

    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: "Web Audio API is unavailable in this browser.",
      });
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (op !== this.operationId) {
        for (const track of stream.getTracks()) track.stop();
        return false;
      }

      const context = new AudioCtx();
      if (context.state === "suspended") {
        await context.resume();
      }
      if (op !== this.operationId) {
        for (const track of stream.getTracks()) track.stop();
        void context.close().catch(() => {});
        return false;
      }

      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const sampleRate = context.sampleRate || 16000;
      const maxSamples = Math.round(sampleRate * MAX_CAPTURE_SECONDS);
      this.captureSampleRate = sampleRate;
      this.mediaStream = stream;
      this.audioContext = context;
      this.sourceNode = source;
      this.analyserNode = analyser;

      const freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      const timeData = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

      if (typeof context.createScriptProcessor === "function") {
        const processor = context.createScriptProcessor(2048, 1, 1);
        const muteGain = context.createGain();
        muteGain.gain.value = 0;
        processor.onaudioprocess = (event) => {
          if (op !== this.operationId) return;
          if (this.capturedSamples < maxSamples) {
            const channel = event.inputBuffer.getChannelData(0);
            const remaining = maxSamples - this.capturedSamples;
            const sliceLen = Math.min(channel.length, remaining);
            if (sliceLen > 0) {
              const copy = new Float32Array(sliceLen);
              copy.set(channel.subarray(0, sliceLen));
              this.captureChunks.push(copy);
              this.capturedSamples += sliceLen;
            }
          }
          if (this.analyserNode) {
            this.update({ levels: computeBarLevels(this.analyserNode, freqData, timeData) });
          }
        };
        source.connect(processor);
        processor.connect(muteGain);
        muteGain.connect(context.destination);
        this.processorNode = processor;
        this.muteGainNode = muteGain;
      }

      this.update({
        status: "listening",
        error: null,
        levels: computeBarLevels(analyser, freqData, timeData),
      });
      return true;
    } catch (error) {
      if (op !== this.operationId) return false;
      this.releaseCaptureResources();
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: describeMicError(error),
      });
      return false;
    }
  }

  async stopAndTranscribe(): Promise<VoiceTranscribeOutcome | null> {
    if (this.snapshot.status !== "listening") return null;
    this.operationId += 1;
    const op = this.operationId;
    const chunks = this.captureChunks;
    const totalSamples = this.capturedSamples;
    const sampleRate = this.captureSampleRate;
    this.captureChunks = [];
    this.capturedSamples = 0;
    this.releaseCaptureResources();

    const minSamples = Math.max(1, Math.round(sampleRate * MIN_CAPTURE_SECONDS));
    if (totalSamples < minSamples) {
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: "No microphone audio captured — speak clearly and try again.",
      });
      return null;
    }

    const merged = mergeFloat32Chunks(chunks, totalSamples);
    const wavBytes = encodePcm16Wav(merged, sampleRate, 16000);

    this.update({
      status: "transcribing",
      levels: IDLE_VOICE_LEVELS,
      error: null,
    });

    const outcome = await this.options.transcribe(wavBytes);
    if (op !== this.operationId) return null;

    if (!outcome.ok) {
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: outcome.error,
      });
      return outcome;
    }

    const transcript = outcome.text.trim();
    this.update({
      status: "idle",
      levels: IDLE_VOICE_LEVELS,
      error: transcript.length === 0 ? "No speech detected — try speaking closer to the mic." : null,
      transcript,
      engineMeta: formatEngineMeta(outcome.engine, outcome.latencyMs),
    });
    return { ...outcome, text: transcript };
  }

  async speak(request: VoiceSpeakRequest): Promise<boolean> {
    const cleanText = request.text.trim();
    if (!cleanText) return false;

    this.operationId += 1;
    const op = this.operationId;
    this.releaseCaptureResources();
    this.releasePlaybackResources();

    this.update({
      status: "speaking",
      levels: IDLE_VOICE_LEVELS,
      error: null,
    });

    const outcome = await this.options.speak({ ...request, text: cleanText });
    if (op !== this.operationId) return false;

    if (!outcome.ok) {
      this.update({
        status: "error",
        levels: IDLE_VOICE_LEVELS,
        error: outcome.error,
      });
      return false;
    }

    const engineMeta = formatEngineMeta(outcome.engine, outcome.latencyMs);
    if (typeof Audio === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      this.update({
        status: "idle",
        levels: IDLE_VOICE_LEVELS,
        error: null,
        engineMeta,
      });
      return true;
    }

    const wavCopy = new Uint8Array(outcome.audio.byteLength);
    wavCopy.set(outcome.audio);
    const blob = new Blob([wavCopy], { type: outcome.contentType || "audio/wav" });
    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    this.playbackAudio = audio;
    this.playbackUrl = objectUrl;

    const finishPlayback = (playbackError?: string) => {
      if (op !== this.operationId) return;
      this.releasePlaybackResources();
      this.update({
        status: playbackError ? "error" : "idle",
        levels: IDLE_VOICE_LEVELS,
        error: playbackError ?? null,
        engineMeta,
      });
    };

    audio.onplaying = () => {
      if (op !== this.operationId) return;
      this.update({ levels: computeWavPlaybackLevels(wavCopy, audio.currentTime) });
    };
    audio.ontimeupdate = () => {
      if (op !== this.operationId || !this.playbackAudio) return;
      this.update({ levels: computeWavPlaybackLevels(wavCopy, audio.currentTime) });
    };
    audio.onended = () => {
      finishPlayback();
    };
    audio.onerror = () => {
      finishPlayback("Audio playback failed for synthesized speech.");
    };

    this.update({ engineMeta, levels: computeWavPlaybackLevels(wavCopy, 0) });

    try {
      await audio.play();
      if (op !== this.operationId) {
        this.releasePlaybackResources();
        return false;
      }
      return true;
    } catch (error) {
      if (op !== this.operationId) return false;
      const isAutoplay =
        (error instanceof DOMException || error instanceof Error) && error.name === "NotAllowedError";
      this.releasePlaybackResources();
      this.update({
        status: isAutoplay ? "error" : "idle",
        levels: IDLE_VOICE_LEVELS,
        error: isAutoplay ? "Audio playback blocked by browser — click Test Voice to enable sound." : null,
        engineMeta,
      });
      return !isAutoplay;
    }
  }

  cancel(): void {
    this.operationId += 1;
    this.captureChunks = [];
    this.capturedSamples = 0;
    this.releaseCaptureResources();
    this.releasePlaybackResources();
    this.update({
      status: "idle",
      levels: IDLE_VOICE_LEVELS,
      error: null,
    });
  }

  dispose(): void {
    this.operationId += 1;
    this.captureChunks = [];
    this.capturedSamples = 0;
    this.releaseCaptureResources();
    this.releasePlaybackResources();
    this.listeners.clear();
  }
}
