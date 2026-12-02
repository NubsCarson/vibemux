// spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"; spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"; spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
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
