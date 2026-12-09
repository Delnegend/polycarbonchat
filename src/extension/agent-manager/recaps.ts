import { harnessFor } from "../harnesses";
import type { Hub } from "./hub";

/**
 * Showing the recap an agent keeps of a chat, for agents that keep one the protocol cannot carry (see
 * `Harness.recap`). It is looked for when a chat is opened and when a task ends, and told to the chat once.
 */
export class Recaps {
  /** The agents whose recaps were found in a shape not known, which has been said in the log. */
  private readonly warned = new Set<string>();

  constructor(private readonly hub: Hub) {}

  /** Tells the chat its agent's newest recap if it has one the chat has not been told. Never fails. */
  async check(sessionId: string): Promise<void> {
    try {
      const { hub } = this;
      const record = hub.sessions.get(sessionId);
      if (!record) return;
      const runtime = hub.runtimes.get(record.meta.agentId);
      if (!runtime) return;
      const identity = { config: runtime.config, info: runtime.conn?.init.agentInfo };
      const harness = harnessFor(identity);
      if (!harness?.recap) return;

      const { recap, formatChanged } = await harness.recap(identity, sessionId);
      if (formatChanged && !this.warned.has(runtime.config.id)) {
        this.warned.add(runtime.config.id);
        hub.log.warn(
          `${runtime.config.name} wrote recaps in a shape this extension does not know, so they are not shown. Its files may have changed.`,
        );
      }
      // The chat may have been closed while the file was read.
      if (!recap || hub.sessions.get(sessionId) !== record) return;
      if (record.events.some((e) => e.type === "recap" && e.id === recap.id)) return;
      hub.push(sessionId, { type: "recap", id: recap.id, text: recap.text, when: recap.when });
    } catch (error) {
      // A recap is a nicety: whatever goes wrong, the chat goes on without it.
      this.hub.log.warn(`Could not look for a recap of ${sessionId}: ${String(error)}`);
    }
  }
}
