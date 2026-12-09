import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { Detail } from "@shared/detail";
import { subagentIdsOf, type SubagentState, type TimelineItem } from "@shared/session";

import { basename, relativePath } from "./format";
import { projectTimeline } from "./timeline";

export type ToolItem = Extract<TimelineItem, { kind: "tool" }>;

export type ToolView = {
  verb: string;
  subject?: string;
  /** Reads and searches are folded into one "Explored" group; edits and commands stand alone. */
  group: "context" | "edit" | "run" | "other";
  command?: string;
  diffs: { path: string; oldText: string | null; newText: string }[];
  terminalId?: string;
  text: string;
};

const VERBS: Record<acp.ToolKind, string> = {
  read: "Read",
  edit: "Edit",
  delete: "Delete",
  move: "Move",
  search: "Search",
  execute: "Run",
  think: "Think",
  fetch: "Fetch",
  switch_mode: "Switch mode",
  other: "Tool",
};

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function pick(input: Record<string, unknown> | null, keys: string[]): string | undefined {
  if (!input) return undefined;
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value) && value.every((v) => typeof v === "string") && value.length > 0) {
      return value.join(" ");
    }
  }
  return undefined;
}

function contentText(content: acp.ToolCallContent[]): string {
  const parts: string[] = [];
  for (const entry of content) {
    if (entry.type !== "content") continue;
    const block = entry.content;
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "resource" && "text" in block.resource) parts.push(block.resource.text);
  }
  return parts.join("\n");
}

function capitalise(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

export function toolView(item: ToolItem, cwd: string | undefined): ToolView {
  const input = record(item.rawInput);
  const path =
    item.locations[0]?.path ?? pick(input, ["filePath", "file_path", "path", "file", "filename"]);
  const line = item.locations[0]?.line;
  const command = pick(input, ["command", "cmd"]);
  const pattern = pick(input, ["pattern", "query", "regex", "glob", "q"]);
  const url = pick(input, ["url"]);

  const kind = item.toolKind;
  const verb =
    kind === "other" ? capitalise(item.name ?? item.title.split(/\s+/)[0] ?? "Tool") : VERBS[kind];

  let subject: string | undefined;
  if (path && kind !== "execute") {
    subject = relativePath(path, cwd) + (line ? `:${line}` : "");
  } else if (kind === "execute") {
    subject = command ?? item.title.replace(/^`|`$/g, "");
  } else if (pattern || url) {
    subject = pattern ?? url;
  }

  if (!subject) {
    const title = item.title.trim();
    const lowerVerb = verb.toLowerCase();
    const generic = [item.name?.toLowerCase(), lowerVerb, kind].includes(title.toLowerCase());
    if (!generic) {
      const rest = title.slice(verb.length);
      const startsWithVerb = title.slice(0, verb.length).toLowerCase() === lowerVerb;
      subject = startsWithVerb && /^\s/.test(rest) ? rest.trimStart() : title;
    }
  }
  if (subject && subject.startsWith("/") && cwd) subject = relativePath(subject, cwd);

  const diffs: ToolView["diffs"] = [];
  let terminalId: string | undefined;
  for (const entry of item.content) {
    if (entry.type === "diff") {
      diffs.push({ path: entry.path, oldText: entry.oldText ?? null, newText: entry.newText });
    } else if (entry.type === "terminal") {
      terminalId = entry.terminalId;
    }
  }

  let text = contentText(item.content);
  if (!text && item.rawOutput !== undefined && item.rawOutput !== null) {
    const out = record(item.rawOutput);
    text =
      pick(out, ["output", "stdout", "text", "content", "error", "message"]) ??
      (typeof item.rawOutput === "string" ? item.rawOutput : "");
  }

  const group: ToolView["group"] =
    kind === "read" || kind === "search"
      ? "context"
      : kind === "edit" || kind === "delete" || kind === "move"
        ? "edit"
        : kind === "execute"
          ? "run"
          : "other";

  return {
    verb,
    subject: subject ?? (path ? basename(path) : undefined),
    group,
    command,
    diffs,
    terminalId,
    text,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Explored 3 files, 2 searches · Ran 2 commands · Edited 1 file", for a folded group of activity. */
export function summarizeActivity(items: readonly TimelineItem[]): string {
  const tools = items.filter((i): i is ToolItem => i.kind === "tool");
  const count = (...kinds: ToolItem["toolKind"][]) =>
    tools.filter((t) => kinds.includes(t.toolKind)).length;
  const reads = count("read");
  const searches = count("search");
  const commands = count("execute");
  const edits = count("edit", "delete", "move");
  const delegated = tools.filter((t) => subagentIdsOf(t).length > 0);
  const agents = new Set([
    ...delegated.flatMap(subagentIdsOf),
    ...items.flatMap((i) => (i.kind === "subagent" ? [i.sessionId] : [])),
  ]).size;
  const other =
    tools.length -
    reads -
    searches -
    commands -
    edits -
    delegated.filter(
      (t) => !["read", "search", "execute", "edit", "delete", "move"].includes(t.toolKind),
    ).length;
  const thoughts = items.filter((i) => i.kind === "thought").length;

  const parts: string[] = [];
  const explored = [
    reads && plural(reads, "file", "files"),
    searches && plural(searches, "search", "searches"),
  ].filter(Boolean);
  if (explored.length > 0) parts.push(`Explored ${explored.join(", ")}`);
  if (commands) parts.push(`Ran ${plural(commands, "command", "commands")}`);
  if (edits) parts.push(`Edited ${plural(edits, "file", "files")}`);
  if (agents) parts.push(`Ran ${plural(agents, "subagent", "subagents")}`);
  if (other) parts.push(`Used ${plural(other, "tool", "tools")}`);
  if (thoughts) parts.push("Thought");
  return parts.join(" · ") || "Activity";
}

/** "Subagent Explore: Reading foo.ts", so the one status line still says what is going on inside. */
function subagentActivity(
  sub: SubagentState,
  cwd: string | undefined,
  subagents: Record<string, SubagentState>,
): string {
  const inner = currentActivity(sub.view.items, cwd, subagents);
  return `Subagent${sub.title ? ` ${sub.title}` : ""}${inner ? `: ${inner}` : ""}`;
}

/** What the agent is doing right now ("Running git log", "Thinking"), or null if nothing is in progress. */
function findActivity(
  items: readonly TimelineItem[],
  cwd: string | undefined,
  subagents: Record<string, SubagentState>,
): { label: string; item: TimelineItem } | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === "user") return null;
    if (item.kind === "thought" && item.endedAt === undefined) return { label: "Thinking", item };
    if (item.kind === "subagent") {
      const sub = subagents[item.sessionId];
      if (sub?.work === "running") return { label: subagentActivity(sub, cwd, subagents), item };
    }
    if (item.kind === "tool" && (item.status === "pending" || item.status === "in_progress")) {
      const sub = subagents[subagentIdsOf(item)[0] ?? ""];
      if (sub) return { label: subagentActivity(sub, cwd, subagents), item };
      const view = toolView(item, cwd);
      const verb =
        view.verb === "Run"
          ? "Running"
          : view.verb === "Read"
            ? "Reading"
            : view.verb === "Edit"
              ? "Editing"
              : view.verb === "Search"
                ? "Searching"
                : view.verb;
      return { label: `${verb}${view.subject ? ` ${view.subject}` : ""}`, item };
    }
  }
  return null;
}

export function currentActivity(
  items: readonly TimelineItem[],
  cwd: string | undefined,
  subagents: Record<string, SubagentState> = {},
): string | null {
  return findActivity(items, cwd, subagents)?.label ?? null;
}

/**
 * What the agent is doing, but only when the chat does not already say so. A step that shows on its own line or
 * in a group has its own spinner and label, so repeating it in the status line would be the same words twice.
 * When the step is hidden (the quieter detail levels), the status line is the only place that tells you.
 */
export function hiddenActivity(
  items: readonly TimelineItem[],
  detail: Detail,
  running: boolean,
  cwd: string | undefined,
  subagents: Record<string, SubagentState> = {},
): string | null {
  const found = findActivity(items, cwd, subagents);
  if (!found) return null;
  const shown = projectTimeline(items, detail, running).some((block) =>
    block.type === "group" ? block.items.includes(found.item) : block.item === found.item,
  );
  return shown ? null : found.label;
}
