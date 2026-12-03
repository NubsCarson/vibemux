// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Alert, Button, Input, Spinner, Textarea, cn, focusRing } from "@repo/ui";
import { type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import { type AppState, type VoicePhase, isLiveVoice } from "../../gen/app.effect.vibe";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  type AttachmentRecord,
  type ComposerRouteGroup,
  type PendingVaultChip,
  type TerminalViewMode,
  type VaultItemRecord,
  type VaultSecretRecord,
  extractVaultMentionTrigger,
  formatAttachmentBytes,
  formatAttachmentPromptLines,
  formatVaultContextPromptLines,
  stripVaultMentionTrigger,
} from "../types.ts";
import { VaultPickerPopover } from "./VaultPickerPopover.tsx";
import { VoiceModePanel } from "./VoiceModePanel.tsx";

const ATTACHMENT_ACCEPT_ATTR = ALLOWED_ATTACHMENT_MIME_TYPES.join(",");

const VIEW_MODES: readonly { readonly id: TerminalViewMode; readonly label: string }[] = [
  { id: "clean", label: "Clean" },
  { id: "raw", label: "Raw" },
  { id: "terminal", label: "Terminal" },
];

export interface ViewModeToggleProps {
  readonly viewMode: TerminalViewMode;
  readonly ariaLabel?: string;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
}

export function ViewModeToggle({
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

interface VaultChipsStripProps {
  readonly chips: readonly PendingVaultChip[];
  readonly onRemove: (chipKey: string) => void;
}

function VaultChipsStrip({ chips, onRemove }: VaultChipsStripProps) {
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Attached Vault context" className="mb-1.5 flex flex-wrap items-center gap-1.5">
      {chips.map((chip) => {
        const isSecret = chip.kind === "secret";
        const displayLabel = isSecret ? `Secret: ${chip.label}` : `Vault: ${chip.title}`;
        return (
          <li
            key={chip.key}
            className={cn(
              "inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-1.5 pl-2.5 font-mono text-xs",
              isSecret
                ? "border-warn/30 bg-warn/12 text-warn"
                : "border-info/30 bg-info/12 text-foreground",
            )}
          >
            <span className="max-w-52 truncate">{displayLabel}</span>
            <button
              type="button"
              aria-label={`Remove ${displayLabel}`}
              onClick={() => onRemove(chip.key)}
              className={cn(
                focusRing,
                "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-destructive",
              )}
            >
              ×
            </button>
          </li>
        );
      })}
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

interface ComposerToolbarProps {
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly resolvedTarget: string;
  readonly voicePhase: VoicePhase;
  readonly isConnLive: boolean;
  readonly isDictating: boolean;
  readonly liveVoiceRunning: boolean;
  readonly showLiveVoicePanel: boolean;
  readonly vaultOpen: boolean;
  readonly steerMode: boolean;
  readonly uploadingAttachment: boolean;
  readonly canSubmit: boolean;
  readonly busy: boolean;
  readonly defaultTargetLabel: string;
  readonly onChangeTarget: (target: string) => void;
  readonly onAttachClick: () => void;
  readonly onToggleVault: () => void;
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
  vaultOpen,
  steerMode,
  uploadingAttachment,
  canSubmit,
  busy,
  defaultTargetLabel,
  onChangeTarget,
  onAttachClick,
  onToggleVault,
  onDictateClick,
  onToggleLiveVoice,
  onToggleSteer,
}: ComposerToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-1 border-t border-foreground/8 pt-2 sm:gap-2">
      <div className="relative inline-flex min-w-0 shrink items-center">
        <select
          aria-label="Mention target"
          value={resolvedTarget}
          onChange={(event) => onChangeTarget(event.target.value)}
          className={cn(
            focusRing,
            "h-11 max-w-16 appearance-none truncate rounded-full border border-foreground/10 bg-foreground/5 py-0 pr-4 pl-2 font-mono text-xs leading-none text-foreground transition-colors hover:bg-foreground/8 sm:h-7 sm:max-w-52 sm:pr-7 sm:pl-3",
          )}
        >
          <option value="">{defaultTargetLabel}</option>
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
          className="pointer-events-none absolute right-1 size-3 text-muted-foreground sm:right-2.5"
        >
          <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
        </svg>
      </div>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
        <button
          type="button"
          aria-label="Attach image or file"
          disabled={!isConnLive || uploadingAttachment}
          title="Attach image or file (or drag-drop / paste)"
          onClick={onAttachClick}
          className={cn(
            focusRing,
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-transparent text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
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
          aria-label="Vault"
          aria-pressed={vaultOpen}
          disabled={!isConnLive}
          title="Attach Nubstack Vault memory or safe secret pointer (@vault)"
          onClick={onToggleVault}
          className={cn(
            focusRing,
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
            vaultOpen
              ? "border-info/30 bg-info/15 text-info"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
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
            <rect x="2.5" y="3" width="11" height="10" rx="2" />
            <circle cx="8" cy="8" r="2" />
            <path d="M8 6V5M8 11v-1M10 8h1M5 8h1" />
          </svg>
          <span className="hidden sm:inline">Vault</span>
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
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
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
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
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

interface ComposerErrorAlertsProps {
  readonly dictateError: string | null;
  readonly attachmentError: string | null;
  readonly onDismissDictate: () => void;
  readonly onDismissAttachment: () => void;
}

function ComposerErrorAlerts({
  dictateError,
  attachmentError,
  onDismissDictate,
  onDismissAttachment,
}: ComposerErrorAlertsProps) {
  return (
    <>
      {dictateError ? (
        <Alert
          variant="warn"
          className="mb-2 flex items-center justify-between gap-2 py-1.5 text-xs"
        >
          <span className="min-w-0 flex-1">{dictateError}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 rounded-full px-2 text-xs hover:bg-foreground/8"
            onClick={onDismissDictate}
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
            onClick={onDismissAttachment}
          >
            Dismiss
          </Button>
        </Alert>
      ) : null}
    </>
  );
}

function collectPastedFiles(event: ClipboardEvent<HTMLTextAreaElement>): File[] {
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
  return pastedFiles;
}

async function uploadComposerFiles(
  store: ControlPlaneStore,
  sessionId: string,
  files: readonly File[],
): Promise<void> {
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

function resolveComposerPlaceholder(
  dragActive: boolean,
  isDictating: boolean,
  resolvedTarget: string,
  targetPlaceholder: string,
): string {
  if (dragActive) return "Drop image or file to attach...";
  if (isDictating) return "Listening for dictation… click Mic to insert into composer";
  if (resolvedTarget) return `Message ${resolvedTarget}...`;
  return `Message ${targetPlaceholder}, @vault, or @mention an agent...`;
}

function buildCombinedComposerText(
  prompt: string,
  resolvedTarget: string,
  attachments: readonly AttachmentRecord[],
  vaultChips: readonly PendingVaultChip[],
): string {
  const trimmed = prompt.trim();
  const attachmentLines = formatAttachmentPromptLines(attachments);
  const vaultLines = formatVaultContextPromptLines(vaultChips);
  if (!trimmed && !attachmentLines && !vaultLines) return "";
  const prefixed =
    trimmed.length > 0
      ? resolvedTarget && !trimmed.startsWith("@")
        ? `${resolvedTarget} ${trimmed}`
        : trimmed
      : resolvedTarget;
  return [prefixed, attachmentLines, vaultLines].filter((part) => part.length > 0).join("\n");
}

export interface SessionComposerAreaProps {
  readonly sessionId: string;
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly busy: boolean;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly defaultTargetLabel?: string;
  readonly placeholderSessionLabel?: string;
  readonly onSend: (text: string, steerMode: boolean) => Promise<boolean>;
}

export function SessionComposerArea({
  sessionId,
  routeGroups,
  busy,
  appState,
  state,
  store,
  defaultTargetLabel = "Session",
  placeholderSessionLabel,
  onSend,
}: SessionComposerAreaProps) {
  const [prompt, setPrompt] = useState("");
  const [target, setTarget] = useState("");
  const [steerMode, setSteerMode] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultQuery, setVaultQuery] = useState("");
  const [dismissedMentionToken, setDismissedMentionToken] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allRouteValues = routeGroups.flatMap((group) => group.options.map((opt) => opt.value));
  const resolvedTarget = target && allRouteValues.includes(target) ? target : "";
  const voicePhase = appState.voice;
  const isConnLive = appState.connection === "ConnLive";
  const isDictating = voicePhase === "VoiceDictating";
  const liveVoiceRunning = isLiveVoice(voicePhase);
  const showLiveVoicePanel = state.liveVoiceOpen || liveVoiceRunning;
  const attachments = state.pendingAttachmentsBySession[sessionId] ?? [];
  const vaultChips = state.pendingVaultChipsBySession[sessionId] ?? [];
  const selectedVaultItemIds = new Set(
    vaultChips.filter((chip) => chip.kind === "item").map((chip) => chip.id),
  );
  const selectedVaultSecretIds = new Set(
    vaultChips.filter((chip) => chip.kind === "secret").map((chip) => chip.credId),
  );
  const uploadingAttachment = state.attachmentUploadingBySession[sessionId] === true;
  const attachmentError = state.attachmentErrorBySession[sessionId] ?? null;
  const targetPlaceholder = placeholderSessionLabel ?? sessionId;

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pastedFiles = collectPastedFiles(event);
    if (pastedFiles.length === 0) return;
    event.preventDefault();
    void uploadComposerFiles(store, sessionId, pastedFiles);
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
    void uploadComposerFiles(store, sessionId, files);
  }

  function handlePromptChange(nextPrompt: string) {
    setPrompt(nextPrompt);
    const trigger = extractVaultMentionTrigger(nextPrompt);
    if (trigger && isConnLive) {
      const token = nextPrompt.slice(trigger.tokenStart, trigger.tokenEnd);
      if (dismissedMentionToken !== token) {
        setVaultOpen(true);
        setVaultQuery(trigger.query);
        void store.searchVault(trigger.query);
      }
    } else if (dismissedMentionToken !== null) {
      setDismissedMentionToken(null);
    }
  }

  function applyVaultSelection(attach: () => void) {
    attach();
    const trigger = extractVaultMentionTrigger(prompt);
    if (trigger) setPrompt(stripVaultMentionTrigger(prompt, trigger));
    setVaultOpen(false);
  }

  function handleCloseVault() {
    const trigger = extractVaultMentionTrigger(prompt);
    if (trigger) {
      setDismissedMentionToken(prompt.slice(trigger.tokenStart, trigger.tokenEnd));
    }
    setVaultOpen(false);
  }

  function handleToggleVault() {
    if (vaultOpen) {
      handleCloseVault();
      return;
    }
    setDismissedMentionToken(null);
    setVaultOpen(true);
    setVaultQuery("");
    void store.searchVault("");
  }

  async function dispatch() {
    const combined = buildCombinedComposerText(prompt, resolvedTarget, attachments, vaultChips);
    if (!combined) return;
    if (showLiveVoicePanel && state.autoSpeakReplies) {
      store.registerVoiceTurnForReply(sessionId);
    }
    const ok = await onSend(combined, steerMode);
    if (ok) {
      setPrompt("");
      setVaultOpen(false);
      setDismissedMentionToken(null);
      store.clearPendingAttachments(sessionId);
      store.clearPendingVaultChips(sessionId);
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

      <ComposerErrorAlerts
        dictateError={state.dictateError}
        attachmentError={attachmentError}
        onDismissDictate={() => store.clearDictateError()}
        onDismissAttachment={() => store.clearAttachmentError(sessionId)}
      />

      {vaultOpen ? (
        <VaultPickerPopover
          query={vaultQuery}
          loading={state.vaultSearchLoading}
          result={state.vaultSearchResult}
          error={state.vaultSearchError}
          selectedItemIds={selectedVaultItemIds}
          selectedSecretIds={selectedVaultSecretIds}
          onQueryChange={(next) => {
            setVaultQuery(next);
            void store.searchVault(next);
          }}
          onSelectItem={(item: VaultItemRecord) =>
            applyVaultSelection(() => store.addPendingVaultItem(sessionId, item))
          }
          onSelectSecret={(secret: VaultSecretRecord) =>
            applyVaultSelection(() => store.addPendingVaultSecret(sessionId, secret))
          }
          onClose={handleCloseVault}
        />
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
            if (files.length > 0) void uploadComposerFiles(store, sessionId, files);
          }}
        />

        <AttachmentChipsStrip
          attachments={attachments}
          uploading={uploadingAttachment}
          onRemove={(attachmentId) => store.removePendingAttachment(sessionId, attachmentId)}
        />

        <VaultChipsStrip
          chips={vaultChips}
          onRemove={(chipKey) => store.removePendingVaultChip(sessionId, chipKey)}
        />

        <Textarea
          aria-label="Send command or @mention prompt"
          value={prompt}
          onChange={(event) => handlePromptChange(event.target.value)}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={resolveComposerPlaceholder(
            dragActive,
            isDictating,
            resolvedTarget,
            targetPlaceholder,
          )}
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
          vaultOpen={vaultOpen}
          steerMode={steerMode}
          uploadingAttachment={uploadingAttachment}
          canSubmit={prompt.trim().length > 0 || attachments.length > 0 || vaultChips.length > 0}
          busy={busy}
          defaultTargetLabel={defaultTargetLabel}
          onChangeTarget={setTarget}
          onAttachClick={() => fileInputRef.current?.click()}
          onToggleVault={handleToggleVault}
          onDictateClick={handleDictateClick}
          onToggleLiveVoice={() => store.toggleLiveVoiceMode()}
          onToggleSteer={() => setSteerMode((prev) => !prev)}
        />
      </form>
    </>
  );
}
