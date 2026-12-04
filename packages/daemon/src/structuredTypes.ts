import type { HarnessId, PermissionMode } from "@vibemux/core";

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
  readonly harness: HarnessId;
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
  readonly fromHarness: HarnessId;
  readonly toHarness: HarnessId;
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

export type StructuredStreamEvent =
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
    };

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

export interface GitShipActionInput {
  readonly cwd: string;
  readonly action: GitShipActionKind;
  readonly expectedBranch: string;
  readonly defaultBranch?: string;
  readonly remote?: string;
  readonly createFeatureBranch?: string;
  readonly commitMessage?: string;
  readonly prTitle?: string;
  readonly prBody?: string;
  readonly prDraft?: boolean;
  readonly prBaseBranch?: string;
  readonly stageAll?: boolean;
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

export type ProjectScriptIcon =
  | "play"
  | "test"
  | "lint"
  | "configure"
  | "build"
  | "debug";

export type ProjectScriptSource =
  | "vibemux_json"
  | "t3_json"
  | "package_json"
  | "override";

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

export interface StructuredSessionSettingsPatch {
  readonly interactionMode?: InteractionMode;
  readonly permissionMode?: PermissionMode;
  readonly modelId?: string | null;
  readonly reasoningEffort?: ReasoningEffort | null;
}

/** @throws {never} */
export function parseRunnerMode(raw: unknown): RunnerMode | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "pty" || value === "structured") return value;
  return undefined;
}

/** @throws {never} */
export function parseInteractionMode(raw: unknown): InteractionMode | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "build" || value === "plan") return value;
  return undefined;
}

/** @throws {never} */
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

/** @throws {never} */
export function parseGitDiffScope(raw: unknown): GitDiffScope | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value === "unstaged" || value === "turn" || value === "branch") return value;
  return undefined;
}

/** @throws {never} */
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

/** @throws {never} */
export function isStructuredHarness(harness: HarnessId): harness is StructuredHarness {
  return harness === "claude" || harness === "codex" || harness === "opencode";
}
