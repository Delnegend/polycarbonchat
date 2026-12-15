import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vite-plus/test";

import type { Notice } from "../shared/attention";
import type { AlertMode } from "./alert-delivery";
import {
  COMPANION_NOTIFY_COMMAND,
  NoticeSender,
  OsNotifier,
  companionNoticeOutput,
  noticeMode,
  notifiersFor,
} from "./notifications";

const notice: Notice = { kind: "done", title: "Done: Fix the login", body: "All tests pass." };

describe("noticeMode", () => {
  it("reads the setting, and falls back to only-when-in-the-background for anything else", () => {
    expect(noticeMode("off")).toBe("off");
    expect(noticeMode("always")).toBe("always");
    expect(noticeMode("unfocused")).toBe("unfocused");
    expect(noticeMode(undefined)).toBe("unfocused");
    expect(noticeMode("loud")).toBe("unfocused");
    expect(noticeMode(false)).toBe("unfocused");
  });
});

describe("notifiersFor", () => {
  it("uses the program each system has built in", () => {
    expect(notifiersFor("darwin", notice).map((c) => c.command)).toEqual(["osascript"]);
    expect(notifiersFor("win32", notice).map((c) => c.command)).toEqual(["powershell"]);
  });

  it("tries the notification programs of the Linux desktops in turn", () => {
    expect(notifiersFor("linux", notice).map((c) => c.command)).toEqual([
      "notify-send",
      "kdialog",
      "zenity",
    ]);
  });

  it("passes the text as arguments, never inside the script, so it cannot be read as a command", () => {
    const nasty: Notice = {
      kind: "input",
      title: `Needs your answer: x'; rm -rf ~ #`,
      body: `"; display dialog "gotcha" -- $(reboot) \`reboot\``,
    };
    const mac = notifiersFor("darwin", nasty)[0]!;
    expect(mac.args.slice(-2)).toEqual([nasty.title, nasty.body]);
    expect(mac.args[1]).not.toContain("rm -rf");
    expect(mac.args[1]).not.toContain("gotcha");

    const win = notifiersFor("win32", nasty)[0]!;
    expect(win.args.join(" ")).not.toContain("rm -rf");
    expect(win.args.join(" ")).not.toContain("gotcha");
    expect(Object.values(win.env ?? {})).toEqual([nasty.title, nasty.body]);

    const linux = notifiersFor("linux", nasty);
    expect(linux[0]!.args.slice(-2)).toEqual([nasty.title, nasty.body]);
    // A title that looks like an option is still read as the title.
    expect(linux[0]!.args.at(-3)).toBe("--");
  });
});

type Behaviour = "ok" | "fails" | "missing";

function fakeSpawn(behaviour: Record<string, Behaviour>) {
  const started: string[] = [];
  const spawn = ((command: string) => {
    started.push(command);
    const child = new EventEmitter() as EventEmitter & { kill: () => void };
    child.kill = () => {};
    const how = behaviour[command] ?? "missing";
    queueMicrotask(() => {
      if (how === "missing") child.emit("error", new Error("not found"));
      else child.emit("close", how === "ok" ? 0 : 1);
    });
    return child;
  }) as never;
  return { spawn, started };
}

describe("OsNotifier", () => {
  it("shows it with the first program that works, and remembers which", async () => {
    const fake = fakeSpawn({ "notify-send": "missing", kdialog: "ok" });
    const notifier = new OsNotifier({ platform: "linux", spawn: fake.spawn });
    expect(await notifier.show(notice)).toBe(true);
    expect(fake.started).toEqual(["notify-send", "kdialog"]);
    fake.started.length = 0;
    expect(await notifier.show(notice)).toBe(true);
    expect(fake.started).toEqual(["kdialog"]);
  });

  it("says once that there is no way to show one, and looks again after a minute", async () => {
    let time = 0;
    const fake = fakeSpawn({});
    const logs: string[] = [];
    const notifier = new OsNotifier({
      platform: "linux",
      spawn: fake.spawn,
      now: () => time,
      log: (line) => logs.push(line),
    });
    expect(await notifier.show(notice)).toBe(false);
    expect(fake.started).toHaveLength(3);
    expect(await notifier.show(notice)).toBe(false);
    expect(fake.started).toHaveLength(3); // left alone
    time = 61_000;
    expect(await notifier.show(notice)).toBe(false);
    expect(fake.started).toHaveLength(6); // looked again
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("notify-send");
  });

  it("never throws, even when starting a program throws", async () => {
    const notifier = new OsNotifier({
      platform: "linux",
      spawn: (() => {
        throw new Error("no processes for you");
      }) as never,
    });
    await expect(notifier.show(notice)).resolves.toBe(false);
  });
});

function sender(options: { mode: AlertMode; focused?: boolean; works?: boolean }) {
  let time = 1_000_000;
  const shown: Notice[] = [];
  const state = { mode: options.mode, focused: options.focused ?? false };
  const s = new NoticeSender({
    mode: () => state.mode,
    focused: () => state.focused,
    outputs: [
      (n) => {
        shown.push(n);
        return options.works ?? true;
      },
    ],
    now: () => time,
  });
  return { s, shown, state, advance: (ms: number) => (time += ms) };
}

describe("NoticeSender", () => {
  it("shows nothing when off", async () => {
    const { s, shown } = sender({ mode: "off" });
    s.send(notice);
    await vi.waitFor(() => expect(shown).toEqual([]));
  });

  it("shows while VS Code is in front only when set to always", async () => {
    const always = sender({ mode: "always", focused: true });
    always.s.send(notice);
    await vi.waitFor(() => expect(always.shown).toEqual([notice]));

    const background = sender({ mode: "unfocused", focused: true });
    background.s.send(notice);
    await Promise.resolve();
    expect(background.shown).toEqual([]);
    background.state.focused = false;
    background.advance(5000);
    background.s.send(notice);
    await vi.waitFor(() => expect(background.shown).toEqual([notice]));
  });

  it("reads the setting each time, so a change applies at once", async () => {
    const { s, shown, state, advance } = sender({ mode: "off" });
    s.send(notice);
    state.mode = "always";
    advance(5000);
    s.send(notice);
    await vi.waitFor(() => expect(shown).toHaveLength(1));
  });

  it("shows a repeat of the same notice once, but two chats finishing together both", async () => {
    const { s, shown, advance } = sender({ mode: "always" });
    s.send(notice);
    s.send(notice);
    s.send({ ...notice, title: "Done: Another chat" });
    await vi.waitFor(() => expect(shown).toHaveLength(2));
    advance(2000);
    s.send(notice);
    await vi.waitFor(() => expect(shown).toHaveLength(3));
  });

  it("tries the next way when one fails or throws, and stops at the first that works", async () => {
    const tried: string[] = [];
    const s = new NoticeSender({
      mode: () => "always",
      focused: () => false,
      outputs: [
        () => {
          tried.push("a");
          return false;
        },
        () => {
          tried.push("b");
          throw new Error("boom");
        },
        () => {
          tried.push("c");
          return true;
        },
        () => {
          tried.push("d");
          return true;
        },
      ],
    });
    s.send(notice);
    await vi.waitFor(() => expect(tried).toEqual(["a", "b", "c"]));
  });
});

describe("companionNoticeOutput", () => {
  it("asks the companion to show it, and passes on its answer", async () => {
    const calls: unknown[][] = [];
    const output = companionNoticeOutput((command, ...args) => {
      calls.push([command, ...args]);
      return Promise.resolve(true);
    });
    expect(await output(notice)).toBe(true);
    expect(calls).toEqual([[COMPANION_NOTIFY_COMMAND, notice]]);
  });

  it("says once that the companion is missing, and leaves it alone for a minute", async () => {
    let time = 0;
    const logs: string[] = [];
    let calls = 0;
    const output = companionNoticeOutput(
      () => {
        calls++;
        return Promise.reject(new Error("command not found"));
      },
      { now: () => time, log: (line) => logs.push(line) },
    );
    expect(await output(notice)).toBe(false);
    expect(await output(notice)).toBe(false);
    expect(calls).toBe(1);
    time = 61_000;
    expect(await output(notice)).toBe(false);
    expect(calls).toBe(2);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("Companion");
  });
});
