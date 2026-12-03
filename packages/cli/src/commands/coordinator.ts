import { parseCoordinatorBrain, type CoordinatorStatusResponse } from "@vibemux/daemon";
import {
  daemonErrorResult,
  fetchCoordinatorStatus,
  resolveDaemonUrl,
  sendCoordinatorPrompt,
  updateCoordinatorBrain,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

function formatCoordinatorStatusLines(res: CoordinatorStatusResponse): readonly string[] {
  const ctx = res.contextSummary;
  return [
    `Vibe Coordinator (${res.session.id})`,
    `brain: ${res.brain}  activeHarness: ${res.activeHarness}  available: ${res.availableHarnesses.join(", ")}`,
    `session: status=${res.session.status}  alive=${String(res.session.alive)}  root=${res.session.worktreePath}`,
    `context: projects=${String(ctx.projects)}  activeSessions=${String(ctx.activeSessions)}  onlineNodes=${String(ctx.onlineNodes)}  sshHosts=${String(ctx.sshHosts)}  discoveredChats=${String(ctx.discoveredChats)}  posture=${ctx.posture}`,
  ];
}

export const coordinatorCommand = defineCommand({
  name: "coordinator",
  summary: "Inspect, switch brains for, or prompt the repo-agnostic Vibe Coordinator master session",
  usage:
    "pnpm cli coordinator [status | brain <auto|claude|codex> | ask <prompt...> [--mode steer|queue|raw]] [--url <url>] [--token <tok>] [--json]",
  flags: {
    mode: { kind: "string", short: "m", description: "Delivery mode for ask (steer|queue|raw, default steer)" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0]?.trim().toLowerCase() ?? "status";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const scope = { baseUrl, token: flags.token };

      if (subcommand === "status") {
        const res = await fetchCoordinatorStatus(scope);
        return {
          ok: true,
          data: res,
          lines: formatCoordinatorStatusLines(res),
        };
      }

      if (subcommand === "brain") {
        const rawBrain = positionals[1]?.trim() ?? "";
        if (rawBrain.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli coordinator brain <auto|claude|codex> [--json]",
            exitCode: 2,
          };
        }
        const parsed = parseCoordinatorBrain(rawBrain);
        if (parsed === undefined) {
          return {
            ok: false,
            message: `Invalid coordinator brain "${rawBrain}". Expected auto, claude, or codex.`,
            exitCode: 2,
          };
        }
        const res = await updateCoordinatorBrain(parsed, scope);
        return {
          ok: true,
          data: res,
          lines: [
            `Vibe Coordinator brain set to ${res.brain} (activeHarness: ${res.activeHarness})`,
            ...formatCoordinatorStatusLines(res).slice(2),
          ],
        };
      }

      if (subcommand === "ask") {
        const prompt = positionals.slice(1).join(" ").trim();
        const rawMode = flags.mode?.trim().toLowerCase() ?? "steer";
        if (rawMode !== "steer" && rawMode !== "queue" && rawMode !== "raw") {
          return {
            ok: false,
            message: `Invalid --mode "${rawMode}". Expected steer, queue, or raw.`,
            exitCode: 2,
          };
        }
        if (prompt.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli coordinator ask <prompt...> [--mode steer|queue|raw] [--json]",
            exitCode: 2,
          };
        }
        const res = await sendCoordinatorPrompt({ text: prompt, mode: rawMode }, scope);
        const summaryLine = res.dispatchedTask
          ? `Dispatched bridge task ${res.dispatchedTask.id} (${res.dispatchedTask.status}) via Vibe Coordinator`
          : res.queuedPrompt
            ? `Queued prompt ${res.queuedPrompt.id} on Vibe Coordinator`
            : `Sent prompt to ${res.routedToSessionId ?? res.session.id} (${res.session.harness})`;
        return {
          ok: true,
          data: res,
          lines: [summaryLine],
        };
      }

      return {
        ok: false,
        message: `Unknown coordinator subcommand "${subcommand}". Expected status, brain, or ask.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
