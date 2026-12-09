import type * as acp from "@agentclientprotocol/sdk/unstable";

/** The key for each kind of answer to a permission question. A kind with no key is only answered with the mouse. */
const KEY_OF_KIND: Partial<Record<acp.PermissionOptionKind, string>> = {
  allow_once: "y",
  allow_always: "a",
  reject_once: "n",
};

/**
 * The key that answers each option, by the option's id. When an agent offers two options of one kind only the first
 * gets the key, so a key always does one thing.
 */
export function shortcutKeys(options: readonly acp.PermissionOption[]): Map<string, string> {
  const keys = new Map<string, string>();
  const taken = new Set<string>();
  for (const option of options) {
    const key = KEY_OF_KIND[option.kind];
    if (!key || taken.has(key)) continue;
    taken.add(key);
    keys.set(option.optionId, key);
  }
  return keys;
}

/** Whether keys pressed at this element are typing: into a text box, a menu or anything else that is edited. */
export function isTyping(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  return (
    el.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName ?? "")
  );
}

export type KeyPress = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
  target: unknown;
};

/** The option a key press answers, or null when the press is for something else (typing, a shortcut with Ctrl...). */
export function optionForKey(
  press: KeyPress,
  options: readonly acp.PermissionOption[],
): acp.PermissionOption | null {
  if (press.defaultPrevented || press.repeat) return null;
  if (press.ctrlKey || press.metaKey || press.altKey || press.shiftKey) return null;
  if (isTyping(press.target)) return null;
  const keys = shortcutKeys(options);
  const key = press.key.toLowerCase();
  return options.find((o) => keys.get(o.optionId) === key) ?? null;
}
