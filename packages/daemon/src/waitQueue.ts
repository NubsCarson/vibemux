import { Duration, Effect, Fiber } from "effect";
import type { AgentStatusChangeEvent, AgentStatusEngine, AgentStatusState } from "./statusEngine.ts";

export const MAX_WAIT_TIMEOUT_MS = 180_000;
export const DEFAULT_WAIT_TIMEOUT_MS = 180_000;
const SEEN_MAX_CHARS = 64 * 1024;

export type WaitReason = "status" | "exit" | "output" | "timeout" | "children" | "message" | "running";

export interface WaitSpec {
  readonly afterTurn?: number;
  readonly output?: string;
  readonly children?: boolean;
  readonly timeoutMs?: number;
  readonly waiterSessionId?: string;
  readonly signal?: AbortSignal;
}

export interface WaitResult {
  readonly sessionId: string;
  readonly ended: boolean;
  readonly reason: WaitReason;
  readonly status: AgentStatusState | null;
  readonly turn: number;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly children: readonly WaitResult[];
  readonly from?: string | null;
}

export interface WaitSessionStateInfo {
  readonly sessionId: string;
  readonly alive: boolean;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly childIds: readonly string[];
}

export interface WaitQueueDeps {
  readonly statusEngine: AgentStatusEngine;
  readonly getSessionInfo: (sessionId: string) => WaitSessionStateInfo | null;
  readonly onActiveCountChange?: (activeCount: number) => void;
}

function isStuck(state: AgentStatusState | null): boolean {
  return state === "blocked" || state === "error";
}

export function statusEndsWait(prev: AgentStatusState | null, next: AgentStatusState | null): boolean {
  return next !== "working" && (prev === "working" || next !== prev);
}

export function stripEscapeSequences(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code !== 0x1b) {
      if (code >= 0x20 || code === 0x0a) {
        if (code !== 0x7f) {
          out += text[i];
        }
      }
      i += 1;
      continue;
    }
    const next = i + 1 < text.length ? text.charCodeAt(i + 1) : -1;
    if (next === 0x5b) {
      i += 2;
      while (i < text.length) {
        const c = text.charCodeAt(i);
        i += 1;
        if (c >= 0x40 && c <= 0x7e) break;
      }
      continue;
    }
    if (next === 0x5d || next === 0x50 || next === 0x5f) {
      i += 2;
      while (i < text.length) {
        const c = text.charCodeAt(i);
        if (c === 0x07) {
          i += 1;
          break;
        }
        if (c === 0x1b && i + 1 < text.length && text.charCodeAt(i + 1) === 0x5c) {
          i += 2;
          break;
        }
        i += 1;
      }
      continue;
    }
    i += next === -1 ? 1 : 2;
  }
  return out;
}

export class Utf8BoundaryStripper {
  private held: Buffer = Buffer.alloc(0);

  push(chunk: Buffer | Uint8Array): string {
    const combined = this.held.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.held, chunk]);
    const splitAt = findIncompleteUtf8TailIndex(combined);
    const complete = combined.subarray(0, splitAt);
    this.held = splitAt < combined.length ? Buffer.from(combined.subarray(splitAt)) : Buffer.alloc(0);
    return stripEscapeSequences(complete.toString("utf8"));
  }

  hasHeld(): boolean {
    return this.held.length > 0;
  }

  flush(): string {
    if (this.held.length === 0) return "";
    const text = stripEscapeSequences(this.held.toString("utf8"));
    this.held = Buffer.alloc(0);
    return text;
  }
}

function findIncompleteUtf8TailIndex(buf: Buffer): number {
  const len = buf.length;
  const startMin = Math.max(0, len - 3);
  for (let at = startMin; at < len; at += 1) {
    const b0 = buf[at] ?? 0;
    const rem = len - at;
    if (b0 >= 0xc2 && b0 <= 0xdf) {
      if (rem < 2) return at;
      continue;
    }
    if (b0 >= 0xe0 && b0 <= 0xef) {
      if (rem < 3) {
        if (rem === 2) {
          const b1 = buf[at + 1] ?? 0;
          if (!isValidSecondByte3(b0, b1)) continue;
        }
        return at;
      }
      continue;
    }
    if (b0 >= 0xf0 && b0 <= 0xf4) {
      if (rem < 4) {
        if (rem >= 2 && !isValidSecondByte4(b0, buf[at + 1] ?? 0)) continue;
        if (rem === 3 && !isContinuationByte(buf[at + 2] ?? 0)) continue;
        return at;
      }
    }
  }
  return len;
}

function isContinuationByte(b: number): boolean {
  return (b & 0xc0) === 0x80;
}

function isValidSecondByte3(b0: number, b1: number): boolean {
  if (b0 === 0xe0) return b1 >= 0xa0 && b1 <= 0xbf;
  if (b0 === 0xed) return b1 >= 0x80 && b1 <= 0x9f;
  return isContinuationByte(b1);
}

function isValidSecondByte4(b0: number, b1: number): boolean {
  if (b0 === 0xf0) return b1 >= 0x90 && b1 <= 0xbf;
  if (b0 === 0xf4) return b1 >= 0x80 && b1 <= 0x8f;
  return isContinuationByte(b1);
}

interface ActiveExitEvent {
  readonly sessionId: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
}

export class AgentWaitQueue {
  private readonly deps: WaitQueueDeps;
  private readonly outputWatchers = new Map<string, Set<(chunk: Buffer) => void>>();
  private readonly exitWatchers = new Map<string, Set<(ev: ActiveExitEvent) => void>>();
  private readonly messageWatchers = new Map<string, Set<(from: string | null) => void>>();
  private readonly pendingMessages = new Map<string, string | null>();
  private activeWaitCount = 0;

  constructor(deps: WaitQueueDeps) {
    this.deps = deps;
  }

  getActiveWaitCount(): number {
    return this.activeWaitCount;
  }

  private bumpActiveWaits(delta: 1 | -1): void {
    this.activeWaitCount = Math.max(0, this.activeWaitCount + delta);
    this.deps.onActiveCountChange?.(this.activeWaitCount);
  }

  notifyOutput(sessionId: string, chunk: Buffer | string): void {
    const watchers = this.outputWatchers.get(sessionId);
    if (!watchers || watchers.size === 0) return;
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    for (const cb of [...watchers]) {
      try {
        cb(buf);
      } catch {
        continue;
      }
    }
  }

  notifyExit(sessionId: string, exitCode: number | null, signal: string | null): void {
    const watchers = this.exitWatchers.get(sessionId);
    if (!watchers || watchers.size === 0) return;
    const event: ActiveExitEvent = { sessionId, exitCode, signal };
    for (const cb of [...watchers]) {
      try {
        cb(event);
      } catch {
        continue;
      }
    }
  }

  notifyMessage(targetSessionId: string, from: string | null): void {
    const watchers = this.messageWatchers.get(targetSessionId);
    if (watchers && watchers.size > 0) {
      for (const cb of [...watchers]) {
        try {
          cb(from);
        } catch {
          continue;
        }
      }
      return;
    }
    this.pendingMessages.set(targetSessionId, from);
  }

  consumePendingMessage(waiterSessionId: string): { readonly hasMessage: boolean; readonly from: string | null } {
    if (!this.pendingMessages.has(waiterSessionId)) {
      return { hasMessage: false, from: null };
    }
    const from = this.pendingMessages.get(waiterSessionId) ?? null;
    this.pendingMessages.delete(waiterSessionId);
    return { hasMessage: true, from };
  }

  private buildResult(
    sessionId: string,
    ended: boolean,
    reason: WaitReason,
    statusOverride?: AgentStatusState | null,
    extra?: {
      readonly exitCode?: number | null;
      readonly signal?: string | null;
      readonly children?: readonly WaitResult[];
      readonly from?: string | null;
      readonly minTurn?: number;
    },
  ): WaitResult {
    const snap = this.deps.statusEngine.getStatus(sessionId);
    const info = this.deps.getSessionInfo(sessionId);
    const status = statusOverride !== undefined ? statusOverride : (snap?.state ?? null);
    const turn = Math.max(snap?.turn ?? 0, extra?.minTurn ?? 0);
    return {
      sessionId,
      ended,
      reason,
      status,
      turn,
      exitCode: extra?.exitCode !== undefined ? extra.exitCode : (info?.exitCode ?? null),
      signal: extra?.signal !== undefined ? extra.signal : (info?.signal ?? null),
      children: extra?.children ?? [],
      ...(extra?.from !== undefined ? { from: extra.from } : {}),
    };
  }

  async wait(sessionId: string, spec: WaitSpec = {}): Promise<WaitResult> {
    const clampedTimeout = Math.max(
      1,
      Math.min(MAX_WAIT_TIMEOUT_MS, Math.floor(spec.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)),
    );

    if (spec.children) {
      return this.waitForChildren(sessionId, clampedTimeout, spec.waiterSessionId, spec.signal);
    }

    const startInfo = this.deps.getSessionInfo(sessionId);
    const startSnap = this.deps.statusEngine.getStatus(sessionId);
    if (!startInfo || !startInfo.alive) {
      return this.buildResult(sessionId, true, "exit");
    }

    const startTurn = startSnap?.turn ?? 0;
    const startState: AgentStatusState | null = startSnap?.state ?? null;

    if (spec.afterTurn !== undefined && startTurn > spec.afterTurn) {
      return this.buildResult(sessionId, true, "status");
    }

    if (spec.waiterSessionId !== undefined) {
      const pendingMsg = this.consumePendingMessage(spec.waiterSessionId);
      if (pendingMsg.hasMessage) {
        return this.buildResult(sessionId, false, "message", undefined, { from: pendingMsg.from });
      }
    }

    const pendingAfterTurn = spec.afterTurn !== undefined && !isStuck(startState);
    const alreadyDone =
      spec.output !== undefined
        ? isStuck(startState)
        : Boolean(startSnap?.reported || startSnap?.source === "structured" || startSnap?.source === "heuristic") &&
          !pendingAfterTurn &&
          statusEndsWait("working", startState);

    if (alreadyDone) {
      return this.buildResult(sessionId, true, "status");
    }

    return new Promise<WaitResult>((resolve) => {
      let settled = false;
      this.bumpActiveWaits(1);
      let prevState: AgentStatusState | null = startState;
      const stripper = new Utf8BoundaryStripper();
      let seen = "";

      const finish = (result: WaitResult): void => {
        if (settled) return;
        settled = true;
        this.bumpActiveWaits(-1);
        void Effect.runPromise(Fiber.interrupt(timerFiber));
        unsubStatus();
        removeExitWatcher();
        removeOutputWatcher();
        removeMessageWatcher();
        spec.signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };

      const onAbort = (): void => {
        finish(this.buildResult(sessionId, false, "timeout"));
      };

      const timerFiber = Effect.runFork(
        Effect.sleep(Duration.millis(clampedTimeout)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              finish(this.buildResult(sessionId, false, "timeout"));
            }),
          ),
        ),
      );

      const unsubStatus = this.deps.statusEngine.subscribe((event: AgentStatusChangeEvent) => {
        if (event.sessionId !== sessionId) return;
        const nextState = event.change.state;
        const shouldStop =
          spec.output !== undefined
            ? isStuck(nextState)
            : statusEndsWait(prevState, nextState);

        const stillAlive = this.deps.getSessionInfo(sessionId)?.alive ?? false;
        if (shouldStop && !(nextState === null && !stillAlive)) {
          finish(this.buildResult(sessionId, true, "status", nextState, { minTurn: startTurn }));
          return;
        }
        prevState = nextState;
      });

      const onExit = (ev: ActiveExitEvent): void => {
        finish(
          this.buildResult(sessionId, true, "exit", null, {
            exitCode: ev.exitCode,
            signal: ev.signal,
            minTurn: startTurn,
          }),
        );
      };
      let exitSet = this.exitWatchers.get(sessionId);
      if (!exitSet) {
        exitSet = new Set();
        this.exitWatchers.set(sessionId, exitSet);
      }
      exitSet.add(onExit);
      const removeExitWatcher = (): void => {
        const set = this.exitWatchers.get(sessionId);
        if (!set) return;
        set.delete(onExit);
        if (set.size === 0) this.exitWatchers.delete(sessionId);
      };

      let removeOutputWatcher = (): void => undefined;
      if (spec.output !== undefined) {
        const needle = spec.output;
        const onOutput = (chunk: Buffer): void => {
          seen += stripper.push(chunk);
          if (seen.includes(needle)) {
            finish(this.buildResult(sessionId, true, "output", undefined, { minTurn: startTurn }));
            return;
          }
          if (seen.length > SEEN_MAX_CHARS) {
            seen = seen.slice(seen.length - Math.floor(SEEN_MAX_CHARS / 2));
          }
        };
        let outSet = this.outputWatchers.get(sessionId);
        if (!outSet) {
          outSet = new Set();
          this.outputWatchers.set(sessionId, outSet);
        }
        outSet.add(onOutput);
        removeOutputWatcher = (): void => {
          const set = this.outputWatchers.get(sessionId);
          if (!set) return;
          set.delete(onOutput);
          if (set.size === 0) this.outputWatchers.delete(sessionId);
        };
      }

      let removeMessageWatcher = (): void => undefined;
      if (spec.waiterSessionId !== undefined) {
        const waiterId = spec.waiterSessionId;
        const onMessage = (from: string | null): void => {
          finish(this.buildResult(sessionId, false, "message", undefined, { from, minTurn: startTurn }));
        };
        let msgSet = this.messageWatchers.get(waiterId);
        if (!msgSet) {
          msgSet = new Set();
          this.messageWatchers.set(waiterId, msgSet);
        }
        msgSet.add(onMessage);
        removeMessageWatcher = (): void => {
          const set = this.messageWatchers.get(waiterId);
          if (!set) return;
          set.delete(onMessage);
          if (set.size === 0) this.messageWatchers.delete(waiterId);
        };
      }

      if (spec.signal) {
        if (spec.signal.aborted) {
          onAbort();
          return;
        }
        spec.signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  private async waitForChildren(
    parentSessionId: string,
    timeoutMs: number,
    waiterSessionId?: string,
    signal?: AbortSignal,
  ): Promise<WaitResult> {
    const info = this.deps.getSessionInfo(parentSessionId);
    const childIds = info?.childIds ?? [];

    const snapshotChildren = (): WaitResult[] =>
      childIds.map((childId) => {
        const childInfo = this.deps.getSessionInfo(childId);
        const childSnap = this.deps.statusEngine.getStatus(childId);
        if (!childInfo || !childInfo.alive) {
          return this.buildResult(childId, true, "exit");
        }
        const st = childSnap?.state ?? "idle";
        if (st === "working") {
          return this.buildResult(childId, false, "running", st);
        }
        return this.buildResult(childId, true, "status", st);
      });

    const busyChildren = (): string[] =>
      childIds.filter((childId) => {
        const childInfo = this.deps.getSessionInfo(childId);
        if (!childInfo || !childInfo.alive) return false;
        const childSnap = this.deps.statusEngine.getStatus(childId);
        return (childSnap?.state ?? "idle") === "working";
      });

    if (waiterSessionId !== undefined) {
      const pendingMsg = this.consumePendingMessage(waiterSessionId);
      if (pendingMsg.hasMessage) {
        return this.buildResult(parentSessionId, false, "message", undefined, {
          from: pendingMsg.from,
          children: snapshotChildren(),
        });
      }
    }

    if (busyChildren().length === 0) {
      return this.buildResult(parentSessionId, true, "children", undefined, {
        children: snapshotChildren(),
      });
    }

    return new Promise<WaitResult>((resolve) => {
      let settled = false;
      this.bumpActiveWaits(1);
      const childSet = new Set(childIds);

      const finish = (ended: boolean, reason: WaitReason, from?: string | null): void => {
        if (settled) return;
        settled = true;
        this.bumpActiveWaits(-1);
        void Effect.runPromise(Fiber.interrupt(timerFiber));
        unsubStatus();
        for (const rm of exitCleanups) rm();
        removeMessageWatcher();
        signal?.removeEventListener("abort", onAbort);
        resolve(
          this.buildResult(parentSessionId, ended, reason, undefined, {
            children: snapshotChildren(),
            ...(from !== undefined ? { from } : {}),
          }),
        );
      };

      const checkDone = (): void => {
        if (busyChildren().length === 0) {
          finish(true, "children");
        }
      };

      const onAbort = (): void => finish(false, "timeout");
      const timerFiber = Effect.runFork(
        Effect.sleep(Duration.millis(timeoutMs)).pipe(
          Effect.andThen(
            Effect.sync(() => {
              finish(false, "timeout");
            }),
          ),
        ),
      );

      const unsubStatus = this.deps.statusEngine.subscribe((event) => {
        if (!childSet.has(event.sessionId)) return;
        if (event.change.state !== "working") {
          checkDone();
        }
      });

      const exitCleanups: Array<() => void> = [];
      for (const childId of childIds) {
        const onExit = (): void => checkDone();
        let set = this.exitWatchers.get(childId);
        if (!set) {
          set = new Set();
          this.exitWatchers.set(childId, set);
        }
        set.add(onExit);
        exitCleanups.push(() => {
          const s = this.exitWatchers.get(childId);
          if (!s) return;
          s.delete(onExit);
          if (s.size === 0) this.exitWatchers.delete(childId);
        });
      }

      let removeMessageWatcher = (): void => undefined;
      if (waiterSessionId !== undefined) {
        const onMessage = (from: string | null): void => finish(false, "message", from);
        let msgSet = this.messageWatchers.get(waiterSessionId);
        if (!msgSet) {
          msgSet = new Set();
          this.messageWatchers.set(waiterSessionId, msgSet);
        }
        msgSet.add(onMessage);
        removeMessageWatcher = (): void => {
          const set = this.messageWatchers.get(waiterSessionId);
          if (!set) return;
          set.delete(onMessage);
          if (set.size === 0) this.messageWatchers.delete(waiterSessionId);
        };
      }

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }
}
