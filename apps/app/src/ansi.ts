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

function stripOscSequences(input: string): string {
  const chunks: string[] = [];
  let chunkStart = 0;
  let i = 0;
  while (i < input.length) {
    if (input.charCodeAt(i) === CHAR_ESC && input[i + 1] === "]") {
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

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isCsiParamChar(code: number): boolean {
  return (code >= 48 && code <= 57) || code === 59 || code === 63;
}

export function parseAnsiLines(rawInput: string): readonly AnsiLine[] {
  const normalized = normalizeCarriageReturns(stripOscSequences(rawInput));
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
      if (line.charCodeAt(i) === CHAR_ESC && line[i + 1] === "[") {
        let j = i + 2;
        while (j < line.length && isCsiParamChar(line.charCodeAt(j))) {
          j += 1;
        }
        if (j < line.length && isAsciiLetter(line.charCodeAt(j))) {
          if (i > chunkStart) {
            segments.push({
              id: `${lineNumber}:${chunkStart}`,
              text: line.slice(chunkStart, i),
              className: styleClassName(style),
            });
          }
          if (line[j] === "m") {
            applySgrCodes(style, line.slice(i + 2, j));
          }
          i = j + 1;
          chunkStart = i;
          continue;
        }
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
  /^(?:export|unset)\s+(?:PATH|CLAUDE_CONFIG_DIR|CODEX_HOME|AGY_ACCOUNT|VIBEMUX_[A-Z0-9_]+|TERM|COLORTERM|LANG|LC_ALL|PS1|PROMPT_COMMAND)=?/i,
  /^(?:source|\.)\s+\S*(?:zshrc|bashrc|bash_profile|profile|zprofile)/i,
  /^stty\s+/i,
  /^\[Process completed\]$/i,
];

function linePlainText(line: AnsiLine): string {
  let out = "";
  for (const segment of line.segments) {
    out += segment.text;
  }
  return out;
}

function isNoisyShellLine(plain: string): boolean {
  const trimmed = plain.trim();
  if (!trimmed) return false;
  if (/^[%$#>❯➜λ]+$/.test(trimmed)) return true;
  return SHELL_NOISE_PATTERNS.some((pattern) => pattern.test(trimmed));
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

  if (filtered.length > 0) return filtered;
  const nonEmpty = lines.filter((line) => linePlainText(line).trim().length > 0);
  return nonEmpty.length > 0 ? nonEmpty : lines;
}
