// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, EmptyState, Spinner, cn, focusRing } from "@repo/ui";
import { type ComponentProps } from "react";
import { type McpAttachmentKind, type NormalizedOscState } from "../types.ts";

export type SelectProps = ComponentProps<"select">;

const SELECT_BASE_CLASS =
  "min-h-11 sm:min-h-9 h-9 w-full rounded-lg border border-input/80 bg-background/70 px-3 text-sm text-foreground backdrop-blur-sm disabled:cursor-not-allowed disabled:opacity-50";

export function Select({ className, ...props }: SelectProps) {
  return <select className={cn(focusRing, SELECT_BASE_CLASS, className)} {...props} />;
}

export interface StatusDotProps {
  readonly tone: "ok" | "warn" | "destructive" | "info" | "primary" | "muted";
  readonly label: string;
  readonly title?: string;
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

export function StatusDot({ tone, label, title, pulse = false, className }: StatusDotProps) {
  return (
    <span
      role="img"
      aria-label={label}
      title={title}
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
    <span className="inline-flex items-center rounded-md border border-foreground/8 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
      {harness}
    </span>
  );
}

export interface McpKindBadgeProps {
  readonly kind: McpAttachmentKind;
}

const MCP_KIND_TONES: Readonly<Record<McpAttachmentKind, string>> = {
  bluebox: "border-info/25 bg-info/12 text-info",
  nubstack: "border-primary/25 bg-primary/12 text-primary",
  smthrs: "border-ok/25 bg-ok/12 text-ok",
  custom: "border-foreground/10 bg-foreground/6 text-muted-foreground",
};

export function McpKindBadge({ kind }: McpKindBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
        MCP_KIND_TONES[kind],
      )}
    >
      {kind}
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
          className="rounded-xl border border-foreground/10 bg-card/60 shadow-md backdrop-blur-xl"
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
            <code className="rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-1.5 font-mono text-xs text-foreground">
              vibemux daemon start
            </code>
          ) : null}
          <Button
            type="button"
            variant="primary"
            className="min-h-11 rounded-full px-5 sm:min-h-9"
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
