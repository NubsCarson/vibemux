import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { scrubSecrets, type PermissionMode } from "@vibemux/core";
import { Duration, Effect, Fiber } from "effect";
import type { CodexInjectMessageItem, PortableHandoffResult } from "./handoff.ts";
import { stripSensitiveEnv } from "./pty.ts";
import type {
  ApprovalRequestItem,
  AssistantMessageItem,
  CommandExecutionItem,
  ErrorItem,
  FileChangeItem,
  InteractionMode,
  ProposedPlanItem,
  ReasoningEffort,
  ReasoningItem,
  StructuredApprovalDecision,
  StructuredApprovalOption,
  StructuredFailureClass,
  StructuredHarness,
  StructuredItem,
  StructuredStreamEvent,
  StructuredTodoStep,
  StructuredTokenUsage,
  StructuredTurn,
  StructuredTurnStatus,
  StructuredUserInputQuestion,
  TodoListItem,
  ToolCallItem,
  UserInputRequestItem,
  UserMessageItem,
} from "./structuredTypes.ts";

const STRIPPED_RUNNER_ENV = new Set([
  "CLAUDECODE",
  "AI_AGENT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_P_FIFO",
  "VIBEMUX_TOKEN",
]);

const STRIPPED_RUNNER_PREFIXES = [
  "CLAUDE_CODE_SESSION_",
  "CLAUDE_CODE_PARENT_",
  "CLAUDE_CODE_SUBAGENT_",
  "VIBEMUX_ADMIN_",
];

const DEFAULT_INTERRUPT_GRACE_MS = 1_500;
const DEFAULT_RPC_TIMEOUT_MS = 30_000;
const MAX_TOOL_OUTPUT_CHARS = 16_384;

export interface SpawnedProcess {
  readonly pid?: number;
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  on(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  on(event: "error", listener: (err: Error) => void): this;
  once(
    event: "close",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): this;
  once(event: "error", listener: (err: Error) => void): this;
}

export type RunnerSpawnFn = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string> },
) => SpawnedProcess;

export type StructuredPermissionMode =
  | PermissionMode
  | "default"
  | "acceptEdits"
  | "bypassPermissions"
  | "dontAsk"
  | "auto"
  | "approve";

export interface StructuredTurnStartInput {
  readonly sessionId: string;
  readonly turnId: string;
  readonly ordinal: number;
  readonly cwd: string;
  readonly prompt: string;
  readonly interactionMode: InteractionMode;
  readonly permissionMode?: StructuredPermissionMode;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly nativeThreadId?: string;
  readonly env?: Record<string, string>;
  readonly handoffContext?: PortableHandoffResult;
}

export interface StructuredApprovalResponse {
  readonly decision?: StructuredApprovalDecision;
  readonly feedback?: string;
  readonly answers?: Readonly<Record<string, readonly string[]>>;
}

export type StructuredRunnerEventSink = (event: StructuredStreamEvent) => void;

export interface StructuredTurnCompletion {
  readonly turn: StructuredTurn;
  readonly nativeThreadId?: string;
  readonly nativeTurnId?: string;
  readonly tokenUsage?: StructuredTokenUsage;
  readonly failureClass?: StructuredFailureClass;
  readonly errorMessage?: string;
}

export interface StructuredProviderRunner {
  readonly harness: StructuredHarness;
  startTurn(
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion>;
  interrupt(sessionId: string): Promise<boolean>;
  resolveApproval(
    requestId: string,
    response: StructuredApprovalResponse,
  ): Promise<boolean>;
  revertThread?(input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly beforeTurnId: string;
    readonly cwd: string;
    readonly env?: Record<string, string>;
  }): Promise<void>;
  injectItems?(input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly items: readonly CodexInjectMessageItem[];
    readonly cwd: string;
    readonly env?: Record<string, string>;
  }): Promise<void>;
  dispose(): Promise<void>;
}

function defaultSpawn(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string> },
): SpawnedProcess {
  return spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function buildRunnerEnv(extraEnv?: Record<string, string>): Record<string, string> {
  const base = stripSensitiveEnv(process.env);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (STRIPPED_RUNNER_ENV.has(key)) continue;
    if (STRIPPED_RUNNER_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
    env[key] = value;
  }
  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (key === "VIBEMUX_TOKEN" || key.startsWith("VIBEMUX_ADMIN_")) continue;
      env[key] = value;
    }
  }
  return env;
}

function scheduleEffectTimer(
  delayMs: number,
  callback: () => void,
): Fiber.Fiber<void, never> {
  return Effect.runFork(
    Effect.sleep(Duration.millis(Math.max(1, delayMs))).pipe(
      Effect.andThen(Effect.sync(callback)),
    ),
  );
}

function cancelEffectTimer(fiber: Fiber.Fiber<void, never> | undefined): void {
  if (!fiber) return;
  void Effect.runPromise(Fiber.interrupt(fiber));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function boundToolText(text: string): { readonly text: string; readonly truncated: boolean } {
  const scrubbed = scrubSecrets(text);
  if (scrubbed.length <= MAX_TOOL_OUTPUT_CHARS) {
    return { text: scrubbed, truncated: false };
  }
  return {
    text: `${scrubbed.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[output truncated]`,
    truncated: true,
  };
}

function summarizeInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  const serialized = typeof input === "string" ? input : JSON.stringify(input);
  const scrubbed = scrubSecrets(serialized);
  return scrubbed.length <= 240 ? scrubbed : `${scrubbed.slice(0, 237)}...`;
}

function buildInlinePrompt(
  prompt: string,
  handoffContext: PortableHandoffResult | undefined,
  hasNativeThread: boolean,
): string {
  if (!hasNativeThread && handoffContext && handoffContext.promptBlock.trim().length > 0) {
    return `${handoffContext.promptBlock}\n\nUser message:\n${prompt}`;
  }
  return prompt;
}

function parseTimestampMs(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function attachLineReader(stream: Readable | null, onLine: (line: string) => void): void {
  if (!stream) return;
  const decoder = new StringDecoder("utf8");
  let buffer = "";
  stream.on("data", (chunk: Buffer | string) => {
    buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
      buffer = buffer.slice(newlineIndex + 1);
      if (line.trim().length > 0) {
        onLine(line);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  });
  stream.on("end", () => {
    buffer += decoder.end();
    const trailing = buffer.trim();
    if (trailing.length > 0) {
      onLine(trailing);
    }
  });
}

function normalizeTodoStatus(raw: unknown): StructuredTodoStep["status"] {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "completed" || value === "done") return "completed";
  if (value === "in_progress" || value === "inprogress" || value === "active") {
    return "in_progress";
  }
  if (value === "cancelled" || value === "canceled") return "cancelled";
  return "pending";
}

function extractTextFromContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return "";
  const parts: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      parts.push(entry);
      continue;
    }
    const rec = asRecord(entry);
    if (!rec) continue;
    const text = asString(rec.text);
    if (text !== undefined) parts.push(text);
  }
  return parts.join("\n");
}

function mapClaudePermissionMode(
  interactionMode: InteractionMode,
  permissionMode?: StructuredPermissionMode,
): string {
  if (interactionMode === "plan") return "plan";
  if (!permissionMode) return "default";
  if (
    permissionMode === "plan" ||
    permissionMode === "acceptEdits" ||
    permissionMode === "default" ||
    permissionMode === "bypassPermissions" ||
    permissionMode === "dontAsk"
  ) {
    return permissionMode;
  }
  if (permissionMode === "auto-edits") return "acceptEdits";
  if (permissionMode === "full-access" || permissionMode === "auto") {
    return "bypassPermissions";
  }
  return "default";
}

export interface ClaudeStreamBlockRef {
  readonly itemId: string;
  readonly kind: "assistant_message" | "reasoning";
  readonly ordinal: number;
  readonly createdAt: number;
}

export interface ClaudeParserState {
  readonly sessionId: string;
  readonly turnId: string;
  readonly now: () => number;
  nextOrdinal: number;
  nativeThreadId?: string;
  modelId?: string;
  readonly streamBlocks: Map<number, ClaudeStreamBlockRef>;
  readonly itemTexts: Map<string, string>;
  readonly toolItems: Map<string, StructuredItem>;
  lastUsage?: StructuredTokenUsage;
  rateLimited: boolean;
  errorEmitted: boolean;
  completedStatus?: StructuredTurnStatus;
  errorMessage?: string;
  failureClass?: StructuredFailureClass;
}

export function createClaudeParserState(
  sessionId: string,
  turnId: string,
  now: () => number = () => Date.now(),
): ClaudeParserState {
  return {
    sessionId,
    turnId,
    now,
    nextOrdinal: 1,
    streamBlocks: new Map(),
    itemTexts: new Map(),
    toolItems: new Map(),
    rateLimited: false,
    errorEmitted: false,
  };
}

function extractClaudeUsage(
  usageRaw: unknown,
  modelUsageRaw?: unknown,
  costUsdRaw?: unknown,
): StructuredTokenUsage | undefined {
  const usage = asRecord(usageRaw);
  if (!usage) return undefined;
  const inputTokens = asNumber(usage.input_tokens) ?? 0;
  const outputTokens = asNumber(usage.output_tokens) ?? 0;
  const cachedInputTokens = asNumber(usage.cache_read_input_tokens);
  const cacheCreationInputTokens = asNumber(usage.cache_creation_input_tokens);
  const totalTokens =
    inputTokens +
    outputTokens +
    (cachedInputTokens ?? 0) +
    (cacheCreationInputTokens ?? 0);

  let modelContextWindow: number | undefined;
  const modelUsage = asRecord(modelUsageRaw);
  if (modelUsage) {
    for (const value of Object.values(modelUsage)) {
      const entry = asRecord(value);
      const ctx = asNumber(entry?.contextWindow);
      if (ctx !== undefined && ctx > 0) {
        modelContextWindow = ctx;
        break;
      }
    }
  }
  const costUsd = asNumber(costUsdRaw);
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheCreationInputTokens !== undefined ? { cacheCreationInputTokens } : {}),
    ...(modelContextWindow !== undefined ? { modelContextWindow } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function handleClaudeStreamEvent(
  frame: Record<string, unknown>,
  state: ClaudeParserState,
  ts: number,
): StructuredStreamEvent[] {
  const inner = asRecord(frame.event);
  if (!inner) return [];
  const events: StructuredStreamEvent[] = [];
  const eventType = asString(inner.type);
  const index = asNumber(inner.index) ?? 0;

  if (eventType === "content_block_start") {
    const block = asRecord(inner.content_block);
    const blockType = asString(block?.type);
    if (blockType === "text") {
      const itemId = `${state.turnId}:assistant:${String(index)}`;
      const ordinal = state.nextOrdinal++;
      const initialText = asString(block?.text) ?? "";
      state.streamBlocks.set(index, {
        itemId,
        kind: "assistant_message",
        ordinal,
        createdAt: ts,
      });
      state.itemTexts.set(itemId, initialText);
      const item: AssistantMessageItem = {
        id: itemId,
        type: "assistant_message",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal,
        status: "running",
        text: initialText,
        streaming: true,
        createdAt: ts,
        updatedAt: ts,
      };
      events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    } else if (blockType === "thinking") {
      const itemId = `${state.turnId}:reasoning:${String(index)}`;
      const ordinal = state.nextOrdinal++;
      const initialText = asString(block?.thinking) ?? "";
      state.streamBlocks.set(index, {
        itemId,
        kind: "reasoning",
        ordinal,
        createdAt: ts,
      });
      state.itemTexts.set(itemId, initialText);
      const item: ReasoningItem = {
        id: itemId,
        type: "reasoning",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal,
        status: "running",
        text: initialText,
        streaming: true,
        createdAt: ts,
        updatedAt: ts,
      };
      events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    }
    return events;
  }

  if (eventType === "content_block_delta") {
    const deltaRec = asRecord(inner.delta);
    const deltaType = asString(deltaRec?.type);
    if (deltaType === "text_delta") {
      const deltaText = asString(deltaRec?.text) ?? "";
      if (deltaText.length === 0) return events;
      let ref = state.streamBlocks.get(index);
      if (!ref) {
        const itemId = `${state.turnId}:assistant:${String(index)}`;
        const ordinal = state.nextOrdinal++;
        ref = { itemId, kind: "assistant_message", ordinal, createdAt: ts };
        state.streamBlocks.set(index, ref);
        state.itemTexts.set(itemId, "");
        const item: AssistantMessageItem = {
          id: itemId,
          type: "assistant_message",
          sessionId: state.sessionId,
          turnId: state.turnId,
          ordinal,
          status: "running",
          text: "",
          streaming: true,
          createdAt: ts,
          updatedAt: ts,
        };
        events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
      }
      state.itemTexts.set(ref.itemId, `${state.itemTexts.get(ref.itemId) ?? ""}${deltaText}`);
      events.push({
        type: "item.delta",
        sessionId: state.sessionId,
        turnId: state.turnId,
        itemId: ref.itemId,
        field: "text",
        delta: deltaText,
        ts,
      });
    } else if (deltaType === "thinking_delta") {
      const deltaText = asString(deltaRec?.thinking) ?? "";
      if (deltaText.length === 0) return events;
      let ref = state.streamBlocks.get(index);
      if (!ref) {
        const itemId = `${state.turnId}:reasoning:${String(index)}`;
        const ordinal = state.nextOrdinal++;
        ref = { itemId, kind: "reasoning", ordinal, createdAt: ts };
        state.streamBlocks.set(index, ref);
        state.itemTexts.set(itemId, "");
        const item: ReasoningItem = {
          id: itemId,
          type: "reasoning",
          sessionId: state.sessionId,
          turnId: state.turnId,
          ordinal,
          status: "running",
          text: "",
          streaming: true,
          createdAt: ts,
          updatedAt: ts,
        };
        events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
      }
      state.itemTexts.set(ref.itemId, `${state.itemTexts.get(ref.itemId) ?? ""}${deltaText}`);
      events.push({
        type: "item.delta",
        sessionId: state.sessionId,
        turnId: state.turnId,
        itemId: ref.itemId,
        field: "text",
        delta: deltaText,
        ts,
      });
    }
    return events;
  }

  if (eventType === "content_block_stop") {
    const ref = state.streamBlocks.get(index);
    if (!ref) return events;
    const text = state.itemTexts.get(ref.itemId) ?? "";
    const item: StructuredItem =
      ref.kind === "reasoning"
        ? {
            id: ref.itemId,
            type: "reasoning",
            sessionId: state.sessionId,
            turnId: state.turnId,
            ordinal: ref.ordinal,
            status: "completed",
            text,
            streaming: false,
            createdAt: ref.createdAt,
            updatedAt: ts,
          }
        : {
            id: ref.itemId,
            type: "assistant_message",
            sessionId: state.sessionId,
            turnId: state.turnId,
            ordinal: ref.ordinal,
            status: "completed",
            text,
            streaming: false,
            createdAt: ref.createdAt,
            updatedAt: ts,
          };
    events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    return events;
  }

  if (eventType === "message_delta") {
    const usage = extractClaudeUsage(inner.usage);
    if (usage) {
      state.lastUsage = usage;
      events.push({
        type: "usage.updated",
        sessionId: state.sessionId,
        turnId: state.turnId,
        tokenUsage: usage,
        ts,
      });
    }
  }

  return events;
}

function mapClaudeToolUse(
  block: Record<string, unknown>,
  state: ClaudeParserState,
  ts: number,
): StructuredItem {
  const id = asString(block.id) ?? `${state.turnId}:tool:${String(state.nextOrdinal)}`;
  const toolName = asString(block.name) ?? "tool";
  const input = asRecord(block.input) ?? {};
  const ordinal = state.nextOrdinal++;

  if (toolName === "ExitPlanMode") {
    const markdown = asString(input.plan) ?? asString(input.markdown) ?? "";
    const planItem: ProposedPlanItem = {
      id,
      type: "proposed_plan",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status: "completed",
      title: "Proposed Plan",
      planId: id,
      markdown,
      streaming: false,
      planStatus: "active",
      createdAt: ts,
      updatedAt: ts,
    };
    return planItem;
  }

  if (toolName === "Bash" || toolName === "Shell") {
    const command = asString(input.command) ?? "";
    const cmdItem: CommandExecutionItem = {
      id,
      type: "command_execution",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status: "running",
      title: asString(input.description),
      command: scrubSecrets(command),
      createdAt: ts,
      updatedAt: ts,
    };
    state.toolItems.set(id, cmdItem);
    return cmdItem;
  }

  if (
    toolName === "Edit" ||
    toolName === "Write" ||
    toolName === "MultiEdit" ||
    toolName === "NotebookEdit"
  ) {
    const path = asString(input.file_path) ?? asString(input.path) ?? "unknown";
    const operation = toolName === "Write" ? "create" : "modify";
    const fileItem: FileChangeItem = {
      id,
      type: "file_change",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status: "running",
      path,
      operation,
      createdAt: ts,
      updatedAt: ts,
    };
    state.toolItems.set(id, fileItem);
    return fileItem;
  }

  if (toolName === "TodoWrite" && Array.isArray(input.todos)) {
    const steps: StructuredTodoStep[] = [];
    for (let i = 0; i < input.todos.length; i++) {
      const entry = asRecord(input.todos[i]);
      if (!entry) continue;
      const text = asString(entry.content) ?? asString(entry.text) ?? asString(entry.step) ?? "";
      if (text.length === 0) continue;
      steps.push({
        id: asString(entry.id) ?? `todo-${String(i + 1)}`,
        text,
        status: normalizeTodoStatus(entry.status),
      });
    }
    const todoItem: TodoListItem = {
      id,
      type: "todo_list",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status: "completed",
      steps,
      createdAt: ts,
      updatedAt: ts,
    };
    state.toolItems.set(id, todoItem);
    return todoItem;
  }

  const toolItem: ToolCallItem = {
    id,
    type: "tool_call",
    sessionId: state.sessionId,
    turnId: state.turnId,
    ordinal,
    status: "running",
    toolName,
    inputSummary: summarizeInput(input),
    createdAt: ts,
    updatedAt: ts,
  };
  state.toolItems.set(id, toolItem);
  return toolItem;
}

function handleClaudeAssistantFrame(
  frame: Record<string, unknown>,
  state: ClaudeParserState,
  ts: number,
): StructuredStreamEvent[] {
  const events: StructuredStreamEvent[] = [];
  const message = asRecord(frame.message);
  const content = Array.isArray(message?.content) ? message.content : [];

  const isApiError =
    frame.is_api_error_message === true ||
    asString(frame.error) === "rate_limit" ||
    asNumber(frame.api_error_status) === 429;
  if (isApiError) {
    const failureClass: StructuredFailureClass =
      asNumber(frame.api_error_status) === 429 ||
      asString(frame.error) === "rate_limit" ||
      asString(frame.api_error_type) === "rate_limit_error"
        ? "usage_limit"
        : "provider_error";
    const errText =
      extractTextFromContent(content).trim() || "Claude API error";
    state.failureClass = failureClass;
    state.errorMessage = errText;
    if (failureClass === "usage_limit") state.rateLimited = true;
    state.errorEmitted = true;
    const errorItem: ErrorItem = {
      id: `${state.turnId}:error:${String(state.nextOrdinal)}`,
      type: "error",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: state.nextOrdinal++,
      status: "failed",
      message: scrubSecrets(errText),
      failureClass,
      createdAt: ts,
      updatedAt: ts,
    };
    events.push({ type: "item.upsert", sessionId: state.sessionId, item: errorItem, ts });
    return events;
  }

  const messageId = asString(message?.id) ?? `${state.turnId}:msg:${String(state.nextOrdinal)}`;
  for (let i = 0; i < content.length; i++) {
    const block = asRecord(content[i]);
    if (!block) continue;
    const blockType = asString(block.type);
    if (blockType === "thinking") {
      const thinkingText = asString(block.thinking) ?? "";
      if (thinkingText.length === 0) continue;
      const streamedRef = Array.from(state.streamBlocks.values()).find(
        (ref) => ref.kind === "reasoning" && state.itemTexts.get(ref.itemId) === thinkingText,
      );
      if (streamedRef) continue;
      const item: ReasoningItem = {
        id: `${messageId}:thinking:${String(i)}`,
        type: "reasoning",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal: state.nextOrdinal++,
        status: "completed",
        text: thinkingText,
        streaming: false,
        createdAt: ts,
        updatedAt: ts,
      };
      events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    } else if (blockType === "text") {
      const text = asString(block.text) ?? "";
      if (text.length === 0) continue;
      const streamedRef = Array.from(state.streamBlocks.values()).find(
        (ref) => ref.kind === "assistant_message" && state.itemTexts.get(ref.itemId) === text,
      );
      if (streamedRef) continue;
      const item: AssistantMessageItem = {
        id: `${messageId}:text:${String(i)}`,
        type: "assistant_message",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal: state.nextOrdinal++,
        status: "completed",
        text,
        streaming: false,
        createdAt: ts,
        updatedAt: ts,
      };
      events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    } else if (blockType === "tool_use") {
      const item = mapClaudeToolUse(block, state, ts);
      events.push({ type: "item.upsert", sessionId: state.sessionId, item, ts });
    }
  }
  return events;
}

function handleClaudeUserFrame(
  frame: Record<string, unknown>,
  state: ClaudeParserState,
  ts: number,
): StructuredStreamEvent[] {
  const events: StructuredStreamEvent[] = [];
  const message = asRecord(frame.message);
  const content = Array.isArray(message?.content) ? message.content : [];
  const toolUseResult = asRecord(frame.tool_use_result);

  for (const entry of content) {
    const block = asRecord(entry);
    if (!block || asString(block.type) !== "tool_result") continue;
    const toolUseId = asString(block.tool_use_id);
    if (!toolUseId) continue;
    const existing = state.toolItems.get(toolUseId);
    if (!existing) continue;
    const isError = block.is_error === true;
    const rawOutput =
      extractTextFromContent(block.content) ||
      [asString(toolUseResult?.stdout), asString(toolUseResult?.stderr)]
        .filter((part): part is string => Boolean(part && part.length > 0))
        .join("\n");
    const bounded = boundToolText(rawOutput);
    const nextStatus = isError ? "failed" : "completed";
    let updated: StructuredItem;

    if (existing.type === "command_execution") {
      const exitCode =
        asNumber(toolUseResult?.exitCode) ??
        asNumber(toolUseResult?.exit_code) ??
        (isError ? 1 : 0);
      updated = {
        ...existing,
        status: nextStatus,
        output: bounded.text,
        exitCode,
        truncated: bounded.truncated,
        updatedAt: ts,
      };
    } else if (existing.type === "file_change") {
      updated = {
        ...existing,
        status: nextStatus,
        updatedAt: ts,
      };
    } else if (existing.type === "tool_call") {
      updated = {
        ...existing,
        status: nextStatus,
        outputSummary: summarizeInput(bounded.text),
        updatedAt: ts,
      };
    } else {
      updated = { ...existing, status: nextStatus, updatedAt: ts };
    }

    state.toolItems.set(toolUseId, updated);
    events.push({ type: "item.upsert", sessionId: state.sessionId, item: updated, ts });
  }
  return events;
}

export function parseClaudeStreamLine(
  line: string,
  state: ClaudeParserState,
): readonly StructuredStreamEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const frame = asRecord(parsed);
  if (!frame) return [];

  const ts = state.now();
  const sessionIdFromFrame = asString(frame.session_id);
  if (sessionIdFromFrame && sessionIdFromFrame.length > 0) {
    state.nativeThreadId = sessionIdFromFrame;
  }

  const frameType = asString(frame.type);
  if (frameType === "system") {
    if (asString(frame.subtype) === "init") {
      const model = asString(frame.model);
      if (model) state.modelId = model;
    }
    return [];
  }

  if (frameType === "stream_event") {
    return handleClaudeStreamEvent(frame, state, ts);
  }

  if (frameType === "assistant") {
    return handleClaudeAssistantFrame(frame, state, ts);
  }

  if (frameType === "user") {
    return handleClaudeUserFrame(frame, state, ts);
  }

  if (frameType === "rate_limit_event") {
    const info = asRecord(frame.rate_limit_info);
    const status = (asString(info?.status) ?? "").toLowerCase();
    if (status === "allowed" || status === "ok") {
      return [];
    }
    state.rateLimited = true;
    state.failureClass = "usage_limit";
    const resetAt =
      parseTimestampMs(info?.resetsAt) ?? parseTimestampMs(info?.reset_at);
    const message =
      asString(info?.message) ??
      (status.length > 0 ? `Claude rate limit (${status})` : "Claude usage limit reached");
    state.errorMessage = message;
    state.errorEmitted = true;
    const errorItem: ErrorItem = {
      id: `${state.turnId}:rate-limit:${String(state.nextOrdinal)}`,
      type: "error",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: state.nextOrdinal++,
      status: "failed",
      message,
      failureClass: "usage_limit",
      ...(resetAt !== undefined ? { resetAt } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    return [{ type: "item.upsert", sessionId: state.sessionId, item: errorItem, ts }];
  }

  if (frameType === "result") {
    const events: StructuredStreamEvent[] = [];
    const usage = extractClaudeUsage(frame.usage, frame.modelUsage, frame.total_cost_usd);
    if (usage) {
      state.lastUsage = usage;
      events.push({
        type: "usage.updated",
        sessionId: state.sessionId,
        turnId: state.turnId,
        tokenUsage: usage,
        ts,
      });
    }
    const isError =
      frame.is_error === true ||
      asString(frame.subtype) === "error" ||
      asNumber(frame.api_error_status) === 429;
    if (isError) {
      const failureClass: StructuredFailureClass =
        state.rateLimited ||
        asNumber(frame.api_error_status) === 429 ||
        asString(frame.api_error_type) === "rate_limit_error"
          ? "usage_limit"
          : "provider_error";
      const errMsg =
        asString(frame.result) ??
        asString(frame.error) ??
        state.errorMessage ??
        "Claude turn failed";
      state.completedStatus = "failed";
      state.failureClass = failureClass;
      state.errorMessage = errMsg;
      if (!state.errorEmitted) {
        state.errorEmitted = true;
        const errorItem: ErrorItem = {
          id: `${state.turnId}:result-error:${String(state.nextOrdinal)}`,
          type: "error",
          sessionId: state.sessionId,
          turnId: state.turnId,
          ordinal: state.nextOrdinal++,
          status: "failed",
          message: scrubSecrets(errMsg),
          failureClass,
          createdAt: ts,
          updatedAt: ts,
        };
        events.push({ type: "item.upsert", sessionId: state.sessionId, item: errorItem, ts });
      }
    } else {
      state.completedStatus = "completed";
    }
    return events;
  }

  return [];
}

interface ActiveSubprocessTurn {
  readonly child: SpawnedProcess;
  interrupted: boolean;
  killTimer?: Fiber.Fiber<void, never>;
}

export interface ClaudeStructuredRunnerOptions {
  readonly bin?: string;
  readonly spawn?: RunnerSpawnFn;
  readonly interruptGraceMs?: number;
  readonly now?: () => number;
}

export class ClaudeStructuredRunner implements StructuredProviderRunner {
  readonly harness: StructuredHarness = "claude";
  private readonly bin: string;
  private readonly spawnFn: RunnerSpawnFn;
  private readonly interruptGraceMs: number;
  private readonly now: () => number;
  private readonly activeTurns = new Map<string, ActiveSubprocessTurn>();

  constructor(options?: ClaudeStructuredRunnerOptions) {
    this.bin = options?.bin ?? "claude";
    this.spawnFn = options?.spawn ?? defaultSpawn;
    this.interruptGraceMs = options?.interruptGraceMs ?? DEFAULT_INTERRUPT_GRACE_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  async startTurn(
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion> {
    const startedAt = this.now();
    const state = createClaudeParserState(input.sessionId, input.turnId, this.now);
    state.nativeThreadId = input.nativeThreadId;
    state.modelId = input.modelId;

    const initialTurn: StructuredTurn = {
      id: input.turnId,
      sessionId: input.sessionId,
      ordinal: input.ordinal,
      harness: "claude",
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      interactionMode: input.interactionMode,
      status: "running",
      ...(input.nativeThreadId ? { nativeThreadId: input.nativeThreadId } : {}),
      startedAt,
    };
    onEvent({ type: "turn.upsert", sessionId: input.sessionId, turn: initialTurn, ts: startedAt });

    const userItem: UserMessageItem = {
      id: `${input.turnId}:user:0`,
      type: "user_message",
      sessionId: input.sessionId,
      turnId: input.turnId,
      ordinal: 0,
      status: "completed",
      text: input.prompt,
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    onEvent({ type: "item.upsert", sessionId: input.sessionId, item: userItem, ts: startedAt });

    const promptText = buildInlinePrompt(
      input.prompt,
      input.handoffContext,
      Boolean(input.nativeThreadId),
    );
    const permissionMode = mapClaudePermissionMode(
      input.interactionMode,
      input.permissionMode,
    );
    const args: string[] = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-mode",
      permissionMode,
    ];
    if (input.nativeThreadId) {
      args.push("--resume", input.nativeThreadId);
    }
    if (input.modelId) {
      args.push("--model", input.modelId);
    }
    if (input.reasoningEffort) {
      args.push("--effort", input.reasoningEffort);
    }
    args.push("--", promptText);

    const child = this.spawnFn(this.bin, args, {
      cwd: input.cwd,
      env: buildRunnerEnv(input.env),
    });
    const active: ActiveSubprocessTurn = { child, interrupted: false };
    this.activeTurns.set(input.sessionId, active);
    child.stdin?.end();

    let stderrText = "";
    const stderrDecoder = new StringDecoder("utf8");
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrText += typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
    });

    attachLineReader(child.stdout, (line) => {
      for (const event of parseClaudeStreamLine(line, state)) {
        onEvent(event);
      }
    });

    const exitResult = await new Promise<{
      readonly code: number | null;
      readonly spawnError?: Error;
    }>((resolve) => {
      let settled = false;
      const finish = (res: { readonly code: number | null; readonly spawnError?: Error }): void => {
        if (settled) return;
        settled = true;
        cancelEffectTimer(active.killTimer);
        this.activeTurns.delete(input.sessionId);
        resolve(res);
      };
      child.once("error", (err) => finish({ code: 1, spawnError: err }));
      child.once("close", (code) => finish({ code }));
    });

    stderrText += stderrDecoder.end();
    const completedAt = this.now();
    let finalStatus: StructuredTurnStatus = state.completedStatus ?? "completed";
    let failureClass = state.failureClass;
    let errorMessage = state.errorMessage;

    if (active.interrupted) {
      finalStatus = "interrupted";
    } else if (exitResult.spawnError) {
      finalStatus = "failed";
      failureClass = "transport_error";
      errorMessage = exitResult.spawnError.message;
    } else if (exitResult.code !== 0 && finalStatus !== "failed") {
      finalStatus = "failed";
      failureClass = failureClass ?? "provider_error";
      errorMessage =
        errorMessage ??
        (scrubSecrets(stderrText.trim()) ||
          `Claude exited with status ${String(exitResult.code ?? 1)}`);
    }

    if (finalStatus === "failed" && !state.errorEmitted && errorMessage) {
      const errorItem: ErrorItem = {
        id: `${input.turnId}:error:exit`,
        type: "error",
        sessionId: input.sessionId,
        turnId: input.turnId,
        ordinal: state.nextOrdinal++,
        status: "failed",
        message: errorMessage,
        failureClass: failureClass ?? "unknown",
        createdAt: completedAt,
        updatedAt: completedAt,
      };
      onEvent({ type: "item.upsert", sessionId: input.sessionId, item: errorItem, ts: completedAt });
    }

    const finalTurn: StructuredTurn = {
      ...initialTurn,
      ...(state.modelId ? { modelId: state.modelId } : {}),
      ...(state.nativeThreadId ? { nativeThreadId: state.nativeThreadId } : {}),
      ...(state.lastUsage ? { tokenUsage: state.lastUsage } : {}),
      status: finalStatus,
      completedAt,
    };
    onEvent({ type: "turn.upsert", sessionId: input.sessionId, turn: finalTurn, ts: completedAt });

    return {
      turn: finalTurn,
      ...(state.nativeThreadId ? { nativeThreadId: state.nativeThreadId } : {}),
      ...(state.lastUsage ? { tokenUsage: state.lastUsage } : {}),
      ...(failureClass ? { failureClass } : {}),
      ...(errorMessage ? { errorMessage } : {}),
    };
  }

  interrupt(sessionId: string): Promise<boolean> {
    const active = this.activeTurns.get(sessionId);
    if (!active) return Promise.resolve(false);
    active.interrupted = true;
    try {
      active.child.kill("SIGINT");
    } catch {
      return Promise.resolve(false);
    }
    cancelEffectTimer(active.killTimer);
    active.killTimer = scheduleEffectTimer(this.interruptGraceMs, () => {
      if (!this.activeTurns.has(sessionId)) return;
      try {
        active.child.kill("SIGTERM");
      } catch {
        return;
      }
    });
    return Promise.resolve(true);
  }

  resolveApproval(): Promise<boolean> {
    return Promise.resolve(false);
  }

  async dispose(): Promise<void> {
    const sessionIds = Array.from(this.activeTurns.keys());
    for (const sessionId of sessionIds) {
      const active = this.activeTurns.get(sessionId);
      if (!active) continue;
      active.interrupted = true;
      cancelEffectTimer(active.killTimer);
      try {
        active.child.kill("SIGTERM");
      } catch {
        continue;
      }
    }
    this.activeTurns.clear();
    await Promise.resolve();
  }
}

export interface CodexMapperState {
  readonly sessionId: string;
  readonly turnId: string;
  readonly ordinal: number;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly interactionMode: InteractionMode;
  readonly startedAt: number;
  readonly now: () => number;
  nextOrdinal: number;
  nativeThreadId?: string;
  nativeTurnId?: string;
  readonly itemsById: Map<string, StructuredItem>;
  readonly itemTexts: Map<string, string>;
  lastUsage?: StructuredTokenUsage;
  turnStatus: StructuredTurnStatus;
  errorMessage?: string;
  failureClass?: StructuredFailureClass;
}

export function createCodexMapperState(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly ordinal?: number;
  readonly modelId?: string;
  readonly reasoningEffort?: ReasoningEffort;
  readonly interactionMode?: InteractionMode;
  readonly startedAt?: number;
  readonly now?: () => number;
}): CodexMapperState {
  const now = input.now ?? (() => Date.now());
  return {
    sessionId: input.sessionId,
    turnId: input.turnId,
    ordinal: input.ordinal ?? 1,
    ...(input.modelId ? { modelId: input.modelId } : {}),
    ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
    interactionMode: input.interactionMode ?? "build",
    startedAt: input.startedAt ?? now(),
    now,
    nextOrdinal: 1,
    itemsById: new Map(),
    itemTexts: new Map(),
    turnStatus: "running",
  };
}

function buildCodexTurnRecord(
  state: CodexMapperState,
  completedAt?: number,
): StructuredTurn {
  return {
    id: state.turnId,
    sessionId: state.sessionId,
    ordinal: state.ordinal,
    harness: "codex",
    ...(state.modelId ? { modelId: state.modelId } : {}),
    ...(state.reasoningEffort ? { reasoningEffort: state.reasoningEffort } : {}),
    interactionMode: state.interactionMode,
    status: state.turnStatus,
    ...(state.nativeTurnId ? { nativeTurnId: state.nativeTurnId } : {}),
    ...(state.nativeThreadId ? { nativeThreadId: state.nativeThreadId } : {}),
    ...(state.lastUsage ? { tokenUsage: state.lastUsage } : {}),
    startedAt: state.startedAt,
    ...(completedAt !== undefined ? { completedAt } : {}),
  };
}

function mapCodexItemStatus(raw: unknown, completed: boolean): StructuredItem["status"] {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (value === "failed" || value === "error") return "failed";
  if (value === "declined") return "declined";
  if (value === "cancelled" || value === "canceled" || value === "interrupted") {
    return "cancelled";
  }
  if (value === "completed" || value === "done") return "completed";
  if (value === "inprogress" || value === "running") return "running";
  return completed ? "completed" : "running";
}

function mapCodexRawItem(
  rawItem: Record<string, unknown>,
  state: CodexMapperState,
  completed: boolean,
  ts: number,
): StructuredItem {
  const itemType = asString(rawItem.type) ?? "unknown";
  const id = asString(rawItem.id) ?? `${state.turnId}:codex:${String(state.nextOrdinal)}`;
  const existing = state.itemsById.get(id);
  const ordinal = existing?.ordinal ?? state.nextOrdinal++;
  const createdAt = existing?.createdAt ?? ts;
  const status = mapCodexItemStatus(rawItem.status, completed);

  if (itemType === "userMessage") {
    const text = extractTextFromContent(rawItem.content) || asString(rawItem.text) || "";
    return {
      id,
      type: "user_message",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status: "completed",
      text,
      createdAt,
      updatedAt: ts,
    };
  }

  if (itemType === "agentMessage") {
    const streamed = state.itemTexts.get(id) ?? "";
    const text = asString(rawItem.text) || streamed;
    const rawPhase = asString(rawItem.phase);
    const phase =
      rawPhase === "commentary" || rawPhase === "final_answer" ? rawPhase : undefined;
    return {
      id,
      type: "assistant_message",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status,
      text,
      ...(phase ? { phase } : {}),
      streaming: !completed,
      createdAt,
      updatedAt: ts,
    };
  }

  if (itemType === "reasoning") {
    const streamed = state.itemTexts.get(id) ?? "";
    const summaryText = Array.isArray(rawItem.summary)
      ? rawItem.summary
          .map((part) => (typeof part === "string" ? part : asString(asRecord(part)?.text) ?? ""))
          .filter((part) => part.length > 0)
          .join("\n")
      : "";
    const contentText = extractTextFromContent(rawItem.content);
    const text = streamed || summaryText || contentText;
    return {
      id,
      type: "reasoning",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status,
      text,
      streaming: !completed,
      createdAt,
      updatedAt: ts,
    };
  }

  if (itemType === "commandExecution") {
    const command = scrubSecrets(asString(rawItem.command) ?? "");
    const rawOutput = asString(rawItem.aggregatedOutput) ?? state.itemTexts.get(id) ?? "";
    const bounded = rawOutput.length > 0 ? boundToolText(rawOutput) : undefined;
    const exitCode = asNumber(rawItem.exitCode);
    return {
      id,
      type: "command_execution",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status,
      command,
      ...(bounded ? { output: bounded.text, truncated: bounded.truncated } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      createdAt,
      updatedAt: ts,
    };
  }

  if (itemType === "fileChange") {
    const changes = Array.isArray(rawItem.changes) ? rawItem.changes : [];
    const paths: string[] = [];
    let operation: FileChangeItem["operation"] = "modify";
    let diffText: string | undefined;
    for (const entry of changes) {
      const rec = asRecord(entry);
      const changePath = asString(rec?.path);
      if (changePath) paths.push(changePath);
      const kind = asString(rec?.kind)?.toLowerCase();
      if (kind === "add" || kind === "create") operation = "create";
      else if (kind === "delete" || kind === "remove") operation = "delete";
      else if (kind === "rename" || kind === "move") operation = "rename";
      if (!diffText) {
        const rawDiff = asString(rec?.diff);
        if (rawDiff) diffText = scrubSecrets(rawDiff);
      }
    }
    const primaryPath = paths[0] ?? asString(rawItem.path) ?? "unknown";
    return {
      id,
      type: "file_change",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status,
      path: primaryPath,
      operation,
      ...(paths.length > 1 ? { paths } : {}),
      ...(diffText ? { diff: diffText } : {}),
      createdAt,
      updatedAt: ts,
    };
  }

  if (itemType === "plan") {
    const streamed = state.itemTexts.get(id) ?? "";
    const markdown = asString(rawItem.text) || streamed;
    return {
      id,
      type: "proposed_plan",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal,
      status,
      title: "Proposed Plan",
      planId: id,
      markdown,
      streaming: !completed,
      planStatus: "active",
      createdAt,
      updatedAt: ts,
    };
  }

  return {
    id,
    type: "tool_call",
    sessionId: state.sessionId,
    turnId: state.turnId,
    ordinal,
    status,
    toolName: asString(rawItem.tool) ?? asString(rawItem.name) ?? itemType,
    inputSummary: summarizeInput(rawItem.arguments ?? rawItem.input),
    outputSummary: summarizeInput(rawItem.result ?? rawItem.output),
    createdAt,
    updatedAt: ts,
  };
}

export function mapCodexNotification(
  method: string,
  params: Record<string, unknown>,
  state: CodexMapperState,
): readonly StructuredStreamEvent[] {
  const ts = state.now();
  const threadId = asString(params.threadId);
  if (threadId) state.nativeThreadId = threadId;

  if (method === "turn/started") {
    const turnRec = asRecord(params.turn);
    const nativeTurnId = asString(turnRec?.id) ?? asString(params.turnId);
    if (nativeTurnId) state.nativeTurnId = nativeTurnId;
    state.turnStatus = "running";
    return [
      {
        type: "turn.upsert",
        sessionId: state.sessionId,
        turn: buildCodexTurnRecord(state),
        ts,
      },
    ];
  }

  if (method === "turn/completed") {
    const turnRec = asRecord(params.turn);
    const nativeTurnId = asString(turnRec?.id) ?? asString(params.turnId);
    if (nativeTurnId) state.nativeTurnId = nativeTurnId;
    const rawStatus = (asString(turnRec?.status) ?? "completed").toLowerCase();
    if (rawStatus === "interrupted" || rawStatus === "cancelled") {
      state.turnStatus = "interrupted";
    } else if (rawStatus === "failed" || rawStatus === "error") {
      state.turnStatus = "failed";
    } else {
      state.turnStatus = "completed";
    }
    const events: StructuredStreamEvent[] = [];
    const errRec = asRecord(turnRec?.error);
    if (state.turnStatus === "failed" || errRec !== null) {
      const errMsg =
        asString(errRec?.message) ??
        asString(turnRec?.error) ??
        "Codex turn failed";
      const errCode = (
        asString(errRec?.codexErrorInfo) ??
        asString(errRec?.code) ??
        errMsg
      ).toLowerCase();
      const failureClass: StructuredFailureClass =
        errCode.includes("rate") || errCode.includes("limit") || errCode.includes("429")
          ? "usage_limit"
          : "provider_error";
      state.turnStatus = "failed";
      state.failureClass = failureClass;
      state.errorMessage = errMsg;
      const errorItem: ErrorItem = {
        id: `${state.turnId}:error:${String(state.nextOrdinal)}`,
        type: "error",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal: state.nextOrdinal++,
        status: "failed",
        message: scrubSecrets(errMsg),
        failureClass,
        createdAt: ts,
        updatedAt: ts,
      };
      events.push({ type: "item.upsert", sessionId: state.sessionId, item: errorItem, ts });
    }
    events.push({
      type: "turn.upsert",
      sessionId: state.sessionId,
      turn: buildCodexTurnRecord(state, ts),
      ts,
    });
    return events;
  }

  if (method === "item/started" || method === "item/completed") {
    const rawItem = asRecord(params.item);
    if (!rawItem) return [];
    const item = mapCodexRawItem(rawItem, state, method === "item/completed", ts);
    state.itemsById.set(item.id, item);
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  if (
    method === "item/agentMessage/delta" ||
    method === "item/reasoning/summaryTextDelta" ||
    method === "item/reasoning/textDelta" ||
    method === "item/commandExecution/outputDelta" ||
    method === "item/plan/delta"
  ) {
    const itemId = asString(params.itemId);
    const delta = asString(params.delta);
    if (!itemId || !delta) return [];
    state.itemTexts.set(itemId, `${state.itemTexts.get(itemId) ?? ""}${delta}`);
    const field =
      method === "item/commandExecution/outputDelta"
        ? "output"
        : method === "item/plan/delta"
          ? "markdown"
          : "text";
    return [
      {
        type: "item.delta",
        sessionId: state.sessionId,
        turnId: state.turnId,
        itemId,
        field,
        delta: field === "output" ? scrubSecrets(delta) : delta,
        ts,
      },
    ];
  }

  if (method === "turn/plan/updated") {
    const rawSteps = Array.isArray(params.plan) ? params.plan : [];
    const steps: StructuredTodoStep[] = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const rec = asRecord(rawSteps[i]);
      if (!rec) continue;
      const text = asString(rec.step) ?? asString(rec.text) ?? "";
      if (text.length === 0) continue;
      steps.push({
        id: asString(rec.id) ?? `step-${String(i + 1)}`,
        text,
        status: normalizeTodoStatus(rec.status),
      });
    }
    const id = `${state.turnId}:todo`;
    const existing = state.itemsById.get(id);
    const explanation = asString(params.explanation);
    const item: TodoListItem = {
      id,
      type: "todo_list",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: existing?.ordinal ?? state.nextOrdinal++,
      status: steps.every((step) => step.status === "completed") ? "completed" : "running",
      steps,
      ...(explanation ? { explanation } : {}),
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    };
    state.itemsById.set(id, item);
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  if (method === "thread/tokenUsage/updated") {
    const tokenUsageRec = asRecord(params.tokenUsage);
    const stats = asRecord(tokenUsageRec?.total) ?? asRecord(tokenUsageRec?.last);
    if (!stats) return [];
    const inputTokens = asNumber(stats.inputTokens) ?? 0;
    const outputTokens = asNumber(stats.outputTokens) ?? 0;
    const totalTokens = asNumber(stats.totalTokens) ?? inputTokens + outputTokens;
    const cachedInputTokens = asNumber(stats.cachedInputTokens);
    const cacheCreationInputTokens = asNumber(stats.cacheWriteInputTokens);
    const reasoningTokens = asNumber(stats.reasoningOutputTokens);
    const modelContextWindow = asNumber(tokenUsageRec?.modelContextWindow);
    const usage: StructuredTokenUsage = {
      inputTokens,
      outputTokens,
      totalTokens,
      ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      ...(cacheCreationInputTokens !== undefined ? { cacheCreationInputTokens } : {}),
      ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      ...(modelContextWindow !== undefined ? { modelContextWindow } : {}),
    };
    state.lastUsage = usage;
    return [
      {
        type: "usage.updated",
        sessionId: state.sessionId,
        turnId: state.turnId,
        tokenUsage: usage,
        ts,
      },
    ];
  }

  return [];
}

interface PendingRpcRequest {
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: Fiber.Fiber<void, never>;
}

interface PendingCodexApproval {
  readonly requestId: string;
  readonly rpcId: string | number;
  readonly method: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly item: ApprovalRequestItem | UserInputRequestItem;
  readonly onEvent: StructuredRunnerEventSink;
  readonly connection: CodexAppServerConnection;
}

interface ActiveCodexTurn {
  readonly sessionId: string;
  readonly threadId: string;
  readonly connection: CodexAppServerConnection;
  readonly state: CodexMapperState;
  readonly onEvent: StructuredRunnerEventSink;
  readonly finish: (completion: StructuredTurnCompletion) => void;
  settled: boolean;
}

class CodexAppServerConnection {
  readonly key: string;
  readonly child: SpawnedProcess;
  private nextId = 1;
  private readonly pendingRequests = new Map<number, PendingRpcRequest>();
  private initializedPromise: Promise<void> | null = null;
  private closed = false;
  private readonly rpcTimeoutMs: number;
  private readonly onNotification: (method: string, params: Record<string, unknown>) => void;
  private readonly onServerRequest: (
    rpcId: string | number,
    method: string,
    params: Record<string, unknown>,
    conn: CodexAppServerConnection,
  ) => void;
  private readonly onDisconnect: (conn: CodexAppServerConnection, reason: string) => void;

  constructor(options: {
    readonly key: string;
    readonly child: SpawnedProcess;
    readonly rpcTimeoutMs: number;
    readonly onNotification: (method: string, params: Record<string, unknown>) => void;
    readonly onServerRequest: (
      rpcId: string | number,
      method: string,
      params: Record<string, unknown>,
      conn: CodexAppServerConnection,
    ) => void;
    readonly onDisconnect: (conn: CodexAppServerConnection, reason: string) => void;
  }) {
    this.key = options.key;
    this.child = options.child;
    this.rpcTimeoutMs = options.rpcTimeoutMs;
    this.onNotification = options.onNotification;
    this.onServerRequest = options.onServerRequest;
    this.onDisconnect = options.onDisconnect;

    attachLineReader(this.child.stdout, (line) => this.handleLine(line));
    this.child.once("error", (err) => this.handleClose(err.message));
    this.child.once("close", (code) =>
      this.handleClose(`codex app-server exited with status ${String(code ?? 1)}`),
    );
  }

  isClosed(): boolean {
    return this.closed;
  }

  ensureInitialized(): Promise<void> {
    if (this.initializedPromise) return this.initializedPromise;
    this.initializedPromise = (async () => {
      await this.request("initialize", {
        capabilities: {
          experimentalApi: true,
          optOutNotificationMethods: ["turn/diff/updated"],
        },
        clientInfo: {
          name: "vibemux",
          title: "Vibemux",
          version: "0.1.0",
        },
      });
      this.notify("initialized");
    })();
    return this.initializedPromise;
  }

  private writeFrame(frame: Record<string, unknown>): void {
    if (this.closed || !this.child.stdin || this.child.stdin.destroyed) {
      throw new Error("Codex app-server connection is closed");
    }
    this.child.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  notify(method: string, params?: Record<string, unknown>): void {
    const payload: Record<string, unknown> = { jsonrpc: "2.0", method };
    if (params !== undefined) payload.params = params;
    this.writeFrame(payload);
  }

  respond(rpcId: string | number, result: Record<string, unknown>): void {
    this.writeFrame({ jsonrpc: "2.0", id: rpcId, result });
  }

  request(method: string, params?: Record<string, unknown>): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Codex app-server connection is closed"));
    }
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = scheduleEffectTimer(this.rpcTimeoutMs, () => {
        const pending = this.pendingRequests.get(id);
        if (!pending) return;
        this.pendingRequests.delete(id);
        pending.reject(new Error(`Codex JSON-RPC request "${method}" timed out`));
      });
      this.pendingRequests.set(id, { resolve, reject, timer });
      try {
        this.writeFrame({
          jsonrpc: "2.0",
          id,
          method,
          ...(params !== undefined ? { params } : {}),
        });
      } catch (err) {
        this.pendingRequests.delete(id);
        cancelEffectTimer(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    const frame = asRecord(parsed);
    if (!frame) return;

    const method = asString(frame.method);
    const hasId =
      typeof frame.id === "number" || typeof frame.id === "string";

    if (method && hasId) {
      this.onServerRequest(
        frame.id as string | number,
        method,
        asRecord(frame.params) ?? {},
        this,
      );
      return;
    }

    if (method) {
      this.onNotification(method, asRecord(frame.params) ?? {});
      return;
    }

    if (typeof frame.id === "number") {
      const pending = this.pendingRequests.get(frame.id);
      if (!pending) return;
      this.pendingRequests.delete(frame.id);
      cancelEffectTimer(pending.timer);
      const errRec = asRecord(frame.error);
      if (errRec) {
        const msg = asString(errRec.message) ?? "Codex JSON-RPC error";
        pending.reject(new Error(msg));
      } else {
        pending.resolve(frame.result);
      }
    }
  }

  private handleClose(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const [id, pending] of this.pendingRequests) {
      this.pendingRequests.delete(id);
      cancelEffectTimer(pending.timer);
      pending.reject(new Error(reason));
    }
    this.onDisconnect(this, reason);
  }

  dispose(): void {
    if (this.closed) return;
    this.handleClose("Codex app-server disposed");
    try {
      this.child.stdin?.end();
    } catch {
      return;
    }
    try {
      this.child.kill("SIGTERM");
    } catch {
      return;
    }
  }
}

function mapCodexApprovalPolicy(
  interactionMode: InteractionMode,
  permissionMode?: StructuredPermissionMode,
): {
  readonly approvalPolicy: string;
  readonly sandboxPolicy: { readonly type: string; readonly networkAccess?: boolean };
} {
  if (interactionMode === "plan") {
    return {
      approvalPolicy: "on-request",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    };
  }
  if (
    permissionMode === "full-access" ||
    permissionMode === "auto" ||
    permissionMode === "bypassPermissions"
  ) {
    return {
      approvalPolicy: "never",
      sandboxPolicy: { type: "dangerFullAccess" },
    };
  }
  if (permissionMode === "dontAsk") {
    return {
      approvalPolicy: "never",
      sandboxPolicy: { type: "workspaceWrite", networkAccess: false },
    };
  }
  if (permissionMode === "plan") {
    return {
      approvalPolicy: "on-request",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
    };
  }
  return {
    approvalPolicy: "on-request",
    sandboxPolicy: { type: "workspaceWrite", networkAccess: false },
  };
}

function parseCodexApprovalOptions(params: Record<string, unknown>): StructuredApprovalOption[] {
  const defaults: StructuredApprovalOption[] = [
    { id: "accept", label: "Approve", decision: "accept" },
    { id: "acceptForSession", label: "Approve for session", decision: "acceptForSession" },
    { id: "decline", label: "Decline", decision: "decline" },
  ];
  if (!Array.isArray(params.availableDecisions)) return defaults;
  const parsed: StructuredApprovalOption[] = [];
  for (const entry of params.availableDecisions) {
    if (entry === "accept") {
      parsed.push({ id: "accept", label: "Approve", decision: "accept" });
    } else if (entry === "acceptForSession") {
      parsed.push({
        id: "acceptForSession",
        label: "Approve for session",
        decision: "acceptForSession",
      });
    } else if (entry === "decline") {
      parsed.push({ id: "decline", label: "Decline", decision: "decline" });
    } else if (entry === "cancel") {
      parsed.push({ id: "cancel", label: "Cancel", decision: "cancel" });
    }
  }
  return parsed.length > 0 ? parsed : defaults;
}

function parseCodexQuestions(params: Record<string, unknown>): StructuredUserInputQuestion[] {
  const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
  const result: StructuredUserInputQuestion[] = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const rec = asRecord(rawQuestions[i]);
    if (!rec) continue;
    const question = asString(rec.question) ?? "";
    if (question.length === 0) continue;
    const rawOpts = Array.isArray(rec.options) ? rec.options : [];
    const options = rawOpts
      .map((opt) => asRecord(opt))
      .filter((opt): opt is Record<string, unknown> => opt !== null && Boolean(asString(opt.label)))
      .map((opt) => ({
        label: asString(opt.label) ?? "",
        ...(asString(opt.description) ? { description: asString(opt.description) } : {}),
      }));
    result.push({
      id: asString(rec.id) ?? `q-${String(i + 1)}`,
      ...(asString(rec.header) ? { header: asString(rec.header) } : {}),
      question,
      ...(rec.isOther === true ? { isOther: true } : {}),
      ...(rec.isSecret === true ? { isSecret: true } : {}),
      ...(rec.multiSelect === true ? { multiSelect: true } : {}),
      ...(options.length > 0 ? { options } : {}),
    });
  }
  return result;
}

export interface CodexAppServerRunnerOptions {
  readonly bin?: string;
  readonly spawn?: RunnerSpawnFn;
  readonly rpcTimeoutMs?: number;
  readonly now?: () => number;
}

export class CodexAppServerRunner implements StructuredProviderRunner {
  readonly harness: StructuredHarness = "codex";
  private readonly bin: string;
  private readonly spawnFn: RunnerSpawnFn;
  private readonly rpcTimeoutMs: number;
  private readonly now: () => number;
  private readonly connections = new Map<string, CodexAppServerConnection>();
  private readonly activeByThread = new Map<string, ActiveCodexTurn>();
  private readonly activeBySession = new Map<string, ActiveCodexTurn>();
  private readonly pendingApprovals = new Map<string, PendingCodexApproval>();

  constructor(options?: CodexAppServerRunnerOptions) {
    this.bin = options?.bin ?? "codex";
    this.spawnFn = options?.spawn ?? defaultSpawn;
    this.rpcTimeoutMs = options?.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  private getOrCreateConnection(
    cwd: string,
    env?: Record<string, string>,
  ): CodexAppServerConnection {
    const key = env?.CODEX_HOME ? `codex:${env.CODEX_HOME}` : "codex:default";
    const existing = this.connections.get(key);
    if (existing && !existing.isClosed()) {
      return existing;
    }
    const child = this.spawnFn(
      this.bin,
      ["app-server", "--stdio", "-c", "thread_unload_delay_secs=0"],
      { cwd, env: buildRunnerEnv(env) },
    );
    const conn = new CodexAppServerConnection({
      key,
      child,
      rpcTimeoutMs: this.rpcTimeoutMs,
      onNotification: (method, params) => this.handleNotification(method, params),
      onServerRequest: (rpcId, method, params, source) =>
        this.handleServerRequest(rpcId, method, params, source),
      onDisconnect: (disconnected, reason) => this.handleDisconnect(disconnected, reason),
    });
    this.connections.set(key, conn);
    return conn;
  }

  private handleNotification(method: string, params: Record<string, unknown>): void {
    const threadId = asString(params.threadId);
    const active = threadId ? this.activeByThread.get(threadId) : undefined;
    if (!active) return;

    const events = mapCodexNotification(method, params, active.state);
    for (const event of events) {
      active.onEvent(event);
    }

    if (method === "turn/completed" && !active.settled) {
      active.settled = true;
      this.activeByThread.delete(active.threadId);
      this.activeBySession.delete(active.sessionId);
      active.finish({
        turn: buildCodexTurnRecord(active.state, this.now()),
        nativeThreadId: active.threadId,
        ...(active.state.nativeTurnId ? { nativeTurnId: active.state.nativeTurnId } : {}),
        ...(active.state.lastUsage ? { tokenUsage: active.state.lastUsage } : {}),
        ...(active.state.failureClass ? { failureClass: active.state.failureClass } : {}),
        ...(active.state.errorMessage ? { errorMessage: active.state.errorMessage } : {}),
      });
    }
  }

  private handleServerRequest(
    rpcId: string | number,
    method: string,
    params: Record<string, unknown>,
    conn: CodexAppServerConnection,
  ): void {
    const threadId = asString(params.threadId);
    const active = threadId ? this.activeByThread.get(threadId) : undefined;
    if (!active) {
      conn.respond(rpcId, { decision: "cancel" });
      return;
    }

    const ts = this.now();
    const requestId = `${active.state.turnId}:req:${String(rpcId)}`;

    if (method === "item/tool/requestUserInput") {
      const questions = parseCodexQuestions(params);
      const item: UserInputRequestItem = {
        id: asString(params.itemId) ?? requestId,
        type: "user_input_request",
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        ordinal: active.state.nextOrdinal++,
        status: "waiting",
        requestId,
        questions,
        createdAt: ts,
        updatedAt: ts,
      };
      this.pendingApprovals.set(requestId, {
        requestId,
        rpcId,
        method,
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        item,
        onEvent: active.onEvent,
        connection: conn,
      });
      active.onEvent({ type: "item.upsert", sessionId: active.sessionId, item, ts });
      active.onEvent({
        type: "approval.requested",
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        itemId: item.id,
        requestId,
        kind: "user_input",
        prompt: questions[0]?.question ?? "Input requested",
        questions,
        ts,
      });
      return;
    }

    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval" ||
      method === "item/permissions/requestApproval"
    ) {
      const kind: ApprovalRequestItem["kind"] =
        method === "item/commandExecution/requestApproval"
          ? "command"
          : method === "item/fileChange/requestApproval"
            ? "file_change"
            : "permission";
      const command = asString(params.command);
      const path = asString(params.path);
      const reason = asString(params.reason);
      const prompt = reason ?? command ?? path ?? `Approve ${kind} request`;
      const options = parseCodexApprovalOptions(params);
      const item: ApprovalRequestItem = {
        id: asString(params.itemId) ?? requestId,
        type: "approval_request",
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        ordinal: active.state.nextOrdinal++,
        status: "waiting",
        requestId,
        kind,
        prompt: scrubSecrets(prompt),
        ...(reason ? { reason: scrubSecrets(reason) } : {}),
        ...(command ? { command: scrubSecrets(command) } : {}),
        ...(path ? { path } : {}),
        options,
        createdAt: ts,
        updatedAt: ts,
      };
      this.pendingApprovals.set(requestId, {
        requestId,
        rpcId,
        method,
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        item,
        onEvent: active.onEvent,
        connection: conn,
      });
      active.onEvent({ type: "item.upsert", sessionId: active.sessionId, item, ts });
      active.onEvent({
        type: "approval.requested",
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        itemId: item.id,
        requestId,
        kind,
        prompt: item.prompt,
        ...(item.reason ? { reason: item.reason } : {}),
        options,
        ts,
      });
      return;
    }

    conn.respond(rpcId, { decision: "decline" });
  }

  private handleDisconnect(conn: CodexAppServerConnection, reason: string): void {
    if (this.connections.get(conn.key) === conn) {
      this.connections.delete(conn.key);
    }
    for (const [reqId, pending] of this.pendingApprovals) {
      if (pending.connection === conn) {
        this.pendingApprovals.delete(reqId);
      }
    }
    const ts = this.now();
    for (const [threadId, active] of this.activeByThread) {
      if (active.connection !== conn || active.settled) continue;
      active.settled = true;
      this.activeByThread.delete(threadId);
      this.activeBySession.delete(active.sessionId);
      active.state.turnStatus = "failed";
      active.state.failureClass = "transport_error";
      active.state.errorMessage = reason;
      const errorItem: ErrorItem = {
        id: `${active.state.turnId}:disconnect`,
        type: "error",
        sessionId: active.sessionId,
        turnId: active.state.turnId,
        ordinal: active.state.nextOrdinal++,
        status: "failed",
        message: reason,
        failureClass: "transport_error",
        createdAt: ts,
        updatedAt: ts,
      };
      active.onEvent({ type: "item.upsert", sessionId: active.sessionId, item: errorItem, ts });
      const turn = buildCodexTurnRecord(active.state, ts);
      active.onEvent({ type: "turn.upsert", sessionId: active.sessionId, turn, ts });
      active.finish({
        turn,
        nativeThreadId: active.threadId,
        failureClass: "transport_error",
        errorMessage: reason,
      });
    }
  }

  async startTurn(
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion> {
    const conn = this.getOrCreateConnection(input.cwd, input.env);
    await conn.ensureInitialized();

    let threadId = input.nativeThreadId;
    if (threadId) {
      await conn.request("thread/resume", {
        threadId,
        cwd: input.cwd,
        ...(input.modelId ? { model: input.modelId } : {}),
      });
    } else {
      const startRes = asRecord(
        await conn.request("thread/start", {
          cwd: input.cwd,
          ...(input.modelId ? { model: input.modelId } : {}),
          config: {
            "tools.update_plan.enabled": true,
            "features.concurrent_reasoning_summaries": true,
          },
        }),
      );
      const threadRec = asRecord(startRes?.thread);
      const createdId = asString(threadRec?.id);
      if (!createdId) {
        throw new Error("Codex thread/start did not return a thread id");
      }
      threadId = createdId;
    }

    if (input.handoffContext && input.handoffContext.codexInjectItems.length > 0 && !input.nativeThreadId) {
      await conn.request("thread/inject_items", {
        threadId,
        items: input.handoffContext.codexInjectItems,
      });
    }

    const startedAt = this.now();
    const state = createCodexMapperState({
      sessionId: input.sessionId,
      turnId: input.turnId,
      ordinal: input.ordinal,
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      interactionMode: input.interactionMode,
      startedAt,
      now: this.now,
    });
    state.nativeThreadId = threadId;

    onEvent({
      type: "turn.upsert",
      sessionId: input.sessionId,
      turn: buildCodexTurnRecord(state),
      ts: startedAt,
    });

    const policies = mapCodexApprovalPolicy(input.interactionMode, input.permissionMode);
    const completionPromise = new Promise<StructuredTurnCompletion>((resolve) => {
      const active: ActiveCodexTurn = {
        sessionId: input.sessionId,
        threadId,
        connection: conn,
        state,
        onEvent,
        finish: resolve,
        settled: false,
      };
      this.activeByThread.set(threadId, active);
      this.activeBySession.set(input.sessionId, active);
    });

    const turnStartParams: Record<string, unknown> = {
      threadId,
      input: [{ type: "text", text: input.prompt }],
      cwd: input.cwd,
      summary: "auto",
      approvalsReviewer: "user",
      approvalPolicy: policies.approvalPolicy,
      sandboxPolicy: policies.sandboxPolicy,
      collaborationMode: {
        mode: input.interactionMode === "plan" ? "plan" : "default",
        settings: {
          ...(input.modelId ? { model: input.modelId } : {}),
          ...(input.reasoningEffort ? { reasoning_effort: input.reasoningEffort } : {}),
        },
      },
      ...(input.modelId ? { model: input.modelId } : {}),
      ...(input.reasoningEffort ? { effort: input.reasoningEffort } : {}),
    };

    try {
      const turnStartRes = asRecord(await conn.request("turn/start", turnStartParams));
      const turnRec = asRecord(turnStartRes?.turn);
      const nativeTurnId = asString(turnRec?.id);
      if (nativeTurnId) {
        state.nativeTurnId = nativeTurnId;
      }
    } catch (err) {
      this.activeByThread.delete(threadId);
      this.activeBySession.delete(input.sessionId);
      throw err;
    }

    return completionPromise;
  }

  async interrupt(sessionId: string): Promise<boolean> {
    const active = this.activeBySession.get(sessionId);
    if (!active || active.connection.isClosed()) return false;
    await active.connection.request("turn/interrupt", {
      threadId: active.threadId,
      ...(active.state.nativeTurnId ? { turnId: active.state.nativeTurnId } : {}),
    });
    return true;
  }

  resolveApproval(
    requestId: string,
    response: StructuredApprovalResponse,
  ): Promise<boolean> {
    const pending = this.pendingApprovals.get(requestId);
    if (!pending) return Promise.resolve(false);
    this.pendingApprovals.delete(requestId);
    const ts = this.now();

    if (pending.method === "item/tool/requestUserInput") {
      const answers = response.answers ?? {};
      pending.connection.respond(pending.rpcId, { answers });
      const updated: UserInputRequestItem = {
        ...(pending.item as UserInputRequestItem),
        status: "completed",
        answers,
        updatedAt: ts,
      };
      pending.onEvent({ type: "item.upsert", sessionId: pending.sessionId, item: updated, ts });
      pending.onEvent({
        type: "approval.resolved",
        sessionId: pending.sessionId,
        turnId: pending.turnId,
        itemId: updated.id,
        requestId,
        answers,
        ts,
      });
      return Promise.resolve(true);
    }

    const decision: StructuredApprovalDecision = response.decision ?? "decline";
    pending.connection.respond(pending.rpcId, {
      decision,
      ...(response.feedback ? { feedback: response.feedback } : {}),
    });
    const nextStatus =
      decision === "accept" || decision === "acceptForSession"
        ? "completed"
        : decision === "cancel"
          ? "cancelled"
          : "declined";
    const updated: ApprovalRequestItem = {
      ...(pending.item as ApprovalRequestItem),
      status: nextStatus,
      decision,
      updatedAt: ts,
    };
    pending.onEvent({ type: "item.upsert", sessionId: pending.sessionId, item: updated, ts });
    pending.onEvent({
      type: "approval.resolved",
      sessionId: pending.sessionId,
      turnId: pending.turnId,
      itemId: updated.id,
      requestId,
      decision,
      ts,
    });
    return Promise.resolve(true);
  }

  async revertThread(input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly beforeTurnId: string;
    readonly cwd: string;
    readonly env?: Record<string, string>;
  }): Promise<void> {
    const conn = this.getOrCreateConnection(input.cwd, input.env);
    await conn.ensureInitialized();
    await conn.request("thread/revert", {
      threadId: input.nativeThreadId,
      beforeTurnId: input.beforeTurnId,
    });
  }

  async injectItems(input: {
    readonly sessionId: string;
    readonly nativeThreadId: string;
    readonly items: readonly CodexInjectMessageItem[];
    readonly cwd: string;
    readonly env?: Record<string, string>;
  }): Promise<void> {
    const conn = this.getOrCreateConnection(input.cwd, input.env);
    await conn.ensureInitialized();
    await conn.request("thread/inject_items", {
      threadId: input.nativeThreadId,
      items: input.items,
    });
  }

  async dispose(): Promise<void> {
    for (const conn of this.connections.values()) {
      conn.dispose();
    }
    this.connections.clear();
    this.activeByThread.clear();
    this.activeBySession.clear();
    this.pendingApprovals.clear();
    await Promise.resolve();
  }
}

export interface OpenCodeParserState {
  readonly sessionId: string;
  readonly turnId: string;
  readonly now: () => number;
  nextOrdinal: number;
  nativeThreadId?: string;
  readonly itemsById: Map<string, StructuredItem>;
  lastUsage?: StructuredTokenUsage;
  errorMessage?: string;
  failureClass?: StructuredFailureClass;
  errorEmitted: boolean;
}

export function createOpenCodeParserState(
  sessionId: string,
  turnId: string,
  now: () => number = () => Date.now(),
): OpenCodeParserState {
  return {
    sessionId,
    turnId,
    now,
    nextOrdinal: 1,
    itemsById: new Map(),
    errorEmitted: false,
  };
}

export function parseOpenCodeEventLine(
  line: string,
  state: OpenCodeParserState,
): readonly StructuredStreamEvent[] {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  const frame = asRecord(parsed);
  if (!frame) return [];

  const ts = state.now();
  const properties = asRecord(frame.properties);
  const part = asRecord(frame.part) ?? asRecord(properties?.part);
  const nativeId =
    asString(frame.sessionID) ??
    asString(frame.session_id) ??
    asString(properties?.sessionID) ??
    asString(part?.sessionID);
  if (nativeId) state.nativeThreadId = nativeId;

  const eventType = asString(frame.type) ?? "";
  const partType = asString(part?.type) ?? "";
  const effectiveType = eventType === "message.part.updated" ? partType : eventType;

  if (effectiveType === "text") {
    const id = asString(part?.id) ?? asString(frame.id) ?? `${state.turnId}:oc-text`;
    const text = asString(part?.text) ?? asString(frame.text) ?? "";
    const existing = state.itemsById.get(id);
    const timeRec = asRecord(part?.time);
    const completed = timeRec?.end !== undefined || eventType === "text";
    const item: AssistantMessageItem = {
      id,
      type: "assistant_message",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: existing?.ordinal ?? state.nextOrdinal++,
      status: completed ? "completed" : "running",
      text,
      streaming: !completed,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    };
    state.itemsById.set(id, item);
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  if (effectiveType === "reasoning") {
    const id = asString(part?.id) ?? asString(frame.id) ?? `${state.turnId}:oc-reasoning`;
    const text = asString(part?.text) ?? asString(frame.text) ?? "";
    const existing = state.itemsById.get(id);
    const timeRec = asRecord(part?.time);
    const completed = timeRec?.end !== undefined || eventType === "reasoning";
    const item: ReasoningItem = {
      id,
      type: "reasoning",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: existing?.ordinal ?? state.nextOrdinal++,
      status: completed ? "completed" : "running",
      text,
      streaming: !completed,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: ts,
    };
    state.itemsById.set(id, item);
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  if (effectiveType === "tool_use" || effectiveType === "tool") {
    const id = asString(part?.id) ?? asString(frame.id) ?? `${state.turnId}:oc-tool:${String(state.nextOrdinal)}`;
    const toolName = asString(part?.tool) ?? asString(frame.tool) ?? "tool";
    const toolState = asRecord(part?.state) ?? asRecord(frame.state);
    const statusRaw = (asString(toolState?.status) ?? "completed").toLowerCase();
    const status: StructuredItem["status"] =
      statusRaw === "error" || statusRaw === "failed"
        ? "failed"
        : statusRaw === "running" || statusRaw === "pending"
          ? "running"
          : "completed";
    const input = asRecord(toolState?.input) ?? asRecord(part?.input) ?? {};
    const existing = state.itemsById.get(id);
    const ordinal = existing?.ordinal ?? state.nextOrdinal++;
    const createdAt = existing?.createdAt ?? ts;

    let item: StructuredItem;
    if (toolName.toLowerCase() === "bash" || toolName.toLowerCase() === "shell") {
      const bounded = boundToolText(asString(toolState?.output) ?? "");
      item = {
        id,
        type: "command_execution",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal,
        status,
        command: scrubSecrets(asString(input.command) ?? ""),
        ...(bounded.text.length > 0 ? { output: bounded.text, truncated: bounded.truncated } : {}),
        ...(status === "completed" ? { exitCode: 0 } : status === "failed" ? { exitCode: 1 } : {}),
        createdAt,
        updatedAt: ts,
      };
    } else if (toolName.toLowerCase() === "edit" || toolName.toLowerCase() === "write") {
      item = {
        id,
        type: "file_change",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal,
        status,
        path: asString(input.filePath) ?? asString(input.path) ?? "unknown",
        operation: toolName.toLowerCase() === "write" ? "create" : "modify",
        createdAt,
        updatedAt: ts,
      };
    } else {
      item = {
        id,
        type: "tool_call",
        sessionId: state.sessionId,
        turnId: state.turnId,
        ordinal,
        status,
        toolName,
        inputSummary: summarizeInput(input),
        outputSummary: summarizeInput(toolState?.output),
        createdAt,
        updatedAt: ts,
      };
    }
    state.itemsById.set(id, item);
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  if (effectiveType === "step_finish" || effectiveType === "step-finish") {
    const tokens = asRecord(part?.tokens) ?? asRecord(frame.tokens);
    if (!tokens) return [];
    const inputTokens = asNumber(tokens.input) ?? 0;
    const outputTokens = asNumber(tokens.output) ?? 0;
    const totalTokens = asNumber(tokens.total) ?? inputTokens + outputTokens;
    const reasoningTokens = asNumber(tokens.reasoning);
    const cacheRec = asRecord(tokens.cache);
    const cachedInputTokens = asNumber(cacheRec?.read);
    const cacheCreationInputTokens = asNumber(cacheRec?.write);
    const costUsd = asNumber(part?.cost) ?? asNumber(frame.cost);
    const usage: StructuredTokenUsage = {
      inputTokens,
      outputTokens,
      totalTokens,
      ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      ...(cacheCreationInputTokens !== undefined ? { cacheCreationInputTokens } : {}),
      ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
    };
    state.lastUsage = usage;
    return [
      {
        type: "usage.updated",
        sessionId: state.sessionId,
        turnId: state.turnId,
        tokenUsage: usage,
        ts,
      },
    ];
  }

  if (effectiveType === "error") {
    const errRec = asRecord(frame.error);
    const message =
      asString(errRec?.message) ??
      asString(frame.message) ??
      "OpenCode execution error";
    const lower = message.toLowerCase();
    const failureClass: StructuredFailureClass =
      lower.includes("rate limit") || lower.includes("429")
        ? "usage_limit"
        : "provider_error";
    state.failureClass = failureClass;
    state.errorMessage = message;
    state.errorEmitted = true;
    const item: ErrorItem = {
      id: `${state.turnId}:oc-error:${String(state.nextOrdinal)}`,
      type: "error",
      sessionId: state.sessionId,
      turnId: state.turnId,
      ordinal: state.nextOrdinal++,
      status: "failed",
      message: scrubSecrets(message),
      failureClass,
      createdAt: ts,
      updatedAt: ts,
    };
    return [{ type: "item.upsert", sessionId: state.sessionId, item, ts }];
  }

  return [];
}

export interface OpenCodeStructuredRunnerOptions {
  readonly bin?: string;
  readonly spawn?: RunnerSpawnFn;
  readonly interruptGraceMs?: number;
  readonly now?: () => number;
}

export class OpenCodeStructuredRunner implements StructuredProviderRunner {
  readonly harness: StructuredHarness = "opencode";
  private readonly bin: string;
  private readonly spawnFn: RunnerSpawnFn;
  private readonly interruptGraceMs: number;
  private readonly now: () => number;
  private readonly activeTurns = new Map<string, ActiveSubprocessTurn>();

  constructor(options?: OpenCodeStructuredRunnerOptions) {
    this.bin = options?.bin ?? "opencode";
    this.spawnFn = options?.spawn ?? defaultSpawn;
    this.interruptGraceMs = options?.interruptGraceMs ?? DEFAULT_INTERRUPT_GRACE_MS;
    this.now = options?.now ?? (() => Date.now());
  }

  async startTurn(
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion> {
    const startedAt = this.now();
    const state = createOpenCodeParserState(input.sessionId, input.turnId, this.now);
    state.nativeThreadId = input.nativeThreadId;

    const initialTurn: StructuredTurn = {
      id: input.turnId,
      sessionId: input.sessionId,
      ordinal: input.ordinal,
      harness: "opencode",
      ...(input.modelId ? { modelId: input.modelId } : {}),
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
      interactionMode: input.interactionMode,
      status: "running",
      ...(input.nativeThreadId ? { nativeThreadId: input.nativeThreadId } : {}),
      startedAt,
    };
    onEvent({ type: "turn.upsert", sessionId: input.sessionId, turn: initialTurn, ts: startedAt });

    const userItem: UserMessageItem = {
      id: `${input.turnId}:user:0`,
      type: "user_message",
      sessionId: input.sessionId,
      turnId: input.turnId,
      ordinal: 0,
      status: "completed",
      text: input.prompt,
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    onEvent({ type: "item.upsert", sessionId: input.sessionId, item: userItem, ts: startedAt });

    const promptText = buildInlinePrompt(
      input.prompt,
      input.handoffContext,
      Boolean(input.nativeThreadId),
    );
    const args: string[] = ["run", "--format", "json", "--thinking"];
    if (input.nativeThreadId) {
      args.push("--session", input.nativeThreadId);
    }
    if (input.modelId) {
      args.push("--model", input.modelId);
    }
    if (input.permissionMode === "auto" || input.permissionMode === "full-access") {
      args.push("--auto");
    }
    args.push(promptText);

    const child = this.spawnFn(this.bin, args, {
      cwd: input.cwd,
      env: buildRunnerEnv(input.env),
    });
    const active: ActiveSubprocessTurn = { child, interrupted: false };
    this.activeTurns.set(input.sessionId, active);
    child.stdin?.end();

    let stderrText = "";
    const stderrDecoder = new StringDecoder("utf8");
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderrText += typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
    });

    attachLineReader(child.stdout, (line) => {
      for (const event of parseOpenCodeEventLine(line, state)) {
        onEvent(event);
      }
    });

    const exitResult = await new Promise<{
      readonly code: number | null;
      readonly spawnError?: Error;
    }>((resolve) => {
      let settled = false;
      const finish = (res: { readonly code: number | null; readonly spawnError?: Error }): void => {
        if (settled) return;
        settled = true;
        cancelEffectTimer(active.killTimer);
        this.activeTurns.delete(input.sessionId);
        resolve(res);
      };
      child.once("error", (err) => finish({ code: 1, spawnError: err }));
      child.once("close", (code) => finish({ code }));
    });

    stderrText += stderrDecoder.end();
    const completedAt = this.now();
    let finalStatus: StructuredTurnStatus = state.errorEmitted ? "failed" : "completed";
    let failureClass = state.failureClass;
    let errorMessage = state.errorMessage;

    if (active.interrupted) {
      finalStatus = "interrupted";
    } else if (exitResult.spawnError) {
      finalStatus = "failed";
      failureClass = "transport_error";
      errorMessage = exitResult.spawnError.message;
    } else if (exitResult.code !== 0 && finalStatus !== "failed") {
      finalStatus = "failed";
      failureClass = "provider_error";
      errorMessage =
        scrubSecrets(stderrText.trim()) ||
        `OpenCode exited with status ${String(exitResult.code ?? 1)}`;
    }

    if (finalStatus === "failed" && !state.errorEmitted && errorMessage) {
      const errorItem: ErrorItem = {
        id: `${input.turnId}:oc-exit-error`,
        type: "error",
        sessionId: input.sessionId,
        turnId: input.turnId,
        ordinal: state.nextOrdinal++,
        status: "failed",
        message: errorMessage,
        failureClass: failureClass ?? "unknown",
        createdAt: completedAt,
        updatedAt: completedAt,
      };
      onEvent({ type: "item.upsert", sessionId: input.sessionId, item: errorItem, ts: completedAt });
    }

    const finalTurn: StructuredTurn = {
      ...initialTurn,
      ...(state.nativeThreadId ? { nativeThreadId: state.nativeThreadId } : {}),
      ...(state.lastUsage ? { tokenUsage: state.lastUsage } : {}),
      status: finalStatus,
      completedAt,
    };
    onEvent({ type: "turn.upsert", sessionId: input.sessionId, turn: finalTurn, ts: completedAt });

    return {
      turn: finalTurn,
      ...(state.nativeThreadId ? { nativeThreadId: state.nativeThreadId } : {}),
      ...(state.lastUsage ? { tokenUsage: state.lastUsage } : {}),
      ...(failureClass ? { failureClass } : {}),
      ...(errorMessage ? { errorMessage } : {}),
    };
  }

  interrupt(sessionId: string): Promise<boolean> {
    const active = this.activeTurns.get(sessionId);
    if (!active) return Promise.resolve(false);
    active.interrupted = true;
    try {
      active.child.kill("SIGINT");
    } catch {
      return Promise.resolve(false);
    }
    cancelEffectTimer(active.killTimer);
    active.killTimer = scheduleEffectTimer(this.interruptGraceMs, () => {
      if (!this.activeTurns.has(sessionId)) return;
      try {
        active.child.kill("SIGTERM");
      } catch {
        return;
      }
    });
    return Promise.resolve(true);
  }

  resolveApproval(): Promise<boolean> {
    return Promise.resolve(false);
  }

  async dispose(): Promise<void> {
    for (const active of this.activeTurns.values()) {
      active.interrupted = true;
      cancelEffectTimer(active.killTimer);
      try {
        active.child.kill("SIGTERM");
      } catch {
        continue;
      }
    }
    this.activeTurns.clear();
    await Promise.resolve();
  }
}

export interface StructuredRunnerManagerOptions {
  readonly claude?: StructuredProviderRunner;
  readonly codex?: StructuredProviderRunner;
  readonly opencode?: StructuredProviderRunner;
  readonly spawn?: RunnerSpawnFn;
  readonly now?: () => number;
}

export class StructuredRunnerManager {
  private readonly runners: Record<StructuredHarness, StructuredProviderRunner>;
  private readonly sessionHarness = new Map<string, StructuredHarness>();

  constructor(options?: StructuredRunnerManagerOptions) {
    this.runners = {
      claude:
        options?.claude ??
        new ClaudeStructuredRunner({
          ...(options?.spawn ? { spawn: options.spawn } : {}),
          ...(options?.now ? { now: options.now } : {}),
        }),
      codex:
        options?.codex ??
        new CodexAppServerRunner({
          ...(options?.spawn ? { spawn: options.spawn } : {}),
          ...(options?.now ? { now: options.now } : {}),
        }),
      opencode:
        options?.opencode ??
        new OpenCodeStructuredRunner({
          ...(options?.spawn ? { spawn: options.spawn } : {}),
          ...(options?.now ? { now: options.now } : {}),
        }),
    };
  }

  getRunner(harness: StructuredHarness): StructuredProviderRunner {
    return this.runners[harness];
  }

  async startTurn(
    harness: StructuredHarness,
    input: StructuredTurnStartInput,
    onEvent: StructuredRunnerEventSink,
  ): Promise<StructuredTurnCompletion> {
    this.sessionHarness.set(input.sessionId, harness);
    try {
      return await this.runners[harness].startTurn(input, onEvent);
    } finally {
      if (this.sessionHarness.get(input.sessionId) === harness) {
        this.sessionHarness.delete(input.sessionId);
      }
    }
  }

  async interrupt(sessionId: string): Promise<boolean> {
    const activeHarness = this.sessionHarness.get(sessionId);
    if (activeHarness) {
      return this.runners[activeHarness].interrupt(sessionId);
    }
    for (const runner of Object.values(this.runners)) {
      if (await runner.interrupt(sessionId)) return true;
    }
    return false;
  }

  async resolveApproval(
    requestId: string,
    response: StructuredApprovalResponse,
  ): Promise<boolean> {
    for (const runner of Object.values(this.runners)) {
      if (await runner.resolveApproval(requestId, response)) return true;
    }
    return false;
  }

  async revertThread(
    harness: StructuredHarness,
    input: {
      readonly sessionId: string;
      readonly nativeThreadId: string;
      readonly beforeTurnId: string;
      readonly cwd: string;
      readonly env?: Record<string, string>;
    },
  ): Promise<void> {
    const runner = this.runners[harness];
    if (!runner.revertThread) {
      throw new Error(`Structured runner "${harness}" does not support thread/revert`);
    }
    await runner.revertThread(input);
  }

  async injectItems(
    harness: StructuredHarness,
    input: {
      readonly sessionId: string;
      readonly nativeThreadId: string;
      readonly items: readonly CodexInjectMessageItem[];
      readonly cwd: string;
      readonly env?: Record<string, string>;
    },
  ): Promise<void> {
    const runner = this.runners[harness];
    if (!runner.injectItems) {
      throw new Error(`Structured runner "${harness}" does not support thread/inject_items`);
    }
    await runner.injectItems(input);
  }

  async dispose(): Promise<void> {
    this.sessionHarness.clear();
    await Promise.all(Object.values(this.runners).map((runner) => runner.dispose()));
  }
}
