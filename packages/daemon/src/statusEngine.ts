import { Duration, Effect, Fiber } from "effect";
import { scrubSecrets } from "@vibemux/core";

export type AgentStatusState = "idle" | "working" | "done" | "blocked" | "error";
export type AgentStatusKind = "permission" | "question" | "auth";

export interface AgentStatusRecord {
  readonly state: AgentStatusState;
  readonly kind?: AgentStatusKind;
  readonly progress?: number;
  readonly app: string;
  readonly title: string;
  readonly msg: string;
}

export interface Osc7501ParsedReport {
  readonly state: AgentStatusState | "clear";
  readonly id: string;
  readonly kind?: AgentStatusKind;
  readonly progress?: number;
  readonly app: string;
  readonly title: string;
  readonly msg: string;
}

export interface StatusChangeFlags {
  readonly statusChanged: boolean;
  readonly rootReport: boolean;
  readonly turnEnded: boolean;
  readonly stuck: boolean;
  readonly state: AgentStatusState | null;
  readonly turn: number;
}

export interface SessionStatusSnapshot {
  readonly sessionId: string;
  readonly projectId?: string;
  readonly state: AgentStatusState;
  readonly kind?: AgentStatusKind;
  readonly progress?: number;
  readonly app: string;
  readonly title: string;
  readonly msg: string;
  readonly turn: number;
  readonly reported: boolean;
  readonly source: "osc7501" | "structured" | "heuristic" | "default";
  readonly updatedAt: number;
  readonly records: Readonly<Record<string, AgentStatusRecord>>;
}

export interface AgentStatusChangeEvent {
  readonly sessionId: string;
  readonly snapshot: SessionStatusSnapshot;
  readonly change: StatusChangeFlags;
  readonly ts: number;
}

export interface HeuristicClassification {
  readonly state: AgentStatusState;
  readonly kind?: AgentStatusKind;
  readonly title: string;
  readonly msg: string;
}

const MAX_RECORDS = 256;
const MAX_PENDING_OSC_CHARS = 8192;
const DEFAULT_IDLE_DEBOUNCE_MS = 12_000;

const VALID_STATES = new Set<string>(["idle", "working", "done", "blocked", "error", "clear"]);
const VALID_KINDS = new Set<string>(["permission", "question", "auth"]);

const PERMISSION_PATTERNS: readonly RegExp[] = [
  /\b(?:allow once|allow always|deny|reject)\b.*\b(?:allow|deny|approve|reject)\b/i,
  /\bdo you want to (?:proceed|continue|run|execute|allow|apply)\b/i,
  /\bapprove (?:this )?(?:command|action|tool|edit|change|plan)\b/i,
  /\bpermission (?:required|requested|needed)\b/i,
  /\bwaiting for (?:user )?(?:approval|permission|confirmation)\b/i,
  /\((?:y\/n|Y\/n|y\/N)\)\s*[:?]?\s*$/,
  /\[(?:y\/n|Y\/n|y\/N)\]\s*[:?]?\s*$/,
];

const AUTH_PATTERNS: readonly RegExp[] = [
  /\b(?:login|log in|sign in|authenticate|authentication) (?:required|needed|expired|to continue)\b/i,
  /\bplease (?:log in|sign in|authenticate)\b/i,
  /\benter (?:your )?(?:api key|token|password|passphrase|verification code)\b/i,
  /\bdevice code\b.*\b(?:https?:\/\/|browser)\b/i,
];

const QUESTION_PATTERNS: readonly RegExp[] = [
  /\bwaiting for (?:your )?(?:input|answer|response)\b/i,
  /\bplease (?:choose|select|specify|enter|confirm)\b.*[:?]\s*$/i,
  /\bwhich option would you like\b/i,
];

const SHELL_PROMPT_PATTERNS: readonly RegExp[] = [
  /(?:^|\n)[^\n]{0,120}[$%❯›>]\s*$/,
];

const WORKING_SPINNER_RE = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]|(?:\b(?:thinking|running|executing|searching|reading|editing|building|testing)\.{2,3})/i;

function decodeBase64Field(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) && trimmed.length % 4 === 0) {
    try {
      const buf = Buffer.from(trimmed, "base64");
      const decoded = buf.toString("utf8");
      if (!decoded.includes("\ufffd") && buf.toString("base64") === trimmed) {
        return decoded;
      }
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export function encodeBase64Field(text: string): string {
  if (text.length === 0) return "";
  return Buffer.from(text, "utf8").toString("base64");
}

export function encodeOsc7501(record: AgentStatusRecord, id = ""): string {
  const fields: string[] = [`state=${record.state}`];
  const push = (key: string, value: string): void => {
    if (value.length > 0) {
      fields.push(`${key}=${value}`);
    }
  };
  push("id", id);
  push("kind", record.kind ?? "");
  push("progress", record.progress !== undefined ? String(Math.max(0, Math.min(100, Math.round(record.progress)))) : "");
  push("app", record.app);
  push("title", encodeBase64Field(record.title));
  push("msg", encodeBase64Field(record.msg));
  return `\x1b]7501;${fields.join(":")}\x1b\\`;
}

export function parseOsc7501Payload(payload: string): Osc7501ParsedReport | null {
  const trimmed = payload.trim();
  if (trimmed.length === 0) return null;

  let state: AgentStatusState | "clear" | undefined;
  let id = "";
  let kind: AgentStatusKind | undefined;
  let progress: number | undefined;
  let app = "";
  let title = "";
  let msg = "";

  const separator = trimmed.includes(":") && !trimmed.includes(";") ? ":" : trimmed.includes(";") ? ";" : ":";
  const parts = trimmed.split(separator);
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1);
    switch (key) {
      case "state": {
        const lower = val.trim().toLowerCase();
        if (VALID_STATES.has(lower)) {
          state = lower as AgentStatusState | "clear";
        }
        break;
      }
      case "id":
        id = val.trim().slice(0, 128);
        break;
      case "kind": {
        const lower = val.trim().toLowerCase();
        if (VALID_KINDS.has(lower)) {
          kind = lower as AgentStatusKind;
        }
        break;
      }
      case "progress": {
        const num = Number.parseInt(val.trim(), 10);
        if (Number.isFinite(num) && num >= 0 && num <= 100) {
          progress = num;
        }
        break;
      }
      case "app":
        app = scrubSecrets(val.trim()).slice(0, 64);
        break;
      case "title":
        title = scrubSecrets(decodeBase64Field(val)).slice(0, 256);
        break;
      case "msg":
        msg = scrubSecrets(decodeBase64Field(val)).slice(0, 512);
        break;
      case "message":
        if (msg.length === 0) {
          msg = scrubSecrets(decodeBase64Field(val)).slice(0, 512);
        }
        break;
      default:
        break;
    }
  }

  if (state === undefined) return null;
  return {
    state,
    id,
    ...(kind !== undefined ? { kind } : {}),
    ...(progress !== undefined ? { progress } : {}),
    app,
    title,
    msg,
  };
}

export class Osc7501StreamParser {
  private pending = "";

  feed(chunk: string): { readonly text: string; readonly reports: readonly Osc7501ParsedReport[] } {
    if (chunk.length === 0) {
      return { text: "", reports: [] };
    }
    const combined = this.pending + chunk;
    this.pending = "";

    const reports: Osc7501ParsedReport[] = [];
    let visible = "";
    let cursor = 0;

    while (cursor < combined.length) {
      const start = combined.indexOf("\x1b]7501;", cursor);
      if (start < 0) {
        const tailStart = findPartialOscPrefix(combined, cursor);
        if (tailStart >= 0) {
          visible += combined.slice(cursor, tailStart);
          this.pending = combined.slice(tailStart);
        } else {
          visible += combined.slice(cursor);
        }
        break;
      }

      visible += combined.slice(cursor, start);
      const bodyStart = start + 7;
      const belIdx = combined.indexOf("\x07", bodyStart);
      const stIdx = combined.indexOf("\x1b\\", bodyStart);

      let endIdx = -1;
      let terminatorLen = 0;
      if (belIdx >= 0 && (stIdx < 0 || belIdx < stIdx)) {
        endIdx = belIdx;
        terminatorLen = 1;
      } else if (stIdx >= 0) {
        endIdx = stIdx;
        terminatorLen = 2;
      }

      if (endIdx < 0) {
        if (combined.length - start <= MAX_PENDING_OSC_CHARS) {
          this.pending = combined.slice(start);
        } else {
          visible += combined.slice(start);
        }
        break;
      }

      const payload = combined.slice(bodyStart, endIdx);
      const parsed = parseOsc7501Payload(payload);
      if (parsed !== null) {
        reports.push(parsed);
      }
      cursor = endIdx + terminatorLen;
    }

    return { text: visible, reports };
  }

  flush(): string {
    const rest = this.pending;
    this.pending = "";
    return rest;
  }
}

const OSC_PREFIX = "\x1b]7501;";

function findPartialOscPrefix(text: string, minIndex: number): number {
  const maxCheck = Math.min(OSC_PREFIX.length - 1, text.length - minIndex);
  for (let len = maxCheck; len >= 1; len -= 1) {
    const start = text.length - len;
    if (text.endsWith(OSC_PREFIX.slice(0, len))) {
      return start;
    }
  }
  return -1;
}

export function stripAnsiForHeuristics(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const code = raw.charCodeAt(i);
    if (code === 0x1b) {
      const next = i + 1 < raw.length ? raw.charCodeAt(i + 1) : -1;
      if (next === 0x5b) {
        i += 2;
        while (i < raw.length) {
          const c = raw.charCodeAt(i);
          i += 1;
          if (c >= 0x40 && c <= 0x7e) break;
        }
        continue;
      }
      if (next === 0x5d || next === 0x50 || next === 0x5f) {
        i += 2;
        while (i < raw.length) {
          const c = raw.charCodeAt(i);
          if (c === 0x07) {
            i += 1;
            break;
          }
          if (c === 0x1b && i + 1 < raw.length && raw.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      i += next === -1 ? 1 : 2;
      continue;
    }
    if (code === 0x0d) {
      i += 1;
      continue;
    }
    if (code < 0x20 && code !== 0x0a && code !== 0x09) {
      i += 1;
      continue;
    }
    out += raw[i];
    i += 1;
  }
  return out;
}

export function classifyHeuristicOutput(
  recentText: string,
  currentState: AgentStatusState,
): HeuristicClassification | null {
  const cleaned = stripAnsiForHeuristics(recentText).trimEnd();
  if (cleaned.length === 0) return null;

  const lines = cleaned.split("\n");
  const tail = lines.slice(-6).join("\n");
  const lastLine = (lines[lines.length - 1] ?? "").trim();

  for (const re of AUTH_PATTERNS) {
    if (re.test(tail)) {
      return {
        state: "blocked",
        kind: "auth",
        title: "Authentication required",
        msg: scrubSecrets(lastLine).slice(0, 240),
      };
    }
  }

  for (const re of PERMISSION_PATTERNS) {
    if (re.test(tail)) {
      return {
        state: "blocked",
        kind: "permission",
        title: "Permission required",
        msg: scrubSecrets(lastLine).slice(0, 240),
      };
    }
  }

  for (const re of QUESTION_PATTERNS) {
    if (re.test(tail)) {
      return {
        state: "blocked",
        kind: "question",
        title: "Input requested",
        msg: scrubSecrets(lastLine).slice(0, 240),
      };
    }
  }

  if (WORKING_SPINNER_RE.test(tail)) {
    return {
      state: "working",
      title: "",
      msg: scrubSecrets(lastLine).slice(0, 240),
    };
  }

  if (currentState === "working") {
    for (const re of SHELL_PROMPT_PATTERNS) {
      if (re.test(tail)) {
        return {
          state: "idle",
          title: "",
          msg: "",
        };
      }
    }
  }

  return null;
}

interface InternalSessionStatus {
  readonly sessionId: string;
  projectId?: string;
  root: AgentStatusRecord | null;
  readonly records: Map<string, AgentStatusRecord>;
  turn: number;
  reported: boolean;
  source: "osc7501" | "structured" | "heuristic" | "default";
  updatedAt: number;
  readonly parser: Osc7501StreamParser;
  recentHeuristicTail: string;
  idleFiber: Fiber.Fiber<void, never> | null;
}

const STATE_SORT_PRIORITY: Readonly<Record<AgentStatusState, number>> = {
  blocked: 0,
  error: 1,
  working: 2,
  done: 3,
  idle: 4,
};

export interface StatusEngineOptions {
  readonly idleDebounceMs?: number;
  readonly now?: () => number;
}

export class AgentStatusEngine {
  private readonly sessions = new Map<string, InternalSessionStatus>();
  private readonly listeners = new Set<(event: AgentStatusChangeEvent) => void>();
  private readonly idleDebounceMs: number;
  private readonly now: () => number;

  constructor(options: StatusEngineOptions = {}) {
    this.idleDebounceMs = options.idleDebounceMs ?? DEFAULT_IDLE_DEBOUNCE_MS;
    this.now = options.now ?? (() => Date.now());
  }

  subscribe(listener: (event: AgentStatusChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  ensureSession(sessionId: string, projectId?: string, initialState?: AgentStatusState): SessionStatusSnapshot {
    const entry = this.getOrCreate(sessionId, projectId);
    if (initialState !== undefined && entry.root === null && !entry.reported) {
      entry.root = {
        state: initialState,
        app: "",
        title: "",
        msg: "",
      };
      entry.updatedAt = this.now();
    }
    return this.toSnapshot(entry);
  }

  restoreSession(
    sessionId: string,
    projectId: string | undefined,
    state: AgentStatusState,
    turn: number,
    updatedAt?: number,
  ): SessionStatusSnapshot {
    const entry = this.getOrCreate(sessionId, projectId);
    entry.root = { state, app: "", title: "", msg: "" };
    entry.turn = Math.max(entry.turn, Math.max(0, Math.floor(turn)));
    entry.updatedAt = updatedAt ?? this.now();
    return this.toSnapshot(entry);
  }

  ingestPtyChunk(
    sessionId: string,
    rawChunk: string,
    projectId?: string,
  ): { readonly text: string; readonly reports: readonly Osc7501ParsedReport[]; readonly changes: readonly StatusChangeFlags[] } {
    const entry = this.getOrCreate(sessionId, projectId);
    const { text, reports } = entry.parser.feed(rawChunk);
    const changes: StatusChangeFlags[] = [];

    for (const report of reports) {
      changes.push(this.applyReport(sessionId, report, projectId));
    }

    if (text.length > 0 && !entry.reported) {
      entry.recentHeuristicTail = (entry.recentHeuristicTail + text).slice(-2048);
      const currentState = entry.root?.state ?? "idle";
      const classified = classifyHeuristicOutput(entry.recentHeuristicTail, currentState);
      if (classified !== null) {
        const change = this.applySyntheticState(
          entry,
          {
            state: classified.state,
            ...(classified.kind !== undefined ? { kind: classified.kind } : {}),
            app: entry.root?.app ?? "",
            title: classified.title,
            msg: classified.msg,
          },
          "heuristic",
        );
        if (change.statusChanged) {
          changes.push(change);
        }
      }
      if ((entry.root?.state ?? "idle") === "working") {
        this.armIdleDebounce(entry);
      } else {
        this.clearIdleTimer(entry);
      }
    }

    return { text, reports, changes };
  }

  applyReport(sessionId: string, report: Osc7501ParsedReport, projectId?: string): StatusChangeFlags {
    const entry = this.getOrCreate(sessionId, projectId);
    this.clearIdleTimer(entry);

    const wasWorking = entry.root?.state === "working";
    const prevState = entry.root?.state ?? null;
    const wasStuck = prevState === "blocked" || prevState === "error" ? prevState : null;

    entry.reported = true;
    entry.source = "osc7501";

    if (report.state === "clear") {
      if (report.id.length === 0) {
        entry.root = null;
        entry.records.clear();
      } else {
        const prefix = `${report.id}/`;
        for (const key of [...entry.records.keys()]) {
          if (key === report.id || key.startsWith(prefix)) {
            entry.records.delete(key);
          }
        }
      }
    } else {
      const record: AgentStatusRecord = {
        state: report.state,
        ...(report.kind !== undefined ? { kind: report.kind } : {}),
        ...(report.progress !== undefined ? { progress: report.progress } : {}),
        app: report.app,
        title: report.title,
        msg: report.msg,
      };
      if (report.id.length === 0) {
        entry.root = record;
      } else {
        if (!entry.records.has(report.id) && entry.records.size >= MAX_RECORDS - 1) {
          const oldest = entry.records.keys().next().value;
          if (oldest !== undefined) {
            entry.records.delete(oldest);
          }
        }
        entry.records.set(report.id, record);
      }
    }

    const nextState = entry.root?.state ?? null;
    if (nextState !== prevState) {
      entry.updatedAt = this.now();
    }

    const turnEnded = wasWorking && nextState !== "working";
    if (turnEnded) {
      entry.turn += 1;
    }

    const nowStuck = nextState === "blocked" || nextState === "error" ? nextState : null;
    const change: StatusChangeFlags = {
      statusChanged: true,
      rootReport: report.id.length === 0,
      turnEnded,
      stuck: nowStuck !== null && nowStuck !== wasStuck,
      state: nextState,
      turn: entry.turn,
    };

    this.emit(entry, change);
    return change;
  }

  applyStructuredState(
    sessionId: string,
    record: Omit<AgentStatusRecord, "app"> & { readonly app?: string },
    projectId?: string,
  ): StatusChangeFlags {
    const entry = this.getOrCreate(sessionId, projectId);
    this.clearIdleTimer(entry);
    return this.applySyntheticState(
      entry,
      {
        state: record.state,
        ...(record.kind !== undefined ? { kind: record.kind } : {}),
        ...(record.progress !== undefined ? { progress: record.progress } : {}),
        app: record.app ?? entry.root?.app ?? "",
        title: record.title,
        msg: record.msg,
      },
      "structured",
    );
  }

  markWorking(sessionId: string, projectId?: string, app?: string): StatusChangeFlags {
    const entry = this.getOrCreate(sessionId, projectId);
    if (entry.reported) {
      return {
        statusChanged: false,
        rootReport: false,
        turnEnded: false,
        stuck: false,
        state: entry.root?.state ?? null,
        turn: entry.turn,
      };
    }
    const change = this.applySyntheticState(
      entry,
      {
        state: "working",
        app: app ?? entry.root?.app ?? "",
        title: "",
        msg: "",
      },
      "heuristic",
    );
    this.armIdleDebounce(entry);
    return change;
  }

  resetSession(sessionId: string): StatusChangeFlags {
    const entry = this.sessions.get(sessionId);
    if (!entry) {
      return {
        statusChanged: false,
        rootReport: false,
        turnEnded: false,
        stuck: false,
        state: null,
        turn: 0,
      };
    }
    this.clearIdleTimer(entry);
    const wasWorking = entry.root?.state === "working";
    const prevState = entry.root?.state ?? null;
    const had = entry.root !== null || entry.records.size > 0;
    entry.root = null;
    entry.records.clear();
    if (prevState !== null) {
      entry.updatedAt = this.now();
    }
    const turnEnded = wasWorking;
    if (turnEnded) {
      entry.turn += 1;
    }
    const change: StatusChangeFlags = {
      statusChanged: had,
      rootReport: had,
      turnEnded,
      stuck: false,
      state: null,
      turn: entry.turn,
    };
    if (had || turnEnded) {
      this.emit(entry, change);
    }
    return change;
  }

  removeSession(sessionId: string): void {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    this.clearIdleTimer(entry);
    this.sessions.delete(sessionId);
  }

  getStatus(sessionId: string): SessionStatusSnapshot | null {
    const entry = this.sessions.get(sessionId);
    return entry ? this.toSnapshot(entry) : null;
  }

  getTurn(sessionId: string): number {
    return this.sessions.get(sessionId)?.turn ?? 0;
  }

  listStatuses(): readonly SessionStatusSnapshot[] {
    const list: SessionStatusSnapshot[] = [];
    for (const entry of this.sessions.values()) {
      list.push(this.toSnapshot(entry));
    }
    list.sort((a, b) => {
      const pa = STATE_SORT_PRIORITY[a.state];
      const pb = STATE_SORT_PRIORITY[b.state];
      if (pa !== pb) return pa - pb;
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.sessionId.localeCompare(b.sessionId);
    });
    return list;
  }

  dispose(): void {
    for (const entry of this.sessions.values()) {
      this.clearIdleTimer(entry);
    }
    this.listeners.clear();
  }

  private getOrCreate(sessionId: string, projectId?: string): InternalSessionStatus {
    let entry = this.sessions.get(sessionId);
    if (!entry) {
      entry = {
        sessionId,
        ...(projectId !== undefined ? { projectId } : {}),
        root: null,
        records: new Map(),
        turn: 0,
        reported: false,
        source: "default",
        updatedAt: this.now(),
        parser: new Osc7501StreamParser(),
        recentHeuristicTail: "",
        idleFiber: null,
      };
      this.sessions.set(sessionId, entry);
    } else if (projectId !== undefined && entry.projectId !== projectId) {
      entry.projectId = projectId;
    }
    return entry;
  }

  private applySyntheticState(
    entry: InternalSessionStatus,
    record: AgentStatusRecord,
    source: "structured" | "heuristic",
  ): StatusChangeFlags {
    const prev = entry.root;
    const wasWorking = prev?.state === "working";
    const prevState = prev?.state ?? null;
    const wasStuck = prevState === "blocked" || prevState === "error" ? prevState : null;

    const unchanged =
      prev !== null &&
      prev.state === record.state &&
      prev.kind === record.kind &&
      prev.title === record.title &&
      prev.msg === record.msg;

    if (unchanged) {
      return {
        statusChanged: false,
        rootReport: false,
        turnEnded: false,
        stuck: false,
        state: prevState,
        turn: entry.turn,
      };
    }

    entry.root = record;
    entry.source = source;
    if (record.state !== prevState) {
      entry.updatedAt = this.now();
    }

    const turnEnded = wasWorking && record.state !== "working";
    if (turnEnded) {
      entry.turn += 1;
    }

    const nowStuck = record.state === "blocked" || record.state === "error" ? record.state : null;
    const change: StatusChangeFlags = {
      statusChanged: true,
      rootReport: true,
      turnEnded,
      stuck: nowStuck !== null && nowStuck !== wasStuck,
      state: record.state,
      turn: entry.turn,
    };

    this.emit(entry, change);
    return change;
  }

  private armIdleDebounce(entry: InternalSessionStatus): void {
    this.clearIdleTimer(entry);
    if (this.idleDebounceMs <= 0) return;
    entry.idleFiber = Effect.runFork(
      Effect.sleep(Duration.millis(this.idleDebounceMs)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            entry.idleFiber = null;
            if (!entry.reported && entry.root?.state === "working") {
              this.applySyntheticState(
                entry,
                {
                  state: "idle",
                  app: entry.root.app,
                  title: "",
                  msg: "",
                },
                "heuristic",
              );
            }
          }),
        ),
      ),
    );
  }

  private clearIdleTimer(entry: InternalSessionStatus): void {
    if (entry.idleFiber !== null) {
      const fiber = entry.idleFiber;
      entry.idleFiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  }

  private toSnapshot(entry: InternalSessionStatus): SessionStatusSnapshot {
    const root = entry.root;
    const records: Record<string, AgentStatusRecord> = {};
    for (const [k, v] of entry.records.entries()) {
      records[k] = v;
    }
    return {
      sessionId: entry.sessionId,
      ...(entry.projectId !== undefined ? { projectId: entry.projectId } : {}),
      state: root?.state ?? "idle",
      ...(root?.kind !== undefined ? { kind: root.kind } : {}),
      ...(root?.progress !== undefined ? { progress: root.progress } : {}),
      app: root?.app ?? "",
      title: root?.title ?? "",
      msg: root?.msg ?? "",
      turn: entry.turn,
      reported: entry.reported,
      source: entry.source,
      updatedAt: entry.updatedAt,
      records,
    };
  }

  private emit(entry: InternalSessionStatus, change: StatusChangeFlags): void {
    const event: AgentStatusChangeEvent = {
      sessionId: entry.sessionId,
      snapshot: this.toSnapshot(entry),
      change,
      ts: this.now(),
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        continue;
      }
    }
  }
}
