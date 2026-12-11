import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { scrubSecrets } from "@vibemux/core";

export const DEFAULT_HERDR_TIMEOUT_MS = 5_000;
const MAX_HERDR_BUFFER_BYTES = 4 * 1024 * 1024;
const SAFE_HERDR_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const VERSION_TOKEN_RE = /(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?)/;

export interface HerdrCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export type HerdrCommandRunner = (
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
) => Promise<HerdrCommandResult>;

export interface HerdrBridgeOptions {
  readonly binaryPath?: string | null;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly runner?: HerdrCommandRunner;
}

export interface HerdrBridgeStatus {
  readonly available: boolean;
  readonly running: boolean;
  readonly binaryPath: string | null;
  readonly version?: string;
  readonly sessionCount?: number;
  readonly coreId?: string;
  readonly coreName?: string;
  readonly pid?: number;
  readonly uptimeMs?: number;
  readonly finishedCount?: number;
  readonly error?: string;
}

export interface HerdrPaneSummary {
  readonly id: string;
  readonly name?: string;
  readonly space?: string;
  readonly tab?: string;
  readonly cwd?: string;
  readonly state?: string;
  readonly status?: string;
  readonly statusMsg?: string;
  readonly command?: string;
  readonly pid?: number;
  readonly labels?: Readonly<Record<string, string>>;
}

export interface HerdrTabSummary {
  readonly id: string;
  readonly label: string;
  readonly paneCount: number;
  readonly panes: readonly HerdrPaneSummary[];
}

export interface HerdrSessionSummary {
  readonly id: string;
  readonly label: string;
  readonly space?: string;
  readonly cwd?: string;
  readonly status?: string;
  readonly tabCount: number;
  readonly tabs: readonly HerdrTabSummary[];
  readonly paneCount: number;
  readonly panes: readonly HerdrPaneSummary[];
}

export interface HerdrListSessionsResult {
  readonly available: boolean;
  readonly running: boolean;
  readonly binaryPath: string | null;
  readonly sessions: readonly HerdrSessionSummary[];
  readonly panes: readonly HerdrPaneSummary[];
  readonly hiddenFinished?: number;
  readonly error?: string;
}

export interface HerdrCapturePaneResult {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly paneId: string;
  readonly text: string;
  readonly complete?: boolean;
  readonly how?: string;
  readonly why?: string;
  readonly error?: string;
}

export interface HerdrSendPaneOptions {
  readonly submit?: boolean;
  readonly force?: boolean;
}

export interface HerdrSendPaneResult {
  readonly ok: boolean;
  readonly available: boolean;
  readonly running: boolean;
  readonly paneId: string;
  readonly submitted: boolean;
  readonly turn?: number;
  readonly started?: boolean;
  readonly status?: string;
  readonly error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveHerdrBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicitHerdr = env.VIBEMUX_HERDR_BIN?.trim();
  if (explicitHerdr && isExecutableFile(explicitHerdr)) {
    return explicitHerdr;
  }
  const explicitHc = env.VIBEMUX_HC_BIN?.trim();
  if (explicitHc && isExecutableFile(explicitHc)) {
    return explicitHc;
  }
  const herdrBinDir = env.HERDR_BIN_DIR?.trim();
  if (herdrBinDir) {
    const candidate = join(herdrBinDir, "hc");
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  const homeCandidate = join(homedir(), ".local", "bin", "hc");
  if (isExecutableFile(homeCandidate)) {
    return homeCandidate;
  }
  const fixedCandidates = ["/opt/homebrew/bin/hc", "/usr/local/bin/hc", "/usr/bin/hc"];
  for (const candidate of fixedCandidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  const pathDirs = (env.PATH ?? "").split(":").filter((entry) => entry.length > 0 && isAbsolute(entry));
  for (const dir of pathDirs) {
    const candidate = join(dir, "hc");
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function isValidHerdrIdentifier(value: string): boolean {
  return SAFE_HERDR_ID_RE.test(value) && !value.includes("..");
}

function defaultExecHerdr(
  binary: string,
  args: readonly string[],
  options?: { readonly timeoutMs?: number },
): Promise<HerdrCommandResult> {
  const timeout = Math.max(250, Math.min(30_000, Math.floor(options?.timeoutMs ?? DEFAULT_HERDR_TIMEOUT_MS)));
  return new Promise<HerdrCommandResult>((resolvePromise) => {
    execFile(
      binary,
      [...args],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: MAX_HERDR_BUFFER_BYTES,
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

function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
}

function readOptionalString(obj: Record<string, unknown>, ...keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function readOptionalNumber(obj: Record<string, unknown>, ...keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

function readOptionalBoolean(obj: Record<string, unknown>, ...keys: readonly string[]): boolean | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return undefined;
}

function readStringMap(raw: unknown): Record<string, string> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && k.trim().length > 0) {
      out[k.trim()] = scrubSecrets(v.trim());
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function parseVersionText(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const match = VERSION_TOKEN_RE.exec(trimmed);
  return match?.[1] ?? trimmed.split(/\s+/)[0];
}

function inferMachinePrefix(paneId: string): string | undefined {
  const slashIdx = paneId.indexOf("/");
  if (slashIdx <= 0) return undefined;
  const prefix = paneId.slice(0, slashIdx).trim();
  return prefix.length > 0 ? prefix : undefined;
}

function statusPriority(status: string | undefined): number {
  switch (status?.toLowerCase() ?? "") {
    case "blocked":
      return 6;
    case "error":
    case "failed":
      return 5;
    case "working":
    case "running":
    case "busy":
      return 4;
    case "done":
    case "finished":
      return 3;
    case "idle":
      return 2;
    case "live":
    case "active":
      return 1;
    default:
      return 0;
  }
}

function pickAggregateStatus(panes: readonly HerdrPaneSummary[]): string | undefined {
  let best: string | undefined;
  let bestRank = -1;
  for (const pane of panes) {
    const candidate = pane.status ?? pane.state;
    if (!candidate) continue;
    const rank = statusPriority(candidate);
    if (rank > bestRank) {
      bestRank = rank;
      best = candidate;
    }
  }
  return best;
}

function normalizePaneSummary(
  raw: unknown,
  context?: { readonly space?: string; readonly tab?: string },
): HerdrPaneSummary | null {
  if (!isRecord(raw)) return null;
  const id = readOptionalString(raw, "address", "id", "pane_id", "paneId", "terminal_id", "terminalId");
  if (!id) return null;
  const name = readOptionalString(raw, "name", "title", "label");
  const labels = readStringMap(raw.labels);
  const foreground = isRecord(raw.foreground) ? raw.foreground : null;
  const statusObj = isRecord(raw.status) ? raw.status : null;

  const space =
    readOptionalString(raw, "space", "workspace", "session") ??
    labels?.space ??
    labels?.workspace ??
    context?.space ??
    inferMachinePrefix(id);
  const tab =
    readOptionalString(raw, "tab", "tab_id", "tabId") ??
    labels?.tab ??
    readOptionalString(raw, "parent") ??
    context?.tab;
  const cwd =
    (foreground ? readOptionalString(foreground, "cwd") : undefined) ??
    readOptionalString(raw, "cwd", "dir", "working_dir");
  const state = readOptionalString(raw, "state");
  const status =
    (statusObj ? readOptionalString(statusObj, "state", "status", "word", "kind") : undefined) ??
    readOptionalString(raw, "status") ??
    state;
  const rawStatusMsg =
    (statusObj ? readOptionalString(statusObj, "msg", "message", "title", "detail") : undefined) ??
    readOptionalString(raw, "status_msg", "statusMsg");
  const statusMsg = rawStatusMsg !== undefined ? scrubSecrets(rawStatusMsg) : undefined;
  const argv0 = Array.isArray(raw.argv) && typeof raw.argv[0] === "string" ? raw.argv[0].trim() : undefined;
  const command =
    (foreground ? readOptionalString(foreground, "name") : undefined) ??
    readOptionalString(raw, "command", "program") ??
    (argv0 && argv0.length > 0 ? argv0 : undefined);
  const pid =
    (foreground ? readOptionalNumber(foreground, "pid") : undefined) ??
    readOptionalNumber(raw, "pid");

  return {
    id,
    ...(name !== undefined ? { name } : {}),
    ...(space !== undefined ? { space } : {}),
    ...(tab !== undefined ? { tab } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(statusMsg !== undefined ? { statusMsg } : {}),
    ...(command !== undefined ? { command } : {}),
    ...(pid !== undefined ? { pid: Math.floor(pid) } : {}),
    ...(labels !== undefined ? { labels } : {}),
  };
}

function normalizeTabSummary(raw: unknown, spaceLabel: string): HerdrTabSummary | null {
  if (!isRecord(raw)) return null;
  const id = readOptionalString(raw, "id", "tab_id", "tabId", "name", "title");
  if (!id) return null;
  const label = readOptionalString(raw, "label", "title", "name") ?? id;
  const rawPanes = Array.isArray(raw.panes)
    ? raw.panes
    : Array.isArray(raw.terminals)
      ? raw.terminals
      : [];
  const panes: HerdrPaneSummary[] = [];
  for (const item of rawPanes) {
    const pane = normalizePaneSummary(item, { space: spaceLabel, tab: label });
    if (pane) panes.push(pane);
  }
  const explicitPaneCount = readOptionalNumber(raw, "pane_count", "paneCount");
  return {
    id,
    label,
    paneCount: explicitPaneCount !== undefined ? Math.max(0, Math.floor(explicitPaneCount)) : panes.length,
    panes,
  };
}

function normalizeStructuredSession(raw: unknown): HerdrSessionSummary | null {
  if (!isRecord(raw)) return null;
  const id = readOptionalString(raw, "id", "space_id", "spaceId", "session_id", "sessionId", "name");
  if (!id) return null;
  const label = readOptionalString(raw, "label", "name", "title") ?? id;
  const space = readOptionalString(raw, "space", "workspace", "name") ?? label;
  const cwd = readOptionalString(raw, "cwd", "dir", "working_dir");

  const tabs: HerdrTabSummary[] = [];
  const panes: HerdrPaneSummary[] = [];

  if (Array.isArray(raw.tabs)) {
    for (const rawTab of raw.tabs) {
      const tab = normalizeTabSummary(rawTab, space);
      if (tab) {
        tabs.push(tab);
        panes.push(...tab.panes);
      }
    }
  }

  const directRawPanes = Array.isArray(raw.panes)
    ? raw.panes
    : Array.isArray(raw.terminals)
      ? raw.terminals
      : [];
  if (directRawPanes.length > 0) {
    const directPanes: HerdrPaneSummary[] = [];
    for (const item of directRawPanes) {
      const pane = normalizePaneSummary(item, { space });
      if (pane) {
        directPanes.push(pane);
        panes.push(pane);
      }
    }
    if (tabs.length === 0 && directPanes.length > 0) {
      tabs.push({
        id: `${id}:default`,
        label: "default",
        paneCount: directPanes.length,
        panes: directPanes,
      });
    }
  }

  const explicitTabCount = readOptionalNumber(raw, "tab_count", "tabCount");
  const explicitPaneCount = readOptionalNumber(raw, "pane_count", "paneCount");
  const status = readOptionalString(raw, "status", "state") ?? pickAggregateStatus(panes);
  const resolvedCwd = cwd ?? panes.find((p) => p.cwd !== undefined)?.cwd;

  return {
    id,
    label,
    space,
    ...(resolvedCwd !== undefined ? { cwd: resolvedCwd } : {}),
    ...(status !== undefined ? { status } : {}),
    tabCount: explicitTabCount !== undefined ? Math.max(0, Math.floor(explicitTabCount)) : tabs.length,
    tabs,
    paneCount: explicitPaneCount !== undefined ? Math.max(0, Math.floor(explicitPaneCount)) : panes.length,
    panes,
  };
}

function groupPanesIntoSessions(panes: readonly HerdrPaneSummary[]): readonly HerdrSessionSummary[] {
  const bySpace = new Map<string, HerdrPaneSummary[]>();
  for (const pane of panes) {
    const spaceKey = pane.space ?? "local";
    const bucket = bySpace.get(spaceKey);
    if (bucket) {
      bucket.push(pane);
    } else {
      bySpace.set(spaceKey, [pane]);
    }
  }

  const sessions: HerdrSessionSummary[] = [];
  for (const [spaceKey, spacePanes] of bySpace.entries()) {
    const byTab = new Map<string, HerdrPaneSummary[]>();
    for (const pane of spacePanes) {
      const tabKey = pane.tab ?? "default";
      const bucket = byTab.get(tabKey);
      if (bucket) {
        bucket.push(pane);
      } else {
        byTab.set(tabKey, [pane]);
      }
    }
    const tabs: HerdrTabSummary[] = [];
    for (const [tabKey, tabPanes] of byTab.entries()) {
      tabs.push({
        id: `${spaceKey}:${tabKey}`,
        label: tabKey,
        paneCount: tabPanes.length,
        panes: tabPanes,
      });
    }
    const status = pickAggregateStatus(spacePanes);
    const cwd = spacePanes.find((p) => p.cwd !== undefined)?.cwd;
    sessions.push({
      id: spaceKey,
      label: spaceKey,
      space: spaceKey,
      ...(cwd !== undefined ? { cwd } : {}),
      ...(status !== undefined ? { status } : {}),
      tabCount: tabs.length,
      tabs,
      paneCount: spacePanes.length,
      panes: spacePanes,
    });
  }
  return sessions;
}

export class HerdrBridge {
  private readonly explicitBinaryPath: string | null | undefined;
  private readonly env: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly runner: HerdrCommandRunner;

  constructor(options: HerdrBridgeOptions = {}) {
    this.explicitBinaryPath = options.binaryPath;
    this.env = options.env ?? process.env;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_HERDR_TIMEOUT_MS;
    this.runner = options.runner ?? defaultExecHerdr;
  }

  getBinaryPath(): string | null {
    if (this.explicitBinaryPath !== undefined) {
      return this.explicitBinaryPath;
    }
    return resolveHerdrBinary(this.env);
  }

  async getStatus(): Promise<HerdrBridgeStatus> {
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        available: false,
        running: false,
        binaryPath: null,
      };
    }

    const statusRes = await this.runner(binaryPath, ["server", "status", "--json"], { timeoutMs: this.timeoutMs });
    const parsed = parseJsonSafe(statusRes.stdout);
    const statusObj = isRecord(parsed) ? parsed : null;

    if (statusRes.exitCode !== 0 || !statusObj) {
      const versionRes = await this.runner(binaryPath, ["--version"], { timeoutMs: this.timeoutMs });
      const version = versionRes.exitCode === 0 ? parseVersionText(versionRes.stdout) : undefined;
      const errDetail = statusRes.stderr.trim();
      return {
        available: true,
        running: false,
        binaryPath,
        ...(version !== undefined ? { version } : {}),
        ...(errDetail.length > 0 ? { error: scrubSecrets(errDetail).slice(0, 240) } : {}),
      };
    }

    const coreObj = isRecord(statusObj.core) ? statusObj.core : null;
    const version = readOptionalString(statusObj, "version", "server_version", "cli_version");
    const liveCount = readOptionalNumber(statusObj, "live", "session_count", "sessionCount", "sessions");
    const finishedCount = readOptionalNumber(statusObj, "finished", "finished_count", "finishedCount");
    const pid = readOptionalNumber(statusObj, "pid");
    const uptimeMs = readOptionalNumber(statusObj, "uptime_ms", "uptimeMs");
    const coreId = coreObj ? readOptionalString(coreObj, "id") : undefined;
    const coreName = coreObj ? readOptionalString(coreObj, "name") : undefined;

    return {
      available: true,
      running: true,
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      sessionCount: liveCount !== undefined ? Math.max(0, Math.floor(liveCount)) : 0,
      ...(coreId !== undefined ? { coreId } : {}),
      ...(coreName !== undefined ? { coreName } : {}),
      ...(pid !== undefined ? { pid: Math.floor(pid) } : {}),
      ...(uptimeMs !== undefined ? { uptimeMs: Math.max(0, Math.floor(uptimeMs)) } : {}),
      ...(finishedCount !== undefined ? { finishedCount: Math.max(0, Math.floor(finishedCount)) } : {}),
    };
  }

  async listSessions(): Promise<HerdrListSessionsResult> {
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return { available: false, running: false, binaryPath: null, sessions: [], panes: [] };
    }

    const res = await this.runner(binaryPath, ["ls", "--json"], { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      const errDetail = res.stderr.trim();
      return {
        available: true,
        running: false,
        binaryPath,
        sessions: [],
        panes: [],
        ...(errDetail.length > 0 ? { error: scrubSecrets(errDetail).slice(0, 240) } : {}),
      };
    }

    const parsed = parseJsonSafe(res.stdout);
    const hiddenFinished = isRecord(parsed)
      ? readOptionalNumber(parsed, "hidden_finished", "hiddenFinished")
      : undefined;

    if (isRecord(parsed) && (Array.isArray(parsed.spaces) || Array.isArray(parsed.sessions))) {
      const rawEntries = Array.isArray(parsed.spaces) ? parsed.spaces : (parsed.sessions as unknown[]);
      const sessions: HerdrSessionSummary[] = [];
      const panes: HerdrPaneSummary[] = [];
      for (const item of rawEntries) {
        const normalized = normalizeStructuredSession(item);
        if (normalized) {
          sessions.push(normalized);
          panes.push(...normalized.panes);
        }
      }
      return {
        available: true,
        running: true,
        binaryPath,
        sessions,
        panes,
        ...(hiddenFinished !== undefined ? { hiddenFinished: Math.max(0, Math.floor(hiddenFinished)) } : {}),
      };
    }

    const rawTerminals = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.terminals)
        ? parsed.terminals
        : isRecord(parsed) && Array.isArray(parsed.panes)
          ? parsed.panes
          : [];

    const panes: HerdrPaneSummary[] = [];
    for (const item of rawTerminals) {
      const pane = normalizePaneSummary(item);
      if (pane) panes.push(pane);
    }
    const sessions = groupPanesIntoSessions(panes);

    return {
      available: true,
      running: true,
      binaryPath,
      sessions,
      panes,
      ...(hiddenFinished !== undefined ? { hiddenFinished: Math.max(0, Math.floor(hiddenFinished)) } : {}),
    };
  }

  async capturePane(paneId: string, lines?: number): Promise<HerdrCapturePaneResult> {
    if (!isValidHerdrIdentifier(paneId)) {
      return {
        ok: false,
        available: false,
        running: false,
        paneId,
        text: "",
        error: "Invalid Herdr pane identifier",
      };
    }
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        ok: false,
        available: false,
        running: false,
        paneId,
        text: "",
        error: "hc binary is not installed",
      };
    }

    const args: string[] = ["read", "--json"];
    if (lines !== undefined && Number.isFinite(lines) && lines >= 0) {
      args.push("--lines", String(Math.min(10_000, Math.floor(lines))));
    }
    args.push(paneId);

    const res = await this.runner(binaryPath, args, { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        available: true,
        running: false,
        paneId,
        text: "",
        error: scrubSecrets(res.stderr.trim() || "hc read failed").slice(0, 240),
      };
    }

    const parsed = parseJsonSafe(res.stdout);
    if (isRecord(parsed) && typeof parsed.text === "string") {
      const complete = readOptionalBoolean(parsed, "complete");
      const how = readOptionalString(parsed, "how");
      const why = readOptionalString(parsed, "why");
      return {
        ok: true,
        available: true,
        running: true,
        paneId,
        text: scrubSecrets(parsed.text),
        ...(complete !== undefined ? { complete } : {}),
        ...(how !== undefined ? { how } : {}),
        ...(why !== undefined ? { why } : {}),
      };
    }

    return {
      ok: true,
      available: true,
      running: true,
      paneId,
      text: scrubSecrets(res.stdout),
    };
  }

  async sendToPane(paneId: string, text: string, options: HerdrSendPaneOptions = {}): Promise<HerdrSendPaneResult> {
    if (!isValidHerdrIdentifier(paneId)) {
      return {
        ok: false,
        available: false,
        running: false,
        paneId,
        submitted: false,
        error: "Invalid Herdr pane identifier",
      };
    }
    if (options.submit === false) {
      return {
        ok: false,
        available: true,
        running: false,
        paneId,
        submitted: false,
        error: "hc send always submits Enter; submit=false is unsupported",
      };
    }
    if (text.length === 0) {
      return {
        ok: false,
        available: true,
        running: false,
        paneId,
        submitted: false,
        error: "Text to send must not be empty",
      };
    }
    const binaryPath = this.getBinaryPath();
    if (!binaryPath) {
      return {
        ok: false,
        available: false,
        running: false,
        paneId,
        submitted: false,
        error: "hc binary is not installed",
      };
    }

    const args: string[] = ["send", "--json"];
    if (options.force === true) {
      args.push("--force");
    }
    args.push("--", paneId, text);

    const res = await this.runner(binaryPath, args, { timeoutMs: this.timeoutMs });
    if (res.exitCode !== 0) {
      return {
        ok: false,
        available: true,
        running: false,
        paneId,
        submitted: false,
        error: scrubSecrets(res.stderr.trim() || "hc send failed").slice(0, 240),
      };
    }

    const parsed = parseJsonSafe(res.stdout);
    const obj = isRecord(parsed) ? parsed : null;
    const turn = obj ? readOptionalNumber(obj, "turn") : undefined;
    const started = obj ? readOptionalBoolean(obj, "started") : undefined;
    const status = obj ? readOptionalString(obj, "status") : undefined;

    return {
      ok: true,
      available: true,
      running: true,
      paneId,
      submitted: true,
      ...(turn !== undefined ? { turn: Math.floor(turn) } : {}),
      ...(started !== undefined ? { started } : {}),
      ...(status !== undefined ? { status } : {}),
    };
  }
}
