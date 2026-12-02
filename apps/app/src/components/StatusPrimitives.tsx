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
  readonly className?: string;
}

const DOT_TONES: Readonly<Record<StatusDotProps["tone"], string>> = {
  ok: "bg-ok",
  warn: "bg-warn",
  destructive: "bg-destructive",
  info: "bg-info",
  primary: "bg-primary",
  muted: "bg-muted-foreground",
};

export function StatusDot({ tone, label, pulse = false, className }: StatusDotProps) {
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        DOT_TONES[tone],
        pulse && "motion-safe:animate-pulse",
        className,
      )}
    />
  );
}

export interface OscStatusBadgeProps {
  readonly state: NormalizedOscState;
  readonly dotOnly?: boolean;
}

const OSC_META: Readonly<
  Record<
    NormalizedOscState,
    { readonly label: string; readonly tone: StatusDotProps["tone"]; readonly textClass: string }
  >
> = {
  working: { label: "Working", tone: "primary", textClass: "text-primary" },
  idle: { label: "Idle", tone: "ok", textClass: "text-ok" },
  blocked: { label: "Blocked", tone: "warn", textClass: "text-warn" },
  done: { label: "Done", tone: "ok", textClass: "text-ok" },
  archived: { label: "Archived", tone: "muted", textClass: "text-muted-foreground" },
};

export function OscStatusBadge({ state, dotOnly = false }: OscStatusBadgeProps) {
  const meta = OSC_META[state];
  if (dotOnly) {
    return (
      <StatusDot
        tone={meta.tone}
        label={`Session status ${meta.label}`}
        pulse={state === "working"}
      />
    );
  }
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
    <span className="inline-flex items-center rounded-sm bg-secondary/80 px-1.5 py-0.5 font-mono text-xs text-secondary-foreground">
      {harness}
    </span>
  );
}

export interface PanelLoadingFallbackProps {
  readonly label?: string;
}

export function PanelLoadingFallback({ label = "Loading panel" }: PanelLoadingFallbackProps) {
  return (
    <div className="flex flex-1 items-center justify-center p-8">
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
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="w-full max-w-md">
        <EmptyState
          title={reason}
          className="rounded-xl border border-border bg-card/60 shadow-sm"
          icon={
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              className="size-7"
            >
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
    </div>
  );
}
