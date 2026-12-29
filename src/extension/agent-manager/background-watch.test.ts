import { describe, expect, it, vi } from "vite-plus/test";

import type { SessionEventBody } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import type { BackgroundSnapshot } from "../harnesses/types";
import { BackgroundWatch } from "./background-watch";
import type { Hub } from "./hub";

function setup() {
  const events: (SessionEventBody & { at: number })[] = [];
  const hub = {
    sessions: new Map([["chat", {}]]),
    prompting: new Set<string>(),
    ownTurns: new Map<string, string>(),
    log: { info: vi.fn() },
    push: (_: string, body: SessionEventBody) => events.push({ ...body, at: 0 }),
  };
  return { events, watch: new BackgroundWatch(hub as unknown as Hub, 0) };
}

const job = { id: "j", name: "sleep 25" };
const idle = { id: "i1", type: "idle" };
const synthetic = { id: "s", type: "synthetic" };

/** Gives these answers one after another, then nothing going on. */
function looks(...answers: BackgroundSnapshot[]) {
  return async () => answers.shift() ?? { jobs: [], messages: [] };
}

describe("following an agent's background work by asking", () => {
  it("lists a command without a stop, and shows the turn it wakes the agent for", async () => {
    const { events, watch } = setup();
    await watch.watch(
      "chat",
      looks(
        { jobs: [job], messages: [idle] },
        { jobs: [], messages: [synthetic, idle] },
        { jobs: [], messages: [{ id: "i2", type: "idle" }, synthetic, idle] },
      ),
      () => true,
    );
    expect(reduceAll("chat", events.slice(0, 1)).tasks).toEqual([{ ...job, canStop: false }]);
    expect(events.map((e) => e.type)).toEqual(["update", "update", "turn_start", "turn_end"]);
    expect(reduceAll("chat", events)).toMatchObject({ tasks: [], running: false });
  });

  it("tells of a turn that was over before it could be seen running", async () => {
    const { events, watch } = setup();
    await watch.watch(
      "chat",
      looks(
        { jobs: [job], messages: [idle] },
        { jobs: [], messages: [{ id: "i2", type: "idle" }, synthetic, idle] },
      ),
      () => true,
    );
    expect(events.map((e) => e.type).slice(-2)).toEqual(["turn_start", "turn_end"]);
  });

  it("takes its rows down when the agent cannot be asked any more", async () => {
    const { events, watch } = setup();
    let asked = 0;
    await watch.watch(
      "chat",
      async () => {
        if (asked++ === 0) return { jobs: [job], messages: [] };
        throw new Error("gone");
      },
      () => true,
    );
    expect(reduceAll("chat", events).tasks).toEqual([]);
  });
});
