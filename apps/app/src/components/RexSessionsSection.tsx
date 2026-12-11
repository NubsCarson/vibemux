// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, EmptyState, Input, Spinner, cn } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type ActionResult,
  type RexCaptureBlockResponse,
  type RexSessionSummary,
  type RexStatusResponse,
} from "../types.ts";
import { StatusDot } from "./StatusPrimitives.tsx";

export interface RexSessionsSectionProps {
  readonly status: RexStatusResponse | null;
  readonly sessions: readonly RexSessionSummary[];
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly busyAction: string | null;
  readonly onRefresh: () => void;
  readonly onCaptureBlock: (blockId: string, lines?: number) => Promise<RexCaptureBlockResponse | null>;
  readonly onSendBlock: (blockId: string, text: string, submit?: boolean) => Promise<ActionResult>;
}

interface RexBlockRowProps {
  readonly blockId: string;
  readonly title: string;
  readonly kind?: string;
  readonly status?: string;
  readonly busy: boolean;
  readonly onCapture: (blockId: string) => Promise<RexCaptureBlockResponse | null>;
  readonly onSend: (blockId: string, text: string) => Promise<ActionResult>;
}

function RexBlockRow({
  blockId,
  title,
  kind,
  status,
  busy,
  onCapture,
  onSend,
}: RexBlockRowProps) {
  const [capturing, setCapturing] = useState(false);
  const [capturedText, setCapturedText] = useState<string | null>(null);
  const [commandText, setCommandText] = useState("");

  async function handleCapture() {
    setCapturing(true);
    const res = await onCapture(blockId);
    setCapturing(false);
    setCapturedText(res?.text ?? "(no output captured)");
  }

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = commandText.trim();
    if (!trimmed) return;
    const res = await onSend(blockId, trimmed);
    if (res.ok) setCommandText("");
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-foreground/8 bg-background/50 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
          <span className="truncate font-medium text-foreground">{title}</span>
          {kind ? (
            <span className="rounded border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 text-muted-foreground">
              {kind}
            </span>
          ) : null}
          {status ? <span className="text-muted-foreground">{status}</span> : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Capture Rex block ${blockId}`}
          loading={capturing}
          className="min-h-9 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
          onClick={() => {
            void handleCapture();
          }}
        >
          Capture
        </Button>
      </div>

      {capturedText !== null ? (
        <pre
          data-testid={`rex-capture-${blockId}`}
          className="max-h-36 overflow-auto rounded-md border border-foreground/8 bg-card/80 p-2 font-mono text-xs whitespace-pre-wrap text-foreground"
        >
          {capturedText}
        </pre>
      ) : null}

      <form
        onSubmit={(event) => {
          void handleSend(event);
        }}
        className="flex items-center gap-1.5"
      >
        <Input
          type="text"
          aria-label={`Send command to Rex block ${blockId}`}
          value={commandText}
          onChange={(event) => setCommandText(event.target.value)}
          placeholder={`Send command to ${blockId}...`}
          className="h-8 min-w-0 flex-1 rounded-full border-foreground/10 bg-background/70 px-3 font-mono text-xs"
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          aria-label={`Submit command to Rex block ${blockId}`}
          loading={busy}
          disabled={commandText.trim().length === 0}
          className="h-8 shrink-0 rounded-full px-3 text-xs"
        >
          Send
        </Button>
      </form>
    </div>
  );
}

export function RexSessionsSection({
  status,
  sessions,
  loading,
  loaded,
  error,
  busyAction,
  onRefresh,
  onCaptureBlock,
  onSendBlock,
}: RexSessionsSectionProps) {
  const available = status?.available === true;
  const running = status?.running === true;
  const statusLabel = !loaded && !status
    ? "Not checked"
    : running
      ? "Running"
      : available
        ? "Installed (idle)"
        : "Unavailable";
  const statusTone = running ? "ok" : available ? "info" : "muted";

  return (
    <section
      aria-label="Rex Terminal Sessions"
      data-testid="rex-sessions-section"
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xs font-medium text-muted-foreground">Rex Sessions Bridge</h2>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-xs",
              running
                ? "border-ok/25 bg-ok/10 text-ok"
                : "border-foreground/10 bg-foreground/5 text-muted-foreground",
            )}
          >
            <StatusDot tone={statusTone} label={`Rex ${statusLabel}`} />
            <span>{statusLabel}</span>
          </span>
          {status?.version ? (
            <span className="font-mono text-xs text-muted-foreground/80">v{status.version}</span>
          ) : null}
          {loading ? <Spinner size="sm" label="Loading Rex sessions" /> : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Refresh Rex sessions"
          disabled={loading}
          className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onRefresh}
        >
          Refresh Rex
        </Button>
      </div>

      {error ? (
        <div className="rounded-xl border border-warn/25 bg-warn/10 px-4 py-2.5 text-xs text-warn">
          {error}
        </div>
      ) : null}

      {sessions.length === 0 ? (
        <div className="rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md">
          <EmptyState
            title={
              running
                ? "No active Rex sessions reported"
                : "Optional Rex bridge not running on this host"
            }
            className="p-4"
          />
        </div>
      ) : (
        <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
          {sessions.map((rexSession) => (
            <li key={rexSession.id} className="flex flex-col gap-2 px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono font-semibold text-foreground">
                    {rexSession.label}
                  </span>
                  {rexSession.status ? (
                    <span className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-muted-foreground">
                      {rexSession.status}
                    </span>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                  {rexSession.blockCount} block{rexSession.blockCount === 1 ? "" : "s"}
                </span>
              </div>
              {rexSession.cwd ? (
                <span className="truncate font-mono text-muted-foreground/85">
                  {rexSession.cwd}
                </span>
              ) : null}
              {rexSession.blocks.length > 0 ? (
                <div className="flex flex-col gap-2 pt-1">
                  {rexSession.blocks.map((block) => (
                    <RexBlockRow
                      key={block.id}
                      blockId={block.id}
                      title={block.title || block.id}
                      {...(block.kind ? { kind: block.kind } : {})}
                      {...(block.status ? { status: block.status } : {})}
                      busy={busyAction === `rex-send:${block.id}`}
                      onCapture={onCaptureBlock}
                      onSend={onSendBlock}
                    />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
