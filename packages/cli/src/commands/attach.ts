import fs from "node:fs";
import path from "node:path";
import {
  MAX_ATTACHMENT_BYTES,
  parseAttachmentMimeType,
  type AttachmentMimeType,
  type AttachmentRecord,
} from "@vibemux/daemon";
import {
  DaemonHttpError,
  buildAuthHeaders,
  daemonErrorResult,
  lstatIfPresent,
  resolveDaemonUrl,
} from "../client.ts";
import { defineCommand } from "../runner.ts";

const ATTACH_TIMEOUT_MS = 30_000;

const EXTENSION_MIMES: Readonly<Record<string, AttachmentMimeType>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".md": "text/plain",
  ".csv": "text/plain",
};

interface AttachmentUploadResponse {
  readonly ok: true;
  readonly attachment: AttachmentRecord;
}

function readRegularAttachmentFile(filePath: string): Buffer {
  const resolved = path.resolve(filePath);
  const stat = lstatIfPresent(resolved);
  if (!stat) {
    throw new Error(`Attachment file not found: ${resolved}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Refusing symlink or non-regular attachment file: ${resolved}`);
  }
  if (stat.size === 0) {
    throw new Error(`Attachment file is empty: ${resolved}`);
  }
  if (stat.size > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Attachment file exceeds ${String(MAX_ATTACHMENT_BYTES)} bytes (${String(stat.size)} bytes).`);
  }
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new Error(`Refusing non-regular attachment file: ${resolved}`);
    }
    if (fdStat.size === 0) {
      throw new Error(`Attachment file is empty: ${resolved}`);
    }
    if (fdStat.size > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment file exceeds ${String(MAX_ATTACHMENT_BYTES)} bytes (${String(fdStat.size)} bytes).`);
    }
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export const attachCommand = defineCommand({
  name: "attach",
  summary: "Upload an image or file attachment into a vibemux session for prompt context",
  usage: "pnpm cli attach <sessionId> <filePath> [--mime <mimeType>] [--filename <name>] [--url <url>] [--json]",
  flags: {
    mime: { kind: "string", description: "Explicit MIME type (image/png|image/jpeg|image/webp|image/gif|application/pdf|text/plain)" },
    filename: { kind: "string", description: "Override attachment filename" },
    url: { kind: "string", description: "Explicit daemon base URL" },
    token: { kind: "string", description: "Explicit Bearer token override" },
  },
  run: async ({ flags, positionals }) => {
    const sessionId = positionals[0]?.trim() ?? "";
    const filePath = positionals[1]?.trim() ?? "";
    if (sessionId.length === 0 || filePath.length === 0) {
      return {
        ok: false,
        message: "Usage: pnpm cli attach <sessionId> <filePath> [--mime <mimeType>] [--filename <name>] [--json]",
        exitCode: 2,
      };
    }

    const explicitMime = flags.mime !== undefined ? parseAttachmentMimeType(flags.mime) : undefined;
    if (flags.mime !== undefined && explicitMime === undefined) {
      return {
        ok: false,
        message: `Unsupported --mime "${flags.mime}". Expected image/png, image/jpeg, image/webp, image/gif, application/pdf, or text/plain.`,
        exitCode: 2,
      };
    }
    const inferredMime = EXTENSION_MIMES[path.extname(filePath).toLowerCase()];
    const mimeType = explicitMime ?? inferredMime;
    if (mimeType === undefined) {
      return {
        ok: false,
        message: `Cannot infer supported MIME type for "${path.basename(filePath)}". Pass --mime (image/png|image/jpeg|image/webp|image/gif|application/pdf|text/plain).`,
        exitCode: 2,
      };
    }

    try {
      const bytes = readRegularAttachmentFile(filePath);
      const baseUrl = resolveDaemonUrl({ url: flags.url });
      const filename = flags.filename?.trim() || path.basename(filePath);
      const query = new URLSearchParams({ filename });
      const apiPath = `/api/sessions/${encodeURIComponent(sessionId)}/attachments?${query.toString()}`;
      const response = await fetch(`${baseUrl}${apiPath}`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": mimeType,
          ...buildAuthHeaders(flags.token, { baseUrl }),
        },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(ATTACH_TIMEOUT_MS),
      });
      const rawText = await response.text();
      let parsed: unknown;
      if (rawText.trim().length > 0) {
        try {
          parsed = JSON.parse(rawText) as unknown;
        } catch {
          parsed = { error: rawText.trim() };
        }
      }
      if (!response.ok) {
        const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
        const message =
          typeof record.error === "string" && record.error.trim().length > 0
            ? record.error
            : `Attachment upload failed with HTTP ${String(response.status)}`;
        const code = typeof record.code === "string" && record.code.length > 0 ? record.code : `HTTP_${String(response.status)}`;
        throw new DaemonHttpError(response.status, code, message, parsed);
      }
      const result = parsed as AttachmentUploadResponse;
      return {
        ok: true,
        data: result,
        lines: [
          `Attached ${result.attachment.filename} (${String(result.attachment.bytes)} B, ${result.attachment.mimeType}) to ${sessionId}: ${result.attachment.path}`,
        ],
      };
    } catch (error: unknown) {
      return daemonErrorResult(error);
    }
  },
});
