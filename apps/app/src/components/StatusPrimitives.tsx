// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, EmptyState, Spinner, cn, focusRing } from "@repo/ui";
import { type ComponentProps } from "react";
import {
  type AgentStatusState,
  type McpAttachmentKind,
  type NormalizedOscState,
  type SessionStatusSnapshot,
} from "../types.ts";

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
        "inline-block size-1.5 shrink-0 rounded-full",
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
  working: { label: "Working", tone: "ok", textClass: "text-foreground" },
  idle: { label: "Idle", tone: "muted", textClass: "text-muted-foreground" },
  blocked: { label: "Blocked", tone: "warn", textClass: "text-warn" },
  done: { label: "Done", tone: "ok", textClass: "text-muted-foreground" },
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

export interface AgentStatusPillProps {
  readonly snapshot: SessionStatusSnapshot;
  readonly active?: boolean;
  readonly onClick?: () => void;
}

const AGENT_STATUS_META: Readonly<
  Record<
    AgentStatusState,
    {
      readonly label: string;
      readonly tone: StatusDotProps["tone"];
      readonly pillClass: string;
    }
  >
> = {
  blocked: {
    label: "Blocked",
    tone: "warn",
    pillClass: "border-warn/35 bg-warn/12 text-warn hover:bg-warn/18",
  },
  error: {
    label: "Error",
    tone: "destructive",
    pillClass: "border-destructive/35 bg-destructive/12 text-destructive hover:bg-destructive/18",
  },
  working: {
    label: "Working",
    tone: "ok",
    pillClass: "border-ok/25 bg-ok/10 text-foreground hover:bg-ok/15",
  },
  done: {
    label: "Done",
    tone: "ok",
    pillClass: "border-foreground/12 bg-foreground/5 text-muted-foreground hover:bg-foreground/10",
  },
  idle: {
    label: "Idle",
    tone: "muted",
    pillClass: "border-foreground/10 bg-foreground/4 text-muted-foreground hover:bg-foreground/8",
  },
};

function formatAgentStateTag(snapshot: SessionStatusSnapshot): string {
  const base = AGENT_STATUS_META[snapshot.state].label;
  if (snapshot.state === "blocked" && snapshot.kind) {
    return `${base} (${snapshot.kind})`;
  }
  if (snapshot.state === "working" && snapshot.progress !== undefined) {
    return `${base} ${Math.round(snapshot.progress)}%`;
  }
  return base;
}

export function AgentStatusPill({ snapshot, active = false, onClick }: AgentStatusPillProps) {
  const meta = AGENT_STATUS_META[snapshot.state];
  const stateTag = formatAgentStateTag(snapshot);
  const content = (
    <>
      <StatusDot
        tone={meta.tone}
        label={`${snapshot.sessionId} ${stateTag}`}
        pulse={snapshot.state === "working" || snapshot.state === "blocked"}
      />
      <span className="max-w-28 truncate font-mono font-medium">{snapshot.sessionId}</span>
      <span className="shrink-0 opacity-85">{stateTag}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={snapshot.msg || `${snapshot.sessionId} — ${stateTag}`}
        className={cn(
          focusRing,
          "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs transition-colors",
          meta.pillClass,
          active && "ring-1 ring-foreground/30",
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      title={snapshot.msg || `${snapshot.sessionId} — ${stateTag}`}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-xs",
        meta.pillClass,
      )}
    >
      {content}
    </span>
  );
}

export interface AgentsStatusRailProps {
  readonly agents: readonly SessionStatusSnapshot[];
  readonly activeSessionId: string;
  readonly onPeekAgent: (sessionId: string) => void;
}

export function AgentsStatusRail({
  agents,
  activeSessionId,
  onPeekAgent,
}: AgentsStatusRailProps) {
  if (agents.length === 0) return null;
  const blockedCount = agents.filter((a) => a.state === "blocked" || a.state === "error").length;

  return (
    <div
      role="region"
      aria-label="Live agents status rail"
      data-testid="agents-status-rail"
      className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-foreground/8 bg-card/35 px-3 py-1.5"
    >
      <span className="shrink-0 font-mono text-xs text-muted-foreground">
        Agents{blockedCount > 0 ? ` · ${blockedCount} need attention` : ""}
      </span>
      <div className="flex items-center gap-1.5">
        {agents.map((agent) => (
          <AgentStatusPill
            key={agent.sessionId}
            snapshot={agent}
            active={agent.sessionId === activeSessionId}
            onClick={() => onPeekAgent(agent.sessionId)}
          />
        ))}
      </div>
    </div>
  );
}

export interface HarnessTagProps {
  readonly harness: string;
}

export function HarnessTag({ harness }: HarnessTagProps) {
  return (
    <span className="inline-flex items-center rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
      {harness}
    </span>
  );
}

export interface McpKindBadgeProps {
  readonly kind: McpAttachmentKind;
}

export function McpKindBadge({ kind }: McpKindBadgeProps) {
  return (
    <span className="inline-flex items-center rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs font-medium text-muted-foreground">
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
