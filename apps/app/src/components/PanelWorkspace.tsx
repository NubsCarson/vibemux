// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Card, CardTitle, EmptyState, Input, Label, Textarea, cn } from "@repo/ui";
import { type FormEvent, Suspense, lazy, useCallback, useRef, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type SpeechDictationHandle,
  isSpeechRecognitionSupported,
  startSpeechDictation,
} from "../speech.ts";
import {
  type ConnectedSnapshot,
  type PermissionMode,
  type QueuedPromptRecord,
  type SendMode,
  type SessionRecord,
  formatShortTime,
  normalizeOscState,
  normalizePermissionMode,
} from "../types.ts";
import {
  HarnessTag,
  OfflinePanelState,
  OscStatusBadge,
  PanelLoadingFallback,
  Select,
} from "./StatusPrimitives.tsx";
import { TerminalPane } from "./TerminalPane.tsx";

const LazyDiffCheckpointsDrawer = lazy(() =>
  import("./DiffCheckpointsDrawer.tsx").then((m) => ({ default: m.DiffCheckpointsDrawer })),
);

export interface PanelWorkspaceProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly selectedProjectId: string;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectProject: (projectId: string) => void;
}

interface AddProjectFormProps {
  readonly busy: boolean;
  readonly onSubmit: (name: string, rootPath: string, harness: string) => Promise<boolean>;
  readonly onCancel: () => void;
}

function AddProjectForm({ busy, onSubmit, onCancel }: AddProjectFormProps) {
  const [name, setName] = useState("");
  const [rootPath, setRootPath] = useState("");
  const [harness, setHarness] = useState("claude");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !rootPath.trim()) return;
    const ok = await onSubmit(name.trim(), rootPath.trim(), harness);
    if (ok) {
      setName("");
      setRootPath("");
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="flex flex-col gap-3 rounded-md bg-muted/40 p-3"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-project-name">Project name</Label>
        <Input
          id="add-project-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="vibemux"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-project-root">Repository path</Label>
        <Input
          id="add-project-root"
          value={rootPath}
          onChange={(event) => setRootPath(event.target.value)}
          placeholder="/Users/dev/repos/vibemux"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="add-project-harness">Root harness</Label>
        <Select
          id="add-project-harness"
          value={harness}
          onChange={(event) => setHarness(event.target.value)}
        >
          <option value="claude">claude</option>
          <option value="codex">codex</option>
          <option value="agy">agy</option>
          <option value="shell">shell</option>
        </Select>
      </div>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
          Create Project
        </Button>
      </div>
    </form>
  );
}

interface SpawnSubAgentFormProps {
  readonly snapshot: ConnectedSnapshot;
  readonly busy: boolean;
  readonly onSubmit: (
    harness: string,
    permissionMode: PermissionMode,
    accountId: string,
    worktreePath: string,
  ) => Promise<boolean>;
  readonly onCancel: () => void;
}

function SpawnSubAgentForm({ snapshot, busy, onSubmit, onCancel }: SpawnSubAgentFormProps) {
  const [harness, setHarness] = useState("codex");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("supervised");
  const [accountId, setAccountId] = useState("");
  const [worktreePath, setWorktreePath] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ok = await onSubmit(harness, permissionMode, accountId, worktreePath.trim());
    if (ok) setWorktreePath("");
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="spawn-harness">Harness</Label>
        <Select
          id="spawn-harness"
          value={harness}
          onChange={(event) => setHarness(event.target.value)}
        >
          <option value="claude">claude</option>
          <option value="codex">codex</option>
          <option value="agy">agy</option>
          <option value="shell">shell</option>
          <option value="docker">docker</option>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="spawn-permission-mode">Permission mode</Label>
        <Select
          id="spawn-permission-mode"
          value={permissionMode}
          onChange={(event) => setPermissionMode(normalizePermissionMode(event.target.value))}
        >
          <option value="supervised">supervised</option>
          <option value="auto-edits">auto-edits</option>
          <option value="full-access">full-access</option>
          <option value="plan">plan</option>
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="spawn-account">Account</Label>
        <Select
          id="spawn-account"
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
        >
          <option value="">Auto-routed</option>
          {snapshot.accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.label} ({acc.provider})
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="spawn-worktree">Worktree path</Label>
        <Input
          id="spawn-worktree"
          value={worktreePath}
          onChange={(event) => setWorktreePath(event.target.value)}
          placeholder="Optional worktree"
        />
      </div>
      <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
          Launch Sub-Agent
        </Button>
      </div>
    </form>
  );
}

interface PromptQueueBarProps {
  readonly sessionId: string;
  readonly queuedPrompts: readonly QueuedPromptRecord[];
  readonly busyAction: string | null;
  readonly onSteer: (queueId: string) => void;
  readonly onRemove: (queueId: string) => void;
}

function PromptQueueBar({
  sessionId,
  queuedPrompts,
  busyAction,
  onSteer,
  onRemove,
}: PromptQueueBarProps) {
  if (queuedPrompts.length === 0) return null;

  return (
    <div aria-label="Queued prompts" className="flex flex-col gap-1.5 rounded-md bg-muted/40 p-2.5">
      <span className="font-mono text-xs font-medium text-muted-foreground">
        Queued prompts ({queuedPrompts.length})
      </span>
      <ul className="flex flex-col divide-y divide-border">
        {queuedPrompts.map((item, index) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate font-mono text-foreground">
              #{index + 1} {item.text}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 px-2 text-xs sm:h-7 sm:min-h-0"
                loading={busyAction === `steer:${sessionId}:${item.id}`}
                onClick={() => onSteer(item.id)}
              >
                Steer Now
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 px-2 text-xs text-destructive sm:h-7 sm:min-h-0"
                loading={busyAction === `unqueue:${sessionId}:${item.id}`}
                onClick={() => onRemove(item.id)}
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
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
      className="flex flex-col gap-2"
    >
      {speechError ? <Alert variant="warn">{speechError}</Alert> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {mentionTargets.map((mention) => (
            <Button
              key={mention}
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 px-2 font-mono text-xs sm:h-7 sm:min-h-0"
              onClick={() => setPrompt((prev) => (prev ? `${prev} ${mention} ` : `${mention} `))}
            >
              {mention}
            </Button>
          ))}
        </div>
        {speechSupported ? (
          <Button
            type="button"
            variant={listening ? "destructive" : "outline"}
            size="sm"
            className="min-h-11 px-2.5 text-xs sm:h-7 sm:min-h-0"
            onClick={handleToggleDictation}
          >
            {listening ? "Stop Mic" : "Dictate"}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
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
          placeholder={`Send prompt to ${sessionId} or @claude / @codex / @agy / @node...`}
          rows={2}
          className="min-w-0 flex-1 font-mono text-sm"
        />
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 sm:min-h-9"
            disabled={!prompt.trim()}
            loading={busy}
            onClick={() => {
              void dispatch("immediate");
            }}
          >
            Send Now (Steer)
          </Button>
          <Button
            type="submit"
            variant="primary"
            className="min-h-11 sm:min-h-9"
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

interface ProjectRailProps {
  readonly snapshot: ConnectedSnapshot;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly activeSessionId: string;
  readonly selectedProjectId: string;
  readonly canSelectProject: (projectId: string) => boolean;
  readonly onSelectProject: (projectId: string) => void;
  readonly onSwitchSession: (sessionId: string) => void;
}

function ProjectRail({
  snapshot,
  state,
  store,
  activeSessionId,
  selectedProjectId,
  canSelectProject,
  onSelectProject,
  onSwitchSession,
}: ProjectRailProps) {
  const [showAddProject, setShowAddProject] = useState(false);
  const [searchInput, setSearchInput] = useState("");

  return (
    <aside className="flex min-w-0 flex-col gap-4">
      <Card className="gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Projects</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => setShowAddProject((prev) => !prev)}
          >
            {showAddProject ? "Close" : "Add Project"}
          </Button>
        </div>
        {showAddProject ? (
          <AddProjectForm
            busy={state.busyAction === "add-project"}
            onCancel={() => setShowAddProject(false)}
            onSubmit={async (name, rootPath, harness) => {
              const res = await store.runAction(
                "add-project",
                "/api/projects",
                { name, rootPath, harness },
                `Added project ${name}`,
              );
              if (res.ok) setShowAddProject(false);
              return res.ok;
            }}
          />
        ) : null}

        {snapshot.projects.length === 0 ? (
          <EmptyState title="No projects registered yet" className="p-4" />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {snapshot.projects.map((project) => {
              const rootSession = snapshot.sessions.find((s) => s.id === project.rootSessionId);
              const children = snapshot.sessions.filter(
                (s) => s.projectId === project.id && s.parentId !== null,
              );
              const isSelected = selectedProjectId === project.id;
              const projectSelectable = canSelectProject(project.id);

              return (
                <li
                  key={project.id}
                  className={cn(
                    "flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0",
                    isSelected && "rounded-md bg-accent/40 px-2 py-2.5",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant={isSelected ? "primary" : "ghost"}
                      size="sm"
                      className="min-h-11 min-w-0 flex-1 justify-start truncate px-2 font-semibold sm:h-7 sm:min-h-0"
                      disabled={!projectSelectable}
                      onClick={() => {
                        onSelectProject(project.id);
                        if (project.rootSessionId) onSwitchSession(project.rootSessionId);
                      }}
                    >
                      {project.name}
                    </Button>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                      {project.activeSessions} active
                    </span>
                  </div>
                  <span className="truncate px-1 font-mono text-xs text-muted-foreground">
                    {project.rootPath}
                  </span>

                  <div className="flex flex-col gap-1 border-l-2 border-border pl-2">
                    {rootSession ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (projectSelectable) onSelectProject(project.id);
                          onSwitchSession(rootSession.id);
                        }}
                        className={cn(
                          "flex min-h-11 items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs transition-colors sm:min-h-0",
                          activeSessionId === rootSession.id
                            ? "bg-primary/10 font-medium text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <HarnessTag harness={rootSession.harness} />
                          <span className="truncate font-mono">root</span>
                        </span>
                        <OscStatusBadge state={normalizeOscState(rootSession)} />
                      </button>
                    ) : null}

                    {children.map((child) => (
                      <button
                        key={child.id}
                        type="button"
                        onClick={() => {
                          if (projectSelectable) onSelectProject(project.id);
                          onSwitchSession(child.id);
                        }}
                        className={cn(
                          "flex min-h-11 items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs transition-colors sm:min-h-0",
                          activeSessionId === child.id
                            ? "bg-primary/10 font-medium text-foreground"
                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <HarnessTag harness={child.harness} />
                          <span className="truncate font-mono">{child.id}</span>
                        </span>
                        <OscStatusBadge state={normalizeOscState(child)} />
                      </button>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="gap-3 p-4">
        <CardTitle>Archive Search</CardTitle>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void store.search(searchInput);
          }}
          className="flex items-center gap-2"
        >
          <Input
            aria-label="Search transcripts and archives"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="FTS5 transcript query..."
          />
          <Button type="submit" variant="secondary" size="sm" className="min-h-11 sm:min-h-8" loading={state.searchLoading}>
            Search
          </Button>
        </form>
        {state.searchResults.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {state.searchResults.map((hit) => (
              <li key={`${hit.sessionId}:${hit.updatedAt}`}>
                <button
                  type="button"
                  onClick={() => onSwitchSession(hit.sessionId)}
                  className="flex min-h-11 w-full flex-col gap-1 py-2 text-left text-xs hover:bg-accent sm:min-h-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-foreground">{hit.sessionId}</span>
                    <span className="font-mono text-muted-foreground">
                      {hit.archived ? "archived" : "live"} · {formatShortTime(hit.updatedAt)}
                    </span>
                  </div>
                  <p className="line-clamp-2 font-mono text-muted-foreground">{hit.snippet}</p>
                </button>
              </li>
            ))}
          </ul>
        ) : state.searchQuery ? (
          <p className="text-xs text-muted-foreground">No transcript matches for &ldquo;{state.searchQuery}&rdquo;.</p>
        ) : null}
      </Card>
    </aside>
  );
}

function resolveActiveSession(
  snapshot: ConnectedSnapshot,
  selectedSessionId: string,
  selectedProjectId: string,
): SessionRecord | undefined {
  const byId = snapshot.sessions.find((s) => s.id === selectedSessionId);
  if (byId) return byId;
  if (selectedProjectId) {
    const project = snapshot.projects.find((p) => p.id === selectedProjectId);
    if (project) {
      const root = snapshot.sessions.find((s) => s.id === project.rootSessionId);
      if (root) return root;
    }
    const inProject = snapshot.sessions.find((s) => s.projectId === selectedProjectId && !s.archived);
    if (inProject) return inProject;
  }
  return snapshot.sessions.find((s) => !s.archived && s.parentId === null) ?? snapshot.sessions[0];
}

export function PanelWorkspace({
  state,
  store,
  selectedProjectId,
  canSelectProject,
  onSelectProject,
}: PanelWorkspaceProps) {
  const [showSpawn, setShowSpawn] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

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
  const streamEntry = activeSession ? state.streamBuffers[activeSession.id] : undefined;
  const terminalOutput = !activeSession
    ? ""
    : streamEntry?.authoritative
      ? streamEntry.text
      : `${activeSession.recentOutput}${streamEntry?.text ?? ""}`;
  const isRootSession = activeSession ? activeSession.parentId === null : false;
  const mentionTargets = ["@claude", "@codex", "@agy", ...snapshot.nodes.filter((n) => n.online).map((n) => `@${n.id}`)];
  const checkpoints = activeSession ? (state.checkpointsBySession[activeSession.id] ?? []) : [];
  const sessionDiff = activeSession ? (state.diffBySession[activeSession.id] ?? null) : null;
  const queuedPrompts = activeSession?.queuedPrompts ?? [];
  const permissionMode = activeSession?.permissionMode ?? "supervised";

  function handleSwitchSession(sessionId: string) {
    store.selectSession(sessionId);
    if (showDiff) {
      void store.loadDiffAndCheckpoints(sessionId);
    }
  }

  function handleToggleDiff() {
    if (!activeSession) return;
    const next = !showDiff;
    setShowDiff(next);
    if (next) {
      void store.loadDiffAndCheckpoints(activeSession.id);
    }
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <ProjectRail
        snapshot={snapshot}
        state={state}
        store={store}
        activeSessionId={activeSession?.id ?? ""}
        selectedProjectId={selectedProjectId}
        canSelectProject={canSelectProject}
        onSelectProject={onSelectProject}
        onSwitchSession={handleSwitchSession}
      />

      <section className="flex min-w-0 flex-col gap-4">
        {!activeSession ? (
          <Card className="p-6">
            <EmptyState title="Select or create a project to open its root session" />
          </Card>
        ) : (
          <Card className="gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
              <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="font-mono">{activeSession.id}</CardTitle>
                  <HarnessTag harness={activeSession.harness} />
                  <OscStatusBadge state={normalizeOscState(activeSession)} />
                  <span className="font-mono text-xs text-muted-foreground">
                    {isRootSession ? "root chat" : `child of ${activeSession.parentId}`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground">
                  <span>mode:{permissionMode}</span>
                  {activeSession.accountId ? <span>account:{activeSession.accountId}</span> : null}
                  {activeSession.branch ? <span>branch:{activeSession.branch}</span> : null}
                  {activeSession.pid ? <span>pid:{activeSession.pid}</span> : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant={showDiff ? "primary" : "outline"}
                  size="sm"
                  className="min-h-11 sm:min-h-8"
                  onClick={handleToggleDiff}
                >
                  Diff &amp; Checkpoints
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 sm:min-h-8"
                  onClick={() => setShowSpawn((prev) => !prev)}
                >
                  {showSpawn ? "Close Spawn" : "Spawn Sub-Agent"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-11 sm:min-h-8"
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
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="min-h-11 sm:min-h-8"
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
              </div>
            </div>

            {showSpawn ? (
              <SpawnSubAgentForm
                snapshot={snapshot}
                busy={state.busyAction === `spawn:${activeSession.projectId}`}
                onCancel={() => setShowSpawn(false)}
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
                  if (res.ok) setShowSpawn(false);
                  return res.ok;
                }}
              />
            ) : null}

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
                  onClose={() => setShowDiff(false)}
                />
              </Suspense>
            ) : null}

            <TerminalPane
              output={terminalOutput}
              oscState={normalizeOscState(activeSession)}
              oscMessage={activeSession.oscMessage}
              lineCount={activeSession.lineCount}
              alive={activeSession.alive}
            />

            <PromptQueueBar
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
          </Card>
        )}
      </section>
    </div>
  );
}
