// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { cn } from "@repo/ui";
import { memo, useMemo } from "react";
import { parseAnsiLines } from "../ansi.ts";

export interface TerminalPaneProps {
  readonly output: string;
  readonly lineCount: number;
  readonly alive: boolean;
}

export const TerminalPane = memo(function TerminalPane({
  output,
  lineCount,
  alive,
}: TerminalPaneProps) {
  const lines = useMemo(() => parseAnsiLines(output), [output]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div
        role="log"
        aria-label="Session terminal output"
        className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-xs leading-relaxed text-foreground"
      >
        {lines.length === 0 ? (
          <p className="py-4 text-muted-foreground">Waiting for PTY output...</p>
        ) : (
          <pre className="m-0 whitespace-pre-wrap break-words font-mono">
            {lines.map((line) => (
              <div key={line.number} className="flex gap-3">
                <span
                  aria-hidden
                  className="w-8 shrink-0 select-none text-right tabular-nums text-muted-foreground/45"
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

      <div className="flex shrink-0 items-center justify-between px-4 py-1 font-mono text-xs text-muted-foreground/70">
        <span className="tabular-nums">{Math.max(lineCount, lines.length)} lines</span>
        <span>{alive ? "PTY live" : "Session halted"}</span>
      </div>
    </div>
  );
});
