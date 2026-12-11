// spec/core/session.md, "Same-ID Antigravity continuation, multi-client PTY control lease, and optional Smithers automations"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import {
  computeNextCronRunAt,
  handleMcpJsonRpc,
  installAntigravitySidecarManifest,
  isValidAutomationTriggerId,
  startAntigravitySidecarBridgeServer,
  startDaemonServer,
  type AntigravityContinuationEligibility,
  type AntigravityContinueResponse,
  type AutomationFireResponse,
  type AutomationsResponse,
  type DiscoveredChatDetail,
  type FusionProjectOverviewResponse,
  type FusionReviewDetailResponse,
  type FusionReviewStartResponse,
  type SessionControlResponse,
  type SessionRecord,
} from "../src/index.vibe";

import { initGitRepo, waitForCondition } from "./helpers.ts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutableScript(filePath: string, source: string): void {
  writeFileSync(filePath, source, { encoding: "utf8", mode: 0o755 });
  chmodSync(filePath, 0o755);
}

function createFakeAgentApiScript(dir: string, logPath: string): string {
  const scriptPath = join(dir, "fake-agentapi.mjs");
  writeExecutableScript(
    scriptPath,
    `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
const cmd = args[0] ?? "";
const envAddr = process.env.ANTIGRAVITY_LS_ADDRESS ?? "";
const envCsrf = process.env.ANTIGRAVITY_CSRF_TOKEN ?? "";
if (!envAddr || !envCsrf) {
  process.stderr.write("missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN\\n");
  process.exit(1);
}
if (cmd === "get-conversation-metadata") {
  const id = args[1] ?? "";
  if (id === "ag-root-1" || id === "ag-root-2") {
    process.stdout.write(JSON.stringify({
      response: {
        conversationMetadata: {
          metadata: {
            rootConversationId: id,
            parentConversationId: "",
            workspaceUris: ["file:///workspace/demo"],
            projectId: "proj-demo",
            interactionMode: "INTERACTION_MODE_INTERACTIVE",
            staticConfig: { builtinAgent: { defaultAgent: { isInteractive: true } } },
          },
        },
      },
    }));
    process.exit(0);
  }
  if (id === "ag-subagent-1") {
    process.stdout.write(JSON.stringify({
      response: {
        conversationMetadata: {
          metadata: {
            rootConversationId: "ag-root-1",
            parentConversationId: "ag-root-1",
            workspaceUris: ["file:///workspace/demo"],
            projectId: "proj-demo",
            interactionMode: "INTERACTION_MODE_INTERACTIVE",
          },
        },
      },
    }));
    process.exit(0);
  }
  if (id === "ag-noninteractive-1") {
    process.stdout.write(JSON.stringify({
      response: {
        conversationMetadata: {
          metadata: {
            rootConversationId: "ag-noninteractive-1",
            parentConversationId: "",
            workspaceUris: [],
            interactionMode: "INTERACTION_MODE_NON_INTERACTIVE",
          },
        },
      },
    }));
    process.exit(0);
  }
  process.stderr.write(\`conversation not found: \${id} (token=\${envCsrf})\\n\`);
  process.exit(1);
}
if (cmd === "send-message") {
  appendFileSync(${JSON.stringify(logPath)}, JSON.stringify({ argv: args, addr: envAddr }) + "\\n");
  process.stdout.write(JSON.stringify({ ok: true }));
  process.exit(0);
}
process.stderr.write("unknown command\\n");
process.exit(2);
`,
  );
  return scriptPath;
}

function createFakeAntigravityLs(expectedCsrf: string, stateById: Record<string, string>) {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      if (req.headers["x-antigravity-csrf-token"] !== expectedCsrf) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid csrf" }));
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
      const id = typeof body.conversationId === "string" ? body.conversationId : "";
      if (req.url === "/product.v1.ConversationService/GetConversation") {
        const runState = stateById[id] ?? "RUN_STATE_IDLE";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id,
            state: { runState, updateTime: new Date().toISOString() },
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  return {
    server,
    start: async (): Promise<string> => {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const addr = server.address() as AddressInfo;
      return `127.0.0.1:${String(addr.port)}`;
    },
    close: async (): Promise<void> => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

function rawUnixSocketGet(socketPath: string, reqPath: string): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ socketPath, path: reqPath, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.once("error", reject);
    req.end();
  });
}

async function waitForOutput(
  fn: () => Promise<string>,
  predicate: (text: string) => boolean,
  timeoutMs = 5_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await Effect.runPromise(Effect.sleep(Duration.millis(40)));
  }
  return last;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave G: Antigravity same-ID continuation + sidecar bridge", () => {
  test("eligibility gating, 0600 socket bridge with zero CSRF exposure, dedup, active-turn guard, and honest transcript parsing", async () => {
    const root = createTempDir("vibemux-ag-bridge-");
    const homeDir = join(root, "home");
    const dataDir = join(root, "data");
    const logPath = join(root, "agentapi-calls.jsonl");
    const csrfCanary = "csrf-canary-super-secret-value-987654";
    const fakeAgentApi = createFakeAgentApiScript(root, logPath);

    const transcriptDir = join(homeDir, ".gemini", "antigravity", "brain", "ag-root-1", ".system_generated", "logs");
    mkdirSync(transcriptDir, { recursive: true });
    writeFileSync(
      join(transcriptDir, "transcript.jsonl"),
      [
        JSON.stringify({
          type: "USER_INPUT",
          created_at: "2026-12-01T10:00:00Z",
          content: "<USER_REQUEST>\nHello from desktop Antigravity\n</USER_REQUEST>",
        }),
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-01T10:00:05Z",
          content: "Desktop assistant reply",
        }),
        JSON.stringify({
          type: "SYSTEM_MESSAGE",
          created_at: "2026-12-01T10:01:00Z",
          content:
            '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-01T10:01:00Z sender=Vibemux priority=MESSAGE_PRIORITY_HIGH content=[quota] low quota notice\n</SYSTEM_MESSAGE>',
        }),
        JSON.stringify({
          type: "SYSTEM_MESSAGE",
          created_at: "2026-12-01T10:01:10Z",
          content:
            '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-01T10:01:10Z sender=system priority=MESSAGE_PRIORITY_HIGH content=Task id "task-42" finished with status 0\n</SYSTEM_MESSAGE>',
        }),
        JSON.stringify({
          type: "SYSTEM_MESSAGE",
          created_at: "2026-12-01T10:02:00Z",
          content:
            "The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-01T10:02:00Z sender=Vibemux priority=MESSAGE_PRIORITY_HIGH content=Follow up from iPhone via agentapi\n</SYSTEM_MESSAGE>",
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const runStates: Record<string, string> = {
      "ag-root-1": "RUN_STATE_IDLE",
      "ag-root-2": "RUN_STATE_IDLE",
    };
    const ls = createFakeAntigravityLs(csrfCanary, runStates);
    const lsAddr = await ls.start();

    const sockPath = join(root, "bridge.sock");
    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      homeDir,
      antigravityAgentApiPath: fakeAgentApi,
      antigravityBridgeSocketPath: sockPath,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
      smithersBinary: "",
    });

    const sidecar = await startAntigravitySidecarBridgeServer({
      socketPath: sockPath,
      agentApiPath: fakeAgentApi,
      antigravityLsAddress: lsAddr,
      antigravityCsrfToken: csrfCanary,
      projectId: "proj-demo",
    });

    try {
      const sockMode = lstatSync(sockPath).mode & 0o777;
      expect(sockMode).toBe(0o600);

      const healthRaw = await rawUnixSocketGet(sockPath, "/health");
      expect(healthRaw.status).toBe(200);
      expect(healthRaw.body).not.toContain(csrfCanary);
      expect(JSON.parse(healthRaw.body)).toMatchObject({ ok: true, connected: true, lsHost: lsAddr, projectId: "proj-demo" });

      const missingMetaRaw = await rawUnixSocketGet(sockPath, "/metadata/ag-missing-999");
      expect(missingMetaRaw.status).toBe(503);
      expect(missingMetaRaw.body).not.toContain(csrfCanary);

      const manifestRes = installAntigravitySidecarManifest({ homeDir, socketPath: sockPath });
      expect(existsSync(manifestRes.manifestPath)).toBe(true);
      expect(existsSync(join(homeDir, ".gemini", "config", "config.json"))).toBe(false);
      expect(manifestRes.manifest.command).toBe("vibemux");
      expect(manifestRes.manifest.args).toContain("--serve");

      const rootEligRes = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/eligibility`);
      expect(rootEligRes.status).toBe(200);
      const rootElig = (await rootEligRes.json()) as AntigravityContinuationEligibility;
      expect(rootElig.eligible).toBe(true);
      expect(rootElig.bridgeMode).toBe("sidecar_socket");
      expect(rootElig.rootConversationId).toBe("ag-root-1");
      expect(rootElig.parentConversationId).toBeUndefined();
      expect(rootElig.workspaceUris).toEqual(["file:///workspace/demo"]);
      expect(rootElig.deliveryMechanism).toBe("agentapi_send_message");
      expect(rootElig.attributionMode).toBe("system_message_bridge");
      expect(rootElig.turnActive).toBe(false);

      const subEligRes = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-subagent-1/eligibility`);
      const subElig = (await subEligRes.json()) as AntigravityContinuationEligibility;
      expect(subElig.eligible).toBe(false);
      expect(subElig.reason).toMatch(/subagent/i);

      const nonInteractiveRes = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-noninteractive-1/eligibility`);
      const nonInteractive = (await nonInteractiveRes.json()) as AntigravityContinuationEligibility;
      expect(nonInteractive.eligible).toBe(false);
      expect(nonInteractive.reason).toMatch(/non-interactive/i);

      const detailRes = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1`);
      expect(detailRes.status).toBe(200);
      const detailPayload = (await detailRes.json()) as { readonly ok: true; readonly chat: DiscoveredChatDetail };
      expect(detailPayload.chat.summary.resumable).toBe(false);
      expect(detailPayload.chat.continuation?.eligible).toBe(true);
      expect(detailPayload.chat.messages).toHaveLength(3);
      expect(detailPayload.chat.messages[0]).toMatchObject({
        role: "user",
        text: "Hello from desktop Antigravity",
        attribution: "native_user",
      });
      expect(detailPayload.chat.messages[1]).toMatchObject({
        role: "assistant",
        text: "Desktop assistant reply",
        attribution: "assistant",
      });
      expect(detailPayload.chat.messages[2]).toMatchObject({
        role: "user",
        text: "Follow up from iPhone via agentapi",
        attribution: "agentapi_bridge",
        sender: "Vibemux",
      });

      const subContinue = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-subagent-1/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "hi", idempotencyKey: "k-sub-1" }),
      });
      expect(subContinue.status).toBe(409);
      const subContinueJson = (await subContinue.json()) as { readonly code: string };
      expect(subContinueJson.code).toBe("CONTINUATION_INELIGIBLE");

      const payloadText = "Continue $(echo literal) `backticks` & verify";
      const send1 = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: payloadText, idempotencyKey: "idem-1", title: "Vibemux iOS" }),
      });
      expect(send1.status).toBe(200);
      const send1Json = (await send1.json()) as AntigravityContinueResponse;
      expect(send1Json.ok).toBe(true);
      expect(send1Json.conversationId).toBe("ag-root-1");
      expect(send1Json.rootConversationId).toBe("ag-root-1");
      expect(send1Json.deduplicated).toBe(false);
      expect(send1Json.queuedWhileActive).toBe(false);
      expect(JSON.stringify(send1Json)).not.toContain(csrfCanary);

      const send1Dup = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: payloadText, idempotencyKey: "idem-1" }),
      });
      expect(send1Dup.status).toBe(200);
      const send1DupJson = (await send1Dup.json()) as AntigravityContinueResponse;
      expect(send1DupJson.deduplicated).toBe(true);
      expect(send1DupJson.sentAt).toBe(send1Json.sentAt);

      const sendConflict = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-2/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "different chat", idempotencyKey: "idem-1" }),
      });
      expect(sendConflict.status).toBe(409);
      expect(((await sendConflict.json()) as { readonly code: string }).code).toBe("IDEMPOTENCY_CONFLICT");

      const loggedCalls = readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { readonly argv: readonly string[] });
      expect(loggedCalls).toHaveLength(1);
      expect(loggedCalls[0]?.argv).toEqual(["send-message", "--title=Vibemux iOS", "ag-root-1", payloadText]);

      runStates["ag-root-1"] = "RUN_STATE_RUNNING";
      const blockedTurn = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "interrupt?", idempotencyKey: "idem-running-1" }),
      });
      expect(blockedTurn.status).toBe(409);
      const blockedJson = (await blockedTurn.json()) as { readonly code: string; readonly runState: string };
      expect(blockedJson.code).toBe("TURN_IN_PROGRESS");
      expect(blockedJson.runState).toBe("RUN_STATE_RUNNING");

      const allowedTurn = await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/continue`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "queue while running", idempotencyKey: "idem-running-2", allowWhileActive: true }),
      });
      expect(allowedTurn.status).toBe(200);
      const allowedJson = (await allowedTurn.json()) as AntigravityContinueResponse;
      expect(allowedJson.queuedWhileActive).toBe(true);
      expect(allowedJson.deduplicated).toBe(false);

      await sidecar.close();
      const unavailElig = (await (
        await fetch(`${running.url}/api/chats/discovered/antigravity/ag-root-1/eligibility`)
      ).json()) as AntigravityContinuationEligibility;
      expect(unavailElig.eligible).toBe(false);
      expect(unavailElig.bridgeMode).toBe("unavailable");

      const mcpTools = (await handleMcpJsonRpc(running.daemon, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      })) as { readonly result?: { readonly tools?: readonly { readonly name: string }[] } };
      const toolNames = (mcpTools.result?.tools ?? []).map((t) => t.name);
      expect(toolNames.some((name) => name.includes("antigravity") || name.includes("automation") || name.includes("smithers"))).toBe(false);
    } finally {
      await sidecar.close().catch(() => undefined);
      await running.close();
      await ls.close();
    }
  }, 20_000);
});

describe("Wave G: Multi-client PTY control lease (Watch Mode vs Take Over)", () => {
  test("real PTY stty size invariant across Watch, Take Over, stale epoch fencing, Mac reclaim, SSE drop, and TTL expiry", async () => {
    const root = createTempDir("vibemux-pty-lease-");
    const repoDir = join(root, "repo");
    mkdirSync(repoDir, { recursive: true });
    const running = await startDaemonServer({
      dataDir: join(root, "data"),
      host: "127.0.0.1",
      port: 0,
      homeDir: join(root, "home"),
      controlLeaseTtlMs: 300,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
      smithersBinary: "",
    });

    const controlEvents: { readonly sessionId: string; readonly epoch: number; readonly reason?: string }[] = [];
    const unsubControl = running.daemon.subscribeControlUpdates((ev) => {
      controlEvents.push({ sessionId: ev.sessionId, epoch: ev.control.epoch, reason: ev.reason });
    });

    try {
      await running.daemon.registerProject({ id: "pty-proj", name: "PTY Proj", rootPath: repoDir, harness: "shell" });
      const session = await running.daemon.spawnSession({
        id: "pty-lease-1",
        projectId: "pty-proj",
        harness: "shell",
        command: "/bin/sh",
        cols: 124,
        rows: 38,
        usePty: true,
      });
      expect(session.control).toMatchObject({
        epoch: 1,
        hostCols: 124,
        hostRows: 38,
        activeCols: 124,
        activeRows: 38,
        controllerClientId: null,
        controllerKind: null,
      });

      let probeSeq = 0;
      const probeSttySize = async (fence?: Record<string, unknown>): Promise<string> => {
        probeSeq += 1;
        const tag = `SZ${String(probeSeq)}`;
        const sendRes = await fetch(`${running.url}/api/sessions/pty-lease-1/send`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text: `printf "${tag}=%s\\n" "$(stty size)"`,
            submit: true,
            mode: "immediate",
            ...(fence ?? {}),
          }),
        });
        expect(sendRes.status).toBe(200);
        const captured = await waitForOutput(
          async () => (await running.daemon.captureSession("pty-lease-1")).text,
          (text) => new RegExp(`${tag}=\\d+ \\d+`).test(text),
        );
        const match = new RegExp(`${tag}=(\\d+ \\d+)`).exec(captured);
        return match?.[1] ?? "";
      };

      expect(await probeSttySize()).toBe("38 124");

      const watchResize = await fetch(`${running.url}/api/sessions/pty-lease-1/resize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cols: 54, rows: 22, clientId: "ios-watch", clientKind: "ios", role: "watch" }),
      });
      expect(watchResize.status).toBe(409);
      expect(((await watchResize.json()) as { readonly code: string }).code).toBe("WATCH_MODE_READ_ONLY");

      const iosNoLease = await fetch(`${running.url}/api/sessions/pty-lease-1/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "echo nope", clientId: "ios-watch", clientKind: "ios" }),
      });
      expect(iosNoLease.status).toBe(409);
      expect(((await iosNoLease.json()) as { readonly code: string }).code).toBe("CONTROL_REQUIRED");

      expect(await probeSttySize()).toBe("38 124");

      const takeoverRes = await fetch(`${running.url}/api/sessions/pty-lease-1/control/takeover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "ios-phone-1", clientKind: "ios", label: "iPhone", cols: 58, rows: 24 }),
      });
      expect(takeoverRes.status).toBe(200);
      const takeover = (await takeoverRes.json()) as SessionControlResponse;
      expect(takeover.control).toMatchObject({
        epoch: 2,
        hostCols: 124,
        hostRows: 38,
        activeCols: 58,
        activeRows: 24,
        controllerClientId: "ios-phone-1",
        controllerKind: "ios",
        controllerLabel: "iPhone",
      });

      expect(await probeSttySize({ clientId: "ios-phone-1", clientKind: "ios", controlEpoch: 2 })).toBe("24 58");

      const otherResize = await fetch(`${running.url}/api/sessions/pty-lease-1/resize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cols: 140, rows: 40, clientId: "mac-1", clientKind: "mac" }),
      });
      expect(otherResize.status).toBe(409);
      expect(((await otherResize.json()) as { readonly code: string }).code).toBe("CONTROL_HELD_BY_OTHER");

      const hbOk = await fetch(`${running.url}/api/sessions/pty-lease-1/control/heartbeat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "ios-phone-1", controlEpoch: 2 }),
      });
      expect(hbOk.status).toBe(200);

      const hbStale = await fetch(`${running.url}/api/sessions/pty-lease-1/control/heartbeat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "ios-phone-1", controlEpoch: 1 }),
      });
      expect(hbStale.status).toBe(409);
      expect(((await hbStale.json()) as { readonly code: string }).code).toBe("STALE_CONTROL_EPOCH");

      const reclaimRes = await fetch(`${running.url}/api/sessions/pty-lease-1/control/reclaim`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "mac-1", clientKind: "mac", cols: 132, rows: 42 }),
      });
      expect(reclaimRes.status).toBe(200);
      const reclaimed = (await reclaimRes.json()) as SessionControlResponse;
      expect(reclaimed.control).toMatchObject({
        epoch: 3,
        hostCols: 132,
        hostRows: 42,
        activeCols: 132,
        activeRows: 42,
        controllerClientId: null,
        controllerKind: null,
      });

      const staleResize = await fetch(`${running.url}/api/sessions/pty-lease-1/resize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cols: 50, rows: 20, clientId: "ios-phone-1", clientKind: "ios", controlEpoch: 2 }),
      });
      expect(staleResize.status).toBe(409);
      expect(((await staleResize.json()) as { readonly code: string }).code).toBe("STALE_CONTROL_EPOCH");

      const staleInput = await fetch(`${running.url}/api/sessions/pty-lease-1/send-key`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "Enter", clientId: "ios-phone-1", clientKind: "ios", controlEpoch: 2 }),
      });
      expect(staleInput.status).toBe(409);
      expect(((await staleInput.json()) as { readonly code: string }).code).toBe("STALE_CONTROL_EPOCH");

      expect(await probeSttySize()).toBe("42 132");

      const sseAbort = new AbortController();
      const sseRes = await fetch(
        `${running.url}/api/sessions/pty-lease-1/stream?clientId=ios-drop-1&role=control`,
        { headers: { accept: "text/event-stream" }, signal: sseAbort.signal },
      );
      expect(sseRes.status).toBe(200);
      const reader = sseRes.body!.getReader();
      await reader.read();

      const dropTakeover = await fetch(`${running.url}/api/sessions/pty-lease-1/control/takeover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "ios-drop-1", clientKind: "ios", cols: 52, rows: 20 }),
      });
      expect(dropTakeover.status).toBe(200);
      expect(await probeSttySize({ clientId: "ios-drop-1", clientKind: "ios", controlEpoch: 4 })).toBe("20 52");

      sseAbort.abort();
      await reader.cancel().catch(() => undefined);
      await waitForOutput(
        async () => {
          const ctrl = (await (await fetch(`${running.url}/api/sessions/pty-lease-1/control`)).json()) as SessionControlResponse;
          return ctrl.control.controllerClientId ?? "RELEASED";
        },
        (val) => val === "RELEASED",
      );
      expect(await probeSttySize()).toBe("42 132");

      const ttlTakeover = await fetch(`${running.url}/api/sessions/pty-lease-1/control/takeover`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: "ios-ttl-1", clientKind: "ios", cols: 48, rows: 18 }),
      });
      expect(ttlTakeover.status).toBe(200);
      expect(await probeSttySize({ clientId: "ios-ttl-1", clientKind: "ios", controlEpoch: 6 })).toBe("18 48");

      await Effect.runPromise(Effect.sleep(Duration.millis(480)));
      const afterTtl = (await (await fetch(`${running.url}/api/sessions/pty-lease-1/control`)).json()) as SessionControlResponse;
      expect(afterTtl.control.controllerClientId).toBeNull();
      expect(afterTtl.control.activeCols).toBe(132);
      expect(afterTtl.control.activeRows).toBe(42);
      expect(await probeSttySize()).toBe("42 132");

      const snap = (await (await fetch(`${running.url}/api/snapshot`)).json()) as { readonly sessions: readonly SessionRecord[] };
      const snapSession = snap.sessions.find((s) => s.id === "pty-lease-1");
      expect(snapSession?.control?.hostCols).toBe(132);
      expect(snapSession?.control?.hostRows).toBe(42);
      expect(controlEvents.some((ev) => ev.reason === "stream_disconnected")).toBe(true);
      expect(controlEvents.some((ev) => ev.reason === "lease_expired")).toBe(true);
    } finally {
      unsubControl();
      await running.close();
    }
  }, 25_000);
});

describe("Wave G: Optional local Smithers (smthrs) automations adapter", () => {
  const realSmithersBin = "/private/tmp/vibemux-smithers-qa.0rUg2B/tools/node_modules/.bin/smthrs";

  test("trigger ID validation accepts Bazel-style S.Cron labels and rejects unsafe inputs", () => {
    expect(isValidAutomationTriggerId("daily-check")).toBe(true);
    expect(isValidAutomationTriggerId("//:nightly")).toBe(true);
    expect(isValidAutomationTriggerId("//pkg/sub:target_1")).toBe(true);
    expect(isValidAutomationTriggerId("")).toBe(false);
    expect(isValidAutomationTriggerId("-flag")).toBe(false);
    expect(isValidAutomationTriggerId("//../escape:bad")).toBe(false);
    expect(isValidAutomationTriggerId("bad;rm -rf /")).toBe(false);
    expect(computeNextCronRunAt("0 9 * * *", "America/Los_Angeles")).toBeGreaterThan(Date.now());
  });

  test("honest not_installed state when binary missing and explicit projectId guard", async () => {
    const root = createTempDir("vibemux-sm-missing-");
    const repoDir = join(root, "repo");
    mkdirSync(repoDir, { recursive: true });
    const running = await startDaemonServer({
      dataDir: join(root, "data"),
      host: "127.0.0.1",
      port: 0,
      homeDir: join(root, "home"),
      smithersBinary: "",
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
    });
    try {
      await running.daemon.registerProject({ id: "sm-proj", name: "SM Proj", rootPath: repoDir, harness: "shell" });

      const missingProj = await fetch(`${running.url}/api/automations`);
      expect(missingProj.status).toBe(400);
      expect(((await missingProj.json()) as { readonly code: string }).code).toBe("PROJECT_REQUIRED");

      const listRes = await fetch(`${running.url}/api/automations?projectId=sm-proj`);
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as AutomationsResponse;
      expect(listJson.smithers.available).toBe(false);
      expect(listJson.smithers.status).toBe("not_installed");
      expect(listJson.smithers.schedulerRunning).toBe(false);
      expect(listJson.triggers).toEqual([]);
      expect(listJson.flows).toEqual([]);

      const regRes = await fetch(`${running.url}/api/automations/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-proj", id: "t1", flowId: "hello", cron: "0 9 * * *" }),
      });
      expect(regRes.status).toBe(503);
      expect(((await regRes.json()) as { readonly code: string }).code).toBe("SMITHERS_UNAVAILABLE");
    } finally {
      await running.close();
    }
  });

  test("end-to-end Smithers automations lifecycle including Bazel-style S.Cron IDs, idempotent fire, and approval/heartbeat inspection", async () => {
    const root = createTempDir("vibemux-sm-e2e-");
    const repoDir = join(root, "repo");
    mkdirSync(join(repoDir, ".flows"), { recursive: true });

    const useRealSmithers = existsSync(realSmithersBin);
    let smBin = realSmithersBin;

    if (!useRealSmithers) {
      const stubPath = join(root, "stub-smthrs.mjs");
      writeExecutableScript(
        stubPath,
        `#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("1.0.0-stub"); process.exit(0); }
if (args[0] === "triggers" && args[1] === "--help") { console.log("list register fire show enable disable history"); process.exit(0); }
const rootIdx = args.indexOf("--root");
const rootDir = rootIdx >= 0 ? args[rootIdx + 1] : process.cwd();
mkdirSync(join(rootDir, ".flows"), { recursive: true });
const dbPath = join(rootDir, ".flows", "control.db");
const db = new DatabaseSync(dbPath);
db.exec(\`
  CREATE TABLE IF NOT EXISTS flows_triggers (
    trigger_id TEXT PRIMARY KEY, flow_id TEXT NOT NULL, cron TEXT NOT NULL, timezone TEXT,
    overlap TEXT NOT NULL, catch_up TEXT NOT NULL, max_catch_up INTEGER NOT NULL,
    enabled INTEGER NOT NULL, revision INTEGER NOT NULL, pending_at_ms INTEGER, active_run_id TEXT, registered_at_ms INTEGER
  );
  CREATE TABLE IF NOT EXISTS flows_scheduler_heartbeat (host TEXT PRIMARY KEY, ticked_at_ms INTEGER NOT NULL);
\`);
if (args[0] === "flow" && args[1] === "list") {
  console.log(JSON.stringify({ _tag: "flows", items: [{ id: "hello", name: "hello" }] }));
  process.exit(0);
}
if (args[0] === "approvals" && args[1] === "list") { console.log("[]"); process.exit(0); }
if (args[0] === "triggers" && args[1] === "history") { console.log(JSON.stringify({ items: [], more: false })); process.exit(0); }
if (args[0] === "triggers" && args[1] === "list") {
  const rows = db.prepare("SELECT * FROM flows_triggers").all();
  console.log(JSON.stringify(rows.map((r) => ({ id: r.trigger_id, flowId: r.flow_id, cron: r.cron, timezone: r.timezone, overlap: r.overlap, catchUp: r.catch_up, maxCatchUp: r.max_catch_up, enabled: r.enabled === 1, revision: r.revision, registeredAt: r.registered_at_ms }))));
  process.exit(0);
}
if (args[0] === "triggers" && args[1] === "register") {
  const id = args[2];
  const flowId = args[args.indexOf("--flow") + 1];
  const cron = args[args.indexOf("--cron") + 1];
  const timezone = args.includes("--timezone") ? args[args.indexOf("--timezone") + 1] : "UTC";
  const enabled = args.includes("--enabled") ? 1 : 0;
  const now = Date.now();
  db.prepare("INSERT OR REPLACE INTO flows_triggers VALUES (?, ?, ?, ?, 'skip', 'none', 0, ?, 1, NULL, NULL, ?)").run(id, flowId, cron, timezone, enabled, now);
  console.log(JSON.stringify({ id, flowId, cron, timezone, overlap: "skip", catchUp: "none", maxCatchUp: 0, enabled: enabled === 1, revision: 1, registeredAt: now }));
  process.exit(0);
}
if (args[0] === "triggers" && (args[1] === "enable" || args[1] === "disable")) {
  const id = args[2];
  const enabled = args[1] === "enable" ? 1 : 0;
  db.prepare("UPDATE flows_triggers SET enabled = ?, revision = revision + 1 WHERE trigger_id = ?").run(enabled, id);
  const r = db.prepare("SELECT * FROM flows_triggers WHERE trigger_id = ?").get(id);
  if (!r) { console.log(JSON.stringify({ code: "not_found", message: "not found" })); process.exit(1); }
  console.log(JSON.stringify({ id: r.trigger_id, flowId: r.flow_id, cron: r.cron, timezone: r.timezone, overlap: r.overlap, catchUp: r.catch_up, maxCatchUp: r.max_catch_up, enabled: r.enabled === 1, revision: r.revision, registeredAt: r.registered_at_ms }));
  process.exit(0);
}
if (args[0] === "triggers" && args[1] === "fire") {
  const id = args[2];
  const occ = Number(args[args.indexOf("--occurrence") + 1]);
  const r = db.prepare("SELECT * FROM flows_triggers WHERE trigger_id = ?").get(id);
  if (!r || r.enabled !== 1) { console.log(JSON.stringify({ code: "operator_failed", message: "Enable this trigger before queueing a manual occurrence" })); process.exit(1); }
  db.prepare("UPDATE flows_triggers SET pending_at_ms = ? WHERE trigger_id = ?").run(occ, id);
  console.log(JSON.stringify({ triggerId: id, occurrence: occ, queued: true, idempotencyKey: \`\${id}:\${new Date(occ).toISOString()}\` }));
  process.exit(0);
}
if (args[0] === "triggers" && args[1] === "show") {
  const id = args[2];
  const r = db.prepare("SELECT * FROM flows_triggers WHERE trigger_id = ?").get(id);
  console.log(JSON.stringify({ trigger: r ? { id: r.trigger_id, flowId: r.flow_id, cron: r.cron, timezone: r.timezone, overlap: r.overlap, catchUp: r.catch_up, maxCatchUp: r.max_catch_up, enabled: r.enabled === 1, revision: r.revision } : null, activeRun: null, activePlan: null }));
  process.exit(0);
}
process.exit(1);
`,
      );
      smBin = stubPath;
    }

    const bazelRepoDir = join(root, "bazel-isolated");
    mkdirSync(join(bazelRepoDir, ".flows"), { recursive: true });

    const running = await startDaemonServer({
      dataDir: join(root, "data"),
      host: "127.0.0.1",
      port: 0,
      homeDir: join(root, "home"),
      smithersBinary: smBin,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
    });

    try {
      await running.daemon.registerProject({ id: "sm-real", name: "SM Real", rootPath: repoDir, harness: "shell" });
      await running.daemon.registerProject({ id: "sm-bazel", name: "SM Bazel", rootPath: bazelRepoDir, harness: "shell" });

      const regRes = await fetch(`${running.url}/api/automations/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: "sm-real",
          id: "daily-check",
          flowId: "hello",
          cron: "0 9 * * *",
          timezone: "America/Los_Angeles",
        }),
      });
      expect(regRes.status).toBe(201);
      const regJson = (await regRes.json()) as { readonly ok: true; readonly trigger: { readonly enabled: boolean; readonly nextRunAt: number | null } };
      expect(regJson.trigger.enabled).toBe(false);
      expect(regJson.trigger.nextRunAt).toBeNull();

      const resumeRes = await fetch(`${running.url}/api/automations/daily-check/resume`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-real" }),
      });
      expect(resumeRes.status).toBe(200);
      const resumeJson = (await resumeRes.json()) as { readonly trigger: { readonly enabled: boolean; readonly nextRunAt: number | null } };
      expect(resumeJson.trigger.enabled).toBe(true);
      expect(resumeJson.trigger.nextRunAt).toBeGreaterThan(Date.now());

      const occMs = 1770000000000;
      const fire1 = (await (
        await fetch(`${running.url}/api/automations/daily-check/fire`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "sm-real", occurrence: occMs }),
        })
      ).json()) as AutomationFireResponse;
      const fire2 = (await (
        await fetch(`${running.url}/api/automations/daily-check/fire`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "sm-real", occurrence: occMs }),
        })
      ).json()) as AutomationFireResponse;
      expect(fire1.ok).toBe(true);
      expect(fire1.queued).toBe(true);
      expect(fire1.schedulerRunning).toBe(false);
      expect(fire2.idempotencyKey).toBe(fire1.idempotencyKey);

      const listAfterFire = (await (await fetch(`${running.url}/api/automations?projectId=sm-real`)).json()) as AutomationsResponse;
      expect(listAfterFire.smithers.available).toBe(true);
      expect(listAfterFire.smithers.schedulerRunning).toBe(false);
      const daily = listAfterFire.triggers.find((t) => t.id === "daily-check");
      expect(daily?.pendingOccurrenceAt).toBe(occMs);

      const pauseRes = await fetch(`${running.url}/api/automations/daily-check/pause`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-real" }),
      });
      expect(pauseRes.status).toBe(200);
      expect(((await pauseRes.json()) as { readonly trigger: { readonly enabled: boolean } }).trigger.enabled).toBe(false);

      const bazelList0Res = await fetch(`${running.url}/api/automations?projectId=sm-bazel`);
      const bazelList0 = (await bazelList0Res.json()) as AutomationsResponse;
      expect(bazelList0Res.status, JSON.stringify(bazelList0)).toBe(200);
      expect(bazelList0.triggers).toEqual([]);

      const regNightly = await fetch(`${running.url}/api/automations/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: "sm-bazel",
          id: "//:nightly",
          flowId: "system/target-run",
          cron: "0 3 * * *",
          timezone: "UTC",
        }),
      });
      expect(regNightly.status).toBe(201);

      const regPkg = await fetch(`${running.url}/api/automations/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: "sm-bazel",
          id: "//pkg/sub:target",
          flowId: "hello",
          cron: "15 4 * * *",
          timezone: "UTC",
        }),
      });
      expect(regPkg.status).toBe(201);

      const encodedNightly = encodeURIComponent("//:nightly");
      expect(encodedNightly).toBe("%2F%2F%3Anightly");

      const nightlyResume = await fetch(`${running.url}/api/automations/${encodedNightly}/resume`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//:nightly" }),
      });
      expect(nightlyResume.status).toBe(200);

      const nightlyFire1 = (await (
        await fetch(`${running.url}/api/automations/${encodedNightly}/fire`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//:nightly", occurrence: occMs }),
        })
      ).json()) as AutomationFireResponse;
      const nightlyFire2 = (await (
        await fetch(`${running.url}/api/automations/${encodedNightly}/fire`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//:nightly", occurrence: occMs }),
        })
      ).json()) as AutomationFireResponse;
      expect(nightlyFire1.ok).toBe(true);
      expect(nightlyFire1.triggerId).toBe("//:nightly");
      expect(nightlyFire2.idempotencyKey).toBe(nightlyFire1.idempotencyKey);

      const nightlyPause = await fetch(`${running.url}/api/automations/${encodedNightly}/pause`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//:nightly" }),
      });
      expect(nightlyPause.status).toBe(200);

      const pkgResume = await fetch(`${running.url}/api/automations/resume`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//pkg/sub:target" }),
      });
      expect(pkgResume.status).toBe(200);

      const pkgFire = (await (
        await fetch(`${running.url}/api/automations/fire`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//pkg/sub:target", occurrence: occMs }),
        })
      ).json()) as AutomationFireResponse;
      expect(pkgFire.ok).toBe(true);
      expect(pkgFire.triggerId).toBe("//pkg/sub:target");

      const bazelListAfter = (await (await fetch(`${running.url}/api/automations?projectId=sm-bazel`)).json()) as AutomationsResponse;
      expect(bazelListAfter.triggers.find((t) => t.id === "//:nightly")?.pendingOccurrenceAt).toBe(occMs);
      expect(bazelListAfter.triggers.find((t) => t.id === "//pkg/sub:target")?.pendingOccurrenceAt).toBe(occMs);

      const pkgPause = await fetch(`${running.url}/api/automations/pause`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId: "sm-bazel", triggerId: "//pkg/sub:target" }),
      });
      expect(pkgPause.status).toBe(200);
    } finally {
      await running.close();
    }
  }, 60_000);

  test("parses activePlan approval/budget metadata and live scheduler heartbeat from read-only control.db", async () => {
    const root = createTempDir("vibemux-sm-approval-");
    const repoDir = join(root, "repo");
    mkdirSync(join(repoDir, ".flows"), { recursive: true });
    const db = new DatabaseSync(join(repoDir, ".flows", "control.db"));
    db.exec(`
      CREATE TABLE flows_scheduler_heartbeat (host TEXT PRIMARY KEY, ticked_at_ms INTEGER NOT NULL);
      CREATE TABLE flows_triggers (trigger_id TEXT PRIMARY KEY, pending_at_ms INTEGER, active_run_id TEXT);
    `);
    const now = Date.now();
    db.prepare("INSERT INTO flows_scheduler_heartbeat (host, ticked_at_ms) VALUES (?, ?)").run("local", now);
    db.prepare("INSERT INTO flows_triggers (trigger_id, pending_at_ms, active_run_id) VALUES (?, ?, ?)").run(
      "//:deploy-gate",
      null,
      "run-approval-7",
    );
    db.close();

    const stubBin = join(root, "approval-smthrs.mjs");
    writeExecutableScript(
      stubBin,
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("1.0.0-rc.23"); process.exit(0); }
if (args[0] === "triggers" && args[1] === "--help") { console.log("list register fire show enable disable history"); process.exit(0); }
const { openSync, closeSync, unlinkSync } = await import("node:fs");
const { join } = await import("node:path");
const { setTimeout: delay } = await import("node:timers/promises");
const lock = join(args[args.indexOf("--root") + 1], ".flows", "migration.lock");
try { closeSync(openSync(lock, "wx")); }
catch { console.log(JSON.stringify({code:"operator_failed", message:"could not run trigger migrations"})); process.exit(1); }
process.on("exit", () => unlinkSync(lock));
await delay(45);
if (args[0] === "flow" && args[1] === "list") { console.log(JSON.stringify({ _tag: "flows", items: [{ id: "deploy", name: "Deploy Flow" }] })); process.exit(0); }
if (args[0] === "approvals" && args[1] === "list") { console.log(JSON.stringify([{ triggerId: "//:deploy-gate", runId: "run-approval-7", status: "waiting-approval", summary: "Approve production deploy" }])); process.exit(0); }
if (args[0] === "triggers" && args[1] === "history") { console.log(JSON.stringify({ items: [{ triggerId: "//:deploy-gate", occurrence: 1770000000000, outcome: "waiting-approval", runId: "run-approval-7" }], more: false })); process.exit(0); }
if (args[0] === "triggers" && args[1] === "list") {
  console.log(JSON.stringify([{ id: "//:deploy-gate", flowId: "deploy", cron: "0 2 * * *", timezone: "UTC", overlap: "skip", catchUp: "none", maxCatchUp: 0, enabled: true, revision: 4 }]));
  process.exit(0);
}
if (args[0] === "triggers" && args[1] === "show") {
  console.log(JSON.stringify({
    trigger: { id: "//:deploy-gate", flowId: "deploy", cron: "0 2 * * *", timezone: "UTC", overlap: "skip", catchUp: "none", maxCatchUp: 0, enabled: true, revision: 4 },
    activeRun: { runId: "run-approval-7", status: "waiting-approval" },
    activePlan: { status: "waiting-approval", summary: "Approve production deploy", budget: { maxCostUsd: 2.5 } },
  }));
  process.exit(0);
}
process.exit(1);
`,
    );

    const running = await startDaemonServer({
      dataDir: join(root, "data"),
      host: "127.0.0.1",
      port: 0,
      homeDir: join(root, "home"),
      smithersBinary: stubBin,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
    });
    try {
      await running.daemon.registerProject({ id: "sm-app", name: "SM App", rootPath: repoDir, harness: "shell" });
      const replies = await Promise.all([1, 2].map(() => fetch(`${running.url}/api/automations?projectId=sm-app`)));
      expect(replies.map(reply => reply.status)).toEqual([200, 200]);
      const [res, other] = await Promise.all(replies.map(reply => reply.json() as Promise<AutomationsResponse>));
      if (!res || !other) throw new Error("Missing a project overview");
      expect(other.triggers).toEqual(res.triggers);
      expect(res.smithers.available).toBe(true);
      expect(res.smithers.schedulerRunning).toBe(true);
      expect(res.smithers.schedulerLastTickAt).toBe(now);
      expect(res.pendingApprovalsCount).toBe(1);
      expect(res.flows).toEqual([{ id: "deploy", name: "Deploy Flow" }]);
      const gate = res.triggers[0];
      expect(gate?.id).toBe("//:deploy-gate");
      expect(gate?.approvalStatus).toBe("waiting-approval");
      expect(gate?.approvalSummary).toContain("Approve production deploy");
      expect(gate?.approvalSummary).toContain("$2.50");
      expect(gate?.lastFire?.outcome).toBe("waiting-approval");
    } finally {
      await running.close();
    }
  });
});

describe('Fusions (spec/core/bridge.md, "Opt-in project-scoped Review with Claude + Codex via Smithers Fusions under a disposable read-only diff context")', () => {
  test("a previewed review runs once, survives lost responses, and stays inside its project", async () => {
    const root = createTempDir("vibemux-fusion-api-");
    const repo = join(root, "repo");
    initGitRepo(repo);
    const cli = join(root, "stub-fusions.cjs");
    writeExecutableScript(cli, `#!/usr/bin/env node
const { setTimeout: delay } = require("node:timers/promises");
const args = process.argv.slice(2);
if (args.includes("--version")) process.stdout.write("1.0.0");
else if (args.includes("--help")) process.stdout.write("fuse --panel --judge --synthesizer --format --json --preset --db --state-dir");
else if (args.includes("fuse")) {
  delay(args.join(" ").includes("long-running-review") ? 60000 : 180).then(() => {
    process.stdout.write(JSON.stringify({
      answer: "Keep the added coverage.",
      panel: [{runId:process.env.VIBEMUX_FUSION_RUN_ID, nodeId:"panelist-claude-code", state:"finished", answer:"Review A"}, {runId:process.env.VIBEMUX_FUSION_RUN_ID, nodeId:"panelist-codex", state:"finished", answer:"Review B"}],
      judgment: {consensus:["Ship the fix"], contradictions:[], uniqueInsights:[], blindSpots:[], recommendation:"Keep the coverage", confidence:"high"}
    }));
  });
} else process.exitCode = 2;
`);
    const options = {
      dataDir: join(root, "data"), homeDir: join(root, "home"), port: 0, host: "127.0.0.1",
      harnessesOverride: [{ id: "shell" as const, available: true, path: "/bin/sh" }],
      coordinatorUsePty: false, fusionsBinary: cli, claudeBinary: cli, codexBinary: cli,
      fusionProviderAuthOverride: [
        { provider: "claude-code" as const, displayName: "Claude Code", installed: true, authenticated: true },
        { provider: "codex" as const, displayName: "Codex", installed: true, authenticated: true },
      ],
    };
    let server = await startDaemonServer(options);
    const projectId = "review-project";
    const scope = "working_tree";
    const base = () => `${server.url}/api/automations/fusions`;
    const overview = async (): Promise<FusionProjectOverviewResponse> =>
      (await fetch(`${base()}?projectId=${projectId}&scope=${scope}`)).json() as Promise<FusionProjectOverviewResponse>;
    const post = (body: Record<string, unknown>) => fetch(base(), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const detail = async (id: string): Promise<FusionReviewDetailResponse> =>
      (await fetch(`${base()}/${id}?projectId=${projectId}`)).json() as Promise<FusionReviewDetailResponse>;
    try {
      await server.daemon.registerProject({ id: projectId, name: "Review Project", rootPath: repo, harness: "shell" });
      await server.daemon.registerProject({ id: "other-project", name: "Other", rootPath: root, harness: "shell" });
      expect((await fetch(base())).status).toBe(400);
      expect((await fetch(`${base()}?projectId=absent`)).status).toBe(404);
      expect((await overview()).diffPreview.hasDiff).toBe(false);
      writeFileSync(join(repo, "README.md"), "original change\n");
      const oldHash = (await overview()).diffPreview.diffHash;
      writeFileSync(join(repo, "README.md"), "revised change\n");
      expect((await post({ projectId, scope, idempotencyKey: "stale", diffHash: oldHash })).status).toBe(409);
      const preview = await overview();
      expect(preview).toMatchObject({ runs: [], fusion: { available: true }, diffPreview: { hasDiff: true } });
      const input = { projectId, scope, diffHash: preview.diffPreview.diffHash };
      expect((await post({ projectId, scope, idempotencyKey: "missing-hash" })).status).toBe(400);
      expect((await post({ ...input, scope: "bogus", idempotencyKey: "invalid-scope" })).status).toBe(400);
      const keys = ["first", "first", "second"];
      const attempts = await Promise.all(keys.map(idempotencyKey => post({ ...input, idempotencyKey })));
      expect(attempts.map(r => r.status).sort()).toEqual([200, 200, 202]);
      const receipts = await Promise.all(attempts.map(r => r.json() as Promise<FusionReviewStartResponse>));
      const id = receipts[0]?.run.id;
      if (!id) throw new Error("The review did not start");
      expect(receipts.map(r => r.run.id)).toEqual([id, id, id]);
      expect((await fetch(`${base()}/${id}?projectId=other-project`)).status).toBe(404);
      expect((await fetch(`${base()}/${id}`)).status).toBe(400);
      await waitForCondition(async () => (await detail(id)).run.status !== "running", 10000);
      const completed = (await detail(id)).run;
      expect(completed, completed.error ?? undefined).toMatchObject({ status: "completed", judge: { succeeded: true } });
      writeFileSync(join(repo, "README.md"), "long-running-review\n");
      expect((await post({ ...input, idempotencyKey: "second" })).status).toBe(200);
      const next = { ...input, diffHash: (await overview()).diffPreview.diffHash };
      expect((await post({ ...next, idempotencyKey: "first" })).status).toBe(409);
      const active = await post({ ...next, idempotencyKey: "interrupt" });
      expect(active.status).toBe(202);
      const interruptedId = ((await active.json()) as FusionReviewStartResponse).run.id;
      await server.close();
      server = await startDaemonServer(options);
      expect((await detail(interruptedId)).run).toMatchObject({ status: "failed", judge: { status: "failed" } });
      expect((await post({ ...next, idempotencyKey: "interrupt" })).status).toBe(200);
      expect((await overview()).runs.map(run => run.id).sort()).toEqual([id, interruptedId].sort());
      const priorRun = (await detail(id)).run;
      const lostRun = {
        ...priorRun, id: "fusion-crashed", idempotencyKey: "crashed", status: "running" as const,
        completedAt: null, judge: { ...priorRun.judge, status: "running" as const },
      };
      await server.close();
      const disk = new DatabaseSync(join(options.dataDir, "vibemux.db"));
      try {
        disk.prepare(`INSERT INTO fusion_reviews (id, project_id, idempotency_key, scope, diff_hash, status,
          payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          lostRun.id, projectId, lostRun.idempotencyKey, scope, lostRun.diffHash, lostRun.status,
          JSON.stringify(lostRun), lostRun.createdAt, lostRun.updatedAt,
        );
      } finally {
        disk.close();
      }
      server = await startDaemonServer(options);
      expect((await detail(lostRun.id)).run).toMatchObject({ status: "failed", judge: { status: "failed" } });
      expect((await post({ ...input, idempotencyKey: lostRun.idempotencyKey })).status).toBe(200);
      for (let i = 0; i < 20; i++) {
        server.daemon.store.upsertFusionReview({
          ...priorRun, id: `archived-${i}`, idempotencyKey: `archived-key-${i}`, createdAt: Date.now() + i,
        });
      }
      writeFileSync(join(repo, "README.md"), "final change after history grew\n");
      const recentInput = { ...input, diffHash: (await overview()).diffPreview.diffHash, idempotencyKey: "latest" };
      const latest = await post(recentInput);
      expect(latest.status).toBe(202);
      const latestId = ((await latest.json()) as FusionReviewStartResponse).run.id;
      await waitForCondition(async () => (await detail(latestId)).run.status !== "running", 10000);
      expect((await overview()).runs).toHaveLength(20);
      expect((await fetch(`${base()}/${id}?projectId=${projectId}`)).status).toBe(404);
      expect((await post({ ...input, idempotencyKey: "second" })).status).toBe(410);
    } finally {
      await server.close();
    }
  }, 30000);
});

describe('OpenCode host harness (spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival")', () => {
  test("an OpenCode child inherits its project model connection and reopens the same CLI session after restart", async () => {
    const root = createTempDir("vibemux-opencode-session-");
    const repo = join(root, "repo");
    mkdirSync(repo);
    const binary = join(root, "fixture-opencode.cjs");
    writeExecutableScript(binary, `#!/usr/bin/env node
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT);
const args = process.argv.slice(2);
if (!args.includes("--standalone") || !args.includes("--session")) process.exit(64);
const model = config.providers[config.model.split("/")[0]].models.selected.modelID;
const report = () => process.stdout.write("CLI_READY " + args[args.indexOf("--session") + 1] + " MODEL " + model + "\\n");
report();
process.stdin.on("data", report);
`);
    const options = {
      port: 0, host: "127.0.0.1", dataDir: join(root, "daemon"), homeDir: join(root, "home"),
      openCodeBinary: binary, coordinatorUsePty: false,
      harnessesOverride: [{ id: "opencode" as const, available: true, path: binary }],
    };
    let service = await startDaemonServer(options);
    const post = (path: string, body: Record<string, unknown>) => fetch(service.url + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    try {
      const registered = await post("/api/model-connections", { name: "Workstation", baseUrl: "http://127.0.0.1:1234/v1", modelId: "my-local-model" });
      expect(registered.status).toBe(201);
      const { connection } = await registered.json() as { connection: { id: string } };
      const modelConnectionId = connection.id;
      const project = await post("/api/projects", { id: "local", name: "Local", rootPath: repo, harness: "opencode", modelConnectionId });
      expect(project.status).toBe(201);
      expect(await project.json()).toMatchObject({ rootSession: { harness: "opencode", modelConnectionId } });
      const child = { projectId: "local", harness: "opencode", id: "child", usePty: false };
      expect((await post("/api/sessions", { ...child, harness: "shell", modelConnectionId })).status).toBe(400);
      expect((await post("/api/sessions", { ...child, modelConnectionId: 7 })).status).toBe(400);
      expect((await post("/api/sessions", { ...child, args: ["--server", "http://localhost:9911"] })).status).toBe(400);
      const started = await post("/api/sessions", child);
      expect(started.status).toBe(201);
      expect(await started.json()).toMatchObject({ session: { id: "child", harness: "opencode", modelConnectionId } });
      async function getIdentity() {
        const { text } = await (await fetch(service.url + "/api/sessions/child/capture")).json() as { text: string };
        return Array.from(text.matchAll(/CLI_READY (ses_[a-f0-9]+) MODEL my-local-model/g)).at(-1)?.[1];
      }
      await waitForCondition(async () => Boolean(await getIdentity()));
      const original = await getIdentity();
      await service.close();
      service = await startDaemonServer(options);
      const sent = await post("/api/sessions/child/send", { text: "resume fixture", mode: "immediate" });
      expect(sent.status).toBe(200);
      await waitForCondition(async () => {
        const { text } = await (await fetch(service.url + "/api/sessions/child/capture")).json() as { text: string };
        return text.split("CLI_READY").length >= 3;
      });
      expect(await getIdentity()).toBe(original);
    } finally {
      await service.close();
    }
  });
});
