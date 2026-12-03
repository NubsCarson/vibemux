// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"
import { Button, cn } from "@repo/ui";
import { memo, useCallback, useMemo, useState } from "react";
import {
  type AnsiLine,
  type CleanCardKind,
  type CleanOutputBlock,
  filterCleanAnsiLines,
  groupCleanAnsiBlocks,
  parseAnsiLines,
} from "../ansi.ts";
import { textMatchesQuery, wrapMatchIndex } from "../transcriptSearch.ts";
import {
  type AttachmentRecord,
  type TerminalViewMode,
  extractInlineAttachmentMatches,
  resolveAttachmentMediaSrc,
  stripInlineAttachmentMarkers,
} from "../types.ts";
import { useStickyBottomScroll } from "../useStickyScroll.ts";
import { AttachmentLightboxDialog, InlineAttachmentCardList } from "./AttachmentMedia.tsx";
import { StatusDot } from "./StatusPrimitives.tsx";
import { HighlightedText, TranscriptSearchBar } from "./TranscriptSearchBar.tsx";

export interface TerminalPaneProps {
  readonly output: string;
  readonly lineCount: number;
  readonly alive: boolean;
  readonly resetKey?: string;
  readonly viewMode?: Exclude<TerminalViewMode, "terminal">;
  readonly ariaLabel?: string;
  readonly searchOpen?: boolean;
  readonly sessionAttachments?: readonly AttachmentRecord[];
  readonly attachmentBlobUrlById?: Readonly<Record<string, string>>;
  readonly onCloseSearch?: () => void;
  readonly onChangeViewMode?: (mode: TerminalViewMode) => void;
  readonly onBrowseHistory?: () => void;
  readonly onFollowBottom?: () => void;
}

const CARD_KIND_LABEL: Readonly<Record<CleanCardKind, string>> = {
  tool: "Tool",
  edit: "Edit",
  test: "Tests",
  command: "Command",
};

function ansiLinePlainText(line: AnsiLine): string {
  let out = "";
  for (const segment of line.segments) {
    out += segment.text;
  }
  return out;
}

interface AnsiLineRowProps {
  readonly line: AnsiLine;
  readonly highlightQuery?: string;
  readonly isMatched?: boolean;
  readonly isActiveMatch?: boolean;
  readonly activeRef?: (node: HTMLDivElement | null) => void;
}

function AnsiLineRow({
  line,
  highlightQuery,
  isMatched = false,
  isActiveMatch = false,
  activeRef,
}: AnsiLineRowProps) {
  return (
    <div
      ref={isActiveMatch ? activeRef : undefined}
      data-search-match={isActiveMatch ? "active" : isMatched ? "hit" : undefined}
      className={cn(
        "min-h-5 rounded-sm",
        isActiveMatch && "bg-foreground/12 ring-1 ring-ring/45",
        !isActiveMatch && isMatched && "bg-foreground/6",
      )}
    >
      {line.segments.length === 0
        ? "\u00a0"
        : line.segments.map((segment) => (
            <span key={segment.id} className={cn(segment.className)}>
              <HighlightedText text={segment.text} query={highlightQuery} active={isActiveMatch} />
            </span>
          ))}
    </div>
  );
}

function filterVisibleCleanBlocks(
  blocks: readonly CleanOutputBlock[],
  matchingLineSet: ReadonlySet<number>,
  filterActive: boolean,
): readonly CleanOutputBlock[] {
  if (!filterActive) return blocks;
  const filtered: CleanOutputBlock[] = [];
  for (const block of blocks) {
    const matchedLines = block.lines.filter((line) => matchingLineSet.has(line.number));
    if (matchedLines.length === 0) continue;
    filtered.push({ ...block, lines: matchedLines });
  }
  return filtered;
}

interface TerminalCleanBlocksListProps {
  readonly blocks: readonly CleanOutputBlock[];
  readonly trimmedQuery: string;
  readonly matchingLineSet: ReadonlySet<number>;
  readonly activeLineNumber: number;
  readonly sessionAttachments: readonly AttachmentRecord[];
  readonly attachmentBlobUrlById?: Readonly<Record<string, string>>;
  readonly onPreviewAttachment: (attachment: AttachmentRecord) => void;
  readonly activeMatchRef: (node: HTMLDivElement | null) => void;
}

function TerminalCleanBlocksList({
  blocks,
  trimmedQuery,
  matchingLineSet,
  activeLineNumber,
  sessionAttachments,
  attachmentBlobUrlById,
  onPreviewAttachment,
  activeMatchRef,
}: TerminalCleanBlocksListProps) {
  return (
    <div className="flex flex-col gap-1.5">
      {blocks.map((block) =>
        block.kind === "text" ? (
          <div key={block.id} className="flex flex-col font-mono leading-6">
            {block.lines.map((line) => {
              const plain = ansiLinePlainText(line);
              const inlineMatches =
                sessionAttachments.length > 0
                  ? extractInlineAttachmentMatches(plain, sessionAttachments)
                  : [];
              if (inlineMatches.length > 0) {
                const remainder = stripInlineAttachmentMarkers(plain);
                const isMatched = matchingLineSet.has(line.number);
                const isActiveMatch = line.number === activeLineNumber;
                return (
                  <div
                    key={line.number}
                    ref={isActiveMatch ? activeMatchRef : undefined}
                    data-search-match={isActiveMatch ? "active" : isMatched ? "hit" : undefined}
                    className={cn(
                      "flex flex-col gap-1 rounded-sm",
                      isActiveMatch && "bg-foreground/12 ring-1 ring-ring/45",
                      !isActiveMatch && isMatched && "bg-foreground/6",
                    )}
                  >
                    {remainder.length > 0 ? (
                      <div className="whitespace-pre-wrap break-words">
                        <HighlightedText
                          text={remainder}
                          {...(trimmedQuery ? { query: trimmedQuery } : {})}
                          active={isActiveMatch}
                        />
                      </div>
                    ) : null}
                    <InlineAttachmentCardList
                      attachments={inlineMatches.map((entry) => entry.attachment)}
                      {...(attachmentBlobUrlById ? { blobUrlById: attachmentBlobUrlById } : {})}
                      onPreview={onPreviewAttachment}
                    />
                  </div>
                );
              }
              return (
                <div key={line.number} className="whitespace-pre-wrap break-words">
                  <AnsiLineRow
                    line={line}
                    {...(trimmedQuery ? { highlightQuery: trimmedQuery } : {})}
                    isMatched={matchingLineSet.has(line.number)}
                    isActiveMatch={line.number === activeLineNumber}
                    activeRef={activeMatchRef}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <details
            key={block.id}
            open={
              trimmedQuery.length > 0 &&
              block.lines.some((line) => matchingLineSet.has(line.number))
                ? true
                : undefined
            }
            className="group overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-sm"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 select-none hover:bg-foreground/5">
              <div className="flex min-w-0 items-center gap-2">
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
                  className="size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                >
                  <path d="m6 4 4 4-4 4" />
                </svg>
                <span className="shrink-0 rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground">
                  {CARD_KIND_LABEL[block.cardKind]}
                </span>
                {block.cardKind === "test" && block.status === "ok" ? (
                  <StatusDot tone="ok" label="Tests passed" />
                ) : block.cardKind === "test" && block.status === "destructive" ? (
                  <StatusDot tone="destructive" label="Tests failed" />
                ) : null}
                <span className="truncate font-mono text-xs font-medium text-foreground">
                  <HighlightedText
                    text={block.title}
                    {...(trimmedQuery ? { query: trimmedQuery } : {})}
                  />
                </span>
              </div>
              <span
                className={cn(
                  "shrink-0 font-mono text-xs tabular-nums",
                  block.cardKind === "test" && block.status === "destructive"
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {block.subtitle}
              </span>
            </summary>
            <pre className="m-0 overflow-x-auto border-t border-foreground/8 bg-background/50 px-3 py-2 whitespace-pre-wrap break-words font-mono text-xs leading-6">
              {block.lines.map((line) => (
                <AnsiLineRow
                  key={line.number}
                  line={line}
                  {...(trimmedQuery ? { highlightQuery: trimmedQuery } : {})}
                  isMatched={matchingLineSet.has(line.number)}
                  isActiveMatch={line.number === activeLineNumber}
                  activeRef={activeMatchRef}
                />
              ))}
            </pre>
          </details>
        ),
      )}
    </div>
  );
}

interface TerminalRawLinesListProps {
  readonly lines: readonly AnsiLine[];
  readonly trimmedQuery: string;
  readonly matchingLineSet: ReadonlySet<number>;
  readonly activeLineNumber: number;
  readonly activeMatchRef: (node: HTMLDivElement | null) => void;
}

function TerminalRawLinesList({
  lines,
  trimmedQuery,
  matchingLineSet,
  activeLineNumber,
  activeMatchRef,
}: TerminalRawLinesListProps) {
  return (
    <pre className="m-0 whitespace-pre-wrap break-words font-mono">
      {lines.map((line) => {
        const isMatched = matchingLineSet.has(line.number);
        const isActiveMatch = line.number === activeLineNumber;
        return (
          <div
            key={line.number}
            ref={isActiveMatch ? activeMatchRef : undefined}
            data-search-match={isActiveMatch ? "active" : isMatched ? "hit" : undefined}
            className={cn(
              "flex gap-3 rounded-sm",
              isActiveMatch && "bg-foreground/12 ring-1 ring-ring/45",
              !isActiveMatch && isMatched && "bg-foreground/6",
            )}
          >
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
                      <HighlightedText
                        text={segment.text}
                        {...(trimmedQuery ? { query: trimmedQuery } : {})}
                        active={isActiveMatch}
                      />
                    </span>
                  ))}
            </span>
          </div>
        );
      })}
    </pre>
  );
}

const EMPTY_ATTACHMENTS: readonly AttachmentRecord[] = [];

export const TerminalPane = memo(function TerminalPane({
  output,
  lineCount,
  alive,
  resetKey,
  viewMode = "clean",
  ariaLabel = "Session terminal output",
  searchOpen = false,
  sessionAttachments = EMPTY_ATTACHMENTS,
  attachmentBlobUrlById,
  onCloseSearch,
  onChangeViewMode,
  onBrowseHistory,
  onFollowBottom,
}: TerminalPaneProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [rawMatchIndex, setRawMatchIndex] = useState(0);
  const [filterOnly, setFilterOnly] = useState(false);
  const [navSeq, setNavSeq] = useState(0);
  const [lightboxAttachment, setLightboxAttachment] = useState<AttachmentRecord | null>(null);

  const { containerRef, browsingHistory, jumpToLatest, scrollTargetIntoView } =
    useStickyBottomScroll({
      resetKey: `${resetKey ?? ariaLabel}:${viewMode}`,
      ...(onBrowseHistory ? { onBrowseHistory } : {}),
      ...(onFollowBottom ? { onFollowBottom } : {}),
    });
  const rawLines = useMemo(() => parseAnsiLines(output), [output]);
  const lines = useMemo(
    () => (viewMode === "clean" ? filterCleanAnsiLines(rawLines) : rawLines),
    [rawLines, viewMode],
  );
  const cleanBlocks = useMemo(
    () => (viewMode === "clean" ? groupCleanAnsiBlocks(lines) : []),
    [lines, viewMode],
  );
  const effectiveQuery = searchOpen ? searchQuery : "";
  const trimmedQuery = effectiveQuery.trim();
  const matchingLineNumbers = useMemo(() => {
    if (!trimmedQuery) return [];
    const matched: number[] = [];
    for (const line of lines) {
      if (textMatchesQuery(ansiLinePlainText(line), trimmedQuery)) {
        matched.push(line.number);
      }
    }
    return matched;
  }, [lines, trimmedQuery]);
  const matchingLineSet = useMemo(() => new Set(matchingLineNumbers), [matchingLineNumbers]);
  const activeMatchPos =
    matchingLineNumbers.length > 0 ? Math.min(rawMatchIndex, matchingLineNumbers.length - 1) : -1;
  const activeLineNumber =
    activeMatchPos >= 0 ? (matchingLineNumbers[activeMatchPos] ?? -1) : -1;
  const filterActive = searchOpen && filterOnly && trimmedQuery.length > 0;
  const visibleCleanBlocks = useMemo(
    () => filterVisibleCleanBlocks(cleanBlocks, matchingLineSet, filterActive),
    [cleanBlocks, matchingLineSet, filterActive],
  );
  const visibleRawLines = useMemo(
    () => (filterActive ? lines.filter((line) => matchingLineSet.has(line.number)) : lines),
    [lines, matchingLineSet, filterActive],
  );

  const activeMatchRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node && activeLineNumber >= 0 && navSeq >= 0) {
        scrollTargetIntoView(node);
      }
    },
    [activeLineNumber, navSeq, scrollTargetIntoView],
  );

  const handleCloseSearchBar = useCallback(() => {
    setSearchQuery("");
    setRawMatchIndex(0);
    setFilterOnly(false);
    onCloseSearch?.();
  }, [onCloseSearch]);

  const totalLines = Math.max(lineCount, rawLines.length);
  const hasRawContent = useMemo(
    () => rawLines.some((line) => line.segments.some((segment) => segment.text.trim().length > 0)),
    [rawLines],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {searchOpen ? (
        <TranscriptSearchBar
          query={searchQuery}
          activeMatchIndex={activeMatchPos}
          matchCount={matchingLineNumbers.length}
          filterOnly={filterOnly}
          inputAriaLabel={`Find in ${ariaLabel}`}
          onQueryChange={(next) => {
            setSearchQuery(next);
            setRawMatchIndex(0);
            setNavSeq((seq) => seq + 1);
          }}
          onPrev={() => {
            setRawMatchIndex((prev) => wrapMatchIndex(prev, -1, matchingLineNumbers.length));
            setNavSeq((seq) => seq + 1);
          }}
          onNext={() => {
            setRawMatchIndex((prev) => wrapMatchIndex(prev, 1, matchingLineNumbers.length));
            setNavSeq((seq) => seq + 1);
          }}
          onToggleFilterOnly={() => {
            setFilterOnly((prev) => !prev);
            setNavSeq((seq) => seq + 1);
          }}
          onClear={() => {
            setSearchQuery("");
            setRawMatchIndex(0);
          }}
          onClose={handleCloseSearchBar}
        />
      ) : null}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div
          ref={containerRef}
          role="log"
          aria-label={ariaLabel}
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
                    className="h-7 rounded-full px-2.5 font-mono text-xs text-foreground transition-colors hover:bg-foreground/8"
                    onClick={() => onChangeViewMode("raw")}
                  >
                    Inspect Raw
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="py-6 text-muted-foreground/70">Waiting for PTY output...</p>
            )
          ) : filterActive && matchingLineNumbers.length === 0 ? (
            <p className="py-6 text-muted-foreground/80">
              No matching terminal lines for &ldquo;{trimmedQuery}&rdquo;.
            </p>
          ) : viewMode === "clean" ? (
            <TerminalCleanBlocksList
              blocks={visibleCleanBlocks}
              trimmedQuery={trimmedQuery}
              matchingLineSet={matchingLineSet}
              activeLineNumber={activeLineNumber}
              sessionAttachments={sessionAttachments}
              {...(attachmentBlobUrlById ? { attachmentBlobUrlById } : {})}
              onPreviewAttachment={setLightboxAttachment}
              activeMatchRef={activeMatchRef}
            />
          ) : (
            <TerminalRawLinesList
              lines={visibleRawLines}
              trimmedQuery={trimmedQuery}
              matchingLineSet={matchingLineSet}
              activeLineNumber={activeLineNumber}
              activeMatchRef={activeMatchRef}
            />
          )}
        </div>
        </div>
        {browsingHistory ? (
          <div className="pointer-events-none absolute right-0 bottom-3 left-0 z-10 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Jump to latest"
              onClick={jumpToLatest}
              className="pointer-events-auto min-h-9 rounded-full border border-foreground/15 bg-popover/90 px-3.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xl hover:bg-popover sm:h-8 sm:min-h-0"
            >
              Jump to latest ↓
            </Button>
          </div>
        ) : null}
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

      <AttachmentLightboxDialog
        attachment={lightboxAttachment}
        mediaSrc={
          lightboxAttachment
            ? resolveAttachmentMediaSrc(lightboxAttachment, attachmentBlobUrlById)
            : ""
        }
        onClose={() => setLightboxAttachment(null)}
      />
    </div>
  );
});
