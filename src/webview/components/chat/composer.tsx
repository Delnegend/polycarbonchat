import type { FileHit } from "@shared/protocol";
import { ArrowUpIcon, FileTextIcon, SlashIcon, SquareIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";

import { AttachmentGroup } from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Spinner } from "@/components/ui/spinner";
import { bridge } from "@/lib/bridge";
import { droppedFiles, MAX_IMAGE_BYTES, uriListOf } from "@/lib/drop";
import { formatBytes, bytesOfBase64 } from "@/lib/format";
import { browse, type Browsing } from "@/lib/prompt-history";
import { promptHistory } from "@/lib/prompt-history-store";
import { HOME_DRAFT, actions, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import type { Attachment as AttachmentData } from "@shared/protocol";
import { activeNextPrompt } from "@shared/session";

import { AttachmentCard } from "./attachment-card";
import { ContextMeter } from "./context-meter";
import { FilePicker } from "./file-picker";
import { ConfigPills } from "./pickers";
import { QueuedMessages } from "./queued-messages";
import { Suggestions, type Suggestion } from "./suggestions";

type Mention = { start: number; end: number; query: string };

function findMention(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret);
  const match = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!match) return null;
  const query = match[2] ?? "";
  return { start: caret - query.length - 1, end: caret, query };
}

function readImage(file: File): Promise<AttachmentData> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const [, data = ""] = (typeof reader.result === "string" ? reader.result : "").split(",");
      resolve({ type: "image", name: file.name || "image", mimeType: file.type, data });
    };
    reader.readAsDataURL(file);
  });
}

/** The attachments waiting to be sent, in one row that scrolls sideways when there are many. */
function PendingAttachments({
  attachments,
  cwd,
}: {
  attachments: AttachmentData[];
  cwd: string | undefined;
}) {
  if (attachments.length === 0) return null;
  return (
    <AttachmentGroup className="gap-1.5 px-2.5 pt-2.5">
      {attachments.map((attachment, index) => (
        <AttachmentCard
          key={index}
          attachment={attachment}
          cwd={cwd}
          onRemove={() => actions.removeAttachment(index)}
        />
      ))}
    </AttachmentGroup>
  );
}

export function Composer({ sessionId }: { sessionId: string | null }) {
  const session = useStore((s) => (sessionId ? s.states[sessionId] : undefined));
  const attachments = useStore((s) => s.attachments);
  const cwd = useStore((s) => s.context?.cwd);
  const creating = useStore((s) => !sessionId && !!s.creating);
  const opening = useStore((s) => sessionId !== null && s.opening === sessionId);
  const selectedAgentId = useStore((s) => s.selectedAgentId);
  const agents = useStore((s) => s.agents);
  const activeAgentId = useStore((s) => (sessionId ? s.metas[sessionId]?.agentId : null));
  const agent = agents.find((a) => a.id === (activeAgentId ?? selectedAgentId));

  // Unsent text belongs to the chat it was typed in, and is still there when the user comes back to it.
  const draftKey = sessionId ?? HOME_DRAFT;
  const text = useStore((s) => s.drafts[draftKey] ?? "");
  const setText = (value: string) => actions.setDraft(draftKey, value);
  const composerFocus = useStore((s) => s.composerFocus);
  const [dragging, setDragging] = useState(false);
  const [caret, setCaret] = useState(0);
  const [files, setFiles] = useState<FileHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const browsing = useRef<Browsing | null>(null);
  const searchId = useRef(0);

  const running = session?.running ?? false;
  const blocked = (session?.permissions.length ?? 0) > 0;

  // Going to another chat leaves any browsing of earlier prompts behind.
  useEffect(() => {
    browsing.current = null;
  }, [draftKey]);

  // Something outside the box (editing a sent message) wants the cursor in it, at the end of the text.
  useEffect(() => {
    const el = input.current;
    if (composerFocus === 0 || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    setCaret(el.value.length);
  }, [composerFocus]);

  // Keep the cursor ready: when the chat changes and when a permission prompt is answered.
  useEffect(() => {
    if (!blocked) input.current?.focus();
  }, [sessionId, blocked]);

  const mention = findMention(text, caret);
  const slash = /^\/(\S*)$/.exec(text);
  const mentionKey = mention ? `@${mention.start}:${mention.query}` : null;

  // Look up files while an @mention is being typed.
  useEffect(() => {
    if (!mention) return;
    const reqId = ++searchId.current;
    const timer = setTimeout(
      () => bridge.post({ type: "files/search", reqId, query: mention.query }),
      90,
    );
    const stop = bridge.listen((message) => {
      if (message.type === "files/results" && message.reqId === searchId.current) {
        setFiles(message.files);
        setActiveIndex(0);
      }
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the mention's text
  }, [mentionKey]);

  // Pressing Escape hides the list for that mention only. Once the text is no longer that mention (it was edited, or
  // deleted and typed again) the list is allowed back, or a bare "@" would stay silent at the same spot for good.
  useEffect(() => {
    if (dismissed !== null && dismissed !== mentionKey && dismissed !== text) setDismissed(null);
  }, [dismissed, mentionKey, text]);

  let suggestions: Suggestion[] = [];
  let suggestionTitle = "";
  if (slash && session && dismissed !== text) {
    const query = (slash[1] ?? "").toLowerCase();
    suggestions = session.commands
      .filter((c) => c.name.toLowerCase().startsWith(query))
      .slice(0, 30)
      .map((c) => ({
        id: c.name,
        label: `/${c.name}`,
        detail: c.description,
        icon: <SlashIcon className="size-3.5" />,
      }));
    suggestionTitle = "Commands";
  } else if (mention && dismissed !== mentionKey && files.length > 0) {
    suggestions = files.map((f) => ({
      id: f.path,
      label: f.name,
      detail: f.dir,
      icon: <FileTextIcon className="size-3.5" />,
    }));
    // Open tabs are listed first when nothing has been typed; with no tabs open it is plainly the workspace's files.
    suggestionTitle = !mention.query && files.every((f) => f.open) ? "Open files" : "Files";
  }
  const suggestionsOpen = suggestions.length > 0;
  const activeSuggestion = Math.min(activeIndex, Math.max(suggestions.length - 1, 0));

  const pick = (item: Suggestion) => {
    if (slash) {
      setText(`/${item.id} `);
      setCaret(item.id.length + 2);
    } else if (mention) {
      const hit = files.find((f) => f.path === item.id);
      if (hit) actions.addAttachment({ type: "file", path: hit.path, name: hit.name });
      const next = text.slice(0, mention.start) + text.slice(mention.end).replace(/^ /, "");
      setText(next);
      setCaret(mention.start);
      requestAnimationFrame(() => input.current?.setSelectionRange(mention.start, mention.start));
    }
    input.current?.focus();
  };

  const canSend =
    (text.trim().length > 0 || attachments.length > 0) && !creating && !opening && !blocked;

  const send = () => {
    if (!canSend) return;
    const body = text.trim();
    if (sessionId && running) {
      // The agent is still working: the message waits, and goes when it is done.
      if (!actions.enqueue(sessionId, body, attachments)) return;
    } else if (sessionId) {
      actions.prompt(sessionId, body, attachments);
    } else if (agent) {
      if (!actions.startWithPrompt(agent.id, body, attachments)) return;
    } else {
      return;
    }
    browsing.current = null;
    setText("");
    setCaret(0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Tab takes the agent's guess at the next prompt, only while the box is empty (it sends nothing).
    if (
      e.key === "Tab" &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      nextPrompt &&
      !text
    ) {
      e.preventDefault();
      setText(nextPrompt);
      setCaret(nextPrompt.length);
      requestAnimationFrame(() =>
        input.current?.setSelectionRange(nextPrompt.length, nextPrompt.length),
      );
      return;
    }
    if (suggestionsOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setActiveIndex((activeSuggestion + step + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const item = suggestions[activeSuggestion];
        if (item) pick(item);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissed(slash ? text : mentionKey);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
      return;
    }
    if (e.key === "Escape" && running && sessionId) {
      e.preventDefault();
      actions.cancel(sessionId);
      return;
    }
    if (
      (e.key === "ArrowUp" || e.key === "ArrowDown") &&
      !e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey
    ) {
      const el = e.currentTarget;
      const older = e.key === "ArrowUp";
      // Earlier prompts come back with the arrows in an empty box. Once one is back (and not changed) the arrows
      // go on through the list, as long as the cursor is not moving within a prompt of several lines.
      const free = older
        ? text === "" ||
          (browsing.current !== null && !text.slice(0, el.selectionStart).includes("\n"))
        : browsing.current !== null && !text.slice(el.selectionEnd).includes("\n");
      if (!free) return;
      const step = browse(promptHistory.get(), browsing.current, older ? "older" : "newer", text);
      if (!step) return;
      e.preventDefault();
      browsing.current = step.browsing;
      setText(step.text);
      setCaret(step.text.length);
      requestAnimationFrame(() =>
        input.current?.setSelectionRange(step.text.length, step.text.length),
      );
    }
  };

  const acceptsImages = agent?.capabilities?.promptCapabilities?.image ?? false;

  const addImages = async (list: File[]) => {
    const images = list.filter((f) => f.type.startsWith("image/"));
    if (images.length === 0) return false;
    if (!acceptsImages) {
      actions.notify("error", `${agent?.name ?? "This agent"} does not accept images.`);
      return true;
    }
    for (const file of images) {
      if (file.size > MAX_IMAGE_BYTES) {
        actions.notify(
          "error",
          `${file.name || "The image"} is ${formatBytes(file.size)}, more than the ${formatBytes(MAX_IMAGE_BYTES)} that can be sent.`,
        );
        continue;
      }
      const image = await readImage(file);
      if (image.type === "image" && bytesOfBase64(image.data) > MAX_IMAGE_BYTES) continue;
      actions.addAttachment(image);
    }
    return true;
  };

  const onPaste = (e: ClipboardEvent) => {
    // Only pictures are taken from the clipboard: anything else (text, or a file that is not a picture) pastes as usual.
    const images = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (images.length > 0) {
      e.preventDefault();
      void addImages(images);
    }
  };

  const carriesFiles = (e: DragEvent) =>
    ["Files", "text/uri-list", "resourceurls"].some((type) => e.dataTransfer.types.includes(type));

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = droppedFiles(uriListOf((type) => e.dataTransfer.getData(type)));
    for (const file of files) actions.addAttachment({ type: "file", ...file });
    if (files.length > 0) return;
    const dropped = [...e.dataTransfer.files];
    void addImages(dropped).then((tookImages) => {
      // A file from outside VS Code has no path the agent could use: only pictures can be sent that way.
      if (!tookImages && dropped.length > 0) {
        actions.notify("info", "Hold Shift while dragging a file from the Explorer to attach it.");
      }
    });
  };

  // What the agent expects the user to send next, offered in the empty box (Tab fills it in).
  const nextPrompt = session ? activeNextPrompt(session) : null;
  const placeholder = sessionId
    ? running
      ? "The agent is working…  Enter to send this next"
      : "Ask anything…  @ to add files, / for commands"
    : "What should we work on?";

  return (
    <div
      className="@container relative"
      onDragEnter={(e) => carriesFiles(e) && setDragging(true)}
      onDragOver={(e) => {
        e.preventDefault();
        if (carriesFiles(e)) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      {suggestionsOpen && (
        <Suggestions
          items={suggestions}
          active={activeSuggestion}
          onPick={pick}
          onHover={setActiveIndex}
          title={suggestionTitle}
        />
      )}
      <div className="rounded-xl bg-background shadow-raised transition-shadow focus-within:shadow-[0_0_0_1px_var(--ring),var(--shadow-raised)]">
        {sessionId && <QueuedMessages sessionId={sessionId} />}
        <PendingAttachments attachments={attachments} cwd={cwd} />
        {/* One row: add files, the text, send. The buttons stay level with the last line as the text grows. */}
        <div className="flex items-end gap-0.5 p-1.5">
          <FilePicker onDone={() => input.current?.focus()} />
          <div className="relative min-w-0 flex-1">
            {/* The hint is drawn here rather than as the textarea's own placeholder: that one wraps when the panel
                is narrow, which made the whole box taller. This one stays on a single line and ends in "…". */}
            {!text && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-1.5 py-1 text-sm leading-6 text-faint"
              >
                <span className="min-w-0 truncate">{nextPrompt ?? placeholder}</span>
                {nextPrompt && <Kbd className="shrink-0">Tab</Kbd>}
              </span>
            )}
            <textarea
              ref={input}
              value={text}
              rows={1}
              aria-placeholder={nextPrompt ? `${nextPrompt} (Tab to use)` : placeholder}
              aria-label="Message"
              onChange={(e) => {
                setText(e.target.value);
                setCaret(e.target.selectionStart);
                browsing.current = null;
                setActiveIndex(0);
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              className="block max-h-56 w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-6 field-sizing-content outline-none"
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {session && <ContextMeter usage={session.usage} />}
            {running && sessionId ? (
              <Button
                size="icon-sm"
                variant="secondary"
                className="rounded-full"
                aria-label="Stop"
                onClick={() => actions.cancel(sessionId)}
              >
                <SquareIcon className="size-3 fill-current" />
              </Button>
            ) : (
              <Button
                size="icon-sm"
                className={cn("rounded-full transition-opacity", !canSend && "opacity-30")}
                aria-label="Send"
                disabled={!canSend}
                onClick={send}
              >
                {creating ? <Spinner className="size-3.5" /> : <ArrowUpIcon />}
              </Button>
            )}
          </div>
        </div>
      </div>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-background/85 text-ui font-medium shadow-[0_0_0_2px_var(--ring)]">
          Drop to attach
        </div>
      )}
      {/* Mode, model and reasoning sit below the box, so the box itself stays uncluttered. */}
      <div className="flex min-w-0 items-center gap-0.5 px-1 pt-1.5 empty:hidden">
        {sessionId && session && (
          <ConfigPills
            sessionId={sessionId}
            agentId={activeAgentId ?? ""}
            modes={session.modes}
            configOptions={session.configOptions}
          />
        )}
      </div>
    </div>
  );
}
