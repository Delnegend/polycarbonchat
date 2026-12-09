import { savedConfig, suggestAgents } from "@shared/agent-catalog";
import type { AgentConfig, AgentState } from "@shared/protocol";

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

  const programs: Record<string, string> = {
    opencode: "opencode",
    agy: "agy",
    goose: "goose",
    cline: "/home/me/.local/bin/cline",
  };
  const scanEnabled = param("found") !== "0";
  const configured: AgentConfig[] = agents.map(({ id }) => ({ id, command: id }));
  const dismissed = new Set<string>();
  const scan = () =>
    suggestAgents({
      configured,
      dismissed: [...dismissed],
      locate: (program) => (scanEnabled ? (programs[program] ?? null) : null),
    });
  let defaultId = agents[0]?.id ?? null;
  const list = (): AgentState[] => agents.map((a) => ({ ...a }));
  const broadcast = () => emit({ type: "agents", agents: list(), defaultAgentId: defaultId });
  const announceFound = () => emit({ type: "agents/found", suggestions: scan() });
  let signedIn = false;
  const starting = new Map<string, ReturnType<typeof setTimeout>>();

  const setAgent = (id: string, patch: Partial<AgentState>) => {
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    Object.assign(agent, patch);
    emit({ type: "agent", agent: { ...agent } });
  };

  const start = (agentId: string, restarted = false) => {
    const agent = agents.find((a) => a.id === agentId);
    if (
      !agent ||
      agent.status === "ready" ||
      agent.status === "starting" ||
      agent.status === "auth_required"
    )
      return;
    setAgent(agentId, { status: "starting", error: undefined, authMethods: undefined });
    starting.set(
      agentId,
      setTimeout(() => {
        starting.delete(agentId);
        if (agentId === ERROR_AGENT) {
          setAgent(agentId, {
            status: "error",
            error:
              'Could not find "npx". Install it, or fix the command in the polycarbonchat.agents setting.',
          });
        } else if (agentId === SIGN_IN_AGENT && !signedIn) {
          setAgent(agentId, {
            status: "auth_required",
            authMethods: [{ id: "login", name: "Sign in" }],
          });
        } else {
          setAgent(agentId, { status: "ready" });
          if (restarted)
            emit({ type: "toast", level: "info", message: `${agent.name} restarted.` });
        }
      }, START_MS),
    );
  };

  const handle: Handler = (message) => {
    switch (message.type) {
      case "agent/start":
        start(message.agentId);
        return true;
      case "agent/restart":
        clearTimeout(starting.get(message.agentId));
        // Stopped and started again, so it goes through "starting" even when it was ready.
        setAgent(message.agentId, { status: "idle", error: undefined });
        start(message.agentId, true);
        return true;
      case "agent/authenticate": {
        const agent = agents.find((a) => a.id === message.agentId);
        if (
          agent?.status === "auth_required" &&
          agent.authMethods?.some((m) => m.id === message.methodId)
        ) {
          signedIn = true;
          setAgent(agent.id, { status: "ready", authMethods: undefined });
        } else {
          emit({ type: "toast", level: "error", message: "That sign-in method is not available." });
        }
        return true;
      }
      case "agent/default":
        if (agents.some((a) => a.id === message.agentId)) {
          defaultId = message.agentId;
          broadcast();
        }
        return true;
      case "agents/scan":
        announceFound();
        return true;
      case "agents/add": {
        for (const suggestion of scan()) {
          if (suggestion.added || !message.ids.includes(suggestion.id)) continue;
          const config = savedConfig(suggestion);
          configured.push(config);
          agents.push({ id: config.id, ...pickNameAndIcon(config), status: "idle" });
          defaultId ??= config.id;
        }
        broadcast();
        announceFound();
        return true;
      }
      case "agents/dismiss":
        for (const suggestion of scan()) {
          if (!suggestion.added && message.ids.includes(suggestion.id))
            dismissed.add(suggestion.id);
        }
        announceFound();
        return true;
      default:
        return false;
    }
  };

  return {
    handle,
    setAgent,
    list,
    defaultId: () => defaultId,
    isEmpty: () => agents.length === 0,
  };
}
