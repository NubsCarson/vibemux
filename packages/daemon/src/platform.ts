// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { hostname, platform } from "node:os";
import { join, resolve } from "node:path";
import { assertRealpathContained } from "./worktrees.ts";

/** @throws {never} */
export function randomHex(byteCount: number): string {
  return randomBytes(byteCount).toString("hex");
}

/** @throws {never} */
export function randomBase64Url(byteCount: number): string {
  return randomBytes(byteCount).toString("base64url");
}

/** @throws {never} */
export function currentPid(): number {
  return process.pid;
}

/** @throws {never} */
export function hostName(): string {
  return hostname() || "Local Host";
}

/** @throws {never} */
export function hostPlatform(): NodeJS.Platform {
  return platform();
}

/** @throws {never} */
export function resolveAbsolutePath(rawPath: string): string {
  return resolve(rawPath);
}

/** @throws {never} */
export function joinPaths(...parts: readonly string[]): string {
  return join(...parts);
}

/** @throws {never} */
export function pathExists(targetPath: string): boolean {
  return existsSync(targetPath);
}

export function canonicalRealpath(targetPath: string): string {
  return realpathSync(targetPath);
}

export function ensureSecureDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  chmodSync(dirPath, 0o700);
}

export function writeSecureJsonFile(filePath: string, allowedDir: string, payload: unknown): string {
  const safePath = assertRealpathContained(filePath, [allowedDir]);
  writeFileSync(safePath, JSON.stringify(payload, null, 2), { mode: 0o600 });
  chmodSync(safePath, 0o600);
  return safePath;
}

function parseIpv4Octets(ip: string): readonly [number, number, number, number] | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : -1));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
}

function isBlockedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b] = octets;
  if (a === 127) return false;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function extractMappedIpv4(lower: string): string | undefined {
  if (!lower.startsWith("::ffff:")) return undefined;
  const rest = lower.slice("::ffff:".length);
  if (rest.includes(".")) return rest;
  const hexParts = rest.split(":");
  if (hexParts.length !== 2) return undefined;
  const hi = Number.parseInt(hexParts[0] ?? "", 16);
  const lo = Number.parseInt(hexParts[1] ?? "", 16);
  if (!Number.isInteger(hi) || !Number.isInteger(lo) || hi < 0 || hi > 0xffff || lo < 0 || lo > 0xffff) {
    return undefined;
  }
  return `${String((hi >> 8) & 0xff)}.${String(hi & 0xff)}.${String((lo >> 8) & 0xff)}.${String(lo & 0xff)}`;
}

function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const ip = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  const version = isIP(ip);
  if (version === 4) return isBlockedIpv4(ip);
  if (version === 6) {
    if (ip === "::1" || ip === "0:0:0:0:0:0:0:1") return false;
    const mapped = extractMappedIpv4(ip);
    if (mapped !== undefined) return isBlockedIpv4(mapped);
    if (ip === "::" || ip === "0:0:0:0:0:0:0:0") return true;
    const firstHextet = Number.parseInt(ip.split(":")[0] || "0", 16);
    if ((firstHextet & 0xffc0) === 0xfe80) return true;
    if ((firstHextet & 0xfe00) === 0xfc00) return true;
    if ((firstHextet & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

export class InvalidMcpUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidMcpUrlError";
  }
}

export function validateMcpHttpUrlSync(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InvalidMcpUrlError("Invalid MCP HTTP URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new InvalidMcpUrlError(`Unsupported MCP URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new InvalidMcpUrlError("MCP HTTP URL must not embed credentials");
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (bareHost.length === 0) {
    throw new InvalidMcpUrlError("MCP HTTP URL requires a valid hostname");
  }
  if (bareHost === "localhost") {
    return parsed;
  }
  if (isIP(bareHost) !== 0) {
    if (isBlockedIpAddress(bareHost)) {
      throw new InvalidMcpUrlError(`Blocked MCP HTTP target address: ${bareHost}`);
    }
    return parsed;
  }
  if (bareHost.endsWith(".internal") || bareHost === "metadata.google.internal") {
    throw new InvalidMcpUrlError(`Blocked internal MCP hostname: ${bareHost}`);
  }
  return parsed;
}

export async function probeHttpMcpHealthSafe(rawUrl: string): Promise<"attached" | "configured"> {
  const parsed = validateMcpHttpUrlSync(rawUrl);
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (bareHost !== "localhost" && isIP(bareHost) === 0) {
    let resolved: readonly { readonly address: string }[];
    try {
      resolved = await lookup(bareHost, { all: true });
    } catch {
      return "configured";
    }
    if (resolved.length === 0) return "configured";
    for (const entry of resolved) {
      if (isBlockedIpAddress(entry.address)) {
        throw new InvalidMcpUrlError(`MCP hostname "${bareHost}" resolved to blocked address ${entry.address}`);
      }
    }
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\/mcp$/, "");
  const healthUrl = `${parsed.origin}${cleanPath}/health`;
  try {
    const res = await fetch(healthUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return "configured";
    }
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("application/json")) {
      const body: unknown = await res.json().catch(() => undefined);
      if (typeof body === "object" && body !== null && !Array.isArray(body)) {
        const record = body as Record<string, unknown>;
        if (record.ok === false) return "configured";
      }
    } else {
      await res.body?.cancel().catch(() => undefined);
    }
    return "attached";
  } catch {
    return "configured";
  }
}
