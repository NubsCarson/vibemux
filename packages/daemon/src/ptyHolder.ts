import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Duration, Effect, Fiber } from "effect";
import { scrubSecrets } from "@vibemux/core";
import { escapeDisplayCommand, isValidPersistedOsc7577Record, type Osc7577Record } from "./osc7577.ts";
import type { AgentStatusState } from "./statusEngine.ts";

export const PTY_SCROLLBACK_MAX_BYTES = 128 * 1024;
const PTY_STATE_VERSION = 1;
const TMUX_SESSION_PREFIX = "vibemux-";

export interface PersistedPtySession {
  readonly id: string;
  readonly projectId: string;
  readonly cwd: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly harness: string;
  readonly scrollback: string;
  readonly lastStatus: AgentStatusState;
  readonly turn: number;
  readonly tmuxSessionName?: string;
  readonly resumeRecord?: Osc7577Record;
  readonly createdAt: number;
  readonly updatedAt: number;
}

interface PersistedPtyStateFile {
  readonly version: number;
  readonly updatedAt: number;
  readonly sessions: readonly PersistedPtySession[];
}

export interface PtyHolderOptions {
  readonly statePath?: string;
  readonly dataDir?: string;
  readonly useTmux?: boolean;
  readonly tmuxBinary?: string | null;
  readonly flushDebounceMs?: number;
  readonly now?: () => number;
}

export interface TmuxCommandPlan {
  readonly enabled: boolean;
  readonly tmuxSessionName: string;
  readonly command: string;
  readonly args: readonly string[];
}

function sliceTailUtf8Safe(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const buf = Buffer.from(text, "utf8");
  let start = buf.length - maxBytes;
  while (start < buf.length && ((buf[start] ?? 0) & 0xc0) === 0x80) {
    start += 1;
  }
  return buf.subarray(start).toString("utf8");
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function detectTmuxBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.VIBEMUX_TMUX_BIN?.trim();
  if (explicit && isExecutableFile(explicit)) return explicit;

  const candidates = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"];
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }

  const pathDirs = (env.PATH ?? "").split(":").filter((d) => d.length > 0);
  for (const dir of pathDirs) {
    const full = join(dir, "tmux");
    if (isExecutableFile(full)) return full;
  }
  return null;
}

export function sanitizeTmuxSessionName(sessionId: string): string {
  const safe = sessionId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48);
  return `${TMUX_SESSION_PREFIX}${safe || "session"}`;
}

export function listLiveTmuxSessions(tmuxBinary?: string | null): readonly string[] {
  const bin = tmuxBinary === undefined ? detectTmuxBinary() : tmuxBinary;
  if (!bin) return [];
  const res = spawnSync(bin, ["list-sessions", "-F", "#{session_name}"], {
    encoding: "utf8",
    timeout: 2000,
  });
  if (res.error || res.status !== 0) return [];
  return (res.stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith(TMUX_SESSION_PREFIX));
}

export function resolveDefaultPtyStatePath(dataDir?: string): string {
  if (dataDir && dataDir.trim().length > 0) {
    return join(dataDir, "pty-state.json");
  }
  return join(homedir(), ".vibemux", "pty-state.json");
}

function isValidStatusState(value: unknown): value is AgentStatusState {
  return value === "idle" || value === "working" || value === "done" || value === "blocked" || value === "error";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class PtyHolder {
  readonly statePath: string;
  private readonly useTmux: boolean;
  private readonly tmuxBinary: string | null;
  private readonly flushDebounceMs: number;
  private readonly now: () => number;
  private readonly sessions = new Map<string, PersistedPtySession>();
  private flushFiber: Fiber.Fiber<void, never> | null = null;
  private dirty = false;

  constructor(options: PtyHolderOptions = {}) {
    this.statePath = options.statePath ?? resolveDefaultPtyStatePath(options.dataDir);
    this.useTmux = options.useTmux ?? process.env.VIBEMUX_PTY_TMUX === "1";
    this.tmuxBinary = options.tmuxBinary !== undefined ? options.tmuxBinary : (this.useTmux ? detectTmuxBinary() : null);
    this.flushDebounceMs = options.flushDebounceMs ?? 1000;
    this.now = options.now ?? (() => Date.now());
    this.loadFromDisk();
  }

  isTmuxAvailable(): boolean {
    return this.useTmux && this.tmuxBinary !== null;
  }

  planTmuxBacking(
    sessionId: string,
    cwd: string,
    command: string,
    args: readonly string[],
  ): TmuxCommandPlan | null {
    if (!this.useTmux || !this.tmuxBinary) return null;
    const tmuxSessionName = sanitizeTmuxSessionName(sessionId);
    return {
      enabled: true,
      tmuxSessionName,
      command: this.tmuxBinary,
      args: ["new-session", "-A", "-s", tmuxSessionName, "-c", cwd, "--", command, ...args],
    };
  }

  registerSession(input: {
    readonly id: string;
    readonly projectId: string;
    readonly cwd: string;
    readonly command: string;
    readonly args?: readonly string[];
    readonly harness?: string;
    readonly lastStatus?: AgentStatusState;
    readonly turn?: number;
    readonly tmuxSessionName?: string;
    readonly resumeRecord?: Osc7577Record;
    readonly createdAt?: number;
    readonly scrollback?: string;
  }): PersistedPtySession {
    const existing = this.sessions.get(input.id);
    const ts = this.now();
    const resolvedResume = input.resumeRecord ?? existing?.resumeRecord;
    const record: PersistedPtySession = {
      id: input.id,
      projectId: input.projectId,
      cwd: input.cwd,
      command: input.command,
      args: [...(input.args ?? existing?.args ?? [])],
      harness: input.harness ?? existing?.harness ?? "shell",
      scrollback: sliceTailUtf8Safe(
        scrubSecrets(input.scrollback ?? existing?.scrollback ?? ""),
        PTY_SCROLLBACK_MAX_BYTES,
      ),
      lastStatus: input.lastStatus ?? existing?.lastStatus ?? "idle",
      turn: input.turn ?? existing?.turn ?? 0,
      ...(input.tmuxSessionName !== undefined
        ? { tmuxSessionName: input.tmuxSessionName }
        : existing?.tmuxSessionName !== undefined
          ? { tmuxSessionName: existing.tmuxSessionName }
          : {}),
      ...(resolvedResume !== undefined ? { resumeRecord: resolvedResume } : {}),
      createdAt: input.createdAt ?? existing?.createdAt ?? ts,
      updatedAt: ts,
    };
    this.sessions.set(input.id, record);
    this.scheduleFlush();
    return record;
  }

  appendScrollback(sessionId: string, chunk: string): void {
    if (chunk.length === 0) return;
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    const nextScrollback = sliceTailUtf8Safe(existing.scrollback + scrubSecrets(chunk), PTY_SCROLLBACK_MAX_BYTES);
    this.sessions.set(sessionId, {
      ...existing,
      scrollback: nextScrollback,
      updatedAt: this.now(),
    });
    this.scheduleFlush();
  }

  updateStatus(sessionId: string, lastStatus: AgentStatusState, turn: number): void {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    if (existing.lastStatus === lastStatus && existing.turn === turn) return;
    this.sessions.set(sessionId, {
      ...existing,
      lastStatus,
      turn,
      updatedAt: this.now(),
    });
    this.scheduleFlush();
  }

  updateResumeRecord(sessionId: string, resumeRecord: Osc7577Record | null): void {
    const existing = this.sessions.get(sessionId);
    if (!existing) return;
    const next: PersistedPtySession = {
      id: existing.id,
      projectId: existing.projectId,
      cwd: existing.cwd,
      command: existing.command,
      args: existing.args,
      harness: existing.harness,
      scrollback: existing.scrollback,
      lastStatus: existing.lastStatus,
      turn: existing.turn,
      ...(existing.tmuxSessionName !== undefined ? { tmuxSessionName: existing.tmuxSessionName } : {}),
      ...(resumeRecord !== null
        ? {
            resumeRecord: {
              pid: resumeRecord.pid,
              time: resumeRecord.time,
              argv: [...resumeRecord.argv],
              ...(resumeRecord.cwd !== undefined ? { cwd: resumeRecord.cwd } : {}),
              receivedAt: resumeRecord.receivedAt,
              safeDisplayCommand: escapeDisplayCommand(resumeRecord.argv),
            },
          }
        : {}),
      createdAt: existing.createdAt,
      updatedAt: this.now(),
    };
    this.sessions.set(sessionId, next);
    this.scheduleFlush();
  }

  removeSession(sessionId: string): void {
    if (!this.sessions.delete(sessionId)) return;
    this.scheduleFlush();
  }

  getSession(sessionId: string): PersistedPtySession | null {
    return this.sessions.get(sessionId) ?? null;
  }

  listSessions(): readonly PersistedPtySession[] {
    return [...this.sessions.values()];
  }

  loadFromDisk(): readonly PersistedPtySession[] {
    if (!existsSync(this.statePath)) return [];
    try {
      const raw = readFileSync(this.statePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || !Array.isArray(parsed.sessions)) return [];
      this.sessions.clear();
      for (const item of parsed.sessions) {
        if (!isRecord(item)) continue;
        if (typeof item.id !== "string" || item.id.length === 0) continue;
        if (typeof item.projectId !== "string" || typeof item.cwd !== "string") continue;
        const command = typeof item.command === "string" ? item.command : "";
        const args = Array.isArray(item.args)
          ? item.args.filter((a): a is string => typeof a === "string")
          : [];
        const harness = typeof item.harness === "string" ? item.harness : "shell";
        const scrollback =
          typeof item.scrollback === "string"
            ? sliceTailUtf8Safe(scrubSecrets(item.scrollback), PTY_SCROLLBACK_MAX_BYTES)
            : "";
        const lastStatus: AgentStatusState = isValidStatusState(item.lastStatus) ? item.lastStatus : "idle";
        const turn = typeof item.turn === "number" && Number.isFinite(item.turn) && item.turn >= 0 ? Math.floor(item.turn) : 0;
        const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : this.now();
        const updatedAt = typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt;
        const tmuxSessionName =
          typeof item.tmuxSessionName === "string" && item.tmuxSessionName.length > 0 ? item.tmuxSessionName : undefined;
        const resumeRecord: Osc7577Record | undefined = isValidPersistedOsc7577Record(item.resumeRecord)
          ? {
              pid: item.resumeRecord.pid,
              time: item.resumeRecord.time,
              argv: [...item.resumeRecord.argv],
              ...(item.resumeRecord.cwd !== undefined ? { cwd: item.resumeRecord.cwd } : {}),
              receivedAt: item.resumeRecord.receivedAt,
              safeDisplayCommand: escapeDisplayCommand(item.resumeRecord.argv),
            }
          : undefined;

        this.sessions.set(item.id, {
          id: item.id,
          projectId: item.projectId,
          cwd: item.cwd,
          command,
          args,
          harness,
          scrollback,
          lastStatus,
          turn,
          ...(tmuxSessionName !== undefined ? { tmuxSessionName } : {}),
          ...(resumeRecord !== undefined ? { resumeRecord } : {}),
          createdAt,
          updatedAt,
        });
      }
      return this.listSessions();
    } catch {
      return [];
    }
  }

  flushSync(): void {
    this.cancelFlushFiber();
    this.dirty = false;
    const dir = dirname(this.statePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload: PersistedPtyStateFile = {
      version: PTY_STATE_VERSION,
      updatedAt: this.now(),
      sessions: [...this.sessions.values()],
    };
    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = `${this.statePath}.tmp.${String(process.pid)}.${randomBytes(4).toString("hex")}`;
    try {
      writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
      try {
        chmodSync(tmpPath, 0o600);
      } catch {
        return;
      }
      renameSync(tmpPath, this.statePath);
    } catch (error) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        throw error;
      }
      throw error;
    }
  }

  dispose(): void {
    this.cancelFlushFiber();
    if (this.dirty) {
      try {
        this.flushSync();
      } catch {
        this.dirty = false;
      }
    }
  }

  private cancelFlushFiber(): void {
    if (this.flushFiber !== null) {
      const fiber = this.flushFiber;
      this.flushFiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushDebounceMs <= 0) {
      try {
        this.flushSync();
      } catch {
        return;
      }
      return;
    }
    if (this.flushFiber !== null) return;
    this.flushFiber = Effect.runFork(
      Effect.sleep(Duration.millis(this.flushDebounceMs)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            this.flushFiber = null;
            if (this.dirty) {
              try {
                this.flushSync();
              } catch {
                return;
              }
            }
          }),
        ),
      ),
    );
  }
}
