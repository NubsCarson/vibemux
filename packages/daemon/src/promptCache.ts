// spec/core/ops.md, "Operations state tracks zero-token gate runs, MCP secret containment, undo-close lifecycle, keep-awake activity, and always-resume bounds"
import type { HarnessId } from "@vibemux/core";
import type { StructuredTokenUsage } from "./structuredTypes.ts";

export type PromptCacheState = "warm" | "cooling" | "cold" | "unknown";

export interface SessionPromptCacheStatus {
  readonly state: PromptCacheState;
  readonly ttlMs: number;
  readonly remainingMs: number;
  readonly remainingSec: number;
  readonly expiresAt: number | null;
  readonly lastActivityAt: number | null;
  readonly coolingThresholdMs: number;
  readonly estimatedContextTokens: number;
  readonly coldRebuildWarning: string | null;
  readonly estimatedColdCostUsd: number | null;
}

export interface PromptCacheTrackerOptions {
  readonly defaultTtlMs?: number;
  readonly coolingThresholdMs?: number;
  readonly now?: () => number;
}

export const DEFAULT_PROMPT_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_PROMPT_CACHE_COOLING_MS = 2 * 60 * 1000;
const MIN_CACHE_TTL_MS = 10_000;
const MAX_CACHE_TTL_MS = 60 * 60 * 1000;
const BASE_AGENT_SYSTEM_TOKENS = 8_000;
const CACHE_WRITE_USD_PER_MILLION_TOKENS = 3.75;

interface TrackedCacheEntry {
  ttlMs: number;
  lastActivityAt: number | null;
  estimatedContextTokens: number;
  harness: HarnessId;
}

function clampTtlMs(raw: number | undefined, fallback: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  return Math.max(MIN_CACHE_TTL_MS, Math.min(MAX_CACHE_TTL_MS, Math.floor(raw)));
}

function isCacheTrackedHarness(harness: HarnessId): boolean {
  return harness === "claude" || harness === "codex" || harness === "opencode" || harness === "agy";
}

function formatTokenShort(tokens: number): string {
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return k >= 10 ? `${String(Math.round(k))}k` : `${k.toFixed(1)}k`;
  }
  return String(Math.max(0, Math.round(tokens)));
}

export class PromptCacheTracker {
  private readonly entries = new Map<string, TrackedCacheEntry>();
  private readonly defaultTtlMs: number;
  private readonly coolingThresholdMs: number;
  private readonly now: () => number;

  constructor(options: PromptCacheTrackerOptions = {}) {
    this.defaultTtlMs = clampTtlMs(options.defaultTtlMs, DEFAULT_PROMPT_CACHE_TTL_MS);
    this.coolingThresholdMs = Math.max(
      1_000,
      Math.min(this.defaultTtlMs, Math.floor(options.coolingThresholdMs ?? DEFAULT_PROMPT_CACHE_COOLING_MS)),
    );
    this.now = options.now ?? (() => Date.now());
  }

  configureSession(sessionId: string, harness: HarnessId, ttlMs?: number): void {
    const existing = this.entries.get(sessionId);
    const resolvedTtl = clampTtlMs(ttlMs, existing?.ttlMs ?? this.defaultTtlMs);
    if (existing) {
      existing.harness = harness;
      existing.ttlMs = resolvedTtl;
      return;
    }
    this.entries.set(sessionId, {
      ttlMs: resolvedTtl,
      lastActivityAt: null,
      estimatedContextTokens: isCacheTrackedHarness(harness) ? BASE_AGENT_SYSTEM_TOKENS : 0,
      harness,
    });
  }

  recordActivity(
    sessionId: string,
    harness: HarnessId,
    options?: {
      readonly textBytes?: number;
      readonly usage?: StructuredTokenUsage;
      readonly atMs?: number;
      readonly ttlMs?: number;
    },
  ): SessionPromptCacheStatus {
    const ts = options?.atMs ?? this.now();
    const existing = this.entries.get(sessionId);
    const ttlMs = clampTtlMs(options?.ttlMs, existing?.ttlMs ?? this.defaultTtlMs);
    let estimatedTokens = existing?.estimatedContextTokens ?? (isCacheTrackedHarness(harness) ? BASE_AGENT_SYSTEM_TOKENS : 0);

    if (options?.usage) {
      const fromUsage =
        (options.usage.inputTokens ?? 0) +
        (options.usage.cachedInputTokens ?? 0) +
        (options.usage.cacheCreationInputTokens ?? 0);
      if (fromUsage > 0) {
        estimatedTokens = Math.max(estimatedTokens, Math.floor(fromUsage));
      }
    } else if (typeof options?.textBytes === "number" && options.textBytes > 0) {
      const deltaTokens = Math.max(1, Math.ceil(options.textBytes / 4));
      estimatedTokens = Math.min(1_000_000, estimatedTokens + deltaTokens);
    }

    const entry: TrackedCacheEntry = {
      ttlMs,
      lastActivityAt: ts,
      estimatedContextTokens: estimatedTokens,
      harness,
    };
    this.entries.set(sessionId, entry);
    return this.evaluateEntry(entry, ts);
  }

  getStatus(sessionId: string, harness: HarnessId, atMs?: number): SessionPromptCacheStatus {
    const ts = atMs ?? this.now();
    const existing = this.entries.get(sessionId);
    if (!existing) {
      return {
        state: "unknown",
        ttlMs: this.defaultTtlMs,
        remainingMs: 0,
        remainingSec: 0,
        expiresAt: null,
        lastActivityAt: null,
        coolingThresholdMs: this.coolingThresholdMs,
        estimatedContextTokens: isCacheTrackedHarness(harness) ? BASE_AGENT_SYSTEM_TOKENS : 0,
        coldRebuildWarning: null,
        estimatedColdCostUsd: null,
      };
    }
    return this.evaluateEntry(existing, ts);
  }

  removeSession(sessionId: string): void {
    this.entries.delete(sessionId);
  }

  private evaluateEntry(entry: TrackedCacheEntry, nowMs: number): SessionPromptCacheStatus {
    if (entry.lastActivityAt === null) {
      return {
        state: "unknown",
        ttlMs: entry.ttlMs,
        remainingMs: 0,
        remainingSec: 0,
        expiresAt: null,
        lastActivityAt: null,
        coolingThresholdMs: Math.min(this.coolingThresholdMs, entry.ttlMs),
        estimatedContextTokens: entry.estimatedContextTokens,
        coldRebuildWarning: null,
        estimatedColdCostUsd: null,
      };
    }
    const expiresAt = entry.lastActivityAt + entry.ttlMs;
    const remainingMs = Math.max(0, expiresAt - nowMs);
    const remainingSec = Math.ceil(remainingMs / 1000);
    const coolingCutoff = Math.min(this.coolingThresholdMs, entry.ttlMs);
    const state: PromptCacheState =
      remainingMs === 0 ? "cold" : remainingMs <= coolingCutoff ? "cooling" : "warm";
    const tokens = Math.max(0, entry.estimatedContextTokens);
    const estimatedColdCostUsd =
      tokens > 0
        ? Math.round(((tokens * CACHE_WRITE_USD_PER_MILLION_TOKENS) / 1_000_000) * 10_000) / 10_000
        : null;
    let coldRebuildWarning: string | null = null;
    if (state === "cooling") {
      coldRebuildWarning = `Prompt cache cooling (${String(remainingSec)}s left) — send soon to avoid rebuilding ~${formatTokenShort(tokens)} tokens`;
    } else if (state === "cold") {
      const costText = estimatedColdCostUsd !== null ? ` (~$${estimatedColdCostUsd.toFixed(3)})` : "";
      coldRebuildWarning = `Prompt cache cold — next turn will rebuild ~${formatTokenShort(tokens)} tokens${costText}`;
    }
    return {
      state,
      ttlMs: entry.ttlMs,
      remainingMs,
      remainingSec,
      expiresAt,
      lastActivityAt: entry.lastActivityAt,
      coolingThresholdMs: coolingCutoff,
      estimatedContextTokens: tokens,
      coldRebuildWarning,
      estimatedColdCostUsd,
    };
  }
}
