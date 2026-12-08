import type * as acp from "@agentclientprotocol/sdk/unstable";
import { fuzzyScore } from "@shared/fuzzy";

export type PickerOption = {
  value: string;
  name: string;
  description?: string | null;
  group?: string;
};

export type PickerEntry =
  | { type: "heading"; label: string }
  | { type: "option"; option: PickerOption; favorite: boolean; key: string };

export function flattenOptions(options: acp.SessionConfigSelectOptions): PickerOption[] {
  const flat: PickerOption[] = [];
  for (const entry of options) {
    if ("group" in entry) {
      for (const option of entry.options) flat.push({ ...option, group: entry.name });
    } else {
      flat.push(entry);
    }
  }
  return flat;
}

/**
 * Many agents fold the provider into the name ("OpenAI / GPT-6"). When every option does,
 * lift the provider out as a group heading so a long list becomes scannable.
 */
export function deriveGroups(options: PickerOption[]): PickerOption[] {
  if (options.length < 2 || options.some((o) => o.group)) return options;
  if (!options.every((o) => o.name.includes(" / "))) return options;
  return options.map((o) => {
    const at = o.name.indexOf(" / ");
    return { ...o, group: o.name.slice(0, at), name: o.name.slice(at + 3) };
  });
}

/** Name matches come first; matches only in the group, description or id follow. */
export function rankOptions(options: PickerOption[], query: string): PickerOption[] {
  const q = query.trim();
  if (!q) return options;
  const byName = options
    .map((option) => ({ option, score: fuzzyScore(q, option.name) }))
    .filter((m) => m.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.option);
  const seen = new Set(byName);
  const byMetadata = options
    .filter((o) => !seen.has(o))
    .map((option) => ({
      option,
      score: fuzzyScore(
        q,
        `${option.name} ${option.group ?? ""} ${option.description ?? ""} ${option.value}`,
      ),
    }))
    .filter((m) => m.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((m) => m.option);
  return [...byName, ...byMetadata];
}

export function buildEntries(
  options: PickerOption[],
  favorites: ReadonlySet<string>,
  query: string,
): PickerEntry[] {
  if (query.trim()) {
    return rankOptions(options, query).map((option) => ({
      type: "option",
      option,
      favorite: favorites.has(option.value),
      key: `all:${option.value}`,
    }));
  }
  const entries: PickerEntry[] = [];
  const starred = options.filter((o) => favorites.has(o.value));
  if (starred.length > 0) {
    entries.push({ type: "heading", label: "Favorites" });
    for (const option of starred) {
      entries.push({ type: "option", option, favorite: true, key: `fav:${option.value}` });
    }
  }
  let group: string | undefined;
  options.forEach((option, index) => {
    const heading = option.group ?? (starred.length > 0 && index === 0 ? "All" : undefined);
    if (heading !== undefined && heading !== group)
      entries.push({ type: "heading", label: heading });
    group = heading;
    entries.push({
      type: "option",
      option,
      favorite: favorites.has(option.value),
      key: `all:${option.value}`,
    });
  });
  return entries;
}

/** The next value to switch to: through the favourites if there are any, otherwise through everything. */
export function cycleValue(
  options: PickerOption[],
  favorites: ReadonlySet<string>,
  current: string,
  direction: 1 | -1 = 1,
): string | null {
  const starred = options.filter((o) => favorites.has(o.value));
  const pool = starred.length > 0 ? starred : options;
  if (pool.length === 0) return null;
  const at = pool.findIndex((o) => o.value === current);
  const next =
    at < 0 ? (direction === 1 ? 0 : pool.length - 1) : (at + direction + pool.length) % pool.length;
  const value = pool[next]?.value ?? null;
  return value === current && pool.length === 1 ? null : value;
}
