import type { RexBridgeStatus, RexListSessionsResult } from "@vibemux/daemon";
import { daemonErrorResult, daemonRequest, resolveDaemonUrl } from "../client.ts";
import { defineCommand } from "../runner.ts";

interface RexStatusApiResponse extends RexBridgeStatus {
  readonly ok: true;
}

interface RexListApiResponse extends RexListSessionsResult {
  readonly ok: true;
}

function formatRexStatusLines(res: RexStatusApiResponse): readonly string[] {
  const parts = [`Rex backend: available=${String(res.available)}`, `running=${String(res.running)}`];
  if (res.version) parts.push(`version=${res.version}`);
  if (res.apiRevision !== undefined) parts.push(`apiRevision=${String(res.apiRevision)}`);
  if (res.sessionCount !== undefined) parts.push(`sessions=${String(res.sessionCount)}`);
  if (res.tailscaleState) parts.push(`tailscale=${res.tailscaleState}`);
  const lines = [parts.join("  ")];
  if (res.binaryPath) lines.push(`binary: ${res.binaryPath}`);
  if (res.endpoint) lines.push(`endpoint: ${res.endpoint}`);
  if (res.error) lines.push(`error: ${res.error}`);
  return lines;
}

function formatRexListLines(res: RexListApiResponse): readonly string[] {
  if (!res.available) {
    return ["Rex CLI is not installed (standalone mode active)."];
  }
  if (!res.running) {
    return ["Rex Server is not running."];
  }
  if (res.sessions.length === 0) {
    return ["No Rex sessions."];
  }
  return res.sessions.map((session) => {
    const status = session.status ? ` [${session.status}]` : "";
    const cwd = session.cwd ? `  ${session.cwd}` : "";
    return `${session.id}  ${session.label}${status}  blocks=${String(session.blockCount)}${cwd}`;
  });
}

export const rexCommand = defineCommand({
  name: "rex",
  summary: "Inspect optional Rex backend status and list Rex sessions",
  usage: "pnpm cli rex <status | ls> [--url <url>] [--token <tok>] [--json]",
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
        const res = await daemonRequest<RexStatusApiResponse>("GET", "/api/rex/status", scope);
        return {
          ok: true,
          data: res,
          lines: formatRexStatusLines(res),
        };
      }

      if (subcommand === "ls" || subcommand === "list") {
        const res = await daemonRequest<RexListApiResponse>("GET", "/api/rex/sessions", scope);
        return {
          ok: true,
          data: res,
          lines: formatRexListLines(res),
        };
      }

      return {
        ok: false,
        message: `Unknown rex subcommand "${subcommand}". Expected status or ls.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
