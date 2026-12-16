import { KeyRoundIcon, RotateCcwIcon, SettingsIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { relativeTime } from "@/lib/format";
import { actions, allSessions, sessionTitle, useStore } from "@/lib/store";

import { AgentSuggestions } from "./agent-suggestions";
import { Logo } from "./logo";
import { StatusDot } from "./status-dot";

/** The start page: pick an agent, type a task, or jump back into a recent chat. */
export function Home({ draft = false }: { draft?: boolean }) {
  const store = useStore();
  const agent = store.agents.find((a) => a.id === store.selectedAgentId);
  const recent = allSessions(store)
    .filter((s) => s.agentId === agent?.id)
    .slice(0, 5);
  const folder = store.context?.workspaceName ?? store.context?.cwd.split("/").pop();
  const agentId = agent?.id;
  const status = agent?.status;
  const noAgents = store.agents.length === 0;

  // Start the chosen agent in the background so recent chats and models are ready when needed.
  useEffect(() => {
    if (agentId && status === "idle") actions.startAgent(agentId);
  }, [agentId, status]);

  useEffect(() => {
    if (agentId && status === "ready") actions.listSessions(agentId);
  }, [agentId, status]);

  // Once the agent is ready, open an empty chat behind this screen so its model and mode pickers exist
  // before the first message. (When this screen already sits on top of such a chat, there is nothing to do.)
  useEffect(() => {
    if (!draft && status === "ready") actions.newChat();
  }, [draft, agentId, status]);

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8">
      <div className="flex w-full max-w-md flex-col items-center gap-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Logo className="size-12 text-foreground" />
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              {noAgents ? "Let's set up an agent" : "What should we work on?"}
            </h2>
            {folder && <p className="mt-1 text-ui text-muted-foreground">in {folder}</p>}
          </div>
        </div>

        {agent?.status === "error" && (
          <div className="flex w-full items-start gap-2.5 rounded-lg border border-bad/30 bg-bad/8 px-3 py-2.5 text-ui">
            <TriangleAlertIcon className="mt-px size-4 shrink-0 text-bad" />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-bad">{agent.name} did not start</div>
              <div className="mt-0.5 break-words whitespace-pre-wrap text-muted-foreground">
                {agent.error}
              </div>
            </div>
            <Button variant="outline" size="xs" onClick={() => actions.restartAgent(agent.id)}>
              <RotateCcwIcon /> Retry
            </Button>
          </div>
        )}

        {agent?.status === "auth_required" && (
          <div className="flex w-full flex-col gap-2 rounded-lg border bg-layer-1 px-3 py-2.5 text-ui">
            <div className="flex items-center gap-2 font-medium">
              <KeyRoundIcon className="size-4 text-warn" /> {agent.name} needs you to sign in
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(agent.authMethods ?? []).map((method) => (
                <Button
                  key={method.id}
                  variant="outline"
                  size="sm"
                  onClick={() => actions.authenticate(agent.id, method.id)}
                >
                  {method.name}
                </Button>
              ))}
              <Button variant="ghost" size="sm" onClick={() => actions.restartAgent(agent.id)}>
                <RotateCcwIcon /> Check again
              </Button>
            </div>
          </div>
        )}

        <AgentSuggestions />

        {noAgents && store.suggestions?.length === 0 && (
          <div className="flex w-full flex-col items-center gap-3 text-center text-ui text-muted-foreground">
            <p>
              No agents were found on this computer. Install one or add a custom agent in settings.
            </p>
            <Button variant="outline" size="sm" onClick={() => actions.openSettings("agents")}>
              <SettingsIcon /> Agent settings
            </Button>
          </div>
        )}

        {recent.length > 0 && (
          <div className="w-full">
            <div className="mb-1 px-2 text-xs font-medium text-faint">Recent</div>
            <ul className="flex flex-col">
              {recent.map((meta) => (
                <li key={meta.sessionId}>
                  <button
                    type="button"
                    onClick={() => actions.openSession(meta)}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-ui hover:bg-accent"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {sessionTitle(meta, store.states[meta.sessionId], store.marks)}
                    </span>
                    <span className="shrink-0 text-xs text-faint tabular-nums">
                      {relativeTime(meta.updatedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {agent?.status === "starting" && (
          <div className="flex items-center gap-2 text-ui text-muted-foreground">
            <Spinner className="size-3.5" /> Starting {agent.name}…
          </div>
        )}
        {!draft && store.creating !== null && store.creating === store.navigationId && (
          <div role="status" className="flex items-center gap-2 text-ui text-muted-foreground">
            <Spinner className="size-3.5" /> Opening chat…
          </div>
        )}
        {agent &&
          agent.status === "ready" &&
          !store.creating &&
          recent.length === 0 &&
          store.listing[agent.id] && (
            <div className="flex items-center gap-2 text-ui text-faint">
              <StatusDot status="ready" /> {agent.name} is ready
            </div>
          )}
      </div>
    </div>
  );
}
