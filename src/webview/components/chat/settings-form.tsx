import { PlusIcon, Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The look of a labelled field, and of the small hint under one, in the agent and MCP server forms. */
export const FIELD = "grid min-w-0 gap-1.5 text-ui font-medium";
export const HINT = "text-xs font-normal text-muted-foreground";

/** The button under a list of rows (arguments, variables) that adds another. */
export function AddRowButton({
  className,
  onClick,
  children,
}: {
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className={cn(
        "mt-1.5 justify-self-start text-muted-foreground hover:text-foreground",
        className,
      )}
      onClick={onClick}
    >
      <PlusIcon /> {children}
    </Button>
  );
}

/** The end of a settings form: what went wrong, then Remove (when there is something to remove), Cancel and Save. */
export function FormActions({
  busy,
  error,
  removeLabel,
  onRemove,
  onCancel,
  saveLabel,
}: {
  busy: boolean;
  error: string | null;
  removeLabel: string;
  onRemove?: () => void;
  onCancel: () => void;
  saveLabel: string;
}) {
  return (
    <>
      {error && (
        <p role="alert" className="break-words text-ui text-bad">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {onRemove && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-bad hover:text-bad"
            disabled={busy}
            onClick={onRemove}
          >
            <Trash2Icon /> {removeLabel}
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Saving…" : saveLabel}
          </Button>
        </div>
      </div>
    </>
  );
}
