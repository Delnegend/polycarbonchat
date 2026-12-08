import { KNOWN_AGENTS, programsToFind, savedConfig, suggestAgents } from "../shared/agent-catalog";
import type { AgentSuggestion } from "../shared/agent-catalog";
import type { AgentConfig } from "../shared/protocol";
import { findPrograms, type Found } from "./agent-scan";

/**
 * Finds the agents installed on this computer that are not set up yet, and sets up the ones the user picks. Where
 * the settings and the "no thanks" list are kept is handed in, so this knows nothing of VS Code.
 */
export class AgentSetup {
  constructor(
    private readonly options: {
      /** The agents in the `polycarbonchat.agents` setting. */
      read: () => AgentConfig[];
      write: (agents: AgentConfig[]) => PromiseLike<void>;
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
      configured: read(),
      dismissed: everything ? [] : dismissed.read(),
    });
  }

  /**
   * Sets up these agents. Only the ids are taken from the caller: what is saved comes from the scan, so nothing the
   * chat sends can put a command of its own into the settings. Returns the ids that were added.
   */
  async add(ids: readonly string[], everything = false): Promise<string[]> {
    const wanted = (await this.suggestions(everything)).filter(
      (s) => ids.includes(s.id) && !s.added,
    );
    if (wanted.length === 0) return [];
    const toSave = wanted.map(savedConfig);
    await this.options.write([...this.options.read(), ...toSave]);
    return wanted.map((s) => s.id);
  }

  /** Stops offering these agents. Only ids of agents that exist are kept. */
  async dismiss(ids: readonly string[]): Promise<void> {
    const known = new Set(KNOWN_AGENTS.map((a) => a.id));
    const now = this.options.dismissed.read();
    const next = [...new Set([...now, ...ids.filter((id) => known.has(id))])];
    if (next.length !== now.length) await this.options.dismissed.write(next);
  }
}
