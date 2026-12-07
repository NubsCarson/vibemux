import { randomUUID } from "node:crypto";
import {
  scrubSecrets,
  validApprovalResponse,
  type ApprovalDecision as CoreApprovalDecision,
  type ValidApprovalResponse,
} from "@vibemux/core";
import { DaemonError } from "./types.vibe";

export type ApprovalSource = "structured" | "osc7501" | "pty_heuristic";
export type ApprovalKind = "permission" | "question" | "auth";
export type ApprovalDecision = "approve" | "deny" | "answer";

export interface PendingApprovalRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly source: ApprovalSource;
  readonly kind: ApprovalKind;
  readonly title: string;
  readonly message: string;
  readonly toolName?: string;
  readonly commandPreview?: string;
  readonly options?: readonly string[];
  readonly requestId?: string;
  readonly createdAt: number;
}

export interface RegisterApprovalInput {
  readonly id?: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly source: ApprovalSource;
  readonly kind: ApprovalKind;
  readonly title: string;
  readonly message: string;
  readonly toolName?: string;
  readonly commandPreview?: string;
  readonly options?: readonly string[];
  readonly requestId?: string;
  readonly createdAt?: number;
}

export interface ApprovalRespondInput {
  readonly approvalId?: string;
  readonly decision: ApprovalDecision;
  readonly feedback?: string;
  readonly answers?: Readonly<Record<string, string>>;
}

export interface ApprovalRespondResult {
  readonly ok: true;
  readonly sessionId: string;
  readonly approvalId: string | null;
  readonly decision: ApprovalDecision;
  readonly dispatchedTo: "structured" | "pty" | "status_only";
  readonly resolved: true;
}

export function parseApprovalDecision(raw: unknown): ApprovalDecision | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  if (lower === "approve" || lower === "allow" || lower === "accept" || lower === "accept_for_session") {
    return "approve";
  }
  if (lower === "deny" || lower === "decline" || lower === "reject" || lower === "cancel") {
    return "deny";
  }
  if (lower === "answer" || lower === "reply" || lower === "submit") {
    return "answer";
  }
  return null;
}

const DECISION_TO_CORE: Readonly<Record<ApprovalDecision, CoreApprovalDecision>> = {
  approve: "ApproveAction",
  deny: "DenyAction",
  answer: "AnswerPrompt",
};

export function validateApprovalResponsePayload(input: {
  readonly approvalId?: string | null;
  readonly decision: ApprovalDecision;
  readonly feedback?: string;
}): ValidApprovalResponse {
  const hasFeedback = typeof input.feedback === "string" && input.feedback.trim().length > 0;
  const resolvedApprovalId =
    input.approvalId !== undefined && input.approvalId !== null && input.approvalId.trim().length > 0 ? 1 : 0;
  const candidate = {
    approvalId: resolvedApprovalId,
    decision: DECISION_TO_CORE[input.decision],
    hasFeedback,
  };
  if (!validApprovalResponse(candidate)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_APPROVAL_RESPONSE",
      message:
        input.decision === "approve" && hasFeedback
          ? "Approve decision must not carry feedback text"
          : "Approval response requires a valid pending approval ID",
    });
  }
  return candidate;
}

export function formatPtyApprovalInput(decision: ApprovalDecision, feedback?: string): string {
  const trimmed = feedback?.trim() ?? "";
  if (decision === "answer") {
    return trimmed.length > 0 ? `${trimmed}\n` : "\n";
  }
  if (decision === "approve") {
    return trimmed.length > 0 ? `${trimmed}\n` : "y\n";
  }
  return trimmed.length > 0 ? `${trimmed}\n` : "n\n";
}

export class ApprovalRegistry {
  private readonly pending = new Map<string, PendingApprovalRecord>();
  private readonly now: () => number;

  constructor(options?: { readonly now?: () => number }) {
    this.now = options?.now ?? (() => Date.now());
  }

  register(input: RegisterApprovalInput): PendingApprovalRecord {
    const id = input.id?.trim() || input.requestId?.trim() || `apr_${randomUUID().slice(0, 12)}`;
    const record: PendingApprovalRecord = {
      id,
      sessionId: input.sessionId,
      projectId: input.projectId,
      source: input.source,
      kind: input.kind,
      title: scrubSecrets(input.title).slice(0, 256) || defaultTitleForKind(input.kind),
      message: scrubSecrets(input.message).slice(0, 1024),
      ...(input.toolName !== undefined && input.toolName.length > 0
        ? { toolName: scrubSecrets(input.toolName).slice(0, 128) }
        : {}),
      ...(input.commandPreview !== undefined && input.commandPreview.length > 0
        ? { commandPreview: scrubSecrets(input.commandPreview).slice(0, 512) }
        : {}),
      ...(input.options !== undefined && input.options.length > 0
        ? { options: input.options.map((o) => scrubSecrets(o).slice(0, 256)) }
        : {}),
      ...(input.requestId !== undefined && input.requestId.length > 0
        ? { requestId: input.requestId }
        : {}),
      createdAt: input.createdAt ?? this.now(),
    };
    this.pending.set(id, record);
    return record;
  }

  upsertSessionStatusApproval(input: {
    readonly sessionId: string;
    readonly projectId: string;
    readonly source: "osc7501" | "pty_heuristic";
    readonly kind: ApprovalKind;
    readonly title: string;
    readonly message: string;
  }): PendingApprovalRecord {
    for (const existing of this.pending.values()) {
      if (existing.sessionId === input.sessionId && existing.source === input.source) {
        const updated: PendingApprovalRecord = {
          ...existing,
          kind: input.kind,
          title: scrubSecrets(input.title).slice(0, 256) || defaultTitleForKind(input.kind),
          message: scrubSecrets(input.message).slice(0, 1024),
        };
        this.pending.set(existing.id, updated);
        return updated;
      }
    }
    return this.register(input);
  }

  list(sessionId?: string): readonly PendingApprovalRecord[] {
    const items: PendingApprovalRecord[] = [];
    for (const record of this.pending.values()) {
      if (sessionId !== undefined && record.sessionId !== sessionId) continue;
      items.push(record);
    }
    items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    return items;
  }

  get(id: string): PendingApprovalRecord | null {
    return this.pending.get(id) ?? null;
  }

  findForSession(sessionId: string, approvalId?: string): PendingApprovalRecord | null {
    if (approvalId) {
      const direct = this.pending.get(approvalId);
      if (direct && direct.sessionId === sessionId) return direct;
      for (const rec of this.pending.values()) {
        if (rec.sessionId === sessionId && rec.requestId === approvalId) {
          return rec;
        }
      }
      return null;
    }
    const list = this.list(sessionId);
    return list[0] ?? null;
  }

  resolve(id: string): PendingApprovalRecord | null {
    const existing = this.pending.get(id);
    if (!existing) return null;
    this.pending.delete(id);
    return existing;
  }

  resolveByRequestId(requestId: string): PendingApprovalRecord | null {
    for (const [id, rec] of this.pending.entries()) {
      if (rec.requestId === requestId || id === requestId) {
        this.pending.delete(id);
        return rec;
      }
    }
    return null;
  }

  clearForSession(sessionId: string, source?: ApprovalSource): number {
    let removed = 0;
    for (const [id, rec] of [...this.pending.entries()]) {
      if (rec.sessionId !== sessionId) continue;
      if (source !== undefined && rec.source !== source) continue;
      this.pending.delete(id);
      removed += 1;
    }
    return removed;
  }

  clear(): void {
    this.pending.clear();
  }
}

function defaultTitleForKind(kind: ApprovalKind): string {
  switch (kind) {
    case "permission":
      return "Permission required";
    case "question":
      return "User input requested";
    case "auth":
      return "Authentication required";
  }
}
