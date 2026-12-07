/**
 * Adapted from "Integrated Browser MCP" by Thimo Jansen (MIT licence, https://github.com/thimo/vscode-integrated-browser-mcp,
 * commit 264e01ce2dd7, file `src/input.ts`). The licence text is in `THIRD-PARTY-NOTICES.md`.
 */
/** Pure keyboard helpers: key-name lookup and the modifier bitmask. No `vscode` import, so they can be tested alone. */

/** What `Input.dispatchKeyEvent` needs for one key. `text`/`unmodifiedText` are
 * present only for keys that should actually insert a character (printable
 * keys, and Enter for its `\r`) — see `pressKey` in `service.ts`, which drops
 * them when Control/Meta is held. */
export interface KeyDefinition {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  nativeVirtualKeyCode: number;
  text?: string;
  unmodifiedText?: string;
}

interface NamedKey {
  code: string;
  vk: number;
  /** Only set for keys that insert a character (currently: Enter, Space). */
  text?: string;
  /** DOM `key` value when it differs from the name — Space's is ' '. */
  key?: string;
}

const NAMED_KEYS: Record<string, NamedKey> = {
  Escape: { code: "Escape", vk: 27 },
  Enter: { code: "Enter", vk: 13, text: "\r" },
  Tab: { code: "Tab", vk: 9 },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
  Home: { code: "Home", vk: 36 },
  End: { code: "End", vk: 35 },
  PageUp: { code: "PageUp", vk: 33 },
  PageDown: { code: "PageDown", vk: 34 },
  Space: { code: "Space", vk: 32, text: " ", key: " " },
};
for (let i = 1; i <= 12; i++) NAMED_KEYS["F" + i] = { code: "F" + i, vk: 111 + i };

/** Names accepted by `keyDefinition`, for the "unknown key" error message. Single printable characters are accepted too but aren't enumerable. */
export const SUPPORTED_KEY_NAMES: readonly string[] = Object.keys(NAMED_KEYS);

/**
 * Resolve a Playwright-style key name (or a single printable character) to
 * the fields `Input.dispatchKeyEvent` needs. Returns undefined for an
 * unrecognised multi-character name — the caller lists `SUPPORTED_KEY_NAMES`
 * in its error rather than silently sending a garbage keycode.
 */
export function keyDefinition(key: string): KeyDefinition | undefined {
  if (key.length === 1) {
    if (/[a-zA-Z]/.test(key)) {
      const upper = key.toUpperCase();
      const vk = upper.charCodeAt(0);
      return {
        key,
        code: "Key" + upper,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
        text: key,
        unmodifiedText: key,
      };
    }
    if (/[0-9]/.test(key)) {
      const vk = key.charCodeAt(0);
      return {
        key,
        code: "Digit" + key,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk,
        text: key,
        unmodifiedText: key,
      };
    }
    if (key === " ") {
      return {
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32,
        text: " ",
        unmodifiedText: " ",
      };
    }
    // Punctuation: `text` alone makes CDP insert the character, but legacy
    // `keyCode` handlers (the '/'-focuses-search idiom checks 191) need the
    // real Windows VK, which is not the character code. US layout, shifted
    // variants share the physical key with their base character.
    const punct = PUNCTUATION[key];
    if (punct) {
      return {
        key,
        code: punct.code,
        windowsVirtualKeyCode: punct.vk,
        nativeVirtualKeyCode: punct.vk,
        text: key,
        unmodifiedText: key,
      };
    }
    // Anything else printable: no VK we can vouch for, so send none (keyCode
    // 0) rather than a wrong one; `key`/`text` still reach the page.
    return {
      key,
      code: "",
      windowsVirtualKeyCode: 0,
      nativeVirtualKeyCode: 0,
      text: key,
      unmodifiedText: key,
    };
  }
  const named = NAMED_KEYS[key];
  if (!named) return undefined;
  return {
    key: named.key ?? key,
    code: named.code,
    windowsVirtualKeyCode: named.vk,
    nativeVirtualKeyCode: named.vk,
    ...(named.text !== undefined ? { text: named.text, unmodifiedText: named.text } : {}),
  };
}

const PUNCTUATION: Record<string, { code: string; vk: number }> = {};
for (const [chars, code, vk] of [
  [";:", "Semicolon", 186],
  ["=+", "Equal", 187],
  [",<", "Comma", 188],
  ["-_", "Minus", 189],
  [".>", "Period", 190],
  ["/?", "Slash", 191],
  ["`~", "Backquote", 192],
  ["[{", "BracketLeft", 219],
  ["\\|", "Backslash", 220],
  ["]}", "BracketRight", 221],
  ["'\"", "Quote", 222],
] as const) {
  for (const ch of chars) PUNCTUATION[ch] = { code, vk };
}
// Shifted digits sit on the digit keys.
for (const [i, ch] of ")!@#$%^&*(".split("").entries())
  PUNCTUATION[ch] = { code: "Digit" + i, vk: 48 + i };

const MODIFIER_BITS: Record<string, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };

/** CDP's `Input.dispatchKeyEvent` modifiers bitmask: Alt=1, Control=2, Meta=4, Shift=8. Unknown names are ignored rather than rejected. */
export function modifiersBitmask(modifiers: readonly string[] = []): number {
  let bits = 0;
  for (const m of modifiers) bits |= MODIFIER_BITS[m] ?? 0;
  return bits;
}
