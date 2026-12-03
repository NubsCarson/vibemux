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
  readSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { isValidEntityId } from "@vibemux/core";
import { DaemonError } from "./types.vibe";
import { assertRealpathContained } from "./worktrees.ts";

export const MAX_IMAGE_ATTACHMENT_BYTES = 12 * 1024 * 1024;
export const MAX_VIDEO_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_AUDIO_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_FILE_ATTACHMENT_BYTES = 12 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = MAX_IMAGE_ATTACHMENT_BYTES;
export const MAX_ANY_ATTACHMENT_BYTES = MAX_VIDEO_ATTACHMENT_BYTES;
export const MAX_ATTACHMENT_JSON_BYTES = 70 * 1024 * 1024;

export type AttachmentKind = "image" | "video" | "audio" | "file";

export type AttachmentMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif"
  | "image/heic"
  | "video/mp4"
  | "video/quicktime"
  | "video/webm"
  | "audio/mpeg"
  | "audio/mp4"
  | "audio/wav"
  | "audio/x-m4a"
  | "application/pdf"
  | "text/plain"
  | "text/markdown"
  | "text/csv"
  | "application/json";

export interface AttachmentRecord {
  readonly id: string;
  readonly sessionId: string;
  readonly filename: string;
  readonly mimeType: AttachmentMimeType;
  readonly kind: AttachmentKind;
  readonly bytes: number;
  readonly path: string;
  readonly url: string;
  readonly createdAt: number;
}

export type ParsedByteRange =
  | { readonly kind: "none" }
  | { readonly kind: "range"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" };

export interface AttachmentRangeReadResult {
  readonly status: 200 | 206 | 416;
  readonly totalBytes: number;
  readonly start?: number;
  readonly end?: number;
  readonly data: Buffer;
}

export const ALLOWED_ATTACHMENT_MIME_TYPES: readonly AttachmentMimeType[] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/heic",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "audio/mpeg",
  "audio/mp4",
  "audio/wav",
  "audio/x-m4a",
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
];

const MIME_KIND_MAP: Readonly<Record<AttachmentMimeType, AttachmentKind>> = {
  "image/png": "image",
  "image/jpeg": "image",
  "image/webp": "image",
  "image/gif": "image",
  "image/heic": "image",
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/wav": "audio",
  "audio/x-m4a": "audio",
  "application/pdf": "file",
  "text/plain": "file",
  "text/markdown": "file",
  "text/csv": "file",
  "application/json": "file",
};

const KIND_MAX_BYTES_MAP: Readonly<Record<AttachmentKind, number>> = {
  image: MAX_IMAGE_ATTACHMENT_BYTES,
  video: MAX_VIDEO_ATTACHMENT_BYTES,
  audio: MAX_AUDIO_ATTACHMENT_BYTES,
  file: MAX_FILE_ATTACHMENT_BYTES,
};

const MIME_EXTENSIONS: Readonly<Record<AttachmentMimeType, readonly string[]>> = {
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "image/gif": ["gif"],
  "image/heic": ["heic", "heif"],
  "video/mp4": ["mp4", "m4v"],
  "video/quicktime": ["mov"],
  "video/webm": ["webm"],
  "audio/mpeg": ["mp3"],
  "audio/mp4": ["m4a", "mp4"],
  "audio/wav": ["wav"],
  "audio/x-m4a": ["m4a"],
  "application/pdf": ["pdf"],
  "text/plain": ["txt", "log", "md", "csv"],
  "text/markdown": ["md", "markdown"],
  "text/csv": ["csv"],
  "application/json": ["json"],
};

const ATTACHMENT_ID_RE = /^att-[a-f0-9]{12}$/;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseAttachmentMimeType(raw: string | undefined): AttachmentMimeType | undefined {
  if (typeof raw !== "string") return undefined;
  const base = (raw.split(";")[0] ?? "").trim().toLowerCase();
  if (Object.hasOwn(MIME_KIND_MAP, base)) {
    return base as AttachmentMimeType;
  }
  return undefined;
}

export function getAttachmentKind(mimeType: AttachmentMimeType): AttachmentKind {
  return MIME_KIND_MAP[mimeType];
}

export function getMaxAttachmentBytes(mimeType: AttachmentMimeType): number {
  return KIND_MAX_BYTES_MAP[MIME_KIND_MAP[mimeType]];
}

export function parseByteRangeHeader(header: string | undefined, totalBytes: number): ParsedByteRange {
  if (typeof header !== "string") return { kind: "none" };
  const trimmed = header.trim();
  if (trimmed.length === 0) return { kind: "none" };
  if (!/^bytes=/i.test(trimmed)) return { kind: "none" };
  const spec = trimmed.slice(6).trim();
  if (spec.length === 0) return { kind: "unsatisfiable" };
  if (spec.includes(",")) return { kind: "none" };
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { kind: "unsatisfiable" };
  const startRaw = match[1] ?? "";
  const endRaw = match[2] ?? "";
  if (startRaw.length === 0 && endRaw.length === 0) return { kind: "unsatisfiable" };
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) return { kind: "unsatisfiable" };

  if (startRaw.length === 0) {
    const suffix = Number(endRaw);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    const start = Math.max(0, totalBytes - suffix);
    return { kind: "range", start, end: totalBytes - 1 };
  }

  const start = Number(startRaw);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalBytes) {
    return { kind: "unsatisfiable" };
  }
  if (endRaw.length === 0) {
    return { kind: "range", start, end: totalBytes - 1 };
  }
  const parsedEnd = Number(endRaw);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
    return { kind: "unsatisfiable" };
  }
  return { kind: "range", start, end: Math.min(parsedEnd, totalBytes - 1) };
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

export function decodeAttachmentBase64(raw: string, maxBytes = MAX_ATTACHMENT_BYTES): Buffer {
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
  if (estimatedBytes > maxBytes) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(maxBytes)} bytes`,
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
  if (decoded.length > maxBytes) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(maxBytes)} bytes`,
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
  const maxBytes = getMaxAttachmentBytes(input.mimeType);
  if (input.data.length === 0) {
    throw new DaemonError({
      status: 400,
      code: "EMPTY_ATTACHMENT",
      message: "Attachment payload must not be empty",
    });
  }
  if (input.data.length > maxBytes) {
    throw new DaemonError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: `Attachment exceeds maximum size of ${String(maxBytes)} bytes`,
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
    kind: getAttachmentKind(input.mimeType),
    bytes: input.data.length,
    path: canonicalFile,
    url: `/api/sessions/${encodeURIComponent(safeSessionId)}/attachments/${encodeURIComponent(id)}`,
    createdAt,
  };
}

function openVerifiedAttachmentFd(dataDir: string, record: AttachmentRecord): { readonly fd: number; readonly size: number } {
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
  let fdStat: ReturnType<typeof fstatSync>;
  try {
    fdStat = fstatSync(fd);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  const maxBytes = getMaxAttachmentBytes(record.mimeType);
  if (!fdStat.isFile() || fdStat.size > maxBytes) {
    closeSync(fd);
    throw new DaemonError({
      status: 403,
      code: "ATTACHMENT_PATH_FORBIDDEN",
      message: "Attachment file failed size or regular-file check",
    });
  }
  return { fd, size: fdStat.size };
}

function readFdRange(fd: number, start: number, length: number): Buffer {
  const out = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const bytesRead = readSync(fd, out, offset, length - offset, start + offset);
    if (bytesRead <= 0) break;
    offset += bytesRead;
  }
  return offset === length ? out : out.subarray(0, offset);
}

export function readSessionAttachmentFile(dataDir: string, record: AttachmentRecord): Buffer {
  const { fd } = openVerifiedAttachmentFd(dataDir, record);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function readSessionAttachmentRange(
  dataDir: string,
  record: AttachmentRecord,
  rangeHeader: string | undefined,
  headOnly = false,
): AttachmentRangeReadResult {
  const { fd, size } = openVerifiedAttachmentFd(dataDir, record);
  try {
    const parsed = parseByteRangeHeader(rangeHeader, size);
    if (parsed.kind === "unsatisfiable") {
      return {
        status: 416,
        totalBytes: size,
        data: Buffer.alloc(0),
      };
    }
    if (parsed.kind === "range") {
      const length = parsed.end - parsed.start + 1;
      return {
        status: 206,
        totalBytes: size,
        start: parsed.start,
        end: parsed.end,
        data: headOnly ? Buffer.alloc(0) : readFdRange(fd, parsed.start, length),
      };
    }
    return {
      status: 200,
      totalBytes: size,
      data: headOnly ? Buffer.alloc(0) : readFileSync(fd),
    };
  } finally {
    closeSync(fd);
  }
}
