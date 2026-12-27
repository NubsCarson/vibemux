// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { execFile } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { scrubSecrets } from "@vibemux/core";
import { hostName } from "./platform.ts";

const SIDECAR_METADATA_PATH_RE = /^\/metadata\/([^/]+)$/;
const SIDECAR_STATUS_PATH_RE = /^\/status\/([^/]+)$/;

export type AntigravityBridgeMode = "direct_env" | "sidecar_socket" | "unavailable";

export interface AntigravityContinuationEligibility {
  readonly eligible: boolean;
  readonly provider: "antigravity";
  readonly conversationId: string;
  readonly rootConversationId?: string;
  readonly parentConversationId?: string;
  readonly isInteractive?: boolean;
  readonly workspaceUris: readonly string[];
  readonly accountHost: string;
  readonly projectId?: string;
  readonly runState?: string;
  readonly turnActive: boolean;
  readonly bridgeMode: AntigravityBridgeMode;
  readonly deliveryMechanism: "agentapi_send_message";
  readonly attributionMode: "system_message_bridge";
  readonly reason?: string;
}

export interface AntigravityContinueReceipt {
  readonly idempotencyKey: string;
  readonly conversationId: string;
  readonly rootConversationId: string;
  readonly queuedWhileActive: boolean;
  readonly sentAt: number;
}

export interface AntigravityContinueResponse {
  readonly ok: true;
  readonly conversationId: string;
  readonly rootConversationId: string;
  readonly deliveryMechanism: "agentapi_send_message";
  readonly attributionMode: "system_message_bridge";
  readonly idempotencyKey: string;
  readonly deduplicated: boolean;
  readonly queuedWhileActive: boolean;
  readonly sentAt: number;
}

export interface AntigravityBridgeOptions {
  readonly homeDir?: string;
  readonly accountHost?: string;
  readonly agentApiPath?: string;
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly bridgeSocketPath?: string;
  readonly timeoutMs?: number;
}

export interface AntigravitySidecarHealth {
  readonly ok: true;
  readonly connected: boolean;
  readonly lsHost: string;
  readonly projectId?: string;
}

export interface AntigravityParsedMetadata {
  readonly conversationId: string;
  readonly rootConversationId?: string;
  readonly parentConversationId?: string;
  readonly isInteractive?: boolean;
  readonly workspaceUris: readonly string[];
  readonly projectId?: string;
}

export interface AntigravityConversationStatus {
  readonly conversationId: string;
  readonly runState?: string;
  readonly turnActive: boolean;
}

export interface AntigravitySidecarManifest {
  readonly display_name: string;
  readonly description: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly restart_policy: "on-failure" | "always" | "never";
}

export interface RunningAntigravitySidecarBridge {
  readonly server: Server;
  readonly socketPath: string;
  readonly lsHost: string;
  readonly close: () => Promise<void>;
}

export class AntigravityBridgeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly runState?: string;

  constructor(status: number, code: string, message: string, runState?: string) {
    super(message);
    this.name = "AntigravityBridgeError";
    this.status = status;
    this.code = code;
    if (runState !== undefined) {
      this.runState = runState;
    }
  }
}

const VALID_CONVERSATION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const LOOPBACK_LS_ADDRESS_RE = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i;
const DEFAULT_BRIDGE_TIMEOUT_MS = 5_000;
const MAX_SOCKET_BODY_BYTES = 256 * 1024;
const MAX_AGENTAPI_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_MESSAGE_CONTENT_CHARS = 64 * 1024;
const MAX_TITLE_CHARS = 120;

export function isValidAntigravityConversationId(id: string): boolean {
  return VALID_CONVERSATION_ID_RE.test(id) && !id.includes("..");
}

export function validateLoopbackLsAddress(raw: string | undefined): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) return undefined;
  const match = LOOPBACK_LS_ADDRESS_RE.exec(trimmed);
  if (!match) return undefined;
  const portNum = Number.parseInt(match[1] ?? "", 10);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return undefined;
  return trimmed;
}

function redactSecretValue(text: string, csrf?: string): string {
  let out = scrubSecrets(text);
  if (csrf && csrf.length >= 4) {
    out = out.split(csrf).join("[REDACTED]");
  }
  return out;
}

export function resolveDefaultAntigravityBridgeSocketPath(homeDirOverride?: string): string {
  const envSock = process.env.VIBEMUX_ANTIGRAVITY_BRIDGE_SOCK?.trim();
  if (homeDirOverride === undefined && envSock && envSock.length > 0) {
    return envSock;
  }
  return join(homeDirOverride ?? homedir(), ".vibemux", "antigravity-bridge.sock");
}

export function resolveAntigravityAgentApiPath(options?: {
  readonly homeDir?: string;
  readonly agentApiPath?: string;
}): string {
  if (options?.agentApiPath !== undefined) {
    return options.agentApiPath.trim();
  }
  const wrapperPath = join(options?.homeDir ?? homedir(), ".gemini", "antigravity", "bin", "agentapi");
  if (existsSync(wrapperPath)) {
    return wrapperPath;
  }
  const envPath = process.env.ANTIGRAVITY_AGENTAPI_EXE?.trim();
  if (envPath && envPath.length > 0) {
    return envPath;
  }
  return wrapperPath;
}

function buildAgentApiExecArgs(agentApiPath: string, args: readonly string[]): readonly string[] {
  const baseName = agentApiPath.split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (baseName === "language_server" || baseName === "language_server.exe") {
    return ["agentapi", ...args];
  }
  return args;
}

function resolveDirectCredentials(
  options?: AntigravityBridgeOptions,
): { readonly address: string; readonly csrf: string } | undefined {
  const rawAddress =
    options?.antigravityLsAddress !== undefined
      ? options.antigravityLsAddress
      : process.env.ANTIGRAVITY_LS_ADDRESS;
  const rawCsrf =
    options?.antigravityCsrfToken !== undefined
      ? options.antigravityCsrfToken
      : process.env.ANTIGRAVITY_CSRF_TOKEN;
  const address = validateLoopbackLsAddress(rawAddress);
  const csrf = (rawCsrf ?? "").trim();
  if (!address || csrf.length === 0) return undefined;
  return { address, csrf };
}

function resolveSocketPath(options?: AntigravityBridgeOptions): string {
  if (options?.bridgeSocketPath !== undefined) {
    return options.bridgeSocketPath.trim();
  }
  return resolveDefaultAntigravityBridgeSocketPath(options?.homeDir);
}

function sanitizeTitle(raw?: string): string {
  const cleaned = (raw ?? "Vibemux").replace(/[\r\n\0]+/g, " ").trim();
  if (cleaned.length === 0) return "Vibemux";
  return cleaned.slice(0, MAX_TITLE_CHARS);
}

function execAgentApi(
  agentApiPath: string,
  args: readonly string[],
  credentials: { readonly address: string; readonly csrf: string },
  timeoutMs: number,
): Promise<{ readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolveDone, rejectDone) => {
    if (agentApiPath.length === 0) {
      rejectDone(new AntigravityBridgeError(503, "ANTIGRAVITY_UNAVAILABLE", "Antigravity agentapi binary path is empty"));
      return;
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: credentials.address,
      ANTIGRAVITY_CSRF_TOKEN: credentials.csrf,
    };
    const execArgs = buildAgentApiExecArgs(agentApiPath, args);
    execFile(
      agentApiPath,
      [...execArgs],
      {
        env,
        timeout: timeoutMs,
        maxBuffer: MAX_AGENTAPI_STDOUT_BYTES,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = redactSecretValue(
            (stderr || error.message || "agentapi execution failed").trim(),
            credentials.csrf,
          );
          rejectDone(
            new AntigravityBridgeError(
              503,
              "ANTIGRAVITY_AGENTAPI_FAILED",
              `agentapi failed: ${detail.slice(0, 400)}`,
            ),
          );
          return;
        }
        resolveDone({ stdout, stderr });
      },
    );
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function parseAntigravityMetadataOutput(
  conversationId: string,
  rawOutput: string,
): AntigravityParsedMetadata {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawOutput) as unknown;
  } catch {
    throw new AntigravityBridgeError(
      502,
      "ANTIGRAVITY_INVALID_METADATA",
      "Antigravity agentapi get-conversation-metadata returned non-JSON output",
    );
  }
  const root = asRecord(parsed);
  if (!root) {
    throw new AntigravityBridgeError(
      502,
      "ANTIGRAVITY_INVALID_METADATA",
      "Antigravity agentapi get-conversation-metadata returned non-object payload",
    );
  }

  const responseObj = asRecord(root.response);
  const convMetaObj = asRecord(responseObj?.conversationMetadata ?? root.conversationMetadata);
  const meta = asRecord(convMetaObj?.metadata ?? root.metadata) ?? convMetaObj ?? root;

  const rootConversationId = asNonEmptyString(meta.rootConversationId);
  const parentConversationId = asNonEmptyString(meta.parentConversationId);
  const projectId = asNonEmptyString(meta.projectId);

  const uriSet = new Set<string>();
  if (Array.isArray(meta.workspaceUris)) {
    for (const item of meta.workspaceUris) {
      const s = asNonEmptyString(item);
      if (s) uriSet.add(s);
    }
  }
  if (Array.isArray(meta.workspaces)) {
    for (const item of meta.workspaces) {
      const rec = asRecord(item);
      const uri = asNonEmptyString(rec?.workspaceUri ?? rec?.uri ?? rec?.path);
      if (uri) uriSet.add(uri);
    }
  }

  let isInteractive: boolean | undefined;
  if (typeof meta.isInteractive === "boolean") {
    isInteractive = meta.isInteractive;
  } else {
    const staticConfig = asRecord(meta.staticConfig);
    const builtinAgent = asRecord(staticConfig?.builtinAgent);
    const defaultAgent = asRecord(builtinAgent?.defaultAgent);
    const staticInteractive =
      typeof defaultAgent?.isInteractive === "boolean" ? defaultAgent.isInteractive : undefined;
    const interactionMode = asNonEmptyString(meta.interactionMode);
    if (interactionMode) {
      const upper = interactionMode.toUpperCase();
      if (upper === "INTERACTION_MODE_INTERACTIVE") {
        isInteractive = staticInteractive !== undefined ? staticInteractive : true;
      } else if (upper !== "INTERACTION_MODE_UNSPECIFIED") {
        isInteractive = false;
      } else {
        isInteractive = staticInteractive;
      }
    } else {
      isInteractive = staticInteractive;
    }
  }

  return {
    conversationId,
    ...(rootConversationId !== undefined ? { rootConversationId } : {}),
    ...(parentConversationId !== undefined ? { parentConversationId } : {}),
    ...(isInteractive !== undefined ? { isInteractive } : {}),
    workspaceUris: [...uriSet],
    ...(projectId !== undefined ? { projectId } : {}),
  };
}

export async function queryAntigravityConversationStatusDirect(
  conversationId: string,
  credentials: { readonly address: string; readonly csrf: string },
  timeoutMs = DEFAULT_BRIDGE_TIMEOUT_MS,
): Promise<AntigravityConversationStatus> {
  try {
    const response = await fetch(`http://${credentials.address}/product.v1.ConversationService/GetConversation`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
        "x-antigravity-csrf-token": credentials.csrf,
      },
      body: JSON.stringify({ conversationId }),
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { conversationId, turnActive: false };
    }
    const payload: unknown = await response.json();
    const root = asRecord(payload);
    const conv = asRecord(root?.conversation) ?? root;
    const state = asRecord(conv?.state);
    const runState = asNonEmptyString(state?.runState ?? conv?.runState);
    return {
      conversationId,
      ...(runState !== undefined ? { runState } : {}),
      turnActive: runState === "RUN_STATE_RUNNING",
    };
  } catch {
    return { conversationId, turnActive: false };
  }
}

function socketJsonRequest(
  socketPath: string,
  method: "GET" | "POST",
  reqPath: string,
  body?: unknown,
  timeoutMs = DEFAULT_BRIDGE_TIMEOUT_MS,
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  return new Promise((resolveDone, rejectDone) => {
    let settled = false;
    const finishResolve = (value: { readonly status: number; readonly json: Record<string, unknown> }): void => {
      if (settled) return;
      settled = true;
      resolveDone(value);
    };
    const finishReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      rejectDone(err);
    };
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const req = httpRequest(
      {
        socketPath,
        path: reqPath,
        method,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: "application/json",
          ...(payload !== undefined
            ? {
                "content-type": "application/json; charset=utf-8",
                "content-length": String(Buffer.byteLength(payload, "utf8")),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.once("error", finishReject);
        res.on("data", (chunk: Buffer | string) => {
          const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
          total += buf.length;
          if (total <= MAX_SOCKET_BODY_BYTES) {
            chunks.push(buf);
          }
        });
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          let parsed: Record<string, unknown> = {};
          if (raw.length > 0) {
            try {
              const maybe = JSON.parse(raw) as unknown;
              parsed = asRecord(maybe) ?? {};
            } catch {
              parsed = { error: raw.slice(0, 300) };
            }
          }
          finishResolve({ status: res.statusCode ?? 500, json: parsed });
        });
      },
    );
    req.once("error", finishReject);
    if (payload !== undefined) {
      req.write(payload);
    }
    req.end();
  });
}

function evaluateEligibilityFromMetadata(
  conversationId: string,
  meta: AntigravityParsedMetadata,
  status: AntigravityConversationStatus,
  bridgeMode: "direct_env" | "sidecar_socket",
  accountHost: string,
): AntigravityContinuationEligibility {
  const base = {
    provider: "antigravity" as const,
    conversationId,
    ...(meta.rootConversationId !== undefined ? { rootConversationId: meta.rootConversationId } : {}),
    ...(meta.parentConversationId !== undefined ? { parentConversationId: meta.parentConversationId } : {}),
    ...(meta.isInteractive !== undefined ? { isInteractive: meta.isInteractive } : {}),
    workspaceUris: meta.workspaceUris,
    accountHost,
    ...(meta.projectId !== undefined ? { projectId: meta.projectId } : {}),
    ...(status.runState !== undefined ? { runState: status.runState } : {}),
    turnActive: status.turnActive,
    bridgeMode,
    deliveryMechanism: "agentapi_send_message" as const,
    attributionMode: "system_message_bridge" as const,
  };

  if (meta.parentConversationId !== undefined && meta.parentConversationId.length > 0) {
    return {
      ...base,
      eligible: false,
      reason: `Conversation "${conversationId}" is a subagent of "${meta.rootConversationId ?? meta.parentConversationId}"; only root interactive Antigravity conversations can be continued directly`,
    };
  }
  if (meta.rootConversationId !== conversationId) {
    return {
      ...base,
      eligible: false,
      reason:
        meta.rootConversationId !== undefined
          ? `Conversation "${conversationId}" does not match rootConversationId "${meta.rootConversationId}"; only root conversations can be continued directly`
          : `Conversation "${conversationId}" metadata did not confirm a matching rootConversationId`,
    };
  }
  if (meta.isInteractive === false) {
    return {
      ...base,
      eligible: false,
      reason: `Conversation "${conversationId}" is non-interactive and cannot be continued directly`,
    };
  }

  return {
    ...base,
    eligible: true,
  };
}

export async function checkAntigravityEligibility(
  conversationIdRaw: string,
  options?: AntigravityBridgeOptions,
): Promise<AntigravityContinuationEligibility> {
  const conversationId = conversationIdRaw.trim();
  const accountHost = options?.accountHost?.trim() || hostName();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;

  if (!isValidAntigravityConversationId(conversationId)) {
    return {
      eligible: false,
      provider: "antigravity",
      conversationId,
      workspaceUris: [],
      accountHost,
      turnActive: false,
      bridgeMode: "unavailable",
      deliveryMechanism: "agentapi_send_message",
      attributionMode: "system_message_bridge",
      reason: `Invalid Antigravity conversation ID: ${JSON.stringify(conversationIdRaw)}`,
    };
  }

  const directCreds = resolveDirectCredentials(options);
  if (directCreds) {
    const agentApiPath = resolveAntigravityAgentApiPath(options);
    try {
      const [metaExec, status] = await Promise.all([
        execAgentApi(agentApiPath, ["get-conversation-metadata", conversationId], directCreds, timeoutMs),
        queryAntigravityConversationStatusDirect(conversationId, directCreds, Math.min(timeoutMs, 2_500)),
      ]);
      const meta = parseAntigravityMetadataOutput(conversationId, metaExec.stdout);
      return evaluateEligibilityFromMetadata(conversationId, meta, status, "direct_env", accountHost);
    } catch (error: unknown) {
      const detail = redactSecretValue(error instanceof Error ? error.message : String(error), directCreds.csrf);
      return {
        eligible: false,
        provider: "antigravity",
        conversationId,
        workspaceUris: [],
        accountHost,
        turnActive: false,
        bridgeMode: "direct_env",
        deliveryMechanism: "agentapi_send_message",
        attributionMode: "system_message_bridge",
        reason: `Unable to verify Antigravity conversation "${conversationId}": ${detail}`,
      };
    }
  }

  const socketPath = resolveSocketPath(options);
  if (socketPath.length > 0 && existsSync(socketPath)) {
    try {
      const health = await socketJsonRequest(socketPath, "GET", "/health", undefined, Math.min(timeoutMs, 2_000));
      if (health.status === 200 && health.json.connected === true) {
        const [metaRes, statusRes] = await Promise.all([
          socketJsonRequest(
            socketPath,
            "GET",
            `/metadata/${encodeURIComponent(conversationId)}`,
            undefined,
            timeoutMs,
          ),
          socketJsonRequest(
            socketPath,
            "GET",
            `/status/${encodeURIComponent(conversationId)}`,
            undefined,
            Math.min(timeoutMs, 2_500),
          ).catch((): { readonly status: number; readonly json: Record<string, unknown> } => ({ status: 503, json: {} })),
        ]);
        if (metaRes.status !== 200) {
          const errText = asNonEmptyString(metaRes.json.error) ?? `Sidecar metadata lookup failed (HTTP ${String(metaRes.status)})`;
          return {
            eligible: false,
            provider: "antigravity",
            conversationId,
            workspaceUris: [],
            accountHost,
            turnActive: false,
            bridgeMode: "sidecar_socket",
            deliveryMechanism: "agentapi_send_message",
            attributionMode: "system_message_bridge",
            reason: scrubSecrets(errText),
          };
        }
        const meta: AntigravityParsedMetadata = {
          conversationId,
          ...(asNonEmptyString(metaRes.json.rootConversationId) !== undefined
            ? { rootConversationId: asNonEmptyString(metaRes.json.rootConversationId) }
            : {}),
          ...(asNonEmptyString(metaRes.json.parentConversationId) !== undefined
            ? { parentConversationId: asNonEmptyString(metaRes.json.parentConversationId) }
            : {}),
          ...(typeof metaRes.json.isInteractive === "boolean" ? { isInteractive: metaRes.json.isInteractive } : {}),
          workspaceUris: Array.isArray(metaRes.json.workspaceUris)
            ? metaRes.json.workspaceUris.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            : [],
          ...(asNonEmptyString(metaRes.json.projectId) !== undefined
            ? { projectId: asNonEmptyString(metaRes.json.projectId) }
            : {}),
        };
        const runState = statusRes.status === 200 ? asNonEmptyString(statusRes.json.runState) : undefined;
        const status: AntigravityConversationStatus = {
          conversationId,
          ...(runState !== undefined ? { runState } : {}),
          turnActive: statusRes.status === 200 ? statusRes.json.turnActive === true || runState === "RUN_STATE_RUNNING" : false,
        };
        return evaluateEligibilityFromMetadata(conversationId, meta, status, "sidecar_socket", accountHost);
      }
    } catch {
      void socketPath;
    }
  }

  return {
    eligible: false,
    provider: "antigravity",
    conversationId,
    workspaceUris: [],
    accountHost,
    turnActive: false,
    bridgeMode: "unavailable",
    deliveryMechanism: "agentapi_send_message",
    attributionMode: "system_message_bridge",
    reason:
      'Antigravity sidecar bridge is unavailable. Start "vibemux antigravity-sidecar --serve" inside an Antigravity sidecar (or run vibemux inside an Antigravity sidecar env).',
  };
}

export async function sendAntigravityBridgeMessage(
  input: {
    readonly conversationId: string;
    readonly content: string;
    readonly title?: string;
  },
  options?: AntigravityBridgeOptions,
): Promise<{ readonly sentAt: number; readonly bridgeMode: "direct_env" | "sidecar_socket" }> {
  const conversationId = input.conversationId.trim();
  if (!isValidAntigravityConversationId(conversationId)) {
    throw new AntigravityBridgeError(400, "INVALID_CHAT_ID", `Invalid conversation ID: ${JSON.stringify(input.conversationId)}`);
  }
  const content = input.content.trim();
  if (content.length === 0) {
    throw new AntigravityBridgeError(400, "INVALID_REQUEST", "Message text must not be empty");
  }
  if (content.length > MAX_MESSAGE_CONTENT_CHARS) {
    throw new AntigravityBridgeError(
      400,
      "INVALID_REQUEST",
      `Message text exceeds ${String(MAX_MESSAGE_CONTENT_CHARS)} characters`,
    );
  }
  const title = sanitizeTitle(input.title);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;

  const directCreds = resolveDirectCredentials(options);
  if (directCreds) {
    const agentApiPath = resolveAntigravityAgentApiPath(options);
    await execAgentApi(
      agentApiPath,
      ["send-message", `--title=${title}`, conversationId, content],
      directCreds,
      timeoutMs,
    );
    return { sentAt: Date.now(), bridgeMode: "direct_env" };
  }

  const socketPath = resolveSocketPath(options);
  if (socketPath.length > 0 && existsSync(socketPath)) {
    let response: { readonly status: number; readonly json: Record<string, unknown> };
    try {
      response = await socketJsonRequest(
        socketPath,
        "POST",
        "/send",
        { conversationId, content, title },
        timeoutMs,
      );
    } catch (error: unknown) {
      throw new AntigravityBridgeError(
        503,
        "ANTIGRAVITY_UNAVAILABLE",
        `Failed to reach Antigravity sidecar bridge socket: ${scrubSecrets(error instanceof Error ? error.message : String(error))}`,
      );
    }
    if (response.status !== 200) {
      const code = asNonEmptyString(response.json.code) ?? "ANTIGRAVITY_SEND_FAILED";
      const errMsg = asNonEmptyString(response.json.error) ?? `Sidecar bridge send failed (HTTP ${String(response.status)})`;
      throw new AntigravityBridgeError(response.status >= 400 && response.status < 600 ? response.status : 503, code, scrubSecrets(errMsg));
    }
    const sentAt = typeof response.json.sentAt === "number" && Number.isFinite(response.json.sentAt)
      ? response.json.sentAt
      : Date.now();
    return { sentAt, bridgeMode: "sidecar_socket" };
  }

  throw new AntigravityBridgeError(
    503,
    "ANTIGRAVITY_UNAVAILABLE",
    "Antigravity sidecar bridge is unavailable; cannot send message",
  );
}

export function buildAntigravitySidecarManifest(options?: {
  readonly command?: string;
  readonly socketPath?: string;
}): AntigravitySidecarManifest {
  const command = options?.command?.trim() || "vibemux";
  const args = ["antigravity-sidecar", "--serve"];
  if (options?.socketPath && options.socketPath.trim().length > 0) {
    args.push("--socket", options.socketPath.trim());
  }
  return {
    display_name: "Vibemux Antigravity Bridge",
    description:
      "Local Unix-socket bridge allowing Vibemux to verify metadata and continue eligible root Antigravity conversations via agentapi.",
    command,
    args,
    restart_policy: "on-failure",
  };
}

export function installAntigravitySidecarManifest(options?: {
  readonly homeDir?: string;
  readonly command?: string;
  readonly socketPath?: string;
}): { readonly manifestPath: string; readonly manifest: AntigravitySidecarManifest } {
  const baseHome = options?.homeDir ?? homedir();
  const sidecarDir = join(baseHome, ".gemini", "config", "sidecars", "vibemux-bridge");
  mkdirSync(sidecarDir, { recursive: true, mode: 0o700 });
  const manifestPath = join(sidecarDir, "sidecar.json");
  const manifest = buildAntigravitySidecarManifest({
    command: options?.command,
    socketPath: options?.socketPath,
  });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  chmodSync(manifestPath, 0o600);
  return { manifestPath, manifest };
}

function writeSocketJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

async function readSocketJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const raw of req) {
    const buf = typeof raw === "string" ? Buffer.from(raw, "utf8") : (raw as Buffer);
    total += buf.length;
    if (total > MAX_SOCKET_BODY_BYTES) {
      throw new AntigravityBridgeError(413, "PAYLOAD_TOO_LARGE", "Socket request body too large");
    }
    chunks.push(buf);
  }
  if (total === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks, total).toString("utf8")) as unknown;
  } catch {
    throw new AntigravityBridgeError(400, "INVALID_JSON", "Malformed JSON request body");
  }
  const obj = asRecord(parsed);
  if (!obj) {
    throw new AntigravityBridgeError(400, "INVALID_JSON", "JSON request body must be an object");
  }
  return obj;
}

export async function startAntigravitySidecarBridgeServer(options?: {
  readonly socketPath?: string;
  readonly homeDir?: string;
  readonly agentApiPath?: string;
  readonly antigravityLsAddress?: string;
  readonly antigravityCsrfToken?: string;
  readonly projectId?: string;
  readonly timeoutMs?: number;
}): Promise<RunningAntigravitySidecarBridge> {
  const credentials = resolveDirectCredentials(options);
  if (!credentials) {
    throw new AntigravityBridgeError(
      503,
      "ANTIGRAVITY_UNAVAILABLE",
      "Cannot start Antigravity sidecar bridge without loopback ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN",
    );
  }
  const socketPath = options?.socketPath?.trim() || resolveDefaultAntigravityBridgeSocketPath(options?.homeDir);
  const agentApiPath = resolveAntigravityAgentApiPath(options);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;
  const projectId = asNonEmptyString(options?.projectId ?? process.env.ANTIGRAVITY_PROJECT_ID);

  const socketDir = dirname(socketPath);
  mkdirSync(socketDir, { recursive: true, mode: 0o700 });
  if (existsSync(socketPath)) {
    const stat = lstatSync(socketPath);
    if (!stat.isSocket()) {
      throw new AntigravityBridgeError(
        400,
        "INVALID_SOCKET_PATH",
        `Refusing to overwrite non-socket path: ${socketPath}`,
      );
    }
    unlinkSync(socketPath);
  }

  const lsHost = credentials.address;
  const server = createServer((req, res) => {
    void (async () => {
      try {
        const method = req.method ?? "GET";
        const url = new URL(req.url ?? "/", "http://localhost");
        const pathname = url.pathname;

        if (method === "GET" && pathname === "/health") {
          const health: AntigravitySidecarHealth = {
            ok: true,
            connected: true,
            lsHost,
            ...(projectId !== undefined ? { projectId } : {}),
          };
          writeSocketJson(res, 200, health);
          return;
        }

        const metaMatch = SIDECAR_METADATA_PATH_RE.exec(pathname);
        if (method === "GET" && metaMatch) {
          let conversationId: string;
          try {
            conversationId = decodeURIComponent(metaMatch[1] ?? "").trim();
          } catch {
            writeSocketJson(res, 400, { error: "Invalid conversation ID", code: "INVALID_CHAT_ID" });
            return;
          }
          if (!isValidAntigravityConversationId(conversationId)) {
            writeSocketJson(res, 400, { error: "Invalid conversation ID", code: "INVALID_CHAT_ID" });
            return;
          }
          const execRes = await execAgentApi(
            agentApiPath,
            ["get-conversation-metadata", conversationId],
            credentials,
            timeoutMs,
          );
          const meta = parseAntigravityMetadataOutput(conversationId, execRes.stdout);
          writeSocketJson(res, 200, { ok: true, ...meta });
          return;
        }

        const statusMatch = SIDECAR_STATUS_PATH_RE.exec(pathname);
        if (method === "GET" && statusMatch) {
          let conversationId: string;
          try {
            conversationId = decodeURIComponent(statusMatch[1] ?? "").trim();
          } catch {
            writeSocketJson(res, 400, { error: "Invalid conversation ID", code: "INVALID_CHAT_ID" });
            return;
          }
          if (!isValidAntigravityConversationId(conversationId)) {
            writeSocketJson(res, 400, { error: "Invalid conversation ID", code: "INVALID_CHAT_ID" });
            return;
          }
          const status = await queryAntigravityConversationStatusDirect(
            conversationId,
            credentials,
            Math.min(timeoutMs, 2_500),
          );
          writeSocketJson(res, 200, { ok: true, ...status });
          return;
        }

        if (method === "POST" && pathname === "/send") {
          const body = await readSocketJsonBody(req);
          const conversationId = asNonEmptyString(body.conversationId) ?? "";
          const content = asNonEmptyString(body.content) ?? "";
          const title = sanitizeTitle(typeof body.title === "string" ? body.title : undefined);
          if (!isValidAntigravityConversationId(conversationId)) {
            writeSocketJson(res, 400, { error: "Invalid conversation ID", code: "INVALID_CHAT_ID" });
            return;
          }
          if (content.length === 0 || content.length > MAX_MESSAGE_CONTENT_CHARS) {
            writeSocketJson(res, 400, { error: "content must be a non-empty string", code: "INVALID_REQUEST" });
            return;
          }
          await execAgentApi(
            agentApiPath,
            ["send-message", `--title=${title}`, conversationId, content],
            credentials,
            timeoutMs,
          );
          writeSocketJson(res, 200, {
            ok: true,
            conversationId,
            deliveryMechanism: "agentapi_send_message",
            attributionMode: "system_message_bridge",
            sentAt: Date.now(),
          });
          return;
        }

        writeSocketJson(res, 404, { error: `Not found: ${pathname}`, code: "NOT_FOUND" });
      } catch (error: unknown) {
        if (error instanceof AntigravityBridgeError) {
          writeSocketJson(res, error.status, {
            error: redactSecretValue(error.message, credentials.csrf),
            code: error.code,
          });
          return;
        }
        const msg = redactSecretValue(error instanceof Error ? error.message : String(error), credentials.csrf);
        writeSocketJson(res, 500, { error: msg, code: "INTERNAL_ERROR" });
      }
    })();
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(socketPath, () => {
      server.off("error", rejectReady);
      try {
        chmodSync(socketPath, 0o600);
      } catch {
        void socketPath;
      }
      resolveReady();
    });
  });

  return {
    server,
    socketPath,
    lsHost,
    close: async () => {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      });
      try {
        if (existsSync(socketPath) && lstatSync(socketPath).isSocket()) {
          unlinkSync(socketPath);
        }
      } catch {
        return;
      }
    },
  };
}
