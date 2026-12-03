import path from "node:path";
import {
  MAX_ATTACHMENT_BYTES,
  parseAttachmentMimeType,
  type AttachmentMimeType,
  type AttachmentRecord,
} from "@vibemux/daemon";
import {
  buildAuthHeaders,
  buildDaemonHttpError,
  daemonErrorResult,
  parseDaemonJsonBody,
  readRegularFileSafe,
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
      const bytes = readRegularFileSafe(filePath, {
        label: "Attachment file",
        maxBytes: MAX_ATTACHMENT_BYTES,
      });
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
      const parsed = await parseDaemonJsonBody(response);
      if (!response.ok) {
        throw buildDaemonHttpError(
          response.status,
          parsed,
          `Attachment upload failed with HTTP ${String(response.status)}`,
        );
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
