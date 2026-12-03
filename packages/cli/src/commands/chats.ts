import type {
  DiscoverLocalChatsResult,
  DiscoveredChatDetail,
  DiscoveredChatSummary,
  ProjectRecord,
  SessionRecord,
} from "@vibemux/daemon";
import {
  daemonErrorResult,
  daemonRequest,
  handoffDiscoveredChatToCoordinator,
  parseIntegerFlag,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

interface DiscoveredChatsResponse extends DiscoverLocalChatsResult {
  readonly ok: true;
}

interface DiscoveredChatDetailResponse {
  readonly ok: true;
  readonly chat: DiscoveredChatDetail;
}

interface ResumeChatResponse {
  readonly ok: true;
  readonly session: SessionRecord;
  readonly project: ProjectRecord;
  readonly resumedFrom: { readonly source: "claude" | "codex"; readonly id: string };
}

function formatChatSummaryLines(chats: readonly DiscoveredChatSummary[]): readonly string[] {
  if (chats.length === 0) {
    return ["No local chats discovered."];
  }
  return chats.map((chat) => {
    const mode = chat.resumable ? "resumable" : "read-only";
    const proj = chat.projectName ? ` (${chat.projectName})` : "";
    const ts = new Date(chat.updatedAt).toISOString();
    return `[${chat.source}] ${chat.id}  ${mode}${proj}  msgs=${String(chat.messageCount)}  ${ts}  ${chat.title}`;
  });
}

function formatChatDetailLines(detail: DiscoveredChatDetail): readonly string[] {
  const { summary, messages, truncated } = detail;
  const lines: string[] = [
    `[${summary.source}] ${summary.title}`,
    `id: ${summary.id}  device: ${summary.deviceName} (${summary.nodeId})  resumable: ${String(summary.resumable)}`,
    ...(summary.cwd ? [`cwd: ${summary.cwd}`] : []),
    `messages: ${String(messages.length)}${truncated ? " (truncated to most recent)" : ""}`,
    "",
  ];
  for (const msg of messages) {
    const prefix = msg.role === "user" ? "USER" : "ASSISTANT";
    lines.push(`${prefix}: ${msg.text}`);
  }
  return lines;
}

export const chatsCommand = defineCommand({
  name: "chats",
  summary: "Discover, read, and resume real local Antigravity, Claude Code, and Codex chats",
  usage:
    "pnpm cli chats <ls [--source all|antigravity|claude|codex] [--limit 30] | read <source> <id> [--max-messages 120] | resume <source> <id> [--cwd <path>] [--permission-mode <mode>] | handoff <source> <id> [--prompt <text>]> [--json]",
  flags: {
    source: { kind: "string", short: "s", description: "Filter chat source (all|antigravity|claude|codex)" },
    limit: { kind: "string", short: "n", description: "Maximum number of chats to return (1-100, default 30)" },
    "max-messages": { kind: "string", description: "Maximum number of messages to return in read (1-120)" },
    cwd: { kind: "string", description: "Override working directory when resuming a chat" },
    "permission-mode": { kind: "string", description: "Permission mode for resumed Claude session" },
    prompt: { kind: "string", description: "Optional follow-up instruction when handing off a chat to Vibe Coordinator" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0] ?? "ls";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const parsedLimit = parseIntegerFlag(flags.limit, "limit", 30, 1, 100);
        if (!parsedLimit.ok) {
          return { ok: false, message: parsedLimit.message, exitCode: 2 };
        }
        const source = flags.source?.trim().toLowerCase() ?? "all";
        if (source !== "all" && source !== "antigravity" && source !== "claude" && source !== "codex") {
          return {
            ok: false,
            message: `Invalid --source "${source}". Expected all, antigravity, claude, or codex.`,
            exitCode: 2,
          };
        }
        const query = new URLSearchParams({
          limit: String(parsedLimit.value),
          source,
        });
        const response = await daemonRequest<DiscoveredChatsResponse>("GET", `/api/chats/discovered?${query.toString()}`, {
          baseUrl,
        });
        return {
          ok: true,
          data: response,
          lines: formatChatSummaryLines(response.chats),
        };
      }

      if (subcommand === "read") {
        const source = positionals[1]?.trim().toLowerCase() ?? "";
        const id = positionals[2]?.trim() ?? "";
        if (source.length === 0 || id.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli chats read <antigravity|claude|codex> <id> [--max-messages 120] [--json]",
            exitCode: 2,
          };
        }
        const parsedMax = parseIntegerFlag(flags["max-messages"], "max-messages", 120, 1, 120);
        if (!parsedMax.ok) {
          return { ok: false, message: parsedMax.message, exitCode: 2 };
        }
        const query = new URLSearchParams({ maxMessages: String(parsedMax.value) });
        const response = await daemonRequest<DiscoveredChatDetailResponse>(
          "GET",
          `/api/chats/discovered/${encodeURIComponent(source)}/${encodeURIComponent(id)}?${query.toString()}`,
          { baseUrl },
        );
        return {
          ok: true,
          data: response,
          lines: formatChatDetailLines(response.chat),
        };
      }

      if (subcommand === "resume") {
        const source = positionals[1]?.trim().toLowerCase() ?? "";
        const id = positionals[2]?.trim() ?? "";
        if (source.length === 0 || id.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli chats resume <claude|codex> <id> [--cwd <path>] [--permission-mode <mode>] [--json]",
            exitCode: 2,
          };
        }
        const response = await daemonRequest<ResumeChatResponse>(
          "POST",
          `/api/chats/discovered/${encodeURIComponent(source)}/${encodeURIComponent(id)}/resume`,
          {
            baseUrl,
            body: {
              ...(flags.cwd ? { cwd: flags.cwd } : {}),
              ...(flags["permission-mode"] ? { permissionMode: flags["permission-mode"] } : {}),
            },
          },
        );
        return {
          ok: true,
          data: response,
          lines: [
            `Resumed ${response.resumedFrom.source} chat ${response.resumedFrom.id} as session ${response.session.id} in project ${response.project.id} (${response.project.rootPath})`,
          ],
        };
      }

      if (subcommand === "handoff") {
        const source = positionals[1]?.trim().toLowerCase() ?? "";
        const id = positionals[2]?.trim() ?? "";
        if (source.length === 0 || id.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli chats handoff <antigravity|claude|codex> <id> [--prompt <text>] [--json]",
            exitCode: 2,
          };
        }
        const response = await handoffDiscoveredChatToCoordinator(source, id, flags.prompt, { baseUrl });
        return {
          ok: true,
          data: response,
          lines: [
            `Handed off [${response.summary.source}] "${response.summary.title}" (${response.summary.id}) to Vibe Coordinator (${response.session.id}, harness=${response.session.harness})`,
          ],
        };
      }

      return {
        ok: false,
        message: `Unknown chats subcommand "${subcommand}". Expected ls, read, resume, or handoff.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
