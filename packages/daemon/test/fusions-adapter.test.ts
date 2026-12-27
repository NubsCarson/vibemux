// spec/core/bridge.md, "Opt-in project-scoped Review with Claude + Codex via Smithers Fusions under a disposable read-only diff context"
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { executeSmithersFusionReview, extractProjectDiff, probeFusionCapabilities, resolveFusionBinary } from "../src/fusions.ts";

const roots: string[] = [];
function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "vibemux-adapter-test-"));
  roots.push(directory);
  return directory;
}

function executable(dir: string, name: string, body: string) {
  const file = join(dir, name);
  writeFileSync(file, "#!" + process.execPath + "\n" + body);
  chmodSync(file, 0o700);
  return file;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of roots.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('Fusions adapter (spec/core/bridge.md, "Opt-in project-scoped Review with Claude + Codex via Smithers Fusions under a disposable read-only diff context")', () => {
  it("binds initial commits and large working diffs to the full project-scoped snapshot", async () => {
    const dir = temporaryDirectory();
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
    git("init", "-q");
    writeFileSync(join(dir, "one"), "first\n");
    git("add", "one");
    expect((await extractProjectDiff(dir, "working_tree")).diffText).toContain("+first");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "first");
    expect((await extractProjectDiff(dir, "last_commit")).diffText).toContain("+first");
    const prefix = "x\n".repeat(36_000);
    writeFileSync(join(dir, "one"), prefix + "one\n");
    const first = await extractProjectDiff(dir, "working_tree");
    writeFileSync(join(dir, "one"), prefix + "two\n");
    const second = await extractProjectDiff(dir, "working_tree");
    expect(first.preview.truncated).toBe(true);
    expect(Buffer.byteLength(first.diffText)).toBeLessThanOrEqual(65_536);
    expect(second.diffText.split("@@").at(-1)).toBe(first.diffText.split("@@").at(-1));
    expect(second.preview.diffHash).not.toBe(first.preview.diffHash);
  });

  it("distinguishes a signed-out CLI profile from an inconclusive login probe", async () => {
    const dir = temporaryDirectory();
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "package.json"),JSON.stringify({name:"smithers-fusions",version:"0.1.0",bin:{"smithers-fusions":"./dist/bin.js"},main:"./dist/index.js"}));
    writeFileSync(join(dir, "dist", "index.js"), "export {};");
    const fusions = executable(join(dir, "dist"), "bin.js", 'console.log(process.argv.includes("--version") ? "0.1.0" : "--panel --judge --format");');
    const claude = executable(dir, "claude.cjs", 'console.log(JSON.stringify({loggedIn:false})); process.exitCode=1;');
    const codex = executable(dir, "codex.cjs", 'console.log("Could not reach status service"); process.exitCode=1;');
    const result = await probeFusionCapabilities({ fusionsBinary: fusions, claudeBinary: claude, codexBinary: codex, skipCapabilityCache: true });
    expect(result.status).toBe("providers_unavailable");
    expect(result.providers.map((provider) => provider.authState)).toEqual(["signed_out", "unknown"]);
  });

  it("keeps the official installation ready through cold concurrent auth checks and retries an indeterminate login", {timeout: 15_000}, async () => {
    const dir = temporaryDirectory();
    const dist = join(dir, "dist");
    mkdirSync(dist);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "smithers-fusions",
        version: "0.1.0",
        bin: { "smithers-fusions": "./dist/bin.js" },
        main: "./dist/index.js",
      }),
    );
    writeFileSync(join(dist, "index.js"), "export {};");
    const binaryCalls = join(dir, "binary-calls");
    const fusions = executable(
      dist,
      "bin.js",
      `require("node:fs").appendFileSync(${JSON.stringify(binaryCalls)},"unexpected");process.exit(1);`,
    );
    const shell = (name: string, source: string) => {
      const path = join(dir, name);
      writeFileSync(path, "#!/bin/sh\n" + source, { mode: 0o700 });
      return path;
    };
    const ready = join(dir, "ready");
    const calls = join(dir, "auth-calls");
    writeFileSync(calls, "");
    const claude = shell(
      "claude",
      `echo c >> "${calls}"
if [ ! -f "${ready}" ]; then /bin/sleep 10; fi
printf '%s\\n' '{"loggedIn":true}'`,
    );
    const codex = shell("codex", "echo 'Logged in using ChatGPT'");
    const options = {
      fusionsBinary: fusions,
      claudeBinary: claude,
      codexBinary: codex,
      probeTimeoutMs: 3000,
    };
    const [cold, concurrent] = await Promise.all([
      probeFusionCapabilities(options),
      probeFusionCapabilities(options),
    ]);
    expect(cold).toEqual(concurrent);
    expect(cold).toMatchObject({
      version: "0.1.0",
      status: "providers_unavailable",
    });
    expect(cold.providers[0]?.authState).toBe("unknown");
    expect(cold.providers[0]?.detail).toContain("timed out");
    const coldInvocations = readFileSync(calls, "utf8");
    expect(["", "c\n"]).toContain(coldInvocations);
    writeFileSync(ready, "");
    const advance = Date.now() + 1500;
    const clock = vi.spyOn(Date, "now").mockReturnValue(advance);
    try {
      const [retried, simultaneousRetry] = await Promise.all([probeFusionCapabilities(options), probeFusionCapabilities(options)]);
      expect(retried).toEqual(simultaneousRetry);
      expect(retried).toMatchObject({
        version: "0.1.0",
        status: "ready",
      });
      expect(readFileSync(calls, "utf8")).toBe(coldInvocations + "c\n");
      expect(existsSync(binaryCalls)).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("Fusions adapter optional host smithers-fusions CLI integration", () => {
  const binary = resolveFusionBinary();
  it.skipIf(!binary)("invokes the upstream CLI with private temp storage and restrictions on both harnesses", async () => {
    if (!binary) throw new Error("smithers-fusions is unavailable");
    const dir = temporaryDirectory();
    vi.stubEnv("SMITHERS_HOME", temporaryDirectory());
    const codexProfile = temporaryDirectory();
    writeFileSync(join(codexProfile,"auth.json"),"fixture credential marker",{mode:0o600});
    mkdirSync(join(codexProfile,"sessions"));
    writeFileSync(join(codexProfile,"sessions","history-fixture"),"synthetic history");
    vi.stubEnv("CODEX_HOME",codexProfile);
    vi.stubEnv("CLAUDE_CONFIG_DIR", temporaryDirectory());
    const file = join(dir, "project-file");
    writeFileSync(file, "original");
    const providerSource = `
      const fs=require("node:fs");
      const args=process.argv.slice(2);
      if (args.includes("--version")) { console.log("1.0.0"); process.exit(0); }
      if (args.includes("status")) { console.log(provider === "codex" ? "Logged in using ChatGPT" : '{"loggedIn":true}'); process.exit(0); }
      if (provider === "codex") {
        const path=require("node:path");
        if (process.env.CODEX_HOME === ${JSON.stringify(codexProfile)} || !fs.lstatSync(path.join(process.env.CODEX_HOME,"auth.json")).isSymbolicLink()) process.exit(74);
        fs.writeFileSync(path.join(process.env.CODEX_HOME,"fixture-runtime-state"),"ok");
        if (process.platform === "darwin") {
          try { fs.closeSync(fs.openSync(path.join(process.env.CODEX_HOME,"auth.json"),"r+")); process.exit(75); } catch {}
          try { fs.unlinkSync(path.join(process.env.CODEX_HOME,"auth.json")); process.exit(76); } catch {}
          try { fs.readFileSync(path.join(${JSON.stringify(codexProfile)},"sessions","history-fixture")); process.exit(77); } catch {}
        }
      }
      if (args.some(a=>a.includes("bypass") || a.includes("dangerously")) || !(provider === "claude-code" ? args[args.indexOf("--tools")+1] === "" && args.includes("--strict-mcp-config") : args.includes("read-only") && args.includes("--ignore-user-config"))) process.exit(71);
      if (process.platform === "darwin") {
        try { fs.writeFileSync(${JSON.stringify(file)}, "changed"); process.exit(72); } catch {}
        try { fs.readFileSync(${JSON.stringify(file)}); process.exit(73); } catch {}
      }
      const prompt=provider === "codex" ? fs.readFileSync(0,"utf8") : args.at(-1);
      if (prompt.includes("Fixture rejects judge") && prompt.includes("You are judging a model fusion panel.")) process.exit(69);
      if (prompt.includes("Fixture rejects panelist") && provider === "codex" && prompt.includes("Role: codex")) {
        process.stderr.write("Error: failed to initialize in-process app-server client: Operation not permitted (os error 1) [private_fixture_diagnostic]");
        process.exit(79);
      }
      const answer=prompt.includes("Synthesize the judged panel") ? {answer:"Combined fixture reviews",caveats:[]} :
        prompt.includes("You are judging a model fusion panel.") ? {consensus:["fixture"],contradictions:[],uniqueInsights:[],blindSpots:[],recommendation:"Looks good",confidence:"high"} :
        {model:prompt.includes("Fixture rejects panelist") ? "codex" : "Unknown model (0.0)",answer:"Fixture answer from "+provider,confidence:"high"};
      if (provider === "codex") fs.writeFileSync(args[args.indexOf("--output-last-message")+1],JSON.stringify(answer));
      else console.log(JSON.stringify({type:"result",subtype:"success",result:JSON.stringify(answer),is_error:false}));
    `;
    const tools = temporaryDirectory();
    const claude = executable(tools, "claude.cjs", 'const provider="claude-code";\n' + providerSource);
    const codex = executable(tools, "codex.cjs", 'const provider="codex";\n' + providerSource);
    const review = (projectName: string, judge: "claude-code" | "codex") => executeSmithersFusionReview({
      projectName, projectRoot: dir, scope: "staged", files: ["project-file"], diffText: "+synthetic\n", truncated: false, judge,
      options: { fusionsBinary: binary, claudeBinary: claude, codexBinary: codex, skipCapabilityCache: true, timeoutMs: 25_000 },
    });
    const result = await review("Fixture", "claude-code");
    expect({ error: result.error, judgment: result.judge.judgment, synthesis: result.judge.synthesis }).toMatchObject({error:null,judgment:{recommendation:"Looks good"},synthesis:"Combined fixture reviews"});
    expect(result.panelists.map((p) => [p.model,p.answer])).toEqual([["claude-code","Fixture answer from claude-code"],["codex","Fixture answer from codex"]]);
    expect(result.judge.synthesis).toBe("Combined fixture reviews");
    const failed = await review("Fixture rejects judge", "codex");
    expect(failed).toMatchObject({status:"failed",judge:{model:"codex",succeeded:false}});
    expect(failed.panelists.every((panelist) => panelist.succeeded)).toBe(true);
    const missing = await review("Fixture rejects panelist", "claude-code");
    expect(missing.status).toBe("failed");
    expect(missing.panelists.map((panelist)=>[panelist.model,panelist.succeeded,panelist.answer])).toEqual([
      ["claude-code",true,"Fixture answer from claude-code"], ["codex",false,""]
    ]);
    expect(missing.judge.succeeded).toBe(true);
    expect(missing.error).toMatch(/panelist-codex=failed.*CLI_RUNTIME_STATE_UNWRITABLE.*Committed panel outputs: 1\/2/);
    expect(missing.error).not.toContain("private_fixture_diagnostic");
    expect(readFileSync(file, "utf8")).toBe("original");
  }, 45_000);
});
