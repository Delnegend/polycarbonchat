import { z } from "zod/v4";

import { resolveAgentIcon } from "./agent-icons";
import { bundledAdapter } from "./agents";
import type { AgentConfig } from "./protocol";

/** Environment values stay in the extension host. An editor can replace or remove them by name. */
export type EditableAgent = Omit<AgentConfig, "env"> & { envNames: string[] };

export type AgentSettings = {
  agents: EditableAgent[];
  workspaceAgents: boolean;
  problems?: string[];
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && !value.includes("\0");

const text = (error: string) => z.string({ error }).refine(isText, { error });
const idRequired = "Enter an agent ID.";
const iconError = "Choose a built-in icon or enter an HTTPS or data image URL.";
const argsError = "Each argument must be text.";
const envError = "Enter valid environment variable names and values.";
const removeEnvError = "Invalid environment variables to remove.";

const agentFields = {
  id: text(idRequired).refine((id) => id.trim().length > 0, { error: idRequired }),
  name: text("Enter a valid display name.").optional(),
  command: text("Enter a valid command.").optional(),
  icon: text(iconError).nullable().optional(),
  args: z.array(text(argsError), { error: argsError }).optional(),
};

const environmentObject = z.custom<Record<string, unknown>>(
  (value) => value !== null && typeof value === "object" && !Array.isArray(value),
  "Invalid environment variables.",
);

// Parse entries so Zod keeps every valid variable name, including `__proto__`.
const environmentSchema = environmentObject
  .transform((env) => Object.entries(env))
  .pipe(z.array(z.tuple([z.string().regex(/^[^=\s\0]+$/, envError), text(envError)])))
  .transform((entries) => Object.fromEntries(entries));

const agentConfigSchema = z.object(
  { ...agentFields, env: environmentSchema.optional() },
  { error: idRequired },
);

const launchConfigSchema = agentConfigSchema.refine(
  ({ id, command }) => !!command?.trim() || !!bundledAdapter(id),
  { error: "Enter the command that starts this agent." },
);

const agentEditSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("save"),
      config: launchConfigSchema,
      original: z.object({ ...agentFields, envNames: z.array(z.string()) }).optional(),
      removeEnv: z.array(z.string({ error: removeEnvError }), { error: removeEnvError }),
    }),
    z.object({ kind: z.literal("remove"), id: text("Agent not found.") }),
    z.object({
      kind: z.literal("reorder"),
      ids: z.array(agentFields.id),
      originalIds: z.array(agentFields.id),
    }),
  ],
  { error: "Invalid agent edit." },
);

export const agentSettingsRequestSchema = z.object({
  type: z.literal("agent-settings/change"),
  requestId: text("Invalid agent settings request ID.").min(
    1,
    "Invalid agent settings request ID.",
  ),
  change: z.discriminatedUnion(
    "kind",
    [agentEditSchema, z.object({ kind: z.literal("add"), id: agentFields.id })],
    { error: "Invalid agent settings change." },
  ),
});

export type AgentEdit = z.infer<typeof agentEditSchema>;
export type AgentSettingsRequest = z.infer<typeof agentSettingsRequestSchema>;
export type AgentSettingsChange = AgentSettingsRequest["change"];

const newAgentId = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  .refine((id) => !Object.hasOwn(Object.prototype, id));

const agentEntrySchema = z.looseObject({ id: agentFields.id });

export function agentConfigEntry(value: unknown): z.infer<typeof agentEntrySchema> | undefined {
  return agentEntrySchema.safeParse(value).data;
}

/** Only valid launch configurations reach the agent registry and discovery. */
export function configuredAgents(setting: readonly unknown[] | null | undefined): AgentConfig[] {
  return (setting ?? []).flatMap((entry) => {
    const result = launchConfigSchema.safeParse(entry);
    return result.success ? [result.data] : [];
  });
}

/** Problems from settings.json, without exposing any stored values in error messages. */
export function agentConfigProblem(entry: unknown): string | undefined {
  return launchConfigSchema.safeParse(entry).error?.issues[0]?.message;
}

export function editableAgent({
  id,
  name,
  icon,
  command,
  args,
  env,
}: z.infer<typeof agentEntrySchema>): EditableAgent {
  return {
    id,
    name: isText(name) ? name : undefined,
    icon: icon === null || isText(icon) ? icon : undefined,
    command: isText(command) ? command : undefined,
    args: Array.isArray(args) && args.every(isText) ? args : undefined,
    envNames: Object.keys(environmentObject.safeParse(env).data ?? {}).sort(),
  };
}

function matchesOriginal(
  previous: z.infer<typeof agentEntrySchema>,
  original: EditableAgent,
): boolean {
  const current = editableAgent(previous);
  return (
    current.id === original.id &&
    current.name === original.name &&
    current.icon === original.icon &&
    current.command === original.command &&
    JSON.stringify(current.args) === JSON.stringify(original.args) &&
    JSON.stringify(current.envNames) === JSON.stringify(original.envNames)
  );
}

/** Validates a user edit, preserving other agents and environment values the form did not replace. */
export function editAgentConfigs<T>(agents: readonly T[], input: unknown) {
  const parsed = agentEditSchema.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid agent edit.");
  const edit = parsed.data;
  const entries = agents.map(agentConfigEntry);
  if (edit.kind === "reorder") {
    const groups = new Map<string, T[]>();
    entries.forEach((entry, index) => {
      if (!entry) return;
      const group = groups.get(entry.id);
      if (group) group.push(agents[index]!);
      else groups.set(entry.id, [agents[index]!]);
    });
    if (JSON.stringify(edit.originalIds) !== JSON.stringify([...groups.keys()])) {
      throw new Error("The agent order changed. Try reordering the updated list.");
    }
    if (
      edit.ids.length !== groups.size ||
      new Set(edit.ids).size !== groups.size ||
      edit.ids.some((id) => !groups.has(id))
    ) {
      throw new Error("The new order must include each configured agent once.");
    }
    // Keep malformed entries in place and move the original objects, including stored environment values.
    const reordered = edit.ids.flatMap((id) => groups.get(id)!);
    let index = 0;
    return {
      agents: agents.map((agent, slot) => (entries[slot] ? reordered[index++]! : agent)),
      confirm: null,
    };
  }
  if (edit.kind === "remove") {
    if (!entries.some((agent) => agent?.id === edit.id)) throw new Error("Agent not found.");
    return { agents: agents.filter((_, i) => entries[i]?.id !== edit.id), confirm: "Remove agent" };
  }

  const { config, original, removeEnv } = edit;
  const { id, name, icon, command, args, env: changes = {} } = config;
  const index = entries.findLastIndex((agent) => agent?.id === id);
  const previous = entries[index];
  if (original) {
    if (!previous || !matchesOriginal(previous, original)) {
      throw new Error("This agent changed while you were editing. Go back and reopen it.");
    }
  } else {
    if (!newAgentId.safeParse(id).success) {
      throw new Error("Use letters, numbers, dots, underscores or hyphens for the agent ID.");
    }
    if (previous) throw new Error("An agent with this ID already exists.");
  }
  const program = command?.trim() || undefined;
  if (
    icon !== undefined &&
    icon !== null &&
    icon !== previous?.icon &&
    resolveAgentIcon(icon).kind === "none"
  ) {
    throw new Error(iconError);
  }
  const existingEnv = environmentObject.safeParse(previous?.env).data ?? {};
  const merged = Object.fromEntries([
    ...Object.entries(existingEnv).filter(([key]) => !removeEnv.includes(key)),
    ...Object.entries(changes),
  ]);
  const environment = environmentSchema.safeParse(merged);
  if (!environment.success)
    throw new Error("Replace or remove invalid environment variables before saving.");
  const next: AgentConfig = {
    ...previous,
    id,
    name: name?.trim() || undefined,
    icon,
    command: program,
    args: args?.length ? args : undefined,
    env: Object.keys(environment.data).length ? environment.data : undefined,
  };
  const launchChanged =
    !previous ||
    previous.command !== next.command ||
    JSON.stringify(previous.args === undefined ? [] : previous.args) !==
      JSON.stringify(args ?? []) ||
    JSON.stringify(previous.env === undefined ? {} : previous.env) !== JSON.stringify(merged);
  return {
    agents: previous ? agents.map((agent, i) => (i === index ? next : agent)) : [...agents, next],
    confirm: launchChanged ? "Save settings" : null,
  };
}
