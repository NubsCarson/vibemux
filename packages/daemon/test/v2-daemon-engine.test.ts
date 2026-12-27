// spec/core/agentStatus.md, "Story: Orchestrate unified OSC 7501 agent status, monotonic turn tracking, owner-only approval gates, peek, and local voice selection"
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  AgentStatusEngine,
  AgentWaitQueue,
  ApprovalRegistry,
  HexEmbeddedAdapter,
  Osc7501StreamParser,
  PTY_SCROLLBACK_MAX_BYTES,
  PtyHolder,
  Utf8BoundaryStripper,
  VoiceStateManager,
  applyVoiceTextPipeline,
  assertContainedRepoRelPath,
  assertValidVoiceSelection,
  encodeOsc7501,
  getProjectDiffFiles,
  handleMcpJsonRpc,
  runProjectDiffFileAction,
  startDaemonServer,
  stripEscapeSequences,
  validateApprovalResponsePayload,
  type RunningDaemonServer,
} from "../src/index.vibe";

const tempDirs: string[] = [];
const servers: RunningDaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initTempGitRepo(): string {
  const repoDir = makeTempDir("vibemux-v2-git-");
  const git = (args: string[]) => {
    const res = spawnSync("git", ["-C", repoDir, ...args], { encoding: "utf8" });
    if (res.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
    }
    return res.stdout;
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test User"]);
  writeFileSync(join(repoDir, "README.md"), "line1\nline2\n", "utf8");
  writeFileSync(join(repoDir, "app.ts"), "export const v = 1;\n", "utf8");
  git(["add", "."]);
  git(["commit", "-m", "initial"]);
  return repoDir;
}

async function startTestServer(dataDir: string): Promise<RunningDaemonServer> {
  const running = await startDaemonServer({
    host: "127.0.0.1",
    port: 0,
    dataDir,
    harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
    coordinatorUsePty: false,
  });
  servers.push(running);
  return running;
}

function runAfterMs(ms: number, fn: () => void): void {
  Effect.runFork(Effect.sleep(Duration.millis(ms)).pipe(Effect.andThen(Effect.sync(fn))));
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave 1B: Native OSC 7501 + PTY Agent Status Engine", () => {
  it("parses chunked OSC 7501 streams, encodes round-trip, tracks child records & clear, and increments turn monotonically", () => {
    const parser = new Osc7501StreamParser();
    const encoded = encodeOsc7501(
      {
        state: "blocked",
        kind: "permission",
        progress: 40,
        app: "claude-code",
        title: "Run tests",
        msg: "Apply these changes?",
      },
      "build/test",
    );

    const reports = [];
    let visible = "";
    const wrapped = `before${encoded}after`;
    for (let i = 0; i < wrapped.length; i += 3) {
      const res = parser.feed(wrapped.slice(i, i + 3));
      visible += res.text;
      reports.push(...res.reports);
    }
    expect(visible).toBe("beforeafter");
    expect(reports).toHaveLength(1);
    expect(reports[0]).toEqual({
      state: "blocked",
      id: "build/test",
      kind: "permission",
      progress: 40,
      app: "claude-code",
      title: "Run tests",
      msg: "Apply these changes?",
    });

    const engine = new AgentStatusEngine({ idleDebounceMs: 0 });
    expect(engine.applyReport("s1", { state: "idle", id: "", app: "", title: "", msg: "" }).turnEnded).toBe(false);
    engine.applyReport("s1", { state: "working", id: "", app: "", title: "", msg: "" });
    expect(engine.applyReport("s1", { state: "done", id: "", app: "", title: "", msg: "" }).turnEnded).toBe(true);
    engine.applyReport("s1", { state: "working", id: "", app: "", title: "", msg: "" });
    expect(engine.applyReport("s1", { state: "blocked", id: "", kind: "permission", app: "", title: "Approve", msg: "Run?" }).turnEnded).toBe(true);
    engine.applyReport("s1", { state: "working", id: "", app: "", title: "", msg: "" });
    expect(engine.applyReport("s1", { state: "clear", id: "", app: "", title: "", msg: "" }).turnEnded).toBe(true);
    engine.applyReport("s1", { state: "working", id: "", app: "", title: "", msg: "" });
    expect(engine.applyReport("s1", { state: "done", id: "sub", app: "", title: "", msg: "" }).turnEnded).toBe(false);
    expect(engine.resetSession("s1").turnEnded).toBe(true);
    expect(engine.getTurn("s1")).toBe(4);

    for (const id of ["build", "build/test", "buildx", "deploy"]) {
      engine.applyReport("s2", { state: "working", id, app: "", title: "", msg: "" });
    }
    engine.applyReport("s2", { state: "clear", id: "build", app: "", title: "", msg: "" });
    const snap = engine.getStatus("s2");
    expect(Object.keys(snap?.records ?? {}).sort()).toEqual(["buildx", "deploy"]);

    for (let i = 0; i < 270; i += 1) {
      engine.applyReport("s3", { state: "working", id: `job-${String(i)}`, app: "", title: "", msg: "" });
    }
    expect(Object.keys(engine.getStatus("s3")?.records ?? {}).length).toBeLessThanOrEqual(255);
  });

  it("classifies non-7501 heuristic prompts and sorts blocked sessions first", () => {
    const engine = new AgentStatusEngine({ idleDebounceMs: 0 });
    engine.ensureSession("idle-1", "p1", "idle");
    engine.ingestPtyChunk("work-1", "⠋ Thinking...", "p1");
    engine.ingestPtyChunk("block-1", "Do you want to proceed? (y/n) ", "p1");
    engine.ingestPtyChunk("auth-1", "Authentication required. Please log in to continue.", "p1");

    const sorted = engine.listStatuses();
    expect(sorted[0]?.state).toBe("blocked");
    expect(sorted[1]?.state).toBe("blocked");
    const blockedKinds = sorted.slice(0, 2).map((s) => s.kind).sort();
    expect(blockedKinds).toEqual(["auth", "permission"]);
    expect(sorted[2]?.sessionId).toBe("work-1");
    expect(sorted[3]?.sessionId).toBe("idle-1");
  });
});

describe("Wave 1B: Race-Free wait & put Agent Orchestration", () => {
  it("handles UTF-8 multi-byte characters split across arbitrary byte boundaries without U+FFFD", () => {
    expect(stripEscapeSequences("\x1b[31mRE\x1b[0mADY\x1b]2;t\x07!\r\n")).toBe("READY!\n");

    const sample = Buffer.from("é 준비 ✓ 완료 🚀\n", "utf8");
    for (let cut = 0; cut <= sample.length; cut += 1) {
      const stripper = new Utf8BoundaryStripper();
      const out = stripper.push(sample.subarray(0, cut)) + stripper.push(sample.subarray(cut));
      expect(out).toBe("é 준비 ✓ 완료 🚀\n");
      expect(stripper.hasHeld()).toBe(false);
    }

    const byteStripper = new Utf8BoundaryStripper();
    let assembled = "";
    for (let i = 0; i < sample.length; i += 1) {
      assembled += byteStripper.push(sample.subarray(i, i + 1));
    }
    expect(assembled).toBe("é 준비 ✓ 완료 🚀\n");
  });

  it("supports afterTurn, output match, children, message wakeup, and timeout", async () => {
    const engine = new AgentStatusEngine({ idleDebounceMs: 0 });
    const aliveMap = new Map<string, boolean>([
      ["parent", true],
      ["child-1", true],
      ["child-2", true],
    ]);
    const queue = new AgentWaitQueue({
      statusEngine: engine,
      getSessionInfo: (id) => ({
        sessionId: id,
        alive: aliveMap.get(id) ?? false,
        exitCode: null,
        signal: null,
        childIds: id === "parent" ? ["child-1", "child-2"] : [],
      }),
    });

    engine.applyReport("parent", { state: "working", id: "", app: "", title: "", msg: "" });
    engine.applyReport("parent", { state: "done", id: "", app: "", title: "", msg: "" });
    const afterRes = await queue.wait("parent", { afterTurn: 0, timeoutMs: 2000 });
    expect(afterRes.ended).toBe(true);
    expect(afterRes.reason).toBe("status");
    expect(afterRes.turn).toBe(1);

    engine.applyReport("parent", { state: "working", id: "", app: "", title: "", msg: "" });
    const waitOut = queue.wait("parent", { output: "완료 🚀", timeoutMs: 2000 });
    const utf8Bytes = Buffer.from("\x1b[32m완료 🚀\x1b[0m\n", "utf8");
    queue.notifyOutput("parent", utf8Bytes.subarray(0, 7));
    queue.notifyOutput("parent", utf8Bytes.subarray(7));
    const outRes = await waitOut;
    expect(outRes.ended).toBe(true);
    expect(outRes.reason).toBe("output");

    engine.applyReport("child-1", { state: "working", id: "", app: "", title: "", msg: "" });
    engine.applyReport("child-2", { state: "idle", id: "", app: "", title: "", msg: "" });
    const waitKids = queue.wait("parent", { children: true, timeoutMs: 2000 });
    runAfterMs(20, () => {
      engine.applyReport("child-1", { state: "done", id: "", app: "", title: "", msg: "" });
    });
    const kidsRes = await waitKids;
    expect(kidsRes.ended).toBe(true);
    expect(kidsRes.reason).toBe("children");
    expect(kidsRes.children).toHaveLength(2);

    const waitMsg = queue.wait("parent", { waiterSessionId: "agent-a", timeoutMs: 2000 });
    runAfterMs(15, () => {
      queue.notifyMessage("agent-a", "human-peer");
    });
    const msgRes = await waitMsg;
    expect(msgRes.ended).toBe(false);
    expect(msgRes.reason).toBe("message");
    expect(msgRes.from).toBe("human-peer");

    const timeoutRes = await queue.wait("parent", { timeoutMs: 30 });
    expect(timeoutRes.ended).toBe(false);
    expect(timeoutRes.reason).toBe("timeout");
    expect(aliveMap.get("parent")).toBe(true);
  });
});

describe("Wave 1B: Detached Restart-Resilient PTY Persistence", () => {
  it("atomically persists 128 KB scrollback + status/turn with 0o600 mode and restores cleanly", () => {
    const dir = makeTempDir("vibemux-pty-holder-");
    const holder = new PtyHolder({ dataDir: dir, flushDebounceMs: 0, useTmux: false });
    holder.registerSession({
      id: "sess-1",
      projectId: "proj-1",
      cwd: dir,
      command: "/bin/sh",
      args: ["-l"],
      harness: "shell",
    });
    const big = "A".repeat(PTY_SCROLLBACK_MAX_BYTES + 1024) + "TAIL_MARKER";
    holder.appendScrollback("sess-1", big);
    holder.updateStatus("sess-1", "blocked", 3);
    holder.flushSync();

    const mode = statSync(holder.statePath).mode & 0o777;
    expect(mode).toBe(0o600);

    const restored = new PtyHolder({ dataDir: dir, flushDebounceMs: 0, useTmux: false });
    const snap = restored.getSession("sess-1");
    expect(snap).not.toBeNull();
    expect(snap?.lastStatus).toBe("blocked");
    expect(snap?.turn).toBe(3);
    expect(snap?.scrollback.endsWith("TAIL_MARKER")).toBe(true);
    expect(Buffer.byteLength(snap?.scrollback ?? "", "utf8")).toBeLessThanOrEqual(PTY_SCROLLBACK_MAX_BYTES);

    expect(restored.planTmuxBacking("sess-1", dir, "/bin/sh", [])).toBeNull();
    const withFakeTmux = new PtyHolder({ dataDir: dir, useTmux: true, tmuxBinary: "/usr/bin/tmux" });
    const plan = withFakeTmux.planTmuxBacking("sess-1", dir, "/bin/sh", ["-i"]);
    expect(plan?.enabled).toBe(true);
    expect(plan?.tmuxSessionName).toBe("vibemux-sess-1");
    expect(plan?.args).toContain("new-session");
  });
});

describe("Wave 1B: Per-File Diff Review + Stage/Unstage/Revert + Path Containment", () => {
  it("lists per-file diffs, stages, unstages, reverts, and blocks path traversal", () => {
    const repo = initTempGitRepo();
    writeFileSync(join(repo, "app.ts"), "export const v = 2;\nexport const w = 3;\n", "utf8");
    writeFileSync(join(repo, "new-file.txt"), "hello world\n", "utf8");

    const initial = getProjectDiffFiles(repo);
    expect(initial.isRepo).toBe(true);
    expect(initial.files.map((f) => f.path).sort()).toEqual(["app.ts", "new-file.txt"]);
    const appFile = initial.files.find((f) => f.path === "app.ts");
    expect(appFile?.status).toBe("modified");
    expect(appFile?.additions).toBe(2);
    expect(appFile?.deletions).toBe(1);
    expect(appFile?.hunks.length).toBeGreaterThan(0);

    const staged = runProjectDiffFileAction(repo, { path: "app.ts", action: "stage" });
    expect(staged.files.find((f) => f.path === "app.ts")?.staged).toBe(true);

    const unstaged = runProjectDiffFileAction(repo, { path: "app.ts", action: "unstage" });
    expect(unstaged.files.find((f) => f.path === "app.ts")?.staged).toBe(false);

    runProjectDiffFileAction(repo, { path: "app.ts", action: "revert" });
    expect(readFileSync(join(repo, "app.ts"), "utf8")).toBe("export const v = 1;\n");
    const afterRevert = runProjectDiffFileAction(repo, { path: "new-file.txt", action: "revert" });
    expect(afterRevert.files).toHaveLength(0);
    expect(existsSync(join(repo, "new-file.txt"))).toBe(false);

    expect(() => assertContainedRepoRelPath(repo, "../outside.txt")).toThrow();
    expect(() => assertContainedRepoRelPath(repo, "/etc/passwd")).toThrow();
    expect(() => assertContainedRepoRelPath(repo, ".git/config")).toThrow();
    expect(() => assertContainedRepoRelPath(repo, "sub/../../escape.txt")).toThrow();
  });
});

describe("Wave 1B: Standalone + Optional Local Hex Voice Engine", () => {
  it("applies deterministic vocabulary & cleanup rules and persists 7-day searchable history", () => {
    const dir = makeTempDir("vibemux-voice-");
    let clock = 1_700_000_000_000;
    const mgr = new VoiceStateManager({ dataDir: dir, now: () => clock, env: { PATH: "" } });

    const cfg = mgr.getConfig();
    expect(cfg.engine).toBe("native");
    expect(typeof cfg.hexAvailable).toBe("boolean");
    expect(cfg.vocabulary).toContain("vibemux");

    mgr.updateConfig({
      vocabulary: ["vibemux", "TypeScript", "OSC 7501"],
      cleanupRules: [
        { find: "vibe mux", replace: "vibemux" },
        { find: "ship it", replace: "pnpm run build", scope: "my-app" },
      ],
    });

    const processed = applyVoiceTextPipeline(
      "please run vibe mux with typescript and ship it",
      ["vibemux", "TypeScript"],
      [
        { find: "vibe mux", replace: "vibemux" },
        { find: "ship it", replace: "pnpm run build", scope: "my-app" },
      ],
      "my-app",
    );
    expect(processed).toBe("please run vibemux with TypeScript and pnpm run build");

    mgr.processAndRecordTranscript({ rawText: "old note", engine: "native", appOrProject: "demo", durationMs: 500 });
    clock += 8 * 24 * 60 * 60 * 1000;
    mgr.processAndRecordTranscript({ rawText: "vibe mux status check", engine: "native", appOrProject: "demo", durationMs: 420 });

    const history = mgr.listHistory("vibemux");
    expect(history).toHaveLength(1);
    expect(history[0]?.text).toBe("vibemux status check");
    expect(statSync(mgr.statePath).mode & 0o777).toBe(0o600);
  });

  it("spawns mocked local Hex embedded helper, reuses it across calls, and shuts down cleanly", async () => {
    const dir = makeTempDir("vibemux-hex-mock-");
    const mockScript = join(dir, "mock-hex.mjs");
    writeFileSync(
      mockScript,
      [
        "import http from 'node:http';",
        "let calls = 0;",
        "const token = 'hex-test-token-1234567890';",
        "const server = http.createServer((req, res) => {",
        "  if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401); res.end(); return; }",
        "  calls += 1;",
        "  const chunks = [];",
        "  req.on('data', (c) => chunks.push(c));",
        "  req.on('end', () => {",
        "    res.writeHead(200, { 'content-type': 'application/json' });",
        "    res.end(JSON.stringify({ transcript: 'vibe mux call ' + calls, durationMs: 123 }));",
        "  });",
        "});",
        "server.listen(0, '127.0.0.1', () => {",
        "  const addr = server.address();",
        "  process.stdout.write(JSON.stringify({ type: 'ready', url: 'http://127.0.0.1:' + addr.port, token, apiVersion: '2', pid: process.pid }) + '\\n');",
        "});",
        "process.stdin.on('end', () => { server.close(() => process.exit(0)); });",
        "process.stdin.resume();",
      ].join("\n"),
      "utf8",
    );
    chmodSync(mockScript, 0o755);

    const adapter = new HexEmbeddedAdapter({
      binaryPath: process.execPath,
      args: [mockScript],
      startupTimeoutMs: 5000,
    });

    const wav = Buffer.from("RIFF\x00\x00\x00\x00WAVEfmt ", "binary");
    const r1 = await adapter.transcribeWav({ audio: wav, model: "whisper-large-v3-turbo" });
    expect(r1.transcript).toBe("vibe mux call 1");
    expect(adapter.isRunning()).toBe(true);

    const r2 = await adapter.transcribeWav({ audio: wav, model: "whisper-large-v3-turbo" });
    expect(r2.transcript).toBe("vibe mux call 2");

    await adapter.close();
    expect(adapter.isRunning()).toBe(false);
  });
});

describe("Wave 1B: End-to-End Daemon HTTP + MCP Integration", () => {
  it("exposes agent status, wait/put/peek, approvals respond, project diff/actions, voice config/history, and MCP tools", async () => {
    const dataDir = makeTempDir("vibemux-e2e-data-");
    const repo = initTempGitRepo();
    const running = await startTestServer(dataDir);
    const base = running.url;

    const req = async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: body !== undefined ? { "content-type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json()) as T;
      return { status: res.status, data };
    };

    const projRes = await req<{ project: { id: string; rootSessionId: string } }>("POST", "/api/projects", {
      name: "v2-test-repo",
      rootPath: repo,
    });
    expect(projRes.status).toBe(201);
    const projectId = projRes.data.project.id;
    const sessionId = projRes.data.project.rootSessionId;

    running.daemon.statusEngine.applyReport(
      sessionId,
      {
        state: "blocked",
        id: "",
        kind: "permission",
        app: "claude",
        title: "Run npm test",
        msg: "Allow running tests?",
      },
      projectId,
    );

    const statusRes = await req<{ ok: true; agents: Array<{ sessionId: string; state: string; kind?: string }> }>(
      "GET",
      "/api/agents/status",
    );
    expect(statusRes.status).toBe(200);
    expect(statusRes.data.agents[0]?.sessionId).toBe(sessionId);
    expect(statusRes.data.agents[0]?.state).toBe("blocked");

    const approvalsRes = await req<{ ok: true; approvals: Array<{ id: string; sessionId: string; kind: string }> }>(
      "GET",
      "/api/approvals",
    );
    expect(approvalsRes.status).toBe(200);
    expect(approvalsRes.data.approvals.some((a) => a.sessionId === sessionId && a.kind === "permission")).toBe(true);

    const respondRes = await req<{ ok: true; resolved: true; decision: string }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/approvals/respond`,
      { decision: "approve" },
    );
    expect(respondRes.status).toBe(200);
    expect(respondRes.data.resolved).toBe(true);
    const approvalsAfter = await req<{ ok: true; approvals: unknown[] }>("GET", "/api/approvals");
    expect(approvalsAfter.data.approvals).toHaveLength(0);

    writeFileSync(join(repo, "app.ts"), "export const v = 99;\n", "utf8");
    const diffRes = await req<{ ok: true; files: Array<{ path: string; staged: boolean }> }>(
      "GET",
      `/api/projects/${encodeURIComponent(projectId)}/diff/files`,
    );
    expect(diffRes.status).toBe(200);
    expect(diffRes.data.files.some((f) => f.path === "app.ts" && !f.staged)).toBe(true);

    const stageRes = await req<{ ok: true; files: Array<{ path: string; staged: boolean }> }>(
      "POST",
      `/api/projects/${encodeURIComponent(projectId)}/diff/file-action`,
      { path: "app.ts", action: "stage" },
    );
    expect(stageRes.status).toBe(200);
    expect(stageRes.data.files.find((f) => f.path === "app.ts")?.staged).toBe(true);

    const badPathRes = await req<{ error: { code: string } }>(
      "POST",
      `/api/projects/${encodeURIComponent(projectId)}/diff/file-action`,
      { path: "../escape.txt", action: "stage" },
    );
    expect(badPathRes.status).toBe(400);

    const vCfg = await req<{ ok: true; engine: string; vocabulary: string[] }>("GET", "/api/voice/config");
    expect(vCfg.status).toBe(200);
    expect(vCfg.data.engine).toBe("native");

    const vPatch = await req<{ ok: true; cleanupRules: Array<{ find: string; replace: string }> }>(
      "PATCH",
      "/api/voice/config",
      { cleanupRules: [{ find: "vibe mux", replace: "vibemux" }] },
    );
    expect(vPatch.status).toBe(200);
    expect(vPatch.data.cleanupRules).toHaveLength(1);

    const vLog = await req<{ ok: true; entry: { text: string; rawText: string } }>(
      "POST",
      "/api/voice/history",
      { rawText: "deploy vibe mux", engine: "native", appOrProject: "v2-test-repo", durationMs: 310 },
    );
    expect(vLog.status).toBe(201);
    expect(vLog.data.entry.text).toBe("deploy vibemux");

    const vHist = await req<{ ok: true; history: Array<{ text: string }> }>("GET", "/api/voice/history?q=vibemux");
    expect(vHist.status).toBe(200);
    expect(vHist.data.history[0]?.text).toBe("deploy vibemux");

    const peekRes = await req<{ ok: true; sessionId: string; status: { state: string } }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/peek`,
      { maxChars: 4096 },
    );
    expect(peekRes.status).toBe(200);
    expect(peekRes.data.sessionId).toBe(sessionId);

    const mcpResp = await handleMcpJsonRpc(running.daemon, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "vibemux_agent_status", arguments: {} },
    });
    expect(mcpResp?.error).toBeUndefined();
    expect(mcpResp?.result).toBeDefined();
  });
});

describe("Wave 1B: ApprovalRegistry unit checks", () => {
  it("deduplicates status approvals per session/source and resolves cleanly", () => {
    const reg = new ApprovalRegistry();
    const a1 = reg.upsertSessionStatusApproval({
      sessionId: "s1",
      projectId: "p1",
      source: "osc7501",
      kind: "permission",
      title: "Allow tool",
      message: "Run ls?",
    });
    const a2 = reg.upsertSessionStatusApproval({
      sessionId: "s1",
      projectId: "p1",
      source: "osc7501",
      kind: "question",
      title: "Clarify",
      message: "Which branch?",
    });
    expect(a2.id).toBe(a1.id);
    expect(reg.list("s1")).toHaveLength(1);
    expect(reg.resolve(a1.id)?.kind).toBe("question");
    expect(reg.list("s1")).toHaveLength(0);

    expect(() => validateApprovalResponsePayload({ approvalId: "apr_1", decision: "approve" })).not.toThrow();
    expect(() => validateApprovalResponsePayload({ approvalId: "apr_1", decision: "approve", feedback: "extra" })).toThrow();
    expect(() => validateApprovalResponsePayload({ approvalId: "apr_1", decision: "deny", feedback: "reason" })).not.toThrow();
    expect(() => validateApprovalResponsePayload({ approvalId: null, decision: "approve" })).toThrow();
    expect(() => assertValidVoiceSelection("hex-local", true)).not.toThrow();
    expect(() => assertValidVoiceSelection("hex-local", false)).toThrow();
    expect(() => assertValidVoiceSelection("native", false)).not.toThrow();
  });
});
