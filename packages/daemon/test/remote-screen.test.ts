// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildRemoteScreenSetupPlan,
  probeRemoteReadiness,
  startDaemonServer,
  validateRemoteScreenUrl,
  validateSafeScreenBindHost,
  type BootstrapEnableResponse,
  type BootstrapRedeemPendingResponse,
  type EnrollmentClaimResponse,
  type RemoteCommandRunner,
  type RemoteReadinessStatus,
  type RemoteScreenSetupPlan,
  type RunningDaemonServer,
} from "../src/index.vibe";
import { fetchHttp } from "./helpers.ts";

const tempDirs: string[] = [];
const servers: RunningDaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop();
    if (srv) await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const TAILSCALE_RUNNING_JSON = JSON.stringify({
  BackendState: "Running",
  CurrentTailnet: {
    Name: "studio.tailnet.ts.net",
    MagicDNSEnabled: true,
  },
  Self: {
    HostName: "mac-studio",
    DNSName: "mac-studio.tailnet.ts.net.",
    TailscaleIPs: ["100.64.0.12", "fd7a:115c:a1e0::12"],
  },
});

function createReadyRunner(): RemoteCommandRunner {
  return (binary, args) => {
    if (binary.includes("tailscale") && args[0] === "status") {
      return Promise.resolve({ stdout: TAILSCALE_RUNNING_JSON, stderr: "", exitCode: 0 });
    }
    if (binary === "/bin/launchctl" && args[1] === "system/com.apple.screensharing") {
      return Promise.resolve({
        stdout: "system/com.apple.screensharing = {\n\tstate = waiting\n\ttype = LaunchDaemon\n}\n",
        stderr: "",
        exitCode: 0,
      });
    }
    if (binary === "/usr/bin/pgrep" && args[1] === "screensharingd") {
      return Promise.resolve({ stdout: "4120\n", stderr: "", exitCode: 0 });
    }
    return Promise.resolve({ stdout: "", stderr: "not found", exitCode: 1 });
  };
}

async function mintReadGrant(baseUrl: string, adminToken: string): Promise<string> {
  const deviceId = `phone-${randomBytes(4).toString("hex")}`;
  const devicePublicKey = `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${deviceId.replace(/[^a-z0-9]/gi, "")}99887766`;
  const enabled = await fetchHttp(`${baseUrl}/api/pair/bootstrap/enable`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { rotate: true },
  });
  expect(enabled.status).toBe(200);
  const secret = (enabled.json as BootstrapEnableResponse).bootstrapRecord.bootstrapSecret;

  const pending = await fetchHttp(`${baseUrl}/api/pair/bootstrap/redeem`, {
    method: "POST",
    body: {
      bootstrapSecret: secret,
      deviceId,
      deviceLabel: "iPhone Remote",
      devicePublicKey,
      requestedScopes: ["read"],
    },
  });
  expect(pending.status).toBe(202);
  const pendingBody = pending.json as BootstrapRedeemPendingResponse;

  const approved = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingBody.enrollmentId}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
    body: { scopes: ["read"] },
  });
  expect(approved.status).toBe(200);

  const claimed = await fetchHttp(`${baseUrl}/api/pair/enrollments/${pendingBody.enrollmentId}/claim`, {
    method: "POST",
    body: {
      claimSecret: pendingBody.claimSecret,
      deviceId,
      devicePublicKey,
    },
  });
  expect(claimed.status).toBe(201);
  const claimBody = claimed.json as EnrollmentClaimResponse;
  if (claimBody.status !== "approved") throw new Error("Expected approved device grant");
  return claimBody.deviceToken;
}

describe("Remote & Screen URL / Bind-Host Validation", () => {
  test("accepts safe vnc/http/https screen URLs and refuses 0.0.0.0, ::, metadata hosts, credentials, and bad schemes", () => {
    expect(validateRemoteScreenUrl(null)).toEqual({ ok: true, url: null });
    expect(validateRemoteScreenUrl("")).toEqual({ ok: true, url: null });
    expect(validateRemoteScreenUrl("vnc://100.64.0.12")).toEqual({ ok: true, url: "vnc://100.64.0.12" });
    expect(validateRemoteScreenUrl("vnc://mac-studio.tailnet.ts.net:5900")).toEqual({
      ok: true,
      url: "vnc://mac-studio.tailnet.ts.net:5900",
    });
    expect(validateRemoteScreenUrl("https://mac-studio.tailnet.ts.net:6443/vnc.html")).toEqual({
      ok: true,
      url: "https://mac-studio.tailnet.ts.net:6443/vnc.html",
    });
    expect(validateRemoteScreenUrl("http://127.0.0.1:6080/vnc.html")).toEqual({
      ok: true,
      url: "http://127.0.0.1:6080/vnc.html",
    });

    for (const unsafeUrl of [
      "http://0.0.0.0:6080/vnc.html",
      "https://0.0.0.0:6443/vnc.html",
      "vnc://0.0.0.0:5900",
      "vnc://0.1.2.3:5900",
      "vnc://0x0:5900",
      "vnc://0000:5900",
      "http://[::]:6080/vnc.html",
      "vnc://[0:0:0:0:0:0:0:0]:5900",
      "http://[::ffff:0.0.0.0]:6080/vnc.html",
      "http://169.254.169.254/latest",
      "http://metadata.google.internal/",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "ftp://100.64.0.12/vnc",
      "ssh://100.64.0.12",
      "https://user:pass@mac-studio.tailnet.ts.net/vnc.html",
      "vnc://user:secret@100.64.0.12",
      "vnc://100.64.0.12\nmalicious",
    ]) {
      const checked = validateRemoteScreenUrl(unsafeUrl);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.code).toBe("INVALID_VNC_URL");
    }
  });

  test("bind host validation permits only loopback or Tailscale IPs and strictly refuses 0.0.0.0, ::, and LAN/public IPs", () => {
    expect(validateSafeScreenBindHost("127.0.0.1")).toEqual({ ok: true, host: "127.0.0.1", kind: "loopback" });
    expect(validateSafeScreenBindHost("::1")).toEqual({ ok: true, host: "::1", kind: "loopback" });
    expect(validateSafeScreenBindHost("100.64.0.12")).toEqual({ ok: true, host: "100.64.0.12", kind: "tailscale" });
    expect(validateSafeScreenBindHost("fd7a:115c:a1e0::12")).toEqual({
      ok: true,
      host: "fd7a:115c:a1e0::12",
      kind: "tailscale",
    });

    for (const unsafeHost of ["0.0.0.0", "::", "0:0:0:0:0:0:0:0", "192.168.1.10", "10.0.0.5", "8.8.8.8", "example.com", ""]) {
      const checked = validateSafeScreenBindHost(unsafeHost);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect(checked.code).toBe("INVALID_BIND_HOST");
    }
  });
});

describe("Hermetic Remote & Screen Readiness Probe", () => {
  test("detects full Tailscale + macOS Screen Sharing + websockify/noVNC + Keep-Awake readiness with safe commands", async () => {
    const status = await probeRemoteReadiness({
      platform: "darwin",
      port: 4390,
      tailscaleBinary: "/opt/homebrew/bin/tailscale",
      websockifyBinary: "/opt/homebrew/bin/websockify",
      novncWebDir: "/opt/homebrew/share/novnc",
      caffeinatePath: "/usr/bin/caffeinate",
      interfaces: {
        utun4: [{ address: "100.64.0.12", family: "IPv4", internal: false }],
        en0: [{ address: "192.168.1.44", family: "IPv4", internal: false }],
      },
      keepAwake: {
        enabled: true,
        supported: true,
        active: true,
        pid: 9912,
        reason: "2 working session(s)",
        workingSessions: 2,
        activeWaits: 0,
        since: 1_700_000_000_000,
      },
      runner: createReadyRunner(),
      tcpProbe: () => Promise.resolve(true),
      now: () => 1_700_000_050_000,
    });

    expect(status.ok).toBe(true);
    expect(status.readyForRemotePhone).toBe(true);
    expect(status.readyForScreenControl).toBe(true);
    expect(status.tailscale.running).toBe(true);
    expect(status.tailscale.magicDnsEnabled).toBe(true);
    expect(status.tailscale.magicDnsName).toBe("mac-studio.tailnet.ts.net");
    expect(status.tailscale.ipv4).toBe("100.64.0.12");
    expect(status.tailscale.daemonUrl).toBe("http://mac-studio.tailnet.ts.net:4390");
    expect(status.screenSharing.ready).toBe(true);
    expect(status.screenSharing.portOpen).toBe(true);
    expect(status.screenSharing.launchdLoaded).toBe(true);
    expect(status.screenSharing.processRunning).toBe(true);
    expect(status.screenSharing.tailscaleVncUrl).toBe("vnc://100.64.0.12");
    expect(status.screenSharing.magicDnsVncUrl).toBe("vnc://mac-studio.tailnet.ts.net");
    expect(status.recommendedScreenUrl).toBe("vnc://100.64.0.12");
    expect(status.novnc.ready).toBe(true);
    expect(status.novnc.loopbackCommand).toBe("websockify --web /opt/homebrew/share/novnc 127.0.0.1:6080 127.0.0.1:5900");
    expect(status.novnc.tailscaleServeCommand).toBe("tailscale serve --bg --https=6443 http://127.0.0.1:6080");
    expect(status.novnc.tailscaleBoundCommand).toBe("websockify --web /opt/homebrew/share/novnc 100.64.0.12:6080 127.0.0.1:5900");
    expect(status.novnc.tailscaleHttpsUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");
    expect(JSON.stringify(status)).not.toContain("0.0.0.0");
    expect(status.keepAwake.active).toBe(true);
    expect(status.setupHints).toHaveLength(0);

    const loopbackPlan = buildRemoteScreenSetupPlan(status);
    expect(loopbackPlan.ok).toBe(true);
    if (loopbackPlan.ok) {
      expect(loopbackPlan.plan.websockify.bindHost).toBe("127.0.0.1");
      expect(loopbackPlan.plan.websockify.command).not.toContain("0.0.0.0");
      expect(loopbackPlan.plan.websockify.novncUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");
      expect(loopbackPlan.plan.nodeScreenCommand).toBe("vibemux node screen local vnc://100.64.0.12");
    }

    const tailscalePlan = buildRemoteScreenSetupPlan(status, { bindMode: "tailscale" });
    expect(tailscalePlan.ok).toBe(true);
    if (tailscalePlan.ok) {
      expect(tailscalePlan.plan.websockify.bindHost).toBe("100.64.0.12");
      expect(tailscalePlan.plan.websockify.command).toBe(
        "websockify --web /opt/homebrew/share/novnc 100.64.0.12:6080 127.0.0.1:5900",
      );
      expect(tailscalePlan.plan.websockify.novncUrl).toBe("http://100.64.0.12:6080/vnc.html");
    }

    const unsafePlan = buildRemoteScreenSetupPlan(status, { bindHost: "0.0.0.0" });
    expect(unsafePlan.ok).toBe(false);
    if (!unsafePlan.ok) expect(unsafePlan.code).toBe("INVALID_BIND_HOST");
  });

  test("degrades gracefully with crisp setup hints when Tailscale, Screen Sharing, websockify, and Keep-Awake are absent", async () => {
    const status = await probeRemoteReadiness({
      platform: "darwin",
      port: 4390,
      tailscaleBinary: null,
      websockifyBinary: null,
      novncWebDir: null,
      caffeinatePath: "/usr/bin/caffeinate",
      interfaces: {},
      keepAwake: {
        enabled: false,
        supported: true,
        active: false,
        pid: null,
        reason: null,
        workingSessions: 0,
        activeWaits: 0,
        since: null,
      },
      runner: () => Promise.resolve({ stdout: "", stderr: "Could not find service", exitCode: 113 }),
      tcpProbe: () => Promise.resolve(false),
    });

    expect(status.readyForRemotePhone).toBe(false);
    expect(status.readyForScreenControl).toBe(false);
    expect(status.tailscale.installed).toBe(false);
    expect(status.tailscale.reachable).toBe(false);
    expect(status.screenSharing.ready).toBe(false);
    expect(status.screenSharing.tailscaleVncUrl).toBeNull();
    expect(status.novnc.ready).toBe(false);
    expect(status.novnc.bindHost).toBe("127.0.0.1");
    expect(status.novnc.loopbackCommand).not.toContain("0.0.0.0");
    expect(status.setupHints.map((h) => h.id)).toEqual([
      "install_tailscale",
      "enable_screen_sharing",
      "optional_novnc",
      "enable_keep_awake",
    ]);

    const tailscaleBindRejected = buildRemoteScreenSetupPlan(status, { bindMode: "tailscale" });
    expect(tailscaleBindRejected.ok).toBe(false);
  });

  test("reports installed-but-logged-out Tailscale state cleanly", async () => {
    const status = await probeRemoteReadiness({
      platform: "darwin",
      tailscaleBinary: "/opt/homebrew/bin/tailscale",
      websockifyBinary: null,
      novncWebDir: null,
      interfaces: {},
      runner: (binary) => {
        if (binary.includes("tailscale")) {
          return Promise.resolve({ stdout: JSON.stringify({ BackendState: "NeedsLogin" }), stderr: "", exitCode: 0 });
        }
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 1 });
      },
      tcpProbe: () => Promise.resolve(false),
    });

    expect(status.tailscale.installed).toBe(true);
    expect(status.tailscale.running).toBe(false);
    expect(status.tailscale.backendState).toBe("NeedsLogin");
    expect(status.setupHints.some((h) => h.id === "login_tailscale" && h.command === "tailscale up")).toBe(true);
  });
});

describe("Daemon HTTP Remote & Screen Control API", () => {
  test("serves /api/remote/status and /api/remote/screen-setup, allows scoped read grants, and blocks 0.0.0.0 screen URLs and bind hosts", async () => {
    const dataDir = makeTempDir("vibemux-remote-api-");
    const adminToken = `adm_${randomBytes(16).toString("hex")}`;
    const srv = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: adminToken,
      harnessesOverride: [{ id: "shell", available: true }],
      coordinatorUsePty: false,
      remoteProbeOptions: {
        platform: "darwin",
        tailscaleBinary: "/opt/homebrew/bin/tailscale",
        websockifyBinary: "/opt/homebrew/bin/websockify",
        novncWebDir: "/opt/homebrew/share/novnc",
        caffeinatePath: "/usr/bin/caffeinate",
        interfaces: {
          utun4: [{ address: "100.64.0.12", family: "IPv4", internal: false }],
        },
        runner: createReadyRunner(),
        tcpProbe: () => Promise.resolve(true),
      },
    });
    servers.push(srv);

    const statusRes = await fetchHttp(`${srv.url}/api/remote/status`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(statusRes.status).toBe(200);
    const statusBody = statusRes.json as RemoteReadinessStatus;
    expect(statusBody.ok).toBe(true);
    expect(statusBody.tailscale.ipv4).toBe("100.64.0.12");
    expect(statusBody.screenSharing.tailscaleVncUrl).toBe("vnc://100.64.0.12");
    expect(statusBody.readyForScreenControl).toBe(true);

    const setupRes = await fetchHttp(`${srv.url}/api/remote/screen-setup?bind=tailscale`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(setupRes.status).toBe(200);
    const setupBody = setupRes.json as RemoteScreenSetupPlan;
    expect(setupBody.websockify.bindHost).toBe("100.64.0.12");
    expect(setupBody.websockify.command).toContain("100.64.0.12:6080");
    expect(setupBody.websockify.command).not.toContain("0.0.0.0");

    const badBindRes = await fetchHttp(`${srv.url}/api/remote/screen-setup?bindHost=0.0.0.0`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(badBindRes.status).toBe(400);
    expect((badBindRes.json as { readonly code?: string }).code).toBe("INVALID_BIND_HOST");

    const badScreenRes = await fetchHttp(`${srv.url}/api/nodes/local/screen`, {
      method: "PUT",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { vncUrl: "http://0.0.0.0:6080/vnc.html" },
    });
    expect(badScreenRes.status).toBe(400);
    expect((badScreenRes.json as { readonly code?: string }).code).toBe("INVALID_VNC_URL");

    const setScreenRes = await fetchHttp(`${srv.url}/api/nodes/local/screen`, {
      method: "PUT",
      headers: { authorization: `Bearer ${adminToken}` },
      body: { vncUrl: "https://mac-studio.tailnet.ts.net:6443/vnc.html" },
    });
    expect(setScreenRes.status).toBe(200);

    const readToken = await mintReadGrant(srv.url, adminToken);
    const scopedStatusRes = await fetchHttp(`${srv.url}/api/remote/status`, {
      headers: { authorization: `Bearer ${readToken}` },
    });
    expect(scopedStatusRes.status).toBe(200);
    const scopedBody = scopedStatusRes.json as RemoteReadinessStatus;
    expect(scopedBody.screenSharing.configuredUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");
    expect(scopedBody.recommendedScreenUrl).toBe("https://mac-studio.tailnet.ts.net:6443/vnc.html");
  });
});
