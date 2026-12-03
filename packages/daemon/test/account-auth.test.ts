// spec/core/quota.md, "Story: Track multi-account 5-hour and weekly limits with deterministic failover"
import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE,
  AccountAuthError,
  AccountReauthManager,
  OFFICIAL_AUTH_ALLOWED_HOSTS,
  SUPPORTED_ACCOUNT_REAUTH_METHODS,
  buildIsolatedAccountEnv,
  deriveAccountBrowserProfileUuid,
  extractDeviceCodeFromText,
  extractOfficialAuthUrlFromText,
  inspectAccountAuthStatus,
  scrubAccountAuthOutput,
  validateOfficialAuthUrl,
  validateProfileDirPath,
  type AccountAuthProfileStatus,
  type AccountReauthProcessHandle,
  type AccountReauthRunPublic,
  type AccountReauthSpawnInput,
} from "../src/accountAuth.ts";
import { startDaemonServer, type RunningDaemonServer } from "../src/server.ts";
import type { AccountRecord, ControlPlaneSnapshot } from "../src/types.vibe";

const tempRoots: string[] = [];
const activeServers: RunningDaemonServer[] = [];

function makeTempRoot(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempRoots.push(dir);
  return dir;
}

function makeAccount(overrides: Partial<AccountRecord> & Pick<AccountRecord, "id" | "provider">): AccountRecord {
  return {
    id: overrides.id,
    provider: overrides.provider,
    label: overrides.label ?? overrides.id,
    profileDir: overrides.profileDir ?? "",
    used5h: overrides.used5h ?? 0,
    cap5h: overrides.cap5h ?? 1000,
    usedWeekly: overrides.usedWeekly ?? 0,
    capWeekly: overrides.capWeekly ?? 5000,
    cooldownUntil: overrides.cooldownUntil ?? null,
    active: overrides.active ?? false,
    disabled: overrides.disabled ?? false,
  };
}

interface MockReauthProcess {
  readonly handle: AccountReauthProcessHandle;
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  readonly kills: Array<NodeJS.Signals | number | undefined>;
  emitExit: (code: number | null, signal?: NodeJS.Signals | null) => void;
  emitError: (error: Error) => void;
}

function createMockReauthProcess(): MockReauthProcess {
  const emitter = new EventEmitter();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const kills: Array<NodeJS.Signals | number | undefined> = [];
  const handle: AccountReauthProcessHandle = {
    stdout,
    stderr,
    kill: (signal) => {
      kills.push(signal);
      return true;
    },
    onExit: (listener) => {
      emitter.once("exit", listener);
    },
    onError: (listener) => {
      emitter.once("error", listener);
    },
  };
  return {
    handle,
    stdout,
    stderr,
    kills,
    emitExit: (code, signal = null) => {
      emitter.emit("exit", code, signal);
    },
    emitError: (error) => {
      emitter.emit("error", error);
    },
  };
}

async function waitTick(): Promise<void> {
  await Effect.runPromise(Effect.sleep(Duration.millis(15)));
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server) await server.close();
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Account auth profiles & isolated re-auth (spec/core/quota.md, "Isolated per-account auth profiles keep credentials local and allow optional per-project pinning")', () => {
  it("derives deterministic RFC-4122 UUIDv5 values matching locked cross-platform test vectors", () => {
    expect(ACCOUNT_BROWSER_PROFILE_UUID_NAMESPACE).toBe("7f2b4b7e-8a61-4d39-9f4e-3a72c5e61b01");
    expect(deriveAccountBrowserProfileUuid("claude-personal")).toBe("90c06863-bd3a-572c-8158-12999bd617c5");
    expect(deriveAccountBrowserProfileUuid("claude-work")).toBe("2df2f6ea-1bdd-5e9a-a152-b0c096e2a780");
    expect(deriveAccountBrowserProfileUuid("codex-main")).toBe("e773119d-c0c8-5146-a090-8b8f0d1e1c11");
    expect(deriveAccountBrowserProfileUuid("agy-primary")).toBe("d25e2e6a-14b9-56ab-b310-a166f8ac7301");

    const repeated = deriveAccountBrowserProfileUuid("claude-work");
    expect(repeated).toBe("2df2f6ea-1bdd-5e9a-a152-b0c096e2a780");
    expect(repeated).not.toBe(deriveAccountBrowserProfileUuid("claude-personal"));
    expect(repeated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(() => deriveAccountBrowserProfileUuid("")).toThrow(AccountAuthError);
  });

  it("enforces the strict HTTPS official auth URL allowlist and rejects phishing, bad schemes, and userinfo", () => {
    for (const host of OFFICIAL_AUTH_ALLOWED_HOSTS) {
      expect(validateOfficialAuthUrl(`https://${host}/login`)).toBe(`https://${host}/login`);
    }
    expect(validateOfficialAuthUrl("https://claude.ai/oauth/authorize?client_id=abc&state=123", "anthropic")).toBe(
      "https://claude.ai/oauth/authorize?client_id=abc&state=123",
    );
    expect(validateOfficialAuthUrl("https://console.anthropic.com/login", "anthropic")).toBe(
      "https://console.anthropic.com/login",
    );
    expect(validateOfficialAuthUrl("https://auth.openai.com/authorize?scope=openid", "openai")).toBe(
      "https://auth.openai.com/authorize?scope=openid",
    );
    expect(validateOfficialAuthUrl("https://chatgpt.com/auth/login", "openai")).toBe(
      "https://chatgpt.com/auth/login",
    );
    expect(validateOfficialAuthUrl("https://accounts.google.com/o/oauth2/v2/auth", "google")).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );

    expect(validateOfficialAuthUrl("https://auth.openai.com/authorize", "anthropic")).toBeNull();
    expect(validateOfficialAuthUrl("https://claude.ai/login", "openai")).toBeNull();
    expect(validateOfficialAuthUrl("https://claude.ai/login", "google")).toBeNull();
    expect(validateOfficialAuthUrl("https://claude.ai/login", "unknown-provider")).toBeNull();

    const rejected = [
      "http://claude.ai/login",
      "http://auth.openai.com/login",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "https://user:pass@claude.ai/login",
      "https://user@claude.ai/login",
      "https://@claude.ai/login",
      "https://claude.ai.evil.com/oauth/authorize",
      "https://evil-claude.ai/login",
      "https://sub.claude.ai/login",
      "https://claude.ai./login",
      "https://claude.ai:8443/login",
      "https://claude.ai\\@evil.com/login",
      "https://claude.ai/login\nhttps://evil.com",
      "https://%63laude.ai/login",
      "https://claude.%61i/login",
      "https://auth.%6fpenai.com/authorize",
      "",
    ];
    for (const candidate of rejected) {
      expect(validateOfficialAuthUrl(candidate)).toBeNull();
    }

    const withSensitiveParams =
      "https://claude.ai/oauth/authorize?client_id=abc&access_token=s1&refresh_token=s2&id_token=s3&token=s4&code=s5&code_verifier=s6&client_secret=s7&api_key=s8&key=s9&secret=s10&password=s11&session_token=s12&state=ok123&code_challenge=pubchal#access_token=fragsec&state=keepfrag";
    expect(validateOfficialAuthUrl(withSensitiveParams, "anthropic")).toBe(
      "https://claude.ai/oauth/authorize?client_id=abc&state=ok123&code_challenge=pubchal#state=keepfrag",
    );
    expect(validateOfficialAuthUrl("https://claude.ai/oauth/authorize?access_token=onlysecret#id_token=onlyfrag", "anthropic")).toBe(
      "https://claude.ai/oauth/authorize",
    );
  });

  it("extracts only allowlisted official URLs and standalone device codes while scrubbing all secrets", () => {
    const phishingThenOfficial =
      "\u001b[32mIgnore https://claude.ai.evil.com/phish and http://claude.ai/insecure\u001b[0m\n" +
      "Open \u001b[4mhttps://claude.ai/oauth/authorize?client_id=abc\u001b[0m. Enter code WDJB-MJHT";
    expect(extractOfficialAuthUrlFromText(phishingThenOfficial, "anthropic")).toBe(
      "https://claude.ai/oauth/authorize?client_id=abc",
    );
    expect(extractOfficialAuthUrlFromText("Visit https://claude.ai.evil.com/login", "anthropic")).toBeNull();
    expect(extractDeviceCodeFromText(phishingThenOfficial)).toBe("WDJB-MJHT");
    expect(extractDeviceCodeFromText("UUID 7f2b4b7e-8a61-4d39-9f4e-3a72c5e61b01")).toBeNull();

    const secretPayload = [
      "Authorization: Bearer top_secret_bearer_token_99999",
      "sk-ant-oat01-supersecretanothertokenvalue1234",
      "sk-proj-openaisecretkeyvalue1234567890",
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "Set-Cookie: session_id=rawcookievalue12345; HttpOnly",
      '{"refresh_token":"raw_refresh_999","id_token":"raw_id_888"}',
      'refresh_token="QUOTED_REFRESH_SECRET_111" access_token=\'SINGLE_QUOTED_ACCESS_222\'',
      "google_at=ya29.a0AfB_byCGoogleAccessToken_333 google_rt=1//0gGoogleRefreshToken-444_555",
      "http://127.0.0.1:5321/callback?code=oauth_cb_code_666&state=safe_state",
      "https://claude.ai/callback?state=safe_state&code=oauth_amp_code_777",
      "code_verifier=raw_verifier_777&access_token=raw_access_666",
      "VIBEMUX_TOKEN=admin_secret_token_555 vbm_paired_secret_token_444",
      "Device code: WDJB-MJHT https://auth.openai.com/device?user_code=WDJB-MJHT",
    ].join("\n");
    const scrubbed = scrubAccountAuthOutput(secretPayload);
    for (const leaked of [
      "top_secret_bearer_token_99999",
      "sk-ant-oat01-supersecretanothertokenvalue1234",
      "sk-proj-openaisecretkeyvalue1234567890",
      "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "rawcookievalue12345",
      "raw_refresh_999",
      "raw_id_888",
      "QUOTED_REFRESH_SECRET_111",
      "SINGLE_QUOTED_ACCESS_222",
      "ya29.a0AfB_byCGoogleAccessToken_333",
      "1//0gGoogleRefreshToken-444_555",
      "oauth_cb_code_666",
      "oauth_amp_code_777",
      "raw_verifier_777",
      "raw_access_666",
      "admin_secret_token_555",
      "vbm_paired_secret_token_444",
    ]) {
      expect(scrubbed).not.toContain(leaked);
    }
    expect(scrubbed).toContain("Device code: WDJB-MJHT");
    expect(scrubbed).toContain("user_code=WDJB-MJHT");
    expect(
      extractOfficialAuthUrlFromText(
        "Ignore https://%63laude.ai/login open https://claude.ai/oauth/authorize?client_id=cid&code=secretcode&access_token=secretat&state=s1",
        "anthropic",
      ),
    ).toBe("https://claude.ai/oauth/authorize?client_id=cid&state=s1");
  });

  it("scrubs secrets split across stdout/stderr chunk boundaries without leaking into safeOutputTail or detectedAuthUrl", async () => {
    const root = makeTempRoot("vibemux-auth-chunk-");
    const profileDir = join(root, "claude-chunk");
    mkdirSync(profileDir, { recursive: true });
    let activeProc: MockReauthProcess | undefined;
    const manager = new AccountReauthManager({
      statusProbe: () => Promise.resolve({ authState: "needs_reauth", reason: "Signed out." }),
      spawner: () => {
        activeProc = createMockReauthProcess();
        return activeProc.handle;
      },
    });
    const account = makeAccount({ id: "claude-chunk", provider: "anthropic", profileDir });
    await manager.startReauth(account, "cli_login");
    if (!activeProc) throw new Error("Expected spawned mock process");

    activeProc.stdout.write("Authorization: Bearer 12345678");
    await waitTick();
    expect((await manager.getReauthStatus(account)).run?.safeOutputTail).not.toContain("12345678");

    activeProc.stdout.write("_SPLIT_BEARER_SECOND_HALF\nAuthorization: Bearer 1234");
    await waitTick();
    const afterShortBearer = (await manager.getReauthStatus(account)).run;
    expect(afterShortBearer?.safeOutputTail).not.toContain("12345678");
    expect(afterShortBearer?.safeOutputTail).not.toContain("_SPLIT_BEARER_SECOND_HALF");
    expect(afterShortBearer?.safeOutputTail).not.toContain("1234");

    activeProc.stdout.write("5678_SHORT_TAIL\nrefresh_token=SPLIT_RT_FIRST");
    await waitTick();
    const afterRtFirst = (await manager.getReauthStatus(account)).run;
    expect(afterRtFirst?.safeOutputTail).not.toContain("5678_SHORT_TAIL");
    expect(afterRtFirst?.safeOutputTail).not.toContain("SPLIT_RT_FIRST");

    activeProc.stderr.write("_SPLIT_RT_SECOND\nrefresh_token=\"QUOTED_SPLIT_A");
    await waitTick();
    const afterRtSecond = (await manager.getReauthStatus(account)).run;
    expect(afterRtSecond?.safeOutputTail).not.toContain("_SPLIT_RT_SECOND");
    expect(afterRtSecond?.safeOutputTail).not.toContain("QUOTED_SPLIT_A");

    activeProc.stderr.write("_QUOTED_SPLIT_B\"\naccess_token='SINGLE_QUOTED_SPLIT'\n");
    activeProc.stdout.write("ya29.GOOGLE_AT_PART1");
    await waitTick();
    activeProc.stdout.write("_GOOGLE_AT_PART2 1//GOOGLE_RT_PART1");
    await waitTick();
    activeProc.stdout.write("_GOOGLE_RT_PART2\nhttp://127.0.0.1:4321/cb?code=CB_CODE_P1");
    await waitTick();
    activeProc.stdout.write("_CB_CODE_P2&state=ok\n");
    activeProc.stdout.write(
      "Login: https://claude.ai/oauth/authorize?client_id=abc&access_token=URL_AT&refresh_token=URL_RT&id_token=URL_ID&token=URL_TOK&code=URL_CODE&code_verifier=URL_CV&client_secret=URL_CS&api_key=URL_AK&key=URL_KEY&secret=URL_SEC&password=URL_PW&session_token=URL_ST&state=xyz\n",
    );
    await waitTick();

    const finalStatus = await manager.getReauthStatus(account);
    const run = finalStatus.run;
    expect(run).not.toBeNull();
    expect(run?.detectedAuthUrl).toBe("https://claude.ai/oauth/authorize?client_id=abc&state=xyz");
    expect(Object.prototype.hasOwnProperty.call(run, "rawOutputBuffer")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(run, "scanWindow")).toBe(false);

    const serialized = JSON.stringify(finalStatus);
    for (const secret of [
      "12345678",
      "_SPLIT_BEARER_SECOND_HALF",
      "5678_SHORT_TAIL",
      "SPLIT_RT_FIRST",
      "_SPLIT_RT_SECOND",
      "QUOTED_SPLIT_A",
      "_QUOTED_SPLIT_B",
      "SINGLE_QUOTED_SPLIT",
      "GOOGLE_AT_PART1",
      "_GOOGLE_AT_PART2",
      "GOOGLE_RT_PART1",
      "_GOOGLE_RT_PART2",
      "CB_CODE_P1",
      "_CB_CODE_P2",
      "URL_AT",
      "URL_RT",
      "URL_ID",
      "URL_TOK",
      "URL_CODE",
      "URL_CV",
      "URL_CS",
      "URL_AK",
      "URL_KEY",
      "URL_SEC",
      "URL_PW",
      "URL_ST",
    ]) {
      expect(serialized).not.toContain(secret);
    }

    manager.shutdown();
  });

  it("validates isolated non-symlinked profile directories and injects strict per-provider env isolation", () => {
    const root = makeTempRoot("vibemux-auth-dir-");
    const realDir = join(root, "profile-real");
    mkdirSync(realDir, { recursive: true });
    const symlinkDir = join(root, "profile-link");
    symlinkSync(realDir, symlinkDir);
    const regularFile = join(root, "not-a-dir");
    writeFileSync(regularFile, "data", "utf8");

    expect(validateProfileDirPath(realDir)).toEqual({ ok: true, normalizedPath: realDir, exists: true });
    expect(validateProfileDirPath(join(root, "new-profile"))).toEqual({
      ok: true,
      normalizedPath: join(root, "new-profile"),
      exists: false,
    });
    expect(validateProfileDirPath("").ok).toBe(false);
    expect(validateProfileDirPath("./relative/profile").ok).toBe(false);
    expect(validateProfileDirPath(`${root}/../escape`).ok).toBe(false);
    expect(validateProfileDirPath("/etc/vibemux").ok).toBe(false);
    expect(validateProfileDirPath("/").ok).toBe(false);
    expect(validateProfileDirPath(symlinkDir).ok).toBe(false);
    expect(validateProfileDirPath(join(symlinkDir, "nested")).ok).toBe(false);
    expect(validateProfileDirPath(regularFile).ok).toBe(false);

    const pollutedBaseEnv: NodeJS.ProcessEnv = {
      PATH: "/usr/bin:/bin",
      VIBEMUX_TOKEN: "secret-admin-token",
      VIBEMUX_ADMIN_SECRET: "secret-extra",
      CLAUDE_CONFIG_DIR: "/ambient/claude",
      CODEX_HOME: "/ambient/codex",
      AGY_CONFIG_DIR: "/ambient/agy",
      XDG_CONFIG_HOME: "/ambient/xdg",
      ANTHROPIC_API_KEY: "sk-ant-ambient-leak-1234567890",
      OPENAI_API_KEY: "sk-openai-ambient-leak-1234567890",
    };

    const claudeEnv = buildIsolatedAccountEnv({ provider: "anthropic" }, realDir, pollutedBaseEnv);
    expect(claudeEnv.CLAUDE_CONFIG_DIR).toBe(realDir);
    expect(claudeEnv.CODEX_HOME).toBeUndefined();
    expect(claudeEnv.XDG_CONFIG_HOME).toBeUndefined();
    expect(claudeEnv.VIBEMUX_TOKEN).toBeUndefined();
    expect(claudeEnv.ANTHROPIC_API_KEY).toBeUndefined();
    expect(claudeEnv.OPENAI_API_KEY).toBeUndefined();

    const codexEnv = buildIsolatedAccountEnv({ provider: "openai" }, realDir, pollutedBaseEnv);
    expect(codexEnv.CODEX_HOME).toBe(realDir);
    expect(codexEnv.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(codexEnv.XDG_CONFIG_HOME).toBeUndefined();

    const googleEnv = buildIsolatedAccountEnv({ provider: "google" }, realDir, pollutedBaseEnv);
    expect(googleEnv.AGY_CONFIG_DIR).toBe(realDir);
    expect(googleEnv.XDG_CONFIG_HOME).toBe(realDir);
    expect(googleEnv.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(googleEnv.CODEX_HOME).toBeUndefined();
  });

  it("inspects status read-only without reading or leaking credential file contents", async () => {
    const root = makeTempRoot("vibemux-auth-readonly-");
    const profileDir = join(root, "claude-personal");
    mkdirSync(profileDir, { recursive: true });
    const sentinel = "SUPER_SECRET_RAW_OAUTH_TOKEN_DO_NOT_READ_9999";
    writeFileSync(join(profileDir, "credentials.json"), JSON.stringify({ access_token: sentinel }), "utf8");

    const account = makeAccount({ id: "claude-personal", provider: "anthropic", label: "Personal", profileDir });
    let capturedEnv: Record<string, string> | undefined;
    const status = await inspectAccountAuthStatus(account, {
      statusProbe: (_acc, env) => {
        capturedEnv = env;
        return Promise.resolve({ authState: "ready", reason: "Signed in via official Claude CLI profile." });
      },
    });

    expect(capturedEnv?.CLAUDE_CONFIG_DIR).toBe(profileDir);
    expect(status.profileDirExists).toBe(true);
    expect(status.authState).toBe("ready");
    expect(status.browserProfileUuid).toBe("90c06863-bd3a-572c-8158-12999bd617c5");
    expect(status.supportedMethods).toEqual([...SUPPORTED_ACCOUNT_REAUTH_METHODS]);
    expect(JSON.stringify(status)).not.toContain(sentinel);

    const missingAccount = makeAccount({
      id: "claude-work",
      provider: "anthropic",
      profileDir: join(root, "does-not-exist"),
    });
    const missingStatus = await inspectAccountAuthStatus(missingAccount);
    expect(missingStatus.profileDirExists).toBe(false);
    expect(missingStatus.authState).toBe("unconfigured");
  });

  it("runs isolated start/status/detect-url/scrub/cancel/verify lifecycle over HTTP with zero cross-account interference", async () => {
    const root = makeTempRoot("vibemux-auth-http-");
    const dataDir = join(root, "daemon-data");
    const profileA = join(root, "claude-a-profile");
    const profileB = join(root, "codex-b-profile");
    mkdirSync(profileA, { recursive: true });
    mkdirSync(profileB, { recursive: true });

    const authStates = new Map<string, "ready" | "needs_reauth">([
      ["claude-a", "needs_reauth"],
      ["codex-b", "needs_reauth"],
    ]);
    const spawnedCalls: Array<{ readonly input: AccountReauthSpawnInput; readonly proc: MockReauthProcess }> = [];

    const running = await startDaemonServer({
      host: "127.0.0.1",
      port: 0,
      dataDir,
      coordinatorUsePty: false,
      harnessesOverride: [],
      accountAuthStatusProbe: (account) => {
        const state = authStates.get(account.id) ?? "unknown";
        return Promise.resolve({
          authState: state,
          reason: state === "ready" ? "Signed in via official CLI profile." : "CLI profile requires re-authentication.",
        });
      },
      accountReauthSpawner: (input) => {
        const proc = createMockReauthProcess();
        spawnedCalls.push({ input, proc });
        return proc.handle;
      },
    });
    activeServers.push(running);

    const registerA = await fetch(`${running.url}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "claude-a", provider: "claude", label: "Claude A", profileDir: profileA }),
    });
    expect(registerA.status).toBe(201);

    const registerB = await fetch(`${running.url}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "codex-b", provider: "codex", label: "Codex B", profileDir: profileB }),
    });
    expect(registerB.status).toBe(201);

    const listRes = await fetch(`${running.url}/api/accounts/auth-profiles`);
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { ok: true; profiles: AccountAuthProfileStatus[] };
    expect(listed.ok).toBe(true);
    expect(listed.profiles).toHaveLength(2);
    const statusA0 = listed.profiles.find((p) => p.accountId === "claude-a");
    const statusB0 = listed.profiles.find((p) => p.accountId === "codex-b");
    expect(statusA0?.browserProfileUuid).not.toBe(statusB0?.browserProfileUuid);
    expect(statusA0?.officialLoginUrl).toBe("https://claude.ai/login");
    expect(statusB0?.officialLoginUrl).toBe("https://chatgpt.com");

    const singleRes = await fetch(`${running.url}/api/accounts/claude-a/auth-status`);
    expect(singleRes.status).toBe(200);
    const singleBody = (await singleRes.json()) as { ok: true; profile: AccountAuthProfileStatus };
    expect(singleBody.profile.authState).toBe("needs_reauth");

    const missingRes = await fetch(`${running.url}/api/accounts/nonexistent/auth-status`);
    expect(missingRes.status).toBe(404);

    await fetch(`${running.url}/api/accounts/claude-a/rate-limit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cooldownSeconds: 1800, window: "5h" }),
    });
    await fetch(`${running.url}/api/accounts/codex-b/rate-limit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cooldownSeconds: 1800, window: "5h" }),
    });

    const startRes = await fetch(`${running.url}/api/accounts/claude-a/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "cli_login" }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as {
      ok: true;
      run: AccountReauthRunPublic;
      profile: AccountAuthProfileStatus;
    };
    expect(started.run.status).toBe("running");
    expect(started.run.method).toBe("cli_login");
    expect(spawnedCalls).toHaveLength(1);
    expect(spawnedCalls[0]?.input.env.CLAUDE_CONFIG_DIR).toBe(profileA);
    expect(spawnedCalls[0]?.input.env.CODEX_HOME).toBeUndefined();

    const firstSpawn = spawnedCalls[0];
    if (!firstSpawn) throw new Error("Expected a spawned CLI reauth process");
    const procA = firstSpawn.proc;
    procA.stdout.write("Phishing https://claude.ai.evil.com/trap\nAuthorization: Bearer split_");
    procA.stdout.write("secret_token_987654\n");
    procA.stdout.write("Visit https://claude.ai/oauth/authorize?client_id=abc&state=123\n");
    procA.stderr.write("Device code: WDJB-MJHT refresh_token=raw_secret_refresh_1234\n");
    await waitTick();

    const pollA = await fetch(`${running.url}/api/accounts/claude-a/reauth/status`);
    expect(pollA.status).toBe(200);
    const pollABody = (await pollA.json()) as {
      ok: true;
      run: AccountReauthRunPublic | null;
      profile: AccountAuthProfileStatus;
    };
    expect(pollABody.run?.status).toBe("awaiting_user");
    expect(pollABody.run?.detectedAuthUrl).toBe("https://claude.ai/oauth/authorize?client_id=abc&state=123");
    expect(pollABody.run?.deviceCode).toBe("WDJB-MJHT");
    expect(pollABody.run?.safeOutputTail).not.toContain("split_secret_token_987654");
    expect(pollABody.run?.safeOutputTail).not.toContain("raw_secret_refresh_1234");

    const pollB = await fetch(`${running.url}/api/accounts/codex-b/reauth/status`);
    const pollBBody = (await pollB.json()) as { ok: true; run: AccountReauthRunPublic | null };
    expect(pollBBody.run).toBeNull();

    const cancelRes = await fetch(`${running.url}/api/accounts/claude-a/reauth/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(cancelRes.status).toBe(200);
    const cancelBody = (await cancelRes.json()) as { ok: true; run: AccountReauthRunPublic | null };
    expect(cancelBody.run?.status).toBe("cancelled");
    expect(procA.kills).toContain("SIGTERM");

    const browserStart = await fetch(`${running.url}/api/accounts/claude-a/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "in_app_profile" }),
    });
    expect(browserStart.status).toBe(201);
    const browserBody = (await browserStart.json()) as { ok: true; run: AccountReauthRunPublic };
    expect(browserBody.run.status).toBe("awaiting_user");
    expect(browserBody.run.detectedAuthUrl).toBe("https://claude.ai/login");

    authStates.set("claude-a", "ready");
    const verifyRes = await fetch(`${running.url}/api/accounts/claude-a/reauth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as { ok: true; profile: AccountAuthProfileStatus };
    expect(verifyBody.profile.authState).toBe("ready");
    expect(verifyBody.profile.lastReauthAt).not.toBeNull();
    expect(verifyBody.profile.activeReauth?.status).toBe("succeeded");

    const snapRes = await fetch(`${running.url}/api/snapshot`);
    const snap = (await snapRes.json()) as ControlPlaneSnapshot;
    const snapA = snap.accounts.find((a) => a.id === "claude-a");
    const snapB = snap.accounts.find((a) => a.id === "codex-b");
    expect(snapA?.cooldownUntil).toBeNull();
    expect(snapB?.cooldownUntil).not.toBeNull();
  });

  it("enforces admin-only reauth start/cancel on non-loopback listeners while allowing paired status checks", async () => {
    const root = makeTempRoot("vibemux-auth-admin-");
    const dataDir = join(root, "daemon-data");
    const profileDir = join(root, "codex-main");
    mkdirSync(profileDir, { recursive: true });
    const adminToken = "test-admin-token-for-reauth-check";

    const running = await startDaemonServer({
      host: "0.0.0.0",
      port: 0,
      token: adminToken,
      dataDir,
      coordinatorUsePty: false,
      harnessesOverride: [],
      accountAuthStatusProbe: () => Promise.resolve({ authState: "needs_reauth", reason: "Signed out." }),
      accountReauthSpawner: () => createMockReauthProcess().handle,
    });
    activeServers.push(running);
    const baseUrl = `http://127.0.0.1:${String(running.port)}`;

    const reg = await fetch(`${baseUrl}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ id: "codex-main", provider: "codex", profileDir }),
    });
    expect(reg.status).toBe(201);

    const pairCreate = await fetch(`${baseUrl}/api/pair/create`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ baseUrl }),
    });
    const created = (await pairCreate.json()) as { code: string };
    const pairRedeem = await fetch(`${baseUrl}/api/pair/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: created.code, label: "ios-test" }),
    });
    const redeemed = (await pairRedeem.json()) as { token: string };

    const pairedStatus = await fetch(`${baseUrl}/api/accounts/codex-main/auth-status`, {
      headers: { authorization: `Bearer ${redeemed.token}` },
    });
    expect(pairedStatus.status).toBe(200);

    const pairedStart = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${redeemed.token}` },
      body: JSON.stringify({ method: "cli_login" }),
    });
    expect(pairedStart.status).toBe(403);

    const adminStart = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ method: "cli_login" }),
    });
    expect(adminStart.status).toBe(201);

    const pairedCancel = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${redeemed.token}` },
      body: JSON.stringify({}),
    });
    expect(pairedCancel.status).toBe(403);

    const pairedVerify = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${redeemed.token}` },
      body: JSON.stringify({}),
    });
    expect(pairedVerify.status).toBe(403);

    const adminVerify = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    expect(adminVerify.status).toBe(200);

    const adminCancel = await fetch(`${baseUrl}/api/accounts/codex-main/reauth/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({}),
    });
    expect(adminCancel.status).toBe(200);
  });

  it("isolates concurrent AccountReauthManager CLI runs across accounts and cleans up on shutdown", async () => {
    const root = makeTempRoot("vibemux-auth-mgr-");
    const dirA = join(root, "acc-a");
    const dirB = join(root, "acc-b");
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });
    const procsByAccount = new Map<string, MockReauthProcess>();
    const envsByAccount = new Map<string, Record<string, string>>();
    const manager = new AccountReauthManager({
      statusProbe: () => Promise.resolve({ authState: "needs_reauth", reason: "Signed out." }),
      spawner: (input) => {
        const proc = createMockReauthProcess();
        procsByAccount.set(input.account.id, proc);
        envsByAccount.set(input.account.id, input.env);
        return proc.handle;
      },
    });

    const accA = makeAccount({ id: "acc-a", provider: "anthropic", profileDir: dirA });
    const accB = makeAccount({ id: "acc-b", provider: "openai", profileDir: dirB });
    await manager.startReauth(accA, "cli_login");
    await manager.startReauth(accB, "cli_login");

    expect(envsByAccount.get("acc-a")?.CLAUDE_CONFIG_DIR).toBe(dirA);
    expect(envsByAccount.get("acc-a")?.CODEX_HOME).toBeUndefined();
    expect(envsByAccount.get("acc-b")?.CODEX_HOME).toBe(dirB);
    expect(envsByAccount.get("acc-b")?.CLAUDE_CONFIG_DIR).toBeUndefined();

    procsByAccount.get("acc-a")?.stdout.write("https://claude.ai/oauth/authorize?state=a Code: AAAA-1111\n");
    procsByAccount.get("acc-b")?.stdout.write("https://auth.openai.com/authorize?state=b Code: BBBB-2222\n");
    await waitTick();

    const statusA = await manager.getReauthStatus(accA);
    const statusB = await manager.getReauthStatus(accB);
    expect(statusA.run?.detectedAuthUrl).toBe("https://claude.ai/oauth/authorize?state=a");
    expect(statusA.run?.deviceCode).toBe("AAAA-1111");
    expect(statusB.run?.detectedAuthUrl).toBe("https://auth.openai.com/authorize?state=b");
    expect(statusB.run?.deviceCode).toBe("BBBB-2222");

    procsByAccount.get("acc-a")?.emitExit(0);
    await waitTick();
    expect((await manager.getReauthStatus(accA)).run?.status).toBe("succeeded");
    expect((await manager.getReauthStatus(accB)).run?.status).toBe("awaiting_user");

    manager.shutdown();
    expect(procsByAccount.get("acc-b")?.kills).toContain("SIGTERM");
    expect((await manager.getReauthStatus(accB)).run?.status).toBe("cancelled");
  });

  it("executes real isolated CLI status probes and rejects unsafe symlinked profileDirs or invalid methods", async () => {
    const root = makeTempRoot("vibemux-auth-cli-probe-");
    const claudeDir = join(root, "claude-profile");
    const codexDir = join(root, "codex-profile");
    const symlinkDir = join(root, "symlink-profile");
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(codexDir, { recursive: true });
    symlinkSync(claudeDir, symlinkDir);

    const fakeClaude = join(root, "fake-claude");
    writeFileSync(
      fakeClaude,
      `#!${process.execPath}\nconst ok = process.env.CLAUDE_CONFIG_DIR === ${JSON.stringify(claudeDir)} && !process.env.CODEX_HOME && !process.env.VIBEMUX_TOKEN;\nconsole.log(JSON.stringify({ loggedIn: ok }));\nprocess.exit(ok ? 0 : 1);\n`,
      "utf8",
    );
    chmodSync(fakeClaude, 0o700);

    const fakeCodex = join(root, "fake-codex");
    writeFileSync(
      fakeCodex,
      `#!${process.execPath}\nif (process.env.CODEX_HOME === ${JSON.stringify(codexDir)} && !process.env.CLAUDE_CONFIG_DIR) { console.log("Not logged in"); process.exit(1); }\nconsole.log("Logged in using ChatGPT");\n`,
      "utf8",
    );
    chmodSync(fakeCodex, 0o700);

    const claudeAccount = makeAccount({ id: "claude-live", provider: "anthropic", profileDir: claudeDir });
    const claudeStatus = await inspectAccountAuthStatus(claudeAccount, { claudeBinary: fakeClaude });
    expect(claudeStatus.authState).toBe("ready");

    const codexAccount = makeAccount({ id: "codex-live", provider: "openai", profileDir: codexDir });
    const codexStatus = await inspectAccountAuthStatus(codexAccount, { codexBinary: fakeCodex });
    expect(codexStatus.authState).toBe("needs_reauth");

    const symlinkAccount = makeAccount({ id: "bad-link", provider: "anthropic", profileDir: symlinkDir });
    const manager = new AccountReauthManager({
      reauthTimeoutMs: 250,
      spawner: () => createMockReauthProcess().handle,
    });
    await expect(manager.startReauth(symlinkAccount, "cli_login")).rejects.toMatchObject({
      status: 400,
      code: "INVALID_PROFILE_DIR",
    });

    const running = await startDaemonServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: join(root, "daemon-data"),
      coordinatorUsePty: false,
      harnessesOverride: [],
      accountReauthTimeoutMs: 250,
      accountAuthStatusProbe: () => Promise.resolve({ authState: "needs_reauth", reason: "Signed out." }),
      accountReauthSpawner: () => createMockReauthProcess().handle,
    });
    activeServers.push(running);

    await fetch(`${running.url}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "timeout-acc", provider: "claude", profileDir: claudeDir }),
    });
    const badMethod = await fetch(`${running.url}/api/accounts/timeout-acc/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "scrape_cookies" }),
    });
    expect(badMethod.status).toBe(400);

    const started = await fetch(`${running.url}/api/accounts/timeout-acc/reauth/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "cli_login" }),
    });
    expect(started.status).toBe(201);
    await Effect.runPromise(Effect.sleep(Duration.millis(320)));
    const afterTimeout = await fetch(`${running.url}/api/accounts/timeout-acc/reauth/status`);
    const body = (await afterTimeout.json()) as { ok: true; run: AccountReauthRunPublic | null };
    expect(body.run?.status).toBe("failed");
    expect(body.run?.error).toContain("timed out");
  });
});
