// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import path from "node:path";
import {
  DEFAULT_NOVNC_HTTPS_PORT,
  DEFAULT_NOVNC_PORT,
  buildRemoteScreenSetupPlan,
  probeRemoteReadiness,
  validateSafeScreenBindHost,
  type RemoteReadinessStatus,
  type RemoteScreenSetupPlan,
} from "@vibemux/daemon";
import {
  buildAuthHeaders,
  daemonErrorResult,
  defaultDataDir,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand, type CommandResult } from "../runner.ts";

const REMOTE_STATUS_FETCH_TIMEOUT_MS = 3_000;

function parseBoundedPortFlag(
  raw: string | undefined,
  flagName: string,
  min: number,
  max: number,
): { readonly ok: true; readonly value: number | undefined } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, value: undefined };
  const trimmed = raw.trim();
  if (!/^\d{1,5}$/.test(trimmed)) {
    return { ok: false, message: `Invalid --${flagName} "${raw}". Expected an integer between ${String(min)} and ${String(max)}.` };
  }
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(num) || num < min || num > max) {
    return { ok: false, message: `Invalid --${flagName} "${raw}". Expected an integer between ${String(min)} and ${String(max)}.` };
  }
  return { ok: true, value: num };
}

function parsePortFromUrl(rawUrl: string): { readonly port: number; readonly tls: boolean } {
  try {
    const parsed = new URL(rawUrl);
    const tls = parsed.protocol === "https:";
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : tls ? 443 : 80;
    return {
      port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 4390,
      tls,
    };
  } catch {
    return { port: 4390, tls: false };
  }
}

async function tryFetchDaemonRemoteStatus(options: {
  readonly baseUrl: string;
  readonly dataDir: string;
  readonly token?: string;
  readonly novncPort?: number;
  readonly httpsPort?: number;
}): Promise<RemoteReadinessStatus | null> {
  const headers = buildAuthHeaders(options.token, { baseUrl: options.baseUrl, dataDir: options.dataDir });
  const params = new URLSearchParams();
  if (options.novncPort !== undefined) params.set("port", String(options.novncPort));
  if (options.httpsPort !== undefined) params.set("httpsPort", String(options.httpsPort));
  const query = params.toString();
  try {
    const res = await fetch(`${options.baseUrl}/api/remote/status${query ? `?${query}` : ""}`, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      redirect: "error",
      signal: AbortSignal.timeout(REMOTE_STATUS_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const parsed: unknown = await res.json().catch(() => null);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed) ||
      (parsed as Record<string, unknown>).ok !== true
    ) {
      return null;
    }
    return parsed as RemoteReadinessStatus;
  } catch {
    return null;
  }
}

function formatRemoteStatusLines(status: RemoteReadinessStatus, source: "daemon" | "local-probe"): readonly string[] {
  const ts = status.tailscale;
  const screen = status.screenSharing;
  const novnc = status.novnc;
  const ka = status.keepAwake;
  const tsLabel = ts.running
    ? `running (${ts.magicDnsName ?? ts.ipv4 ?? "tailnet"})`
    : ts.reachable
      ? `interface active (${ts.ipv4 ?? ts.magicDnsName ?? "tailnet"})`
      : ts.installed
        ? `installed (${ts.backendState ?? "not connected"})`
        : "not installed";
  const screenLabel = !screen.applicable
    ? screen.portOpen
      ? `port :${String(screen.port)} open`
      : "non-macOS host"
    : screen.ready
      ? `ready (port ${String(screen.port)}=${screen.portOpen ? "open" : "closed"}, launchd=${screen.launchdLoaded ? "loaded" : "off"}, process=${screen.processRunning ? "running" : "idle"})`
      : "not active (port 5900 closed)";
  const kaLabel = !ka.applicable
    ? "n/a (macOS only)"
    : !ka.supported
      ? "unsupported"
      : ka.active
        ? `active${ka.reason ? ` (${ka.reason})` : ""}`
        : ka.enabled
          ? "standby (engages while sessions run)"
          : "disabled";
  const novncLabel = novnc.ready
    ? `ready (websockify + noVNC at ${novnc.novncWebDir ?? "-"})`
    : `optional (websockify=${novnc.websockifyAvailable ? "yes" : "no"}, novnc=${novnc.novncAvailable ? "yes" : "no"})`;

  const lines = [
    `vibemux remote status (${source}, ${status.platform})`,
    `  tailscale:      ${tsLabel}`,
    ...(ts.ipv4 ? [`  tailscale ipv4: ${ts.ipv4}${ts.magicDnsName ? `  magicdns=${ts.magicDnsName}` : ""}`] : []),
    `  daemon url:     ${status.recommendedDaemonUrl}`,
    `  screen sharing: ${screenLabel}`,
    `  screen url:     ${status.recommendedScreenUrl ?? "(unavailable — connect Tailscale or set via vibemux node screen)"}`,
    `  novnc/bridge:   ${novncLabel}`,
    `  keep-awake:     ${kaLabel}`,
    `  phone ready:    ${status.readyForRemotePhone ? "yes" : "no"}  screen ready: ${status.readyForScreenControl ? "yes" : "no"}`,
  ];
  if (status.setupHints.length > 0) {
    lines.push("", "Setup hints:");
    for (const hint of status.setupHints) {
      lines.push(`  - [${hint.severity}] ${hint.title}: ${hint.detail}`);
      if (hint.command) {
        lines.push(`    $ ${hint.command}`);
      }
    }
  }
  return lines;
}

function formatScreenSetupLines(plan: RemoteScreenSetupPlan): readonly string[] {
  const lines = [
    `vibemux remote screen-setup (${plan.platform})`,
    `  tailscale:      ${plan.tailscaleReady ? "ready" : "not ready"}`,
    `  screen sharing: ${plan.screenSharingReady ? "ready (:5900)" : "not active"}`,
    `  keep-awake:     ${plan.keepAwakeActive ? "active" : plan.keepAwakeEnabled ? "standby" : "disabled"}`,
    "",
    "Tailscale-only VNC links (Screens 5 / Jump Desktop / RealVNC):",
    `  tailscale ip:   ${plan.vncLinks.tailscaleIp ?? "(connect Tailscale first -> vnc://<tailscale-ip>)"}`,
    ...(plan.vncLinks.magicDns ? [`  magicdns:       ${plan.vncLinks.magicDns}`] : []),
    ...(plan.vncLinks.configured ? [`  configured:     ${plan.vncLinks.configured}`] : []),
    "",
    `Safe websockify + noVNC (strictly bound to ${plan.websockify.bindHost}, NEVER 0.0.0.0):`,
    `  $ ${plan.websockify.command}`,
    ...(plan.websockify.bindKind === "loopback"
      ? [
          `  $ ${plan.websockify.tailscaleServeCommand}`,
          `  browser url:    ${plan.websockify.novncUrl}`,
        ]
      : [`  browser url:    ${plan.websockify.novncUrl}`]),
    ...(plan.websockify.bindKind === "loopback" && plan.websockify.directTailscaleCommand
      ? [
          "",
          "Alternative direct Tailscale-IP bound websockify:",
          `  $ ${plan.websockify.directTailscaleCommand}`,
          ...(plan.websockify.directTailscaleUrl ? [`  tailscale url:  ${plan.websockify.directTailscaleUrl}`] : []),
        ]
      : []),
    "",
    "Publish Vibemux daemon privately via Tailscale Serve:",
    `  $ ${plan.daemonServeCommand}`,
    ...(plan.nodeScreenCommand
      ? ["", "Save screen URL to local node for 1-tap Mobile PWA launch:", `  $ ${plan.nodeScreenCommand}`]
      : []),
    "",
    "Always-On Phone-to-Mac steps:",
    ...plan.macOsSteps.map((step) => `  ${step}`),
    "",
    "Security rails:",
    ...plan.securityNotes.map((note) => `  - ${note}`),
  ];
  return lines;
}

export const remoteCommand = defineCommand({
  name: "remote",
  summary: "Inspect Tailscale, macOS Screen Sharing, noVNC, and Keep-Awake readiness and generate safe remote screen setup commands",
  usage:
    "pnpm cli remote <status | screen-setup [--bind loopback|tailscale] [--bind-host <ip>] [--novnc-port 6080] [--https-port 6443]> [--url <daemonUrl>] [--data-dir ~/.vibemux] [--json]",
  flags: {
    bind: { kind: "string", description: "websockify bind mode for screen-setup: loopback (default) or tailscale" },
    "bind-host": { kind: "string", description: "Explicit bind IP for websockify (127.0.0.1, ::1, or Tailscale IP; 0.0.0.0 refused)" },
    "novnc-port": { kind: "string", description: `Local websockify/noVNC port (default ${String(DEFAULT_NOVNC_PORT)})` },
    "https-port": { kind: "string", description: `Tailscale Serve HTTPS port for noVNC (default ${String(DEFAULT_NOVNC_HTTPS_PORT)})` },
    port: { kind: "string", description: "Daemon port override when running offline probe" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    "data-dir": { kind: "string", description: "Vibemux data directory (default VIBEMUX_HOME or ~/.vibemux)" },
    token: { kind: "string", description: "Optional Bearer token override for daemon API" },
  },
  run: async ({ flags, positionals }, ctx): Promise<CommandResult> => {
    const subcommand = positionals[0] ?? "status";
    if (subcommand !== "status" && subcommand !== "screen-setup") {
      return {
        ok: false,
        message: `Unknown remote subcommand "${subcommand}". Expected "status" or "screen-setup".`,
        exitCode: 2,
      };
    }

    const novncPortParsed = parseBoundedPortFlag(flags["novnc-port"], "novnc-port", 1024, 65535);
    if (!novncPortParsed.ok) return { ok: false, message: novncPortParsed.message, exitCode: 2 };
    const httpsPortParsed = parseBoundedPortFlag(flags["https-port"], "https-port", 1024, 65535);
    if (!httpsPortParsed.ok) return { ok: false, message: httpsPortParsed.message, exitCode: 2 };
    const daemonPortParsed = parseBoundedPortFlag(flags.port, "port", 1, 65535);
    if (!daemonPortParsed.ok) return { ok: false, message: daemonPortParsed.message, exitCode: 2 };

    const rawBindMode = flags.bind?.trim().toLowerCase();
    if (rawBindMode && rawBindMode !== "loopback" && rawBindMode !== "tailscale") {
      return {
        ok: false,
        message: `Invalid --bind "${rawBindMode}". Expected "loopback" or "tailscale".`,
        exitCode: 2,
      };
    }
    const rawBindHost = flags["bind-host"]?.trim();
    if (rawBindHost !== undefined && rawBindHost.length > 0) {
      const checkedHost = validateSafeScreenBindHost(rawBindHost);
      if (!checkedHost.ok) {
        return {
          ok: false,
          message: checkedHost.message,
          data: { code: checkedHost.code },
          exitCode: 2,
        };
      }
    }

    let baseUrl: string;
    try {
      baseUrl = resolveDaemonUrl({ url: flags.url });
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }

    const dataDir = flags["data-dir"]?.trim() ? path.resolve(ctx.cwd, flags["data-dir"].trim()) : defaultDataDir();
    const daemonStatus = await tryFetchDaemonRemoteStatus({
      baseUrl,
      dataDir,
      ...(flags.token ? { token: flags.token } : {}),
      ...(novncPortParsed.value !== undefined ? { novncPort: novncPortParsed.value } : {}),
      ...(httpsPortParsed.value !== undefined ? { httpsPort: httpsPortParsed.value } : {}),
    });

    const source: "daemon" | "local-probe" = daemonStatus ? "daemon" : "local-probe";
    const parsedFromUrl = parsePortFromUrl(baseUrl);
    const status: RemoteReadinessStatus =
      daemonStatus ??
      (await probeRemoteReadiness({
        port: daemonPortParsed.value ?? parsedFromUrl.port,
        tls: parsedFromUrl.tls,
        ...(novncPortParsed.value !== undefined ? { novncPort: novncPortParsed.value } : {}),
        ...(httpsPortParsed.value !== undefined ? { httpsPort: httpsPortParsed.value } : {}),
      }));

    if (subcommand === "status") {
      return {
        ok: true,
        data: { ...status, source },
        lines: formatRemoteStatusLines(status, source),
      };
    }

    const built = buildRemoteScreenSetupPlan(status, {
      ...(rawBindMode === "loopback" || rawBindMode === "tailscale" ? { bindMode: rawBindMode } : {}),
      ...(rawBindHost ? { bindHost: rawBindHost } : {}),
      ...(novncPortParsed.value !== undefined ? { novncPort: novncPortParsed.value } : {}),
      ...(httpsPortParsed.value !== undefined ? { httpsPort: httpsPortParsed.value } : {}),
    });
    if (!built.ok) {
      return {
        ok: false,
        message: built.message,
        data: { code: built.code },
        exitCode: 2,
      };
    }
    return {
      ok: true,
      data: { ...built.plan, source },
      lines: formatScreenSetupLines(built.plan),
    };
  },
});
