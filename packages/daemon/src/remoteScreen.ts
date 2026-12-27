// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { createConnection, isIP } from "node:net";
import { homedir, networkInterfaces, platform } from "node:os";
import { isAbsolute, join } from "node:path";
import { Duration, Effect, Fiber } from "effect";
import { scrubSecrets } from "@vibemux/core";
import type { KeepAwakeStatus } from "./keepAwake.ts";
import { resolveSmartPairingNetwork, type PairingInterfaceMap } from "./platform.ts";
import type { PairingNetworkInfo } from "./types.vibe";

export const DEFAULT_REMOTE_PROBE_TIMEOUT_MS = 1_500;
export const DEFAULT_VNC_PORT = 5900;
export const DEFAULT_NOVNC_PORT = 6080;
export const DEFAULT_NOVNC_HTTPS_PORT = 6443;
export const DEFAULT_CAFFEINATE_PATH = "/usr/bin/caffeinate";

const MAX_PROBE_BUFFER_BYTES = 2 * 1024 * 1024;
const VALID_DNS_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const SAFE_PATH_TOKEN_RE = /^[A-Za-z0-9._/@:+-]+$/;
const IPV6_BRACKETS_RE = /^\[|\]$/g;

export interface RemoteCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type RemoteCommandRunner = (
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
) => Promise<RemoteCommandResult>;

export type RemoteTcpPortProbe = (
  host: string,
  port: number,
  timeoutMs: number,
) => Promise<boolean>;

export interface RemoteReadinessProbeOptions {
  readonly platform?: NodeJS.Platform;
  readonly port?: number;
  readonly tls?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly interfaces?: PairingInterfaceMap;
  readonly keepAwake?: KeepAwakeStatus;
  readonly configuredScreenUrl?: string | null;
  readonly tailscaleBinary?: string | null;
  readonly websockifyBinary?: string | null;
  readonly novncWebDir?: string | null;
  readonly caffeinatePath?: string | null;
  readonly novncPort?: number;
  readonly httpsPort?: number;
  readonly runner?: RemoteCommandRunner;
  readonly tcpProbe?: RemoteTcpPortProbe;
  readonly pathExists?: (filePath: string) => boolean;
  readonly isExecutable?: (filePath: string) => boolean;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

export interface RemoteTailscaleStatus {
  readonly installed: boolean;
  readonly running: boolean;
  readonly reachable: boolean;
  readonly binaryPath: string | null;
  readonly backendState: string | null;
  readonly magicDnsEnabled: boolean;
  readonly magicDnsName: string | null;
  readonly tailnetName: string | null;
  readonly hostName: string | null;
  readonly ipv4: string | null;
  readonly ipv6: string | null;
  readonly daemonUrl: string | null;
  readonly error?: string;
}

export interface RemoteScreenSharingStatus {
  readonly applicable: boolean;
  readonly ready: boolean;
  readonly port: number;
  readonly portOpen: boolean;
  readonly launchdLoaded: boolean;
  readonly processRunning: boolean;
  readonly tailscaleVncUrl: string | null;
  readonly magicDnsVncUrl: string | null;
  readonly configuredUrl: string | null;
}

export interface RemoteNoVncStatus {
  readonly websockifyAvailable: boolean;
  readonly websockifyPath: string | null;
  readonly novncAvailable: boolean;
  readonly novncWebDir: string | null;
  readonly ready: boolean;
  readonly bindHost: string;
  readonly port: number;
  readonly httpsPort: number;
  readonly loopbackCommand: string;
  readonly tailscaleServeCommand: string;
  readonly tailscaleBoundCommand: string | null;
  readonly loopbackUrl: string;
  readonly tailscaleHttpsUrl: string | null;
  readonly tailscaleHttpUrl: string | null;
}

export interface RemoteKeepAwakeSummary {
  readonly applicable: boolean;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly active: boolean;
  readonly pid: number | null;
  readonly reason: string | null;
  readonly workingSessions: number;
  readonly activeWaits: number;
  readonly caffeinatePath: string | null;
}

export interface RemoteSetupHint {
  readonly id: string;
  readonly severity: "info" | "warn";
  readonly title: string;
  readonly detail: string;
  readonly command?: string;
}

export interface RemoteScreenClientGuide {
  readonly id: "screens5" | "jump_desktop" | "realvnc" | "novnc_pwa";
  readonly name: string;
  readonly protocol: "vnc" | "https";
  readonly url: string | null;
  readonly ready: boolean;
  readonly notes: string;
}

export interface RemoteReadinessStatus {
  readonly ok: true;
  readonly checkedAt: number;
  readonly platform: NodeJS.Platform;
  readonly daemonPort: number;
  readonly daemonTls: boolean;
  readonly network: PairingNetworkInfo;
  readonly tailscale: RemoteTailscaleStatus;
  readonly screenSharing: RemoteScreenSharingStatus;
  readonly novnc: RemoteNoVncStatus;
  readonly keepAwake: RemoteKeepAwakeSummary;
  readonly recommendedDaemonUrl: string;
  readonly recommendedScreenUrl: string | null;
  readonly readyForRemotePhone: boolean;
  readonly readyForScreenControl: boolean;
  readonly clients: readonly RemoteScreenClientGuide[];
  readonly setupHints: readonly RemoteSetupHint[];
}

export interface RemoteScreenSetupPlanOptions {
  readonly bindMode?: "loopback" | "tailscale";
  readonly bindHost?: string;
  readonly novncPort?: number;
  readonly httpsPort?: number;
}

export interface RemoteScreenSetupPlan {
  readonly ok: true;
  readonly platform: NodeJS.Platform;
  readonly tailscaleReady: boolean;
  readonly screenSharingReady: boolean;
  readonly novncReady: boolean;
  readonly keepAwakeActive: boolean;
  readonly keepAwakeEnabled: boolean;
  readonly vncLinks: {
    readonly tailscaleIp: string | null;
    readonly magicDns: string | null;
    readonly configured: string | null;
  };
  readonly clients: readonly RemoteScreenClientGuide[];
  readonly websockify: {
    readonly bindHost: string;
    readonly bindKind: "loopback" | "tailscale";
    readonly port: number;
    readonly httpsPort: number;
    readonly command: string;
    readonly tailscaleServeCommand: string;
    readonly novncUrl: string;
    readonly directTailscaleCommand: string | null;
    readonly directTailscaleUrl: string | null;
  };
  readonly daemonServeCommand: string;
  readonly nodeScreenCommand: string | null;
  readonly macOsSteps: readonly string[];
  readonly securityNotes: readonly string[];
  readonly setupHints: readonly RemoteSetupHint[];
  readonly status: RemoteReadinessStatus;
}

export type RemoteScreenUrlValidationResult =
  | { readonly ok: true; readonly url: string | null }
  | { readonly ok: false; readonly code: "INVALID_VNC_URL"; readonly message: string };

export type SafeBindHostValidationResult =
  | { readonly ok: true; readonly host: string; readonly kind: "loopback" | "tailscale" }
  | { readonly ok: false; readonly code: "INVALID_BIND_HOST"; readonly message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultIsExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function defaultPathExists(filePath: string): boolean {
  try {
    return existsSync(filePath);
  } catch {
    return false;
  }
}

function parseIpv4Octets(raw: string): readonly [number, number, number, number] | undefined {
  const parts = raw.split(".");
  if (parts.length !== 4) return undefined;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : -1));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0, nums[3] ?? 0];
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

export function isTailscaleIpv4Address(raw: string): boolean {
  const cleaned = raw.trim().replace(IPV6_BRACKETS_RE, "");
  if (isIP(cleaned) !== 4) return false;
  const octets = parseIpv4Octets(cleaned);
  return octets !== undefined && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

export function isTailscaleIpv6Address(raw: string): boolean {
  const cleaned = raw.trim().replace(IPV6_BRACKETS_RE, "").toLowerCase().split("%")[0] ?? "";
  return isIP(cleaned) === 6 && cleaned.startsWith("fd7a:115c:a1e0:");
}

export function isBlockedScreenHost(rawHost: string): boolean {
  const cleaned = rawHost.trim().replace(IPV6_BRACKETS_RE, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const bare = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  if (bare.length === 0) return true;
  if (bare === "0" || bare === "0.0.0.0" || bare === "::" || bare === "0:0:0:0:0:0:0:0") return true;
  if (/^(?:0+|0x0+)$/i.test(bare)) return true;
  if (bare === "metadata.google.internal" || bare.endsWith(".internal")) return true;
  const ver = isIP(bare);
  if (ver === 4) {
    const octets = parseIpv4Octets(bare);
    if (!octets) return true;
    const [a, b] = octets;
    if (a === 0 || (a === 169 && b === 254) || a >= 224) return true;
    return false;
  }
  if (ver === 6) {
    const mapped = extractMappedIpv4(bare);
    if (mapped !== undefined) return isBlockedScreenHost(mapped);
    const segments = bare.split(":").filter((seg) => seg.length > 0);
    if (segments.every((seg) => /^0+$/.test(seg))) return true;
    const first = Number.parseInt(bare.split(":")[0] || "0", 16);
    if ((first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return true;
    return false;
  }
  return false;
}

export function validateRemoteScreenUrl(raw: unknown): RemoteScreenUrlValidationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, url: null };
  }
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: "vncUrl must be a vnc://, http://, or https:// URL string, or null to clear",
    };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, url: null };
  }
  if (trimmed.length > 2048 || /\s/.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: "vncUrl must be a valid URL without whitespace",
    };
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return {
        ok: false,
        code: "INVALID_VNC_URL",
        message: "vncUrl must not contain control characters",
      };
    }
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: `Invalid screen URL: ${JSON.stringify(trimmed)}`,
    };
  }
  if (parsed.protocol !== "vnc:" && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: `Unsupported screen URL scheme "${parsed.protocol}"; expected vnc://, http://, or https://`,
    };
  }
  if (parsed.hostname.length === 0) {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: "Screen URL must include a hostname",
    };
  }
  if (isBlockedScreenHost(parsed.hostname)) {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: `Refusing insecure or wildcard screen URL host "${parsed.hostname}" (never expose 0.0.0.0 or ::; use a Tailscale IP, MagicDNS hostname, or 127.0.0.1)`,
    };
  }
  if (parsed.password.length > 0 || (parsed.protocol !== "vnc:" && parsed.username.length > 0)) {
    return {
      ok: false,
      code: "INVALID_VNC_URL",
      message: "Screen URL must not contain embedded credentials",
    };
  }
  return { ok: true, url: trimmed };
}

export function validateSafeScreenBindHost(rawHost: string): SafeBindHostValidationResult {
  const cleaned = rawHost.trim().replace(IPV6_BRACKETS_RE, "").toLowerCase();
  if (cleaned.length === 0) {
    return {
      ok: false,
      code: "INVALID_BIND_HOST",
      message: "Bind host is required; use 127.0.0.1, ::1, or a Tailscale IP (100.64.0.0/10)",
    };
  }
  if (cleaned === "127.0.0.1" || cleaned === "::1") {
    return { ok: true, host: cleaned, kind: "loopback" };
  }
  if (isTailscaleIpv4Address(cleaned)) {
    return { ok: true, host: cleaned, kind: "tailscale" };
  }
  if (isTailscaleIpv6Address(cleaned)) {
    return { ok: true, host: cleaned, kind: "tailscale" };
  }
  return {
    ok: false,
    code: "INVALID_BIND_HOST",
    message: `Refusing unsafe screen bind host "${rawHost.trim()}": bind strictly to 127.0.0.1, ::1, or a Tailscale IP (never 0.0.0.0 or LAN/public addresses)`,
  };
}

function sanitizeMagicDnsHostname(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/\.+$/, "").toLowerCase();
  if (cleaned.length === 0 || !VALID_DNS_HOSTNAME_RE.test(cleaned)) return null;
  return cleaned;
}

function normalizePort(raw: number | undefined, fallback: number, min = 1, max = 65535): number {
  if (raw === undefined || !Number.isInteger(raw) || raw < min || raw > max) {
    return fallback;
  }
  return raw;
}

function formatShellPathToken(filePath: string): string {
  if (SAFE_PATH_TOKEN_RE.test(filePath)) return filePath;
  return `'${filePath.replaceAll("'", "'\\''")}'`;
}

function formatHostPort(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${String(port)}` : `${host}:${String(port)}`;
}

export function resolveTailscaleBinary(options?: {
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly isExecutable?: (filePath: string) => boolean;
}): string | null {
  const env = options?.env ?? process.env;
  const plat = options?.platform ?? platform();
  const checkExec = options?.isExecutable ?? defaultIsExecutable;
  const explicit = env.VIBEMUX_TAILSCALE_BIN?.trim();
  if (explicit && checkExec(explicit)) return explicit;

  const fixedCandidates =
    plat === "darwin"
      ? [
          "/opt/homebrew/bin/tailscale",
          "/usr/local/bin/tailscale",
          "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
          "/usr/bin/tailscale",
        ]
      : ["/usr/bin/tailscale", "/usr/local/bin/tailscale"];
  for (const candidate of fixedCandidates) {
    if (checkExec(candidate)) return candidate;
  }
  const pathDirs = (env.PATH ?? "").split(":").filter((dir) => dir.length > 0 && isAbsolute(dir));
  for (const dir of pathDirs) {
    const candidate = join(dir, "tailscale");
    if (checkExec(candidate)) return candidate;
  }
  return null;
}

export function resolveWebsockifyBinary(options?: {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly isExecutable?: (filePath: string) => boolean;
}): string | null {
  const env = options?.env ?? process.env;
  const home = options?.homeDir ?? homedir();
  const checkExec = options?.isExecutable ?? defaultIsExecutable;
  const explicit = env.VIBEMUX_WEBSOCKIFY_BIN?.trim();
  if (explicit && checkExec(explicit)) return explicit;

  const fixedCandidates = [
    join(home, ".local", "bin", "websockify"),
    "/opt/homebrew/bin/websockify",
    "/usr/local/bin/websockify",
    "/usr/bin/websockify",
  ];
  for (const candidate of fixedCandidates) {
    if (checkExec(candidate)) return candidate;
  }
  const pathDirs = (env.PATH ?? "").split(":").filter((dir) => dir.length > 0 && isAbsolute(dir));
  for (const dir of pathDirs) {
    const candidate = join(dir, "websockify");
    if (checkExec(candidate)) return candidate;
  }
  return null;
}

export function resolveNoVncWebDir(options?: {
  readonly env?: NodeJS.ProcessEnv;
  readonly pathExists?: (filePath: string) => boolean;
}): string | null {
  const env = options?.env ?? process.env;
  const checkExists = options?.pathExists ?? defaultPathExists;
  const explicit = env.VIBEMUX_NOVNC_WEB?.trim();
  if (explicit && checkExists(join(explicit, "vnc.html"))) return explicit;

  const candidates = [
    "/opt/homebrew/share/novnc",
    "/opt/homebrew/opt/novnc/share/novnc",
    "/usr/local/share/novnc",
    "/usr/local/opt/novnc/share/novnc",
    "/usr/share/novnc",
  ];
  for (const dir of candidates) {
    if (checkExists(join(dir, "vnc.html"))) return dir;
  }
  return null;
}

function defaultExecRemoteCommand(
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
): Promise<RemoteCommandResult> {
  const timeout = Math.max(250, Math.min(10_000, Math.floor(options?.timeoutMs ?? DEFAULT_REMOTE_PROBE_TIMEOUT_MS)));
  return new Promise<RemoteCommandResult>((resolvePromise) => {
    execFile(
      binary,
      [...args],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: MAX_PROBE_BUFFER_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ stdout: stdout ?? "", stderr: stderr ?? "", exitCode: 0 });
          return;
        }
        const errWithCode = error as { readonly code?: unknown };
        const exitCode = typeof errWithCode.code === "number" ? errWithCode.code : 1;
        resolvePromise({
          stdout: stdout ?? "",
          stderr: stderr || error.message,
          exitCode,
        });
      },
    );
  });
}

function defaultTcpLoopbackProbe(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const clampedTimeout = Math.max(100, Math.min(3_000, Math.floor(timeoutMs)));
  return new Promise<boolean>((resolvePromise) => {
    let settled = false;
    let socket: ReturnType<typeof createConnection> | null = null;
    let timerFiber: Fiber.Fiber<void, never> | null = null;

    const finish = (open: boolean): void => {
      if (settled) return;
      settled = true;
      if (timerFiber !== null) {
        const activeFiber = timerFiber;
        timerFiber = null;
        Effect.runFork(Fiber.interrupt(activeFiber));
      }
      if (socket !== null) {
        try {
          socket.destroy();
        } catch {
          socket = null;
        }
      }
      resolvePromise(open);
    };

    try {
      socket = createConnection({ host, port });
    } catch {
      finish(false);
      return;
    }

    timerFiber = Effect.runFork(
      Effect.sleep(Duration.millis(clampedTimeout)).pipe(
        Effect.andThen(
          Effect.sync(() => {
            finish(false);
          }),
        ),
      ),
    );

    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function parseTailscaleStatusJson(rawStdout: string): {
  readonly backendState: string | null;
  readonly running: boolean;
  readonly magicDnsEnabled: boolean;
  readonly magicDnsName: string | null;
  readonly tailnetName: string | null;
  readonly hostName: string | null;
  readonly ipv4: string | null;
  readonly ipv6: string | null;
} | null {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const backendState =
    typeof parsed.BackendState === "string" && parsed.BackendState.trim().length > 0
      ? parsed.BackendState.trim()
      : null;
  const running = backendState === "Running";
  const currentTailnet = isRecord(parsed.CurrentTailnet) ? parsed.CurrentTailnet : undefined;
  const magicDnsEnabled = currentTailnet?.MagicDNSEnabled === true;
  const tailnetName =
    typeof currentTailnet?.Name === "string" && currentTailnet.Name.trim().length > 0
      ? scrubSecrets(currentTailnet.Name.trim())
      : null;
  const selfRec = isRecord(parsed.Self) ? parsed.Self : undefined;
  const magicDnsName = magicDnsEnabled ? sanitizeMagicDnsHostname(selfRec?.DNSName) : null;
  const hostName =
    typeof selfRec?.HostName === "string" && selfRec.HostName.trim().length > 0
      ? scrubSecrets(selfRec.HostName.trim())
      : null;

  let ipv4: string | null = null;
  let ipv6: string | null = null;
  if (Array.isArray(selfRec?.TailscaleIPs)) {
    for (const rawIp of selfRec.TailscaleIPs) {
      if (typeof rawIp !== "string") continue;
      if (ipv4 === null && isTailscaleIpv4Address(rawIp)) {
        ipv4 = rawIp.trim();
      } else if (ipv6 === null && isTailscaleIpv6Address(rawIp)) {
        ipv6 = rawIp.trim().toLowerCase();
      }
    }
  }
  return {
    backendState,
    running,
    magicDnsEnabled,
    magicDnsName,
    tailnetName,
    hostName,
    ipv4,
    ipv6,
  };
}

function buildNoVncCommandsAndUrls(input: {
  readonly novncWebDir: string | null;
  readonly tailscaleIpv4: string | null;
  readonly magicDnsName: string | null;
  readonly novncPort: number;
  readonly httpsPort: number;
}): {
  readonly bindHost: string;
  readonly loopbackCommand: string;
  readonly tailscaleServeCommand: string;
  readonly tailscaleBoundCommand: string | null;
  readonly loopbackUrl: string;
  readonly tailscaleHttpsUrl: string | null;
  readonly tailscaleHttpUrl: string | null;
} {
  const webArg = formatShellPathToken(input.novncWebDir ?? "/opt/homebrew/share/novnc");
  const loopbackHostPort = formatHostPort("127.0.0.1", input.novncPort);
  const vncTarget = formatHostPort("127.0.0.1", DEFAULT_VNC_PORT);
  const loopbackCommand = `websockify --web ${webArg} ${loopbackHostPort} ${vncTarget}`;
  const tailscaleServeCommand = `tailscale serve --bg --https=${String(input.httpsPort)} http://127.0.0.1:${String(input.novncPort)}`;

  let tailscaleBoundCommand: string | null = null;
  let tailscaleHttpUrl: string | null = null;
  if (input.tailscaleIpv4 && validateSafeScreenBindHost(input.tailscaleIpv4).ok) {
    tailscaleBoundCommand = `websockify --web ${webArg} ${formatHostPort(input.tailscaleIpv4, input.novncPort)} ${vncTarget}`;
    tailscaleHttpUrl = `http://${input.tailscaleIpv4}:${String(input.novncPort)}/vnc.html`;
  }
  const tailscaleHttpsUrl = input.magicDnsName
    ? `https://${input.magicDnsName}:${String(input.httpsPort)}/vnc.html`
    : null;

  return {
    bindHost: "127.0.0.1",
    loopbackCommand,
    tailscaleServeCommand,
    tailscaleBoundCommand,
    loopbackUrl: `http://127.0.0.1:${String(input.novncPort)}/vnc.html`,
    tailscaleHttpsUrl,
    tailscaleHttpUrl,
  };
}

function buildRemoteSetupHints(input: {
  readonly platform: NodeJS.Platform;
  readonly daemonPort: number;
  readonly tailscale: RemoteTailscaleStatus;
  readonly screenSharing: RemoteScreenSharingStatus;
  readonly novnc: RemoteNoVncStatus;
  readonly keepAwake: RemoteKeepAwakeSummary;
}): readonly RemoteSetupHint[] {
  const hints: RemoteSetupHint[] = [];

  if (!input.tailscale.installed && !input.tailscale.reachable) {
    hints.push({
      id: "install_tailscale",
      severity: "warn",
      title: "Install Tailscale on Mac and phone",
      detail: "Tailscale gives your iPhone/Android an encrypted WireGuard path to your Mac without router port forwarding.",
      command:
        input.platform === "darwin"
          ? "brew install --cask tailscale"
          : "curl -fsSL https://tailscale.com/install.sh | sh",
    });
  } else if (!input.tailscale.running && !input.tailscale.reachable) {
    hints.push({
      id: "login_tailscale",
      severity: "warn",
      title: "Connect Tailscale on this host",
      detail: input.tailscale.backendState
        ? `Tailscale state is "${input.tailscale.backendState}". Sign in so your phone can reach this Mac from anywhere.`
        : "Start and sign into Tailscale so your phone can reach this Mac from anywhere.",
      command: "tailscale up",
    });
  } else if (!input.tailscale.magicDnsEnabled) {
    hints.push({
      id: "enable_magicdns",
      severity: "info",
      title: "Enable MagicDNS + HTTPS certificates in Tailscale",
      detail: "MagicDNS unlocks stable https://<mac>.<tailnet>.ts.net URLs for Tailscale Serve and Mobile PWA noVNC.",
      command: `tailscale serve --bg http://127.0.0.1:${String(input.daemonPort)}`,
    });
  }

  if (input.screenSharing.applicable && !input.screenSharing.ready) {
    hints.push({
      id: "enable_screen_sharing",
      severity: "warn",
      title: "Enable macOS Screen Sharing (read-only check: port 5900 closed)",
      detail:
        "Open System Settings -> General -> Sharing -> Screen Sharing -> On (allow only your Mac user; never forward port 5900 on your router).",
    });
  }

  if (!input.novnc.ready) {
    hints.push({
      id: "optional_novnc",
      severity: "info",
      title: "Optional: Browser noVNC over Tailscale Serve HTTPS",
      detail:
        "Screens 5, Jump Desktop, and RealVNC connect natively via vnc://<tailscale-ip>. For in-browser screen control, bind websockify strictly to 127.0.0.1 (never 0.0.0.0) behind Tailscale Serve.",
      command: `${input.novnc.loopbackCommand} && ${input.novnc.tailscaleServeCommand}`,
    });
  }

  if (input.keepAwake.applicable && !input.keepAwake.enabled) {
    hints.push({
      id: "enable_keep_awake",
      severity: "info",
      title: "Enable Keep-Awake for unattended phone runs",
      detail: "Keep-Awake runs macOS caffeinate while agents are working or waiting so your Mac stays reachable on AC power.",
    });
  }

  return hints;
}

function buildClientGuides(input: {
  readonly tailscaleVncUrl: string | null;
  readonly magicDnsVncUrl: string | null;
  readonly configuredUrl: string | null;
  readonly novncHttpsUrl: string | null;
  readonly screenSharingReady: boolean;
  readonly novncReady: boolean;
}): readonly RemoteScreenClientGuide[] {
  const preferredVnc = input.tailscaleVncUrl ?? input.magicDnsVncUrl;
  const browserScreenUrl =
    input.configuredUrl && /^https?:\/\//i.test(input.configuredUrl)
      ? input.configuredUrl
      : input.novncHttpsUrl;
  return [
    {
      id: "screens5",
      name: "Screens 5 (iOS / macOS)",
      protocol: "vnc",
      url: preferredVnc,
      ready: Boolean(preferredVnc && input.screenSharingReady),
      notes: "Native macOS Screen Sharing over Tailscale WireGuard with Curtain Mode & Adaptive Quality.",
    },
    {
      id: "jump_desktop",
      name: "Jump Desktop (iOS / Android)",
      protocol: "vnc",
      url: preferredVnc,
      ready: Boolean(preferredVnc && input.screenSharingReady),
      notes: "Connect via VNC using your Mac login credentials over your private Tailscale IP.",
    },
    {
      id: "realvnc",
      name: "RealVNC Viewer (iOS / Android)",
      protocol: "vnc",
      url: preferredVnc,
      ready: Boolean(preferredVnc && input.screenSharingReady),
      notes: "Point directly at your Tailscale IP (100.x.y.z) on port 5900 — never expose 5900 publicly.",
    },
    {
      id: "novnc_pwa",
      name: "Mobile Browser / PWA (noVNC)",
      protocol: "https",
      url: browserScreenUrl,
      ready: Boolean(
        browserScreenUrl &&
          ((input.configuredUrl && /^https?:\/\//i.test(input.configuredUrl)) ||
            (input.screenSharingReady && input.novncReady)),
      ),
      notes: "Runs websockify bound strictly to 127.0.0.1:6080 and published privately via Tailscale Serve HTTPS.",
    },
  ];
}

export async function probeRemoteReadiness(
  options: RemoteReadinessProbeOptions = {},
): Promise<RemoteReadinessStatus> {
  const targetPlatform = options.platform ?? platform();
  const daemonPort = normalizePort(options.port, 4390);
  const daemonTls = options.tls === true;
  const novncPort = normalizePort(options.novncPort, DEFAULT_NOVNC_PORT, 1024);
  const httpsPort = normalizePort(options.httpsPort, DEFAULT_NOVNC_HTTPS_PORT, 1024);
  const timeoutMs = Math.max(200, Math.min(5_000, Math.floor(options.timeoutMs ?? DEFAULT_REMOTE_PROBE_TIMEOUT_MS)));
  const runner = options.runner ?? defaultExecRemoteCommand;
  const tcpProbe = options.tcpProbe ?? defaultTcpLoopbackProbe;
  const checkExec = options.isExecutable ?? defaultIsExecutable;
  const checkExists = options.pathExists ?? defaultPathExists;
  const nowFn = options.now ?? (() => Date.now());

  const tailscaleBinary =
    options.tailscaleBinary !== undefined
      ? options.tailscaleBinary
      : resolveTailscaleBinary({ env: options.env, platform: targetPlatform, isExecutable: checkExec });
  const websockifyBinary =
    options.websockifyBinary !== undefined
      ? options.websockifyBinary
      : resolveWebsockifyBinary({ env: options.env, homeDir: options.homeDir, isExecutable: checkExec });
  const novncWebDir =
    options.novncWebDir !== undefined
      ? options.novncWebDir
      : resolveNoVncWebDir({ env: options.env, pathExists: checkExists });

  const tailscaleProbePromise =
    tailscaleBinary !== null
      ? runner(tailscaleBinary, ["status", "--json"], { timeoutMs })
      : Promise.resolve<RemoteCommandResult | null>(null);

  const launchdProbePromise =
    targetPlatform === "darwin"
      ? runner("/bin/launchctl", ["print", "system/com.apple.screensharing"], { timeoutMs })
      : Promise.resolve<RemoteCommandResult | null>(null);

  const pgrepProbePromise =
    targetPlatform === "darwin"
      ? runner("/usr/bin/pgrep", ["-x", "screensharingd"], { timeoutMs })
      : Promise.resolve<RemoteCommandResult | null>(null);

  const vncPortOpenPromise = tcpProbe("127.0.0.1", DEFAULT_VNC_PORT, Math.min(timeoutMs, 600));

  const [tsResult, launchdResult, pgrepResult, portOpen] = await Promise.all([
    tailscaleProbePromise,
    launchdProbePromise,
    pgrepProbePromise,
    vncPortOpenPromise,
  ]);

  const parsedTs = tsResult && tsResult.exitCode === 0 ? parseTailscaleStatusJson(tsResult.stdout) : null;
  const tsError =
    tsResult && tsResult.exitCode !== 0
      ? scrubSecrets((tsResult.stderr || tsResult.stdout || `tailscale exited with code ${String(tsResult.exitCode)}`).trim())
      : undefined;

  const ifaceMap: PairingInterfaceMap = options.interfaces ?? networkInterfaces();
  const network = resolveSmartPairingNetwork({
    port: daemonPort,
    tls: daemonTls,
    interfaces: ifaceMap,
    ...(parsedTs?.magicDnsName ? { tailscaleDnsName: parsedTs.magicDnsName } : {}),
  });

  const ipv4 = parsedTs?.ipv4 ?? (network.tailscaleIp && isTailscaleIpv4Address(network.tailscaleIp) ? network.tailscaleIp : null);
  const ipv6 = parsedTs?.ipv6 ?? (network.tailscaleIpv6 && isTailscaleIpv6Address(network.tailscaleIpv6) ? network.tailscaleIpv6 : null);
  const magicDnsName = parsedTs?.magicDnsName ?? null;
  const magicDnsEnabled = parsedTs?.magicDnsEnabled ?? false;
  const running = parsedTs?.running ?? false;
  const reachable = running || ipv4 !== null || magicDnsName !== null;
  const scheme = daemonTls ? "https" : "http";
  const tsDaemonHost = magicDnsName ?? ipv4;
  const tailscaleDaemonUrl = tsDaemonHost ? `${scheme}://${tsDaemonHost}:${String(daemonPort)}` : null;

  const tailscale: RemoteTailscaleStatus = {
    installed: tailscaleBinary !== null,
    running,
    reachable,
    binaryPath: tailscaleBinary,
    backendState: parsedTs?.backendState ?? null,
    magicDnsEnabled,
    magicDnsName,
    tailnetName: parsedTs?.tailnetName ?? null,
    hostName: parsedTs?.hostName ?? null,
    ipv4,
    ipv6,
    daemonUrl: tailscaleDaemonUrl,
    ...(tsError ? { error: tsError } : {}),
  };

  const launchdLoaded = Boolean(
    launchdResult &&
      launchdResult.exitCode === 0 &&
      launchdResult.stdout.includes("com.apple.screensharing") &&
      !launchdResult.stdout.includes("Could not find service"),
  );
  const processRunning = Boolean(pgrepResult && pgrepResult.exitCode === 0 && pgrepResult.stdout.trim().length > 0);
  const validatedConfigured = validateRemoteScreenUrl(options.configuredScreenUrl);
  const configuredUrl = validatedConfigured.ok ? validatedConfigured.url : null;
  const tailscaleVncUrl = ipv4 ? `vnc://${ipv4}` : null;
  const magicDnsVncUrl = magicDnsName ? `vnc://${magicDnsName}` : null;
  const screenReady = portOpen || launchdLoaded || processRunning;

  const screenSharing: RemoteScreenSharingStatus = {
    applicable: targetPlatform === "darwin",
    ready: screenReady,
    port: DEFAULT_VNC_PORT,
    portOpen,
    launchdLoaded,
    processRunning,
    tailscaleVncUrl,
    magicDnsVncUrl,
    configuredUrl,
  };

  const novncPlan = buildNoVncCommandsAndUrls({
    novncWebDir,
    tailscaleIpv4: ipv4,
    magicDnsName,
    novncPort,
    httpsPort,
  });

  const novnc: RemoteNoVncStatus = {
    websockifyAvailable: websockifyBinary !== null,
    websockifyPath: websockifyBinary,
    novncAvailable: novncWebDir !== null,
    novncWebDir,
    ready: websockifyBinary !== null && novncWebDir !== null,
    bindHost: novncPlan.bindHost,
    port: novncPort,
    httpsPort,
    loopbackCommand: novncPlan.loopbackCommand,
    tailscaleServeCommand: novncPlan.tailscaleServeCommand,
    tailscaleBoundCommand: novncPlan.tailscaleBoundCommand,
    loopbackUrl: novncPlan.loopbackUrl,
    tailscaleHttpsUrl: novncPlan.tailscaleHttpsUrl,
    tailscaleHttpUrl: novncPlan.tailscaleHttpUrl,
  };

  const resolvedCaffeinatePath =
    options.caffeinatePath !== undefined
      ? options.caffeinatePath
      : targetPlatform === "darwin" && checkExec(DEFAULT_CAFFEINATE_PATH)
        ? DEFAULT_CAFFEINATE_PATH
        : null;

  const keepAwake: RemoteKeepAwakeSummary = options.keepAwake
    ? {
        applicable: targetPlatform === "darwin",
        supported: options.keepAwake.supported,
        enabled: options.keepAwake.enabled,
        active: options.keepAwake.active,
        pid: options.keepAwake.pid,
        reason: options.keepAwake.reason,
        workingSessions: options.keepAwake.workingSessions,
        activeWaits: options.keepAwake.activeWaits,
        caffeinatePath: resolvedCaffeinatePath,
      }
    : {
        applicable: targetPlatform === "darwin",
        supported: targetPlatform === "darwin" && resolvedCaffeinatePath !== null,
        enabled: targetPlatform === "darwin" && resolvedCaffeinatePath !== null,
        active: false,
        pid: null,
        reason: null,
        workingSessions: 0,
        activeWaits: 0,
        caffeinatePath: resolvedCaffeinatePath,
      };

  const recommendedDaemonUrl = tailscaleDaemonUrl ?? network.baseUrl;
  const recommendedScreenUrl =
    configuredUrl ??
    (screenReady && tailscaleVncUrl
      ? tailscaleVncUrl
      : screenReady && magicDnsVncUrl
        ? magicDnsVncUrl
        : tailscaleVncUrl ?? magicDnsVncUrl);

  const clients = buildClientGuides({
    tailscaleVncUrl,
    magicDnsVncUrl,
    configuredUrl,
    novncHttpsUrl: novnc.tailscaleHttpsUrl,
    screenSharingReady: screenSharing.ready,
    novncReady: novnc.ready,
  });

  const setupHints = buildRemoteSetupHints({
    platform: targetPlatform,
    daemonPort,
    tailscale,
    screenSharing,
    novnc,
    keepAwake,
  });

  const readyForRemotePhone = tailscale.reachable;
  const readyForScreenControl = Boolean(
    configuredUrl || (tailscale.reachable && screenSharing.ready),
  );

  return {
    ok: true,
    checkedAt: nowFn(),
    platform: targetPlatform,
    daemonPort,
    daemonTls,
    network,
    tailscale,
    screenSharing,
    novnc,
    keepAwake,
    recommendedDaemonUrl,
    recommendedScreenUrl,
    readyForRemotePhone,
    readyForScreenControl,
    clients,
    setupHints,
  };
}

export function buildRemoteScreenSetupPlan(
  status: RemoteReadinessStatus,
  options: RemoteScreenSetupPlanOptions = {},
):
  | { readonly ok: true; readonly plan: RemoteScreenSetupPlan }
  | { readonly ok: false; readonly code: "INVALID_BIND_HOST"; readonly message: string } {
  const novncPort = normalizePort(options.novncPort, status.novnc.port, 1024);
  const httpsPort = normalizePort(options.httpsPort, status.novnc.httpsPort, 1024);
  const webArg = formatShellPathToken(status.novnc.novncWebDir ?? "/opt/homebrew/share/novnc");
  const vncTarget = formatHostPort("127.0.0.1", DEFAULT_VNC_PORT);

  let bindHost: string;
  let bindKind: "loopback" | "tailscale";
  if (options.bindHost !== undefined && options.bindHost.trim().length > 0) {
    const validated = validateSafeScreenBindHost(options.bindHost);
    if (!validated.ok) return validated;
    bindHost = validated.host;
    bindKind = validated.kind;
  } else if (options.bindMode === "tailscale") {
    if (!status.tailscale.ipv4) {
      return {
        ok: false,
        code: "INVALID_BIND_HOST",
        message: "Cannot bind websockify to Tailscale IP because no Tailscale IPv4 address (100.64.0.0/10) is active; use loopback mode (127.0.0.1) + Tailscale Serve or connect Tailscale first.",
      };
    }
    const validated = validateSafeScreenBindHost(status.tailscale.ipv4);
    if (!validated.ok) return validated;
    bindHost = validated.host;
    bindKind = validated.kind;
  } else {
    bindHost = "127.0.0.1";
    bindKind = "loopback";
  }

  const command = `websockify --web ${webArg} ${formatHostPort(bindHost, novncPort)} ${vncTarget}`;
  const tailscaleServeCommand = `tailscale serve --bg --https=${String(httpsPort)} http://127.0.0.1:${String(novncPort)}`;
  const novncUrl =
    bindKind === "tailscale"
      ? `http://${bindHost.includes(":") ? `[${bindHost}]` : bindHost}:${String(novncPort)}/vnc.html`
      : status.tailscale.magicDnsName
        ? `https://${status.tailscale.magicDnsName}:${String(httpsPort)}/vnc.html`
        : `http://127.0.0.1:${String(novncPort)}/vnc.html`;

  const directTailscaleCommand =
    status.tailscale.ipv4 && validateSafeScreenBindHost(status.tailscale.ipv4).ok
      ? `websockify --web ${webArg} ${formatHostPort(status.tailscale.ipv4, novncPort)} ${vncTarget}`
      : null;
  const directTailscaleUrl = status.tailscale.ipv4
    ? `http://${status.tailscale.ipv4}:${String(novncPort)}/vnc.html`
    : null;

  const daemonServeCommand = `tailscale serve --bg http://127.0.0.1:${String(status.daemonPort)}`;
  const preferredSaveUrl =
    status.screenSharing.configuredUrl ??
    status.screenSharing.tailscaleVncUrl ??
    status.novnc.tailscaleHttpsUrl ??
    status.screenSharing.magicDnsVncUrl;
  const nodeScreenCommand = preferredSaveUrl
    ? `vibemux node screen local ${preferredSaveUrl}`
    : null;

  const macOsSteps: readonly string[] = [
    "1. Install & sign into Tailscale on your Mac and iPhone/Android (same tailnet).",
    "2. On macOS, open System Settings -> General -> Sharing -> Screen Sharing -> On (allow only your Mac user).",
    "3. Keep Vibemux daemon running with Keep-Awake enabled and publish privately via Tailscale Serve (or VIBEMUX_TOKEN).",
    status.screenSharing.tailscaleVncUrl
      ? `4. Open ${status.screenSharing.tailscaleVncUrl} in Screens 5, Jump Desktop, or RealVNC — or run websockify on 127.0.0.1:${String(novncPort)} behind Tailscale Serve HTTPS for Mobile PWA access.`
      : `4. Once Tailscale connects, open vnc://<tailscale-ip> in Screens 5, Jump Desktop, or RealVNC — or run websockify on 127.0.0.1:${String(novncPort)} behind Tailscale Serve HTTPS.`,
  ];

  const securityNotes: readonly string[] = [
    "Never bind websockify/noVNC to 0.0.0.0 or :: — bind strictly to 127.0.0.1 (with Tailscale Serve HTTPS) or your private Tailscale IP.",
    "Never port-forward TCP 5900 or 6080 on your home router; rely on Tailscale WireGuard encryption.",
    "Keep VIBEMUX_TOKEN set before binding the Vibemux daemon to any non-loopback address.",
  ];

  return {
    ok: true,
    plan: {
      ok: true,
      platform: status.platform,
      tailscaleReady: status.tailscale.reachable,
      screenSharingReady: status.screenSharing.ready,
      novncReady: status.novnc.ready,
      keepAwakeActive: status.keepAwake.active,
      keepAwakeEnabled: status.keepAwake.enabled,
      vncLinks: {
        tailscaleIp: status.screenSharing.tailscaleVncUrl,
        magicDns: status.screenSharing.magicDnsVncUrl,
        configured: status.screenSharing.configuredUrl,
      },
      clients: status.clients,
      websockify: {
        bindHost,
        bindKind,
        port: novncPort,
        httpsPort,
        command,
        tailscaleServeCommand,
        novncUrl,
        directTailscaleCommand,
        directTailscaleUrl,
      },
      daemonServeCommand,
      nodeScreenCommand,
      macOsSteps,
      securityNotes,
      setupHints: status.setupHints,
      status,
    },
  };
}
