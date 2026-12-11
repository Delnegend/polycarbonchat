import * as vscode from "vscode";

import { resolveAgentIcon } from "../../shared/agent-icons";
import { configuredAgents, resolveAgent, type ResolvedAgent } from "../../shared/agents";
import type { AgentConfig, AgentState } from "../../shared/protocol";
import { harnessFor } from "../harnesses";
import type { Hub } from "./hub";
import type { Runtime } from "./types";

/** The agents the user has set up: which exist, what the chat shows for each, and which one is the default. */
export class AgentRegistry {
  constructor(private readonly hub: Hub) {}

  /** The agents from the settings (or the defaults), with the name and icon filled in where left out. */
  private configured(): ResolvedAgent[] {
    const configured = vscode.workspace
      .getConfiguration("polycarbonchat")
      .get<AgentConfig[]>("agents");
    return configuredAgents(configured).map(resolveAgent);
  }

  /** Brings the registry in line with the settings and hands back runtimes to shut down. */
  sync(): Runtime[] {
    const { runtimes, log } = this.hub;
    const configs = this.configured();
    const ids = new Set(configs.map((c) => c.id));
    const removed: Runtime[] = [];
    for (const [id, runtime] of runtimes) {
      if (!ids.has(id)) {
        runtimes.delete(id);
        removed.push(runtime);
      }
    }
    for (const config of configs) {
      const icon = resolveAgentIcon(config.icon);
      if (icon.kind === "none" && icon.unrecognised) {
        log.warn(
          `Agent "${config.id}": icon "${icon.unrecognised}" is not a built-in icon or an https:// or data:image/ link, so its name is shown instead.`,
        );
      }
      const existing = runtimes.get(config.id);
      if (existing) {
        existing.configured = config;
        // Changes to the executable, arguments and environment take effect together on restart.
        const { name, icon } = config;
        existing.config =
          existing.conn || existing.starting ? { ...existing.config, name, icon } : config;
        existing.state = {
          ...existing.state,
          name,
          icon,
          editing: harnessFor({ config: existing.config })?.editing,
        };
      } else {
        runtimes.set(config.id, {
          config,
          configured: config,
          state: {
            id: config.id,
            name: config.name,
            icon: config.icon,
            editing: harnessFor({ config })?.editing,
            status: "idle",
          },
          conn: null,
          starting: null,
          removed: new AbortController(),
        });
      }
    }
    return removed;
  }

  states(): AgentState[] {
    return [...this.hub.runtimes.values()].map((r) => r.state);
  }

  defaultAgentId(): string | null {
    const wanted =
      vscode.workspace.getConfiguration("polycarbonchat").get<string>("defaultAgent") ||
      this.hub.context.globalState.get<string>("lastAgent");
    if (wanted && this.hub.runtimes.has(wanted)) return wanted;
    return this.hub.runtimes.keys().next().value ?? null;
  }

  setDefault(agentId: string): void {
    void this.hub.context.globalState.update("lastAgent", agentId);
  }
}
