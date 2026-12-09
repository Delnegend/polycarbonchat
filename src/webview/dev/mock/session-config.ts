import { selectValues } from "@shared/efforts";
import { prefKey, type Prefs } from "@shared/protocol";
import type { SessionEvent, SessionEventBody } from "@shared/protocol";

import { param } from "./params";
import { EFFORT_CHOICES, MODEL_OPTIONS, THINKING_MODELS } from "./fixtures";

type Ready = Extract<SessionEventBody, { type: "ready" }>;
type Options = NonNullable<Ready["configOptions"]>;
const EFFORT = {
  id: "effort",
  name: "Reasoning",
  category: "thought_level",
  type: "select",
  currentValue: "medium",
  options: EFFORT_CHOICES,
} satisfies Options[number];

export const READY: Ready = {
  type: "ready",
  modes: {
    currentModeId: "build",
    availableModes: [
      { id: "build", name: "Build", description: "Make changes to files" },
      { id: "plan", name: "Plan", description: "Read only, propose a plan" },
    ],
  },
  configOptions: [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "anthropic/claude-sonnet-5-5",
      options: MODEL_OPTIONS,
    },
    EFFORT,
    // `?more=1` adds an option that is not on the toolbar, so it goes in the `...` menu (as Claude Code's does).
    ...(param("more") === "1"
      ? [
          {
            id: "ultracode",
            name: "Ultracode",
            description: "Dynamic workflows on every task, at any effort level",
            category: "workflow",
            type: "select" as const,
            currentValue: "off",
            options: [
              { value: "off", name: "Off" },
              { value: "on", name: "On" },
            ],
          },
        ]
      : []),
  ],
};

export const COMMANDS: SessionEventBody = {
  type: "update",
  update: {
    sessionUpdate: "available_commands_update",
    availableCommands: [
      { name: "init", description: "guided AGENTS.md setup" },
      { name: "review", description: "review changes [commit|branch|pr]" },
      { name: "compact", description: "Compact the session" },
    ],
  },
};

/** Change an offered option, rebuilding only the model-dependent effort control. */
export function changeOption(
  options: Options,
  id: string,
  value: string | boolean,
): Options | undefined {
  const target = options.find((o) => o.id === id);
  if (!target) return;
  if (target.type === "boolean") {
    if (typeof value !== "boolean") return;
    return options.map((o) => (o.id === id ? { ...target, currentValue: value } : o));
  }
  if (typeof value !== "string" || !selectValues(target).some((choice) => choice.value === value))
    return;
  const updated = options.map((o) => (o.id === id ? { ...target, currentValue: value } : o));
  if (target.category !== "model") return updated;
  if (!THINKING_MODELS.has(value)) return updated.filter((o) => o.id !== "effort");
  if (updated.some((o) => o.id === "effort")) return updated;
  return [...updated, EFFORT];
}

export function currentOptions(events: SessionEvent[]): Options {
  const event = events.findLast(
    (e) =>
      (e.type === "ready" && e.configOptions != null) ||
      (e.type === "update" && !e.subagentId && e.update.sessionUpdate === "config_option_update"),
  );
  if (event?.type === "ready") return event.configOptions ?? [];
  if (event?.type === "update" && event.update.sessionUpdate === "config_option_update") {
    return event.update.configOptions;
  }
  return [];
}

/** Match live new-session defaults: changing the model can reveal another offered option. */
export function applyDefaults(
  agentId: string,
  script: SessionEventBody[],
  defaults: Prefs["defaults"],
): SessionEventBody[] {
  return script.map((event) => {
    if (event.type !== "ready" || !event.configOptions) return event;
    let options = event.configOptions;
    for (let pass = 0; pass < 2; pass++) {
      for (const option of options) {
        const value = defaults[prefKey(agentId, option.id)];
        if (
          (typeof value === "string" || typeof value === "boolean") &&
          value !== option.currentValue
        ) {
          options = changeOption(options, option.id, value) ?? options;
        }
      }
    }
    return options === event.configOptions ? event : { ...event, configOptions: options };
  });
}
