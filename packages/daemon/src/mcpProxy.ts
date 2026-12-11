// spec/core/ops.md, "Upstream MCP credentials are branded secrets with redacted display and dedicated server-side proxy header egress"; spec/core/ops.md, "Registering a centralized MCP upstream is admin-only and keeps agent environment secret exposure at zero"
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import {
  Ops,
  declassifyMcpSecretRedacted,
  scrubSecrets,
  withMcpProxyHeader,
  type SecretMcpToken,
} from "@vibemux/core";
import * as Schema from "effect/Schema";
import { InvalidMcpUrlError, validateMcpHttpUrlSync } from "./platform.ts";
import { DaemonError } from "./types.vibe";
import { assertRealpathContained } from "./worktrees.ts";

export type McpUpstreamAuthType = "none" | "bearer" | "oauth" | "header";

export interface McpUpstreamPublicRecord {
  readonly name: string;
  readonly targetUrl: string;
  readonly authType: McpUpstreamAuthType;
  readonly headerName: string;
  readonly hasSecret: boolean;
  readonly secretRedacted: string | null;
  readonly proxyPath: string;
  readonly proxyUrl: string;
  readonly enabled: boolean;
  readonly customHeaderNames: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastProxiedAt: number | null;
  readonly requestCount: number;
}

export interface RegisterMcpUpstreamInput {
  readonly name: string;
  readonly targetUrl: string;
  readonly authType?: string;
  readonly token?: string | null;
  readonly headerName?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly enabled?: boolean;
}

interface StoredMcpUpstreamEntry {
  readonly name: string;
  readonly targetUrl: string;
  readonly authType: McpUpstreamAuthType;
  readonly headerName: string;
  readonly token?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastProxiedAt: number | null;
  readonly requestCount: number;
}

interface StoredMcpUpstreamsFile {
  readonly version: 1;
  readonly updatedAt: number;
  readonly upstreams: readonly StoredMcpUpstreamEntry[];
}

const UPSTREAM_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const HEADER_NAME_RE = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
const MAX_UPSTREAMS = 128;
const MAX_CUSTOM_HEADERS = 16;
const PROXY_TIMEOUT_MS = 30_000;
const MAX_PROXY_RESPONSE_BYTES = 16 * 1024 * 1024;
const MCP_UPSTREAMS_FILE = "mcp-upstreams.json";
const DISALLOWED_CUSTOM_HEADER_NAMES = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "content-length",
]);
const FORWARDED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
  "user-agent",
] as const;
const STRIPPED_RESPONSE_HEADERS = new Set([
  "set-cookie",
  "www-authenticate",
  "proxy-authenticate",
  "proxy-authorization",
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "te",
  "trailers",
  "upgrade",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sealMcpSecret(raw: string): SecretMcpToken {
  return Schema.decodeUnknownSync(Ops.Schemas.SecretMcpToken)(raw);
}

export function isValidMcpUpstreamName(raw: string): boolean {
  const trimmed = raw.trim();
  return UPSTREAM_NAME_RE.test(trimmed) && !trimmed.includes("..");
}

export function parseMcpUpstreamAuthType(raw: unknown): McpUpstreamAuthType | undefined {
  if (typeof raw !== "string") return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === "none" || lower === "bearer" || lower === "oauth" || lower === "header") {
    return lower;
  }
  return undefined;
}

function defaultHeaderNameForAuth(authType: McpUpstreamAuthType): string {
  if (authType === "header") return "X-API-Key";
  return "Authorization";
}

function sanitizeHeaderValue(value: string): string {
  const cleaned = value.replace(/[\r\n\0]+/g, "").trim();
  if (cleaned.length > 4096) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_MCP_HEADER",
      message: "MCP upstream header value exceeds 4096 characters",
    });
  }
  return cleaned;
}

function sanitizeCustomHeaders(raw: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> | undefined {
  if (!raw) return undefined;
  const entries = Object.entries(raw);
  if (entries.length > MAX_CUSTOM_HEADERS) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_MCP_HEADER",
      message: `At most ${String(MAX_CUSTOM_HEADERS)} custom headers are permitted per upstream`,
    });
  }
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    const key = k.trim();
    if (!HEADER_NAME_RE.test(key) || DISALLOWED_CUSTOM_HEADER_NAMES.has(key.toLowerCase())) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_MCP_HEADER",
        message: `Unsupported MCP upstream header name: ${JSON.stringify(k)}`,
      });
    }
    const cleanVal = sanitizeHeaderValue(v);
    if (cleanVal.length > 0) {
      out[key] = cleanVal;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isBlockedResolvedIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = cleaned.indexOf("%");
  const bare = zoneIdx >= 0 ? cleaned.slice(0, zoneIdx) : cleaned;
  const family = isIP(bare);
  if (family === 4) {
    const parts = bare.split(".").map((p) => Number(p));
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 127) return false;
    if (a === 0 || a === 10 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (family === 6) {
    if (bare === "::1" || bare === "0:0:0:0:0:0:0:1") return false;
    if (bare === "::" || bare === "0:0:0:0:0:0:0:0") return true;
    if (bare.startsWith("::ffff:")) {
      const mapped = bare.slice("::ffff:".length);
      if (mapped.includes(".")) return isBlockedResolvedIp(mapped);
    }
    const first = Number.parseInt(bare.split(":")[0] || "0", 16);
    if ((first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00 || (first & 0xff00) === 0xff00) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeUpstreamTarget(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = validateMcpHttpUrlSync(rawUrl);
  } catch (error) {
    const msg = error instanceof InvalidMcpUrlError ? error.message : "Invalid MCP upstream URL";
    throw new DaemonError({ status: 400, code: "INVALID_MCP_UPSTREAM_URL", message: msg });
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (bareHost !== "localhost" && isIP(bareHost) === 0) {
    let resolved: readonly { readonly address: string }[];
    try {
      resolved = await lookup(bareHost, { all: true });
    } catch {
      return parsed;
    }
    for (const entry of resolved) {
      if (isBlockedResolvedIp(entry.address)) {
        throw new DaemonError({
          status: 400,
          code: "INVALID_MCP_UPSTREAM_URL",
          message: `MCP upstream host "${bareHost}" resolved to blocked address ${entry.address}`,
        });
      }
    }
  }
  return parsed;
}

export class McpAuthProxyRegistry {
  readonly filePath: string;
  private readonly dataDir: string;
  private readonly upstreams = new Map<string, StoredMcpUpstreamEntry>();
  private readonly now: () => number;

  constructor(dataDir: string, now: () => number = () => Date.now()) {
    this.dataDir = dataDir;
    this.filePath = join(dataDir, MCP_UPSTREAMS_FILE);
    this.now = now;
    this.loadFromDisk();
  }

  toJSON(): { readonly count: number; readonly names: readonly string[] } {
    return { count: this.upstreams.size, names: [...this.upstreams.keys()] };
  }

  private toPublicRecord(entry: StoredMcpUpstreamEntry, baseUrl: string): McpUpstreamPublicRecord {
    const hasSecret = typeof entry.token === "string" && entry.token.length > 0;
    const proxyPath = `/mcp/up/${encodeURIComponent(entry.name)}`;
    const trimmedBase = baseUrl.replace(/\/+$/, "");
    return {
      name: entry.name,
      targetUrl: scrubSecrets(entry.targetUrl),
      authType: entry.authType,
      headerName: entry.headerName,
      hasSecret,
      secretRedacted: hasSecret ? declassifyMcpSecretRedacted(sealMcpSecret(entry.token ?? "")) : null,
      proxyPath,
      proxyUrl: `${trimmedBase}${proxyPath}`,
      enabled: entry.enabled,
      customHeaderNames: entry.headers ? Object.keys(entry.headers).sort() : [],
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      lastProxiedAt: entry.lastProxiedAt,
      requestCount: entry.requestCount,
    };
  }

  listPublic(baseUrl: string): readonly McpUpstreamPublicRecord[] {
    return [...this.upstreams.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((entry) => this.toPublicRecord(entry, baseUrl));
  }

  getPublic(name: string, baseUrl: string): McpUpstreamPublicRecord | null {
    const entry = this.upstreams.get(name.trim());
    return entry ? this.toPublicRecord(entry, baseUrl) : null;
  }

  upsert(input: RegisterMcpUpstreamInput, baseUrl: string): McpUpstreamPublicRecord {
    const name = input.name.trim();
    if (!isValidMcpUpstreamName(name)) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_MCP_UPSTREAM_NAME",
        message: `Invalid MCP upstream name ${JSON.stringify(input.name)}`,
      });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = validateMcpHttpUrlSync(input.targetUrl);
    } catch (error) {
      const msg = error instanceof InvalidMcpUrlError ? error.message : "Invalid MCP upstream targetUrl";
      throw new DaemonError({ status: 400, code: "INVALID_MCP_UPSTREAM_URL", message: msg });
    }
    const existing = this.upstreams.get(name);
    if (!existing && this.upstreams.size >= MAX_UPSTREAMS) {
      throw new DaemonError({
        status: 409,
        code: "MCP_UPSTREAMS_LIMIT",
        message: `Cannot register more than ${String(MAX_UPSTREAMS)} MCP upstreams`,
      });
    }
    const authType =
      input.authType !== undefined
        ? parseMcpUpstreamAuthType(input.authType)
        : existing?.authType ?? (input.token ? "bearer" : "none");
    if (authType === undefined) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_MCP_AUTH_TYPE",
        message: `Unsupported authType ${JSON.stringify(input.authType)}; expected none, bearer, oauth, or header`,
      });
    }
    const rawHeaderName = input.headerName?.trim() || existing?.headerName || defaultHeaderNameForAuth(authType);
    if (!HEADER_NAME_RE.test(rawHeaderName) || DISALLOWED_CUSTOM_HEADER_NAMES.has(rawHeaderName.toLowerCase())) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_MCP_HEADER",
        message: `Invalid auth headerName ${JSON.stringify(rawHeaderName)}`,
      });
    }
    let resolvedToken: string | undefined;
    if (input.token === null) {
      resolvedToken = undefined;
    } else if (typeof input.token === "string") {
      const cleanToken = sanitizeHeaderValue(input.token);
      resolvedToken = cleanToken.length > 0 ? cleanToken : undefined;
    } else {
      resolvedToken = existing?.token;
    }
    if ((authType === "bearer" || authType === "oauth" || authType === "header") && !resolvedToken) {
      throw new DaemonError({
        status: 400,
        code: "MCP_UPSTREAM_TOKEN_REQUIRED",
        message: `authType "${authType}" requires a non-empty token`,
      });
    }
    const customHeaders = input.headers !== undefined ? sanitizeCustomHeaders(input.headers) : existing?.headers;
    const ts = this.now();
    const entry: StoredMcpUpstreamEntry = {
      name,
      targetUrl: parsedUrl.toString(),
      authType,
      headerName: authType === "bearer" || authType === "oauth" ? "Authorization" : rawHeaderName,
      ...(resolvedToken !== undefined && authType !== "none" ? { token: resolvedToken } : {}),
      ...(customHeaders !== undefined ? { headers: customHeaders } : {}),
      enabled: input.enabled ?? existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
      lastProxiedAt: existing?.lastProxiedAt ?? null,
      requestCount: existing?.requestCount ?? 0,
    };
    this.upstreams.set(name, entry);
    this.saveToDisk();
    return this.toPublicRecord(entry, baseUrl);
  }

  remove(nameRaw: string): boolean {
    const name = nameRaw.trim();
    if (!this.upstreams.delete(name)) return false;
    this.saveToDisk();
    return true;
  }

  buildInjectedUpstreamHeaders(nameRaw: string): {
    readonly targetUrl: string;
    readonly enabled: boolean;
    readonly headers: Record<string, string>;
  } | null {
    const entry = this.upstreams.get(nameRaw.trim());
    if (!entry) return null;
    const headers: Record<string, string> = {};
    if (entry.headers) {
      for (const [k, v] of Object.entries(entry.headers)) {
        headers[k] = v;
      }
    }
    if (entry.authType !== "none" && entry.token && entry.token.length > 0) {
      const prefix = entry.authType === "bearer" || entry.authType === "oauth" ? "Bearer " : "";
      withMcpProxyHeader(sealMcpSecret(entry.token), entry.headerName, prefix, (authHeader) => {
        for (const [k, v] of Object.entries(authHeader)) {
          headers[k] = v;
        }
      });
    }
    return {
      targetUrl: entry.targetUrl,
      enabled: entry.enabled,
      headers,
    };
  }

  async proxyHttpRequest(
    nameRaw: string,
    subPath: string,
    queryString: string,
    req: IncomingMessage,
    res: ServerResponse,
    rawBody: Buffer,
  ): Promise<void> {
    const name = nameRaw.trim();
    if (!isValidMcpUpstreamName(name)) {
      throw new DaemonError({
        status: 400,
        code: "INVALID_MCP_UPSTREAM_NAME",
        message: `Invalid MCP upstream name ${JSON.stringify(nameRaw)}`,
      });
    }
    const prepared = this.buildInjectedUpstreamHeaders(name);
    if (!prepared) {
      throw new DaemonError({
        status: 404,
        code: "MCP_UPSTREAM_NOT_FOUND",
        message: `MCP upstream "${name}" is not registered`,
      });
    }
    if (!prepared.enabled) {
      throw new DaemonError({
        status: 403,
        code: "MCP_UPSTREAM_DISABLED",
        message: `MCP upstream "${name}" is currently disabled`,
      });
    }
    const method = (req.method ?? "POST").toUpperCase();
    if (method !== "POST" && method !== "GET" && method !== "DELETE") {
      res.writeHead(405, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        allow: "POST, GET, DELETE",
      });
      res.end(JSON.stringify({ error: "Method Not Allowed on MCP proxy", code: "METHOD_NOT_ALLOWED" }));
      return;
    }

    const baseTarget = await assertSafeUpstreamTarget(prepared.targetUrl);
    const normalizedSub = subPath.startsWith("/") ? subPath : subPath.length > 0 ? `/${subPath}` : "";
    const basePathname = baseTarget.pathname.endsWith("/") && normalizedSub.startsWith("/")
      ? baseTarget.pathname.slice(0, -1)
      : baseTarget.pathname;
    const forwardUrl = new URL(baseTarget.toString());
    forwardUrl.pathname = `${basePathname}${normalizedSub}` || "/";
    if (queryString.length > 0) {
      forwardUrl.search = queryString.startsWith("?") ? queryString : `?${queryString}`;
    }

    const outboundHeaders: Record<string, string> = {};
    for (const key of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[key];
      if (typeof value === "string" && value.trim().length > 0) {
        outboundHeaders[key] = value.trim();
      }
    }
    for (const [k, v] of Object.entries(prepared.headers)) {
      outboundHeaders[k] = v;
    }

    let upstreamRes: Response;
    try {
      upstreamRes = await fetch(forwardUrl.toString(), {
        method,
        headers: outboundHeaders,
        body: method === "GET" || rawBody.length === 0 ? undefined : new Uint8Array(rawBody),
        redirect: "error",
        signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
      });
    } catch (error) {
      const detail = scrubSecrets(error instanceof Error ? error.message : String(error));
      throw new DaemonError({
        status: 502,
        code: "MCP_UPSTREAM_UNREACHABLE",
        message: `MCP upstream "${name}" failed: ${detail}`,
      });
    }

    const entry = this.upstreams.get(name);
    if (entry) {
      this.upstreams.set(name, {
        ...entry,
        lastProxiedAt: this.now(),
        requestCount: entry.requestCount + 1,
      });
    }

    const responseHeaders: Record<string, string> = {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "x-vibemux-mcp-proxy": name,
    };
    upstreamRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (STRIPPED_RESPONSE_HEADERS.has(lower)) return;
      responseHeaders[lower] = value;
    });

    const buf = Buffer.from(await upstreamRes.arrayBuffer());
    if (buf.length > MAX_PROXY_RESPONSE_BYTES) {
      throw new DaemonError({
        status: 502,
        code: "MCP_UPSTREAM_RESPONSE_TOO_LARGE",
        message: `MCP upstream "${name}" response exceeded ${String(MAX_PROXY_RESPONSE_BYTES)} bytes`,
      });
    }
    res.writeHead(upstreamRes.status, responseHeaders);
    res.end(buf);
  }

  private loadFromDisk(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const stat = lstatSync(this.filePath);
      if (stat.isSymbolicLink() || !stat.isFile()) return;
      assertRealpathContained(this.filePath, [this.dataDir]);
      const raw = readFileSync(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || !Array.isArray(parsed.upstreams)) return;
      this.upstreams.clear();
      for (const item of parsed.upstreams) {
        if (!isRecord(item)) continue;
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const targetUrl = typeof item.targetUrl === "string" ? item.targetUrl.trim() : "";
        const authType = parseMcpUpstreamAuthType(item.authType) ?? "none";
        if (!isValidMcpUpstreamName(name) || targetUrl.length === 0) continue;
        try {
          validateMcpHttpUrlSync(targetUrl);
        } catch {
          continue;
        }
        const headerName =
          typeof item.headerName === "string" && HEADER_NAME_RE.test(item.headerName.trim())
            ? item.headerName.trim()
            : defaultHeaderNameForAuth(authType);
        const token = typeof item.token === "string" && item.token.length > 0 ? item.token : undefined;
        let headers: Record<string, string> | undefined;
        if (isRecord(item.headers)) {
          const collected: Record<string, string> = {};
          for (const [k, v] of Object.entries(item.headers)) {
            if (typeof v === "string" && HEADER_NAME_RE.test(k) && !DISALLOWED_CUSTOM_HEADER_NAMES.has(k.toLowerCase())) {
              collected[k] = v;
            }
          }
          if (Object.keys(collected).length > 0) headers = collected;
        }
        const ts = this.now();
        this.upstreams.set(name, {
          name,
          targetUrl,
          authType,
          headerName,
          ...(token !== undefined ? { token } : {}),
          ...(headers !== undefined ? { headers } : {}),
          enabled: item.enabled !== false,
          createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : ts,
          updatedAt: typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : ts,
          lastProxiedAt:
            typeof item.lastProxiedAt === "number" && Number.isFinite(item.lastProxiedAt) ? item.lastProxiedAt : null,
          requestCount:
            typeof item.requestCount === "number" && Number.isFinite(item.requestCount) && item.requestCount >= 0
              ? Math.floor(item.requestCount)
              : 0,
        });
      }
    } catch {
      return;
    }
  }

  private saveToDisk(): void {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload: StoredMcpUpstreamsFile = {
      version: 1,
      updatedAt: this.now(),
      upstreams: [...this.upstreams.values()],
    };
    const tmpPath = `${this.filePath}.tmp.${String(process.pid)}.${randomBytes(4).toString("hex")}`;
    try {
      writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
      chmodSync(tmpPath, 0o600);
      renameSync(tmpPath, this.filePath);
    } catch (error) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath);
      } catch {
        throw error;
      }
      throw error;
    }
  }
}
