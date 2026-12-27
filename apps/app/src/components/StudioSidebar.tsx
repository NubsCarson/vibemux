// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"
import { Button, Spinner, cn, focusRing } from "@repo/ui";
import { useState } from "react";
import { type ConnectionPhase, type CoordinatorBrain, type PanelView } from "../../gen/app.effect.vibe";
import { type ControlPlaneState, machineBrainToWire } from "../controlPlaneStore.ts";
import {
  type AccountRecord,
  type ConnectedSnapshot,
  type KeepAwakeStatus,
  VIBE_COORDINATOR_SESSION_ID,
  formatCoordinatorBrainLabel,
  formatHarnessDisplayName,
  formatProjectLabel,
  isTaskPendingApproval,
  normalizeOscState,
  resolveCoordinatorSession,
  resolveWorktreeStatus,
} from "../types.ts";
import { ChildAlertsBadge, KeepAwakeToggle, PromptCacheBadge } from "./SessionV043Controls.tsx";
import { OscStatusBadge, StatusDot } from "./StatusPrimitives.tsx";

export interface ProjectTreeListProps {
  readonly snapshot: ConnectedSnapshot;
  readonly activePanel: PanelView;
  readonly activeSessionId: string;
  readonly selectedProjectId: string;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onOpenAddProject: () => void;
}

export function ProjectTreeList({
  snapshot,
  activePanel,
  activeSessionId,
  selectedProjectId,
  canSelectProject,
  onSelectProjectSession,
  onOpenAddProject,
}: ProjectTreeListProps) {
  const visibleProjects = snapshot.projects.filter((p) => p.id !== VIBE_COORDINATOR_SESSION_ID);

  if (visibleProjects.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 px-2 py-4">
        <p className="text-xs text-muted-foreground">No projects registered yet.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 sm:h-7 sm:min-h-0"
          onClick={onOpenAddProject}
        >
          New Project
        </Button>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-0.5">
      {visibleProjects.map((project) => {
        const rootSession = snapshot.sessions.find((s) => s.id === project.rootSessionId);
        const children = snapshot.sessions.filter(
          (s) => s.projectId === project.id && s.parentId !== null && !s.archived,
        );
        const projectLabel = formatProjectLabel(project);
        const targetRootId = project.rootSessionId || project.id;
        const isSelectedProject = selectedProjectId === project.id;
        const isActiveRoot = activePanel === "PanelWorkspace" && activeSessionId === targetRootId;
        const isDisabled = !canSelectProject(project.id) && isActiveRoot;

        return (
          <li key={project.id} className="flex flex-col">
            <button
              type="button"
              aria-label={projectLabel}
              title={project.rootPath || projectLabel}
              disabled={isDisabled}
              onClick={() => onSelectProjectSession(project.id, targetRootId)}
              className={cn(
                focusRing,
                "group flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors md:min-h-8",
                isActiveRoot || isSelectedProject
                  ? "bg-foreground/8 font-medium text-foreground"
                  : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                isDisabled && "cursor-default",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                {rootSession ? (
                  <OscStatusBadge state={normalizeOscState(rootSession)} dotOnly />
                ) : (
                  <StatusDot tone="muted" label="No active session" />
                )}
                <span className="truncate text-sm">{projectLabel}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {rootSession &&
                ((rootSession.blockedChildCount ?? 0) > 0 ||
                  (rootSession.childAlerts?.length ?? 0) > 0) ? (
                  <ChildAlertsBadge
                    blockedChildCount={rootSession.blockedChildCount ?? 0}
                    {...(rootSession.childAlerts ? { alerts: rootSession.childAlerts } : {})}
                  />
                ) : null}
                {rootSession?.promptCache ? (
                  <PromptCacheBadge cache={rootSession.promptCache} compact />
                ) : null}
                {rootSession?.branch ? (
                  <span
                    title={rootSession.branch}
                    className="max-w-16 shrink-0 truncate font-mono text-xs text-muted-foreground/80"
                  >
                    {rootSession.branch}
                  </span>
                ) : null}
              </span>
            </button>

            {children.length > 0 ? (
              <div className="mt-0.5 ml-3.5 flex flex-col gap-0.5 border-l border-foreground/10 pl-2">
                {children.map((child) => {
                  const childActive = activePanel === "PanelWorkspace" && activeSessionId === child.id;
                  const childLabel = child.branch ? `${child.harness} · ${child.branch}` : `${child.harness} · ${child.id}`;
                  return (
                    <button
                      key={child.id}
                      type="button"
                      title={child.worktreePath ?? child.id}
                      onClick={() => onSelectProjectSession(project.id, child.id)}
                      className={cn(
                        focusRing,
                        "flex min-h-11 w-full items-center justify-between gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors md:min-h-7",
                        childActive
                          ? "bg-foreground/8 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                      )}
                    >
                      <span className="min-w-0 truncate font-mono">↳ {childLabel}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {((child.blockedChildCount ?? 0) > 0 ||
                          (child.childAlerts?.length ?? 0) > 0) ? (
                          <ChildAlertsBadge
                            blockedChildCount={child.blockedChildCount ?? 0}
                            {...(child.childAlerts ? { alerts: child.childAlerts } : {})}
                          />
                        ) : null}
                        {child.promptCache ? (
                          <PromptCacheBadge cache={child.promptCache} compact />
                        ) : null}
                        <OscStatusBadge state={normalizeOscState(child)} dotOnly />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export interface StudioSidebarProps {
  readonly state: ControlPlaneState;
  readonly connection: ConnectionPhase;
  readonly activePanel: PanelView;
  readonly coordinatorBrain: CoordinatorBrain;
  readonly activeSessionId: string;
  readonly selectedProjectId: string;
  readonly canSelectPanel: (panel: PanelView) => boolean;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectPanel: (panel: PanelView) => void;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onOpenPalette: () => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenPairMobile: () => void;
  readonly onOpenRemoteScreen?: () => void;
  readonly onToggleKeepAwake?: (enabled: boolean) => void;
  readonly onRefresh: () => void;
}

function findActiveAccount(snapshot: ConnectedSnapshot): AccountRecord | undefined {
  return (
    snapshot.accounts.find((a) => a.id === snapshot.quotaPolicy.activeAccountId) ??
    snapshot.accounts.find((a) => a.active) ??
    snapshot.accounts[0]
  );
}

interface SidebarUtilityRailProps {
  readonly connected: boolean;
  readonly refreshing: boolean;
  readonly activePanel: PanelView;
  readonly discoveredChatCount: number;
  readonly discoveredChatsLoaded: boolean;
  readonly projectCount: number;
  readonly activeAccount: AccountRecord | undefined;
  readonly quotaPct: number;
  readonly activeWorktreesCount: number;
  readonly hasDirtyWorktrees: boolean;
  readonly nodeCount: number;
  readonly pendingApprovals: number;
  readonly keepAwake?: KeepAwakeStatus;
  readonly keepAwakeBusy: boolean;
  readonly canSelectPanel: (panel: PanelView) => boolean;
  readonly onSelectPanel: (panel: PanelView) => void;
  readonly onOpenPairMobile: () => void;
  readonly onOpenRemoteScreen?: () => void;
  readonly onToggleKeepAwake?: (enabled: boolean) => void;
  readonly onRefresh: () => void;
}

function SidebarUtilityRail({
  connected,
  refreshing,
  activePanel,
  discoveredChatCount,
  discoveredChatsLoaded,
  projectCount,
  activeAccount,
  quotaPct,
  activeWorktreesCount,
  hasDirtyWorktrees,
  nodeCount,
  pendingApprovals,
  keepAwake,
  keepAwakeBusy,
  canSelectPanel,
  onSelectPanel,
  onOpenPairMobile,
  onOpenRemoteScreen,
  onToggleKeepAwake,
  onRefresh,
}: SidebarUtilityRailProps) {
  const [moreToolsOpen, setMoreToolsOpen] = useState(true);
  const quotaTooltip = activeAccount
    ? `${activeAccount.label || activeAccount.id} (${activeAccount.id}) — ${quotaPct}% of 5h quota (${activeAccount.used5h}/${activeAccount.cap5h})`
    : undefined;

  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-foreground/8 px-2 py-2">
      <nav aria-label="Control Plane panels" className="flex flex-col gap-0.5">
        <button
          type="button"
          aria-label="Workspace"
          disabled={!canSelectPanel("PanelWorkspace")}
          onClick={() => onSelectPanel("PanelWorkspace")}
          className={cn(
            focusRing,
            "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
            activePanel === "PanelWorkspace"
              ? "bg-foreground/8 font-medium text-foreground"
              : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
          )}
        >
          <span aria-hidden className="shrink-0">Workspace</span>
          {connected ? (
            <span aria-hidden className="shrink-0 font-mono tabular-nums text-muted-foreground/80">
              {projectCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          aria-label="Chats"
          disabled={!canSelectPanel("PanelChats")}
          onClick={() => onSelectPanel("PanelChats")}
          className={cn(
            focusRing,
            "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
            activePanel === "PanelChats"
              ? "bg-foreground/8 font-medium text-foreground"
              : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
          )}
        >
          <span aria-hidden className="shrink-0">Chats</span>
          {connected && discoveredChatsLoaded ? (
            <span aria-hidden className="shrink-0 font-mono tabular-nums text-muted-foreground/80">
              {discoveredChatCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          aria-label="Worktrees"
          disabled={!canSelectPanel("PanelWorktrees")}
          onClick={() => onSelectPanel("PanelWorktrees")}
          className={cn(
            focusRing,
            "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
            activePanel === "PanelWorktrees"
              ? "bg-foreground/8 font-medium text-foreground"
              : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
          )}
        >
          <span aria-hidden>Worktrees</span>
          {connected ? (
            <span aria-hidden className="flex items-center gap-1.5 font-mono tabular-nums text-muted-foreground/80">
              {hasDirtyWorktrees ? <span className="size-1.5 rounded-full bg-warn" /> : null}
              <span>{activeWorktreesCount}</span>
            </span>
          ) : null}
        </button>

        <div className="mt-1 border-t border-foreground/8 pt-1">
          <button
            type="button"
            aria-label="More Tools"
            aria-expanded={moreToolsOpen}
            onClick={() => setMoreToolsOpen((prev) => !prev)}
            className={cn(
              focusRing,
              "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2.5 text-left text-xs text-muted-foreground/80 transition-colors hover:bg-foreground/5 hover:text-foreground",
            )}
          >
            <span aria-hidden className="font-medium tracking-tight">More Tools</span>
            <span aria-hidden className="flex items-center gap-1.5">
              {!moreToolsOpen && pendingApprovals > 0 ? (
                <span className="rounded-full bg-warn/15 px-1.5 py-0.5 font-mono text-xs text-warn">
                  {pendingApprovals}
                </span>
              ) : null}
              <svg
                width="11"
                height="11"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={cn("size-3 transition-transform", moreToolsOpen && "rotate-180")}
              >
                <path d="m4 6 4 4 4-4" />
              </svg>
            </span>
          </button>

          {moreToolsOpen ? (
            <div className="mt-0.5 flex flex-col gap-0.5">
              <button
                type="button"
                aria-label="Quotas"
                title={quotaTooltip}
                disabled={!canSelectPanel("PanelQuotas")}
                onClick={() => onSelectPanel("PanelQuotas")}
                className={cn(
                  focusRing,
                  "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
                  activePanel === "PanelQuotas"
                    ? "bg-foreground/8 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                <span aria-hidden className="shrink-0">Quotas</span>
                {activeAccount ? (
                  <span aria-hidden className="flex shrink-0 items-center gap-2">
                    <span className="font-mono tabular-nums text-muted-foreground/80">
                      {quotaPct}%
                    </span>
                    <span className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-foreground/10">
                      <span
                        className={cn(
                          "block h-full rounded-full transition-all",
                          quotaPct >= 85 ? "bg-warn" : "bg-foreground/45",
                        )}
                        style={{ width: `${quotaPct}%` }}
                      />
                    </span>
                  </span>
                ) : null}
              </button>

              <button
                type="button"
                aria-label="Mesh"
                disabled={!canSelectPanel("PanelMesh")}
                onClick={() => onSelectPanel("PanelMesh")}
                className={cn(
                  focusRing,
                  "flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors",
                  activePanel === "PanelMesh"
                    ? "bg-foreground/8 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
                )}
              >
                <span aria-hidden>Mesh</span>
                {connected ? (
                  <span aria-hidden className="flex items-center gap-1.5 font-mono tabular-nums">
                    {pendingApprovals > 0 ? (
                      <span className="rounded-full bg-warn/15 px-1.5 py-0.5 text-warn">
                        {pendingApprovals}
                      </span>
                    ) : null}
                    <span className="text-muted-foreground/80">{nodeCount}</span>
                  </span>
                ) : null}
              </button>
            </div>
          ) : null}
        </div>
      </nav>

      <div className="mt-1 flex items-center justify-between gap-1 border-t border-foreground/8 pt-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 min-w-0 flex-1 justify-start truncate rounded-lg px-2 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
          onClick={onOpenPairMobile}
        >
          Pair Mobile
        </Button>
        {connected && onOpenRemoteScreen ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Remote & Screen Control"
            title="Tailscale & Mac Screen Control"
            className="h-7 shrink-0 rounded-lg px-2 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
            onClick={onOpenRemoteScreen}
          >
            Screen
          </Button>
        ) : null}
        {connected && keepAwake && onToggleKeepAwake ? (
          <KeepAwakeToggle
            keepAwake={keepAwake}
            busy={keepAwakeBusy}
            onToggle={onToggleKeepAwake}
          />
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh"
          className="size-7 rounded-lg p-0 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
          disabled={refreshing}
          onClick={onRefresh}
        >
          {refreshing ? (
            <Spinner size="sm" aria-hidden />
          ) : (
            <svg
              aria-hidden
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-3.5"
            >
              <path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.5v2.5H11" />
            </svg>
          )}
        </Button>
      </div>
    </div>
  );
}

export function StudioSidebar({
  state,
  connection,
  activePanel,
  coordinatorBrain,
  activeSessionId,
  selectedProjectId,
  canSelectPanel,
  canSelectProject,
  onSelectPanel,
  onSelectProjectSession,
  onOpenPalette,
  onOpenAddProject,
  onOpenPairMobile,
  onOpenRemoteScreen,
  onToggleKeepAwake,
  onRefresh,
}: StudioSidebarProps) {
  const connected = connection === "ConnLive" && state.snapshot.connected;
  const snapshot = state.snapshot.connected ? state.snapshot : null;

  const projectCount = snapshot
    ? snapshot.projects.filter((p) => p.id !== VIBE_COORDINATOR_SESSION_ID).length
    : 0;
  const coordSession = snapshot ? resolveCoordinatorSession(snapshot, state.coordinatorStatus) : undefined;
  const coordBrainWire =
    state.coordinatorStatus?.brain ??
    snapshot?.coordinator?.brain ??
    machineBrainToWire(coordinatorBrain);
  const coordHarness =
    state.coordinatorStatus?.activeHarness ??
    snapshot?.coordinator?.activeHarness ??
    state.coordinatorActiveHarness;
  const coordBrainBadge =
    coordBrainWire === "auto"
      ? `Auto · ${formatHarnessDisplayName(coordHarness)}`
      : formatCoordinatorBrainLabel(coordBrainWire);
  const coordActive = activePanel === "PanelCoordinator";
  const activeAccount = snapshot ? findActiveAccount(snapshot) : undefined;
  const quotaPct = activeAccount
    ? Math.min(100, Math.round((activeAccount.used5h / Math.max(1, activeAccount.cap5h)) * 100))
    : 0;
  const activeWorktrees = snapshot
    ? snapshot.worktrees.filter((w) => resolveWorktreeStatus(w) !== "WtPruned")
    : [];
  const hasDirtyWorktrees = activeWorktrees.some((w) => w.dirty);
  const nodeCount = snapshot ? snapshot.nodes.length : 0;
  const pendingApprovals = snapshot
    ? snapshot.tasks.filter((t) => isTaskPendingApproval(t)).length
    : 0;

  const daemonTooltip = snapshot
    ? `Daemon Live · http://127.0.0.1:${snapshot.daemon.port} (v${snapshot.version})`
    : state.snapshot.connected
      ? `Daemon Live · http://127.0.0.1:${state.snapshot.daemon.port}`
      : state.snapshot.reason;
  const daemonTone =
    connection === "ConnLive" && snapshot
      ? "ok"
      : connection === "ConnConnecting"
        ? "muted"
        : "warn";
  const daemonLabel =
    connection === "ConnLive" && snapshot
      ? `Daemon Live :${snapshot.daemon.port}`
      : connection === "ConnConnecting"
        ? "Daemon Connecting"
        : "Daemon Offline";

  return (
    <aside className="flex min-h-0 w-64 shrink-0 flex-col border-r border-foreground/8 bg-card/45 backdrop-blur-xl">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-foreground/8 px-3">
        <div title={daemonTooltip} className="flex shrink-0 items-center gap-2">
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="size-4 shrink-0 text-foreground"
          >
            <rect x="3" y="3" width="7" height="18" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold tracking-tight text-foreground">
            vibemux
          </span>
          <StatusDot
            tone={daemonTone}
            label={daemonLabel}
            title={daemonTooltip}
            pulse={state.refreshing || connection === "ConnConnecting"}
            className={connected ? "ring-2 ring-ok/20" : "ring-2 ring-warn/20"}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Open command palette"
            title="Command Palette (⌘K)"
            className="h-7 rounded-lg px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
            onClick={onOpenPalette}
          >
            ⌘K
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="New project"
            title="New Project"
            className="size-7 rounded-lg p-0 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
            disabled={!connected}
            onClick={onOpenAddProject}
          >
            <svg
              aria-hidden
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              className="size-3.5"
            >
              <path d="M8 3v10M3 8h10" />
            </svg>
          </Button>
        </div>
      </div>

      {state.paired ? (
        <div className="flex shrink-0 items-center justify-between border-b border-foreground/8 bg-foreground/5 px-3 py-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-mono font-medium text-foreground">
            <StatusDot tone="ok" label="Paired session" />
            <span>Paired</span>
          </span>
          <span className="font-mono text-muted-foreground">Bearer session</span>
        </div>
      ) : null}

      <div className="shrink-0 border-b border-foreground/8 px-2 py-2">
        <button
          type="button"
          aria-label="Vibe Coordinator"
          disabled={!canSelectPanel("PanelCoordinator")}
          onClick={() => onSelectPanel("PanelCoordinator")}
          className={cn(
            focusRing,
            "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
            coordActive
              ? "border-foreground/15 bg-foreground/8 text-foreground"
              : "border-foreground/8 bg-transparent text-muted-foreground hover:border-foreground/12 hover:bg-foreground/5 hover:text-foreground",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {coordSession ? (
              <OscStatusBadge state={normalizeOscState(coordSession)} dotOnly />
            ) : (
              <StatusDot tone={connected ? "ok" : "muted"} label="Vibe Coordinator status" />
            )}
            <span className="truncate text-xs font-semibold tracking-tight text-foreground">
              Vibe Coordinator
            </span>
          </span>
          <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
            {coordBrainBadge}
          </span>
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-2.5">
          <span className="text-xs font-medium text-muted-foreground/80">Workspaces</span>
          {connected ? (
            <span className="font-mono text-xs tabular-nums text-muted-foreground/70">
              {projectCount}
            </span>
          ) : null}
        </div>
        {snapshot ? (
          <ProjectTreeList
            snapshot={snapshot}
            activePanel={activePanel}
            activeSessionId={activeSessionId}
            selectedProjectId={selectedProjectId}
            canSelectProject={canSelectProject}
            onSelectProjectSession={onSelectProjectSession}
            onOpenAddProject={onOpenAddProject}
          />
        ) : (
          <p className="px-2.5 py-2 text-xs text-muted-foreground/80">Daemon offline</p>
        )}
      </div>

      <SidebarUtilityRail
        connected={connected}
        refreshing={state.refreshing}
        activePanel={activePanel}
        discoveredChatCount={state.discoveredChatCounts.total}
        discoveredChatsLoaded={state.discoveredChatsLoaded}
        projectCount={projectCount}
        activeAccount={activeAccount}
        quotaPct={quotaPct}
        activeWorktreesCount={activeWorktrees.length}
        hasDirtyWorktrees={hasDirtyWorktrees}
        nodeCount={nodeCount}
        pendingApprovals={pendingApprovals}
        {...(snapshot?.keepAwake ? { keepAwake: snapshot.keepAwake } : {})}
        keepAwakeBusy={state.busyAction === "keep-awake"}
        canSelectPanel={canSelectPanel}
        onSelectPanel={onSelectPanel}
        onOpenPairMobile={onOpenPairMobile}
        {...(onOpenRemoteScreen ? { onOpenRemoteScreen } : {})}
        {...(onToggleKeepAwake ? { onToggleKeepAwake } : {})}
        onRefresh={onRefresh}
      />
    </aside>
  );
}
