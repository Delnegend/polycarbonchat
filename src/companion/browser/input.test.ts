import { describe, expect, it } from "vite-plus/test";

import { SUPPORTED_KEY_NAMES, keyDefinition, modifiersBitmask } from "./input";

describe("keyDefinition", () => {
  it("knows the named keys, and which of them type a character", () => {
    expect(keyDefinition("Enter")).toMatchObject({
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
    });
    expect(keyDefinition("Space")).toMatchObject({ key: " ", code: "Space", text: " " });
    expect(keyDefinition("Escape")).toEqual({
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
      nativeVirtualKeyCode: 27,
    });
    expect(keyDefinition("ArrowUp")?.windowsVirtualKeyCode).toBe(38);
  });

  it("knows F1 to F12 and nothing past them", () => {
    expect(keyDefinition("F1")?.windowsVirtualKeyCode).toBe(112);
    expect(keyDefinition("F12")?.windowsVirtualKeyCode).toBe(123);
    expect(keyDefinition("F13")).toBeUndefined();
  });

  it("gives letters and digits their physical keys, with the character they type", () => {
    expect(keyDefinition("a")).toMatchObject({
      key: "a",
      code: "KeyA",
      windowsVirtualKeyCode: 65,
      text: "a",
    });
    expect(keyDefinition("Z")).toMatchObject({ key: "Z", code: "KeyZ", windowsVirtualKeyCode: 90 });
    expect(keyDefinition("7")).toMatchObject({
      code: "Digit7",
      windowsVirtualKeyCode: 55,
      text: "7",
    });
  });

  it("gives punctuation the key it is on, as code that listens for key codes expects", () => {
    expect(keyDefinition("/")).toMatchObject({ code: "Slash", windowsVirtualKeyCode: 191 });
    expect(keyDefinition("?")).toMatchObject({ code: "Slash", windowsVirtualKeyCode: 191 });
    expect(keyDefinition("!")).toMatchObject({ code: "Digit1", windowsVirtualKeyCode: 49 });
  });

  it("types any other single character, with no key code it cannot vouch for", () => {
    expect(keyDefinition("é")).toMatchObject({
      key: "é",
      code: "",
      windowsVirtualKeyCode: 0,
      text: "é",
    });
  });

  it("does not know a name it was not given, or an empty one", () => {
    expect(keyDefinition("Hyper")).toBeUndefined();
    expect(keyDefinition("enter")).toBeUndefined();
    expect(keyDefinition("")).toBeUndefined();
  });

  it("lists the names it accepts, for the error message", () => {
    expect(SUPPORTED_KEY_NAMES).toContain("Enter");
    expect(SUPPORTED_KEY_NAMES).toContain("F12");
    expect(SUPPORTED_KEY_NAMES.every((name) => keyDefinition(name))).toBe(true);
  });
});

describe("modifiersBitmask", () => {
  it("adds up Alt 1, Control 2, Meta 4 and Shift 8", () => {
    expect(modifiersBitmask(["Alt"])).toBe(1);
    expect(modifiersBitmask(["Control", "Shift"])).toBe(10);
    expect(modifiersBitmask(["Alt", "Control", "Meta", "Shift"])).toBe(15);
  });

  it("counts a repeated one once, and ignores names it does not know", () => {
    expect(modifiersBitmask(["Shift", "Shift"])).toBe(8);
    expect(modifiersBitmask(["Hyper", "Alt"])).toBe(1);
    expect(modifiersBitmask()).toBe(0);
  });
});
