// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  HerdrBridge,
  assertLoopbackHexLocalUrl,
  discoverHexLocalApi,
  isValidHerdrIdentifier,
  probeHexLocalService,
  processTextWithHexLocalHttp,
  startDaemonServer,
  type HerdrCommandRunner,
  type HexCommandRunner,
  type RunningDaemonServer,
} from "../src/index.vibe";

const tempDirs: string[] = [];
const daemonServers: RunningDaemonServer[] = [];
const rawServers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockHttpServer(
  handler: RequestListener,
): Promise<{ readonly server: Server; readonly url: string }> {
  const server = createServer(handler);
  rawServers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${String(addr.port)}` };
}

afterEach(async () => {
  while (daemonServers.length > 0) {
    const srv = daemonServers.pop();
    if (srv) await srv.close();
  }
  while (rawServers.length > 0) {
    const srv = rawServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        srv.closeAllConnections();
      });
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Optional HerdrBridge (hc) (Standalone Safe + Mocked execFile)", () => {
  it("validates identifiers strictly and degrades gracefully when hc is absent or stopped", async () => {
    expect(isValidHerdrIdentifier("t7")).toBe(true);
    expect(isValidHerdrIdentifier("vps/t12")).toBe(true);
    expect(isValidHerdrIdentifier("pane_1:main")).toBe(true);
    expect(isValidHerdrIdentifier("--flag")).toBe(false);
    expect(isValidHerdrIdentifier("../escape")).toBe(false);
    expect(isValidHerdrIdentifier("t7; rm -rf /")).toBe(false);
    expect(isValidHerdrIdentifier("")).toBe(false);

    const absent = new HerdrBridge({ binaryPath: null });
    expect(await absent.getStatus()).toEqual({ available: false, running: false, binaryPath: null });
    expect(await absent.listSessions()).toEqual({
      available: false,
      running: false,
      binaryPath: null,
      sessions: [],
      panes: [],
    });
    expect((await absent.capturePane("t7")).available).toBe(false);
    expect((await absent.sendToPane("t7", "hello")).available).toBe(false);

    const stopped = new HerdrBridge({
      binaryPath: "/mock/bin/hc",
      runner: (_bin, args) => {
        if (args[0] === "--version") {
          return Promise.resolve({ stdout: "hc 0.1.23\n", stderr: "", exitCode: 0 });
        }
        return Promise.resolve({ stdout: "", stderr: "core not running", exitCode: 1 });
      },
    });
    const stoppedStatus = await stopped.getStatus();
    expect(stoppedStatus).toMatchObject({
      available: true,
      running: false,
      binaryPath: "/mock/bin/hc",
      version: "0.1.23",
    });
  });

  it("parses hc server status, flat terminals + nested spaces/tabs/panes, capture, and send over safe execFile args", async () => {
    const calls: { readonly bin: string; readonly args: readonly string[] }[] = [];
    const mockRunner: HerdrCommandRunner = (bin, args) => {
      calls.push({ bin, args });
      if (args[0] === "server" && args[1] === "status") {
        return Promise.resolve({
          stdout: JSON.stringify({
            core: { id: "core-abc", name: "mac-studio" },
            version: "0.1.23",
            pid: 4242,
            uptime_ms: 91_000,
            live: 2,
            finished: 1,
          }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "ls") {
        return Promise.resolve({
          stdout: JSON.stringify({
            hidden_finished: 1,
            terminals: [
              {
                address: "t1",
                name: "review",
                cwd: "/tmp/repo",
                state: "live",
                status: { state: "blocked", msg: "Approve deploy?" },
                foreground: { pid: 5001, name: "claude", cwd: "/tmp/repo/pkg" },
                labels: { space: "vibemux", tab: "agents" },
              },
              {
                address: "t2",
                name: "tests",
                cwd: "/tmp/repo",
                state: "live",
                status: { state: "working" },
                argv: ["pnpm", "test"],
                labels: { space: "vibemux", tab: "agents" },
              },
            ],
          }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "read") {
        return Promise.resolve({
          stdout: JSON.stringify({
            text: "output line\nANTHROPIC_API_KEY=sk-ant-api03-1234567890abcdefghijklmnop\n",
            complete: true,
            how: "screen",
          }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "send") {
        return Promise.resolve({
          stdout: JSON.stringify({ turn: 7, started: true, status: "working" }),
          stderr: "",
          exitCode: 0,
        });
      }
      return Promise.resolve({ stdout: "", stderr: "unexpected command", exitCode: 1 });
    };

    const bridge = new HerdrBridge({ binaryPath: "/mock/bin/hc", runner: mockRunner });
    const status = await bridge.getStatus();
    expect(status).toMatchObject({
      available: true,
      running: true,
      binaryPath: "/mock/bin/hc",
      version: "0.1.23",
      sessionCount: 2,
      coreId: "core-abc",
      coreName: "mac-studio",
      pid: 4242,
      finishedCount: 1,
    });

    const listed = await bridge.listSessions();
    expect(listed.available).toBe(true);
    expect(listed.running).toBe(true);
    expect(listed.hiddenFinished).toBe(1);
    expect(listed.panes).toHaveLength(2);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]).toMatchObject({
      id: "vibemux",
      status: "blocked",
      tabCount: 1,
      paneCount: 2,
    });
    expect(listed.sessions[0]?.tabs[0]).toMatchObject({
      label: "agents",
      paneCount: 2,
    });

    const captured = await bridge.capturePane("t1", 120);
    expect(captured.ok).toBe(true);
    expect(captured.complete).toBe(true);
    expect(captured.how).toBe("screen");
    expect(captured.text).not.toContain("sk-ant-api03-1234567890abcdefghijklmnop");

    const sent = await bridge.sendToPane("t1", "--continue-with-fix", { force: true });
    expect(sent).toMatchObject({
      ok: true,
      available: true,
      running: true,
      paneId: "t1",
      submitted: true,
      turn: 7,
      started: true,
      status: "working",
    });

    const badCapture = await bridge.capturePane("--inject");
    expect(badCapture.ok).toBe(false);
    expect(badCapture.error).toBe("Invalid Herdr pane identifier");

    const badSend = await bridge.sendToPane("t1", "hello", { submit: false });
    expect(badSend.ok).toBe(false);

    expect(calls.map((c) => c.args)).toEqual([
      ["server", "status", "--json"],
      ["ls", "--json"],
      ["read", "--json", "--lines", "120", "t1"],
      ["send", "--json", "--force", "--", "t1", "--continue-with-fix"],
    ]);

    const nestedBridge = new HerdrBridge({
      binaryPath: "/mock/bin/hc",
      runner: () =>
        Promise.resolve({
          stdout: JSON.stringify({
            spaces: [
              {
                id: "sp-1",
                name: "Backend",
                tabs: [
                  {
                    id: "tab-1",
                    title: "API",
                    panes: [{ id: "p-1", title: "server", status: "idle", cwd: "/srv/api" }],
                  },
                ],
              },
            ],
          }),
          stderr: "",
          exitCode: 0,
        }),
    });
    const nested = await nestedBridge.listSessions();
    expect(nested.sessions[0]).toMatchObject({
      id: "sp-1",
      label: "Backend",
      tabCount: 1,
      paneCount: 1,
      status: "idle",
      cwd: "/srv/api",
    });
    expect(nested.panes[0]?.id).toBe("p-1");
  });

  it("exposes /api/herdr/status, /api/herdr/sessions, /api/herdr/panes/:id/capture and /send on daemon HTTP server", async () => {
    const dataDir = makeTempDir("vibemux-herdr-http-");
    const mockRunner: HerdrCommandRunner = (_bin, args) => {
      if (args[0] === "server") {
        return Promise.resolve({
          stdout: JSON.stringify({ version: "0.1.23", live: 1, finished: 0, pid: 99, uptime_ms: 1000 }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "ls") {
        return Promise.resolve({
          stdout: JSON.stringify({
            terminals: [{ address: "t7", name: "worker", state: "live", status: { state: "idle" }, cwd: "/tmp" }],
          }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "read") {
        return Promise.resolve({
          stdout: JSON.stringify({ text: "hello from hc pane", complete: true, how: "screen" }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "send") {
        return Promise.resolve({
          stdout: JSON.stringify({ turn: 3, started: true, status: "working" }),
          stderr: "",
          exitCode: 0,
        });
      }
      return Promise.resolve({ stdout: "", stderr: "unexpected", exitCode: 1 });
    };

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [],
      herdrBinary: "/mock/bin/hc",
      herdrRunner: mockRunner,
      hexBinary: null,
      hexLocalApiUrl: null,
    });
    daemonServers.push(running);

    const statusRes = await fetch(`${running.url}/api/herdr/status`);
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toMatchObject({
      ok: true,
      available: true,
      running: true,
      binaryPath: "/mock/bin/hc",
      version: "0.1.23",
      sessionCount: 1,
    });

    const listRes = await fetch(`${running.url}/api/herdr/sessions`);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({
      ok: true,
      available: true,
      running: true,
      panes: [{ id: "t7", name: "worker", status: "idle" }],
    });

    const capRes = await fetch(`${running.url}/api/herdr/panes/t7/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lines: 50 }),
    });
    expect(capRes.status).toBe(200);
    expect(await capRes.json()).toMatchObject({ ok: true, paneId: "t7", text: "hello from hc pane" });

    const sendRes = await fetch(`${running.url}/api/herdr/panes/t7/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "run tests" }),
    });
    expect(sendRes.status).toBe(200);
    expect(await sendRes.json()).toMatchObject({ ok: true, paneId: "t7", submitted: true, turn: 3 });

    const badRes = await fetch(`${running.url}/api/herdr/panes/--evil/capture`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(badRes.status).toBe(400);
  });
});

describe("Hex v3.8.1 Local HTTP POST /processing & hex mcp Compatibility", () => {
  it("enforces loopback-only URLs, refuses symlink discovery files, and probes hex mcp + local HTTP health", async () => {
    expect(() => assertLoopbackHexLocalUrl("http://169.254.169.254:8080")).toThrow(/non-loopback/i);
    expect(() => assertLoopbackHexLocalUrl("https://127.0.0.1:8080")).toThrow(/loopback http:/i);
    expect(assertLoopbackHexLocalUrl("http://127.0.0.1:48123")).toBe("http://127.0.0.1:48123");

    const dir = makeTempDir("vibemux-hex-discovery-");
    const realFile = join(dir, "real-local-api.json");
    const symFile = join(dir, "sym-local-api.json");
    writeFileSync(realFile, JSON.stringify({ port: 48123, token: "hex-secret-token-xyz", version: "3.8.1" }), "utf8");
    symlinkSync(realFile, symFile);

    expect(discoverHexLocalApi({ localApiFile: symFile })).toBeNull();
    const discovered = discoverHexLocalApi({ localApiFile: realFile });
    expect(discovered).toMatchObject({
      url: "http://127.0.0.1:48123",
      token: "hex-secret-token-xyz",
      source: "file",
      version: "3.8.1",
    });

    let processingMode = "ok";
    const mockHex = await startMockHttpServer((req, res) => {
      if (req.headers.authorization !== "Bearer hex-token-381") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return;
      }
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, version: "3.8.1", processing: true }));
        return;
      }
      if (req.method === "POST" && req.url === "/processing") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          if (processingMode === "queue-full") {
            res.writeHead(429, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: "queue-full" }));
            return;
          }
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { readonly text: string };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ processed: `HEX381: ${body.text.toUpperCase()}` }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const mockHexRunner: HexCommandRunner = (_bin, args) => {
      if (args[0] === "--version") {
        return Promise.resolve({ stdout: "hex 3.8.1\n", stderr: "", exitCode: 0 });
      }
      if (args[0] === "mcp" && args[1] === "--help") {
        return Promise.resolve({ stdout: "Serve recorded meetings to agents over MCP\n", stderr: "", exitCode: 0 });
      }
      return Promise.resolve({ stdout: "", stderr: "unknown", exitCode: 1 });
    };

    const probe = await probeHexLocalService({
      binaryPath: "/mock/bin/hex",
      runner: mockHexRunner,
      localApiUrl: mockHex.url,
      localApiToken: "hex-token-381",
    });
    expect(probe).toEqual({
      binaryAvailable: true,
      binaryPath: "/mock/bin/hex",
      version: "3.8.1",
      mcpAvailable: true,
      localApiAvailable: true,
      localApiUrl: mockHex.url,
      processingAvailable: true,
    });
    expect(JSON.stringify(probe)).not.toContain("hex-token-381");

    const okProc = await processTextWithHexLocalHttp(
      { text: "deploy vibemux", mode: "global", appOrProject: "vibemux" },
      { localApiUrl: mockHex.url, localApiToken: "hex-token-381" },
    );
    expect(okProc).toMatchObject({
      ok: true,
      usedHex: true,
      fallback: false,
      engine: "hex-local-http",
      text: "HEX381: DEPLOY VIBEMUX",
      statusCode: 200,
    });

    processingMode = "queue-full";
    const busyProc = await processTextWithHexLocalHttp(
      { text: "deploy vibemux" },
      { localApiUrl: mockHex.url, localApiToken: "hex-token-381" },
    );
    expect(busyProc).toMatchObject({
      ok: false,
      usedHex: false,
      fallback: true,
      engine: "fallback",
      statusCode: 429,
      text: "deploy vibemux",
    });

    const offlineProbe = await probeHexLocalService({
      binaryPath: null,
      localApiUrl: null,
      localApiFile: null,
    });
    expect(offlineProbe).toEqual({
      binaryAvailable: false,
      binaryPath: null,
      mcpAvailable: false,
      localApiAvailable: false,
      localApiUrl: null,
      processingAvailable: false,
    });
  });

  it("integrates Hex v3.8.1 health & POST /api/voice/processing with graceful local fallback on daemon HTTP server", async () => {
    const dataDir = makeTempDir("vibemux-hex-http-");
    let hexOnline = true;
    const mockHex = await startMockHttpServer((req, res) => {
      if (!hexOnline) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "offline" }));
        return;
      }
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, version: "3.8.1", processing: true }));
        return;
      }
      if (req.method === "POST" && req.url === "/processing") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { readonly text: string };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ processed: `Cleaned: ${body.text}` }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const mockHexRunner: HexCommandRunner = (_bin, args) => {
      if (args[0] === "--version") return Promise.resolve({ stdout: "hex 3.8.1\n", stderr: "", exitCode: 0 });
      if (args[0] === "mcp") return Promise.resolve({ stdout: "MCP help\n", stderr: "", exitCode: 0 });
      return Promise.resolve({ stdout: "", stderr: "", exitCode: 1 });
    };

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [],
      blueboxUrl: "http://127.0.0.1:1",
      herdrBinary: null,
      hexBinary: "/mock/bin/hex",
      hexRunner: mockHexRunner,
      hexLocalApiUrl: mockHex.url,
    });
    daemonServers.push(running);

    const healthRes = await fetch(`${running.url}/api/voice/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      available: false,
      hex: {
        binaryAvailable: true,
        version: "3.8.1",
        mcpAvailable: true,
        localApiAvailable: true,
        processingAvailable: true,
      },
    });

    const procOnline = await fetch(`${running.url}/api/voice/processing`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "ship vibe mux" }),
    });
    expect(procOnline.status).toBe(200);
    expect(await procOnline.json()).toMatchObject({
      ok: true,
      usedHex: true,
      fallback: false,
      engine: "hex-local-http",
      text: "Cleaned: ship vibe mux",
    });

    await fetch(`${running.url}/api/voice/config`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cleanupRules: [{ find: "vibe mux", replace: "vibemux" }] }),
    });
    hexOnline = false;
    const procFallback = await fetch(`${running.url}/api/voice/processing`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "ship vibe mux" }),
    });
    expect(procFallback.status).toBe(200);
    expect(await procFallback.json()).toMatchObject({
      ok: true,
      usedHex: false,
      fallback: true,
      engine: "local-fallback",
      text: "ship vibemux",
    });
  });
});
