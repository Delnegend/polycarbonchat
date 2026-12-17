import { z } from "zod/v4";

import { BROWSER_SERVER_NAME } from "./browser";

/**
 * The MCP servers the user configured (`polycarbonchat.mcpServers`): extra tools handed to an agent when a chat is
 * opened. A server is a program to run on this computer (`stdio`) or a web address to connect to (`http`, or the
 * older `sse`).
 */
export type McpTransport = "stdio" | "http" | "sse";

/** A valid server, as the host hands it to an agent. */
export type McpServerConfig = { name: string; enabled: boolean } & (
  | { type: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { type: "http" | "sse"; url: string; headers: Record<string, string> }
);

/**
 * What the editor sees of a server. The values of environment variables and headers (which often hold tokens) stay in
 * the extension host: the editor gets their names, and can replace or remove a value by name.
 */
export type EditableMcpServer = {
  name: string;
  type: McpTransport;
  enabled: boolean;
  command?: string;
  args?: string[];
  url?: string;
  variableNames: string[];
};

export type McpSettings = {
  servers: EditableMcpServer[];
  workspaceServers: boolean;
  problems?: string[];
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && !value.includes("\0");

const text = (error: string) => z.string({ error }).refine(isText, { error });
const nameError = "Enter a name for this server.";
const commandError = "Enter the command that starts this server.";
const urlError = "Enter a web address that starts with http:// or https://.";
const argsError = "Each argument must be text.";
const variableError = "Enter valid variable names and values.";

const name = text(nameError)
  .refine((value) => value.trim().length > 0, { error: nameError })
  .refine((value) => value !== BROWSER_SERVER_NAME, {
    error: `"${BROWSER_SERVER_NAME}" is the built-in browser server. Use another name.`,
  });
const enabled = z.boolean({ error: "Enabled must be true or false." }).optional();
const command = text(commandError).refine((value) => value.trim().length > 0, {
  error: commandError,
});
const args = z.array(text(argsError), { error: argsError });
const url = text(urlError).refine(
  (value) => {
    try {
      const { protocol } = new URL(value);
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  },
  { error: urlError },
);

// Parse entries so Zod keeps every valid name, including `__proto__`.
const variables = z
  .custom<Record<string, unknown>>(
    (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    variableError,
  )
  .transform((object) => Object.entries(object))
  .pipe(z.array(z.tuple([z.string().regex(/^[^=\s\0]+$/, variableError), text(variableError)])))
  .transform((entries) => Object.fromEntries(entries));

/** `type` is optional in the setting: an entry with a `url` is a web server, anything else a program. */
const withType = (value: unknown) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && !("type" in value)
    ? { ...value, type: "url" in value ? "http" : "stdio" }
    : value;
const typeError = { error: 'The type must be "stdio", "http" or "sse".' };

const storedSchema = z.preprocess(
  withType,
  z.discriminatedUnion(
    "type",
    [
      z.object({
        name,
        enabled,
        type: z.literal("stdio"),
        command,
        args: args.default([]),
        env: variables.default({}),
      }),
      z.object({
        name,
        enabled,
        type: z.enum(["http", "sse"]),
        url,
        headers: variables.default({}),
      }),
    ],
    typeError,
  ),
);

/** What the editor sends. The variables are the environment variables of a program, or the headers of a web server. */
const saveSchema = z.discriminatedUnion(
  "type",
  [
    z.object({
      name,
      enabled,
      type: z.literal("stdio"),
      command,
      args: args.default([]),
      variables: variables.default({}),
    }),
    z.object({
      name,
      enabled,
      type: z.enum(["http", "sse"]),
      url,
      variables: variables.default({}),
    }),
  ],
  typeError,
);

const editSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("save"),
      config: saveSchema,
      original: z
        .object({
          name: z.string(),
          type: z.string(),
          enabled: z.boolean(),
          command: z.string().optional(),
          args: z.array(z.string()).optional(),
          url: z.string().optional(),
          variableNames: z.array(z.string()),
        })
        .optional(),
      removeVariables: z.array(z.string({ error: variableError }), { error: variableError }),
    }),
    z.object({ kind: z.literal("remove"), name: text("Server not found.") }),
    z.object({ kind: z.literal("toggle"), name: text("Server not found."), enabled: z.boolean() }),
  ],
  { error: "Invalid MCP server edit." },
);

export const mcpSettingsRequestSchema = z.object({
  type: z.literal("mcp-settings/change"),
  requestId: text("Invalid MCP settings request ID.").min(1, "Invalid MCP settings request ID."),
  change: editSchema,
});

export type McpEdit = z.infer<typeof editSchema>;
export type McpSettingsRequest = z.infer<typeof mcpSettingsRequestSchema>;

const newServerName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  .refine((value) => !Object.hasOwn(Object.prototype, value));

/** The entry's name, for finding it in the list even when the rest of it is broken. */
function entryName(entry: unknown): string | undefined {
  const value = (entry as { name?: unknown } | null | undefined)?.name;
  return typeof value === "string" ? value : undefined;
}

/** Why an entry in settings.json cannot be used, without repeating any stored value. */
function mcpServerProblem(entry: unknown): string | undefined {
  return storedSchema.safeParse(entry).error?.issues[0]?.message;
}

/** The servers that are usable, whether or not they are switched on. The last of several with one name wins. */
export function configuredMcpServers(
  setting: readonly unknown[] | null | undefined,
): McpServerConfig[] {
  const byName = new Map<string, McpServerConfig>();
  for (const entry of setting ?? []) {
    const parsed = storedSchema.safeParse(entry);
    if (!parsed.success) continue;
    const { enabled: on, ...rest } = parsed.data;
    byName.set(rest.name, { ...rest, enabled: on !== false } as McpServerConfig);
  }
  return [...byName.values()];
}

export function editableMcpServer(server: McpServerConfig): EditableMcpServer {
  const base = { name: server.name, type: server.type, enabled: server.enabled };
  const names = (record: Record<string, string>) => Object.keys(record).sort();
  return server.type === "stdio"
    ? { ...base, command: server.command, args: server.args, variableNames: names(server.env) }
    : { ...base, url: server.url, variableNames: names(server.headers) };
}

/** Everything the settings tab shows: the servers (without their secret values) and what is wrong with the rest. */
export function describeMcpSettings(setting: unknown, workspaceServers: boolean): McpSettings {
  const problems: string[] = [];
  if (setting !== undefined && !Array.isArray(setting)) {
    problems.push("The MCP servers setting must be a list.");
  }
  const entries: unknown[] = Array.isArray(setting) ? setting : [];
  for (const [index, entry] of entries.entries()) {
    const problem = mcpServerProblem(entry);
    if (problem) problems.push(`MCP server entry ${index + 1}: ${problem}`);
  }
  return {
    servers: configuredMcpServers(entries).map(editableMcpServer),
    workspaceServers,
    ...(problems.length ? { problems } : {}),
  };
}

const sameList = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

function matchesOriginal(
  previous: McpServerConfig | undefined,
  original: NonNullable<Extract<McpEdit, { kind: "save" }>["original"]>,
): boolean {
  if (!previous) return false;
  const current = editableMcpServer(previous);
  return (
    current.name === original.name &&
    current.type === original.type &&
    current.enabled === original.enabled &&
    current.command === original.command &&
    sameList(current.args, original.args) &&
    current.url === original.url &&
    sameList(current.variableNames, original.variableNames)
  );
}

/** The setting's entry for a server. What is left at its default (a program, switched on) is left out. */
function storedEntry(server: McpServerConfig): Record<string, unknown> {
  const { name: serverName, enabled: on } = server;
  return server.type === "stdio"
    ? {
        name: serverName,
        type: "stdio",
        command: server.command,
        ...(server.args.length ? { args: server.args } : {}),
        ...(Object.keys(server.env).length ? { env: server.env } : {}),
        ...(on ? {} : { enabled: false }),
      }
    : {
        name: serverName,
        type: server.type,
        url: server.url,
        ...(Object.keys(server.headers).length ? { headers: server.headers } : {}),
        ...(on ? {} : { enabled: false }),
      };
}

/**
 * Validates a user edit and returns the new list. Entries the editor cannot read stay where they are, and the stored
 * values of variables the form did not replace are kept.
 */
export function editMcpServers(setting: readonly unknown[], input: unknown) {
  const parsed = editSchema.safeParse(input);
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid MCP server edit.");
  const edit = parsed.data;
  const valid = setting.map((entry) => storedSchema.safeParse(entry).data);
  const lastIndex = (wanted: string) =>
    setting.findLastIndex((entry) => entryName(entry) === wanted);

  if (edit.kind === "remove") {
    if (lastIndex(edit.name) < 0) throw new Error("Server not found.");
    return {
      servers: setting.filter((entry) => entryName(entry) !== edit.name),
      confirm: "Remove server",
    };
  }
  if (edit.kind === "toggle") {
    const index = lastIndex(edit.name);
    if (index < 0 || !valid[index]) throw new Error("Server not found.");
    const { enabled: _, ...rest } = setting[index] as Record<string, unknown>;
    const servers = [...setting];
    servers[index] = edit.enabled ? rest : { ...rest, enabled: false };
    return { servers, confirm: null };
  }

  const { config, original, removeVariables } = edit;
  const configured = configuredMcpServers(setting);
  const byName = new Map(configured.map((server) => [server.name, server]));
  const previous = byName.get(original?.name ?? config.name);
  if (original) {
    if (!matchesOriginal(previous, original)) {
      throw new Error("This server changed while you were editing. Go back and reopen it.");
    }
  }
  if (!original || original.name !== config.name) {
    if (!newServerName.safeParse(config.name).success) {
      throw new Error("Use letters, numbers, dots, underscores or hyphens for the server name.");
    }
    if (byName.has(config.name)) throw new Error("A server with this name already exists.");
  }

  // Variables the form left alone keep their stored value, unless they moved to a kind of server that cannot hold them.
  const kept = Object.fromEntries(
    Object.entries(
      previous && (previous.type === "stdio") === (config.type === "stdio")
        ? previous.type === "stdio"
          ? previous.env
          : previous.headers
        : {},
    ).filter(([key]) => !removeVariables.includes(key)),
  );
  const merged = { ...kept, ...config.variables };
  const on = config.enabled ?? previous?.enabled ?? true;
  const server: McpServerConfig =
    config.type === "stdio"
      ? {
          name: config.name,
          enabled: on,
          type: "stdio",
          command: config.command.trim(),
          args: config.args,
          env: merged,
        }
      : {
          name: config.name,
          enabled: on,
          type: config.type,
          url: config.url.trim(),
          headers: merged,
        };

  const index = original ? lastIndex(original.name) : -1;
  const servers = setting.filter(
    (entry, i) =>
      i === index || (entryName(entry) !== original?.name && entryName(entry) !== config.name),
  );
  const at = servers.indexOf(setting[index]);
  if (index >= 0 && at >= 0) servers[at] = storedEntry(server);
  else servers.push(storedEntry(server));
  return {
    servers,
    confirm: server.type === "stdio" ? "Save and allow this program" : "Save server",
  };
}
