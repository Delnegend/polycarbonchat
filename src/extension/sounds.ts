import { spawn as nodeSpawn } from "node:child_process";

import type { SoundKind } from "../shared/attention";

/** When to play sounds: always, only while VS Code is not the window being used, or never. */
export type SoundMode = "always" | "unfocused" | "off";

export function soundMode(value: unknown): SoundMode {
  return value === "unfocused" || value === "off" ? value : "always";
}

type Command = { command: string; args: string[] };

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

/** A player is stopped if it has not finished by now. The sounds are about half a second long. */
const GIVE_UP_AFTER_MS = 10_000;

/**
 * Plays a sound file with whatever program this system has. It never throws: a sound is a nicety, and a system
 * with no way to play one gets silence (and one line in the log).
 */
export class OsSoundPlayer {
  /** Which candidate player worked last time, so it is tried first. */
  private working = 0;
  private unavailable = false;

  constructor(
    private readonly options: {
      log?: (line: string) => void;
      platform?: NodeJS.Platform;
      spawn?: typeof nodeSpawn;
    } = {},
  ) {}

  /** True if a program played the file. */
  async play(file: string): Promise<boolean> {
    if (this.unavailable) return false;
    const candidates = playersFor(this.options.platform ?? process.platform, file);
    // Start with the one that worked, then try the others.
    const order = [...candidates.keys()].sort(
      (a, b) => Number(b === this.working) - Number(a === this.working),
    );
    for (const index of order) {
      if (await this.attempt(candidates[index]!)) {
        this.working = index;
        return true;
      }
    }
    this.unavailable = true;
    this.options.log?.("Sounds are off: no program on this system could play one.");
    return false;
  }

  /** Runs one player. True if it played the sound, false if it is missing or failed. */
  private attempt({ command, args }: Command): Promise<boolean> {
    const spawn = this.options.spawn ?? nodeSpawn;
    return new Promise((resolve) => {
      try {
        const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
        const timer = setTimeout(() => child.kill(), GIVE_UP_AFTER_MS);
        child.once("error", () => {
          clearTimeout(timer);
          resolve(false);
        });
        child.once("close", (code) => {
          clearTimeout(timer);
          resolve(code === 0);
        });
      } catch {
        resolve(false);
      }
    });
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

/** The command the companion extension ("PolycarbonChat Sounds") answers to. */
export const COMPANION_PLAY_COMMAND = "polycarbonchatSounds.play";

/** How long to wait before looking again for a companion that was not there. */
const COMPANION_RETRY_MS = 60_000;

/**
 * Asks the companion extension, which VS Code runs on the user's own machine, to play the sound. Over Remote SSH
 * and in dev containers PolycarbonChat runs on the other machine, and the companion is the only part that can reach the
 * user's speakers. VS Code routes a command to whichever machine has it, so this is just running a command; if
 * nobody has it, the companion is not installed.
 */
export function companionOutput(
  execute: (command: string, ...args: unknown[]) => PromiseLike<unknown>,
  options: { now?: () => number; log?: (line: string) => void } = {},
): SoundOutput {
  const { now = Date.now, log } = options;
  let missingUntil = 0;
  let told = false;
  return async (kind) => {
    if (now() < missingUntil) return false;
    try {
      return (await execute(COMPANION_PLAY_COMMAND, kind)) === true;
    } catch {
      missingUntil = now() + COMPANION_RETRY_MS;
      if (!told) {
        told = true;
        log?.(
          "The PolycarbonChat Sounds companion is not installed on your computer; falling back to the chat view.",
        );
      }
      return false;
    }
  };
}

/** Asks the chat view to play the sound. It runs on the user's own machine, so it can. True if one was open. */
export function chatViewOutput(send: (kind: SoundKind) => boolean): SoundOutput {
  return (kind) => send(kind);
}
