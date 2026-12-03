// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, cn } from "@repo/ui";
import { memo, useMemo, useState } from "react";
import { type MarkdownInline, parseMarkdownBlocks } from "../markdown.ts";
import { HighlightedText } from "./TranscriptSearchBar.tsx";

export interface MarkdownMessageProps {
  readonly text: string;
  readonly className?: string;
  readonly highlightQuery?: string;
  readonly isActiveMatch?: boolean;
}

function renderInlines(
  inlines: readonly MarkdownInline[],
  highlightQuery?: string,
  isActiveMatch = false,
) {
  return inlines.map((token) => {
    switch (token.kind) {
      case "text":
        return (
          <span key={token.id}>
            <HighlightedText text={token.text} query={highlightQuery} active={isActiveMatch} />
          </span>
        );
      case "code":
        return (
          <code
            key={token.id}
            className="rounded-md border border-foreground/10 bg-foreground/6 px-1.5 py-0.5 font-mono text-xs text-foreground"
          >
            <HighlightedText text={token.text} query={highlightQuery} active={isActiveMatch} />
          </code>
        );
      case "strong":
        return (
          <strong key={token.id} className="font-semibold text-foreground">
            <HighlightedText text={token.text} query={highlightQuery} active={isActiveMatch} />
          </strong>
        );
      case "em":
        return (
          <em key={token.id} className="italic text-foreground">
            <HighlightedText text={token.text} query={highlightQuery} active={isActiveMatch} />
          </em>
        );
      case "link":
        return (
          <a
            key={token.id}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline decoration-foreground/35 underline-offset-2 hover:decoration-foreground"
          >
            <HighlightedText text={token.label} query={highlightQuery} active={isActiveMatch} />
          </a>
        );
      default: {
        const exhaustive: never = token;
        return exhaustive;
      }
    }
  });
}

function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return Promise.resolve(false);
  }
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

export const MarkdownMessage = memo(function MarkdownMessage({
  text,
  className,
  highlightQuery,
  isActiveMatch = false,
}: MarkdownMessageProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (blocks.length === 0) {
    return (
      <p className={cn("whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground", className)}>
        <HighlightedText text={text} query={highlightQuery} active={isActiveMatch} />
      </p>
    );
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-2 text-sm leading-relaxed text-foreground", className)}>
      {blocks.map((block) => {
        switch (block.kind) {
          case "heading": {
            const headingClass =
              block.level === 1
                ? "text-base font-semibold tracking-tight text-foreground"
                : block.level === 2
                  ? "text-sm font-semibold tracking-tight text-foreground"
                  : "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
            if (block.level === 1) {
              return (
                <h3 key={block.id} className={headingClass}>
                  {renderInlines(block.inlines, highlightQuery, isActiveMatch)}
                </h3>
              );
            }
            if (block.level === 2) {
              return (
                <h4 key={block.id} className={headingClass}>
                  {renderInlines(block.inlines, highlightQuery, isActiveMatch)}
                </h4>
              );
            }
            return (
              <h5 key={block.id} className={headingClass}>
                {renderInlines(block.inlines, highlightQuery, isActiveMatch)}
              </h5>
            );
          }
          case "code": {
            const copied = copiedId === block.id;
            return (
              <div
                key={block.id}
                className="min-w-0 overflow-hidden rounded-lg border border-foreground/12 bg-background/80 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2 border-b border-foreground/8 bg-foreground/5 px-3 py-1">
                  <span className="truncate font-mono text-xs text-muted-foreground">
                    {block.language || "code"}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={copied ? "Copied code block" : "Copy code block"}
                    className={cn(
                      "h-6 shrink-0 rounded-md px-2 font-mono text-xs hover:bg-foreground/10",
                      copied ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                    onClick={() => {
                      void copyToClipboard(block.code).then(() => {
                        setCopiedId(block.id);
                      });
                    }}
                  >
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground">
                  <code>
                    <HighlightedText text={block.code} query={highlightQuery} active={isActiveMatch} />
                  </code>
                </pre>
              </div>
            );
          }
          case "list":
            return block.ordered ? (
              <ol key={block.id} className="flex list-decimal flex-col gap-1 pl-5 text-sm leading-relaxed">
                {block.items.map((item) => (
                  <li key={item.id} className="break-words">
                    {renderInlines(item.inlines, highlightQuery, isActiveMatch)}
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={block.id} className="flex list-disc flex-col gap-1 pl-5 text-sm leading-relaxed">
                {block.items.map((item) => (
                  <li key={item.id} className="break-words">
                    {renderInlines(item.inlines, highlightQuery, isActiveMatch)}
                  </li>
                ))}
              </ul>
            );
          case "paragraph":
            return (
              <p key={block.id} className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                {renderInlines(block.inlines, highlightQuery, isActiveMatch)}
              </p>
            );
          default: {
            const exhaustive: never = block;
            return exhaustive;
          }
        }
      })}
    </div>
  );
});
