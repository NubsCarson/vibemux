// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, EmptyState, Progress, cn } from "@repo/ui";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type WorktreeRecord,
  formatCompactPath,
  formatPathBasename,
  isWorktreeAutoMergeable,
  isWorktreeBackupable,
  isWorktreePruneSafe,
  isWorktreeVerifiable,
  resolveWorktreeStatus,
} from "../types.ts";
import { OfflinePanelState, StatusDot } from "./StatusPrimitives.tsx";

export interface PanelWorktreesProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

interface WorktreeRowProps {
  readonly wt: WorktreeRecord;
  readonly busyAction: string | null;
  readonly onAction: (kind: "verify" | "merge" | "backup" | "prune") => void;
}

function WorktreeRow({ wt, busyAction, onAction }: WorktreeRowProps) {
  const status = resolveWorktreeStatus(wt);
  const canVerify = isWorktreeVerifiable(wt);
  const canMerge = isWorktreeAutoMergeable(wt);
  const canBackup = isWorktreeBackupable(wt);
  const pruneSafe = isWorktreePruneSafe(wt);
  const unpushed = wt.unpushedCommits ?? 0;

  const tone =
    status === "WtPruned"
      ? "muted"
      : status === "WtDirty"
        ? "warn"
        : status === "WtMerged" || status === "WtVerified"
          ? "ok"
          : "muted";

  const statusText =
    status === "WtPruned"
      ? "Pruned"
      : status === "WtMerged"
        ? "Merged"
        : status === "WtBackedUp"
          ? "Backed Up"
          : status === "WtVerified"
            ? "Verified"
            : status === "WtDirty"
              ? "Dirty"
              : "Active";

  return (
    <li
      className={cn(
        "flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between",
        status === "WtPruned" && "opacity-60",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot tone={tone} label={`Worktree ${wt.id} ${statusText}`} />
          <span className="truncate font-mono text-sm font-medium text-foreground">
            {wt.branch || wt.id}
          </span>
          <span className="font-mono text-xs text-muted-foreground">{statusText}</span>
          {wt.external ? (
            <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              external · {wt.source}
            </span>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">{wt.source}</span>
          )}
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {wt.sizeMb} MB
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 font-mono text-xs text-muted-foreground">
          <span title={wt.path} className="truncate">
            {formatCompactPath(wt.path, 3)}
          </span>
          {wt.repoRoot ? (
            <span title={wt.repoRoot} className="shrink-0">
              repo:{formatPathBasename(wt.repoRoot)}
            </span>
          ) : null}
          {unpushed > 0 ? <span className="shrink-0 text-warn">{unpushed} unpushed</span> : null}
          {wt.backedUp && wt.backupRef ? (
            <span className="truncate text-muted-foreground">backup:{wt.backupRef}</span>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:h-7 sm:min-h-0"
          disabled={!canVerify}
          loading={busyAction === `wt-verify:${wt.id}`}
          onClick={() => onAction("verify")}
        >
          Verify
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label="Merge to develop"
          className="min-h-11 rounded-full sm:h-7 sm:min-h-0"
          disabled={!canMerge}
          loading={busyAction === `wt-merge:${wt.id}`}
          onClick={() => onAction("merge")}
        >
          Merge
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:h-7 sm:min-h-0"
          disabled={!canBackup}
          loading={busyAction === `wt-backup:${wt.id}`}
          onClick={() => onAction("backup")}
        >
          Backup
        </Button>
        <Button
          type="button"
          variant={pruneSafe ? "destructive" : "outline"}
          size="sm"
          title={
            pruneSafe
              ? "Prune worktree"
              : "Locked: back up or merge dirty/unpushed worktree before pruning"
          }
          className={cn(
            "min-h-11 rounded-full sm:h-7 sm:min-h-0",
            !pruneSafe && "border-foreground/15 bg-card/50",
          )}
          disabled={!pruneSafe}
          loading={busyAction === `wt-prune:${wt.id}`}
          onClick={() => onAction("prune")}
        >
          Prune
        </Button>
      </div>
    </li>
  );
}

export function PanelWorktrees({ state, store }: PanelWorktreesProps) {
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

  const { disk, worktrees } = state.snapshot;
  const activeCount = worktrees.filter((w) => resolveWorktreeStatus(w) !== "WtPruned").length;
  const externalCount = worktrees.filter(
    (w) => w.external && resolveWorktreeStatus(w) !== "WtPruned",
  ).length;
  const lowDisk = disk.freeDiskMb <= disk.minFreeDiskMb;
  const overBudget = disk.totalUsedMb > disk.budgetMb;
  const budgetPct = Math.min(100, Math.round((disk.totalUsedMb / Math.max(1, disk.budgetMb)) * 100));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/8 pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-base font-semibold tracking-tight text-foreground">Worktrees</h1>
            <p className="font-mono text-xs text-muted-foreground">
              {disk.freeDiskMb} MB free (floor {disk.minFreeDiskMb} MB) · {activeCount} active
              {externalCount > 0 ? ` · ${externalCount} external` : ""}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:min-h-8"
            loading={state.busyAction === "wt-scan"}
            onClick={() => {
              void store.runAction("wt-scan", "/api/worktrees/scan", {}, "Scanned global worktrees");
            }}
          >
            Scan Worktrees
          </Button>
        </div>

        {lowDisk ? (
          <Alert variant="destructive">
            Free disk ({disk.freeDiskMb} MB) is at or below the {disk.minFreeDiskMb} MB safety floor.
          </Alert>
        ) : overBudget ? (
          <Alert variant="warn">
            Worktrees consume {disk.totalUsedMb} MB, exceeding the {disk.budgetMb} MB budget.
          </Alert>
        ) : null}

        <div className="flex flex-col gap-1.5 rounded-xl border border-foreground/10 bg-card/60 px-4 py-3 shadow-sm backdrop-blur-md">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Disk budget</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {disk.totalUsedMb} / {disk.budgetMb} MB ({budgetPct}%)
            </span>
          </div>
          <Progress
            aria-label="Worktree disk budget usage"
            value={disk.totalUsedMb}
            max={disk.budgetMb}
            className="h-1"
          />
        </div>

        {worktrees.length === 0 ? (
          <div className="rounded-xl border border-foreground/10 bg-card/60 p-6 shadow-sm backdrop-blur-md">
            <EmptyState title="No git worktrees discovered yet" />
          </div>
        ) : (
          <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
            {worktrees.map((wt) => (
              <WorktreeRow
                key={wt.id}
                wt={wt}
                busyAction={state.busyAction}
                onAction={(kind) => {
                  if (kind === "verify") {
                    void store.runAction(
                      `wt-verify:${wt.id}`,
                      `/api/worktrees/${encodeURIComponent(wt.id)}/verify`,
                      { target: "quick" },
                      `Verified worktree ${wt.branch || wt.id}`,
                    );
                  } else if (kind === "merge") {
                    void store.runAction(
                      `wt-merge:${wt.id}`,
                      `/api/worktrees/${encodeURIComponent(wt.id)}/merge`,
                      {},
                      `Merged ${wt.branch || wt.id} into develop`,
                    );
                  } else if (kind === "backup") {
                    void store.runAction(
                      `wt-backup:${wt.id}`,
                      `/api/worktrees/${encodeURIComponent(wt.id)}/backup`,
                      {},
                      `Backed up worktree ${wt.branch || wt.id}`,
                    );
                  } else {
                    void store.runAction(
                      `wt-prune:${wt.id}`,
                      `/api/worktrees/${encodeURIComponent(wt.id)}/prune`,
                      {},
                      `Pruned worktree ${wt.branch || wt.id}`,
                    );
                  }
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
