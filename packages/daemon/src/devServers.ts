// spec/core/session.md, "Projects own one canonical root session and zero or more child sessions"
import { execFile, execFileSync } from "node:child_process";
import { isAllowedPreviewPort } from "./preview.ts";
import { resolveSmartPairingNetwork } from "./platform.ts";

export interface DevServerEntry {
  readonly port: number;
  readonly url: string;
  readonly tailscaleUrl: string | null;
  readonly proxyPath: string | null;
  readonly command: string;
  readonly pid: number;
}

export interface ProcessTableRow {
  readonly pid: number;
  readonly ppid: number;
  readonly command: string;
}

export interface ListeningSocketRow {
  readonly pid: number;
  readonly port: number;
  readonly command: string;
}

export interface DevServerScanSnapshot {
  readonly processes: readonly ProcessTableRow[];
  readonly sockets: readonly ListeningSocketRow[];
}

export interface DevServerScannerOptions {
  readonly cacheTtlMs?: number;
  readonly tailscaleCacheTtlMs?: number;
  readonly now?: () => number;
  readonly scanRaw?: () => Promise<DevServerScanSnapshot>;
  readonly scanRawSync?: () => DevServerScanSnapshot;
  readonly resolveTailscaleHost?: () => string | null;
}

const DEFAULT_SCAN_CACHE_TTL_MS = 2_500;
const DEFAULT_TAILSCALE_CACHE_TTL_MS = 30_000;
const CMD_TIMEOUT_MS = 1_500;
const MAX_CMD_BUFFER = 2 * 1024 * 1024;

export function parsePsOutput(raw: string): ProcessTableRow[] {
  const rows: ProcessTableRow[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const match = /^(\d+)\s+(\d+)\s+(.+)$/.exec(trimmed);
    if (!match) continue;
    const pid = Number.parseInt(match[1] ?? "", 10);
    const ppid = Number.parseInt(match[2] ?? "", 10);
    const command = (match[3] ?? "").trim().slice(0, 80);
    if (Number.isSafeInteger(pid) && pid > 0 && Number.isSafeInteger(ppid) && ppid >= 0) {
      rows.push({ pid, ppid, command });
    }
  }
  return rows;
}

export function parseLsofListenOutput(raw: string): ListeningSocketRow[] {
  const rows: ListeningSocketRow[] = [];
  const seen = new Set<string>();
  let currentPid = 0;
  let currentCommand = "";
  for (const line of raw.split(/\r?\n/)) {
    if (line.length < 2) continue;
    const tag = line[0];
    const value = line.slice(1).trim();
    if (tag === "p") {
      const parsed = Number.parseInt(value, 10);
      currentPid = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
      currentCommand = "";
    } else if (tag === "c") {
      currentCommand = value.slice(0, 80);
    } else if (tag === "n" && currentPid > 0) {
      const colonIdx = value.lastIndexOf(":");
      if (colonIdx < 0) continue;
      const portStr = value.slice(colonIdx + 1).replace(/\s+\(LISTEN\)$/i, "").trim();
      if (!/^\d+$/.test(portStr)) continue;
      const port = Number.parseInt(portStr, 10);
      if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
      const key = `${String(currentPid)}:${String(port)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ pid: currentPid, port, command: currentCommand || "server" });
    }
  }
  return rows;
}

export function collectDescendantPids(rootPid: number, processes: readonly ProcessTableRow[]): Set<number> {
  const result = new Set<number>();
  if (!Number.isSafeInteger(rootPid) || rootPid <= 0) return result;
  const childrenByParent = new Map<number, number[]>();
  for (const row of processes) {
    let list = childrenByParent.get(row.ppid);
    if (!list) {
      list = [];
      childrenByParent.set(row.ppid, list);
    }
    list.push(row.pid);
  }
  const queue: number[] = [rootPid];
  result.add(rootPid);
  while (queue.length > 0) {
    const next = queue.shift();
    if (next === undefined) break;
    const children = childrenByParent.get(next);
    if (!children) continue;
    for (const childPid of children) {
      if (!result.has(childPid)) {
        result.add(childPid);
        queue.push(childPid);
      }
    }
  }
  return result;
}

function execTextAsync(bin: string, args: readonly string[]): Promise<string> {
  return new Promise((resolveDone) => {
    execFile(
      bin,
      [...args],
      { encoding: "utf8", timeout: CMD_TIMEOUT_MS, maxBuffer: MAX_CMD_BUFFER },
      (_err, stdout) => {
        resolveDone(typeof stdout === "string" ? stdout : "");
      },
    );
  });
}

function execTextSync(bin: string, args: readonly string[]): string {
  try {
    return execFileSync(bin, [...args], {
      encoding: "utf8",
      timeout: CMD_TIMEOUT_MS,
      maxBuffer: MAX_CMD_BUFFER,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

async function defaultScanRawAsync(): Promise<DevServerScanSnapshot> {
  const [psOut, lsofOut] = await Promise.all([
    execTextAsync("ps", ["-axo", "pid=,ppid=,comm="]),
    execTextAsync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]),
  ]);
  return {
    processes: parsePsOutput(psOut),
    sockets: parseLsofListenOutput(lsofOut),
  };
}

function defaultScanRawSync(): DevServerScanSnapshot {
  const psOut = execTextSync("ps", ["-axo", "pid=,ppid=,comm="]);
  const lsofOut = execTextSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"]);
  return {
    processes: parsePsOutput(psOut),
    sockets: parseLsofListenOutput(lsofOut),
  };
}

function defaultResolveTailscaleHost(): string | null {
  try {
    const net = resolveSmartPairingNetwork({ port: 4390 });
    if (net.preferredKind === "tailscale") {
      const parsed = new URL(net.baseUrl);
      if (parsed.hostname.length > 0) return parsed.hostname;
    }
    if (net.tailscaleIp && net.tailscaleIp.length > 0) {
      return net.tailscaleIp;
    }
    return null;
  } catch {
    return null;
  }
}

export class DevServerScanner {
  private readonly cacheTtlMs: number;
  private readonly tailscaleCacheTtlMs: number;
  private readonly now: () => number;
  private readonly scanRaw: () => Promise<DevServerScanSnapshot>;
  private readonly scanRawSync: () => DevServerScanSnapshot;
  private readonly resolveTailscaleHostFn: () => string | null;
  private cachedSnapshot: { readonly at: number; readonly data: DevServerScanSnapshot } | null = null;
  private cachedTailscaleHost: { readonly at: number; readonly host: string | null } | null = null;
  private inFlightScan: Promise<DevServerScanSnapshot> | null = null;

  constructor(options: DevServerScannerOptions = {}) {
    this.cacheTtlMs = Math.max(0, Math.floor(options.cacheTtlMs ?? DEFAULT_SCAN_CACHE_TTL_MS));
    this.tailscaleCacheTtlMs = Math.max(0, Math.floor(options.tailscaleCacheTtlMs ?? DEFAULT_TAILSCALE_CACHE_TTL_MS));
    this.now = options.now ?? (() => Date.now());
    this.scanRaw = options.scanRaw ?? defaultScanRawAsync;
    this.scanRawSync = options.scanRawSync ?? defaultScanRawSync;
    this.resolveTailscaleHostFn = options.resolveTailscaleHost ?? defaultResolveTailscaleHost;
  }

  private getTailscaleHost(): string | null {
    const ts = this.now();
    if (this.cachedTailscaleHost && ts - this.cachedTailscaleHost.at < this.tailscaleCacheTtlMs) {
      return this.cachedTailscaleHost.host;
    }
    const host = this.resolveTailscaleHostFn();
    this.cachedTailscaleHost = { at: ts, host };
    return host;
  }

  private formatHostForUrl(host: string): string {
    return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  }

  private matchServersForPid(
    rootPid: number | null,
    snapshot: DevServerScanSnapshot,
    excludedPorts?: ReadonlySet<number>,
  ): DevServerEntry[] {
    if (rootPid === null || !Number.isSafeInteger(rootPid) || rootPid <= 0) {
      return [];
    }
    const treePids = collectDescendantPids(rootPid, snapshot.processes);
    const tailscaleHost = this.getTailscaleHost();
    const byPort = new Map<number, DevServerEntry>();
    for (const sock of snapshot.sockets) {
      if (!treePids.has(sock.pid)) continue;
      if (excludedPorts?.has(sock.port)) continue;
      if (!isAllowedPreviewPort(sock.port, excludedPorts)) continue;
      if (byPort.has(sock.port)) continue;
      const url = `http://127.0.0.1:${String(sock.port)}`;
      const tailscaleUrl =
        tailscaleHost !== null
          ? `http://${this.formatHostForUrl(tailscaleHost)}:${String(sock.port)}`
          : null;
      byPort.set(sock.port, {
        port: sock.port,
        url,
        tailscaleUrl,
        proxyPath: `/preview/${String(sock.port)}/`,
        command: sock.command,
        pid: sock.pid,
      });
    }
    return [...byPort.values()].sort((a, b) => a.port - b.port);
  }

  async refreshSnapshot(force = false): Promise<DevServerScanSnapshot> {
    const ts = this.now();
    if (!force && this.cachedSnapshot && ts - this.cachedSnapshot.at < this.cacheTtlMs) {
      return this.cachedSnapshot.data;
    }
    if (!force && this.inFlightScan) {
      return this.inFlightScan;
    }
    const pending = this.scanRaw()
      .then((data) => {
        this.cachedSnapshot = { at: this.now(), data };
        return data;
      })
      .finally(() => {
        if (this.inFlightScan === pending) {
          this.inFlightScan = null;
        }
      });
    this.inFlightScan = pending;
    return pending;
  }

  async detectForSession(
    rootPid: number | null,
    excludedPorts?: ReadonlySet<number>,
    forceRefresh = true,
  ): Promise<readonly DevServerEntry[]> {
    if (rootPid === null || rootPid <= 0) return [];
    const snap = await this.refreshSnapshot(forceRefresh);
    return this.matchServersForPid(rootPid, snap, excludedPorts);
  }

  getCachedForSession(
    rootPid: number | null,
    excludedPorts?: ReadonlySet<number>,
    allowSyncFallback = false,
  ): readonly DevServerEntry[] {
    if (rootPid === null || rootPid <= 0) return [];
    const ts = this.now();
    if (!this.cachedSnapshot || ts - this.cachedSnapshot.at >= this.cacheTtlMs) {
      if (allowSyncFallback) {
        const data = this.scanRawSync();
        this.cachedSnapshot = { at: ts, data };
      } else {
        void this.refreshSnapshot(false);
        if (!this.cachedSnapshot) return [];
      }
    }
    return this.matchServersForPid(rootPid, this.cachedSnapshot.data, excludedPorts);
  }
}
