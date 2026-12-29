import { describe, expect, it } from "vite-plus/test";

import { harnessFor } from "./index";
import { background, forkBefore, opencode, type Exec } from "./opencode";

const agent = { config: { id: "opencode", command: "opencode" } };

describe("opencode.matches", () => {
  it("knows it by how it is launched, or by what it calls itself", () => {
    expect(harnessFor({ config: { id: "x", command: "opencode", args: ["acp"] } })?.id).toBe(
      "opencode",
    );
    expect(
      harnessFor({ config: { id: "x", command: "/home/me/.opencode/bin/opencode" } })?.id,
    ).toBe("opencode");
    expect(harnessFor({ config: { id: "x", command: "C:\\bin\\opencode.exe" } })?.id).toBe(
      "opencode",
    );
    expect(
      harnessFor({ config: { id: "x", command: "wrapper" }, info: { name: "OpenCode" } })?.id,
    ).toBe("opencode");
  });

  it("does not take other agents for it", () => {
    expect(opencode.matches({ config: { id: "x", command: "opencode-other" } })).toBe(false);
    expect(opencode.matches({ config: { id: "x", command: "omp" } })).toBe(false);
  });

  it("makes a new chat rather than changing this one", () => {
    expect(opencode.editing).toBe("fork");
  });
});

/** A message as OpenCode lists them: newest first, in pages. */
type Msg = { id: string; type: "user" | "assistant" | "idle"; text?: string };
const user = (n: number, text = `question ${n}`): Msg => ({ id: `msg_u${n}`, type: "user", text });
const reply = (n: number): Msg => ({ id: `msg_a${n}`, type: "assistant" });

/** A pretend `opencode api` over a chat whose messages are given oldest first. Records what it was asked. */
function server(
  oldestFirst: Msg[],
  pageSize = 100,
  forkAnswer: unknown = { data: { id: "ses_new" } },
) {
  const newest = [...oldestFirst].reverse();
  const calls: string[][] = [];
  const exec: Exec = async (_agent, args) => {
    calls.push(args);
    const [method, path] = args;
    if (method === "GET") {
      const url = new URL(`http://x${path}`);
      const start = Number(url.searchParams.get("cursor") ?? 0);
      const limit = Math.min(Number(url.searchParams.get("limit") ?? 50), pageSize);
      const data = newest.slice(start, start + limit);
      const next = start + limit < newest.length ? String(start + limit) : null;
      return JSON.stringify({ data, cursor: { next } });
    }
    return JSON.stringify(forkAnswer);
  };
  return { exec, calls };
}

describe("forkBefore", () => {
  const chat = [user(1), reply(1), reply(1), user(2), reply(2), user(3), reply(3)];

  it("forks before the message with that many of the user's messages after it, and gives the new chat's id", async () => {
    const { exec, calls } = server(chat);
    const id = await forkBefore(exec, agent, {
      sessionId: "ses_a",
      fromEnd: 1,
      text: "question 2",
    });
    expect(id).toBe("ses_new");
    const fork = calls.at(-1)!;
    expect(fork.slice(0, 2)).toEqual(["POST", "/api/session/ses_a/fork"]);
    expect(JSON.parse(fork[3]!)).toEqual({ before: "msg_u2" });
  });

  it("goes to the last message with none after it", async () => {
    const { exec, calls } = server(chat);
    await forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "question 3" });
    expect(JSON.parse(calls.at(-1)![3]!)).toEqual({ before: "msg_u3" });
  });

  it("goes to the first message of the chat", async () => {
    const { exec, calls } = server(chat);
    await forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 2, text: "question 1" });
    expect(JSON.parse(calls.at(-1)![3]!)).toEqual({ before: "msg_u1" });
  });

  it("reads on to the next page when the message is further back", async () => {
    const long = [user(1), ...Array.from({ length: 250 }, () => reply(1)), user(2)];
    const { exec, calls } = server(long, 100);
    await forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 1, text: "question 1" });
    const reads = calls.filter((c) => c[0] === "GET");
    expect(reads.length).toBeGreaterThan(1);
    expect(reads[1]![1]).toContain("cursor=");
  });

  it("stops reading once it has found the message", async () => {
    const long = [...Array.from({ length: 300 }, () => reply(1)), user(1)];
    const { exec, calls } = server(long, 100);
    await forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "question 1" });
    expect(calls.filter((c) => c[0] === "GET")).toHaveLength(1);
  });

  it("refuses when the message is not the one shown here, and makes nothing", async () => {
    const { exec, calls } = server(chat);
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 1, text: "something else" }),
    ).rejects.toThrow("not the one shown here");
    expect(calls.some((c) => c[0] === "POST")).toBe(false);
  });

  it("does not mind spaces around the text", async () => {
    const { exec } = server(chat);
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 1, text: "  question 2\n" }),
    ).resolves.toBe("ses_new");
  });

  it("refuses when there are not that many messages", async () => {
    const { exec, calls } = server(chat);
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 7, text: "question 1" }),
    ).rejects.toThrow("Could not find that message");
    expect(calls.some((c) => c[0] === "POST")).toBe(false);
  });

  it("says what OpenCode refused with", async () => {
    const exec: Exec = async () =>
      JSON.stringify({ _tag: "SessionNotFoundError", message: "Session not found: ses_a" });
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "x" }),
    ).rejects.toThrow("Session not found: ses_a");
  });

  it("copes with an answer that is not JSON", async () => {
    const exec: Exec = async () => "HTTP 404 Not Found";
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "x" }),
    ).rejects.toThrow("something unexpected");
  });

  it("refuses an answer that names no new chat", async () => {
    const { exec } = server(chat, 100, { data: {} });
    await expect(
      forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "question 3" }),
    ).rejects.toThrow("did not say which chat");
  });

  it("puts a chat id with odd characters safely in the address", async () => {
    const { exec, calls } = server(chat);
    await forkBefore(exec, agent, { sessionId: "a/b c?d", fromEnd: 0, text: "question 3" });
    expect(calls[0]![1]).toBe("/api/session/a%2Fb%20c%3Fd/message?limit=100");
    expect(calls.at(-1)![1]).toBe("/api/session/a%2Fb%20c%3Fd/fork");
  });

  it("ignores messages that are not the user's, such as the agent's and the idle marker", async () => {
    const withIdle: Msg[] = [user(1), reply(1), { id: "msg_idle", type: "idle" }];
    const { exec, calls } = server(withIdle);
    await forkBefore(exec, agent, { sessionId: "ses_a", fromEnd: 0, text: "question 1" });
    expect(JSON.parse(calls.at(-1)![3]!)).toEqual({ before: "msg_u1" });
  });
});

describe("opencode's background work", () => {
  it("reads the running commands and the latest messages", async () => {
    const exec = async (_: unknown, args: string[]) =>
      JSON.stringify({
        data: args[1]!.startsWith("/api/experimental/job")
          ? [
              { id: "a", status: "running", title: "sleep 25" },
              { id: "b", status: "completed", title: "ls" },
            ]
          : [{ id: "m", type: "idle", text: "" }],
      });
    expect(await background(exec, { config: { id: "opencode" } }, "ses")).toEqual({
      jobs: [{ id: "a", name: "sleep 25" }],
      messages: [{ id: "m", type: "idle" }],
    });
  });
});
