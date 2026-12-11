import type { HerdrBridgeStatus, HerdrListSessionsResult } from "@vibemux/daemon";
import { daemonErrorResult, daemonRequest, resolveDaemonUrl } from "../client.ts";
import { defineCommand } from "../runner.ts";

interface HerdrStatusApiResponse extends HerdrBridgeStatus {
  readonly ok: true;
}

interface HerdrListApiResponse extends HerdrListSessionsResult {
  readonly ok: true;
}

function formatHerdrStatusLines(res: HerdrStatusApiResponse): readonly string[] {
  const parts = [`Herdr-core (hc) backend: available=${String(res.available)}`, `running=${String(res.running)}`];
  if (res.version) parts.push(`version=${res.version}`);
  if (res.sessionCount !== undefined) parts.push(`sessions=${String(res.sessionCount)}`);
  if (res.coreName) parts.push(`core=${res.coreName}`);
  const lines = [parts.join("  ")];
  if (res.binaryPath) lines.push(`binary: ${res.binaryPath}`);
  if (res.error) lines.push(`error: ${res.error}`);
  return lines;
}

function formatHerdrListLines(res: HerdrListApiResponse): readonly string[] {
  if (!res.available) {
    return ["Herdr-core (hc) CLI is not installed (standalone mode active)."];
  }
  if (!res.running) {
    return ["Herdr-core (hc) server is not running."];
  }
  if (res.sessions.length === 0) {
    return ["No herdr-core sessions."];
  }
  const lines: string[] = [];
  for (const session of res.sessions) {
    const status = session.status ? ` [${session.status}]` : "";
    const cwd = session.cwd ? `  ${session.cwd}` : "";
    lines.push(
      `${session.id}  ${session.label}${status}  tabs=${String(session.tabCount)}  panes=${String(session.paneCount)}${cwd}`,
    );
    for (const pane of session.panes) {
      const paneStatus = pane.status ? ` [${pane.status}]` : "";
      const paneName = pane.name ? ` (${pane.name})` : "";
      const paneCmd = pane.command ? `  cmd=${pane.command}` : "";
      lines.push(`  - ${pane.id}${paneName}${paneStatus}${paneCmd}`);
    }
  }
  return lines;
}

export const herdrCommand = defineCommand({
  name: "herdr",
  summary: "Inspect optional herdr-core (hc) backend status and list spaces, tabs, and panes",
  usage: "pnpm cli herdr <status | ls> [--url <url>] [--token <tok>] [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0]?.trim().toLowerCase() ?? "status";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const scope = { baseUrl, token: flags.token };

      if (subcommand === "status") {
        const res = await daemonRequest<HerdrStatusApiResponse>("GET", "/api/herdr/status", scope);
        return {
          ok: true,
          data: res,
          lines: formatHerdrStatusLines(res),
        };
      }

      if (subcommand === "ls" || subcommand === "list") {
        const res = await daemonRequest<HerdrListApiResponse>("GET", "/api/herdr/sessions", scope);
        return {
          ok: true,
          data: res,
          lines: formatHerdrListLines(res),
        };
      }

      return {
        ok: false,
        message: `Unknown herdr subcommand "${subcommand}". Expected status or ls.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
