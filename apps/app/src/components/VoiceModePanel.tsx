// spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Alert, Button, cn, focusRing } from "@repo/ui";
import { type ConnectionPhase, type VoicePhase } from "../../gen/app.effect.vibe";
import { type VoiceHealthResponse, type VoiceOption } from "../types.ts";
import { VOICE_LEVEL_BAR_COUNT } from "../voiceClient.ts";
import { StatusDot, type StatusDotProps } from "./StatusPrimitives.tsx";

export interface VoiceModePanelProps {
  readonly connection: ConnectionPhase;
  readonly voicePhase: VoicePhase;
  readonly handsFree: boolean;
  readonly interrupted: boolean;
  readonly health: VoiceHealthResponse | null;
  readonly healthLoading: boolean;
  readonly error: string | null;
  readonly transcript: string;
  readonly engineMeta: string;
  readonly levels: readonly number[];
  readonly selectedVoiceId: string;
  readonly selectedTtsModel: string;
  readonly autoSend: boolean;
  readonly autoSpeakReplies: boolean;
  readonly onStartListening: () => void;
  readonly onSubmitTurn: () => void;
  readonly onBargeIn: () => void;
  readonly onStopVoice: () => void;
  readonly onToggleHandsFree: () => void;
  readonly onTestVoice: () => void;
  readonly onRetryHealth: () => void;
  readonly onSelectVoiceId: (voiceId: string) => void;
  readonly onSelectTtsModel: (modelId: string) => void;
  readonly onToggleAutoSend: () => void;
  readonly onToggleAutoSpeakReplies: () => void;
  readonly onClose: () => void;
}

interface StatusBadgeMeta {
  readonly label: string;
  readonly tone: StatusDotProps["tone"];
  readonly pulse: boolean;
  readonly pillClass: string;
}

const MODEL_CHOICES: readonly { readonly id: string; readonly label: string }[] = [
  { id: "paradee-8m", label: "Paradee-8M" },
  { id: "kokoro-82m", label: "Kokoro-82M" },
];

const BAR_SLOTS: readonly number[] = Array.from({ length: VOICE_LEVEL_BAR_COUNT }, (_, idx) => idx);

function resolveStatusMeta(
  voicePhase: VoicePhase,
  interrupted: boolean,
  error: string | null,
  health: VoiceHealthResponse | null,
  healthLoading: boolean,
): StatusBadgeMeta {
  switch (voicePhase) {
    case "VoiceLiveListening":
      return {
        label: interrupted ? "Interrupted · Listening…" : "Listening…",
        tone: "ok",
        pulse: true,
        pillClass: "border-foreground/10 bg-foreground/5 text-foreground",
      };
    case "VoiceLiveThinking":
      return {
        label: "Thinking…",
        tone: "muted",
        pulse: true,
        pillClass: "border-foreground/10 bg-foreground/5 text-foreground",
      };
    case "VoiceLiveSpeaking":
      return {
        label: "Speaking…",
        tone: "ok",
        pulse: true,
        pillClass: "border-foreground/10 bg-foreground/5 text-foreground",
      };
    case "VoiceDictating":
      return {
        label: "Dictating…",
        tone: "ok",
        pulse: true,
        pillClass: "border-foreground/10 bg-foreground/5 text-foreground",
      };
    case "VoiceIdle": {
      if (error) {
        return {
          label: "Attention",
          tone: "destructive",
          pulse: false,
          pillClass: "border-destructive/25 bg-destructive/10 text-destructive",
        };
      }
      if (healthLoading && !health) {
        return {
          label: "Connecting…",
          tone: "muted",
          pulse: true,
          pillClass: "border-foreground/10 bg-foreground/5 text-muted-foreground",
        };
      }
      if (health && !health.available) {
        return {
          label: "Offline",
          tone: "warn",
          pulse: false,
          pillClass: "border-warn/25 bg-warn/10 text-warn",
        };
      }
      return {
        label: "Ready",
        tone: "ok",
        pulse: false,
        pillClass: "border-foreground/10 bg-foreground/5 text-muted-foreground",
      };
    }
    default: {
      const exhaustive: never = voicePhase;
      return exhaustive;
    }
  }
}

function resolveMeterToneClass(voicePhase: VoicePhase, hasError: boolean): string {
  switch (voicePhase) {
    case "VoiceLiveListening":
    case "VoiceDictating":
    case "VoiceLiveSpeaking":
      return "text-foreground/80";
    case "VoiceLiveThinking":
      return "text-muted-foreground motion-safe:animate-pulse";
    case "VoiceIdle":
      return hasError ? "text-destructive/55" : "text-foreground/25";
    default: {
      const exhaustive: never = voicePhase;
      return exhaustive;
    }
  }
}

interface VoiceLevelMeterProps {
  readonly voicePhase: VoicePhase;
  readonly hasError: boolean;
  readonly levels: readonly number[];
}

function VoiceLevelMeter({ voicePhase, hasError, levels }: VoiceLevelMeterProps) {
  const toneClass = resolveMeterToneClass(voicePhase, hasError);
  return (
    <svg
      role="img"
      aria-label="Live voice audio level meter"
      width="94"
      height="24"
      viewBox="0 0 94 24"
      className={cn("h-6 w-24 shrink-0", toneClass)}
    >
      {BAR_SLOTS.map((barIdx) => {
        const raw = levels[barIdx] ?? 0;
        const clamped = Math.min(1, Math.max(0, raw));
        const barHeight =
          voicePhase === "VoiceLiveThinking"
            ? 8 + ((barIdx * 5) % 12)
            : Math.max(4, Math.round(clamped * 22));
        const y = (24 - barHeight) / 2;
        return (
          <rect
            key={barIdx}
            x={barIdx * 6}
            y={y}
            width="3.5"
            height={barHeight}
            rx="1.75"
            fill="currentColor"
          />
        );
      })}
    </svg>
  );
}

interface VoiceModeControlsRowProps {
  readonly canTest: boolean;
  readonly speaking: boolean;
  readonly voices: readonly VoiceOption[];
  readonly resolvedVoiceValue: string;
  readonly selectedTtsModel: string;
  readonly handsFree: boolean;
  readonly autoSend: boolean;
  readonly autoSpeakReplies: boolean;
  readonly onSelectVoiceId: (voiceId: string) => void;
  readonly onSelectTtsModel: (modelId: string) => void;
  readonly onToggleHandsFree: () => void;
  readonly onToggleAutoSend: () => void;
  readonly onToggleAutoSpeakReplies: () => void;
  readonly onTestVoice: () => void;
}

function VoiceModeControlsRow({
  canTest,
  speaking,
  voices,
  resolvedVoiceValue,
  selectedTtsModel,
  handsFree,
  autoSend,
  autoSpeakReplies,
  onSelectVoiceId,
  onSelectTtsModel,
  onToggleHandsFree,
  onToggleAutoSend,
  onToggleAutoSpeakReplies,
  onTestVoice,
}: VoiceModeControlsRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-foreground/8 pt-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative inline-flex min-w-0 shrink items-center">
          <select
            aria-label="Voice preset"
            value={resolvedVoiceValue}
            disabled={voices.length === 0}
            onChange={(event) => onSelectVoiceId(event.target.value)}
            className={cn(
              focusRing,
              "h-11 max-w-36 appearance-none truncate rounded-full border border-foreground/10 bg-foreground/5 py-0 pr-7 pl-3 font-mono text-xs leading-none text-foreground transition-colors hover:bg-foreground/8 disabled:opacity-50 sm:h-7 sm:max-w-44",
            )}
          >
            {voices.length > 0 ? (
              voices.map((voice) => (
                <option key={voice.id} value={voice.id}>
                  {voice.name}
                </option>
              ))
            ) : (
              <option value={resolvedVoiceValue}>{resolvedVoiceValue}</option>
            )}
          </select>
          <svg
            aria-hidden
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="pointer-events-none absolute right-2.5 size-3 text-muted-foreground"
          >
            <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
          </svg>
        </div>

        <div
          role="group"
          aria-label="TTS model"
          className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
        >
          {MODEL_CHOICES.map((choice) => {
            const active = selectedTtsModel === choice.id;
            return (
              <button
                key={choice.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectTtsModel(choice.id)}
                className={cn(
                  focusRing,
                  "min-h-9 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors sm:h-6 sm:min-h-0",
                  active ? "bg-card/90 text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {choice.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={handsFree}
          onClick={onToggleHandsFree}
          className={cn(
            focusRing,
            "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors sm:h-7",
            handsFree
              ? "border-foreground/15 bg-foreground/10 text-foreground"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors",
              handsFree ? "bg-foreground" : "bg-muted-foreground/45",
            )}
          />
          <span>Hands-Free</span>
        </button>

        <button
          type="button"
          aria-pressed={autoSend}
          onClick={onToggleAutoSend}
          className={cn(
            focusRing,
            "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors sm:h-7",
            autoSend
              ? "border-foreground/15 bg-foreground/10 text-foreground"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors",
              autoSend ? "bg-foreground" : "bg-muted-foreground/45",
            )}
          />
          <span>Auto-Send</span>
        </button>

        <button
          type="button"
          aria-pressed={autoSpeakReplies}
          onClick={onToggleAutoSpeakReplies}
          className={cn(
            focusRing,
            "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors sm:h-7",
            autoSpeakReplies
              ? "border-foreground/15 bg-foreground/10 text-foreground"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors",
              autoSpeakReplies ? "bg-foreground" : "bg-muted-foreground/45",
            )}
          />
          <span>Speak Replies</span>
        </button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canTest}
          loading={speaking}
          className="h-11 shrink-0 whitespace-nowrap rounded-full border-foreground/15 bg-card/50 px-3 text-xs sm:h-7"
          onClick={onTestVoice}
        >
          Test Voice
        </Button>
      </div>
    </div>
  );
}

export function VoiceModePanel({
  connection,
  voicePhase,
  handsFree,
  interrupted,
  health,
  healthLoading,
  error,
  transcript,
  engineMeta,
  levels,
  selectedVoiceId,
  selectedTtsModel,
  autoSend,
  autoSpeakReplies,
  onStartListening,
  onSubmitTurn,
  onBargeIn,
  onStopVoice,
  onToggleHandsFree,
  onTestVoice,
  onRetryHealth,
  onSelectVoiceId,
  onSelectTtsModel,
  onToggleAutoSend,
  onToggleAutoSpeakReplies,
  onClose,
}: VoiceModePanelProps) {
  const available = health?.available ?? false;
  const liveConnected = connection === "ConnLive";
  const voices = health?.voices ?? [];
  const statusMeta = resolveStatusMeta(voicePhase, interrupted, error, health, healthLoading);
  const offlineMessage =
    health && !health.available
      ? health.error || `Bluebox voice engine offline at ${health.blueboxUrl} — start Bluebox to enable neural voice.`
      : null;
  const activeAlertMessage = error ?? offlineMessage;
  const resolvedVoiceValue =
    selectedVoiceId && (voices.length === 0 || voices.some((v) => v.id === selectedVoiceId))
      ? selectedVoiceId
      : (voices[0]?.id ?? health?.defaultVoiceId ?? "af_heart");

  return (
    <section
      aria-label="Live Voice Mode"
      className="mb-2 flex flex-col gap-2.5 rounded-xl border border-foreground/10 bg-card/75 px-3.5 py-2.5 shadow-lg backdrop-blur-xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            role="status"
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
              statusMeta.pillClass,
            )}
          >
            <StatusDot
              tone={statusMeta.tone}
              label={`Voice status ${statusMeta.label}`}
              pulse={statusMeta.pulse}
            />
            <span>{statusMeta.label}</span>
          </span>

          <VoiceLevelMeter voicePhase={voicePhase} hasError={error !== null} levels={levels} />

          {engineMeta ? (
            <span className="hidden truncate font-mono text-xs text-muted-foreground md:inline">
              {engineMeta}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {voicePhase === "VoiceLiveSpeaking" ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7"
                onClick={onStopVoice}
              >
                Stop Audio
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!available || !liveConnected}
                className="h-11 shrink-0 whitespace-nowrap rounded-full px-3.5 text-xs shadow-sm sm:h-7"
                onClick={onBargeIn}
              >
                Interrupt
              </Button>
            </>
          ) : voicePhase === "VoiceLiveListening" ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7"
                onClick={onStopVoice}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-11 shrink-0 whitespace-nowrap rounded-full px-3 text-xs shadow-sm sm:h-7"
                onClick={onSubmitTurn}
              >
                {autoSend ? "Stop & Send" : "Stop"}
              </Button>
            </>
          ) : voicePhase === "VoiceLiveThinking" ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7"
                onClick={onStopVoice}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading
                className="h-11 shrink-0 whitespace-nowrap rounded-full px-3 text-xs sm:h-7"
              >
                Thinking…
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!available || !liveConnected || voicePhase !== "VoiceIdle"}
              className="h-11 shrink-0 whitespace-nowrap rounded-full px-3.5 text-xs shadow-sm sm:h-7"
              onClick={onStartListening}
            >
              Listen
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close voice mode"
            title="Close Live Voice Mode"
            className="h-11 min-w-11 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:size-7 sm:min-w-0 sm:p-0"
            onClick={onClose}
          >
            ×
          </Button>
        </div>
      </div>

      {activeAlertMessage ? (
        <Alert
          variant={error ? "destructive" : "warn"}
          className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1">{activeAlertMessage}</span>
          {!available ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={healthLoading}
              className="h-8 shrink-0 rounded-full px-2.5 text-xs sm:h-6"
              onClick={onRetryHealth}
            >
              Retry
            </Button>
          ) : null}
        </Alert>
      ) : null}

      {transcript ? (
        <p
          aria-live="polite"
          className="truncate rounded-lg border border-foreground/8 bg-foreground/5 px-2.5 py-1.5 font-mono text-xs text-foreground"
        >
          {transcript}
        </p>
      ) : null}

      <VoiceModeControlsRow
        canTest={available && liveConnected && voicePhase === "VoiceIdle"}
        speaking={voicePhase === "VoiceLiveSpeaking"}
        voices={voices}
        resolvedVoiceValue={resolvedVoiceValue}
        selectedTtsModel={selectedTtsModel}
        handsFree={handsFree}
        autoSend={autoSend}
        autoSpeakReplies={autoSpeakReplies}
        onSelectVoiceId={onSelectVoiceId}
        onSelectTtsModel={onSelectTtsModel}
        onToggleHandsFree={onToggleHandsFree}
        onToggleAutoSend={onToggleAutoSend}
        onToggleAutoSpeakReplies={onToggleAutoSpeakReplies}
        onTestVoice={onTestVoice}
      />
    </section>
  );
}
