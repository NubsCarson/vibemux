// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import type { PermissionMode } from "@vibemux/core";

export type RunnerMode = "pty" | "structured";
export type InteractionMode = "build" | "plan";
export type ReasoningEffort = "low" | "medium" | "high" | "xhigh" | "max";
export type StructuredHarness = "claude" | "codex" | "opencode";

export type StructuredTurnStatus =
  | "running"
  | "waiting"
  | "completed"
  | "interrupted"
  | "failed"
  | "rolled_back";

export type StructuredItemStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "declined"
  | "cancelled";

export type StructuredFailureClass =
  | "usage_limit"
  | "provider_error"
  | "transport_error"
  | "unknown";

export type StructuredApprovalDecision =
  | "accept"
  | "acceptForSession"
  | "decline"
  | "cancel";

export interface StructuredTokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cachedInputTokens?: number;
  readonly cacheCreationInputTokens?: number;
  readonly reasoningTokens?: number;
  readonly modelContextWindow?: number;
  readonly costUsd?: number;
}

export interface StructuredTurn {
  readonly id: string;
  readonly sessionId: string;
  readonly ordinal: number;
  readonly harness: string;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly interactionMode: InteractionMode;
  readonly status: StructuredTurnStatus;
  readonly nativeTurnId?: string;
  readonly nativeThreadId?: string;
  readonly checkpointTurn?: number;
  readonly tokenUsage?: StructuredTokenUsage;
  readonly startedAt: number;
  readonly completedAt?: number;
}

export interface StructuredTodoStep {
  readonly id: string;
  readonly text: string;
  readonly status: "pending" | "in_progress" | "completed" | "cancelled";
}

export interface StructuredApprovalOption {
  readonly id: string;
  readonly label: string;
  readonly decision: StructuredApprovalDecision;
}

export interface StructuredUserInputOption {
  readonly label: string;
  readonly description?: string;
}

export interface StructuredUserInputQuestion {
  readonly id: string;
  readonly header?: string;
  readonly question: string;
  readonly isOther?: boolean;
  readonly isSecret?: boolean;
  readonly multiSelect?: boolean;
  readonly options?: readonly StructuredUserInputOption[];
}

export interface StructuredItemBase {
  readonly id: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly ordinal: number;
  readonly status: StructuredItemStatus;
  readonly title?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface UserMessageItem extends StructuredItemBase {
  readonly type: "user_message";
  readonly text: string;
}

export interface AssistantMessageItem extends StructuredItemBase {
  readonly type: "assistant_message";
  readonly text: string;
  readonly phase?: "commentary" | "final_answer";
  readonly streaming: boolean;
}

export interface ReasoningItem extends StructuredItemBase {
  readonly type: "reasoning";
  readonly text: string;
  readonly streaming: boolean;
}

export interface CommandExecutionItem extends StructuredItemBase {
  readonly type: "command_execution";
  readonly command: string;
  readonly output?: string;
  readonly exitCode?: number;
  readonly truncated?: boolean;
}

export interface FileChangeItem extends StructuredItemBase {
  readonly type: "file_change";
  readonly path: string;
  readonly operation: "create" | "modify" | "delete" | "rename";
  readonly additions?: number;
  readonly deletions?: number;
  readonly diff?: string;
  readonly paths?: readonly string[];
}

export interface ToolCallItem extends StructuredItemBase {
  readonly type: "tool_call";
  readonly toolName: string;
  readonly inputSummary?: string;
  readonly outputSummary?: string;
}

export interface TodoListItem extends StructuredItemBase {
  readonly type: "todo_list";
  readonly steps: readonly StructuredTodoStep[];
  readonly explanation?: string;
}

export interface ProposedPlanItem extends StructuredItemBase {
  readonly type: "proposed_plan";
  readonly planId: string;
  readonly markdown: string;
  readonly streaming: boolean;
  readonly planStatus: "active" | "implemented" | "superseded";
}

export interface ApprovalRequestItem extends StructuredItemBase {
  readonly type: "approval_request";
  readonly requestId: string;
  readonly kind: "command" | "file_change" | "permission";
  readonly prompt: string;
  readonly reason?: string;
  readonly command?: string;
  readonly path?: string;
  readonly options: readonly StructuredApprovalOption[];
  readonly decision?: StructuredApprovalDecision;
}

export interface UserInputRequestItem extends StructuredItemBase {
  readonly type: "user_input_request";
  readonly requestId: string;
  readonly questions: readonly StructuredUserInputQuestion[];
  readonly answers?: Readonly<Record<string, readonly string[]>>;
}

export interface HandoffItem extends StructuredItemBase {
  readonly type: "handoff";
  readonly fromHarness: string;
  readonly toHarness: string;
  readonly fromModel?: string;
  readonly toModel?: string;
  readonly summary: string;
}

export interface ErrorItem extends StructuredItemBase {
  readonly type: "error";
  readonly message: string;
  readonly failureClass: StructuredFailureClass;
  readonly resetAt?: number;
}

export type StructuredItem =
  | UserMessageItem
  | AssistantMessageItem
  | ReasoningItem
  | CommandExecutionItem
  | FileChangeItem
  | ToolCallItem
  | TodoListItem
  | ProposedPlanItem
  | ApprovalRequestItem
  | UserInputRequestItem
  | HandoffItem
  | ErrorItem;

export type StructuredDeltaField = "text" | "output" | "markdown";

export type GitDiffScope = "unstaged" | "turn" | "branch";

export type GitQuickAction =
  | "commit_push_pr"
  | "commit_push"
  | "create_pr"
  | "push"
  | "pull"
  | "commit"
  | "none";

export type GitShipActionKind =
  | "commit"
  | "push"
  | "commit_push"
  | "create_pr"
  | "commit_push_pr"
  | "pull";

export interface GitShipFileStatus {
  readonly path: string;
  readonly status: string;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly untracked: boolean;
}

export interface GitPullRequestInfo {
  readonly number: number;
  readonly url: string;
  readonly title: string;
  readonly state: "open" | "closed" | "merged";
  readonly isDraft: boolean;
}

export interface GitShipStatus {
  readonly isRepo: boolean;
  readonly branch: string | null;
  readonly defaultBranch: string;
  readonly isDefaultBranch: boolean;
  readonly hasUpstream: boolean;
  readonly upstreamRef: string | null;
  readonly hasPrimaryRemote: boolean;
  readonly primaryRemote: string | null;
  readonly dirty: boolean;
  readonly aheadCount: number;
  readonly behindCount: number;
  readonly aheadOfDefaultCount: number;
  readonly files: readonly GitShipFileStatus[];
  readonly pr: GitPullRequestInfo | null;
  readonly prTemplatePath: string | null;
  readonly prTemplate: string | null;
  readonly quickAction: GitQuickAction;
  readonly quickActionHint?: string;
}

export type GitShipProgressPhase = "branch" | "commit" | "push" | "pr" | "pull";

export interface GitShipProgressEvent {
  readonly phase: GitShipProgressPhase;
  readonly status: "started" | "completed" | "failed";
  readonly message: string;
  readonly ts: number;
}

export interface GitShipActionResult {
  readonly ok: boolean;
  readonly action: GitShipActionKind;
  readonly branch: string;
  readonly createdBranch?: string;
  readonly commitSha?: string;
  readonly pushed?: boolean;
  readonly pulled?: boolean;
  readonly pr?: GitPullRequestInfo;
  readonly phases: readonly GitShipProgressEvent[];
}

export interface GitShipRequest {
  readonly action: GitShipActionKind;
  readonly expectedBranch?: string;
  readonly remote?: string;
  readonly createFeatureBranch?: string;
  readonly commitMessage?: string;
  readonly prTitle?: string;
  readonly prBody?: string;
  readonly prDraft?: boolean;
  readonly prBaseBranch?: string;
  readonly stageAll?: boolean;
}

export interface GitGenerateMessageResult {
  readonly sessionId: string;
  readonly kind: "commit" | "pr";
  readonly title: string;
  readonly body: string;
  readonly message: string;
}

export type ProjectScriptIcon = "play" | "test" | "lint" | "configure" | "build" | "debug";

export type ProjectScriptSource = "vibemux_json" | "t3_json" | "package_json" | "override";

export interface ProjectScript {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly icon: ProjectScriptIcon;
  readonly source?: ProjectScriptSource;
  readonly runOnWorktreeCreate?: boolean;
  readonly async?: boolean;
  readonly stopOnSettle?: boolean;
  readonly previewUrl?: string;
  readonly autoOpenPreview?: boolean;
}

export interface SessionTurnsResponse {
  readonly sessionId: string;
  readonly turns: readonly StructuredTurn[];
  readonly items: readonly StructuredItem[];
}

export interface SessionSettingsPatch {
  readonly runnerMode?: RunnerMode;
  readonly interactionMode?: InteractionMode;
  readonly permissionMode?: PermissionMode;
  readonly modelId?: string | null;
  readonly reasoningEffort?: ReasoningEffort | null;
}

export interface SessionSwitchProviderRequest {
  readonly harness: StructuredHarness;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly accountId?: string;
}

export interface SessionSwitchProviderHandoffMeta {
  readonly summaryMarkdown: string;
  readonly includedTurns: readonly number[];
  readonly truncated: boolean;
  readonly byteLength: number;
  readonly omittedItemCount: number;
}

export interface SessionApprovalResolveRequest {
  readonly decision?: StructuredApprovalDecision;
  readonly feedback?: string;
  readonly answers?: Readonly<Record<string, readonly string[]>>;
}

export interface FetchDiffOptions {
  readonly scope?: GitDiffScope;
  readonly fromTurn?: number;
  readonly toTurn?: number;
}

export type SessionStructuredStreamEvent =
  | {
      readonly type: "turn.upsert";
      readonly sessionId: string;
      readonly turn: StructuredTurn;
      readonly ts: number;
    }
  | {
      readonly type: "item.upsert";
      readonly sessionId: string;
      readonly item: StructuredItem;
      readonly ts: number;
    }
  | {
      readonly type: "item.delta";
      readonly sessionId: string;
      readonly turnId: string;
      readonly itemId: string;
      readonly field: StructuredDeltaField;
      readonly delta: string;
      readonly ts: number;
    }
  | {
      readonly type: "approval.requested";
      readonly sessionId: string;
      readonly turnId: string;
      readonly itemId: string;
      readonly requestId: string;
      readonly kind: "command" | "file_change" | "permission" | "user_input";
      readonly prompt: string;
      readonly reason?: string;
      readonly options?: readonly StructuredApprovalOption[];
      readonly questions?: readonly StructuredUserInputQuestion[];
      readonly ts: number;
    }
  | {
      readonly type: "approval.resolved";
      readonly sessionId: string;
      readonly turnId: string;
      readonly itemId: string;
      readonly requestId: string;
      readonly decision?: StructuredApprovalDecision;
      readonly answers?: Readonly<Record<string, readonly string[]>>;
      readonly ts: number;
    }
  | {
      readonly type: "usage.updated";
      readonly sessionId: string;
      readonly turnId: string;
      readonly tokenUsage: StructuredTokenUsage;
      readonly ts: number;
    }
  | {
      readonly type: "git.action.progress";
      readonly sessionId: string;
      readonly action: GitShipActionKind;
      readonly phase: GitShipProgressPhase;
      readonly status: "started" | "completed" | "failed";
      readonly message: string;
      readonly ts: number;
    };

export const STRUCTURED_STREAM_EVENT_TYPES: ReadonlySet<SessionStructuredStreamEvent["type"]> =
  new Set([
    "turn.upsert",
    "item.upsert",
    "item.delta",
    "approval.requested",
    "approval.resolved",
    "usage.updated",
    "git.action.progress",
  ]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStr(obj: Record<string, unknown>, key: string, fallback = ""): string {
  const value = obj[key];
  return typeof value === "string" ? value : fallback;
}

function readOptStr(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readNullStr(obj: Record<string, unknown>, key: string): string | null {
  const value = obj[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function readNum(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readOptNum(obj: Record<string, unknown>, key: string): number | undefined {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readBool(obj: Record<string, unknown>, key: string, fallback = false): boolean {
  const value = obj[key];
  return typeof value === "boolean" ? value : fallback;
}

function readStrList(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is string => typeof entry === "string");
}

export function isStructuredHarness(harness: string): harness is StructuredHarness {
  const normalized = harness.trim().toLowerCase();
  return normalized === "claude" || normalized === "codex" || normalized === "opencode";
}

export function parseRunnerMode(raw: unknown): RunnerMode | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "pty" || value === "structured") return value;
  return undefined;
}

export function parseInteractionMode(raw: unknown): InteractionMode | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "build" || value === "plan") return value;
  return undefined;
}

export function parseReasoningEffort(raw: unknown): ReasoningEffort | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (
    value === "low" ||
    value === "medium" ||
    value === "high" ||
    value === "xhigh" ||
    value === "max"
  ) {
    return value;
  }
  return undefined;
}

export function parseGitDiffScope(raw: unknown): GitDiffScope | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "unstaged" || value === "turn" || value === "branch") return value;
  return undefined;
}

export function parseProjectScriptIcon(raw: unknown): ProjectScriptIcon | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (
    value === "play" ||
    value === "test" ||
    value === "lint" ||
    value === "configure" ||
    value === "build" ||
    value === "debug"
  ) {
    return value;
  }
  return undefined;
}

function parseProjectScriptSource(raw: unknown): ProjectScriptSource | undefined {
  if (
    raw === "vibemux_json" ||
    raw === "t3_json" ||
    raw === "package_json" ||
    raw === "override"
  ) {
    return raw;
  }
  return undefined;
}

function parseTurnStatus(raw: unknown): StructuredTurnStatus {
  if (
    raw === "running" ||
    raw === "waiting" ||
    raw === "completed" ||
    raw === "interrupted" ||
    raw === "failed" ||
    raw === "rolled_back"
  ) {
    return raw;
  }
  return "completed";
}

function parseItemStatus(raw: unknown): StructuredItemStatus {
  if (
    raw === "pending" ||
    raw === "running" ||
    raw === "waiting" ||
    raw === "completed" ||
    raw === "failed" ||
    raw === "declined" ||
    raw === "cancelled"
  ) {
    return raw;
  }
  return "completed";
}

function parseFailureClass(raw: unknown): StructuredFailureClass {
  if (
    raw === "usage_limit" ||
    raw === "provider_error" ||
    raw === "transport_error" ||
    raw === "unknown"
  ) {
    return raw;
  }
  return "unknown";
}

function parseApprovalDecision(raw: unknown): StructuredApprovalDecision | undefined {
  if (
    raw === "accept" ||
    raw === "acceptForSession" ||
    raw === "decline" ||
    raw === "cancel"
  ) {
    return raw;
  }
  return undefined;
}

function parseDeltaField(raw: unknown): StructuredDeltaField | null {
  if (raw === "text" || raw === "output" || raw === "markdown") return raw;
  return null;
}

export function parseTokenUsage(raw: unknown): StructuredTokenUsage | undefined {
  if (!isRecord(raw)) return undefined;
  const inputTokens = readNum(raw, "inputTokens");
  const outputTokens = readNum(raw, "outputTokens");
  const totalTokens = readNum(raw, "totalTokens", inputTokens + outputTokens);
  const cachedInputTokens = readOptNum(raw, "cachedInputTokens");
  const cacheCreationInputTokens = readOptNum(raw, "cacheCreationInputTokens");
  const reasoningTokens = readOptNum(raw, "reasoningTokens");
  const modelContextWindow = readOptNum(raw, "modelContextWindow");
  const costUsd = readOptNum(raw, "costUsd");
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheCreationInputTokens !== undefined ? { cacheCreationInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(modelContextWindow !== undefined ? { modelContextWindow } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

export function parseStructuredTurn(raw: unknown): StructuredTurn | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw, "id");
  const sessionId = readStr(raw, "sessionId");
  if (!id || !sessionId) return null;
  const modelId = readOptStr(raw, "modelId");
  const reasoningEffort = parseReasoningEffort(raw.reasoningEffort);
  const nativeTurnId = readOptStr(raw, "nativeTurnId");
  const nativeThreadId = readOptStr(raw, "nativeThreadId");
  const checkpointTurn = readOptNum(raw, "checkpointTurn");
  const tokenUsage = parseTokenUsage(raw.tokenUsage);
  const completedAt = readOptNum(raw, "completedAt");
  return {
    id,
    sessionId,
    ordinal: readNum(raw, "ordinal"),
    harness: readStr(raw, "harness", "claude"),
    ...(modelId ? { modelId } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    interactionMode: parseInteractionMode(raw.interactionMode) ?? "build",
    status: parseTurnStatus(raw.status),
    ...(nativeTurnId ? { nativeTurnId } : {}),
    ...(nativeThreadId ? { nativeThreadId } : {}),
    ...(checkpointTurn !== undefined ? { checkpointTurn } : {}),
    ...(tokenUsage ? { tokenUsage } : {}),
    startedAt: readNum(raw, "startedAt"),
    ...(completedAt !== undefined ? { completedAt } : {}),
  };
}

function parseTodoStep(raw: Record<string, unknown>, index: number): StructuredTodoStep {
  const statusRaw = raw.status;
  const status: StructuredTodoStep["status"] =
    statusRaw === "pending" ||
    statusRaw === "in_progress" ||
    statusRaw === "completed" ||
    statusRaw === "cancelled"
      ? statusRaw
      : "pending";
  return {
    id: readStr(raw, "id", `step-${index + 1}`),
    text: readStr(raw, "text"),
    status,
  };
}

function parseApprovalOptions(raw: unknown): readonly StructuredApprovalOption[] {
  if (!Array.isArray(raw)) return [];
  const options: StructuredApprovalOption[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const decision = parseApprovalDecision(entry.decision);
    if (!decision) continue;
    const label = readStr(entry, "label", decision);
    options.push({
      id: readStr(entry, "id", decision),
      label,
      decision,
    });
  }
  return options;
}

function parseUserInputOptions(raw: unknown): readonly StructuredUserInputOption[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const options: StructuredUserInputOption[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const label = readStr(entry, "label");
    if (!label) continue;
    const description = readOptStr(entry, "description");
    options.push({
      label,
      ...(description ? { description } : {}),
    });
  }
  return options;
}

function parseUserInputQuestions(raw: unknown): readonly StructuredUserInputQuestion[] {
  if (!Array.isArray(raw)) return [];
  const questions: StructuredUserInputQuestion[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry: unknown = raw[i];
    if (!isRecord(entry)) continue;
    const question = readStr(entry, "question");
    if (!question) continue;
    const header = readOptStr(entry, "header");
    const options = parseUserInputOptions(entry.options);
    questions.push({
      id: readStr(entry, "id", `q-${i + 1}`),
      ...(header ? { header } : {}),
      question,
      ...(entry.isOther === true ? { isOther: true } : {}),
      ...(entry.isSecret === true ? { isSecret: true } : {}),
      ...(entry.multiSelect === true ? { multiSelect: true } : {}),
      ...(options && options.length > 0 ? { options } : {}),
    });
  }
  return questions;
}

function parseAnswersRecord(raw: unknown): Readonly<Record<string, readonly string[]>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (Array.isArray(value)) {
      out[key] = value.filter((v): v is string => typeof v === "string");
    } else if (typeof value === "string") {
      out[key] = [value];
    }
  }
  return out;
}

function parseItemBase(raw: Record<string, unknown>): StructuredItemBase | null {
  const id = readStr(raw, "id");
  const sessionId = readStr(raw, "sessionId");
  const turnId = readStr(raw, "turnId");
  if (!id || !sessionId || !turnId) return null;
  const title = readOptStr(raw, "title");
  return {
    id,
    sessionId,
    turnId,
    ordinal: readNum(raw, "ordinal"),
    status: parseItemStatus(raw.status),
    ...(title ? { title } : {}),
    createdAt: readNum(raw, "createdAt"),
    updatedAt: readNum(raw, "updatedAt"),
  };
}

function parseFileChangeItem(
  base: StructuredItemBase,
  raw: Record<string, unknown>,
): FileChangeItem {
  const opRaw = raw.operation;
  const operation: FileChangeItem["operation"] =
    opRaw === "create" || opRaw === "modify" || opRaw === "delete" || opRaw === "rename"
      ? opRaw
      : "modify";
  const additions = readOptNum(raw, "additions");
  const deletions = readOptNum(raw, "deletions");
  const diff = readOptStr(raw, "diff");
  const paths = Array.isArray(raw.paths) ? readStrList(raw.paths) : undefined;
  return {
    ...base,
    type: "file_change",
    path: readStr(raw, "path", paths?.[0] ?? ""),
    operation,
    ...(additions !== undefined ? { additions } : {}),
    ...(deletions !== undefined ? { deletions } : {}),
    ...(diff ? { diff } : {}),
    ...(paths && paths.length > 0 ? { paths } : {}),
  };
}

function parseApprovalOrUserInputItem(
  base: StructuredItemBase,
  raw: Record<string, unknown>,
  type: "approval_request" | "user_input_request",
): ApprovalRequestItem | UserInputRequestItem {
  if (type === "approval_request") {
    const kindRaw = raw.kind;
    const kind: ApprovalRequestItem["kind"] =
      kindRaw === "command" || kindRaw === "file_change" || kindRaw === "permission"
        ? kindRaw
        : "permission";
    const reason = readOptStr(raw, "reason");
    const command = readOptStr(raw, "command");
    const path = readOptStr(raw, "path");
    const decision = parseApprovalDecision(raw.decision);
    return {
      ...base,
      type: "approval_request",
      requestId: readStr(raw, "requestId", base.id),
      kind,
      prompt: readStr(raw, "prompt"),
      ...(reason ? { reason } : {}),
      ...(command ? { command } : {}),
      ...(path ? { path } : {}),
      options: parseApprovalOptions(raw.options),
      ...(decision ? { decision } : {}),
    };
  }
  const answers = parseAnswersRecord(raw.answers);
  return {
    ...base,
    type: "user_input_request",
    requestId: readStr(raw, "requestId", base.id),
    questions: parseUserInputQuestions(raw.questions),
    ...(answers ? { answers } : {}),
  };
}

export function parseStructuredItem(raw: unknown): StructuredItem | null {
  if (!isRecord(raw)) return null;
  const base = parseItemBase(raw);
  if (!base) return null;
  const type = readStr(raw, "type");
  switch (type) {
    case "user_message":
      return { ...base, type: "user_message", text: readStr(raw, "text") };
    case "assistant_message": {
      const phase =
        raw.phase === "commentary" || raw.phase === "final_answer" ? raw.phase : undefined;
      return {
        ...base,
        type: "assistant_message",
        text: readStr(raw, "text"),
        ...(phase ? { phase } : {}),
        streaming: readBool(raw, "streaming"),
      };
    }
    case "reasoning":
      return {
        ...base,
        type: "reasoning",
        text: readStr(raw, "text"),
        streaming: readBool(raw, "streaming"),
      };
    case "command_execution": {
      const output = typeof raw.output === "string" ? raw.output : undefined;
      const exitCode = readOptNum(raw, "exitCode");
      return {
        ...base,
        type: "command_execution",
        command: readStr(raw, "command"),
        ...(output !== undefined ? { output } : {}),
        ...(exitCode !== undefined ? { exitCode } : {}),
        ...(raw.truncated === true ? { truncated: true } : {}),
      };
    }
    case "file_change":
      return parseFileChangeItem(base, raw);
    case "tool_call": {
      const inputSummary = readOptStr(raw, "inputSummary");
      const outputSummary = readOptStr(raw, "outputSummary");
      return {
        ...base,
        type: "tool_call",
        toolName: readStr(raw, "toolName", "tool"),
        ...(inputSummary ? { inputSummary } : {}),
        ...(outputSummary ? { outputSummary } : {}),
      };
    }
    case "todo_list": {
      const steps: StructuredTodoStep[] = [];
      if (Array.isArray(raw.steps)) {
        for (let i = 0; i < raw.steps.length; i += 1) {
          const entry: unknown = raw.steps[i];
          if (isRecord(entry)) steps.push(parseTodoStep(entry, i));
        }
      }
      const explanation = readOptStr(raw, "explanation");
      return {
        ...base,
        type: "todo_list",
        steps,
        ...(explanation ? { explanation } : {}),
      };
    }
    case "proposed_plan": {
      const planStatus: ProposedPlanItem["planStatus"] =
        raw.planStatus === "active" ||
        raw.planStatus === "implemented" ||
        raw.planStatus === "superseded"
          ? raw.planStatus
          : "active";
      return {
        ...base,
        type: "proposed_plan",
        planId: readStr(raw, "planId", base.id),
        markdown: readStr(raw, "markdown"),
        streaming: readBool(raw, "streaming"),
        planStatus,
      };
    }
    case "approval_request":
    case "user_input_request":
      return parseApprovalOrUserInputItem(base, raw, type);
    case "handoff": {
      const fromModel = readOptStr(raw, "fromModel");
      const toModel = readOptStr(raw, "toModel");
      return {
        ...base,
        type: "handoff",
        fromHarness: readStr(raw, "fromHarness"),
        toHarness: readStr(raw, "toHarness"),
        ...(fromModel ? { fromModel } : {}),
        ...(toModel ? { toModel } : {}),
        summary: readStr(raw, "summary"),
      };
    }
    case "error": {
      const resetAt = readOptNum(raw, "resetAt");
      return {
        ...base,
        type: "error",
        message: readStr(raw, "message", "Structured turn failed"),
        failureClass: parseFailureClass(raw.failureClass),
        ...(resetAt !== undefined ? { resetAt } : {}),
      };
    }
    default:
      return null;
  }
}

export function parseSessionTurnsResponse(input: unknown): SessionTurnsResponse | null {
  if (!isRecord(input) || readBool(input, "offline") || input.ok === false) return null;
  const sessionId = readStr(input, "sessionId");
  const turns: StructuredTurn[] = [];
  if (Array.isArray(input.turns)) {
    for (const entry of input.turns) {
      const parsed = parseStructuredTurn(entry);
      if (parsed) turns.push(parsed);
    }
  }
  const items: StructuredItem[] = [];
  if (Array.isArray(input.items)) {
    for (const entry of input.items) {
      const parsed = parseStructuredItem(entry);
      if (parsed) items.push(parsed);
    }
  }
  return { sessionId, turns, items };
}

function parseGitShipActionKind(raw: unknown): GitShipActionKind | undefined {
  if (
    raw === "commit" ||
    raw === "push" ||
    raw === "commit_push" ||
    raw === "create_pr" ||
    raw === "commit_push_pr" ||
    raw === "pull"
  ) {
    return raw;
  }
  return undefined;
}

function parseGitQuickAction(raw: unknown): GitQuickAction {
  if (
    raw === "commit_push_pr" ||
    raw === "commit_push" ||
    raw === "create_pr" ||
    raw === "push" ||
    raw === "pull" ||
    raw === "commit" ||
    raw === "none"
  ) {
    return raw;
  }
  return "none";
}

function parseGitShipProgressPhase(raw: unknown): GitShipProgressPhase | undefined {
  if (
    raw === "branch" ||
    raw === "commit" ||
    raw === "push" ||
    raw === "pr" ||
    raw === "pull"
  ) {
    return raw;
  }
  return undefined;
}

function parseGitShipProgressStatus(raw: unknown): "started" | "completed" | "failed" {
  if (raw === "started" || raw === "completed" || raw === "failed") return raw;
  return "started";
}

function parseGitPullRequestInfo(raw: unknown): GitPullRequestInfo | null {
  if (!isRecord(raw)) return null;
  const url = readStr(raw, "url").trim();
  const number = readNum(raw, "number");
  if (!url || number <= 0) return null;
  const state: GitPullRequestInfo["state"] =
    raw.state === "open" || raw.state === "closed" || raw.state === "merged"
      ? raw.state
      : "open";
  return {
    number,
    url,
    title: readStr(raw, "title", `PR #${number}`),
    state,
    isDraft: readBool(raw, "isDraft"),
  };
}

function parseGitShipProgressEvent(raw: unknown): GitShipProgressEvent | null {
  if (!isRecord(raw)) return null;
  const phase = parseGitShipProgressPhase(raw.phase);
  if (!phase) return null;
  return {
    phase,
    status: parseGitShipProgressStatus(raw.status),
    message: readStr(raw, "message"),
    ts: readNum(raw, "ts"),
  };
}

export function parseGitShipStatus(raw: unknown): GitShipStatus | null {
  if (!isRecord(raw)) return null;
  const files: GitShipFileStatus[] = [];
  if (Array.isArray(raw.files)) {
    for (const entry of raw.files) {
      if (!isRecord(entry)) continue;
      const path = readStr(entry, "path");
      if (!path) continue;
      files.push({
        path,
        status: readStr(entry, "status", "M"),
        staged: readBool(entry, "staged"),
        unstaged: readBool(entry, "unstaged"),
        untracked: readBool(entry, "untracked"),
      });
    }
  }
  const quickActionHint = readOptStr(raw, "quickActionHint");
  return {
    isRepo: readBool(raw, "isRepo"),
    branch: readNullStr(raw, "branch"),
    defaultBranch: readStr(raw, "defaultBranch", "main"),
    isDefaultBranch: readBool(raw, "isDefaultBranch"),
    hasUpstream: readBool(raw, "hasUpstream"),
    upstreamRef: readNullStr(raw, "upstreamRef"),
    hasPrimaryRemote: readBool(raw, "hasPrimaryRemote"),
    primaryRemote: readNullStr(raw, "primaryRemote"),
    dirty: readBool(raw, "dirty"),
    aheadCount: readNum(raw, "aheadCount"),
    behindCount: readNum(raw, "behindCount"),
    aheadOfDefaultCount: readNum(raw, "aheadOfDefaultCount"),
    files,
    pr: parseGitPullRequestInfo(raw.pr),
    prTemplatePath: readNullStr(raw, "prTemplatePath"),
    prTemplate: readNullStr(raw, "prTemplate"),
    quickAction: parseGitQuickAction(raw.quickAction),
    ...(quickActionHint ? { quickActionHint } : {}),
  };
}

export function parseGitShipStatusResponse(input: unknown): GitShipStatus | null {
  if (!isRecord(input) || readBool(input, "offline") || input.ok === false) return null;
  const statusObj = isRecord(input.status) ? input.status : input;
  return parseGitShipStatus(statusObj);
}

export function parseGitShipActionResult(raw: unknown): GitShipActionResult | null {
  if (!isRecord(raw)) return null;
  const action = parseGitShipActionKind(raw.action);
  if (!action) return null;
  const createdBranch = readOptStr(raw, "createdBranch");
  const commitSha = readOptStr(raw, "commitSha");
  const pr = parseGitPullRequestInfo(raw.pr);
  const phases: GitShipProgressEvent[] = [];
  if (Array.isArray(raw.phases)) {
    for (const entry of raw.phases) {
      const parsed = parseGitShipProgressEvent(entry);
      if (parsed) phases.push(parsed);
    }
  }
  return {
    ok: readBool(raw, "ok", true),
    action,
    branch: readStr(raw, "branch"),
    ...(createdBranch ? { createdBranch } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(typeof raw.pushed === "boolean" ? { pushed: raw.pushed } : {}),
    ...(typeof raw.pulled === "boolean" ? { pulled: raw.pulled } : {}),
    ...(pr ? { pr } : {}),
    phases,
  };
}

export function parseProjectScript(raw: unknown): ProjectScript | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw, "id").trim();
  const name = readStr(raw, "name").trim();
  const command = readStr(raw, "command").trim();
  if (!id || !name || !command) return null;
  const icon = parseProjectScriptIcon(raw.icon) ?? "play";
  const source = parseProjectScriptSource(raw.source);
  const previewUrl = readOptStr(raw, "previewUrl");
  return {
    id,
    name,
    command,
    icon,
    ...(source ? { source } : {}),
    ...(raw.runOnWorktreeCreate === true ? { runOnWorktreeCreate: true } : {}),
    ...(raw.async === true ? { async: true } : {}),
    ...(raw.stopOnSettle === true ? { stopOnSettle: true } : {}),
    ...(previewUrl ? { previewUrl } : {}),
    ...(raw.autoOpenPreview === true ? { autoOpenPreview: true } : {}),
  };
}

export function parseProjectScriptsResponse(input: unknown): readonly ProjectScript[] {
  const list = Array.isArray(input)
    ? input
    : isRecord(input) && !readBool(input, "offline") && input.ok !== false
      ? input.scripts
      : null;
  if (!Array.isArray(list)) return [];
  const scripts: ProjectScript[] = [];
  for (const entry of list) {
    const parsed = parseProjectScript(entry);
    if (parsed) scripts.push(parsed);
  }
  return scripts;
}

export function parseStructuredStreamEvent(
  eventName: string,
  input: unknown,
): SessionStructuredStreamEvent | null {
  if (!isRecord(input)) return null;
  const type = readStr(input, "type", eventName);
  const sessionId = readStr(input, "sessionId");
  const ts = readNum(input, "ts", Date.now());
  if (!sessionId) return null;
  switch (type) {
    case "turn.upsert": {
      const turn = parseStructuredTurn(input.turn);
      return turn ? { type: "turn.upsert", sessionId, turn, ts } : null;
    }
    case "item.upsert": {
      const item = parseStructuredItem(input.item);
      return item ? { type: "item.upsert", sessionId, item, ts } : null;
    }
    case "item.delta": {
      const turnId = readStr(input, "turnId");
      const itemId = readStr(input, "itemId");
      const field = parseDeltaField(input.field);
      const delta = typeof input.delta === "string" ? input.delta : null;
      if (!turnId || !itemId || !field || delta === null) return null;
      return { type: "item.delta", sessionId, turnId, itemId, field, delta, ts };
    }
    case "approval.requested": {
      const turnId = readStr(input, "turnId");
      const itemId = readStr(input, "itemId");
      const requestId = readStr(input, "requestId");
      const kindRaw = input.kind;
      const kind =
        kindRaw === "command" ||
        kindRaw === "file_change" ||
        kindRaw === "permission" ||
        kindRaw === "user_input"
          ? kindRaw
          : "permission";
      if (!turnId || !itemId || !requestId) return null;
      const reason = readOptStr(input, "reason");
      const options = parseApprovalOptions(input.options);
      const questions = parseUserInputQuestions(input.questions);
      return {
        type: "approval.requested",
        sessionId,
        turnId,
        itemId,
        requestId,
        kind,
        prompt: readStr(input, "prompt"),
        ...(reason ? { reason } : {}),
        ...(options.length > 0 ? { options } : {}),
        ...(questions.length > 0 ? { questions } : {}),
        ts,
      };
    }
    case "approval.resolved": {
      const turnId = readStr(input, "turnId");
      const itemId = readStr(input, "itemId");
      const requestId = readStr(input, "requestId");
      if (!turnId || !itemId || !requestId) return null;
      const decision = parseApprovalDecision(input.decision);
      const answers = parseAnswersRecord(input.answers);
      return {
        type: "approval.resolved",
        sessionId,
        turnId,
        itemId,
        requestId,
        ...(decision ? { decision } : {}),
        ...(answers ? { answers } : {}),
        ts,
      };
    }
    case "usage.updated": {
      const turnId = readStr(input, "turnId");
      const tokenUsage = parseTokenUsage(input.tokenUsage);
      if (!turnId || !tokenUsage) return null;
      return { type: "usage.updated", sessionId, turnId, tokenUsage, ts };
    }
    case "git.action.progress": {
      const action = parseGitShipActionKind(input.action);
      const phase = parseGitShipProgressPhase(input.phase);
      if (!action || !phase) return null;
      return {
        type: "git.action.progress",
        sessionId,
        action,
        phase,
        status: parseGitShipProgressStatus(input.status),
        message: readStr(input, "message"),
        ts,
      };
    }
    default:
      return null;
  }
}

export function formatTokenCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return "0";
  if (count < 1000) return String(Math.round(count));
  if (count < 1_000_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${(count / 1_000_000).toFixed(2).replace(/0$/, "").replace(/\.0$/, "")}M`;
}

export function formatGitQuickActionLabel(action: GitQuickAction): string {
  switch (action) {
    case "commit_push_pr":
      return "Commit, Push & PR";
    case "commit_push":
      return "Commit & Push";
    case "create_pr":
      return "Create PR";
    case "push":
      return "Push";
    case "pull":
      return "Pull";
    case "commit":
      return "Commit";
    case "none":
      return "Ship";
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
