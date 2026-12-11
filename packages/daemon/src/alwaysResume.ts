// spec/core/ops.md, "Always-resume configuration and triggering stay opt-in and strictly bounded"
import { Duration, Effect, Fiber } from "effect";
import { isAutoResumeAllowed, validMaxResumeAttempts } from "@vibemux/core";

export type AlwaysResumeStatus = "idle" | "watching" | "scheduled" | "resuming" | "exhausted";
export type AlwaysResumeTriggerKind = "api_5xx" | "usage_limit_reset";

export interface AlwaysResumeState {
  readonly enabled: boolean;
  readonly status: AlwaysResumeStatus;
  readonly reason: string | null;
  readonly nextAttemptAt: number | null;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly lastTriggerAt: number | null;
  readonly lastResumedAt: number | null;
}

export interface AlwaysResumeDetection {
  readonly detected: boolean;
  readonly kind?: AlwaysResumeTriggerKind;
  readonly delayMs: number;
  readonly summary?: string;
}

export interface AlwaysResumeWatchdogOptions {
  readonly defaultMaxAttempts?: number;
  readonly baseBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly now?: () => number;
  readonly onResume: (sessionId: string, reason: AlwaysResumeTriggerKind) => Promise<void>;
  readonly onStateChange?: (sessionId: string, state: AlwaysResumeState) => void;
}

interface InternalResumeEntry {
  enabled: boolean;
  status: AlwaysResumeStatus;
  reason: string | null;
  nextAttemptAt: number | null;
  attempts: number;
  maxAttempts: number;
  lastTriggerAt: number | null;
  lastResumedAt: number | null;
  fiber: Fiber.Fiber<void, never> | null;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_BACKOFF_MS = 5_000;
const DEFAULT_MAX_BACKOFF_MS = 30 * 60 * 1000;

const API_5XX_RE =
  /(?:\b(?:http|status|error|api)\s*[:=]?\s*(?:500|502|503|504|529)\b|\b(?:internal server error|bad gateway|service unavailable|gateway timeout|overloaded_error|api_error|an error occurred while processing|server had an error|ECONNRESET|ETIMEDOUT)\b)/i;

const USAGE_LIMIT_RESET_RE =
  /(?:\b(?:usage limit|5[- ]?hour limit|rate limit|quota exceeded|limit reached)\b|\bresets?\s+(?:at|in)\s+(?:\d|[a-z])|\btry again in\s+\d+\s*(?:s|sec|second|m|min|minute|h|hr|hour))/i;

const TRY_AGAIN_DURATION_RE =
  /\b(?:try again|resets?|wait|retry)\s+(?:in|after)?\s*:?\s*(?:(\d+)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+)\s*(?:m|min|mins|minute|minutes))?\s*(?:(\d+)\s*(?:s|sec|secs|second|seconds))?\b/i;

const RETRY_AFTER_SEC_RE = /\bretry[- ]after\s*:?\s*(\d+)\b/i;

export function detectAutoResumeCondition(text: string, baseBackoffMs = DEFAULT_BASE_BACKOFF_MS): AlwaysResumeDetection {
  if (text.trim().length === 0) {
    return { detected: false, delayMs: 0 };
  }
  const retryAfterMatch = RETRY_AFTER_SEC_RE.exec(text);
  const retryAfterSec = retryAfterMatch?.[1] ? Number.parseInt(retryAfterMatch[1], 10) : 0;

  let parsedDurationMs = 0;
  const durMatch = TRY_AGAIN_DURATION_RE.exec(text);
  if (durMatch) {
    const hrs = durMatch[1] ? Number.parseInt(durMatch[1], 10) : 0;
    const mins = durMatch[2] ? Number.parseInt(durMatch[2], 10) : 0;
    const secs = durMatch[3] ? Number.parseInt(durMatch[3], 10) : 0;
    const total = (hrs * 3600 + mins * 60 + secs) * 1000;
    if (total > 0) parsedDurationMs = total;
  }

  if (USAGE_LIMIT_RESET_RE.test(text)) {
    const rawDelay = retryAfterSec > 0 ? retryAfterSec * 1000 : parsedDurationMs > 0 ? parsedDurationMs : 60_000;
    const delayMs = Math.max(1_000, Math.min(DEFAULT_MAX_BACKOFF_MS, rawDelay));
    return {
      detected: true,
      kind: "usage_limit_reset",
      delayMs,
      summary: "Usage limit reset window detected",
    };
  }

  if (API_5XX_RE.test(text)) {
    const rawDelay = retryAfterSec > 0 ? retryAfterSec * 1000 : parsedDurationMs > 0 ? parsedDurationMs : baseBackoffMs;
    const delayMs = Math.max(1_000, Math.min(DEFAULT_MAX_BACKOFF_MS, rawDelay));
    return {
      detected: true,
      kind: "api_5xx",
      delayMs,
      summary: "Transient API 5xx / network error detected",
    };
  }

  return { detected: false, delayMs: 0 };
}

export class AlwaysResumeWatchdog {
  private readonly entries = new Map<string, InternalResumeEntry>();
  private readonly defaultMaxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly now: () => number;
  private readonly onResume: (sessionId: string, reason: AlwaysResumeTriggerKind) => Promise<void>;
  private readonly onStateChange?: (sessionId: string, state: AlwaysResumeState) => void;
  private disposed = false;

  constructor(options: AlwaysResumeWatchdogOptions) {
    const rawMax = options.defaultMaxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.defaultMaxAttempts = validMaxResumeAttempts(rawMax) ? rawMax : DEFAULT_MAX_ATTEMPTS;
    this.baseBackoffMs = Math.max(25, Math.floor(options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS));
    this.maxBackoffMs = Math.max(this.baseBackoffMs, Math.floor(options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS));
    this.now = options.now ?? (() => Date.now());
    this.onResume = options.onResume;
    this.onStateChange = options.onStateChange;
  }

  private snapshot(entry: InternalResumeEntry): AlwaysResumeState {
    return {
      enabled: entry.enabled,
      status: entry.status,
      reason: entry.reason,
      nextAttemptAt: entry.nextAttemptAt,
      attempts: entry.attempts,
      maxAttempts: entry.maxAttempts,
      lastTriggerAt: entry.lastTriggerAt,
      lastResumedAt: entry.lastResumedAt,
    };
  }

  getState(sessionId: string): AlwaysResumeState {
    const entry = this.entries.get(sessionId);
    if (!entry) {
      return {
        enabled: false,
        status: "idle",
        reason: null,
        nextAttemptAt: null,
        attempts: 0,
        maxAttempts: this.defaultMaxAttempts,
        lastTriggerAt: null,
        lastResumedAt: null,
      };
    }
    return this.snapshot(entry);
  }

  configure(sessionId: string, enabled: boolean, maxAttempts?: number): AlwaysResumeState {
    const existing = this.entries.get(sessionId);
    const resolvedMax =
      maxAttempts !== undefined && validMaxResumeAttempts(maxAttempts)
        ? Math.floor(maxAttempts)
        : existing?.maxAttempts ?? this.defaultMaxAttempts;
    if (existing) {
      if (!enabled) {
        this.cancelFiber(existing);
      }
      existing.enabled = enabled;
      existing.maxAttempts = resolvedMax;
      if (!enabled) {
        existing.status = "idle";
        existing.reason = null;
        existing.nextAttemptAt = null;
        existing.attempts = 0;
      } else {
        existing.attempts = Math.min(existing.attempts, resolvedMax);
        if (existing.status === "idle") {
          existing.status = "watching";
        }
      }
      const state = this.snapshot(existing);
      this.onStateChange?.(sessionId, state);
      return state;
    }
    const created: InternalResumeEntry = {
      enabled,
      status: enabled ? "watching" : "idle",
      reason: null,
      nextAttemptAt: null,
      attempts: 0,
      maxAttempts: resolvedMax,
      lastTriggerAt: null,
      lastResumedAt: null,
      fiber: null,
    };
    this.entries.set(sessionId, created);
    const state = this.snapshot(created);
    this.onStateChange?.(sessionId, state);
    return state;
  }

  noteHealthyProgress(sessionId: string): void {
    const entry = this.entries.get(sessionId);
    if (!entry || !entry.enabled) return;
    if (entry.status === "scheduled" || entry.status === "resuming") return;
    if (entry.attempts > 0 || entry.status === "exhausted") {
      entry.attempts = 0;
      entry.status = "watching";
      entry.reason = null;
      entry.nextAttemptAt = null;
      this.onStateChange?.(sessionId, this.snapshot(entry));
    }
  }

  inspectOutput(sessionId: string, text: string, delayOverrideMs?: number): AlwaysResumeState | null {
    if (this.disposed) return null;
    const entry = this.entries.get(sessionId);
    if (!entry || !entry.enabled) return null;
    const detection = detectAutoResumeCondition(text, this.baseBackoffMs);
    if (!detection.detected || !detection.kind) return null;
    return this.scheduleResume(sessionId, detection.kind, delayOverrideMs ?? detection.delayMs);
  }

  scheduleResume(sessionId: string, kind: AlwaysResumeTriggerKind, rawDelayMs?: number): AlwaysResumeState | null {
    if (this.disposed) return null;
    const entry = this.entries.get(sessionId);
    if (!entry || !entry.enabled) return null;
    if (entry.status === "scheduled" || entry.status === "resuming") {
      return this.snapshot(entry);
    }
    if (!isAutoResumeAllowed(entry.enabled, entry.attempts, entry.maxAttempts)) {
      entry.status = "exhausted";
      entry.reason = kind;
      entry.nextAttemptAt = null;
      const state = this.snapshot(entry);
      this.onStateChange?.(sessionId, state);
      return state;
    }

    const backoffMultiplier = Math.pow(2, entry.attempts);
    const baseDelay =
      rawDelayMs !== undefined && Number.isFinite(rawDelayMs)
        ? Math.max(10, Math.floor(rawDelayMs))
        : Math.min(this.maxBackoffMs, this.baseBackoffMs * backoffMultiplier);
    const delayMs = Math.max(10, Math.min(this.maxBackoffMs, baseDelay));
    const ts = this.now();
    entry.status = "scheduled";
    entry.reason = kind;
    entry.lastTriggerAt = ts;
    entry.nextAttemptAt = ts + delayMs;
    const scheduledState = this.snapshot(entry);
    this.onStateChange?.(sessionId, scheduledState);

    this.cancelFiber(entry);
    entry.fiber = Effect.runFork(
      Effect.sleep(Duration.millis(delayMs)).pipe(
        Effect.andThen(
          Effect.promise(async () => {
            if (this.disposed || !entry.enabled) return;
            entry.fiber = null;
            if (!isAutoResumeAllowed(entry.enabled, entry.attempts, entry.maxAttempts)) {
              entry.status = "exhausted";
              entry.nextAttemptAt = null;
              this.onStateChange?.(sessionId, this.snapshot(entry));
              return;
            }
            entry.status = "resuming";
            entry.attempts += 1;
            entry.nextAttemptAt = null;
            this.onStateChange?.(sessionId, this.snapshot(entry));
            try {
              await this.onResume(sessionId, kind);
              entry.lastResumedAt = this.now();
            } catch {
              entry.lastResumedAt = entry.lastResumedAt ?? null;
            } finally {
              if (!this.disposed && entry.enabled) {
                entry.status = entry.attempts >= entry.maxAttempts ? "exhausted" : "watching";
                this.onStateChange?.(sessionId, this.snapshot(entry));
              }
            }
          }),
        ),
      ),
    );
    return scheduledState;
  }

  removeSession(sessionId: string): void {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    this.cancelFiber(entry);
    this.entries.delete(sessionId);
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.entries.values()) {
      this.cancelFiber(entry);
    }
    this.entries.clear();
  }

  private cancelFiber(entry: InternalResumeEntry): void {
    if (entry.fiber !== null) {
      const fiber = entry.fiber;
      entry.fiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  }
}
