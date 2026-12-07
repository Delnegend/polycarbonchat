import type { spawn as nodeSpawn } from "node:child_process";

import type { SoundKind } from "../shared/attention";
import { companionCall } from "./companion";
import { CommandRunner, type Command } from "./os-command";

/** When to play sounds: always, only while VS Code is not the window being used, or never. */
export type SoundMode = "always" | "unfocused" | "off";

export function soundMode(value: unknown): SoundMode {
  return value === "unfocused" || value === "off" ? value : "always";
}

/**
 * The programs that can play a sound file on this system, best first. Windows and macOS each have one built in.
 * Linux has several, depending on the sound system, so they are tried in turn.
 */
export function playersFor(platform: NodeJS.Platform, file: string): Command[] {
  if (platform === "darwin") return [{ command: "afplay", args: [file] }];
  if (platform === "win32") {
    const quoted = file.replace(/'/g, "''");
    return [
      {
        command: "powershell",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `(New-Object System.Media.SoundPlayer '${quoted}').PlaySync()`,
        ],
      },
    ];
  }
  return [
    { command: "paplay", args: [file] },
    { command: "pw-play", args: [file] },
    { command: "aplay", args: ["-q", file] },
    { command: "play", args: ["-q", file] },
    { command: "ffplay", args: ["-nodisp", "-autoexit", "-loglevel", "quiet", file] },
    { command: "canberra-gtk-play", args: ["-f", file] },
  ];
}

/**
 * Plays a sound file with whatever program this system has. It never throws: a sound is a nicety, and a system
 * with no way to play one gets silence (and one line in the log).
 */
export class OsSoundPlayer {
  private readonly runner: CommandRunner;

  constructor(
    private readonly options: {
      log?: (line: string) => void;
      platform?: NodeJS.Platform;
      spawn?: typeof nodeSpawn;
    } = {},
  ) {
    // The sounds are about half a second long, so a player still going after ten seconds is stuck.
    this.runner = new CommandRunner({ spawn: options.spawn, giveUpAfterMs: 10_000 });
  }

  /** True if a program played the file. */
  play(file: string): Promise<boolean> {
    return this.runner.run(playersFor(this.options.platform ?? process.platform, file), () =>
      this.options.log?.("Sounds are off: no program on this system could play one."),
    );
  }
}

/** One way of making a sound. True if it did, so the next way is not needed. */
export type SoundOutput = (kind: SoundKind) => Promise<boolean> | boolean;

/** The same sound is not played again within this long, so a burst of events is one sound, not a rattle. */
const REPEAT_AFTER_MS = 1500;

/**
 * Decides whether a sound is wanted (the setting, whether VS Code is in the foreground, whether it just played) and
 * then tries the ways of making it in order until one works. It never throws and never waits for the sound.
 */
export class SoundPlayer {
  private readonly last = new Map<SoundKind, number>();

  constructor(
    private readonly options: {
      mode: () => SoundMode;
      focused: () => boolean;
      outputs: SoundOutput[];
      now?: () => number;
    },
  ) {}

  play(kind: SoundKind): void {
    const { mode, focused, now = Date.now } = this.options;
    if (mode() === "off") return;
    if (mode() === "unfocused" && focused()) return;
    const at = now();
    const before = this.last.get(kind);
    if (before !== undefined && at - before < REPEAT_AFTER_MS) return;
    this.last.set(kind, at);
    void this.deliver(kind);
  }

  private async deliver(kind: SoundKind): Promise<void> {
    for (const output of this.options.outputs) {
      try {
        if (await output(kind)) return;
      } catch {
        // Try the next way.
      }
    }
  }
}

/** The command the companion extension ("PolycarbonChat Companion") answers to. */
export const COMPANION_PLAY_COMMAND = "polycarbonchatCompanion.play";

/**
 * Asks the companion extension, which VS Code runs on the user's own machine, to play the sound. Over Remote SSH
 * and in dev containers PolycarbonChat runs on the other machine, and the companion is the only part that can reach the
 * user's speakers (see `companionCall`).
 */
export function companionOutput(
  execute: (command: string, ...args: unknown[]) => PromiseLike<unknown>,
  options: { now?: () => number; log?: (line: string) => void } = {},
): SoundOutput {
  return companionCall<SoundKind>(execute, COMPANION_PLAY_COMMAND, {
    ...options,
    missing:
      "The PolycarbonChat Companion is not installed on your computer; falling back to the chat view.",
  });
}

/** Asks the chat view to play the sound. It runs on the user's own machine, so it can. True if one was open. */
export function chatViewOutput(send: (kind: SoundKind) => boolean): SoundOutput {
  return (kind) => send(kind);
}
