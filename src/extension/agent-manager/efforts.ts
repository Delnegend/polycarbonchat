import * as acp from "@agentclientprotocol/sdk/unstable";

import { effortInfoOf, modelOptionOf, selectValues } from "../../shared/efforts";
import type { ModelEfforts } from "../../shared/protocol";
import { getContext } from "../workspace";
import type { BlankChats } from "./blank-chats";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import { modelFilterFor } from "./model-options";

/** The reasoning levels each model offers, which an agent only reveals once the model is selected. */
export class Efforts {
  private readonly discovering = new Set<string>();

  constructor(
    private readonly hub: Hub,
    private readonly blanks: BlankChats,
  ) {}

  private cache(): Record<string, { models: string; efforts: ModelEfforts }> {
    return this.hub.context.globalState.get("efforts") ?? {};
  }

  cached(): Record<string, ModelEfforts> {
    return Object.fromEntries(
      Object.entries(this.cache()).map(([agentId, entry]) => [agentId, entry.efforts]),
    );
  }

  /**
   * Agents only reveal a model's reasoning levels once it is selected. To let the picker show them for every
   * model, switch a chat through the models once and remember what each offered. Nothing is sent to a model.
   * The models on offer are read from the empty chat that is held ready anyway. Trying each one changes a
   * chat's model, so that is done in a chat of its own, which is kept (or deleted, if the agent can) and not
   * opened again until the agent's models change.
   */
  async discover(agentId: string): Promise<void> {
    const { hub } = this;
    if (this.discovering.has(agentId)) return;
    const conn = hub.runtimes.get(agentId)?.conn;
    if (!conn) return;
    this.discovering.add(agentId);
    let probeId: string | undefined;
    try {
      const cwd = getContext().cwd;
      const { response: ready } = await this.blanks.ensureBlank(conn, agentId, cwd);
      const model = modelOptionOf(ready.configOptions ?? []);
      if (!model) return;
      const keep = modelFilterFor(conn.config);
      const values = selectValues(model)
        .filter(({ value }) => !keep || keep(value))
        .map(({ value }) => value);
      if (!values.length) return;
      const signature = values.join("|");
      const cached = this.cache()[agentId];
      if (cached?.models === signature) {
        hub.fire({ type: "efforts", agentId, efforts: cached.efforts, done: true });
        return;
      }
      const probe = await this.blanks.openBlank(conn, agentId, cwd, "probe");
      probeId = probe.sessionId;
      const efforts: ModelEfforts = {};
      let failures = 0;
      for (const [index, value] of values.entries()) {
        try {
          const response = await conn.agent.request(acp.methods.agent.session.setConfigOption, {
            sessionId: probe.sessionId,
            configId: model.id,
            value,
          });
          efforts[value] = effortInfoOf(response.configOptions);
          failures = 0;
        } catch (error) {
          hub.log.warn(`Could not read reasoning levels for ${value}: ${errorMessage(error)}`);
          if (++failures >= 3) break;
        }
        if (index % 8 === 7) {
          hub.fire({ type: "efforts", agentId, efforts: { ...efforts }, done: false });
        }
      }
      if (failures < 3) {
        void hub.context.globalState.update("efforts", {
          ...this.cache(),
          [agentId]: { models: signature, efforts },
        });
      }
      hub.fire({ type: "efforts", agentId, efforts, done: true });
    } catch (error) {
      hub.log.warn(`Could not read reasoning levels for ${agentId}: ${errorMessage(error)}`);
      hub.fire({ type: "efforts", agentId, efforts: {}, done: true });
    } finally {
      if (probeId) await this.blanks.discardRemote(conn, probeId);
      this.discovering.delete(agentId);
    }
  }
}
