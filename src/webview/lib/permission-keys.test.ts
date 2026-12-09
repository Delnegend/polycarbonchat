import type * as acp from "@agentclientprotocol/sdk/unstable";
import { describe, expect, it } from "vitest";

import { isTyping, optionForKey, shortcutKeys, type KeyPress } from "./permission-keys";

const option = (optionId: string, kind: acp.PermissionOptionKind): acp.PermissionOption => ({
  optionId,
  name: optionId,
  kind,
});
const options = [
  option("once", "allow_once"),
  option("always", "allow_always"),
  option("no", "reject_once"),
  option("never", "reject_always"),
];
const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  defaultPrevented: false,
  target: { tagName: "BODY" },
  ...extra,
});

describe("shortcutKeys", () => {
  it("gives a key to allow once, allow always and reject once, but not reject always", () => {
    expect([...shortcutKeys(options)]).toEqual([
      ["once", "y"],
      ["always", "a"],
      ["no", "n"],
    ]);
  });

  it("gives a key to the first option of a kind only", () => {
    const keys = shortcutKeys([option("a", "allow_once"), option("b", "allow_once")]);
    expect([...keys]).toEqual([["a", "y"]]);
  });
});

describe("optionForKey", () => {
  it("answers with the option the key stands for", () => {
    expect(optionForKey(press("y"), options)?.optionId).toBe("once");
    expect(optionForKey(press("a"), options)?.optionId).toBe("always");
    expect(optionForKey(press("n"), options)?.optionId).toBe("no");
  });

  it("does not mind capital letters", () => {
    expect(optionForKey(press("Y"), options)?.optionId).toBe("once");
  });

  it("does nothing for a key that stands for nothing", () => {
    expect(optionForKey(press("x"), options)).toBeNull();
    expect(optionForKey(press("Enter"), options)).toBeNull();
  });

  it("does nothing when the agent did not offer that answer", () => {
    expect(optionForKey(press("a"), [option("once", "allow_once")])).toBeNull();
  });

  it("leaves shortcuts that use a modifier key alone", () => {
    for (const extra of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      expect(optionForKey(press("y", extra), options)).toBeNull();
    }
  });

  it("ignores a held key, so one press answers one question", () => {
    expect(optionForKey(press("y", { repeat: true }), options)).toBeNull();
  });

  it("ignores a key something else already used", () => {
    expect(optionForKey(press("y", { defaultPrevented: true }), options)).toBeNull();
  });

  it("ignores keys typed into a text box", () => {
    for (const target of [
      { tagName: "TEXTAREA" },
      { tagName: "INPUT" },
      { isContentEditable: true },
    ]) {
      expect(optionForKey(press("y", { target }), options)).toBeNull();
    }
  });
});

describe("isTyping", () => {
  it("is false for a button, the page, or nothing", () => {
    expect(isTyping({ tagName: "BUTTON" })).toBe(false);
    expect(isTyping(null)).toBe(false);
    expect(isTyping(undefined)).toBe(false);
  });
});
