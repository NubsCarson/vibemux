// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Input, Spinner, cn, focusRing } from "@repo/ui";
import { useCallback } from "react";
import {
  type VaultItemRecord,
  type VaultSearchResponse,
  type VaultSecretRecord,
} from "../types.ts";

export interface VaultPickerPopoverProps {
  readonly query: string;
  readonly loading: boolean;
  readonly result: VaultSearchResponse | null;
  readonly error: string | null;
  readonly selectedItemIds: ReadonlySet<string>;
  readonly selectedSecretIds: ReadonlySet<string>;
  readonly onQueryChange: (next: string) => void;
  readonly onSelectItem: (item: VaultItemRecord) => void;
  readonly onSelectSecret: (secret: VaultSecretRecord) => void;
  readonly onClose: () => void;
}

export function VaultPickerPopover({
  query,
  loading,
  result,
  error,
  selectedItemIds,
  selectedSecretIds,
  onQueryChange,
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
          onClose();
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [onClose],
  );

  const items = result?.items ?? [];
  const secrets = result?.secrets ?? [];
  const hasAny = items.length > 0 || secrets.length > 0;
  const unavailable = result !== null && !result.available;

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
            <span className="shrink-0 rounded-full border border-ok/25 bg-ok/12 px-2 py-0.5 font-mono text-xs text-ok">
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

      <Input
        type="text"
        aria-label="Search Nubstack Vault"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder="Search Nubstack memory & secret labels..."
        className="h-8 rounded-lg border-foreground/12 bg-background/80 font-mono text-xs"
      />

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
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => onSelectItem(item)}
                        className={cn(
                          focusRing,
                          "flex w-full flex-col gap-0.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                          attached
                            ? "border-primary/30 bg-primary/10"
                            : "border-foreground/8 bg-card/60 hover:border-foreground/18 hover:bg-foreground/6",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate text-xs font-medium text-foreground">
                            {item.title}
                          </span>
                          <span className="shrink-0 rounded-full border border-foreground/10 bg-background/70 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                            {attached ? "Attached" : item.space || item.kind}
                          </span>
                        </div>
                        {item.snippet ? (
                          <p className="line-clamp-2 text-xs text-muted-foreground">
                            {item.snippet}
                          </p>
                        ) : null}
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
                            ? "border-warn/35 bg-warn/12"
                            : "border-foreground/8 bg-card/60 hover:border-warn/30 hover:bg-warn/8",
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
                        <span className="shrink-0 rounded-full border border-warn/25 bg-warn/10 px-2 py-0.5 font-mono text-xs text-warn">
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
      )}
    </div>
  );
}
