// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  Input,
  Label,
  Spinner,
  cn,
} from "@repo/ui";
import { type FormEvent, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type PairingCreateResult,
  type PairingLanPosture,
  formatShortTime,
  formatShortTlsFingerprint,
} from "../types.ts";
import { StatusDot } from "./StatusPrimitives.tsx";

export interface PairMobileDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

const NETWORK_TONES = {
  tailscale: "border border-foreground/10 bg-foreground/5 text-foreground",
  lan: "border border-foreground/10 bg-foreground/5 text-muted-foreground",
  loopback: "border border-warn/25 bg-warn/12 text-warn",
} as const;

function resolveTlsPostureTag(lanPosture: PairingLanPosture | undefined): string | null {
  if (!lanPosture) return null;
  switch (lanPosture.mode) {
    case "tls_lan_with_vpn":
      return "Mullvad-Friendly LAN";
    case "tls_lan_direct":
      return "Direct LAN";
    case "tailscale":
      return "Tailscale";
    case "loopback_only":
      return "Loopback";
    case "http_lan":
      return lanPosture.vpnActive ? "VPN Active" : null;
    default: {
      const exhaustive: never = lanPosture.mode;
      return exhaustive;
    }
  }
}

function PairingTransportStatus({ pairing }: { readonly pairing: PairingCreateResult }) {
  const tlsFingerprint = pairing.tlsFingerprintSha256 ?? pairing.network.tlsFingerprintSha256;
  const lanPosture = pairing.network.lanPosture;
  const tlsEnabled = Boolean(tlsFingerprint || pairing.network.tls || lanPosture?.tlsEnabled);

  if (tlsEnabled) {
    const postureTag = resolveTlsPostureTag(lanPosture);
    return (
      <div
        role="status"
        aria-label="Host TLS pairing status"
        className="flex flex-col gap-1 rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <StatusDot tone="ok" label="TLS certificate pinned" />
            <span>TLS Cert-Pinned</span>
          </span>
          {postureTag ? (
            <span className="rounded-full border border-foreground/10 bg-background/60 px-2 py-0.5 font-mono text-xs text-muted-foreground">
              {postureTag}
            </span>
          ) : null}
        </div>
        {tlsFingerprint ? (
          <span
            title={`sha256:${tlsFingerprint}`}
            className="truncate font-mono text-xs tabular-nums text-muted-foreground"
          >
            SHA-256 {formatShortTlsFingerprint(tlsFingerprint)}
          </span>
        ) : null}
      </div>
    );
  }

  if (lanPosture && lanPosture.mode === "http_lan" && lanPosture.vpnActive && lanPosture.summary) {
    return (
      <div
        role="status"
        aria-label="LAN posture notice"
        className="flex items-center gap-2 rounded-lg border border-warn/25 bg-warn/10 px-3 py-2 text-xs text-warn"
      >
        <StatusDot tone="warn" label="VPN active over HTTP LAN" />
        <span className="min-w-0 flex-1">{lanPosture.summary}</span>
      </div>
    );
  }

  return null;
}

interface BaseUrlOverrideFormProps {
  readonly value: string;
  readonly loading: boolean;
  readonly primaryAction?: boolean;
  readonly onChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

function BaseUrlOverrideForm({
  value,
  loading,
  primaryAction = false,
  onChange,
  onSubmit,
}: BaseUrlOverrideFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1.5">
      <Label htmlFor="pair-base-url" className="text-xs text-muted-foreground">
        Base URL override (optional)
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id="pair-base-url"
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Auto-detect Tailscale / LAN URL"
          className="h-11 flex-1 font-mono text-xs sm:h-8"
        />
        <Button
          type="submit"
          variant={primaryAction ? "primary" : "outline"}
          size="sm"
          className={cn(
            "min-h-11 shrink-0 whitespace-nowrap rounded-full sm:h-8 sm:min-h-0",
            !primaryAction && "border-foreground/15 bg-card/50 hover:bg-foreground/8",
          )}
          loading={loading}
        >
          Generate QR
        </Button>
      </div>
    </form>
  );
}

export function PairMobileDialog({ open, onOpenChange, state, store }: PairMobileDialogProps) {
  const [copied, setCopied] = useState(false);
  const [baseUrlOverride, setBaseUrlOverride] = useState("");

  const pairing = state.pairing;
  const qrDataUri = pairing ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pairing.qrSvg)}` : "";

  function handleOpenChange(nextOpen: boolean) {
    setCopied(false);
    if (!nextOpen) {
      setBaseUrlOverride("");
      store.clearPairing();
    }
    onOpenChange(nextOpen);
  }

  function handleGenerateQr(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCopied(false);
    const trimmed = baseUrlOverride.trim();
    void store.requestPairing(trimmed.length > 0 ? trimmed : undefined);
  }

  async function handleCopy() {
    if (!pairing || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(pairing.fragmentUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Pair Mobile Device</DialogTitle>

        {state.pairingLoading && !pairing ? (
          <div className="flex justify-center py-6">
            <Spinner label="Generating pairing QR code" />
          </div>
        ) : state.pairingError ? (
          <div className="flex flex-col gap-3">
            <Alert variant="warn">{state.pairingError}</Alert>
            <BaseUrlOverrideForm
              value={baseUrlOverride}
              loading={state.pairingLoading}
              onChange={setBaseUrlOverride}
              onSubmit={handleGenerateQr}
            />
            <div className="flex justify-end">
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full sm:min-h-8">
                  Close
                </Button>
              </DialogClose>
            </div>
          </div>
        ) : pairing ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 font-mono font-medium uppercase",
                    NETWORK_TONES[pairing.network.preferredKind],
                  )}
                >
                  {pairing.network.preferredKind}
                </span>
                {pairing.network.baseUrl ? (
                  <span
                    title={pairing.network.baseUrl}
                    className="min-w-0 truncate font-mono text-muted-foreground"
                  >
                    {pairing.network.baseUrl}
                  </span>
                ) : null}
              </div>
              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                Expires {formatShortTime(pairing.expiresAt)}
              </span>
            </div>

            <PairingTransportStatus pairing={pairing} />

            <div className="mx-auto rounded-xl border border-foreground/10 bg-card/80 p-3 shadow-sm">
              <img
                src={qrDataUri}
                alt="Mobile pairing QR code"
                width={208}
                height={208}
                className="size-52 rounded-md"
              />
            </div>

            <code className="max-h-20 overflow-auto break-all rounded-lg border border-foreground/10 bg-foreground/5 px-3 py-2 font-mono text-xs text-foreground">
              {pairing.fragmentUrl}
            </code>

            <BaseUrlOverrideForm
              value={baseUrlOverride}
              loading={state.pairingLoading}
              onChange={setBaseUrlOverride}
              onSubmit={handleGenerateQr}
            />

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="min-h-11 rounded-full px-4 sm:min-h-8"
                onClick={() => {
                  void handleCopy();
                }}
              >
                {copied ? "Copied" : "Copy Link"}
              </Button>
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full sm:min-h-8">
                  Done
                </Button>
              </DialogClose>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <BaseUrlOverrideForm
              value={baseUrlOverride}
              loading={state.pairingLoading}
              primaryAction
              onChange={setBaseUrlOverride}
              onSubmit={handleGenerateQr}
            />
            <div className="flex justify-end">
              <DialogClose asChild>
                <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full sm:min-h-8">
                  Close
                </Button>
              </DialogClose>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
