// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, cn, focusRing } from "@repo/ui";
import { Duration, Effect, Fiber, Schedule } from "effect";
import { useSyncExternalStore } from "react";
import {
  type ChildAlertRecord,
  type DevServerEntry,
  type KeepAwakeStatus,
  type PromptCacheState,
  type SessionPromptCacheStatus,
  type SessionRecord,
  type SessionResumeStatusResponse,
  type UndoCloseEntry,
  computeLivePromptCache,
  formatColdCostUsd,
  formatCountdownSec,
  formatDevServerShortCommand,
  resolveSafeHttpHref,
} from "../types.ts";
import { StatusDot } from "./StatusPrimitives.tsx";

const clockListeners = new Set<() => void>();
let clockNowMs = Date.now();
let clockFiber: Fiber.Fiber<unknown, never> | null = null;

function subscribeSecondClock(listener: () => void): () => void {
  const now = Date.now();
  clockListeners.add(listener);
  if (now !== clockNowMs) {
    clockNowMs = now;
    Effect.runFork(
      Effect.yieldNow.pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (clockListeners.has(listener)) listener();
          }),
        ),
      ),
    );
  }
  if (clockFiber === null && typeof window !== "undefined") {
    clockFiber = Effect.runFork(
      Effect.sleep(Duration.seconds(1)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            clockNowMs = Date.now();
            for (const fn of clockListeners) fn();
          }),
        ),
        Effect.repeat(Schedule.forever),
      ),
    );
  }
  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockFiber !== null) {
      const activeFiber = clockFiber;
      clockFiber = null;
      Effect.runFork(Fiber.interrupt(activeFiber));
    }
  };
}

function noopSubscribe(): () => void {
  return () => {};
}

function getClockSnapshot(): number {
  return clockNowMs;
}

function useSecondClock(active: boolean): number {
  return useSyncExternalStore(
    active ? subscribeSecondClock : noopSubscribe,
    getClockSnapshot,
    getClockSnapshot,
  );
}

function formatContextTokensShort(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "";
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return k >= 10 ? `~${Math.round(k)}k ctx` : `~${k.toFixed(1)}k ctx`;
  }
  return `~${Math.round(tokens)} ctx`;
}

function promptCacheVisualMeta(state: PromptCacheState): {
  readonly label: string;
  readonly pillClass: string;
  readonly dotTone: "ok" | "warn" | "info" | "muted";
} {
  switch (state) {
    case "warm":
      return {
        label: "Warm",
        pillClass: "border-ok/25 bg-ok/10 text-ok",
        dotTone: "ok",
      };
    case "cooling":
      return {
        label: "Cooling",
        pillClass: "border-warn/35 bg-warn/12 text-warn",
        dotTone: "warn",
      };
    case "cold":
      return {
        label: "Cold",
        pillClass: "border-info/30 bg-info/10 text-info",
        dotTone: "info",
      };
    case "unknown":
      return {
        label: "Cache",
        pillClass: "border-foreground/10 bg-foreground/5 text-muted-foreground",
        dotTone: "muted",
      };
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

function buildPromptCacheTooltip(
  cache: SessionPromptCacheStatus,
  liveState: PromptCacheState,
  countdown: string,
): string {
  const meta = promptCacheVisualMeta(liveState);
  const parts: string[] = [
    liveState === "cold"
      ? "Prompt cache: Cold (expired)"
      : `Prompt cache: ${meta.label} (${countdown} remaining)`,
  ];
  const ctxLabel = formatContextTokensShort(cache.estimatedContextTokens);
  if (ctxLabel) parts.push(`${ctxLabel} tokens`);
  const cost = formatColdCostUsd(cache.estimatedColdCostUsd);
  if (cost) parts.push(`Est. cold rebuild ${cost}`);
  if (cache.coldRebuildWarning) parts.push(cache.coldRebuildWarning);
  return parts.join(" · ");
}

export interface PromptCacheBadgeProps {
  readonly cache: SessionPromptCacheStatus;
  readonly compact?: boolean;
}

export function PromptCacheBadge({ cache, compact = false }: PromptCacheBadgeProps) {
  const needsTick =
    cache.expiresAt !== null && cache.state !== "cold" && cache.state !== "unknown";
  const nowMs = useSecondClock(needsTick);

  if (cache.state === "unknown") return null;

  const effectiveNow =
    cache.lastActivityAt !== null && nowMs < cache.lastActivityAt ? cache.lastActivityAt : nowMs;
  const live = computeLivePromptCache(cache, effectiveNow);
  if (live.state === "unknown") return null;

  const meta = promptCacheVisualMeta(live.state);
  const countdown = live.state === "cold" ? "Cold" : formatCountdownSec(live.remainingSec);
  const costLabel = formatColdCostUsd(cache.estimatedColdCostUsd);
  const tooltip = buildPromptCacheTooltip(cache, live.state, countdown);
  const showFrostIcon = live.state === "cooling" || live.state === "cold";

  return (
    <span
      data-testid={compact ? "prompt-cache-badge-compact" : "prompt-cache-badge"}
      data-cache-state={live.state}
      title={tooltip}
      aria-label={tooltip}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-mono tabular-nums",
        compact ? "px-1.5 py-0.5 text-xs leading-none" : "h-6 px-2 text-xs",
        meta.pillClass,
      )}
    >
      {showFrostIcon ? (
        <svg
          aria-hidden
          width="11"
          height="11"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          className="size-3 shrink-0"
        >
          <path d="M8 1.75v12.5M2.6 4.88l10.8 6.24M13.4 4.88 2.6 11.12" />
        </svg>
      ) : (
        <StatusDot tone={meta.dotTone} label={`Prompt cache ${meta.label}`} />
      )}
      <span>{countdown}</span>
      {!compact && showFrostIcon && costLabel ? (
        <span className="opacity-80">{costLabel}</span>
      ) : null}
    </span>
  );
}

export interface DevServerChipsProps {
  readonly devServers: readonly DevServerEntry[];
  readonly onOpenPreview: (url: string, label: string) => void;
}

export function DevServerChips({ devServers, onOpenPreview }: DevServerChipsProps) {
  if (devServers.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Active dev server ports"
      data-testid="dev-server-chips"
      className="flex min-w-0 flex-wrap items-center gap-1.5"
    >
      {devServers.map((server) => {
        const shortCmd = formatDevServerShortCommand(server.command);
        const label = shortCmd ? `:${server.port} ${shortCmd}` : `:${server.port}`;
        const localHref = resolveSafeHttpHref(server.url);
        const proxyHref = resolveSafeHttpHref(server.proxyPath);
        const tailscaleHref = resolveSafeHttpHref(server.tailscaleUrl);
        const previewTarget = proxyHref ?? localHref ?? server.url;

        return (
          <div
            key={`${server.pid}:${server.port}`}
            className="inline-flex max-w-full items-center overflow-hidden rounded-full border border-foreground/12 bg-foreground/5 text-xs backdrop-blur-sm"
          >
            <button
              type="button"
              aria-label={`Preview dev server port ${server.port}`}
              title={`${server.command || "Dev server"} · ${previewTarget} (open in preview)`}
              onClick={() => onOpenPreview(previewTarget, label)}
              className={cn(
                focusRing,
                "inline-flex h-6 items-center gap-1.5 px-2 font-mono text-foreground transition-colors hover:bg-foreground/10",
              )}
            >
              <StatusDot tone="ok" label={`Port ${server.port} listening`} />
              <span className="font-medium">:{server.port}</span>
              {shortCmd ? (
                <span className="hidden max-w-20 truncate text-muted-foreground sm:inline">
                  {shortCmd}
                </span>
              ) : null}
            </button>
            {localHref ? (
              <a
                href={localHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open local port ${server.port} in new tab`}
                title={`Open ${localHref}`}
                className={cn(
                  focusRing,
                  "inline-flex h-6 items-center border-l border-foreground/10 px-1.5 font-mono text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground",
                )}
              >
                ↗
              </a>
            ) : null}
            {tailscaleHref ? (
              <a
                href={tailscaleHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open Tailscale port ${server.port}`}
                title={`Tailscale URL: ${tailscaleHref}`}
                className={cn(
                  focusRing,
                  "inline-flex h-6 items-center border-l border-foreground/10 px-1.5 font-mono text-info transition-colors hover:bg-foreground/10",
                )}
              >
                TS
              </a>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export interface AlwaysResumeToggleProps {
  readonly session: SessionRecord;
  readonly busy: boolean;
  readonly onToggle: (enabled: boolean) => void;
}

function resolveAlwaysResumeMeta(session: SessionRecord): {
  readonly enabled: boolean;
  readonly label: string;
  readonly tone: "ok" | "warn" | "destructive" | "muted";
  readonly pulse: boolean;
  readonly pillClass: string;
  readonly tooltip: string;
} {
  const ar = session.alwaysResumeState;
  const enabled = ar ? ar.enabled : session.alwaysResume === true;
  if (!enabled) {
    return {
      enabled: false,
      label: "Auto-Resume",
      tone: "muted",
      pulse: false,
      pillClass:
        "border-foreground/10 bg-foreground/5 text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
      tooltip: "Always-Resume watchdog is off — click to auto-resume on transient API 5xx or usage resets",
    };
  }
  const attemptsLabel = ar ? `${ar.attempts}/${ar.maxAttempts}` : "0/5";
  const reasonSuffix = ar?.reason ? ` · ${ar.reason}` : "";
  const status = ar?.status ?? "watching";
  switch (status) {
    case "scheduled":
    case "resuming":
      return {
        enabled: true,
        label: `Resuming ${attemptsLabel}`,
        tone: "warn",
        pulse: true,
        pillClass: "border-warn/35 bg-warn/12 text-warn hover:bg-warn/18",
        tooltip: `Always-Resume ${status} (${attemptsLabel})${reasonSuffix}`,
      };
    case "exhausted":
      return {
        enabled: true,
        label: `Resume Cap ${attemptsLabel}`,
        tone: "destructive",
        pulse: false,
        pillClass: "border-destructive/35 bg-destructive/12 text-destructive hover:bg-destructive/18",
        tooltip: `Always-Resume exhausted (${attemptsLabel})${reasonSuffix} — click to disable`,
      };
    case "watching":
    case "idle":
      return {
        enabled: true,
        label: "Auto-Resume",
        tone: "ok",
        pulse: false,
        pillClass: "border-ok/30 bg-ok/10 text-ok hover:bg-ok/15",
        tooltip: `Always-Resume active (${status}, ${attemptsLabel} attempts)${reasonSuffix} — click to disable`,
      };
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

export function AlwaysResumeToggle({ session, busy, onToggle }: AlwaysResumeToggleProps) {
  const meta = resolveAlwaysResumeMeta(session);

  return (
    <button
      type="button"
      data-testid="always-resume-toggle"
      aria-label="Always-Resume"
      aria-pressed={meta.enabled}
      disabled={busy}
      title={meta.tooltip}
      onClick={() => onToggle(!meta.enabled)}
      className={cn(
        focusRing,
        "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 font-mono text-xs font-medium transition-colors disabled:opacity-50 sm:h-6 sm:min-h-0",
        meta.pillClass,
      )}
    >
      <StatusDot tone={meta.tone} label={meta.tooltip} pulse={meta.pulse} />
      <span>{meta.label}</span>
    </button>
  );
}

export interface ChildAlertsBadgeProps {
  readonly blockedChildCount: number;
  readonly alerts?: readonly ChildAlertRecord[];
}

export function ChildAlertsBadge({ blockedChildCount, alerts }: ChildAlertsBadgeProps) {
  const count = Math.max(blockedChildCount, alerts?.length ?? 0);
  if (count <= 0) return null;
  const summary =
    alerts && alerts.length > 0
      ? alerts.map((a) => `${a.childSessionId}: ${a.title}`).join(" | ")
      : `${count} child agent${count === 1 ? "" : "s"} need attention`;

  return (
    <span
      data-testid="child-alerts-badge"
      title={summary}
      aria-label={`${count} child alert${count === 1 ? "" : "s"}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warn/35 bg-warn/15 px-1.5 py-0.5 font-mono text-xs leading-none font-medium text-warn"
    >
      <StatusDot tone="warn" label="Child blocked" pulse />
      <span>{count}</span>
    </span>
  );
}

export interface ChildAlertsStripProps {
  readonly alerts: readonly ChildAlertRecord[];
  readonly onInspectChild: (childSessionId: string) => void;
}

export function ChildAlertsStrip({ alerts, onInspectChild }: ChildAlertsStripProps) {
  if (alerts.length === 0) return null;

  return (
    <div
      role="status"
      aria-label="Blocked child agent alerts"
      data-testid="child-alerts-strip"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warn/25 bg-warn/10 px-4 py-1.5 text-xs backdrop-blur-sm sm:px-6"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-mono font-semibold text-warn">
          <StatusDot tone="warn" label="Child agents blocked" pulse />
          <span>
            {alerts.length} Child Alert{alerts.length === 1 ? "" : "s"}
          </span>
        </span>
        {alerts.map((alert) => (
          <div
            key={`${alert.childSessionId}:${alert.approvalId ?? alert.title}`}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-warn/30 bg-card/70 px-2 py-0.5"
          >
            <span className="max-w-28 truncate font-mono font-medium text-foreground">
              {alert.childSessionId}
            </span>
            <span className="max-w-44 truncate text-muted-foreground">
              {alert.kind ? `${alert.kind}: ` : ""}
              {alert.title}
            </span>
            <button
              type="button"
              aria-label={`Inspect blocked child ${alert.childSessionId}`}
              onClick={() => onInspectChild(alert.childSessionId)}
              className={cn(
                focusRing,
                "shrink-0 rounded-full bg-warn/15 px-2 py-0.5 font-mono text-warn transition-colors hover:bg-warn/25",
              )}
            >
              Inspect
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface KeepAwakeToggleProps {
  readonly keepAwake: KeepAwakeStatus;
  readonly busy: boolean;
  readonly compact?: boolean;
  readonly onToggle: (enabled: boolean) => void;
}

export function KeepAwakeToggle({
  keepAwake,
  busy,
  compact = false,
  onToggle,
}: KeepAwakeToggleProps) {
  const tone = !keepAwake.supported
    ? "muted"
    : keepAwake.active
      ? "ok"
      : keepAwake.enabled
        ? "info"
        : "muted";
  const label = !keepAwake.supported
    ? "Awake: N/A"
    : keepAwake.active
      ? compact
        ? "Awake"
        : "Keep-Awake"
      : keepAwake.enabled
        ? compact
          ? "Ready"
          : "Awake: Ready"
        : compact
          ? "Sleep"
          : "Awake: Off";
  const detailParts: string[] = [
    !keepAwake.supported
      ? "Keep-Awake unsupported on this host"
      : keepAwake.active
        ? `Keep-Awake active (caffeinate${keepAwake.pid !== null ? ` PID ${keepAwake.pid}` : ""})`
        : keepAwake.enabled
          ? "Keep-Awake armed (engages while sessions run)"
          : "Keep-Awake disabled",
  ];
  if (keepAwake.workingSessions > 0) detailParts.push(`${keepAwake.workingSessions} working`);
  if (keepAwake.activeWaits > 0) detailParts.push(`${keepAwake.activeWaits} waiting`);
  if (keepAwake.reason) detailParts.push(keepAwake.reason);
  const tooltip = detailParts.join(" · ");

  return (
    <button
      type="button"
      data-testid="keep-awake-toggle"
      aria-label="Toggle Keep-Awake"
      aria-pressed={keepAwake.enabled}
      disabled={!keepAwake.supported || busy}
      title={tooltip}
      onClick={() => onToggle(!keepAwake.enabled)}
      className={cn(
        focusRing,
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border font-mono text-xs transition-colors disabled:opacity-45",
        compact ? "min-h-11 px-2" : "h-7 px-2",
        keepAwake.active
          ? "border-ok/30 bg-ok/10 text-ok hover:bg-ok/15"
          : keepAwake.enabled
            ? "border-foreground/12 bg-foreground/5 text-foreground hover:bg-foreground/10"
            : "border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
      )}
    >
      <StatusDot tone={tone} label={tooltip} pulse={keepAwake.active} />
      <span>{label}</span>
    </button>
  );
}

export interface UndoCloseBannerProps {
  readonly entries: readonly UndoCloseEntry[];
  readonly busyAction: string | null;
  readonly onRestore: (sessionId: string) => void;
}

export function UndoCloseBanner({ entries, busyAction, onRestore }: UndoCloseBannerProps) {
  const nowMs = useSecondClock(entries.length > 0);
  if (entries.length === 0) return null;

  return (
    <div
      role="status"
      aria-label="Recently closed sessions"
      data-testid="undo-close-banner"
      className="flex shrink-0 flex-col gap-1.5 border-b border-foreground/10 bg-card/75 px-4 py-2 backdrop-blur-xl sm:px-6"
    >
      {entries.map((entry) => {
        const remainingSec =
          entry.expiresAt > 0
            ? Math.max(0, Math.ceil((entry.expiresAt - nowMs) / 1000))
            : entry.graceSec;
        const restoring = busyAction === `undo-close:${entry.sessionId}`;
        return (
          <div
            key={entry.sessionId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-foreground/12 bg-foreground/5 px-3 py-1.5 text-xs"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <StatusDot
                tone={entry.ptyAlive ? "ok" : "warn"}
                label={entry.ptyAlive ? "PTY preserved in grace buffer" : "PTY exited"}
                pulse={entry.ptyAlive}
              />
              <span className="font-medium text-foreground">Closed</span>
              <span className="truncate font-mono text-foreground">{entry.sessionId}</span>
              <span className="rounded-md border border-foreground/10 bg-card/60 px-1.5 py-0.5 font-mono text-muted-foreground">
                {entry.harness}
              </span>
              {entry.branch ? (
                <span className="hidden truncate font-mono text-muted-foreground sm:inline">
                  {entry.branch}
                </span>
              ) : null}
              <span className="font-mono tabular-nums text-warn">{remainingSec}s left</span>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              aria-label={`Restore closed session ${entry.sessionId}`}
              loading={restoring}
              className="min-h-9 shrink-0 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
              onClick={() => onRestore(entry.sessionId)}
            >
              Restore
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export interface SessionResumeBannerProps {
  readonly status: SessionResumeStatusResponse | null;
  readonly busyAction: string | null;
  readonly onExecute: () => void;
  readonly onClear: () => void;
}

export function SessionResumeBanner({
  status,
  busyAction,
  onExecute,
  onClear,
}: SessionResumeBannerProps) {
  if (!status || !status.record) return null;
  const trusted = status.trustEvaluation?.trusted === true;
  const executing = busyAction === `resume-exec:${status.sessionId}`;
  const clearing = busyAction === `resume-clear:${status.sessionId}`;
  const trustLabel = trusted
    ? (status.trustEvaluation?.ruleName ?? "Trusted")
    : "Policy Blocked";

  return (
    <div
      role="region"
      aria-label="OSC 7577 program resume"
      data-testid="session-resume-banner"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/10 bg-card/65 px-4 py-1.5 text-xs backdrop-blur-md sm:px-6"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground">
          <StatusDot
            tone={trusted ? "ok" : "warn"}
            label={trusted ? "Trusted OSC 7577 resume command" : "Untrusted OSC 7577 resume command"}
          />
          <span>OSC 7577 Resume</span>
        </span>
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 font-mono text-xs",
            trusted
              ? "border-ok/25 bg-ok/10 text-ok"
              : "border-warn/35 bg-warn/12 text-warn",
          )}
        >
          {trustLabel}
        </span>
        <code
          title={status.record.safeDisplayCommand}
          className="min-w-0 truncate rounded-md border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-foreground"
        >
          {status.record.safeDisplayCommand}
        </code>
        {!trusted && status.trustEvaluation?.reason ? (
          <span className="truncate text-muted-foreground">{status.trustEvaluation.reason}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {trusted ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            aria-label={`Execute OSC 7577 resume for ${status.sessionId}`}
            loading={executing}
            className="min-h-9 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
            onClick={onExecute}
          >
            Resume Program
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Clear OSC 7577 resume for ${status.sessionId}`}
          loading={clearing}
          className="min-h-9 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
          onClick={onClear}
        >
          Clear
        </Button>
      </div>
    </div>
  );
}
