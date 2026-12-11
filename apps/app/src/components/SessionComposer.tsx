// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Alert, Button, Input, Textarea, cn, focusRing } from "@repo/ui";
import { type ClipboardEvent, type DragEvent, useRef, useState } from "react";
import { type AppState, type VoicePhase, isLiveVoice } from "../../gen/app.effect.vibe";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  type AttachmentRecord,
  type ComposerRouteGroup,
  type InteractionMode,
  type PendingVaultChip,
  type ReasoningEffort,
  type SessionRecord,
  type StructuredHarness,
  type TerminalViewMode,
  type VaultItemRecord,
  type VaultSearchKindFilter,
  type VaultSecretRecord,
  extractVaultMentionTrigger,
  formatAttachmentPromptLines,
  formatVaultContextPromptLines,
  isStructuredHarness,
  resolveAttachmentMediaSrc,
  stripVaultMentionTrigger,
} from "../types.ts";
import { AttachmentLightboxDialog, ComposerAttachmentStrip } from "./AttachmentMedia.tsx";
import { PromptCacheBadge } from "./SessionV043Controls.tsx";
import { VaultPickerPopover, type VaultPickerFilterTab } from "./VaultPickerPopover.tsx";
import { VoiceModePanel } from "./VoiceModePanel.tsx";
import { VoiceSettingsPopover } from "./VoiceSettingsPopover.tsx";

const ATTACHMENT_ACCEPT_ATTR = [
  ...ALLOWED_ATTACHMENT_MIME_TYPES,
  ".heic",
  ".mov",
  ".m4a",
  ".md",
  ".markdown",
  ".csv",
  ".json",
].join(",");

const VIEW_MODES: readonly { readonly id: TerminalViewMode; readonly label: string }[] = [
  { id: "clean", label: "Clean" },
  { id: "raw", label: "Raw" },
  { id: "terminal", label: "Terminal" },
];
const EMPTY_ATTACHMENTS: readonly AttachmentRecord[] = [];
const EMPTY_VAULT_CHIPS: readonly PendingVaultChip[] = [];

const INTERACTION_MODES: readonly { readonly id: InteractionMode; readonly label: string }[] = [
  { id: "build", label: "Build" },
  { id: "plan", label: "Plan" },
];

const REASONING_EFFORTS: readonly { readonly value: "" | ReasoningEffort; readonly label: string }[] = [
  { value: "", label: "Effort: Auto" },
  { value: "low", label: "Effort: Low" },
  { value: "medium", label: "Effort: Medium" },
  { value: "high", label: "Effort: High" },
  { value: "xhigh", label: "Effort: XHigh" },
  { value: "max", label: "Effort: Max" },
];

const STRUCTURED_PROVIDERS: readonly { readonly id: StructuredHarness; readonly label: string }[] = [
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
];

interface ComposerSessionControlsBarProps {
  readonly session: SessionRecord;
  readonly isConnLive: boolean;
  readonly activeTurnRunning: boolean;
  readonly settingsBusy: boolean;
  readonly switchingProvider: boolean;
  readonly onToggleStructuredMode: () => void;
  readonly onChangeInteractionMode: (mode: InteractionMode) => void;
  readonly onChangeReasoningEffort: (effort: ReasoningEffort | null) => void;
  readonly onSwitchProvider: (harness: StructuredHarness) => void;
}

function ComposerSessionControlsBar({
  session,
  isConnLive,
  activeTurnRunning,
  settingsBusy,
  switchingProvider,
  onToggleStructuredMode,
  onChangeInteractionMode,
  onChangeReasoningEffort,
  onSwitchProvider,
}: ComposerSessionControlsBarProps) {
  if (!isStructuredHarness(session.harness)) return null;
  const isStructured = session.runnerMode === "structured";
  const interactionMode: InteractionMode = session.interactionMode ?? "build";
  const currentEffort = session.reasoningEffort ?? "";
  const controlsDisabled = !isConnLive || settingsBusy || switchingProvider;

  return (
    <div
      aria-label="Structured session controls"
      className="flex flex-wrap items-center justify-between gap-1.5 border-b border-foreground/8 pb-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={isStructured}
          disabled={controlsDisabled}
          title={
            isStructured
              ? "Structured timeline mode enabled (click to switch to PTY mode)"
              : "Switch to Structured timeline mode"
          }
          onClick={onToggleStructuredMode}
          className={cn(
            focusRing,
            "inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 font-mono text-xs font-medium transition-colors disabled:opacity-45 sm:h-6 sm:min-h-0",
            isStructured
              ? "border-foreground/20 bg-foreground/12 text-foreground"
              : "border-foreground/10 bg-foreground/5 text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              isStructured ? "bg-ok" : "bg-muted-foreground/45",
            )}
          />
          <span>Structured</span>
        </button>

        <div
          role="group"
          aria-label="Interaction mode"
          className="inline-flex h-9 items-center rounded-full border border-foreground/10 bg-foreground/5 p-0.5 sm:h-6"
        >
          {INTERACTION_MODES.map((mode) => {
            const active = interactionMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                disabled={controlsDisabled}
                onClick={() => {
                  if (!active) onChangeInteractionMode(mode.id);
                }}
                className={cn(
                  focusRing,
                  "inline-flex h-full items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors disabled:opacity-45",
                  active
                    ? "bg-card/95 text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {session.promptCache ? <PromptCacheBadge cache={session.promptCache} /> : null}
        <select
          aria-label="Reasoning effort"
          value={currentEffort}
          disabled={controlsDisabled}
          onChange={(event) => {
            const next = event.target.value as "" | ReasoningEffort;
            onChangeReasoningEffort(next === "" ? null : next);
          }}
          className={cn(
            focusRing,
            "h-9 max-w-36 rounded-full border border-foreground/10 bg-foreground/5 px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-foreground/8 disabled:opacity-45 sm:h-6",
          )}
        >
          {REASONING_EFFORTS.map((opt) => (
            <option key={opt.value || "auto"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Switch provider"
          value={session.harness}
          disabled={controlsDisabled || activeTurnRunning}
          title={
            activeTurnRunning
              ? "Wait for active turn to finish or stop it before hot-swapping provider"
              : "Hot-swap provider mid-thread with portable context handoff"
          }
          onChange={(event) => {
            const next = event.target.value as StructuredHarness;
            if (next !== session.harness) {
              onSwitchProvider(next);
            }
          }}
          className={cn(
            focusRing,
            "h-9 max-w-32 rounded-full border border-foreground/10 bg-foreground/5 px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-foreground/8 disabled:opacity-45 sm:h-6",
          )}
        >
          {STRUCTURED_PROVIDERS.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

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
      className="inline-flex h-9 items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5 sm:h-7"
    >
      {VIEW_MODES.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={viewMode === item.id}
          onClick={() => onChangeViewMode(item.id)}
          className={cn(
            focusRing,
            "inline-flex h-full items-center whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors",
            viewMode === item.id
              ? "bg-card/95 text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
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
                ? "border-warn/25 bg-warn/10 text-warn"
                : "border-foreground/10 bg-foreground/5 text-foreground",
            )}
          >
            <span className="max-w-52 truncate">{displayLabel}</span>
            <button
              type="button"
              aria-label={`Remove ${displayLabel}`}
              onClick={() => onRemove(chip.key)}
              className={cn(
                focusRing,
                "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-destructive",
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
    case "VoiceLiveThinking":
    case "VoiceLiveSpeaking":
      return "border-foreground/15 bg-foreground/10 text-foreground";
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
    case "VoiceLiveSpeaking":
      return "bg-ok motion-safe:animate-pulse";
    case "VoiceLiveThinking":
      return "bg-foreground/70 motion-safe:animate-pulse";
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
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".m4a")) return "audio/x-m4a";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "text/markdown";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".json")) return "application/json";
  return "";
}

function vaultKindFilterForTab(tab: VaultPickerFilterTab): VaultSearchKindFilter {
  if (tab === "notes" || tab === "chats") return tab;
  return "all";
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
  readonly voiceSettingsOpen: boolean;
  readonly vaultOpen: boolean;
  readonly steerMode: boolean;
  readonly uploadingAttachment: boolean;
  readonly canSubmit: boolean;
  readonly busy: boolean;
  readonly activeTurnRunning: boolean;
  readonly interruptBusy: boolean;
  readonly defaultTargetLabel: string;
  readonly onChangeTarget: (target: string) => void;
  readonly onAttachClick: () => void;
  readonly onToggleVault: () => void;
  readonly onDictateClick: () => void;
  readonly onToggleVoiceSettings: () => void;
  readonly onToggleLiveVoice: () => void;
  readonly onToggleSteer: () => void;
  readonly onInterruptTurn?: () => void;
}

function ComposerTargetSelect({
  routeGroups,
  resolvedTarget,
  defaultTargetLabel,
  onChangeTarget,
}: {
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly resolvedTarget: string;
  readonly defaultTargetLabel: string;
  readonly onChangeTarget: (target: string) => void;
}) {
  return (
    <div className="relative inline-flex min-w-0 flex-1 items-center sm:flex-none">
      <select
        aria-label="Mention target"
        value={resolvedTarget}
        onChange={(event) => onChangeTarget(event.target.value)}
        className={cn(
          focusRing,
          "h-11 w-full max-w-28 appearance-none truncate rounded-full border border-foreground/10 bg-foreground/5 py-0 pr-5 pl-2.5 font-mono text-xs leading-none text-foreground transition-colors hover:bg-foreground/8 sm:h-7 sm:w-auto sm:max-w-52 sm:pr-7 sm:pl-3",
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
        className="pointer-events-none absolute right-2 size-3 text-muted-foreground sm:right-2.5"
      >
        <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
      </svg>
    </div>
  );
}

function VoiceSettingsToolbarButton({
  open,
  disabled,
  onClick,
}: {
  readonly open: boolean;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Voice Settings"
      aria-pressed={open}
      disabled={disabled}
      title="Voice engine, coding vocabulary, cleanup rules, and 7-day history"
      onClick={onClick}
      className={cn(
        focusRing,
        "inline-flex h-11 w-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full border text-xs leading-none font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-7",
        open
          ? "border-foreground/15 bg-foreground/10 text-foreground"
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
        <circle cx="8" cy="8" r="2.25" />
        <path d="M8 1.75v1.5M8 12.75v1.5M1.75 8h1.5M12.75 8h1.5M3.6 3.6l1.05 1.05M11.35 11.35l1.05 1.05M12.4 3.6l-1.05 1.05M4.65 11.35 3.6 12.4" />
      </svg>
    </button>
  );
}

function ComposerToolbar({
  routeGroups,
  resolvedTarget,
  voicePhase,
  isConnLive,
  isDictating,
  liveVoiceRunning,
  showLiveVoicePanel,
  voiceSettingsOpen,
  vaultOpen,
  steerMode,
  uploadingAttachment,
  canSubmit,
  busy,
  activeTurnRunning,
  interruptBusy,
  defaultTargetLabel,
  onChangeTarget,
  onAttachClick,
  onToggleVault,
  onDictateClick,
  onToggleVoiceSettings,
  onToggleLiveVoice,
  onToggleSteer,
  onInterruptTurn,
}: ComposerToolbarProps) {
  return (
    <div className="flex flex-nowrap items-center justify-between gap-1 border-t border-foreground/8 pt-2 sm:gap-2">
      <ComposerTargetSelect
        routeGroups={routeGroups}
        resolvedTarget={resolvedTarget}
        defaultTargetLabel={defaultTargetLabel}
        onChangeTarget={onChangeTarget}
      />

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        <button
          type="button"
          aria-label="Attach image or file"
          disabled={!isConnLive || uploadingAttachment}
          title="Attach image or file (or drag-drop / paste)"
          onClick={onAttachClick}
          className={cn(
            focusRing,
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-transparent text-xs leading-none font-medium text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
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
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs leading-none font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
            vaultOpen
              ? "border-foreground/15 bg-foreground/10 text-foreground"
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
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs leading-none font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
            isDictating
              ? "border-foreground/15 bg-foreground/10 text-foreground"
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

        <VoiceSettingsToolbarButton
          open={voiceSettingsOpen}
          disabled={!isConnLive}
          onClick={onToggleVoiceSettings}
        />

        <button
          type="button"
          aria-label="Live Voice"
          aria-pressed={showLiveVoicePanel}
          disabled={isDictating}
          title={showLiveVoicePanel ? "Hide Live Voice Mode" : "Open Live Voice Mode"}
          onClick={onToggleLiveVoice}
          className={cn(
            focusRing,
            "inline-flex h-11 w-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-xs leading-none font-medium transition-colors disabled:opacity-45 sm:h-7 sm:w-auto sm:px-2.5",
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
            "inline-flex h-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 text-xs leading-none font-medium transition-colors sm:h-7 sm:gap-1.5 sm:px-2.5",
            steerMode
              ? "border-foreground/20 bg-foreground/10 text-foreground"
              : "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors",
              steerMode ? "bg-foreground" : "bg-muted-foreground/45",
            )}
          />
          <span>Steer</span>
        </button>

        {activeTurnRunning && onInterruptTurn ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Stop active turn"
            loading={interruptBusy}
            className="h-11 shrink-0 whitespace-nowrap rounded-full border-destructive/35 bg-destructive/10 px-2.5 text-xs leading-none text-destructive hover:bg-destructive/15 sm:h-7 sm:px-3"
            onClick={onInterruptTurn}
          >
            Stop Turn
          </Button>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="h-11 shrink-0 whitespace-nowrap rounded-full px-2.5 text-xs leading-none shadow-sm sm:h-7 sm:px-3.5"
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

interface ComposerVaultSectionProps {
  readonly open: boolean;
  readonly sessionId: string;
  readonly query: string;
  readonly filterTab: VaultPickerFilterTab;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly selectedItemIds: ReadonlySet<string>;
  readonly selectedSecretIds: ReadonlySet<string>;
  readonly onQueryChange: (next: string) => void;
  readonly onFilterTabChange: (tab: VaultPickerFilterTab) => void;
  readonly onApplySelection: (attach: () => void) => void;
  readonly onClose: () => void;
}

function ComposerVaultSection({
  open,
  sessionId,
  query,
  filterTab,
  state,
  store,
  selectedItemIds,
  selectedSecretIds,
  onQueryChange,
  onFilterTabChange,
  onApplySelection,
  onClose,
}: ComposerVaultSectionProps) {
  if (!open) return null;
  return (
    <VaultPickerPopover
      query={query}
      filterTab={filterTab}
      loading={state.vaultSearchLoading}
      result={state.vaultSearchResult}
      error={state.vaultSearchError}
      previewItem={state.vaultItemPreview}
      previewLoading={state.vaultItemPreviewLoading}
      previewError={state.vaultItemPreviewError}
      selectedItemIds={selectedItemIds}
      selectedSecretIds={selectedSecretIds}
      onQueryChange={(next) => {
        onQueryChange(next);
        void store.searchVault(next, { kind: vaultKindFilterForTab(filterTab) });
      }}
      onFilterTabChange={(tab) => {
        onFilterTabChange(tab);
        store.clearVaultItemPreview();
        if (tab !== "secrets") {
          void store.searchVault(query, { kind: vaultKindFilterForTab(tab) });
        }
      }}
      onPreviewItem={(item) => {
        void store.loadVaultItemDetail(item.id);
      }}
      onClearPreview={store.clearVaultItemPreview}
      onSelectItem={(item: VaultItemRecord) =>
        onApplySelection(() => store.addPendingVaultItem(sessionId, item))
      }
      onSelectSecret={(secret: VaultSecretRecord) =>
        onApplySelection(() => store.addPendingVaultSecret(sessionId, secret))
      }
      onClose={onClose}
    />
  );
}

function appendComposerTranscript(prev: string, transcript: string): string {
  return prev ? `${prev.trimEnd()} ${transcript}` : transcript;
}

function collectSelectedVaultIds(chips: readonly PendingVaultChip[]) {
  const itemIds = new Set<string>();
  const secretIds = new Set<string>();
  for (const chip of chips) {
    if (chip.kind === "item") itemIds.add(chip.id);
    else secretIds.add(chip.credId);
  }
  return { itemIds, secretIds };
}

function ComposerControlsConnector({
  session,
  isConnLive,
  activeTurnRunning,
  busyAction,
  store,
}: {
  readonly session: SessionRecord | undefined;
  readonly isConnLive: boolean;
  readonly activeTurnRunning: boolean;
  readonly busyAction: string | null;
  readonly store: ControlPlaneStore;
}) {
  if (!session) return null;
  if (!isStructuredHarness(session.harness)) {
    if (!session.promptCache || session.promptCache.state === "unknown") return null;
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5 border-b border-foreground/8 pb-1.5">
        <PromptCacheBadge cache={session.promptCache} />
      </div>
    );
  }
  return (
    <ComposerSessionControlsBar
      session={session}
      isConnLive={isConnLive}
      activeTurnRunning={activeTurnRunning}
      settingsBusy={busyAction === `settings:${session.id}`}
      switchingProvider={busyAction === `switch-provider:${session.id}`}
      onToggleStructuredMode={() => {
        const nextMode = session.runnerMode === "structured" ? "pty" : "structured";
        void store.updateSessionSettings(session.id, { runnerMode: nextMode });
      }}
      onChangeInteractionMode={(mode) => {
        void store.updateSessionSettings(session.id, { interactionMode: mode });
      }}
      onChangeReasoningEffort={(effort) => {
        void store.updateSessionSettings(session.id, { reasoningEffort: effort });
      }}
      onSwitchProvider={(harness) => {
        void store.switchSessionProvider(session.id, { harness });
      }}
    />
  );
}

function ComposerAuxPanels({
  sessionId,
  resolvedTarget,
  steerMode,
  showLiveVoicePanel,
  appState,
  state,
  store,
  attachmentError,
  voiceSettingsOpen,
  vaultOpen,
  vaultQuery,
  vaultFilterTab,
  selectedVaultItemIds,
  selectedVaultSecretIds,
  lightboxAttachment,
  onAppendTranscript,
  onCloseVoiceSettings,
  onVaultQueryChange,
  onVaultFilterTabChange,
  onApplyVaultSelection,
  onCloseVault,
  onCloseLightbox,
}: {
  readonly sessionId: string;
  readonly resolvedTarget: string;
  readonly steerMode: boolean;
  readonly showLiveVoicePanel: boolean;
  readonly voiceSettingsOpen: boolean;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly attachmentError: string | null;
  readonly vaultOpen: boolean;
  readonly vaultQuery: string;
  readonly vaultFilterTab: VaultPickerFilterTab;
  readonly selectedVaultItemIds: ReadonlySet<string>;
  readonly selectedVaultSecretIds: ReadonlySet<string>;
  readonly lightboxAttachment: AttachmentRecord | null;
  readonly onAppendTranscript: (transcript: string) => void;
  readonly onCloseVoiceSettings: () => void;
  readonly onVaultQueryChange: (next: string) => void;
  readonly onVaultFilterTabChange: (tab: VaultPickerFilterTab) => void;
  readonly onApplyVaultSelection: (attach: () => void) => void;
  readonly onCloseVault: () => void;
  readonly onCloseLightbox: () => void;
}) {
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
        onAppendTranscript={onAppendTranscript}
      />
      {voiceSettingsOpen ? (
        <VoiceSettingsPopover
          config={state.voiceEngineConfig}
          configLoading={state.voiceConfigLoading}
          history={state.voiceHistory}
          historyLoading={state.voiceHistoryLoading}
          onUpdateConfig={(patch) => {
            void store.updateVoiceEngineConfig(patch);
          }}
          onSearchHistory={(query) => {
            void store.loadVoiceHistory(query);
          }}
          onInsertHistoryText={(text) => {
            onAppendTranscript(text);
            onCloseVoiceSettings();
          }}
          onClose={onCloseVoiceSettings}
        />
      ) : null}
      <ComposerErrorAlerts
        dictateError={state.dictateError}
        attachmentError={attachmentError}
        onDismissDictate={() => store.clearDictateError()}
        onDismissAttachment={() => store.clearAttachmentError(sessionId)}
      />
      <ComposerVaultSection
        open={vaultOpen}
        sessionId={sessionId}
        query={vaultQuery}
        filterTab={vaultFilterTab}
        state={state}
        store={store}
        selectedItemIds={selectedVaultItemIds}
        selectedSecretIds={selectedVaultSecretIds}
        onQueryChange={onVaultQueryChange}
        onFilterTabChange={onVaultFilterTabChange}
        onApplySelection={onApplyVaultSelection}
        onClose={onCloseVault}
      />
      <AttachmentLightboxDialog
        attachment={lightboxAttachment}
        mediaSrc={
          lightboxAttachment
            ? resolveAttachmentMediaSrc(lightboxAttachment, state.attachmentBlobUrlById)
            : ""
        }
        onClose={onCloseLightbox}
      />
    </>
  );
}

export interface SessionComposerAreaProps {
  readonly sessionId: string;
  readonly session?: SessionRecord;
  readonly activeTurnRunning?: boolean;
  readonly routeGroups: readonly ComposerRouteGroup[];
  readonly busy: boolean;
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly defaultTargetLabel?: string;
  readonly placeholderSessionLabel?: string;
  readonly promptValue?: string;
  readonly onPromptValueChange?: (next: string) => void;
  readonly onInterruptTurn?: () => void;
  readonly onSend: (text: string, steerMode: boolean) => Promise<boolean>;
}

function useComposerVaultState(
  store: ControlPlaneStore,
  prompt: string,
  isConnLive: boolean,
  setPrompt: (nextOrUpdater: string | ((prev: string) => string)) => void,
) {
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultQuery, setVaultQuery] = useState("");
  const [vaultFilterTab, setVaultFilterTab] = useState<VaultPickerFilterTab>("all");
  const [dismissedMentionToken, setDismissedMentionToken] = useState<string | null>(null);

  function handlePromptChange(nextPrompt: string) {
    setPrompt(nextPrompt);
    const trigger = extractVaultMentionTrigger(nextPrompt);
    if (trigger && isConnLive) {
      const token = nextPrompt.slice(trigger.tokenStart, trigger.tokenEnd);
      if (dismissedMentionToken !== token) {
        setVaultOpen(true);
        setVaultQuery(trigger.query);
        store.clearVaultItemPreview();
        void store.searchVault(trigger.query, { kind: vaultKindFilterForTab(vaultFilterTab) });
      }
    } else if (dismissedMentionToken !== null) {
      setDismissedMentionToken(null);
    }
  }

  function applyVaultSelection(attach: () => void) {
    attach();
    const trigger = extractVaultMentionTrigger(prompt);
    if (trigger) setPrompt(stripVaultMentionTrigger(prompt, trigger));
    store.clearVaultItemPreview();
    setVaultOpen(false);
  }

  function handleCloseVault() {
    const trigger = extractVaultMentionTrigger(prompt);
    if (trigger) setDismissedMentionToken(prompt.slice(trigger.tokenStart, trigger.tokenEnd));
    store.clearVaultItemPreview();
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
    store.clearVaultItemPreview();
    void store.searchVault("", { kind: vaultKindFilterForTab(vaultFilterTab) });
  }

  function resetVault() {
    setVaultOpen(false);
    setDismissedMentionToken(null);
  }

  return {
    vaultOpen,
    vaultQuery,
    vaultFilterTab,
    setVaultQuery,
    setVaultFilterTab,
    handlePromptChange,
    applyVaultSelection,
    handleCloseVault,
    handleToggleVault,
    resetVault,
  };
}

export function SessionComposerArea({
  sessionId,
  session,
  activeTurnRunning = false,
  routeGroups,
  busy,
  appState,
  state,
  store,
  defaultTargetLabel = "Session",
  placeholderSessionLabel,
  promptValue,
  onPromptValueChange,
  onInterruptTurn,
  onSend,
}: SessionComposerAreaProps) {
  const [internalPrompt, setInternalPrompt] = useState("");
  const prompt = promptValue ?? internalPrompt;
  const setPrompt = (nextOrUpdater: string | ((prev: string) => string)) => {
    const resolved =
      typeof nextOrUpdater === "function" ? nextOrUpdater(prompt) : nextOrUpdater;
    if (onPromptValueChange) onPromptValueChange(resolved);
    else setInternalPrompt(resolved);
  };
  const [target, setTarget] = useState("");
  const [steerMode, setSteerMode] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [lightboxAttachment, setLightboxAttachment] = useState<AttachmentRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const allRouteValues = routeGroups.flatMap((group) => group.options.map((opt) => opt.value));
  const resolvedTarget = target && allRouteValues.includes(target) ? target : "";
  const voicePhase = appState.voice;
  const isConnLive = appState.connection === "ConnLive";
  const vault = useComposerVaultState(store, prompt, isConnLive, setPrompt);
  const isDictating = voicePhase === "VoiceDictating";
  const liveVoiceRunning = isLiveVoice(voicePhase);
  const showLiveVoicePanel = state.liveVoiceOpen || liveVoiceRunning;
  const attachments = state.pendingAttachmentsBySession[sessionId] ?? EMPTY_ATTACHMENTS;
  const vaultChips = state.pendingVaultChipsBySession[sessionId] ?? EMPTY_VAULT_CHIPS;
  const { itemIds: selectedVaultItemIds, secretIds: selectedVaultSecretIds } =
    collectSelectedVaultIds(vaultChips);
  const uploadingAttachment = state.attachmentUploadingBySession[sessionId] === true;
  const attachmentError = state.attachmentErrorBySession[sessionId] ?? null;
  const targetPlaceholder = placeholderSessionLabel ?? sessionId;

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const pastedFiles = collectPastedFiles(event);
    if (pastedFiles.length === 0) return;
    event.preventDefault();
    void uploadComposerFiles(store, sessionId, pastedFiles);
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) void uploadComposerFiles(store, sessionId, files);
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
      vault.resetVault();
      store.clearPendingAttachments(sessionId);
      store.clearPendingVaultChips(sessionId);
      if (steerMode) setSteerMode(false);
    }
  }

  function handleToggleVoiceSettings() {
    const next = !voiceSettingsOpen;
    setVoiceSettingsOpen(next);
    if (next) {
      void store.loadVoiceEngineConfig();
      void store.loadVoiceHistory();
    }
  }

  function handleDictateClick() {
    if (!isDictating) {
      void store.startDictation();
      return;
    }
    void store.stopDictation().then((transcript) => {
      if (transcript) setPrompt((prev) => appendComposerTranscript(prev, transcript));
    });
  }

  return (
    <>
      <ComposerAuxPanels
        sessionId={sessionId}
        resolvedTarget={resolvedTarget}
        steerMode={steerMode}
        showLiveVoicePanel={showLiveVoicePanel}
        voiceSettingsOpen={voiceSettingsOpen}
        appState={appState}
        state={state}
        store={store}
        attachmentError={attachmentError}
        vaultOpen={vault.vaultOpen}
        vaultQuery={vault.vaultQuery}
        vaultFilterTab={vault.vaultFilterTab}
        selectedVaultItemIds={selectedVaultItemIds}
        selectedVaultSecretIds={selectedVaultSecretIds}
        lightboxAttachment={lightboxAttachment}
        onAppendTranscript={(transcript) =>
          setPrompt((prev) => appendComposerTranscript(prev, transcript))
        }
        onCloseVoiceSettings={() => setVoiceSettingsOpen(false)}
        onVaultQueryChange={vault.setVaultQuery}
        onVaultFilterTabChange={vault.setVaultFilterTab}
        onApplyVaultSelection={vault.applyVaultSelection}
        onCloseVault={vault.handleCloseVault}
        onCloseLightbox={() => setLightboxAttachment(null)}
      />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void dispatch();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!dragActive) setDragActive(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragActive(false);
        }}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col gap-2 rounded-xl border bg-card/85 px-2.5 pt-2.5 pb-2 shadow-lg backdrop-blur-xl transition-all focus-within:border-foreground/25 focus-within:ring-2 focus-within:ring-ring/20 sm:px-3",
          dragActive ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-foreground/10",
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

        <ComposerControlsConnector
          session={session}
          isConnLive={isConnLive}
          activeTurnRunning={activeTurnRunning}
          busyAction={state.busyAction}
          store={store}
        />

        <ComposerAttachmentStrip
          attachments={attachments}
          blobUrlById={state.attachmentBlobUrlById}
          uploading={uploadingAttachment}
          onPreview={(att) => setLightboxAttachment(att)}
          onRemove={(attachmentId) => store.removePendingAttachment(sessionId, attachmentId)}
        />

        <VaultChipsStrip
          chips={vaultChips}
          onRemove={(chipKey) => store.removePendingVaultChip(sessionId, chipKey)}
        />

        <Textarea
          aria-label="Send command or @mention prompt"
          value={prompt}
          onChange={(event) => vault.handlePromptChange(event.target.value)}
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
          voiceSettingsOpen={voiceSettingsOpen}
          vaultOpen={vault.vaultOpen}
          steerMode={steerMode}
          uploadingAttachment={uploadingAttachment}
          canSubmit={prompt.trim().length > 0 || attachments.length > 0 || vaultChips.length > 0}
          busy={busy}
          activeTurnRunning={activeTurnRunning}
          interruptBusy={state.busyAction === `interrupt:${sessionId}`}
          defaultTargetLabel={defaultTargetLabel}
          onChangeTarget={setTarget}
          onAttachClick={() => fileInputRef.current?.click()}
          onToggleVault={vault.handleToggleVault}
          onDictateClick={handleDictateClick}
          onToggleVoiceSettings={handleToggleVoiceSettings}
          onToggleLiveVoice={() => store.toggleLiveVoiceMode()}
          onToggleSteer={() => setSteerMode((prev) => !prev)}
          {...(onInterruptTurn ? { onInterruptTurn } : {})}
        />
      </form>
    </>
  );
}
