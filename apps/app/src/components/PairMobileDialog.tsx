// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Dialog, DialogClose, DialogContent, DialogTitle, Spinner, cn } from "@repo/ui";
import { useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import { formatShortTime } from "../types.ts";

export interface PairMobileDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

const NETWORK_TONES = {
  tailscale: "bg-ok/15 text-ok",
  lan: "bg-info/15 text-info",
  loopback: "bg-warn/15 text-warn",
} as const;

export function PairMobileDialog({ open, onOpenChange, state, store }: PairMobileDialogProps) {
  const [copied, setCopied] = useState(false);

  const pairing = state.pairing;
  const qrDataUri = pairing ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pairing.qrSvg)}` : "";

  function handleOpenChange(nextOpen: boolean) {
    setCopied(false);
    if (!nextOpen) {
      store.clearPairing();
    }
    onOpenChange(nextOpen);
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

        {state.pairingLoading ? (
          <div className="flex justify-center py-6">
            <Spinner label="Generating pairing QR code" />
          </div>
        ) : state.pairingError ? (
          <div className="flex flex-col gap-3">
            <Alert variant="warn">{state.pairingError}</Alert>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 rounded-full border-foreground/15 bg-card/50 sm:min-h-8"
                onClick={() => {
                  void store.requestPairing();
                }}
              >
                Retry
              </Button>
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
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2.5 py-0.5 font-mono font-medium uppercase",
                  NETWORK_TONES[pairing.network.preferredKind],
                )}
              >
                {pairing.network.preferredKind}
              </span>
              <span className="font-mono tabular-nums text-muted-foreground">
                Expires {formatShortTime(pairing.expiresAt)}
              </span>
            </div>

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

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:min-h-8"
                onClick={() => {
                  setCopied(false);
                  void store.requestPairing();
                }}
              >
                Regenerate
              </Button>
              <div className="flex items-center gap-2">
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
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
