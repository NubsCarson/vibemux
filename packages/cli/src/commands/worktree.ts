import path from "node:path";
import { parseVerifyTarget } from "@vibemux/core";
import type { ControlPlaneSnapshot, DiskSnapshot, WorktreeRecord } from "@vibemux/daemon";
import { daemonErrorResult, daemonRequest, resolveDaemonUrl } from "../client.ts";
import { defineCommand } from "../runner.ts";

function formatWorktrees(worktrees: readonly WorktreeRecord[], disk?: DiskSnapshot): readonly string[] {
  const lines: string[] = [];
  if (disk) {
    lines.push(
      `disk: free=${String(disk.freeDiskMb)}MB  floor=${String(disk.minFreeDiskMb)}MB  used=${String(disk.totalUsedMb)}MB  reclaimed=${String(disk.reclaimedMb)}MB`,
    );
  }
  if (worktrees.length === 0) {
    lines.push("No worktrees tracked.");
    return lines;
  }
  for (const wt of worktrees) {
    const flags = [
      wt.dirty ? "dirty" : "clean",
      wt.testsPassed ? "verified" : "unverified",
      wt.mergedToDevelop ? "merged" : "unmerged",
      wt.backedUp ? "backed-up" : "no-backup",
      wt.pruned ? "pruned" : wt.status,
    ].join(",");
    lines.push(`  ${wt.id}  branch=${wt.branch}  size=${String(wt.sizeMb)}MB  [${flags}]  ${wt.path}`);
  }
  return lines;
}

export const worktreeCommand = defineCommand({
  name: "worktree",
  summary: "Scan, verify, merge, back up, and zero-data-loss prune git worktrees",
  usage: "pnpm cli worktree <scan [--root <path>] | ls | create --project <id> --branch <branch> [--base <branch>] | verify <id> [--target quick|check|ios|android|browser] | merge <id> | backup <id> [--push <remote>] | prune <id>> [--json]",
  flags: {
    root: { kind: "string", description: "Additional repository root to scan for worktrees" },
    project: { kind: "string", short: "p", description: "Project ID for creating a managed worktree" },
    branch: { kind: "string", short: "b", description: "Branch name for creating a managed worktree" },
    base: { kind: "string", description: "Base branch when creating a new worktree branch" },
    target: { kind: "string", short: "t", description: "Verification preset (quick|check|ios|android|browser)" },
    push: { kind: "string", description: "Optional git remote name to push backup ref to" },
    url: { kind: "string", description: "Explicit daemon base URL" },
  },
  run: async ({ flags, positionals }, ctx) => {
    const subcommand = positionals[0] ?? "ls";
    try {
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      if (subcommand === "ls") {
        const snapshot = await daemonRequest<ControlPlaneSnapshot>("GET", "/api/snapshot", { baseUrl });
        return {
          ok: true,
          data: { worktrees: snapshot.worktrees, disk: snapshot.disk },
          lines: formatWorktrees(snapshot.worktrees, snapshot.disk),
        };
      }
      if (subcommand === "scan") {
        const roots = flags.root ? [path.resolve(ctx.cwd, flags.root)] : [];
        const response = await daemonRequest<{ readonly worktrees: readonly WorktreeRecord[] }>(
          "POST",
          "/api/worktrees/scan",
          {
            baseUrl,
            body: { roots },
          },
        );
        return { ok: true, data: response, lines: formatWorktrees(response.worktrees) };
      }
      if (subcommand === "create") {
        const projectId = flags.project?.trim() ?? "";
        const branch = flags.branch?.trim() ?? "";
        if (projectId.length === 0 || branch.length === 0) {
          return {
            ok: false,
            message: "Usage: pnpm cli worktree create --project <id> --branch <branch> [--base <branch>]",
            exitCode: 2,
          };
        }
        const response = await daemonRequest<{ readonly worktree: WorktreeRecord }>("POST", "/api/worktrees", {
          baseUrl,
          body: { projectId, branch, baseBranch: flags.base },
        });
        return {
          ok: true,
          data: response,
          lines: [`Created worktree ${response.worktree.id} (${response.worktree.branch}) at ${response.worktree.path}`],
        };
      }
      const worktreeId = positionals[1]?.trim() ?? "";
      if (
        (subcommand === "verify" || subcommand === "merge" || subcommand === "backup" || subcommand === "prune") &&
        worktreeId.length === 0
      ) {
        return {
          ok: false,
          message: `Usage: pnpm cli worktree ${subcommand} <worktreeId>`,
          exitCode: 2,
        };
      }
      if (subcommand === "verify") {
        const rawTarget = flags.target?.trim();
        const presetTarget = rawTarget !== undefined && rawTarget.length > 0 ? parseVerifyTarget(rawTarget) : undefined;
        const targetPayload = presetTarget ?? rawTarget;
        const result = await daemonRequest<{
          readonly worktree: WorktreeRecord;
          readonly passed: boolean;
          readonly command: string;
          readonly output: string;
        }>("POST", `/api/worktrees/${encodeURIComponent(worktreeId)}/verify`, {
          baseUrl,
          body: targetPayload !== undefined && targetPayload.length > 0 ? { target: targetPayload } : {},
        });
        const lines = [
          `verify ${worktreeId}: ${result.passed ? "PASS" : "FAIL"} (${result.command})`,
          ...(result.output.trim().length > 0 ? [result.output.trim()] : []),
        ];
        return { ok: true, data: result, lines };
      }
      if (subcommand === "merge") {
        const result = await daemonRequest<{
          readonly worktree: WorktreeRecord;
          readonly targetBranch: string;
          readonly mergeCommit: string;
        }>("POST", `/api/worktrees/${encodeURIComponent(worktreeId)}/merge`, {
          baseUrl,
          body: {},
        });
        return {
          ok: true,
          data: result,
          lines: [
            `Merged worktree ${worktreeId} (${result.worktree.branch}) into ${result.targetBranch} (${result.mergeCommit.slice(0, 8)})`,
          ],
        };
      }
      if (subcommand === "backup") {
        const result = await daemonRequest<{
          readonly worktree: WorktreeRecord;
          readonly backupSha: string;
          readonly backupRef: string;
          readonly bundlePath: string;
        }>("POST", `/api/worktrees/${encodeURIComponent(worktreeId)}/backup`, {
          baseUrl,
          body: flags.push ? { pushRemote: flags.push } : {},
        });
        return {
          ok: true,
          data: result,
          lines: [
            `Backed up worktree ${worktreeId}: ref=${result.backupRef} sha=${result.backupSha.slice(0, 12)} bundle=${result.bundlePath}`,
          ],
        };
      }
      if (subcommand === "prune") {
        const result = await daemonRequest<{
          readonly worktree: WorktreeRecord;
          readonly reclaimedMb: number;
        }>("POST", `/api/worktrees/${encodeURIComponent(worktreeId)}/prune`, {
          baseUrl,
          body: {},
        });
        return {
          ok: true,
          data: result,
          lines: [`Pruned worktree ${worktreeId} (total reclaimed ${String(result.reclaimedMb)} MB).`],
        };
      }
      return {
        ok: false,
        message: `Unknown worktree subcommand "${subcommand}". Expected scan, ls, create, verify, merge, backup, or prune.`,
        exitCode: 2,
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
