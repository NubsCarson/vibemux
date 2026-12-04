// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"; spec/core/worktree.md, "Story: Enforce disk budgets, test-gated auto-merge to develop, and zero-data-loss worktree pruning"
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  StructuredRunnerManager,
  startDaemonServer,
  type ApprovalRequestItem,
  type AssistantMessageItem,
  type BootstrapEnableResponse,
  type BootstrapRedeemPendingResponse,
  type CommandExecResult,
  type EnrollmentApproveResponse,
  type EnrollmentClaimResponse,
  type PairingCreateResult,
  type PairingRedeemResult,
  type ProjectScript,
  type ProjectScriptsResponse,
  type ProposedPlanItem,
  type RunProjectScriptResponse,
  type RunningDaemonServer,
  type SessionDiffResult,
  type SessionGitGenerateMessageResponse,
  type SessionGitShipResponse,
  type SessionGitStatusResponse,
  type SessionImplementPlanResponse,
  type SessionRecord,
  type SessionRollbackResponse,
  type SessionSwitchProviderResponse,
  type SessionTurnsResponse,
  type StructuredApprovalResponse,
  type StructuredHarness,
  type StructuredProviderRunner,
  type StructuredRunnerEventSink,
  type StructuredTurn,
  type StructuredTurnCompletion,
  type StructuredTurnStartInput,
} from "../src/index.vibe";
import { fetchHttp, initGitRepo, readSseUntil, runGitCommand, waitForCondition } from "./helpers.ts";

const tempDirs: string[] = [];
const runningServers: RunningDaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

type MockTurnHandler = (
  input: StructuredTurnStartInput,
  onEvent: StructuredRunnerEventSink,
  controls: {
    readonly waitForApproval: (requestId: string) => Promise<StructuredApprovalResponse>;
    readonly waitForInterrupt: () => Promise<void>;
    readonly isInterrupted: () => boolean;
  },
) => Promise<StructuredTurnCompletion>;

class MockStructuredRunner implements StructuredProviderRunner {
  readonly harness: StructuredHarness;
  readonly startedInputs: StructuredTurnStartInput[] = [];
  readonly revertCalls: Array<{
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly beforeTurnId: string;
    readonly cwd: string;
  }> = [];
  handler: MockTurnHandler;
  onRevert?: (input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly beforeTurnId: string;
    readonly cwd: string;
  }) => void;

  private readonly pendingApprovals = new Map<string, (res: StructuredApprovalResponse) => void>();
  private readonly interruptResolvers = new Map<string, () => void>();
  private readonly interruptedSessions = new Set<string>();

  constructor(harness: StructuredHarness, handler?: MockTurnHandler) {
    this.harness = harness;
    this.handler = handler ?? defaultMockHandler(harness);
  }

  async startTurn(
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion> {
    this.startedInputs.push(input);
    this.interruptedSessions.delete(input.sessionId);
    const controls = {
      waitForApproval: (requestId: string) =>
        new Promise<StructuredApprovalResponse>((resolve) => {
          this.pendingApprovals.set(requestId, resolve);
        }),
      waitForInterrupt: () =>
        new Promise<void>((resolve) => {
          if (this.interruptedSessions.has(input.sessionId)) {
            resolve();
            return;
          }
          this.interruptResolvers.set(input.sessionId, resolve);
        }),
      isInterrupted: () => this.interruptedSessions.has(input.sessionId),
    };
    try {
      return await this.handler(input, onEvent, controls);
    } finally {
      this.interruptResolvers.delete(input.sessionId);
    }
  }

  interrupt(sessionId: string): Promise<boolean> {
    this.interruptedSessions.add(sessionId);
    const resolver = this.interruptResolvers.get(sessionId);
    if (!resolver) return Promise.resolve(false);
    this.interruptResolvers.delete(sessionId);
    resolver();
    return Promise.resolve(true);
  }

  resolveApproval(requestId: string, response: StructuredApprovalResponse): Promise<boolean> {
    const resolver = this.pendingApprovals.get(requestId);
    if (!resolver) return Promise.resolve(false);
    this.pendingApprovals.delete(requestId);
    resolver(response);
    return Promise.resolve(true);
  }

  revertThread(input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly beforeTurnId: string;
    readonly cwd: string;
  }): Promise<void> {
    this.revertCalls.push(input);
    this.onRevert?.(input);
    return Promise.resolve();
  }

  dispose(): Promise<void> {
    this.pendingApprovals.clear();
    this.interruptResolvers.clear();
    return Promise.resolve();
  }
}

function defaultMockHandler(harness: StructuredHarness): MockTurnHandler {
  return (input, onEvent) => {
    const now = Date.now();
    const item: AssistantMessageItem = {
      id: `${input.turnId}:assistant:1`,
      type: "assistant_message",
      sessionId: input.sessionId,
      turnId: input.turnId,
      ordinal: 1,
      status: "completed",
      text: `Handled(${harness}): ${input.prompt}`,
      streaming: false,
      createdAt: now,
      updatedAt: now,
    };
    onEvent({ type: "item.upsert", sessionId: input.sessionId, item, ts: now });
    const turn: StructuredTurn = {
      id: input.turnId,
      sessionId: input.sessionId,
      ordinal: input.ordinal,
      harness,
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      interactionMode: input.interactionMode,
      status: "completed",
      nativeThreadId: input.nativeThreadId ?? `thr-${harness}-1`,
      nativeTurnId: `nturn-${String(input.ordinal)}`,
      startedAt: now,
      completedAt: now + 1,
    };
    return Promise.resolve({
      turn,
      nativeThreadId: turn.nativeThreadId,
      nativeTurnId: turn.nativeTurnId,
    });
  };
}

async function mintScopedGrant(
  baseUrl: string,
  adminToken: string,
  scopes: readonly string[],
  label: string,
): Promise<{ readonly grantId: string; readonly deviceToken: string }> {
  const deviceId = `dev-${randomBytes(4).toString("hex")}`;
  const devicePublicKey = `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${deviceId.replace(/[^a-z0-9]/gi, "")}11223344`;
  const enabled = await fetchHttp(`${baseUrl}/api/pair/bootstrap/enable`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { rotate: true },
  });
  expect(enabled.status).toBe(200);
  const bootstrapSecret = (enabled.json as BootstrapEnableResponse).bootstrapRecord.bootstrapSecret;

  const pending = await fetchHttp(`${baseUrl}/api/pair/bootstrap/redeem`, {
    method: "POST",
    body: { bootstrapSecret, deviceId, deviceLabel: label, devicePublicKey, requestedScopes: scopes },
  });
  expect(pending.status).toBe(202);
  const pendingData = pending.json as BootstrapRedeemPendingResponse;

  const approved = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingData.enrollmentId}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { scopes },
  });
  expect(approved.status).toBe(200);
  const approveData = approved.json as EnrollmentApproveResponse;

  const claimed = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingData.enrollmentId}/claim`, {
    method: "POST",
    body: { claimSecret: pendingData.claimSecret, deviceId, devicePublicKey },
  });
  expect(claimed.status).toBe(201);
  const claimData = claimed.json as EnrollmentClaimResponse;
  if (claimData.status !== "approved") {
    throw new Error("Expected approved claim response");
  }
  return { grantId: approveData.grant.grantId, deviceToken: claimData.deviceToken };
}

async function mintLegacyPairedToken(baseUrl: string, adminToken: string): Promise<string> {
  const created = await fetchHttp(`${baseUrl}/api/pair/create`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: {},
  });
  expect(created.status).toBe(201);
  const code = (created.json as PairingCreateResult).code;
  const redeemed = await fetchHttp(`${baseUrl}/api/pair/redeem`, {
    method: "POST",
    body: { code, label: "legacy-mobile" },
  });
  expect(redeemed.status).toBe(200);
  return (redeemed.json as PairingRedeemResult).token;
}

describe("T3 Code Daemon HTTP & SSE Routes", () => {
  test("structured send streams turn/item/delta/usage SSE, injects account env, persists across restart, supports settings and plan implementation", async () => {
    const root = makeTempDir("vibemux-t3-structured-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    const profileDir = join(root, "claude-profile");
    mkdirSync(profileDir, { recursive: true });
    initGitRepo(repoDir);

    const claudeMock = new MockStructuredRunner("claude", async (input, onEvent) => {
      const t0 = Date.now();
      const assistant: AssistantMessageItem = {
        id: `${input.turnId}:assistant:1`,
        type: "assistant_message",
        sessionId: input.sessionId,
        turnId: input.turnId,
        ordinal: 1,
        status: "running",
        text: "Drafting ",
        streaming: true,
        createdAt: t0,
        updatedAt: t0,
      };
      onEvent({ type: "item.upsert", sessionId: input.sessionId, item: assistant, ts: t0 });
      onEvent({
        type: "item.delta",
        sessionId: input.sessionId,
        turnId: input.turnId,
        itemId: assistant.id,
        field: "text",
        delta: "a plan.",
        ts: t0 + 1,
      });
      if (input.interactionMode === "plan") {
        const plan: ProposedPlanItem = {
          id: `${input.turnId}:plan:2`,
          type: "proposed_plan",
          sessionId: input.sessionId,
          turnId: input.turnId,
          ordinal: 2,
          status: "completed",
          planId: "plan-alpha",
          markdown: "# Plan Alpha\n1. Add structured endpoint tests\n2. Verify SSE",
          streaming: false,
          planStatus: "active",
          createdAt: t0 + 2,
          updatedAt: t0 + 2,
        };
        onEvent({ type: "item.upsert", sessionId: input.sessionId, item: plan, ts: t0 + 2 });
      }
      onEvent({
        type: "usage.updated",
        sessionId: input.sessionId,
        turnId: input.turnId,
        tokenUsage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
        ts: t0 + 3,
      });
      const turn: StructuredTurn = {
        id: input.turnId,
        sessionId: input.sessionId,
        ordinal: input.ordinal,
        harness: "claude",
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
        interactionMode: input.interactionMode,
        status: "completed",
        nativeThreadId: "claude-thread-42",
        nativeTurnId: `cl-turn-${String(input.ordinal)}`,
        tokenUsage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
        startedAt: t0,
        completedAt: t0 + 4,
      };
      return Promise.resolve({ turn, nativeThreadId: "claude-thread-42", nativeTurnId: turn.nativeTurnId });
    });

    const manager = new StructuredRunnerManager({ claude: claudeMock });
    const server = await startDaemonServer({
      dataDir,
      port: 0,
      harnessesOverride: [],
      coordinatorUsePty: false,
      structuredRunnerManager: manager,
    });
    runningServers.push(server);

    const acctRes = await fetchHttp(`${server.url}/api/accounts`, {
      method: "POST",
      body: { id: "claude-acct-1", provider: "anthropic", label: "Work", profileDir },
    });
    expect(acctRes.status).toBe(201);

    const projRes = await fetchHttp(`${server.url}/api/projects`, {
      method: "POST",
      body: { id: "t3-proj", name: "T3 Proj", rootPath: repoDir, pinnedAccountId: "claude-acct-1" },
    });
    expect(projRes.status).toBe(201);

    const spawnRes = await fetchHttp(`${server.url}/api/sessions`, {
      method: "POST",
      body: {
        id: "t3-s1",
        projectId: "t3-proj",
        harness: "claude",
        runnerMode: "structured",
        interactionMode: "plan",
        modelId: "claude-sonnet-4-5",
        reasoningEffort: "high",
      },
    });
    expect(spawnRes.status).toBe(201);
    const spawned = (spawnRes.json as { readonly session: SessionRecord }).session;
    expect(spawned.runnerMode).toBe("structured");
    expect(spawned.interactionMode).toBe("plan");
    expect(spawned.modelId).toBe("claude-sonnet-4-5");
    expect(spawned.reasoningEffort).toBe("high");

    const sse = await readSseUntil(`${server.url}/api/sessions/t3-s1/stream`, '"status":"completed"', {
      onConnected: async () => {
        const sendRes = await fetchHttp(`${server.url}/api/sessions/t3-s1/send`, {
          method: "POST",
          body: { text: "Design the structured flow" },
        });
        expect(sendRes.status).toBe(200);
        expect((sendRes.json as { readonly sent: boolean }).sent).toBe(true);
      },
    });
    expect(sse.status).toBe(200);
    expect(sse.log).toContain("event: turn.upsert");
    expect(sse.log).toContain("event: item.upsert");
    expect(sse.log).toContain("event: item.delta");
    expect(sse.log).toContain("event: usage.updated");
    expect(claudeMock.startedInputs[0]?.env?.CLAUDE_CONFIG_DIR).toBeDefined();

    await waitForCondition(async () => {
      const res = await fetchHttp(`${server.url}/api/sessions/t3-s1/turns`);
      const data = res.json as SessionTurnsResponse;
      return data.turns.length === 1 && data.turns[0]?.status === "completed";
    });

    const turnsRes = await fetchHttp(`${server.url}/api/sessions/t3-s1/turns?limit=10`);
    expect(turnsRes.status).toBe(200);
    const turnsBody = turnsRes.json as SessionTurnsResponse;
    expect(turnsBody.turns).toHaveLength(1);
    expect(turnsBody.turns[0]?.tokenUsage?.totalTokens).toBe(165);
    const assistantItem = turnsBody.items.find((i): i is AssistantMessageItem => i.type === "assistant_message");
    expect(assistantItem?.text).toBe("Drafting a plan.");
    const planItem = turnsBody.items.find((i): i is ProposedPlanItem => i.type === "proposed_plan");
    expect(planItem?.planId).toBe("plan-alpha");
    expect(planItem?.planStatus).toBe("active");

    const patchRes = await fetchHttp(`${server.url}/api/sessions/t3-s1/settings`, {
      method: "PATCH",
      body: { modelId: "claude-opus-4-5", reasoningEffort: "max", permissionMode: "auto-edits" },
    });
    expect(patchRes.status).toBe(200);
    const patchedSession = (patchRes.json as { readonly session: SessionRecord }).session;
    expect(patchedSession.modelId).toBe("claude-opus-4-5");
    expect(patchedSession.reasoningEffort).toBe("max");
    expect(patchedSession.permissionMode).toBe("auto-edits");

    const implSameRes = await fetchHttp(`${server.url}/api/sessions/t3-s1/plan/plan-alpha/implement`, {
      method: "POST",
      body: { target: "same_session" },
    });
    expect(implSameRes.status).toBe(200);
    const implSame = implSameRes.json as SessionImplementPlanResponse;
    expect(implSame.target).toBe("same_session");
    expect(implSame.planItem.planStatus).toBe("implemented");
    expect(implSame.session.interactionMode).toBe("build");
    await waitForCondition(() => claudeMock.startedInputs.length >= 2);
    expect(claudeMock.startedInputs[1]?.prompt).toContain("PLEASE IMPLEMENT THIS PLAN:");
    expect(claudeMock.startedInputs[1]?.interactionMode).toBe("build");
    expect(claudeMock.startedInputs[1]?.nativeThreadId).toBe("claude-thread-42");

    const implNewRes = await fetchHttp(`${server.url}/api/sessions/t3-s1/plan/plan-alpha/implement`, {
      method: "POST",
      body: { target: "new_session" },
    });
    expect(implNewRes.status).toBe(200);
    const implNew = implNewRes.json as SessionImplementPlanResponse;
    expect(implNew.target).toBe("new_session");
    expect(implNew.session.id).not.toBe("t3-s1");
    expect(implNew.session.interactionMode).toBe("build");
    await waitForCondition(() => claudeMock.startedInputs.length >= 3);

    await server.close();
    runningServers.pop();

    const restarted = await startDaemonServer({
      dataDir,
      port: 0,
      harnessesOverride: [],
      coordinatorUsePty: false,
      structuredRunnerManager: new StructuredRunnerManager({ claude: claudeMock }),
    });
    runningServers.push(restarted);
    const persistedTurns = await fetchHttp(`${restarted.url}/api/sessions/t3-s1/turns`);
    expect(persistedTurns.status).toBe(200);
    const persistedData = persistedTurns.json as SessionTurnsResponse;
    expect(persistedData.turns.length).toBeGreaterThanOrEqual(2);
    expect(
      persistedData.items.find((i): i is ProposedPlanItem => i.type === "proposed_plan")?.planStatus,
    ).toBe("implemented");
  });

  test("handles interactive approvals, interrupt, and mid-thread provider switch with portable handoff", async () => {
    const root = makeTempDir("vibemux-t3-handoff-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    initGitRepo(repoDir);

    let mode: "approval" | "interrupt" = "approval";
    const claudeMock = new MockStructuredRunner("claude", async (input, onEvent, controls) => {
      const t0 = Date.now();
      if (mode === "approval") {
        const approvalItem: ApprovalRequestItem = {
          id: `${input.turnId}:appr:1`,
          type: "approval_request",
          sessionId: input.sessionId,
          turnId: input.turnId,
          ordinal: 1,
          status: "waiting",
          requestId: "req-cmd-1",
          kind: "command",
          prompt: "Run pnpm test?",
          command: "pnpm test",
          options: [
            { id: "accept", label: "Allow", decision: "accept" },
            { id: "decline", label: "Deny", decision: "decline" },
          ],
          createdAt: t0,
          updatedAt: t0,
        };
        onEvent({ type: "item.upsert", sessionId: input.sessionId, item: approvalItem, ts: t0 });
        onEvent({
          type: "approval.requested",
          sessionId: input.sessionId,
          turnId: input.turnId,
          itemId: approvalItem.id,
          requestId: "req-cmd-1",
          kind: "command",
          prompt: "Run pnpm test?",
          options: approvalItem.options,
          ts: t0,
        });
        const decisionRes = await controls.waitForApproval("req-cmd-1");
        const resolvedAt = Date.now();
        onEvent({
          type: "approval.resolved",
          sessionId: input.sessionId,
          turnId: input.turnId,
          itemId: approvalItem.id,
          requestId: "req-cmd-1",
          decision: decisionRes.decision,
          ts: resolvedAt,
        });
        const msg: AssistantMessageItem = {
          id: `${input.turnId}:assistant:2`,
          type: "assistant_message",
          sessionId: input.sessionId,
          turnId: input.turnId,
          ordinal: 2,
          status: "completed",
          text: `Approved with ${decisionRes.decision ?? "none"}`,
          streaming: false,
          createdAt: resolvedAt,
          updatedAt: resolvedAt,
        };
        onEvent({ type: "item.upsert", sessionId: input.sessionId, item: msg, ts: resolvedAt });
        return {
          turn: {
            id: input.turnId,
            sessionId: input.sessionId,
            ordinal: input.ordinal,
            harness: "claude",
            interactionMode: input.interactionMode,
            status: "completed",
            nativeThreadId: "cl-native-99",
            startedAt: t0,
            completedAt: resolvedAt,
          },
          nativeThreadId: "cl-native-99",
        };
      }

      await controls.waitForInterrupt();
      const endAt = Date.now();
      return {
        turn: {
          id: input.turnId,
          sessionId: input.sessionId,
          ordinal: input.ordinal,
          harness: "claude",
          interactionMode: input.interactionMode,
          status: "interrupted",
          nativeThreadId: "cl-native-99",
          startedAt: t0,
          completedAt: endAt,
        },
        nativeThreadId: "cl-native-99",
      };
    });

    const codexMock = new MockStructuredRunner("codex");
    const server = await startDaemonServer({
      dataDir,
      port: 0,
      harnessesOverride: [],
      coordinatorUsePty: false,
      structuredRunnerManager: new StructuredRunnerManager({ claude: claudeMock, codex: codexMock }),
    });
    runningServers.push(server);

    await fetchHttp(`${server.url}/api/projects`, {
      method: "POST",
      body: { id: "ho-proj", name: "Handoff Proj", rootPath: repoDir },
    });
    await fetchHttp(`${server.url}/api/sessions`, {
      method: "POST",
      body: { id: "ho-s1", projectId: "ho-proj", harness: "claude", runnerMode: "structured" },
    });

    const sse = await readSseUntil(`${server.url}/api/sessions/ho-s1/stream`, "event: approval.resolved", {
      onConnected: async () => {
        await fetchHttp(`${server.url}/api/sessions/ho-s1/send`, {
          method: "POST",
          body: { text: "Run tests and check" },
        });
        await waitForCondition(async () => {
          const list = await fetchHttp(`${server.url}/api/sessions`);
          const s = (list.json as { readonly sessions: readonly SessionRecord[] }).sessions.find((x) => x.id === "ho-s1");
          return s?.status === "blocked";
        });

        const blockedSwitch = await fetchHttp(`${server.url}/api/sessions/ho-s1/switch-provider`, {
          method: "POST",
          body: { harness: "codex" },
        });
        expect(blockedSwitch.status).toBe(409);

        const approveRes = await fetchHttp(`${server.url}/api/sessions/ho-s1/approvals/req-cmd-1`, {
          method: "POST",
          body: { decision: "accept" },
        });
        expect(approveRes.status).toBe(200);
      },
    });
    expect(sse.log).toContain("event: approval.requested");
    expect(sse.log).toContain("event: approval.resolved");

    await waitForCondition(async () => {
      const turns = (await fetchHttp(`${server.url}/api/sessions/ho-s1/turns`)).json as SessionTurnsResponse;
      return turns.turns[0]?.status === "completed";
    });

    mode = "interrupt";
    await fetchHttp(`${server.url}/api/sessions/ho-s1/send`, {
      method: "POST",
      body: { text: "Long running task" },
    });
    await waitForCondition(() => claudeMock.startedInputs.length >= 2);
    const intRes = await fetchHttp(`${server.url}/api/sessions/ho-s1/interrupt`, {
      method: "POST",
      body: {},
    });
    expect(intRes.status).toBe(200);
    expect((intRes.json as { readonly interrupted: boolean }).interrupted).toBe(true);
    await waitForCondition(async () => {
      const turns = (await fetchHttp(`${server.url}/api/sessions/ho-s1/turns`)).json as SessionTurnsResponse;
      return turns.turns[1]?.status === "interrupted";
    });

    const switchRes = await fetchHttp(`${server.url}/api/sessions/ho-s1/switch-provider`, {
      method: "POST",
      body: { harness: "codex", modelId: "o3", reasoningEffort: "xhigh" },
    });
    expect(switchRes.status).toBe(200);
    const switched = switchRes.json as SessionSwitchProviderResponse;
    expect(switched.session.harness).toBe("codex");
    expect(switched.session.modelId).toBe("o3");
    expect(switched.session.reasoningEffort).toBe("xhigh");
    expect(switched.session.nativeThreadId).toBeUndefined();
    expect(switched.handoffItem.type).toBe("handoff");
    expect(switched.handoffItem.fromHarness).toBe("claude");
    expect(switched.handoffItem.toHarness).toBe("codex");

    await fetchHttp(`${server.url}/api/sessions/ho-s1/send`, {
      method: "POST",
      body: { text: "Continue on Codex" },
    });
    await waitForCondition(() => codexMock.startedInputs.length >= 1);
    expect(codexMock.startedInputs[0]?.nativeThreadId).toBeUndefined();
    expect(codexMock.startedInputs[0]?.handoffContext?.codexInjectItems.length).toBeGreaterThan(0);
    expect(codexMock.startedInputs[0]?.handoffContext?.promptBlock).toContain("Run tests and check");
  });

  test("supports multi-scope diffs (unstaged, turn, branch) and atomic Codex rollbackConversation with WORKTREE_SHARED guard", async () => {
    const root = makeTempDir("vibemux-t3-diff-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    initGitRepo(repoDir);
    expect(runGitCommand(repoDir, ["checkout", "-b", "feat/t3-diff"]).status).toBe(0);
    writeFileSync(join(repoDir, "branch-file.txt"), "committed on feature branch\n", "utf8");
    expect(runGitCommand(repoDir, ["add", "branch-file.txt"]).status).toBe(0);
    expect(runGitCommand(repoDir, ["commit", "-m", "add branch file"]).status).toBe(0);

    let fileContentDuringRevert: string | null = null;
    const codexMock = new MockStructuredRunner("codex", (input, onEvent) => {
      const now = Date.now();
      if (input.ordinal === 1) {
        writeFileSync(join(input.cwd, "turn1.txt"), "from turn 1\n", "utf8");
      } else {
        writeFileSync(join(input.cwd, "turn2.txt"), "from turn 2\n", "utf8");
      }
      const item: AssistantMessageItem = {
        id: `${input.turnId}:assistant:1`,
        type: "assistant_message",
        sessionId: input.sessionId,
        turnId: input.turnId,
        ordinal: 1,
        status: "completed",
        text: `Done turn ${String(input.ordinal)}`,
        streaming: false,
        createdAt: now,
        updatedAt: now,
      };
      onEvent({ type: "item.upsert", sessionId: input.sessionId, item, ts: now });
      return Promise.resolve({
        turn: {
          id: input.turnId,
          sessionId: input.sessionId,
          ordinal: input.ordinal,
          harness: "codex",
          interactionMode: input.interactionMode,
          status: "completed",
          nativeThreadId: "codex-thr-1",
          nativeTurnId: `codex-nturn-${String(input.ordinal)}`,
          startedAt: now,
          completedAt: now + 1,
        },
        nativeThreadId: "codex-thr-1",
        nativeTurnId: `codex-nturn-${String(input.ordinal)}`,
      });
    });
    codexMock.onRevert = ({ cwd }) => {
      fileContentDuringRevert = existsSync(join(cwd, "turn2.txt")) ? readFileSync(join(cwd, "turn2.txt"), "utf8") : null;
    };

    const server = await startDaemonServer({
      dataDir,
      port: 0,
      harnessesOverride: [],
      coordinatorUsePty: false,
      structuredRunnerManager: new StructuredRunnerManager({ codex: codexMock }),
    });
    runningServers.push(server);

    await fetchHttp(`${server.url}/api/projects`, {
      method: "POST",
      body: { id: "diff-proj", name: "Diff Proj", rootPath: repoDir, defaultBranch: "develop" },
    });
    await fetchHttp(`${server.url}/api/sessions`, {
      method: "POST",
      body: { id: "diff-s1", projectId: "diff-proj", harness: "codex", runnerMode: "structured", branch: "feat/t3-diff" },
    });

    await fetchHttp(`${server.url}/api/sessions/diff-s1/send`, { method: "POST", body: { text: "Turn 1" } });
    await waitForCondition(async () => {
      const t = (await fetchHttp(`${server.url}/api/sessions/diff-s1/turns`)).json as SessionTurnsResponse;
      return t.turns.length === 1 && t.turns[0]?.status === "completed";
    });

    await fetchHttp(`${server.url}/api/sessions/diff-s1/send`, { method: "POST", body: { text: "Turn 2" } });
    await waitForCondition(async () => {
      const t = (await fetchHttp(`${server.url}/api/sessions/diff-s1/turns`)).json as SessionTurnsResponse;
      return t.turns.length === 2 && t.turns[1]?.status === "completed";
    });

    const unstagedRes = await fetchHttp(`${server.url}/api/sessions/diff-s1/diff?scope=unstaged`);
    expect(unstagedRes.status).toBe(200);
    const unstaged = unstagedRes.json as SessionDiffResult;
    expect(unstaged.scope).toBe("unstaged");
    expect(unstaged.files.map((f) => f.path)).toContain("turn1.txt");
    expect(unstaged.files.map((f) => f.path)).toContain("turn2.txt");

    const turnDiffRes = await fetchHttp(`${server.url}/api/sessions/diff-s1/diff?scope=turn`);
    expect(turnDiffRes.status).toBe(200);
    const turnDiff = turnDiffRes.json as SessionDiffResult;
    expect(turnDiff.scope).toBe("turn");
    expect(turnDiff.files.map((f) => f.path)).toContain("turn2.txt");
    expect(turnDiff.files.map((f) => f.path)).not.toContain("turn1.txt");

    const branchDiffRes = await fetchHttp(`${server.url}/api/sessions/diff-s1/diff?scope=branch`);
    expect(branchDiffRes.status).toBe(200);
    const branchDiff = branchDiffRes.json as SessionDiffResult;
    expect(branchDiff.scope).toBe("branch");
    expect(branchDiff.files.map((f) => f.path)).toContain("branch-file.txt");
    expect(branchDiff.files.map((f) => f.path)).toContain("turn1.txt");

    const sharedPty = await fetchHttp(`${server.url}/api/sessions`, {
      method: "POST",
      body: { id: "diff-s2", projectId: "diff-proj", harness: "shell", command: "/bin/sh" },
    });
    expect(sharedPty.status).toBe(201);
    const turnsBefore = ((await fetchHttp(`${server.url}/api/sessions/diff-s1/turns`)).json as SessionTurnsResponse).turns;
    const turn1Checkpoint = turnsBefore[0]?.checkpointTurn ?? 2;

    const blockedRollback = await fetchHttp(`${server.url}/api/sessions/diff-s1/rollback`, {
      method: "POST",
      body: { turn: turn1Checkpoint, rollbackConversation: true },
    });
    expect(blockedRollback.status).toBe(409);
    expect((blockedRollback.json as { readonly code: string }).code).toBe("WORKTREE_SHARED");

    await fetchHttp(`${server.url}/api/sessions/diff-s2/stop`, { method: "POST", body: {} });
    const rollbackRes = await fetchHttp(`${server.url}/api/sessions/diff-s1/rollback`, {
      method: "POST",
      body: { turn: turn1Checkpoint, rollbackConversation: true },
    });
    expect(rollbackRes.status).toBe(200);
    const rolled = rollbackRes.json as SessionRollbackResponse;
    expect(rolled.conversationRolledBack).toBe(true);
    expect(rolled.prunedTurns).toBe(1);
    expect(codexMock.revertCalls).toHaveLength(1);
    expect(codexMock.revertCalls[0]?.beforeTurnId).toBe("codex-nturn-2");
    expect(fileContentDuringRevert).toBe("from turn 2\n");
    expect(existsSync(join(repoDir, "turn2.txt"))).toBe(false);
    expect(existsSync(join(repoDir, "turn1.txt"))).toBe(true);

    const turnsAfter = ((await fetchHttp(`${server.url}/api/sessions/diff-s1/turns`)).json as SessionTurnsResponse).turns;
    expect(turnsAfter).toHaveLength(1);
  });

  test("wires git status/generate-message/ship SSE, project scripts CRUD/run, scoped & legacy 403 ADMIN_REQUIRED, and deleteProject cascade", async () => {
    const root = makeTempDir("vibemux-t3-ship-");
    const dataDir = join(root, "data");
    const bareRemote = join(root, "origin.git");
    const repoDir = join(root, "repo");
    const adminToken = "vbm_admin_test_token_999";

    mkdirSync(bareRemote, { recursive: true });
    expect(runGitCommand(bareRemote, ["init", "--bare"]).status).toBe(0);
    initGitRepo(repoDir);
    expect(runGitCommand(repoDir, ["remote", "add", "origin", bareRemote]).status).toBe(0);
    expect(runGitCommand(repoDir, ["push", "-u", "origin", "develop"]).status).toBe(0);
    expect(runGitCommand(repoDir, ["checkout", "-b", "feat/ship-me"]).status).toBe(0);
    writeFileSync(
      join(repoDir, "vibemux.json"),
      JSON.stringify({
        scripts: [
          {
            id: "dev",
            name: "Dev Server",
            command: "echo SCRIPT_DEV_RUNNING_42",
            icon: "play",
            previewUrl: "http://127.0.0.1:5173",
            autoOpenPreview: true,
          },
        ],
      }),
      "utf8",
    );

    const ghMock = (_cwd: string, args: readonly string[]): CommandExecResult => {
      if (args[0] === "pr" && args[1] === "create") {
        return { ok: true, code: 0, stdout: "https://github.com/example/repo/pull/77\n", stderr: "" };
      }
      return { ok: false, code: 1, stdout: "", stderr: "no pull requests found" };
    };

    const server = await startDaemonServer({
      dataDir,
      port: 0,
      token: adminToken,
      harnessesOverride: [],
      coordinatorUsePty: false,
      structuredRunnerManager: new StructuredRunnerManager({ claude: new MockStructuredRunner("claude") }),
      gitShipOptions: { runGh: ghMock },
    });
    runningServers.push(server);
    const adminHeaders = { authorization: `Bearer ${adminToken}` };

    await fetchHttp(`${server.url}/api/projects`, {
      method: "POST",
      headers: adminHeaders,
      body: { id: "ship-proj", name: "Ship Proj", rootPath: repoDir, defaultBranch: "develop" },
    });
    await fetchHttp(`${server.url}/api/sessions`, {
      method: "POST",
      headers: adminHeaders,
      body: { id: "ship-s1", projectId: "ship-proj", harness: "claude", runnerMode: "structured", branch: "feat/ship-me" },
    });
    await fetchHttp(`${server.url}/api/sessions/ship-s1/send`, {
      method: "POST",
      headers: adminHeaders,
      body: { text: "Record one turn for cascade test" },
    });
    await waitForCondition(async () => {
      const r = await fetchHttp(`${server.url}/api/sessions/ship-s1/turns`, { headers: adminHeaders });
      return ((r.json as SessionTurnsResponse).turns[0]?.status ?? "") === "completed";
    });

    const readGrant = await mintScopedGrant(server.url, adminToken, ["read"], "iPad-Read");
    const chatGrant = await mintScopedGrant(server.url, adminToken, ["read", "chat"], "iPhone-Chat");
    const legacyToken = await mintLegacyPairedToken(server.url, adminToken);

    const readTurns = await fetchHttp(`${server.url}/api/sessions/ship-s1/turns`, {
      headers: { authorization: `Bearer ${readGrant.deviceToken}` },
    });
    expect(readTurns.status).toBe(200);

    const readGitStatus = await fetchHttp(`${server.url}/api/sessions/ship-s1/git/status`, {
      headers: { authorization: `Bearer ${readGrant.deviceToken}` },
    });
    expect(readGitStatus.status).toBe(200);
    const gitStatus = (readGitStatus.json as SessionGitStatusResponse).status;
    expect(gitStatus.branch).toBe("feat/ship-me");
    expect(gitStatus.dirty).toBe(true);
    expect(gitStatus.quickAction).toBe("commit_push_pr");

    const readScripts = await fetchHttp(`${server.url}/api/projects/ship-proj/scripts`, {
      headers: { authorization: `Bearer ${readGrant.deviceToken}` },
    });
    expect(readScripts.status).toBe(200);
    expect((readScripts.json as ProjectScriptsResponse).scripts.some((s) => s.id === "dev")).toBe(true);

    const readSettingsDenied = await fetchHttp(`${server.url}/api/sessions/ship-s1/settings`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${readGrant.deviceToken}` },
      body: { interactionMode: "plan" },
    });
    expect(readSettingsDenied.status).toBe(403);
    expect((readSettingsDenied.json as { readonly code: string }).code).toBe("INSUFFICIENT_SCOPE");

    const chatGenMsg = await fetchHttp(`${server.url}/api/sessions/ship-s1/git/generate-message`, {
      method: "POST",
      headers: { authorization: `Bearer ${chatGrant.deviceToken}` },
      body: { kind: "pr" },
    });
    expect(chatGenMsg.status).toBe(200);
    expect((chatGenMsg.json as SessionGitGenerateMessageResponse).title.length).toBeGreaterThan(0);

    for (const nonAdminToken of [readGrant.deviceToken, chatGrant.deviceToken, legacyToken]) {
      const auth = { authorization: `Bearer ${nonAdminToken}` };
      const shipDenied = await fetchHttp(`${server.url}/api/sessions/ship-s1/git/ship`, {
        method: "POST",
        headers: auth,
        body: { action: "commit_push_pr" },
      });
      expect(shipDenied.status).toBe(403);
      expect((shipDenied.json as { readonly code: string }).code).toBe("ADMIN_REQUIRED");

      const putScriptsDenied = await fetchHttp(`${server.url}/api/projects/ship-proj/scripts`, {
        method: "PUT",
        headers: auth,
        body: { scripts: [{ id: "evil", name: "Evil", command: "echo nope" }] },
      });
      expect(putScriptsDenied.status).toBe(403);
      expect((putScriptsDenied.json as { readonly code: string }).code).toBe("ADMIN_REQUIRED");

      const runScriptDenied = await fetchHttp(`${server.url}/api/projects/ship-proj/scripts/dev/run`, {
        method: "POST",
        headers: auth,
        body: {},
      });
      expect(runScriptDenied.status).toBe(403);
      expect((runScriptDenied.json as { readonly code: string }).code).toBe("ADMIN_REQUIRED");
    }

    const customScripts: ProjectScript[] = [
      {
        id: "dev",
        name: "Dev Override",
        command: "echo SCRIPT_OVERRIDE_OK_88",
        icon: "play",
        previewUrl: "http://127.0.0.1:4173",
        autoOpenPreview: true,
      },
    ];
    const saveScriptsRes = await fetchHttp(`${server.url}/api/projects/ship-proj/scripts`, {
      method: "PUT",
      headers: adminHeaders,
      body: { scripts: customScripts },
    });
    expect(saveScriptsRes.status).toBe(200);
    expect((saveScriptsRes.json as ProjectScriptsResponse).scripts[0]?.name).toBe("Dev Override");

    const runScriptRes = await fetchHttp(`${server.url}/api/projects/ship-proj/scripts/dev/run`, {
      method: "POST",
      headers: adminHeaders,
      body: { sessionId: "ship-s1" },
    });
    expect(runScriptRes.status).toBe(200);
    const ran = runScriptRes.json as RunProjectScriptResponse;
    expect(ran.script.id).toBe("dev");
    expect(ran.previewUrl).toBe("http://127.0.0.1:4173/");
    expect(ran.session.harness).toBe("shell");
    await waitForCondition(async () =>
      (await server.daemon.captureSession(ran.session.id)).text.includes("SCRIPT_OVERRIDE_OK_88"),
    );

    let shipResponse: SessionGitShipResponse | undefined;
    const shipSse = await readSseUntil(`${server.url}/api/sessions/ship-s1/stream`, '"phase":"pr","status":"completed"', {
      headers: adminHeaders,
      onConnected: async () => {
        const res = await fetchHttp(`${server.url}/api/sessions/ship-s1/git/ship`, {
          method: "POST",
          headers: adminHeaders,
          body: {
            action: "commit_push_pr",
            expectedBranch: "feat/ship-me",
            commitMessage: "feat: add vibemux config",
            prTitle: "Add vibemux config",
            prBody: "Automated ship test",
          },
        });
        expect(res.status).toBe(200);
        shipResponse = res.json as SessionGitShipResponse;
      },
    });
    expect(shipSse.log).toContain("event: git.action.progress");
    expect(shipResponse?.result.ok).toBe(true);
    expect(shipResponse?.result.pushed).toBe(true);
    expect(shipResponse?.result.pr?.number).toBe(77);

    const delRes = await fetchHttp(`${server.url}/api/projects/ship-proj`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(delRes.status).toBe(200);

    const db = new DatabaseSync(join(dataDir, "vibemux.db"));
    try {
      const turnCnt = (db.prepare("SELECT COUNT(*) AS c FROM session_turns WHERE session_id = ?").get("ship-s1") as { readonly c: number }).c;
      const itemCnt = (db.prepare("SELECT COUNT(*) AS c FROM session_turn_items WHERE session_id = ?").get("ship-s1") as { readonly c: number }).c;
      const scriptCnt = (db.prepare("SELECT COUNT(*) AS c FROM project_scripts WHERE project_id = ?").get("ship-proj") as { readonly c: number }).c;
      expect(turnCnt).toBe(0);
      expect(itemCnt).toBe(0);
      expect(scriptCnt).toBe(0);
    } finally {
      db.close();
    }
  });
});
