import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scheduler } from "node:timers/promises";
import type { CommandResult } from "./runner.ts";

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const DEFAULT_DAEMON_PORT = 4390;

export class DaemonHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly payload: unknown;

  constructor(status: number, code: string, message: string, payload?: unknown) {
    super(message);
    this.name = "DaemonHttpError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export function defaultDataDir(): string {
  const fromEnv = process.env.VIBEMUX_HOME?.trim();
  return fromEnv && fromEnv.length > 0 ? path.resolve(fromEnv) : path.join(os.homedir(), ".vibemux");
}

export function resolvePidFile(dataDir: string): string {
  return path.join(dataDir, "daemon.pid");
}

export function lstatIfPresent(filePath: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(filePath);
  } catch (error: unknown) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { readonly code?: unknown }).code : undefined;
    if (code === "ENOENT") return undefined;
    throw error;
  }
}

function resolveCanonicalOrAncestor(targetPath: string): string {
  const absolute = path.resolve(targetPath);
  if (fs.existsSync(absolute)) {
    return fs.realpathSync(absolute);
  }
  const missing: string[] = [];
  let cursor = absolute;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missing.unshift(cursor.slice(parent.length).replace(/^[/\\]+/, ""));
    cursor = parent;
  }
  const base = fs.existsSync(cursor) ? fs.realpathSync(cursor) : cursor;
  return path.resolve(base, ...missing);
}

export function assertContainedPath(targetPath: string, rootDir: string, label: string): string {
  const canonicalRoot = fs.realpathSync(path.resolve(rootDir));
  const canonicalTarget = resolveCanonicalOrAncestor(targetPath);
  const rel = path.relative(canonicalRoot, canonicalTarget);
  const inside = rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  if (!inside) {
    throw new Error(`${label} resolves outside allowed directory (${canonicalRoot}).`);
  }
  return canonicalTarget;
}

export function parseHttpUrl(
  raw: string,
  label: string,
  options?: { readonly allowPath?: boolean; readonly allowQuery?: boolean },
): { readonly ok: true; readonly url: string } | { readonly ok: false; readonly message: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: `${label} requires a non-empty http(s) URL.` };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: `Invalid ${label}: "${raw}". Expected an http:// or https:// URL.` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: `Invalid ${label} protocol "${parsed.protocol}". Only http: and https: are allowed.` };
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return { ok: false, message: `${label} must not contain embedded credentials.` };
  }
  if (parsed.hostname.length === 0) {
    return { ok: false, message: `Invalid ${label}: hostname is missing.` };
  }
  if (parsed.port.length > 0) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, message: `Invalid ${label} port "${parsed.port}".` };
    }
  }
  if (!options?.allowQuery && (parsed.search.length > 0 || parsed.hash.length > 0)) {
    return { ok: false, message: `${label} must not contain query parameters or URL fragments.` };
  }
  const cleanPath = options?.allowPath === false ? "" : parsed.pathname.replace(/\/+$/, "");
  const queryPart = options?.allowQuery ? parsed.search : "";
  return { ok: true, url: `${parsed.origin}${cleanPath}${queryPart}` };
}

export function resolveDaemonUrl(overrides?: {
  readonly url?: string;
  readonly host?: string;
  readonly port?: string | number;
}): string {
  const explicitUrl = overrides?.url?.trim() || process.env.VIBEMUX_URL?.trim();
  if (explicitUrl && explicitUrl.length > 0) {
    const checked = parseHttpUrl(explicitUrl, "daemon URL", { allowPath: true, allowQuery: false });
    if (!checked.ok) {
      throw new DaemonHttpError(0, "INVALID_DAEMON_URL", checked.message);
    }
    return checked.url;
  }
  const host = overrides?.host?.trim() || process.env.VIBEMUX_HOST?.trim() || "127.0.0.1";
  const rawPort = String(overrides?.port ?? process.env.VIBEMUX_PORT?.trim() ?? String(DEFAULT_DAEMON_PORT)).trim();
  if (!/^\d+$/.test(rawPort)) {
    throw new DaemonHttpError(0, "INVALID_DAEMON_URL", `Invalid daemon port "${rawPort}".`);
  }
  const portNum = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new DaemonHttpError(0, "INVALID_DAEMON_URL", `Invalid daemon port "${rawPort}". Expected 1-65535.`);
  }
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  const candidate = `http://${formattedHost}:${String(portNum)}`;
  const checked = parseHttpUrl(candidate, "daemon URL", { allowPath: false, allowQuery: false });
  if (!checked.ok) {
    throw new DaemonHttpError(0, "INVALID_DAEMON_URL", checked.message);
  }
  return checked.url;
}

export function buildAuthHeaders(tokenOverride?: string): Record<string, string> {
  const token = tokenOverride?.trim() || process.env.VIBEMUX_TOKEN?.trim();
  return token && token.length > 0 ? { authorization: `Bearer ${token}` } : {};
}

export function parseCsvList(raw: string | undefined): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export async function daemonRequest<T>(
  method: "GET" | "POST" | "DELETE",
  apiPath: string,
  options?: {
    readonly body?: unknown;
    readonly baseUrl?: string;
    readonly token?: string;
    readonly signal?: AbortSignal;
  },
): Promise<T> {
  const baseUrl = options?.baseUrl ? resolveDaemonUrl({ url: options.baseUrl }) : resolveDaemonUrl();
  const url = `${baseUrl}${apiPath}`;
  const headers: Record<string, string> = {
    accept: "application/json",
    ...buildAuthHeaders(options?.token),
  };
  let bodyText: string | undefined;
  if (options?.body !== undefined) {
    headers["content-type"] = "application/json";
    bodyText = JSON.stringify(options.body);
  }
  const signal = options?.signal ?? AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      ...(bodyText !== undefined ? { body: bodyText } : {}),
      signal,
    });
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonHttpError(
      0,
      "DAEMON_UNREACHABLE",
      `Cannot reach vibemux daemon at ${baseUrl} (${detail}). Start it with "vibemux daemon start".`,
    );
  }

  const rawText = await response.text();
  let parsed: unknown = undefined;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as unknown;
    } catch {
      parsed = { error: rawText.trim() };
    }
  }

  if (!response.ok) {
    const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const message =
      typeof record.error === "string" && record.error.trim().length > 0
        ? record.error
        : `Daemon request ${method} ${apiPath} failed with HTTP ${String(response.status)}`;
    const code = typeof record.code === "string" && record.code.length > 0 ? record.code : `HTTP_${String(response.status)}`;
    throw new DaemonHttpError(response.status, code, message, parsed);
  }

  return parsed as T;
}

export function daemonErrorResult(error: unknown): CommandResult {
  if (error instanceof DaemonHttpError) {
    return {
      ok: false,
      message: error.status > 0 ? `[HTTP ${String(error.status)}] ${error.message}` : error.message,
      exitCode: error.code === "INVALID_DAEMON_URL" ? 2 : 1,
      data: {
        status: error.status,
        code: error.code,
        error: error.message,
      },
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, message, exitCode: 1 };
}

export function parseIntegerFlag(
  raw: string | undefined,
  flagName: string,
  fallback: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !/^-?\d+$/.test(trimmed)) {
    return { ok: false, message: `Flag --${flagName} expects an integer, got "${raw}".` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return {
      ok: false,
      message: `Flag --${flagName} must be between ${String(min)} and ${String(max)}, got "${raw}".`,
    };
  }
  return { ok: true, value: parsed };
}

export function parseBooleanFlagValue(
  raw: string | undefined,
  flagName: string,
): { readonly ok: true; readonly value: boolean } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) {
    return { ok: false, message: `Flag --${flagName} is required (true or false).` };
  }
  const lowered = raw.trim().toLowerCase();
  if (lowered === "true" || lowered === "1" || lowered === "yes") return { ok: true, value: true };
  if (lowered === "false" || lowered === "0" || lowered === "no") return { ok: true, value: false };
  return { ok: false, message: `Flag --${flagName} must be "true" or "false", got "${raw}".` };
}

export function pauseMs(ms: number): Promise<void> {
  return scheduler.wait(Math.max(1, ms));
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    const code = typeof error === "object" && error !== null && "code" in error ? (error as { readonly code?: unknown }).code : undefined;
    return code === "EPERM";
  }
}
