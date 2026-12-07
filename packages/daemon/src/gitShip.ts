import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { scrubSecrets } from "@vibemux/core";
import { stripSensitiveEnv } from "./pty.ts";
import type {
  GitPullRequestInfo,
  GitQuickAction,
  GitShipActionInput,
  GitShipActionKind,
  GitShipActionResult,
  GitShipFileStatus,
  GitShipProgressEvent,
  GitShipProgressPhase,
  GitShipStatus,
} from "./structuredTypes.ts";
import {
  assertSafeGitRef,
  assertSafeGitRemote,
  detectProjectDefaultBranch,
} from "./worktrees.ts";

export const MAX_PR_TEMPLATE_BYTES = 8_192;
const MAX_SECRET_SCAN_FILE_BYTES = 512 * 1024;
const MAX_BLOB_READ_BYTES = 2 * 1024 * 1024;

const PR_TEMPLATE_FILENAMES = [
  "pull_request_template.md",
  "PULL_REQUEST_TEMPLATE.md",
  "pull_request_template.txt",
  "PULL_REQUEST_TEMPLATE.txt",
] as const;

const PR_TEMPLATE_DIR_LOCATIONS = [
  ".github/PULL_REQUEST_TEMPLATE",
  ".github/pull_request_template",
  "PULL_REQUEST_TEMPLATE",
  "pull_request_template",
  "docs/PULL_REQUEST_TEMPLATE",
  "docs/pull_request_template",
] as const;

export interface CommandExecResult {
  readonly ok: boolean;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type GhCommandExecutor = (
  cwd: string,
  args: readonly string[],
) => CommandExecResult;

export interface GitShipOptions {
  readonly runGh?: GhCommandExecutor;
  readonly skipGh?: boolean;
  readonly now?: () => number;
}

export interface DetectedPrTemplate {
  readonly path: string;
  readonly content: string;
  readonly truncated: boolean;
}

export interface GeneratedShipMessage {
  readonly title: string;
  readonly body: string;
  readonly message: string;
}

export type GitQuickActionInput = Pick<
  GitShipStatus,
  | "isRepo"
  | "branch"
  | "isDefaultBranch"
  | "hasUpstream"
  | "hasPrimaryRemote"
  | "dirty"
  | "aheadCount"
  | "behindCount"
  | "aheadOfDefaultCount"
  | "pr"
>;

interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly objectId: string;
  readonly path: string;
}

function runGit(cwd: string, args: readonly string[]): CommandExecResult {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: stripSensitiveEnv(process.env),
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    ok: !result.error && result.status === 0,
    code: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || (result.error ? result.error.message : ""),
  };
}

function defaultRunGh(cwd: string, args: readonly string[]): CommandExecResult {
  const result = spawnSync("gh", [...args], {
    cwd,
    encoding: "utf8",
    env: stripSensitiveEnv(process.env),
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    ok: !result.error && result.status === 0,
    code: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || (result.error ? result.error.message : ""),
  };
}

function truncateUtf8Safe(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let total = 0;
  let endIndex = 0;
  for (const ch of text) {
    const bytes = Buffer.byteLength(ch, "utf8");
    if (total + bytes > maxBytes) break;
    total += bytes;
    endIndex += ch.length;
  }
  return text.slice(0, endIndex);
}

function parseLsTreeZ(stdout: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const record of stdout.split("\0")) {
    if (record.length === 0) continue;
    const tabIdx = record.indexOf("\t");
    if (tabIdx < 0) continue;
    const meta = record.slice(0, tabIdx).split(" ");
    const mode = meta[0] ?? "";
    const type = meta[1] ?? "";
    const objectId = meta[2] ?? "";
    const path = record.slice(tabIdx + 1);
    if (!objectId || !/^[0-9a-f]{40,64}$/.test(objectId) || path.length === 0) {
      continue;
    }
    entries.push({ mode, type, objectId, path });
  }
  return entries;
}

function isRegularBlob(entry: TreeEntry): boolean {
  return (
    entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755")
  );
}

function readGitBlobCapped(
  cwd: string,
  entry: TreeEntry,
): DetectedPrTemplate | null {
  const sizeRes = runGit(cwd, ["cat-file", "-s", entry.objectId]);
  if (!sizeRes.ok) return null;
  const size = Number.parseInt(sizeRes.stdout.trim(), 10);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BLOB_READ_BYTES) {
    return null;
  }
  const catRes = runGit(cwd, ["cat-file", "-p", entry.objectId]);
  if (!catRes.ok) return null;
  const raw = catRes.stdout;
  if (raw.trim().length === 0) return null;
  const truncated = Buffer.byteLength(raw, "utf8") > MAX_PR_TEMPLATE_BYTES;
  const content = truncated
    ? truncateUtf8Safe(raw, MAX_PR_TEMPLATE_BYTES).trimEnd()
    : raw.trim();
  if (content.length === 0) return null;
  return { path: entry.path, content, truncated };
}

function collectOrderedSingleCandidates(
  blobs: readonly TreeEntry[],
): TreeEntry[] {
  const locations = [".github/", "", "docs/"] as const;
  const ordered: TreeEntry[] = [];
  const seen = new Set<string>();

  for (const loc of locations) {
    const exactTargets = PR_TEMPLATE_FILENAMES.map((name) => `${loc}${name}`);
    for (const exact of exactTargets) {
      for (const blob of blobs) {
        if (blob.path === exact && !seen.has(blob.path)) {
          seen.add(blob.path);
          ordered.push(blob);
        }
      }
    }
    const lowerTargets = new Set(exactTargets.map((item) => item.toLowerCase()));
    for (const blob of blobs) {
      if (lowerTargets.has(blob.path.toLowerCase()) && !seen.has(blob.path)) {
        seen.add(blob.path);
        ordered.push(blob);
      }
    }
  }

  return ordered;
}

export function detectPrTemplate(
  cwd: string,
  options?: { readonly treeish?: string },
): DetectedPrTemplate | null {
  if (!existsSync(cwd)) return null;
  const rawTreeish = options?.treeish ?? "HEAD";
  const treeish = rawTreeish === "HEAD" ? "HEAD" : assertSafeGitRef(rawTreeish);

  const rootRes = runGit(cwd, ["ls-tree", "-z", "--full-tree", treeish]);
  if (!rootRes.ok) return null;

  const rootEntries = parseLsTreeZ(rootRes.stdout);
  const allBlobs: TreeEntry[] = rootEntries.filter(isRegularBlob);

  const interestingDirs = rootEntries.filter((entry) => {
    if (entry.type !== "tree") return false;
    const lower = entry.path.toLowerCase();
    return (
      lower === ".github" ||
      lower === "docs" ||
      lower === "pull_request_template"
    );
  });

  for (const dirEntry of interestingDirs) {
    const subRes = runGit(cwd, [
      "ls-tree",
      "-r",
      "-z",
      "--full-tree",
      treeish,
      "--",
      dirEntry.path,
    ]);
    if (!subRes.ok) continue;
    for (const entry of parseLsTreeZ(subRes.stdout)) {
      if (isRegularBlob(entry)) {
        allBlobs.push(entry);
      }
    }
  }

  for (const candidate of collectOrderedSingleCandidates(allBlobs)) {
    const template = readGitBlobCapped(cwd, candidate);
    if (template !== null) return template;
  }

  for (const dirLocation of PR_TEMPLATE_DIR_LOCATIONS) {
    const prefixLower = `${dirLocation.toLowerCase()}/`;
    const dirBlobs = allBlobs.filter((entry) => {
      const lowerPath = entry.path.toLowerCase();
      if (!lowerPath.startsWith(prefixLower)) return false;
      const rest = lowerPath.slice(prefixLower.length);
      return !rest.includes("/") && /\.(?:md|txt)$/i.test(rest);
    });
    if (dirBlobs.length === 0) continue;

    const validTemplates: DetectedPrTemplate[] = [];
    for (const blob of dirBlobs) {
      const loaded = readGitBlobCapped(cwd, blob);
      if (loaded !== null) {
        validTemplates.push(loaded);
        if (validTemplates.length > 1) {
          return null;
        }
      }
    }
    if (validTemplates.length === 1) {
      return validTemplates[0] ?? null;
    }
  }

  return null;
}

export function resolveQuickAction(status: GitQuickActionInput): GitQuickAction {
  if (!status.isRepo || !status.branch) return "none";

  const hasOpenPr = status.pr?.state === "open";
  const isAhead = status.aheadCount > 0;
  const isBehind = status.behindCount > 0;
  const isDiverged = isAhead && isBehind;
  const hasDefaultDelta = status.aheadOfDefaultCount > 0;

  if (status.dirty) {
    if (isBehind || (!status.hasUpstream && !status.hasPrimaryRemote)) {
      return "commit";
    }
    if (hasOpenPr || status.isDefaultBranch) {
      return "commit_push";
    }
    return "commit_push_pr";
  }

  if (!status.hasUpstream) {
    if (!status.hasPrimaryRemote) {
      return "none";
    }
    if (!isAhead) {
      if (hasDefaultDelta && !status.isDefaultBranch && !hasOpenPr) {
        return "create_pr";
      }
      return "none";
    }
    if (hasOpenPr || status.isDefaultBranch) {
      return "push";
    }
    return "create_pr";
  }

  if (isDiverged) return "none";
  if (isBehind) return "pull";

  if (isAhead) {
    if (hasOpenPr || status.isDefaultBranch) {
      return "push";
    }
    return "create_pr";
  }

  if (hasDefaultDelta && !status.isDefaultBranch && !hasOpenPr && status.hasPrimaryRemote) {
    return "create_pr";
  }

  return "none";
}

export function resolveQuickActionHint(
  status: GitQuickActionInput,
  action: GitQuickAction,
): string | undefined {
  if (action !== "none") return undefined;
  if (!status.isRepo) return "Not a git repository.";
  if (!status.branch) return "Checkout a branch before pushing or opening a PR.";
  if (status.aheadCount > 0 && status.behindCount > 0) {
    return "Branch has diverged from upstream. Rebase or merge first.";
  }
  if (!status.hasUpstream && !status.hasPrimaryRemote) {
    return "Add a git remote before pushing or opening a PR.";
  }
  return "Branch is up to date.";
}

function parsePorcelainV2Status(stdout: string): {
  readonly branch: string | null;
  readonly upstreamRef: string | null;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly files: readonly GitShipFileStatus[];
} {
  let branch: string | null = null;
  let upstreamRef: string | null = null;
  let aheadCount = 0;
  let behindCount = 0;
  const files: GitShipFileStatus[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    if (rawLine.length === 0) continue;
    if (rawLine.startsWith("# branch.head ")) {
      const value = rawLine.slice("# branch.head ".length).trim();
      branch = value === "(detached)" || value.length === 0 ? null : value;
      continue;
    }
    if (rawLine.startsWith("# branch.upstream ")) {
      const value = rawLine.slice("# branch.upstream ".length).trim();
      upstreamRef = value.length > 0 ? value : null;
      continue;
    }
    if (rawLine.startsWith("# branch.ab ")) {
      const match = /\+(\d+)\s+-(\d+)/.exec(rawLine);
      if (match) {
        aheadCount = Number.parseInt(match[1] ?? "0", 10) || 0;
        behindCount = Number.parseInt(match[2] ?? "0", 10) || 0;
      }
      continue;
    }
    if (rawLine.startsWith("? ")) {
      const path = rawLine.slice(2).trim();
      if (path.length > 0) {
        files.push({ path, status: "??", staged: false, unstaged: true, untracked: true });
      }
      continue;
    }
    if (rawLine.startsWith("1 ")) {
      const parts = rawLine.split(" ");
      const xy = parts[1] ?? "..";
      const path = parts.slice(8).join(" ").trim();
      if (path.length > 0) {
        files.push({
          path,
          status: xy,
          staged: xy[0] !== ".",
          unstaged: xy[1] !== ".",
          untracked: false,
        });
      }
      continue;
    }
    if (rawLine.startsWith("2 ")) {
      const parts = rawLine.split(" ");
      const xy = parts[1] ?? "..";
      const pathPart = parts.slice(9).join(" ");
      const path = (pathPart.split("\t")[0] ?? "").trim();
      if (path.length > 0) {
        files.push({
          path,
          status: xy,
          staged: xy[0] !== ".",
          unstaged: xy[1] !== ".",
          untracked: false,
        });
      }
      continue;
    }
    if (rawLine.startsWith("u ")) {
      const parts = rawLine.split(" ");
      const xy = parts[1] ?? "UU";
      const path = parts.slice(10).join(" ").trim();
      if (path.length > 0) {
        files.push({ path, status: xy, staged: true, unstaged: true, untracked: false });
      }
    }
  }

  return { branch, upstreamRef, aheadCount, behindCount, files };
}

function parseGhPrInfo(stdout: string): GitPullRequestInfo | null {
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const number = typeof record.number === "number" ? record.number : Number.NaN;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const rawState = typeof record.state === "string" ? record.state.trim().toLowerCase() : "";
    const state =
      rawState === "open" || rawState === "closed" || rawState === "merged"
        ? rawState
        : null;
    if (!Number.isSafeInteger(number) || url.length === 0 || state === null) {
      return null;
    }
    return {
      number,
      url,
      title,
      state,
      isDraft: record.isDraft === true,
    };
  } catch {
    return null;
  }
}

function detectAheadOfDefault(
  cwd: string,
  defaultBranch: string,
  primaryRemote: string | null,
): number {
  const safeDefault = assertSafeGitRef(defaultBranch);
  const refsToTry = [
    `refs/heads/${safeDefault}`,
    ...(primaryRemote ? [`refs/remotes/${primaryRemote}/${safeDefault}`] : []),
  ];
  for (const ref of refsToTry) {
    const verify = runGit(cwd, ["rev-parse", "--verify", ref]);
    if (!verify.ok) continue;
    const countRes = runGit(cwd, ["rev-list", "--left-right", "--count", `${ref}...HEAD`]);
    if (!countRes.ok) continue;
    const parts = countRes.stdout.trim().split(/\s+/);
    const right = Number.parseInt(parts[1] ?? "0", 10);
    if (Number.isSafeInteger(right) && right >= 0) {
      return right;
    }
  }
  return 0;
}

export function getGitShipStatus(
  cwd: string,
  defaultBranch?: string,
  options?: GitShipOptions,
): GitShipStatus {
  const fallbackDefault =
    defaultBranch && defaultBranch.trim().length > 0 ? defaultBranch.trim() : "main";
  if (!existsSync(cwd)) {
    return {
      isRepo: false,
      branch: null,
      defaultBranch: fallbackDefault,
      isDefaultBranch: false,
      hasUpstream: false,
      upstreamRef: null,
      hasPrimaryRemote: false,
      primaryRemote: null,
      dirty: false,
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 0,
      files: [],
      pr: null,
      prTemplatePath: null,
      prTemplate: null,
      quickAction: "none",
      quickActionHint: "Not a git repository.",
    };
  }

  const canonicalCwd = realpathSync(cwd);
  const top = runGit(canonicalCwd, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) {
    return {
      isRepo: false,
      branch: null,
      defaultBranch: fallbackDefault,
      isDefaultBranch: false,
      hasUpstream: false,
      upstreamRef: null,
      hasPrimaryRemote: false,
      primaryRemote: null,
      dirty: false,
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 0,
      files: [],
      pr: null,
      prTemplatePath: null,
      prTemplate: null,
      quickAction: "none",
      quickActionHint: "Not a git repository.",
    };
  }

  const resolvedDefault =
    defaultBranch && defaultBranch.trim().length > 0
      ? assertSafeGitRef(defaultBranch)
      : detectProjectDefaultBranch(canonicalCwd);

  const statusRes = runGit(canonicalCwd, ["status", "--porcelain=v2", "--branch"]);
  const parsed = statusRes.ok
    ? parsePorcelainV2Status(statusRes.stdout)
    : { branch: null, upstreamRef: null, aheadCount: 0, behindCount: 0, files: [] };

  const remotesRes = runGit(canonicalCwd, ["remote"]);
  const remotes = remotesRes.ok
    ? remotesRes.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    : [];
  const primaryRemote = remotes.includes("origin") ? "origin" : (remotes[0] ?? null);
  const hasPrimaryRemote = primaryRemote !== null;
  const hasUpstream = parsed.upstreamRef !== null;
  const isDefaultBranch = parsed.branch !== null && parsed.branch === resolvedDefault;
  const aheadOfDefaultCount =
    parsed.branch !== null && !isDefaultBranch
      ? detectAheadOfDefault(canonicalCwd, resolvedDefault, primaryRemote)
      : 0;
  const aheadCount =
    !hasUpstream && parsed.aheadCount === 0 && aheadOfDefaultCount > 0
      ? aheadOfDefaultCount
      : parsed.aheadCount;

  const detectedTemplate = detectPrTemplate(canonicalCwd);

  let pr: GitPullRequestInfo | null = null;
  if (!options?.skipGh && parsed.branch !== null && hasPrimaryRemote) {
    const ghExec = options?.runGh ?? defaultRunGh;
    const prRes = ghExec(canonicalCwd, [
      "pr",
      "view",
      "--json",
      "number,url,title,state,isDraft",
    ]);
    if (prRes.ok) {
      pr = parseGhPrInfo(prRes.stdout);
    }
  }

  const baseStatus: GitQuickActionInput = {
    isRepo: true,
    branch: parsed.branch,
    isDefaultBranch,
    hasUpstream,
    hasPrimaryRemote,
    dirty: parsed.files.length > 0,
    aheadCount,
    behindCount: parsed.behindCount,
    aheadOfDefaultCount,
    pr,
  };
  const quickAction = resolveQuickAction(baseStatus);
  const quickActionHint = resolveQuickActionHint(baseStatus, quickAction);

  return {
    ...baseStatus,
    defaultBranch: resolvedDefault,
    upstreamRef: parsed.upstreamRef,
    primaryRemote,
    files: parsed.files,
    prTemplatePath: detectedTemplate?.path ?? null,
    prTemplate: detectedTemplate?.content ?? null,
    quickAction,
    ...(quickActionHint !== undefined ? { quickActionHint } : {}),
  };
}

function humanizeBranchTitle(branch: string): string {
  const cleaned = branch
    .replace(/^(?:feat|feature|fix|chore|refactor|docs|test|hotfix)[/-]/i, "")
    .replace(/[-_/]+/g, " ")
    .trim();
  if (cleaned.length === 0) return "Update project files";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function fillPrTemplate(template: string, summaryLines: readonly string[], changeLines: readonly string[]): string {
  const summaryBlock = summaryLines.join("\n");
  const changesBlock = changeLines.join("\n");
  const headingPattern = /^(#{1,3}\s+(?:summary|description|overview|what(?:'s| is) changed)\s*)$/im;
  const match = headingPattern.exec(template);
  if (match && match.index !== undefined) {
    const insertPos = match.index + match[0].length;
    const before = template.slice(0, insertPos);
    const after = template.slice(insertPos);
    const extra = changesBlock.length > 0 ? `\n\n${summaryBlock}\n\n${changesBlock}` : `\n\n${summaryBlock}`;
    return `${before}${extra}${after}`.trim();
  }
  const sections = [summaryBlock];
  if (changesBlock.length > 0) sections.push(changesBlock);
  sections.push(template.trim());
  return sections.join("\n\n").trim();
}

export function generateShipMessage(
  cwd: string,
  kind: "commit" | "pr",
  options?: {
    readonly template?: string;
    readonly diffSummary?: string;
    readonly defaultBranch?: string;
  },
): GeneratedShipMessage {
  const canonicalCwd = existsSync(cwd) ? realpathSync(cwd) : cwd;
  const statusRes = runGit(canonicalCwd, ["status", "--porcelain=v2", "--branch"]);
  const parsed = statusRes.ok
    ? parsePorcelainV2Status(statusRes.stdout)
    : { branch: null, upstreamRef: null, aheadCount: 0, behindCount: 0, files: [] };

  const baseBranch =
    options?.defaultBranch && options.defaultBranch.trim().length > 0
      ? assertSafeGitRef(options.defaultBranch)
      : detectProjectDefaultBranch(canonicalCwd);

  const commitSubjectsRes =
    parsed.branch && parsed.branch !== baseBranch
      ? runGit(canonicalCwd, ["log", "--format=%s", "-n", "10", `${baseBranch}..HEAD`])
      : runGit(canonicalCwd, ["log", "--format=%s", "-n", "5"]);
  const recentCommits = commitSubjectsRes.ok
    ? commitSubjectsRes.stdout
        .split(/\r?\n/)
        .map((line) => scrubSecrets(line.trim()))
        .filter((line) => line.length > 0)
    : [];

  const fileBullets = parsed.files.slice(0, 15).map((file) => {
    const tag = file.untracked ? "add" : file.status.includes("D") ? "delete" : "update";
    return `- ${tag}: \`${scrubSecrets(file.path)}\``;
  });

  if (kind === "commit") {
    let title: string;
    if (parsed.files.length === 1) {
      const only = parsed.files[0];
      const verb = only?.untracked ? "add" : only?.status.includes("D") ? "remove" : "update";
      title = `chore: ${verb} ${scrubSecrets(only?.path ?? "file")}`;
    } else if (parsed.files.length > 1) {
      const allAdded = parsed.files.every((file) => file.untracked || file.status.includes("A"));
      title = allAdded
        ? `feat: add ${String(parsed.files.length)} files`
        : `chore: update ${String(parsed.files.length)} files`;
    } else if (options?.diffSummary && options.diffSummary.trim().length > 0) {
      title = `chore: ${scrubSecrets(options.diffSummary.trim().split(/\r?\n/)[0] ?? "update changes").slice(0, 68)}`;
    } else {
      title = "chore: update workspace";
    }

    const bodyParts: string[] = [];
    if (fileBullets.length > 0) {
      bodyParts.push(fileBullets.join("\n"));
    }
    if (options?.diffSummary && options.diffSummary.trim().length > 0) {
      bodyParts.push(scrubSecrets(options.diffSummary.trim()));
    }
    const body = bodyParts.join("\n\n").trim();
    return {
      title,
      body,
      message: body.length > 0 ? `${title}\n\n${body}` : title,
    };
  }

  const title =
    recentCommits.length === 1 && recentCommits[0]
      ? recentCommits[0]
      : parsed.branch
        ? humanizeBranchTitle(parsed.branch)
        : "Update changes";

  const summaryLines =
    recentCommits.length > 0
      ? recentCommits.slice(0, 8).map((subject) => `- ${subject}`)
      : fileBullets.length > 0
        ? fileBullets
        : ["- Update repository changes"];

  const diffStatRes =
    parsed.branch && parsed.branch !== baseBranch
      ? runGit(canonicalCwd, ["diff", "--stat", `${baseBranch}...HEAD`])
      : runGit(canonicalCwd, ["diff", "--stat", "HEAD"]);
  const diffStatText = options?.diffSummary?.trim() || (diffStatRes.ok ? diffStatRes.stdout.trim() : "");
  const changeLines =
    diffStatText.length > 0
      ? ["```", scrubSecrets(truncateUtf8Safe(diffStatText, 1_500)), "```"]
      : fileBullets;

  const template = options?.template ?? detectPrTemplate(canonicalCwd)?.content ?? "";
  const body =
    template.trim().length > 0
      ? fillPrTemplate(template, summaryLines, changeLines)
      : [
          "## Summary",
          ...summaryLines,
          ...(changeLines.length > 0 ? ["", "## Changes", ...changeLines] : []),
        ].join("\n");

  return {
    title,
    body,
    message: `${title}\n\n${body}`,
  };
}

export function scanWorktreeForSecrets(
  worktreePath: string,
  options?: { readonly scanCommitted?: boolean; readonly defaultBranch?: string },
): void {
  const canonicalPath = realpathSync(worktreePath);
  const diffHead = runGit(canonicalPath, ["diff", "HEAD"]);
  if (
    diffHead.ok &&
    diffHead.stdout.length > 0 &&
    scrubSecrets(diffHead.stdout) !== diffHead.stdout
  ) {
    throw new Error("Secret detected in worktree diff; redact credentials before shipping");
  }

  const diffCached = runGit(canonicalPath, ["diff", "--cached"]);
  if (
    diffCached.ok &&
    diffCached.stdout.length > 0 &&
    scrubSecrets(diffCached.stdout) !== diffCached.stdout
  ) {
    throw new Error("Secret detected in staged diff; redact credentials before shipping");
  }

  if (options?.scanCommitted) {
    const baseBranch = options.defaultBranch
      ? assertSafeGitRef(options.defaultBranch)
      : detectProjectDefaultBranch(canonicalPath);
    const verifyBase = runGit(canonicalPath, ["rev-parse", "--verify", `refs/heads/${baseBranch}`]);
    if (verifyBase.ok) {
      const committedDiff = runGit(canonicalPath, ["diff", `${baseBranch}..HEAD`]);
      if (
        committedDiff.ok &&
        committedDiff.stdout.length > 0 &&
        scrubSecrets(committedDiff.stdout) !== committedDiff.stdout
      ) {
        throw new Error(
          "Secret detected in committed branch history; redact credentials before pushing",
        );
      }
    }
  }

  const untrackedRes = runGit(canonicalPath, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);
  if (!untrackedRes.ok) return;
  for (const relFile of untrackedRes.stdout.split(/\r?\n/)) {
    const trimmed = relFile.trim();
    if (trimmed.length === 0) continue;
    const fullPath = join(canonicalPath, trimmed);
    let stat;
    try {
      stat = lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) continue;
    if (stat.size > MAX_SECRET_SCAN_FILE_BYTES) {
      throw new Error(
        `Untracked file "${trimmed}" exceeds ${String(MAX_SECRET_SCAN_FILE_BYTES)} byte secret-scan cap; inspect before shipping`,
      );
    }
    const content = readFileSync(fullPath, "utf8");
    if (scrubSecrets(content) !== content) {
      throw new Error(
        `Secret detected in untracked file ${trimmed}; redact credentials before shipping`,
      );
    }
  }
}

function actionIncludesCommit(action: GitShipActionKind): boolean {
  return action === "commit" || action === "commit_push" || action === "commit_push_pr";
}

function actionIncludesPush(action: GitShipActionKind): boolean {
  return (
    action === "push" ||
    action === "commit_push" ||
    action === "create_pr" ||
    action === "commit_push_pr"
  );
}

function actionIncludesPr(action: GitShipActionKind): boolean {
  return action === "create_pr" || action === "commit_push_pr";
}

function parseCreatedPrFromOutput(
  stdout: string,
  title: string,
  isDraft: boolean,
): GitPullRequestInfo | undefined {
  const urlMatch = /https?:\/\/\S+\/pull\/(\d+)/i.exec(stdout);
  if (!urlMatch) return undefined;
  const num = Number.parseInt(urlMatch[1] ?? "0", 10);
  if (!Number.isSafeInteger(num) || num <= 0) return undefined;
  return {
    number: num,
    url: urlMatch[0],
    title,
    state: "open",
    isDraft,
  };
}

export function runGitShipAction(
  input: GitShipActionInput,
  onProgress?: (event: GitShipProgressEvent) => void,
  options?: GitShipOptions,
): Promise<GitShipActionResult> {
  const now = options?.now ?? (() => Date.now());
  const phases: GitShipProgressEvent[] = [];

  const emit = (
    phase: GitShipProgressPhase,
    status: "started" | "completed" | "failed",
    message: string,
  ): void => {
    const event: GitShipProgressEvent = { phase, status, message, ts: now() };
    phases.push(event);
    onProgress?.(event);
  };

  try {
    if (!existsSync(input.cwd)) {
      return Promise.reject(new Error(`Repository path does not exist: ${input.cwd}`));
    }
    const canonicalCwd = realpathSync(input.cwd);
    const top = runGit(canonicalCwd, ["rev-parse", "--show-toplevel"]);
    if (!top.ok) {
      return Promise.reject(new Error(`Not a git repository: ${canonicalCwd}`));
    }

    const expectedBranch = assertSafeGitRef(input.expectedBranch);
    const branchRes = runGit(canonicalCwd, ["symbolic-ref", "--short", "HEAD"]);
    const currentBranch = branchRes.ok ? branchRes.stdout.trim() : null;
    if (currentBranch !== expectedBranch) {
      return Promise.reject(
        new Error(
          `Branch mismatch: expected "${expectedBranch}", found "${currentBranch ?? "detached"}"`,
        ),
      );
    }

    if (input.action === "pull") {
      emit("pull", "started", `Pulling latest commits on ${currentBranch}`);
      const pullRes = runGit(canonicalCwd, ["pull", "--ff-only"]);
      if (!pullRes.ok) {
        const errMsg = pullRes.stderr.trim() || pullRes.stdout.trim() || "git pull failed";
        emit("pull", "failed", errMsg);
        return Promise.reject(new Error(`git pull failed: ${errMsg}`));
      }
      emit("pull", "completed", `Pulled ${currentBranch}`);
      return Promise.resolve({
        ok: true,
        action: input.action,
        branch: currentBranch,
        pulled: true,
        phases,
      });
    }

    const defaultBranch = input.defaultBranch
      ? assertSafeGitRef(input.defaultBranch)
      : detectProjectDefaultBranch(canonicalCwd);

    scanWorktreeForSecrets(canonicalCwd, {
      scanCommitted: actionIncludesPush(input.action),
      defaultBranch,
    });

    let activeBranch = currentBranch;
    let createdBranch: string | undefined;

    if (input.createFeatureBranch && input.createFeatureBranch.trim().length > 0) {
      const nextBranch = assertSafeGitRef(input.createFeatureBranch);
      emit("branch", "started", `Creating branch ${nextBranch}`);
      const checkoutRes = runGit(canonicalCwd, ["checkout", "-b", nextBranch]);
      if (!checkoutRes.ok) {
        const errMsg = checkoutRes.stderr.trim() || checkoutRes.stdout.trim() || "git checkout -b failed";
        emit("branch", "failed", errMsg);
        return Promise.reject(new Error(`git checkout -b ${nextBranch} failed: ${errMsg}`));
      }
      activeBranch = nextBranch;
      createdBranch = nextBranch;
      emit("branch", "completed", `Switched to branch ${nextBranch}`);
    }

    let commitSha: string | undefined;
    if (actionIncludesCommit(input.action)) {
      emit("commit", "started", `Committing changes on ${activeBranch}`);
      if (input.stageAll !== false) {
        const addRes = runGit(canonicalCwd, ["add", "-A"]);
        if (!addRes.ok) {
          const errMsg = addRes.stderr.trim() || "git add failed";
          emit("commit", "failed", errMsg);
          return Promise.reject(new Error(`git add failed: ${errMsg}`));
        }
      }
      const stagedCheck = runGit(canonicalCwd, ["diff", "--cached", "--quiet"]);
      if (stagedCheck.ok) {
        emit("commit", "failed", "No staged changes to commit");
        return Promise.reject(new Error("No changes to commit"));
      }
      const commitMessage =
        input.commitMessage && input.commitMessage.trim().length > 0
          ? input.commitMessage.trim()
          : generateShipMessage(canonicalCwd, "commit", { defaultBranch }).message;
      const commitRes = runGit(canonicalCwd, ["commit", "-m", commitMessage]);
      if (!commitRes.ok) {
        const errMsg = commitRes.stderr.trim() || commitRes.stdout.trim() || "git commit failed";
        emit("commit", "failed", errMsg);
        return Promise.reject(new Error(`git commit failed: ${errMsg}`));
      }
      const headRes = runGit(canonicalCwd, ["rev-parse", "HEAD"]);
      commitSha = headRes.ok ? headRes.stdout.trim() : undefined;
      emit("commit", "completed", commitSha ? `Committed ${commitSha.slice(0, 8)}` : "Committed changes");
    }

    let pushed = false;
    if (actionIncludesPush(input.action)) {
      const remotesRes = runGit(canonicalCwd, ["remote"]);
      const remotes = remotesRes.ok
        ? remotesRes.stdout
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : [];
      const fallbackRemote = remotes.includes("origin") ? "origin" : (remotes[0] ?? "origin");
      const safeRemote = assertSafeGitRemote(input.remote ?? fallbackRemote);
      emit("push", "started", `Pushing ${activeBranch} to ${safeRemote}`);
      const pushRes = runGit(canonicalCwd, [
        "-c",
        "protocol.ext.allow=never",
        "push",
        "-u",
        safeRemote,
        activeBranch,
      ]);
      if (!pushRes.ok) {
        const errMsg = pushRes.stderr.trim() || pushRes.stdout.trim() || "git push failed";
        emit("push", "failed", errMsg);
        return Promise.reject(new Error(`git push failed: ${errMsg}`));
      }
      pushed = true;
      emit("push", "completed", `Pushed ${activeBranch} to ${safeRemote}`);
    }

    let pr: GitPullRequestInfo | undefined;
    if (actionIncludesPr(input.action)) {
      emit("pr", "started", `Creating pull request for ${activeBranch}`);
      const baseBranch = input.prBaseBranch
        ? assertSafeGitRef(input.prBaseBranch)
        : defaultBranch;
      const generated = generateShipMessage(canonicalCwd, "pr", { defaultBranch: baseBranch });
      const prTitle =
        input.prTitle && input.prTitle.trim().length > 0
          ? input.prTitle.trim()
          : generated.title;
      const prBody =
        input.prBody && input.prBody.trim().length > 0
          ? input.prBody.trim()
          : generated.body;
      const ghArgs = [
        "pr",
        "create",
        "--base",
        baseBranch,
        "--head",
        activeBranch,
        "--title",
        prTitle,
        "--body",
        prBody,
        ...(input.prDraft === true ? ["--draft"] : []),
      ];
      const ghExec = options?.runGh ?? defaultRunGh;
      const createRes = ghExec(canonicalCwd, ghArgs);
      if (!createRes.ok) {
        const errMsg = createRes.stderr.trim() || createRes.stdout.trim() || "gh pr create failed";
        emit("pr", "failed", errMsg);
        return Promise.reject(new Error(`gh pr create failed: ${errMsg}`));
      }
      const parsedFromOut = parseCreatedPrFromOutput(
        createRes.stdout,
        prTitle,
        input.prDraft === true,
      );
      if (parsedFromOut) {
        pr = parsedFromOut;
      } else {
        const viewRes = ghExec(canonicalCwd, [
          "pr",
          "view",
          "--json",
          "number,url,title,state,isDraft",
        ]);
        const viewed = viewRes.ok ? parseGhPrInfo(viewRes.stdout) : null;
        if (viewed) pr = viewed;
      }
      emit("pr", "completed", pr ? `Created PR #${String(pr.number)}` : "Created pull request");
    }

    return Promise.resolve({
      ok: true,
      action: input.action,
      branch: activeBranch,
      ...(createdBranch !== undefined ? { createdBranch } : {}),
      ...(commitSha !== undefined ? { commitSha } : {}),
      ...(pushed ? { pushed: true } : {}),
      ...(pr !== undefined ? { pr } : {}),
      phases,
    });
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export type DiffFileStatusCode = "modified" | "added" | "deleted" | "renamed" | "copied" | "untracked" | "unmerged";
export type DiffFileAction = "stage" | "unstage" | "revert";

export interface DiffReviewFile {
  readonly path: string;
  readonly status: DiffFileStatusCode;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly binary: boolean;
  readonly truncated: boolean;
  readonly diff: string;
  readonly hunks: readonly string[];
}

export interface ProjectDiffFilesResult {
  readonly isRepo: boolean;
  readonly branch: string;
  readonly files: readonly DiffReviewFile[];
}

export interface DiffFileActionResult {
  readonly ok: true;
  readonly path: string;
  readonly action: DiffFileAction;
  readonly files: readonly DiffReviewFile[];
}

const MAX_FILE_DIFF_BYTES = 64 * 1024;
const MAX_UNTRACKED_PREVIEW_BYTES = 64 * 1024;

export function assertContainedRepoRelPath(
  repoRoot: string,
  rawPath: string,
): { readonly relPath: string; readonly absPath: string } {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    throw new Error("File path must not be empty");
  }
  if (trimmed.includes("\0") || trimmed.includes("\r") || trimmed.includes("\n")) {
    throw new Error("File path contains forbidden control characters");
  }
  if (isAbsolute(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:/.test(trimmed)) {
    throw new Error(`Absolute path is not allowed: ${JSON.stringify(rawPath)}`);
  }
  const normalizedSlash = trimmed.replaceAll("\\", "/");
  const segments = normalizedSlash.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`Path traversal or non-normalized segment rejected: ${JSON.stringify(rawPath)}`);
  }
  if (segments[0] === ".git") {
    throw new Error("Refusing to operate on internal .git path");
  }

  const canonicalRoot = existsSync(repoRoot) ? realpathSync(repoRoot) : resolve(repoRoot);
  const candidateAbs = resolve(canonicalRoot, normalizedSlash);
  const relFromRoot = relative(canonicalRoot, candidateAbs);
  if (relFromRoot.length === 0 || relFromRoot.startsWith("..") || isAbsolute(relFromRoot)) {
    throw new Error(`Path escapes repository root: ${JSON.stringify(rawPath)}`);
  }

  if (existsSync(candidateAbs)) {
    const lst = lstatSync(candidateAbs);
    if (!lst.isSymbolicLink()) {
      const realTarget = realpathSync(candidateAbs);
      const realRel = relative(canonicalRoot, realTarget);
      if (realRel.startsWith("..") || isAbsolute(realRel)) {
        throw new Error(`Symlink escapes repository root: ${JSON.stringify(rawPath)}`);
      }
    }
  }

  return { relPath: normalizedSlash, absPath: candidateAbs };
}

function mapPorcelainStatus(indexCode: string, worktreeCode: string): DiffFileStatusCode {
  if (indexCode === "?" && worktreeCode === "?") return "untracked";
  if (indexCode === "U" || worktreeCode === "U" || (indexCode === "A" && worktreeCode === "A") || (indexCode === "D" && worktreeCode === "D")) {
    return "unmerged";
  }
  if (indexCode === "R" || worktreeCode === "R") return "renamed";
  if (indexCode === "C" || worktreeCode === "C") return "copied";
  if (indexCode === "A") return "added";
  if (indexCode === "D" || worktreeCode === "D") return "deleted";
  return "modified";
}

function parseNumstatMap(stdout: string): Map<string, { additions: number; deletions: number; binary: boolean }> {
  const map = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  for (const line of stdout.split(/\r?\n/)) {
    if (line.length === 0) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const addRaw = parts[0] ?? "";
    const delRaw = parts[1] ?? "";
    const filePath = parts.slice(2).join("\t");
    const binary = addRaw === "-" || delRaw === "-";
    const additions = binary ? 0 : Math.max(0, Number.parseInt(addRaw, 10) || 0);
    const deletions = binary ? 0 : Math.max(0, Number.parseInt(delRaw, 10) || 0);
    const prev = map.get(filePath);
    if (prev) {
      map.set(filePath, {
        additions: prev.additions + additions,
        deletions: prev.deletions + deletions,
        binary: prev.binary || binary,
      });
    } else {
      map.set(filePath, { additions, deletions, binary });
    }
  }
  return map;
}

function extractHunks(diffText: string): readonly string[] {
  if (diffText.length === 0) return [];
  const lines = diffText.split("\n");
  const hunks: string[] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    if (line.startsWith("@@ ")) {
      if (current !== null) {
        hunks.push(current.join("\n"));
      }
      current = [line];
    } else if (current !== null) {
      current.push(line);
    }
  }
  if (current !== null) {
    hunks.push(current.join("\n"));
  }
  return hunks;
}

function buildUntrackedDiff(repoRoot: string, relPath: string): {
  readonly additions: number;
  readonly binary: boolean;
  readonly truncated: boolean;
  readonly diff: string;
} {
  const fullPath = join(repoRoot, relPath);
  if (!existsSync(fullPath)) {
    return { additions: 0, binary: false, truncated: false, diff: "" };
  }
  try {
    const st = statSync(fullPath);
    if (!st.isFile()) {
      return { additions: 0, binary: false, truncated: false, diff: "" };
    }
    if (st.size > MAX_UNTRACKED_PREVIEW_BYTES) {
      return {
        additions: 0,
        binary: false,
        truncated: true,
        diff: `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1 @@\n+[file exceeds preview cap: ${String(st.size)} bytes]`,
      };
    }
    const buf = readFileSync(fullPath);
    if (buf.includes(0)) {
      return {
        additions: 0,
        binary: true,
        truncated: false,
        diff: `Binary file ${relPath} (${String(buf.length)} bytes)`,
      };
    }
    const text = scrubSecrets(buf.toString("utf8"));
    const lines = text.split("\n");
    const additions = lines.length;
    const body = lines.map((l) => `+${l}`).join("\n");
    const rawDiff = `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${String(additions)} @@\n${body}`;
    const truncated = Buffer.byteLength(rawDiff, "utf8") > MAX_FILE_DIFF_BYTES;
    const diff = truncated ? truncateUtf8Safe(rawDiff, MAX_FILE_DIFF_BYTES) : rawDiff;
    return { additions, binary: false, truncated, diff };
  } catch {
    return { additions: 0, binary: false, truncated: false, diff: "" };
  }
}

export function getProjectDiffFiles(cwd: string): ProjectDiffFilesResult {
  if (!existsSync(cwd)) {
    return { isRepo: false, branch: "", files: [] };
  }
  const topRes = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!topRes.ok) {
    return { isRepo: false, branch: "", files: [] };
  }
  const repoRoot = topRes.stdout.trim();
  const branchRes = runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = branchRes.ok ? branchRes.stdout.trim() : "";

  const statusRes = runGit(repoRoot, ["status", "--porcelain=v1", "-z", "-uall"]);
  if (!statusRes.ok) {
    return { isRepo: true, branch, files: [] };
  }

  const unstagedNumstat = parseNumstatMap(runGit(repoRoot, ["diff", "--numstat"]).stdout);
  const stagedNumstat = parseNumstatMap(runGit(repoRoot, ["diff", "--cached", "--numstat"]).stdout);

  const tokens = statusRes.stdout.split("\0");
  const files: DiffReviewFile[] = [];
  let idx = 0;
  while (idx < tokens.length) {
    const entry = tokens[idx] ?? "";
    idx += 1;
    if (entry.length < 4) continue;
    const indexCode = entry[0] ?? " ";
    const worktreeCode = entry[1] ?? " ";
    const filePath = entry.slice(3);
    if (indexCode === "R" || indexCode === "C" || worktreeCode === "R" || worktreeCode === "C") {
      idx += 1;
    }
    if (filePath.length === 0) continue;

    const status = mapPorcelainStatus(indexCode, worktreeCode);
    const staged = indexCode !== " " && indexCode !== "?";
    const unstaged = worktreeCode !== " " || status === "untracked";

    let additions: number;
    let deletions = 0;
    let binary: boolean;
    let truncated = false;
    let diff: string;

    if (status === "untracked") {
      const untracked = buildUntrackedDiff(repoRoot, filePath);
      additions = untracked.additions;
      binary = untracked.binary;
      truncated = untracked.truncated;
      diff = untracked.diff;
    } else {
      const sStat = stagedNumstat.get(filePath);
      const uStat = unstagedNumstat.get(filePath);
      additions = (sStat?.additions ?? 0) + (uStat?.additions ?? 0);
      deletions = (sStat?.deletions ?? 0) + (uStat?.deletions ?? 0);
      binary = Boolean(sStat?.binary || uStat?.binary);

      if (binary) {
        diff = `Binary file ${filePath} changed`;
      } else {
        const diffParts: string[] = [];
        if (staged) {
          const stagedDiff = runGit(repoRoot, ["diff", "--cached", "--no-color", "--", filePath]);
          if (stagedDiff.ok && stagedDiff.stdout.length > 0) {
            diffParts.push(stagedDiff.stdout);
          }
        }
        if (unstaged) {
          const wtDiff = runGit(repoRoot, ["diff", "--no-color", "--", filePath]);
          if (wtDiff.ok && wtDiff.stdout.length > 0) {
            diffParts.push(wtDiff.stdout);
          }
        }
        const combined = scrubSecrets(diffParts.join("\n").trimEnd());
        if (Buffer.byteLength(combined, "utf8") > MAX_FILE_DIFF_BYTES) {
          truncated = true;
          diff = truncateUtf8Safe(combined, MAX_FILE_DIFF_BYTES);
        } else {
          diff = combined;
        }
      }
    }

    files.push({
      path: filePath,
      status,
      staged,
      unstaged,
      additions,
      deletions,
      binary,
      truncated,
      diff,
      hunks: binary ? [] : extractHunks(diff),
    });
  }

  return { isRepo: true, branch, files };
}

export function runProjectDiffFileAction(
  cwd: string,
  input: { readonly path: string; readonly action: DiffFileAction },
): DiffFileActionResult {
  if (!existsSync(cwd)) {
    throw new Error("Project directory does not exist");
  }
  const topRes = runGit(cwd, ["rev-parse", "--show-toplevel"]);
  if (!topRes.ok) {
    throw new Error("Directory is not a git repository");
  }
  const repoRoot = topRes.stdout.trim();
  const { relPath, absPath } = assertContainedRepoRelPath(repoRoot, input.path);

  if (input.action === "stage") {
    const res = runGit(repoRoot, ["add", "--", relPath]);
    if (!res.ok) {
      throw new Error(res.stderr.trim() || `git add failed for ${relPath}`);
    }
  } else if (input.action === "unstage") {
    const headCheck = runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
    const res = headCheck.ok
      ? runGit(repoRoot, ["reset", "HEAD", "--", relPath])
      : runGit(repoRoot, ["rm", "--cached", "--", relPath]);
    if (!res.ok) {
      throw new Error(res.stderr.trim() || `git unstage failed for ${relPath}`);
    }
  } else if (input.action === "revert") {
    const trackedRes = runGit(repoRoot, ["ls-files", "--error-unmatch", "--", relPath]);
    if (trackedRes.ok) {
      const headCheck = runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
      const res = headCheck.ok
        ? runGit(repoRoot, ["checkout", "HEAD", "--", relPath])
        : runGit(repoRoot, ["checkout", "--", relPath]);
      if (!res.ok) {
        const rmCached = runGit(repoRoot, ["rm", "--cached", "--", relPath]);
        if (!rmCached.ok) {
          throw new Error(res.stderr.trim() || `git revert failed for ${relPath}`);
        }
      }
    } else if (existsSync(absPath)) {
      rmSync(absPath, { recursive: false, force: true });
    }
  } else {
    throw new Error(`Unsupported diff file action: ${String(input.action)}`);
  }

  const updated = getProjectDiffFiles(repoRoot);
  return {
    ok: true,
    path: relPath,
    action: input.action,
    files: updated.files,
  };
}
