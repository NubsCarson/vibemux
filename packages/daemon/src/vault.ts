// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { scrubSecrets } from "@vibemux/core";

export const DEFAULT_NUBSTACK_HEALTH_URL = "http://127.0.0.1:4180/health";
export const NUBSTACK_HEALTH_TIMEOUT_MS = 300;
export const MAX_VAULT_SNIPPET_CHARS = 280;
export const MAX_VAULT_BODY_CHARS = 24_000;
export const MAX_VAULT_SYNTHESIZED_TITLE_CHARS = 80;
export const DEFAULT_VAULT_SEARCH_LIMIT = 12;
export const MAX_VAULT_SEARCH_LIMIT = 50;

const MAX_VAULT_QUERY_CHARS = 256;
const MAX_VAULT_QUERY_TOKENS = 12;
const MAX_VAULT_TOKEN_CHARS = 64;
const MAX_VAULT_ITEM_ID_CHARS = 512;
const MAX_CHATS_PER_THREAD_BROWSE = 1;
const MAX_CHATS_PER_THREAD_SEARCH = 2;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

const MACHINE_STUB_TITLE_RE = /^(?:Antigravity|Codex|Claude)\s+[0-9a-f-]{6,}/i;
const SYSTEM_PREAMBLE_RE =
  /The following is a <SYSTEM_MESSAGE>[\s\S]*?important information to pay attention to\.\s*/gi;
const XML_NOISE_BLOCK_RE =
  /<(SYSTEM_MESSAGE|ADDITIONAL_METADATA|CONTEXT_SUMMARY|USER_SETTINGS_CHANGE|tool_call|tool_result|tool_response|system-reminder|environment_context|turn_aborted)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const XML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9_:-]*(?:\s+[^<>]{0,200})?\/?>/g;
const TIMESTAMP_LINE_RE = /^(?:Created|Completed|Updated)\s+At:\s*\S.*$/i;
const COMMAND_BOILERPLATE_LINE_RE = /^(?:Command exited with code \d+\.?|Command output:?)$/i;
const MARKDOWN_DIVIDER_RE = /^(?:```.*|[-=_*]{3,})$/;
const GENERIC_TRANSCRIPT_BASENAME_RE = /^(?:transcript\.jsonl|rollout-\d{4}-\d{2}-\d{2}.*\.jsonl)$/i;

const SQL_NOTE_PREDICATE = "(lower(kind) IN ('noteitem', 'note') OR lower(space) = 'notes')";
const SQL_CHAT_PREDICATE = "lower(kind) IN ('codingsessionitem', 'chat', 'session')";
const SQL_NOTE_PREDICATE_I = "(lower(i.kind) IN ('noteitem', 'note') OR lower(i.space) = 'notes')";
const SQL_CHAT_PREDICATE_I = "lower(i.kind) IN ('codingsessionitem', 'chat', 'session')";

export type VaultKindFilter = "all" | "notes" | "chats";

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
  readonly kindLabel: string;
  readonly space: string;
  readonly sourceId: string;
  readonly logicalPath: string;
  readonly threadId?: string;
  readonly createdAt?: number;
}

export interface VaultItemDetailResult extends VaultItemResult {
  readonly body: string;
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
  readonly kind?: VaultKindFilter;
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

function asOptionalTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return undefined;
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

function stripXmlAndNoiseBlocks(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(SYSTEM_PREAMBLE_RE, "\n")
    .replace(XML_NOISE_BLOCK_RE, "\n")
    .replace(XML_TAG_RE, " ");
}

function dropLeadingTimestampLines(lines: readonly string[]): readonly string[] {
  const withoutTimestamps = lines.filter((line) => !TIMESTAMP_LINE_RE.test(line.trim()));
  const hasNonEmpty = withoutTimestamps.some((line) => line.trim().length > 0);
  return hasNonEmpty ? withoutTimestamps : lines;
}

export function cleanVaultText(raw: string, preserveNewlines = false): string {
  const stripped = stripXmlAndNoiseBlocks(raw);
  if (!preserveNewlines) {
    const lines = dropLeadingTimestampLines(stripped.split("\n"));
    return scrubSecrets(collapseWhitespace(lines.join(" ")));
  }
  const normalizedLines = dropLeadingTimestampLines(stripped.split("\n")).map((line) =>
    line.trim().length === 0 ? "" : line.replace(/[ \t]+$/g, ""),
  );
  const collapsed = normalizedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return scrubSecrets(collapsed);
}

function buildVaultSnippet(raw: string): string {
  return truncateSafe(cleanVaultText(raw, false), MAX_VAULT_SNIPPET_CHARS);
}

function buildVaultBody(raw: string): string {
  return truncateSafe(cleanVaultText(raw, true), MAX_VAULT_BODY_CHARS);
}

export function parseVaultKindFilter(raw: string | undefined | null): VaultKindFilter {
  if (typeof raw !== "string") return "all";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "notes" || normalized === "note") return "notes";
  if (normalized === "chats" || normalized === "chat" || normalized === "sessions") return "chats";
  return "all";
}

function capitalizeWord(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  return `${trimmed[0]?.toUpperCase() ?? ""}${trimmed.slice(1).toLowerCase()}`;
}

export function resolveVaultKindLabel(kind: string, space: string, sourceId: string): string {
  const normKind = kind.trim().toLowerCase();
  const normSpace = space.trim().toLowerCase();
  const normSource = sourceId.trim().toLowerCase();

  if (normKind === "noteitem" || normKind === "note" || normSpace === "notes") {
    return "Note";
  }
  if (normKind === "codingsessionitem" || normKind === "chat" || normKind === "session" || normKind === "message") {
    if (normSource.includes("antigravity") || normSource === "agy") return "Antigravity";
    if (normSource.includes("codex")) return "Codex";
    if (normSource.includes("claude")) return "Claude";
    if (normSource.length > 0) return capitalizeWord(normSource);
    return "Chat";
  }
  if (normKind === "fileitem" || normKind === "file" || normKind === "document" || normKind === "doc") {
    return "File";
  }
  if (normSource.includes("antigravity") || normSource === "agy") return "Antigravity";
  if (normSource.includes("codex")) return "Codex";
  if (normSource.includes("claude")) return "Claude";
  if (normKind.length > 0) {
    const trimmedItem = normKind.endsWith("item") && normKind.length > 4 ? normKind.slice(0, -4) : normKind;
    return capitalizeWord(trimmedItem);
  }
  return "File";
}

function extractMeaningfulSentenceFromBody(rawBody: string): string {
  const cleaned = cleanVaultText(rawBody, true);
  if (cleaned.length === 0) return "";

  const nonEmptyLines = cleaned
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !TIMESTAMP_LINE_RE.test(line) && !MARKDOWN_DIVIDER_RE.test(line));

  if (nonEmptyLines.length === 0) return "";

  const substantiveLines = nonEmptyLines.filter((line) => !COMMAND_BOILERPLATE_LINE_RE.test(line));
  const chosenLine = (substantiveLines[0] ?? nonEmptyLines[0] ?? "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*•>]\s+/, "")
    .replace(/\*\*|__|`/g, "");
  const normalized = collapseWhitespace(chosenLine);
  if (normalized.length === 0) return "";

  const sentenceMatch = /(?<![0-9])[.!?](?:\s+|$)/.exec(normalized);
  if (sentenceMatch && sentenceMatch.index >= 12) {
    const sentence = normalized.slice(0, sentenceMatch.index + 1).trim();
    return truncateSafe(sentence, MAX_VAULT_SYNTHESIZED_TITLE_CHARS);
  }
  return truncateSafe(normalized, MAX_VAULT_SYNTHESIZED_TITLE_CHARS);
}

export function deriveVaultTitle(
  rawTitle: string,
  rawBody: string,
  logicalPath: string,
  kindLabel: string,
  fallbackId: string,
): string {
  const trimmedTitle = rawTitle.trim();
  const isMachineStub = trimmedTitle.length === 0 || MACHINE_STUB_TITLE_RE.test(trimmedTitle);
  if (!isMachineStub) {
    const cleanedTitle = cleanVaultText(trimmedTitle, false);
    if (cleanedTitle.length > 0) {
      return truncateSafe(cleanedTitle, 180);
    }
  }

  const fromBody = extractMeaningfulSentenceFromBody(rawBody);
  if (fromBody.length > 0) {
    return fromBody;
  }

  const normalizedPath = logicalPath.trim().replaceAll("\\", "/");
  if (normalizedPath.length > 0) {
    const base = basename(normalizedPath).trim();
    if (base.length > 0 && !GENERIC_TRANSCRIPT_BASENAME_RE.test(base)) {
      return truncateSafe(scrubSecrets(collapseWhitespace(base)), MAX_VAULT_SYNTHESIZED_TITLE_CHARS);
    }
  }

  const fallback = kindLabel.trim() || fallbackId.trim() || "Vault Item";
  return truncateSafe(scrubSecrets(collapseWhitespace(fallback)), MAX_VAULT_SYNTHESIZED_TITLE_CHARS);
}

function isNoteRow(kind: string, space: string): boolean {
  const normKind = kind.trim().toLowerCase();
  const normSpace = space.trim().toLowerCase();
  return normKind === "noteitem" || normKind === "note" || normSpace === "notes";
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
    await response.body?.cancel().catch(() => undefined);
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
  const kind = asString(row.kind);
  const space = asString(row.space);
  const sourceId = asString(row.source_id);
  const logicalPath = asString(row.logical_path);
  const threadId = asString(row.thread_id).trim();
  const createdAt = asOptionalTimestamp(row.created_at);
  const kindLabel = resolveVaultKindLabel(kind, space, sourceId);
  const cleanTitle = deriveVaultTitle(rawTitle, rawBody, logicalPath, kindLabel, id);

  let snippet = "";
  if (rawFtsSnippet.trim().length > 0) {
    snippet = buildVaultSnippet(rawFtsSnippet);
  }
  if (snippet.length === 0 && rawBody.trim().length > 0) {
    snippet = buildVaultSnippet(rawBody);
  }
  if (snippet.length === 0 && rawTitle.trim().length > 0 && !MACHINE_STUB_TITLE_RE.test(rawTitle.trim())) {
    snippet = buildVaultSnippet(rawTitle);
  }

  return {
    id,
    title: cleanTitle,
    snippet,
    kind,
    kindLabel,
    space,
    sourceId,
    logicalPath,
    ...(threadId.length > 0 ? { threadId } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

function mapVaultItemDetailRow(row: SqlRow): VaultItemDetailResult {
  const base = mapVaultItemRow(row);
  const rawBody = asString(row.body);
  const body = buildVaultBody(rawBody);
  return {
    ...base,
    body,
  };
}

function dedupeMappedItemsByThread(
  items: readonly VaultItemResult[],
  limit: number,
  maxPerThread: number,
  preferNonEmptySnippet: boolean,
): readonly VaultItemResult[] {
  const ordered = preferNonEmptySnippet
    ? [
        ...items.filter((item) => item.snippet.length > 0),
        ...items.filter((item) => item.snippet.length === 0),
      ]
    : items;

  const threadCounts = new Map<string, number>();
  const seenIds = new Set<string>();
  const out: VaultItemResult[] = [];

  for (const item of ordered) {
    if (out.length >= limit) break;
    if (seenIds.has(item.id)) continue;
    if (!isNoteRow(item.kind, item.space)) {
      const key = item.threadId && item.threadId.length > 0 ? item.threadId : item.id;
      const count = threadCounts.get(key) ?? 0;
      if (count >= maxPerThread) continue;
      threadCounts.set(key, count + 1);
    }
    seenIds.add(item.id);
    out.push(item);
  }
  return out;
}

function queryBrowseNotes(db: DatabaseSync, limit: number): readonly VaultItemResult[] {
  try {
    const rows = db
      .prepare(
        `SELECT item_id, title, body, kind, space, source_id, logical_path, thread_id, created_at
         FROM items
         WHERE ${SQL_NOTE_PREDICATE}
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(limit) as SqlRow[];
    return rows.map(mapVaultItemRow);
  } catch {
    return [];
  }
}

function queryBrowseNonNotesDeduped(
  db: DatabaseSync,
  limit: number,
  chatsOnly: boolean,
): readonly VaultItemResult[] {
  if (limit <= 0) return [];
  const whereClause = chatsOnly ? SQL_CHAT_PREDICATE : `NOT ${SQL_NOTE_PREDICATE}`;
  const candidateLimit = Math.min(Math.max(limit * 4, 24), 240);
  try {
    const rows = db
      .prepare(
        `SELECT i.item_id, i.title, i.body, i.kind, i.space, i.source_id, i.logical_path, i.thread_id, i.created_at
         FROM (
           SELECT rowid AS rid, created_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY CASE WHEN thread_id != '' THEN thread_id ELSE item_id END
                    ORDER BY created_at DESC, rowid DESC
                  ) AS rn
           FROM items
           WHERE ${whereClause}
         ) ranked
         JOIN items i ON i.rowid = ranked.rid
         WHERE ranked.rn <= 3
         ORDER BY ranked.created_at DESC, ranked.rid DESC
         LIMIT ?`,
      )
      .all(candidateLimit) as SqlRow[];
    return dedupeMappedItemsByThread(rows.map(mapVaultItemRow), limit, MAX_CHATS_PER_THREAD_BROWSE, true);
  } catch {
    return [];
  }
}

function queryVaultItems(
  db: DatabaseSync,
  rawQuery: string,
  limit: number,
  kindFilter: VaultKindFilter,
): readonly VaultItemResult[] {
  const ftsQuery = toVaultFtsQuery(rawQuery);
  if (ftsQuery.length === 0) {
    if (kindFilter === "notes") {
      return queryBrowseNotes(db, limit);
    }
    if (kindFilter === "chats") {
      return queryBrowseNonNotesDeduped(db, limit, true);
    }
    const notes = queryBrowseNotes(db, limit);
    if (notes.length >= limit) {
      return notes.slice(0, limit);
    }
    const remaining = limit - notes.length;
    const others = queryBrowseNonNotesDeduped(db, remaining, false);
    const seen = new Set(notes.map((item) => item.id));
    return [...notes, ...others.filter((item) => !seen.has(item.id))].slice(0, limit);
  }

  const candidateLimit = Math.min(Math.max(limit * 8, 40), 250);
  const ftsKindClause =
    kindFilter === "notes"
      ? ` AND ${SQL_NOTE_PREDICATE_I}`
      : kindFilter === "chats"
        ? ` AND ${SQL_CHAT_PREDICATE_I}`
        : "";
  const likeKindClause =
    kindFilter === "notes"
      ? ` AND ${SQL_NOTE_PREDICATE}`
      : kindFilter === "chats"
        ? ` AND ${SQL_CHAT_PREDICATE}`
        : "";

  try {
    const rows = db
      .prepare(
        `SELECT i.item_id, i.title, i.body, i.kind, i.space, i.source_id, i.logical_path, i.thread_id, i.created_at,
                snippet(items_fts, 2, '', '', '...', 32) AS fts_snippet
         FROM items_fts
         JOIN items i ON i.item_id = items_fts.item_id
         WHERE items_fts MATCH ?${ftsKindClause}
         ORDER BY bm25(items_fts), i.created_at DESC
         LIMIT ?`,
      )
      .all(ftsQuery, candidateLimit) as SqlRow[];
    return dedupeMappedItemsByThread(rows.map(mapVaultItemRow), limit, MAX_CHATS_PER_THREAD_SEARCH, false);
  } catch {
    try {
      const pattern = `%${escapeSqlLike(rawQuery.trim().slice(0, MAX_VAULT_QUERY_CHARS).toLowerCase())}%`;
      const rows = db
        .prepare(
          `SELECT item_id, title, body, kind, space, source_id, logical_path, thread_id, created_at
           FROM items
           WHERE (lower(title) LIKE ? ESCAPE '\\'
              OR lower(body) LIKE ? ESCAPE '\\'
              OR lower(logical_path) LIKE ? ESCAPE '\\')${likeKindClause}
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?`,
        )
        .all(pattern, pattern, pattern, candidateLimit) as SqlRow[];
      return dedupeMappedItemsByThread(rows.map(mapVaultItemRow), limit, MAX_CHATS_PER_THREAD_SEARCH, false);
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

export function getVaultItem(itemId: string, options?: VaultOptions): VaultItemDetailResult | undefined {
  const safeId = itemId.trim();
  if (safeId.length === 0 || safeId.length > MAX_VAULT_ITEM_ID_CHARS) {
    return undefined;
  }
  const dbPath = resolveNubstackDbPath(options);
  const db = openNubstackDbReadOnly(dbPath);
  if (!db) {
    return undefined;
  }
  try {
    const row = db
      .prepare(
        `SELECT item_id, title, body, kind, space, source_id, logical_path, thread_id, created_at
         FROM items
         WHERE item_id = ?
         LIMIT 1`,
      )
      .get(safeId) as SqlRow | undefined;
    if (!row) return undefined;
    return mapVaultItemDetailRow(row);
  } catch {
    return undefined;
  } finally {
    try {
      db.close();
    } catch {
      void 0;
    }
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
  const kindFilter = parseVaultKindFilter(options?.kind);

  try {
    const items = queryVaultItems(db, query, safeLimit, kindFilter);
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
