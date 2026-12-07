import { GitForkIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatTook } from "@/lib/format";
import { actions, useStore } from "@/lib/store";
import { canFork } from "@shared/fork";
import type { SessionState, TimelineItem } from "@shared/session";

import { CopyButton } from "./code-block";
import { IconTip } from "./icon-tip";

/**
 * The line under a message: a button to copy it, any more buttons the message has (`children`), and how long the
 * task took and in which mode and model, as far as that is known. It is there all the time (so nothing moves when it
 * appears) but only shows while the pointer is over the message, or a button in it has the keyboard's focus. The
 * message around it must be a `group/status`.
 */
export function StatusLine({
  text,
  tookMs,
  mode,
  model,
  children,
}: {
  /** What the copy button copies. */
  text: string;
  /** How long the task took, in milliseconds. */
  tookMs?: number;
  mode?: string;
  model?: string;
  children?: ReactNode;
}) {
  const details = [tookMs === undefined ? null : formatTook(tookMs), mode, model]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex max-w-[88%] items-center gap-0.5 text-xs text-faint opacity-0 transition-opacity duration-150 group-focus-within/status:opacity-100 group-hover/status:opacity-100">
      <IconTip label="Copy message">
        <CopyButton text={text} className="size-5 text-faint" />
      </IconTip>
      {children}
      {details && <span className="ml-1 min-w-0 truncate">{details}</span>}
    </div>
  );
}

type Item<K extends TimelineItem["kind"]> = Extract<TimelineItem, { kind: K }>;

/**
 * The status line of a message the user sent. It also has "Fork from here", which is a copy of the whole
 * conversation so far: so it is only on the latest message (an earlier one would not be "from here"), not while the
 * agent is still working, and only for an agent that can fork. The button is left out, not greyed out, otherwise.
 */
export function UserStatus({ item, session }: { item: Item<"user">; session: SessionState }) {
  const capabilities = useStore(
    (s) => s.agents.find((a) => a.id === s.metas[session.id]?.agentId)?.capabilities,
  );
  const latest = session.items.findLast((i) => i.kind === "user")?.id === item.id;
  const forkable = latest && !session.running && canFork(capabilities);
  // Forking takes the agent a moment. Until the new chat opens the button waits, so a second click cannot make a copy.
  const forking = useStore((s) => s.forking);
  const label = forking ? "Forking..." : "Fork from here";
  return (
    <StatusLine text={item.text} mode={item.mode} model={item.model}>
      {forkable && (
        <IconTip label={label}>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            disabled={forking !== null}
            className="size-5 text-faint disabled:opacity-100"
            onClick={() => actions.forkSession(session.id)}
          >
            {forking === session.id ? <Spinner className="size-3" /> : <GitForkIcon />}
          </Button>
        </IconTip>
      )}
    </StatusLine>
  );
}

/** The status line of an agent's reply. The reply that closes a task also says how long the task took. */
export function AssistantStatus({ item }: { item: Item<"assistant"> }) {
  return <StatusLine text={item.text} tookMs={item.tookMs} mode={item.mode} model={item.model} />;
}
