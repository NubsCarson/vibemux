// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Input, cn, focusRing } from "@repo/ui";
import { useCallback } from "react";
import { splitHighlightSegments } from "../transcriptSearch.ts";

export interface HighlightedTextProps {
  readonly text: string;
  readonly query?: string;
  readonly active?: boolean;
}

export function HighlightedText({ text, query, active = false }: HighlightedTextProps) {
  const trimmed = query?.trim() ?? "";
  if (!trimmed || !text) {
    return <>{text}</>;
  }
  const segments = splitHighlightSegments(text, trimmed);
  if (segments.length === 1 && !segments[0]?.matched) {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((segment) =>
        segment.matched ? (
          <mark
            key={segment.id}
            className={cn(
              "rounded-sm px-0.5 text-foreground",
              active ? "bg-foreground/25 font-medium ring-1 ring-ring/50" : "bg-foreground/12",
            )}
          >
            {segment.text}
          </mark>
        ) : (
          <span key={segment.id}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export interface TranscriptSearchBarProps {
  readonly query: string;
  readonly activeMatchIndex: number;
  readonly matchCount: number;
  readonly filterOnly?: boolean;
  readonly inputAriaLabel?: string;
  readonly placeholder?: string;
  readonly onQueryChange: (next: string) => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onClear: () => void;
  readonly onClose: () => void;
  readonly onToggleFilterOnly?: () => void;
}

export function TranscriptSearchBar({
  query,
  activeMatchIndex,
  matchCount,
  filterOnly = false,
  inputAriaLabel = "Find in transcript",
  placeholder = "Find in transcript...",
  onQueryChange,
  onPrev,
  onNext,
  onClear,
  onClose,
  onToggleFilterOnly,
}: TranscriptSearchBarProps) {
  const hasQuery = query.trim().length > 0;
  const inputRef = useCallback((node: HTMLInputElement | null) => {
    if (node) node.focus();
  }, []);

  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof window === "undefined") return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [onClose],
  );

  return (
    <div
      ref={containerRef}
      role="search"
      aria-label="In-transcript search"
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-foreground/8 bg-card/70 px-4 py-2 backdrop-blur-md sm:px-6"
    >
      <div className="relative flex min-w-36 flex-1 items-center">
        <svg
          aria-hidden
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" />
        </svg>
        <Input
          ref={inputRef}
          type="text"
          aria-label={inputAriaLabel}
          value={query}
          placeholder={placeholder}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (event.shiftKey) onPrev();
              else onNext();
            }
          }}
          className="h-8 min-h-9 w-full rounded-lg border-foreground/12 bg-background/80 pl-8 pr-2.5 font-mono text-xs sm:min-h-8"
        />
      </div>

      {hasQuery ? (
        <span
          role="status"
          aria-live="polite"
          aria-label="Search match count"
          className={cn(
            "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-xs tabular-nums",
            matchCount > 0
              ? "border-foreground/10 bg-foreground/5 text-foreground"
              : "border-warn/25 bg-warn/10 text-warn",
          )}
        >
          {matchCount > 0 ? `${activeMatchIndex + 1} / ${matchCount}` : "0 / 0"}
        </span>
      ) : null}

      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Previous match"
          disabled={matchCount === 0}
          className="min-h-9 rounded-md px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onPrev}
        >
          Prev
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Next match"
          disabled={matchCount === 0}
          className="min-h-9 rounded-md px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onNext}
        >
          Next
        </Button>
        {onToggleFilterOnly ? (
          <button
            type="button"
            aria-pressed={filterOnly}
            onClick={onToggleFilterOnly}
            className={cn(
              focusRing,
              "min-h-9 whitespace-nowrap rounded-md border px-2 font-mono text-xs transition-colors sm:h-7 sm:min-h-0",
              filterOnly
                ? "border-foreground/20 bg-foreground/10 text-foreground"
                : "border-foreground/10 bg-background/50 text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
            )}
          >
            Matches only
          </button>
        ) : null}
        {query.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Clear search"
            className="min-h-9 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
            onClick={onClear}
          >
            Clear
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close search"
          className="min-h-9 rounded-md px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onClose}
        >
          ×
        </Button>
      </div>
    </div>
  );
}
