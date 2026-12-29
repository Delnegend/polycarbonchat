import type * as acp from "@agentclientprotocol/sdk/unstable";

import { TASK_META_KEY } from "../../shared/tasks";
import type { BackgroundSnapshot } from "../harnesses/types";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";

const POLL_MS = 2000;
/** Looks with nothing going on before giving up: an agent can wake a moment after its last command ends. */
const QUIET_POLLS = 3;
const MAX_FAILURES = 3;

/**
 * Follows what an agent has running in the background by asking it, for one that reports none of it over the protocol
 * (see `Harness.background`): its running work is listed, and a turn it starts on its own is shown as working.
 * Nothing can be stopped this way. A chat is followed only while there is something to follow.
 */
export class BackgroundWatch {
  private readonly watched = new Set<string>();

  constructor(
    private readonly hub: Hub,
    private readonly pollMs = POLL_MS,
  ) {}

  /** Follows a chat from the end of a turn. `alive` says whether the agent's process is still the same one. */
  async watch(
    sessionId: string,
    look: () => Promise<BackgroundSnapshot>,
    alive: () => boolean,
  ): Promise<void> {
    if (this.watched.has(sessionId)) return;
    this.watched.add(sessionId);
    const listed = new Set<string>();
    // The turns the agent started on its own that are dealt with. The first look finds the ones from before.
    let seen: Set<string> | undefined;
    let open = false;
    let quiet = 0;
    let failures = 0;
    const current = () => alive() && this.hub.sessions.has(sessionId);
    try {
      while (current() && quiet < QUIET_POLLS && failures < MAX_FAILURES) {
        let now: BackgroundSnapshot;
        try {
          now = await look();
          failures = 0;
        } catch (error) {
          if (++failures === MAX_FAILURES)
            this.hub.log.info(`Cannot follow background work: ${errorMessage(error)}`);
          await this.wait();
          continue;
        }
        if (!current()) break;

        for (const job of now.jobs) {
          if (listed.has(job.id)) continue;
          listed.add(job.id);
          this.say(sessionId, {
            sessionUpdate: "async_task_spawned",
            asyncTaskId: job.id,
            name: job.name,
            canStop: false,
          });
        }
        for (const id of listed) {
          if (now.jobs.some((job) => job.id === id)) continue;
          listed.delete(id);
          this.end(sessionId, id);
        }

        // Newest first. An `idle` closes a turn; a `synthetic` message is what starts one without the user.
        const woken = now.messages.filter((m) => m.type === "synthetic");
        if (!seen || this.hub.prompting.has(sessionId)) {
          seen = new Set([...(seen ?? []), ...woken.map((m) => m.id)]);
          open = false;
        } else {
          const fresh = woken.filter((m) => !seen!.has(m.id));
          if (fresh.length > 0 && !open) {
            open = true;
            this.hub.ownTurns.set(sessionId, "");
            this.hub.push(sessionId, { type: "turn_start" });
          }
          for (const m of fresh) seen.add(m.id);
          if (open && now.messages[0]?.type === "idle") {
            open = false;
            if (this.hub.ownTurns.delete(sessionId))
              this.hub.push(sessionId, { type: "turn_end", stopReason: "end_turn" });
          }
        }

        quiet = listed.size === 0 && !open ? quiet + 1 : 0;
        if (quiet < QUIET_POLLS) await this.wait();
      }
    } finally {
      this.watched.delete(sessionId);
      // Given up on: nothing would ever take these down again. (A restarted agent's chats are cleared already.)
      if (current()) {
        for (const id of listed) this.end(sessionId, id);
        if (open && this.hub.ownTurns.delete(sessionId))
          this.hub.push(sessionId, { type: "turn_end", stopReason: "end_turn" });
      }
    }
  }

  private end(sessionId: string, asyncTaskId: string): void {
    this.say(sessionId, {
      sessionUpdate: "async_task_state_update",
      asyncTaskId,
      state: "completed",
    });
  }

  /** Tells the chat about a task in the shape the adapters' reports arrive in (see `shared/tasks.ts`). */
  private say(sessionId: string, task: Record<string, unknown>): void {
    const update = { sessionUpdate: "session_info_update", _meta: { [TASK_META_KEY]: task } };
    this.hub.push(sessionId, { type: "update", update: update as acp.SessionUpdate });
  }

  private wait(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.pollMs).unref?.());
  }
}
