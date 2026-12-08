import type { AgentSuggestion } from "@shared/agent-catalog";
import type { AgentState } from "@shared/protocol";

import { AGENTS, pickNameAndIcon } from "./fixtures";
import type { Emit, Handler } from "./handler";
import { param } from "./params";

/** How long the fake agent takes to start. */
const START_MS = 700;

/** What start-up ends in, for the agents that do not simply become ready (to see how each is shown). */
const ERROR_AGENT = "codex";
const SIGN_IN_AGENT = "aider";

/**
 * The agents the chat can use, and the ones "found on this computer" that are not set up yet.
 * `?agents=1` shows a single agent, to check the + button without a menu. `?agents=0` shows none, as on first use.
 * `?found=0` finds none, to see the start page without the card.
 */
export function createAgents(emit: Emit) {
  const agentsParam = param("agents");
  const agents = (agentsParam === "0" ? [] : agentsParam === "1" ? AGENTS.slice(0, 1) : AGENTS).map(
    (a) => ({ ...a }),
  );

  // OpenCode is listed as already set up whenever the harness has agents, to show how those look.
  let found: AgentSuggestion[] =
    param("found") === "0"
      ? []
      : [
          { id: "opencode", command: "opencode", args: ["acp"], added: agents.length > 0 },
          { id: "agy", command: "agy", args: ["acp"], added: false },
          { id: "goose", command: "goose", args: ["acp"], added: false },
          // Found only in an install folder, so it is started by its full path (shown when the card is hovered).
          { id: "cline", command: "/home/me/.local/bin/cline", args: ["--acp"], added: false },
        ].map((config) => ({ ...config, ...pickNameAndIcon(config) }));

  const setAgent = (id: string, patch: Partial<AgentState>) => {
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    Object.assign(agent, patch);
    emit({ type: "agent", agent: { ...agent } });
  };

  const start = (agentId: string, restarted = false) => {
    const agent = agents.find((a) => a.id === agentId);
    if (!agent || agent.status === "ready" || agent.status === "starting") return;
    setAgent(agentId, { status: "starting", error: undefined });
    setTimeout(() => {
      if (agentId === ERROR_AGENT) {
        setAgent(agentId, {
          status: "error",
          error:
            'Could not find "npx". Install it, or fix the command in the polycarbonchat.agents setting.',
        });
      } else if (agentId === SIGN_IN_AGENT) {
        setAgent(agentId, {
          status: "auth_required",
          authMethods: [{ id: "login", name: "Sign in" }],
        });
      } else {
        setAgent(agentId, { status: "ready" });
        if (restarted) emit({ type: "toast", level: "info", message: `${agent.name} restarted.` });
      }
    }, START_MS);
  };

  const handle: Handler = (message) => {
    switch (message.type) {
      case "agent/start":
        start(message.agentId);
        return true;
      case "agent/restart":
        // Stopped and started again, so it goes through "starting" even when it was ready.
        setAgent(message.agentId, { status: "idle", error: undefined });
        start(message.agentId, true);
        return true;
      case "agents/scan":
        emit({ type: "agents/found", suggestions: found });
        return true;
      case "agents/add": {
        const added = found.filter((a) => message.ids.includes(a.id) && !a.added);
        found = found.map((a) => (message.ids.includes(a.id) ? { ...a, added: true } : a));
        for (const { id, name, icon } of added) agents.push({ id, name, icon, status: "idle" });
        emit({
          type: "agents",
          agents: agents.map((a) => ({ ...a })),
          defaultAgentId: agents[0]?.id ?? null,
        });
        emit({ type: "agents/found", suggestions: found });
        return true;
      }
      case "agents/dismiss":
        found = found.filter((a) => a.added || !message.ids.includes(a.id));
        emit({ type: "agents/found", suggestions: found });
        return true;
      default:
        return false;
    }
  };

  return {
    handle,
    setAgent,
    /** The agents as the chat is told of them. */
    list: (): AgentState[] => agents.map((a) => ({ ...a })),
    isEmpty: () => agents.length === 0,
  };
}
