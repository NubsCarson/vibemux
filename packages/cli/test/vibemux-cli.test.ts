// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"; spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"; spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"; spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { execFileSync, spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { scheduler } from "node:timers/promises";
import { startDaemonServer } from "@vibemux/daemon";
import { describe, expect, test } from "vitest";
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
  return scheduler.wait(ms);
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
        expect(tools.length).toBe(13);
        const toolNames = tools.map((tool) => tool.name);
        expect(toolNames).toContain("vibemux_bridge_dispatch");
        expect(toolNames).toContain("vibemux_diff");
        expect(toolNames).toContain("vibemux_rollback");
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
});
