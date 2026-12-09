import { prefKey, type Prefs } from "./protocol";

/** Update one favorite without touching other agents, picker groups, or defaults. */
export function withFavorite(
  prefs: Prefs,
  agentId: string,
  configId: string,
  value: string,
  favorite: boolean,
): Prefs {
  const key = prefKey(agentId, configId);
  const rest = (prefs.favorites[key] ?? []).filter((v) => v !== value);
  return { ...prefs, favorites: { ...prefs.favorites, [key]: favorite ? [...rest, value] : rest } };
}
