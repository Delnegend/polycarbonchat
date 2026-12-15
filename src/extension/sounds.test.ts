import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { SAMPLE_RATE, SOUNDS, synthesise, toWav } from "../../scripts/make-sounds";
import type { AlertMode } from "./alert-delivery";
import {
  COMPANION_PLAY_COMMAND,
  OsSoundPlayer,
  SoundPlayer,
  chatViewOutput,
  companionOutput,
  playersFor,
  soundMode,
} from "./sounds";

describe("soundMode", () => {
  it("reads the setting, and falls back to always for anything else", () => {
    expect(soundMode("off")).toBe("off");
    expect(soundMode("unfocused")).toBe("unfocused");
    expect(soundMode("always")).toBe("always");
    expect(soundMode(undefined)).toBe("always");
    expect(soundMode("loud")).toBe("always");
    expect(soundMode(true)).toBe("always");
  });
});

describe("playersFor", () => {
  it("uses the player each system has built in", () => {
    expect(playersFor("darwin", "/a/b.wav")).toEqual([{ command: "afplay", args: ["/a/b.wav"] }]);
    const windows = playersFor("win32", "C:\\a\\b.wav");
    expect(windows).toHaveLength(1);
    expect(windows[0]!.command).toBe("powershell");
    expect(windows[0]!.args.join(" ")).toContain("PlaySync");
  });

  it("tries the usual Linux players in turn, each given the file", () => {
    const linux = playersFor("linux", "/a/b.wav");
    expect(linux.map((c) => c.command)).toEqual([
      "paplay",
      "pw-play",
      "aplay",
      "play",
      "ffplay",
      "canberra-gtk-play",
    ]);
    for (const c of linux) expect(c.args).toContain("/a/b.wav");
  });

  it("cannot be broken out of by a quote in the path on Windows", () => {
    const [player] = playersFor("win32", "C:\\it's\\b.wav");
    expect(player!.args.at(-1)).toContain("it''s");
  });
});

type Behaviour = "ok" | "missing" | "fails" | "hangs";

/** A stand-in for starting a program: each command behaves as the test says, and every start is recorded. */
function fakeSpawn(behaviour: Record<string, Behaviour>) {
  const started: string[] = [];
  const killed: string[] = [];
  const spawn = ((command: string) => {
    started.push(command);
    const child = new EventEmitter() as EventEmitter & { kill: () => void };
    child.kill = () => {
      killed.push(command);
      child.emit("close", null);
    };
    const how = behaviour[command] ?? "missing";
    queueMicrotask(() => {
      if (how === "ok") child.emit("close", 0);
      else if (how === "fails") child.emit("close", 1);
      else if (how === "missing")
        child.emit("error", Object.assign(new Error("not found"), { code: "ENOENT" }));
    });
    return child;
  }) as never;
  return { spawn, started, killed };
}

function osPlayer(behaviour: Record<string, Behaviour>, platform: NodeJS.Platform = "linux") {
  const fake = fakeSpawn(behaviour);
  const logs: string[] = [];
  const player = new OsSoundPlayer({ platform, spawn: fake.spawn, log: (line) => logs.push(line) });
  return { player, logs, ...fake };
}

describe("OsSoundPlayer", () => {
  it("plays the file with the first program that works", async () => {
    const { player, started } = osPlayer({ paplay: "ok" });
    expect(await player.play("/sounds/done.wav")).toBe(true);
    expect(started).toEqual(["paplay"]);
  });

  it("moves on to the next player when one is missing or fails, and remembers the one that worked", async () => {
    const { player, started } = osPlayer({ paplay: "missing", "pw-play": "fails", aplay: "ok" });
    expect(await player.play("/a.wav")).toBe(true);
    expect(started).toEqual(["paplay", "pw-play", "aplay"]);

    // The next sound goes straight to the one that worked.
    started.length = 0;
    expect(await player.play("/b.wav")).toBe(true);
    expect(started).toEqual(["aplay"]);
  });

  it("gives up for good, saying so once, when nothing on the system can play a sound", async () => {
    const { player, started, logs } = osPlayer({});
    expect(await player.play("/a.wav")).toBe(false);
    expect(started).toHaveLength(6);
    expect(await player.play("/b.wav")).toBe(false);
    expect(await player.play("/c.wav")).toBe(false);
    expect(started).toHaveLength(6);
    expect(logs).toHaveLength(1);
  });

  it("never throws, even when starting a program throws", async () => {
    const player = new OsSoundPlayer({
      platform: "linux",
      spawn: (() => {
        throw new Error("no processes for you");
      }) as never,
    });
    await expect(player.play("/a.wav")).resolves.toBe(false);
  });

  describe("with a player that hangs", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("stops it after a while instead of leaving it running", async () => {
      const { player, started, killed } = osPlayer({ paplay: "hangs" });
      void player.play("/a.wav");
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["paplay"]);
      expect(killed).toEqual([]);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(killed).toEqual(["paplay"]);
    });
  });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** A way of making a sound that records what it was asked for and answers as the test says. */
function output(answer: boolean | "throws" = true) {
  const asked: string[] = [];
  const fn = vi.fn(async (kind: string) => {
    asked.push(kind);
    if (answer === "throws") throw new Error("broken");
    return answer;
  });
  return { fn, asked };
}

function gate(
  outputs: ReturnType<typeof output>[],
  options: { mode?: AlertMode; focused?: boolean; now?: () => number } = {},
) {
  return new SoundPlayer({
    mode: () => options.mode ?? "always",
    focused: () => options.focused ?? true,
    now: options.now,
    outputs: outputs.map((o) => o.fn),
  });
}

describe("SoundPlayer", () => {
  it("plays the sound asked for", async () => {
    const out = output();
    gate([out]).play("input");
    await settle();
    expect(out.asked).toEqual(["input"]);
  });

  it("plays nothing when sounds are off", async () => {
    const out = output();
    gate([out], { mode: "off" }).play("done");
    await settle();
    expect(out.asked).toEqual([]);
  });

  it("plays only while VS Code is in the background when set to unfocused", async () => {
    const watching = output();
    gate([watching], { mode: "unfocused", focused: true }).play("done");
    const away = output();
    gate([away], { mode: "unfocused", focused: false }).play("done");
    await settle();
    expect(watching.asked).toEqual([]);
    expect(away.asked).toEqual(["done"]);
  });

  it("plays the same sound once for a burst of events, but different sounds as they come", async () => {
    let time = 0;
    const out = output();
    const player = gate([out], { now: () => time });
    player.play("error");
    player.play("error");
    player.play("error");
    player.play("done");
    await settle();
    expect(out.asked).toEqual(["error", "done"]);
    // After a moment the same sound may play again.
    time += 2000;
    player.play("error");
    await settle();
    expect(out.asked).toEqual(["error", "done", "error"]);
  });

  it("tries the next way only when the one before did not make the sound", async () => {
    const first = output(false);
    const second = output(true);
    const third = output(true);
    gate([first, second, third]).play("done");
    await settle();
    expect(first.asked).toEqual(["done"]);
    expect(second.asked).toEqual(["done"]);
    expect(third.asked).toEqual([]);
  });

  it("carries on to the next way when one throws, and never throws itself", async () => {
    const broken = output("throws");
    const working = output(true);
    const player = gate([broken, working]);
    expect(() => player.play("done")).not.toThrow();
    await settle();
    expect(working.asked).toEqual(["done"]);
  });
});

describe("companionOutput", () => {
  it("runs the companion's command with the sound, and is done if it played it", async () => {
    const execute = vi.fn(async () => true);
    expect(await companionOutput(execute)("input")).toBe(true);
    expect(execute).toHaveBeenCalledWith(COMPANION_PLAY_COMMAND, "input");
  });

  it("says it did not play when the companion could not (it has no sound player)", async () => {
    expect(await companionOutput(vi.fn(async () => false))("done")).toBe(false);
  });

  it("notes that the companion is missing once, and stops asking for a minute", async () => {
    let time = 0;
    const execute = vi.fn(async () => {
      throw new Error("command 'polycarbonchatCompanion.play' not found");
    });
    const logs: string[] = [];
    const output = companionOutput(execute, { now: () => time, log: (line) => logs.push(line) });
    expect(await output("done")).toBe(false);
    expect(await output("error")).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    // Later it looks again, in case the companion was installed since, without saying it again.
    time += 61_000;
    expect(await output("done")).toBe(false);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(logs).toHaveLength(1);
  });

  it("starts working as soon as the companion appears", async () => {
    let time = 0;
    let installed = false;
    const execute = vi.fn(async () => {
      if (!installed) throw new Error("not found");
      return true;
    });
    const output = companionOutput(execute, { now: () => time });
    expect(await output("done")).toBe(false);
    installed = true;
    time += 61_000;
    expect(await output("done")).toBe(true);
  });
});

describe("chatViewOutput", () => {
  it("is done when a chat was open to ask, and not when there was none", async () => {
    expect(await chatViewOutput(() => true)("done")).toBe(true);
    expect(await chatViewOutput(() => false)("done")).toBe(false);
  });
});

describe("where a sound goes over Remote SSH or in a dev container", () => {
  /** The wiring in `extension.ts` for a remote window: the companion first, then the chat view. */
  function remote(companion: "installed" | "missing", chatOpen: boolean) {
    const played: string[] = [];
    const player = new SoundPlayer({
      mode: () => "always",
      focused: () => true,
      outputs: [
        companionOutput(async (_command, kind) => {
          if (companion === "missing") throw new Error("not found");
          played.push(`companion:${String(kind)}`);
          return true;
        }),
        chatViewOutput((kind) => {
          if (chatOpen) played.push(`chat:${kind}`);
          return chatOpen;
        }),
      ],
    });
    return { player, played };
  }

  it("goes to the companion when it is installed, and nothing else plays", async () => {
    const { player, played } = remote("installed", true);
    player.play("done");
    await settle();
    expect(played).toEqual(["companion:done"]);
  });

  it("falls back to the chat view when the companion is not installed", async () => {
    const { player, played } = remote("missing", true);
    player.play("error");
    await settle();
    expect(played).toEqual(["chat:error"]);
  });

  it("is silent, and does not fail, when there is no companion and the chat is closed", async () => {
    const { player, played } = remote("missing", false);
    expect(() => player.play("input")).not.toThrow();
    await settle();
    expect(played).toEqual([]);
  });
});

/** Reads a WAV file into its settings and samples (between -1 and 1). */
function readWav(path: string) {
  const bytes = readFileSync(path);
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
  const channels = bytes.readUInt16LE(22);
  const rate = bytes.readUInt32LE(24);
  const bits = bytes.readUInt16LE(34);
  expect(bytes.toString("ascii", 36, 40)).toBe("data");
  const length = bytes.readUInt32LE(40);
  expect(bytes.length).toBe(44 + length);
  const samples = new Float32Array(length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(44 + i * 2) / 32768;
  return { channels, rate, bits, samples, bytes };
}

/** Roughly how high a sound is, in Hz, from how often the wave crosses zero. */
function pitch(samples: Float32Array, rate: number): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1]! < 0 !== samples[i]! < 0) crossings++;
  }
  return crossings / 2 / (samples.length / rate);
}

describe("the sound files", () => {
  const names = ["done", "input", "error"] as const;
  const files = Object.fromEntries(
    names.map((n) => [
      n,
      readWav(new URL(`../../media/sounds/${n}.wav`, import.meta.url).pathname),
    ]),
  );

  it("are plain mono 16-bit WAV files that any player reads", () => {
    for (const n of names) {
      expect(files[n]!.channels).toBe(1);
      expect(files[n]!.bits).toBe(16);
      expect(files[n]!.rate).toBe(SAMPLE_RATE);
    }
  });

  it("are short, audible but not loud, and free of clicks", () => {
    for (const n of names) {
      const { samples, rate } = files[n]!;
      const seconds = samples.length / rate;
      expect(seconds).toBeGreaterThan(0.3);
      expect(seconds).toBeLessThan(1);
      const peak = Math.max(...samples.map(Math.abs));
      expect(peak).toBeGreaterThan(0.2);
      expect(peak).toBeLessThan(0.6);
      // They start and end at silence, so there is no pop.
      expect(Math.abs(samples[0]!)).toBeLessThan(0.02);
      expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.02);
    }
  });

  it("sound different from each other: low for an error, high for a request for you", () => {
    const hz = Object.fromEntries(names.map((n) => [n, pitch(files[n]!.samples, files[n]!.rate)]));
    expect(hz.error!).toBeLessThan(hz.done!);
    expect(hz.done!).toBeLessThan(hz.input!);
    expect(new Set(names.map((n) => files[n]!.bytes.toString("base64"))).size).toBe(3);
  });

  it("are exactly what `scripts/make-sounds.ts` makes, so the script and the files cannot drift apart", () => {
    for (const n of names) {
      const { notes, seconds } = SOUNDS[n]!;
      expect(files[n]!.bytes.equals(toWav(synthesise(notes, seconds)))).toBe(true);
    }
  });
});
