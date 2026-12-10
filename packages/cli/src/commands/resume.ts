import type { Osc7577Record, ResumeTrustEvaluation, ResumeTrustPolicy } from "@vibemux/daemon";
import { daemonErrorResult, daemonRequest, resolveDaemonUrl } from "../client.ts";
import { defineCommand } from "../runner.ts";

interface SessionResumeStatusApiResponse {
  readonly ok: true;
  readonly sessionId: string;
  readonly record: Osc7577Record | null;
  readonly trustEvaluation: ResumeTrustEvaluation | null;
  readonly tokenActive: boolean;
}

interface ResumeRulesApiResponse {
  readonly ok: true;
  readonly policy: ResumeTrustPolicy;
}

function formatResumeStatusLines(res: SessionResumeStatusApiResponse): readonly string[] {
  const lines = [`Session ${res.sessionId}: tokenActive=${String(res.tokenActive)}`];
  if (!res.record) {
    lines.push("OSC 7577 record: none");
    return lines;
  }
  lines.push(`OSC 7577 command: ${res.record.safeDisplayCommand}`);
  lines.push(`pid=${String(res.record.pid)}  time=${String(res.record.time)}${res.record.cwd ? `  cwd=${res.record.cwd}` : ""}`);
  if (res.trustEvaluation) {
    lines.push(
      `trust: trusted=${String(res.trustEvaluation.trusted)}  reason=${res.trustEvaluation.reason}${res.trustEvaluation.ruleName ? `  rule=${res.trustEvaluation.ruleName}` : ""}`,
    );
  }
  return lines;
}

export const resumeCommand = defineCommand({
  name: "resume",
  summary: "Inspect OSC 7577 program resume status or trust rules",
  usage: "pnpm cli resume <status <sessionId> | rules> [--url <url>] [--token <tok>] [--json]",
  flags: {
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const subcommand = positionals[0]?.trim().toLowerCase() ?? "";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const scope = { baseUrl, token: flags.token };

      if (subcommand === "status") {
        const sessionId = positionals[1]?.trim() ?? "";
        if (sessionId.length === 0) {
          return {
            ok: false,
            message: "Missing session ID. Usage: vibemux resume status <sessionId>",
            exitCode: 2,
          };
        }
        const res = await daemonRequest<SessionResumeStatusApiResponse>(
          "GET",
          `/api/sessions/${encodeURIComponent(sessionId)}/resume`,
          scope,
        );
        return {
          ok: true,
          data: res,
          lines: formatResumeStatusLines(res),
        };
      }

      if (subcommand === "rules") {
        const res = await daemonRequest<ResumeRulesApiResponse>("GET", "/api/resume/trust-rules", scope);
        const ruleNames = Object.keys(res.policy.rules).sort();
        return {
          ok: true,
          data: res,
          lines: [
            `Resume trust rules: mode=${res.policy.trustMode}  allowElevatedOptIn=${String(res.policy.allowElevatedOptIn)}  rules=${ruleNames.join(", ") || "none"}`,
          ],
        };
      }

      return {
        ok: false,
        message: `Unknown resume subcommand "${subcommand}". Expected status <sessionId> or rules.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
