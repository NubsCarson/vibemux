// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogContent, DialogTitle, Input, Spinner, cn } from "@repo/ui";
import { type FormEvent, useState } from "react";
import { parseAnsiLines } from "../ansi.ts";
import {
  type ApprovalRespondRequest,
  type SessionPeekResponse,
  type SessionStatusSnapshot,
} from "../types.ts";
import { InlineApprovalCard } from "./InlineApprovalCard.tsx";
import { AgentStatusPill } from "./StatusPrimitives.tsx";

export interface AgentPeekDrawerProps {
  readonly sessionId: string | null;
  readonly initialStatus?: SessionStatusSnapshot | null;
  readonly peekData: SessionPeekResponse | null;
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly onRefreshPeek: (sessionId: string) => void;
  readonly onPutPrompt: (sessionId: string, text: string) => Promise<boolean>;
  readonly onRespondApproval: (
    sessionId: string,
    request: ApprovalRespondRequest,
  ) => Promise<boolean>;
  readonly onFocusInMain: (sessionId: string) => void;
  readonly onClose: () => void;
}

export function AgentPeekDrawer({
  sessionId,
  initialStatus = null,
  peekData,
  loading,
  busyAction,
  onRefreshPeek,
  onPutPrompt,
  onRespondApproval,
  onFocusInMain,
  onClose,
}: AgentPeekDrawerProps) {
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);

  const status = peekData?.status ?? initialStatus;
  const approvals = peekData?.pendingApprovals ?? [];
  const cleanedOutput = peekData?.output
    ? parseAnsiLines(peekData.output)
        .map((line) => line.segments.map((seg) => seg.text).join(""))
        .join("\n")
        .trim()
    : "";

  async function submitPutPrompt() {
    if (!sessionId) return;
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setSending(true);
    try {
      const ok = await onPutPrompt(sessionId, trimmed);
      if (ok) {
        setPrompt("");
        onRefreshPeek(sessionId);
      }
    } finally {
      setSending(false);
    }
  }

  function handlePutSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitPutPrompt();
  }

  return (
    <Dialog
      open={sessionId !== null}
      onOpenChange={(open) => {
        if (!open) {
          setPrompt("");
          onClose();
        }
      }}
    >
      <DialogContent
        data-testid="agent-peek-drawer"
        className="flex max-h-[82vh] max-w-2xl flex-col gap-3 overflow-hidden rounded-xl border-foreground/12 bg-card/95 p-4 shadow-lg backdrop-blur-xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle className="truncate font-mono text-sm font-semibold text-foreground">
              {sessionId ?? "Agent Peek"}
            </DialogTitle>
            {status ? <AgentStatusPill snapshot={status} /> : null}
            {status && status.turn > 0 ? (
              <span className="shrink-0 rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                Turn {status.turn}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sessionId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 rounded-lg px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
                disabled={loading}
                onClick={() => onRefreshPeek(sessionId)}
              >
                Refresh
              </Button>
            ) : null}
            {sessionId ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="h-7 rounded-lg px-3 text-xs"
                onClick={() => {
                  onFocusInMain(sessionId);
                  setPrompt("");
                  onClose();
                }}
              >
                Focus in Main
              </Button>
            ) : null}
          </div>
        </div>

        {status?.msg ? (
          <p className="truncate rounded-lg border border-foreground/8 bg-foreground/5 px-2.5 py-1.5 text-xs text-muted-foreground">
            {status.title ? `${status.title}: ` : ""}
            {status.msg}
          </p>
        ) : null}

        {sessionId && approvals.length > 0 ? (
          <div className="flex flex-col gap-2">
            {approvals.map((approval) => (
              <InlineApprovalCard
                key={approval.id}
                approval={approval}
                compact
                busy={busyAction === `approval:${sessionId}:${approval.id}`}
                onRespond={async (req) => {
                  const ok = await onRespondApproval(sessionId, req);
                  if (ok) onRefreshPeek(sessionId);
                }}
              />
            ))}
          </div>
        ) : null}

        <div className="min-h-36 flex-1 overflow-y-auto rounded-lg border border-foreground/10 bg-background/85 p-3">
          {loading && !peekData ? (
            <div className="flex items-center justify-center py-8">
              <Spinner size="sm" label="Loading agent preview" />
            </div>
          ) : cleanedOutput.length > 0 ? (
            <pre
              className={cn(
                "whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90",
              )}
            >
              {cleanedOutput}
            </pre>
          ) : (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No recent terminal output captured for this agent yet.
            </p>
          )}
        </div>

        <form onSubmit={handlePutSubmit} className="flex items-center gap-2 pt-1">
          <Input
            aria-label="Send quick prompt to peeked agent"
            value={prompt}
            disabled={sending || !sessionId}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Send quick prompt or wake agent..."
            className="h-9 min-w-0 flex-1 rounded-lg font-mono text-xs"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={sending}
            disabled={!sessionId || prompt.trim().length === 0}
            className="h-9 shrink-0 rounded-lg px-3.5 text-xs"
          >
            Send
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
