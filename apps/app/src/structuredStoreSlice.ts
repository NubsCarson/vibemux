// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import {
  DEFAULT_OFFLINE_REASON,
  type ApprovalRequestItem,
  type ControlPlaneTransport,
  type GitShipActionResult,
  type GitShipProgressEvent,
  type GitShipStatus,
  type ProjectScript,
  type RunProjectScriptOutcome,
  type SessionApprovalResolveOutcome,
  type SessionGitGenerateMessageOutcome,
  type SessionGitShipOutcome,
  type SessionImplementPlanOutcome,
  type SessionInterruptOutcome,
  type SessionRecord,
  type SessionSettingsUpdateOutcome,
  type SessionStructuredStreamEvent,
  type SessionSwitchProviderOutcome,
  type SessionTurnsResponse,
  type StructuredItem,
  type StructuredTurn,
  type UserInputRequestItem,
  parseGitGenerateMessageOutcome,
  parseGitShipOutcome,
  parseRunProjectScriptOutcome,
  parseSessionApprovalResolveOutcome,
  parseSessionImplementPlanOutcome,
  parseSessionInterruptOutcome,
  parseSessionSwitchProviderOutcome,
} from "./types.ts";
import type { ControlPlaneState, ControlPlaneStore } from "./controlPlaneStore.ts";

const MAX_GIT_PROGRESS_EVENTS = 24;

export interface StructuredSliceHost {
  readonly transport: ControlPlaneTransport;
  readonly getState: () => ControlPlaneState;
  readonly emit: (next: ControlPlaneState) => void;
  readonly getGeneration: () => number;
  readonly refresh: () => Promise<void>;
  readonly selectSession: (sessionId: string) => void;
  readonly loadSessionDiff: ControlPlaneStore["loadSessionDiff"];
  readonly openPreview: ControlPlaneStore["openPreview"];
  readonly onAuthRejected: (status: number | undefined, code?: string) => Promise<void>;
}

export type StructuredStoreMethods = Pick<
  ControlPlaneStore,
  | "loadSessionTurns"
  | "interruptSession"
  | "resolveSessionApproval"
  | "updateSessionSettings"
  | "switchSessionProvider"
  | "implementSessionPlan"
  | "loadGitShipStatus"
  | "generateGitShipMessage"
  | "runGitShip"
  | "loadProjectScripts"
  | "runProjectScript"
>;

function upsertTurnInList(
  turns: readonly StructuredTurn[],
  nextTurn: StructuredTurn,
): readonly StructuredTurn[] {
  const idx = turns.findIndex((t) => t.id === nextTurn.id);
  const updated =
    idx >= 0
      ? turns.map((t, i) => (i === idx ? { ...t, ...nextTurn } : t))
      : [...turns, nextTurn];
  return [...updated].sort((a, b) => a.ordinal - b.ordinal || a.startedAt - b.startedAt);
}

function upsertItemInList(
  items: readonly StructuredItem[],
  nextItem: StructuredItem,
): readonly StructuredItem[] {
  const idx = items.findIndex((it) => it.id === nextItem.id);
  const updated =
    idx >= 0 ? items.map((it, i) => (i === idx ? nextItem : it)) : [...items, nextItem];
  return [...updated].sort((a, b) => a.ordinal - b.ordinal || a.createdAt - b.createdAt);
}

function applyDeltaToItem(
  item: StructuredItem,
  field: "text" | "output" | "markdown",
  delta: string,
  ts: number,
): StructuredItem {
  if (field === "text" && (item.type === "assistant_message" || item.type === "reasoning")) {
    return { ...item, text: `${item.text}${delta}`, streaming: true, updatedAt: ts };
  }
  if (field === "text" && item.type === "user_message") {
    return { ...item, text: `${item.text}${delta}`, updatedAt: ts };
  }
  if (field === "output" && item.type === "command_execution") {
    return { ...item, output: `${item.output ?? ""}${delta}`, updatedAt: ts };
  }
  if (field === "markdown" && item.type === "proposed_plan") {
    return { ...item, markdown: `${item.markdown}${delta}`, streaming: true, updatedAt: ts };
  }
  return item;
}

function applyApprovalRequestedToItems(
  items: readonly StructuredItem[],
  event: Extract<SessionStructuredStreamEvent, { readonly type: "approval.requested" }>,
): readonly StructuredItem[] {
  const existing = items.find(
    (item) =>
      item.id === event.itemId ||
      ((item.type === "approval_request" || item.type === "user_input_request") &&
        item.requestId === event.requestId),
  );
  if (existing) {
    return items.map((item) => {
      if (item.id !== existing.id) return item;
      if (item.type === "approval_request") {
        return {
          ...item,
          status: "waiting",
          prompt: event.prompt || item.prompt,
          ...(event.reason ? { reason: event.reason } : {}),
          ...(event.options && event.options.length > 0 ? { options: event.options } : {}),
          updatedAt: event.ts,
        };
      }
      if (item.type === "user_input_request") {
        return {
          ...item,
          status: "waiting",
          ...(event.questions && event.questions.length > 0 ? { questions: event.questions } : {}),
          updatedAt: event.ts,
        };
      }
      return item;
    });
  }
  const nextOrdinal = items.reduce((max, item) => Math.max(max, item.ordinal), 0) + 1;
  if (event.kind === "user_input") {
    const synthesized: UserInputRequestItem = {
      id: event.itemId,
      sessionId: event.sessionId,
      turnId: event.turnId,
      ordinal: nextOrdinal,
      status: "waiting",
      createdAt: event.ts,
      updatedAt: event.ts,
      type: "user_input_request",
      requestId: event.requestId,
      questions: event.questions ?? [],
    };
    return upsertItemInList(items, synthesized);
  }
  const synthesized: ApprovalRequestItem = {
    id: event.itemId,
    sessionId: event.sessionId,
    turnId: event.turnId,
    ordinal: nextOrdinal,
    status: "waiting",
    createdAt: event.ts,
    updatedAt: event.ts,
    type: "approval_request",
    requestId: event.requestId,
    kind: event.kind,
    prompt: event.prompt,
    ...(event.reason ? { reason: event.reason } : {}),
    options: event.options ?? [],
  };
  return upsertItemInList(items, synthesized);
}

function applyApprovalResolvedToItems(
  items: readonly StructuredItem[],
  event: Extract<SessionStructuredStreamEvent, { readonly type: "approval.resolved" }>,
): readonly StructuredItem[] {
  return items.map((item) => {
    const matches =
      item.id === event.itemId ||
      ((item.type === "approval_request" || item.type === "user_input_request") &&
        item.requestId === event.requestId);
    if (!matches) return item;
    if (item.type === "approval_request") {
      const nextStatus: ApprovalRequestItem["status"] =
        event.decision === "decline"
          ? "declined"
          : event.decision === "cancel"
            ? "cancelled"
            : "completed";
      return {
        ...item,
        status: nextStatus,
        ...(event.decision ? { decision: event.decision } : {}),
        updatedAt: event.ts,
      };
    }
    if (item.type === "user_input_request") {
      const nextStatus: UserInputRequestItem["status"] =
        event.decision === "cancel" ? "cancelled" : "completed";
      return {
        ...item,
        status: nextStatus,
        ...(event.answers ? { answers: event.answers } : {}),
        updatedAt: event.ts,
      };
    }
    return item;
  });
}

export function applyStructuredStreamEventToState(
  state: ControlPlaneState,
  targetSessionId: string,
  event: SessionStructuredStreamEvent,
): ControlPlaneState {
  const sid = event.sessionId || targetSessionId;
  if (!sid) return state;
  switch (event.type) {
    case "turn.upsert": {
      const currentTurns = state.turnsBySession[sid] ?? [];
      return {
        ...state,
        turnsBySession: {
          ...state.turnsBySession,
          [sid]: upsertTurnInList(currentTurns, event.turn),
        },
      };
    }
    case "item.upsert": {
      const currentItems = state.itemsBySession[sid] ?? [];
      return {
        ...state,
        itemsBySession: {
          ...state.itemsBySession,
          [sid]: upsertItemInList(currentItems, event.item),
        },
      };
    }
    case "item.delta": {
      const currentItems = state.itemsBySession[sid] ?? [];
      const found = currentItems.some((item) => item.id === event.itemId);
      if (!found) return state;
      return {
        ...state,
        itemsBySession: {
          ...state.itemsBySession,
          [sid]: currentItems.map((item) =>
            item.id === event.itemId
              ? applyDeltaToItem(item, event.field, event.delta, event.ts)
              : item,
          ),
        },
      };
    }
    case "approval.requested": {
      const currentItems = state.itemsBySession[sid] ?? [];
      return {
        ...state,
        itemsBySession: {
          ...state.itemsBySession,
          [sid]: applyApprovalRequestedToItems(currentItems, event),
        },
      };
    }
    case "approval.resolved": {
      const currentItems = state.itemsBySession[sid] ?? [];
      return {
        ...state,
        itemsBySession: {
          ...state.itemsBySession,
          [sid]: applyApprovalResolvedToItems(currentItems, event),
        },
      };
    }
    case "usage.updated": {
      const currentTurns = state.turnsBySession[sid] ?? [];
      if (!currentTurns.some((t) => t.id === event.turnId)) return state;
      return {
        ...state,
        turnsBySession: {
          ...state.turnsBySession,
          [sid]: currentTurns.map((t) =>
            t.id === event.turnId ? { ...t, tokenUsage: event.tokenUsage } : t,
          ),
        },
      };
    }
    case "git.action.progress": {
      const currentEvents = state.gitShipProgressBySession[sid] ?? [];
      const progress: GitShipProgressEvent = {
        phase: event.phase,
        status: event.status,
        message: event.message,
        ts: event.ts,
      };
      const nextEvents = [...currentEvents, progress].slice(-MAX_GIT_PROGRESS_EVENTS);
      return {
        ...state,
        gitShipProgressBySession: {
          ...state.gitShipProgressBySession,
          [sid]: nextEvents,
        },
      };
    }
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

function patchSessionInState(
  state: ControlPlaneState,
  updatedSession: SessionRecord,
): ControlPlaneState {
  if (!state.snapshot.connected) return state;
  const exists = state.snapshot.sessions.some((s) => s.id === updatedSession.id);
  const nextSessions = exists
    ? state.snapshot.sessions.map((s) => (s.id === updatedSession.id ? updatedSession : s))
    : [...state.snapshot.sessions, updatedSession];
  return {
    ...state,
    snapshot: { ...state.snapshot, sessions: nextSessions },
  };
}

function formatOutcomeError(error: string, code?: string): string {
  return code ? `${code}: ${error}` : error;
}

async function failStructuredOutcome(
  host: StructuredSliceHost,
  outcome: { readonly error: string; readonly code?: string; readonly status?: number; readonly offline?: boolean },
): Promise<void> {
  await host.onAuthRejected(outcome.status, outcome.code);
  host.emit({
    ...host.getState(),
    busyAction: null,
    feedback: {
      variant: outcome.offline ? "warn" : "destructive",
      message: formatOutcomeError(outcome.error, outcome.code),
    },
  });
}

type StructuredTurnMethods = Pick<
  ControlPlaneStore,
  | "loadSessionTurns"
  | "interruptSession"
  | "resolveSessionApproval"
  | "updateSessionSettings"
  | "switchSessionProvider"
  | "implementSessionPlan"
>;

type GitAndScriptMethods = Pick<
  ControlPlaneStore,
  | "loadGitShipStatus"
  | "generateGitShipMessage"
  | "runGitShip"
  | "loadProjectScripts"
  | "runProjectScript"
>;

function createStructuredTurnsSlice(host: StructuredSliceHost): StructuredTurnMethods {
  const turnsSeqBySession = new Map<string, number>();

  async function loadSessionTurns(
    sessionId: string,
    limit = 50,
  ): Promise<SessionTurnsResponse | null> {
    const trimmed = sessionId.trim();
    if (!trimmed || !host.transport.fetchSessionTurns) return null;
    const token = host.getGeneration();
    const seq = (turnsSeqBySession.get(trimmed) ?? 0) + 1;
    turnsSeqBySession.set(trimmed, seq);
    const start = host.getState();
    host.emit({
      ...start,
      turnsLoadingBySession: { ...start.turnsLoadingBySession, [trimmed]: true },
    });
    const res = await host.transport.fetchSessionTurns(trimmed, limit);
    if (host.getGeneration() !== token || turnsSeqBySession.get(trimmed) !== seq) return res;
    const current = host.getState();
    host.emit({
      ...current,
      turnsLoadingBySession: { ...current.turnsLoadingBySession, [trimmed]: false },
      ...(res
        ? {
            turnsBySession: {
              ...current.turnsBySession,
              [trimmed]: [...res.turns].sort(
                (a, b) => a.ordinal - b.ordinal || a.startedAt - b.startedAt,
              ),
            },
            itemsBySession: {
              ...current.itemsBySession,
              [trimmed]: [...res.items].sort(
                (a, b) => a.ordinal - b.ordinal || a.createdAt - b.createdAt,
              ),
            },
          }
        : {}),
    });
    return res;
  }

  return {
    loadSessionTurns,
    interruptSession: async (sessionId) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `interrupt:${sessionId}`, feedback: null });
      let outcome: SessionInterruptOutcome;
      if (host.transport.interruptSession) {
        outcome = await host.transport.interruptSession(sessionId);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/interrupt`,
          {},
        );
        outcome = parseSessionInterruptOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await failStructuredOutcome(host, outcome);
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        feedback: {
          variant: "info",
          message: outcome.interrupted
            ? `Interrupted active turn on ${sessionId}`
            : `No active turn running on ${sessionId}`,
        },
      });
      await Promise.all([host.refresh(), loadSessionTurns(sessionId)]);
      return outcome;
    },
    resolveSessionApproval: async (sessionId, requestId, request) => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `approval:${sessionId}:${requestId}`,
        feedback: null,
      });
      let outcome: SessionApprovalResolveOutcome;
      if (host.transport.resolveSessionApproval) {
        outcome = await host.transport.resolveSessionApproval(sessionId, requestId, request);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(requestId)}`,
          {
            ...(request.decision !== undefined ? { decision: request.decision } : {}),
            ...(request.feedback !== undefined ? { feedback: request.feedback } : {}),
            ...(request.answers !== undefined ? { answers: request.answers } : {}),
          },
        );
        outcome = parseSessionApprovalResolveOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await failStructuredOutcome(host, outcome);
        return outcome;
      }
      const nextWithResolved = applyStructuredStreamEventToState(host.getState(), sessionId, {
        type: "approval.resolved",
        sessionId,
        turnId: "",
        itemId: requestId,
        requestId,
        ...(request.decision ? { decision: request.decision } : {}),
        ...(request.answers ? { answers: request.answers } : {}),
        ts: Date.now(),
      });
      host.emit({
        ...nextWithResolved,
        busyAction: null,
        feedback: { variant: "ok", message: "Submitted response to agent" },
      });
      void loadSessionTurns(sessionId);
      return outcome;
    },
    updateSessionSettings: async (sessionId, patch) => {
      const token = host.getGeneration();
      host.emit({ ...host.getState(), busyAction: `settings:${sessionId}`, feedback: null });
      const outcome: SessionSettingsUpdateOutcome = host.transport.updateSessionSettings
        ? await host.transport.updateSessionSettings(sessionId, patch)
        : { ok: false, offline: true, error: DEFAULT_OFFLINE_REASON };
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await failStructuredOutcome(host, outcome);
        return outcome;
      }
      const patched = patchSessionInState(host.getState(), outcome.session);
      host.emit({ ...patched, busyAction: null });
      if (outcome.session.runnerMode === "structured") {
        void loadSessionTurns(sessionId);
      }
      return outcome;
    },
    switchSessionProvider: async (sessionId, request) => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `switch-provider:${sessionId}`,
        feedback: null,
      });
      let outcome: SessionSwitchProviderOutcome;
      if (host.transport.switchSessionProvider) {
        outcome = await host.transport.switchSessionProvider(sessionId, request);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/switch-provider`,
          {
            harness: request.harness,
            ...(request.modelId ? { modelId: request.modelId } : {}),
            ...(request.reasoningEffort ? { reasoningEffort: request.reasoningEffort } : {}),
            ...(request.accountId ? { accountId: request.accountId } : {}),
          },
        );
        outcome = parseSessionSwitchProviderOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await failStructuredOutcome(host, outcome);
        return outcome;
      }
      let nextState = patchSessionInState(host.getState(), outcome.session);
      if (outcome.handoffItem) {
        nextState = applyStructuredStreamEventToState(nextState, sessionId, {
          type: "item.upsert",
          sessionId,
          item: outcome.handoffItem,
          ts: Date.now(),
        });
      }
      host.emit({
        ...nextState,
        busyAction: null,
        feedback: {
          variant: "ok",
          message: `Switched ${sessionId} to ${outcome.session.harness} with context handoff`,
        },
      });
      await Promise.all([host.refresh(), loadSessionTurns(sessionId)]);
      return outcome;
    },
    implementSessionPlan: async (sessionId, planId, target = "same_session") => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `implement-plan:${sessionId}:${planId}:${target}`,
        feedback: null,
      });
      let outcome: SessionImplementPlanOutcome;
      if (host.transport.implementSessionPlan) {
        outcome = await host.transport.implementSessionPlan(sessionId, planId, target);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/plan/${encodeURIComponent(planId)}/implement`,
          { target },
        );
        outcome = parseSessionImplementPlanOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await failStructuredOutcome(host, outcome);
        return outcome;
      }
      let nextState = patchSessionInState(host.getState(), outcome.session);
      if (outcome.planItem) {
        nextState = applyStructuredStreamEventToState(nextState, sessionId, {
          type: "item.upsert",
          sessionId,
          item: outcome.planItem,
          ts: Date.now(),
        });
      }
      host.emit({
        ...nextState,
        busyAction: null,
        feedback: {
          variant: "ok",
          message:
            outcome.target === "new_session"
              ? `Implementing plan in new thread ${outcome.session.id}`
              : `Implementing plan in ${outcome.session.id}`,
        },
      });
      if (outcome.target === "new_session") {
        host.selectSession(outcome.session.id);
      }
      await Promise.all([host.refresh(), loadSessionTurns(outcome.session.id)]);
      return outcome;
    },
  };
}

function createGitAndScriptsSlice(host: StructuredSliceHost): GitAndScriptMethods {
  const gitStatusSeqBySession = new Map<string, number>();
  const scriptsSeqByProject = new Map<string, number>();

  async function loadGitShipStatus(sessionId: string): Promise<GitShipStatus | null> {
    const trimmed = sessionId.trim();
    if (!trimmed || !host.transport.fetchGitShipStatus) return null;
    const token = host.getGeneration();
    const seq = (gitStatusSeqBySession.get(trimmed) ?? 0) + 1;
    gitStatusSeqBySession.set(trimmed, seq);
    const start = host.getState();
    host.emit({
      ...start,
      gitShipLoadingBySession: { ...start.gitShipLoadingBySession, [trimmed]: true },
    });
    const status = await host.transport.fetchGitShipStatus(trimmed);
    if (host.getGeneration() !== token || gitStatusSeqBySession.get(trimmed) !== seq) return status;
    const current = host.getState();
    host.emit({
      ...current,
      gitShipLoadingBySession: { ...current.gitShipLoadingBySession, [trimmed]: false },
      ...(status
        ? { gitShipStatusBySession: { ...current.gitShipStatusBySession, [trimmed]: status } }
        : {}),
    });
    return status;
  }

  async function loadProjectScripts(projectId: string): Promise<readonly ProjectScript[]> {
    const trimmed = projectId.trim();
    if (!trimmed || !host.transport.fetchProjectScripts) {
      return host.getState().projectScriptsByProject[trimmed] ?? [];
    }
    const token = host.getGeneration();
    const seq = (scriptsSeqByProject.get(trimmed) ?? 0) + 1;
    scriptsSeqByProject.set(trimmed, seq);
    const start = host.getState();
    host.emit({
      ...start,
      projectScriptsLoadingByProject: { ...start.projectScriptsLoadingByProject, [trimmed]: true },
    });
    const scripts = await host.transport.fetchProjectScripts(trimmed);
    if (host.getGeneration() !== token || scriptsSeqByProject.get(trimmed) !== seq) return scripts;
    const current = host.getState();
    host.emit({
      ...current,
      projectScriptsLoadingByProject: {
        ...current.projectScriptsLoadingByProject,
        [trimmed]: false,
      },
      projectScriptsByProject: { ...current.projectScriptsByProject, [trimmed]: scripts },
    });
    return scripts;
  }

  return {
    loadGitShipStatus,
    generateGitShipMessage: async (sessionId, kind = "commit") => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `git-generate:${sessionId}:${kind}`,
        gitShipErrorBySession: { ...host.getState().gitShipErrorBySession, [sessionId]: null },
      });
      let outcome: SessionGitGenerateMessageOutcome;
      if (host.transport.generateGitShipMessage) {
        outcome = await host.transport.generateGitShipMessage(sessionId, kind);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/git/generate-message`,
          { kind },
        );
        outcome = parseGitGenerateMessageOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await host.onAuthRejected(outcome.status, outcome.code);
        const msg = formatOutcomeError(outcome.error, outcome.code);
        host.emit({
          ...host.getState(),
          busyAction: null,
          gitShipErrorBySession: { ...host.getState().gitShipErrorBySession, [sessionId]: msg },
        });
        return outcome;
      }
      host.emit({ ...host.getState(), busyAction: null });
      return outcome;
    },
    runGitShip: async (sessionId, request) => {
      const token = host.getGeneration();
      const start = host.getState();
      host.emit({
        ...start,
        busyAction: `git-ship:${sessionId}:${request.action}`,
        gitShipProgressBySession: { ...start.gitShipProgressBySession, [sessionId]: [] },
        gitShipErrorBySession: { ...start.gitShipErrorBySession, [sessionId]: null },
        feedback: null,
      });
      let outcome: SessionGitShipOutcome;
      if (host.transport.runGitShip) {
        outcome = await host.transport.runGitShip(sessionId, request);
      } else {
        const res = await host.transport.postAction(
          `/api/sessions/${encodeURIComponent(sessionId)}/git/ship`,
          { ...request },
        );
        outcome = parseGitShipOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await host.onAuthRejected(outcome.status, outcome.code);
        const msg = formatOutcomeError(outcome.error, outcome.code);
        const curr = host.getState();
        host.emit({
          ...curr,
          busyAction: null,
          gitShipErrorBySession: { ...curr.gitShipErrorBySession, [sessionId]: msg },
          feedback: { variant: outcome.offline ? "warn" : "destructive", message: msg },
        });
        return outcome;
      }
      const curr = host.getState();
      const result: GitShipActionResult = outcome.result;
      const existingProgress = curr.gitShipProgressBySession[sessionId] ?? [];
      const nextProgress = result.phases.length > 0 ? result.phases : existingProgress;
      const summary = result.pr
        ? `Opened PR #${result.pr.number} on ${result.branch}`
        : result.pushed
          ? `Pushed ${result.branch}${result.commitSha ? ` (${result.commitSha.slice(0, 7)})` : ""}`
          : result.pulled
            ? `Pulled latest on ${result.branch}`
            : `Completed ${result.action} on ${result.branch}`;
      host.emit({
        ...curr,
        busyAction: null,
        gitShipLastResultBySession: { ...curr.gitShipLastResultBySession, [sessionId]: result },
        gitShipProgressBySession: { ...curr.gitShipProgressBySession, [sessionId]: nextProgress },
        gitShipErrorBySession: { ...curr.gitShipErrorBySession, [sessionId]: null },
        feedback: { variant: "ok", message: summary },
      });
      await Promise.all([
        host.refresh(),
        loadGitShipStatus(sessionId),
        host.loadSessionDiff(sessionId, { scope: curr.diffScopeBySession[sessionId] ?? "unstaged" }),
      ]);
      return outcome;
    },
    loadProjectScripts,
    runProjectScript: async (projectId, scriptId, sessionId) => {
      const token = host.getGeneration();
      host.emit({
        ...host.getState(),
        busyAction: `run-script:${projectId}:${scriptId}`,
        feedback: null,
      });
      let outcome: RunProjectScriptOutcome;
      if (host.transport.runProjectScript) {
        outcome = await host.transport.runProjectScript(projectId, scriptId, sessionId);
      } else {
        const res = await host.transport.postAction(
          `/api/projects/${encodeURIComponent(projectId)}/scripts/${encodeURIComponent(scriptId)}/run`,
          sessionId ? { sessionId } : {},
        );
        outcome = parseRunProjectScriptOutcome(res.data ?? res, res.ok, res.status);
      }
      if (host.getGeneration() !== token) return outcome;
      if (!outcome.ok) {
        await host.onAuthRejected(outcome.status, outcome.code);
        host.emit({
          ...host.getState(),
          busyAction: null,
          feedback: {
            variant: outcome.offline ? "warn" : "destructive",
            message: formatOutcomeError(outcome.error, outcome.code),
          },
        });
        return outcome;
      }
      host.emit({
        ...host.getState(),
        busyAction: null,
        feedback: { variant: "ok", message: `Started script "${outcome.script.name}"` },
      });
      const previewUrl = outcome.previewUrl ?? outcome.script.previewUrl ?? null;
      if (previewUrl) {
        host.openPreview({
          url: previewUrl,
          label: outcome.script.name,
          sessionId: outcome.session.id,
        });
      }
      await host.refresh();
      return outcome;
    },
  };
}

export function createStructuredStoreSlice(host: StructuredSliceHost): StructuredStoreMethods {
  return {
    ...createStructuredTurnsSlice(host),
    ...createGitAndScriptsSlice(host),
  };
}
