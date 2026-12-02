// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, cn } from "@repo/ui";
import { memo, useMemo } from "react";
import { filterCleanAnsiLines, parseAnsiLines } from "../ansi.ts";

export type TerminalViewMode = "clean" | "raw";

export interface TerminalPaneProps {
  readonly output: string;
  readonly lineCount: number;
  readonly alive: boolean;
  readonly viewMode?: TerminalViewMode;
  readonly onChangeViewMode?: (mode: TerminalViewMode) => void;
}

export const TerminalPane = memo(function TerminalPane({
  output,
  lineCount,
  alive,
  viewMode = "clean",
  onChangeViewMode,
}: TerminalPaneProps) {
  const rawLines = useMemo(() => parseAnsiLines(output), [output]);
  const lines = useMemo(
    () => (viewMode === "clean" ? filterCleanAnsiLines(rawLines) : rawLines),
    [rawLines, viewMode],
  );
  const totalLines = Math.max(lineCount, rawLines.length);
  const hasRawContent = useMemo(
    () => rawLines.some((line) => line.segments.some((segment) => segment.text.trim().length > 0)),
    [rawLines],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="log"
        aria-label="Session terminal output"
        className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-xs leading-relaxed text-foreground sm:px-6 sm:py-4"
      >
        <div className={cn(viewMode === "clean" && "mx-auto w-full max-w-3xl")}>
          {lines.length === 0 ? (
            viewMode === "clean" && hasRawContent ? (
              <div className="flex flex-wrap items-center gap-2 py-6 text-muted-foreground/80">
                <span>Shell startup noise hidden in Clean mode.</span>
                {onChangeViewMode ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-full px-2.5 font-mono text-xs text-primary hover:bg-foreground/8 hover:text-primary"
                    onClick={() => onChangeViewMode("raw")}
                  >
                    Inspect Raw
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="py-6 text-muted-foreground/70">Waiting for PTY output...</p>
            )
          ) : viewMode === "clean" ? (
            <pre className="m-0 whitespace-pre-wrap break-words font-mono leading-6">
              {lines.map((line) => (
                <div key={line.number} className="min-h-5">
                  {line.segments.length === 0
                    ? "\u00a0"
                    : line.segments.map((segment) => (
                        <span key={segment.id} className={cn(segment.className)}>
                          {segment.text}
                        </span>
                      ))}
                </div>
              ))}
            </pre>
          ) : (
            <pre className="m-0 whitespace-pre-wrap break-words font-mono">
              {lines.map((line) => (
                <div key={line.number} className="flex gap-3">
                  <span
                    aria-hidden
                    className="w-8 shrink-0 select-none text-right tabular-nums text-muted-foreground/40"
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

      <div className="flex shrink-0 items-center justify-between px-4 py-1 font-mono text-xs text-muted-foreground/60 sm:px-6">
        <span className="tabular-nums">
          {viewMode === "clean" && lines.length < rawLines.length
            ? `${lines.length} of ${totalLines} lines`
            : `${totalLines} lines`}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              alive ? "bg-ok/80" : "bg-muted-foreground/50",
            )}
          />
          <span>{alive ? "PTY live" : "Session halted"}</span>
        </span>
      </div>
    </div>
  );
});
