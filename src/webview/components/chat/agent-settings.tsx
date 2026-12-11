import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronRightIcon, GripVerticalIcon, PlusIcon, ScanSearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { resolveAgent, usesBundledAdapter, type ResolvedAgent } from "@shared/agents";
import type { AgentSettingsChange, EditableAgent } from "@shared/agent-settings";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Spinner } from "@/components/ui/spinner";
import { bridge } from "@/lib/bridge";
import { actions, useStore } from "@/lib/store";

import { AgentForm } from "./agent-form";
import { AgentIcon } from "./agent-icon";

export function AgentSettingsPanel({ active }: { active: boolean }) {
  const settings = useStore((s) => s.agentSettings);
  const configured = settings?.agents;
  const defaultId = useStore((s) => s.defaultAgentId);
  const detected = useStore((s) => s.detectedAgents);
  const [editor, setEditor] = useState<EditableAgent | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [error, setError] = useState<{ kind: AgentSettingsChange["kind"]; message: string } | null>(
    null,
  );
  const request = useRef<{ id: string; kind: AgentSettingsChange["kind"] } | null>(null);
  const openTrigger = useRef<HTMLButtonElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(
    () =>
      bridge.listen((message) => {
        const pending = request.current;
        if (message.type !== "agent-settings/result" || message.requestId !== pending?.id) return;
        request.current = null;
        setBusy(false);
        setPendingOrder(null);
        setError(message.error ? { kind: pending.kind, message: message.error } : null);
        if (message.saved && (pending.kind === "save" || pending.kind === "remove")) {
          if (pending.kind === "save") openTrigger.current?.focus();
          setEditor(null);
        }
      }),
    [],
  );

  useEffect(() => {
    if (active) bridge.post({ type: "agent-settings/read" });
  }, [active]);
  useEffect(() => {
    if (active && configured) actions.scanAgents(true);
  }, [active, configured]);

  const change = (edit: AgentSettingsChange) => {
    if (request.current) return;
    const requestId = crypto.randomUUID();
    request.current = { id: requestId, kind: edit.kind };
    setBusy(true);
    setError(null);
    bridge.post({ type: "agent-settings/change", requestId, change: edit });
  };
  const openEditor = (agent: EditableAgent | "new" | null) => {
    if (request.current) return;
    setError(null);
    setEditor(agent);
  };

  if (!settings)
    return (
      <p role="status" className="flex items-center gap-2 text-ui text-muted-foreground">
        <Spinner /> Loading agents…
      </p>
    );
  if (editor === "new") {
    return (
      <AgentForm
        agent={null}
        busy={busy}
        error={error?.message ?? null}
        onSave={change}
        onCancel={() => openEditor(null)}
      />
    );
  }

  const found = detected?.filter(
    (agent) => !agent.added && !settings.agents.some((configured) => configured.id === agent.id),
  );
  const byId = new Map(settings.agents.map((agent) => [agent.id, agent]));
  const ids = [...byId.keys()];
  const order =
    pendingOrder?.length === ids.length && pendingOrder.every((id) => byId.has(id))
      ? pendingOrder
      : ids;
  const canReorder = ids.length > 1;
  const editError = error?.kind === "save" || error?.kind === "remove" ? error.message : null;

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Configured agents" className="rounded-lg border bg-layer-1">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
          <div>
            <h3 className="text-sm font-semibold">Configured agents</h3>
            <p className="text-xs text-muted-foreground">
              {settings.workspaceAgents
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
            <PlusIcon /> Add custom
          </Button>
        </div>
        {canReorder && (
          <p className="px-3.5 pb-3 text-xs text-muted-foreground">
            Drag to reorder. The first agent with a valid configuration is the default.
          </p>
        )}
        {ids.length ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={({ active, over }) => {
              if (request.current || !over || active.id === over.id) return;
              const from = ids.indexOf(String(active.id));
              const to = ids.indexOf(String(over.id));
              if (from < 0 || to < 0) return;
              const next = arrayMove(ids, from, to);
              setPendingOrder(next);
              change({ kind: "reorder", ids: next, originalIds: ids });
            }}
          >
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ul className="divide-y border-t">
                {order.map((id) => {
                  const agent = byId.get(id)!;
                  const expanded = editor?.id === id;
                  return (
                    <ConfiguredAgentRow
                      key={id}
                      agent={resolveAgent(agent)}
                      isDefault={id === defaultId}
                      canReorder={canReorder}
                      busy={busy}
                      expanded={expanded}
                      toggleRef={expanded ? openTrigger : undefined}
                      onOpenChange={(open) => openEditor(open ? agent : null)}
                    >
                      <AgentForm
                        agent={expanded ? editor : agent}
                        busy={busy}
                        error={expanded ? editError : null}
                        onSave={change}
                        onCancel={() => {
                          openTrigger.current?.focus();
                          openEditor(null);
                        }}
                        onRemove={() => change({ kind: "remove", id })}
                      />
                    </ConfiguredAgentRow>
                  );
                })}
              </ul>
            </SortableContext>
          </DndContext>
        ) : (
          <p className="border-t px-3.5 py-3 text-ui text-muted-foreground">
            Add an installed agent below or set up a custom command.
          </p>
        )}
      </section>
      {!!settings.problems?.length && (
        <section
          aria-label="Agent settings problems"
          className="rounded-lg border bg-layer-1 px-3.5 py-3"
        >
          <h3 className="text-sm font-semibold">Agent settings to fix</h3>
          <ul className="my-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {settings.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => bridge.post({ type: "agent-settings/open-json" })}
          >
            Open settings JSON
          </Button>
        </section>
      )}
      {error && (!editError || !settings.agents.some((agent) => agent.id === editor?.id)) && (
        <p role="alert" className="break-words text-ui text-bad">
          {error.message}
        </p>
      )}
      <section aria-label="Installed agents" className="rounded-lg border bg-layer-1">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
          <h3 className="text-sm font-semibold">Installed agents</h3>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={found === undefined}
            onClick={() => {
              setError(null);
              actions.scanAgents(true);
            }}
          >
            <ScanSearchIcon /> Scan again
          </Button>
        </div>
        {!found?.length ? (
          <p
            role="status"
            className="flex items-center gap-2 border-t px-3.5 py-3 text-ui text-muted-foreground"
          >
            {found ? (
              "No more supported agents found on this computer."
            ) : (
              <>
                <Spinner /> Looking for agents…
              </>
            )}
          </p>
        ) : (
          <ul className="divide-y border-t">
            {found.map((agent) => (
              <li key={agent.id}>
                <AgentRow agent={agent}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    aria-label={`Add ${agent.name}`}
                    disabled={busy}
                    onClick={() => change({ kind: "add", id: agent.id })}
                  >
                    <PlusIcon /> Add
                  </Button>
                </AgentRow>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ConfiguredAgentRow({
  agent,
  isDefault,
  canReorder,
  busy,
  expanded,
  toggleRef,
  onOpenChange,
  children,
}: {
  agent: ResolvedAgent;
  isDefault: boolean;
  canReorder: boolean;
  busy: boolean;
  expanded: boolean;
  toggleRef?: React.Ref<HTMLButtonElement>;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: agent.id, disabled: !canReorder || busy });

  return (
    <Collapsible asChild open={expanded} onOpenChange={onOpenChange}>
      <li
        ref={setNodeRef}
        data-dragging={isDragging || undefined}
        className="relative bg-layer-1 motion-reduce:transition-none! data-dragging:z-10 data-dragging:shadow-floating"
        style={{ transform: CSS.Translate.toString(transform), transition }}
      >
        <AgentRow agent={agent} isDefault={isDefault}>
          {canReorder && (
            <Button
              ref={setActivatorNodeRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              title="Drag to reorder"
              aria-label={`Reorder ${agent.name}`}
              data-agent-drag-handle
              className="cursor-grab touch-none text-muted-foreground hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 aria-pressed:cursor-grabbing"
              {...attributes}
              {...listeners}
            >
              <GripVerticalIcon />
            </Button>
          )}
          <CollapsibleTrigger asChild>
            <Button
              ref={toggleRef}
              type="button"
              variant="ghost"
              size="icon-sm"
              title={expanded ? "Hide agent settings" : "Show agent settings"}
              aria-label={`Settings for ${agent.name}`}
              aria-disabled={busy}
              className="group/agent-toggle text-muted-foreground hover:text-foreground aria-disabled:opacity-50 data-[state=open]:text-foreground"
            >
              <ChevronRightIcon className="transition-transform group-data-[state=open]/agent-toggle:rotate-90 motion-reduce:transition-none" />
            </Button>
          </CollapsibleTrigger>
        </AgentRow>
        <CollapsibleContent inert={!expanded} className="overflow-hidden">
          <div className="border-t bg-background px-3.5 py-4">{children}</div>
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}

function AgentRow({
  agent,
  isDefault = false,
  children,
}: {
  agent: ResolvedAgent;
  isDefault?: boolean;
  children: ReactNode;
}) {
  const command = [agent.command, ...(agent.args ?? [])].filter(Boolean).join(" ");
  return (
    <div className="flex min-w-0 items-center gap-2 px-3.5 py-2">
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-md bg-layer-2"
      >
        <AgentIcon agent={agent} fallback="generic" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-ui font-medium" title={`${agent.name} (${agent.id})`}>
          {agent.name}
        </div>
        <div className="flex items-center gap-1.5">
          {isDefault && (
            <Badge variant="secondary" className="h-4 rounded-sm px-1.5 py-0 text-[10px]/none">
              Default
            </Badge>
          )}
          <div className="truncate font-mono text-xs text-muted-foreground" title={command}>
            {usesBundledAdapter(agent) ? "Bundled adapter" : command || "Command required"}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}
