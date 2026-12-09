import { describe, expect, it, vi } from "vite-plus/test";

import type { HostToWebview, SessionEvent } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { REWIND_REFUSALS } from "../harnesses/claude";
import { createContext, createLog, testAgents } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

/** An agent that the extension takes for the Claude adapter (by how it is launched) or not. */
async function chat(options: { claude: boolean; env?: Record<string, string> }) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: options.claude ? [fixture, "claude-agent-acp"] : [fixture],
      env: { FAKE_MODE: "ok", FAKE_REWIND: "on", ...options.env },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  await manager.start("agent");
  const id = await manager.newSession("agent");
  const events = (): SessionEvent[] => manager.snapshot(id)?.events ?? [];
  const state = () => reduceAll(id, events());
  const say = (text: string) => manager.prompt(id, `m-${text}`, text, []);
  // The agent's log arrives in pieces that may hold several lines, so it is read as one text.
  const logged = () => lines.join("\n");
  return { manager, messages, logged, id, events, state, say };
}

const users = (state: ReturnType<typeof reduceAll>) =>
  state.items.flatMap((i) => (i.kind === "user" ? [i] : []));

describe("the Claude adapter's extras", () => {
  it("is told the client wants rewinding and file reports, and that it takes positions", async () => {
    const { manager, logged } = await chat({ claude: true });
    try {
      await vi.waitFor(() =>
        expect(logged()).toContain("client-cursors=true air-rewind=true air-report=true"),
      );
    } finally {
      manager.dispose();
    }
  });

  it("gives another agent the positions but nothing of the Claude adapter's extras", async () => {
    const { manager, logged } = await chat({ claude: false });
    try {
      await vi.waitFor(() =>
        expect(logged()).toContain("client-cursors=true air-rewind=false air-report=false"),
      );
    } finally {
      manager.dispose();
    }
  });

  it("says its messages can be rewound, and says nothing for an agent that cannot", async () => {
    const a = await chat({ claude: true });
    const b = await chat({ claude: false });
    try {
      expect(a.manager.agentStates()[0]?.editing).toBe("rewind");
      expect(b.manager.agentStates()[0]?.editing).toBeUndefined();
    } finally {
      a.manager.dispose();
      b.manager.dispose();
    }
  });

  it("asks for a report of the changed files with each message, and the chat gets it", async () => {
    const { manager, logged, say, state } = await chat({ claude: true });
    try {
      await say("first");
      await vi.waitFor(() => expect(logged()).toContain("prompt-meta="));
      const meta = JSON.parse(/prompt-meta=(.*)/.exec(logged())![1]!) as {
        jetbrains: {
          air: { agentFileChangeReportRequest: { version: number; requestId: string } };
        };
      };
      expect(meta.jetbrains.air.agentFileChangeReportRequest.version).toBe(1);
      expect(meta.jetbrains.air.agentFileChangeReportRequest.requestId).toMatch(/^[\w.:-]{1,128}$/);
      expect(state().changedFiles).toEqual(["/work/by-helper.ts"]);
    } finally {
      manager.dispose();
    }
  });

  it("sends a different request id with each message", async () => {
    const { manager, logged, say } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      await vi.waitFor(() => expect(logged().match(/prompt-meta=/g)).toHaveLength(2));
      const ids = [...logged().matchAll(/"requestId":"([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(2);
    } finally {
      manager.dispose();
    }
  });

  it("sends nothing extra with a message to another agent", async () => {
    const { manager, logged, say } = await chat({ claude: false });
    try {
      await say("one");
      await vi.waitFor(() => expect(logged()).toContain("prompt-meta=null"));
    } finally {
      manager.dispose();
    }
  });
});

describe("rewinding a chat", () => {
  it("puts the agent's position on each message after the first announcement", async () => {
    const { manager, say, state } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      expect(users(state()).map((u) => u.cursor)).toEqual([
        { id: "before:u1", rewind: true },
        { id: "before:u2", rewind: true },
      ]);
    } finally {
      manager.dispose();
    }
  });

  it("asks the agent to go back to the position, and then the chat loses that message and what came after", async () => {
    const { manager, logged, id, say, state, events } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      await say("three");
      await manager.rewindSession(id, "before:u2", 1);
      await vi.waitFor(() => expect(logged()).toContain(`rewind ${id} before:u2`));
      expect(events().some((e) => e.type === "rewound")).toBe(true);
      expect(users(state()).map((u) => u.text)).toEqual(["one"]);
      expect(state().running).toBe(false);
    } finally {
      manager.dispose();
    }
  });

  it("tells every chat view, so a second view shows the same", async () => {
    const { manager, messages, id, say } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      await manager.rewindSession(id, "before:u2", 1);
      const sent = messages.flatMap((m) =>
        m.type === "session/events" && m.sessionId === id ? m.events : [],
      );
      expect(sent).toContainEqual(expect.objectContaining({ type: "rewound", userIndex: 1 }));
    } finally {
      manager.dispose();
    }
  });

  it("can be followed by a new message in the same chat", async () => {
    const { manager, id, say, state } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      await manager.rewindSession(id, "before:u2", 1);
      await say("two, said better");
      expect(users(state()).map((u) => u.text)).toEqual(["one", "two, said better"]);
    } finally {
      manager.dispose();
    }
  });

  it("says why when the agent refuses, and leaves the chat as it was", async () => {
    const { manager, id, say, state } = await chat({
      claude: true,
      env: { FAKE_REWIND_REFUSE: "busy" },
    });
    try {
      await say("one");
      await say("two");
      await expect(manager.rewindSession(id, "before:u2", 1)).rejects.toThrow(REWIND_REFUSALS.busy);
      expect(users(state()).map((u) => u.text)).toEqual(["one", "two"]);
    } finally {
      manager.dispose();
    }
  });

  it("says something plain for a reason it does not know", async () => {
    const { manager, id, say } = await chat({
      claude: true,
      env: { FAKE_REWIND_REFUSE: "new-reason" },
    });
    try {
      await say("one");
      await say("two");
      await expect(manager.rewindSession(id, "before:u2", 1)).rejects.toThrow(
        "The agent would not go back to that message.",
      );
    } finally {
      manager.dispose();
    }
  });

  it("is refused for an agent that has no way to rewind, without asking it", async () => {
    const { manager, logged, id, say } = await chat({ claude: false });
    try {
      await say("one");
      await say("two");
      await expect(manager.rewindSession(id, "before:u2", 1)).rejects.toThrow(
        "cannot go back to an earlier message",
      );
      expect(logged()).not.toContain("rewind ");
    } finally {
      manager.dispose();
    }
  });

  it("is refused for a chat that is not open", async () => {
    const { manager } = await chat({ claude: true });
    try {
      await expect(manager.rewindSession("nope", "before:u1", 0)).rejects.toThrow("no longer open");
    } finally {
      manager.dispose();
    }
  });

  it("a chat forked after a rewind starts from the rewound conversation, with no positions of the old chat", async () => {
    const { manager, id, say } = await chat({ claude: true });
    try {
      await say("one");
      await say("two");
      await manager.rewindSession(id, "before:u2", 1);
      const forked = await manager.forkSession(id);
      const copy = reduceAll(forked, manager.snapshot(forked)?.events ?? []);
      expect(users(copy).map((u) => [u.text, u.cursor])).toEqual([["one", undefined]]);
    } finally {
      manager.dispose();
    }
  });
});
