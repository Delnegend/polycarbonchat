import type * as acp from "@agentclientprotocol/sdk/unstable";
import type { Detail, DetailCategory } from "@shared/detail";
import { subagentIdsOf, type TimelineItem } from "@shared/session";

export type ToolItem = Extract<TimelineItem, { kind: "tool" }>;

export type Block =
  | {
      type: "item";
      item: TimelineItem;
      /** Show its output open from the start (the "Everything" preset). */
      open: boolean;
    }
  | { type: "group"; id: string; items: TimelineItem[]; open: boolean };

function toolCategory(kind: acp.ToolKind): DetailCategory {
  if (kind === "execute") return "shell";
  if (kind === "edit" || kind === "delete" || kind === "move") return "edit";
  return "tools";
}

type Placement = "separate" | "grouped" | "hidden";

/** Warnings and errors are never hidden: the user has to know something went wrong. */
function noticeRequired(item: TimelineItem): boolean {
  if (item.kind === "notice") return item.severity === "warning" || item.severity === "error";
  if (item.kind === "compaction") return item.status !== "completed";
  return false;
}

/** Where the turn each item belongs to starts. A turn runs from one user message to the next. */
function turnStarts(items: readonly TimelineItem[]): number[] {
  const starts: number[] = [];
  let start = 0;
  for (const [i, item] of items.entries()) {
    if (item.kind === "user") start = i;
    starts[i] = start;
  }
  return starts;
}

/**
 * The reply that ends each finished turn: its last message with any text in it. The messages before it are the agent
 * narrating its steps, which do not get the line under a message (copy, mode and model). The turn still running has
 * no final reply yet.
 */
export function finalReplyIds(items: readonly TimelineItem[], running: boolean): Set<string> {
  const turnStart = turnStarts(items);
  const last = new Map<number, string>();
  for (const [i, item] of items.entries()) {
    if (item.kind === "assistant" && item.text.trim()) last.set(turnStart[i]!, item.id);
  }
  if (running && items.length > 0) last.delete(turnStart[items.length - 1]!);
  return new Set(last.values());
}

/**
 * Decides what the chat shows for a stream of items. Each activity is separate, folded into a group with its
 * neighbours, or hidden, according to the detail setting. The turn's final answer is never hidden.
 */
export function projectTimeline(
  items: readonly TimelineItem[],
  detail: Detail,
  running: boolean,
): Block[] {
  // Text before a turn's last tool call is narration ("commentary").
  const turnStart = turnStarts(items);
  const lastTool = new Map<number, number>();
  for (const [i, item] of items.entries()) {
    if (item.kind === "tool") lastTool.set(turnStart[i]!, i);
  }
  const lastTurn = items.length > 0 ? turnStart[items.length - 1]! : 0;

  // A finished turn with no answer after its last tool keeps its last text, so there is always something to read.
  const promoted = new Set<number>();
  for (const turn of new Set(turnStart)) {
    const settled = turn !== lastTurn || !running;
    const texts: number[] = [];
    let hasFinal = false;
    for (const [i, item] of items.entries()) {
      if (turnStart[i] !== turn || item.kind !== "assistant" || !item.text.trim()) continue;
      texts.push(i);
      if (i > (lastTool.get(turn) ?? -1)) hasFinal = true;
    }
    if (settled && !hasFinal && texts.length > 0) promoted.add(texts.at(-1)!);
  }

  // A subagent a tool call already points at shows as that tool call, not a second time.
  const referenced = new Set(items.flatMap(subagentIdsOf));

  const placementOf = (item: TimelineItem, index: number): Placement => {
    switch (item.kind) {
      case "user":
      case "error":
      case "interrupted":
      // The recap is what someone coming back to a chat reads first, so no level of detail hides it.
      case "recap":
      case "reminder":
        return "separate";
      case "injected_context":
        return "hidden";
      case "assistant": {
        const commentary = index < (lastTool.get(turnStart[index]!) ?? -1) && !promoted.has(index);
        return commentary ? detail.commentary.placement : "separate";
      }
      case "thought":
        return detail.thinking.placement;
      case "tool":
        return subagentIdsOf(item).length > 0
          ? detail.agents.placement
          : detail[toolCategory(item.toolKind)].placement;
      case "subagent":
        return referenced.has(item.sessionId) ? "hidden" : detail.agents.placement;
      case "notice":
      case "compaction":
        return noticeRequired(item) ? "separate" : detail.notices.placement;
    }
  };

  const opensExpanded = (item: TimelineItem): boolean => {
    if (item.kind === "thought") return detail.thinking.details === "expanded";
    if (item.kind === "subagent") return detail.agents.details === "expanded";
    if (item.kind !== "tool") return false;
    if (subagentIdsOf(item).length > 0) return detail.agents.details === "expanded";
    const category = toolCategory(item.toolKind);
    return category === "shell" || category === "edit"
      ? detail[category].details === "expanded"
      : false;
  };

  const blocks: Block[] = [];
  let group: TimelineItem[] = [];
  const flush = () => {
    if (group.length === 0) return;
    const first = group[0]!;
    // A lone grouped item reads better as itself than as a group of one.
    blocks.push(
      group.length === 1
        ? { type: "item", item: first, open: false }
        : { type: "group", id: `group-${first.id}`, items: group, open: false },
    );
    group = [];
  };

  for (const [index, item] of items.entries()) {
    const placement = placementOf(item, index);
    if (placement === "hidden") continue;
    if (placement === "grouped") {
      group.push(item);
      continue;
    }
    flush();
    blocks.push({ type: "item", item, open: opensExpanded(item) });
  }
  flush();
  return blocks;
}
