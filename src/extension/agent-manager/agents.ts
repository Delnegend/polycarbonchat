import { resolveAgentIcon } from "../../shared/agent-icons";
import { configuredAgents } from "../../shared/agent-settings";
import { resolveAgent } from "../../shared/agents";
import type { AgentState } from "../../shared/protocol";
import { readAgentConfigs } from "../agent-settings";
import { harnessFor } from "../harnesses";
import type { Hub } from "./hub";
import type { Runtime } from "./types";

/** The agents the user has set up: which exist, what the chat shows for each, and which one is the default. */
export class AgentRegistry {
  private order = new Set<string>();

  constructor(private readonly hub: Hub) {}

  /** Brings the registry in line with the settings and hands back runtimes to shut down. */
  sync(): Runtime[] {
    const { runtimes, log } = this.hub;
    const configs = configuredAgents(readAgentConfigs()).map(resolveAgent);
    this.order = new Set(configs.map((c) => c.id));
    const removed: Runtime[] = [];
    for (const [id, runtime] of runtimes) {
      if (!this.order.has(id)) {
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
    return [...this.order].map((id) => this.hub.runtimes.get(id)!.state);
  }

  defaultAgentId(): string | null {
    return this.order.values().next().value ?? null;
  }
}
