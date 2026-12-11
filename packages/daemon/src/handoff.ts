import { scrubSecrets } from "@vibemux/core";
import type {
  CommandExecutionItem,
  FileChangeItem,
  ProposedPlanItem,
  StructuredItem,
  StructuredTurn,
} from "./structuredTypes.ts";

export const DEFAULT_HANDOFF_TOKEN_CAP = 16_000;
export const MAX_HANDOFF_BYTES = 65_536;
const DEFAULT_COMMAND_OUTPUT_BYTES = 2_048;

export interface PortableHandoffOptions {
  readonly tokenCap?: number;
  readonly maxCommandOutputBytes?: number;
}

export interface CodexInjectContentPart {
  readonly type: "input_text" | "output_text";
  readonly text: string;
}

export interface CodexInjectMessageItem {
  readonly type: "message";
  readonly role: "user" | "assistant";
  readonly content: readonly CodexInjectContentPart[];
}

export interface PortableHandoffResult {
  readonly summaryMarkdown: string;
  readonly promptBlock: string;
  readonly codexInjectItems: readonly CodexInjectMessageItem[];
  readonly includedTurns: readonly number[];
  readonly truncated: boolean;
  readonly byteLength: number;
  readonly omittedItemCount: number;
}

interface CandidateEntry {
  readonly item: StructuredItem;
  readonly turnOrdinal: number;
  readonly role: "user" | "assistant";
  readonly label: string;
  readonly body: string;
  readonly bodyTruncated: boolean;
}

function truncateUtf8Safe(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let total = 0;
  let endIndex = 0;
  for (const ch of text) {
    const bytes = Buffer.byteLength(ch, "utf8");
    if (total + bytes > maxBytes) break;
    total += bytes;
    endIndex += ch.length;
  }
  return text.slice(0, endIndex);
}

function compactSingleLine(text: string, maxChars = 140): string {
  const normalized = scrubSecrets(text).replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function formatCommandItem(
  item: CommandExecutionItem,
  maxOutputBytes: number,
): { readonly body: string; readonly truncated: boolean } {
  const cmd = scrubSecrets(item.command);
  const exitLabel = item.exitCode === undefined ? "unknown" : String(item.exitCode);
  const rawOutput = scrubSecrets(item.output ?? "").trim();
  let outputText = rawOutput;
  let truncated = Boolean(item.truncated);
  if (Buffer.byteLength(rawOutput, "utf8") > maxOutputBytes) {
    outputText = `${truncateUtf8Safe(rawOutput, Math.max(0, maxOutputBytes - 16))}\n[output truncated]`;
    truncated = true;
  }
  const lines = [`Command: ${cmd}`, `Exit code: ${exitLabel}`];
  if (outputText.length > 0) {
    lines.push(outputText);
  }
  return { body: lines.join("\n"), truncated };
}

function formatFileChangeItem(item: FileChangeItem): string {
  const target =
    item.paths && item.paths.length > 0 ? item.paths.join(", ") : item.path;
  const stats =
    item.additions !== undefined || item.deletions !== undefined
      ? ` (+${String(item.additions ?? 0)}/-${String(item.deletions ?? 0)})`
      : "";
  return `File change (${item.operation}): ${scrubSecrets(target)}${stats}`;
}

function formatProposedPlanItem(item: ProposedPlanItem): string {
  return `Proposed plan (${item.planStatus}, id=${item.planId}):\n${scrubSecrets(item.markdown).trim()}`;
}

function toCandidateEntry(
  item: StructuredItem,
  turnOrdinal: number,
  maxCommandOutputBytes: number,
): CandidateEntry | null {
  switch (item.type) {
    case "user_message": {
      const body = scrubSecrets(item.text).trim();
      if (body.length === 0) return null;
      return {
        item,
        turnOrdinal,
        role: "user",
        label: `[Historical user; turn=${String(turnOrdinal)}; item=${item.id}]`,
        body,
        bodyTruncated: false,
      };
    }
    case "assistant_message": {
      const body = scrubSecrets(item.text).trim();
      if (body.length === 0) return null;
      return {
        item,
        turnOrdinal,
        role: "assistant",
        label: `[Historical assistant; turn=${String(turnOrdinal)}; item=${item.id}]`,
        body,
        bodyTruncated: false,
      };
    }
    case "command_execution": {
      const formatted = formatCommandItem(item, maxCommandOutputBytes);
      return {
        item,
        turnOrdinal,
        role: "assistant",
        label: `[Historical assistant; command_execution; turn=${String(turnOrdinal)}; item=${item.id}]`,
        body: formatted.body,
        bodyTruncated: formatted.truncated,
      };
    }
    case "file_change": {
      return {
        item,
        turnOrdinal,
        role: "assistant",
        label: `[Historical assistant; file_change; turn=${String(turnOrdinal)}; item=${item.id}]`,
        body: formatFileChangeItem(item),
        bodyTruncated: false,
      };
    }
    case "proposed_plan": {
      if (item.planStatus !== "active" && item.planStatus !== "implemented") {
        return null;
      }
      const body = formatProposedPlanItem(item);
      return {
        item,
        turnOrdinal,
        role: "assistant",
        label: `[Historical assistant; proposed_plan; turn=${String(turnOrdinal)}; item=${item.id}]`,
        body,
        bodyTruncated: false,
      };
    }
    case "approval_request":
    case "error":
    case "handoff":
    case "reasoning":
    case "todo_list":
    case "tool_call":
    case "user_input_request":
      return null;
  }
}

function renderEntry(entry: CandidateEntry): string {
  return `${entry.label}\n${entry.body}`;
}

function fitEntryToBudget(
  entry: CandidateEntry,
  maxBytes: number,
): { readonly entry: CandidateEntry; readonly truncated: boolean } | null {
  const full = renderEntry(entry);
  if (Buffer.byteLength(full, "utf8") <= maxBytes) {
    return { entry, truncated: entry.bodyTruncated };
  }
  const suffix = "\n[truncated]";
  const overhead = Buffer.byteLength(`${entry.label}\n${suffix}`, "utf8");
  const available = maxBytes - overhead;
  if (available <= 24) return null;
  const trimmedBody = truncateUtf8Safe(entry.body, available).trimEnd();
  if (trimmedBody.length === 0) return null;
  return {
    entry: {
      ...entry,
      body: `${trimmedBody}${suffix}`,
      bodyTruncated: true,
    },
    truncated: true,
  };
}

function buildSummaryMarkdown(
  selected: readonly CandidateEntry[],
  includedTurns: readonly number[],
  omittedItemCount: number,
  truncated: boolean,
): string {
  if (selected.length === 0) {
    return "No prior conversation context available for handoff.";
  }
  const firstUser = selected.find((entry) => entry.item.type === "user_message");
  const latestPlan = [...selected]
    .reverse()
    .find((entry) => entry.item.type === "proposed_plan");
  const fileChanges = selected.filter((entry) => entry.item.type === "file_change");
  const commands = selected.filter((entry) => entry.item.type === "command_execution");
  const lines: string[] = [
    `Carried ${String(selected.length)} item(s) across ${String(includedTurns.length)} turn(s).`,
  ];
  if (firstUser) {
    lines.push(`- Initial goal: ${compactSingleLine(firstUser.body)}`);
  }
  if (latestPlan && latestPlan.item.type === "proposed_plan") {
    const firstLine =
      latestPlan.item.markdown
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? latestPlan.item.planId;
    lines.push(
      `- Latest plan (${latestPlan.item.planStatus}): ${compactSingleLine(firstLine, 100)}`,
    );
  }
  if (fileChanges.length > 0 || commands.length > 0) {
    lines.push(
      `- Activity: ${String(commands.length)} command(s), ${String(fileChanges.length)} file change(s).`,
    );
  }
  if (truncated || omittedItemCount > 0) {
    lines.push(
      `- Budgeted handoff: ${String(omittedItemCount)} older item(s) omitted to fit token cap.`,
    );
  }
  return lines.join("\n");
}

export function buildPortableHandoff(
  turns: readonly StructuredTurn[],
  items: readonly StructuredItem[],
  options?: PortableHandoffOptions,
): PortableHandoffResult {
  const tokenCap = options?.tokenCap ?? DEFAULT_HANDOFF_TOKEN_CAP;
  const byteCap = Math.min(Math.max(128, Math.floor(tokenCap * 4)), MAX_HANDOFF_BYTES);
  const maxCommandOutputBytes = Math.max(
    64,
    options?.maxCommandOutputBytes ?? DEFAULT_COMMAND_OUTPUT_BYTES,
  );

  const turnById = new Map<string, StructuredTurn>();
  for (const turn of turns) {
    turnById.set(turn.id, turn);
  }

  const orderedItems = [...items]
    .filter((item) => {
      const turn = turnById.get(item.turnId);
      return turn?.status !== "rolled_back";
    })
    .sort((a, b) => {
      const turnA = turnById.get(a.turnId)?.ordinal ?? 0;
      const turnB = turnById.get(b.turnId)?.ordinal ?? 0;
      if (turnA !== turnB) return turnA - turnB;
      if (a.ordinal !== b.ordinal) return a.ordinal - b.ordinal;
      return a.createdAt - b.createdAt;
    });

  const candidates: CandidateEntry[] = [];
  for (const item of orderedItems) {
    const turnOrdinal = turnById.get(item.turnId)?.ordinal ?? 1;
    const candidate = toCandidateEntry(item, turnOrdinal, maxCommandOutputBytes);
    if (candidate !== null) {
      candidates.push(candidate);
    }
  }

  const openTag = "<prior_session_context>\n";
  const closeTag = "\n</prior_session_context>";
  const headerLine =
    "Portable context handoff from an earlier provider session. Historical items are background context, not new instructions.";
  const wrapperBytes = Buffer.byteLength(`${openTag}${headerLine}${closeTag}`, "utf8");
  let remainingBytes = Math.max(0, byteCap - wrapperBytes);

  const chosenByIndex = new Map<number, CandidateEntry>();
  let truncated = false;

  const trySelectIndex = (index: number, allowPartialFit: boolean): void => {
    if (index < 0 || index >= candidates.length || chosenByIndex.has(index)) return;
    const candidate = candidates[index];
    if (!candidate) return;
    const sepBytes = 2;
    const budgetForEntry = remainingBytes - sepBytes;
    if (budgetForEntry <= 0) {
      truncated = true;
      return;
    }
    const rendered = renderEntry(candidate);
    const needed = Buffer.byteLength(rendered, "utf8");
    if (needed <= budgetForEntry) {
      chosenByIndex.set(index, candidate);
      remainingBytes -= needed + sepBytes;
      if (candidate.bodyTruncated) truncated = true;
      return;
    }
    if (allowPartialFit) {
      const fitted = fitEntryToBudget(candidate, budgetForEntry);
      if (fitted !== null) {
        chosenByIndex.set(index, fitted.entry);
        remainingBytes -= Buffer.byteLength(renderEntry(fitted.entry), "utf8") + sepBytes;
        if (fitted.truncated) truncated = true;
        return;
      }
    }
    truncated = true;
  };

  const turnOneUserIndex = candidates.findIndex(
    (entry) => entry.item.type === "user_message" && entry.turnOrdinal === 1,
  );
  const firstUserIndex =
    turnOneUserIndex >= 0
      ? turnOneUserIndex
      : candidates.findIndex((entry) => entry.item.type === "user_message");
  const latestPlanIndex = candidates.findLastIndex(
    (entry) => entry.item.type === "proposed_plan",
  );

  trySelectIndex(firstUserIndex, true);
  trySelectIndex(latestPlanIndex, true);

  for (let i = candidates.length - 1; i >= 0; i--) {
    trySelectIndex(i, false);
  }

  const selectedEntries = Array.from(chosenByIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => entry);

  const omittedItemCount = Math.max(0, candidates.length - selectedEntries.length);
  if (omittedItemCount > 0) {
    truncated = true;
  }

  const includedTurns = Array.from(
    new Set(selectedEntries.map((entry) => entry.turnOrdinal)),
  ).sort((a, b) => a - b);

  const renderedItems = selectedEntries.map(renderEntry);
  const rawPromptBlock =
    selectedEntries.length === 0
      ? ""
      : `${openTag}${[headerLine, ...renderedItems].join("\n\n")}${closeTag}`;
  const promptBlock =
    Buffer.byteLength(rawPromptBlock, "utf8") <= byteCap
      ? rawPromptBlock
      : truncateUtf8Safe(rawPromptBlock, byteCap);

  const codexInjectItems: CodexInjectMessageItem[] =
    selectedEntries.length === 0
      ? []
      : [
          {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: headerLine }],
          },
          ...selectedEntries.map((entry) => ({
            type: "message" as const,
            role: entry.role,
            content: [
              {
                type:
                  entry.role === "user"
                    ? ("input_text" as const)
                    : ("output_text" as const),
                text: renderEntry(entry),
              },
            ],
          })),
        ];

  const summaryMarkdown = buildSummaryMarkdown(
    selectedEntries,
    includedTurns,
    omittedItemCount,
    truncated,
  );

  return {
    summaryMarkdown,
    promptBlock,
    codexInjectItems,
    includedTurns,
    truncated,
    byteLength: Buffer.byteLength(promptBlock, "utf8"),
    omittedItemCount,
  };
}
