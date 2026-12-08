import { DEFAULT_DETAIL, isDetailPreset, type DetailPreset } from "@shared/detail";
import { bionicFromSettings } from "@shared/bionic";

/** One option from the address of the dev page (the list is at the top of `mock-host.ts`). Read when asked. */
export const param = (name: string): string | null =>
  new URLSearchParams(location.search).get(name);

/**
 * `?bionic=0.5` turns bionic reading on at that share of each word; leave it out for off. Anything that is not a
 * number (`?bionic=on`, or an empty `?bionic=`) turns it on at the usual share.
 */
export function bionicParam(): number {
  const value = new URLSearchParams(location.search).get("bionic");
  const share = value?.trim() ? Number(value) : undefined;
  return bionicFromSettings(value !== null, share);
}

export function detailParam(): DetailPreset {
  const value = new URLSearchParams(location.search).get("verbosity");
  return isDetailPreset(value) ? value : DEFAULT_DETAIL;
}

/** `?surface=editor` shows the chat as an editor tab; otherwise it is the sidebar. */
export const surfaceParam = (): "editor" | "sidebar" =>
  param("surface") === "editor" ? "editor" : "sidebar";
