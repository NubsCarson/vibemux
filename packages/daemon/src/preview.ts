// spec/core/session.md, "Projects own one canonical root session and zero or more child sessions"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { scrubSecrets } from "@vibemux/core";

export const MAX_PREVIEW_URLS = 8;
export const PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000;
export const PREVIEW_COOKIE_NAME = "vibemux_preview";
export const BLOCKED_PREVIEW_PORTS: ReadonlySet<number> = new Set([4180, 4290, 4291, 4292, 4390]);

const MAX_PREVIEW_TOKENS = 256;
const MIN_PREVIEW_PORT = 1024;
const MAX_PREVIEW_PORT = 65535;
const RAW_HTTP_URL_RE = /\bhttps?:\/\/[^\s"'<>`)\]}]+/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)]+$/;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

function stripAnsiEscapes(input: string): string {
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input.charCodeAt(i);
    if (ch === 0x1b) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : -1;
      if (next === 0x5d || next === 0x50 || next === 0x58 || next === 0x5e || next === 0x5f) {
        i += 2;
        while (i < input.length) {
          const cur = input.charCodeAt(i);
          if (cur === 0x07) {
            i += 1;
            break;
          }
          if (cur === 0x1b && i + 1 < input.length && input.charCodeAt(i + 1) === 0x5c) {
            i += 2;
            break;
          }
          i += 1;
        }
        continue;
      }
      if (next === 0x5b) {
        i += 2;
        while (i < input.length) {
          const cur = input.charCodeAt(i);
          i += 1;
          if (cur >= 0x40 && cur <= 0x7e) {
            break;
          }
        }
        continue;
      }
      i += next === -1 ? 1 : 2;
      continue;
    }
    if ((ch < 0x20 && ch !== 0x09 && ch !== 0x0a && ch !== 0x0d) || ch === 0x7f) {
      i += 1;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}

export interface PreviewUrlEntry {
  readonly url: string;
  readonly label: string;
  readonly isLoopback: boolean;
  readonly proxyPath?: string;
}

export interface PreviewSessionToken {
  readonly token: string;
  readonly expiresAt: number;
}

export interface ExtractPreviewUrlsOptions {
  readonly maxUrls?: number;
  readonly blockedPorts?: ReadonlySet<number>;
}

export function isLoopbackPreviewHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase());
}

export function isAllowedPreviewPort(port: number, extraBlocked?: ReadonlySet<number>): boolean {
  if (!Number.isInteger(port) || port < MIN_PREVIEW_PORT || port > MAX_PREVIEW_PORT) {
    return false;
  }
  if (BLOCKED_PREVIEW_PORTS.has(port)) {
    return false;
  }
  if (extraBlocked && extraBlocked.has(port)) {
    return false;
  }
  return true;
}

function buildPreviewLabel(parsed: URL): string {
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  const combined = `${parsed.host}${path}`;
  return combined.length <= 48 ? combined : `${combined.slice(0, 45)}...`;
}

function buildProxyPath(parsed: URL, blockedPorts?: ReadonlySet<number>): string | undefined {
  if (parsed.protocol !== "http:") return undefined;
  const rawPort = parsed.port.trim();
  if (!/^\d+$/.test(rawPort)) return undefined;
  const portNum = Number.parseInt(rawPort, 10);
  if (!isAllowedPreviewPort(portNum, blockedPorts)) return undefined;
  const pathname = parsed.pathname.startsWith("/") ? parsed.pathname : "/";
  return `/preview/${String(portNum)}${pathname}`;
}

export function extractPreviewUrls(text: string, options?: ExtractPreviewUrlsOptions): PreviewUrlEntry[] {
  const maxUrls =
    typeof options?.maxUrls === "number" && Number.isFinite(options.maxUrls)
      ? Math.max(1, Math.min(32, Math.floor(options.maxUrls)))
      : MAX_PREVIEW_URLS;

  const cleaned = scrubSecrets(stripAnsiEscapes(text));
  const matches = cleaned.match(RAW_HTTP_URL_RE);
  if (!matches || matches.length === 0) return [];

  const seen = new Set<string>();
  const out: PreviewUrlEntry[] = [];

  for (let i = matches.length - 1; i >= 0 && out.length < maxUrls; i -= 1) {
    const rawCandidate = (matches[i] ?? "").replace(TRAILING_PUNCT_RE, "");
    if (rawCandidate.length === 0) continue;

    let parsed: URL;
    try {
      parsed = new URL(rawCandidate);
    } catch {
      continue;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    if (parsed.username.length > 0 || parsed.password.length > 0) continue;
    if (parsed.hostname.length === 0) continue;

    if (parsed.hostname === "0.0.0.0") {
      parsed.hostname = "localhost";
    }

    const normalizedUrl = parsed.toString();
    if (seen.has(normalizedUrl)) continue;
    seen.add(normalizedUrl);

    const isLoopback = isLoopbackPreviewHost(parsed.hostname);
    const proxyPath = isLoopback ? buildProxyPath(parsed, options?.blockedPorts) : undefined;
    out.push({
      url: normalizedUrl,
      label: buildPreviewLabel(parsed),
      isLoopback,
      ...(proxyPath !== undefined ? { proxyPath } : {}),
    });
  }

  return out;
}

function hashPreviewToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function parsePreviewCookie(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader || cookieHeader.trim().length === 0) return undefined;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    if (name !== PREVIEW_COOKIE_NAME) continue;
    const value = pair.slice(idx + 1).trim();
    if (value.length > 0 && value.length <= 256 && /^[A-Za-z0-9_-]+$/.test(value)) {
      return value;
    }
  }
  return undefined;
}

export function buildPreviewSetCookieHeader(token: string): string {
  const maxAgeSeconds = Math.floor(PREVIEW_TOKEN_TTL_MS / 1000);
  return `${PREVIEW_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/preview; Max-Age=${String(maxAgeSeconds)}`;
}

export class PreviewSessionRegistry {
  private readonly tokens = new Map<string, { readonly hash: Buffer; readonly expiresAt: number }>();

  private prune(now: number): void {
    for (const [key, entry] of this.tokens) {
      if (entry.expiresAt <= now) {
        this.tokens.delete(key);
      }
    }
  }

  issue(now = Date.now()): PreviewSessionToken {
    this.prune(now);
    while (this.tokens.size >= MAX_PREVIEW_TOKENS) {
      const oldestKey = this.tokens.keys().next().value;
      if (oldestKey === undefined) break;
      this.tokens.delete(oldestKey);
    }
    const token = randomBytes(24).toString("base64url");
    const expiresAt = now + PREVIEW_TOKEN_TTL_MS;
    const hash = hashPreviewToken(token);
    this.tokens.set(hash.toString("hex"), { hash, expiresAt });
    return { token, expiresAt };
  }

  verify(candidate: string | undefined, now = Date.now()): boolean {
    if (!candidate || candidate.length < 16 || candidate.length > 256) return false;
    this.prune(now);
    const candidateHash = hashPreviewToken(candidate);
    let matched = false;
    for (const entry of this.tokens.values()) {
      if (entry.expiresAt > now && entry.hash.length === candidateHash.length && timingSafeEqual(entry.hash, candidateHash)) {
        matched = true;
      }
    }
    return matched;
  }
}
