import type { spawn as nodeSpawn, SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";

export type SpawnBehaviour = "ok" | "fails" | "missing" | "hangs";

export function fakeSpawn(behaviour: Record<string, SpawnBehaviour>) {
  const started: { command: string; env: SpawnOptions["env"] }[] = [];
  const killed: string[] = [];
  const spawn = (command: string, _args: readonly string[], options: SpawnOptions) => {
    started.push({ command, env: options.env });
    const child = Object.assign(new EventEmitter(), {
      kill() {
        killed.push(command);
        child.emit("close", null);
        return true;
      },
    });
    const how = behaviour[command] ?? "missing";
    queueMicrotask(() => {
      if (how === "missing") {
        child.emit("error", Object.assign(new Error("not found"), { code: "ENOENT" }));
      } else if (how !== "hangs") {
        child.emit("close", how === "ok" ? 0 : 1);
      }
    });
    return child;
  };
  return { spawn: spawn as unknown as typeof nodeSpawn, started, killed };
}
