// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogContent, DialogTitle, Input, Spinner } from "@repo/ui";
import { type FormEvent, useMemo, useState } from "react";
import { type PanelView } from "../../gen/app.effect.vibe";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  formatProjectLabel,
  formatShortTime,
  normalizeOscState,
} from "../types.ts";
import { HarnessTag, OscStatusBadge } from "./StatusPrimitives.tsx";

export interface CommandPaletteDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly activePanel: PanelView;
  readonly onNavigatePanel: (panel: PanelView) => void;
  readonly onSelectProjectSession: (projectId: string, sessionId: string) => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenPairMobile: () => void;
}

interface QuickActionItem {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly keywords: string;
  readonly run: () => void;
}

interface QuickActionArgs {
  readonly activePanel: PanelView;
  readonly onNavigatePanel: (panel: PanelView) => void;
  readonly onOpenAddProject: () => void;
  readonly onOpenPairMobile: () => void;
  readonly onRefresh: () => void;
}

function buildQuickActions({
  activePanel,
  onNavigatePanel,
  onOpenAddProject,
  onOpenPairMobile,
  onRefresh,
}: QuickActionArgs): readonly QuickActionItem[] {
  const navItems: QuickActionItem[] = [];
  if (activePanel !== "PanelChats") {
    navItems.push({
      id: "nav-chats",
      label: "Go to Chats",
      hint: "Antigravity, Claude & Codex",
      keywords: "chats local history transcripts antigravity claude codex",
      run: () => onNavigatePanel("PanelChats"),
    });
  }
  if (activePanel !== "PanelWorkspace") {
    navItems.push({
      id: "nav-workspace",
      label: "Go to Workspace",
      hint: "Terminal canvas",
      keywords: "workspace terminal projects",
      run: () => onNavigatePanel("PanelWorkspace"),
    });
  }
  if (activePanel !== "PanelQuotas") {
    navItems.push({
      id: "nav-quotas",
      label: "Go to Quotas",
      hint: "Accounts & failover",
      keywords: "quotas accounts rate limit failover",
      run: () => onNavigatePanel("PanelQuotas"),
    });
  }
  if (activePanel !== "PanelWorktrees") {
    navItems.push({
      id: "nav-worktrees",
      label: "Go to Worktrees",
      hint: "Git worktrees & disk",
      keywords: "worktrees git disk prune merge",
      run: () => onNavigatePanel("PanelWorktrees"),
    });
  }
  if (activePanel !== "PanelMesh") {
    navItems.push({
      id: "nav-mesh",
      label: "Go to Mesh",
      hint: "Nodes, approvals & MCP",
      keywords: "mesh nodes bridge approvals mcp audit",
      run: () => onNavigatePanel("PanelMesh"),
    });
  }
  return [
    ...navItems,
    {
      id: "action-new-project",
      label: "New Project",
      hint: "Register repository",
      keywords: "add new create project repo",
      run: onOpenAddProject,
    },
    {
      id: "action-pair-mobile",
      label: "Pair Mobile",
      hint: "Generate QR code",
      keywords: "pair mobile qr phone tailscale",
      run: onOpenPairMobile,
    },
    {
      id: "action-refresh",
      label: "Refresh Daemon Snapshot",
      hint: "Sync live state",
      keywords: "refresh reload sync daemon",
      run: onRefresh,
    },
  ];
}

interface ArchiveResultsSectionProps {
  readonly state: ControlPlaneState;
  readonly onSelectHit: (projectId: string, sessionId: string) => void;
}

function ArchiveResultsSection({ state, onSelectHit }: ArchiveResultsSectionProps) {
  if (state.searchLoading) {
    return (
      <div className="flex items-center justify-center py-4">
        <Spinner size="sm" label="Searching FTS5 archive" />
      </div>
    );
  }
  if (state.searchResults.length > 0) {
    return (
      <section className="flex flex-col gap-0.5 border-t border-foreground/8 pt-2">
        <span className="px-2 py-1 text-xs font-medium text-muted-foreground">
          Archive Matches ({state.searchResults.length})
        </span>
        {state.searchResults.map((hit) => (
          <button
            key={`${hit.sessionId}:${hit.updatedAt}`}
            type="button"
            onClick={() => onSelectHit(hit.projectId, hit.sessionId)}
            className="flex min-h-11 flex-col gap-1 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-foreground/8 hover:text-foreground sm:min-h-0"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-medium text-foreground">{hit.sessionId}</span>
              <span className="font-mono text-muted-foreground">
                {hit.archived ? "archived" : "live"} · {formatShortTime(hit.updatedAt)}
              </span>
            </div>
            <p className="line-clamp-2 font-mono text-muted-foreground">{hit.snippet}</p>
          </button>
        ))}
      </section>
    );
  }
  if (state.searchQuery) {
    return (
      <p className="border-t border-foreground/8 px-2.5 pt-2.5 text-xs text-muted-foreground">
        No archive transcript matches for &ldquo;{state.searchQuery}&rdquo;.
      </p>
    );
  }
  return null;
}

export function CommandPaletteDialog({
  open,
  onOpenChange,
  state,
  store,
  activePanel,
  onNavigatePanel,
  onSelectProjectSession,
  onOpenAddProject,
  onOpenPairMobile,
}: CommandPaletteDialogProps) {
  const [query, setQuery] = useState("");

  const needle = query.trim().toLowerCase();
  const connected = state.snapshot.connected;

  const filteredProjects = useMemo(() => {
    if (!state.snapshot.connected) return [];
    const list = state.snapshot.projects;
    if (!needle) return list;
    return list.filter((p) => {
      const label = formatProjectLabel(p).toLowerCase();
      return label.includes(needle) || p.id.toLowerCase().includes(needle);
    });
  }, [state.snapshot, needle]);

  const filteredSessions = useMemo(() => {
    if (!state.snapshot.connected) return [];
    const childSessions = state.snapshot.sessions.filter((s) => s.parentId !== null);
    if (!needle) return childSessions;
    return childSessions.filter(
      (s) =>
        s.id.toLowerCase().includes(needle) ||
        s.harness.toLowerCase().includes(needle) ||
        (s.branch ?? "").toLowerCase().includes(needle),
    );
  }, [state.snapshot, needle]);

  const allSessions = state.snapshot.connected ? state.snapshot.sessions : [];
  const quickActions = buildQuickActions({
    activePanel,
    onNavigatePanel,
    onOpenAddProject,
    onOpenPairMobile,
    onRefresh: () => {
      void store.refresh();
    },
  });

  const filteredActions = needle
    ? quickActions.filter(
        (item) =>
          item.label.toLowerCase().includes(needle) ||
          item.keywords.toLowerCase().includes(needle),
      )
    : quickActions;

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!connected || !query.trim()) return;
    void store.search(query.trim());
  }

  function closeAndRun(fn: () => void) {
    onOpenChange(false);
    fn();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-0 overflow-hidden rounded-xl border-foreground/10 bg-popover/85 p-0 shadow-lg backdrop-blur-xl">
        <DialogTitle className="sr-only">Command Palette</DialogTitle>
        <form
          onSubmit={handleSearchSubmit}
          className="flex items-center gap-2 border-b border-foreground/8 px-3 py-2.5 pr-10"
        >
          <Input
            aria-label="Command palette and FTS5 archive search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Jump to project, panel, or Enter to search FTS5 archive..."
            className="h-9 border-0 bg-transparent px-1 text-sm focus-visible:ring-0 focus-visible:ring-offset-0"
          />
          {connected && query.trim() ? (
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              className="min-h-11 shrink-0 rounded-full sm:h-7 sm:min-h-0"
              loading={state.searchLoading}
            >
              Search Archive
            </Button>
          ) : null}
        </form>

        <div className="flex max-h-96 flex-col gap-3 overflow-y-auto p-2.5">
          {filteredProjects.length > 0 ? (
            <section className="flex flex-col gap-0.5">
              <span className="px-2 py-1 text-xs font-medium text-muted-foreground">Projects</span>
              {filteredProjects.map((project) => {
                const root = allSessions.find((s) => s.id === project.rootSessionId);
                return (
                  <button
                    key={project.id}
                    type="button"
                    title={project.rootPath}
                    onClick={() =>
                      closeAndRun(() =>
                        onSelectProjectSession(project.id, project.rootSessionId || project.id),
                      )
                    }
                    className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-foreground/8 hover:text-foreground sm:min-h-0"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {root ? <OscStatusBadge state={normalizeOscState(root)} dotOnly /> : null}
                      <span className="truncate font-medium text-foreground">
                        {formatProjectLabel(project)}
                      </span>
                    </span>
                    {root?.branch ? (
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        {root.branch}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </section>
          ) : null}

          {filteredSessions.length > 0 ? (
            <section className="flex flex-col gap-0.5">
              <span className="px-2 py-1 text-xs font-medium text-muted-foreground">Sub-Agents</span>
              {filteredSessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  onClick={() =>
                    closeAndRun(() => onSelectProjectSession(session.projectId, session.id))
                  }
                  className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-foreground/8 hover:text-foreground sm:min-h-0"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <OscStatusBadge state={normalizeOscState(session)} dotOnly />
                    <HarnessTag harness={session.harness} />
                    <span className="truncate font-mono text-foreground">
                      {session.branch || session.id}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">{session.id}</span>
                </button>
              ))}
            </section>
          ) : null}

          {filteredActions.length > 0 ? (
            <section className="flex flex-col gap-0.5">
              <span className="px-2 py-1 text-xs font-medium text-muted-foreground">Commands</span>
              {filteredActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => closeAndRun(action.run)}
                  className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-foreground/8 hover:text-foreground sm:min-h-0"
                >
                  <span className="text-foreground">{action.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">{action.hint}</span>
                </button>
              ))}
            </section>
          ) : null}

          <ArchiveResultsSection
            state={state}
            onSelectHit={(projectId, sessionId) =>
              closeAndRun(() => onSelectProjectSession(projectId, sessionId))
            }
          />

          {filteredProjects.length === 0 &&
          filteredSessions.length === 0 &&
          filteredActions.length === 0 &&
          !state.searchLoading &&
          state.searchResults.length === 0 ? (
            <p className="px-2.5 py-4 text-center text-xs text-muted-foreground">
              No local matches. Press Enter to search FTS5 transcripts.
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
