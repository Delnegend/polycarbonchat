import { spawn as nodeSpawn } from "node:child_process";

export type Command = {
  command: string;
  args: string[];
  /** Extra environment for the program. Text that must not be read as part of a command goes here or in `args`. */
  env?: Record<string, string>;
};

/**
 * Runs one of several programs that can do the same job, and says whether one did. Which program a system has varies
 * (there are several ways to play a sound, or to show a notification, on Linux), so they are tried in turn, best
 * first, starting with the one that worked last time.
 *
 * It never throws. A program that is missing or fails is simply the next one's turn, and one that does not finish is
 * stopped. When none works it keeps quiet for `retryAfterMs` (for ever by default) instead of trying again at once.
 */
export class CommandRunner {
  /** Which candidate worked last time, so it is tried first. */
  private working = 0;
  private unavailableUntil = 0;
  private told = false;

  constructor(
    private readonly options: {
      spawn?: typeof nodeSpawn;
      now?: () => number;
      /** A program that has not finished by now is stopped. */
      giveUpAfterMs?: number;
      /** How long to leave it alone after none worked. */
      retryAfterMs?: number;
    } = {},
  ) {}

  /** True if a program did the job. `onGaveUp` is called the first time none of them could. */
  async run(candidates: Command[], onGaveUp?: () => void): Promise<boolean> {
    const { now = Date.now, retryAfterMs = Number.POSITIVE_INFINITY } = this.options;
    if (now() < this.unavailableUntil) return false;
    const order = [...candidates.keys()].sort(
      (a, b) => Number(b === this.working) - Number(a === this.working),
    );
    for (const index of order) {
      if (await this.attempt(candidates[index]!)) {
        this.working = index;
        this.unavailableUntil = 0;
        return true;
      }
    }
    this.unavailableUntil = now() + retryAfterMs;
    if (!this.told) {
      this.told = true;
      onGaveUp?.();
    }
    return false;
  }

  /** Runs one program. True if it finished well, false if it is missing, failed or hung. */
  private attempt({ command, args, env }: Command): Promise<boolean> {
    const { spawn = nodeSpawn, giveUpAfterMs = 10_000 } = this.options;
    return new Promise((resolve) => {
      try {
        const child = spawn(command, args, {
          stdio: "ignore",
          windowsHide: true,
          ...(env ? { env: { ...process.env, ...env } } : {}),
        });
        const timer = setTimeout(() => child.kill(), giveUpAfterMs);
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
