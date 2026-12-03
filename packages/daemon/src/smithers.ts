// spec/core/bridge.md, "Optional local Smithers (smthrs) automations adapter preserving Smithers Control approval and budget semantics"
import { execFile } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Cron, DateTime, Option, Result } from "effect";
import { isValidEntityId, scrubSecrets } from "@vibemux/core";
import { findExecutable } from "./pty.ts";

export type SmithersAvailabilityStatus = "ready" | "not_installed" | "incompatible";
export type AutomationOverlapPolicy = "skip" | "buffer-one" | "supersede";
export type AutomationCatchUpPolicy = "none" | "one" | "all";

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
  readonly queued: true;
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
}

export interface SmithersAdapterOptions {
  readonly smithersBinary?: string;
  readonly timeoutMs?: number;
  readonly schedulerStaleMs?: number;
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
const DEFAULT_SCHEDULER_STALE_MS = 60_000;
const CAPABILITY_CACHE_TTL_MS = 30_000;
const MAX_CLI_BUFFER_BYTES = 4 * 1024 * 1024;
const VALID_FLOW_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/;
const BAZEL_TRIGGER_ID_RE = /^\/\/(?:[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*)?:[a-zA-Z0-9._-]+$/;

interface CachedCapabilityProbe {
  readonly available: boolean;
  readonly status: SmithersAvailabilityStatus;
  readonly version?: string;
  readonly binaryPath: string;
  readonly reason?: string;
  readonly probedAt: number;
}

const capabilityProbeCache = new Map<string, CachedCapabilityProbe>();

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

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let cursor = 0;
  const lanes = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      for (;;) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) return;
        const item = items[idx];
        if (item !== undefined) {
          results[idx] = await worker(item);
        }
      }
    }),
  );
  return results;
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
    execSmithersRaw(bin, ["triggers", "list", "--root", projectRoot, "--format", "json"], timeoutMs),
    execSmithersRaw(bin, ["triggers", "history", "--limit", "30", "--root", projectRoot, "--format", "json"], timeoutMs),
    execSmithersRaw(bin, ["flow", "list", "--root", projectRoot, "--format", "json"], timeoutMs),
    execSmithersRaw(bin, ["approvals", "list", "--root", projectRoot, "--format", "json"], timeoutMs),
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

  await runWithConcurrency(triggerIds, 4, async (triggerId) => {
    const showRes = await execSmithersRaw(
      bin,
      ["triggers", "show", triggerId, "--root", projectRoot, "--format", "json"],
      timeoutMs,
    );
    if (showRes.exitCode === 0) {
      showById.set(triggerId, parseJsonFromCli(showRes.stdout));
    }
  });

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
    "--root",
    projectRoot,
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
    "--format",
    "json",
  ];
  const res = await execSmithersRaw(binaryPath, args, timeoutMs);
  if (res.exitCode !== 0) {
    const err = extractCliErrorMessage(res.stdout, res.stderr, `Failed to register trigger "${id}"`);
    throw new SmithersAdapterError(400, err.code, err.message);
  }

  const parsedPayload = asRecord(parseJsonFromCli(res.stdout));
  const triggerObj = asRecord(parsedPayload?.trigger) ?? parsedPayload;
  const record = triggerObj ? parseTriggerRecord(triggerObj) : undefined;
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
  const res = await execSmithersRaw(
    binaryPath,
    ["triggers", subcommand, triggerId, "--root", projectRoot, "--format", "json"],
    timeoutMs,
  );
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
  const { binaryPath } = await requireReadySmithersBinary(projectRoot, options);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SMITHERS_TIMEOUT_MS;
  const res = await execSmithersRaw(
    binaryPath,
    ["triggers", "fire", triggerId, "--root", projectRoot, "--occurrence", String(occurrence), "--format", "json"],
    timeoutMs,
  );
  if (res.exitCode !== 0) {
    const err = extractCliErrorMessage(res.stdout, res.stderr, `Failed to fire trigger "${triggerId}"`);
    const lowerMsg = err.message.toLowerCase();
    const status = lowerMsg.includes("not found") ? 404 : lowerMsg.includes("enable") ? 409 : 400;
    throw new SmithersAdapterError(status, err.code, err.message);
  }

  const parsedPayload = asRecord(parseJsonFromCli(res.stdout));
  const idempotencyKey =
    asNonEmptyString(parsedPayload?.idempotencyKey) ?? `${triggerId}:${new Date(occurrence).toISOString()}`;
  const dbInfo = readSmithersControlDbReadOnly(projectRoot, options?.schedulerStaleMs);

  return {
    ok: true,
    triggerId: asNonEmptyString(parsedPayload?.triggerId) ?? triggerId,
    occurrence: Math.floor(asFiniteNumber(parsedPayload?.occurrence) ?? occurrence),
    queued: true,
    idempotencyKey,
    schedulerRunning: dbInfo.schedulerRunning,
  };
}
