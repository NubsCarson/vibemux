// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"

export interface AnsiSegment {
  readonly id: string;
  readonly text: string;
  readonly className: string;
}

export interface AnsiLine {
  readonly number: number;
  readonly segments: readonly AnsiSegment[];
}

interface SgrStyle {
  fg: string;
  bg: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
}

const CHAR_ESC = 27;
const CHAR_BEL = 7;
const CHAR_BS = 8;

function emptyStyle(): SgrStyle {
  return { fg: "", bg: "", bold: false, dim: false, italic: false, underline: false };
}

function styleClassName(style: SgrStyle): string {
  const parts: string[] = [];
  if (style.fg) parts.push(style.fg);
  if (style.bg) parts.push(style.bg);
  if (style.bold) parts.push("font-semibold");
  if (style.dim) parts.push("opacity-70");
  if (style.italic) parts.push("italic");
  if (style.underline) parts.push("underline");
  return parts.join(" ");
}

function fgClassForCode(code: number): string {
  switch (code) {
    case 30:
    case 90:
      return "text-muted-foreground";
    case 31:
    case 91:
      return "text-destructive";
    case 32:
    case 92:
      return "text-ok";
    case 33:
    case 93:
      return "text-warn";
    case 34:
    case 94:
    case 36:
    case 96:
      return "text-info";
    case 35:
    case 95:
      return "text-primary";
    case 37:
    case 97:
      return "text-foreground";
    default:
      return "";
  }
}

function bgClassForCode(code: number): string {
  switch (code) {
    case 40:
    case 100:
    case 47:
    case 107:
      return "bg-secondary";
    case 41:
    case 101:
      return "bg-destructive/15";
    case 42:
    case 102:
      return "bg-ok/15";
    case 43:
    case 103:
      return "bg-warn/15";
    case 44:
    case 104:
    case 46:
    case 106:
      return "bg-info/15";
    case 45:
    case 105:
      return "bg-primary/15";
    default:
      return "";
  }
}

function applySgrCodes(style: SgrStyle, rawParams: string): void {
  const tokens = rawParams.length === 0 ? [0] : rawParams.split(";").map((part) => Number(part || "0"));
  for (let i = 0; i < tokens.length; i += 1) {
    const code = tokens[i] ?? 0;
    if (code === 0) {
      style.fg = "";
      style.bg = "";
      style.bold = false;
      style.dim = false;
      style.italic = false;
      style.underline = false;
    } else if (code === 1) {
      style.bold = true;
    } else if (code === 2) {
      style.dim = true;
    } else if (code === 3) {
      style.italic = true;
    } else if (code === 4) {
      style.underline = true;
    } else if (code === 22) {
      style.bold = false;
      style.dim = false;
    } else if (code === 23) {
      style.italic = false;
    } else if (code === 24) {
      style.underline = false;
    } else if (code === 39) {
      style.fg = "";
    } else if (code === 49) {
      style.bg = "";
    } else if (code === 38 || code === 48) {
      const mode = tokens[i + 1];
      if (mode === 5) {
        if (code === 38) style.fg = "text-info";
        else style.bg = "bg-secondary";
        i += 2;
      } else if (mode === 2) {
        if (code === 38) style.fg = "text-primary";
        else style.bg = "bg-secondary";
        i += 4;
      }
    } else {
      const fg = fgClassForCode(code);
      if (fg) {
        style.fg = fg;
      } else {
        const bg = bgClassForCode(code);
        if (bg) style.bg = bg;
      }
    }
  }
}

function isStringIntroducer(ch: string | undefined): boolean {
  return ch === "P" || ch === "_" || ch === "^" || ch === "X";
}

function stripControlStringSequences(input: string): string {
  const chunks: string[] = [];
  let chunkStart = 0;
  let i = 0;
  while (i < input.length) {
    if (input.charCodeAt(i) === CHAR_ESC) {
      const intro = input[i + 1];
      if (intro === "]") {
        if (i > chunkStart) chunks.push(input.slice(chunkStart, i));
        i += 2;
        while (i < input.length) {
          const code = input.charCodeAt(i);
          if (code === CHAR_BEL) {
            i += 1;
            break;
          }
          if (code === CHAR_ESC && input[i + 1] === "\\") {
            i += 2;
            break;
          }
          i += 1;
        }
        chunkStart = i;
        continue;
      }
      if (isStringIntroducer(intro)) {
        if (i > chunkStart) chunks.push(input.slice(chunkStart, i));
        i += 2;
        while (i < input.length) {
          if (input.charCodeAt(i) === CHAR_ESC && input[i + 1] === "\\") {
            i += 2;
            break;
          }
          i += 1;
        }
        chunkStart = i;
        continue;
      }
    }
    i += 1;
  }
  if (chunkStart === 0) return input;
  if (chunkStart < input.length) chunks.push(input.slice(chunkStart));
  return chunks.join("");
}

function normalizeCarriageReturns(input: string): string {
  return input
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => {
      const lastCr = line.lastIndexOf("\r");
      return lastCr >= 0 ? line.slice(lastCr + 1) : line;
    })
    .join("\n");
}

function isCsiParamByte(code: number): boolean {
  return code >= 0x30 && code <= 0x3f;
}

function isCsiIntermediateByte(code: number): boolean {
  return code >= 0x20 && code <= 0x2f;
}

function isCsiFinalByte(code: number): boolean {
  return code >= 0x40 && code <= 0x7e;
}

function isCharsetIntroducer(ch: string | undefined): boolean {
  return ch === "(" || ch === ")" || ch === "*" || ch === "+";
}

export function parseAnsiLines(rawInput: string): readonly AnsiLine[] {
  const normalized = normalizeCarriageReturns(stripControlStringSequences(rawInput));
  const cleaned = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized;
  if (cleaned.length === 0) return [];
  const rawLines = cleaned.split("\n");
  const style = emptyStyle();
  const lines: AnsiLine[] = [];

  for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx += 1) {
    const line = rawLines[lineIdx] ?? "";
    const lineNumber = lineIdx + 1;
    const segments: AnsiSegment[] = [];
    let chunkStart = 0;
    let i = 0;

    while (i < line.length) {
      const charCode = line.charCodeAt(i);
      if (charCode === CHAR_BEL || charCode === CHAR_BS) {
        if (i > chunkStart) {
          segments.push({
            id: `${lineNumber}:${chunkStart}`,
            text: line.slice(chunkStart, i),
            className: styleClassName(style),
          });
        }
        i += 1;
        chunkStart = i;
        continue;
      }
      if (charCode === CHAR_ESC) {
        if (i > chunkStart) {
          segments.push({
            id: `${lineNumber}:${chunkStart}`,
            text: line.slice(chunkStart, i),
            className: styleClassName(style),
          });
        }
        const nextChar = line[i + 1];
        if (nextChar === "[") {
          let j = i + 2;
          const paramStart = j;
          while (j < line.length && isCsiParamByte(line.charCodeAt(j))) {
            j += 1;
          }
          const paramEnd = j;
          while (j < line.length && isCsiIntermediateByte(line.charCodeAt(j))) {
            j += 1;
          }
          if (j < line.length && isCsiFinalByte(line.charCodeAt(j))) {
            if (line[j] === "m" && paramEnd === j) {
              applySgrCodes(style, line.slice(paramStart, paramEnd));
            }
            i = j + 1;
          } else {
            i = line.length;
          }
        } else if (isCharsetIntroducer(nextChar)) {
          i = Math.min(i + 3, line.length);
        } else {
          i = Math.min(i + 2, line.length);
        }
        chunkStart = i;
        continue;
      }
      i += 1;
    }

    if (chunkStart < line.length) {
      segments.push({
        id: `${lineNumber}:${chunkStart}`,
        text: line.slice(chunkStart),
        className: styleClassName(style),
      });
    }

    lines.push({ number: lineNumber, segments });
  }

  return lines;
}

const SHELL_NOISE_PATTERNS: readonly RegExp[] = [
  /^Last login:\s/i,
  /^Restored session:\s/i,
  /^The default interactive shell is now\s/i,
  /^To update your account to use zsh/i,
  /^For more details, please visit https:\/\/support\.apple\.com/i,
  /^\[oh-my-zsh\]\s/i,
  /^(?:Updating Oh My Zsh|You can do that by running [`'"]?omz update[`'"]?)/i,
  /^zsh compinit:/i,
  /^(?:export|unset)\s+(?:PATH|CLAUDE_CONFIG_DIR|CODEX_HOME|AGY_ACCOUNT|VIBEMUX_[A-Z0-9_]+|TERM|COLORTERM|LANG|LC_ALL|PS1|PS2|PROMPT|RPROMPT|PROMPT_COMMAND)=?/i,
  /^(?:source|\.)\s+\S*(?:zshrc|bashrc|bash_profile|profile|zprofile)/i,
  /^stty\s+/i,
  /^(?:bindkey|setopt)\s+/i,
  /^\[Process completed\]$/i,
  /^(?:clear\s*[;&|]+\s*)?(?:stty\s+-?echo\s*[;&|]+\s*)+/i,
  /^(?:printf|echo)\s+.*(?:\\033|\\x1b|\\e|\\u001b|\^\[\]|7501;)/i,
  /^(?:(?:\^\[)?\[\??\d+(?:;\d+)*[a-zA-Z~])+(?:\s*(?:\^\[)?\[\??\d+(?:;\d+)*[a-zA-Z~])*$/,
  /^(?:(?:\^\[)?\]7501;|\\033\]7501;|\\x1b\]7501;|\\e\]7501;)/i,
  /^[─━═-]{16,}$/,
];

const LEADING_SHELL_PROMPT_RE = /^[\w.-]+@[\w.-]+[^%$#❯➜]*[%$#❯➜]\s+/;
const POWERLINE_BARE_PROMPT_RE = /^[\w.-]+@[\w.-]+\s+.*[\uE0A0-\uE0D4][^A-Za-z0-9]*$/;

function linePlainText(line: AnsiLine): string {
  let out = "";
  for (const segment of line.segments) {
    out += segment.text;
  }
  return out;
}

function isBareShellPrompt(trimmed: string): boolean {
  if (/^[%$#>❯➜λ]+$/.test(trimmed)) return true;
  if (
    trimmed.length <= 120 &&
    (trimmed.endsWith(" %") ||
      trimmed.endsWith(" $") ||
      trimmed.endsWith(" #") ||
      trimmed.endsWith(" ❯") ||
      trimmed.endsWith(" ➜") ||
      trimmed.endsWith(" λ")) &&
    (trimmed.includes("@") || trimmed.startsWith("~") || trimmed.startsWith("➜") || trimmed.startsWith("["))
  ) {
    return true;
  }
  if (trimmed.length <= 180 && POWERLINE_BARE_PROMPT_RE.test(trimmed)) {
    return true;
  }
  return false;
}

function isNoisyShellLine(plain: string): boolean {
  const trimmed = plain.trim();
  if (!trimmed) return false;
  if (isBareShellPrompt(trimmed)) return true;
  if (SHELL_NOISE_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  const withoutPrompt = trimmed.replace(LEADING_SHELL_PROMPT_RE, "");
  if (withoutPrompt !== trimmed && SHELL_NOISE_PATTERNS.some((pattern) => pattern.test(withoutPrompt))) {
    return true;
  }
  return false;
}

export function filterCleanAnsiLines(lines: readonly AnsiLine[]): readonly AnsiLine[] {
  if (lines.length === 0) return lines;
  const filtered: AnsiLine[] = [];
  let prevBlank = true;

  for (const line of lines) {
    const plain = linePlainText(line);
    const trimmed = plain.trim();
    if (trimmed.length === 0) {
      if (!prevBlank) {
        filtered.push(line);
        prevBlank = true;
      }
      continue;
    }
    if (isNoisyShellLine(plain)) continue;
    filtered.push(line);
    prevBlank = false;
  }

  while (filtered.length > 0) {
    const tail = filtered[filtered.length - 1];
    if (!tail || linePlainText(tail).trim().length > 0) break;
    filtered.pop();
  }

  return filtered;
}

export type CleanCardKind = "tool" | "edit" | "test" | "command";

export type CleanCardStatus = "ok" | "warn" | "destructive" | "info";

export type CleanOutputBlock =
  | {
      readonly kind: "text";
      readonly id: string;
      readonly lines: readonly AnsiLine[];
    }
  | {
      readonly kind: "card";
      readonly id: string;
      readonly cardKind: CleanCardKind;
      readonly title: string;
      readonly subtitle: string;
      readonly status: CleanCardStatus;
      readonly lines: readonly AnsiLine[];
    };

const TOOL_HEADER_RE =
  /^(?:[●⏺▸▹▶•◆]\s*)?(Read|Edit|MultiEdit|Write|Update|Patch|Bash|Search|Grep|Glob|WebFetch|WebSearch|Task|Agent|Tool|MCP|NotebookEdit)\s*(?:\(|:|\s+\S)/i;
const GENERIC_TOOL_RE = /^(?:Calling tool|Running tool|\[tool\])\s*[:(]?\s*(.+)$/i;
const EDIT_TOOL_NAME_RE = /^(?:Edit|MultiEdit|Write|Update|Patch|NotebookEdit)$/i;
const FILE_EDIT_HEADER_RE =
  /^(?:diff --git\s+.+|\*\*\*\s+(?:Update|Add|Delete)\s+File:\s*.+|(?:Edited|Modified|Created|Updated|Deleted)\s+(?:\S+\/\S+|\S+\.[a-zA-Z0-9]+))$/;
const TEST_HEADER_RE =
  /^(?:RUN\s+v\d|Test Files\s+|Tests\s+\d|(?:PASS|FAIL)\s+\S|(?:✓|✗|×)\s+\S|Test Suite\s+|running\s+\d+\s+tests?\b|test result:\s+)/;
const TEST_CONTINUATION_RE =
  /^(?:RUN\s+v\d|Test Files\s+|Tests\s+|Start at\s+|Duration\s+|Transform\s+|(?:PASS|FAIL)\s+|(?:✓|✗|×)\s+|test\s+\S+\s+\.\.\.|test result:\s+|Executed\s+\d+|AssertionError|Expected|Received|❯\s+|\s{2,}\S|\t)/;
const COMMAND_HEADER_RE = /^(?:(?:\$|❯)\s+\S|(?:Command|Running):\s+\S)/;
const TREE_OR_INDENT_RE = /^(?:[⎿└├│]|\s{2,}\S|\t)/;
const DIFF_BODY_RE = /^(?:diff --git\s+|index\s+[0-9a-f]|---\s+|\+\+\+\s+|@@\s+|[+-]|\\ No newline|[⎿└├│]|\s{2,}\S|\t)/;
const CODE_FENCE_RE = /^```([a-zA-Z0-9_-]*)\s*$/;

function stripLeadingMarker(text: string): string {
  return text.replace(/^[●⏺▸▹▶•◆]\s*/, "").trim();
}

function classifyCardStart(trimmed: string): {
  readonly cardKind: CleanCardKind;
  readonly title: string;
} | null {
  if (CODE_FENCE_RE.test(trimmed)) {
    const lang = trimmed.slice(3).trim();
    return {
      cardKind: "command",
      title: lang ? `Code (${lang})` : "Code Block",
    };
  }
  if (FILE_EDIT_HEADER_RE.test(trimmed)) {
    const gitMatch = /^diff --git\s+a\/(\S+)\s+b\/(\S+)/.exec(trimmed);
    const title = gitMatch ? `Diff ${gitMatch[2]}` : trimmed;
    return { cardKind: "edit", title };
  }
  const toolMatch = TOOL_HEADER_RE.exec(trimmed);
  if (toolMatch) {
    const toolName = toolMatch[1] ?? "Tool";
    const cardKind: CleanCardKind = EDIT_TOOL_NAME_RE.test(toolName) ? "edit" : "tool";
    return { cardKind, title: stripLeadingMarker(trimmed) };
  }
  const genericTool = GENERIC_TOOL_RE.exec(trimmed);
  if (genericTool) {
    return { cardKind: "tool", title: stripLeadingMarker(trimmed) };
  }
  if (TEST_HEADER_RE.test(trimmed)) {
    return { cardKind: "test", title: trimmed };
  }
  if (COMMAND_HEADER_RE.test(trimmed)) {
    return { cardKind: "command", title: trimmed };
  }
  return null;
}

function summarizeCard(
  cardKind: CleanCardKind,
  lines: readonly AnsiLine[],
): { readonly subtitle: string; readonly status: CleanCardStatus } {
  const plainLines = lines.map((line) => linePlainText(line).trim());
  if (cardKind === "edit") {
    let additions = 0;
    let deletions = 0;
    for (const text of plainLines) {
      if (text.startsWith("+") && !text.startsWith("+++")) additions += 1;
      else if (text.startsWith("-") && !text.startsWith("---")) deletions += 1;
    }
    const diffPart = additions > 0 || deletions > 0 ? `+${additions} -${deletions} · ` : "";
    return {
      subtitle: `${diffPart}${lines.length} ${lines.length === 1 ? "line" : "lines"}`,
      status: "info",
    };
  }
  if (cardKind === "test") {
    let failed = 0;
    let passed = 0;
    for (const text of plainLines) {
      if (/^(?:FAIL|✗|×)\b/.test(text) || /\b[1-9]\d*\s+failed\b/i.test(text)) failed += 1;
      else if (/^(?:PASS|✓)\b/.test(text) || /\b\d+\s+passed\b/i.test(text)) passed += 1;
    }
    if (failed > 0) {
      return {
        subtitle: `${failed} failed · ${lines.length} lines`,
        status: "destructive",
      };
    }
    if (passed > 0) {
      return {
        subtitle: `${passed} passed · ${lines.length} lines`,
        status: "ok",
      };
    }
    return {
      subtitle: `${lines.length} ${lines.length === 1 ? "line" : "lines"}`,
      status: "info",
    };
  }
  const hasError = plainLines.some((text) => /\b(?:error|failed|exception|exit code [1-9])\b/i.test(text));
  return {
    subtitle: `${lines.length} ${lines.length === 1 ? "line" : "lines"}`,
    status: hasError ? "warn" : cardKind === "tool" ? "ok" : "info",
  };
}

export function groupCleanAnsiBlocks(lines: readonly AnsiLine[]): readonly CleanOutputBlock[] {
  if (lines.length === 0) return [];
  const blocks: CleanOutputBlock[] = [];
  let textBuffer: AnsiLine[] = [];

  function flushText(): void {
    if (textBuffer.length === 0) return;
    const first = textBuffer[0];
    blocks.push({
      kind: "text",
      id: `text:${first?.number ?? blocks.length}`,
      lines: textBuffer,
    });
    textBuffer = [];
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) {
      i += 1;
      continue;
    }
    const plain = linePlainText(line);
    const trimmed = plain.trim();
    const cardStart = trimmed.length > 0 ? classifyCardStart(trimmed) : null;

    if (!cardStart) {
      textBuffer.push(line);
      i += 1;
      continue;
    }

    flushText();
    const cardLines: AnsiLine[] = [line];

    if (CODE_FENCE_RE.test(trimmed)) {
      i += 1;
      while (i < lines.length) {
        const next = lines[i];
        if (!next) break;
        cardLines.push(next);
        i += 1;
        if (CODE_FENCE_RE.test(linePlainText(next).trim())) break;
      }
    } else if (cardStart.cardKind === "edit") {
      i += 1;
      while (i < lines.length) {
        const next = lines[i];
        if (!next) break;
        const nextPlain = linePlainText(next);
        const nextTrimmed = nextPlain.trim();
        if (nextTrimmed.length === 0) break;
        if (
          !nextTrimmed.startsWith("diff --git") &&
          classifyCardStart(nextTrimmed) !== null &&
          !DIFF_BODY_RE.test(nextPlain)
        ) {
          break;
        }
        if (!DIFF_BODY_RE.test(nextPlain)) break;
        cardLines.push(next);
        i += 1;
      }
    } else if (cardStart.cardKind === "test") {
      i += 1;
      while (i < lines.length) {
        const next = lines[i];
        if (!next) break;
        const nextPlain = linePlainText(next);
        const nextTrimmed = nextPlain.trim();
        if (nextTrimmed.length === 0) {
          const afterBlank = lines[i + 1];
          if (afterBlank && TEST_CONTINUATION_RE.test(linePlainText(afterBlank))) {
            cardLines.push(next);
            i += 1;
            continue;
          }
          break;
        }
        if (!TEST_CONTINUATION_RE.test(nextPlain)) break;
        cardLines.push(next);
        i += 1;
      }
    } else {
      i += 1;
      while (i < lines.length) {
        const next = lines[i];
        if (!next) break;
        const nextPlain = linePlainText(next);
        const nextTrimmed = nextPlain.trim();
        if (nextTrimmed.length === 0) break;
        if (classifyCardStart(nextTrimmed) !== null) break;
        if (cardStart.cardKind === "tool" && !TREE_OR_INDENT_RE.test(nextPlain)) break;
        cardLines.push(next);
        i += 1;
      }
    }

    const summary = summarizeCard(cardStart.cardKind, cardLines);
    blocks.push({
      kind: "card",
      id: `card:${line.number}:${cardStart.cardKind}`,
      cardKind: cardStart.cardKind,
      title: cardStart.title,
      subtitle: summary.subtitle,
      status: summary.status,
      lines: cardLines,
    });
  }

  flushText();
  return blocks;
}
