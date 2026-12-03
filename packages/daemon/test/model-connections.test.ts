// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import type { ModelConnection } from "../src/modelConnections.ts";
import {
  prepareOpenCodeConnection,
  releaseModelSession,
} from "../src/modelConnections.ts";
import { startDaemonServer } from "../src/server.ts";

const opencode = join(homedir(), ".local", "bin", "opencode");
it.skipIf(!existsSync(opencode))(
  'uses a saved compatible model only when explicitly requested (spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival")',
  async () => {
    const root = mkdtempSync(join(tmpdir(), "vibemux-compatible-test-"));
    const dir = join(root, "host");
    const cleanHome = join(root, "home");
    mkdirSync(cleanHome);
    const secret = randomBytes(24).toString("hex");
    const modelId = "org/local-model:7b";
    const text = "vibemux-local-model-confirmed";
    const calls: Array<{
      path: string;
      authenticated: boolean;
      modelId?: string;
    }> = [];
    const endpoint = createServer((req, res) => {
      void (async () => {
        const parts: Buffer[] = [];
        for await (const chunk of req as AsyncIterable<Buffer>)
          parts.push(chunk);
        const url = req.url ?? "";
        const authenticated = req.headers.authorization === "Bearer " + secret;
        if (url === "/v1/models") {
          calls.push({ path: url, authenticated });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              object: "list",
              data: [{ id: modelId, object: "model" }],
            }),
          );
          return;
        }
        const body = JSON.parse(Buffer.concat(parts).toString("utf8")) as {
          model: string;
        };
        calls.push({ path: url, authenticated, modelId: body.model });
        if (url !== "/v1/chat/completions") {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        const chunk = (delta: object, finish_reason: string | null) =>
          "data: " +
          JSON.stringify({
            id: "chatcmpl-local",
            object: "chat.completion.chunk",
            created: 1,
            model: modelId,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n";
        res.end(
          chunk({ role: "assistant", content: text }, null) +
            chunk({}, "stop") +
            "data: [DONE]\n\n",
        );
      })().catch(() => {
        res.writeHead(400).end();
      });
    });
    await new Promise<void>((resolve) =>
      endpoint.listen(0, "127.0.0.1", resolve),
    );
    const address = endpoint.address() as AddressInfo;
    const baseUrl = "http://127.0.0.1:" + address.port + "/v1";
    const host = await startDaemonServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: dir,
      homeDir: cleanHome,
      coordinatorUsePty: false,
    });
    const collection = host.url + "/api/model-connections";
    const post = (url: string, body: object, method = "POST") =>
      fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    let id: string | undefined;
    try {
      const saved = await post(collection, {
        name: "Local fixture",
        baseUrl,
        modelId,
      });
      expect(saved.status).toBe(201);
      id = ((await saved.json()) as { connection: ModelConnection }).connection
        .id;
      const path = collection + "/" + id;
      expect(calls).toHaveLength(0);
      const test = await post(path + "/test", {});
      expect(await test.json()).toEqual({ ok: true, modelId });
      expect(calls).toEqual([{ path: "/v1/models", authenticated: false }]);
      if (process.platform === "darwin") {
        const keyed = await post(path, { apiKey: secret }, "PATCH");
        expect(keyed.status).toBe(200);
        expect(
          ((await keyed.json()) as { connection: ModelConnection }).connection,
        ).toEqual({
          name: "Local fixture",
          id,
          baseUrl,
          modelId,
          hasApiKey: true,
        });
        expect(
          (await post(path, { baseUrl: baseUrl + "/elsewhere" }, "PATCH"))
            .status,
        ).toBe(400);
      }
      expect((await (await fetch(collection)).text()).includes(secret)).toBe(
        false,
      );
      expect(
        readFileSync(
          join(dir, "model-connections", id + ".json"),
          "utf8",
        ).includes(secret),
      ).toBe(false);
      const selected = prepareOpenCodeConnection(dir, id, "fixture-session");
      expect(JSON.stringify(selected.env).includes(secret)).toBe(false);
      const args = [
        "run",
        "--standalone",
        "--format",
        "json",
        "Reply with one word.",
      ];
      const result = await promisify(execFile)(opencode, args, {
        cwd: cleanHome,
        timeout: 25_000,
        env: {
          HOME: cleanHome,
          PATH: process.env.PATH,
          XDG_CONFIG_HOME: join(root, "config"),
          XDG_CACHE_HOME: join(root, "cache"),
          XDG_STATE_HOME: join(root, "state"),
          XDG_DATA_HOME: join(root, "data"),
          OPENCODE_DISABLE_MODELS_FETCH: "true",
          OPENCODE_DISABLE_AUTOUPDATE: "true",
          HTTP_PROXY: "http://127.0.0.1:1",
          HTTPS_PROXY: "http://127.0.0.1:1",
          NO_PROXY: "127.0.0.1,localhost",
          ...selected.env,
        },
      });
      expect(result.stdout).toContain(text);
      expect(calls).toContainEqual({
        path: "/v1/chat/completions",
        modelId,
        authenticated: process.platform === "darwin",
      });
      expect(
        result.stdout.includes(secret) || result.stderr.includes(secret),
      ).toBe(false);
      if (process.platform === "darwin") {
        const config = JSON.parse(
          selected.env.OPENCODE_CONFIG_CONTENT ?? "{}",
        ) as {
          providers: Record<
            string,
            { settings: { baseURL: string; apiKey: string } }
          >;
        };
        const settings = Object.values(config.providers)[0]?.settings;
        if (!settings) throw new Error("Missing model settings");
        releaseModelSession(dir, "fixture-session");
        const stale = await fetch(settings.baseURL + "/chat/completions", {
          method: "POST",
          headers: { Authorization: "Bearer " + settings.apiKey },
        });
        expect(stale.status).toBe(403);
      }
    } finally {
      if (id) await fetch(collection + "/" + id, { method: "DELETE" });
      await host.close();
      endpoint.closeAllConnections();
      await new Promise<void>((done) => endpoint.close(() => done()));
      rmSync(root, { recursive: true, force: true });
    }
  },
  45_000,
);
