import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { AgentConfig, HostToWebview, SessionEvent } from "../../shared/protocol";
import { AgentManager } from "./index";
import {
  captureMessages,
  createContext,
  createLog,
  fakeAgent,
  reportedMcpServers,
  testAgents,
  testSettings,
} from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());
// Writing goes through the editor, which a test has none of. A real write, so a refusal here is the guard's doing.
vi.mock("../workspace", async (original) => ({
  ...(await original<typeof import("../workspace")>()),
  writeTextFile: async (request: { path: string; content: string }) =>
    writeFileSync(request.path, request.content),
}));

let folder = "";
let release = "";
let managers: AgentManager[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "asks-"));
  release = join(folder, "release");
  testSettings.askAgents = true;
});

afterEach(() => {
  for (const manager of managers) manager.dispose();
  managers = [];
  for (const key of Object.keys(testSettings)) delete testSettings[key];
  rmSync(folder, { recursive: true, force: true });
});

const agent = (id: string, env: Record<string, string> = {}): AgentConfig => ({
  ...fakeAgent({ FAKE_RELEASE: release, ...env }),
  id,
  name: id === "lead" ? "Lead" : "Helper",
});

type Reply = { error: boolean; text: string };

/** What an agent does with the address it was given. */
async function call(url: string, name: string, args: object): Promise<Reply> {
  const reply = await fetch(url, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result, error } = (await reply.json()) as any;
  if (error) return { error: true, text: error.message };
  return { error: Boolean(result.isError), text: result.content[0].text };
}

/**
 * Two agents: "lead", which stays at work on the user's message until released or stopped, and "helper", which is
 * asked. Gives the lead's chat, the address it got, and a way to watch what happens.
 */
async function setup(
  helper: Record<string, string> = {},
  options: { askWaitMs?: number; lead?: Record<string, string>; busy?: boolean } = {},
) {
  testAgents.current = [
    agent("lead", { FAKE_PROMPT: "hold", ...options.lead }),
    agent("helper", { FAKE_ASK_MODE: "config", FAKE_PROMPT: "review", ...helper }),
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log, { askWaitMs: options.askWaitMs });
  managers.push(manager);
  const messages = captureMessages(manager);
  const sounds: string[] = [];
  manager.onSound = (kind) => sounds.push(kind);
  const lead = await manager.newSession("lead");
  await vi.waitFor(() => expect(reportedMcpServers(lines).length).toBeGreaterThan(0));
  const url = reportedMcpServers(lines)[0]![0]!.url as string;
  let turn = Promise.resolve();
  if (options.busy !== false) turn = manager.prompt(lead, "m1", "get a second opinion", []);
  const eventsOf = (id: string) => manager.snapshot(id)?.events ?? [];
  const helperChat = () =>
    messages.flatMap((m: HostToWebview) =>
      m.type === "session/snapshot" && m.meta.agentId === "helper" ? [m.meta.sessionId] : [],
    )[0];
  const said = (pattern: string) => lines.join("\n").split(pattern).length - 1;
  const logged = (pattern: string) => vi.waitFor(() => expect(said(pattern)).toBeGreaterThan(0));
  return { manager, lead, url, turn, lines, messages, sounds, eventsOf, helperChat, said, logged };
}

const ask = (url: string, more: object = {}) =>
  call(url, "ask_agent", { agent: "helper", question: "Is this right?\nSecond line.", ...more });

const ofType = <T extends SessionEvent["type"]>(events: SessionEvent[], type: T) =>
  events.filter((e): e is Extract<SessionEvent, { type: T }> => e.type === type);

describe("who is given the tools", () => {
  it("gives an agent an address that names it, when there is another agent to ask", async () => {
    const { url } = await setup();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]{48}\/lead$/);
  });

  it.each([
    ["the setting is off", false, 2],
    ["there is only one agent", true, 1],
  ])("gives nothing when %s", async (_why, on, count) => {
    testSettings.askAgents = on;
    testAgents.current = [agent("lead"), agent("helper")].slice(0, count);
    const { log, lines } = createLog();
    const manager = new AgentManager(createContext(), log);
    managers.push(manager);
    await manager.newSession("lead");
    await vi.waitFor(() => expect(reportedMcpServers(lines)).toEqual([[]]));
  });

  it("names the other agents in the tool, not the asking one", async () => {
    const { url } = await setup();
    const reply = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const { result } = (await reply.json()) as any;
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual(["ask_agent", "get_answer"]);
    expect(result.tools[0].description).toContain('"helper" (Helper)');
    expect(result.tools[0].description).not.toContain('"lead"');
  });
});

describe("asking", () => {
  it("opens a read-only chat with the other agent, without tools, and brings back all it said", async () => {
    const t = await setup();
    const reply = await ask(t.url);
    expect(reply.error).toBe(false);
    expect(reply.text).toContain("Helper replied:\n\nLooking.\n\nIt looks fine.");
    expect(reply.text).toContain('conversation: "ask-1"');
    await t.logged("asked mode=plan");
    await t.logged("Another coding agent (Lead)");
    // The lead was told about the tools; the one asked was told about none.
    expect(reportedMcpServers(t.lines).at(-1)).toEqual([]);

    const events = t.eventsOf(t.helperChat()!);
    expect(ofType(events, "user_prompt")[0]?.text).toContain("Is this right?");
    expect(ofType(events, "turn_end").at(-1)?.stopReason).toBe("end_turn");
    const titles = events.flatMap((e) =>
      e.type === "update" && e.update.sessionUpdate === "session_info_update"
        ? [e.update.title]
        : [],
    );
    expect(titles).toEqual(["Lead asks: Is this right?"]);
    // The answer is for the lead: the user is not called for it.
    expect(t.sounds).toEqual([]);
  });

  it("uses a session mode when the agent has no mode setting", async () => {
    const t = await setup({ FAKE_ASK_MODE: "modes" });
    expect((await ask(t.url)).error).toBe(false);
    await t.logged("set-mode=read-only");
    await t.logged("asked mode=read-only");
  });

  it("refuses an agent that has no read-only mode, and leaves no chat behind", async () => {
    const t = await setup({ FAKE_ASK_MODE: "" });
    const reply = await ask(t.url);
    expect(reply).toMatchObject({ error: true });
    expect(reply.text).toContain("no read-only mode");
    expect(t.helperChat()).toBeUndefined();
    await t.logged("session-deleted");
  });

  it("does not remember read-only as the user's own choice for that agent", async () => {
    const t = await setup();
    await ask(t.url);
    expect(t.manager.getInit().prefs.defaults).not.toHaveProperty("helper:mode");
  });

  it("carries on the same chat when the conversation is named", async () => {
    const t = await setup();
    await ask(t.url);
    const again = await call(t.url, "ask_agent", { question: "Why?", conversation: "ask-1" });
    expect(again.error).toBe(false);
    const prompts = ofType(t.eventsOf(t.helperChat()!), "user_prompt");
    expect(prompts).toHaveLength(2);
    // The second question goes as it is: the agent already knows who is asking.
    expect(prompts[1]?.text).toBe("Why?");
    expect(again.text.match(/It looks fine/g)).toHaveLength(1);
  });

  it.each([
    [{ agent: "lead" }, '"helper" (Helper)'],
    [{ agent: "nobody" }, '"helper" (Helper)'],
    [{ question: "  " }, "Say what to ask"],
    [{ conversation: "ask-9" }, "no such conversation"],
  ])("refuses %j", async (more, words) => {
    const t = await setup();
    const reply = await ask(t.url, more);
    expect(reply.error).toBe(true);
    expect(reply.text).toContain(words);
  });

  it("is refused when no chat of the asking agent is at work", async () => {
    const t = await setup({}, { busy: false });
    const reply = await ask(t.url);
    expect(reply.error).toBe(true);
    expect(reply.text).toContain("at work");
  });

  it("is refused once the setting is turned off", async () => {
    const t = await setup();
    testSettings.askAgents = false;
    expect((await ask(t.url)).text).toContain("polycarbonchat.askAgents");
  });

  it("does not let an agent that is answering ask in turn", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" });
    const first = ask(t.url);
    await t.logged("asked mode=plan");
    // As the helper would, if it had been handed the lead's kind of address for itself.
    const reply = await call(t.url.replace(/lead$/, "helper"), "ask_agent", {
      agent: "lead",
      question: "And you?",
    });
    expect(reply.text).toContain("at work");
    writeFileSync(release, "");
    await first;
  });

  it("passes on what went wrong in the other agent", async () => {
    const t = await setup({ FAKE_PROMPT: "error" });
    const reply = await ask(t.url);
    expect(reply.error).toBe(true);
    expect(reply.text).toContain("the model fell over");
  });
});

describe("a long answer", () => {
  it("is collected with get_answer, again and again if need be", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" }, { askWaitMs: 50 });
    expect((await ask(t.url)).text).toContain('get_answer with conversation "ask-1"');
    const collect = () => call(t.url, "get_answer", { conversation: "ask-1" });
    expect((await collect()).text).toContain("Still working");
    const busy = await call(t.url, "ask_agent", { question: "Hm?", conversation: "ask-1" });
    expect(busy.text).toContain("has not answered");
    writeFileSync(release, "");
    await vi.waitFor(async () => expect((await collect()).text).toContain("Starting. Done."));
    // Collected once more, it is still there.
    expect((await collect()).text).toContain("Starting. Done.");
  });

  it("limits how many are being answered at once", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" }, { askWaitMs: 10 });
    for (let i = 0; i < 3; i++) expect((await ask(t.url)).error).toBe(false);
    expect((await ask(t.url)).text).toContain("3 questions are still being answered");
  });
});

describe("stopping", () => {
  it("stops the other agent when the user stops the asking chat", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" });
    const reply = ask(t.url);
    await t.logged("asked mode=plan");
    await t.manager.cancel(t.lead);
    const got = await reply;
    expect(got.text).toContain("Starting.");
    expect(got.text).toContain("stopped before finishing");
    await t.turn;
  });

  it("stops the other agent when the asking agent's turn fails", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" });
    const reply = ask(t.url);
    await t.logged("asked mode=plan");
    await t.manager.restart("lead");
    expect((await reply).text).toContain("stopped before finishing");
  });

  it("answers the asking agent when the user closes the other chat", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" });
    const reply = ask(t.url);
    await t.logged("asked mode=plan");
    await t.manager.closeSession(t.helperChat()!);
    expect((await reply).text).toContain("closed that chat");
  });

  it("lets a finished asking turn leave the question running, to be collected", async () => {
    const t = await setup({ FAKE_PROMPT: "slow" }, { askWaitMs: 20 });
    await ask(t.url);
    await t.logged("asked mode=plan");
    writeFileSync(release, "");
    await t.turn;
    await vi.waitFor(() =>
      expect(ofType(t.eventsOf(t.helperChat()!), "turn_end").at(-1)?.stopReason).toBe("end_turn"),
    );
  });
});

describe("changing nothing", () => {
  it("refuses edits and writes without asking the user", async () => {
    const file = join(folder, "file.txt");
    const t = await setup({ FAKE_PROMPT: "write", FAKE_FILE: file });
    expect((await ask(t.url)).text).toContain("Tried.");
    await t.logged('edit-answer={"outcome":"selected","optionId":"no"}');
    await t.logged("write=refused");
    expect(existsSync(file)).toBe(false);
    expect(ofType(t.eventsOf(t.helperChat()!), "permission_request")).toEqual([]);
  });

  it("turns down a question for the user, which would leave the asking agent waiting", async () => {
    const t = await setup({ FAKE_PROMPT: "quiz" });
    const reply = await ask(t.url);
    expect(reply).toMatchObject({ error: false });
    expect(reply.text).toContain("Found a bug.");
    expect(reply.text).not.toContain("stopped before finishing");
    await t.logged('quiz={"action":"decline"}');
    expect(ofType(t.eventsOf(t.helperChat()!), "elicitation_request")).toEqual([]);
    expect(t.sounds).toEqual([]);
  });

  it("goes back to asking the user once the answer is given", async () => {
    const file = join(folder, "file.txt");
    const t = await setup({ FAKE_PROMPT: "write", FAKE_FILE: file });
    await ask(t.url);
    const chat = t.helperChat()!;
    const turn = t.manager.prompt(chat, "mine", "now edit it", []);
    const request = await vi.waitFor(() => {
      const found = ofType(t.eventsOf(chat), "permission_request")[0];
      expect(found).toBeDefined();
      return found!;
    });
    t.manager.respondPermission(chat, request.requestId, "yes");
    await turn;
    await t.logged("write=done");
    expect(existsSync(file)).toBe(true);
  });

  it("refuses to leave plan mode, and keeps the answer the plan held", async () => {
    const t = await setup({ FAKE_PROMPT: "plan" });
    const reply = await ask(t.url);
    expect(reply.error).toBe(false);
    expect(reply.text).toContain("The plan holds the answer.");
    expect(reply.text).not.toContain("stopped before finishing");
    await t.logged('plan-answer={"outcome":"selected","optionId":"no"}');
  });
});
