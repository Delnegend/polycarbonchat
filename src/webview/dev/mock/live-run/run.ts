import type { SessionEventBody } from "@shared/protocol";

import type { Questions } from "../questions";

/**
 * What a run needs of the fake host: to add to a chat, to know whether the chat still exists, and the questions it
 * can put to the user.
 */
export type RunHost = {
  push: (sessionId: string, body: SessionEventBody) => void;
  exists: (sessionId: string) => boolean;
  questions: Questions;
};

/** Who a timer belongs to when it is the chat's own agent and not one of its helpers. */
export const MAIN = "main";

/**
 * The mock agent's answer to any prompt, so there is no trigger word to remember. It plays the lot: a plan,
 * thinking, a read, two helpers (one reads code and finishes; the other asks before running a command and can be
 * stopped on its own), then a question in the shape of a form and a page to visit, then the agent's own edit, which
 * asks for permission too, and a streamed final answer.
 */
export type Run = {
  timers: Map<string, Set<ReturnType<typeof setTimeout>>>;
  working: Set<string>;
  /** The question waiting for the user, and who asked: a helper, or (null) the chat's own agent. */
  asking: { requestId: string; child: string | null } | null;
  /** Streams words from the chat's own agent, then carries on. */
  say: (text: string, then: () => void) => void;
  /** What the chat's own agent does once every helper has finished or been stopped. */
  afterHelpers: () => void;
  /** Moves the plan along: this many steps done, the next one in progress. */
  setPlan: (done: number) => void;
  /** A helper was stopped before it finished, so the wrap-up cannot claim its work was done. */
  stopped: boolean;
  /**
   * Runs `fn` after `ms` on behalf of `owner` (the chat's own agent, or a helper), unless the chat is gone by
   * then. Everything the run does later goes through this, so stopping the owner cancels it all.
   */
  at: (owner: string, ms: number, fn: () => void) => void;
  /** Ids are new for every run, as a real agent's are, so one run never overwrites another's rows. */
  ids: {
    explore: string;
    tests: string;
    task1: string;
    task2: string;
    bash: string;
    fetch: string;
    edit: string;
  };
};

/** Cancels everything a run still has waiting, or, with an owner, only that owner's. */
export function cancelTimers(run: Run, owner?: string): void {
  for (const [who, timers] of run.timers) {
    if (owner !== undefined && who !== owner) continue;
    for (const timer of timers) clearTimeout(timer);
    run.timers.delete(who);
  }
}
