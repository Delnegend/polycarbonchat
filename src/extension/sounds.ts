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

type Options = {
  file: (kind: SoundKind) => string;
  mode: () => SoundMode;
  focused: () => boolean;
  log?: (line: string) => void;
  platform?: NodeJS.Platform;
  spawn?: typeof nodeSpawn;
  now?: () => number;
};

/** The same sound is not played again within this long, so a burst of events is one sound, not a rattle. */
const REPEAT_AFTER_MS = 1500;
/** A player that has not finished by now is stopped. The sounds are about half a second long. */
const GIVE_UP_AFTER_MS = 10_000;

/**
 * Plays Cairn's sounds. They are played from the extension, with whatever program the system has, rather than from
 * the chat view: that view is closed whenever another panel is in front, which is just when a sound is wanted.
 * It never throws and never waits: a sound is a nicety, and a system with no way to play one gets silence.
 */
export class SoundPlayer {
  private readonly last = new Map<SoundKind, number>();
  /** Which candidate player worked last time, so it is tried first. */
  private working = 0;
  private unavailable = false;

  constructor(private readonly options: Options) {}

  play(kind: SoundKind): void {
    const { mode, focused, now = Date.now } = this.options;
    if (this.unavailable || mode() === "off") return;
    if (mode() === "unfocused" && focused()) return;
    const at = now();
    const before = this.last.get(kind);
    if (before !== undefined && at - before < REPEAT_AFTER_MS) return;
    this.last.set(kind, at);
    this.run(this.options.file(kind)).catch(() => undefined);
  }

  private async run(file: string): Promise<void> {
    const candidates = playersFor(this.options.platform ?? process.platform, file);
    // Start with the one that worked, then try the others.
    const order = [...candidates.keys()].sort(
      (a, b) => Number(b === this.working) - Number(a === this.working),
    );
    for (const index of order) {
      if (await this.attempt(candidates[index]!)) {
        this.working = index;
        return;
      }
    }
    this.unavailable = true;
    this.options.log?.("Sounds are off: no program on this system could play one.");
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
