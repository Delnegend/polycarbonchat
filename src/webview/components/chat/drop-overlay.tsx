import { useEffect, useState, type DragEvent } from "react";

import { actions } from "@/lib/store";

/**
 * Answers a drop anywhere in the window. The composer has its own handlers for a drag over the chat box; this
 * overlay catches the rest, so a file dropped on the chat (or the start page) still attaches instead of
 * navigating the webview away to the file.
 */
export function DropOverlay() {
  const [dragging, setDragging] = useState(false);

  // A drag leaves the window without a leave event on any one element: the drag count of the surface itself
  // (dragenter minus dragleave) is what says when it is over.
  const [depth, setDepth] = useState(0);

  useEffect(() => {
    setDragging(depth > 0);
  }, [depth]);

  const carriesFiles = (e: DragEvent) =>
    ["Files", "text/uri-list", "resourceurls"].some((type) => e.dataTransfer.types.includes(type));

  return (
    <div
      className="contents"
      onDragEnter={(e) => {
        if (carriesFiles(e)) setDepth((n) => n + 1);
      }}
      onDragLeave={(e) => {
        if (carriesFiles(e)) setDepth((n) => Math.max(0, n - 1));
      }}
      onDragOver={(e) => {
        // Saying yes to the drag over the window keeps VS Code from opening the file in the editor instead.
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDepth(0);
        actions.dropFiles(e.dataTransfer);
      }}
    >
      {dragging && (
        <div
          role="status"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/70"
        >
          <div className="rounded-xl border bg-background px-4 py-3 text-ui font-medium shadow-raised">
            Drop to attach
          </div>
        </div>
      )}
    </div>
  );
}
