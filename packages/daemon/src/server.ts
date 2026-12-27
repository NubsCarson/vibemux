// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { Duration, Effect, Fiber, Schedule } from "effect";
import { VIBEMUX_VERSION, scrubSecrets } from "@vibemux/core";
import {
  MAX_ATTACHMENT_JSON_BYTES,
  decodeAttachmentBase64,
  getMaxAttachmentBytes,
  parseAttachmentMimeType,
} from "./attachments.ts";
import { DaemonError, openVibemuxDaemon, type VibemuxDaemon, type VibemuxDaemonOptions } from "./daemon.vibe";
import {
  DeviceGrantError,
  authorizeApiRequest,
  callerHasScope,
  classifyTransportSecurity,
  isScopedGrantAllowedChangeEvent,
  redactAccountAuthProfileForScopedGrant,
  redactAccountReauthRunForScopedGrant,
  redactSessionForScopedGrant,
  redactSnapshotForScopedGrant,
  sha256TokenHash,
  type ApiCallerIdentity,
  type DeviceGrantScope,
  type TailnetPeerVerifier,
  type TransportSecurityResult,
} from "./deviceGrants.ts";
import { ensurePersistentHostTlsMaterial, parseTlsEnvFlag, type HostTlsMaterial } from "./hostTls.ts";
import { handleMcpJsonRpc } from "./mcp.vibe";
import { registerModelInferencePort, routeModelConnections, routeModelInference, unregisterModelInferencePort } from "./modelConnections.ts";
import {
  type ResumeProgramRule,
  type ResumeTrustMode,
  type ResumeTrustPolicyPatch,
} from "./osc7577.ts";
import { IpRateLimiter } from "./pairing.ts";
import { resolveSmartPairingNetwork, startBonjourAdvertiser, type PairingInterfaceMap } from "./platform.ts";
import {
  PreviewSessionRegistry,
  buildPreviewSetCookieHeader,
  isAllowedPreviewPort,
  parsePreviewCookie,
} from "./preview.ts";
import {
  buildRemoteScreenSetupPlan,
  type RemoteScreenSetupPlanOptions,
} from "./remoteScreen.ts";
import {
  parseControlClientKind,
  parseRateLimitWindow,
  parseSessionControlRole,
  type McpAttachmentKind,
  type McpTransportKind,
  type PairingNetworkInfo,
  type SessionControlFenceInput,
} from "./types.vibe";
import { parseVaultKindFilter } from "./vault.ts";
import {
  MAX_VOICE_AUDIO_BYTES,
  MAX_VOICE_TRANSCRIBE_JSON_BYTES,
  decodeVoiceAudioBase64,
  parseVoiceEngineMode,
  probeBlueboxVoice,
  resolveBlueboxVoiceBaseUrl,
  synthesizeBlueboxSpeech,
  transcribeBlueboxAudio,
  type VoiceCleanupRule,
} from "./voice.ts";
import {
  GLASS_FRAME_MAX_PAYLOAD_BYTES,
  GLASS_STREAM_CONTENT_TYPE,
  WindowGlassError,
  parseGlassCodec,
  parseGlassFlagsHeader,
  type GlassViewerRole,
  type IngestGlassFrameInput,
} from "./windowGlass.ts";
import { assertRealpathContained } from "./worktrees.ts";

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MAX_CONCURRENT_SSE_CLIENTS = 64;
const EMPTY_BUFFER = Buffer.alloc(0);
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const TAILSCALE_MAGIC_DNS_HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net(?::(\d{1,5}))?$/i;
const TAILSCALE_SERVE_DISALLOWED_PROXY_HEADERS = [
  "forwarded",
  "via",
  "cf-connecting-ip",
  "x-real-ip",
  "true-client-ip",
] as const;
const CONTENT_LENGTH_DIGITS_RE = /^\d+$/;
const LEADING_SLASHES_RE = /^\/+/;
const ATTACHMENT_ITEM_PATH_RE = /^\/api\/sessions\/([^/]+)\/attachments\/([^/]+)$/;
const ATTACHMENTS_COLLECTION_PATH_RE = /^\/api\/sessions\/([^/]+)\/attachments$/;
const VAULT_ITEM_PATH_RE = /^\/api\/vault\/items\/([^/]+)$/;
const AGY_UPDATE_PATH_RE = /^\/api\/chats\/antigravity\/([^/]+)$/;
const AGY_ELIGIBILITY_PATH_RE = /^\/api\/chats\/discovered\/antigravity\/([^/]+)\/eligibility$/;
const AGY_CONTINUE_PATH_RE = /^\/api\/chats\/discovered\/antigravity\/([^/]+)\/continue$/;
const SESSION_CONTROL_ACTION_PATH_RE = /^\/api\/sessions\/([^/]+)\/control(?:\/(takeover|heartbeat|release|reclaim))?$/;
const FUSION_DETAIL_PATH_RE = /^\/api\/automations\/fusions\/([^/]+)$/;
const AUTOMATION_BODY_ACTION_PATH_RE = /^\/api\/automations\/(pause|resume|fire)$/;
const AUTOMATION_PARAM_ACTION_PATH_RE = /^\/api\/automations\/([^/]+)\/(pause|resume|fire)$/;
const AUTOMATION_GATE_PATH_RE = /^\/api\/automations\/([^/]+)\/gate$/;
const AUTOMATION_GATE_TEST_PATH_RE = /^\/api\/automations\/([^/]+)\/gate\/test$/;
const MCP_UPSTREAM_PROXY_PATH_RE = /^\/mcp\/up\/([^/]+)(\/.*)?$/;
const MCP_UPSTREAM_ITEM_PATH_RE = /^\/api\/mcp\/upstreams\/([^/]+)$/;
const SESSION_ITEM_PATH_RE = /^\/api\/sessions\/([^/]+)$/;
const SESSION_UNDO_CLOSE_PATH_RE = /^\/api\/sessions\/([^/]+)\/undo-close$/;
const SESSION_DEV_SERVERS_PATH_RE = /^\/api\/sessions\/([^/]+)\/dev-servers$/;
const SESSION_ALWAYS_RESUME_PATH_RE = /^\/api\/sessions\/([^/]+)\/always-resume$/;
const DISCOVERED_RESUME_PATH_RE = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)\/resume$/;
const DISCOVERED_HANDOFF_PATH_RE = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)\/handoff$/;
const DISCOVERED_DETAIL_PATH_RE = /^\/api\/chats\/discovered\/([^/]+)\/([^/]+)$/;
const SESSION_QUEUE_DELETE_PATH_RE = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/;
const SESSION_QUEUE_STEER_PATH_RE = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/steer$/;
const SESSION_TURNS_PATH_RE = /^\/api\/sessions\/([^/]+)\/turns$/;
const SESSION_APPROVAL_RESPOND_PATH_RE = /^\/api\/sessions\/([^/]+)\/approvals\/respond$/;
const SESSION_APPROVAL_PATH_RE = /^\/api\/sessions\/([^/]+)\/approvals\/([^/]+)$/;
const SESSION_CHECKPOINT_RESTORE_PATH_RE = /^\/api\/sessions\/([^/]+)\/checkpoints\/([^/]+)\/restore$/;
const SESSION_ORCH_ACTION_PATH_RE = /^\/api\/sessions\/([^/]+)\/(wait|put|peek)$/;
const SESSION_RESUME_PATH_RE = /^\/api\/sessions\/([^/]+)\/resume$/;
const SESSION_RESUME_EXECUTE_PATH_RE = /^\/api\/sessions\/([^/]+)\/resume\/execute$/;
const REX_SESSION_DETAIL_PATH_RE = /^\/api\/rex\/sessions\/([^/]+)$/;
const REX_BLOCK_ACTION_PATH_RE = /^\/api\/rex\/blocks\/([^/]+)\/(capture|send)$/;
const HERDR_PANE_ACTION_PATH_RE = /^\/api\/herdr\/panes\/([^/]+)\/(capture|send)$/;
const PROJECT_DIFF_FILES_PATH_RE = /^\/api\/projects\/([^/]+)\/diff\/files$/;
const PROJECT_DIFF_FILE_ACTION_PATH_RE = /^\/api\/projects\/([^/]+)\/diff\/file-action$/;
const SESSION_PLAN_IMPLEMENT_PATH_RE = /^\/api\/sessions\/([^/]+)\/plan\/([^/]+)\/implement$/;
const SESSION_GIT_PATH_RE = /^\/api\/sessions\/([^/]+)\/git\/(status|generate-message|ship)$/;
const SESSION_STRUCTURED_ACTION_PATH_RE =
  /^\/api\/sessions\/([^/]+)\/(interrupt|settings|switch-provider)$/;
const SESSION_ACTION_PATH_RE =
  /^\/api\/sessions\/([^/]+)\/(capture|stream|send|send-key|resize|archive|reopen|stop|checkpoints|diff|rollback|preview-urls)$/;
const ACCOUNT_AUTH_STATUS_PATH_RE = /^\/api\/accounts\/([^/]+)\/auth-status$/;
const ACCOUNT_REAUTH_PATH_RE = /^\/api\/accounts\/([^/]+)\/reauth\/(start|status|cancel|verify)$/;
const PROJECT_ITEM_PATH_RE = /^\/api\/projects\/([^/]+)$/;
const PROJECT_ACCOUNT_PATH_RE = /^\/api\/projects\/([^/]+)\/account$/;
const PROJECT_SCRIPTS_PATH_RE = /^\/api\/projects\/([^/]+)\/scripts$/;
const PROJECT_SCRIPT_RUN_PATH_RE = /^\/api\/projects\/([^/]+)\/scripts\/([^/]+)\/run$/;
const ACCOUNT_QUOTA_ACTION_PATH_RE = /^\/api\/accounts\/([^/]+)\/(rate-limit|usage)$/;
const WORKTREE_ACTION_PATH_RE = /^\/api\/worktrees\/([^/]+)\/(verify|merge|backup|prune)$/;
const NODE_SCREEN_PATH_RE = /^\/api\/nodes\/([^/]+)\/screen$/;
const NODE_POLICY_PATH_RE = /^\/api\/nodes\/([^/]+)\/policy$/;
const BRIDGE_TASK_DECISION_PATH_RE = /^\/api\/bridge\/tasks\/([^/]+)\/(approve|reject)$/;
const ENROLLMENT_CLAIM_PATH_RE = /^\/api\/pair\/enrollments\/([^/]+)\/claim$/;
const DEVICE_GRANT_ITEM_PATH_RE = /^\/api\/pair\/grants\/([^/]+)$/;
const ENROLLMENT_DECISION_PATH_RE = /^\/api\/pair\/enrollments\/([^/]+)\/(approve|deny)$/;
const WINDOW_GLASS_SESSION_ACTION_PATH_RE =
  /^\/api\/window-glass\/sessions\/([^/]+)(?:\/(state|stop|frames|stream|host-events|keyframe|input|control\/takeover|control\/release))?$/;
const PREVIEW_PROXY_PATH_RE = /^\/preview\/(\d+)(\/.*)?$/;
const SESSION_STREAM_PATH_RE = /^\/api\/sessions\/[^/]+\/stream$/;
const WINDOW_GLASS_STREAM_PATH_RE = /^\/api\/window-glass\/sessions\/[^/]+\/(?:stream|host-events)$/;
const SKILL_DISCOVERY_PATHS = new Set(["/SKILL.md", "/.well-known/agent-skills/vibemux/SKILL.md"]);
const PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "via",
  "cf-connecting-ip",
  "x-real-ip",
  "true-client-ip",
] as const;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self' http: https:; frame-ancestors 'none'";

const MAX_PREVIEW_RESPONSE_BYTES = 32 * 1024 * 1024;
const PREVIEW_UPSTREAM_TIMEOUT_MS = 15_000;
const PREVIEW_STRIPPED_RESPONSE_HEADERS = new Set([
  "x-frame-options",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "upgrade",
]);
const PREVIEW_FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "range",
  "if-none-match",
  "if-modified-since",
  "user-agent",
  "cache-control",
] as const;

const SECURITY_HEADERS_BASE: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": CONTENT_SECURITY_POLICY,
};

const SECURITY_HEADERS_NO_STORE: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS_BASE,
  "cache-control": "no-store",
};

const JSON_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS_NO_STORE,
  "content-type": "application/json; charset=utf-8",
};

function buildSecurityHeaders(noStore: boolean): Readonly<Record<string, string>> {
  return noStore ? SECURITY_HEADERS_NO_STORE : SECURITY_HEADERS_BASE;
}

function isLoopbackBindHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

function isLoopbackOrigin(originHeader: string): boolean {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

export function parseTrustTailscaleServeEnv(raw = process.env.VIBEMUX_TRUST_TAILSCALE_SERVE): boolean {
  const normalized = (raw ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true" || normalized === "yes";
}

export function isTailscaleMagicDnsHost(rawHost: string): boolean {
  const trimmed = rawHost.trim();
  const match = TAILSCALE_MAGIC_DNS_HOST_RE.exec(trimmed);
  if (!match) return false;
  if (match[1] !== undefined) {
    const port = Number.parseInt(match[1], 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

function isSameOriginTailscaleHttps(originHeader: string, hostHeader: string): boolean {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "https:") return false;
    const expectedHost = hostHeader.trim().toLowerCase();
    const colonIdx = expectedHost.lastIndexOf(":");
    const expectedHostname = colonIdx >= 0 ? expectedHost.slice(0, colonIdx) : expectedHost;
    const expectedPort = colonIdx >= 0 ? expectedHost.slice(colonIdx + 1) : "443";
    const originPort = parsed.port.length > 0 ? parsed.port : "443";
    return parsed.hostname.toLowerCase() === expectedHostname && originPort === expectedPort;
  } catch {
    return false;
  }
}

function resolveTailscaleServeHost(
  req: IncomingMessage,
): { readonly ok: boolean; readonly tsHost?: string; readonly reason?: string } {
  const host = req.headers.host;
  if (typeof host !== "string" || host.trim().length === 0) {
    return { ok: false, reason: "Missing Host header rejected on Tailscale Serve ingress" };
  }
  const trimmedHost = host.trim();
  const xForwardedHost = req.headers["x-forwarded-host"];
  if (isTailscaleMagicDnsHost(trimmedHost)) {
    if (xForwardedHost !== undefined) {
      if (typeof xForwardedHost !== "string" || !isTailscaleMagicDnsHost(xForwardedHost)) {
        return { ok: false, reason: "Invalid x-forwarded-host header rejected on Tailscale Serve ingress" };
      }
      const hostHostname = trimmedHost.toLowerCase().split(":")[0] ?? "";
      const fwdHostname = xForwardedHost.trim().toLowerCase().split(":")[0] ?? "";
      if (hostHostname !== fwdHostname) {
        return { ok: false, reason: "Mismatched Host and x-forwarded-host headers rejected" };
      }
    }
    return { ok: true, tsHost: trimmedHost };
  }
  if (LOOPBACK_HOST_RE.test(trimmedHost) && typeof xForwardedHost === "string" && isTailscaleMagicDnsHost(xForwardedHost)) {
    return { ok: true, tsHost: xForwardedHost.trim() };
  }
  return { ok: false, reason: `Non-Tailscale MagicDNS Host header rejected: ${trimmedHost}` };
}

export function checkTailscaleServeProxyRequest(
  req: IncomingMessage,
): { readonly ok: boolean; readonly tsHost?: string; readonly reason?: string } {
  const remoteAddress = req.socket.remoteAddress ?? "";
  if (!LOOPBACK_ADDRESSES.has(remoteAddress)) {
    return { ok: false, reason: `Non-loopback socket address rejected: ${remoteAddress}` };
  }
  for (const header of TAILSCALE_SERVE_DISALLOWED_PROXY_HEADERS) {
    if (req.headers[header] !== undefined) {
      return { ok: false, reason: `Untrusted proxy header "${header}" rejected on Tailscale Serve ingress` };
    }
  }
  const hostResult = resolveTailscaleServeHost(req);
  if (!hostResult.ok || !hostResult.tsHost) {
    return { ok: false, reason: hostResult.reason ?? "Non-Tailscale MagicDNS Host header rejected" };
  }
  const xForwardedFor = req.headers["x-forwarded-for"];
  const hasForwardedFor = typeof xForwardedFor === "string" && xForwardedFor.trim().length > 0;
  const xForwardedProto = req.headers["x-forwarded-proto"];
  const normalizedProto = typeof xForwardedProto === "string" ? xForwardedProto.trim().toLowerCase() : undefined;
  if (xForwardedProto !== undefined && normalizedProto !== "https") {
    return { ok: false, reason: `Non-HTTPS x-forwarded-proto rejected: ${String(xForwardedProto)}` };
  }
  if (!hasForwardedFor && normalizedProto !== "https") {
    return { ok: false, reason: "Tailscale Serve proxy headers (x-forwarded-for / x-forwarded-proto: https) required" };
  }
  const secFetchSite = req.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.trim().toLowerCase() === "cross-site") {
    return { ok: false, reason: 'Cross-site request rejected ("Sec-Fetch-Site: cross-site")' };
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim().length > 0 && !isSameOriginTailscaleHttps(origin.trim(), hostResult.tsHost)) {
    return { ok: false, reason: `Cross-origin Origin header rejected on Tailscale Serve ingress: ${origin}` };
  }
  return { ok: true, tsHost: hostResult.tsHost };
}

function evaluateLoopbackIngress(
  req: IncomingMessage,
  loopbackOnly: boolean,
  trustTailscaleServe: boolean,
): { readonly ok: boolean; readonly tailscaleServeProxied: boolean; readonly tsHost?: string; readonly reason?: string } {
  if (!loopbackOnly) {
    return { ok: true, tailscaleServeProxied: false };
  }
  const direct = checkDirectLoopbackRequest(req);
  if (direct.ok) {
    return { ok: true, tailscaleServeProxied: false };
  }
  if (trustTailscaleServe) {
    const proxied = checkTailscaleServeProxyRequest(req);
    if (proxied.ok) {
      return { ok: true, tailscaleServeProxied: true, tsHost: proxied.tsHost };
    }
    return { ok: false, tailscaleServeProxied: false, reason: proxied.reason ?? direct.reason };
  }
  return { ok: false, tailscaleServeProxied: false, reason: direct.reason };
}

function maybeServeTailscaleMinimalHealth(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  pathname: string,
  tailscaleServeProxied: boolean,
): boolean {
  if (!tailscaleServeProxied || pathname !== "/api/health") return false;
  if (method !== "GET" && method !== "HEAD") return false;
  if (req.headers.authorization !== undefined) return false;
  if (method === "HEAD") {
    res.writeHead(200, JSON_RESPONSE_HEADERS);
    res.end();
    return true;
  }
  sendJson(res, 200, {
    ok: true,
    service: "vibemux-daemon",
    version: VIBEMUX_VERSION,
  });
  return true;
}

export function checkDirectLoopbackRequest(req: IncomingMessage): { readonly ok: boolean; readonly reason?: string } {
  const remoteAddress = req.socket.remoteAddress ?? "";
  if (!LOOPBACK_ADDRESSES.has(remoteAddress)) {
    return { ok: false, reason: `Non-loopback socket address rejected: ${remoteAddress}` };
  }
  for (const header of PROXY_HEADERS) {
    if (req.headers[header] !== undefined) {
      return { ok: false, reason: `Proxy header "${header}" rejected on local control plane` };
    }
  }
  const host = req.headers.host;
  if (typeof host !== "string" || !LOOPBACK_HOST_RE.test(host.trim())) {
    return { ok: false, reason: `Non-loopback Host header rejected: ${String(host ?? "")}` };
  }
  const secFetchSite = req.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.trim().toLowerCase() === "cross-site") {
    return { ok: false, reason: 'Cross-site request rejected ("Sec-Fetch-Site: cross-site")' };
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim().length > 0 && !isLoopbackOrigin(origin.trim())) {
    return { ok: false, reason: `Non-loopback Origin header rejected: ${origin}` };
  }
  return { ok: true };
}

function extractBearerHeader(req: IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const trimmed = header.slice("Bearer ".length).trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

function verifyAdminBearerToken(req: IncomingMessage, expectedToken: string): boolean {
  if (expectedToken.length === 0) return false;
  const raw = extractBearerHeader(req);
  if (!raw) return false;
  return constantTimeEquals(raw, expectedToken);
}

function resolveApiCallerIdentity(
  req: IncomingMessage,
  expectedToken: string,
  daemon: VibemuxDaemon,
  loopbackOnly: boolean,
): ApiCallerIdentity | null {
  const rawAuthHeader = req.headers.authorization;
  if (loopbackOnly && rawAuthHeader === undefined) {
    return { kind: "admin" };
  }
  const raw = extractBearerHeader(req);
  if (!raw) return null;
  if (expectedToken.length > 0 && constantTimeEquals(raw, expectedToken)) {
    return { kind: "admin" };
  }
  const deviceGrant = daemon.deviceGrants.authenticateDeviceGrantToken(raw);
  if (deviceGrant !== undefined) {
    return deviceGrant;
  }
  if (daemon.verifyPairedToken(raw)) {
    return { kind: "paired_legacy", legacyTokenId: sha256TokenHash(raw).slice(0, 16) };
  }
  return null;
}

function verifyBearerToken(
  req: IncomingMessage,
  expectedToken: string,
  daemon?: VibemuxDaemon,
): boolean {
  const raw = extractBearerHeader(req);
  if (!raw) return false;
  if (expectedToken.length > 0 && constantTimeEquals(raw, expectedToken)) {
    return true;
  }
  return daemon ? daemon.verifyPairedToken(raw) : false;
}

function requireAdminCaller(caller: ApiCallerIdentity, message: string): void {
  if (caller.kind !== "admin") {
    throw new DeviceGrantError(403, "ADMIN_REQUIRED", message);
  }
}

function requireCallerScope(caller: ApiCallerIdentity, scope: DeviceGrantScope): void {
  if (!callerHasScope(caller, scope)) {
    throw new DeviceGrantError(403, "INSUFFICIENT_SCOPE", `Device grant lacks required scope: ${scope}`);
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders?: Record<string, string>): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, extraHeaders ? { ...JSON_RESPONSE_HEADERS, ...extraHeaders } : JSON_RESPONSE_HEADERS);
  res.end(payload);
}

function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "Malformed URL path encoding" });
  }
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const declared = req.headers["content-length"];
  if (typeof declared === "string") {
    const trimmed = declared.trim();
    if (CONTENT_LENGTH_DIGITS_RE.test(trimmed)) {
      const declaredBytes = Number.parseInt(trimmed, 10);
      if (Number.isSafeInteger(declaredBytes) && declaredBytes > maxBytes) {
        throw new DaemonError({
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          message: `Request body exceeds ${String(maxBytes)} bytes`,
        });
      }
    }
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const rawChunk of req) {
    const buf = typeof rawChunk === "string" ? Buffer.from(rawChunk, "utf8") : (rawChunk as Buffer);
    total += buf.length;
    if (total > maxBytes) {
      throw new DaemonError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: `Request body exceeds ${String(maxBytes)} bytes`,
      });
    }
    if (buf.length > 0) {
      chunks.push(buf);
    }
  }
  if (total === 0) return EMPTY_BUFFER;
  if (chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
  return Buffer.concat(chunks, total);
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return {};
  const text = raw.toString("utf8").trim();
  if (text.length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new DaemonError({ status: 400, code: "INVALID_JSON", message: "Malformed JSON request body" });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new DaemonError({ status: 400, code: "INVALID_JSON", message: "JSON request body must be an object" });
  }
  return parsed as Record<string, unknown>;
}

function wantsJsonResponse(req: IncomingMessage, url: URL): boolean {
  if (url.searchParams.get("format")?.trim().toLowerCase() === "json") return true;
  const accept = (req.headers.accept ?? "").toLowerCase();
  return accept.includes("application/json") && !accept.includes("audio/") && !accept.includes("*/*");
}

function asOptionalString(body: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "string" && val.trim().length > 0) return val;
  }
  return undefined;
}

function readModelConnectionId(body: Record<string, unknown>): string | undefined {
  const value = body.modelConnectionId;
  if (value == null) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new DaemonError({ status: 400, code: "INVALID_MODEL_CONNECTION", message: "modelConnectionId must be a saved connection ID." });
  }
  return value.trim();
}

function asOptionalNumber(body: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return undefined;
}

function asOptionalBoolean(body: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = body[key];
    if (typeof val === "boolean") return val;
  }
  return undefined;
}

function asOptionalStringArray(body: Record<string, unknown>, key: string): string[] | undefined {
  const val = body[key];
  if (!Array.isArray(val)) return undefined;
  return val.filter((item): item is string => typeof item === "string");
}

function parseControlFenceFromBody(body: Record<string, unknown>): SessionControlFenceInput | undefined {
  const clientId = asOptionalString(body, "clientId");
  const rawKind = asOptionalString(body, "clientKind");
  const rawRole = asOptionalString(body, "role");
  const rawEpoch = body.controlEpoch;
  let controlEpoch: number | undefined;
  if (rawEpoch !== undefined && rawEpoch !== null) {
    if (typeof rawEpoch !== "number" || !Number.isInteger(rawEpoch) || rawEpoch < 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_CONTROL_EPOCH",
        message: "controlEpoch must be a non-negative integer",
      });
    }
    controlEpoch = rawEpoch;
  }
  const clientKind = rawKind !== undefined ? parseControlClientKind(rawKind) : undefined;
  if (rawKind !== undefined && clientKind === undefined) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_CLIENT_KIND",
      message: `Unsupported clientKind ${JSON.stringify(rawKind)}; expected mac, ios, web, or cli`,
    });
  }
  const role = rawRole !== undefined ? parseSessionControlRole(rawRole) : undefined;
  if (rawRole !== undefined && role === undefined) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_CONTROL_ROLE",
      message: `Unsupported control role ${JSON.stringify(rawRole)}; expected watch or control`,
    });
  }
  if (clientId === undefined && clientKind === undefined && controlEpoch === undefined && role === undefined) {
    return undefined;
  }
  return {
    ...(clientId !== undefined ? { clientId } : {}),
    ...(clientKind !== undefined ? { clientKind } : {}),
    ...(controlEpoch !== undefined ? { controlEpoch } : {}),
    ...(role !== undefined ? { role } : {}),
  };
}

function asOptionalStringRecord(body: Record<string, unknown>, key: string): Record<string, string> | undefined {
  const val = body[key];
  if (typeof val !== "object" || val === null || Array.isArray(val)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

interface SseConnectionHandle {
  readonly grantId: string | null;
  readonly close: () => void;
}

interface SseTracker {
  active: number;
  readonly connections: Set<SseConnectionHandle>;
  readonly closeGrant: (grantId: string) => number;
}

function createSseTracker(): SseTracker {
  const connections = new Set<SseConnectionHandle>();
  return {
    active: 0,
    connections,
    closeGrant: (grantId: string): number => {
      let closed = 0;
      for (const conn of [...connections]) {
        if (conn.grantId === grantId) {
          connections.delete(conn);
          closed += 1;
          try {
            conn.close();
          } catch {
            continue;
          }
        }
      }
      return closed;
    },
  };
}

function openSse(
  req: IncomingMessage,
  res: ServerResponse,
  tracker: SseTracker,
  setup: (writeEvent: (event: string, data: unknown) => void) => () => void,
  grantId: string | null = null,
): boolean {
  if (tracker.active >= MAX_CONCURRENT_SSE_CLIENTS) {
    sendJson(res, 503, { error: "Too many concurrent SSE streams", code: "SSE_LIMIT_REACHED" });
    return false;
  }
  tracker.active += 1;
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store, no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });

  let cleaned = false;
  let unsubscribe = (): void => undefined;
  let heartbeatFiber: Fiber.Fiber<unknown, never> | null = null;
  const connHandle: SseConnectionHandle = {
    grantId,
    close: () => {
      cleanup();
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
      if (!res.destroyed) {
        res.destroy();
      }
    },
  };

  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    req.off("close", cleanup);
    res.off("close", cleanup);
    res.off("error", cleanup);
    tracker.connections.delete(connHandle);
    tracker.active = Math.max(0, tracker.active - 1);
    unsubscribe();
    if (heartbeatFiber !== null) {
      const fiber = heartbeatFiber;
      heartbeatFiber = null;
      void Effect.runPromise(Fiber.interrupt(fiber));
    }
  };

  tracker.connections.add(connHandle);

  const writeRaw = (frame: string): void => {
    if (cleaned || res.writableEnded || res.destroyed) return;
    try {
      res.write(frame);
    } catch {
      cleanup();
    }
  };

  const writeEvent = (event: string, data: unknown): void => {
    writeRaw(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  unsubscribe = setup(writeEvent);
  heartbeatFiber = Effect.runFork(
    Effect.repeat(
      Effect.sync(() => {
        writeRaw(": ping\n\n");
      }),
      Schedule.spaced(Duration.seconds(15)),
    ),
  );

  req.once("close", cleanup);
  res.once("close", cleanup);
  res.once("error", cleanup);
  return true;
}

function serveStaticFile(staticDir: string, pathname: string, res: ServerResponse, headOnly = false): boolean {
  if (!existsSync(staticDir)) return false;
  const canonicalRoot = realpathSync(staticDir);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  const cleanPath = decodedPath === "/" ? "index.html" : decodedPath.replace(LEADING_SLASHES_RE, "");
  let candidate = resolve(canonicalRoot, cleanPath);
  try {
    candidate = assertRealpathContained(candidate, [canonicalRoot]);
  } catch {
    return false;
  }
  if (!existsSync(candidate) || statSync(candidate).isDirectory()) {
    candidate = join(canonicalRoot, "index.html");
  }
  if (!existsSync(candidate)) return false;
  let canonicalFile: string;
  try {
    canonicalFile = assertRealpathContained(candidate, [canonicalRoot]);
  } catch {
    return false;
  }
  const mime = MIME_TYPES[extname(canonicalFile).toLowerCase()] ?? "application/octet-stream";
  const content = readFileSync(canonicalFile);
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": mime,
    "content-length": String(content.length),
    "cache-control": extname(canonicalFile) === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  });
  res.end(headOnly ? undefined : content);
  return true;
}

async function routeVoiceConfigAndHistoryRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  resolveTarget: () => string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (method === "GET" && path === "/api/voice/config") {
    const blueboxUrl = resolveTarget();
    sendJson(res, 200, {
      ...daemon.voiceState.getConfig(),
      blueboxUrl,
    });
    return true;
  }

  if (method === "PATCH" && path === "/api/voice/config") {
    const body = await readJsonBody(req);
    let engine: "native" | "hex-local" | "bluebox" | undefined;
    if (Object.hasOwn(body, "engine")) {
      const parsed = parseVoiceEngineMode(body.engine);
      if (parsed === null) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_VOICE_ENGINE",
          message: `Unsupported voice engine ${JSON.stringify(body.engine)}; expected native, hex-local, or bluebox`,
        });
      }
      engine = parsed;
    }
    const model = asOptionalString(body, "model");
    let vocabulary: string[] | undefined;
    if (Object.hasOwn(body, "vocabulary")) {
      if (!Array.isArray(body.vocabulary) || !body.vocabulary.every((v): v is string => typeof v === "string")) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_VOICE_VOCABULARY",
          message: "vocabulary must be an array of strings",
        });
      }
      vocabulary = body.vocabulary;
    }
    let cleanupRules: VoiceCleanupRule[] | undefined;
    if (Object.hasOwn(body, "cleanupRules")) {
      if (!Array.isArray(body.cleanupRules)) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_VOICE_CLEANUP_RULES",
          message: "cleanupRules must be an array of { find, replace, scope? } objects",
        });
      }
      cleanupRules = [];
      for (const rawRule of body.cleanupRules) {
        if (typeof rawRule !== "object" || rawRule === null || Array.isArray(rawRule)) {
          throw new DaemonError({
            status: 400,
            code: "INVALID_VOICE_CLEANUP_RULES",
            message: "Each cleanup rule must be an object with find and replace strings",
          });
        }
        const rec = rawRule as Record<string, unknown>;
        if (typeof rec.find !== "string" || typeof rec.replace !== "string") {
          throw new DaemonError({
            status: 400,
            code: "INVALID_VOICE_CLEANUP_RULES",
            message: "Each cleanup rule must have string find and replace fields",
          });
        }
        cleanupRules.push({
          find: rec.find,
          replace: rec.replace,
          ...(typeof rec.scope === "string" ? { scope: rec.scope } : {}),
        });
      }
    }
    const updated = daemon.voiceState.updateConfig({
      ...(engine !== undefined ? { engine } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(vocabulary !== undefined ? { vocabulary } : {}),
      ...(cleanupRules !== undefined ? { cleanupRules } : {}),
    });
    sendJson(res, 200, { ...updated, blueboxUrl: resolveTarget() });
    return true;
  }

  if (method === "GET" && path === "/api/voice/history") {
    const q = url.searchParams.get("q") ?? undefined;
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    const history = daemon.voiceState.listHistory(
      q,
      parsedLimit !== undefined && Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    );
    sendJson(res, 200, { ok: true, history });
    return true;
  }

  if (method === "POST" && path === "/api/voice/history") {
    const body = await readJsonBody(req);
    const rawText = asOptionalString(body, "rawText", "text");
    if (rawText === undefined || rawText.trim().length === 0) {
      throw new DaemonError({
        status: 400,
        code: "EMPTY_TRANSCRIPT",
        message: "POST /api/voice/history requires non-empty text or rawText",
      });
    }
    const engine = asOptionalString(body, "engine") ?? "native";
    const appOrProject = asOptionalString(body, "appOrProject", "project", "app") ?? "";
    const durationMs = asOptionalNumber(body, "durationMs") ?? 0;
    const entry = daemon.voiceState.processAndRecordTranscript({
      rawText,
      engine,
      appOrProject,
      durationMs,
    });
    sendJson(res, 201, { ok: true, entry });
    return true;
  }

  return false;
}

async function routeVoiceRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  blueboxUrlOverride?: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (
    path !== "/api/voice/health" &&
    path !== "/api/voice/voices" &&
    path !== "/api/voice/speak" &&
    path !== "/api/voice/transcribe" &&
    path !== "/api/voice/processing" &&
    path !== "/api/voice/config" &&
    path !== "/api/voice/history"
  ) {
    return false;
  }

  const resolveTarget = (): string =>
    resolveBlueboxVoiceBaseUrl({
      ...(blueboxUrlOverride !== undefined ? { blueboxUrl: blueboxUrlOverride } : {}),
      mcpAttachments: daemon.store.listMcpAttachments(),
    });

  if (await routeVoiceConfigAndHistoryRequest(daemon, req, res, url, resolveTarget)) {
    return true;
  }

  if (method === "GET" && path === "/api/voice/health") {
    const blueboxUrl = resolveTarget();
    const [blueboxHealth, hex] = await Promise.all([
      probeBlueboxVoice(blueboxUrl),
      daemon.getHexAvailability(),
    ]);
    sendJson(res, 200, { ...blueboxHealth, hex });
    return true;
  }

  if (method === "POST" && path === "/api/voice/processing") {
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    if (text.trim().length === 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_VOICE_TEXT",
        message: "POST /api/voice/processing requires non-empty text",
      });
    }
    const mode = asOptionalString(body, "mode");
    const appOrProject = asOptionalString(body, "appOrProject", "app", "project");
    const recordHistory = asOptionalBoolean(body, "recordHistory");
    sendJson(
      res,
      200,
      await daemon.processVoiceText({
        text,
        ...(mode !== undefined ? { mode } : {}),
        ...(appOrProject !== undefined ? { appOrProject } : {}),
        ...(recordHistory !== undefined ? { recordHistory } : {}),
      }),
    );
    return true;
  }

  if (method === "GET" && path === "/api/voice/voices") {
    const blueboxUrl = resolveTarget();
    const health = await probeBlueboxVoice(blueboxUrl);
    sendJson(res, 200, {
      ok: true,
      voices: health.voices,
      available: health.available,
      blueboxUrl: health.blueboxUrl,
      ...(health.error !== undefined ? { error: health.error } : {}),
    });
    return true;
  }

  if (method === "POST" && path === "/api/voice/speak") {
    const blueboxUrl = resolveTarget();
    const body = await readJsonBody(req);
    const text = typeof body.text === "string" ? body.text : "";
    const voiceId = asOptionalString(body, "voiceId", "voice");
    const modelId = asOptionalString(body, "modelId", "model");
    const hasSpeed = Object.hasOwn(body, "speed") && body.speed !== undefined;
    const speed = hasSpeed ? (typeof body.speed === "number" ? body.speed : Number.NaN) : undefined;
    const result = await synthesizeBlueboxSpeech(blueboxUrl, {
      text,
      ...(voiceId !== undefined ? { voiceId } : {}),
      ...(modelId !== undefined ? { modelId } : {}),
      ...(speed !== undefined ? { speed } : {}),
    });
    if (wantsJsonResponse(req, url)) {
      sendJson(res, 200, {
        ok: true,
        audioBase64: result.audio.toString("base64"),
        mimeType: result.contentType,
        engine: result.engine,
        voiceId: result.voiceId,
        latencyMs: result.latencyMs,
        text: result.sanitizedText,
      });
      return true;
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(true),
      "content-type": result.contentType,
      "content-length": String(result.audio.length),
      "x-vibemux-voice-engine": result.engine,
      "x-vibemux-voice-id": result.voiceId,
      "x-vibemux-voice-latency-ms": String(result.latencyMs),
    });
    res.end(result.audio);
    return true;
  }

  if (method === "POST" && path === "/api/voice/transcribe") {
    const blueboxUrl = resolveTarget();
    const rawContentType = (req.headers["content-type"] ?? "").trim();
    const lowerContentType = rawContentType.toLowerCase();
    const queryModel = url.searchParams.get("model")?.trim() || undefined;
    const queryLanguage = url.searchParams.get("language")?.trim() || undefined;
    const queryEngine = url.searchParams.get("engine")?.trim() || undefined;
    const queryApp = url.searchParams.get("appOrProject")?.trim() || "";

    let audio: Buffer;
    let mimeType: string;
    let model = queryModel;
    let language = queryLanguage;
    let requestedEngine = queryEngine;
    let appOrProject = queryApp;

    if (lowerContentType.includes("application/json")) {
      const body = await readJsonBody(req, MAX_VOICE_TRANSCRIBE_JSON_BYTES);
      const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64 : "";
      audio = decodeVoiceAudioBase64(audioBase64);
      mimeType = asOptionalString(body, "mimeType", "contentType") ?? "audio/wav";
      model = asOptionalString(body, "model") ?? queryModel;
      language = asOptionalString(body, "language") ?? queryLanguage;
      requestedEngine = asOptionalString(body, "engine") ?? queryEngine;
      appOrProject = asOptionalString(body, "appOrProject", "project", "app") ?? queryApp;
    } else if (
      lowerContentType.length === 0 ||
      lowerContentType.startsWith("audio/") ||
      lowerContentType.startsWith("application/octet-stream")
    ) {
      audio = await readRawBody(req, MAX_VOICE_AUDIO_BYTES);
      mimeType = lowerContentType.startsWith("audio/") ? rawContentType : "audio/wav";
    } else {
      throw new DaemonError({
        status: 415,
        code: "UNSUPPORTED_MEDIA_TYPE",
        message: "POST /api/voice/transcribe accepts audio/* binary bytes or application/json with audioBase64",
      });
    }

    const voiceCfg = daemon.voiceState.getConfig();
    const useHex =
      requestedEngine === "hex-local" ||
      (requestedEngine === undefined && voiceCfg.engine === "hex-local" && voiceCfg.hexAvailable);

    if (useHex) {
      const hexRes = await daemon.hexAdapter.transcribeWav({
        audio,
        model: model ?? voiceCfg.model,
        ...(language !== undefined ? { language } : {}),
        contentType: mimeType,
      });
      const entry = daemon.voiceState.processAndRecordTranscript({
        rawText: hexRes.processed ?? hexRes.transcript,
        engine: "hex-local",
        appOrProject,
        durationMs: hexRes.durationMs,
      });
      sendJson(res, 200, {
        ok: true,
        text: entry.text,
        rawText: entry.rawText,
        ...(hexRes.processed !== undefined ? { processed: hexRes.processed } : {}),
        engine: "hex-local",
        durationMs: entry.durationMs,
        isFinal: true,
      });
      return true;
    }

    const result = await transcribeBlueboxAudio(blueboxUrl, {
      audio,
      mimeType,
      ...(model !== undefined ? { model } : {}),
      ...(language !== undefined ? { language } : {}),
    });
    const entry = daemon.voiceState.processAndRecordTranscript({
      rawText: result.text,
      engine: result.engine ?? "bluebox",
      appOrProject,
      durationMs: result.latencyMs ?? 0,
    });
    sendJson(res, 200, {
      ...result,
      text: entry.text,
      rawText: entry.rawText,
      durationMs: entry.durationMs,
    });
    return true;
  }

  return false;
}

async function routePostureConfigAndAttachmentRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (path === "/api/posture") {
    if (method === "GET") {
      sendJson(res, 200, { ok: true, posture: await daemon.getSafetyPosture() });
      return true;
    }
    if (method === "PUT") {
      const body = await readJsonBody(req);
      const actorHeader = (req.headers["x-vibemux-actor"] ?? "").toString().trim().toLowerCase();
      const bodyActor = asOptionalString(body, "actor")?.trim().toLowerCase();
      const actor =
        actorHeader === "agent" || actorHeader === "actoragent" || bodyActor === "agent" || bodyActor === "actoragent"
          ? "ActorAgent"
          : "ActorHuman";
      const posture = await daemon.setSafetyPosture(asOptionalString(body, "posture") ?? "", actor);
      sendJson(res, 200, { ok: true, posture });
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or PUT /api/posture" }, { allow: "GET, PUT" });
    return true;
  }

  if (path === "/api/config") {
    if (method === "GET") {
      sendJson(res, 200, await daemon.getConfig());
      return true;
    }
    if (method === "PUT") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await daemon.updateConfig(body));
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or PUT /api/config" }, { allow: "GET, PUT" });
    return true;
  }

  if (!path.startsWith("/api/sessions/")) {
    return false;
  }

  const attachmentItemMatch = ATTACHMENT_ITEM_PATH_RE.exec(path);
  if ((method === "GET" || method === "HEAD") && attachmentItemMatch) {
    const sessionId = safeDecodeParam(attachmentItemMatch[1] ?? "");
    const attachmentId = safeDecodeParam(attachmentItemMatch[2] ?? "");
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
    const isHead = method === "HEAD";
    const { attachment, range } = await daemon.readSessionAttachmentRange(
      sessionId,
      attachmentId,
      rangeHeader,
      isHead,
    );
    if (range.status === 416) {
      res.writeHead(416, {
        ...buildSecurityHeaders(false),
        "accept-ranges": "bytes",
        "content-range": `bytes */${String(range.totalBytes)}`,
        "cache-control": "private, no-store",
      });
      res.end();
      return true;
    }
    if (range.status === 206 && range.start !== undefined && range.end !== undefined) {
      const chunkLen = range.end - range.start + 1;
      res.writeHead(206, {
        ...buildSecurityHeaders(false),
        "content-type": attachment.mimeType,
        "accept-ranges": "bytes",
        "content-range": `bytes ${String(range.start)}-${String(range.end)}/${String(range.totalBytes)}`,
        "content-length": String(chunkLen),
        "content-disposition": `inline; filename="${attachment.filename}"`,
        "cache-control": "private, no-store",
      });
      res.end(isHead ? undefined : range.data);
      return true;
    }
    res.writeHead(200, {
      ...buildSecurityHeaders(false),
      "content-type": attachment.mimeType,
      "accept-ranges": "bytes",
      "content-length": String(range.totalBytes),
      "content-disposition": `inline; filename="${attachment.filename}"`,
      "cache-control": "private, no-store",
    });
    res.end(isHead ? undefined : range.data);
    return true;
  }

  const attachmentsCollectionMatch = ATTACHMENTS_COLLECTION_PATH_RE.exec(path);
  if (attachmentsCollectionMatch) {
    const sessionId = safeDecodeParam(attachmentsCollectionMatch[1] ?? "");
    if (method === "GET") {
      sendJson(res, 200, { ok: true, attachments: await daemon.listSessionAttachments(sessionId) });
      return true;
    }
    if (method === "POST") {
      const rawContentType = (req.headers["content-type"] ?? "").trim();
      const lowerContentType = rawContentType.toLowerCase();
      const rawFlag = url.searchParams.get("raw")?.trim().toLowerCase();
      const forceRaw = rawFlag === "1" || rawFlag === "true";
      if (lowerContentType.includes("application/json") && !forceRaw) {
        const body = await readJsonBody(req, MAX_ATTACHMENT_JSON_BYTES);
        const rawMime = asOptionalString(body, "mimeType", "contentType") ?? "";
        const mimeType = parseAttachmentMimeType(rawMime);
        if (mimeType === undefined) {
          throw new DaemonError({
            status: 415,
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: `Unsupported attachment MIME type: ${JSON.stringify(rawMime)}`,
          });
        }
        const dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64 : "";
        const data = decodeAttachmentBase64(dataBase64, getMaxAttachmentBytes(mimeType));
        const filename = asOptionalString(body, "filename");
        const attachment = await daemon.saveSessionAttachment(sessionId, {
          ...(filename !== undefined ? { filename } : {}),
          mimeType,
          data,
        });
        sendJson(res, 201, { ok: true, attachment });
        return true;
      }

      const parsedMime = parseAttachmentMimeType(rawContentType);
      if (parsedMime === undefined) {
        throw new DaemonError({
          status: 415,
          code: "UNSUPPORTED_MEDIA_TYPE",
          message:
            "POST /api/sessions/:id/attachments accepts allowed image, video, audio, pdf, markdown, csv, text, or json payloads",
        });
      }
      const data = await readRawBody(req, getMaxAttachmentBytes(parsedMime));
      const queryFilename = url.searchParams.get("filename")?.trim() || undefined;
      const headerFilename =
        typeof req.headers["x-filename"] === "string" && req.headers["x-filename"].trim().length > 0
          ? req.headers["x-filename"].trim()
          : undefined;
      const filename = queryFilename ?? headerFilename;
      const attachment = await daemon.saveSessionAttachment(sessionId, {
        ...(filename !== undefined ? { filename } : {}),
        mimeType: parsedMime,
        data,
      });
      sendJson(res, 201, { ok: true, attachment });
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET or POST" }, { allow: "GET, POST" });
    return true;
  }

  return false;
}

async function routeVaultAndAntigravityRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  previewSessions: PreviewSessionRegistry,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (!path.startsWith("/api/vault/") && path !== "/api/preview/session" && !path.startsWith("/api/chats/")) {
    return false;
  }

  if (method === "GET" && path === "/api/vault/status") {
    const status = await daemon.getVaultStatus();
    sendJson(res, 200, { ok: true, ...status });
    return true;
  }

  if (method === "GET" && path === "/api/vault/search") {
    const query = url.searchParams.get("q") ?? "";
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    const rawIncludeSecrets = url.searchParams.get("includeSecrets");
    const includeSecrets =
      rawIncludeSecrets === null
        ? true
        : rawIncludeSecrets.trim().toLowerCase() !== "false" && rawIncludeSecrets.trim() !== "0";
    const kind = parseVaultKindFilter(url.searchParams.get("kind"));
    const result = await daemon.searchVault({
      query,
      ...(parsedLimit !== undefined && Number.isFinite(parsedLimit) ? { limit: parsedLimit } : {}),
      includeSecrets,
      kind,
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  const vaultItemMatch = VAULT_ITEM_PATH_RE.exec(path);
  if (method === "GET" && vaultItemMatch) {
    const itemId = safeDecodeParam(vaultItemMatch[1] ?? "");
    const item = await daemon.getVaultItem(itemId);
    sendJson(res, 200, { ok: true, item });
    return true;
  }

  if (method === "POST" && path === "/api/preview/session") {
    await readJsonBody(req);
    const issued = previewSessions.issue();
    sendJson(
      res,
      200,
      { ok: true, token: issued.token, expiresAt: issued.expiresAt },
      { "set-cookie": buildPreviewSetCookieHeader(issued.token) },
    );
    return true;
  }

  if (method === "POST" && path === "/api/chats/antigravity/create") {
    const body = await readJsonBody(req);
    if (body.model !== undefined && typeof body.model !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "model must be a string" });
    }
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.tags !== undefined && !Array.isArray(body.tags)) {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "tags must be an array of strings" });
    }
    const created = await daemon.createAntigravityChat({
      prompt: typeof body.prompt === "string" ? body.prompt : "",
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.model === "string" ? { model: body.model } : {}),
      ...(Array.isArray(body.tags)
        ? { tags: body.tags.filter((tag): tag is string => typeof tag === "string") }
        : {}),
    });
    sendJson(res, 201, created);
    return true;
  }

  const agyUpdateMatch = AGY_UPDATE_PATH_RE.exec(path);
  if (method === "PATCH" && agyUpdateMatch) {
    const conversationId = safeDecodeParam(agyUpdateMatch[1] ?? "");
    const body = await readJsonBody(req);
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.pinned !== undefined && typeof body.pinned !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "pinned must be a boolean" });
    }
    if (body.starred !== undefined && typeof body.starred !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "starred must be a boolean" });
    }
    if (body.archived !== undefined && typeof body.archived !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "archived must be a boolean" });
    }
    const updated = await daemon.updateAntigravityChat(conversationId, {
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.pinned === "boolean" ? { pinned: body.pinned } : {}),
      ...(typeof body.starred === "boolean" ? { starred: body.starred } : {}),
      ...(typeof body.archived === "boolean" ? { archived: body.archived } : {}),
    });
    sendJson(res, 200, updated);
    return true;
  }

  const agyEligibilityMatch = AGY_ELIGIBILITY_PATH_RE.exec(path);
  if (method === "GET" && agyEligibilityMatch) {
    const chatId = safeDecodeParam(agyEligibilityMatch[1] ?? "");
    const eligibility = await daemon.getAntigravityEligibility(chatId);
    sendJson(res, 200, { ok: true, ...eligibility });
    return true;
  }

  const agyContinueMatch = AGY_CONTINUE_PATH_RE.exec(path);
  if (method === "POST" && agyContinueMatch) {
    const chatId = safeDecodeParam(agyContinueMatch[1] ?? "");
    const body = await readJsonBody(req);
    if (body.title !== undefined && typeof body.title !== "string") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "title must be a string" });
    }
    if (body.allowWhileActive !== undefined && typeof body.allowWhileActive !== "boolean") {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "allowWhileActive must be a boolean" });
    }
    const continued = await daemon.continueAntigravityChat(chatId, {
      text: typeof body.text === "string" ? body.text : "",
      idempotencyKey: typeof body.idempotencyKey === "string" ? body.idempotencyKey : "",
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(typeof body.allowWhileActive === "boolean" ? { allowWhileActive: body.allowWhileActive } : {}),
    });
    sendJson(res, 200, continued);
    return true;
  }

  return false;
}

async function routeSessionControlRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  if (!path.startsWith("/api/sessions/")) return false;
  const sessionControlActionMatch = SESSION_CONTROL_ACTION_PATH_RE.exec(path);
  if (!sessionControlActionMatch) return false;

  const sessionId = safeDecodeParam(sessionControlActionMatch[1] ?? "");
  const controlAction = sessionControlActionMatch[2];
  if (method === "GET" && controlAction === undefined) {
    sendJson(res, 200, await daemon.getSessionControl(sessionId));
    return true;
  }
  if (method === "POST" && controlAction === "takeover") {
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.takeOverSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        clientKind: asOptionalString(body, "clientKind") ?? "",
        ...(asOptionalString(body, "label") !== undefined ? { label: asOptionalString(body, "label") } : {}),
        ...(asOptionalNumber(body, "cols") !== undefined ? { cols: asOptionalNumber(body, "cols") } : {}),
        ...(asOptionalNumber(body, "rows") !== undefined ? { rows: asOptionalNumber(body, "rows") } : {}),
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "heartbeat") {
    const body = await readJsonBody(req);
    const controlEpoch = asOptionalNumber(body, "controlEpoch");
    if (controlEpoch === undefined || !Number.isInteger(controlEpoch)) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_CONTROL_EPOCH",
        message: "controlEpoch integer is required for control heartbeat",
      });
    }
    sendJson(
      res,
      200,
      await daemon.heartbeatSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        controlEpoch,
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "release") {
    const body = await readJsonBody(req);
    const controlEpoch = asOptionalNumber(body, "controlEpoch");
    sendJson(
      res,
      200,
      await daemon.releaseSessionControl(sessionId, {
        clientId: asOptionalString(body, "clientId") ?? "",
        ...(controlEpoch !== undefined && Number.isInteger(controlEpoch) ? { controlEpoch } : {}),
      }),
    );
    return true;
  }
  if (method === "POST" && controlAction === "reclaim") {
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.reclaimSessionControl(sessionId, {
        ...(asOptionalString(body, "clientId") !== undefined ? { clientId: asOptionalString(body, "clientId") } : {}),
        ...(asOptionalString(body, "clientKind") !== undefined ? { clientKind: asOptionalString(body, "clientKind") } : {}),
        ...(asOptionalString(body, "label") !== undefined ? { label: asOptionalString(body, "label") } : {}),
        ...(asOptionalNumber(body, "cols") !== undefined ? { cols: asOptionalNumber(body, "cols") } : {}),
        ...(asOptionalNumber(body, "rows") !== undefined ? { rows: asOptionalNumber(body, "rows") } : {}),
      }),
    );
    return true;
  }
  sendJson(res, 405, { error: "Method Not Allowed on session control endpoint" });
  return true;
}

async function routeAutomationsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (!path.startsWith("/api/automations")) return false;
  if (method === "GET" && path === "/api/automations/fusions") {
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const scope = url.searchParams.get("scope") ?? undefined;
    sendJson(res, 200, await daemon.getProjectFusions(projectId, scope));
    return true;
  }
  if (method === "POST" && path === "/api/automations/fusions") {
    const body = await readJsonBody(req);
    const result = await daemon.startProjectFusionReview({
      projectId: asOptionalString(body, "projectId"),
      scope: asOptionalString(body, "scope"),
      diffHash: asOptionalString(body, "diffHash") ?? "",
      idempotencyKey: asOptionalString(body, "idempotencyKey") ?? "",
      judge: asOptionalString(body, "judge"),
    });
    sendJson(res, result.deduplicated ? 200 : 202, result);
    return true;
  }
  const fusionDetailMatch = FUSION_DETAIL_PATH_RE.exec(path);
  if (method === "GET" && fusionDetailMatch) {
    const runId = safeDecodeParam(fusionDetailMatch[1] ?? "");
    sendJson(res, 200, await daemon.getFusionReview(runId, url.searchParams.get("projectId") ?? undefined));
    return true;
  }
  if (method === "GET" && path === "/api/automations") {
    const projectId = url.searchParams.get("projectId") ?? undefined;
    sendJson(res, 200, await daemon.getProjectAutomations(projectId));
    return true;
  }
  if (method === "POST" && path === "/api/automations/register") {
    const body = await readJsonBody(req);
    const projectId = asOptionalString(body, "projectId");
    const hasGateScript = Object.hasOwn(body, "gateScript");
    const gateScriptVal = body.gateScript === null ? null : asOptionalString(body, "gateScript");
    const result = await daemon.registerProjectAutomation(projectId, {
      id: asOptionalString(body, "id") ?? "",
      flowId: asOptionalString(body, "flowId") ?? "",
      cron: asOptionalString(body, "cron") ?? "",
      ...(asOptionalString(body, "timezone") !== undefined ? { timezone: asOptionalString(body, "timezone") } : {}),
      ...(asOptionalString(body, "overlap") !== undefined ? { overlap: asOptionalString(body, "overlap") } : {}),
      ...(asOptionalString(body, "catchUp") !== undefined ? { catchUp: asOptionalString(body, "catchUp") } : {}),
      ...(asOptionalNumber(body, "maxCatchUp") !== undefined ? { maxCatchUp: asOptionalNumber(body, "maxCatchUp") } : {}),
      ...(hasGateScript ? { gateScript: gateScriptVal ?? null } : {}),
      ...(asOptionalNumber(body, "gateTimeoutMs") !== undefined ? { gateTimeoutMs: asOptionalNumber(body, "gateTimeoutMs") } : {}),
      enabled: asOptionalBoolean(body, "enabled") ?? false,
    });
    sendJson(res, 201, result);
    return true;
  }
  const automationGateTestMatch = AUTOMATION_GATE_TEST_PATH_RE.exec(path);
  if (method === "POST" && (path === "/api/automations/gate/test" || automationGateTestMatch)) {
    const body = await readJsonBody(req);
    const projectId = asOptionalString(body, "projectId");
    const triggerId = automationGateTestMatch
      ? safeDecodeParam(automationGateTestMatch[1] ?? "").trim()
      : asOptionalString(body, "triggerId", "id")?.trim() ?? "";
    const gateScript = asOptionalString(body, "gateScript") ?? "";
    const gateTimeoutMs = asOptionalNumber(body, "gateTimeoutMs");
    sendJson(res, 200, await daemon.testProjectAutomationGate(projectId, triggerId, gateScript, gateTimeoutMs));
    return true;
  }
  const automationGateMatch = AUTOMATION_GATE_PATH_RE.exec(path);
  if (method === "PATCH" && automationGateMatch) {
    const body = await readJsonBody(req);
    const triggerId = safeDecodeParam(automationGateMatch[1] ?? "").trim();
    const projectId = asOptionalString(body, "projectId");
    const gateScript = body.gateScript === null ? null : asOptionalString(body, "gateScript") ?? null;
    const gateTimeoutMs = asOptionalNumber(body, "gateTimeoutMs");
    sendJson(res, 200, await daemon.setProjectAutomationGateConfig(projectId, triggerId, gateScript, gateTimeoutMs));
    return true;
  }
  const automationBodyActionMatch = AUTOMATION_BODY_ACTION_PATH_RE.exec(path);
  const automationParamActionMatch = AUTOMATION_PARAM_ACTION_PATH_RE.exec(path);
  if (method === "POST" && (automationBodyActionMatch || automationParamActionMatch)) {
    const action = (automationBodyActionMatch?.[1] ?? automationParamActionMatch?.[2]) ?? "";
    const body = await readJsonBody(req);
    const paramTriggerId = automationParamActionMatch ? safeDecodeParam(automationParamActionMatch[1] ?? "").trim() : "";
    const bodyTriggerId = asOptionalString(body, "triggerId", "id")?.trim() ?? "";
    const triggerId = paramTriggerId.length > 0 ? paramTriggerId : bodyTriggerId;
    const projectId = asOptionalString(body, "projectId");
    if (action === "pause") {
      sendJson(res, 200, await daemon.pauseProjectAutomation(projectId, triggerId));
      return true;
    }
    if (action === "resume") {
      sendJson(res, 200, await daemon.resumeProjectAutomation(projectId, triggerId));
      return true;
    }
    const occurrence = asOptionalNumber(body, "occurrence");
    if (occurrence === undefined || !Number.isSafeInteger(occurrence) || occurrence <= 0) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_OCCURRENCE",
        message: "occurrence must be an explicit positive integer Unix ms timestamp",
      });
    }
    const bypassGate = asOptionalBoolean(body, "bypassGate");
    const gateScriptOverride = asOptionalString(body, "gateScript");
    sendJson(
      res,
      200,
      await daemon.fireProjectAutomation(projectId, triggerId, occurrence, {
        ...(bypassGate !== undefined ? { bypassGate } : {}),
        ...(gateScriptOverride !== undefined ? { gateScriptOverride } : {}),
      }),
    );
    return true;
  }
  return false;
}

async function routeCoordinatorRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
): Promise<boolean> {
  if (!path.startsWith("/api/coordinator")) return false;
  if (path === "/api/coordinator") {
    if (method === "GET") {
      sendJson(res, 200, await daemon.getCoordinator());
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use GET /api/coordinator" }, { allow: "GET" });
    return true;
  }

  if (path === "/api/coordinator/brain") {
    if (method === "PUT") {
      const body = await readJsonBody(req);
      sendJson(res, 200, await daemon.setCoordinatorBrain(body.brain));
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use PUT /api/coordinator/brain" }, { allow: "PUT" });
    return true;
  }

  if (path === "/api/coordinator/send") {
    if (method === "POST") {
      const body = await readJsonBody(req);
      sendJson(
        res,
        200,
        await daemon.sendCoordinator({
          text: typeof body.text === "string" ? body.text : "",
          mode: asOptionalString(body, "mode"),
          submit: asOptionalBoolean(body, "submit"),
          paste: asOptionalBoolean(body, "paste"),
        }),
      );
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed; use POST /api/coordinator/send" }, { allow: "POST" });
    return true;
  }

  return false;
}

const modelHttpHelpers = { isLoopback: checkDirectLoopbackRequest, read: readJsonBody, send: sendJson };

function openEventsSse(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  sseTracker: SseTracker,
  caller: ApiCallerIdentity,
): void {
  const grantId = caller.kind === "device_grant" ? caller.grantId : null;
  openSse(
    req,
    res,
    sseTracker,
    (writeEvent) => {
      writeEvent("ready", { ts: Date.now(), ...(grantId !== null ? { scoped: true } : {}) });
      if (caller.kind === "device_grant") {
        const unsubChanges = daemon.subscribeChanges((event) => {
          if (isScopedGrantAllowedChangeEvent(event.kind)) {
            writeEvent("change", {
              kind: event.kind,
              ts: event.ts,
              ...(event.sessionId !== undefined ? { sessionId: event.sessionId } : {}),
            });
          }
        });
        return () => {
          unsubChanges();
        };
      }
      const unsubChanges = daemon.subscribeChanges((event) => writeEvent("change", event));
      const unsubChats = daemon.subscribeChatsUpdates((event) => writeEvent("chats.update", event));
      const unsubCoordinator = daemon.subscribeCoordinatorUpdates((event) => writeEvent("coordinator.update", event));
      const unsubControl = daemon.subscribeControlUpdates((event) => writeEvent("control.update", event));
      return () => {
        unsubChanges();
        unsubChats();
        unsubCoordinator();
        unsubControl();
      };
    },
    grantId,
  );
}

async function routeRemoteScreenRequest(
  daemon: VibemuxDaemon,
  res: ServerResponse,
  method: string,
  url: URL,
): Promise<boolean> {
  const path = url.pathname;
  if (path !== "/api/remote/status" && path !== "/api/remote/screen-setup") {
    return false;
  }
  if (method !== "GET") {
    sendJson(res, 405, { error: `Method Not Allowed on ${path}` }, { allow: "GET" });
    return true;
  }

  const parseOptPort = (raw: string | undefined, label: string): number | undefined => {
    if (!raw) return undefined;
    if (!/^\d{4,5}$/.test(raw)) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_PORT",
        message: `Invalid ${label} "${raw}"; expected integer 1024-65535`,
      });
    }
    const num = Number.parseInt(raw, 10);
    if (!Number.isInteger(num) || num < 1024 || num > 65535) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_PORT",
        message: `Invalid ${label} "${raw}"; expected integer 1024-65535`,
      });
    }
    return num;
  };

  const novncPort = parseOptPort(url.searchParams.get("port")?.trim(), "port");
  const httpsPort = parseOptPort(url.searchParams.get("httpsPort")?.trim(), "httpsPort");

  if (path === "/api/remote/status") {
    const status = await daemon.getRemoteStatus({
      ...(novncPort !== undefined ? { novncPort } : {}),
      ...(httpsPort !== undefined ? { httpsPort } : {}),
    });
    sendJson(res, 200, status);
    return true;
  }

  const rawBindMode = url.searchParams.get("bind")?.trim().toLowerCase();
  if (rawBindMode && rawBindMode !== "loopback" && rawBindMode !== "tailscale") {
    throw new DaemonError({
      status: 400,
      code: "INVALID_BIND_MODE",
      message: `Invalid bind mode "${rawBindMode}"; expected "loopback" or "tailscale"`,
    });
  }
  const rawBindHost = url.searchParams.get("bindHost")?.trim() || undefined;
  const status = await daemon.getRemoteStatus({
    ...(novncPort !== undefined ? { novncPort } : {}),
    ...(httpsPort !== undefined ? { httpsPort } : {}),
  });
  const planOptions: RemoteScreenSetupPlanOptions = {
    ...(rawBindMode === "loopback" || rawBindMode === "tailscale" ? { bindMode: rawBindMode } : {}),
    ...(rawBindHost !== undefined ? { bindHost: rawBindHost } : {}),
    ...(novncPort !== undefined ? { novncPort } : {}),
    ...(httpsPort !== undefined ? { httpsPort } : {}),
  };
  const built = buildRemoteScreenSetupPlan(status, planOptions);
  if (!built.ok) {
    throw new DaemonError({ status: 400, code: built.code, message: built.message });
  }
  sendJson(res, 200, built.plan);
  return true;
}

async function routeApiRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sseTracker: SseTracker,
  previewSessions: PreviewSessionRegistry,
  caller: ApiCallerIdentity,
  authToken: string,
  loopbackOnly: boolean,
  blueboxUrl?: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;

  if (path.startsWith("/api/model-connections") && await routeModelConnections(req, res, path, daemon.store.dataDir, modelHttpHelpers)) return true;

  const mcpUpstreamProxyMatch = MCP_UPSTREAM_PROXY_PATH_RE.exec(path);
  if (mcpUpstreamProxyMatch) {
    requireAdminCaller(caller, "MCP auth proxy requires admin or local host access");
    const upstreamName = safeDecodeParam(mcpUpstreamProxyMatch[1] ?? "");
    const subPath = mcpUpstreamProxyMatch[2] ?? "";
    const rawBody = method === "GET" ? EMPTY_BUFFER : await readRawBody(req, MAX_BODY_BYTES);
    await daemon.mcpAuthProxy.proxyHttpRequest(upstreamName, subPath, url.search, req, res, rawBody);
    return true;
  }

  if (path === "/mcp") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "Method Not Allowed; use POST /mcp" }, { allow: "POST" });
      return true;
    }
    const body = await readJsonBody(req);
    const rpcResponse = await handleMcpJsonRpc(daemon, body);
    if (rpcResponse === null) {
      res.writeHead(202, buildSecurityHeaders(true));
      res.end();
      return true;
    }
    sendJson(res, 200, rpcResponse);
    return true;
  }

  if (method === "GET" && path === "/api/health") {
    const tlsFingerprintSha256 = daemon.getTlsFingerprintSha256();
    sendJson(res, 200, {
      ok: true,
      service: "vibemux-daemon",
      version: VIBEMUX_VERSION,
      pid: caller.kind === "device_grant" ? 0 : process.pid,
      uptimeMs: Date.now() - daemon.startedAt,
      tls: daemon.isTlsEnabled(),
      keepAwake: daemon.getKeepAwakeStatus(),
      ...(tlsFingerprintSha256 !== undefined ? { tlsFingerprintSha256 } : {}),
    });
    return true;
  }

  if (path === "/api/keep-awake") {
    if (method === "GET") {
      sendJson(res, 200, { ok: true, keepAwake: daemon.getKeepAwakeStatus() });
      return true;
    }
    if (method === "POST") {
      requireAdminCaller(caller, "Host admin is required to toggle keep-awake");
      const body = await readJsonBody(req);
      const enabled = asOptionalBoolean(body, "enabled");
      if (enabled === undefined) {
        throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "enabled boolean is required" });
      }
      sendJson(res, 200, { ok: true, keepAwake: daemon.setKeepAwakeEnabled(enabled) });
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed on /api/keep-awake" }, { allow: "GET, POST" });
    return true;
  }

  if (await routeRemoteScreenRequest(daemon, res, method, url)) {
    return true;
  }

  if (method === "GET" && path === "/api/snapshot") {
    const snapshot = await daemon.getSnapshot();
    sendJson(res, 200, caller.kind === "device_grant" ? redactSnapshotForScopedGrant(snapshot) : snapshot);
    return true;
  }

  if (await routePostureConfigAndAttachmentRequest(daemon, req, res, url)) {
    return true;
  }

  if (method === "GET" && path === "/api/events") {
    openEventsSse(daemon, req, res, sseTracker, caller);
    return true;
  }

  if (await routeCoordinatorRequest(daemon, req, res, method, path)) {
    return true;
  }

  if (method === "GET" && path === "/api/agents/status") {
    sendJson(res, 200, daemon.getAgentStatuses());
    return true;
  }

  if (method === "GET" && path === "/api/approvals") {
    const sessionId = url.searchParams.get("sessionId")?.trim() || undefined;
    sendJson(res, 200, daemon.listPendingApprovals(sessionId));
    return true;
  }

  if (await routeResumeAndRexRequest(daemon, req, res, method, path)) {
    return true;
  }

  if (method === "GET" && path === "/api/sessions/undo-close") {
    sendJson(res, 200, {
      ok: true,
      entries: daemon.listUndoCloseEntries(),
      defaultGraceSec: daemon.getDefaultUndoCloseGraceSec(),
    });
    return true;
  }

  if (method === "GET" && path === "/api/sessions") {
    const includePendingClose = url.searchParams.get("includePendingClose") === "true";
    const sessions = await daemon.listSessions(includePendingClose);
    sendJson(res, 200, {
      sessions: caller.kind === "device_grant" ? sessions.map(redactSessionForScopedGrant) : sessions,
      undoCloseBuffer: daemon.listUndoCloseEntries(),
      keepAwake: daemon.getKeepAwakeStatus(),
    });
    return true;
  }

  if (method === "GET" && path === "/api/search") {
    const q = url.searchParams.get("q") ?? "";
    const limitParam = Number(url.searchParams.get("limit") ?? "25");
    sendJson(res, 200, { results: await daemon.searchTranscripts(q, Number.isFinite(limitParam) ? limitParam : 25) });
    return true;
  }

  if (await routeVaultAndAntigravityRequest(daemon, req, res, url, previewSessions)) {
    return true;
  }

  if (await routeDiscoveredChatsRequest(daemon, req, res, url, method, path)) {
    return true;
  }

  if (method === "GET" && path === "/api/devices/ssh-hosts") {
    const hosts = await daemon.listSshHosts();
    sendJson(res, 200, { ok: true, hosts });
    return true;
  }

  if (method === "POST" && path === "/api/devices/ssh-session") {
    const body = await readJsonBody(req);
    const result = await daemon.openSshSession({
      host: asOptionalString(body, "host") ?? "",
      projectId: asOptionalString(body, "projectId"),
      command: asOptionalString(body, "command"),
    });
    sendJson(res, 201, result);
    return true;
  }

  if (method === "POST" && path === "/api/ask") {
    const body = await readJsonBody(req);
    const task = await daemon.dispatchBridgeTask({
      idempotencyKey: asOptionalString(body, "idempotencyKey"),
      sourceHarness: asOptionalString(body, "sourceHarness", "fromAgent") ?? "remote-mesh",
      targetNodeId: daemon.localNodeId,
      targetHarness: asOptionalString(body, "targetHarness", "harness", "toAgent") ?? "claude",
      prompt: asOptionalString(body, "prompt") ?? "",
      requiresApproval: false,
      actor: "ActorHuman",
    });
    sendJson(res, 200, { ok: true, task, response: task.response });
    return true;
  }

  if (await routeProjectRequest(daemon, req, res, method, path, caller)) {
    return true;
  }

  if (method === "POST" && path === "/api/sessions") {
    const body = await readJsonBody(req);
    const session = await daemon.spawnSession({
      id: asOptionalString(body, "id", "sessionId"),
      projectId: asOptionalString(body, "projectId") ?? "",
      parentId: asOptionalString(body, "parentId"),
      harness: asOptionalString(body, "harness"),
      modelConnectionId: readModelConnectionId(body),
      permissionMode: asOptionalString(body, "permissionMode"),
      accountId: asOptionalString(body, "accountId"),
      worktreePath: asOptionalString(body, "worktreePath"),
      branch: asOptionalString(body, "branch"),
      cols: asOptionalNumber(body, "cols"),
      rows: asOptionalNumber(body, "rows"),
      command: asOptionalString(body, "command"),
      args: asOptionalStringArray(body, "args"),
      dockerImage: asOptionalString(body, "dockerImage"),
      usePty: asOptionalBoolean(body, "usePty"),
      runnerMode: asOptionalString(body, "runnerMode"),
      interactionMode: asOptionalString(body, "interactionMode"),
      modelId: asOptionalString(body, "modelId"),
      reasoningEffort: asOptionalString(body, "reasoningEffort"),
      alwaysResume: asOptionalBoolean(body, "alwaysResume"),
      notifyOnCompletion: asOptionalBoolean(body, "notifyOnCompletion"),
    });
    sendJson(res, 201, { session });
    return true;
  }

  if (path.startsWith("/api/sessions/")) {
    if (await routeSessionOpsRequest(daemon, req, res, url, method, path, caller)) {
      return true;
    }

    if (await routeSessionOrchAndCheckpointRequest(daemon, req, res, url, path)) {
      return true;
    }

    if (await routeSessionStructuredRequest(daemon, req, res, url, path, caller)) {
      return true;
    }

    if (await routeSessionGitRequest(daemon, req, res, path, caller)) {
      return true;
    }

    if (await routeSessionControlRequest(daemon, req, res, path)) {
      return true;
    }

    const sessionMatch = SESSION_ACTION_PATH_RE.exec(path);
    if (sessionMatch) {
      return routeSessionAction(
        daemon,
        req,
        res,
        url,
        safeDecodeParam(sessionMatch[1] ?? ""),
        sessionMatch[2] ?? "",
        sseTracker,
        caller,
      );
    }
  }

  if (await routeVoiceRequest(daemon, req, res, url, blueboxUrl)) {
    return true;
  }

  if (await routeAccountAuthRequest(daemon, req, res, method, path, caller, authToken, loopbackOnly)) {
    return true;
  }

  return routeControlSubsystems(daemon, req, res, url, method, path);
}

async function routeDiscoveredChatsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  path: string,
): Promise<boolean> {
  if (method === "GET" && path === "/api/chats/discovered") {
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    const rawSource = url.searchParams.get("source") ?? undefined;
    const discovered = await daemon.discoverLocalChats({
      ...(parsedLimit !== undefined && Number.isFinite(parsedLimit) ? { limit: parsedLimit } : {}),
      ...(rawSource !== undefined ? { source: rawSource } : {}),
    });
    sendJson(res, 200, { ok: true, ...discovered });
    return true;
  }

  if (!path.startsWith("/api/chats/discovered/")) {
    return false;
  }

  const discoveredResumeMatch = DISCOVERED_RESUME_PATH_RE.exec(path);
  if (method === "POST" && discoveredResumeMatch) {
    const source = safeDecodeParam(discoveredResumeMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredResumeMatch[2] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.resumeDiscoveredChat(source, chatId, {
      cwd: asOptionalString(body, "cwd"),
      permissionMode: asOptionalString(body, "permissionMode"),
    });
    sendJson(res, 201, result);
    return true;
  }

  const discoveredHandoffMatch = DISCOVERED_HANDOFF_PATH_RE.exec(path);
  if (method === "POST" && discoveredHandoffMatch) {
    const source = safeDecodeParam(discoveredHandoffMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredHandoffMatch[2] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.handoffDiscoveredChat(source, chatId, asOptionalString(body, "prompt"));
    sendJson(res, 200, result);
    return true;
  }

  const discoveredDetailMatch = DISCOVERED_DETAIL_PATH_RE.exec(path);
  if (method === "GET" && discoveredDetailMatch) {
    const source = safeDecodeParam(discoveredDetailMatch[1] ?? "");
    const chatId = safeDecodeParam(discoveredDetailMatch[2] ?? "");
    const rawMax = url.searchParams.get("maxMessages");
    const parsedMax = rawMax !== null && rawMax.trim().length > 0 ? Number(rawMax) : undefined;
    const chat = await daemon.readDiscoveredChat(
      source,
      chatId,
      parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined,
    );
    sendJson(res, 200, { ok: true, chat });
    return true;
  }

  return false;
}

async function routeSessionOpsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  path: string,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const sessionItemMatch = SESSION_ITEM_PATH_RE.exec(path);
  if (method === "DELETE" && sessionItemMatch) {
    const sessionId = safeDecodeParam(sessionItemMatch[1] ?? "");
    const body = await readJsonBody(req);
    const queryGrace = url.searchParams.get("graceSec");
    const parsedQueryGrace = queryGrace !== null && queryGrace.trim().length > 0 ? Number(queryGrace) : undefined;
    const bodyGrace = asOptionalNumber(body, "graceSec");
    const graceSec =
      parsedQueryGrace !== undefined && Number.isFinite(parsedQueryGrace)
        ? parsedQueryGrace
        : bodyGrace;
    const immediate =
      url.searchParams.get("immediate") === "true" || asOptionalBoolean(body, "immediate") === true;
    sendJson(
      res,
      200,
      await daemon.softCloseSession(sessionId, {
        ...(graceSec !== undefined ? { graceSec } : {}),
        ...(immediate ? { immediate: true } : {}),
      }),
    );
    return true;
  }

  const undoCloseMatch = SESSION_UNDO_CLOSE_PATH_RE.exec(path);
  if (method === "POST" && undoCloseMatch) {
    const sessionId = safeDecodeParam(undoCloseMatch[1] ?? "");
    await readJsonBody(req);
    const result = await daemon.undoCloseSession(sessionId);
    sendJson(res, 200, {
      ...result,
      session: caller.kind === "device_grant" ? redactSessionForScopedGrant(result.session) : result.session,
    });
    return true;
  }

  const devServersMatch = SESSION_DEV_SERVERS_PATH_RE.exec(path);
  if (method === "GET" && devServersMatch) {
    const sessionId = safeDecodeParam(devServersMatch[1] ?? "");
    sendJson(res, 200, await daemon.getSessionDevServers(sessionId));
    return true;
  }

  const alwaysResumeMatch = SESSION_ALWAYS_RESUME_PATH_RE.exec(path);
  if (method === "POST" && alwaysResumeMatch) {
    const sessionId = safeDecodeParam(alwaysResumeMatch[1] ?? "");
    const body = await readJsonBody(req);
    const enabled = asOptionalBoolean(body, "enabled");
    if (enabled === undefined) {
      throw new DaemonError({ status: 400, code: "INVALID_REQUEST", message: "enabled boolean is required" });
    }
    const maxAttempts = asOptionalNumber(body, "maxAttempts");
    const result = await daemon.setSessionAlwaysResume(sessionId, enabled, maxAttempts);
    sendJson(res, 200, {
      ...result,
      session: caller.kind === "device_grant" ? redactSessionForScopedGrant(result.session) : result.session,
    });
    return true;
  }

  const queueDeleteMatch = SESSION_QUEUE_DELETE_PATH_RE.exec(path);
  if (method === "DELETE" && queueDeleteMatch) {
    const sessionId = safeDecodeParam(queueDeleteMatch[1] ?? "");
    const queueId = safeDecodeParam(queueDeleteMatch[2] ?? "");
    sendJson(res, 200, await daemon.cancelQueuedPrompt(sessionId, queueId));
    return true;
  }

  const queueSteerMatch = SESSION_QUEUE_STEER_PATH_RE.exec(path);
  if (method === "POST" && queueSteerMatch) {
    const sessionId = safeDecodeParam(queueSteerMatch[1] ?? "");
    const queueId = safeDecodeParam(queueSteerMatch[2] ?? "");
    await readJsonBody(req);
    sendJson(res, 200, await daemon.steerQueuedPrompt(sessionId, queueId));
    return true;
  }

  return false;
}

async function routeResumeAndRexRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
): Promise<boolean> {
  const sessionResumeMatch = SESSION_RESUME_PATH_RE.exec(path);
  if (sessionResumeMatch) {
    const sessionId = safeDecodeParam(sessionResumeMatch[1] ?? "");
    if (method === "GET") {
      sendJson(res, 200, await daemon.getSessionResumeStatus(sessionId));
      return true;
    }
    if (method === "DELETE") {
      sendJson(res, 200, await daemon.clearSessionResume(sessionId));
      return true;
    }
  }

  const sessionResumeExecuteMatch = SESSION_RESUME_EXECUTE_PATH_RE.exec(path);
  if (method === "POST" && sessionResumeExecuteMatch) {
    const sessionId = safeDecodeParam(sessionResumeExecuteMatch[1] ?? "");
    await readJsonBody(req);
    sendJson(res, 200, await daemon.executeSessionResume(sessionId));
    return true;
  }

  if (path === "/api/resume/trust-rules") {
    if (method === "GET") {
      sendJson(res, 200, daemon.getResumeTrustRules());
      return true;
    }
    if (method === "PATCH") {
      const body = await readJsonBody(req);
      const trustMode = asOptionalString(body, "trustMode") as ResumeTrustMode | undefined;
      const trustedDirs = asOptionalStringArray(body, "trustedDirs");
      const allowElevatedOptIn = asOptionalBoolean(body, "allowElevatedOptIn");
      const defaultsEnabled = asOptionalBoolean(body, "defaultsEnabled");
      const rawRules =
        typeof body.rules === "object" && body.rules !== null && !Array.isArray(body.rules)
          ? (body.rules as Readonly<Record<string, ResumeProgramRule | null>>)
          : undefined;
      const patch: ResumeTrustPolicyPatch = {
        ...(trustMode !== undefined ? { trustMode } : {}),
        ...(trustedDirs !== undefined ? { trustedDirs } : {}),
        ...(allowElevatedOptIn !== undefined ? { allowElevatedOptIn } : {}),
        ...(defaultsEnabled !== undefined ? { defaultsEnabled } : {}),
        ...(rawRules !== undefined ? { rules: rawRules } : {}),
      };
      sendJson(res, 200, await daemon.updateResumeTrustRules(patch));
      return true;
    }
  }

  if (method === "GET" && path === "/api/rex/status") {
    sendJson(res, 200, await daemon.getRexStatus());
    return true;
  }

  if (method === "GET" && path === "/api/rex/sessions") {
    sendJson(res, 200, await daemon.listRexSessions());
    return true;
  }

  const rexSessionMatch = REX_SESSION_DETAIL_PATH_RE.exec(path);
  if (method === "GET" && rexSessionMatch) {
    const sessionId = safeDecodeParam(rexSessionMatch[1] ?? "");
    sendJson(res, 200, await daemon.inspectRexSession(sessionId));
    return true;
  }

  const rexBlockMatch = REX_BLOCK_ACTION_PATH_RE.exec(path);
  if (method === "POST" && rexBlockMatch) {
    const blockId = safeDecodeParam(rexBlockMatch[1] ?? "");
    const action = rexBlockMatch[2] ?? "";
    const body = await readJsonBody(req);
    if (action === "capture") {
      const lines = asOptionalNumber(body, "lines");
      sendJson(res, 200, await daemon.captureRexBlock(blockId, lines));
      return true;
    }
    if (action === "send") {
      const text = typeof body.text === "string" ? body.text : "";
      const submit = asOptionalBoolean(body, "submit") ?? true;
      sendJson(res, 200, await daemon.sendToRexBlock(blockId, text, submit));
      return true;
    }
  }

  if (method === "GET" && path === "/api/herdr/status") {
    sendJson(res, 200, await daemon.getHerdrStatus());
    return true;
  }

  if (method === "GET" && path === "/api/herdr/sessions") {
    sendJson(res, 200, await daemon.listHerdrSessions());
    return true;
  }

  const herdrPaneMatch = HERDR_PANE_ACTION_PATH_RE.exec(path);
  if (method === "POST" && herdrPaneMatch) {
    const paneId = safeDecodeParam(herdrPaneMatch[1] ?? "");
    const action = herdrPaneMatch[2] ?? "";
    const body = await readJsonBody(req);
    if (action === "capture") {
      const lines = asOptionalNumber(body, "lines");
      sendJson(res, 200, await daemon.captureHerdrPane(paneId, lines));
      return true;
    }
    if (action === "send") {
      const text = typeof body.text === "string" ? body.text : "";
      const submit = asOptionalBoolean(body, "submit");
      const force = asOptionalBoolean(body, "force");
      sendJson(
        res,
        200,
        await daemon.sendToHerdrPane(paneId, text, {
          ...(submit !== undefined ? { submit } : {}),
          ...(force !== undefined ? { force } : {}),
        }),
      );
      return true;
    }
  }

  return false;
}

async function routeSessionOrchAndCheckpointRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  path: string,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const orchMatch = SESSION_ORCH_ACTION_PATH_RE.exec(path);
  if (orchMatch) {
    const sessionId = safeDecodeParam(orchMatch[1] ?? "");
    const orchAction = orchMatch[2] ?? "";
    if (method === "POST" && orchAction === "wait") {
      const body = await readJsonBody(req);
      const afterTurn = asOptionalNumber(body, "afterTurn");
      const output = asOptionalString(body, "output");
      const children = asOptionalBoolean(body, "children");
      const timeoutMs = asOptionalNumber(body, "timeoutMs");
      const waiterSessionId = asOptionalString(body, "waiterSessionId");
      const ac = new AbortController();
      req.once("close", () => {
        if (!res.writableEnded) ac.abort();
      });
      const result = await daemon.waitSession(sessionId, {
        ...(afterTurn !== undefined ? { afterTurn } : {}),
        ...(output !== undefined ? { output } : {}),
        ...(children !== undefined ? { children } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(waiterSessionId !== undefined ? { waiterSessionId } : {}),
        signal: ac.signal,
      });
      sendJson(res, 200, result);
      return true;
    }
    if (method === "POST" && orchAction === "put") {
      const body = await readJsonBody(req);
      const text = typeof body.text === "string" ? body.text : typeof body.prompt === "string" ? body.prompt : "";
      const submit = asOptionalBoolean(body, "submit");
      const paste = asOptionalBoolean(body, "paste");
      const from = body.from === null ? null : asOptionalString(body, "from");
      const result = await daemon.putSession(sessionId, {
        text,
        ...(submit !== undefined ? { submit } : {}),
        ...(paste !== undefined ? { paste } : {}),
        ...(from !== undefined ? { from } : {}),
      });
      sendJson(res, 200, result);
      return true;
    }
    if ((method === "POST" || method === "GET") && orchAction === "peek") {
      const body = method === "POST" ? await readJsonBody(req) : {};
      const queryMax = url.searchParams.get("maxChars");
      const maxChars =
        asOptionalNumber(body, "maxChars") ??
        (queryMax !== null && queryMax.trim().length > 0 && Number.isFinite(Number(queryMax))
          ? Number(queryMax)
          : undefined);
      sendJson(res, 200, await daemon.peekSession(sessionId, maxChars));
      return true;
    }
  }

  const checkpointRestoreMatch = SESSION_CHECKPOINT_RESTORE_PATH_RE.exec(path);
  if (method === "POST" && checkpointRestoreMatch) {
    const sessionId = safeDecodeParam(checkpointRestoreMatch[1] ?? "");
    const checkpointId = safeDecodeParam(checkpointRestoreMatch[2] ?? "");
    const body = await readJsonBody(req);
    const force = asOptionalBoolean(body, "force");
    const rollbackConversation = asOptionalBoolean(body, "rollbackConversation");
    const result = await daemon.restoreSessionCheckpoint(sessionId, checkpointId, {
      ...(force !== undefined ? { force } : {}),
      ...(rollbackConversation !== undefined ? { rollbackConversation } : {}),
    });
    sendJson(res, 200, result);
    return true;
  }

  return false;
}

async function routeSessionStructuredRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  path: string,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const turnsMatch = SESSION_TURNS_PATH_RE.exec(path);
  if (method === "GET" && turnsMatch) {
    const sessionId = safeDecodeParam(turnsMatch[1] ?? "");
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit !== null && rawLimit.trim().length > 0 ? Number(rawLimit) : undefined;
    sendJson(res, 200, await daemon.getSessionTurns(sessionId, limit !== undefined && Number.isFinite(limit) ? limit : undefined));
    return true;
  }
  const approvalRespondMatch = SESSION_APPROVAL_RESPOND_PATH_RE.exec(path);
  if (method === "POST" && approvalRespondMatch) {
    const sessionId = safeDecodeParam(approvalRespondMatch[1] ?? "");
    const body = await readJsonBody(req);
    const approvalId = asOptionalString(body, "approvalId", "requestId");
    const feedback = asOptionalString(body, "feedback", "answer");
    const answers =
      typeof body.answers === "object" && body.answers !== null && !Array.isArray(body.answers)
        ? (body.answers as Record<string, string>)
        : undefined;
    sendJson(
      res,
      200,
      await daemon.respondSessionApproval(sessionId, {
        ...(approvalId !== undefined ? { approvalId } : {}),
        decision: body.decision as "approve" | "deny" | "answer",
        ...(feedback !== undefined ? { feedback } : {}),
        ...(answers !== undefined ? { answers } : {}),
      }),
    );
    return true;
  }
  const approvalMatch = SESSION_APPROVAL_PATH_RE.exec(path);
  if (method === "POST" && approvalMatch) {
    const sessionId = safeDecodeParam(approvalMatch[1] ?? "");
    const requestId = safeDecodeParam(approvalMatch[2] ?? "");
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.resolveSessionApproval(sessionId, requestId, {
        decision: body.decision,
        feedback: body.feedback,
        answers: body.answers,
      }),
    );
    return true;
  }
  const planMatch = SESSION_PLAN_IMPLEMENT_PATH_RE.exec(path);
  if (method === "POST" && planMatch) {
    const sessionId = safeDecodeParam(planMatch[1] ?? "");
    const planId = safeDecodeParam(planMatch[2] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.implementSessionPlan(sessionId, planId, { target: body.target });
    sendJson(res, 200, {
      ...result,
      session: caller.kind === "device_grant" ? redactSessionForScopedGrant(result.session) : result.session,
    });
    return true;
  }
  const actionMatch = SESSION_STRUCTURED_ACTION_PATH_RE.exec(path);
  if (!actionMatch) return false;
  const sessionId = safeDecodeParam(actionMatch[1] ?? "");
  const action = actionMatch[2] ?? "";
  if (method === "POST" && action === "interrupt") {
    await readJsonBody(req);
    sendJson(res, 200, await daemon.interruptSession(sessionId));
    return true;
  }
  if (method === "PATCH" && action === "settings") {
    const body = await readJsonBody(req);
    const result = await daemon.updateSessionSettings(sessionId, {
      ...(Object.hasOwn(body, "runnerMode") ? { runnerMode: body.runnerMode } : {}),
      ...(Object.hasOwn(body, "interactionMode") ? { interactionMode: body.interactionMode } : {}),
      ...(Object.hasOwn(body, "permissionMode") ? { permissionMode: body.permissionMode } : {}),
      ...(Object.hasOwn(body, "modelId") ? { modelId: body.modelId } : {}),
      ...(Object.hasOwn(body, "reasoningEffort") ? { reasoningEffort: body.reasoningEffort } : {}),
      ...(Object.hasOwn(body, "alwaysResume") ? { alwaysResume: body.alwaysResume } : {}),
      ...(Object.hasOwn(body, "notifyOnCompletion") ? { notifyOnCompletion: body.notifyOnCompletion } : {}),
      ...(Object.hasOwn(body, "cacheTtlMs") ? { cacheTtlMs: body.cacheTtlMs } : {}),
    });
    sendJson(res, 200, {
      ...result,
      session: caller.kind === "device_grant" ? redactSessionForScopedGrant(result.session) : result.session,
    });
    return true;
  }
  if (method === "POST" && action === "switch-provider") {
    const body = await readJsonBody(req);
    const result = await daemon.switchSessionProvider(sessionId, {
      harness: body.harness,
      ...(Object.hasOwn(body, "modelId") ? { modelId: body.modelId } : {}),
      ...(Object.hasOwn(body, "reasoningEffort") ? { reasoningEffort: body.reasoningEffort } : {}),
      ...(Object.hasOwn(body, "accountId") ? { accountId: body.accountId } : {}),
    });
    sendJson(res, 200, {
      ...result,
      session: caller.kind === "device_grant" ? redactSessionForScopedGrant(result.session) : result.session,
    });
    return true;
  }
  return false;
}

async function routeSessionGitRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const match = SESSION_GIT_PATH_RE.exec(path);
  if (!match) return false;
  const method = req.method ?? "GET";
  const sessionId = safeDecodeParam(match[1] ?? "");
  const action = match[2] ?? "";
  if (method === "GET" && action === "status") {
    sendJson(res, 200, await daemon.getSessionGitStatus(sessionId));
    return true;
  }
  if (method === "POST" && action === "generate-message") {
    const body = await readJsonBody(req);
    sendJson(res, 200, await daemon.generateSessionGitMessage(sessionId, { kind: body.kind }));
    return true;
  }
  if (method === "POST" && action === "ship") {
    requireAdminCaller(caller, "Host admin is required to run git ship actions");
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.runSessionGitShip(sessionId, {
        action: body.action,
        expectedBranch: asOptionalString(body, "expectedBranch"),
        remote: asOptionalString(body, "remote"),
        createFeatureBranch: asOptionalString(body, "createFeatureBranch"),
        commitMessage: asOptionalString(body, "commitMessage"),
        prTitle: asOptionalString(body, "prTitle"),
        prBody: asOptionalString(body, "prBody"),
        prDraft: asOptionalBoolean(body, "prDraft"),
        prBaseBranch: asOptionalString(body, "prBaseBranch"),
        stageAll: asOptionalBoolean(body, "stageAll"),
      }),
    );
    return true;
  }
  return false;
}

async function routeSessionAction(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sessionId: string,
  action: string,
  sseTracker: SseTracker,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const method = req.method ?? "GET";
  if (method === "GET" && action === "capture") {
    const maxChars = Number(url.searchParams.get("maxChars") ?? "65536");
    sendJson(res, 200, await daemon.captureSession(sessionId, Number.isFinite(maxChars) ? maxChars : 65536));
    return true;
  }
  if (method === "GET" && action === "stream") {
    const captured = await daemon.captureSession(sessionId, 16384);
    const streamClientId = url.searchParams.get("clientId")?.trim() || undefined;
    const grantId = caller.kind === "device_grant" ? caller.grantId : null;
    openSse(
      req,
      res,
      sseTracker,
      (writeEvent) => {
        writeEvent("chunk", {
          seq: 0,
          text: captured.text,
          oscState: captured.oscState,
          status: captured.status,
          oscMessage: captured.oscMessage,
        });
        const unsubClient = daemon.registerSessionStreamClient(sessionId, streamClientId);
        const unsubStream = daemon.subscribeSessionStream(sessionId, (event) => writeEvent("chunk", event));
        const unsubStructured = daemon.subscribeStructuredEvents(sessionId, (event) => writeEvent(event.type, event));
        const unsubControl = daemon.subscribeControlUpdates((event) => {
          if (event.sessionId === sessionId) {
            writeEvent("control.update", event);
          }
        });
        return () => {
          unsubControl();
          unsubStructured();
          unsubStream();
          unsubClient();
        };
      },
      grantId,
    );
    return true;
  }
  if (method === "GET" && action === "checkpoints") {
    sendJson(res, 200, { sessionId, checkpoints: await daemon.listSessionCheckpoints(sessionId) });
    return true;
  }
  if (method === "GET" && action === "diff") {
    const rawFrom = url.searchParams.get("from");
    const rawTo = url.searchParams.get("to");
    const rawScope = url.searchParams.get("scope") ?? undefined;
    const fromTurn = rawFrom !== null && rawFrom.trim().length > 0 ? Number(rawFrom) : undefined;
    const toTurn = rawTo !== null && rawTo.trim().length > 0 ? Number(rawTo) : undefined;
    sendJson(
      res,
      200,
      await daemon.getSessionDiff(
        sessionId,
        fromTurn !== undefined && Number.isFinite(fromTurn) ? fromTurn : undefined,
        toTurn !== undefined && Number.isFinite(toTurn) ? toTurn : undefined,
        rawScope,
      ),
    );
    return true;
  }
  if (method === "POST" && action === "rollback") {
    const body = await readJsonBody(req);
    const turn = asOptionalNumber(body, "turn");
    if (turn === undefined) {
      throw new DaemonError({ status: 400, code: "INVALID_TURN", message: "Checkpoint turn number is required" });
    }
    const rollbackConversation = asOptionalBoolean(body, "rollbackConversation");
    sendJson(
      res,
      200,
      await daemon.rollbackSession(
        sessionId,
        turn,
        rollbackConversation !== undefined ? { rollbackConversation } : undefined,
      ),
    );
    return true;
  }
  if (method === "POST" && action === "send") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const result = await daemon.sendToSession(sessionId, {
      text: typeof body.text === "string" ? body.text : "",
      submit: asOptionalBoolean(body, "submit") ?? true,
      paste: asOptionalBoolean(body, "paste"),
      fromAgent: asOptionalString(body, "fromAgent"),
      mode: asOptionalString(body, "mode"),
      ...(controlFence !== undefined ? { controlFence } : {}),
    });
    sendJson(res, 200, result);
    return true;
  }
  if (method === "POST" && action === "send-key") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const key = asOptionalString(body, "key") ?? "";
    sendJson(res, 200, await daemon.sendKeyToSession(sessionId, key, controlFence));
    return true;
  }
  if (method === "POST" && action === "resize") {
    const body = await readJsonBody(req);
    const controlFence = parseControlFenceFromBody(body);
    const resized = await daemon.resizeSession(
      sessionId,
      asOptionalNumber(body, "cols") ?? 120,
      asOptionalNumber(body, "rows") ?? 30,
      controlFence,
    );
    sendJson(res, 200, resized);
    return true;
  }
  if (method === "POST" && action === "archive") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.archiveSession(sessionId) });
    return true;
  }
  if (method === "POST" && action === "reopen") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.reopenSession(sessionId) });
    return true;
  }
  if (method === "GET" && action === "preview-urls") {
    sendJson(res, 200, await daemon.getSessionPreviewUrls(sessionId));
    return true;
  }
  if (method === "POST" && action === "stop") {
    await readJsonBody(req);
    sendJson(res, 200, { session: await daemon.stopSession(sessionId) });
    return true;
  }
  return false;
}

function enforceAccountReauthAdminAccess(
  req: IncomingMessage,
  res: ServerResponse,
  authToken: string,
  loopbackOnly: boolean,
): boolean {
  if (loopbackOnly) {
    if (req.headers.authorization && !verifyAdminBearerToken(req, authToken)) {
      sendJson(res, 403, {
        error: "Admin VIBEMUX_TOKEN required to manage account re-auth",
        code: "ADMIN_TOKEN_REQUIRED",
      });
      return false;
    }
    return true;
  }
  if (!verifyAdminBearerToken(req, authToken)) {
    sendJson(res, 403, {
      error: "Admin VIBEMUX_TOKEN required to manage account re-auth on non-loopback listener",
      code: "ADMIN_TOKEN_REQUIRED",
    });
    return false;
  }
  return true;
}

async function routeAccountAuthRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
  caller: ApiCallerIdentity,
  authToken: string,
  loopbackOnly: boolean,
): Promise<boolean> {
  if (!path.startsWith("/api/accounts/")) return false;
  const isScopedGrant = caller.kind === "device_grant";
  if (method === "GET" && path === "/api/accounts/auth-profiles") {
    const profiles = await daemon.listAccountAuthProfiles();
    sendJson(res, 200, {
      ok: true,
      profiles: isScopedGrant ? profiles.map(redactAccountAuthProfileForScopedGrant) : profiles,
    });
    return true;
  }
  const authStatusMatch = ACCOUNT_AUTH_STATUS_PATH_RE.exec(path);
  if (method === "GET" && authStatusMatch) {
    const accountId = safeDecodeParam(authStatusMatch[1] ?? "");
    const profile = await daemon.getAccountAuthStatus(accountId);
    sendJson(res, 200, {
      ok: true,
      profile: isScopedGrant ? redactAccountAuthProfileForScopedGrant(profile) : profile,
    });
    return true;
  }
  const reauthMatch = ACCOUNT_REAUTH_PATH_RE.exec(path);
  if (!reauthMatch) return false;
  const accountId = safeDecodeParam(reauthMatch[1] ?? "");
  const action = reauthMatch[2] ?? "";
  if (method === "GET" && action === "status") {
    const result = await daemon.getAccountReauthStatus(accountId);
    sendJson(res, 200, {
      ok: true,
      run: isScopedGrant && result.run ? redactAccountReauthRunForScopedGrant(result.run) : result.run,
      profile: isScopedGrant ? redactAccountAuthProfileForScopedGrant(result.profile) : result.profile,
    });
    return true;
  }
  if (method === "POST" && action === "start") {
    if (!enforceAccountReauthAdminAccess(req, res, authToken, loopbackOnly)) return true;
    const body = await readJsonBody(req);
    const result = await daemon.startAccountReauth(accountId, body.method);
    sendJson(res, 201, { ok: true, run: result.run, profile: result.profile });
    return true;
  }
  if (method === "POST" && action === "cancel") {
    if (!enforceAccountReauthAdminAccess(req, res, authToken, loopbackOnly)) return true;
    await readJsonBody(req);
    const result = await daemon.cancelAccountReauth(accountId);
    sendJson(res, 200, { ok: true, run: result.run, profile: result.profile });
    return true;
  }
  if (method === "POST" && action === "verify") {
    if (!enforceAccountReauthAdminAccess(req, res, authToken, loopbackOnly)) return true;
    await readJsonBody(req);
    const result = await daemon.verifyAccountAuth(accountId);
    sendJson(res, 200, { ok: true, profile: result.profile });
    return true;
  }
  return false;
}

async function routeProjectScriptsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const scriptsMatch = PROJECT_SCRIPTS_PATH_RE.exec(path);
  if (scriptsMatch) {
    const projectId = safeDecodeParam(scriptsMatch[1] ?? "");
    if (method === "GET") {
      sendJson(res, 200, await daemon.getProjectScripts(projectId));
      return true;
    }
    if (method === "PUT") {
      requireAdminCaller(caller, "Host admin is required to save project scripts");
      const body = await readJsonBody(req);
      sendJson(res, 200, await daemon.saveProjectScripts(projectId, body.scripts));
      return true;
    }
  }
  const runMatch = PROJECT_SCRIPT_RUN_PATH_RE.exec(path);
  if (method === "POST" && runMatch) {
    requireAdminCaller(caller, "Host admin is required to run project scripts");
    const projectId = safeDecodeParam(runMatch[1] ?? "");
    const scriptId = safeDecodeParam(runMatch[2] ?? "");
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      await daemon.runProjectScript(projectId, scriptId, {
        sessionId: asOptionalString(body, "sessionId"),
      }),
    );
    return true;
  }
  return false;
}

async function routeProjectRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  path: string,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  if (method === "POST" && path === "/api/projects") {
    const body = await readJsonBody(req);
    const hasPinned = Object.hasOwn(body, "pinnedAccountId");
    let pinnedAccountId: string | null | undefined;
    if (hasPinned) {
      if (body.pinnedAccountId === null) {
        pinnedAccountId = null;
      } else if (typeof body.pinnedAccountId === "string") {
        pinnedAccountId = body.pinnedAccountId;
      } else {
        throw new DaemonError({
          status: 400,
          code: "INVALID_ACCOUNT",
          message: "pinnedAccountId must be a string or null",
        });
      }
    }
    const result = await daemon.registerProject({
      id: asOptionalString(body, "id", "projectId"),
      name: asOptionalString(body, "name", "projectId") ?? "",
      rootPath: asOptionalString(body, "rootPath", "repoPath") ?? "",
      harness: asOptionalString(body, "harness"),
      modelConnectionId: readModelConnectionId(body),
      defaultBranch: asOptionalString(body, "defaultBranch"),
      autoMerge: asOptionalBoolean(body, "autoMerge"),
      ...(hasPinned ? { pinnedAccountId } : {}),
    });
    sendJson(res, 201, result);
    return true;
  }

  const projectDeleteMatch = PROJECT_ITEM_PATH_RE.exec(path);
  if (method === "DELETE" && projectDeleteMatch) {
    requireAdminCaller(caller, "Host admin required to delete projects");
    const projectId = safeDecodeParam(projectDeleteMatch[1] ?? "");
    const result = await daemon.deleteProject(projectId);
    sendJson(res, 200, result);
    return true;
  }

  const projectAccountMatch = PROJECT_ACCOUNT_PATH_RE.exec(path);
  if (method === "PATCH" && projectAccountMatch) {
    const projectId = safeDecodeParam(projectAccountMatch[1] ?? "");
    const body = await readJsonBody(req);
    if (body.accountId !== null && typeof body.accountId !== "string") {
      throw new DaemonError({
        status: 400,
        code: "INVALID_ACCOUNT",
        message: "accountId must be a string or null",
      });
    }
    const result = await daemon.setProjectPinnedAccount(projectId, body.accountId);
    sendJson(res, 200, result);
    return true;
  }

  const projectDiffFilesMatch = PROJECT_DIFF_FILES_PATH_RE.exec(path);
  if (method === "GET" && projectDiffFilesMatch) {
    const projectId = safeDecodeParam(projectDiffFilesMatch[1] ?? "");
    sendJson(res, 200, await daemon.getProjectDiffFiles(projectId));
    return true;
  }

  const projectDiffActionMatch = PROJECT_DIFF_FILE_ACTION_PATH_RE.exec(path);
  if (method === "POST" && projectDiffActionMatch) {
    const projectId = safeDecodeParam(projectDiffActionMatch[1] ?? "");
    const body = await readJsonBody(req);
    const filePath = asOptionalString(body, "path") ?? "";
    const action = asOptionalString(body, "action") ?? "";
    if (action !== "stage" && action !== "unstage" && action !== "revert") {
      throw new DaemonError({
        status: 400,
        code: "INVALID_DIFF_ACTION",
        message: `Unsupported diff file action ${JSON.stringify(action)}; expected stage, unstage, or revert`,
      });
    }
    sendJson(res, 200, await daemon.runProjectDiffFileAction(projectId, { path: filePath, action }));
    return true;
  }

  return routeProjectScriptsRequest(daemon, req, res, method, path, caller);
}

async function routeControlSubsystems(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  method: string,
  path: string,
): Promise<boolean> {
  if (method === "POST" && path === "/api/accounts") {
    const body = await readJsonBody(req);
    const account = await daemon.registerAccount({
      id: asOptionalString(body, "id", "accountId") ?? "",
      provider: asOptionalString(body, "provider") ?? "claude",
      label: asOptionalString(body, "label"),
      profileDir: asOptionalString(body, "profileDir"),
      cap5h: asOptionalNumber(body, "cap5h", "fiveHourLimit"),
      capWeekly: asOptionalNumber(body, "capWeekly", "weeklyLimit"),
    });
    sendJson(res, 201, { account });
    return true;
  }

  if (method === "POST" && path === "/api/accounts/policy") {
    const body = await readJsonBody(req);
    const result = await daemon.setQuotaPolicy(asOptionalBoolean(body, "allowCrossProviderFailover") ?? false);
    sendJson(res, 200, result);
    return true;
  }

  const accountMatch = ACCOUNT_QUOTA_ACTION_PATH_RE.exec(path);
  if (method === "POST" && accountMatch) {
    const accountId = safeDecodeParam(accountMatch[1] ?? "");
    const action = accountMatch[2] ?? "";
    const body = await readJsonBody(req);
    const rawWindow = asOptionalString(body, "window");
    const window = rawWindow !== undefined ? parseRateLimitWindow(rawWindow) : "5h";
    if (window === undefined) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_WINDOW",
        message: `Unsupported quota window ${JSON.stringify(rawWindow)}; expected 5h, weekly, or unknown`,
      });
    }
    if (action === "rate-limit") {
      const result = await daemon.markAccountRateLimited(
        accountId,
        asOptionalNumber(body, "cooldownSeconds") ?? 60,
        window,
      );
      sendJson(res, 200, result);
      return true;
    }
    const result = await daemon.recordAccountUsage(accountId, asOptionalNumber(body, "tokens") ?? 1, window);
    sendJson(res, 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/worktrees") {
    const body = await readJsonBody(req);
    const worktree = await daemon.createManagedWorktree({
      projectId: asOptionalString(body, "projectId") ?? "",
      branch: asOptionalString(body, "branch") ?? "",
      baseBranch: asOptionalString(body, "baseBranch"),
    });
    sendJson(res, 201, { worktree });
    return true;
  }

  if (method === "POST" && path === "/api/worktrees/scan") {
    const body = await readJsonBody(req);
    const worktrees = await daemon.scanWorktrees(asOptionalStringArray(body, "roots") ?? []);
    sendJson(res, 200, { worktrees });
    return true;
  }

  const wtMatch = WORKTREE_ACTION_PATH_RE.exec(path);
  if (method === "POST" && wtMatch) {
    const worktreeId = safeDecodeParam(wtMatch[1] ?? "");
    const action = wtMatch[2] ?? "";
    const body = await readJsonBody(req);
    if (action === "verify") {
      if (body.command !== undefined) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_VERIFY_TARGET",
          message: "Custom shell commands are disabled over HTTP; pass preset target: quick, check, ios, android, or browser",
        });
      }
      sendJson(res, 200, await daemon.verifyWorktree(worktreeId, asOptionalString(body, "target")));
      return true;
    }
    if (action === "merge") {
      sendJson(res, 200, await daemon.mergeWorktree(worktreeId));
      return true;
    }
    if (action === "backup") {
      sendJson(res, 200, await daemon.backupWorktree(worktreeId, asOptionalString(body, "pushRemote")));
      return true;
    }
    sendJson(res, 200, await daemon.pruneWorktree(worktreeId));
    return true;
  }

  if (method === "GET" && path === "/api/nodes") {
    sendJson(res, 200, { ok: true, nodes: await daemon.listNodes() });
    return true;
  }

  if (method === "POST" && path === "/api/nodes") {
    const body = await readJsonBody(req);
    const node = await daemon.registerNode({
      id: asOptionalString(body, "id", "nodeId") ?? "",
      name: asOptionalString(body, "name", "label") ?? "",
      kind: asOptionalString(body, "kind"),
      endpoint: asOptionalString(body, "endpoint"),
      capabilities: asOptionalStringArray(body, "capabilities"),
      allowedCapabilities: asOptionalStringArray(body, "allowedCapabilities"),
    });
    sendJson(res, 201, { node });
    return true;
  }

  if (method === "POST" && path === "/api/nodes/pair-peer") {
    const body = await readJsonBody(req);
    const result = await daemon.pairPeerNode({
      pairingUrl: asOptionalString(body, "pairingUrl", "url") ?? "",
      id: asOptionalString(body, "id", "nodeId"),
      name: asOptionalString(body, "name", "label"),
      kind: asOptionalString(body, "kind"),
    });
    sendJson(res, 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/nodes/ping") {
    const body = await readJsonBody(req);
    const nodeId = asOptionalString(body, "nodeId", "id");
    const result = await daemon.pingNodes(nodeId !== undefined ? { nodeId } : undefined);
    sendJson(res, 200, result);
    return true;
  }

  if (method === "GET" && path === "/api/nodes/bootstrap-script") {
    const host = url.searchParams.get("host") ?? "";
    const kind = url.searchParams.get("kind") ?? undefined;
    const result = await daemon.getNodeBootstrapScript(host, kind);
    sendJson(res, 200, result);
    return true;
  }

  const nodeScreenMatch = NODE_SCREEN_PATH_RE.exec(path);
  if (method === "PUT" && nodeScreenMatch) {
    const nodeId = safeDecodeParam(nodeScreenMatch[1] ?? "");
    const body = await readJsonBody(req);
    const result = await daemon.setNodeScreenUrl(nodeId, body.vncUrl ?? null);
    sendJson(res, 200, result);
    return true;
  }

  const nodePolicyMatch = NODE_POLICY_PATH_RE.exec(path);
  if (method === "POST" && nodePolicyMatch) {
    const nodeId = safeDecodeParam(nodePolicyMatch[1] ?? "");
    const body = await readJsonBody(req);
    const hasAllowed = Object.hasOwn(body, "allowedCapabilities");
    let allowedCapabilities: readonly string[] | null | undefined;
    if (hasAllowed) {
      if (body.allowedCapabilities === null) {
        allowedCapabilities = null;
      } else if (Array.isArray(body.allowedCapabilities)) {
        allowedCapabilities = body.allowedCapabilities.filter((item): item is string => typeof item === "string");
      } else {
        throw new DaemonError({
          status: 400,
          code: "INVALID_POLICY",
          message: "allowedCapabilities must be an array of strings or null",
        });
      }
    }
    const node = await daemon.setNodePolicy(nodeId, {
      online: asOptionalBoolean(body, "online"),
      ...(hasAllowed ? { allowedCapabilities } : {}),
    });
    sendJson(res, 200, { node });
    return true;
  }

  if (method === "POST" && path === "/api/bridge/dispatch") {
    const body = await readJsonBody(req);
    const task = await daemon.dispatchBridgeTask({
      id: asOptionalString(body, "id", "taskId"),
      idempotencyKey: asOptionalString(body, "idempotencyKey"),
      sourceHarness: asOptionalString(body, "sourceHarness", "fromAgent"),
      targetNodeId: asOptionalString(body, "targetNodeId") ?? "",
      targetHarness: asOptionalString(body, "targetHarness", "toAgent"),
      prompt: asOptionalString(body, "prompt") ?? "",
      requiresApproval: asOptionalBoolean(body, "requiresApproval") ?? false,
      actor: "ActorHuman",
    });
    sendJson(res, 201, { task });
    return true;
  }

  const taskMatch = BRIDGE_TASK_DECISION_PATH_RE.exec(path);
  if (method === "POST" && taskMatch) {
    const taskId = safeDecodeParam(taskMatch[1] ?? "");
    const action = taskMatch[2] ?? "";
    await readJsonBody(req);
    const task =
      action === "approve"
        ? await daemon.approveBridgeTask(taskId, "ActorHuman")
        : await daemon.rejectBridgeTask(taskId, "ActorHuman");
    sendJson(res, 200, { task });
    return true;
  }

  if (method === "GET" && path === "/api/mcp/upstreams") {
    sendJson(res, 200, { ok: true, upstreams: daemon.listMcpUpstreams() });
    return true;
  }

  if (method === "POST" && path === "/api/mcp/upstreams") {
    const body = await readJsonBody(req);
    const upstream = daemon.registerMcpUpstream({
      name: asOptionalString(body, "name") ?? "",
      targetUrl: asOptionalString(body, "targetUrl", "url") ?? "",
      authType: asOptionalString(body, "authType"),
      token: body.token === null ? null : asOptionalString(body, "token"),
      headerName: asOptionalString(body, "headerName"),
      headers: asOptionalStringRecord(body, "headers"),
      enabled: asOptionalBoolean(body, "enabled"),
    });
    sendJson(res, 201, { ok: true, upstream });
    return true;
  }

  const mcpUpstreamItemMatch = MCP_UPSTREAM_ITEM_PATH_RE.exec(path);
  if (method === "DELETE" && mcpUpstreamItemMatch) {
    const name = safeDecodeParam(mcpUpstreamItemMatch[1] ?? "");
    sendJson(res, 200, daemon.removeMcpUpstream(name));
    return true;
  }

  if (method === "POST" && path === "/api/mcp/attachments") {
    const body = await readJsonBody(req);
    const rawKind = asOptionalString(body, "kind") ?? "custom";
    const kind: McpAttachmentKind =
      rawKind === "nubstack" || rawKind === "smthrs" || rawKind === "bluebox" ? rawKind : "custom";
    const rawTransport = asOptionalString(body, "transport") ?? "stdio";
    const transport: McpTransportKind = rawTransport === "http" ? "http" : "stdio";
    const attachment = await daemon.attachMcpServer({
      id: asOptionalString(body, "id"),
      kind,
      name: asOptionalString(body, "name") ?? "",
      transport,
      commandOrUrl: asOptionalString(body, "commandOrUrl") ?? "",
      config: asOptionalStringRecord(body, "config"),
    });
    sendJson(res, 201, { attachment });
    return true;
  }

  if (await routeAutomationsRequest(daemon, req, res, url)) {
    return true;
  }

  return false;
}

function resolveBundledSkillPath(explicitPath?: string): string | undefined {
  const candidates = explicitPath
    ? [resolve(explicitPath)]
    : [
        resolve(import.meta.dirname, "../../../skills/vibemux/SKILL.md"),
        resolve(import.meta.dirname, "../../../../skills/vibemux/SKILL.md"),
      ];
  for (const candidate of candidates) {
    try {
      const stat = lstatSync(candidate);
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      return realpathSync(candidate);
    } catch {
      continue;
    }
  }
  return undefined;
}

function serveAgentSkillDocument(skillPath: string | undefined, res: ServerResponse, headOnly: boolean): void {
  if (!skillPath) {
    sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
    return;
  }
  let content: Buffer;
  try {
    const stat = lstatSync(skillPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
      return;
    }
    content = readFileSync(skillPath);
  } catch {
    sendJson(res, 404, { error: "Agent skill document unavailable", code: "SKILL_NOT_FOUND" });
    return;
  }
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": "text/markdown; charset=utf-8",
    "content-length": String(content.length),
    "cache-control": "no-cache",
  });
  res.end(headOnly ? undefined : content);
}

async function handleUnauthenticatedBootstrapRoutes(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  pairRateLimiter: IpRateLimiter,
  transportCheck: (incoming: IncomingMessage) => TransportSecurityResult,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (method !== "POST" || !path.startsWith("/api/pair/")) return false;
  const isBootstrapRedeem = path === "/api/pair/bootstrap/redeem";
  const claimMatch = isBootstrapRedeem ? null : ENROLLMENT_CLAIM_PATH_RE.exec(path);
  if (!isBootstrapRedeem && !claimMatch) return false;

  const transport = transportCheck(req);
  if (!transport.ok) {
    sendJson(res, 426, {
      error: transport.reason,
      code: "PROTECTED_TRANSPORT_REQUIRED",
      transportSecurity: transport.transportSecurity,
    });
    return true;
  }

  if (!pairRateLimiter.consume(req.socket.remoteAddress ?? "")) {
    sendJson(res, 429, { error: "Too many pairing attempts; try again later", code: "RATE_LIMITED" });
    return true;
  }

  const body = await readJsonBody(req);
  if (isBootstrapRedeem) {
    const result = daemon.deviceGrants.redeemBootstrapEnrollment({
      bootstrapSecret: typeof body.bootstrapSecret === "string" ? body.bootstrapSecret : "",
      deviceId: body.deviceId,
      deviceLabel: body.deviceLabel,
      devicePublicKey: body.devicePublicKey,
      requestedScopes: body.requestedScopes,
      transportSecurity: transport.transportSecurity,
    });
    sendJson(res, 202, result);
    return true;
  }

  const enrollmentId = safeDecodeParam(claimMatch?.[1] ?? "");
  const claimed = daemon.deviceGrants.claimPendingEnrollment(enrollmentId, {
    claimSecret: typeof body.claimSecret === "string" ? body.claimSecret : "",
    deviceId: body.deviceId,
    devicePublicKey: body.devicePublicKey,
    transportSecurity: transport.transportSecurity,
  });
  sendJson(res, claimed.status, claimed.body);
  return true;
}

async function routeDeviceGrantsAndEnrollmentsRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  caller: ApiCallerIdentity,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (!path.startsWith("/api/pair/")) return false;

  if (method === "GET" && path === "/api/pair/bootstrap/status") {
    if (!callerHasScope(caller, "read") && !callerHasScope(caller, "glass:watch")) {
      throw new DeviceGrantError(403, "INSUFFICIENT_SCOPE", "Device grant lacks read or glass:watch scope");
    }
    sendJson(res, 200, daemon.deviceGrants.getBootstrapStatus());
    return true;
  }
  if (method === "POST" && path === "/api/pair/bootstrap/enable") {
    requireAdminCaller(caller, "Host admin required to enable bootstrap enrollment");
    const body = await readJsonBody(req);
    const hasTtl = Object.hasOwn(body, "ttlHours");
    sendJson(
      res,
      200,
      daemon.deviceGrants.enableBootstrap({
        ...(hasTtl ? { ttlHours: body.ttlHours } : {}),
        ...(typeof body.rotate === "boolean" ? { rotate: body.rotate } : {}),
      }),
    );
    return true;
  }
  if (method === "POST" && path === "/api/pair/bootstrap/disable") {
    requireAdminCaller(caller, "Host admin required to disable bootstrap enrollment");
    await readJsonBody(req);
    sendJson(res, 200, daemon.deviceGrants.disableBootstrap());
    return true;
  }
  if (method === "GET" && path === "/api/pair/grants") {
    requireAdminCaller(caller, "Host admin required to list device grants");
    sendJson(res, 200, { ok: true, grants: daemon.deviceGrants.listDeviceGrants() });
    return true;
  }
  const grantDeleteMatch = DEVICE_GRANT_ITEM_PATH_RE.exec(path);
  if (method === "DELETE" && grantDeleteMatch) {
    requireAdminCaller(caller, "Host admin required to revoke device grants");
    const grantId = safeDecodeParam(grantDeleteMatch[1] ?? "");
    sendJson(res, 200, daemon.deviceGrants.revokeDeviceGrant(grantId));
    return true;
  }
  if (method === "GET" && path === "/api/pair/enrollments") {
    requireAdminCaller(caller, "Host admin required to list pending enrollments");
    const includeAll = url.searchParams.get("includeAll") === "true" || url.searchParams.get("includeAll") === "1";
    sendJson(res, 200, { ok: true, enrollments: daemon.deviceGrants.listPendingEnrollments(includeAll) });
    return true;
  }
  const enrollmentDecisionMatch = ENROLLMENT_DECISION_PATH_RE.exec(path);
  if (method === "POST" && enrollmentDecisionMatch) {
    requireAdminCaller(caller, "Host admin required to approve or deny enrollments");
    const enrollmentId = safeDecodeParam(enrollmentDecisionMatch[1] ?? "");
    const action = enrollmentDecisionMatch[2];
    const body = await readJsonBody(req);
    if (action === "approve") {
      sendJson(res, 200, daemon.deviceGrants.approvePendingEnrollment(enrollmentId, body.scopes));
      return true;
    }
    sendJson(res, 200, daemon.deviceGrants.denyPendingEnrollment(enrollmentId));
    return true;
  }
  return false;
}

function readOptionalHeaderString(req: IncomingMessage, name: string): string | undefined {
  const val = req.headers[name.toLowerCase()];
  if (typeof val === "string" && val.trim().length > 0) return val.trim();
  return undefined;
}

function readOptionalHeaderUint(req: IncomingMessage, name: string): number | undefined {
  const raw = readOptionalHeaderString(req, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.trunc(parsed);
}

function parseGlassFrameHeaders(req: IncomingMessage): IngestGlassFrameInput {
  const rawCodec = readOptionalHeaderString(req, "x-glass-codec");
  const codec = rawCodec !== undefined ? parseGlassCodec(rawCodec) : undefined;
  if (rawCodec !== undefined && codec === undefined) {
    throw new WindowGlassError(400, "INVALID_GLASS_CODEC", `Unsupported X-Glass-Codec header: ${rawCodec}`);
  }
  const frameSeq = readOptionalHeaderUint(req, "x-glass-frame-seq");
  const widthPx = readOptionalHeaderUint(req, "x-glass-width");
  const heightPx = readOptionalHeaderUint(req, "x-glass-height");
  return {
    ...(frameSeq !== undefined ? { frameSeq } : {}),
    ...(codec !== undefined ? { codec } : {}),
    flags: parseGlassFlagsHeader(readOptionalHeaderString(req, "x-glass-flags")),
    captureMs: readOptionalHeaderUint(req, "x-glass-capture-ms") ?? Date.now(),
    encodeUs: readOptionalHeaderUint(req, "x-glass-encode-us") ?? 0,
    echoInputSeq: readOptionalHeaderUint(req, "x-glass-echo-input-seq") ?? 0,
    ...(widthPx !== undefined ? { widthPx } : {}),
    ...(heightPx !== undefined ? { heightPx } : {}),
  };
}

function openWindowGlassViewerStream(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sessionId: string,
  caller: ApiCallerIdentity,
): void {
  const current = daemon.windowGlass.getSession(sessionId, caller);
  if (current.status === "stopped") {
    throw new WindowGlassError(409, "WINDOW_GLASS_STOPPED", "Window Glass session is stopped");
  }
  const clientId = url.searchParams.get("clientId")?.trim() || `viewer-${String(Date.now())}`;
  const rawRole = url.searchParams.get("role")?.trim().toLowerCase();
  const role: GlassViewerRole = rawRole === "control" ? "control" : "watch";
  req.socket.setNoDelay(true);
  res.socket?.setNoDelay(true);
  res.writeHead(200, {
    ...buildSecurityHeaders(false),
    "content-type": GLASS_STREAM_CONTENT_TYPE,
    "cache-control": "no-store, no-cache, no-transform",
    connection: "keep-alive",
    "x-accel-buffering": "no",
    "x-glass-session-id": sessionId,
    "x-glass-control-epoch": String(current.epoch),
  });
  res.flushHeaders();
  const { detach } = daemon.windowGlass.attachViewer(
    sessionId,
    {
      clientId,
      role,
      callerKind: caller.kind,
      grantId: caller.kind === "device_grant" ? caller.grantId : null,
      legacyTokenId: caller.kind === "paired_legacy" ? (caller.legacyTokenId ?? null) : null,
      getQueuedBytes: () => res.writableLength,
      write: (packet) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(packet);
        }
      },
      writeFrame: (header, payload) => {
        if (res.writableEnded || res.destroyed) return;
        if (payload.byteLength === 0) {
          res.write(header);
          return;
        }
        res.cork();
        try {
          res.write(header);
          res.write(payload);
        } finally {
          res.uncork();
        }
      },
      close: () => {
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      },
    },
    caller,
  );
  const cleanup = (): void => {
    req.off("close", cleanup);
    res.off("close", cleanup);
    res.off("error", cleanup);
    detach();
  };
  req.once("close", cleanup);
  res.once("close", cleanup);
  res.once("error", cleanup);
}

async function routeWindowGlassSessionAction(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sessionId: string,
  action: string | undefined,
  caller: ApiCallerIdentity,
  sseTracker: SseTracker,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const hostSecret = readOptionalHeaderString(req, "x-glass-host-secret");

  if (action === undefined && method === "GET") {
    requireCallerScope(caller, "glass:watch");
    sendJson(res, 200, { ok: true, session: daemon.windowGlass.getSession(sessionId, caller) });
    return true;
  }
  if (action === "state" && method === "POST") {
    requireAdminCaller(caller, "Host admin required to update Window Glass session state");
    const body = await readJsonBody(req);
    const updated = daemon.windowGlass.updateSessionState(
      sessionId,
      {
        focused: asOptionalBoolean(body, "focused"),
        windowMinimized: asOptionalBoolean(body, "windowMinimized"),
        windowClosed: asOptionalBoolean(body, "windowClosed"),
        accessibilityGranted: asOptionalBoolean(body, "accessibilityGranted"),
        secureInputActive: asOptionalBoolean(body, "secureInputActive"),
        screenLocked: asOptionalBoolean(body, "screenLocked"),
        widthPx: asOptionalNumber(body, "widthPx"),
        heightPx: asOptionalNumber(body, "heightPx"),
        scaleFactor: asOptionalNumber(body, "scaleFactor"),
        title: asOptionalString(body, "title"),
        fps: asOptionalNumber(body, "fps"),
      },
      hostSecret,
    );
    sendJson(res, 200, updated);
    return true;
  }
  if (action === "stop" && method === "POST") {
    const body = await readJsonBody(req);
    const stopped = daemon.windowGlass.stopSession(sessionId, caller, {
      clientId: asOptionalString(body, "clientId"),
      reason: asOptionalString(body, "reason"),
      hostSecret,
    });
    sendJson(res, 200, stopped);
    return true;
  }
  if (action === "frames" && method === "POST") {
    requireAdminCaller(caller, "Host admin required to push Window Glass frames");
    const meta = parseGlassFrameHeaders(req);
    const payload = await readRawBody(req, GLASS_FRAME_MAX_PAYLOAD_BYTES);
    sendJson(res, 200, daemon.windowGlass.ingestFrame(sessionId, meta, payload, hostSecret));
    return true;
  }
  if (action === "stream" && method === "GET") {
    requireCallerScope(caller, "glass:watch");
    openWindowGlassViewerStream(daemon, req, res, url, sessionId, caller);
    return true;
  }
  if (action === "host-events" && method === "GET") {
    requireAdminCaller(caller, "Host admin required to subscribe to Window Glass host events");
    const buffered: { readonly event: string; readonly data: unknown }[] = [];
    let emit: ((event: string, data: unknown) => void) | null = null;
    const { session, unsubscribe } = daemon.windowGlass.subscribeHostEvents(
      sessionId,
      (ev) => {
        if (emit) emit(ev.event, ev.data);
        else buffered.push(ev);
      },
      hostSecret,
    );
    req.socket.setNoDelay(true);
    res.socket?.setNoDelay(true);
    const opened = openSse(req, res, sseTracker, (writeEvent) => {
      emit = writeEvent;
      writeEvent("ready", { sessionId: session.sessionId, epoch: session.epoch, status: session.status, ts: Date.now() });
      for (const item of buffered.splice(0, buffered.length)) {
        writeEvent(item.event, item.data);
      }
      return unsubscribe;
    });
    if (!opened) {
      unsubscribe();
    }
    return true;
  }
  if (action === "keyframe" && method === "POST") {
    requireCallerScope(caller, "glass:watch");
    const body = await readJsonBody(req);
    sendJson(res, 200, daemon.windowGlass.requestKeyframe(sessionId, asOptionalString(body, "clientId"), caller));
    return true;
  }
  if (action === "control/takeover" && method === "POST") {
    requireCallerScope(caller, "glass:control");
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      daemon.windowGlass.takeOverControl(
        sessionId,
        {
          clientId: asOptionalString(body, "clientId") ?? "",
          label: asOptionalString(body, "label"),
          expectedWindowId: typeof body.expectedWindowId === "string" ? body.expectedWindowId : "",
          expectedWindowInstanceId:
            typeof body.expectedWindowInstanceId === "string" ? body.expectedWindowInstanceId : "",
          expectedOwnerPid: asOptionalNumber(body, "expectedOwnerPid"),
        },
        caller,
      ),
    );
    return true;
  }
  if (action === "control/release" && method === "POST") {
    requireCallerScope(caller, "glass:control");
    const body = await readJsonBody(req);
    sendJson(
      res,
      200,
      daemon.windowGlass.releaseControl(
        sessionId,
        {
          clientId: asOptionalString(body, "clientId") ?? "",
          controlEpoch: asOptionalNumber(body, "controlEpoch"),
        },
        caller,
      ),
    );
    return true;
  }
  if (action === "input" && method === "POST") {
    requireCallerScope(caller, "glass:control");
    const body = await readJsonBody(req);
    const controlEpoch = asOptionalNumber(body, "controlEpoch");
    const inputSeq = asOptionalNumber(body, "inputSeq");
    const clientSentMs = asOptionalNumber(body, "clientSentMs") ?? Date.now();
    sendJson(
      res,
      200,
      daemon.windowGlass.submitInput(
        sessionId,
        {
          clientId: asOptionalString(body, "clientId") ?? "",
          controlEpoch: controlEpoch ?? -1,
          expectedWindowId: typeof body.expectedWindowId === "string" ? body.expectedWindowId : "",
          expectedWindowInstanceId:
            typeof body.expectedWindowInstanceId === "string" ? body.expectedWindowInstanceId : "",
          expectedOwnerPid: asOptionalNumber(body, "expectedOwnerPid"),
          inputSeq: inputSeq ?? -1,
          clientSentMs,
          event: body.event as never,
        },
        caller,
      ),
    );
    return true;
  }
  return false;
}

async function routeWindowGlassRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  caller: ApiCallerIdentity,
  sseTracker: SseTracker,
): Promise<boolean> {
  const path = url.pathname;
  if (path !== "/api/window-glass/sessions" && !path.startsWith("/api/window-glass/sessions/")) {
    return false;
  }
  const method = req.method ?? "GET";
  if (path === "/api/window-glass/sessions") {
    if (method === "GET") {
      requireCallerScope(caller, "glass:watch");
      const includeStopped =
        url.searchParams.get("includeStopped") === "true" || url.searchParams.get("includeStopped") === "1";
      sendJson(res, 200, { ok: true, sessions: daemon.windowGlass.listSessions(includeStopped, caller) });
      return true;
    }
    if (method === "POST") {
      requireAdminCaller(caller, "Host admin required to create Window Glass sessions");
      const body = await readJsonBody(req);
      const created = daemon.windowGlass.createSession({
        windowId: typeof body.windowId === "string" ? body.windowId : "",
        windowInstanceId: asOptionalString(body, "windowInstanceId"),
        windowToken: asOptionalString(body, "windowToken"),
        ownerPid: asOptionalNumber(body, "ownerPid") ?? -1,
        appBundleId: typeof body.appBundleId === "string" ? body.appBundleId : "",
        title: typeof body.title === "string" ? body.title : "",
        sourceKind: typeof body.sourceKind === "string" ? body.sourceKind : "",
        widthPx: asOptionalNumber(body, "widthPx") ?? -1,
        heightPx: asOptionalNumber(body, "heightPx") ?? -1,
        scaleFactor: asOptionalNumber(body, "scaleFactor"),
        focused: asOptionalBoolean(body, "focused"),
        windowMinimized: asOptionalBoolean(body, "windowMinimized"),
        secureInputActive: asOptionalBoolean(body, "secureInputActive"),
        screenLocked: asOptionalBoolean(body, "screenLocked"),
        codec: asOptionalString(body, "codec"),
        fps: asOptionalNumber(body, "fps"),
        allowLegacySyntheticDemo: asOptionalBoolean(body, "allowLegacySyntheticDemo"),
        externalWindowOptIn: asOptionalBoolean(body, "externalWindowOptIn"),
        pickerConsentVerified: asOptionalBoolean(body, "pickerConsentVerified"),
        screenRecordingGranted: asOptionalBoolean(body, "screenRecordingGranted"),
        accessibilityGranted: asOptionalBoolean(body, "accessibilityGranted"),
      });
      sendJson(res, 201, created);
      return true;
    }
    sendJson(res, 405, { error: "Method Not Allowed on /api/window-glass/sessions" }, { allow: "GET, POST" });
    return true;
  }

  const match = WINDOW_GLASS_SESSION_ACTION_PATH_RE.exec(path);
  if (!match) return false;
  const sessionId = safeDecodeParam(match[1] ?? "");
  const action = match[2];
  return routeWindowGlassSessionAction(daemon, req, res, url, sessionId, action, caller, sseTracker);
}

export interface StartDaemonServerOptions extends VibemuxDaemonOptions {
  readonly host?: string;
  readonly port?: number;
  readonly token?: string;
  readonly tls?: boolean;
  readonly tlsInterfaces?: PairingInterfaceMap;
  readonly tlsExtraIpSans?: readonly string[];
  readonly staticDir?: string;
  readonly skillFilePath?: string;
  readonly blueboxUrl?: string;
  readonly daemon?: VibemuxDaemon;
  readonly trustTailscaleServe?: boolean;
  readonly tailnetVerifier?: TailnetPeerVerifier;
  readonly transportClassifier?: (req: IncomingMessage) => TransportSecurityResult;
}

export interface RunningDaemonServer {
  readonly daemon: VibemuxDaemon;
  readonly server: Server | HttpsServer;
  readonly host: string;
  readonly port: number;
  readonly url: string;
  readonly tls: boolean;
  readonly tlsFingerprintSha256?: string;
  readonly tlsCertPath?: string;
  readonly tlsKeyPath?: string;
  readonly close: () => Promise<void>;
}

async function handlePreviewProxyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  previewSessions: PreviewSessionRegistry,
  daemon: VibemuxDaemon,
  authToken: string,
  loopbackOnly: boolean,
  boundPort: number,
): Promise<void> {
  const rawBearer = extractBearerHeader(req);
  if (rawBearer !== undefined && daemon.deviceGrants.authenticateDeviceGrantToken(rawBearer) !== undefined) {
    sendJson(res, 403, {
      error: "Scoped device grants are not permitted to access preview proxy",
      code: "ADMIN_REQUIRED",
    });
    return;
  }

  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    sendJson(
      res,
      405,
      { error: "Method Not Allowed; preview proxy supports GET and HEAD only", code: "METHOD_NOT_ALLOWED" },
      { allow: "GET, HEAD" },
    );
    return;
  }

  const match = PREVIEW_PROXY_PATH_RE.exec(url.pathname);
  if (!match) {
    sendJson(res, 404, { error: `Not found: ${url.pathname}`, code: "NOT_FOUND" });
    return;
  }

  const portStr = match[1] ?? "";
  const restPath = match[2];
  const portNum = Number.parseInt(portStr, 10);

  const queryToken = url.searchParams.get("pt")?.trim();
  const cookieToken = parsePreviewCookie(req.headers.cookie);
  const bearerOk = verifyBearerToken(req, authToken, daemon);
  const loopbackUnauthOk = loopbackOnly && !req.headers.authorization;
  const cookieOk = previewSessions.verify(cookieToken);

  let authenticatedViaQuery = false;
  if (queryToken !== undefined && queryToken.length > 0) {
    if (!previewSessions.verify(queryToken)) {
      sendJson(res, 401, { error: "Invalid or expired preview session token", code: "PREVIEW_AUTH_REQUIRED" });
      return;
    }
    authenticatedViaQuery = true;
  } else if (!cookieOk && !bearerOk && !loopbackUnauthOk) {
    sendJson(res, 401, { error: "Preview authentication required", code: "PREVIEW_AUTH_REQUIRED" });
    return;
  }

  if (portNum === boundPort || !isAllowedPreviewPort(portNum)) {
    sendJson(res, 403, {
      error: `Preview proxy port ${String(portNum)} is blocked`,
      code: "PREVIEW_PORT_BLOCKED",
    });
    return;
  }

  if (authenticatedViaQuery && queryToken) {
    const cleanParams = new URLSearchParams(url.searchParams);
    cleanParams.delete("pt");
    const cleanSearch = cleanParams.toString();
    const targetPath = restPath ?? "/";
    const location = `/preview/${portStr}${targetPath}${cleanSearch.length > 0 ? `?${cleanSearch}` : ""}`;
    res.writeHead(302, {
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      "set-cookie": buildPreviewSetCookieHeader(queryToken),
      location,
    });
    res.end();
    return;
  }

  if (restPath === undefined) {
    const location = `/preview/${portStr}/${url.search}`;
    res.writeHead(302, {
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
      location,
    });
    res.end();
    return;
  }

  const upstreamHeaders: Record<string, string> = {};
  for (const headerName of PREVIEW_FORWARDED_REQUEST_HEADERS) {
    const val = req.headers[headerName];
    if (typeof val === "string" && val.length > 0) {
      upstreamHeaders[headerName] = val;
    }
  }

  const upstreamUrl = `http://127.0.0.1:${String(portNum)}${restPath}${url.search}`;
  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      redirect: "manual",
      signal: AbortSignal.timeout(PREVIEW_UPSTREAM_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    const detail = scrubSecrets(error instanceof Error ? error.message : String(error));
    sendJson(res, 502, {
      error: `Local preview server on port ${String(portNum)} is unreachable: ${detail}`,
      code: "PREVIEW_UPSTREAM_UNREACHABLE",
    });
    return;
  }

  let bodyBuf: Buffer;
  try {
    if (method === "HEAD") {
      await upstreamRes.body?.cancel().catch(() => undefined);
      bodyBuf = EMPTY_BUFFER;
    } else {
      bodyBuf = Buffer.from(await upstreamRes.arrayBuffer());
    }
  } catch {
    sendJson(res, 502, {
      error: `Failed to read response from local preview server on port ${String(portNum)}`,
      code: "PREVIEW_UPSTREAM_UNREACHABLE",
    });
    return;
  }

  if (bodyBuf.length > MAX_PREVIEW_RESPONSE_BYTES) {
    sendJson(res, 502, {
      error: "Preview upstream response exceeds maximum allowed size",
      code: "PREVIEW_RESPONSE_TOO_LARGE",
    });
    return;
  }

  const outHeaders: Record<string, string> = {};
  upstreamRes.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (PREVIEW_STRIPPED_RESPONSE_HEADERS.has(lower)) return;
    if (lower === "location" && value.startsWith("/") && !value.startsWith("//")) {
      outHeaders[lower] = `/preview/${portStr}${value}`;
      return;
    }
    outHeaders[lower] = value;
  });
  outHeaders["x-vibemux-preview-proxy"] = "1";
  outHeaders["x-content-type-options"] = "nosniff";
  outHeaders["referrer-policy"] = "no-referrer";
  if (method !== "HEAD") {
    outHeaders["content-length"] = String(bodyBuf.length);
  }
  res.writeHead(upstreamRes.status, outHeaders);
  res.end(method === "HEAD" ? undefined : bodyBuf);
}

function createHttpOrHttpsServer(
  tlsMaterial: HostTlsMaterial | undefined,
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Server | HttpsServer {
  if (tlsMaterial !== undefined) {
    return createHttpsServer({ key: tlsMaterial.keyPem, cert: tlsMaterial.certPem }, handler);
  }
  return createServer(handler);
}

async function handlePairCreateRequest(
  daemon: VibemuxDaemon,
  req: IncomingMessage,
  res: ServerResponse,
  authToken: string,
  loopbackOnly: boolean,
  boundPort: number,
  tlsEnabled: boolean,
  tlsFingerprintSha256: string | undefined,
  tlsInterfaces: PairingInterfaceMap | undefined,
): Promise<void> {
  if (loopbackOnly) {
    if (req.headers.authorization && !verifyAdminBearerToken(req, authToken)) {
      sendJson(res, 401, { error: "Admin VIBEMUX_TOKEN required to create pairing codes" });
      return;
    }
  } else if (!verifyAdminBearerToken(req, authToken)) {
    sendJson(res, 401, { error: "Admin VIBEMUX_TOKEN required to create pairing codes on non-loopback listener" });
    return;
  }
  const body = await readJsonBody(req);
  const explicitBaseUrl = asOptionalString(body, "baseUrl", "url");
  let smartNetwork: PairingNetworkInfo;
  try {
    smartNetwork = resolveSmartPairingNetwork({
      port: boundPort,
      tls: tlsEnabled,
      ...(tlsFingerprintSha256 !== undefined ? { tlsFingerprintSha256 } : {}),
      ...(tlsInterfaces !== undefined ? { interfaces: tlsInterfaces } : {}),
      ...(explicitBaseUrl !== undefined ? { overrideBaseUrl: explicitBaseUrl } : {}),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DaemonError({ status: 400, code: "INVALID_PAIR_URL", message });
  }
  const created = await daemon.createPairingGrant(smartNetwork.baseUrl, tlsFingerprintSha256);
  sendJson(res, 201, {
    ...created,
    network: smartNetwork,
    ...(tlsFingerprintSha256 !== undefined ? { tlsFingerprintSha256 } : {}),
  });
}

export async function startDaemonServer(options: StartDaemonServerOptions): Promise<RunningDaemonServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4390;
  let boundPort = requestedPort;
  const loopbackOnly = isLoopbackBindHost(host);
  const authToken = options.token ?? process.env.VIBEMUX_TOKEN ?? "";
  if (!loopbackOnly && authToken.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "AUTH_TOKEN_REQUIRED",
      message: "Binding to a non-loopback host requires VIBEMUX_TOKEN or options.token",
    });
  }
  const trustTailscaleServeRequested = options.trustTailscaleServe ?? parseTrustTailscaleServeEnv();
  const trustTailscaleServe = loopbackOnly && trustTailscaleServeRequested && authToken.length > 0;

  const ownsDaemon = options.daemon === undefined;
  const daemon = options.daemon ?? (await openVibemuxDaemon({ ...options, port: requestedPort }));
  const tlsEnabled = options.tls ?? parseTlsEnvFlag(process.env.VIBEMUX_TLS);
  const tlsMaterial = tlsEnabled
    ? ensurePersistentHostTlsMaterial({
        dataDir: daemon.store.dataDir,
        ...(options.tlsInterfaces !== undefined ? { interfaces: options.tlsInterfaces } : {}),
        ...(options.tlsExtraIpSans !== undefined ? { extraIpSans: options.tlsExtraIpSans } : {}),
      })
    : undefined;
  const tlsFingerprintSha256 = tlsMaterial?.tlsFingerprintSha256;
  daemon.setTlsConfig(tlsEnabled, tlsFingerprintSha256, options.tlsInterfaces);

  const pairRateLimiter = new IpRateLimiter(10, 60_000, 4096);
  const previewSessions = new PreviewSessionRegistry();
  const sseTracker = createSseTracker();
  const unregisterSseRevokeHook = daemon.deviceGrants.registerGrantRevokeHook((grantId) =>
    sseTracker.closeGrant(grantId),
  );
  const bundledSkillPath = resolveBundledSkillPath(options.skillFilePath);
  const transportCheck =
    options.transportClassifier ??
    ((incoming: IncomingMessage) => classifyTransportSecurity(incoming, options.tailnetVerifier));
  const requestScheme = tlsEnabled ? "https" : "http";

  const server = createHttpOrHttpsServer(tlsMaterial, (req, res) => {
    void (async () => {
      try {
        const ingress = evaluateLoopbackIngress(req, loopbackOnly, trustTailscaleServe);
        if (!ingress.ok) {
          sendJson(res, 403, { error: scrubSecrets(ingress.reason ?? "Forbidden") });
          return;
        }
        const tailscaleServeProxied = ingress.tailscaleServeProxied;
        const requestLoopbackOnly = loopbackOnly && !tailscaleServeProxied;

        let url: URL;
        try {
          const effectiveScheme = tailscaleServeProxied ? "https" : requestScheme;
          const effectiveHost = ingress.tsHost ?? req.headers.host ?? "127.0.0.1";
          url = new URL(req.url ?? "/", `${effectiveScheme}://${effectiveHost}`);
        } catch {
          sendJson(res, 400, { error: "Malformed request URL or Host header", code: "INVALID_REQUEST" });
          return;
        }

        if (url.pathname.startsWith("/api/model-inference/") && await routeModelInference(req, res, url.pathname, daemon.store.dataDir, modelHttpHelpers)) return;
        const method = req.method ?? "GET";
        if ((method === "GET" || method === "HEAD") && SKILL_DISCOVERY_PATHS.has(url.pathname)) {
          serveAgentSkillDocument(bundledSkillPath, res, method === "HEAD");
          return;
        }

        if (url.pathname === "/preview" || url.pathname.startsWith("/preview/")) {
          await handlePreviewProxyRequest(
            req,
            res,
            url,
            previewSessions,
            daemon,
            authToken,
            requestLoopbackOnly,
            boundPort,
          );
          return;
        }

        const isPairCreate = method === "POST" && (url.pathname === "/api/pair/create" || url.pathname === "/api/pairing/create");
        const isPairRedeem = method === "POST" && (url.pathname === "/api/pair/redeem" || url.pathname === "/api/pairing/redeem");
        const isPublicStaticRequest =
          (method === "GET" || method === "HEAD") &&
          Boolean(options.staticDir) &&
          !url.pathname.startsWith("/api/") &&
          !url.pathname.startsWith("/preview/") &&
          url.pathname !== "/preview" &&
          url.pathname !== "/mcp" &&
          !url.pathname.startsWith("/mcp/");

        if (isPublicStaticRequest && options.staticDir) {
          if (serveStaticFile(options.staticDir, url.pathname, res, method === "HEAD")) {
            return;
          }
          sendJson(res, 404, { error: `Not found: ${url.pathname}` });
          return;
        }

        if (maybeServeTailscaleMinimalHealth(req, res, method, url.pathname, tailscaleServeProxied)) {
          return;
        }

        if (
          url.searchParams.has("token") &&
          (url.pathname === "/api/events" ||
            SESSION_STREAM_PATH_RE.test(url.pathname) ||
            WINDOW_GLASS_STREAM_PATH_RE.test(url.pathname))
        ) {
          sendJson(res, 401, {
            error: "Query-string token authentication is disabled; send Authorization: Bearer header",
            code: "QUERY_TOKEN_FORBIDDEN",
          });
          return;
        }

        if (isPairCreate) {
          await handlePairCreateRequest(
            daemon,
            req,
            res,
            authToken,
            requestLoopbackOnly,
            boundPort,
            tlsEnabled,
            tlsFingerprintSha256,
            options.tlsInterfaces,
          );
          return;
        }

        if (isPairRedeem) {
          if (!pairRateLimiter.consume(req.socket.remoteAddress ?? "")) {
            sendJson(res, 429, { error: "Too many pairing attempts; try again later", code: "RATE_LIMITED" });
            return;
          }
          const body = await readJsonBody(req);
          const redeemed = await daemon.redeemPairingGrant(
            asOptionalString(body, "code") ?? "",
            asOptionalString(body, "label") ?? "mobile-pwa",
          );
          sendJson(res, 200, redeemed);
          return;
        }

        const effectiveTransportCheck = tailscaleServeProxied
          ? (): TransportSecurityResult => ({ ok: true, transportSecurity: "tls" })
          : transportCheck;
        if (await handleUnauthenticatedBootstrapRoutes(daemon, req, res, url, pairRateLimiter, effectiveTransportCheck)) {
          return;
        }

        const caller = resolveApiCallerIdentity(req, authToken, daemon, requestLoopbackOnly);
        if (caller === null) {
          sendJson(res, 401, {
            error: requestLoopbackOnly ? "Invalid Bearer token" : "Bearer token required on non-loopback listener",
          });
          return;
        }

        authorizeApiRequest(caller, method, url.pathname);

        if (
          (await routeDeviceGrantsAndEnrollmentsRequest(daemon, req, res, url, caller)) ||
          (await routeWindowGlassRequest(daemon, req, res, url, caller, sseTracker)) ||
          (await routeApiRequest(
            daemon,
            req,
            res,
            url,
            sseTracker,
            previewSessions,
            caller,
            authToken,
            requestLoopbackOnly,
            options.blueboxUrl,
          ))
        ) {
          return;
        }

        sendJson(res, 404, { error: `Not found: ${url.pathname}` });
      } catch (error) {
        if (res.headersSent) {
          if (!res.writableEnded) res.end();
          return;
        }
        if (error instanceof DaemonError || error instanceof WindowGlassError) {
          sendJson(res, error.status, {
            error: scrubSecrets(error.message),
            code: error.code,
            ...(error.details !== undefined ? error.details : {}),
          });
          return;
        }
        if (error instanceof DeviceGrantError) {
          sendJson(res, error.status, {
            error: scrubSecrets(error.message),
            code: error.code,
          });
          return;
        }
        const message = scrubSecrets(error instanceof Error ? error.message : String(error));
        sendJson(res, 500, { error: message, code: "INTERNAL_ERROR" });
      }
    })();
  });

  try {
    await new Promise<void>((resolveReady, rejectReady) => {
      server.once("error", rejectReady);
      server.listen(requestedPort, host, () => {
        server.off("error", rejectReady);
        resolveReady();
      });
    });
  } catch (error) {
    unregisterSseRevokeHook();
    if (ownsDaemon) {
      await daemon.shutdown();
    }
    throw error;
  }

  const address = server.address() as AddressInfo | null;
  const actualPort = address ? address.port : requestedPort;
  boundPort = actualPort;
  daemon.setPort(actualPort);
  registerModelInferencePort(daemon.store.dataDir, actualPort);
  server.once("close", () => {
    unregisterSseRevokeHook();
    unregisterModelInferencePort(daemon.store.dataDir, actualPort);
  });
  const bonjour = !loopbackOnly ? startBonjourAdvertiser({ port: actualPort, host }) : undefined;
  const url = `${requestScheme}://${host.includes(":") ? `[${host}]` : host}:${String(actualPort)}`;

  return {
    daemon,
    server,
    host,
    port: actualPort,
    url,
    tls: tlsEnabled,
    ...(tlsMaterial !== undefined
      ? {
          tlsFingerprintSha256: tlsMaterial.tlsFingerprintSha256,
          tlsCertPath: tlsMaterial.certPath,
          tlsKeyPath: tlsMaterial.keyPath,
        }
      : {}),
    close: async () => {
      bonjour?.stop();
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
      if (ownsDaemon) {
        await daemon.shutdown();
      }
    },
  };
}
