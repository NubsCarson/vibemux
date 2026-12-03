// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, statSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { scrubSecrets } from "@vibemux/core";
import type { AntigravityContinuationEligibility } from "./antigravityBridge.ts";
import { hostName } from "./platform.ts";

export type DiscoveredChatSource = "antigravity" | "claude" | "codex";
export type DiscoveredChatSourceFilter = "all" | DiscoveredChatSource;
export type DiscoveredChatMessageAttribution = "native_user" | "agentapi_bridge" | "assistant";

export interface DiscoveredChatSummary {
  readonly id: string;
  readonly source: DiscoveredChatSource;
  readonly title: string;
  readonly preview: string;
  readonly cwd?: string;
  readonly projectName?: string;
  readonly updatedAt: number;
  readonly messageCount: number;
  readonly resumable: boolean;
  readonly runState?: string;
  readonly nodeId: string;
  readonly deviceName: string;
}

export interface DiscoveredChatMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly timestamp?: number;
  readonly attribution?: DiscoveredChatMessageAttribution;
  readonly sender?: string;
}

export interface DiscoveredChatDetail {
  readonly summary: DiscoveredChatSummary;
  readonly messages: readonly DiscoveredChatMessage[];
  readonly truncated: boolean;
  readonly continuation?: AntigravityContinuationEligibility;
}

export interface DiscoveredChatCounts {
  readonly antigravity: number;
  readonly claude: number;
  readonly codex: number;
  readonly total: number;
}

export interface DiscoverLocalChatsResult {
  readonly chats: readonly DiscoveredChatSummary[];
  readonly counts: DiscoveredChatCounts;
  readonly scannedAt: number;
}

export interface DiscoverLocalChatsOptions {
  readonly limit?: number;
  readonly source?: DiscoveredChatSourceFilter;
  readonly homeDir?: string;
  readonly nodeId?: string;
  readonly deviceName?: string;
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly enrichLiveAntigravity?: boolean;
}

export interface ReadDiscoveredChatOptions {
  readonly maxMessages?: number;
  readonly homeDir?: string;
  readonly nodeId?: string;
  readonly deviceName?: string;
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly enrichLiveAntigravity?: boolean;
}

const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 100;
const DEFAULT_MAX_MESSAGES = 120;
const MAX_TITLE_CHARS = 90;
const MAX_PREVIEW_CHARS = 180;
const MAX_MESSAGE_CHARS = 12_000;
const SUMMARY_HEAD_BYTES = 48 * 1024;
const SUMMARY_TAIL_BYTES = 256 * 1024;
const ANTIGRAVITY_PROBE_BYTES = 16 * 1024;
const DETAIL_HEAD_BYTES = 64 * 1024;
const DETAIL_TAIL_BYTES = 4 * 1024 * 1024;
const MAX_SCAN_PER_SOURCE = 60;
const MAX_ANTIGRAVITY_SCAN = 120;
const MAX_FINGERPRINT_AG_DIRS = 64;
const MAX_FINGERPRINT_CLAUDE_DIRS = 16;
const MAX_FINGERPRINT_CODEX_BRANCHES = 2;
const MAX_FINGERPRINT_CODEX_DAYS = 3;
const MAX_FINGERPRINT_FILES_PER_DIR = 40;
const NON_PROJECT_DIR_SEGMENTS = [
  "/.gemini/",
  "/.claude/",
  "/.codex/",
  "/.local/",
  "/.cache/",
  "/node_modules/",
  "/Library/",
  "/opt/",
  "/usr/",
  "/bin/",
  "/sbin/",
  "/tmp/",
  "/var/",
] as const;
const VALID_CHAT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const LOOPBACK_LS_ADDRESS_RE = /^(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/i;
const UUID_EXTRACT_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[^0-9a-f]|$)/gi;
const LOCAL_PATH_CANDIDATE_RE = /(?:\/Users\/[^\s"'`,;)\]>]+|\/home\/[^\s"'`,;)\]>]+)/g;

interface BoundedLines {
  readonly headLines: readonly string[];
  readonly tailLines: readonly string[];
  readonly full: boolean;
  readonly size: number;
  readonly mtimeMs: number;
}

interface LiveAntigravityMeta {
  readonly title?: string;
  readonly runState?: string;
  readonly updatedAt?: number;
}

/** @throws {never} */
export function parseDiscoveredChatSource(raw: unknown): DiscoveredChatSource | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "antigravity" || lowered === "claude" || lowered === "codex") {
    return lowered;
  }
  return undefined;
}

/** @throws {never} */
export function parseDiscoveredChatSourceFilter(raw: unknown): DiscoveredChatSourceFilter | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "all" || lowered === "antigravity" || lowered === "claude" || lowered === "codex") {
    return lowered;
  }
  return undefined;
}

/** @throws {never} */
export function isValidDiscoveredChatId(id: string): boolean {
  return VALID_CHAT_ID_RE.test(id) && !id.includes("..");
}

function clampLimit(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return DEFAULT_LIMIT;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(raw)));
}

function clampMaxMessages(raw?: number): number {
  if (raw === undefined || !Number.isFinite(raw)) return DEFAULT_MAX_MESSAGES;
  return Math.max(1, Math.min(DEFAULT_MAX_MESSAGES, Math.floor(raw)));
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return raw < 10_000_000_000 ? Math.floor(raw * 1000) : Math.floor(raw);
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function truncateClean(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function formatTitle(raw: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*`-\s]+/, "").replace(/\*\*/g, "").trim())
    .find((line) => line.length > 0);
  return truncateClean(scrubSecrets(firstLine ?? raw), MAX_TITLE_CHARS);
}

function formatPreview(raw: string): string {
  const cleaned = raw.replace(/\*\*/g, "").replace(/```[\s\S]*?```/g, " [code] ");
  return truncateClean(scrubSecrets(cleaned), MAX_PREVIEW_CHARS);
}

function formatMessageText(raw: string): string {
  const scrubbed = scrubSecrets(raw).trim();
  if (scrubbed.length <= MAX_MESSAGE_CHARS) return scrubbed;
  return `${scrubbed.slice(0, MAX_MESSAGE_CHARS - 1).trimEnd()}…`;
}

function safeLstat(targetPath: string): Stats | undefined {
  try {
    return lstatSync(targetPath);
  } catch {
    return undefined;
  }
}

function isRegularExistingDir(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function safeCloseFd(fd: number): void {
  try {
    closeSync(fd);
  } catch {
    return;
  }
}

function readBoundedLines(filePath: string, headBytes: number, tailBytes: number): BoundedLines | undefined {
  const lstat = safeLstat(filePath);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile()) return undefined;
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) return undefined;
    const mtimeMs = Math.floor(stat.mtimeMs);
    if (stat.size <= headBytes + tailBytes) {
      const buf = Buffer.allocUnsafe(stat.size);
      const read = readSync(fd, buf, 0, stat.size, 0);
      const lines = buf.subarray(0, read).toString("utf8").split("\n").filter((l) => l.length > 0);
      return { headLines: lines, tailLines: [], full: true, size: stat.size, mtimeMs };
    }
    const headBuf = Buffer.allocUnsafe(headBytes);
    const headRead = readSync(fd, headBuf, 0, headBytes, 0);
    const headRaw = headBuf.subarray(0, headRead).toString("utf8");
    const lastHeadNl = headRaw.lastIndexOf("\n");
    const headSlice = lastHeadNl >= 0 ? headRaw.slice(0, lastHeadNl) : "";
    const headLines = headSlice.split("\n").filter((l) => l.length > 0);

    const tailOffset = Math.max(0, stat.size - tailBytes);
    const tailLen = stat.size - tailOffset;
    const tailBuf = Buffer.allocUnsafe(tailLen);
    const tailRead = readSync(fd, tailBuf, 0, tailLen, tailOffset);
    const tailRaw = tailBuf.subarray(0, tailRead).toString("utf8");
    const firstTailNl = tailRaw.indexOf("\n");
    const tailSlice = firstTailNl >= 0 ? tailRaw.slice(firstTailNl + 1) : "";
    const tailLines = tailSlice.split("\n").filter((l) => l.length > 0);

    return { headLines, tailLines, full: false, size: stat.size, mtimeMs };
  } catch {
    return undefined;
  } finally {
    safeCloseFd(fd);
  }
}

function parseJsonLine(line: string): Record<string, unknown> | undefined {
  if (line.length === 0 || line[0] !== "{") return undefined;
  try {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function stripXmlTagBlock(text: string, tagName: string): string {
  const re = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?<\\/${tagName}>`, "gi");
  return text.replace(re, "");
}

function cleanAntigravityText(raw: string): string {
  let text = raw;
  text = stripXmlTagBlock(text, "CONTEXT_SUMMARY");
  text = stripXmlTagBlock(text, "SYSTEM_MESSAGE");
  text = stripXmlTagBlock(text, "ADDITIONAL_METADATA");
  text = stripXmlTagBlock(text, "USER_SETTINGS_CHANGE");
  text = stripXmlTagBlock(text, "EPHEMERAL_MESSAGE");
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text);
  if (reqMatch && reqMatch[1] !== undefined) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<\/?USER_REQUEST>/gi, "");
  }
  return text.trim();
}

function readAntigravityArtifactHeading(brainDir: string): string | undefined {
  let entries: string[];
  try {
    entries = readdirSync(brainDir);
  } catch {
    return undefined;
  }
  const preferred = ["task.md", "implementation_plan.md", "walkthrough.md"];
  const mdFiles = entries
    .filter((name) => name.endsWith(".md") && !name.includes(".resolved"))
    .sort((a, b) => {
      const ia = preferred.indexOf(a);
      const ib = preferred.indexOf(b);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
  for (const name of mdFiles.slice(0, 4)) {
    const full = join(brainDir, name);
    const stat = safeLstat(full);
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size === 0 || stat.size > 256 * 1024) continue;
    try {
      const snippet = readFileSync(full, "utf8").slice(0, 2048);
      for (const line of snippet.split(/\r?\n/)) {
        const heading = /^#{1,3}\s+(.+)$/.exec(line.trim());
        if (heading && heading[1]) {
          const clean = formatTitle(heading[1]);
          if (clean.length >= 4) return clean;
        }
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

function isNonProjectDirPath(candidate: string): boolean {
  const normalized = candidate.endsWith("/") ? candidate : `${candidate}/`;
  for (const segment of NON_PROJECT_DIR_SEGMENTS) {
    if (normalized.includes(segment)) return true;
  }
  return false;
}

function detectExistingDirFromText(text: string): string | undefined {
  const matches = text.match(LOCAL_PATH_CANDIDATE_RE);
  if (!matches) return undefined;
  const seen = new Set<string>();
  for (const rawCandidate of matches) {
    const cleaned = rawCandidate.replace(/[.,:;!?]+$/, "");
    if (seen.has(cleaned) || isNonProjectDirPath(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    if (isRegularExistingDir(cleaned)) {
      return cleaned;
    }
    const parentIdx = cleaned.lastIndexOf("/");
    if (parentIdx > 6) {
      const parentDir = cleaned.slice(0, parentIdx);
      if (!seen.has(parentDir) && !isNonProjectDirPath(parentDir) && isRegularExistingDir(parentDir)) {
        seen.add(parentDir);
        return parentDir;
      }
    }
  }
  return undefined;
}

function projectNameFromCwd(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const trimmed = cwd.replace(/\/+$/, "");
  if (trimmed.length === 0) return undefined;
  const base = basename(trimmed);
  return base.length > 0 ? base : undefined;
}

const SYSTEM_MESSAGE_BLOCK_RE = /<SYSTEM_MESSAGE>\s*((?:(?!<SYSTEM_MESSAGE>)[\s\S])*?)\s*<\/SYSTEM_MESSAGE>/gi;
const AGENTAPI_MESSAGE_LINE_RE =
  /^\[Message\]\s+timestamp=([^\s]+)\s+sender=(.+?)\s+priority=(\S+)\s+content=([\s\S]+)$/;
const IGNORED_SYSTEM_TASK_RE = /^Task id\s+"[^"]*"\s+finished\b/i;

function extractAgentApiBridgeMessages(
  rawContent: string,
  fallbackTs?: number,
): readonly { readonly text: string; readonly sender: string; readonly timestamp?: number }[] {
  if (!rawContent.includes("<SYSTEM_MESSAGE>") || !rawContent.includes("[Message]")) {
    return [];
  }
  const results: { readonly text: string; readonly sender: string; readonly timestamp?: number }[] = [];
  SYSTEM_MESSAGE_BLOCK_RE.lastIndex = 0;
  let match = SYSTEM_MESSAGE_BLOCK_RE.exec(rawContent);
  while (match !== null) {
    const inner = (match[1] ?? "").trim();
    const msgMatch = AGENTAPI_MESSAGE_LINE_RE.exec(inner);
    if (msgMatch) {
      const msgTs = parseTimestampMs(msgMatch[1]) ?? fallbackTs;
      const sender = (msgMatch[2] ?? "").trim();
      const content = (msgMatch[4] ?? "").trim();
      const lowerContent = content.toLowerCase();
      const isIgnoredNotice =
        content.length === 0 ||
        lowerContent.startsWith("[quota]") ||
        IGNORED_SYSTEM_TASK_RE.test(content) ||
        (sender.toLowerCase() === "system" && (lowerContent.startsWith("[swarm]") || lowerContent.startsWith("[board]")));
      if (!isIgnoredNotice && sender.length > 0) {
        results.push({
          text: content,
          sender,
          ...(msgTs !== undefined ? { timestamp: msgTs } : {}),
        });
      }
    }
    match = SYSTEM_MESSAGE_BLOCK_RE.exec(rawContent);
  }
  return results;
}

function parseAntigravityEntries(
  lines: readonly string[],
  collectMessages: boolean,
): {
  readonly messages: DiscoveredChatMessage[];
  readonly firstUserText?: string;
  readonly lastText?: string;
  readonly lastTimestamp?: number;
  readonly detectedCwd?: string;
  readonly count: number;
} {
  const messages: DiscoveredChatMessage[] = [];
  let firstUserText: string | undefined;
  let lastText: string | undefined;
  let lastTimestamp: number | undefined;
  let detectedCwd: string | undefined;
  let count = 0;

  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    const type = obj.type;
    const ts = parseTimestampMs(obj.created_at);
    if (type === "USER_INPUT" && typeof obj.content === "string") {
      const cleaned = cleanAntigravityText(obj.content);
      if (cleaned.length === 0) continue;
      count += 1;
      if (firstUserText === undefined) firstUserText = cleaned;
      if (detectedCwd === undefined) detectedCwd = detectExistingDirFromText(cleaned);
      lastText = cleaned;
      if (ts !== undefined) lastTimestamp = ts;
      if (collectMessages) {
        messages.push({
          role: "user",
          text: formatMessageText(cleaned),
          ...(ts !== undefined ? { timestamp: ts } : {}),
          attribution: "native_user",
        });
      }
    } else if (type === "SYSTEM_MESSAGE" && typeof obj.content === "string") {
      const bridgeMessages = extractAgentApiBridgeMessages(obj.content, ts);
      for (const item of bridgeMessages) {
        count += 1;
        if (firstUserText === undefined) firstUserText = item.text;
        if (detectedCwd === undefined) detectedCwd = detectExistingDirFromText(item.text);
        lastText = item.text;
        if (item.timestamp !== undefined) lastTimestamp = item.timestamp;
        if (collectMessages) {
          messages.push({
            role: "user",
            text: formatMessageText(item.text),
            ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
            attribution: "agentapi_bridge",
            sender: item.sender,
          });
        }
      }
    } else if (type === "PLANNER_RESPONSE" && typeof obj.content === "string") {
      const cleaned = obj.content.trim();
      if (cleaned.length === 0) continue;
      count += 1;
      if (detectedCwd === undefined) detectedCwd = detectExistingDirFromText(cleaned);
      lastText = cleaned;
      if (ts !== undefined) lastTimestamp = ts;
      if (collectMessages) {
        messages.push({
          role: "assistant",
          text: formatMessageText(cleaned),
          ...(ts !== undefined ? { timestamp: ts } : {}),
          attribution: "assistant",
        });
      }
    }
  }

  return { messages, firstUserText, lastText, lastTimestamp, detectedCwd, count };
}

async function fetchLiveAntigravityMetadata(
  addressOverride?: string,
  csrfOverride?: string,
): Promise<ReadonlyMap<string, LiveAntigravityMeta>> {
  const map = new Map<string, LiveAntigravityMeta>();
  const rawAddr = (addressOverride ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? "").trim();
  const csrf = (csrfOverride ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? "").trim();
  if (rawAddr.length === 0 || csrf.length === 0 || !LOOPBACK_LS_ADDRESS_RE.test(rawAddr)) {
    return map;
  }
  try {
    const response = await fetch(`http://${rawAddr}/product.v1.ConversationService/ListConversations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify({ pageSize: 100, includeArchived: false }),
      signal: AbortSignal.timeout(250),
    });
    if (!response.ok) return map;
    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return map;
    const conversations = (payload as Record<string, unknown>).conversations;
    if (!Array.isArray(conversations)) return map;
    for (const item of conversations) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" ? rec.id.trim() : "";
      if (!isValidDiscoveredChatId(id)) continue;
      const annotations =
        typeof rec.annotations === "object" && rec.annotations !== null && !Array.isArray(rec.annotations)
          ? (rec.annotations as Record<string, unknown>)
          : undefined;
      const state =
        typeof rec.state === "object" && rec.state !== null && !Array.isArray(rec.state)
          ? (rec.state as Record<string, unknown>)
          : undefined;
      const rawTitle =
        (typeof annotations?.title === "string" && annotations.title.trim().length > 0 ? annotations.title : undefined) ??
        (typeof state?.summary === "string" && state.summary.trim().length > 0 ? state.summary : undefined);
      const runState = typeof state?.runState === "string" && state.runState.trim().length > 0 ? state.runState.trim() : undefined;
      const updatedAt = parseTimestampMs(state?.updateTime);
      map.set(id, {
        ...(rawTitle !== undefined ? { title: formatTitle(rawTitle) } : {}),
        ...(runState !== undefined ? { runState } : {}),
        ...(updatedAt !== undefined ? { updatedAt } : {}),
      });
    }
  } catch {
    return map;
  }
  return map;
}

function fileHeadContainsToken(filePath: string, token: string, maxBytes: number): boolean {
  const lstat = safeLstat(filePath);
  if (!lstat || lstat.isSymbolicLink() || !lstat.isFile()) return false;
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return false;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) return false;
    const len = Math.min(stat.size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    const read = readSync(fd, buf, 0, len, 0);
    return buf.subarray(0, read).toString("utf8").includes(token);
  } catch {
    return false;
  } finally {
    safeCloseFd(fd);
  }
}

function summarizeAntigravityDir(
  brainDir: string,
  id: string,
  nodeId: string,
  deviceName: string,
  liveMeta?: LiveAntigravityMeta,
): DiscoveredChatSummary | undefined {
  const transcriptPath = join(brainDir, ".system_generated", "logs", "transcript.jsonl");
  if (!liveMeta?.title && !fileHeadContainsToken(transcriptPath, '"USER_INPUT"', ANTIGRAVITY_PROBE_BYTES)) {
    return undefined;
  }
  const bounded = readBoundedLines(transcriptPath, SUMMARY_HEAD_BYTES, SUMMARY_TAIL_BYTES);
  if (!bounded) return undefined;

  const headParsed = parseAntigravityEntries(bounded.headLines, false);
  const tailParsed = bounded.tailLines.length > 0 ? parseAntigravityEntries(bounded.tailLines, false) : undefined;
  const firstUserText = headParsed.firstUserText ?? tailParsed?.firstUserText;
  if (!firstUserText && !liveMeta?.title) return undefined;

  const artifactHeading = readAntigravityArtifactHeading(brainDir);
  const promptTitle = firstUserText ? formatTitle(firstUserText) : undefined;
  const isUrlOnlyTitle = promptTitle !== undefined && /^https?:\/\/\S+$/i.test(promptTitle);
  const title =
    liveMeta?.title ??
    (!isUrlOnlyTitle && promptTitle && promptTitle.length >= 6 ? promptTitle : undefined) ??
    artifactHeading ??
    promptTitle ??
    id;

  const lastText = tailParsed?.lastText ?? headParsed.lastText ?? firstUserText ?? title;
  const cwd = headParsed.detectedCwd ?? tailParsed?.detectedCwd;
  const projectName = projectNameFromCwd(cwd);
  const updatedAt = Math.max(bounded.mtimeMs, tailParsed?.lastTimestamp ?? 0, headParsed.lastTimestamp ?? 0, liveMeta?.updatedAt ?? 0);
  const messageCount = Math.max(1, headParsed.count + (tailParsed?.count ?? 0));

  return {
    id,
    source: "antigravity",
    title,
    preview: formatPreview(lastText),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(projectName !== undefined ? { projectName } : {}),
    updatedAt,
    messageCount,
    resumable: false,
    ...(liveMeta?.runState !== undefined ? { runState: liveMeta.runState } : {}),
    nodeId,
    deviceName,
  };
}

function scanAntigravityChats(
  homeDir: string,
  maxItems: number,
  nodeId: string,
  deviceName: string,
  liveMap: ReadonlyMap<string, LiveAntigravityMeta>,
): DiscoveredChatSummary[] {
  const root = join(homeDir, ".gemini", "antigravity", "brain");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];

  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }

  const candidates: { readonly id: string; readonly dirPath: string; readonly mtimeMs: number }[] = [];
  for (const name of entries) {
    if (name === "tempmediaStorage" || !isValidDiscoveredChatId(name)) continue;
    const dirPath = join(root, name);
    const dirStat = safeLstat(dirPath);
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
    const transcriptPath = join(dirPath, ".system_generated", "logs", "transcript.jsonl");
    const fileStat = safeLstat(transcriptPath);
    if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size <= 0) continue;
    candidates.push({ id: name, dirPath, mtimeMs: Math.floor(fileStat.mtimeMs) });
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const results: DiscoveredChatSummary[] = [];
  const inspectLimit = Math.min(candidates.length, Math.max(maxItems * 3, MAX_ANTIGRAVITY_SCAN));
  for (let i = 0; i < inspectLimit && results.length < maxItems; i++) {
    const candidate = candidates[i];
    if (!candidate) continue;
    const summary = summarizeAntigravityDir(
      candidate.dirPath,
      candidate.id,
      nodeId,
      deviceName,
      liveMap.get(candidate.id),
    );
    if (summary) results.push(summary);
  }
  return results;
}

function isSyntheticClaudeDir(dirName: string): boolean {
  if (dirName === "-some-dir") return true;
  if (dirName.startsWith("-var-folders-") || dirName.startsWith("-private-var-folders-")) return true;
  if (dirName.startsWith("-tmp-") || dirName.startsWith("-private-tmp-")) return true;
  return false;
}

function isSyntheticClaudeFile(fileName: string): boolean {
  return fileName.startsWith("test-session-");
}

function extractClaudeText(content: unknown, role: "user" | "assistant"): string {
  if (typeof content === "string") {
    let stripped = stripXmlTagBlock(content, "system-reminder");
    stripped = stripXmlTagBlock(stripped, "task-notification");
    stripped = stripXmlTagBlock(stripped, "local-command-caveat");
    stripped = stripXmlTagBlock(stripped, "local-command-stdout").trim();
    if (
      stripped.length === 0 ||
      stripped.startsWith("<command-name>") ||
      stripped.startsWith("<local-command-stdout>") ||
      stripped.startsWith("<command-message>") ||
      stripped.startsWith("<task-notification>")
    ) {
      return "";
    }
    return stripped;
  }
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const block = item as Record<string, unknown>;
    if (block.type === "text" && typeof block.text === "string") {
      let cleaned = stripXmlTagBlock(block.text, "system-reminder");
      cleaned = stripXmlTagBlock(cleaned, "task-notification").trim();
      if (
        cleaned.length > 0 &&
        !(role === "user" && (cleaned.startsWith("<command-name>") || cleaned.startsWith("<task-notification>")))
      ) {
        parts.push(cleaned);
      }
    }
  }
  return parts.join("\n").trim();
}

function parseClaudeEntries(
  lines: readonly string[],
  collectMessages: boolean,
): {
  readonly messages: DiscoveredChatMessage[];
  readonly sessionId?: string;
  readonly cwd?: string;
  readonly customTitle?: string;
  readonly summaryTitle?: string;
  readonly firstUserText?: string;
  readonly lastText?: string;
  readonly lastTimestamp?: number;
  readonly count: number;
} {
  const messages: DiscoveredChatMessage[] = [];
  let sessionId: string | undefined;
  let cwd: string | undefined;
  let customTitle: string | undefined;
  let summaryTitle: string | undefined;
  let firstUserText: string | undefined;
  let lastText: string | undefined;
  let lastTimestamp: number | undefined;
  let count = 0;

  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    if (sessionId === undefined && typeof obj.sessionId === "string" && isValidDiscoveredChatId(obj.sessionId.trim())) {
      sessionId = obj.sessionId.trim();
    }
    if (cwd === undefined && typeof obj.cwd === "string" && obj.cwd.trim().length > 0) {
      cwd = obj.cwd.trim();
    }
    const type = obj.type;
    if (type === "custom-title" && typeof obj.customTitle === "string" && obj.customTitle.trim().length > 0) {
      customTitle = obj.customTitle.trim();
      continue;
    }
    if (type === "summary" && typeof obj.summary === "string" && obj.summary.trim().length > 0) {
      summaryTitle = obj.summary.trim();
      continue;
    }
    if (type !== "user" && type !== "assistant") continue;
    if (obj.isMeta === true) continue;
    const message =
      typeof obj.message === "object" && obj.message !== null && !Array.isArray(obj.message)
        ? (obj.message as Record<string, unknown>)
        : undefined;
    if (!message) continue;
    const role: "user" | "assistant" = type === "user" ? "user" : "assistant";
    const text = extractClaudeText(message.content, role);
    if (text.length === 0) continue;
    const ts = parseTimestampMs(obj.timestamp);
    count += 1;
    if (role === "user" && firstUserText === undefined) firstUserText = text;
    lastText = text;
    if (ts !== undefined) lastTimestamp = ts;
    if (collectMessages) {
      messages.push({
        role,
        text: formatMessageText(text),
        ...(ts !== undefined ? { timestamp: ts } : {}),
      });
    }
  }

  return { messages, sessionId, cwd, customTitle, summaryTitle, firstUserText, lastText, lastTimestamp, count };
}

function summarizeClaudeFile(
  filePath: string,
  fileStem: string,
  nodeId: string,
  deviceName: string,
): DiscoveredChatSummary | undefined {
  const bounded = readBoundedLines(filePath, SUMMARY_HEAD_BYTES, SUMMARY_TAIL_BYTES);
  if (!bounded) return undefined;

  const head = parseClaudeEntries(bounded.headLines, false);
  const tail = bounded.tailLines.length > 0 ? parseClaudeEntries(bounded.tailLines, false) : undefined;
  const totalCount = head.count + (tail?.count ?? 0);
  if (totalCount === 0) return undefined;

  const id = isValidDiscoveredChatId(fileStem) ? fileStem : head.sessionId ?? tail?.sessionId;
  if (!id || !isValidDiscoveredChatId(id)) return undefined;

  const cwd = head.cwd ?? tail?.cwd;
  const projectName = projectNameFromCwd(cwd);
  const rawTitle = tail?.customTitle ?? head.customTitle ?? head.firstUserText ?? tail?.firstUserText ?? tail?.summaryTitle ?? head.summaryTitle;
  const title = rawTitle ? formatTitle(rawTitle) : projectName ?? id;
  const lastText = tail?.lastText ?? head.lastText ?? rawTitle ?? title;
  const updatedAt = Math.max(bounded.mtimeMs, tail?.lastTimestamp ?? 0, head.lastTimestamp ?? 0);

  return {
    id,
    source: "claude",
    title,
    preview: formatPreview(lastText),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(projectName !== undefined ? { projectName } : {}),
    updatedAt,
    messageCount: totalCount,
    resumable: true,
    nodeId,
    deviceName,
  };
}

function collectClaudeFiles(homeDir: string): { readonly filePath: string; readonly fileStem: string; readonly mtimeMs: number }[] {
  const root = join(homeDir, ".claude", "projects");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];

  let projDirs: string[];
  try {
    projDirs = readdirSync(root);
  } catch {
    return [];
  }

  const dirsWithMtime: { readonly dirPath: string; readonly mtimeMs: number }[] = [];
  for (const dirName of projDirs) {
    if (isSyntheticClaudeDir(dirName)) continue;
    const dirPath = join(root, dirName);
    const stat = safeLstat(dirPath);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    dirsWithMtime.push({ dirPath, mtimeMs: Math.floor(stat.mtimeMs) });
  }
  dirsWithMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const files: { readonly filePath: string; readonly fileStem: string; readonly mtimeMs: number }[] = [];
  for (const dir of dirsWithMtime) {
    let entries: string[];
    try {
      entries = readdirSync(dir.dirPath);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!name.endsWith(".jsonl") || isSyntheticClaudeFile(name)) continue;
      const fileStem = name.slice(0, -".jsonl".length);
      if (!isValidDiscoveredChatId(fileStem)) continue;
      const filePath = join(dir.dirPath, name);
      const stat = safeLstat(filePath);
      if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0) continue;
      files.push({ filePath, fileStem, mtimeMs: Math.floor(stat.mtimeMs) });
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files;
}

function scanClaudeChats(homeDir: string, maxItems: number, nodeId: string, deviceName: string): DiscoveredChatSummary[] {
  const files = collectClaudeFiles(homeDir);
  const results: DiscoveredChatSummary[] = [];
  const inspectLimit = Math.min(files.length, Math.max(maxItems * 2, MAX_SCAN_PER_SOURCE));
  for (let i = 0; i < inspectLimit && results.length < maxItems; i++) {
    const item = files[i];
    if (!item) continue;
    const summary = summarizeClaudeFile(item.filePath, item.fileStem, nodeId, deviceName);
    if (summary) results.push(summary);
  }
  return results;
}

function cleanCodexUserText(raw: string): string {
  let text = raw;
  text = stripXmlTagBlock(text, "app-context");
  text = stripXmlTagBlock(text, "multi_agent_role");
  text = stripXmlTagBlock(text, "multi_agent_mode");
  text = stripXmlTagBlock(text, "environment_context");
  text = stripXmlTagBlock(text, "codex_apps_client_time_context");
  text = stripXmlTagBlock(text, "permissions instructions");
  text = stripXmlTagBlock(text, "collaboration_mode");
  text = stripXmlTagBlock(text, "turn_aborted");
  text = stripXmlTagBlock(text, "heartbeat");
  text = stripXmlTagBlock(text, "recommended_plugins");
  text = stripXmlTagBlock(text, "task-notification");
  text = stripXmlTagBlock(text, "subagent_notification");
  text = stripXmlTagBlock(text, "skill");
  text = stripXmlTagBlock(text, "system-reminder");
  text = stripXmlTagBlock(text, "INSTRUCTIONS");
  text = text.replace(/^#\s*AGENTS\.md instructions\s*/i, "");
  text = text.trim();
  if (
    text.length === 0 ||
    text.startsWith("<permissions instructions>") ||
    text.startsWith("<environment_context>") ||
    text.startsWith("<app-context>") ||
    text.startsWith("<multi_agent_") ||
    text.startsWith("<turn_aborted>") ||
    text.startsWith("<heartbeat>") ||
    text.startsWith("<recommended_plugins>") ||
    text.startsWith("<subagent_notification>") ||
    text.startsWith("<task-notification>") ||
    text.startsWith("<skill>")
  ) {
    return "";
  }
  return text;
}

function cleanCodexAssistantText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("<heartbeat>")) {
    const msgMatch = /<message>([\s\S]*?)<\/message>/i.exec(trimmed);
    if (msgMatch && msgMatch[1] && msgMatch[1].trim().length > 0) {
      return msgMatch[1].trim();
    }
    return stripXmlTagBlock(trimmed, "heartbeat").trim();
  }
  return trimmed;
}

function extractCodexContentText(content: unknown, role: "user" | "assistant"): string {
  if (typeof content === "string") {
    return role === "user" ? cleanCodexUserText(content) : cleanCodexAssistantText(content);
  }
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const block = item as Record<string, unknown>;
    const blockType = block.type;
    if (
      (blockType === "input_text" || blockType === "output_text" || blockType === "text") &&
      typeof block.text === "string"
    ) {
      const cleaned = role === "user" ? cleanCodexUserText(block.text) : cleanCodexAssistantText(block.text);
      if (cleaned.length > 0) parts.push(cleaned);
    }
  }
  return parts.join("\n").trim();
}

function extractCodexIdFromFilename(fileName: string): string | undefined {
  let lastMatch: string | undefined;
  UUID_EXTRACT_RE.lastIndex = 0;
  for (let match = UUID_EXTRACT_RE.exec(fileName); match !== null; match = UUID_EXTRACT_RE.exec(fileName)) {
    if (match[1]) lastMatch = match[1];
  }
  return lastMatch && isValidDiscoveredChatId(lastMatch) ? lastMatch : undefined;
}

function parseCodexEntries(
  lines: readonly string[],
  collectMessages: boolean,
): {
  readonly messages: DiscoveredChatMessage[];
  readonly eventMessages: DiscoveredChatMessage[];
  readonly sessionId?: string;
  readonly cwd?: string;
  readonly isSubagent: boolean;
  readonly firstUserText?: string;
  readonly lastText?: string;
  readonly fallbackFirstUser?: string;
  readonly fallbackLastText?: string;
  readonly lastTimestamp?: number;
  readonly count: number;
  readonly fallbackCount: number;
} {
  const messages: DiscoveredChatMessage[] = [];
  const eventMessages: DiscoveredChatMessage[] = [];
  let sessionId: string | undefined;
  let cwd: string | undefined;
  let isSubagent = false;
  let firstUserText: string | undefined;
  let lastText: string | undefined;
  let fallbackFirstUser: string | undefined;
  let fallbackLastText: string | undefined;
  let lastTimestamp: number | undefined;
  let count = 0;
  let fallbackCount = 0;

  for (const line of lines) {
    const obj = parseJsonLine(line);
    if (!obj) continue;
    const type = obj.type;
    const ts = parseTimestampMs(obj.timestamp);
    const payload =
      typeof obj.payload === "object" && obj.payload !== null && !Array.isArray(obj.payload)
        ? (obj.payload as Record<string, unknown>)
        : undefined;
    if (!payload) continue;

    if (type === "session_meta") {
      if (sessionId === undefined) {
        const rawId =
          (typeof payload.id === "string" && payload.id.trim().length > 0 ? payload.id.trim() : undefined) ??
          (typeof payload.session_id === "string" && payload.session_id.trim().length > 0 ? payload.session_id.trim() : undefined);
        if (rawId && isValidDiscoveredChatId(rawId)) sessionId = rawId;
      }
      if (cwd === undefined && typeof payload.cwd === "string" && payload.cwd.trim().length > 0) {
        cwd = payload.cwd.trim();
      }
      if (typeof payload.source === "object" && payload.source !== null && "subagent" in payload.source) {
        isSubagent = true;
      }
      continue;
    }

    if (type === "turn_context") {
      if (cwd === undefined && typeof payload.cwd === "string" && payload.cwd.trim().length > 0) {
        cwd = payload.cwd.trim();
      }
      continue;
    }

    if (type === "response_item" && payload.type === "message") {
      const role = payload.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = extractCodexContentText(payload.content, role);
      if (text.length === 0) continue;
      count += 1;
      if (role === "user" && firstUserText === undefined) firstUserText = text;
      lastText = text;
      if (ts !== undefined) lastTimestamp = ts;
      if (collectMessages) {
        messages.push({
          role,
          text: formatMessageText(text),
          ...(ts !== undefined ? { timestamp: ts } : {}),
        });
      }
      continue;
    }

    if (type === "event_msg" && (payload.type === "user_message" || payload.type === "agent_message")) {
      const rawMsg = typeof payload.message === "string" ? payload.message : "";
      const role: "user" | "assistant" = payload.type === "user_message" ? "user" : "assistant";
      const text = role === "user" ? cleanCodexUserText(rawMsg) : rawMsg.trim();
      if (text.length === 0) continue;
      fallbackCount += 1;
      if (role === "user" && fallbackFirstUser === undefined) fallbackFirstUser = text;
      fallbackLastText = text;
      if (ts !== undefined) lastTimestamp = ts;
      if (collectMessages) {
        eventMessages.push({
          role,
          text: formatMessageText(text),
          ...(ts !== undefined ? { timestamp: ts } : {}),
        });
      }
    }
  }

  return {
    messages,
    eventMessages,
    sessionId,
    cwd,
    isSubagent,
    firstUserText,
    lastText,
    fallbackFirstUser,
    fallbackLastText,
    lastTimestamp,
    count,
    fallbackCount,
  };
}

function walkCodexFiles(
  dirPath: string,
  depth: number,
  out: { readonly filePath: string; readonly fileName: string; readonly mtimeMs: number }[],
): void {
  if (depth > 4) return;
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dirPath, name);
    const stat = safeLstat(full);
    if (!stat || stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      walkCodexFiles(full, depth + 1, out);
    } else if (stat.isFile() && name.endsWith(".jsonl") && stat.size > 0) {
      out.push({ filePath: full, fileName: name, mtimeMs: Math.floor(stat.mtimeMs) });
    }
  }
}

function collectCodexFiles(homeDir: string): { readonly filePath: string; readonly fileName: string; readonly mtimeMs: number }[] {
  const root = join(homeDir, ".codex", "sessions");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
  const files: { readonly filePath: string; readonly fileName: string; readonly mtimeMs: number }[] = [];
  walkCodexFiles(root, 0, files);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files;
}

function summarizeCodexFile(
  filePath: string,
  fileName: string,
  nodeId: string,
  deviceName: string,
): DiscoveredChatSummary | undefined {
  const bounded = readBoundedLines(filePath, SUMMARY_HEAD_BYTES, SUMMARY_TAIL_BYTES);
  if (!bounded) return undefined;

  const head = parseCodexEntries(bounded.headLines, false);
  if (head.isSubagent) return undefined;
  const tail = bounded.tailLines.length > 0 ? parseCodexEntries(bounded.tailLines, false) : undefined;

  const primaryCount = head.count + (tail?.count ?? 0);
  const fallbackCount = head.fallbackCount + (tail?.fallbackCount ?? 0);
  const totalCount = primaryCount > 0 ? primaryCount : fallbackCount;
  if (totalCount === 0) return undefined;

  const id = head.sessionId ?? tail?.sessionId ?? extractCodexIdFromFilename(fileName);
  if (!id || !isValidDiscoveredChatId(id)) return undefined;

  const cwd = head.cwd ?? tail?.cwd;
  const projectName = projectNameFromCwd(cwd);
  const firstUser =
    head.firstUserText ??
    tail?.firstUserText ??
    head.fallbackFirstUser ??
    tail?.fallbackFirstUser;
  const lastText =
    (primaryCount > 0 ? tail?.lastText ?? head.lastText : tail?.fallbackLastText ?? head.fallbackLastText) ??
    firstUser ??
    projectName ??
    id;
  const title = firstUser ? formatTitle(firstUser) : formatTitle(lastText);
  const updatedAt = Math.max(bounded.mtimeMs, tail?.lastTimestamp ?? 0, head.lastTimestamp ?? 0);

  return {
    id,
    source: "codex",
    title,
    preview: formatPreview(lastText),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(projectName !== undefined ? { projectName } : {}),
    updatedAt,
    messageCount: totalCount,
    resumable: true,
    nodeId,
    deviceName,
  };
}

function scanCodexChats(homeDir: string, maxItems: number, nodeId: string, deviceName: string): DiscoveredChatSummary[] {
  const files = collectCodexFiles(homeDir);
  const results: DiscoveredChatSummary[] = [];
  const seenIds = new Set<string>();
  const inspectLimit = Math.min(files.length, Math.max(maxItems * 2, MAX_SCAN_PER_SOURCE));
  for (let i = 0; i < inspectLimit && results.length < maxItems; i++) {
    const item = files[i];
    if (!item) continue;
    const summary = summarizeCodexFile(item.filePath, item.fileName, nodeId, deviceName);
    if (!summary || seenIds.has(summary.id)) continue;
    seenIds.add(summary.id);
    results.push(summary);
  }
  return results;
}

export async function discoverLocalChats(options: DiscoverLocalChatsOptions = {}): Promise<DiscoverLocalChatsResult> {
  const limit = clampLimit(options.limit);
  const source: DiscoveredChatSourceFilter = options.source ?? "all";
  const homeDir = options.homeDir ?? homedir();
  const nodeId = options.nodeId?.trim() || "local";
  const deviceName = options.deviceName?.trim() || hostName();

  const includeAg = source === "all" || source === "antigravity";
  const includeClaude = source === "all" || source === "claude";
  const includeCodex = source === "all" || source === "codex";

  const liveMap =
    includeAg && options.enrichLiveAntigravity !== false
      ? await fetchLiveAntigravityMetadata(options.antigravityLsAddress, options.antigravityCsrfToken)
      : new Map<string, LiveAntigravityMeta>();

  const perSourceLimit = source === "all" ? Math.min(MAX_LIMIT, Math.max(limit, 30)) : limit;
  const combined: DiscoveredChatSummary[] = [
    ...(includeAg ? scanAntigravityChats(homeDir, perSourceLimit, nodeId, deviceName, liveMap) : []),
    ...(includeClaude ? scanClaudeChats(homeDir, perSourceLimit, nodeId, deviceName) : []),
    ...(includeCodex ? scanCodexChats(homeDir, perSourceLimit, nodeId, deviceName) : []),
  ];

  combined.sort((a, b) => b.updatedAt - a.updatedAt);
  const chats = combined.slice(0, limit);
  let antigravity = 0;
  let claude = 0;
  let codex = 0;
  for (const chat of chats) {
    if (chat.source === "antigravity") antigravity += 1;
    else if (chat.source === "claude") claude += 1;
    else codex += 1;
  }

  return {
    chats,
    counts: {
      antigravity,
      claude,
      codex,
      total: chats.length,
    },
    scannedAt: Date.now(),
  };
}

function capDetailMessages(
  messages: readonly DiscoveredChatMessage[],
  maxMessages: number,
  wasFullRead: boolean,
): { readonly messages: readonly DiscoveredChatMessage[]; readonly truncated: boolean } {
  if (messages.length <= maxMessages) {
    return { messages, truncated: !wasFullRead };
  }
  return {
    messages: messages.slice(messages.length - maxMessages),
    truncated: true,
  };
}

export async function readDiscoveredChat(
  source: DiscoveredChatSource,
  id: string,
  options: ReadDiscoveredChatOptions = {},
): Promise<DiscoveredChatDetail | undefined> {
  if (!isValidDiscoveredChatId(id)) return undefined;
  const maxMessages = clampMaxMessages(options.maxMessages);
  const homeDir = options.homeDir ?? homedir();
  const nodeId = options.nodeId?.trim() || "local";
  const deviceName = options.deviceName?.trim() || hostName();

  if (source === "antigravity") {
    const brainDir = join(homeDir, ".gemini", "antigravity", "brain", id);
    const dirStat = safeLstat(brainDir);
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) return undefined;
    const transcriptPath = join(brainDir, ".system_generated", "logs", "transcript.jsonl");
    const bounded = readBoundedLines(transcriptPath, DETAIL_HEAD_BYTES, DETAIL_TAIL_BYTES);
    if (!bounded) return undefined;

    const liveMap =
      options.enrichLiveAntigravity !== false
        ? await fetchLiveAntigravityMetadata(options.antigravityLsAddress, options.antigravityCsrfToken)
        : new Map<string, LiveAntigravityMeta>();
    const liveMeta = liveMap.get(id);

    const head = parseAntigravityEntries(bounded.headLines, bounded.full);
    const tail = bounded.tailLines.length > 0 ? parseAntigravityEntries(bounded.tailLines, true) : undefined;
    const allMessages = bounded.full ? head.messages : tail?.messages ?? [];
    const firstUserText = head.firstUserText ?? tail?.firstUserText;
    if (!firstUserText && allMessages.length === 0 && !liveMeta?.title) return undefined;

    const artifactHeading = readAntigravityArtifactHeading(brainDir);
    const promptTitle = firstUserText ? formatTitle(firstUserText) : undefined;
    const isUrlOnlyTitle = promptTitle !== undefined && /^https?:\/\/\S+$/i.test(promptTitle);
    const title =
      liveMeta?.title ??
      (!isUrlOnlyTitle && promptTitle && promptTitle.length >= 6 ? promptTitle : undefined) ??
      artifactHeading ??
      promptTitle ??
      id;
    const lastText = tail?.lastText ?? head.lastText ?? firstUserText ?? title;
    const cwd = head.detectedCwd ?? tail?.detectedCwd;
    const projectName = projectNameFromCwd(cwd);
    const updatedAt = Math.max(bounded.mtimeMs, tail?.lastTimestamp ?? 0, head.lastTimestamp ?? 0, liveMeta?.updatedAt ?? 0);
    const capped = capDetailMessages(allMessages, maxMessages, bounded.full);

    return {
      summary: {
        id,
        source: "antigravity",
        title,
        preview: formatPreview(lastText),
        ...(cwd !== undefined ? { cwd } : {}),
        ...(projectName !== undefined ? { projectName } : {}),
        updatedAt,
        messageCount: Math.max(capped.messages.length, bounded.full ? head.count : head.count + (tail?.count ?? 0)),
        resumable: false,
        ...(liveMeta?.runState !== undefined ? { runState: liveMeta.runState } : {}),
        nodeId,
        deviceName,
      },
      messages: capped.messages,
      truncated: capped.truncated,
    };
  }

  if (source === "claude") {
    const files = collectClaudeFiles(homeDir);
    const match = files.find((item) => item.fileStem === id);
    if (!match) return undefined;
    const bounded = readBoundedLines(match.filePath, DETAIL_HEAD_BYTES, DETAIL_TAIL_BYTES);
    if (!bounded) return undefined;
    const head = parseClaudeEntries(bounded.headLines, bounded.full);
    const tail = bounded.tailLines.length > 0 ? parseClaudeEntries(bounded.tailLines, true) : undefined;
    const allMessages = bounded.full ? head.messages : tail?.messages ?? [];
    const cwd = head.cwd ?? tail?.cwd;
    const projectName = projectNameFromCwd(cwd);
    const rawTitle = tail?.customTitle ?? head.customTitle ?? head.firstUserText ?? tail?.firstUserText ?? tail?.summaryTitle ?? head.summaryTitle;
    const title = rawTitle ? formatTitle(rawTitle) : projectName ?? id;
    const lastText = tail?.lastText ?? head.lastText ?? rawTitle ?? title;
    const updatedAt = Math.max(bounded.mtimeMs, tail?.lastTimestamp ?? 0, head.lastTimestamp ?? 0);
    const capped = capDetailMessages(allMessages, maxMessages, bounded.full);

    return {
      summary: {
        id,
        source: "claude",
        title,
        preview: formatPreview(lastText),
        ...(cwd !== undefined ? { cwd } : {}),
        ...(projectName !== undefined ? { projectName } : {}),
        updatedAt,
        messageCount: Math.max(capped.messages.length, bounded.full ? head.count : head.count + (tail?.count ?? 0)),
        resumable: true,
        nodeId,
        deviceName,
      },
      messages: capped.messages,
      truncated: capped.truncated,
    };
  }

  const codexFiles = collectCodexFiles(homeDir);
  let targetFile = codexFiles.find((item) => extractCodexIdFromFilename(item.fileName) === id || item.fileName.includes(id));
  if (!targetFile) {
    for (const candidate of codexFiles.slice(0, MAX_SCAN_PER_SOURCE)) {
      const probe = readBoundedLines(candidate.filePath, 16 * 1024, 0);
      if (!probe) continue;
      const meta = parseCodexEntries(probe.headLines, false);
      if (meta.sessionId === id) {
        targetFile = candidate;
        break;
      }
    }
  }
  if (!targetFile) return undefined;

  const bounded = readBoundedLines(targetFile.filePath, DETAIL_HEAD_BYTES, DETAIL_TAIL_BYTES);
  if (!bounded) return undefined;
  const head = parseCodexEntries(bounded.headLines, bounded.full);
  const tail = bounded.tailLines.length > 0 ? parseCodexEntries(bounded.tailLines, true) : undefined;
  const primaryMessages = bounded.full ? head.messages : tail?.messages ?? [];
  const fallbackMessages = bounded.full ? head.eventMessages : tail?.eventMessages ?? [];
  const allMessages = primaryMessages.length > 0 ? primaryMessages : fallbackMessages;
  const cwd = head.cwd ?? tail?.cwd;
  const projectName = projectNameFromCwd(cwd);
  const firstUser = head.firstUserText ?? tail?.firstUserText ?? head.fallbackFirstUser ?? tail?.fallbackFirstUser;
  const lastText =
    (primaryMessages.length > 0 ? tail?.lastText ?? head.lastText : tail?.fallbackLastText ?? head.fallbackLastText) ??
    firstUser ??
    projectName ??
    id;
  const title = firstUser ? formatTitle(firstUser) : formatTitle(lastText);
  const updatedAt = Math.max(bounded.mtimeMs, tail?.lastTimestamp ?? 0, head.lastTimestamp ?? 0);
  const capped = capDetailMessages(allMessages, maxMessages, bounded.full);

  return {
    summary: {
      id,
      source: "codex",
      title,
      preview: formatPreview(lastText),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(projectName !== undefined ? { projectName } : {}),
      updatedAt,
      messageCount: Math.max(capped.messages.length, bounded.full ? head.count || head.fallbackCount : head.count + (tail?.count ?? 0)),
      resumable: true,
      nodeId,
      deviceName,
    },
    messages: capped.messages,
    truncated: capped.truncated,
  };
}

interface FingerprintAccumulator {
  count: number;
  maxMtime: number;
  sumMtime: number;
  sumSize: number;
}

function createFingerprintAccumulator(): FingerprintAccumulator {
  return { count: 0, maxMtime: 0, sumMtime: 0, sumSize: 0 };
}

function recordFileInAccumulator(acc: FingerprintAccumulator, stat: Stats): void {
  const mtime = Math.floor(stat.mtimeMs);
  acc.count += 1;
  if (mtime > acc.maxMtime) acc.maxMtime = mtime;
  acc.sumMtime += mtime;
  acc.sumSize += stat.size;
}

function fingerprintAntigravity(homeDir: string): string {
  const root = join(homeDir, ".gemini", "antigravity", "brain");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return "ag:0";
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return `ag:r:${String(Math.floor(rootStat.mtimeMs))}`;
  }
  const dirs: { readonly name: string; readonly mtimeMs: number }[] = [];
  let dirMtimeSum = 0;
  for (const name of entries) {
    if (name === "tempmediaStorage" || !isValidDiscoveredChatId(name)) continue;
    const dirStat = safeLstat(join(root, name));
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
    const mtimeMs = Math.floor(dirStat.mtimeMs);
    dirMtimeSum += mtimeMs;
    dirs.push({ name, mtimeMs });
  }
  if (dirs.length > MAX_FINGERPRINT_AG_DIRS) {
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
  const acc = createFingerprintAccumulator();
  const limit = Math.min(dirs.length, MAX_FINGERPRINT_AG_DIRS);
  for (let i = 0; i < limit; i += 1) {
    const entry = dirs[i];
    if (!entry) continue;
    const transcriptPath = join(root, entry.name, ".system_generated", "logs", "transcript.jsonl");
    const fileStat = safeLstat(transcriptPath);
    if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
    recordFileInAccumulator(acc, fileStat);
  }
  return `ag:${String(Math.floor(rootStat.mtimeMs))}:${String(dirs.length)}:${String(dirMtimeSum)}:${String(acc.count)}:${String(acc.maxMtime)}:${String(acc.sumMtime)}:${String(acc.sumSize)}`;
}

function fingerprintClaude(homeDir: string): string {
  const root = join(homeDir, ".claude", "projects");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return "cl:0";
  let projDirs: string[];
  try {
    projDirs = readdirSync(root);
  } catch {
    return `cl:r:${String(Math.floor(rootStat.mtimeMs))}`;
  }
  const dirs: { readonly dirPath: string; readonly mtimeMs: number }[] = [];
  let dirMtimeSum = 0;
  for (const dirName of projDirs) {
    if (isSyntheticClaudeDir(dirName)) continue;
    const dirPath = join(root, dirName);
    const dirStat = safeLstat(dirPath);
    if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
    const mtimeMs = Math.floor(dirStat.mtimeMs);
    dirMtimeSum += mtimeMs;
    dirs.push({ dirPath, mtimeMs });
  }
  if (dirs.length > MAX_FINGERPRINT_CLAUDE_DIRS) {
    dirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }
  const acc = createFingerprintAccumulator();
  const dirLimit = Math.min(dirs.length, MAX_FINGERPRINT_CLAUDE_DIRS);
  for (let i = 0; i < dirLimit; i += 1) {
    const dir = dirs[i];
    if (!dir) continue;
    let files: string[];
    try {
      files = readdirSync(dir.dirPath);
    } catch {
      continue;
    }
    let inspected = 0;
    for (const fileName of files) {
      if (inspected >= MAX_FINGERPRINT_FILES_PER_DIR) break;
      if (!fileName.endsWith(".jsonl") || isSyntheticClaudeFile(fileName)) continue;
      inspected += 1;
      const fileStat = safeLstat(join(dir.dirPath, fileName));
      if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
      recordFileInAccumulator(acc, fileStat);
    }
  }
  return `cl:${String(Math.floor(rootStat.mtimeMs))}:${String(dirs.length)}:${String(dirMtimeSum)}:${String(acc.count)}:${String(acc.maxMtime)}:${String(acc.sumMtime)}:${String(acc.sumSize)}`;
}

function walkCodexFingerprint(dirPath: string, depth: number, acc: FingerprintAccumulator): void {
  if (depth > 4) return;
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return;
  }
  entries.sort((a, b) => b.localeCompare(a));
  const subdirs: string[] = [];
  let filesInspected = 0;
  for (const name of entries) {
    const full = join(dirPath, name);
    if (name.endsWith(".jsonl")) {
      if (filesInspected >= MAX_FINGERPRINT_FILES_PER_DIR) continue;
      const stat = safeLstat(full);
      if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue;
      filesInspected += 1;
      recordFileInAccumulator(acc, stat);
      continue;
    }
    subdirs.push(full);
  }
  const branchCap = depth >= 2 ? MAX_FINGERPRINT_CODEX_DAYS : MAX_FINGERPRINT_CODEX_BRANCHES;
  let descended = 0;
  for (const sub of subdirs) {
    if (descended >= branchCap) break;
    const stat = safeLstat(sub);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    descended += 1;
    walkCodexFingerprint(sub, depth + 1, acc);
  }
}

function fingerprintCodex(homeDir: string): string {
  const root = join(homeDir, ".codex", "sessions");
  const rootStat = safeLstat(root);
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) return "cx:0";
  const acc = createFingerprintAccumulator();
  walkCodexFingerprint(root, 0, acc);
  return `cx:${String(Math.floor(rootStat.mtimeMs))}:${String(acc.count)}:${String(acc.maxMtime)}:${String(acc.sumMtime)}:${String(acc.sumSize)}`;
}

/** @throws {never} */
export function computeLocalChatsFingerprint(homeDirOverride?: string): string {
  const homeDir = homeDirOverride ?? homedir();
  return `${fingerprintAntigravity(homeDir)}|${fingerprintClaude(homeDir)}|${fingerprintCodex(homeDir)}`;
}

export interface AntigravityConversationSummaryResult {
  readonly id: string;
  readonly title: string;
  readonly runState: string;
}

export interface AntigravityCreateConversationInput {
  readonly prompt: string;
  readonly title?: string;
  readonly model?: "flash" | "pro" | "flash_lite";
  readonly tags?: readonly string[];
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly timeoutMs?: number;
}

export interface AntigravityUpdateConversationInput {
  readonly title?: string;
  readonly pinned?: boolean;
  readonly starred?: boolean;
  readonly archived?: boolean;
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly timeoutMs?: number;
}

export class AntigravityControlError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AntigravityControlError";
    this.status = status;
    this.code = code;
  }
}

function resolveLoopbackAntigravityTarget(
  addressOverride?: string,
  csrfOverride?: string,
): { readonly address: string; readonly csrf: string } {
  const rawAddr = (addressOverride ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? "").trim();
  const csrf = (csrfOverride ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? "").trim();
  if (rawAddr.length === 0 || csrf.length === 0 || !LOOPBACK_LS_ADDRESS_RE.test(rawAddr)) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity local language server is unavailable (missing loopback ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN)",
    );
  }
  const portMatch = /:(\d{1,5})$/.exec(rawAddr);
  const portNum = portMatch ? Number.parseInt(portMatch[1] ?? "", 10) : 0;
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity local language server address has an invalid port",
    );
  }
  return { address: rawAddr, csrf };
}

function parseAntigravityConversationSummary(
  payload: unknown,
  fallbackId = "",
  fallbackTitle = "",
): AntigravityConversationSummaryResult {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity local language server returned an invalid conversation payload",
    );
  }
  const root = payload as Record<string, unknown>;
  const conv =
    typeof root.conversation === "object" && root.conversation !== null && !Array.isArray(root.conversation)
      ? (root.conversation as Record<string, unknown>)
      : root;
  const id = (typeof conv.id === "string" && conv.id.trim().length > 0 ? conv.id.trim() : fallbackId).trim();
  if (id.length === 0) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity local language server response omitted conversation id",
    );
  }
  const annotations =
    typeof conv.annotations === "object" && conv.annotations !== null && !Array.isArray(conv.annotations)
      ? (conv.annotations as Record<string, unknown>)
      : undefined;
  const state =
    typeof conv.state === "object" && conv.state !== null && !Array.isArray(conv.state)
      ? (conv.state as Record<string, unknown>)
      : undefined;
  const rawTitle =
    (typeof annotations?.title === "string" && annotations.title.trim().length > 0 ? annotations.title : undefined) ??
    (typeof state?.summary === "string" && state.summary.trim().length > 0 ? state.summary : undefined) ??
    (typeof conv.title === "string" && conv.title.trim().length > 0 ? conv.title : undefined) ??
    (fallbackTitle.trim().length > 0 ? fallbackTitle : id);
  const runState =
    typeof state?.runState === "string" && state.runState.trim().length > 0
      ? state.runState.trim()
      : typeof conv.runState === "string" && conv.runState.trim().length > 0
        ? conv.runState.trim()
        : "RUN_STATE_IDLE";
  return {
    id,
    title: formatTitle(rawTitle),
    runState,
  };
}

export async function createAntigravityConversation(
  input: AntigravityCreateConversationInput,
): Promise<AntigravityConversationSummaryResult> {
  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new AntigravityControlError(400, "INVALID_REQUEST", "Antigravity conversation prompt must not be empty");
  }
  const target = resolveLoopbackAntigravityTarget(input.antigravityLsAddress, input.antigravityCsrfToken);
  const body: Record<string, unknown> = {
    prompt: [{ text: prompt }],
  };
  if (input.title !== undefined && input.title.trim().length > 0) {
    body.title = input.title.trim();
  }
  if (input.model !== undefined) {
    body.model = input.model;
  }
  if (input.tags !== undefined && input.tags.length > 0) {
    body.tags = input.tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  }
  let response: Response;
  try {
    response = await fetch(`http://${target.address}/product.v1.ConversationService/CreateConversation`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        "x-antigravity-csrf-token": target.csrf,
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(input.timeoutMs ?? 5_000),
    });
  } catch (error: unknown) {
    const detail = scrubSecrets(error instanceof Error ? error.message : String(error));
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      `Failed to reach Antigravity local language server: ${detail}`,
    );
  }
  if (!response.ok) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      `Antigravity CreateConversation returned HTTP ${String(response.status)}`,
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity CreateConversation returned non-JSON response",
    );
  }
  return parseAntigravityConversationSummary(payload, "", input.title ?? prompt);
}

export async function updateAntigravityConversation(
  conversationIdRaw: string,
  input: AntigravityUpdateConversationInput,
): Promise<AntigravityConversationSummaryResult> {
  const conversationId = conversationIdRaw.trim();
  if (!isValidDiscoveredChatId(conversationId)) {
    throw new AntigravityControlError(400, "INVALID_CHAT_ID", `Invalid conversation ID: ${JSON.stringify(conversationIdRaw)}`);
  }
  const annotations: Record<string, unknown> = {};
  if (input.title !== undefined) annotations.title = input.title;
  if (input.pinned !== undefined) annotations.pinned = input.pinned;
  if (input.starred !== undefined) annotations.starred = input.starred;
  if (input.archived !== undefined) annotations.archived = input.archived;
  if (Object.keys(annotations).length === 0) {
    throw new AntigravityControlError(
      400,
      "INVALID_REQUEST",
      "Provide at least one annotation field to update (title, pinned, starred, or archived)",
    );
  }
  const target = resolveLoopbackAntigravityTarget(input.antigravityLsAddress, input.antigravityCsrfToken);
  let response: Response;
  try {
    response = await fetch(`http://${target.address}/product.v1.ConversationService/UpdateConversation`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        "x-antigravity-csrf-token": target.csrf,
      },
      body: JSON.stringify({ conversationId, annotations }),
      redirect: "manual",
      signal: AbortSignal.timeout(input.timeoutMs ?? 5_000),
    });
  } catch (error: unknown) {
    const detail = scrubSecrets(error instanceof Error ? error.message : String(error));
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      `Failed to reach Antigravity local language server: ${detail}`,
    );
  }
  if (!response.ok) {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      `Antigravity UpdateConversation returned HTTP ${String(response.status)}`,
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new AntigravityControlError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Antigravity UpdateConversation returned non-JSON response",
    );
  }
  return parseAntigravityConversationSummary(payload, conversationId, input.title ?? "");
}
