import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { EditableMcpServer, McpEdit } from "@shared/mcp-servers";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { bridge } from "@/lib/bridge";
import { useStore } from "@/lib/store";

import { McpForm } from "./mcp-form";

const KIND = { stdio: "Program", http: "HTTP", sse: "SSE" } as const;

export function McpSettingsPanel({ active }: { active: boolean }) {
  const settings = useStore((s) => s.mcpSettings);
  const [editor, setEditor] = useState<EditableMcpServer | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: McpEdit["kind"]; message: string } | null>(null);
  const request = useRef<{ id: string; kind: McpEdit["kind"] } | null>(null);
  const openTrigger = useRef<HTMLButtonElement>(null);

  useEffect(
    () =>
      bridge.listen((message) => {
        const pending = request.current;
        if (message.type !== "mcp-settings/result" || message.requestId !== pending?.id) return;
        request.current = null;
        setBusy(false);
        setError(message.error ? { kind: pending.kind, message: message.error } : null);
        if (message.saved && pending.kind !== "toggle") {
          if (pending.kind === "save") openTrigger.current?.focus();
          setEditor(null);
        }
      }),
    [],
  );

  useEffect(() => {
    if (active) bridge.post({ type: "mcp-settings/read" });
  }, [active]);

  const change = (edit: McpEdit) => {
    if (request.current) return;
    const requestId = crypto.randomUUID();
    request.current = { id: requestId, kind: edit.kind };
    setBusy(true);
    setError(null);
    bridge.post({ type: "mcp-settings/change", requestId, change: edit });
  };
  const openEditor = (server: EditableMcpServer | "new" | null) => {
    if (request.current) return;
    setError(null);
    setEditor(server);
  };

  if (!settings)
    return (
      <p role="status" className="flex items-center gap-2 text-ui text-muted-foreground">
        <Spinner /> Loading MCP servers…
      </p>
    );
  if (editor === "new") {
    return (
      <McpForm
        server={null}
        busy={busy}
        error={error?.message ?? null}
        onSave={change}
        onCancel={() => openEditor(null)}
      />
    );
  }

  const editing = typeof editor === "object" && editor ? editor.name : undefined;
  const editError = error?.kind === "save" || error?.kind === "remove" ? error.message : null;

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="MCP servers" className="rounded-lg border bg-layer-1">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
          <div>
            <h3 className="text-sm font-semibold">MCP servers</h3>
            <p className="text-xs text-muted-foreground">
              {settings.workspaceServers
                ? "Saved for this workspace"
                : "Saved in your VS Code user settings"}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => openEditor("new")}
          >
            <PlusIcon /> Add server
          </Button>
        </div>
        <p className="px-3.5 pb-3 text-xs text-muted-foreground">
          Extra tools for agents. They apply to chats you open after changing them. A web server is
          only given to agents that accept that kind.
        </p>
        {settings.servers.length ? (
          <ul className="divide-y border-t">
            {settings.servers.map((server) => {
              const expanded = editing === server.name;
              return (
                <McpRow
                  key={server.name}
                  server={server}
                  busy={busy}
                  expanded={expanded}
                  toggleRef={expanded ? openTrigger : undefined}
                  onOpenChange={(open) => openEditor(open ? server : null)}
                  onToggle={(enabled) => change({ kind: "toggle", name: server.name, enabled })}
                >
                  <McpForm
                    server={expanded ? editor : server}
                    busy={busy}
                    error={expanded ? editError : null}
                    onSave={change}
                    onCancel={() => {
                      openTrigger.current?.focus();
                      openEditor(null);
                    }}
                    onRemove={() => change({ kind: "remove", name: server.name })}
                  />
                </McpRow>
              );
            })}
          </ul>
        ) : (
          <p className="border-t px-3.5 py-3 text-ui text-muted-foreground">
            No servers yet. The browser tools have their own switch in the Chat tab.
          </p>
        )}
      </section>
      {!!settings.problems?.length && (
        <section
          aria-label="MCP settings problems"
          className="rounded-lg border bg-layer-1 px-3.5 py-3"
        >
          <h3 className="text-sm font-semibold">MCP settings to fix</h3>
          <ul className="my-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {settings.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => bridge.post({ type: "mcp-settings/open-json" })}
          >
            Open settings JSON
          </Button>
        </section>
      )}
      {error && (!editError || !settings.servers.some((s) => s.name === editing)) && (
        <p role="alert" className="break-words text-ui text-bad">
          {error.message}
        </p>
      )}
    </div>
  );
}

function McpRow({
  server,
  busy,
  expanded,
  toggleRef,
  onOpenChange,
  onToggle,
  children,
}: {
  server: EditableMcpServer;
  busy: boolean;
  expanded: boolean;
  toggleRef?: React.Ref<HTMLButtonElement>;
  onOpenChange: (open: boolean) => void;
  onToggle: (enabled: boolean) => void;
  children: React.ReactNode;
}) {
  const summary =
    server.type === "stdio"
      ? [server.command, ...(server.args ?? [])].join(" ")
      : (server.url ?? "");
  return (
    <Collapsible asChild open={expanded} onOpenChange={onOpenChange}>
      <li className="bg-layer-1">
        <div className="flex min-w-0 items-center gap-2 px-3.5 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-ui font-medium" title={server.name}>
                {server.name}
              </span>
              <Badge variant="secondary" className="h-4 rounded-sm px-1.5 py-0 text-[10px]/none">
                {KIND[server.type]}
              </Badge>
            </div>
            <div className="truncate font-mono text-xs text-muted-foreground" title={summary}>
              {summary}
            </div>
          </div>
          <input
            type="checkbox"
            role="switch"
            aria-label={`Use ${server.name}`}
            title={server.enabled ? "On: given to agents" : "Off: not given to agents"}
            className="size-4 shrink-0 cursor-pointer accent-primary"
            checked={server.enabled}
            disabled={busy}
            onChange={(event) => onToggle(event.target.checked)}
          />
          <CollapsibleTrigger asChild>
            <Button
              ref={toggleRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              title={expanded ? "Hide server settings" : "Show server settings"}
              aria-label={`Settings for ${server.name}`}
              aria-disabled={busy}
              className="group/mcp-toggle text-muted-foreground hover:text-foreground aria-disabled:opacity-50 data-[state=open]:text-foreground"
            >
              <ChevronRightIcon className="transition-transform group-data-[state=open]/mcp-toggle:rotate-90 motion-reduce:transition-none" />
            </Button>
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent inert={!expanded} className="overflow-hidden">
          <div className="border-t bg-background px-3.5 py-4">{children}</div>
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}
