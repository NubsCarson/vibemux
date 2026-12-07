// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Input, cn, focusRing } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type ApprovalKind,
  type ApprovalRespondRequest,
  type PendingApprovalRecord,
} from "../types.ts";

export interface InlineApprovalCardProps {
  readonly approval: PendingApprovalRecord;
  readonly busy?: boolean;
  readonly compact?: boolean;
  readonly onRespond: (request: ApprovalRespondRequest) => void | Promise<void>;
}

const KIND_META: Readonly<
  Record<
    ApprovalKind,
    { readonly label: string; readonly badgeClass: string; readonly borderClass: string }
  >
> = {
  permission: {
    label: "Permission",
    badgeClass: "border-warn/30 bg-warn/12 text-warn",
    borderClass: "border-warn/25 bg-warn/5",
  },
  question: {
    label: "Question",
    badgeClass: "border-info/30 bg-info/12 text-info",
    borderClass: "border-info/25 bg-info/5",
  },
  auth: {
    label: "Auth",
    badgeClass: "border-destructive/30 bg-destructive/12 text-destructive",
    borderClass: "border-destructive/25 bg-destructive/5",
  },
};

export function InlineApprovalCard({
  approval,
  busy = false,
  compact = false,
  onRespond,
}: InlineApprovalCardProps) {
  const [feedback, setFeedback] = useState("");
  const meta = KIND_META[approval.kind];
  const isQuestion = approval.kind === "question";

  function handleAnswerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = feedback.trim();
    if (!trimmed) return;
    void onRespond({
      approvalId: approval.id,
      decision: "answer",
      feedback: trimmed,
      answers: { answer: trimmed },
    });
    setFeedback("");
  }

  return (
    <section
      aria-label={`${meta.label}: ${approval.title}`}
      data-testid="inline-approval-card"
      className={cn(
        "flex flex-col gap-2 rounded-xl border shadow-sm backdrop-blur-xl",
        compact ? "p-2.5" : "p-3",
        meta.borderClass,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
              meta.badgeClass,
            )}
          >
            {meta.label}
          </span>
          <span className="truncate text-xs font-semibold text-foreground">{approval.title}</span>
        </div>
        {approval.toolName ? (
          <span className="shrink-0 rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
            {approval.toolName}
          </span>
        ) : null}
      </div>

      {approval.message ? (
        <p className="text-xs leading-relaxed text-foreground/90">{approval.message}</p>
      ) : null}

      {approval.commandPreview ? (
        <pre className="max-h-24 overflow-x-auto rounded-lg border border-foreground/10 bg-background/80 px-2.5 py-1.5 font-mono text-xs text-foreground">
          {approval.commandPreview}
        </pre>
      ) : null}

      {approval.options && approval.options.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {approval.options.map((opt) => (
            <button
              key={opt}
              type="button"
              disabled={busy}
              onClick={() => {
                void onRespond({
                  approvalId: approval.id,
                  decision: "answer",
                  feedback: opt,
                  answers: { answer: opt },
                });
              }}
              className={cn(
                focusRing,
                "min-h-8 rounded-full border border-foreground/15 bg-card/70 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-foreground/10 disabled:opacity-50",
              )}
            >
              {opt}
            </button>
          ))}
        </div>
      ) : null}

      <form onSubmit={handleAnswerSubmit} className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Approval feedback or answer"
          value={feedback}
          disabled={busy}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder={
            isQuestion ? "Type your answer..." : "Optional feedback or instruction..."
          }
          className="h-8 min-w-0 flex-1 rounded-lg bg-background/80 text-xs"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          {isQuestion ? (
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
              disabled={feedback.trim().length === 0}
              className="h-8 rounded-lg px-3 text-xs"
            >
              Send Answer
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={busy}
                className="h-8 rounded-lg px-3 text-xs"
                onClick={() => {
                  const trimmed = feedback.trim();
                  void onRespond({
                    approvalId: approval.id,
                    decision: "approve",
                    ...(trimmed ? { feedback: trimmed } : {}),
                  });
                  setFeedback("");
                }}
              >
                Approve
              </Button>
              {feedback.trim().length > 0 ? (
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  loading={busy}
                  className="h-8 rounded-lg px-2.5 text-xs"
                >
                  Send Answer
                </Button>
              ) : null}
            </>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            className="h-8 rounded-lg px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => {
              const trimmed = feedback.trim();
              void onRespond({
                approvalId: approval.id,
                decision: "deny",
                ...(trimmed ? { feedback: trimmed } : {}),
              });
              setFeedback("");
            }}
          >
            Deny
          </Button>
        </div>
      </form>
    </section>
  );
}
