// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import type { AccountAuthProfileStatus, AccountReauthRunPublic } from "./accountAuth.ts";
import type { ControlPlaneSnapshot, PairingNetworkInfo, SessionRecord } from "./types.vibe";

export const DEVICE_GRANT_TOKEN_PREFIX = "vbm_dev_";
export const BOOTSTRAP_SECRET_PREFIX = "vbm_boot_";
export const CLAIM_SECRET_PREFIX = "vbm_claim_";
export const BOOTSTRAP_PRIMARY_ROW_ID = "default";
export const DEFAULT_BOOTSTRAP_TTL_HOURS = 168;
export const MAX_BOOTSTRAP_TTL_HOURS = 8760;
export const PENDING_ENROLLMENT_TTL_MS = 5 * 60 * 1000;

export const ALLOWED_DEVICE_GRANT_SCOPES = ["read", "chat", "glass:watch", "glass:control"] as const;
export type DeviceGrantScope = (typeof ALLOWED_DEVICE_GRANT_SCOPES)[number];
export const DEFAULT_APPROVED_DEVICE_SCOPES: readonly DeviceGrantScope[] = ["read", "glass:watch"];

const ALLOWED_SCOPE_SET = new Set<string>(ALLOWED_DEVICE_GRANT_SCOPES);

export type DeviceGrantSource = "bootstrap" | "qr" | "manual";
export type TransportSecurityKind = "loopback" | "tailscale_verified" | "tls";
export type EnrollmentStatus = "pending_approval" | "approved" | "denied" | "claimed" | "expired";

export interface TailnetVerificationContext {
  readonly localAddress: string;
  readonly remoteAddress: string;
}

export type TailnetPeerVerifier = (ctx: TailnetVerificationContext) => boolean;

export type TransportSecurityResult =
  | { readonly ok: true; readonly transportSecurity: TransportSecurityKind }
  | {
      readonly ok: false;
      readonly transportSecurity: "unverified";
      readonly remoteAddress: string;
      readonly reason: string;
    };

export interface DeviceGrantRecord {
  readonly grantId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly tokenHash: string;
  readonly scopes: readonly DeviceGrantScope[];
  readonly source: DeviceGrantSource;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
  readonly expiresAt: number | null;
  readonly revokedAt: number | null;
}

export interface DeviceGrantPublicRecord {
  readonly grantId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly scopes: readonly DeviceGrantScope[];
  readonly source: DeviceGrantSource;
  readonly createdAt: number;
  readonly lastUsedAt: number | null;
  readonly expiresAt: number | null;
  readonly revokedAt: number | null;
  readonly active: boolean;
}

export interface BootstrapEnrollmentRecord {
  readonly id: string;
  readonly enabled: boolean;
  readonly hostId: string;
  readonly secretHash: string;
  readonly rotatedAt: number;
  readonly expiresAt: number | null;
  readonly redemptionsCount: number;
  readonly revokedAt: number | null;
}

export interface PendingDeviceEnrollmentRecord {
  readonly enrollmentId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly devicePublicKey: string;
  readonly deviceKeyFingerprint: string;
  readonly approvalCode: string;
  readonly claimSecretHash: string;
  readonly requestedScopes: readonly DeviceGrantScope[];
  readonly approvedScopes: readonly DeviceGrantScope[] | null;
  readonly status: EnrollmentStatus;
  readonly issuedGrantId: string | null;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly decidedAt: number | null;
  readonly claimedAt: number | null;
}

export interface PendingEnrollmentPublicRecord {
  readonly enrollmentId: string;
  readonly deviceId: string;
  readonly deviceLabel: string;
  readonly deviceKeyFingerprint: string;
  readonly approvalCode: string;
  readonly requestedScopes: readonly DeviceGrantScope[];
  readonly approvedScopes: readonly DeviceGrantScope[] | null;
  readonly status: EnrollmentStatus;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly decidedAt: number | null;
  readonly claimedAt: number | null;
}

export interface BootstrapRecord {
  readonly hostId: string;
  readonly hostName: string;
  readonly endpoints: readonly string[];
  readonly bootstrapSecret: string;
  readonly tlsFingerprintSha256?: string;
  readonly rotatedAt: number;
  readonly expiresAt: number | null;
}

export interface BootstrapStatusResponse {
  readonly ok: true;
  readonly enabled: boolean;
  readonly hostId: string;
  readonly hostName: string;
  readonly endpoints: readonly string[];
  readonly tlsFingerprintSha256?: string;
  readonly rotatedAt: number | null;
  readonly expiresAt: number | null;
  readonly redemptionsCount: number;
  readonly activeGrantCount: number;
  readonly pendingEnrollmentCount: number;
}

export interface BootstrapEnableResponse {
  readonly ok: true;
  readonly bootstrapRecord: BootstrapRecord;
}

export interface BootstrapDisableResponse {
  readonly ok: true;
  readonly enabled: false;
  readonly hostId: string;
  readonly revokedAt: number;
}

export interface BootstrapRedeemPendingResponse {
  readonly ok: true;
  readonly status: "pending_approval";
  readonly enrollmentId: string;
  readonly approvalCode: string;
  readonly claimSecret: string;
  readonly deviceKeyFingerprint: string;
  readonly requestedScopes: readonly DeviceGrantScope[];
  readonly expiresAt: number;
  readonly hostId: string;
  readonly hostName: string;
  readonly transportSecurity: TransportSecurityKind;
}

export interface EnrollmentApproveResponse {
  readonly ok: true;
  readonly enrollment: PendingEnrollmentPublicRecord;
  readonly grant: DeviceGrantPublicRecord;
}

export interface EnrollmentDenyResponse {
  readonly ok: true;
  readonly enrollment: PendingEnrollmentPublicRecord;
}

export type EnrollmentClaimResponse =
  | {
      readonly ok: true;
      readonly status: "pending_approval";
      readonly enrollmentId: string;
      readonly approvalCode: string;
      readonly expiresAt: number;
      readonly transportSecurity: TransportSecurityKind;
    }
  | {
      readonly ok: true;
      readonly status: "approved";
      readonly grant: DeviceGrantPublicRecord;
      readonly deviceToken: string;
      readonly hostId: string;
      readonly hostName: string;
      readonly transportSecurity: TransportSecurityKind;
    };

export interface DeviceGrantRevokeResponse {
  readonly ok: true;
  readonly grant: DeviceGrantPublicRecord;
  readonly revokedGlassSessions: readonly string[];
  readonly closedSseConnections: number;
  readonly bootstrapInvalidated: boolean;
}

export type ApiCallerIdentity =
  | { readonly kind: "admin" }
  | {
      readonly kind: "device_grant";
      readonly grantId: string;
      readonly deviceId: string;
      readonly deviceLabel: string;
      readonly scopes: readonly DeviceGrantScope[];
    }
  | { readonly kind: "paired_legacy"; readonly legacyTokenId?: string };

export class DeviceGrantError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "DeviceGrantError";
    this.status = status;
    this.code = code;
  }
}

const DEVICE_TOKEN_RE = /^vbm_dev_[0-9a-f]{32}$/i;
const BOOTSTRAP_SECRET_RE = /^vbm_boot_[0-9a-f]{32}$/i;
const CLAIM_SECRET_RE = /^vbm_claim_[0-9a-f]{32}$/i;
const GRANT_ID_RE = /^grant_[0-9a-f]{24}$/i;
const ENROLLMENT_ID_RE = /^enr_[0-9a-f]{24}$/i;
const TRAILING_SLASHES_RE = /\/+$/;
const IPV6_BRACKETS_RE = /^\[|\]$/g;

/** @throws {never} */
export function sha256TokenHash(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

/** @throws {never} */
export function constantTimeHashEquals(hashA: string, hashB: string): boolean {
  if (hashA.length === 0 || hashA.length !== hashB.length) return false;
  const bufA = Buffer.from(hashA, "utf8");
  const bufB = Buffer.from(hashB, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/** @throws {never} */
export function generateHostId(): string {
  return `host_${randomBytes(12).toString("hex")}`;
}

/** @throws {never} */
export function generateDeviceGrantId(): string {
  return `grant_${randomBytes(12).toString("hex")}`;
}

/** @throws {never} */
export function generateEnrollmentId(): string {
  return `enr_${randomBytes(12).toString("hex")}`;
}

/** @throws {never} */
export function generateDeviceGrantToken(): string {
  return `${DEVICE_GRANT_TOKEN_PREFIX}${randomBytes(16).toString("hex")}`;
}

/** @throws {never} */
export function generateBootstrapSecret(): string {
  return `${BOOTSTRAP_SECRET_PREFIX}${randomBytes(16).toString("hex")}`;
}

/** @throws {never} */
export function generateClaimSecret(): string {
  return `${CLAIM_SECRET_PREFIX}${randomBytes(16).toString("hex")}`;
}

/** @throws {never} */
export function generateApprovalCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** @throws {never} */
export function computeDeviceKeyFingerprint(publicKey: string): string {
  const hex = sha256TokenHash(publicKey.trim()).slice(0, 16).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

/** @throws {never} */
export function isDeviceGrantTokenFormat(raw: string): boolean {
  return DEVICE_TOKEN_RE.test(raw.trim());
}

/** @throws {never} */
export function isBootstrapSecretFormat(raw: string): boolean {
  return BOOTSTRAP_SECRET_RE.test(raw.trim());
}

/** @throws {never} */
export function isClaimSecretFormat(raw: string): boolean {
  return CLAIM_SECRET_RE.test(raw.trim());
}

/** @throws {never} */
export function isValidDeviceGrantId(raw: string): boolean {
  return GRANT_ID_RE.test(raw.trim());
}

/** @throws {never} */
export function isValidEnrollmentId(raw: string): boolean {
  return ENROLLMENT_ID_RE.test(raw.trim());
}

/** @throws {never} */
export function isDeviceGrantActive(record: Pick<DeviceGrantRecord, "revokedAt" | "expiresAt">, now = Date.now()): boolean {
  if (record.revokedAt !== null) return false;
  if (record.expiresAt !== null && record.expiresAt <= now) return false;
  return true;
}

/** @throws {never} */
export function filterAllowedDeviceScopes(raw: readonly string[]): DeviceGrantScope[] {
  const seen = new Set<DeviceGrantScope>();
  const out: DeviceGrantScope[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    if (ALLOWED_SCOPE_SET.has(trimmed)) {
      const scope = trimmed as DeviceGrantScope;
      if (!seen.has(scope)) {
        seen.add(scope);
        out.push(scope);
      }
    }
  }
  return out;
}

export function parseRequestedDeviceScopes(raw: unknown): readonly DeviceGrantScope[] {
  if (raw === undefined || raw === null) {
    return [...DEFAULT_APPROVED_DEVICE_SCOPES];
  }
  if (!Array.isArray(raw)) {
    throw new DeviceGrantError(400, "INVALID_SCOPES", "requestedScopes must be an array of allowed narrow scopes");
  }
  const seen = new Set<DeviceGrantScope>();
  const out: DeviceGrantScope[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new DeviceGrantError(400, "INVALID_SCOPES", "Each scope must be a string");
    }
    const trimmed = item.trim();
    if (!ALLOWED_SCOPE_SET.has(trimmed)) {
      throw new DeviceGrantError(
        400,
        "INVALID_SCOPES",
        `Scope ${JSON.stringify(trimmed)} is not allowed; permitted scopes are ${ALLOWED_DEVICE_GRANT_SCOPES.join(", ")}`,
      );
    }
    const scope = trimmed as DeviceGrantScope;
    if (!seen.has(scope)) {
      seen.add(scope);
      out.push(scope);
    }
  }
  return out.length > 0 ? out : [...DEFAULT_APPROVED_DEVICE_SCOPES];
}

export function clampApprovedDeviceScopes(raw: unknown): readonly DeviceGrantScope[] {
  if (raw === undefined || raw === null) {
    return [...DEFAULT_APPROVED_DEVICE_SCOPES];
  }
  if (!Array.isArray(raw)) {
    throw new DeviceGrantError(400, "INVALID_SCOPES", "scopes must be an array of allowed non-admin scopes");
  }
  const parsed = parseRequestedDeviceScopes(raw);
  return parsed.length > 0 ? parsed : [...DEFAULT_APPROVED_DEVICE_SCOPES];
}

/** @throws {never} */
export function callerHasScope(caller: ApiCallerIdentity, required: DeviceGrantScope): boolean {
  if (caller.kind === "admin") return true;
  if (caller.kind === "paired_legacy") return true;
  if (required === "glass:watch") {
    return caller.scopes.includes("glass:watch") || caller.scopes.includes("glass:control");
  }
  return caller.scopes.includes(required);
}

const ADMIN_ONLY_NEW_ROUTES: readonly { readonly method: string; readonly pattern: RegExp }[] = [
  { method: "DELETE", pattern: /^\/api\/projects\/[^/]+$/ },
  { method: "POST", pattern: /^\/api\/pair\/bootstrap\/(?:enable|disable)$/ },
  { method: "GET", pattern: /^\/api\/pair\/grants$/ },
  { method: "DELETE", pattern: /^\/api\/pair\/grants\/[^/]+$/ },
  { method: "GET", pattern: /^\/api\/pair\/enrollments$/ },
  { method: "POST", pattern: /^\/api\/pair\/enrollments\/[^/]+\/(?:approve|deny)$/ },
  { method: "POST", pattern: /^\/api\/accounts\/[^/]+\/reauth\/(?:start|cancel|verify)$/ },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions$/ },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/(?:state|frames)$/ },
  { method: "GET", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/host-events$/ },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/git\/ship$/ },
  { method: "PUT", pattern: /^\/api\/projects\/[^/]+\/scripts$/ },
  { method: "POST", pattern: /^\/api\/projects\/[^/]+\/scripts\/[^/]+\/run$/ },
  { method: "POST", pattern: /^\/api\/mcp\/upstreams$/ },
  { method: "DELETE", pattern: /^\/api\/mcp\/upstreams\/[^/]+$/ },
  { method: "POST", pattern: /^\/api\/keep-awake$/ },
  { method: "PATCH", pattern: /^\/api\/automations\/[^/]+\/gate$/ },
];

interface ScopedRouteRule {
  readonly method: string;
  readonly pattern: RegExp;
  readonly requiredScopesAny: readonly DeviceGrantScope[];
}

const SCOPED_DEVICE_GRANT_ALLOWLIST: readonly ScopedRouteRule[] = [
  { method: "GET", pattern: /^\/api\/health$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/pair\/bootstrap\/status$/, requiredScopesAny: ["read", "glass:watch", "glass:control"] },
  { method: "GET", pattern: /^\/api\/snapshot$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/events$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/undo-close$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/dev-servers$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/resume$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/keep-awake$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/remote\/status$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/remote\/screen-setup$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/rex\/status$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/rex\/sessions$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/rex\/sessions\/[^/]+$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/herdr\/status$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/herdr\/sessions$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/capture$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/stream$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/turns$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/sessions\/[^/]+\/git\/status$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/projects\/[^/]+\/scripts$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/accounts\/auth-profiles$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/accounts\/[^/]+\/auth-status$/, requiredScopesAny: ["read"] },
  { method: "GET", pattern: /^\/api\/accounts\/[^/]+\/reauth\/status$/, requiredScopesAny: ["read"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/send$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/interrupt$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/approvals\/[^/]+$/, requiredScopesAny: ["chat"] },
  { method: "PATCH", pattern: /^\/api\/sessions\/[^/]+\/settings$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/always-resume$/, requiredScopesAny: ["chat"] },
  { method: "DELETE", pattern: /^\/api\/sessions\/[^/]+$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/undo-close$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/switch-provider$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/plan\/[^/]+\/implement$/, requiredScopesAny: ["chat"] },
  { method: "POST", pattern: /^\/api\/sessions\/[^/]+\/git\/generate-message$/, requiredScopesAny: ["chat"] },
  { method: "GET", pattern: /^\/api\/window-glass\/sessions$/, requiredScopesAny: ["glass:watch", "glass:control"] },
  { method: "GET", pattern: /^\/api\/window-glass\/sessions\/[^/]+$/, requiredScopesAny: ["glass:watch", "glass:control"] },
  { method: "GET", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/stream$/, requiredScopesAny: ["glass:watch", "glass:control"] },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/keyframe$/, requiredScopesAny: ["glass:watch", "glass:control"] },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/control\/takeover$/, requiredScopesAny: ["glass:control"] },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/control\/release$/, requiredScopesAny: ["glass:control"] },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/input$/, requiredScopesAny: ["glass:control"] },
  { method: "POST", pattern: /^\/api\/window-glass\/sessions\/[^/]+\/stop$/, requiredScopesAny: ["glass:control"] },
];

export function authorizeApiRequest(caller: ApiCallerIdentity, rawMethod: string, pathname: string): void {
  if (caller.kind === "admin") return;
  const method = rawMethod.toUpperCase();
  if (caller.kind === "paired_legacy") {
    for (const rule of ADMIN_ONLY_NEW_ROUTES) {
      if (rule.method === method && rule.pattern.test(pathname)) {
        throw new DeviceGrantError(403, "ADMIN_REQUIRED", `Host admin is required for ${method} ${pathname}`);
      }
    }
    return;
  }

  for (const rule of SCOPED_DEVICE_GRANT_ALLOWLIST) {
    if (rule.method === method && rule.pattern.test(pathname)) {
      const permitted = rule.requiredScopesAny.some((scope) => callerHasScope(caller, scope));
      if (!permitted) {
        throw new DeviceGrantError(
          403,
          "INSUFFICIENT_SCOPE",
          `Device grant lacks required scope (${rule.requiredScopesAny.join(" or ")}) for ${method} ${pathname}`,
        );
      }
      return;
    }
  }

  throw new DeviceGrantError(
    403,
    "ADMIN_REQUIRED",
    `Scoped device grants are not permitted to access ${method} ${pathname}`,
  );
}

/** @throws {never} */
export function redactSessionForScopedGrant(session: SessionRecord): SessionRecord {
  const { modelConnectionId: _omitted, nativeThreadId: _omittedThread, ...rest } = session;
  void _omitted;
  void _omittedThread;
  return {
    ...rest,
    accountId: "",
    worktreePath: "",
    pid: null,
  };
}

export function redactAccountReauthRunForScopedGrant(run: AccountReauthRunPublic): AccountReauthRunPublic {
  return {
    ...run,
    safeOutputTail: "",
  };
}

export function redactAccountAuthProfileForScopedGrant(
  profile: AccountAuthProfileStatus,
): AccountAuthProfileStatus {
  return {
    ...profile,
    profileDir: "",
    activeReauth: profile.activeReauth ? redactAccountReauthRunForScopedGrant(profile.activeReauth) : null,
  };
}

/** @throws {never} */
export function redactSnapshotForScopedGrant(
  snapshot: ControlPlaneSnapshot,
): ControlPlaneSnapshot & { readonly redactedForScopedGrant: true } {
  return {
    connected: true,
    version: snapshot.version,
    redactedForScopedGrant: true,
    daemon: {
      pid: 0,
      port: snapshot.daemon.port,
      uptimeMs: snapshot.daemon.uptimeMs,
      dataDir: "",
      harnesses: [],
    },
    coordinator: {
      brain: snapshot.coordinator.brain,
      activeHarness: snapshot.coordinator.activeHarness,
      sessionId: snapshot.coordinator.sessionId,
      availableHarnesses: [],
    },
    projects: snapshot.projects.map((project) => ({
      ...project,
      rootPath: "",
      autoMerge: false,
    })),
    sessions: snapshot.sessions.map(redactSessionForScopedGrant),
    accounts: [],
    quotaPolicy: {
      allowCrossProviderFailover: false,
      activeAccountId: "",
      blockedReason: "",
      failoverCount: 0,
    },
    worktrees: [],
    disk: {
      budgetMb: 0,
      freeDiskMb: 0,
      minFreeDiskMb: 0,
      totalUsedMb: 0,
      reclaimedMb: 0,
    },
    posture: snapshot.posture,
    nodes: [],
    tasks: [],
    mcpAttachments: [],
    audit: [],
  };
}

/** @throws {never} */
export function isScopedGrantAllowedChangeEvent(kind: string): boolean {
  return (
    kind.startsWith("session.") ||
    kind.startsWith("project.") ||
    kind.startsWith("window-glass.")
  );
}

/** @throws {never} */
export function toDeviceGrantPublicRecord(record: DeviceGrantRecord, now = Date.now()): DeviceGrantPublicRecord {
  return {
    grantId: record.grantId,
    deviceId: record.deviceId,
    deviceLabel: record.deviceLabel,
    scopes: [...record.scopes],
    source: record.source,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    active: isDeviceGrantActive(record, now),
  };
}

/** @throws {never} */
export function toPendingEnrollmentPublicRecord(
  record: PendingDeviceEnrollmentRecord,
  now = Date.now(),
): PendingEnrollmentPublicRecord {
  const effectiveStatus: EnrollmentStatus =
    (record.status === "pending_approval" || record.status === "approved") && record.expiresAt <= now
      ? "expired"
      : record.status;
  return {
    enrollmentId: record.enrollmentId,
    deviceId: record.deviceId,
    deviceLabel: record.deviceLabel,
    deviceKeyFingerprint: record.deviceKeyFingerprint,
    approvalCode: record.approvalCode,
    requestedScopes: [...record.requestedScopes],
    approvedScopes: record.approvedScopes ? [...record.approvedScopes] : null,
    status: effectiveStatus,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    decidedAt: record.decidedAt,
    claimedAt: record.claimedAt,
  };
}

/** @throws {never} */
export function findActiveGrantByTokenConstantTime(
  grants: readonly DeviceGrantRecord[],
  rawToken: string,
  now = Date.now(),
): DeviceGrantRecord | undefined {
  const trimmed = rawToken.trim();
  if (!isDeviceGrantTokenFormat(trimmed)) return undefined;
  const candidateHash = sha256TokenHash(trimmed);
  let matched: DeviceGrantRecord | undefined;
  for (const grant of grants) {
    const hashMatches = constantTimeHashEquals(grant.tokenHash, candidateHash);
    if (hashMatches && isDeviceGrantActive(grant, now)) {
      matched = grant;
    }
  }
  return matched;
}

/** @throws {never} */
export function verifyBootstrapSecretConstantTime(
  enrollment: BootstrapEnrollmentRecord | undefined,
  rawSecret: string,
  now = Date.now(),
): boolean {
  if (!enrollment) return false;
  const trimmed = rawSecret.trim();
  if (!isBootstrapSecretFormat(trimmed)) return false;
  const candidateHash = sha256TokenHash(trimmed);
  const hashMatches = constantTimeHashEquals(enrollment.secretHash, candidateHash);
  const notRevoked = enrollment.revokedAt === null;
  const notExpired = enrollment.expiresAt === null || enrollment.expiresAt > now;
  return enrollment.enabled && notRevoked && notExpired && hashMatches;
}

function stripControlChars(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += raw[i] ?? "";
    }
  }
  return out.trim();
}

export function validateDeviceId(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new DeviceGrantError(400, "INVALID_DEVICE_ID", "deviceId is required");
  }
  const cleaned = stripControlChars(raw);
  if (cleaned.length === 0 || cleaned.length > 128) {
    throw new DeviceGrantError(400, "INVALID_DEVICE_ID", "deviceId must be 1 to 128 printable characters");
  }
  return cleaned;
}

export function validateDevicePublicKey(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new DeviceGrantError(400, "INVALID_DEVICE_PUBLIC_KEY", "devicePublicKey is required");
  }
  const trimmed = raw.trim();
  if (trimmed.length < 16 || trimmed.length > 2048) {
    throw new DeviceGrantError(
      400,
      "INVALID_DEVICE_PUBLIC_KEY",
      "devicePublicKey must be 16 to 2048 characters",
    );
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if ((code < 0x20 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      throw new DeviceGrantError(400, "INVALID_DEVICE_PUBLIC_KEY", "devicePublicKey contains invalid control characters");
    }
  }
  return trimmed;
}

/** @throws {never} */
export function normalizeDeviceLabel(raw: unknown, fallback = "Apple Device"): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = stripControlChars(raw).slice(0, 128);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function resolveBootstrapExpiry(ttlHours: unknown, now = Date.now()): number | null {
  if (ttlHours === null) return null;
  if (ttlHours === undefined) {
    return now + DEFAULT_BOOTSTRAP_TTL_HOURS * 60 * 60 * 1000;
  }
  if (typeof ttlHours !== "number" || !Number.isFinite(ttlHours) || ttlHours <= 0 || ttlHours > MAX_BOOTSTRAP_TTL_HOURS) {
    throw new DeviceGrantError(
      400,
      "INVALID_TTL",
      `ttlHours must be null or a positive number up to ${String(MAX_BOOTSTRAP_TTL_HOURS)}`,
    );
  }
  return now + Math.round(ttlHours * 60 * 60 * 1000);
}

/** @throws {never} */
export function buildBootstrapEndpoints(
  network: PairingNetworkInfo,
  port: number,
  options?: { readonly tls?: boolean },
): readonly string[] {
  const scheme = (options?.tls ?? network.tls) ? "https" : "http";
  const seen = new Set<string>();
  const endpoints: string[] = [];
  const push = (candidate: string | undefined): void => {
    if (!candidate) return;
    const trimmed = candidate.trim().replace(TRAILING_SLASHES_RE, "");
    if (trimmed.length === 0 || seen.has(trimmed)) return;
    seen.add(trimmed);
    endpoints.push(trimmed);
  };
  if (network.tailscaleIp) {
    push(`${scheme}://${network.tailscaleIp}:${String(port)}`);
  }
  if (network.lanIp) {
    push(`${scheme}://${network.lanIp}:${String(port)}`);
  }
  push(network.baseUrl);
  push(network.loopbackUrl);
  return endpoints;
}

function normalizeRemoteAddress(rawIp: string): string {
  const cleaned = rawIp.trim().replace(IPV6_BRACKETS_RE, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const withoutZone = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  if (!withoutZone.startsWith("::ffff:")) return withoutZone;
  const rest = withoutZone.slice("::ffff:".length);
  if (rest.includes(".")) return rest;
  const hexParts = rest.split(":");
  if (hexParts.length !== 2) return withoutZone;
  const hi = Number.parseInt(hexParts[0] ?? "", 16);
  const lo = Number.parseInt(hexParts[1] ?? "", 16);
  if (!Number.isInteger(hi) || !Number.isInteger(lo) || hi < 0 || hi > 0xffff || lo < 0 || lo > 0xffff) {
    return withoutZone;
  }
  return `${String((hi >> 8) & 0xff)}.${String(hi & 0xff)}.${String((lo >> 8) & 0xff)}.${String(lo & 0xff)}`;
}

function isLoopbackIp(normalizedIp: string): boolean {
  if (normalizedIp === "::1" || normalizedIp === "0:0:0:0:0:0:0:1") return true;
  if (isIP(normalizedIp) === 4) {
    return normalizedIp.startsWith("127.");
  }
  return false;
}

function collectNormalizedIpSet(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (typeof item === "string" && item.trim().length > 0) {
      out.add(normalizeRemoteAddress(item));
    }
  }
  return out;
}

/** @throws {never} */
export function verifyTailscalePeerFromStatusJson(
  rawStatusJson: string,
  ctx: TailnetVerificationContext,
): boolean {
  const localNorm = normalizeRemoteAddress(ctx.localAddress);
  const remoteNorm = normalizeRemoteAddress(ctx.remoteAddress);
  if (isIP(localNorm) === 0 || isIP(remoteNorm) === 0) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawStatusJson) as unknown;
  } catch {
    return false;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
  const root = parsed as Record<string, unknown>;
  if (typeof root.BackendState === "string" && root.BackendState !== "Running") {
    return false;
  }
  const selfObj =
    typeof root.Self === "object" && root.Self !== null && !Array.isArray(root.Self)
      ? (root.Self as Record<string, unknown>)
      : undefined;
  if (!selfObj) return false;
  const selfIps = collectNormalizedIpSet(selfObj.TailscaleIPs);
  if (!selfIps.has(localNorm)) return false;
  if (selfIps.has(remoteNorm)) return true;

  const peersObj =
    typeof root.Peer === "object" && root.Peer !== null && !Array.isArray(root.Peer)
      ? (root.Peer as Record<string, unknown>)
      : undefined;
  if (!peersObj) return false;
  for (const peerValue of Object.values(peersObj)) {
    if (typeof peerValue !== "object" || peerValue === null || Array.isArray(peerValue)) continue;
    const peer = peerValue as Record<string, unknown>;
    if (peer.Online === false) continue;
    const peerIps = collectNormalizedIpSet(peer.TailscaleIPs);
    if (peerIps.has(remoteNorm)) {
      return true;
    }
  }
  return false;
}

const TAILSCALE_STATUS_CACHE_TTL_MS = 5_000;
let cachedTailscaleStatus: { readonly fetchedAt: number; readonly rawJson: string } | null = null;

/** @throws {never} */
export function verifyTailscalePeerViaCli(ctx: TailnetVerificationContext): boolean {
  const now = Date.now();
  let rawJson: string | undefined;
  if (cachedTailscaleStatus && now - cachedTailscaleStatus.fetchedAt < TAILSCALE_STATUS_CACHE_TTL_MS) {
    rawJson = cachedTailscaleStatus.rawJson;
  } else {
    try {
      rawJson = execFileSync("tailscale", ["status", "--json"], {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      cachedTailscaleStatus = { fetchedAt: now, rawJson };
    } catch {
      cachedTailscaleStatus = null;
      return false;
    }
  }
  return verifyTailscalePeerFromStatusJson(rawJson, ctx);
}

const UNVERIFIED_TRANSPORT_REASON =
  "Cleartext or unverified network transport is not permitted for bootstrap enrollment or token claim. Use direct TLS, genuine local loopback, or a positively verified Tailscale tailnet peer.";

/** @throws {never} */
export function classifyTransportSecurityFromInfo(info: {
  readonly remoteAddress: string;
  readonly localAddress: string;
  readonly encrypted: boolean;
  readonly tailnetVerifier?: TailnetPeerVerifier;
}): TransportSecurityResult {
  if (info.encrypted) {
    return { ok: true, transportSecurity: "tls" };
  }
  const normalizedRemote = normalizeRemoteAddress(info.remoteAddress);
  const normalizedLocal = normalizeRemoteAddress(info.localAddress);
  if (isLoopbackIp(normalizedRemote) && isLoopbackIp(normalizedLocal)) {
    return { ok: true, transportSecurity: "loopback" };
  }
  if (
    info.tailnetVerifier &&
    isIP(normalizedRemote) !== 0 &&
    isIP(normalizedLocal) !== 0 &&
    info.tailnetVerifier({ localAddress: normalizedLocal, remoteAddress: normalizedRemote })
  ) {
    return { ok: true, transportSecurity: "tailscale_verified" };
  }
  return {
    ok: false,
    transportSecurity: "unverified",
    remoteAddress: info.remoteAddress,
    reason: UNVERIFIED_TRANSPORT_REASON,
  };
}

/** @throws {never} */
export function classifyTransportSecurity(
  req: IncomingMessage,
  tailnetVerifier: TailnetPeerVerifier = verifyTailscalePeerViaCli,
): TransportSecurityResult {
  const socketWithTls = req.socket as { readonly encrypted?: boolean };
  return classifyTransportSecurityFromInfo({
    remoteAddress: req.socket.remoteAddress ?? "",
    localAddress: req.socket.localAddress ?? "",
    encrypted: socketWithTls.encrypted === true,
    tailnetVerifier,
  });
}

export interface DeviceGrantStorePort {
  runInTransaction<T>(fn: () => T): T;
  appendAudit(kind: string, summary: string): unknown;
  getOrInitBootstrapEnrollment(): BootstrapEnrollmentRecord;
  enableBootstrapEnrollment(secretHash: string, expiresAt: number | null, now?: number): BootstrapEnrollmentRecord;
  disableBootstrapEnrollment(now?: number): BootstrapEnrollmentRecord;
  incrementBootstrapRedemptions(): void;
  createDeviceGrant(record: DeviceGrantRecord): void;
  listDeviceGrants(): DeviceGrantRecord[];
  listActiveDeviceGrants(): DeviceGrantRecord[];
  getDeviceGrant(grantId: string): DeviceGrantRecord | undefined;
  getDeviceGrantByTokenHash?(tokenHash: string): DeviceGrantRecord | undefined;
  touchDeviceGrantLastUsed(grantId: string, now?: number): void;
  revokeDeviceGrant(grantId: string, now?: number): DeviceGrantRecord | undefined;
  countActiveDeviceGrants(now?: number): number;
  updateDeviceGrantTokenHash(grantId: string, tokenHash: string): void;
  createPendingEnrollment(record: PendingDeviceEnrollmentRecord): void;
  getPendingEnrollment(enrollmentId: string): PendingDeviceEnrollmentRecord | undefined;
  listPendingEnrollments(includeAll?: boolean, now?: number): PendingDeviceEnrollmentRecord[];
  countPendingEnrollments(now?: number): number;
  approvePendingEnrollment(
    enrollmentId: string,
    approvedScopes: readonly DeviceGrantScope[],
    issuedGrantId: string,
    now?: number,
  ): boolean;
  denyPendingEnrollment(enrollmentId: string, now?: number): boolean;
  markPendingEnrollmentClaimed(enrollmentId: string, now?: number): boolean;
  markPendingEnrollmentExpired(enrollmentId: string): void;
}

export interface DeviceGrantServiceDeps {
  readonly store: DeviceGrantStorePort;
  readonly getHostName: () => string;
  readonly resolveEndpoints: () => readonly string[];
  readonly getTlsFingerprintSha256?: () => string | undefined;
  readonly onRevokeGrant: (grantId: string) => readonly string[];
  readonly onChange: (kind: string) => void;
}

interface PendingClaimTokenEntry {
  readonly token: string;
  readonly grantId: string;
  readonly expiresAt: number;
}

export class DeviceGrantService {
  private readonly deps: DeviceGrantServiceDeps;
  private readonly pendingClaimTokens = new Map<string, PendingClaimTokenEntry>();
  private readonly grantToEnrollmentId = new Map<string, string>();
  private readonly revokeHooks = new Set<(grantId: string) => number>();

  constructor(deps: DeviceGrantServiceDeps) {
    this.deps = deps;
  }

  private pruneExpiredPendingClaims(now: number): void {
    for (const [enrollmentId, entry] of this.pendingClaimTokens) {
      if (entry.expiresAt <= now) {
        this.pendingClaimTokens.delete(enrollmentId);
        if (this.grantToEnrollmentId.get(entry.grantId) === enrollmentId) {
          this.grantToEnrollmentId.delete(entry.grantId);
        }
      }
    }
  }

  /** @throws {never} */
  registerGrantRevokeHook(hook: (grantId: string) => number): () => void {
    this.revokeHooks.add(hook);
    return () => {
      this.revokeHooks.delete(hook);
    };
  }

  /** @throws {never} */
  authenticateDeviceGrantToken(rawToken: string): Extract<ApiCallerIdentity, { readonly kind: "device_grant" }> | undefined {
    const trimmed = rawToken.trim();
    if (!isDeviceGrantTokenFormat(trimmed)) return undefined;
    try {
      const now = Date.now();
      let matched: DeviceGrantRecord | undefined;
      if (this.deps.store.getDeviceGrantByTokenHash) {
        const candidateHash = sha256TokenHash(trimmed);
        const candidate = this.deps.store.getDeviceGrantByTokenHash(candidateHash);
        if (
          candidate &&
          constantTimeHashEquals(candidate.tokenHash, candidateHash) &&
          isDeviceGrantActive(candidate, now)
        ) {
          matched = candidate;
        }
      } else {
        const activeGrants = this.deps.store.listActiveDeviceGrants();
        matched = findActiveGrantByTokenConstantTime(activeGrants, trimmed, now);
      }
      if (!matched) return undefined;
      this.deps.store.touchDeviceGrantLastUsed(matched.grantId, now);
      return {
        kind: "device_grant",
        grantId: matched.grantId,
        deviceId: matched.deviceId,
        deviceLabel: matched.deviceLabel,
        scopes: matched.scopes,
      };
    } catch {
      return undefined;
    }
  }

  getBootstrapStatus(): BootstrapStatusResponse {
    const now = Date.now();
    const enrollment = this.deps.store.getOrInitBootstrapEnrollment();
    const enabled =
      enrollment.enabled &&
      enrollment.revokedAt === null &&
      enrollment.secretHash.length > 0 &&
      (enrollment.expiresAt === null || enrollment.expiresAt > now);
    const tlsFingerprintSha256 = this.deps.getTlsFingerprintSha256?.();
    return {
      ok: true,
      enabled,
      hostId: enrollment.hostId,
      hostName: this.deps.getHostName(),
      endpoints: this.deps.resolveEndpoints(),
      ...(tlsFingerprintSha256 ? { tlsFingerprintSha256 } : {}),
      rotatedAt: enrollment.rotatedAt > 0 ? enrollment.rotatedAt : null,
      expiresAt: enrollment.expiresAt,
      redemptionsCount: enrollment.redemptionsCount,
      activeGrantCount: this.deps.store.countActiveDeviceGrants(now),
      pendingEnrollmentCount: this.deps.store.countPendingEnrollments(now),
    };
  }

  enableBootstrap(input?: { readonly ttlHours?: unknown; readonly rotate?: boolean }): BootstrapEnableResponse {
    const now = Date.now();
    const expiresAt = resolveBootstrapExpiry(input?.ttlHours, now);
    const bootstrapSecret = generateBootstrapSecret();
    const secretHash = sha256TokenHash(bootstrapSecret);
    const updated = this.deps.store.runInTransaction(() => {
      const row = this.deps.store.enableBootstrapEnrollment(secretHash, expiresAt, now);
      this.deps.store.appendAudit("pair.bootstrap.enable", `Enabled opt-in bootstrap secret for host ${row.hostId}`);
      return row;
    });
    this.deps.onChange("pair.bootstrap.enable");
    const tlsFingerprintSha256 = this.deps.getTlsFingerprintSha256?.();
    return {
      ok: true,
      bootstrapRecord: {
        hostId: updated.hostId,
        hostName: this.deps.getHostName(),
        endpoints: this.deps.resolveEndpoints(),
        bootstrapSecret,
        ...(tlsFingerprintSha256 ? { tlsFingerprintSha256 } : {}),
        rotatedAt: updated.rotatedAt,
        expiresAt: updated.expiresAt,
      },
    };
  }

  disableBootstrap(): BootstrapDisableResponse {
    const now = Date.now();
    const updated = this.deps.store.runInTransaction(() => {
      const row = this.deps.store.disableBootstrapEnrollment(now);
      this.deps.store.appendAudit("pair.bootstrap.disable", `Disabled opt-in bootstrap secret for host ${row.hostId}`);
      return row;
    });
    this.deps.onChange("pair.bootstrap.disable");
    return {
      ok: true,
      enabled: false,
      hostId: updated.hostId,
      revokedAt: updated.revokedAt ?? now,
    };
  }

  redeemBootstrapEnrollment(input: {
    readonly bootstrapSecret: string;
    readonly deviceId: unknown;
    readonly deviceLabel?: unknown;
    readonly devicePublicKey: unknown;
    readonly requestedScopes?: unknown;
    readonly transportSecurity: TransportSecurityKind;
  }): BootstrapRedeemPendingResponse {
    const secret = input.bootstrapSecret.trim();
    if (secret.length === 0) {
      throw new DeviceGrantError(400, "INVALID_BOOTSTRAP_SECRET", "bootstrapSecret is required");
    }
    const deviceId = validateDeviceId(input.deviceId);
    const deviceLabel = normalizeDeviceLabel(input.deviceLabel);
    const devicePublicKey = validateDevicePublicKey(input.devicePublicKey);
    const requestedScopes = parseRequestedDeviceScopes(input.requestedScopes);
    const now = Date.now();
    const bootstrap = this.deps.store.getOrInitBootstrapEnrollment();
    if (!verifyBootstrapSecretConstantTime(bootstrap, secret, now)) {
      throw new DeviceGrantError(401, "INVALID_BOOTSTRAP_SECRET", "Bootstrap secret is invalid, disabled, revoked, or expired");
    }
    const enrollmentId = generateEnrollmentId();
    const approvalCode = generateApprovalCode();
    const claimSecret = generateClaimSecret();
    const deviceKeyFingerprint = computeDeviceKeyFingerprint(devicePublicKey);
    const expiresAt = now + PENDING_ENROLLMENT_TTL_MS;
    this.deps.store.runInTransaction(() => {
      this.deps.store.createPendingEnrollment({
        enrollmentId,
        deviceId,
        deviceLabel,
        devicePublicKey,
        deviceKeyFingerprint,
        approvalCode,
        claimSecretHash: sha256TokenHash(claimSecret),
        requestedScopes,
        approvedScopes: null,
        status: "pending_approval",
        issuedGrantId: null,
        createdAt: now,
        expiresAt,
        decidedAt: null,
        claimedAt: null,
      });
      this.deps.store.incrementBootstrapRedemptions();
      this.deps.store.appendAudit(
        "pair.bootstrap.redeem",
        `Pending enrollment ${enrollmentId} for ${deviceLabel} (${deviceKeyFingerprint}) awaiting local Mac approval`,
      );
    });
    this.deps.onChange("pair.enrollment.pending");
    return {
      ok: true,
      status: "pending_approval",
      enrollmentId,
      approvalCode,
      claimSecret,
      deviceKeyFingerprint,
      requestedScopes,
      expiresAt,
      hostId: bootstrap.hostId,
      hostName: this.deps.getHostName(),
      transportSecurity: input.transportSecurity,
    };
  }

  listPendingEnrollments(includeAll = false): PendingEnrollmentPublicRecord[] {
    const now = Date.now();
    return this.deps.store.listPendingEnrollments(includeAll, now).map((row) => toPendingEnrollmentPublicRecord(row, now));
  }

  approvePendingEnrollment(enrollmentId: string, scopes?: unknown): EnrollmentApproveResponse {
    const now = Date.now();
    this.pruneExpiredPendingClaims(now);
    const existing = this.deps.store.getPendingEnrollment(enrollmentId);
    if (!existing) {
      throw new DeviceGrantError(404, "ENROLLMENT_NOT_FOUND", `Pending enrollment not found: ${enrollmentId}`);
    }
    if (existing.status === "denied") {
      throw new DeviceGrantError(409, "ENROLLMENT_DENIED", "Enrollment was already denied");
    }
    if (existing.status === "claimed") {
      throw new DeviceGrantError(409, "ENROLLMENT_ALREADY_CLAIMED", "Enrollment was already claimed");
    }
    if (existing.status === "approved") {
      throw new DeviceGrantError(409, "ENROLLMENT_ALREADY_APPROVED", "Enrollment was already approved");
    }
    if (existing.status === "expired" || existing.expiresAt <= now) {
      this.deps.store.markPendingEnrollmentExpired(enrollmentId);
      throw new DeviceGrantError(410, "ENROLLMENT_EXPIRED", "Pending enrollment has expired");
    }
    const approvedScopes = clampApprovedDeviceScopes(scopes);
    const grantId = generateDeviceGrantId();
    const deviceToken = generateDeviceGrantToken();
    const tokenHash = sha256TokenHash(deviceToken);
    const { updatedEnrollment, grantRecord } = this.deps.store.runInTransaction(() => {
      const ok = this.deps.store.approvePendingEnrollment(enrollmentId, approvedScopes, grantId, now);
      if (!ok) {
        throw new DeviceGrantError(409, "ENROLLMENT_NOT_PENDING", "Enrollment is no longer pending approval");
      }
      const grant: DeviceGrantRecord = {
        grantId,
        deviceId: existing.deviceId,
        deviceLabel: existing.deviceLabel,
        tokenHash,
        scopes: approvedScopes,
        source: "bootstrap",
        createdAt: now,
        lastUsedAt: null,
        expiresAt: null,
        revokedAt: null,
      };
      this.deps.store.createDeviceGrant(grant);
      this.deps.store.appendAudit(
        "pair.enrollment.approve",
        `Approved device grant ${grantId} for ${existing.deviceLabel} (${existing.deviceKeyFingerprint}) with scopes [${approvedScopes.join(", ")}]`,
      );
      const reloaded = this.deps.store.getPendingEnrollment(enrollmentId);
      if (!reloaded) {
        throw new DeviceGrantError(500, "ENROLLMENT_NOT_FOUND", "Failed to reload approved enrollment");
      }
      return { updatedEnrollment: reloaded, grantRecord: grant };
    });
    this.pendingClaimTokens.set(enrollmentId, {
      token: deviceToken,
      grantId,
      expiresAt: updatedEnrollment.expiresAt,
    });
    this.grantToEnrollmentId.set(grantId, enrollmentId);
    this.deps.onChange("pair.enrollment.approve");
    return {
      ok: true,
      enrollment: toPendingEnrollmentPublicRecord(updatedEnrollment, now),
      grant: toDeviceGrantPublicRecord(grantRecord, now),
    };
  }

  denyPendingEnrollment(enrollmentId: string): EnrollmentDenyResponse {
    const now = Date.now();
    this.pruneExpiredPendingClaims(now);
    const existing = this.deps.store.getPendingEnrollment(enrollmentId);
    if (!existing) {
      throw new DeviceGrantError(404, "ENROLLMENT_NOT_FOUND", `Pending enrollment not found: ${enrollmentId}`);
    }
    if (existing.status === "claimed") {
      throw new DeviceGrantError(409, "ENROLLMENT_ALREADY_CLAIMED", "Enrollment has already been claimed");
    }
    this.pendingClaimTokens.delete(enrollmentId);
    const updated = this.deps.store.runInTransaction(() => {
      this.deps.store.denyPendingEnrollment(enrollmentId, now);
      if (existing.issuedGrantId) {
        this.grantToEnrollmentId.delete(existing.issuedGrantId);
        this.deps.store.revokeDeviceGrant(existing.issuedGrantId, now);
      }
      this.deps.store.appendAudit("pair.enrollment.deny", `Denied pending enrollment ${enrollmentId} for ${existing.deviceLabel}`);
      return this.deps.store.getPendingEnrollment(enrollmentId) ?? { ...existing, status: "denied" as const, decidedAt: now };
    });
    this.deps.onChange("pair.enrollment.deny");
    return {
      ok: true,
      enrollment: toPendingEnrollmentPublicRecord(updated, now),
    };
  }

  claimPendingEnrollment(
    enrollmentId: string,
    input: {
      readonly claimSecret: string;
      readonly deviceId: unknown;
      readonly devicePublicKey: unknown;
      readonly transportSecurity: TransportSecurityKind;
    },
  ): { readonly status: 200 | 201; readonly body: EnrollmentClaimResponse } {
    const now = Date.now();
    this.pruneExpiredPendingClaims(now);
    const existing = this.deps.store.getPendingEnrollment(enrollmentId);
    if (!existing) {
      throw new DeviceGrantError(404, "ENROLLMENT_NOT_FOUND", `Enrollment not found: ${enrollmentId}`);
    }
    const secret = input.claimSecret.trim();
    const deviceId = typeof input.deviceId === "string" ? input.deviceId.trim() : "";
    const devicePublicKey = typeof input.devicePublicKey === "string" ? input.devicePublicKey.trim() : "";
    const secretMatches =
      secret.length > 0 && constantTimeHashEquals(existing.claimSecretHash, sha256TokenHash(secret));
    const identityMatches =
      deviceId === existing.deviceId &&
      devicePublicKey === existing.devicePublicKey &&
      computeDeviceKeyFingerprint(devicePublicKey) === existing.deviceKeyFingerprint;
    if (!secretMatches || !identityMatches) {
      throw new DeviceGrantError(401, "INVALID_CLAIM_SECRET", "Claim secret or device identity does not match");
    }
    if (existing.status === "denied") {
      throw new DeviceGrantError(403, "ENROLLMENT_DENIED", "Enrollment was denied by the host");
    }
    if (existing.status === "claimed") {
      throw new DeviceGrantError(409, "ENROLLMENT_ALREADY_CLAIMED", "Enrollment token was already claimed");
    }
    if (existing.status === "expired" || existing.expiresAt <= now) {
      this.pendingClaimTokens.delete(enrollmentId);
      this.deps.store.markPendingEnrollmentExpired(enrollmentId);
      throw new DeviceGrantError(410, "ENROLLMENT_EXPIRED", "Enrollment has expired");
    }
    if (existing.status === "pending_approval") {
      return {
        status: 200,
        body: {
          ok: true,
          status: "pending_approval",
          enrollmentId: existing.enrollmentId,
          approvalCode: existing.approvalCode,
          expiresAt: existing.expiresAt,
          transportSecurity: input.transportSecurity,
        },
      };
    }
    const grantId = existing.issuedGrantId;
    if (!grantId) {
      throw new DeviceGrantError(500, "ENROLLMENT_INVALID_STATE", "Approved enrollment is missing issued grant");
    }
    const grant = this.deps.store.getDeviceGrant(grantId);
    if (!grant || !isDeviceGrantActive(grant, now)) {
      this.pendingClaimTokens.delete(enrollmentId);
      this.grantToEnrollmentId.delete(grantId);
      throw new DeviceGrantError(403, "ENROLLMENT_DENIED", "Approved grant was revoked before claim");
    }
    const cachedEntry = this.pendingClaimTokens.get(enrollmentId);
    const cachedToken = cachedEntry?.token;
    this.pendingClaimTokens.delete(enrollmentId);
    this.grantToEnrollmentId.delete(grantId);
    const deviceToken = cachedToken ?? generateDeviceGrantToken();
    this.deps.store.runInTransaction(() => {
      const claimed = this.deps.store.markPendingEnrollmentClaimed(enrollmentId, now);
      if (!claimed) {
        throw new DeviceGrantError(409, "ENROLLMENT_ALREADY_CLAIMED", "Enrollment token was already claimed");
      }
      if (cachedToken === undefined) {
        this.deps.store.updateDeviceGrantTokenHash(grantId, sha256TokenHash(deviceToken));
      }
      this.deps.store.appendAudit("pair.enrollment.claim", `Claimed one-time device grant ${grantId} for ${existing.deviceLabel}`);
    });
    const bootstrap = this.deps.store.getOrInitBootstrapEnrollment();
    this.deps.onChange("pair.enrollment.claim");
    return {
      status: 201,
      body: {
        ok: true,
        status: "approved",
        grant: toDeviceGrantPublicRecord(grant, now),
        deviceToken,
        hostId: bootstrap.hostId,
        hostName: this.deps.getHostName(),
        transportSecurity: input.transportSecurity,
      },
    };
  }

  listDeviceGrants(): DeviceGrantPublicRecord[] {
    const now = Date.now();
    return this.deps.store.listDeviceGrants().map((row) => toDeviceGrantPublicRecord(row, now));
  }

  revokeDeviceGrant(grantId: string): DeviceGrantRevokeResponse {
    const now = Date.now();
    const linkedEnrollmentId = this.grantToEnrollmentId.get(grantId);
    if (linkedEnrollmentId !== undefined) {
      this.pendingClaimTokens.delete(linkedEnrollmentId);
      this.grantToEnrollmentId.delete(grantId);
    }
    const revoked = this.deps.store.runInTransaction(() => {
      const row = this.deps.store.revokeDeviceGrant(grantId, now);
      if (!row) {
        throw new DeviceGrantError(404, "GRANT_NOT_FOUND", `Device grant not found: ${grantId}`);
      }
      this.deps.store.disableBootstrapEnrollment(now);
      this.deps.store.appendAudit(
        "pair.grant.revoke",
        `Revoked device grant ${grantId} (${row.deviceLabel}) and invalidated active bootstrap secret`,
      );
      return row;
    });
    const revokedGlassSessions = this.deps.onRevokeGrant(grantId);
    let closedSseConnections = 0;
    for (const hook of [...this.revokeHooks]) {
      try {
        closedSseConnections += hook(grantId);
      } catch {
        continue;
      }
    }
    this.deps.onChange("pair.grant.revoke");
    return {
      ok: true,
      grant: toDeviceGrantPublicRecord(revoked, now),
      revokedGlassSessions,
      closedSseConnections,
      bootstrapInvalidated: true,
    };
  }

  /** @throws {never} */
  shutdown(): void {
    this.pendingClaimTokens.clear();
    this.grantToEnrollmentId.clear();
    this.revokeHooks.clear();
  }
}
