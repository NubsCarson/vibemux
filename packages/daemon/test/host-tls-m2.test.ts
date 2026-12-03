// spec/core/bridge.md, "Story: Prompt any agent on any machine through any other agent with approval gates and audit"
import { X509Certificate, createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PassThrough } from "node:stream";
import { Duration, Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import {
  DaemonStore,
  GLASS_FLAG_CODEC_CONFIG,
  GLASS_FLAG_KEYFRAME,
  HOST_TLS_CERT_FILE,
  HOST_TLS_DIR_NAME,
  HOST_TLS_KEY_FILE,
  computeCertDerSha256Fingerprint,
  ensurePersistentHostTlsMaterial,
  inspectHostTlsCertificate,
  parsePairingUrl,
  resolveSmartPairingNetwork,
  startDaemonServer,
  type AccountAuthProfileStatus,
  type AccountReauthProcessHandle,
  type AccountReauthRunPublic,
  type BootstrapEnableResponse,
  type BootstrapRedeemPendingResponse,
  type BootstrapStatusResponse,
  type EnrollmentApproveResponse,
  type EnrollmentClaimResponse,
  type GlassSessionState,
  type PairingCreateResult,
  type PairingInterfaceMap,
  type ProjectRecord,
  type RunningDaemonServer,
  type SessionRecord,
} from "../src/index.vibe";

const tempDirs: string[] = [];
const runningServers: RunningDaemonServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (runningServers.length > 0) {
    const srv = runningServers.pop();
    if (srv) {
      await srv.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface JsonResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly data: T;
  readonly peerCertDerSha256?: string;
}

function httpsJsonRequest<T = Record<string, unknown>>(
  port: number,
  method: string,
  path: string,
  options: {
    readonly caPem: string;
    readonly token?: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
  },
): Promise<JsonResult<T>> {
  return new Promise((resolveReq, rejectReq) => {
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const req = https.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        ca: options.caPem,
        headers: {
          accept: "application/json",
          ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          ...(payload !== undefined
            ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) }
            : {}),
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const socket = res.socket as { readonly getPeerCertificate?: () => { readonly raw?: Buffer } };
        const peerRaw = socket.getPeerCertificate?.().raw;
        const peerCertDerSha256 =
          peerRaw && peerRaw.byteLength > 0
            ? createHash("sha256").update(peerRaw).digest("hex").toUpperCase()
            : undefined;
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed: unknown = {};
          if (raw.trim().length > 0) {
            try {
              parsed = JSON.parse(raw) as unknown;
            } catch {
              parsed = { raw };
            }
          }
          resolveReq({
            status: res.statusCode ?? 0,
            data: parsed as T,
            ...(peerCertDerSha256 !== undefined ? { peerCertDerSha256 } : {}),
          });
        });
      },
    );
    req.once("error", rejectReq);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

async function httpJsonRequest<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  path: string,
  options?: {
    readonly token?: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
  },
): Promise<JsonResult<T>> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      accept: "application/json",
      ...(options?.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(options?.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options?.headers ?? {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  let data: unknown = {};
  if (text.trim().length > 0) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = { raw: text };
    }
  }
  return { status: res.status, data: data as T };
}

async function mintScopedGrant(
  baseUrl: string,
  adminToken: string,
  scopes: readonly string[],
  deviceId = "ios-m2-device",
): Promise<{ readonly deviceToken: string; readonly grantId: string }> {
  const enabled = await httpJsonRequest<BootstrapEnableResponse>(baseUrl, "POST", "/api/pair/bootstrap/enable", {
    token: adminToken,
    body: {},
  });
  expect(enabled.status).toBe(200);
  const redeemed = await httpJsonRequest<BootstrapRedeemPendingResponse>(baseUrl, "POST", "/api/pair/bootstrap/redeem", {
    body: {
      bootstrapSecret: enabled.data.bootstrapRecord.bootstrapSecret,
      deviceId,
      deviceLabel: `Device ${deviceId}`,
      devicePublicKey: `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${deviceId.replace(/[^a-z0-9]/gi, "")}11223344`,
      requestedScopes: scopes,
    },
  });
  expect(redeemed.status).toBe(202);
  const approved = await httpJsonRequest<EnrollmentApproveResponse>(
    baseUrl,
    "POST",
    `/api/pair/enrollments/${redeemed.data.enrollmentId}/approve`,
    { token: adminToken, body: { scopes } },
  );
  expect(approved.status).toBe(200);
  const claimed = await httpJsonRequest<EnrollmentClaimResponse>(
    baseUrl,
    "POST",
    `/api/pair/enrollments/${redeemed.data.enrollmentId}/claim`,
    {
      body: {
        claimSecret: redeemed.data.claimSecret,
        deviceId,
        devicePublicKey: `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE${deviceId.replace(/[^a-z0-9]/gi, "")}11223344`,
      },
    },
  );
  expect(claimed.status).toBe(201);
  if (claimed.data.status !== "approved") {
    throw new Error("Expected approved claim response");
  }
  return { deviceToken: claimed.data.deviceToken, grantId: claimed.data.grant.grantId };
}

async function openHostEventsCapture(
  baseUrl: string,
  sessionId: string,
  adminToken: string,
  hostSecret: string,
): Promise<{
  readonly events: { readonly event: string; readonly data: Record<string, unknown> }[];
  readonly waitForEvent: (name: string, predicate?: (data: Record<string, unknown>) => boolean) => Promise<void>;
  readonly close: () => void;
}> {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}/api/window-glass/sessions/${sessionId}/host-events`, {
    headers: {
      authorization: `Bearer ${adminToken}`,
      "x-glass-host-secret": hostSecret,
    },
    signal: controller.signal,
  });
  expect(res.status).toBe(200);
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Missing SSE body reader");
  const decoder = new TextDecoder();
  const events: { readonly event: string; readonly data: Record<string, unknown> }[] = [];
  const waiters = new Set<() => void>();
  const notifyWaiters = (): void => {
    for (const wake of [...waiters]) {
      wake();
    }
  };
  let buffer = "";

  void (async () => {
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const rawChunk: unknown = chunk.value;
        if (rawChunk instanceof Uint8Array) {
          buffer += decoder.decode(rawChunk, { stream: true });
        }
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          let eventName = "message";
          let dataLine = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice("event:".length).trim();
            if (line.startsWith("data:")) dataLine += line.slice("data:".length).trim();
          }
          if (dataLine.length > 0) {
            try {
              events.push({ event: eventName, data: JSON.parse(dataLine) as Record<string, unknown> });
            } catch {
              events.push({ event: eventName, data: { raw: dataLine } });
            }
            notifyWaiters();
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
      return;
    } finally {
      notifyWaiters();
    }
  })();

  const waitForEvent = async (
    name: string,
    predicate?: (data: Record<string, unknown>) => boolean,
  ): Promise<void> => {
    const matches = (): boolean => events.some((ev) => ev.event === name && (!predicate || predicate(ev.data)));
    if (matches()) return;
    const timeoutSignal = AbortSignal.timeout(3000);
    await new Promise<void>((resolveWait, rejectWait) => {
      const cleanup = (): void => {
        waiters.delete(onUpdate);
        timeoutSignal.removeEventListener("abort", onAbort);
      };
      const onUpdate = (): void => {
        if (matches()) {
          cleanup();
          resolveWait();
        }
      };
      const onAbort = (): void => {
        cleanup();
        rejectWait(new Error(`Timed out waiting for host SSE event ${name}`));
      };
      waiters.add(onUpdate);
      timeoutSignal.addEventListener("abort", onAbort, { once: true });
      if (matches()) {
        onUpdate();
      }
    });
  };

  await waitForEvent("ready");
  return {
    events,
    waitForEvent,
    close: () => {
      controller.abort();
      void reader.cancel().catch(() => undefined);
    },
  };
}

describe('Milestone 2 Host TLS, Mullvad-Friendly LAN Posture, External Window Fencing, Auth Scopes & Project Pinning (spec/core/bridge.md, "Single-window Window Glass input fails closed on focus, Secure Input, screen lock, identity, and Accessibility")', () => {
  test("persistent ECDSA P-256 cert SANs, 0600 key perms, reuse, LAN IP change & <30d expiry auto-regeneration", () => {
    const dataDir = makeTempDir("vibemux-tls-unit-");
    const mullvadLanInterfaces: PairingInterfaceMap = {
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      en0: [{ address: "192.168.42.19", family: "IPv4", internal: false }],
      utun4: [
        { address: "10.66.12.88", family: "IPv4", internal: false },
        { address: "fe80::1234", family: "IPv6", internal: false },
      ],
    };

    const first = ensurePersistentHostTlsMaterial({
      dataDir,
      interfaces: mullvadLanInterfaces,
      now: new Date("2026-01-01T00:00:00Z"),
    });
    expect(first.regenerated).toBe(true);
    expect(first.tlsFingerprintSha256).toMatch(/^[0-9A-F]{64}$/);
    expect(first.tlsFingerprintSha256).toBe(computeCertDerSha256Fingerprint(first.certPem));
    expect(first.dnsSans).toContain("localhost");
    expect(first.ipSans).toContain("127.0.0.1");
    expect(first.ipSans).toContain("::1");
    expect(first.ipSans).toContain("192.168.42.19");
    expect(first.ipSans).not.toContain("10.66.12.88");

    const keyMode = statSync(first.keyPath).mode & 0o777;
    expect(keyMode).toBe(0o600);

    const parsedX509 = new X509Certificate(readFileSync(first.certPath, "utf8"));
    expect(parsedX509.publicKey.asymmetricKeyType).toBe("ec");
    expect(parsedX509.verify(parsedX509.publicKey)).toBe(true);

    const reused = ensurePersistentHostTlsMaterial({
      dataDir,
      interfaces: {
        ...mullvadLanInterfaces,
        utun4: [{ address: "10.68.99.5", family: "IPv4", internal: false }],
      },
      now: new Date("2026-06-01T00:00:00Z"),
    });
    expect(reused.regenerated).toBe(false);
    expect(reused.tlsFingerprintSha256).toBe(first.tlsFingerprintSha256);

    const lanChanged = ensurePersistentHostTlsMaterial({
      dataDir,
      interfaces: {
        en0: [{ address: "192.168.42.99", family: "IPv4", internal: false }],
        utun4: [{ address: "10.68.99.5", family: "IPv4", internal: false }],
      },
      now: new Date("2026-06-01T00:00:00Z"),
    });
    expect(lanChanged.regenerated).toBe(true);
    expect(lanChanged.tlsFingerprintSha256).not.toBe(first.tlsFingerprintSha256);
    expect(lanChanged.ipSans).toContain("192.168.42.99");
    expect(lanChanged.ipSans).not.toContain("192.168.42.19");

    const inspected = inspectHostTlsCertificate(lanChanged.certPem);
    const almostExpiredNow = new Date(inspected.validToMs - 20 * 24 * 60 * 60 * 1000);
    const renewed = ensurePersistentHostTlsMaterial({
      dataDir,
      interfaces: {
        en0: [{ address: "192.168.42.99", family: "IPv4", internal: false }],
      },
      now: almostExpiredNow,
    });
    expect(renewed.regenerated).toBe(true);
    expect(renewed.tlsFingerprintSha256).not.toBe(lanChanged.tlsFingerprintSha256);
  });

  test("rejects dangling symlinks at TLS cert, key, and tls directory targets", () => {
    const keyLinkRoot = makeTempDir("vibemux-tls-dangling-key-");
    const keyTlsDir = join(keyLinkRoot, HOST_TLS_DIR_NAME);
    mkdirSync(keyTlsDir, { recursive: true, mode: 0o700 });
    const danglingKeyPath = join(keyTlsDir, HOST_TLS_KEY_FILE);
    symlinkSync(join(keyLinkRoot, "nonexistent-key-target.pem"), danglingKeyPath);
    expect(() => ensurePersistentHostTlsMaterial({ dataDir: keyLinkRoot })).toThrow(/Refusing symlink TLS file/);
    expect(lstatSync(danglingKeyPath).isSymbolicLink()).toBe(true);

    const certLinkRoot = makeTempDir("vibemux-tls-dangling-cert-");
    const certTlsDir = join(certLinkRoot, HOST_TLS_DIR_NAME);
    mkdirSync(certTlsDir, { recursive: true, mode: 0o700 });
    const danglingCertPath = join(certTlsDir, HOST_TLS_CERT_FILE);
    symlinkSync(join(certLinkRoot, "nonexistent-cert-target.pem"), danglingCertPath);
    expect(() => ensurePersistentHostTlsMaterial({ dataDir: certLinkRoot })).toThrow(/Refusing symlink TLS file/);
    expect(lstatSync(danglingCertPath).isSymbolicLink()).toBe(true);
    expect(() => lstatSync(join(certTlsDir, HOST_TLS_KEY_FILE))).toThrow();

    const dirLinkRoot = makeTempDir("vibemux-tls-dangling-dir-");
    const danglingTlsDir = join(dirLinkRoot, HOST_TLS_DIR_NAME);
    symlinkSync(join(dirLinkRoot, "nonexistent-tls-dir"), danglingTlsDir);
    expect(() => ensurePersistentHostTlsMaterial({ dataDir: dirLinkRoot })).toThrow(
      /Refusing non-directory or symlink TLS directory/,
    );
    expect(lstatSync(danglingTlsDir).isSymbolicLink()).toBe(true);
  });

  test("real Node https TLS server serves exact pinned fingerprint, Mullvad-friendly lanPosture, and TLS transportSecurity on bootstrap redeem/claim", async () => {
    const dataDir = makeTempDir("vibemux-tls-srv-");
    const adminToken = `adm_${randomBytes(16).toString("hex")}`;
    const mullvadInterfaces: PairingInterfaceMap = {
      lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
      en0: [{ address: "192.168.88.24", family: "IPv4", internal: false }],
      utun5: [{ address: "10.64.22.7", family: "IPv4", internal: false }],
    };

    const smartPosture = resolveSmartPairingNetwork({
      port: 4390,
      tls: true,
      interfaces: mullvadInterfaces,
    });
    expect(smartPosture.preferredKind).toBe("lan");
    expect(smartPosture.baseUrl).toBe("https://192.168.88.24:4390");
    expect(smartPosture.lanPosture?.vpnActive).toBe(true);
    expect(smartPosture.lanPosture?.vpnTunnelInterfaces).toEqual(["utun5"]);
    expect(smartPosture.lanPosture?.directLanReachableHint).toBe(true);
    expect(smartPosture.lanPosture?.mode).toBe("tls_lan_with_vpn");
    expect(smartPosture.lanPosture?.summary).toBe("TLS Cert-Pinned (Mullvad-Friendly LAN)");

    const srv = await startDaemonServer({
      dataDir,
      host: "0.0.0.0",
      port: 0,
      token: adminToken,
      tls: true,
      tlsInterfaces: mullvadInterfaces,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv);

    expect(srv.tls).toBe(true);
    expect(srv.url.startsWith("https://")).toBe(true);
    expect(srv.tlsFingerprintSha256).toMatch(/^[0-9A-F]{64}$/);
    expect(srv.tlsCertPath).toBeTruthy();
    const caPem = readFileSync(srv.tlsCertPath!, "utf8");
    const expectedFp = srv.tlsFingerprintSha256!;

    const health = await httpsJsonRequest<{
      readonly ok: boolean;
      readonly tls: boolean;
      readonly tlsFingerprintSha256?: string;
    }>(srv.port, "GET", "/api/health", { caPem, token: adminToken });
    expect(health.status).toBe(200);
    expect(health.peerCertDerSha256).toBe(expectedFp);
    expect(health.data.tls).toBe(true);
    expect(health.data.tlsFingerprintSha256).toBe(expectedFp);

    const status = await httpsJsonRequest<BootstrapStatusResponse>(srv.port, "GET", "/api/pair/bootstrap/status", {
      caPem,
      token: adminToken,
    });
    expect(status.status).toBe(200);
    expect(status.data.tlsFingerprintSha256).toBe(expectedFp);
    expect(status.data.endpoints.some((ep) => ep === `https://192.168.88.24:${String(srv.port)}`)).toBe(true);

    const enabled = await httpsJsonRequest<BootstrapEnableResponse>(srv.port, "POST", "/api/pair/bootstrap/enable", {
      caPem,
      token: adminToken,
      body: {},
    });
    expect(enabled.status).toBe(200);
    expect(enabled.data.bootstrapRecord.tlsFingerprintSha256).toBe(expectedFp);
    expect(enabled.data.bootstrapRecord.endpoints.every((ep) => ep.startsWith("https://"))).toBe(true);

    const pairCreated = await httpsJsonRequest<PairingCreateResult>(srv.port, "POST", "/api/pair/create", {
      caPem,
      token: adminToken,
      body: {},
    });
    expect(pairCreated.status).toBe(201);
    expect(pairCreated.data.tlsFingerprintSha256).toBe(expectedFp);
    expect(pairCreated.data.url).toBe(`https://192.168.88.24:${String(srv.port)}`);
    expect(pairCreated.data.network.lanPosture?.vpnActive).toBe(true);
    expect(pairCreated.data.network.lanPosture?.vpnTunnelInterfaces).toEqual(["utun5"]);
    expect(pairCreated.data.network.lanPosture?.mode).toBe("tls_lan_with_vpn");

    const parsedPair = parsePairingUrl(pairCreated.data.fragmentUrl);
    expect(parsedPair.baseUrl).toBe(`https://192.168.88.24:${String(srv.port)}`);
    expect(parsedPair.code).toBe(pairCreated.data.code);
    expect(parsedPair.tlsFingerprintSha256).toBe(expectedFp);

    const redeemed = await httpsJsonRequest<BootstrapRedeemPendingResponse>(
      srv.port,
      "POST",
      "/api/pair/bootstrap/redeem",
      {
        caPem,
        body: {
          bootstrapSecret: enabled.data.bootstrapRecord.bootstrapSecret,
          deviceId: "iphone-tls-lan",
          deviceLabel: "iPhone Over TLS LAN",
          devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtlslan112233445566",
          requestedScopes: ["read", "glass:watch"],
        },
      },
    );
    expect(redeemed.status).toBe(202);
    expect(redeemed.data.transportSecurity).toBe("tls");

    const approved = await httpsJsonRequest<EnrollmentApproveResponse>(
      srv.port,
      "POST",
      `/api/pair/enrollments/${redeemed.data.enrollmentId}/approve`,
      { caPem, token: adminToken, body: { scopes: ["read", "glass:watch"] } },
    );
    expect(approved.status).toBe(200);

    const claimed = await httpsJsonRequest<EnrollmentClaimResponse>(
      srv.port,
      "POST",
      `/api/pair/enrollments/${redeemed.data.enrollmentId}/claim`,
      {
        caPem,
        body: {
          claimSecret: redeemed.data.claimSecret,
          deviceId: "iphone-tls-lan",
          devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEtlslan112233445566",
        },
      },
    );
    expect(claimed.status).toBe(201);
    expect(claimed.data.status).toBe("approved");
    expect(claimed.data.transportSecurity).toBe("tls");
  });

  test("M2 external_window consent gate, paired_legacy hard block, Watch-Only without Accessibility, full Take Over with Accessibility, and minimize/focus/close auto-release", async () => {
    const dataDir = makeTempDir("vibemux-m2-glass-");
    const adminToken = `adm_${randomBytes(16).toString("hex")}`;
    const srv = await startDaemonServer({
      dataDir,
      host: "0.0.0.0",
      port: 0,
      token: adminToken,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv);
    const baseUrl = `http://127.0.0.1:${String(srv.port)}`;

    const phone = await mintScopedGrant(baseUrl, adminToken, ["read", "glass:watch", "glass:control"], "iphone-m2-ctrl");

    const pairCreate = await httpJsonRequest<PairingCreateResult>(baseUrl, "POST", "/api/pair/create", {
      token: adminToken,
      body: { baseUrl },
    });
    const pairRedeem = await httpJsonRequest<{ readonly token: string }>(baseUrl, "POST", "/api/pair/redeem", {
      body: { code: pairCreate.data.code, label: "legacy-qr-phone" },
    });
    const legacyToken = pairRedeem.data.token;

    const baseExternalBody = {
      windowId: "cg-win-777",
      windowInstanceId: "ext-inst-777",
      ownerPid: 4242,
      appBundleId: "com.example.WindowGlassQA",
      title: "Window Glass QA",
      sourceKind: "external_window",
      widthPx: 1280,
      heightPx: 800,
    };

    for (const badConsent of [
      {},
      { externalWindowOptIn: true, pickerConsentVerified: true, screenRecordingGranted: false },
      { externalWindowOptIn: true, pickerConsentVerified: false, screenRecordingGranted: true },
      { externalWindowOptIn: false, pickerConsentVerified: true, screenRecordingGranted: true },
    ]) {
      const rejected = await httpJsonRequest(baseUrl, "POST", "/api/window-glass/sessions", {
        token: adminToken,
        body: { ...baseExternalBody, ...badConsent },
      });
      expect(rejected.status).toBe(403);
      expect(rejected.data.code).toBe("EXTERNAL_WINDOW_CONSENT_REQUIRED");
    }

    const created = await httpJsonRequest<{
      readonly ok: true;
      readonly session: GlassSessionState;
      readonly hostSecret: string;
    }>(baseUrl, "POST", "/api/window-glass/sessions", {
      token: adminToken,
      body: {
        ...baseExternalBody,
        allowLegacySyntheticDemo: true,
        externalWindowOptIn: true,
        pickerConsentVerified: true,
        screenRecordingGranted: true,
        accessibilityGranted: false,
      },
    });
    expect(created.status).toBe(201);
    const { session, hostSecret } = created.data;
    expect(session.window.sourceKind).toBe("external_window");
    expect(session.legacySyntheticDemoAllowed).toBe(false);
    expect(session.accessibilityGranted).toBe(false);
    expect(session.window.windowMinimized).toBe(false);

    const legacyList = await httpJsonRequest<{ readonly sessions: GlassSessionState[] }>(
      baseUrl,
      "GET",
      "/api/window-glass/sessions",
      { token: legacyToken },
    );
    expect(legacyList.status).toBe(200);
    expect(legacyList.data.sessions).toHaveLength(0);

    const legacyGet = await httpJsonRequest(baseUrl, "GET", `/api/window-glass/sessions/${session.sessionId}`, {
      token: legacyToken,
    });
    expect(legacyGet.status).toBe(403);
    expect(legacyGet.data.code).toBe("GLASS_GRANT_REQUIRED");

    const legacyTakeover = await httpJsonRequest(
      baseUrl,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: legacyToken,
        body: {
          clientId: "legacy-client",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
        },
      },
    );
    expect(legacyTakeover.status).toBe(403);
    expect(legacyTakeover.data.code).toBe("GLASS_GRANT_REQUIRED");

    const watchList = await httpJsonRequest<{ readonly sessions: GlassSessionState[] }>(
      baseUrl,
      "GET",
      "/api/window-glass/sessions",
      { token: phone.deviceToken },
    );
    expect(watchList.status).toBe(200);
    expect(watchList.data.sessions).toHaveLength(1);
    expect(watchList.data.sessions[0]?.accessibilityGranted).toBe(false);

    const keyframeReq = await httpJsonRequest(baseUrl, "POST", `/api/window-glass/sessions/${session.sessionId}/keyframe`, {
      token: phone.deviceToken,
      body: { clientId: "iphone-m2" },
    });
    expect(keyframeReq.status).toBe(200);

    const frameIngest = await fetch(`${baseUrl}/api/window-glass/sessions/${session.sessionId}/frames`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "x-glass-host-secret": hostSecret,
        "x-glass-frame-seq": "1",
        "x-glass-codec": "h264",
        "x-glass-flags": String(GLASS_FLAG_CODEC_CONFIG | GLASS_FLAG_KEYFRAME),
        "x-glass-capture-ms": String(Date.now()),
        "x-glass-encode-us": "500",
        "x-glass-echo-input-seq": "0",
      },
      body: Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1f]),
    });
    expect(frameIngest.status).toBe(200);

    const blockedTakeover = await httpJsonRequest(
      baseUrl,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: phone.deviceToken,
        body: {
          clientId: "iphone-m2",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
          expectedOwnerPid: session.window.ownerPid,
        },
      },
    );
    expect(blockedTakeover.status).toBe(409);
    expect(blockedTakeover.data.code).toBe("ACCESSIBILITY_REQUIRED");

    const blockedInput = await httpJsonRequest(baseUrl, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "iphone-m2",
        controlEpoch: 0,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        expectedOwnerPid: session.window.ownerPid,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5, button: "left" },
      },
    });
    expect(blockedInput.status).toBe(409);
    expect(blockedInput.data.code).toBe("ACCESSIBILITY_REQUIRED");

    const hostSse = await openHostEventsCapture(baseUrl, session.sessionId, adminToken, hostSecret);
    try {
      const enableAx = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { accessibilityGranted: true },
        },
      );
      expect(enableAx.status).toBe(200);
      expect(enableAx.data.session.accessibilityGranted).toBe(true);

      const takeover = await httpJsonRequest<{ readonly session: GlassSessionState; readonly controlEpoch: number }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
            expectedOwnerPid: session.window.ownerPid,
          },
        },
      );
      expect(takeover.status).toBe(200);
      expect(takeover.data.session.status).toBe("controlled");
      const epoch1 = takeover.data.controlEpoch;

      const inputOk = await httpJsonRequest(baseUrl, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
        token: phone.deviceToken,
        body: {
          clientId: "iphone-m2",
          controlEpoch: epoch1,
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
          expectedOwnerPid: session.window.ownerPid,
          inputSeq: 1,
          clientSentMs: Date.now(),
          event: { kind: "click", xNorm: 0.4, yNorm: 0.6, button: "left" },
        },
      });
      expect(inputOk.status).toBe(200);
      await hostSse.waitForEvent("glass.input", (data) => data.inputSeq === 1);

      const minimized = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { windowMinimized: true },
        },
      );
      expect(minimized.status).toBe(200);
      expect(minimized.data.session.status).toBe("watching");
      expect(minimized.data.session.window.windowMinimized).toBe(true);
      await hostSse.waitForEvent("glass.control", (data) => data.reason === "window_minimized");

      const takeoverWhileMinimized = await httpJsonRequest(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
          },
        },
      );
      expect(takeoverWhileMinimized.status).toBe(409);
      expect(takeoverWhileMinimized.data.code).toBe("WINDOW_NOT_FOCUSED");

      const restored = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { windowMinimized: false, focused: true },
        },
      );
      expect(restored.status).toBe(200);

      const takeover2 = await httpJsonRequest<{ readonly session: GlassSessionState; readonly controlEpoch: number }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
          },
        },
      );
      expect(takeover2.status).toBe(200);

      const unfocused = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { focused: false },
        },
      );
      expect(unfocused.status).toBe(200);
      expect(unfocused.data.session.status).toBe("watching");
      await hostSse.waitForEvent("glass.control", (data) => data.reason === "focus_lost");

      expect(
        (
          await httpJsonRequest(baseUrl, "POST", `/api/window-glass/sessions/${session.sessionId}/state`, {
            token: adminToken,
            headers: { "x-glass-host-secret": hostSecret },
            body: { focused: true },
          })
        ).status,
      ).toBe(200);
      const takeover3 = await httpJsonRequest<{ readonly session: GlassSessionState; readonly controlEpoch: number }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
          },
        },
      );
      expect(takeover3.status).toBe(200);

      const revokedAx = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { accessibilityGranted: false },
        },
      );
      expect(revokedAx.status).toBe(200);
      expect(revokedAx.data.session.status).toBe("watching");
      expect(revokedAx.data.session.accessibilityGranted).toBe(false);
      await hostSse.waitForEvent("glass.control", (data) => data.reason === "accessibility_revoked");

      const afterAxRevokedInput = await httpJsonRequest(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/input`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            controlEpoch: takeover3.data.controlEpoch,
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
            inputSeq: 2,
            clientSentMs: Date.now(),
            event: { kind: "click", xNorm: 0.5, yNorm: 0.5, button: "left" },
          },
        },
      );
      expect(afterAxRevokedInput.status).toBe(409);
      expect(afterAxRevokedInput.data.code).toBe("ACCESSIBILITY_REQUIRED");

      const closed = await httpJsonRequest<{ readonly session: GlassSessionState }>(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/state`,
        {
          token: adminToken,
          headers: { "x-glass-host-secret": hostSecret },
          body: { windowClosed: true },
        },
      );
      expect(closed.status).toBe(200);
      expect(closed.data.session.status).toBe("stopped");
      expect(closed.data.session.stopReason).toBe("window_closed");
      await hostSse.waitForEvent("glass.stop", (data) => data.stopReason === "window_closed");

      const afterCloseTakeover = await httpJsonRequest(
        baseUrl,
        "POST",
        `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        {
          token: phone.deviceToken,
          body: {
            clientId: "iphone-m2",
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
          },
        },
      );
      expect(afterCloseTakeover.status).toBe(409);
      expect(afterCloseTakeover.data.code).toBe("WINDOW_GLASS_STOPPED");
    } finally {
      hostSse.close();
    }
  });

  test("read-scoped device_grant allowed on GET auth-profiles/auth-status/reauth/status with redaction and denied 403 ADMIN_REQUIRED on reauth/* & project account pinning", async () => {
    const root = makeTempDir("vibemux-m2-scopes-");
    const dataDir = join(root, "data");
    const profileDir = join(root, "claude-profile");
    const repoDir = join(root, "repo");
    mkdirSync(profileDir, { recursive: true });
    mkdirSync(repoDir, { recursive: true });

    const mockStdout = new PassThrough();
    const mockStderr = new PassThrough();
    const mockEmitter = new EventEmitter();
    const mockHandle: AccountReauthProcessHandle = {
      stdout: mockStdout,
      stderr: mockStderr,
      kill: () => true,
      onExit: (listener) => {
        mockEmitter.once("exit", listener);
      },
      onError: (listener) => {
        mockEmitter.once("error", listener);
      },
    };

    const adminToken = `adm_${randomBytes(16).toString("hex")}`;
    const srv = await startDaemonServer({
      dataDir,
      host: "0.0.0.0",
      port: 0,
      token: adminToken,
      harnessesOverride: [],
      coordinatorUsePty: false,
      accountAuthStatusProbe: () => Promise.resolve({ authState: "ready", reason: "Signed in." }),
      accountReauthSpawner: () => mockHandle,
    });
    runningServers.push(srv);
    const baseUrl = `http://127.0.0.1:${String(srv.port)}`;

    const regAcc = await httpJsonRequest(baseUrl, "POST", "/api/accounts", {
      token: adminToken,
      body: { id: "claude-work", provider: "claude", label: "Work Claude", profileDir },
    });
    expect(regAcc.status).toBe(201);

    const regProj = await httpJsonRequest<{ readonly project: ProjectRecord }>(baseUrl, "POST", "/api/projects", {
      token: adminToken,
      body: { id: "proj-scope", name: "Scope Project", rootPath: repoDir, harness: "claude" },
    });
    expect(regProj.status).toBe(201);

    const startedReauth = await httpJsonRequest(baseUrl, "POST", "/api/accounts/claude-work/reauth/start", {
      token: adminToken,
      body: { method: "cli_login" },
    });
    expect(startedReauth.status).toBe(201);
    mockStdout.write(
      "Host diagnostic line\nOpen https://claude.ai/oauth/authorize?client_id=abc&access_token=LEAK_SECRET&state=ok\nCode: WDJB-MJHT\n",
    );
    await Effect.runPromise(Effect.sleep(Duration.millis(20)));

    const adminStatus = await httpJsonRequest<{
      readonly ok: true;
      readonly run: AccountReauthRunPublic | null;
      readonly profile: AccountAuthProfileStatus;
    }>(baseUrl, "GET", "/api/accounts/claude-work/reauth/status", { token: adminToken });
    expect(adminStatus.status).toBe(200);
    expect(adminStatus.data.profile.profileDir).toBe(profileDir);
    expect(adminStatus.data.run?.safeOutputTail).toContain("Host diagnostic line");
    expect(adminStatus.data.run?.detectedAuthUrl).toBe("https://claude.ai/oauth/authorize?client_id=abc&state=ok");
    expect(JSON.stringify(adminStatus.data)).not.toContain("LEAK_SECRET");

    const readGrant = await mintScopedGrant(baseUrl, adminToken, ["read"], "iphone-read-only");
    const glassOnlyGrant = await mintScopedGrant(baseUrl, adminToken, ["glass:watch"], "iphone-glass-only");

    const pairCreate = await httpJsonRequest<PairingCreateResult>(baseUrl, "POST", "/api/pair/create", {
      token: adminToken,
      body: { baseUrl },
    });
    const pairRedeem = await httpJsonRequest<{ readonly token: string }>(baseUrl, "POST", "/api/pair/redeem", {
      body: { code: pairCreate.data.code, label: "legacy-reauth-check" },
    });
    const legacyToken = pairRedeem.data.token;

    const profilesRead = await httpJsonRequest<{
      readonly ok: true;
      readonly profiles: readonly AccountAuthProfileStatus[];
    }>(baseUrl, "GET", "/api/accounts/auth-profiles", { token: readGrant.deviceToken });
    expect(profilesRead.status).toBe(200);
    const listedProfile = profilesRead.data.profiles.find((p) => p.accountId === "claude-work");
    expect(listedProfile?.profileDir).toBe("");
    expect(listedProfile?.activeReauth?.safeOutputTail).toBe("");
    expect(JSON.stringify(profilesRead.data)).not.toContain(profileDir);
    expect(JSON.stringify(profilesRead.data)).not.toContain("Host diagnostic line");

    const statusRead = await httpJsonRequest<{
      readonly ok: true;
      readonly profile: AccountAuthProfileStatus;
    }>(baseUrl, "GET", "/api/accounts/claude-work/auth-status", { token: readGrant.deviceToken });
    expect(statusRead.status).toBe(200);
    expect(statusRead.data.profile.accountId).toBe("claude-work");
    expect(statusRead.data.profile.authState).toBe("ready");
    expect(statusRead.data.profile.profileDir).toBe("");
    expect(statusRead.data.profile.activeReauth?.safeOutputTail).toBe("");

    const reauthStatusRead = await httpJsonRequest<{
      readonly ok: true;
      readonly run: AccountReauthRunPublic | null;
      readonly profile: AccountAuthProfileStatus;
    }>(baseUrl, "GET", "/api/accounts/claude-work/reauth/status", { token: readGrant.deviceToken });
    expect(reauthStatusRead.status).toBe(200);
    expect(reauthStatusRead.data.run?.detectedAuthUrl).toBe("https://claude.ai/oauth/authorize?client_id=abc&state=ok");
    expect(reauthStatusRead.data.run?.deviceCode).toBe("WDJB-MJHT");
    expect(reauthStatusRead.data.run?.safeOutputTail).toBe("");
    expect(reauthStatusRead.data.profile.profileDir).toBe("");
    expect(reauthStatusRead.data.profile.activeReauth?.safeOutputTail).toBe("");
    expect(JSON.stringify(reauthStatusRead.data)).not.toContain(profileDir);
    expect(JSON.stringify(reauthStatusRead.data)).not.toContain("Host diagnostic line");

    const profilesDeniedForGlassOnly = await httpJsonRequest(baseUrl, "GET", "/api/accounts/auth-profiles", {
      token: glassOnlyGrant.deviceToken,
    });
    expect(profilesDeniedForGlassOnly.status).toBe(403);
    expect(profilesDeniedForGlassOnly.data.code).toBe("INSUFFICIENT_SCOPE");

    const reauthStatusDeniedForGlassOnly = await httpJsonRequest(
      baseUrl,
      "GET",
      "/api/accounts/claude-work/reauth/status",
      { token: glassOnlyGrant.deviceToken },
    );
    expect(reauthStatusDeniedForGlassOnly.status).toBe(403);
    expect(reauthStatusDeniedForGlassOnly.data.code).toBe("INSUFFICIENT_SCOPE");

    for (const action of ["start", "cancel", "verify"]) {
      const denied = await httpJsonRequest(baseUrl, "POST", `/api/accounts/claude-work/reauth/${action}`, {
        token: readGrant.deviceToken,
        body: action === "start" ? { method: "cli_login" } : {},
      });
      expect(denied.status).toBe(403);
      expect(denied.data.code).toBe("ADMIN_REQUIRED");

      const legacyDenied = await httpJsonRequest(baseUrl, "POST", `/api/accounts/claude-work/reauth/${action}`, {
        token: legacyToken,
        body: action === "start" ? { method: "cli_login" } : {},
      });
      expect(legacyDenied.status).toBe(403);
      expect(legacyDenied.data.code).toBe("ADMIN_REQUIRED");
    }

    const pinDenied = await httpJsonRequest(baseUrl, "PATCH", "/api/projects/proj-scope/account", {
      token: readGrant.deviceToken,
      body: { accountId: "claude-work" },
    });
    expect(pinDenied.status).toBe(403);
    expect(pinDenied.data.code).toBe("ADMIN_REQUIRED");
  });

  test("per-project pinnedAccountId SQLite ALTER TABLE migration, persistence across restart, routing, and cooldown fallback", async () => {
    const root = makeTempDir("vibemux-m2-pin-");
    const dataDir = join(root, "data");
    const repoDir = join(root, "repo");
    const dirA = join(root, "acct-a");
    const dirB = join(root, "acct-b");
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(repoDir, { recursive: true });
    mkdirSync(dirA, { recursive: true });
    mkdirSync(dirB, { recursive: true });

    const legacyDb = new DatabaseSync(join(dataDir, "vibemux.db"));
    legacyDb.exec(`
      CREATE TABLE projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        root_path TEXT NOT NULL,
        root_session_id TEXT NOT NULL,
        default_branch TEXT NOT NULL,
        auto_merge INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
    `);
    legacyDb.close();

    const migratedStore = new DaemonStore(dataDir);
    migratedStore.close();

    const adminToken = `adm_${randomBytes(16).toString("hex")}`;
    const srv1 = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: adminToken,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv1);

    expect(
      (
        await httpJsonRequest(srv1.url, "POST", "/api/accounts", {
          body: { id: "claude-a", provider: "claude", label: "Claude A", profileDir: dirA },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await httpJsonRequest(srv1.url, "POST", "/api/accounts", {
          body: { id: "claude-b", provider: "claude", label: "Claude B", profileDir: dirB },
        })
      ).status,
    ).toBe(201);

    const createdProj = await httpJsonRequest<{ readonly project: ProjectRecord }>(srv1.url, "POST", "/api/projects", {
      body: { id: "proj-pin", name: "Pin Demo", rootPath: repoDir, harness: "claude" },
    });
    expect(createdProj.status).toBe(201);
    expect(createdProj.data.project.pinnedAccountId).toBeNull();

    const missingAcc = await httpJsonRequest(srv1.url, "PATCH", "/api/projects/proj-pin/account", {
      body: { accountId: "nonexistent-account" },
    });
    expect(missingAcc.status).toBe(404);
    expect(missingAcc.data.code).toBe("ACCOUNT_NOT_FOUND");

    const invalidType = await httpJsonRequest(srv1.url, "PATCH", "/api/projects/proj-pin/account", {
      body: { accountId: 123 },
    });
    expect(invalidType.status).toBe(400);
    expect(invalidType.data.code).toBe("INVALID_ACCOUNT");

    const pinned = await httpJsonRequest<{ readonly ok: true; readonly project: ProjectRecord }>(
      srv1.url,
      "PATCH",
      "/api/projects/proj-pin/account",
      { body: { accountId: "claude-b" } },
    );
    expect(pinned.status).toBe(200);
    expect(pinned.data.project.pinnedAccountId).toBe("claude-b");

    const spawnedPinned = await httpJsonRequest<{ readonly session: SessionRecord }>(
      srv1.url,
      "POST",
      "/api/sessions",
      {
        body: {
          projectId: "proj-pin",
          harness: "claude",
          usePty: false,
        },
      },
    );
    expect(spawnedPinned.status).toBe(201);
    expect(spawnedPinned.data.session.accountId).toBe("claude-b");

    await srv1.close();
    runningServers.pop();

    const srv2 = await startDaemonServer({
      dataDir,
      host: "127.0.0.1",
      port: 0,
      token: adminToken,
      harnessesOverride: [],
      coordinatorUsePty: false,
    });
    runningServers.push(srv2);

    const snap = await httpJsonRequest<{ readonly projects: readonly ProjectRecord[] }>(srv2.url, "GET", "/api/snapshot");
    expect(snap.status).toBe(200);
    const reloaded = snap.data.projects.find((p) => p.id === "proj-pin");
    expect(reloaded?.pinnedAccountId).toBe("claude-b");

    const rateLimitB = await httpJsonRequest(srv2.url, "POST", "/api/accounts/claude-b/rate-limit", {
      body: { cooldownSeconds: 600, window: "5h" },
    });
    expect(rateLimitB.status).toBe(200);

    const spawnedFallback = await httpJsonRequest<{ readonly session: SessionRecord }>(
      srv2.url,
      "POST",
      "/api/sessions",
      {
        body: {
          projectId: "proj-pin",
          harness: "claude",
          usePty: false,
        },
      },
    );
    expect(spawnedFallback.status).toBe(201);
    expect(spawnedFallback.data.session.accountId).toBe("claude-a");

    const unpinned = await httpJsonRequest<{ readonly ok: true; readonly project: ProjectRecord }>(
      srv2.url,
      "PATCH",
      "/api/projects/proj-pin/account",
      { body: { accountId: null } },
    );
    expect(unpinned.status).toBe(200);
    expect(unpinned.data.project.pinnedAccountId).toBeNull();
  });
});
