// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button } from "@repo/ui";
import { type ComponentType, useSyncExternalStore } from "react";
import { type InteractiveTerminalPaneProps } from "./InteractiveTerminalPane.tsx";
import { PanelLoadingFallback } from "./StatusPrimitives.tsx";

type TerminalComponent = ComponentType<InteractiveTerminalPaneProps>;

interface LoaderSnapshot {
  readonly status: "idle" | "loading" | "ready" | "failed";
  readonly component: TerminalComponent | null;
}

let snapshot: LoaderSnapshot = { status: "idle", component: null };
let inFlight = false;
const listeners = new Set<() => void>();

function emit(next: LoaderSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

function loadTerminalModule(): Promise<TerminalComponent> {
  return import("./InteractiveTerminalPane.tsx")
    .catch(() => import("./InteractiveTerminalPane.tsx"))
    .then((mod) => mod.InteractiveTerminalPane);
}

function requestLoad(emitLoading: boolean): void {
  if (snapshot.component || inFlight) return;
  inFlight = true;
  if (emitLoading) {
    emit({ status: "loading", component: null });
  }
  void loadTerminalModule()
    .then((component) => {
      inFlight = false;
      emit({ status: "ready", component });
    })
    .catch(() => {
      inFlight = false;
      emit({ status: "failed", component: null });
    });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!snapshot.component && !inFlight) {
    requestLoad(false);
  }
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): LoaderSnapshot {
  return snapshot;
}

export function DeferredInteractiveTerminalPane(props: InteractiveTerminalPaneProps) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  if (state.component) {
    const TerminalView = state.component;
    return <TerminalView {...props} />;
  }

  if (state.status === "failed") {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
        <Alert variant="warn" className="max-w-sm text-xs">
          Interactive terminal module could not be loaded.
        </Alert>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => requestLoad(true)}
        >
          Retry Terminal
        </Button>
      </div>
    );
  }

  return <PanelLoadingFallback label="Loading interactive terminal" />;
}
