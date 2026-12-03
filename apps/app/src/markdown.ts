// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export type MarkdownInline =
  | { readonly kind: "text"; readonly id: string; readonly text: string }
  | { readonly kind: "code"; readonly id: string; readonly text: string }
  | { readonly kind: "strong"; readonly id: string; readonly text: string }
  | { readonly kind: "em"; readonly id: string; readonly text: string }
  | { readonly kind: "link"; readonly id: string; readonly label: string; readonly href: string };

export interface MarkdownListItem {
  readonly id: string;
  readonly inlines: readonly MarkdownInline[];
}

export type MarkdownBlock =
  | { readonly kind: "code"; readonly id: string; readonly language: string; readonly code: string }
  | {
      readonly kind: "heading";
      readonly id: string;
      readonly level: 1 | 2 | 3;
      readonly inlines: readonly MarkdownInline[];
    }
  | {
      readonly kind: "list";
      readonly id: string;
      readonly ordered: boolean;
      readonly items: readonly MarkdownListItem[];
    }
  | {
      readonly kind: "paragraph";
      readonly id: string;
      readonly inlines: readonly MarkdownInline[];
    };

const INLINE_TOKEN_RE = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const UNORDERED_ITEM_RE = /^\s*[-*+]\s+(.+)$/;
const ORDERED_ITEM_RE = /^\s*\d+\.\s+(.+)$/;
const FENCE_OPEN_RE = /^\s*```([a-zA-Z0-9_+#.-]*)\s*$/;
const FENCE_CLOSE_RE = /^\s*```\s*$/;

function isSafeMarkdownHref(href: string): boolean {
  const normalized = href.trim().toLowerCase();
  return normalized.startsWith("https://") || normalized.startsWith("http://");
}

export function parseMarkdownInlines(text: string, prefix = "in"): readonly MarkdownInline[] {
  if (!text) return [];
  const out: MarkdownInline[] = [];
  let cursor = 0;
  let idx = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let match = INLINE_TOKEN_RE.exec(text);

  while (match !== null) {
    if (match.index > cursor) {
      out.push({ kind: "text", id: `${prefix}:t${idx++}`, text: text.slice(cursor, match.index) });
    }
    const inlineCode = match[1];
    const boldText = match[2];
    const emText = match[3];
    const linkLabel = match[4];
    const linkHref = match[5];

    if (inlineCode !== undefined) {
      out.push({ kind: "code", id: `${prefix}:c${idx++}`, text: inlineCode });
    } else if (boldText !== undefined) {
      out.push({ kind: "strong", id: `${prefix}:b${idx++}`, text: boldText });
    } else if (emText !== undefined) {
      out.push({ kind: "em", id: `${prefix}:e${idx++}`, text: emText });
    } else if (linkLabel !== undefined && linkHref !== undefined) {
      if (isSafeMarkdownHref(linkHref)) {
        out.push({ kind: "link", id: `${prefix}:l${idx++}`, label: linkLabel, href: linkHref });
      } else {
        out.push({ kind: "text", id: `${prefix}:t${idx++}`, text: match[0] });
      }
    }
    cursor = match.index + match[0].length;
    match = INLINE_TOKEN_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({ kind: "text", id: `${prefix}:t${idx}`, text: text.slice(cursor) });
  }
  return out;
}

export function parseMarkdownBlocks(source: string): readonly MarkdownBlock[] {
  const normalized = source.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let blockIdx = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    const fenceOpen = FENCE_OPEN_RE.exec(line);
    if (fenceOpen) {
      const language = (fenceOpen[1] ?? "").trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        if (FENCE_CLOSE_RE.test(nextLine)) {
          i += 1;
          break;
        }
        codeLines.push(nextLine);
        i += 1;
      }
      blocks.push({
        kind: "code",
        id: `b${blockIdx++}`,
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const hashes = headingMatch[1] ?? "#";
      const content = headingMatch[2] ?? "";
      const level: 1 | 2 | 3 = hashes.length === 1 ? 1 : hashes.length === 2 ? 2 : 3;
      const id = `b${blockIdx++}`;
      blocks.push({
        kind: "heading",
        id,
        level,
        inlines: parseMarkdownInlines(content, id),
      });
      i += 1;
      continue;
    }

    const unorderedMatch = UNORDERED_ITEM_RE.exec(line);
    const orderedMatch = ORDERED_ITEM_RE.exec(line);
    if (unorderedMatch || orderedMatch) {
      const ordered = orderedMatch !== null;
      const itemRe = ordered ? ORDERED_ITEM_RE : UNORDERED_ITEM_RE;
      const id = `b${blockIdx++}`;
      const items: MarkdownListItem[] = [];
      let itemIdx = 0;
      while (i < lines.length) {
        const current = lines[i] ?? "";
        const match = itemRe.exec(current);
        if (!match) break;
        const itemId = `${id}:li${itemIdx++}`;
        items.push({
          id: itemId,
          inlines: parseMarkdownInlines(match[1] ?? "", itemId),
        });
        i += 1;
      }
      blocks.push({ kind: "list", id, ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? "";
      if (
        !current.trim() ||
        FENCE_OPEN_RE.test(current) ||
        HEADING_RE.test(current.trim()) ||
        UNORDERED_ITEM_RE.test(current) ||
        ORDERED_ITEM_RE.test(current)
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    const id = `b${blockIdx++}`;
    blocks.push({
      kind: "paragraph",
      id,
      inlines: parseMarkdownInlines(paraLines.join("\n"), id),
    });
  }

  return blocks;
}
