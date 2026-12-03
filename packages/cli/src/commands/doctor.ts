import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VIBEMUX_VERSION } from "@vibemux/core";
import { findExecutable } from "@vibemux/daemon";
import {
  assertContainedPath,
  buildAuthHeaders,
  daemonErrorResult,
  defaultDataDir,
  isLoopbackDaemonUrl,
  lstatIfPresent,
  parseHttpUrl,
  resolveDaemonAuth,
  resolveDaemonUrl,
  resolvePidFile,
  type AuthTokenSource,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

const REQUIRED_NODE_MAJOR = 26;
const DEFAULT_BLUEBOX_HEALTH_URL = "http://127.0.0.1:4290/health";
const DAEMON_HEALTH_TIMEOUT_MS = 2_000;
const BLUEBOX_HEALTH_TIMEOUT_MS = 1_500;
const EXPECTED_CLIS = ["claude", "codex", "agy", "opencode", "git", "python3"] as const;
const REQUIRED_CLIS = new Set<string>(["git", "python3"]);

const SKILL_TARGETS = [
  { target: "claude", dir: ".claude" },
  { target: "codex", dir: ".codex" },
  { target: "agents", dir: ".agents" },
] as const;

type CheckStatus = "ok" | "warn" | "fail";
type SkillTarget = (typeof SKILL_TARGETS)[number]["target"];

interface DoctorCheck {
  readonly id: string;
  readonly label: string;
  readonly status: CheckStatus;
  readonly summary: string;
  readonly remediation?: string;
}

interface NodeDiagnostic {
  readonly version: string;
  readonly major: number;
  readonly requiredMajor: number;
  readonly supported: boolean;
}

interface DaemonDiagnostic {
  readonly url: string;
  readonly loopback: boolean;
  readonly reachable: boolean;
  readonly authenticated: boolean;
  readonly authSource: AuthTokenSource;
  readonly service?: string;
  readonly version?: string;
  readonly pid?: number;
  readonly uptimeMs?: number;
  readonly statusCode?: number;
  readonly pidFilePresent: boolean;
}

interface AdminTokenDiagnostic {
  readonly path: string;
  readonly present: boolean;
  readonly regularFile: boolean;
  readonly symlink: boolean;
  readonly contained: boolean;
  readonly mode: string | null;
  readonly modeOk: boolean;
  readonly nonEmpty: boolean;
}

interface CliDiagnostic {
  readonly name: string;
  readonly available: boolean;
  readonly path: string | null;
}

interface EcosystemDiagnostic {
  readonly bluebox: {
    readonly url: string;
    readonly reachable: boolean;
    readonly statusCode?: number;
  };
  readonly nubstack: {
    readonly path: string;
    readonly present: boolean;
    readonly dbPresent: boolean;
  };
}

interface SkillDiagnostic {
  readonly target: SkillTarget;
  readonly path: string;
  readonly installed: boolean;
  readonly symlink: boolean;
}

interface MacosAppDiagnostic {
  readonly applicable: boolean;
  readonly installed: boolean;
  readonly path: string | null;
}

interface DoctorReport {
  readonly ok: boolean;
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly daemonUrl: string;
  readonly dataDir: string;
  readonly summary: {
    readonly ok: number;
    readonly warn: number;
    readonly fail: number;
    readonly total: number;
  };
  readonly node: NodeDiagnostic;
  readonly daemon: DaemonDiagnostic;
  readonly adminToken: AdminTokenDiagnostic;
  readonly clis: readonly CliDiagnostic[];
  readonly ecosystem: EcosystemDiagnostic;
  readonly skills: readonly SkillDiagnostic[];
  readonly macosApp: MacosAppDiagnostic;
  readonly checks: readonly DoctorCheck[];
  readonly remediations: readonly string[];
}

function formatOctalMode(mode: number): string {
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

function formatUptime(uptimeMs: number): string {
  const totalSec = Math.max(0, Math.floor(uptimeMs / 1000));
  if (totalSec < 60) return `${String(totalSec)}s`;
  const mins = Math.floor(totalSec / 60);
  if (mins < 60) return `${String(mins)}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${String(hours)}h${String(remMins)}m`;
}

function inspectNode(): { readonly diagnostic: NodeDiagnostic; readonly check: DoctorCheck } {
  const version = process.versions.node;
  const major = Number.parseInt(version.split(".")[0] ?? "0", 10);
  const safeMajor = Number.isInteger(major) ? major : 0;
  const supported = safeMajor >= REQUIRED_NODE_MAJOR;
  const diagnostic: NodeDiagnostic = {
    version,
    major: safeMajor,
    requiredMajor: REQUIRED_NODE_MAJOR,
    supported,
  };
  const check: DoctorCheck = supported
    ? {
        id: "node",
        label: "Node.js",
        status: "ok",
        summary: `v${version} (>=${String(REQUIRED_NODE_MAJOR)} required)`,
      }
    : {
        id: "node",
        label: "Node.js",
        status: "fail",
        summary: `v${version} (requires Node >=${String(REQUIRED_NODE_MAJOR)})`,
        remediation: `Install Node ${String(REQUIRED_NODE_MAJOR)}+ (see .nvmrc) and put it first on PATH.`,
      };
  return { diagnostic, check };
}

function inspectAdminToken(dataDir: string): { readonly diagnostic: AdminTokenDiagnostic; readonly check: DoctorCheck } {
  const tokenPath = path.join(dataDir, "admin.token");
  let dataDirStat: fs.Stats | undefined;
  let tokenStat: fs.Stats | undefined;
  try {
    dataDirStat = lstatIfPresent(dataDir);
    tokenStat = lstatIfPresent(tokenPath);
  } catch {
    tokenStat = undefined;
  }

  if (!tokenStat) {
    const diagnostic: AdminTokenDiagnostic = {
      path: tokenPath,
      present: false,
      regularFile: false,
      symlink: false,
      contained: false,
      mode: null,
      modeOk: false,
      nonEmpty: false,
    };
    return {
      diagnostic,
      check: {
        id: "admin_token",
        label: "Admin Token",
        status: "warn",
        summary: `not present at ${tokenPath} (optional for loopback-only daemon)`,
        remediation: `For 0.0.0.0/LAN/Tailscale daemon auth, create ${tokenPath} with mode 0600.`,
      },
    };
  }

  const symlink = tokenStat.isSymbolicLink() || Boolean(dataDirStat?.isSymbolicLink());
  const regularFile = !symlink && tokenStat.isFile();
  let contained = false;
  if (regularFile && dataDirStat?.isDirectory()) {
    try {
      assertContainedPath(tokenPath, dataDir, "admin token file");
      contained = true;
    } catch {
      contained = false;
    }
  }
  const mode = formatOctalMode(tokenStat.mode);
  const modeOk = process.platform === "win32" ? regularFile && contained : regularFile && contained && (tokenStat.mode & 0o777) === 0o600;
  const nonEmpty = regularFile && tokenStat.size > 0;
  const diagnostic: AdminTokenDiagnostic = {
    path: tokenPath,
    present: true,
    regularFile,
    symlink,
    contained,
    mode,
    modeOk,
    nonEmpty,
  };

  if (symlink || !regularFile || !contained) {
    return {
      diagnostic,
      check: {
        id: "admin_token",
        label: "Admin Token",
        status: "fail",
        summary: `unsafe symlink or non-regular file at ${tokenPath} (auto-discovery refused)`,
        remediation: `Remove ${tokenPath} and write a regular mode 0600 token file inside ${dataDir}.`,
      },
    };
  }
  if (!nonEmpty) {
    return {
      diagnostic,
      check: {
        id: "admin_token",
        label: "Admin Token",
        status: "warn",
        summary: `empty file at ${tokenPath}`,
        remediation: `Populate ${tokenPath} with a high-entropy token and chmod 600.`,
      },
    };
  }
  if (!modeOk) {
    return {
      diagnostic,
      check: {
        id: "admin_token",
        label: "Admin Token",
        status: "warn",
        summary: `present at ${tokenPath} with mode ${mode} (expected 0600)`,
        remediation: `Run: chmod 600 ${tokenPath}`,
      },
    };
  }
  return {
    diagnostic,
    check: {
      id: "admin_token",
      label: "Admin Token",
      status: "ok",
      summary: `present at ${tokenPath} (mode ${mode})`,
    },
  };
}

async function inspectDaemon(options: {
  readonly baseUrl: string;
  readonly dataDir: string;
  readonly token?: string;
}): Promise<{ readonly diagnostic: DaemonDiagnostic; readonly check: DoctorCheck }> {
  const { baseUrl, dataDir, token } = options;
  const loopback = isLoopbackDaemonUrl(baseUrl);
  const auth = resolveDaemonAuth({ token, baseUrl, dataDir });
  const headers = buildAuthHeaders(token, { baseUrl, dataDir });
  let pidFilePresent: boolean;
  try {
    const pidStat = lstatIfPresent(resolvePidFile(dataDir));
    pidFilePresent = Boolean(pidStat && !pidStat.isSymbolicLink() && pidStat.isFile());
  } catch {
    pidFilePresent = false;
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/health`, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      redirect: "error",
      signal: AbortSignal.timeout(DAEMON_HEALTH_TIMEOUT_MS),
    });
  } catch {
    const diagnostic: DaemonDiagnostic = {
      url: baseUrl,
      loopback,
      reachable: false,
      authenticated: false,
      authSource: auth.source,
      pidFilePresent,
    };
    return {
      diagnostic,
      check: {
        id: "daemon",
        label: "Daemon",
        status: "warn",
        summary: `not reachable at ${baseUrl}`,
        remediation: 'Start the daemon with "vibemux daemon start" (or "pnpm cli daemon start").',
      },
    };
  }

  let parsedBody: Record<string, unknown> | undefined;
  try {
    const raw: unknown = await response.json();
    if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
      parsedBody = raw as Record<string, unknown>;
    }
  } catch {
    parsedBody = undefined;
  }

  if (response.status === 401 || response.status === 403) {
    const diagnostic: DaemonDiagnostic = {
      url: baseUrl,
      loopback,
      reachable: true,
      authenticated: false,
      authSource: auth.source,
      statusCode: response.status,
      pidFilePresent,
    };
    return {
      diagnostic,
      check: {
        id: "daemon",
        label: "Daemon",
        status: "fail",
        summary: `reachable at ${baseUrl} but rejected credentials (HTTP ${String(response.status)})`,
        remediation: loopback
          ? `Ensure ${path.join(dataDir, "admin.token")} matches the running daemon token or export VIBEMUX_TOKEN.`
          : "Export VIBEMUX_TOKEN or pass --token for non-loopback daemon access.",
      },
    };
  }

  if (!response.ok || parsedBody?.ok !== true || parsedBody.service !== "vibemux-daemon") {
    const diagnostic: DaemonDiagnostic = {
      url: baseUrl,
      loopback,
      reachable: true,
      authenticated: response.ok,
      authSource: auth.source,
      statusCode: response.status,
      pidFilePresent,
    };
    return {
      diagnostic,
      check: {
        id: "daemon",
        label: "Daemon",
        status: "warn",
        summary: `unexpected response from ${baseUrl}/api/health (HTTP ${String(response.status)})`,
        remediation: `Verify that vibemux-daemon is bound to ${baseUrl}.`,
      },
    };
  }

  const version = typeof parsedBody.version === "string" ? parsedBody.version : undefined;
  const pid = typeof parsedBody.pid === "number" && Number.isSafeInteger(parsedBody.pid) ? parsedBody.pid : undefined;
  const uptimeMs =
    typeof parsedBody.uptimeMs === "number" && Number.isFinite(parsedBody.uptimeMs) ? parsedBody.uptimeMs : undefined;
  const diagnostic: DaemonDiagnostic = {
    url: baseUrl,
    loopback,
    reachable: true,
    authenticated: true,
    authSource: auth.source,
    service: "vibemux-daemon",
    ...(version !== undefined ? { version } : {}),
    ...(pid !== undefined ? { pid } : {}),
    ...(uptimeMs !== undefined ? { uptimeMs } : {}),
    statusCode: response.status,
    pidFilePresent,
  };
  const detailsParts = [
    version ? `v${version}` : undefined,
    pid !== undefined ? `pid ${String(pid)}` : undefined,
    uptimeMs !== undefined ? `up ${formatUptime(uptimeMs)}` : undefined,
    auth.source !== "none" ? `auth:${auth.source}` : undefined,
  ].filter((part): part is string => part !== undefined);
  return {
    diagnostic,
    check: {
      id: "daemon",
      label: "Daemon",
      status: "ok",
      summary: `reachable at ${baseUrl}${detailsParts.length > 0 ? ` (${detailsParts.join(", ")})` : ""}`,
    },
  };
}

function inspectClis(): { readonly diagnostic: readonly CliDiagnostic[]; readonly check: DoctorCheck } {
  const diagnostic: readonly CliDiagnostic[] = EXPECTED_CLIS.map((name) => {
    const resolved = findExecutable(name);
    return { name, available: resolved !== undefined, path: resolved ?? null };
  });
  const missing = diagnostic.filter((item) => !item.available).map((item) => item.name);
  const missingRequired = missing.filter((name) => REQUIRED_CLIS.has(name));
  const found = diagnostic.filter((item) => item.available).map((item) => item.name);

  if (missingRequired.length > 0) {
    return {
      diagnostic,
      check: {
        id: "clis",
        label: "CLIs",
        status: "fail",
        summary: `missing required tool(s): ${missingRequired.join(", ")} (found: ${found.join(", ") || "none"})`,
        remediation: `Install required CLI(s): ${missingRequired.join(", ")}.`,
      },
    };
  }
  if (missing.length > 0) {
    return {
      diagnostic,
      check: {
        id: "clis",
        label: "CLIs",
        status: "warn",
        summary: `found: ${found.join(", ")}; missing optional: ${missing.join(", ")}`,
        remediation: `Install official CLI(s) if needed: ${missing.join(", ")}.`,
      },
    };
  }
  return {
    diagnostic,
    check: {
      id: "clis",
      label: "CLIs",
      status: "ok",
      summary: `${found.join(", ")} all detected`,
    },
  };
}

async function inspectEcosystem(
  homeDir: string,
  blueboxUrl: string,
): Promise<{ readonly diagnostic: EcosystemDiagnostic; readonly check: DoctorCheck }> {
  let blueboxReachable: boolean;
  let blueboxStatus: number | undefined;
  try {
    const res = await fetch(blueboxUrl, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(BLUEBOX_HEALTH_TIMEOUT_MS),
    });
    blueboxStatus = res.status;
    await res.body?.cancel().catch(() => undefined);
    blueboxReachable = res.ok;
  } catch {
    blueboxReachable = false;
  }

  const nubstackPath = path.join(homeDir, ".nubstack");
  let nubstackPresent: boolean;
  let nubstackDbPresent = false;
  try {
    const stat = lstatIfPresent(nubstackPath);
    nubstackPresent = Boolean(stat?.isDirectory());
  } catch {
    nubstackPresent = false;
  }
  if (nubstackPresent) {
    try {
      nubstackDbPresent = Boolean(lstatIfPresent(path.join(nubstackPath, "nubstack.db"))?.isFile());
    } catch {
      nubstackDbPresent = false;
    }
  }

  const diagnostic: EcosystemDiagnostic = {
    bluebox: {
      url: blueboxUrl,
      reachable: blueboxReachable,
      ...(blueboxStatus !== undefined ? { statusCode: blueboxStatus } : {}),
    },
    nubstack: {
      path: nubstackPath,
      present: nubstackPresent,
      dbPresent: nubstackDbPresent,
    },
  };

  const blueboxLabel = blueboxReachable ? "bluebox reachable" : "bluebox offline";
  const nubstackLabel = nubstackPresent
    ? nubstackDbPresent
      ? "nubstack vault ready"
      : "nubstack dir present"
    : "nubstack vault absent";
  const missingHints: string[] = [];
  if (!blueboxReachable) {
    missingHints.push(`Start Bluebox (${blueboxUrl}) if voice/phone integration is desired.`);
  }
  if (!nubstackPresent) {
    missingHints.push(`Initialize Nubstack vault (${nubstackPath}) if memory/vault sync is desired.`);
  }
  return {
    diagnostic,
    check: {
      id: "ecosystem",
      label: "Ecosystem",
      status: blueboxReachable && nubstackPresent ? "ok" : "warn",
      summary: `${blueboxLabel}; ${nubstackLabel}`,
      ...(missingHints.length > 0 ? { remediation: missingHints.join(" ") } : {}),
    },
  };
}

function inspectSkills(homeDir: string): { readonly diagnostic: readonly SkillDiagnostic[]; readonly check: DoctorCheck } {
  const diagnostic: readonly SkillDiagnostic[] = SKILL_TARGETS.map(({ target, dir }) => {
    const skillPath = path.join(homeDir, dir, "skills", "vibemux", "SKILL.md");
    let stat: fs.Stats | undefined;
    try {
      stat = lstatIfPresent(skillPath);
    } catch {
      stat = undefined;
    }
    const symlink = Boolean(stat?.isSymbolicLink());
    const installed = stat !== undefined && (symlink ? fs.existsSync(skillPath) : stat.isFile());
    return { target, path: skillPath, installed, symlink };
  });

  const installedTargets = diagnostic.filter((entry) => entry.installed).map((entry) => entry.target);
  const missingTargets = diagnostic.filter((entry) => !entry.installed).map((entry) => entry.target);

  if (missingTargets.length === 0) {
    return {
      diagnostic,
      check: {
        id: "skills",
        label: "Agent Skills",
        status: "ok",
        summary: `SKILL.md installed for ${installedTargets.join(", ")}`,
      },
    };
  }
  return {
    diagnostic,
    check: {
      id: "skills",
      label: "Agent Skills",
      status: "warn",
      summary: `installed: ${installedTargets.join(", ") || "none"}; missing: ${missingTargets.join(", ")}`,
      remediation: 'Install global SKILL.md links with "vibemux skill setup" (or "pnpm cli skill setup").',
    },
  };
}

function inspectMacosApp(homeDir: string, customHome: boolean): { readonly diagnostic: MacosAppDiagnostic; readonly check: DoctorCheck } {
  if (process.platform !== "darwin") {
    return {
      diagnostic: { applicable: false, installed: false, path: null },
      check: {
        id: "macos_app",
        label: "macOS App",
        status: "ok",
        summary: `not applicable on ${process.platform}`,
      },
    };
  }
  const candidates = customHome
    ? [path.join(homeDir, "Applications", "Vibemux.app")]
    : [path.join(homeDir, "Applications", "Vibemux.app"), "/Applications/Vibemux.app"];

  for (const appPath of candidates) {
    try {
      if (fs.existsSync(path.join(appPath, "Contents", "Info.plist"))) {
        return {
          diagnostic: { applicable: true, installed: true, path: appPath },
          check: {
            id: "macos_app",
            label: "macOS App",
            status: "ok",
            summary: `installed at ${appPath}`,
          },
        };
      }
    } catch {
      continue;
    }
  }
  return {
    diagnostic: { applicable: true, installed: false, path: null },
    check: {
      id: "macos_app",
      label: "macOS App",
      status: "warn",
      summary: `not installed at ${path.join(homeDir, "Applications", "Vibemux.app")}`,
      remediation: "Build and install native macOS app with: apps/apple/scripts/build-app.sh release",
    },
  };
}

function statusBadge(status: CheckStatus): string {
  switch (status) {
    case "ok":
      return "[OK]  ";
    case "warn":
      return "[WARN]";
    case "fail":
      return "[FAIL]";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function formatDoctorLines(report: DoctorReport): readonly string[] {
  const idWidth = Math.max(...report.checks.map((c) => c.id.length)) + 2;
  const lines = [
    `vibemux doctor v${report.version} (${report.platform})  ok:${String(report.summary.ok)}  warn:${String(report.summary.warn)}  fail:${String(report.summary.fail)}`,
    ...report.checks.map((check) => `  ${statusBadge(check.status)} ${check.id.padEnd(idWidth)}${check.summary}`),
  ];
  if (report.remediations.length > 0) {
    lines.push("", "Next steps:");
    for (const hint of report.remediations) {
      lines.push(`  - ${hint}`);
    }
  }
  return lines;
}

export const doctorCommand = defineCommand({
  name: "doctor",
  summary: "Diagnose Node runtime, daemon reachability, admin.token permissions, CLIs, ecosystem services, skills, and macOS app",
  usage: "pnpm cli doctor [--url <daemonUrl>] [--data-dir ~/.vibemux] [--home <dir>] [--bluebox-url <url>] [--token <token>] [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL (default http://127.0.0.1:4390)" },
    "data-dir": { kind: "string", description: "Vibemux data directory (default VIBEMUX_HOME or ~/.vibemux)" },
    home: { kind: "string", description: "Home directory for skill, Nubstack vault, and macOS app checks" },
    "bluebox-url": { kind: "string", description: "Bluebox health endpoint URL (default http://127.0.0.1:4290/health)" },
    token: { kind: "string", description: "Optional Bearer token override for daemon health probe" },
  },
  run: async ({ flags }, ctx) => {
    let daemonUrl: string;
    try {
      daemonUrl = resolveDaemonUrl({ url: flags.url });
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }

    const rawBlueboxUrl = flags["bluebox-url"] ?? DEFAULT_BLUEBOX_HEALTH_URL;
    const checkedBluebox = parseHttpUrl(rawBlueboxUrl, "bluebox URL", { allowPath: true, allowQuery: false });
    if (!checkedBluebox.ok) {
      return { ok: false, message: checkedBluebox.message, exitCode: 2 };
    }

    const customHome = Boolean(flags.home?.trim());
    const homeDir = customHome ? path.resolve(ctx.cwd, flags.home ?? "") : os.homedir();
    const dataDir = flags["data-dir"]?.trim() ? path.resolve(ctx.cwd, flags["data-dir"].trim()) : defaultDataDir();

    const nodeResult = inspectNode();
    const tokenResult = inspectAdminToken(dataDir);
    const cliResult = inspectClis();
    const skillResult = inspectSkills(homeDir);
    const macosAppResult = inspectMacosApp(homeDir, customHome);

    const [daemonResult, ecosystemResult] = await Promise.all([
      inspectDaemon({ baseUrl: daemonUrl, dataDir, token: flags.token }),
      inspectEcosystem(homeDir, checkedBluebox.url),
    ]);

    const checks: readonly DoctorCheck[] = [
      nodeResult.check,
      daemonResult.check,
      tokenResult.check,
      cliResult.check,
      ecosystemResult.check,
      skillResult.check,
      macosAppResult.check,
    ];

    const okCount = checks.filter((c) => c.status === "ok").length;
    const warnCount = checks.filter((c) => c.status === "warn").length;
    const failCount = checks.filter((c) => c.status === "fail").length;
    const remediations = checks
      .map((c) => c.remediation)
      .filter((hint): hint is string => typeof hint === "string" && hint.length > 0);

    const report: DoctorReport = {
      ok: failCount === 0,
      version: VIBEMUX_VERSION,
      platform: process.platform,
      daemonUrl,
      dataDir,
      summary: {
        ok: okCount,
        warn: warnCount,
        fail: failCount,
        total: checks.length,
      },
      node: nodeResult.diagnostic,
      daemon: daemonResult.diagnostic,
      adminToken: tokenResult.diagnostic,
      clis: cliResult.diagnostic,
      ecosystem: ecosystemResult.diagnostic,
      skills: skillResult.diagnostic,
      macosApp: macosAppResult.diagnostic,
      checks,
      remediations,
    };

    return { ok: true, data: report, lines: formatDoctorLines(report) };
  },
});
