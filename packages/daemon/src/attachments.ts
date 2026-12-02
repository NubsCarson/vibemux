// spec/core/session.md, "Story: Manage one root chat per project with child sub-agents, OSC 7501 status, and archival"
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { isValidEntityId } from "@vibemux/core";
import { DaemonError } from "./types.vibe";
import { assertRealpathContained } from "./worktrees.ts";

export const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;
export const MAX_ATTACHMENT_JSON_BYTES = 16 * 1024 * 1024;

export type AttachmentMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif"
  | "application/pdf"
  | "text/plain";

export interface AttachmentRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly filename: string;
  readonly mimeType: AttachmentMimeType;
  readonly bytes: number;
  readonly path: string;
  readonly url: string;
  readonly createdAt: number;
}

export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly AttachmentMimeType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
];

const MIME_EXTENSIONS: Readonly<Record<AttachmentMimeType, readonly string[]>> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt", "log", "md", "csv"],
};

const ATTACHMENT_ID_RE = /^att-[a-f0-9]{12}$/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseAttachmentMimeType(raw: string | undefined): AttachmentMimeType | undefined {
  if (typeof raw !== "string") return undefined;
  const base = (raw.split(";")[0] ?? "").trim().toLowerCase();
  if (
    base === "image/png" ||
    base === "image/jpeg" ||
    base === "image/webp" ||
    base === "image/gif" ||
    base === "application/pdf" ||
    base === "text/plain"
  ) {
    return base;
  }
  return undefined;
}

export function isValidAttachmentId(raw: string): boolean {
  return ATTACHMENT_ID_RE.test(raw);
}

export function assertSafeSessionSegment(sessionId: string): string {
  const trimmed = sessionId.trim();
  if (
    !isValidEntityId(trimmed) ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("..") ||
    trimmed.includes("/") ||
    trimmed.includes("\\")
  ) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_ID",
      message: `Invalid session ID: ${JSON.stringify(sessionId)}`,
    });
  }
  return trimmed;
}

export function sanitizeAttachmentFilename(raw: string | undefined, mimeType: AttachmentMimeType): string {
  const allowedExts = MIME_EXTENSIONS[mimeType];
  const defaultExt = allowedExts[0] ?? "bin";
  const normalized = (raw ?? "").replaceAll("\\", "/");
  const base = basename(normalized);
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+|[._-]+$/g, "");
  if (cleaned.length === 0) {
    return `attachment.${defaultExt}`;
  }
  const dotIdx = cleaned.lastIndexOf(".");
  let stem = dotIdx > 0 ? cleaned.slice(0, dotIdx) : cleaned;
  const rawExt = dotIdx > 0 ? cleaned.slice(dotIdx + 1).toLowerCase() : "";
  stem = stem.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^[_-]+|[_-]+$/g, "").slice(0, 64);
  if (stem.length === 0) {
    stem = "attachment";
  }
  const ext = allowedExts.includes(rawExt) ? rawExt : defaultExt;
  return `${stem}.${ext}`;
}

export function decodeAttachmentBase64(raw: string): Buffer {
  if (typeof raw !== "string") {
    throw new DaemonError({
      status: 400,
      code: "INVALID_ATTACHMENT_DATA",
      message: "dataBase64 must be a base64-encoded string",
    });
  }
  const strippedPrefix = raw.trim().replace(/^data:[^;,\s]+;base64,/i, "");
  const compact = strippedPrefix.replace(/\s+/g, "");
  if (compact.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_ATTACHMENT",
      message: "Attachment payload must not be empty",
    });
  }
  if (compact.length % 4 !== 0 || !STRICT_BASE64_RE.test(compact)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_ATTACHMENT_DATA",
      message: "Attachment dataBase64 contains invalid base64 characters",
    });
  }
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  const estimatedBytes = Math.floor((compact.length * 3) / 4) - padding;
  if (estimatedBytes > MAX_ATTACHMENT_BYTES) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(MAX_ATTACHMENT_BYTES)} bytes`,
    });
  }
  const decoded = Buffer.from(compact, "base64");
  if (decoded.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_ATTACHMENT",
      message: "Attachment payload must not be empty",
    });
  }
  if (decoded.length > MAX_ATTACHMENT_BYTES) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(MAX_ATTACHMENT_BYTES)} bytes`,
    });
  }
  return decoded;
}

export function assertContainedPath(targetPath: string, rootDir: string): string {
  try {
    return assertRealpathContained(targetPath, [rootDir]);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DaemonError({
      status: 400,
      code: "PATH_TRAVERSAL_REJECTED",
      message: detail,
    });
  }
}

function assertNonSymlinkDirectory(dirPath: string): void {
  const stat = lstatSync(dirPath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new DaemonError({
      status: 403,
      code: "ATTACHMENT_PATH_FORBIDDEN",
      message: "Attachment directory must be a non-symlink directory",
    });
  }
}

function ensureContainedSecureDir(dirPath: string, rootDir: string): string {
  const safePath = assertContainedPath(dirPath, rootDir);
  mkdirSync(safePath, { recursive: true, mode: 0o700 });
  assertNonSymlinkDirectory(safePath);
  chmodSync(safePath, 0o700);
  return realpathSync(safePath);
}

export interface SaveAttachmentInput {
  readonly dataDir: string;
  readonly sessionId: string;
  readonly filename?: string;
  readonly mimeType: AttachmentMimeType;
  readonly data: Buffer;
}

export function saveSessionAttachmentFile(input: SaveAttachmentInput): AttachmentRecord {
  const safeSessionId = assertSafeSessionSegment(input.sessionId);
  if (input.data.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_ATTACHMENT",
      message: "Attachment payload must not be empty",
    });
  }
  if (input.data.length > MAX_ATTACHMENT_BYTES) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(MAX_ATTACHMENT_BYTES)} bytes`,
    });
  }

  const canonicalDataDir = realpathSync(input.dataDir);
  const attachmentsRoot = ensureContainedSecureDir(join(canonicalDataDir, "attachments"), canonicalDataDir);
  const sessionDir = ensureContainedSecureDir(join(attachmentsRoot, safeSessionId), attachmentsRoot);

  const safeName = sanitizeAttachmentFilename(input.filename, input.mimeType);
  const id = `att-${randomBytes(6).toString("hex")}`;
  const candidatePath = join(sessionDir, `${id}-${safeName}`);
  const safeFilePath = assertContainedPath(candidatePath, sessionDir);

  const writeFlags =
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const fd = openSync(safeFilePath, writeFlags, 0o600);
  try {
    writeFileSync(fd, input.data);
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }

  const canonicalFile = assertContainedPath(realpathSync(safeFilePath), sessionDir);
  const createdAt = Date.now();
  return {
    id,
    sessionId: safeSessionId,
    filename: safeName,
    mimeType: input.mimeType,
    bytes: input.data.length,
    path: canonicalFile,
    url: `/api/sessions/${encodeURIComponent(safeSessionId)}/attachments/${encodeURIComponent(id)}`,
    createdAt,
  };
}

export function readSessionAttachmentFile(dataDir: string, record: AttachmentRecord): Buffer {
  const safeSessionId = assertSafeSessionSegment(record.sessionId);
  if (!isValidAttachmentId(record.id)) {
    throw new DaemonError({
      status: 400,
      code: "INVALID_ATTACHMENT_ID",
      message: `Invalid attachment ID: ${JSON.stringify(record.id)}`,
    });
  }
  const canonicalDataDir = realpathSync(dataDir);
  const attachmentsRoot = join(canonicalDataDir, "attachments");
  const sessionDir = join(attachmentsRoot, safeSessionId);
  try {
    assertNonSymlinkDirectory(attachmentsRoot);
    assertNonSymlinkDirectory(sessionDir);
  } catch (error: unknown) {
    if (error instanceof DaemonError) throw error;
    throw new DaemonError({
      status: 404,
      code: "ATTACHMENT_NOT_FOUND",
      message: `Attachment "${record.id}" not found`,
    });
  }

  const canonicalSessionDir = assertContainedPath(realpathSync(sessionDir), attachmentsRoot);
  const targetFile = assertContainedPath(record.path, canonicalSessionDir);
  let fileStat: ReturnType<typeof lstatSync>;
  try {
    fileStat = lstatSync(targetFile);
  } catch {
    throw new DaemonError({
      status: 404,
      code: "ATTACHMENT_NOT_FOUND",
      message: `Attachment "${record.id}" not found`,
    });
  }
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    throw new DaemonError({
      status: 403,
      code: "ATTACHMENT_PATH_FORBIDDEN",
      message: "Attachment path must be a regular non-symlink file",
    });
  }

  const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = openSync(targetFile, readFlags);
  } catch {
    throw new DaemonError({
      status: 404,
      code: "ATTACHMENT_NOT_FOUND",
      message: `Attachment "${record.id}" could not be opened`,
    });
  }
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile() || fdStat.size > MAX_ATTACHMENT_BYTES) {
      throw new DaemonError({
        status: 403,
        code: "ATTACHMENT_PATH_FORBIDDEN",
        message: "Attachment file failed size or regular-file check",
      });
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}
