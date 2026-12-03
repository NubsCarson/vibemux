// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Input, Spinner, cn, focusRing } from "@repo/ui";
import { useCallback } from "react";
import {
  type VaultItemDetailRecord,
  type VaultItemRecord,
  type VaultSearchResponse,
  type VaultSecretRecord,
  formatRelativeTime,
} from "../types.ts";
import { MarkdownMessage } from "./MarkdownMessage.tsx";

export type VaultPickerFilterTab = "all" | "notes" | "chats" | "secrets";

export interface VaultPickerPopoverProps {
  readonly query: string;
  readonly filterTab: VaultPickerFilterTab;
  readonly loading: boolean;
  readonly result: VaultSearchResponse | null;
  readonly error: string | null;
  readonly previewItem: VaultItemDetailRecord | null;
  readonly previewLoading: boolean;
  readonly previewError: string | null;
  readonly selectedItemIds: ReadonlySet<string>;
  readonly selectedSecretIds: ReadonlySet<string>;
  readonly onQueryChange: (next: string) => void;
  readonly onFilterTabChange: (tab: VaultPickerFilterTab) => void;
  readonly onPreviewItem: (item: VaultItemRecord) => void;
  readonly onClearPreview: () => void;
  readonly onSelectItem: (item: VaultItemRecord) => void;
  readonly onSelectSecret: (secret: VaultSecretRecord) => void;
  readonly onClose: () => void;
}

const FILTER_TABS: readonly { readonly id: VaultPickerFilterTab; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "notes", label: "Notes" },
  { id: "chats", label: "Chats" },
  { id: "secrets", label: "Secrets" },
];

function resolveItemBadgeLabel(item: VaultItemRecord): string {
  return item.kindLabel || item.space || item.kind;
}

interface VaultItemPreviewSheetProps {
  readonly item: VaultItemDetailRecord | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly attached: boolean;
  readonly onBack: () => void;
  readonly onAttach: (item: VaultItemDetailRecord) => void;
}

function VaultItemPreviewSheet({
  item,
  loading,
  error,
  attached,
  onBack,
  onAttach,
}: VaultItemPreviewSheetProps) {
  return (
    <div
      role="region"
      aria-label="Vault memory preview"
      className="flex flex-col gap-2.5 rounded-lg border border-foreground/10 bg-card/75 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/8 pb-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
          onClick={onBack}
        >
          ← Back
        </Button>
        {item ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="h-7 rounded-full px-3 text-xs"
            onClick={() => onAttach(item)}
          >
            {attached ? "Attached" : "Attach to Chat"}
          </Button>
        ) : null}
      </div>

      {loading && !item ? (
        <div className="flex items-center justify-center py-6">
          <Spinner size="sm" label="Loading Vault memory" />
        </div>
      ) : error ? (
        <Alert variant="warn" className="py-1.5 text-xs">
          {error}
        </Alert>
      ) : item ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="min-w-0 flex-1 text-sm font-semibold text-foreground">{item.title}</h3>
            <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              {resolveItemBadgeLabel(item)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
            {item.space ? <span>{item.space}</span> : null}
            {item.logicalPath ? <span className="truncate">{item.logicalPath}</span> : null}
            {item.createdAt ? (
              <span className="tabular-nums">{formatRelativeTime(item.createdAt)}</span>
            ) : null}
          </div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-foreground/8 bg-background/70 p-3">
            <MarkdownMessage text={item.body || item.snippet} className="text-xs" />
          </div>
        </div>
      ) : null}
    </div>
  );
}

interface VaultPickerResultsListProps {
  readonly items: readonly VaultItemRecord[];
  readonly secrets: readonly VaultSecretRecord[];
  readonly selectedItemIds: ReadonlySet<string>;
  readonly selectedSecretIds: ReadonlySet<string>;
  readonly onPreviewItem: (item: VaultItemRecord) => void;
  readonly onSelectItem: (item: VaultItemRecord) => void;
  readonly onSelectSecret: (secret: VaultSecretRecord) => void;
}

function VaultPickerResultsList({
  items,
  secrets,
  selectedItemIds,
  selectedSecretIds,
  onPreviewItem,
  onSelectItem,
  onSelectSecret,
}: VaultPickerResultsListProps) {
  return (
    <div className="flex max-h-60 flex-col gap-2.5 overflow-y-auto pr-0.5">
      {items.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="px-1 font-mono text-xs text-muted-foreground">
            Memory ({items.length})
          </span>
          <ul aria-label="Vault memory results" className="flex flex-col gap-1">
            {items.map((item) => {
              const attached = selectedItemIds.has(item.id);
              return (
                <li key={item.id} className="flex items-stretch gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    className={cn(
                      focusRing,
                      "flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                      attached
                        ? "border-foreground/20 bg-foreground/10"
                        : "border-foreground/8 bg-card/60 hover:border-foreground/18 hover:bg-foreground/6",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-xs font-medium text-foreground">
                        {item.title}
                      </span>
                      <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        {attached ? "Attached" : resolveItemBadgeLabel(item)}
                      </span>
                    </div>
                    {item.snippet ? (
                      <p className="line-clamp-2 text-xs text-muted-foreground">{item.snippet}</p>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    title={`Preview ${item.title}`}
                    onClick={() => onPreviewItem(item)}
                    className={cn(
                      focusRing,
                      "inline-flex shrink-0 items-center justify-center rounded-lg border border-foreground/8 bg-card/60 px-2 font-mono text-xs text-muted-foreground transition-colors hover:border-foreground/18 hover:bg-foreground/8 hover:text-foreground",
                    )}
                  >
                    Preview
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {secrets.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="px-1 font-mono text-xs text-muted-foreground">
            Secret Pointers ({secrets.length})
          </span>
          <ul aria-label="Vault secret pointers" className="flex flex-col gap-1">
            {secrets.map((secret) => {
              const attached = selectedSecretIds.has(secret.credId);
              return (
                <li key={secret.credId}>
                  <button
                    type="button"
                    onClick={() => onSelectSecret(secret)}
                    className={cn(
                      focusRing,
                      "flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                      attached
                        ? "border-warn/30 bg-warn/10"
                        : "border-foreground/8 bg-card/60 hover:border-foreground/18 hover:bg-foreground/6",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <svg
                        aria-hidden
                        width="12"
                        height="12"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="size-3.5 shrink-0 text-warn"
                      >
                        <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
                        <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
                      </svg>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-xs font-medium text-foreground">
                          {secret.label}
                        </span>
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {secret.credId}
                        </span>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
                      {attached ? "Attached" : "Pointer only"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function VaultPickerPopover({
  query,
  filterTab,
  loading,
  result,
  error,
  previewItem,
  previewLoading,
  previewError,
  selectedItemIds,
  selectedSecretIds,
  onQueryChange,
  onFilterTabChange,
  onPreviewItem,
  onClearPreview,
  onSelectItem,
  onSelectSecret,
  onClose,
}: VaultPickerPopoverProps) {
  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || typeof window === "undefined") return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (previewItem || previewLoading || previewError) {
            onClearPreview();
          } else {
            onClose();
          }
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [onClearPreview, onClose, previewError, previewItem, previewLoading],
  );

  const rawItems = result?.items ?? [];
  const rawSecrets = result?.secrets ?? [];
  const items = filterTab === "secrets" ? [] : rawItems;
  const secrets = filterTab === "notes" || filterTab === "chats" ? [] : rawSecrets;
  const hasAny = items.length > 0 || secrets.length > 0;
  const unavailable = result !== null && !result.available;
  const showingPreview = previewItem !== null || previewLoading || previewError !== null;

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Nubstack Vault picker"
      className="mb-2 flex max-w-full flex-col gap-2 overflow-hidden rounded-xl border border-foreground/12 bg-popover/95 p-3 shadow-lg backdrop-blur-2xl"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-xs font-semibold text-foreground">
            Nubstack Vault
          </span>
          {result?.available ? (
            <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              Read-only
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close vault picker"
          className="h-7 shrink-0 rounded-full px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
          onClick={onClose}
        >
          Close
        </Button>
      </div>

      {showingPreview ? (
        <VaultItemPreviewSheet
          item={previewItem}
          loading={previewLoading}
          error={previewError}
          attached={previewItem ? selectedItemIds.has(previewItem.id) : false}
          onBack={onClearPreview}
          onAttach={(detail) => {
            onClearPreview();
            onSelectItem(detail);
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              aria-label="Search Nubstack Vault"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search Nubstack memory & secret labels..."
              className="h-8 min-w-44 flex-1 rounded-lg border-foreground/12 bg-background/80 font-mono text-xs"
            />
            <div
              role="group"
              aria-label="Vault category filter"
              className="inline-flex h-8 items-center rounded-lg border border-foreground/10 bg-foreground/5 p-0.5"
            >
              {FILTER_TABS.map((tab) => {
                const active = filterTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onFilterTabChange(tab.id)}
                    className={cn(
                      focusRing,
                      "inline-flex h-full items-center whitespace-nowrap rounded-md px-2 text-xs font-medium transition-colors",
                      active
                        ? "bg-card/95 text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tab.label}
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

          {loading && !result ? (
            <div className="flex items-center justify-center py-5">
              <Spinner size="sm" label="Searching Nubstack Vault" />
            </div>
          ) : unavailable ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              Nubstack Vault unavailable (~/.nubstack/nubstack.db not detected).
            </p>
          ) : !hasAny ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              {query.trim()
                ? `No Vault memories or secret labels matching "${query.trim()}".`
                : "No Vault memories or secret labels indexed yet."}
            </p>
          ) : (
            <VaultPickerResultsList
              items={items}
              secrets={secrets}
              selectedItemIds={selectedItemIds}
              selectedSecretIds={selectedSecretIds}
              onPreviewItem={onPreviewItem}
              onSelectItem={onSelectItem}
              onSelectSecret={onSelectSecret}
            />
          )}
        </>
      )}
    </div>
  );
}
