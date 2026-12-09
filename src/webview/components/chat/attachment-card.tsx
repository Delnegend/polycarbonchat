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
 * Something the user attached to a prompt, drawn with the shadcn Attachment: in the chat box while it waits to be
 * sent (give `onRemove`), and in the conversation once it was (give `onOpen`, which opens the file). A picture is a
 * preview above its details when it is in the conversation, and a small thumbnail beside them in the chat box.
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
  const picture = attachment.type === "image";
  return (
    <Attachment
      // The small sizes keep the picture a thumbnail, so a picture that is shown large keeps the default size.
      size={sent ? (picture ? "default" : "xs") : "sm"}
      orientation={sent && picture ? "vertical" : "horizontal"}
      className="min-w-0 bg-background"
    >
      <AttachmentMedia variant={picture ? "image" : "icon"}>
        {attachment.type === "image" ? (
          <img alt="" src={`data:${attachment.mimeType};base64,${attachment.data}`} />
        ) : attachment.type === "selection" ? (
          <TextSelectIcon />
        ) : (
          <FileTextIcon />
        )}
      </AttachmentMedia>
      <AttachmentContent className="self-center">
        <AttachmentTitle className="font-normal">{title(attachment)}</AttachmentTitle>
        {(!sent || picture) && (
          <AttachmentDescription>{description(attachment, cwd)}</AttachmentDescription>
        )}
      </AttachmentContent>
      {onRemove && (
        <AttachmentActions>
          <AttachmentAction aria-label={`Remove ${attachment.name}`} onClick={onRemove}>
            <XIcon />
          </AttachmentAction>
        </AttachmentActions>
      )}
      {onOpen && !picture && (
        <AttachmentTrigger aria-label={`Open ${attachment.name}`} onClick={onOpen} />
      )}
    </Attachment>
  );
}
