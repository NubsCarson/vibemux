import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  validResumeExecution,
  type ResumeExecutionCheck,
  type ValidResumeExecution,
} from "@vibemux/core";
import { computeOsc7577Mac, verifyOsc7577Mac } from "./resume.egress.ts";

export const OSC7577_MAX_REPORT_BYTES = 16_384;
export const OSC7577_MAX_ARGS = 128;
export const OSC7577_CLOCK_WINDOW_SECONDS = 60;

const OSC7577_PREFIX = "\x1b]7577;";
const KEY_RE = /^[a-z]+$/;
const VALUE_RE = /^[A-Za-z0-9_.,+/=-]*$/;
const POSITIVE_INT_RE = /^[1-9][0-9]*$/;
const MAC_HEX_RE = /^[0-9a-f]{64}$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_ABS_RE = /^\\\\[^\\]+\\[^\\]+/;
const WINDOWS_DRIVE_REL_RE = /^[A-Za-z]:/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

const SUPPORTED_OSC7577_KEYS = new Set<string>(["pid", "time", "mac", "argv", "cwd", "clear", "need"]);
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export interface Osc7577Record {
  readonly pid: number;
  readonly time: number;
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly receivedAt: number;
  readonly safeDisplayCommand: string;
}

export type Osc7577ProcessOutcome =
  | { readonly action: "ignored"; readonly reason: string; readonly pid?: number }
  | { readonly action: "rejected"; readonly reason: string; readonly pid?: number; readonly removedRecords: number }
  | { readonly action: "cleared"; readonly pid: number; readonly removedRecords: number }
  | { readonly action: "stored"; readonly record: Osc7577Record };

export type ResumeTrustMode = "deny" | "allow-dir" | "allow-all";
export type ResumeFlagAction = "keep" | "drop" | "refuse";
export type ResumeFlagValues = "none" | 1 | "optional" | "many";

export interface ResumeFlagRule {
  readonly action: ResumeFlagAction;
  readonly values?: ResumeFlagValues;
}

export interface ResumeProgramRule {
  readonly enabled: boolean;
  readonly names: readonly string[];
  readonly resumeArgs: readonly string[];
  readonly idMatcher: "uuid" | "id";
  readonly flags?: Readonly<Record<string, ResumeFlagRule>>;
  readonly except?: readonly string[];
  readonly dirs?: readonly string[];
}

export interface ResumeTrustPolicy {
  readonly version: 1;
  readonly trustMode: ResumeTrustMode;
  readonly trustedDirs: readonly string[];
  readonly allowElevatedOptIn: boolean;
  readonly defaultsEnabled: boolean;
  readonly rules: Readonly<Record<string, ResumeProgramRule>>;
}

export interface ResumeTrustPolicyPatch {
  readonly trustMode?: ResumeTrustMode;
  readonly trustedDirs?: readonly string[];
  readonly allowElevatedOptIn?: boolean;
  readonly defaultsEnabled?: boolean;
  readonly rules?: Readonly<Record<string, ResumeProgramRule | null>>;
}

export interface ResumeTrustEvaluation {
  readonly trusted: boolean;
  readonly filteredArgv: readonly string[] | null;
  readonly cwd: string | null;
  readonly reason: string;
  readonly ruleName?: string;
  readonly executionPlan?: ValidResumeExecution;
}

export interface EvaluateResumeTrustOptions {
  readonly fallbackCwd?: string | null;
  readonly requireExistingCwd?: boolean;
  readonly isElevated?: boolean;
  readonly homeDir?: string;
}

export interface Osc7577SessionTrackerOptions {
  readonly clockWindowSeconds?: number;
  readonly maxReportBytes?: number;
  readonly maxArgs?: number;
  readonly nowSeconds?: () => number;
  readonly nowMs?: () => number;
}

export interface Osc7577MacVerifier {
  (bodyBeforeColonMac: string, macHex: string): boolean;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x0000 && code <= 0x001f) || code === 0x007f || (code >= 0x0080 && code <= 0x009f)) {
      return true;
    }
  }
  return false;
}

function isAbsoluteReportPath(value: string): boolean {
  if (value.startsWith("/")) {
    if (value.length >= 3 && value[2] === ":" && /[A-Za-z]/.test(value[1] ?? "")) {
      return false;
    }
    return true;
  }
  if (WINDOWS_DRIVE_ABS_RE.test(value)) return true;
  if (WINDOWS_UNC_ABS_RE.test(value)) return true;
  return false;
}

function isValidArgv0(value: string): boolean {
  if (value.length === 0) return false;
  if (isAbsoluteReportPath(value)) return true;
  if (value === "." || value === "..") return false;
  if (value.startsWith("-")) return false;
  if (value.includes("/") || value.includes("\\")) return false;
  if (WINDOWS_DRIVE_REL_RE.test(value)) return false;
  return true;
}

export function decodeOsc7577Base64(raw: string, allowEmpty: boolean): string | null {
  if (raw.length === 0) {
    return allowEmpty ? "" : null;
  }
  if (!B64_RE.test(raw)) return null;
  const hasPadding = raw.includes("=");
  let padded = raw;
  if (hasPadding) {
    if (raw.length % 4 !== 0) return null;
    const firstEq = raw.indexOf("=");
    if (firstEq < raw.length - 2) return null;
    for (let i = firstEq; i < raw.length; i += 1) {
      if (raw[i] !== "=") return null;
    }
  } else {
    const rem = raw.length % 4;
    if (rem === 1) return null;
    if (rem === 2) padded = `${raw}==`;
    else if (rem === 3) padded = `${raw}=`;
  }
  const buf = Buffer.from(padded, "base64");
  if (buf.toString("base64") !== padded) {
    return null;
  }
  let decoded: string;
  try {
    decoded = STRICT_UTF8_DECODER.decode(buf);
  } catch {
    return null;
  }
  if (hasControlChar(decoded)) {
    return null;
  }
  return decoded;
}

function escapeSingleDisplayArg(arg: string): string {
  let escaped = "";
  let needsQuotes = arg.length === 0;
  for (const ch of arg) {
    const cp = ch.codePointAt(0) ?? 0;
    const isBidiOrInvisible =
      (cp >= 0x0000 && cp <= 0x001f) ||
      (cp >= 0x007f && cp <= 0x009f) ||
      cp === 0x061c ||
      (cp >= 0x200b && cp <= 0x200f) ||
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      cp === 0xfeff;
    if (isBidiOrInvisible) {
      escaped += `\\u${cp.toString(16).padStart(4, "0")}`;
      needsQuotes = true;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "\\" || ch === "$" || ch === "`" || /\s|[;&|<>()!*?[\]{}]/.test(ch)) {
      needsQuotes = true;
    }
    if (ch === "'" || ch === "\\") {
      escaped += `\\${ch}`;
    } else {
      escaped += ch;
    }
  }
  return needsQuotes ? `'${escaped}'` : escaped;
}

export function escapeDisplayCommand(argv: readonly string[]): string {
  return argv.map(escapeSingleDisplayArg).join(" ");
}

export function encodeOsc7577Report(input: {
  readonly pid: number;
  readonly time: number;
  readonly argv?: readonly string[];
  readonly cwd?: string;
  readonly clear?: boolean;
  readonly need?: readonly string[];
  readonly token: string;
  readonly terminator?: "st" | "bel";
}): string {
  const parts: string[] = [`pid=${String(Math.floor(input.pid))}`, `time=${String(Math.floor(input.time))}`];
  if (input.clear === true) {
    parts.push("clear=1");
  } else if (input.argv !== undefined) {
    parts.push(`argv=${input.argv.map((a) => Buffer.from(a, "utf8").toString("base64")).join(",")}`);
  }
  if (input.cwd !== undefined) {
    parts.push(`cwd=${Buffer.from(input.cwd, "utf8").toString("base64")}`);
  }
  if (input.need !== undefined && input.need.length > 0) {
    parts.push(`need=${input.need.join(",")}`);
  }
  const bodyBeforeMac = parts.join(":");
  const mac = computeOsc7577Mac(bodyBeforeMac, input.token);
  const st = input.terminator === "bel" ? "\x07" : "\x1b\\";
  return `${OSC7577_PREFIX}${bodyBeforeMac}:mac=${mac}${st}`;
}

function findPartialOsc7577Prefix(text: string, minIndex: number): number {
  const maxCheck = Math.min(OSC7577_PREFIX.length - 1, text.length - minIndex);
  for (let len = maxCheck; len >= 1; len -= 1) {
    const start = text.length - len;
    if (text.endsWith(OSC7577_PREFIX.slice(0, len))) {
      return start;
    }
  }
  return -1;
}

export interface Osc7577ExtractedReport {
  readonly body: string;
  readonly totalBytes: number;
}

export class Osc7577StreamParser {
  private readonly maxReportBytes: number;
  private pendingPrefix = "";
  private inOsc = false;
  private oscBody = "";
  private oscBytes = 0;
  private oscOverflowed = false;
  private oscPendingEsc = false;

  constructor(maxReportBytes = OSC7577_MAX_REPORT_BYTES) {
    this.maxReportBytes = Math.max(2048, Math.floor(maxReportBytes));
  }

  feed(chunk: string): { readonly text: string; readonly reports: readonly Osc7577ExtractedReport[] } {
    if (chunk.length === 0) {
      return { text: "", reports: [] };
    }
    const reports: Osc7577ExtractedReport[] = [];
    let visible = "";
    const data = this.pendingPrefix + chunk;
    this.pendingPrefix = "";
    let cursor = 0;

    while (cursor < data.length) {
      if (!this.inOsc) {
        const start = data.indexOf(OSC7577_PREFIX, cursor);
        if (start < 0) {
          const tailStart = findPartialOsc7577Prefix(data, cursor);
          if (tailStart >= 0) {
            visible += data.slice(cursor, tailStart);
            this.pendingPrefix = data.slice(tailStart);
          } else {
            visible += data.slice(cursor);
          }
          break;
        }
        visible += data.slice(cursor, start);
        this.inOsc = true;
        this.oscBody = "";
        this.oscBytes = OSC7577_PREFIX.length;
        this.oscOverflowed = false;
        this.oscPendingEsc = false;
        cursor = start + OSC7577_PREFIX.length;
        continue;
      }

      if (this.oscPendingEsc) {
        this.oscPendingEsc = false;
        if (data[cursor] === "\\") {
          const totalBytes = this.oscBytes + 2;
          if (!this.oscOverflowed && totalBytes <= this.maxReportBytes) {
            reports.push({ body: this.oscBody, totalBytes });
          }
          this.inOsc = false;
          this.oscBody = "";
          this.oscBytes = 0;
          this.oscOverflowed = false;
          cursor += 1;
          continue;
        }
        if (!this.oscOverflowed) {
          this.oscBytes += 1;
          if (this.oscBytes > this.maxReportBytes) {
            this.oscOverflowed = true;
            this.oscBody = "";
          } else {
            this.oscBody += "\x1b";
          }
        }
      }

      const belIdx = data.indexOf("\x07", cursor);
      const escIdx = data.indexOf("\x1b", cursor);
      let nextSpecial = -1;
      if (belIdx >= 0 && (escIdx < 0 || belIdx < escIdx)) {
        nextSpecial = belIdx;
      } else if (escIdx >= 0) {
        nextSpecial = escIdx;
      }

      if (nextSpecial < 0) {
        const slice = data.slice(cursor);
        if (!this.oscOverflowed) {
          this.oscBytes += Buffer.byteLength(slice, "utf8");
          if (this.oscBytes > this.maxReportBytes) {
            this.oscOverflowed = true;
            this.oscBody = "";
          } else {
            this.oscBody += slice;
          }
        }
        break;
      }

      const segment = data.slice(cursor, nextSpecial);
      if (segment.length > 0 && !this.oscOverflowed) {
        this.oscBytes += Buffer.byteLength(segment, "utf8");
        if (this.oscBytes > this.maxReportBytes) {
          this.oscOverflowed = true;
          this.oscBody = "";
        } else {
          this.oscBody += segment;
        }
      }

      if (data.charCodeAt(nextSpecial) === 0x07) {
        const totalBytes = this.oscBytes + 1;
        if (!this.oscOverflowed && totalBytes <= this.maxReportBytes) {
          reports.push({ body: this.oscBody, totalBytes });
        }
        this.inOsc = false;
        this.oscBody = "";
        this.oscBytes = 0;
        this.oscOverflowed = false;
        cursor = nextSpecial + 1;
        continue;
      }

      if (nextSpecial + 1 < data.length) {
        if (data[nextSpecial + 1] === "\\") {
          const totalBytes = this.oscBytes + 2;
          if (!this.oscOverflowed && totalBytes <= this.maxReportBytes) {
            reports.push({ body: this.oscBody, totalBytes });
          }
          this.inOsc = false;
          this.oscBody = "";
          this.oscBytes = 0;
          this.oscOverflowed = false;
          cursor = nextSpecial + 2;
          continue;
        }
        if (!this.oscOverflowed) {
          this.oscBytes += 1;
          if (this.oscBytes > this.maxReportBytes) {
            this.oscOverflowed = true;
            this.oscBody = "";
          } else {
            this.oscBody += "\x1b";
          }
        }
        cursor = nextSpecial + 1;
      } else {
        this.oscPendingEsc = true;
        cursor = nextSpecial + 1;
      }
    }

    return { text: visible, reports };
  }

  flush(): string {
    const rest = this.pendingPrefix;
    this.pendingPrefix = "";
    this.inOsc = false;
    this.oscBody = "";
    this.oscBytes = 0;
    this.oscOverflowed = false;
    this.oscPendingEsc = false;
    return rest;
  }
}

interface InternalSessionResumeState {
  readonly recordsByPid: Map<number, Osc7577Record>;
  readonly lastTimeByPid: Map<number, number>;
  latestPid: number | null;
}

function parsePositiveSafeInt(raw: string): number | null {
  if (!POSITIVE_INT_RE.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  if (String(num) !== raw) return null;
  return num;
}

export class Osc7577SessionTracker {
  private readonly sessions = new Map<string, InternalSessionResumeState>();
  private readonly clockWindowSeconds: number;
  private readonly maxReportBytes: number;
  private readonly maxArgs: number;
  private readonly nowSeconds: () => number;
  private readonly nowMs: () => number;

  constructor(options: Osc7577SessionTrackerOptions = {}) {
    this.clockWindowSeconds = Math.max(1, Math.floor(options.clockWindowSeconds ?? OSC7577_CLOCK_WINDOW_SECONDS));
    this.maxReportBytes = Math.max(2048, Math.floor(options.maxReportBytes ?? OSC7577_MAX_REPORT_BYTES));
    this.maxArgs = Math.max(64, Math.floor(options.maxArgs ?? OSC7577_MAX_ARGS));
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.nowSeconds = options.nowSeconds ?? (() => Math.floor(this.nowMs() / 1000));
  }

  private getOrCreate(sessionId: string): InternalSessionResumeState {
    let state = this.sessions.get(sessionId);
    if (!state) {
      state = {
        recordsByPid: new Map(),
        lastTimeByPid: new Map(),
        latestPid: null,
      };
      this.sessions.set(sessionId, state);
    }
    return state;
  }

  private removeOwnerRecords(state: InternalSessionResumeState, pid: number | undefined): number {
    if (pid === undefined) return 0;
    const existed = state.recordsByPid.delete(pid);
    if (state.latestPid === pid) {
      let newestPid: number | null = null;
      let newestReceived = -1;
      for (const [candidatePid, rec] of state.recordsByPid) {
        if (rec.receivedAt >= newestReceived) {
          newestReceived = rec.receivedAt;
          newestPid = candidatePid;
        }
      }
      state.latestPid = newestPid;
    }
    return existed ? 1 : 0;
  }

  ingestReport(
    sessionId: string,
    body: string,
    verifyMac: Osc7577MacVerifier | string,
    totalBytes?: number,
  ): Osc7577ProcessOutcome {
    if (body === "?") {
      return { action: "ignored", reason: "reserved_query" };
    }
    const effectiveBytes = totalBytes ?? Buffer.byteLength(body, "utf8") + OSC7577_PREFIX.length + 2;
    if (effectiveBytes > this.maxReportBytes) {
      return { action: "ignored", reason: "oversized_report" };
    }

    const macMarker = ":mac=";
    const macIdx = body.lastIndexOf(macMarker);
    if (macIdx <= 0) {
      return { action: "ignored", reason: "missing_or_misplaced_mac" };
    }
    const bodyBeforeMac = body.slice(0, macIdx);
    const macHex = body.slice(macIdx + macMarker.length);
    if (!MAC_HEX_RE.test(macHex)) {
      return { action: "ignored", reason: "invalid_mac_format" };
    }

    const macValid =
      typeof verifyMac === "string"
        ? verifyOsc7577Mac(bodyBeforeMac, macHex, verifyMac)
        : verifyMac(bodyBeforeMac, macHex);
    if (!macValid) {
      return { action: "ignored", reason: "mac_mismatch" };
    }

    const rawPairs = bodyBeforeMac.split(":");
    const timeValues: string[] = [];
    const pidValues: string[] = [];
    for (const rawPair of rawPairs) {
      const eq = rawPair.indexOf("=");
      if (eq <= 0) continue;
      const k = rawPair.slice(0, eq);
      const v = rawPair.slice(eq + 1);
      if (k === "time") timeValues.push(v);
      else if (k === "pid") pidValues.push(v);
    }

    if (timeValues.length === 0) {
      return { action: "ignored", reason: "missing_time" };
    }
    const parsedTime = parsePositiveSafeInt(timeValues[0] ?? "");
    if (parsedTime === null) {
      return { action: "ignored", reason: "invalid_time" };
    }
    const currentSec = this.nowSeconds();
    if (Math.abs(parsedTime - currentSec) > this.clockWindowSeconds) {
      return { action: "ignored", reason: "time_out_of_window" };
    }

    const state = this.getOrCreate(sessionId);
    const candidatePid = pidValues.length === 1 ? parsePositiveSafeInt(pidValues[0] ?? "") : null;
    if (candidatePid !== null) {
      const lastTime = state.lastTimeByPid.get(candidatePid);
      if (lastTime !== undefined && parsedTime < lastTime) {
        return { action: "ignored", reason: "time_not_monotonic", pid: candidatePid };
      }
    }

    const ownerPidForReject = candidatePid ?? undefined;
    const reject = (reason: string): Osc7577ProcessOutcome => {
      const removedRecords = this.removeOwnerRecords(state, ownerPidForReject);
      return {
        action: "rejected",
        reason,
        ...(ownerPidForReject !== undefined ? { pid: ownerPidForReject } : {}),
        removedRecords,
      };
    };

    const parsedPairs = new Map<string, string>();
    for (const rawPair of rawPairs) {
      const eq = rawPair.indexOf("=");
      if (eq <= 0) {
        return reject("malformed_pair");
      }
      const key = rawPair.slice(0, eq);
      const value = rawPair.slice(eq + 1);
      if (!KEY_RE.test(key) || !VALUE_RE.test(value)) {
        return reject("invalid_pair_syntax");
      }
      if (key === "mac") {
        return reject("duplicate_mac");
      }
      if (parsedPairs.has(key)) {
        return reject(`duplicate_key:${key}`);
      }
      parsedPairs.set(key, value);
    }

    const rawPid = parsedPairs.get("pid");
    if (rawPid === undefined) {
      return reject("missing_pid");
    }
    const pid = parsePositiveSafeInt(rawPid);
    if (pid === null) {
      return reject("invalid_pid");
    }

    const rawNeed = parsedPairs.get("need");
    if (rawNeed !== undefined) {
      if (rawNeed.length === 0) {
        return reject("invalid_need");
      }
      const neededKeys = rawNeed.split(",");
      for (const neededKey of neededKeys) {
        if (!KEY_RE.test(neededKey)) {
          return reject("invalid_need_key");
        }
        if (!SUPPORTED_OSC7577_KEYS.has(neededKey)) {
          return reject(`unsupported_need_key:${neededKey}`);
        }
      }
    }

    const rawArgv = parsedPairs.get("argv");
    const rawClear = parsedPairs.get("clear");
    if ((rawArgv !== undefined && rawClear !== undefined) || (rawArgv === undefined && rawClear === undefined)) {
      return reject("argv_clear_exclusivity");
    }

    let decodedCwd: string | undefined;
    const rawCwd = parsedPairs.get("cwd");
    if (rawCwd !== undefined) {
      const cwd = decodeOsc7577Base64(rawCwd, false);
      if (cwd === null || !isAbsoluteReportPath(cwd)) {
        return reject("invalid_cwd");
      }
      decodedCwd = cwd;
    }

    if (rawClear !== undefined) {
      if (rawClear !== "1") {
        return reject("invalid_clear_value");
      }
      state.lastTimeByPid.set(pid, parsedTime);
      const removedRecords = this.removeOwnerRecords(state, pid);
      return { action: "cleared", pid, removedRecords };
    }

    if (rawArgv === undefined || rawArgv.length === 0) {
      return reject("empty_argv");
    }
    const encodedArgs = rawArgv.split(",");
    if (encodedArgs.length === 0 || encodedArgs.length > this.maxArgs) {
      return reject("argv_count_limit");
    }

    const decodedArgs: string[] = [];
    for (let i = 0; i < encodedArgs.length; i += 1) {
      const decoded = decodeOsc7577Base64(encodedArgs[i] ?? "", i > 0);
      if (decoded === null) {
        return reject("invalid_argv_encoding");
      }
      decodedArgs.push(decoded);
    }

    if (!isValidArgv0(decodedArgs[0] ?? "")) {
      return reject("invalid_argv0");
    }

    const record: Osc7577Record = {
      pid,
      time: parsedTime,
      argv: decodedArgs,
      ...(decodedCwd !== undefined ? { cwd: decodedCwd } : {}),
      receivedAt: this.nowMs(),
      safeDisplayCommand: escapeDisplayCommand(decodedArgs),
    };

    state.recordsByPid.set(pid, record);
    state.lastTimeByPid.set(pid, parsedTime);
    state.latestPid = pid;
    return { action: "stored", record };
  }

  restoreRecord(sessionId: string, record: Osc7577Record): void {
    const state = this.getOrCreate(sessionId);
    const sanitized: Osc7577Record = {
      pid: record.pid,
      time: record.time,
      argv: [...record.argv],
      ...(record.cwd !== undefined ? { cwd: record.cwd } : {}),
      receivedAt: record.receivedAt,
      safeDisplayCommand: escapeDisplayCommand(record.argv),
    };
    state.recordsByPid.set(sanitized.pid, sanitized);
    state.lastTimeByPid.set(sanitized.pid, sanitized.time);
    state.latestPid = sanitized.pid;
  }

  getRecord(sessionId: string): Osc7577Record | null {
    const state = this.sessions.get(sessionId);
    if (!state || state.latestPid === null) return null;
    return state.recordsByPid.get(state.latestPid) ?? null;
  }

  getRecordsForSession(sessionId: string): readonly Osc7577Record[] {
    const state = this.sessions.get(sessionId);
    if (!state) return [];
    return [...state.recordsByPid.values()];
  }

  clearSession(sessionId: string): boolean {
    const state = this.sessions.get(sessionId);
    if (!state) return false;
    const hadAny = state.recordsByPid.size > 0;
    this.sessions.delete(sessionId);
    return hadAny;
  }
}

export function buildBuiltinResumeRules(): Readonly<Record<string, ResumeProgramRule>> {
  return {
    claude: {
      enabled: true,
      names: ["claude"],
      resumeArgs: ["--resume"],
      idMatcher: "id",
      except: ["mcp", "ultrareview", "attach", "agents"],
      flags: {
        "--model": { action: "keep", values: 1 },
        "--permission-mode": { action: "keep", values: 1 },
        "--dangerously-skip-permissions": { action: "keep", values: "none" },
        "--allow-dangerously-skip-permissions": { action: "keep", values: "none" },
        "--verbose": { action: "keep", values: "none" },
        "--debug": { action: "keep", values: "optional" },
        "--add-dir": { action: "keep", values: "many" },
        "--allowedTools": { action: "keep", values: "many" },
        "--disallowedTools": { action: "keep", values: "many" },
        "--mcp-config": { action: "keep", values: "many" },
        "--strict-mcp-config": { action: "keep", values: "none" },
        "--append-system-prompt": { action: "keep", values: 1 },
        "--system-prompt": { action: "keep", values: 1 },
        "--fallback-model": { action: "keep", values: 1 },
        "--agent": { action: "keep", values: 1 },
        "--effort": { action: "keep", values: 1 },
        "--betas": { action: "keep", values: "many" },
        "--ide": { action: "keep", values: "none" },
        "--chrome": { action: "keep", values: "none" },
        "--no-chrome": { action: "keep", values: "none" },
        "--worktree": { action: "keep", values: "optional" },
        "-w": { action: "keep", values: "optional" },
        "--continue": { action: "drop", values: "none" },
        "-c": { action: "drop", values: "none" },
        "--print": { action: "drop", values: "none" },
        "-p": { action: "drop", values: "none" },
        "--resume": { action: "drop", values: "optional" },
        "-r": { action: "drop", values: "optional" },
        "--fork-session": { action: "drop", values: "none" },
        "--session-id": { action: "drop", values: 1 },
        "--from-pr": { action: "drop", values: "optional" },
      },
    },
    codex: {
      enabled: true,
      names: ["codex"],
      resumeArgs: ["resume"],
      idMatcher: "id",
    },
    opencode: {
      enabled: true,
      names: ["opencode"],
      resumeArgs: ["--session"],
      idMatcher: "id",
    },
    pi: {
      enabled: true,
      names: ["pi"],
      resumeArgs: ["--session"],
      idMatcher: "id",
    },
    gemini: {
      enabled: true,
      names: ["gemini"],
      resumeArgs: ["--resume"],
      idMatcher: "id",
      flags: {
        "--model": { action: "keep", values: 1 },
        "-m": { action: "keep", values: 1 },
        "--yolo": { action: "keep", values: "none" },
        "-y": { action: "keep", values: "none" },
        "--approval-mode": { action: "keep", values: 1 },
        "--sandbox": { action: "keep", values: "none" },
        "-s": { action: "keep", values: "none" },
        "--debug": { action: "keep", values: "none" },
        "-d": { action: "keep", values: "none" },
        "--prompt": { action: "drop", values: 1 },
        "-p": { action: "drop", values: 1 },
        "--prompt-interactive": { action: "drop", values: 1 },
        "-i": { action: "drop", values: 1 },
      },
    },
  };
}

export function createDefaultResumeTrustPolicy(): ResumeTrustPolicy {
  return {
    version: 1,
    trustMode: "allow-dir",
    trustedDirs: [],
    allowElevatedOptIn: false,
    defaultsEnabled: true,
    rules: buildBuiltinResumeRules(),
  };
}

export function resolveDefaultResumeRulesPath(dataDir?: string): string {
  if (dataDir && dataDir.trim().length > 0) {
    return join(dataDir, "resume-rules.json");
  }
  return join(homedir(), ".vibemux", "resume-rules.json");
}

function expandTildePath(rawPath: string, homeDirPath: string): string {
  if (rawPath === "~") return homeDirPath;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return join(homeDirPath, rawPath.slice(2));
  }
  return rawPath;
}

function canonicalizeForContainment(targetPath: string, homeDirPath: string): string {
  const expanded = expandTildePath(targetPath, homeDirPath);
  const abs = resolve(expanded);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function isPathWithinAnyDir(targetPath: string, allowedDirs: readonly string[], homeDirPath: string): boolean {
  const canonicalTarget = canonicalizeForContainment(targetPath, homeDirPath);
  for (const dir of allowedDirs) {
    if (dir.trim().length === 0) continue;
    const canonicalRoot = canonicalizeForContainment(dir, homeDirPath);
    const rel = relative(canonicalRoot, canonicalTarget);
    if (rel === "" || (rel !== ".." && !rel.startsWith("..") && !isAbsolute(rel))) {
      return true;
    }
  }
  return false;
}

function normalizeFlagRule(value: unknown): ResumeFlagRule | null {
  if (typeof value === "string") {
    if (value === "keep" || value === "drop" || value === "refuse") {
      return { action: value, values: "none" };
    }
    return null;
  }
  if (!isRecordObject(value)) return null;
  const action = value.action;
  if (action !== "keep" && action !== "drop" && action !== "refuse") return null;
  const rawValues = value.values;
  let values: ResumeFlagValues = "none";
  if (rawValues === "none" || rawValues === 1 || rawValues === "optional" || rawValues === "many") {
    values = rawValues;
  }
  return { action, values };
}

function normalizeProgramRule(value: unknown): ResumeProgramRule | null {
  if (!isRecordObject(value)) return null;
  const enabled = typeof value.enabled === "boolean" ? value.enabled : true;
  const names = Array.isArray(value.names)
    ? value.names.filter((n): n is string => typeof n === "string" && n.trim().length > 0)
    : [];
  const resumeArgs = Array.isArray(value.resumeArgs)
    ? value.resumeArgs.filter((a): a is string => typeof a === "string" && a.length > 0)
    : [];
  if (names.length === 0) return null;
  const idMatcher = value.idMatcher === "uuid" ? "uuid" : "id";
  let flags: Record<string, ResumeFlagRule> | undefined;
  if (isRecordObject(value.flags)) {
    flags = {};
    for (const [flagName, flagSpec] of Object.entries(value.flags)) {
      if (!flagName.startsWith("-")) continue;
      const normalized = normalizeFlagRule(flagSpec);
      if (normalized) {
        flags[flagName] = normalized;
      }
    }
  }
  const except = Array.isArray(value.except)
    ? value.except.filter((w): w is string => typeof w === "string" && w.length > 0 && !w.startsWith("-"))
    : undefined;
  const dirs = Array.isArray(value.dirs)
    ? value.dirs.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
    : undefined;
  return {
    enabled,
    names,
    resumeArgs,
    idMatcher,
    ...(flags !== undefined ? { flags } : {}),
    ...(except !== undefined && except.length > 0 ? { except } : {}),
    ...(dirs !== undefined && dirs.length > 0 ? { dirs } : {}),
  };
}

export function loadResumeTrustPolicy(dataDir?: string): ResumeTrustPolicy {
  const filePath = resolveDefaultResumeRulesPath(dataDir);
  const defaults = createDefaultResumeTrustPolicy();
  if (!existsSync(filePath)) {
    return defaults;
  }
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!isRecordObject(parsed)) return defaults;
    const trustMode: ResumeTrustMode =
      parsed.trustMode === "deny" || parsed.trustMode === "allow-dir" || parsed.trustMode === "allow-all"
        ? parsed.trustMode
        : defaults.trustMode;
    const trustedDirs = Array.isArray(parsed.trustedDirs)
      ? parsed.trustedDirs.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
      : [];
    const allowElevatedOptIn = typeof parsed.allowElevatedOptIn === "boolean" ? parsed.allowElevatedOptIn : false;
    const defaultsEnabled = typeof parsed.defaultsEnabled === "boolean" ? parsed.defaultsEnabled : true;
    const rules: Record<string, ResumeProgramRule> = defaultsEnabled ? { ...buildBuiltinResumeRules() } : {};
    if (isRecordObject(parsed.rules)) {
      for (const [name, rawRule] of Object.entries(parsed.rules)) {
        if (rawRule === null || rawRule === false) {
          delete rules[name];
          continue;
        }
        const normalized = normalizeProgramRule(rawRule);
        if (normalized) {
          rules[name] = normalized;
        }
      }
    }
    return {
      version: 1,
      trustMode,
      trustedDirs,
      allowElevatedOptIn,
      defaultsEnabled,
      rules,
    };
  } catch {
    return defaults;
  }
}

export function saveResumeTrustPolicy(policy: ResumeTrustPolicy, dataDir?: string): string {
  const filePath = resolveDefaultResumeRulesPath(dataDir);
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const serialized = JSON.stringify(policy, null, 2);
  const tmpPath = `${filePath}.tmp.${String(process.pid)}.${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, filePath);
    return filePath;
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      throw error;
    }
    throw error;
  }
}

export function updateResumeTrustPolicy(patch: ResumeTrustPolicyPatch, dataDir?: string): ResumeTrustPolicy {
  const current = loadResumeTrustPolicy(dataDir);
  const defaultsEnabled = patch.defaultsEnabled ?? current.defaultsEnabled;
  const nextRules: Record<string, ResumeProgramRule> =
    patch.defaultsEnabled === false
      ? {}
      : patch.defaultsEnabled === true && !current.defaultsEnabled
        ? { ...buildBuiltinResumeRules(), ...current.rules }
        : { ...current.rules };

  if (patch.rules !== undefined) {
    for (const [name, rule] of Object.entries(patch.rules)) {
      if (rule === null) {
        delete nextRules[name];
      } else {
        const normalized = normalizeProgramRule(rule);
        if (normalized) {
          nextRules[name] = normalized;
        }
      }
    }
  }

  const next: ResumeTrustPolicy = {
    version: 1,
    trustMode: patch.trustMode ?? current.trustMode,
    trustedDirs: patch.trustedDirs !== undefined ? [...patch.trustedDirs] : [...current.trustedDirs],
    allowElevatedOptIn: patch.allowElevatedOptIn ?? current.allowElevatedOptIn,
    defaultsEnabled,
    rules: nextRules,
  };
  saveResumeTrustPolicy(next, dataDir);
  return next;
}

function matchesSessionId(value: string, matcher: "uuid" | "id"): boolean {
  if (matcher === "uuid") return UUID_RE.test(value);
  return UUID_RE.test(value) || SESSION_ID_RE.test(value);
}

function filterResumeRuleFlags(
  rest: readonly string[],
  matchedRule: ResumeProgramRule,
): { readonly ok: true; readonly keptFlags: readonly string[] } | { readonly ok: false; readonly reason: string } {
  if (!matchedRule.flags) {
    return rest.length > 0 ? { ok: false, reason: "flags_differ" } : { ok: true, keptFlags: [] };
  }
  const keptFlags: string[] = [];
  let sawPlainArg = false;
  let i = 0;
  while (i < rest.length) {
    const token = rest[i] ?? "";
    if (token === "--") {
      break;
    }
    if (token.startsWith("-") && token.length > 1) {
      let flagName = token;
      let inlineValue: string | undefined;
      if (token.startsWith("--")) {
        const eqIdx = token.indexOf("=");
        if (eqIdx > 2) {
          flagName = token.slice(0, eqIdx);
          inlineValue = token.slice(eqIdx + 1);
        }
      }
      const flagSpec = matchedRule.flags[flagName];
      if (!flagSpec) return { ok: false, reason: "flag_not_listed" };
      if (flagSpec.action === "refuse") return { ok: false, reason: "flag_refused" };
      const valueMode: ResumeFlagValues = flagSpec.values ?? "none";
      const consumed: string[] = [];
      if (valueMode === "none") {
        if (inlineValue !== undefined) return { ok: false, reason: "flag_value" };
        i += 1;
      } else if (valueMode === 1) {
        if (inlineValue !== undefined) {
          i += 1;
        } else {
          if (i + 1 >= rest.length) return { ok: false, reason: "flag_value" };
          consumed.push(rest[i + 1] ?? "");
          i += 2;
        }
      } else if (valueMode === "optional") {
        if (inlineValue !== undefined) {
          i += 1;
        } else {
          i += 1;
          const nextToken = rest[i];
          if (nextToken !== undefined && !nextToken.startsWith("-")) {
            consumed.push(nextToken);
            i += 1;
          }
        }
      } else if (inlineValue !== undefined) {
        i += 1;
      } else {
        i += 1;
        while (i < rest.length) {
          const nextToken = rest[i] ?? "";
          if (nextToken.startsWith("-")) break;
          consumed.push(nextToken);
          i += 1;
        }
      }
      if (flagSpec.action === "keep") {
        if (inlineValue !== undefined) {
          keptFlags.push(token);
        } else {
          keptFlags.push(flagName, ...consumed);
        }
      }
      continue;
    }

    if (!sawPlainArg) {
      sawPlainArg = true;
      if (matchedRule.except && matchedRule.except.includes(token)) {
        return { ok: false, reason: "word_excepted" };
      }
    }
    i += 1;
  }
  return { ok: true, keptFlags };
}

export function evaluateResumeTrust(
  record: Osc7577Record,
  policy: ResumeTrustPolicy,
  projectDirs: readonly string[],
  options: EvaluateResumeTrustOptions = {},
): ResumeTrustEvaluation {
  const isElevated =
    options.isElevated !== undefined
      ? options.isElevated
      : typeof process.getuid === "function" && process.getuid() === 0;
  if (isElevated && !policy.allowElevatedOptIn) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "elevated_refused",
    };
  }

  if (policy.trustMode === "deny") {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "trust_mode_deny",
    };
  }

  const argv = record.argv;
  const argv0 = argv[0] ?? "";
  if (!isValidArgv0(argv0)) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "invalid_argv0",
    };
  }

  const programName = isAbsoluteReportPath(argv0) ? basename(argv0) : argv0;
  let matchedRuleName: string | undefined;
  let matchedRule: ResumeProgramRule | undefined;
  for (const [ruleName, rule] of Object.entries(policy.rules)) {
    if (!rule.enabled) continue;
    if (rule.names.includes(argv0) || rule.names.includes(programName)) {
      matchedRuleName = ruleName;
      matchedRule = rule;
      break;
    }
  }

  if (!matchedRule || !matchedRuleName) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "no_rule",
    };
  }

  const prefixLen = 1 + matchedRule.resumeArgs.length + 1;
  if (argv.length < prefixLen) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "command_mismatch",
      ruleName: matchedRuleName,
    };
  }

  for (let i = 0; i < matchedRule.resumeArgs.length; i += 1) {
    if (argv[1 + i] !== matchedRule.resumeArgs[i]) {
      return {
        trusted: false,
        filteredArgv: null,
        cwd: null,
        reason: "command_mismatch",
        ruleName: matchedRuleName,
      };
    }
  }

  const sessionIdArg = argv[1 + matchedRule.resumeArgs.length] ?? "";
  if (!matchesSessionId(sessionIdArg, matchedRule.idMatcher)) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "invalid_session_id",
      ruleName: matchedRuleName,
    };
  }

  const rest = argv.slice(prefixLen);
  const flagResult = filterResumeRuleFlags(rest, matchedRule);
  if (!flagResult.ok) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: flagResult.reason,
      ruleName: matchedRuleName,
    };
  }
  const keptFlags = flagResult.keptFlags;

  const effectiveCwd = record.cwd ?? options.fallbackCwd ?? null;
  if (record.cwd !== undefined && options.requireExistingCwd === true && !existsSync(record.cwd)) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: "cwd_missing",
      ruleName: matchedRuleName,
    };
  }

  const homeDirPath = options.homeDir ?? homedir();
  const ruleDirs = matchedRule.dirs && matchedRule.dirs.length > 0 ? matchedRule.dirs : null;
  let cwdAllowed = policy.trustMode === "allow-all";
  if (ruleDirs !== null || policy.trustMode === "allow-dir") {
    const allowedDirs = ruleDirs ?? [...policy.trustedDirs, ...projectDirs];
    cwdAllowed =
      effectiveCwd !== null && allowedDirs.length > 0 && isPathWithinAnyDir(effectiveCwd, allowedDirs, homeDirPath);
    if (!cwdAllowed) {
      return {
        trusted: false,
        filteredArgv: null,
        cwd: null,
        reason: "dir_not_allowed",
        ruleName: matchedRuleName,
      };
    }
  }

  const executionCheck: ResumeExecutionCheck = {
    recordStored: record.pid > 0 && record.argv.length > 0,
    commandTrusted: true,
    cwdAllowed,
    isElevatedRoot: isElevated,
    allowElevatedOptIn: policy.allowElevatedOptIn,
  };
  if (!validResumeExecution(executionCheck)) {
    return {
      trusted: false,
      filteredArgv: null,
      cwd: null,
      reason: isElevated && !policy.allowElevatedOptIn ? "elevated_refused" : "execution_gate_refused",
      ruleName: matchedRuleName,
    };
  }

  return {
    trusted: true,
    filteredArgv: [argv0, ...matchedRule.resumeArgs, sessionIdArg, ...keptFlags],
    cwd: effectiveCwd,
    reason: "trusted",
    ruleName: matchedRuleName,
    executionPlan: executionCheck,
  };
}

export function isValidPersistedOsc7577Record(value: unknown): value is Osc7577Record {
  if (!isRecordObject(value)) return false;
  if (typeof value.pid !== "number" || !Number.isSafeInteger(value.pid) || value.pid <= 0) return false;
  if (typeof value.time !== "number" || !Number.isSafeInteger(value.time) || value.time <= 0) return false;
  if (typeof value.receivedAt !== "number" || !Number.isFinite(value.receivedAt)) return false;
  if (!Array.isArray(value.argv) || value.argv.length === 0 || value.argv.length > OSC7577_MAX_ARGS) return false;
  for (const arg of value.argv) {
    if (typeof arg !== "string" || hasControlChar(arg)) return false;
  }
  if (!isValidArgv0(value.argv[0] as string)) return false;
  if (value.cwd !== undefined) {
    if (typeof value.cwd !== "string" || hasControlChar(value.cwd) || !isAbsoluteReportPath(value.cwd)) {
      return false;
    }
  }
  return true;
}
