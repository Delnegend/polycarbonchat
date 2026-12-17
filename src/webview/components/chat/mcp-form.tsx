import { PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";
import type { EditableMcpServer, McpEdit, McpTransport } from "@shared/mcp-servers";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const FIELD = "grid min-w-0 gap-1.5 text-ui font-medium";
const HINT = "text-xs font-normal text-muted-foreground";

type VariableRow = { key: string; name: string; value?: string; stored: boolean };

/** The form for one MCP server: a program to run, or a web address to connect to. */
export function McpForm({
  server,
  busy,
  error,
  onSave,
  onCancel,
  onRemove,
}: {
  server: EditableMcpServer | null;
  busy: boolean;
  error: string | null;
  onSave: (edit: McpEdit) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const typeId = useId();
  const [name, setName] = useState(server?.name ?? "");
  const [type, setType] = useState<McpTransport>(server?.type ?? "stdio");
  const [command, setCommand] = useState(server?.command ?? "");
  const [args, setArgs] = useState((server?.args ?? []).join("\n"));
  const [url, setUrl] = useState(server?.url ?? "");
  const [variables, setVariables] = useState<VariableRow[]>(() =>
    (server?.variableNames ?? []).map((name) => ({
      key: crypto.randomUUID(),
      name,
      stored: true,
    })),
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const program = type === "stdio";
  const update = (key: string, patch: Partial<VariableRow>) =>
    setVariables((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const names = variables.map((row) => row.name.trim());
        if (names.some((variable) => !variable) || new Set(names).size !== names.length) {
          setLocalError(`Give each ${program ? "environment variable" : "header"} a unique name.`);
          return;
        }
        setLocalError(null);
        const values = Object.fromEntries(
          variables.flatMap((row) =>
            row.stored && row.value === undefined ? [] : [[row.name.trim(), row.value ?? ""]],
          ),
        );
        const common = { name: name.trim(), variables: values };
        onSave({
          kind: "save",
          original: server ?? undefined,
          config: program
            ? {
                ...common,
                type,
                command: command.trim(),
                args: args.split("\n").filter((line) => line.trim()),
              }
            : { ...common, type, url: url.trim() },
          removeVariables: (server?.variableNames ?? []).filter(
            (stored) => !variables.some((row) => row.stored && row.name === stored),
          ),
        });
      }}
    >
      {!server && (
        <div>
          <h3 className="text-sm font-semibold">Add an MCP server</h3>
          <p className="text-xs text-muted-foreground">
            Extra tools for agents, such as a database or issue tracker.
          </p>
        </div>
      )}
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
          <label className={FIELD}>
            Name
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="github"
              required
              autoFocus={!server}
              spellCheck={false}
            />
            <span className={HINT}>Agents show this beside the server's tools.</span>
          </label>
          <div className={FIELD}>
            <label htmlFor={typeId}>Type</label>
            <Select
              value={type}
              onValueChange={(value) => {
                // Environment variables and headers are different things, so one does not carry over to the other.
                if ((value === "stdio") !== program) {
                  setVariables((rows) => rows.filter((row) => !row.stored));
                }
                setType(value as McpTransport);
              }}
            >
              <SelectTrigger id={typeId} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="stdio">Program on this computer</SelectItem>
                <SelectItem value="http">Web address (HTTP)</SelectItem>
                <SelectItem value="sse">Web address (SSE)</SelectItem>
              </SelectContent>
            </Select>
            <span className={HINT}>
              {program
                ? "The agent starts it."
                : "Only given to agents that accept this kind of server."}
            </span>
          </div>
        </div>
        {program ? (
          <>
            <label className={FIELD}>
              Command
              <Input
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                placeholder="npx"
                required
                spellCheck={false}
                className="font-mono text-sm"
              />
              <span className={HINT}>The program name or its absolute path.</span>
            </label>
            <label className={FIELD}>
              Arguments
              <Textarea
                value={args}
                onChange={(event) => setArgs(event.target.value)}
                placeholder={"-y\n@modelcontextprotocol/server-github"}
                rows={3}
                spellCheck={false}
                className="font-mono text-sm"
              />
              <span className={HINT}>One per line.</span>
            </label>
          </>
        ) : (
          <label className={FIELD}>
            Address
            <Input
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://example.com/mcp"
              required
              spellCheck={false}
              className="font-mono text-sm"
            />
          </label>
        )}
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className="text-ui font-medium">
            {program ? "Environment variables" : "Headers"}
          </legend>
          {variables.map((row, index) => (
            <div
              key={row.key}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1.5"
            >
              <Input
                aria-label={`${program ? "Variable" : "Header"} ${index + 1} name`}
                value={row.name}
                readOnly={row.stored}
                placeholder={program ? "NAME" : "Authorization"}
                spellCheck={false}
                autoFocus={!row.stored}
                className="px-2 font-mono text-xs"
                onChange={(event) => update(row.key, { name: event.target.value })}
              />
              <Input
                aria-label={`${program ? "Variable" : "Header"} ${index + 1} value`}
                type="password"
                value={row.value ?? ""}
                placeholder={row.stored ? "Unchanged" : "Value"}
                autoComplete="off"
                className="px-2 text-xs"
                onChange={(event) => update(row.key, { value: event.target.value })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${program ? "variable" : "header"} ${index + 1}`}
                onClick={() => setVariables((rows) => rows.filter((r) => r.key !== row.key))}
              >
                <Trash2Icon />
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="justify-self-start text-muted-foreground hover:text-foreground"
            onClick={() =>
              setVariables((rows) => [
                ...rows,
                { key: crypto.randomUUID(), name: "", stored: false },
              ])
            }
          >
            <PlusIcon /> Add {program ? "variable" : "header"}
          </Button>
          <p className={cn(HINT, "mt-1")}>
            Values are saved in VS Code settings. Leave an existing value unchanged to keep it.
          </p>
        </fieldset>
      </fieldset>
      {(localError || error) && (
        <p role="alert" className="break-words text-ui text-bad">
          {localError ?? error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {onRemove && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-bad hover:text-bad"
            disabled={busy}
            onClick={onRemove}
          >
            <Trash2Icon /> Remove server
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Saving…" : "Save server"}
          </Button>
        </div>
      </div>
    </form>
  );
}
