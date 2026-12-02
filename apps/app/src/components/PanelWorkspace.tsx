// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, EmptyState, Textarea, cn, focusRing } from "@repo/ui";
import { Suspense, lazy, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type QueuedPromptRecord,
  type SendMode,
  type VoiceSessionStatus,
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
import { TerminalPane, type TerminalViewMode } from "./TerminalPane.tsx";
import { VoiceModePanel } from "./VoiceModePanel.tsx";

const LazyDiffCheckpointsDrawer = lazy(() =>
  import("./DiffCheckpointsDrawer.tsx").then((m) => ({ default: m.DiffCheckpointsDrawer })),
);

export interface PanelWorkspaceProps {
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

function resolveVoiceButtonClass(voiceOpen: boolean, voiceStatus: VoiceSessionStatus): string {
  if (voiceStatus === "listening") {
    return "border-ok/30 bg-ok/15 text-ok";
  }
  if (voiceStatus === "transcribing") {
    return "border-info/30 bg-info/15 text-info";
  }
  if (voiceStatus === "speaking") {
    return "border-primary/30 bg-primary/15 text-primary";
  }
  if (voiceStatus === "error") {
    return "border-destructive/30 bg-destructive/12 text-destructive";
  }
  if (voiceOpen) {
    return "border-foreground/15 bg-foreground/10 text-foreground";
  }
  return "border-transparent text-muted-foreground hover:bg-foreground/8 hover:text-foreground";
}

function resolveVoiceIndicatorClass(voiceStatus: VoiceSessionStatus): string {
  switch (voiceStatus) {
    case "listening":
      return "bg-ok motion-safe:animate-pulse";
    case "transcribing":
      return "bg-info motion-safe:animate-pulse";
    case "speaking":
      return "bg-primary motion-safe:animate-pulse";
    case "error":
      return "bg-destructive";
    case "idle":
      return "bg-ok";
    default: {
      const exhaustive: never = voiceStatus;
      return exhaustive;
    }
  }
}

interface SessionComposerAreaProps {
  readonly sessionId: string;
  readonly mentionTargets: readonly string[];
  readonly busy: boolean;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onSend: (text: string, mode: SendMode) => Promise<boolean>;
}

function SessionComposerArea({
  sessionId,
  mentionTargets,
  busy,
  state,
  store,
  onSend,
}: SessionComposerAreaProps) {
  const [prompt, setPrompt] = useState("");
  const [target, setTarget] = useState("");
  const [steerMode, setSteerMode] = useState(false);
  const resolvedTarget = target && mentionTargets.includes(target) ? target : "";
  const voiceActive = state.voiceOpen || state.voiceStatus !== "idle";

  async function dispatch() {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    const mode: SendMode = steerMode ? "immediate" : "auto";
    const text =
      resolvedTarget && !trimmed.startsWith("@") ? `${resolvedTarget} ${trimmed}` : trimmed;
    if (state.voiceOpen && state.autoSpeakReplies) {
      store.registerVoiceTurnForReply(sessionId);
    }
    const ok = await onSend(text, mode);
    if (ok) {
      setPrompt("");
      if (steerMode) setSteerMode(false);
    }
  }

  return (
    <>
      {state.voiceOpen ? (
        <VoiceModePanel
          health={state.voiceHealth}
          healthLoading={state.voiceHealthLoading}
          status={state.voiceStatus}
          error={state.voiceError}
          transcript={state.voiceTranscript}
          engineMeta={state.voiceEngineMeta}
          levels={state.voiceLevels}
          selectedVoiceId={state.selectedVoiceId}
          selectedTtsModel={state.selectedTtsModel}
          autoSend={state.autoSendVoice}
          autoSpeakReplies={state.autoSpeakReplies}
          onStartListening={() => {
            void store.startVoiceListening();
          }}
          onStopAndTranscribe={() => {
            void (async () => {
              const transcript = await store.stopVoiceListening({
                sessionId,
                targetPrefix: resolvedTarget,
                steerMode,
              });
              if (transcript && !state.autoSendVoice) {
                setPrompt((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
              }
            })();
          }}
          onCancelActivity={() => {
            store.cancelVoiceActivity();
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
            store.closeVoiceMode();
          }}
        />
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void dispatch();
        }}
        className="flex flex-col gap-2 rounded-xl border border-foreground/10 bg-card/75 px-3 pt-2.5 pb-2 shadow-lg backdrop-blur-xl transition-all focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-ring/25"
      >
        <Textarea
          aria-label="Send command or @mention prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder={
            resolvedTarget
              ? `Message ${resolvedTarget}...`
              : `Message ${sessionId} or @mention an agent...`
          }
          rows={2}
          className="min-h-11 resize-none border-0 bg-transparent px-1 py-0.5 font-mono text-sm placeholder:text-muted-foreground/60 focus-visible:ring-0 focus-visible:ring-offset-0"
        />

        <div className="flex items-center justify-between gap-2 border-t border-foreground/8 pt-2">
          <div className="relative inline-flex min-w-0 shrink items-center">
            <select
              aria-label="Mention target"
              value={resolvedTarget}
              onChange={(event) => setTarget(event.target.value)}
              className={cn(
                focusRing,
                "h-11 max-w-28 appearance-none truncate rounded-full border border-foreground/10 bg-foreground/5 py-0 pr-7 pl-3 font-mono text-xs leading-none text-foreground transition-colors hover:bg-foreground/8 sm:h-7 sm:max-w-44",
              )}
            >
              <option value="">Session</option>
              {mentionTargets.map((mention) => (
                <option key={mention} value={mention}>
                  {mention}
                </option>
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
              className="pointer-events-none absolute right-2.5 size-3 text-muted-foreground"
            >
              <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
            </svg>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-label="Voice"
              aria-pressed={state.voiceOpen}
              title={state.voiceOpen ? "Hide Voice Mode" : "Open Voice Mode"}
              onClick={() => store.toggleVoiceMode()}
              className={cn(
                focusRing,
                "inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors sm:h-7 sm:min-w-0",
                resolveVoiceButtonClass(state.voiceOpen, state.voiceStatus),
              )}
            >
              {voiceActive ? (
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    resolveVoiceIndicatorClass(state.voiceStatus),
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
              <span className="hidden sm:inline">Voice</span>
            </button>

            <button
              type="button"
              aria-pressed={steerMode}
              onClick={() => setSteerMode((prev) => !prev)}
              className={cn(
                focusRing,
                "inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium transition-colors sm:h-7",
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
              className="h-11 shrink-0 whitespace-nowrap rounded-full px-3 text-xs shadow-sm sm:h-7 sm:px-3.5"
              disabled={!prompt.trim()}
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
      </form>
    </>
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
  readonly showDiff: boolean;
  readonly alive: boolean;
  readonly isRootSession: boolean;
  readonly archived: boolean;
  readonly stopLoading: boolean;
  readonly archiveLoading: boolean;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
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
  showDiff,
  alive,
  isRootSession,
  archived,
  stopLoading,
  archiveLoading,
  onChangeViewMode,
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
        <div
          role="group"
          aria-label="Terminal view mode"
          className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
        >
          <button
            type="button"
            aria-pressed={viewMode === "clean"}
            onClick={() => onChangeViewMode("clean")}
            className={cn(
              focusRing,
              "min-h-9 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors sm:h-6 sm:min-h-0",
              viewMode === "clean"
                ? "bg-card/90 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Clean
          </button>
          <button
            type="button"
            aria-pressed={viewMode === "raw"}
            onClick={() => onChangeViewMode("raw")}
            className={cn(
              focusRing,
              "min-h-9 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors sm:h-6 sm:min-h-0",
              viewMode === "raw"
                ? "bg-card/90 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Raw
          </button>
        </div>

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

export function PanelWorkspace({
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
  const streamEntry = state.streamBuffers[activeSession.id];
  const terminalOutput = streamEntry?.authoritative
    ? streamEntry.text
    : `${activeSession.recentOutput}${streamEntry?.text ?? ""}`;
  const isRootSession = activeSession.parentId === null;
  const oscState = normalizeOscState(activeSession);
  const mentionTargets = [
    "@claude",
    "@codex",
    "@agy",
    ...snapshot.nodes.filter((n) => n.online).map((n) => `@${n.id}`),
  ];
  const checkpoints = state.checkpointsBySession[activeSession.id] ?? [];
  const sessionDiff = state.diffBySession[activeSession.id] ?? null;
  const queuedPrompts = activeSession.queuedPrompts ?? [];
  const permissionMode = activeSession.permissionMode ?? "supervised";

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
        showDiff={showDiff}
        alive={activeSession.alive}
        isRootSession={isRootSession}
        archived={activeSession.archived}
        stopLoading={state.busyAction === `stop:${activeSession.id}`}
        archiveLoading={state.busyAction === `archive:${activeSession.id}`}
        onChangeViewMode={setViewMode}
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
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TerminalPane
            output={terminalOutput}
            lineCount={activeSession.lineCount}
            alive={activeSession.alive}
            viewMode={viewMode}
            onChangeViewMode={setViewMode}
          />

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
                mentionTargets={mentionTargets}
                busy={state.busyAction === `send:${activeSession.id}`}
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
