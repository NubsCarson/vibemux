// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export interface DiffReviewComment {
  readonly id: string;
  readonly lineId: string;
  readonly file: string;
  readonly lineNumber: number;
  readonly lineText: string;
  readonly note: string;
}

export interface UnifiedDiffLine {
  readonly id: string;
  readonly text: string;
  readonly kind: "meta" | "hunk" | "add" | "del" | "context";
  readonly file: string;
  readonly lineNumber: number | null;
  readonly oldLineNumber: number | null;
  readonly newLineNumber: number | null;
  readonly commentable: boolean;
  readonly className: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;

function stripDiffPrefix(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.startsWith("a/") || trimmed.startsWith("b/")) return trimmed.slice(2);
  return trimmed;
}

export function parseUnifiedDiffLines(patch: string): readonly UnifiedDiffLine[] {
  const trimmed = patch.endsWith("\n") ? patch.slice(0, -1) : patch;
  if (!trimmed) return [];
  const rawLines = trimmed.split("\n");
  const items: UnifiedDiffLine[] = [];
  let currentFile = "diff";
  let oldLine = 1;
  let newLine = 1;
  let inHunk = false;

  for (let index = 0; index < rawLines.length; index += 1) {
    const line = rawLines[index] ?? "";
    const id = `${index + 1}:${line.slice(0, 16)}`;

    if (line.startsWith("diff --git ")) {
      const parts = line.split(/\s+/);
      const bPath = parts[3];
      if (bPath) currentFile = stripDiffPrefix(bPath);
      inHunk = false;
      items.push({
        id,
        text: line,
        kind: "meta",
        file: currentFile,
        lineNumber: null,
        oldLineNumber: null,
        newLineNumber: null,
        commentable: false,
        className: "font-semibold text-foreground",
      });
      continue;
    }

    if (line.startsWith("--- ")) {
      const candidate = line.slice(4).trim();
      if (candidate && candidate !== "/dev/null") {
        currentFile = stripDiffPrefix(candidate);
      }
      inHunk = false;
      items.push({
        id,
        text: line,
        kind: "meta",
        file: currentFile,
        lineNumber: null,
        oldLineNumber: null,
        newLineNumber: null,
        commentable: false,
        className: "font-semibold text-foreground",
      });
      continue;
    }

    if (line.startsWith("+++ ")) {
      const candidate = line.slice(4).trim();
      if (candidate && candidate !== "/dev/null") {
        currentFile = stripDiffPrefix(candidate);
      }
      inHunk = false;
      items.push({
        id,
        text: line,
        kind: "meta",
        file: currentFile,
        lineNumber: null,
        oldLineNumber: null,
        newLineNumber: null,
        commentable: false,
        className: "font-semibold text-foreground",
      });
      continue;
    }

    if (line.startsWith("@@")) {
      const match = HUNK_HEADER_RE.exec(line);
      if (match) {
        oldLine = Number(match[1] ?? "1") || 1;
        newLine = Number(match[2] ?? "1") || 1;
      }
      inHunk = true;
      items.push({
        id,
        text: line,
        kind: "hunk",
        file: currentFile,
        lineNumber: null,
        oldLineNumber: null,
        newLineNumber: null,
        commentable: false,
        className: "bg-info/15 text-info",
      });
      continue;
    }

    if (
      line.startsWith("\\ No newline") ||
      (!inHunk &&
        (line.startsWith("index ") ||
          line.startsWith("new file ") ||
          line.startsWith("deleted file ")))
    ) {
      items.push({
        id,
        text: line,
        kind: "meta",
        file: currentFile,
        lineNumber: null,
        oldLineNumber: null,
        newLineNumber: null,
        commentable: false,
        className: "text-muted-foreground",
      });
      continue;
    }

    if (line.startsWith("+")) {
      const assigned = newLine;
      newLine += 1;
      items.push({
        id,
        text: line,
        kind: "add",
        file: currentFile,
        lineNumber: assigned,
        oldLineNumber: null,
        newLineNumber: assigned,
        commentable: true,
        className: "bg-ok/15 text-ok",
      });
      continue;
    }

    if (line.startsWith("-")) {
      const assigned = oldLine;
      oldLine += 1;
      items.push({
        id,
        text: line,
        kind: "del",
        file: currentFile,
        lineNumber: assigned,
        oldLineNumber: assigned,
        newLineNumber: null,
        commentable: true,
        className: "bg-destructive/15 text-destructive",
      });
      continue;
    }

    const assignedOld = oldLine;
    const assignedNew = newLine;
    oldLine += 1;
    newLine += 1;
    items.push({
      id,
      text: line,
      kind: "context",
      file: currentFile,
      lineNumber: assignedNew,
      oldLineNumber: assignedOld,
      newLineNumber: assignedNew,
      commentable: inHunk || line.startsWith(" "),
      className: "text-muted-foreground",
    });
  }

  return items;
}

export function formatDiffReviewPrompt(comments: readonly DiffReviewComment[]): string {
  if (comments.length === 0) return "";
  const lines = comments.map((item) => {
    const snippet = item.lineText.trim();
    return snippet
      ? `- ${item.file}:${item.lineNumber} (\`${snippet}\`): ${item.note}`
      : `- ${item.file}:${item.lineNumber}: ${item.note}`;
  });
  return `Please address these inline diff review comments:\n${lines.join("\n")}`;
}
