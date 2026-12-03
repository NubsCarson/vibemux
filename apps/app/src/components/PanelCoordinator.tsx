// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"
import { Alert, Button, cn, focusRing } from "@repo/ui";
import { Suspense, lazy, useCallback, useState } from "react";
import { type AppState } from "../../gen/app.effect.vibe";
import {
  type ControlPlaneState,
  type ControlPlaneStore,
  machineBrainToWire,
  resolveSessionTerminalOutput,
} from "../controlPlaneStore.ts";
import {
  type CoordinatorBrainWire,
  type CoordinatorContextSummary,
  type SafetyPosture,
  type TerminalViewMode,
  VIBE_COORDINATOR_SESSION_ID,
  buildComposerRouteGroups,
  formatCoordinatorBrainLabel,
  formatHarnessDisplayName,
  normalizeOscState,
  resolveCoordinatorSession,
} from "../types.ts";
import { SessionComposerArea, ViewModeToggle } from "./SessionComposer.tsx";
import {
  HarnessTag,
  OfflinePanelState,
  OscStatusBadge,
  PanelLoadingFallback,
} from "./StatusPrimitives.tsx";
import { TerminalPane } from "./TerminalPane.tsx";

const LazyInteractiveTerminalPane = lazy(() =>
  import("./InteractiveTerminalPane.tsx").then((m) => ({ default: m.InteractiveTerminalPane })),
);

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

const POSTURE_CHIP_CLASSES: Readonly<Record<SafetyPosture, string>> = {
  paranoid: "border-warn/25 bg-warn/12 text-warn",
  supervised: "border-primary/25 bg-primary/12 text-primary",
  autonomous: "border-ok/25 bg-ok/12 text-ok",
};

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
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-foreground/8 bg-card/45 px-4 py-1.5 font-mono text-xs backdrop-blur-sm sm:px-6"
    >
      <span className="rounded-full border border-foreground/10 bg-background/60 px-2.5 py-0.5 tabular-nums text-foreground">
        {summary.projects} repos
      </span>
      <span className="rounded-full border border-foreground/10 bg-background/60 px-2.5 py-0.5 tabular-nums text-foreground">
        {summary.onlineNodes} online devices
      </span>
      <span className="rounded-full border border-foreground/10 bg-background/60 px-2.5 py-0.5 tabular-nums text-foreground">
        {summary.sshHosts} SSH hosts
      </span>
      <span className="rounded-full border border-foreground/10 bg-background/60 px-2.5 py-0.5 tabular-nums text-foreground">
        {summary.discoveredChats} chats
      </span>
      <span
        className={cn(
          "rounded-full border px-2.5 py-0.5 font-medium capitalize",
          POSTURE_CHIP_CLASSES[summary.posture],
        )}
      >
        Posture: {summary.posture}
      </span>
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
  const routeGroups = buildComposerRouteGroups(snapshot);
  const terminalFontSize = state.configData?.config.terminal.fontSize ?? 13;
  const output = session
    ? resolveSessionTerminalOutput(state, session)
    : (state.streamBuffers[coordSessionId]?.text ?? "");
  const lineCount = session?.lineCount ?? 0;
  const alive = session?.alive ?? false;
  const oscState = session ? normalizeOscState(session) : "idle";

  return (
    <div ref={findShortcutRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-background/70 px-4 py-2.5 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/12 text-primary">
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
          <HarnessTag harness={activeHarness} />
          <span className="rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 font-mono text-xs text-primary">
            {activeBrain === "auto"
              ? `Auto · ${formatHarnessDisplayName(activeHarness)}`
              : formatCoordinatorBrainLabel(activeBrain)}
          </span>
          <OscStatusBadge state={oscState} />
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="Coordinator brain"
            className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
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
                    if (!active) void store.setCoordinatorBrain(option.id);
                  }}
                  className={cn(
                    focusRing,
                    "min-h-9 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors disabled:opacity-50 sm:h-6 sm:min-h-0",
                    active
                      ? "bg-card/90 text-foreground shadow-sm"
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
            onChangeViewMode={setViewMode}
          />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Search coordinator transcript"
            aria-pressed={searchOpen}
            title="Find in coordinator transcript (⌘F)"
            className={cn(
              "min-h-9 whitespace-nowrap rounded-md px-2 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0 sm:px-2.5",
              searchOpen && "bg-foreground/10 text-foreground",
            )}
            onClick={() => {
              setSearchOpen((prev) => {
                const next = !prev;
                if (next && viewMode === "terminal") setViewMode("clean");
                return next;
              });
            }}
          >
            Search
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:h-6 sm:min-h-0"
            disabled={!alive}
            loading={state.busyAction === `stop:${coordSessionId}`}
            onClick={() => {
              void store.runAction(
                `stop:${coordSessionId}`,
                `/api/sessions/${encodeURIComponent(coordSessionId)}/stop`,
                {},
                "Stopped Vibe Coordinator PTY",
              );
            }}
          >
            Stop
          </Button>
        </div>
      </div>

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
            oscState === "blocked" ? "border-l-warn bg-warn/10" : "border-l-primary bg-primary/5",
          )}
        >
          <span className="truncate">{session.oscMessage}</span>
        </div>
      ) : null}

      {viewMode === "terminal" ? (
        <Suspense fallback={<PanelLoadingFallback label="Loading interactive terminal" />}>
          <LazyInteractiveTerminalPane
            key={`coord:${coordSessionId}`}
            sessionId={coordSessionId}
            store={store}
            alive={alive}
            fontSize={terminalFontSize}
            ariaLabel="Coordinator interactive VT100 terminal"
            onRawInput={store.sendCoordinatorRawInput}
          />
        </Suspense>
      ) : (
        <TerminalPane
          resetKey={`coord:${coordSessionId}`}
          output={output}
          lineCount={lineCount}
          alive={alive}
          viewMode={viewMode}
          searchOpen={searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
          ariaLabel="Vibe Coordinator output"
          onChangeViewMode={setViewMode}
          onBrowseHistory={store.markBrowsingHistory}
          onFollowBottom={store.markFollowBottom}
        />
      )}

      <div className="shrink-0 px-4 pt-1 pb-4 sm:px-6 sm:pb-5">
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
  );
}
