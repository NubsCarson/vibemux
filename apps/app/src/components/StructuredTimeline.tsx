// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"
import { Button, Spinner, cn, focusRing } from "@repo/ui";
import { memo, useMemo, useState } from "react";
import { textMatchesQuery, wrapMatchIndex } from "../transcriptSearch.ts";
import {
  type AssistantMessageItem,
  type CommandExecutionItem,
  type ErrorItem,
  type FileChangeItem,
  type HandoffItem,
  type InteractionMode,
  type ProposedPlanItem,
  type ReasoningItem,
  type SessionApprovalResolveRequest,
  type StructuredItem,
  type StructuredTokenUsage,
  type StructuredTurn,
  type TodoListItem,
  type ToolCallItem,
  type UserMessageItem,
  formatHarnessDisplayName,
  formatShortTime,
  formatTokenCount,
} from "../types.ts";
import { useStickyBottomScroll } from "../useStickyScroll.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";
import { StatusDot } from "./StatusPrimitives.tsx";
import {
  ApprovalRequestCard,
  ProposedPlanCard,
  UserInputRequestCard,
} from "./StructuredInteractiveCards.tsx";
import { HighlightedText, TranscriptSearchBar } from "./TranscriptSearchBar.tsx";

export interface StructuredTimelineProps {
  readonly sessionId: string;
  readonly harness: string;
  readonly interactionMode?: InteractionMode;
  readonly turns: readonly StructuredTurn[];
  readonly items: readonly StructuredItem[];
  readonly loading: boolean;
  readonly busyAction: string | null;
  readonly searchOpen?: boolean;
  readonly ariaLabel?: string;
  readonly onCloseSearch?: () => void;
  readonly onBrowseHistory?: () => void;
  readonly onFollowBottom?: () => void;
  readonly onRevertTurn: (checkpointTurn: number) => void;
  readonly onOpenFileDiff: (checkpointTurn?: number, filePath?: string) => void;
  readonly onResolveApproval: (requestId: string, request: SessionApprovalResolveRequest) => void;
  readonly onImplementPlan: (planId: string, target: "same_session" | "new_session") => void;
  readonly onRevisePlan: (plan: ProposedPlanItem) => void;
}

interface TimelineGroup {
  readonly id: string;
  readonly turn: StructuredTurn | null;
  readonly items: readonly StructuredItem[];
  readonly sortTs: number;
}

function buildTimelineGroups(
  turns: readonly StructuredTurn[],
  items: readonly StructuredItem[],
): readonly TimelineGroup[] {
  const itemsByTurn = new Map<string, StructuredItem[]>();
  const turnIds = new Set(turns.map((t) => t.id));
  const orphanGroups = new Map<string, StructuredItem[]>();

  for (const item of items) {
    if (turnIds.has(item.turnId)) {
      const list = itemsByTurn.get(item.turnId) ?? [];
      list.push(item);
      itemsByTurn.set(item.turnId, list);
    } else {
      const list = orphanGroups.get(item.turnId) ?? [];
      list.push(item);
      orphanGroups.set(item.turnId, list);
    }
  }

  const groups: TimelineGroup[] = turns.map((turn) => ({
    id: turn.id,
    turn,
    items: (itemsByTurn.get(turn.id) ?? []).sort(
      (a, b) => a.ordinal - b.ordinal || a.createdAt - b.createdAt,
    ),
    sortTs: turn.startedAt,
  }));

  for (const [turnId, orphanItems] of orphanGroups.entries()) {
    const sorted = [...orphanItems].sort(
      (a, b) => a.ordinal - b.ordinal || a.createdAt - b.createdAt,
    );
    groups.push({
      id: `orphan:${turnId}`,
      turn: null,
      items: sorted,
      sortTs: sorted[0]?.createdAt ?? 0,
    });
  }

  return groups.sort((a, b) => a.sortTs - b.sortTs);
}

function itemPlainText(item: StructuredItem): string {
  switch (item.type) {
    case "user_message":
    case "assistant_message":
    case "reasoning":
      return item.text;
    case "command_execution":
      return `${item.command}\n${item.output ?? ""}`;
    case "file_change":
      return `${item.operation} ${item.paths?.join(" ") ?? item.path}`;
    case "tool_call":
      return `${item.toolName} ${item.inputSummary ?? ""} ${item.outputSummary ?? ""}`;
    case "todo_list":
      return `${item.explanation ?? ""} ${item.steps.map((s) => s.text).join(" ")}`;
    case "proposed_plan":
      return `${item.title ?? ""} ${item.markdown}`;
    case "approval_request":
      return `${item.prompt} ${item.reason ?? ""} ${item.command ?? ""} ${item.path ?? ""}`;
    case "user_input_request":
      return item.questions.map((q) => `${q.header ?? ""} ${q.question}`).join(" ");
    case "handoff":
      return `${item.fromHarness} ${item.toHarness} ${item.summary}`;
    case "error":
      return `${item.failureClass} ${item.message}`;
    default: {
      const exhaustive: never = item;
      return exhaustive;
    }
  }
}

function formatTokenUsageTooltip(usage: StructuredTokenUsage): string {
  const parts = [
    `Input: ${usage.inputTokens.toLocaleString()}`,
    `Output: ${usage.outputTokens.toLocaleString()}`,
    `Total: ${usage.totalTokens.toLocaleString()}`,
  ];
  if (usage.cachedInputTokens !== undefined && usage.cachedInputTokens > 0) {
    parts.push(`Cached: ${usage.cachedInputTokens.toLocaleString()}`);
  }
  if (usage.reasoningTokens !== undefined && usage.reasoningTokens > 0) {
    parts.push(`Reasoning: ${usage.reasoningTokens.toLocaleString()}`);
  }
  if (usage.costUsd !== undefined && usage.costUsd > 0) {
    parts.push(`Cost: $${usage.costUsd.toFixed(4)}`);
  }
  return parts.join(" · ");
}

function TokenUsageBadge({ usage }: { readonly usage: StructuredTokenUsage }) {
  const costText =
    usage.costUsd !== undefined && usage.costUsd > 0 ? ` · $${usage.costUsd.toFixed(3)}` : "";
  return (
    <span
      title={formatTokenUsageTooltip(usage)}
      className="inline-flex shrink-0 items-center rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground"
    >
      {formatTokenCount(usage.totalTokens)} tok{costText}
    </span>
  );
}

function UserMessageRow({
  sessionId,
  item,
  checkpointTurn,
  busyAction,
  highlightQuery,
  onRevertTurn,
}: {
  readonly sessionId: string;
  readonly item: UserMessageItem;
  readonly checkpointTurn: number | undefined;
  readonly busyAction: string | null;
  readonly highlightQuery?: string;
  readonly onRevertTurn: (turn: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-foreground/10 bg-foreground/5 px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">You</span>
          <span className="tabular-nums">{formatShortTime(item.createdAt)}</span>
        </div>
        {checkpointTurn !== undefined ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Revert to Turn ${checkpointTurn}`}
            title={`Revert workspace and conversation to Turn ${checkpointTurn}`}
            loading={busyAction === `rollback:${sessionId}:${checkpointTurn}`}
            className="min-h-9 rounded-full px-2 font-mono text-xs text-muted-foreground hover:bg-foreground/10 hover:text-foreground sm:h-6 sm:min-h-0"
            onClick={() => onRevertTurn(checkpointTurn)}
          >
            Revert
          </Button>
        ) : null}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
        <HighlightedText text={item.text} {...(highlightQuery ? { query: highlightQuery } : {})} />
      </p>
    </div>
  );
}

function AssistantMessageBlock({
  item,
  tokenUsage,
  highlightQuery,
}: {
  readonly item: AssistantMessageItem;
  readonly tokenUsage?: StructuredTokenUsage;
  readonly highlightQuery?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 px-1">
      <MarkdownMessage text={item.text} {...(highlightQuery ? { highlightQuery } : {})} />
      {item.streaming || tokenUsage ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {item.streaming ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
              <StatusDot tone="ok" label="Streaming assistant response" pulse />
              <span>Streaming…</span>
            </span>
          ) : null}
          {tokenUsage ? <TokenUsageBadge usage={tokenUsage} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function ReasoningDisclosure({
  item,
  highlightQuery,
}: {
  readonly item: ReasoningItem;
  readonly highlightQuery?: string;
}) {
  return (
    <details
      open={item.streaming ? true : undefined}
      className="group min-w-0 overflow-hidden rounded-xl border border-foreground/8 bg-card/45 backdrop-blur-sm"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 text-xs select-none hover:bg-foreground/5">
        <div className="flex min-w-0 items-center gap-2">
          <svg
            aria-hidden
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          >
            <path d="m6 4 4 4-4 4" />
          </svg>
          {item.streaming ? <StatusDot tone="muted" label="Thinking" pulse /> : null}
          <span className="font-mono font-medium text-muted-foreground">
            {item.streaming ? "Thinking…" : "Thinking"}
          </span>
        </div>
        <span className="shrink-0 font-mono text-xs text-muted-foreground/70">
          {item.text.length} chars
        </span>
      </summary>
      <div className="border-t border-foreground/8 px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
        <HighlightedText text={item.text} {...(highlightQuery ? { query: highlightQuery } : {})} />
      </div>
    </details>
  );
}

function CommandExecutionBox({
  item,
  highlightQuery,
}: {
  readonly item: CommandExecutionItem;
  readonly highlightQuery?: string;
}) {
  const isRunning = item.status === "running" || item.status === "pending";
  const failed = item.exitCode !== undefined && item.exitCode !== 0;
  const outputText = item.output ?? "";
  const hasOutput = outputText.length > 0;
  const lineCount = hasOutput ? outputText.split("\n").length : 0;

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-foreground/12 bg-background/85 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 font-mono text-xs">
          <span aria-hidden className="shrink-0 text-muted-foreground">
            $
          </span>
          <code className="min-w-0 break-all text-foreground">
            <HighlightedText
              text={item.command}
              {...(highlightQuery ? { query: highlightQuery } : {})}
            />
          </code>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isRunning ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              <StatusDot tone="ok" label="Command running" pulse />
              <span>running</span>
            </span>
          ) : item.exitCode !== undefined ? (
            <span
              className={cn(
                "rounded-full border px-2 py-0.5 font-mono text-xs tabular-nums",
                failed
                  ? "border-destructive/30 bg-destructive/10 text-destructive"
                  : "border-ok/30 bg-ok/10 text-ok",
              )}
            >
              exit {item.exitCode}
            </span>
          ) : null}
        </div>
      </div>
      {hasOutput ? (
        <details
          open={failed || isRunning || lineCount <= 6 ? true : undefined}
          className="group border-t border-foreground/8"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-foreground/5 px-3 py-1 font-mono text-xs text-muted-foreground select-none hover:bg-foreground/8">
            <span className="inline-flex items-center gap-1.5">
              <svg
                aria-hidden
                width="10"
                height="10"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="size-2.5 shrink-0 transition-transform group-open:rotate-90"
              >
                <path d="m6 4 4 4-4 4" />
              </svg>
              <span>Output ({lineCount} {lineCount === 1 ? "line" : "lines"})</span>
            </span>
            {item.truncated ? <span className="text-warn">truncated</span> : null}
          </summary>
          <pre className="m-0 max-h-64 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground/90">
            <HighlightedText
              text={outputText}
              {...(highlightQuery ? { query: highlightQuery } : {})}
            />
          </pre>
        </details>
      ) : null}
    </div>
  );
}

function FileChangePill({
  item,
  checkpointTurn,
  highlightQuery,
  onOpenFileDiff,
}: {
  readonly item: FileChangeItem;
  readonly checkpointTurn: number | undefined;
  readonly highlightQuery?: string;
  readonly onOpenFileDiff: (checkpointTurn?: number, filePath?: string) => void;
}) {
  const displayPath =
    item.paths && item.paths.length > 1 ? item.paths.join(", ") : item.path || "workspace";
  return (
    <button
      type="button"
      onClick={() => onOpenFileDiff(checkpointTurn, item.path)}
      title={`Open diff for ${displayPath}`}
      className={cn(
        focusRing,
        "flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-foreground/10 bg-card/60 px-3 py-1.5 text-left font-mono text-xs transition-colors hover:border-foreground/20 hover:bg-foreground/8 sm:min-h-8",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="shrink-0 rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 uppercase text-muted-foreground">
          {item.operation}
        </span>
        <span className="min-w-0 truncate text-foreground">
          <HighlightedText
            text={displayPath}
            {...(highlightQuery ? { query: highlightQuery } : {})}
          />
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2 tabular-nums">
        {item.additions !== undefined || item.deletions !== undefined ? (
          <span className="flex items-center gap-1">
            <span className="text-ok">+{item.additions ?? 0}</span>
            <span className="text-destructive">-{item.deletions ?? 0}</span>
          </span>
        ) : null}
        <span className="text-muted-foreground">Diff →</span>
      </div>
    </button>
  );
}

function ToolCallRow({
  item,
  highlightQuery,
}: {
  readonly item: ToolCallItem;
  readonly highlightQuery?: string;
}) {
  const running = item.status === "running" || item.status === "pending";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-foreground/8 bg-card/45 px-3 py-1.5 font-mono text-xs">
      <StatusDot
        tone={running ? "ok" : item.status === "failed" ? "destructive" : "muted"}
        label={`Tool ${item.toolName} ${item.status}`}
        pulse={running}
      />
      <span className="shrink-0 font-semibold text-foreground">{item.toolName}</span>
      {item.inputSummary ? (
        <span className="min-w-0 truncate text-muted-foreground">
          <HighlightedText
            text={item.inputSummary}
            {...(highlightQuery ? { query: highlightQuery } : {})}
          />
        </span>
      ) : null}
      {item.outputSummary ? (
        <span className="min-w-0 truncate text-muted-foreground/80">
          →{" "}
          <HighlightedText
            text={item.outputSummary}
            {...(highlightQuery ? { query: highlightQuery } : {})}
          />
        </span>
      ) : null}
    </div>
  );
}

function TodoListCard({
  item,
  highlightQuery,
}: {
  readonly item: TodoListItem;
  readonly highlightQuery?: string;
}) {
  const completedCount = item.steps.filter((step) => step.status === "completed").length;
  return (
    <section
      aria-label="Task checklist"
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-foreground/10 bg-card/60 px-3.5 py-2.5 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-2 font-mono text-xs">
        <span className="font-semibold text-foreground">{item.title || "Steps"}</span>
        <span className="tabular-nums text-muted-foreground">
          {completedCount}/{item.steps.length}
        </span>
      </div>
      {item.explanation ? (
        <p className="text-xs text-muted-foreground">{item.explanation}</p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {item.steps.map((step) => (
          <li key={step.id} className="flex items-start gap-2 text-xs">
            <span aria-hidden className="mt-0.5 shrink-0 font-mono">
              {step.status === "completed" ? (
                <span className="text-ok">✓</span>
              ) : step.status === "in_progress" ? (
                <StatusDot tone="ok" label="Step in progress" pulse className="mt-1" />
              ) : step.status === "cancelled" ? (
                <span className="text-muted-foreground">×</span>
              ) : (
                <span className="text-muted-foreground/60">○</span>
              )}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 break-words",
                step.status === "completed" && "text-muted-foreground",
                step.status === "cancelled" && "text-muted-foreground/70 line-through",
                step.status === "in_progress" && "font-medium text-foreground",
                step.status === "pending" && "text-foreground/90",
              )}
            >
              <HighlightedText
                text={step.text}
                {...(highlightQuery ? { query: highlightQuery } : {})}
              />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HandoffDivider({
  item,
  highlightQuery,
}: {
  readonly item: HandoffItem;
  readonly highlightQuery?: string;
}) {
  const fromLabel = formatHarnessDisplayName(item.fromHarness);
  const toLabel = formatHarnessDisplayName(item.toHarness);
  return (
    <div className="my-1 flex flex-col items-center gap-1.5">
      <div className="flex w-full items-center gap-2">
        <span aria-hidden className="h-px flex-1 bg-foreground/10" />
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-foreground/12 bg-card/75 px-3 py-1 font-mono text-xs text-foreground shadow-sm backdrop-blur-md">
          <span className="truncate">
            Switched {fromLabel} → {toLabel} · Context handed off
          </span>
        </span>
        <span aria-hidden className="h-px flex-1 bg-foreground/10" />
      </div>
      {item.summary.trim().length > 0 ? (
        <details className="w-full overflow-hidden rounded-lg border border-foreground/8 bg-card/45 text-xs">
          <summary className="cursor-pointer px-3 py-1 font-mono text-muted-foreground select-none hover:bg-foreground/5">
            View handoff summary
          </summary>
          <div className="border-t border-foreground/8 px-3 py-2">
            <MarkdownMessage
              text={item.summary}
              {...(highlightQuery ? { highlightQuery } : {})}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}

function formatFailureClassLabel(failureClass: ErrorItem["failureClass"]): string {
  switch (failureClass) {
    case "usage_limit":
      return "Usage Limit";
    case "provider_error":
      return "Provider Error";
    case "transport_error":
      return "Transport Error";
    case "unknown":
      return "Error";
    default: {
      const exhaustive: never = failureClass;
      return exhaustive;
    }
  }
}

function ErrorItemCard({
  item,
  highlightQuery,
}: {
  readonly item: ErrorItem;
  readonly highlightQuery?: string;
}) {
  return (
    <div
      role="alert"
      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
        <span className="rounded-md border border-destructive/30 bg-destructive/15 px-1.5 py-0.5 font-semibold text-destructive">
          {formatFailureClassLabel(item.failureClass)}
        </span>
        {item.resetAt !== undefined && item.resetAt > 0 ? (
          <span className="tabular-nums text-muted-foreground">
            Resets {formatShortTime(item.resetAt)}
          </span>
        ) : null}
      </div>
      <p className="break-words text-sm text-foreground">
        <HighlightedText
          text={item.message}
          {...(highlightQuery ? { query: highlightQuery } : {})}
        />
      </p>
    </div>
  );
}

function TurnHeaderStrip({ turn }: { readonly turn: StructuredTurn }) {
  const isActive = turn.status === "running" || turn.status === "waiting";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold text-foreground/85">Turn {turn.ordinal}</span>
        <span className="rounded-md border border-foreground/10 bg-foreground/5 px-1.5 py-0.5">
          {formatHarnessDisplayName(turn.harness)}
        </span>
        {turn.interactionMode === "plan" ? (
          <span className="rounded-md border border-foreground/15 bg-foreground/8 px-1.5 py-0.5 text-foreground">
            Plan
          </span>
        ) : null}
        {turn.modelId ? <span className="truncate">{turn.modelId}</span> : null}
        {turn.reasoningEffort ? <span>· {turn.reasoningEffort}</span> : null}
      </div>
      <div className="flex items-center gap-1.5">
        {isActive ? (
          <span className="inline-flex items-center gap-1.5 text-foreground">
            <StatusDot
              tone={turn.status === "waiting" ? "warn" : "ok"}
              label={`Turn ${turn.status}`}
              pulse
            />
            <span>{turn.status === "waiting" ? "Waiting" : "Running"}</span>
          </span>
        ) : turn.status !== "completed" ? (
          <span
            className={cn(
              "rounded-full border px-2 py-0.5",
              turn.status === "failed"
                ? "border-destructive/30 text-destructive"
                : "border-foreground/10 text-muted-foreground",
            )}
          >
            {turn.status.replace("_", " ")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function renderStructuredItem(
  item: StructuredItem,
  turn: StructuredTurn | null,
  isLastAssistantInTurn: boolean,
  props: {
    readonly sessionId: string;
    readonly busyAction: string | null;
    readonly highlightQuery?: string;
    readonly onRevertTurn: (turn: number) => void;
    readonly onOpenFileDiff: (checkpointTurn?: number, filePath?: string) => void;
    readonly onResolveApproval: (requestId: string, request: SessionApprovalResolveRequest) => void;
    readonly onImplementPlan: (planId: string, target: "same_session" | "new_session") => void;
    readonly onRevisePlan: (plan: ProposedPlanItem) => void;
  },
) {
  switch (item.type) {
    case "user_message":
      return (
        <UserMessageRow
          key={item.id}
          sessionId={props.sessionId}
          item={item}
          checkpointTurn={turn?.checkpointTurn}
          busyAction={props.busyAction}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
          onRevertTurn={props.onRevertTurn}
        />
      );
    case "assistant_message":
      return (
        <AssistantMessageBlock
          key={item.id}
          item={item}
          {...(isLastAssistantInTurn && turn?.tokenUsage ? { tokenUsage: turn.tokenUsage } : {})}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "reasoning":
      return (
        <ReasoningDisclosure
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "command_execution":
      return (
        <CommandExecutionBox
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "file_change":
      return (
        <FileChangePill
          key={item.id}
          item={item}
          checkpointTurn={turn?.checkpointTurn}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
          onOpenFileDiff={props.onOpenFileDiff}
        />
      );
    case "tool_call":
      return (
        <ToolCallRow
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "todo_list":
      return (
        <TodoListCard
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "proposed_plan":
      return (
        <ProposedPlanCard
          key={item.id}
          sessionId={props.sessionId}
          item={item}
          busyAction={props.busyAction}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
          onImplementPlan={props.onImplementPlan}
          onRevisePlan={props.onRevisePlan}
        />
      );
    case "approval_request":
      return (
        <ApprovalRequestCard
          key={item.id}
          sessionId={props.sessionId}
          item={item}
          busyAction={props.busyAction}
          onResolve={props.onResolveApproval}
        />
      );
    case "user_input_request":
      return (
        <UserInputRequestCard
          key={item.id}
          sessionId={props.sessionId}
          item={item}
          busyAction={props.busyAction}
          onResolve={props.onResolveApproval}
        />
      );
    case "handoff":
      return (
        <HandoffDivider
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    case "error":
      return (
        <ErrorItemCard
          key={item.id}
          item={item}
          {...(props.highlightQuery ? { highlightQuery: props.highlightQuery } : {})}
        />
      );
    default: {
      const exhaustive: never = item;
      return exhaustive;
    }
  }
}

export const StructuredTimeline = memo(function StructuredTimeline({
  sessionId,
  harness,
  interactionMode = "build",
  turns,
  items,
  loading,
  busyAction,
  searchOpen = false,
  ariaLabel = "Structured session timeline",
  onCloseSearch,
  onBrowseHistory,
  onFollowBottom,
  onRevertTurn,
  onOpenFileDiff,
  onResolveApproval,
  onImplementPlan,
  onRevisePlan,
}: StructuredTimelineProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterOnly, setFilterOnly] = useState(false);
  const [matchCursor, setMatchCursor] = useState(0);

  const trimmedQuery = searchOpen ? searchQuery.trim() : "";
  const groups = useMemo(() => buildTimelineGroups(turns, items), [turns, items]);

  const matchingItemIds = useMemo(() => {
    if (!trimmedQuery) return [] as readonly string[];
    const ids: string[] = [];
    for (const group of groups) {
      for (const item of group.items) {
        if (textMatchesQuery(itemPlainText(item), trimmedQuery)) {
          ids.push(item.id);
        }
      }
    }
    return ids;
  }, [groups, trimmedQuery]);

  const matchingSet = useMemo(() => new Set(matchingItemIds), [matchingItemIds]);
  const activeMatchIndex = wrapMatchIndex(matchCursor, 0, matchingItemIds.length);
  const filterActive = filterOnly && trimmedQuery.length > 0;

  const { containerRef, browsingHistory, jumpToLatest } = useStickyBottomScroll({
    resetKey: `structured:${sessionId}`,
    ...(onBrowseHistory ? { onBrowseHistory } : {}),
    ...(onFollowBottom ? { onFollowBottom } : {}),
  });

  const visibleGroups = useMemo(() => {
    if (!filterActive) return groups;
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => matchingSet.has(item.id)),
      }))
      .filter((group) => group.items.length > 0);
  }, [filterActive, groups, matchingSet]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {searchOpen ? (
        <TranscriptSearchBar
          query={searchQuery}
          matchCount={matchingItemIds.length}
          activeMatchIndex={activeMatchIndex}
          filterOnly={filterOnly}
          onQueryChange={(next) => {
            setSearchQuery(next);
            setMatchCursor(0);
          }}
          onPrev={() => setMatchCursor((prev) => wrapMatchIndex(prev, -1, matchingItemIds.length))}
          onNext={() => setMatchCursor((prev) => wrapMatchIndex(prev, 1, matchingItemIds.length))}
          onToggleFilterOnly={() => setFilterOnly((prev) => !prev)}
          onClear={() => {
            setSearchQuery("");
            setMatchCursor(0);
          }}
          onClose={() => {
            setSearchQuery("");
            setFilterOnly(false);
            setMatchCursor(0);
            onCloseSearch?.();
          }}
        />
      ) : null}

      <div
        ref={containerRef}
        role="log"
        aria-live="polite"
        aria-label={ariaLabel}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4">
          {loading && visibleGroups.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-12">
              <Spinner label="Loading structured turns" />
            </div>
          ) : visibleGroups.length === 0 ? (
            <div className="my-auto flex flex-col items-center gap-2 rounded-xl border border-foreground/10 bg-card/55 px-6 py-8 text-center backdrop-blur-md">
              <span className="rounded-full border border-foreground/12 bg-foreground/5 px-2.5 py-0.5 font-mono text-xs text-foreground">
                {formatHarnessDisplayName(harness)} · Structured ·{" "}
                {interactionMode === "plan" ? "Plan Mode" : "Build Mode"}
              </span>
              <p className="text-sm font-medium text-foreground">
                {filterActive
                  ? `No structured items match "${trimmedQuery}".`
                  : "Send a prompt to start a structured turn."}
              </p>
              <p className="text-xs text-muted-foreground">
                Turns, tool calls, diffs, approvals, and plans stream live in this timeline.
              </p>
            </div>
          ) : (
            visibleGroups.map((group) => {
              const lastAssistantIdx = group.items.reduce(
                (lastIdx, it, idx) => (it.type === "assistant_message" ? idx : lastIdx),
                -1,
              );
              const showTurnFooterUsage =
                lastAssistantIdx < 0 && group.turn?.tokenUsage !== undefined;
              return (
                <article
                  key={group.id}
                  aria-label={group.turn ? `Structured turn ${group.turn.ordinal}` : undefined}
                  className="flex min-w-0 flex-col gap-2.5"
                >
                  {group.turn ? <TurnHeaderStrip turn={group.turn} /> : null}
                  {group.items.map((item, idx) =>
                    renderStructuredItem(item, group.turn, idx === lastAssistantIdx, {
                      sessionId,
                      busyAction,
                      ...(trimmedQuery ? { highlightQuery: trimmedQuery } : {}),
                      onRevertTurn,
                      onOpenFileDiff,
                      onResolveApproval,
                      onImplementPlan,
                      onRevisePlan,
                    }),
                  )}
                  {showTurnFooterUsage && group.turn?.tokenUsage ? (
                    <div className="flex justify-end px-1">
                      <TokenUsageBadge usage={group.turn.tokenUsage} />
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </div>

      {browsingHistory ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label="Jump to latest structured output"
            className="pointer-events-auto min-h-11 gap-1.5 rounded-full border border-foreground/15 bg-card/85 px-3.5 text-xs text-foreground shadow-lg backdrop-blur-xl hover:bg-card sm:h-8 sm:min-h-0"
            onClick={jumpToLatest}
          >
            <span>Jump to latest</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
});
