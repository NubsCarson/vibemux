// spec/core/resume.md, "Story: Authenticate, store, clear, and safely execute per-pane OSC 7577 program resume records"
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { validResumeExecution } from "@vibemux/core";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  DecReplyDecoder,
  OSC7577_MAX_ARGS,
  OSC7577_MAX_REPORT_BYTES,
  OSC7577_TOKEN_ENV,
  Osc7577SessionTracker,
  Osc7577StreamParser,
  Osc7577TokenVault,
  PtyHolder,
  RexBridge,
  computeOsc7577Mac,
  createDefaultResumeTrustPolicy,
  decodeOsc7577Base64,
  encodeOsc7577Report,
  escapeDisplayCommand,
  evaluateResumeTrust,
  generateOsc7577Token,
  handleMcpJsonRpc,
  isValidOsc7577Token,
  loadResumeTrustPolicy,
  redactOsc7577Token,
  resolveDefaultResumeRulesPath,
  sanitizePtyEnv,
  saveResumeTrustPolicy,
  startDaemonServer,
  verifyOsc7577Mac,
  verifyOsc7577MacWithSecret,
  withOsc7577PtyEnv,
  type RexCommandRunner,
  type RunningDaemonServer,
} from "../src/index.vibe";

const tempDirs: string[] = [];
const servers: RunningDaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function waitForCondition(check: () => Promise<boolean>, timeoutMs = 4000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await Effect.runPromise(Effect.sleep(Duration.millis(40)));
  }
  return false;
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("OSC 7577 Egress Token & Plain SHA-256 MAC", () => {
  it("generates CSPRNG 32-char URL-safe tokens, verifies official spec MAC vectors, and never leaks tokens", () => {
    const t1 = generateOsc7577Token();
    const t2 = generateOsc7577Token();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBe(32);
    expect(isValidOsc7577Token(t1)).toBe(true);
    expect(isValidOsc7577Token("short")).toBe(false);
    expect(isValidOsc7577Token("bad+char/not-url-safe-at-all!!")).toBe(false);

    const specToken = "dummy-token-replace-me";
    const nvimBody =
      "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt";
    const nvimMac = "9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b";
    expect(computeOsc7577Mac(nvimBody, specToken)).toBe(nvimMac);
    expect(verifyOsc7577Mac(nvimBody, nvimMac, specToken)).toBe(true);
    expect(verifyOsc7577Mac(nvimBody, nvimMac.toUpperCase(), specToken)).toBe(false);
    expect(verifyOsc7577Mac(nvimBody, "0".repeat(64), specToken)).toBe(false);

    const clearBody = "pid=74877:time=1795543200:clear=1";
    const clearMac = "c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93";
    expect(computeOsc7577Mac(clearBody, specToken)).toBe(clearMac);

    const lazygitBody = "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==";
    const lazygitMac = "35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1";
    expect(computeOsc7577Mac(lazygitBody, specToken)).toBe(lazygitMac);

    const vault = new Osc7577TokenVault();
    const minted = vault.mint("sess-a");
    expect(vault.has("sess-a")).toBe(true);
    expect(vault.redacted("sess-a")).toBe("osc7577:redacted");
    expect(JSON.stringify(vault)).not.toContain(minted);
    expect(inspect(vault)).not.toContain(minted);
    expect(vault.verify("sess-a", "pid=1:time=2:clear=1", computeOsc7577Mac("pid=1:time=2:clear=1", minted))).toBe(true);
    const secretToken = vault.mintSecret("sess-secret");
    expect(redactOsc7577Token(secretToken)).toBe("osc7577:redacted");
    const macViaEgress = withOsc7577PtyEnv(secretToken, ({ OSC7577_TOKEN }) =>
      computeOsc7577Mac("pid=9:time=10:clear=1", OSC7577_TOKEN),
    );
    expect(verifyOsc7577MacWithSecret("pid=9:time=10:clear=1", macViaEgress, secretToken)).toBe(true);
    expect(vault.verify("sess-secret", "pid=9:time=10:clear=1", macViaEgress)).toBe(true);
    vault.revoke("sess-a");
    expect(vault.has("sess-a")).toBe(false);
    expect(vault.redacted("sess-a")).toBeNull();
    expect(vault.verify("sess-a", "pid=1:time=2:clear=1", computeOsc7577Mac("pid=1:time=2:clear=1", minted))).toBe(false);

    const sanitizedEnv = sanitizePtyEnv(
      { PATH: "/usr/bin", [OSC7577_TOKEN_ENV]: "leaked-parent-token-value-123456" },
      "shell",
      undefined,
      "s1",
      "p1",
      { [OSC7577_TOKEN_ENV]: "leaked-extra-token-value-123456" },
    );
    expect(sanitizedEnv[OSC7577_TOKEN_ENV]).toBeUndefined();
  });
});

describe("OSC 7577 Streaming Parser & Strict Spec Validation", () => {
  it("extracts chunked OSC 7577 alongside OSC 7501 without corruption and ignores oversized/cut-short/? reports", () => {
    const parser = new Osc7577StreamParser();
    const token = generateOsc7577Token();
    const nowSec = 1_795_543_200;
    const reportSt = encodeOsc7577Report({
      pid: 74877,
      time: nowSec,
      argv: ["claude", "--resume", "015d3962-6f9e-45c3-92bc-c7cef5068215"],
      token,
      terminator: "st",
    });
    const reportBel = encodeOsc7577Report({
      pid: 74877,
      time: nowSec,
      clear: true,
      token,
      terminator: "bel",
    });
    const osc7501 = "\x1b]7501;state=working:title=dGVzdA==\x1b\\";
    const query7577 = "\x1b]7577;?\x1b\\";
    const oversized = `\x1b]7577;pid=1:time=${String(nowSec)}:argv=${"A".repeat(OSC7577_MAX_REPORT_BYTES + 128)}:mac=${"a".repeat(64)}\x1b\\`;
    const stream = `hello${osc7501}${reportSt}mid${query7577}${oversized}${reportBel}world`;

    let visible = "";
    const extracted: { readonly body: string; readonly totalBytes: number }[] = [];
    for (let i = 0; i < stream.length; i += 2) {
      const res = parser.feed(stream.slice(i, i + 2));
      visible += res.text;
      extracted.push(...res.reports);
    }
    expect(visible).toBe(`hello${osc7501}midworld`);
    expect(extracted).toHaveLength(3);
    expect(extracted[1]?.body).toBe("?");

    const cutShort = parser.feed("\x1b]7577;pid=1:time=123:clear=1");
    expect(cutShort.reports).toHaveLength(0);
    expect(parser.flush()).toBe("");

    const dec = new DecReplyDecoder();
    expect(dec.feed("\x1b]7577;?\x1b\\")).toEqual([]);
    expect(dec.feed("\x1b]7501;?\x1b\\")).toEqual(["\x1b]7501;ok\x1b\\"]);
  });

  it("enforces exact ignore vs reject semantics, monotonic clock window, base64/UTF-8/control chars, need, and RIS non-interference", () => {
    let clockSec = 1_795_543_200;
    const token = generateOsc7577Token();
    const tracker = new Osc7577SessionTracker({ nowSeconds: () => clockSec, nowMs: () => clockSec * 1000 });
    const sign = (bodyBeforeMac: string): string => `${bodyBeforeMac}:mac=${computeOsc7577Mac(bodyBeforeMac, token)}`;

    expect(tracker.ingestReport("s1", "?", token)).toEqual({ action: "ignored", reason: "reserved_query" });

    const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
    const validBody = sign(`pid=500:time=${String(clockSec)}:argv=${b64("claude")},${b64("--resume")},${b64("sess-1")}:cwd=${b64("/tmp/proj")}:future=ok`);
    const stored = tracker.ingestReport("s1", validBody, token);
    expect(stored.action).toBe("stored");
    expect(tracker.getRecord("s1")?.argv).toEqual(["claude", "--resume", "sess-1"]);
    expect(tracker.getRecord("s1")?.cwd).toBe("/tmp/proj");

    const wrongMac = tracker.ingestReport("s1", `pid=500:time=${String(clockSec)}:clear=1:mac=${"0".repeat(64)}`, token);
    expect(wrongMac.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const noMac = tracker.ingestReport("s1", `pid=500:time=${String(clockSec)}:clear=1`, token);
    expect(noMac.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const macNotLast = tracker.ingestReport("s1", `mac=${"a".repeat(64)}:pid=500:time=${String(clockSec)}:clear=1`, token);
    expect(macNotLast.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const staleTime = tracker.ingestReport("s1", sign(`pid=500:time=${String(clockSec - 61)}:clear=1`), token);
    expect(staleTime.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const futureTime = tracker.ingestReport("s1", sign(`pid=500:time=${String(clockSec + 61)}:clear=1`), token);
    expect(futureTime.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const missingTime = tracker.ingestReport("s1", sign(`pid=500:argv=${b64("claude")}`), token);
    expect(missingTime.action).toBe("ignored");
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    clockSec += 10;
    const earlierMonotonic = tracker.ingestReport("s1", sign(`pid=500:time=${String(clockSec - 15)}:clear=1`), token);
    expect(earlierMonotonic.action).toBe("ignored");
    if (earlierMonotonic.action === "ignored") {
      expect(earlierMonotonic.reason).toBe("time_not_monotonic");
    }
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const sameTimeAllowed = tracker.ingestReport(
      "s1",
      sign(`pid=500:time=${String(clockSec - 10)}:argv=${b64("codex")},${b64("resume")},${b64("abc-123")}`),
      token,
    );
    expect(sameTimeAllowed.action).toBe("stored");
    expect(tracker.getRecord("s1")?.argv).toEqual(["codex", "resume", "abc-123"]);

    const seedRecord = () => {
      const r = tracker.ingestReport("s1", sign(`pid=500:time=${String(clockSec)}:argv=${b64("claude")},${b64("--resume")},${b64("ok")}`), token);
      expect(r.action).toBe("stored");
      expect(tracker.getRecord("s1")).not.toBeNull();
    };

    const rejectCases: readonly string[] = [
      `pid=500:time=${String(clockSec)}:brokenpair:argv=${b64("claude")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude")}:argv=${b64("codex")}`,
      `pid=500:time=${String(clockSec)}:argv=***not-base64***`,
      `pid=500:time=${String(clockSec)}:argv=abc=`,
      `pid=500:time=${String(clockSec)}:argv=//4=`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude\nline2")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude\u0085x")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude")}:clear=1`,
      `pid=500:time=${String(clockSec)}`,
      `pid=500:time=${String(clockSec)}:argv=`,
      `pid=500:time=${String(clockSec)}:argv=,${b64("x")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("./run.sh")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("-claude")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude")}:cwd=${b64("relative/dir")}`,
      `pid=500:time=${String(clockSec)}:argv=${b64("claude")}:need=later`,
      `pid=500:time=${String(clockSec)}:argv=${Array.from({ length: OSC7577_MAX_ARGS + 1 }, () => b64("a")).join(",")}`,
    ];

    for (const badBody of rejectCases) {
      seedRecord();
      const outcome = tracker.ingestReport("s1", sign(badBody), token);
      expect(outcome.action, `Expected reject for ${badBody}`).toBe("rejected");
      if (outcome.action === "rejected") {
        expect(outcome.removedRecords).toBe(1);
      }
      expect(tracker.getRecord("s1")).toBeNull();
    }

    expect(decodeOsc7577Base64("bnZpbQ", false)).toBe("nvim");
    expect(decodeOsc7577Base64("", true)).toBe("");
    expect(decodeOsc7577Base64("", false)).toBeNull();

    seedRecord();
    const parser = new Osc7577StreamParser();
    const unauthEscapes = "\x1bc\x1b[!p\x1b[2J\x1b[?1049h\x1b]133;A\x07";
    expect(parser.feed(unauthEscapes).reports).toHaveLength(0);
    expect(tracker.getRecord("s1")?.pid).toBe(500);

    const cleared = tracker.ingestReport("s1", sign(`pid=500:time=${String(clockSec)}:clear=1`), token);
    expect(cleared).toEqual({ action: "cleared", pid: 500, removedRecords: 1 });
    expect(tracker.getRecord("s1")).toBeNull();

    const bidiEscaped = escapeDisplayCommand(["claude", "--resume", "abc\u202edef"]);
    expect(bidiEscaped).toContain("\\u202e");
    expect(bidiEscaped).not.toContain("\u202e");
  });
});

describe("OSC 7577 Trust Rules, Safe Flag Filtering & Root Refusal", () => {
  it("filters claude/codex/pi/gemini flags, enforces dir allowlists & root refusal, and persists 0o600 rules", () => {
    const dataDir = makeTempDir("vibemux-resume-rules-");
    const projectDir = makeTempDir("vibemux-resume-proj-");
    const outsideDir = makeTempDir("vibemux-resume-outside-");

    const policy = createDefaultResumeTrustPolicy();
    const savedPath = saveResumeTrustPolicy(policy, dataDir);
    expect(savedPath).toBe(resolveDefaultResumeRulesPath(dataDir));
    expect(statSync(savedPath).mode & 0o777).toBe(0o600);
    expect(loadResumeTrustPolicy(dataDir).trustMode).toBe("allow-dir");

    const makeRecord = (argv: readonly string[], cwd = projectDir) => ({
      pid: 1001,
      time: 1_795_543_200,
      argv,
      cwd,
      receivedAt: 1_795_543_200_000,
      safeDisplayCommand: escapeDisplayCommand(argv),
    });

    const claudeEval = evaluateResumeTrust(
      makeRecord([
        "claude",
        "--resume",
        "015d3962-6f9e-45c3-92bc-c7cef5068215",
        "--model",
        "opus",
        "--permission-mode",
        "acceptEdits",
        "--dangerously-skip-permissions",
        "--continue",
        "--print",
        "fix the tests",
      ]),
      policy,
      [projectDir],
      { isElevated: false },
    );
    expect(claudeEval.trusted).toBe(true);
    expect(claudeEval.executionPlan).toBeDefined();
    expect(claudeEval.executionPlan ? validResumeExecution(claudeEval.executionPlan) : false).toBe(true);
    expect(claudeEval.filteredArgv).toEqual([
      "claude",
      "--resume",
      "015d3962-6f9e-45c3-92bc-c7cef5068215",
      "--model",
      "opus",
      "--permission-mode",
      "acceptEdits",
      "--dangerously-skip-permissions",
    ]);

    const claudeUnknownFlag = evaluateResumeTrust(
      makeRecord(["claude", "--resume", "sess-1", "--evil-unlisted-flag"]),
      policy,
      [projectDir],
      { isElevated: false },
    );
    expect(claudeUnknownFlag.trusted).toBe(false);
    expect(claudeUnknownFlag.reason).toBe("flag_not_listed");

    const codexOk = evaluateResumeTrust(
      makeRecord(["/opt/homebrew/bin/codex", "resume", "015d3962-6f9e-45c3-92bc-c7cef5068215"]),
      policy,
      [projectDir],
      { isElevated: false },
    );
    expect(codexOk.trusted).toBe(true);
    expect(codexOk.filteredArgv).toEqual(["/opt/homebrew/bin/codex", "resume", "015d3962-6f9e-45c3-92bc-c7cef5068215"]);

    const codexExtra = evaluateResumeTrust(
      makeRecord(["codex", "resume", "sess-1", "--unexpected"]),
      policy,
      [projectDir],
      { isElevated: false },
    );
    expect(codexExtra.trusted).toBe(false);
    expect(codexExtra.reason).toBe("flags_differ");

    const piOk = evaluateResumeTrust(makeRecord(["pi", "--session", "pi-sess-99"]), policy, [projectDir], { isElevated: false });
    expect(piOk.trusted).toBe(true);
    expect(piOk.filteredArgv).toEqual(["pi", "--session", "pi-sess-99"]);

    const outsideEval = evaluateResumeTrust(
      makeRecord(["pi", "--session", "pi-sess-99"], outsideDir),
      policy,
      [projectDir],
      { isElevated: false },
    );
    expect(outsideEval.trusted).toBe(false);
    expect(outsideEval.reason).toBe("dir_not_allowed");

    const rootRefused = evaluateResumeTrust(
      makeRecord(["pi", "--session", "pi-sess-99"]),
      policy,
      [projectDir],
      { isElevated: true },
    );
    expect(rootRefused.trusted).toBe(false);
    expect(rootRefused.reason).toBe("elevated_refused");

    const rootOptIn = evaluateResumeTrust(
      makeRecord(["pi", "--session", "pi-sess-99"]),
      { ...policy, allowElevatedOptIn: true },
      [projectDir],
      { isElevated: true },
    );
    expect(rootOptIn.trusted).toBe(true);
  });
});

describe("Optional RexBridge (Standalone Safe + Mocked CLI)", () => {
  it("gracefully degrades when rex is absent or server is stopped, and executes safe execFile calls when mocked", async () => {
    const absent = new RexBridge({ binaryPath: null });
    expect(await absent.getStatus()).toEqual({ available: false, running: false, binaryPath: null });
    expect(await absent.listSessions()).toEqual({ available: false, running: false, binaryPath: null, sessions: [] });
    expect((await absent.captureBlock("blk-1")).available).toBe(false);

    const stopped = new RexBridge({
      binaryPath: "/mock/bin/rex",
      runner: () => Promise.resolve({ stdout: "", stderr: "server not running", exitCode: 1 }),
    });
    const stoppedStatus = await stopped.getStatus();
    expect(stoppedStatus.available).toBe(true);
    expect(stoppedStatus.running).toBe(false);

    const calls: { readonly bin: string; readonly args: readonly string[] }[] = [];
    const mockRunner: RexCommandRunner = (bin, args) => {
      calls.push({ bin, args });
      if (args[0] === "whoami") {
        return Promise.resolve({
          stdout: JSON.stringify({ version: "0.9.1", endpoint: "unix:///tmp/rex.sock", api_revision: 4 }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "api" && args[2] === "server.status") {
        return Promise.resolve({
          stdout: JSON.stringify({ version: "0.9.1", api_revision: 4, session_count: 2, tailscale: { state: "Running" } }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "ls") {
        return Promise.resolve({
          stdout: JSON.stringify({
            sessions: [
              {
                id: "rex-s1",
                label: "work",
                cwd: "/tmp/work",
                status: "active",
                blocks: [{ id: "blk-1", kind: "terminal", title: "shell" }],
              },
            ],
          }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "session" && args[1] === "inspect") {
        return Promise.resolve({
          stdout: JSON.stringify({ id: "rex-s1", label: "work", blocks: [{ id: "blk-1" }] }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "capture") {
        return Promise.resolve({ stdout: "output line 1\nok\n", stderr: "", exitCode: 0 });
      }
      if (args[0] === "send") {
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
      }
      if (args[0] === "new") {
        return Promise.resolve({ stdout: JSON.stringify({ id: "rex-s2", label: "fresh", cwd: "/tmp/work" }), stderr: "", exitCode: 0 });
      }
      return Promise.resolve({ stdout: "", stderr: "unexpected", exitCode: 1 });
    };

    const bridge = new RexBridge({ binaryPath: "/mock/bin/rex", runner: mockRunner });
    const status = await bridge.getStatus();
    expect(status).toEqual({
      available: true,
      running: true,
      binaryPath: "/mock/bin/rex",
      version: "0.9.1",
      apiRevision: 4,
      sessionCount: 2,
      endpoint: "unix:///tmp/rex.sock",
      tailscaleState: "Running",
    });

    const listed = await bridge.listSessions();
    expect(listed.running).toBe(true);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]?.blocks[0]?.id).toBe("blk-1");

    const inspected = await bridge.inspectSession("rex-s1");
    expect(inspected.session?.id).toBe("rex-s1");

    const captured = await bridge.captureBlock("blk-1", 50);
    expect(captured.ok).toBe(true);
    expect(captured.text).toBe("output line 1\nok\n");

    const sent = await bridge.sendToBlock("blk-1", "echo hi", false);
    expect(sent.ok).toBe(true);
    expect(sent.submitted).toBe(false);

    const created = await bridge.createSession("fresh", "/tmp/work");
    expect(created.ok).toBe(true);
    expect(created.session?.id).toBe("rex-s2");

    const badBlock = await bridge.captureBlock("--flag-injection");
    expect(badBlock.ok).toBe(false);

    expect(calls.some((c) => c.args[0] === "send" && c.args.includes("--no-enter") && c.args.includes("--"))).toBe(true);
    expect(calls.some((c) => c.args[0] === "capture" && c.args.includes("--trim") && c.args.includes("-n"))).toBe(true);
  });
});

describe("End-to-End Daemon PTY OSC 7577 + HTTP Routes + Snapshot Non-Leakage + MCP", () => {
  it("injects per-pane token, verifies live PTY OSC 7577 report, prevents token leaks, enforces execute 403/200, and exposes Rex + MCP routes", async () => {
    const dataDir = makeTempDir("vibemux-e2e-data-");
    const projectDir = makeTempDir("vibemux-e2e-proj-");
    const prevParentToken = process.env[OSC7577_TOKEN_ENV];
    const leakedParentValue = "parent-token-must-never-be-inherited-999";
    process.env[OSC7577_TOKEN_ENV] = leakedParentValue;

    const mockRexRunner: RexCommandRunner = (_bin, args) => {
      if (args[0] === "whoami") {
        return Promise.resolve({ stdout: JSON.stringify({ version: "1.0.0", api_revision: 5 }), stderr: "", exitCode: 0 });
      }
      if (args[0] === "api") {
        return Promise.resolve({ stdout: JSON.stringify({ version: "1.0.0", api_revision: 5, session_count: 1 }), stderr: "", exitCode: 0 });
      }
      if (args[0] === "ls") {
        return Promise.resolve({
          stdout: JSON.stringify({ sessions: [{ id: "rs-1", label: "demo", blocks: [{ id: "b-1" }] }] }),
          stderr: "",
          exitCode: 0,
        });
      }
      if (args[0] === "session") {
        return Promise.resolve({ stdout: JSON.stringify({ id: "rs-1", label: "demo", blocks: [{ id: "b-1" }] }), stderr: "", exitCode: 0 });
      }
      if (args[0] === "capture") {
        return Promise.resolve({ stdout: "captured block text\n", stderr: "", exitCode: 0 });
      }
      if (args[0] === "send") {
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
      }
      return Promise.resolve({ stdout: "", stderr: "", exitCode: 1 });
    };

    try {
      const running = await startDaemonServer({
        host: "127.0.0.1",
        port: 0,
        dataDir,
        harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
        coordinatorUsePty: false,
        rexBinary: "/mock/bin/rex",
        rexRunner: mockRexRunner,
        resumeElevatedOverride: false,
      });
      servers.push(running);

      const projResp = await fetch(`${running.url}/api/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "resume-proj", rootPath: projectDir }),
      });
      expect(projResp.status).toBe(201);
      const proj = (await projResp.json()) as { readonly project: { readonly id: string } };

      const tokenProbePath = join(dataDir, "child-token.txt");
      const emitterScriptPath = join(dataDir, "emit-osc7577.cjs");
      writeFileSync(
        emitterScriptPath,
        [
          "const crypto = require('node:crypto');",
          "const fs = require('node:fs');",
          "const tok = process.env.OSC7577_TOKEN || '';",
          `fs.writeFileSync(${JSON.stringify(tokenProbePath)}, tok, 'utf8');`,
          "const argv = [process.execPath, '-e', 'console.log(process.argv[1])', 'RESUMED_OK'];",
          "const body = `pid=${process.pid}:time=${Math.floor(Date.now()/1000)}:argv=${argv.map((a)=>Buffer.from(a,'utf8').toString('base64')).join(',')}:cwd=${Buffer.from(process.cwd(),'utf8').toString('base64')}`;",
          "const mac = crypto.createHash('sha256').update(body + ':' + tok).digest('hex');",
          "process.stdout.write('BEFORE\\x1b]7577;' + body + ':mac=' + mac + '\\x1b\\\\AFTER\\n');",
          `process.stdout.write('INHERITED=' + String(tok === ${JSON.stringify(leakedParentValue)}) + '\\n');`,
          "setTimeout(() => {}, 5000);",
        ].join("\n"),
        "utf8",
      );

      const session = await running.daemon.spawnSession({
        projectId: proj.project.id,
        harness: "shell",
        command: process.execPath,
        args: [emitterScriptPath],
        usePty: false,
      });

      const observed = await waitForCondition(async () => {
        const res = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`);
        const json = (await res.json()) as { readonly record: unknown };
        return json.record !== null;
      });
      expect(observed).toBe(true);

      const childToken = readFileSync(tokenProbePath, "utf8").trim();
      expect(isValidOsc7577Token(childToken)).toBe(true);
      expect(childToken).not.toBe(leakedParentValue);

      const resumeResp = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`);
      expect(resumeResp.status).toBe(200);
      const resumeText = await resumeResp.text();
      expect(resumeText).not.toContain(OSC7577_TOKEN_ENV);
      expect(resumeText).not.toContain(leakedParentValue);
      expect(resumeText).not.toContain(childToken);
      const resumeJson = JSON.parse(resumeText) as {
        readonly ok: boolean;
        readonly tokenActive: boolean;
        readonly tokenRedacted: string | null;
        readonly record: { readonly argv: readonly string[]; readonly cwd?: string };
        readonly trustEvaluation: { readonly trusted: boolean; readonly reason: string };
      };
      expect(resumeJson.ok).toBe(true);
      expect(resumeJson.tokenActive).toBe(true);
      expect(resumeJson.tokenRedacted).toBe("osc7577:redacted");
      expect(resumeJson.record.argv[0]).toBe(process.execPath);
      expect(resumeJson.record.cwd).toBe(realpathSync(projectDir));
      expect(resumeJson.trustEvaluation.trusted).toBe(false);
      expect(resumeJson.trustEvaluation.reason).toBe("no_rule");

      const captured = await running.daemon.captureSession(session.id, 4096);
      expect(captured.text).toContain("BEFOREAFTER");
      expect(captured.text).toContain("INHERITED=false");
      expect(captured.text).not.toContain("7577;");
      expect(captured.text).not.toContain(childToken);

      running.daemon.ptyHolder.flushSync();
      const persistedRaw = readFileSync(running.daemon.ptyHolder.statePath, "utf8");
      expect(persistedRaw).not.toContain(OSC7577_TOKEN_ENV);
      expect(persistedRaw).not.toContain(leakedParentValue);
      expect(persistedRaw).not.toContain(childToken);
      const reloadedHolder = new PtyHolder({ dataDir, flushDebounceMs: 0, useTmux: false });
      expect(reloadedHolder.getSession(session.id)?.resumeRecord?.argv[0]).toBe(process.execPath);

      const refusedExec = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume/execute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(refusedExec.status).toBe(403);

      const patchRules = await fetch(`${running.url}/api/resume/trust-rules`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rules: {
            nodeTest: {
              enabled: true,
              names: [process.execPath],
              resumeArgs: ["-e", "console.log(process.argv[1])"],
              idMatcher: "id",
            },
          },
        }),
      });
      expect(patchRules.status).toBe(200);

      const getRules = await fetch(`${running.url}/api/resume/trust-rules`);
      expect(getRules.status).toBe(200);
      const rulesJson = (await getRules.json()) as { readonly policy: { readonly rules: Record<string, unknown> } };
      expect(rulesJson.policy.rules.nodeTest).toBeDefined();

      const okExec = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume/execute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(okExec.status).toBe(200);
      const okExecJson = (await okExec.json()) as { readonly resumed: boolean; readonly command: string };
      expect(okExecJson.resumed).toBe(true);
      expect(okExecJson.command).toBe(process.execPath);

      const mcpResume = await handleMcpJsonRpc(running.daemon, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "vibemux_resume_status", arguments: { sessionId: session.id } },
      });
      expect((mcpResume?.result as { readonly isError?: boolean })?.isError).toBe(false);

      const mcpRex = await handleMcpJsonRpc(running.daemon, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "vibemux_rex_sessions", arguments: {} },
      });
      expect((mcpRex?.result as { readonly isError?: boolean })?.isError).toBe(false);

      const rexStatusResp = await fetch(`${running.url}/api/rex/status`);
      expect(rexStatusResp.status).toBe(200);
      expect(((await rexStatusResp.json()) as { readonly running: boolean }).running).toBe(true);

      const rexListResp = await fetch(`${running.url}/api/rex/sessions`);
      expect(rexListResp.status).toBe(200);
      expect(((await rexListResp.json()) as { readonly sessions: readonly unknown[] }).sessions).toHaveLength(1);

      const rexInspectResp = await fetch(`${running.url}/api/rex/sessions/rs-1`);
      expect(rexInspectResp.status).toBe(200);

      const rexCaptureResp = await fetch(`${running.url}/api/rex/blocks/b-1/capture`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lines: 20 }),
      });
      expect(rexCaptureResp.status).toBe(200);
      expect(((await rexCaptureResp.json()) as { readonly text: string }).text).toContain("captured block text");

      const rexSendResp = await fetch(`${running.url}/api/rex/blocks/b-1/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "ls", submit: true }),
      });
      expect(rexSendResp.status).toBe(200);

      const badRexId = await fetch(`${running.url}/api/rex/blocks/--bad/capture`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(badRexId.status).toBe(400);

      const delResume = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`, {
        method: "DELETE",
      });
      expect(delResume.status).toBe(200);
      expect(((await delResume.json()) as { readonly cleared: boolean }).cleared).toBe(true);

      const afterDelete = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`);
      expect(((await afterDelete.json()) as { readonly record: unknown }).record).toBeNull();
    } finally {
      if (prevParentToken === undefined) {
        delete process.env[OSC7577_TOKEN_ENV];
      } else {
        process.env[OSC7577_TOKEN_ENV] = prevParentToken;
      }
    }
  }, 20_000);

  it("refuses resume execute with HTTP 403 when elevated without opt-in and clears record on intentional archive", async () => {
    const dataDir = makeTempDir("vibemux-e2e-elev-data-");
    const projectDir = makeTempDir("vibemux-e2e-elev-proj-");
    const running = await startDaemonServer({
      host: "127.0.0.1",
      port: 0,
      dataDir,
      harnessesOverride: [{ id: "shell", available: true, path: "/bin/sh" }],
      coordinatorUsePty: false,
      rexBinary: null,
      resumeElevatedOverride: true,
    });
    servers.push(running);

    const projResp = await fetch(`${running.url}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "elev-proj", rootPath: projectDir }),
    });
    const proj = (await projResp.json()) as { readonly project: { readonly id: string } };
    const session = await running.daemon.spawnSession({
      projectId: proj.project.id,
      harness: "shell",
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 2000)"],
      usePty: false,
    });

    running.daemon.osc7577Tracker.restoreRecord(session.id, {
      pid: 9999,
      time: Math.floor(Date.now() / 1000),
      argv: ["claude", "--resume", "015d3962-6f9e-45c3-92bc-c7cef5068215"],
      cwd: projectDir,
      receivedAt: Date.now(),
      safeDisplayCommand: "claude --resume 015d3962-6f9e-45c3-92bc-c7cef5068215",
    });

    const elevatedExec = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(elevatedExec.status).toBe(403);
    const elevatedBody = (await elevatedExec.json()) as { readonly code?: string };
    expect(elevatedBody.code).toBe("RESUME_ELEVATED_REFUSED");

    const standaloneRex = await fetch(`${running.url}/api/rex/status`);
    expect(standaloneRex.status).toBe(200);
    expect(await standaloneRex.json()).toEqual({ ok: true, available: false, running: false, binaryPath: null });

    await running.daemon.stopSession(session.id);
    const afterStop = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`);
    expect(((await afterStop.json()) as { readonly record: unknown }).record).not.toBeNull();

    await running.daemon.archiveSession(session.id);
    const afterArchive = await fetch(`${running.url}/api/sessions/${encodeURIComponent(session.id)}/resume`);
    expect(((await afterArchive.json()) as { readonly record: unknown }).record).toBeNull();
  }, 15_000);
});
