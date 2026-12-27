// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import type { ControlPlaneState, ControlPlaneStore } from "./controlPlaneStore.ts";
import {
  type ActionResult,
  type ControlPlaneTransport,
  type KeepAwakeOutcome,
  type McpUpstreamMutationOutcome,
  type McpUpstreamPublicRecord,
  type McpUpstreamRegisterInput,
  type RemoteReadinessStatus,
  type RexCaptureBlockResponse,
  type SessionResumeExecuteOutcome,
  type SessionResumeStatusResponse,
  type SoftCloseSessionOutcome,
} from "./types.ts";

export interface V043SliceHost {
  readonly transport: ControlPlaneTransport;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly refresh: () => Promise<void>;
  readonly selectSession: (sessionId: string) => void;
}

export type V043StoreMethods = Pick<
  ControlPlaneStore,
  | "setSessionAlwaysResume"
  | "setKeepAwakeEnabled"
  | "closeSessionWithGrace"
  | "undoCloseSession"
  | "loadMcpUpstreams"
  | "registerMcpUpstream"
  | "removeMcpUpstream"
  | "loadSessionResume"
  | "executeSessionResume"
  | "clearSessionResume"
  | "loadRexSessions"
  | "captureRexBlock"
  | "sendToRexBlock"
  | "loadRemoteStatus"
>;

function createSessionOpsMethods(host: V043SliceHost) {
  async function setSessionAlwaysResume(
    sessionId: string,
    enabled: boolean,
    maxAttempts?: number,
  ): Promise<ActionResult> {
    const token = host.getGeneration();
    const actionKey = `always-resume:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.toggleAlwaysResume
      ? await host.transport.toggleAlwaysResume(sessionId, enabled, maxAttempts)
      : await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/always-resume`,
          { enabled, ...(maxAttempts !== undefined ? { maxAttempts } : {}) },
        );
    if (host.getGeneration() !== token) return result;
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? {
            variant: "ok",
            message: enabled
              ? `Enabled Always-Resume watchdog for ${sessionId}`
              : `Disabled Always-Resume watchdog for ${sessionId}`,
          }
        : { variant: "destructive", message: result.error ?? "Failed to update Always-Resume" },
    });
    if (result.ok) await host.refresh();
    return result;
  }

  async function setKeepAwakeEnabled(enabled: boolean): Promise<KeepAwakeOutcome> {
    const token = host.getGeneration();
    host.emit({ ...host.getState(), busyAction: "keep-awake", feedback: null });
    const result: KeepAwakeOutcome = host.transport.toggleKeepAwake
      ? await host.transport.toggleKeepAwake(enabled)
      : await (async (): Promise<KeepAwakeOutcome> => {
          const action = await host.transport.postAction("/api/keep-awake", { enabled });
          if (!action.ok) return { ok: false, error: action.error ?? "Keep-awake toggle failed" };
          const snap = host.getState().snapshot;
          const existing = snap.connected ? snap.keepAwake : undefined;
          return {
            ok: true,
            keepAwake: {
              enabled,
              supported: existing?.supported ?? true,
              active: enabled ? (existing?.active ?? false) : false,
              pid: enabled ? (existing?.pid ?? null) : null,
              reason: existing?.reason ?? null,
              workingSessions: existing?.workingSessions ?? 0,
              activeWaits: existing?.activeWaits ?? 0,
              since: existing?.since ?? null,
            },
          };
        })();
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    const nextSnapshot =
      result.ok && current.snapshot.connected
        ? { ...current.snapshot, keepAwake: result.keepAwake }
        : current.snapshot;
    host.emit({
      ...current,
      busyAction: null,
      snapshot: nextSnapshot,
      feedback: result.ok
        ? { variant: "ok", message: enabled ? "Keep-Awake enabled" : "Keep-Awake disabled" }
        : { variant: "destructive", message: result.error },
    });
    if (result.ok) void host.refresh();
    return result;
  }

  async function closeSessionWithGrace(
    sessionId: string,
    graceSec?: number,
  ): Promise<SoftCloseSessionOutcome> {
    const token = host.getGeneration();
    const actionKey = `close-session:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: SoftCloseSessionOutcome = host.transport.softCloseSession
      ? await host.transport.softCloseSession(
          sessionId,
          graceSec !== undefined ? { graceSec } : undefined,
        )
      : await (async (): Promise<SoftCloseSessionOutcome> => {
          if (!host.transport.deleteAction) {
            return { ok: false, error: "Session close endpoint unavailable" };
          }
          const suffix = graceSec !== undefined ? `?graceSec=${encodeURIComponent(String(graceSec))}` : "";
          const action = await host.transport.deleteAction(
            `/api/sessions/${encodeURIComponent(sessionId)}${suffix}`,
          );
          if (!action.ok) return { ok: false, error: action.error ?? "Failed to close session" };
          return { ok: true, sessionId, pendingClose: true, undoClose: null };
        })();
    if (host.getGeneration() !== token) return result;
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? {
            variant: "ok",
            message: result.pendingClose
              ? `Closed ${sessionId} — restore available during grace window`
              : `Closed session ${sessionId}`,
          }
        : { variant: "destructive", message: result.error },
    });
    if (result.ok) await host.refresh();
    return result;
  }

  async function undoCloseSession(sessionId: string): Promise<ActionResult> {
    const token = host.getGeneration();
    const actionKey = `undo-close:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.undoCloseSession
      ? await host.transport.undoCloseSession(sessionId)
      : await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/undo-close`,
          {},
        );
    if (host.getGeneration() !== token) return result;
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? { variant: "ok", message: `Restored session ${sessionId}` }
        : { variant: "destructive", message: result.error ?? "Failed to restore session" },
    });
    if (result.ok) {
      await host.refresh();
      host.selectSession(sessionId);
    }
    return result;
  }

  return {
    setSessionAlwaysResume,
    setKeepAwakeEnabled,
    closeSessionWithGrace,
    undoCloseSession,
  };
}

function createMcpUpstreamMethods(host: V043SliceHost) {
  async function loadMcpUpstreams(): Promise<readonly McpUpstreamPublicRecord[]> {
    if (!host.transport.fetchMcpUpstreams) return host.getState().mcpUpstreams;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), mcpUpstreamsLoading: true });
    const upstreams = await host.transport.fetchMcpUpstreams();
    if (host.getGeneration() !== token) return upstreams;
    host.emit({
      ...host.getState(),
      mcpUpstreamsLoading: false,
      mcpUpstreams: upstreams,
    });
    return upstreams;
  }

  async function registerMcpUpstream(
    input: McpUpstreamRegisterInput,
  ): Promise<McpUpstreamMutationOutcome> {
    const token = host.getGeneration();
    host.emit({ ...host.getState(), busyAction: "register-mcp-upstream", feedback: null });
    const result: McpUpstreamMutationOutcome = host.transport.registerMcpUpstream
      ? await host.transport.registerMcpUpstream(input)
      : { ok: false, error: "MCP upstream registration unavailable" };
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    const nextUpstreams = result.ok
      ? [
          ...current.mcpUpstreams.filter((u) => u.name !== result.upstream.name),
          result.upstream,
        ].sort((a, b) => a.name.localeCompare(b.name))
      : current.mcpUpstreams;
    host.emit({
      ...current,
      busyAction: null,
      mcpUpstreams: nextUpstreams,
      feedback: result.ok
        ? { variant: "ok", message: `Registered MCP upstream ${result.upstream.name}` }
        : { variant: "destructive", message: result.error },
    });
    if (result.ok) void host.refresh();
    return result;
  }

  async function removeMcpUpstream(name: string): Promise<ActionResult> {
    const token = host.getGeneration();
    const actionKey = `remove-mcp-upstream:${name}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.removeMcpUpstream
      ? await host.transport.removeMcpUpstream(name)
      : host.transport.deleteAction
        ? await host.transport.deleteAction(`/api/mcp/upstreams/${encodeURIComponent(name)}`)
        : { ok: false, error: "MCP upstream removal unavailable" };
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    host.emit({
      ...current,
      busyAction: null,
      mcpUpstreams: result.ok
        ? current.mcpUpstreams.filter((u) => u.name !== name)
        : current.mcpUpstreams,
      feedback: result.ok
        ? { variant: "ok", message: `Removed MCP upstream ${name}` }
        : { variant: "destructive", message: result.error ?? "Failed to remove MCP upstream" },
    });
    if (result.ok) void host.refresh();
    return result;
  }

  return { loadMcpUpstreams, registerMcpUpstream, removeMcpUpstream };
}

function createResumeAndRexMethods(host: V043SliceHost) {
  async function loadSessionResume(sessionId: string): Promise<SessionResumeStatusResponse | null> {
    if (!sessionId || !host.transport.fetchSessionResume) return null;
    const token = host.getGeneration();
    const current = host.getState();
    host.emit({
      ...current,
      resumeLoadingBySession: { ...current.resumeLoadingBySession, [sessionId]: true },
    });
    const status = await host.transport.fetchSessionResume(sessionId);
    if (host.getGeneration() !== token) return status;
    const after = host.getState();
    host.emit({
      ...after,
      resumeLoadingBySession: { ...after.resumeLoadingBySession, [sessionId]: false },
      resumeStatusBySession: { ...after.resumeStatusBySession, [sessionId]: status },
    });
    return status;
  }

  async function executeSessionResume(sessionId: string): Promise<SessionResumeExecuteOutcome> {
    const token = host.getGeneration();
    const actionKey = `resume-exec:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: SessionResumeExecuteOutcome = host.transport.executeSessionResume
      ? await host.transport.executeSessionResume(sessionId)
      : { ok: false, error: "Program resume endpoint unavailable" };
    if (host.getGeneration() !== token) return result;
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? { variant: "ok", message: `Resumed ${result.safeDisplayCommand || sessionId}` }
        : { variant: "destructive", message: result.error },
    });
    if (result.ok) {
      void loadSessionResume(sessionId);
      void host.refresh();
    }
    return result;
  }

  async function clearSessionResume(sessionId: string): Promise<ActionResult> {
    const token = host.getGeneration();
    const actionKey = `resume-clear:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.clearSessionResume
      ? await host.transport.clearSessionResume(sessionId)
      : { ok: false, error: "Program resume clear endpoint unavailable" };
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    host.emit({
      ...current,
      busyAction: null,
      resumeStatusBySession: result.ok
        ? { ...current.resumeStatusBySession, [sessionId]: null }
        : current.resumeStatusBySession,
      feedback: result.ok
        ? { variant: "ok", message: `Cleared OSC 7577 resume record for ${sessionId}` }
        : { variant: "destructive", message: result.error ?? "Failed to clear resume record" },
    });
    return result;
  }

  async function loadRexSessions(): Promise<void> {
    if (!host.transport.fetchRexSessions && !host.transport.fetchRexStatus) return;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), rexLoading: true, rexError: null });
    const [status, sessionsRes] = await Promise.all([
      host.transport.fetchRexStatus ? host.transport.fetchRexStatus() : Promise.resolve(null),
      host.transport.fetchRexSessions ? host.transport.fetchRexSessions() : Promise.resolve(null),
    ]);
    if (host.getGeneration() !== token) return;
    const resolvedStatus =
      status ??
      (sessionsRes
        ? {
            ok: true as const,
            available: sessionsRes.available,
            running: sessionsRes.running,
            binaryPath: sessionsRes.binaryPath,
            sessionCount: sessionsRes.sessions.length,
            ...(sessionsRes.error ? { error: sessionsRes.error } : {}),
          }
        : null);
    host.emit({
      ...host.getState(),
      rexLoading: false,
      rexLoaded: true,
      rexStatus: resolvedStatus,
      rexSessions: sessionsRes?.sessions ?? [],
      rexError: sessionsRes?.error ?? status?.error ?? null,
    });
  }

  async function captureRexBlock(
    blockId: string,
    lines = 80,
  ): Promise<RexCaptureBlockResponse | null> {
    if (!blockId || !host.transport.captureRexBlock) return null;
    return host.transport.captureRexBlock(blockId, lines);
  }

  async function sendToRexBlock(
    blockId: string,
    text: string,
    submit = true,
  ): Promise<ActionResult> {
    if (!blockId || !text.trim()) {
      return { ok: false, error: "Block ID and input text are required" };
    }
    const token = host.getGeneration();
    const actionKey = `rex-send:${blockId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.sendToRexBlock
      ? await host.transport.sendToRexBlock(blockId, text, submit)
      : { ok: false, error: "Rex block send unavailable" };
    if (host.getGeneration() !== token) return result;
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? { variant: "ok", message: `Sent command to Rex block ${blockId}` }
        : { variant: "destructive", message: result.error ?? "Failed to send to Rex block" },
    });
    return result;
  }

  async function loadRemoteStatus(): Promise<RemoteReadinessStatus | null> {
    if (!host.transport.fetchRemoteStatus) return host.getState().remoteStatus;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), remoteStatusLoading: true, remoteStatusError: null });
    const status = await host.transport.fetchRemoteStatus();
    if (host.getGeneration() !== token) return status;
    host.emit({
      ...host.getState(),
      remoteStatusLoading: false,
      remoteStatusLoaded: true,
      remoteStatus: status,
      remoteStatusError: status ? null : "Remote & Screen readiness unavailable",
    });
    return status;
  }

  return {
    loadSessionResume,
    executeSessionResume,
    clearSessionResume,
    loadRexSessions,
    captureRexBlock,
    sendToRexBlock,
    loadRemoteStatus,
  };
}

export function createV043StoreSlice(host: V043SliceHost): V043StoreMethods {
  return {
    ...createSessionOpsMethods(host),
    ...createMcpUpstreamMethods(host),
    ...createResumeAndRexMethods(host),
  };
}
