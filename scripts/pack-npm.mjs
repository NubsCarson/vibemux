import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const outDir = path.join(repoRoot, ".cache", "npm-pack");
const pnpmBin = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const buildFilters = ["@vibemux/core", "@vibemux/daemon"];
const packFilters = ["@vibemux/core", "@vibemux/daemon", "@repo/cli"];
const forbiddenEntryPatterns = [/(?:^|\/)\.env(?:\.|$)/i, /(?:^|\/)admin\.token$/i, /(?:^|\/)\.git\//i, /\.tgz$/i];

function runPnpm(args, cwd) {
  return execFileSync(pnpmBin, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function listTarEntries(tgzPath) {
  const output = execFileSync("tar", ["-tzf", tgzPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function assertCleanRootTarballs() {
  const rootEntries = fs.readdirSync(repoRoot);
  const stray = rootEntries.filter((name) => name.endsWith(".tgz"));
  if (stray.length > 0) {
    throw new Error(`Stray tarball(s) found in repo root: ${stray.join(", ")}`);
  }
}

function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  for (const filter of buildFilters) {
    runPnpm(["--filter", filter, "build"], repoRoot);
  }

  const packed = [];
  for (const filter of packFilters) {
    const rawOut = runPnpm(["--filter", filter, "pack", "--pack-destination", outDir], repoRoot).trim();
    const lines = rawOut
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const tgzLine = [...lines].reverse().find((line) => line.endsWith(".tgz"));
    if (!tgzLine) {
      throw new Error(`pnpm pack for ${filter} did not emit a .tgz path`);
    }
    const tgzPath = path.isAbsolute(tgzLine) ? tgzLine : path.resolve(outDir, path.basename(tgzLine));
    if (!fs.existsSync(tgzPath)) {
      throw new Error(`Packed tarball missing on disk: ${tgzPath}`);
    }
    const entries = listTarEntries(tgzPath);
    for (const entry of entries) {
      if (forbiddenEntryPatterns.some((pattern) => pattern.test(entry))) {
        throw new Error(`Forbidden file "${entry}" found in ${path.basename(tgzPath)}`);
      }
    }
    const stat = fs.statSync(tgzPath);
    packed.push({
      package: filter,
      file: path.relative(repoRoot, tgzPath),
      bytes: stat.size,
      entries: entries.length,
    });
  }

  assertCleanRootTarballs();

  const summary = {
    ok: true,
    outputDir: path.relative(repoRoot, outDir),
    packages: packed,
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main();
