import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ElicitationAnswer, ElicitationRequest } from "../../shared/elicitation";
import type { HostToWebview, SessionEvent } from "../../shared/protocol";
import { reduceAll } from "../../shared/session";
import { createContext, createLog, testAgents, testOpened } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

/** The line in which the fake agent reports what it heard back (and not the one that says what the chat offered). */
const answerPrefix = "elicitation=";
const reportedAnswers = (chunks: string[]) =>
  chunks.flatMap((chunk) =>
    chunk
      .replace(/^\[agent\] /, "")
      .split("\n")
      .filter((line) => line.startsWith(answerPrefix)),
  );

/** A chat with an agent that, when prompted, asks the user a question (see the fake agent). */
async function chat(prompt: string, env: Record<string, string> = {}) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "ok", FAKE_PROMPT: prompt, ...env },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  const messages: HostToWebview[] = [];
  manager.onMessage((m) => messages.push(m));
  const sounds: string[] = [];
  manager.onSound = (kind) => sounds.push(kind);
  const notices: { title: string; body: string }[] = [];
  manager.onNotice = (notice) => notices.push(notice);
  await manager.start("agent");
  const id = await manager.newSession("agent");
  const events = () => manager.snapshot(id)?.events ?? ([] as SessionEvent[]);
  const waiting = () => reduceAll(id, events()).elicitations;
  const asked = async (): Promise<ElicitationRequest> => {
    await vi.waitFor(() => expect(waiting()).toHaveLength(1));
    return waiting()[0]!;
  };
  /** What the agent heard back, as it reported it. */
  const heard = async () => {
    return vi.waitFor(() => {
      const line = reportedAnswers(lines)[0];
      expect(line).toBeDefined();
      return JSON.parse(line!.slice(answerPrefix.length));
    });
  };
  const answer = (request: ElicitationRequest, a: ElicitationAnswer) =>
    manager.respondElicitation(id, request.requestId, a);
  return { manager, id, messages, sounds, notices, lines, events, waiting, asked, heard, answer };
}

const GOOD = { name: "Sam", flavour: "banana", count: "3", ok: "true", tags: ["y", "x"] };

describe("questions in the shape of a form", () => {
  beforeEach(() => {
    testOpened.length = 0;
  });

  it("are announced to the agent as something the chat can show: forms and pages", async () => {
    const { manager, lines } = await chat("elicit");
    try {
      expect(lines.some((l) => l.includes('client-elicitation={"form":{},"url":{}}'))).toBe(true);
    } finally {
      manager.dispose();
    }
  });

  it("reach the chat as fields, and the answers go back to the agent in the types it asked for", async () => {
    const { manager, id, asked, heard, answer, waiting } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      expect(request).toMatchObject({ mode: "form", message: "Set up the project" });
      if (request.mode !== "form") throw new Error("expected a form");
      expect(request.fields.map((f) => [f.name, f.kind, f.required])).toEqual([
        ["name", "text", true],
        ["flavour", "choice", true],
        ["count", "integer", false],
        ["ok", "boolean", false],
        ["tags", "multi", false],
      ]);
      answer(request, { action: "accept", answers: GOOD });
      expect(await heard()).toEqual({
        action: "accept",
        content: { name: "Sam", flavour: "banana", count: 3, ok: true, tags: ["y", "x"] },
      });
      await turn;
      expect(waiting()).toEqual([]);
    } finally {
      manager.dispose();
    }
  });

  it("hand the agent nothing but the form's own fields, even if the chat sends more", async () => {
    const { manager, id, asked, heard, answer } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      answer(request, {
        action: "accept",
        answers: { ...GOOD, rogue: "x", __proto__: "y" } as never,
      });
      const reply = await heard();
      expect(Object.keys(reply.content).sort()).toEqual(["count", "flavour", "name", "ok", "tags"]);
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("keep waiting when the answer does not fit the form, and take a corrected one", async () => {
    const { manager, id, asked, heard, answer, waiting, lines } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      answer(request, { action: "accept", answers: { ...GOOD, name: "S", count: "40" } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(waiting()).toHaveLength(1);
      expect(reportedAnswers(lines)).toEqual([]);
      answer(request, { action: "accept", answers: GOOD });
      expect((await heard()).action).toBe("accept");
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("can be declined, or dismissed, and the agent hears which", async () => {
    for (const action of ["decline", "cancel"] as const) {
      const { manager, id, asked, heard, answer } = await chat("elicit");
      try {
        const turn = manager.prompt(id, "m1", "go", []);
        answer(await asked(), { action });
        expect(await heard()).toEqual({ action });
        await turn;
      } finally {
        manager.dispose();
      }
    }
  });

  it("are cancelled, and leave the chat, when the user stops the turn", async () => {
    const { manager, id, asked, heard, waiting } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      await asked();
      await manager.cancel(id);
      expect(await heard()).toEqual({ action: "cancel" });
      expect(waiting()).toEqual([]);
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("are cancelled when their chat is closed", async () => {
    const { manager, id, asked, heard } = await chat("elicit");
    try {
      void manager.prompt(id, "m1", "go", []).catch(() => undefined);
      await asked();
      await manager.closeSession(id);
      expect(await heard()).toEqual({ action: "cancel" });
    } finally {
      manager.dispose();
    }
  });

  it("sound and notify like a permission question, with the agent's own words", async () => {
    const { manager, id, asked, answer, sounds, notices } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      expect(sounds).toEqual(["input"]);
      expect(notices[0]).toMatchObject({
        title: expect.stringContaining("Needs your answer"),
        body: "Set up the project",
      });
      answer(request, { action: "decline" });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("are ignored when they are not about a waiting question", async () => {
    const { manager, id, asked, answer, waiting } = await chat("elicit");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      manager.respondElicitation(id, "no-such-question", { action: "decline" });
      manager.respondElicitation("no-such-chat", request.requestId, { action: "decline" });
      await manager.openElicitationUrl(id, request.requestId); // a form has no page to open
      expect(waiting()).toHaveLength(1);
      expect(testOpened).toEqual([]);
      answer(request, { action: "decline" });
      await turn;
    } finally {
      manager.dispose();
    }
  });
});

describe("a choice question with a box to type your own answer", () => {
  it("arrives as one question, with the box linked to it", async () => {
    const { manager, id, asked, answer } = await chat("elicit-custom");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      if (request.mode !== "form") throw new Error("expected a form");
      expect(request.fields.map((f) => [f.name, f.kind])).toEqual([
        ["question_0", "choice"],
        ["question_0_custom", "text"],
      ]);
      expect(request.fields[0]).toMatchObject({ custom: "question_0_custom" });
      expect(request.fields[1]).toMatchObject({ customFor: "question_0" });
      answer(request, { action: "decline" });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("gives the agent a picked option as it is", async () => {
    const { manager, id, asked, heard, answer } = await chat("elicit-custom");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      answer(await asked(), { action: "accept", answers: { question_0: "Return a result" } });
      expect(await heard()).toEqual({
        action: "accept",
        content: { question_0: "Return a result" },
      });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("gives the agent the typed text alone, even for a required choice", async () => {
    const { manager, id, asked, heard, answer } = await chat("elicit-custom");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      answer(await asked(), {
        action: "accept",
        answers: { question_0_custom: "Log it and go on" },
      });
      expect(await heard()).toEqual({
        action: "accept",
        content: { question_0_custom: "Log it and go on" },
      });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("gives the agent only the typed text when a choice was picked as well, so the agent does not keep the pick", async () => {
    const { manager, id, asked, heard, answer } = await chat("elicit-custom");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      answer(await asked(), {
        action: "accept",
        answers: { question_0: "Throw", question_0_custom: "Something else" },
      });
      expect(await heard()).toEqual({
        action: "accept",
        content: { question_0_custom: "Something else" },
      });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("keeps waiting when neither is given", async () => {
    const { manager, id, asked, answer, waiting, lines } = await chat("elicit-custom");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      answer(request, { action: "accept", answers: {} });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(waiting()).toHaveLength(1);
      expect(reportedAnswers(lines)).toEqual([]);
      answer(request, { action: "decline" });
      await turn;
    } finally {
      manager.dispose();
    }
  });
});

describe("questions that point to a page", () => {
  beforeEach(() => {
    testOpened.length = 0;
  });

  it("show the address, and open it, as agreement, only when the user chooses to", async () => {
    const { manager, id, asked, heard } = await chat("elicit-url");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      const request = await asked();
      expect(request).toMatchObject({ mode: "url", url: "https://example.com/login" });
      expect(testOpened).toEqual([]);
      await manager.openElicitationUrl(id, request.requestId);
      expect(testOpened).toEqual(["https://example.com/login"]);
      expect(await heard()).toEqual({ action: "accept" });
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("can be declined without opening anything", async () => {
    const { manager, id, asked, heard, answer } = await chat("elicit-url");
    try {
      const turn = manager.prompt(id, "m1", "go", []);
      answer(await asked(), { action: "decline" });
      expect(await heard()).toEqual({ action: "decline" });
      expect(testOpened).toEqual([]);
      await turn;
    } finally {
      manager.dispose();
    }
  });

  it("are never opened when the address is not a web page", async () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "vscode://x/y"]) {
      const { manager, id, heard, waiting, messages } = await chat("elicit-url", { FAKE_URL: url });
      try {
        await manager.prompt(id, "m1", "go", []);
        expect(await heard()).toEqual({ action: "cancel" });
        expect(waiting()).toEqual([]);
        expect(testOpened).toEqual([]);
        expect(messages.some((m) => m.type === "toast")).toBe(true);
      } finally {
        manager.dispose();
      }
    }
  });
});

describe("questions the chat cannot show", () => {
  it("are cancelled at once, and the user is told, when a needed field is of a kind nobody can show", async () => {
    const { manager, id, heard, waiting, messages, lines } = await chat("elicit-bad");
    try {
      await manager.prompt(id, "m1", "go", []);
      expect(await heard()).toEqual({ action: "cancel" });
      expect(waiting()).toEqual([]);
      expect(messages.find((m) => m.type === "toast")).toMatchObject({
        message: expect.stringContaining("cannot show"),
      });
      expect(lines.some((l) => l.includes("cannot show"))).toBe(true);
    } finally {
      manager.dispose();
    }
  });

  it("are cancelled when they are of a kind nobody knows", async () => {
    const { manager, id, heard, waiting } = await chat("elicit-other");
    try {
      await manager.prompt(id, "m1", "go", []);
      expect(await heard()).toEqual({ action: "cancel" });
      expect(waiting()).toEqual([]);
    } finally {
      manager.dispose();
    }
  });
});
