// spec/core/bridge.md, "Optional local Smithers (smthrs) automations adapter preserving Smithers Control approval and budget semantics"; spec/core/ops.md, "Pre-flight gate evaluation skips LLM execution with zero tokens on empty exit-zero stdout"
import { createHash, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Cron, DateTime, Option, Result } from "effect";
import { classifyGateOutcome, isValidEntityId, scrubSecrets } from "@vibemux/core";
import { findExecutable, stripSensitiveEnv } from "./pty.ts";
import { canonicalRealpath } from "./platform.ts";

export type SmithersAvailabilityStatus = "ready" | "not_installed" | "incompatible";
export type AutomationOverlapPolicy = "skip" | "buffer-one" | "supersede";
export type AutomationCatchUpPolicy = "none" | "one" | "all";
export type AutomationGateOutcome = "skipped_by_gate" | "passed" | "gate_error";

export interface AutomationGateConfig {
  readonly triggerId: string;
  readonly gateScript: string;
  readonly gateTimeoutMs: number;
  readonly stateFile: string;
  readonly lastOutcome: AutomationGateOutcome | null;
  readonly lastEvaluatedAt: number | null;
  readonly skipCount: number;
  readonly passCount: number;
  readonly errorCount: number;
  readonly lastOutput: string | null;
  readonly lastError: string | null;
}

export interface AutomationGateEvaluationResult {
  readonly decision: "skip" | "pass" | "error";
  readonly outcome: AutomationGateOutcome;
  readonly skipped: boolean;
  readonly tokensUsed: 0;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly stateFile: string;
  readonly durationMs: number;
}

export interface SmithersStatusInfo {
  readonly available: boolean;
  readonly status: SmithersAvailabilityStatus;
  readonly version?: string;
  readonly binaryPath?: string;
  readonly schedulerRunning: boolean;
  readonly schedulerLastTickAt?: number | null;
  readonly reason?: string;
}

export interface AutomationLastFire {
  readonly occurrenceAt: number;
  readonly outcome: string;
  readonly runId?: string | null;
  readonly error?: string | null;
}

export interface AutomationTriggerRecord {
  readonly id: string;
  readonly flowId: string;
  readonly cron: string;
  readonly timezone: string;
  readonly overlap: AutomationOverlapPolicy;
  readonly catchUp: AutomationCatchUpPolicy;
  readonly maxCatchUp: number;
  readonly enabled: boolean;
  readonly revision: number;
  readonly registeredAt?: number | null;
  readonly nextRunAt: number | null;
  readonly pendingOccurrenceAt: number | null;
  readonly activeRunId?: string | null;
  readonly lastFire?: AutomationLastFire | null;
  readonly approvalStatus?: string | null;
  readonly approvalSummary?: string | null;
  readonly gateScript?: string | null;
  readonly gateTimeoutMs?: number | null;
  readonly gateStateFile?: string | null;
  readonly lastGateOutcome?: AutomationGateOutcome | null;
  readonly lastGateAt?: number | null;
  readonly gateSkipCount?: number;
}

export interface AutomationFlowOption {
  readonly id: string;
  readonly name: string;
  readonly path?: string;
  readonly description?: string;
}

export interface AutomationsResponse {
  readonly ok: true;
  readonly projectId: string;
  readonly projectRoot: string;
  readonly smithers: SmithersStatusInfo;
  readonly triggers: readonly AutomationTriggerRecord[];
  readonly flows: readonly AutomationFlowOption[];
  readonly pendingApprovalsCount: number;
}

export interface AutomationFireResponse {
  readonly ok: true;
  readonly triggerId: string;
  readonly occurrence: number;
  readonly queued: boolean;
  readonly skipped?: boolean;
  readonly outcome?: AutomationGateOutcome | "queued";
  readonly tokensUsed?: number;
  readonly gateOutput?: string;
  readonly gateError?: string;
  readonly stateFile?: string;
  readonly idempotencyKey: string;
  readonly schedulerRunning: boolean;
}

export interface RegisterAutomationInput {
  readonly id: string;
  readonly flowId: string;
  readonly cron: string;
  readonly timezone?: string;
  readonly overlap?: string;
  readonly catchUp?: string;
  readonly maxCatchUp?: number;
  readonly enabled?: boolean;
  readonly gateScript?: string | null;
  readonly gateTimeoutMs?: number;
}

export interface SmithersAdapterOptions {
  readonly smithersBinary?: string;
  readonly timeoutMs?: number;
  readonly schedulerStaleMs?: number;
  readonly gateStateDir?: string;
  readonly bypassGate?: boolean;
  readonly gateScriptOverride?: string;
  readonly gateTimeoutMsOverride?: number;
}

export class SmithersAdapterError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SmithersAdapterError";
    this.status = status;
    this.code = code;
  }
}

interface ControlDbReadout {
  readonly schedulerLastTickAt: number | null;
  readonly schedulerRunning: boolean;
  readonly pendingByTrigger: ReadonlyMap<string, { readonly pendingOccurrenceAt: number | null; readonly activeRunId: string | null }>;
}

const DEFAULT_SMITHERS_TIMEOUT_MS = 10_000;
const DEFAULT_GATE_TIMEOUT_MS = 15_000;
const MIN_GATE_TIMEOUT_MS = 500;
const MAX_GATE_TIMEOUT_MS = 60_000;
const MAX_GATE_SCRIPT_BYTES = 16 * 1024;
const MAX_GATE_BUFFER_BYTES = 1024 * 1024;
const DEFAULT_SCHEDULER_STALE_MS = 60_000;
const CAPABILITY_CACHE_TTL_MS = 30_000;
const MAX_CLI_BUFFER_BYTES = 4 * 1024 * 1024;
const VALID_FLOW_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const BAZEL_TRIGGER_ID_RE = /^\/\/(?:[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*)?:[a-zA-Z0-9._-]+$/;

function clampGateTimeoutMs(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_GATE_TIMEOUT_MS;
  return Math.max(MIN_GATE_TIMEOUT_MS, Math.min(MAX_GATE_TIMEOUT_MS, Math.floor(raw)));
}

function projectGateKey(projectRoot: string): string {
  const canonical = existsSync(projectRoot) ? canonicalRealpath(projectRoot) : projectRoot;
  return createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 16);
}

function triggerGateSlug(triggerId: string): string {
  const safe = triggerId.replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.+/g, "_").slice(0, 64);
  const hash = createHash("sha256").update(triggerId, "utf8").digest("hex").slice(0, 8);
  return `${safe || "trigger"}-${hash}`;
}

export function resolveGateStoreRoot(projectRoot: string, gateStateDir?: string): string {
  if (gateStateDir && gateStateDir.trim().length > 0) {
    return gateStateDir.trim();
  }
  return join(projectRoot, ".vibemux-gates");
}

export function resolveAutomationGateStateFile(
  projectRoot: string,
  triggerId: string,
  gateStateDir?: string,
): string {
  const root = resolveGateStoreRoot(projectRoot, gateStateDir);
  return join(root, projectGateKey(projectRoot), `${triggerGateSlug(triggerId)}.state`);
}

function resolveGateRegistryPath(projectRoot: string, gateStateDir?: string): string {
  const root = resolveGateStoreRoot(projectRoot, gateStateDir);
  return join(root, projectGateKey(projectRoot), "gates.json");
}

export function readProjectAutomationGates(
  projectRoot: string,
  gateStateDir?: string,
): ReadonlyMap<string, AutomationGateConfig> {
  const map = new Map<string, AutomationGateConfig>();
  const regPath = resolveGateRegistryPath(projectRoot, gateStateDir);
  if (!existsSync(regPath)) return map;
  try {
    const stat = lstatSync(regPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return map;
    const raw = readFileSync(regPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    const rec = asRecord(parsed);
    const items = rec && Array.isArray(rec.gates) ? rec.gates : [];
    for (const entry of items) {
      const item = asRecord(entry);
      if (!item) continue;
      const triggerId = asNonEmptyString(item.triggerId);
      const gateScript = asNonEmptyString(item.gateScript);
      if (!triggerId || !gateScript) continue;
      const outcomeRaw = asNonEmptyString(item.lastOutcome);
      const lastOutcome: AutomationGateOutcome | null =
        outcomeRaw === "skipped_by_gate" || outcomeRaw === "passed" || outcomeRaw === "gate_error"
          ? outcomeRaw
          : null;
      map.set(triggerId, {
        triggerId,
        gateScript,
        gateTimeoutMs: clampGateTimeoutMs(asFiniteNumber(item.gateTimeoutMs)),
        stateFile: resolveAutomationGateStateFile(projectRoot, triggerId, gateStateDir),
        lastOutcome,
        lastEvaluatedAt: asFiniteNumber(item.lastEvaluatedAt) ?? null,
        skipCount: Math.max(0, Math.floor(asFiniteNumber(item.skipCount) ?? 0)),
        passCount: Math.max(0, Math.floor(asFiniteNumber(item.passCount) ?? 0)),
        errorCount: Math.max(0, Math.floor(asFiniteNumber(item.errorCount) ?? 0)),
        lastOutput: asNonEmptyString(item.lastOutput) ?? null,
        lastError: asNonEmptyString(item.lastError) ?? null,
      });
    }
  } catch {
    return map;
  }
  return map;
}

function writeProjectAutomationGates(
  projectRoot: string,
  gates: ReadonlyMap<string, AutomationGateConfig>,
  gateStateDir?: string,
): void {
  const regPath = resolveGateRegistryPath(projectRoot, gateStateDir);
  mkdirSync(dirname(regPath), { recursive: true, mode: 0o700 });
  const payload = {
    version: 1,
    updatedAt: Date.now(),
    gates: [...gates.values()],
  };
  const tmpPath = `${regPath}.tmp.${String(process.pid)}.${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, regPath);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      throw error;
    }
    throw error;
  }
}

export function setProjectAutomationGate(
  projectRoot: string,
  triggerIdRaw: string,
  gateScript: string | null,
  gateTimeoutMs?: number,
  gateStateDir?: string,
): AutomationGateConfig | null {
  const triggerId = triggerIdRaw.trim();
  if (!isValidAutomationTriggerId(triggerId)) {
    throw new SmithersAdapterError(400, "INVALID_TRIGGER_ID", `Invalid trigger ID: ${JSON.stringify(triggerIdRaw)}`);
  }
  const existing = new Map(readProjectAutomationGates(projectRoot, gateStateDir));
  if (gateScript === null || gateScript.trim().length === 0) {
    existing.delete(triggerId);
    writeProjectAutomationGates(projectRoot, existing, gateStateDir);
    return null;
  }
  const cleanScript = gateScript.trim();
  if (Buffer.byteLength(cleanScript, "utf8") > MAX_GATE_SCRIPT_BYTES) {
    throw new SmithersAdapterError(
      400,
      "INVALID_GATE_SCRIPT",
      `gateScript exceeds ${String(MAX_GATE_SCRIPT_BYTES)} bytes`,
    );
  }
  const prev = existing.get(triggerId);
  const next: AutomationGateConfig = {
    triggerId,
    gateScript: cleanScript,
    gateTimeoutMs: clampGateTimeoutMs(gateTimeoutMs ?? prev?.gateTimeoutMs),
    stateFile: resolveAutomationGateStateFile(projectRoot, triggerId, gateStateDir),
    lastOutcome: prev?.lastOutcome ?? null,
    lastEvaluatedAt: prev?.lastEvaluatedAt ?? null,
    skipCount: prev?.skipCount ?? 0,
    passCount: prev?.passCount ?? 0,
    errorCount: prev?.errorCount ?? 0,
    lastOutput: prev?.lastOutput ?? null,
    lastError: prev?.lastError ?? null,
  };
  existing.set(triggerId, next);
  writeProjectAutomationGates(projectRoot, existing, gateStateDir);
  return next;
}

export async function evaluateAutomationGate(
  projectRoot: string,
  triggerIdRaw: string,
  gateScript: string,
  options?: { readonly timeoutMs?: number; readonly gateStateDir?: string },
): Promise<AutomationGateEvaluationResult> {
  const triggerId = triggerIdRaw.trim();
  if (!isValidAutomationTriggerId(triggerId)) {
    throw new SmithersAdapterError(400, "INVALID_TRIGGER_ID", `Invalid trigger ID: ${JSON.stringify(triggerIdRaw)}`);
  }
  const cleanScript = gateScript.trim();
  if (cleanScript.length === 0 || Buffer.byteLength(cleanScript, "utf8") > MAX_GATE_SCRIPT_BYTES) {
    throw new SmithersAdapterError(400, "INVALID_GATE_SCRIPT", "gateScript must be a non-empty bounded shell command");
  }
  const stateFile = resolveAutomationGateStateFile(projectRoot, triggerId, options?.gateStateDir);
  mkdirSync(dirname(stateFile), { recursive: true, mode: 0o700 });
  const timeoutMs = clampGateTimeoutMs(options?.timeoutMs);
  const startedAt = Date.now();
  const baseEnv = stripSensitiveEnv(process.env);
  const res = await new Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }>(
    (resolveDone) => {
      execFile(
        "/bin/sh",
        ["-c", cleanScript],
        {
          cwd: existsSync(projectRoot) ? projectRoot : undefined,
          timeout: timeoutMs,
          maxBuffer: MAX_GATE_BUFFER_BYTES,
          windowsHide: true,
          env: {
            ...baseEnv,
            NO_COLOR: "1",
            VIBEMUX_GATE_STATE_FILE: stateFile,
            VIBEMUX_PROJECT_ROOT: projectRoot,
            VIBEMUX_TRIGGER_ID: triggerId,
          },
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolveDone({ exitCode: 0, stdout: stdout ?? "", stderr: stderr ?? "" });
            return;
          }
          const errCode =
            typeof (error as NodeJS.ErrnoException).code === "number"
              ? ((error as NodeJS.ErrnoException).code as unknown as number)
              : 1;
          resolveDone({
            exitCode: errCode === 0 ? 1 : errCode,
            stdout: stdout ?? "",
            stderr: stderr || error.message || "Gate script failed",
          });
        },
      );
    },
  );
  const durationMs = Math.max(0, Date.now() - startedAt);
  const trimmedOut = res.stdout.trim();
  const classified = classifyGateOutcome(res.exitCode, trimmedOut.length > 0);
  const decision: AutomationGateEvaluationResult["decision"] =
    classified === "GatePass" ? "pass" : classified === "GateSkip" ? "skip" : "error";
  const outcome: AutomationGateOutcome =
    classified === "GatePass" ? "passed" : classified === "GateSkip" ? "skipped_by_gate" : "gate_error";
  const result: AutomationGateEvaluationResult = {
    decision,
    outcome,
    skipped: decision !== "pass",
    tokensUsed: 0,
    exitCode: res.exitCode,
    stdout: scrubSecrets(trimmedOut).slice(0, 4096),
    stderr: scrubSecrets(res.stderr.trim()).slice(0, 1024),
    stateFile,
    durationMs,
  };

  const existing = new Map(readProjectAutomationGates(projectRoot, options?.gateStateDir));
  const prev = existing.get(triggerId);
  if (prev) {
    existing.set(triggerId, {
      ...prev,
      lastOutcome: outcome,
      lastEvaluatedAt: Date.now(),
      skipCount: prev.skipCount + (decision === "skip" ? 1 : 0),
      passCount: prev.passCount + (decision === "pass" ? 1 : 0),
      errorCount: prev.errorCount + (decision === "error" ? 1 : 0),
      lastOutput: result.stdout.length > 0 ? result.stdout : prev.lastOutput,
      lastError: decision === "error" ? (result.stderr || `Exited with status ${String(res.exitCode)}`) : null,
    });
    writeProjectAutomationGates(projectRoot, existing, options?.gateStateDir);
  }
  return result;
}

interface CachedCapabilityProbe {
  readonly available: boolean;
  readonly status: SmithersAvailabilityStatus;
  readonly version?: string;
  readonly binaryPath: string;
  readonly reason?: string;
  readonly probedAt: number;
}

const capabilityProbeCache = new Map<string, CachedCapabilityProbe>();
const projectCommands = new Map<string, Promise<unknown>>();

/** @throws {never} */
export function isValidAutomationTriggerId(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 128) return false;
  if (trimmed.startsWith("-") || trimmed.includes("..")) return false;
  if (/[\s\0"'`$&|;<>()\\*?[\]{}~!]/.test(trimmed)) return false;
  const candidate: unknown = trimmed;
  if (isValidEntityId(candidate)) return true;
  if (!BAZEL_TRIGGER_ID_RE.test(trimmed)) return false;
  const colonIdx = trimmed.indexOf(":");
  const pkgPart = trimmed.slice(2, colonIdx);
  if (pkgPart.length > 0) {
    for (const seg of pkgPart.split("/")) {
      if (seg === "." || seg === ".." || seg.length === 0) return false;
    }
  }
  const targetPart = trimmed.slice(colonIdx + 1);
  return targetPart !== "." && targetPart !== "..";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function normalizeOverlap(raw: unknown): AutomationOverlapPolicy | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "skip" || lowered === "buffer-one" || lowered === "supersede") {
    return lowered;
  }
  return undefined;
}

function normalizeCatchUp(raw: unknown): AutomationCatchUpPolicy | undefined {
  if (typeof raw !== "string") return undefined;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "none" || lowered === "one" || lowered === "all") {
    return lowered;
  }
  return undefined;
}

export function resolveSmithersBinary(options?: SmithersAdapterOptions): string | undefined {
  const envBin = process.env.VIBEMUX_SMITHERS_BIN?.trim();
  if (envBin && envBin.length > 0) {
    return findExecutable(envBin);
  }
  if (options?.smithersBinary !== undefined) {
    const trimmed = options.smithersBinary.trim();
    if (trimmed.length === 0) return undefined;
    return findExecutable(trimmed);
  }
  return findExecutable("smthrs") ?? findExecutable("smithers");
}

function execSmithersRaw(
  binaryPath: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolveDone) => {
    execFile(
      binaryPath,
      [...args],
      {
        timeout: timeoutMs,
        maxBuffer: MAX_CLI_BUFFER_BYTES,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: "1",
        },
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolveDone({ exitCode: 0, stdout, stderr });
          return;
        }
        const errCode = typeof (error as NodeJS.ErrnoException).code === "number"
          ? ((error as NodeJS.ErrnoException).code as unknown as number)
          : 1;
        resolveDone({
          exitCode: errCode,
          stdout: stdout ?? "",
          stderr: stderr || error.message || "smthrs command failed",
        });
      },
    );
  });
}

async function execProjectCommand(binary: string, root: string, args: readonly string[], timeoutMs: number) {
  const invoke = () => execSmithersRaw(binary, [...args, "--root", root, "--format", "json"], timeoutMs);
  const projectPath = existsSync(root) ? canonicalRealpath(root) : root;
  const previous = projectCommands.get(projectPath);
  const next = previous ? previous.then(invoke, invoke) : invoke();
  projectCommands.set(projectPath, next);
  try {
    return await next;
  } finally {
    if (projectCommands.get(projectPath) === next) projectCommands.delete(projectPath);
  }
}

function parseJsonFromCli(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    const firstObj = trimmed.indexOf("{");
    const firstArr = trimmed.indexOf("[");
    const start = firstObj >= 0 && firstArr >= 0 ? Math.min(firstObj, firstArr) : Math.max(firstObj, firstArr);
    if (start >= 0) {
      try {
        return JSON.parse(trimmed.slice(start)) as unknown;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function extractCliErrorMessage(stdout: string, stderr: string, fallback: string): { readonly message: string; readonly code: string } {
  const parsedOut = asRecord(parseJsonFromCli(stdout));
  const parsedErr = asRecord(parseJsonFromCli(stderr));
  const src = parsedOut ?? parsedErr;
  const msg = asNonEmptyString(src?.message ?? src?.error) ?? asNonEmptyString(stderr) ?? asNonEmptyString(stdout) ?? fallback;
  const code = asNonEmptyString(src?.code) ?? "SMITHERS_COMMAND_FAILED";
  return { message: scrubSecrets(msg).slice(0, 500), code: code.toUpperCase().replace(/[^A-Z0-9_]/g, "_") };
}

export function computeNextCronRunAt(cronExpr: string, timezone?: string, fromDate = new Date()): number | null {
  const expr = cronExpr.trim();
  if (expr.length === 0) return null;
  let tz: DateTime.TimeZone | undefined;
  if (timezone && timezone.trim().length > 0) {
    const tzOption = DateTime.zoneMakeNamed(timezone.trim());
    if (Option.isNone(tzOption)) return null;
    tz = tzOption.value;
  }
  const parsed = Cron.parse(expr, tz);
  if (Result.isFailure(parsed)) return null;
  try {
    const nextDate = Cron.next(parsed.success, fromDate);
    const ms = nextDate.getTime();
    return Number.isFinite(ms) ? ms : null;
  } catch {
    return null;
  }
}

export function readSmithersControlDbReadOnly(
  projectRoot: string,
  schedulerStaleMs = DEFAULT_SCHEDULER_STALE_MS,
): ControlDbReadout {
  const empty: ControlDbReadout = {
    schedulerLastTickAt: null,
    schedulerRunning: false,
    pendingByTrigger: new Map(),
  };
  const dbPath = join(projectRoot, ".flows", "control.db");
  if (!existsSync(dbPath)) return empty;
  try {
    const stat = lstatSync(dbPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return empty;
  } catch {
    return empty;
  }

  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const tablesRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { readonly name?: unknown }[];
    const tableNames = new Set(
      tablesRows.map((row) => (typeof row.name === "string" ? row.name : "")).filter((name) => name.length > 0),
    );

    let schedulerLastTickAt: number | null = null;
    const heartbeatTable = tableNames.has("flows_scheduler_heartbeat")
      ? "flows_scheduler_heartbeat"
      : tableNames.has("trigger_heartbeats")
        ? "trigger_heartbeats"
        : undefined;
    if (heartbeatTable) {
      const colRows = db.prepare(`PRAGMA table_info(${heartbeatTable})`).all() as { readonly name?: unknown }[];
      const colNames = new Set(colRows.map((row) => (typeof row.name === "string" ? row.name : "")));
      const tickCol = colNames.has("ticked_at_ms")
        ? "ticked_at_ms"
        : colNames.has("last_tick_at_ms")
          ? "last_tick_at_ms"
          : colNames.has("updated_at_ms")
            ? "updated_at_ms"
            : undefined;
      if (tickCol) {
        const hbRow = db.prepare(`SELECT MAX(${tickCol}) AS last_tick FROM ${heartbeatTable}`).get() as
          | { readonly last_tick?: unknown }
          | undefined;
        const val = asFiniteNumber(hbRow?.last_tick);
        if (val !== undefined && val > 0) {
          schedulerLastTickAt = Math.floor(val);
        }
      }
    }

    const pendingByTrigger = new Map<string, { readonly pendingOccurrenceAt: number | null; readonly activeRunId: string | null }>();
    const triggersTable = tableNames.has("flows_triggers")
      ? "flows_triggers"
      : tableNames.has("triggers")
        ? "triggers"
        : undefined;
    if (triggersTable) {
      const colRows = db.prepare(`PRAGMA table_info(${triggersTable})`).all() as { readonly name?: unknown }[];
      const colNames = new Set(colRows.map((row) => (typeof row.name === "string" ? row.name : "")));
      const idCol = colNames.has("trigger_id") ? "trigger_id" : colNames.has("id") ? "id" : undefined;
      if (idCol && colNames.has("pending_at_ms")) {
        const hasActiveRun = colNames.has("active_run_id");
        const sql = hasActiveRun
          ? `SELECT ${idCol} AS tid, pending_at_ms, active_run_id FROM ${triggersTable}`
          : `SELECT ${idCol} AS tid, pending_at_ms FROM ${triggersTable}`;
        const rows = db.prepare(sql).all() as Record<string, unknown>[];
        for (const row of rows) {
          const tid = asNonEmptyString(row.tid);
          if (!tid) continue;
          const pending = asFiniteNumber(row.pending_at_ms);
          const activeRunId = hasActiveRun ? asNonEmptyString(row.active_run_id) ?? null : null;
          pendingByTrigger.set(tid, {
            pendingOccurrenceAt: pending !== undefined && pending > 0 ? Math.floor(pending) : null,
            activeRunId,
          });
        }
      }
    }

    const schedulerRunning =
      schedulerLastTickAt !== null && Date.now() - schedulerLastTickAt <= Math.max(1_000, schedulerStaleMs);

    return {
      schedulerLastTickAt,
      schedulerRunning,
      pendingByTrigger,
    };
  } catch {
    return empty;
  } finally {
    try {
      db?.close();
    } catch {
      void dbPath;
    }
  }
}

export async function probeSmithersCapability(
  projectRoot?: string,
  options?: SmithersAdapterOptions,
): Promise<SmithersStatusInfo> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const binaryPath = resolveSmithersBinary(options);
  if (!binaryPath) {
    return {
      available: false,
      status: "not_installed",
      schedulerRunning: false,
      schedulerLastTickAt: null,
      reason: "Smithers CLI (smthrs) is not installed. Install @smthrs/cli or set VIBEMUX_SMITHERS_BIN to enable local automations.",
    };
  }

  const now = Date.now();
  const cached = capabilityProbeCache.get(binaryPath);
  if (cached && now - cached.probedAt < CAPABILITY_CACHE_TTL_MS) {
    const dbInfo =
      cached.available && projectRoot
        ? readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs)
        : { schedulerLastTickAt: null, schedulerRunning: false, pendingByTrigger: new Map() };
    return {
      available: cached.available,
      status: cached.status,
      ...(cached.version !== undefined ? { version: cached.version } : {}),
      binaryPath: cached.binaryPath,
      schedulerRunning: dbInfo.schedulerRunning,
      schedulerLastTickAt: dbInfo.schedulerLastTickAt,
      ...(cached.reason !== undefined ? { reason: cached.reason } : {}),
    };
  }

  const [versionRes, helpRes] = await Promise.all([
    execSmithersRaw(binaryPath, ["--version"], Math.min(timeoutMs, 5_000)),
    execSmithersRaw(binaryPath, ["triggers", "--help"], Math.min(timeoutMs, 5_000)),
  ]);

  const versionLine = `${versionRes.stdout}\n${versionRes.stderr}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  const version = versionLine ? versionLine.slice(0, 64) : undefined;

  if (versionRes.exitCode !== 0) {
    const reason = `Smithers CLI at ${binaryPath} failed "--version": ${scrubSecrets(versionRes.stderr).slice(0, 200)}`;
    capabilityProbeCache.set(binaryPath, {
      available: false,
      status: "incompatible",
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      reason,
      probedAt: now,
    });
    return {
      available: false,
      status: "incompatible",
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      schedulerRunning: false,
      schedulerLastTickAt: null,
      reason,
    };
  }

  const helpCombined = `${helpRes.stdout}\n${helpRes.stderr}`.toLowerCase();
  const hasRequiredSubcommands =
    helpRes.exitCode === 0 &&
    helpCombined.includes("list") &&
    helpCombined.includes("register") &&
    helpCombined.includes("fire") &&
    helpCombined.includes("show");

  if (!hasRequiredSubcommands) {
    const reason = `Smithers CLI (${version ?? binaryPath}) does not support required "triggers" subcommands (list/register/fire/show)`;
    capabilityProbeCache.set(binaryPath, {
      available: false,
      status: "incompatible",
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      reason,
      probedAt: now,
    });
    return {
      available: false,
      status: "incompatible",
      binaryPath,
      ...(version !== undefined ? { version } : {}),
      schedulerRunning: false,
      schedulerLastTickAt: null,
      reason,
    };
  }

  capabilityProbeCache.set(binaryPath, {
    available: true,
    status: "ready",
    ...(version !== undefined ? { version } : {}),
    binaryPath,
    probedAt: now,
  });

  const dbInfo = projectRoot
    ? readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs)
    : { schedulerLastTickAt: null, schedulerRunning: false, pendingByTrigger: new Map() };

  return {
    available: true,
    status: "ready",
    ...(version !== undefined ? { version } : {}),
    binaryPath,
    schedulerRunning: dbInfo.schedulerRunning,
    schedulerLastTickAt: dbInfo.schedulerLastTickAt,
  };
}

function parseApprovalFromShowPayload(
  showPayload: unknown,
  approvalsList: readonly Record<string, unknown>[],
  triggerId: string,
  fallbackActiveRunId: string | null,
): { readonly activeRunId: string | null; readonly approvalStatus: string | null; readonly approvalSummary: string | null } {
  const root = asRecord(showPayload);
  const activeRun = asRecord(root?.activeRun);
  const activePlan = asRecord(root?.activePlan);
  const activeRunId = asNonEmptyString(activeRun?.runId ?? activeRun?.id) ?? fallbackActiveRunId;

  let approvalStatus: string | null = null;
  let approvalSummary: string | null = null;

  if (activePlan) {
    const planStatus = asNonEmptyString(
      activePlan.approvalStatus ?? activePlan.status ?? activePlan.state ?? activePlan.waitingReason,
    );
    const awaitingApproval = activePlan.awaitingApproval === true || activePlan.requiresApproval === true;
    const approvalObj = asRecord(activePlan.approval);
    const pendingApprovals = Array.isArray(activePlan.approvals)
      ? activePlan.approvals
      : Array.isArray(activePlan.pendingApprovals)
        ? activePlan.pendingApprovals
        : undefined;

    if (planStatus) {
      approvalStatus = planStatus;
    } else if (awaitingApproval || approvalObj || (pendingApprovals && pendingApprovals.length > 0)) {
      approvalStatus = "waiting-approval";
    }

    const summaryParts: string[] = [];
    const directSummary = asNonEmptyString(
      activePlan.approvalSummary ??
        activePlan.summary ??
        activePlan.reason ??
        approvalObj?.summary ??
        approvalObj?.reason ??
        approvalObj?.message,
    );
    if (directSummary) summaryParts.push(directSummary);

    const budgetObj = asRecord(activePlan.budget ?? approvalObj?.budget);
    const budgetText = asNonEmptyString(activePlan.budgetSummary ?? budgetObj?.summary);
    if (budgetText) {
      summaryParts.push(budgetText);
    } else if (budgetObj) {
      const maxUsd = asFiniteNumber(budgetObj.maxCostUsd ?? budgetObj.limitUsd ?? budgetObj.maxUsd);
      const maxTokens = asFiniteNumber(budgetObj.maxTokens ?? budgetObj.tokenLimit);
      if (maxUsd !== undefined) summaryParts.push(`Budget cap $${maxUsd.toFixed(2)}`);
      else if (maxTokens !== undefined) summaryParts.push(`Token cap ${String(Math.floor(maxTokens))}`);
    }

    if (summaryParts.length === 0 && pendingApprovals && pendingApprovals.length > 0) {
      const firstRec = asRecord(pendingApprovals[0]);
      const firstLabel = asNonEmptyString(firstRec?.summary ?? firstRec?.reason ?? firstRec?.title ?? firstRec?.tool);
      if (firstLabel) {
        summaryParts.push(firstLabel);
      } else {
        summaryParts.push(`${String(pendingApprovals.length)} pending approval(s)`);
      }
    }

    if (summaryParts.length > 0) {
      approvalSummary = scrubSecrets(summaryParts.join(" · ")).slice(0, 280);
    }
  }

  if (approvalStatus === null && activeRun) {
    const runStatus = asNonEmptyString(activeRun.status);
    const waitingReason = asNonEmptyString(activeRun.waitingReason);
    if (runStatus && runStatus.toLowerCase().includes("approval")) {
      approvalStatus = runStatus;
    } else if (waitingReason && waitingReason.toLowerCase().includes("approval")) {
      approvalStatus = "waiting-approval";
      if (!approvalSummary) approvalSummary = scrubSecrets(waitingReason).slice(0, 280);
    }
  }

  if (approvalStatus === null && approvalsList.length > 0) {
    const matched = approvalsList.find((item) => {
      const itemTriggerId = asNonEmptyString(item.triggerId);
      const itemRunId = asNonEmptyString(item.runId);
      return (
        (itemTriggerId !== undefined && itemTriggerId === triggerId) ||
        (activeRunId !== null && itemRunId !== undefined && itemRunId === activeRunId)
      );
    });
    if (matched) {
      approvalStatus = asNonEmptyString(matched.status) ?? "waiting-approval";
      const matchedSummary = asNonEmptyString(matched.summary ?? matched.reason ?? matched.message ?? matched.title);
      if (matchedSummary && !approvalSummary) {
        approvalSummary = scrubSecrets(matchedSummary).slice(0, 280);
      }
    }
  }

  return { activeRunId, approvalStatus, approvalSummary };
}

function parseTriggerRecord(
  raw: Record<string, unknown>,
  options?: {
    readonly pendingOccurrenceAt?: number | null;
    readonly activeRunId?: string | null;
    readonly lastFire?: AutomationLastFire | null;
    readonly approvalStatus?: string | null;
    readonly approvalSummary?: string | null;
    readonly gateConfig?: AutomationGateConfig | null;
  },
): AutomationTriggerRecord | undefined {
  const id = asNonEmptyString(raw.id ?? raw.triggerId);
  const flowId = asNonEmptyString(raw.flowId ?? raw.flow);
  const cron = asNonEmptyString(raw.cron);
  if (!id || !flowId || !cron) return undefined;
  const timezone = asNonEmptyString(raw.timezone) ?? "UTC";
  const overlap = normalizeOverlap(raw.overlap) ?? "skip";
  const catchUp = normalizeCatchUp(raw.catchUp) ?? "none";
  const maxCatchUpRaw = asFiniteNumber(raw.maxCatchUp);
  const maxCatchUp = maxCatchUpRaw !== undefined ? Math.max(0, Math.floor(maxCatchUpRaw)) : 0;
  const enabled = raw.enabled === true || raw.enabled === 1;
  const revRaw = asFiniteNumber(raw.revision);
  const revision = revRaw !== undefined ? Math.max(1, Math.floor(revRaw)) : 1;
  const registeredAtRaw = asFiniteNumber(raw.registeredAt ?? raw.registeredAtMs);
  const registeredAt = registeredAtRaw !== undefined ? Math.floor(registeredAtRaw) : null;
  const nextRunAt = enabled ? computeNextCronRunAt(cron, timezone) : null;
  const gate = options?.gateConfig ?? null;

  return {
    id,
    flowId,
    cron,
    timezone,
    overlap,
    catchUp,
    maxCatchUp,
    enabled,
    revision,
    registeredAt,
    nextRunAt,
    pendingOccurrenceAt: options?.pendingOccurrenceAt ?? null,
    activeRunId: options?.activeRunId ?? null,
    lastFire: options?.lastFire ?? null,
    approvalStatus: options?.approvalStatus ?? null,
    approvalSummary: options?.approvalSummary ?? null,
    ...(gate !== null
      ? {
          gateScript: gate.gateScript,
          gateTimeoutMs: gate.gateTimeoutMs,
          gateStateFile: gate.stateFile,
          lastGateOutcome: gate.lastOutcome,
          lastGateAt: gate.lastEvaluatedAt,
          gateSkipCount: gate.skipCount,
        }
      : {
          gateScript: null,
          gateTimeoutMs: null,
          gateStateFile: null,
          lastGateOutcome: null,
          lastGateAt: null,
          gateSkipCount: 0,
        }),
  };
}

function extractItemsArray(payload: unknown): readonly Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined);
  }
  const rec = asRecord(payload);
  if (rec && Array.isArray(rec.items)) {
    return rec.items.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined);
  }
  if (rec && Array.isArray(rec.triggers)) {
    return rec.triggers.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined);
  }
  if (rec && Array.isArray(rec.flows)) {
    return rec.flows.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined);
  }
  return [];
}

function parseLastFireMap(historyPayload: unknown): ReadonlyMap<string, AutomationLastFire> {
  const map = new Map<string, AutomationLastFire>();
  for (const item of extractItemsArray(historyPayload)) {
    const triggerId = asNonEmptyString(item.triggerId ?? item.id);
    if (!triggerId || map.has(triggerId)) continue;
    const occurrenceAt = asFiniteNumber(item.occurrenceAt ?? item.occurrenceAtMs ?? item.occurrence ?? item.firedAt);
    if (occurrenceAt === undefined) continue;
    const outcome = asNonEmptyString(item.outcome ?? item.status) ?? "unknown";
    const runId = asNonEmptyString(item.runId) ?? null;
    const errorText = asNonEmptyString(item.error);
    map.set(triggerId, {
      occurrenceAt: Math.floor(occurrenceAt),
      outcome,
      runId,
      error: errorText ? scrubSecrets(errorText).slice(0, 300) : null,
    });
  }
  return map;
}

function parseFlows(flowsPayload: unknown): readonly AutomationFlowOption[] {
  const out: AutomationFlowOption[] = [];
  const seen = new Set<string>();
  for (const item of extractItemsArray(flowsPayload)) {
    const id = asNonEmptyString(item.id ?? item.flowId ?? item.name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = asNonEmptyString(item.name ?? item.title) ?? id;
    const filePath = asNonEmptyString(item.path ?? item.filePath ?? item.file);
    const description = asNonEmptyString(item.description);
    out.push({
      id,
      name,
      ...(filePath !== undefined ? { path: filePath } : {}),
      ...(description !== undefined ? { description: scrubSecrets(description).slice(0, 200) } : {}),
    });
  }
  return out;
}

export async function listProjectAutomations(
  projectId: string,
  projectRoot: string,
  options?: SmithersAdapterOptions,
): Promise<AutomationsResponse> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const smithers = await probeSmithersCapability(projectRoot, options);
  if (!smithers.available || !smithers.binaryPath) {
    return {
      ok: true,
      projectId,
      projectRoot,
      smithers,
      triggers: [],
      flows: [],
      pendingApprovalsCount: 0,
    };
  }

  const bin = smithers.binaryPath;
  const dbInfo = readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs);

  const [listRes, historyRes, flowsRes, approvalsRes] = await Promise.all([
    execProjectCommand(bin, projectRoot, ["triggers", "list"], timeoutMs),
    execProjectCommand(bin, projectRoot, ["triggers", "history", "--limit", "30"], timeoutMs),
    execProjectCommand(bin, projectRoot, ["flow", "list"], timeoutMs),
    execProjectCommand(bin, projectRoot, ["approvals", "list"], timeoutMs),
  ]);

  if (listRes.exitCode !== 0) {
    const err = extractCliErrorMessage(listRes.stdout, listRes.stderr, "Failed to list Smithers triggers");
    throw new SmithersAdapterError(502, err.code, err.message);
  }

  const rawTriggers = extractItemsArray(parseJsonFromCli(listRes.stdout));
  const lastFireByTrigger = historyRes.exitCode === 0 ? parseLastFireMap(parseJsonFromCli(historyRes.stdout)) : new Map<string, AutomationLastFire>();
  const flows = flowsRes.exitCode === 0 ? parseFlows(parseJsonFromCli(flowsRes.stdout)) : [];
  const approvalsList = approvalsRes.exitCode === 0 ? extractItemsArray(parseJsonFromCli(approvalsRes.stdout)) : [];

  const showById = new Map<string, unknown>();
  const triggerIds = rawTriggers
    .map((item) => asNonEmptyString(item.id ?? item.triggerId))
    .filter((id): id is string => id !== undefined);

  for (const triggerId of triggerIds) {
    const showRes = await execProjectCommand(bin, projectRoot, ["triggers", "show", triggerId], timeoutMs);
    if (showRes.exitCode === 0) {
      showById.set(triggerId, parseJsonFromCli(showRes.stdout));
    }
  }

  const gatesByTrigger = readProjectAutomationGates(projectRoot, options?.gateStateDir);
  const triggers: AutomationTriggerRecord[] = [];
  for (const raw of rawTriggers) {
    const triggerId = asNonEmptyString(raw.id ?? raw.triggerId);
    if (!triggerId) continue;
    const dbTrigger = dbInfo.pendingByTrigger.get(triggerId);
    const approval = parseApprovalFromShowPayload(
      showById.get(triggerId),
      approvalsList,
      triggerId,
      dbTrigger?.activeRunId ?? null,
    );
    const parsed = parseTriggerRecord(raw, {
      pendingOccurrenceAt: dbTrigger?.pendingOccurrenceAt ?? null,
      activeRunId: approval.activeRunId,
      lastFire: lastFireByTrigger.get(triggerId) ?? null,
      approvalStatus: approval.approvalStatus,
      approvalSummary: approval.approvalSummary,
      gateConfig: gatesByTrigger.get(triggerId) ?? null,
    });
    if (parsed) triggers.push(parsed);
  }

  const waitingTriggerCount = triggers.filter(
    (item) => item.approvalStatus !== null && item.approvalStatus !== undefined && item.approvalStatus.toLowerCase().includes("approval"),
  ).length;

  return {
    ok: true,
    projectId,
    projectRoot,
    smithers: {
      ...smithers,
      schedulerRunning: dbInfo.schedulerRunning,
      schedulerLastTickAt: dbInfo.schedulerLastTickAt,
    },
    triggers,
    flows,
    pendingApprovalsCount: Math.max(approvalsList.length, waitingTriggerCount),
  };
}

async function requireReadySmithersBinary(
  projectRoot: string,
  options?: SmithersAdapterOptions,
): Promise<{ readonly binaryPath: string; readonly smithers: SmithersStatusInfo }> {
  const smithers = await probeSmithersCapability(projectRoot, options);
  if (!smithers.available || !smithers.binaryPath) {
    throw new SmithersAdapterError(
      503,
      "SMITHERS_UNAVAILABLE",
      smithers.reason ?? "Smithers CLI (smthrs) is not available",
    );
  }
  return { binaryPath: smithers.binaryPath, smithers };
}

export async function registerProjectAutomation(
  projectRoot: string,
  input: RegisterAutomationInput,
  options?: SmithersAdapterOptions,
): Promise<AutomationTriggerRecord> {
  const id = input.id.trim();
  if (!isValidAutomationTriggerId(id)) {
    throw new SmithersAdapterError(400, "INVALID_TRIGGER_ID", `Invalid trigger ID: ${JSON.stringify(input.id)}`);
  }
  const flowId = input.flowId.trim();
  if (!VALID_FLOW_ID_RE.test(flowId)) {
    throw new SmithersAdapterError(400, "INVALID_FLOW_ID", `Invalid flow ID: ${JSON.stringify(input.flowId)}`);
  }
  const cronExpr = input.cron.trim();
  const timezone = input.timezone?.trim() || "UTC";
  if (Option.isNone(DateTime.zoneMakeNamed(timezone))) {
    throw new SmithersAdapterError(400, "INVALID_TIMEZONE", `Unsupported IANA timezone: ${JSON.stringify(timezone)}`);
  }
  if (computeNextCronRunAt(cronExpr, timezone) === null) {
    throw new SmithersAdapterError(400, "INVALID_CRON", `Invalid cron expression: ${JSON.stringify(cronExpr)}`);
  }
  const overlap = input.overlap !== undefined ? normalizeOverlap(input.overlap) : "skip";
  if (overlap === undefined) {
    throw new SmithersAdapterError(
      400,
      "INVALID_OVERLAP",
      `Unsupported overlap policy ${JSON.stringify(input.overlap)}; expected skip, buffer-one, or supersede`,
    );
  }
  const catchUp = input.catchUp !== undefined ? normalizeCatchUp(input.catchUp) : "none";
  if (catchUp === undefined) {
    throw new SmithersAdapterError(
      400,
      "INVALID_CATCH_UP",
      `Unsupported catchUp policy ${JSON.stringify(input.catchUp)}; expected none, one, or all`,
    );
  }
  const maxCatchUp =
    input.maxCatchUp !== undefined
      ? Number.isInteger(input.maxCatchUp) && input.maxCatchUp >= 0
        ? input.maxCatchUp
        : -1
      : 0;
  if (maxCatchUp < 0) {
    throw new SmithersAdapterError(400, "INVALID_MAX_CATCH_UP", "maxCatchUp must be a non-negative integer");
  }
  const enabled = input.enabled === true;

  const { binaryPath } = await requireReadySmithersBinary(projectRoot, options);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const args = [
    "triggers",
    "register",
    id,
    "--flow",
    flowId,
    "--cron",
    cronExpr,
    "--timezone",
    timezone,
    "--overlap",
    overlap,
    "--catch-up",
    catchUp,
    "--max-catch-up",
    String(maxCatchUp),
    enabled ? "--enabled" : "--no-enabled",
  ];
  const res = await execProjectCommand(binaryPath, projectRoot, args, timeoutMs);
  if (res.exitCode !== 0) {
    const err = extractCliErrorMessage(res.stdout, res.stderr, `Failed to register trigger "${id}"`);
    throw new SmithersAdapterError(400, err.code, err.message);
  }

  const parsedPayload = asRecord(parseJsonFromCli(res.stdout));
  const triggerObj = asRecord(parsedPayload?.trigger) ?? parsedPayload;
  const gateConfig =
    input.gateScript !== undefined
      ? setProjectAutomationGate(projectRoot, id, input.gateScript, input.gateTimeoutMs, options?.gateStateDir)
      : readProjectAutomationGates(projectRoot, options?.gateStateDir).get(id) ?? null;
  const record = triggerObj ? parseTriggerRecord(triggerObj, { gateConfig }) : undefined;
  if (!record) {
    throw new SmithersAdapterError(502, "SMITHERS_INVALID_RESPONSE", "Smithers triggers register returned unexpected JSON");
  }
  return record;
}

export async function setProjectAutomationEnabled(
  projectRoot: string,
  triggerIdRaw: string,
  enabled: boolean,
  options?: SmithersAdapterOptions,
): Promise<AutomationTriggerRecord> {
  const triggerId = triggerIdRaw.trim();
  if (!isValidAutomationTriggerId(triggerId)) {
    throw new SmithersAdapterError(400, "INVALID_TRIGGER_ID", `Invalid trigger ID: ${JSON.stringify(triggerIdRaw)}`);
  }
  const { binaryPath } = await requireReadySmithersBinary(projectRoot, options);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const subcommand = enabled ? "enable" : "disable";
  const res = await execProjectCommand(binaryPath, projectRoot, ["triggers", subcommand, triggerId], timeoutMs);
  if (res.exitCode !== 0) {
    const err = extractCliErrorMessage(res.stdout, res.stderr, `Failed to ${subcommand} trigger "${triggerId}"`);
    const status = err.message.toLowerCase().includes("not found") ? 404 : 400;
    throw new SmithersAdapterError(status, err.code, err.message);
  }
  const parsedPayload = asRecord(parseJsonFromCli(res.stdout));
  const triggerObj = asRecord(parsedPayload?.trigger) ?? parsedPayload;
  const dbInfo = readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs);
  const dbTrigger = dbInfo.pendingByTrigger.get(triggerId);
  const record = triggerObj
    ? parseTriggerRecord(triggerObj, {
        pendingOccurrenceAt: dbTrigger?.pendingOccurrenceAt ?? null,
        activeRunId: dbTrigger?.activeRunId ?? null,
      })
    : undefined;
  if (!record) {
    throw new SmithersAdapterError(502, "SMITHERS_INVALID_RESPONSE", `Smithers triggers ${subcommand} returned unexpected JSON`);
  }
  return record;
}

export async function fireProjectAutomation(
  projectRoot: string,
  triggerIdRaw: string,
  occurrence: number,
  options?: SmithersAdapterOptions,
): Promise<AutomationFireResponse> {
  const triggerId = triggerIdRaw.trim();
  if (!isValidAutomationTriggerId(triggerId)) {
    throw new SmithersAdapterError(400, "INVALID_TRIGGER_ID", `Invalid trigger ID: ${JSON.stringify(triggerIdRaw)}`);
  }
  if (!Number.isSafeInteger(occurrence) || occurrence <= 0) {
    throw new SmithersAdapterError(
      400,
      "INVALID_OCCURRENCE",
      "occurrence must be a positive integer Unix timestamp in milliseconds for retry-safe idempotency",
    );
  }
  const fallbackIdempotencyKey = `${triggerId}:${new Date(occurrence).toISOString()}`;
  const storedGate = readProjectAutomationGates(projectRoot, options?.gateStateDir).get(triggerId);
  const effectiveGateScript = options?.gateScriptOverride?.trim() || storedGate?.gateScript;
  let gateResult: AutomationGateEvaluationResult | undefined;
  if (effectiveGateScript && options?.bypassGate !== true) {
    gateResult = await evaluateAutomationGate(projectRoot, triggerId, effectiveGateScript, {
      timeoutMs: options?.gateTimeoutMsOverride ?? storedGate?.gateTimeoutMs,
      gateStateDir: options?.gateStateDir,
    });
    if (gateResult.skipped) {
      const dbInfo = readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs);
      return {
        ok: true,
        triggerId,
        occurrence: Math.floor(occurrence),
        queued: false,
        skipped: true,
        outcome: gateResult.outcome,
        tokensUsed: 0,
        ...(gateResult.decision === "error"
          ? { gateError: gateResult.stderr || `Gate script exited with status ${String(gateResult.exitCode)}` }
          : {}),
        stateFile: gateResult.stateFile,
        idempotencyKey: fallbackIdempotencyKey,
        schedulerRunning: dbInfo.schedulerRunning,
      };
    }
  }
  const { binaryPath } = await requireReadySmithersBinary(projectRoot, options);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const res = await execProjectCommand(binaryPath, projectRoot, ["triggers", "fire", triggerId, "--occurrence", String(occurrence)], timeoutMs);
  if (res.exitCode !== 0) {
    const err = extractCliErrorMessage(res.stdout, res.stderr, `Failed to fire trigger "${triggerId}"`);
    const lowerMsg = err.message.toLowerCase();
    const status = lowerMsg.includes("not found") ? 404 : lowerMsg.includes("enable") ? 409 : 400;
    throw new SmithersAdapterError(status, err.code, err.message);
  }

  const parsedPayload = asRecord(parseJsonFromCli(res.stdout));
  const idempotencyKey = asNonEmptyString(parsedPayload?.idempotencyKey) ?? fallbackIdempotencyKey;
  const dbInfo = readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs);

  return {
    ok: true,
    triggerId: asNonEmptyString(parsedPayload?.triggerId) ?? triggerId,
    occurrence: Math.floor(asFiniteNumber(parsedPayload?.occurrence) ?? occurrence),
    queued: true,
    skipped: false,
    outcome: gateResult ? "passed" : "queued",
    ...(gateResult?.stdout ? { gateOutput: gateResult.stdout } : {}),
    ...(gateResult ? { stateFile: gateResult.stateFile } : {}),
    idempotencyKey,
    schedulerRunning: dbInfo.schedulerRunning,
  };
}
