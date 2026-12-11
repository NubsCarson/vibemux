// spec/core/session.md, "Projects own one canonical root session and zero or more child sessions"
import { Duration, Effect, Fiber } from "effect";
import type { SessionStreamEvent } from "./types.vibe";

export function sleepMs(ms: number): Promise<void> {
  return Effect.runPromise(Effect.sleep(Duration.millis(Math.max(0, ms))));
}

export interface FairStreamSchedulerOptions {
  readonly quantumMs?: number;
  readonly maxCharsPerQuantum?: number;
  readonly maxBufferedChars?: number;
  readonly onEmit: (sessionId: string, event: SessionStreamEvent) => void;
}

interface PendingSessionQueue {
  text: string;
  seq: number;
  oscState: SessionStreamEvent["oscState"];
  status: SessionStreamEvent["status"];
  oscMessage: string;
  droppedChars: number;
}

const DEFAULT_QUANTUM_MS = 16;
const DEFAULT_MAX_CHARS_PER_QUANTUM = 16 * 1024;
const DEFAULT_MAX_BUFFERED_CHARS = 256 * 1024;

function sliceHeadUtf8Safe(text: string, maxChars: number): { readonly head: string; readonly rest: string } {
  if (text.length <= maxChars) return { head: text, rest: "" };
  let cut = maxChars;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff && cut > 1) {
    cut -= 1;
  }
  return { head: text.slice(0, cut), rest: text.slice(cut) };
}

function sliceTailUtf8Safe(text: string, maxChars: number): { readonly tail: string; readonly dropped: number } {
  if (text.length <= maxChars) return { tail: text, dropped: 0 };
  let start = text.length - maxChars;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff && start + 1 < text.length) {
    start += 1;
  }
  return { tail: text.slice(start), dropped: start };
}

export class FairStreamScheduler {
  private readonly quantumMs: number;
  private readonly maxCharsPerQuantum: number;
  private readonly maxBufferedChars: number;
  private readonly onEmit: (sessionId: string, event: SessionStreamEvent) => void;
  private readonly queues = new Map<string, PendingSessionQueue>();
  private readonly order: string[] = [];
  private cursor = 0;
  private tickFiber: Fiber.Fiber<void, never> | null = null;
  private disposed = false;

  constructor(options: FairStreamSchedulerOptions) {
    this.quantumMs = Math.max(1, Math.floor(options.quantumMs ?? DEFAULT_QUANTUM_MS));
    this.maxCharsPerQuantum = Math.max(64, Math.floor(options.maxCharsPerQuantum ?? DEFAULT_MAX_CHARS_PER_QUANTUM));
    this.maxBufferedChars = Math.max(
      this.maxCharsPerQuantum,
      Math.floor(options.maxBufferedChars ?? DEFAULT_MAX_BUFFERED_CHARS),
    );
    this.onEmit = options.onEmit;
  }

  enqueue(sessionId: string, event: SessionStreamEvent): void {
    if (this.disposed) return;
    let entry = this.queues.get(sessionId);
    if (!entry) {
      entry = {
        text: event.text,
        seq: event.seq,
        oscState: event.oscState,
        status: event.status,
        oscMessage: event.oscMessage,
        droppedChars: 0,
      };
      this.queues.set(sessionId, entry);
      this.order.push(sessionId);
    } else {
      entry.text += event.text;
      if (event.seq > entry.seq) entry.seq = event.seq;
      entry.oscState = event.oscState;
      entry.status = event.status;
      entry.oscMessage = event.oscMessage;
    }

    if (entry.text.length > this.maxBufferedChars) {
      const trimmed = sliceTailUtf8Safe(entry.text, this.maxBufferedChars);
      entry.text = trimmed.tail;
      entry.droppedChars += trimmed.dropped;
    }

    this.ensureTickScheduled();
  }

  drainQuantum(): number {
    if (this.order.length === 0) return 0;
    const count = this.order.length;
    const startIdx = this.cursor % count;
    const batchOrder: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const id = this.order[(startIdx + i) % count];
      if (id !== undefined) batchOrder.push(id);
    }
    this.cursor = (startIdx + 1) % count;

    let emitted = 0;
    for (const sessionId of batchOrder) {
      const entry = this.queues.get(sessionId);
      if (!entry) continue;
      const { head, rest } = sliceHeadUtf8Safe(entry.text, this.maxCharsPerQuantum);
      const prefix =
        entry.droppedChars > 0
          ? `[vibemux: throttled ${String(entry.droppedChars)} chars from noisy stream]\n`
          : "";
      entry.droppedChars = 0;
      const payloadText = prefix + head;
      if (rest.length === 0) {
        this.removeSessionEntry(sessionId);
      } else {
        entry.text = rest;
      }
      emitted += 1;
      this.onEmit(sessionId, {
        seq: entry.seq,
        text: payloadText,
        oscState: entry.oscState,
        status: entry.status,
        oscMessage: entry.oscMessage,
      });
    }
    return emitted;
  }

  flushSession(sessionId: string): void {
    const entry = this.queues.get(sessionId);
    if (!entry) return;
    this.removeSessionEntry(sessionId);
    const prefix =
      entry.droppedChars > 0
        ? `[vibemux: throttled ${String(entry.droppedChars)} chars from noisy stream]\n`
        : "";
    this.onEmit(sessionId, {
      seq: entry.seq,
      text: prefix + entry.text,
      oscState: entry.oscState,
      status: entry.status,
      oscMessage: entry.oscMessage,
    });
    if (this.queues.size === 0) {
      this.cancelTick();
    }
  }

  flushAll(): void {
    for (const sessionId of [...this.order]) {
      this.flushSession(sessionId);
    }
  }

  pendingSessionCount(): number {
    return this.queues.size;
  }

  pendingChars(sessionId: string): number {
    return this.queues.get(sessionId)?.text.length ?? 0;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTick();
    this.queues.clear();
    this.order.length = 0;
  }

  private removeSessionEntry(sessionId: string): void {
    this.queues.delete(sessionId);
    const idx = this.order.indexOf(sessionId);
    if (idx >= 0) {
      this.order.splice(idx, 1);
      if (this.order.length === 0) {
        this.cursor = 0;
      } else if (idx < this.cursor) {
        this.cursor = Math.max(0, this.cursor - 1);
      } else {
        this.cursor = this.cursor % this.order.length;
      }
    }
  }

  private cancelTick(): void {
    if (this.tickFiber !== null) {
      const fiber = this.tickFiber;
      this.tickFiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  }

  private ensureTickScheduled(): void {
    if (this.disposed || this.tickFiber !== null || this.queues.size === 0) return;
    this.tickFiber = Effect.runFork(
      Effect.sleep(Duration.millis(this.quantumMs)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            this.tickFiber = null;
            if (this.disposed) return;
            this.drainQuantum();
            if (this.queues.size > 0) {
              this.ensureTickScheduled();
            }
          }),
        ),
      ),
    );
  }
}
