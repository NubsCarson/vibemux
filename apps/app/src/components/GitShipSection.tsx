// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Checkbox, Input, Label, Spinner, Textarea, cn, focusRing } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type GitPullRequestInfo,
  type GitShipActionKind,
  type GitShipActionResult,
  type GitShipProgressEvent,
  type GitShipRequest,
  type GitShipStatus,
  type SessionGitGenerateMessageOutcome,
  formatGitQuickActionLabel,
  isHttpPreviewUrl,
} from "../types.ts";
import { Select, StatusDot } from "./StatusPrimitives.tsx";

const SHIP_ACTION_OPTIONS: readonly { readonly id: GitShipActionKind; readonly label: string }[] = [
  { id: "commit", label: "Commit" },
  { id: "push", label: "Push" },
  { id: "commit_push", label: "Commit & Push" },
  { id: "create_pr", label: "Create PR" },
  { id: "commit_push_pr", label: "Commit, Push & PR" },
  { id: "pull", label: "Pull" },
];

function actionNeedsCommit(action: GitShipActionKind): boolean {
  return action === "commit" || action === "commit_push" || action === "commit_push_pr";
}

function actionNeedsPr(action: GitShipActionKind): boolean {
  return action === "create_pr" || action === "commit_push_pr";
}

function resolveDefaultAction(status: GitShipStatus | null): GitShipActionKind {
  if (!status || status.quickAction === "none") return "commit_push";
  return status.quickAction;
}

function PrLinkPill({ pr }: { readonly pr: GitPullRequestInfo }) {
  const safeHref = isHttpPreviewUrl(pr.url) ? pr.url : undefined;
  const label = `PR #${pr.number}${pr.isDraft ? " (Draft)" : ""}`;
  if (!safeHref) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 font-mono text-xs text-ok">
        {label}
      </span>
    );
  }
  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      title={pr.title}
      className={cn(
        focusRing,
        "inline-flex items-center gap-1 rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 font-mono text-xs text-ok underline-offset-2 hover:underline",
      )}
    >
      <span>{label}</span>
      <span aria-hidden>↗</span>
    </a>
  );
}

function ProgressPhaseList({ progress }: { readonly progress: readonly GitShipProgressEvent[] }) {
  if (progress.length === 0) return null;
  return (
    <ul
      aria-label="Git ship progress"
      className="flex flex-col gap-1 rounded-lg border border-foreground/10 bg-background/60 p-2 font-mono text-xs"
    >
      {progress.map((evt) => (
        <li
          key={`${evt.phase}:${evt.status}:${evt.ts}:${evt.message}`}
          className="flex items-center gap-2"
        >
          <StatusDot
            tone={
              evt.status === "completed"
                ? "ok"
                : evt.status === "failed"
                  ? "destructive"
                  : "info"
            }
            label={`${evt.phase} ${evt.status}`}
            pulse={evt.status === "started"}
          />
          <span className="shrink-0 uppercase text-muted-foreground">{evt.phase}</span>
          <span className="min-w-0 flex-1 truncate text-foreground">{evt.message}</span>
        </li>
      ))}
    </ul>
  );
}

interface GitShipFormProps {
  readonly status: GitShipStatus | null;
  readonly activeAction: GitShipActionKind;
  readonly commitMessage: string;
  readonly prTitle: string;
  readonly prBody: string;
  readonly prDraft: boolean;
  readonly prBaseBranch: string;
  readonly featureBranch: string;
  readonly shipBusy: boolean;
  readonly generatingCommit: boolean;
  readonly generatingPr: boolean;
  readonly onChangeAction: (action: GitShipActionKind) => void;
  readonly onChangeFeatureBranch: (value: string) => void;
  readonly onChangeCommitMessage: (value: string) => void;
  readonly onChangePrTitle: (value: string) => void;
  readonly onChangePrBody: (value: string) => void;
  readonly onChangePrDraft: (checked: boolean) => void;
  readonly onChangePrBaseBranch: (value: string) => void;
  readonly onGenerateCommit: () => void;
  readonly onGeneratePr: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
}

function GitShipForm({
  status,
  activeAction,
  commitMessage,
  prTitle,
  prBody,
  prDraft,
  prBaseBranch,
  featureBranch,
  shipBusy,
  generatingCommit,
  generatingPr,
  onChangeAction,
  onChangeFeatureBranch,
  onChangeCommitMessage,
  onChangePrTitle,
  onChangePrBody,
  onChangePrDraft,
  onChangePrBaseBranch,
  onGenerateCommit,
  onGeneratePr,
  onSubmit,
  onClose,
}: GitShipFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2.5 pt-1">
      <div className="flex flex-col gap-1">
        <Label htmlFor="git-ship-action" className="text-xs text-muted-foreground">
          Ship action
        </Label>
        <Select
          id="git-ship-action"
          aria-label="Git ship action"
          value={activeAction}
          onChange={(event) => onChangeAction(event.target.value as GitShipActionKind)}
          className="h-8 min-h-9 px-2.5 font-mono text-xs lg:min-h-8"
        >
          {SHIP_ACTION_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label}
            </option>
          ))}
        </Select>
      </div>

      {status?.isDefaultBranch ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="git-ship-feature-branch" className="text-xs text-warn">
            On default branch ({status.defaultBranch}) — optionally create feature branch
          </Label>
          <Input
            id="git-ship-feature-branch"
            aria-label="Create feature branch"
            value={featureBranch}
            onChange={(event) => onChangeFeatureBranch(event.target.value)}
            placeholder="feat/my-change"
            className="h-8 font-mono text-xs"
          />
        </div>
      ) : null}

      {actionNeedsCommit(activeAction) ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="git-ship-commit-msg" className="text-xs text-muted-foreground">
              Commit message
            </Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Generate commit message"
              loading={generatingCommit}
              className="h-6 rounded-full px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
              onClick={onGenerateCommit}
            >
              Auto-generate
            </Button>
          </div>
          <Textarea
            id="git-ship-commit-msg"
            aria-label="Commit message"
            rows={2}
            value={commitMessage}
            onChange={(event) => onChangeCommitMessage(event.target.value)}
            placeholder="feat: summarize changes..."
            className="min-h-14 resize-none bg-background/70 font-mono text-xs"
          />
        </div>
      ) : null}

      {actionNeedsPr(activeAction) ? (
        <div className="flex flex-col gap-2 rounded-lg border border-foreground/10 bg-background/45 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="git-ship-pr-title" className="text-xs text-muted-foreground">
              Pull Request
            </Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {status?.prTemplatePath ? (
                <span
                  title={`Detected template: ${status.prTemplatePath}`}
                  className="rounded-full border border-foreground/12 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground"
                >
                  PR template: {status.prTemplatePath}
                </span>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Generate PR message"
                loading={generatingPr}
                className="h-6 rounded-full px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
                onClick={onGeneratePr}
              >
                Auto-fill PR
              </Button>
            </div>
          </div>

          <Input
            id="git-ship-pr-title"
            aria-label="Pull request title"
            value={prTitle}
            onChange={(event) => onChangePrTitle(event.target.value)}
            placeholder="PR title"
            className="h-8 bg-background/70 text-xs"
          />

          <Textarea
            id="git-ship-pr-body"
            aria-label="Pull request body"
            rows={3}
            value={prBody}
            onChange={(event) => onChangePrBody(event.target.value)}
            placeholder={
              status?.prTemplate
                ? "Leave blank to use repository PR template or customize..."
                : "Summary of changes and verification..."
            }
            className="min-h-16 resize-none bg-background/70 font-mono text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Checkbox
                id="git-ship-pr-draft"
                checked={prDraft}
                onCheckedChange={(checked) => onChangePrDraft(checked === true)}
              />
              <Label htmlFor="git-ship-pr-draft" className="text-xs text-foreground">
                Draft PR
              </Label>
            </div>

            <div className="flex items-center gap-1.5">
              <Label htmlFor="git-ship-pr-base" className="text-xs text-muted-foreground">
                Base
              </Label>
              <Input
                id="git-ship-pr-base"
                aria-label="PR base branch"
                value={prBaseBranch}
                onChange={(event) => onChangePrBaseBranch(event.target.value)}
                placeholder={status?.defaultBranch ?? "main"}
                className="h-7 w-28 bg-background/70 font-mono text-xs"
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-9 rounded-full px-2.5 text-xs lg:h-7 lg:min-h-0"
          onClick={onClose}
        >
          Close
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={shipBusy}
          disabled={status !== null && !status.isRepo}
          className="min-h-9 rounded-full px-3.5 text-xs lg:h-7 lg:min-h-0"
        >
          Run {formatGitQuickActionLabel(activeAction)}
        </Button>
      </div>
    </form>
  );
}

export interface GitShipSectionProps {
  readonly sessionId: string;
  readonly status: GitShipStatus | null;
  readonly loading: boolean;
  readonly progress: readonly GitShipProgressEvent[];
  readonly lastResult: GitShipActionResult | null;
  readonly error: string | null;
  readonly busyAction: string | null;
  readonly onGenerateMessage: (kind: "commit" | "pr") => Promise<SessionGitGenerateMessageOutcome>;
  readonly onRunShip: (request: GitShipRequest) => Promise<unknown>;
}

export function GitShipSection({
  sessionId,
  status,
  loading,
  progress,
  lastResult,
  error,
  busyAction,
  onGenerateMessage,
  onRunShip,
}: GitShipSectionProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [actionOverride, setActionOverride] = useState<GitShipActionKind | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [prTitle, setPrTitle] = useState("");
  const [prBody, setPrBody] = useState("");
  const [prDraft, setPrDraft] = useState(false);
  const [prBaseBranch, setPrBaseBranch] = useState("");
  const [featureBranch, setFeatureBranch] = useState("");

  const activeAction = actionOverride ?? resolveDefaultAction(status);
  const activePr = lastResult?.pr ?? status?.pr ?? null;
  const shipBusy = busyAction !== null && busyAction.startsWith(`git-ship:${sessionId}:`);
  const generatingCommit = busyAction === `git-generate:${sessionId}:commit`;
  const generatingPr = busyAction === `git-generate:${sessionId}:pr`;
  const primaryLabel = status ? formatGitQuickActionLabel(status.quickAction) : "Ship";

  async function handleGenerateCommit() {
    const outcome = await onGenerateMessage("commit");
    if (outcome.ok) setCommitMessage(outcome.data.message || outcome.data.title);
  }

  async function handleGeneratePr() {
    const outcome = await onGenerateMessage("pr");
    if (outcome.ok) {
      if (outcome.data.title) setPrTitle(outcome.data.title);
      if (outcome.data.body) setPrBody(outcome.data.body);
    }
  }

  async function submitShip(targetAction: GitShipActionKind) {
    const trimmedCommit = commitMessage.trim();
    const trimmedTitle = prTitle.trim();
    const trimmedBody = prBody.trim();
    const trimmedBase = prBaseBranch.trim();
    const trimmedBranch = featureBranch.trim();
    await onRunShip({
      action: targetAction,
      ...(status?.branch ? { expectedBranch: status.branch } : {}),
      ...(status?.primaryRemote ? { remote: status.primaryRemote } : {}),
      ...(trimmedBranch ? { createFeatureBranch: trimmedBranch } : {}),
      ...(actionNeedsCommit(targetAction) && trimmedCommit ? { commitMessage: trimmedCommit } : {}),
      ...(actionNeedsPr(targetAction) && trimmedTitle ? { prTitle: trimmedTitle } : {}),
      ...(actionNeedsPr(targetAction) && trimmedBody ? { prBody: trimmedBody } : {}),
      ...(actionNeedsPr(targetAction) ? { prDraft } : {}),
      ...(actionNeedsPr(targetAction) && trimmedBase ? { prBaseBranch: trimmedBase } : {}),
      ...(actionNeedsCommit(targetAction) ? { stageAll: true } : {}),
    });
  }

  function handlePrimarySplitClick() {
    if (!status || status.quickAction === "none") {
      setFormOpen((prev) => !prev);
      return;
    }
    if (status.quickAction === "push" || status.quickAction === "pull") {
      void submitShip(status.quickAction);
      return;
    }
    setActionOverride(status.quickAction);
    if (!formOpen) {
      setFormOpen(true);
      if (actionNeedsCommit(status.quickAction) && !commitMessage.trim()) {
        void handleGenerateCommit();
      }
      return;
    }
    void submitShip(status.quickAction);
  }

  return (
    <section
      aria-label="Git Ship"
      className="flex shrink-0 flex-col gap-2 border-b border-foreground/8 bg-card/55 px-3 py-2 backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs">
          {loading && !status ? <Spinner size="sm" label="Loading git status" /> : null}
          {status?.branch ? (
            <span className="max-w-32 truncate rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 text-foreground">
              {status.branch}
            </span>
          ) : null}
          {status && status.dirty ? (
            <span className="text-warn">{status.files.length} changed</span>
          ) : null}
          {status && status.aheadCount > 0 ? (
            <span className="tabular-nums text-ok">↑{status.aheadCount}</span>
          ) : null}
          {status && status.behindCount > 0 ? (
            <span className="tabular-nums text-muted-foreground">↓{status.behindCount}</span>
          ) : null}
          {activePr ? <PrLinkPill pr={activePr} /> : null}
        </div>

        <div className="inline-flex shrink-0 items-center overflow-hidden rounded-full border border-foreground/15 bg-card/80 shadow-sm">
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={shipBusy}
            disabled={status !== null && !status.isRepo}
            className="min-h-10 rounded-none rounded-l-full px-3 text-xs lg:h-7 lg:min-h-0"
            onClick={handlePrimarySplitClick}
          >
            {primaryLabel}
          </Button>
          <button
            type="button"
            aria-label="Toggle Git Ship options"
            aria-expanded={formOpen}
            onClick={() => setFormOpen((prev) => !prev)}
            className={cn(
              focusRing,
              "inline-flex min-h-10 items-center justify-center border-l border-foreground/15 px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground lg:h-7 lg:min-h-0",
            )}
          >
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
              className={cn("size-3 transition-transform", formOpen && "rotate-180")}
            >
              <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
            </svg>
          </button>
        </div>
      </div>

      {error ? (
        <Alert variant="destructive" className="py-1.5 text-xs">
          {error}
        </Alert>
      ) : null}

      <ProgressPhaseList progress={progress} />

      {formOpen ? (
        <GitShipForm
          status={status}
          activeAction={activeAction}
          commitMessage={commitMessage}
          prTitle={prTitle}
          prBody={prBody}
          prDraft={prDraft}
          prBaseBranch={prBaseBranch}
          featureBranch={featureBranch}
          shipBusy={shipBusy}
          generatingCommit={generatingCommit}
          generatingPr={generatingPr}
          onChangeAction={setActionOverride}
          onChangeFeatureBranch={setFeatureBranch}
          onChangeCommitMessage={setCommitMessage}
          onChangePrTitle={setPrTitle}
          onChangePrBody={setPrBody}
          onChangePrDraft={setPrDraft}
          onChangePrBaseBranch={setPrBaseBranch}
          onGenerateCommit={() => {
            void handleGenerateCommit();
          }}
          onGeneratePr={() => {
            void handleGeneratePr();
          }}
          onSubmit={(event) => {
            event.preventDefault();
            void submitShip(activeAction);
          }}
          onClose={() => setFormOpen(false)}
        />
      ) : null}
    </section>
  );
}
