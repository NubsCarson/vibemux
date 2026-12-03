// spec/core/bridge.md, "Opt-in project-scoped Review with Claude + Codex via Smithers Fusions under a disposable read-only diff context"
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { scrubSecrets } from "@vibemux/core";
import { findExecutable } from "./pty.ts";

export type FusionDiffScope = "working_tree" | "staged" | "last_commit";
export type FusionJudgeProvider = "claude-code" | "codex";
export type FusionRunStatus = "running" | "completed" | "failed";
export type FusionAvailabilityStatus = "ready" | "not_installed" | "providers_unavailable" | "incompatible";

export interface FusionProviderAuthStatus {
  readonly provider: FusionJudgeProvider;
  readonly displayName: string;
  readonly installed: boolean;
  readonly authenticated: boolean;
  readonly authState?: "signed_in" | "signed_out" | "unknown" | "not_installed";
  readonly detail?: string;
}

export interface FusionCapabilityInfo {
  readonly available: boolean;
  readonly status: FusionAvailabilityStatus;
  readonly version?: string;
  readonly binaryPath?: string;
  readonly panel: readonly FusionJudgeProvider[];
  readonly defaultJudge: FusionJudgeProvider;
  readonly providers: readonly FusionProviderAuthStatus[];
  readonly reason?: string;
}

export interface FusionDiffPreview {
  readonly scope: FusionDiffScope;
  readonly hasDiff: boolean;
  readonly diffHash: string;
  readonly summary: string;
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly files: readonly string[];
  readonly bytes: number;
  readonly truncated: boolean;
  readonly reason?: string;
}

export interface FusionPanelistReview {
  readonly model: string;
  readonly displayName: string;
  readonly status: "completed" | "failed" | "running";
  readonly succeeded: boolean;
  readonly answer: string;
  readonly confidence?: string | null;
  readonly error?: string | null;
}

export interface FusionContradictionItem {
  readonly topic: string;
  readonly positions: readonly string[];
}

export interface FusionUniqueInsightItem {
  readonly model: string;
  readonly insight: string;
}

export interface FusionJudgmentSummary {
  readonly consensus: readonly string[];
  readonly contradictions: readonly FusionContradictionItem[];
  readonly uniqueInsights: readonly FusionUniqueInsightItem[];
  readonly blindSpots: readonly string[];
  readonly recommendation: string;
  readonly confidence: string;
}

export interface FusionJudgeOutput {
  readonly model: string;
  readonly displayName: string;
  readonly status: "completed" | "failed" | "running";
  readonly succeeded: boolean;
  readonly synthesis: string;
  readonly judgment?: FusionJudgmentSummary | null;
  readonly error?: string | null;
}

export interface FusionReviewRun {
  readonly id: string;
  readonly projectId: string;
  readonly idempotencyKey: string;
  readonly scope: FusionDiffScope;
  readonly diffHash: string;
  readonly diffSummary: string;
  readonly filesChanged: number;
  readonly insertions: number;
  readonly deletions: number;
  readonly files: readonly string[];
  readonly truncated: boolean;
  readonly panel: readonly string[];
  readonly judgeModel: FusionJudgeProvider;
  readonly status: FusionRunStatus;
  readonly panelists: readonly FusionPanelistReview[];
  readonly judge: FusionJudgeOutput;
  readonly error?: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly completedAt?: number | null;
}

export interface FusionProjectOverviewResponse {
  readonly ok: true;
  readonly projectId: string;
  readonly projectName: string;
  readonly projectRoot: string;
  readonly fusion: FusionCapabilityInfo;
  readonly diffPreview: FusionDiffPreview;
  readonly runs: readonly FusionReviewRun[];
}

export interface FusionReviewStartResponse {
  readonly ok: true;
  readonly run: FusionReviewRun;
  readonly deduplicated: boolean;
}

export interface FusionReviewDetailResponse {
  readonly ok: true;
  readonly run: FusionReviewRun;
}

export interface FusionAdapterOptions {
  readonly fusionsBinary?: string;
  readonly claudeBinary?: string;
  readonly codexBinary?: string;
  readonly timeoutMs?: number;
  readonly probeTimeoutMs?: number;
  readonly providerAuthOverride?: readonly FusionProviderAuthStatus[];
  readonly skipCapabilityCache?: boolean;
}

export class FusionAdapterError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "FusionAdapterError";
    this.status = status;
    this.code = code;
  }
}

export const REQUIRED_FUSION_PANEL: readonly FusionJudgeProvider[] = ["claude-code", "codex"];
export const DEFAULT_FUSION_JUDGE: FusionJudgeProvider = "claude-code";
export const MAX_FUSION_DIFF_BYTES = 64 * 1024;
const DEFAULT_FUSION_TIMEOUT_MS = 300_000;
const DEFAULT_PROBE_TIMEOUT_MS = 6_000;
const DEFAULT_AUTH_PROBE_TIMEOUT_MS = 10_000;
const INDETERMINATE_PROBE_CACHE_MS = 750;
const MAX_CLI_BUFFER_BYTES = 8 * 1024 * 1024;
const CAPABILITY_CACHE_TTL_MS = 15_000;
const VALID_FUSION_RUN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

const FUSION_ENV_KEYS = [
  "HOME", "USER", "LOGNAME", "PATH", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR",
  "CLAUDE_CONFIG_DIR", "CODEX_HOME", "SMITHERS_HOME", "XDG_CONFIG_HOME",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS",
];

interface CachedFusionProbe {
  readonly expiresAt: number;
  readonly cacheKey: string;
  readonly info: FusionCapabilityInfo;
}

let cachedFusionProbe: CachedFusionProbe | undefined;
const activeCapabilityProbes = new Map<string, Promise<FusionCapabilityInfo>>();

export function clearFusionCapabilityCache(): void {
  cachedFusionProbe = undefined;
  activeCapabilityProbes.clear();
}

export function isValidFusionRunId(raw: string): boolean {
  return VALID_FUSION_RUN_ID_RE.test(raw) && !raw.includes("..");
}

export function parseFusionDiffScope(raw: string | undefined): FusionDiffScope {
  const normalized = (raw ?? "working_tree").trim().toLowerCase();
  if (normalized === "" || normalized === "working_tree" || normalized === "working-tree") {
    return "working_tree";
  }
  if (normalized === "staged") return "staged";
  if (normalized === "last_commit" || normalized === "last-commit" || normalized === "head") {
    return "last_commit";
  }
  throw new FusionAdapterError(
    400,
    "INVALID_DIFF_SCOPE",
    `Unsupported diff scope ${JSON.stringify(raw)}; expected working_tree, staged, or last_commit`,
  );
}

export function parseFusionJudge(raw: string | undefined): FusionJudgeProvider {
  const normalized = (raw ?? DEFAULT_FUSION_JUDGE).trim().toLowerCase();
  if (normalized === "" || normalized === "claude-code" || normalized === "claude") {
    return "claude-code";
  }
  if (normalized === "codex") {
    return "codex";
  }
  throw new FusionAdapterError(
    400,
    "INVALID_FUSION_JUDGE",
    `Unsupported judge ${JSON.stringify(raw)}; expected claude-code or codex`,
  );
}

export function providerDisplayName(provider: string): string {
  const lowered = provider.trim().toLowerCase();
  if (lowered === "claude-code" || lowered === "claude") return "Claude Code";
  if (lowered === "codex") return "Codex";
  return provider;
}

export function buildSanitizedFusionEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of FUSION_ENV_KEYS) {
    const value = baseEnv[key];
    if (value !== undefined) env[key] = value;
  }
  const extraPaths = [join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const existingPath = env.PATH ?? "";
  const segments = existingPath.split(":").filter(isAbsolute);
  for (const dir of extraPaths) {
    if (!segments.includes(dir)) {
      segments.push(dir);
    }
  }
  env.PATH = segments.join(":");
  return env;
}

function isExecutableFile(candidate: string): boolean {
  if (candidate.trim().length === 0 || !existsSync(candidate)) return false;
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export function resolveFusionBinary(options?: FusionAdapterOptions): string | undefined {
  if (options?.fusionsBinary !== undefined) {
    const explicit = options.fusionsBinary.trim();
    return explicit.length > 0 && isExecutableFile(explicit) ? explicit : undefined;
  }
  const envBin = process.env.VIBEMUX_SMITHERS_FUSIONS_BIN?.trim();
  if (envBin && envBin.length > 0) {
    return isExecutableFile(envBin) ? envBin : undefined;
  }
  const onPath = findExecutable("smithers-fusions");
  if (onPath) return onPath;
  const localBin = join(homedir(), ".local", "bin", "smithers-fusions");
  if (isExecutableFile(localBin)) return localBin;
  return undefined;
}

function resolveProviderBinary(name: "claude" | "codex", override?: string): string | undefined {
  if (override !== undefined) {
    const explicit = override.trim();
    return explicit.length > 0 && isExecutableFile(explicit) ? explicit : undefined;
  }
  const onPath = findExecutable(name);
  if (onPath) return onPath;
  const localBin = join(homedir(), ".local", "bin", name);
  if (isExecutableFile(localBin)) return localBin;
  return undefined;
}

interface CommandOptions {
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly collectDiff?: boolean;
}

function execCommand(binary: string, args: readonly string[], options: CommandOptions): Promise<{
  readonly stdout: string; readonly stderr: string; readonly exitCode: number;
  readonly overflow: boolean; readonly digest: string; readonly interrupted: boolean;
}> {
  return new Promise((finish) => {
    const group = process.platform !== "win32";
    const child = spawn(binary, args, { cwd: options.cwd, env: options.env, detached: group, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const hash = createHash("sha256");
    const cap = options.collectDiff ? MAX_FUSION_DIFF_BYTES + 1 : MAX_CLI_BUFFER_BYTES;
    let size = 0;
    let errorSize = 0;
    let stopped = "";
    const stop = (reason: string) => {
      if (stopped) return;
      stopped = reason;
      if (child.pid !== undefined) {
        try {
          if (group) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch { return; }
      }
    };
    const abort = () => stop("Review cancelled.");
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const onTimeout = () => stop("Command exceeded its time limit.");
    timeout.addEventListener("abort", onTimeout, { once: true });
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) abort();
    child.stdout.on("data", (chunk: Buffer) => {
      if (options.collectDiff) hash.update(chunk);
      if (size < cap) stdout.push(chunk.subarray(0, cap - size));
      size += chunk.length;
      if (!options.collectDiff && size > cap) stop("Command output exceeded its size limit.");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errorSize < 64 * 1024) stderr.push(chunk.subarray(0, 64 * 1024 - errorSize));
      errorSize += chunk.length;
    });
    child.on("error", () => { stopped = "Unable to start local command."; });
    child.once("close", (code) => {
      timeout.removeEventListener("abort", onTimeout);
      options.signal?.removeEventListener("abort", abort);
      finish({ stdout: Buffer.concat(stdout).toString("utf8"), stderr: stopped || Buffer.concat(stderr).toString("utf8"),
        exitCode: stopped ? 1 : (code ?? 1), interrupted: Boolean(stopped) || code === null, overflow: size > MAX_FUSION_DIFF_BYTES, digest: hash.digest("hex").slice(0, 16) });
    });
  });
}

function providerEnv(): Record<string, string> {
  const env = buildSanitizedFusionEnv();
  const path = join(env.SMITHERS_HOME || join(env.HOME || homedir(), ".smithers"), "accounts.json");
  if (!existsSync(path)) return env;
  let registry: Record<string, unknown> | undefined;
  try { registry = asRecord(JSON.parse(readFileSync(path, "utf8"))); } catch { registry = undefined; }
  if (registry?.version !== 1 || !Array.isArray(registry.accounts)) {
    throw new FusionAdapterError(503, "INVALID_FUSION_ACCOUNTS", "The local Smithers account registry could not be read.");
  }
  for (const provider of REQUIRED_FUSION_PANEL) {
    const match = registry.accounts.map(asRecord).find((a) => a?.provider === provider);
    if (!match) continue;
    if (typeof match.configDir !== "string" || !isAbsolute(match.configDir)) {
      throw new FusionAdapterError(503, "INVALID_FUSION_ACCOUNTS", "A Smithers subscription account has an invalid CLI profile directory.");
    }
    env[provider === "codex" ? "CODEX_HOME" : "CLAUDE_CONFIG_DIR"] = match.configDir;
  }
  return env;
}

async function probeSingleProviderAuth(
  provider: FusionJudgeProvider,
  env: Record<string, string>,
  timeoutMs: number,
  overrideBin?: string,
): Promise<FusionProviderAuthStatus> {
  const cliName = provider === "claude-code" ? "claude" : "codex";
  const displayName = providerDisplayName(provider);
  const bin = resolveProviderBinary(cliName, overrideBin);
  if (!bin) {
    return { provider, displayName, installed: false, authenticated: false, authState: "not_installed", detail: `${displayName} CLI is not installed on the review host.` };
  }

  const args = provider === "claude-code" ? ["auth", "status"] : ["login", "status"];
  const result = await execCommand(bin, args, { env, timeoutMs });
  const output = (result.stdout + "\n" + result.stderr).trim();
  let authState: "signed_in" | "signed_out" | "unknown" = "unknown";
  if (provider === "claude-code") {
    const status = parseJsonFromFuseOutput(result.stdout);
    if (status?.loggedIn === true && result.exitCode === 0) authState = "signed_in";
    if (!result.interrupted && status?.loggedIn === false && (result.exitCode === 0 || result.exitCode === 1)) authState = "signed_out";
  } else {
    if (result.exitCode === 0 && /^logged in(?:\s+using\s+[^\r\n]+)?[.!]?$/im.test(output)) authState = "signed_in";
    if (!result.interrupted && /^not logged in[.!]?$/im.test(output) && (result.exitCode === 0 || result.exitCode === 1)) authState = "signed_out";
  }
  const detail = authState === "signed_in" ? `Signed in to the ${displayName} CLI.`
    : authState === "signed_out" ? `${displayName} CLI profile is signed out. Run '${provider === "claude-code" ? "claude auth login" : "codex login"}' on the review host.`
    : result.interrupted && result.stderr === "Command exceeded its time limit." ? `The ${displayName} CLI login check timed out on the review host. Refresh to retry.`
    : `Could not verify ${displayName} CLI login status on the review host.`;
  return { provider, displayName, installed: true, authenticated: authState === "signed_in", authState, detail };

}

async function inspectFusionCapabilities(
  binary: string | undefined,
  env: Record<string, string>,
  timeoutMs: number,
  options?: FusionAdapterOptions,
): Promise<FusionCapabilityInfo> {
  const providers =
    options?.providerAuthOverride ??
    (await Promise.all([
      probeSingleProviderAuth(
        "claude-code",
        env,
        timeoutMs,
        options?.claudeBinary,
      ),
      probeSingleProviderAuth("codex", env, timeoutMs, options?.codexBinary),
    ]));
  const base = {
    panel: REQUIRED_FUSION_PANEL,
    defaultJudge: DEFAULT_FUSION_JUDGE,
    providers,
  };
  if (!binary)
    return {
      ...base,
      available: false,
      status: "not_installed",
      reason:
        "smithers-fusions CLI is not installed on this Mac (install smithers-fusions or set VIBEMUX_SMITHERS_FUSIONS_BIN).",
    };
  const pkg = packagedFusions(binary);
  let version = pkg?.version;
  let supported = pkg?.version === "0.1.0" && pkg.libraryEntry !== undefined;
  if (!pkg && options?.providerAuthOverride && options.fusionsBinary) {
    const [v, h] = await Promise.all([
      execCommand(binary, ["--version"], { env, timeoutMs }),
      execCommand(binary, ["fuse", "--help"], { env, timeoutMs }),
    ]);
    version = v.stdout.trim().split(/\r?\n/)[0] || undefined;
    supported =
      v.exitCode === 0 &&
      h.exitCode === 0 &&
      /--panel/.test(h.stdout + h.stderr);
  }
  const installation = {
    ...base,
    binaryPath: binary,
    ...(version ? { version } : {}),
  };
  if (!supported)
    return {
      ...installation,
      available: false,
      status: "incompatible",
      reason:
        "Install the official smithers-fusions 0.1.0 package to enable verified workflow review outputs.",
    };
  const missing = REQUIRED_FUSION_PANEL.filter(
    (provider) =>
      !providers.some(
        (p) => p.provider === provider && p.installed && p.authenticated,
      ),
  );
  if (missing.length) {
    const reason = missing
      .map(
        (id) =>
          providers.find((p) => p.provider === id)?.detail ??
          `${providerDisplayName(id)} unavailable`,
      )
      .join("; ");
    return {
      ...installation,
      available: false,
      status: "providers_unavailable",
      reason,
    };
  }
  return { ...installation, available: true, status: "ready" };
}

export async function probeFusionCapabilities(
  options?: FusionAdapterOptions,
): Promise<FusionCapabilityInfo> {
  const binary = resolveFusionBinary(options);
  const env = providerEnv();
  const timeoutMs = options?.probeTimeoutMs ?? DEFAULT_AUTH_PROBE_TIMEOUT_MS;
  const key = JSON.stringify([
    binary,
    options?.claudeBinary,
    options?.codexBinary,
    env.CLAUDE_CONFIG_DIR,
    env.CODEX_HOME,
    env.HOME,
    env.XDG_CONFIG_HOME,
    options?.providerAuthOverride,
    timeoutMs,
  ]);
  if (
    !options?.skipCapabilityCache &&
    cachedFusionProbe?.cacheKey === key &&
    Date.now() < cachedFusionProbe.expiresAt
  )
    return cachedFusionProbe.info;
  const active = activeCapabilityProbes.get(key);
  if (active) return active;
  const probe = inspectFusionCapabilities(binary, env, timeoutMs, options);
  activeCapabilityProbes.set(key, probe);
  try {
    const info = await probe;
    if (activeCapabilityProbes.get(key) === probe) {
      const ttl = info.providers.some((p) => p.authState === "unknown")
        ? INDETERMINATE_PROBE_CACHE_MS
        : CAPABILITY_CACHE_TTL_MS;
      cachedFusionProbe = { cacheKey: key, info, expiresAt: Date.now() + ttl };
    }
    return info;
  } finally {
    if (activeCapabilityProbes.get(key) === probe)
      activeCapabilityProbes.delete(key);
  }
}

export interface ExtractedProjectDiff {
  readonly preview: FusionDiffPreview;
  readonly diffText: string;
}

function summarizeUnifiedDiff(diffText: string): {
  readonly files: readonly string[];
  readonly insertions: number;
  readonly deletions: number;
} {
  const files: string[] = [];
  const seen = new Set<string>();
  let insertions = 0;
  let deletions = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const name = (m?.[2] ?? m?.[1] ?? "").trim();
      if (name.length > 0 && !seen.has(name)) {
        seen.add(name);
        files.push(name);
      }
    } else if (line.startsWith("+") && !line.startsWith("+++ ")) {
      insertions += 1;
    } else if (line.startsWith("-") && !line.startsWith("--- ")) {
      deletions += 1;
    }
  }
  return { files, insertions, deletions };
}

export async function extractProjectDiff(
  projectRoot: string,
  scope: FusionDiffScope,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<ExtractedProjectDiff> {
  const env = buildSanitizedFusionEnv();
  const insideRes = await execCommand("git", ["-C", projectRoot, "rev-parse", "--is-inside-work-tree"], {
    env,
    timeoutMs,
  });
  if (insideRes.exitCode !== 0 || insideRes.stdout.trim() !== "true") {
    return {
      diffText: "",
      preview: {
        scope,
        hasDiff: false,
        diffHash: "",
        summary: "Not a git repository",
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
        files: [],
        bytes: 0,
        truncated: false,
        reason: "Project directory is not a git worktree.",
      },
    };
  }

  const prefix = ["-C", projectRoot, "-c", "core.quotePath=false"];
  const flags = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/"];
  let args: string[];
  if (scope === "last_commit") {
    args = ["show", "--format=", "--diff-merges=first-parent", ...flags, "HEAD"];
  } else if (scope === "staged") {
    args = ["diff", "--cached", ...flags];
  } else {
    const head = await execCommand("git", [...prefix, "rev-parse", "--verify", "HEAD"], { env, timeoutMs });
    const base = head.exitCode === 0 ? "HEAD" : (await execCommand("git", [...prefix, "hash-object", "-t", "tree", "--stdin"], { env, timeoutMs })).stdout.trim();
    args = ["diff", ...flags, base];
  }
  const diffRes = await execCommand("git", [...prefix, ...args, "--", "."], { env, timeoutMs, collectDiff: true });
  if (diffRes.exitCode !== 0) {
    const detail = scrubSecrets((diffRes.stderr || "git diff failed").trim().split(/\r?\n/)[0] ?? "git diff failed");
    return {
      diffText: "",
      preview: {
        scope,
        hasDiff: false,
        diffHash: "",
        summary: "Unable to read local diff",
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
        files: [],
        bytes: 0,
        truncated: false,
        reason: detail,
      },
    };
  }

  const visible = diffRes.overflow ? diffRes.stdout.slice(0, Math.max(0, diffRes.stdout.lastIndexOf("\n") + 1)) : diffRes.stdout;
  const scrubbed = scrubSecrets(visible.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED:private_key]"));
  if (scrubbed.trim().length === 0) {
    const scopeLabel = scope === "staged" ? "staged changes" : scope === "last_commit" ? "last commit" : "working tree";
    return {
      diffText: "",
      preview: {
        scope,
        hasDiff: false,
        diffHash: "",
        summary: `No local diff in ${scopeLabel}`,
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
        files: [],
        bytes: 0,
        truncated: false,
        reason: `No changes found for ${scopeLabel}.`,
      },
    };
  }

  const rawBytes = Buffer.byteLength(scrubbed, "utf8");
  const truncated = diffRes.overflow || rawBytes > MAX_FUSION_DIFF_BYTES;
  const boundedText = rawBytes > MAX_FUSION_DIFF_BYTES ? Buffer.from(scrubbed).subarray(0, MAX_FUSION_DIFF_BYTES).toString("utf8").replace(/[^\n]*$/, "") : scrubbed;
  const diffHash = diffRes.digest;
  const stats = summarizeUnifiedDiff(boundedText);
  const fileLabel = stats.files.length === 1 ? (stats.files[0] ?? "1 file") : `${String(stats.files.length)} files`;
  const summary = `${fileLabel} · +${String(stats.insertions)} -${String(stats.deletions)}${truncated ? " (truncated to 64 KB)" : ""}`;

  return {
    diffText: boundedText,
    preview: {
      scope,
      hasDiff: true,
      diffHash,
      summary,
      filesChanged: stats.files.length,
      insertions: stats.insertions,
      deletions: stats.deletions,
      files: stats.files,
      bytes: Buffer.byteLength(boundedText, "utf8"),
      truncated,
    },
  };
}

export function buildBoundedDiffReviewPrompt(input: {
  readonly projectName: string;
  readonly scope: FusionDiffScope;
  readonly files: readonly string[];
  readonly diffText: string;
  readonly truncated: boolean;
}): string {
  const fileList = input.files.length > 0 ? scrubSecrets(input.files.join(", ").slice(0, 2048)) : "(diff)";
  return [
    `Perform a strict READ-ONLY code review of the bounded local git diff below for project "${scrubSecrets(input.projectName).slice(0, 200)}" (scope: ${input.scope}).`,
    "Rules:",
    "- Review ONLY the unified diff provided below. Do NOT edit files, do NOT create patches/commits, do NOT access unrelated workspace files, and do NOT run mutating commands.",
    "- Identify concrete correctness bugs, off-by-one/boundary errors, regressions, or security defects with exact code references.",
    "- State clearly whether this diff has a blocking issue or looks good, and explain the exact defect if one exists.",
    `Files in diff: ${fileList}${input.truncated ? " [NOTE: diff truncated at 64 KB]" : ""}`,
    "",
    "```diff",
    input.diffText,
    "```",
  ].join("\n");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim());
}

function parseJsonFromFuseOutput(rawStdout: string): Record<string, unknown> | undefined {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) return undefined;
  try {
    return asRecord(JSON.parse(trimmed));
  } catch {
    const start = trimmed.lastIndexOf("\n{");
    if (start >= 0) {
      try { return asRecord(JSON.parse(trimmed.slice(start + 1))); }
      catch { return undefined; }
    }
    return undefined;
  }
}

function parseJudgmentObject(raw: unknown): FusionJudgmentSummary | null {
  const obj = asRecord(raw);
  if (!obj || !Array.isArray(obj.consensus) || !Array.isArray(obj.blindSpots) ||
    !Array.isArray(obj.contradictions) || !Array.isArray(obj.uniqueInsights) ||
    typeof obj.recommendation !== "string" || !["low", "medium", "high"].some((v) => v === obj.confidence)) return null;
  const consensus = asStringArray(obj.consensus);
  const blindSpots = asStringArray(obj.blindSpots);
  const recommendation = typeof obj.recommendation === "string" ? scrubSecrets(obj.recommendation).trim() : "";
  const confidence = typeof obj.confidence === "string" && obj.confidence.trim().length > 0 ? obj.confidence.trim() : "low";
  const contradictions: FusionContradictionItem[] = [];
  if (Array.isArray(obj.contradictions)) {
    for (const item of obj.contradictions) {
      const rec = asRecord(item);
      if (!rec || typeof rec.topic !== "string") continue;
      contradictions.push({
        topic: scrubSecrets(rec.topic).trim(),
        positions: asStringArray(rec.positions).map((p) => scrubSecrets(p)),
      });
    }
  }
  const uniqueInsights: FusionUniqueInsightItem[] = [];
  if (Array.isArray(obj.uniqueInsights)) {
    for (const item of obj.uniqueInsights) {
      const rec = asRecord(item);
      if (!rec || typeof rec.model !== "string" || typeof rec.insight !== "string") continue;
      uniqueInsights.push({
        model: rec.model.trim(),
        insight: scrubSecrets(rec.insight).trim(),
      });
    }
  }
  return {
    consensus: consensus.map((c) => scrubSecrets(c)),
    contradictions,
    uniqueInsights,
    blindSpots: blindSpots.map((b) => scrubSecrets(b)),
    recommendation,
    confidence,
  };
}

function isJudgmentNonEmpty(judgment: FusionJudgmentSummary | null): boolean {
  if (!judgment) return false;
  return (
    judgment.recommendation.length > 0 ||
    judgment.consensus.length > 0 ||
    judgment.contradictions.length > 0 ||
    judgment.uniqueInsights.length > 0 ||
    judgment.blindSpots.length > 0
  );
}

export interface FusionExecutionOutcome {
  readonly status: "completed" | "failed";
  readonly panelists: readonly FusionPanelistReview[];
  readonly judge: FusionJudgeOutput;
  readonly error: string | null;
}

export function validateFuseCliPayload(
  rawStdout: string,
  rawStderr: string,
  exitCode: number,
  judgeModel: FusionJudgeProvider,
  expectedRunId?: string,
): FusionExecutionOutcome {
  const parsed = parseJsonFromFuseOutput(rawStdout);
  if (exitCode !== 0 || !parsed) {
    const errMsg =
      (typeof parsed?.message === "string" && parsed.message.trim().length > 0 ? parsed.message.trim() : undefined) ??
      (rawStderr.trim().length > 0 ? rawStderr.trim() : undefined) ??
      `smithers-fusions exited with code ${String(exitCode)} without valid JSON output`;
    const safeError = scrubSecrets(errMsg).slice(0, 600);
    return {
      status: "failed",
      panelists: REQUIRED_FUSION_PANEL.map((m) => ({
        model: m,
        displayName: providerDisplayName(m),
        status: "failed",
        succeeded: false,
        answer: "",
        error: safeError,
      })),
      judge: {
        model: judgeModel,
        displayName: providerDisplayName(judgeModel),
        status: "failed",
        succeeded: false,
        synthesis: "",
        judgment: null,
        error: safeError,
      },
      error: safeError,
    };
  }

  if (typeof parsed.code === "string" && typeof parsed.message === "string" && parsed.answer === undefined) {
    const safeError = scrubSecrets(`${parsed.code}: ${parsed.message}`).slice(0, 600);
    return {
      status: "failed",
      panelists: REQUIRED_FUSION_PANEL.map((m) => ({
        model: m,
        displayName: providerDisplayName(m),
        status: "failed",
        succeeded: false,
        answer: "",
        error: safeError,
      })),
      judge: {
        model: judgeModel,
        displayName: providerDisplayName(judgeModel),
        status: "failed",
        succeeded: false,
        synthesis: "",
        judgment: null,
        error: safeError,
      },
      error: safeError,
    };
  }

  const rawPanel = Array.isArray(parsed.panel) ? parsed.panel : [];
  const byModel = new Map<string, { readonly answer: string; readonly confidence?: string }>();
  for (const item of rawPanel) {
    const rec = asRecord(item);
    if (!expectedRunId || rec?.runId !== expectedRunId || rec.state !== "finished") continue;
    const key = REQUIRED_FUSION_PANEL.find((provider) => rec.nodeId === `panelist-${provider}`);
    if (!key) continue;
    const answer = typeof rec.answer === "string" ? scrubSecrets(rec.answer).trim() : "";
    const confidence = typeof rec.confidence === "string" && rec.confidence.trim().length > 0 ? rec.confidence.trim() : undefined;
    if (answer.length > 0 && rec.succeeded !== false && rec.status !== "failed" && !rec.error) {
      byModel.set(key, { answer, ...(confidence !== undefined ? { confidence } : {}) });
    }
  }

  const missingPanelists: string[] = [];
  const panelists: FusionPanelistReview[] = REQUIRED_FUSION_PANEL.map((provider) => {
    const found = byModel.get(provider);
    if (found && found.answer.length > 0) {
      return {
        model: provider,
        displayName: providerDisplayName(provider),
        status: "completed",
        succeeded: true,
        answer: found.answer,
        confidence: found.confidence ?? null,
        error: null,
      };
    }
    missingPanelists.push(providerDisplayName(provider));
    return {
      model: provider,
      displayName: providerDisplayName(provider),
      status: "failed",
      succeeded: false,
      answer: "",
      confidence: null,
      error: `${providerDisplayName(provider)} has no verified review output for its workflow node.`,
    };
  });

  const synthesis = typeof parsed.answer === "string" ? scrubSecrets(parsed.answer).trim() : "";
  const judgment = parseJudgmentObject(parsed.judgment);
  const judgeGenuine = isJudgmentNonEmpty(judgment) && synthesis.length > 0;
  const judgeError = judgeGenuine
    ? null
    : synthesis.length === 0
      ? `Judge/synthesizer (${providerDisplayName(judgeModel)}) returned an empty synthesis.`
      : `Judge (${providerDisplayName(judgeModel)}) failed and fell back to an empty judgment.`;

  const judge: FusionJudgeOutput = {
    model: judgeModel,
    displayName: providerDisplayName(judgeModel),
    status: judgeGenuine ? "completed" : "failed",
    succeeded: judgeGenuine,
    synthesis,
    judgment,
    error: judgeError,
  };

  if (missingPanelists.length > 0 || !judgeGenuine) {
    const parts: string[] = [];
    if (missingPanelists.length > 0) {
      parts.push(`Missing genuine panelist response from ${missingPanelists.join(" & ")}`);
    }
    if (judgeError) {
      parts.push(judgeError);
    }
    return {
      status: "failed",
      panelists,
      judge,
      error: parts.join(". "),
    };
  }

  return {
    status: "completed",
    panelists,
    judge,
    error: null,
  };
}

function privateCodexHome(directory: string, profile: string): string {
  const home = join(directory, "codex-home");
  mkdirSync(home, {mode:0o700});
  const login = join(profile,"auth.json");
  if (statSync(login, {throwIfNoEntry:false})?.isFile()) symlinkSync(login,join(home,"auth.json"));
  return home;
}

function shellLiteral(value:string):string { return "'" + value.replaceAll("'", "'\\''") + "'"; }

function writeReviewHarness(binDir: string, name: "claude" | "codex", executable: string, codexHome: string): void {
  const quoted = shellLiteral(executable);
  const clauses = name === "claude" ? [
    'args=(--safe-mode --strict-mcp-config --no-session-persistence --permission-mode dontAsk --tools "")',
    'while (($#)); do',
    '  case "$1" in',
    '    --allow-dangerously-skip-permissions|--dangerously-skip-permissions) shift ;;',
    '    --permission-mode|--settings) [[ $# -ge 2 ]] || exit 64; shift 2 ;;',
    '    --model|--json-schema|--output-format|--system-prompt) [[ $# -ge 2 ]] || exit 64; args+=("$1" "$2"); shift 2 ;;',
    '    --print|--verbose) args+=("$1"); shift ;;',
    '    -*) exit 64 ;;',
    '    *) [[ $# -eq 1 ]] || exit 64; args+=("--" "$1"); shift ;;',
    '  esac',
    'done',
  ] : [
    `export CODEX_HOME=${shellLiteral(codexHome)}`,
    '[[ "$1" == exec ]] || exit 64; shift',
    `args=(exec --ignore-user-config --ignore-rules --ephemeral --sandbox read-only --disable shell_tool --disable unified_exec --disable shell_snapshot -c 'approval_policy="never"' -c 'web_search="disabled"')`,
    'while (($#)); do',
    '  case "$1" in',
    '    --dangerously-bypass-approvals-and-sandbox) shift ;;',
    '    --model|--color) [[ $# -ge 2 ]] || exit 64; args+=("$1" "$2"); shift 2 ;;',
    '    --output-last-message|--output-schema) [[ $# -ge 2 && "$2" == "$TMPDIR/"* && "$2" != *"/../"* ]] || exit 64; args+=("$1" "$2"); shift 2 ;;',
    '    --skip-git-repo-check|--json|-) args+=("$1"); shift ;;',
    '    *) exit 64 ;;',
    '  esac',
    'done',
  ];
  const script = ["#!/bin/bash", "set -eu", `if [[ "$1" == --version ]]; then exec ${quoted} --version; fi`, ...clauses, "exec " + quoted + ' "${args[@]}"', ""].join("\n");
  writeFileSync(join(binDir, name), script, { mode: 0o700, flag: "wx" });
}

function packagedFusions(
  binary: string,
): { version: string; libraryEntry?: string } | undefined {
  try {
    const entry = realpathSync(binary);
    if (basename(entry) !== "bin.js" || basename(dirname(entry)) !== "dist")
      return undefined;
    const manifest = asRecord(
      JSON.parse(
        readFileSync(join(dirname(entry), "..", "package.json"), "utf8"),
      ),
    );
    if (
      manifest?.name !== "smithers-fusions" ||
      typeof manifest.version !== "string"
    )
      return undefined;
    const declaredBin =
      typeof manifest.bin === "string"
        ? manifest.bin
        : asRecord(manifest.bin)?.["smithers-fusions"];
    const libraryEntry = join(dirname(entry), "index.js");
    const valid =
      typeof declaredBin === "string" &&
      /^([.]\/)?dist\/bin[.]js$/.test(declaredBin) &&
      typeof manifest.main === "string" &&
      /^([.]\/)?dist\/index[.]js$/.test(manifest.main) &&
      statSync(libraryEntry, { throwIfNoEntry: false })?.isFile();
    return valid
      ? { version: manifest.version, libraryEntry }
      : { version: manifest.version };
  } catch {
    return undefined;
  }
}

function committedPanelOutput(
  model: FusionJudgeProvider,
  runId: string,
  row: Record<string, unknown>,
) {
  return {
    model,
    runId,
    nodeId: `panelist-${model}`,
    state: "finished",
    answer: row.answer,
    confidence: row.confidence,
  };
}

function providerFailureReason(message: unknown, code: unknown): string {
  const text = typeof message === "string" ? message : "";
  const reasons: readonly [RegExp,string][] = [
    [/failed to initialize in-process app-server|unable to open database file|attempt to write a readonly database/i,"CLI_RUNTIME_STATE_UNWRITABLE"],
    [/invalid.*(?:response.format|output.schema)|schema.*required.*propert/i,"PROVIDER_SCHEMA_REJECTED"],
    [/not logged in|unauthorized|invalid.authentication|expired.*credentials|refresh.token|authentication failed/i,"PROVIDER_LOGIN_REJECTED"],
    [/rate.limit|insufficient.quota|quota.exceeded/i,"PROVIDER_QUOTA_LIMIT"],
    [/unknown (?:argument|option)|unexpected argument|CLI exited with code 64/i,"CLI_ARGUMENT_REJECTED"],
    [/did not return valid JSON|invalid structured output|expected structured JSON/i,"INVALID_STRUCTURED_OUTPUT"],
    [/timed? out|deadline exceeded/i,"PROVIDER_TIMEOUT"],
    [/network error|failed to send request|stream disconnected/i,"PROVIDER_CONNECTION_FAILED"],
  ];
  for (const [pattern,label] of reasons) if (pattern.test(text)) return label;
  return typeof code === "string" && ["INVALID_OUTPUT","AGENT_ERROR","AGENT_COMMAND_FAILED","COMMAND_FAILED","CLI_EXIT","TASK_TIMEOUT","AUTH_ERROR","RATE_LIMITED"].includes(code) ? code : "";
}

function readFusionReceipts(
  databasePath: string,
  runId: string,
  judge: FusionJudgeProvider,
  exitCode: number,
  processError: string,
): FusionExecutionOutcome {
  const statuses = new Map<string, string>();
  let recordAvailable: boolean;
  const panel: unknown[] = [];
  let judgment: Record<string, unknown> | undefined;
  let answer: unknown;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(databasePath, { readOnly: true });
    const states = db
      .prepare(
        `SELECT n.node_id, n.state, n.last_attempt,
        CASE WHEN json_valid(a.error_json) THEN json_extract(a.error_json,'$.code') END AS error_code,
        CASE WHEN json_valid(a.error_json) THEN substr(json_extract(a.error_json,'$.message'),1,4096) END AS error_message
      FROM _smithers_nodes AS n LEFT JOIN _smithers_attempts AS a
      ON a.run_id=n.run_id AND a.node_id=n.node_id AND a.iteration=n.iteration AND a.attempt=n.last_attempt
      WHERE n.run_id=? AND n.node_id IN ('panelist-claude-code','panelist-codex','judge','synthesize')
      ORDER BY n.iteration ASC`,
      )
      .all(runId);
    for (const state of states) {
      if (
        typeof state.node_id !== "string" ||
        typeof state.state !== "string" ||
        !/^[a-z-]{1,30}$/.test(state.state)
      )
        continue;
      const attempts =
        typeof state.last_attempt === "number"
          ? ` attempt ${String(state.last_attempt)}`
          : "";
      const reason = providerFailureReason(state.error_message,state.error_code);
      statuses.set(state.node_id,state.state + attempts + (reason ? " " + reason : ""));
    }
    const completed = (
      table: "panel_response" | "judgment" | "synthesis",
      nodeId: string,
    ) =>
      db
        ?.prepare(
          `SELECT o.* FROM ${table} AS o JOIN _smithers_nodes AS n ON n.run_id = o.run_id AND n.node_id = o.node_id AND n.iteration = o.iteration WHERE o.run_id = ? AND o.node_id = ? AND n.state = 'finished' ORDER BY o.iteration DESC LIMIT 1`,
        )
        .get(runId, nodeId);
    for (const model of REQUIRED_FUSION_PANEL) {
      const row = completed("panel_response", `panelist-${model}`);
      if (row) panel.push(committedPanelOutput(model, runId, row));
    }
    const row = completed("judgment", "judge");
    if (row) {
      const jsonColumn = (column: unknown): unknown => {
        if (typeof column !== "string") return null;
        try {
          return JSON.parse(column) as unknown;
        } catch {
          return null;
        }
      };
      judgment = {
        consensus: jsonColumn(row.consensus),
        contradictions: jsonColumn(row.contradictions),
        uniqueInsights: jsonColumn(row.unique_insights),
        blindSpots: jsonColumn(row.blind_spots),
        recommendation: row.recommendation,
        confidence: row.confidence,
      };
    }
    answer = completed("synthesis", "synthesize")?.answer;
    recordAvailable = true;
  } catch {
    recordAvailable = false;
  } finally {
    db?.close();
  }
  const verified = validateFuseCliPayload(
    JSON.stringify({ panel, judgment, answer }),
    "",
    0,
    judge,
    runId,
  );
  if (recordAvailable && exitCode === 0 && verified.status === "completed")
    return verified;
  const detail = [
    "panelist-claude-code",
    "panelist-codex",
    "judge",
    "synthesize",
  ]
    .map((node) => node + "=" + (statuses.get(node) ?? "unrecorded"))
    .join(", ");
  const processStatus =
    exitCode === 0
      ? ""
      : processError === "Review cancelled." ||
          processError === "Command exceeded its time limit."
        ? processError
        : `Smithers worker exit ${String(exitCode)}.`;
  const error = [
    verified.error,
    processStatus,
    `Workflow ${runId}: ${detail}. Committed panel outputs: ${String(panel.length)}/2.`,
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 600);
  return { ...verified, status: "failed", error };
}

function writeFusionWorker(
  directory: string,
  packageEntry: string,
  input: {
    runId: string;
    prompt: string;
    judge: FusionJudgeProvider;
    dbPath: string;
  },
) {
  const worker = join(directory, "review.mjs");
  const request = join(directory, "review.json");
  const library = pathToFileURL(packageEntry).href;
  writeFileSync(request, JSON.stringify(input), { mode: 0o600, flag: "wx" });
  writeFileSync(
    worker,
    [
      `import {buildPanel, resolveAgent, fuse} from ${JSON.stringify(library)};`,
      'import {readFileSync} from "node:fs";',
      'const input = JSON.parse(readFileSync(process.argv[2], "utf8"));',
      "const member = () => ({id: input.judge, spec: input.judge, agent: resolveAgent(input.judge)});",
      "try {",
      '  const panel = buildPanel({panel: ["claude-code", "codex"]});',
      "  const run = await fuse({...input, panel, judge: member(), synthesizer: member(), cleanup: false});",
      '  process.exit(run.status === "finished" ? 0 : 1);',
      "} catch { process.exit(1); }",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
  return [worker, request];
}

export async function executeSmithersFusionReview(input: {
  readonly projectName: string;
  readonly scope: FusionDiffScope;
  readonly files: readonly string[];
  readonly diffText: string;
  readonly truncated: boolean;
  readonly judge: FusionJudgeProvider;
  readonly projectRoot?: string;
  readonly runId?: string;
  readonly signal?: AbortSignal;
  readonly options?: FusionAdapterOptions;
}): Promise<FusionExecutionOutcome> {
  if (input.signal?.aborted) return validateFuseCliPayload("", "Review cancelled.", 1, input.judge);
  const capability = await probeFusionCapabilities(input.options);
  if (!capability.available || !capability.binaryPath) {
    const reason = capability.reason ?? "Smithers Fusions is unavailable on this Mac.";
    return {
      status: "failed",
      panelists: REQUIRED_FUSION_PANEL.map((m) => ({
        model: m,
        displayName: providerDisplayName(m),
        status: "failed",
        succeeded: false,
        answer: "",
        error: reason,
      })),
      judge: {
        model: input.judge,
        displayName: providerDisplayName(input.judge),
        status: "failed",
        succeeded: false,
        synthesis: "",
        judgment: null,
        error: reason,
      },
      error: reason,
    };
  }

  if (Buffer.byteLength(input.diffText) > MAX_FUSION_DIFF_BYTES) return validateFuseCliPayload("", "Submitted diff exceeds the review limit.", 1, input.judge);
  const prompt = buildBoundedDiffReviewPrompt({
    projectName: input.projectName,
    scope: input.scope,
    files: input.files,
    diffText: input.diffText,
    truncated: input.truncated,
  });

  const sandboxDir = realpathSync(mkdtempSync(join(tmpdir(), "vibemux-fusion-ro-")));
  try {
    const cwd = join(sandboxDir, "workspace");
    const binDir = join(sandboxDir, "bin");
    mkdirSync(cwd);
    mkdirSync(binDir);
    const env = providerEnv();
    const profilePath = env.CODEX_HOME || join(env.HOME || homedir(),".codex");
    const selectedProfile = existsSync(profilePath) ? realpathSync(profilePath) : profilePath;
    const codexHome = privateCodexHome(sandboxDir, selectedProfile);
    for (const provider of ["claude", "codex"] as const) {
      const binary = resolveProviderBinary(provider, provider === "claude" ? input.options?.claudeBinary : input.options?.codexBinary);
      if (!binary) return validateFuseCliPayload("", `The ${provider} CLI is unavailable.`, 1, input.judge);
      if (provider === "codex" && !input.options?.providerAuthOverride) {
        const auth = await probeSingleProviderAuth("codex",{...env,CODEX_HOME:codexHome},input.options?.probeTimeoutMs ?? DEFAULT_AUTH_PROBE_TIMEOUT_MS,binary);
        if (!auth.authenticated) return validateFuseCliPayload("", "The isolated Codex CLI cannot reuse this profile’s login. A file-backed CLI login is supported; the host credentials were not changed.", 1, input.judge);
      }
      writeReviewHarness(binDir, provider, binary,codexHome);
    }
    env.PATH = [binDir, dirname(process.execPath), env.PATH].join(":");
    env.TMPDIR = sandboxDir;
    const runId = input.runId ?? `fusion-${randomUUID()}`;
    if (!isValidFusionRunId(runId)) throw new FusionAdapterError(400,"INVALID_FUSION_RUN_ID","Invalid review run identifier.");
    const databasePath = join(sandboxDir,"workflow.sqlite");
    let binary = capability.binaryPath;
    const pkg = packagedFusions(binary);
    const libraryEntry = pkg?.version === "0.1.0" ? pkg.libraryEntry : undefined;
    let args: string[];
    if (libraryEntry) {
      args = writeFusionWorker(binDir,libraryEntry,{runId,prompt,judge:input.judge,dbPath:databasePath});
      const bun = findExecutable("bun");
      if (!bun) return validateFuseCliPayload("", "The smithers-fusions package requires Bun.", 1, input.judge);
      binary = bun;
    } else {
      if (!input.options?.providerAuthOverride) return validateFuseCliPayload("", "Installed Fusions package does not expose the supported workflow receipts.", 1, input.judge);
      env.VIBEMUX_FUSION_RUN_ID = runId;
      args = ["fuse", "--panel", REQUIRED_FUSION_PANEL.join(","), "--judge", input.judge, "--format", "json", prompt];
    }
    if (process.platform === "darwin") {
      const profile = [
        "(version 1)", "(allow default)", "(deny file-write*)",
        '(allow file-write* (subpath (param "RUN")) (literal "/dev/null") (literal "/dev/tty"))',
        '(deny file-write* (literal (param "AUTHLINK")))',
        '(deny file-read* (subpath (param "SESSIONS")) (subpath (param "ARCHIVES")))',
        ...(input.projectRoot ? ['(deny file-read-data (subpath (param "REPO")))'] : []),
      ].join(" ");
      args.unshift("-D", `RUN=${sandboxDir}`, "-D",`AUTHLINK=${join(codexHome,"auth.json")}`, "-D",`SESSIONS=${join(selectedProfile,"sessions")}`, "-D",`ARCHIVES=${join(selectedProfile,"archived_sessions")}`, ...(input.projectRoot ? ["-D", `REPO=${realpathSync(input.projectRoot)}`] : []), "-p", profile, binary);
      binary = "/usr/bin/sandbox-exec";
    }
    const result = await execCommand(binary, args, { cwd, env, timeoutMs: input.options?.timeoutMs ?? DEFAULT_FUSION_TIMEOUT_MS, ...(input.signal ? { signal: input.signal } : {}) });
    return libraryEntry ? readFusionReceipts(databasePath,runId,input.judge,result.exitCode,result.stderr)
      : validateFuseCliPayload(result.stdout,result.stderr,result.exitCode,input.judge,runId);
  } finally {
    rmSync(sandboxDir, { recursive: true, force: true });
  }
}
