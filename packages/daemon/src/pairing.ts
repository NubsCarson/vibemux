// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { networkInterfaces } from "node:os";
import { renderSVG, renderUnicodeCompact } from "uqr";
import { normalizeTlsFingerprintSha256 } from "./hostTls.ts";
import type { PairingNetworkInfo } from "./types.vibe";

const TAILSCALE_IFACE_RE = /^tailscale|^ts\d/i;
const PAIRING_CODE_INVALID_CHARS_RE = /[\s\r\n\0]/;
const TRAILING_SLASHES_RE = /\/+$/;

function isTailscaleIpv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4) return false;
  const first = Number(parts[0]);
  const second = Number(parts[1]);
  return first === 100 && second >= 64 && second <= 127;
}

function isTailscaleIpv6(address: string): boolean {
  return address.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

function isPrivateLanIpv4(address: string): boolean {
  if (address.startsWith("192.168.") || address.startsWith("10.")) return true;
  if (address.startsWith("172.")) {
    const second = Number(address.split(".")[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

export function validatePairingBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid pairing base URL: ${JSON.stringify(rawUrl)}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Pairing base URL must use http: or https: protocol (got ${parsed.protocol})`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new Error("Pairing base URL must not embed credentials");
  }
  return parsed.origin;
}

export function detectPairingNetwork(
  port: number,
  overrideBaseUrl?: string,
  options?: { readonly tls?: boolean; readonly tlsFingerprintSha256?: string },
): PairingNetworkInfo {
  const tlsEnabled = options?.tls === true;
  const scheme = tlsEnabled ? "https" : "http";
  const loopbackUrl = `${scheme}://127.0.0.1:${String(port)}`;
  let tailscaleIp: string | undefined;
  let tailscaleIpv6: string | undefined;
  let lanIp: string | undefined;
  let fallbackLanIp: string | undefined;

  const interfaces = networkInterfaces();
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    const isTsName = TAILSCALE_IFACE_RE.test(ifaceName);
    for (const entry of entries) {
      if (entry.internal) continue;
      if (entry.family === "IPv4") {
        if (isTailscaleIpv4(entry.address) || (isTsName && !tailscaleIp)) {
          tailscaleIp = tailscaleIp ?? entry.address;
        } else if (isPrivateLanIpv4(entry.address)) {
          lanIp = lanIp ?? entry.address;
        } else {
          fallbackLanIp = fallbackLanIp ?? entry.address;
        }
      } else if (entry.family === "IPv6" && isTailscaleIpv6(entry.address)) {
        tailscaleIpv6 = tailscaleIpv6 ?? entry.address;
      }
    }
  }

  const tlsMeta = {
    ...(tlsEnabled ? { tls: true } : {}),
    ...(options?.tlsFingerprintSha256 ? { tlsFingerprintSha256: options.tlsFingerprintSha256 } : {}),
  };

  const resolvedLan = lanIp ?? fallbackLanIp;
  if (overrideBaseUrl && overrideBaseUrl.trim().length > 0) {
    const cleanOverride = validatePairingBaseUrl(overrideBaseUrl);
    return {
      preferredKind: tailscaleIp ? "tailscale" : resolvedLan ? "lan" : "loopback",
      baseUrl: cleanOverride,
      ...(tailscaleIp ? { tailscaleIp } : {}),
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(resolvedLan ? { lanIp: resolvedLan } : {}),
      loopbackUrl,
      ...tlsMeta,
    };
  }

  if (tailscaleIp) {
    return {
      preferredKind: "tailscale",
      baseUrl: `${scheme}://${tailscaleIp}:${String(port)}`,
      tailscaleIp,
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(resolvedLan ? { lanIp: resolvedLan } : {}),
      loopbackUrl,
      ...tlsMeta,
    };
  }
  if (resolvedLan) {
    return {
      preferredKind: "lan",
      baseUrl: `${scheme}://${resolvedLan}:${String(port)}`,
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      lanIp: resolvedLan,
      loopbackUrl,
      ...tlsMeta,
    };
  }
  return {
    preferredKind: "loopback",
    baseUrl: loopbackUrl,
    ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
    loopbackUrl,
    ...tlsMeta,
  };
}

export class InvalidPairingUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPairingUrlError";
  }
}

export interface ParsedPairingUrl {
  readonly baseUrl: string;
  readonly code: string;
  readonly tlsFingerprintSha256?: string;
}

function decodePairPayload(encoded: string): {
  readonly url?: string;
  readonly code?: string;
  readonly tlsFingerprintSha256?: string;
} {
  const trimmed = encoded.trim();
  if (trimmed.length === 0 || trimmed.length > 4096) {
    throw new InvalidPairingUrlError("Pairing payload is empty or too large");
  }
  let rawJson: string;
  try {
    rawJson = Buffer.from(trimmed, "base64url").toString("utf8");
  } catch {
    throw new InvalidPairingUrlError("Malformed base64url pairing payload");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson) as unknown;
  } catch {
    throw new InvalidPairingUrlError("Malformed JSON in pairing payload");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new InvalidPairingUrlError("Pairing payload must decode to a JSON object");
  }
  const record = parsed as Record<string, unknown>;
  let tlsFingerprintSha256: string | undefined;
  if (record.tlsFingerprintSha256 !== undefined && record.tlsFingerprintSha256 !== null) {
    if (typeof record.tlsFingerprintSha256 !== "string") {
      throw new InvalidPairingUrlError("Invalid tlsFingerprintSha256 in pairing payload");
    }
    const normalized = normalizeTlsFingerprintSha256(record.tlsFingerprintSha256);
    if (!normalized) {
      throw new InvalidPairingUrlError("tlsFingerprintSha256 must be a 64-character hex SHA-256 digest");
    }
    tlsFingerprintSha256 = normalized;
  }
  return {
    ...(typeof record.url === "string" ? { url: record.url } : {}),
    ...(typeof record.code === "string" ? { code: record.code } : {}),
    ...(tlsFingerprintSha256 !== undefined ? { tlsFingerprintSha256 } : {}),
  };
}

function validatePairingCodeValue(rawCode: string | undefined): string {
  const code = rawCode?.trim() ?? "";
  if (code.length === 0 || code.length > 256 || PAIRING_CODE_INVALID_CHARS_RE.test(code)) {
    throw new InvalidPairingUrlError("Pairing URL is missing a valid pairing code");
  }
  return code;
}

export function parsePairingUrl(rawUrl: string): ParsedPairingUrl {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new InvalidPairingUrlError("Pairing URL is required");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new InvalidPairingUrlError("Invalid pairing URL format");
  }
  const isHttp = parsed.protocol === "http:" || parsed.protocol === "https:";
  const isDeepLink = parsed.protocol === "vibemux:";
  if (!isHttp && !isDeepLink) {
    throw new InvalidPairingUrlError(`Unsupported pairing URL protocol: ${parsed.protocol}`);
  }
  if (isHttp && (parsed.username.length > 0 || parsed.password.length > 0)) {
    throw new InvalidPairingUrlError("Pairing URL must not embed credentials");
  }

  const hashBody = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
  const hashParams = new URLSearchParams(hashBody);
  const encodedPair = hashParams.get("pair") ?? parsed.searchParams.get("pair");

  let candidateUrl: string | undefined;
  let candidateCode: string | undefined;
  let candidateFingerprint: string | undefined;

  if (encodedPair !== null && encodedPair.trim().length > 0) {
    const payload = decodePairPayload(encodedPair);
    candidateUrl = payload.url ?? (isHttp ? parsed.origin : undefined);
    candidateCode = payload.code;
    candidateFingerprint = payload.tlsFingerprintSha256;
  } else {
    candidateUrl = parsed.searchParams.get("url") ?? (isHttp ? parsed.origin : undefined);
    candidateCode = parsed.searchParams.get("code") ?? undefined;
    const rawQueryFp = parsed.searchParams.get("tlsFingerprintSha256") ?? parsed.searchParams.get("fp");
    if (rawQueryFp !== null && rawQueryFp.trim().length > 0) {
      const normalized = normalizeTlsFingerprintSha256(rawQueryFp);
      if (!normalized) {
        throw new InvalidPairingUrlError("tlsFingerprintSha256 query parameter must be a 64-character hex SHA-256 digest");
      }
      candidateFingerprint = normalized;
    }
  }

  if (!candidateUrl || candidateUrl.trim().length === 0) {
    throw new InvalidPairingUrlError("Pairing URL is missing peer base URL");
  }
  let baseUrl: string;
  try {
    baseUrl = validatePairingBaseUrl(candidateUrl);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new InvalidPairingUrlError(detail);
  }
  const code = validatePairingCodeValue(candidateCode);
  return {
    baseUrl,
    code,
    ...(candidateFingerprint !== undefined ? { tlsFingerprintSha256: candidateFingerprint } : {}),
  };
}

/** @throws {never} */
export function buildPairingFragmentUrl(baseUrl: string, code: string, tlsFingerprintSha256?: string): string {
  const cleanBase = baseUrl.replace(TRAILING_SLASHES_RE, "");
  const normalizedFp = normalizeTlsFingerprintSha256(tlsFingerprintSha256);
  const rawPayload = normalizedFp
    ? { url: cleanBase, code, tlsFingerprintSha256: normalizedFp }
    : { url: cleanBase, code };
  const payload = Buffer.from(JSON.stringify(rawPayload), "utf8").toString("base64url");
  return `${cleanBase}/#pair=${payload}`;
}

/** @throws {never} */
export function renderPairingQr(fragmentUrl: string): { readonly qrSvg: string; readonly qrAscii: string } {
  return {
    qrSvg: renderSVG(fragmentUrl),
    qrAscii: renderUnicodeCompact(fragmentUrl),
  };
}

export class IpRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxAttempts = 10, windowMs = 60_000, maxEntries = 4096) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.maxEntries = Math.max(64, maxEntries);
  }

  private sweep(cutoff: number): void {
    for (const [ip, timestamps] of this.hits) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.hits.delete(ip);
      } else if (fresh.length !== timestamps.length) {
        this.hits.set(ip, fresh);
      }
    }
  }

  /** @throws {never} */
  consume(ip: string, now = Date.now()): boolean {
    const key = ip || "unknown";
    const cutoff = now - this.windowMs;
    if (!this.hits.has(key) && this.hits.size >= this.maxEntries) {
      this.sweep(cutoff);
      while (this.hits.size >= this.maxEntries) {
        const oldest = this.hits.keys().next().value;
        if (oldest === undefined) break;
        this.hits.delete(oldest);
      }
    }
    const recent = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxAttempts) {
      this.hits.delete(key);
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.delete(key);
    this.hits.set(key, recent);
    return true;
  }
}
