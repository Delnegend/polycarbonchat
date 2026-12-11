import { FileTextIcon, TextSelectIcon, XIcon } from "lucide-react";

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from "@/components/ui/attachment";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { bytesOfBase64, formatBytes, relativePath } from "@/lib/format";
import type { Attachment as AttachmentData } from "@shared/protocol";

/** The line range of a selection, as "12-20" (or "12" for one line). */
const linesOf = (a: Extract<AttachmentData, { type: "selection" }>) =>
  a.endLine === a.startLine ? `${a.startLine}` : `${a.startLine}-${a.endLine}`;

/** The name shown for an attachment: a selection says which lines. */
function title(a: AttachmentData) {
  return a.type === "selection" ? (
    <>
      {a.name}
      <span className="text-faint">:{linesOf(a)}</span>
    </>
  ) : (
    a.name
  );
}

/** The line of small print under the name: where a file is, how much of it was selected, or what an image is. */
function description(a: AttachmentData, cwd: string | undefined): string {
  if (a.type === "image") {
    return `${a.mimeType.replace(/^image\//, "").toUpperCase()} · ${formatBytes(bytesOfBase64(a.data))}`;
  }
  const folder = relativePath(a.path.replace(/[\\/][^\\/]*$/, ""), cwd);
  const where = !folder || folder === "." ? "Project root" : folder;
  if (a.type === "selection") {
    const count = a.endLine - a.startLine + 1;
    return `${count} ${count === 1 ? "line" : "lines"} · ${where}`;
  }
  return where;
}

/**
 * Pending attachments show details and a remove button. Sent attachments are single-line chips:
 * files and selections open in the editor, and image thumbnails open a preview.
 */
export function AttachmentCard({
  attachment,
  cwd,
  onRemove,
  onOpen,
}: {
  attachment: AttachmentData;
  cwd?: string;
  onRemove?: () => void;
  onOpen?: () => void;
}) {
  const sent = !onRemove;
  const imageSrc =
    attachment.type === "image" ? `data:${attachment.mimeType};base64,${attachment.data}` : null;
  return (
    <Attachment
      size={sent ? "xs" : "sm"}
      className={sent ? "min-w-0 flex-nowrap bg-background" : "min-w-0 bg-background"}
    >
      <AttachmentMedia variant={imageSrc ? "image" : "icon"}>
        {imageSrc ? (
          <img alt="" src={imageSrc} />
        ) : attachment.type === "selection" ? (
          <TextSelectIcon />
        ) : (
          <FileTextIcon />
        )}
      </AttachmentMedia>
      <AttachmentContent className="self-center">
        <AttachmentTitle className="font-normal" title={attachment.name}>
          {title(attachment)}
        </AttachmentTitle>
        {!sent && <AttachmentDescription>{description(attachment, cwd)}</AttachmentDescription>}
      </AttachmentContent>
      {onRemove && (
        <AttachmentActions>
          <AttachmentAction aria-label={`Remove ${attachment.name}`} onClick={onRemove}>
            <XIcon />
          </AttachmentAction>
        </AttachmentActions>
      )}
      {onOpen && <AttachmentTrigger aria-label={`Open ${attachment.name}`} onClick={onOpen} />}
      {sent && imageSrc && (
        <Dialog>
          <DialogTrigger asChild>
            <AttachmentTrigger aria-label={`Preview ${attachment.name}`} />
          </DialogTrigger>
          <DialogContent className="max-h-[calc(100dvh-2rem)] w-fit min-w-[min(12rem,calc(100%-2rem))] grid-cols-[minmax(0,1fr)] gap-3 overflow-auto p-4 sm:max-w-[min(64rem,calc(100%-2rem))]">
            <DialogHeader className="min-w-0 gap-1 pr-7 text-left">
              <DialogTitle className="truncate text-sm" title={attachment.name}>
                {attachment.name}
              </DialogTitle>
              <DialogDescription>{description(attachment, cwd)}</DialogDescription>
            </DialogHeader>
            <img
              alt={attachment.name}
              src={imageSrc}
              className="max-h-[calc(100dvh-7rem)] max-w-full justify-self-center rounded-md object-contain"
            />
          </DialogContent>
        </Dialog>
      )}
    </Attachment>
  );
}
