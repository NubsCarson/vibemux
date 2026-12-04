import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import {
  MAX_PR_TEMPLATE_BYTES,
  detectPrTemplate,
  generateShipMessage,
  getGitShipStatus,
  resolveQuickAction,
  runGitShipAction,
  type CommandExecResult,
} from "../src/gitShip.ts";
import { buildPortableHandoff } from "../src/handoff.ts";
import {
  MAX_PROJECT_CONFIG_BYTES,
  loadProjectScripts,
} from "../src/projectScripts.ts";
import {
  ClaudeStructuredRunner,
  CodexAppServerRunner,
  OpenCodeStructuredRunner,
  StructuredRunnerManager,
  createClaudeParserState,
  createCodexMapperState,
  createOpenCodeParserState,
  mapCodexNotification,
  parseClaudeStreamLine,
  parseOpenCodeEventLine,
  type RunnerSpawnFn,
  type SpawnedProcess,
} from "../src/structuredRunner.ts";
import {
  isStructuredHarness,
  parseGitDiffScope,
  parseInteractionMode,
  parseProjectScriptIcon,
  parseReasoningEffort,
  parseRunnerMode,
  type GitShipProgressEvent,
  type ProjectScript,
  type StructuredItem,
  type StructuredStreamEvent,
  type StructuredTurn,
} from "../src/structuredTypes.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const res = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return {
    status: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

function initTempGitRepo(repoDir: string, branch = "main"): void {
  mkdirSync(repoDir, { recursive: true });
  expect(runGit(repoDir, ["init", "-b", branch]).status).toBe(0);
  expect(runGit(repoDir, ["config", "user.name", "Test Author"]).status).toBe(0);
  expect(runGit(repoDir, ["config", "user.email", "test@example.com"]).status).toBe(0);
  writeFileSync(join(repoDir, "README.md"), "# Sample\n", "utf8");
  expect(runGit(repoDir, ["add", "README.md"]).status).toBe(0);
  expect(runGit(repoDir, ["commit", "-m", "initial commit"]).status).toBe(0);
}

function sleepMs(ms: number): Promise<void> {
  return Effect.runPromise(Effect.sleep(Duration.millis(ms)));
}

class FakeChildProcess extends EventEmitter implements SpawnedProcess {
  readonly pid = 4242;
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly signals: Array<NodeJS.Signals | number | undefined> = [];
  private closed = false;
  autoCloseOnSigint = false;
  autoCloseOnSigterm = true;

  kill(signal?: NodeJS.Signals | number): boolean {
    this.signals.push(signal);
    if (signal === "SIGINT" && this.autoCloseOnSigint) {
      this.closeWith(130, "SIGINT");
    } else if (signal === "SIGTERM" && this.autoCloseOnSigterm) {
      this.closeWith(143, "SIGTERM");
    }
    return true;
  }

  emitStdoutLine(payload: unknown): void {
    const line = typeof payload === "string" ? payload : JSON.stringify(payload);
    this.stdout.write(`${line}\n`);
  }

  closeWith(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    this.emit("close", code, signal);
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("structuredTypes parsers", () => {
  test("parses runner, interaction, effort, diff scope, and icon enums", () => {
    expect(parseRunnerMode("structured")).toBe("structured");
    expect(parseRunnerMode("PTY")).toBe("pty");
    expect(parseRunnerMode("unknown")).toBeUndefined();

    expect(parseInteractionMode("plan")).toBe("plan");
    expect(parseInteractionMode("BUILD")).toBe("build");
    expect(parseInteractionMode("other")).toBeUndefined();

    expect(parseReasoningEffort("xhigh")).toBe("xhigh");
    expect(parseReasoningEffort("max")).toBe("max");
    expect(parseReasoningEffort("ultra")).toBeUndefined();

    expect(parseGitDiffScope("unstaged")).toBe("unstaged");
    expect(parseGitDiffScope("turn")).toBe("turn");
    expect(parseGitDiffScope("branch")).toBe("branch");
    expect(parseGitDiffScope("all")).toBeUndefined();

    expect(parseProjectScriptIcon("configure")).toBe("configure");
    expect(parseProjectScriptIcon("invalid")).toBeUndefined();

    expect(isStructuredHarness("claude")).toBe(true);
    expect(isStructuredHarness("codex")).toBe(true);
    expect(isStructuredHarness("opencode")).toBe(true);
    expect(isStructuredHarness("shell")).toBe(false);
  });
});

describe("ClaudeStructuredRunner and parseClaudeStreamLine", () => {
  test("parses init, stream deltas, tool uses, ExitPlanMode, tool results, rate limits, and usage", () => {
    let clock = 1_000;
    const state = createClaudeParserState("sess-1", "turn-1", () => ++clock);

    expect(
      parseClaudeStreamLine(
        JSON.stringify({
          type: "system",
          subtype: "init",
          session_id: "claude-native-1",
          model: "claude-sonnet-4-6",
        }),
        state,
      ),
    ).toEqual([]);
    expect(state.nativeThreadId).toBe("claude-native-1");
    expect(state.modelId).toBe("claude-sonnet-4-6");

    const thinkStart = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "thinking", thinking: "" },
        },
      }),
      state,
    );
    expect(thinkStart[0]?.type).toBe("item.upsert");

    const thinkDelta = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Inspecting files" },
        },
      }),
      state,
    );
    expect(thinkDelta[0]).toMatchObject({
      type: "item.delta",
      field: "text",
      delta: "Inspecting files",
    });

    const textDelta = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "Hello world" },
        },
      }),
      state,
    );
    expect(textDelta.some((ev) => ev.type === "item.delta" && ev.delta === "Hello world")).toBe(
      true,
    );

    const stopEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_stop", index: 1 },
      }),
      state,
    );
    expect(stopEvents[0]).toMatchObject({
      type: "item.upsert",
      item: { type: "assistant_message", text: "Hello world", streaming: false, status: "completed" },
    });

    const toolEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg-1",
          content: [
            {
              type: "tool_use",
              id: "tool-bash",
              name: "Bash",
              input: { command: "pnpm test", description: "Run tests" },
            },
            {
              type: "tool_use",
              id: "tool-edit",
              name: "Edit",
              input: { file_path: "src/app.ts" },
            },
            {
              type: "tool_use",
              id: "tool-todo",
              name: "TodoWrite",
              input: {
                todos: [
                  { id: "1", content: "Write parser", status: "completed" },
                  { id: "2", content: "Run tests", status: "in_progress" },
                ],
              },
            },
            {
              type: "tool_use",
              id: "tool-read",
              name: "Read",
              input: { file_path: "package.json" },
            },
            {
              type: "tool_use",
              id: "tool-plan",
              name: "ExitPlanMode",
              input: { plan: "# Plan\n1. Add parser\n2. Add tests" },
            },
          ],
        },
      }),
      state,
    );
    const items = toolEvents
      .filter((ev) => ev.type === "item.upsert")
      .map((ev) => ev.item);
    expect(items.map((item) => item.type)).toEqual([
      "command_execution",
      "file_change",
      "todo_list",
      "tool_call",
      "proposed_plan",
    ]);
    const planItem = items.find((item) => item.type === "proposed_plan");
    expect(planItem).toMatchObject({
      type: "proposed_plan",
      planId: "tool-plan",
      markdown: "# Plan\n1. Add parser\n2. Add tests",
      planStatus: "active",
    });

    const resultEvents = parseClaudeStreamLine(
      JSON.stringify({
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "tool-bash", content: "all green", is_error: false },
            { type: "tool_result", tool_use_id: "tool-edit", content: "ok", is_error: false },
            { type: "tool_result", tool_use_id: "tool-read", content: "{}", is_error: false },
          ],
        },
      }),
      state,
    );
    expect(resultEvents).toHaveLength(3);
    const completedCmd = resultEvents[0];
    expect(completedCmd).toMatchObject({
      type: "item.upsert",
      item: { type: "command_execution", status: "completed", output: "all green", exitCode: 0 },
    });

    expect(
      parseClaudeStreamLine(
        JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed" } }),
        state,
      ),
    ).toEqual([]);

    const limitEv = parseClaudeStreamLine(
      JSON.stringify({
        type: "rate_limit_event",
        rate_limit_info: { status: "rejected", resetsAt: 1_900_000_000 },
      }),
      state,
    );
    expect(limitEv[0]).toMatchObject({
      type: "item.upsert",
      item: { type: "error", failureClass: "usage_limit", resetAt: 1_900_000_000_000 },
    });

    const finalEv = parseClaudeStreamLine(
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: 0.02,
        usage: { input_tokens: 120, output_tokens: 45, cache_read_input_tokens: 500 },
        modelUsage: { "claude-sonnet-4-6": { contextWindow: 200_000 } },
      }),
      state,
    );
    expect(finalEv[0]).toMatchObject({
      type: "usage.updated",
      tokenUsage: {
        inputTokens: 120,
        outputTokens: 45,
        cachedInputTokens: 500,
        totalTokens: 665,
        modelContextWindow: 200_000,
        costUsd: 0.02,
      },
    });
  });

  test("spawns claude with expected flags, isolated CLAUDE_CONFIG_DIR, handoff block, and SIGINT->SIGTERM interrupt", async () => {
    const spawnCalls: Array<{
      readonly command: string;
      readonly args: readonly string[];
      readonly env: Record<string, string>;
    }> = [];
    const children: FakeChildProcess[] = [];

    const fakeSpawn: RunnerSpawnFn = (command, args, options) => {
      spawnCalls.push({ command, args, env: options.env });
      const child = new FakeChildProcess();
      children.push(child);
      return child;
    };

    const runner = new ClaudeStructuredRunner({
      spawn: fakeSpawn,
      interruptGraceMs: 25,
    });

    const events: StructuredStreamEvent[] = [];
    const handoff = buildPortableHandoff(
      [
        {
          id: "t1",
          sessionId: "s1",
          ordinal: 1,
          harness: "codex",
          interactionMode: "build",
          status: "completed",
          startedAt: 10,
          completedAt: 20,
        },
      ],
      [
        {
          id: "i1",
          type: "user_message",
          sessionId: "s1",
          turnId: "t1",
          ordinal: 1,
          status: "completed",
          text: "Original task",
          createdAt: 11,
          updatedAt: 11,
        },
      ],
    );

    const turnPromise = runner.startTurn(
      {
        sessionId: "s1",
        turnId: "t2",
        ordinal: 2,
        cwd: "/tmp",
        prompt: "Draft a plan",
        interactionMode: "plan",
        modelId: "claude-sonnet-4-6",
        reasoningEffort: "high",
        env: { CLAUDE_CONFIG_DIR: "/tmp/acct-a", VIBEMUX_TOKEN: "should-strip" },
        handoffContext: handoff,
      },
      (event) => events.push(event),
    );

    const firstChild = children[0];
    expect(firstChild).toBeDefined();
    expect(spawnCalls[0]?.command).toBe("claude");
    expect(spawnCalls[0]?.args).toContain("--permission-mode");
    expect(spawnCalls[0]?.args).toContain("plan");
    expect(spawnCalls[0]?.args).toContain("--model");
    expect(spawnCalls[0]?.args).toContain("claude-sonnet-4-6");
    expect(spawnCalls[0]?.args).toContain("--effort");
    expect(spawnCalls[0]?.args).toContain("high");
    expect(spawnCalls[0]?.args.at(-1)).toContain("<prior_session_context>");
    expect(spawnCalls[0]?.env.CLAUDE_CONFIG_DIR).toBe("/tmp/acct-a");
    expect(spawnCalls[0]?.env.VIBEMUX_TOKEN).toBeUndefined();

    firstChild?.emitStdoutLine({
      type: "system",
      subtype: "init",
      session_id: "claude-sess-abc",
      model: "claude-sonnet-4-6",
    });
    firstChild?.emitStdoutLine({
      type: "assistant",
      message: {
        id: "m1",
        content: [{ type: "tool_use", id: "p1", name: "ExitPlanMode", input: { plan: "## Plan" } }],
      },
    });
    firstChild?.emitStdoutLine({
      type: "result",
      subtype: "success",
      is_error: false,
      usage: { input_tokens: 10, output_tokens: 5 },
    });
    firstChild?.closeWith(0);

    const completed = await turnPromise;
    expect(completed.nativeThreadId).toBe("claude-sess-abc");
    expect(completed.turn.status).toBe("completed");
    expect(events.some((ev) => ev.type === "item.upsert" && ev.item.type === "proposed_plan")).toBe(
      true,
    );

    const interruptTurn = runner.startTurn(
      {
        sessionId: "s1",
        turnId: "t3",
        ordinal: 3,
        cwd: "/tmp",
        prompt: "Long running",
        interactionMode: "build",
        permissionMode: "acceptEdits",
        nativeThreadId: "claude-sess-abc",
      },
      () => undefined,
    );
    const secondChild = children[1];
    expect(spawnCalls[1]?.args).toContain("--resume");
    expect(spawnCalls[1]?.args).toContain("claude-sess-abc");
    expect(spawnCalls[1]?.args).toContain("acceptEdits");

    expect(await runner.interrupt("s1")).toBe(true);
    const interruptedResult = await interruptTurn;
    expect(interruptedResult.turn.status).toBe("interrupted");
    expect(secondChild?.signals).toEqual(["SIGINT", "SIGTERM"]);

    await runner.dispose();
  });
});

describe("CodexAppServerRunner and mapCodexNotification", () => {
  test("maps all Codex notifications into unified StructuredStreamEvents", () => {
    let clock = 5_000;
    const state = createCodexMapperState({
      sessionId: "sess-c",
      turnId: "turn-c",
      ordinal: 1,
      modelId: "gpt-5.4",
      reasoningEffort: "high",
      interactionMode: "plan",
      startedAt: 5_000,
      now: () => ++clock,
    });

    const started = mapCodexNotification(
      "turn/started",
      { threadId: "thr-1", turn: { id: "native-turn-1" } },
      state,
    );
    expect(started[0]).toMatchObject({
      type: "turn.upsert",
      turn: { status: "running", nativeTurnId: "native-turn-1" },
    });

    const planStart = mapCodexNotification(
      "item/started",
      { threadId: "thr-1", item: { type: "plan", id: "plan-1", text: "" } },
      state,
    );
    expect(planStart[0]).toMatchObject({
      type: "item.upsert",
      item: { type: "proposed_plan", streaming: true },
    });

    const planDelta = mapCodexNotification(
      "item/plan/delta",
      { threadId: "thr-1", itemId: "plan-1", delta: "1. Step one" },
      state,
    );
    expect(planDelta[0]).toMatchObject({
      type: "item.delta",
      itemId: "plan-1",
      field: "markdown",
      delta: "1. Step one",
    });

    const todoEv = mapCodexNotification(
      "turn/plan/updated",
      {
        threadId: "thr-1",
        explanation: "Tracking progress",
        plan: [
          { step: "Read files", status: "completed" },
          { step: "Edit code", status: "in_progress" },
        ],
      },
      state,
    );
    expect(todoEv[0]).toMatchObject({
      type: "item.upsert",
      item: {
        type: "todo_list",
        explanation: "Tracking progress",
        steps: [
          { id: "step-1", text: "Read files", status: "completed" },
          { id: "step-2", text: "Edit code", status: "in_progress" },
        ],
      },
    });

    const cmdDelta = mapCodexNotification(
      "item/commandExecution/outputDelta",
      { threadId: "thr-1", itemId: "cmd-1", delta: "PASS\n" },
      state,
    );
    expect(cmdDelta[0]).toMatchObject({
      type: "item.delta",
      field: "output",
      delta: "PASS\n",
    });

    const reasonDelta = mapCodexNotification(
      "item/reasoning/summaryTextDelta",
      { threadId: "thr-1", itemId: "rs-1", delta: "Checking schema" },
      state,
    );
    expect(reasonDelta[0]).toMatchObject({
      type: "item.delta",
      field: "text",
      delta: "Checking schema",
    });

    const usageEv = mapCodexNotification(
      "thread/tokenUsage/updated",
      {
        threadId: "thr-1",
        tokenUsage: {
          total: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200, cachedInputTokens: 400 },
          modelContextWindow: 256_000,
        },
      },
      state,
    );
    expect(usageEv[0]).toMatchObject({
      type: "usage.updated",
      tokenUsage: {
        inputTokens: 1000,
        outputTokens: 200,
        totalTokens: 1200,
        cachedInputTokens: 400,
        modelContextWindow: 256_000,
      },
    });

    const doneEv = mapCodexNotification(
      "turn/completed",
      { threadId: "thr-1", turn: { id: "native-turn-1", status: "completed" } },
      state,
    );
    expect(doneEv[0]).toMatchObject({
      type: "turn.upsert",
      turn: { status: "completed" },
    });
  });

  test("handles bidirectional JSON-RPC 2.0 handshake, inject_items, approvals, user input, interrupt, and revert", async () => {
    const outboundMessages: Array<Record<string, unknown>> = [];
    const spawnedEnvs: Array<Record<string, string>> = [];
    const child = new FakeChildProcess();

    let stdinBuf = "";
    child.stdin.on("data", (chunk: Buffer | string) => {
      stdinBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let nl = stdinBuf.indexOf("\n");
      while (nl >= 0) {
        const line = stdinBuf.slice(0, nl).trim();
        stdinBuf = stdinBuf.slice(nl + 1);
        if (line.length > 0) {
          const msg = JSON.parse(line) as Record<string, unknown>;
          outboundMessages.push(msg);
          const id = msg.id;
          const method = msg.method;
          if (method === "initialize") {
            child.emitStdoutLine({ jsonrpc: "2.0", id, result: { userAgent: "codex-test" } });
          } else if (method === "thread/start") {
            child.emitStdoutLine({
              jsonrpc: "2.0",
              id,
              result: { thread: { id: "codex-thr-99" } },
            });
          } else if (method === "thread/resume" || method === "thread/inject_items" || method === "thread/revert") {
            child.emitStdoutLine({ jsonrpc: "2.0", id, result: {} });
          } else if (method === "turn/start") {
            child.emitStdoutLine({
              jsonrpc: "2.0",
              id,
              result: { turn: { id: "codex-turn-1" } },
            });
            child.emitStdoutLine({
              jsonrpc: "2.0",
              method: "turn/started",
              params: { threadId: "codex-thr-99", turn: { id: "codex-turn-1" } },
            });
            child.emitStdoutLine({
              jsonrpc: "2.0",
              id: 77,
              method: "item/commandExecution/requestApproval",
              params: {
                threadId: "codex-thr-99",
                turnId: "codex-turn-1",
                itemId: "cmd-77",
                command: "npm test",
                reason: "Run unit tests",
                availableDecisions: ["accept", "decline"],
              },
            });
          } else if (method === "turn/interrupt") {
            child.emitStdoutLine({ jsonrpc: "2.0", id, result: {} });
          } else if (id === 77) {
            child.emitStdoutLine({
              jsonrpc: "2.0",
              id: 78,
              method: "item/tool/requestUserInput",
              params: {
                threadId: "codex-thr-99",
                turnId: "codex-turn-1",
                itemId: "q-78",
                questions: [
                  {
                    id: "target",
                    question: "Pick target?",
                    options: [{ label: "Web" }, { label: "Apple" }],
                  },
                ],
              },
            });
          } else if (id === 78) {
            child.emitStdoutLine({
              jsonrpc: "2.0",
              method: "item/agentMessage/delta",
              params: {
                threadId: "codex-thr-99",
                turnId: "codex-turn-1",
                itemId: "msg-1",
                delta: "All set!",
              },
            });
            child.emitStdoutLine({
              jsonrpc: "2.0",
              method: "turn/completed",
              params: {
                threadId: "codex-thr-99",
                turn: { id: "codex-turn-1", status: "completed" },
              },
            });
          }
        }
        nl = stdinBuf.indexOf("\n");
      }
    });

    const runner = new CodexAppServerRunner({
      spawn: (_cmd, _args, opts) => {
        spawnedEnvs.push(opts.env);
        return child;
      },
    });

    const handoff = buildPortableHandoff(
      [
        {
          id: "t0",
          sessionId: "s-codex",
          ordinal: 1,
          harness: "claude",
          interactionMode: "build",
          status: "completed",
          startedAt: 1,
          completedAt: 2,
        },
      ],
      [
        {
          id: "i0",
          type: "user_message",
          sessionId: "s-codex",
          turnId: "t0",
          ordinal: 1,
          status: "completed",
          text: "Ship feature X",
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    );

    const events: StructuredStreamEvent[] = [];
    const pendingRequests: string[] = [];
    const turnPromise = runner.startTurn(
      {
        sessionId: "s-codex",
        turnId: "turn-codex-1",
        ordinal: 1,
        cwd: "/tmp",
        prompt: "Plan and verify",
        interactionMode: "plan",
        modelId: "gpt-5.4",
        reasoningEffort: "xhigh",
        env: { CODEX_HOME: "/tmp/codex-acct-1" },
        handoffContext: handoff,
      },
      (event) => {
        events.push(event);
        if (event.type === "approval.requested") {
          pendingRequests.push(event.requestId);
        }
      },
    );

    await sleepMs(20);
    expect(pendingRequests).toHaveLength(1);
    const cmdReqId = pendingRequests[0] ?? "";
    expect(await runner.resolveApproval(cmdReqId, { decision: "accept" })).toBe(true);

    await sleepMs(20);
    expect(pendingRequests).toHaveLength(2);
    const inputReqId = pendingRequests[1] ?? "";
    expect(
      await runner.resolveApproval(inputReqId, { answers: { target: ["Apple"] } }),
    ).toBe(true);

    const completion = await turnPromise;
    expect(completion.turn.status).toBe("completed");
    expect(completion.nativeThreadId).toBe("codex-thr-99");
    expect(spawnedEnvs[0]?.CODEX_HOME).toBe("/tmp/codex-acct-1");

    const methods = outboundMessages
      .map((m) => m.method)
      .filter((m): m is string => typeof m === "string");
    expect(methods).toEqual([
      "initialize",
      "initialized",
      "thread/start",
      "thread/inject_items",
      "turn/start",
    ]);

    const turnStartMsg = outboundMessages.find((m) => m.method === "turn/start");
    expect(turnStartMsg?.params).toMatchObject({
      collaborationMode: { mode: "plan", settings: { model: "gpt-5.4", reasoning_effort: "xhigh" } },
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    });

    await runner.revertThread({
      sessionId: "s-codex",
      nativeThreadId: "codex-thr-99",
      beforeTurnId: "codex-turn-1",
      cwd: "/tmp",
      env: { CODEX_HOME: "/tmp/codex-acct-1" },
    });
    expect(outboundMessages.some((m) => m.method === "thread/revert")).toBe(true);

    expect(events.filter((e) => e.type === "approval.resolved")).toHaveLength(2);
    await runner.dispose();
    expect(child.signals).toContain("SIGTERM");
  });
});

describe("OpenCodeStructuredRunner and StructuredRunnerManager", () => {
  test("parses OpenCode JSON events and routes via StructuredRunnerManager", async () => {
    const state = createOpenCodeParserState("s-oc", "t-oc", () => 9_000);
    const toolEv = parseOpenCodeEventLine(
      JSON.stringify({
        type: "tool_use",
        sessionID: "oc-ses-1",
        part: {
          id: "p-tool",
          tool: "bash",
          state: { status: "completed", input: { command: "ls" }, output: "README.md" },
        },
      }),
      state,
    );
    expect(state.nativeThreadId).toBe("oc-ses-1");
    expect(toolEv[0]).toMatchObject({
      type: "item.upsert",
      item: { type: "command_execution", command: "ls", output: "README.md", exitCode: 0 },
    });

    const spawnArgs: Array<readonly string[]> = [];
    const child = new FakeChildProcess();
    const ocRunner = new OpenCodeStructuredRunner({
      spawn: (_cmd, args) => {
        spawnArgs.push(args);
        return child;
      },
    });
    const manager = new StructuredRunnerManager({ opencode: ocRunner });

    const events: StructuredStreamEvent[] = [];
    const runPromise = manager.startTurn(
      "opencode",
      {
        sessionId: "s-oc",
        turnId: "t-oc-2",
        ordinal: 1,
        cwd: "/tmp",
        prompt: "Summarize",
        interactionMode: "build",
        nativeThreadId: "oc-ses-1",
        modelId: "openai/gpt-5.4",
      },
      (ev) => events.push(ev),
    );

    child.emitStdoutLine({
      type: "text",
      sessionID: "oc-ses-1",
      part: { id: "txt-1", text: "Done." },
    });
    child.emitStdoutLine({
      type: "step_finish",
      sessionID: "oc-ses-1",
      part: { tokens: { input: 50, output: 10, total: 60 }, cost: 0.001 },
    });
    child.closeWith(0);

    const completion = await runPromise;
    expect(completion.turn.status).toBe("completed");
    expect(completion.tokenUsage?.totalTokens).toBe(60);
    expect(spawnArgs[0]).toEqual([
      "run",
      "--format",
      "json",
      "--thinking",
      "--session",
      "oc-ses-1",
      "--model",
      "openai/gpt-5.4",
      "Summarize",
    ]);
    await manager.dispose();
  });
});

describe("buildPortableHandoff", () => {
  test("preserves Turn 1 intent, latest active plan, newest activity, skips reasoning, and enforces byte cap", () => {
    const turns: StructuredTurn[] = [
      {
        id: "t1",
        sessionId: "s1",
        ordinal: 1,
        harness: "claude",
        interactionMode: "plan",
        status: "completed",
        startedAt: 100,
        completedAt: 200,
      },
      {
        id: "t2",
        sessionId: "s1",
        ordinal: 2,
        harness: "claude",
        interactionMode: "build",
        status: "completed",
        startedAt: 300,
        completedAt: 400,
      },
      {
        id: "t3",
        sessionId: "s1",
        ordinal: 3,
        harness: "claude",
        interactionMode: "build",
        status: "rolled_back",
        startedAt: 500,
        completedAt: 600,
      },
    ];

    const items: StructuredItem[] = [
      {
        id: "u1",
        type: "user_message",
        sessionId: "s1",
        turnId: "t1",
        ordinal: 1,
        status: "completed",
        text: "Build the portable handoff module with strict byte budgeting.",
        createdAt: 101,
        updatedAt: 101,
      },
      {
        id: "r1",
        type: "reasoning",
        sessionId: "s1",
        turnId: "t1",
        ordinal: 2,
        status: "completed",
        text: "RAW_PRIVATE_REASONING_TRACE_SHOULD_BE_SKIPPED",
        streaming: false,
        createdAt: 102,
        updatedAt: 102,
      },
      {
        id: "plan-old",
        type: "proposed_plan",
        sessionId: "s1",
        turnId: "t1",
        ordinal: 3,
        status: "completed",
        planId: "p-old",
        markdown: "OLD_SUPERSEDED_PLAN",
        streaming: false,
        planStatus: "superseded",
        createdAt: 103,
        updatedAt: 103,
      },
      {
        id: "plan-active",
        type: "proposed_plan",
        sessionId: "s1",
        turnId: "t1",
        ordinal: 4,
        status: "completed",
        planId: "p-active",
        markdown: "# Final Architecture Plan\n- Keep Turn 1\n- Keep latest plan",
        streaming: false,
        planStatus: "active",
        createdAt: 104,
        updatedAt: 104,
      },
      {
        id: "a-middle",
        type: "assistant_message",
        sessionId: "s1",
        turnId: "t2",
        ordinal: 1,
        status: "completed",
        text: `MIDDLE_FILLER_${"x".repeat(1200)}`,
        streaming: false,
        createdAt: 301,
        updatedAt: 301,
      },
      {
        id: "cmd-1",
        type: "command_execution",
        sessionId: "s1",
        turnId: "t2",
        ordinal: 2,
        status: "completed",
        command: "pnpm test",
        exitCode: 0,
        output: "PASS ".repeat(200),
        createdAt: 302,
        updatedAt: 302,
      },
      {
        id: "fc-1",
        type: "file_change",
        sessionId: "s1",
        turnId: "t2",
        ordinal: 3,
        status: "completed",
        path: "packages/daemon/src/handoff.ts",
        operation: "create",
        additions: 120,
        deletions: 0,
        createdAt: 303,
        updatedAt: 303,
      },
      {
        id: "a-latest",
        type: "assistant_message",
        sessionId: "s1",
        turnId: "t2",
        ordinal: 4,
        status: "completed",
        text: "Handoff implementation complete and verified.",
        streaming: false,
        createdAt: 304,
        updatedAt: 304,
      },
      {
        id: "rb-1",
        type: "user_message",
        sessionId: "s1",
        turnId: "t3",
        ordinal: 1,
        status: "completed",
        text: "ROLLED_BACK_MESSAGE_SHOULD_NOT_APPEAR",
        createdAt: 501,
        updatedAt: 501,
      },
    ];

    const full = buildPortableHandoff(turns, items, { maxCommandOutputBytes: 120 });
    expect(full.promptBlock).toContain("Build the portable handoff module");
    expect(full.promptBlock).toContain("# Final Architecture Plan");
    expect(full.promptBlock).toContain("packages/daemon/src/handoff.ts");
    expect(full.promptBlock).toContain("[output truncated]");
    expect(full.promptBlock).not.toContain("RAW_PRIVATE_REASONING_TRACE_SHOULD_BE_SKIPPED");
    expect(full.promptBlock).not.toContain("OLD_SUPERSEDED_PLAN");
    expect(full.promptBlock).not.toContain("ROLLED_BACK_MESSAGE_SHOULD_NOT_APPEAR");
    expect(full.includedTurns).toEqual([1, 2]);
    expect(full.codexInjectItems.length).toBeGreaterThan(2);
    expect(full.summaryMarkdown).toContain("Latest plan (active)");

    const budgeted = buildPortableHandoff(turns, items, { tokenCap: 240, maxCommandOutputBytes: 120 });
    expect(budgeted.truncated).toBe(true);
    expect(budgeted.byteLength).toBeLessThanOrEqual(240 * 4);
    expect(budgeted.promptBlock).toContain("Build the portable handoff module");
    expect(budgeted.promptBlock).toContain("# Final Architecture Plan");
    expect(budgeted.promptBlock).toContain("Handoff implementation complete and verified.");
    expect(budgeted.promptBlock).not.toContain("MIDDLE_FILLER_");
  });
});

describe("gitShip module", () => {
  test("resolveQuickAction covers all smart CTA cases", () => {
    const base = {
      isRepo: true,
      branch: "feat/ship",
      isDefaultBranch: false,
      hasUpstream: true,
      hasPrimaryRemote: true,
      dirty: false,
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 0,
      pr: null,
    };

    expect(resolveQuickAction({ ...base, isRepo: false })).toBe("none");
    expect(resolveQuickAction({ ...base, branch: null })).toBe("none");
    expect(resolveQuickAction({ ...base, dirty: true })).toBe("commit_push_pr");
    expect(resolveQuickAction({ ...base, dirty: true, isDefaultBranch: true })).toBe("commit_push");
    expect(
      resolveQuickAction({
        ...base,
        dirty: true,
        pr: { number: 12, url: "https://example.com/pull/12", title: "PR", state: "open", isDraft: false },
      }),
    ).toBe("commit_push");
    expect(resolveQuickAction({ ...base, dirty: true, hasUpstream: false, hasPrimaryRemote: false })).toBe(
      "commit",
    );
    expect(resolveQuickAction({ ...base, dirty: true, behindCount: 1 })).toBe("commit");
    expect(resolveQuickAction({ ...base, aheadCount: 2 })).toBe("create_pr");
    expect(resolveQuickAction({ ...base, aheadCount: 2, isDefaultBranch: true })).toBe("push");
    expect(
      resolveQuickAction({
        ...base,
        aheadCount: 2,
        pr: { number: 12, url: "https://example.com/pull/12", title: "PR", state: "open", isDraft: false },
      }),
    ).toBe("push");
    expect(resolveQuickAction({ ...base, behindCount: 3 })).toBe("pull");
    expect(resolveQuickAction({ ...base, aheadCount: 1, behindCount: 1 })).toBe("none");
    expect(resolveQuickAction({ ...base, aheadOfDefaultCount: 2 })).toBe("create_pr");
    expect(resolveQuickAction(base)).toBe("none");
  });

  test("detectPrTemplate handles precedence, case variants, single-file dirs, symlink rejection, and 8 KB cap", () => {
    const root = makeTempDir("vibemux-pr-tpl-");
    const repo = join(root, "repo");
    const outside = join(root, "outside.md");
    writeFileSync(outside, "OUTSIDE_SECRET_CONTENT", "utf8");
    initTempGitRepo(repo, "main");

    mkdirSync(join(repo, ".github"), { recursive: true });
    symlinkSync(outside, join(repo, ".github", "pull_request_template.md"));
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(repo, "docs", "PULL_REQUEST_TEMPLATE.md"), "## Docs Template\n", "utf8");
    expect(runGit(repo, ["add", ".github/pull_request_template.md", "docs/PULL_REQUEST_TEMPLATE.md"]).status).toBe(0);
    expect(runGit(repo, ["commit", "-m", "add symlink and docs template"]).status).toBe(0);

    const detected = detectPrTemplate(repo);
    expect(detected).not.toBeNull();
    expect(detected?.path).toBe("docs/PULL_REQUEST_TEMPLATE.md");
    expect(detected?.content).toBe("## Docs Template");
    expect(detected?.content).not.toContain("OUTSIDE_SECRET_CONTENT");

    expect(runGit(repo, ["rm", "docs/PULL_REQUEST_TEMPLATE.md"]).status).toBe(0);
    mkdirSync(join(repo, ".github", "PULL_REQUEST_TEMPLATE"), { recursive: true });
    writeFileSync(
      join(repo, ".github", "PULL_REQUEST_TEMPLATE", "default.md"),
      "A".repeat(MAX_PR_TEMPLATE_BYTES + 500),
      "utf8",
    );
    expect(runGit(repo, ["add", ".github/PULL_REQUEST_TEMPLATE/default.md"]).status).toBe(0);
    expect(runGit(repo, ["commit", "-m", "single file dir template"]).status).toBe(0);

    const dirDetected = detectPrTemplate(repo);
    expect(dirDetected).not.toBeNull();
    expect(dirDetected?.path).toBe(".github/PULL_REQUEST_TEMPLATE/default.md");
    expect(dirDetected?.truncated).toBe(true);
    expect(Buffer.byteLength(dirDetected?.content ?? "", "utf8")).toBeLessThanOrEqual(
      MAX_PR_TEMPLATE_BYTES,
    );

    writeFileSync(join(repo, ".github", "PULL_REQUEST_TEMPLATE", "second.md"), "## Second\n", "utf8");
    expect(runGit(repo, ["add", ".github/PULL_REQUEST_TEMPLATE/second.md"]).status).toBe(0);
    expect(runGit(repo, ["commit", "-m", "ambiguous second template"]).status).toBe(0);
    expect(detectPrTemplate(repo)).toBeNull();
  });

  test("getGitShipStatus, generateShipMessage, and runGitShipAction work end-to-end against a local bare repo", async () => {
    const root = makeTempDir("vibemux-gitship-");
    const bareRemote = join(root, "remote.git");
    const repo = join(root, "work");
    expect(runGit(root, ["init", "--bare", bareRemote]).status).toBe(0);
    initTempGitRepo(repo, "main");
    mkdirSync(join(repo, ".github"), { recursive: true });
    writeFileSync(
      join(repo, ".github", "pull_request_template.md"),
      "## Summary\n\n## Checklist\n- [ ] Tests\n",
      "utf8",
    );
    expect(runGit(repo, ["add", ".github/pull_request_template.md"]).status).toBe(0);
    expect(runGit(repo, ["commit", "-m", "add pr template"]).status).toBe(0);
    expect(runGit(repo, ["remote", "add", "origin", bareRemote]).status).toBe(0);
    expect(runGit(repo, ["push", "-u", "origin", "main"]).status).toBe(0);

    const hookMarker = join(root, "pre-commit-ran.txt");
    const hookPath = join(repo, ".git", "hooks", "pre-commit");
    writeFileSync(hookPath, `#!/bin/sh\necho ran > "${hookMarker}"\n`, "utf8");
    chmodSync(hookPath, 0o755);

    writeFileSync(join(repo, "feature.ts"), "export const answer = 42;\n", "utf8");

    const status = getGitShipStatus(repo, "main", { skipGh: true });
    expect(status.isRepo).toBe(true);
    expect(status.branch).toBe("main");
    expect(status.dirty).toBe(true);
    expect(status.hasPrimaryRemote).toBe(true);
    expect(status.prTemplatePath).toBe(".github/pull_request_template.md");
    expect(status.quickAction).toBe("commit_push");

    const commitMsg = generateShipMessage(repo, "commit", { defaultBranch: "main" });
    expect(commitMsg.title).toContain("feature.ts");

    await expect(
      runGitShipAction({
        cwd: repo,
        action: "commit",
        expectedBranch: "wrong-branch",
      }),
    ).rejects.toThrow(/Branch mismatch/);

    const fakeSecret = ["ghp", "_", "A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8"].join("");
    writeFileSync(join(repo, "leaked.txt"), `TOKEN=${fakeSecret}\n`, "utf8");
    await expect(
      runGitShipAction({
        cwd: repo,
        action: "commit",
        expectedBranch: "main",
      }),
    ).rejects.toThrow(/Secret detected/);
    rmSync(join(repo, "leaked.txt"));

    const ghCalls: Array<readonly string[]> = [];
    const mockGh = (_cwd: string, args: readonly string[]): CommandExecResult => {
      ghCalls.push(args);
      if (args[0] === "pr" && args[1] === "create") {
        return {
          ok: true,
          code: 0,
          stdout: "https://github.com/example/repo/pull/42\n",
          stderr: "",
        };
      }
      return { ok: false, code: 1, stdout: "", stderr: "no pr" };
    };

    const progress: GitShipProgressEvent[] = [];
    const shipped = await runGitShipAction(
      {
        cwd: repo,
        action: "commit_push_pr",
        expectedBranch: "main",
        defaultBranch: "main",
        createFeatureBranch: "feat/add-answer",
        commitMessage: "feat: add answer constant",
        prDraft: true,
      },
      (event) => progress.push(event),
      { runGh: mockGh },
    );

    expect(shipped.ok).toBe(true);
    expect(shipped.branch).toBe("feat/add-answer");
    expect(shipped.createdBranch).toBe("feat/add-answer");
    expect(shipped.commitSha).toBeTruthy();
    expect(shipped.pushed).toBe(true);
    expect(shipped.pr).toMatchObject({
      number: 42,
      url: "https://github.com/example/repo/pull/42",
      state: "open",
      isDraft: true,
    });
    expect(existsSync(hookMarker)).toBe(true);
    expect(readFileSync(hookMarker, "utf8").trim()).toBe("ran");

    const phaseOrder = progress
      .filter((ev) => ev.status === "completed")
      .map((ev) => ev.phase);
    expect(phaseOrder).toEqual(["branch", "commit", "push", "pr"]);

    expect(ghCalls[0]).toContain("create");
    expect(ghCalls[0]).toContain("--draft");
    expect(ghCalls[0]).toContain("--base");
    expect(ghCalls[0]).toContain("main");
    expect(ghCalls[0]).toContain("--head");
    expect(ghCalls[0]).toContain("feat/add-answer");

    const prBodyIndex = (ghCalls[0] ?? []).indexOf("--body");
    expect((ghCalls[0] ?? [])[prBodyIndex + 1]).toContain("## Checklist");

    const peer = join(root, "peer");
    expect(runGit(root, ["clone", bareRemote, peer]).status).toBe(0);
    expect(runGit(peer, ["checkout", "feat/add-answer"]).status).toBe(0);
    expect(runGit(peer, ["config", "user.name", "Peer"]).status).toBe(0);
    expect(runGit(peer, ["config", "user.email", "peer@example.com"]).status).toBe(0);
    writeFileSync(join(peer, "peer.txt"), "from peer\n", "utf8");
    expect(runGit(peer, ["add", "peer.txt"]).status).toBe(0);
    expect(runGit(peer, ["commit", "-m", "peer commit"]).status).toBe(0);
    expect(runGit(peer, ["push", "origin", "feat/add-answer"]).status).toBe(0);

    expect(runGit(repo, ["fetch", "origin"]).status).toBe(0);
    const behindStatus = getGitShipStatus(repo, "main", { skipGh: true });
    expect(behindStatus.behindCount).toBe(1);
    expect(behindStatus.quickAction).toBe("pull");

    const pullResult = await runGitShipAction({
      cwd: repo,
      action: "pull",
      expectedBranch: "feat/add-answer",
    });
    expect(pullResult.ok).toBe(true);
    expect(pullResult.pulled).toBe(true);
    expect(existsSync(join(repo, "peer.txt"))).toBe(true);
  });
});

describe("loadProjectScripts", () => {
  test("reads vibemux.json/t3.json, auto-discovers package.json scripts, rejects symlinks & oversized configs, and merges overrides", () => {
    const root = makeTempDir("vibemux-scripts-");
    const projectDir = join(root, "proj");
    mkdirSync(projectDir, { recursive: true });

    writeFileSync(join(projectDir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n", "utf8");
    writeFileSync(
      join(projectDir, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: {
          dev: "vite",
          build: "vite build",
          test: "vitest run",
          lint: "eslint .",
          typecheck: "tsc --noEmit",
          customOnly: "echo hi",
        },
      }),
      "utf8",
    );
    writeFileSync(
      join(projectDir, "t3.json"),
      JSON.stringify({
        scripts: [
          {
            name: "Dev",
            command: "pnpm dev --port 3000",
            icon: "play",
            previewUrl: "http://localhost:3000",
            autoOpenPreview: true,
          },
          {
            name: "Setup Worktree",
            command: "pnpm install",
            icon: "configure",
            runOnWorktreeCreate: true,
          },
          {
            name: "Unsafe Url",
            command: "echo ok",
            icon: "debug",
            previewUrl: "javascript:alert(1)",
          },
        ],
      }),
      "utf8",
    );

    const overrides: ProjectScript[] = [
      {
        id: "test",
        name: "Fast Tests",
        command: "pnpm test --changed",
        icon: "test",
      },
      {
        id: "deploy-preview",
        name: "Deploy Preview",
        command: "pnpm preview",
        icon: "play",
      },
    ];

    const scripts = loadProjectScripts(projectDir, overrides);
    const byId = new Map(scripts.map((script) => [script.id, script]));

    expect(byId.get("dev")).toMatchObject({
      command: "pnpm dev --port 3000",
      source: "t3_json",
      previewUrl: "http://localhost:3000/",
      autoOpenPreview: true,
    });
    expect(byId.get("setup-worktree")).toMatchObject({
      icon: "configure",
      runOnWorktreeCreate: true,
      source: "t3_json",
    });
    expect(byId.get("unsafe-url")?.previewUrl).toBeUndefined();
    expect(byId.get("build")).toMatchObject({
      command: "pnpm run build",
      icon: "build",
      source: "package_json",
    });
    expect(byId.get("lint")).toMatchObject({ icon: "lint", source: "package_json" });
    expect(byId.get("typecheck")).toMatchObject({ icon: "lint", source: "package_json" });
    expect(byId.has("customonly")).toBe(false);
    expect(byId.get("test")).toMatchObject({
      name: "Fast Tests",
      command: "pnpm test --changed",
      source: "override",
    });
    expect(byId.get("deploy-preview")).toMatchObject({
      name: "Deploy Preview",
      source: "override",
    });

    const outsideSecretConfig = join(root, "outside.json");
    writeFileSync(
      outsideSecretConfig,
      JSON.stringify({ scripts: [{ name: "Evil", command: "echo evil", icon: "play" }] }),
      "utf8",
    );
    const symlinkProj = join(root, "symlink-proj");
    mkdirSync(symlinkProj, { recursive: true });
    symlinkSync(outsideSecretConfig, join(symlinkProj, "vibemux.json"));
    writeFileSync(
      join(symlinkProj, "t3.json"),
      JSON.stringify({
        scripts: [{ name: "Oversized", command: "x".repeat(MAX_PROJECT_CONFIG_BYTES + 100) }],
      }),
      "utf8",
    );
    expect(loadProjectScripts(symlinkProj)).toEqual([]);
  });
});
