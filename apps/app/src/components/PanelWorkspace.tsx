// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Alert, Button, EmptyState, Input, Spinner, Textarea, cn, focusRing } from "@repo/ui";
import { type ClipboardEvent, type DragEvent, Suspense, lazy, useRef, useState } from "react";
import { type AppState, type VoicePhase, isLiveVoice } from "../../gen/app.effect.vibe";
import {
  type ControlPlaneState,
  type ControlPlaneStore,
  resolveSessionTerminalOutput,
} from "../controlPlaneStore.ts";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  type AttachmentRecord,
  type ComposerRouteGroup,
  type ConnectedSnapshot,
  type QueuedPromptRecord,
  type SendMode,
  type SessionRecord,
  type TerminalViewMode,
  buildComposerRouteGroups,
  formatAttachmentBytes,
  formatAttachmentPromptLines,
  formatProjectLabel,
  normalizeOscState,
  resolveActiveSession,
} from "../types.ts";
import {
  HarnessTag,
  OfflinePanelState,
  OscStatusBadge,
  PanelLoadingFallback,
} from "./StatusPrimitives.tsx";
import { SpawnSubAgentDialog } from "./SpawnSubAgentDialog.tsx";
import { TerminalPane } from "./TerminalPane.tsx";
import { VoiceModePanel } from "./VoiceModePanel.tsx";

const LazyDiffCheckpointsDrawer = lazy(() =>
  import("./DiffCheckpointsDrawer.tsx").then((m) => ({ default: m.DiffCheckpointsDrawer })),
);

const LazyInteractiveTerminalPane = lazy(() =>
  import("./InteractiveTerminalPane.tsx").then((m) => ({ default: m.InteractiveTerminalPane })),
);

const ATTACHMENT_ACCEPT_ATTR = ALLOWED_ATTACHMENT_MIME_TYPES.join(",");

export interface PanelWorkspaceProps {
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly selectedProjectId: string;
  readonly showDiff: boolean;
  readonly onToggleDiff: () => void;
  readonly onCloseDiff: () => void;
  readonly onOpenAddProject: () => void;
}

interface PromptQueueStripProps {
  readonly sessionId: string;
  readonly queuedPrompts: readonly QueuedPromptRecord[];
  readonly busyAction: string | null;
  readonly onSteer: (queueId: string) => void;
  readonly onRemove: (queueId: string) => void;
}

function PromptQueueStrip({
  sessionId,
  queuedPrompts,
  busyAction,
  onSteer,
  onRemove,
}: PromptQueueStripProps) {
  if (queuedPrompts.length === 0) return null;

  return (
    <ul aria-label="Queued prompts" className="mb-2 flex flex-col gap-1">
      {queuedPrompts.map((item, index) => (
        <li
          key={item.id}
          className="flex items-center justify-between gap-2 rounded-xl border border-foreground/10 bg-card/65 px-3 py-1 text-xs shadow-sm backdrop-blur-xl"
        >
          <span className="min-w-0 flex-1 truncate font-mono text-foreground">
            <span className="mr-1.5 text-muted-foreground">#{index + 1}</span>
            {item.text}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Steer queued prompt ${index + 1}`}
              className="min-h-11 whitespace-nowrap rounded-full px-2 text-xs text-primary hover:bg-foreground/8 hover:text-primary sm:h-6 sm:min-h-0"
              loading={busyAction === `steer:${sessionId}:${item.id}`}
              onClick={() => onSteer(item.id)}
            >
              Steer
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Remove queued prompt ${index + 1}`}
              className="min-h-11 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:size-6 sm:min-h-0 sm:p-0"
              loading={busyAction === `unqueue:${sessionId}:${item.id}`}
              onClick={() => onRemove(item.id)}
            >
              ×
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

interface AttachmentChipsStripProps {
  readonly attachments: readonly AttachmentRecord[];
  readonly uploading: boolean;
  readonly onRemove: (attachmentId: string) => void;
}

function AttachmentChipsStrip({ attachments, uploading, onRemove }: AttachmentChipsStripProps) {
  if (attachments.length === 0 && !uploading) return null;
  return (
    <ul aria-label="Attached files" className="mb-1.5 flex flex-wrap items-center gap-1.5">
      {attachments.map((att) => (
        <li
          key={att.id}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 py-0.5 pr-1.5 pl-2.5 font-mono text-xs text-foreground"
        >
          <span className="max-w-40 truncate">{att.filename}</span>
          <span className="shrink-0 text-muted-foreground">{formatAttachmentBytes(att.bytes)}</span>
          <button
            type="button"
            aria-label={`Remove attachment ${att.filename}`}
            onClick={() => onRemove(att.id)}
            className={cn(
              focusRing,
              "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-destructive",
            )}
          >
            ×
          </button>
        </li>
      ))}
      {uploading ? (
        <li className="inline-flex items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/5 px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
          <Spinner size="sm" label="Uploading attachment" />
          <span>Uploading…</span>
        </li>
      ) : null}
    </ul>
  );
}

function resolveLiveVoiceButtonClass(panelOpen: boolean, voicePhase: VoicePhase): string {
  switch (voicePhase) {
    case "VoiceLiveListening":
      return "border-ok/30 bg-ok/15 text-ok";
    case "VoiceLiveThinking":
      return "border-info/30 bg-info/15 text-info";
    case "VoiceLiveSpeaking":
      return "border-primary/30 bg-primary/15 text-primary";
    case "VoiceIdle":
    case "VoiceDictating":
      if (panelOpen) {
        return "border-foreground/15 bg-foreground/10 text-foreground";
      }
      return "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground";
    default: {
      const exhaustive: never = voicePhase;
      return exhaustive;
    }
  }
}

function resolveLiveVoiceIndicatorClass(voicePhase: VoicePhase): string {
  switch (voicePhase) {
    case "VoiceLiveListening":
      return "bg-ok motion-safe:animate-pulse";
    case "VoiceLiveThinking":
      return "bg-info motion-safe:animate-pulse";
    case "VoiceLiveSpeaking":
      return "bg-primary motion-safe:animate-pulse";
    case "VoiceIdle":
    case "VoiceDictating":
      return "bg-ok";
    default: {
      const exhaustive: never = voicePhase;
      return exhaustive;
    }
  }
}

function resolveFileMimeType(file: File): string {
  if (file.type && file.type.trim().length > 0) return file.type.trim().toLowerCase();
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".txt")) return "text/plain";
  return "";
}

async function readFileAsBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Uint8Array(await new Response(file).arrayBuffer());
}

interface ViewModeToggleProps {
  readonly viewMode: TerminalViewMode;
  readonly ariaLabel?: string;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
}

const VIEW_MODES: readonly { readonly id: TerminalViewMode; readonly label: string }[] = [
  { id: "clean", label: "Clean" },
  { id: "raw", label: "Raw" },
  { id: "terminal", label: "Terminal" },
];

function ViewModeToggle({
  viewMode,
  ariaLabel = "Terminal view mode",
  onChangeViewMode,
}: ViewModeToggleProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
    >
      {VIEW_MODES.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={viewMode === item.id}
          onClick={() => onChangeViewMode(item.id)}
          className={cn(
            focusRing,
            "min-h-9 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors sm:h-6 sm:min-h-0",
            viewMode === item.id
              ? "bg-card/90 text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

interface ComposerToolbarProps {
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly resolvedTarget: string;
  readonly voicePhase: VoicePhase;
  readonly isConnLive: boolean;
  readonly isDictating: boolean;
  readonly liveVoiceRunning: boolean;
  readonly showLiveVoicePanel: boolean;
  readonly steerMode: boolean;
  readonly uploadingAttachment: boolean;
  readonly canSubmit: boolean;
  readonly busy: boolean;
  readonly onChangeTarget: (target: string) => void;
  readonly onAttachClick: () => void;
  readonly onDictateClick: () => void;
  readonly onToggleLiveVoice: () => void;
  readonly onToggleSteer: () => void;
}

function ComposerToolbar({
  routeGroups,
  resolvedTarget,
  voicePhase,
  isConnLive,
  isDictating,
  liveVoiceRunning,
  showLiveVoicePanel,
  steerMode,
  uploadingAttachment,
  canSubmit,
  busy,
  onChangeTarget,
  onAttachClick,
  onDictateClick,
  onToggleLiveVoice,
  onToggleSteer,
}: ComposerToolbarProps) {
  return (
    <div className="flex items-center justify-between gap-1 border-t border-foreground/8 pt-2 sm:gap-2">
      <div className="relative inline-flex min-w-0 shrink items-center">
        <select
          aria-label="Mention target"
          value={resolvedTarget}
          onChange={(event) => onChangeTarget(event.target.value)}
          className={cn(
            focusRing,
            "h-11 max-w-20 appearance-none truncate rounded-full border border-foreground/10 bg-foreground/5 py-0 pr-5 pl-2 font-mono text-xs leading-none text-foreground transition-colors hover:bg-foreground/8 sm:h-7 sm:max-w-52 sm:pr-7 sm:pl-3",
          )}
        >
          <option value="">Session</option>
          {routeGroups.map((group) => (
            <optgroup key={group.id} label={group.label}>
              {group.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </optgroup>
          ))}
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
          className="pointer-events-none absolute right-1.5 size-3 text-muted-foreground sm:right-2.5"
        >
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        <button
          type="button"
          aria-label="Attach image or file"
          disabled={!isConnLive || uploadingAttachment}
          title="Attach image or file (or drag-drop / paste)"
          onClick={onAttachClick}
          className={cn(
            focusRing,
            "inline-flex h-11 w-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-transparent text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
          )}
        >
          <svg
            aria-hidden
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-3.5 shrink-0"
          >
            <path d="m11.5 5-5.3 5.3a1.75 1.75 0 0 1-2.5-2.5L9.5 2a3 3 0 0 1 4.25 4.25l-6.1 6.1a4.25 4.25 0 0 1-6-6L7 1" />
          </svg>
          <span className="hidden sm:inline">Attach</span>
        </button>

        <button
          type="button"
          aria-label="Dictate"
          aria-pressed={isDictating}
          disabled={!isConnLive || liveVoiceRunning}
          title={isDictating ? "Stop dictating into composer" : "Dictate speech into composer"}
          onClick={onDictateClick}
          className={cn(
            focusRing,
            "inline-flex h-11 w-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
            isDictating
              ? "border-ok/30 bg-ok/15 text-ok"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          {isDictating ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-ok motion-safe:animate-pulse" />
          ) : (
            <svg
              aria-hidden
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5 shrink-0"
            >
              <rect x="5.75" y="2" width="4.5" height="7" rx="2.25" />
              <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.25M5.75 14.25h4.5" />
            </svg>
          )}
          <span className="hidden sm:inline">{isDictating ? "Dictating…" : "Dictate"}</span>
        </button>

        <button
          type="button"
          aria-label="Live Voice"
          aria-pressed={showLiveVoicePanel}
          disabled={isDictating}
          title={showLiveVoicePanel ? "Hide Live Voice Mode" : "Open Live Voice Mode"}
          onClick={onToggleLiveVoice}
          className={cn(
            focusRing,
            "inline-flex h-11 w-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
            resolveLiveVoiceButtonClass(showLiveVoicePanel, voicePhase),
          )}
        >
          {liveVoiceRunning ? (
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                resolveLiveVoiceIndicatorClass(voicePhase),
              )}
            />
          ) : (
            <svg
              aria-hidden
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5 shrink-0"
            >
              <path d="M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 4.5v7M13.5 6.5v3" />
            </svg>
          )}
          <span className="hidden sm:inline">Live Voice</span>
        </button>

        <button
          type="button"
          aria-pressed={steerMode}
          onClick={onToggleSteer}
          className={cn(
            focusRing,
            "inline-flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-xs font-medium transition-colors sm:h-7 sm:gap-1.5 sm:px-2.5",
            steerMode
              ? "border-primary/30 bg-primary/15 text-primary"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors",
              steerMode ? "bg-primary" : "bg-muted-foreground/45",
            )}
          />
          <span>Steer</span>
        </button>

        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="h-11 shrink-0 whitespace-nowrap rounded-full px-2 text-xs shadow-sm sm:h-7 sm:px-3.5"
          disabled={!canSubmit}
          loading={busy}
        >
          <span>Send</span>
          <svg
            aria-hidden
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-3 shrink-0"
          >
            <path d="M8 12.5V3.5M4 7.5 8 3.5l4 4" />
          </svg>
        </Button>
      </div>
    </div>
  );
}

interface ComposerVoiceSectionProps {
  readonly sessionId: string;
  readonly resolvedTarget: string;
  readonly steerMode: boolean;
  readonly showLiveVoicePanel: boolean;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onAppendTranscript: (transcript: string) => void;
}

function ComposerVoiceSection({
  sessionId,
  resolvedTarget,
  steerMode,
  showLiveVoicePanel,
  appState,
  state,
  store,
  onAppendTranscript,
}: ComposerVoiceSectionProps) {
  if (!showLiveVoicePanel) return null;
  return (
    <VoiceModePanel
      connection={appState.connection}
      voicePhase={appState.voice}
      handsFree={appState.handsFree}
      interrupted={appState.interrupted}
      health={state.voiceHealth}
      healthLoading={state.voiceHealthLoading}
      error={state.voiceError}
      transcript={state.voiceTranscript}
      engineMeta={state.voiceEngineMeta}
      levels={state.voiceLevels}
      selectedVoiceId={state.selectedVoiceId}
      selectedTtsModel={state.selectedTtsModel}
      autoSend={state.autoSendVoice}
      autoSpeakReplies={state.autoSpeakReplies}
      onStartListening={() => {
        void store.startLiveVoice();
      }}
      onSubmitTurn={() => {
        void (async () => {
          const transcript = await store.submitLiveVoiceTurn({
            sessionId,
            targetPrefix: resolvedTarget,
            steerMode,
          });
          if (transcript && !state.autoSendVoice) {
            onAppendTranscript(transcript);
          }
        })();
      }}
      onBargeIn={() => {
        void store.bargeInLiveVoice();
      }}
      onStopVoice={() => {
        void store.stopVoice();
      }}
      onToggleHandsFree={() => {
        void store.setHandsFree(!appState.handsFree);
      }}
      onTestVoice={() => {
        void store.testVoice();
      }}
      onRetryHealth={() => {
        void store.fetchVoiceHealth();
      }}
      onSelectVoiceId={(voiceId) => {
        store.setSelectedVoiceId(voiceId);
      }}
      onSelectTtsModel={(modelId) => {
        store.setSelectedTtsModel(modelId);
      }}
      onToggleAutoSend={() => {
        store.setAutoSendVoice(!state.autoSendVoice);
      }}
      onToggleAutoSpeakReplies={() => {
        store.setAutoSpeakReplies(!state.autoSpeakReplies);
      }}
      onClose={() => {
        store.closeLiveVoiceMode();
      }}
    />
  );
}

interface SessionComposerAreaProps {
  readonly sessionId: string;
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly busy: boolean;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onSend: (text: string, mode: SendMode) => Promise<boolean>;
}

function SessionComposerArea({
  sessionId,
  routeGroups,
  busy,
  appState,
  state,
  store,
  onSend,
}: SessionComposerAreaProps) {
  const [prompt, setPrompt] = useState("");
  const [target, setTarget] = useState("");
  const [steerMode, setSteerMode] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allRouteValues = routeGroups.flatMap((group) => group.options.map((opt) => opt.value));
  const resolvedTarget = target && allRouteValues.includes(target) ? target : "";
  const voicePhase = appState.voice;
  const isConnLive = appState.connection === "ConnLive";
  const isDictating = voicePhase === "VoiceDictating";
  const liveVoiceRunning = isLiveVoice(voicePhase);
  const showLiveVoicePanel = state.liveVoiceOpen || liveVoiceRunning;
  const attachments = state.pendingAttachmentsBySession[sessionId] ?? [];
  const uploadingAttachment = state.attachmentUploadingBySession[sessionId] === true;
  const attachmentError = state.attachmentErrorBySession[sessionId] ?? null;

  async function uploadFiles(files: readonly File[]) {
    for (const file of files) {
      const mimeType = resolveFileMimeType(file);
      const bytes = await readFileAsBytes(file);
      await store.uploadAttachment(sessionId, {
        filename: file.name || "attachment.png",
        mimeType,
        bytes,
      });
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pastedFiles: File[] = [];
    if (event.clipboardData.files.length > 0) {
      for (const file of Array.from(event.clipboardData.files)) {
        pastedFiles.push(file);
      }
    } else if (event.clipboardData.items.length > 0) {
      for (const item of Array.from(event.clipboardData.items)) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) pastedFiles.push(file);
        }
      }
    }
    if (pastedFiles.length === 0) return;
    event.preventDefault();
    void uploadFiles(pastedFiles);
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dragActive) setDragActive(true);
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    void uploadFiles(files);
  }

  async function dispatch() {
    const trimmed = prompt.trim();
    const attachmentLines = formatAttachmentPromptLines(attachments);
    if (!trimmed && !attachmentLines) return;
    const mode: SendMode = steerMode ? "immediate" : "auto";
    const prefixed =
      trimmed.length > 0
        ? resolvedTarget && !trimmed.startsWith("@")
          ? `${resolvedTarget} ${trimmed}`
          : trimmed
        : resolvedTarget;
    const combined =
      prefixed && attachmentLines
        ? `${prefixed}\n${attachmentLines}`
        : attachmentLines || prefixed;
    if (showLiveVoicePanel && state.autoSpeakReplies) {
      store.registerVoiceTurnForReply(sessionId);
    }
    const ok = await onSend(combined, mode);
    if (ok) {
      setPrompt("");
      store.clearPendingAttachments(sessionId);
      if (steerMode) setSteerMode(false);
    }
  }

  function handleDictateClick() {
    if (isDictating) {
      void (async () => {
        const transcript = await store.stopDictation();
        if (transcript) {
          setPrompt((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
        }
      })();
      return;
    }
    void store.startDictation();
  }

  return (
    <>
      <ComposerVoiceSection
        sessionId={sessionId}
        resolvedTarget={resolvedTarget}
        steerMode={steerMode}
        showLiveVoicePanel={showLiveVoicePanel}
        appState={appState}
        state={state}
        store={store}
        onAppendTranscript={(transcript) => {
          setPrompt((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
        }}
      />

      {state.dictateError ? (
        <Alert
          variant="warn"
          className="mb-2 flex items-center justify-between gap-2 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1">{state.dictateError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 rounded-full px-2 text-xs hover:bg-foreground/8"
            onClick={() => store.clearDictateError()}
          >
            Dismiss
          </Button>
        </Alert>
      ) : null}

      {attachmentError ? (
        <Alert
          variant="destructive"
          className="mb-2 flex items-center justify-between gap-2 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1">{attachmentError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 rounded-full px-2 text-xs hover:bg-foreground/8"
            onClick={() => store.clearAttachmentError(sessionId)}
          >
            Dismiss
          </Button>
        </Alert>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void dispatch();
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col gap-2 rounded-xl border bg-card/75 px-3 pt-2.5 pb-2 shadow-lg backdrop-blur-xl transition-all focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-ring/25",
          dragActive ? "border-primary bg-primary/8 ring-2 ring-primary/25" : "border-foreground/10",
        )}
      >
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ATTACHMENT_ACCEPT_ATTR}
          aria-label="Upload image or file attachment"
          className="sr-only"
          onChange={(event) => {
            const files = event.target.files ? Array.from(event.target.files) : [];
            event.target.value = "";
            if (files.length > 0) void uploadFiles(files);
          }}
        />

        <AttachmentChipsStrip
          attachments={attachments}
          uploading={uploadingAttachment}
          onRemove={(attachmentId) => store.removePendingAttachment(sessionId, attachmentId)}
        />

        <Textarea
          aria-label="Send command or @mention prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={
            dragActive
              ? "Drop image or file to attach..."
              : isDictating
                ? "Listening for dictation… click Mic to insert into composer"
                : resolvedTarget
                  ? `Message ${resolvedTarget}...`
                  : `Message ${sessionId} or @mention an agent...`
          }
          rows={2}
          className="min-h-11 resize-none border-0 bg-transparent px-1 py-0.5 font-mono text-sm placeholder:text-muted-foreground/60 focus-visible:ring-0 focus-visible:ring-offset-0"
        />

        <ComposerToolbar
          routeGroups={routeGroups}
          resolvedTarget={resolvedTarget}
          voicePhase={voicePhase}
          isConnLive={isConnLive}
          isDictating={isDictating}
          liveVoiceRunning={liveVoiceRunning}
          showLiveVoicePanel={showLiveVoicePanel}
          steerMode={steerMode}
          uploadingAttachment={uploadingAttachment}
          canSubmit={prompt.trim().length > 0 || attachments.length > 0}
          busy={busy}
          onChangeTarget={setTarget}
          onAttachClick={() => fileInputRef.current?.click()}
          onDictateClick={handleDictateClick}
          onToggleLiveVoice={() => store.toggleLiveVoiceMode()}
          onToggleSteer={() => setSteerMode((prev) => !prev)}
        />
      </form>
    </>
  );
}

interface SecondarySplitPaneProps {
  readonly snapshot: ConnectedSnapshot;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly session: SessionRecord;
  readonly fontSize: number;
  readonly onSelectSession: (sessionId: string) => void;
  readonly onCloseSplit: () => void;
}

function SecondarySplitPane({
  snapshot,
  state,
  store,
  session,
  fontSize,
  onSelectSession,
  onCloseSplit,
}: SecondarySplitPaneProps) {
  const [splitViewMode, setSplitViewMode] = useState<TerminalViewMode>("clean");
  const [splitPrompt, setSplitPrompt] = useState("");
  const output = resolveSessionTerminalOutput(state, session);
  const oscState = normalizeOscState(session);
  const availableSessions = snapshot.sessions.filter((s) => !s.archived || s.id === session.id);

  async function handleSplitSend() {
    const trimmed = splitPrompt.trim();
    if (!trimmed) return;
    const res = await store.runAction(
      `send:${session.id}`,
      `/api/sessions/${encodeURIComponent(session.id)}/send`,
      { text: trimmed, submit: true, mode: "auto" },
      `Dispatched prompt to ${session.id}`,
    );
    if (res.ok) setSplitPrompt("");
  }

  return (
    <section
      aria-label="Split workspace pane"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/40"
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-card/50 px-3 py-1 backdrop-blur-md">
        <div className="flex min-w-0 items-center gap-2">
          <select
            aria-label="Split pane session"
            value={session.id}
            onChange={(event) => onSelectSession(event.target.value)}
            className={cn(
              focusRing,
              "h-7 max-w-44 truncate rounded-md border border-foreground/10 bg-background/70 px-2 font-mono text-xs text-foreground",
            )}
          >
            {availableSessions.map((candidate) => {
              const proj = snapshot.projects.find((p) => p.id === candidate.projectId);
              const projName = proj ? formatProjectLabel(proj) : candidate.projectId;
              const roleLabel = candidate.parentId === null ? "root" : candidate.id;
              return (
                <option key={candidate.id} value={candidate.id}>
                  {projName}/{roleLabel} ({candidate.harness})
                </option>
              );
            })}
          </select>
          <HarnessTag harness={session.harness} />
          <OscStatusBadge state={oscState} dotOnly />
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <ViewModeToggle
            viewMode={splitViewMode}
            ariaLabel="Split terminal view mode"
            onChangeViewMode={setSplitViewMode}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
            onClick={onCloseSplit}
          >
            Close Split
          </Button>
        </div>
      </div>

      {splitViewMode === "terminal" ? (
        <Suspense fallback={<PanelLoadingFallback label="Loading interactive terminal" />}>
          <LazyInteractiveTerminalPane
            key={`split:${session.id}`}
            sessionId={session.id}
            store={store}
            alive={session.alive}
            fontSize={fontSize}
            ariaLabel="Split interactive VT100 terminal"
          />
        </Suspense>
      ) : (
        <TerminalPane
          output={output}
          lineCount={session.lineCount}
          alive={session.alive}
          viewMode={splitViewMode}
          ariaLabel="Split session terminal output"
          onChangeViewMode={setSplitViewMode}
        />
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSplitSend();
        }}
        className="flex shrink-0 items-center gap-2 border-t border-foreground/8 bg-card/55 px-3 py-2 backdrop-blur-md"
      >
        <Input
          type="text"
          aria-label="Send command to split session"
          value={splitPrompt}
          onChange={(event) => setSplitPrompt(event.target.value)}
          placeholder={`Message ${session.id}...`}
          className="h-8 min-w-0 flex-1 rounded-full border-foreground/10 bg-background/70 px-3 font-mono text-xs placeholder:text-muted-foreground/60"
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          className="h-8 shrink-0 rounded-full px-3 text-xs"
          disabled={splitPrompt.trim().length === 0}
          loading={state.busyAction === `send:${session.id}`}
        >
          Send
        </Button>
      </form>
    </section>
  );
}

interface WorkspaceHeaderProps {
  readonly projectLabel: string;
  readonly sessionLabel: string;
  readonly harness: string;
  readonly branch: string | null;
  readonly permissionMode: string;
  readonly oscState: ReturnType<typeof normalizeOscState>;
  readonly viewMode: TerminalViewMode;
  readonly splitOpen: boolean;
  readonly showDiff: boolean;
  readonly alive: boolean;
  readonly isRootSession: boolean;
  readonly archived: boolean;
  readonly stopLoading: boolean;
  readonly archiveLoading: boolean;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
  readonly onToggleSplit: () => void;
  readonly onToggleDiff: () => void;
  readonly onOpenSpawn: () => void;
  readonly onStop: () => void;
  readonly onArchive: () => void;
}

function WorkspaceHeader({
  projectLabel,
  sessionLabel,
  harness,
  branch,
  permissionMode,
  oscState,
  viewMode,
  splitOpen,
  showDiff,
  alive,
  isRootSession,
  archived,
  stopLoading,
  archiveLoading,
  onChangeViewMode,
  onToggleSplit,
  onToggleDiff,
  onOpenSpawn,
  onStop,
  onArchive,
}: WorkspaceHeaderProps) {
  return (
    <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-background/70 px-4 py-1 backdrop-blur-md sm:px-6">
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
          <span className="truncate font-semibold text-foreground">{projectLabel}</span>
          <span className="text-muted-foreground/45">/</span>
          <span className="truncate text-muted-foreground">{sessionLabel}</span>
        </div>
        <HarnessTag harness={harness} />
        {branch ? (
          <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">
            {branch}
          </span>
        ) : null}
        <span className="hidden font-mono text-xs text-muted-foreground/80 md:inline">
          mode:{permissionMode}
        </span>
        <OscStatusBadge state={oscState} />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1">
        <ViewModeToggle viewMode={viewMode} onChangeViewMode={onChangeViewMode} />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={splitOpen}
          title={splitOpen ? "Close split workspace" : "Split workspace side-by-side"}
          className={cn(
            "min-h-11 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
            splitOpen && "bg-foreground/10 text-foreground",
          )}
          onClick={onToggleSplit}
        >
          Split
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={showDiff}
          title="Toggle Diff & Checkpoints (⌘D)"
          className={cn(
            "min-h-11 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
            showDiff && "bg-foreground/10 text-foreground",
          )}
          onClick={onToggleDiff}
        >
          Diff
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5"
          onClick={onOpenSpawn}
        >
          + Sub-Agent
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:h-7 sm:min-h-0"
          disabled={!alive}
          loading={stopLoading}
          onClick={onStop}
        >
          Stop
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          disabled={isRootSession || archived}
          loading={archiveLoading}
          onClick={onArchive}
        >
          Archive
        </Button>
      </div>
    </div>
  );
}

interface PrimaryWorkspacePaneProps {
  readonly snapshot: ConnectedSnapshot;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly activeSession: SessionRecord;
  readonly viewMode: TerminalViewMode;
  readonly splitActive: boolean;
  readonly terminalFontSize: number;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
}

function PrimaryWorkspacePane({
  snapshot,
  appState,
  state,
  store,
  activeSession,
  viewMode,
  splitActive,
  terminalFontSize,
  onChangeViewMode,
}: PrimaryWorkspacePaneProps) {
  const terminalOutput = resolveSessionTerminalOutput(state, activeSession);
  const routeGroups = buildComposerRouteGroups(snapshot);
  const queuedPrompts = activeSession.queuedPrompts ?? [];
  const primarySelectableSessions = snapshot.sessions.filter(
    (s) => !s.archived || s.id === activeSession.id,
  );

  return (
    <section
      aria-label={splitActive ? "Primary workspace pane" : undefined}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {splitActive ? (
        <div className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-foreground/8 bg-card/50 px-3 py-1 backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2">
            <select
              aria-label="Primary pane session"
              value={activeSession.id}
              onChange={(event) => store.selectSession(event.target.value)}
              className={cn(
                focusRing,
                "h-7 max-w-44 truncate rounded-md border border-foreground/10 bg-background/70 px-2 font-mono text-xs text-foreground",
              )}
            >
              {primarySelectableSessions.map((candidate) => {
                const proj = snapshot.projects.find((p) => p.id === candidate.projectId);
                const projName = proj ? formatProjectLabel(proj) : candidate.projectId;
                const roleLabel = candidate.parentId === null ? "root" : candidate.id;
                return (
                  <option key={candidate.id} value={candidate.id}>
                    {projName}/{roleLabel} ({candidate.harness})
                  </option>
                );
              })}
            </select>
            <HarnessTag harness={activeSession.harness} />
          </div>
          <span className="font-mono text-xs text-muted-foreground">Primary</span>
        </div>
      ) : null}

      {viewMode === "terminal" ? (
        <Suspense fallback={<PanelLoadingFallback label="Loading interactive terminal" />}>
          <LazyInteractiveTerminalPane
            key={activeSession.id}
            sessionId={activeSession.id}
            store={store}
            alive={activeSession.alive}
            fontSize={terminalFontSize}
          />
        </Suspense>
      ) : (
        <TerminalPane
          output={terminalOutput}
          lineCount={activeSession.lineCount}
          alive={activeSession.alive}
          viewMode={viewMode}
          onChangeViewMode={onChangeViewMode}
        />
      )}

      <div className="shrink-0 px-4 pt-1 pb-4 sm:px-6 sm:pb-5">
        <div className="mx-auto w-full max-w-3xl">
          <PromptQueueStrip
            sessionId={activeSession.id}
            queuedPrompts={queuedPrompts}
            busyAction={state.busyAction}
            onSteer={(queueId) => {
              void store.runAction(
                `steer:${activeSession.id}:${queueId}`,
                `/api/sessions/${encodeURIComponent(activeSession.id)}/queue/${encodeURIComponent(queueId)}/steer`,
                {},
                `Steered queued prompt ${queueId}`,
              );
            }}
            onRemove={(queueId) => {
              void store.deleteAction(
                `unqueue:${activeSession.id}:${queueId}`,
                `/api/sessions/${encodeURIComponent(activeSession.id)}/queue/${encodeURIComponent(queueId)}`,
                `Removed queued prompt ${queueId}`,
              );
            }}
          />

          <SessionComposerArea
            key={activeSession.id}
            sessionId={activeSession.id}
            routeGroups={routeGroups}
            busy={state.busyAction === `send:${activeSession.id}`}
            appState={appState}
            state={state}
            store={store}
            onSend={async (text, mode) => {
              const res = await store.runAction(
                `send:${activeSession.id}`,
                `/api/sessions/${encodeURIComponent(activeSession.id)}/send`,
                { text, submit: true, mode },
                mode === "immediate"
                  ? `Steered prompt immediately to ${activeSession.id}`
                  : `Dispatched prompt to ${activeSession.id}`,
              );
              return res.ok;
            }}
          />
        </div>
      </div>
    </section>
  );
}

export function PanelWorkspace({
  appState,
  state,
  store,
  selectedProjectId,
  showDiff,
  onToggleDiff,
  onCloseDiff,
  onOpenAddProject,
}: PanelWorkspaceProps) {
  const [spawnOpen, setSpawnOpen] = useState(false);
  const [viewMode, setViewMode] = useState<TerminalViewMode>("clean");

  if (!state.snapshot.connected) {
    return (
      <OfflinePanelState
        reason={state.snapshot.reason}
        authRequired={state.snapshot.authRequired}
        refreshing={state.refreshing}
        onRetry={() => {
          void store.refresh();
        }}
      />
    );
  }

  const snapshot = state.snapshot;
  const activeSession = resolveActiveSession(snapshot, state.selectedSessionId, selectedProjectId);

  if (!activeSession) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <EmptyState
          title="Select or create a project to open its root session"
          className="rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md"
        >
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="min-h-11 rounded-full px-4 sm:min-h-8"
            onClick={onOpenAddProject}
          >
            New Project
          </Button>
        </EmptyState>
      </div>
    );
  }

  const activeProject = snapshot.projects.find((p) => p.id === activeSession.projectId);
  const projectLabel = activeProject ? formatProjectLabel(activeProject) : activeSession.projectId;
  const isRootSession = activeSession.parentId === null;
  const oscState = normalizeOscState(activeSession);
  const checkpoints = state.checkpointsBySession[activeSession.id] ?? [];
  const sessionDiff = state.diffBySession[activeSession.id] ?? null;
  const permissionMode = activeSession.permissionMode ?? "supervised";
  const terminalFontSize = state.configData?.config.terminal.fontSize ?? 13;
  const splitSession = state.splitOpen
    ? (snapshot.sessions.find((s) => s.id === state.splitSessionId) ?? activeSession)
    : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <WorkspaceHeader
        projectLabel={projectLabel}
        sessionLabel={isRootSession ? "root" : activeSession.id}
        harness={activeSession.harness}
        branch={activeSession.branch}
        permissionMode={permissionMode}
        oscState={oscState}
        viewMode={viewMode}
        splitOpen={state.splitOpen}
        showDiff={showDiff}
        alive={activeSession.alive}
        isRootSession={isRootSession}
        archived={activeSession.archived}
        stopLoading={state.busyAction === `stop:${activeSession.id}`}
        archiveLoading={state.busyAction === `archive:${activeSession.id}`}
        onChangeViewMode={setViewMode}
        onToggleSplit={() => {
          if (state.splitOpen) store.closeSplit();
          else store.openSplit();
        }}
        onToggleDiff={onToggleDiff}
        onOpenSpawn={() => setSpawnOpen(true)}
        onStop={() => {
          void store.runAction(
            `stop:${activeSession.id}`,
            `/api/sessions/${encodeURIComponent(activeSession.id)}/stop`,
            {},
            `Stopped session ${activeSession.id}`,
          );
        }}
        onArchive={() => {
          void store.runAction(
            `archive:${activeSession.id}`,
            `/api/sessions/${encodeURIComponent(activeSession.id)}/archive`,
            {},
            `Archived session ${activeSession.id}`,
          );
        }}
      />

      {activeSession.oscMessage ? (
        <div
          role={oscState === "blocked" ? "alert" : "status"}
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-foreground/8 border-l-2 px-4 py-1.5 font-mono text-xs text-foreground backdrop-blur-sm sm:px-6",
            oscState === "blocked" ? "border-l-warn bg-warn/10" : "border-l-warn bg-warn/5",
          )}
        >
          <span className="truncate">{activeSession.oscMessage}</span>
        </div>
      ) : null}

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-hidden",
            splitSession
              ? "grid grid-cols-1 divide-y divide-foreground/8 lg:grid-cols-2 lg:divide-x lg:divide-y-0"
              : "flex flex-col",
          )}
        >
          <PrimaryWorkspacePane
            snapshot={snapshot}
            appState={appState}
            state={state}
            store={store}
            activeSession={activeSession}
            viewMode={viewMode}
            splitActive={splitSession !== null}
            terminalFontSize={terminalFontSize}
            onChangeViewMode={setViewMode}
          />

          {splitSession ? (
            <SecondarySplitPane
              key={splitSession.id}
              snapshot={snapshot}
              state={state}
              store={store}
              session={splitSession}
              fontSize={terminalFontSize}
              onSelectSession={(sessionId) => store.setSplitSession(sessionId)}
              onCloseSplit={() => store.closeSplit()}
            />
          ) : null}
        </div>

        {showDiff ? (
          <Suspense fallback={<PanelLoadingFallback label="Loading diff and checkpoints" />}>
            <LazyDiffCheckpointsDrawer
              key={activeSession.id}
              sessionId={activeSession.id}
              checkpoints={checkpoints}
              diff={sessionDiff}
              loading={state.diffLoading}
              busyAction={state.busyAction}
              rollbackError={state.rollbackError}
              onRefresh={(fromTurn, toTurn) => {
                void store.loadDiffAndCheckpoints(activeSession.id, fromTurn, toTurn);
              }}
              onRollback={(turn) => {
                void store.rollbackSession(activeSession.id, turn);
              }}
              onSendReviewPrompt={async (promptText) => {
                const res = await store.runAction(
                  `send:${activeSession.id}`,
                  `/api/sessions/${encodeURIComponent(activeSession.id)}/send`,
                  { text: promptText, submit: true, mode: "auto" },
                  `Sent diff review comments to ${activeSession.id}`,
                );
                return res.ok;
              }}
              onClose={onCloseDiff}
            />
          </Suspense>
        ) : null}
      </div>

      <SpawnSubAgentDialog
        open={spawnOpen}
        onOpenChange={setSpawnOpen}
        snapshot={snapshot}
        busy={state.busyAction === `spawn:${activeSession.projectId}`}
        onSubmit={async (harness, mode, accountId, worktreePath) => {
          const res = await store.runAction(
            `spawn:${activeSession.projectId}`,
            "/api/sessions",
            {
              projectId: activeSession.projectId,
              parentId: activeSession.rootId || activeSession.id,
              harness,
              permissionMode: mode,
              ...(accountId ? { accountId } : {}),
              ...(worktreePath ? { worktreePath } : {}),
            },
            `Spawned ${harness} sub-agent (${mode})`,
          );
          return res.ok;
        }}
      />
    </div>
  );
}
