// spec/core/bridge.md, "Revocable device grants, mandatory local approval, protected transport, and Window Glass low-latency relay"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  DaemonStore,
  GLASS_FLAG_CODEC_CONFIG,
  GLASS_FLAG_KEYFRAME,
  GLASS_FRAME_HEADER_BYTES,
  GLASS_STREAM_CONTENT_TYPE,
  GLASS_VIEWER_BACKPRESSURE_BYTES,
  VIBEMUX_MCP_TOOLS,
  WindowGlassManager,
  classifyTransportSecurityFromInfo,
  decodeGlassFramePacket,
  encodeGlassFramePacket,
  generateDeviceGrantId,
  generateDeviceGrantToken,
  sha256TokenHash,
  startDaemonServer,
  verifyTailscalePeerFromStatusJson,
  type BootstrapEnableResponse,
  type BootstrapRedeemPendingResponse,
  type BootstrapStatusResponse,
  type ControlPlaneSnapshot,
  type DecodedGlassFramePacket,
  type DeviceGrantPublicRecord,
  type DeviceGrantRevokeResponse,
  type EnrollmentApproveResponse,
  type GlassSessionState,
  type PendingEnrollmentPublicRecord,
  type RunningDaemonServer,
} from "../src/index.vibe";
import { waitForCondition } from "./helpers.ts";

const tempDirs: string[] = [];
const runningServers: RunningDaemonServer[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTestDaemon(
  token = "admin-test-token-0123456789abcdef",
  extra?: Partial<Parameters<typeof startDaemonServer>[0]>,
): Promise<{ readonly srv: RunningDaemonServer; readonly dataDir: string; readonly adminToken: string }> {
  const root = createTempDir("vibemux-wg-");
  const dataDir = join(root, "data");
  const srv = await startDaemonServer({
    dataDir,
    host: "127.0.0.1",
    port: 0,
    token,
    harnessesOverride: [],
    ...extra,
  });
  runningServers.push(srv);
  return { srv, dataDir, adminToken: token };
}

async function jsonRequest<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  path: string,
  options?: {
    readonly token?: string;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  },
): Promise<{ readonly status: number; readonly data: T }> {
  const headers: Record<string, string> = {
    ...(options?.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...(options?.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(options?.headers ?? {}),
  };
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

async function approveAndClaimDevice(
  baseUrl: string,
  adminToken: string,
  bootstrapSecret: string,
  device: {
    readonly deviceId: string;
    readonly deviceLabel: string;
    readonly devicePublicKey: string;
    readonly requestedScopes?: readonly string[];
    readonly approvedScopes?: readonly string[];
  },
): Promise<{
  readonly enrollment: BootstrapRedeemPendingResponse;
  readonly grant: DeviceGrantPublicRecord;
  readonly deviceToken: string;
}> {
  const redeemRes = await jsonRequest<BootstrapRedeemPendingResponse>(baseUrl, "POST", "/api/pair/bootstrap/redeem", {
    body: {
      bootstrapSecret,
      deviceId: device.deviceId,
      deviceLabel: device.deviceLabel,
      devicePublicKey: device.devicePublicKey,
      ...(device.requestedScopes ? { requestedScopes: device.requestedScopes } : {}),
    },
  });
  expect(redeemRes.status).toBe(202);
  expect(redeemRes.data.status).toBe("pending_approval");

  const approveRes = await jsonRequest<EnrollmentApproveResponse>(
    baseUrl,
    "POST",
    `/api/pair/enrollments/${redeemRes.data.enrollmentId}/approve`,
    {
      token: adminToken,
      body: device.approvedScopes !== undefined ? { scopes: device.approvedScopes } : {},
    },
  );
  expect(approveRes.status).toBe(200);

  const claimRes = await jsonRequest<{
    readonly ok: true;
    readonly status: "approved";
    readonly grant: DeviceGrantPublicRecord;
    readonly deviceToken: string;
  }>(baseUrl, "POST", `/api/pair/enrollments/${redeemRes.data.enrollmentId}/claim`, {
    body: {
      claimSecret: redeemRes.data.claimSecret,
      deviceId: device.deviceId,
      devicePublicKey: device.devicePublicKey,
    },
  });
  expect(claimRes.status).toBe(201);
  return {
    enrollment: redeemRes.data,
    grant: claimRes.data.grant,
    deviceToken: claimRes.data.deviceToken,
  };
}

interface ParsedSseMessage {
  readonly event: string;
  readonly data: Record<string, unknown>;
}

function connectHostEventsSse(
  baseUrl: string,
  sessionId: string,
  token: string,
  hostSecret?: string,
): Promise<{
  readonly events: ParsedSseMessage[];
  readonly close: () => void;
}> {
  return new Promise((resolveReady, rejectReady) => {
    const parsed = new URL(`${baseUrl}/api/window-glass/sessions/${sessionId}/host-events`);
    const events: ParsedSseMessage[] = [];
    let buffer = "";
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: {
          authorization: `Bearer ${token}`,
          ...(hostSecret ? { "x-glass-host-secret": hostSecret } : {}),
        },
      },
      (res: IncomingMessage) => {
        if (res.statusCode !== 200) {
          rejectReady(new Error(`Unexpected SSE status: ${String(res.statusCode)}`));
          return;
        }
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const rawBlock = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            let evName = "message";
            let dataLine = "";
            for (const line of rawBlock.split("\n")) {
              if (line.startsWith("event:")) evName = line.slice("event:".length).trim();
              if (line.startsWith("data:")) dataLine += line.slice("data:".length).trim();
            }
            if (dataLine.length > 0) {
              events.push({ event: evName, data: JSON.parse(dataLine) as Record<string, unknown> });
            }
            boundary = buffer.indexOf("\n\n");
          }
        });
        resolveReady({
          events,
          close: () => {
            res.destroy();
            req.destroy();
          },
        });
      },
    );
    req.once("error", rejectReady);
    req.end();
  });
}

function connectGlassBinaryStream(
  baseUrl: string,
  sessionId: string,
  token: string,
  clientId: string,
  role: "watch" | "control" = "watch",
): Promise<{
  readonly status: number;
  readonly contentType: string;
  readonly packets: DecodedGlassFramePacket[];
  readonly closedPromise: Promise<void>;
  readonly close: () => void;
}> {
  return new Promise((resolveReady, rejectReady) => {
    const parsed = new URL(
      `${baseUrl}/api/window-glass/sessions/${sessionId}/stream?clientId=${encodeURIComponent(clientId)}&role=${role}`,
    );
    const packets: DecodedGlassFramePacket[] = [];
    let pending: Buffer = Buffer.alloc(0);
    let resolveClosed = (): void => undefined;
    const closedPromise = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      },
      (res: IncomingMessage) => {
        res.on("data", (chunk: Buffer) => {
          pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);
          while (pending.length >= GLASS_FRAME_HEADER_BYTES) {
            const payloadLen = pending.readUInt32BE(40);
            const frameLen = GLASS_FRAME_HEADER_BYTES + payloadLen;
            if (pending.length < frameLen) break;
            packets.push(decodeGlassFramePacket(pending.subarray(0, frameLen)));
            pending = Buffer.from(pending.subarray(frameLen));
          }
        });
        res.once("end", () => resolveClosed());
        res.once("close", () => resolveClosed());
        resolveReady({
          status: res.statusCode ?? 0,
          contentType: String(res.headers["content-type"] ?? ""),
          packets,
          closedPromise,
          close: () => {
            res.destroy();
            req.destroy();
          },
        });
      },
    );
    req.once("error", rejectReady);
    req.end();
  });
}

async function createSyntheticGlassSession(
  baseUrl: string,
  adminToken: string,
  overrides?: Record<string, unknown>,
): Promise<{ readonly session: GlassSessionState; readonly hostSecret: string }> {
  const res = await jsonRequest<{ readonly ok: true; readonly session: GlassSessionState; readonly hostSecret: string }>(
    baseUrl,
    "POST",
    "/api/window-glass/sessions",
    {
      token: adminToken,
      body: {
        windowId: "win-synth-01",
        windowToken: "host-only-secret-window-token-do-not-expose",
        ownerPid: 4242,
        appBundleId: "dev.vibemux.mac.demo",
        title: "Synthetic Window Glass Surface",
        sourceKind: "synthetic_in_app",
        widthPx: 1280,
        heightPx: 800,
        scaleFactor: 2,
        focused: true,
        secureInputActive: false,
        screenLocked: false,
        codec: "h264",
        fps: 60,
        ...(overrides ?? {}),
      },
    },
  );
  expect(res.status).toBe(201);
  return { session: res.data.session, hostSecret: res.data.hostSecret };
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

describe('Pillar A: Revocable per-device grants, mandatory Mac approval, and protected transport (spec/core/bridge.md, "Revocable narrow-scoped per-device grants require protected transport and explicit Mac approval")', () => {
  test("bootstrap enable, pending local Mac approval, one-time claim, hash-only SQLite, and zero secret exposure", async () => {
    const { srv, dataDir, adminToken } = await startTestDaemon();

    const initialStatus = await jsonRequest<BootstrapStatusResponse>(srv.url, "GET", "/api/pair/bootstrap/status", {
      token: adminToken,
    });
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.data.enabled).toBe(false);
    expect(initialStatus.data.activeGrantCount).toBe(0);
    expect(initialStatus.data.pendingEnrollmentCount).toBe(0);
    expect(JSON.stringify(initialStatus.data)).not.toContain(adminToken);
    expect(JSON.stringify(initialStatus.data)).not.toContain("vbm_boot_");

    const enabled = await jsonRequest<BootstrapEnableResponse>(srv.url, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: { ttlHours: 24, rotate: true },
    });
    expect(enabled.status).toBe(200);
    const bootstrapSecret = enabled.data.bootstrapRecord.bootstrapSecret;
    expect(bootstrapSecret).toMatch(/^vbm_boot_[0-9a-f]{32}$/);
    expect(enabled.data.bootstrapRecord.hostId).toBe(initialStatus.data.hostId);
    expect(JSON.stringify(enabled.data)).not.toContain(adminToken);

    const statusAfterEnable = await jsonRequest<BootstrapStatusResponse>(srv.url, "GET", "/api/pair/bootstrap/status", {
      token: adminToken,
    });
    expect(statusAfterEnable.data.enabled).toBe(true);
    expect(JSON.stringify(statusAfterEnable.data)).not.toContain(bootstrapSecret);

    const bootAsBearer = await jsonRequest(srv.url, "GET", "/api/health", { token: bootstrapSecret });
    expect(bootAsBearer.status).toBe(401);

    const badScopeRedeem = await jsonRequest(srv.url, "POST", "/api/pair/bootstrap/redeem", {
      body: {
        bootstrapSecret,
        deviceId: "iphone-1",
        deviceLabel: "Pocket Phone",
        devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1111222233334444",
        requestedScopes: ["admin"],
      },
    });
    expect(badScopeRedeem.status).toBe(400);
    expect(badScopeRedeem.data.code).toBe("INVALID_SCOPES");

    const phonePubKey = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEaaaa1111bbbb2222cccc3333";
    const pendingRes = await jsonRequest<BootstrapRedeemPendingResponse>(srv.url, "POST", "/api/pair/bootstrap/redeem", {
      body: {
        bootstrapSecret,
        deviceId: "iphone-alpha",
        deviceLabel: "iPhone Alpha",
        devicePublicKey: phonePubKey,
        requestedScopes: ["read", "glass:watch", "glass:control"],
      },
    });
    expect(pendingRes.status).toBe(202);
    expect(pendingRes.data.status).toBe("pending_approval");
    expect(pendingRes.data.approvalCode).toMatch(/^\d{6}$/);
    expect(pendingRes.data.claimSecret).toMatch(/^vbm_claim_[0-9a-f]{32}$/);
    expect(pendingRes.data.transportSecurity).toBe("loopback");

    const claimPending = await jsonRequest(
      srv.url,
      "POST",
      `/api/pair/enrollments/${pendingRes.data.enrollmentId}/claim`,
      {
        body: {
          claimSecret: pendingRes.data.claimSecret,
          deviceId: "iphone-alpha",
          devicePublicKey: phonePubKey,
        },
      },
    );
    expect(claimPending.status).toBe(200);
    expect(claimPending.data.status).toBe("pending_approval");

    const wrongKeyClaim = await jsonRequest(
      srv.url,
      "POST",
      `/api/pair/enrollments/${pendingRes.data.enrollmentId}/claim`,
      {
        body: {
          claimSecret: pendingRes.data.claimSecret,
          deviceId: "iphone-alpha",
          devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEwrongwrongwrongwrong",
        },
      },
    );
    expect(wrongKeyClaim.status).toBe(401);
    expect(wrongKeyClaim.data.code).toBe("INVALID_CLAIM_SECRET");

    const listed = await jsonRequest<{ readonly ok: true; readonly enrollments: PendingEnrollmentPublicRecord[] }>(
      srv.url,
      "GET",
      "/api/pair/enrollments",
      { token: adminToken },
    );
    expect(listed.status).toBe(200);
    expect(listed.data.enrollments.length).toBe(1);
    expect(listed.data.enrollments[0]?.approvalCode).toBe(pendingRes.data.approvalCode);
    expect(JSON.stringify(listed.data)).not.toContain(pendingRes.data.claimSecret);

    const approveAdminScope = await jsonRequest(
      srv.url,
      "POST",
      `/api/pair/enrollments/${pendingRes.data.enrollmentId}/approve`,
      { token: adminToken, body: { scopes: ["admin"] } },
    );
    expect(approveAdminScope.status).toBe(400);
    expect(approveAdminScope.data.code).toBe("INVALID_SCOPES");

    const approved = await jsonRequest<EnrollmentApproveResponse>(
      srv.url,
      "POST",
      `/api/pair/enrollments/${pendingRes.data.enrollmentId}/approve`,
      { token: adminToken, body: {} },
    );
    expect(approved.status).toBe(200);
    expect(approved.data.grant.scopes).toEqual(["read", "glass:watch"]);
    expect(JSON.stringify(approved.data)).not.toContain("vbm_dev_");

    const claimed = await jsonRequest<{
      readonly ok: true;
      readonly status: "approved";
      readonly grant: DeviceGrantPublicRecord;
      readonly deviceToken: string;
    }>(srv.url, "POST", `/api/pair/enrollments/${pendingRes.data.enrollmentId}/claim`, {
      body: {
        claimSecret: pendingRes.data.claimSecret,
        deviceId: "iphone-alpha",
        devicePublicKey: phonePubKey,
      },
    });
    expect(claimed.status).toBe(201);
    expect(claimed.data.deviceToken).toMatch(/^vbm_dev_[0-9a-f]{32}$/);

    const secondClaim = await jsonRequest(
      srv.url,
      "POST",
      `/api/pair/enrollments/${pendingRes.data.enrollmentId}/claim`,
      {
        body: {
          claimSecret: pendingRes.data.claimSecret,
          deviceId: "iphone-alpha",
          devicePublicKey: phonePubKey,
        },
      },
    );
    expect(secondClaim.status).toBe(409);
    expect(secondClaim.data.code).toBe("ENROLLMENT_ALREADY_CLAIMED");

    const healthWithDevice = await jsonRequest(srv.url, "GET", "/api/health", { token: claimed.data.deviceToken });
    expect(healthWithDevice.status).toBe(200);

    const grantsList = await jsonRequest<{ readonly ok: true; readonly grants: DeviceGrantPublicRecord[] }>(
      srv.url,
      "GET",
      "/api/pair/grants",
      { token: adminToken },
    );
    expect(grantsList.status).toBe(200);
    expect(grantsList.data.grants[0]?.lastUsedAt).not.toBeNull();
    expect(JSON.stringify(grantsList.data)).not.toContain(claimed.data.deviceToken);
    expect(JSON.stringify(grantsList.data)).not.toContain("tokenHash");

    const db = new DatabaseSync(join(dataDir, "vibemux.db"));
    try {
      const grantRows = JSON.stringify(db.prepare("SELECT * FROM device_grants").all());
      const bootRows = JSON.stringify(db.prepare("SELECT * FROM bootstrap_enrollments").all());
      const pendingRows = JSON.stringify(db.prepare("SELECT * FROM pending_device_enrollments").all());
      expect(grantRows).not.toContain(claimed.data.deviceToken);
      expect(bootRows).not.toContain(bootstrapSecret);
      expect(pendingRows).not.toContain(pendingRes.data.claimSecret);
    } finally {
      db.close();
    }
  });

  test("least-privilege scopes, admin-only 403s, deny flow, individual revocation + bootstrap invalidation, and intact QR pairing", async () => {
    const { srv, adminToken } = await startTestDaemon();
    const enabled = await jsonRequest<BootstrapEnableResponse>(srv.url, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: { ttlHours: 24 },
    });
    const bootstrapSecret = enabled.data.bootstrapRecord.bootstrapSecret;

    const watchPhone = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "phone-watch",
      deviceLabel: "Watch Only Phone",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEwatchonly11112222",
      requestedScopes: ["read", "glass:watch"],
    });
    const controlPhone = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "phone-control",
      deviceLabel: "Control Phone",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEcontrolphone33334444",
      requestedScopes: ["read", "chat", "glass:watch", "glass:control"],
      approvedScopes: ["read", "chat", "glass:watch", "glass:control"],
    });

    const deniedPending = await jsonRequest<BootstrapRedeemPendingResponse>(srv.url, "POST", "/api/pair/bootstrap/redeem", {
      body: {
        bootstrapSecret,
        deviceId: "phone-denied",
        deviceLabel: "Denied Phone",
        devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEdenied55556666",
      },
    });
    expect(deniedPending.status).toBe(202);
    const denyRes = await jsonRequest(srv.url, "POST", `/api/pair/enrollments/${deniedPending.data.enrollmentId}/deny`, {
      token: adminToken,
      body: {},
    });
    expect(denyRes.status).toBe(200);
    const claimDenied = await jsonRequest(srv.url, "POST", `/api/pair/enrollments/${deniedPending.data.enrollmentId}/claim`, {
      body: {
        claimSecret: deniedPending.data.claimSecret,
        deviceId: "phone-denied",
        devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEdenied55556666",
      },
    });
    expect(claimDenied.status).toBe(403);
    expect(claimDenied.data.code).toBe("ENROLLMENT_DENIED");

    const { session } = await createSyntheticGlassSession(srv.url, adminToken);

    const adminChecks = [
      await jsonRequest(srv.url, "POST", "/api/pair/bootstrap/enable", { token: controlPhone.deviceToken, body: {} }),
      await jsonRequest(srv.url, "POST", "/api/pair/bootstrap/disable", { token: controlPhone.deviceToken, body: {} }),
      await jsonRequest(srv.url, "GET", "/api/pair/enrollments", { token: controlPhone.deviceToken }),
      await jsonRequest(srv.url, "POST", `/api/pair/enrollments/${deniedPending.data.enrollmentId}/approve`, {
        token: controlPhone.deviceToken,
        body: {},
      }),
      await jsonRequest(srv.url, "POST", `/api/pair/enrollments/${deniedPending.data.enrollmentId}/deny`, {
        token: controlPhone.deviceToken,
        body: {},
      }),
      await jsonRequest(srv.url, "DELETE", `/api/pair/grants/${watchPhone.grant.grantId}`, {
        token: controlPhone.deviceToken,
      }),
      await jsonRequest(srv.url, "POST", "/api/window-glass/sessions", {
        token: controlPhone.deviceToken,
        body: { sourceKind: "synthetic_in_app" },
      }),
      await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/state`, {
        token: controlPhone.deviceToken,
        body: { focused: false },
      }),
      await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/frames`, {
        token: controlPhone.deviceToken,
      }),
      await jsonRequest(srv.url, "GET", `/api/window-glass/sessions/${session.sessionId}/host-events`, {
        token: controlPhone.deviceToken,
      }),
    ];
    for (const check of adminChecks) {
      expect(check.status).toBe(403);
      expect(check.data.code).toBe("ADMIN_REQUIRED");
    }

    const watchTakeover = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/control/takeover`, {
      token: watchPhone.deviceToken,
      body: {
        clientId: "watch-client",
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
      },
    });
    expect(watchTakeover.status).toBe(403);
    expect(watchTakeover.data.code).toBe("INSUFFICIENT_SCOPE");

    const watchInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: watchPhone.deviceToken,
      body: {
        clientId: "watch-client",
        controlEpoch: 0,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
      },
    });
    expect(watchInput.status).toBe(403);
    expect(watchInput.data.code).toBe("INSUFFICIENT_SCOPE");

    const controlStream = await connectGlassBinaryStream(
      srv.url,
      session.sessionId,
      controlPhone.deviceToken,
      "ctrl-client",
      "control",
    );
    const takeoverOk = await jsonRequest<{ readonly ok: true; readonly controlEpoch: number; readonly session: GlassSessionState }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: controlPhone.deviceToken,
        body: {
          clientId: "ctrl-client",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
        },
      },
    );
    expect(takeoverOk.status).toBe(200);
    expect(takeoverOk.data.session.controllerGrantId).toBe(controlPhone.grant.grantId);

    const revoked = await jsonRequest<DeviceGrantRevokeResponse>(
      srv.url,
      "DELETE",
      `/api/pair/grants/${controlPhone.grant.grantId}`,
      { token: adminToken },
    );
    expect(revoked.status).toBe(200);
    expect(revoked.data.grant.active).toBe(false);
    expect(revoked.data.bootstrapInvalidated).toBe(true);
    expect(revoked.data.revokedGlassSessions).toContain(session.sessionId);

    await controlStream.closedPromise;

    const afterRevokeSession = await jsonRequest<{ readonly ok: true; readonly session: GlassSessionState }>(
      srv.url,
      "GET",
      `/api/window-glass/sessions/${session.sessionId}`,
      { token: adminToken },
    );
    expect(afterRevokeSession.data.session.status).toBe("watching");
    expect(afterRevokeSession.data.session.controllerGrantId).toBeNull();
    expect(afterRevokeSession.data.session.epoch).toBeGreaterThan(takeoverOk.data.controlEpoch);

    const revokedPhoneCall = await jsonRequest(srv.url, "GET", "/api/health", { token: controlPhone.deviceToken });
    expect(revokedPhoneCall.status).toBe(401);

    const watchPhoneStillWorks = await jsonRequest(srv.url, "GET", "/api/health", { token: watchPhone.deviceToken });
    expect(watchPhoneStillWorks.status).toBe(200);

    const adminStillWorks = await jsonRequest(srv.url, "GET", "/api/health", { token: adminToken });
    expect(adminStillWorks.status).toBe(200);

    const silentReEnrollAttempt = await jsonRequest(srv.url, "POST", "/api/pair/bootstrap/redeem", {
      body: {
        bootstrapSecret,
        deviceId: "spoofed-new-device-id",
        deviceLabel: "Sneaky Re-Enroll",
        devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsneaky77778888",
      },
    });
    expect(silentReEnrollAttempt.status).toBe(401);
    expect(silentReEnrollAttempt.data.code).toBe("INVALID_BOOTSTRAP_SECRET");

    const qrCreate = await jsonRequest<{ readonly code: string }>(srv.url, "POST", "/api/pair/create", {
      token: adminToken,
      body: {},
    });
    expect(qrCreate.status).toBe(201);
    const qrRedeem = await jsonRequest<{ readonly token: string }>(srv.url, "POST", "/api/pair/redeem", {
      body: { code: qrCreate.data.code, label: "QR Fallback iPhone" },
    });
    expect(qrRedeem.status).toBe(200);
    const qrHealth = await jsonRequest(srv.url, "GET", "/api/health", { token: qrRedeem.data.token });
    expect(qrHealth.status).toBe(200);
  });

  test("precision transport security: rejects unverified CGNAT/ULA/LAN/spoofed headers with 426, allows TLS, loopback, and verified tailnet", async () => {
    expect(
      classifyTransportSecurityFromInfo({
        remoteAddress: "192.168.1.42",
        localAddress: "192.168.1.10",
        encrypted: true,
      }),
    ).toEqual({ ok: true, transportSecurity: "tls" });

    expect(
      classifyTransportSecurityFromInfo({
        remoteAddress: "::ffff:127.0.0.1",
        localAddress: "127.0.0.1",
        encrypted: false,
      }),
    ).toEqual({ ok: true, transportSecurity: "loopback" });

    const mismatchedLoopback = classifyTransportSecurityFromInfo({
      remoteAddress: "127.0.0.1",
      localAddress: "192.168.1.10",
      encrypted: false,
    });
    expect(mismatchedLoopback.ok).toBe(false);

    const unverifiedCgnat = classifyTransportSecurityFromInfo({
      remoteAddress: "100.64.12.34",
      localAddress: "100.64.12.1",
      encrypted: false,
    });
    expect(unverifiedCgnat.ok).toBe(false);
    if (!unverifiedCgnat.ok) expect(unverifiedCgnat.transportSecurity).toBe("unverified");

    const unverifiedUla = classifyTransportSecurityFromInfo({
      remoteAddress: "fd7a:115c:a1e0::1234",
      localAddress: "fd7a:115c:a1e0::1",
      encrypted: false,
    });
    expect(unverifiedUla.ok).toBe(false);

    const tailscaleStatusJson = JSON.stringify({
      BackendState: "Running",
      Self: { TailscaleIPs: ["100.100.1.10", "fd7a:115c:a1e0::10"] },
      Peer: {
        peerA: { Online: true, TailscaleIPs: ["100.100.1.20", "fd7a:115c:a1e0::20"] },
        peerOffline: { Online: false, TailscaleIPs: ["100.100.1.99"] },
      },
    });
    const verifiedTs = classifyTransportSecurityFromInfo({
      remoteAddress: "100.100.1.20",
      localAddress: "100.100.1.10",
      encrypted: false,
      tailnetVerifier: (ctx) => verifyTailscalePeerFromStatusJson(tailscaleStatusJson, ctx),
    });
    expect(verifiedTs).toEqual({ ok: true, transportSecurity: "tailscale_verified" });

    const offlineTs = classifyTransportSecurityFromInfo({
      remoteAddress: "100.100.1.99",
      localAddress: "100.100.1.10",
      encrypted: false,
      tailnetVerifier: (ctx) => verifyTailscalePeerFromStatusJson(tailscaleStatusJson, ctx),
    });
    expect(offlineTs.ok).toBe(false);

    const { srv: unverifiedSrv, adminToken } = await startTestDaemon("admin-426-test-token", {
      host: "0.0.0.0",
      transportClassifier: (req) =>
        classifyTransportSecurityFromInfo({
          remoteAddress: "192.168.1.99",
          localAddress: "192.168.1.10",
          encrypted: (req.socket as { encrypted?: boolean }).encrypted === true,
        }),
    });
    const unverifiedBaseUrl = `http://127.0.0.1:${String(unverifiedSrv.port)}`;
    const enabled = await jsonRequest<BootstrapEnableResponse>(unverifiedBaseUrl, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: {},
    });
    const spoofedRedeem = await jsonRequest(unverifiedBaseUrl, "POST", "/api/pair/bootstrap/redeem", {
      headers: { "x-forwarded-proto": "https" },
      body: {
        bootstrapSecret: enabled.data.bootstrapRecord.bootstrapSecret,
        deviceId: "lan-spoof-phone",
        devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElanspoof11112222",
      },
    });
    expect(spoofedRedeem.status).toBe(426);
    expect(spoofedRedeem.data.code).toBe("PROTECTED_TRANSPORT_REQUIRED");

    const spoofedClaim = await jsonRequest(
      unverifiedBaseUrl,
      "POST",
      "/api/pair/enrollments/enr_000000000000000000000000/claim",
      {
        headers: { "x-forwarded-proto": "https" },
        body: {
          claimSecret: "vbm_claim_0123456789abcdef0123456789abcdef",
          deviceId: "lan-spoof-phone",
          devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAElanspoof11112222",
        },
      },
    );
    expect(spoofedClaim.status).toBe(426);
    expect(spoofedClaim.data.code).toBe("PROTECTED_TRANSPORT_REQUIRED");
  });
});

describe('Pillar B: Window Glass VGLS framing, fail-closed guards, slow-viewer resync, and MCP isolation (spec/core/bridge.md, "Single-window Window Glass input fails closed on focus, Secure Input, screen lock, identity, and Accessibility")', () => {
  test("48-byte VGLS binary packet encode/decode round-trip and validation", () => {
    const payload = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x21]);
    const captureMs = 1_760_000_123_456;
    const packet = encodeGlassFramePacket(
      {
        isKeyframe: true,
        isCodecConfig: true,
        codec: "hevc",
        frameSeq: 42,
        echoInputSeq: 7,
        captureMs,
        encodeUs: 1_850,
        serverRelayUs: 240,
        widthPx: 1440,
        heightPx: 900,
        controlEpoch: 3,
      },
      payload,
    );
    expect(packet.length).toBe(GLASS_FRAME_HEADER_BYTES + payload.length);
    expect(packet.subarray(0, 4).toString("ascii")).toBe("VGLS");

    const decoded = decodeGlassFramePacket(packet);
    expect(decoded.header).toEqual({
      version: 1,
      flags: GLASS_FLAG_KEYFRAME | GLASS_FLAG_CODEC_CONFIG,
      isKeyframe: true,
      isCodecConfig: true,
      codec: "hevc",
      frameSeq: 42,
      echoInputSeq: 7,
      captureMs,
      encodeUs: 1_850,
      serverRelayUs: 240,
      widthPx: 1440,
      heightPx: 900,
      payloadLen: payload.length,
      controlEpoch: 3,
    });
    expect(decoded.payload.equals(payload)).toBe(true);
    expect(() => decodeGlassFramePacket(Buffer.from("BAD!"))).toThrow();
  });

  test("unconsented external_window rejected 403, windowToken redaction, cached config/keyframe replay on reconnect, and all 7 fail-closed guards", async () => {
    const { srv, adminToken } = await startTestDaemon();
    const enabled = await jsonRequest<BootstrapEnableResponse>(srv.url, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: {},
    });
    const phone = await approveAndClaimDevice(srv.url, adminToken, enabled.data.bootstrapRecord.bootstrapSecret, {
      deviceId: "iphone-glass",
      deviceLabel: "Glass iPhone",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEglassiphone11112222",
      requestedScopes: ["read", "glass:watch", "glass:control"],
      approvedScopes: ["read", "glass:watch", "glass:control"],
    });

    const unconsented = await jsonRequest(srv.url, "POST", "/api/window-glass/sessions", {
      token: adminToken,
      body: {
        windowId: "ext-1",
        ownerPid: 999,
        appBundleId: "com.apple.Terminal",
        title: "External Window",
        sourceKind: "external_window",
        widthPx: 1280,
        heightPx: 800,
      },
    });
    expect(unconsented.status).toBe(403);
    expect(unconsented.data.code).toBe("EXTERNAL_WINDOW_CONSENT_REQUIRED");

    const { session, hostSecret } = await createSyntheticGlassSession(srv.url, adminToken);
    const listed = await jsonRequest<{ readonly ok: true; readonly sessions: GlassSessionState[] }>(
      srv.url,
      "GET",
      "/api/window-glass/sessions",
      { token: phone.deviceToken },
    );
    expect(listed.status).toBe(200);
    expect(listed.data.sessions.length).toBe(1);
    expect(JSON.stringify(listed.data)).not.toContain("host-only-secret-window-token");
    expect(JSON.stringify(listed.data)).not.toContain(hostSecret);
    expect(listed.data.sessions[0]?.window.windowInstanceId).toBe(session.window.windowInstanceId);

    const queryTokenStream = await jsonRequest(
      srv.url,
      "GET",
      `/api/window-glass/sessions/${session.sessionId}/stream?token=${encodeURIComponent(phone.deviceToken)}`,
    );
    expect(queryTokenStream.status).toBe(401);
    expect(queryTokenStream.data.code).toBe("QUERY_TOKEN_FORBIDDEN");

    const configPayload = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0xe0, 0x1f]);
    const idrPayload = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0x88, 0x84, 0x00]);
    const postFrame = async (seq: number, flags: number, payload: Buffer, echoInputSeq = 0): Promise<Response> =>
      fetch(`${srv.url}/api/window-glass/sessions/${session.sessionId}/frames`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "x-glass-host-secret": hostSecret,
          "x-glass-frame-seq": String(seq),
          "x-glass-codec": "h264",
          "x-glass-flags": String(flags),
          "x-glass-capture-ms": String(Date.now()),
          "x-glass-encode-us": "900",
          "x-glass-echo-input-seq": String(echoInputSeq),
          "x-glass-width": "1280",
          "x-glass-height": "800",
        },
        body: payload,
      });

    expect((await postFrame(1, GLASS_FLAG_CODEC_CONFIG, configPayload)).status).toBe(200);
    expect((await postFrame(2, GLASS_FLAG_KEYFRAME, idrPayload)).status).toBe(200);

    const stream1 = await connectGlassBinaryStream(srv.url, session.sessionId, phone.deviceToken, "viewer-1", "watch");
    expect(stream1.status).toBe(200);
    expect(stream1.contentType).toBe(GLASS_STREAM_CONTENT_TYPE);
    await waitForCondition(() => stream1.packets.length >= 2, 2_000);
    expect(stream1.packets[0]?.header.isCodecConfig).toBe(true);
    expect(stream1.packets[0]?.payload.equals(configPayload)).toBe(true);
    expect(stream1.packets[1]?.header.isKeyframe).toBe(true);
    expect(stream1.packets[1]?.payload.equals(idrPayload)).toBe(true);

    const watchInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: 0,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.4, yNorm: 0.6 },
      },
    });
    expect(watchInput.status).toBe(409);
    expect(watchInput.data.code).toBe("CONTROL_REQUIRED");

    const wrongInstanceTakeover = await jsonRequest(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: phone.deviceToken,
        body: {
          clientId: "viewer-1",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: "wrong-instance-uuid",
          expectedOwnerPid: session.window.ownerPid,
        },
      },
    );
    expect(wrongInstanceTakeover.status).toBe(409);
    expect(wrongInstanceTakeover.data.code).toBe("WINDOW_IDENTITY_MISMATCH");

    const hostSse = await connectHostEventsSse(srv.url, session.sessionId, adminToken, hostSecret);
    await waitForCondition(() => hostSse.events.some((e) => e.event === "ready"), 2_000);

    const takeover = await jsonRequest<{ readonly ok: true; readonly controlEpoch: number; readonly session: GlassSessionState }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: phone.deviceToken,
        body: {
          clientId: "viewer-1",
          label: "Glass iPhone",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
          expectedOwnerPid: session.window.ownerPid,
        },
      },
    );
    expect(takeover.status).toBe(200);
    const epoch1 = takeover.data.controlEpoch;

    const wrongPidInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: epoch1,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        expectedOwnerPid: 999999,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.2, yNorm: 0.3 },
      },
    });
    expect(wrongPidInput.status).toBe(409);
    expect(wrongPidInput.data.code).toBe("WINDOW_IDENTITY_MISMATCH");

    const staleEpochInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: epoch1 + 99,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.2, yNorm: 0.3 },
      },
    });
    expect(staleEpochInput.status).toBe(409);
    expect(staleEpochInput.data.code).toBe("STALE_CONTROL_EPOCH");

    const goodInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: epoch1,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 10,
        clientSentMs: Date.now(),
        event: { kind: "text", text: "hello glass" },
      },
    });
    expect(goodInput.status).toBe(200);
    await waitForCondition(() => hostSse.events.some((e) => e.event === "glass.input" && e.data.inputSeq === 10), 2_000);

    stream1.close();
    await waitForCondition(
      () => hostSse.events.some((e) => e.event === "glass.control" && e.data.reason === "controller_disconnected"),
      2_000,
    );

    const reconnected = await connectGlassBinaryStream(srv.url, session.sessionId, phone.deviceToken, "viewer-1", "control");
    await waitForCondition(() => reconnected.packets.length >= 2, 2_000);
    const stateAfterReconnect = await jsonRequest<{ readonly ok: true; readonly session: GlassSessionState }>(
      srv.url,
      "GET",
      `/api/window-glass/sessions/${session.sessionId}`,
      { token: phone.deviceToken },
    );
    expect(stateAfterReconnect.data.session.status).toBe("watching");

    const takeover2 = await jsonRequest<{ readonly ok: true; readonly controlEpoch: number }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: phone.deviceToken,
        body: {
          clientId: "viewer-1",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
        },
      },
    );
    expect(takeover2.status).toBe(200);

    await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/state`, {
      token: adminToken,
      headers: { "x-glass-host-secret": hostSecret },
      body: { focused: false },
    });
    const unfocusedInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: takeover2.data.controlEpoch,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 11,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
      },
    });
    expect(unfocusedInput.status).toBe(409);
    expect(unfocusedInput.data.code).toBe("WINDOW_NOT_FOCUSED");

    await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/state`, {
      token: adminToken,
      headers: { "x-glass-host-secret": hostSecret },
      body: { focused: true, secureInputActive: true },
    });
    const secureInputBlocked = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: takeover2.data.controlEpoch,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 12,
        clientSentMs: Date.now(),
        event: { kind: "text", text: "secret" },
      },
    });
    expect(secureInputBlocked.status).toBe(409);
    expect(secureInputBlocked.data.code).toBe("SECURE_INPUT_ACTIVE");

    await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/state`, {
      token: adminToken,
      headers: { "x-glass-host-secret": hostSecret },
      body: { secureInputActive: false, screenLocked: true },
    });
    const screenLockedInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-1",
        controlEpoch: takeover2.data.controlEpoch,
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        inputSeq: 13,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
      },
    });
    expect(screenLockedInput.status).toBe(409);
    expect(screenLockedInput.data.code).toBe("SCREEN_LOCKED");
    await reconnected.closedPromise;
    hostSse.close();

    const { session: session2, hostSecret: hostSecret2 } = await createSyntheticGlassSession(srv.url, adminToken, {
      windowId: "win-synth-02",
    });
    const stream2 = await connectGlassBinaryStream(srv.url, session2.sessionId, phone.deviceToken, "viewer-2", "watch");
    const stopRes = await jsonRequest<{ readonly ok: true; readonly session: GlassSessionState }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session2.sessionId}/stop`,
      { token: adminToken, headers: { "x-glass-host-secret": hostSecret2 }, body: {} },
    );
    expect(stopRes.status).toBe(200);
    expect(stopRes.data.session.status).toBe("stopped");
    expect(stopRes.data.session.stopReason).toBe("host_stopped");
    await stream2.closedPromise;

    const stoppedInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session2.sessionId}/input`, {
      token: phone.deviceToken,
      body: {
        clientId: "viewer-2",
        controlEpoch: 0,
        expectedWindowId: session2.window.windowId,
        expectedWindowInstanceId: session2.window.windowInstanceId,
        inputSeq: 1,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
      },
    });
    expect(stoppedInput.status).toBe(409);
    expect(stoppedInput.data.code).toBe("WINDOW_GLASS_STOPPED");
  });

  test("bounded slow-viewer backpressure drop, frameSeq gap resync, synthetic loopback input-to-present/ack benchmark, and MCP isolation", async () => {
    const manager = new WindowGlassManager();
    const { session, hostSecret } = manager.createSession({
      windowId: "win-backpressure",
      ownerPid: 5555,
      appBundleId: "dev.vibemux.mac.demo",
      title: "Backpressure Recovery",
      sourceKind: "synthetic_in_app",
      widthPx: 1280,
      heightPx: 800,
      codec: "h264",
      fps: 60,
    });

    const keyframeEvents: number[] = [];
    manager.subscribeHostEvents(
      session.sessionId,
      (ev) => {
        if (ev.event === "glass.keyframe") {
          keyframeEvents.push(ev.data.keyframeRequestedSeq);
        }
      },
      hostSecret,
    );

    let simulatedQueueBytes = 0;
    let hasCodecConfig = false;
    let awaitingKeyframe = true;
    let lastAcceptedFrameSeq = 0;
    let discardedDependentFrames = 0;
    let resyncCount = 0;
    const acceptedSeqs: number[] = [];

    const { detach } = manager.attachViewer(session.sessionId, {
      clientId: "slow-viewer",
      role: "watch",
      grantId: null,
      getQueuedBytes: () => simulatedQueueBytes,
      write: (rawPacket) => {
        const { header } = decodeGlassFramePacket(rawPacket);
        if (header.isCodecConfig) {
          hasCodecConfig = true;
        }
        if (lastAcceptedFrameSeq > 0 && header.frameSeq > lastAcceptedFrameSeq + 1 && !header.isKeyframe) {
          awaitingKeyframe = true;
          discardedDependentFrames += 1;
          manager.requestKeyframe(session.sessionId, "slow-viewer");
          return;
        }
        if (awaitingKeyframe) {
          if (!hasCodecConfig || !header.isKeyframe) {
            if (!header.isCodecConfig) discardedDependentFrames += 1;
            return;
          }
          awaitingKeyframe = false;
          if (lastAcceptedFrameSeq > 0) resyncCount += 1;
        }
        lastAcceptedFrameSeq = header.frameSeq;
        acceptedSeqs.push(header.frameSeq);
      },
      close: () => undefined,
    });

    const dummyNal = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x41, 0x9a]);
    manager.ingestFrame(session.sessionId, { frameSeq: 1, flags: GLASS_FLAG_CODEC_CONFIG, captureMs: Date.now(), encodeUs: 200, echoInputSeq: 0 }, dummyNal, hostSecret);
    manager.ingestFrame(session.sessionId, { frameSeq: 2, flags: GLASS_FLAG_KEYFRAME, captureMs: Date.now(), encodeUs: 800, echoInputSeq: 0 }, dummyNal, hostSecret);
    manager.ingestFrame(session.sessionId, { frameSeq: 3, flags: 0, captureMs: Date.now(), encodeUs: 400, echoInputSeq: 0 }, dummyNal, hostSecret);

    simulatedQueueBytes = GLASS_VIEWER_BACKPRESSURE_BYTES + 1024;
    const droppedRes = manager.ingestFrame(session.sessionId, { frameSeq: 4, flags: 0, captureMs: Date.now(), encodeUs: 400, echoInputSeq: 0 }, dummyNal, hostSecret);
    expect(droppedRes.droppedFrames).toBe(1);
    expect(droppedRes.totalDroppedFrames).toBe(1);

    simulatedQueueBytes = 0;
    manager.ingestFrame(session.sessionId, { frameSeq: 5, flags: 0, captureMs: Date.now(), encodeUs: 400, echoInputSeq: 0 }, dummyNal, hostSecret);
    expect(discardedDependentFrames).toBe(1);
    expect(keyframeEvents.length).toBe(1);

    manager.ingestFrame(session.sessionId, { frameSeq: 6, flags: GLASS_FLAG_KEYFRAME, captureMs: Date.now(), encodeUs: 850, echoInputSeq: 0 }, dummyNal, hostSecret);
    expect(resyncCount).toBe(1);
    expect(acceptedSeqs).toEqual([2, 3, 6]);
    detach();

    const { srv, adminToken } = await startTestDaemon();
    const { session: benchSession, hostSecret: benchSecret } = await createSyntheticGlassSession(srv.url, adminToken, {
      windowId: "win-bench-loopback",
    });
    const hostSse = await connectHostEventsSse(srv.url, benchSession.sessionId, adminToken, benchSecret);
    const viewer = await connectGlassBinaryStream(srv.url, benchSession.sessionId, adminToken, "bench-viewer", "control");
    const takeover = await jsonRequest<{ readonly ok: true; readonly controlEpoch: number }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${benchSession.sessionId}/control/takeover`,
      {
        token: adminToken,
        body: {
          clientId: "bench-viewer",
          expectedWindowId: benchSession.window.windowId,
          expectedWindowInstanceId: benchSession.window.windowInstanceId,
        },
      },
    );

    const inputToPresentAckMs: number[] = [];
    for (let seq = 1; seq <= 10; seq += 1) {
      const sentAt = performance.now();
      const inputRes = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${benchSession.sessionId}/input`, {
        token: adminToken,
        body: {
          clientId: "bench-viewer",
          controlEpoch: takeover.data.controlEpoch,
          expectedWindowId: benchSession.window.windowId,
          expectedWindowInstanceId: benchSession.window.windowInstanceId,
          inputSeq: seq,
          clientSentMs: Date.now(),
          event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
        },
      });
      expect(inputRes.status).toBe(200);
      await waitForCondition(() => hostSse.events.some((e) => e.event === "glass.input" && e.data.inputSeq === seq), 2_000);
      const frameRes = await fetch(`${srv.url}/api/window-glass/sessions/${benchSession.sessionId}/frames`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${adminToken}`,
          "x-glass-host-secret": benchSecret,
          "x-glass-frame-seq": String(seq),
          "x-glass-codec": "h264",
          "x-glass-flags": String(seq === 1 ? GLASS_FLAG_KEYFRAME | GLASS_FLAG_CODEC_CONFIG : 0),
          "x-glass-capture-ms": String(Date.now()),
          "x-glass-encode-us": "350",
          "x-glass-echo-input-seq": String(seq),
          "x-glass-width": "1280",
          "x-glass-height": "800",
        },
        body: dummyNal,
      });
      expect(frameRes.status).toBe(200);
      await waitForCondition(() => viewer.packets.some((p) => p.header.echoInputSeq >= seq), 2_000);
      inputToPresentAckMs.push(performance.now() - sentAt);
    }
    expect(inputToPresentAckMs.length).toBe(10);
    viewer.close();
    hostSse.close();

    for (const tool of VIBEMUX_MCP_TOOLS) {
      expect(tool.name.toLowerCase()).not.toMatch(/glass|grant|bootstrap|enrollment/);
    }
    const mcpList = await jsonRequest<{ readonly result: { readonly tools: { readonly name: string }[] } }>(
      srv.url,
      "POST",
      "/mcp",
      {
        token: adminToken,
        body: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      },
    );
    expect(mcpList.status).toBe(200);
    for (const tool of mcpList.data.result.tools) {
      expect(tool.name.toLowerCase()).not.toMatch(/glass|grant|bootstrap|enrollment/);
    }
    const mcpCallGlass = await jsonRequest<{
      readonly result?: { readonly isError?: boolean; readonly content?: { readonly text?: string }[] };
      readonly error?: { readonly code: number };
    }>(srv.url, "POST", "/mcp", {
      token: adminToken,
      body: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "window_glass_input", arguments: {} } },
    });
    expect(mcpCallGlass.status).toBe(200);
    expect(mcpCallGlass.data.error !== undefined || mcpCallGlass.data.result?.isError === true).toBe(true);

    const mcpCallGrants = await jsonRequest<{
      readonly result?: { readonly isError?: boolean };
      readonly error?: { readonly code: number };
    }>(srv.url, "POST", "/mcp", {
      token: adminToken,
      body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "pair_bootstrap_enable", arguments: {} } },
    });
    expect(mcpCallGrants.status).toBe(200);
    expect(mcpCallGrants.data.error !== undefined || mcpCallGrants.data.result?.isError === true).toBe(true);
  });
});

function connectRawSse(
  baseUrl: string,
  path: string,
  token: string,
): Promise<{
  readonly status: number;
  readonly events: ParsedSseMessage[];
  readonly closedPromise: Promise<void>;
  readonly close: () => void;
}> {
  return new Promise((resolveReady, rejectReady) => {
    const parsed = new URL(`${baseUrl}${path}`);
    const events: ParsedSseMessage[] = [];
    let buffer = "";
    let resolveClosed = (): void => undefined;
    const closedPromise = new Promise<void>((resolve) => {
      resolveClosed = resolve;
    });
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
      },
      (res: IncomingMessage) => {
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          buffer += chunk;
          let boundary = buffer.indexOf("\n\n");
          while (boundary >= 0) {
            const rawBlock = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            let evName = "message";
            let dataLine = "";
            for (const line of rawBlock.split("\n")) {
              if (line.startsWith("event:")) evName = line.slice("event:".length).trim();
              if (line.startsWith("data:")) dataLine += line.slice("data:".length).trim();
            }
            if (dataLine.length > 0) {
              try {
                events.push({ event: evName, data: JSON.parse(dataLine) as Record<string, unknown> });
              } catch {
                void evName;
              }
            }
            boundary = buffer.indexOf("\n\n");
          }
        });
        res.once("end", () => resolveClosed());
        res.once("close", () => resolveClosed());
        resolveReady({
          status: res.statusCode ?? 0,
          events,
          closedPromise,
          close: () => {
            res.destroy();
            req.destroy();
          },
        });
      },
    );
    req.once("error", rejectReady);
    req.end();
  });
}

describe('Centralized fail-closed authorization matrix & immediate SSE revocation teardown (spec/core/bridge.md, "Revocable narrow-scoped per-device grants require protected transport and explicit Mac approval")', () => {
  test("glass:watch-only and glass:watch+control grants fail closed on all legacy, admin, preview, MCP, and unknown routes", async () => {
    const { srv, adminToken } = await startTestDaemon();
    const projDir = join(createTempDir("vibemux-auth-proj-"), "repo");
    mkdirSync(projDir, { recursive: true });
    const { rootSession } = await srv.daemon.registerProject({
      id: "proj-auth",
      name: "Auth Test Project",
      rootPath: projDir,
      harness: "shell",
    });

    const enabled = await jsonRequest<BootstrapEnableResponse>(srv.url, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: {},
    });
    const bootstrapSecret = enabled.data.bootstrapRecord.bootstrapSecret;

    const watchOnly = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "dev-watch-only",
      deviceLabel: "Watch Only",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEwatchonlymatrix1111",
      requestedScopes: ["glass:watch"],
      approvedScopes: ["glass:watch"],
    });
    const glassControl = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "dev-glass-ctrl",
      deviceLabel: "Glass Control",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEglassctrlmatrix2222",
      requestedScopes: ["glass:watch", "glass:control"],
      approvedScopes: ["glass:watch", "glass:control"],
    });

    const { session } = await createSyntheticGlassSession(srv.url, adminToken);

    expect((await jsonRequest(srv.url, "GET", "/api/window-glass/sessions", { token: watchOnly.deviceToken })).status).toBe(200);
    expect(
      (await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/keyframe`, { token: watchOnly.deviceToken, body: {} }))
        .status,
    ).toBe(200);
    expect((await jsonRequest(srv.url, "GET", "/api/pair/bootstrap/status", { token: watchOnly.deviceToken })).status).toBe(200);
    const watchStream = await connectGlassBinaryStream(srv.url, session.sessionId, watchOnly.deviceToken, "w-only", "watch");
    expect(watchStream.status).toBe(200);
    watchStream.close();

    const watchDenied: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[] = [
      {
        method: "POST",
        path: `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
        body: { clientId: "w-only", expectedWindowId: session.window.windowId, expectedWindowInstanceId: session.window.windowInstanceId },
      },
      {
        method: "POST",
        path: `/api/window-glass/sessions/${session.sessionId}/input`,
        body: {
          clientId: "w-only",
          controlEpoch: 0,
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
          inputSeq: 1,
          clientSentMs: Date.now(),
          event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
        },
      },
      { method: "GET", path: "/api/snapshot" },
      { method: "GET", path: "/api/events" },
      { method: "GET", path: "/api/sessions" },
      { method: "POST", path: "/api/sessions", body: { projectId: "proj-auth", harness: "shell" } },
      { method: "POST", path: `/api/sessions/${rootSession.id}/send`, body: { text: "hi" } },
      { method: "GET", path: "/api/pair/grants" },
      { method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
      { method: "GET", path: "/api/config" },
      { method: "GET", path: "/api/automations" },
      { method: "GET", path: "/api/automations/fusions" },
      { method: "GET", path: "/preview/3000/" },
      { method: "GET", path: "/api/future-unmapped-route" },
    ];
    for (const reqSpec of watchDenied) {
      const res = await jsonRequest(srv.url, reqSpec.method, reqSpec.path, {
        token: watchOnly.deviceToken,
        ...(reqSpec.body !== undefined ? { body: reqSpec.body } : {}),
      });
      expect(res.status, `${reqSpec.method} ${reqSpec.path}`).toBe(403);
    }

    const takeoverRes = await jsonRequest<{ readonly controlEpoch: number }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${session.sessionId}/control/takeover`,
      {
        token: glassControl.deviceToken,
        body: {
          clientId: "ctrl-only",
          expectedWindowId: session.window.windowId,
          expectedWindowInstanceId: session.window.windowInstanceId,
        },
      },
    );
    expect(takeoverRes.status).toBe(200);
    expect(
      (
        await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${session.sessionId}/input`, {
          token: glassControl.deviceToken,
          body: {
            clientId: "ctrl-only",
            controlEpoch: takeoverRes.data.controlEpoch,
            expectedWindowId: session.window.windowId,
            expectedWindowInstanceId: session.window.windowInstanceId,
            inputSeq: 1,
            clientSentMs: Date.now(),
            event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
          },
        })
      ).status,
    ).toBe(200);

    const glassControlDenied: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[] = [
      { method: "GET", path: "/api/snapshot" },
      { method: "GET", path: "/api/events" },
      { method: "POST", path: "/api/sessions", body: { projectId: "proj-auth", harness: "shell" } },
      { method: "POST", path: `/api/sessions/${rootSession.id}/send`, body: { text: "hi" } },
      { method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
      { method: "GET", path: "/api/pair/grants" },
      { method: "GET", path: "/api/future-unmapped-route" },
    ];
    for (const reqSpec of glassControlDenied) {
      const res = await jsonRequest(srv.url, reqSpec.method, reqSpec.path, {
        token: glassControl.deviceToken,
        ...(reqSpec.body !== undefined ? { body: reqSpec.body } : {}),
      });
      expect(res.status, `${reqSpec.method} ${reqSpec.path}`).toBe(403);
    }
  });

  test("read and read+chat grants enforce snapshot redaction, immediate SSE revocation teardown, narrow chat scope, and keep legacy QR intact", async () => {
    const { srv, adminToken } = await startTestDaemon();
    const projDir = join(createTempDir("vibemux-read-proj-"), "repo");
    mkdirSync(projDir, { recursive: true });
    const { rootSession } = await srv.daemon.registerProject({
      id: "proj-read",
      name: "Read Test Project",
      rootPath: projDir,
      harness: "shell",
    });
    await srv.daemon.registerAccount({
      id: "acct-secret",
      provider: "claude",
      label: "Private Host Account",
      profileDir: "/private/host/profile",
    });
    await srv.daemon.attachMcpServer({
      id: "mcp-secret",
      kind: "custom",
      name: "Secret Connector",
      transport: "http",
      commandOrUrl: "http://127.0.0.1:9999/secret",
    });

    const enabled = await jsonRequest<BootstrapEnableResponse>(srv.url, "POST", "/api/pair/bootstrap/enable", {
      token: adminToken,
      body: {},
    });
    const bootstrapSecret = enabled.data.bootstrapRecord.bootstrapSecret;

    const readOnly = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "dev-read-only",
      deviceLabel: "Read Only",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEreadonlymatrix3333",
      requestedScopes: ["read"],
      approvedScopes: ["read"],
    });
    const readChat = await approveAndClaimDevice(srv.url, adminToken, bootstrapSecret, {
      deviceId: "dev-read-chat",
      deviceLabel: "Read + Chat",
      devicePublicKey: "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEreadchatmatrix4444",
      requestedScopes: ["read", "chat"],
      approvedScopes: ["read", "chat"],
    });

    const { session: glassSession } = await createSyntheticGlassSession(srv.url, adminToken);

    expect((await jsonRequest(srv.url, "GET", "/api/health", { token: readOnly.deviceToken })).status).toBe(200);
    const snapRes = await jsonRequest<ControlPlaneSnapshot & { readonly redactedForScopedGrant?: boolean }>(
      srv.url,
      "GET",
      "/api/snapshot",
      { token: readOnly.deviceToken },
    );
    expect(snapRes.status).toBe(200);
    expect(snapRes.data.redactedForScopedGrant).toBe(true);
    expect(snapRes.data.accounts).toEqual([]);
    expect(snapRes.data.mcpAttachments).toEqual([]);
    expect(snapRes.data.nodes).toEqual([]);
    expect(snapRes.data.audit).toEqual([]);
    expect(snapRes.data.daemon.dataDir).toBe("");
    expect(snapRes.data.projects.every((p) => p.rootPath === "")).toBe(true);
    expect(snapRes.data.sessions.every((s) => s.accountId === "" && s.worktreePath === "")).toBe(true);
    expect(JSON.stringify(snapRes.data)).not.toContain("/private/host/profile");
    expect(JSON.stringify(snapRes.data)).not.toContain("Secret Connector");

    const sessionsRes = await jsonRequest<{ readonly sessions: readonly { readonly accountId: string; readonly worktreePath: string }[] }>(
      srv.url,
      "GET",
      "/api/sessions",
      { token: readOnly.deviceToken },
    );
    expect(sessionsRes.status).toBe(200);
    expect(sessionsRes.data.sessions.every((s) => s.accountId === "" && s.worktreePath === "")).toBe(true);

    const readDenied: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[] = [
      { method: "POST", path: `/api/sessions/${rootSession.id}/send`, body: { text: "nope" } },
      { method: "POST", path: "/api/sessions", body: { projectId: "proj-read", harness: "shell" } },
      { method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
      { method: "GET", path: "/api/pair/grants" },
      { method: "GET", path: "/api/window-glass/sessions" },
      { method: "GET", path: `/api/window-glass/sessions/${glassSession.sessionId}/stream` },
      {
        method: "POST",
        path: `/api/window-glass/sessions/${glassSession.sessionId}/control/takeover`,
        body: { clientId: "r", expectedWindowId: glassSession.window.windowId, expectedWindowInstanceId: glassSession.window.windowInstanceId },
      },
      { method: "GET", path: "/api/future-unmapped-route" },
    ];
    for (const reqSpec of readDenied) {
      const res = await jsonRequest(srv.url, reqSpec.method, reqSpec.path, {
        token: readOnly.deviceToken,
        ...(reqSpec.body !== undefined ? { body: reqSpec.body } : {}),
      });
      expect(res.status, `readOnly ${reqSpec.method} ${reqSpec.path}`).toBe(403);
    }

    const eventsSse = await connectRawSse(srv.url, "/api/events", readOnly.deviceToken);
    expect(eventsSse.status).toBe(200);
    await waitForCondition(() => eventsSse.events.some((e) => e.event === "ready"), 2_000);
    const sessionSse = await connectRawSse(srv.url, `/api/sessions/${rootSession.id}/stream`, readOnly.deviceToken);
    expect(sessionSse.status).toBe(200);
    await waitForCondition(() => sessionSse.events.some((e) => e.event === "chunk"), 2_000);

    const revokeRead = await jsonRequest<DeviceGrantRevokeResponse>(
      srv.url,
      "DELETE",
      `/api/pair/grants/${readOnly.grant.grantId}`,
      { token: adminToken },
    );
    expect(revokeRead.status).toBe(200);
    expect(revokeRead.data.closedSseConnections).toBeGreaterThanOrEqual(2);
    await eventsSse.closedPromise;
    await sessionSse.closedPromise;

    const chatSend = await jsonRequest(srv.url, "POST", `/api/sessions/${rootSession.id}/send`, {
      token: readChat.deviceToken,
      body: { text: "echo hello", mode: "queue" },
    });
    expect(chatSend.status).toBe(200);

    const chatDenied: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[] = [
      { method: "POST", path: "/api/sessions", body: { projectId: "proj-read", harness: "shell" } },
      { method: "POST", path: `/api/sessions/${rootSession.id}/send-key`, body: { key: "Enter" } },
      { method: "POST", path: `/api/sessions/${rootSession.id}/stop`, body: {} },
      { method: "POST", path: "/mcp", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } },
      { method: "GET", path: "/api/pair/grants" },
      {
        method: "POST",
        path: `/api/window-glass/sessions/${glassSession.sessionId}/control/takeover`,
        body: { clientId: "c", expectedWindowId: glassSession.window.windowId, expectedWindowInstanceId: glassSession.window.windowInstanceId },
      },
      { method: "GET", path: "/api/future-unmapped-route" },
    ];
    for (const reqSpec of chatDenied) {
      const res = await jsonRequest(srv.url, reqSpec.method, reqSpec.path, {
        token: readChat.deviceToken,
        ...(reqSpec.body !== undefined ? { body: reqSpec.body } : {}),
      });
      expect(res.status, `readChat ${reqSpec.method} ${reqSpec.path}`).toBe(403);
    }

    const qrCreate = await jsonRequest<{ readonly code: string }>(srv.url, "POST", "/api/pair/create", {
      token: adminToken,
      body: {},
    });
    expect(qrCreate.status).toBe(201);
    const qrRedeem = await jsonRequest<{ readonly token: string }>(srv.url, "POST", "/api/pair/redeem", {
      body: { code: qrCreate.data.code, label: "Legacy QR Client" },
    });
    expect(qrRedeem.status).toBe(200);
    const legacySnap = await jsonRequest<ControlPlaneSnapshot & { readonly redactedForScopedGrant?: boolean }>(
      srv.url,
      "GET",
      "/api/snapshot",
      { token: qrRedeem.data.token },
    );
    expect(legacySnap.status).toBe(200);
    expect(legacySnap.data.redactedForScopedGrant).toBeUndefined();
    expect(legacySnap.data.accounts.length).toBeGreaterThanOrEqual(1);
    expect((await jsonRequest(srv.url, "GET", "/api/config", { token: qrRedeem.data.token })).status).toBe(200);
    expect((await jsonRequest(srv.url, "GET", "/api/pair/grants", { token: qrRedeem.data.token })).status).toBe(403);
  });

  test("paired_legacy preserves main routes, fails closed 403 GLASS_GRANT_REQUIRED on default Window Glass, allows explicit synthetic_in_app demo opt-in, and binds control to caller identity", async () => {
    const { srv, adminToken } = await startTestDaemon();
    const projDir = join(createTempDir("vibemux-legacy-proj-"), "repo");
    mkdirSync(projDir, { recursive: true });
    const { rootSession } = await srv.daemon.registerProject({
      id: "proj-legacy",
      name: "Legacy Test Project",
      rootPath: projDir,
      harness: "shell",
    });

    const mintLegacyToken = async (label: string): Promise<string> => {
      const created = await jsonRequest<{ readonly code: string }>(srv.url, "POST", "/api/pair/create", {
        token: adminToken,
        body: {},
      });
      expect(created.status).toBe(201);
      const redeemed = await jsonRequest<{ readonly token: string }>(srv.url, "POST", "/api/pair/redeem", {
        body: { code: created.data.code, label },
      });
      expect(redeemed.status).toBe(200);
      return redeemed.data.token;
    };

    const legacyTokenA = await mintLegacyToken("Legacy A");
    const legacyTokenB = await mintLegacyToken("Legacy B");

    expect((await jsonRequest(srv.url, "GET", "/api/snapshot", { token: legacyTokenA })).status).toBe(200);
    expect((await jsonRequest(srv.url, "GET", "/api/sessions", { token: legacyTokenA })).status).toBe(200);
    expect(
      (
        await jsonRequest(srv.url, "POST", `/api/sessions/${rootSession.id}/send`, {
          token: legacyTokenA,
          body: { text: "legacy ping", mode: "queue" },
        })
      ).status,
    ).toBe(200);

    const { session: defaultGlass } = await createSyntheticGlassSession(srv.url, adminToken, {
      windowId: "win-default-locked",
    });
    expect(defaultGlass.legacySyntheticDemoAllowed).toBe(false);

    const legacyListDefault = await jsonRequest<{ readonly sessions: GlassSessionState[] }>(
      srv.url,
      "GET",
      "/api/window-glass/sessions",
      { token: legacyTokenA },
    );
    expect(legacyListDefault.status).toBe(200);
    expect(legacyListDefault.data.sessions).toEqual([]);

    const defaultDenied: readonly { readonly method: string; readonly path: string; readonly body?: unknown }[] = [
      { method: "GET", path: `/api/window-glass/sessions/${defaultGlass.sessionId}` },
      { method: "GET", path: `/api/window-glass/sessions/${defaultGlass.sessionId}/stream?clientId=leg-a` },
      { method: "POST", path: `/api/window-glass/sessions/${defaultGlass.sessionId}/keyframe`, body: {} },
      {
        method: "POST",
        path: `/api/window-glass/sessions/${defaultGlass.sessionId}/control/takeover`,
        body: {
          clientId: "leg-a",
          expectedWindowId: defaultGlass.window.windowId,
          expectedWindowInstanceId: defaultGlass.window.windowInstanceId,
        },
      },
      {
        method: "POST",
        path: `/api/window-glass/sessions/${defaultGlass.sessionId}/input`,
        body: {
          clientId: "leg-a",
          controlEpoch: 0,
          expectedWindowId: defaultGlass.window.windowId,
          expectedWindowInstanceId: defaultGlass.window.windowInstanceId,
          inputSeq: 1,
          clientSentMs: Date.now(),
          event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
        },
      },
    ];
    for (const spec of defaultDenied) {
      const res = await jsonRequest(srv.url, spec.method, spec.path, {
        token: legacyTokenA,
        ...(spec.body !== undefined ? { body: spec.body } : {}),
      });
      expect(res.status, `${spec.method} ${spec.path}`).toBe(403);
      expect(res.data.code).toBe("GLASS_GRANT_REQUIRED");
    }

    const { session: optedInDemo } = await createSyntheticGlassSession(srv.url, adminToken, {
      windowId: "win-legacy-demo",
      allowLegacySyntheticDemo: true,
    });
    expect(optedInDemo.legacySyntheticDemoAllowed).toBe(true);

    const legacyListDemo = await jsonRequest<{ readonly sessions: GlassSessionState[] }>(
      srv.url,
      "GET",
      "/api/window-glass/sessions",
      { token: legacyTokenA },
    );
    expect(legacyListDemo.status).toBe(200);
    expect(legacyListDemo.data.sessions.map((s) => s.sessionId)).toEqual([optedInDemo.sessionId]);

    const demoStream = await connectGlassBinaryStream(srv.url, optedInDemo.sessionId, legacyTokenA, "shared-client-id", "watch");
    expect(demoStream.status).toBe(200);

    const demoTakeover = await jsonRequest<{ readonly controlEpoch: number }>(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${optedInDemo.sessionId}/control/takeover`,
      {
        token: legacyTokenA,
        body: {
          clientId: "shared-client-id",
          expectedWindowId: optedInDemo.window.windowId,
          expectedWindowInstanceId: optedInDemo.window.windowInstanceId,
        },
      },
    );
    expect(demoTakeover.status).toBe(200);

    const spoofedClientIdInput = await jsonRequest(
      srv.url,
      "POST",
      `/api/window-glass/sessions/${optedInDemo.sessionId}/input`,
      {
        token: legacyTokenB,
        body: {
          clientId: "shared-client-id",
          controlEpoch: demoTakeover.data.controlEpoch,
          expectedWindowId: optedInDemo.window.windowId,
          expectedWindowInstanceId: optedInDemo.window.windowInstanceId,
          inputSeq: 1,
          clientSentMs: Date.now(),
          event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
        },
      },
    );
    expect(spoofedClientIdInput.status).toBe(409);
    expect(spoofedClientIdInput.data.code).toBe("CONTROL_REQUIRED");

    const ownerInput = await jsonRequest(srv.url, "POST", `/api/window-glass/sessions/${optedInDemo.sessionId}/input`, {
      token: legacyTokenA,
      body: {
        clientId: "shared-client-id",
        controlEpoch: demoTakeover.data.controlEpoch,
        expectedWindowId: optedInDemo.window.windowId,
        expectedWindowInstanceId: optedInDemo.window.windowInstanceId,
        inputSeq: 2,
        clientSentMs: Date.now(),
        event: { kind: "click", xNorm: 0.5, yNorm: 0.5 },
      },
    });
    expect(ownerInput.status).toBe(200);
    demoStream.close();
  });

  test("WindowGlassManager writeFrame relays shared header and payload without per-viewer copies and restamps epoch only when changed", () => {
    const manager = new WindowGlassManager();
    const { session, hostSecret } = manager.createSession({
      windowId: "win-zero-copy",
      ownerPid: 4242,
      appBundleId: "com.vibemux.test",
      title: "Zero-copy relay",
      sourceKind: "synthetic_in_app",
      widthPx: 1280,
      heightPx: 720,
      focused: true,
      accessibilityGranted: true,
    });

    const viewerAFrames: { readonly header: Buffer; readonly payload: Buffer }[] = [];
    const viewerBFrames: { readonly header: Buffer; readonly payload: Buffer }[] = [];
    const viewerCCombined: Buffer[] = [];
    const adminCaller = { kind: "admin" as const };

    const a = manager.attachViewer(
      session.sessionId,
      {
        clientId: "v-a",
        role: "watch",
        grantId: null,
        getQueuedBytes: () => 0,
        write: () => {
          throw new Error("write should not be used when writeFrame is present");
        },
        writeFrame: (header, payload) => {
          viewerAFrames.push({ header, payload });
        },
        close: () => undefined,
      },
      adminCaller,
    );
    const b = manager.attachViewer(
      session.sessionId,
      {
        clientId: "v-b",
        role: "watch",
        grantId: null,
        getQueuedBytes: () => 0,
        write: () => {
          throw new Error("write should not be used when writeFrame is present");
        },
        writeFrame: (header, payload) => {
          viewerBFrames.push({ header, payload });
        },
        close: () => undefined,
      },
      adminCaller,
    );
    const c = manager.attachViewer(
      session.sessionId,
      {
        clientId: "v-c",
        role: "watch",
        grantId: null,
        getQueuedBytes: () => 0,
        write: (packet) => {
          viewerCCombined.push(packet);
        },
        close: () => undefined,
      },
      adminCaller,
    );

    const keyframePayload = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x65, 0xaa, 0xbb, 0xcc]);
    const res = manager.ingestFrame(
      session.sessionId,
      {
        frameSeq: 1,
        codec: "h264",
        flags: GLASS_FLAG_CODEC_CONFIG | GLASS_FLAG_KEYFRAME,
        captureMs: 1_760_000_000_000,
        encodeUs: 400,
        echoInputSeq: 0,
      },
      keyframePayload,
      hostSecret,
    );
    expect(res.deliveredViewers).toBe(3);
    expect(viewerAFrames).toHaveLength(1);
    expect(viewerBFrames).toHaveLength(1);
    expect(viewerCCombined).toHaveLength(1);
    expect(viewerAFrames[0]?.payload).toBe(keyframePayload);
    expect(viewerBFrames[0]?.payload).toBe(keyframePayload);
    expect(viewerAFrames[0]?.header).toBe(viewerBFrames[0]?.header);
    expect(viewerAFrames[0]?.header.byteLength).toBe(GLASS_FRAME_HEADER_BYTES);
    const decodedLegacy = decodeGlassFramePacket(viewerCCombined[0]);
    expect(decodedLegacy.header.controlEpoch).toBe(0);
    expect(decodedLegacy.payload.equals(keyframePayload)).toBe(true);

    const lateSameEpochFrames: { readonly header: Buffer; readonly payload: Buffer }[] = [];
    const lateSame = manager.attachViewer(
      session.sessionId,
      {
        clientId: "v-late-same",
        role: "watch",
        grantId: null,
        getQueuedBytes: () => 0,
        write: () => undefined,
        writeFrame: (header, payload) => {
          lateSameEpochFrames.push({ header, payload });
        },
        close: () => undefined,
      },
      adminCaller,
    );
    expect(lateSameEpochFrames).toHaveLength(1);
    expect(lateSameEpochFrames[0]?.header).toBe(viewerAFrames[0]?.header);
    expect(lateSameEpochFrames[0]?.payload).toBe(keyframePayload);

    const takeover = manager.takeOverControl(
      session.sessionId,
      {
        clientId: "v-a",
        expectedWindowId: session.window.windowId,
        expectedWindowInstanceId: session.window.windowInstanceId,
        expectedOwnerPid: session.window.ownerPid,
      },
      adminCaller,
    );
    expect(takeover.controlEpoch).toBe(1);

    const lateNewEpochFrames: { readonly header: Buffer; readonly payload: Buffer }[] = [];
    const lateNew = manager.attachViewer(
      session.sessionId,
      {
        clientId: "v-late-new",
        role: "watch",
        grantId: null,
        getQueuedBytes: () => 0,
        write: () => undefined,
        writeFrame: (header, payload) => {
          lateNewEpochFrames.push({ header, payload });
        },
        close: () => undefined,
      },
      adminCaller,
    );
    expect(lateNewEpochFrames).toHaveLength(1);
    expect(lateNewEpochFrames[0]?.payload).toBe(keyframePayload);
    expect(lateNewEpochFrames[0]?.header).not.toBe(viewerAFrames[0]?.header);
    expect(viewerAFrames[0]?.header.readUInt32BE(44)).toBe(0);
    const decodedRestamped = decodeGlassFramePacket(
      Buffer.concat([lateNewEpochFrames[0].header, lateNewEpochFrames[0].payload]),
    );
    expect(decodedRestamped.header.controlEpoch).toBe(1);
    expect(decodedRestamped.payload.equals(keyframePayload)).toBe(true);

    a.detach();
    b.detach();
    c.detach();
    lateSame.detach();
    lateNew.detach();
    manager.shutdown();
  });

  test("DaemonStore caches device_grants token-hash lookups and last_used_at updates and clears state on close", () => {
    const dir = createTempDir("vibemux-store-cache-");
    const store = new DaemonStore(dir);
    const grantId = generateDeviceGrantId();
    const token = generateDeviceGrantToken();
    const tokenHash = sha256TokenHash(token);
    const createdAt = Date.now();
    store.createDeviceGrant({
      grantId,
      deviceId: "iphone-cache-test",
      deviceLabel: "Cache Test iPhone",
      tokenHash,
      scopes: ["read", "glass:watch"],
      source: "bootstrap",
      createdAt,
      lastUsedAt: null,
      expiresAt: null,
      revokedAt: null,
    });

    const firstLookup = store.getDeviceGrantByTokenHash(tokenHash);
    expect(firstLookup?.grantId).toBe(grantId);
    expect(firstLookup?.lastUsedAt).toBeNull();
    expect(store.getDeviceGrantByTokenHash(sha256TokenHash("vbm_dev_00000000000000000000000000000000"))).toBeUndefined();

    const usedAt = createdAt + 1234;
    store.touchDeviceGrantLastUsed(grantId, usedAt);
    const secondLookup = store.getDeviceGrantByTokenHash(tokenHash);
    expect(secondLookup?.lastUsedAt).toBe(usedAt);

    store.close();
    expect(store.isClosed()).toBe(true);
    expect(() => store.getDeviceGrantByTokenHash(tokenHash)).toThrow("DaemonStore is closed");
    expect(() => store.getSession("missing")).toThrow("DaemonStore is closed");
  });
});
