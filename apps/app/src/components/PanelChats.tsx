// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, EmptyState, Input, Spinner, cn, focusRing } from "@repo/ui";
import { useMemo, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type DiscoveredChatDetail,
  type DiscoveredChatFilter,
  type DiscoveredChatSource,
  type DiscoveredChatSummary,
  formatCompactPath,
  formatRelativeTime,
  formatShortTime,
  makeDiscoveredChatKey,
} from "../types.ts";
import { OfflinePanelState, StatusDot } from "./StatusPrimitives.tsx";

export interface PanelChatsProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onResumedSession: (projectId: string, sessionId: string) => void;
}

const SOURCE_LABELS: Readonly<Record<DiscoveredChatSource, string>> = {
  antigravity: "Antigravity",
  claude: "Claude",
  codex: "Codex",
};

const SOURCE_BADGE_TONES: Readonly<Record<DiscoveredChatSource, string>> = {
  antigravity: "border-info/25 bg-info/12 text-info",
  claude: "border-primary/25 bg-primary/12 text-primary",
  codex: "border-ok/25 bg-ok/12 text-ok",
};

const FILTER_OPTIONS: readonly { readonly id: DiscoveredChatFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "antigravity", label: "Antigravity" },
  { id: "claude", label: "Claude" },
  { id: "codex", label: "Codex" },
];

function SourceBadge({ source }: { readonly source: DiscoveredChatSource }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
        SOURCE_BADGE_TONES[source],
      )}
    >
      {SOURCE_LABELS[source]}
    </span>
  );
}

interface ChatListItemProps {
  readonly chat: DiscoveredChatSummary;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

function ChatListItem({ chat, selected, onSelect }: ChatListItemProps) {
  const locationLabel = chat.projectName || (chat.cwd ? formatCompactPath(chat.cwd, 2) : "");
  const isRunning =
    typeof chat.runState === "string" &&
    (chat.runState.toLowerCase().includes("run") || chat.runState.toLowerCase().includes("active"));

  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          focusRing,
          "flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors",
          selected ? "bg-foreground/8" : "hover:bg-foreground/5",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <SourceBadge source={chat.source} />
            {chat.runState ? (
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                <StatusDot
                  tone={isRunning ? "ok" : "muted"}
                  label={`Chat run state ${chat.runState}`}
                  pulse={isRunning}
                />
                <span className="truncate">{chat.runState}</span>
              </span>
            ) : null}
          </div>
          <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
            {formatRelativeTime(chat.updatedAt)}
          </span>
        </div>

        <p className="line-clamp-1 text-sm font-medium text-foreground">{chat.title}</p>

        {chat.preview ? (
          <p className="line-clamp-2 text-xs text-muted-foreground">{chat.preview}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground/80">
          {locationLabel ? <span className="truncate">{locationLabel}</span> : null}
          {chat.deviceName ? <span className="truncate">{chat.deviceName}</span> : null}
          <span className="ml-auto shrink-0 tabular-nums">{chat.messageCount} msgs</span>
        </div>
      </button>
    </li>
  );
}

interface ChatTranscriptReaderProps {
  readonly summary: DiscoveredChatSummary;
  readonly detail: DiscoveredChatDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly resuming: boolean;
  readonly onBack: () => void;
  readonly onResume: () => void;
}

function buildKeyedMessages(
  messages: readonly DiscoveredChatDetail["messages"][number][],
): readonly { readonly key: string; readonly message: DiscoveredChatDetail["messages"][number] }[] {
  const seen = new Map<string, number>();
  return messages.map((message) => {
    const base = `${message.role}:${message.timestamp ?? 0}:${message.text.slice(0, 48)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base}#${count}`, message };
  });
}

function ChatTranscriptReader({
  summary,
  detail,
  loading,
  error,
  resuming,
  onBack,
  onResume,
}: ChatTranscriptReaderProps) {
  const activeSummary = detail?.summary ?? summary;
  const keyedMessages = buildKeyedMessages(detail?.messages ?? []);
  const locationLabel = activeSummary.projectName || (activeSummary.cwd ? formatCompactPath(activeSummary.cwd, 3) : "");

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/8 bg-background/70 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground lg:hidden sm:h-7 sm:min-h-0"
              onClick={onBack}
            >
              ← Chats
            </Button>
            <SourceBadge source={activeSummary.source} />
            <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">
              {activeSummary.title}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            {locationLabel ? (
              <span title={activeSummary.cwd ?? locationLabel} className="truncate">
                {locationLabel}
              </span>
            ) : null}
            {activeSummary.deviceName ? <span>{activeSummary.deviceName}</span> : null}
            <span className="tabular-nums">{activeSummary.messageCount} messages</span>
            <span className="tabular-nums">{formatRelativeTime(activeSummary.updatedAt)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeSummary.resumable ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={resuming}
              className="min-h-11 whitespace-nowrap rounded-full px-4 text-xs shadow-sm sm:h-8 sm:min-h-0"
              onClick={onResume}
            >
              Resume in Vibemux
            </Button>
          ) : (
            <span className="rounded-full border border-foreground/10 bg-foreground/5 px-3 py-1 font-mono text-xs text-muted-foreground">
              Read-only transcript
            </span>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        {loading && !detail ? (
          <div className="flex items-center justify-center py-12">
            <Spinner label="Loading chat transcript" />
          </div>
        ) : error ? (
          <Alert variant="destructive" className="mx-auto max-w-2xl text-xs">
            {error}
          </Alert>
        ) : keyedMessages.length === 0 ? (
          <div className="mx-auto max-w-md py-8">
            <EmptyState
              title="No messages in this transcript"
              className="rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md"
            />
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
            <ol role="log" aria-label="Chat transcript" className="flex flex-col gap-3">
              {keyedMessages.map(({ key, message }) => {
                const isUser = message.role === "user";
                return (
                  <li
                    key={key}
                    className={cn(
                      "flex max-w-[90%] flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-sm",
                      isUser
                        ? "ml-auto border-primary/20 bg-primary/10 text-foreground"
                        : "mr-auto border-foreground/10 bg-card/75 text-foreground backdrop-blur-md",
                    )}
                  >
                    <div className="flex items-center justify-between gap-3 font-mono text-xs text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        {isUser ? "You" : SOURCE_LABELS[activeSummary.source]}
                      </span>
                      {message.timestamp ? (
                        <span className="tabular-nums">{formatShortTime(message.timestamp)}</span>
                      ) : null}
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                      {message.text}
                    </p>
                  </li>
                );
              })}
            </ol>

            {detail?.truncated ? (
              <p className="pt-2 text-center font-mono text-xs text-muted-foreground">
                Showing the latest {keyedMessages.length} messages (earlier history truncated).
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

export function PanelChats({ state, store, onResumedSession }: PanelChatsProps) {
  const [searchText, setSearchText] = useState("");

  const needle = searchText.trim().toLowerCase();
  const visibleChats = useMemo(() => {
    if (!needle) return state.discoveredChats;
    return state.discoveredChats.filter((chat) => {
      return (
        chat.title.toLowerCase().includes(needle) ||
        chat.preview.toLowerCase().includes(needle) ||
        (chat.projectName ?? "").toLowerCase().includes(needle) ||
        chat.deviceName.toLowerCase().includes(needle)
      );
    });
  }, [state.discoveredChats, needle]);

  if (!state.snapshot.connected) {
    return (
      <OfflinePanelState
        reason={state.snapshot.reason}
        authRequired={state.snapshot.authRequired}
        refreshing={state.refreshing}
        onRetry={() => {
          void store.refresh();
        }}
      />
    );
  }

  const selectedSummary = state.discoveredChats.find(
    (chat) => makeDiscoveredChatKey(chat.source, chat.id) === state.selectedDiscoveredChatKey,
  );
  const selectedDetail = state.selectedDiscoveredChatKey
    ? (state.discoveredChatDetailByKey[state.selectedDiscoveredChatKey] ?? null)
    : null;
  const counts = state.discoveredChatCounts;

  function countForFilter(filter: DiscoveredChatFilter): number {
    switch (filter) {
      case "all":
        return counts.total;
      case "antigravity":
        return counts.antigravity;
      case "claude":
        return counts.claude;
      case "codex":
        return counts.codex;
      default: {
        const exhaustive: never = filter;
        return exhaustive;
      }
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-foreground/8 bg-background/70 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-base font-semibold tracking-tight text-foreground">Local Chats</h1>
          <p className="font-mono text-xs text-muted-foreground">
            {counts.total} discovered · Antigravity {counts.antigravity} · Claude {counts.claude} · Codex {counts.codex}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Chat source filter"
            className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
          >
            {FILTER_OPTIONS.map((option) => {
              const active = state.discoveredChatFilter === option.id;
              const filterCount = countForFilter(option.id);
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-label={option.label}
                  aria-pressed={active}
                  onClick={() => store.setDiscoveredChatFilter(option.id)}
                  className={cn(
                    focusRing,
                    "inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors sm:h-7 sm:min-h-0",
                    active
                      ? "bg-card/90 text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span aria-hidden>{option.label}</span>
                  {state.discoveredChatsLoaded ? (
                    <span aria-hidden className="font-mono tabular-nums text-muted-foreground/80">
                      {filterCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Refresh local chats"
            loading={state.discoveredChatsLoading}
            className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
            onClick={() => {
              void store.loadDiscoveredChats();
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <aside
          className={cn(
            "min-h-0 w-full flex-col border-foreground/8 bg-card/35 lg:flex lg:w-96 lg:shrink-0 lg:border-r",
            selectedSummary ? "hidden" : "flex",
          )}
        >
          <div className="shrink-0 border-b border-foreground/8 p-3">
            <Input
              aria-label="Filter local chats"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Filter by title, repo, or device..."
              className="h-9 bg-background/70 text-xs"
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {state.discoveredChatsError ? (
              <div className="p-3">
                <Alert variant="warn" className="text-xs">
                  {state.discoveredChatsError}
                </Alert>
              </div>
            ) : null}

            {state.discoveredChatsLoading && !state.discoveredChatsLoaded ? (
              <div className="flex items-center justify-center py-12">
                <Spinner label="Scanning local Antigravity, Claude, and Codex chats" />
              </div>
            ) : visibleChats.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title={
                    needle
                      ? `No chats matching "${searchText.trim()}"`
                      : "No local chats discovered for this filter"
                  }
                  className="rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md"
                />
              </div>
            ) : (
              <ul aria-label="Discovered local chats" className="divide-y divide-foreground/8">
                {visibleChats.map((chat) => {
                  const key = makeDiscoveredChatKey(chat.source, chat.id);
                  return (
                    <ChatListItem
                      key={key}
                      chat={chat}
                      selected={state.selectedDiscoveredChatKey === key}
                      onSelect={() => {
                        void store.selectDiscoveredChat(chat.source, chat.id);
                      }}
                    />
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {selectedSummary ? (
          <ChatTranscriptReader
            summary={selectedSummary}
            detail={selectedDetail}
            loading={state.discoveredChatDetailLoading}
            error={state.discoveredChatDetailError}
            resuming={
              state.busyAction === `resume-chat:${selectedSummary.source}:${selectedSummary.id}`
            }
            onBack={() => store.clearSelectedDiscoveredChat()}
            onResume={() => {
              void (async () => {
                const outcome = await store.resumeDiscoveredChat(selectedSummary);
                if (outcome.ok) {
                  onResumedSession(outcome.project.id, outcome.session.id);
                }
              })();
            }}
          />
        ) : (
          <div className="hidden min-h-0 flex-1 items-center justify-center p-6 lg:flex">
            <EmptyState
              title="Select a local chat to read its transcript"
              className="max-w-md rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md"
            />
          </div>
        )}
      </div>
    </div>
  );
}
