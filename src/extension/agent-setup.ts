import { KNOWN_AGENTS, programsToFind, savedConfig, suggestAgents } from "../shared/agent-catalog";
import type { AgentSuggestion } from "../shared/agent-catalog";
import {
  agentConfigEntry,
  configuredAgents,
  editAgentConfigs,
  type AgentEdit,
} from "../shared/agent-settings";
import { findPrograms, type Found } from "./agent-scan";

/**
 * Finds the agents installed on this computer that are not set up yet, and sets up the ones the user picks. Where
 * the settings and the "no thanks" list are kept is handed in, so this knows nothing of VS Code.
 */
export class AgentSetup {
  private writes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly options: {
      /** The agents in the `polycarbonchat.agents` setting. */
      read: () => unknown[];
      write: (agents: unknown[]) => PromiseLike<void>;
      /** The ids the user said no thanks to. */
      dismissed: { read: () => string[]; write: (ids: string[]) => PromiseLike<void> | void };
      find?: (names: readonly string[]) => Promise<Map<string, Found>>;
    },
  ) {}

  /** The agents found, including those already set up. `everything` includes the ones the user said no thanks to. */
  async suggestions(everything = false): Promise<AgentSuggestion[]> {
    const { read, dismissed, find = findPrograms } = this.options;
    const found = await find(programsToFind());
    return suggestAgents({
      // A program on the PATH is started by its name; one found only in an install folder, by its full path.
      locate: (program) => {
        const at = found.get(program);
        return at ? (at.onPath ? program : at.path) : null;
      },
      configured: configuredAgents(read()),
      dismissed: everything ? [] : dismissed.read(),
    });
  }

  /**
   * Sets up these agents. Only the ids are taken from the caller: what is saved comes from the scan, so nothing the
   * chat sends can put a command of its own into the settings. Returns the ids that were added.
   */
  async add(ids: readonly string[], everything = false): Promise<string[]> {
    return this.writeInOrder(async () => {
      const suggestions = await this.suggestions(everything);
      const current = this.options.read();
      const idsInSettings = new Set(current.map((entry) => agentConfigEntry(entry)?.id));
      const wanted = suggestions.filter(
        (s) => ids.includes(s.id) && !s.added && !idsInSettings.has(s.id),
      );
      if (wanted.length === 0) return [];
      await this.options.write([...current, ...wanted.map(savedConfig)]);
      return wanted.map((s) => s.id);
    });
  }

  /** Custom commands are different from detected ones: the host confirms any new way of starting an agent. */
  edit(edit: AgentEdit, approve: (action: string) => PromiseLike<boolean>): Promise<boolean> {
    return this.writeInOrder(async () => {
      const current = this.options.read();
      const { agents, confirm } = editAgentConfigs(current, edit);
      if (confirm && !(await approve(confirm))) return false;
      if (JSON.stringify(current) !== JSON.stringify(this.options.read())) {
        throw new Error("The agent settings changed. Reopen the editor and try again.");
      }
      await this.options.write(agents);
      return true;
    });
  }

  /** Discovery and edits both write the same settings array, including from different views. */
  private writeInOrder<T>(write: () => Promise<T>): Promise<T> {
    const next = this.writes.then(write);
    this.writes = next.catch(() => undefined);
    return next;
  }

  /** Stops offering these agents. Only ids of agents that exist are kept. */
  async dismiss(ids: readonly string[]): Promise<void> {
    const known = new Set(KNOWN_AGENTS.map((a) => a.id));
    const now = this.options.dismissed.read();
    const next = [...new Set([...now, ...ids.filter((id) => known.has(id))])];
    if (next.length !== now.length) await this.options.dismissed.write(next);
  }
}
