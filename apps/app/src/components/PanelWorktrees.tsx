// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Card, CardTitle, EmptyState, Progress, cn } from "@repo/ui";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type WorktreeRecord,
  isWorktreeAutoMergeable,
  isWorktreeBackupable,
  isWorktreePruneSafe,
  isWorktreeVerifiable,
  resolveWorktreeStatus,
} from "../types.ts";
import { MetricTile, OfflinePanelState, StatusDot } from "./StatusPrimitives.tsx";

export interface PanelWorktreesProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

interface WorktreeCardProps {
  readonly wt: WorktreeRecord;
  readonly busyAction: string | null;
  readonly onAction: (kind: "verify" | "merge" | "backup" | "prune") => void;
}

function WorktreeCard({ wt, busyAction, onAction }: WorktreeCardProps) {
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
        : status === "WtMerged"
          ? "ok"
          : "info";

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
    <Card className={cn("gap-3 p-4", wt.external && status !== "WtPruned" && "border-warn/60", status === "WtPruned" && "opacity-70")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="font-mono">{wt.branch || wt.id}</CardTitle>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <StatusDot tone={tone} label={`Worktree ${wt.id} ${statusText}`} />
              <span>{statusText}</span>
            </span>
            {wt.external ? (
              <span className="font-mono text-xs font-medium text-warn">external · {wt.source}</span>
            ) : (
              <span className="font-mono text-xs text-muted-foreground">{wt.source}</span>
            )}
          </div>
          <span className="break-all font-mono text-xs text-muted-foreground">{wt.path}</span>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-muted-foreground">
            <span className="truncate">repo: {wt.repoRoot}</span>
            {unpushed > 0 ? <span className="text-warn">{unpushed} unpushed</span> : null}
            {wt.backedUp && wt.backupRef ? <span className="truncate text-info">backup: {wt.backupRef}</span> : null}
          </div>
        </div>
        <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-foreground">
          {wt.sizeMb} MB
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-8"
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
          className="min-h-11 sm:min-h-8"
          disabled={!canMerge}
          loading={busyAction === `wt-merge:${wt.id}`}
          onClick={() => onAction("merge")}
        >
          Merge to develop
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-8"
          disabled={!canBackup}
          loading={busyAction === `wt-backup:${wt.id}`}
          onClick={() => onAction("backup")}
        >
          Backup
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          className="min-h-11 sm:min-h-8"
          disabled={!pruneSafe}
          loading={busyAction === `wt-prune:${wt.id}`}
          onClick={() => onAction("prune")}
        >
          Prune
        </Button>
      </div>
    </Card>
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
  const externalCount = worktrees.filter((w) => w.external && resolveWorktreeStatus(w) !== "WtPruned").length;
  const lowDisk = disk.freeDiskMb <= disk.minFreeDiskMb;
  const overBudget = disk.totalUsedMb > disk.budgetMb;
  const budgetPct = Math.min(100, Math.round((disk.totalUsedMb / Math.max(1, disk.budgetMb)) * 100));

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricTile label="Real Free Disk" value={`${disk.freeDiskMb} MB`} detail={`floor ${disk.minFreeDiskMb} MB`} />
        <MetricTile label="Active Worktrees" value={String(activeCount)} />
        <MetricTile label="External / Rogue" value={String(externalCount)} />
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

      <Card className="gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-foreground">Disk budget consumption</span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {disk.totalUsedMb} / {disk.budgetMb} MB ({budgetPct}%)
              </span>
            </div>
            <Progress
              aria-label="Worktree disk budget usage"
              value={disk.totalUsedMb}
              max={disk.budgetMb}
            />
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="min-h-11 sm:min-h-8"
            loading={state.busyAction === "wt-scan"}
            onClick={() => {
              void store.runAction("wt-scan", "/api/worktrees/scan", {}, "Scanned global worktrees");
            }}
          >
            Scan Global Worktrees
          </Button>
        </div>
      </Card>

      {worktrees.length === 0 ? (
        <Card className="p-6">
          <EmptyState title="No git worktrees discovered yet" />
        </Card>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {worktrees.map((wt) => (
            <WorktreeCard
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
        </div>
      )}
    </div>
  );
}
