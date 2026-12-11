import { savedConfig, suggestAgents } from "@shared/agent-catalog";
import { editAgentConfigs, editableAgent } from "@shared/agent-settings";
import type { AgentState } from "@shared/protocol";

import { AGENTS, AGENT_SETTINGS, pickNameAndIcon } from "./fixtures";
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
export function createAgents(emit: Emit, closeChats: (agentId: string) => void) {
  const agentsParam = param("agents");
  const agents = (agentsParam === "0" ? [] : agentsParam === "1" ? AGENTS.slice(0, 1) : AGENTS).map(
    (a) => ({ ...a }),
  );

  const programs: Record<string, string> = {
    opencode: "opencode",
    codev: "codev",
    agy: "agy",
    goose: "goose",
    cline: "/home/me/.local/bin/cline",
  };
  const scanEnabled = param("found") !== "0";
  let configured = AGENT_SETTINGS.filter(({ id }) => agents.some((agent) => agent.id === id));
  const dismissed = new Set<string>();
  const scan = (includeDismissed?: true) =>
    suggestAgents({
      configured,
      dismissed: includeDismissed ? [] : [...dismissed],
      locate: (program) => (scanEnabled ? (programs[program] ?? null) : null),
    });
  const defaultId = () => agents[0]?.id ?? null;
  const list = (): AgentState[] => agents.map((a) => ({ ...a }));
  const broadcast = (selectDefault?: true) =>
    emit({
      type: "agents",
      agents: list(),
      defaultAgentId: defaultId(),
      ...(selectDefault ? { selectDefault } : {}),
    });
  const announceFound = (includeDismissed?: true) =>
    emit({
      type: "agents/found",
      suggestions: scan(includeDismissed),
      ...(includeDismissed ? { includeDismissed } : {}),
    });
  const announceSettings = () =>
    emit({
      type: "agent-settings",
      settings: { agents: configured.map(editableAgent), workspaceAgents: false },
    });
  const add = (ids: string[], includeDismissed?: true) => {
    const wanted = scan(includeDismissed).filter(
      (suggestion) => !suggestion.added && ids.includes(suggestion.id),
    );
    for (const suggestion of wanted) {
      const config = savedConfig(suggestion);
      configured.push(config);
      agents.push({ id: config.id, ...pickNameAndIcon(config), status: "idle" });
    }
    return wanted.length > 0;
  };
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
      case "agents/scan":
        announceFound(message.includeDismissed);
        return true;
      case "agents/add": {
        add(message.ids);
        broadcast();
        announceFound();
        announceSettings();
        return true;
      }
      case "agents/dismiss":
        for (const suggestion of scan()) {
          if (!suggestion.added && message.ids.includes(suggestion.id))
            dismissed.add(suggestion.id);
        }
        announceFound();
        return true;
      case "agent-settings/read":
        announceSettings();
        return true;
      case "agent-settings/change": {
        const { change, requestId } = message;
        const previousDefault = defaultId();
        try {
          if (change.kind === "add") {
            if (!add([change.id], true))
              throw new Error("This agent is no longer available to add. Scan again.");
          } else {
            configured = editAgentConfigs(configured, change).agents;
            if (change.kind === "remove") {
              clearTimeout(starting.get(change.id));
              starting.delete(change.id);
              agents.splice(
                agents.findIndex((agent) => agent.id === change.id),
                1,
              );
              closeChats(change.id);
            } else if (change.kind === "save") {
              const config = configured.find((agent) => agent.id === change.config.id)!;
              const existing = agents.find((agent) => agent.id === config.id);
              if (existing) Object.assign(existing, pickNameAndIcon(config));
              else agents.push({ id: config.id, ...pickNameAndIcon(config), status: "idle" });
            } else {
              const byId = new Map(agents.map((agent) => [agent.id, agent]));
              agents.splice(0, agents.length, ...configured.map(({ id }) => byId.get(id)!));
            }
          }
          broadcast(defaultId() && defaultId() !== previousDefault ? true : undefined);
          announceSettings();
          announceFound();
          emit({ type: "agent-settings/result", requestId, saved: true });
        } catch (error) {
          emit({
            type: "agent-settings/result",
            requestId,
            saved: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
        return true;
      }
      default:
        return false;
    }
  };

  return {
    handle,
    setAgent,
    list,
    defaultId,
    isEmpty: () => agents.length === 0,
  };
}
