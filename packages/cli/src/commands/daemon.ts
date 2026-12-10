import { randomBytes } from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { VIBEMUX_VERSION } from "@vibemux/core";
import { HOST_TLS_CERT_FILE, HOST_TLS_DIR_NAME, parseTlsEnvFlag, startDaemonServer, type ControlPlaneSnapshot } from "@vibemux/daemon";
import {
  DEFAULT_DAEMON_PORT,
  assertContainedPath,
  buildAuthHeaders,
  daemonErrorResult,
  daemonRequest,
  defaultDataDir,
  isProcessAlive,
  lstatIfPresent,
  parseIntegerFlag,
  pauseMs,
  resolveDaemonUrl,
  resolvePidFile,
} from "../client.ts";
import { defineCommand, type CommandResult } from "../runner.ts";

interface DaemonHealthResponse {
  readonly ok: boolean;
  readonly service: string;
  readonly version: string;
  readonly pid: number;
  readonly uptimeMs: number;
  readonly tls?: boolean;
  readonly tlsFingerprintSha256?: string;
}

interface DaemonPidRecord {
  readonly pid: number;
  readonly host: string;
  readonly port: number;
  readonly startedAt: number;
  readonly tls?: boolean;
}

function assertNonSymlinkPidFile(pidFile: string, dataDir: string): void {
  const existing = lstatIfPresent(pidFile);
  if (existing?.isSymbolicLink()) {
    throw new Error(`Refusing symlink PID file at ${pidFile}.`);
  }
  if (fs.existsSync(dataDir)) {
    assertContainedPath(pidFile, dataDir, "daemon PID file");
  }
}

function readPidRecord(pidFile: string, dataDir: string): DaemonPidRecord | undefined {
  const stat = lstatIfPresent(pidFile);
  if (!stat) return undefined;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing unsafe PID file at ${pidFile}.`);
  }
  assertContainedPath(pidFile, dataDir, "daemon PID file");
  const raw = fs.readFileSync(pidFile, "utf8").trim();
  if (raw.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const rec = parsed as Record<string, unknown>;
    const pid = rec.pid;
    const host = rec.host;
    const port = rec.port;
    const startedAt = rec.startedAt;
    if (
      typeof pid === "number" &&
      Number.isSafeInteger(pid) &&
      pid > 0 &&
      typeof host === "string" &&
      host.trim().length > 0 &&
      typeof port === "number" &&
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535 &&
      typeof startedAt === "number" &&
      Number.isFinite(startedAt)
    ) {
      const tls = rec.tls === true ? true : undefined;
      return { pid, host, port, startedAt, ...(tls !== undefined ? { tls } : {}) };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function writePidRecordAtomically(pidFile: string, dataDir: string, record: DaemonPidRecord): void {
  assertNonSymlinkPidFile(pidFile, dataDir);
  const tmpPath = `${pidFile}.${String(process.pid)}.${randomBytes(6).toString("hex")}.tmp`;
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW;
  const fd = fs.openSync(tmpPath, flags, 0o600);
  try {
    fs.writeFileSync(fd, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error: unknown) {
    fs.closeSync(fd);
    fs.rmSync(tmpPath, { force: true });
    throw error;
  }
  fs.closeSync(fd);
  try {
    assertNonSymlinkPidFile(pidFile, dataDir);
    fs.renameSync(tmpPath, pidFile);
  } catch (error: unknown) {
    fs.rmSync(tmpPath, { force: true });
    throw error;
  }
}

function removePidIfOwned(pidFile: string, dataDir: string, expectedPid: number): void {
  try {
    const current = readPidRecord(pidFile, dataDir);
    if (current?.pid === expectedPid) {
      fs.rmSync(pidFile, { force: true });
    }
  } catch {
    return;
  }
}

function probeHostForRecord(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (normalized === "0.0.0.0") return "127.0.0.1";
  if (normalized === "::" || normalized === "[::]") return "::1";
  return host;
}

function probeLocalHttpsHealth(
  host: string,
  port: number,
  dataDir: string | undefined,
  token: string | undefined,
): Promise<DaemonHealthResponse | undefined> {
  if (!dataDir) return Promise.resolve(undefined);
  const certPath = path.join(dataDir, HOST_TLS_DIR_NAME, HOST_TLS_CERT_FILE);
  let caPem: string;
  try {
    const stat = lstatIfPresent(certPath);
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) return Promise.resolve(undefined);
    const safePath = assertContainedPath(certPath, dataDir, "daemon TLS cert");
    caPem = fs.readFileSync(safePath, "utf8");
  } catch {
    return Promise.resolve(undefined);
  }
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const baseUrl = `https://${formattedHost}:${String(port)}`;
  const headers = {
    accept: "application/json",
    ...buildAuthHeaders(token, { baseUrl, dataDir }),
  };
  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (value: DaemonHealthResponse | undefined): void => {
      if (settled) return;
      settled = true;
      resolveProbe(value);
    };
    const req = https.request(
      {
        host,
        port,
        path: "/api/health",
        method: "GET",
        ca: caPem,
        headers,
        timeout: 3000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.once("error", () => finish(undefined));
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            finish(undefined);
            return;
          }
          try {
            finish(JSON.parse(Buffer.concat(chunks).toString("utf8")) as DaemonHealthResponse);
          } catch {
            finish(undefined);
          }
        });
      },
    );
    req.once("error", () => finish(undefined));
    req.once("timeout", () => {
      req.destroy();
      finish(undefined);
    });
    req.end();
  });
}

async function verifyLiveDaemonRecord(record: DaemonPidRecord, token?: string, dataDir?: string): Promise<boolean> {
  if (!isProcessAlive(record.pid)) return false;
  try {
    const probeHost = probeHostForRecord(record.host);
    if (record.tls === true) {
      const health = await probeLocalHttpsHealth(probeHost, record.port, dataDir, token);
      return health !== undefined && health.ok && health.service === "vibemux-daemon" && health.pid === record.pid;
    }
    const baseUrl = resolveDaemonUrl({ host: probeHost, port: record.port });
    const health = await daemonRequest<DaemonHealthResponse>("GET", "/api/health", {
      baseUrl,
      token,
      dataDir,
      signal: AbortSignal.timeout(3000),
    });
    return health.ok && health.service === "vibemux-daemon" && health.pid === record.pid;
  } catch {
    return false;
  }
}

async function runDaemonStart(
  flags: {
    readonly port: string | undefined;
    readonly host: string | undefined;
    readonly "data-dir": string | undefined;
    readonly "ui-dir": string | undefined;
    readonly token: string | undefined;
    readonly tls: boolean;
  },
  rootDir: string,
  cwd: string,
): Promise<CommandResult> {
  const defaultPort = Number.parseInt(process.env.VIBEMUX_PORT ?? String(DEFAULT_DAEMON_PORT), 10);
  const parsedPort = parseIntegerFlag(
    flags.port,
    "port",
    Number.isSafeInteger(defaultPort) && defaultPort >= 0 && defaultPort <= 65535 ? defaultPort : DEFAULT_DAEMON_PORT,
    0,
    65535,
  );
  if (!parsedPort.ok) return { ok: false, message: parsedPort.message, exitCode: 2 };

  const host = flags.host?.trim() || process.env.VIBEMUX_HOST?.trim() || "127.0.0.1";
  const dataDir = flags["data-dir"] ? path.resolve(cwd, flags["data-dir"]) : defaultDataDir();
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);

  const pidFile = resolvePidFile(dataDir);
  let existingRecord: DaemonPidRecord | undefined;
  try {
    existingRecord = readPidRecord(pidFile, dataDir);
  } catch (error: unknown) {
    return daemonErrorResult(error);
  }
  if (existingRecord !== undefined && existingRecord.pid !== process.pid) {
    if (await verifyLiveDaemonRecord(existingRecord, flags.token, dataDir)) {
      return {
        ok: false,
        message: `vibemux daemon is already running (PID ${String(existingRecord.pid)}, pid file ${pidFile}). Run "vibemux daemon stop" first.`,
        exitCode: 1,
      };
    }
  }

  const candidateUiDir = flags["ui-dir"]
    ? path.resolve(cwd, flags["ui-dir"])
    : path.join(rootDir, "apps", "app", "dist");
  const staticDir = fs.existsSync(path.join(candidateUiDir, "index.html")) ? candidateUiDir : undefined;
  const tlsEnabled = flags.tls || parseTlsEnvFlag(process.env.VIBEMUX_TLS);

  const running = await startDaemonServer({
    dataDir,
    host,
    port: parsedPort.value,
    token: flags.token ?? process.env.VIBEMUX_TOKEN,
    tls: tlsEnabled,
    staticDir,
  });

  const record: DaemonPidRecord = {
    pid: process.pid,
    host: running.host,
    port: running.port,
    startedAt: Date.now(),
    ...(running.tls ? { tls: true } : {}),
  };
  try {
    writePidRecordAtomically(pidFile, dataDir, record);
  } catch (error: unknown) {
    await running.close();
    return daemonErrorResult(error);
  }

  let stopping = false;
  const handleShutdown = (): void => {
    if (stopping) return;
    stopping = true;
    process.off("SIGINT", handleShutdown);
    process.off("SIGTERM", handleShutdown);
    void running.close().finally(() => {
      removePidIfOwned(pidFile, dataDir, process.pid);
    });
  };
  process.on("SIGINT", handleShutdown);
  process.on("SIGTERM", handleShutdown);

  const data = {
    pid: process.pid,
    host: running.host,
    port: running.port,
    url: running.url,
    mcpUrl: `${running.url}/mcp`,
    tls: running.tls,
    tlsFingerprintSha256: running.tlsFingerprintSha256 ?? null,
    dataDir,
    pidFile,
    uiDir: staticDir ?? null,
    version: VIBEMUX_VERSION,
  };
  const lines = [
    `vibemux daemon v${VIBEMUX_VERSION} listening on ${running.url} (pid ${String(process.pid)})`,
    `  data: ${dataDir}`,
    `  mcp:  ${running.url}/mcp`,
    ...(running.tlsFingerprintSha256 ? [`  tls:  sha256:${running.tlsFingerprintSha256}`] : []),
    `  ui:   ${staticDir ?? "not built (run pnpm build)"}`,
  ];
  return { ok: true, data, lines };
}

async function runDaemonStop(
  flags: { readonly "data-dir": string | undefined; readonly token: string | undefined },
  cwd: string,
): Promise<CommandResult> {
  const dataDir = flags["data-dir"] ? path.resolve(cwd, flags["data-dir"]) : defaultDataDir();
  const pidFile = resolvePidFile(dataDir);
  let record: DaemonPidRecord | undefined;
  try {
    record = readPidRecord(pidFile, dataDir);
  } catch (error: unknown) {
    return daemonErrorResult(error);
  }
  if (record === undefined) {
    return {
      ok: false,
      message: `No valid daemon PID file found at ${pidFile}.`,
      exitCode: 1,
    };
  }
  if (!isProcessAlive(record.pid)) {
    fs.rmSync(pidFile, { force: true });
    return {
      ok: true,
      data: { stopped: true, stale: true, pid: record.pid, pidFile },
      lines: [`Removed stale daemon PID file ${pidFile} (PID ${String(record.pid)} was not running).`],
    };
  }

  const verified = await verifyLiveDaemonRecord(record, flags.token, dataDir);
  if (!verified) {
    fs.rmSync(pidFile, { force: true });
    return {
      ok: true,
      data: { stopped: false, stale: true, recycled: true, pid: record.pid, pidFile },
      lines: [
        `Removed stale PID file ${pidFile}: process ${String(record.pid)} did not verify as vibemux-daemon on ${record.host}:${String(record.port)} and was not killed.`,
      ],
    };
  }

  try {
    process.kill(record.pid, "SIGTERM");
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, message: `Failed to send SIGTERM to PID ${String(record.pid)}: ${message}`, exitCode: 1 };
  }

  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (!isProcessAlive(record.pid)) {
      removePidIfOwned(pidFile, dataDir, record.pid);
      return {
        ok: true,
        data: { stopped: true, stale: false, pid: record.pid, pidFile },
        lines: [`Stopped vibemux daemon (PID ${String(record.pid)}).`],
      };
    }
    await pauseMs(100);
  }

  return {
    ok: false,
    message: `Sent SIGTERM to PID ${String(record.pid)}, but the daemon did not exit within 3 seconds.`,
    exitCode: 1,
  };
}

async function runDaemonStatus(
  subcommand: "status" | "health",
  flags: {
    readonly port: string | undefined;
    readonly host: string | undefined;
    readonly "data-dir": string | undefined;
    readonly token: string | undefined;
    readonly url: string | undefined;
  },
  cwd: string,
): Promise<CommandResult> {
  let baseUrl: string;
  try {
    baseUrl = resolveDaemonUrl({ url: flags.url, host: flags.host, port: flags.port });
  } catch (error: unknown) {
    return daemonErrorResult(error);
  }
  const explicitDataDir = flags["data-dir"] ? path.resolve(cwd, flags["data-dir"]) : undefined;
  const dataDir = explicitDataDir ?? defaultDataDir();
  const pidFile = resolvePidFile(dataDir);
  let pidFromFile: number | null;
  try {
    pidFromFile = readPidRecord(pidFile, dataDir)?.pid ?? null;
  } catch {
    pidFromFile = null;
  }

  try {
    const health = await daemonRequest<DaemonHealthResponse>("GET", "/api/health", {
      baseUrl,
      token: flags.token,
      ...(explicitDataDir !== undefined ? { dataDir: explicitDataDir } : {}),
      signal: AbortSignal.timeout(5000),
    });
    if (subcommand === "health") {
      return {
        ok: true,
        data: { ...health, url: baseUrl },
        lines: [
          `ok ${health.service} v${health.version} pid=${String(health.pid)} uptime=${String(health.uptimeMs)}ms (${baseUrl})`,
        ],
      };
    }
    const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", {
      baseUrl,
      token: flags.token,
      ...(explicitDataDir !== undefined ? { dataDir: explicitDataDir } : {}),
      signal: AbortSignal.timeout(5000),
    });
    const data = {
      running: true,
      url: baseUrl,
      pidFile,
      pidFromFile,
      health,
      projects: snapshot.projects.length,
      sessions: snapshot.sessions.filter((s) => !s.archived).length,
      accounts: snapshot.accounts.length,
      worktrees: snapshot.worktrees.filter((w) => !w.pruned).length,
      nodes: snapshot.nodes.length,
      harnesses: snapshot.daemon.harnesses,
    };
    const lines = [
      `vibemux daemon running at ${baseUrl} (pid ${String(health.pid)}, v${health.version})`,
      `  projects: ${String(data.projects)}  sessions: ${String(data.sessions)}  accounts: ${String(data.accounts)}  worktrees: ${String(data.worktrees)}  nodes: ${String(data.nodes)}`,
    ];
    return { ok: true, data, lines };
  } catch (error: unknown) {
    return daemonErrorResult(error);
  }
}

export const daemonCommand = defineCommand({
  name: "daemon",
  summary: "Start, stop, or inspect the persistent vibemux control plane daemon",
  usage: "pnpm cli daemon <start|stop|status|health> [--port 4390] [--host 127.0.0.1] [--tls] [--data-dir ~/.vibemux] [--ui-dir apps/app/dist] [--json]",
  flags: {
    port: { kind: "string", short: "p", description: "Daemon TCP port (default VIBEMUX_PORT or 4390)" },
    host: { kind: "string", description: "Bind or target host (default 127.0.0.1)" },
    tls: { kind: "boolean", description: "Enable persistent ECDSA P-256 host TLS (or set VIBEMUX_TLS=1)" },
    "data-dir": { kind: "string", description: "Data directory for SQLite, attic, and daemon.pid (default ~/.vibemux)" },
    "ui-dir": { kind: "string", description: "Built PWA static directory to serve alongside /api and /mcp" },
    token: { kind: "string", description: "Bearer token for non-loopback listeners (defaults to VIBEMUX_TOKEN)" },
    url: { kind: "string", description: "Explicit daemon base URL for status or health checks" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const subcommand = positionals[0] ?? "status";
    if (subcommand === "start") {
      return runDaemonStart(flags, ctx.rootDir, ctx.cwd);
    }
    if (subcommand === "stop") {
      return runDaemonStop(flags, ctx.cwd);
    }
    if (subcommand === "status" || subcommand === "health") {
      return runDaemonStatus(subcommand, flags, ctx.cwd);
    }
    return {
      ok: false,
      message: `Unknown daemon subcommand "${subcommand}". Expected start, stop, status, or health.`,
      exitCode: 2,
    };
  },
});
