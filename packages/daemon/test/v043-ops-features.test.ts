// spec/core/ops.md, "Story: Enforce zero-token gate scripts, zero-secret-egress MCP auth proxy, undo-close grace buffer, keep-awake release, and bounded always-resume"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  AlwaysResumeWatchdog,
  DevServerScanner,
  FairStreamScheduler,
  KeepAwakeGuard,
  PromptCacheTracker,
  collectDescendantPids,
  detectAutoResumeCondition,
  evaluateAutomationGate,
  handleMcpJsonRpc,
  parseLsofListenOutput,
  parsePsOutput,
  sanitizePtyEnv,
  startDaemonServer,
  type KeepAwakeProcessHandle,
  type RunningDaemonServer,
  type SessionStreamEvent,
} from "../src/index.vibe";

const tempDirs: string[] = [];
const daemonServers: RunningDaemonServer[] = [];
const rawServers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitUntil(check: () => Promise<boolean> | boolean, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await Effect.runPromise(Effect.sleep(Duration.millis(30)));
  }
  return false;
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

describe("Zero-Token Pre-Flight gateScript (spec/core/ops.md)", () => {
  it("skips LLM turn with 0 tokens on empty exit-0 stdout, persists VIBEMUX_GATE_STATE_FILE, and strips VIBEMUX_TOKEN", async () => {
    const dataDir = makeTempDir("vibemux-gate-data-");
    const repoDir = makeTempDir("vibemux-gate-repo-");
    const prevToken = process.env.VIBEMUX_TOKEN;
    process.env.VIBEMUX_TOKEN = "top-secret-admin-token-do-not-leak";
    try {
      const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0, harnessesOverride: [] });
      daemonServers.push(running);
      await running.daemon.registerProject({ id: "gate-proj", name: "Gate Proj", rootPath: repoDir });

      const stateScript = [
        'if [ -f "$VIBEMUX_GATE_STATE_FILE" ]; then',
        "  exit 0",
        "fi",
        'printf "seen\\n" > "$VIBEMUX_GATE_STATE_FILE"',
        'echo "change-detected:$VIBEMUX_TOKEN"',
      ].join("\n");

      const setRes = await fetch(`${running.url}/api/automations/nightly-check/gate`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "gate-proj", gateScript: stateScript }),
      });
      expect(setRes.status).toBe(200);
      const setJson = (await setRes.json()) as { readonly ok: true; readonly gate: { readonly stateFile: string } };
      expect(setJson.ok).toBe(true);

      const firstTest = await fetch(`${running.url}/api/automations/nightly-check/gate/test`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "gate-proj", gateScript: stateScript }),
      });
      expect(firstTest.status).toBe(200);
      const firstBody = (await firstTest.json()) as {
        readonly result: {
          readonly decision: string;
          readonly outcome: string;
          readonly skipped: boolean;
          readonly stdout: string;
          readonly stateFile: string;
        };
      };
      expect(firstBody.result.decision).toBe("pass");
      expect(firstBody.result.outcome).toBe("passed");
      expect(firstBody.result.skipped).toBe(false);
      expect(firstBody.result.stdout).toBe("change-detected:");
      expect(firstBody.result.stdout).not.toContain("top-secret-admin-token-do-not-leak");
      expect(existsSync(firstBody.result.stateFile)).toBe(true);
      expect(readFileSync(firstBody.result.stateFile, "utf8").trim()).toBe("seen");

      const secondFire = await fetch(`${running.url}/api/automations/nightly-check/fire`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "gate-proj", occurrence: Date.now() }),
      });
      expect(secondFire.status).toBe(200);
      const secondBody = (await secondFire.json()) as {
        readonly queued: boolean;
        readonly skipped: boolean;
        readonly outcome: string;
        readonly tokensUsed: number;
      };
      expect(secondBody.queued).toBe(false);
      expect(secondBody.skipped).toBe(true);
      expect(secondBody.outcome).toBe("skipped_by_gate");
      expect(secondBody.tokensUsed).toBe(0);

      const snap = await running.daemon.getSnapshot();
      expect(snap.audit.some((entry) => entry.kind === "automations.skipped_by_gate")).toBe(true);

      const errEval = await evaluateAutomationGate(repoDir, "err-check", "echo fail >&2; exit 2", {
        gateStateDir: join(dataDir, "automation-gates"),
      });
      expect(errEval.decision).toBe("error");
      expect(errEval.outcome).toBe("gate_error");
      expect(errEval.skipped).toBe(true);
      expect(errEval.tokensUsed).toBe(0);
    } finally {
      if (prevToken === undefined) delete process.env.VIBEMUX_TOKEN;
      else process.env.VIBEMUX_TOKEN = prevToken;
    }
  });
});

describe("Centralized MCP Auth Proxy (/mcp/up/:name) (spec/core/ops.md)", () => {
  it("injects server-side Bearer headers without exposing raw tokens in snapshots, API responses, or PTY envs", async () => {
    const dataDir = makeTempDir("vibemux-mcp-proxy-");
    const observedHeaders: { authorization?: string; custom?: string; body?: string }[] = [];
    const upstream = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        observedHeaders.push({
          authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
          custom: typeof req.headers["x-tenant"] === "string" ? req.headers["x-tenant"] : undefined,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true, tools: ["search"] } }));
      });
    });
    rawServers.push(upstream);
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", () => resolve()));
    const upstreamPort = (upstream.address() as AddressInfo).port;

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: "daemon-admin-secret-token-xyz",
      harnessesOverride: [],
    });
    daemonServers.push(running);

    const rawSecret = "oauth-super-secret-token-xyz123456";
    const regRes = await fetch(`${running.url}/api/mcp/upstreams`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer daemon-admin-secret-token-xyz",
      },
      body: JSON.stringify({
        name: "github-mcp",
        targetUrl: `http://127.0.0.1:${String(upstreamPort)}/mcp`,
        authType: "bearer",
        token: rawSecret,
        headers: { "X-Tenant": "acme-lab" },
      }),
    });
    expect(regRes.status).toBe(201);
    const regText = await regRes.text();
    expect(regText).not.toContain(rawSecret);
    const regJson = JSON.parse(regText) as {
      readonly ok: true;
      readonly upstream: {
        readonly name: string;
        readonly hasSecret: boolean;
        readonly secretRedacted: string;
        readonly proxyUrl: string;
      };
    };
    expect(regJson.upstream.hasSecret).toBe(true);
    expect(regJson.upstream.secretRedacted).toBe("mcp:redacted");
    expect(regJson.upstream.proxyUrl).toContain("/mcp/up/github-mcp");

    const fileMode = statSync(running.daemon.mcpAuthProxy.filePath).mode & 0o777;
    expect(fileMode).toBe(0o600);

    const listRes = await fetch(`${running.url}/api/mcp/upstreams`);
    expect(await listRes.text()).not.toContain(rawSecret);

    const snapRes = await fetch(`${running.url}/api/snapshot`);
    expect(await snapRes.text()).not.toContain(rawSecret);

    const forgedRes = await fetch(`${running.url}/mcp/up/github-mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer forged-client-header-must-fail",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(forgedRes.status).toBe(401);

    const proxyRes = await fetch(`${running.url}/mcp/up/github-mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer daemon-admin-secret-token-xyz",
        "x-tenant": "forged-tenant",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(proxyRes.status).toBe(200);
    const proxyJson = (await proxyRes.json()) as { readonly result: { readonly ok: boolean } };
    expect(proxyJson.result.ok).toBe(true);
    expect(observedHeaders).toHaveLength(1);
    expect(observedHeaders[0]?.authorization).toBe(`Bearer ${rawSecret}`);
    expect(observedHeaders[0]?.authorization).not.toContain("daemon-admin-secret-token-xyz");
    expect(observedHeaders[0]?.custom).toBe("acme-lab");

    const loopbackNoAuthRes = await fetch(`${running.url}/mcp/up/github-mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    expect(loopbackNoAuthRes.status).toBe(200);
    expect(observedHeaders).toHaveLength(2);
    expect(observedHeaders[1]?.authorization).toBe(`Bearer ${rawSecret}`);

    const sanitized = sanitizePtyEnv(
      { PATH: "/usr/bin", VIBEMUX_MCP_SECRET_GITHUB: rawSecret },
      "claude",
      undefined,
      "sess-1",
      "proj-1",
      undefined,
      running.url,
    );
    expect(sanitized.VIBEMUX_MCP_SECRET_GITHUB).toBeUndefined();
    expect(sanitized.VIBEMUX_MCP_PROXY_BASE).toBe(`${running.url}/mcp/up`);

    const delRes = await fetch(`${running.url}/api/mcp/upstreams/github-mcp`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const afterDel = await fetch(`${running.url}/mcp/up/github-mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(afterDel.status).toBe(404);
  });
});

describe("Prompt Cache Countdown, Always-Resume Watchdog, and Keep-Awake Guard", () => {
  it("tracks warm -> cooling (<2m) -> cold TTL transitions with rebuild warnings", () => {
    let nowMs = 1_000_000;
    const tracker = new PromptCacheTracker({
      defaultTtlMs: 300_000,
      coolingThresholdMs: 120_000,
      now: () => nowMs,
    });
    expect(tracker.getStatus("s1", "claude").state).toBe("unknown");

    const warm = tracker.recordActivity("s1", "claude", {
      usage: { inputTokens: 12_000, outputTokens: 0, totalTokens: 42_000, cachedInputTokens: 30_000 },
    });
    expect(warm.state).toBe("warm");
    expect(warm.remainingSec).toBe(300);
    expect(warm.coldRebuildWarning).toBeNull();
    expect(warm.estimatedContextTokens).toBe(42_000);

    nowMs += 200_000;
    const cooling = tracker.getStatus("s1", "claude");
    expect(cooling.state).toBe("cooling");
    expect(cooling.remainingSec).toBe(100);
    expect(cooling.coldRebuildWarning).toContain("cooling");

    nowMs += 120_000;
    const cold = tracker.getStatus("s1", "claude");
    expect(cold.state).toBe("cold");
    expect(cold.remainingMs).toBe(0);
    expect(cold.coldRebuildWarning).toContain("cold");
    expect(cold.estimatedColdCostUsd).toBeGreaterThan(0);
  });

  it("detects API 5xx & usage-limit resets and triggers bounded auto-resume only when enabled", async () => {
    expect(detectAutoResumeCondition("HTTP 503 Service Unavailable").kind).toBe("api_5xx");
    expect(detectAutoResumeCondition("You hit your 5-hour usage limit. Try again in 2 minutes.").kind).toBe(
      "usage_limit_reset",
    );
    expect(detectAutoResumeCondition("All tests passed cleanly.").detected).toBe(false);

    const resumedCalls: string[] = [];
    const watchdog = new AlwaysResumeWatchdog({
      baseBackoffMs: 25,
      defaultMaxAttempts: 2,
      onResume: (sid, kind) => {
        resumedCalls.push(`${sid}:${kind}`);
        return Promise.resolve();
      },
    });
    expect(watchdog.inspectOutput("s-off", "HTTP 500 Internal Server Error")).toBeNull();

    watchdog.configure("s-on", true, 2);
    const sched1 = watchdog.inspectOutput("s-on", "API 503 overloaded_error", 25);
    expect(sched1?.status).toBe("scheduled");
    expect(await waitUntil(() => resumedCalls.length === 1, 1500)).toBe(true);
    expect(resumedCalls[0]).toBe("s-on:api_5xx");

    watchdog.inspectOutput("s-on", "Usage limit reached. Retry-After: 1", 25);
    expect(await waitUntil(() => resumedCalls.length === 2, 1500)).toBe(true);
    expect(resumedCalls[1]).toBe("s-on:usage_limit_reset");

    const exhausted = watchdog.inspectOutput("s-on", "HTTP 502 Bad Gateway", 25);
    expect(exhausted?.status).toBe("exhausted");
    watchdog.dispose();
  });

  it("acquires caffeinate -i while working or waiting and releases cleanly on idle or dispose", () => {
    const spawned: { bin: string; args: readonly string[]; killed: boolean }[] = [];
    const guard = new KeepAwakeGuard({
      enabled: true,
      platform: "darwin",
      caffeinatePath: "/usr/bin/caffeinate",
      spawner: (bin, args): KeepAwakeProcessHandle => {
        const rec = { bin, args, killed: false };
        spawned.push(rec);
        return {
          pid: 42424,
          get killed() {
            return rec.killed;
          },
          kill: () => {
            rec.killed = true;
            return true;
          },
        };
      },
    });

    expect(guard.getStatus().active).toBe(false);
    const workingStatus = guard.updateActivity(1, 0);
    expect(workingStatus.active).toBe(true);
    expect(workingStatus.pid).toBe(42424);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.args.slice(0, 2)).toEqual(["-i", "-w"]);

    const waitOnly = guard.updateActivity(0, 1);
    expect(waitOnly.active).toBe(true);
    expect(spawned).toHaveLength(1);

    const idle = guard.updateActivity(0, 0);
    expect(idle.active).toBe(false);
    expect(spawned[0]?.killed).toBe(true);
    guard.dispose();
  });
});

describe("Dev Servers, notifyOnCompletion, Child Alerts, Undo-Close Grace Timer, and Fair Stream Polish", () => {
  it("parses PID trees and lsof listening ports and filters blocked ports cleanly", async () => {
    const procs = parsePsOutput("100 1 zsh\n101 100 node\n102 101 vite\n200 1 other\n");
    const tree = collectDescendantPids(100, procs);
    expect([...tree].sort((a, b) => a - b)).toEqual([100, 101, 102]);

    const sockets = parseLsofListenOutput(
      ["p102", "cvite", "n127.0.0.1:5173", "p101", "cnode", "n*:4390", "p200", "cother", "n127.0.0.1:3000"].join("\n"),
    );
    const scanner = new DevServerScanner({
      scanRaw: () => Promise.resolve({ processes: procs, sockets }),
      resolveTailscaleHost: () => "100.64.0.10",
    });
    const found = await scanner.detectForSession(100, new Set([4390]), true);
    expect(found).toHaveLength(1);
    expect(found[0]?.port).toBe(5173);
    expect(found[0]?.url).toBe("http://127.0.0.1:5173");
    expect(found[0]?.tailscaleUrl).toBe("http://100.64.0.10:5173");
    expect(found[0]?.proxyPath).toBe("/preview/5173/");
    expect(found[0]?.command).toBe("vite");
  });

  it("auto-detects a real listening TCP dev server spawned inside a session via /api/sessions/:id/dev-servers", async () => {
    const dataDir = makeTempDir("vibemux-devsrv-live-data-");
    const repoDir = makeTempDir("vibemux-devsrv-live-repo-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0, harnessesOverride: [] });
    daemonServers.push(running);
    await running.daemon.registerProject({ id: "devsrv-proj", name: "DevSrv", rootPath: repoDir });

    await running.daemon.spawnSession({
      id: "devsrv-child",
      projectId: "devsrv-proj",
      harness: "shell",
      command: process.execPath,
      args: [
        "-e",
        'const http=require("http");const s=http.createServer((_,r)=>{r.end("ok")});s.listen(0,"127.0.0.1",()=>console.log("PORT="+s.address().port));setInterval(()=>{},10000);',
      ],
      usePty: false,
    });

    let detectedPort = 0;
    const ready = await waitUntil(async () => {
      const cap = await running.daemon.captureSession("devsrv-child");
      const m = /PORT=(\d+)/.exec(cap.text);
      if (m?.[1]) {
        detectedPort = Number.parseInt(m[1], 10);
        return true;
      }
      return false;
    }, 5000);
    expect(ready).toBe(true);
    expect(detectedPort).toBeGreaterThan(1024);

    let servers: readonly { readonly port: number; readonly url: string }[] = [];
    const foundLive = await waitUntil(async () => {
      const res = await fetch(`${running.url}/api/sessions/devsrv-child/dev-servers`);
      if (res.status !== 200) return false;
      const json = (await res.json()) as { readonly devServers: readonly { readonly port: number; readonly url: string }[] };
      servers = json.devServers;
      return servers.some((s) => s.port === detectedPort);
    }, 4000);
    expect(foundLive).toBe(true);
    expect(servers.some((s) => s.port === detectedPort && s.url === `http://127.0.0.1:${String(detectedPort)}`)).toBe(true);
  });

  it("supports undo-close grace timer keeping PTY alive, root protection, always-resume API, and child alert/completion bubbling", async () => {
    const dataDir = makeTempDir("vibemux-ops-e2e-data-");
    const repoDir = makeTempDir("vibemux-ops-e2e-repo-");
    const fakeCaffeinateKills: number[] = [];
    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [],
      undoCloseGraceMsOverride: 250,
      keepAwakePlatform: "darwin",
      keepAwakeCaffeinatePath: "/usr/bin/caffeinate",
      keepAwakeSpawner: (): KeepAwakeProcessHandle => {
        let killed = false;
        return {
          pid: 55555,
          get killed() {
            return killed;
          },
          kill: () => {
            if (!killed) fakeCaffeinateKills.push(1);
            killed = true;
            return true;
          },
        };
      },
    });
    daemonServers.push(running);
    await running.daemon.registerProject({ id: "ops-proj", name: "Ops Proj", rootPath: repoDir });

    const rootDel = await fetch(`${running.url}/api/sessions/ops-proj`, { method: "DELETE" });
    expect(rootDel.status).toBe(409);

    const spawned = await running.daemon.spawnSession({
      id: "child-undo",
      projectId: "ops-proj",
      harness: "shell",
      command: "/bin/sh",
      args: ["-c", "sleep 30"],
      usePty: false,
      notifyOnCompletion: true,
      alwaysResume: true,
    });
    expect(spawned.alive).toBe(true);
    expect(spawned.alwaysResume).toBe(true);
    expect(spawned.notifyOnCompletion).toBe(true);
    const originalPid = spawned.pid;
    expect(originalPid).not.toBeNull();

    running.daemon.statusEngine.applyStructuredState(
      "child-undo",
      { state: "blocked", kind: "permission", title: "Approve edit", msg: "Needs approval" },
      "ops-proj",
    );
    const listBefore = (await (await fetch(`${running.url}/api/sessions`)).json()) as {
      readonly sessions: readonly {
        readonly id: string;
        readonly blockedChildCount?: number;
        readonly childAlerts?: readonly { readonly childSessionId: string }[];
        readonly promptCache?: { readonly state: string };
      }[];
      readonly undoCloseBuffer: readonly unknown[];
      readonly keepAwake: { readonly enabled: boolean };
    };
    const rootSess = listBefore.sessions.find((s) => s.id === "ops-proj");
    expect(rootSess?.blockedChildCount).toBe(1);
    expect(rootSess?.childAlerts?.[0]?.childSessionId).toBe("child-undo");
    expect(listBefore.keepAwake.enabled).toBe(true);

    const delRes = await fetch(`${running.url}/api/sessions/child-undo`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as {
      readonly ok: true;
      readonly pendingClose: boolean;
      readonly undoClose: { readonly sessionId: string; readonly ptyAlive: boolean };
    };
    expect(delBody.pendingClose).toBe(true);
    expect(delBody.undoClose.ptyAlive).toBe(true);

    const listDuringUndo = (await (await fetch(`${running.url}/api/sessions`)).json()) as {
      readonly sessions: readonly { readonly id: string }[];
      readonly undoCloseBuffer: readonly { readonly sessionId: string; readonly ptyAlive: boolean }[];
    };
    expect(listDuringUndo.sessions.some((s) => s.id === "child-undo")).toBe(false);
    expect(listDuringUndo.undoCloseBuffer.some((e) => e.sessionId === "child-undo" && e.ptyAlive)).toBe(true);

    const undoRes = await fetch(`${running.url}/api/sessions/child-undo/undo-close`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(undoRes.status).toBe(200);
    const undoBody = (await undoRes.json()) as {
      readonly restored: true;
      readonly session: { readonly id: string; readonly pid: number | null; readonly alive: boolean };
    };
    expect(undoBody.restored).toBe(true);
    expect(undoBody.session.alive).toBe(true);
    expect(undoBody.session.pid).toBe(originalPid);

    const mcpSpawnRes = await handleMcpJsonRpc(running.daemon, {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "vibemux_spawn",
        arguments: {
          projectId: "ops-proj",
          harness: "shell",
          notifyOnCompletion: true,
        },
      },
    });
    expect(mcpSpawnRes?.error).toBeUndefined();

    const quickChild = await running.daemon.spawnSession({
      id: "child-fast-notify",
      projectId: "ops-proj",
      harness: "shell",
      command: "/bin/sh",
      args: ["-c", "echo done-fast"],
      usePty: false,
      notifyOnCompletion: true,
    });
    expect(quickChild.notifyOnCompletion).toBe(true);
    expect(
      await waitUntil(async () => {
        const snap = await running.daemon.getSnapshot();
        return snap.audit.some(
          (a) => a.kind === "session.notify_completion" && a.summary.includes("child-fast-notify"),
        );
      }, 3000),
    ).toBe(true);

    const delExpire = await fetch(`${running.url}/api/sessions/child-undo`, { method: "DELETE" });
    expect(delExpire.status).toBe(200);
    expect(
      await waitUntil(() => {
        const entries = running.daemon.listUndoCloseEntries();
        const sess = running.daemon.store.getSession("child-undo");
        return entries.length === 0 && sess?.archived === true;
      }, 2000),
    ).toBe(true);

    const expiredUndo = await fetch(`${running.url}/api/sessions/child-undo/undo-close`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(expiredUndo.status).toBe(404);
  });

  it("preserves PTY geometry when secondary viewers detach and schedules noisy streams fairly", async () => {
    const dataDir = makeTempDir("vibemux-herdr-pty-");
    const repoDir = makeTempDir("vibemux-herdr-repo-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0, harnessesOverride: [] });
    daemonServers.push(running);
    await running.daemon.registerProject({ id: "geo-proj", name: "Geo Proj", rootPath: repoDir });
    await running.daemon.spawnSession({
      id: "geo-sess",
      projectId: "geo-proj",
      harness: "shell",
      command: "/bin/sh",
      args: ["-c", "sleep 20"],
      cols: 140,
      rows: 42,
      usePty: false,
    });

    const detachViewer = running.daemon.registerSessionStreamClient("geo-sess", "secondary-watcher");
    const beforeCtrl = (await running.daemon.listSessions()).find((s) => s.id === "geo-sess")?.control;
    expect(beforeCtrl?.hostCols).toBe(140);
    expect(beforeCtrl?.hostRows).toBe(42);
    expect(beforeCtrl?.activeCols).toBe(140);
    expect(beforeCtrl?.activeRows).toBe(42);
    expect(beforeCtrl?.viewerCount).toBe(1);
    detachViewer();
    const afterCtrl = (await running.daemon.listSessions()).find((s) => s.id === "geo-sess")?.control;
    expect(afterCtrl?.hostCols).toBe(140);
    expect(afterCtrl?.hostRows).toBe(42);
    expect(afterCtrl?.activeCols).toBe(140);
    expect(afterCtrl?.activeRows).toBe(42);
    expect(afterCtrl?.viewerCount).toBe(0);

    const emitted: { sessionId: string; event: SessionStreamEvent }[] = [];
    const scheduler = new FairStreamScheduler({
      quantumMs: 50,
      maxCharsPerQuantum: 256,
      maxBufferedChars: 1024,
      onEmit: (sessionId, event) => emitted.push({ sessionId, event }),
    });
    scheduler.enqueue("noisy", {
      seq: 1,
      text: "X".repeat(2048),
      oscState: "working",
      status: "working",
      oscMessage: "",
    });
    scheduler.enqueue("interactive", {
      seq: 1,
      text: "hello-prompt>",
      oscState: "idle",
      status: "idle",
      oscMessage: "",
    });
    scheduler.drainQuantum();
    expect(emitted).toHaveLength(2);
    expect(emitted.some((e) => e.sessionId === "interactive" && e.event.text === "hello-prompt>")).toBe(true);
    const noisyFirst = emitted.find((e) => e.sessionId === "noisy");
    expect(noisyFirst?.event.text).toContain("throttled");
    expect(scheduler.pendingChars("noisy")).toBeGreaterThan(0);
    expect(scheduler.pendingChars("interactive")).toBe(0);
    scheduler.dispose();
  });
});
