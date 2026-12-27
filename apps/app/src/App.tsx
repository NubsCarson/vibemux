// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"; spec/app/index.md, "Multi-pane workspaces split up to four panes and close safely down to one"; spec/app/index.md, "Story: Pair with a live daemon and recover cleanly from disconnects"
import { Alert, Button, Dialog, DialogContent, DialogTitle, cn } from "@repo/ui";
import { type ManagedRuntime } from "effect";
import { useCallback, useState, useSyncExternalStore } from "react";
import { type AppState, type ConnectionPhase, type Machine, type PanelView } from "../gen/app.effect.vibe";
import { useMachine } from "../gen/app.react.ts";
import { AddProjectDialog } from "./components/AddProjectDialog.tsx";
import { CommandPaletteDialog } from "./components/CommandPaletteDialog.tsx";
import { PairMobileDialog } from "./components/PairMobileDialog.tsx";
import { PanelChats } from "./components/PanelChats.tsx";
import { PanelCoordinator } from "./components/PanelCoordinator.tsx";
import { PanelMesh } from "./components/PanelMesh.tsx";
import { PanelQuotas } from "./components/PanelQuotas.tsx";
import { PanelWorkspace } from "./components/PanelWorkspace.tsx";
import { PanelWorktrees } from "./components/PanelWorktrees.tsx";
import { RemoteScreenDialog } from "./components/RemoteScreenControlSection.tsx";
import { KeepAwakeToggle, UndoCloseBanner } from "./components/SessionV043Controls.tsx";
import { StatusDot } from "./components/StatusPrimitives.tsx";
import { ProjectTreeList, StudioSidebar } from "./components/StudioSidebar.tsx";
import { type ControlPlaneState, type ControlPlaneStore, defaultHttpTransport, useControlPlane } from "./controlPlaneStore.ts";
import {
  type ConnectedSnapshot,
  type ControlPlaneTransport,
  type DiscoveredChatSource,
  type KeepAwakeStatus,
  type ProjectRecord,
  formatProjectLabel,
  isTaskPendingApproval,
  resolveActiveSession,
  resolveWorktreeStatus,
} from "./types.ts";

export interface AppProps {
  readonly runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  readonly transport?: ControlPlaneTransport;
}

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

function subscribeDesktopMedia(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const mql = window.matchMedia(DESKTOP_MEDIA_QUERY);
  mql.addEventListener("change", onChange);
  return () => {
    mql.removeEventListener("change", onChange);
  };
}

function getIsDesktopSnapshot(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktopMedia, getIsDesktopSnapshot, () => true);
}

const MOBILE_PANELS: readonly {
  readonly id: PanelView;
  readonly label: string;
  readonly ariaLabel: string;
}[] = [
  { id: "PanelCoordinator", label: "Vibe", ariaLabel: "Vibe Coordinator" },
  { id: "PanelChats", label: "Chats", ariaLabel: "Chats" },
  { id: "PanelWorkspace", label: "Work", ariaLabel: "Workspace" },
  { id: "PanelQuotas", label: "Quota", ariaLabel: "Quotas" },
  { id: "PanelWorktrees", label: "Trees", ariaLabel: "Worktrees" },
  { id: "PanelMesh", label: "Mesh", ariaLabel: "Mesh" },
];

interface MobileTopBarProps {
  readonly connection: ConnectionPhase;
  readonly connected: boolean;
  readonly refreshing: boolean;
  readonly paired: boolean;
  readonly activeProject: ProjectRecord | undefined;
  readonly keepAwake?: KeepAwakeStatus;
  readonly keepAwakeBusy: boolean;
  readonly onToggleKeepAwake: (enabled: boolean) => void;
  readonly onOpenProjects: () => void;
  readonly onOpenPalette: () => void;
  readonly onOpenPairMobile: () => void;
  readonly onOpenRemoteScreen: () => void;
}

function MobileTopBar({
  connection,
  connected,
  refreshing,
  paired,
  activeProject,
  keepAwake,
  keepAwakeBusy,
  onToggleKeepAwake,
  onOpenProjects,
  onOpenPalette,
  onOpenPairMobile,
  onOpenRemoteScreen,
}: MobileTopBarProps) {
  const connecting = connection === "ConnConnecting";
  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-1 border-b border-foreground/8 bg-card/65 px-2 backdrop-blur-xl">
      <div className="flex min-w-0 items-center gap-1.5">
        {connected ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Open projects drawer"
            className={cn(
              "min-h-11 justify-start gap-1.5 rounded-lg px-2 font-mono text-xs hover:bg-foreground/8",
              paired ? "max-w-28" : "max-w-36",
            )}
            onClick={onOpenProjects}
          >
            <StatusDot tone="ok" label="Daemon Live" pulse={refreshing} />
            <span className="truncate font-semibold text-foreground">
              {activeProject ? formatProjectLabel(activeProject) : "vibemux"}
            </span>
            <svg
              aria-hidden
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3 shrink-0 text-muted-foreground"
            >
              <path d="m4 6 4 4 4-4" />
            </svg>
          </Button>
        ) : (
          <div className="flex items-center gap-2">
            <StatusDot
              tone={connecting ? "muted" : "warn"}
              label={connecting ? "Daemon Connecting" : "Daemon Offline"}
              pulse={refreshing || connecting}
            />
            <span className="font-mono text-sm font-semibold text-foreground">vibemux</span>
          </div>
        )}
        {paired ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
            <StatusDot tone="ok" label="Paired session" />
            <span>Paired</span>
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {connected && keepAwake ? (
          <KeepAwakeToggle
            keepAwake={keepAwake}
            busy={keepAwakeBusy}
            compact
            onToggle={onToggleKeepAwake}
          />
        ) : null}
        {connected ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Remote & Screen Control"
            className="min-h-11 rounded-lg px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
            onClick={onOpenRemoteScreen}
          >
            Screen
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Open command palette"
          className="min-h-11 rounded-lg px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
          onClick={onOpenPalette}
        >
          ⌘K
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Pair Mobile"
          className="min-h-11 rounded-lg px-2 text-xs hover:bg-foreground/8"
          onClick={onOpenPairMobile}
        >
          Pair
        </Button>
      </div>
    </header>
  );
}

interface MobileBottomNavProps {
  readonly activePanel: PanelView;
  readonly hasDirtyWorktrees: boolean;
  readonly pendingApprovals: number;
  readonly canSelectPanel: (panel: PanelView) => boolean;
  readonly onSelectPanel: (panel: PanelView) => void;
}

function MobileBottomNav({
  activePanel,
  hasDirtyWorktrees,
  pendingApprovals,
  canSelectPanel,
  onSelectPanel,
}: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Control Plane panels"
      className="grid shrink-0 grid-cols-6 gap-0.5 border-t border-foreground/8 bg-card/75 px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
    >
      {MOBILE_PANELS.map((panel) => {
        const active = activePanel === panel.id;
        const showDirtyDot = panel.id === "PanelWorktrees" && hasDirtyWorktrees;
        const showApprovalCount = panel.id === "PanelMesh" && pendingApprovals > 0;
        return (
          <button
            key={panel.id}
            type="button"
            aria-label={panel.ariaLabel}
            disabled={!canSelectPanel(panel.id)}
            onClick={() => onSelectPanel(panel.id)}
            className={cn(
              "flex min-h-11 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-lg px-0.5 text-xs font-medium transition-colors",
              active
                ? "bg-foreground/8 text-foreground"
                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
            )}
          >
            <span aria-hidden className="truncate">{panel.label}</span>
            {showDirtyDot ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn" /> : null}
            {showApprovalCount ? (
              <span aria-hidden className="shrink-0 rounded-full bg-warn/15 px-1 font-mono text-xs text-warn">
                {pendingApprovals}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

interface MobileProjectsDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly snapshot: ConnectedSnapshot;
  readonly activePanel: PanelView;
  readonly activeSessionId: string;
  readonly selectedProjectId: string;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onOpenAddProject: () => void;
}

function MobileProjectsDrawer({
  open,
  onOpenChange,
  snapshot,
  activePanel,
  activeSessionId,
  selectedProjectId,
  canSelectProject,
  onSelectProjectSession,
  onOpenAddProject,
}: MobileProjectsDrawerProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm gap-3 rounded-xl border-foreground/10 bg-popover/85 p-4 shadow-lg backdrop-blur-xl">
        <div className="flex items-center justify-between pr-8">
          <DialogTitle>Projects</DialogTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 rounded-full border-foreground/15 bg-card/50 sm:h-7 sm:min-h-0"
            onClick={() => {
              onOpenChange(false);
              onOpenAddProject();
            }}
          >
            New Project
          </Button>
        </div>
        <div className="max-h-80 overflow-y-auto">
          <ProjectTreeList
            snapshot={snapshot}
            activePanel={activePanel}
            activeSessionId={activeSessionId}
            selectedProjectId={selectedProjectId}
            canSelectProject={canSelectProject}
            onSelectProjectSession={(projectId, sessionId) => {
              onOpenChange(false);
              onSelectProjectSession(projectId, sessionId);
            }}
            onOpenAddProject={() => {
              onOpenChange(false);
              onOpenAddProject();
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface ActivePanelViewProps {
  readonly appState: AppState;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly showDiff: boolean;
  readonly onToggleDiff: () => void;
  readonly onCloseDiff: () => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenSession: (projectId: string, sessionId: string) => void;
  readonly onHandoffToCoordinator: () => void;
}

function ActivePanelView({
  appState,
  state,
  store,
  showDiff,
  onToggleDiff,
  onCloseDiff,
  onOpenAddProject,
  onOpenSession,
  onHandoffToCoordinator,
}: ActivePanelViewProps) {
  const panel = appState.activePanel;
  switch (panel) {
    case "PanelCoordinator":
      return <PanelCoordinator appState={appState} state={state} store={store} />;
    case "PanelChats":
      return (
        <PanelChats
          state={state}
          store={store}
          onResumedSession={onOpenSession}
          onHandoffToCoordinator={onHandoffToCoordinator}
        />
      );
    case "PanelWorkspace":
      return (
        <PanelWorkspace
          appState={appState}
          state={state}
          store={store}
          selectedProjectId={appState.selectedProjectId}
          showDiff={showDiff}
          onToggleDiff={onToggleDiff}
          onCloseDiff={onCloseDiff}
          onOpenAddProject={onOpenAddProject}
        />
      );
    case "PanelQuotas":
      return <PanelQuotas state={state} store={store} />;
    case "PanelWorktrees":
      return <PanelWorktrees state={state} store={store} />;
    case "PanelMesh":
      return <PanelMesh state={state} store={store} onOpenSession={onOpenSession} />;
    default: {
      const exhaustive: never = panel;
      return exhaustive;
    }
  }
}

function useKeyboardShortcutRef(
  store: ControlPlaneStore,
  onTogglePalette: () => void,
  onToggleDiff: () => void,
) {
  return useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof window === "undefined") return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === "k") {
          event.preventDefault();
          onTogglePalette();
        } else if (key === "0" && !event.shiftKey) {
          event.preventDefault();
          store.openCoordinatorPanel();
        } else if (key === "b" && !event.shiftKey) {
          event.preventDefault();
          const snapState = store.getSnapshot();
          const targetSessionId = snapState.coordinatorActive
            ? (snapState.snapshot.connected
                ? (snapState.snapshot.coordinator?.sessionId ?? "vibe-coordinator")
                : "vibe-coordinator")
            : snapState.snapshot.connected
              ? resolveActiveSession(snapState.snapshot, snapState.selectedSessionId, "")?.id
              : undefined;
          store.togglePreview(targetSessionId);
        } else if (key === "d" && !event.shiftKey) {
          event.preventDefault();
          onToggleDiff();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [onToggleDiff, onTogglePalette, store],
  );
}

interface AppOverlaysProps {
  readonly state: AppState;
  readonly cpState: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly connectedSnapshot: ConnectedSnapshot | null;
  readonly activeSessionId: string;
  readonly mobileDrawerOpen: boolean;
  readonly addProjectOpen: boolean;
  readonly paletteOpen: boolean;
  readonly pairOpen: boolean;
  readonly remoteScreenOpen: boolean;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onMobileDrawerOpenChange: (open: boolean) => void;
  readonly onAddProjectOpenChange: (open: boolean) => void;
  readonly onPaletteOpenChange: (open: boolean) => void;
  readonly onPairOpenChange: (open: boolean) => void;
  readonly onRemoteScreenOpenChange: (open: boolean) => void;
  readonly onSelectPanel: (panel: PanelView) => void;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onSelectDiscoveredChat: (source: DiscoveredChatSource, id: string) => void;
  readonly onOpenSshHost: (alias: string) => void;
  readonly onOpenPairMobile: () => void;
}

function AppOverlays({
  state,
  cpState,
  store,
  connectedSnapshot,
  activeSessionId,
  mobileDrawerOpen,
  addProjectOpen,
  paletteOpen,
  pairOpen,
  remoteScreenOpen,
  canSelectProject,
  onMobileDrawerOpenChange,
  onAddProjectOpenChange,
  onPaletteOpenChange,
  onPairOpenChange,
  onRemoteScreenOpenChange,
  onSelectPanel,
  onSelectProjectSession,
  onSelectDiscoveredChat,
  onOpenSshHost,
  onOpenPairMobile,
}: AppOverlaysProps) {
  return (
    <>
      {mobileDrawerOpen && connectedSnapshot ? (
        <MobileProjectsDrawer
          open={mobileDrawerOpen}
          onOpenChange={onMobileDrawerOpenChange}
          snapshot={connectedSnapshot}
          activePanel={state.activePanel}
          activeSessionId={activeSessionId}
          selectedProjectId={state.selectedProjectId}
          canSelectProject={canSelectProject}
          onSelectProjectSession={onSelectProjectSession}
          onOpenAddProject={() => onAddProjectOpenChange(true)}
        />
      ) : null}

      <AddProjectDialog
        open={addProjectOpen}
        onOpenChange={onAddProjectOpenChange}
        busy={cpState.busyAction === "add-project"}
        loadModelConnections={store.loadModelConnections}
        onSubmit={async (name, rootPath, harness, modelConnectionId) => {
          const res = await store.runAction(
            "add-project",
            "/api/projects",
            { name, rootPath, harness, ...(modelConnectionId ? { modelConnectionId } : {}) },
            `Added project ${name}`,
          );
          return res.ok;
        }}
      />

      {paletteOpen ? (
        <CommandPaletteDialog
          open={paletteOpen}
          onOpenChange={onPaletteOpenChange}
          state={cpState}
          store={store}
          activePanel={state.activePanel}
          onNavigatePanel={onSelectPanel}
          onSelectProjectSession={onSelectProjectSession}
          onSelectDiscoveredChat={onSelectDiscoveredChat}
          onOpenSshHost={onOpenSshHost}
          onOpenAddProject={() => onAddProjectOpenChange(true)}
          onOpenPairMobile={onOpenPairMobile}
        />
      ) : null}

      {pairOpen ? (
        <PairMobileDialog
          open={pairOpen}
          onOpenChange={onPairOpenChange}
          state={cpState}
          store={store}
        />
      ) : null}

      {remoteScreenOpen ? (
        <RemoteScreenDialog
          open={remoteScreenOpen}
          onOpenChange={onRemoteScreenOpenChange}
          status={cpState.remoteStatus}
          loading={cpState.remoteStatusLoading}
          loaded={cpState.remoteStatusLoaded}
          error={cpState.remoteStatusError}
          {...(connectedSnapshot?.keepAwake ? { keepAwake: connectedSnapshot.keepAwake } : {})}
          keepAwakeBusy={cpState.busyAction === "keep-awake"}
          localNodeScreenUrl={
            connectedSnapshot?.nodes.find((n) => n.id === "local")?.vncUrl ?? null
          }
          savingLocalScreen={cpState.busyAction === "node-screen:local"}
          onRefresh={() => {
            void store.loadRemoteStatus();
          }}
          onToggleKeepAwake={(enabled) => {
            void store.setKeepAwakeEnabled(enabled);
          }}
          {...(connectedSnapshot?.nodes.some((n) => n.id === "local")
            ? {
                onSaveLocalScreenUrl: async (vncUrl: string) => {
                  const outcome = await store.setNodeScreenUrl("local", vncUrl);
                  if (outcome.ok) void store.loadRemoteStatus();
                  return outcome.ok;
                },
              }
            : {})}
        />
      ) : null}
    </>
  );
}

function AppScreenReaderStatus({ state }: { readonly state: AppState }) {
  return (
    <div className="sr-only">
      <div><output aria-label="Active panel">{state.activePanel}</output></div>
      <div><output aria-label="Selected project">{state.selectedProjectId || "none"}</output></div>
      <div><output aria-label="Connection phase">{state.connection}</output></div>
      <div><output aria-label="Voice phase">{state.voice}</output></div>
      <div><output aria-label="Coordinator brain">{state.coordinatorBrain}</output></div>
      <div><output aria-label="Scroll mode">{state.scrollMode}</output></div>
      <div><output aria-label="Pane count">{state.paneCount}</output></div>
    </div>
  );
}

function AppTopBanners({
  connectedSnapshot,
  cpState,
  store,
}: {
  readonly connectedSnapshot: ConnectedSnapshot | null;
  readonly cpState: ControlPlaneState;
  readonly store: ControlPlaneStore;
}) {
  return (
    <>
      {connectedSnapshot?.undoCloseBuffer && connectedSnapshot.undoCloseBuffer.length > 0 ? (
        <UndoCloseBanner
          entries={connectedSnapshot.undoCloseBuffer}
          busyAction={cpState.busyAction}
          onRestore={(sessionId) => {
            void store.undoCloseSession(sessionId);
          }}
        />
      ) : null}

      {cpState.feedback ? (
        <div className="shrink-0 border-b border-foreground/8 bg-card/60 px-4 py-2 backdrop-blur-md">
          <Alert variant={cpState.feedback.variant} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-xs">{cpState.feedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 shrink-0 rounded-full hover:bg-foreground/8 sm:h-7 sm:min-h-0"
              onClick={() => store.clearFeedback()}
            >
              Dismiss
            </Button>
          </Alert>
        </div>
      ) : null}
    </>
  );
}

export function App({ runtime, transport = defaultHttpTransport }: AppProps) {
  const { state, cause, can, send } = useMachine(runtime);
  const { state: cpState, store } = useControlPlane(transport, runtime);
  const isDesktop = useIsDesktop();
  const [pairOpen, setPairOpen] = useState(false);
  const [remoteScreenOpen, setRemoteScreenOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  const handleTogglePaletteShortcut = useCallback(() => {
    const next = !paletteOpen;
    setPaletteOpen(next);
    if (next) {
      const snapState = store.getSnapshot();
      if (snapState.snapshot.connected) {
        if (!snapState.discoveredChatsLoaded) void store.loadDiscoveredChats();
        if (!snapState.sshHostsLoaded) void store.loadSshHosts();
      }
    }
  }, [paletteOpen, store]);

  const handleToggleDiffShortcut = useCallback(() => {
    const next = !showDiff;
    setShowDiff(next);
    if (next) {
      const snapState = store.getSnapshot();
      if (snapState.snapshot.connected) {
        const target = resolveActiveSession(
          snapState.snapshot,
          snapState.selectedSessionId,
          "",
        );
        if (target) {
          void store.loadDiffAndCheckpoints(target.id);
          void store.loadGitShipStatus(target.id);
        }
      }
    }
  }, [showDiff, store]);

  const handleCloseDiff = useCallback(() => {
    setShowDiff(false);
  }, []);

  const shortcutRef = useKeyboardShortcutRef(
    store,
    handleTogglePaletteShortcut,
    handleToggleDiffShortcut,
  );

  if (cause) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 p-6">
        <Alert variant="destructive">Control plane navigation state failed to initialize.</Alert>
      </main>
    );
  }

  if (!state) return null;

  const connected = cpState.snapshot.connected;
  const connectedSnapshot = connected ? cpState.snapshot : null;
  const activeSession = connectedSnapshot
    ? resolveActiveSession(connectedSnapshot, cpState.selectedSessionId, state.selectedProjectId)
    : undefined;
  const activeProject = connectedSnapshot
    ? connectedSnapshot.projects.find(
        (p) => p.id === (activeSession?.projectId ?? state.selectedProjectId),
      )
    : undefined;
  const hasDirtyWorktrees = connectedSnapshot
    ? connectedSnapshot.worktrees.some(
        (w) => resolveWorktreeStatus(w) !== "WtPruned" && w.dirty,
      )
    : false;
  const pendingApprovals = connectedSnapshot
    ? connectedSnapshot.tasks.filter((t) => isTaskPendingApproval(t)).length
    : 0;

  function handleSelectPanel(panel: PanelView) {
    store.setCoordinatorActive(panel === "PanelCoordinator");
    if (can({ type: "selectPanel", panel })) {
      void send({ type: "selectPanel", panel });
    }
    if (panel === "PanelCoordinator" && cpState.snapshot.connected) {
      void store.loadCoordinator();
    } else if (panel === "PanelChats" && cpState.snapshot.connected) {
      void store.loadDiscoveredChats();
    } else if (panel === "PanelMesh" && cpState.snapshot.connected) {
      void store.loadSshHosts();
      void store.loadPosture();
      void store.loadConfig();
      void store.loadVaultStatus();
      void store.loadMcpUpstreams();
      void store.loadRexSessions();
      void store.loadRemoteStatus();
    }
  }

  function handleSelectProjectSession(projectId: string, sessionId: string) {
    store.setCoordinatorActive(false);
    if (projectId && can({ type: "selectProject", projectId })) {
      void send({ type: "selectProject", projectId });
    }
    if (can({ type: "selectPanel", panel: "PanelWorkspace" })) {
      void send({ type: "selectPanel", panel: "PanelWorkspace" });
    }
    if (sessionId) {
      store.selectSession(sessionId);
      if (showDiff) {
        void store.loadDiffAndCheckpoints(sessionId);
        void store.loadGitShipStatus(sessionId);
      }
    }
  }

  function handleOpenPalette() {
    setPaletteOpen(true);
    if (cpState.snapshot.connected) {
      if (!cpState.discoveredChatsLoaded) void store.loadDiscoveredChats();
      if (!cpState.sshHostsLoaded) void store.loadSshHosts();
    }
  }

  function handleSelectDiscoveredChatFromPalette(source: DiscoveredChatSource, id: string) {
    handleSelectPanel("PanelChats");
    void store.selectDiscoveredChat(source, id);
  }

  function handleOpenSshHostFromPalette(alias: string) {
    void (async () => {
      const outcome = await store.openSshSession(alias);
      if (outcome.ok) {
        handleSelectProjectSession(outcome.project.id, outcome.session.id);
      }
    })();
  }

  function handleHandoffToCoordinator() {
    handleSelectPanel("PanelCoordinator");
  }

  function handleOpenPairMobile() {
    setPairOpen(true);
    void store.requestPairing();
  }

  function handleOpenRemoteScreen() {
    setRemoteScreenOpen(true);
    if (cpState.snapshot.connected) {
      void store.loadRemoteStatus();
    }
  }

  function handleToggleDiff() {
    if (!activeSession) return;
    const next = !showDiff;
    setShowDiff(next);
    if (next) {
      void store.loadDiffAndCheckpoints(activeSession.id);
      void store.loadGitShipStatus(activeSession.id);
    }
  }

  return (
    <div
      ref={shortcutRef}
      className={cn(
        "flex h-dvh overflow-hidden bg-background text-foreground",
        isDesktop ? "flex-row" : "flex-col",
      )}
    >
      <AppScreenReaderStatus state={state} />

      {isDesktop ? (
        <StudioSidebar
          state={cpState}
          connection={state.connection}
          activePanel={state.activePanel}
          coordinatorBrain={state.coordinatorBrain}
          activeSessionId={activeSession?.id ?? ""}
          selectedProjectId={state.selectedProjectId}
          canSelectPanel={(panel) => can({ type: "selectPanel", panel })}
          canSelectProject={(projectId) => can({ type: "selectProject", projectId })}
          onSelectPanel={handleSelectPanel}
          onSelectProjectSession={handleSelectProjectSession}
          onOpenPalette={handleOpenPalette}
          onOpenAddProject={() => setAddProjectOpen(true)}
          onOpenPairMobile={handleOpenPairMobile}
          onOpenRemoteScreen={handleOpenRemoteScreen}
          onToggleKeepAwake={(enabled) => {
            void store.setKeepAwakeEnabled(enabled);
          }}
          onRefresh={() => {
            void store.refresh();
          }}
        />
      ) : (
        <MobileTopBar
          connection={state.connection}
          connected={connected}
          refreshing={cpState.refreshing}
          paired={cpState.paired}
          activeProject={activeProject}
          {...(connectedSnapshot?.keepAwake ? { keepAwake: connectedSnapshot.keepAwake } : {})}
          keepAwakeBusy={cpState.busyAction === "keep-awake"}
          onToggleKeepAwake={(enabled) => {
            void store.setKeepAwakeEnabled(enabled);
          }}
          onOpenProjects={() => setMobileDrawerOpen(true)}
          onOpenPalette={handleOpenPalette}
          onOpenPairMobile={handleOpenPairMobile}
          onOpenRemoteScreen={handleOpenRemoteScreen}
        />
      )}

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <AppTopBanners connectedSnapshot={connectedSnapshot} cpState={cpState} store={store} />

        <ActivePanelView
          appState={state}
          state={cpState}
          store={store}
          showDiff={showDiff}
          onToggleDiff={handleToggleDiff}
          onCloseDiff={handleCloseDiff}
          onOpenAddProject={() => setAddProjectOpen(true)}
          onOpenSession={handleSelectProjectSession}
          onHandoffToCoordinator={handleHandoffToCoordinator}
        />
      </main>

      {!isDesktop ? (
        <MobileBottomNav
          activePanel={state.activePanel}
          hasDirtyWorktrees={hasDirtyWorktrees}
          pendingApprovals={pendingApprovals}
          canSelectPanel={(panel) => can({ type: "selectPanel", panel })}
          onSelectPanel={handleSelectPanel}
        />
      ) : null}

      <AppOverlays
        state={state}
        cpState={cpState}
        store={store}
        connectedSnapshot={connectedSnapshot}
        activeSessionId={activeSession?.id ?? ""}
        mobileDrawerOpen={mobileDrawerOpen}
        addProjectOpen={addProjectOpen}
        paletteOpen={paletteOpen}
        pairOpen={pairOpen}
        remoteScreenOpen={remoteScreenOpen}
        canSelectProject={(projectId) => can({ type: "selectProject", projectId })}
        onMobileDrawerOpenChange={setMobileDrawerOpen}
        onAddProjectOpenChange={setAddProjectOpen}
        onPaletteOpenChange={setPaletteOpen}
        onPairOpenChange={setPairOpen}
        onRemoteScreenOpenChange={setRemoteScreenOpen}
        onSelectPanel={handleSelectPanel}
        onSelectProjectSession={handleSelectProjectSession}
        onSelectDiscoveredChat={handleSelectDiscoveredChatFromPalette}
        onOpenSshHost={handleOpenSshHostFromPalette}
        onOpenPairMobile={handleOpenPairMobile}
      />
    </div>
  );
}
