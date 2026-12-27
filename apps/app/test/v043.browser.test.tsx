// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { ManagedRuntime } from "effect";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { machine, type Machine } from "../gen/app.effect.vibe";
import { App } from "../src/App.tsx";
import {
  type ConnectedSnapshot,
  type ControlPlaneTransport,
  type KeepAwakeStatus,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  type RemoteReadinessStatus,
  type SessionResumeStatusResponse,
  type UndoCloseEntry,
  computeLivePromptCache,
  parseSnapshot,
  resolveSafeHttpHref,
  validateNodeScreenUrl,
} from "../src/types.ts";

const opened: {
  container: HTMLDivElement;
  root: Root;
  runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
}[] = [];

async function closeOpened() {
  for (const { container, root, runtime } of opened.splice(0)) {
    root.unmount();
    container.remove();
    await runtime.dispose();
  }
}

async function openWith(transport: ControlPlaneTransport) {
  await closeOpened();
  const runtime = ManagedRuntime.make(machine());
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  opened.push({ container, root, runtime });
  root.render(<App runtime={runtime} transport={transport} />);
  await Promise.resolve();
}

afterEach(async () => {
  await closeOpened();
});

function makeV043Snapshot(options?: {
  readonly keepAwake?: KeepAwakeStatus;
  readonly undoCloseBuffer?: readonly UndoCloseEntry[];
  readonly mcpUpstreams?: readonly McpUpstreamPublicRecord[];
  readonly alwaysResume?: boolean;
}): ConnectedSnapshot {
  const now = Date.now();
  return {
    connected: true,
    version: "0.4.3",
    daemon: {
      pid: 4390,
      port: 4390,
      uptimeMs: 60_000,
      dataDir: "/Users/dev/.vibemux",
      harnesses: [
        { id: "claude", available: true, path: "/opt/homebrew/bin/claude" },
        { id: "codex", available: true, path: "/opt/homebrew/bin/codex" },
      ],
    },
    projects: [
      {
        id: "vibemux",
        name: "vibemux",
        rootPath: "/Users/dev/repos/vibemux",
        rootSessionId: "vibemux",
        createdAt: now - 100_000,
        activeSessions: 2,
      },
    ],
    sessions: [
      {
        id: "vibemux",
        projectId: "vibemux",
        parentId: null,
        rootId: "vibemux",
        harness: "claude",
        permissionMode: "supervised",
        accountId: "acc-1",
        worktreePath: "/Users/dev/repos/vibemux",
        branch: "main",
        status: "working",
        oscState: "working",
        oscMessage: "",
        pid: 5101,
        alive: true,
        archived: false,
        createdAt: now - 90_000,
        updatedAt: now - 1_000,
        lineCount: 24,
        recentOutput: "ready\n",
        runnerMode: "structured",
        interactionMode: "build",
        promptCache: {
          state: "cooling",
          ttlMs: 300_000,
          remainingMs: 75_000,
          remainingSec: 75,
          expiresAt: now + 75_000,
          lastActivityAt: now - 225_000,
          coolingThresholdMs: 120_000,
          estimatedContextTokens: 42_000,
          coldRebuildWarning: "Cache expires in <2m — send now to stay warm",
          estimatedColdCostUsd: 0.16,
        },
        devServers: [
          {
            port: 5173,
            url: "http://127.0.0.1:5173",
            tailscaleUrl: "http://mac-studio.ts.net:5173",
            proxyPath: "/api/preview/proxy/5173/",
            command: "vite --port 5173",
            pid: 9001,
          },
        ],
        alwaysResume: options?.alwaysResume ?? false,
        alwaysResumeState: {
          enabled: options?.alwaysResume ?? false,
          status: options?.alwaysResume ? "watching" : "idle",
          reason: null,
          nextAttemptAt: null,
          attempts: 0,
          maxAttempts: 5,
          lastTriggerAt: null,
          lastResumedAt: null,
        },
        blockedChildCount: 1,
        childAlerts: [
          {
            childSessionId: "vibemux-child-1",
            state: "blocked",
            kind: "permission",
            title: "Approve pnpm test",
            message: "Waiting for permission to execute test suite",
            approvalId: "appr-9",
          },
        ],
      },
      {
        id: "vibemux-child-1",
        projectId: "vibemux",
        parentId: "vibemux",
        rootId: "vibemux",
        harness: "codex",
        permissionMode: "supervised",
        accountId: "acc-1",
        worktreePath: "/Users/dev/repos/vibemux/.worktrees/child-1",
        branch: "feat/child-1",
        status: "blocked",
        oscState: "blocked",
        oscMessage: "Waiting for approval",
        pid: 5102,
        alive: true,
        archived: false,
        createdAt: now - 50_000,
        updatedAt: now - 2_000,
        lineCount: 12,
        recentOutput: "approval requested\n",
        promptCache: {
          state: "cold",
          ttlMs: 300_000,
          remainingMs: 0,
          remainingSec: 0,
          expiresAt: now - 10_000,
          lastActivityAt: now - 310_000,
          coolingThresholdMs: 120_000,
          estimatedContextTokens: 18_000,
          coldRebuildWarning: "Prompt cache is cold",
          estimatedColdCostUsd: 0.07,
        },
      },
    ],
    accounts: [],
    quotaPolicy: {
      allowCrossProviderFailover: false,
      activeAccountId: "acc-1",
      blockedReason: "",
    },
    worktrees: [],
    disk: { budgetMb: 10_000, freeDiskMb: 8_000, minFreeDiskMb: 1_000, totalUsedMb: 500 },
    nodes: [],
    tasks: [],
    mcpAttachments: [],
    audit: [],
    keepAwake: options?.keepAwake ?? {
      enabled: true,
      supported: true,
      active: true,
      pid: 7777,
      reason: "1 working session",
      workingSessions: 1,
      activeWaits: 0,
      since: now - 30_000,
    },
    undoCloseBuffer: options?.undoCloseBuffer ?? [],
    mcpUpstreams: options?.mcpUpstreams ?? [
      {
        name: "linear",
        targetUrl: "https://mcp.linear.app/mcp",
        authType: "bearer",
        headerName: "Authorization",
        hasSecret: true,
        secretRedacted: "lin_***99",
        proxyPath: "/mcp/up/linear",
        proxyUrl: "http://127.0.0.1:4390/mcp/up/linear",
        enabled: true,
        customHeaderNames: ["X-Workspace"],
        createdAt: now - 60_000,
        updatedAt: now - 10_000,
        lastProxiedAt: now - 5_000,
        requestCount: 14,
      },
    ],
  };
}

it("surfaces prompt cache frost badges, dev server port chips, always-resume, keep-awake, undo-close, child alerts, and OSC 7577 resume", async () => {
  await page.viewport(1280, 820);

  let alwaysResumeEnabled = false;
  let keepAwake: KeepAwakeStatus = {
    enabled: true,
    supported: true,
    active: true,
    pid: 7777,
    reason: "1 working session",
    workingSessions: 1,
    activeWaits: 0,
    since: Date.now() - 15_000,
  };
  let undoBuffer: UndoCloseEntry[] = [];
  let childClosed = false;
  let resumeStatus: SessionResumeStatusResponse | null = {
    ok: true,
    sessionId: "vibemux",
    record: {
      pid: 5101,
      time: Math.floor(Date.now() / 1000),
      argv: ["claude", "--resume", "thread-42"],
      cwd: "/Users/dev/repos/vibemux",
      receivedAt: Date.now() - 5_000,
      safeDisplayCommand: "claude --resume thread-42",
    },
    trustEvaluation: {
      trusted: true,
      filteredArgv: ["claude", "--resume", "thread-42"],
      cwd: "/Users/dev/repos/vibemux",
      reason: "Matched default trusted CLI rule",
      ruleName: "claude",
    },
    tokenActive: true,
    tokenRedacted: "tok_***42",
  };

  const alwaysResumeCalls: { sessionId: string; enabled: boolean }[] = [];
  const keepAwakeCalls: boolean[] = [];
  const undoRestoreCalls: string[] = [];
  const resumeExecCalls: string[] = [];
  const peekCalls: string[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => {
      const snap = makeV043Snapshot({
        keepAwake,
        undoCloseBuffer: undoBuffer,
        alwaysResume: alwaysResumeEnabled,
      });
      return Promise.resolve({
        ...snap,
        sessions: childClosed
          ? snap.sessions.filter((s) => s.id !== "vibemux-child-1")
          : snap.sessions,
      });
    },
    postAction: () => Promise.resolve({ ok: true, status: 200 }),
    searchArchive: () => Promise.resolve([]),
    toggleAlwaysResume: (sessionId, enabled) => {
      alwaysResumeCalls.push({ sessionId, enabled });
      alwaysResumeEnabled = enabled;
      return Promise.resolve({ ok: true, status: 200 });
    },
    toggleKeepAwake: (enabled) => {
      keepAwakeCalls.push(enabled);
      keepAwake = { ...keepAwake, enabled, active: enabled };
      return Promise.resolve({ ok: true, keepAwake });
    },
    softCloseSession: (sessionId) => {
      childClosed = true;
      const entry: UndoCloseEntry = {
        sessionId,
        projectId: "vibemux",
        harness: "codex",
        branch: "feat/child-1",
        closedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        graceSec: 60,
        ptyAlive: true,
      };
      undoBuffer = [entry];
      return Promise.resolve({ ok: true, sessionId, pendingClose: true, undoClose: entry });
    },
    undoCloseSession: (sessionId) => {
      undoRestoreCalls.push(sessionId);
      childClosed = false;
      undoBuffer = [];
      return Promise.resolve({ ok: true, status: 200 });
    },
    fetchSessionResume: (sessionId) =>
      Promise.resolve(sessionId === "vibemux" ? resumeStatus : null),
    executeSessionResume: (sessionId) => {
      resumeExecCalls.push(sessionId);
      return Promise.resolve({
        ok: true,
        sessionId,
        resumed: true,
        command: "claude",
        safeDisplayCommand: "claude --resume thread-42",
        pid: 6200,
      });
    },
    clearSessionResume: () => {
      resumeStatus = null;
      return Promise.resolve({ ok: true, status: 200 });
    },
    peekSession: (sessionId) => {
      peekCalls.push(sessionId);
      return Promise.resolve({
        ok: true,
        sessionId,
        status: {
          sessionId,
          projectId: "vibemux",
          state: "blocked",
          kind: "permission",
          app: "codex",
          title: "Approve pnpm test",
          msg: "Waiting for permission",
          turn: 2,
          reported: true,
          source: "osc7501",
          updatedAt: Date.now(),
          records: {},
        },
        output: "Approve pnpm test? [y/n]",
        pendingApprovals: [],
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);

  const cacheBadge = page.getByTestId("prompt-cache-badge");
  await expect.element(cacheBadge).toBeVisible();
  await expect.element(cacheBadge).toHaveAttribute("data-cache-state", "cooling");
  await expect.element(cacheBadge.getByText("~$0.16")).toBeVisible();

  const devChips = page.getByTestId("dev-server-chips");
  await expect.element(devChips).toBeVisible();
  await expect.element(devChips.getByRole("button", { name: "Preview dev server port 5173" })).toBeVisible();
  await expect.element(devChips.getByRole("link", { name: "Open Tailscale port 5173" })).toHaveAttribute(
    "href",
    "http://mac-studio.ts.net:5173/",
  );

  await expect.element(page.getByTestId("child-alerts-badge")).toBeVisible();
  const childStrip = page.getByTestId("child-alerts-strip");
  await expect.element(childStrip).toBeVisible();
  await userEvent.click(childStrip.getByRole("button", { name: "Inspect blocked child vibemux-child-1" }));
  await expect.poll(() => peekCalls.length).toBe(1);
  expect(peekCalls[0]).toBe("vibemux-child-1");
  await userEvent.click(page.getByTestId("agent-peek-drawer").getByRole("button", { name: "Close" }));

  const resumeBanner = page.getByTestId("session-resume-banner");
  await expect.element(resumeBanner).toBeVisible();
  await expect.element(resumeBanner.getByText("claude --resume thread-42")).toBeVisible();
  await userEvent.click(resumeBanner.getByRole("button", { name: "Execute OSC 7577 resume for vibemux" }));
  await expect.poll(() => resumeExecCalls.length).toBe(1);
  await userEvent.click(resumeBanner.getByRole("button", { name: "Clear OSC 7577 resume for vibemux" }));
  await expect.element(resumeBanner).not.toBeInTheDocument();

  const alwaysResumeBtn = page.getByTestId("always-resume-toggle");
  await expect.element(alwaysResumeBtn).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(alwaysResumeBtn);
  await expect.poll(() => alwaysResumeCalls.length).toBe(1);
  expect(alwaysResumeCalls[0]).toEqual({ sessionId: "vibemux", enabled: true });
  await expect.element(alwaysResumeBtn).toHaveAttribute("aria-pressed", "true");

  const keepAwakeBtn = page.getByTestId("keep-awake-toggle");
  await expect.element(keepAwakeBtn).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(keepAwakeBtn);
  await expect.poll(() => keepAwakeCalls.length).toBe(1);
  expect(keepAwakeCalls[0]).toBe(false);
  await expect.element(keepAwakeBtn).toHaveAttribute("aria-pressed", "false");

  await userEvent.click(page.getByRole("button", { name: /codex · feat\/child-1/ }));
  await userEvent.click(page.getByRole("button", { name: "Close session" }));
  const undoBanner = page.getByTestId("undo-close-banner");
  await expect.element(undoBanner).toBeVisible();
  await expect.element(undoBanner.getByText("vibemux-child-1")).toBeVisible();
  await userEvent.click(undoBanner.getByRole("button", { name: "Restore closed session vibemux-child-1" }));
  await expect.poll(() => undoRestoreCalls.length).toBe(1);
  expect(undoRestoreCalls[0]).toBe("vibemux-child-1");
  await expect.element(undoBanner).not.toBeInTheDocument();
});

it("surfaces centralized MCP upstreams (redacted metadata only) and Rex sessions bridge in PanelMesh", async () => {
  await page.viewport(1280, 820);

  let upstreams: McpUpstreamPublicRecord[] = makeV043Snapshot().mcpUpstreams
    ? [...(makeV043Snapshot().mcpUpstreams ?? [])]
    : [];
  const registeredInputs: McpUpstreamRegisterInput[] = [];
  const removedNames: string[] = [];
  const rexSent: { blockId: string; text: string }[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeV043Snapshot({ mcpUpstreams: upstreams })),
    postAction: () => Promise.resolve({ ok: true, status: 200 }),
    searchArchive: () => Promise.resolve([]),
    fetchMcpUpstreams: () => Promise.resolve(upstreams),
    registerMcpUpstream: (input) => {
      registeredInputs.push(input);
      const created: McpUpstreamPublicRecord = {
        name: input.name,
        targetUrl: input.targetUrl,
        authType: input.authType,
        headerName: input.headerName ?? "Authorization",
        hasSecret: Boolean(input.token),
        secretRedacted: input.token ? "sec_***ed" : null,
        proxyPath: `/mcp/up/${input.name}`,
        proxyUrl: `http://127.0.0.1:4390/mcp/up/${input.name}`,
        enabled: true,
        customHeaderNames: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastProxiedAt: null,
        requestCount: 0,
      };
      upstreams = [...upstreams, created];
      return Promise.resolve({ ok: true, upstream: created });
    },
    removeMcpUpstream: (name) => {
      removedNames.push(name);
      upstreams = upstreams.filter((u) => u.name !== name);
      return Promise.resolve({ ok: true, status: 200 });
    },
    fetchRexStatus: () =>
      Promise.resolve({
        ok: true,
        available: true,
        running: true,
        binaryPath: "/usr/local/bin/rex",
        version: "0.9.1",
        sessionCount: 1,
      }),
    fetchRexSessions: () =>
      Promise.resolve({
        ok: true,
        available: true,
        running: true,
        binaryPath: "/usr/local/bin/rex",
        sessions: [
          {
            id: "rex-main",
            label: "dev-shell",
            cwd: "/Users/dev/repos/vibemux",
            status: "active",
            blockCount: 1,
            blocks: [{ id: "blk-1", kind: "terminal", title: "pnpm dev", status: "running" }],
          },
        ],
      }),
    captureRexBlock: (blockId) =>
      Promise.resolve({
        ok: true,
        available: true,
        running: true,
        blockId,
        text: "VITE v6 ready on :5173",
      }),
    sendToRexBlock: (blockId, text) => {
      rexSent.push({ blockId, text });
      return Promise.resolve({ ok: true, status: 200 });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));

  const mcpSection = page.getByTestId("mcp-upstreams-section");
  await expect.element(mcpSection).toBeVisible();
  await expect.element(mcpSection.getByText("linear", { exact: true })).toBeVisible();
  await expect.element(mcpSection.getByText("lin_***99")).toBeVisible();
  await expect.element(mcpSection.getByText(/\/mcp\/up\/linear/)).toBeVisible();

  await userEvent.click(mcpSection.getByRole("button", { name: "Add MCP upstream" }));
  await userEvent.fill(page.getByLabelText("Upstream name"), "github");
  await userEvent.fill(page.getByLabelText("Target HTTP URL"), "https://api.githubcopilot.com/mcp");
  await userEvent.fill(page.getByLabelText("Write-only credential (never displayed)"), "ghp_SUPER_RAW_SECRET_TOKEN_999");
  await userEvent.click(page.getByRole("button", { name: "Register Upstream" }));

  await expect.poll(() => registeredInputs.length).toBe(1);
  await expect.element(mcpSection.getByText("github", { exact: true })).toBeVisible();
  await expect.element(mcpSection.getByText("sec_***ed")).toBeVisible();
  expect(document.body.textContent).not.toContain("ghp_SUPER_RAW_SECRET_TOKEN_999");

  await userEvent.click(mcpSection.getByRole("button", { name: "Remove MCP upstream linear" }));
  await expect.poll(() => removedNames.length).toBe(1);
  expect(removedNames[0]).toBe("linear");

  const rexSection = page.getByTestId("rex-sessions-section");
  await expect.element(rexSection).toBeVisible();
  await expect.element(rexSection.getByText("dev-shell")).toBeVisible();
  await userEvent.click(rexSection.getByRole("button", { name: "Capture Rex block blk-1" }));
  await expect.element(page.getByTestId("rex-capture-blk-1").getByText("VITE v6 ready on :5173")).toBeVisible();

  await userEvent.fill(rexSection.getByLabelText("Send command to Rex block blk-1"), "pnpm test");
  await userEvent.click(rexSection.getByRole("button", { name: "Submit command to Rex block blk-1" }));
  await expect.poll(() => rexSent.length).toBe(1);
  expect(rexSent[0]).toEqual({ blockId: "blk-1", text: "pnpm test" });
});

it("parses v0.4.3 snapshot fields safely and rejects unsafe URL schemes", () => {
  expect(resolveSafeHttpHref("javascript:alert(1)")).toBeNull();
  expect(resolveSafeHttpHref("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173/");
  expect(resolveSafeHttpHref("/api/preview/proxy/5173/")).toBe("/api/preview/proxy/5173/");

  const parsed = parseSnapshot({
    connected: true,
    version: "0.4.3",
    daemon: { pid: 1, port: 4390, uptimeMs: 1000, dataDir: "/tmp", harnesses: [] },
    projects: [],
    sessions: [
      {
        id: "s-1",
        projectId: "p-1",
        parentId: null,
        rootId: "s-1",
        harness: "claude",
        promptCache: {
          state: "warm",
          ttlMs: 300_000,
          remainingMs: 250_000,
          remainingSec: 250,
          expiresAt: 1_000_250_000,
          lastActivityAt: 1_000_000_000,
          coolingThresholdMs: 120_000,
          estimatedContextTokens: 12_000,
          coldRebuildWarning: null,
          estimatedColdCostUsd: 0.05,
        },
        devServers: [{ port: 3000, url: "http://127.0.0.1:3000", command: "next dev", pid: 42 }],
        alwaysResume: true,
        blockedChildCount: 2,
      },
    ],
    accounts: [],
    quotaPolicy: {},
    worktrees: [],
    disk: {},
    nodes: [],
    tasks: [],
    mcpAttachments: [],
    audit: [],
    keepAwake: { enabled: true, supported: true, active: false, workingSessions: 0, activeWaits: 0 },
    undoCloseBuffer: [{ sessionId: "s-2", projectId: "p-1", harness: "codex", graceSec: 60, ptyAlive: true }],
    mcpUpstreams: [{ name: "docs", targetUrl: "https://mcp.example.com", authType: "bearer", hasSecret: true, secretRedacted: "***" }],
  });

  expect(parsed.connected).toBe(true);
  if (!parsed.connected) return;
  expect(parsed.keepAwake?.enabled).toBe(true);
  expect(parsed.undoCloseBuffer).toHaveLength(1);
  expect(parsed.mcpUpstreams?.[0]?.secretRedacted).toBe("***");
  const cache = parsed.sessions[0]?.promptCache;
  expect(cache).toBeDefined();
  if (cache) {
    expect(computeLivePromptCache(cache, 1_000_200_000).state).toBe("cooling");
    expect(computeLivePromptCache(cache, 1_000_300_000).state).toBe("cold");
  }
});

it("renders Remote & Screen Control panel on desktop and mobile with Tailscale status, Keep-Awake toggle, 1-tap Screen launch, and safe setup guide", async () => {
  expect(validateNodeScreenUrl("http://0.0.0.0:6080/vnc.html").ok).toBe(false);
  expect(validateNodeScreenUrl("vnc://0.0.0.0:5900").ok).toBe(false);
  expect(validateNodeScreenUrl("http://[::]:6080/vnc.html").ok).toBe(false);
  expect(validateNodeScreenUrl("vnc://100.64.0.12").ok).toBe(true);

  await page.viewport(390, 844);

  let keepAwake: KeepAwakeStatus = {
    enabled: true,
    supported: true,
    active: true,
    pid: 8001,
    reason: "1 working session",
    workingSessions: 1,
    activeWaits: 0,
    since: Date.now() - 10_000,
  };
  let remoteReady = true;
  const keepAwakeToggles: boolean[] = [];

  const makeRemoteStatus = (): RemoteReadinessStatus => ({
    ok: true,
    checkedAt: Date.now(),
    platform: "darwin",
    daemonPort: 4390,
    daemonTls: false,
    tailscale: {
      installed: remoteReady,
      running: remoteReady,
      reachable: remoteReady,
      binaryPath: remoteReady ? "/opt/homebrew/bin/tailscale" : null,
      backendState: remoteReady ? "Running" : null,
      magicDnsEnabled: remoteReady,
      magicDnsName: remoteReady ? "mac-studio.tailnet.ts.net" : null,
      tailnetName: remoteReady ? "studio.tailnet.ts.net" : null,
      hostName: "mac-studio",
      ipv4: remoteReady ? "100.64.0.12" : null,
      ipv6: null,
      daemonUrl: remoteReady ? "http://mac-studio.tailnet.ts.net:4390" : null,
    },
    screenSharing: {
      applicable: true,
      ready: remoteReady,
      port: 5900,
      portOpen: remoteReady,
      launchdLoaded: remoteReady,
      processRunning: remoteReady,
      tailscaleVncUrl: remoteReady ? "vnc://100.64.0.12" : null,
      magicDnsVncUrl: remoteReady ? "vnc://mac-studio.tailnet.ts.net" : null,
      configuredUrl: null,
    },
    novnc: {
      websockifyAvailable: false,
      websockifyPath: null,
      novncAvailable: false,
      novncWebDir: null,
      ready: false,
      bindHost: "127.0.0.1",
      port: 6080,
      httpsPort: 6443,
      loopbackCommand: "websockify --web /opt/homebrew/share/novnc 127.0.0.1:6080 127.0.0.1:5900",
      tailscaleServeCommand: "tailscale serve --bg --https=6443 http://127.0.0.1:6080",
      tailscaleBoundCommand: remoteReady
        ? "websockify --web /opt/homebrew/share/novnc 100.64.0.12:6080 127.0.0.1:5900"
        : null,
      loopbackUrl: "http://127.0.0.1:6080/vnc.html",
      tailscaleHttpsUrl: remoteReady ? "https://mac-studio.tailnet.ts.net:6443/vnc.html" : null,
      tailscaleHttpUrl: remoteReady ? "http://100.64.0.12:6080/vnc.html" : null,
    },
    keepAwake: {
      applicable: true,
      supported: keepAwake.supported,
      enabled: keepAwake.enabled,
      active: keepAwake.active,
      pid: keepAwake.pid,
      reason: keepAwake.reason,
      workingSessions: keepAwake.workingSessions,
      activeWaits: keepAwake.activeWaits,
      caffeinatePath: "/usr/bin/caffeinate",
    },
    recommendedDaemonUrl: remoteReady ? "http://mac-studio.tailnet.ts.net:4390" : "http://127.0.0.1:4390",
    recommendedScreenUrl: remoteReady ? "vnc://100.64.0.12" : null,
    readyForRemotePhone: remoteReady,
    readyForScreenControl: remoteReady,
    clients: [],
    setupHints: remoteReady
      ? []
      : [
          {
            id: "install_tailscale",
            severity: "warn",
            title: "Install Tailscale on Mac and phone",
            detail: "Install Tailscale for encrypted phone access.",
            command: "brew install --cask tailscale",
          },
          {
            id: "enable_screen_sharing",
            severity: "warn",
            title: "Enable macOS Screen Sharing",
            detail: "Open System Settings -> General -> Sharing -> Screen Sharing -> On.",
          },
        ],
  });

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () =>
      Promise.resolve({
        ...makeV043Snapshot({ keepAwake }),
        nodes: [
          {
            id: "local",
            name: "Mac Studio",
            kind: "Mac",
            endpoint: "http://127.0.0.1:4390",
            online: true,
            capabilities: ["claude", "codex"],
            lastSeenAt: Date.now(),
          },
        ],
      }),
    postAction: () => Promise.resolve({ ok: true, status: 200 }),
    searchArchive: () => Promise.resolve([]),
    fetchRemoteStatus: () => Promise.resolve(makeRemoteStatus()),
    toggleKeepAwake: (enabled) => {
      keepAwakeToggles.push(enabled);
      keepAwake = { ...keepAwake, enabled, active: enabled };
      return Promise.resolve({ ok: true, keepAwake });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await expect.element(page.getByRole("button", { name: "Remote & Screen Control" })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);

  await userEvent.click(page.getByRole("button", { name: "Remote & Screen Control" }));
  await expect.element(page.getByText("Always-On Mac & Screen Control")).toBeVisible();
  await expect.element(page.getByText("mac-studio.tailnet.ts.net")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Launch Remote Mac Screen" })).toHaveAttribute(
    "href",
    "vnc://100.64.0.12",
  );

  await userEvent.click(page.getByRole("button", { name: "Toggle Remote Keep-Awake" }));
  await expect.poll(() => keepAwakeToggles.length).toBe(1);
  expect(keepAwakeToggles[0]).toBe(false);

  remoteReady = false;
  await userEvent.click(page.getByRole("button", { name: "Refresh remote readiness" }));
  await expect.element(page.getByTestId("remote-setup-instructions")).toBeVisible();
  await expect.element(page.getByText("Install Tailscale on Mac and phone")).toBeVisible();
  await expect
    .element(page.getByText("websockify --web /opt/homebrew/share/novnc 127.0.0.1:6080 127.0.0.1:5900"))
    .toBeVisible();
  const setupCodeBlocks = Array.from(
    document.querySelectorAll('[data-testid="remote-setup-instructions"] code'),
  ).map((el) => el.textContent ?? "");
  expect(setupCodeBlocks.length).toBeGreaterThanOrEqual(3);
  for (const cmd of setupCodeBlocks) {
    expect(cmd).not.toContain("0.0.0.0");
  }
});
