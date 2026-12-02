import { parseSafetyPostureId, type SafetyPostureId } from "@vibemux/daemon";
import { daemonErrorResult, daemonRequest, resolveDaemonUrl } from "../client.ts";
import { defineCommand } from "../runner.ts";

interface PostureResponse {
  readonly ok: true;
  readonly posture: SafetyPostureId;
}

export const postureCommand = defineCommand({
  name: "posture",
  summary: "Inspect or set the human-only bridge safety posture (paranoid | supervised | autonomous)",
  usage: "pnpm cli posture [paranoid|supervised|autonomous] [--url <url>] [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const rawNext = positionals[0]?.trim();
      if (rawNext === undefined || rawNext.length === 0) {
        const res = await daemonRequest<PostureResponse>("GET", "/api/posture", {
          baseUrl,
          token: flags.token,
        });
        return {
          ok: true,
          data: res,
          lines: [`Safety posture: ${res.posture}`],
        };
      }
      const parsed = parseSafetyPostureId(rawNext);
      if (parsed === undefined) {
        return {
          ok: false,
          message: `Invalid safety posture "${rawNext}". Expected paranoid, supervised, or autonomous.`,
          exitCode: 2,
        };
      }
      const res = await daemonRequest<PostureResponse>("PUT", "/api/posture", {
        baseUrl,
        token: flags.token,
        body: { posture: parsed },
      });
      return {
        ok: true,
        data: res,
        lines: [`Safety posture set to: ${res.posture}`],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
