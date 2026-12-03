// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scrubSecrets } from "@vibemux/core";

export const DEFAULT_NUBSTACK_HEALTH_URL = "http://127.0.0.1:4180/health";
export const NUBSTACK_HEALTH_TIMEOUT_MS = 300;
export const MAX_VAULT_SNIPPET_CHARS = 280;
export const DEFAULT_VAULT_SEARCH_LIMIT = 12;
export const MAX_VAULT_SEARCH_LIMIT = 50;

const MAX_VAULT_QUERY_CHARS = 256;
const MAX_VAULT_QUERY_TOKENS = 12;
const MAX_VAULT_TOKEN_CHARS = 64;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export interface VaultOptions {
  readonly dbPath?: string;
  readonly homeDir?: string;
  readonly healthUrl?: string;
  readonly probeDaemon?: boolean;
}

export interface VaultStatusResult {
  readonly available: boolean;
  readonly daemonListening: boolean;
  readonly dbPresent: boolean;
  readonly itemCount: number;
  readonly threadCount: number;
  readonly secretCount: number;
  readonly peopleCount: number;
}

export interface VaultItemResult {
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
  readonly kind: string;
  readonly space: string;
  readonly sourceId: string;
  readonly logicalPath: string;
}

export interface VaultSecretResult {
  readonly credId: string;
  readonly label: string;
  readonly pointerTag: string;
}

export interface VaultSearchResult {
  readonly available: boolean;
  readonly items: readonly VaultItemResult[];
  readonly secrets: readonly VaultSecretResult[];
}

export interface VaultSearchOptions extends VaultOptions {
  readonly limit?: number;
  readonly includeSecrets?: boolean;
}

interface SqlRow {
  readonly [key: string]: unknown;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function collapseWhitespace(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function truncateSafe(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, Math.max(0, maxChars));
  let end = maxChars - 3;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff && end > 1) {
    end -= 1;
  }
  return `${text.slice(0, end).trimEnd()}...`;
}

function buildVaultSnippet(raw: string): string {
  const scrubbed = scrubSecrets(collapseWhitespace(raw));
  return truncateSafe(scrubbed, MAX_VAULT_SNIPPET_CHARS);
}

function escapeSqlLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function stripControlChars(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += input[i];
    }
  }
  return out;
}

function toVaultFtsQuery(raw: string): string {
  const bounded = raw.trim().slice(0, MAX_VAULT_QUERY_CHARS);
  if (bounded.length === 0) return "";
  const tokens = bounded
    .split(/\s+/)
    .map((token) =>
      stripControlChars(token)
        .replaceAll('"', "")
        .trim()
        .slice(0, MAX_VAULT_TOKEN_CHARS),
    )
    .filter((token) => token.length > 0)
    .slice(0, MAX_VAULT_QUERY_TOKENS);
  if (tokens.length === 0) return "";
  return tokens.map((token) => `"${token}"*`).join(" AND ");
}

export function formatVaultSecretPointerTag(credId: string, label: string): string {
  const safeLabel = collapseWhitespace(scrubSecrets(label)) || credId;
  const safeId = collapseWhitespace(credId);
  return `[Nubstack Secret: ${safeLabel} (cred_id: ${safeId}) — resolve via nubstack MCP secret_handle; never print raw secret]`;
}

export function resolveNubstackDbPath(options?: VaultOptions): string {
  const explicit = options?.dbPath?.trim();
  if (explicit && explicit.length > 0) {
    return explicit;
  }
  const fromEnv = process.env.NUBSTACK_DB_PATH?.trim();
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }
  const baseHome = options?.homeDir?.trim() || homedir();
  return join(baseHome, ".nubstack", "nubstack.db");
}

function openNubstackDbReadOnly(dbPath: string): DatabaseSync | undefined {
  let stat;
  try {
    stat = lstatSync(dbPath);
  } catch {
    return undefined;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    return undefined;
  }
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return undefined;
  }
}

function isLoopbackHealthUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username.length > 0 || parsed.password.length > 0) return false;
  return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
}

export async function probeNubstackDaemonListening(healthUrl = DEFAULT_NUBSTACK_HEALTH_URL): Promise<boolean> {
  const target = healthUrl.trim();
  if (!isLoopbackHealthUrl(target)) return false;
  try {
    const response = await fetch(target, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(NUBSTACK_HEALTH_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function countTableRows(db: DatabaseSync, table: "items" | "threads" | "secrets" | "people"): number {
  try {
    const row = db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as SqlRow | undefined;
    return asCount(row?.count);
  } catch {
    return 0;
  }
}

export async function getVaultStatus(options?: VaultOptions): Promise<VaultStatusResult> {
  const daemonListening =
    options?.probeDaemon === false
      ? false
      : await probeNubstackDaemonListening(options?.healthUrl ?? DEFAULT_NUBSTACK_HEALTH_URL);
  const dbPath = resolveNubstackDbPath(options);
  const db = openNubstackDbReadOnly(dbPath);
  if (!db) {
    return {
      available: false,
      daemonListening,
      dbPresent: false,
      itemCount: 0,
      threadCount: 0,
      secretCount: 0,
      peopleCount: 0,
    };
  }
  try {
    return {
      available: true,
      daemonListening,
      dbPresent: true,
      itemCount: countTableRows(db, "items"),
      threadCount: countTableRows(db, "threads"),
      secretCount: countTableRows(db, "secrets"),
      peopleCount: countTableRows(db, "people"),
    };
  } catch {
    return {
      available: false,
      daemonListening,
      dbPresent: false,
      itemCount: 0,
      threadCount: 0,
      secretCount: 0,
      peopleCount: 0,
    };
  } finally {
    try {
      db.close();
    } catch {
      void 0;
    }
  }
}

function mapVaultItemRow(row: SqlRow): VaultItemResult {
  const id = asString(row.item_id);
  const rawTitle = asString(row.title);
  const rawBody = asString(row.body);
  const rawFtsSnippet = asString(row.fts_snippet);
  const logicalPath = asString(row.logical_path);
  const cleanTitle = truncateSafe(scrubSecrets(collapseWhitespace(rawTitle || logicalPath || id)), 180);
  const snippetSource = rawFtsSnippet.trim().length > 0 ? rawFtsSnippet : rawBody.trim().length > 0 ? rawBody : rawTitle;
  return {
    id,
    title: cleanTitle,
    snippet: buildVaultSnippet(snippetSource),
    kind: asString(row.kind),
    space: asString(row.space),
    sourceId: asString(row.source_id),
    logicalPath,
  };
}

function queryVaultItems(db: DatabaseSync, rawQuery: string, limit: number): readonly VaultItemResult[] {
  const ftsQuery = toVaultFtsQuery(rawQuery);
  if (ftsQuery.length === 0) {
    try {
      const rows = db
        .prepare(
          `SELECT item_id, title, body, kind, space, source_id, logical_path
           FROM items
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(limit) as SqlRow[];
      return rows.map(mapVaultItemRow);
    } catch {
      return [];
    }
  }

  try {
    const rows = db
      .prepare(
        `SELECT i.item_id, i.title, i.body, i.kind, i.space, i.source_id, i.logical_path,
                snippet(items_fts, 2, '', '', '...', 32) AS fts_snippet
         FROM items_fts
         JOIN items i ON i.item_id = items_fts.item_id
         WHERE items_fts MATCH ?
         ORDER BY bm25(items_fts), i.created_at DESC
         LIMIT ?`,
      )
      .all(ftsQuery, limit) as SqlRow[];
    return rows.map(mapVaultItemRow);
  } catch {
    try {
      const pattern = `%${escapeSqlLike(rawQuery.trim().slice(0, MAX_VAULT_QUERY_CHARS).toLowerCase())}%`;
      const rows = db
        .prepare(
          `SELECT item_id, title, body, kind, space, source_id, logical_path
           FROM items
           WHERE lower(title) LIKE ? ESCAPE '\\'
              OR lower(body) LIKE ? ESCAPE '\\'
              OR lower(logical_path) LIKE ? ESCAPE '\\'
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(pattern, pattern, pattern, limit) as SqlRow[];
      return rows.map(mapVaultItemRow);
    } catch {
      return [];
    }
  }
}

function queryVaultSecretLabels(db: DatabaseSync, rawQuery: string, limit: number): readonly VaultSecretResult[] {
  const trimmed = rawQuery.trim().slice(0, MAX_VAULT_QUERY_CHARS).toLowerCase();
  try {
    const rows = (
      trimmed.length === 0
        ? db
            .prepare(
              `SELECT cred_id, label
               FROM secrets
               ORDER BY label ASC, cred_id ASC
               LIMIT ?`,
            )
            .all(limit)
        : db
            .prepare(
              `SELECT cred_id, label
               FROM secrets
               WHERE lower(label) LIKE ? ESCAPE '\\' OR lower(cred_id) LIKE ? ESCAPE '\\'
               ORDER BY label ASC, cred_id ASC
               LIMIT ?`,
            )
            .all(`%${escapeSqlLike(trimmed)}%`, `%${escapeSqlLike(trimmed)}%`, limit)
    ) as SqlRow[];

    return rows
      .map((row) => {
        const credId = asString(row.cred_id).trim();
        const label = collapseWhitespace(scrubSecrets(asString(row.label)));
        if (credId.length === 0) return undefined;
        return {
          credId,
          label: label || credId,
          pointerTag: formatVaultSecretPointerTag(credId, label || credId),
        };
      })
      .filter((entry): entry is VaultSecretResult => entry !== undefined);
  } catch {
    return [];
  }
}

export function searchVault(query: string, options?: VaultSearchOptions): VaultSearchResult {
  const dbPath = resolveNubstackDbPath(options);
  const db = openNubstackDbReadOnly(dbPath);
  if (!db) {
    return {
      available: false,
      items: [],
      secrets: [],
    };
  }
  const rawLimit = options?.limit;
  const safeLimit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(MAX_VAULT_SEARCH_LIMIT, Math.floor(rawLimit)))
      : DEFAULT_VAULT_SEARCH_LIMIT;
  const includeSecrets = options?.includeSecrets !== false;

  try {
    const items = queryVaultItems(db, query, safeLimit);
    const secrets = includeSecrets ? queryVaultSecretLabels(db, query, safeLimit) : [];
    return {
      available: true,
      items,
      secrets,
    };
  } catch {
    return {
      available: false,
      items: [],
      secrets: [],
    };
  } finally {
    try {
      db.close();
    } catch {
      void 0;
    }
  }
}
