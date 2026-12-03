// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  EmptyState,
  Input,
  Label,
  Progress,
  cn,
} from "@repo/ui";
import { type FormEvent, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type AccountRecord,
  formatCompactPath,
  formatShortTime,
  normalizeProvider,
} from "../types.ts";
import { OfflinePanelState, Select, StatusDot } from "./StatusPrimitives.tsx";

export interface PanelQuotasProps {
  readonly state: ControlPlaneState;
  readonly store: ControlPlaneStore;
}

const PROVIDERS: readonly {
  readonly id: "claude" | "codex" | "agy";
  readonly title: string;
  readonly envVar: string;
}[] = [
  { id: "claude", title: "Claude Code", envVar: "CLAUDE_CONFIG_DIR" },
  { id: "codex", title: "OpenAI Codex", envVar: "CODEX_HOME" },
  { id: "agy", title: "Antigravity (agy)", envVar: "AGY_ACCOUNT" },
];

interface AddAccountDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly onSubmit: (payload: Record<string, unknown>) => Promise<boolean>;
}

function AddAccountDialog({ open, onOpenChange, busy, onSubmit }: AddAccountDialogProps) {
  const [id, setId] = useState("");
  const [provider, setProvider] = useState<"claude" | "codex" | "agy">("claude");
  const [label, setLabel] = useState("");
  const [profileDir, setProfileDir] = useState("");
  const [cap5h, setCap5h] = useState("100");
  const [capWeekly, setCapWeekly] = useState("500");

  const envHint = PROVIDERS.find((p) => p.id === provider)?.envVar ?? "CLAUDE_CONFIG_DIR";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!id.trim() || !label.trim()) return;
    const ok = await onSubmit({
      id: id.trim(),
      provider,
      label: label.trim(),
      ...(profileDir.trim() ? { profileDir: profileDir.trim() } : {}),
      cap5h: Math.max(1, Number(cap5h) || 100),
      capWeekly: Math.max(1, Number(capWeekly) || 500),
    });
    if (ok) {
      setId("");
      setLabel("");
      setProfileDir("");
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md rounded-xl border-foreground/10 bg-popover/85 shadow-lg backdrop-blur-xl">
        <DialogTitle>Add Account Profile</DialogTitle>
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="flex flex-col gap-3.5"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="acct-id">Account ID</Label>
              <Input
                id="acct-id"
                value={id}
                onChange={(event) => setId(event.target.value)}
                placeholder="claude-max-b"
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="acct-provider">Official Harness</Label>
              <Select
                id="acct-provider"
                value={provider}
                onChange={(event) => setProvider(normalizeProvider(event.target.value))}
              >
                <option value="claude">claude (CLAUDE_CONFIG_DIR)</option>
                <option value="codex">codex (CODEX_HOME)</option>
                <option value="agy">agy (AGY_ACCOUNT)</option>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="acct-label">Label</Label>
            <Input
              id="acct-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Work Max Subscription"
              required
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="acct-profile">{envHint}</Label>
            <Input
              id="acct-profile"
              value={profileDir}
              onChange={(event) => setProfileDir(event.target.value)}
              placeholder={`~/.vibemux/profiles/${provider}-b`}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="acct-cap-5h">5-hour cap</Label>
              <Input
                id="acct-cap-5h"
                type="number"
                min={1}
                value={cap5h}
                onChange={(event) => setCap5h(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="acct-cap-weekly">Weekly cap</Label>
              <Input
                id="acct-cap-weekly"
                type="number"
                min={1}
                value={capWeekly}
                onChange={(event) => setCapWeekly(event.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <DialogClose asChild>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
              Save Profile
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface AccountRowProps {
  readonly account: AccountRecord;
  readonly nowMs: number;
  readonly isActive: boolean;
  readonly busy: boolean;
  readonly onSimulateRateLimit: (window: "5h" | "weekly") => void;
}

function AccountRow({ account, nowMs, isActive, busy, onSimulateRateLimit }: AccountRowProps) {
  const inCooldown = account.cooldownUntil > nowMs;
  const pct5h = Math.min(100, Math.round((account.used5h / Math.max(1, account.cap5h)) * 100));
  const pctWeekly = Math.min(100, Math.round((account.usedWeekly / Math.max(1, account.capWeekly)) * 100));

  const statusTone = account.disabled ? "muted" : inCooldown ? "warn" : isActive ? "ok" : "muted";
  const statusLabel = account.disabled ? "Disabled" : inCooldown ? "Cooldown" : isActive ? "Active" : "Ready";

  return (
    <li className={cn("flex flex-col gap-2.5 px-4 py-3.5", isActive && "bg-foreground/5")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <StatusDot tone={statusTone} label={`Account ${account.label} ${statusLabel}`} />
          <span className="truncate text-sm font-medium text-foreground">{account.label}</span>
          <span className="font-mono text-xs text-muted-foreground">{account.id}</span>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 font-mono text-xs",
              inCooldown
                ? "border-warn/25 bg-warn/12 text-warn"
                : isActive
                  ? "border-foreground/15 bg-foreground/8 text-foreground"
                  : "border-foreground/10 bg-foreground/5 text-muted-foreground",
            )}
          >
            {statusLabel}
          </span>
          {inCooldown ? (
            <span className="font-mono text-xs text-warn">
              until {formatShortTime(account.cooldownUntil)}
            </span>
          ) : null}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 rounded-full border-foreground/15 bg-card/50 hover:bg-foreground/8 sm:h-7 sm:min-h-0"
          disabled={account.disabled || inCooldown}
          loading={busy}
          onClick={() => onSimulateRateLimit("5h")}
        >
          Simulate 429
        </Button>
      </div>

      {account.profileDir ? (
        <span
          title={account.profileDir}
          className="truncate font-mono text-xs text-muted-foreground"
        >
          {formatCompactPath(account.profileDir, 3)}
        </span>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">5-hour window</span>
            <span className="font-mono tabular-nums text-foreground">
              {account.used5h} / {account.cap5h} ({pct5h}%)
            </span>
          </div>
          <Progress
            aria-label={`${account.label} 5-hour quota usage`}
            value={account.used5h}
            max={account.cap5h}
            className="h-1"
          />
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Weekly window</span>
            <span className="font-mono tabular-nums text-foreground">
              {account.usedWeekly} / {account.capWeekly} ({pctWeekly}%)
            </span>
          </div>
          <Progress
            aria-label={`${account.label} weekly quota usage`}
            value={account.usedWeekly}
            max={account.capWeekly}
            className="h-1"
          />
        </div>
      </div>
    </li>
  );
}

export function PanelQuotas({ state, store }: PanelQuotasProps) {
  const [addOpen, setAddOpen] = useState(false);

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

  const snapshot = state.snapshot;
  const nowMs = state.snapshotReceivedAt;
  const readyCount = snapshot.accounts.filter((a) => !a.disabled && a.cooldownUntil <= nowMs).length;
  const cooldownCount = snapshot.accounts.filter((a) => a.cooldownUntil > nowMs).length;
  const availableClis = snapshot.daemon.harnesses
    .filter((h) => h.available)
    .map((h) => h.id)
    .join(", ");

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/8 pb-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-base font-semibold tracking-tight text-foreground">Quotas</h1>
            <p className="font-mono text-xs text-muted-foreground">
              active:{snapshot.quotaPolicy.activeAccountId || "none"} · {readyCount}/{snapshot.accounts.length} ready · {cooldownCount} cooldown
              {availableClis ? ` · CLIs: ${availableClis}` : ""}
            </p>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="min-h-11 rounded-full px-4 sm:min-h-8"
            onClick={() => setAddOpen(true)}
          >
            + Add Profile
          </Button>
        </div>

        {snapshot.quotaPolicy.blockedReason ? (
          <Alert variant="destructive">Quota router blocked: {snapshot.quotaPolicy.blockedReason}</Alert>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-xl border border-foreground/10 bg-card/60 px-4 py-3 shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <Checkbox
              id="cross-provider-failover"
              checked={snapshot.quotaPolicy.allowCrossProviderFailover}
              disabled={state.busyAction === "quota-policy"}
              onCheckedChange={(checked) => {
                void store.runAction(
                  "quota-policy",
                  "/api/accounts/policy",
                  { allowCrossProviderFailover: checked === true },
                  checked === true
                    ? "Enabled cross-provider failover"
                    : "Disabled cross-provider failover",
                );
              }}
            />
            <Label htmlFor="cross-provider-failover" className="text-sm font-normal">
              Allow cross-provider failover
            </Label>
          </div>
          <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
            Auto-rotates on 429
          </span>
        </div>

        {snapshot.accounts.length === 0 ? (
          <div className="rounded-xl border border-foreground/10 bg-card/60 p-6 shadow-sm backdrop-blur-md">
            <EmptyState title="No subscription accounts registered yet">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 rounded-full border-foreground/15 bg-card/50 sm:min-h-8"
                onClick={() => setAddOpen(true)}
              >
                + Add Profile
              </Button>
            </EmptyState>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {PROVIDERS.map((group) => {
              const members = snapshot.accounts.filter((a) => normalizeProvider(a.provider) === group.id);
              if (members.length === 0) return null;
              return (
                <section key={group.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h2 className="text-xs font-medium text-muted-foreground">{group.title}</h2>
                    <span className="font-mono text-xs text-muted-foreground/80">{group.envVar}</span>
                  </div>
                  <ul className="divide-y divide-foreground/8 overflow-hidden rounded-xl border border-foreground/10 bg-card/60 shadow-sm backdrop-blur-md">
                    {members.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        nowMs={nowMs}
                        isActive={account.active || snapshot.quotaPolicy.activeAccountId === account.id}
                        busy={state.busyAction === `ratelimit:${account.id}`}
                        onSimulateRateLimit={(window) => {
                          void store.runAction(
                            `ratelimit:${account.id}`,
                            `/api/accounts/${encodeURIComponent(account.id)}/rate-limit`,
                            { cooldownSeconds: 300, window },
                            `Marked ${account.label} rate-limited (${window})`,
                          );
                        }}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>

      <AddAccountDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        busy={state.busyAction === "add-account"}
        onSubmit={async (payload) => {
          const res = await store.runAction(
            "add-account",
            "/api/accounts",
            payload,
            `Registered account ${String(payload.id)}`,
          );
          return res.ok;
        }}
      />
    </div>
  );
}
