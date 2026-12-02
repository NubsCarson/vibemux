import http from "node:http";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import vibelang from "vibelang-vite";
import { defineConfig, type Connect, type Plugin } from "vite";

const OFFLINE_REASON = "Daemon offline on :4390 — start with: vibemux daemon start";
const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

function resolveDaemonPort(): number {
  const raw = Number(process.env.VIBEMUX_PORT ?? "4390");
  return Number.isInteger(raw) && raw > 0 && raw < 65536 ? raw : 4390;
}

function isLoopbackOrigin(rawOrigin: string): boolean {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function sendJsonStatus(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(body);
}

function sendOfflineFallback(req: Connect.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  const method = (req.method ?? "GET").toUpperCase();
  if (method === "GET" && pathname === "/api/snapshot") {
    sendJsonStatus(res, 200, { connected: false, reason: OFFLINE_REASON });
    return;
  }
  if (method === "GET" && pathname === "/api/search") {
    sendJsonStatus(res, 200, { results: [], offline: true });
    return;
  }
  if (method === "GET" && pathname.endsWith("/checkpoints")) {
    sendJsonStatus(res, 200, { sessionId: "", checkpoints: [], offline: true });
    return;
  }
  if (method === "GET" && pathname.endsWith("/diff")) {
    sendJsonStatus(res, 200, {
      sessionId: "",
      fromTurn: null,
      toTurn: null,
      files: [],
      patch: "",
      truncated: false,
      offline: true,
    });
    return;
  }
  if (method === "GET" && (pathname === "/api/events" || pathname.endsWith("/stream"))) {
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream; charset=utf-8");
      res.setHeader("cache-control", "no-cache");
      res.end(": offline\n\n");
    }
    return;
  }
  sendJsonStatus(res, 200, { ok: false, offline: true, error: OFFLINE_REASON });
}

function checkProxyAccess(req: Connect.IncomingMessage, pathname: string): { readonly ok: boolean; readonly isLoopback: boolean; readonly reason?: string } {
  const remoteAddress = req.socket.remoteAddress ?? "";
  const isLoopback = LOOPBACK_ADDRESSES.has(remoteAddress);
  const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : "";
  const hasBearer = auth.startsWith("Bearer ") && auth.slice("Bearer ".length).trim().length > 0;
  const isRedeem = (req.method ?? "GET").toUpperCase() === "POST" && pathname === "/api/pair/redeem";

  if (!isLoopback) {
    if (!hasBearer && !isRedeem) {
      return { ok: false, isLoopback: false, reason: "Bearer token required for non-loopback proxy requests" };
    }
    return { ok: true, isLoopback: false };
  }

  const host = req.headers.host;
  if (typeof host !== "string" || !LOOPBACK_HOST_RE.test(host.trim())) {
    return { ok: false, isLoopback: true, reason: "Non-loopback Host header rejected on local dev proxy" };
  }

  const fetchSite = typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"].toLowerCase() : "";
  if (fetchSite === "cross-site") {
    return { ok: false, isLoopback: true, reason: "Cross-site request rejected on local dev proxy" };
  }

  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim().length > 0 && !isLoopbackOrigin(origin.trim())) {
    return { ok: false, isLoopback: true, reason: "Cross-origin request rejected on local dev proxy" };
  }

  return { ok: true, isLoopback: true };
}

function buildForwardHeaders(
  req: Connect.IncomingMessage,
  port: number,
  isLoopback: boolean,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { host: `127.0.0.1:${port}` };
  const allow = [
    "accept",
    "authorization",
    "content-type",
    "content-length",
    "last-event-id",
    "mcp-session-id",
    "origin",
    "sec-fetch-site",
  ];
  for (const key of allow) {
    const value = req.headers[key];
    if (value !== undefined) headers[key] = value;
  }
  if (!isLoopback && req.socket.remoteAddress) {
    headers["x-forwarded-for"] = req.socket.remoteAddress;
  }
  return headers;
}

function isUnrelatedPortListener(pathname: string, proxyRes: http.IncomingMessage): boolean {
  if (proxyRes.statusCode !== 404) return false;
  const isFixedRootRoute = pathname === "/api/snapshot" || pathname === "/api/pair/create";
  return isFixedRootRoute && proxyRes.headers["x-content-type-options"] !== "nosniff";
}

function createDaemonMiddleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    const isApi = pathname.startsWith("/api/") || pathname === "/mcp";
    if (!isApi) {
      next();
      return;
    }

    const access = checkProxyAccess(req, pathname);
    if (!access.ok) {
      sendJsonStatus(res, 403, { ok: false, error: access.reason ?? "Forbidden" });
      return;
    }

    const port = resolveDaemonPort();
    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port,
        method: req.method ?? "GET",
        path: rawUrl,
        headers: buildForwardHeaders(req, port, access.isLoopback),
      },
      (proxyRes) => {
        const status = proxyRes.statusCode ?? 502;
        if (status === 502 || status === 503 || status === 504 || isUnrelatedPortListener(pathname, proxyRes)) {
          proxyRes.resume();
          sendOfflineFallback(req, res, pathname);
          return;
        }
        if (!res.headersSent) {
          res.statusCode = status;
          for (const [key, value] of Object.entries(proxyRes.headers)) {
            if (value !== undefined && key.toLowerCase() !== "transfer-encoding") {
              res.setHeader(key, value);
            }
          }
        }
        proxyRes.pipe(res);
      },
    );

    proxyReq.on("error", () => {
      sendOfflineFallback(req, res, pathname);
    });

    res.on("close", () => {
      if (!proxyReq.destroyed) proxyReq.destroy();
    });

    req.pipe(proxyReq);
  };
}

function vibemuxDaemonProxy(): Plugin {
  const middleware = createDaemonMiddleware();
  return {
    name: "vibemux-daemon-proxy",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [vibemuxDaemonProxy(), vibelang(), react(), tailwindcss()],
});
