import { PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AGENT_ICON_IDS, AGENT_NAMES, resolveAgentIcon } from "@shared/agent-icons";
import type { AgentEdit, EditableAgent } from "@shared/agent-settings";
import { bundledAdapter } from "@shared/agents";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

const FIELD = "grid min-w-0 gap-1.5 text-ui font-medium";
const HINT = "text-xs font-normal text-muted-foreground";
const newKey = () => crypto.randomUUID();

type FieldRow = { key: string; added?: boolean; removing?: boolean };
type ArgumentRow = FieldRow & { value: string };
type VariableRow = FieldRow & { name: string; value?: string; stored: boolean };

function AnimatedFieldRow({
  row,
  onRemoved,
  children,
}: {
  row: FieldRow;
  onRemoved: () => void;
  children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!row.removing || !element.current) return;
    // Wait for the exit transition, or clean up immediately with reduced motion.
    let cancelled = false;
    void Promise.allSettled(
      element.current.getAnimations().map((animation) => animation.finished),
    ).then(() => {
      if (!cancelled) onRemoved();
    });
    return () => {
      cancelled = true;
    };
  }, [row.removing, onRemoved]);

  return (
    <div
      ref={element}
      inert={row.removing}
      className={cn(
        "grid min-w-0 motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-out",
        row.removing ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
        row.added && "motion-safe:starting:grid-rows-[0fr] motion-safe:starting:opacity-0",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="pt-1.5">{children}</div>
      </div>
    </div>
  );
}

export function AgentForm({
  agent,
  busy,
  error,
  onSave,
  onCancel,
  onRemove,
}: {
  agent: EditableAgent | null;
  busy: boolean;
  error: string | null;
  onSave: (edit: AgentEdit) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const originalIcon = resolveAgentIcon(agent?.icon);
  const iconId = useId();
  const [customId, setCustomId] = useState("");
  const id = agent?.id ?? customId.trim();
  const [name, setName] = useState(agent?.name ?? "");
  const [command, setCommand] = useState(agent?.command ?? "");
  const [icon, setIcon] = useState(
    agent?.icon === null
      ? "none"
      : originalIcon.kind === "builtin"
        ? originalIcon.id
        : agent?.icon
          ? "image"
          : "auto",
  );
  const [image, setImage] = useState(originalIcon.kind === "builtin" ? "" : (agent?.icon ?? ""));
  const [args, setArgs] = useState<ArgumentRow[]>(() =>
    (agent?.args ?? []).map((value) => ({ key: newKey(), value })),
  );
  const [env, setEnv] = useState<VariableRow[]>(() =>
    (agent?.envNames ?? []).map((name) => ({
      key: newKey(),
      name,
      stored: true,
    })),
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const bundled = !!bundledAdapter(id);

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        const activeEnv = env.filter((row) => !row.removing);
        const names = activeEnv.map((row) => row.name.trim());
        if (names.some((name) => !name) || new Set(names).size !== names.length) {
          setLocalError("Give each environment variable a unique name.");
          return;
        }
        setLocalError(null);
        onSave({
          kind: "save",
          original: agent ?? undefined,
          config: {
            id,
            name: name.trim() || undefined,
            command: command.trim() || undefined,
            args: args.filter((row) => !row.removing).map((row) => row.value),
            icon:
              icon === "auto"
                ? undefined
                : icon === "none"
                  ? null
                  : icon === "image"
                    ? image.trim()
                    : icon,
            env: Object.fromEntries(
              activeEnv.flatMap((row) =>
                row.stored && row.value === undefined ? [] : [[row.name.trim(), row.value ?? ""]],
              ),
            ),
          },
          removeEnv: (agent?.envNames ?? []).filter(
            (name) => !activeEnv.some((row) => row.stored && row.name === name),
          ),
        });
      }}
    >
      {!agent && (
        <div>
          <h3 className="text-sm font-semibold">Add a custom agent</h3>
          <p className="text-xs text-muted-foreground">
            Set up how PolycarbonChat starts this ACP agent.
          </p>
        </div>
      )}
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {!agent && (
          <label className={FIELD}>
            Agent ID
            <Input
              value={customId}
              onChange={(event) => setCustomId(event.target.value)}
              placeholder="my-agent"
              required
              autoFocus
            />
            <span className={HINT}>Your chats and model choices use this ID.</span>
          </label>
        )}
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-3">
          <label className={FIELD}>
            Display name
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Automatic"
            />
          </label>
          <label className={FIELD}>
            Command
            <Input
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              required={!bundled}
              placeholder={bundled ? "Use the bundled adapter" : "Program name or absolute path"}
              spellCheck={false}
              className="font-mono text-sm"
            />
            <span className={HINT}>
              {bundled
                ? "Leave blank to use the bundled adapter."
                : "Enter the executable here and put its arguments below."}
            </span>
          </label>
        </div>
        <fieldset className="grid min-w-0">
          <legend className="text-ui font-medium">Arguments</legend>
          {args.map((row, index) => (
            <AnimatedFieldRow
              key={row.key}
              row={row}
              onRemoved={() => setArgs((rows) => rows.filter((arg) => arg.key !== row.key))}
            >
              <div className="flex items-center gap-1.5">
                <Input
                  type="text"
                  aria-label={`Argument ${index + 1}`}
                  value={row.value}
                  onChange={(event) =>
                    setArgs(
                      args.map((arg) =>
                        arg.key === row.key ? { ...arg, value: event.target.value } : arg,
                      ),
                    )
                  }
                  placeholder="acp"
                  spellCheck={false}
                  autoFocus={row.added}
                  className="h-8 font-mono text-sm"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove argument ${index + 1}`}
                  onClick={() =>
                    setArgs((rows) =>
                      rows.map((arg) => (arg.key === row.key ? { ...arg, removing: true } : arg)),
                    )
                  }
                >
                  <Trash2Icon />
                </Button>
              </div>
            </AnimatedFieldRow>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="mt-1.5 justify-self-start text-muted-foreground hover:text-foreground"
            onClick={() => {
              const key = newKey();
              setArgs((rows) => [...rows, { key, value: "", added: true }]);
            }}
          >
            <PlusIcon /> Add argument
          </Button>
        </fieldset>
        <fieldset className="grid min-w-0">
          <legend className="text-ui font-medium">Environment variables</legend>
          {env.map((row, index) => (
            <AnimatedFieldRow
              key={row.key}
              row={row}
              onRemoved={() =>
                setEnv((rows) => rows.filter((variable) => variable.key !== row.key))
              }
            >
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-1.5">
                <Input
                  aria-label={`Variable ${index + 1} name`}
                  value={row.name}
                  readOnly={row.stored}
                  placeholder="NAME"
                  spellCheck={false}
                  autoFocus={row.added}
                  className="px-2 font-mono text-xs"
                  onChange={(event) =>
                    setEnv(
                      env.map((e) => (e.key === row.key ? { ...e, name: event.target.value } : e)),
                    )
                  }
                />
                <Input
                  aria-label={`Variable ${index + 1} value`}
                  type="password"
                  value={row.value ?? ""}
                  placeholder={row.stored ? "Unchanged" : "Value"}
                  autoComplete="off"
                  className="px-2 text-xs"
                  onChange={(event) =>
                    setEnv(
                      env.map((e) => (e.key === row.key ? { ...e, value: event.target.value } : e)),
                    )
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove variable ${index + 1}`}
                  onClick={() =>
                    setEnv((rows) =>
                      rows.map((variable) =>
                        variable.key === row.key ? { ...variable, removing: true } : variable,
                      ),
                    )
                  }
                >
                  <Trash2Icon />
                </Button>
              </div>
            </AnimatedFieldRow>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="mt-1.5 justify-self-start text-muted-foreground hover:text-foreground"
            onClick={() => {
              const key = newKey();
              setEnv((rows) => [...rows, { key, name: "", stored: false, added: true }]);
            }}
          >
            <PlusIcon /> Add variable
          </Button>
          <p className={cn(HINT, "mt-1.5")}>
            Values are saved in VS Code settings. Leave an existing value unchanged to keep it.
          </p>
        </fieldset>
        <div className={FIELD}>
          <label htmlFor={iconId}>Icon</label>
          <Select value={icon} onValueChange={setIcon} disabled={busy}>
            <SelectTrigger id={iconId} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Automatic</SelectItem>
              <SelectItem value="none">Show name instead</SelectItem>
              <SelectItem value="image">Custom image</SelectItem>
              {AGENT_ICON_IDS.map((id) => (
                <SelectItem key={id} value={id}>
                  {AGENT_NAMES[id]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {icon === "image" && (
          <label className={FIELD}>
            Image URL{" "}
            <Input
              value={image}
              onChange={(event) => setImage(event.target.value)}
              placeholder="https://…"
              required
            />
          </label>
        )}
      </fieldset>
      <p className={HINT}>
        Restart a running agent to apply changes to its command, arguments, or environment.
      </p>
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
            <Trash2Icon /> Remove agent
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Saving…" : "Save agent"}
          </Button>
        </div>
      </div>
    </form>
  );
}
