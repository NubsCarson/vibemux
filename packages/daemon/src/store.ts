// spec/core/quota.md, "Quota state tracks registered profiles, usage windows, cooldowns, and the active account"; spec/core/session.md, "Projects own one canonical root session and zero or more child sessions"; spec/core/worktree.md, "Worktree state tracks active count, disk floor, verification, and backup SHA"; spec/core/bridge.md, "Mesh nodes and cross-agent tasks enforce idempotency and approval state"
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import {
  normalizePermissionMode,
  normalizeProviderId,
  parseHarnessId,
  scrubSecrets,
  type Bridge,
  type Osc7501State,
  type RateLimitWindow,
  type Worktree,
} from "@vibemux/core";
import { getAttachmentKind, parseAttachmentMimeType, type AttachmentRecord } from "./attachments.ts";
import type { AntigravityContinueReceipt } from "./antigravityBridge.ts";
import {
  BOOTSTRAP_PRIMARY_ROW_ID,
  filterAllowedDeviceScopes,
  generateHostId,
  type BootstrapEnrollmentRecord,
  type DeviceGrantRecord,
  type DeviceGrantScope,
  type DeviceGrantSource,
  type EnrollmentStatus,
  type PendingDeviceEnrollmentRecord,
} from "./deviceGrants.ts";
import { FusionAdapterError, type FusionReviewRun, type FusionReviewStartResponse } from "./fusions.ts";
import {
  VIBE_COORDINATOR_ID,
  parseInteractionMode,
  parseReasoningEffort,
  parseRunnerMode,
  parseSafetyPostureId,
  type AccountRecord,
  type AuditRecord,
  type BridgeTaskDisplayStatus,
  type BridgeTaskRecord,
  type HarnessId,
  type InteractionMode,
  type McpAttachmentKind,
  type McpAttachmentRecord,
  type McpTransportKind,
  type NodeDisplayKind,
  type NodeRecord,
  type PermissionMode,
  type ProjectRecord,
  type ProjectScript,
  type ProviderId,
  type QueuedPromptRecord,
  type QuotaEventRecord,
  type ReasoningEffort,
  type RunnerMode,
  type SafetyPostureId,
  type SearchHit,
  type SessionCheckpointRecord,
  type SessionChunkRecord,
  type SessionDisplayStatus,
  type SessionRecord,
  type StructuredItem,
  type StructuredTurn,
  type WorktreeRecord,
} from "./types.vibe";

export type MachineName = "quota" | "session" | "worktree" | "bridge";

export class CorruptMachineStateError extends Error {
  readonly machine: MachineName;

  constructor(machine: MachineName, detail: string) {
    super(`Corrupt persisted machine state for "${machine}": ${detail}`);
    this.name = "CorruptMachineStateError";
    this.machine = machine;
  }
}

interface SqlRow {
  readonly [key: string]: unknown;
}

const MAX_FTS_QUERY_CHARS = 256;
const MAX_FTS_TOKENS = 12;
const MAX_FTS_TOKEN_CHARS = 64;
const MAX_AUDIT_ROWS = 10_000;
const MAX_CHUNKS_PER_SESSION = 20_000;
const MAX_QUOTA_EVENTS = 50_000;
const QUOTA_EVENT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const USED_GRANT_RETENTION_MS = 24 * 60 * 60 * 1000;
const WHITESPACE_RE = /\s+/;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asBool(value: unknown): boolean {
  return value === 1 || value === true;
}

function asStringArray(value: unknown): readonly string[] {
  if (typeof value !== "string" || value.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function asOptionalStringArray(value: unknown): readonly string[] | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : undefined;
  } catch {
    return undefined;
  }
}

function asStringMap(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(parsed)) {
      if (typeof item === "string") out[key] = item;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function sliceTailSafe(text: string, maxChars: number): string {
  const limit = Math.max(0, Math.floor(maxChars));
  if (text.length <= limit) return text;
  if (limit === 0) return "";
  let start = text.length - limit;
  const code = text.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff && start + 1 < text.length) {
    start += 1;
  }
  return text.slice(start);
}

function toFtsQuery(raw: string): string {
  const bounded = raw.trim().slice(0, MAX_FTS_QUERY_CHARS);
  if (bounded.length === 0) return "";
  const tokens = bounded
    .split(WHITESPACE_RE)
    .map((token) => token.replaceAll('"', "").replaceAll("\u0000", "").trim().slice(0, MAX_FTS_TOKEN_CHARS))
    .filter((token) => token.length > 0)
    .slice(0, MAX_FTS_TOKENS);
  if (tokens.length === 0) return "";
  return tokens.map((token) => `"${token}"*`).join(" AND ");
}

function mapProjectRow(row: SqlRow): ProjectRecord {
  return {
    id: asString(row.id),
    name: asString(row.name),
    rootPath: asString(row.root_path),
    rootSessionId: asString(row.root_session_id),
    defaultBranch: asString(row.default_branch, "main"),
    autoMerge: asBool(row.auto_merge),
    pinnedAccountId: asNullableString(row.pinned_account_id),
    createdAt: asNumber(row.created_at),
    activeSessions: asNumber(row.active_sessions),
  };
}

function mapSessionRow(row: SqlRow): Omit<SessionRecord, "alive" | "recentOutput" | "queuedPrompts"> {
  const harness: HarnessId = parseHarnessId(row.harness) ?? "shell";
  const permissionMode: PermissionMode = normalizePermissionMode(row.permission_mode);
  const runnerMode: RunnerMode = parseRunnerMode(row.runner_mode) ?? "pty";
  const interactionMode: InteractionMode = parseInteractionMode(row.interaction_mode) ?? "build";
  const modelId = asNullableString(row.model_id);
  const reasoningEffort = parseReasoningEffort(row.reasoning_effort);
  const nativeThreadId = asNullableString(row.native_thread_id);
  return {
    id: asString(row.id),
    projectId: asString(row.project_id),
    parentId: asString(row.parent_id),
    rootId: asString(row.root_id),
    harness,
    ...(asString(row.model_connection_id) ? { modelConnectionId: asString(row.model_connection_id) } : {}),
    permissionMode,
    accountId: asString(row.account_id),
    worktreePath: asString(row.worktree_path),
    branch: asString(row.branch),
    status: asString(row.status, "idle") as SessionDisplayStatus,
    oscState: asString(row.osc_state, "idle") as Osc7501State,
    oscMessage: asString(row.osc_message),
    pid: asNullableNumber(row.pid),
    archived: asBool(row.archived),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
    lineCount: asNumber(row.line_count),
    runnerMode,
    interactionMode,
    ...(modelId !== null ? { modelId } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(nativeThreadId !== null ? { nativeThreadId } : {}),
    alwaysResume: asBool(row.always_resume),
    notifyOnCompletion: asBool(row.notify_on_completion),
  };
}

function mapAccountRow(row: SqlRow): AccountRecord {
  const provider: ProviderId = normalizeProviderId(row.provider) ?? "anthropic";
  return {
    id: asString(row.id),
    provider,
    label: asString(row.label),
    profileDir: asString(row.profile_dir),
    used5h: asNumber(row.used_5h),
    cap5h: asNumber(row.cap_5h, 100000),
    usedWeekly: asNumber(row.used_weekly),
    capWeekly: asNumber(row.cap_weekly, 1000000),
    cooldownUntil: asNullableNumber(row.cooldown_until),
    active: asBool(row.active),
    disabled: asBool(row.disabled),
  };
}

function mapWorktreeRow(row: SqlRow): WorktreeRecord {
  const rawStatus = asString(row.status, "WtActive") as Worktree.WorktreeStatus;
  const pruned = asBool(row.pruned) || rawStatus === "WtPruned";
  return {
    id: asString(row.id),
    projectId: asString(row.project_id),
    repoRoot: asString(row.repo_root),
    path: asString(row.path),
    branch: asString(row.branch),
    sizeMb: asNumber(row.size_mb, 1),
    dirty: pruned ? false : asBool(row.dirty),
    unpushedCommits: pruned ? 0 : asNumber(row.unpushed_commits),
    mergedToDevelop: asBool(row.merged_to_develop),
    testsPassed: asBool(row.tests_passed),
    backedUp: asBool(row.backed_up),
    backupRef: asString(row.backup_ref),
    pruned,
    external: asBool(row.external),
    source: asString(row.source, "vibemux"),
    status: pruned ? "WtPruned" : rawStatus,
  };
}

function mapNodeRow(row: SqlRow): NodeRecord {
  const allowed = asOptionalStringArray(row.allowed_capabilities_json);
  const hasToken = asBool(row.has_token);
  const vncUrl = asString(row.vnc_url).trim();
  const base: NodeRecord = {
    id: asString(row.id),
    name: asString(row.name),
    kind: asString(row.kind, "Mac") as NodeDisplayKind,
    endpoint: asString(row.endpoint),
    online: asBool(row.online),
    capabilities: asStringArray(row.capabilities_json),
    ...(hasToken ? { hasToken: true } : {}),
    ...(vncUrl.length > 0 ? { vncUrl } : {}),
    lastSeenAt: asNumber(row.last_seen_at),
  };
  return allowed !== undefined ? { ...base, allowedCapabilities: allowed } : base;
}

function mapBridgeTaskRow(row: SqlRow): BridgeTaskRecord {
  const rawActor = asString(row.decided_by);
  const decidedBy: Bridge.BridgeActor = rawActor === "ActorHuman" ? "ActorHuman" : "ActorAgent";
  return {
    id: asString(row.id),
    idempotencyKey: asString(row.idempotency_key),
    sourceHarness: asString(row.source_harness),
    targetNodeId: asString(row.target_node_id),
    targetHarness: asString(row.target_harness),
    prompt: asString(row.prompt),
    requiresApproval: asBool(row.requires_approval),
    status: asString(row.status, "queued") as BridgeTaskDisplayStatus,
    approved: asBool(row.approved),
    decidedBy,
    response: asString(row.response),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
  };
}

function mapDeviceGrantRow(row: SqlRow): DeviceGrantRecord {
  const rawSource = asString(row.source, "bootstrap");
  const source: DeviceGrantSource =
    rawSource === "qr" || rawSource === "manual" ? rawSource : "bootstrap";
  return {
    grantId: asString(row.grant_id),
    deviceId: asString(row.device_id),
    deviceLabel: asString(row.device_label),
    tokenHash: asString(row.token_hash),
    scopes: filterAllowedDeviceScopes(asStringArray(row.scopes_json)),
    source,
    createdAt: asNumber(row.created_at),
    lastUsedAt: asNullableNumber(row.last_used_at),
    expiresAt: asNullableNumber(row.expires_at),
    revokedAt: asNullableNumber(row.revoked_at),
  };
}

function mapPendingEnrollmentRow(row: SqlRow): PendingDeviceEnrollmentRecord {
  const rawStatus = asString(row.status, "pending_approval");
  const status: EnrollmentStatus =
    rawStatus === "approved" || rawStatus === "denied" || rawStatus === "claimed" || rawStatus === "expired"
      ? rawStatus
      : "pending_approval";
  const rawApproved = asOptionalStringArray(row.approved_scopes_json);
  const rawIssuedGrant = asString(row.issued_grant_id);
  return {
    enrollmentId: asString(row.enrollment_id),
    deviceId: asString(row.device_id),
    deviceLabel: asString(row.device_label),
    devicePublicKey: asString(row.device_public_key),
    deviceKeyFingerprint: asString(row.device_key_fingerprint),
    approvalCode: asString(row.approval_code),
    claimSecretHash: asString(row.claim_secret_hash),
    requestedScopes: filterAllowedDeviceScopes(asStringArray(row.requested_scopes_json)),
    approvedScopes: rawApproved !== undefined ? filterAllowedDeviceScopes(rawApproved) : null,
    status,
    issuedGrantId: rawIssuedGrant.length > 0 ? rawIssuedGrant : null,
    createdAt: asNumber(row.created_at),
    expiresAt: asNumber(row.expires_at),
    decidedAt: asNullableNumber(row.decided_at),
    claimedAt: asNullableNumber(row.claimed_at),
  };
}

function mapBootstrapEnrollmentRow(row: SqlRow): BootstrapEnrollmentRecord {
  return {
    id: asString(row.id, BOOTSTRAP_PRIMARY_ROW_ID),
    enabled: asBool(row.enabled),
    hostId: asString(row.host_id),
    secretHash: asString(row.secret_hash),
    rotatedAt: asNumber(row.rotated_at),
    expiresAt: asNullableNumber(row.expires_at),
    redemptionsCount: asNumber(row.redemptions_count),
    revokedAt: asNullableNumber(row.revoked_at),
  };
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS machine_states (
  name TEXT PRIMARY KEY,
  state_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  root_session_id TEXT NOT NULL,
  default_branch TEXT NOT NULL,
  auto_merge INTEGER NOT NULL DEFAULT 0,
  pinned_account_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  parent_id TEXT NOT NULL DEFAULT '',
  root_id TEXT NOT NULL,
  harness TEXT NOT NULL,
  permission_mode TEXT NOT NULL DEFAULT 'supervised',
  account_id TEXT NOT NULL DEFAULT '',
  worktree_path TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idle',
  osc_state TEXT NOT NULL DEFAULT 'idle',
  osc_message TEXT NOT NULL DEFAULT '',
  pid INTEGER,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  line_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE IF NOT EXISTS session_checkpoints (
  session_id TEXT NOT NULL,
  turn INTEGER NOT NULL,
  ref_name TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, turn),
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE TABLE IF NOT EXISTS session_prompt_queue (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE TABLE IF NOT EXISTS session_chunks (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  text TEXT NOT NULL,
  osc_state TEXT NOT NULL DEFAULT 'idle',
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS session_chunks_fts USING fts5(
  session_id UNINDEXED,
  project_id UNINDEXED,
  text,
  content='session_chunks',
  content_rowid='seq'
);

CREATE TRIGGER IF NOT EXISTS session_chunks_ai AFTER INSERT ON session_chunks BEGIN
  INSERT INTO session_chunks_fts(rowid, session_id, project_id, text)
  VALUES (new.seq, new.session_id, new.project_id, new.text);
END;

CREATE TRIGGER IF NOT EXISTS session_chunks_ad AFTER DELETE ON session_chunks BEGIN
  INSERT INTO session_chunks_fts(session_chunks_fts, rowid, session_id, project_id, text)
  VALUES ('delete', old.seq, old.session_id, old.project_id, old.text);
END;

CREATE TRIGGER IF NOT EXISTS session_chunks_au AFTER UPDATE ON session_chunks BEGIN
  INSERT INTO session_chunks_fts(session_chunks_fts, rowid, session_id, project_id, text)
  VALUES ('delete', old.seq, old.session_id, old.project_id, old.text);
  INSERT INTO session_chunks_fts(rowid, session_id, project_id, text)
  VALUES (new.seq, new.session_id, new.project_id, new.text);
END;

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  profile_dir TEXT NOT NULL DEFAULT '',
  used_5h INTEGER NOT NULL DEFAULT 0,
  cap_5h INTEGER NOT NULL DEFAULT 100000,
  used_weekly INTEGER NOT NULL DEFAULT 0,
  cap_weekly INTEGER NOT NULL DEFAULT 1000000,
  cooldown_until INTEGER,
  active INTEGER NOT NULL DEFAULT 0,
  disabled INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quota_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  window TEXT NOT NULL DEFAULT 'unknown',
  cooldown_seconds INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  ts INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id)
);

CREATE TABLE IF NOT EXISTS quota_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  allow_cross_provider_failover INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bridge_policy (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  safety_posture TEXT NOT NULL DEFAULT 'supervised',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS session_attachments (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  path TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE TABLE IF NOT EXISTS worktrees (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  repo_root TEXT NOT NULL,
  path TEXT NOT NULL,
  branch TEXT NOT NULL,
  size_mb INTEGER NOT NULL DEFAULT 1,
  dirty INTEGER NOT NULL DEFAULT 0,
  unpushed_commits INTEGER NOT NULL DEFAULT 0,
  merged_to_develop INTEGER NOT NULL DEFAULT 0,
  tests_passed INTEGER NOT NULL DEFAULT 0,
  backed_up INTEGER NOT NULL DEFAULT 0,
  backup_ref TEXT NOT NULL DEFAULT '',
  pruned INTEGER NOT NULL DEFAULT 0,
  external INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'vibemux',
  status TEXT NOT NULL DEFAULT 'WtActive',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  endpoint TEXT NOT NULL DEFAULT '',
  online INTEGER NOT NULL DEFAULT 1,
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  allowed_capabilities_json TEXT,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS node_secrets (
  node_id TEXT PRIMARY KEY,
  bearer_token TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS node_screen_urls (
  node_id TEXT PRIMARY KEY,
  vnc_url TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pairing_grants (
  code_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE IF NOT EXISTS paired_tokens (
  token_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS device_grants (
  grant_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_label TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes_json TEXT NOT NULL,
  source TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  expires_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS bootstrap_enrollments (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  host_id TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  rotated_at INTEGER NOT NULL,
  expires_at INTEGER,
  redemptions_count INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS pending_device_enrollments (
  enrollment_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_label TEXT NOT NULL,
  device_public_key TEXT NOT NULL,
  device_key_fingerprint TEXT NOT NULL,
  approval_code TEXT NOT NULL,
  claim_secret_hash TEXT NOT NULL,
  requested_scopes_json TEXT NOT NULL,
  approved_scopes_json TEXT,
  status TEXT NOT NULL,
  issued_grant_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  claimed_at INTEGER
);

CREATE TABLE IF NOT EXISTS bridge_tasks (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  source_harness TEXT NOT NULL,
  target_node_id TEXT NOT NULL,
  target_harness TEXT NOT NULL,
  prompt TEXT NOT NULL,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  decided_by TEXT NOT NULL DEFAULT 'ActorAgent',
  response TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (target_node_id) REFERENCES nodes(id)
);

CREATE TABLE IF NOT EXISTS mcp_attachments (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  transport TEXT NOT NULL,
  command_or_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'configured',
  tools_count INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS antigravity_continue_dedup (
  idempotency_key TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  root_conversation_id TEXT NOT NULL,
  queued_while_active INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fusion_reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  diff_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE TABLE IF NOT EXISTS fusion_review_requests (
  idempotency_key TEXT PRIMARY KEY,
  run_id TEXT NOT NULL
);
INSERT OR IGNORE INTO fusion_review_requests (idempotency_key, run_id)
SELECT idempotency_key, id FROM fusion_reviews;
CREATE INDEX IF NOT EXISTS idx_fusion_reviews_project_created ON fusion_reviews(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS session_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  json TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE TABLE IF NOT EXISTS session_turn_items (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

CREATE TABLE IF NOT EXISTS project_scripts (
  project_id TEXT NOT NULL,
  script_id TEXT NOT NULL,
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, script_id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
);

DROP INDEX IF EXISTS idx_checkpoints_session_turn;
DROP INDEX IF EXISTS idx_audit_ts;
DROP INDEX IF EXISTS idx_sessions_project;
DROP INDEX IF EXISTS idx_quota_events_account_ts;
CREATE INDEX IF NOT EXISTS idx_sessions_project_archived ON sessions(project_id, archived);
CREATE INDEX IF NOT EXISTS idx_chunks_session_seq ON session_chunks(session_id, seq);
CREATE INDEX IF NOT EXISTS idx_prompt_queue_session ON session_prompt_queue(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_quota_events_acct_kind_ts ON quota_events(account_id, kind, ts, tokens);
CREATE INDEX IF NOT EXISTS idx_attachments_session_created ON session_attachments(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_device_grants_device_created ON device_grants(device_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pending_enrollments_status_created ON pending_device_enrollments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_turns_session_ordinal ON session_turns(session_id, ordinal);
CREATE INDEX IF NOT EXISTS idx_session_turn_items_session_turn_ordinal ON session_turn_items(session_id, turn_id, ordinal);
`;

export class DaemonStore {
  readonly dataDir: string;
  readonly atticDir: string;
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  private closed = false;
  private txDepth = 0;
  private auditWriteCount = 0;
  private quotaEventWriteCount = 0;
  private readonly chunkWriteCounts = new Map<string, number>();
  private readonly stmtCache = new Map<string, StatementSync>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.atticDir = join(dataDir, "attic");
    mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.atticDir, { recursive: true, mode: 0o700 });
    chmodSync(this.dataDir, 0o700);
    chmodSync(this.atticDir, 0o700);
    this.dbPath = join(this.dataDir, "vibemux.db");
    this.db = new DatabaseSync(this.dbPath);
    chmodSync(this.dbPath, 0o600);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec(SCHEMA_SQL);
    this.ensureColumn("projects", "pinned_account_id", "TEXT");
    this.ensureColumn("sessions", "permission_mode", "TEXT NOT NULL DEFAULT 'supervised'");
    this.ensureColumn("sessions", "model_connection_id", "TEXT");
    this.ensureColumn("sessions", "runner_mode", "TEXT NOT NULL DEFAULT 'pty'");
    this.ensureColumn("sessions", "interaction_mode", "TEXT NOT NULL DEFAULT 'build'");
    this.ensureColumn("sessions", "model_id", "TEXT");
    this.ensureColumn("sessions", "reasoning_effort", "TEXT");
    this.ensureColumn("sessions", "native_thread_id", "TEXT");
    this.ensureColumn("sessions", "always_resume", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("sessions", "notify_on_completion", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("nodes", "allowed_capabilities_json", "TEXT");
    this.ensureColumn("bridge_tasks", "decided_by", "TEXT NOT NULL DEFAULT 'ActorAgent'");
    this.db
      .prepare("INSERT OR IGNORE INTO quota_policy (id, allow_cross_provider_failover, updated_at) VALUES (1, 0, ?)")
      .run(Date.now());
    this.db
      .prepare("INSERT OR IGNORE INTO bridge_policy (id, safety_posture, updated_at) VALUES (1, 'supervised', ?)")
      .run(Date.now());
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all() as SqlRow[];
    if (rows.some((row) => asString(row.name) === column)) return;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }

  private prepareCached(sql: string): StatementSync {
    if (this.closed) {
      throw new Error("DaemonStore is closed");
    }
    let stmt = this.stmtCache.get(sql);
    if (stmt === undefined) {
      stmt = this.db.prepare(sql);
      this.stmtCache.set(sql, stmt);
    }
    return stmt;
  }

  /** @throws {never} */
  isClosed(): boolean {
    return this.closed;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stmtCache.clear();
    this.chunkWriteCounts.clear();
    this.db.close();
  }

  runInTransaction<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    const spName = `sp_${String(this.txDepth)}`;
    this.db.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${spName}`);
    this.txDepth += 1;
    try {
      const result = fn();
      this.txDepth -= 1;
      this.db.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${spName}`);
      return result;
    } catch (error) {
      this.txDepth -= 1;
      try {
        this.db.exec(isOuter ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${spName}`);
        if (!isOuter) {
          this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        }
      } catch {
        throw error;
      }
      throw error;
    }
  }

  loadMachineState(name: MachineName): unknown {
    const row = this.prepareCached("SELECT state_json FROM machine_states WHERE name = ?").get(name) as
      | SqlRow
      | undefined;
    if (!row) return undefined;
    const raw = asString(row.state_json);
    if (raw.trim().length === 0) {
      throw new CorruptMachineStateError(name, "empty state_json row");
    }
    try {
      return JSON.parse(raw) as unknown;
    } catch (error) {
      throw new CorruptMachineStateError(name, error instanceof Error ? error.message : String(error));
    }
  }

  loadValidatedMachineState<S>(
    name: MachineName,
    parseState: (input: unknown) => S | undefined,
    fallback: () => S,
  ): S {
    const raw = this.loadMachineState(name);
    if (raw === undefined) {
      return fallback();
    }
    const parsed = parseState(raw);
    if (parsed === undefined) {
      throw new CorruptMachineStateError(name, "state failed formal invariant validation");
    }
    return parsed;
  }

  saveMachineState(name: MachineName, state: unknown): void {
    this.prepareCached(
      `INSERT INTO machine_states (name, state_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
    ).run(name, JSON.stringify(state), Date.now());
  }

  upsertProject(project: Omit<ProjectRecord, "activeSessions">): void {
    this.prepareCached(
      `INSERT INTO projects (id, name, root_path, root_session_id, default_branch, auto_merge, pinned_account_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         root_path = excluded.root_path,
         root_session_id = excluded.root_session_id,
         default_branch = excluded.default_branch,
         auto_merge = excluded.auto_merge,
         pinned_account_id = excluded.pinned_account_id`,
    ).run(
      project.id,
      project.name,
      project.rootPath,
      project.rootSessionId,
      project.defaultBranch,
      project.autoMerge ? 1 : 0,
      project.pinnedAccountId ?? null,
      project.createdAt,
    );
  }

  setProjectPinnedAccount(projectId: string, accountId: string | null): ProjectRecord | undefined {
    const res = this.prepareCached("UPDATE projects SET pinned_account_id = ? WHERE id = ?").run(accountId, projectId);
    if (res.changes === 0) return undefined;
    return this.getProject(projectId);
  }

  listProjects(): ProjectRecord[] {
    const rows = this.prepareCached(
      `SELECT p.id, p.name, p.root_path, p.root_session_id, p.default_branch, p.auto_merge, p.pinned_account_id, p.created_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id AND s.archived = 0) AS active_sessions
       FROM projects p WHERE p.id != ? ORDER BY p.created_at ASC`,
    ).all(VIBE_COORDINATOR_ID) as SqlRow[];
    return rows.map(mapProjectRow);
  }

  getProject(id: string): ProjectRecord | undefined {
    const row = this.prepareCached(
      `SELECT p.id, p.name, p.root_path, p.root_session_id, p.default_branch, p.auto_merge, p.pinned_account_id, p.created_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.project_id = p.id AND s.archived = 0) AS active_sessions
       FROM projects p WHERE p.id = ?`,
    ).get(id) as SqlRow | undefined;
    return row ? mapProjectRow(row) : undefined;
  }

  deleteProject(projectId: string): {
    readonly deleted: boolean;
    readonly removedSessions: number;
    readonly removedWorktrees: number;
  } {
    return this.runInTransaction(() => {
      const sessionRows = this.prepareCached("SELECT id FROM sessions WHERE project_id = ?").all(projectId) as SqlRow[];
      const sessionIds = sessionRows.map((row) => asString(row.id)).filter((id) => id.length > 0);
      this.prepareCached(
        "DELETE FROM session_turn_items WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached(
        "DELETE FROM session_turns WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached(
        "DELETE FROM session_checkpoints WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached(
        "DELETE FROM session_prompt_queue WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached(
        "DELETE FROM session_attachments WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached(
        "DELETE FROM session_chunks WHERE session_id IN (SELECT id FROM sessions WHERE project_id = ?) OR project_id = ?",
      ).run(projectId, projectId);
      const sessionRes = this.prepareCached("DELETE FROM sessions WHERE project_id = ?").run(projectId);
      const wtRes = this.prepareCached("DELETE FROM worktrees WHERE project_id = ?").run(projectId);
      this.prepareCached("DELETE FROM project_scripts WHERE project_id = ?").run(projectId);
      this.prepareCached(
        "DELETE FROM fusion_review_requests WHERE run_id IN (SELECT id FROM fusion_reviews WHERE project_id = ?)",
      ).run(projectId);
      this.prepareCached("DELETE FROM fusion_reviews WHERE project_id = ?").run(projectId);
      const projRes = this.prepareCached("DELETE FROM projects WHERE id = ?").run(projectId);
      for (const sessionId of sessionIds) {
        this.chunkWriteCounts.delete(sessionId);
      }
      return {
        deleted: Number(projRes.changes) > 0,
        removedSessions: Number(sessionRes.changes),
        removedWorktrees: Number(wtRes.changes),
      };
    });
  }

  upsertSession(session: Omit<SessionRecord, "alive" | "recentOutput" | "queuedPrompts">): void {
    this.prepareCached(
      `INSERT INTO sessions (
         id, project_id, parent_id, root_id, harness, permission_mode, model_connection_id, account_id, worktree_path, branch,
         status, osc_state, osc_message, pid, archived, created_at, updated_at, line_count,
         runner_mode, interaction_mode, model_id, reasoning_effort, native_thread_id,
         always_resume, notify_on_completion
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         harness = excluded.harness,
         permission_mode = excluded.permission_mode,
         model_connection_id = excluded.model_connection_id,
         account_id = excluded.account_id,
         worktree_path = excluded.worktree_path,
         branch = excluded.branch,
         status = excluded.status,
         osc_state = excluded.osc_state,
         osc_message = excluded.osc_message,
         pid = excluded.pid,
         archived = excluded.archived,
         updated_at = excluded.updated_at,
         line_count = excluded.line_count,
         runner_mode = excluded.runner_mode,
         interaction_mode = excluded.interaction_mode,
         model_id = excluded.model_id,
         reasoning_effort = excluded.reasoning_effort,
         native_thread_id = excluded.native_thread_id,
         always_resume = excluded.always_resume,
         notify_on_completion = excluded.notify_on_completion`,
    ).run(
      session.id,
      session.projectId,
      session.parentId,
      session.rootId,
      session.harness,
      session.permissionMode,
      session.modelConnectionId ?? null,
      session.accountId,
      session.worktreePath,
      session.branch,
      session.status,
      session.oscState,
      session.oscMessage,
      session.pid,
      session.archived ? 1 : 0,
      session.createdAt,
      session.updatedAt,
      session.lineCount,
      session.runnerMode ?? "pty",
      session.interactionMode ?? "build",
      session.modelId ?? null,
      session.reasoningEffort ?? null,
      session.nativeThreadId ?? null,
      session.alwaysResume ? 1 : 0,
      session.notifyOnCompletion ? 1 : 0,
    );
  }

  updateSessionStructuredFields(
    sessionId: string,
    patch: {
      readonly harness?: HarnessId;
      readonly permissionMode?: PermissionMode;
      readonly accountId?: string;
      readonly branch?: string;
      readonly runnerMode?: RunnerMode;
      readonly interactionMode?: InteractionMode;
      readonly modelId?: string | null;
      readonly reasoningEffort?: ReasoningEffort | null;
      readonly nativeThreadId?: string | null;
      readonly alwaysResume?: boolean;
      readonly notifyOnCompletion?: boolean;
    },
  ): Omit<SessionRecord, "alive" | "recentOutput" | "queuedPrompts"> | undefined {
    const existing = this.getSession(sessionId);
    if (!existing) return undefined;
    const nextHarness = patch.harness ?? existing.harness;
    const nextPermissionMode = patch.permissionMode ?? existing.permissionMode;
    const nextAccountId = patch.accountId ?? existing.accountId;
    const nextBranch = patch.branch ?? existing.branch;
    const nextRunnerMode = patch.runnerMode ?? existing.runnerMode ?? "pty";
    const nextInteractionMode = patch.interactionMode ?? existing.interactionMode ?? "build";
    const nextModelId =
      patch.modelId === undefined ? (existing.modelId ?? null) : patch.modelId;
    const nextReasoningEffort =
      patch.reasoningEffort === undefined
        ? (existing.reasoningEffort ?? null)
        : patch.reasoningEffort;
    const nextNativeThreadId =
      patch.nativeThreadId === undefined
        ? (existing.nativeThreadId ?? null)
        : patch.nativeThreadId;
    const nextAlwaysResume = patch.alwaysResume ?? existing.alwaysResume ?? false;
    const nextNotifyOnCompletion = patch.notifyOnCompletion ?? existing.notifyOnCompletion ?? false;

    this.prepareCached(
      `UPDATE sessions
       SET harness = ?, permission_mode = ?, account_id = ?, branch = ?,
           runner_mode = ?, interaction_mode = ?, model_id = ?,
           reasoning_effort = ?, native_thread_id = ?, always_resume = ?,
           notify_on_completion = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextHarness,
      nextPermissionMode,
      nextAccountId,
      nextBranch,
      nextRunnerMode,
      nextInteractionMode,
      nextModelId,
      nextReasoningEffort,
      nextNativeThreadId,
      nextAlwaysResume ? 1 : 0,
      nextNotifyOnCompletion ? 1 : 0,
      Date.now(),
      sessionId,
    );
    return this.getSession(sessionId);
  }

  listSessions(): Omit<SessionRecord, "alive" | "recentOutput" | "queuedPrompts">[] {
    const rows = this.prepareCached("SELECT * FROM sessions ORDER BY created_at ASC").all() as SqlRow[];
    return rows.map(mapSessionRow);
  }

  getSession(id: string): Omit<SessionRecord, "alive" | "recentOutput" | "queuedPrompts"> | undefined {
    const row = this.prepareCached("SELECT * FROM sessions WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapSessionRow(row) : undefined;
  }

  private parseStructuredTurnRow(row: SqlRow | undefined): StructuredTurn | undefined {
    if (!row) return undefined;
    const raw = asString(row.json);
    if (raw.length === 0) return undefined;
    try {
      return JSON.parse(raw) as StructuredTurn;
    } catch {
      return undefined;
    }
  }

  private parseStructuredItemRow(row: SqlRow | undefined): StructuredItem | undefined {
    if (!row) return undefined;
    const raw = asString(row.json);
    if (raw.length === 0) return undefined;
    try {
      return JSON.parse(raw) as StructuredItem;
    } catch {
      return undefined;
    }
  }

  upsertSessionTurn(turn: StructuredTurn): void {
    this.prepareCached(
      `INSERT INTO session_turns (id, session_id, ordinal, json, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         ordinal = excluded.ordinal,
         json = excluded.json,
         started_at = excluded.started_at,
         completed_at = excluded.completed_at`,
    ).run(
      turn.id,
      turn.sessionId,
      turn.ordinal,
      JSON.stringify(turn),
      turn.startedAt,
      turn.completedAt ?? null,
    );
  }

  getSessionTurn(sessionId: string, turnId: string): StructuredTurn | undefined {
    const row = this.prepareCached(
      "SELECT json FROM session_turns WHERE session_id = ? AND id = ?",
    ).get(sessionId, turnId) as SqlRow | undefined;
    return this.parseStructuredTurnRow(row);
  }

  getNextTurnOrdinal(sessionId: string): number {
    const row = this.prepareCached(
      "SELECT COALESCE(MAX(ordinal), 0) AS max_ordinal FROM session_turns WHERE session_id = ?",
    ).get(sessionId) as SqlRow | undefined;
    return asNumber(row?.max_ordinal, 0) + 1;
  }

  listSessionTurns(sessionId: string, limit?: number): StructuredTurn[] {
    let rows: SqlRow[];
    if (limit !== undefined) {
      const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
      rows = (
        this.prepareCached(
          "SELECT json FROM session_turns WHERE session_id = ? ORDER BY ordinal DESC LIMIT ?",
        ).all(sessionId, safeLimit) as SqlRow[]
      ).reverse();
    } else {
      rows = this.prepareCached(
        "SELECT json FROM session_turns WHERE session_id = ? ORDER BY ordinal ASC",
      ).all(sessionId);
    }
    const out: StructuredTurn[] = [];
    for (const row of rows) {
      const parsed = this.parseStructuredTurnRow(row);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  upsertSessionTurnItem(item: StructuredItem): void {
    this.prepareCached(
      `INSERT INTO session_turn_items (id, session_id, turn_id, ordinal, json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         turn_id = excluded.turn_id,
         ordinal = excluded.ordinal,
         json = excluded.json,
         updated_at = excluded.updated_at`,
    ).run(
      item.id,
      item.sessionId,
      item.turnId,
      item.ordinal,
      JSON.stringify(item),
      item.createdAt,
      item.updatedAt,
    );
  }

  getSessionTurnItem(sessionId: string, itemId: string): StructuredItem | undefined {
    const row = this.prepareCached(
      "SELECT json FROM session_turn_items WHERE session_id = ? AND id = ?",
    ).get(sessionId, itemId) as SqlRow | undefined;
    return this.parseStructuredItemRow(row);
  }

  listSessionTurnItems(sessionId: string, turnIds?: readonly string[]): StructuredItem[] {
    const rows = this.prepareCached(
      `SELECT i.json
       FROM session_turn_items i
       LEFT JOIN session_turns t ON t.id = i.turn_id
       WHERE i.session_id = ?
       ORDER BY COALESCE(t.ordinal, 0) ASC, i.ordinal ASC, i.created_at ASC`,
    ).all(sessionId) as SqlRow[];
    const filterSet = turnIds !== undefined ? new Set(turnIds) : null;
    const out: StructuredItem[] = [];
    for (const row of rows) {
      const parsed = this.parseStructuredItemRow(row);
      if (!parsed) continue;
      if (filterSet !== null && !filterSet.has(parsed.turnId)) continue;
      out.push(parsed);
    }
    return out;
  }

  deleteTurnsAfterOrdinal(
    sessionId: string,
    maxOrdinal: number,
  ): { readonly deletedTurns: number; readonly deletedItems: number } {
    return this.runInTransaction(() => {
      const itemRes = this.prepareCached(
        `DELETE FROM session_turn_items
         WHERE session_id = ?
           AND turn_id IN (SELECT id FROM session_turns WHERE session_id = ? AND ordinal > ?)`,
      ).run(sessionId, sessionId, maxOrdinal);
      const turnRes = this.prepareCached(
        "DELETE FROM session_turns WHERE session_id = ? AND ordinal > ?",
      ).run(sessionId, maxOrdinal);
      return {
        deletedTurns: Number(turnRes.changes),
        deletedItems: Number(itemRes.changes),
      };
    });
  }

  listProjectScripts(projectId: string): ProjectScript[] {
    const rows = this.prepareCached(
      "SELECT json FROM project_scripts WHERE project_id = ? ORDER BY rowid ASC",
    ).all(projectId) as SqlRow[];
    const out: ProjectScript[] = [];
    for (const row of rows) {
      const raw = asString(row.json);
      if (raw.length === 0) continue;
      try {
        out.push(JSON.parse(raw) as ProjectScript);
      } catch {
        continue;
      }
    }
    return out;
  }

  replaceProjectScripts(projectId: string, scripts: readonly ProjectScript[]): ProjectScript[] {
    const now = Date.now();
    return this.runInTransaction(() => {
      this.prepareCached("DELETE FROM project_scripts WHERE project_id = ?").run(projectId);
      const insertStmt = this.prepareCached(
        `INSERT INTO project_scripts (project_id, script_id, json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id, script_id) DO UPDATE SET
           json = excluded.json,
           updated_at = excluded.updated_at`,
      );
      for (const script of scripts) {
        insertStmt.run(projectId, script.id, JSON.stringify(script), now);
      }
      return this.listProjectScripts(projectId);
    });
  }

  insertCheckpoint(checkpoint: SessionCheckpointRecord): void {
    this.prepareCached(
      `INSERT INTO session_checkpoints (session_id, turn, ref_name, commit_sha, label, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, turn) DO UPDATE SET
         ref_name = excluded.ref_name,
         commit_sha = excluded.commit_sha,
         label = excluded.label,
         created_at = excluded.created_at`,
    ).run(
      checkpoint.sessionId,
      checkpoint.turn,
      checkpoint.refName,
      checkpoint.commitSha,
      checkpoint.label,
      checkpoint.createdAt,
    );
  }

  listCheckpoints(sessionId: string): SessionCheckpointRecord[] {
    const rows = this.prepareCached("SELECT * FROM session_checkpoints WHERE session_id = ? ORDER BY turn ASC").all(
      sessionId,
    ) as SqlRow[];
    return rows.map((row) => ({
      sessionId: asString(row.session_id),
      turn: asNumber(row.turn),
      refName: asString(row.ref_name),
      commitSha: asString(row.commit_sha),
      label: asString(row.label),
      createdAt: asNumber(row.created_at),
    }));
  }

  getCheckpoint(sessionId: string, turn: number): SessionCheckpointRecord | undefined {
    const row = this.prepareCached("SELECT * FROM session_checkpoints WHERE session_id = ? AND turn = ?").get(
      sessionId,
      turn,
    ) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      sessionId: asString(row.session_id),
      turn: asNumber(row.turn),
      refName: asString(row.ref_name),
      commitSha: asString(row.commit_sha),
      label: asString(row.label),
      createdAt: asNumber(row.created_at),
    };
  }

  getNextCheckpointTurn(sessionId: string): number {
    const row = this.prepareCached(
      "SELECT COALESCE(MAX(turn), 0) AS max_turn FROM session_checkpoints WHERE session_id = ?",
    ).get(sessionId) as SqlRow | undefined;
    return asNumber(row?.max_turn, 0) + 1;
  }

  enqueuePrompt(sessionId: string, id: string, text: string): QueuedPromptRecord {
    const createdAt = Date.now();
    const safeText = scrubSecrets(text);
    this.prepareCached("INSERT INTO session_prompt_queue (id, session_id, text, created_at) VALUES (?, ?, ?, ?)").run(
      id,
      sessionId,
      safeText,
      createdAt,
    );
    return { id, text: safeText, createdAt };
  }

  listQueuedPrompts(sessionId: string): QueuedPromptRecord[] {
    const rows = this.prepareCached(
      "SELECT id, text, created_at FROM session_prompt_queue WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
    ).all(sessionId) as SqlRow[];
    return rows.map((row) => ({
      id: asString(row.id),
      text: asString(row.text),
      createdAt: asNumber(row.created_at),
    }));
  }

  deleteQueuedPrompt(sessionId: string, queueId: string): boolean {
    const result = this.prepareCached("DELETE FROM session_prompt_queue WHERE session_id = ? AND id = ?").run(
      sessionId,
      queueId,
    );
    return Number(result.changes) > 0;
  }

  popNextQueuedPrompt(sessionId: string): QueuedPromptRecord | undefined {
    const row = this.prepareCached(
      `DELETE FROM session_prompt_queue
       WHERE id = (
         SELECT id FROM session_prompt_queue
         WHERE session_id = ?
         ORDER BY created_at ASC, rowid ASC
         LIMIT 1
       )
       RETURNING id, text, created_at`,
    ).get(sessionId) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      id: asString(row.id),
      text: asString(row.text),
      createdAt: asNumber(row.created_at),
    };
  }

  popQueuedPromptById(sessionId: string, queueId: string): QueuedPromptRecord | undefined {
    const row = this.prepareCached(
      "DELETE FROM session_prompt_queue WHERE session_id = ? AND id = ? RETURNING id, text, created_at",
    ).get(sessionId, queueId) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      id: asString(row.id),
      text: asString(row.text),
      createdAt: asNumber(row.created_at),
    };
  }

  appendSessionChunk(sessionId: string, projectId: string, text: string, oscState: Osc7501State): SessionChunkRecord {
    const ts = Date.now();
    const result = this.prepareCached(
      "INSERT INTO session_chunks (session_id, project_id, ts, text, osc_state) VALUES (?, ?, ?, ?, ?)",
    ).run(sessionId, projectId, ts, text, oscState);
    const addedLines = text.length === 0 ? 0 : text.split("\n").length - 1 + (text.endsWith("\n") ? 0 : 1);
    this.prepareCached("UPDATE sessions SET line_count = line_count + ?, updated_at = ? WHERE id = ?").run(
      addedLines,
      ts,
      sessionId,
    );
    const nextCount = (this.chunkWriteCounts.get(sessionId) ?? 0) + 1;
    this.chunkWriteCounts.set(sessionId, nextCount);
    if (nextCount % 256 === 0) {
      this.prepareCached(
        `DELETE FROM session_chunks
         WHERE session_id = ?
           AND seq < COALESCE(
             (SELECT seq FROM session_chunks WHERE session_id = ? ORDER BY seq DESC LIMIT 1 OFFSET ?),
             0
           )`,
      ).run(sessionId, sessionId, MAX_CHUNKS_PER_SESSION);
    }
    return {
      seq: Number(result.lastInsertRowid),
      sessionId,
      projectId,
      ts,
      text,
      oscState,
    };
  }

  getSessionOutput(sessionId: string, maxChars = 65536): string {
    const safeMax = Math.max(0, Math.floor(maxChars));
    if (safeMax === 0) return "";
    const targetChars = safeMax + 512;
    const reversedParts: string[] = [];
    let collected = 0;
    let cursorSeq: number | undefined;
    const stmtFirst = this.prepareCached(
      "SELECT seq, text FROM session_chunks WHERE session_id = ? ORDER BY seq DESC LIMIT 64",
    );
    const stmtBefore = this.prepareCached(
      "SELECT seq, text FROM session_chunks WHERE session_id = ? AND seq < ? ORDER BY seq DESC LIMIT 64",
    );

    while (collected < targetChars) {
      const rows = (
        cursorSeq === undefined ? stmtFirst.all(sessionId) : stmtBefore.all(sessionId, cursorSeq)
      ) as SqlRow[];
      if (rows.length === 0) break;
      for (const row of rows) {
        const piece = asString(row.text);
        reversedParts.push(piece);
        collected += piece.length;
        cursorSeq = asNumber(row.seq);
        if (collected >= targetChars) break;
      }
      if (rows.length < 64) break;
    }

    if (reversedParts.length === 0) return "";
    reversedParts.reverse();
    const combined = scrubSecrets(reversedParts.join(""));
    return sliceTailSafe(combined, safeMax);
  }

  searchTranscripts(query: string, limit = 25): SearchHit[] {
    const ftsQuery = toFtsQuery(query);
    if (ftsQuery.length === 0) return [];
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.prepareCached(
      `SELECT sc.session_id, sc.project_id,
              snippet(session_chunks_fts, 2, '[', ']', '...', 18) AS snippet,
              s.archived, s.updated_at
       FROM session_chunks_fts
       JOIN session_chunks sc ON sc.seq = session_chunks_fts.rowid
       JOIN sessions s ON s.id = sc.session_id
       WHERE session_chunks_fts MATCH ?
       ORDER BY bm25(session_chunks_fts), sc.seq DESC
       LIMIT ?`,
    ).all(ftsQuery, safeLimit) as SqlRow[];
    return rows.map((row) => ({
      sessionId: asString(row.session_id),
      projectId: asString(row.project_id),
      snippet: asString(row.snippet),
      archived: asBool(row.archived),
      updatedAt: asNumber(row.updated_at),
    }));
  }

  upsertAccount(account: AccountRecord): void {
    this.prepareCached(
      `INSERT INTO accounts (
         id, provider, label, profile_dir, used_5h, cap_5h, used_weekly, cap_weekly,
         cooldown_until, active, disabled, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         provider = excluded.provider,
         label = excluded.label,
         profile_dir = excluded.profile_dir,
         used_5h = excluded.used_5h,
         cap_5h = excluded.cap_5h,
         used_weekly = excluded.used_weekly,
         cap_weekly = excluded.cap_weekly,
         cooldown_until = excluded.cooldown_until,
         active = excluded.active,
         disabled = excluded.disabled,
         updated_at = excluded.updated_at`,
    ).run(
      account.id,
      account.provider,
      account.label,
      account.profileDir,
      account.used5h,
      account.cap5h,
      account.usedWeekly,
      account.capWeekly,
      account.cooldownUntil,
      account.active ? 1 : 0,
      account.disabled ? 1 : 0,
      Date.now(),
    );
  }

  listAccounts(): AccountRecord[] {
    const rows = this.prepareCached("SELECT * FROM accounts ORDER BY rowid ASC").all() as SqlRow[];
    return rows.map(mapAccountRow);
  }

  getAccount(id: string): AccountRecord | undefined {
    const row = this.prepareCached("SELECT * FROM accounts WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapAccountRow(row) : undefined;
  }

  recordQuotaEvent(event: Omit<QuotaEventRecord, "id" | "ts">): QuotaEventRecord {
    const ts = Date.now();
    const result = this.prepareCached(
      `INSERT INTO quota_events (account_id, kind, tokens, window, cooldown_seconds, note, ts)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(event.accountId, event.kind, event.tokens, event.window, event.cooldownSeconds, event.note, ts);
    this.quotaEventWriteCount += 1;
    if (this.quotaEventWriteCount % 200 === 0) {
      const cutoff = ts - QUOTA_EVENT_RETENTION_MS;
      this.prepareCached(
        `DELETE FROM quota_events
         WHERE ts < ?
            OR id < COALESCE((SELECT id FROM quota_events ORDER BY id DESC LIMIT 1 OFFSET ?), 0)`,
      ).run(cutoff, MAX_QUOTA_EVENTS);
    }
    return {
      id: Number(result.lastInsertRowid),
      ts,
      ...event,
    };
  }

  getRollingUsage(accountId: string, now = Date.now()): { readonly used5h: number; readonly usedWeekly: number } {
    const fiveHoursAgo = now - 5 * 60 * 60 * 1000;
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const row = this.prepareCached(
      `SELECT COALESCE(SUM(CASE WHEN ts >= ? THEN tokens ELSE 0 END), 0) AS used_5h,
              COALESCE(SUM(tokens), 0) AS used_weekly
       FROM quota_events
       WHERE account_id = ? AND kind = 'usage' AND ts >= ?`,
    ).get(fiveHoursAgo, accountId, sevenDaysAgo) as SqlRow | undefined;
    return {
      used5h: asNumber(row?.used_5h),
      usedWeekly: asNumber(row?.used_weekly),
    };
  }

  listQuotaEvents(accountId?: string, limit = 50): QuotaEventRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = (
      accountId
        ? this.prepareCached("SELECT * FROM quota_events WHERE account_id = ? ORDER BY id DESC LIMIT ?").all(
            accountId,
            safeLimit,
          )
        : this.prepareCached("SELECT * FROM quota_events ORDER BY id DESC LIMIT ?").all(safeLimit)
    ) as SqlRow[];
    return rows.map((row) => ({
      id: asNumber(row.id),
      accountId: asString(row.account_id),
      kind: asString(row.kind, "usage") as QuotaEventRecord["kind"],
      tokens: asNumber(row.tokens),
      window: asString(row.window, "unknown") as RateLimitWindow,
      cooldownSeconds: asNumber(row.cooldown_seconds),
      note: asString(row.note),
      ts: asNumber(row.ts),
    }));
  }

  getAllowCrossProviderFailover(): boolean {
    const row = this.prepareCached("SELECT allow_cross_provider_failover FROM quota_policy WHERE id = 1").get() as
      | SqlRow
      | undefined;
    return asBool(row?.allow_cross_provider_failover);
  }

  setAllowCrossProviderFailover(allow: boolean): void {
    this.prepareCached("UPDATE quota_policy SET allow_cross_provider_failover = ?, updated_at = ? WHERE id = 1").run(
      allow ? 1 : 0,
      Date.now(),
    );
  }

  getSafetyPosture(): SafetyPostureId {
    const row = this.prepareCached("SELECT safety_posture FROM bridge_policy WHERE id = 1").get() as SqlRow | undefined;
    return parseSafetyPostureId(row?.safety_posture) ?? "supervised";
  }

  setSafetyPosture(posture: SafetyPostureId): void {
    this.prepareCached("UPDATE bridge_policy SET safety_posture = ?, updated_at = ? WHERE id = 1").run(
      posture,
      Date.now(),
    );
  }

  insertSessionAttachment(attachment: AttachmentRecord): void {
    this.prepareCached(
      `INSERT INTO session_attachments (id, session_id, filename, mime_type, bytes, path, url, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      attachment.id,
      attachment.sessionId,
      attachment.filename,
      attachment.mimeType,
      attachment.bytes,
      attachment.path,
      attachment.url,
      attachment.createdAt,
    );
  }

  getSessionAttachment(sessionId: string, attachmentId: string): AttachmentRecord | undefined {
    const row = this.prepareCached("SELECT * FROM session_attachments WHERE session_id = ? AND id = ?").get(
      sessionId,
      attachmentId,
    ) as SqlRow | undefined;
    if (!row) return undefined;
    const mimeType = parseAttachmentMimeType(asString(row.mime_type));
    if (!mimeType) return undefined;
    return {
      id: asString(row.id),
      sessionId: asString(row.session_id),
      filename: asString(row.filename),
      mimeType,
      kind: getAttachmentKind(mimeType),
      bytes: asNumber(row.bytes),
      path: asString(row.path),
      url: asString(row.url),
      createdAt: asNumber(row.created_at),
    };
  }

  listSessionAttachments(sessionId: string): AttachmentRecord[] {
    const rows = this.prepareCached(
      "SELECT * FROM session_attachments WHERE session_id = ? ORDER BY created_at ASC",
    ).all(sessionId) as SqlRow[];
    const out: AttachmentRecord[] = [];
    for (const row of rows) {
      const mimeType = parseAttachmentMimeType(asString(row.mime_type));
      if (!mimeType) continue;
      out.push({
        id: asString(row.id),
        sessionId: asString(row.session_id),
        filename: asString(row.filename),
        mimeType,
        kind: getAttachmentKind(mimeType),
        bytes: asNumber(row.bytes),
        path: asString(row.path),
        url: asString(row.url),
        createdAt: asNumber(row.created_at),
      });
    }
    return out;
  }

  upsertWorktree(worktree: WorktreeRecord): void {
    const isPruned = worktree.pruned || worktree.status === "WtPruned";
    const dirty = isPruned ? false : worktree.dirty;
    const unpushedCommits = isPruned ? 0 : worktree.unpushedCommits;
    const status: Worktree.WorktreeStatus = isPruned ? "WtPruned" : worktree.status;
    this.prepareCached(
      `INSERT INTO worktrees (
         id, project_id, repo_root, path, branch, size_mb, dirty, unpushed_commits,
         merged_to_develop, tests_passed, backed_up, backup_ref, pruned, external, source, status, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         project_id = excluded.project_id,
         repo_root = excluded.repo_root,
         path = excluded.path,
         branch = excluded.branch,
         size_mb = excluded.size_mb,
         dirty = excluded.dirty,
         unpushed_commits = excluded.unpushed_commits,
         merged_to_develop = excluded.merged_to_develop,
         tests_passed = excluded.tests_passed,
         backed_up = excluded.backed_up,
         backup_ref = excluded.backup_ref,
         pruned = excluded.pruned,
         external = excluded.external,
         source = excluded.source,
         status = excluded.status,
         updated_at = excluded.updated_at`,
    ).run(
      worktree.id,
      worktree.projectId,
      worktree.repoRoot,
      worktree.path,
      worktree.branch,
      worktree.sizeMb,
      dirty ? 1 : 0,
      unpushedCommits,
      worktree.mergedToDevelop ? 1 : 0,
      worktree.testsPassed ? 1 : 0,
      worktree.backedUp ? 1 : 0,
      worktree.backupRef,
      isPruned ? 1 : 0,
      worktree.external ? 1 : 0,
      worktree.source,
      status,
      Date.now(),
    );
  }

  normalizePrunedWorktrees(): number {
    const result = this.prepareCached(
      `UPDATE worktrees
       SET dirty = 0, unpushed_commits = 0, pruned = 1, status = 'WtPruned', updated_at = ?
       WHERE (pruned = 1 OR status = 'WtPruned')
         AND (dirty != 0 OR unpushed_commits != 0 OR pruned != 1 OR status != 'WtPruned')`,
    ).run(Date.now());
    return Number(result.changes);
  }

  listWorktrees(): WorktreeRecord[] {
    const rows = this.prepareCached("SELECT * FROM worktrees ORDER BY rowid ASC").all() as SqlRow[];
    return rows.map(mapWorktreeRow);
  }

  getWorktree(id: string): WorktreeRecord | undefined {
    const row = this.prepareCached("SELECT * FROM worktrees WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapWorktreeRow(row) : undefined;
  }

  upsertNode(node: NodeRecord): void {
    this.prepareCached(
      `INSERT INTO nodes (id, name, kind, endpoint, online, capabilities_json, allowed_capabilities_json, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         kind = excluded.kind,
         endpoint = excluded.endpoint,
         online = excluded.online,
         capabilities_json = excluded.capabilities_json,
         allowed_capabilities_json = excluded.allowed_capabilities_json,
         last_seen_at = excluded.last_seen_at`,
    ).run(
      node.id,
      node.name,
      node.kind,
      node.endpoint,
      node.online ? 1 : 0,
      JSON.stringify(node.capabilities),
      node.allowedCapabilities !== undefined ? JSON.stringify(node.allowedCapabilities) : null,
      node.lastSeenAt,
    );
  }

  listNodes(): NodeRecord[] {
    const rows = this.prepareCached(
      `SELECT n.*, CASE WHEN s.node_id IS NOT NULL THEN 1 ELSE 0 END AS has_token, u.vnc_url AS vnc_url
       FROM nodes n
       LEFT JOIN node_secrets s ON s.node_id = n.id
       LEFT JOIN node_screen_urls u ON u.node_id = n.id
       ORDER BY n.rowid ASC`,
    ).all() as SqlRow[];
    return rows.map(mapNodeRow);
  }

  getNode(id: string): NodeRecord | undefined {
    const row = this.prepareCached(
      `SELECT n.*, CASE WHEN s.node_id IS NOT NULL THEN 1 ELSE 0 END AS has_token, u.vnc_url AS vnc_url
       FROM nodes n
       LEFT JOIN node_secrets s ON s.node_id = n.id
       LEFT JOIN node_screen_urls u ON u.node_id = n.id
       WHERE n.id = ?`,
    ).get(id) as SqlRow | undefined;
    return row ? mapNodeRow(row) : undefined;
  }

  setNodeScreenUrl(nodeId: string, vncUrl: string | null, now = Date.now()): void {
    if (vncUrl === null || vncUrl.trim().length === 0) {
      this.prepareCached("DELETE FROM node_screen_urls WHERE node_id = ?").run(nodeId);
      return;
    }
    this.prepareCached(
      `INSERT INTO node_screen_urls (node_id, vnc_url, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(node_id) DO UPDATE SET
         vnc_url = excluded.vnc_url,
         updated_at = excluded.updated_at`,
    ).run(nodeId, vncUrl.trim(), now);
  }

  getNodeScreenUrl(nodeId: string): string | undefined {
    const row = this.prepareCached("SELECT vnc_url FROM node_screen_urls WHERE node_id = ?").get(nodeId) as
      | SqlRow
      | undefined;
    const url = row ? asString(row.vnc_url).trim() : "";
    return url.length > 0 ? url : undefined;
  }

  setNodeSecret(nodeId: string, bearerToken: string, now = Date.now()): void {
    this.prepareCached(
      `INSERT INTO node_secrets (node_id, bearer_token, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(node_id) DO UPDATE SET
         bearer_token = excluded.bearer_token,
         updated_at = excluded.updated_at`,
    ).run(nodeId, bearerToken, now);
  }

  getNodeSecret(nodeId: string): string | undefined {
    const row = this.prepareCached("SELECT bearer_token FROM node_secrets WHERE node_id = ?").get(nodeId) as
      | SqlRow
      | undefined;
    const token = row ? asString(row.bearer_token).trim() : "";
    return token.length > 0 ? token : undefined;
  }

  hasNodeSecret(nodeId: string): boolean {
    return this.getNodeSecret(nodeId) !== undefined;
  }

  deleteNodeSecret(nodeId: string): void {
    this.prepareCached("DELETE FROM node_secrets WHERE node_id = ?").run(nodeId);
  }

  pruneExpiredPairingGrants(now = Date.now()): void {
    this.prepareCached(
      "DELETE FROM pairing_grants WHERE expires_at <= ? OR (used_at IS NOT NULL AND used_at < ?)",
    ).run(now, now - USED_GRANT_RETENTION_MS);
  }

  createPairingGrant(codeHash: string, expiresAt: number): void {
    const now = Date.now();
    this.pruneExpiredPairingGrants(now);
    this.prepareCached("INSERT INTO pairing_grants (code_hash, created_at, expires_at, used_at) VALUES (?, ?, ?, NULL)").run(
      codeHash,
      now,
      expiresAt,
    );
  }

  consumePairingGrant(codeHash: string, now = Date.now()): boolean {
    const result = this.prepareCached(
      "UPDATE pairing_grants SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?",
    ).run(now, codeHash, now);
    this.pruneExpiredPairingGrants(now);
    return Number(result.changes) === 1;
  }

  savePairedToken(tokenHash: string, label: string, expiresAt: number | null): void {
    const now = Date.now();
    this.prepareCached(
      "DELETE FROM paired_tokens WHERE (expires_at IS NOT NULL AND expires_at <= ?) OR (revoked_at IS NOT NULL AND revoked_at < ?)",
    ).run(now, now - USED_GRANT_RETENTION_MS);
    this.prepareCached(
      "INSERT INTO paired_tokens (token_hash, label, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, NULL)",
    ).run(tokenHash, label, now, expiresAt);
  }

  revokePairedToken(tokenHash: string, now = Date.now()): boolean {
    const result = this.prepareCached(
      "UPDATE paired_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
    ).run(now, tokenHash);
    return Number(result.changes) > 0;
  }

  isValidPairedToken(tokenHash: string, now = Date.now()): boolean {
    const row = this.prepareCached(
      "SELECT token_hash FROM paired_tokens WHERE token_hash = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
    ).get(tokenHash, now) as SqlRow | undefined;
    return row !== undefined;
  }

  getOrInitBootstrapEnrollment(): BootstrapEnrollmentRecord {
    const selectBootstrap = this.prepareCached("SELECT * FROM bootstrap_enrollments WHERE id = ?");
    const existing = selectBootstrap.get(BOOTSTRAP_PRIMARY_ROW_ID) as SqlRow | undefined;
    if (existing) {
      return mapBootstrapEnrollmentRow(existing);
    }
    const hostId = generateHostId();
    this.prepareCached(
      `INSERT OR IGNORE INTO bootstrap_enrollments (
         id, enabled, host_id, secret_hash, rotated_at, expires_at, redemptions_count, revoked_at
       ) VALUES (?, 0, ?, '', 0, NULL, 0, NULL)`,
    ).run(BOOTSTRAP_PRIMARY_ROW_ID, hostId);
    const created = selectBootstrap.get(BOOTSTRAP_PRIMARY_ROW_ID) as SqlRow | undefined;
    if (!created) {
      return {
        id: BOOTSTRAP_PRIMARY_ROW_ID,
        enabled: false,
        hostId,
        secretHash: "",
        rotatedAt: 0,
        expiresAt: null,
        redemptionsCount: 0,
        revokedAt: null,
      };
    }
    return mapBootstrapEnrollmentRow(created);
  }

  enableBootstrapEnrollment(secretHash: string, expiresAt: number | null, now = Date.now()): BootstrapEnrollmentRecord {
    const current = this.getOrInitBootstrapEnrollment();
    this.prepareCached(
      `UPDATE bootstrap_enrollments
       SET enabled = 1, secret_hash = ?, rotated_at = ?, expires_at = ?, revoked_at = NULL
       WHERE id = ?`,
    ).run(secretHash, now, expiresAt, current.id);
    return this.getOrInitBootstrapEnrollment();
  }

  disableBootstrapEnrollment(now = Date.now()): BootstrapEnrollmentRecord {
    const current = this.getOrInitBootstrapEnrollment();
    this.prepareCached(
      `UPDATE bootstrap_enrollments
       SET enabled = 0, secret_hash = '', revoked_at = ?
       WHERE id = ?`,
    ).run(now, current.id);
    return this.getOrInitBootstrapEnrollment();
  }

  incrementBootstrapRedemptions(): void {
    this.prepareCached("UPDATE bootstrap_enrollments SET redemptions_count = redemptions_count + 1 WHERE id = ?").run(
      BOOTSTRAP_PRIMARY_ROW_ID,
    );
  }

  createDeviceGrant(record: DeviceGrantRecord): void {
    this.prepareCached(
      `INSERT INTO device_grants (
         grant_id, device_id, device_label, token_hash, scopes_json, source,
         created_at, last_used_at, expires_at, revoked_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.grantId,
      record.deviceId,
      record.deviceLabel,
      record.tokenHash,
      JSON.stringify(record.scopes),
      record.source,
      record.createdAt,
      record.lastUsedAt,
      record.expiresAt,
      record.revokedAt,
    );
  }

  listDeviceGrants(): DeviceGrantRecord[] {
    const rows = this.prepareCached("SELECT * FROM device_grants ORDER BY created_at DESC, rowid DESC").all() as SqlRow[];
    return rows.map(mapDeviceGrantRow);
  }

  listActiveDeviceGrants(): DeviceGrantRecord[] {
    const rows = this.prepareCached("SELECT * FROM device_grants WHERE revoked_at IS NULL ORDER BY created_at DESC").all() as SqlRow[];
    return rows.map(mapDeviceGrantRow);
  }

  getDeviceGrant(grantId: string): DeviceGrantRecord | undefined {
    const row = this.prepareCached("SELECT * FROM device_grants WHERE grant_id = ?").get(grantId) as SqlRow | undefined;
    return row ? mapDeviceGrantRow(row) : undefined;
  }

  getDeviceGrantByTokenHash(tokenHash: string): DeviceGrantRecord | undefined {
    const row = this.prepareCached("SELECT * FROM device_grants WHERE token_hash = ?").get(tokenHash) as
      | SqlRow
      | undefined;
    return row ? mapDeviceGrantRow(row) : undefined;
  }

  touchDeviceGrantLastUsed(grantId: string, now = Date.now()): void {
    this.prepareCached("UPDATE device_grants SET last_used_at = ? WHERE grant_id = ?").run(now, grantId);
  }

  revokeDeviceGrant(grantId: string, now = Date.now()): DeviceGrantRecord | undefined {
    const existing = this.getDeviceGrant(grantId);
    if (!existing) return undefined;
    if (existing.revokedAt === null) {
      this.prepareCached("UPDATE device_grants SET revoked_at = ? WHERE grant_id = ? AND revoked_at IS NULL").run(
        now,
        grantId,
      );
      return this.getDeviceGrant(grantId);
    }
    return existing;
  }

  countActiveDeviceGrants(now = Date.now()): number {
    const row = this.prepareCached(
      "SELECT COUNT(*) AS cnt FROM device_grants WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)",
    ).get(now) as SqlRow | undefined;
    return asNumber(row?.cnt, 0);
  }

  updateDeviceGrantTokenHash(grantId: string, tokenHash: string): void {
    this.prepareCached("UPDATE device_grants SET token_hash = ? WHERE grant_id = ?").run(tokenHash, grantId);
  }

  createPendingEnrollment(record: PendingDeviceEnrollmentRecord): void {
    this.prepareCached(
      `INSERT INTO pending_device_enrollments (
         enrollment_id, device_id, device_label, device_public_key, device_key_fingerprint,
         approval_code, claim_secret_hash, requested_scopes_json, approved_scopes_json,
         status, issued_grant_id, created_at, expires_at, decided_at, claimed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.enrollmentId,
      record.deviceId,
      record.deviceLabel,
      record.devicePublicKey,
      record.deviceKeyFingerprint,
      record.approvalCode,
      record.claimSecretHash,
      JSON.stringify(record.requestedScopes),
      record.approvedScopes ? JSON.stringify(record.approvedScopes) : null,
      record.status,
      record.issuedGrantId,
      record.createdAt,
      record.expiresAt,
      record.decidedAt,
      record.claimedAt,
    );
  }

  getPendingEnrollment(enrollmentId: string): PendingDeviceEnrollmentRecord | undefined {
    const row = this.prepareCached("SELECT * FROM pending_device_enrollments WHERE enrollment_id = ?").get(
      enrollmentId,
    ) as SqlRow | undefined;
    return row ? mapPendingEnrollmentRow(row) : undefined;
  }

  listPendingEnrollments(includeAll = false, now = Date.now()): PendingDeviceEnrollmentRecord[] {
    const rows = includeAll
      ? (this.prepareCached(
          "SELECT * FROM pending_device_enrollments ORDER BY created_at DESC, rowid DESC LIMIT 100",
        ).all() as SqlRow[])
      : (this.prepareCached(
          "SELECT * FROM pending_device_enrollments WHERE status = 'pending_approval' AND expires_at > ? ORDER BY created_at DESC, rowid DESC",
        ).all(now) as SqlRow[]);
    return rows.map(mapPendingEnrollmentRow);
  }

  countPendingEnrollments(now = Date.now()): number {
    const row = this.prepareCached(
      "SELECT COUNT(*) AS cnt FROM pending_device_enrollments WHERE status = 'pending_approval' AND expires_at > ?",
    ).get(now) as SqlRow | undefined;
    return asNumber(row?.cnt, 0);
  }

  approvePendingEnrollment(
    enrollmentId: string,
    approvedScopes: readonly DeviceGrantScope[],
    issuedGrantId: string,
    now = Date.now(),
  ): boolean {
    const result = this.prepareCached(
      `UPDATE pending_device_enrollments
       SET status = 'approved', approved_scopes_json = ?, issued_grant_id = ?, decided_at = ?
       WHERE enrollment_id = ? AND status = 'pending_approval' AND expires_at > ?`,
    ).run(JSON.stringify(approvedScopes), issuedGrantId, now, enrollmentId, now);
    return Number(result.changes) === 1;
  }

  denyPendingEnrollment(enrollmentId: string, now = Date.now()): boolean {
    const result = this.prepareCached(
      `UPDATE pending_device_enrollments
       SET status = 'denied', decided_at = ?
       WHERE enrollment_id = ? AND status IN ('pending_approval', 'approved')`,
    ).run(now, enrollmentId);
    return Number(result.changes) === 1;
  }

  markPendingEnrollmentClaimed(enrollmentId: string, now = Date.now()): boolean {
    const result = this.prepareCached(
      `UPDATE pending_device_enrollments
       SET status = 'claimed', claimed_at = ?
       WHERE enrollment_id = ? AND status = 'approved' AND claimed_at IS NULL AND expires_at > ?`,
    ).run(now, enrollmentId, now);
    return Number(result.changes) === 1;
  }

  markPendingEnrollmentExpired(enrollmentId: string): void {
    this.prepareCached(
      "UPDATE pending_device_enrollments SET status = 'expired' WHERE enrollment_id = ? AND status IN ('pending_approval', 'approved')",
    ).run(enrollmentId);
  }

  upsertBridgeTask(task: BridgeTaskRecord): void {
    this.prepareCached(
      `INSERT INTO bridge_tasks (
         id, idempotency_key, source_harness, target_node_id, target_harness, prompt,
         requires_approval, status, approved, decided_by, response, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         approved = excluded.approved,
         decided_by = excluded.decided_by,
         response = excluded.response,
         updated_at = excluded.updated_at`,
    ).run(
      task.id,
      task.idempotencyKey,
      task.sourceHarness,
      task.targetNodeId,
      task.targetHarness,
      task.prompt,
      task.requiresApproval ? 1 : 0,
      task.status,
      task.approved ? 1 : 0,
      task.decidedBy ?? "ActorAgent",
      task.response,
      task.createdAt,
      task.updatedAt,
    );
  }

  listBridgeTasks(): BridgeTaskRecord[] {
    const rows = this.prepareCached("SELECT * FROM bridge_tasks ORDER BY created_at DESC").all() as SqlRow[];
    return rows.map(mapBridgeTaskRow);
  }

  getBridgeTask(id: string): BridgeTaskRecord | undefined {
    const row = this.prepareCached("SELECT * FROM bridge_tasks WHERE id = ?").get(id) as SqlRow | undefined;
    return row ? mapBridgeTaskRow(row) : undefined;
  }

  upsertMcpAttachment(attachment: McpAttachmentRecord): void {
    this.prepareCached(
      `INSERT INTO mcp_attachments (id, kind, name, transport, command_or_url, status, tools_count, config_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         name = excluded.name,
         transport = excluded.transport,
         command_or_url = excluded.command_or_url,
         status = excluded.status,
         tools_count = excluded.tools_count,
         config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    ).run(
      attachment.id,
      attachment.kind,
      attachment.name,
      attachment.transport,
      attachment.commandOrUrl,
      attachment.status,
      attachment.toolsCount,
      JSON.stringify(attachment.config ?? {}),
      Date.now(),
    );
  }

  listMcpAttachments(): McpAttachmentRecord[] {
    const rows = this.prepareCached("SELECT * FROM mcp_attachments ORDER BY rowid ASC").all() as SqlRow[];
    return rows.map((row) => ({
      id: asString(row.id),
      kind: asString(row.kind, "custom") as McpAttachmentKind,
      name: asString(row.name),
      transport: asString(row.transport, "stdio") as McpTransportKind,
      commandOrUrl: asString(row.command_or_url),
      status: asString(row.status, "configured") as McpAttachmentRecord["status"],
      toolsCount: asNumber(row.tools_count),
      config: asStringMap(row.config_json),
    }));
  }

  appendAudit(kind: string, summary: string): AuditRecord {
    const ts = Date.now();
    const safeSummary = scrubSecrets(summary);
    const result = this.prepareCached("INSERT INTO audit_log (ts, kind, summary) VALUES (?, ?, ?)").run(
      ts,
      kind,
      safeSummary,
    );
    this.auditWriteCount += 1;
    if (this.auditWriteCount % 100 === 0) {
      this.prepareCached(
        "DELETE FROM audit_log WHERE id < COALESCE((SELECT id FROM audit_log ORDER BY id DESC LIMIT 1 OFFSET ?), 0)",
      ).run(MAX_AUDIT_ROWS);
    }
    return {
      id: Number(result.lastInsertRowid),
      ts,
      kind,
      summary: safeSummary,
    };
  }

  listAudit(limit = 100): AuditRecord[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.prepareCached("SELECT id, ts, kind, summary FROM audit_log ORDER BY id DESC LIMIT ?").all(
      safeLimit,
    ) as SqlRow[];
    return rows.map((row) => ({
      id: asNumber(row.id),
      ts: asNumber(row.ts),
      kind: asString(row.kind),
      summary: asString(row.summary),
    }));
  }

  getAntigravityContinueReceipt(idempotencyKey: string): AntigravityContinueReceipt | undefined {
    const row = this.prepareCached(
      "SELECT idempotency_key, conversation_id, root_conversation_id, queued_while_active, sent_at FROM antigravity_continue_dedup WHERE idempotency_key = ?",
    ).get(idempotencyKey) as SqlRow | undefined;
    if (!row) return undefined;
    return {
      idempotencyKey: asString(row.idempotency_key),
      conversationId: asString(row.conversation_id),
      rootConversationId: asString(row.root_conversation_id),
      queuedWhileActive: asBool(row.queued_while_active),
      sentAt: asNumber(row.sent_at),
    };
  }

  saveAntigravityContinueReceipt(receipt: AntigravityContinueReceipt): void {
    this.prepareCached(
      `INSERT INTO antigravity_continue_dedup (
         idempotency_key, conversation_id, root_conversation_id, queued_while_active, sent_at
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(idempotency_key) DO NOTHING`,
    ).run(
      receipt.idempotencyKey,
      receipt.conversationId,
      receipt.rootConversationId,
      receipt.queuedWhileActive ? 1 : 0,
      receipt.sentAt,
    );
  }

  upsertFusionReview(run: FusionReviewRun): void {
    this.prepareCached(
      `INSERT INTO fusion_reviews (
         id, project_id, idempotency_key, scope, diff_hash, status, payload_json, created_at, updated_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at,
         completed_at = excluded.completed_at`,
    ).run(
      run.id,
      run.projectId,
      run.idempotencyKey,
      run.scope,
      run.diffHash,
      run.status,
      JSON.stringify(run),
      run.createdAt,
      run.updatedAt,
      run.completedAt ?? null,
    );
  }

  private parseFusionReviewRow(row: SqlRow | undefined): FusionReviewRun | undefined {
    if (!row) return undefined;
    const raw = asString(row.payload_json);
    if (raw.length === 0) return undefined;
    try {
      return JSON.parse(raw) as FusionReviewRun;
    } catch {
      return undefined;
    }
  }

  getFusionReview(id: string): FusionReviewRun | undefined {
    const row = this.prepareCached("SELECT payload_json FROM fusion_reviews WHERE id = ?").get(id) as SqlRow | undefined;
    return this.parseFusionReviewRow(row);
  }

  findFusionRetry(request: Pick<FusionReviewRun, "projectId" | "scope" | "judgeModel" | "diffHash" | "idempotencyKey">): FusionReviewRun | undefined {
    const row = this.prepareCached("SELECT run_id FROM fusion_review_requests WHERE idempotency_key = ?").get(
      request.idempotencyKey,
    ) as SqlRow | undefined;
    if (!row) return undefined;
    const run = this.getFusionReview(asString(row.run_id));
    if (!run) {
      throw new FusionAdapterError(410, "FUSION_REVIEW_EXPIRED", "This request already ran and its review has expired.");
    }
    if (run.projectId !== request.projectId || run.scope !== request.scope || run.judgeModel !== request.judgeModel || run.diffHash !== request.diffHash) {
      throw new FusionAdapterError(409, "IDEMPOTENCY_CONFLICT", "This request key is already bound to a different review.");
    }
    return run;
  }

  reserveFusionReview(request: FusionReviewRun): FusionReviewStartResponse {
    return this.runInTransaction(() => {
      const retry = this.findFusionRetry(request);
      if (retry) return { ok: true, run: retry, deduplicated: true };
      const row = this.prepareCached(
        `SELECT payload_json FROM fusion_reviews
         WHERE project_id = ? AND scope = ? AND diff_hash = ? AND status = 'running'
         AND json_extract(payload_json, '$.judgeModel') = ? LIMIT 1`,
      ).get(request.projectId, request.scope, request.diffHash, request.judgeModel) as SqlRow | undefined;
      const running = this.parseFusionReviewRow(row);
      const run = running ?? request;
      if (!running) {
        this.upsertFusionReview(run);
        this.appendAudit("automations.fusion.start", `Started Review with Claude + Codex (${run.id}, scope=${run.scope}, judge=${run.judgeModel}) for project ${run.projectId}`);
      }
      this.prepareCached("INSERT INTO fusion_review_requests (idempotency_key, run_id) VALUES (?, ?)").run(
        request.idempotencyKey,
        run.id,
      );
      return { ok: true, run, deduplicated: running !== undefined };
    });
  }

  trimFusionHistory(projectId: string): void {
    this.prepareCached(
      `DELETE FROM fusion_reviews WHERE id IN (
         SELECT id FROM fusion_reviews WHERE project_id = ? AND status != 'running'
         ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET 20
       )`,
    ).run(projectId);
  }

  listFusionReviews(projectId: string, limit = 20): FusionReviewRun[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.prepareCached(
      "SELECT payload_json FROM fusion_reviews WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    ).all(projectId, safeLimit) as SqlRow[];
    const runs: FusionReviewRun[] = [];
    for (const row of rows) {
      const parsed = this.parseFusionReviewRow(row);
      if (parsed) runs.push(parsed);
    }
    return runs;
  }

  failInterruptedFusionReviews(reason = "Fusion review was interrupted by daemon restart. Retry to run it again."): number {
    const rows = this.prepareCached("SELECT payload_json FROM fusion_reviews WHERE status = 'running'").all() as SqlRow[];
    let count = 0;
    const now = Date.now();
    for (const row of rows) {
      const parsed = this.parseFusionReviewRow(row);
      if (!parsed) continue;
      const errMsg = reason;
      const updated: FusionReviewRun = {
        ...parsed,
        status: "failed",
        error: errMsg,
        updatedAt: now,
        completedAt: now,
        panelists: parsed.panelists.map((p) =>
          p.status === "running" ? { ...p, status: "failed", succeeded: false, error: errMsg } : p,
        ),
        judge:
          parsed.judge.status === "running"
            ? { ...parsed.judge, status: "failed", succeeded: false, error: errMsg }
            : parsed.judge,
      };
      this.upsertFusionReview(updated);
      this.trimFusionHistory(updated.projectId);
      count += 1;
    }
    return count;
  }
}
