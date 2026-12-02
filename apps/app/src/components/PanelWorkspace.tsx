// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, EmptyState, Textarea, cn } from "@repo/ui";
import { Suspense, lazy, useCallback, useRef, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type SpeechDictationHandle,
  isSpeechRecognitionSupported,
  startSpeechDictation,
} from "../speech.ts";
import {
  type QueuedPromptRecord,
  type SendMode,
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

interface PromptQueueChipsProps {
  readonly sessionId: string;
  readonly queuedPrompts: readonly QueuedPromptRecord[];
  readonly busyAction: string | null;
  readonly onSteer: (queueId: string) => void;
  readonly onRemove: (queueId: string) => void;
}

function PromptQueueChips({
  sessionId,
  queuedPrompts,
  busyAction,
  onSteer,
  onRemove,
}: PromptQueueChipsProps) {
  if (queuedPrompts.length === 0) return null;

  return (
    <ul aria-label="Queued prompts" className="mb-1.5 flex flex-col gap-1">
      {queuedPrompts.map((item, index) => (
        <li
          key={item.id}
          className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-card/60 px-2.5 py-1 text-xs"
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
              className="min-h-11 px-2 text-xs text-primary sm:h-6 sm:min-h-0"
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
              className="min-h-11 px-2 text-xs text-muted-foreground hover:text-destructive sm:size-6 sm:min-h-0 sm:p-0"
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

interface SessionComposerProps {
  readonly sessionId: string;
  readonly mentionTargets: readonly string[];
  readonly busy: boolean;
  readonly onSend: (text: string, mode: SendMode) => Promise<boolean>;
}

function SessionComposer({ sessionId, mentionTargets, busy, onSend }: SessionComposerProps) {
  const [prompt, setPrompt] = useState("");
  const [listening, setListening] = useState(false);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const speechRef = useRef<SpeechDictationHandle | null>(null);
  const speechSupported = isSpeechRecognitionSupported();

  const composerCleanupRef = useCallback((node: HTMLFormElement | null) => {
    if (!node) return;
    return () => {
      speechRef.current?.stop();
      speechRef.current = null;
    };
  }, []);

  async function dispatch(mode: SendMode) {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    const ok = await onSend(trimmed, mode);
    if (ok) setPrompt("");
  }

  function handleToggleDictation() {
    if (listening) {
      speechRef.current?.stop();
      speechRef.current = null;
      setListening(false);
      return;
    }
    setSpeechError(null);
    const handle = startSpeechDictation({
      onTranscript: (transcript) => {
        setPrompt((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
      },
      onEnd: () => {
        speechRef.current = null;
        setListening(false);
      },
      onError: (reason) => {
        speechRef.current = null;
        setListening(false);
        setSpeechError(`Voice dictation failed: ${reason}`);
      },
    });
    if (handle) {
      speechRef.current = handle;
      setListening(true);
    }
  }

  return (
    <form
      ref={composerCleanupRef}
      onSubmit={(event) => {
        event.preventDefault();
        void dispatch("auto");
      }}
      className="flex flex-col gap-1.5 rounded-xl border border-border bg-card/90 p-2.5 shadow-sm"
    >
      {speechError ? (
        <Alert variant="warn" className="py-1.5 text-xs">
          {speechError}
        </Alert>
      ) : null}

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
        placeholder={`Message ${sessionId} or @mention an agent...`}
        rows={2}
        className="min-h-12 resize-none border-0 bg-transparent px-1 py-0.5 font-mono text-sm focus-visible:ring-0 focus-visible:ring-offset-0"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {mentionTargets.map((mention) => (
            <Button
              key={mention}
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 px-2 font-mono text-xs text-muted-foreground hover:text-foreground sm:h-7 sm:min-h-0"
              onClick={() => setPrompt((prev) => (prev ? `${prev} ${mention} ` : `${mention} `))}
            >
              {mention}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {speechSupported ? (
            <Button
              type="button"
              variant={listening ? "destructive" : "ghost"}
              size="sm"
              className="min-h-11 px-2.5 text-xs sm:h-7 sm:min-h-0"
              onClick={handleToggleDictation}
            >
              {listening ? "Stop Mic" : "Dictate"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-11 sm:h-7 sm:min-h-0"
            disabled={!prompt.trim()}
            loading={busy}
            onClick={() => {
              void dispatch("immediate");
            }}
          >
            Steer
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            className="min-h-11 sm:h-7 sm:min-h-0"
            disabled={!prompt.trim()}
            loading={busy}
          >
            Send
          </Button>
        </div>
      </div>
    </form>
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
        <EmptyState title="Select or create a project to open its root session">
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="min-h-11 sm:min-h-8"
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
      <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-1">
        <div className="flex min-w-0 items-center gap-2 overflow-hidden">
          <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
            <span className="truncate font-semibold text-foreground">{projectLabel}</span>
            <span className="text-muted-foreground/50">/</span>
            <span className="truncate text-muted-foreground">
              {isRootSession ? "root" : activeSession.id}
            </span>
          </div>
          <HarnessTag harness={activeSession.harness} />
          {activeSession.branch ? (
            <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">
              {activeSession.branch}
            </span>
          ) : null}
          <span className="hidden font-mono text-xs text-muted-foreground md:inline">
            mode:{permissionMode}
          </span>
          <OscStatusBadge state={oscState} />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={showDiff}
            title="Toggle Diff & Checkpoints (⌘D)"
            className={cn(
              "min-h-11 px-2.5 text-xs sm:h-7 sm:min-h-0",
              showDiff && "bg-accent text-accent-foreground",
            )}
            onClick={onToggleDiff}
          >
            Diff
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2.5 text-xs sm:h-7 sm:min-h-0"
            onClick={() => setSpawnOpen(true)}
          >
            + Sub-Agent
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2 text-xs text-muted-foreground hover:text-destructive sm:h-7 sm:min-h-0"
            disabled={!activeSession.alive}
            loading={state.busyAction === `stop:${activeSession.id}`}
            onClick={() => {
              void store.runAction(
                `stop:${activeSession.id}`,
                `/api/sessions/${encodeURIComponent(activeSession.id)}/stop`,
                {},
                `Stopped session ${activeSession.id}`,
              );
            }}
          >
            Stop
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 px-2 text-xs text-muted-foreground sm:h-7 sm:min-h-0"
            disabled={isRootSession || activeSession.archived}
            loading={state.busyAction === `archive:${activeSession.id}`}
            onClick={() => {
              void store.runAction(
                `archive:${activeSession.id}`,
                `/api/sessions/${encodeURIComponent(activeSession.id)}/archive`,
                {},
                `Archived session ${activeSession.id}`,
              );
            }}
          >
            Archive
          </Button>
        </div>
      </div>

      {activeSession.oscMessage ? (
        <div
          role={oscState === "blocked" ? "alert" : "status"}
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-border border-l-2 px-4 py-1.5 font-mono text-xs text-foreground",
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
          />

          <div className="shrink-0 px-3 pt-1 pb-3 sm:px-4 sm:pb-4">
            <PromptQueueChips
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

            <SessionComposer
              key={activeSession.id}
              sessionId={activeSession.id}
              mentionTargets={mentionTargets}
              busy={state.busyAction === `send:${activeSession.id}`}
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
