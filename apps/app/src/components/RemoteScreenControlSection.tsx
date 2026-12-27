// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Spinner,
  cn,
  focusRing,
} from "@repo/ui";
import { useState } from "react";
import {
  type KeepAwakeStatus,
  type RemoteReadinessStatus,
  isHttpPreviewUrl,
  isVncSchemeUrl,
  resolveSafeScreenHref,
} from "../types.ts";
import { StatusDot } from "./StatusPrimitives.tsx";

function copyText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
    return Promise.resolve(false);
  }
  return navigator.clipboard
    .writeText(text)
    .then(() => true)
    .catch(() => false);
}

interface CopyableCommandRowProps {
  readonly id: string;
  readonly label: string;
  readonly command: string;
  readonly copiedId: string | null;
  readonly onCopy: (id: string, value: string) => void;
}

function CopyableCommandRow({ id, label, command, copiedId, onCopy }: CopyableCommandRowProps) {
  const isCopied = copiedId === id;
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-foreground/10 bg-background/70 px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Copy ${label}`}
          className="min-h-9 shrink-0 rounded-full px-2.5 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
          onClick={() => onCopy(id, command)}
        >
          {isCopied ? "Copied" : "Copy"}
        </Button>
      </div>
      <code className="overflow-x-auto break-all font-mono text-xs text-foreground">{command}</code>
    </div>
  );
}

interface RemoteReadinessCardsProps {
  readonly status: RemoteReadinessStatus;
  readonly keepAwake: KeepAwakeStatus | undefined;
  readonly keepAwakeBusy: boolean;
  readonly onToggleKeepAwake: (enabled: boolean) => void;
}

function RemoteReadinessCards({
  status,
  keepAwake,
  keepAwakeBusy,
  onToggleKeepAwake,
}: RemoteReadinessCardsProps) {
  const ts = status.tailscale;
  const screen = status.screenSharing;
  const kaEnabled = keepAwake ? keepAwake.enabled : status.keepAwake.enabled;
  const kaActive = keepAwake ? keepAwake.active : status.keepAwake.active;
  const kaSupported = keepAwake ? keepAwake.supported : status.keepAwake.supported;

  const tsTone = ts.reachable ? "ok" : ts.installed ? "warn" : "muted";
  const tsValue = ts.magicDnsName ?? ts.ipv4 ?? (ts.installed ? (ts.backendState ?? "Offline") : "Not installed");
  const screenTone = screen.ready ? "ok" : screen.applicable ? "warn" : "muted";
  const screenValue = screen.ready
    ? `Port :${screen.port} ready`
    : screen.applicable
      ? "Screen Sharing off"
      : "Non-macOS host";
  const kaTone = !kaSupported ? "muted" : kaActive ? "ok" : kaEnabled ? "info" : "muted";
  const kaValue = !kaSupported ? "N/A" : kaActive ? "Active" : kaEnabled ? "Standby" : "Off";

  return (
    <div className="grid gap-2 sm:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <StatusDot tone={tsTone} label={`Tailscale ${ts.reachable ? "reachable" : "not ready"}`} />
          <span>Tailscale</span>
        </span>
        <span title={tsValue} className="truncate font-mono text-xs font-medium text-foreground">
          {tsValue}
        </span>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {ts.running ? (ts.magicDnsEnabled ? "MagicDNS active" : "Tailnet active") : ts.reachable ? "Interface detected" : "Setup required"}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <StatusDot tone={screenTone} label={`Mac Screen Sharing ${screen.ready ? "ready" : "inactive"}`} />
          <span>Mac Screen</span>
        </span>
        <span className="truncate font-mono text-xs font-medium text-foreground">{screenValue}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {status.novnc.ready ? "noVNC + VNC ready" : "Screens 5 / Jump / RealVNC"}
        </span>
      </div>

      <div className="flex min-w-0 flex-col justify-between gap-1 rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <StatusDot tone={kaTone} label={`Keep-Awake ${kaValue}`} pulse={kaActive} />
            <span>Keep-Awake</span>
          </span>
          <button
            type="button"
            aria-label="Toggle Remote Keep-Awake"
            aria-pressed={kaEnabled}
            disabled={!kaSupported || keepAwakeBusy}
            onClick={() => onToggleKeepAwake(!kaEnabled)}
            className={cn(
              focusRing,
              "min-h-8 rounded-full border px-2 font-mono text-xs font-medium transition-colors disabled:opacity-45 sm:h-6 sm:min-h-0",
              kaActive
                ? "border-ok/30 bg-ok/10 text-ok hover:bg-ok/15"
                : kaEnabled
                  ? "border-foreground/15 bg-card/80 text-foreground hover:bg-foreground/10"
                  : "border-foreground/10 text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
            )}
          >
            {kaEnabled ? "On" : "Off"}
          </button>
        </div>
        <span className="truncate font-mono text-xs font-medium text-foreground">{kaValue}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {kaActive
            ? (keepAwake?.reason ?? status.keepAwake.reason ?? "macOS caffeinate active")
            : kaEnabled
              ? "Auto-engages while running"
              : "Idle sleep allowed"}
        </span>
      </div>
    </div>
  );
}

interface ScreenLaunchBarProps {
  readonly status: RemoteReadinessStatus;
  readonly localNodeScreenUrl: string | null;
  readonly savingLocalScreen: boolean;
  readonly copiedId: string | null;
  readonly onCopy: (id: string, value: string) => void;
  readonly onOpenScreenPreview?: (url: string, label: string) => void;
  readonly onSaveLocalScreenUrl?: (vncUrl: string) => Promise<boolean>;
}

function ScreenLaunchBar({
  status,
  localNodeScreenUrl,
  savingLocalScreen,
  copiedId,
  onCopy,
  onOpenScreenPreview,
  onSaveLocalScreenUrl,
}: ScreenLaunchBarProps) {
  const configuredSafe = resolveSafeScreenHref(localNodeScreenUrl ?? status.screenSharing.configuredUrl);
  const vncTailscaleSafe = resolveSafeScreenHref(
    status.screenSharing.tailscaleVncUrl ?? status.screenSharing.magicDnsVncUrl,
  );
  const novncHttpsSafe = resolveSafeScreenHref(status.novnc.tailscaleHttpsUrl);
  const primaryUrl = configuredSafe ?? resolveSafeScreenHref(status.recommendedScreenUrl) ?? vncTailscaleSafe;
  const secondaryUrl =
    primaryUrl && vncTailscaleSafe && primaryUrl !== vncTailscaleSafe
      ? vncTailscaleSafe
      : primaryUrl && novncHttpsSafe && primaryUrl !== novncHttpsSafe && status.novnc.ready
        ? novncHttpsSafe
        : null;

  if (!primaryUrl) {
    return (
      <div className="flex flex-col gap-1.5 rounded-lg border border-warn/25 bg-warn/8 px-3 py-2.5 text-xs text-warn">
        <span className="font-medium">Remote screen link not ready yet</span>
        <span className="text-muted-foreground">
          Connect Tailscale on this Mac to auto-generate a private vnc:// link, or save a safe Tailscale noVNC HTTPS URL to the local node.
        </span>
      </div>
    );
  }

  const primaryIsHttp = isHttpPreviewUrl(primaryUrl);
  const primaryIsVnc = isVncSchemeUrl(primaryUrl);
  const canSaveToLocalNode = Boolean(
    onSaveLocalScreenUrl && primaryUrl !== resolveSafeScreenHref(localNodeScreenUrl),
  );

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-foreground/10 bg-background/70 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs font-medium text-foreground">
            {primaryIsHttp ? "1-Tap Remote Screen (Browser noVNC)" : "1-Tap Remote Screen (Tailscale VNC)"}
          </span>
          <code title={primaryUrl} className="truncate font-mono text-xs text-muted-foreground">
            {primaryUrl}
          </code>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {primaryIsHttp && onOpenScreenPreview ? (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                aria-label="Launch Remote Mac Screen"
                className="min-h-11 rounded-full px-3.5 text-xs sm:h-8 sm:min-h-0"
                onClick={() => onOpenScreenPreview(primaryUrl, "Remote Mac Screen")}
              >
                Open Mac Screen
              </Button>
              <a
                href={primaryUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open Remote Mac Screen in new tab"
                className={cn(
                  focusRing,
                  "inline-flex min-h-11 items-center rounded-full border border-foreground/15 bg-card/60 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-foreground/10 sm:h-8 sm:min-h-0",
                )}
              >
                Tab ↗
              </a>
            </>
          ) : primaryIsHttp ? (
            <a
              href={primaryUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Launch Remote Mac Screen"
              className={cn(
                focusRing,
                "inline-flex min-h-11 items-center rounded-full bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 sm:h-8 sm:min-h-0",
              )}
            >
              Open Mac Screen ↗
            </a>
          ) : primaryIsVnc ? (
            <a
              href={primaryUrl}
              aria-label="Launch Remote Mac Screen"
              className={cn(
                focusRing,
                "inline-flex min-h-11 items-center rounded-full bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 sm:h-8 sm:min-h-0",
              )}
            >
              Open Mac Screen (VNC) ↗
            </a>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Copy screen URL"
            className="min-h-11 rounded-full border-foreground/15 bg-card/50 px-3 text-xs hover:bg-foreground/8 sm:h-8 sm:min-h-0"
            onClick={() => onCopy("primary-screen-url", primaryUrl)}
          >
            {copiedId === "primary-screen-url" ? "Copied" : "Copy URL"}
          </Button>
        </div>
      </div>

      {secondaryUrl || canSaveToLocalNode ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-foreground/8 pt-2 text-xs">
          {secondaryUrl ? (
            <a
              href={secondaryUrl}
              {...(isHttpPreviewUrl(secondaryUrl) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className={cn(
                focusRing,
                "inline-flex min-h-9 items-center rounded-full border border-foreground/12 bg-foreground/5 px-2.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground sm:h-7 sm:min-h-0",
              )}
            >
              {isVncSchemeUrl(secondaryUrl) ? `VNC: ${secondaryUrl} ↗` : `noVNC: ${secondaryUrl} ↗`}
            </a>
          ) : null}
          {canSaveToLocalNode && onSaveLocalScreenUrl ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              loading={savingLocalScreen}
              className="min-h-9 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
              onClick={() => {
                void onSaveLocalScreenUrl(primaryUrl);
              }}
            >
              Save to Local Node
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

interface RemoteSetupInstructionsProps {
  readonly status: RemoteReadinessStatus;
  readonly copiedId: string | null;
  readonly onCopy: (id: string, value: string) => void;
}

function RemoteSetupInstructions({ status, copiedId, onCopy }: RemoteSetupInstructionsProps) {
  const daemonServeCmd = `tailscale serve --bg http://127.0.0.1:${String(status.daemonPort)}`;
  return (
    <div
      data-testid="remote-setup-instructions"
      className="flex flex-col gap-2.5 border-t border-foreground/8 pt-3"
    >
      {status.setupHints.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {status.setupHints.map((hint) => (
            <li
              key={hint.id}
              className={cn(
                "flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-xs",
                hint.severity === "warn"
                  ? "border-warn/25 bg-warn/8"
                  : "border-foreground/10 bg-foreground/5",
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">{hint.title}</span>
                {hint.command ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Copy command for ${hint.title}`}
                    className="min-h-9 rounded-full border-foreground/15 px-2.5 font-mono text-xs sm:h-6 sm:min-h-0"
                    onClick={() => onCopy(`hint:${hint.id}`, hint.command ?? "")}
                  >
                    {copiedId === `hint:${hint.id}` ? "Copied" : "Copy"}
                  </Button>
                ) : null}
              </div>
              <p className="text-muted-foreground">{hint.detail}</p>
              {hint.command ? (
                <code className="overflow-x-auto break-all rounded-md bg-background/70 px-2 py-1 font-mono text-xs text-foreground">
                  {hint.command}
                </code>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          Safe Copyable Commands (Tailscale / Loopback Only — Never 0.0.0.0)
        </span>
        <CopyableCommandRow
          id="daemon-serve"
          label="Publish Vibemux over Tailscale HTTPS"
          command={daemonServeCmd}
          copiedId={copiedId}
          onCopy={onCopy}
        />
        <CopyableCommandRow
          id="websockify-loopback"
          label="Loopback-bound websockify + noVNC"
          command={status.novnc.loopbackCommand}
          copiedId={copiedId}
          onCopy={onCopy}
        />
        <CopyableCommandRow
          id="novnc-ts-serve"
          label="Publish noVNC privately via Tailscale Serve HTTPS"
          command={status.novnc.tailscaleServeCommand}
          copiedId={copiedId}
          onCopy={onCopy}
        />
        {status.novnc.tailscaleBoundCommand ? (
          <CopyableCommandRow
            id="websockify-tailscale"
            label="Direct Tailscale-IP bound websockify"
            command={status.novnc.tailscaleBoundCommand}
            copiedId={copiedId}
            onCopy={onCopy}
          />
        ) : null}
      </div>
    </div>
  );
}

export interface RemoteScreenControlSectionProps {
  readonly status: RemoteReadinessStatus | null;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly keepAwake?: KeepAwakeStatus;
  readonly keepAwakeBusy: boolean;
  readonly localNodeScreenUrl: string | null;
  readonly savingLocalScreen: boolean;
  readonly compact?: boolean;
  readonly onRefresh: () => void;
  readonly onToggleKeepAwake: (enabled: boolean) => void;
  readonly onOpenScreenPreview?: (url: string, label: string) => void;
  readonly onSaveLocalScreenUrl?: (vncUrl: string) => Promise<boolean>;
}

export function RemoteScreenControlSection({
  status,
  loading,
  loaded,
  error,
  keepAwake,
  keepAwakeBusy,
  localNodeScreenUrl,
  savingLocalScreen,
  compact = false,
  onRefresh,
  onToggleKeepAwake,
  onOpenScreenPreview,
  onSaveLocalScreenUrl,
}: RemoteScreenControlSectionProps) {
  const [setupExpandedOverride, setSetupExpandedOverride] = useState<boolean | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const needsSetup = status ? !status.readyForRemotePhone || !status.readyForScreenControl : false;
  const showSetup = setupExpandedOverride ?? needsSetup;

  function handleCopy(id: string, value: string) {
    void copyText(value).then((ok) => {
      if (ok) setCopiedId(id);
    });
  }

  return (
    <section
      aria-label="Remote & Screen Control"
      data-testid="remote-screen-control"
      className={cn(
        "flex flex-col gap-3",
        !compact && "rounded-xl border border-foreground/10 bg-card/60 p-4 shadow-sm backdrop-blur-md",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-xs font-semibold text-foreground">Remote &amp; Screen Control</h2>
          {status ? (
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-xs font-medium",
                status.readyForRemotePhone && status.readyForScreenControl
                  ? "border-ok/25 bg-ok/10 text-ok"
                  : status.readyForRemotePhone
                    ? "border-info/30 bg-info/10 text-info"
                    : "border-warn/30 bg-warn/10 text-warn",
              )}
            >
              <StatusDot
                tone={
                  status.readyForRemotePhone && status.readyForScreenControl
                    ? "ok"
                    : status.readyForRemotePhone
                      ? "info"
                      : "warn"
                }
                label="Remote readiness state"
              />
              <span>
                {status.readyForRemotePhone && status.readyForScreenControl
                  ? "Phone + Screen Ready"
                  : status.readyForRemotePhone
                    ? "Tailscale Ready"
                    : "Setup Needed"}
              </span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {status ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={showSetup}
              className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
              onClick={() => setSetupExpandedOverride(!showSetup)}
            >
              {showSetup ? "Hide Setup" : "Setup Guide"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Refresh remote readiness"
            loading={loading}
            className="min-h-11 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-7 sm:min-h-0"
            onClick={onRefresh}
          >
            Refresh
          </Button>
        </div>
      </div>

      {loading && !loaded ? (
        <div className="flex items-center justify-center py-4">
          <Spinner size="sm" label="Probing Tailscale and Mac Screen Sharing" />
        </div>
      ) : error && !status ? (
        <Alert variant="warn" className="py-2 text-xs">
          {error}
        </Alert>
      ) : status ? (
        <>
          <RemoteReadinessCards
            status={status}
            keepAwake={keepAwake}
            keepAwakeBusy={keepAwakeBusy}
            onToggleKeepAwake={onToggleKeepAwake}
          />

          <ScreenLaunchBar
            status={status}
            localNodeScreenUrl={localNodeScreenUrl}
            savingLocalScreen={savingLocalScreen}
            copiedId={copiedId}
            onCopy={handleCopy}
            {...(onOpenScreenPreview ? { onOpenScreenPreview } : {})}
            {...(onSaveLocalScreenUrl ? { onSaveLocalScreenUrl } : {})}
          />

          {status.recommendedDaemonUrl ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-foreground/8 bg-foreground/5 px-3 py-1.5 text-xs">
              <span className="truncate font-mono text-muted-foreground">
                Phone URL: <span className="text-foreground">{status.recommendedDaemonUrl}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Copy phone daemon URL"
                className="min-h-9 rounded-full px-2.5 font-mono text-xs text-muted-foreground hover:bg-foreground/8 hover:text-foreground sm:h-6 sm:min-h-0"
                onClick={() => handleCopy("phone-daemon-url", status.recommendedDaemonUrl)}
              >
                {copiedId === "phone-daemon-url" ? "Copied" : "Copy"}
              </Button>
            </div>
          ) : null}

          {showSetup ? (
            <RemoteSetupInstructions status={status} copiedId={copiedId} onCopy={handleCopy} />
          ) : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          Tap Refresh to probe live Tailscale, Keep-Awake, and macOS Screen Sharing readiness.
        </p>
      )}
    </section>
  );
}

export interface RemoteScreenDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly status: RemoteReadinessStatus | null;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly keepAwake?: KeepAwakeStatus;
  readonly keepAwakeBusy: boolean;
  readonly localNodeScreenUrl: string | null;
  readonly savingLocalScreen: boolean;
  readonly onRefresh: () => void;
  readonly onToggleKeepAwake: (enabled: boolean) => void;
  readonly onOpenScreenPreview?: (url: string, label: string) => void;
  readonly onSaveLocalScreenUrl?: (vncUrl: string) => Promise<boolean>;
}

export function RemoteScreenDialog({
  open,
  onOpenChange,
  status,
  loading,
  loaded,
  error,
  keepAwake,
  keepAwakeBusy,
  localNodeScreenUrl,
  savingLocalScreen,
  onRefresh,
  onToggleKeepAwake,
  onOpenScreenPreview,
  onSaveLocalScreenUrl,
}: RemoteScreenDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] max-w-xl overflow-y-auto rounded-xl border-foreground/10 bg-popover/90 shadow-lg backdrop-blur-xl">
        <DialogTitle>Always-On Mac &amp; Screen Control</DialogTitle>
        <RemoteScreenControlSection
          status={status}
          loading={loading}
          loaded={loaded}
          error={error}
          {...(keepAwake ? { keepAwake } : {})}
          keepAwakeBusy={keepAwakeBusy}
          localNodeScreenUrl={localNodeScreenUrl}
          savingLocalScreen={savingLocalScreen}
          compact
          onRefresh={onRefresh}
          onToggleKeepAwake={onToggleKeepAwake}
          {...(onOpenScreenPreview
            ? {
                onOpenScreenPreview: (url, label) => {
                  onOpenChange(false);
                  onOpenScreenPreview(url, label);
                },
              }
            : {})}
          {...(onSaveLocalScreenUrl ? { onSaveLocalScreenUrl } : {})}
        />
        <div className="flex justify-end pt-1">
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full sm:min-h-8">
              Done
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
