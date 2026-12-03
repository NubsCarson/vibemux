// spec/app/index.md, "Story: Navigate Control Plane panels cleanly across desktop and mobile"
import { Button, Dialog, DialogClose, DialogContent, DialogTitle, Spinner, cn, focusRing } from "@repo/ui";
import {
  type AttachmentKind,
  type AttachmentRecord,
  formatAttachmentBytes,
  resolveAttachmentKind,
  resolveAttachmentMediaSrc,
} from "../types.ts";

function AttachmentKindIcon({ kind, className }: { readonly kind: AttachmentKind; readonly className?: string }) {
  if (kind === "video") {
    return (
      <svg
        aria-hidden
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
      >
        <rect x="2" y="3.5" width="8.5" height="9" rx="1.5" />
        <path d="m10.5 6.5 3.5-2v7l-3.5-2" />
      </svg>
    );
  }
  if (kind === "audio") {
    return (
      <svg
        aria-hidden
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
      >
        <path d="M2.5 6.5v3M5.25 4v8M8 2.5v11M10.75 4.5v7M13.5 6.5v3" />
      </svg>
    );
  }
  return (
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-3.5 shrink-0 text-muted-foreground", className)}
    >
      <path d="M4 2.25h5.25L12.5 5.5v8.25H4a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1Z" />
      <path d="M9 2.25v3.5h3.5" />
    </svg>
  );
}

export interface AttachmentLightboxDialogProps {
  readonly attachment: AttachmentRecord | null;
  readonly mediaSrc: string;
  readonly onClose: () => void;
}

export function AttachmentLightboxDialog({
  attachment,
  mediaSrc,
  onClose,
}: AttachmentLightboxDialogProps) {
  if (!attachment) return null;
  const kind = resolveAttachmentKind(attachment);

  return (
    <Dialog
      open={attachment !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-3xl gap-3 rounded-xl border-foreground/10 bg-popover/95 p-4 shadow-lg backdrop-blur-2xl">
        <div className="flex items-center justify-between gap-3 pr-8">
          <div className="flex min-w-0 flex-col gap-0.5">
            <DialogTitle className="truncate font-mono text-sm">{attachment.filename}</DialogTitle>
            <span className="font-mono text-xs text-muted-foreground">
              {attachment.mimeType} · {formatAttachmentBytes(attachment.bytes)}
            </span>
          </div>
          {mediaSrc ? (
            <a
              href={mediaSrc}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                focusRing,
                "inline-flex h-8 shrink-0 items-center rounded-full border border-foreground/15 bg-foreground/5 px-3 text-xs font-medium text-foreground transition-colors hover:bg-foreground/10",
              )}
            >
              Open ↗
            </a>
          ) : null}
        </div>

        <div className="flex max-h-[70dvh] items-center justify-center overflow-hidden rounded-lg border border-foreground/10 bg-background/80 p-2">
          {kind === "image" ? (
            <img
              src={mediaSrc}
              alt={attachment.filename}
              className="max-h-[66dvh] max-w-full rounded-md object-contain"
            />
          ) : kind === "video" ? (
            <video
              src={mediaSrc}
              controls
              playsInline
              className="max-h-[66dvh] max-w-full rounded-md bg-background"
            />
          ) : kind === "audio" ? (
            <div className="flex w-full max-w-md flex-col items-center gap-3 py-6">
              <AttachmentKindIcon kind="audio" className="size-8" />
              <audio src={mediaSrc} controls className="w-full" />
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <AttachmentKindIcon kind="file" className="size-8" />
              <p className="font-mono text-xs text-muted-foreground">{attachment.filename}</p>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="sm" className="min-h-9 rounded-full px-4 sm:h-7 sm:min-h-0">
              Done
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export interface ComposerAttachmentStripProps {
  readonly attachments: readonly AttachmentRecord[];
  readonly blobUrlById: Readonly<Record<string, string>>;
  readonly uploading: boolean;
  readonly onPreview: (attachment: AttachmentRecord) => void;
  readonly onRemove: (attachmentId: string) => void;
}

export function ComposerAttachmentStrip({
  attachments,
  blobUrlById,
  uploading,
  onPreview,
  onRemove,
}: ComposerAttachmentStripProps) {
  if (attachments.length === 0 && !uploading) return null;

  return (
    <ul aria-label="Attached files" className="mb-1.5 flex flex-wrap items-center gap-2">
      {attachments.map((att) => {
        const kind = resolveAttachmentKind(att);
        const mediaSrc = resolveAttachmentMediaSrc(att, blobUrlById);
        if (kind === "image" && mediaSrc) {
          return (
            <li
              key={att.id}
              className="group relative inline-flex items-center gap-2 rounded-lg border border-foreground/10 bg-foreground/5 p-1 pr-2 font-mono text-xs text-foreground"
            >
              <button
                type="button"
                aria-label={`Preview attachment ${att.filename}`}
                onClick={() => onPreview(att)}
                className={cn(
                  focusRing,
                  "flex items-center gap-2 rounded-md text-left transition-opacity hover:opacity-90",
                )}
              >
                <img
                  src={mediaSrc}
                  alt={att.filename}
                  className="size-11 shrink-0 rounded-md border border-foreground/10 bg-background object-cover"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="max-w-32 truncate text-xs text-foreground">{att.filename}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatAttachmentBytes(att.bytes)}
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label={`Remove attachment ${att.filename}`}
                onClick={() => onRemove(att.id)}
                className={cn(
                  focusRing,
                  "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-destructive",
                )}
              >
                ×
              </button>
            </li>
          );
        }

        return (
          <li
            key={att.id}
            className="inline-flex max-w-full items-center gap-2 rounded-lg border border-foreground/10 bg-foreground/5 py-1.5 pr-1.5 pl-2.5 font-mono text-xs text-foreground"
          >
            <button
              type="button"
              aria-label={`Preview attachment ${att.filename}`}
              onClick={() => onPreview(att)}
              className={cn(
                focusRing,
                "inline-flex min-w-0 items-center gap-1.5 rounded-sm text-left transition-colors hover:text-foreground",
              )}
            >
              <AttachmentKindIcon kind={kind} />
              <span className="max-w-36 truncate">{att.filename}</span>
              <span className="shrink-0 text-muted-foreground">{formatAttachmentBytes(att.bytes)}</span>
            </button>
            <button
              type="button"
              aria-label={`Remove attachment ${att.filename}`}
              onClick={() => onRemove(att.id)}
              className={cn(
                focusRing,
                "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-destructive",
              )}
            >
              ×
            </button>
          </li>
        );
      })}
      {uploading ? (
        <li className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/10 bg-foreground/5 px-2.5 py-1.5 font-mono text-xs text-muted-foreground">
          <Spinner size="sm" label="Uploading attachment" />
          <span>Uploading…</span>
        </li>
      ) : null}
    </ul>
  );
}

export interface InlineAttachmentCardListProps {
  readonly attachments: readonly AttachmentRecord[];
  readonly blobUrlById?: Readonly<Record<string, string>>;
  readonly onPreview: (attachment: AttachmentRecord) => void;
}

export function InlineAttachmentCardList({
  attachments,
  blobUrlById,
  onPreview,
}: InlineAttachmentCardListProps) {
  if (attachments.length === 0) return null;

  return (
    <div aria-label="Embedded attachments" className="my-1.5 flex flex-wrap items-start gap-2">
      {attachments.map((att) => {
        const kind = resolveAttachmentKind(att);
        const mediaSrc = resolveAttachmentMediaSrc(att, blobUrlById);

        if (kind === "image" && mediaSrc) {
          return (
            <button
              key={att.id}
              type="button"
              aria-label={`Zoom image ${att.filename}`}
              onClick={() => onPreview(att)}
              className={cn(
                focusRing,
                "group flex max-w-xs flex-col overflow-hidden rounded-xl border border-foreground/10 bg-card/65 text-left transition-colors hover:border-foreground/20",
              )}
            >
              <img
                src={mediaSrc}
                alt={att.filename}
                loading="lazy"
                className="max-h-48 w-auto max-w-xs bg-background object-cover"
              />
              <span className="flex items-center justify-between gap-2 border-t border-foreground/8 px-2.5 py-1 font-mono text-xs text-muted-foreground">
                <span className="truncate text-foreground">{att.filename}</span>
                <span className="shrink-0 tabular-nums">{formatAttachmentBytes(att.bytes)}</span>
              </span>
            </button>
          );
        }

        if (kind === "video" && mediaSrc) {
          return (
            <div
              key={att.id}
              className="flex max-w-sm flex-col overflow-hidden rounded-xl border border-foreground/10 bg-card/65"
            >
              <video
                src={mediaSrc}
                controls
                playsInline
                preload="metadata"
                aria-label={`Video attachment ${att.filename}`}
                className="max-h-56 max-w-full bg-background"
              />
              <div className="flex items-center justify-between gap-2 border-t border-foreground/8 px-2.5 py-1.5 font-mono text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                  <AttachmentKindIcon kind="video" />
                  <span className="truncate">{att.filename}</span>
                </span>
                <button
                  type="button"
                  aria-label={`Expand video ${att.filename}`}
                  onClick={() => onPreview(att)}
                  className={cn(
                    focusRing,
                    "shrink-0 rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-foreground/8 hover:text-foreground",
                  )}
                >
                  {formatAttachmentBytes(att.bytes)}
                </button>
              </div>
            </div>
          );
        }

        if (kind === "audio" && mediaSrc) {
          return (
            <div
              key={att.id}
              className="flex max-w-xs flex-col gap-1.5 rounded-xl border border-foreground/10 bg-card/65 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-xs">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                  <AttachmentKindIcon kind="audio" />
                  <span className="truncate">{att.filename}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">{formatAttachmentBytes(att.bytes)}</span>
              </div>
              <audio
                src={mediaSrc}
                controls
                preload="metadata"
                aria-label={`Audio attachment ${att.filename}`}
                className="h-8 w-full max-w-64"
              />
            </div>
          );
        }

        return (
          <a
            key={att.id}
            href={mediaSrc || undefined}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              focusRing,
              "inline-flex max-w-xs items-center gap-2 rounded-xl border border-foreground/10 bg-foreground/5 px-3 py-2 font-mono text-xs text-foreground transition-colors hover:border-foreground/20 hover:bg-foreground/8",
            )}
          >
            <AttachmentKindIcon kind="file" />
            <span className="min-w-0 truncate">{att.filename}</span>
            <span className="shrink-0 text-muted-foreground">{formatAttachmentBytes(att.bytes)}</span>
          </a>
        );
      })}
    </div>
  );
}
