// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { createInterface } from "node:readline";
import type { VibemuxDaemon } from "./daemon.vibe";
import { handleMcpJsonRpc, type JsonRpcResponse } from "./mcp.vibe";

const MAX_STDIO_LINE_BYTES = 1024 * 1024;

export function serveMcpStdio(
  daemon: VibemuxDaemon,
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): { readonly close: () => void; readonly whenIdle: () => Promise<void> } {
  const rl = createInterface({ input, crlfDelay: Infinity });
  const inFlight = new Set<Promise<void>>();

  const writeResponse = (resp: JsonRpcResponse): void => {
    if (output.writable) {
      output.write(`${JSON.stringify(resp)}\n`);
    }
  };

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    if (Buffer.byteLength(trimmed, "utf8") > MAX_STDIO_LINE_BYTES) {
      writeResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "JSON-RPC line exceeds maximum size" },
      });
      return;
    }
    const task = (async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        });
        return;
      }
      try {
        const response = await handleMcpJsonRpc(daemon, parsed);
        if (response !== null) {
          writeResponse(response);
        }
      } catch {
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "Internal JSON-RPC handler error" },
        });
      }
    })();
    inFlight.add(task);
    void task.finally(() => {
      inFlight.delete(task);
    });
  });

  return {
    close: () => {
      rl.close();
    },
    whenIdle: async () => {
      while (inFlight.size > 0) {
        await Promise.allSettled([...inFlight]);
      }
    },
  };
}
