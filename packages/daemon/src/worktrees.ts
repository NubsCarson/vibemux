// spec/core/worktree.md, "Creating a worktree enforces active worktree cap and minimum free disk space"; spec/core/worktree.md, "Dirty or stale worktrees must record a verified backup SHA before pruning"; spec/core/worktree.md, "Pruning reclaims disk space only when zero uncommitted or unpushed data can be lost"
import { randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statfsSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { parseVerifyTarget, scrubSecrets, sha256Hex, type VerifyTarget } from "@vibemux/core";
import { Duration, Effect, Fiber } from "effect";
import { stripSensitiveEnv } from "./pty.ts";
import type { GitDiffScope } from "./structuredTypes.ts";
import type { DiffFileStat } from "./types.vibe";

export type { VerifyTarget };

const GIT_REF_FORBIDDEN_RE = /[ ~^:?*[\\]/;
const MAX_VERIFY_OUTPUT_BYTES = 16384;
const MAX_VERIFY_OUTPUT_LINES = 200;
const MAX_SECRET_SCAN_FILE_BYTES = 512 * 1024;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function truncateUtf8Safe(text: string, maxBytes: number): string {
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

function sliceTailUtf8Safe(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  const chars = Array.from(text);
  let total = 0;
  let start = chars.length;
  while (start > 0) {
    const ch = chars[start - 1] ?? "";
    const bytes = Buffer.byteLength(ch, "utf8");
    if (total + bytes > maxBytes) break;
    total += bytes;
    start -= 1;
  }
  return chars.slice(start).join("");
}

export function assertSafeGitRef(ref: string): string {
  const trimmed = ref.trim();
  if (trimmed.length === 0 || trimmed.length > 200) {
    throw new Error(`Invalid git ref: ${JSON.stringify(ref)}`);
  }
  if (
    trimmed.startsWith("-") ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/") ||
    trimmed.endsWith(".") ||
    trimmed.endsWith(".lock") ||
    trimmed.includes("..") ||
    trimmed.includes("@{") ||
    trimmed.includes("//") ||
    trimmed === "@" ||
    hasControlChar(trimmed) ||
    GIT_REF_FORBIDDEN_RE.test(trimmed)
  ) {
    throw new Error(`Unsafe git ref rejected: ${trimmed}`);
  }
  return trimmed;
}

export function assertSafeGitRemote(remote: string): string {
  const trimmed = remote.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    throw new Error(`Invalid git remote: ${JSON.stringify(remote)}`);
  }
  const lower = trimmed.toLowerCase();
  if (
    trimmed.startsWith("-") ||
    trimmed.startsWith("/") ||
    trimmed.includes("..") ||
    trimmed.includes("@{") ||
    lower.startsWith("ext::") ||
    lower.startsWith("fd::") ||
    lower.startsWith("file:") ||
    lower.includes("--upload-pack") ||
    lower.includes("--receive-pack") ||
    hasControlChar(trimmed) ||
    /\s/.test(trimmed)
  ) {
    throw new Error(`Unsafe git remote rejected: ${trimmed}`);
  }
  return trimmed;
}

function resolveCanonicalOrAncestor(targetPath: string): string {
  const absolute = resolve(targetPath);
  if (existsSync(absolute)) {
    return realpathSync(absolute);
  }
  const missingSegments: string[] = [];
  let cursor = absolute;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(cursor.slice(parent.length).replace(/^[/\\]+/, ""));
    cursor = parent;
  }
  const base = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return resolve(base, ...missingSegments);
}

function isRelativeContained(rel: string): boolean {
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export function assertRealpathContained(targetPath: string, allowedRoots: readonly string[]): string {
  const canonicalTarget = resolveCanonicalOrAncestor(targetPath);
  for (const root of allowedRoots) {
    if (root.trim().length === 0) continue;
    const canonicalRoot = resolveCanonicalOrAncestor(root);
    const rel = relative(canonicalRoot, canonicalTarget);
    if (isRelativeContained(rel)) {
      return canonicalTarget;
    }
  }
  throw new Error(`Path ${canonicalTarget} escapes allowed roots`);
}

export function getRealFreeDiskMb(targetPath: string): number {
  const probePath = existsSync(targetPath) ? targetPath : dirname(resolve(targetPath));
  const stats = statfsSync(existsSync(probePath) ? probePath : "/");
  const bytes = Number(stats.bavail) * Number(stats.bsize);
  return Math.max(0, Math.floor(bytes / (1024 * 1024)));
}

function buildGitEnv(extraEnv?: Record<string, string>): Record<string, string> {
  const base = stripSensitiveEnv(process.env);
  if (!extraEnv) return base;
  const merged = { ...base };
  for (const [key, value] of Object.entries(extraEnv)) {
    if (key === "VIBEMUX_TOKEN" || key.startsWith("VIBEMUX_ADMIN_")) continue;
    merged[key] = value;
  }
  return merged;
}

function runGit(cwd: string, args: readonly string[], extraEnv?: Record<string, string>): {
  readonly ok: boolean;
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const result = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: buildGitEnv(extraEnv),
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    code: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
  };
}

function measureDirectoryMb(dirPath: string): number {
  let totalBytes = 0;
  let visited = 0;
  const maxEntries = 20000;
  const stack: string[] = [dirPath];
  while (stack.length > 0 && visited < maxEntries) {
    const current = stack.pop();
    if (!current) continue;
    let entries: string[];
    try {
      entries = readdirSync(current);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (visited >= maxEntries) break;
      visited++;
      const fullPath = join(current, entry);
      try {
        const stat = lstatSync(fullPath);
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          if (entry !== ".git") stack.push(fullPath);
        } else if (stat.isFile()) {
          totalBytes += stat.size;
        }
      } catch {
        continue;
      }
    }
  }
  return Math.max(1, Math.ceil(totalBytes / (1024 * 1024)));
}

function classifyWorktreeSource(wtPath: string, repoRoot: string): { readonly external: boolean; readonly source: string } {
  const normalized = wtPath.replaceAll("\\", "/");
  if (normalized.includes("/.claude/worktrees")) return { external: true, source: "claude" };
  if (normalized.includes("/.codex/worktrees")) return { external: true, source: "codex" };
  if (normalized.includes("/.agy/worktrees")) return { external: true, source: "agy" };
  const managedRoot = `${repoRoot.replaceAll("\\", "/")}/.worktrees/`;
  if (normalized.startsWith(managedRoot)) return { external: false, source: "vibemux" };
  return { external: true, source: "external" };
}

function resolveDefaultBranch(repoRoot: string, preferred?: string): string {
  const candidates = [preferred, "develop", "main", "master"].filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  for (const branch of candidates) {
    const check = runGit(repoRoot, ["rev-parse", "--verify", `refs/heads/${branch}`]);
    if (check.ok) return branch;
  }
  const head = runGit(repoRoot, ["symbolic-ref", "--short", "HEAD"]);
  return head.ok && head.stdout.trim().length > 0 ? head.stdout.trim() : "main";
}

function trySafeGitRef(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === "HEAD") return undefined;
  try {
    return assertSafeGitRef(trimmed);
  } catch {
    return undefined;
  }
}

export function detectProjectDefaultBranch(rootPath: string): string {
  if (!existsSync(rootPath)) return "main";
  const top = runGit(rootPath, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return "main";
  const canonicalRepo = realpathSync(top.stdout.trim());
  const sym = runGit(canonicalRepo, ["symbolic-ref", "--short", "HEAD"]);
  if (sym.ok) {
    const safe = trySafeGitRef(sym.stdout);
    if (safe !== undefined) return safe;
  }
  const abbrev = runGit(canonicalRepo, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (abbrev.ok) {
    const safe = trySafeGitRef(abbrev.stdout);
    if (safe !== undefined) return safe;
  }
  for (const candidate of ["main", "master", "develop"]) {
    if (runGit(canonicalRepo, ["rev-parse", "--verify", `refs/heads/${candidate}`]).ok) {
      return candidate;
    }
  }
  return "main";
}

export function pruneGitWorktreeMetadata(repoRoot: string): void {
  if (!existsSync(repoRoot)) return;
  const top = runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return;
  runGit(realpathSync(top.stdout.trim()), ["worktree", "prune"]);
}

export interface ScannedWorktree {
  readonly id: string;
  readonly projectId: string;
  readonly repoRoot: string;
  readonly path: string;
  readonly branch: string;
  readonly sizeMb: number;
  readonly dirty: boolean;
  readonly unpushedCommits: number;
  readonly mergedToDevelop: boolean;
  readonly external: boolean;
  readonly source: string;
}

export interface LiveWorktreeStatus {
  readonly exists: boolean;
  readonly dirty: boolean;
  readonly unpushedCommits: number;
  readonly mergedToDevelop: boolean;
  readonly headSha: string;
  readonly statusHash: string;
}

interface PorcelainEntry {
  readonly path: string;
  readonly branch: string;
}

function parsePorcelainWorktrees(stdout: string): PorcelainEntry[] {
  const entries: PorcelainEntry[] = [];
  const blocks = stdout.trim().split(/\r?\n\r?\n/);
  for (const block of blocks) {
    if (block.trim().length === 0) continue;
    let wtPath = "";
    let branch = "detached";
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("worktree ")) {
        wtPath = line.slice("worktree ".length).trim();
      } else if (line.startsWith("branch refs/heads/")) {
        branch = line.slice("branch refs/heads/".length).trim();
      } else if (line.startsWith("HEAD ") && branch === "detached") {
        branch = `detached-${line.slice("HEAD ".length).trim().slice(0, 8)}`;
      }
    }
    if (wtPath.length > 0) {
      entries.push({ path: wtPath, branch });
    }
  }
  return entries;
}

function knownWorktreeContainers(canonicalRepo: string): readonly string[] {
  return [
    join(canonicalRepo, ".claude", "worktrees"),
    join(canonicalRepo, ".codex", "worktrees"),
    join(canonicalRepo, ".agy", "worktrees"),
    join(canonicalRepo, ".worktrees"),
  ];
}

function collectRogueWorktreeDirs(repoRoot: string): string[] {
  const rogueDirs: string[] = [];
  for (const container of knownWorktreeContainers(repoRoot)) {
    if (!existsSync(container)) continue;
    try {
      for (const name of readdirSync(container)) {
        const candidate = join(container, name);
        try {
          if (lstatSync(candidate).isDirectory() && existsSync(join(candidate, ".git"))) {
            rogueDirs.push(candidate);
          }
        } catch {
          continue;
        }
      }
    } catch {
      continue;
    }
  }
  return rogueDirs;
}

export function inspectWorktreeGitStatus(
  worktreePath: string,
  repoRoot: string,
  preferredBranch?: string,
): LiveWorktreeStatus {
  if (!existsSync(worktreePath)) {
    return {
      exists: false,
      dirty: false,
      unpushedCommits: 0,
      mergedToDevelop: false,
      headSha: "",
      statusHash: "",
    };
  }
  const canonicalPath = realpathSync(worktreePath);
  const canonicalRepo = existsSync(repoRoot) ? realpathSync(repoRoot) : canonicalPath;
  const defaultBranch = resolveDefaultBranch(canonicalRepo, preferredBranch);
  const statusRes = runGit(canonicalPath, ["status", "--porcelain"]);
  const dirty = statusRes.ok && statusRes.stdout.trim().length > 0;
  const mergedRes = runGit(canonicalPath, ["merge-base", "--is-ancestor", "HEAD", defaultBranch]);
  const mergedToDevelop = mergedRes.ok;
  const countRes = runGit(canonicalPath, ["rev-list", "--count", `${defaultBranch}..HEAD`]);
  const ahead = countRes.ok ? Number.parseInt(countRes.stdout.trim(), 10) : 0;
  const unpushedCommits = Number.isSafeInteger(ahead) && ahead > 0 ? ahead : 0;
  const headRes = runGit(canonicalPath, ["rev-parse", "--verify", "HEAD"]);
  const headSha = headRes.ok ? headRes.stdout.trim() : "";
  const diffRes = dirty ? runGit(canonicalPath, ["diff", "HEAD"]) : { stdout: "" };
  const untrackedRes = dirty ? runGit(canonicalPath, ["ls-files", "--others", "--exclude-standard"]) : { stdout: "" };
  let untrackedDigest = "";
  if (dirty && untrackedRes.stdout.trim().length > 0) {
    const pieces: string[] = [];
    for (const rel of untrackedRes.stdout.split(/\r?\n/)) {
      const trimmed = rel.trim();
      if (!trimmed) continue;
      try {
        const full = join(canonicalPath, trimmed);
        const stat = lstatSync(full);
        pieces.push(`${trimmed}:${String(stat.size)}:${String(stat.mtimeMs)}`);
      } catch {
        pieces.push(trimmed);
      }
    }
    untrackedDigest = pieces.join("\n");
  }
  const statusHash = sha256Hex(`${headSha}\n${statusRes.stdout}\n${diffRes.stdout}\n${untrackedDigest}`);
  return {
    exists: true,
    dirty,
    unpushedCommits,
    mergedToDevelop,
    headSha,
    statusHash,
  };
}

export function scanRepoWorktrees(
  projectId: string,
  repoRoot: string,
  preferredBranch?: string,
): ScannedWorktree[] {
  if (!existsSync(repoRoot)) return [];
  const top = runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return [];
  const canonicalRepo = realpathSync(top.stdout.trim());
  const defaultBranch = resolveDefaultBranch(canonicalRepo, preferredBranch);
  const porcelain = runGit(canonicalRepo, ["worktree", "list", "--porcelain"]);
  const rawEntries = porcelain.ok ? parsePorcelainWorktrees(porcelain.stdout) : [];
  const seen = new Set<string>([canonicalRepo]);
  const results: ScannedWorktree[] = [];

  const allCandidates: PorcelainEntry[] = [...rawEntries];
  for (const roguePath of collectRogueWorktreeDirs(canonicalRepo)) {
    const branchRes = runGit(roguePath, ["rev-parse", "--abbrev-ref", "HEAD"]);
    allCandidates.push({
      path: roguePath,
      branch: branchRes.ok && branchRes.stdout.trim().length > 0 ? branchRes.stdout.trim() : "detached",
    });
  }

  let sawMissingEntry = false;
  for (const entry of allCandidates) {
    if (!existsSync(entry.path)) {
      sawMissingEntry = true;
      continue;
    }
    const canonicalPath = realpathSync(entry.path);
    if (seen.has(canonicalPath)) continue;
    seen.add(canonicalPath);

    const status = inspectWorktreeGitStatus(canonicalPath, canonicalRepo, defaultBranch);
    const { external, source } = classifyWorktreeSource(canonicalPath, canonicalRepo);
    const id = `wt-${sha256Hex(canonicalPath).slice(0, 12)}`;

    results.push({
      id,
      projectId,
      repoRoot: canonicalRepo,
      path: canonicalPath,
      branch: entry.branch,
      sizeMb: measureDirectoryMb(canonicalPath),
      dirty: status.dirty,
      unpushedCommits: status.unpushedCommits,
      mergedToDevelop: status.mergedToDevelop,
      external,
      source,
    });
  }
  if (sawMissingEntry) {
    runGit(canonicalRepo, ["worktree", "prune"]);
  }
  return results;
}

export function createGitWorktree(options: {
  readonly repoRoot: string;
  readonly branch: string;
  readonly baseBranch?: string;
  readonly minFreeDiskMb: number;
  readonly destDir?: string;
}): { readonly path: string; readonly branch: string; readonly sizeMb: number } {
  const safeBranch = assertSafeGitRef(options.branch);
  const canonicalRepo = realpathSync(options.repoRoot);
  const freeMb = getRealFreeDiskMb(canonicalRepo);
  if (freeMb < options.minFreeDiskMb) {
    throw new Error(`Insufficient disk space (${String(freeMb)} MB free, floor ${String(options.minFreeDiskMb)} MB)`);
  }
  const baseRoot = join(canonicalRepo, ".worktrees");
  mkdirSync(baseRoot, { recursive: true });
  const slug = safeBranch.replaceAll("/", "-");
  const rawDest = options.destDir ? resolve(options.destDir) : join(baseRoot, slug);
  const safeDest = assertRealpathContained(rawDest, [baseRoot, canonicalRepo]);

  const branchExists = runGit(canonicalRepo, ["rev-parse", "--verify", `refs/heads/${safeBranch}`]).ok;
  const base = options.baseBranch ? assertSafeGitRef(options.baseBranch) : resolveDefaultBranch(canonicalRepo);
  const addArgs = branchExists
    ? ["worktree", "add", safeDest, safeBranch]
    : ["worktree", "add", "-b", safeBranch, safeDest, base];
  const res = runGit(canonicalRepo, addArgs);
  if (!res.ok) {
    throw new Error(`git worktree add failed: ${res.stderr.trim() || res.stdout.trim()}`);
  }
  const canonicalDest = realpathSync(safeDest);
  return {
    path: canonicalDest,
    branch: safeBranch,
    sizeMb: measureDirectoryMb(canonicalDest),
  };
}

function boundOutput(raw: string): string {
  const scrubbed = scrubSecrets(raw);
  const lines = scrubbed.split(/\r?\n/);
  const slicedLines =
    lines.length <= MAX_VERIFY_OUTPUT_LINES
      ? scrubbed
      : [...lines.slice(0, 60), "...[truncated]...", ...lines.slice(-140)].join("\n");
  return sliceTailUtf8Safe(slicedLines, MAX_VERIFY_OUTPUT_BYTES);
}

export class InvalidVerifyTargetError extends Error {
  constructor(target: string) {
    super(`Unsupported verify target ${JSON.stringify(target)}; expected one of: quick, check, ios, android, browser`);
    this.name = "InvalidVerifyTargetError";
  }
}

interface VerifyCommandSpec {
  readonly bin: string;
  readonly args: readonly string[];
  readonly display: string;
}

function resolveVerifyCommandSpec(worktreePath: string, target?: string): VerifyCommandSpec {
  const rawTarget = target === undefined || target.trim().length === 0 ? "quick" : target.trim();
  const parsed = parseVerifyTarget(rawTarget);
  if (parsed === undefined) {
    throw new InvalidVerifyTargetError(rawTarget);
  }
  const pkgPath = join(worktreePath, "package.json");
  let scripts: Record<string, unknown> = {};
  if (existsSync(pkgPath)) {
    try {
      const parsedPkg: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (typeof parsedPkg === "object" && parsedPkg !== null && "scripts" in parsedPkg) {
        const rawScripts = (parsedPkg as { readonly scripts?: unknown }).scripts;
        if (typeof rawScripts === "object" && rawScripts !== null) {
          scripts = rawScripts as Record<string, unknown>;
        }
      }
    } catch {
      scripts = {};
    }
  }
  if (parsed === "quick") {
    if (typeof scripts.quick === "string") return { bin: "pnpm", args: ["quick"], display: "pnpm quick" };
    if (typeof scripts.test === "string") return { bin: "pnpm", args: ["test"], display: "pnpm test" };
    return { bin: "git", args: ["status", "--short"], display: "git status --short" };
  }
  if (parsed === "check") {
    if (typeof scripts.check === "string") return { bin: "pnpm", args: ["check"], display: "pnpm check" };
    if (typeof scripts.test === "string") return { bin: "pnpm", args: ["test"], display: "pnpm test" };
    return { bin: "git", args: ["status", "--short"], display: "git status --short" };
  }
  if (parsed === "browser") {
    if (typeof scripts["test:browser"] === "string") {
      return { bin: "pnpm", args: ["test:browser"], display: "pnpm test:browser" };
    }
    return { bin: "git", args: ["status", "--short"], display: "git status --short" };
  }
  if (parsed === "ios") {
    if (existsSync(join(worktreePath, "Package.swift"))) {
      return { bin: "swift", args: ["test"], display: "swift test" };
    }
    return { bin: "git", args: ["status", "--short"], display: "git status --short" };
  }
  if (existsSync(join(worktreePath, "gradlew"))) {
    return { bin: join(worktreePath, "gradlew"), args: ["test"], display: "./gradlew test" };
  }
  return { bin: "git", args: ["status", "--short"], display: "git status --short" };
}

function killProcessGroup(pid: number | undefined, child: ChildProcess): void {
  if (pid !== undefined && pid > 0) {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        return;
      }
    }
  } else {
    try {
      child.kill("SIGKILL");
    } catch {
      return;
    }
  }
}

export async function runWorktreeVerification(
  worktreePath: string,
  target?: string,
  timeoutMs = 120000,
): Promise<{ readonly passed: boolean; readonly exitCode: number; readonly command: string; readonly output: string }> {
  const spec = resolveVerifyCommandSpec(worktreePath, target);
  const child = spawn(spec.bin, [...spec.args], {
    cwd: worktreePath,
    env: stripSensitiveEnv(process.env),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let rawOutput = "";
  const stdoutDec = new StringDecoder("utf8");
  const stderrDec = new StringDecoder("utf8");
  const append = (text: string): void => {
    rawOutput += text;
    if (rawOutput.length > MAX_VERIFY_OUTPUT_BYTES * 4) {
      rawOutput = rawOutput.slice(-(MAX_VERIFY_OUTPUT_BYTES * 2));
    }
  };
  child.stdout?.on("data", (buf: Buffer) => append(stdoutDec.write(buf)));
  child.stderr?.on("data", (buf: Buffer) => append(stderrDec.write(buf)));

  let timedOut = false;
  const closePromise = new Promise<number>((resolveCode) => {
    let settled = false;
    const done = (code: number): void => {
      if (settled) return;
      settled = true;
      append(stdoutDec.end());
      append(stderrDec.end());
      resolveCode(code);
    };
    child.once("error", () => done(1));
    child.once("close", (code) => done(timedOut ? 124 : (code ?? 1)));
  });

  const timerFiber = Effect.runFork(
    Effect.sleep(Duration.millis(Math.max(1000, timeoutMs))).pipe(
      Effect.andThen(
        Effect.sync(() => {
          timedOut = true;
          killProcessGroup(child.pid, child);
        }),
      ),
    ),
  );

  const exitCode = await closePromise;
  await Effect.runPromise(Fiber.interrupt(timerFiber));
  return {
    passed: exitCode === 0 && !timedOut,
    exitCode,
    command: spec.display,
    output: boundOutput(rawOutput),
  };
}

export function mergeWorktreeToDevelop(
  repoRoot: string,
  branch: string,
  preferredTarget?: string,
): { readonly targetBranch: string; readonly mergeCommit: string } {
  const safeBranch = assertSafeGitRef(branch);
  const canonicalRepo = realpathSync(repoRoot);
  const targetBranch = assertSafeGitRef(resolveDefaultBranch(canonicalRepo, preferredTarget));
  const checkout = runGit(canonicalRepo, ["checkout", targetBranch]);
  if (!checkout.ok) {
    throw new Error(`git checkout ${targetBranch} failed: ${checkout.stderr.trim()}`);
  }
  const merge = runGit(canonicalRepo, [
    "-c",
    "user.name=vibemux",
    "-c",
    "user.email=vibemux@local",
    "merge",
    "--no-edit",
    safeBranch,
  ]);
  if (!merge.ok) {
    runGit(canonicalRepo, ["merge", "--abort"]);
    throw new Error(`git merge ${safeBranch} into ${targetBranch} failed: ${merge.stderr.trim() || merge.stdout.trim()}`);
  }
  const rev = runGit(canonicalRepo, ["rev-parse", "HEAD"]);
  return {
    targetBranch,
    mergeCommit: rev.ok ? rev.stdout.trim() : "",
  };
}

function scanWorktreeForSecrets(worktreePath: string, repoRoot?: string, scanCommitted = false, defaultBranch?: string): void {
  const diffHead = runGit(worktreePath, ["diff", "HEAD"]);
  if (diffHead.ok && diffHead.stdout.length > 0 && scrubSecrets(diffHead.stdout) !== diffHead.stdout) {
    throw new Error("Secret detected in worktree diff; redact credentials before WIP backup");
  }
  const diffCached = runGit(worktreePath, ["diff", "--cached"]);
  if (diffCached.ok && diffCached.stdout.length > 0 && scrubSecrets(diffCached.stdout) !== diffCached.stdout) {
    throw new Error("Secret detected in staged worktree diff; redact credentials before WIP backup");
  }
  if (scanCommitted && repoRoot) {
    const baseBranch = resolveDefaultBranch(repoRoot, defaultBranch);
    const committedDiff = runGit(worktreePath, ["diff", `${baseBranch}..HEAD`]);
    if (committedDiff.ok && committedDiff.stdout.length > 0 && scrubSecrets(committedDiff.stdout) !== committedDiff.stdout) {
      throw new Error("Secret detected in committed worktree history; redact credentials before remote push");
    }
  }
  const untrackedRes = runGit(worktreePath, ["ls-files", "--others", "--exclude-standard"]);
  if (!untrackedRes.ok) return;
  for (const relFile of untrackedRes.stdout.split(/\r?\n/)) {
    const trimmed = relFile.trim();
    if (trimmed.length === 0) continue;
    const fullPath = join(worktreePath, trimmed);
    const stat = lstatSync(fullPath);
    if (!stat.isFile()) continue;
    if (stat.size > MAX_SECRET_SCAN_FILE_BYTES) {
      throw new Error(
        `Untracked file "${trimmed}" exceeds ${String(MAX_SECRET_SCAN_FILE_BYTES)} byte secret-scan cap; remove or inspect before WIP backup`,
      );
    }
    const content = readFileSync(fullPath, "utf8");
    if (scrubSecrets(content) !== content) {
      throw new Error(`Secret detected in untracked file ${trimmed}; redact credentials before WIP backup`);
    }
  }
}

function captureWorkingTreeCommit(
  canonicalPath: string,
  tempDir: string,
  message: string,
): string {
  const headShaRes = runGit(canonicalPath, ["rev-parse", "--verify", "HEAD"]);
  const headSha = headShaRes.ok ? headShaRes.stdout.trim() : "";
  const statusRes = runGit(canonicalPath, ["status", "--porcelain"]);
  const isDirty = statusRes.ok && statusRes.stdout.trim().length > 0;
  let treeSha: string;

  if (!isDirty && headSha.length > 0) {
    const treeRes = runGit(canonicalPath, ["rev-parse", "HEAD^{tree}"]);
    if (!treeRes.ok) {
      throw new Error(`git rev-parse HEAD^{tree} failed: ${treeRes.stderr.trim()}`);
    }
    treeSha = treeRes.stdout.trim();
  } else {
    mkdirSync(tempDir, { recursive: true, mode: 0o700 });
    const tmpIndex = join(tempDir, `.index-${String(Date.now())}-${randomBytes(4).toString("hex")}`);
    try {
      if (headSha.length > 0) {
        const readTree = runGit(canonicalPath, ["read-tree", "HEAD"], { GIT_INDEX_FILE: tmpIndex });
        if (!readTree.ok) {
          throw new Error(`git read-tree failed: ${readTree.stderr.trim()}`);
        }
      }
      const addAll = runGit(canonicalPath, ["add", "-A"], { GIT_INDEX_FILE: tmpIndex });
      if (!addAll.ok) {
        throw new Error(`git add failed: ${addAll.stderr.trim()}`);
      }
      const writeTree = runGit(canonicalPath, ["write-tree"], { GIT_INDEX_FILE: tmpIndex });
      if (!writeTree.ok) {
        throw new Error(`git write-tree failed: ${writeTree.stderr.trim()}`);
      }
      treeSha = writeTree.stdout.trim();
    } finally {
      rmSync(tmpIndex, { force: true });
    }
  }

  const parentArgs = headSha.length > 0 ? ["-p", headSha] : [];
  const commitRes = runGit(
    canonicalPath,
    [
      "-c",
      "user.name=vibemux",
      "-c",
      "user.email=vibemux@local",
      "commit-tree",
      treeSha,
      ...parentArgs,
      "-m",
      message,
    ],
    {
      GIT_AUTHOR_NAME: "vibemux",
      GIT_AUTHOR_EMAIL: "vibemux@local",
      GIT_COMMITTER_NAME: "vibemux",
      GIT_COMMITTER_EMAIL: "vibemux@local",
    },
  );
  if (!commitRes.ok) {
    throw new Error(`git commit-tree failed: ${commitRes.stderr.trim()}`);
  }
  return commitRes.stdout.trim();
}

export function createTurnCheckpoint(options: {
  readonly sessionId: string;
  readonly worktreePath: string;
  readonly turn: number;
  readonly label: string;
  readonly tempDir: string;
}): { readonly refName: string; readonly commitSha: string; readonly repoRoot: string } | undefined {
  if (!existsSync(options.worktreePath)) return undefined;
  const canonicalPath = realpathSync(options.worktreePath);
  const top = runGit(canonicalPath, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return undefined;
  const headCheck = runGit(canonicalPath, ["rev-parse", "--verify", "HEAD"]);
  if (!headCheck.ok) return undefined;
  const canonicalRepo = realpathSync(top.stdout.trim());
  const safeSession = options.sessionId.replace(/[^A-Za-z0-9._-]/g, "_");
  const refName = assertSafeGitRef(`refs/vibemux/checkpoints/${safeSession}/${String(options.turn)}`);
  const commitSha = captureWorkingTreeCommit(
    canonicalPath,
    options.tempDir,
    `vibemux checkpoint ${options.sessionId} turn ${String(options.turn)}: ${options.label}`,
  );
  const updateRef = runGit(canonicalRepo, ["update-ref", refName, commitSha]);
  if (!updateRef.ok) {
    throw new Error(`git update-ref failed: ${updateRef.stderr.trim()}`);
  }
  return { refName, commitSha, repoRoot: canonicalRepo };
}

function parseNumstatZ(stdout: string): DiffFileStat[] {
  const tokens = stdout.split("\u0000");
  const files: DiffFileStat[] = [];
  let i = 0;
  while (i < tokens.length) {
    const entry = tokens[i];
    if (!entry) {
      i++;
      continue;
    }
    const parts = entry.split("\t");
    if (parts.length < 3) {
      i++;
      continue;
    }
    const addRaw = parts[0] ?? "0";
    const delRaw = parts[1] ?? "0";
    const additions = addRaw === "-" ? 0 : Number.parseInt(addRaw, 10) || 0;
    const deletions = delRaw === "-" ? 0 : Number.parseInt(delRaw, 10) || 0;
    const restPath = parts.slice(2).join("\t");
    if (restPath.length === 0) {
      const nextPath = tokens[i + 2] ?? tokens[i + 1] ?? "";
      if (nextPath.length > 0) {
        files.push({ path: nextPath, additions, deletions });
      }
      i += 3;
    } else {
      files.push({ path: restPath, additions, deletions });
      i++;
    }
  }
  return files;
}

function resolveBranchMergeBase(canonicalPath: string, preferredBranch?: string): string {
  const safePreferred =
    preferredBranch && preferredBranch.trim().length > 0
      ? assertSafeGitRef(preferredBranch)
      : resolveDefaultBranch(canonicalPath);
  const candidates = [
    safePreferred,
    `refs/heads/${safePreferred}`,
    `refs/remotes/origin/${safePreferred}`,
  ];
  for (const candidate of candidates) {
    const verify = runGit(canonicalPath, ["rev-parse", "--verify", candidate]);
    if (!verify.ok) continue;
    const mergeBase = runGit(canonicalPath, ["merge-base", candidate, "HEAD"]);
    if (mergeBase.ok && mergeBase.stdout.trim().length > 0) {
      return mergeBase.stdout.trim();
    }
  }
  return "HEAD";
}

function resolveDiffCommits(
  canonicalPath: string,
  resolvedScope: GitDiffScope,
  options: {
    readonly fromCommit?: string;
    readonly toCommit?: string;
    readonly defaultBranch?: string;
    readonly tempDir: string;
  },
): { readonly fromSpec: string; readonly toSpec: string } {
  if (resolvedScope === "unstaged") {
    const targetCommit = captureWorkingTreeCommit(
      canonicalPath,
      options.tempDir,
      "vibemux live diff snapshot",
    );
    return { fromSpec: "HEAD^{commit}", toSpec: `${targetCommit}^{commit}` };
  }
  if (resolvedScope === "branch") {
    const baseSha = assertSafeGitRef(resolveBranchMergeBase(canonicalPath, options.defaultBranch));
    const targetCommit = captureWorkingTreeCommit(
      canonicalPath,
      options.tempDir,
      "vibemux branch diff snapshot",
    );
    return { fromSpec: `${baseSha}^{commit}`, toSpec: `${targetCommit}^{commit}` };
  }
  const safeFrom = assertSafeGitRef(options.fromCommit ?? "HEAD");
  const targetCommit = options.toCommit
    ? assertSafeGitRef(options.toCommit)
    : captureWorkingTreeCommit(canonicalPath, options.tempDir, "vibemux live diff snapshot");
  return { fromSpec: `${safeFrom}^{commit}`, toSpec: `${targetCommit}^{commit}` };
}

export function computeSessionGitDiff(options: {
  readonly worktreePath: string;
  readonly fromCommit?: string;
  readonly toCommit?: string;
  readonly scope?: GitDiffScope;
  readonly defaultBranch?: string;
  readonly tempDir: string;
  readonly maxPatchBytes?: number;
}): {
  readonly scope: GitDiffScope;
  readonly files: readonly DiffFileStat[];
  readonly patch: string;
  readonly truncated: boolean;
} {
  const resolvedScope: GitDiffScope =
    options.scope ??
    ((options.fromCommit && options.fromCommit !== "HEAD") || options.toCommit ? "turn" : "unstaged");
  if (!existsSync(options.worktreePath)) {
    return { scope: resolvedScope, files: [], patch: "", truncated: false };
  }
  const canonicalPath = realpathSync(options.worktreePath);
  const top = runGit(canonicalPath, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) {
    return { scope: resolvedScope, files: [], patch: "", truncated: false };
  }
  const headCheck = runGit(canonicalPath, ["rev-parse", "--verify", "HEAD"]);
  if (!headCheck.ok) {
    return { scope: resolvedScope, files: [], patch: "", truncated: false };
  }
  const { fromSpec, toSpec } = resolveDiffCommits(canonicalPath, resolvedScope, options);

  const numstat = runGit(canonicalPath, ["diff", "--numstat", "-z", fromSpec, toSpec]);
  const files = numstat.ok ? parseNumstatZ(numstat.stdout) : [];
  const patchRes = runGit(canonicalPath, [
    "-c",
    "diff.relative=false",
    "diff",
    "--patch",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--submodule=short",
    fromSpec,
    toSpec,
  ]);
  const scrubbedPatch = scrubSecrets(patchRes.ok ? patchRes.stdout : "");
  const limit = Math.max(1024, options.maxPatchBytes ?? 65536);
  if (Buffer.byteLength(scrubbedPatch, "utf8") <= limit) {
    return { scope: resolvedScope, files, patch: scrubbedPatch, truncated: false };
  }
  return {
    scope: resolvedScope,
    files,
    patch: truncateUtf8Safe(scrubbedPatch, limit),
    truncated: true,
  };
}

export function rollbackWorktreeToCommit(options: {
  readonly worktreePath: string;
  readonly commitSha: string;
}): void {
  const canonicalPath = realpathSync(options.worktreePath);
  const safeSha = assertSafeGitRef(options.commitSha);
  const restore = runGit(canonicalPath, ["restore", "--source", safeSha, "--worktree", "--staged", "--", "."]);
  if (!restore.ok) {
    throw new Error(`git restore failed: ${restore.stderr.trim() || restore.stdout.trim()}`);
  }
  const clean = runGit(canonicalPath, ["clean", "-fd", "--", "."]);
  if (!clean.ok) {
    throw new Error(`git clean failed: ${clean.stderr.trim() || clean.stdout.trim()}`);
  }
  const reset = runGit(canonicalPath, ["reset", "--quiet", "--", "."]);
  if (!reset.ok) {
    throw new Error(`git reset failed: ${reset.stderr.trim() || reset.stdout.trim()}`);
  }
}

export function backupWorktreeSafely(options: {
  readonly worktreeId: string;
  readonly repoRoot: string;
  readonly worktreePath: string;
  readonly branch: string;
  readonly atticDir: string;
  readonly pushRemote?: string;
  readonly defaultBranch?: string;
}): { readonly backupSha: string; readonly backupRef: string; readonly bundlePath: string; readonly statusHash: string } {
  const canonicalPath = realpathSync(options.worktreePath);
  const canonicalRepo = realpathSync(options.repoRoot);
  mkdirSync(options.atticDir, { recursive: true, mode: 0o700 });
  const safeId = options.worktreeId.replace(/[^A-Za-z0-9._-]/g, "_");
  const liveStatus = inspectWorktreeGitStatus(canonicalPath, canonicalRepo, options.defaultBranch);
  let refToBundle = "HEAD";
  const wipRef = `refs/vibemux/wip/${safeId}`;
  let cleanupWipRef = false;

  if (liveStatus.dirty || options.pushRemote) {
    scanWorktreeForSecrets(canonicalPath, canonicalRepo, Boolean(options.pushRemote), options.defaultBranch);
  }
  if (liveStatus.dirty) {
    const commitSha = captureWorkingTreeCommit(
      canonicalPath,
      options.atticDir,
      `vibemux wip backup for ${options.branch}`,
    );
    const updateRef = runGit(canonicalRepo, ["update-ref", wipRef, commitSha]);
    if (!updateRef.ok) {
      throw new Error(`git update-ref failed: ${updateRef.stderr.trim()}`);
    }
    refToBundle = wipRef;
    cleanupWipRef = true;
  }

  const bundlePath = join(options.atticDir, `${safeId}.bundle`);
  try {
    const bundleRes = runGit(canonicalPath, ["bundle", "create", bundlePath, refToBundle]);
    if (!bundleRes.ok) {
      throw new Error(`git bundle create failed: ${bundleRes.stderr.trim() || bundleRes.stdout.trim()}`);
    }
    const verifyRes = runGit(canonicalRepo, ["bundle", "verify", bundlePath]);
    if (!verifyRes.ok) {
      throw new Error(`git bundle verify failed: ${verifyRes.stderr.trim() || verifyRes.stdout.trim()}`);
    }
    let backupRef = `bundle:${bundlePath}`;
    if (options.pushRemote) {
      const safeRemote = assertSafeGitRemote(options.pushRemote);
      const safeBranch = assertSafeGitRef(options.branch);
      const pushRes = runGit(canonicalRepo, [
        "-c",
        "protocol.ext.allow=never",
        "-c",
        "protocol.file.allow=never",
        "push",
        safeRemote,
        `${refToBundle}:refs/heads/wip/${safeBranch}`,
      ]);
      if (!pushRes.ok) {
        throw new Error(`git push to "${safeRemote}" failed: ${pushRes.stderr.trim() || pushRes.stdout.trim()}`);
      }
      backupRef = `${safeRemote}:wip/${safeBranch}`;
    }
    const backupSha = sha256Hex(readFileSync(bundlePath));
    return { backupSha, backupRef, bundlePath, statusHash: liveStatus.statusHash };
  } finally {
    if (cleanupWipRef) {
      runGit(canonicalRepo, ["update-ref", "-d", wipRef]);
    }
  }
}

function isSafeFallbackRemovableWorktree(canonicalRepo: string, canonicalWt: string): boolean {
  if (canonicalWt === canonicalRepo) return false;
  const repoRelFromWt = relative(canonicalWt, canonicalRepo);
  if (isRelativeContained(repoRelFromWt)) {
    return false;
  }
  const containers = knownWorktreeContainers(canonicalRepo).filter((dir) => existsSync(dir));
  for (const container of containers) {
    const canonicalContainer = realpathSync(container);
    const rel = relative(canonicalContainer, canonicalWt);
    if (rel.length > 0 && isRelativeContained(rel)) {
      return true;
    }
  }
  const porcelain = runGit(canonicalRepo, ["worktree", "list", "--porcelain"]);
  if (porcelain.ok) {
    for (const entry of parsePorcelainWorktrees(porcelain.stdout)) {
      if (existsSync(entry.path) && realpathSync(entry.path) === canonicalWt) {
        return true;
      }
    }
  }
  return false;
}

export function removeGitWorktree(repoRoot: string, worktreePath: string): void {
  if (!existsSync(worktreePath)) {
    pruneGitWorktreeMetadata(repoRoot);
    return;
  }
  const canonicalRepo = realpathSync(repoRoot);
  const canonicalWt = realpathSync(worktreePath);
  if (canonicalWt === canonicalRepo) {
    throw new Error("Refusing to prune the primary repository checkout");
  }
  const repoRelFromWt = relative(canonicalWt, canonicalRepo);
  if (isRelativeContained(repoRelFromWt)) {
    throw new Error("Refusing to prune an ancestor directory of the repository");
  }
  const res = runGit(canonicalRepo, ["worktree", "remove", "--force", canonicalWt]);
  if (!res.ok) {
    if (!isSafeFallbackRemovableWorktree(canonicalRepo, canonicalWt)) {
      throw new Error(`git worktree remove failed and path is outside verified worktree containers: ${res.stderr.trim()}`);
    }
    rmSync(canonicalWt, { recursive: true, force: true });
  }
  runGit(canonicalRepo, ["worktree", "prune"]);
}

export function captureWorktreeGitDiff(worktreePath: string, maxChars = 8192): string {
  if (!existsSync(worktreePath)) return "";
  const status = runGit(worktreePath, ["status", "--short"]);
  const diff = runGit(worktreePath, ["diff", "HEAD"]);
  const combined = scrubSecrets(`${status.stdout}\n${diff.stdout}`.trim());
  return combined.length <= maxChars ? combined : combined.slice(0, maxChars);
}
