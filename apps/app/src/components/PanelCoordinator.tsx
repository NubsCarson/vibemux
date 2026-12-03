// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"
import { Alert, Button, cn, focusRing } from "@repo/ui";
import { useCallback, useMemo, useState } from "react";
import { type AppState } from "../../gen/app.effect.vibe";
import {
  type ControlPlaneState,
  type ControlPlaneStore,
  machineBrainToWire,
  resolveSessionTerminalOutput,
} from "../controlPlaneStore.ts";
import {
  type AttachmentRecord,
  type CoordinatorBrainWire,
  type CoordinatorContextSummary,
  type PreviewUrlEntry,
  type SafetyPosture,
  type TerminalViewMode,
  VIBE_COORDINATOR_SESSION_ID,
  buildComposerRouteGroups,
  formatCoordinatorBrainLabel,
  formatHarnessDisplayName,
  normalizeOscState,
  resolveCoordinatorSession,
} from "../types.ts";
import { DeferredInteractiveTerminalPane } from "./DeferredInteractiveTerminalPane.tsx";
import { SessionComposerArea, ViewModeToggle } from "./SessionComposer.tsx";
import {
  OfflinePanelState,
  OscStatusBadge,
} from "./StatusPrimitives.tsx";
import { TerminalPane } from "./TerminalPane.tsx";
import { WebPreviewPane } from "./WebPreviewPane.tsx";

export interface PanelCoordinatorProps {
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

const BRAIN_OPTIONS: readonly { readonly id: CoordinatorBrainWire; readonly label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
];
const EMPTY_ATTACHMENTS: readonly AttachmentRecord[] = [];
const EMPTY_PREVIEW_URLS: readonly PreviewUrlEntry[] = [];

function formatPostureLabel(posture: SafetyPosture): string {
  switch (posture) {
    case "paranoid":
      return "Paranoid";
    case "supervised":
      return "Supervised";
    case "autonomous":
      return "Autonomous";
    default: {
      const exhaustive: never = posture;
      return exhaustive;
    }
  }
}

function resolveContextSummary(state: ControlPlaneState): CoordinatorContextSummary {
  if (state.coordinatorStatus) {
    return state.coordinatorStatus.contextSummary;
  }
  if (!state.snapshot.connected) {
    return {
      projects: 0,
      activeSessions: 0,
      onlineNodes: 0,
      sshHosts: state.sshHosts.length,
      discoveredChats: state.discoveredChatCounts.total,
      posture: state.posture,
    };
  }
  return {
    projects: state.snapshot.projects.length,
    activeSessions: state.snapshot.sessions.filter((s) => !s.archived && s.alive).length,
    onlineNodes: state.snapshot.nodes.filter((n) => n.online).length,
    sshHosts: state.sshHosts.length,
    discoveredChats: state.discoveredChatCounts.total,
    posture: state.snapshot.posture ?? state.posture,
  };
}

interface CoordinatorStatusStripProps {
  readonly summary: CoordinatorContextSummary;
}

function CoordinatorStatusStrip({ summary }: CoordinatorStatusStripProps) {
  return (
    <div
      aria-label="Control plane status summary"
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-foreground/8 bg-background/60 px-4 py-1.5 font-mono text-xs tabular-nums text-muted-foreground sm:px-6"
    >
      <span>{summary.projects} repos</span>
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      <span>{summary.onlineNodes} online</span>
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      <span>{summary.sshHosts} SSH</span>
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      <span>{summary.discoveredChats} chats</span>
      <span aria-hidden className="text-muted-foreground/40">
        ·
      </span>
      <span
        className={
          summary.posture === "autonomous" ? "font-medium text-warn" : "text-muted-foreground"
        }
      >
        {formatPostureLabel(summary.posture)}
      </span>
    </div>
  );
}

interface CoordinatorHeaderProps {
  readonly activeBrain: CoordinatorBrainWire;
  readonly activeHarness: string;
  readonly oscState: ReturnType<typeof normalizeOscState>;
  readonly brainSwitching: boolean;
  readonly viewMode: TerminalViewMode;
  readonly searchOpen: boolean;
  readonly previewOpen: boolean;
  readonly alive: boolean;
  readonly stopLoading: boolean;
  readonly onSelectBrain: (brain: CoordinatorBrainWire) => void;
  readonly onChangeViewMode: (mode: TerminalViewMode) => void;
  readonly onToggleSearch: () => void;
  readonly onTogglePreview: () => void;
  readonly onStop: () => void;
}

function CoordinatorHeader({
  activeBrain,
  activeHarness,
  oscState,
  brainSwitching,
  viewMode,
  searchOpen,
  previewOpen,
  alive,
  stopLoading,
  onSelectBrain,
  onChangeViewMode,
  onToggleSearch,
  onTogglePreview,
  onStop,
}: CoordinatorHeaderProps) {
  return (
    <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-background/80 px-4 py-1.5 backdrop-blur-md sm:px-6">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-foreground/10 bg-foreground/5 text-foreground/80">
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
              className="size-3.5"
            >
              <path d="M8 1.75 10.2 5.8l4.05 2.2-4.05 2.2L8 14.25 5.8 10.2 1.75 8 5.8 5.8 8 1.75Z" />
            </svg>
          </span>
          <h1 className="truncate text-sm font-semibold tracking-tight text-foreground">
            Vibe Coordinator
          </h1>
        </div>
        <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
          {activeBrain === "auto"
            ? `Auto · ${formatHarnessDisplayName(activeHarness)}`
            : formatCoordinatorBrainLabel(activeBrain)}
        </span>
        <OscStatusBadge state={oscState} />
      </div>

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        <div
          role="group"
          aria-label="Coordinator brain"
          className="inline-flex h-9 items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5 sm:h-7"
        >
          {BRAIN_OPTIONS.map((option) => {
            const active = activeBrain === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                disabled={brainSwitching}
                onClick={() => {
                  if (!active) onSelectBrain(option.id);
                }}
                className={cn(
                  focusRing,
                  "inline-flex h-full items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors disabled:opacity-50",
                  active
                    ? "bg-card/95 text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <ViewModeToggle
          viewMode={viewMode}
          ariaLabel="Coordinator view mode"
          onChangeViewMode={onChangeViewMode}
        />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Search coordinator transcript"
          aria-pressed={searchOpen}
          title="Find in coordinator transcript (⌘F)"
          className={cn(
            "min-h-9 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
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
          aria-pressed={previewOpen}
          title={previewOpen ? "Close live web preview (⌘B)" : "Open live web preview side-by-side (⌘B)"}
          className={cn(
            "min-h-9 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0 sm:px-2.5",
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
          className="min-h-9 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-destructive sm:h-7 sm:min-h-0"
          disabled={!alive}
          loading={stopLoading}
          onClick={onStop}
        >
          Stop
        </Button>
      </div>
    </div>
  );
}

export function PanelCoordinator({ appState, state, store }: PanelCoordinatorProps) {
  const [viewMode, setViewMode] = useState<TerminalViewMode>("clean");
  const [searchOpen, setSearchOpen] = useState(false);

  const findShortcutRef = useCallback((node: HTMLDivElement | null) => {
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
  }, []);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
  }, []);

  const connectedSnapshot = state.snapshot.connected ? state.snapshot : null;
  const routeGroups = useMemo(
    () => (connectedSnapshot ? buildComposerRouteGroups(connectedSnapshot) : []),
    [connectedSnapshot],
  );

  if (!connectedSnapshot) {
    return (
      <OfflinePanelState
        reason={state.snapshot.connected ? "" : state.snapshot.reason}
        authRequired={state.snapshot.connected ? false : state.snapshot.authRequired}
        refreshing={state.refreshing}
        onRetry={() => {
          void store.refresh();
        }}
      />
    );
  }

  const snapshot = connectedSnapshot;
  const session = resolveCoordinatorSession(snapshot, state.coordinatorStatus);
  const coordSessionId =
    session?.id ?? snapshot.coordinator?.sessionId ?? VIBE_COORDINATOR_SESSION_ID;
  const activeBrain: CoordinatorBrainWire =
    state.coordinatorStatus?.brain ??
    snapshot.coordinator?.brain ??
    machineBrainToWire(appState.coordinatorBrain);
  const activeHarness =
    state.coordinatorStatus?.activeHarness ??
    snapshot.coordinator?.activeHarness ??
    state.coordinatorActiveHarness;
  const brainSwitching = state.busyAction?.startsWith("coordinator-brain:") === true;
  const summary = resolveContextSummary(state);
  const terminalFontSize = state.configData?.config.terminal.fontSize ?? 13;
  const output = session
    ? resolveSessionTerminalOutput(state, session)
    : (state.streamBuffers[coordSessionId]?.text ?? "");
  const lineCount = session?.lineCount ?? 0;
  const alive = session?.alive ?? false;
  const oscState = session ? normalizeOscState(session) : "idle";
  const detectedPreviewUrls = state.previewUrlsBySession[coordSessionId] ?? EMPTY_PREVIEW_URLS;

  return (
    <div ref={findShortcutRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <CoordinatorHeader
        activeBrain={activeBrain}
        activeHarness={activeHarness}
        oscState={oscState}
        brainSwitching={brainSwitching}
        viewMode={viewMode}
        searchOpen={searchOpen}
        previewOpen={state.previewOpen}
        alive={alive}
        stopLoading={state.busyAction === `stop:${coordSessionId}`}
        onSelectBrain={(brain) => {
          void store.setCoordinatorBrain(brain);
        }}
        onChangeViewMode={setViewMode}
        onToggleSearch={() => {
          const next = !searchOpen;
          setSearchOpen(next);
          if (next && viewMode === "terminal") setViewMode("clean");
        }}
        onTogglePreview={() => store.togglePreview(coordSessionId)}
        onStop={() => {
          void store.runAction(
            `stop:${coordSessionId}`,
            `/api/sessions/${encodeURIComponent(coordSessionId)}/stop`,
            {},
            "Stopped Vibe Coordinator PTY",
          );
        }}
      />

      <CoordinatorStatusStrip summary={summary} />

      {state.coordinatorError ? (
        <div className="shrink-0 border-b border-foreground/8 bg-card/50 px-4 py-2 sm:px-6">
          <Alert variant="warn" className="text-xs">
            {state.coordinatorError}
          </Alert>
        </div>
      ) : null}

      {session?.oscMessage ? (
        <div
          role={oscState === "blocked" ? "alert" : "status"}
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-foreground/8 border-l-2 px-4 py-1.5 font-mono text-xs text-foreground backdrop-blur-sm sm:px-6",
            oscState === "blocked"
              ? "border-l-warn bg-warn/10"
              : "border-l-foreground/25 bg-foreground/5",
          )}
        >
          <span className="truncate">{session.oscMessage}</span>
        </div>
      ) : null}

      <div
        className={cn(
          "min-h-0 min-w-0 flex-1 overflow-hidden",
          state.previewOpen
            ? "grid grid-cols-1 divide-y divide-foreground/8 lg:grid-cols-2 lg:divide-x lg:divide-y-0"
            : "flex flex-col",
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {viewMode === "terminal" ? (
            <DeferredInteractiveTerminalPane
              key={`coord:${coordSessionId}`}
              sessionId={coordSessionId}
              store={store}
              alive={alive}
              fontSize={terminalFontSize}
              ariaLabel="Coordinator interactive VT100 terminal"
              onRawInput={store.sendCoordinatorRawInput}
            />
          ) : (
            <TerminalPane
              resetKey={`coord:${coordSessionId}`}
              output={output}
              lineCount={lineCount}
              alive={alive}
              viewMode={viewMode}
              searchOpen={searchOpen}
              sessionAttachments={state.sessionAttachmentsBySession[coordSessionId] ?? EMPTY_ATTACHMENTS}
              attachmentBlobUrlById={state.attachmentBlobUrlById}
              onCloseSearch={handleCloseSearch}
              ariaLabel="Vibe Coordinator output"
              onChangeViewMode={setViewMode}
              onBrowseHistory={store.markBrowsingHistory}
              onFollowBottom={store.markFollowBottom}
            />
          )}

          <div className="shrink-0 px-3 pt-1 pb-3 sm:px-6 sm:pb-5">
            <div className="mx-auto w-full max-w-3xl">
              <SessionComposerArea
                key={`coord-composer:${coordSessionId}`}
                sessionId={coordSessionId}
                routeGroups={routeGroups}
                busy={state.busyAction === `send:${VIBE_COORDINATOR_SESSION_ID}`}
                appState={appState}
                state={state}
                store={store}
                defaultTargetLabel="Coordinator"
                placeholderSessionLabel="Vibe Coordinator"
                onSend={async (text, steerMode) => {
                  const outcome = await store.sendCoordinatorMessage({
                    text,
                    submit: true,
                    ...(steerMode ? { mode: "steer" } : {}),
                  });
                  return outcome.ok;
                }}
              />
            </div>
          </div>
        </div>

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
              void store.loadSessionPreviewUrls(coordSessionId);
            }}
            onClose={() => store.closePreview()}
          />
        ) : null}
      </div>
    </div>
  );
}
