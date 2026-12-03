// spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { scrubSecrets, type ProviderId } from "@vibemux/core";
import { findExecutable, stripSensitiveEnv } from "./pty.ts";
import type { AccountRecord } from "./types.vibe";

export const ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE = "7f2b4b7e-8a61-4d39-9f4e-3a72c5e61b01";
export const ACCOUNT_BROWSER_PROFILE_NAME_PREFIX = "vibemux:account:";

export const OFFICIAL_AUTH_ALLOWED_HOSTS = [
  "claude.ai",
  "console.anthropic.com",
  "auth.openai.com",
  "chatgpt.com",
  "platform.openai.com",
  "accounts.google.com",
  "opencode.ai",
] as const;

export const SUPPORTED_ACCOUNT_REAUTH_METHODS = [
  "in_app_profile",
  "system_browser",
  "cli_login",
] as const;

export type AccountAuthState = "ready" | "needs_reauth" | "unconfigured" | "unknown";
export type AccountReauthMethod = (typeof SUPPORTED_ACCOUNT_REAUTH_METHODS)[number];
export type AccountReauthRunStatus =
  | "starting"
  | "running"
  | "awaiting_user"
  | "succeeded"
  | "failed"
  | "cancelled";

export interface AccountReauthRunPublic {
  readonly runId: string;
  readonly accountId: string;
  readonly provider: ProviderId;
  readonly method: AccountReauthMethod;
  readonly status: AccountReauthRunStatus;
  readonly cliCommand: string;
  readonly detectedAuthUrl: string | null;
  readonly deviceCode: string | null;
  readonly safeOutputTail: string;
  readonly exitCode: number | null;
  readonly error: string | null;
  readonly startedAt: number;
  readonly updatedAt: number;
  readonly finishedAt: number | null;
}

export interface AccountAuthProfileStatus {
  readonly accountId: string;
  readonly provider: ProviderId;
  readonly label: string;
  readonly profileDir: string;
  readonly profileDirExists: boolean;
  readonly browserProfileUuid: string;
  readonly authState: AccountAuthState;
  readonly authStateReason: string;
  readonly supportedMethods: readonly AccountReauthMethod[];
  readonly officialLoginUrl: string;
  readonly allowedAuthHosts: readonly string[];
  readonly cliLoginCommand: string;
  readonly activeReauth: AccountReauthRunPublic | null;
  readonly lastCheckedAt: number;
  readonly lastReauthAt: number | null;
  readonly storageIsolationNote: string;
}

export interface AccountAuthProbeResult {
  readonly authState: AccountAuthState;
  readonly reason: string;
}

export type AccountAuthStatusProbe = (
  account: AccountRecord,
  env: Record<string, string>,
) => Promise<AccountAuthProbeResult>;

export interface InspectAccountAuthOptions {
  readonly statusProbe?: AccountAuthStatusProbe;
  readonly claudeBinary?: string;
  readonly codexBinary?: string;
  readonly agyBinary?: string;
  readonly openCodeBinary?: string;
  readonly probeTimeoutMs?: number;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly activeReauth?: AccountReauthRunPublic | null;
  readonly lastReauthAt?: number | null;
  readonly now?: number;
}

export interface AccountReauthProcessHandle {
  readonly stdout?: NodeJS.ReadableStream | null;
  readonly stderr?: NodeJS.ReadableStream | null;
  readonly kill: (signal?: NodeJS.Signals | number) => boolean;
  readonly onExit: (listener: (code: number | null, signal: NodeJS.Signals | null) => void) => void;
  readonly onError: (listener: (error: Error) => void) => void;
}

export interface AccountReauthSpawnInput {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Record<string, string>;
  readonly cwd: string;
  readonly account: AccountRecord;
}

export type AccountReauthSpawner = (input: AccountReauthSpawnInput) => AccountReauthProcessHandle;

export interface AccountReauthManagerOptions {
  readonly statusProbe?: AccountAuthStatusProbe;
  readonly spawner?: AccountReauthSpawner;
  readonly claudeBinary?: string;
  readonly codexBinary?: string;
  readonly agyBinary?: string;
  readonly openCodeBinary?: string;
  readonly probeTimeoutMs?: number;
  readonly reauthTimeoutMs?: number;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly onAccountVerifiedReady?: (accountId: string, verifiedAt: number) => Promise<void> | void;
}

export class AccountAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AccountAuthError";
    this.status = status;
    this.code = code;
  }
}

interface ProviderAuthDescriptor {
  readonly officialLoginUrl: string;
  readonly allowedAuthHosts: readonly string[];
  readonly cliBinaryName: string;
  readonly cliLoginArgs: readonly string[];
  readonly cliStatusArgs: readonly string[];
  readonly cliLoginCommand: string;
  readonly storageIsolationNote: string;
}

interface ProfileDirValidationOk {
  readonly ok: true;
  readonly normalizedPath: string;
  readonly exists: boolean;
}

interface ProfileDirValidationError {
  readonly ok: false;
  readonly reason: string;
}

type ProfileDirValidation = ProfileDirValidationOk | ProfileDirValidationError;

interface InternalReauthState {
  runId: string;
  accountId: string;
  provider: ProviderId;
  method: AccountReauthMethod;
  status: AccountReauthRunStatus;
  cliCommand: string;
  detectedAuthUrl: string | null;
  deviceCode: string | null;
  safeOutputTail: string;
  rawOutputBuffer: string;
  scanWindow: string;
  exitCode: number | null;
  error: string | null;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
  handle: AccountReauthProcessHandle | null;
  cleanupTimeout: (() => void) | null;
}

const ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE_BYTES = Buffer.from(
  ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE.replaceAll("-", ""),
  "hex",
);
const OFFICIAL_AUTH_HOSTS_SET = new Set<string>(OFFICIAL_AUTH_ALLOWED_HOSTS);
const EMPTY_HOST_SET: ReadonlySet<string> = new Set<string>();
const MAX_URL_LENGTH = 2048;
const MAX_SAFE_OUTPUT_TAIL_CHARS = 2000;
const MAX_RAW_OUTPUT_BUFFER_CHARS = 8192;
const MAX_SCAN_WINDOW_CHARS = 4096;
const DEFAULT_PROBE_TIMEOUT_MS = 5000;
const DEFAULT_REAUTH_TIMEOUT_MS = 300_000;

const PROVIDER_AUTH_DESCRIPTORS: Readonly<Record<"anthropic" | "openai" | "google" | "opencode", ProviderAuthDescriptor>> = {
  anthropic: {
    officialLoginUrl: "https://claude.ai/login",
    allowedAuthHosts: ["claude.ai", "console.anthropic.com", "accounts.google.com"],
    cliBinaryName: "claude",
    cliLoginArgs: ["auth", "login"],
    cliStatusArgs: ["auth", "status"],
    cliLoginCommand: "claude auth login",
    storageIsolationNote:
      "Local isolated CLI profile (CLAUDE_CONFIG_DIR) and per-account browser profile (local only, never synced, credentials never read or exported).",
  },
  openai: {
    officialLoginUrl: "https://chatgpt.com",
    allowedAuthHosts: ["auth.openai.com", "chatgpt.com", "platform.openai.com", "accounts.google.com"],
    cliBinaryName: "codex",
    cliLoginArgs: ["login"],
    cliStatusArgs: ["login", "status"],
    cliLoginCommand: "codex login",
    storageIsolationNote:
      "Local isolated CLI profile (CODEX_HOME) and per-account browser profile (local only, never synced, credentials never read or exported).",
  },
  google: {
    officialLoginUrl: "https://accounts.google.com",
    allowedAuthHosts: ["accounts.google.com"],
    cliBinaryName: "agy",
    cliLoginArgs: ["auth", "login"],
    cliStatusArgs: ["auth", "status"],
    cliLoginCommand: "agy auth login",
    storageIsolationNote:
      "Local isolated CLI profile (AGY_CONFIG_DIR / XDG_CONFIG_HOME) and per-account browser profile (local only, never synced, credentials never read or exported).",
  },
  opencode: {
    officialLoginUrl: "https://opencode.ai",
    allowedAuthHosts: OFFICIAL_AUTH_ALLOWED_HOSTS,
    cliBinaryName: "opencode",
    cliLoginArgs: ["auth", "login"],
    cliStatusArgs: ["auth", "status"],
    cliLoginCommand: "opencode auth login",
    storageIsolationNote:
      "Local isolated CLI profile (XDG_CONFIG_HOME) and per-account browser profile (local only, never synced, credentials never read or exported).",
  },
};

const PROVIDER_ALLOWED_HOST_SETS: Readonly<Record<"anthropic" | "openai" | "google" | "opencode", ReadonlySet<string>>> = {
  anthropic: new Set(PROVIDER_AUTH_DESCRIPTORS.anthropic.allowedAuthHosts),
  openai: new Set(PROVIDER_AUTH_DESCRIPTORS.openai.allowedAuthHosts),
  google: new Set(PROVIDER_AUTH_DESCRIPTORS.google.allowedAuthHosts),
  opencode: OFFICIAL_AUTH_HOSTS_SET,
};

const SENSITIVE_AUTH_URL_QUERY_PARAMS = new Set<string>([
  "access_token",
  "refresh_token",
  "id_token",
  "token",
  "oauth_token",
  "auth_token",
  "code",
  "code_verifier",
  "client_secret",
  "api_key",
  "apikey",
  "key",
  "secret",
  "password",
  "passwd",
  "session_token",
  "session_id",
  "session_key",
  "csrf_token",
]);

const FORBIDDEN_SYSTEM_PREFIXES = [
  "/etc",
  "/private/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/System",
  "/Library",
  "/dev",
  "/proc",
  "/sys",
] as const;

const FORBIDDEN_EXACT_DIRS = new Set<string>([
  "/",
  "/tmp",
  "/private",
  "/private/tmp",
  "/var",
  "/private/var",
]);

const STRIPPED_ISOLATION_EXACT_ENV = new Set<string>([
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "AGY_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "CLAUDECODE",
  "AI_AGENT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_P_FIFO",
]);

const STRIPPED_ISOLATION_PREFIX_ENV = [
  "CLAUDE_CODE_SESSION_",
  "CLAUDE_CODE_PARENT_",
  "CLAUDE_CODE_SUBAGENT_",
] as const;

const URL_CANDIDATE_RE = /https:\/\/[^\s"'<>)\]]+/gi;
const URL_TRAILING_PUNCT_RE = /[.,;:!)\]>'"]+$/;
const AUTHORITY_DELIMITER_RE = /[/?#]/;
const WHITESPACE_RE = /\s/;
const CLI_SIGNED_OUT_RE = /\b(?:not logged in|logged out|signed out|unauthenticated|login required)\b/i;
const CLI_SIGNED_IN_RE = /\b(?:logged in|authenticated|signed in)\b/i;
const DEVICE_CODE_RE = /(?<![A-Za-z0-9-])([A-Z0-9]{4}-[A-Z0-9]{4})(?![A-Za-z0-9-])/;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const ANTHROPIC_OAUTH_RE = /\bsk-ant-(?:oat|ort|api)[A-Za-z0-9_-]{8,}\b/g;
const GOOGLE_OAUTH_ACCESS_RE = /\bya29\.[A-Za-z0-9._-]+/g;
const GOOGLE_OAUTH_REFRESH_RE = /(?<![A-Za-z0-9_-])1\/\/[A-Za-z0-9._-]+/g;
const BEARER_AUTH_RE = /\bBearer\s+(?!\[REDACTED:)[A-Za-z0-9._~+/=-]+/gi;
const COOKIE_HEADER_RE = /\b(set-cookie|cookie)\s*:\s*([^\r\n]+)/gi;
const OAUTH_JSON_SECRET_RE =
  /"(access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|auth[_-]?token|session[_-]?(?:key|token|id)|code[_-]?verifier|client[_-]?secret|csrf[_-]?token|cookie|set[_-]?cookie)"\s*:\s*"(?!\[REDACTED:)([^"\r\n]+)("|$)/gi;
const OAUTH_QUOTED_SECRET_RE =
  /\b(access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|auth[_-]?token|session[_-]?(?:key|token|id)|code[_-]?verifier|client[_-]?secret|csrf[_-]?token|api[_-]?key|apikey|password|passwd|cookie|set[_-]?cookie)\s*([:=])\s*(["'])(?!\[REDACTED:)([^\r\n'"]+)(\3|$)/gi;
const OAUTH_QUERY_SECRET_RE =
  /([?&#](?:access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|auth[_-]?token|token|code|code[_-]?verifier|client[_-]?secret|api[_-]?key|apikey|key|secret|password|passwd|session[_-]?(?:key|token|id)|csrf[_-]?token)=)(?!\[REDACTED:)([^&\s#'"<>)\]]+)/gi;
const OAUTH_PLAIN_SECRET_RE =
  /\b(access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|auth[_-]?token|session[_-]?(?:key|token|id)|code[_-]?verifier|client[_-]?secret|csrf[_-]?token)\s*([:=])\s*(?!\[REDACTED:)([^\s'",;&]+)/gi;

function stripAnsiSequences(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    if (input.charCodeAt(i) === 0x1b) {
      const next = input[i + 1];
      if (next === "[") {
        i += 2;
        while (i < input.length) {
          const code = input.charCodeAt(i);
          i += 1;
          if (code >= 0x40 && code <= 0x7e) break;
        }
        continue;
      }
      if (next === "]") {
        i += 2;
        while (i < input.length) {
          const code = input.charCodeAt(i);
          if (code === 0x07) {
            i += 1;
            break;
          }
          if (code === 0x1b && input[i + 1] === "\\") {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      i += 1;
      continue;
    }
    out += input[i] ?? "";
    i += 1;
  }
  return out;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeProviderKey(provider: string): string {
  const lower = provider.trim().toLowerCase();
  if (lower === "anthropic" || lower === "claude") return "anthropic";
  if (lower === "openai" || lower === "codex") return "openai";
  if (lower === "google" || lower === "agy" || lower === "antigravity" || lower === "gemini") return "google";
  if (lower === "opencode") return "opencode";
  return lower;
}

export function getProviderAuthDescriptor(provider: string): ProviderAuthDescriptor {
  const key = normalizeProviderKey(provider);
  if (key === "anthropic" || key === "openai" || key === "google") {
    return PROVIDER_AUTH_DESCRIPTORS[key];
  }
  return PROVIDER_AUTH_DESCRIPTORS.opencode;
}

export function deriveAccountBrowserProfileUuid(accountId: string): string {
  if (typeof accountId !== "string" || accountId.length === 0) {
    throw new AccountAuthError(400, "INVALID_ACCOUNT_ID", "Account ID must be a non-empty string.");
  }
  const nameBytes = Buffer.from(ACCOUNT_BROWSER_PROFILE_NAME_PREFIX + accountId, "utf8");
  const hash = createHash("sha1").update(ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE_BYTES).update(nameBytes).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function getAllowedHostSetForProvider(provider?: string): ReadonlySet<string> {
  if (provider === undefined) return OFFICIAL_AUTH_HOSTS_SET;
  const key = normalizeProviderKey(provider);
  if (key === "anthropic" || key === "openai" || key === "google" || key === "opencode") {
    return PROVIDER_ALLOWED_HOST_SETS[key];
  }
  return EMPTY_HOST_SET;
}

function extractRawAuthority(trimmedUrl: string): string {
  const afterScheme = trimmedUrl.slice("https://".length);
  const slashIdx = afterScheme.search(AUTHORITY_DELIMITER_RE);
  return slashIdx === -1 ? afterScheme : afterScheme.slice(0, slashIdx);
}

function stripSensitiveAuthUrlParams(parsed: URL): void {
  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    const normalized = key.trim().toLowerCase().replaceAll("-", "_");
    if (SENSITIVE_AUTH_URL_QUERY_PARAMS.has(normalized)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }
  if (parsed.hash.length > 1 && parsed.hash.includes("=")) {
    const hashParams = new URLSearchParams(parsed.hash.slice(1));
    const hashKeysToDelete: string[] = [];
    for (const key of hashParams.keys()) {
      const normalized = key.trim().toLowerCase().replaceAll("-", "_");
      if (SENSITIVE_AUTH_URL_QUERY_PARAMS.has(normalized)) {
        hashKeysToDelete.push(key);
      }
    }
    if (hashKeysToDelete.length > 0) {
      for (const key of hashKeysToDelete) {
        hashParams.delete(key);
      }
      const nextHash = hashParams.toString();
      parsed.hash = nextHash.length > 0 ? `#${nextHash}` : "";
    }
  }
}

export function validateOfficialAuthUrl(rawUrl: string, provider?: string): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return null;
  if (hasControlChars(trimmed) || WHITESPACE_RE.test(trimmed) || trimmed.includes("\\")) return null;
  if (!trimmed.toLowerCase().startsWith("https://")) return null;
  const rawAuthority = extractRawAuthority(trimmed);
  if (rawAuthority.length === 0 || rawAuthority.includes("@") || rawAuthority.includes("%")) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "" || parsed.port !== "") return null;
  const host = parsed.hostname.toLowerCase();
  if (host.length === 0 || host.endsWith(".")) return null;
  const allowedHosts = getAllowedHostSetForProvider(provider);
  if (!allowedHosts.has(host)) return null;
  stripSensitiveAuthUrlParams(parsed);
  return parsed.href;
}

export function scrubAccountAuthOutput(raw: string): string {
  const withoutAnsi = stripAnsiSequences(raw);
  let scrubbed = scrubSecrets(withoutAnsi);
  scrubbed = scrubbed.replace(JWT_RE, "[REDACTED:JWT]");
  scrubbed = scrubbed.replace(ANTHROPIC_OAUTH_RE, "[REDACTED:OAUTH_TOKEN]");
  scrubbed = scrubbed.replace(GOOGLE_OAUTH_ACCESS_RE, "[REDACTED:OAUTH_TOKEN]");
  scrubbed = scrubbed.replace(GOOGLE_OAUTH_REFRESH_RE, "[REDACTED:OAUTH_TOKEN]");
  scrubbed = scrubbed.replace(BEARER_AUTH_RE, "[REDACTED:BEARER_TOKEN]");
  scrubbed = scrubbed.replace(COOKIE_HEADER_RE, "$1: [REDACTED:COOKIE]");
  scrubbed = scrubbed.replace(OAUTH_JSON_SECRET_RE, '"$1":"[REDACTED:OAUTH_SECRET]$3');
  scrubbed = scrubbed.replace(OAUTH_QUOTED_SECRET_RE, "$1$2$3[REDACTED:OAUTH_SECRET]$5");
  scrubbed = scrubbed.replace(OAUTH_QUERY_SECRET_RE, "$1[REDACTED:OAUTH_SECRET]");
  scrubbed = scrubbed.replace(OAUTH_PLAIN_SECRET_RE, "$1$2[REDACTED:OAUTH_SECRET]");
  return scrubbed;
}

export function extractOfficialAuthUrlFromText(text: string, provider?: string): string | null {
  const clean = stripAnsiSequences(text);
  const matches = clean.match(URL_CANDIDATE_RE);
  if (!matches) return null;
  for (const rawMatch of matches) {
    const candidate = rawMatch.replace(URL_TRAILING_PUNCT_RE, "");
    const validated = validateOfficialAuthUrl(candidate, provider);
    if (validated !== null) return validated;
  }
  return null;
}

export function extractDeviceCodeFromText(text: string): string | null {
  const clean = stripAnsiSequences(text);
  const match = DEVICE_CODE_RE.exec(clean);
  return match?.[1] ?? null;
}

function isForbiddenSystemPath(normalizedPath: string): boolean {
  if (FORBIDDEN_EXACT_DIRS.has(normalizedPath)) return true;
  for (const prefix of FORBIDDEN_SYSTEM_PREFIXES) {
    if (normalizedPath === prefix || normalizedPath.startsWith(prefix + "/")) {
      return true;
    }
  }
  return false;
}

function isDarwinSystemAlias(prefix: string): boolean {
  return process.platform === "darwin" && (prefix === "/var" || prefix === "/tmp");
}

function inspectPathComponentsForSymlinks(normalizedPath: string): ProfileDirValidation {
  const parts = normalizedPath.split("/").filter((part) => part.length > 0);
  let current = "";
  let allExisted = true;
  for (const part of parts) {
    current += "/" + part;
    if (isDarwinSystemAlias(current)) continue;
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        allExisted = false;
        break;
      }
      return { ok: false, reason: "Profile directory path could not be inspected safely." };
    }
    if (stat.isSymbolicLink()) {
      return { ok: false, reason: "Profile directory path must not be or traverse a symlink." };
    }
    if (!stat.isDirectory()) {
      return { ok: false, reason: "Profile directory path must point to a directory." };
    }
  }
  return { ok: true, normalizedPath, exists: allExisted };
}

export function validateProfileDirPath(rawProfileDir: string): ProfileDirValidation {
  if (typeof rawProfileDir !== "string") {
    return { ok: false, reason: "No isolated profileDir configured for this account." };
  }
  const trimmed = rawProfileDir.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: "No isolated profileDir configured for this account." };
  }
  if (hasControlChars(trimmed)) {
    return { ok: false, reason: "Profile directory path must not contain control characters." };
  }
  if (!isAbsolute(trimmed)) {
    return { ok: false, reason: "Profile directory path must be an absolute path." };
  }
  const rawSegments = trimmed.split("/");
  if (rawSegments.some((segment) => segment === "..")) {
    return { ok: false, reason: "Profile directory path must not contain parent traversal segments." };
  }
  const normalizedPath = resolve(trimmed);
  if (isForbiddenSystemPath(normalizedPath)) {
    return { ok: false, reason: "Profile directory path must not target a system directory." };
  }
  return inspectPathComponentsForSymlinks(normalizedPath);
}

export function buildIsolatedAccountEnv(
  account: Pick<AccountRecord, "provider">,
  normalizedProfileDir: string,
  baseEnv?: NodeJS.ProcessEnv,
): Record<string, string> {
  const sanitized = stripSensitiveEnv(baseEnv ?? process.env);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(sanitized)) {
    if (STRIPPED_ISOLATION_EXACT_ENV.has(key)) continue;
    if (STRIPPED_ISOLATION_PREFIX_ENV.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  env.NO_COLOR = "1";
  const key = normalizeProviderKey(account.provider);
  if (key === "anthropic") {
    env.CLAUDE_CONFIG_DIR = normalizedProfileDir;
  } else if (key === "openai") {
    env.CODEX_HOME = normalizedProfileDir;
  } else if (key === "google") {
    env.AGY_CONFIG_DIR = normalizedProfileDir;
    env.XDG_CONFIG_HOME = normalizedProfileDir;
  } else {
    env.XDG_CONFIG_HOME = normalizedProfileDir;
  }
  return env;
}

function resolveProviderCliBinary(
  provider: string,
  options?: Pick<InspectAccountAuthOptions, "claudeBinary" | "codexBinary" | "agyBinary" | "openCodeBinary">,
): string | undefined {
  const key = normalizeProviderKey(provider);
  if (key === "anthropic") return options?.claudeBinary ?? findExecutable("claude");
  if (key === "openai") return options?.codexBinary ?? findExecutable("codex");
  if (key === "google") return options?.agyBinary ?? findExecutable("agy");
  return options?.openCodeBinary ?? findExecutable("opencode");
}

function parseJsonStatusObject(stdout: string): Record<string, unknown> | undefined {
  const trimmed = stdout.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function interpretCliStatusOutput(
  provider: ProviderId,
  exitCode: number | null,
  stdout: string,
  stderr: string,
  timedOut: boolean,
): AccountAuthProbeResult {
  const label = provider === "anthropic" ? "Claude" : provider === "openai" ? "Codex" : "Antigravity";
  if (timedOut) {
    return { authState: "unknown", reason: `${label} CLI auth status probe timed out.` };
  }
  const combined = stripAnsiSequences(stdout + "\n" + stderr).trim();
  const parsedJson = parseJsonStatusObject(stripAnsiSequences(stdout));
  if (parsedJson) {
    const loggedIn = parsedJson.loggedIn ?? parsedJson.authenticated;
    if (loggedIn === true && exitCode === 0) {
      return { authState: "ready", reason: `Signed in via official ${label} CLI profile.` };
    }
    if (loggedIn === false) {
      return { authState: "needs_reauth", reason: `${label} CLI profile is signed out and requires re-authentication.` };
    }
  }
  if (CLI_SIGNED_OUT_RE.test(combined)) {
    return { authState: "needs_reauth", reason: `${label} CLI profile is signed out and requires re-authentication.` };
  }
  if (exitCode === 0 && CLI_SIGNED_IN_RE.test(combined)) {
    return { authState: "ready", reason: `Signed in via official ${label} CLI profile.` };
  }
  return { authState: "unknown", reason: `Could not confirm ${label} CLI login status.` };
}

function runReadOnlyCliStatusProbe(
  account: AccountRecord,
  env: Record<string, string>,
  options?: InspectAccountAuthOptions,
): Promise<AccountAuthProbeResult> {
  const descriptor = getProviderAuthDescriptor(account.provider);
  const bin = resolveProviderCliBinary(account.provider, options);
  if (!bin) {
    return Promise.resolve({
      authState: "unknown",
      reason: `${descriptor.cliBinaryName} CLI is not installed on the Mac host.`,
    });
  }
  const timeoutMs = Math.max(500, Math.floor(options?.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS));
  return new Promise<AccountAuthProbeResult>((resolveProbe) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const child = spawn(bin, [...descriptor.cliStatusArgs], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const finish = (result: AccountAuthProbeResult): void => {
      if (settled) return;
      settled = true;
      timeoutSignal.removeEventListener("abort", onTimeout);
      resolveProbe(result);
    };
    const onTimeout = (): void => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(interpretCliStatusOutput(account.provider, null, stdout, stderr, true));
        return;
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish(interpretCliStatusOutput(account.provider, null, stdout, stderr, true));
    };
    timeoutSignal.addEventListener("abort", onTimeout, { once: true });
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (stdout.length < 8192) stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length < 8192) stderr += String(chunk);
    });
    child.once("error", () => {
      finish({ authState: "unknown", reason: `Could not execute ${descriptor.cliBinaryName} CLI auth probe.` });
    });
    child.once("close", (code) => {
      finish(interpretCliStatusOutput(account.provider, code, stdout, stderr, timedOut));
    });
  });
}

export async function inspectAccountAuthStatus(
  account: AccountRecord,
  options?: InspectAccountAuthOptions,
): Promise<AccountAuthProfileStatus> {
  const descriptor = getProviderAuthDescriptor(account.provider);
  const browserProfileUuid = deriveAccountBrowserProfileUuid(account.id);
  const validation = validateProfileDirPath(account.profileDir);
  const lastCheckedAt = options?.now ?? Date.now();
  let profileDirExists = false;
  let authState: AccountAuthState = "unconfigured";
  let authStateReason: string;

  if (!validation.ok) {
    authStateReason = validation.reason;
  } else if (!validation.exists) {
    authStateReason = "Isolated profile directory does not exist yet on the Mac host.";
  } else {
    profileDirExists = true;
    const env = buildIsolatedAccountEnv(account, validation.normalizedPath, options?.baseEnv);
    try {
      const probe = options?.statusProbe
        ? await options.statusProbe(account, env)
        : await runReadOnlyCliStatusProbe(account, env, options);
      authState = probe.authState;
      authStateReason = scrubAccountAuthOutput(probe.reason);
    } catch {
      authState = "unknown";
      authStateReason = "Account auth status probe failed.";
    }
  }

  return {
    accountId: account.id,
    provider: account.provider,
    label: account.label,
    profileDir: account.profileDir,
    profileDirExists,
    browserProfileUuid,
    authState,
    authStateReason,
    supportedMethods: [...SUPPORTED_ACCOUNT_REAUTH_METHODS],
    officialLoginUrl: descriptor.officialLoginUrl,
    allowedAuthHosts: [...descriptor.allowedAuthHosts],
    cliLoginCommand: descriptor.cliLoginCommand,
    activeReauth: options?.activeReauth ?? null,
    lastCheckedAt,
    lastReauthAt: options?.lastReauthAt ?? null,
    storageIsolationNote: descriptor.storageIsolationNote,
  };
}

export function parseAccountReauthMethod(raw: unknown): AccountReauthMethod {
  if (raw === undefined || raw === null || raw === "") return "cli_login";
  if (raw === "in_app_profile" || raw === "system_browser" || raw === "cli_login") {
    return raw;
  }
  throw new AccountAuthError(
    400,
    "INVALID_REAUTH_METHOD",
    `Unsupported re-auth method ${JSON.stringify(raw)}; expected in_app_profile, system_browser, or cli_login.`,
  );
}

function wrapChildProcess(child: ChildProcess): AccountReauthProcessHandle {
  return {
    stdout: child.stdout,
    stderr: child.stderr,
    kill: (signal) => child.kill(signal),
    onExit: (listener) => {
      child.once("close", (code, signal) => listener(code, signal));
    },
    onError: (listener) => {
      child.once("error", listener);
    },
  };
}

function defaultAccountReauthSpawner(input: AccountReauthSpawnInput): AccountReauthProcessHandle {
  const child = spawn(input.command, [...input.args], {
    cwd: input.cwd,
    env: input.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return wrapChildProcess(child);
}

function isTerminalRunStatus(status: AccountReauthRunStatus): boolean {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

function toPublicReauthRun(state: InternalReauthState): AccountReauthRunPublic {
  return {
    runId: state.runId,
    accountId: state.accountId,
    provider: state.provider,
    method: state.method,
    status: state.status,
    cliCommand: state.cliCommand,
    detectedAuthUrl: state.detectedAuthUrl,
    deviceCode: state.deviceCode,
    safeOutputTail: state.safeOutputTail,
    exitCode: state.exitCode,
    error: state.error,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
    finishedAt: state.finishedAt,
  };
}

function sliceTail(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : text.slice(text.length - maxChars);
}

function appendRawOutputBuffer(existing: string, chunk: string, maxChars: number): string {
  const combined = existing + chunk;
  if (combined.length <= maxChars) return combined;
  const sliced = combined.slice(combined.length - maxChars);
  const newlineIdx = sliced.indexOf("\n");
  if (newlineIdx >= 0 && sliced.length - (newlineIdx + 1) >= MAX_SAFE_OUTPUT_TAIL_CHARS) {
    return sliced.slice(newlineIdx + 1);
  }
  return sliced;
}

export class AccountReauthManager {
  private readonly options: AccountReauthManagerOptions;
  private readonly runs = new Map<string, InternalReauthState>();
  private readonly lastReauthAtByAccount = new Map<string, number>();

  constructor(options: AccountReauthManagerOptions = {}) {
    this.options = options;
  }

  async inspectAccount(account: AccountRecord): Promise<AccountAuthProfileStatus> {
    const active = this.runs.get(account.id);
    const lastReauthAt = this.lastReauthAtByAccount.get(account.id) ?? null;
    return inspectAccountAuthStatus(account, {
      ...(this.options.statusProbe !== undefined ? { statusProbe: this.options.statusProbe } : {}),
      ...(this.options.claudeBinary !== undefined ? { claudeBinary: this.options.claudeBinary } : {}),
      ...(this.options.codexBinary !== undefined ? { codexBinary: this.options.codexBinary } : {}),
      ...(this.options.agyBinary !== undefined ? { agyBinary: this.options.agyBinary } : {}),
      ...(this.options.openCodeBinary !== undefined ? { openCodeBinary: this.options.openCodeBinary } : {}),
      ...(this.options.probeTimeoutMs !== undefined ? { probeTimeoutMs: this.options.probeTimeoutMs } : {}),
      ...(this.options.baseEnv !== undefined ? { baseEnv: this.options.baseEnv } : {}),
      activeReauth: active ? toPublicReauthRun(active) : null,
      lastReauthAt,
    });
  }

  async inspectAllAccounts(accounts: readonly AccountRecord[]): Promise<AccountAuthProfileStatus[]> {
    return Promise.all(accounts.map((account) => this.inspectAccount(account)));
  }

  private ensureSafeProfileDir(account: AccountRecord): string {
    const validation = validateProfileDirPath(account.profileDir);
    if (!validation.ok) {
      throw new AccountAuthError(400, "INVALID_PROFILE_DIR", validation.reason);
    }
    if (!validation.exists) {
      mkdirSync(validation.normalizedPath, { recursive: true, mode: 0o700 });
      const verified = validateProfileDirPath(validation.normalizedPath);
      if (!verified.ok || !verified.exists) {
        throw new AccountAuthError(
          400,
          "INVALID_PROFILE_DIR",
          verified.ok ? "Isolated profile directory could not be verified." : verified.reason,
        );
      }
    }
    return validation.normalizedPath;
  }

  private clearRunTimers(state: InternalReauthState): void {
    if (state.cleanupTimeout !== null) {
      state.cleanupTimeout();
      state.cleanupTimeout = null;
    }
  }

  private terminateRunHandle(state: InternalReauthState): void {
    const handle = state.handle;
    if (!handle) return;
    try {
      handle.kill("SIGTERM");
    } catch {
      return;
    }
  }

  private cancelRunState(state: InternalReauthState, now = Date.now()): void {
    this.clearRunTimers(state);
    state.scanWindow = "";
    state.rawOutputBuffer = "";
    if (!isTerminalRunStatus(state.status)) {
      state.status = "cancelled";
      state.updatedAt = now;
      state.finishedAt = now;
    }
    this.terminateRunHandle(state);
  }

  private handleProcessChunk(state: InternalReauthState, rawChunk: Buffer | string): void {
    if (isTerminalRunStatus(state.status)) return;
    const text = String(rawChunk);
    state.scanWindow = sliceTail(state.scanWindow + text, MAX_SCAN_WINDOW_CHARS);
    if (state.detectedAuthUrl === null) {
      const detected = extractOfficialAuthUrlFromText(state.scanWindow, state.provider);
      if (detected !== null) {
        state.detectedAuthUrl = detected;
      }
    }
    if (state.deviceCode === null) {
      const code = extractDeviceCodeFromText(state.scanWindow);
      if (code !== null) {
        state.deviceCode = code;
      }
    }
    if ((state.detectedAuthUrl !== null || state.deviceCode !== null) && state.status === "running") {
      state.status = "awaiting_user";
    }
    state.rawOutputBuffer = appendRawOutputBuffer(state.rawOutputBuffer, text, MAX_RAW_OUTPUT_BUFFER_CHARS);
    state.safeOutputTail = sliceTail(scrubAccountAuthOutput(state.rawOutputBuffer), MAX_SAFE_OUTPUT_TAIL_CHARS);
    state.updatedAt = Date.now();
  }

  private attachCliProcess(state: InternalReauthState, handle: AccountReauthProcessHandle): void {
    state.handle = handle;
    state.status = "running";
    state.updatedAt = Date.now();
    const timeoutMs = Math.max(250, Math.floor(this.options.reauthTimeoutMs ?? DEFAULT_REAUTH_TIMEOUT_MS));
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const onTimeout = (): void => {
      this.clearRunTimers(state);
      if (isTerminalRunStatus(state.status)) return;
      const now = Date.now();
      state.status = "failed";
      state.error = "Official CLI re-authentication timed out.";
      state.scanWindow = "";
      state.rawOutputBuffer = "";
      state.updatedAt = now;
      state.finishedAt = now;
      this.terminateRunHandle(state);
    };
    timeoutSignal.addEventListener("abort", onTimeout, { once: true });
    state.cleanupTimeout = () => {
      timeoutSignal.removeEventListener("abort", onTimeout);
    };

    handle.stdout?.on("data", (chunk: Buffer | string) => this.handleProcessChunk(state, chunk));
    handle.stderr?.on("data", (chunk: Buffer | string) => this.handleProcessChunk(state, chunk));
    handle.onError((error) => {
      if (isTerminalRunStatus(state.status)) return;
      const now = Date.now();
      this.clearRunTimers(state);
      state.handle = null;
      state.scanWindow = "";
      state.rawOutputBuffer = "";
      state.status = "failed";
      state.error = scrubAccountAuthOutput(error.message || "Failed to spawn official CLI login process.");
      state.updatedAt = now;
      state.finishedAt = now;
    });
    handle.onExit((code) => {
      this.clearRunTimers(state);
      state.handle = null;
      state.scanWindow = "";
      state.rawOutputBuffer = "";
      if (isTerminalRunStatus(state.status)) return;
      const now = Date.now();
      state.exitCode = code;
      state.updatedAt = now;
      state.finishedAt = now;
      if (code === 0) {
        state.status = "succeeded";
        this.lastReauthAtByAccount.set(state.accountId, now);
      } else {
        state.status = "failed";
        state.error = "Official CLI login exited with a non-zero status.";
      }
    });
  }

  async startReauth(
    account: AccountRecord,
    method: AccountReauthMethod = "cli_login",
  ): Promise<{ readonly run: AccountReauthRunPublic; readonly profile: AccountAuthProfileStatus }> {
    const normalizedProfileDir = this.ensureSafeProfileDir(account);
    const descriptor = getProviderAuthDescriptor(account.provider);
    const existing = this.runs.get(account.id);
    if (existing && !isTerminalRunStatus(existing.status)) {
      this.cancelRunState(existing);
    }

    const now = Date.now();
    const state: InternalReauthState = {
      runId: "reauth-" + randomUUID(),
      accountId: account.id,
      provider: account.provider,
      method,
      status: method === "cli_login" ? "starting" : "awaiting_user",
      cliCommand: descriptor.cliLoginCommand,
      detectedAuthUrl:
        method === "cli_login" ? null : validateOfficialAuthUrl(descriptor.officialLoginUrl, account.provider),
      deviceCode: null,
      safeOutputTail: "",
      rawOutputBuffer: "",
      scanWindow: "",
      exitCode: null,
      error: null,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      handle: null,
      cleanupTimeout: null,
    };

    if (method === "cli_login") {
      const command = this.options.spawner
        ? (resolveProviderCliBinary(account.provider, this.options) ?? descriptor.cliBinaryName)
        : resolveProviderCliBinary(account.provider, this.options);
      if (!command) {
        throw new AccountAuthError(
          503,
          "CLI_NOT_INSTALLED",
          `${descriptor.cliBinaryName} CLI is not installed on the Mac host.`,
        );
      }
      const env = buildIsolatedAccountEnv(account, normalizedProfileDir, this.options.baseEnv);
      const spawner = this.options.spawner ?? defaultAccountReauthSpawner;
      const handle = spawner({
        command,
        args: descriptor.cliLoginArgs,
        env,
        cwd: normalizedProfileDir,
        account,
      });
      this.runs.set(account.id, state);
      this.attachCliProcess(state, handle);
    } else {
      this.runs.set(account.id, state);
    }

    const profile = await this.inspectAccount(account);
    return { run: toPublicReauthRun(state), profile };
  }

  async getReauthStatus(
    account: AccountRecord,
  ): Promise<{ readonly run: AccountReauthRunPublic | null; readonly profile: AccountAuthProfileStatus }> {
    const existing = this.runs.get(account.id);
    const profile = await this.inspectAccount(account);
    return {
      run: existing ? toPublicReauthRun(existing) : null,
      profile,
    };
  }

  async cancelReauth(
    account: AccountRecord,
  ): Promise<{ readonly run: AccountReauthRunPublic | null; readonly profile: AccountAuthProfileStatus }> {
    const existing = this.runs.get(account.id);
    if (existing && !isTerminalRunStatus(existing.status)) {
      this.cancelRunState(existing);
    }
    const profile = await this.inspectAccount(account);
    return {
      run: existing ? toPublicReauthRun(existing) : null,
      profile,
    };
  }

  async verifyAccountAuth(account: AccountRecord): Promise<{ readonly profile: AccountAuthProfileStatus }> {
    let profile = await this.inspectAccount(account);
    if (profile.authState === "ready") {
      const now = Date.now();
      this.lastReauthAtByAccount.set(account.id, now);
      const existing = this.runs.get(account.id);
      if (existing && !isTerminalRunStatus(existing.status) && existing.method !== "cli_login") {
        existing.status = "succeeded";
        existing.scanWindow = "";
        existing.rawOutputBuffer = "";
        existing.updatedAt = now;
        existing.finishedAt = now;
      }
      if (this.options.onAccountVerifiedReady) {
        await this.options.onAccountVerifiedReady(account.id, now);
      }
      profile = await this.inspectAccount(account);
    }
    return { profile };
  }

  shutdown(): void {
    const now = Date.now();
    for (const state of this.runs.values()) {
      this.cancelRunState(state, now);
      state.handle = null;
    }
  }
}
