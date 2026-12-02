// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, EmptyState, Label, Spinner, cn } from "@repo/ui";
import { memo, useMemo, useState } from "react";
import {
  type SessionCheckpointRecord,
  type SessionDiffResult,
  formatShortTime,
} from "../types.ts";
import { Select } from "./StatusPrimitives.tsx";

export interface DiffCheckpointsDrawerProps {
  readonly sessionId: string;
  readonly checkpoints: readonly SessionCheckpointRecord[];
  readonly diff: SessionDiffResult | null;
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly rollbackError: string | null;
  readonly onRefresh: (fromTurn?: number, toTurn?: number) => void;
  readonly onRollback: (turn: number) => void;
  readonly onClose: () => void;
}

interface PatchLineItem {
  readonly id: string;
  readonly text: string;
  readonly className: string;
}

function classifyPatchLines(patch: string): readonly PatchLineItem[] {
  const trimmed = patch.endsWith("\n") ? patch.slice(0, -1) : patch;
  if (!trimmed) return [];
  return trimmed.split("\n").map((line, index) => {
    let className = "text-muted-foreground";
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git")) {
      className = "font-semibold text-foreground";
    } else if (line.startsWith("@@")) {
      className = "bg-info/15 text-info";
    } else if (line.startsWith("+")) {
      className = "bg-ok/15 text-ok";
    } else if (line.startsWith("-")) {
      className = "bg-destructive/15 text-destructive";
    }
    return {
      id: `${index + 1}:${line.slice(0, 16)}`,
      text: line,
      className,
    };
  });
}

function parseOptionalTurn(raw: string): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export const DiffCheckpointsDrawer = memo(function DiffCheckpointsDrawer({
  sessionId,
  checkpoints,
  diff,
  loading,
  busyAction,
  rollbackError,
  onRefresh,
  onRollback,
  onClose,
}: DiffCheckpointsDrawerProps) {
  const [fromTurn, setFromTurn] = useState("");
  const [toTurn, setToTurn] = useState("");

  const patchText = diff?.patch ?? "";
  const patchLines = useMemo(() => classifyPatchLines(patchText), [patchText]);

  return (
    <section
      aria-label="Session diff and checkpoints"
      className="flex min-w-0 flex-col gap-3 border-y border-border py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">Diff &amp; Checkpoints</h3>
          {loading ? <Spinner size="sm" label="Loading diff and checkpoints" /> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="diff-from-turn" className="text-xs text-muted-foreground">
              From
            </Label>
            <Select
              id="diff-from-turn"
              value={fromTurn}
              onChange={(event) => {
                const next = event.target.value;
                setFromTurn(next);
                onRefresh(parseOptionalTurn(next), parseOptionalTurn(toTurn));
              }}
              className="h-8 min-h-11 w-auto px-2 font-mono text-xs sm:min-h-8"
            >
              <option value="">Latest</option>
              {checkpoints.map((cp) => (
                <option key={`from-${cp.turn}`} value={String(cp.turn)}>
                  Turn {cp.turn} ({cp.label})
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-1.5">
            <Label htmlFor="diff-to-turn" className="text-xs text-muted-foreground">
              To
            </Label>
            <Select
              id="diff-to-turn"
              value={toTurn}
              onChange={(event) => {
                const next = event.target.value;
                setToTurn(next);
                onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(next));
              }}
              className="h-8 min-h-11 w-auto px-2 font-mono text-xs sm:min-h-8"
            >
              <option value="">Working tree</option>
              {checkpoints.map((cp) => (
                <option key={`to-${cp.turn}`} value={String(cp.turn)}>
                  Turn {cp.turn} ({cp.label})
                </option>
              ))}
            </Select>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(toTurn))}
          >
            Refresh Diff
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onClose}>
            Hide
          </Button>
        </div>
      </div>

      {rollbackError ? <Alert variant="destructive">{rollbackError}</Alert> : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Checkpoints ({checkpoints.length})
          </span>
          {checkpoints.length === 0 ? (
            <EmptyState title="No git checkpoints captured yet" className="p-4" />
          ) : (
            <ul className="flex max-h-64 flex-col divide-y divide-border overflow-auto">
              {checkpoints.map((cp) => (
                <li
                  key={`${cp.sessionId}:${cp.turn}:${cp.commitSha}`}
                  className="flex flex-col gap-1.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground">Turn {cp.turn}</span>
                    <span className="font-mono text-muted-foreground">{cp.commitSha.slice(0, 7)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span className="truncate font-mono">{cp.label}</span>
                    <span className="shrink-0 font-mono tabular-nums">{formatShortTime(cp.createdAt)}</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 w-full text-xs sm:h-7 sm:min-h-0"
                    loading={busyAction === `rollback:${sessionId}:${cp.turn}`}
                    onClick={() => onRollback(cp.turn)}
                  >
                    Rollback to Turn {cp.turn}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="font-medium">Changed Files ({diff?.files.length ?? 0})</span>
            {diff?.truncated ? <span className="font-mono text-warn">Patch truncated at byte cap</span> : null}
          </div>

          {diff && diff.files.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {diff.files.map((file) => (
                <li
                  key={file.path}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-sm bg-muted px-2 py-0.5 font-mono text-xs"
                >
                  <span className="truncate text-foreground">{file.path}</span>
                  <span className="shrink-0 tabular-nums text-ok">+{file.additions}</span>
                  <span className="shrink-0 tabular-nums text-destructive">-{file.deletions}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div
            role="region"
            aria-label="Unified diff patch"
            className="max-h-72 min-h-32 overflow-auto rounded-md border border-border bg-background p-2.5 font-mono text-xs leading-relaxed"
          >
            {patchLines.length === 0 ? (
              <p className="text-muted-foreground">No uncommitted or turn-to-turn diff for this range.</p>
            ) : (
              <pre className="m-0 whitespace-pre font-mono">
                {patchLines.map((line) => (
                  <div key={line.id} className={cn("px-1.5", line.className)}>
                    {line.text || "\u00a0"}
                  </div>
                ))}
              </pre>
            )}
          </div>
        </div>
      </div>
    </section>
  );
});
