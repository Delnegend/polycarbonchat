import * as acp from "@agentclientprotocol/sdk/unstable";

import { selectValues } from "../../shared/efforts";
import { prefKey } from "../../shared/protocol";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import { modelFilterFor } from "./model-options";
import type { Preferences } from "./preferences";

/** A chat's mode, model and other settings: changing them, and starting a new chat on the last ones chosen. */
export class SessionConfig {
  constructor(
    private readonly hub: Hub,
    private readonly prefs: Preferences,
  ) {}

  async setMode(sessionId: string, modeId: string): Promise<void> {
    const conn = this.hub.connFor(sessionId);
    await conn.agent.request(acp.methods.agent.session.setMode, { sessionId, modeId });
    this.hub.push(sessionId, {
      type: "update",
      update: { sessionUpdate: "current_mode_update", currentModeId: modeId },
    });
  }

  async setConfig(
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<acp.SessionConfigOption[]> {
    const conn = this.hub.connFor(sessionId);
    const response = await conn.agent.request(
      acp.methods.agent.session.setConfigOption,
      typeof value === "boolean"
        ? { sessionId, configId, type: "boolean", value }
        : { sessionId, configId, value },
    );
    this.hub.push(sessionId, {
      type: "update",
      update: { sessionUpdate: "config_option_update", configOptions: response.configOptions },
    });
    const record = this.hub.sessions.get(sessionId);
    if (record) this.prefs.rememberChoice(record.meta.agentId, response.configOptions, configId);
    return response.configOptions;
  }

  /** Changes the model and, once the agent has settled on it, the reasoning level it offers. */
  async setModel(
    sessionId: string,
    configId: string,
    value: string,
    effort?: { configId: string; value: string },
  ): Promise<void> {
    const options = await this.setConfig(sessionId, configId, value);
    if (!effort) return;
    const target = options.find((o) => o.id === effort.configId && o.type === "select");
    const offered =
      target?.type === "select" && selectValues(target).some((c) => c.value === effort.value);
    if (offered) await this.setConfig(sessionId, effort.configId, effort.value);
  }

  /** Starts a new chat on the model, mode and so on the user last chose, when the agent still offers them. */
  async applyDefaults(
    sessionId: string,
    agentId: string,
    initial: acp.SessionConfigOption[] | null | undefined,
  ): Promise<void> {
    const { defaults } = this.prefs.get();
    const keep = modelFilterFor(this.hub.runtime(agentId).config);
    let options = initial ?? [];
    // Two passes: changing the model can add or change other settings (such as the reasoning level).
    for (let pass = 0; pass < 2; pass++) {
      for (const id of options.map((o) => o.id)) {
        const option = options.find((o) => o.id === id);
        const wanted = option && defaults[prefKey(agentId, id)];
        if (!option || wanted === undefined || wanted === option.currentValue) continue;
        const offered =
          option.type === "boolean"
            ? typeof wanted === "boolean"
            : typeof wanted === "string" &&
              !(option.category === "model" && keep && !keep(wanted)) &&
              selectValues(option).some((c) => c.value === wanted);
        if (!offered) continue;
        try {
          options = await this.setConfig(sessionId, id, wanted);
        } catch (error) {
          this.hub.log.warn(`Could not restore ${id}=${String(wanted)}: ${errorMessage(error)}`);
        }
      }
    }
  }
}
