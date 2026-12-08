import type * as acp from "@agentclientprotocol/sdk/unstable";

import type { Prefs } from "../../shared/protocol";
import { prefKey } from "../../shared/protocol";
import type { Hub } from "./hub";

/** What the user has chosen that outlives a chat: favourite models, and the model and mode the next chat starts with. */
export class Preferences {
  constructor(private readonly hub: Hub) {}

  get(): Prefs {
    const stored = this.hub.context.globalState.get<Partial<Prefs>>("prefs");
    return { favorites: stored?.favorites ?? {}, defaults: stored?.defaults ?? {} };
  }

  private save(prefs: Prefs): void {
    void this.hub.context.globalState.update("prefs", prefs);
    this.hub.fire({ type: "prefs", prefs });
  }

  setFavorite(agentId: string, configId: string, value: string, favorite: boolean): void {
    const prefs = this.get();
    const key = prefKey(agentId, configId);
    const rest = (prefs.favorites[key] ?? []).filter((v) => v !== value);
    this.save({
      ...prefs,
      favorites: { ...prefs.favorites, [key]: favorite ? [...rest, value] : rest },
    });
  }

  /** What the agent settled on is what the next chat starts with. */
  rememberChoice(agentId: string, options: acp.SessionConfigOption[], configId: string): void {
    const option = options.find((o) => o.id === configId);
    if (!option) return;
    const prefs = this.get();
    this.save({
      ...prefs,
      defaults: { ...prefs.defaults, [prefKey(agentId, configId)]: option.currentValue },
    });
  }
}
