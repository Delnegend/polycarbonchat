import type { SessionEvent, SessionEventBody } from "@shared/protocol";

import { param } from "./params";
import { EFFORT_CHOICES, MODEL_OPTIONS, THINKING_MODELS } from "./fixtures";

export const READY: SessionEventBody = {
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
    {
      id: "effort",
      name: "Reasoning",
      category: "thought_level",
      type: "select",
      currentValue: "medium",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    },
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

export function optionsFor(
  model: string,
  effort: string,
): NonNullable<Extract<SessionEventBody, { type: "ready" }>["configOptions"]> {
  const base = READY.type === "ready" ? (READY.configOptions ?? []) : [];
  const withoutEffort = base.filter((o) => o.category !== "thought_level");
  const updated = withoutEffort.map((o) =>
    o.category === "model" && o.type === "select" ? { ...o, currentValue: model } : o,
  );
  if (!THINKING_MODELS.has(model)) return updated;
  return [
    ...updated,
    {
      id: "effort",
      name: "Reasoning",
      category: "thought_level",
      type: "select" as const,
      currentValue: effort,
      options: EFFORT_CHOICES,
    },
  ];
}

/**
 * What a chat's option (the model, the reasoning level) is set to now: as its last "ready" or option update says.
 */
export function currentOption(
  events: SessionEvent[],
  id: string,
): string | number | boolean | undefined {
  const ready = events.findLast(
    (e) =>
      e.type === "ready" ||
      (e.type === "update" && e.update.sessionUpdate === "config_option_update"),
  );
  const options =
    ready?.type === "ready"
      ? ready.configOptions
      : ready?.type === "update" && ready.update.sessionUpdate === "config_option_update"
        ? ready.update.configOptions
        : [];
  return options?.find((o) => o.id === id)?.currentValue;
}
