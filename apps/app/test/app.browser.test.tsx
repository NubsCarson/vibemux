// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"; spec/app/index.md, "Control plane navigation tracks the active view and selected project"; spec/app/index.md, "Coordinator brain selection switches cleanly between Auto, Claude, and Codex"; spec/app/index.md, "Sticky-bottom scroll follow pauses while browsing history and snaps back on jump or switch"; spec/app/index.md, "Multi-pane workspaces split up to four panes and close safely down to one"; spec/app/index.md, "Story: Pair with a live daemon and recover cleanly from disconnects"; spec/app/index.md, "Story: Separate composer dictation from two-way Live Voice conversation"
import { ManagedRuntime } from "effect";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { machine, type Machine } from "../gen/app.effect.vibe";
import { App } from "../src/App.tsx";
import {
  type AntigravityCreateRequest,
  type AntigravityUpdateRequest,
  type AttachmentUploadRequest,
  type ApprovalRespondRequest,
  type CheckpointRestoreRequest,
  type ConfigResponse,
  type ConfigUpdateRequest,
  type ConnectedSnapshot,
  type ControlPlaneSseEvent,
  type ControlPlaneTransport,
  type CoordinatorBrainWire,
  type CoordinatorSendRequest,
  type CoordinatorStatusResponse,
  DEFAULT_OFFLINE_REASON,
  type DiffFileAction,
  type DiffReviewFile,
  type DiscoveredChatFilter,
  type DiscoveredChatMessage,
  type DiscoveredChatSummary,
  type GitDiffScope,
  type GitShipRequest,
  type GitShipStatus,
  type NodeBootstrapKind,
  type PairPeerRequest,
  type PendingApprovalRecord,
  type ProjectScript,
  type SafetyPosture,
  type SessionApprovalResolveRequest,
  type SessionSettingsPatch,
  type SessionStatusSnapshot,
  type SessionStructuredStreamEvent,
  type SessionSwitchProviderRequest,
  type StreamChunkEvent,
  type StructuredItem,
  type StructuredTurn,
  VIBE_COORDINATOR_SESSION_ID,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceHistoryEntry,
  type VoiceSpeakOutcome,
  type VoiceSpeakRequest,
} from "../src/types.ts";
import { encodePcm16Wav } from "../src/voiceClient.ts";

const opened: {
  container: HTMLDivElement;
  root: Root;
  runtime: ManagedRuntime.ManagedRuntime<Machine, unknown>;
  styleEl?: HTMLStyleElement;
}[] = [];

async function closeOpened() {
  for (const { container, root, runtime, styleEl } of opened.splice(0)) {
    root.unmount();
    container.remove();
    styleEl?.remove();
    await runtime.dispose();
  }
}

async function openWith(transport: ControlPlaneTransport, extraCss?: string) {
  await closeOpened();
  let styleEl: HTMLStyleElement | undefined;
  if (extraCss) {
    styleEl = document.head.appendChild(document.createElement("style"));
    styleEl.textContent = extraCss;
  }
  const runtime = ManagedRuntime.make(machine());
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  opened.push({ container, root, runtime, ...(styleEl ? { styleEl } : {}) });
  root.render(<App runtime={runtime} transport={transport} />);
  await Promise.resolve();
}

function makeLiveSnapshot(): ConnectedSnapshot {
  return {
    connected: true,
    version: "0.1.0",
    daemon: {
      pid: 4242,
      port: 4390,
      uptimeMs: 125000,
      dataDir: "/Users/dev/.vibemux",
      harnesses: [
        { id: "claude", available: true, path: "/opt/homebrew/bin/claude" },
        { id: "codex", available: true, path: "/opt/homebrew/bin/codex" },
        { id: "agy", available: true, path: "/usr/local/bin/agy" },
      ],
    },
    projects: [
      {
        id: "vibemux",
        name: "vibemux",
        rootPath: "/Users/dev/repos/vibemux",
        rootSessionId: "vibemux",
        createdAt: 1700000000000,
        activeSessions: 2,
      },
      {
        id: "alpha",
        name: "alpha",
        rootPath: "/Users/dev/repos/alpha",
        rootSessionId: "alpha",
        createdAt: 1700000001000,
        activeSessions: 1,
      },
    ],
    sessions: [
      {
        id: "vibemux",
        projectId: "vibemux",
        parentId: null,
        rootId: "vibemux",
        harness: "claude",
        permissionMode: "auto-edits",
        accountId: "claude-a",
        worktreePath: "/Users/dev/repos/vibemux",
        branch: "develop",
        status: "working",
        oscState: "working",
        oscMessage: "Running formal check",
        pid: 8801,
        alive: true,
        archived: false,
        createdAt: 1700000000000,
        updatedAt: 1700000005000,
        lineCount: 7,
        recentOutput:
          "Last login: Mon Dec 1 on ttys001\n[oh-my-zsh] It's time to update! You can do that by running `omz update`\nstty -echo\nprintf '\\033]7501;working\\007'\nexport PATH=/usr/local/bin:$PATH\n\n\u001b]7501;working\u0007\u001b[32mREADY\u001b[0m vibemux root session\n",
        queuedPrompts: [
          { id: "q-1", text: "Run lint after check completes", createdAt: 1700000005500 },
        ],
      },
      {
        id: "child-codex-1",
        projectId: "vibemux",
        parentId: "vibemux",
        rootId: "vibemux",
        harness: "codex",
        permissionMode: "supervised",
        accountId: "codex-a",
        worktreePath: "/Users/dev/repos/vibemux/.worktrees/wt-1",
        branch: "feat/mesh",
        status: "done",
        oscState: "done",
        oscMessage: "",
        pid: 8802,
        alive: true,
        archived: false,
        createdAt: 1700000002000,
        updatedAt: 1700000006000,
        lineCount: 1,
        recentOutput: "Sub-agent finished verification\n",
        queuedPrompts: [],
      },
      {
        id: "alpha",
        projectId: "alpha",
        parentId: null,
        rootId: "alpha",
        harness: "agy",
        permissionMode: "plan",
        accountId: "agy-a",
        worktreePath: "/Users/dev/repos/alpha",
        branch: "main",
        status: "idle",
        oscState: "idle",
        oscMessage: "",
        pid: 8803,
        alive: true,
        archived: false,
        createdAt: 1700000003000,
        updatedAt: 1700000004000,
        lineCount: 1,
        recentOutput: "Alpha idle\n",
        queuedPrompts: [],
      },
    ],
    accounts: [
      {
        id: "claude-a",
        provider: "claude",
        label: "Claude Max Personal",
        profileDir: "~/.vibemux/profiles/claude-a",
        used5h: 42,
        cap5h: 100,
        usedWeekly: 180,
        capWeekly: 500,
        cooldownUntil: 0,
        active: true,
        disabled: false,
      },
      {
        id: "codex-a",
        provider: "codex",
        label: "Codex Pro",
        profileDir: "~/.vibemux/profiles/codex-a",
        used5h: 15,
        cap5h: 100,
        usedWeekly: 60,
        capWeekly: 500,
        cooldownUntil: 0,
        active: false,
        disabled: false,
      },
      {
        id: "agy-a",
        provider: "agy",
        label: "Antigravity Team",
        profileDir: "~/.vibemux/profiles/agy-a",
        used5h: 10,
        cap5h: 100,
        usedWeekly: 45,
        capWeekly: 500,
        cooldownUntil: 0,
        active: false,
        disabled: false,
      },
    ],
    quotaPolicy: {
      allowCrossProviderFailover: false,
      activeAccountId: "claude-a",
      blockedReason: "",
    },
    worktrees: [
      {
        id: "wt-dirty",
        repoRoot: "/Users/dev/repos/vibemux",
        path: "/Users/dev/repos/vibemux/.claude/worktrees/wt-dirty",
        branch: "feat/unbacked",
        sizeMb: 640,
        dirty: true,
        unpushedCommits: 2,
        mergedToDevelop: false,
        testsPassed: false,
        backedUp: false,
        backupRef: "",
        pruned: false,
        external: true,
        source: ".claude",
        status: "WtDirty",
      },
      {
        id: "wt-backed",
        repoRoot: "/Users/dev/repos/vibemux",
        path: "/Users/dev/repos/vibemux/.worktrees/wt-backed",
        branch: "feat/ready-prune",
        sizeMb: 320,
        dirty: true,
        unpushedCommits: 0,
        mergedToDevelop: false,
        testsPassed: false,
        backedUp: true,
        backupRef: "attic/wt-backed.bundle",
        pruned: false,
        external: false,
        source: "managed",
        status: "WtBackedUp",
      },
      {
        id: "wt-verified",
        repoRoot: "/Users/dev/repos/vibemux",
        path: "/Users/dev/repos/vibemux/.worktrees/wt-verified",
        branch: "feat/verified-merge",
        sizeMb: 180,
        dirty: false,
        unpushedCommits: 0,
        mergedToDevelop: false,
        testsPassed: true,
        backedUp: false,
        backupRef: "",
        pruned: false,
        external: false,
        source: "managed",
        status: "WtVerified",
      },
    ],
    disk: {
      budgetMb: 8000,
      freeDiskMb: 42000,
      minFreeDiskMb: 10000,
      totalUsedMb: 960,
    },
    nodes: [
      {
        id: "mac-local",
        name: "MacBook Studio",
        kind: "Mac",
        endpoint: "http://127.0.0.1:4390",
        online: true,
        capabilities: ["claude", "codex", "agy"],
        allowedCapabilities: ["claude", "codex"],
        lastSeenAt: 1700000006000,
      },
      {
        id: "pi-home",
        name: "Raspberry Pi Home",
        kind: "RaspberryPi",
        endpoint: "http://100.64.0.12:4390",
        online: true,
        capabilities: ["shell"],
        lastSeenAt: 1700000006000,
      },
      {
        id: "locked-vps",
        name: "Locked VPS",
        kind: "LinuxVps",
        endpoint: "http://100.64.0.19:4390",
        online: true,
        capabilities: [],
        allowedCapabilities: [],
        lastSeenAt: 1700000006000,
      },
    ],
    tasks: [
      {
        id: "task-approve-1",
        idempotencyKey: "idem-approve-1",
        sourceHarness: "chatgpt-mobile",
        targetNodeId: "pi-home",
        targetHarness: "claude",
        prompt: "Deploy staging container and verify health checks",
        requiresApproval: true,
        status: "pending_approval",
        approved: false,
        response: "",
        createdAt: 1700000005000,
        updatedAt: 1700000006000,
      },
    ],
    mcpAttachments: [
      {
        id: "mcp-nubstack",
        kind: "nubstack",
        name: "nubstack-kb",
        transport: "stdio",
        commandOrUrl: "nubstack mcp --data-dir ~/.nubstack",
        status: "connected",
        toolsCount: 14,
      },
      {
        id: "mcp-smthrs",
        kind: "smthrs",
        name: "smthrs-mesh",
        transport: "http",
        commandOrUrl: "http://127.0.0.1:4310/mcp",
        status: "connected",
        toolsCount: 9,
      },
      {
        id: "mcp-bluebox",
        kind: "bluebox",
        name: "bluebox-voice",
        transport: "http",
        commandOrUrl: "http://127.0.0.1:4290/mcp",
        status: "connected",
        toolsCount: 7,
      },
    ],
    audit: [
      {
        id: "aud-1",
        ts: 1700000006000,
        kind: "bridge.dispatch",
        summary: "Queued approval-gated task task-approve-1 for pi-home",
      },
    ],
  };
}

beforeAll(async () => {
  await page.viewport(1280, 720);
});
afterEach(async () => {
  await closeOpened();
  await page.viewport(1280, 720);
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  window.localStorage.removeItem("vibemux_voice_id");
  window.localStorage.removeItem("vibemux_voice_model");
});

it("shows honest offline empty state with zero fake data and switches all UiNav panels", async () => {
  let eventsCalls = 0;
  let streamCalls = 0;
  const offlineTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve({ connected: false, reason: DEFAULT_OFFLINE_REASON }),
    postAction: () => Promise.resolve({ ok: false, offline: true, error: DEFAULT_OFFLINE_REASON }),
    searchArchive: () => Promise.resolve([]),
    subscribeEvents: () => {
      eventsCalls += 1;
      return () => {};
    },
    subscribeSessionStream: () => {
      streamCalls += 1;
      return () => {};
    },
  };

  await openWith(offlineTransport);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelWorkspace");
  await expect.element(page.getByRole("status", { name: "Selected project" })).toHaveTextContent("none");
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnOffline");
  await expect.element(page.getByRole("status", { name: "Voice phase" })).toHaveTextContent("VoiceIdle");
  await expect.element(page.getByRole("button", { name: "Workspace" })).toBeDisabled();
  await expect.element(page.getByText("vibemux daemon start")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Retry Connection" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelChats");
  await expect.element(page.getByRole("button", { name: "Chats" })).toBeDisabled();

  await userEvent.click(page.getByRole("button", { name: "Quotas" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelQuotas");
  await expect.element(page.getByRole("button", { name: "Quotas" })).toBeDisabled();

  await userEvent.click(page.getByRole("button", { name: "Worktrees" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelWorktrees");

  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelMesh");
  await expect.element(page.getByRole("button", { name: "Mesh" })).toBeDisabled();

  expect(eventsCalls).toBe(0);
  expect(streamCalls).toBe(0);
});

it("renders live Workspace ANSI stream, diff/checkpoints, prompt queue, Quotas, Worktrees, Mesh, and QR pairing", async () => {
  let current = makeLiveSnapshot();
  const posted: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const deleted: string[] = [];
  const streamHooks: { pushChunk: ((chunk: StreamChunkEvent) => void) | null } = { pushChunk: null };
  let storedToken: string | null = null;
  const pairingBaseUrlCalls: (string | undefined)[] = [];

  const liveTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(current),
    postAction: (path, body) => {
      posted.push({ path, body });
      if (path === "/api/accounts/policy") {
        current = {
          ...current,
          quotaPolicy: {
            ...current.quotaPolicy,
            allowCrossProviderFailover: body.allowCrossProviderFailover === true,
          },
        };
      } else if (path === "/api/bridge/tasks/task-approve-1/approve") {
        current = {
          ...current,
          tasks: current.tasks.map((t) =>
            t.id === "task-approve-1" ? { ...t, approved: true, status: "queued" } : t,
          ),
        };
      } else if (path === "/api/sessions/vibemux/rollback") {
        return Promise.resolve({
          ok: false,
          code: "WORKTREE_SHARED",
          error: "Another live session shares this worktree",
        });
      }
      return Promise.resolve({ ok: true });
    },
    deleteAction: (path) => {
      deleted.push(path);
      return Promise.resolve({ ok: true });
    },
    searchArchive: () =>
      Promise.resolve([
        {
          sessionId: "child-codex-1",
          projectId: "vibemux",
          snippet: "Sub-agent finished verification",
          archived: false,
          updatedAt: 1700000006000,
        },
      ]),
    fetchCheckpoints: () =>
      Promise.resolve([
        {
          sessionId: "vibemux",
          turn: 1,
          refName: "refs/vibemux/checkpoints/vibemux/1",
          commitSha: "a1b2c3d4e5f6",
          label: "pre-prompt",
          createdAt: 1700000001000,
        },
      ]),
    fetchDiff: () =>
      Promise.resolve({
        sessionId: "vibemux",
        fromTurn: 1,
        toTurn: null,
        files: [{ path: "src/App.tsx", additions: 14, deletions: 2 }],
        patch: "--- a/src/App.tsx\n+++ b/src/App.tsx\n@@ -1,2 +1,3 @@\n+export const ok = true;\n-export const old = false;\n",
        truncated: false,
      }),
    createPairing: (baseUrl) => {
      pairingBaseUrlCalls.push(baseUrl);
      const resolvedBaseUrl = baseUrl ?? "http://100.64.0.9:4390";
      const isTlsOverride = resolvedBaseUrl.startsWith("https://");
      const tlsFp = "A1B2C3D4E5F60123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123";
      return Promise.resolve({
        ok: true,
        pairing: {
          url: resolvedBaseUrl,
          fragmentUrl: `${resolvedBaseUrl}/#pair=eyJ1cmwiOiJodHRwOi8vMTAwLjY0LjAuOTo0MzkwIiwiY29kZSI6ImFiYzEyMyJ9`,
          code: "abc123",
          expiresAt: 1700000300000,
          qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>',
          qrAscii: "##",
          ...(isTlsOverride ? { tlsFingerprintSha256: tlsFp } : {}),
          network: {
            preferredKind: isTlsOverride ? "lan" : "tailscale",
            baseUrl: resolvedBaseUrl,
            ...(isTlsOverride ? { lanIp: "192.168.1.42" } : { tailscaleIp: "100.64.0.9" }),
            loopbackUrl: isTlsOverride ? "https://127.0.0.1:4390" : "http://127.0.0.1:4390",
            ...(isTlsOverride
              ? {
                  tls: true,
                  tlsFingerprintSha256: tlsFp,
                  lanPosture: {
                    lanIp: "192.168.1.42",
                    vpnTunnelInterfaces: ["utun5"],
                    vpnActive: true,
                    directLanReachableHint: true,
                    tlsEnabled: true,
                    mode: "tls_lan_with_vpn" as const,
                    summary: "TLS Cert-Pinned (Mullvad-Friendly LAN)",
                  },
                }
              : {}),
          },
        },
      });
    },
    redeemPairing: () =>
      Promise.resolve({
        ok: true,
        redeemed: { token: "vbm_live_token", expiresAt: null, label: "mobile-pwa" },
      }),
    setAuthToken: (token) => {
      storedToken = token;
    },
    getAuthToken: () => storedToken,
    subscribeEvents: () => () => {},
    subscribeSessionStream: (_sessionId, onChunk) => {
      streamHooks.pushChunk = onChunk;
      return () => {
        streamHooks.pushChunk = null;
      };
    },
  };

  await openWith(liveTransport);

  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");
  const daemonStatusDot = page.getByRole("img", { name: "Daemon Live :4390" });
  await expect.element(daemonStatusDot).toBeInTheDocument();
  await expect.element(daemonStatusDot).toHaveAttribute("title", expect.stringContaining("http://127.0.0.1:4390"));
  const quotasNavButton = page.getByRole("button", { name: "Quotas" });
  await expect.element(quotasNavButton.getByText("42%")).toBeVisible();
  await expect.element(quotasNavButton.getByText(/claude-a/)).not.toBeInTheDocument();
  await expect.element(quotasNavButton).toHaveAttribute("title", expect.stringContaining("Claude Max Personal"));
  await expect.element(page.getByText("mode:auto-edits")).toBeVisible();
  const terminalLog = page.getByRole("log", { name: "Session terminal output" });
  await expect.element(terminalLog.getByText("READY")).toBeVisible();
  await expect.element(terminalLog.getByText(/vibemux root session/)).toBeVisible();
  await expect.element(terminalLog.getByText(/Last login:/)).not.toBeInTheDocument();
  await expect.element(terminalLog.getByText(/oh-my-zsh/)).not.toBeInTheDocument();
  await expect.element(terminalLog.getByText(/stty -echo/)).not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "Raw", exact: true }));
  await expect.element(terminalLog.getByText(/Last login:/)).toBeVisible();
  await expect.element(terminalLog.getByText(/oh-my-zsh/)).toBeVisible();
  await expect.element(terminalLog.getByText(/stty -echo/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Clean", exact: true }));
  await expect.element(terminalLog.getByText(/Last login:/)).not.toBeInTheDocument();
  await expect.element(terminalLog.getByText(/oh-my-zsh/)).not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "vibemux" }));
  await expect.element(page.getByRole("status", { name: "Selected project" })).toHaveTextContent("vibemux");
  await expect.element(page.getByRole("button", { name: "vibemux" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Archive" })).toBeDisabled();

  streamHooks.pushChunk?.({ seq: 3, text: "\u001b[36mSTREAMING\u001b[0m chunk arrived\n", oscState: "done", status: "done" });
  await expect.element(terminalLog.getByText("STREAMING")).toBeVisible();
  await expect.element(terminalLog.getByText(/chunk arrived/)).toBeVisible();

  await expect.element(page.getByText(/Run lint after check completes/)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Steer queued prompt 1" }));
  expect(posted.some((call) => call.path === "/api/sessions/vibemux/queue/q-1/steer")).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "Remove queued prompt 1" }));
  expect(deleted.includes("/api/sessions/vibemux/queue/q-1")).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Diff" }));
  await expect.element(page.getByText("src/App.tsx")).toBeVisible();
  await expect.element(page.getByText("+export const ok = true;")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Checkpoints (1)" }));
  await expect.element(page.getByText("Turn 1")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Rollback to Turn 1" }));
  await expect
    .element(page.getByText("WORKTREE_SHARED: Another live session shares this worktree").first())
    .toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Close diff inspector" }));

  await userEvent.click(page.getByRole("button", { name: "Open command palette" }));
  await expect.element(page.getByLabelText("Command palette and FTS5 archive search")).toBeVisible();
  await userEvent.type(page.getByLabelText("Command palette and FTS5 archive search"), "verification");
  await userEvent.click(page.getByRole("button", { name: "Search Archive" }));
  await expect.element(page.getByText("Sub-agent finished verification")).toBeVisible();
  await userEvent.keyboard("{Escape}");

  const mentionSelectEl = document.querySelector<HTMLSelectElement>('select[aria-label="Mention target"]');
  expect(mentionSelectEl).toBeTruthy();
  const routeOptionValues = Array.from(mentionSelectEl?.options ?? []).map((opt) => opt.value);
  expect(routeOptionValues).toContain("@claude");
  expect(routeOptionValues).toContain("@mac-local:claude");
  expect(routeOptionValues).toContain("@mac-local:codex");
  expect(routeOptionValues).toContain("@pi-home:shell");
  expect(routeOptionValues.some((v) => v.startsWith("@locked-vps:"))).toBe(false);

  await userEvent.selectOptions(page.getByLabelText("Mention target"), "@codex");
  await userEvent.type(page.getByLabelText("Send command or @mention prompt"), "verify build");
  const steerToggle = page.getByRole("button", { name: "Steer", exact: true });
  await userEvent.click(steerToggle);
  await expect.element(steerToggle).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(page.getByRole("button", { name: "Send", exact: true }));
  expect(
    posted.some(
      (call) =>
        call.path === "/api/sessions/vibemux/send" &&
        call.body.mode === "immediate" &&
        call.body.text === "@codex verify build",
    ),
  ).toBe(true);

  await userEvent.selectOptions(page.getByLabelText("Mention target"), "@mac-local:claude");
  await userEvent.type(page.getByLabelText("Send command or @mention prompt"), "check remote status");
  await userEvent.click(page.getByRole("button", { name: "Send", exact: true }));
  expect(
    posted.some(
      (call) =>
        call.path === "/api/sessions/vibemux/send" &&
        call.body.text === "@mac-local:claude check remote status",
    ),
  ).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Pair Mobile" }));
  await expect.element(page.getByRole("img", { name: "Mobile pairing QR code" })).toHaveAttribute(
    "src",
    expect.stringContaining("data:image/svg+xml;charset=utf-8,"),
  );
  await expect.element(page.getByText("tailscale")).toBeVisible();
  await expect.element(page.getByText("TLS Cert-Pinned")).not.toBeInTheDocument();
  const baseUrlInput = page.getByLabelText("Base URL override (optional)");
  await expect.element(baseUrlInput).toHaveAttribute("placeholder", "Auto-detect Tailscale / LAN URL");
  await expect.element(baseUrlInput).toHaveValue("");
  expect(pairingBaseUrlCalls).toEqual([undefined]);
  await userEvent.click(page.getByRole("button", { name: "Generate QR" }));
  expect(pairingBaseUrlCalls).toEqual([undefined, undefined]);
  await userEvent.type(baseUrlInput, "http://100.64.0.88:4390");
  await userEvent.click(page.getByRole("button", { name: "Generate QR" }));
  expect(pairingBaseUrlCalls).toEqual([undefined, undefined, "http://100.64.0.88:4390"]);
  await expect.element(page.getByText("http://100.64.0.88:4390").first()).toBeVisible();
  await userEvent.clear(baseUrlInput);
  await userEvent.type(baseUrlInput, "https://192.168.1.42:4390");
  await userEvent.click(page.getByRole("button", { name: "Generate QR" }));
  expect(pairingBaseUrlCalls).toEqual([
    undefined,
    undefined,
    "http://100.64.0.88:4390",
    "https://192.168.1.42:4390",
  ]);
  await expect.element(page.getByText("TLS Cert-Pinned")).toBeVisible();
  await expect.element(page.getByText("Mullvad-Friendly LAN")).toBeVisible();
  await expect.element(page.getByText("SHA-256 A1B2:C3D4:E5F6:0123…")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Done" }));
  await userEvent.click(page.getByRole("button", { name: "Pair Mobile" }));
  await expect.element(page.getByRole("img", { name: "Mobile pairing QR code" })).toBeVisible();
  expect(pairingBaseUrlCalls).toEqual([
    undefined,
    undefined,
    "http://100.64.0.88:4390",
    "https://192.168.1.42:4390",
    undefined,
  ]);
  await userEvent.click(page.getByRole("button", { name: "Done" }));

  await userEvent.click(page.getByRole("button", { name: "Quotas" }));
  await expect
    .element(page.getByRole("progressbar", { name: "Claude Max Personal 5-hour quota usage" }))
    .toHaveAttribute("aria-valuenow", "42");
  await expect
    .element(page.getByRole("progressbar", { name: "Claude Max Personal weekly quota usage" }))
    .toHaveAttribute("aria-valuenow", "180");
  const failoverCheckbox = page.getByRole("checkbox", { name: "Allow cross-provider failover" });
  await userEvent.click(failoverCheckbox);
  await expect.element(failoverCheckbox).toHaveAttribute("aria-checked", "true");
  expect(
    posted.some(
      (call) => call.path === "/api/accounts/policy" && call.body.allowCrossProviderFailover === true,
    ),
  ).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Worktrees" }));
  await expect
    .element(page.getByRole("progressbar", { name: "Worktree disk budget usage" }))
    .toHaveAttribute("aria-valuenow", "960");
  await expect.element(page.getByText("2 unpushed")).toBeVisible();
  const [dirtyPruneButton, safePruneButton, verifiedPruneButton] = page.getByRole("button", { name: "Prune" }).all();
  const [dirtyMergeButton, backedMergeButton, verifiedMergeButton] = page
    .getByRole("button", { name: "Merge to develop" })
    .all();
  if (
    !dirtyPruneButton ||
    !safePruneButton ||
    !verifiedPruneButton ||
    !dirtyMergeButton ||
    !backedMergeButton ||
    !verifiedMergeButton
  ) {
    throw new Error("Expected three worktree action rows");
  }
  await expect.element(dirtyPruneButton).toBeDisabled();
  await expect.element(safePruneButton).toBeEnabled();
  await expect.element(verifiedPruneButton).toBeEnabled();
  await expect.element(dirtyMergeButton).toBeDisabled();
  await expect.element(backedMergeButton).toBeDisabled();
  await expect.element(verifiedMergeButton).toBeEnabled();

  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByText("MacBook Studio")).toBeVisible();
  await expect.element(page.getByText("nubstack-kb")).toBeVisible();
  await expect.element(page.getByText("bluebox-voice")).toBeVisible();
  await expect.element(page.getByText("bluebox", { exact: true })).toBeVisible();
  await expect.element(page.getByText("allow:").first()).toBeVisible();
  await expect.element(page.getByText("allow: * (unrestricted)")).toBeVisible();
  await expect.element(page.getByText("allow: none (deny-by-default)")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Reset Unrestricted" }).first());
  expect(
    posted.some(
      (call) =>
        call.path === "/api/nodes/mac-local/policy" && call.body.allowedCapabilities === null,
    ),
  ).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "+ Attach MCP" }));
  await userEvent.selectOptions(page.getByLabelText("Preset"), "bluebox");
  await userEvent.type(page.getByLabelText("Server Name"), "bluebox-phone");
  await userEvent.type(page.getByLabelText("Command or URL"), "http://127.0.0.1:4290/mcp");
  await userEvent.click(page.getByRole("button", { name: "Attach", exact: true }));
  expect(
    posted.some(
      (call) =>
        call.path === "/api/mcp/attachments" &&
        call.body.kind === "bluebox" &&
        call.body.name === "bluebox-phone",
    ),
  ).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "+ Register Node" }));
  await userEvent.type(page.getByLabelText("Node ID"), "gpu-win");
  await userEvent.type(page.getByLabelText("Name"), "Windows GPU");
  await userEvent.type(page.getByLabelText("Endpoint"), "http://100.64.0.22:4390");
  await userEvent.type(page.getByLabelText("Allowed capabilities"), "claude, shell");
  await userEvent.click(page.getByRole("button", { name: "Save Node" }));
  expect(
    posted.some(
      (call) =>
        call.path === "/api/nodes" &&
        Array.isArray(call.body.allowedCapabilities) &&
        call.body.allowedCapabilities[0] === "claude" &&
        call.body.allowedCapabilities[1] === "shell",
    ),
  ).toBe(true);

  await expect.element(page.getByRole("button", { name: "Approve" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Approve" }));
  expect(posted.some((call) => call.path === "/api/bridge/tasks/task-approve-1/approve")).toBe(true);
});

it("redeems #pair= hash fragment automatically, strips the URL hash, and stores the bearer token", async () => {
  const payload = btoa(JSON.stringify({ url: "http://100.64.0.9:4390", code: "one-time-code" }))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  window.history.replaceState(null, "", `${window.location.pathname}#pair=${payload}`);

  let redeemedCode = "";
  let savedToken: string | null = null;
  const pairTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeLiveSnapshot()),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    redeemPairing: (code) => {
      redeemedCode = code;
      return Promise.resolve({
        ok: true,
        redeemed: { token: "vbm_paired_secret", expiresAt: null, label: "mobile-pwa" },
      });
    },
    setAuthToken: (token) => {
      savedToken = token;
    },
    getAuthToken: () => savedToken,
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(pairTransport);

  await expect.element(page.getByText("Paired")).toBeVisible();
  expect(redeemedCode).toBe("one-time-code");
  expect(savedToken).toBe("vbm_paired_secret");
  expect(window.location.hash).toBe("");
});

it("strips malformed #pair= hash fragment and shows a visible destructive alert", async () => {
  window.history.replaceState(null, "", `${window.location.pathname}#pair=!!!not-valid-base64!!!`);

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeLiveSnapshot()),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);

  await expect.element(page.getByText(/Invalid mobile pairing link/)).toBeVisible();
  expect(window.location.hash).toBe("");
});

it("keeps sidebar brand untruncated and aligns composer controls across 1440px desktop and 390px mobile", async () => {
  await page.viewport(1440, 900);
  const layoutTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeLiveSnapshot()),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(layoutTransport);

  const daemonDot = page.getByRole("img", { name: "Daemon Live :4390" });
  await expect.element(daemonDot).toBeInTheDocument();
  await expect.element(daemonDot).toHaveAttribute("title", expect.stringContaining("http://127.0.0.1:4390"));
  const brandEl = Array.from(document.querySelectorAll("aside span")).find(
    (node) => node.textContent.trim() === "vibemux",
  );
  expect(brandEl).toBeTruthy();
  if (brandEl instanceof HTMLElement) {
    expect(brandEl.className).toContain("whitespace-nowrap");
    expect(brandEl.className).not.toContain("truncate");
    expect(brandEl.scrollWidth).toBeLessThanOrEqual(brandEl.clientWidth + 1);
  }

  const desktopSelect = document.querySelector<HTMLElement>('select[aria-label="Mention target"]');
  const desktopSend = Array.from(document.querySelectorAll<HTMLButtonElement>("form button")).find(
    (btn) => btn.textContent.trim() === "Send",
  );
  expect(desktopSelect).toBeTruthy();
  expect(desktopSend).toBeTruthy();
  if (desktopSelect && desktopSend) {
    expect(desktopSelect.className).toContain("sm:h-7");
    expect(desktopSend.className).toContain("sm:h-7");
    expect(desktopSend.className).toContain("whitespace-nowrap");
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);

  await page.viewport(390, 844);
  await expect.element(page.getByRole("button", { name: "Open projects drawer" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Workspace" })).toBeDisabled();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  const mobileSelect = document.querySelector<HTMLElement>('select[aria-label="Mention target"]');
  const mobileSend = Array.from(document.querySelectorAll<HTMLButtonElement>("form button")).find(
    (btn) => btn.textContent.trim() === "Send",
  );
  if (mobileSelect && mobileSend) {
    expect(mobileSelect.className).toContain("h-11");
    expect(mobileSend.className).toContain("h-11");
    expect(mobileSend.getBoundingClientRect().right).toBeLessThanOrEqual(390);
  }

  await userEvent.click(page.getByRole("button", { name: "Open projects drawer" }));
  await expect.element(page.getByRole("button", { name: "alpha" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "alpha" }));
  await expect.element(page.getByRole("status", { name: "Selected project" })).toHaveTextContent("alpha");
  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelChats");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelMesh");
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("separates composer Dictate from frosted-glass Live Voice Mode, drives AppMachine voice phases, and handles Bluebox offline gracefully", async () => {
  const speakCalls: VoiceSpeakRequest[] = [];
  let voiceHealthCalls = 0;
  let blueboxOnline = true;
  const speakDeferred: { resolve: ((outcome: VoiceSpeakOutcome) => void) | null } = { resolve: null };
  const sampleWav = encodePcm16Wav(new Float32Array(160), 16000, 16000);

  const voiceTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeLiveSnapshot()),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchVoiceHealth: () => {
      voiceHealthCalls += 1;
      if (!blueboxOnline) {
        return Promise.resolve({
          available: false,
          blueboxUrl: "http://127.0.0.1:4290",
          defaultTtsModel: "paradee-8m",
          defaultSttModel: "phonon-2",
          defaultVoiceId: "af_heart",
          ttsModels: ["paradee-8m", "kokoro-82m"],
          sttModels: ["phonon-2"],
          voices: [],
          error: "Bluebox voice engine offline on http://127.0.0.1:4290",
        });
      }
      return Promise.resolve({
        available: true,
        blueboxUrl: "http://127.0.0.1:4290",
        defaultTtsModel: "paradee-8m",
        defaultSttModel: "phonon-2",
        defaultVoiceId: "af_heart",
        ttsModels: ["paradee-8m", "kokoro-82m"],
        sttModels: ["phonon-2", "parakeet-v3"],
        voices: [
          { id: "af_heart", name: "Heart", language: "en-US", engine: "EngineParadee" },
          { id: "am_michael", name: "Michael", language: "en-US", engine: "EngineKokoro" },
          { id: "am_puck", name: "Puck", language: "en-US", engine: "EngineParadee" },
        ],
      });
    },
    speakVoice: (request) => {
      speakCalls.push(request);
      return new Promise<VoiceSpeakOutcome>((resolve) => {
        speakDeferred.resolve = resolve;
      });
    },
    transcribeVoice: () =>
      Promise.resolve({
        ok: true,
        text: "run typecheck",
        engine: "SttPhonon2",
        latencyMs: 140,
        isFinal: true,
      }),
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(voiceTransport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");

  const dictateBtn = page.getByRole("button", { name: "Dictate", exact: true });
  const liveVoiceToggle = page.getByRole("button", { name: "Live Voice", exact: true });
  await expect.element(dictateBtn).toBeVisible();
  await expect.element(dictateBtn).toHaveAttribute("aria-pressed", "false");
  await expect.element(liveVoiceToggle).toBeVisible();
  await expect.element(liveVoiceToggle).toHaveAttribute("aria-pressed", "false");

  await userEvent.click(liveVoiceToggle);
  await expect.element(liveVoiceToggle).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByRole("region", { name: "Live Voice Mode" })).toBeVisible();
  await expect.element(page.getByRole("img", { name: "Live voice audio level meter" })).toBeVisible();
  await expect.element(page.getByText("Ready", { exact: true })).toBeVisible();
  expect(voiceHealthCalls).toBe(1);

  const voiceSelect = page.getByLabelText("Voice preset");
  await expect.element(voiceSelect).toHaveValue("af_heart");
  await userEvent.selectOptions(voiceSelect, "am_michael");
  await expect.element(voiceSelect).toHaveValue("am_michael");

  const kokoroBtn = page.getByRole("button", { name: "Kokoro-82M" });
  await userEvent.click(kokoroBtn);
  await expect.element(kokoroBtn).toHaveAttribute("aria-pressed", "true");

  const handsFreeBtn = page.getByRole("button", { name: "Hands-Free" });
  await expect.element(handsFreeBtn).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(handsFreeBtn);
  await expect.element(handsFreeBtn).toHaveAttribute("aria-pressed", "false");

  const autoSendBtn = page.getByRole("button", { name: "Auto-Send" });
  await expect.element(autoSendBtn).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(autoSendBtn);
  await expect.element(autoSendBtn).toHaveAttribute("aria-pressed", "false");

  const speakRepliesBtn = page.getByRole("button", { name: "Speak Replies" });
  await expect.element(speakRepliesBtn).toHaveAttribute("aria-pressed", "true");

  await userEvent.click(page.getByRole("button", { name: "Test Voice" }));
  await expect.poll(() => speakCalls.length).toBe(1);
  await expect.element(page.getByRole("status", { name: "Voice phase" })).toHaveTextContent("VoiceLiveSpeaking");
  await expect.element(page.getByRole("button", { name: "Interrupt", exact: true })).toBeVisible();
  await expect.element(dictateBtn).toBeDisabled();
  expect(speakCalls[0]).toEqual({
    text: "Vibemux voice mode is live.",
    voiceId: "am_michael",
    modelId: "kokoro-82m",
  });
  await userEvent.click(page.getByRole("button", { name: "Stop Audio" }));
  await expect.element(page.getByRole("status", { name: "Voice phase" })).toHaveTextContent("VoiceIdle");
  speakDeferred.resolve?.({
    ok: true,
    audio: sampleWav,
    contentType: "audio/wav",
    engine: "EngineKokoro",
    voiceId: "am_michael",
    latencyMs: 112,
  });

  await userEvent.click(page.getByRole("button", { name: "Close voice mode" }));
  await expect.element(page.getByRole("region", { name: "Live Voice Mode" })).not.toBeInTheDocument();

  blueboxOnline = false;
  const offlineVoiceTransport: ControlPlaneTransport = {
    ...voiceTransport,
  };
  await openWith(offlineVoiceTransport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");
  await userEvent.click(page.getByRole("button", { name: "Dictate", exact: true }));
  await expect.element(page.getByText("Bluebox voice engine offline on http://127.0.0.1:4290")).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Live Voice Mode" })).not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "Live Voice", exact: true }));
  await expect.element(page.getByRole("region", { name: "Live Voice Mode" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Listen" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Test Voice" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("discovers real local chats across Antigravity, Claude, and Codex, reads transcripts, and resumes Claude chats in Vibemux", async () => {
  const discoveredAll: readonly DiscoveredChatSummary[] = [
    {
      id: "ag-conv-1",
      source: "antigravity",
      title: "Prove control plane state machine",
      preview: "92/92 Dafny proof obligations verified",
      projectName: "vibemux",
      updatedAt: Date.now() - 180_000,
      messageCount: 14,
      resumable: false,
      runState: "running",
      nodeId: "local",
      deviceName: "MacBook-Pro.local",
    },
    {
      id: "claude-sess-7",
      source: "claude",
      title: "Implement Bonjour LAN discovery",
      preview: "Mounted /api/chats/discovered and SSH hosts",
      cwd: "/Users/dev/repos/vibemux",
      projectName: "vibemux",
      updatedAt: Date.now() - 600_000,
      messageCount: 22,
      resumable: true,
      nodeId: "local",
      deviceName: "MacBook-Pro.local",
    },
    {
      id: "codex-rollout-3",
      source: "codex",
      title: "Audit worktree disk limits",
      preview: "Checked prune safety invariants",
      cwd: "/Users/dev/repos/alpha",
      projectName: "alpha",
      updatedAt: Date.now() - 3_600_000,
      messageCount: 9,
      resumable: true,
      nodeId: "local",
      deviceName: "MacBook-Pro.local",
    },
  ];
  let snapshot = makeLiveSnapshot();
  const filterRequests: (DiscoveredChatFilter | undefined)[] = [];
  const resumedCalls: { readonly source: string; readonly id: string }[] = [];

  const chatsTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchDiscoveredChats: (options) => {
      filterRequests.push(options?.source);
      const source = options?.source ?? "all";
      const chats =
        source === "all" ? discoveredAll : discoveredAll.filter((c) => c.source === source);
      return Promise.resolve({
        chats,
        counts: { antigravity: 1, claude: 1, codex: 1, total: 3 },
        scannedAt: Date.now(),
      });
    },
    fetchDiscoveredChatDetail: (source, id) => {
      const summary = discoveredAll.find((c) => c.source === source && c.id === id);
      if (!summary) return Promise.resolve(null);
      return Promise.resolve({
        summary,
        messages: [
          { role: "user", text: `Inspect ${summary.title}`, timestamp: 1700000001000 },
          { role: "assistant", text: `Completed ${summary.preview}`, timestamp: 1700000002000 },
        ],
        truncated: false,
      });
    },
    resumeDiscoveredChat: (source, id) => {
      resumedCalls.push({ source, id });
      const baseSession = snapshot.sessions[0];
      const baseProject = snapshot.projects[0];
      if (!baseSession || !baseProject) {
        return Promise.resolve({ ok: false, error: "Missing base session" });
      }
      const resumedSession = {
        ...baseSession,
        id: "resumed-claude-7",
        projectId: "vibemux",
        parentId: "vibemux",
        harness: "claude",
        recentOutput: "Resumed Claude session cleanly\n",
      };
      snapshot = { ...snapshot, sessions: [...snapshot.sessions, resumedSession] };
      return Promise.resolve({
        ok: true,
        session: resumedSession,
        project: baseProject,
        resumedFrom: { source: "claude", id },
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(chatsTransport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");

  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelChats");
  await expect.element(page.getByText("Prove control plane state machine")).toBeVisible();
  await expect.element(page.getByText("Implement Bonjour LAN discovery")).toBeVisible();
  await expect.element(page.getByText("Audit worktree disk limits")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: /Prove control plane state machine/ }));
  await expect.element(page.getByText("Completed 92/92 Dafny proof obligations verified")).toBeVisible();
  await expect.element(page.getByText("Read-only transcript")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Resume in Vibemux" })).not.toBeInTheDocument();

  await userEvent.click(
    page.getByRole("group", { name: "Chat source filter" }).getByRole("button", { name: "Claude" }),
  );
  expect(filterRequests).toContain("claude");
  await expect.element(page.getByText("Implement Bonjour LAN discovery")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: /Implement Bonjour LAN discovery/ }));
  await expect.element(page.getByText("Completed Mounted /api/chats/discovered and SSH hosts")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Resume in Vibemux" }));

  expect(resumedCalls).toEqual([{ source: "claude", id: "claude-sess-7" }]);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelWorkspace");
  await expect.element(page.getByRole("log", { name: "Session terminal output" })).toHaveTextContent(
    "Resumed Claude session cleanly",
  );
});

it("lists SSH Machines from ~/.ssh/config in PanelMesh with 1-click Register Device and Open SSH Terminal", async () => {
  let snapshot = makeLiveSnapshot();
  const posted: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const openedSshHosts: string[] = [];

  const sshTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: (path, body) => {
      posted.push({ path, body });
      if (path === "/api/nodes" && body.id === "elizavps") {
        snapshot = {
          ...snapshot,
          nodes: [
            ...snapshot.nodes,
            {
              id: "elizavps",
              name: "elizavps",
              kind: "LinuxVps",
              endpoint: "ssh://elizavps",
              online: true,
              capabilities: ["shell"],
              allowedCapabilities: ["shell"],
              lastSeenAt: 1700000009000,
            },
          ],
        };
      }
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    fetchSshHosts: () =>
      Promise.resolve([
        {
          alias: "elizavps",
          hostname: "1.2.3.4",
          user: "root",
          port: 22,
          endpoint: "ssh://elizavps",
        },
      ]),
    openSshSession: (request) => {
      openedSshHosts.push(request.host);
      const baseSession = snapshot.sessions[0];
      const baseProject = snapshot.projects[0];
      if (!baseSession || !baseProject) {
        return Promise.resolve({ ok: false, error: "Missing base session" });
      }
      const sshSession = {
        ...baseSession,
        id: "ssh-elizavps-1",
        projectId: "vibemux",
        parentId: "vibemux",
        harness: "shell",
        recentOutput: "Connected to root@elizavps\n",
      };
      snapshot = { ...snapshot, sessions: [...snapshot.sessions, sshSession] };
      return Promise.resolve({
        ok: true,
        host: request.host,
        session: sshSession,
        project: baseProject,
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(sshTransport);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelMesh");
  await expect.element(page.getByText("SSH Machines (~/.ssh/config)")).toBeVisible();
  await expect.element(page.getByText("ssh://elizavps")).toBeVisible();
  await expect.element(page.getByText("root@1.2.3.4")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Register Device" }));
  expect(
    posted.some(
      (call) => call.path === "/api/nodes" && call.body.endpoint === "ssh://elizavps",
    ),
  ).toBe(true);
  await expect.element(page.getByRole("button", { name: "Registered" })).toBeDisabled();

  await userEvent.click(page.getByRole("button", { name: "Open SSH Terminal" }));
  expect(openedSshHosts).toEqual(["elizavps"]);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelWorkspace");
  await expect.element(page.getByRole("log", { name: "Session terminal output" })).toHaveTextContent(
    "Connected to root@elizavps",
  );
});

it("switches Clean | Raw | Terminal with real xterm.js VT100 input/resize, collapsible Clean tool cards, and multi-pane Split workspace", async () => {
  const base = makeLiveSnapshot();
  const structuredOutput = [
    "Last login: Mon Dec 1 on ttys001",
    "READY vibemux root session",
    "● Bash(pnpm --filter @repo/app test)",
    "  ⎿ 13 passed",
    "",
    "diff --git a/src/demo.ts b/src/demo.ts",
    "@@ -1,1 +1,2 @@",
    "-const oldVal = 1;",
    "+const newVal = 2;",
    "",
    "RUN v5.1.0",
    "✓ test/app.test.vibe",
    "Tests  13 passed",
    "",
    "$ git status",
    "  On branch develop",
    "",
  ].join("\n");
  const snapshot: ConnectedSnapshot = {
    ...base,
    sessions: base.sessions.map((s) =>
      s.id === "vibemux" ? { ...s, recentOutput: structuredOutput } : s,
    ),
  };

  const streamCallbacks = new Map<string, (chunk: StreamChunkEvent) => void>();
  const rawInputs: { readonly sessionId: string; readonly text: string }[] = [];
  const resizeCalls: { readonly sessionId: string; readonly cols: number; readonly rows: number }[] = [];
  const posted: { readonly path: string; readonly body: Record<string, unknown> }[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: (path, body) => {
      posted.push({ path, body });
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    sendRawInput: (sessionId, text) => {
      rawInputs.push({ sessionId, text });
      return Promise.resolve({ ok: true });
    },
    resizeSession: (sessionId, cols, rows) => {
      resizeCalls.push({ sessionId, cols, rows });
      return Promise.resolve({ ok: true, cols, rows });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: (sessionId, onChunk) => {
      streamCallbacks.set(sessionId, onChunk);
      return () => {
        streamCallbacks.delete(sessionId);
      };
    },
  };

  await openWith(transport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");

  const terminalLog = page.getByRole("log", { name: "Session terminal output" });
  await expect.element(terminalLog.getByText(/READY vibemux root session/)).toBeVisible();
  const detailsEls = document.querySelectorAll('div[role="log"] details');
  expect(detailsEls.length).toBe(4);
  const bashSummary = terminalLog.getByText("Bash(pnpm --filter @repo/app test)");
  await expect.element(bashSummary).toBeVisible();
  await userEvent.click(bashSummary);
  await expect.element(terminalLog.getByText(/13 passed/).first()).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Terminal", exact: true }));
  await expect.element(page.getByRole("region", { name: "Interactive VT100 terminal" })).toBeVisible();
  await expect.poll(() => document.querySelector(".xterm") !== null).toBe(true);
  await expect.poll(() => resizeCalls.length).toBeGreaterThan(0);
  expect(resizeCalls[0]?.sessionId).toBe("vibemux");

  const xtermInput = document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
  expect(xtermInput).toBeTruthy();
  if (xtermInput) {
    xtermInput.focus();
    await userEvent.keyboard("ls");
  }
  await expect.poll(() => rawInputs.map((item) => item.text).join("")).toContain("ls");

  streamCallbacks.get("vibemux")?.({
    seq: 2,
    text: "VT100 live delta\r\n",
    oscState: "working",
    status: "working",
  });

  await userEvent.click(page.getByRole("button", { name: "Clean", exact: true }));
  await expect.element(page.getByRole("log", { name: "Session terminal output" })).toBeVisible();
  await expect.poll(() => document.querySelector(".xterm") === null).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Terminal", exact: true }));
  await expect.element(page.getByRole("region", { name: "Interactive VT100 terminal" })).toBeVisible();
  await expect.poll(() => document.querySelector(".xterm") !== null).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "Clean", exact: true }));
  await expect.element(page.getByRole("log", { name: "Session terminal output" })).toBeVisible();
  await expect.poll(() => document.querySelector(".xterm") === null).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Split", exact: true }));
  await expect.element(page.getByRole("region", { name: "Primary workspace pane" })).toBeVisible();
  await expect.element(page.getByRole("region", { name: "Split workspace pane" })).toBeVisible();
  await expect.poll(() => streamCallbacks.has("vibemux") && streamCallbacks.has("child-codex-1")).toBe(true);

  streamCallbacks.get("child-codex-1")?.({
    seq: 1,
    text: "Secondary pane live output\n",
    oscState: "working",
    status: "working",
  });
  await expect
    .element(
      page
        .getByRole("log", { name: "Split session terminal output" })
        .getByText(/Secondary pane live output/),
    )
    .toBeVisible();

  await userEvent.selectOptions(page.getByLabelText("Split pane session"), "alpha");
  await expect.poll(() => streamCallbacks.has("alpha")).toBe(true);
  await userEvent.type(page.getByLabelText("Send command to split session"), "check alpha");
  await userEvent.click(
    page.getByRole("region", { name: "Split workspace pane" }).getByRole("button", { name: "Send", exact: true }),
  );
  expect(
    posted.some(
      (call) => call.path === "/api/sessions/alpha/send" && call.body.text === "check alpha",
    ),
  ).toBe(true);

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await userEvent.click(page.getByRole("button", { name: "Close Split" }));
  await expect.element(page.getByRole("region", { name: "Split workspace pane" })).not.toBeInTheDocument();
});

it("adds inline diff review comments to send one prompt and attaches pasted/picked images as removable chips", async () => {
  const posted: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const uploads: { readonly sessionId: string; readonly request: AttachmentUploadRequest }[] = [];
  let uploadSeq = 0;

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(makeLiveSnapshot()),
    postAction: (path, body) => {
      posted.push({ path, body });
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    fetchCheckpoints: () => Promise.resolve([]),
    fetchDiff: () =>
      Promise.resolve({
        sessionId: "vibemux",
        fromTurn: 1,
        toTurn: null,
        files: [{ path: "src/App.tsx", additions: 1, deletions: 1 }],
        patch:
          "diff --git a/src/App.tsx b/src/App.tsx\n--- a/src/App.tsx\n+++ b/src/App.tsx\n@@ -10,2 +10,2 @@\n-export const old = false;\n+export const ok = true;\n",
        truncated: false,
      }),
    uploadAttachment: (sessionId, request) => {
      uploadSeq += 1;
      uploads.push({ sessionId, request });
      const id = `att-${uploadSeq}`;
      return Promise.resolve({
        ok: true,
        attachment: {
          id,
          sessionId,
          filename: request.filename,
          mimeType: request.mimeType,
          bytes: request.bytes.byteLength,
          path: `/tmp/vibemux/attachments/${sessionId}/${id}-${request.filename}`,
          url: `/api/sessions/${sessionId}/attachments/${id}`,
          createdAt: 1700000000000 + uploadSeq,
        },
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");

  await userEvent.click(page.getByRole("button", { name: "Diff" }));
  await userEvent.click(page.getByRole("button", { name: /\+export const ok = true;/ }));
  await userEvent.type(page.getByLabelText("Inline diff comment"), "Add strict runtime guard");
  await userEvent.click(page.getByRole("button", { name: "Add Comment" }));
  await expect.element(page.getByText("Add strict runtime guard")).toBeVisible();
  await expect.element(page.getByText("src/App.tsx:10").first()).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: /-export const old = false;/ }));
  await userEvent.type(page.getByLabelText("Inline diff comment"), "Keep backward export");
  await userEvent.click(page.getByRole("button", { name: "Add Comment" }));

  const sendReviewBtn = page.getByRole("button", { name: "Send 2 Comments to Agent" });
  await expect.element(sendReviewBtn).toBeVisible();
  await userEvent.click(sendReviewBtn);

  const reviewCall = posted.find(
    (call) =>
      call.path === "/api/sessions/vibemux/send" &&
      typeof call.body.text === "string" &&
      call.body.text.includes("Add strict runtime guard") &&
      call.body.text.includes("Keep backward export") &&
      call.body.text.includes("src/App.tsx:10"),
  );
  expect(reviewCall).toBeTruthy();
  await expect.element(sendReviewBtn).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Close diff inspector" }));

  const fileInput = document.querySelector<HTMLInputElement>(
    'input[aria-label="Upload image or file attachment"]',
  );
  expect(fileInput).toBeTruthy();
  if (fileInput) {
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "layout.png", {
      type: "image/png",
    });
    const dt = new DataTransfer();
    dt.items.add(pngFile);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  await expect.poll(() => uploads.length).toBe(1);
  await expect.element(page.getByText("layout.png")).toBeVisible();

  const secondFile = new File([new Uint8Array([137, 80, 78, 71, 0])], "extra.png", {
    type: "image/png",
  });
  const textarea = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Send command or @mention prompt"]',
  );
  expect(textarea).toBeTruthy();
  if (textarea) {
    const pasteData = new DataTransfer();
    pasteData.items.add(secondFile);
    textarea.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: pasteData, bubbles: true, cancelable: true }),
    );
  }
  await expect.poll(() => uploads.length).toBe(2);
  await expect.element(page.getByText("extra.png")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Remove attachment extra.png" }));
  await expect.element(page.getByText("extra.png")).not.toBeInTheDocument();

  await userEvent.type(page.getByLabelText("Send command or @mention prompt"), "Check screenshot");
  await userEvent.click(page.getByRole("button", { name: "Send", exact: true }));
  expect(
    posted.some(
      (call) =>
        call.path === "/api/sessions/vibemux/send" &&
        call.body.text ===
          "Check screenshot\n[Attached image: /tmp/vibemux/attachments/vibemux/att-1-layout.png]",
    ),
  ).toBe(true);
  await expect.element(page.getByText("layout.png")).not.toBeInTheDocument();
});

it("manages 3 Safety Postures and Push Webhook / init.lua config in PanelMesh", async () => {
  let currentPosture: SafetyPosture = "supervised";
  const postureCalls: SafetyPosture[] = [];
  const savedConfigs: ConfigUpdateRequest[] = [];
  let configData: ConfigResponse = {
    config: {
      voice: { defaultVoiceId: "af_heart" },
      notifications: {
        webhookUrl: "https://ntfy.sh/existing",
        webhookBearer: "***",
        onBlocked: true,
        onApproval: true,
        onDone: false,
      },
      terminal: { defaultMode: "clean", fontSize: 13 },
      keybindings: {},
      hooks: [],
    },
    configJsonPath: "/Users/dev/.vibemux/config.json",
    initLuaPath: "/Users/dev/.vibemux/init.lua",
    initLuaPresent: true,
    initLuaRaw: 'vibemux.setup { terminal = { defaultMode = "clean" } }',
  };

  const meshTransport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve({ ...makeLiveSnapshot(), posture: currentPosture }),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchPosture: () => Promise.resolve(currentPosture),
    updatePosture: (next) => {
      postureCalls.push(next);
      currentPosture = next;
      return Promise.resolve({ ok: true, posture: next });
    },
    fetchConfig: () => Promise.resolve(configData),
    updateConfig: (request) => {
      savedConfigs.push(request);
      configData = {
        ...configData,
        config: {
          ...configData.config,
          notifications: {
            ...configData.config.notifications,
            ...(request.config?.notifications ?? {}),
          },
          terminal: {
            ...configData.config.terminal,
            ...(request.config?.terminal ?? {}),
          },
        },
        ...(request.initLuaRaw !== undefined
          ? { initLuaRaw: request.initLuaRaw, initLuaPresent: true }
          : {}),
      };
      return Promise.resolve({ ok: true, data: configData });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(meshTransport);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelMesh");

  const postureGroup = page.getByRole("group", { name: "Safety posture" });
  await expect.element(postureGroup.getByRole("button", { name: "Supervised" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await userEvent.click(postureGroup.getByRole("button", { name: "Paranoid" }));
  await expect.poll(() => postureCalls).toEqual(["paranoid"]);
  await expect.element(postureGroup.getByRole("button", { name: "Paranoid" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await userEvent.click(postureGroup.getByRole("button", { name: "Autonomous" }));
  await expect.poll(() => postureCalls).toEqual(["paranoid", "autonomous"]);
  await expect.element(postureGroup.getByRole("button", { name: "Autonomous" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const webhookInput = page.getByLabelText("Push Webhook / ntfy URL");
  await expect.element(webhookInput).toHaveValue("https://ntfy.sh/existing");
  await userEvent.clear(webhookInput);
  await userEvent.type(webhookInput, "https://ntfy.sh/vibemux-alerts");

  const onDoneBox = page.getByRole("checkbox", { name: "On Done" });
  await userEvent.click(onDoneBox);
  await expect.element(onDoneBox).toHaveAttribute("aria-checked", "true");

  const luaArea = page.getByLabelText("init.lua Configuration");
  await userEvent.fill(luaArea, "vibemux.setup { notifications = { onDone = true } }");

  await userEvent.click(page.getByRole("button", { name: "Save Config" }));
  await expect.poll(() => savedConfigs.length).toBe(1);
  expect(savedConfigs[0]).toEqual({
    config: {
      notifications: {
        webhookUrl: "https://ntfy.sh/vibemux-alerts",
        webhookBearer: "***",
        onBlocked: true,
        onApproval: true,
        onDone: true,
      },
      terminal: {
        defaultMode: "clean",
      },
    },
    initLuaRaw: "vibemux.setup { notifications = { onDone = true } }",
  });
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("pins Vibe Coordinator, switches brains, and routes sends + raw Terminal", async () => {
  await page.viewport(1440, 900);
  const base = makeLiveSnapshot();
  const baseSession = base.sessions[0];
  if (!baseSession) throw new Error("Missing base session");
  const coordSession = {
    ...baseSession,
    id: VIBE_COORDINATOR_SESSION_ID,
    projectId: VIBE_COORDINATOR_SESSION_ID,
    parentId: null,
    rootId: VIBE_COORDINATOR_SESSION_ID,
    harness: "claude",
    branch: "coordinator",
    oscState: "idle",
    status: "idle",
    oscMessage: "",
    recentOutput: "Vibe Coordinator online across all workspaces\n",
  };

  let brain: CoordinatorBrainWire = "auto";
  const brainUpdates: CoordinatorBrainWire[] = [];
  const coordinatorSends: CoordinatorSendRequest[] = [];

  const buildStatus = (): CoordinatorStatusResponse => {
    const activeHarness = brain === "codex" ? "codex" : "claude";
    return {
      session: { ...coordSession, harness: activeHarness },
      brain,
      activeHarness,
      availableHarnesses: ["claude", "codex", "shell"],
      contextSummary: {
        projects: 2,
        activeSessions: 4,
        onlineNodes: 2,
        sshHosts: 1,
        discoveredChats: 9,
        posture: "supervised",
      },
    };
  };

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => {
      const activeHarness = brain === "codex" ? "codex" : "claude";
      return Promise.resolve({
        ...base,
        posture: "supervised",
        coordinator: {
          sessionId: VIBE_COORDINATOR_SESSION_ID,
          brain,
          activeHarness,
          availableHarnesses: ["claude", "codex", "shell"],
        },
        sessions: [{ ...coordSession, harness: activeHarness }, ...base.sessions],
      });
    },
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchCoordinator: () => Promise.resolve(buildStatus()),
    updateCoordinatorBrain: (nextBrain) => {
      brainUpdates.push(nextBrain);
      brain = nextBrain;
      return Promise.resolve({ ok: true, data: buildStatus() });
    },
    sendCoordinator: (request) => {
      coordinatorSends.push(request);
      return Promise.resolve({ ok: true, sent: true, session: buildStatus().session });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await expect.element(page.getByRole("status", { name: "Connection phase" })).toHaveTextContent("ConnLive");

  const coordSidebarBtn = page.getByRole("button", { name: "Vibe Coordinator" });
  await expect.element(coordSidebarBtn).toBeVisible();
  await expect.element(coordSidebarBtn.getByText("Auto · Claude")).toBeVisible();

  const workspacesHeader = Array.from(document.querySelectorAll("aside span")).find(
    (el) => el.textContent.trim() === "Workspaces",
  );
  const coordDomBtn = document.querySelector<HTMLButtonElement>('aside button[aria-label="Vibe Coordinator"]');
  expect(workspacesHeader).toBeTruthy();
  expect(coordDomBtn).toBeTruthy();
  if (workspacesHeader && coordDomBtn) {
    expect(coordDomBtn.getBoundingClientRect().top).toBeLessThan(
      workspacesHeader.getBoundingClientRect().top,
    );
  }

  await userEvent.click(coordSidebarBtn);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent("PanelCoordinator");
  await expect.element(page.getByRole("status", { name: "Coordinator brain" })).toHaveTextContent("BrainAuto");
  const statusStrip = document.querySelector<HTMLElement>('div[aria-label="Control plane status summary"]');
  expect(statusStrip).toBeTruthy();
  expect(statusStrip?.querySelectorAll(".rounded-full").length).toBe(0);
  await expect.element(page.getByText("2 repos")).toBeVisible();
  await expect.element(page.getByText("2 online")).toBeVisible();
  await expect.element(page.getByText("1 SSH")).toBeVisible();
  await expect.element(page.getByText("9 chats")).toBeVisible();
  await expect.element(page.getByText("Supervised")).toBeVisible();

  const brainGroup = page.getByRole("group", { name: "Coordinator brain" });
  await userEvent.click(brainGroup.getByRole("button", { name: "Claude", exact: true }));
  await expect.poll(() => brainUpdates).toEqual(["claude"]);
  await expect.element(page.getByRole("status", { name: "Coordinator brain" })).toHaveTextContent("BrainClaude");

  await userEvent.click(brainGroup.getByRole("button", { name: "Codex", exact: true }));
  await expect.poll(() => brainUpdates).toEqual(["claude", "codex"]);
  await expect.element(page.getByRole("status", { name: "Coordinator brain" })).toHaveTextContent("BrainCodex");

  await userEvent.type(page.getByLabelText("Send command or @mention prompt"), "Check fleet health");
  await userEvent.click(page.getByRole("button", { name: "Send", exact: true }));
  await expect.poll(() => coordinatorSends.some((s) => s.text === "Check fleet health")).toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Terminal", exact: true }));
  await expect
    .element(page.getByRole("region", { name: "Coordinator interactive VT100 terminal" }))
    .toBeVisible();
  const xtermInput = document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
  expect(xtermInput).toBeTruthy();
  if (xtermInput) {
    xtermInput.focus();
    await userEvent.keyboard("hi");
  }
  await expect
    .poll(() =>
      coordinatorSends
        .filter((s) => s.mode === "raw")
        .map((s) => s.text)
        .join(""),
    )
    .toContain("hi");

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await userEvent.click(page.getByRole("button", { name: "Clean", exact: true }));
  await expect.element(page.getByRole("log", { name: "Vibe Coordinator output" })).toBeVisible();
  await page.viewport(390, 844);
  await expect.element(page.getByRole("button", { name: "Vibe Coordinator" })).toBeDisabled();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("auto-scrolls PanelChats, live-tails chats.update, renders Markdown, and hands off", async () => {
  await page.viewport(1440, 900);
  const now = Date.now();
  const base = makeLiveSnapshot();
  const baseSession = base.sessions[0];
  if (!baseSession) throw new Error("Missing base session");
  const coordSession = {
    ...baseSession,
    id: VIBE_COORDINATOR_SESSION_ID,
    projectId: VIBE_COORDINATOR_SESSION_ID,
    parentId: null,
    rootId: VIBE_COORDINATOR_SESSION_ID,
    branch: "coordinator",
    recentOutput: "Coordinator received handoff\n",
  };

  let messages: DiscoveredChatMessage[] = Array.from({ length: 24 }, (_, idx) => ({
    role: idx % 2 === 0 ? "user" : "assistant",
    text:
      idx === 23
        ? "## Verification Report\n\nAll **checks** passed using `pnpm test`.\n\n```ts\nexport const ready = true;\n```"
        : `Historical turn #${idx + 1}: reviewing long transcript details for sticky bottom scroll verification.`,
    timestamp: now - (25 - idx) * 1000,
  }));

  const chatSummary: DiscoveredChatSummary = {
    id: "ag-long-1",
    source: "antigravity",
    title: "Long live Antigravity thread",
    preview: "All checks passed",
    projectName: "vibemux",
    updatedAt: now - 10_000,
    messageCount: messages.length,
    resumable: false,
    runState: "running",
    nodeId: "local",
    deviceName: "MacBook-Pro.local",
  };

  const sseHooks: { push: ((event?: ControlPlaneSseEvent) => void) | null } = { push: null };
  const handoffCalls: { readonly source: string; readonly id: string }[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () =>
      Promise.resolve({
        ...base,
        coordinator: {
          sessionId: VIBE_COORDINATOR_SESSION_ID,
          brain: "auto",
          activeHarness: "claude",
          availableHarnesses: ["claude", "codex"],
        },
        sessions: [coordSession, ...base.sessions],
      }),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchDiscoveredChats: () =>
      Promise.resolve({
        chats: [{ ...chatSummary, messageCount: messages.length, updatedAt: Date.now() }],
        counts: { antigravity: 1, claude: 0, codex: 0, total: 1 },
        scannedAt: Date.now(),
      }),
    fetchDiscoveredChatDetail: () =>
      Promise.resolve({
        summary: { ...chatSummary, messageCount: messages.length, updatedAt: Date.now() },
        messages,
        truncated: false,
      }),
    handoffDiscoveredChat: (source, id) => {
      handoffCalls.push({ source, id });
      return Promise.resolve({ ok: true, session: coordSession, summary: chatSummary });
    },
    subscribeEvents: (onEvent) => {
      sseHooks.push = onEvent;
      return () => {
        sseHooks.push = null;
      };
    },
    subscribeSessionStream: () => () => {},
  };

  await openWith(
    transport,
    'div[aria-label="Chat transcript scroll container"] { height: 240px; overflow-y: auto; }',
  );
  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await expect.element(page.getByText("Live", { exact: true }).first()).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /Long live Antigravity thread/ }));

  await expect.element(page.getByText("Verification Report")).toBeVisible();
  await expect.element(page.getByText("export const ready = true;")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Copy code block" }));
  await expect.element(page.getByRole("button", { name: "Copied code block" })).toBeVisible();

  const scroller = document.querySelector<HTMLDivElement>(
    'div[aria-label="Chat transcript scroll container"]',
  );
  expect(scroller).toBeTruthy();
  await expect
    .poll(() => {
      if (!scroller) return false;
      return (
        scroller.scrollHeight > scroller.clientHeight + 40 &&
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24
      );
    })
    .toBe(true);
  await expect.element(page.getByRole("status", { name: "Scroll mode" })).toHaveTextContent(
    "ScrollFollowBottom",
  );

  if (scroller) {
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event("scroll"));
  }
  await expect.element(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await expect.element(page.getByRole("status", { name: "Scroll mode" })).toHaveTextContent(
    "ScrollBrowsingHistory",
  );

  messages = [
    ...messages,
    { role: "assistant", text: "Live streamed update while reading history", timestamp: Date.now() },
  ];
  sseHooks.push?.("chats.update");
  await expect
    .element(page.getByText("Live streamed update while reading history"))
    .toBeInTheDocument();
  expect(scroller?.scrollTop ?? 999).toBeLessThan(100);

  await userEvent.click(page.getByRole("button", { name: "Jump to latest" }));
  await expect.element(page.getByRole("button", { name: "Jump to latest" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("status", { name: "Scroll mode" })).toHaveTextContent(
    "ScrollFollowBottom",
  );
  await expect
    .poll(() =>
      scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24 : false,
    )
    .toBe(true);

  messages = [
    ...messages,
    { role: "assistant", text: "Auto-followed final live message", timestamp: Date.now() },
  ];
  sseHooks.push?.("chats.update");
  await expect.element(page.getByText("Auto-followed final live message")).toBeVisible();
  await expect
    .poll(() =>
      scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24 : false,
    )
    .toBe(true);

  await userEvent.click(page.getByRole("button", { name: "Continue in Vibe Coordinator" }));
  expect(handoffCalls).toEqual([{ source: "antigravity", id: "ag-long-1" }]);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent(
    "PanelCoordinator",
  );
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("searches Coordinator, local chats, and SSH hosts in Cmd+K and tracks paneCount", async () => {
  await page.viewport(1440, 900);
  const base = makeLiveSnapshot();
  const tallOutput = Array.from(
    { length: 70 },
    (_, i) => `output line #${i + 1}: compiling workspace module`,
  ).join("\n");
  let snapshot: ConnectedSnapshot = {
    ...base,
    coordinator: {
      sessionId: VIBE_COORDINATOR_SESSION_ID,
      brain: "auto",
      activeHarness: "claude",
      availableHarnesses: ["claude", "codex"],
    },
    sessions: base.sessions.map((s) =>
      s.id === "vibemux" ? { ...s, lineCount: 70, recentOutput: tallOutput } : s,
    ),
  };

  const discoveredChat: DiscoveredChatSummary = {
    id: "codex-search-1",
    source: "codex",
    title: "Markdown streaming audit",
    preview: "Checked safe JSX blocks",
    projectName: "vibemux",
    updatedAt: Date.now() - 30_000,
    messageCount: 6,
    resumable: true,
    nodeId: "local",
    deviceName: "MacBook-Pro.local",
  };
  const openedSsh: string[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchDiscoveredChats: () =>
      Promise.resolve({
        chats: [discoveredChat],
        counts: { antigravity: 0, claude: 0, codex: 1, total: 1 },
        scannedAt: Date.now(),
      }),
    fetchDiscoveredChatDetail: () =>
      Promise.resolve({
        summary: discoveredChat,
        messages: [{ role: "assistant", text: "Markdown audit complete", timestamp: Date.now() }],
        truncated: false,
      }),
    fetchSshHosts: () =>
      Promise.resolve([
        {
          alias: "elizavps",
          hostname: "1.2.3.4",
          user: "root",
          port: 22,
          endpoint: "ssh://elizavps",
        },
      ]),
    openSshSession: (req) => {
      openedSsh.push(req.host);
      const baseSession = base.sessions[0];
      const baseProject = base.projects[0];
      if (!baseSession || !baseProject) {
        return Promise.resolve({ ok: false, error: "Missing base session" });
      }
      const sshSession = {
        ...baseSession,
        id: "ssh-palette-1",
        projectId: "vibemux",
        parentId: "vibemux",
        harness: "shell",
        recentOutput: "SSH palette terminal ready\n",
      };
      snapshot = { ...snapshot, sessions: [...snapshot.sessions, sshSession] };
      return Promise.resolve({
        ok: true,
        host: req.host,
        session: sshSession,
        project: baseProject,
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(
    transport,
    'div[role="log"][aria-label="Session terminal output"] { height: 240px; overflow-y: auto; }',
  );
  await expect.element(page.getByRole("status", { name: "Pane count" })).toHaveTextContent("1");

  const termLog = document.querySelector<HTMLDivElement>('div[role="log"][aria-label="Session terminal output"]');
  expect(termLog).toBeTruthy();
  await expect
    .poll(() =>
      termLog
        ? termLog.scrollHeight > termLog.clientHeight + 40 &&
          termLog.scrollHeight - termLog.scrollTop - termLog.clientHeight <= 24
        : false,
    )
    .toBe(true);

  if (termLog) {
    termLog.scrollTop = 0;
    termLog.dispatchEvent(new Event("scroll"));
  }
  await expect.element(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Jump to latest" }));
  await expect.element(page.getByRole("status", { name: "Scroll mode" })).toHaveTextContent(
    "ScrollFollowBottom",
  );

  await userEvent.click(page.getByRole("button", { name: "Split", exact: true }));
  await expect.element(page.getByRole("status", { name: "Pane count" })).toHaveTextContent("2");
  await userEvent.click(page.getByRole("button", { name: "Close Split" }));
  await expect.element(page.getByRole("status", { name: "Pane count" })).toHaveTextContent("1");

  await userEvent.click(page.getByRole("button", { name: "Open command palette" }));
  const paletteInput = page.getByLabelText("Command palette and FTS5 archive search");
  await userEvent.type(paletteInput, "Coordinator");
  await userEvent.click(
    page.getByRole("dialog").getByRole("button", { name: /Vibe Coordinator/ }),
  );
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent(
    "PanelCoordinator",
  );

  await userEvent.click(page.getByRole("button", { name: "Open command palette" }));
  await userEvent.type(
    page.getByLabelText("Command palette and FTS5 archive search"),
    "Markdown streaming audit",
  );
  await userEvent.click(
    page.getByRole("dialog").getByRole("button", { name: /Markdown streaming audit/ }),
  );
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent(
    "PanelChats",
  );
  await expect.element(page.getByText("Markdown audit complete")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Open command palette" }));
  await userEvent.type(page.getByLabelText("Command palette and FTS5 archive search"), "elizavps");
  await userEvent.click(page.getByRole("dialog").getByRole("button", { name: /elizavps/ }));
  expect(openedSsh).toEqual(["elizavps"]);
  await expect.element(page.getByRole("status", { name: "Active panel" })).toHaveTextContent(
    "PanelWorkspace",
  );
  await expect.element(page.getByRole("log", { name: "Session terminal output" })).toHaveTextContent(
    "SSH palette terminal ready",
  );
});

it("runs Ping All Nodes with latency & CLI pills, pairs a peer Mac, and opens Setup Script drawer", async () => {
  await page.viewport(1440, 900);
  let snapshot = makeLiveSnapshot();
  const pairedRequests: PairPeerRequest[] = [];
  const bootstrapRequests: { readonly host: string; readonly kind?: NodeBootstrapKind }[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchSshHosts: () =>
      Promise.resolve([
        {
          alias: "pi-cluster",
          hostname: "10.20.30.40",
          user: "pi",
          port: 22,
          endpoint: "ssh://pi-cluster",
        },
      ]),
    pingNodes: () => {
      snapshot = {
        ...snapshot,
        nodes: snapshot.nodes.map((node) =>
          node.id === "locked-vps" ? { ...node, online: false } : { ...node, online: true },
        ),
      };
      return Promise.resolve({
        ok: true,
        results: [
          {
            nodeId: "mac-local",
            reachable: true,
            latencyMs: 14,
            detectedClis: ["claude", "codex", "node", "git"],
            checkedAt: Date.now(),
          },
          {
            nodeId: "pi-home",
            reachable: true,
            latencyMs: 28,
            detectedClis: ["node", "git"],
            checkedAt: Date.now(),
          },
          {
            nodeId: "locked-vps",
            reachable: false,
            latencyMs: 4000,
            detectedClis: [],
            error: "Connection refused",
            checkedAt: Date.now(),
          },
        ],
      });
    },
    pairPeerNode: (req) => {
      pairedRequests.push(req);
      const pairedNode = {
        id: "mac-studio-peer",
        name: req.name || "Mac Studio Peer",
        kind: req.kind || "Mac",
        endpoint: "http://100.64.0.77:4390",
        online: true,
        capabilities: ["claude", "codex"],
        lastSeenAt: Date.now(),
        hasToken: true,
      };
      snapshot = { ...snapshot, nodes: [...snapshot.nodes, pairedNode] };
      return Promise.resolve({ ok: true, node: pairedNode, paired: true });
    },
    fetchNodeBootstrapScript: (host, kind) => {
      bootstrapRequests.push({ host, ...(kind ? { kind } : {}) });
      const resolvedKind: NodeBootstrapKind = kind ?? "LinuxVps";
      return Promise.resolve({
        ok: true,
        script: {
          host,
          kind: resolvedKind,
          installCommand: `ssh ${host} 'curl -fsSL https://vibemux.dev/install.sh | sh'`,
          serviceFileName:
            resolvedKind === "Mac" ? "dev.vibemux.daemon.plist" : "vibemux.service",
          serviceContent:
            resolvedKind === "Mac"
              ? "<plist><dict><key>Label</key><string>dev.vibemux.daemon</string></dict></plist>"
              : "[Unit]\nDescription=Vibemux Control Plane\n[Service]\nExecStart=vibemux daemon start\n",
          notes: ["Keep daemon bound to loopback or Tailscale interface."],
        },
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByText("MacBook Studio")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Ping All Nodes" }));
  await expect.element(page.getByText("14 ms")).toBeVisible();
  await expect.element(page.getByText("28 ms")).toBeVisible();
  await expect.element(page.getByText("Reachable").first()).toBeVisible();
  await expect.element(page.getByText("Unreachable")).toBeVisible();
  await expect.element(page.getByText("Connection refused")).toBeVisible();
  await expect.element(page.getByText("node", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText("git", { exact: true }).first()).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Pair Peer Mac" }));
  await expect.element(page.getByRole("form", { name: "Pair Peer Mac form" })).toBeVisible();
  await userEvent.type(
    page.getByLabelText("Peer Pairing Link"),
    "vibemux://pair#pair=eyJ1cmwiOiJodHRwOi8vMTAwLjY0LjAuNzc6NDM5MCIsImNvZGUiOiJzdHVkaW8ifQ",
  );
  await userEvent.type(page.getByLabelText("Name (optional)"), "Studio Lab Mac");
  await userEvent.click(page.getByRole("button", { name: "Pair Peer", exact: true }));
  await expect.poll(() => pairedRequests.length).toBe(1);
  await expect.element(page.getByText("Studio Lab Mac")).toBeVisible();
  await expect.element(page.getByText("Paired token")).toBeVisible();
  await expect.element(page.getByRole("form", { name: "Pair Peer Mac form" })).not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "Setup Script for pi-cluster" }));
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByText("vibemux.service").first()).toBeVisible();
  await expect
    .element(page.getByText(/ssh pi-cluster 'curl -fsSL https:\/\/vibemux\.dev\/install\.sh \| sh'/))
    .toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Copy install command" }));
  await expect.element(page.getByRole("button", { name: "Copied install command" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "macOS", exact: true }));
  await expect.element(page.getByText("dev.vibemux.daemon.plist").first()).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Copy service unit" }));
  await expect.element(page.getByRole("button", { name: "Copied service unit" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Done" }));
  expect(bootstrapRequests).toEqual([
    { host: "pi-cluster", kind: "LinuxVps" },
    { host: "pi-cluster", kind: "Mac" },
  ]);

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  await expect.element(page.getByRole("button", { name: "Ping All Nodes" })).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("searches, highlights, filters, and jumps across matches in PanelChats, PanelWorkspace, and PanelCoordinator", async () => {
  await page.viewport(1440, 900);
  const now = Date.now();
  const base = makeLiveSnapshot();
  const baseSession = base.sessions[0];
  if (!baseSession) throw new Error("Missing base session");

  const workspaceOutput = [
    "Booting control plane workspace",
    "● Bash(pnpm test)",
    "  ⎿ latency probe: 14 ms on pi-home",
    "Finished first check cleanly",
    "Verified latency probe: 28 ms on mac-studio",
    "All workspace builds green",
  ].join("\n");

  const coordSession = {
    ...baseSession,
    id: VIBE_COORDINATOR_SESSION_ID,
    projectId: VIBE_COORDINATOR_SESSION_ID,
    parentId: null,
    rootId: VIBE_COORDINATOR_SESSION_ID,
    branch: "coordinator",
    recentOutput:
      "Coordinator fleet audit started\nPeer token verified for mac-studio\nPeer token synced across fleet\n",
  };

  const chatMessages: DiscoveredChatMessage[] = Array.from({ length: 18 }, (_, idx) => ({
    role: idx % 2 === 0 ? "user" : "assistant",
    text:
      idx === 1 || idx === 16
        ? `Turn ${idx + 1}: verified **sentinel-match** inside transcript`
        : `Turn ${idx + 1}: routine engineering discussion without target keyword.`,
    timestamp: now - (20 - idx) * 1000,
  }));

  const chatSummary: DiscoveredChatSummary = {
    id: "claude-search-1",
    source: "claude",
    title: "Fleet Search Thread",
    preview: "verified sentinel-match",
    projectName: "vibemux",
    updatedAt: now - 5000,
    messageCount: chatMessages.length,
    resumable: true,
    nodeId: "local",
    deviceName: "MacBook-Pro.local",
  };

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () =>
      Promise.resolve({
        ...base,
        coordinator: {
          sessionId: VIBE_COORDINATOR_SESSION_ID,
          brain: "auto",
          activeHarness: "claude",
          availableHarnesses: ["claude", "codex"],
        },
        sessions: [
          coordSession,
          ...base.sessions.map((s) =>
            s.id === "vibemux" ? { ...s, lineCount: 6, recentOutput: workspaceOutput } : s,
          ),
        ],
      }),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchDiscoveredChats: () =>
      Promise.resolve({
        chats: [chatSummary],
        counts: { antigravity: 0, claude: 1, codex: 0, total: 1 },
        scannedAt: now,
      }),
    fetchDiscoveredChatDetail: () =>
      Promise.resolve({ summary: chatSummary, messages: chatMessages, truncated: false }),
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(
    transport,
    'div[aria-label="Chat transcript scroll container"] { height: 220px; overflow-y: auto; }',
  );

  await userEvent.click(page.getByRole("button", { name: "Search terminal" }));
  const wsSearchInput = page.getByLabelText("Find in Session terminal output");
  await expect.element(wsSearchInput).toBeVisible();
  await userEvent.type(wsSearchInput, "latency probe");
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("1 / 2");
  await userEvent.click(page.getByRole("button", { name: "Next match" }));
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("2 / 2");
  await userEvent.click(page.getByRole("button", { name: "Matches only" }));
  await expect.element(page.getByText("All workspace builds green")).not.toBeInTheDocument();
  await expect.element(page.getByText(/28 ms on mac-studio/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(wsSearchInput).not.toBeInTheDocument();
  await expect.element(page.getByText("All workspace builds green")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Vibe Coordinator" }));
  await userEvent.click(page.getByRole("button", { name: "Search coordinator transcript" }));
  const coordSearchInput = page.getByLabelText("Find in Vibe Coordinator output");
  await userEvent.type(coordSearchInput, "Peer token");
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("1 / 2");
  await userEvent.click(page.getByRole("button", { name: "Matches only" }));
  await expect.element(page.getByText("Coordinator fleet audit started")).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Close search" }));
  await expect.element(page.getByText("Coordinator fleet audit started")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await userEvent.click(page.getByRole("button", { name: /Fleet Search Thread/ }));
  await expect.element(page.getByText("Turn 18: routine engineering discussion without target keyword.")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Search transcript" }));
  const chatSearchInput = page.getByLabelText("Find in chat transcript");
  await userEvent.type(chatSearchInput, "sentinel-match");
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("1 / 2");
  const scroller = document.querySelector<HTMLDivElement>(
    'div[aria-label="Chat transcript scroll container"]',
  );
  await expect.poll(() => scroller?.scrollTop ?? 9999).toBeLessThan(260);
  expect(document.querySelectorAll('ol[aria-label="Chat transcript"] mark').length).toBeGreaterThanOrEqual(2);

  await userEvent.click(page.getByRole("button", { name: "Next match" }));
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("2 / 2");
  await expect.poll(() => scroller?.scrollTop ?? 0).toBeGreaterThan(200);
  await userEvent.click(page.getByRole("button", { name: "Previous match" }));
  await expect.element(page.getByRole("status", { name: "Search match count" })).toHaveTextContent("1 / 2");

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await userEvent.click(page.getByRole("button", { name: "Clear search" }));
  await expect.element(chatSearchInput).toHaveValue("");
  await userEvent.click(page.getByRole("button", { name: "Close search" }));
  await expect.element(chatSearchInput).not.toBeInTheDocument();
});

it("renders WebPreviewPane with auto-detected URL chips, strict http(s) validation, and @vault picker chips in SessionComposer", async () => {
  await page.viewport(1440, 900);
  const base = makeLiveSnapshot();
  const baseSession = base.sessions[0];
  if (!baseSession) throw new Error("Missing base session");

  const sentPayloads: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const vaultQueries: string[] = [];
  const secretPointerTag =
    "[Nubstack Secret: Production API Key (cred_id: cred-prod-99) — resolve via nubstack MCP secret_handle; never print raw secret]";

  const coordSession = {
    ...baseSession,
    id: VIBE_COORDINATOR_SESSION_ID,
    projectId: VIBE_COORDINATOR_SESSION_ID,
    parentId: null,
    rootId: VIBE_COORDINATOR_SESSION_ID,
    branch: "coordinator",
    recentOutput: "Dev ready: localhost:4173\n",
  };

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () =>
      Promise.resolve({
        ...base,
        coordinator: {
          sessionId: VIBE_COORDINATOR_SESSION_ID,
          brain: "auto",
          activeHarness: "claude",
          availableHarnesses: ["claude", "codex"],
        },
        sessions: [coordSession, ...base.sessions],
      }),
    postAction: (path, body) => {
      sentPayloads.push({ path, body });
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    fetchSessionPreviewUrls: (sessionId) =>
      Promise.resolve({
        sessionId,
        urls: [
          {
            url: sessionId === VIBE_COORDINATOR_SESSION_ID ? "http://localhost:4173/" : "http://localhost:5173/",
            label: sessionId === VIBE_COORDINATOR_SESSION_ID ? "localhost:4173" : "localhost:5173",
            isLoopback: true,
            proxyPath: sessionId === VIBE_COORDINATOR_SESSION_ID ? "/preview/4173/" : "/preview/5173/",
          },
        ],
      }),
    searchVault: (query) => {
      vaultQueries.push(query);
      return Promise.resolve({
        available: true,
        items: [
          {
            id: "vault-deploy-1",
            title: "Deploy Runbook",
            snippet: "Run pnpm verify and inspect live telemetry before shipping.",
            kind: "note",
            space: "ops",
            sourceId: "src-ops",
            logicalPath: "/ops/deploy.md",
          },
        ],
        secrets: [
          {
            credId: "cred-prod-99",
            label: "Production API Key",
            pointerTag: secretPointerTag,
          },
        ],
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await userEvent.click(page.getByRole("button", { name: "Preview" }));
  await expect.element(page.getByRole("region", { name: "Web preview pane" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "localhost:5173" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "localhost:5173" }));
  const iframe = document.querySelector<HTMLIFrameElement>('section[aria-label="Web preview pane"] iframe');
  expect(iframe?.getAttribute("src")).toBe("http://localhost:5173/");
  expect(iframe?.getAttribute("sandbox")).toContain("allow-scripts");

  const urlInput = page.getByLabelText("Preview URL");
  await userEvent.clear(urlInput);
  await userEvent.type(urlInput, "javascript:alert(1)");
  await userEvent.click(page.getByRole("button", { name: "Go", exact: true }));
  await expect.element(page.getByText(/only http:\/\/ and https:\/\/ URLs are allowed/)).toBeVisible();
  expect(iframe?.getAttribute("src")).toBe("http://localhost:5173/");

  const composer = page.getByLabelText("Send command or @mention prompt");
  await userEvent.type(composer, "Prepare release @vault deploy");
  await expect.element(page.getByRole("dialog", { name: "Nubstack Vault picker" })).toBeVisible();
  await expect.poll(() => vaultQueries.includes("deploy")).toBe(true);
  await userEvent.click(page.getByRole("button", { name: /Deploy Runbook/ }));
  await expect.element(page.getByText("Vault: Deploy Runbook")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Vault" }));
  await expect.element(page.getByRole("dialog", { name: "Nubstack Vault picker" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /Production API Key/ }));
  await expect.element(page.getByText("Secret: Production API Key")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Send" }));
  await expect.poll(() => sentPayloads.some((p) => p.path.endsWith("/send"))).toBe(true);
  const sent = sentPayloads.find((p) => p.path.endsWith("/send"));
  const sentText = typeof sent?.body.text === "string" ? sent.body.text : "";
  expect(sentText).toContain("Prepare release");
  expect(sentText).toContain("[Vault: Deploy Runbook (ops)]");
  expect(sentText).toContain(secretPointerTag);
  expect(sentText).not.toContain("@vault");

  await userEvent.click(page.getByRole("button", { name: "Vibe Coordinator" }));
  await expect.element(page.getByRole("region", { name: "Web preview pane" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Refresh detected preview URLs" }));
  await expect.element(page.getByRole("button", { name: "localhost:4173" })).toBeVisible();

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("configures PanelMesh Screen/VNC URLs and creates or updates Antigravity chats in PanelChats", async () => {
  await page.viewport(1440, 900);
  const now = Date.now();
  const base = makeLiveSnapshot();
  let nodes = base.nodes.map((node, index) =>
    index === 0 ? { ...node, vncUrl: "vnc://mac-studio.local:5900" } : node,
  );
  const screenUpdates: { readonly nodeId: string; readonly vncUrl: string | null }[] = [];
  const agyCreateCalls: AntigravityCreateRequest[] = [];
  const agyPatchCalls: { readonly id: string; readonly request: AntigravityUpdateRequest }[] = [];
  let lsAttached = false;
  let chats: DiscoveredChatSummary[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve({ ...base, nodes }),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchVaultStatus: () =>
      Promise.resolve({
        available: true,
        daemonListening: true,
        dbPresent: true,
        itemCount: 24,
        threadCount: 6,
        secretCount: 2,
        peopleCount: 4,
      }),
    setNodeScreenUrl: (nodeId, vncUrl) => {
      screenUpdates.push({ nodeId, vncUrl });
      nodes = nodes.map((node) => {
        if (node.id !== nodeId) return node;
        if (vncUrl) return { ...node, vncUrl };
        return {
          id: node.id,
          name: node.name,
          kind: node.kind,
          endpoint: node.endpoint,
          online: node.online,
          capabilities: node.capabilities,
          ...(node.allowedCapabilities !== undefined
            ? { allowedCapabilities: node.allowedCapabilities }
            : {}),
          lastSeenAt: node.lastSeenAt,
          ...(node.hasToken !== undefined ? { hasToken: node.hasToken } : {}),
        };
      });
      return Promise.resolve({ ok: true, nodeId, vncUrl });
    },
    fetchDiscoveredChats: () =>
      Promise.resolve({
        chats,
        counts: { antigravity: chats.length, claude: 0, codex: 0, total: chats.length },
        scannedAt: now,
      }),
    fetchDiscoveredChatDetail: (source, id) => {
      const summary = chats.find((c) => c.source === source && c.id === id);
      if (!summary) return Promise.resolve(null);
      return Promise.resolve({
        summary,
        messages: [{ role: "user", text: "Audit Wave E integration", timestamp: now }],
        truncated: false,
      });
    },
    createAntigravityChat: (request) => {
      agyCreateCalls.push(request);
      if (!lsAttached) {
        return Promise.resolve({
          ok: false,
          code: "ANTIGRAVITY_UNAVAILABLE",
          status: 503,
          error: "Antigravity Local Service is not attached",
        });
      }
      const created: DiscoveredChatSummary = {
        id: "agy-wave-e-1",
        source: "antigravity",
        title: request.title || "Wave E Audit",
        preview: request.prompt,
        updatedAt: now,
        messageCount: 1,
        resumable: false,
        runState: "running",
        nodeId: "local",
        deviceName: "studio-mac.local",
      };
      chats = [created, ...chats];
      return Promise.resolve({
        ok: true,
        conversation: { id: created.id, title: created.title, runState: "running" },
      });
    },
    updateAntigravityChat: (id, request) => {
      agyPatchCalls.push({ id, request });
      return Promise.resolve({
        ok: true,
        conversation: { id, title: "Wave E Audit", runState: "running" },
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await userEvent.click(page.getByRole("button", { name: "Mesh" }));
  await expect.element(page.getByText(/Vault 24 items/)).toBeVisible();

  const vncLink = page.getByRole("link", { name: "Open screen for MacBook Studio" });
  await expect.element(vncLink).toHaveAttribute("href", "vnc://mac-studio.local:5900");

  await userEvent.click(page.getByRole("button", { name: "Screen for Raspberry Pi Home" }));
  const screenInput = page.getByLabelText("Screen URL for Raspberry Pi Home");
  await userEvent.type(screenInput, "javascript:alert(1)");
  await userEvent.click(page.getByRole("button", { name: "Save Screen" }));
  await expect.element(page.getByText(/Unsupported protocol/)).toBeVisible();

  await userEvent.clear(screenInput);
  await userEvent.type(screenInput, "https://novnc.local:6080/vnc.html");
  await userEvent.click(page.getByRole("button", { name: "Save Screen" }));
  await expect.poll(() => screenUpdates.length).toBe(1);
  await expect.element(page.getByRole("button", { name: "Open screen for Raspberry Pi Home" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Open screen for Raspberry Pi Home" }));
  await expect.element(page.getByRole("region", { name: "Web preview pane" })).toBeVisible();
  const screenIframe = document.querySelector<HTMLIFrameElement>(
    'section[aria-label="Web preview pane"] iframe',
  );
  expect(screenIframe?.getAttribute("src")).toBe("https://novnc.local:6080/vnc.html");
  await userEvent.click(page.getByRole("button", { name: "Close web preview" }));

  await userEvent.click(page.getByRole("button", { name: "Chats" }));
  await userEvent.click(page.getByRole("button", { name: "New Antigravity" }));
  await expect.element(page.getByRole("form", { name: "New Antigravity chat form" })).toBeVisible();
  await userEvent.type(page.getByLabelText("Antigravity title"), "Wave E Audit");
  await userEvent.type(page.getByLabelText("Antigravity prompt"), "Audit Wave E integration");
  await userEvent.click(page.getByRole("button", { name: "Pro", exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Start Antigravity" }));
  await expect.element(page.getByText(/ANTIGRAVITY_UNAVAILABLE/).first()).toBeVisible();

  lsAttached = true;
  await userEvent.click(page.getByRole("button", { name: "Start Antigravity" }));
  await expect.poll(() => agyCreateCalls.length).toBe(2);
  expect(agyCreateCalls[1]?.model).toBe("pro");
  await expect.element(page.getByRole("heading", { name: "Wave E Audit" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Pin Antigravity chat" }));
  await expect.poll(() => agyPatchCalls.length).toBe(1);
  expect(agyPatchCalls[0]).toEqual({ id: "agy-wave-e-1", request: { pinned: true } });

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("renders composer image thumbnails, inline embedded media with lightbox, and Vault filter tabs + tap-to-preview", async () => {
  await page.viewport(1440, 900);
  const base = makeLiveSnapshot();
  const tinyPngDataUri =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";
  const preloadedAttachments = [
    {
      id: "att-inline-img",
      sessionId: "vibemux",
      filename: "diagram.png",
      mimeType: "image/png",
      kind: "image" as const,
      bytes: 1024,
      path: "/tmp/vibemux/attachments/vibemux/att-inline-img-diagram.png",
      url: tinyPngDataUri,
      createdAt: 1700000001000,
    },
    {
      id: "att-inline-vid",
      sessionId: "vibemux",
      filename: "demo.mp4",
      mimeType: "video/mp4",
      kind: "video" as const,
      bytes: 20480,
      path: "/tmp/vibemux/attachments/vibemux/att-inline-vid-demo.mp4",
      url: "/api/sessions/vibemux/attachments/att-inline-vid",
      createdAt: 1700000002000,
    },
  ];
  const snapshot: ConnectedSnapshot = {
    ...base,
    sessions: base.sessions.map((s) =>
      s.id === "vibemux"
        ? {
            ...s,
            recentOutput: [
              "Reviewing architecture media",
              "[Attached image: /tmp/vibemux/attachments/vibemux/att-inline-img-diagram.png]",
              "[Attached video: /tmp/vibemux/attachments/vibemux/att-inline-vid-demo.mp4]",
              "",
            ].join("\n"),
          }
        : s,
    ),
  };

  const sentPayloads: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
  const vaultKindsRequested: (string | undefined)[] = [];
  const vaultDetailsRequested: string[] = [];
  let uploadSeq = 0;

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: (path, body) => {
      sentPayloads.push({ path, body });
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    fetchSessionAttachments: () => Promise.resolve(preloadedAttachments),
    uploadAttachment: (sessionId, request) => {
      uploadSeq += 1;
      const id = `att-up-${uploadSeq}`;
      const isVideo = request.mimeType.startsWith("video/");
      return Promise.resolve({
        ok: true,
        attachment: {
          id,
          sessionId,
          filename: request.filename,
          mimeType: request.mimeType,
          kind: isVideo ? "video" : "image",
          bytes: request.bytes.byteLength,
          path: `/tmp/vibemux/attachments/${sessionId}/${id}-${request.filename}`,
          url: isVideo ? `/api/sessions/${sessionId}/attachments/${id}` : tinyPngDataUri,
          createdAt: 1700000003000 + uploadSeq,
        },
      });
    },
    searchVault: (_query, options) => {
      vaultKindsRequested.push(options?.kind);
      const kind = options?.kind ?? "all";
      const noteItem = {
        id: "vault-note-1",
        title: "Architecture Guidelines",
        snippet: "Keep UI calm monochrome obsidian.",
        kind: "NoteItem",
        kindLabel: "Note",
        space: "Notes",
        sourceId: "src-notes",
        logicalPath: "/notes/arch.md",
        createdAt: Date.now() - 60_000,
      };
      const chatItem = {
        id: "vault-chat-1",
        title: "Verify formal proofs on develop",
        snippet: "All 307 Dafny proofs passed cleanly.",
        kind: "CodingSessionItem",
        kindLabel: "Antigravity",
        space: "Chats",
        sourceId: "src-agy",
        logicalPath: "/chats/1",
        threadId: "thread-1",
        createdAt: Date.now() - 120_000,
      };
      const items =
        kind === "notes" ? [noteItem] : kind === "chats" ? [chatItem] : [noteItem, chatItem];
      return Promise.resolve({
        available: true,
        items,
        secrets: [
          {
            credId: "cred-key-1",
            label: "Signing Key",
            pointerTag:
              "[Nubstack Secret: Signing Key (cred_id: cred-key-1) — resolve via nubstack MCP secret_handle; never print raw secret]",
          },
        ],
      });
    },
    fetchVaultItemDetail: (itemId) => {
      vaultDetailsRequested.push(itemId);
      return Promise.resolve({
        ok: true,
        item: {
          id: itemId,
          title: "Architecture Guidelines",
          snippet: "Keep UI calm monochrome obsidian.",
          body: "## Monochrome Craft\n\nUse neutral surfaces and earned status dots.",
          kind: "NoteItem",
          kindLabel: "Note",
          space: "Notes",
          sourceId: "src-notes",
          logicalPath: "/notes/arch.md",
          createdAt: Date.now() - 60_000,
        },
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);
  await expect.element(page.getByRole("button", { name: "Zoom image diagram.png" })).toBeVisible();
  await expect.element(page.getByLabelText("Video attachment demo.mp4")).toBeVisible();
  await expect
    .element(page.getByText(/\/tmp\/vibemux\/attachments\/vibemux\/att-inline-img-diagram\.png/))
    .not.toBeInTheDocument();

  await userEvent.click(page.getByRole("button", { name: "Zoom image diagram.png" }));
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Done", exact: true }));

  const fileInput = document.querySelector<HTMLInputElement>(
    'input[aria-label="Upload image or file attachment"]',
  );
  expect(fileInput).toBeTruthy();
  if (fileInput) {
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], "thumb.png", {
      type: "image/png",
    });
    const vidFile = new File([new Uint8Array([0, 0, 0, 24])], "clip.mp4", {
      type: "video/mp4",
    });
    const dt = new DataTransfer();
    dt.items.add(imgFile);
    dt.items.add(vidFile);
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  }

  await expect.element(page.getByRole("button", { name: "Preview attachment thumb.png" })).toBeVisible();
  const thumbImg = document.querySelector<HTMLImageElement>(
    'button[aria-label="Preview attachment thumb.png"] img',
  );
  expect(thumbImg).toBeTruthy();
  expect(thumbImg?.className).toContain("size-11");
  await expect.element(page.getByRole("button", { name: "Preview attachment clip.mp4" })).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Vault" }));
  const vaultDialog = page.getByRole("dialog", { name: "Nubstack Vault picker" });
  await expect.element(vaultDialog).toBeVisible();
  const vaultGroup = vaultDialog.getByRole("group", { name: "Vault category filter" });
  await userEvent.click(vaultGroup.getByRole("button", { name: "Notes", exact: true }));
  await expect.poll(() => vaultKindsRequested.includes("notes")).toBe(true);
  await expect.element(page.getByText("Architecture Guidelines")).toBeVisible();

  await userEvent.click(vaultDialog.getByRole("button", { name: "Preview", exact: true }));
  await expect.poll(() => vaultDetailsRequested).toEqual(["vault-note-1"]);
  await expect.element(page.getByRole("region", { name: "Vault memory preview" })).toBeVisible();
  await expect.element(page.getByText("Monochrome Craft")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Attach to Chat" }));
  await expect.element(page.getByText("Vault: Architecture Guidelines")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Send" }));
  await expect.poll(() => sentPayloads.some((p) => p.path.endsWith("/send"))).toBe(true);
  const sent = sentPayloads.find((p) => p.path.endsWith("/send"));
  const sentText = typeof sent?.body.text === "string" ? sent.body.text : "";
  expect(sentText).toContain("[Attached image: /tmp/vibemux/attachments/vibemux/att-up-1-thumb.png]");
  expect(sentText).toContain("[Attached video: /tmp/vibemux/attachments/vibemux/att-up-2-clip.mp4]");
  expect(sentText).toContain("[Vault: Architecture Guidelines (Notes)]");

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("renders StructuredTimeline, Plan Mode Implement Plan/Revise, approvals, provider hot-swap, and per-turn Revert", async () => {
  const baseSnap = makeLiveSnapshot();
  let current: ConnectedSnapshot = {
    ...baseSnap,
    sessions: baseSnap.sessions.map((s) =>
      s.id === "vibemux"
        ? {
            ...s,
            runnerMode: "structured",
            interactionMode: "plan",
            modelId: "claude-sonnet-4-5",
            reasoningEffort: "medium",
          }
        : s,
    ),
  };

  const streamHooks: { pushStructured: ((event: SessionStructuredStreamEvent) => void) | null } = {
    pushStructured: null,
  };
  const settingsPatches: SessionSettingsPatch[] = [];
  const switchedProviders: SessionSwitchProviderRequest[] = [];
  const approvalCalls: { readonly requestId: string; readonly request: SessionApprovalResolveRequest }[] = [];
  const planImplementCalls: { readonly planId: string; readonly target: string }[] = [];
  const interruptCalls: string[] = [];
  const rollbackPayloads: Record<string, unknown>[] = [];
  const diffCalls: { readonly scope?: GitDiffScope; readonly toTurn?: number }[] = [];

  const turn1: StructuredTurn = {
    id: "turn-1",
    sessionId: "vibemux",
    ordinal: 1,
    harness: "claude",
    modelId: "claude-sonnet-4-5",
    reasoningEffort: "medium",
    interactionMode: "plan",
    status: "running",
    checkpointTurn: 1,
    tokenUsage: { inputTokens: 1000, outputTokens: 500, totalTokens: 1500, costUsd: 0.012 },
    startedAt: 1700000001000,
  };

  const initialItems: readonly StructuredItem[] = [
    {
      id: "it-u1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 1,
      status: "completed",
      createdAt: 1700000001001,
      updatedAt: 1700000001001,
      type: "user_message",
      text: "Design the structured turn timeline",
    },
    {
      id: "it-r1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 2,
      status: "completed",
      createdAt: 1700000001002,
      updatedAt: 1700000001002,
      type: "reasoning",
      text: "Inspecting daemon routes and UI layout.",
      streaming: false,
    },
    {
      id: "it-c1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 3,
      status: "completed",
      createdAt: 1700000001003,
      updatedAt: 1700000001003,
      type: "command_execution",
      command: "pnpm --filter @repo/app typecheck",
      output: "0 errors found",
      exitCode: 0,
    },
    {
      id: "it-f1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 4,
      status: "completed",
      createdAt: 1700000001004,
      updatedAt: 1700000001004,
      type: "file_change",
      path: "src/components/StructuredTimeline.tsx",
      operation: "create",
      additions: 120,
      deletions: 0,
    },
    {
      id: "it-t1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 5,
      status: "completed",
      createdAt: 1700000001005,
      updatedAt: 1700000001005,
      type: "todo_list",
      steps: [
        { id: "st-1", text: "Wire SSE stream parser", status: "completed" },
        { id: "st-2", text: "Render plan card", status: "in_progress" },
      ],
    },
    {
      id: "it-p1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 6,
      status: "completed",
      createdAt: 1700000001006,
      updatedAt: 1700000001006,
      type: "proposed_plan",
      planId: "plan-alpha",
      title: "T3 Timeline Plan",
      markdown: "## Plan Steps\n- Build StructuredTimeline\n- Wire Plan Mode controls",
      streaming: false,
      planStatus: "active",
    },
    {
      id: "it-ap1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 7,
      status: "waiting",
      createdAt: 1700000001007,
      updatedAt: 1700000001007,
      type: "approval_request",
      requestId: "apr-1",
      kind: "command",
      prompt: "Run production build verification?",
      command: "pnpm build",
      options: [
        { id: "opt-accept", label: "Accept", decision: "accept" },
        { id: "opt-decline", label: "Decline", decision: "decline" },
      ],
    },
    {
      id: "it-a1",
      sessionId: "vibemux",
      turnId: "turn-1",
      ordinal: 8,
      status: "running",
      createdAt: 1700000001008,
      updatedAt: 1700000001008,
      type: "assistant_message",
      text: "Here is the proposed architecture",
      streaming: true,
    },
  ];

  let turnsState: readonly StructuredTurn[] = [turn1];
  let itemsState: readonly StructuredItem[] = initialItems;

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(current),
    postAction: (path, body) => {
      if (path === "/api/sessions/vibemux/rollback") {
        rollbackPayloads.push(body);
      }
      return Promise.resolve({ ok: true });
    },
    searchArchive: () => Promise.resolve([]),
    fetchCheckpoints: () =>
      Promise.resolve([
        {
          sessionId: "vibemux",
          turn: 1,
          refName: "refs/vibemux/checkpoints/vibemux/1",
          commitSha: "abcdef123456",
          label: "turn-1",
          createdAt: 1700000001000,
        },
      ]),
    fetchDiff: (sessionId, fromTurn, toTurn, scope) => {
      diffCalls.push({ ...(scope ? { scope } : {}), ...(toTurn !== undefined ? { toTurn } : {}) });
      return Promise.resolve({
        sessionId,
        ...(scope ? { scope } : {}),
        fromTurn: fromTurn ?? null,
        toTurn: toTurn ?? null,
        files: [{ path: "src/components/StructuredTimeline.tsx", additions: 120, deletions: 0 }],
        patch: "--- /dev/null\n+++ b/src/components/StructuredTimeline.tsx\n@@ -0,0 +1,1 @@\n+export const timeline = true;\n",
        truncated: false,
      });
    },
    fetchSessionTurns: () => Promise.resolve({ sessionId: "vibemux", turns: turnsState, items: itemsState }),
    interruptSession: (sessionId) => {
      interruptCalls.push(sessionId);
      turnsState = turnsState.map((t) => ({ ...t, status: "interrupted" }));
      return Promise.resolve({ ok: true, sessionId, interrupted: true });
    },
    resolveSessionApproval: (sessionId, requestId, request) => {
      approvalCalls.push({ requestId, request });
      itemsState = itemsState.map((it) =>
        it.type === "approval_request" && it.requestId === requestId
          ? { ...it, status: "completed", ...(request.decision ? { decision: request.decision } : {}) }
          : it,
      );
      return Promise.resolve({ ok: true, sessionId, requestId, resolved: true });
    },
    updateSessionSettings: (_sessionId, patch) => {
      settingsPatches.push(patch);
      const updated = {
        ...current.sessions[0],
        ...(patch.runnerMode ? { runnerMode: patch.runnerMode } : {}),
        ...(patch.interactionMode ? { interactionMode: patch.interactionMode } : {}),
        ...(patch.reasoningEffort !== undefined
          ? patch.reasoningEffort === null
            ? {}
            : { reasoningEffort: patch.reasoningEffort }
          : {}),
      };
      current = {
        ...current,
        sessions: current.sessions.map((s) => (s.id === "vibemux" ? updated : s)),
      };
      return Promise.resolve({ ok: true, session: updated });
    },
    switchSessionProvider: (_sessionId, request) => {
      switchedProviders.push(request);
      const updated = { ...current.sessions[0], harness: request.harness };
      current = {
        ...current,
        sessions: current.sessions.map((s) => (s.id === "vibemux" ? updated : s)),
      };
      const handoffItem: StructuredItem = {
        id: "it-handoff-1",
        sessionId: "vibemux",
        turnId: "turn-1",
        ordinal: 20,
        status: "completed",
        createdAt: 1700000002000,
        updatedAt: 1700000002000,
        type: "handoff",
        fromHarness: "claude",
        toHarness: request.harness,
        summary: "Carried over active plan context.",
      };
      itemsState = [...itemsState, handoffItem];
      return Promise.resolve({ ok: true, session: updated, handoffItem });
    },
    implementSessionPlan: (_sessionId, planId, target) => {
      const resolvedTarget = target ?? "same_session";
      planImplementCalls.push({ planId, target: resolvedTarget });
      const updated = { ...current.sessions[0], interactionMode: "build" as const };
      current = {
        ...current,
        sessions: current.sessions.map((s) => (s.id === "vibemux" ? updated : s)),
      };
      const planItem = initialItems.find((it) => it.type === "proposed_plan");
      const updatedPlan =
        planItem && planItem.type === "proposed_plan"
          ? { ...planItem, planStatus: "implemented" as const }
          : undefined;
      if (updatedPlan) {
        itemsState = itemsState.map((it) => (it.id === updatedPlan.id ? updatedPlan : it));
      }
      return Promise.resolve({
        ok: true,
        target: resolvedTarget,
        session: updated,
        ...(updatedPlan ? { planItem: updatedPlan } : {}),
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: (_id, _onChunk, _onError, onStructured) => {
      streamHooks.pushStructured = onStructured ?? null;
      return () => {
        streamHooks.pushStructured = null;
      };
    },
  };

  await openWith(transport);

  const timeline = page.getByRole("log", { name: "Structured session timeline" });
  await expect.element(timeline.getByText("Design the structured turn timeline")).toBeVisible();
  await expect.element(timeline.getByText("Thinking")).toBeVisible();
  await expect.element(timeline.getByText("pnpm --filter @repo/app typecheck")).toBeVisible();
  await expect.element(timeline.getByText("exit 0")).toBeVisible();
  await expect.element(timeline.getByText("Wire SSE stream parser")).toBeVisible();
  await expect.element(timeline.getByText("1.5k tok · $0.012")).toBeVisible();

  streamHooks.pushStructured?.({
    type: "item.delta",
    sessionId: "vibemux",
    turnId: "turn-1",
    itemId: "it-a1",
    field: "text",
    delta: " with live streaming.",
    ts: 1700000001500,
  });
  await expect
    .element(timeline.getByText(/Here is the proposed architecture with live streaming\./))
    .toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Accept", exact: true }));
  await expect.poll(() => approvalCalls.length).toBe(1);
  expect(approvalCalls[0]?.request.decision).toBe("accept");

  await userEvent.click(page.getByRole("button", { name: "Implement Plan", exact: true }));
  await expect.poll(() => planImplementCalls.length).toBe(1);
  expect(planImplementCalls[0]).toEqual({ planId: "plan-alpha", target: "same_session" });
  await expect.element(timeline.getByText("Implemented")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Revise", exact: true }));
  await expect
    .element(page.getByLabelText("Send command or @mention prompt"))
    .toHaveValue("Please revise plan (plan-alpha): ");

  await userEvent.click(page.getByRole("button", { name: "Stop active turn" }));
  await expect.poll(() => interruptCalls).toEqual(["vibemux"]);

  const modeGroup = page.getByRole("group", { name: "Interaction mode" });
  await userEvent.click(modeGroup.getByRole("button", { name: "Plan", exact: true }));
  await expect.poll(() => settingsPatches.some((p) => p.interactionMode === "plan")).toBe(true);

  await userEvent.selectOptions(page.getByLabelText("Reasoning effort"), "high");
  await expect.poll(() => settingsPatches.some((p) => p.reasoningEffort === "high")).toBe(true);

  await userEvent.selectOptions(page.getByLabelText("Switch provider"), "codex");
  await expect.poll(() => switchedProviders.some((p) => p.harness === "codex")).toBe(true);
  await expect.element(timeline.getByText(/Switched Claude → Codex · Context handed off/)).toBeVisible();

  await userEvent.click(timeline.getByRole("button", { name: /StructuredTimeline\.tsx/ }));
  await expect.element(page.getByRole("complementary", { name: "Session diff and checkpoints" })).toBeVisible();
  await expect.poll(() => diffCalls.some((c) => c.scope === "turn" && c.toTurn === 1)).toBe(true);
  await userEvent.click(page.getByRole("button", { name: "Close diff inspector" }));

  await userEvent.click(page.getByRole("button", { name: "Revert to Turn 1" }));
  await expect.poll(() => rollbackPayloads.length).toBe(1);
  expect(rollbackPayloads[0]).toEqual({ turn: 1, rollbackConversation: true });

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("supports Unstaged | Turn | Branch diff scopes, 1-Click Git Ship with PR template/progress, and Project Scripts auto-preview", async () => {
  const current = makeLiveSnapshot();
  const streamHooks: { pushStructured: ((event: SessionStructuredStreamEvent) => void) | null } = {
    pushStructured: null,
  };
  const diffScopesRequested: (GitDiffScope | undefined)[] = [];
  const shipRequests: GitShipRequest[] = [];
  const ranScripts: { readonly projectId: string; readonly scriptId: string; readonly sessionId?: string }[] = [];

  const shipStatus: GitShipStatus = {
    isRepo: true,
    branch: "feat/t3-web",
    defaultBranch: "main",
    isDefaultBranch: false,
    hasUpstream: false,
    upstreamRef: null,
    hasPrimaryRemote: true,
    primaryRemote: "origin",
    dirty: true,
    aheadCount: 0,
    behindCount: 0,
    aheadOfDefaultCount: 1,
    files: [{ path: "apps/app/src/App.tsx", status: "M", staged: false, unstaged: true, untracked: false }],
    pr: null,
    prTemplatePath: ".github/pull_request_template.md",
    prTemplate: "## Summary\n- [ ] Verified",
    quickAction: "commit_push_pr",
  };

  const scripts: readonly ProjectScript[] = [
    {
      id: "dev",
      name: "Dev Server",
      command: "pnpm dev",
      icon: "play",
      previewUrl: "http://127.0.0.1:5173",
      autoOpenPreview: true,
    },
    {
      id: "test",
      name: "Run Tests",
      command: "pnpm test",
      icon: "test",
    },
  ];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(current),
    postAction: () => Promise.resolve({ ok: true }),
    searchArchive: () => Promise.resolve([]),
    fetchCheckpoints: () =>
      Promise.resolve([
        {
          sessionId: "vibemux",
          turn: 2,
          refName: "refs/vibemux/checkpoints/vibemux/2",
          commitSha: "deadbeef1234",
          label: "after-edit",
          createdAt: 1700000002000,
        },
      ]),
    fetchDiff: (sessionId, fromTurn, toTurn, scope) => {
      diffScopesRequested.push(scope);
      return Promise.resolve({
        sessionId,
        scope: scope ?? "unstaged",
        fromTurn: fromTurn ?? null,
        toTurn: toTurn ?? null,
        files: [{ path: `diff-${scope ?? "unstaged"}.ts`, additions: 4, deletions: 1 }],
        patch: `--- a/diff-${scope ?? "unstaged"}.ts\n+++ b/diff-${scope ?? "unstaged"}.ts\n@@ -1,1 +1,1 @@\n+export const scope = "${scope ?? "unstaged"}";\n`,
        truncated: false,
      });
    },
    fetchGitShipStatus: () => Promise.resolve(shipStatus),
    generateGitShipMessage: (sessionId, kind) =>
      Promise.resolve({
        ok: true,
        data: {
          sessionId,
          kind: kind ?? "commit",
          title: kind === "pr" ? "feat: T3 web workspace" : "feat: wire T3 workspace UI",
          body: kind === "pr" ? "## Summary\n- Structured timeline and Git Ship" : "",
          message: "feat: wire T3 workspace UI",
        },
      }),
    runGitShip: (sessionId, request) => {
      shipRequests.push(request);
      streamHooks.pushStructured?.({
        type: "git.action.progress",
        sessionId,
        action: request.action,
        phase: "commit",
        status: "completed",
        message: "Created commit 77aa11b",
        ts: 1700000003000,
      });
      return Promise.resolve({
        ok: true,
        sessionId,
        result: {
          ok: true,
          action: request.action,
          branch: "feat/t3-web",
          commitSha: "77aa11b22cc",
          pushed: true,
          pr: {
            number: 42,
            url: "https://github.com/org/repo/pull/42",
            title: request.prTitle || "feat: T3 web workspace",
            state: "open",
            isDraft: request.prDraft === true,
          },
          phases: [
            { phase: "commit", status: "completed", message: "Created commit 77aa11b", ts: 1700000003000 },
            { phase: "push", status: "completed", message: "Pushed feat/t3-web", ts: 1700000003100 },
            { phase: "pr", status: "completed", message: "Opened PR #42", ts: 1700000003200 },
          ],
        },
      });
    },
    fetchProjectScripts: () => Promise.resolve(scripts),
    runProjectScript: (projectId, scriptId, sessionId) => {
      ranScripts.push({ projectId, scriptId, ...(sessionId ? { sessionId } : {}) });
      const matched = scripts.find((s) => s.id === scriptId) ?? scripts[0];
      return Promise.resolve({
        ok: true,
        projectId,
        session: current.sessions[0],
        script: matched,
        previewUrl: matched.previewUrl ?? null,
      });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: (_id, _onChunk, _onError, onStructured) => {
      streamHooks.pushStructured = onStructured ?? null;
      return () => {
        streamHooks.pushStructured = null;
      };
    },
  };

  await openWith(transport);

  await userEvent.click(page.getByRole("button", { name: "Diff" }));
  const scopeGroup = page.getByRole("group", { name: "Diff scope" });
  await expect.element(scopeGroup.getByRole("button", { name: "Unstaged", exact: true })).toBeVisible();
  await expect.element(scopeGroup.getByRole("button", { name: "Turn", exact: true })).toBeVisible();
  await expect.element(scopeGroup.getByRole("button", { name: "Branch", exact: true })).toBeVisible();

  await userEvent.click(scopeGroup.getByRole("button", { name: "Turn", exact: true }));
  await expect.poll(() => diffScopesRequested.includes("turn")).toBe(true);
  await expect.element(page.getByLabelText("From")).toBeVisible();

  await userEvent.click(scopeGroup.getByRole("button", { name: "Branch", exact: true }));
  await expect.poll(() => diffScopesRequested.includes("branch")).toBe(true);
  await expect.element(page.getByText("diff-branch.ts")).toBeVisible();

  await userEvent.click(page.getByRole("button", { name: "Toggle Git Ship options" }));
  await expect.element(page.getByText("PR template: .github/pull_request_template.md")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Generate commit message" }));
  await expect.element(page.getByLabelText("Commit message")).toHaveValue("feat: wire T3 workspace UI");
  await userEvent.click(page.getByRole("button", { name: "Generate PR message" }));
  await expect.element(page.getByLabelText("Pull request title")).toHaveValue("feat: T3 web workspace");
  await userEvent.click(page.getByLabelText("Draft PR"));
  await userEvent.click(page.getByRole("button", { name: "Run Commit, Push & PR" }));

  await expect.poll(() => shipRequests.length).toBe(1);
  expect(shipRequests[0]?.action).toBe("commit_push_pr");
  expect(shipRequests[0]?.prDraft).toBe(true);
  await expect.element(page.getByRole("link", { name: /PR #42 \(Draft\)/ })).toBeVisible();
  await expect.element(page.getByText("Opened PR #42")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Close diff inspector" }));

  await userEvent.click(page.getByRole("button", { name: "Project scripts" }));
  await expect.element(page.getByRole("menuitem", { name: /Dev Server/ })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: /Run Tests/ })).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: /Dev Server/ }));
  await expect.poll(() => ranScripts.length).toBe(1);
  expect(ranScripts[0]).toEqual({ projectId: "vibemux", scriptId: "dev", sessionId: "vibemux" });
  await expect.element(page.getByRole("region", { name: "Web preview pane" })).toBeVisible();

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
  await page.viewport(390, 844);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth + 1);
});

it("renders Blocked-first Agents Status rail, Quick-Peek drawer with put/approval, Inline Approval cards, and collapsible More Tools sidebar", async () => {
  await page.viewport(1280, 840);
  const snapshot = makeLiveSnapshot();
  const agentStatuses: SessionStatusSnapshot[] = [
    {
      sessionId: "vibemux",
      projectId: "vibemux",
      state: "working",
      progress: 65,
      app: "claude",
      title: "Building",
      msg: "Compiling UI",
      turn: 3,
      reported: true,
      source: "osc7501",
      updatedAt: 1700000005000,
      records: {},
    },
    {
      sessionId: "child-codex-1",
      projectId: "vibemux",
      state: "blocked",
      kind: "permission",
      app: "codex",
      title: "Run tests",
      msg: "Approve pnpm test",
      turn: 2,
      reported: true,
      source: "osc7501",
      updatedAt: 1700000006000,
      records: {},
    },
  ];
  let pendingApprovals: PendingApprovalRecord[] = [
    {
      id: "appr-root-1",
      sessionId: "vibemux",
      projectId: "vibemux",
      source: "structured",
      kind: "permission",
      title: "Allow write to main.tsx",
      message: "Agent wants to update entry point.",
      toolName: "edit_file",
      commandPreview: "edit apps/app/src/main.tsx",
      createdAt: 1700000006100,
    },
    {
      id: "appr-child-1",
      sessionId: "child-codex-1",
      projectId: "vibemux",
      source: "osc7501",
      kind: "question",
      title: "Choose test runner",
      message: "Which suite should I run first?",
      options: ["Unit", "Browser"],
      createdAt: 1700000006200,
    },
  ];
  const respondedApprovals: { readonly sessionId: string; readonly req: ApprovalRespondRequest }[] = [];
  const putCalls: { readonly sessionId: string; readonly text: string }[] = [];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: () => Promise.resolve({ ok: true, status: 200 }),
    searchArchive: () => Promise.resolve([]),
    fetchAgentStatuses: () => Promise.resolve(agentStatuses),
    fetchPendingApprovals: (sessionId) =>
      Promise.resolve(
        sessionId ? pendingApprovals.filter((a) => a.sessionId === sessionId) : pendingApprovals,
      ),
    respondSessionApproval: (sessionId, req) => {
      respondedApprovals.push({ sessionId, req });
      pendingApprovals = pendingApprovals.filter((a) => a.id !== req.approvalId);
      return Promise.resolve({ ok: true, status: 200 });
    },
    peekSession: (sessionId) =>
      Promise.resolve({
        ok: true,
        sessionId,
        status: agentStatuses.find((a) => a.sessionId === sessionId) ?? agentStatuses[0],
        output: "PASS unit suite\nWaiting for user confirmation...",
        pendingApprovals: pendingApprovals.filter((a) => a.sessionId === sessionId),
      }),
    putSession: (sessionId, req) => {
      putCalls.push({ sessionId, text: req.text });
      return Promise.resolve({ ok: true, status: 200 });
    },
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);

  const moreToolsBtn = page.getByRole("button", { name: "More Tools" });
  await expect.element(moreToolsBtn).toHaveAttribute("aria-expanded", "true");
  await userEvent.click(moreToolsBtn);
  await expect.element(moreToolsBtn).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(moreToolsBtn);
  await expect.element(page.getByRole("button", { name: "Quotas" })).toBeVisible();

  const statusRail = page.getByTestId("agents-status-rail");
  await expect.element(statusRail).toBeVisible();
  await expect.element(statusRail.getByText(/1 need attention/)).toBeVisible();
  const railButtons = Array.from(document.querySelectorAll('[data-testid="agents-status-rail"] button'));
  expect(railButtons[0]?.textContent).toContain("child-codex-1");
  expect(railButtons[0]?.textContent).toContain("Blocked (permission)");

  const inlineCard = page.getByTestId("inline-approval-card");
  await expect.element(inlineCard).toBeVisible();
  await expect.element(inlineCard.getByText("Allow write to main.tsx")).toBeVisible();
  await userEvent.click(inlineCard.getByRole("button", { name: "Approve" }));
  await expect.poll(() => respondedApprovals.length).toBe(1);
  expect(respondedApprovals[0]?.req.decision).toBe("approve");

  await userEvent.click(statusRail.getByRole("button", { name: /child-codex-1/ }));
  const peekDrawer = page.getByTestId("agent-peek-drawer");
  await expect.element(peekDrawer).toBeVisible();
  await expect.element(peekDrawer.getByText(/Waiting for user confirmation/)).toBeVisible();
  await expect.element(peekDrawer.getByText("Choose test runner")).toBeVisible();

  await userEvent.fill(peekDrawer.getByLabelText("Send quick prompt to peeked agent"), "Proceed now");
  await userEvent.click(peekDrawer.getByRole("button", { name: "Send", exact: true }));
  await expect.poll(() => putCalls.length).toBe(1);
  expect(putCalls[0]).toEqual({ sessionId: "child-codex-1", text: "Proceed now" });

  await userEvent.click(peekDrawer.getByRole("button", { name: "Focus in Main" }));
  await expect.element(page.getByTestId("agent-peek-drawer")).not.toBeInTheDocument();
});

it("renders per-file Diff Review with stage/unstage/revert, Checkpoint Restore, and Voice Engine/Vocab/History popover", async () => {
  await page.viewport(1280, 840);
  const snapshot = makeLiveSnapshot();
  let files: DiffReviewFile[] = [
    {
      path: "src/app.ts",
      status: "modified",
      staged: false,
      unstaged: true,
      additions: 4,
      deletions: 1,
      binary: false,
      truncated: false,
      diff: "diff --git a/src/app.ts b/src/app.ts\n@@ -1,2 +1,3 @@\n-oldLine()\n+newLine()\n+extraLine()",
      hunks: ["@@ -1,2 +1,3 @@"],
    },
    {
      path: "src/newFile.ts",
      status: "added",
      staged: true,
      unstaged: false,
      additions: 2,
      deletions: 0,
      binary: false,
      truncated: false,
      diff: "diff --git a/src/newFile.ts b/src/newFile.ts\n@@ -0,0 +1,2 @@\n+export const ok = true;",
      hunks: ["@@ -0,0 +1,2 @@"],
    },
  ];
  const fileActions: { readonly path: string; readonly action: DiffFileAction }[] = [];
  const restoreCalls: { readonly checkpointId: string; readonly req?: CheckpointRestoreRequest }[] = [];
  let voiceCfg: VoiceEngineConfigResponse = {
    ok: true,
    engine: "native",
    model: "whisper-large-v3-turbo",
    vocabulary: ["vibemux"],
    cleanupRules: [{ find: "vibe mux", replace: "vibemux" }],
    hexAvailable: false,
    hexPath: null,
  };
  const voicePatches: VoiceEngineConfigPatch[] = [];
  const historyItems: VoiceHistoryEntry[] = [
    {
      id: "vh-1",
      text: "Run vitest on vibemux",
      rawText: "run vitest on vibe mux",
      engine: "native",
      appOrProject: "vibemux",
      durationMs: 1200,
      createdAt: 1700000007000,
    },
  ];

  const transport: ControlPlaneTransport = {
    fetchSnapshot: () => Promise.resolve(snapshot),
    postAction: () => Promise.resolve({ ok: true, status: 200 }),
    searchArchive: () => Promise.resolve([]),
    fetchCheckpoints: () =>
      Promise.resolve([
        {
          sessionId: "vibemux",
          turn: 1,
          refName: "refs/vibemux/checkpoints/vibemux/turn-1",
          commitSha: "abc123456789",
          createdAt: 1700000003000,
          label: "Initial wave",
        },
      ]),
    fetchProjectDiffFiles: () =>
      Promise.resolve({ ok: true, projectId: "vibemux", isRepo: true, branch: "develop", files }),
    runProjectDiffFileAction: (_projectId, path, action) => {
      fileActions.push({ path, action });
      if (action === "stage") {
        files = files.map((f) => (f.path === path ? { ...f, staged: true, unstaged: false } : f));
      } else if (action === "revert") {
        files = files.filter((f) => f.path !== path);
      }
      return Promise.resolve({ ok: true, path, action, files });
    },
    restoreSessionCheckpoint: (_sessionId, checkpointId, req) => {
      restoreCalls.push({ checkpointId, ...(req ? { req } : {}) });
      return Promise.resolve({ ok: true, status: 200 });
    },
    fetchVoiceConfig: () => Promise.resolve(voiceCfg),
    updateVoiceConfig: (patch) => {
      voicePatches.push(patch);
      voiceCfg = {
        ...voiceCfg,
        ...(patch.engine ? { engine: patch.engine } : {}),
        ...(patch.vocabulary ? { vocabulary: patch.vocabulary } : {}),
        ...(patch.cleanupRules ? { cleanupRules: patch.cleanupRules } : {}),
      };
      return Promise.resolve(voiceCfg);
    },
    fetchVoiceHistory: (query) =>
      Promise.resolve(
        query
          ? historyItems.filter((h) => h.text.toLowerCase().includes(query.toLowerCase()))
          : historyItems,
      ),
    subscribeEvents: () => () => {},
    subscribeSessionStream: () => () => {},
  };

  await openWith(transport);

  await userEvent.click(page.getByRole("button", { name: "Diff" }));
  const filesList = page.getByTestId("diff-review-files");
  await expect.element(filesList).toBeVisible();
  await expect.element(filesList.getByText("src/app.ts")).toBeVisible();
  await expect.element(page.getByText("+newLine()")).toBeVisible();

  await userEvent.click(filesList.getByRole("button", { name: "Stage src/app.ts" }));
  await expect.poll(() => fileActions.length).toBe(1);
  expect(fileActions[0]).toEqual({ path: "src/app.ts", action: "stage" });

  await userEvent.click(filesList.getByRole("button", { name: "Revert src/app.ts" }));
  await userEvent.click(filesList.getByRole("button", { name: "Confirm revert src/app.ts" }));
  await expect.poll(() => fileActions.length).toBe(2);
  expect(fileActions[1]).toEqual({ path: "src/app.ts", action: "revert" });

  await userEvent.click(page.getByRole("button", { name: /Checkpoints \(1\)/ }));
  await userEvent.click(page.getByRole("button", { name: "Restore Checkpoint Turn 1" }));
  await expect.poll(() => restoreCalls.length).toBe(1);
  expect(restoreCalls[0]?.checkpointId).toBe("abc123456789");

  await userEvent.click(page.getByRole("button", { name: "Close diff inspector" }));

  await userEvent.click(page.getByRole("button", { name: "Voice Settings" }));
  const voicePopover = page.getByTestId("voice-settings-popover");
  await expect.element(voicePopover).toBeVisible();
  await expect.element(voicePopover.getByRole("button", { name: "Local Hex (Metal)" })).toBeDisabled();

  await userEvent.fill(voicePopover.getByLabelText("Add vocabulary term"), "Bombadil");
  await userEvent.click(voicePopover.getByRole("button", { name: "Add", exact: true }));
  await expect.poll(() => voicePatches.length).toBe(1);
  expect(voicePatches[0]?.vocabulary).toContain("Bombadil");

  await userEvent.click(voicePopover.getByRole("button", { name: /History \(1\)/ }));
  await expect.element(voicePopover.getByText("Run vitest on vibemux")).toBeVisible();
  await userEvent.click(voicePopover.getByRole("button", { name: "Insert transcript vh-1" }));
  await expect.element(page.getByLabelText("Send command or @mention prompt")).toHaveValue(
    "Run vitest on vibemux",
  );
});
