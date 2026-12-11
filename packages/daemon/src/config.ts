// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { scrubSecrets, validUndoCloseGraceSec } from "@vibemux/core";
import { DaemonError, parseCoordinatorBrain, type CoordinatorBrain } from "./types.vibe";
import { assertRealpathContained } from "./worktrees.ts";

export type VibemuxTerminalMode = "clean" | "raw" | "terminal";
export type VibemuxHookEvent = "osc.blocked" | "bridge.pending" | "session.done";

export interface VibemuxVoiceConfig {
  readonly defaultVoiceId?: string;
  readonly defaultTtsModel?: string;
  readonly defaultSttModel?: string;
  readonly handsFreeDefault?: boolean;
}

export interface VibemuxNotificationsConfig {
  readonly webhookUrl?: string;
  readonly webhookBearer?: string;
  readonly onBlocked: boolean;
  readonly onApproval: boolean;
  readonly onDone: boolean;
}

export interface VibemuxTerminalConfig {
  readonly defaultMode: VibemuxTerminalMode;
  readonly fontSize?: number;
  readonly undoCloseGraceSec?: number;
}

export interface VibemuxHookConfig {
  readonly event: VibemuxHookEvent;
  readonly webhookUrl?: string;
  readonly messageTemplate?: string;
}

export interface VibemuxCoordinatorConfig {
  readonly brain: CoordinatorBrain;
}

export interface VibemuxConfig {
  readonly coordinator: VibemuxCoordinatorConfig;
  readonly voice: VibemuxVoiceConfig;
  readonly notifications: VibemuxNotificationsConfig;
  readonly terminal: VibemuxTerminalConfig;
  readonly keybindings: Readonly<Record<string, string>>;
  readonly hooks: readonly VibemuxHookConfig[];
}

export interface VibemuxConfigResponse {
  readonly ok: true;
  readonly config: VibemuxConfig;
  readonly configJsonPath: string;
  readonly initLuaPath: string;
  readonly initLuaPresent: boolean;
  readonly initLuaRaw?: string;
}

export interface NotificationWebhookEvent {
  readonly event: VibemuxHookEvent;
  readonly title: string;
  readonly message: string;
  readonly sessionId?: string;
  readonly projectId?: string;
  readonly taskId?: string;
  readonly nodeId?: string;
  readonly ts?: number;
}

export interface NotificationDeliveryResult {
  readonly url: string;
  readonly ok: boolean;
  readonly status?: number;
  readonly error?: string;
}

export interface VibemuxConfigPatch {
  readonly coordinator?: {
    readonly brain?: CoordinatorBrain;
  };
  readonly voice?: {
    readonly defaultVoiceId?: string | null;
    readonly defaultTtsModel?: string | null;
    readonly defaultSttModel?: string | null;
    readonly handsFreeDefault?: boolean | null;
  };
  readonly notifications?: {
    readonly webhookUrl?: string | null;
    readonly webhookBearer?: string | null;
    readonly onBlocked?: boolean;
    readonly onApproval?: boolean;
    readonly onDone?: boolean;
  };
  readonly terminal?: {
    readonly defaultMode?: VibemuxTerminalMode;
    readonly fontSize?: number | null;
    readonly undoCloseGraceSec?: number | null;
  };
  readonly keybindings?: Readonly<Record<string, string | null>>;
  readonly hooks?: readonly VibemuxHookConfig[];
}

export const REDACTED_BEARER = "***";

const MAX_CONFIG_FILE_BYTES = 128 * 1024;
const MAX_LUA_DEPTH = 16;
const MAX_LUA_NODES = 1024;
const MAX_KEYBINDINGS = 64;
const MAX_HOOKS = 32;
const WEBHOOK_TIMEOUT_MS = 5_000;

export const DEFAULT_VIBEMUX_CONFIG: VibemuxConfig = {
  coordinator: {
    brain: "auto",
  },
  voice: {},
  notifications: {
    onBlocked: true,
    onApproval: true,
    onDone: false,
  },
  terminal: {
    defaultMode: "clean",
    fontSize: 13,
    undoCloseGraceSec: 60,
  },
  keybindings: {
    splitVertical: "cmd+\\",
    splitHorizontal: "cmd+shift+\\",
  },
  hooks: [],
};

export const DEFAULT_INIT_LUA_TEMPLATE = [
  "vibemux.setup {",
  "  coordinator = {",
  '    brain = "auto",',
  "  },",
  "  voice = {",
  '    defaultVoiceId = "af_heart",',
  '    defaultTtsModel = "paradee-8m",',
  '    defaultSttModel = "phonon-2",',
  "    handsFreeDefault = false,",
  "  },",
  "  notifications = {",
  "    onBlocked = true,",
  "    onApproval = true,",
  "    onDone = false,",
  "  },",
  "  terminal = {",
  '    defaultMode = "clean",',
  "    fontSize = 13,",
  "  },",
  "  keybindings = {",
  '    splitVertical = "cmd+\\\\",',
  '    splitHorizontal = "cmd+shift+\\\\",',
  "  },",
  "  hooks = {},",
  "}",
  "",
].join("\n");

type LuaValue = string | number | boolean | null | readonly LuaValue[] | { readonly [key: string]: LuaValue };

type LuaTokenKind =
  | "ident"
  | "string"
  | "number"
  | "lbrace"
  | "rbrace"
  | "lparen"
  | "rparen"
  | "lbracket"
  | "rbracket"
  | "eq"
  | "comma"
  | "semi"
  | "dot"
  | "eof";

interface LuaToken {
  readonly kind: LuaTokenKind;
  readonly value: string;
  readonly pos: number;
}

const DISALLOWED_LUA_IDENTIFIERS = new Set([
  "function",
  "os",
  "io",
  "load",
  "loadstring",
  "loadfile",
  "dofile",
  "require",
  "debug",
  "package",
  "setfenv",
  "getfenv",
  "rawget",
  "rawset",
  "pcall",
  "xpcall",
  "while",
  "for",
  "repeat",
  "goto",
  "if",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || ch === "_";
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function luaError(message: string, pos?: number): DaemonError {
  const suffix = pos !== undefined ? ` at offset ${String(pos)}` : "";
  return new DaemonError({
    status: 400,
    code: "INVALID_INIT_LUA",
    message: `Invalid init.lua: ${message}${suffix}`,
  });
}

function readLuaLongBracket(source: string, start: number): { readonly content: string; readonly end: number } | undefined {
  if (source[start] !== "[") return undefined;
  let eqCount = 0;
  let idx = start + 1;
  while (idx < source.length && source[idx] === "=") {
    eqCount += 1;
    idx += 1;
  }
  if (source[idx] !== "[") return undefined;
  idx += 1;
  if (source[idx] === "\r" && source[idx + 1] === "\n") {
    idx += 2;
  } else if (source[idx] === "\n") {
    idx += 1;
  }
  const closer = `]${"=".repeat(eqCount)}]`;
  const closeIdx = source.indexOf(closer, idx);
  if (closeIdx < 0) {
    throw luaError("unterminated long bracket string or comment", start);
  }
  return { content: source.slice(idx, closeIdx), end: closeIdx + closer.length };
}

function tokenizeLua(source: string): readonly LuaToken[] {
  if (Buffer.byteLength(source, "utf8") > MAX_CONFIG_FILE_BYTES) {
    throw luaError(`exceeds maximum size of ${String(MAX_CONFIG_FILE_BYTES)} bytes`);
  }
  const tokens: LuaToken[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i] ?? "";
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "-" && source[i + 1] === "-") {
      i += 2;
      const longComment = readLuaLongBracket(source, i);
      if (longComment !== undefined) {
        i = longComment.end;
      } else {
        while (i < source.length && source[i] !== "\n") {
          i += 1;
        }
      }
      continue;
    }
    if (ch === "[" && (source[i + 1] === "[" || source[i + 1] === "=")) {
      const longStr = readLuaLongBracket(source, i);
      if (longStr !== undefined) {
        tokens.push({ kind: "string", value: longStr.content, pos: i });
        i = longStr.end;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i += 1;
      let out = "";
      let closed = false;
      while (i < source.length) {
        const cur = source[i] ?? "";
        if (cur === quote) {
          i += 1;
          closed = true;
          break;
        }
        if (cur === "\n" || cur === "\r") {
          throw luaError("unterminated string literal", start);
        }
        if (cur === "\\") {
          i += 1;
          const esc = source[i] ?? "";
          if (esc === "n") out += "\n";
          else if (esc === "r") out += "\r";
          else if (esc === "t") out += "\t";
          else if (esc === "\\") out += "\\";
          else if (esc === '"') out += '"';
          else if (esc === "'") out += "'";
          else throw luaError(`unsupported escape sequence "\\${esc}"`, i);
          i += 1;
          continue;
        }
        out += cur;
        i += 1;
      }
      if (!closed) {
        throw luaError("unterminated string literal", start);
      }
      tokens.push({ kind: "string", value: out, pos: start });
      continue;
    }
    if (isDigit(ch) || (ch === "-" && i + 1 < source.length && isDigit(source[i + 1] ?? ""))) {
      const start = i;
      if (ch === "-") i += 1;
      while (i < source.length && isDigit(source[i] ?? "")) i += 1;
      if (source[i] === "." && isDigit(source[i + 1] ?? "")) {
        i += 1;
        while (i < source.length && isDigit(source[i] ?? "")) i += 1;
      }
      tokens.push({ kind: "number", value: source.slice(start, i), pos: start });
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < source.length && isIdentPart(source[i] ?? "")) i += 1;
      tokens.push({ kind: "ident", value: source.slice(start, i), pos: start });
      continue;
    }
    const singleMap: Readonly<Record<string, LuaTokenKind | undefined>> = {
      "{": "lbrace",
      "}": "rbrace",
      "(": "lparen",
      ")": "rparen",
      "[": "lbracket",
      "]": "rbracket",
      "=": "eq",
      ",": "comma",
      ";": "semi",
      ".": "dot",
    };
    const mapped = singleMap[ch];
    if (mapped !== undefined) {
      tokens.push({ kind: mapped, value: ch, pos: i });
      i += 1;
      continue;
    }
    throw luaError(`unexpected character "${ch}"`, i);
  }
  tokens.push({ kind: "eof", value: "", pos: source.length });
  return tokens;
}

class SafeLuaParser {
  private readonly tokens: readonly LuaToken[];
  private cursor = 0;
  private nodeCount = 0;

  constructor(tokens: readonly LuaToken[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): LuaToken {
    return this.tokens[this.cursor + offset] ?? this.tokens[this.tokens.length - 1] ?? { kind: "eof", value: "", pos: 0 };
  }

  private consume(): LuaToken {
    const tok = this.peek();
    if (this.cursor < this.tokens.length - 1) {
      this.cursor += 1;
    }
    return tok;
  }

  private bumpNodes(pos: number): void {
    this.nodeCount += 1;
    if (this.nodeCount > MAX_LUA_NODES) {
      throw luaError("table exceeds complexity limit", pos);
    }
  }

  parseRoot(): Record<string, unknown> {
    const first = this.peek();
    if (first.kind === "eof") {
      return {};
    }
    let rootTable: LuaValue;
    if (first.kind === "ident" && first.value === "return") {
      this.consume();
      rootTable = this.parseTable(0);
    } else if (first.kind === "ident" && first.value === "vibemux") {
      this.consume();
      const dot = this.consume();
      if (dot.kind !== "dot") {
        throw luaError('expected "vibemux.setup { ... }"', dot.pos);
      }
      const setupIdent = this.consume();
      if (setupIdent.kind !== "ident" || setupIdent.value !== "setup") {
        throw luaError('only declarative "vibemux.setup { ... }" is allowed', setupIdent.pos);
      }
      if (this.peek().kind === "lparen") {
        this.consume();
        rootTable = this.parseTable(0);
        const closeParen = this.consume();
        if (closeParen.kind !== "rparen") {
          throw luaError('expected closing ")" after vibemux.setup(...)', closeParen.pos);
        }
      } else {
        rootTable = this.parseTable(0);
      }
    } else {
      throw luaError('expected "vibemux.setup { ... }" or "return { ... }"', first.pos);
    }
    if (this.peek().kind === "semi") {
      this.consume();
    }
    const end = this.peek();
    if (end.kind !== "eof") {
      throw luaError(`unexpected trailing token "${end.value}"`, end.pos);
    }
    if (!isPlainRecord(rootTable)) {
      return {};
    }
    return rootTable;
  }

  private parseValue(depth: number): LuaValue {
    if (depth > MAX_LUA_DEPTH) {
      throw luaError("maximum table nesting depth exceeded", this.peek().pos);
    }
    const tok = this.peek();
    this.bumpNodes(tok.pos);
    if (tok.kind === "string") {
      this.consume();
      return tok.value;
    }
    if (tok.kind === "number") {
      this.consume();
      const num = Number(tok.value);
      if (!Number.isFinite(num)) {
        throw luaError(`invalid number "${tok.value}"`, tok.pos);
      }
      return num;
    }
    if (tok.kind === "ident") {
      if (tok.value === "true") {
        this.consume();
        return true;
      }
      if (tok.value === "false") {
        this.consume();
        return false;
      }
      if (tok.value === "nil") {
        this.consume();
        return null;
      }
      if (DISALLOWED_LUA_IDENTIFIERS.has(tok.value)) {
        throw luaError(`executable Lua construct "${tok.value}" is forbidden in declarative init.lua`, tok.pos);
      }
      throw luaError(`unexpected identifier "${tok.value}"; only literal values are allowed`, tok.pos);
    }
    if (tok.kind === "lbrace") {
      return this.parseTable(depth + 1);
    }
    throw luaError(`unexpected token "${tok.value || tok.kind}"`, tok.pos);
  }

  private parseTable(depth: number): LuaValue {
    const open = this.consume();
    if (open.kind !== "lbrace") {
      throw luaError('expected "{" to start table', open.pos);
    }
    this.bumpNodes(open.pos);
    const listItems: LuaValue[] = [];
    const mapEntries: Record<string, LuaValue> = {};
    let hasNamed = false;
    let hasPositional = false;

    while (this.peek().kind !== "rbrace") {
      if (this.peek().kind === "eof") {
        throw luaError('unterminated table (missing "}")', open.pos);
      }
      if (this.peek().kind === "lbracket") {
        this.consume();
        const keyTok = this.consume();
        if (keyTok.kind !== "string") {
          throw luaError("bracket table key must be a string literal", keyTok.pos);
        }
        const closeBracket = this.consume();
        if (closeBracket.kind !== "rbracket") {
          throw luaError('expected "]" after table key', closeBracket.pos);
        }
        const eq = this.consume();
        if (eq.kind !== "eq") {
          throw luaError('expected "=" after table key', eq.pos);
        }
        mapEntries[keyTok.value] = this.parseValue(depth);
        hasNamed = true;
      } else if (this.peek().kind === "ident" && this.peek(1).kind === "eq") {
        const keyTok = this.consume();
        if (DISALLOWED_LUA_IDENTIFIERS.has(keyTok.value)) {
          throw luaError(`forbidden key "${keyTok.value}"`, keyTok.pos);
        }
        this.consume();
        mapEntries[keyTok.value] = this.parseValue(depth);
        hasNamed = true;
      } else {
        listItems.push(this.parseValue(depth));
        hasPositional = true;
      }

      if (hasNamed && hasPositional) {
        throw luaError("cannot mix positional and named keys in one Lua table", this.peek().pos);
      }

      const sep = this.peek();
      if (sep.kind === "comma" || sep.kind === "semi") {
        this.consume();
      } else if (sep.kind !== "rbrace") {
        throw luaError(`expected "," or "}" in table, got "${sep.value || sep.kind}"`, sep.pos);
      }
    }
    this.consume();
    return hasPositional ? listItems : mapEntries;
  }
}

function isBlockedWebhookIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const a = nums[0] ?? 0;
  const b = nums[1] ?? 0;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedWebhookIp(rawHost: string): boolean {
  const cleaned = rawHost.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const ip = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  const ver = isIP(ip);
  if (ver === 4) return isBlockedWebhookIpv4(ip);
  if (ver === 6) {
    if (ip === "::" || ip === "0:0:0:0:0:0:0:0") return true;
    const firstHextet = Number.parseInt(ip.split(":")[0] || "0", 16);
    if ((firstHextet & 0xffc0) === 0xfe80) return true;
    if ((firstHextet & 0xff00) === 0xff00) return true;
    return false;
  }
  return false;
}

export function validateWebhookUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: "Webhook URL must be a valid http:// or https:// URL",
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: `Unsupported webhook URL protocol "${parsed.protocol}"; expected http: or https:`,
    });
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: "Webhook URL must not embed credentials; use notifications.webhookBearer instead",
    });
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (bareHost.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: "Webhook URL requires a valid hostname",
    });
  }
  if (bareHost === "metadata.google.internal" || bareHost.endsWith(".internal")) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: `Blocked internal webhook hostname: ${bareHost}`,
    });
  }
  if (isIP(bareHost) !== 0 && isBlockedWebhookIp(bareHost)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_WEBHOOK_URL",
      message: `Blocked webhook target address: ${bareHost}`,
    });
  }
  return parsed;
}

function readOptionalField(obj: Record<string, unknown>, ...keys: readonly string[]): unknown {
  for (const key of keys) {
    if (Object.hasOwn(obj, key)) return obj[key];
  }
  return undefined;
}

function validateStringField(value: unknown, field: string, maxLen = 256): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `${field} must be a string` });
  }
  if (value.includes("\0") || value.includes("\r") || value.includes("\n")) {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `${field} must not contain control characters` });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLen) {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `${field} exceeds ${String(maxLen)} characters` });
  }
  return trimmed;
}

function validateBoolField(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `${field} must be a boolean` });
  }
  return value;
}

function parseTerminalMode(value: unknown): VibemuxTerminalMode | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "terminal.defaultMode must be a string" });
  }
  const lowered = value.trim().toLowerCase();
  if (lowered === "clean" || lowered === "raw" || lowered === "terminal") {
    return lowered;
  }
  throw new DaemonError({
    status: 400,
    code: "INVALID_CONFIG",
    message: `Unsupported terminal.defaultMode "${value}"; expected clean, raw, or terminal`,
  });
}

function parseHookEvent(value: unknown): VibemuxHookEvent {
  if (value === "osc.blocked" || value === "bridge.pending" || value === "session.done") {
    return value;
  }
  throw new DaemonError({
    status: 400,
    code: "INVALID_CONFIG",
    message: `Unsupported hook event ${JSON.stringify(value)}; expected osc.blocked, bridge.pending, or session.done`,
  });
}

function parseConfigPatchObject(raw: unknown): VibemuxConfigPatch {
  if (!isPlainRecord(raw)) {
    throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "Config payload must be an object" });
  }
  let coordinator: VibemuxConfigPatch["coordinator"];
  const rawCoordinator = raw.coordinator;
  if (rawCoordinator !== undefined) {
    if (!isPlainRecord(rawCoordinator)) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "coordinator config must be an object" });
    }
    const rawBrain = readOptionalField(rawCoordinator, "brain");
    let brain: CoordinatorBrain | undefined;
    if (rawBrain !== undefined && rawBrain !== null) {
      const parsedBrain = parseCoordinatorBrain(rawBrain);
      if (parsedBrain === undefined) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_BRAIN",
          message: `Unsupported coordinator.brain ${JSON.stringify(rawBrain)}; expected auto, claude, or codex`,
        });
      }
      brain = parsedBrain;
    }
    coordinator = {
      ...(brain !== undefined ? { brain } : {}),
    };
  }

  let voice: VibemuxConfigPatch["voice"];
  const rawVoice = raw.voice;
  if (rawVoice !== undefined) {
    if (!isPlainRecord(rawVoice)) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "voice config must be an object" });
    }
    const defaultVoiceId = validateStringField(readOptionalField(rawVoice, "defaultVoiceId", "default_voice_id"), "voice.defaultVoiceId", 128);
    const defaultTtsModel = validateStringField(readOptionalField(rawVoice, "defaultTtsModel", "default_tts_model"), "voice.defaultTtsModel", 128);
    const defaultSttModel = validateStringField(readOptionalField(rawVoice, "defaultSttModel", "default_stt_model"), "voice.defaultSttModel", 128);
    const rawHandsFree = readOptionalField(rawVoice, "handsFreeDefault", "hands_free_default");
    const handsFreeDefault = rawHandsFree === null ? null : validateBoolField(rawHandsFree, "voice.handsFreeDefault");
    voice = {
      ...(defaultVoiceId !== undefined ? { defaultVoiceId } : {}),
      ...(defaultTtsModel !== undefined ? { defaultTtsModel } : {}),
      ...(defaultSttModel !== undefined ? { defaultSttModel } : {}),
      ...(handsFreeDefault !== undefined ? { handsFreeDefault } : {}),
    };
  }

  let notifications: VibemuxConfigPatch["notifications"];
  const rawNotifications = raw.notifications;
  if (rawNotifications !== undefined) {
    if (!isPlainRecord(rawNotifications)) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "notifications config must be an object" });
    }
    const rawUrl = validateStringField(readOptionalField(rawNotifications, "webhookUrl", "webhook_url"), "notifications.webhookUrl", 1024);
    if (typeof rawUrl === "string") {
      validateWebhookUrl(rawUrl);
    }
    const rawBearer = validateStringField(readOptionalField(rawNotifications, "webhookBearer", "webhook_bearer"), "notifications.webhookBearer", 1024);
    const onBlocked = validateBoolField(readOptionalField(rawNotifications, "onBlocked", "on_blocked"), "notifications.onBlocked");
    const onApproval = validateBoolField(readOptionalField(rawNotifications, "onApproval", "on_approval"), "notifications.onApproval");
    const onDone = validateBoolField(readOptionalField(rawNotifications, "onDone", "on_done"), "notifications.onDone");
    notifications = {
      ...(rawUrl !== undefined ? { webhookUrl: rawUrl } : {}),
      ...(rawBearer !== undefined ? { webhookBearer: rawBearer } : {}),
      ...(onBlocked !== undefined ? { onBlocked } : {}),
      ...(onApproval !== undefined ? { onApproval } : {}),
      ...(onDone !== undefined ? { onDone } : {}),
    };
  }

  let terminal: VibemuxConfigPatch["terminal"];
  const rawTerminal = raw.terminal;
  if (rawTerminal !== undefined) {
    if (!isPlainRecord(rawTerminal)) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "terminal config must be an object" });
    }
    const defaultMode = parseTerminalMode(readOptionalField(rawTerminal, "defaultMode", "default_mode"));
    const rawFontSize = readOptionalField(rawTerminal, "fontSize", "font_size");
    let fontSize: number | null | undefined;
    if (rawFontSize === null) {
      fontSize = null;
    } else if (rawFontSize !== undefined) {
      if (typeof rawFontSize !== "number" || !Number.isFinite(rawFontSize)) {
        throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "terminal.fontSize must be a number" });
      }
      fontSize = Math.max(8, Math.min(32, Math.floor(rawFontSize)));
    }
    const rawUndoGrace = readOptionalField(rawTerminal, "undoCloseGraceSec", "undo_close_grace_sec");
    let undoCloseGraceSec: number | null | undefined;
    if (rawUndoGrace === null) {
      undoCloseGraceSec = null;
    } else if (rawUndoGrace !== undefined) {
      if (typeof rawUndoGrace !== "number" || !Number.isFinite(rawUndoGrace)) {
        throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "terminal.undoCloseGraceSec must be a number" });
      }
      const rounded = Math.floor(rawUndoGrace);
      if (!validUndoCloseGraceSec(rounded)) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_CONFIG",
          message: "terminal.undoCloseGraceSec must be between 0 and 300 seconds",
        });
      }
      undoCloseGraceSec = rounded;
    }
    terminal = {
      ...(defaultMode !== undefined ? { defaultMode } : {}),
      ...(fontSize !== undefined ? { fontSize } : {}),
      ...(undoCloseGraceSec !== undefined ? { undoCloseGraceSec } : {}),
    };
  }

  let keybindings: Record<string, string | null> | undefined;
  const rawBindings = raw.keybindings;
  if (rawBindings !== undefined) {
    if (!isPlainRecord(rawBindings)) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "keybindings must be an object" });
    }
    const entries = Object.entries(rawBindings);
    if (entries.length > MAX_KEYBINDINGS) {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `keybindings exceeds ${String(MAX_KEYBINDINGS)} entries` });
    }
    keybindings = {};
    for (const [key, val] of entries) {
      const cleanKey = key.trim();
      if (cleanKey.length === 0 || cleanKey.length > 64) {
        throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "Invalid keybinding name" });
      }
      if (val === null || val === "") {
        keybindings[cleanKey] = null;
      } else if (typeof val === "string" && val.trim().length <= 64 && !/[\r\n\0]/.test(val)) {
        keybindings[cleanKey] = val.trim();
      } else {
        throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `Invalid keybinding value for "${cleanKey}"` });
      }
    }
  }

  let hooks: VibemuxHookConfig[] | undefined;
  const rawHooks = raw.hooks;
  if (rawHooks !== undefined) {
    if (Array.isArray(rawHooks)) {
      if (rawHooks.length > MAX_HOOKS) {
        throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `hooks exceeds ${String(MAX_HOOKS)} entries` });
      }
      hooks = rawHooks.map((entry, idx) => {
        if (!isPlainRecord(entry)) {
          throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: `hooks[${String(idx)}] must be an object` });
        }
        const event = parseHookEvent(entry.event);
        const webhookUrl = validateStringField(readOptionalField(entry, "webhookUrl", "webhook_url"), `hooks[${String(idx)}].webhookUrl`, 1024);
        if (typeof webhookUrl === "string") {
          validateWebhookUrl(webhookUrl);
        }
        const messageTemplate = validateStringField(
          readOptionalField(entry, "messageTemplate", "message_template"),
          `hooks[${String(idx)}].messageTemplate`,
          512,
        );
        return {
          event,
          ...(typeof webhookUrl === "string" ? { webhookUrl } : {}),
          ...(typeof messageTemplate === "string" ? { messageTemplate } : {}),
        };
      });
    } else if (isPlainRecord(rawHooks) && Object.keys(rawHooks).length === 0) {
      hooks = [];
    } else {
      throw new DaemonError({ status: 400, code: "INVALID_CONFIG", message: "hooks must be an array" });
    }
  }

  return {
    ...(coordinator !== undefined ? { coordinator } : {}),
    ...(voice !== undefined ? { voice } : {}),
    ...(notifications !== undefined ? { notifications } : {}),
    ...(terminal !== undefined ? { terminal } : {}),
    ...(keybindings !== undefined ? { keybindings } : {}),
    ...(hooks !== undefined ? { hooks } : {}),
  };
}

export function parseInitLua(source: string): VibemuxConfigPatch {
  const tokens = tokenizeLua(source);
  const parser = new SafeLuaParser(tokens);
  const table = parser.parseRoot();
  return parseConfigPatchObject(table);
}

function applyConfigPatch(base: VibemuxConfig, patch: VibemuxConfigPatch): VibemuxConfig {
  const coordinator: { brain: CoordinatorBrain } = { ...base.coordinator };
  if (patch.coordinator?.brain !== undefined) {
    coordinator.brain = patch.coordinator.brain;
  }

  const voice: {
    defaultVoiceId?: string;
    defaultTtsModel?: string;
    defaultSttModel?: string;
    handsFreeDefault?: boolean;
  } = { ...base.voice };
  if (patch.voice) {
    if (patch.voice.defaultVoiceId === null) delete voice.defaultVoiceId;
    else if (patch.voice.defaultVoiceId !== undefined) voice.defaultVoiceId = patch.voice.defaultVoiceId;
    if (patch.voice.defaultTtsModel === null) delete voice.defaultTtsModel;
    else if (patch.voice.defaultTtsModel !== undefined) voice.defaultTtsModel = patch.voice.defaultTtsModel;
    if (patch.voice.defaultSttModel === null) delete voice.defaultSttModel;
    else if (patch.voice.defaultSttModel !== undefined) voice.defaultSttModel = patch.voice.defaultSttModel;
    if (patch.voice.handsFreeDefault === null) delete voice.handsFreeDefault;
    else if (patch.voice.handsFreeDefault !== undefined) voice.handsFreeDefault = patch.voice.handsFreeDefault;
  }

  const notifications: {
    webhookUrl?: string;
    webhookBearer?: string;
    onBlocked: boolean;
    onApproval: boolean;
    onDone: boolean;
  } = { ...base.notifications };
  if (patch.notifications) {
    if (patch.notifications.webhookUrl === null) delete notifications.webhookUrl;
    else if (patch.notifications.webhookUrl !== undefined) notifications.webhookUrl = patch.notifications.webhookUrl;
    if (patch.notifications.webhookBearer === null) delete notifications.webhookBearer;
    else if (patch.notifications.webhookBearer !== undefined && patch.notifications.webhookBearer !== REDACTED_BEARER) {
      notifications.webhookBearer = patch.notifications.webhookBearer;
    }
    if (patch.notifications.onBlocked !== undefined) notifications.onBlocked = patch.notifications.onBlocked;
    if (patch.notifications.onApproval !== undefined) notifications.onApproval = patch.notifications.onApproval;
    if (patch.notifications.onDone !== undefined) notifications.onDone = patch.notifications.onDone;
  }

  const terminal: {
    defaultMode: VibemuxTerminalMode;
    fontSize?: number;
    undoCloseGraceSec?: number;
  } = { ...base.terminal };
  if (patch.terminal) {
    if (patch.terminal.defaultMode !== undefined) terminal.defaultMode = patch.terminal.defaultMode;
    if (patch.terminal.fontSize === null) delete terminal.fontSize;
    else if (patch.terminal.fontSize !== undefined) terminal.fontSize = patch.terminal.fontSize;
    if (patch.terminal.undoCloseGraceSec === null) terminal.undoCloseGraceSec = 60;
    else if (patch.terminal.undoCloseGraceSec !== undefined) terminal.undoCloseGraceSec = patch.terminal.undoCloseGraceSec;
  }

  const keybindings: Record<string, string> = { ...base.keybindings };
  if (patch.keybindings) {
    for (const [k, v] of Object.entries(patch.keybindings)) {
      if (v === null) delete keybindings[k];
      else keybindings[k] = v;
    }
  }

  const hooks = patch.hooks !== undefined ? [...patch.hooks] : [...base.hooks];

  return { coordinator, voice, notifications, terminal, keybindings, hooks };
}

function readContainedTextFile(dataDir: string, filename: string): string | undefined {
  let canonicalDir: string;
  try {
    canonicalDir = realpathSync(dataDir);
  } catch {
    return undefined;
  }
  const target = assertRealpathContained(join(canonicalDir, filename), [canonicalDir]);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(target);
  } catch {
    return undefined;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return undefined;
  }
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile() || fdStat.size > MAX_CONFIG_FILE_BYTES) {
      return undefined;
    }
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function writeContainedSecureTextFile(dataDir: string, filename: string, content: string): string {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  chmodSync(dataDir, 0o700);
  const canonicalDir = realpathSync(dataDir);
  const target = assertRealpathContained(join(canonicalDir, filename), [canonicalDir]);
  try {
    const existing = lstatSync(target);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new DaemonError({
        status: 403,
        code: "CONFIG_PATH_FORBIDDEN",
        message: `Refusing to write symlink or non-regular file: ${filename}`,
      });
    }
  } catch (error: unknown) {
    if (error instanceof DaemonError) throw error;
  }
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0);
  const fd = openSync(target, flags, 0o600);
  try {
    writeFileSync(fd, content, "utf8");
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
  return realpathSync(target);
}

export function redactVibemuxConfig(config: VibemuxConfig): VibemuxConfig {
  const hasBearer = typeof config.notifications.webhookBearer === "string" && config.notifications.webhookBearer.length > 0;
  return {
    ...config,
    notifications: {
      ...(config.notifications.webhookUrl !== undefined ? { webhookUrl: config.notifications.webhookUrl } : {}),
      ...(hasBearer ? { webhookBearer: REDACTED_BEARER } : {}),
      onBlocked: config.notifications.onBlocked,
      onApproval: config.notifications.onApproval,
      onDone: config.notifications.onDone,
    },
  };
}

function redactInitLuaRaw(raw: string): string {
  return raw.replace(
    /(\b(?:webhookBearer|webhook_bearer)\s*=\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g,
    `$1"${REDACTED_BEARER}"`,
  );
}

function loadRawConfigJsonPatch(dataDir: string): VibemuxConfigPatch {
  const raw = readContainedTextFile(dataDir, "config.json");
  if (raw === undefined || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parseConfigPatchObject(parsed);
  } catch {
    return {};
  }
}

function loadRawInitLua(dataDir: string): { readonly present: boolean; readonly raw?: string; readonly patch: VibemuxConfigPatch } {
  const raw = readContainedTextFile(dataDir, "init.lua");
  if (raw === undefined) {
    return { present: false, patch: {} };
  }
  try {
    return { present: true, raw, patch: parseInitLua(raw) };
  } catch {
    return { present: true, raw, patch: {} };
  }
}

export function loadVibemuxConfig(dataDir: string): VibemuxConfig {
  const lua = loadRawInitLua(dataDir);
  const jsonPatch = loadRawConfigJsonPatch(dataDir);
  return applyConfigPatch(applyConfigPatch(DEFAULT_VIBEMUX_CONFIG, lua.patch), jsonPatch);
}

export function getVibemuxConfigResponse(dataDir: string): VibemuxConfigResponse {
  const canonicalDir = realpathSync(dataDir);
  const configJsonPath = join(canonicalDir, "config.json");
  const initLuaPath = join(canonicalDir, "init.lua");
  const lua = loadRawInitLua(canonicalDir);
  const jsonPatch = loadRawConfigJsonPatch(canonicalDir);
  const merged = applyConfigPatch(applyConfigPatch(DEFAULT_VIBEMUX_CONFIG, lua.patch), jsonPatch);
  return {
    ok: true,
    config: redactVibemuxConfig(merged),
    configJsonPath,
    initLuaPath,
    initLuaPresent: lua.present,
    ...(lua.present && lua.raw !== undefined ? { initLuaRaw: redactInitLuaRaw(lua.raw) } : {}),
  };
}

function mergeJsonPatch(existing: VibemuxConfigPatch, incoming: VibemuxConfigPatch): VibemuxConfigPatch {
  const mergedCoordinator =
    existing.coordinator || incoming.coordinator
      ? {
          ...(existing.coordinator ?? {}),
          ...(incoming.coordinator ?? {}),
        }
      : undefined;

  const mergedVoice =
    existing.voice || incoming.voice
      ? {
          ...(existing.voice ?? {}),
          ...(incoming.voice ?? {}),
        }
      : undefined;

  let mergedNotifications = existing.notifications ? { ...existing.notifications } : undefined;
  if (incoming.notifications) {
    const baseNotif: {
      webhookUrl?: string | null;
      webhookBearer?: string | null;
      onBlocked?: boolean;
      onApproval?: boolean;
      onDone?: boolean;
    } = { ...(existing.notifications ?? {}) };
    if (incoming.notifications.webhookUrl !== undefined) {
      baseNotif.webhookUrl = incoming.notifications.webhookUrl;
    }
    if (incoming.notifications.webhookBearer !== undefined && incoming.notifications.webhookBearer !== REDACTED_BEARER) {
      baseNotif.webhookBearer = incoming.notifications.webhookBearer;
    }
    if (incoming.notifications.onBlocked !== undefined) {
      baseNotif.onBlocked = incoming.notifications.onBlocked;
    }
    if (incoming.notifications.onApproval !== undefined) {
      baseNotif.onApproval = incoming.notifications.onApproval;
    }
    if (incoming.notifications.onDone !== undefined) {
      baseNotif.onDone = incoming.notifications.onDone;
    }
    mergedNotifications = baseNotif;
  }

  const mergedTerminal =
    existing.terminal || incoming.terminal
      ? {
          ...(existing.terminal ?? {}),
          ...(incoming.terminal ?? {}),
        }
      : undefined;

  const mergedKeybindings =
    existing.keybindings || incoming.keybindings
      ? {
          ...(existing.keybindings ?? {}),
          ...(incoming.keybindings ?? {}),
        }
      : undefined;

  const mergedHooks = incoming.hooks !== undefined ? incoming.hooks : existing.hooks;

  return {
    ...(mergedCoordinator !== undefined ? { coordinator: mergedCoordinator } : {}),
    ...(mergedVoice !== undefined ? { voice: mergedVoice } : {}),
    ...(mergedNotifications !== undefined ? { notifications: mergedNotifications } : {}),
    ...(mergedTerminal !== undefined ? { terminal: mergedTerminal } : {}),
    ...(mergedKeybindings !== undefined ? { keybindings: mergedKeybindings } : {}),
    ...(mergedHooks !== undefined ? { hooks: mergedHooks } : {}),
  };
}

export function updateVibemuxConfig(dataDir: string, payload: Record<string, unknown>): VibemuxConfigResponse {
  const hasInitLuaRaw = Object.hasOwn(payload, "initLuaRaw") && payload.initLuaRaw !== undefined;
  let nextInitLuaRaw: string | undefined;
  if (hasInitLuaRaw) {
    if (typeof payload.initLuaRaw !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_INIT_LUA", message: "initLuaRaw must be a string" });
    }
    parseInitLua(payload.initLuaRaw);
    nextInitLuaRaw = payload.initLuaRaw;
  }

  const nestedConfig = isPlainRecord(payload.config) ? payload.config : undefined;
  const hasTopLevelSections =
    Object.hasOwn(payload, "coordinator") ||
    Object.hasOwn(payload, "voice") ||
    Object.hasOwn(payload, "notifications") ||
    Object.hasOwn(payload, "terminal") ||
    Object.hasOwn(payload, "keybindings") ||
    Object.hasOwn(payload, "hooks");

  let incomingPatch: VibemuxConfigPatch | undefined;
  if (nestedConfig !== undefined || hasTopLevelSections) {
    const combinedRaw: Record<string, unknown> = {
      ...(nestedConfig ?? {}),
      ...(Object.hasOwn(payload, "coordinator") ? { coordinator: payload.coordinator } : {}),
      ...(Object.hasOwn(payload, "voice") ? { voice: payload.voice } : {}),
      ...(Object.hasOwn(payload, "notifications") ? { notifications: payload.notifications } : {}),
      ...(Object.hasOwn(payload, "terminal") ? { terminal: payload.terminal } : {}),
      ...(Object.hasOwn(payload, "keybindings") ? { keybindings: payload.keybindings } : {}),
      ...(Object.hasOwn(payload, "hooks") ? { hooks: payload.hooks } : {}),
    };
    incomingPatch = parseConfigPatchObject(combinedRaw);
  }

  if (nextInitLuaRaw !== undefined) {
    writeContainedSecureTextFile(dataDir, "init.lua", nextInitLuaRaw);
  }

  if (incomingPatch !== undefined) {
    const existingJson = loadRawConfigJsonPatch(dataDir);
    const nextJson = mergeJsonPatch(existingJson, incomingPatch);
    writeContainedSecureTextFile(dataDir, "config.json", `${JSON.stringify(nextJson, null, 2)}\n`);
  }

  return getVibemuxConfigResponse(dataDir);
}

export function isNtfyWebhookUrl(parsedUrl: URL): boolean {
  const host = parsedUrl.hostname.toLowerCase();
  const pathLower = parsedUrl.pathname.toLowerCase();
  return host === "ntfy.sh" || host.endsWith(".ntfy.sh") || host.includes("ntfy") || pathLower.includes("/ntfy");
}

function sanitizeHeaderLine(raw: string, fallback: string): string {
  const scrubbed = scrubSecrets(raw);
  let out = "";
  for (let i = 0; i < scrubbed.length && out.length < 128; i += 1) {
    const code = scrubbed.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      out += scrubbed[i];
    }
  }
  const trimmed = out.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function renderMessageTemplate(template: string, event: NotificationWebhookEvent, safeTitle: string, safeMessage: string): string {
  const rendered = template
    .replaceAll("{{event}}", event.event)
    .replaceAll("{{title}}", safeTitle)
    .replaceAll("{{message}}", safeMessage)
    .replaceAll("{{sessionId}}", event.sessionId ?? "")
    .replaceAll("{{projectId}}", event.projectId ?? "")
    .replaceAll("{{taskId}}", event.taskId ?? "")
    .replaceAll("{{nodeId}}", event.nodeId ?? "");
  return scrubSecrets(rendered).slice(0, 1024);
}

function ntfyPriorityForEvent(event: VibemuxHookEvent): string {
  if (event === "bridge.pending") return "urgent";
  if (event === "osc.blocked") return "high";
  return "default";
}

function ntfyTagsForEvent(event: VibemuxHookEvent): string {
  if (event === "bridge.pending") return "lock,bell";
  if (event === "osc.blocked") return "warning,robot";
  return "white_check_mark";
}

export async function dispatchNotificationWebhook(
  config: VibemuxConfig,
  event: NotificationWebhookEvent,
): Promise<readonly NotificationDeliveryResult[]> {
  const targets: { readonly url: string; readonly template?: string }[] = [];
  const primaryUrl = config.notifications.webhookUrl?.trim();
  const primaryEnabled =
    Boolean(primaryUrl) &&
    ((event.event === "osc.blocked" && config.notifications.onBlocked) ||
      (event.event === "bridge.pending" && config.notifications.onApproval) ||
      (event.event === "session.done" && config.notifications.onDone));

  if (primaryEnabled && primaryUrl) {
    targets.push({ url: primaryUrl });
  }

  for (const hook of config.hooks) {
    if (hook.event !== event.event) continue;
    const hookUrl = hook.webhookUrl?.trim() || primaryUrl;
    if (!hookUrl) continue;
    const alreadyPrimary = hookUrl === primaryUrl && primaryEnabled && !hook.messageTemplate;
    if (alreadyPrimary) continue;
    targets.push({
      url: hookUrl,
      ...(hook.messageTemplate !== undefined ? { template: hook.messageTemplate } : {}),
    });
  }

  if (targets.length === 0) return [];

  let primaryOrigin: string | undefined;
  if (primaryUrl) {
    try {
      primaryOrigin = validateWebhookUrl(primaryUrl).origin;
    } catch {
      primaryOrigin = undefined;
    }
  }

  const safeTitle = sanitizeHeaderLine(event.title, `Vibemux ${event.event}`);
  const safeBaseMessage = scrubSecrets(event.message).slice(0, 1024);
  const ts = event.ts ?? Date.now();
  const bearer = config.notifications.webhookBearer?.trim();

  const results: NotificationDeliveryResult[] = [];
  for (const target of targets) {
    let parsed: URL;
    try {
      parsed = validateWebhookUrl(target.url);
    } catch (error: unknown) {
      results.push({
        url: scrubSecrets(target.url),
        ok: false,
        error: scrubSecrets(error instanceof Error ? error.message : String(error)),
      });
      continue;
    }

    const messageText = target.template
      ? renderMessageTemplate(target.template, event, safeTitle, safeBaseMessage)
      : safeBaseMessage;

    const headers: Record<string, string> = {};
    if (bearer && bearer.length > 0 && bearer !== REDACTED_BEARER && primaryOrigin !== undefined && parsed.origin === primaryOrigin) {
      headers.authorization = `Bearer ${bearer}`;
    }

    let body: string;
    if (isNtfyWebhookUrl(parsed)) {
      headers["content-type"] = "text/plain; charset=utf-8";
      headers.Title = safeTitle;
      headers.Priority = ntfyPriorityForEvent(event.event);
      headers.Tags = ntfyTagsForEvent(event.event);
      body = messageText;
    } else {
      headers["content-type"] = "application/json; charset=utf-8";
      body = JSON.stringify({
        service: "vibemux",
        event: event.event,
        title: safeTitle,
        message: messageText,
        ...(event.sessionId !== undefined ? { sessionId: event.sessionId } : {}),
        ...(event.projectId !== undefined ? { projectId: event.projectId } : {}),
        ...(event.taskId !== undefined ? { taskId: event.taskId } : {}),
        ...(event.nodeId !== undefined ? { nodeId: event.nodeId } : {}),
        ts,
      });
    }

    try {
      const response = await fetch(parsed.toString(), {
        method: "POST",
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      results.push({ url: parsed.toString(), ok: response.ok, status: response.status });
    } catch (error: unknown) {
      results.push({
        url: parsed.toString(),
        ok: false,
        error: scrubSecrets(error instanceof Error ? error.message : String(error)),
      });
    }
  }
  return results;
}
