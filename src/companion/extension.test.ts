import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const played: string[] = [];
const shown: unknown[] = [];
let canNotify = true;
const warnings: string[] = [];
let canPlay = true;

vi.mock("vscode", () => ({
  window: {
    createOutputChannel: () => ({ info() {}, dispose() {} }),
    showWarningMessage: (message: string) => {
      warnings.push(message);
      return Promise.resolve(undefined);
    },
  },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(id, handler);
      return { dispose() {} };
    },
  },
  Uri: {
    joinPath: (_base: unknown, ...parts: string[]) => ({ fsPath: `/extension/${parts.join("/")}` }),
  },
}));

// The real player would make noise; this one only records which file it was asked to play.
vi.mock("../extension/sounds", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../extension/sounds")>()),
  OsSoundPlayer: class {
    async play(file: string) {
      played.push(file);
      return canPlay;
    }
  },
}));

vi.mock("../extension/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../extension/notifications")>()),
  OsNotifier: class {
    async show(notice: unknown) {
      shown.push(notice);
      return canNotify;
    }
  },
}));

const { activate } = await import("./extension");
const { COMPANION_NOTIFY_COMMAND } = await import("../extension/notifications");
const { COMPANION_PLAY_COMMAND } = await import("../extension/sounds");
const { BROWSER_COMMAND } = await import("../shared/browser");

function start() {
  handlers.clear();
  activate({ extensionUri: {}, subscriptions: [] } as never);
}

describe("the PolycarbonChat Companion", () => {
  beforeEach(() => {
    played.length = 0;
    warnings.length = 0;
    canPlay = true;
    shown.length = 0;
    canNotify = true;
    start();
  });

  it("answers the commands PolycarbonChat runs, and nothing else answers them", () => {
    expect([...handlers.keys()].sort()).toEqual(
      [
        COMPANION_PLAY_COMMAND,
        COMPANION_NOTIFY_COMMAND,
        BROWSER_COMMAND,
        "polycarbonchatCompanion.test",
        "polycarbonchatCompanion.testNotification",
      ].sort(),
    );
  });

  it("carries out a call to the browser, and says so in the answer when there is no page yet", async () => {
    const answer = await handlers.get(BROWSER_COMMAND)!({ tool: "browser_url", args: {} });
    expect(answer).toEqual({
      ok: false,
      error: "No page is open. Call browser_navigate with an address first.",
    });
  });

  it("refuses anything that is not a call to the browser, so a command cannot make it do something else", async () => {
    for (const bad of [
      "browser_url",
      null,
      undefined,
      42,
      [],
      {},
      { tool: "browser_url" },
      { tool: 3, args: {} },
      { tool: "browser_url", args: null },
      { tool: "browser_url", args: [] },
    ]) {
      expect(await handlers.get(BROWSER_COMMAND)!(bad)).toEqual({
        ok: false,
        error: "That is not a browser call.",
      });
    }
  });

  it("plays the file for the sound it is asked for, and says it did", async () => {
    for (const kind of ["done", "input", "error"]) {
      expect(await handlers.get(COMPANION_PLAY_COMMAND)!(kind)).toBe(true);
    }
    expect(played).toEqual([
      "/extension/media/sounds/done.wav",
      "/extension/media/sounds/input.wav",
      "/extension/media/sounds/error.wav",
    ]);
  });

  it("says it did not, so PolycarbonChat can try something else, when the computer cannot play a sound", async () => {
    canPlay = false;
    expect(await handlers.get(COMPANION_PLAY_COMMAND)!("done")).toBe(false);
  });

  it("plays nothing for a name it does not know, so a command cannot point it at any other file", async () => {
    for (const bad of [
      "../../etc/passwd",
      "done.wav",
      "",
      "DONE",
      42,
      null,
      undefined,
      { kind: "done" },
    ]) {
      expect(await handlers.get(COMPANION_PLAY_COMMAND)!(bad)).toBe(false);
    }
    expect(played).toEqual([]);
  });

  it("plays all three for the test command, and warns if it cannot", async () => {
    await handlers.get("polycarbonchatCompanion.test")!();
    expect(played).toHaveLength(3);
    expect(warnings).toEqual([]);

    played.length = 0;
    canPlay = false;
    await handlers.get("polycarbonchatCompanion.test")!();
    expect(played).toHaveLength(1); // it stops at the first that fails
    expect(warnings).toHaveLength(1);
  });

  it("shows the notification it is given, and says it did", async () => {
    const notice = { kind: "input", title: "Needs your answer: Fix", body: "Run ls" };
    expect(await handlers.get(COMPANION_NOTIFY_COMMAND)!(notice)).toBe(true);
    expect(shown).toEqual([notice]);
  });

  it("says it did not, so PolycarbonChat knows, when the computer cannot show one", async () => {
    canNotify = false;
    const notice = { kind: "done", title: "Done: x", body: "y" };
    expect(await handlers.get(COMPANION_NOTIFY_COMMAND)!(notice)).toBe(false);
  });

  it("shows nothing for anything that is not a notification, such as a text that is far too long", async () => {
    for (const bad of [
      null,
      "Done",
      42,
      {},
      { kind: "other", title: "t", body: "b" },
      { kind: "done", title: 3, body: "b" },
      { kind: "done", title: "t" },
      { kind: "done", title: "x".repeat(5000), body: "b" },
      { kind: "done", title: "t", body: "x".repeat(5000) },
    ]) {
      expect(await handlers.get(COMPANION_NOTIFY_COMMAND)!(bad)).toBe(false);
    }
    expect(shown).toEqual([]);
  });

  it("shows a test notification for the test command, and warns if it cannot", async () => {
    await handlers.get("polycarbonchatCompanion.testNotification")!();
    expect(shown).toHaveLength(1);
    expect(warnings).toEqual([]);

    canNotify = false;
    await handlers.get("polycarbonchatCompanion.testNotification")!();
    expect(warnings).toHaveLength(1);
  });
});
