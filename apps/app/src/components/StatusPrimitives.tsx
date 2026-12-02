// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, EmptyState, Spinner, cn, focusRing } from "@repo/ui";
import { type ComponentProps } from "react";
import { type NormalizedOscState } from "../types.ts";

export type SelectProps = ComponentProps<"select">;

const SELECT_BASE_CLASS =
  "min-h-11 sm:min-h-9 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export function Select({ className, ...props }: SelectProps) {
  return <select className={cn(focusRing, SELECT_BASE_CLASS, className)} {...props} />;
}

export interface StatusDotProps {
  readonly tone: "ok" | "warn" | "destructive" | "info" | "primary" | "muted";
  readonly label: string;
  readonly pulse?: boolean;
}

const DOT_TONES: Readonly<Record<StatusDotProps["tone"], string>> = {
  ok: "bg-ok",
  warn: "bg-warn",
  destructive: "bg-destructive",
  info: "bg-info",
  primary: "bg-primary",
  muted: "bg-muted-foreground",
};

export function StatusDot({ tone, label, pulse = false }: StatusDotProps) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        DOT_TONES[tone],
        pulse && "motion-safe:animate-pulse",
      )}
    />
  );
}

export interface OscStatusBadgeProps {
  readonly state: NormalizedOscState;
}

const OSC_META: Readonly<
  Record<NormalizedOscState, { readonly label: string; readonly tone: StatusDotProps["tone"]; readonly textClass: string }>
> = {
  working: { label: "Working", tone: "primary", textClass: "text-primary" },
  idle: { label: "Idle", tone: "ok", textClass: "text-ok" },
  blocked: { label: "Blocked", tone: "destructive", textClass: "text-destructive" },
  done: { label: "Done", tone: "info", textClass: "text-info" },
  archived: { label: "Archived", tone: "muted", textClass: "text-muted-foreground" },
};

export function OscStatusBadge({ state }: OscStatusBadgeProps) {
  const meta = OSC_META[state];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium", meta.textClass)}>
      <StatusDot tone={meta.tone} label={`Session status ${meta.label}`} pulse={state === "working"} />
      <span>{meta.label}</span>
    </span>
  );
}

export interface HarnessTagProps {
  readonly harness: string;
}

export function HarnessTag({ harness }: HarnessTagProps) {
  return (
    <span className="inline-flex items-center rounded-sm bg-secondary px-1.5 py-0.5 font-mono text-xs text-secondary-foreground">
      {harness}
    </span>
  );
}

export interface MetricTileProps {
  readonly label: string;
  readonly value: string;
  readonly detail?: string;
}

export function MetricTile({ label, value, detail }: MetricTileProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-card p-3">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="font-mono text-xl font-semibold tabular-nums text-foreground">{value}</span>
      {detail ? <span className="truncate font-mono text-xs text-muted-foreground">{detail}</span> : null}
    </div>
  );
}

export interface PanelLoadingFallbackProps {
  readonly label?: string;
}

export function PanelLoadingFallback({ label = "Loading panel" }: PanelLoadingFallbackProps) {
  return (
    <div className="flex min-h-40 items-center justify-center rounded-lg border border-border bg-card p-8">
      <Spinner label={label} />
    </div>
  );
}

export interface OfflinePanelStateProps {
  readonly reason: string;
  readonly authRequired?: boolean;
  readonly refreshing: boolean;
  readonly onRetry: () => void;
}

export function OfflinePanelState({
  reason,
  authRequired = false,
  refreshing,
  onRetry,
}: OfflinePanelStateProps) {
  return (
    <div className="mx-auto max-w-xl py-8">
      <EmptyState
        title={reason}
        className="rounded-lg border border-border bg-card shadow-sm"
        icon={
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-8">
            <rect x="3" y="4" width="18" height="14" rx="2" />
            <path d="M7 9l3 3-3 3M13 15h4M8 21h8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        }
      >
        {!authRequired ? (
          <code className="rounded-md border border-border bg-muted px-3 py-1.5 font-mono text-xs text-foreground">
            vibemux daemon start
          </code>
        ) : null}
        <Button
          type="button"
          variant="primary"
          className="min-h-11 sm:min-h-9"
          loading={refreshing}
          onClick={onRetry}
        >
          Retry Connection
        </Button>
      </EmptyState>
    </div>
  );
}
