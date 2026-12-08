import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { EffortInfo } from "./protocol";

type SelectOption = Extract<acp.SessionConfigOption, { type: "select" }>;

export function selectValues(
  option: SelectOption,
): { value: string; name: string; description?: string | null }[] {
  return option.options.flatMap((entry) => ("group" in entry ? entry.options : [entry]));
}

export function modelOptionOf(
  options: readonly acp.SessionConfigOption[],
): SelectOption | undefined {
  return options.find((o): o is SelectOption => o.category === "model" && o.type === "select");
}

/** The reasoning-effort setting an agent currently offers, or null when it offers none (for this model). */
export function effortInfoOf(options: readonly acp.SessionConfigOption[]): EffortInfo | null {
  const option = options.find(
    (o): o is SelectOption => o.category === "thought_level" && o.type === "select",
  );
  if (!option) return null;
  const choices = selectValues(option);
  if (choices.length === 0) return null;
  return {
    configId: option.id,
    name: option.name,
    options: choices.map(({ value, name, description }) => ({ value, name, description })),
  };
}

/**
 * The names of the mode and the model a chat is on right now ("Build", "GPT-5 (OpenAI)"), as the pickers show
 * them. An agent offers its mode either as a setting or as a separate list of modes.
 */
export function chosenLabels(
  modes: acp.SessionModeState | null,
  options: readonly acp.SessionConfigOption[],
): { mode?: string; model?: string } {
  const nameOf = (category: string): string | undefined => {
    const option = options.find(
      (o): o is SelectOption => o.category === category && o.type === "select",
    );
    return option && selectValues(option).find((c) => c.value === option.currentValue)?.name;
  };
  return {
    mode: nameOf("mode") ?? modes?.availableModes.find((m) => m.id === modes.currentModeId)?.name,
    model: nameOf("model"),
  };
}
