// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Input, cn, focusRing } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type ApprovalRequestItem,
  type ProposedPlanItem,
  type SessionApprovalResolveRequest,
  type StructuredApprovalDecision,
  type StructuredApprovalOption,
  type StructuredUserInputQuestion,
  type UserInputRequestItem,
} from "../types.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";
import { StatusDot } from "./StatusPrimitives.tsx";

const DEFAULT_APPROVAL_OPTIONS: readonly StructuredApprovalOption[] = [
  { id: "accept", label: "Accept", decision: "accept" },
  { id: "acceptForSession", label: "Accept for Session", decision: "acceptForSession" },
  { id: "decline", label: "Decline", decision: "decline" },
  { id: "cancel", label: "Cancel", decision: "cancel" },
];

function formatApprovalDecisionLabel(decision: StructuredApprovalDecision | undefined, status: string): string {
  switch (decision) {
    case "accept":
      return "Accepted";
    case "acceptForSession":
      return "Accepted for Session";
    case "decline":
      return "Declined";
    case "cancel":
      return "Cancelled";
    case undefined:
      return status === "declined" ? "Declined" : status === "cancelled" ? "Cancelled" : "Resolved";
    default: {
      const exhaustive: never = decision;
      return exhaustive;
    }
  }
}

function formatApprovalKindLabel(kind: ApprovalRequestItem["kind"]): string {
  switch (kind) {
    case "command":
      return "Command Approval";
    case "file_change":
      return "File Change Approval";
    case "permission":
      return "Permission Request";
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
}

function copyMarkdownToClipboard(text: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return Promise.resolve();
  }
  return navigator.clipboard.writeText(text).catch(() => undefined);
}

export interface ProposedPlanCardProps {
  readonly sessionId: string;
  readonly item: ProposedPlanItem;
  readonly busyAction: string | null;
  readonly highlightQuery?: string;
  readonly onImplementPlan: (planId: string, target: "same_session" | "new_session") => void;
  readonly onRevisePlan: (plan: ProposedPlanItem) => void;
}

export function ProposedPlanCard({
  sessionId,
  item,
  busyAction,
  highlightQuery,
  onImplementPlan,
  onRevisePlan,
}: ProposedPlanCardProps) {
  const [expanded, setExpanded] = useState(item.planStatus !== "superseded");
  const [copied, setCopied] = useState(false);

  const implementingSame = busyAction === `implement-plan:${sessionId}:${item.planId}:same_session`;
  const implementingNew = busyAction === `implement-plan:${sessionId}:${item.planId}:new_session`;
  const anyImplementing = implementingSame || implementingNew;
  const statusLabel =
    item.planStatus === "implemented"
      ? "Implemented"
      : item.planStatus === "superseded"
        ? "Superseded"
        : item.streaming
          ? "Drafting Plan…"
          : "Proposed Plan";

  return (
    <section
      aria-label={`Proposed plan ${item.planId}`}
      className="min-w-0 overflow-hidden rounded-xl border border-foreground/15 bg-card/75 shadow-sm backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-foreground/5 px-3.5 py-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className={cn(
            focusRing,
            "inline-flex min-w-0 items-center gap-2 rounded-md text-left text-xs font-semibold text-foreground",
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
            className={cn("size-3 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")}
          >
            <path d="m6 4 4 4-4 4" />
          </svg>
          <span className="truncate">{item.title || "Implementation Plan"}</span>
        </button>

        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-xs",
            item.planStatus === "implemented"
              ? "border-ok/30 bg-ok/10 text-ok"
              : item.planStatus === "superseded"
                ? "border-foreground/10 bg-foreground/5 text-muted-foreground"
                : "border-foreground/15 bg-card/80 text-foreground",
          )}
        >
          {item.streaming ? <StatusDot tone="ok" label="Streaming plan" pulse /> : null}
          <span>{statusLabel}</span>
        </span>
      </div>

      {expanded ? (
        <div className="px-3.5 py-3">
          <MarkdownMessage
            text={item.markdown}
            {...(highlightQuery ? { highlightQuery } : {})}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-foreground/8 bg-background/40 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={item.streaming || anyImplementing}
            loading={implementingSame}
            className="min-h-11 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
            onClick={() => onImplementPlan(item.planId, "same_session")}
          >
            Implement Plan
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={item.streaming || anyImplementing}
            loading={implementingNew}
            className="min-h-11 rounded-full border-foreground/15 bg-card/60 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
            onClick={() => onImplementPlan(item.planId, "new_session")}
          >
            New Thread
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={item.streaming || anyImplementing}
            className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
            onClick={() => onRevisePlan(item)}
          >
            Revise
          </Button>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 rounded-full px-2.5 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={() => {
            void copyMarkdownToClipboard(item.markdown).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </section>
  );
}

export interface ApprovalRequestCardProps {
  readonly sessionId: string;
  readonly item: ApprovalRequestItem;
  readonly busyAction: string | null;
  readonly onResolve: (requestId: string, request: SessionApprovalResolveRequest) => void;
}

export function ApprovalRequestCard({
  sessionId,
  item,
  busyAction,
  onResolve,
}: ApprovalRequestCardProps) {
  const [feedback, setFeedback] = useState("");
  const pending =
    item.decision === undefined && (item.status === "waiting" || item.status === "pending");
  const busy = busyAction === `approval:${sessionId}:${item.requestId}`;
  const options = item.options.length > 0 ? item.options : DEFAULT_APPROVAL_OPTIONS;

  return (
    <section
      aria-label={`Approval request ${item.requestId}`}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-xl border p-3 shadow-sm backdrop-blur-md",
        pending
          ? "border-foreground/15 border-l-2 border-l-warn bg-card/80"
          : "border-foreground/10 bg-card/55",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot
            tone={pending ? "warn" : item.status === "completed" ? "ok" : "muted"}
            label={pending ? "Waiting for approval" : "Approval resolved"}
            pulse={pending}
          />
          <span className="rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs font-medium text-foreground">
            {formatApprovalKindLabel(item.kind)}
          </span>
        </div>
        {!pending ? (
          <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
            {formatApprovalDecisionLabel(item.decision, item.status)}
          </span>
        ) : null}
      </div>

      <p className="break-words text-sm text-foreground">{item.prompt}</p>

      {item.reason ? (
        <p className="break-words text-xs text-muted-foreground">{item.reason}</p>
      ) : null}

      {item.command ? (
        <pre className="m-0 overflow-x-auto rounded-lg border border-foreground/10 bg-background/80 px-2.5 py-1.5 font-mono text-xs text-foreground">
          <code>$ {item.command}</code>
        </pre>
      ) : null}

      {item.path ? (
        <span className="truncate font-mono text-xs text-muted-foreground">{item.path}</span>
      ) : null}

      {pending ? (
        <div className="flex flex-col gap-2 pt-1">
          <Input
            aria-label={`Optional note for approval ${item.requestId}`}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
            placeholder="Optional note or feedback..."
            className="h-8 bg-background/70 text-xs"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {options.map((opt) => {
              const isPrimary = opt.decision === "accept";
              const isDestructive = opt.decision === "decline" || opt.decision === "cancel";
              return (
                <Button
                  key={opt.id}
                  type="button"
                  variant={isPrimary ? "primary" : "outline"}
                  size="sm"
                  loading={busy}
                  className={cn(
                    "min-h-11 rounded-full px-3 text-xs sm:h-7 sm:min-h-0",
                    !isPrimary && "border-foreground/15 bg-card/60 hover:bg-foreground/8",
                    isDestructive && "text-muted-foreground hover:text-destructive",
                  )}
                  onClick={() =>
                    onResolve(item.requestId, {
                      decision: opt.decision,
                      ...(feedback.trim() ? { feedback: feedback.trim() } : {}),
                    })
                  }
                >
                  {opt.label}
                </Button>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export interface UserInputRequestCardProps {
  readonly sessionId: string;
  readonly item: UserInputRequestItem;
  readonly busyAction: string | null;
  readonly onResolve: (requestId: string, request: SessionApprovalResolveRequest) => void;
}

function toggleOptionSelection(
  current: readonly string[],
  label: string,
  multiSelect: boolean,
): readonly string[] {
  if (!multiSelect) {
    return current.includes(label) ? [] : [label];
  }
  return current.includes(label)
    ? current.filter((entry) => entry !== label)
    : [...current, label];
}

function QuestionField({
  question,
  selected,
  customText,
  onToggleOption,
  onChangeCustomText,
}: {
  readonly question: StructuredUserInputQuestion;
  readonly selected: readonly string[];
  readonly customText: string;
  readonly onToggleOption: (label: string) => void;
  readonly onChangeCustomText: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {question.header ? (
        <span className="font-mono text-xs font-semibold text-muted-foreground">
          {question.header}
        </span>
      ) : null}
      <p className="break-words text-sm text-foreground">{question.question}</p>
      {question.options && question.options.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map((opt) => {
            const active = selected.includes(opt.label);
            return (
              <button
                key={opt.label}
                type="button"
                aria-pressed={active}
                title={opt.description}
                onClick={() => onToggleOption(opt.label)}
                className={cn(
                  focusRing,
                  "inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-medium transition-colors sm:min-h-7",
                  active
                    ? "border-foreground/30 bg-foreground/15 text-foreground"
                    : "border-foreground/12 bg-background/60 text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {!question.options || question.options.length === 0 || question.isOther ? (
        <Input
          type={question.isSecret ? "password" : "text"}
          aria-label={question.question}
          value={customText}
          onChange={(event) => onChangeCustomText(event.target.value)}
          placeholder={question.isOther ? "Or enter another answer..." : "Enter your answer..."}
          className="h-8 bg-background/70 text-xs"
        />
      ) : null}
    </div>
  );
}

export function UserInputRequestCard({
  sessionId,
  item,
  busyAction,
  onResolve,
}: UserInputRequestCardProps) {
  const [selectedByQ, setSelectedByQ] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [customByQ, setCustomByQ] = useState<Readonly<Record<string, string>>>({});
  const pending =
    item.answers === undefined && (item.status === "waiting" || item.status === "pending");
  const busy = busyAction === `approval:${sessionId}:${item.requestId}`;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const answers: Record<string, readonly string[]> = {};
    for (const q of item.questions) {
      const picked = selectedByQ[q.id] ?? [];
      const typed = (customByQ[q.id] ?? "").trim();
      const combined = typed ? [...picked, typed] : [...picked];
      if (combined.length > 0) answers[q.id] = combined;
    }
    onResolve(item.requestId, { answers });
  }

  return (
    <section
      aria-label={`Agent question ${item.requestId}`}
      className={cn(
        "flex min-w-0 flex-col gap-2.5 rounded-xl border p-3 shadow-sm backdrop-blur-md",
        pending
          ? "border-foreground/15 border-l-2 border-l-info bg-card/80"
          : "border-foreground/10 bg-card/55",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <StatusDot
            tone={pending ? "info" : "ok"}
            label={pending ? "Awaiting user input" : "Answered"}
            pulse={pending}
          />
          <span className="rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs font-medium text-foreground">
            Input Requested
          </span>
        </div>
        {!pending ? (
          <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
            Answered
          </span>
        ) : null}
      </div>

      {pending ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {item.questions.map((q) => (
            <QuestionField
              key={q.id}
              question={q}
              selected={selectedByQ[q.id] ?? []}
              customText={customByQ[q.id] ?? ""}
              onToggleOption={(label) =>
                setSelectedByQ((prev) => ({
                  ...prev,
                  [q.id]: toggleOptionSelection(prev[q.id] ?? [], label, q.multiSelect === true),
                }))
              }
              onChangeCustomText={(value) =>
                setCustomByQ((prev) => ({ ...prev, [q.id]: value }))
              }
            />
          ))}
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
              className="min-h-11 rounded-full px-3.5 text-xs sm:h-7 sm:min-h-0"
            >
              Submit Answers
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-destructive sm:h-7 sm:min-h-0"
              onClick={() => onResolve(item.requestId, { decision: "cancel" })}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <ul className="flex flex-col gap-1.5 text-xs">
          {item.questions.map((q) => {
            const values = item.answers?.[q.id] ?? [];
            const display = q.isSecret ? "••••••" : values.join(", ") || "—";
            return (
              <li key={q.id} className="flex flex-col gap-0.5">
                <span className="text-muted-foreground">{q.question}</span>
                <span className="font-mono text-foreground">{display}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
