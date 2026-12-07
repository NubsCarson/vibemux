// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  type ActionResult,
  type ApprovalRespondRequest,
  type CheckpointRestoreRequest,
  type ControlPlaneTransport,
  type DiffFileAction,
  type DiffFileActionOutcome,
  type PendingApprovalRecord,
  type ProjectDiffFilesResponse,
  type SessionPeekResponse,
  type SessionStatusSnapshot,
  type VoiceEngineConfigPatch,
  type VoiceEngineConfigResponse,
  type VoiceHistoryEntry,
  type VoiceHistoryRecordOutcome,
  sortAgentStatuses,
} from "./types.ts";
import type { ControlPlaneState, ControlPlaneStore } from "./controlPlaneStore.ts";

export interface V2SliceHost {
  readonly transport: ControlPlaneTransport;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly refresh: () => Promise<void>;
  readonly loadDiffAndCheckpoints: ControlPlaneStore["loadDiffAndCheckpoints"];
}

export type V2StoreMethods = Pick<
  ControlPlaneStore,
  | "refreshAgentStatuses"
  | "refreshPendingApprovals"
  | "peekSession"
  | "putSessionPrompt"
  | "respondPendingApproval"
  | "loadProjectDiffFiles"
  | "runProjectDiffFileAction"
  | "restoreSessionCheckpoint"
  | "loadVoiceEngineConfig"
  | "updateVoiceEngineConfig"
  | "loadVoiceHistory"
  | "recordVoiceHistoryEntry"
>;

function createV2VoiceMethods(host: V2SliceHost) {
  async function loadVoiceEngineConfig(): Promise<VoiceEngineConfigResponse | null> {
    if (!host.transport.fetchVoiceConfig) return host.getState().voiceEngineConfig;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), voiceConfigLoading: true });
    const config = await host.transport.fetchVoiceConfig();
    if (host.getGeneration() !== token) return config;
    host.emit({
      ...host.getState(),
      voiceConfigLoading: false,
      ...(config ? { voiceEngineConfig: config } : {}),
    });
    return config;
  }

  async function updateVoiceEngineConfig(
    patch: VoiceEngineConfigPatch,
  ): Promise<VoiceEngineConfigResponse | null> {
    if (!host.transport.updateVoiceConfig) return null;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), voiceConfigLoading: true });
    const updated = await host.transport.updateVoiceConfig(patch);
    if (host.getGeneration() !== token) return updated;
    host.emit({
      ...host.getState(),
      voiceConfigLoading: false,
      ...(updated ? { voiceEngineConfig: updated } : {}),
      feedback: updated
        ? { variant: "ok", message: "Updated voice settings" }
        : { variant: "destructive", message: "Failed to update voice settings" },
    });
    return updated;
  }

  async function loadVoiceHistory(
    query?: string,
    limit = 50,
  ): Promise<readonly VoiceHistoryEntry[]> {
    if (!host.transport.fetchVoiceHistory) return host.getState().voiceHistory;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), voiceHistoryLoading: true });
    const history = await host.transport.fetchVoiceHistory(query, limit);
    if (host.getGeneration() !== token) return history;
    host.emit({
      ...host.getState(),
      voiceHistoryLoading: false,
      voiceHistory: history,
    });
    return history;
  }

  async function recordVoiceHistoryEntry(input: {
    readonly rawText: string;
    readonly engine?: string;
    readonly appOrProject?: string;
    readonly durationMs?: number;
  }): Promise<VoiceHistoryRecordOutcome> {
    if (!host.transport.recordVoiceHistory) {
      return { ok: false, error: "Voice history endpoint unavailable" };
    }
    const token = host.getGeneration();
    const result = await host.transport.recordVoiceHistory(input);
    if (host.getGeneration() !== token) return result;
    if (result.ok) {
      const current = host.getState();
      host.emit({
        ...current,
        voiceHistory: [
          result.entry,
          ...current.voiceHistory.filter((item) => item.id !== result.entry.id),
        ],
      });
    }
    return result;
  }

  return {
    loadVoiceEngineConfig,
    updateVoiceEngineConfig,
    loadVoiceHistory,
    recordVoiceHistoryEntry,
  };
}

function createV2DiffMethods(host: V2SliceHost) {
  async function loadProjectDiffFiles(
    projectId: string,
  ): Promise<ProjectDiffFilesResponse | null> {
    if (!projectId || !host.transport.fetchProjectDiffFiles) return null;
    const token = host.getGeneration();
    host.emit({ ...host.getState(), projectDiffFilesLoading: true });
    const result = await host.transport.fetchProjectDiffFiles(projectId);
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    host.emit({
      ...current,
      projectDiffFilesLoading: false,
      projectDiffFilesByProject: result
        ? { ...current.projectDiffFilesByProject, [projectId]: result }
        : current.projectDiffFilesByProject,
    });
    return result;
  }

  async function runProjectDiffFileAction(
    projectId: string,
    path: string,
    action: DiffFileAction,
  ): Promise<DiffFileActionOutcome> {
    if (!projectId || !path || !host.transport.runProjectDiffFileAction) {
      return { ok: false, error: "Diff file action unavailable" };
    }
    const token = host.getGeneration();
    const actionKey = `diff-file:${projectId}:${action}:${path}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result = await host.transport.runProjectDiffFileAction(projectId, path, action);
    if (host.getGeneration() !== token) return result;
    const current = host.getState();
    const existing = current.projectDiffFilesByProject[projectId];
    host.emit({
      ...current,
      busyAction: null,
      projectDiffFilesByProject: result.ok
        ? {
            ...current.projectDiffFilesByProject,
            [projectId]: {
              ok: true,
              projectId,
              isRepo: existing?.isRepo ?? true,
              branch: existing?.branch ?? "",
              files: result.files,
            },
          }
        : current.projectDiffFilesByProject,
      feedback: result.ok
        ? {
            variant: "ok",
            message: `${action === "stage" ? "Staged" : action === "unstage" ? "Unstaged" : "Reverted"} ${path}`,
          }
        : { variant: "destructive", message: result.error },
    });
    return result;
  }

  async function restoreSessionCheckpoint(
    sessionId: string,
    checkpointId: string,
    request: CheckpointRestoreRequest = {},
  ): Promise<ActionResult> {
    const actionKey = `restore:${sessionId}:${checkpointId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, rollbackError: null, feedback: null });
    const result: ActionResult = host.transport.restoreSessionCheckpoint
      ? await host.transport.restoreSessionCheckpoint(sessionId, checkpointId, request)
      : await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/checkpoints/${encodeURIComponent(checkpointId)}/restore`,
          {
            ...(request.force !== undefined ? { force: request.force } : {}),
            ...(request.rollbackConversation !== undefined
              ? { rollbackConversation: request.rollbackConversation }
              : {}),
          },
        );
    const restoreErr = result.ok ? null : (result.error ?? "Failed to restore checkpoint");
    host.emit({
      ...host.getState(),
      busyAction: null,
      rollbackError: restoreErr,
      feedback: result.ok
        ? { variant: "ok", message: `Restored checkpoint ${checkpointId}` }
        : { variant: "destructive", message: restoreErr ?? "Failed to restore checkpoint" },
    });
    if (result.ok) {
      await host.loadDiffAndCheckpoints(sessionId);
      void host.refresh();
    }
    return result;
  }

  return { loadProjectDiffFiles, runProjectDiffFileAction, restoreSessionCheckpoint };
}

export function createV2StoreSlice(host: V2SliceHost): V2StoreMethods {
  async function refreshAgentStatuses(): Promise<readonly SessionStatusSnapshot[]> {
    if (!host.transport.fetchAgentStatuses) return host.getState().agentStatuses;
    const token = host.getGeneration();
    const agents = await host.transport.fetchAgentStatuses();
    if (host.getGeneration() !== token) return agents;
    const sorted = sortAgentStatuses(agents);
    host.emit({ ...host.getState(), agentStatuses: sorted });
    return sorted;
  }

  async function refreshPendingApprovals(
    sessionId?: string,
  ): Promise<readonly PendingApprovalRecord[]> {
    if (!host.transport.fetchPendingApprovals) return host.getState().pendingApprovals;
    const token = host.getGeneration();
    const approvals = await host.transport.fetchPendingApprovals(sessionId);
    if (host.getGeneration() !== token) return approvals;
    if (!sessionId) {
      host.emit({ ...host.getState(), pendingApprovals: approvals });
    }
    return approvals;
  }

  async function peekSession(
    sessionId: string,
    maxChars = 4000,
  ): Promise<SessionPeekResponse | null> {
    if (!sessionId || !host.transport.peekSession) return null;
    return host.transport.peekSession(sessionId, maxChars);
  }

  async function putSessionPrompt(
    sessionId: string,
    text: string,
    submit = true,
  ): Promise<ActionResult> {
    if (!sessionId || !text.trim()) {
      return { ok: false, error: "Session ID and prompt text are required" };
    }
    const actionKey = `put:${sessionId}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.putSession
      ? await host.transport.putSession(sessionId, { text, submit })
      : await host.transport.postAction(`/api/sessions/${encodeURIComponent(sessionId)}/put`, {
          text,
          submit,
        });
    host.emit({
      ...host.getState(),
      busyAction: null,
      feedback: result.ok
        ? { variant: "ok", message: `Sent prompt to ${sessionId}` }
        : { variant: "destructive", message: result.error ?? "Failed to send prompt" },
    });
    if (result.ok) void refreshAgentStatuses();
    return result;
  }

  async function respondPendingApproval(
    sessionId: string,
    request: ApprovalRespondRequest,
  ): Promise<ActionResult> {
    const actionKey = `approval:${sessionId}:${request.approvalId ?? request.decision}`;
    host.emit({ ...host.getState(), busyAction: actionKey, feedback: null });
    const result: ActionResult = host.transport.respondSessionApproval
      ? await host.transport.respondSessionApproval(sessionId, request)
      : await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/approvals/respond`,
          {
            ...(request.approvalId ? { approvalId: request.approvalId } : {}),
            decision: request.decision,
            ...(request.feedback ? { feedback: request.feedback } : {}),
            ...(request.answers ? { answers: request.answers } : {}),
          },
        );
    const current = host.getState();
    const nextApprovals =
      result.ok && request.approvalId
        ? current.pendingApprovals.filter((a) => a.id !== request.approvalId)
        : current.pendingApprovals;
    host.emit({
      ...current,
      busyAction: null,
      pendingApprovals: nextApprovals,
      feedback: result.ok
        ? { variant: "ok", message: `Sent ${request.decision} to ${sessionId}` }
        : { variant: "destructive", message: result.error ?? "Failed to respond to approval" },
    });
    if (result.ok) {
      void refreshPendingApprovals();
      void refreshAgentStatuses();
    }
    return result;
  }

  return {
    refreshAgentStatuses,
    refreshPendingApprovals,
    peekSession,
    putSessionPrompt,
    respondPendingApproval,
    ...createV2DiffMethods(host),
    ...createV2VoiceMethods(host),
  };
}
