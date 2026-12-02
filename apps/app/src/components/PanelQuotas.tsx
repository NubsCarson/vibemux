// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Alert, Button, Card, CardFooter, CardTitle, Checkbox, EmptyState, Input, Label, Progress, cn } from "@repo/ui";
import { type FormEvent, useState } from "react";
import { type ControlPlaneState, type ControlPlaneStore } from "../controlPlaneStore.ts";
import {
  type AccountRecord,
  formatShortTime,
  normalizeProvider,
} from "../types.ts";
import { MetricTile, OfflinePanelState, Select, StatusDot } from "./StatusPrimitives.tsx";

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

interface AddAccountFormProps {
  readonly busy: boolean;
  readonly onSubmit: (payload: Record<string, unknown>) => Promise<boolean>;
  readonly onCancel: () => void;
}

function AddAccountForm({ busy, onSubmit, onCancel }: AddAccountFormProps) {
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
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="grid gap-3 rounded-md bg-muted/40 p-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="acct-id">Account ID</Label>
        <Input
          id="acct-id"
          value={id}
          onChange={(event) => setId(event.target.value)}
          placeholder="claude-max-b"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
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
      <div className="flex flex-col gap-1">
        <Label htmlFor="acct-label">Label</Label>
        <Input
          id="acct-label"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder="Work Max Subscription"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="acct-profile">{envHint}</Label>
        <Input
          id="acct-profile"
          value={profileDir}
          onChange={(event) => setProfileDir(event.target.value)}
          placeholder={`~/.vibemux/profiles/${provider}-b`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="acct-cap-5h">5-hour cap</Label>
        <Input
          id="acct-cap-5h"
          type="number"
          min={1}
          value={cap5h}
          onChange={(event) => setCap5h(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="acct-cap-weekly">Weekly cap</Label>
        <Input
          id="acct-cap-weekly"
          type="number"
          min={1}
          value={capWeekly}
          onChange={(event) => setCapWeekly(event.target.value)}
        />
      </div>
      <div className="flex items-center justify-end gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" className="min-h-11 sm:min-h-8" loading={busy}>
          Save Account Profile
        </Button>
      </div>
    </form>
  );
}

interface AccountCardProps {
  readonly account: AccountRecord;
  readonly nowMs: number;
  readonly isActive: boolean;
  readonly busy: boolean;
  readonly onSimulateRateLimit: (window: "5h" | "weekly") => void;
}

function AccountCard({ account, nowMs, isActive, busy, onSimulateRateLimit }: AccountCardProps) {
  const inCooldown = account.cooldownUntil > nowMs;
  const pct5h = Math.min(100, Math.round((account.used5h / Math.max(1, account.cap5h)) * 100));
  const pctWeekly = Math.min(100, Math.round((account.usedWeekly / Math.max(1, account.capWeekly)) * 100));

  const statusTone = account.disabled ? "muted" : inCooldown ? "warn" : isActive ? "primary" : "ok";
  const statusLabel = account.disabled ? "Disabled" : inCooldown ? "Cooldown" : isActive ? "Active" : "Ready";

  return (
    <Card className={cn("gap-3 p-4", isActive && "border-primary")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <CardTitle className="truncate">{account.label}</CardTitle>
          <span className="truncate font-mono text-xs text-muted-foreground">{account.id}</span>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium">
          <StatusDot tone={statusTone} label={`Account ${account.label} ${statusLabel}`} />
          <span>{statusLabel}</span>
        </span>
      </div>

      {account.profileDir ? (
        <p className="truncate rounded-sm bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
          {account.profileDir}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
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
          />
        </div>
      </div>

      {inCooldown ? (
        <p className="font-mono text-xs text-warn">
          Cooldown until {formatShortTime(account.cooldownUntil)}
        </p>
      ) : null}

      <CardFooter className="pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-8"
          disabled={account.disabled || inCooldown}
          loading={busy}
          onClick={() => onSimulateRateLimit("5h")}
        >
          Simulate Rate Limit
        </Button>
      </CardFooter>
    </Card>
  );
}

export function PanelQuotas({ state, store }: PanelQuotasProps) {
  const [showAdd, setShowAdd] = useState(false);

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

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile label="Active Account" value={snapshot.quotaPolicy.activeAccountId || "none"} />
        <MetricTile label="Ready Profiles" value={String(readyCount)} detail={`${snapshot.accounts.length} total`} />
        <MetricTile label="In Cooldown" value={String(cooldownCount)} />
        <MetricTile
          label="Detected CLIs"
          value={String(snapshot.daemon.harnesses.filter((h) => h.available).length)}
          detail={snapshot.daemon.harnesses.filter((h) => h.available).map((h) => h.id).join(", ") || "none"}
        />
      </div>

      {snapshot.quotaPolicy.blockedReason ? (
        <Alert variant="destructive">Quota router blocked: {snapshot.quotaPolicy.blockedReason}</Alert>
      ) : null}

      <Card className="gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Checkbox
              id="cross-provider-failover"
              checked={snapshot.quotaPolicy.allowCrossProviderFailover}
              disabled={state.busyAction === "quota-policy"}
              onCheckedChange={(checked) => {
                void store.runAction(
                  "quota-policy",
                  "/api/accounts/policy",
                  { allowCrossProviderFailover: checked === true },
                  checked === true ? "Enabled cross-provider failover" : "Disabled cross-provider failover",
                );
              }}
            />
            <Label htmlFor="cross-provider-failover">Allow cross-provider failover</Label>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() => setShowAdd((prev) => !prev)}
          >
            {showAdd ? "Close Form" : "Add Account Profile"}
          </Button>
        </div>

        {showAdd ? (
          <AddAccountForm
            busy={state.busyAction === "add-account"}
            onCancel={() => setShowAdd(false)}
            onSubmit={async (payload) => {
              const res = await store.runAction(
                "add-account",
                "/api/accounts",
                payload,
                `Registered account ${String(payload.id)}`,
              );
              if (res.ok) setShowAdd(false);
              return res.ok;
            }}
          />
        ) : null}
      </Card>

      {snapshot.accounts.length === 0 ? (
        <Card className="p-6">
          <EmptyState title="No subscription accounts registered yet" />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {PROVIDERS.map((group) => {
            const members = snapshot.accounts.filter((a) => normalizeProvider(a.provider) === group.id);
            if (members.length === 0) return null;
            return (
              <section key={group.id} className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">{group.title}</h2>
                  <span className="font-mono text-xs text-muted-foreground">{group.envVar}</span>
                </div>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {members.map((account) => (
                    <AccountCard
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
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
