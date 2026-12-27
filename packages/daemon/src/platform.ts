// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir, hostname, networkInterfaces, platform } from "node:os";
import { basename, join, resolve } from "node:path";
import { validatePairingBaseUrl } from "./pairing.ts";
import type { PairingLanPosture, PairingLanPostureMode, PairingNetworkInfo } from "./types.vibe";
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

export interface PairingInterfaceEntry {
  readonly address: string;
  readonly family: string | number;
  readonly internal: boolean;
}

export type PairingInterfaceMap = Readonly<Record<string, readonly PairingInterfaceEntry[] | undefined>>;

export interface ResolvePairingNetworkOptions {
  readonly port: number;
  readonly overrideBaseUrl?: string;
  readonly interfaces?: PairingInterfaceMap;
  readonly tailscaleDnsName?: string;
  readonly tls?: boolean;
  readonly tlsFingerprintSha256?: string;
}

const PRIMARY_LAN_INTERFACE_RE = /^(?:en0|eth0|wlan0|wi-fi|ethernet)$/i;
const VIRTUAL_INTERFACE_RE =
  /^(?:utun|tun|tap|ppp|docker|br-|bridge|virbr|veth|vmnet|vboxnet|tailscale|ts\d|zt|wg|anpi|ap\d|awdl|llw|ipsec)/i;
const VPN_TUNNEL_INTERFACE_RE = /^(?:utun\d*|tun\d*|wg\d*|ppp\d*|ipsec\d*)$/i;
const TAILSCALE_INTERFACE_RE = /^(?:tailscale|ts\d)/i;
const VALID_DNS_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function isTailscaleCgnatOctets(octets: readonly [number, number, number, number]): boolean {
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

function isPrivateRfc1918Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function isUnroutableOrLinkLocalOctets(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
}

function sanitizeMagicDnsName(raw: string | undefined): string | undefined {
  const cleaned = raw?.trim().replace(/\.+$/, "").toLowerCase();
  if (!cleaned || !VALID_DNS_HOSTNAME_RE.test(cleaned)) return undefined;
  return cleaned;
}

function probeTailscaleMagicDnsName(): string | undefined {
  const candidates =
    platform() === "darwin"
      ? ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]
      : ["tailscale"];
  for (const bin of candidates) {
    if (bin.startsWith("/") && !existsSync(bin)) continue;
    try {
      const stdout = execFileSync(bin, ["status", "--json"], {
        encoding: "utf8",
        timeout: 500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const parsed: unknown = JSON.parse(stdout);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
      const root = parsed as Record<string, unknown>;
      if (root.BackendState !== "Running") return undefined;
      const tailnet =
        typeof root.CurrentTailnet === "object" && root.CurrentTailnet !== null && !Array.isArray(root.CurrentTailnet)
          ? (root.CurrentTailnet as Record<string, unknown>)
          : undefined;
      if (tailnet?.MagicDNSEnabled !== true) return undefined;
      const self =
        typeof root.Self === "object" && root.Self !== null && !Array.isArray(root.Self)
          ? (root.Self as Record<string, unknown>)
          : undefined;
      const dnsName = typeof self?.DNSName === "string" ? sanitizeMagicDnsName(self.DNSName) : undefined;
      if (dnsName) return dnsName;
    } catch {
      continue;
    }
  }
  return undefined;
}

function isNonLinkLocalRoutableIpv6(rawAddress: string): boolean {
  const lower = rawAddress.trim().toLowerCase().split("%")[0] ?? "";
  if (lower.length === 0 || lower === "::1" || lower === "::" || lower.startsWith("fe80:")) return false;
  return !lower.startsWith("fd7a:115c:a1e0:");
}

function buildPairingLanPosture(input: {
  readonly directLanIp?: string;
  readonly lanIp?: string;
  readonly tailscaleHost?: string;
  readonly vpnTunnelInterfaces: readonly string[];
  readonly tlsEnabled: boolean;
}): PairingLanPosture {
  const vpnActive = input.vpnTunnelInterfaces.length > 0;
  const resolvedLanIp = input.directLanIp ?? input.lanIp ?? null;
  const directLanReachableHint = input.directLanIp !== undefined;
  let mode: PairingLanPostureMode;
  let summary: string;
  if (input.tailscaleHost) {
    mode = "tailscale";
    summary = input.tlsEnabled ? "TLS Cert-Pinned (Tailscale)" : "Tailscale Tailnet";
  } else if (input.tlsEnabled && resolvedLanIp !== null) {
    mode = vpnActive ? "tls_lan_with_vpn" : "tls_lan_direct";
    summary = vpnActive ? "TLS Cert-Pinned (Mullvad-Friendly LAN)" : "TLS Cert-Pinned (Direct LAN)";
  } else if (resolvedLanIp !== null) {
    mode = "http_lan";
    summary = vpnActive ? "Direct LAN over HTTP (VPN active; enable TLS for encrypted LAN)" : "Direct LAN (HTTP)";
  } else {
    mode = "loopback_only";
    summary = input.tlsEnabled ? "TLS Cert-Pinned (Loopback)" : "Loopback Only";
  }
  return {
    lanIp: resolvedLanIp,
    vpnTunnelInterfaces: [...input.vpnTunnelInterfaces],
    vpnActive,
    directLanReachableHint,
    tlsEnabled: input.tlsEnabled,
    mode,
    summary,
  };
}

export function resolveSmartPairingNetwork(options: ResolvePairingNetworkOptions): PairingNetworkInfo {
  const tlsEnabled = options.tls === true;
  const scheme = tlsEnabled ? "https" : "http";
  const loopbackUrl = `${scheme}://127.0.0.1:${String(options.port)}`;
  let tailscaleIp: string | undefined;
  let tailscaleIpv6: string | undefined;
  const lanCandidates: { readonly address: string; readonly priority: number; readonly directLan: boolean }[] = [];
  const vpnTunnelSet = new Set<string>();

  const ifaceMap: PairingInterfaceMap = options.interfaces ?? networkInterfaces();
  for (const [ifaceName, entries] of Object.entries(ifaceMap)) {
    if (!entries) continue;
    const isTsName = TAILSCALE_INTERFACE_RE.test(ifaceName);
    const isVpnName = !isTsName && VPN_TUNNEL_INTERFACE_RE.test(ifaceName);
    let ifaceHasTailscaleAddr = isTsName;
    let ifaceHasNonTsRoutableAddr = false;
    for (const entry of entries) {
      if (entry.internal) continue;
      const isV4 = entry.family === "IPv4" || entry.family === 4;
      const isV6 = entry.family === "IPv6" || entry.family === 6;
      if (isV4) {
        const octets = parseIpv4Octets(entry.address);
        if (!octets || isUnroutableOrLinkLocalOctets(octets)) continue;
        if (isTailscaleCgnatOctets(octets) || (isTsName && !tailscaleIp)) {
          tailscaleIp = tailscaleIp ?? entry.address;
          ifaceHasTailscaleAddr = true;
        } else if (isPrivateRfc1918Octets(octets)) {
          const isVirtual = VIRTUAL_INTERFACE_RE.test(ifaceName);
          const priority = PRIMARY_LAN_INTERFACE_RE.test(ifaceName) ? 0 : isVirtual ? 2 : 1;
          lanCandidates.push({ address: entry.address, priority, directLan: !isVirtual });
          ifaceHasNonTsRoutableAddr = true;
        } else {
          lanCandidates.push({ address: entry.address, priority: 3, directLan: false });
          ifaceHasNonTsRoutableAddr = true;
        }
      } else if (isV6 && entry.address.toLowerCase().startsWith("fd7a:115c:a1e0:")) {
        tailscaleIpv6 = tailscaleIpv6 ?? entry.address;
        ifaceHasTailscaleAddr = true;
      } else if (isV6 && isNonLinkLocalRoutableIpv6(entry.address)) {
        ifaceHasNonTsRoutableAddr = true;
      }
    }
    if (isVpnName && !ifaceHasTailscaleAddr && ifaceHasNonTsRoutableAddr) {
      vpnTunnelSet.add(ifaceName);
    }
  }

  lanCandidates.sort((a, b) => a.priority - b.priority);
  const lanIp = lanCandidates[0]?.address;
  const directLanIp = lanCandidates.find((candidate) => candidate.directLan)?.address;
  const explicitDns = sanitizeMagicDnsName(options.tailscaleDnsName);
  const magicDns = explicitDns ?? (tailscaleIp && options.interfaces === undefined ? probeTailscaleMagicDnsName() : undefined);
  const tailscaleHost = magicDns ?? tailscaleIp;
  const lanPosture = buildPairingLanPosture({
    directLanIp,
    lanIp,
    tailscaleHost,
    vpnTunnelInterfaces: [...vpnTunnelSet].sort(),
    tlsEnabled,
  });
  const tlsMeta = {
    ...(tlsEnabled ? { tls: true } : {}),
    ...(options.tlsFingerprintSha256 ? { tlsFingerprintSha256: options.tlsFingerprintSha256 } : {}),
    lanPosture,
  };

  if (options.overrideBaseUrl && options.overrideBaseUrl.trim().length > 0) {
    const cleanOverride = validatePairingBaseUrl(options.overrideBaseUrl);
    return {
      preferredKind: tailscaleHost ? "tailscale" : lanIp ? "lan" : "loopback",
      baseUrl: cleanOverride,
      ...(tailscaleIp ? { tailscaleIp } : {}),
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(lanIp ? { lanIp } : {}),
      loopbackUrl,
      ...tlsMeta,
    };
  }

  if (tailscaleHost) {
    return {
      preferredKind: "tailscale",
      baseUrl: `${scheme}://${tailscaleHost}:${String(options.port)}`,
      ...(tailscaleIp ? { tailscaleIp } : {}),
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      ...(lanIp ? { lanIp } : {}),
      loopbackUrl,
      ...tlsMeta,
    };
  }

  if (lanIp) {
    return {
      preferredKind: "lan",
      baseUrl: `${scheme}://${lanIp}:${String(options.port)}`,
      ...(tailscaleIpv6 ? { tailscaleIpv6 } : {}),
      lanIp,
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

/** @throws {never} */
export function homeDirectory(): string {
  return homedir();
}

/** @throws {never} */
export function pathBasename(targetPath: string): string {
  return basename(targetPath);
}

export interface BonjourAdvertiserOptions {
  readonly port: number;
  readonly host: string;
  readonly serviceName?: string;
  readonly platformOverride?: NodeJS.Platform;
  readonly dnsSdPath?: string;
}

export interface BonjourAdvertiserHandle {
  readonly active: boolean;
  readonly serviceName: string;
  readonly stop: () => void;
}

function isLoopbackHostForBonjour(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function sanitizeBonjourName(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/\.local$/i, "")
    .replace(/[^\x20-\x7e]/g, "")
    .trim();
  const base = stripped.length > 0 ? stripped.slice(0, 48) : "Mac";
  return `${base} Vibemux`;
}

export function startBonjourAdvertiser(options: BonjourAdvertiserOptions): BonjourAdvertiserHandle {
  const serviceName = options.serviceName?.trim() || sanitizeBonjourName(hostName());
  const targetPlatform = options.platformOverride ?? platform();
  if (targetPlatform !== "darwin" || isLoopbackHostForBonjour(options.host)) {
    return { active: false, serviceName, stop: () => undefined };
  }
  const dnsSdBin = options.dnsSdPath ?? "/usr/bin/dns-sd";
  if (!existsSync(dnsSdBin)) {
    return { active: false, serviceName, stop: () => undefined };
  }
  let child: ChildProcess;
  try {
    child = spawn(dnsSdBin, ["-R", serviceName, "_vibemux._tcp", "local", String(options.port)], {
      stdio: "ignore",
    });
  } catch {
    return { active: false, serviceName, stop: () => undefined };
  }
  child.on("error", () => undefined);
  child.unref();

  let stopped = false;
  const terminate = (): void => {
    if (stopped) return;
    stopped = true;
    process.off("exit", terminate);
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill("SIGTERM");
      } catch {
        return;
      }
    }
  };
  process.once("exit", terminate);

  return {
    active: true,
    serviceName,
    stop: terminate,
  };
}

/** @throws {never} */
export function safeJsonStringify(value: unknown, space?: number): string {
  try {
    return JSON.stringify(value, null, space) ?? "undefined";
  } catch {
    return String(value);
  }
}
