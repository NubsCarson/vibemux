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
  const [tab, setTab] = useState<"changes" | "checkpoints">("changes");
  const [fromTurn, setFromTurn] = useState("");
  const [toTurn, setToTurn] = useState("");

  const patchText = diff?.patch ?? "";
  const patchLines = useMemo(() => classifyPatchLines(patchText), [patchText]);

  return (
    <aside
      aria-label="Session diff and checkpoints"
      className="fixed inset-y-0 right-0 z-30 flex min-h-0 w-full max-w-md flex-col border-l border-foreground/10 bg-card/85 shadow-lg backdrop-blur-xl lg:static lg:inset-auto lg:z-auto lg:w-[400px] lg:max-w-none lg:shrink-0 lg:border-foreground/8 lg:bg-card/45 lg:shadow-none"
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-foreground/8 px-3">
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-foreground/10 bg-foreground/5 p-0.5">
          <button
            type="button"
            aria-pressed={tab === "changes"}
            onClick={() => setTab("changes")}
            className={cn(
              "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors lg:min-h-7",
              tab === "changes"
                ? "bg-card/90 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Changes{diff && diff.files.length > 0 ? ` (${diff.files.length})` : ""}
          </button>
          <button
            type="button"
            aria-pressed={tab === "checkpoints"}
            onClick={() => setTab("checkpoints")}
            className={cn(
              "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors lg:min-h-7",
              tab === "checkpoints"
                ? "bg-card/90 text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Checkpoints ({checkpoints.length})
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {loading ? <Spinner size="sm" label="Loading diff and checkpoints" /> : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Refresh Diff"
            className="min-h-11 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground lg:h-7 lg:min-h-0"
            onClick={() => onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(toTurn))}
          >
            Refresh
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close diff inspector"
            className="min-h-11 rounded-md px-2 text-muted-foreground hover:bg-foreground/8 hover:text-foreground lg:size-7 lg:min-h-0 lg:p-0"
            onClick={onClose}
          >
            ×
          </Button>
        </div>
      </div>

      {rollbackError ? (
        <div className="shrink-0 px-3 pt-2.5">
          <Alert variant="destructive" className="py-2 text-xs">
            {rollbackError}
          </Alert>
        </div>
      ) : null}

      {tab === "changes" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-foreground/8 px-3 py-2">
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
                className="h-7 min-h-11 w-auto px-2 font-mono text-xs lg:min-h-7"
              >
                <option value="">Latest</option>
                {checkpoints.map((cp) => (
                  <option key={`from-${cp.turn}`} value={String(cp.turn)}>
                    Turn {cp.turn}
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
                className="h-7 min-h-11 w-auto px-2 font-mono text-xs lg:min-h-7"
              >
                <option value="">Working tree</option>
                {checkpoints.map((cp) => (
                  <option key={`to-${cp.turn}`} value={String(cp.turn)}>
                    Turn {cp.turn}
                  </option>
                ))}
              </Select>
            </div>
            {diff?.truncated ? (
              <span className="font-mono text-xs text-warn">Truncated</span>
            ) : null}
          </div>

          {diff && diff.files.length > 0 ? (
            <ul className="max-h-36 shrink-0 divide-y divide-foreground/8 overflow-y-auto border-b border-foreground/8 px-3 py-1">
              {diff.files.map((file) => (
                <li
                  key={file.path}
                  className="flex items-center justify-between gap-2 py-1.5 font-mono text-xs"
                >
                  <span className="min-w-0 truncate text-foreground">{file.path}</span>
                  <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
                    <span className="text-ok">+{file.additions}</span>
                    <span className="text-destructive">-{file.deletions}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : null}

          <div
            role="region"
            aria-label="Unified diff patch"
            className="min-h-0 flex-1 overflow-auto bg-background/40 p-3 font-mono text-xs leading-relaxed"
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
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {checkpoints.length === 0 ? (
            <EmptyState title="No git checkpoints captured yet" className="p-6" />
          ) : (
            <ul className="flex flex-col divide-y divide-foreground/8">
              {checkpoints.map((cp) => (
                <li
                  key={`${cp.sessionId}:${cp.turn}:${cp.commitSha}`}
                  className="flex flex-col gap-2 py-3 text-xs first:pt-0 last:pb-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground">Turn {cp.turn}</span>
                    <span className="font-mono text-muted-foreground">{cp.commitSha.slice(0, 7)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span className="truncate font-mono">{cp.label}</span>
                    <span className="shrink-0 font-mono tabular-nums">
                      {formatShortTime(cp.createdAt)}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 w-full rounded-lg border-foreground/15 bg-card/50 text-xs hover:bg-foreground/8 lg:h-7 lg:min-h-0"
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
      )}
    </aside>
  );
});
