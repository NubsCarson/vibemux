// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Multi-pane workspaces split up to four panes and close safely down to one"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { Button, EmptyState, Input, cn, focusRing } from "@repo/ui";
import { useCallback, useMemo, useState } from "react";
import { type AppState } from "../../gen/app.effect.vibe";
import {
  type ControlPlaneState,
  type ControlPlaneStore,
  resolveSessionTerminalOutput,
} from "../controlPlaneStore.ts";
import {
  type AttachmentRecord,
  type ConnectedSnapshot,
  type GitDiffScope,
  type PreviewUrlEntry,
  type ProjectScript,
  type ProposedPlanItem,
  type QueuedPromptRecord,
  type SendMode,
  type SessionCheckpointRecord,
  type SessionPeekResponse,
  type SessionRecord,
  type StructuredItem,
  type StructuredTurn,
  type TerminalViewMode,
  buildComposerRouteGroups,
  formatProjectLabel,
  normalizeOscState,
  resolveActiveSession,
} from "../types.ts";
import { AgentPeekDrawer } from "./AgentPeekDrawer.tsx";
import { DeferredInteractiveTerminalPane } from "./DeferredInteractiveTerminalPane.tsx";
import { DiffCheckpointsDrawer } from "./DiffCheckpointsDrawer.tsx";
import { InlineApprovalCard } from "./InlineApprovalCard.tsx";
import { ProjectScriptsMenu } from "./ProjectScriptsMenu.tsx";
import { SessionComposerArea, ViewModeToggle } from "./SessionComposer.tsx";
import {
  AlwaysResumeToggle,
  ChildAlertsStrip,
  DevServerChips,
  SessionResumeBanner,
} from "./SessionV043Controls.tsx";
import {
  AgentsStatusRail,
  HarnessTag,
  OfflinePanelState,
  OscStatusBadge,
} from "./StatusPrimitives.tsx";
import { SpawnSubAgentDialog } from "./SpawnSubAgentDialog.tsx";
import { StructuredTimeline } from "./StructuredTimeline.tsx";
import { TerminalPane } from "./TerminalPane.tsx";
import { WebPreviewPane } from "./WebPreviewPane.tsx";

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

const EMPTY_ATTACHMENTS: readonly AttachmentRecord[] = [];
const EMPTY_CHECKPOINTS: readonly SessionCheckpointRecord[] = [];
const EMPTY_PREVIEW_URLS: readonly PreviewUrlEntry[] = [];
const EMPTY_TURNS: readonly StructuredTurn[] = [];
const EMPTY_ITEMS: readonly StructuredItem[] = [];
const EMPTY_SCRIPTS: readonly ProjectScript[] = [];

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
              className="min-h-11 whitespace-nowrap rounded-full px-2 text-xs text-foreground transition-colors hover:bg-foreground/8 sm:h-6 sm:min-h-0"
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
  const splitStructured = session.runnerMode === "structured";
  const splitTurns = state.turnsBySession[session.id] ?? EMPTY_TURNS;
  const splitItems = state.itemsBySession[session.id] ?? EMPTY_ITEMS;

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
        <DeferredInteractiveTerminalPane
          key={`split:${session.id}`}
          sessionId={session.id}
          store={store}
          alive={session.alive}
          fontSize={fontSize}
          ariaLabel="Split interactive VT100 terminal"
        />
      ) : splitViewMode === "clean" && splitStructured ? (
        <StructuredTimeline
          sessionId={session.id}
          harness={session.harness}
          {...(session.interactionMode ? { interactionMode: session.interactionMode } : {})}
          turns={splitTurns}
          items={splitItems}
          loading={state.turnsLoadingBySession[session.id] === true}
          busyAction={state.busyAction}
          ariaLabel="Split structured session timeline"
          onBrowseHistory={store.markBrowsingHistory}
          onFollowBottom={store.markFollowBottom}
          onRevertTurn={(turn) => {
            void store.rollbackSession(session.id, turn, true);
          }}
          onOpenFileDiff={(checkpointTurn) => {
            void store.loadSessionDiff(session.id, {
              scope: checkpointTurn !== undefined ? "turn" : "unstaged",
              ...(checkpointTurn !== undefined ? { toTurn: checkpointTurn } : {}),
            });
          }}
          onResolveApproval={(requestId, request) => {
            void store.resolveSessionApproval(session.id, requestId, request);
          }}
          onImplementPlan={(planId, target) => {
            void store.implementSessionPlan(session.id, planId, target);
          }}
          onRevisePlan={(plan) => {
            setSplitPrompt(`Revise plan ${plan.planId}: `);
          }}
        />
      ) : (
        <TerminalPane
          resetKey={`split:${session.id}`}
          output={output}
          lineCount={session.lineCount}
          alive={session.alive}
          viewMode={splitViewMode}
          ariaLabel="Split session terminal output"
          sessionAttachments={state.sessionAttachmentsBySession[session.id] ?? EMPTY_ATTACHMENTS}
          attachmentBlobUrlById={state.attachmentBlobUrlById}
          onChangeViewMode={setSplitViewMode}
          onBrowseHistory={store.markBrowsingHistory}
          onFollowBottom={store.markFollowBottom}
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
  readonly session: SessionRecord;
  readonly projectId: string;
  readonly projectLabel: string;
  readonly sessionLabel: string;
  readonly harness: string;
  readonly branch: string | null;
  readonly permissionMode: string;
  readonly oscState: ReturnType<typeof normalizeOscState>;
  readonly viewMode: TerminalViewMode;
  readonly searchOpen: boolean;
  readonly splitOpen: boolean;
  readonly previewOpen: boolean;
  readonly showDiff: boolean;
  readonly alive: boolean;
  readonly isRootSession: boolean;
  readonly archived: boolean;
  readonly stopLoading: boolean;
  readonly archiveLoading: boolean;
  readonly closeLoading: boolean;
  readonly alwaysResumeLoading: boolean;
  readonly projectScripts: readonly ProjectScript[];
  readonly projectScriptsLoading: boolean;
  readonly busyAction: string | null;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
  readonly onToggleSearch: () => void;
  readonly onToggleSplit: () => void;
  readonly onTogglePreview: () => void;
  readonly onToggleDiff: () => void;
  readonly onToggleAlwaysResume: (enabled: boolean) => void;
  readonly onLoadProjectScripts: () => void;
  readonly onRunProjectScript: (scriptId: string) => void;
  readonly onOpenSpawn: () => void;
  readonly onStop: () => void;
  readonly onCloseSession: () => void;
  readonly onArchive: () => void;
}

function WorkspaceHeader({
  session,
  projectId,
  projectLabel,
  sessionLabel,
  harness,
  branch,
  permissionMode,
  oscState,
  viewMode,
  searchOpen,
  splitOpen,
  previewOpen,
  showDiff,
  alive,
  isRootSession,
  archived,
  stopLoading,
  archiveLoading,
  closeLoading,
  alwaysResumeLoading,
  projectScripts,
  projectScriptsLoading,
  busyAction,
  onChangeViewMode,
  onToggleSearch,
  onToggleSplit,
  onTogglePreview,
  onToggleDiff,
  onToggleAlwaysResume,
  onLoadProjectScripts,
  onRunProjectScript,
  onOpenSpawn,
  onStop,
  onCloseSession,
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

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
        <ViewModeToggle viewMode={viewMode} onChangeViewMode={onChangeViewMode} />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Search terminal"
          aria-pressed={searchOpen}
          title="Find in terminal transcript (⌘F)"
          className={cn(
            "min-h-11 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
            searchOpen && "bg-foreground/10 text-foreground",
          )}
          onClick={onToggleSearch}
        >
          Search
        </Button>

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

        <ProjectScriptsMenu
          projectId={projectId}
          scripts={projectScripts}
          loading={projectScriptsLoading}
          busyAction={busyAction}
          onLoadScripts={onLoadProjectScripts}
          onRunScript={onRunProjectScript}
        />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={previewOpen}
          title={previewOpen ? "Close live web preview (⌘B)" : "Open live web preview side-by-side (⌘B)"}
          className={cn(
            "min-h-11 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
            previewOpen && "bg-foreground/10 text-foreground",
          )}
          onClick={onTogglePreview}
        >
          Preview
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
        <AlwaysResumeToggle
          session={session}
          busy={alwaysResumeLoading}
          onToggle={onToggleAlwaysResume}
        />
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
        {!isRootSession && !archived ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close session"
            title="Soft-close session with grace period (undoable)"
            className="min-h-11 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:h-7 sm:min-h-0"
            loading={closeLoading}
            onClick={onCloseSession}
          >
            Close
          </Button>
        ) : null}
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
  readonly searchOpen: boolean;
  readonly splitActive: boolean;
  readonly terminalFontSize: number;
  readonly onCloseSearch: () => void;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
  readonly onOpenFileDiff: (checkpointTurn?: number, filePath?: string) => void;
}

function PrimaryWorkspacePane({
  snapshot,
  appState,
  state,
  store,
  activeSession,
  viewMode,
  searchOpen,
  splitActive,
  terminalFontSize,
  onCloseSearch,
  onChangeViewMode,
  onOpenFileDiff,
}: PrimaryWorkspacePaneProps) {
  const [draftBySession, setDraftBySession] = useState<Readonly<Record<string, string>>>({});
  const terminalOutput = resolveSessionTerminalOutput(state, activeSession);
  const routeGroups = useMemo(() => buildComposerRouteGroups(snapshot), [snapshot]);
  const queuedPrompts = activeSession.queuedPrompts ?? [];
  const primarySelectableSessions = snapshot.sessions.filter(
    (s) => !s.archived || s.id === activeSession.id,
  );
  const isStructured = activeSession.runnerMode === "structured";
  const turns = state.turnsBySession[activeSession.id] ?? EMPTY_TURNS;
  const items = state.itemsBySession[activeSession.id] ?? EMPTY_ITEMS;
  const turnsLoading = state.turnsLoadingBySession[activeSession.id] === true;
  const activeTurnRunning =
    isStructured && turns.some((t) => t.status === "running" || t.status === "waiting");
  const draftPrompt = draftBySession[activeSession.id] ?? "";

  const handleRevisePlan = useCallback(
    (plan: ProposedPlanItem) => {
      setDraftBySession((prev) => ({
        ...prev,
        [activeSession.id]: `Please revise plan (${plan.planId}): `,
      }));
    },
    [activeSession.id],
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
        <DeferredInteractiveTerminalPane
          key={activeSession.id}
          sessionId={activeSession.id}
          store={store}
          alive={activeSession.alive}
          fontSize={terminalFontSize}
        />
      ) : viewMode === "clean" && isStructured ? (
        <StructuredTimeline
          sessionId={activeSession.id}
          harness={activeSession.harness}
          {...(activeSession.interactionMode ? { interactionMode: activeSession.interactionMode } : {})}
          turns={turns}
          items={items}
          loading={turnsLoading}
          busyAction={state.busyAction}
          searchOpen={searchOpen}
          onCloseSearch={onCloseSearch}
          onBrowseHistory={store.markBrowsingHistory}
          onFollowBottom={store.markFollowBottom}
          onRevertTurn={(checkpointTurn) => {
            void store.rollbackSession(activeSession.id, checkpointTurn, true);
          }}
          onOpenFileDiff={onOpenFileDiff}
          onResolveApproval={(requestId, request) => {
            void store.resolveSessionApproval(activeSession.id, requestId, request);
          }}
          onImplementPlan={(planId, target) => {
            void store.implementSessionPlan(activeSession.id, planId, target);
          }}
          onRevisePlan={handleRevisePlan}
        />
      ) : (
        <TerminalPane
          resetKey={activeSession.id}
          output={terminalOutput}
          lineCount={activeSession.lineCount}
          alive={activeSession.alive}
          viewMode={viewMode}
          searchOpen={searchOpen}
          sessionAttachments={state.sessionAttachmentsBySession[activeSession.id] ?? EMPTY_ATTACHMENTS}
          attachmentBlobUrlById={state.attachmentBlobUrlById}
          onCloseSearch={onCloseSearch}
          onChangeViewMode={onChangeViewMode}
          onBrowseHistory={store.markBrowsingHistory}
          onFollowBottom={store.markFollowBottom}
        />
      )}

      <div className="shrink-0 px-3 pt-1 pb-3 sm:px-6 sm:pb-5">
        <div className="mx-auto w-full max-w-3xl">
          {state.pendingApprovals
            .filter((approval) => approval.sessionId === activeSession.id)
            .map((approval) => (
              <div key={approval.id} className="mb-2">
                <InlineApprovalCard
                  approval={approval}
                  busy={state.busyAction === `approval:${activeSession.id}:${approval.id}`}
                  onRespond={(req) => {
                    void store.respondPendingApproval(activeSession.id, req);
                  }}
                />
              </div>
            ))}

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
            session={activeSession}
            activeTurnRunning={activeTurnRunning}
            routeGroups={routeGroups}
            busy={state.busyAction === `send:${activeSession.id}`}
            appState={appState}
            state={state}
            store={store}
            promptValue={draftPrompt}
            onPromptValueChange={(next) => {
              setDraftBySession((prev) => ({ ...prev, [activeSession.id]: next }));
            }}
            onInterruptTurn={() => {
              void store.interruptSession(activeSession.id);
            }}
            onSend={async (text, steerMode) => {
              const mode: SendMode = steerMode ? "immediate" : "auto";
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

function useWorkspaceDiffHandlers(
  activeSessionId: string,
  activeProjectId: string,
  store: ControlPlaneStore,
) {
  const onRefresh = useCallback(
    (fromTurn?: number, toTurn?: number, scope?: GitDiffScope) => {
      if (!activeSessionId) return;
      void store.loadSessionDiff(activeSessionId, {
        ...(scope ? { scope } : {}),
        ...(fromTurn !== undefined ? { fromTurn } : {}),
        ...(toTurn !== undefined ? { toTurn } : {}),
      });
      if (activeProjectId) void store.loadProjectDiffFiles(activeProjectId);
      void store.loadGitShipStatus(activeSessionId);
    },
    [activeProjectId, activeSessionId, store],
  );

  const onRollback = useCallback(
    (turn: number, rollbackConversation?: boolean) => {
      if (!activeSessionId) return;
      void store.rollbackSession(activeSessionId, turn, rollbackConversation);
    },
    [activeSessionId, store],
  );

  const onRestoreCheckpoint = useCallback(
    (checkpointId: string, rollbackConversation?: boolean) => {
      if (!activeSessionId) return;
      void store.restoreSessionCheckpoint(activeSessionId, checkpointId, {
        ...(rollbackConversation !== undefined ? { rollbackConversation } : {}),
      });
    },
    [activeSessionId, store],
  );

  const onRunFileAction = useCallback(
    (path: string, action: "stage" | "unstage" | "revert") => {
      if (!activeProjectId) return;
      void store.runProjectDiffFileAction(activeProjectId, path, action);
    },
    [activeProjectId, store],
  );

  const onSendReviewPrompt = useCallback(
    async (promptText: string) => {
      if (!activeSessionId) return false;
      const res = await store.runAction(
        `send:${activeSessionId}`,
        `/api/sessions/${encodeURIComponent(activeSessionId)}/send`,
        { text: promptText, submit: true, mode: "auto" },
        `Sent diff review comments to ${activeSessionId}`,
      );
      return res.ok;
    },
    [activeSessionId, store],
  );

  const onGenerateGitMessage = useCallback(
    (kind: "commit" | "pr") => store.generateGitShipMessage(activeSessionId, kind),
    [activeSessionId, store],
  );

  const onRunGitShip = useCallback(
    (request: Parameters<ControlPlaneStore["runGitShip"]>[1]) =>
      store.runGitShip(activeSessionId, request),
    [activeSessionId, store],
  );

  return {
    onRefresh,
    onRollback,
    onRestoreCheckpoint,
    onRunFileAction,
    onSendReviewPrompt,
    onGenerateGitMessage,
    onRunGitShip,
  };
}

function WorkspaceDiffInspector({
  activeSession,
  state,
  diffHandlers,
  onClose,
}: {
  readonly activeSession: SessionRecord;
  readonly state: ControlPlaneState;
  readonly diffHandlers: ReturnType<typeof useWorkspaceDiffHandlers>;
  readonly onClose: () => void;
}) {
  const checkpoints = state.checkpointsBySession[activeSession.id] ?? EMPTY_CHECKPOINTS;
  const sessionDiff = state.diffBySession[activeSession.id] ?? null;
  const projectDiffFiles = state.projectDiffFilesByProject[activeSession.projectId]?.files;
  const diffScope = state.diffScopeBySession[activeSession.id] ?? sessionDiff?.scope ?? "unstaged";
  const gitShipStatus = state.gitShipStatusBySession[activeSession.id] ?? null;
  const gitShipLoading = state.gitShipLoadingBySession[activeSession.id] === true;
  const gitShipProgress = state.gitShipProgressBySession[activeSession.id];
  const gitShipLastResult = state.gitShipLastResultBySession[activeSession.id] ?? null;
  const gitShipError = state.gitShipErrorBySession[activeSession.id] ?? null;
  return (
    <DiffCheckpointsDrawer
      key={activeSession.id}
      sessionId={activeSession.id}
      projectId={activeSession.projectId}
      checkpoints={checkpoints}
      diff={sessionDiff}
      {...(projectDiffFiles ? { projectDiffFiles } : {})}
      diffScope={diffScope}
      isStructuredSession={activeSession.runnerMode === "structured"}
      loading={state.diffLoading || state.projectDiffFilesLoading}
      busyAction={state.busyAction}
      rollbackError={state.rollbackError}
      gitShipStatus={gitShipStatus}
      gitShipLoading={gitShipLoading}
      {...(gitShipProgress ? { gitShipProgress } : {})}
      gitShipLastResult={gitShipLastResult}
      gitShipError={gitShipError}
      onRefresh={diffHandlers.onRefresh}
      onRollback={diffHandlers.onRollback}
      onRestoreCheckpoint={diffHandlers.onRestoreCheckpoint}
      onRunFileAction={diffHandlers.onRunFileAction}
      onSendReviewPrompt={diffHandlers.onSendReviewPrompt}
      onGenerateGitMessage={diffHandlers.onGenerateGitMessage}
      onRunGitShip={diffHandlers.onRunGitShip}
      onClose={onClose}
    />
  );
}

function WorkspaceOscBanner({
  oscMessage,
  oscState,
}: {
  readonly oscMessage: string;
  readonly oscState: ReturnType<typeof normalizeOscState>;
}) {
  if (!oscMessage) return null;
  return (
    <div
      role={oscState === "blocked" ? "alert" : "status"}
      className={cn(
        "flex shrink-0 items-center gap-2 border-b border-foreground/8 border-l-2 px-4 py-1.5 font-mono text-xs text-foreground backdrop-blur-sm sm:px-6",
        oscState === "blocked"
          ? "border-l-warn bg-warn/10"
          : "border-l-foreground/25 bg-foreground/5",
      )}
    >
      <span className="truncate">{oscMessage}</span>
    </div>
  );
}

function useWorkspacePeek(store: ControlPlaneStore) {
  const [peekSessionId, setPeekSessionId] = useState<string | null>(null);
  const [peekData, setPeekData] = useState<SessionPeekResponse | null>(null);
  const [peekLoading, setPeekLoading] = useState(false);

  const loadPeek = useCallback(
    (targetId: string) => {
      setPeekLoading(true);
      void store.peekSession(targetId).then((res) => {
        setPeekData(res);
        setPeekLoading(false);
      });
    },
    [store],
  );

  const openPeek = useCallback(
    (targetId: string) => {
      setPeekSessionId(targetId);
      setPeekData(null);
      loadPeek(targetId);
    },
    [loadPeek],
  );

  const closePeek = useCallback(() => {
    setPeekSessionId(null);
    setPeekData(null);
    setPeekLoading(false);
  }, []);

  return { peekSessionId, peekData, peekLoading, openPeek, loadPeek, closePeek };
}

function useWorkspaceFindShortcut(
  setViewMode: (updater: (current: TerminalViewMode) => TerminalViewMode) => void,
  setSearchOpen: (open: boolean) => void,
) {
  return useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof window === "undefined") return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
          event.preventDefault();
          setViewMode((current) => (current === "terminal" ? "clean" : current));
          setSearchOpen(true);
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [setSearchOpen, setViewMode],
  );
}

function WorkspaceEmptyProjectState({ onOpenAddProject }: { readonly onOpenAddProject: () => void }) {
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

function WorkspaceV043Strips({
  activeSession,
  state,
  store,
  onInspectChild,
}: {
  readonly activeSession: SessionRecord;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onInspectChild: (childSessionId: string) => void;
}) {
  const activeResumeStatus = state.resumeStatusBySession[activeSession.id] ?? null;
  const activeDevServers = activeSession.devServers ?? [];
  const activeChildAlerts = activeSession.childAlerts ?? [];

  return (
    <>
      {activeDevServers.length > 0 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-foreground/8 bg-card/35 px-4 py-1.5 backdrop-blur-sm sm:px-6">
          <span className="font-mono text-xs text-muted-foreground">Ports</span>
          <DevServerChips
            devServers={activeDevServers}
            onOpenPreview={(url, label) => {
              store.openPreview({ url, label, sessionId: activeSession.id });
            }}
          />
        </div>
      ) : null}

      <SessionResumeBanner
        status={activeResumeStatus}
        busyAction={state.busyAction}
        onExecute={() => {
          void store.executeSessionResume(activeSession.id);
        }}
        onClear={() => {
          void store.clearSessionResume(activeSession.id);
        }}
      />

      <ChildAlertsStrip alerts={activeChildAlerts} onInspectChild={onInspectChild} />
    </>
  );
}

function WorkspaceModals({
  activeSession,
  snapshot,
  state,
  store,
  peek,
  spawnOpen,
  onSpawnOpenChange,
}: {
  readonly activeSession: SessionRecord;
  readonly snapshot: ConnectedSnapshot;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly peek: ReturnType<typeof useWorkspacePeek>;
  readonly spawnOpen: boolean;
  readonly onSpawnOpenChange: (open: boolean) => void;
}) {
  return (
    <>
      <AgentPeekDrawer
        sessionId={peek.peekSessionId}
        initialStatus={
          peek.peekSessionId
            ? (state.agentStatuses.find((a) => a.sessionId === peek.peekSessionId) ?? null)
            : null
        }
        peekData={peek.peekData}
        loading={peek.peekLoading}
        busyAction={state.busyAction}
        onRefreshPeek={peek.loadPeek}
        onPutPrompt={async (targetId, text) => (await store.putSessionPrompt(targetId, text, true)).ok}
        onRespondApproval={async (targetId, req) => (await store.respondPendingApproval(targetId, req)).ok}
        onFocusInMain={(targetId) => store.selectSession(targetId)}
        onClose={peek.closePeek}
      />

      <SpawnSubAgentDialog
        open={spawnOpen}
        onOpenChange={onSpawnOpenChange}
        snapshot={snapshot}
        busy={state.busyAction === `spawn:${activeSession.projectId}`}
        loadModelConnections={store.loadModelConnections}
        onSubmit={async (
          harness,
          mode,
          accountId,
          worktreePath,
          modelConnectionId,
          options,
        ) =>
          (
            await store.runAction(
              `spawn:${activeSession.projectId}`,
              "/api/sessions",
              {
                projectId: activeSession.projectId,
                parentId: activeSession.rootId || activeSession.id,
                harness,
                permissionMode: mode,
                ...(accountId ? { accountId } : {}),
                ...(modelConnectionId ? { modelConnectionId } : {}),
                ...(worktreePath ? { worktreePath } : {}),
                ...(options?.alwaysResume ? { alwaysResume: true } : {}),
                ...(options?.notifyOnCompletion ? { notifyOnCompletion: true } : {}),
              },
              `Spawned ${harness} sub-agent (${mode})`,
            )
          ).ok
        }
      />
    </>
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
  const [searchOpen, setSearchOpen] = useState(false);
  const peek = useWorkspacePeek(store);
  const findShortcutRef = useWorkspaceFindShortcut(setViewMode, setSearchOpen);

  const activeSession = state.snapshot.connected
    ? resolveActiveSession(state.snapshot, state.selectedSessionId, selectedProjectId)
    : undefined;
  const activeSessionId = activeSession?.id ?? "";
  const activeProjectId = activeSession?.projectId ?? "";

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
  }, []);

  const diffHandlers = useWorkspaceDiffHandlers(activeSessionId, activeProjectId, store);

  const handleToggleDiff = useCallback(() => {
    const nextOpen = !showDiff;
    onToggleDiff();
    if (nextOpen && activeProjectId) {
      void store.loadProjectDiffFiles(activeProjectId);
    }
  }, [activeProjectId, onToggleDiff, showDiff, store]);

  const handleOpenFileDiff = useCallback(
    (checkpointTurn?: number) => {
      if (!activeSessionId) return;
      if (!showDiff) onToggleDiff();
      if (activeProjectId) void store.loadProjectDiffFiles(activeProjectId);
      void store.loadSessionDiff(activeSessionId, {
        scope: checkpointTurn !== undefined ? "turn" : "unstaged",
        ...(checkpointTurn !== undefined ? { toTurn: checkpointTurn } : {}),
      });
      void store.loadGitShipStatus(activeSessionId);
    },
    [activeProjectId, activeSessionId, onToggleDiff, showDiff, store],
  );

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

  if (!activeSession) {
    return <WorkspaceEmptyProjectState onOpenAddProject={onOpenAddProject} />;
  }

  const activeProject = snapshot.projects.find((p) => p.id === activeSession.projectId);
  const projectLabel = activeProject ? formatProjectLabel(activeProject) : activeSession.projectId;
  const isRootSession = activeSession.parentId === null;
  const oscState = normalizeOscState(activeSession);
  const projectScripts = state.projectScriptsByProject[activeSession.projectId] ?? EMPTY_SCRIPTS;
  const projectScriptsLoading =
    state.projectScriptsLoadingByProject[activeSession.projectId] === true;
  const permissionMode = activeSession.permissionMode ?? "supervised";
  const terminalFontSize = state.configData?.config.terminal.fontSize ?? 13;
  const splitSession = state.splitOpen
    ? (snapshot.sessions.find((s) => s.id === state.splitSessionId) ?? activeSession)
    : null;
  const detectedPreviewUrls = state.previewUrlsBySession[activeSession.id] ?? EMPTY_PREVIEW_URLS;

  return (
    <div ref={findShortcutRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <WorkspaceHeader
        session={activeSession}
        projectId={activeSession.projectId}
        projectLabel={projectLabel}
        sessionLabel={isRootSession ? "root" : activeSession.id}
        harness={activeSession.harness}
        branch={activeSession.branch}
        permissionMode={permissionMode}
        oscState={oscState}
        viewMode={viewMode}
        searchOpen={searchOpen}
        splitOpen={state.splitOpen}
        previewOpen={state.previewOpen}
        showDiff={showDiff}
        alive={activeSession.alive}
        isRootSession={isRootSession}
        archived={activeSession.archived}
        stopLoading={state.busyAction === `stop:${activeSession.id}`}
        archiveLoading={state.busyAction === `archive:${activeSession.id}`}
        closeLoading={state.busyAction === `close-session:${activeSession.id}`}
        alwaysResumeLoading={state.busyAction === `always-resume:${activeSession.id}`}
        projectScripts={projectScripts}
        projectScriptsLoading={projectScriptsLoading}
        busyAction={state.busyAction}
        onChangeViewMode={setViewMode}
        onToggleSearch={() => {
          const next = !searchOpen;
          setSearchOpen(next);
          if (next && viewMode === "terminal") setViewMode("clean");
        }}
        onToggleSplit={() => {
          if (state.splitOpen) store.closeSplit();
          else store.openSplit();
        }}
        onTogglePreview={() => store.togglePreview(activeSession.id)}
        onToggleDiff={handleToggleDiff}
        onToggleAlwaysResume={(enabled) => {
          void store.setSessionAlwaysResume(activeSession.id, enabled);
        }}
        onLoadProjectScripts={() => {
          void store.loadProjectScripts(activeSession.projectId);
        }}
        onRunProjectScript={(scriptId) => {
          void store.runProjectScript(activeSession.projectId, scriptId, activeSession.id);
        }}
        onOpenSpawn={() => setSpawnOpen(true)}
        onStop={() => {
          void store.runAction(
            `stop:${activeSession.id}`,
            `/api/sessions/${encodeURIComponent(activeSession.id)}/stop`,
            {},
            `Stopped session ${activeSession.id}`,
          );
        }}
        onCloseSession={() => {
          void store.closeSessionWithGrace(activeSession.id);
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

      <WorkspaceV043Strips
        activeSession={activeSession}
        state={state}
        store={store}
        onInspectChild={peek.openPeek}
      />

      <AgentsStatusRail
        agents={state.agentStatuses}
        activeSessionId={activeSession.id}
        onPeekAgent={peek.openPeek}
      />

      <WorkspaceOscBanner oscMessage={activeSession.oscMessage} oscState={oscState} />

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-hidden",
            splitSession || state.previewOpen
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
            searchOpen={searchOpen}
            splitActive={splitSession !== null}
            terminalFontSize={terminalFontSize}
            onCloseSearch={handleCloseSearch}
            onChangeViewMode={setViewMode}
            onOpenFileDiff={handleOpenFileDiff}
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

          {state.previewOpen ? (
            <WebPreviewPane
              url={state.previewUrl}
              {...(state.previewLabel ? { label: state.previewLabel } : {})}
              detectedUrls={detectedPreviewUrls}
              loadingUrls={state.previewUrlsLoading}
              previewSession={state.previewSession}
              onEnsurePreviewSession={store.ensurePreviewSession}
              onChangeUrl={(nextUrl, nextLabel) => store.setPreviewUrl(nextUrl, nextLabel)}
              onRefreshUrls={() => {
                void store.loadSessionPreviewUrls(activeSession.id);
              }}
              onClose={() => store.closePreview()}
            />
          ) : null}
        </div>

        {showDiff ? (
          <WorkspaceDiffInspector
            activeSession={activeSession}
            state={state}
            diffHandlers={diffHandlers}
            onClose={onCloseDiff}
          />
        ) : null}
      </div>

      <WorkspaceModals
        activeSession={activeSession}
        snapshot={snapshot}
        state={state}
        store={store}
        peek={peek}
        spawnOpen={spawnOpen}
        onSpawnOpenChange={setSpawnOpen}
      />
    </div>
  );
}
