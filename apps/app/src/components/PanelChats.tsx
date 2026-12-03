// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"
import { Alert, Button, EmptyState, Input, Label, Spinner, Textarea, cn, focusRing } from "@repo/ui";
import { type FormEvent, useCallback, useMemo, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type AntigravityCreateRequest,
  type AntigravityModelTier,
  type DiscoveredChatDetail,
  type DiscoveredChatFilter,
  type DiscoveredChatSource,
  type DiscoveredChatSummary,
  formatCompactPath,
  formatRelativeTime,
  formatShortTime,
  isDiscoveredChatLive,
  makeDiscoveredChatKey,
} from "../types.ts";
import { findMatchingIndices, wrapMatchIndex } from "../transcriptSearch.ts";
import { useStickyBottomScroll } from "../useStickyScroll.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";
import { OfflinePanelState, StatusDot } from "./StatusPrimitives.tsx";
import { TranscriptSearchBar } from "./TranscriptSearchBar.tsx";

export interface PanelChatsProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
  readonly onResumedSession: (projectId: string, sessionId: string) => void;
  readonly onHandoffToCoordinator?: () => void;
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

const ANTIGRAVITY_MODEL_OPTIONS: readonly {
  readonly id: AntigravityModelTier;
  readonly label: string;
}[] = [
  { id: "flash", label: "Flash" },
  { id: "pro", label: "Pro" },
  { id: "flash_lite", label: "Flash Lite" },
];

interface NewAntigravityComposerProps {
  readonly busy: boolean;
  readonly error: string | null;
  readonly onSubmit: (request: AntigravityCreateRequest) => Promise<boolean>;
  readonly onClearError: () => void;
  readonly onClose: () => void;
}

function NewAntigravityComposer({
  busy,
  error,
  onSubmit,
  onClearError,
  onClose,
}: NewAntigravityComposerProps) {
  const [prompt, setPrompt] = useState("");
  const [title, setTitle] = useState("");
  const [model, setModel] = useState<AntigravityModelTier>("flash");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) return;
    const trimmedTitle = title.trim();
    const ok = await onSubmit({
      prompt: trimmedPrompt,
      ...(trimmedTitle ? { title: trimmedTitle } : {}),
      model,
    });
    if (ok) {
      setPrompt("");
      setTitle("");
      onClose();
    }
  }

  return (
    <div className="shrink-0 border-b border-foreground/8 bg-card/55 px-4 py-3 backdrop-blur-xl sm:px-6">
      <form
        aria-label="New Antigravity chat form"
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mx-auto flex w-full max-w-3xl flex-col gap-2.5 rounded-xl border border-info/25 bg-background/75 p-3.5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-foreground">New Antigravity Chat</span>
            <span className="rounded-full border border-info/25 bg-info/12 px-2 py-0.5 font-mono text-xs text-info">
              Local LS
            </span>
          </div>
          <div
            role="group"
            aria-label="Antigravity model tier"
            className="inline-flex items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
          >
            {ANTIGRAVITY_MODEL_OPTIONS.map((option) => {
              const active = model === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setModel(option.id)}
                  className={cn(
                    focusRing,
                    "min-h-8 whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors sm:h-6 sm:min-h-0",
                    active
                      ? "bg-card/95 text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {error ? (
          <Alert variant="warn" className="py-1.5 text-xs">
            {error}
          </Alert>
        ) : null}

        <div className="flex flex-col gap-1">
          <Label htmlFor="agy-chat-title" className="text-xs text-muted-foreground">
            Title (optional)
          </Label>
          <Input
            id="agy-chat-title"
            aria-label="Antigravity title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Optional conversation title"
            className="h-8 bg-background/80 text-xs"
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label htmlFor="agy-chat-prompt" className="text-xs text-muted-foreground">
            Prompt
          </Label>
          <Textarea
            id="agy-chat-prompt"
            aria-label="Antigravity prompt"
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
              if (error) onClearError();
            }}
            placeholder="Ask Antigravity to inspect code, debug an issue, or plan a change..."
            rows={2}
            className="min-h-14 bg-background/80 font-mono text-xs"
            required
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9 rounded-full px-3 text-xs sm:h-7 sm:min-h-0"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={prompt.trim().length === 0}
            loading={busy}
            className="min-h-9 rounded-full px-3.5 text-xs sm:h-7 sm:min-h-0"
          >
            Start Antigravity
          </Button>
        </div>
      </form>
    </div>
  );
}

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
  const isLive = isDiscoveredChatLive(chat);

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
            {isLive ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ok/25 bg-ok/12 px-2 py-0.5 font-mono text-xs font-medium text-ok">
                <StatusDot tone="ok" label="Live chat activity" pulse />
                <span>Live</span>
              </span>
            ) : chat.runState ? (
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                <StatusDot tone="muted" label={`Chat run state ${chat.runState}`} />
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
  readonly handingOff: boolean;
  readonly updatingAntigravity: boolean;
  readonly onBack: () => void;
  readonly onResume: () => void;
  readonly onHandoff: () => void;
  readonly onPinAntigravity: () => void;
  readonly onStarAntigravity: () => void;
  readonly onBrowseHistory: () => void;
  readonly onFollowBottom: () => void;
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

interface ChatTranscriptHeaderProps {
  readonly summary: DiscoveredChatSummary;
  readonly locationLabel: string;
  readonly isLive: boolean;
  readonly searchOpen: boolean;
  readonly resuming: boolean;
  readonly handingOff: boolean;
  readonly updatingAntigravity: boolean;
  readonly onBack: () => void;
  readonly onToggleSearch: () => void;
  readonly onResume: () => void;
  readonly onHandoff: () => void;
  readonly onPinAntigravity: () => void;
  readonly onStarAntigravity: () => void;
}

function ChatTranscriptHeader({
  summary,
  locationLabel,
  isLive,
  searchOpen,
  resuming,
  handingOff,
  updatingAntigravity,
  onBack,
  onToggleSearch,
  onResume,
  onHandoff,
  onPinAntigravity,
  onStarAntigravity,
}: ChatTranscriptHeaderProps) {
  return (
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
          <SourceBadge source={summary.source} />
          {isLive ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ok/25 bg-ok/12 px-2 py-0.5 font-mono text-xs font-medium text-ok">
              <StatusDot tone="ok" label="Live chat stream" pulse />
              <span>Live</span>
            </span>
          ) : null}
          <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{summary.title}</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
          {locationLabel ? (
            <span title={summary.cwd ?? locationLabel} className="truncate">
              {locationLabel}
            </span>
          ) : null}
          {summary.deviceName ? <span>{summary.deviceName}</span> : null}
          <span className="tabular-nums">{summary.messageCount} messages</span>
          <span className="tabular-nums">{formatRelativeTime(summary.updatedAt)}</span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Search transcript"
          aria-pressed={searchOpen}
          title="Find in transcript (⌘F)"
          className={cn(
            "min-h-11 whitespace-nowrap rounded-full px-3 text-xs hover:bg-foreground/8 hover:text-foreground sm:h-8 sm:min-h-0",
            searchOpen && "bg-foreground/10 text-foreground",
          )}
          onClick={onToggleSearch}
        >
          Search
        </Button>
        {summary.source === "antigravity" ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Pin Antigravity chat"
              disabled={updatingAntigravity}
              className="min-h-11 whitespace-nowrap rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-8 sm:min-h-0"
              onClick={onPinAntigravity}
            >
              Pin
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Star Antigravity chat"
              disabled={updatingAntigravity}
              className="min-h-11 whitespace-nowrap rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-8 sm:min-h-0"
              onClick={onStarAntigravity}
            >
              Star
            </Button>
          </>
        ) : null}
        {summary.resumable ? (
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
        <Button
          type="button"
          variant={summary.resumable ? "outline" : "primary"}
          size="sm"
          loading={handingOff}
          className={cn(
            "min-h-11 whitespace-nowrap rounded-full px-3.5 text-xs sm:h-8 sm:min-h-0",
            summary.resumable && "border-foreground/15 bg-card/50 hover:bg-foreground/8",
          )}
          onClick={onHandoff}
        >
          Continue in Vibe Coordinator
        </Button>
      </div>
    </div>
  );
}

function ChatTranscriptReader({
  summary,
  detail,
  loading,
  error,
  resuming,
  handingOff,
  updatingAntigravity,
  onBack,
  onResume,
  onHandoff,
  onPinAntigravity,
  onStarAntigravity,
  onBrowseHistory,
  onFollowBottom,
}: ChatTranscriptReaderProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [rawMatchIndex, setRawMatchIndex] = useState(0);
  const [navSeq, setNavSeq] = useState(0);

  const activeSummary = detail?.summary ?? summary;
  const chatKey = makeDiscoveredChatKey(activeSummary.source, activeSummary.id);
  const { containerRef, browsingHistory, jumpToLatest, scrollTargetIntoView } =
    useStickyBottomScroll({
      resetKey: chatKey,
      onBrowseHistory,
      onFollowBottom,
    });
  const keyedMessages = useMemo(() => buildKeyedMessages(detail?.messages ?? []), [detail?.messages]);
  const effectiveQuery = searchOpen ? searchQuery : "";
  const matchIndices = useMemo(
    () =>
      findMatchingIndices(
        keyedMessages.map((entry) => entry.message.text),
        effectiveQuery,
      ),
    [keyedMessages, effectiveQuery],
  );
  const matchedSet = useMemo(() => new Set(matchIndices), [matchIndices]);
  const activeMatchPos =
    matchIndices.length > 0 ? Math.min(rawMatchIndex, matchIndices.length - 1) : -1;
  const activeMessageIndex = activeMatchPos >= 0 ? (matchIndices[activeMatchPos] ?? -1) : -1;

  const activeMatchRef = useCallback(
    (node: HTMLLIElement | null) => {
      if (node && activeMessageIndex >= 0 && navSeq >= 0) {
        scrollTargetIntoView(node);
      }
    },
    [activeMessageIndex, navSeq, scrollTargetIntoView],
  );

  const findShortcutRef = useCallback((node: HTMLElement | null) => {
    if (!node || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const locationLabel =
    activeSummary.projectName || (activeSummary.cwd ? formatCompactPath(activeSummary.cwd, 3) : "");
  const isLive = isDiscoveredChatLive(activeSummary);

  return (
    <section
      ref={findShortcutRef}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <ChatTranscriptHeader
        summary={activeSummary}
        locationLabel={locationLabel}
        isLive={isLive}
        searchOpen={searchOpen}
        resuming={resuming}
        handingOff={handingOff}
        updatingAntigravity={updatingAntigravity}
        onBack={onBack}
        onToggleSearch={() => {
          setSearchOpen((prev) => {
            if (prev) {
              setSearchQuery("");
              setRawMatchIndex(0);
            }
            return !prev;
          });
        }}
        onResume={onResume}
        onHandoff={onHandoff}
        onPinAntigravity={onPinAntigravity}
        onStarAntigravity={onStarAntigravity}
      />

      {searchOpen ? (
        <TranscriptSearchBar
          query={searchQuery}
          activeMatchIndex={activeMatchPos}
          matchCount={matchIndices.length}
          inputAriaLabel="Find in chat transcript"
          onQueryChange={(next) => {
            setSearchQuery(next);
            setRawMatchIndex(0);
            setNavSeq((seq) => seq + 1);
          }}
          onPrev={() => {
            setRawMatchIndex((prev) => wrapMatchIndex(prev, -1, matchIndices.length));
            setNavSeq((seq) => seq + 1);
          }}
          onNext={() => {
            setRawMatchIndex((prev) => wrapMatchIndex(prev, 1, matchIndices.length));
            setNavSeq((seq) => seq + 1);
          }}
          onClear={() => {
            setSearchQuery("");
            setRawMatchIndex(0);
          }}
          onClose={() => {
            setSearchOpen(false);
            setSearchQuery("");
            setRawMatchIndex(0);
          }}
        />
      ) : null}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={containerRef}
          aria-label="Chat transcript scroll container"
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
        >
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
                {keyedMessages.map(({ key, message }, idx) => {
                  const isUser = message.role === "user";
                  const isMatched = matchedSet.has(idx);
                  const isActive = idx === activeMessageIndex;
                  return (
                    <li
                      key={key}
                      ref={isActive ? activeMatchRef : undefined}
                      data-search-match={isActive ? "active" : isMatched ? "hit" : undefined}
                      className={cn(
                        "flex max-w-[90%] flex-col gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-sm transition-shadow",
                        isUser
                          ? "ml-auto border-primary/20 bg-primary/10 text-foreground"
                          : "mr-auto border-foreground/10 bg-card/75 text-foreground backdrop-blur-md",
                        isActive && "border-primary/60 ring-2 ring-primary/50",
                        !isActive && isMatched && "border-warn/45 bg-warn/8",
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
                      <MarkdownMessage
                        text={message.text}
                        {...(effectiveQuery.trim()
                          ? { highlightQuery: effectiveQuery, isActiveMatch: isActive }
                          : {})}
                      />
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

        {browsingHistory ? (
          <div className="pointer-events-none absolute right-0 bottom-3 left-0 z-10 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              aria-label="Jump to latest"
              onClick={jumpToLatest}
              className="pointer-events-auto min-h-9 rounded-full border border-foreground/15 bg-popover/90 px-3.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xl hover:bg-popover sm:h-8 sm:min-h-0"
            >
              Jump to latest ↓
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

interface PanelChatsHeaderProps {
  readonly counts: ControlPlaneState["discoveredChatCounts"];
  readonly activeFilter: DiscoveredChatFilter;
  readonly chatsLoaded: boolean;
  readonly chatsLoading: boolean;
  readonly newAgyOpen: boolean;
  readonly onSelectFilter: (filter: DiscoveredChatFilter) => void;
  readonly onToggleNewAgy: () => void;
  readonly onRefresh: () => void;
}

function PanelChatsHeader({
  counts,
  activeFilter,
  chatsLoaded,
  chatsLoading,
  newAgyOpen,
  onSelectFilter,
  onToggleNewAgy,
  onRefresh,
}: PanelChatsHeaderProps) {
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
            const active = activeFilter === option.id;
            const filterCount = countForFilter(option.id);
            return (
              <button
                key={option.id}
                type="button"
                aria-label={option.label}
                aria-pressed={active}
                onClick={() => onSelectFilter(option.id)}
                className={cn(
                  focusRing,
                  "inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors sm:h-7 sm:min-h-0",
                  active
                    ? "bg-card/90 text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span aria-hidden>{option.label}</span>
                {chatsLoaded ? (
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
          variant="primary"
          size="sm"
          aria-expanded={newAgyOpen}
          className="min-h-11 whitespace-nowrap rounded-full px-3 text-xs shadow-sm sm:h-7 sm:min-h-0"
          onClick={onToggleNewAgy}
        >
          New Antigravity
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Refresh local chats"
          loading={chatsLoading}
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-7 sm:min-h-0"
          onClick={onRefresh}
        >
          Refresh
        </Button>
      </div>
    </div>
  );
}

export function PanelChats({
  state,
  store,
  onResumedSession,
  onHandoffToCoordinator,
}: PanelChatsProps) {
  const [searchText, setSearchText] = useState("");
  const [newAgyOpen, setNewAgyOpen] = useState(false);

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

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PanelChatsHeader
        counts={state.discoveredChatCounts}
        activeFilter={state.discoveredChatFilter}
        chatsLoaded={state.discoveredChatsLoaded}
        chatsLoading={state.discoveredChatsLoading}
        newAgyOpen={newAgyOpen}
        onSelectFilter={(filter) => store.setDiscoveredChatFilter(filter)}
        onToggleNewAgy={() => {
          setNewAgyOpen((prev) => {
            if (!prev) store.clearAntigravityCreateError();
            return !prev;
          });
        }}
        onRefresh={() => {
          void store.loadDiscoveredChats();
        }}
      />

      {newAgyOpen ? (
        <NewAntigravityComposer
          busy={state.busyAction === "create-antigravity"}
          error={state.antigravityCreateError}
          onSubmit={async (request) => {
            const outcome = await store.createAntigravityChat(request);
            if (outcome.ok) {
              void store.selectDiscoveredChat("antigravity", outcome.conversation.id);
              return true;
            }
            return false;
          }}
          onClearError={() => store.clearAntigravityCreateError()}
          onClose={() => {
            store.clearAntigravityCreateError();
            setNewAgyOpen(false);
          }}
        />
      ) : null}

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
            key={makeDiscoveredChatKey(selectedSummary.source, selectedSummary.id)}
            summary={selectedSummary}
            detail={selectedDetail}
            loading={state.discoveredChatDetailLoading}
            error={state.discoveredChatDetailError}
            resuming={
              state.busyAction === `resume-chat:${selectedSummary.source}:${selectedSummary.id}`
            }
            handingOff={
              state.busyAction === `handoff-chat:${selectedSummary.source}:${selectedSummary.id}`
            }
            updatingAntigravity={
              state.busyAction === `update-antigravity:${selectedSummary.id}`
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
            onHandoff={() => {
              void (async () => {
                const outcome = await store.handoffDiscoveredChatToCoordinator(selectedSummary);
                if (outcome.ok) {
                  onHandoffToCoordinator?.();
                }
              })();
            }}
            onPinAntigravity={() => {
              void store.updateAntigravityChat(selectedSummary.id, { pinned: true });
            }}
            onStarAntigravity={() => {
              void store.updateAntigravityChat(selectedSummary.id, { starred: true });
            }}
            onBrowseHistory={store.markBrowsingHistory}
            onFollowBottom={store.markFollowBottom}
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
