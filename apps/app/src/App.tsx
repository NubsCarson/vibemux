// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, cn } from "@repo/ui";
import { type ManagedRuntime } from "effect";
import { Suspense, lazy, useState } from "react";
import { type Machine, type PanelView } from "../gen/app.effect.vibe";
import { useMachine } from "../gen/app.react.ts";
import { PanelWorkspace } from "./components/PanelWorkspace.tsx";
import { PanelLoadingFallback, StatusDot } from "./components/StatusPrimitives.tsx";
import { defaultHttpTransport, useControlPlane } from "./controlPlaneStore.ts";
import { type ControlPlaneTransport, formatUptime } from "./types.ts";

const LazyPanelQuotas = lazy(() =>
  import("./components/PanelQuotas.tsx").then((m) => ({ default: m.PanelQuotas })),
);
const LazyPanelWorktrees = lazy(() =>
  import("./components/PanelWorktrees.tsx").then((m) => ({ default: m.PanelWorktrees })),
);
const LazyPanelMesh = lazy(() =>
  import("./components/PanelMesh.tsx").then((m) => ({ default: m.PanelMesh })),
);
const LazyPairMobileDialog = lazy(() =>
  import("./components/PairMobileDialog.tsx").then((m) => ({ default: m.PairMobileDialog })),
);

export interface AppProps {
  readonly runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  readonly transport?: ControlPlaneTransport;
}

const PANELS: readonly { readonly id: PanelView; readonly label: string }[] = [
  { id: "PanelWorkspace", label: "Workspace" },
  { id: "PanelQuotas", label: "Quotas" },
  { id: "PanelWorktrees", label: "Worktrees" },
  { id: "PanelMesh", label: "Mesh" },
];

export function App({ runtime, transport = defaultHttpTransport }: AppProps) {
  const { state, cause, can, send } = useMachine(runtime);
  const { state: cpState, store } = useControlPlane(transport);
  const [pairOpen, setPairOpen] = useState(false);

  if (cause) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
        <Alert variant="destructive">Control plane navigation state failed to initialize.</Alert>
      </main>
    );
  }

  if (!state) return null;

  const connected = cpState.snapshot.connected;

  function renderPanel(panel: PanelView) {
    switch (panel) {
      case "PanelWorkspace":
        return (
          <PanelWorkspace
            state={cpState}
            store={store}
            selectedProjectId={state?.selectedProjectId ?? ""}
            canSelectProject={(projectId) => can({ type: "selectProject", projectId })}
            onSelectProject={(projectId) => {
              void send({ type: "selectProject", projectId });
            }}
          />
        );
      case "PanelQuotas":
        return (
          <Suspense fallback={<PanelLoadingFallback label="Loading quotas panel" />}>
            <LazyPanelQuotas state={cpState} store={store} />
          </Suspense>
        );
      case "PanelWorktrees":
        return (
          <Suspense fallback={<PanelLoadingFallback label="Loading worktrees panel" />}>
            <LazyPanelWorktrees state={cpState} store={store} />
          </Suspense>
        );
      case "PanelMesh":
        return (
          <Suspense fallback={<PanelLoadingFallback label="Loading mesh panel" />}>
            <LazyPanelMesh state={cpState} store={store} />
          </Suspense>
        );
      default: {
        const exhaustive: never = panel;
        return exhaustive;
      }
    }
  }

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex items-center gap-2">
              <svg
                aria-hidden
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="size-5 shrink-0 text-primary"
              >
                <rect x="3" y="3" width="7" height="18" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
              <h1 className="font-mono text-base font-semibold tracking-tight text-foreground">vibemux</h1>
            </div>

            <div className="flex items-center gap-2 border-l border-border pl-2.5 text-xs">
              <StatusDot
                tone={connected ? "ok" : "warn"}
                label={connected ? "Daemon Live" : "Daemon Offline"}
                pulse={cpState.refreshing}
              />
              <span className={cn("font-mono font-medium", connected ? "text-ok" : "text-muted-foreground")}>
                {connected ? `Live :${cpState.snapshot.daemon.port}` : "Offline"}
              </span>
              {cpState.paired ? (
                <span className="rounded-sm bg-ok/15 px-1.5 py-0.5 font-mono text-xs text-ok">
                  Paired
                </span>
              ) : null}
              {connected ? (
                <span className="hidden font-mono text-muted-foreground lg:inline">
                  v{cpState.snapshot.version} · {formatUptime(cpState.snapshot.daemon.uptimeMs)}
                </span>
              ) : null}
            </div>
          </div>

          <nav
            aria-label="Control Plane panels"
            className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 gap-1 border-t border-border bg-card/95 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-sm md:static md:inset-auto md:flex md:items-center md:gap-1.5 md:border-t-0 md:bg-transparent md:p-0"
          >
            {PANELS.map((panel) => {
              const active = state.activePanel === panel.id;
              return (
                <Button
                  key={panel.id}
                  type="button"
                  size="sm"
                  className="min-h-11 md:min-h-8"
                  variant={active ? "primary" : "outline"}
                  disabled={!can({ type: "selectPanel", panel: panel.id })}
                  onClick={() => {
                    void send({ type: "selectPanel", panel: panel.id });
                  }}
                >
                  {panel.label}
                </Button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="sr-only">
              <output aria-label="Active panel">{state.activePanel}</output>
              <output aria-label="Selected project">{state.selectedProjectId || "none"}</output>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={() => {
                setPairOpen(true);
                void store.requestPairing();
              }}
            >
              Pair Mobile
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 sm:min-h-8"
              loading={cpState.refreshing}
              onClick={() => {
                void store.refresh();
              }}
            >
              Refresh
            </Button>
          </div>
        </div>
      </header>

      {pairOpen ? (
        <Suspense fallback={<PanelLoadingFallback label="Loading pairing dialog" />}>
          <LazyPairMobileDialog open={pairOpen} onOpenChange={setPairOpen} state={cpState} store={store} />
        </Suspense>
      ) : null}

      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-4 pb-24 md:pb-6">
        {cpState.feedback ? (
          <Alert variant={cpState.feedback.variant} className="flex items-center justify-between gap-3">
            <span>{cpState.feedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={() => store.clearFeedback()}
            >
              Dismiss
            </Button>
          </Alert>
        ) : null}

        {renderPanel(state.activePanel)}
      </main>
    </div>
  );
}
