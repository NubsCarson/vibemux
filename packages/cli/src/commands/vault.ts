import type { VaultItemDetailResult, VaultSearchResult, VaultStatusResult } from "@vibemux/daemon";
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

interface VaultReadApiResponse {
  readonly ok: true;
  readonly item: VaultItemDetailResult;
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
    const scope = [item.space, item.kindLabel || item.kind].filter((part) => part.length > 0).join("/");
    const prefix = scope.length > 0 ? `[${scope}] ` : "";
    const snippetPart = item.snippet.length > 0 ? ` — ${item.snippet}` : "";
    lines.push(`item ${item.id}  ${prefix}${item.title}${snippetPart}`);
  }
  for (const secret of res.secrets) {
    lines.push(`secret ${secret.credId}  ${secret.label}  ${secret.pointerTag}`);
  }
  return lines;
}

function formatVaultReadLines(item: VaultItemDetailResult): readonly string[] {
  const scope = [item.space, item.kindLabel || item.kind].filter((part) => part.length > 0).join("/");
  const header = scope.length > 0 ? `[${scope}] ${item.title}` : item.title;
  const meta = [`id: ${item.id}`];
  if (item.logicalPath.length > 0) meta.push(`path: ${item.logicalPath}`);
  if (item.threadId && item.threadId.length > 0) meta.push(`thread: ${item.threadId}`);
  const lines = [header, meta.join("  ")];
  if (item.body.length > 0) {
    lines.push("", item.body);
  }
  return lines;
}

export const vaultCommand = defineCommand({
  name: "vault",
  summary: "Inspect read-only Nubstack Vault status, search indexed memory, or read a full cleaned item",
  usage:
    "pnpm cli vault [status | search <query...> [--kind all|notes|chats] [--limit 12] [--include-secrets true|false] | read <id>] [--url <url>] [--token <tok>] [--json]",
  flags: {
    kind: { kind: "string", description: "Filter search items by kind (all|notes|chats, default all)" },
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
        const rawKind = flags.kind?.trim().toLowerCase();
        if (rawKind !== undefined && rawKind !== "all" && rawKind !== "notes" && rawKind !== "chats") {
          return {
            ok: false,
            message: `Invalid --kind value "${flags.kind ?? ""}". Expected all, notes, or chats.`,
            exitCode: 2,
          };
        }
        const query = positionals.slice(1).join(" ").trim();
        const params = new URLSearchParams({
          q: query,
          limit: String(parsedLimit.value),
          includeSecrets: String(includeSecrets),
          ...(rawKind !== undefined ? { kind: rawKind } : {}),
        });
        const res = await daemonRequest<VaultSearchApiResponse>("GET", `/api/vault/search?${params.toString()}`, scope);
        return {
          ok: true,
          data: res,
          lines: formatVaultSearchLines(res, query),
        };
      }

      if (subcommand === "read") {
        const itemId = positionals[1]?.trim() ?? "";
        if (itemId.length === 0) {
          return {
            ok: false,
            message: "Missing vault item ID. Usage: vibemux vault read <id>",
            exitCode: 2,
          };
        }
        const res = await daemonRequest<VaultReadApiResponse>(
          "GET",
          `/api/vault/items/${encodeURIComponent(itemId)}`,
          scope,
        );
        return {
          ok: true,
          data: res,
          lines: formatVaultReadLines(res.item),
        };
      }

      return {
        ok: false,
        message: `Unknown vault subcommand "${subcommand}". Expected status, search, or read.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
