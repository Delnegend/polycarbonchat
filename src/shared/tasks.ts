/**
 * The work an agent leaves running after it answers, as Claude's adapter reports it to a client that asks (the
 * `asyncTasks` capability): a command in the background, a monitor, and so on. A turn the agent starts on its own,
 * say when such a command finishes, is reported the same way, as a task of the type `turn`.
 *
 * The protocol library drops these updates, not knowing them, so they travel in the `_meta` of a
 * `session_info_update` (see `wire-tap.ts`).
 */

export type BackgroundTask = {
  id: string;
  name: string;
  canStop: boolean;
};

export type TaskUpdate =
  | { kind: "spawned"; task: BackgroundTask; turn: boolean }
  /** Only a task that is over matters: one that is paused is still listed. */
  | { kind: "ended"; id: string; state: "completed" | "failed" | "stopped" };

/** Where a task update is carried in a `session_info_update`. */
export const TASK_META_KEY = "polycarbonchat.task";

/** The adapter's method for stopping one task. */
export const STOP_TASK_METHOD = "_session/async_task/stop";

export function taskUpdateOf(update: {
  sessionUpdate: string;
  _meta?: Record<string, unknown> | null;
}): TaskUpdate | null {
  if (update.sessionUpdate !== "session_info_update") return null;
  const raw = update._meta?.[TASK_META_KEY] as Record<string, unknown> | undefined;
  const id = raw?.asyncTaskId;
  if (typeof id !== "string") return null;
  if (raw?.sessionUpdate === "async_task_spawned") {
    const name = typeof raw.name === "string" ? raw.name : "Background task";
    return {
      kind: "spawned",
      task: { id, name, canStop: raw.canStop === true },
      turn: raw.taskType === "turn",
    };
  }
  const state = raw?.state;
  return state === "completed" || state === "failed" || state === "stopped"
    ? { kind: "ended", id, state }
    : null;
}
