// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, cn } from "@repo/ui";
import { memo, useMemo } from "react";
import { parseAnsiLines } from "../ansi.ts";
import { type NormalizedOscState } from "../types.ts";

export interface TerminalPaneProps {
  readonly output: string;
  readonly oscState: NormalizedOscState;
  readonly oscMessage: string;
  readonly lineCount: number;
  readonly alive: boolean;
}

export const TerminalPane = memo(function TerminalPane({
  output,
  oscState,
  oscMessage,
  lineCount,
  alive,
}: TerminalPaneProps) {
  const lines = useMemo(() => parseAnsiLines(output), [output]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {oscMessage ? (
        <Alert variant={oscState === "blocked" ? "warn" : "info"}>{oscMessage}</Alert>
      ) : null}
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums">
          {Math.max(lineCount, lines.length)} lines
        </span>
        <span className="font-mono">{alive ? "PTY live stream" : "Session halted"}</span>
      </div>
      <div
        role="log"
        aria-label="Session terminal output"
        className="max-h-96 min-h-56 overflow-auto rounded-md border border-border bg-muted/60 p-3 font-mono text-xs leading-relaxed text-foreground"
      >
        {lines.length === 0 ? (
          <p className="text-muted-foreground">Waiting for PTY output...</p>
        ) : (
          <pre className="m-0 whitespace-pre-wrap break-words font-mono">
            {lines.map((line) => (
              <div key={line.number} className="flex gap-3">
                <span
                  aria-hidden
                  className="w-8 shrink-0 select-none text-right tabular-nums text-muted-foreground/70"
                >
                  {line.number}
                </span>
                <span className="min-w-0 flex-1">
                  {line.segments.length === 0
                    ? "\u00a0"
                    : line.segments.map((segment) => (
                        <span key={segment.id} className={cn(segment.className)}>
                          {segment.text}
                        </span>
                      ))}
                </span>
              </div>
            ))}
          </pre>
        )}
      </div>
    </div>
  );
});
