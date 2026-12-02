// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Spinner, cn } from "@repo/ui";
import { type PanelView } from "../../gen/app.effect.vibe";
import { type ControlPlaneState } from "../controlPlaneStore.ts";
import {
  type AccountRecord,
  type ConnectedSnapshot,
  formatProjectLabel,
  isTaskPendingApproval,
  normalizeOscState,
  resolveWorktreeStatus,
} from "../types.ts";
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
  if (snapshot.projects.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 px-2 py-4">
        <p className="text-xs text-muted-foreground">No projects registered yet.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:h-7 sm:min-h-0"
          onClick={onOpenAddProject}
        >
          New Project
        </Button>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-1">
      {snapshot.projects.map((project) => {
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
                "group flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors md:min-h-8",
                isActiveRoot || isSelectedProject
                  ? "bg-accent text-accent-foreground"
                  : "text-foreground hover:bg-accent/60",
                isDisabled && "cursor-default",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                {rootSession ? (
                  <OscStatusBadge state={normalizeOscState(rootSession)} dotOnly />
                ) : (
                  <StatusDot tone="muted" label="No active session" />
                )}
                <span className="truncate text-sm font-medium">{projectLabel}</span>
              </span>
              {rootSession?.branch ? (
                <span className="max-w-20 shrink-0 truncate font-mono text-xs text-muted-foreground">
                  {rootSession.branch}
                </span>
              ) : null}
            </button>

            {children.length > 0 ? (
              <div className="mt-0.5 ml-3 flex flex-col gap-0.5 border-l border-border/70 pl-2">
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
                        "flex min-h-11 w-full items-center justify-between gap-1.5 rounded-sm px-2 py-1 text-left text-xs transition-colors md:min-h-7",
                        childActive
                          ? "bg-primary/10 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                      )}
                    >
                      <span className="min-w-0 truncate font-mono">↳ {childLabel}</span>
                      <OscStatusBadge state={normalizeOscState(child)} dotOnly />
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
  readonly activePanel: PanelView;
  readonly activeSessionId: string;
  readonly selectedProjectId: string;
  readonly canSelectPanel: (panel: PanelView) => boolean;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectPanel: (panel: PanelView) => void;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onOpenPalette: () => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenPairMobile: () => void;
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
  readonly projectCount: number;
  readonly activeAccount: AccountRecord | undefined;
  readonly quotaPct: number;
  readonly activeWorktreesCount: number;
  readonly hasDirtyWorktrees: boolean;
  readonly nodeCount: number;
  readonly pendingApprovals: number;
  readonly canSelectPanel: (panel: PanelView) => boolean;
  readonly onSelectPanel: (panel: PanelView) => void;
  readonly onOpenPairMobile: () => void;
  readonly onRefresh: () => void;
}

function SidebarUtilityRail({
  connected,
  refreshing,
  activePanel,
  projectCount,
  activeAccount,
  quotaPct,
  activeWorktreesCount,
  hasDirtyWorktrees,
  nodeCount,
  pendingApprovals,
  canSelectPanel,
  onSelectPanel,
  onOpenPairMobile,
  onRefresh,
}: SidebarUtilityRailProps) {
  return (
    <div className="flex shrink-0 flex-col gap-1 border-t border-border/60 p-2">
      <nav aria-label="Control Plane panels" className="flex flex-col gap-0.5">
        <button
          type="button"
          aria-label="Workspace"
          disabled={!canSelectPanel("PanelWorkspace")}
          onClick={() => onSelectPanel("PanelWorkspace")}
          className={cn(
            "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors",
            activePanel === "PanelWorkspace"
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <span aria-hidden>Workspace</span>
          {connected ? (
            <span aria-hidden className="font-mono tabular-nums text-muted-foreground">
              {projectCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          aria-label="Quotas"
          disabled={!canSelectPanel("PanelQuotas")}
          onClick={() => onSelectPanel("PanelQuotas")}
          className={cn(
            "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors",
            activePanel === "PanelQuotas"
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <span aria-hidden>Quotas</span>
          {activeAccount ? (
            <span aria-hidden className="flex min-w-0 items-center gap-1.5">
              <span className="max-w-20 truncate font-mono text-muted-foreground">
                {activeAccount.id}
              </span>
              <span className="h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-secondary">
                <span
                  className={cn(
                    "block h-full rounded-full",
                    quotaPct >= 85 ? "bg-warn" : "bg-primary",
                  )}
                  style={{ width: `${quotaPct}%` }}
                />
              </span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          aria-label="Worktrees"
          disabled={!canSelectPanel("PanelWorktrees")}
          onClick={() => onSelectPanel("PanelWorktrees")}
          className={cn(
            "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors",
            activePanel === "PanelWorktrees"
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <span aria-hidden>Worktrees</span>
          {connected ? (
            <span aria-hidden className="flex items-center gap-1.5 font-mono tabular-nums text-muted-foreground">
              {hasDirtyWorktrees ? <span className="size-1.5 rounded-full bg-warn" /> : null}
              <span>{activeWorktreesCount}</span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          aria-label="Mesh"
          disabled={!canSelectPanel("PanelMesh")}
          onClick={() => onSelectPanel("PanelMesh")}
          className={cn(
            "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors",
            activePanel === "PanelMesh"
              ? "bg-accent font-medium text-accent-foreground"
              : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          <span aria-hidden>Mesh</span>
          {connected ? (
            <span aria-hidden className="flex items-center gap-1.5 font-mono tabular-nums">
              {pendingApprovals > 0 ? (
                <span className="rounded-sm bg-warn/15 px-1.5 py-0.5 text-warn">
                  {pendingApprovals}
                </span>
              ) : null}
              <span className="text-muted-foreground">{nodeCount}</span>
            </span>
          ) : null}
        </button>
      </nav>

      <div className="mt-1 flex items-center justify-between gap-1 border-t border-border/50 pt-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 flex-1 justify-start px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={onOpenPairMobile}
        >
          Pair Mobile
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh"
          className="size-7 p-0 text-muted-foreground hover:text-foreground"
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
  activePanel,
  activeSessionId,
  selectedProjectId,
  canSelectPanel,
  canSelectProject,
  onSelectPanel,
  onSelectProjectSession,
  onOpenPalette,
  onOpenAddProject,
  onOpenPairMobile,
  onRefresh,
}: StudioSidebarProps) {
  const connected = state.snapshot.connected;
  const snapshot = connected ? state.snapshot : null;

  const projectCount = snapshot ? snapshot.projects.length : 0;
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

  return (
    <aside className="flex min-h-0 w-64 shrink-0 flex-col border-r border-border bg-card/40">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <svg
            aria-hidden
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="size-4 shrink-0 text-primary"
          >
            <rect x="3" y="3" width="7" height="18" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span className="truncate font-mono text-sm font-semibold tracking-tight text-foreground">
            vibemux
          </span>
          <StatusDot
            tone={connected ? "ok" : "warn"}
            label={connected ? "Daemon Live" : "Daemon Offline"}
            pulse={state.refreshing}
          />
          {connected ? (
            <span className="truncate font-mono text-xs text-muted-foreground">
              Live :{state.snapshot.daemon.port}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Open command palette"
            className="h-7 px-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
            onClick={onOpenPalette}
          >
            ⌘K
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="New project"
            className="size-7 p-0 text-muted-foreground hover:text-foreground"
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
        <div className="flex shrink-0 items-center justify-between border-b border-border/50 bg-ok/5 px-3 py-1 text-xs">
          <span className="font-mono font-medium text-ok">Paired</span>
          <span className="font-mono text-muted-foreground">Bearer session</span>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="text-xs font-medium text-muted-foreground">Projects</span>
          {connected ? (
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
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
          <p className="px-2 py-2 text-xs text-muted-foreground">Daemon offline</p>
        )}
      </div>

      <SidebarUtilityRail
        connected={connected}
        refreshing={state.refreshing}
        activePanel={activePanel}
        projectCount={projectCount}
        activeAccount={activeAccount}
        quotaPct={quotaPct}
        activeWorktreesCount={activeWorktrees.length}
        hasDirtyWorktrees={hasDirtyWorktrees}
        nodeCount={nodeCount}
        pendingApprovals={pendingApprovals}
        canSelectPanel={canSelectPanel}
        onSelectPanel={onSelectPanel}
        onOpenPairMobile={onOpenPairMobile}
        onRefresh={onRefresh}
      />
    </aside>
  );
}
