/**
 * How much of the agent's work the chat shows: the "Verbosity" setting, a slider of five levels like the one in
 * opencode. Each kind of activity is shown on its own line, folded into one group, or hidden. (The code calls a
 * level a "detail preset"; people see it as verbosity.)
 */

export const detailCategories = [
  "shell",
  "edit",
  "thinking",
  "tools",
  "agents",
  "notices",
  "commentary",
] as const;
export type DetailCategory = (typeof detailCategories)[number];

export type Placement = "separate" | "grouped" | "hidden";

/** Whether a command, edit or thought shows its output open or collapsed to one line. */
export type Expansion = "collapsed" | "expanded";

export type Detail = {
  shell: { placement: Placement; details: Expansion };
  edit: { placement: Placement; details: Expansion };
  thinking: { placement: Placement; details: Expansion };
  /** Reads, searches, fetches and every other tool. */
  tools: { placement: Placement };
  /** Subagents: workers the agent hands a task to. "Expanded" shows their own steps open from the start. */
  agents: { placement: Placement; details: Expansion };
  notices: { placement: Placement };
  /** What the agent says between tool calls, before its final answer. */
  commentary: { placement: Exclude<Placement, "grouped"> };
};

export const detailPresetIds = ["everything", "detailed", "compact", "quiet", "messages"] as const;
export type DetailPreset = (typeof detailPresetIds)[number];

export const DEFAULT_DETAIL: DetailPreset = "detailed";

/** The levels from showing the least to showing the most, which is the order of the slider. */
export const VERBOSITY_SCALE: readonly DetailPreset[] = [...detailPresetIds].reverse();

export const detailPresets: Record<
  DetailPreset,
  { label: string; description: string; value: Detail }
> = {
  everything: {
    label: "Everything",
    description: "Every step on its own line, with command output, edits and thinking open.",
    value: {
      shell: { placement: "separate", details: "expanded" },
      edit: { placement: "separate", details: "expanded" },
      thinking: { placement: "separate", details: "expanded" },
      tools: { placement: "separate" },
      agents: { placement: "separate", details: "expanded" },
      notices: { placement: "separate" },
      commentary: { placement: "separate" },
    },
  },
  detailed: {
    label: "Detailed",
    description:
      "Commands and edits on their own lines. Reads, searches and thinking fold into groups.",
    value: {
      shell: { placement: "separate", details: "collapsed" },
      edit: { placement: "separate", details: "collapsed" },
      thinking: { placement: "grouped", details: "collapsed" },
      tools: { placement: "grouped" },
      agents: { placement: "separate", details: "collapsed" },
      notices: { placement: "grouped" },
      commentary: { placement: "separate" },
    },
  },
  compact: {
    label: "Compact",
    description: "All activity folds into one collapsed group between messages.",
    value: {
      shell: { placement: "grouped", details: "collapsed" },
      edit: { placement: "grouped", details: "collapsed" },
      thinking: { placement: "grouped", details: "collapsed" },
      tools: { placement: "grouped" },
      agents: { placement: "grouped", details: "collapsed" },
      notices: { placement: "grouped" },
      commentary: { placement: "separate" },
    },
  },
  quiet: {
    label: "Quiet",
    description: "Only edits show, folded into a group. Everything else is hidden.",
    value: {
      shell: { placement: "hidden", details: "collapsed" },
      edit: { placement: "grouped", details: "collapsed" },
      thinking: { placement: "hidden", details: "collapsed" },
      tools: { placement: "hidden" },
      agents: { placement: "hidden", details: "collapsed" },
      notices: { placement: "hidden" },
      commentary: { placement: "separate" },
    },
  },
  messages: {
    label: "Messages only",
    description:
      "Your prompt and the agent's final answer. While it works, one status line says what it is doing.",
    value: {
      shell: { placement: "hidden", details: "collapsed" },
      edit: { placement: "hidden", details: "collapsed" },
      thinking: { placement: "hidden", details: "collapsed" },
      tools: { placement: "hidden" },
      agents: { placement: "hidden", details: "collapsed" },
      notices: { placement: "hidden" },
      commentary: { placement: "hidden" },
    },
  },
};

export function isDetailPreset(value: unknown): value is DetailPreset {
  return typeof value === "string" && (detailPresetIds as readonly string[]).includes(value);
}

export function detailOf(preset: DetailPreset | undefined): Detail {
  return detailPresets[preset ?? DEFAULT_DETAIL].value;
}

/** True when some activity is hidden or folded away, so the status line should say what is going on. */
export function hidesActivity(detail: Detail): boolean {
  return (["shell", "edit", "thinking", "tools", "agents"] as const).some(
    (c) => detail[c].placement !== "separate",
  );
}
