// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Checkbox, EmptyState, Input, Label, Spinner, cn, focusRing } from "@repo/ui";
import { type FormEvent, memo, useMemo, useState } from "react";
import {
  type DiffReviewComment,
  type UnifiedDiffLine,
  formatDiffReviewPrompt,
  parseUnifiedDiffLines,
} from "../diffReview.ts";
import {
  type GitDiffScope,
  type GitShipActionResult,
  type GitShipProgressEvent,
  type GitShipRequest,
  type GitShipStatus,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type SessionGitGenerateMessageOutcome,
  formatShortTime,
} from "../types.ts";
import { GitShipSection } from "./GitShipSection.tsx";
import { Select } from "./StatusPrimitives.tsx";

const DIFF_SCOPES: readonly { readonly id: GitDiffScope; readonly label: string }[] = [
  { id: "unstaged", label: "Unstaged" },
  { id: "turn", label: "Turn" },
  { id: "branch", label: "Branch" },
];

const EMPTY_PROGRESS: readonly GitShipProgressEvent[] = [];

export interface DiffCheckpointsDrawerProps {
  readonly sessionId: string;
  readonly checkpoints: readonly SessionCheckpointRecord[];
  readonly diff: SessionDiffResult | null;
  readonly diffScope?: GitDiffScope;
  readonly isStructuredSession?: boolean;
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly rollbackError: string | null;
  readonly gitShipStatus?: GitShipStatus | null;
  readonly gitShipLoading?: boolean;
  readonly gitShipProgress?: readonly GitShipProgressEvent[];
  readonly gitShipLastResult?: GitShipActionResult | null;
  readonly gitShipError?: string | null;
  readonly onRefresh: (fromTurn?: number, toTurn?: number, scope?: GitDiffScope) => void;
  readonly onRollback: (turn: number, rollbackConversation?: boolean) => void;
  readonly onSendReviewPrompt?: (prompt: string) => Promise<boolean>;
  readonly onGenerateGitMessage?: (kind: "commit" | "pr") => Promise<SessionGitGenerateMessageOutcome>;
  readonly onRunGitShip?: (request: GitShipRequest) => Promise<unknown>;
  readonly onClose: () => void;
}

function parseOptionalTurn(raw: string): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface DiffPatchReviewListProps {
  readonly patchLines: readonly UnifiedDiffLine[];
  readonly commentsByLineId: ReadonlyMap<string, readonly DiffReviewComment[]>;
  readonly activeLineId: string | null;
  readonly draftNote: string;
  readonly onSelectLine: (line: UnifiedDiffLine) => void;
  readonly onChangeDraftNote: (value: string) => void;
  readonly onSubmitComment: (event: FormEvent<HTMLFormElement>, line: UnifiedDiffLine) => void;
  readonly onCancelEdit: () => void;
  readonly onRemoveComment: (commentId: string) => void;
}

function DiffPatchReviewList({
  patchLines,
  commentsByLineId,
  activeLineId,
  draftNote,
  onSelectLine,
  onChangeDraftNote,
  onSubmitComment,
  onCancelEdit,
  onRemoveComment,
}: DiffPatchReviewListProps) {
  if (patchLines.length === 0) {
    return (
      <p className="text-muted-foreground">No uncommitted or turn-to-turn diff for this range.</p>
    );
  }

  return (
    <div className="flex flex-col">
      {patchLines.map((line) => {
        const lineComments = commentsByLineId.get(line.id) ?? [];
        const isEditing = activeLineId === line.id;
        return (
          <div key={line.id} className="flex flex-col">
            {line.commentable && line.lineNumber !== null ? (
              <button
                type="button"
                onClick={() => onSelectLine(line)}
                title={`Comment on ${line.file}:${line.lineNumber}`}
                className={cn(
                  focusRing,
                  "group flex w-full items-start gap-2 rounded-sm px-1.5 py-0.5 text-left transition-colors hover:bg-foreground/8",
                  line.className,
                  isEditing && "ring-1 ring-ring/50",
                )}
              >
                <span
                  aria-hidden
                  className="w-7 shrink-0 select-none text-right tabular-nums text-muted-foreground/60"
                >
                  {line.lineNumber}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre">{line.text || "\u00a0"}</span>
                <span
                  aria-hidden
                  className="shrink-0 font-mono text-xs text-foreground opacity-0 transition-opacity group-hover:opacity-100"
                >
                  +
                </span>
              </button>
            ) : (
              <div className={cn("whitespace-pre px-1.5 py-0.5", line.className)}>
                {line.text || "\u00a0"}
              </div>
            )}

            {lineComments.length > 0 ? (
              <ul
                aria-label={`Inline comments on ${line.file}:${line.lineNumber}`}
                className="my-1 ml-6 flex flex-col gap-1"
              >
                {lineComments.map((comment) => (
                  <li
                    key={comment.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-foreground/12 bg-foreground/6 px-2.5 py-1.5 font-sans text-xs text-foreground"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {comment.file}:{comment.lineNumber}
                      </span>
                      <span className="break-words text-muted-foreground">{comment.note}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove comment on ${comment.file}:${comment.lineNumber}`}
                      onClick={() => onRemoveComment(comment.id)}
                      className={cn(
                        focusRing,
                        "shrink-0 rounded-full px-1.5 text-xs text-muted-foreground hover:bg-foreground/10 hover:text-destructive",
                      )}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}

            {isEditing && line.lineNumber !== null ? (
              <form
                onSubmit={(event) => onSubmitComment(event, line)}
                className="my-1.5 ml-6 flex flex-col gap-2 rounded-lg border border-foreground/15 bg-card/90 p-2.5 font-sans shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-medium text-foreground">
                    {line.file}:{line.lineNumber}
                  </span>
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {line.text.trim().slice(0, 32)}
                  </span>
                </div>
                <Input
                  aria-label="Inline diff comment"
                  value={draftNote}
                  onChange={(event) => onChangeDraftNote(event.target.value)}
                  placeholder="Write line-pinned review feedback..."
                  className="h-8 text-xs"
                  autoFocus
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-full px-2.5 text-xs"
                    onClick={onCancelEdit}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    className="h-7 rounded-full px-3 text-xs"
                    disabled={draftNote.trim().length === 0}
                  >
                    Add Comment
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

interface CheckpointListProps {
  readonly sessionId: string;
  readonly checkpoints: readonly SessionCheckpointRecord[];
  readonly busyAction: string | null;
  readonly rollbackConversation: boolean;
  readonly showConversationOption: boolean;
  readonly onToggleRollbackConversation: (checked: boolean) => void;
  readonly onRollback: (turn: number, rollbackConversation?: boolean) => void;
}

function CheckpointList({
  sessionId,
  checkpoints,
  busyAction,
  rollbackConversation,
  showConversationOption,
  onToggleRollbackConversation,
  onRollback,
}: CheckpointListProps) {
  if (checkpoints.length === 0) {
    return <EmptyState title="No git checkpoints captured yet" className="p-6" />;
  }
  return (
    <div className="flex flex-col gap-3">
      {showConversationOption ? (
        <div className="flex items-center gap-2 rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-2">
          <Checkbox
            id="checkpoint-rollback-conversation"
            checked={rollbackConversation}
            onCheckedChange={(checked) => onToggleRollbackConversation(checked === true)}
          />
          <Label htmlFor="checkpoint-rollback-conversation" className="text-xs text-foreground">
            Also revert structured conversation turns
          </Label>
        </div>
      ) : null}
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
              <span className="shrink-0 font-mono tabular-nums">{formatShortTime(cp.createdAt)}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 w-full rounded-lg border-foreground/15 bg-card/50 text-xs hover:bg-foreground/8 lg:h-7 lg:min-h-0"
              loading={busyAction === `rollback:${sessionId}:${cp.turn}`}
              onClick={() =>
                onRollback(cp.turn, showConversationOption ? rollbackConversation : undefined)
              }
            >
              Rollback to Turn {cp.turn}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface DiffScopeBarProps {
  readonly scope: GitDiffScope;
  readonly truncated: boolean;
  readonly onSelectScope: (scope: GitDiffScope) => void;
}

function DiffScopeBar({ scope, truncated, onSelectScope }: DiffScopeBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/8 px-3 py-2">
      <div
        role="group"
        aria-label="Diff scope"
        className="inline-flex h-8 items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5 lg:h-7"
      >
        {DIFF_SCOPES.map((item) => {
          const active = scope === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectScope(item.id)}
              className={cn(
                focusRing,
                "inline-flex h-full items-center whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
                active
                  ? "bg-card/95 text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {truncated ? <span className="font-mono text-xs text-warn">Truncated</span> : null}
    </div>
  );
}

interface DiffTurnRangeBarProps {
  readonly checkpoints: readonly SessionCheckpointRecord[];
  readonly fromTurn: string;
  readonly toTurn: string;
  readonly truncated: boolean;
  readonly onChangeFromTurn: (value: string) => void;
  readonly onChangeToTurn: (value: string) => void;
}

function DiffTurnRangeBar({
  checkpoints,
  fromTurn,
  toTurn,
  truncated,
  onChangeFromTurn,
  onChangeToTurn,
}: DiffTurnRangeBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-foreground/8 px-3 py-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="diff-from-turn" className="text-xs text-muted-foreground">
          From
        </Label>
        <Select
          id="diff-from-turn"
          value={fromTurn}
          onChange={(event) => onChangeFromTurn(event.target.value)}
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
          onChange={(event) => onChangeToTurn(event.target.value)}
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
      {truncated ? <span className="font-mono text-xs text-warn">Truncated</span> : null}
    </div>
  );
}

function DiffDrawerHeader({
  tab,
  filesCount,
  checkpointsCount,
  loading,
  onSelectTab,
  onRefresh,
  onClose,
}: {
  readonly tab: "changes" | "checkpoints";
  readonly filesCount: number;
  readonly checkpointsCount: number;
  readonly loading: boolean;
  readonly onSelectTab: (tab: "changes" | "checkpoints") => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-foreground/8 px-3">
      <div className="inline-flex items-center gap-0.5 rounded-lg border border-foreground/10 bg-foreground/5 p-0.5">
        <button
          type="button"
          aria-pressed={tab === "changes"}
          onClick={() => onSelectTab("changes")}
          className={cn(
            "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors lg:min-h-7",
            tab === "changes"
              ? "bg-card/90 text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Changes{filesCount > 0 ? ` (${filesCount})` : ""}
        </button>
        <button
          type="button"
          aria-pressed={tab === "checkpoints"}
          onClick={() => onSelectTab("checkpoints")}
          className={cn(
            "min-h-9 rounded-md px-2.5 text-xs font-medium transition-colors lg:min-h-7",
            tab === "checkpoints"
              ? "bg-card/90 text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Checkpoints ({checkpointsCount})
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
          onClick={onRefresh}
        >
          Refresh
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close diff inspector"
          className="min-h-11 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground lg:size-7 lg:min-h-0 lg:p-0"
          onClick={onClose}
        >
          ×
        </Button>
      </div>
    </div>
  );
}

export const DiffCheckpointsDrawer = memo(function DiffCheckpointsDrawer({
  sessionId,
  checkpoints,
  diff,
  diffScope,
  isStructuredSession = false,
  loading,
  busyAction,
  rollbackError,
  gitShipStatus = null,
  gitShipLoading = false,
  gitShipProgress = EMPTY_PROGRESS,
  gitShipLastResult = null,
  gitShipError = null,
  onRefresh,
  onRollback,
  onSendReviewPrompt,
  onGenerateGitMessage,
  onRunGitShip,
  onClose,
}: DiffCheckpointsDrawerProps) {
  const [tab, setTab] = useState<"changes" | "checkpoints">("changes");
  const [localScope, setLocalScope] = useState<GitDiffScope>(diffScope ?? diff?.scope ?? "unstaged");
  const [fromTurn, setFromTurn] = useState("");
  const [toTurn, setToTurn] = useState("");
  const [rollbackConversation, setRollbackConversation] = useState(isStructuredSession);
  const [comments, setComments] = useState<readonly DiffReviewComment[]>([]);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [nextCommentSeq, setNextCommentSeq] = useState(1);

  const activeScope: GitDiffScope = diffScope ?? localScope;
  const patchText = diff?.patch ?? "";
  const patchLines = useMemo(() => parseUnifiedDiffLines(patchText), [patchText]);

  const commentsByLineId = useMemo(() => {
    const grouped = new Map<string, DiffReviewComment[]>();
    for (const comment of comments) {
      const list = grouped.get(comment.lineId) ?? [];
      list.push(comment);
      grouped.set(comment.lineId, list);
    }
    return grouped;
  }, [comments]);

  function handleSelectLine(line: UnifiedDiffLine) {
    if (!line.commentable || line.lineNumber === null) return;
    if (activeLineId === line.id) {
      setActiveLineId(null);
      setDraftNote("");
      return;
    }
    setActiveLineId(line.id);
    setDraftNote("");
  }

  function handleAddComment(event: FormEvent<HTMLFormElement>, line: UnifiedDiffLine) {
    event.preventDefault();
    const note = draftNote.trim();
    if (!note || line.lineNumber === null) return;
    const entry: DiffReviewComment = {
      id: `comment:${nextCommentSeq}`,
      lineId: line.id,
      file: line.file,
      lineNumber: line.lineNumber,
      lineText: line.text,
      note,
    };
    setComments((prev) => [...prev, entry]);
    setNextCommentSeq((prev) => prev + 1);
    setDraftNote("");
    setActiveLineId(null);
  }

  async function handleSendAllComments() {
    if (!onSendReviewPrompt || comments.length === 0) return;
    const prompt = formatDiffReviewPrompt(comments);
    if (!prompt) return;
    const ok = await onSendReviewPrompt(prompt);
    if (ok) {
      setComments([]);
      setActiveLineId(null);
      setDraftNote("");
    }
  }

  return (
    <aside
      aria-label="Session diff and checkpoints"
      className="fixed inset-y-0 right-0 z-30 flex min-h-0 w-full max-w-md flex-col border-l border-foreground/10 bg-card/85 shadow-lg backdrop-blur-xl lg:static lg:inset-auto lg:z-auto lg:w-[420px] lg:max-w-none lg:shrink-0 lg:border-foreground/8 lg:bg-card/45 lg:shadow-none"
    >
      <DiffDrawerHeader
        tab={tab}
        filesCount={diff?.files.length ?? 0}
        checkpointsCount={checkpoints.length}
        loading={loading}
        onSelectTab={setTab}
        onRefresh={() =>
          onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(toTurn), activeScope)
        }
        onClose={onClose}
      />

      {onGenerateGitMessage && onRunGitShip ? (
        <GitShipSection
          sessionId={sessionId}
          status={gitShipStatus}
          loading={gitShipLoading}
          progress={gitShipProgress}
          lastResult={gitShipLastResult}
          error={gitShipError}
          busyAction={busyAction}
          onGenerateMessage={onGenerateGitMessage}
          onRunShip={onRunGitShip}
        />
      ) : null}

      {rollbackError ? (
        <div className="shrink-0 px-3 pt-2.5">
          <Alert variant="destructive" className="py-2 text-xs">
            {rollbackError}
          </Alert>
        </div>
      ) : null}

      {tab === "changes" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <DiffScopeBar
            scope={activeScope}
            truncated={diff?.truncated === true}
            onSelectScope={(nextScope) => {
              setLocalScope(nextScope);
              if (nextScope === "turn") {
                onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(toTurn), nextScope);
              } else {
                onRefresh(undefined, undefined, nextScope);
              }
            }}
          />

          {activeScope === "turn" ? (
            <DiffTurnRangeBar
              checkpoints={checkpoints}
              fromTurn={fromTurn}
              toTurn={toTurn}
              truncated={false}
              onChangeFromTurn={(next) => {
                setFromTurn(next);
                onRefresh(parseOptionalTurn(next), parseOptionalTurn(toTurn), "turn");
              }}
              onChangeToTurn={(next) => {
                setToTurn(next);
                onRefresh(parseOptionalTurn(fromTurn), parseOptionalTurn(next), "turn");
              }}
            />
          ) : null}

          {diff && diff.files.length > 0 ? (
            <ul className="max-h-32 shrink-0 divide-y divide-foreground/8 overflow-y-auto border-b border-foreground/8 px-3 py-1">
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
            <DiffPatchReviewList
              patchLines={patchLines}
              commentsByLineId={commentsByLineId}
              activeLineId={activeLineId}
              draftNote={draftNote}
              onSelectLine={handleSelectLine}
              onChangeDraftNote={setDraftNote}
              onSubmitComment={handleAddComment}
              onCancelEdit={() => {
                setActiveLineId(null);
                setDraftNote("");
              }}
              onRemoveComment={(commentId) => {
                setComments((prev) => prev.filter((item) => item.id !== commentId));
              }}
            />
          </div>

          {comments.length > 0 ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-foreground/10 bg-card/85 px-3 py-2.5 backdrop-blur-md">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive lg:h-7 lg:min-h-0"
                onClick={() => {
                  setComments([]);
                  setActiveLineId(null);
                }}
              >
                Clear
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="min-h-11 rounded-full px-3.5 text-xs lg:h-8 lg:min-h-0"
                loading={busyAction === `send:${sessionId}`}
                disabled={!onSendReviewPrompt}
                onClick={() => {
                  void handleSendAllComments();
                }}
              >
                Send {comments.length} {comments.length === 1 ? "Comment" : "Comments"} to Agent
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <CheckpointList
            sessionId={sessionId}
            checkpoints={checkpoints}
            busyAction={busyAction}
            rollbackConversation={rollbackConversation}
            showConversationOption={isStructuredSession}
            onToggleRollbackConversation={setRollbackConversation}
            onRollback={onRollback}
          />
        </div>
      )}
    </aside>
  );
});
