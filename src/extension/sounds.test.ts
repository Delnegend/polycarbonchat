import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { SAMPLE_RATE, SOUNDS, synthesise, toWav } from "../../scripts/make-sounds";
import { SoundPlayer, playersFor, soundMode, type SoundMode } from "./sounds";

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

function player(
  behaviour: Record<string, Behaviour>,
  options: {
    mode?: SoundMode;
    focused?: boolean;
    now?: () => number;
    platform?: NodeJS.Platform;
  } = {},
) {
  const fake = fakeSpawn(behaviour);
  const logs: string[] = [];
  const sounds = new SoundPlayer({
    file: (kind) => `/sounds/${kind}.wav`,
    mode: () => options.mode ?? "always",
    focused: () => options.focused ?? true,
    platform: options.platform ?? "linux",
    spawn: fake.spawn,
    now: options.now,
    log: (line) => logs.push(line),
  });
  return { sounds, logs, ...fake };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("SoundPlayer", () => {
  it("plays the file for the sound asked for", async () => {
    const { sounds, started } = player({ paplay: "ok" });
    sounds.play("done");
    await settle();
    expect(started).toEqual(["paplay"]);
  });

  it("moves on to the next player when one is missing or fails, and remembers the one that worked", async () => {
    const { sounds, started } = player({ paplay: "missing", "pw-play": "fails", aplay: "ok" });
    sounds.play("done");
    await settle();
    expect(started).toEqual(["paplay", "pw-play", "aplay"]);

    // The next sound goes straight to the one that worked.
    started.length = 0;
    sounds.play("error");
    await settle();
    expect(started).toEqual(["aplay"]);
  });

  it("gives up for good, saying so once, when nothing on the system can play a sound", async () => {
    let time = 0;
    const fake = fakeSpawn({});
    const logs: string[] = [];
    const sounds = new SoundPlayer({
      file: (kind) => `/sounds/${kind}.wav`,
      mode: () => "always",
      focused: () => true,
      platform: "linux",
      spawn: fake.spawn,
      now: () => (time += 10_000),
      log: (line) => logs.push(line),
    });
    sounds.play("done");
    await settle();
    const tried = fake.started.length;
    expect(tried).toBe(6);
    sounds.play("error");
    sounds.play("input");
    await settle();
    expect(fake.started).toHaveLength(tried);
    expect(logs).toHaveLength(1);
  });

  it("plays nothing when sounds are off", async () => {
    const { sounds, started } = player({ paplay: "ok" }, { mode: "off" });
    sounds.play("done");
    await settle();
    expect(started).toEqual([]);
  });

  it("plays only while VS Code is in the background when set to unfocused", async () => {
    const focused = player({ paplay: "ok" }, { mode: "unfocused", focused: true });
    focused.sounds.play("done");
    const away = player({ paplay: "ok" }, { mode: "unfocused", focused: false });
    away.sounds.play("done");
    await settle();
    expect(focused.started).toEqual([]);
    expect(away.started).toEqual(["paplay"]);
  });

  it("plays the same sound once for a burst of events, but different sounds as they come", async () => {
    let time = 0;
    const { sounds, started } = player({ paplay: "ok" }, { now: () => time });
    sounds.play("error");
    sounds.play("error");
    sounds.play("error");
    sounds.play("done");
    await settle();
    expect(started).toHaveLength(2);
    // After a moment the same sound may play again.
    time += 2000;
    sounds.play("error");
    await settle();
    expect(started).toHaveLength(3);
  });

  it("never throws, even when starting a program throws", () => {
    const sounds = new SoundPlayer({
      file: () => "/x.wav",
      mode: () => "always",
      focused: () => true,
      platform: "linux",
      spawn: (() => {
        throw new Error("no processes for you");
      }) as never,
    });
    expect(() => sounds.play("done")).not.toThrow();
  });

  describe("with a player that hangs", () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("stops it after a while instead of leaving it running", async () => {
      const { sounds, started, killed } = player({ paplay: "hangs" });
      sounds.play("done");
      await vi.advanceTimersByTimeAsync(1);
      expect(started).toEqual(["paplay"]);
      expect(killed).toEqual([]);
      await vi.advanceTimersByTimeAsync(11_000);
      expect(killed).toEqual(["paplay"]);
    });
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
