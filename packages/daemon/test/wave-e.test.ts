// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"; spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  extractPreviewUrls,
  formatVaultSecretPointerTag,
  getVaultStatus,
  searchVault,
  startDaemonServer,
  type NodeRecord,
} from "../src/index.vibe";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createSyntheticNubstackDb(dbPath: string): {
  readonly ivCanary: string;
  readonly tagCanary: string;
  readonly ciphertextCanary: string;
  readonly rawSecretCanary: string;
} {
  const ivCanary = "deadbeef0102030405060708";
  const tagCanary = "cafebabe090a0b0c0d0e0f10";
  const ciphertextCanary = "U0VDUkVUX0NJUEhFUlRFWFRfQ0FOQVJZXzk5OTk5";
  const rawSecretCanary = "sk-ant-api03-TESTCANARYSECRETVALUE1234567890abcdef";
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE threads (
        thread_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        space TEXT NOT NULL,
        source_id TEXT NOT NULL,
        latest_at INTEGER NOT NULL
      );
      CREATE TABLE items (
        item_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        space TEXT NOT NULL,
        kind TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_seq INTEGER NOT NULL DEFAULT 1,
        blob_sha256 TEXT NOT NULL DEFAULT '',
        author_person_id TEXT NOT NULL DEFAULT '',
        author_name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        logical_path TEXT NOT NULL DEFAULT '',
        sensitivity TEXT NOT NULL DEFAULT 'StandardLevel',
        created_at INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE VIRTUAL TABLE items_fts USING fts5(
        item_id UNINDEXED,
        title,
        body,
        author_name,
        source_id,
        space,
        logical_path,
        tokenize='porter unicode61'
      );
      CREATE TABLE people (
        person_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        slug TEXT NOT NULL,
        retired INTEGER NOT NULL DEFAULT 0,
        merged_into TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE secrets (
        cred_id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        iv_hex TEXT NOT NULL,
        tag_hex TEXT NOT NULL,
        ciphertext_b64 TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        rotated_at INTEGER NOT NULL
      );
    `);

    const now = Date.now();
    db.prepare("INSERT INTO threads (thread_id, title, space, source_id, latest_at) VALUES (?, ?, ?, ?, ?)").run(
      "thr-deploy",
      "Production Deployment Notes",
      "engineering",
      "obsidian",
      now,
    );
    const longBody = `Tailscale gateway deployment guide with token ${rawSecretCanary} and repeated verification steps `.repeat(
      6,
    );
    db.prepare(
      `INSERT INTO items (item_id, thread_id, space, kind, source_id, title, body, logical_path, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "item-deploy-1",
      "thr-deploy",
      "engineering",
      "note",
      "obsidian",
      "Tailscale Gateway Deployment",
      longBody,
      "ops/tailscale-gateway.md",
      now,
    );
    db.prepare(
      `INSERT INTO items_fts (item_id, title, body, author_name, source_id, space, logical_path)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "item-deploy-1",
      "Tailscale Gateway Deployment",
      longBody,
      "Operator",
      "obsidian",
      "engineering",
      "ops/tailscale-gateway.md",
    );
    db.prepare(
      "INSERT INTO people (person_id, display_name, slug, retired, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("person-1", "Alex Rivera", "alex-rivera", 0, now);
    db.prepare(
      `INSERT INTO secrets (cred_id, label, iv_hex, tag_hex, ciphertext_b64, created_at, rotated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "cred-tailscale-oauth",
      "Tailscale OAuth Client",
      ivCanary,
      tagCanary,
      ciphertextCanary,
      now,
      now,
    );
  } finally {
    db.close();
  }
  return { ivCanary, tagCanary, ciphertextCanary, rawSecretCanary };
}

async function startMockHttpServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<{ readonly port: number; readonly baseUrl: string; readonly close: () => Promise<void> }> {
  const server = createServer(handler);
  await new Promise<void>((resolveReady) => server.listen(0, "127.0.0.1", () => resolveReady()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    baseUrl: `http://127.0.0.1:${String(port)}`,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
    },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Wave E: Nubstack read-only vault integration", () => {
  test("returns unavailable gracefully when DB is missing or symlinked", async () => {
    const dir = createTempDir("vibemux-vault-missing-");
    const missingPath = join(dir, "does-not-exist.db");
    const status = await getVaultStatus({ dbPath: missingPath, probeDaemon: false });
    expect(status).toEqual({
      available: false,
      daemonListening: false,
      dbPresent: false,
      itemCount: 0,
      threadCount: 0,
      secretCount: 0,
      peopleCount: 0,
    });
    const searched = searchVault("tailscale", { dbPath: missingPath });
    expect(searched).toEqual({ available: false, items: [], secrets: [] });

    const realPath = join(dir, "real.db");
    const linkPath = join(dir, "symlink.db");
    createSyntheticNubstackDb(realPath);
    symlinkSync(realPath, linkPath);
    const symlinkStatus = await getVaultStatus({ dbPath: linkPath, probeDaemon: false });
    expect(symlinkStatus.available).toBe(false);
    expect(symlinkStatus.dbPresent).toBe(false);
    const symlinkSearch = searchVault("tailscale", { dbPath: linkPath });
    expect(symlinkSearch).toEqual({ available: false, items: [], secrets: [] });
  });

  test("serves /api/vault/status and /api/vault/search with FTS5 scrubbing and zero secret blob leakage", async () => {
    const dir = createTempDir("vibemux-vault-http-");
    const dbPath = join(dir, "nubstack.db");
    const canaries = createSyntheticNubstackDb(dbPath);
    const mockNubstack = await startMockHttpServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const running = await startDaemonServer({
      dataDir: join(dir, "daemon"),
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
      nubstackDbPath: dbPath,
      nubstackHealthUrl: `${mockNubstack.baseUrl}/health`,
    });

    try {
      const statusRes = await fetch(`${running.url}/api/vault/status`);
      expect(statusRes.status).toBe(200);
      const statusBody = (await statusRes.json()) as Record<string, unknown>;
      expect(statusBody).toEqual({
        ok: true,
        available: true,
        daemonListening: true,
        dbPresent: true,
        itemCount: 1,
        threadCount: 1,
        secretCount: 1,
        peopleCount: 1,
      });

      const searchRes = await fetch(`${running.url}/api/vault/search?q=tailscale&limit=10&includeSecrets=true`);
      expect(searchRes.status).toBe(200);
      const rawText = await searchRes.text();
      expect(rawText).not.toContain(canaries.ivCanary);
      expect(rawText).not.toContain(canaries.tagCanary);
      expect(rawText).not.toContain(canaries.ciphertextCanary);
      expect(rawText).not.toContain(canaries.rawSecretCanary);

      const searchBody = JSON.parse(rawText) as {
        readonly ok: boolean;
        readonly available: boolean;
        readonly items: readonly {
          readonly id: string;
          readonly title: string;
          readonly snippet: string;
          readonly kind: string;
          readonly space: string;
          readonly sourceId: string;
          readonly logicalPath: string;
        }[];
        readonly secrets: readonly {
          readonly credId: string;
          readonly label: string;
          readonly pointerTag: string;
        }[];
      };
      expect(searchBody.ok).toBe(true);
      expect(searchBody.available).toBe(true);
      expect(searchBody.items).toHaveLength(1);
      expect(searchBody.items[0]?.id).toBe("item-deploy-1");
      expect(searchBody.items[0]?.logicalPath).toBe("ops/tailscale-gateway.md");
      expect((searchBody.items[0]?.snippet ?? "").length).toBeLessThanOrEqual(280);
      expect(searchBody.secrets).toEqual([
        {
          credId: "cred-tailscale-oauth",
          label: "Tailscale OAuth Client",
          pointerTag: formatVaultSecretPointerTag("cred-tailscale-oauth", "Tailscale OAuth Client"),
        },
      ]);

      const noSecretsRes = await fetch(`${running.url}/api/vault/search?q=tailscale&includeSecrets=false`);
      expect(noSecretsRes.status).toBe(200);
      const noSecretsBody = (await noSecretsRes.json()) as { readonly secrets: readonly unknown[] };
      expect(noSecretsBody.secrets).toEqual([]);
    } finally {
      await running.close();
      await mockNubstack.close();
    }
  });
});

describe("Wave E: Remote Screen / VNC Bridge", () => {
  test("validates schemes strictly, persists vncUrl in SQLite, emits SSE change, and clears cleanly", async () => {
    const dir = createTempDir("vibemux-vnc-");
    const dataDir = join(dir, "daemon");
    const running = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
    });

    try {
      const changeEvents: string[] = [];
      const unsub = running.daemon.subscribeChanges((event) => {
        changeEvents.push(event.kind);
      });

      const registerRes = await fetch(`${running.url}/api/nodes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "mac-studio",
          name: "Mac Studio",
          kind: "Mac",
          endpoint: "http://127.0.0.1:4399",
          capabilities: ["claude", "codex"],
        }),
      });
      expect(registerRes.status).toBe(201);

      for (const badUrl of [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,<h1>x</h1>",
        "ftp://example.com/screen",
        "vnc://",
        "https://user:pass@studio.local/novnc",
      ]) {
        const badRes = await fetch(`${running.url}/api/nodes/mac-studio/screen`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ vncUrl: badUrl }),
        });
        expect(badRes.status).toBe(400);
        const badBody = (await badRes.json()) as { readonly code?: string };
        expect(badBody.code).toBe("INVALID_VNC_URL");
      }

      const missingRes = await fetch(`${running.url}/api/nodes/nonexistent/screen`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vncUrl: "vnc://studio.local:5900" }),
      });
      expect(missingRes.status).toBe(404);

      const setVncRes = await fetch(`${running.url}/api/nodes/mac-studio/screen`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vncUrl: "vnc://mac-studio.local:5900" }),
      });
      expect(setVncRes.status).toBe(200);
      expect(await setVncRes.json()).toEqual({
        ok: true,
        nodeId: "mac-studio",
        vncUrl: "vnc://mac-studio.local:5900",
      });
      expect(changeEvents).toContain("node.policy");

      const nodesRes = await fetch(`${running.url}/api/nodes`);
      const nodesBody = (await nodesRes.json()) as { readonly nodes: readonly NodeRecord[] };
      expect(nodesBody.nodes.find((n) => n.id === "mac-studio")?.vncUrl).toBe("vnc://mac-studio.local:5900");

      const snapRes = await fetch(`${running.url}/api/snapshot`);
      const snapBody = (await snapRes.json()) as { readonly nodes: readonly NodeRecord[] };
      expect(snapBody.nodes.find((n) => n.id === "mac-studio")?.vncUrl).toBe("vnc://mac-studio.local:5900");

      const setHttpsRes = await fetch(`${running.url}/api/nodes/mac-studio/screen`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vncUrl: "https://mac-studio.tailnet.ts.net/novnc" }),
      });
      expect(setHttpsRes.status).toBe(200);
      expect(await setHttpsRes.json()).toEqual({
        ok: true,
        nodeId: "mac-studio",
        vncUrl: "https://mac-studio.tailnet.ts.net/novnc",
      });

      const clearRes = await fetch(`${running.url}/api/nodes/mac-studio/screen`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vncUrl: null }),
      });
      expect(clearRes.status).toBe(200);
      expect(await clearRes.json()).toEqual({
        ok: true,
        nodeId: "mac-studio",
        vncUrl: null,
      });

      const clearedNodesRes = await fetch(`${running.url}/api/nodes`);
      const clearedNodesBody = (await clearedNodesRes.json()) as { readonly nodes: readonly NodeRecord[] };
      expect(clearedNodesBody.nodes.find((n) => n.id === "mac-studio")?.vncUrl).toBeUndefined();
      unsub();
    } finally {
      await running.close();
    }
  });
});

describe("Wave E: Preview URL Detection & Tailscale Preview Proxy", () => {
  test("extractPreviewUrls extracts newest-first unique http(s) URLs with ANSI stripping and port guards", () => {
    const sample = [
      "Ignored: javascript:alert(1) file:///etc/passwd data:text/html,hi",
      "Internal daemon: http://127.0.0.1:4290/health and http://127.0.0.1:4390/",
      "\u001b[32mLocal:\u001b[0m   http://localhost:5173/app",
      "Network: https://preview.example.com/demo.",
      "Bind all: http://0.0.0.0:3000/dashboard",
      "Duplicate: http://localhost:5173/app",
      "Loopback IP: http://127.0.0.1:8080/",
    ].join("\n");

    const urls = extractPreviewUrls(sample, { blockedPorts: new Set([4399]) });
    expect(urls.map((u) => u.url)).toEqual([
      "http://127.0.0.1:8080/",
      "http://localhost:5173/app",
      "http://localhost:3000/dashboard",
      "https://preview.example.com/demo",
      "http://127.0.0.1:4390/",
      "http://127.0.0.1:4290/health",
    ]);
    expect(urls[0]).toEqual({
      url: "http://127.0.0.1:8080/",
      label: "127.0.0.1:8080",
      isLoopback: true,
      proxyPath: "/preview/8080/",
    });
    expect(urls[1]?.proxyPath).toBe("/preview/5173/app");
    expect(urls[2]?.proxyPath).toBe("/preview/3000/dashboard");
    expect(urls[3]?.isLoopback).toBe(false);
    expect(urls[3]?.proxyPath).toBeUndefined();
    expect(urls[4]?.proxyPath).toBeUndefined();
    expect(urls[5]?.proxyPath).toBeUndefined();
  });

  test("serves /api/sessions/:id/preview-urls and enforces Tailscale preview proxy auth & port guards", async () => {
    const dir = createTempDir("vibemux-preview-proxy-");
    let seenUpstreamHeaders: IncomingMessage["headers"] | undefined;
    const mockApp = await startMockHttpServer((req, res) => {
      seenUpstreamHeaders = req.headers;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-frame-options": "SAMEORIGIN",
      });
      res.end("<html><body>Live Dev Preview OK</body></html>");
    });

    const token = "test-admin-preview-token-0123456789";
    const running = await startDaemonServer({
      dataDir: join(dir, "daemon"),
      host: "0.0.0.0",
      port: 0,
      token,
      harnessesOverride: [{ id: "shell", available: true }],
    });

    try {
      const authHeaders = { authorization: `Bearer ${token}` };
      running.daemon.store.appendSessionChunk(
        "vibe-coordinator",
        "vibe-coordinator",
        `Vite ready at http://localhost:${String(mockApp.port)}/ and https://docs.example.com/guide`,
        "idle",
      );

      const detectedRes = await fetch(`http://127.0.0.1:${String(running.port)}/api/sessions/vibe-coordinator/preview-urls`, {
        headers: authHeaders,
      });
      expect(detectedRes.status).toBe(200);
      const detectedBody = (await detectedRes.json()) as {
        readonly ok: boolean;
        readonly sessionId: string;
        readonly urls: readonly { readonly url: string; readonly isLoopback: boolean; readonly proxyPath?: string }[];
      };
      expect(detectedBody.ok).toBe(true);
      expect(detectedBody.sessionId).toBe("vibe-coordinator");
      expect(detectedBody.urls[0]?.url).toBe("https://docs.example.com/guide");
      expect(detectedBody.urls[1]).toMatchObject({
        url: `http://localhost:${String(mockApp.port)}/`,
        isLoopback: true,
        proxyPath: `/preview/${String(mockApp.port)}/`,
      });

      const unauthProxyRes = await fetch(`http://127.0.0.1:${String(running.port)}/preview/${String(mockApp.port)}/`, {
        redirect: "manual",
      });
      expect(unauthProxyRes.status).toBe(401);

      const sessionRes = await fetch(`http://127.0.0.1:${String(running.port)}/api/preview/session`, {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: "{}",
      });
      expect(sessionRes.status).toBe(200);
      const setCookie = sessionRes.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain("vibemux_preview=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Path=/preview");
      const sessionBody = (await sessionRes.json()) as { readonly ok: boolean; readonly token: string; readonly expiresAt: number };
      expect(sessionBody.ok).toBe(true);
      expect(sessionBody.token.length).toBeGreaterThan(16);

      const ptRes = await fetch(
        `http://127.0.0.1:${String(running.port)}/preview/${String(mockApp.port)}?pt=${encodeURIComponent(sessionBody.token)}`,
        { redirect: "manual" },
      );
      expect(ptRes.status).toBe(302);
      expect(ptRes.headers.get("location")).toBe(`/preview/${String(mockApp.port)}/`);
      expect(ptRes.headers.get("set-cookie") ?? "").toContain(`vibemux_preview=${sessionBody.token}`);

      const proxiedRes = await fetch(`http://127.0.0.1:${String(running.port)}/preview/${String(mockApp.port)}/`, {
        headers: { cookie: `vibemux_preview=${sessionBody.token}` },
        redirect: "manual",
      });
      expect(proxiedRes.status).toBe(200);
      expect(proxiedRes.headers.get("x-vibemux-preview-proxy")).toBe("1");
      expect(proxiedRes.headers.get("x-frame-options")).toBeNull();
      expect(await proxiedRes.text()).toContain("Live Dev Preview OK");
      expect(seenUpstreamHeaders?.cookie).toBeUndefined();
      expect(seenUpstreamHeaders?.authorization).toBeUndefined();

      for (const blockedPort of [80, 4180, 4290, 4291, 4292, 4390, running.port]) {
        const blockedRes = await fetch(`http://127.0.0.1:${String(running.port)}/preview/${String(blockedPort)}/`, {
          headers: { cookie: `vibemux_preview=${sessionBody.token}` },
          redirect: "manual",
        });
        expect(blockedRes.status).toBe(403);
        const blockedBody = (await blockedRes.json()) as { readonly code?: string };
        expect(blockedBody.code).toBe("PREVIEW_PORT_BLOCKED");
      }
    } finally {
      await running.close();
      await mockApp.close();
    }
  });
});

describe("Wave E: Antigravity Local Conversation Control", () => {
  test("fails closed with 503 ANTIGRAVITY_UNAVAILABLE when LS env is absent or non-loopback", async () => {
    const dir = createTempDir("vibemux-agy-unavail-");
    const running = await startDaemonServer({
      dataDir: join(dir, "daemon"),
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
      antigravityLsAddress: "evil.example.com:443",
      antigravityCsrfToken: "csrf-test",
    });

    try {
      const createRes = await fetch(`${running.url}/api/chats/antigravity/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Check build health", model: "flash" }),
      });
      expect(createRes.status).toBe(503);
      const createBody = (await createRes.json()) as { readonly code?: string };
      expect(createBody.code).toBe("ANTIGRAVITY_UNAVAILABLE");

      const patchRes = await fetch(`${running.url}/api/chats/antigravity/conv-123`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: true }),
      });
      expect(patchRes.status).toBe(503);
      const patchBody = (await patchRes.json()) as { readonly code?: string };
      expect(patchBody.code).toBe("ANTIGRAVITY_UNAVAILABLE");
    } finally {
      await running.close();
    }
  });

  test("proxies CreateConversation and UpdateConversation to loopback LS and emits chats.update SSE", async () => {
    const dir = createTempDir("vibemux-agy-mock-");
    const receivedRequests: Array<{ readonly path: string; readonly csrf: string | undefined; readonly body: unknown }> = [];
    const mockLs = await startMockHttpServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
        receivedRequests.push({
          path: req.url ?? "",
          csrf: typeof req.headers["x-antigravity-csrf-token"] === "string" ? req.headers["x-antigravity-csrf-token"] : undefined,
          body: parsed,
        });
        if (req.url === "/product.v1.ConversationService/CreateConversation") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              conversation: {
                id: "agy-conv-001",
                annotations: { title: typeof parsed.title === "string" ? parsed.title : "New Run" },
                state: { runState: "RUN_STATE_RUNNING", summary: "Auto summary" },
              },
            }),
          );
          return;
        }
        if (req.url === "/product.v1.ConversationService/UpdateConversation") {
          const ann = (parsed.annotations ?? {}) as Record<string, unknown>;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              id: typeof parsed.conversationId === "string" ? parsed.conversationId : "agy-conv-001",
              annotations: { title: typeof ann.title === "string" ? ann.title : "Renamed Run" },
              state: { runState: "RUN_STATE_IDLE" },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    const running = await startDaemonServer({
      dataDir: join(dir, "daemon"),
      host: "127.0.0.1",
      port: 0,
      harnessesOverride: [{ id: "shell", available: true }],
      antigravityLsAddress: `127.0.0.1:${String(mockLs.port)}`,
      antigravityCsrfToken: "csrf-loopback-secret",
    });

    try {
      let chatsUpdateCount = 0;
      const unsub = running.daemon.subscribeChatsUpdates(() => {
        chatsUpdateCount += 1;
      });

      const createRes = await fetch(`${running.url}/api/chats/antigravity/create`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Audit release checklist",
          title: "Release Audit",
          model: "pro",
          tags: ["wave-e"],
        }),
      });
      expect(createRes.status).toBe(201);
      expect(await createRes.json()).toEqual({
        ok: true,
        conversation: {
          id: "agy-conv-001",
          title: "Release Audit",
          runState: "RUN_STATE_RUNNING",
        },
      });
      expect(chatsUpdateCount).toBe(1);

      const patchRes = await fetch(`${running.url}/api/chats/antigravity/agy-conv-001`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Pinned Release Audit", pinned: true, starred: true }),
      });
      expect(patchRes.status).toBe(200);
      expect(await patchRes.json()).toEqual({
        ok: true,
        conversation: {
          id: "agy-conv-001",
          title: "Pinned Release Audit",
          runState: "RUN_STATE_IDLE",
        },
      });
      expect(chatsUpdateCount).toBe(2);

      expect(receivedRequests).toHaveLength(2);
      expect(receivedRequests[0]).toEqual({
        path: "/product.v1.ConversationService/CreateConversation",
        csrf: "csrf-loopback-secret",
        body: {
          prompt: [{ text: "Audit release checklist" }],
          title: "Release Audit",
          model: "pro",
          tags: ["wave-e"],
        },
      });
      expect(receivedRequests[1]).toEqual({
        path: "/product.v1.ConversationService/UpdateConversation",
        csrf: "csrf-loopback-secret",
        body: {
          conversationId: "agy-conv-001",
          annotations: { title: "Pinned Release Audit", pinned: true, starred: true },
        },
      });
      unsub();
    } finally {
      await running.close();
      await mockLs.close();
    }
  });
});
