/** How long to wait before looking again for a companion that was not there. */
const COMPANION_RETRY_MS = 60_000;

/**
 * Makes the call to a command of the companion extension, which VS Code runs on the user's own machine. VS Code
 * routes a command to whichever machine has it, so over Remote SSH and in dev containers PolycarbonChat (on the other
 * machine) reaches the companion just by running it. If nobody has the command, the companion is not installed: that
 * is said once in the log, and not looked for again for a minute.
 *
 * The answer is true when the companion did the job, so the caller knows it need not try anything else.
 */
export function companionCall<Arg>(
  execute: (command: string, ...args: unknown[]) => PromiseLike<unknown>,
  command: string,
  options: { now?: () => number; log?: (line: string) => void; missing: string },
): (arg: Arg) => Promise<boolean> {
  const { now = Date.now, log } = options;
  let missingUntil = 0;
  let told = false;
  return async (arg) => {
    if (now() < missingUntil) return false;
    try {
      return (await execute(command, arg)) === true;
    } catch {
      missingUntil = now() + COMPANION_RETRY_MS;
      if (!told) {
        told = true;
        log?.(options.missing);
      }
      return false;
    }
  };
}
