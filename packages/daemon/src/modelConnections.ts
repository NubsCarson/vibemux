// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { TLSSocket } from "node:tls";
import { pipeline } from "node:stream/promises";

const MODEL_CONNECTION_ID_RE = /^mc-[a-f0-9]{32}$/;
const MODEL_CONNECTION_FILE_RE = /^mc-[a-f0-9]{32}\.json$/;
const MODEL_CONNECTIONS_PATH_RE = /^\/api\/model-connections(?:\/([^/]+)(\/test)?)?$/;
const MODEL_INFERENCE_PATH_RE = /^\/api\/model-inference\/(mc-[a-f0-9]{32})\/([^/]+)\/chat\/completions$/;
const MODEL_BEARER_TOKEN_RE = /^Bearer [a-f0-9]{64}$/;

export interface ModelConnection {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly hasApiKey: boolean;
}
interface StoredConnection {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly credential?: string;
}
export class ModelConnectionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function invalid(message: string): never {
  throw new ModelConnectionError(400, "INVALID_MODEL_CONNECTION", message);
}
function metadata(c: StoredConnection): ModelConnection {
  return {
    id: c.id,
    name: c.name,
    baseUrl: c.baseUrl,
    modelId: c.modelId,
    hasApiKey: Boolean(c.credential),
  };
}
function storageDir(dir: string): string {
  const base = join(dir, "model-connections");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const info = lstatSync(base);
  if (
    !info.isDirectory() ||
    (info.mode & 0o077) !== 0 ||
    (process.getuid && info.uid !== process.getuid())
  ) {
    throw new ModelConnectionError(
      500,
      "UNSAFE_PROFILE_STORAGE",
      "Model connection storage must be a private directory owned by the host user.",
    );
  }
  return base;
}
function recordPath(dir: string, id: string) {
  if (!MODEL_CONNECTION_ID_RE.test(id))
    throw new ModelConnectionError(
      404,
      "MODEL_CONNECTION_NOT_FOUND",
      "Model connection not found.",
    );
  return join(storageDir(dir), id + ".json");
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return invalid("Expected a JSON object.");
  return value as Record<string, unknown>;
}
function field(value: unknown, name: string, max: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    Array.from(value).some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  )
    return invalid("Invalid " + name + ".");
  return value.trim();
}
function isLoopback(host: string) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    h === "::1" ||
    (isIP(h) === 4 && h.startsWith("127.")) ||
    h === "::ffff:127.0.0.1"
  );
}
function privateHost(raw: string) {
  const h = raw.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    isLoopback(h) ||
    h === "localhost" ||
    h.endsWith(".local") ||
    h.endsWith(".lan") ||
    h.endsWith(".home.arpa") ||
    h.endsWith(".ts.net")
  )
    return true;
  if (isIP(h) === 4) {
    const [a, b] = h.split(".").map(Number);
    return (
      a === 10 ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b !== undefined && b >= 64 && b < 128)
    );
  }
  return isIP(h) === 6
    ? /^(fc|fd|fe[89ab])/.test(h)
    : /^[a-z][a-z0-9-]*$/.test(h);
}
function endpoint(raw: unknown, keyed: boolean) {
  const value = field(raw, "base URL", 2048);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid("Enter an absolute HTTP or HTTPS base URL.");
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[{}\\]/.test(value)
  )
    return invalid(
      "The base URL cannot contain credentials, a query, a fragment, or substitutions.",
    );
  if (
    url.protocol !== "https:" &&
    !(
      url.protocol === "http:" &&
      (keyed ? isLoopback(url.hostname) : privateHost(url.hostname))
    )
  ) {
    return invalid(
      keyed
        ? "Use HTTPS for a keyed model, or a literal loopback address on the host."
        : "Use HTTPS or a local network HTTP endpoint.",
    );
  }
  return url.href.replace(/\/+$/, "");
}
function stored(dir: string, id: string): StoredConnection {
  const path = recordPath(dir, id);
  if (!existsSync(path))
    throw new ModelConnectionError(
      404,
      "MODEL_CONNECTION_NOT_FOUND",
      "Model connection not found.",
    );
  const st = lstatSync(path);
  if (!st.isFile() || (st.mode & 0o077) !== 0)
    throw new ModelConnectionError(
      500,
      "UNSAFE_PROFILE_STORAGE",
      "Model connection file is not private.",
    );
  const raw = object(JSON.parse(readFileSync(path, "utf8")));
  if (
    raw.id !== id ||
    typeof raw.name !== "string" ||
    typeof raw.modelId !== "string" ||
    typeof raw.baseUrl !== "string" ||
    (raw.credential !== undefined &&
      (typeof raw.credential !== "string" ||
        !/^key-[a-f0-9]{32}$/.test(raw.credential)))
  ) {
    throw new ModelConnectionError(
      500,
      "INVALID_PROFILE_STORAGE",
      "Could not read model connection metadata.",
    );
  }
  return {
    id,
    name: raw.name,
    baseUrl: raw.baseUrl,
    modelId: raw.modelId,
    ...(typeof raw.credential === "string"
      ? { credential: raw.credential }
      : {}),
  };
}
export function getModelConnection(dir: string, id: string): ModelConnection {
  return metadata(stored(dir, id));
}
function keychain(
  ref: string,
  op: "read" | "delete" | "save",
  value?: string,
): string {
  if (process.platform !== "darwin")
    throw new ModelConnectionError(
      422,
      "KEYCHAIN_UNAVAILABLE",
      "Saving provider keys requires the host macOS Keychain.",
    );
  const service = "com.vibemux.model-connection";
  const args =
    op === "save"
      ? ["-i"]
      : [
          op === "read" ? "find-generic-password" : "delete-generic-password",
          "-a",
          ref,
          "-s",
          service,
          ...(op === "read" ? ["-w"] : []),
        ];
  const input =
    op === "save"
      ? "add-generic-password -a " +
        ref +
        " -s " +
        service +
        " -X " +
        Buffer.from(value ?? "").toString("hex") +
        "\n"
      : undefined;
  const result = spawnSync("/usr/bin/security", args, {
    input,
    encoding: "utf8",
    timeout: 10000,
    maxBuffer: 32768,
    env: { PATH: "/usr/bin:/bin" },
  });
  if (
    result.status !== 0 ||
    (op === "save" && /SecKeychain|error:|usage:/i.test(result.stderr))
  )
    throw new ModelConnectionError(
      503,
      "KEYCHAIN_UNAVAILABLE",
      "The host could not access the provider key in macOS Keychain.",
    );
  return op === "read" ? result.stdout.trimEnd() : "";
}

interface ModelSessionGrant {
  readonly connectionId: string;
  readonly token: string;
  readonly lifetime: AbortController;
}
const runtimes = new Map<
  string,
  { port: number; tokens: Map<string, ModelSessionGrant> }
>();
export function registerModelInferencePort(
  dataDir: string,
  port: number,
): void {
  runtimes.set(dataDir, { port, tokens: new Map() });
}
export function unregisterModelInferencePort(
  dataDir: string,
  port: number,
): void {
  const runtime = runtimes.get(dataDir);
  if (runtime?.port !== port) return;
  for (const grant of runtime.tokens.values()) grant.lifetime.abort();
  runtimes.delete(dataDir);
}
export function releaseModelSession(dataDir: string, sessionId: string): void {
  const sessions = runtimes.get(dataDir)?.tokens;
  sessions?.get(sessionId)?.lifetime.abort();
  sessions?.delete(sessionId);
}
function revokeConnection(dataDir: string, id: string) {
  const runtime = runtimes.get(dataDir);
  if (!runtime) return;
  for (const [session, grant] of runtime.tokens)
    if (grant.connectionId === id) releaseModelSession(dataDir, session);
}
export function prepareOpenCodeConnection(
  dataDir: string,
  id: string,
  sessionId: string = randomUUID(),
): { env: Record<string, string>; model: string } {
  const c = stored(dataDir, id);
  let url = c.baseUrl;
  let apiKey: string | undefined;
  if (c.credential) {
    const runtime = runtimes.get(dataDir);
    if (!runtime)
      throw new ModelConnectionError(
        503,
        "MODEL_BRIDGE_UNAVAILABLE",
        "The local model bridge is unavailable.",
      );
    apiKey = randomBytes(32).toString("hex");
    releaseModelSession(dataDir, sessionId);
    runtime.tokens.set(sessionId, {
      connectionId: id,
      token: apiKey,
      lifetime: new AbortController(),
    });
    url =
      "http://127.0.0.1:" +
      String(runtime.port) +
      "/api/model-inference/" +
      id +
      "/" +
      encodeURIComponent(sessionId);
  }
  const provider = "vibemux-" + c.id;
  const model = provider + "/selected";
  const config = {
    model,
    small_model: model,
    providers: {
      [provider]: {
        name: c.name,
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: url, ...(apiKey ? { apiKey } : {}) },
        models: { selected: { modelID: c.modelId, name: c.modelId } },
      },
    },
  };
  return { model, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) } };
}

interface HttpHelpers {
  readonly isLoopback: (req: IncomingMessage) => { readonly ok: boolean };
  readonly read: (
    req: IncomingMessage,
    maxBytes: number,
  ) => Promise<Record<string, unknown>>;
  readonly send: (res: ServerResponse, status: number, body: unknown) => void;
}
function saveConnection(
  dir: string,
  old: StoredConnection | undefined,
  body: Record<string, unknown>,
  secure: boolean,
) {
  if (
    Object.keys(body).some(
      (k) => !["name", "baseUrl", "modelId", "apiKey"].includes(k),
    )
  )
    return invalid("Unknown model connection field.");
  const name = field(body.name ?? old?.name, "connection name", 100);
  const modelId = field(body.modelId ?? old?.modelId, "model ID", 240);
  if (/[{}]/.test(name + modelId))
    return invalid(
      "Names and model IDs cannot contain configuration substitutions.",
    );
  const key = body.apiKey;
  if (
    key !== undefined &&
    (typeof key !== "string" || key.length > 4096 || /[^\x21-\x7e]/.test(key))
  )
    return invalid("Enter a valid API key.");
  if (key && !secure)
    throw new ModelConnectionError(
      403,
      "SECURE_KEY_TRANSPORT_REQUIRED",
      "Set the key on the Mac or use an HTTPS connection to the host.",
    );
  const baseUrl = endpoint(
    body.baseUrl ?? old?.baseUrl,
    key === undefined ? Boolean(old?.credential) : Boolean(key),
  );
  if (old?.credential && baseUrl !== old.baseUrl && key === undefined)
    return invalid(
      "Re-enter the key or clear it explicitly when changing the endpoint.",
    );
  const id = old?.id ?? "mc-" + randomUUID().replaceAll("-", "");
  const nextRef =
    key === undefined
      ? old?.credential
      : key
        ? "key-" + randomUUID().replaceAll("-", "")
        : undefined;
  const result = {
    id,
    name,
    modelId,
    baseUrl,
    ...(nextRef ? { credential: nextRef } : {}),
  };
  const path = recordPath(dir, id);
  const staging = path + "." + randomUUID() + ".tmp";
  if (nextRef && key) keychain(nextRef, "save", key);
  try {
    writeFileSync(staging, JSON.stringify(result), { flag: "wx", mode: 0o600 });
    renameSync(staging, path);
  } catch (error) {
    if (nextRef && key) keychain(nextRef, "delete");
    throw error;
  } finally {
    rmSync(staging, { force: true });
  }
  if (old?.credential && old.credential !== nextRef)
    keychain(old.credential, "delete");
  revokeConnection(dir, id);
  return metadata(result);
}
function endpointHeaders(connection: StoredConnection) {
  return connection.credential
    ? { Authorization: "Bearer " + keychain(connection.credential, "read") }
    : {};
}
async function checkModel(connection: StoredConnection): Promise<void> {
  const signal = AbortSignal.timeout(9000);
  const headers = endpointHeaders(connection);
  let listing: unknown;
  try {
    const upstream = await fetch(connection.baseUrl + "/models", {
      headers,
      redirect: "error",
      signal,
    });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      throw new Error();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of upstream.body as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > 1024 * 1024) throw new Error();
      chunks.push(chunk);
    }
    listing = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ModelConnectionError(
      502,
      "MODEL_LIST_UNAVAILABLE",
      "Could not read the endpoint’s models list. Check its address and credentials.",
    );
  }
  if (
    !listing ||
    typeof listing !== "object" ||
    !("data" in listing) ||
    !Array.isArray(listing.data) ||
    !listing.data.some(
      (item: unknown) =>
        item &&
        typeof item === "object" &&
        "id" in item &&
        item.id === connection.modelId,
    )
  ) {
    throw new ModelConnectionError(
      422,
      "MODEL_NOT_LISTED",
      "The endpoint did not list the configured model ID.",
    );
  }
}
export async function routeModelConnections(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  dir: string,
  http: HttpHelpers,
): Promise<boolean> {
  const match = MODEL_CONNECTIONS_PATH_RE.exec(path);
  if (!match) return false;
  const id = match[1];
  try {
    if (req.method === "GET" && !id) {
      const connections = readdirSync(storageDir(dir))
        .filter((f) => MODEL_CONNECTION_FILE_RE.test(f))
        .map((f) => getModelConnection(dir, f.slice(0, -5)))
        .sort((a, b) => a.name.localeCompare(b.name));
      http.send(res, 200, { connections });
    } else if (req.method === "POST" && id && match[2]) {
      const c = stored(dir, id);
      await checkModel(c);
      http.send(res, 200, { ok: true, modelId: c.modelId });
    } else if (
      (req.method === "POST" && !id) ||
      (req.method === "PATCH" && id && !match[2])
    ) {
      const body = await http.read(req, 16 * 1024);
      const secure =
        (req.socket instanceof TLSSocket && req.socket.encrypted) ||
        http.isLoopback(req).ok;
      const connection = saveConnection(
        dir,
        id ? stored(dir, id) : undefined,
        body,
        secure,
      );
      http.send(res, id ? 200 : 201, { connection });
    } else if (req.method === "DELETE" && id && !match[2]) {
      const c = stored(dir, id);
      if (c.credential) keychain(c.credential, "delete");
      rmSync(recordPath(dir, id));
      revokeConnection(dir, id);
      http.send(res, 200, { ok: true });
    } else {
      http.send(res, 405, {
        error: "Unsupported model connection operation.",
        code: "METHOD_NOT_ALLOWED",
      });
    }
  } catch (error) {
    if (error instanceof ModelConnectionError)
      http.send(res, error.status, { error: error.message, code: error.code });
    else throw error;
  }
  return true;
}

export async function routeModelInference(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  dir: string,
  http: HttpHelpers,
): Promise<boolean> {
  const match = MODEL_INFERENCE_PATH_RE.exec(path);
  if (!match) return false;
  const id = match[1] ?? "";
  let sessionId: string;
  try {
    sessionId = decodeURIComponent(match[2] ?? "");
  } catch {
    http.send(res, 403, { error: "Model session authorization required." });
    return true;
  }
  const grant = runtimes.get(dir)?.tokens.get(sessionId);
  const expected = grant?.connectionId === id ? grant.token : undefined;
  const token = req.headers.authorization;
  if (
    req.method !== "POST" ||
    !http.isLoopback(req).ok ||
    !grant ||
    !expected ||
    typeof token !== "string" ||
    token.length !== 7 + expected.length ||
    !MODEL_BEARER_TOKEN_RE.test(token) ||
    !timingSafeEqual(Buffer.from(token.slice(7)), Buffer.from(expected))
  ) {
    http.send(res, 403, { error: "Model session authorization required." });
    return true;
  }
  const controller = new AbortController();
  const disconnect = () => controller.abort();
  res.once("close", disconnect);
  try {
    const body = await http.read(req, 16 * 1024 * 1024);
    const c = stored(dir, id);
    if (body.model !== c.modelId || !c.credential)
      throw new ModelConnectionError(
        403,
        "MODEL_MISMATCH",
        "The request does not match this connection.",
      );
    const upstream = await fetch(c.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...endpointHeaders(c) },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.any([
        controller.signal,
        grant.lifetime.signal,
        AbortSignal.timeout(15 * 60 * 1000),
      ]),
    });
    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel();
      http.send(res, upstream.ok ? 502 : upstream.status, {
        error: "The configured model endpoint rejected the request.",
      });
    } else {
      res.writeHead(200, {
        "Content-Type": upstream.headers
          .get("content-type")
          ?.includes("text/event-stream")
          ? "text/event-stream"
          : "application/json",
        "Cache-Control": "no-store",
      });
      let totalBytes = 0;
      const byteLimit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          totalBytes += chunk.byteLength;
          if (totalBytes > 64 * 1024 * 1024)
            done(new Error("Model output exceeded the configured limit."));
          else done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(upstream.body), byteLimit, res);
    }
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      http.send(
        res,
        error instanceof ModelConnectionError ? error.status : 502,
        {
          error:
            error instanceof ModelConnectionError
              ? error.message
              : "The configured model endpoint is unavailable.",
        },
      );
    }
  } finally {
    res.off("close", disconnect);
  }
  return true;
}
