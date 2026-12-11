import path from "node:path";
import {
  normalizeSendMode,
  parseHarnessId,
  parsePermissionMode,
  type HarnessId,
  type Osc7501State,
  type PermissionMode,
  type SendMode,
} from "@vibemux/core";
import {
  TERMINAL_KEY_NAMES,
  type BridgeTaskRecord,
  type ControlPlaneSnapshot,
  type DaemonChangeEvent,
  type ProjectRecord,
  type QueuedPromptRecord,
  type SearchHit,
  type SessionCheckpointRecord,
  type SessionDiffResult,
  type SessionRecord,
} from "@vibemux/daemon";
import {
  buildAuthHeaders,
  daemonErrorResult,
  daemonRequest,
  parseIntegerFlag,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand, type CommandResult } from "../runner.ts";

const VALID_WAIT_STATES = new Set<string>(["idle", "done", "blocked"]);
const VALID_SEND_MODES = new Set<SendMode | "raw">(["auto", "queue", "immediate", "raw"]);
const SSE_FRAME_SEPARATOR_RE = /\r?\n\r?\n/;
const LINE_SPLIT_RE = /\r?\n/;
const WHITESPACE_RE = /\s/;
const WHITESPACE_RUN_RE = /\s+/g;

interface CapturePayload {
  readonly sessionId: string;
  readonly text: string;
  readonly lineCount: number;
  readonly returnedLines: number;
  readonly status: SessionRecord["status"];
  readonly oscState: Osc7501State;
  readonly oscMessage: string;
}

interface WaitPayload {
  readonly sessionId: string;
  readonly status: SessionRecord["status"];
  readonly oscState: Osc7501State;
  readonly oscMessage: string;
  readonly alive: boolean;
  readonly matched: boolean;
  readonly exited: boolean;
  readonly elapsedMs: number;
}

interface SessionSpawnFlagInput {
  readonly id?: string;
  readonly project?: string;
  readonly parent?: string;
  readonly harness?: string;
  readonly "model-connection"?: string;
  readonly "permission-mode"?: string;
  readonly account?: string;
  readonly worktree?: string;
  readonly branch?: string;
  readonly command?: string;
  readonly "docker-image"?: string;
  readonly "no-pty": boolean;
  readonly "notify-on-completion"?: boolean;
  readonly "always-resume"?: boolean;
}

function formatProjects(projects: readonly ProjectRecord[]): readonly string[] {
  if (projects.length === 0) return ["No projects registered."];
  return projects.map(
    (p) => `${p.id}  ${p.name}  branch=${p.defaultBranch}  sessions=${String(p.activeSessions)}  ${p.rootPath}`,
  );
}

function formatSessions(sessions: readonly SessionRecord[]): readonly string[] {
  if (sessions.length === 0) return ["No matching sessions."];
  return sessions.map((s) => {
    const pid = s.pid !== null ? String(s.pid) : "-";
    const account = s.accountId || "-";
    const cacheTag =
      s.promptCache && s.promptCache.state !== "unknown"
        ? s.promptCache.state === "cold"
          ? "  cache=cold"
          : `  cache=${s.promptCache.state}(${String(s.promptCache.remainingSec)}s)`
        : "";
    const portsTag =
      s.devServers && s.devServers.length > 0
        ? `  ports=${s.devServers.map((d) => String(d.port)).join(",")}`
        : "";
    const resumeTag = s.alwaysResume ? "  always-resume=on" : "";
    return `${s.id}  project=${s.projectId}  status=${s.status}  osc=${s.oscState}  harness=${s.harness}  account=${account}  branch=${s.branch}  pid=${pid}${cacheTag}${portsTag}${resumeTag}`;
  });
}

function clipLines(text: string, maxLines: number): { readonly text: string; readonly returnedLines: number } {
  if (text.length === 0) return { text: "", returnedLines: 0 };
  const allLines = text.split(LINE_SPLIT_RE);
  if (allLines.length <= maxLines) {
    return { text, returnedLines: allLines.length };
  }
  const sliced = allLines.slice(-maxLines);
  return { text: sliced.join("\n"), returnedLines: sliced.length };
}

function parseWaitTargets(
  raw: string | undefined,
): { readonly ok: true; readonly targets: ReadonlySet<string> } | { readonly ok: false; readonly message: string } {
  if (raw === undefined || raw.trim().length === 0) {
    return { ok: true, targets: VALID_WAIT_STATES };
  }
  const parts = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return { ok: false, message: "Flag --until requires at least one state: idle, done, or blocked." };
  }
  for (const part of parts) {
    if (!VALID_WAIT_STATES.has(part)) {
      return { ok: false, message: `Invalid --until state "${part}". Expected idle, done, or blocked.` };
    }
  }
  return { ok: true, targets: new Set(parts) };
}

function sessionMatchesTargets(session: SessionRecord, targets: ReadonlySet<string>): boolean {
  return targets.has(session.status) || targets.has(session.oscState);
}

function parseSseBlock(block: string): { readonly event: string; readonly data: string } | undefined {
  let eventName = "message";
  const dataLines: string[] = [];
  for (const rawLine of block.split(LINE_SPLIT_RE)) {
    if (rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      eventName = rawLine.slice("event:".length).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice("data:".length).trimStart());
    }
  }
  if (dataLines.length === 0) return undefined;
  return { event: eventName, data: dataLines.join("\n") };
}

function resolveCommandArgs(
  rawCommand: string | undefined,
  positionals: readonly string[],
): { readonly command?: string; readonly args?: readonly string[] } {
  let command: string | undefined = rawCommand?.trim() || undefined;
  let args: readonly string[] | undefined = positionals.length > 0 ? positionals : undefined;
  if (command !== undefined && args === undefined && WHITESPACE_RE.test(command)) {
    args = ["-c", command];
    command = "/bin/sh";
  }
  return { command, args };
}

function buildSessionSpawnBody(
  flags: SessionSpawnFlagInput,
  positionals: readonly string[],
  cwd: string,
  defaultHarness?: HarnessId,
):
  | {
      readonly ok: true;
      readonly body: {
        readonly id?: string;
        readonly projectId: string;
        readonly parentId?: string;
        readonly harness?: HarnessId;
        readonly permissionMode?: PermissionMode;
        readonly accountId?: string;
        readonly modelConnectionId?: string;
        readonly worktreePath?: string;
        readonly branch?: string;
        readonly command?: string;
        readonly args?: readonly string[];
        readonly dockerImage?: string;
        readonly usePty?: boolean;
        readonly notifyOnCompletion?: boolean;
        readonly alwaysResume?: boolean;
      };
    }
  | { readonly ok: false; readonly message: string } {
  const projectId = flags.project?.trim() ?? "";
  if (projectId.length === 0) {
    return { ok: false, message: "Flag --project <id> is required." };
  }
  let harness: HarnessId | undefined = defaultHarness;
  if (flags.harness !== undefined) {
    const parsedHarness = parseHarnessId(flags.harness);
    if (!parsedHarness) {
      return {
        ok: false,
        message: `Invalid --harness "${flags.harness}". Expected claude, codex, agy, opencode, shell, or docker.`,
      };
    }
    harness = parsedHarness;
  }
  let permissionMode: PermissionMode | undefined;
  if (flags["permission-mode"] !== undefined) {
    const parsedMode = parsePermissionMode(flags["permission-mode"]);
    if (!parsedMode) {
      return {
        ok: false,
        message: `Invalid --permission-mode "${flags["permission-mode"]}". Expected supervised, auto-edits, full-access, or plan.`,
      };
    }
    permissionMode = parsedMode;
  }
  const { command, args } = resolveCommandArgs(flags.command, positionals);
  return {
    ok: true,
    body: {
      id: flags.id,
      projectId,
      parentId: flags.parent,
      harness,
      permissionMode,
      accountId: flags.account,
      modelConnectionId: flags["model-connection"],
      worktreePath: flags.worktree ? path.resolve(cwd, flags.worktree) : undefined,
      branch: flags.branch,
      command,
      args,
      dockerImage: flags["docker-image"],
      usePty: flags["no-pty"] ? false : undefined,
      notifyOnCompletion: flags["notify-on-completion"] ? true : undefined,
      alwaysResume: flags["always-resume"] ? true : undefined,
    },
  };
}

async function fetchSessionCapture(
  baseUrl: string,
  sessionId: string,
  maxLines: number,
  maxChars: number,
): Promise<CapturePayload> {
  const captured = await daemonRequest<{
    readonly sessionId: string;
    readonly text: string;
    readonly lineCount: number;
    readonly status: SessionRecord["status"];
    readonly oscState: Osc7501State;
    readonly oscMessage: string;
  }>("GET", `/api/sessions/${encodeURIComponent(sessionId)}/capture?maxChars=${String(maxChars)}`, {
    baseUrl,
  });
  const clipped = clipLines(captured.text, maxLines);
  return {
    ...captured,
    text: clipped.text,
    returnedLines: clipped.returnedLines,
  };
}

async function openDaemonEventsSse(
  baseUrl: string,
  timeoutSeconds: number,
): Promise<
  | {
      readonly ok: true;
      readonly sseResponse: Response;
      readonly controller: AbortController;
      readonly timeoutSignal: AbortSignal;
      readonly signal: AbortSignal;
    }
  | { readonly ok: false; readonly result: CommandResult }
> {
  const controller = new AbortController();
  const timeoutSignal = AbortSignal.timeout(timeoutSeconds * 1000);
  const signal = AbortSignal.any([controller.signal, timeoutSignal]);
  try {
    const sseResponse = await fetch(`${baseUrl}/api/events`, {
      headers: { accept: "text/event-stream", ...buildAuthHeaders(undefined, { baseUrl }) },
      signal,
    });
    if (!sseResponse.ok || !sseResponse.body) {
      controller.abort();
      await sseResponse.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        result: {
          ok: false,
          message: `Failed to subscribe to ${baseUrl}/api/events (HTTP ${String(sseResponse.status)}).`,
          exitCode: 1,
        },
      };
    }
    return { ok: true, sseResponse, controller, timeoutSignal, signal };
  } catch (error: unknown) {
    controller.abort();
    return { ok: false, result: daemonErrorResult(error) };
  }
}

async function waitForSessionOverSse(options: {
  readonly baseUrl: string;
  readonly sessionId: string;
  readonly targets: ReadonlySet<string>;
  readonly timeoutSeconds: number;
  readonly startedAt: number;
  readonly sseResponse: Response;
  readonly controller: AbortController;
  readonly timeoutSignal: AbortSignal;
  readonly signal: AbortSignal;
}): Promise<{ readonly ok: true; readonly data: WaitPayload } | { readonly ok: false; readonly result: CommandResult }> {
  const { baseUrl, sessionId, targets, timeoutSeconds, startedAt, sseResponse, controller, timeoutSignal, signal } =
    options;
  const findSession = async (): Promise<SessionRecord | undefined> => {
    const list = await daemonRequest<{ readonly sessions: readonly SessionRecord[] }>("GET", "/api/sessions", {
      baseUrl,
      signal,
    });
    return list.sessions.find((s) => s.id === sessionId);
  };

  try {
    const initial = await findSession();
    if (!initial) {
      controller.abort();
      await sseResponse.body?.cancel().catch(() => undefined);
      return { ok: false, result: { ok: false, message: `[HTTP 404] Session "${sessionId}" not found.`, exitCode: 1 } };
    }
    if (sessionMatchesTargets(initial, targets)) {
      controller.abort();
      await sseResponse.body?.cancel().catch(() => undefined);
      return {
        ok: true,
        data: {
          sessionId: initial.id,
          status: initial.status,
          oscState: initial.oscState,
          oscMessage: initial.oscMessage,
          alive: initial.alive,
          matched: true,
          exited: !initial.alive,
          elapsedMs: Date.now() - startedAt,
        },
      };
    }

    const body = sseResponse.body;
    if (!body) {
      controller.abort();
      return {
        ok: false,
        result: { ok: false, message: `Event stream body missing for ${baseUrl}/api/events.`, exitCode: 1 },
      };
    }
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let separator = SSE_FRAME_SEPARATOR_RE.exec(buffer);
        while (separator !== null) {
          const rawBlock = buffer.slice(0, separator.index);
          buffer = buffer.slice(separator.index + separator[0].length);
          separator = SSE_FRAME_SEPARATOR_RE.exec(buffer);
          const parsed = parseSseBlock(rawBlock);
          if (!parsed || parsed.event !== "change") continue;
          let eventPayload: DaemonChangeEvent | undefined;
          try {
            eventPayload = JSON.parse(parsed.data) as DaemonChangeEvent;
          } catch {
            continue;
          }
          if (eventPayload.sessionId && eventPayload.sessionId !== sessionId) continue;
          const latest = await findSession();
          if (!latest) {
            return {
              ok: false,
              result: { ok: false, message: `Session "${sessionId}" disappeared while waiting.`, exitCode: 1 },
            };
          }
          const matched = sessionMatchesTargets(latest, targets);
          const exited = eventPayload.kind === "session.exit";
          if (matched || exited) {
            return {
              ok: true,
              data: {
                sessionId: latest.id,
                status: latest.status,
                oscState: latest.oscState,
                oscMessage: latest.oscMessage,
                alive: latest.alive,
                matched,
                exited: exited || !latest.alive,
                elapsedMs: Date.now() - startedAt,
              },
            };
          }
        }
      }
    } finally {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    }

    return {
      ok: false,
      result: {
        ok: false,
        message: `Event stream closed before session "${sessionId}" reached ${[...targets].join("|")}.`,
        exitCode: 1,
      },
    };
  } catch (error: unknown) {
    controller.abort();
    if (timeoutSignal.aborted) {
      return {
        ok: false,
        result: {
          ok: false,
          message: `Timed out after ${String(timeoutSeconds)}s waiting for session "${sessionId}" to reach ${[...targets].join("|")}.`,
          exitCode: 124,
        },
      };
    }
    return { ok: false, result: daemonErrorResult(error) };
  }
}

export const projectCommand = defineCommand({
  name: "project",
  summary: "Register or list vibemux projects (1 root chat per project)",
  usage: "pnpm cli project <add <name> <rootPath> [--harness claude|codex|agy|opencode|shell] [--model-connection <id>] | ls> [--json]",
  flags: {
    "model-connection": { kind: "string", description: "Saved model connection for OpenCode" },
    harness: { kind: "string", description: "Default root session harness (claude|codex|agy|opencode|shell)" },
    branch: { kind: "string", description: "Default integration branch (default develop)" },
    "auto-merge": { kind: "boolean", description: "Enable test-gated auto-merge to default branch" },
    id: { kind: "string", description: "Explicit project ID override" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const subcommand = positionals[0] ?? "ls";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        return { ok: true, data: { projects: snapshot.projects }, lines: formatProjects(snapshot.projects) };
      }
      if (subcommand === "add") {
        const name = positionals[1]?.trim() ?? "";
        const rawRoot = positionals[2]?.trim() ?? "";
        if (name.length === 0 || rawRoot.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli project add <name> <rootPath> [--harness claude|codex|agy|opencode|shell]",
            exitCode: 2,
          };
        }
        let harness: HarnessId | undefined;
        if (flags.harness !== undefined) {
          const parsedHarness = parseHarnessId(flags.harness);
          if (!parsedHarness) {
            return {
              ok: false,
              message: `Invalid --harness "${flags.harness}". Expected claude, codex, agy, opencode, shell, or docker.`,
              exitCode: 2,
            };
          }
          harness = parsedHarness;
        }
        const rootPath = path.resolve(ctx.cwd, rawRoot);
        const created = await daemonRequest<{ readonly project: ProjectRecord; readonly rootSession: SessionRecord }>(
          "POST",
          "/api/projects",
          {
            baseUrl,
            body: {
              id: flags.id,
              name,
              rootPath,
              harness,
              modelConnectionId: flags["model-connection"],
              defaultBranch: flags.branch,
              autoMerge: flags["auto-merge"],
            },
          },
        );
        return {
          ok: true,
          data: created,
          lines: [
            `Registered project ${created.project.id} (${created.project.name}) rootSession=${created.rootSession.id} at ${created.project.rootPath}`,
          ],
        };
      }
      return {
        ok: false,
        message: `Unknown project subcommand "${subcommand}". Expected add or ls.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const lsCommand = defineCommand({
  name: "ls",
  summary: "List sessions with status, OSC 7501 state, harness, account, branch, and PID",
  usage: "pnpm cli ls [--project <id>] [--archived] [--json]",
  flags: {
    project: { kind: "string", short: "p", description: "Filter sessions by project ID" },
    archived: { kind: "boolean", short: "a", description: "Include archived sessions" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags }) => {
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const response = await daemonRequest<{ readonly sessions: readonly SessionRecord[] }>("GET", "/api/sessions", {
        baseUrl,
      });
      const sessions = response.sessions.filter(
        (session) =>
          (flags.project ? session.projectId === flags.project : true) &&
          (flags.archived ? true : !session.archived),
      );
      return { ok: true, data: { sessions }, lines: formatSessions(sessions) };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const spawnCommand = defineCommand({
  name: "spawn",
  summary: "Spawn a root or child sub-agent session under a project",
  usage: "pnpm cli spawn --project <id> [--parent <sessionId>] [--harness claude|codex|agy|opencode|shell|docker] [--model-connection <id>] [--permission-mode supervised|auto-edits|full-access|plan] [--account <id>] [--worktree <path>] [--command <cmd>] [--json]",
  flags: {
    project: { kind: "string", short: "p", description: "Project ID to spawn the session under" },
    parent: { kind: "string", description: "Parent session ID (defaults to project root session)" },
    harness: { kind: "string", description: "Harness to launch (claude|codex|agy|opencode|shell|docker)" },
    "permission-mode": { kind: "string", description: "Official CLI permission preset (supervised|auto-edits|full-access|plan)" },
    "model-connection": { kind: "string", description: "Saved model connection for OpenCode" },
    account: { kind: "string", description: "Account profile ID override" },
    worktree: { kind: "string", description: "Worktree directory path override" },
    branch: { kind: "string", description: "Git branch label for the session" },
    command: { kind: "string", description: "Custom command to execute in the session" },
    "docker-image": { kind: "string", description: "Docker image when --harness docker is used" },
    id: { kind: "string", description: "Explicit session ID override" },
    "no-pty": { kind: "boolean", description: "Run without a PTY wrapper" },
    "notify-on-completion": { kind: "boolean", description: "Wake parent session automatically when this child finishes" },
    "always-resume": { kind: "boolean", description: "Auto-queue resume on transient API 5xx or usage-limit resets" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const built = buildSessionSpawnBody(flags, positionals, ctx.cwd);
    if (!built.ok) return { ok: false, message: built.message, exitCode: 2 };
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const created = await daemonRequest<{ readonly session: SessionRecord }>("POST", "/api/sessions", {
        baseUrl,
        body: built.body,
      });
      const s = created.session;
      return {
        ok: true,
        data: created,
        lines: [
          `Spawned session ${s.id} (project=${s.projectId}, harness=${s.harness}, mode=${s.permissionMode}, status=${s.status}, pid=${s.pid !== null ? String(s.pid) : "-"})`,
        ],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const sendCommand = defineCommand({
  name: "send",
  summary: "Send input, queue/steer mid-run prompts, or route @claude/@codex/@agy/@<node> mentions",
  usage: "pnpm cli send <sessionId> <prompt...> [--mode auto|queue|immediate] [--steer <queueId>] [--cancel <queueId>] [--no-submit] [--paste] [--json]",
  flags: {
    mode: { kind: "string", short: "m", description: "Dispatch mode: auto, queue, or immediate (default auto)" },
    steer: { kind: "string", description: "Immediately steer a queued prompt ID on this session" },
    cancel: { kind: "string", description: "Remove a queued prompt ID from this session" },
    "no-submit": { kind: "boolean", description: "Write input without sending Enter" },
    paste: { kind: "boolean", description: "Send as bracketed paste" },
    from: { kind: "string", description: "Source agent label for cross-agent routing" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const [sessionId, ...rest] = positionals;
    if (!sessionId) {
      return {
        ok: false,
        message: "Usage: pnpm cli send <sessionId> <prompt...> [--mode auto|queue|immediate] [--steer <queueId>] [--cancel <queueId>]",
        exitCode: 2,
      };
    }
    if (flags.steer && flags.cancel) {
      return { ok: false, message: "Cannot combine --steer and --cancel.", exitCode: 2 };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (flags.steer !== undefined) {
        const queueId = flags.steer.trim();
        if (queueId.length === 0) {
          return { ok: false, message: "Flag --steer requires a non-empty queueId.", exitCode: 2 };
        }
        const steered = await daemonRequest<{
          readonly steered: true;
          readonly prompt: QueuedPromptRecord;
          readonly result: { readonly routedToSessionId?: string; readonly dispatchedTask?: BridgeTaskRecord; readonly sent: boolean };
        }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}/steer`, {
          baseUrl,
          body: {},
        });
        return {
          ok: true,
          data: steered,
          lines: [`Steered queued prompt ${queueId} on session ${sessionId}.`],
        };
      }
      if (flags.cancel !== undefined) {
        const queueId = flags.cancel.trim();
        if (queueId.length === 0) {
          return { ok: false, message: "Flag --cancel requires a non-empty queueId.", exitCode: 2 };
        }
        const cancelled = await daemonRequest<{
          readonly removed: true;
          readonly queuedPrompts: readonly QueuedPromptRecord[];
        }>("DELETE", `/api/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}`, {
          baseUrl,
        });
        return {
          ok: true,
          data: cancelled,
          lines: [
            `Removed queued prompt ${queueId} from session ${sessionId} (${String(cancelled.queuedPrompts.length)} remaining).`,
          ],
        };
      }

      const rawMode = flags.mode?.trim().toLowerCase();
      if (rawMode !== undefined && !VALID_SEND_MODES.has(rawMode as SendMode | "raw")) {
        return {
          ok: false,
          message: `Invalid --mode "${flags.mode ?? ""}". Expected auto, queue, immediate, or raw.`,
          exitCode: 2,
        };
      }
      const mode = rawMode === "raw" ? "raw" : rawMode !== undefined ? normalizeSendMode(rawMode) : undefined;
      const text = rest.join(" ");
      if (text.length === 0) {
        return { ok: false, message: "Usage: pnpm cli send <sessionId> <prompt...> [--mode auto|queue|immediate|raw]", exitCode: 2 };
      }
      const response = await daemonRequest<{
        readonly sent: boolean;
        readonly queued?: boolean;
        readonly queuedPrompt?: QueuedPromptRecord;
        readonly routedToSessionId?: string;
        readonly dispatchedTask?: BridgeTaskRecord;
      }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/send`, {
        baseUrl,
        body: {
          text,
          submit: !flags["no-submit"],
          paste: flags.paste ? true : undefined,
          fromAgent: flags.from,
          mode,
        },
      });
      const line = response.queued && response.queuedPrompt
        ? `Queued prompt ${response.queuedPrompt.id} on session ${sessionId}`
        : response.dispatchedTask
          ? `Dispatched bridge task ${response.dispatchedTask.id} -> ${response.dispatchedTask.targetNodeId} (${response.dispatchedTask.status})`
          : `Sent to session ${response.routedToSessionId ?? sessionId}`;
      return { ok: true, data: response, lines: [line] };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const captureCommand = defineCommand({
  name: "capture",
  summary: "Capture secret-scrubbed terminal output and OSC 7501 state for a session",
  usage: "pnpm cli capture <sessionId> [--lines 200] [--json]",
  flags: {
    lines: { kind: "string", short: "n", description: "Maximum trailing output lines to return (default 200)" },
    "max-chars": { kind: "string", description: "Maximum characters to fetch from daemon (default 65536)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return { ok: false, message: "Usage: pnpm cli capture <sessionId> [--lines 200]", exitCode: 2 };
    }
    const parsedLines = parseIntegerFlag(flags.lines, "lines", 200, 1, 100_000);
    if (!parsedLines.ok) return { ok: false, message: parsedLines.message, exitCode: 2 };
    const parsedChars = parseIntegerFlag(flags["max-chars"], "max-chars", 65_536, 128, 1_048_576);
    if (!parsedChars.ok) return { ok: false, message: parsedChars.message, exitCode: 2 };

    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const data = await fetchSessionCapture(baseUrl, sessionId, parsedLines.value, parsedChars.value);
      const header = `[${data.sessionId}] status=${data.status} osc=${data.oscState}${data.oscMessage ? ` (${data.oscMessage})` : ""}`;
      const outputLines = data.text.length > 0 ? [header, data.text] : [header];
      return { ok: true, data, lines: outputLines };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const sendKeyCommand = defineCommand({
  name: "send-key",
  summary: "Send a terminal control or navigation key (Enter, Escape, Tab, C-c, arrows) to a live session",
  usage: "pnpm cli send-key <sessionId> <key> [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    const key = positionals[1]?.trim() ?? "";
    if (sessionId.length === 0 || key.length === 0) {
      return {
        ok: false,
        message: `Usage: pnpm cli send-key <sessionId> <key>. Supported keys: ${TERMINAL_KEY_NAMES.join(", ")}.`,
        exitCode: 2,
      };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const response = await daemonRequest<{ readonly sessionId: string; readonly key: string; readonly sent: true }>(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionId)}/send-key`,
        {
          baseUrl,
          body: { key },
        },
      );
      return {
        ok: true,
        data: response,
        lines: [`Sent key ${response.key} to session ${response.sessionId}.`],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const runCommand = defineCommand({
  name: "run",
  summary: "Spawn a command session and optionally wait over SSE and capture scrubbed output",
  usage: "pnpm cli run --project <id> --command <cmd> [--parent <sessionId>] [--harness shell|claude|codex|agy|opencode|docker] [--wait] [--until done|idle|blocked] [--timeout 60] [--lines 200] [--json]",
  flags: {
    project: { kind: "string", short: "p", description: "Project ID to run the session under" },
    command: { kind: "string", short: "c", description: "Command to execute in the spawned session" },
    parent: { kind: "string", description: "Parent session ID (defaults to project root session)" },
    harness: { kind: "string", description: "Harness to launch (shell|claude|codex|agy|opencode|docker, default shell)" },
    "permission-mode": { kind: "string", description: "Official CLI permission preset (supervised|auto-edits|full-access|plan)" },
    "model-connection": { kind: "string", description: "Saved model connection for OpenCode" },
    account: { kind: "string", description: "Account profile ID override" },
    worktree: { kind: "string", description: "Worktree directory path override" },
    branch: { kind: "string", description: "Git branch label for the session" },
    "docker-image": { kind: "string", description: "Docker image when --harness docker is used" },
    id: { kind: "string", description: "Explicit session ID override" },
    "no-pty": { kind: "boolean", description: "Run without a PTY wrapper" },
    wait: { kind: "boolean", short: "w", description: "Wait over /api/events SSE until completion and capture output" },
    until: { kind: "string", short: "u", description: "Target state(s) when --wait is set: done, idle, or blocked" },
    timeout: { kind: "string", short: "t", description: "Timeout in seconds when --wait is set (default 60)" },
    lines: { kind: "string", short: "n", description: "Maximum trailing output lines to capture (default 200)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const rawCommand = flags.command?.trim() ?? "";
    if (rawCommand.length === 0) {
      return {
        ok: false,
        message: "Usage: pnpm cli run --project <id> --command <cmd> [--wait] [--until done|idle|blocked] [--timeout 60] [--lines 200]",
        exitCode: 2,
      };
    }
    const built = buildSessionSpawnBody(flags, positionals, ctx.cwd, "shell");
    if (!built.ok) return { ok: false, message: built.message, exitCode: 2 };
    const parsedTargets = parseWaitTargets(flags.until);
    if (!parsedTargets.ok) return { ok: false, message: parsedTargets.message, exitCode: 2 };
    const parsedTimeout = parseIntegerFlag(flags.timeout, "timeout", 60, 1, 86_400);
    if (!parsedTimeout.ok) return { ok: false, message: parsedTimeout.message, exitCode: 2 };
    const parsedLines = parseIntegerFlag(flags.lines, "lines", 200, 1, 100_000);
    if (!parsedLines.ok) return { ok: false, message: parsedLines.message, exitCode: 2 };

    let baseUrl: string;
    try {
      baseUrl = resolveDaemonUrl({ url: flags.url });
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }

    const startedAt = Date.now();
    let sseHandle:
      | {
          readonly sseResponse: Response;
          readonly controller: AbortController;
          readonly timeoutSignal: AbortSignal;
          readonly signal: AbortSignal;
        }
      | undefined;

    if (flags.wait) {
      const opened = await openDaemonEventsSse(baseUrl, parsedTimeout.value);
      if (!opened.ok) return opened.result;
      sseHandle = opened;
    }

    try {
      const created = await daemonRequest<{ readonly session: SessionRecord }>("POST", "/api/sessions", {
        baseUrl,
        body: built.body,
      });
      const session = created.session;
      if (!flags.wait || !sseHandle) {
        return {
          ok: true,
          data: { session },
          lines: [
            `Started session ${session.id} (project=${session.projectId}, harness=${session.harness}, pid=${session.pid !== null ? String(session.pid) : "-"})`,
          ],
        };
      }

      const waited = await waitForSessionOverSse({
        baseUrl,
        sessionId: session.id,
        targets: parsedTargets.targets,
        timeoutSeconds: parsedTimeout.value,
        startedAt,
        sseResponse: sseHandle.sseResponse,
        controller: sseHandle.controller,
        timeoutSignal: sseHandle.timeoutSignal,
        signal: sseHandle.signal,
      });
      if (!waited.ok) return waited.result;

      const capture = await fetchSessionCapture(baseUrl, session.id, parsedLines.value, 65_536);
      const header = `[${session.id}] status=${waited.data.status} osc=${waited.data.oscState} elapsed=${String(waited.data.elapsedMs)}ms`;
      const lines = capture.text.length > 0 ? [header, capture.text] : [header];
      return {
        ok: true,
        data: { session, wait: waited.data, capture },
        lines,
      };
    } catch (error: unknown) {
      sseHandle?.controller.abort();
      await sseHandle?.sseResponse.body?.cancel().catch(() => undefined);
      return daemonErrorResult(error);
    }
  },
});

export const waitCommand = defineCommand({
  name: "wait",
  summary: "Wait race-free for a session turn, output substring, child agents, or legacy SSE state",
  usage: "pnpm cli wait <sessionId> [--after-turn N] [--output STR] [--children] [--timeout MS] [--until idle|done|blocked] [--json]",
  flags: {
    "after-turn": { kind: "string", description: "Return immediately if session turn already exceeds N" },
    output: { kind: "string", short: "o", description: "Wait until output produced after wait start contains STR" },
    children: { kind: "boolean", description: "Wait for child sessions of this session to finish working" },
    until: { kind: "string", short: "u", description: "Legacy SSE wait target state(s): idle, done, or blocked (comma-separated)" },
    timeout: { kind: "string", short: "t", description: "Timeout in ms (default 180000; seconds when using --until)" },
    "waiter-session": { kind: "string", description: "Session ID of the waiting agent (enables message wakeup)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return {
        ok: false,
        message: "Usage: pnpm cli wait <sessionId> [--after-turn N] [--output STR] [--children] [--timeout MS]",
        exitCode: 2,
      };
    }

    let baseUrl: string;
    try {
      baseUrl = resolveDaemonUrl({ url: flags.url });
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }

    const useLegacySse =
      flags.until !== undefined &&
      flags["after-turn"] === undefined &&
      flags.output === undefined &&
      flags.children !== true;

    if (useLegacySse) {
      const parsedTargets = parseWaitTargets(flags.until);
      if (!parsedTargets.ok) return { ok: false, message: parsedTargets.message, exitCode: 2 };
      const parsedTimeout = parseIntegerFlag(flags.timeout, "timeout", 60, 1, 86_400);
      if (!parsedTimeout.ok) return { ok: false, message: parsedTimeout.message, exitCode: 2 };

      const startedAt = Date.now();
      const opened = await openDaemonEventsSse(baseUrl, parsedTimeout.value);
      if (!opened.ok) return opened.result;

      const waited = await waitForSessionOverSse({
        baseUrl,
        sessionId,
        targets: parsedTargets.targets,
        timeoutSeconds: parsedTimeout.value,
        startedAt,
        sseResponse: opened.sseResponse,
        controller: opened.controller,
        timeoutSignal: opened.timeoutSignal,
        signal: opened.signal,
      });
      if (!waited.ok) return waited.result;

      return {
        ok: true,
        data: waited.data,
        lines: [
          `Session ${waited.data.sessionId} reached ${waited.data.status} (osc=${waited.data.oscState}, elapsed=${String(waited.data.elapsedMs)}ms)`,
        ],
      };
    }

    const parsedAfterTurn =
      flags["after-turn"] !== undefined
        ? parseIntegerFlag(flags["after-turn"], "after-turn", 0, 0, 1_000_000_000)
        : null;
    if (parsedAfterTurn && !parsedAfterTurn.ok) {
      return { ok: false, message: parsedAfterTurn.message, exitCode: 2 };
    }
    const parsedTimeoutMs = parseIntegerFlag(flags.timeout, "timeout", 180_000, 1, 180_000);
    if (!parsedTimeoutMs.ok) return { ok: false, message: parsedTimeoutMs.message, exitCode: 2 };

    try {
      const result = await daemonRequest<{
        readonly sessionId: string;
        readonly ended: boolean;
        readonly reason: string;
        readonly status: string | null;
        readonly turn: number;
        readonly exitCode: number | null;
        readonly signal: string | null;
        readonly children: readonly unknown[];
        readonly from?: string | null;
      }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/wait`, {
        baseUrl,
        signal: AbortSignal.timeout(parsedTimeoutMs.value + 5_000),
        body: {
          ...(parsedAfterTurn !== null ? { afterTurn: parsedAfterTurn.value } : {}),
          ...(flags.output !== undefined ? { output: flags.output } : {}),
          ...(flags.children === true ? { children: true } : {}),
          timeoutMs: parsedTimeoutMs.value,
          ...(flags["waiter-session"] !== undefined ? { waiterSessionId: flags["waiter-session"] } : {}),
        },
      });
      return {
        ok: true,
        data: result,
        lines: [
          `Session ${result.sessionId} wait ${result.ended ? "ended" : "returned"} (reason=${result.reason}, status=${result.status ?? "none"}, turn=${String(result.turn)})`,
        ],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const putCommand = defineCommand({
  name: "put",
  summary: "Send a prompt or message to a session and wake any active waiter",
  usage: "pnpm cli put <sessionId> <prompt...> [--from <senderId>] [--no-submit] [--json]",
  flags: {
    from: { kind: "string", description: "Optional sender session ID (omit for human sender)" },
    "no-submit": { kind: "boolean", description: "Write text without pressing Enter" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    const text = positionals.slice(1).join(" ");
    if (sessionId.length === 0 || text.length === 0) {
      return { ok: false, message: "Usage: pnpm cli put <sessionId> <prompt...> [--from <senderId>]", exitCode: 2 };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const result = await daemonRequest<{
        readonly ok: true;
        readonly sessionId: string;
        readonly turn: number;
        readonly sent: boolean;
        readonly from: string | null;
      }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/put`, {
        baseUrl,
        body: {
          text,
          submit: flags["no-submit"] !== true,
          ...(flags.from !== undefined ? { from: flags.from } : {}),
        },
      });
      return {
        ok: true,
        data: result,
        lines: [`Put to ${result.sessionId} (turn=${String(result.turn)}, sent=${String(result.sent)})`],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const searchCommand = defineCommand({
  name: "search",
  summary: "Search active and archived session transcripts via SQLite FTS5",
  usage: "pnpm cli search <query...> [--limit 25] [--json]",
  flags: {
    limit: { kind: "string", short: "n", description: "Maximum matching hits to return (default 25)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const query = positionals.join(" ").trim();
    if (query.length === 0) {
      return { ok: false, message: "Usage: pnpm cli search <query...> [--limit 25]", exitCode: 2 };
    }
    const parsedLimit = parseIntegerFlag(flags.limit, "limit", 25, 1, 500);
    if (!parsedLimit.ok) return { ok: false, message: parsedLimit.message, exitCode: 2 };

    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const response = await daemonRequest<{ readonly results: readonly SearchHit[] }>(
        "GET",
        `/api/search?q=${encodeURIComponent(query)}&limit=${String(parsedLimit.value)}`,
        { baseUrl },
      );
      const lines =
        response.results.length === 0
          ? [`No transcript matches for "${query}".`]
          : response.results.map(
              (hit) =>
                `${hit.sessionId} (${hit.projectId}${hit.archived ? ", archived" : ""}): ${hit.snippet.replace(WHITESPACE_RUN_RE, " ").trim()}`,
            );
      return { ok: true, data: { query, results: response.results }, lines };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const checkpointsCommand = defineCommand({
  name: "checkpoints",
  summary: "List hidden git turn checkpoints captured for a session",
  usage: "pnpm cli checkpoints <sessionId> [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return { ok: false, message: "Usage: pnpm cli checkpoints <sessionId>", exitCode: 2 };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const response = await daemonRequest<{
        readonly sessionId: string;
        readonly checkpoints: readonly SessionCheckpointRecord[];
      }>("GET", `/api/sessions/${encodeURIComponent(sessionId)}/checkpoints`, { baseUrl });
      const lines =
        response.checkpoints.length === 0
          ? [`No checkpoints recorded for session ${sessionId}.`]
          : response.checkpoints.map(
              (cp) =>
                `turn=${String(cp.turn)}  sha=${cp.commitSha.slice(0, 12)}  label=${cp.label}  ref=${cp.refName}`,
            );
      return { ok: true, data: response, lines };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const diffCommand = defineCommand({
  name: "diff",
  summary: "Inspect per-turn or working-tree git numstat and secret-scrubbed unified diff for a session",
  usage: "pnpm cli diff <sessionId> [--from <turn>] [--to <turn>] [--json]",
  flags: {
    from: { kind: "string", description: "Starting checkpoint turn number" },
    to: { kind: "string", description: "Ending checkpoint turn number" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return { ok: false, message: "Usage: pnpm cli diff <sessionId> [--from <turn>] [--to <turn>]", exitCode: 2 };
    }
    const params = new URLSearchParams();
    if (flags.from !== undefined) {
      const parsedFrom = parseIntegerFlag(flags.from, "from", 1, 1);
      if (!parsedFrom.ok) return { ok: false, message: parsedFrom.message, exitCode: 2 };
      params.set("from", String(parsedFrom.value));
    }
    if (flags.to !== undefined) {
      const parsedTo = parseIntegerFlag(flags.to, "to", 1, 1);
      if (!parsedTo.ok) return { ok: false, message: parsedTo.message, exitCode: 2 };
      params.set("to", String(parsedTo.value));
    }
    const querySuffix = params.size > 0 ? `?${params.toString()}` : "";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const diff = await daemonRequest<SessionDiffResult>(
        "GET",
        `/api/sessions/${encodeURIComponent(sessionId)}/diff${querySuffix}`,
        { baseUrl },
      );
      const range =
        diff.fromTurn !== null || diff.toTurn !== null
          ? `turns ${String(diff.fromTurn ?? "HEAD")}..${String(diff.toTurn ?? "working-tree")}`
          : "working-tree";
      const lines = [
        `[${diff.sessionId}] ${range}  files=${String(diff.files.length)}${diff.truncated ? " (truncated)" : ""}`,
        ...diff.files.map((file) => `  +${String(file.additions)}/-${String(file.deletions)}  ${file.path}`),
        ...(diff.patch.trim().length > 0 ? ["", diff.patch.trimEnd()] : []),
      ];
      return { ok: true, data: diff, lines };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const rollbackCommand = defineCommand({
  name: "rollback",
  summary: "Roll back an isolated session worktree to a captured hidden git checkpoint turn",
  usage: "pnpm cli rollback <sessionId> <turn> [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    const rawTurn = positionals[1]?.trim();
    if (sessionId.length === 0 || rawTurn === undefined || rawTurn.length === 0) {
      return { ok: false, message: "Usage: pnpm cli rollback <sessionId> <turn>", exitCode: 2 };
    }
    const parsedTurn = parseIntegerFlag(rawTurn, "turn", 1, 1);
    if (!parsedTurn.ok) return { ok: false, message: parsedTurn.message, exitCode: 2 };

    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const result = await daemonRequest<{
        readonly sessionId: string;
        readonly rolledBackToTurn: number;
        readonly checkpoint?: SessionCheckpointRecord;
      }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/rollback`, {
        baseUrl,
        body: { turn: parsedTurn.value },
      });
      const postRef = result.checkpoint ? ` (saved post-rollback turn ${String(result.checkpoint.turn)})` : "";
      return {
        ok: true,
        data: result,
        lines: [`Rolled back session ${result.sessionId} to turn ${String(result.rolledBackToTurn)}${postRef}.`],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const closeCommand = defineCommand({
  name: "close",
  summary: "Close a child session into the undo-close grace buffer (keeping PTY alive until expiry)",
  usage: "pnpm cli close <sessionId> [--grace <0-300>] [--immediate] [--url <url>] [--json]",
  flags: {
    grace: { kind: "string", description: "Undo-close grace timer in seconds (0-300, default 60)" },
    immediate: { kind: "boolean", description: "Bypass undo buffer and stop PTY immediately" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return { ok: false, message: "Usage: pnpm cli close <sessionId> [--grace <0-300>] [--immediate]", exitCode: 2 };
    }
    let graceSec: number | undefined;
    if (flags.grace !== undefined) {
      const parsed = parseIntegerFlag(flags.grace, "grace", 60, 0, 300);
      if (!parsed.ok) return { ok: false, message: parsed.message, exitCode: 2 };
      graceSec = parsed.value;
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const result = await daemonRequest<{
        readonly ok: true;
        readonly sessionId: string;
        readonly pendingClose: boolean;
        readonly undoClose: { readonly graceSec: number; readonly expiresAt: number; readonly ptyAlive: boolean } | null;
      }>("DELETE", `/api/sessions/${encodeURIComponent(sessionId)}`, {
        baseUrl,
        body: {
          ...(graceSec !== undefined ? { graceSec } : {}),
          ...(flags.immediate ? { immediate: true } : {}),
        },
      });
      const line =
        result.pendingClose && result.undoClose
          ? `Buffered close for ${result.sessionId} (undo grace ${String(result.undoClose.graceSec)}s, ptyAlive=${String(result.undoClose.ptyAlive)}). Run "vibemux undo-close ${result.sessionId}" to restore.`
          : `Closed session ${result.sessionId} immediately.`;
      return { ok: true, data: result, lines: [line] };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});

export const undoCloseCommand = defineCommand({
  name: "undo-close",
  summary: "Instantly restore a buffered child session before its undo-close grace timer expires",
  usage: "pnpm cli undo-close <sessionId> [--url <url>] [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    if (sessionId.length === 0) {
      return { ok: false, message: "Usage: pnpm cli undo-close <sessionId>", exitCode: 2 };
    }
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const result = await daemonRequest<{
        readonly ok: true;
        readonly restored: true;
        readonly session: SessionRecord;
      }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/undo-close`, {
        baseUrl,
        body: {},
      });
      return {
        ok: true,
        data: result,
        lines: [`Restored session ${result.session.id} (alive=${String(result.session.alive)}, status=${result.session.status}).`],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
