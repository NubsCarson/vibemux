// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { networkInterfaces } from "node:os";
import { renderSVG, renderUnicodeCompact } from "uqr";
import type { PairingNetworkInfo } from "./types.vibe";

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

export function detectPairingNetwork(port: number, overrideBaseUrl?: string): PairingNetworkInfo {
  const loopbackUrl = `http://127.0.0.1:${String(port)}`;
  let tailscaleIp: string | undefined;
  let tailscaleIpv6: string | undefined;
  let lanIp: string | undefined;
  let fallbackLanIp: string | undefined;

  const interfaces = networkInterfaces();
  for (const [ifaceName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    const isTsName = /^tailscale|^ts\d/i.test(ifaceName);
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
    };
  }

  if (tailscaleIp) {
    return {
      preferredKind: "tailscale",
      baseUrl: `http://${tailscaleIp}:${String(port)}`,
      tailscaleIp,
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(resolvedLan ? { lanIp: resolvedLan } : {}),
      loopbackUrl,
    };
  }
  if (resolvedLan) {
    return {
      preferredKind: "lan",
      baseUrl: `http://${resolvedLan}:${String(port)}`,
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      lanIp: resolvedLan,
      loopbackUrl,
    };
  }
  return {
    preferredKind: "loopback",
    baseUrl: loopbackUrl,
    ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
    loopbackUrl,
  };
}

/** @throws {never} */
export function buildPairingFragmentUrl(baseUrl: string, code: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const payload = Buffer.from(JSON.stringify({ url: cleanBase, code }), "utf8").toString("base64url");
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
