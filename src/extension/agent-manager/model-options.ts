import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { AgentConfig } from "../../shared/protocol";

const keepCoDevModel = (value: string) => !value.startsWith("opencode/");

/** CoDev reports its name as OpenCode over ACP. Identify it by its launch settings instead. */
export function modelFilterFor({ id, command }: AgentConfig) {
  const executable = command
    ?.split(/[\\/]/)
    .pop()
    ?.replace(/\.(exe|cmd|bat)$/i, "")
    .toLowerCase();
  if (executable === "opencode") return undefined;
  return executable === "codev" || id === "codev" || id === "codev-code"
    ? keepCoDevModel
    : undefined;
}

export function filterModelOptions(
  configOptions: acp.SessionConfigOption[],
  keep: (value: string) => boolean,
): acp.SessionConfigOption[] {
  return configOptions.map((option) => {
    if (option.type !== "select" || option.category !== "model") return option;
    const { options } = option;
    // Keep currentValue as reported, even if the model is no longer offered in the picker.
    if (options.every((entry) => "group" in entry)) {
      return {
        ...option,
        options: options.flatMap((group) => {
          const retained = group.options.filter(({ value }) => keep(value));
          if (!retained.length) return [];
          return [
            retained.length === group.options.length ? group : { ...group, options: retained },
          ];
        }),
      };
    }
    const retained = options.filter((entry) => "value" in entry && keep(entry.value));
    return retained.length === options.length ? option : { ...option, options: retained };
  });
}
