import { randomBytes } from "node:crypto";
import { clampTerminalDimensions, type SessionStreamEvent } from "@vibemux/daemon";
import {
  DaemonHttpError,
  buildAuthHeaders,
  daemonErrorResult,
  daemonRequest,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

export const DETACH_KEY_BYTE = 0x1d;

export interface ParsedSseFrames {
  readonly events: readonly SessionStreamEvent[];
  readonly rest: string;
}

export interface DetachSplitResult {
  readonly before: Buffer;
  readonly detached: boolean;
}

export function splitInputOnDetachKey(chunk: Buffer): DetachSplitResult {
  const idx = chunk.indexOf(DETACH_KEY_BYTE);
  if (idx < 0) {
    return { before: chunk, detached: false };
  }
  return {
    before: chunk.subarray(0, idx),
    detached: true,
  };
}

export function resolveAttachTerminalSize(stream?: {
  readonly columns?: number;
  readonly rows?: number;
}): { readonly cols: number; readonly rows: number } {
  return clampTerminalDimensions(stream?.columns ?? 120, stream?.rows ?? 30);
}

function parseSingleSseFrame(frame: string): SessionStreamEvent | undefined {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const rawLine of frame.split(/\r?\n/)) {
    if (rawLine.length === 0 || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice("event:".length).trim();
    } else if (rawLine.startsWith("data:")) {
      const value = rawLine.slice("data:".length);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  if (eventName !== "chunk" || dataLines.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(dataLines.join("\n")) as unknown;
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const rec = parsed as Record<string, unknown>;
  if (typeof rec.text !== "string") return undefined;
  return {
    seq: typeof rec.seq === "number" && Number.isFinite(rec.seq) ? rec.seq : 0,
    text: rec.text,
    oscState: typeof rec.oscState === "string" ? (rec.oscState as SessionStreamEvent["oscState"]) : "idle",
    status: typeof rec.status === "string" ? (rec.status as SessionStreamEvent["status"]) : "idle",
    oscMessage: typeof rec.oscMessage === "string" ? rec.oscMessage : "",
  };
}

export function parseSseChunkFrames(buffer: string): ParsedSseFrames {
  const normalized = buffer.replaceAll("\r\n", "\n");
  const events: SessionStreamEvent[] = [];
  let cursor = 0;
  while (cursor < normalized.length) {
    const boundary = normalized.indexOf("\n\n", cursor);
    if (boundary < 0) break;
    const rawFrame = normalized.slice(cursor, boundary);
    cursor = boundary + 2;
    const parsed = parseSingleSseFrame(rawFrame);
    if (parsed !== undefined) {
      events.push(parsed);
    }
  }
  return {
    events,
    rest: normalized.slice(cursor),
  };
}

export const attachPtyCommand = defineCommand({
  name: "attach-pty",
  summary: "Attach an interactive raw TTY (Ghostty, iTerm2, macOS/Linux/Windows terminal) to a live vibemux PTY session (Ctrl-] to detach)",
  usage: "pnpm cli attach-pty <sessionId> [--watch] [--reclaim] [--url <url>] [--token <tok>]",
  flags: {
    watch: { kind: "boolean", description: "Read-only watch mode (zero PTY resize and zero input)" },
    reclaim: { kind: "boolean", description: "Reclaim PTY control from any remote controller before attaching" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return {
        ok: false,
        message: "Usage: pnpm cli attach-pty <sessionId> [--watch] [--reclaim] [--url <url>] [--token <tok>]",
        exitCode: 2,
      };
    }

    const watchMode = Boolean(flags.watch);
    const reclaimFirst = Boolean(flags.reclaim);
    if (watchMode && reclaimFirst) {
      return {
        ok: false,
        message: "Cannot combine --watch with --reclaim",
        exitCode: 2,
      };
    }

    let baseUrl: string;
    try {
      baseUrl = resolveDaemonUrl({ url: flags.url });
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }

    const clientId = `cli-${randomBytes(4).toString("hex")}`;
    const role = watchMode ? "watch" : "control";
    const encodedId = encodeURIComponent(sessionId);

    if (reclaimFirst) {
      try {
        const size = process.stdout.isTTY ? resolveAttachTerminalSize(process.stdout) : undefined;
        await daemonRequest("POST", `/api/sessions/${encodedId}/control/reclaim`, {
          baseUrl,
          token: flags.token,
          body: {
            clientId,
            clientKind: "cli",
            label: "CLI",
            ...(size !== undefined ? { cols: size.cols, rows: size.rows } : {}),
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch (error: unknown) {
        return daemonErrorResult(error);
      }
    }

    const streamUrl = `${baseUrl}/api/sessions/${encodedId}/stream?clientId=${encodeURIComponent(clientId)}&role=${role}`;
    const authHeaders = buildAuthHeaders(flags.token, { baseUrl });
    const streamAbort = new AbortController();

    let response: Response;
    try {
      response = await fetch(streamUrl, {
        method: "GET",
        headers: {
          accept: "text/event-stream",
          ...authHeaders,
        },
        signal: streamAbort.signal,
      });
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      return daemonErrorResult(
        new DaemonHttpError(
          0,
          "DAEMON_UNREACHABLE",
          `Cannot reach vibemux daemon at ${baseUrl} (${detail}). Start it with "vibemux daemon start".`,
        ),
      );
    }

    if (!response.ok || !response.body) {
      const rawText = await response.text().catch(() => "");
      let message = `Failed to attach PTY stream (HTTP ${String(response.status)})`;
      let code = `HTTP_${String(response.status)}`;
      if (rawText.trim().length > 0) {
        try {
          const parsed = JSON.parse(rawText) as Record<string, unknown>;
          if (typeof parsed.error === "string" && parsed.error.trim().length > 0) message = parsed.error.trim();
          if (typeof parsed.code === "string" && parsed.code.trim().length > 0) code = parsed.code.trim();
        } catch {
          message = rawText.trim();
        }
      }
      return daemonErrorResult(new DaemonHttpError(response.status, code, message));
    }

    let detachReason = "stream-ended";
    let detached = false;
    let chunksReceived = 0;
    let sendQueue: Promise<void> = Promise.resolve();
    let lastCols = -1;
    let lastRows = -1;

    const sendRawInput = (text: string): void => {
      if (watchMode || text.length === 0) return;
      sendQueue = sendQueue.then(async () => {
        try {
          await daemonRequest("POST", `/api/sessions/${encodedId}/send`, {
            baseUrl,
            token: flags.token,
            body: { text, mode: "raw", submit: false, clientId, clientKind: "cli", role: "control" },
            signal: AbortSignal.timeout(10_000),
          });
        } catch {
          return;
        }
      });
    };

    const forwardResize = (): void => {
      if (watchMode) return;
      const { cols, rows } = resolveAttachTerminalSize(process.stdout);
      if (cols === lastCols && rows === lastRows) return;
      lastCols = cols;
      lastRows = rows;
      void daemonRequest("POST", `/api/sessions/${encodedId}/resize`, {
        baseUrl,
        token: flags.token,
        body: { cols, rows, clientId, clientKind: "cli", role: "control" },
        signal: AbortSignal.timeout(5_000),
      }).catch(() => undefined);
    };

    const triggerDetach = (reason: string): void => {
      if (detached) return;
      detached = true;
      detachReason = reason;
      streamAbort.abort();
    };

    const stdinIsTty = Boolean(process.stdin.isTTY && typeof process.stdin.setRawMode === "function");
    const previousRawMode = Boolean(process.stdin.isRaw);
    let rawModeEnabled = false;
    let stdinResumed = false;

    const onStdinData = (rawChunk: Buffer | string): void => {
      const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk, "utf8");
      const split = splitInputOnDetachKey(buf);
      if (!watchMode && split.before.length > 0) {
        sendRawInput(split.before.toString("utf8"));
      }
      if (split.detached) {
        triggerDetach("ctrl-]");
      }
    };

    const onStdinEnd = (): void => {
      triggerDetach("stdin-eof");
    };

    const onTerminate = (): void => {
      triggerDetach("signal");
    };

    const supportsSigwinch = process.platform !== "win32";
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");

    try {
      if (!watchMode && process.stdout.isTTY) {
        forwardResize();
      }
      if (!watchMode) {
        process.stdout.on("resize", forwardResize);
        if (supportsSigwinch) {
          process.on("SIGWINCH", forwardResize);
        }
      }
      process.on("SIGTERM", onTerminate);
      if (!stdinIsTty) {
        process.on("SIGINT", onTerminate);
      }

      if (stdinIsTty) {
        process.stdin.setRawMode(true);
        rawModeEnabled = true;
      }
      process.stdin.resume();
      stdinResumed = true;
      process.stdin.on("data", onStdinData);
      process.stdin.on("end", onStdinEnd);

      let buffer = "";
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        buffer += decoder.decode(next.value, { stream: true });
        const parsed = parseSseChunkFrames(buffer);
        buffer = parsed.rest;
        for (const event of parsed.events) {
          chunksReceived += 1;
          if (!ctx.json && event.text.length > 0) {
            ctx.io.writeOut(event.text);
          }
        }
      }
      const flushed = decoder.decode();
      if (flushed.length > 0 || buffer.length > 0) {
        const tail = parseSseChunkFrames(`${buffer}${flushed}\n\n`);
        for (const event of tail.events) {
          chunksReceived += 1;
          if (!ctx.json && event.text.length > 0) {
            ctx.io.writeOut(event.text);
          }
        }
      }
    } catch (error: unknown) {
      if (!detached) {
        return daemonErrorResult(error);
      }
    } finally {
      process.stdin.off("data", onStdinData);
      process.stdin.off("end", onStdinEnd);
      if (rawModeEnabled && stdinIsTty) {
        try {
          process.stdin.setRawMode(previousRawMode);
        } catch {
          void previousRawMode;
        }
      }
      if (stdinResumed) {
        process.stdin.pause();
      }
      process.stdout.off("resize", forwardResize);
      if (supportsSigwinch) {
        process.off("SIGWINCH", forwardResize);
      }
      process.off("SIGTERM", onTerminate);
      if (!stdinIsTty) {
        process.off("SIGINT", onTerminate);
      }
      await reader.cancel().catch(() => undefined);
      await sendQueue;
    }

    if (!ctx.json) {
      ctx.io.writeErr(`\r\n[vibemux] Detached from session ${sessionId} (${detachReason})\r\n`);
    }
    return {
      ok: true,
      data: {
        sessionId,
        clientId,
        watch: watchMode,
        reclaimed: reclaimFirst,
        detached: true,
        reason: detachReason,
        chunksReceived,
      },
    };
  },
});
