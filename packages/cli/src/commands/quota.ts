import type { RateLimitWindow } from "@vibemux/core";
import type { AccountRecord, ControlPlaneSnapshot, QuotaPolicySnapshot } from "@vibemux/daemon";
import {
  daemonErrorResult,
  daemonRequest,
  parseBooleanFlagValue,
  parseIntegerFlag,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

function formatAccounts(accounts: readonly AccountRecord[], policy: QuotaPolicySnapshot): readonly string[] {
  const header = `policy: crossProviderFailover=${String(policy.allowCrossProviderFailover)} active=${policy.activeAccountId || "-"} failovers=${String(policy.failoverCount)}${policy.blockedReason ? ` blocked=${policy.blockedReason}` : ""}`;
  if (accounts.length === 0) return [header, "No accounts registered."];
  return [
    header,
    ...accounts.map((acc) => {
      const state = acc.disabled ? "disabled" : acc.cooldownUntil !== null ? "cooldown" : acc.active ? "active" : "ready";
      return `  ${acc.id}  provider=${acc.provider}  state=${state}  5h=${String(acc.used5h)}/${String(acc.cap5h)}  weekly=${String(acc.usedWeekly)}/${String(acc.capWeekly)}  label=${acc.label}`;
    }),
  ];
}

function parseWindow(raw: string | undefined): { readonly ok: true; readonly value: RateLimitWindow } | { readonly ok: false; readonly message: string } {
  if (raw === undefined || raw.trim().length === 0) return { ok: true, value: "5h" };
  const lowered = raw.trim().toLowerCase();
  if (lowered === "5h" || lowered === "weekly" || lowered === "unknown") {
    return { ok: true, value: lowered };
  }
  return { ok: false, message: `Flag --window must be 5h, weekly, or unknown, got "${raw}".` };
}

export const accountCommand = defineCommand({
  name: "account",
  summary: "Manage official CLI account profiles and cross-provider failover policy",
  usage: "pnpm cli account <add --id <id> --provider claude|codex|agy [--label <label>] [--profile-dir <dir>] [--cap-5h 100] [--cap-weekly 500] | ls | policy --cross-provider true|false> [--json]",
  flags: {
    id: { kind: "string", description: "Unique account profile ID" },
    provider: { kind: "string", description: "Official provider (claude|codex|agy)" },
    label: { kind: "string", description: "Human-readable account label" },
    "profile-dir": { kind: "string", description: "Isolated config directory (CLAUDE_CONFIG_DIR / CODEX_HOME / AGY_CONFIG_DIR)" },
    "cap-5h": { kind: "string", description: "Rolling 5-hour quota cap" },
    "cap-weekly": { kind: "string", description: "Rolling weekly quota cap" },
    "cross-provider": { kind: "string", description: "Enable or disable cross-provider failover (true|false)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0] ?? "ls";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        return {
          ok: true,
          data: { accounts: snapshot.accounts, quotaPolicy: snapshot.quotaPolicy },
          lines: formatAccounts(snapshot.accounts, snapshot.quotaPolicy),
        };
      }
      if (subcommand === "add") {
        const id = flags.id?.trim() ?? "";
        const provider = flags.provider?.trim() ?? "";
        if (id.length === 0 || provider.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli account add --id <id> --provider claude|codex|agy [--label <label>] [--profile-dir <dir>] [--cap-5h 100] [--cap-weekly 500]",
            exitCode: 2,
          };
        }
        const cap5h = parseIntegerFlag(flags["cap-5h"], "cap-5h", 100, 1);
        if (!cap5h.ok) return { ok: false, message: cap5h.message, exitCode: 2 };
        const capWeekly = parseIntegerFlag(flags["cap-weekly"], "cap-weekly", 500, 1);
        if (!capWeekly.ok) return { ok: false, message: capWeekly.message, exitCode: 2 };

        const response = await daemonRequest<{ readonly account: AccountRecord }>("POST", "/api/accounts", {
          baseUrl,
          body: {
            id,
            provider,
            label: flags.label,
            profileDir: flags["profile-dir"],
            cap5h: cap5h.value,
            capWeekly: capWeekly.value,
          },
        });
        const acc = response.account;
        return {
          ok: true,
          data: response,
          lines: [
            `Registered account ${acc.id} (${acc.provider}, label="${acc.label}", 5h=${String(acc.cap5h)}, weekly=${String(acc.capWeekly)})`,
          ],
        };
      }
      if (subcommand === "policy") {
        const parsed = parseBooleanFlagValue(flags["cross-provider"], "cross-provider");
        if (!parsed.ok) return { ok: false, message: parsed.message, exitCode: 2 };
        const response = await daemonRequest<{ readonly allowCrossProviderFailover: boolean }>(
          "POST",
          "/api/accounts/policy",
          {
            baseUrl,
            body: { allowCrossProviderFailover: parsed.value },
          },
        );
        return {
          ok: true,
          data: response,
          lines: [`Cross-provider failover set to ${String(response.allowCrossProviderFailover)}.`],
        };
      }
      return {
        ok: false,
        message: `Unknown account subcommand "${subcommand}". Expected add, ls, or policy.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const quotaCommand = defineCommand({
  name: "quota",
  summary: "Inspect 5h/weekly quota usage, record usage, or trigger rate-limit failover",
  usage: "pnpm cli quota [status | rate-limit <accountId> [--cooldown 1800] [--window 5h|weekly] | usage <accountId> [--tokens 1] [--window 5h|weekly]] [--json]",
  flags: {
    cooldown: { kind: "string", description: "Cooldown duration in seconds for rate-limit (default 1800)" },
    window: { kind: "string", description: "Quota window: 5h or weekly (default 5h)" },
    tokens: { kind: "string", description: "Token/unit usage count for usage subcommand (default 1)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0] ?? "status";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "status") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        return {
          ok: true,
          data: { accounts: snapshot.accounts, quotaPolicy: snapshot.quotaPolicy },
          lines: formatAccounts(snapshot.accounts, snapshot.quotaPolicy),
        };
      }
      if (subcommand === "rate-limit") {
        const accountId = positionals[1]?.trim() ?? "";
        if (accountId.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli quota rate-limit <accountId> [--cooldown 1800] [--window 5h|weekly]",
            exitCode: 2,
          };
        }
        const cooldown = parseIntegerFlag(flags.cooldown, "cooldown", 1800, 1, 604_800);
        if (!cooldown.ok) return { ok: false, message: cooldown.message, exitCode: 2 };
        const win = parseWindow(flags.window);
        if (!win.ok) return { ok: false, message: win.message, exitCode: 2 };

        const result = await daemonRequest<{
          readonly activeAccountId: string;
          readonly blockedReason: string;
          readonly failoverCount: number;
          readonly failedOverSessions: readonly string[];
        }>("POST", `/api/accounts/${encodeURIComponent(accountId)}/rate-limit`, {
          baseUrl,
          body: { cooldownSeconds: cooldown.value, window: win.value },
        });
        return {
          ok: true,
          data: result,
          lines: [
            `Rate-limited ${accountId} (${win.value}, ${String(cooldown.value)}s). active=${result.activeAccountId || "-"} failovers=${String(result.failoverCount)} sessions=[${result.failedOverSessions.join(", ")}]${result.blockedReason ? ` blocked=${result.blockedReason}` : ""}`,
          ],
        };
      }
      if (subcommand === "usage") {
        const accountId = positionals[1]?.trim() ?? "";
        if (accountId.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli quota usage <accountId> [--tokens 1] [--window 5h|weekly]",
            exitCode: 2,
          };
        }
        const tokens = parseIntegerFlag(flags.tokens, "tokens", 1, 1);
        if (!tokens.ok) return { ok: false, message: tokens.message, exitCode: 2 };
        const win = parseWindow(flags.window);
        if (!win.ok) return { ok: false, message: win.message, exitCode: 2 };

        const result = await daemonRequest<{
          readonly accounts: readonly AccountRecord[];
          readonly activeAccountId: string;
          readonly blockedReason: string;
        }>("POST", `/api/accounts/${encodeURIComponent(accountId)}/usage`, {
          baseUrl,
          body: { tokens: tokens.value, window: win.value },
        });
        return {
          ok: true,
          data: result,
          lines: [
            `Recorded ${String(tokens.value)} usage on ${accountId} (${win.value}). active=${result.activeAccountId || "-"}`,
          ],
        };
      }
      return {
        ok: false,
        message: `Unknown quota subcommand "${subcommand}". Expected status, rate-limit, or usage.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
