import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  parseProjectScriptIcon,
  type ProjectScript,
  type ProjectScriptIcon,
  type ProjectScriptSource,
} from "./structuredTypes.ts";

export const MAX_PROJECT_CONFIG_BYTES = 65_536;

const STANDARD_PACKAGE_SCRIPTS: ReadonlyArray<{
  readonly key: string;
  readonly name: string;
  readonly icon: ProjectScriptIcon;
}> = [
  { key: "dev", name: "Dev", icon: "play" },
  { key: "build", name: "Build", icon: "build" },
  { key: "test", name: "Test", icon: "test" },
  { key: "lint", name: "Lint", icon: "lint" },
  { key: "check", name: "Check", icon: "lint" },
  { key: "typecheck", name: "Typecheck", icon: "lint" },
];

/** @throws {never} */
export function normalizeProjectScriptId(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : "script";
}

/** @throws {never} */
export function inferProjectScriptIcon(nameOrId: string, command = ""): ProjectScriptIcon {
  const token = `${nameOrId} ${command}`.toLowerCase();
  if (/\b(test|vitest|jest|pytest|spec)\b/.test(token)) return "test";
  if (/\b(lint|eslint|check|typecheck|tsc|oxlint|fmt|format)\b/.test(token)) return "lint";
  if (/\b(build|compile|bundle|dist)\b/.test(token)) return "build";
  if (/\b(debug|inspect)\b/.test(token)) return "debug";
  if (/\b(setup|configure|install|init|bootstrap|worktree)\b/.test(token)) return "configure";
  return "play";
}

function isSafePreviewUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function readContainedRegularJson(
  canonicalRoot: string,
  fileName: string,
): Record<string, unknown> | null {
  const candidate = join(canonicalRoot, fileName);
  if (!existsSync(candidate)) return null;
  let stat;
  try {
    stat = lstatSync(candidate);
  } catch {
    return null;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) return null;
  if (stat.size <= 0 || stat.size > MAX_PROJECT_CONFIG_BYTES) return null;

  let canonicalFile: string;
  try {
    canonicalFile = realpathSync(candidate);
  } catch {
    return null;
  }
  const rel = relative(canonicalRoot, canonicalFile);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }

  let rawBuffer: Buffer;
  try {
    rawBuffer = readFileSync(canonicalFile);
  } catch {
    return null;
  }
  if (rawBuffer.byteLength > MAX_PROJECT_CONFIG_BYTES) return null;

  try {
    const parsed: unknown = JSON.parse(rawBuffer.toString("utf8"));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function parseScriptEntry(
  raw: unknown,
  source: ProjectScriptSource,
  usedIds: Set<string>,
): ProjectScript | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const command = typeof record.command === "string" ? record.command.trim() : "";
  if (name.length === 0 || command.length === 0) return null;

  const baseId = normalizeProjectScriptId(
    typeof record.id === "string" && record.id.trim().length > 0 ? record.id : name,
  );
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId.slice(0, 44)}-${String(suffix)}`;
    suffix += 1;
  }
  usedIds.add(id);

  const icon =
    parseProjectScriptIcon(record.icon) ?? inferProjectScriptIcon(name, command);
  const previewUrl = isSafePreviewUrl(record.previewUrl);

  return {
    id,
    name,
    command,
    icon,
    source,
    ...(record.runOnWorktreeCreate === true ? { runOnWorktreeCreate: true } : {}),
    ...(record.async === true ? { async: true } : {}),
    ...(record.stopOnSettle === true ? { stopOnSettle: true } : {}),
    ...(previewUrl !== undefined ? { previewUrl } : {}),
    ...(record.autoOpenPreview === true ? { autoOpenPreview: true } : {}),
  };
}

function detectPackageRunnerPrefix(canonicalRoot: string): string {
  if (existsSync(join(canonicalRoot, "pnpm-lock.yaml"))) return "pnpm run";
  if (
    existsSync(join(canonicalRoot, "bun.lock")) ||
    existsSync(join(canonicalRoot, "bun.lockb"))
  ) {
    return "bun run";
  }
  if (existsSync(join(canonicalRoot, "yarn.lock"))) return "yarn";
  return "npm run";
}

function loadConfigFileScripts(
  canonicalRoot: string,
  usedIds: Set<string>,
): ProjectScript[] {
  const sources: ReadonlyArray<{
    readonly fileName: string;
    readonly source: ProjectScriptSource;
  }> = [
    { fileName: "vibemux.json", source: "vibemux_json" },
    { fileName: "t3.json", source: "t3_json" },
  ];

  for (const candidate of sources) {
    const config = readContainedRegularJson(canonicalRoot, candidate.fileName);
    if (!config || !Array.isArray(config.scripts)) continue;
    const scripts: ProjectScript[] = [];
    for (const entry of config.scripts) {
      const parsed = parseScriptEntry(entry, candidate.source, usedIds);
      if (parsed !== null) {
        scripts.push(parsed);
      }
    }
    return scripts;
  }
  return [];
}

function loadPackageJsonScripts(
  canonicalRoot: string,
  usedIds: Set<string>,
): ProjectScript[] {
  const pkg = readContainedRegularJson(canonicalRoot, "package.json");
  if (!pkg || typeof pkg.scripts !== "object" || pkg.scripts === null || Array.isArray(pkg.scripts)) {
    return [];
  }
  const scriptsMap = pkg.scripts as Record<string, unknown>;
  const runnerPrefix = detectPackageRunnerPrefix(canonicalRoot);
  const discovered: ProjectScript[] = [];

  for (const spec of STANDARD_PACKAGE_SCRIPTS) {
    const rawCmd = scriptsMap[spec.key];
    if (typeof rawCmd !== "string" || rawCmd.trim().length === 0) continue;
    if (usedIds.has(spec.key)) continue;
    usedIds.add(spec.key);
    discovered.push({
      id: spec.key,
      name: spec.name,
      command: `${runnerPrefix} ${spec.key}`,
      icon: spec.icon,
      source: "package_json",
    });
  }
  return discovered;
}

function sanitizeOverride(override: ProjectScript): ProjectScript | null {
  const id = normalizeProjectScriptId(override.id);
  const name = override.name.trim();
  const command = override.command.trim();
  if (name.length === 0 || command.length === 0) return null;
  const icon = parseProjectScriptIcon(override.icon) ?? inferProjectScriptIcon(name, command);
  const previewUrl = isSafePreviewUrl(override.previewUrl);
  return {
    id,
    name,
    command,
    icon,
    source: override.source ?? "override",
    ...(override.runOnWorktreeCreate === true ? { runOnWorktreeCreate: true } : {}),
    ...(override.async === true ? { async: true } : {}),
    ...(override.stopOnSettle === true ? { stopOnSettle: true } : {}),
    ...(previewUrl !== undefined ? { previewUrl } : {}),
    ...(override.autoOpenPreview === true ? { autoOpenPreview: true } : {}),
  };
}

export function loadProjectScripts(
  projectRoot: string,
  savedOverrides?: readonly ProjectScript[],
): readonly ProjectScript[] {
  const merged: ProjectScript[] = [];
  const usedIds = new Set<string>();

  if (projectRoot.trim().length > 0 && existsSync(projectRoot)) {
    let canonicalRoot: string | null = null;
    try {
      const rootStat = lstatSync(projectRoot);
      if (rootStat.isDirectory() || rootStat.isSymbolicLink()) {
        canonicalRoot = realpathSync(projectRoot);
      }
    } catch {
      canonicalRoot = null;
    }

    if (canonicalRoot !== null) {
      merged.push(...loadConfigFileScripts(canonicalRoot, usedIds));
      merged.push(...loadPackageJsonScripts(canonicalRoot, usedIds));
    }
  }

  if (savedOverrides && savedOverrides.length > 0) {
    const indexById = new Map<string, number>();
    for (let i = 0; i < merged.length; i++) {
      const script = merged[i];
      if (script) indexById.set(script.id, i);
    }
    for (const rawOverride of savedOverrides) {
      const clean = sanitizeOverride(rawOverride);
      if (clean === null) continue;
      const existingIndex = indexById.get(clean.id);
      if (existingIndex !== undefined) {
        merged[existingIndex] = clean;
      } else {
        indexById.set(clean.id, merged.length);
        merged.push(clean);
      }
    }
  }

  return merged;
}
