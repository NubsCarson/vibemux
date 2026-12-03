// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Input, Spinner, cn, focusRing } from "@repo/ui";
import { type FormEvent, useState } from "react";
import {
  type PreviewSessionOutcome,
  type PreviewSessionResult,
  type PreviewUrlEntry,
  isLoopbackOrigin,
  normalizePreviewUrl,
  resolvePreviewIframeUrl,
} from "../types.ts";

export interface WebPreviewPaneProps {
  readonly url: string;
  readonly label?: string;
  readonly detectedUrls: readonly PreviewUrlEntry[];
  readonly loadingUrls?: boolean;
  readonly previewSession: PreviewSessionResult | null;
  readonly clientOrigin?: string;
  readonly onEnsurePreviewSession: () => Promise<PreviewSessionOutcome>;
  readonly onChangeUrl: (url: string, label?: string) => void;
  readonly onRefreshUrls?: () => void;
  readonly onClose: () => void;
}

interface ResolvedIframeOverride {
  readonly forUrl: string;
  readonly iframeUrl: string;
  readonly proxied: boolean;
}

function getEffectiveOrigin(explicitOrigin?: string): string {
  if (explicitOrigin && explicitOrigin.trim().length > 0) return explicitOrigin.trim();
  if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
  return "http://127.0.0.1:4390";
}

interface PreviewUrlChipsProps {
  readonly detectedUrls: readonly PreviewUrlEntry[];
  readonly activeUrl: string;
  readonly loadingUrls: boolean;
  readonly onSelectEntry: (entry: PreviewUrlEntry) => void;
}

function PreviewUrlChips({
  detectedUrls,
  activeUrl,
  loadingUrls,
  onSelectEntry,
}: PreviewUrlChipsProps) {
  if (detectedUrls.length === 0 && !loadingUrls) return null;

  return (
    <div
      aria-label="Detected preview URLs"
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-foreground/8 bg-card/40 px-3 py-1.5"
    >
      <span className="font-mono text-xs text-muted-foreground">Detected:</span>
      {detectedUrls.map((entry) => {
        const selected = activeUrl === entry.url;
        return (
          <button
            key={entry.url}
            type="button"
            aria-pressed={selected}
            title={entry.url}
            onClick={() => onSelectEntry(entry)}
            className={cn(
              focusRing,
              "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs transition-colors sm:min-h-6",
              selected
                ? "border-foreground/20 bg-foreground/10 text-foreground"
                : "border-foreground/10 bg-foreground/5 text-muted-foreground hover:border-foreground/20 hover:bg-foreground/8 hover:text-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                entry.isLoopback ? "bg-ok" : "bg-muted-foreground/60",
              )}
            />
            <span className="truncate">{entry.label}</span>
          </button>
        );
      })}
      {loadingUrls ? <Spinner size="sm" label="Detecting dev server URLs" /> : null}
    </div>
  );
}

export function WebPreviewPane({
  url,
  label,
  detectedUrls,
  loadingUrls = false,
  previewSession,
  clientOrigin,
  onEnsurePreviewSession,
  onChangeUrl,
  onRefreshUrls,
  onClose,
}: WebPreviewPaneProps) {
  const [draftState, setDraftState] = useState<{ readonly syncedUrl: string; readonly value: string }>(
    { syncedUrl: url, value: url },
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [proxyNotice, setProxyNotice] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [iframeOverride, setIframeOverride] = useState<ResolvedIframeOverride | null>(null);

  const inputValue = draftState.syncedUrl === url ? draftState.value : url;
  const effectiveOrigin = getEffectiveOrigin(clientOrigin);
  const normalizedActive = url.trim().length > 0 ? normalizePreviewUrl(url) : null;
  const activeUrl = normalizedActive?.ok ? normalizedActive.url : "";
  const matchedEntry = activeUrl
    ? detectedUrls.find((entry) => entry.url === activeUrl)
    : undefined;
  const defaultResolution = matchedEntry
    ? resolvePreviewIframeUrl(matchedEntry, effectiveOrigin, previewSession?.token)
    : { iframeUrl: activeUrl, proxied: false };
  const activeOverride =
    iframeOverride && iframeOverride.forUrl === activeUrl ? iframeOverride : null;
  const iframeSrc = activeOverride ? activeOverride.iframeUrl : defaultResolution.iframeUrl;
  const isProxied = activeOverride ? activeOverride.proxied : defaultResolution.proxied;

  async function selectEntry(entry: PreviewUrlEntry) {
    setValidationError(null);
    setProxyNotice(null);
    setDraftState({ syncedUrl: entry.url, value: entry.url });
    if (entry.isLoopback && entry.proxyPath && !isLoopbackOrigin(effectiveOrigin)) {
      const outcome = await onEnsurePreviewSession();
      if (outcome.ok) {
        const resolved = resolvePreviewIframeUrl(entry, effectiveOrigin, outcome.session.token);
        setIframeOverride({
          forUrl: entry.url,
          iframeUrl: resolved.iframeUrl,
          proxied: resolved.proxied,
        });
      } else {
        setProxyNotice(outcome.error);
        setIframeOverride(null);
      }
    } else {
      setIframeOverride(null);
    }
    onChangeUrl(entry.url, entry.label);
  }

  function handleSubmitUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const check = normalizePreviewUrl(inputValue);
    if (!check.ok) {
      setValidationError(check.error);
      return;
    }
    setValidationError(null);
    setProxyNotice(null);
    const matching = detectedUrls.find((entry) => entry.url === check.url);
    if (matching) {
      void selectEntry(matching);
      return;
    }
    setIframeOverride(null);
    setDraftState({ syncedUrl: check.url, value: check.url });
    onChangeUrl(check.url);
  }

  return (
    <section
      aria-label="Web preview pane"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background/55 backdrop-blur-md"
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-foreground/8 bg-card/65 px-3 py-2 backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-mono text-xs font-semibold text-foreground">
            {label || "Web Preview"}
          </span>
          {isProxied ? (
            <span className="shrink-0 rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              Tailscale Proxy
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onRefreshUrls ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Refresh detected preview URLs"
              className="min-h-9 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
              onClick={onRefreshUrls}
            >
              Scan
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Reload preview"
            disabled={!iframeSrc}
            className="min-h-9 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Reload
          </Button>
          {iframeSrc ? (
            <a
              href={iframeSrc}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open preview in new tab"
              className={cn(
                focusRing,
                "inline-flex min-h-9 items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0",
              )}
            >
              Open ↗
            </a>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Close web preview"
            className="min-h-9 rounded-md px-2 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
            onClick={onClose}
          >
            Close
          </Button>
        </div>
      </div>

      <form
        onSubmit={handleSubmitUrl}
        className="flex shrink-0 items-center gap-1.5 border-b border-foreground/8 bg-card/45 px-3 py-1.5"
      >
        <Input
          type="text"
          aria-label="Preview URL"
          value={inputValue}
          onChange={(event) => {
            setDraftState({ syncedUrl: url, value: event.target.value });
            if (validationError) setValidationError(null);
          }}
          placeholder="http://localhost:5173 or https://..."
          className="h-8 min-w-0 flex-1 rounded-lg border-foreground/12 bg-background/80 px-2.5 font-mono text-xs"
        />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          className="h-8 shrink-0 rounded-lg px-3 text-xs"
        >
          Go
        </Button>
      </form>

      <PreviewUrlChips
        detectedUrls={detectedUrls}
        activeUrl={activeUrl}
        loadingUrls={loadingUrls}
        onSelectEntry={(entry) => {
          void selectEntry(entry);
        }}
      />

      {validationError ? (
        <div className="shrink-0 border-b border-foreground/8 bg-card/50 px-3 py-2">
          <Alert variant="destructive" className="py-1.5 text-xs">
            {validationError}
          </Alert>
        </div>
      ) : null}

      {proxyNotice ? (
        <div className="shrink-0 border-b border-foreground/8 bg-card/50 px-3 py-2">
          <Alert variant="warn" className="py-1.5 text-xs">
            {proxyNotice}
          </Alert>
        </div>
      ) : null}

      {iframeSrc ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          <iframe
            key={`${iframeSrc}#${reloadNonce}`}
            title={label ? `Web preview: ${label}` : "Live web preview"}
            src={iframeSrc}
            sandbox="allow-scripts allow-forms allow-popups"
            referrerPolicy="no-referrer"
            className="h-full min-h-72 w-full flex-1 border-0 bg-background"
          />
        </div>
      ) : (
        <div className="flex min-h-56 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-sm font-medium text-foreground">Live Web Preview &amp; noVNC</p>
          <p className="max-w-xs text-xs text-muted-foreground">
            Enter an http:// or https:// URL above or pick a detected dev-server port to preview side-by-side.
          </p>
        </div>
      )}
    </section>
  );
}
