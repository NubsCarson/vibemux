// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"; spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"; spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"; spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFileSync, spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Readable } from "node:stream";
import { sleepMs, startDaemonServer } from "@vibemux/daemon";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildAuthHeaders, isLoopbackDaemonUrl, readLoopbackAdminToken } from "../src/client.ts";
import {
  DETACH_KEY_BYTE,
  parseSseChunkFrames,
  resolveAttachTerminalSize,
  splitInputOnDetachKey,
} from "../src/commands/attach-pty.ts";
import { commands, runCli, type CliIo } from "../src/index.ts";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const mainPath = path.resolve(import.meta.dirname, "../src/main.ts");

function createRecorder(): { readonly io: CliIo; readonly out: () => string; readonly err: () => string } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      writeOut: (text) => {
        stdout.push(text);
      },
      writeErr: (text) => {
        stderr.push(text);
      },
    },
    out: () => stdout.join(""),
    err: () => stderr.join(""),
  };
}

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.chmodSync(dir, 0o700);
  return dir;
}

function pauseMs(ms: number): Promise<void> {
  return sleepMs(ms);
}

async function runJson<T = Record<string, unknown>>(
  argv: readonly string[],
  cwd = repoRoot,
): Promise<{
  readonly code: number;
  readonly payload: { readonly ok: boolean; readonly command?: string; readonly data?: T; readonly error?: string };
  readonly err: string;
}> {
  const rec = createRecorder();
  const code = await runCli({
    argv: [...argv, "--json"],
    commands,
    rootDir: repoRoot,
    cwd,
    io: rec.io,
  });
  const payload = JSON.parse(rec.out()) as {
    readonly ok: boolean;
    readonly command?: string;
    readonly data?: T;
    readonly error?: string;
  };
  return { code, payload, err: rec.err() };
}

async function readFirstJsonObject(child: ChildProcessByStdio<null, Readable, Readable>): Promise<unknown> {
  let text = "";
  for await (const chunk of child.stdout) {
    text += String(chunk);
    if (text.trimEnd().endsWith("}")) {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        continue;
      }
    }
  }
  throw new Error(`Child exited before emitting JSON: ${text}`);
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Vibemux Test",
      GIT_AUTHOR_EMAIL: "test@vibemux.dev",
      GIT_COMMITTER_NAME: "Vibemux Test",
      GIT_COMMITTER_EMAIL: "test@vibemux.dev",
    },
  });
}

describe('vibemux JSON CLI (spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival")', () => {
  const prevVibemuxHome = process.env.VIBEMUX_HOME;
  let isolatedVibemuxHome: string | undefined;

  beforeAll(() => {
    isolatedVibemuxHome = makeTempDir("vibemux-cli-isolated-home-");
    process.env.VIBEMUX_HOME = isolatedVibemuxHome;
  });

  afterAll(() => {
    if (prevVibemuxHome === undefined) {
      delete process.env.VIBEMUX_HOME;
    } else {
      process.env.VIBEMUX_HOME = prevVibemuxHome;
    }
    if (isolatedVibemuxHome && fs.existsSync(isolatedVibemuxHome)) {
      fs.rmSync(isolatedVibemuxHome, { recursive: true, force: true });
    }
  });

  test("daemon start, health, status, and stop manage structured daemon.pid and SIGTERM cleanly", async () => {
    const dataDir = makeTempDir("vibemux-cli-daemon-");
    const child = spawn(
      process.execPath,
      [mainPath, "daemon", "start", "--host", "127.0.0.1", "--port", "0", "--data-dir", dataDir, "--json"],
      { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
    );
    try {
      const started = (await readFirstJsonObject(child)) as {
        readonly ok: boolean;
        readonly command: string;
        readonly data: {
          readonly pid: number;
          readonly port: number;
          readonly url: string;
          readonly pidFile: string;
        };
      };
      expect(started.ok).toBe(true);
      expect(started.command).toBe("daemon");
      expect(started.data.port).toBeGreaterThan(0);
      const pidRecord = JSON.parse(fs.readFileSync(started.data.pidFile, "utf8")) as {
        readonly pid: number;
        readonly host: string;
        readonly port: number;
        readonly startedAt: number;
      };
      expect(pidRecord.pid).toBe(started.data.pid);
      expect(pidRecord.host).toBe("127.0.0.1");
      expect(pidRecord.port).toBe(started.data.port);
      expect(pidRecord.startedAt).toBeGreaterThan(0);

      const health = await runJson<{ readonly ok: boolean; readonly service: string }>([
        "daemon",
        "health",
        "--url",
        started.data.url,
      ]);
      expect(health.code).toBe(0);
      expect(health.payload.ok).toBe(true);
      expect(health.payload.data?.service).toBe("vibemux-daemon");

      const status = await runJson<{ readonly running: boolean; readonly pidFromFile: number | null }>([
        "daemon",
        "status",
        "--url",
        started.data.url,
        "--data-dir",
        dataDir,
      ]);
      expect(status.code).toBe(0);
      expect(status.payload.data?.running).toBe(true);
      expect(status.payload.data?.pidFromFile).toBe(started.data.pid);

      const exitPromise = once(child, "exit");
      const stopped = await runJson<{ readonly stopped: boolean; readonly pid: number }>([
        "daemon",
        "stop",
        "--data-dir",
        dataDir,
      ]);
      expect(stopped.code).toBe(0);
      expect(stopped.payload.data?.stopped).toBe(true);
      expect(stopped.payload.data?.pid).toBe(started.data.pid);

      const [exitCode] = (await exitPromise) as [number | null, NodeJS.Signals | null];
      expect(exitCode).toBe(0);
      expect(fs.existsSync(started.data.pidFile)).toBe(false);
    } finally {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("project, spawn, ls, send, capture, wait (SSE), search, quota, and failover work against a live daemon", async () => {
    const dataDir = makeTempDir("vibemux-cli-sessions-");
    const projectDir = makeTempDir("vibemux-cli-proj-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0 });
    try {
      const addedProject = await runJson<{
        readonly project: { readonly id: string; readonly rootSessionId: string };
        readonly rootSession: { readonly id: string };
      }>(["project", "add", "demo-app", projectDir, "--harness", "shell", "--url", running.url]);
      expect(addedProject.code).toBe(0);
      expect(addedProject.payload.data?.project.id).toBe("demo-app");

      const listedProjects = await runJson<{ readonly projects: readonly { readonly id: string }[] }>([
        "project",
        "ls",
        "--url",
        running.url,
      ]);
      expect(listedProjects.code).toBe(0);
      expect(listedProjects.payload.data?.projects.map((p) => p.id)).toContain("demo-app");

      const spawnedInteractive = await runJson<{ readonly session: { readonly id: string; readonly harness: string } }>([
        "spawn",
        "--project",
        "demo-app",
        "--harness",
        "shell",
        "--command",
        "/bin/sh",
        "--no-pty",
        "--url",
        running.url,
      ]);
      expect(spawnedInteractive.code).toBe(0);
      const sessionId = spawnedInteractive.payload.data?.session.id ?? "";
      expect(sessionId.length).toBeGreaterThan(0);

      const listedSessions = await runJson<{ readonly sessions: readonly { readonly id: string }[] }>([
        "ls",
        "--project",
        "demo-app",
        "--url",
        running.url,
      ]);
      expect(listedSessions.code).toBe(0);
      expect(listedSessions.payload.data?.sessions.map((s) => s.id)).toContain(sessionId);

      const sent = await runJson<{ readonly sent: boolean; readonly routedToSessionId?: string }>([
        "send",
        sessionId,
        "echo VIBEMUX_FTS_TOKEN_88421",
        "--url",
        running.url,
      ]);
      expect(sent.code).toBe(0);
      expect(sent.payload.data?.sent).toBe(true);

      let capturedText = "";
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const cap = await runJson<{ readonly text: string; readonly oscState: string }>([
          "capture",
          sessionId,
          "--lines",
          "50",
          "--url",
          running.url,
        ]);
        expect(cap.code).toBe(0);
        capturedText = cap.payload.data?.text ?? "";
        if (capturedText.includes("VIBEMUX_FTS_TOKEN_88421")) break;
        await pauseMs(60);
      }
      expect(capturedText).toContain("VIBEMUX_FTS_TOKEN_88421");

      const searched = await runJson<{ readonly results: readonly { readonly sessionId: string; readonly snippet: string }[] }>([
        "search",
        "VIBEMUX_FTS_TOKEN_88421",
        "--url",
        running.url,
      ]);
      expect(searched.code).toBe(0);
      expect(searched.payload.data?.results.some((hit) => hit.sessionId === sessionId)).toBe(true);

      const spawnedShort = await runJson<{ readonly session: { readonly id: string } }>([
        "spawn",
        "--project",
        "demo-app",
        "--harness",
        "shell",
        "--command",
        "sleep 0.2; printf 'done-marker\\033]7501;done\\007\\n'",
        "--no-pty",
        "--url",
        running.url,
      ]);
      expect(spawnedShort.code).toBe(0);
      const shortId = spawnedShort.payload.data?.session.id ?? "";

      const waited = await runJson<{ readonly status: string; readonly oscState: string; readonly matched: boolean }>([
        "wait",
        shortId,
        "--until",
        "done",
        "--timeout",
        "10",
        "--url",
        running.url,
      ]);
      expect(waited.code).toBe(0);
      expect(waited.payload.data?.matched).toBe(true);
      expect(waited.payload.data?.status).toBe("done");

      const acc1 = await runJson<{ readonly account: { readonly id: string } }>([
        "account",
        "add",
        "--id",
        "claude-primary",
        "--provider",
        "claude",
        "--label",
        "Primary",
        "--profile-dir",
        path.join(dataDir, "profiles", "primary"),
        "--cap-5h",
        "100",
        "--cap-weekly",
        "500",
        "--url",
        running.url,
      ]);
      expect(acc1.code).toBe(0);

      const acc2 = await runJson<{ readonly account: { readonly id: string } }>([
        "account",
        "add",
        "--id",
        "claude-backup",
        "--provider",
        "claude",
        "--label",
        "Backup",
        "--profile-dir",
        path.join(dataDir, "profiles", "backup"),
        "--cap-5h",
        "100",
        "--cap-weekly",
        "500",
        "--url",
        running.url,
      ]);
      expect(acc2.code).toBe(0);

      const policy = await runJson<{ readonly allowCrossProviderFailover: boolean }>([
        "account",
        "policy",
        "--cross-provider",
        "true",
        "--url",
        running.url,
      ]);
      expect(policy.code).toBe(0);
      expect(policy.payload.data?.allowCrossProviderFailover).toBe(true);

      const rateLimited = await runJson<{ readonly activeAccountId: string; readonly failoverCount: number }>([
        "quota",
        "rate-limit",
        "claude-primary",
        "--cooldown",
        "1800",
        "--window",
        "5h",
        "--url",
        running.url,
      ]);
      expect(rateLimited.code).toBe(0);
      expect(rateLimited.payload.data?.activeAccountId).toBe("claude-backup");
      expect(rateLimited.payload.data?.failoverCount).toBeGreaterThanOrEqual(1);

      const quotaStatus = await runJson<{
        readonly accounts: readonly { readonly id: string; readonly active: boolean }[];
        readonly quotaPolicy: { readonly allowCrossProviderFailover: boolean };
      }>(["quota", "--url", running.url]);
      expect(quotaStatus.code).toBe(0);
      expect(quotaStatus.payload.data?.quotaPolicy.allowCrossProviderFailover).toBe(true);
      expect(quotaStatus.payload.data?.accounts.find((a) => a.id === "claude-backup")?.active).toBe(true);
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("worktree scan enforces 409 zero-data-loss prune guard, backup-then-prune, and verify-then-merge", async () => {
    const dataDir = makeTempDir("vibemux-cli-wt-data-");
    const repoDir = makeTempDir("vibemux-cli-wt-repo-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0, minFreeDiskMb: 256 });
    try {
      git(repoDir, ["init", "-b", "develop"]);
      fs.writeFileSync(path.join(repoDir, "README.md"), "base\n", "utf8");
      git(repoDir, ["add", "."]);
      git(repoDir, ["commit", "-m", "init"]);

      const dirtyWtPath = path.join(repoDir, ".claude", "worktrees", "dirty-feat");
      fs.mkdirSync(path.join(repoDir, ".claude", "worktrees"), { recursive: true });
      git(repoDir, ["worktree", "add", "-b", "feat/dirty", dirtyWtPath, "develop"]);
      fs.writeFileSync(path.join(dirtyWtPath, "wip.txt"), "uncommitted work\n", "utf8");

      await runJson(["project", "add", "wt-proj", repoDir, "--harness", "shell", "--url", running.url]);

      const createdClean = await runJson<{
        readonly worktree: { readonly id: string; readonly path: string; readonly branch: string; readonly dirty: boolean };
      }>(["worktree", "create", "--project", "wt-proj", "--branch", "feat/clean", "--url", running.url]);
      expect(createdClean.code).toBe(0);
      const cleanWt = createdClean.payload.data?.worktree;
      expect(cleanWt?.dirty).toBe(false);
      fs.writeFileSync(path.join(cleanWt?.path ?? "", "feature.txt"), "ready to merge\n", "utf8");
      git(cleanWt?.path ?? "", ["add", "."]);
      git(cleanWt?.path ?? "", ["commit", "-m", "add feature"]);

      const invalidVerify = await runJson<{ readonly status: number; readonly code: string }>([
        "worktree",
        "verify",
        cleanWt?.id ?? "",
        "--target",
        "rm -rf /",
        "--url",
        running.url,
      ]);
      expect(invalidVerify.code).toBe(1);
      expect(invalidVerify.payload.ok).toBe(false);
      expect(invalidVerify.payload.data?.status).toBe(400);
      expect(invalidVerify.payload.data?.code).toBe("INVALID_VERIFY_TARGET");

      const verified = await runJson<{ readonly passed: boolean }>([
        "worktree",
        "verify",
        cleanWt?.id ?? "",
        "--target",
        "quick",
        "--url",
        running.url,
      ]);
      expect(verified.code).toBe(0);
      expect(verified.payload.data?.passed).toBe(true);

      const merged = await runJson<{ readonly targetBranch: string; readonly worktree: { readonly mergedToDevelop: boolean } }>([
        "worktree",
        "merge",
        cleanWt?.id ?? "",
        "--url",
        running.url,
      ]);
      expect(merged.code).toBe(0);
      expect(merged.payload.data?.targetBranch).toBe("develop");
      expect(merged.payload.data?.worktree.mergedToDevelop).toBe(true);

      const prunedClean = await runJson<{ readonly worktree: { readonly pruned: boolean } }>([
        "worktree",
        "prune",
        cleanWt?.id ?? "",
        "--url",
        running.url,
      ]);
      expect(prunedClean.code).toBe(0);
      expect(prunedClean.payload.data?.worktree.pruned).toBe(true);

      const scanned = await runJson<{
        readonly worktrees: readonly { readonly id: string; readonly branch: string; readonly dirty: boolean; readonly source: string }[];
      }>(["worktree", "scan", "--root", repoDir, "--url", running.url]);
      expect(scanned.code).toBe(0);
      const dirtyWt = scanned.payload.data?.worktrees.find((w) => w.branch === "feat/dirty");
      expect(dirtyWt?.dirty).toBe(true);
      expect(dirtyWt?.source).toBe("claude");

      const listedWt = await runJson<{ readonly worktrees: readonly { readonly id: string }[] }>([
        "worktree",
        "ls",
        "--url",
        running.url,
      ]);
      expect(listedWt.code).toBe(0);
      expect(listedWt.payload.data?.worktrees.some((w) => w.id === dirtyWt?.id)).toBe(true);

      const refusedPrune = await runJson<{ readonly status: number; readonly code: string; readonly error: string }>([
        "worktree",
        "prune",
        dirtyWt?.id ?? "",
        "--url",
        running.url,
      ]);
      expect(refusedPrune.code).toBe(1);
      expect(refusedPrune.payload.ok).toBe(false);
      expect(refusedPrune.payload.data?.status).toBe(409);
      expect(refusedPrune.payload.data?.code).toBe("MACHINE_REJECTED");
      expect(refusedPrune.payload.error).toContain("zero-data-loss");

      const backedUp = await runJson<{ readonly backupSha: string; readonly bundlePath: string }>([
        "worktree",
        "backup",
        dirtyWt?.id ?? "",
        "--url",
        running.url,
      ]);
      expect(backedUp.code).toBe(0);
      expect(backedUp.payload.data?.backupSha.length).toBeGreaterThan(10);
      expect(fs.existsSync(backedUp.payload.data?.bundlePath ?? "")).toBe(true);

      const prunedDirty = await runJson<{ readonly worktree: { readonly pruned: boolean } }>([
        "worktree",
        "prune",
        dirtyWt?.id ?? "",
        "--url",
        running.url,
      ]);
      expect(prunedDirty.code).toBe(0);
      expect(prunedDirty.payload.data?.worktree.pruned).toBe(true);
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("mesh nodes, bridge ask/approve/reject, mcp attach/serve stdio, and skill commands work end-to-end", async () => {
    const dataDir = makeTempDir("vibemux-cli-mesh-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0 });
    try {
      const addedNode = await runJson<{ readonly node: { readonly id: string; readonly kind: string } }>([
        "node",
        "add",
        "--id",
        "win-gpu",
        "--name",
        "Windows GPU Box",
        "--kind",
        "WindowsGpu",
        "--endpoint",
        "https://win-gpu.tailnet.ts.net:4390",
        "--url",
        running.url,
      ]);
      expect(addedNode.code).toBe(0);
      expect(addedNode.payload.data?.node.kind).toBe("WindowsGpu");

      const askedApprove = await runJson<{ readonly mode: string; readonly task: { readonly id: string; readonly status: string } }>([
        "ask",
        "Run CUDA benchmark",
        "--target",
        "win-gpu",
        "--approval",
        "--url",
        running.url,
      ]);
      expect(askedApprove.code).toBe(0);
      expect(askedApprove.payload.data?.mode).toBe("bridge");
      expect(askedApprove.payload.data?.task.status).toBe("pending_approval");
      const taskToApprove = askedApprove.payload.data?.task.id ?? "";

      const approved = await runJson<{ readonly task: { readonly id: string; readonly status: string } }>([
        "node",
        "approve",
        taskToApprove,
        "--url",
        running.url,
      ]);
      expect(approved.code).toBe(0);
      expect(approved.payload.data?.task.status).toBe("queued");

      const localAsk = await runJson<{ readonly task: { readonly id: string; readonly status: string } }>([
        "ask",
        "Check local status",
        "--target",
        "local",
        "--approval",
        "--url",
        running.url,
      ]);
      expect(localAsk.code).toBe(0);
      const localApproved = await runJson<{ readonly task: { readonly status: string } }>([
        "node",
        "approve",
        localAsk.payload.data?.task.id ?? "",
        "--url",
        running.url,
      ]);
      expect(localApproved.code).toBe(0);
      expect(localApproved.payload.data?.task.status).toBe("completed");

      const askedReject = await runJson<{ readonly task: { readonly id: string; readonly status: string } }>([
        "ask",
        "Wipe staging cache",
        "--target",
        "win-gpu",
        "--approval",
        "--url",
        running.url,
      ]);
      expect(askedReject.code).toBe(0);
      const rejected = await runJson<{ readonly task: { readonly id: string; readonly status: string } }>([
        "node",
        "reject",
        askedReject.payload.data?.task.id ?? "",
        "--url",
        running.url,
      ]);
      expect(rejected.code).toBe(0);
      expect(rejected.payload.data?.task.status).toBe("rejected");

      const attachedNubstack = await runJson<{ readonly attachment: { readonly kind: string; readonly name: string } }>([
        "mcp",
        "attach",
        "--kind",
        "nubstack",
        "--name",
        "vault",
        "--transport",
        "stdio",
        "--target",
        "nubstack mcp --data-dir ~/.nubstack --grant default --actor vibemux",
        "--url",
        running.url,
      ]);
      expect(attachedNubstack.code).toBe(0);
      expect(attachedNubstack.payload.data?.attachment.kind).toBe("nubstack");

      const attachedSmthrs = await runJson<{ readonly attachment: { readonly kind: string; readonly name: string } }>([
        "mcp",
        "attach",
        "--kind",
        "smthrs",
        "--name",
        "smithers",
        "--transport",
        "stdio",
        "--target",
        "smthrs mcp serve",
        "--url",
        running.url,
      ]);
      expect(attachedSmthrs.code).toBe(0);
      expect(attachedSmthrs.payload.data?.attachment.kind).toBe("smthrs");

      const mockBluebox = http.createServer((req, res) => {
        if (req.url === "/health") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, service: "bluebox", version: "0.1.0", daemonStatus: "DaemonReady" }));
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false }));
      });
      await new Promise<void>((resolveReady) => {
        mockBluebox.listen(0, "127.0.0.1", () => resolveReady());
      });
      try {
        const blueboxPort = (mockBluebox.address() as AddressInfo).port;
        const attachedBluebox = await runJson<{
          readonly attachment: { readonly kind: string; readonly name: string; readonly status: string; readonly toolsCount: number };
        }>([
          "mcp",
          "attach",
          "--kind",
          "bluebox",
          "--name",
          "bluebox",
          "--transport",
          "http",
          "--target",
          `http://127.0.0.1:${String(blueboxPort)}/mcp`,
          "--url",
          running.url,
        ]);
        expect(attachedBluebox.code).toBe(0);
        expect(attachedBluebox.payload.data?.attachment.kind).toBe("bluebox");
        expect(attachedBluebox.payload.data?.attachment.status).toBe("attached");
        expect(attachedBluebox.payload.data?.attachment.toolsCount).toBe(14);
      } finally {
        await new Promise<void>((resolveClose) => {
          mockBluebox.close(() => resolveClose());
          mockBluebox.closeAllConnections();
        });
      }

      const badKind = await runJson([
        "mcp",
        "attach",
        "--kind",
        "bogus",
        "--name",
        "bad",
        "--transport",
        "stdio",
        "--target",
        "echo hi",
        "--url",
        running.url,
      ]);
      expect(badKind.code).toBe(2);
      expect(badKind.payload.error).toContain("bluebox");

      const daemonHelp = await runJson<{ readonly usage: string; readonly flags: { readonly port: { readonly description: string } } }>([
        "daemon",
        "--help",
      ]);
      expect(daemonHelp.code).toBe(0);
      expect(daemonHelp.payload.data?.usage).toContain("4390");
      expect(daemonHelp.payload.data?.flags.port.description).toContain("4390");

      const prevPort = process.env.VIBEMUX_PORT;
      const prevUrl = process.env.VIBEMUX_URL;
      try {
        delete process.env.VIBEMUX_URL;
        process.env.VIBEMUX_PORT = String(running.port);
        const envOverrideHealth = await runJson<{ readonly ok: boolean; readonly url: string }>(["daemon", "health"]);
        expect(envOverrideHealth.code).toBe(0);
        expect(envOverrideHealth.payload.data?.ok).toBe(true);
        expect(envOverrideHealth.payload.data?.url).toBe(`http://127.0.0.1:${String(running.port)}`);
      } finally {
        if (prevPort === undefined) delete process.env.VIBEMUX_PORT;
        else process.env.VIBEMUX_PORT = prevPort;
        if (prevUrl === undefined) delete process.env.VIBEMUX_URL;
        else process.env.VIBEMUX_URL = prevUrl;
      }

      const skillPath = await runJson<{ readonly path: string }>(["skill", "path"]);
      expect(skillPath.code).toBe(0);
      expect(skillPath.payload.data?.path).toBe(path.join(repoRoot, "skills", "vibemux", "SKILL.md"));

      const skillPrint = await runJson<{ readonly path: string; readonly content: string }>(["skill", "print"]);
      expect(skillPrint.code).toBe(0);
      expect(skillPrint.payload.data?.content).toContain("name: vibemux");
      expect(skillPrint.payload.data?.content).toContain("OSC 7501");

      const mcpDir = makeTempDir("vibemux-cli-mcp-stdio-");
      try {
        const mcpChild = spawn(process.execPath, [mainPath, "mcp", "serve", "--data-dir", mcpDir], {
          cwd: repoRoot,
          stdio: ["pipe", "pipe", "pipe"],
        });
        let mcpStdout = "";
        mcpChild.stdout.on("data", (chunk: Buffer) => {
          mcpStdout += chunk.toString("utf8");
        });
        mcpChild.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`,
        );
        mcpChild.stdin.end();
        const [mcpExit] = (await once(mcpChild, "exit")) as [number | null, NodeJS.Signals | null];
        expect(mcpExit).toBe(0);
        const lines = mcpStdout
          .trim()
          .split(/\r?\n/)
          .filter((line) => line.length > 0)
          .map((line) => JSON.parse(line) as { readonly id: number; readonly result: Record<string, unknown> });
        expect(lines).toHaveLength(2);
        expect(lines[0]?.id).toBe(1);
        const tools = (lines[1]?.result.tools ?? []) as readonly { readonly name: string }[];
        expect(tools.length).toBe(18);
        const toolNames = tools.map((tool) => tool.name);
        expect(toolNames).toContain("vibemux_bridge_dispatch");
        expect(toolNames).toContain("vibemux_diff");
        expect(toolNames).toContain("vibemux_rollback");
        expect(toolNames).toContain("vibemux_wait");
        expect(toolNames).toContain("vibemux_put");
        expect(toolNames).toContain("vibemux_agent_status");
        expect(toolNames).toContain("vibemux_rex_sessions");
        expect(toolNames).toContain("vibemux_resume_status");
      } finally {
        fs.rmSync(mcpDir, { recursive: true, force: true });
      }
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("checkpoints, diff, 409 shared/isolated rollback, prompt queue/steer/cancel, permission-mode, pair QR, and node capabilities work end-to-end", async () => {
    const dataDir = makeTempDir("vibemux-cli-v11-data-");
    const repoDir = makeTempDir("vibemux-cli-v11-repo-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0 });
    try {
      git(repoDir, ["init", "-b", "develop"]);
      fs.writeFileSync(path.join(repoDir, "app.txt"), "v1\n", "utf8");
      git(repoDir, ["add", "."]);
      git(repoDir, ["commit", "-m", "initial"]);

      await runJson(["project", "add", "ckpt-proj", repoDir, "--harness", "shell", "--url", running.url]);

      const spawnedA = await runJson<{ readonly session: { readonly id: string; readonly permissionMode: string } }>([
        "spawn",
        "--project",
        "ckpt-proj",
        "--harness",
        "shell",
        "--permission-mode",
        "full-access",
        "--command",
        "/bin/sh",
        "--no-pty",
        "--url",
        running.url,
      ]);
      expect(spawnedA.code).toBe(0);
      expect(spawnedA.payload.data?.session.permissionMode).toBe("full-access");
      const sessionA = spawnedA.payload.data?.session.id ?? "";

      const turn1 = await runJson<{ readonly sent: boolean }>([
        "send",
        sessionA,
        "echo turn-one",
        "--mode",
        "immediate",
        "--url",
        running.url,
      ]);
      expect(turn1.code).toBe(0);
      expect(turn1.payload.data?.sent).toBe(true);

      fs.writeFileSync(path.join(repoDir, "app.txt"), "v2\n", "utf8");
      fs.writeFileSync(path.join(repoDir, "extra.txt"), "scratch\n", "utf8");

      const turn2 = await runJson<{ readonly sent: boolean }>([
        "send",
        sessionA,
        "echo turn-two",
        "--mode",
        "immediate",
        "--url",
        running.url,
      ]);
      expect(turn2.code).toBe(0);

      const listedCheckpoints = await runJson<{
        readonly sessionId: string;
        readonly checkpoints: readonly { readonly turn: number; readonly commitSha: string }[];
      }>(["checkpoints", sessionA, "--url", running.url]);
      expect(listedCheckpoints.code).toBe(0);
      expect(listedCheckpoints.payload.data?.checkpoints.length).toBeGreaterThanOrEqual(2);
      expect(listedCheckpoints.payload.data?.checkpoints[0]?.turn).toBe(1);

      const diffed = await runJson<{
        readonly fromTurn: number | null;
        readonly toTurn: number | null;
        readonly files: readonly { readonly path: string; readonly additions: number }[];
        readonly patch: string;
      }>(["diff", sessionA, "--from", "1", "--to", "2", "--url", running.url]);
      expect(diffed.code).toBe(0);
      expect(diffed.payload.data?.fromTurn).toBe(1);
      expect(diffed.payload.data?.toTurn).toBe(2);
      expect(diffed.payload.data?.files.map((f) => f.path)).toContain("app.txt");
      expect(diffed.payload.data?.patch).toContain("v2");

      const spawnedPeer = await runJson<{ readonly session: { readonly id: string } }>([
        "spawn",
        "--project",
        "ckpt-proj",
        "--harness",
        "shell",
        "--command",
        "/bin/sh",
        "--no-pty",
        "--url",
        running.url,
      ]);
      expect(spawnedPeer.code).toBe(0);
      const peerId = spawnedPeer.payload.data?.session.id ?? "";

      const sharedRollback = await runJson<{ readonly status: number; readonly code: string }>([
        "rollback",
        sessionA,
        "1",
        "--url",
        running.url,
      ]);
      expect(sharedRollback.code).toBe(1);
      expect(sharedRollback.payload.ok).toBe(false);
      expect(sharedRollback.payload.data?.status).toBe(409);
      expect(sharedRollback.payload.data?.code).toBe("WORKTREE_SHARED");

      await running.daemon.stopSession(peerId);

      const isolatedRollback = await runJson<{
        readonly sessionId: string;
        readonly rolledBackToTurn: number;
        readonly checkpoint?: { readonly turn: number };
      }>(["rollback", sessionA, "1", "--url", running.url]);
      expect(isolatedRollback.code).toBe(0);
      expect(isolatedRollback.payload.data?.rolledBackToTurn).toBe(1);
      expect(fs.readFileSync(path.join(repoDir, "app.txt"), "utf8")).toBe("v1\n");
      expect(fs.existsSync(path.join(repoDir, "extra.txt"))).toBe(false);

      const queued1 = await runJson<{ readonly queued: boolean; readonly queuedPrompt: { readonly id: string } }>([
        "send",
        sessionA,
        "echo queued-one",
        "--mode",
        "queue",
        "--url",
        running.url,
      ]);
      expect(queued1.code).toBe(0);
      expect(queued1.payload.data?.queued).toBe(true);
      const q1Id = queued1.payload.data?.queuedPrompt.id ?? "";

      const queued2 = await runJson<{ readonly queued: boolean; readonly queuedPrompt: { readonly id: string } }>([
        "send",
        sessionA,
        "echo queued-two",
        "--mode",
        "queue",
        "--url",
        running.url,
      ]);
      expect(queued2.code).toBe(0);
      const q2Id = queued2.payload.data?.queuedPrompt.id ?? "";

      const cancelled = await runJson<{ readonly removed: boolean; readonly queuedPrompts: readonly { readonly id: string }[] }>([
        "send",
        sessionA,
        "--cancel",
        q1Id,
        "--url",
        running.url,
      ]);
      expect(cancelled.code).toBe(0);
      expect(cancelled.payload.data?.removed).toBe(true);
      expect(cancelled.payload.data?.queuedPrompts.map((item) => item.id)).toEqual([q2Id]);

      const steered = await runJson<{ readonly steered: boolean; readonly result: { readonly sent: boolean } }>([
        "send",
        sessionA,
        "--steer",
        q2Id,
        "--url",
        running.url,
      ]);
      expect(steered.code).toBe(0);
      expect(steered.payload.data?.steered).toBe(true);
      expect(steered.payload.data?.result.sent).toBe(true);

      const paired = await runJson<{
        readonly fragmentUrl: string;
        readonly qrAscii: string;
        readonly qrSvg: string;
        readonly code: string;
        readonly expiresAt: number;
        readonly network: { readonly preferredKind: string };
      }>(["pair", "--url", running.url]);
      expect(paired.code).toBe(0);
      expect(paired.payload.data?.fragmentUrl).toContain("#pair=");
      expect(paired.payload.data?.qrAscii.length).toBeGreaterThan(20);
      expect(paired.payload.data?.qrSvg).toContain("<svg");
      expect(paired.payload.data?.expiresAt).toBeGreaterThan(Date.now());
      expect(["tailscale", "lan", "loopback"]).toContain(paired.payload.data?.network.preferredKind);

      const humanPair = createRecorder();
      expect(
        await runCli({
          argv: ["pair", "--url", running.url],
          commands,
          rootDir: repoRoot,
          cwd: repoRoot,
          io: humanPair.io,
        }),
      ).toBe(0);
      expect(humanPair.out()).toContain("pair url:");
      expect(humanPair.out()).toContain("#pair=");

      const restrictedNode = await runJson<{ readonly node: { readonly id: string; readonly allowedCapabilities?: readonly string[] } }>([
        "node",
        "add",
        "--id",
        "cap-node",
        "--name",
        "Claude Only Node",
        "--kind",
        "LinuxVps",
        "--capabilities",
        "claude",
        "--url",
        running.url,
      ]);
      expect(restrictedNode.code).toBe(0);
      expect(restrictedNode.payload.data?.node.allowedCapabilities).toEqual(["claude"]);

      const allowedTask = await runJson<{ readonly task: { readonly status: string } }>([
        "ask",
        "Check claude health",
        "--target",
        "cap-node",
        "--harness",
        "claude",
        "--url",
        running.url,
      ]);
      expect(allowedTask.code).toBe(0);
      expect(allowedTask.payload.data?.task.status).toBe("queued");

      const deniedTask = await runJson<{ readonly status: number; readonly code: string }>([
        "ask",
        "Run codex task",
        "--target",
        "cap-node",
        "--harness",
        "codex",
        "--url",
        running.url,
      ]);
      expect(deniedTask.code).toBe(1);
      expect(deniedTask.payload.ok).toBe(false);
      expect(deniedTask.payload.data?.status).toBe(403);
      expect(deniedTask.payload.data?.code).toBe("CAPABILITY_DENIED");
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("skill setup, send-key, and run --wait deliver Rex-parity CLI workflows", async () => {
    const fakeHome = makeTempDir("vibemux-cli-skill-home-");
    const dataDir = makeTempDir("vibemux-cli-rex-data-");
    const projDir = makeTempDir("vibemux-cli-rex-proj-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0 });
    try {
      const dryRun = await runJson<{
        readonly dryRun: boolean;
        readonly targets: readonly { readonly target: string; readonly path: string; readonly written: boolean }[];
      }>(["skill", "setup", "--dry-run", "--home", fakeHome]);
      expect(dryRun.code).toBe(0);
      expect(dryRun.payload.data?.dryRun).toBe(true);
      expect(dryRun.payload.data?.targets.map((t) => t.target)).toEqual(["claude", "codex", "agents"]);
      expect(dryRun.payload.data?.targets.every((t) => !t.written && !fs.existsSync(t.path))).toBe(true);

      const installedSubset = await runJson<{
        readonly dryRun: boolean;
        readonly targets: readonly { readonly target: string; readonly path: string; readonly written: boolean }[];
      }>(["skill", "setup", "--targets", "claude,agents", "--home", fakeHome]);
      expect(installedSubset.code).toBe(0);
      expect(installedSubset.payload.data?.targets.map((t) => t.target)).toEqual(["claude", "agents"]);
      expect(fs.existsSync(path.join(fakeHome, ".claude", "skills", "vibemux", "SKILL.md"))).toBe(true);
      expect(fs.existsSync(path.join(fakeHome, ".agents", "skills", "vibemux", "SKILL.md"))).toBe(true);
      expect(fs.existsSync(path.join(fakeHome, ".codex", "skills", "vibemux", "SKILL.md"))).toBe(false);
      expect(fs.readFileSync(path.join(fakeHome, ".claude", "skills", "vibemux", "SKILL.md"), "utf8")).toContain(
        "name: vibemux",
      );

      await runJson(["project", "add", "rex-proj", projDir, "--harness", "shell", "--url", running.url]);

      const ranAndWaited = await runJson<{
        readonly session: { readonly id: string };
        readonly wait: { readonly status: string; readonly oscState: string; readonly matched: boolean };
        readonly capture: { readonly text: string };
      }>([
        "run",
        "--project",
        "rex-proj",
        "--command",
        "printf 'ENV=%s|%s|%s\\n' \"$VIBEMUX_SESSION\" \"$VIBEMUX_PROJECT\" \"$VIBEMUX_URL\"; printf '\\033]7501;state=finished\\033\\\\'",
        "--wait",
        "--until",
        "done",
        "--timeout",
        "10",
        "--lines",
        "50",
        "--no-pty",
        "--url",
        running.url,
      ]);
      expect(ranAndWaited.code).toBe(0);
      expect(ranAndWaited.payload.data?.wait.matched).toBe(true);
      expect(ranAndWaited.payload.data?.wait.status).toBe("done");
      expect(ranAndWaited.payload.data?.capture.text).toContain(
        `ENV=${ranAndWaited.payload.data?.session.id ?? ""}|rex-proj|${running.url}`,
      );

      const interactive = await runJson<{ readonly session: { readonly id: string } }>([
        "spawn",
        "--project",
        "rex-proj",
        "--harness",
        "shell",
        "--command",
        "/bin/sh",
        "--url",
        running.url,
      ]);
      expect(interactive.code).toBe(0);
      const interactiveId = interactive.payload.data?.session.id ?? "";

      const noSubmit = await runJson(["send", interactiveId, "echo SEND_KEY_OK_7741", "--no-submit", "--url", running.url]);
      expect(noSubmit.code).toBe(0);

      const enterSent = await runJson<{ readonly sessionId: string; readonly key: string; readonly sent: boolean }>([
        "send-key",
        interactiveId,
        "Enter",
        "--url",
        running.url,
      ]);
      expect(enterSent.code).toBe(0);
      expect(enterSent.payload.data?.key).toBe("Enter");
      expect(enterSent.payload.data?.sent).toBe(true);

      let keyCapture = "";
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const cap = await runJson<{ readonly text: string }>([
          "capture",
          interactiveId,
          "--lines",
          "50",
          "--url",
          running.url,
        ]);
        keyCapture = cap.payload.data?.text ?? "";
        if (keyCapture.includes("SEND_KEY_OK_7741")) break;
        await pauseMs(60);
      }
      expect(keyCapture).toContain("SEND_KEY_OK_7741");

      const ctrlC = await runJson<{ readonly key: string; readonly sent: boolean }>([
        "send-key",
        interactiveId,
        "C-c",
        "--url",
        running.url,
      ]);
      expect(ctrlC.code).toBe(0);
      expect(ctrlC.payload.data?.sent).toBe(true);

      const badKey = await runJson<{ readonly status: number; readonly code: string }>([
        "send-key",
        interactiveId,
        "NotAKey",
        "--url",
        running.url,
      ]);
      expect(badKey.code).toBe(1);
      expect(badKey.payload.data?.status).toBe(400);
      expect(badKey.payload.data?.code).toBe("INVALID_KEY");
    } finally {
      await running.close();
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(projDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("security boundaries reject bad URLs, symlink destinations, path escapes, recycled PID kills, and agent self-approval", async () => {
    const badProto = await runJson<{ readonly code: string }>(["ls", "--url", "file:///etc/passwd"]);
    expect(badProto.code).toBe(2);
    expect(badProto.payload.ok).toBe(false);
    expect(badProto.payload.data?.code).toBe("INVALID_DAEMON_URL");

    const embeddedCreds = await runJson<{ readonly code: string }>([
      "ls",
      "--url",
      "http://admin:secret@127.0.0.1:4390",
    ]);
    expect(embeddedCreds.code).toBe(2);
    expect(embeddedCreds.payload.ok).toBe(false);
    expect(embeddedCreds.payload.data?.code).toBe("INVALID_DAEMON_URL");

    const badDeployUrl = await runJson(["deploy", "--verify", "--url", "ftp://evil.local"]);
    expect(badDeployUrl.code).toBe(2);
    expect(badDeployUrl.payload.ok).toBe(false);

    const escapedDevice = await runJson(["device", "--app", "../.."]);
    expect(escapedDevice.code).toBe(2);
    expect(escapedDevice.payload.ok).toBe(false);

    const pidDir = makeTempDir("vibemux-cli-sec-pid-");
    const homeDir = makeTempDir("vibemux-cli-sec-home-");
    const outsideTarget = path.join(pidDir, "outside.md");
    const mcpDir = makeTempDir("vibemux-cli-sec-mcp-");
    try {
      const pidFile = path.join(pidDir, "daemon.pid");
      fs.writeFileSync(
        pidFile,
        `${JSON.stringify({ pid: process.pid, host: "127.0.0.1", port: 1, startedAt: Date.now() })}\n`,
        { mode: 0o600 },
      );
      const recycledStop = await runJson<{ readonly stopped: boolean; readonly stale: boolean; readonly recycled: boolean }>([
        "daemon",
        "stop",
        "--data-dir",
        pidDir,
      ]);
      expect(recycledStop.code).toBe(0);
      expect(recycledStop.payload.data?.stopped).toBe(false);
      expect(recycledStop.payload.data?.recycled).toBe(true);
      expect(fs.existsSync(pidFile)).toBe(false);

      fs.writeFileSync(outsideTarget, "original\n", "utf8");
      fs.symlinkSync(outsideTarget, pidFile);
      const symlinkStop = await runJson(["daemon", "stop", "--data-dir", pidDir]);
      expect(symlinkStop.code).toBe(1);
      expect(symlinkStop.payload.ok).toBe(false);
      expect(fs.readFileSync(outsideTarget, "utf8")).toBe("original\n");

      const skillDestDir = path.join(homeDir, ".claude", "skills", "vibemux");
      fs.mkdirSync(skillDestDir, { recursive: true });
      fs.symlinkSync(outsideTarget, path.join(skillDestDir, "SKILL.md"));
      const symlinkSkill = await runJson(["skill", "setup", "--targets", "claude", "--home", homeDir]);
      expect(symlinkSkill.code).toBe(1);
      expect(symlinkSkill.payload.ok).toBe(false);
      expect(fs.readFileSync(outsideTarget, "utf8")).toBe("original\n");

      const mcpChild = spawn(process.execPath, [mainPath, "mcp", "serve", "--data-dir", mcpDir], {
        cwd: repoRoot,
        stdio: ["pipe", "pipe", "pipe"],
      });
      let mcpStdout = "";
      mcpChild.stdout.on("data", (chunk: Buffer) => {
        mcpStdout += chunk.toString("utf8");
      });
      const req1 = {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "vibemux_bridge_dispatch",
          arguments: { targetNodeId: "local", prompt: "gated task", requiresApproval: true },
        },
      };
      mcpChild.stdin.write(`${JSON.stringify(req1)}\n`);
      const firstLine = await new Promise<string>((resolveLine) => {
        const onData = (): void => {
          const idx = mcpStdout.indexOf("\n");
          if (idx >= 0) {
            mcpChild.stdout.off("data", onData);
            resolveLine(mcpStdout.slice(0, idx));
          }
        };
        mcpChild.stdout.on("data", onData);
        onData();
      });
      const dispatchResp = JSON.parse(firstLine) as {
        readonly result: { readonly structuredContent?: { readonly id?: string } };
      };
      const gatedTaskId = dispatchResp.result.structuredContent?.id ?? "";
      expect(gatedTaskId.length).toBeGreaterThan(0);

      const req2 = {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "vibemux_bridge_approve",
          arguments: { taskId: gatedTaskId, decision: "approve" },
        },
      };
      mcpChild.stdin.write(`${JSON.stringify(req2)}\n`);
      mcpChild.stdin.end();
      const [mcpExit] = (await once(mcpChild, "exit")) as [number | null, NodeJS.Signals | null];
      expect(mcpExit).toBe(0);
      const responses = mcpStdout
        .trim()
        .split(/\r?\n/)
        .map((line) => JSON.parse(line) as { readonly id: number; readonly result: { readonly isError?: boolean } });
      const approveResp = responses.find((r) => r.id === 2);
      expect(approveResp?.result.isError).toBe(true);
    } finally {
      fs.rmSync(pidDir, { recursive: true, force: true });
      fs.rmSync(homeDir, { recursive: true, force: true });
      fs.rmSync(mcpDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("loopback admin.token auto-discovery, non-loopback/symlink refusal, and doctor --json diagnostics work end to end", async () => {
    const adminSecret = "loopback-auto-secret-token-9876543210";
    const dataDir = makeTempDir("vibemux-cli-autotoken-");
    const symlinkDataDir = makeTempDir("vibemux-cli-symlink-token-");
    const outsideDir = makeTempDir("vibemux-cli-outside-");
    const fakeHome = makeTempDir("vibemux-cli-doctor-home-");
    const emptyHome = makeTempDir("vibemux-cli-doctor-empty-");

    const tokenPath = path.join(dataDir, "admin.token");
    fs.writeFileSync(tokenPath, `${adminSecret}\n`, { mode: 0o600 });
    fs.chmodSync(tokenPath, 0o600);

    const outsideSecret = "outside-symlink-secret-never-read";
    const outsideFile = path.join(outsideDir, "secret.token");
    fs.writeFileSync(outsideFile, `${outsideSecret}\n`, { mode: 0o600 });
    fs.symlinkSync(outsideFile, path.join(symlinkDataDir, "admin.token"));

    const running = await startDaemonServer({
      dataDir,
      host: "0.0.0.0",
      port: 0,
      token: adminSecret,
    });
    const loopbackUrl = `http://127.0.0.1:${String(running.port)}`;
    const localhostUrl = `http://localhost:${String(running.port)}`;
    const nonLoopbackZeroUrl = `http://0.0.0.0:${String(running.port)}`;

    const mockBluebox = http.createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, service: "bluebox" }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolveReady) => {
      mockBluebox.listen(0, "127.0.0.1", () => resolveReady());
    });
    const blueboxPort = (mockBluebox.address() as AddressInfo).port;
    const blueboxUrl = `http://127.0.0.1:${String(blueboxPort)}/health`;

    const closedProbe = http.createServer();
    await new Promise<void>((resolveReady) => {
      closedProbe.listen(0, "127.0.0.1", () => resolveReady());
    });
    const offlinePort = (closedProbe.address() as AddressInfo).port;
    await new Promise<void>((resolveClosed) => {
      closedProbe.close(() => resolveClosed());
    });

    const prevToken = process.env.VIBEMUX_TOKEN;
    const prevHome = process.env.VIBEMUX_HOME;
    delete process.env.VIBEMUX_TOKEN;
    process.env.VIBEMUX_HOME = dataDir;

    try {
      expect(isLoopbackDaemonUrl(loopbackUrl)).toBe(true);
      expect(isLoopbackDaemonUrl(localhostUrl)).toBe(true);
      expect(isLoopbackDaemonUrl(`http://[::1]:${String(running.port)}`)).toBe(true);
      expect(isLoopbackDaemonUrl("http://10.20.30.40:4390")).toBe(false);
      expect(isLoopbackDaemonUrl("http://100.64.0.10:4390")).toBe(false);
      expect(isLoopbackDaemonUrl("https://mac.tail123.ts.net:4390")).toBe(false);
      expect(isLoopbackDaemonUrl(nonLoopbackZeroUrl)).toBe(false);
      expect(isLoopbackDaemonUrl("http://127.0.0.1.evil.test:4390")).toBe(false);
      expect(isLoopbackDaemonUrl("http://localhost.evil.test:4390")).toBe(false);

      expect(buildAuthHeaders(undefined, { baseUrl: loopbackUrl, dataDir })).toEqual({
        authorization: `Bearer ${adminSecret}`,
      });
      expect(buildAuthHeaders(undefined, { baseUrl: localhostUrl, dataDir })).toEqual({
        authorization: `Bearer ${adminSecret}`,
      });
      expect(buildAuthHeaders(undefined, { baseUrl: `http://[::1]:${String(running.port)}`, dataDir })).toEqual({
        authorization: `Bearer ${adminSecret}`,
      });
      expect(buildAuthHeaders(undefined, { baseUrl: "http://10.20.30.40:4390", dataDir })).toEqual({});
      expect(buildAuthHeaders(undefined, { baseUrl: "http://100.64.0.10:4390", dataDir })).toEqual({});
      expect(buildAuthHeaders(undefined, { baseUrl: "https://mac.tail123.ts.net:4390", dataDir })).toEqual({});
      expect(buildAuthHeaders(undefined, { baseUrl: nonLoopbackZeroUrl, dataDir })).toEqual({});
      expect(readLoopbackAdminToken(loopbackUrl, symlinkDataDir)).toBeUndefined();

      const healthOk = await runJson<{ readonly ok: boolean; readonly service: string }>([
        "daemon",
        "health",
        "--url",
        loopbackUrl,
      ]);
      expect(healthOk.code).toBe(0);
      expect(healthOk.payload.ok).toBe(true);
      expect(healthOk.payload.data?.service).toBe("vibemux-daemon");

      const lsOk = await runJson<{ readonly sessions: readonly unknown[] }>(["ls", "--url", localhostUrl]);
      expect(lsOk.code).toBe(0);
      expect(lsOk.payload.ok).toBe(true);

      const pairOk = await runJson<{ readonly fragmentUrl: string }>(["pair", "--url", loopbackUrl]);
      expect(pairOk.code).toBe(0);
      expect(pairOk.payload.data?.fragmentUrl).toContain("#pair=");

      const nonLoopbackDenied = await runJson<{ readonly status: number }>(["ls", "--url", nonLoopbackZeroUrl]);
      expect(nonLoopbackDenied.code).toBe(1);
      expect(nonLoopbackDenied.payload.ok).toBe(false);
      expect(nonLoopbackDenied.payload.data?.status).toBe(401);

      const symlinkDenied = await runJson<{ readonly status: number }>([
        "daemon",
        "health",
        "--url",
        loopbackUrl,
        "--data-dir",
        symlinkDataDir,
      ]);
      expect(symlinkDenied.code).toBe(1);
      expect(symlinkDenied.payload.ok).toBe(false);
      expect(symlinkDenied.payload.data?.status).toBe(401);

      fs.mkdirSync(path.join(fakeHome, ".nubstack"), { recursive: true });
      fs.writeFileSync(path.join(fakeHome, ".nubstack", "nubstack.db"), "sqlite-placeholder", "utf8");
      const fakeNubstackBinDir = path.join(fakeHome, ".local", "bin");
      fs.mkdirSync(fakeNubstackBinDir, { recursive: true });
      const fakeNubstackBin = path.join(fakeNubstackBinDir, "nubstack");
      fs.writeFileSync(fakeNubstackBin, "#!/bin/sh\necho nubstack\n", { mode: 0o755 });
      fs.chmodSync(fakeNubstackBin, 0o755);
      for (const targetDir of [".claude", ".codex", ".agents"]) {
        const skillDir = path.join(fakeHome, targetDir, "skills", "vibemux");
        fs.mkdirSync(skillDir, { recursive: true });
        fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: vibemux\n---\n", "utf8");
      }
      if (process.platform === "darwin") {
        const appContents = path.join(fakeHome, "Applications", "Vibemux.app", "Contents");
        fs.mkdirSync(appContents, { recursive: true });
        fs.writeFileSync(path.join(appContents, "Info.plist"), "<plist/>", "utf8");
      }

      const doctorOnline = await runJson<{
        readonly ok: boolean;
        readonly version: string;
        readonly summary: { readonly ok: number; readonly warn: number; readonly fail: number; readonly total: number };
        readonly node: { readonly major: number; readonly supported: boolean };
        readonly daemon: {
          readonly reachable: boolean;
          readonly authenticated: boolean;
          readonly authSource: string;
          readonly service?: string;
        };
        readonly adminToken: {
          readonly present: boolean;
          readonly regularFile: boolean;
          readonly symlink: boolean;
          readonly modeOk: boolean;
        };
        readonly clis: readonly { readonly name: string; readonly available: boolean }[];
        readonly ecosystem: {
          readonly bluebox: { readonly reachable: boolean };
          readonly nubstack: {
            readonly present: boolean;
            readonly dbPresent: boolean;
            readonly healthy: boolean;
            readonly cliAvailable: boolean;
          };
        };
        readonly bridges: {
          readonly rex: { readonly available: boolean };
          readonly herdr: { readonly available: boolean };
          readonly hex: { readonly binaryAvailable: boolean; readonly mcpAvailable: boolean; readonly localApiAvailable: boolean };
        };
        readonly keepAwake: {
          readonly applicable: boolean;
          readonly supported: boolean;
          readonly caffeinatePath: string | null;
        };
        readonly skills: readonly { readonly target: string; readonly installed: boolean }[];
        readonly macosApp: {
          readonly applicable: boolean;
          readonly installed: boolean;
          readonly ghosttyKitLinked: boolean;
          readonly ghosttySymbol: string | null;
        };
        readonly checks: readonly { readonly id: string; readonly status: string }[];
        readonly remediations: readonly string[];
      }>([
        "doctor",
        "--url",
        loopbackUrl,
        "--data-dir",
        dataDir,
        "--home",
        fakeHome,
        "--bluebox-url",
        blueboxUrl,
      ]);
      expect(doctorOnline.code).toBe(0);
      expect(doctorOnline.payload.ok).toBe(true);
      expect(doctorOnline.payload.command).toBe("doctor");
      expect(JSON.stringify(doctorOnline.payload)).not.toContain(adminSecret);
      expect(doctorOnline.payload.data?.ok).toBe(true);
      expect(doctorOnline.payload.data?.node.supported).toBe(true);
      expect(doctorOnline.payload.data?.node.major).toBeGreaterThanOrEqual(26);
      expect(doctorOnline.payload.data?.daemon.reachable).toBe(true);
      expect(doctorOnline.payload.data?.daemon.authenticated).toBe(true);
      expect(doctorOnline.payload.data?.daemon.authSource).toBe("admin-token");
      expect(doctorOnline.payload.data?.daemon.service).toBe("vibemux-daemon");
      expect(doctorOnline.payload.data?.adminToken.present).toBe(true);
      expect(doctorOnline.payload.data?.adminToken.regularFile).toBe(true);
      expect(doctorOnline.payload.data?.adminToken.symlink).toBe(false);
      expect(doctorOnline.payload.data?.adminToken.modeOk).toBe(true);
      expect(doctorOnline.payload.data?.clis.map((c) => c.name)).toEqual(["claude", "codex", "agy", "opencode", "git", "python3"]);
      expect(doctorOnline.payload.data?.ecosystem.bluebox.reachable).toBe(true);
      expect(doctorOnline.payload.data?.ecosystem.nubstack.present).toBe(true);
      expect(doctorOnline.payload.data?.ecosystem.nubstack.dbPresent).toBe(true);
      expect(doctorOnline.payload.data?.ecosystem.nubstack.healthy).toBe(true);
      expect(doctorOnline.payload.data?.ecosystem.nubstack.cliAvailable).toBe(true);
      expect(typeof doctorOnline.payload.data?.bridges.rex.available).toBe("boolean");
      expect(typeof doctorOnline.payload.data?.bridges.herdr.available).toBe("boolean");
      expect(typeof doctorOnline.payload.data?.bridges.hex.binaryAvailable).toBe("boolean");
      expect(typeof doctorOnline.payload.data?.bridges.hex.mcpAvailable).toBe("boolean");
      expect(doctorOnline.payload.data?.skills.every((s) => s.installed)).toBe(true);
      expect(doctorOnline.payload.data?.summary.total).toBe(10);
      expect(doctorOnline.payload.data?.checks.some((c) => c.id === "remote_screen")).toBe(true);
      expect(doctorOnline.payload.data?.summary.fail).toBe(0);
      if (process.platform === "darwin") {
        expect(doctorOnline.payload.data?.macosApp.installed).toBe(true);
        expect(doctorOnline.payload.data?.macosApp.ghosttyKitLinked).toBe(false);
        expect(doctorOnline.payload.data?.macosApp.ghosttySymbol).toBeNull();
        expect(doctorOnline.payload.data?.keepAwake.applicable).toBe(true);
        expect(doctorOnline.payload.data?.keepAwake.supported).toBe(true);
      }

      const doctorOffline = await runJson<{
        readonly ok: boolean;
        readonly daemon: { readonly reachable: boolean };
        readonly adminToken: { readonly symlink: boolean };
        readonly ecosystem: {
          readonly bluebox: { readonly reachable: boolean };
          readonly nubstack: { readonly present: boolean };
        };
        readonly skills: readonly { readonly installed: boolean }[];
        readonly remediations: readonly string[];
      }>([
        "doctor",
        "--url",
        `http://127.0.0.1:${String(offlinePort)}`,
        "--data-dir",
        symlinkDataDir,
        "--home",
        emptyHome,
        "--bluebox-url",
        `http://127.0.0.1:${String(offlinePort)}/health`,
      ]);
      expect(doctorOffline.code).toBe(0);
      expect(doctorOffline.payload.ok).toBe(true);
      expect(JSON.stringify(doctorOffline.payload)).not.toContain(outsideSecret);
      expect(doctorOffline.payload.data?.ok).toBe(false);
      expect(doctorOffline.payload.data?.daemon.reachable).toBe(false);
      expect(doctorOffline.payload.data?.adminToken.symlink).toBe(true);
      expect(doctorOffline.payload.data?.ecosystem.bluebox.reachable).toBe(false);
      expect(doctorOffline.payload.data?.ecosystem.nubstack.present).toBe(false);
      expect(doctorOffline.payload.data?.skills.every((s) => !s.installed)).toBe(true);
      expect((doctorOffline.payload.data?.remediations.length ?? 0) >= 3).toBe(true);

      const humanDoctor = createRecorder();
      expect(
        await runCli({
          argv: [
            "doctor",
            "--url",
            loopbackUrl,
            "--data-dir",
            dataDir,
            "--home",
            fakeHome,
            "--bluebox-url",
            blueboxUrl,
          ],
          commands,
          rootDir: repoRoot,
          cwd: repoRoot,
          io: humanDoctor.io,
        }),
      ).toBe(0);
      expect(humanDoctor.out()).toContain("vibemux doctor");
      expect(humanDoctor.out()).toContain("[OK]");
      expect(humanDoctor.out()).not.toContain(adminSecret);
    } finally {
      if (prevToken === undefined) {
        delete process.env.VIBEMUX_TOKEN;
      } else {
        process.env.VIBEMUX_TOKEN = prevToken;
      }
      if (prevHome === undefined) {
        delete process.env.VIBEMUX_HOME;
      } else {
        process.env.VIBEMUX_HOME = prevHome;
      }
      await running.close();
      await new Promise<void>((resolveClosed) => {
        mockBluebox.close(() => resolveClosed());
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(symlinkDataDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(emptyHome, { recursive: true, force: true });
    }
  }, 30_000);

  test("voice status, voices, speak (--out and --json), and transcribe subcommands work end to end against daemon relay", async () => {
    const dataDir = makeTempDir("vibemux-cli-voice-data-");
    const workDir = makeTempDir("vibemux-cli-voice-files-");
    const wavBytes = Buffer.alloc(44 + 320);
    wavBytes.write("RIFF", 0, "ascii");
    wavBytes.writeUInt32LE(36 + 320, 4);
    wavBytes.write("WAVE", 8, "ascii");
    wavBytes.write("fmt ", 12, "ascii");
    wavBytes.writeUInt32LE(16, 16);
    wavBytes.writeUInt16LE(1, 20);
    wavBytes.writeUInt16LE(1, 22);
    wavBytes.writeUInt32LE(16000, 24);
    wavBytes.writeUInt32LE(32000, 28);
    wavBytes.writeUInt16LE(2, 32);
    wavBytes.writeUInt16LE(16, 34);
    wavBytes.write("data", 36, "ascii");
    wavBytes.writeUInt32LE(320, 40);

    const mockBluebox = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && parsed.pathname === "/health") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ ok: true, service: "bluebox", version: "0.1.0" }));
          return;
        }
        if (req.method === "GET" && parsed.pathname === "/voices") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              data: [
                {
                  id: "af_heart",
                  name: "Heart",
                  description: "Warm English female voice",
                  language: "en-US",
                  engine: "EngineParadee",
                  cloned: false,
                },
                {
                  id: "am_michael",
                  name: "Michael",
                  description: "Crisp English male voice",
                  language: "en-US",
                  engine: "EngineKokoro",
                  cloned: false,
                },
              ],
            }),
          );
          return;
        }
        if (req.method === "POST" && parsed.pathname === "/tts/bytes") {
          const payload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            readonly model_id?: string;
            readonly voice?: { readonly id?: string };
          };
          res.writeHead(200, {
            "content-type": "audio/wav",
            "content-length": String(wavBytes.length),
            "x-bluebox-engine": payload.model_id === "kokoro-82m" ? "EngineKokoro" : "EngineParadee",
            "x-bluebox-voice-id": payload.voice?.id ?? "af_heart",
            "x-bluebox-latency-ms": "29.4",
          });
          res.end(wavBytes);
          return;
        }
        if (req.method === "POST" && parsed.pathname === "/stt/transcribe") {
          res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              text: "Run all voice relay tests now",
              duration: 1.5,
              language: parsed.searchParams.get("language") ?? "en",
              engine: parsed.searchParams.get("model") === "phonon-2" ? "SttPhonon2" : "SttDefault",
              latencyMs: 112.2,
              isFinal: true,
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolveReady) => {
      mockBluebox.listen(0, "127.0.0.1", () => resolveReady());
    });
    const blueboxPort = (mockBluebox.address() as AddressInfo).port;
    const blueboxUrl = `http://127.0.0.1:${String(blueboxPort)}`;

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      blueboxUrl,
    });

    try {
      const statusRes = await runJson<{
        readonly available: boolean;
        readonly blueboxUrl: string;
        readonly defaultTtsModel: string;
        readonly defaultSttModel: string;
        readonly defaultVoiceId: string;
        readonly voices: readonly { readonly id: string }[];
      }>(["voice", "status", "--url", running.url]);
      expect(statusRes.code).toBe(0);
      expect(statusRes.payload.ok).toBe(true);
      expect(statusRes.payload.command).toBe("voice");
      expect(statusRes.payload.data?.available).toBe(true);
      expect(statusRes.payload.data?.blueboxUrl).toBe(blueboxUrl);
      expect(statusRes.payload.data?.defaultTtsModel).toBe("paradee-8m");
      expect(statusRes.payload.data?.defaultSttModel).toBe("phonon-2");
      expect(statusRes.payload.data?.defaultVoiceId).toBe("af_heart");
      expect(statusRes.payload.data?.voices.length).toBe(2);

      const voicesRes = await runJson<{
        readonly ok: boolean;
        readonly available: boolean;
        readonly voices: readonly { readonly id: string; readonly name: string }[];
      }>(["voice", "voices", "--url", running.url]);
      expect(voicesRes.code).toBe(0);
      expect(voicesRes.payload.ok).toBe(true);
      expect(voicesRes.payload.data?.available).toBe(true);
      expect(voicesRes.payload.data?.voices.map((v) => v.id)).toEqual(["af_heart", "am_michael"]);

      const outWavPath = path.join(workDir, "spoken.wav");
      const speakOutRes = await runJson<{
        readonly ok: boolean;
        readonly outputPath: string;
        readonly bytes: number;
        readonly engine: string;
        readonly voiceId: string;
        readonly latencyMs: number;
      }>([
        "voice",
        "speak",
        "--text",
        "All checks are green.",
        "--voice",
        "am_michael",
        "--model",
        "kokoro-82m",
        "--out",
        outWavPath,
        "--url",
        running.url,
      ]);
      expect(speakOutRes.code).toBe(0);
      expect(speakOutRes.payload.ok).toBe(true);
      expect(speakOutRes.payload.data?.outputPath).toBe(outWavPath);
      expect(speakOutRes.payload.data?.bytes).toBe(wavBytes.length);
      expect(speakOutRes.payload.data?.engine).toBe("EngineKokoro");
      expect(speakOutRes.payload.data?.voiceId).toBe("am_michael");
      const savedBytes = fs.readFileSync(outWavPath);
      expect(savedBytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(savedBytes.subarray(8, 12).toString("ascii")).toBe("WAVE");

      const speakJsonRes = await runJson<{
        readonly ok: boolean;
        readonly audioBase64: string;
        readonly mimeType: string;
        readonly text: string;
      }>(["voice", "speak", "--text", "Inline audio check", "--url", running.url]);
      expect(speakJsonRes.code).toBe(0);
      expect(speakJsonRes.payload.data?.mimeType).toBe("audio/wav");
      expect(Buffer.from(speakJsonRes.payload.data?.audioBase64 ?? "", "base64").subarray(0, 4).toString("ascii")).toBe(
        "RIFF",
      );

      const transcribeRes = await runJson<{
        readonly ok: boolean;
        readonly text: string;
        readonly duration: number;
        readonly language: string;
        readonly engine: string;
        readonly latencyMs: number;
        readonly isFinal: boolean;
      }>(["voice", "transcribe", "--file", outWavPath, "--model", "phonon-2", "--url", running.url]);
      expect(transcribeRes.code).toBe(0);
      expect(transcribeRes.payload.ok).toBe(true);
      expect(transcribeRes.payload.data?.text).toBe("Run all voice relay tests now");
      expect(transcribeRes.payload.data?.engine).toBe("SttPhonon2");
      expect(transcribeRes.payload.data?.isFinal).toBe(true);

      const symlinkAudio = path.join(workDir, "link.wav");
      fs.symlinkSync(outWavPath, symlinkAudio);
      const symlinkTranscribe = await runJson(["voice", "transcribe", "--file", symlinkAudio, "--url", running.url]);
      expect(symlinkTranscribe.code).toBe(1);
      expect(symlinkTranscribe.payload.ok).toBe(false);

      const symlinkOut = await runJson([
        "voice",
        "speak",
        "--text",
        "no overwrite",
        "--out",
        symlinkAudio,
        "--url",
        running.url,
      ]);
      expect(symlinkOut.code).toBe(1);
      expect(symlinkOut.payload.ok).toBe(false);
    } finally {
      await running.close();
      await new Promise<void>((resolveClosed) => {
        mockBluebox.close(() => resolveClosed());
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("chats ls/read/resume and node ssh-hosts/ssh commands work end-to-end", async () => {
    const dataDir = makeTempDir("vibemux-cli-chats-data-");
    const fakeHome = makeTempDir("vibemux-cli-chats-home-");
    const repoDir = makeTempDir("vibemux-cli-chats-repo-");
    const binDir = makeTempDir("vibemux-cli-chats-bin-");

    const claudeId = "12345678-aaaa-bbbb-cccc-1234567890ab";
    const claudeDir = path.join(fakeHome, ".claude", "projects", "-Users-test-cli-repo");
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, `${claudeId}.jsonl`),
      [
        JSON.stringify({
          type: "user",
          sessionId: claudeId,
          cwd: repoDir,
          timestamp: "2026-12-02T14:00:00Z",
          message: { role: "user", content: "Inspect daemon chats route" },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: claudeId,
          cwd: repoDir,
          timestamp: "2026-12-02T14:00:05Z",
          message: { role: "assistant", content: [{ type: "text", text: "All routes are authenticated." }] },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const sshDir = path.join(fakeHome, ".ssh");
    fs.mkdirSync(sshDir, { recursive: true });
    const sshConfigPath = path.join(sshDir, "config");
    fs.writeFileSync(
      sshConfigPath,
      "Host github.com\n  HostName github.com\n\nHost elizavps\n  HostName 203.0.113.20\n  User root\n",
      "utf8",
    );

    const fakeClaude = path.join(binDir, "claude");
    fs.writeFileSync(fakeClaude, "#!/bin/sh\necho \"CLI_CLAUDE:$*\"\nsleep 1\n", { mode: 0o755 });
    fs.chmodSync(fakeClaude, 0o755);
    const fakeSsh = path.join(binDir, "ssh");
    fs.writeFileSync(fakeSsh, "#!/bin/sh\necho \"CLI_SSH:$*\"\nsleep 1\n", { mode: 0o755 });
    fs.chmodSync(fakeSsh, 0o755);

    const prevPath = process.env.PATH ?? "";
    process.env.PATH = `${binDir}:${prevPath}`;
    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      homeDir: fakeHome,
      sshConfigPath,
      sshBinary: fakeSsh,
      claudeBinary: fakeClaude,
    });
    try {
      const lsRes = await runJson<{
        readonly ok: boolean;
        readonly chats: readonly { readonly id: string; readonly source: string; readonly title: string }[];
        readonly counts: { readonly claude: number; readonly total: number };
      }>(["chats", "ls", "--source", "claude", "--limit", "10", "--url", running.url]);
      expect(lsRes.code).toBe(0);
      expect(lsRes.payload.ok).toBe(true);
      expect(lsRes.payload.data?.counts.claude).toBe(1);
      expect(lsRes.payload.data?.chats[0]?.id).toBe(claudeId);

      const readRes = await runJson<{
        readonly ok: boolean;
        readonly chat: { readonly messages: readonly { readonly role: string; readonly text: string }[] };
      }>(["chats", "read", "claude", claudeId, "--url", running.url]);
      expect(readRes.code).toBe(0);
      expect(readRes.payload.data?.chat.messages.length).toBe(2);
      expect(readRes.payload.data?.chat.messages[0]?.text).toBe("Inspect daemon chats route");

      const resumeRes = await runJson<{
        readonly ok: boolean;
        readonly session: { readonly id: string; readonly harness: string };
        readonly project: { readonly rootPath: string };
      }>(["chats", "resume", "claude", claudeId, "--url", running.url]);
      expect(resumeRes.code).toBe(0);
      expect(resumeRes.payload.data?.session.harness).toBe("claude");
      expect(resumeRes.payload.data?.project.rootPath).toBe(fs.realpathSync(repoDir));

      const hostsRes = await runJson<{
        readonly ok: boolean;
        readonly hosts: readonly { readonly alias: string; readonly endpoint: string }[];
      }>(["node", "ssh-hosts", "--url", running.url]);
      expect(hostsRes.code).toBe(0);
      expect(hostsRes.payload.data?.hosts).toEqual([
        { alias: "elizavps", hostname: "203.0.113.20", user: "root", endpoint: "ssh://elizavps" },
      ]);

      const sshRes = await runJson<{
        readonly ok: boolean;
        readonly host: string;
        readonly session: { readonly id: string };
      }>(["node", "ssh", "elizavps", "--url", running.url]);
      expect(sshRes.code).toBe(0);
      expect(sshRes.payload.data?.host).toBe("elizavps");
      expect(Boolean(sshRes.payload.data?.session.id)).toBe(true);
    } finally {
      process.env.PATH = prevPath;
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(binDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("posture, config (show/set-webhook/init-lua), attach, and send --mode raw commands work end-to-end", async () => {
    const dataDir = makeTempDir("vibemux-cli-waveb-data-");
    const repoDir = makeTempDir("vibemux-cli-waveb-repo-");
    const workDir = makeTempDir("vibemux-cli-waveb-work-");

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
    });
    try {
      const postureInit = await runJson<{ readonly ok: true; readonly posture: string }>([
        "posture",
        "--url",
        running.url,
      ]);
      expect(postureInit.code).toBe(0);
      expect(postureInit.payload.data?.posture).toBe("supervised");

      const postureParanoid = await runJson<{ readonly ok: true; readonly posture: string }>([
        "posture",
        "paranoid",
        "--url",
        running.url,
      ]);
      expect(postureParanoid.code).toBe(0);
      expect(postureParanoid.payload.data?.posture).toBe("paranoid");

      const postureAuto = await runJson<{ readonly ok: true; readonly posture: string }>([
        "posture",
        "autonomous",
        "--url",
        running.url,
      ]);
      expect(postureAuto.code).toBe(0);
      expect(postureAuto.payload.data?.posture).toBe("autonomous");

      const postureBad = await runJson(["posture", "invalid-mode", "--url", running.url]);
      expect(postureBad.code).toBe(2);
      expect(postureBad.payload.ok).toBe(false);

      const cfgShow = await runJson<{
        readonly ok: true;
        readonly initLuaPresent: boolean;
        readonly config: { readonly terminal: { readonly defaultMode: string } };
      }>(["config", "show", "--url", running.url]);
      expect(cfgShow.code).toBe(0);
      expect(cfgShow.payload.data?.initLuaPresent).toBe(false);
      expect(cfgShow.payload.data?.config.terminal.defaultMode).toBe("clean");

      const cfgWebhook = await runJson<{
        readonly ok: true;
        readonly config: {
          readonly notifications: {
            readonly webhookUrl?: string;
            readonly webhookBearer?: string;
            readonly onBlocked: boolean;
            readonly onApproval: boolean;
            readonly onDone: boolean;
          };
        };
      }>([
        "config",
        "set-webhook",
        "https://ntfy.sh/vibemux-cli-test",
        "--bearer",
        "cli-secret-token-xyz",
        "--on-done",
        "true",
        "--url",
        running.url,
      ]);
      expect(cfgWebhook.code).toBe(0);
      expect(cfgWebhook.payload.data?.config.notifications.webhookUrl).toBe("https://ntfy.sh/vibemux-cli-test");
      expect(cfgWebhook.payload.data?.config.notifications.webhookBearer).toBe("***");
      expect(cfgWebhook.payload.data?.config.notifications.onDone).toBe(true);

      const cfgInitLua = await runJson<{
        readonly ok: true;
        readonly initLuaPresent: boolean;
        readonly initLuaRaw?: string;
      }>(["config", "init-lua", "--url", running.url]);
      expect(cfgInitLua.code).toBe(0);
      expect(cfgInitLua.payload.data?.initLuaPresent).toBe(true);
      expect(cfgInitLua.payload.data?.initLuaRaw?.includes("vibemux.setup")).toBe(true);

      const customLuaPath = path.join(workDir, "custom.lua");
      fs.writeFileSync(customLuaPath, 'vibemux.setup { terminal = { defaultMode = "terminal", fontSize = 15 } }\n', "utf8");
      const cfgCustomLua = await runJson<{
        readonly ok: true;
        readonly config: { readonly terminal: { readonly defaultMode: string; readonly fontSize?: number } };
      }>(["config", "init-lua", "--file", customLuaPath, "--url", running.url]);
      expect(cfgCustomLua.code).toBe(0);
      expect(cfgCustomLua.payload.data?.config.terminal.defaultMode).toBe("terminal");
      expect(cfgCustomLua.payload.data?.config.terminal.fontSize).toBe(15);

      await running.daemon.registerProject({ id: "cli-waveb", name: "CLI Wave B", rootPath: repoDir, harness: "shell" });

      const samplePng = path.join(workDir, "capture.png");
      fs.writeFileSync(samplePng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]));
      const attachRes = await runJson<{
        readonly ok: true;
        readonly attachment: {
          readonly id: string;
          readonly sessionId: string;
          readonly filename: string;
          readonly mimeType: string;
          readonly bytes: number;
          readonly path: string;
          readonly url: string;
        };
      }>(["attach", "cli-waveb", samplePng, "--url", running.url]);
      expect(attachRes.code).toBe(0);
      expect(attachRes.payload.data?.attachment.filename).toBe("capture.png");
      expect(attachRes.payload.data?.attachment.mimeType).toBe("image/png");
      expect(attachRes.payload.data?.attachment.bytes).toBe(10);
      expect(fs.existsSync(attachRes.payload.data?.attachment.path ?? "")).toBe(true);

      const symlinkPng = path.join(workDir, "link.png");
      fs.symlinkSync(samplePng, symlinkPng);
      const attachSymlink = await runJson(["attach", "cli-waveb", symlinkPng, "--url", running.url]);
      expect(attachSymlink.code).toBe(1);
      expect(attachSymlink.payload.ok).toBe(false);

      const rawSend = await runJson<{ readonly sent: boolean; readonly routedToSessionId?: string }>([
        "send",
        "cli-waveb",
        "echo CLI_RAW_OK\n",
        "--mode",
        "raw",
        "--url",
        running.url,
      ]);
      expect(rawSend.code).toBe(0);
      expect(rawSend.payload.data?.sent).toBe(true);
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("coordinator status/brain/ask and chats handoff commands work end-to-end", async () => {
    const dataDir = makeTempDir("vibemux-cli-coord-data-");
    const fakeHome = makeTempDir("vibemux-cli-coord-home-");
    const binDir = makeTempDir("vibemux-cli-coord-bin-");
    const agId = "99999999-aaaa-bbbb-cccc-dddddddddddd";
    const agDir = path.join(fakeHome, ".gemini", "antigravity", "brain", agId, ".system_generated", "logs");
    fs.mkdirSync(agDir, { recursive: true });
    fs.writeFileSync(
      path.join(agDir, "transcript.jsonl"),
      `${[
        JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>Review Wave C coordinator CLI</USER_REQUEST>", created_at: "2026-12-02T16:15:00Z" }),
        JSON.stringify({ type: "PLANNER_RESPONSE", content: "Ready to verify CLI coordinator commands.", created_at: "2026-12-02T16:16:00Z" }),
      ].join("\n")}\n`,
      "utf8",
    );
    const mockScript = [
      `#!${process.execPath}`,
      "process.stdout.write('MOCK_COORD_READY\\n');",
      "process.stdin.on('data', (chunk) => process.stdout.write('ECHO:' + chunk.toString('utf8')));",
    ].join("\n");
    const mockClaude = path.join(binDir, "mock-claude");
    const mockCodex = path.join(binDir, "mock-codex");
    fs.writeFileSync(mockClaude, mockScript, { mode: 0o755 });
    fs.writeFileSync(mockCodex, mockScript, { mode: 0o755 });

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      homeDir: fakeHome,
      claudeBinary: mockClaude,
      codexBinary: mockCodex,
      coordinatorUsePty: false,
      harnessesOverride: [
        { id: "claude", available: true, path: mockClaude },
        { id: "codex", available: true, path: mockCodex },
        { id: "shell", available: true, path: "/bin/sh" },
      ],
    });
    try {
      const statusRes = await runJson<{
        readonly ok: true;
        readonly brain: string;
        readonly activeHarness: string;
        readonly session: { readonly id: string };
        readonly contextSummary: { readonly discoveredChats: number; readonly posture: string };
      }>(["coordinator", "status", "--url", running.url]);
      expect(statusRes.code).toBe(0);
      expect(statusRes.payload.ok).toBe(true);
      expect(statusRes.payload.data?.brain).toBe("auto");
      expect(statusRes.payload.data?.activeHarness).toBe("claude");
      expect(statusRes.payload.data?.session.id).toBe("vibe-coordinator");
      expect(statusRes.payload.data?.contextSummary.discoveredChats).toBe(1);
      expect(statusRes.payload.data?.contextSummary.posture).toBe("supervised");

      const brainRes = await runJson<{
        readonly ok: true;
        readonly brain: string;
        readonly activeHarness: string;
      }>(["coordinator", "brain", "codex", "--url", running.url]);
      expect(brainRes.code).toBe(0);
      expect(brainRes.payload.data?.brain).toBe("codex");
      expect(brainRes.payload.data?.activeHarness).toBe("codex");

      const badBrainRes = await runJson(["coordinator", "brain", "invalid-brain", "--url", running.url]);
      expect(badBrainRes.code).toBe(2);
      expect(badBrainRes.payload.ok).toBe(false);

      const askRes = await runJson<{
        readonly ok: true;
        readonly sent: boolean;
        readonly session: { readonly id: string; readonly harness: string };
      }>(["coordinator", "ask", "Summarize", "workspace", "health", "--url", running.url]);
      expect(askRes.code).toBe(0);
      expect(askRes.payload.data?.sent).toBe(true);
      expect(askRes.payload.data?.session.id).toBe("vibe-coordinator");
      expect(askRes.payload.data?.session.harness).toBe("codex");

      const handoffRes = await runJson<{
        readonly ok: true;
        readonly session: { readonly id: string };
        readonly summary: { readonly id: string; readonly source: string };
      }>(["chats", "handoff", "antigravity", agId, "--prompt", "Take over review", "--url", running.url]);
      expect(handoffRes.code).toBe(0);
      expect(handoffRes.payload.data?.session.id).toBe("vibe-coordinator");
      expect(handoffRes.payload.data?.summary.id).toBe(agId);
      expect(handoffRes.payload.data?.summary.source).toBe("antigravity");
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(fakeHome, { recursive: true, force: true });
      fs.rmSync(binDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("attach-pty parsing helpers, service print, and node ping/pair-peer/bootstrap CLI commands work end-to-end", async () => {
    const first = parseSseChunkFrames(
      'event: chunk\ndata: {"seq":1,"text":"\\u001b[32mhello\\u001b[0m","oscState":"working","status":"working","oscMessage":""}\n\nevent: ready\ndata: {"ts":1}\n\nevent: chunk\ndata: {"seq":2,"text":"part',
    );
    expect(first.events).toHaveLength(1);
    expect(first.events[0]?.text).toBe("\u001b[32mhello\u001b[0m");
    expect(first.rest.startsWith("event: chunk")).toBe(true);

    const second = parseSseChunkFrames(`${first.rest}ial","oscState":"done","status":"done","oscMessage":""}\r\n\r\n`);
    expect(second.events).toHaveLength(1);
    expect(second.events[0]?.text).toBe("partial");
    expect(second.rest).toBe("");

    const noDetach = splitInputOnDetachKey(Buffer.from("ls -la\r", "utf8"));
    expect(noDetach.detached).toBe(false);
    expect(noDetach.before.toString("utf8")).toBe("ls -la\r");

    const withDetach = splitInputOnDetachKey(Buffer.from([0x61, 0x62, DETACH_KEY_BYTE, 0x63]));
    expect(withDetach.detached).toBe(true);
    expect(withDetach.before.toString("utf8")).toBe("ab");

    const clamped = resolveAttachTerminalSize({ columns: 999, rows: 2 });
    expect(clamped).toEqual({ cols: 400, rows: 5 });
    expect(resolveAttachTerminalSize(undefined)).toEqual({ cols: 120, rows: 30 });

    const systemdRes = await runJson<{
      readonly target: string;
      readonly fileName: string;
      readonly content: string;
    }>(["service", "print", "--systemd", "--port", "4410"]);
    expect(systemdRes.code).toBe(0);
    expect(systemdRes.payload.data?.target).toBe("systemd");
    expect(systemdRes.payload.data?.fileName).toBe("vibemux.service");
    expect(systemdRes.payload.data?.content).toContain("--port 4410");

    const launchdRes = await runJson<{
      readonly target: string;
      readonly fileName: string;
      readonly content: string;
    }>(["service", "print", "--launchd"]);
    expect(launchdRes.code).toBe(0);
    expect(launchdRes.payload.data?.target).toBe("launchd");
    expect(launchdRes.payload.data?.fileName).toBe("dev.vibemux.daemon.plist");
    expect(launchdRes.payload.data?.content).toContain("dev.vibemux.daemon");

    const conflictSvc = await runJson(["service", "print", "--systemd", "--launchd"]);
    expect(conflictSvc.code).toBe(2);

    const dataDir = makeTempDir("vibemux-cli-fleet-");
    const peerToken = "vbm_cli_peer_tok_445566";
    const peerCode = "CLI-PAIR-CODE";
    const peerServer = http.createServer((req, res) => {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (req.method === "GET" && pathname === "/api/health") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, service: "vibemux-daemon", detectedClis: ["claude", "node"] }));
        return;
      }
      if (req.method === "POST" && pathname === "/api/pairing/redeem") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ token: peerToken, expiresAt: null, label: "cli-peer" }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false }));
    });
    await new Promise<void>((resolveReady) => peerServer.listen(0, "127.0.0.1", () => resolveReady()));
    const peerPort = (peerServer.address() as AddressInfo).port;
    const peerUrl = `http://127.0.0.1:${String(peerPort)}`;

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
    });
    try {
      const payload = Buffer.from(JSON.stringify({ url: peerUrl, code: peerCode }), "utf8").toString("base64url");
      const pairRes = await runJson<{
        readonly ok: true;
        readonly paired: true;
        readonly node: { readonly id: string; readonly hasToken?: boolean };
      }>([
        "node",
        "pair-peer",
        `${peerUrl}/#pair=${payload}`,
        "--id",
        "cli-mac-peer",
        "--name",
        "CLI Peer Mac",
        "--url",
        running.url,
      ]);
      expect(pairRes.code).toBe(0);
      expect(pairRes.payload.data?.paired).toBe(true);
      expect(pairRes.payload.data?.node.id).toBe("cli-mac-peer");
      expect(pairRes.payload.data?.node.hasToken).toBe(true);
      expect(JSON.stringify(pairRes.payload)).not.toContain(peerToken);

      const pingRes = await runJson<{
        readonly ok: true;
        readonly results: readonly {
          readonly nodeId: string;
          readonly reachable: boolean;
          readonly detectedClis: readonly string[];
        }[];
      }>(["node", "ping", "cli-mac-peer", "--url", running.url]);
      expect(pingRes.code).toBe(0);
      expect(pingRes.payload.data?.results).toHaveLength(1);
      expect(pingRes.payload.data?.results[0]?.reachable).toBe(true);
      expect(pingRes.payload.data?.results[0]?.detectedClis).toEqual(["claude", "node"]);

      const bootRes = await runJson<{
        readonly ok: true;
        readonly host: string;
        readonly kind: string;
        readonly serviceFileName: string;
        readonly installCommand: string;
      }>(["node", "bootstrap", "pi-lab", "--kind", "RaspberryPi", "--url", running.url]);
      expect(bootRes.code).toBe(0);
      expect(bootRes.payload.data?.host).toBe("pi-lab");
      expect(bootRes.payload.data?.kind).toBe("RaspberryPi");
      expect(bootRes.payload.data?.serviceFileName).toBe("vibemux.service");
      expect(bootRes.payload.data?.installCommand).toContain("pi-lab");
    } finally {
      await running.close();
      await new Promise<void>((resolveClose) => {
        peerServer.close(() => resolveClose());
        peerServer.closeAllConnections();
      });
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("vault status/search and node screen CLI commands work end-to-end with zero secret leakage", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vibemux-cli-wave-e-"));
    const dataDir = path.join(tempRoot, "daemon");
    const dbPath = path.join(tempRoot, "nubstack.db");
    const ciphertextCanary = "Q0lQSEVSVEVYVF9DQ0FOT1RfTEVBSw==";
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`
        CREATE TABLE threads (thread_id TEXT PRIMARY KEY, title TEXT NOT NULL, space TEXT NOT NULL, source_id TEXT NOT NULL, latest_at INTEGER NOT NULL);
        CREATE TABLE items (item_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, space TEXT NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', logical_path TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
        CREATE VIRTUAL TABLE items_fts USING fts5(item_id UNINDEXED, title, body, author_name, source_id, space, logical_path);
        CREATE TABLE people (person_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, slug TEXT NOT NULL, retired INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
        CREATE TABLE secrets (cred_id TEXT PRIMARY KEY, label TEXT NOT NULL, iv_hex TEXT NOT NULL, tag_hex TEXT NOT NULL, ciphertext_b64 TEXT NOT NULL, created_at INTEGER NOT NULL, rotated_at INTEGER NOT NULL);
      `);
      const now = Date.now();
      db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?)").run("t1", "Mesh Runbook", "ops", "notes", now);
      db.prepare("INSERT INTO items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        "i1",
        "t1",
        "ops",
        "note",
        "notes",
        "VNC Screen Sharing Setup",
        "Use vnc://mac-studio.local:5900 for Mac screen access.",
        "ops/vnc.md",
        now,
      );
      db.prepare("INSERT INTO items_fts VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        "i1",
        "VNC Screen Sharing Setup",
        "Use vnc://mac-studio.local:5900 for Mac screen access.",
        "Ops",
        "notes",
        "ops",
        "ops/vnc.md",
      );
      db.prepare("INSERT INTO people VALUES (?, ?, ?, ?, ?)").run("p1", "Sam", "sam", 0, now);
      db.prepare("INSERT INTO secrets VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        "cred-vnc-key",
        "VNC Gateway Key",
        "00112233",
        "44556677",
        ciphertextCanary,
        now,
        now,
      );
    } finally {
      db.close();
    }

    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
      nubstackDbPath: dbPath,
      probeNubstackDaemon: false,
    });

    try {
      const vaultStatus = await runJson<{
        readonly ok: true;
        readonly available: boolean;
        readonly itemCount: number;
        readonly secretCount: number;
      }>(["vault", "status", "--url", running.url]);
      expect(vaultStatus.code).toBe(0);
      expect(vaultStatus.payload.data?.available).toBe(true);
      expect(vaultStatus.payload.data?.itemCount).toBe(1);
      expect(vaultStatus.payload.data?.secretCount).toBe(1);

      const vaultSearch = await runJson<{
        readonly ok: true;
        readonly available: boolean;
        readonly items: readonly { readonly id: string; readonly title: string; readonly kindLabel: string }[];
        readonly secrets: readonly { readonly credId: string; readonly label: string; readonly pointerTag: string }[];
      }>(["vault", "search", "VNC", "--kind", "notes", "--url", running.url]);
      expect(vaultSearch.code).toBe(0);
      expect(JSON.stringify(vaultSearch.payload)).not.toContain(ciphertextCanary);
      expect(vaultSearch.payload.data?.items[0]?.id).toBe("i1");
      expect(vaultSearch.payload.data?.items[0]?.kindLabel).toBe("Note");
      expect(vaultSearch.payload.data?.secrets[0]?.credId).toBe("cred-vnc-key");
      expect(vaultSearch.payload.data?.secrets[0]?.pointerTag).toContain("secret_handle");

      const vaultRead = await runJson<{
        readonly ok: true;
        readonly item: {
          readonly id: string;
          readonly title: string;
          readonly body: string;
          readonly kindLabel: string;
          readonly threadId?: string;
        };
      }>(["vault", "read", "i1", "--url", running.url]);
      expect(vaultRead.code).toBe(0);
      expect(JSON.stringify(vaultRead.payload)).not.toContain(ciphertextCanary);
      expect(vaultRead.payload.data?.item.id).toBe("i1");
      expect(vaultRead.payload.data?.item.kindLabel).toBe("Note");
      expect(vaultRead.payload.data?.item.threadId).toBe("t1");
      expect(vaultRead.payload.data?.item.body).toContain("vnc://mac-studio.local:5900");

      const vaultReadMissing = await runJson<{ readonly status?: number; readonly code?: string }>([
        "vault",
        "read",
        "missing-item",
        "--url",
        running.url,
      ]);
      expect(vaultReadMissing.code).toBe(1);
      expect(vaultReadMissing.payload.data?.status).toBe(404);
      expect(vaultReadMissing.payload.data?.code).toBe("NOT_FOUND");

      const setScreen = await runJson<{
        readonly ok: true;
        readonly nodeId: string;
        readonly vncUrl: string | null;
      }>(["node", "screen", "local", "vnc://mac-studio.local:5900", "--url", running.url]);
      expect(setScreen.code).toBe(0);
      expect(setScreen.payload.data).toEqual({
        ok: true,
        nodeId: "local",
        vncUrl: "vnc://mac-studio.local:5900",
      });

      const badScreen = await runJson<{ readonly code?: string }>([
        "node",
        "screen",
        "local",
        "javascript:alert(1)",
        "--url",
        running.url,
      ]);
      expect(badScreen.code).toBe(1);
      expect(badScreen.payload.data?.code).toBe("INVALID_VNC_URL");

      const clearScreen = await runJson<{
        readonly ok: true;
        readonly nodeId: string;
        readonly vncUrl: string | null;
      }>(["node", "screen", "local", "clear", "--url", running.url]);
      expect(clearScreen.code).toBe(0);
      expect(clearScreen.payload.data).toEqual({
        ok: true,
        nodeId: "local",
        vncUrl: null,
      });
    } finally {
      await running.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 30_000);

  test("antigravity-sidecar --install-manifest and attach-pty --watch / --reclaim preserve host control invariants", async () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vibemux-cli-waveg-"));
    const homeDir = path.join(tempRoot, "home");
    const repoDir = path.join(tempRoot, "repo");
    fs.mkdirSync(repoDir, { recursive: true });
    const running = await startDaemonServer({
      dataDir: path.join(tempRoot, "data"),
      host: "127.0.0.1",
      port: 0,
      homeDir,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
      smithersBinary: "",
    });
    try {
      const installed = await runJson<{
        readonly manifestPath: string;
        readonly manifest: { readonly command: string; readonly args: readonly string[]; readonly restart_policy: string };
        readonly configMutated: boolean;
      }>(["antigravity-sidecar", "--install-manifest", "--home", homeDir]);
      expect(installed.code).toBe(0);
      expect(installed.payload.data?.configMutated).toBe(false);
      expect(installed.payload.data?.manifest.command).toBe("vibemux");
      expect(installed.payload.data?.manifest.args).toContain("--serve");
      expect(fs.existsSync(installed.payload.data?.manifestPath ?? "")).toBe(true);
      expect(fs.existsSync(path.join(homeDir, ".gemini", "config", "config.json"))).toBe(false);

      await running.daemon.registerProject({ id: "cli-pty", name: "CLI PTY", rootPath: repoDir, harness: "shell" });
      await running.daemon.spawnSession({
        id: "cli-pty-sess",
        projectId: "cli-pty",
        harness: "shell",
        command: "/bin/sh",
        cols: 120,
        rows: 34,
        usePty: true,
      });

      const taken = await running.daemon.takeOverSessionControl("cli-pty-sess", {
        clientId: "ios-cli-test",
        clientKind: "ios",
        cols: 60,
        rows: 20,
      });
      expect(taken.control.controllerKind).toBe("ios");

      const badCombo = await runJson(["attach-pty", "cli-pty-sess", "--watch", "--reclaim", "--url", running.url]);
      expect(badCombo.code).toBe(2);

      const watchProc = spawn(process.execPath, [mainPath, "attach-pty", "cli-pty-sess", "--watch", "--url", running.url, "--json"], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let watchOut = "";
      watchProc.stdout.on("data", (chunk: Buffer) => {
        watchOut += chunk.toString("utf8");
      });
      await sleepMs(250);
      watchProc.stdin.write(Buffer.from("echo SHOULD_NOT_RUN\n", "utf8"));
      await sleepMs(150);
      watchProc.stdin.write(Buffer.from([DETACH_KEY_BYTE]));
      watchProc.stdin.end();
      const [watchExit] = (await once(watchProc, "close")) as [number | null];
      expect(watchExit).toBe(0);
      const watchParsed = JSON.parse(watchOut) as { readonly ok: boolean; readonly data?: { readonly watch?: boolean; readonly reason?: string } };
      expect(watchParsed.ok).toBe(true);
      expect(watchParsed.data?.watch).toBe(true);
      expect(watchParsed.data?.reason).toBe("ctrl-]");

      const afterWatchCtrl = await running.daemon.getSessionControl("cli-pty-sess");
      expect(afterWatchCtrl.control.controllerClientId).toBe("ios-cli-test");
      expect((await running.daemon.captureSession("cli-pty-sess")).text).not.toContain("SHOULD_NOT_RUN");

      const reclaimProc = spawn(
        process.execPath,
        [mainPath, "attach-pty", "cli-pty-sess", "--reclaim", "--url", running.url, "--json"],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      let reclaimOut = "";
      reclaimProc.stdout.on("data", (chunk: Buffer) => {
        reclaimOut += chunk.toString("utf8");
      });
      await sleepMs(250);
      reclaimProc.stdin.write(Buffer.from([DETACH_KEY_BYTE]));
      reclaimProc.stdin.end();
      const [reclaimExit] = (await once(reclaimProc, "close")) as [number | null];
      expect(reclaimExit).toBe(0);
      const reclaimParsed = JSON.parse(reclaimOut) as {
        readonly ok: boolean;
        readonly data?: { readonly reclaimed?: boolean };
      };
      expect(reclaimParsed.ok).toBe(true);
      expect(reclaimParsed.data?.reclaimed).toBe(true);

      const afterCtrl = await running.daemon.getSessionControl("cli-pty-sess");
      expect(afterCtrl.control.controllerClientId).toBeNull();
      expect(afterCtrl.control.activeCols).toBe(120);
      expect(afterCtrl.control.activeRows).toBe(34);
    } finally {
      await running.close();
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 30_000);

  test("supports status --agents cache/keep-awake, mcp up auth proxy, spawn flags, and close/undo-close", async () => {
    const dataDir = makeTempDir("vibemux-cli-v043-data-");
    const repoDir = makeTempDir("vibemux-cli-v043-repo-");
    const running = await startDaemonServer({ dataDir, host: "127.0.0.1", port: 0, harnessesOverride: [] });
    const prevSecret = process.env.VIBEMUX_TEST_UPSTREAM_TOKEN;
    process.env.VIBEMUX_TEST_UPSTREAM_TOKEN = "cli-mcp-upstream-secret-987654";
    try {
      await running.daemon.registerProject({ id: "cli-ops", name: "CLI Ops", rootPath: repoDir });

      const spawned = await runJson<{
        readonly session: { readonly id: string; readonly alwaysResume?: boolean; readonly notifyOnCompletion?: boolean };
      }>([
        "spawn",
        "--project",
        "cli-ops",
        "--id",
        "cli-child-ops",
        "--harness",
        "shell",
        "--command",
        "sleep 20",
        "--no-pty",
        "--notify-on-completion",
        "--always-resume",
        "--url",
        running.url,
      ]);
      expect(spawned.code).toBe(0);
      expect(spawned.payload.data?.session.alwaysResume).toBe(true);
      expect(spawned.payload.data?.session.notifyOnCompletion).toBe(true);

      const statusRes = await runJson<{
        readonly ok: true;
        readonly agents: readonly { readonly sessionId: string; readonly alwaysResume?: boolean }[];
        readonly keepAwake?: { readonly enabled: boolean };
      }>(["status", "--agents", "--url", running.url]);
      expect(statusRes.code).toBe(0);
      expect(statusRes.payload.data?.keepAwake).toBeDefined();
      expect(statusRes.payload.data?.agents.some((a) => a.sessionId === "cli-child-ops" && a.alwaysResume)).toBe(true);

      const mcpAdd = await runJson<{ readonly ok: true; readonly upstream: { readonly name: string; readonly proxyUrl: string } }>([
        "mcp",
        "up",
        "add",
        "--name",
        "linear-mcp",
        "--target",
        "http://127.0.0.1:4999/mcp",
        "--auth",
        "bearer",
        "--token-env",
        "VIBEMUX_TEST_UPSTREAM_TOKEN",
        "--url",
        running.url,
      ]);
      expect(mcpAdd.code).toBe(0);
      expect(mcpAdd.payload.data?.upstream.name).toBe("linear-mcp");
      expect(JSON.stringify(mcpAdd.payload)).not.toContain("cli-mcp-upstream-secret-987654");

      const mcpLs = await runJson<{ readonly upstreams: readonly { readonly name: string; readonly hasSecret: boolean }[] }>([
        "mcp",
        "up",
        "ls",
        "--url",
        running.url,
      ]);
      expect(mcpLs.code).toBe(0);
      expect(mcpLs.payload.data?.upstreams.some((u) => u.name === "linear-mcp" && u.hasSecret)).toBe(true);

      const mcpRm = await runJson<{ readonly deleted: boolean }>([
        "mcp",
        "up",
        "rm",
        "linear-mcp",
        "--url",
        running.url,
      ]);
      expect(mcpRm.code).toBe(0);
      expect(mcpRm.payload.data?.deleted).toBe(true);

      const closed = await runJson<{ readonly pendingClose: boolean; readonly undoClose: { readonly ptyAlive: boolean } }>([
        "close",
        "cli-child-ops",
        "--grace",
        "60",
        "--url",
        running.url,
      ]);
      expect(closed.code).toBe(0);
      expect(closed.payload.data?.pendingClose).toBe(true);
      expect(closed.payload.data?.undoClose.ptyAlive).toBe(true);

      const restored = await runJson<{ readonly restored: boolean; readonly session: { readonly id: string; readonly alive: boolean } }>([
        "undo-close",
        "cli-child-ops",
        "--url",
        running.url,
      ]);
      expect(restored.code).toBe(0);
      expect(restored.payload.data?.restored).toBe(true);
      expect(restored.payload.data?.session.alive).toBe(true);
    } finally {
      if (prevSecret === undefined) delete process.env.VIBEMUX_TEST_UPSTREAM_TOKEN;
      else process.env.VIBEMUX_TEST_UPSTREAM_TOKEN = prevSecret;
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("remote status, remote screen-setup, and enhanced node screen validate Tailscale-only links and reject 0.0.0.0", async () => {
    const dataDir = makeTempDir("vibemux-cli-remote-");
    const tsJson = JSON.stringify({
      BackendState: "Running",
      CurrentTailnet: { Name: "studio.tailnet.ts.net", MagicDNSEnabled: true },
      Self: {
        HostName: "mac-studio",
        DNSName: "mac-studio.tailnet.ts.net.",
        TailscaleIPs: ["100.64.0.12", "fd7a:115c:a1e0::12"],
      },
    });
    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
      coordinatorUsePty: false,
      remoteProbeOptions: {
        platform: "darwin",
        tailscaleBinary: "/opt/homebrew/bin/tailscale",
        websockifyBinary: "/opt/homebrew/bin/websockify",
        novncWebDir: "/opt/homebrew/share/novnc",
        caffeinatePath: "/usr/bin/caffeinate",
        interfaces: {
          utun4: [{ address: "100.64.0.12", family: "IPv4", internal: false }],
        },
        runner: (binary, args) => {
          if (binary.includes("tailscale") && args[0] === "status") {
            return Promise.resolve({ stdout: tsJson, stderr: "", exitCode: 0 });
          }
          if (binary === "/bin/launchctl" && args[1] === "system/com.apple.screensharing") {
            return Promise.resolve({
              stdout: "system/com.apple.screensharing = {\n\tstate = waiting\n}\n",
              stderr: "",
              exitCode: 0,
            });
          }
          return Promise.resolve({ stdout: "", stderr: "", exitCode: 1 });
        },
        tcpProbe: () => Promise.resolve(true),
      },
    });
    try {
      const statusRes = await runJson<{
        readonly source: string;
        readonly readyForRemotePhone: boolean;
        readonly readyForScreenControl: boolean;
        readonly tailscale: { readonly ipv4: string | null; readonly magicDnsName: string | null };
        readonly screenSharing: { readonly tailscaleVncUrl: string | null; readonly ready: boolean };
      }>(["remote", "status", "--url", running.url]);
      expect(statusRes.code).toBe(0);
      expect(statusRes.payload.ok).toBe(true);
      expect(statusRes.payload.data?.source).toBe("daemon");
      expect(statusRes.payload.data?.readyForRemotePhone).toBe(true);
      expect(statusRes.payload.data?.readyForScreenControl).toBe(true);
      expect(statusRes.payload.data?.tailscale.ipv4).toBe("100.64.0.12");
      expect(statusRes.payload.data?.tailscale.magicDnsName).toBe("mac-studio.tailnet.ts.net");
      expect(statusRes.payload.data?.screenSharing.tailscaleVncUrl).toBe("vnc://100.64.0.12");

      const setupRes = await runJson<{
        readonly vncLinks: { readonly tailscaleIp: string | null; readonly magicDns: string | null };
        readonly websockify: {
          readonly bindHost: string;
          readonly command: string;
          readonly tailscaleServeCommand: string;
          readonly novncUrl: string;
        };
      }>(["remote", "screen-setup", "--url", running.url]);
      expect(setupRes.code).toBe(0);
      expect(setupRes.payload.data?.vncLinks.tailscaleIp).toBe("vnc://100.64.0.12");
      expect(setupRes.payload.data?.vncLinks.magicDns).toBe("vnc://mac-studio.tailnet.ts.net");
      expect(setupRes.payload.data?.websockify.bindHost).toBe("127.0.0.1");
      expect(setupRes.payload.data?.websockify.command).toContain("127.0.0.1:6080");
      expect(setupRes.payload.data?.websockify.command).not.toContain("0.0.0.0");
      expect(setupRes.payload.data?.websockify.novncUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");

      const tailscaleBindSetup = await runJson<{
        readonly websockify: { readonly bindHost: string; readonly command: string };
      }>(["remote", "screen-setup", "--bind", "tailscale", "--url", running.url]);
      expect(tailscaleBindSetup.code).toBe(0);
      expect(tailscaleBindSetup.payload.data?.websockify.bindHost).toBe("100.64.0.12");
      expect(tailscaleBindSetup.payload.data?.websockify.command).toContain("100.64.0.12:6080");

      const unsafeBind = await runJson<{ readonly code?: string }>([
        "remote",
        "screen-setup",
        "--bind-host",
        "0.0.0.0",
        "--url",
        running.url,
      ]);
      expect(unsafeBind.code).toBe(2);
      expect(unsafeBind.payload.ok).toBe(false);
      expect(unsafeBind.payload.data?.code).toBe("INVALID_BIND_HOST");

      const unsafeNodeScreen = await runJson<{ readonly code?: string }>([
        "node",
        "screen",
        "local",
        "http://0.0.0.0:6080/vnc.html",
        "--url",
        running.url,
      ]);
      expect(unsafeNodeScreen.code).toBe(1);
      expect(unsafeNodeScreen.payload.ok).toBe(false);
      expect(unsafeNodeScreen.payload.data?.code).toBe("INVALID_VNC_URL");

      const autoVnc = await runJson<{ readonly ok: true; readonly nodeId: string; readonly vncUrl: string | null }>([
        "node",
        "screen",
        "local",
        "auto",
        "--url",
        running.url,
      ]);
      expect(autoVnc.code).toBe(0);
      expect(autoVnc.payload.data?.vncUrl).toBe("vnc://100.64.0.12");

      const autoHttps = await runJson<{ readonly ok: true; readonly nodeId: string; readonly vncUrl: string | null }>([
        "node",
        "screen",
        "local",
        "auto",
        "--https",
        "--url",
        running.url,
      ]);
      expect(autoHttps.code).toBe(0);
      expect(autoHttps.payload.data?.vncUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");

      const inspectNodeScreen = await runJson<{
        readonly vncUrl: string | null;
        readonly suggestedTailscaleVncUrl: string | null;
      }>(["node", "screen", "local", "--url", running.url]);
      expect(inspectNodeScreen.code).toBe(0);
      expect(inspectNodeScreen.payload.data?.vncUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");
      expect(inspectNodeScreen.payload.data?.suggestedTailscaleVncUrl).toBe("vnc://100.64.0.12");

      const offlineFallback = await runJson<{ readonly source: string; readonly ok: boolean }>([
        "remote",
        "status",
        "--url",
        "http://127.0.0.1:1",
      ]);
      expect(offlineFallback.code).toBe(0);
      expect(offlineFallback.payload.data?.source).toBe("local-probe");
      expect(offlineFallback.payload.data?.ok).toBe(true);
    } finally {
      await running.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  }, 30_000);
});
