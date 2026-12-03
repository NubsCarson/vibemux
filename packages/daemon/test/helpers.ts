// spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"; spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"; spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import { Duration, Effect } from "effect";

const tempDirs: string[] = [];

/** @throws {never} */
export function joinPath(...parts: readonly string[]): string {
  return join(...parts);
}

export function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

/** @throws {never} */
export function cleanupTempDirs(): void {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        continue;
      }
    }
  }
}

export function makeDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true });
}

/** @throws {never} */
export function fileExists(targetPath: string): boolean {
  return existsSync(targetPath);
}

export function fileMode(targetPath: string): number {
  return statSync(targetPath).mode & 0o777;
}

export function writeTestFile(filePath: string, content: string): void {
  writeFileSync(filePath, content, "utf8");
}

export function writeExecutableScript(filePath: string, content: string): void {
  writeFileSync(filePath, content, { encoding: "utf8", mode: 0o755 });
  chmodSync(filePath, 0o755);
}

export function createTestSymlink(target: string, linkPath: string): void {
  symlinkSync(target, linkPath);
}

export function writeLargeTestFile(filePath: string, sizeBytes: number): void {
  writeFileSync(filePath, Buffer.alloc(sizeBytes, 0x41));
}

export function readTestFile(filePath: string): string {
  return readFileSync(filePath, "utf8");
}

export function removeTestPath(targetPath: string): void {
  rmSync(targetPath, { recursive: true, force: true });
}

export function runGitCommand(cwd: string, args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const res = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "vibemux-test",
      GIT_AUTHOR_EMAIL: "test@vibemux.local",
      GIT_COMMITTER_NAME: "vibemux-test",
      GIT_COMMITTER_EMAIL: "test@vibemux.local",
    },
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

export function initGitRepo(repoDir: string): void {
  mkdirSync(repoDir, { recursive: true });
  const init = runGitCommand(repoDir, ["init", "-b", "develop"]);
  if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`);
  writeFileSync(join(repoDir, "README.md"), "# test repo\n", "utf8");
  const add = runGitCommand(repoDir, ["add", "README.md"]);
  if (add.status !== 0) throw new Error(`git add failed: ${add.stderr}`);
  const commit = runGitCommand(repoDir, ["commit", "-m", "initial commit"]);
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);
}

export function corruptMachineStateInDb(dbPath: string, machineName: string, rawJson: string): void {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare("INSERT OR REPLACE INTO machine_states (name, state_json, updated_at) VALUES (?, ?, ?)").run(
      machineName,
      rawJson,
      Date.now(),
    );
  } finally {
    db.close();
  }
}

export async function waitForCondition(predicate: () => Promise<boolean> | boolean, timeoutMs = 5000, stepMs = 40): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await Effect.runPromise(Effect.sleep(Duration.millis(stepMs)));
  }
  if (!(await predicate())) {
    throw new Error(`Condition not met within ${String(timeoutMs)}ms`);
  }
}

export function rawHttpRequest(options: {
  readonly port: number;
  readonly method: string;
  readonly path: string;
  readonly headers?: Record<string, string>;
  readonly body?: string | Buffer;
}): Promise<{ readonly status: number; readonly headers: Record<string, string | string[] | undefined>; readonly body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolveReq({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", rejectReq);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

export function makeOversizedPayload(sizeBytes: number): Buffer {
  return Buffer.alloc(sizeBytes, 0x61);
}

export async function fetchHttp(
  url: string,
  options?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  },
): Promise<{
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly text: string;
  readonly json: unknown;
}> {
  const initHeaders: Record<string, string> = { ...(options?.headers ?? {}) };
  let body: string | undefined;
  if (options?.body !== undefined) {
    if (typeof options.body === "string") {
      body = options.body;
    } else {
      body = JSON.stringify(options.body);
      if (!Object.keys(initHeaders).some((k) => k.toLowerCase() === "content-type")) {
        initHeaders["content-type"] = "application/json";
      }
    }
  }
  const res = await fetch(url, {
    method: options?.method ?? "GET",
    headers: initHeaders,
    ...(body !== undefined ? { body } : {}),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text.length > 0 ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    json = undefined;
  }
  const headers: Record<string, string> = {};
  res.headers.forEach((val, key) => {
    headers[key.toLowerCase()] = val;
  });
  return { status: res.status, headers, text, json };
}

export async function readSseUntil(
  url: string,
  needle: string,
  options?: {
    readonly headers?: Record<string, string>;
    readonly onConnected?: () => Promise<void>;
    readonly timeoutMs?: number;
  },
): Promise<{ readonly status: number; readonly headers: Record<string, string>; readonly log: string }> {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: options?.headers,
    signal: controller.signal,
  });
  const headers: Record<string, string> = {};
  res.headers.forEach((val, key) => {
    headers[key.toLowerCase()] = val;
  });
  if (res.status !== 200 || !res.body) {
    const bodyText = await res.text();
    return { status: res.status, headers, log: bodyText };
  }
  const reader = res.body.getReader();
  let log = "";
  const readLoop = (async () => {
    const decoder = new TextDecoder();
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (part.value instanceof Uint8Array) {
          log += decoder.decode(part.value, { stream: true });
        }
        if (log.includes(needle)) {
          controller.abort();
          break;
        }
      }
    } catch {
      return;
    }
  })();
  if (options?.onConnected) {
    await options.onConnected();
  }
  await waitForCondition(() => log.includes(needle), options?.timeoutMs ?? 5000);
  controller.abort();
  await readLoop;
  return { status: res.status, headers, log };
}

export function createStdioStreams(): {
  readonly input: PassThrough;
  readonly output: PassThrough;
  readonly getOutput: () => string;
} {
  const input = new PassThrough();
  const output = new PassThrough();
  let data = "";
  output.on("data", (chunk: Buffer) => {
    data += chunk.toString("utf8");
  });
  return {
    input,
    output,
    getOutput: () => data,
  };
}

export function withEnvVar<T>(key: string, value: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env[key];
  process.env[key] = value;
  return fn().finally(() => {
    if (prev === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = prev;
    }
  });
}

/** @throws {never} */
export function concatBuffersToUtf8(chunks: readonly Buffer[]): string {
  return Buffer.concat(chunks).toString("utf8");
}

/** @throws {never} */
export function bufferToUtf8(buf: Buffer | undefined): string | undefined {
  return buf?.toString("utf8");
}

export async function startMockHealthServer(
  routes: Readonly<Record<string, { readonly status: number; readonly body: unknown }>>,
): Promise<{ readonly url: string; readonly port: number; readonly close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const hit = routes[pathname];
    if (!hit) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "not found" }));
      return;
    }
    res.writeHead(hit.status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(hit.body));
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

/** @throws {never} */
export function makeEmptyBuffer(): Buffer {
  return Buffer.alloc(0);
}

/** @throws {never} */
export function bufferSliceAscii(buf: Buffer, start: number, end: number): string {
  return buf.subarray(start, end).toString("ascii");
}

/** @throws {never} */
export function decodeBase64SliceAscii(rawBase64: string, start: number, end: number): string {
  return Buffer.from(rawBase64, "base64").subarray(start, end).toString("ascii");
}

/** @throws {never} */
export function makeMinimalWavBuffer(sampleCount = 160): Buffer {
  const dataSize = sampleCount * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(16000, 24);
  buf.writeUInt32LE(32000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

export async function fetchBinaryHttp(
  url: string,
  options?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string | Buffer | Record<string, unknown>;
  },
): Promise<{
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly bytes: Buffer;
  readonly text: string;
  readonly json: unknown;
}> {
  const initHeaders: Record<string, string> = { ...(options?.headers ?? {}) };
  let body: string | Uint8Array<ArrayBuffer> | undefined;
  if (options?.body !== undefined) {
    if (Buffer.isBuffer(options.body)) {
      body = new Uint8Array(options.body);
    } else if (typeof options.body === "string") {
      body = options.body;
    } else {
      body = JSON.stringify(options.body);
      if (!Object.keys(initHeaders).some((k) => k.toLowerCase() === "content-type")) {
        initHeaders["content-type"] = "application/json";
      }
    }
  }
  const res = await fetch(url, {
    method: options?.method ?? "GET",
    headers: initHeaders,
    ...(body !== undefined ? { body } : {}),
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("utf8");
  let json: unknown;
  try {
    json = text.length > 0 ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    json = undefined;
  }
  const headers: Record<string, string> = {};
  res.headers.forEach((val, key) => {
    headers[key.toLowerCase()] = val;
  });
  return { status: res.status, headers, bytes, text, json };
}

export interface RecordedBlueboxVoiceRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly bodyBytes: number;
  readonly jsonBody?: Record<string, unknown>;
}

export async function startMockBlueboxVoiceServer(options?: {
  readonly transcriptText?: string;
}): Promise<{
  readonly url: string;
  readonly port: number;
  readonly wavBytes: Buffer;
  readonly requests: readonly RecordedBlueboxVoiceRequest[];
  readonly close: () => Promise<void>;
}> {
  const wavBytes = makeMinimalWavBuffer(240);
  const requests: RecordedBlueboxVoiceRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = parsedUrl.pathname;
      const method = req.method ?? "GET";
      let jsonBody: Record<string, unknown> | undefined;
      if ((req.headers["content-type"] ?? "").includes("application/json") && body.length > 0) {
        try {
          const parsed: unknown = JSON.parse(body.toString("utf8"));
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            jsonBody = parsed as Record<string, unknown>;
          }
        } catch {
          jsonBody = undefined;
        }
      }
      requests.push({
        method,
        url: req.url ?? "/",
        headers: { ...req.headers },
        bodyBytes: body.length,
        ...(jsonBody !== undefined ? { jsonBody } : {}),
      });

      if (method === "GET" && pathname === "/health") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            ok: true,
            service: "bluebox",
            version: "0.1.0",
            daemonStatus: "DaemonReady",
            posture: "Supervised",
          }),
        );
        return;
      }

      if (method === "GET" && pathname === "/voices") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            data: [
              {
                id: "af_heart",
                name: "Heart",
                description: "Warm American English female voice",
                language: "en-US",
                engine: "EngineParadee",
                cloned: false,
              },
              {
                id: "am_michael",
                name: "Michael",
                description: "Crisp American English male voice",
                language: "en-US",
                engine: "EngineKokoro",
                cloned: false,
              },
            ],
          }),
        );
        return;
      }

      if (method === "POST" && pathname === "/tts/bytes") {
        const voiceObj =
          jsonBody && typeof jsonBody.voice === "object" && jsonBody.voice !== null
            ? (jsonBody.voice as Record<string, unknown>)
            : {};
        const voiceId = typeof voiceObj.id === "string" ? voiceObj.id : "af_heart";
        const modelId = typeof jsonBody?.model_id === "string" ? jsonBody.model_id : "paradee-8m";
        const engine = modelId === "kokoro-82m" ? "EngineKokoro" : "EngineParadee";
        res.writeHead(200, {
          "content-type": "audio/wav",
          "content-length": String(wavBytes.length),
          "x-bluebox-engine": engine,
          "x-bluebox-voice-id": voiceId,
          "x-bluebox-latency-ms": "42.5",
        });
        res.end(wavBytes);
        return;
      }

      if (method === "POST" && pathname === "/stt/transcribe") {
        const model = parsedUrl.searchParams.get("model") ?? "phonon-2";
        const language = parsedUrl.searchParams.get("language") ?? "en";
        const engine = model === "parakeet-v3" ? "SttParakeetV3" : "SttPhonon2";
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            text: options?.transcriptText ?? "Build succeeded sk-ant-secretvalue1234567890",
            duration: 1.92,
            language,
            engine,
            latencyMs: 161.67,
            isFinal: true,
          }),
        );
        return;
      }

      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    wavBytes,
    requests,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

export async function withPrependedPath<T>(binDir: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.PATH;
  process.env.PATH = prev ? `${binDir}:${prev}` : binDir;
  try {
    return await fn();
  } finally {
    if (prev === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = prev;
    }
  }
}

export async function reserveClosedLoopbackPort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolveReady) => {
    probe.listen(0, "127.0.0.1", () => resolveReady());
  });
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolveClosed) => {
    probe.close(() => resolveClosed());
  });
  return port;
}

export interface MockRemoteAskRequest {
  readonly method: string;
  readonly path: string;
  readonly authorization?: string;
  readonly body?: Record<string, unknown>;
}

export interface MockRemoteAskServer {
  readonly port: number;
  readonly url: string;
  readonly requests: MockRemoteAskRequest[];
  readonly close: () => Promise<void>;
}

export async function startMockRemoteAskServer(options?: {
  readonly status?: number;
  readonly responseText?: string;
}): Promise<MockRemoteAskServer> {
  const requests: MockRemoteAskRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let parsedBody: Record<string, unknown> | undefined;
      if (raw.trim().length > 0) {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            parsedBody = parsed as Record<string, unknown>;
          }
        } catch {
          parsedBody = undefined;
        }
      }
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      const authorization = typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
      requests.push({
        method: req.method ?? "GET",
        path: pathname,
        ...(authorization !== undefined ? { authorization } : {}),
        ...(parsedBody !== undefined ? { body: parsedBody } : {}),
      });
      const status = options?.status ?? 200;
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      if (status >= 400) {
        res.end(JSON.stringify({ error: options?.responseText ?? "remote failure" }));
        return;
      }
      const targetHarnessStr = typeof parsedBody?.targetHarness === "string" ? parsedBody.targetHarness : "";
      const promptStr = typeof parsedBody?.prompt === "string" ? parsedBody.prompt : "";
      res.end(
        JSON.stringify({
          ok: true,
          response: options?.responseText ?? `remote-ok:${targetHarnessStr}:${promptStr}`,
        }),
      );
    });
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

export async function startMockAntigravityLsServer(
  conversations: readonly Record<string, unknown>[],
  expectedCsrf: string,
): Promise<{ readonly address: string; readonly close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const csrf = req.headers["x-antigravity-csrf-token"];
      if (req.url === "/product.v1.ConversationService/ListConversations" && csrf === expectedCsrf) {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ conversations }));
        return;
      }
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "forbidden" }));
    });
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    address: `127.0.0.1:${String(port)}`,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

export function makeMinimalPngBuffer(): Buffer {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
    0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

export function bufferToBase64(buf: Buffer): string {
  return buf.toString("base64");
}

export function utf8ToBase64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

/** @throws {never} */
export function nodeExecPath(): string {
  return process.execPath;
}

export function buffersEqual(a: Buffer, b: Buffer): boolean {
  return a.equals(b);
}

export interface MockWebhookRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly rawBody: string;
  readonly jsonBody?: Record<string, unknown>;
}

export interface MockWebhookServer {
  readonly port: number;
  readonly url: string;
  readonly requests: MockWebhookRequest[];
  readonly close: () => Promise<void>;
}

export async function startMockWebhookServer(): Promise<MockWebhookServer> {
  const requests: MockWebhookRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let jsonBody: Record<string, unknown> | undefined;
      if (rawBody.trim().length > 0) {
        try {
          const parsed: unknown = JSON.parse(rawBody);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            jsonBody = parsed as Record<string, unknown>;
          }
        } catch {
          jsonBody = undefined;
        }
      }
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") headers[k.toLowerCase()] = v;
      }
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      requests.push({
        method: req.method ?? "POST",
        path: pathname,
        headers,
        rawBody,
        ...(jsonBody !== undefined ? { jsonBody } : {}),
      });
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

export interface MockPeerServer {
  readonly port: number;
  readonly url: string;
  readonly expectedCode: string;
  readonly issuedToken: string;
  readonly healthAuthHeaders: string[];
  readonly askAuthHeaders: string[];
  readonly askPrompts: string[];
  readonly close: () => Promise<void>;
}

export async function startMockPeerServer(options?: {
  readonly expectedCode?: string;
  readonly issuedToken?: string;
}): Promise<MockPeerServer> {
  const expectedCode = options?.expectedCode ?? "PAIR-CODE-WAVE-D";
  const issuedToken = options?.issuedToken ?? "vbm_peer_secret_987654321";
  const healthAuthHeaders: string[] = [];
  const askAuthHeaders: string[] = [];
  const askPrompts: string[] = [];

  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const authHeader = typeof req.headers.authorization === "string" ? req.headers.authorization : "";

    if (req.method === "GET" && pathname === "/api/health") {
      healthAuthHeaders.push(authHeader);
      if (authHeader !== `Bearer ${issuedToken}`) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "vibemux-daemon",
          detectedClis: ["claude", "node", "git"],
        }),
      );
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let body: Record<string, unknown> = {};
      if (rawBody.trim().length > 0) {
        try {
          const parsed: unknown = JSON.parse(rawBody);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>;
          }
        } catch {
          body = {};
        }
      }

      if (req.method === "POST" && pathname === "/api/pairing/redeem") {
        if (body.code !== expectedCode) {
          res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Invalid pairing code" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            token: issuedToken,
            expiresAt: null,
            label: typeof body.label === "string" ? body.label : "peer",
          }),
        );
        return;
      }

      if (req.method === "POST" && pathname === "/api/ask") {
        askAuthHeaders.push(authHeader);
        if (authHeader !== `Bearer ${issuedToken}`) {
          res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
          return;
        }
        const prompt = typeof body.prompt === "string" ? body.prompt : "";
        askPrompts.push(prompt);
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, response: `PEER_MAC_AUTH_OK:${prompt}` }));
        return;
      }

      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: "Not found" }));
    });
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${String(port)}`,
    expectedCode,
    issuedToken,
    healthAuthHeaders,
    askAuthHeaders,
    askPrompts,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

export function readNodeSecretFromDb(dataDir: string, nodeId: string): string | undefined {
  const db = new DatabaseSync(join(dataDir, "vibemux.db"));
  try {
    const row = db.prepare("SELECT bearer_token FROM node_secrets WHERE node_id = ?").get(nodeId) as
      | { readonly bearer_token?: unknown }
      | undefined;
    return typeof row?.bearer_token === "string" ? row.bearer_token : undefined;
  } finally {
    db.close();
  }
}
