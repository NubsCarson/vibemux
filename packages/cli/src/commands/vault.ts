import type { VaultSearchResult, VaultStatusResult } from "@vibemux/daemon";
import {
  daemonErrorResult,
  daemonRequest,
  parseBooleanFlagValue,
  parseIntegerFlag,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

interface VaultStatusApiResponse extends VaultStatusResult {
  readonly ok: true;
}

interface VaultSearchApiResponse extends VaultSearchResult {
  readonly ok: true;
}

function formatVaultStatusLines(res: VaultStatusApiResponse): readonly string[] {
  return [
    `Nubstack Vault: available=${String(res.available)}  dbPresent=${String(res.dbPresent)}  daemonListening=${String(res.daemonListening)}`,
    `counts: items=${String(res.itemCount)}  threads=${String(res.threadCount)}  secrets=${String(res.secretCount)}  people=${String(res.peopleCount)}`,
  ];
}

function formatVaultSearchLines(res: VaultSearchApiResponse, query: string): readonly string[] {
  if (!res.available) {
    return ["Nubstack Vault database is unavailable."];
  }
  const lines: string[] = [];
  if (res.items.length === 0 && res.secrets.length === 0) {
    lines.push(query.length > 0 ? `No Nubstack vault matches for "${query}".` : "Nubstack vault is empty.");
    return lines;
  }
  for (const item of res.items) {
    const scope = [item.space, item.kind].filter((part) => part.length > 0).join("/");
    const prefix = scope.length > 0 ? `[${scope}] ` : "";
    const snippetPart = item.snippet.length > 0 ? ` — ${item.snippet}` : "";
    lines.push(`item ${item.id}  ${prefix}${item.title}${snippetPart}`);
  }
  for (const secret of res.secrets) {
    lines.push(`secret ${secret.credId}  ${secret.label}  ${secret.pointerTag}`);
  }
  return lines;
}

export const vaultCommand = defineCommand({
  name: "vault",
  summary: "Inspect read-only Nubstack Vault status or search indexed memory and secret pointer labels",
  usage:
    "pnpm cli vault [status | search <query...> [--limit 12] [--include-secrets true|false]] [--url <url>] [--token <tok>] [--json]",
  flags: {
    limit: { kind: "string", short: "l", description: "Maximum vault results per section (1-50, default 12)" },
    "include-secrets": { kind: "string", description: "Include encrypted secret pointer labels (true|false, default true)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0]?.trim().toLowerCase() ?? "status";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const scope = { baseUrl, token: flags.token };

      if (subcommand === "status") {
        const res = await daemonRequest<VaultStatusApiResponse>("GET", "/api/vault/status", scope);
        return {
          ok: true,
          data: res,
          lines: formatVaultStatusLines(res),
        };
      }

      if (subcommand === "search") {
        const parsedLimit = parseIntegerFlag(flags.limit, "limit", 12, 1, 50);
        if (!parsedLimit.ok) {
          return { ok: false, message: parsedLimit.message, exitCode: 2 };
        }
        let includeSecrets = true;
        if (flags["include-secrets"] !== undefined) {
          const parsedSecrets = parseBooleanFlagValue(flags["include-secrets"], "include-secrets");
          if (!parsedSecrets.ok) {
            return { ok: false, message: parsedSecrets.message, exitCode: 2 };
          }
          includeSecrets = parsedSecrets.value;
        }
        const query = positionals.slice(1).join(" ").trim();
        const params = new URLSearchParams({
          q: query,
          limit: String(parsedLimit.value),
          includeSecrets: String(includeSecrets),
        });
        const res = await daemonRequest<VaultSearchApiResponse>("GET", `/api/vault/search?${params.toString()}`, scope);
        return {
          ok: true,
          data: res,
          lines: formatVaultSearchLines(res, query),
        };
      }

      return {
        ok: false,
        message: `Unknown vault subcommand "${subcommand}". Expected status or search.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
