import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { BROWSER_COMMAND, type BrowserCall } from "../../shared/browser";
import { createContext, createLog, testAgents, testCommands, testSettings } from "./test-support";

vi.mock("vscode", async () => (await import("./test-support")).createVscodeMock());

const fixture = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;
const { AgentManager } = await import("./index");

afterEach(() => {
  for (const key of Object.keys(testSettings)) delete testSettings[key];
  testCommands.run = () => {
    throw new Error(`command '${BROWSER_COMMAND}' not found`);
  };
});

/** A chat on a fake agent, and the MCP servers the agent was told about each time it opened one. */
async function chat(env: Record<string, string> = {}) {
  const agent = await startAgent(env);
  const id = await agent.manager.newSession("agent");
  return { ...agent, id };
}

async function startAgent(env: Record<string, string> = {}) {
  testAgents.current = [
    {
      id: "agent",
      name: "Agent",
      command: "bun",
      args: [fixture],
      env: { FAKE_MODE: "ok", ...env },
    },
  ];
  const { log, lines } = createLog();
  const manager = new AgentManager(createContext(), log);
  await manager.start("agent");
  const reported = () =>
    // Several of the agent's lines can arrive in one piece, so every line of every piece is looked at.
    lines
      .flatMap((l) => l.split("\n"))
      .flatMap((l) => {
        const found = /mcp-servers=(.*)$/.exec(l);
        return found ? [JSON.parse(found[1]!) as Array<Record<string, any>>] : [];
      });
  /** What the agent was told, once it has reported at least `count` times (its log arrives a moment after its answer). */
  const told = async (count = 1) => {
    await vi.waitFor(() => expect(reported().length).toBeGreaterThanOrEqual(count), {
      timeout: 4000,
    });
    return reported();
  };
  return { manager, told };
}

/** What an agent does with the address it was given: ask for the tools, then call one. */
async function useTools(url: string, name: string, args: object = {}) {
  const post = async (body: object) => {
    const reply = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await reply.json()) as any;
  };
  await post({
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: { protocolVersion: "2025-06-18" },
  });
  return post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
}

describe("giving an agent the browser tools", () => {
  it("tells no agent about them unless the setting is on", async () => {
    const { manager, told } = await chat();
    try {
      expect(await told()).toEqual([[]]);
    } finally {
      manager.dispose();
    }
  });

  it("tells the agent where they are when the setting is on, with a name it can show", async () => {
    testSettings.browser = true;
    const { manager, told } = await chat();
    try {
      const [first] = await told();
      expect(first).toHaveLength(1);
      expect(first?.[0]).toMatchObject({
        type: "http",
        name: "polycarbonchat-browser",
        headers: [],
      });
      expect(first?.[0]?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/[0-9a-f]+$/);
    } finally {
      manager.dispose();
    }
  });

  it("does not tell an agent that cannot use a web address, which is the only kind offered", async () => {
    testSettings.browser = true;
    const { manager, told } = await chat({ FAKE_MCP: "off" });
    try {
      expect(await told()).toEqual([[]]);
    } finally {
      manager.dispose();
    }
  });

  it("gives the same address to every chat in the window, so one that is still open keeps working", async () => {
    testSettings.browser = true;
    const { manager, id, told } = await chat();
    try {
      await manager.forkSession(id);
      const urls = (await told(2)).map((servers) => servers[0]?.url);
      expect(urls).toHaveLength(2);
      expect(urls[1]).toBe(urls[0]);
    } finally {
      manager.dispose();
    }
  });

  it("applies when the setting is turned on, to the chats opened after", async () => {
    const { manager, id, told } = await chat();
    try {
      testSettings.browser = true;
      await manager.forkSession(id);
      expect((await told(2)).map((servers) => servers.length)).toEqual([0, 1]);
    } finally {
      manager.dispose();
    }
  });

  it.each([true, false])(
    "uses the current browser setting (%s) instead of the sign-in chat's setting",
    async (enabled) => {
      testSettings.browser = !enabled;
      const { manager, told } = await startAgent();
      try {
        expect((await told())[0]).toHaveLength(enabled ? 0 : 1);
        testSettings.browser = enabled;
        await manager.newSession("agent");
        expect((await told(2))[1]).toHaveLength(enabled ? 1 : 0);
      } finally {
        manager.dispose();
      }
    },
  );
});

describe("what happens when the agent calls a tool", () => {
  it("goes through VS Code's command to the companion, and the answer comes back to the agent", async () => {
    testSettings.browser = true;
    const calls: Array<{ command: string; call: BrowserCall }> = [];
    testCommands.run = (command, call) => {
      calls.push({ command, call: call as BrowserCall });
      return { ok: true, data: { url: "http://localhost:3000/", title: "App" } };
    };
    const { manager, told } = await chat();
    try {
      const reply = await useTools((await told())[0]![0]!.url, "browser_navigate", {
        url: "http://localhost:3000/",
      });
      expect(calls).toEqual([
        {
          command: BROWSER_COMMAND,
          call: { tool: "browser_navigate", args: { url: "http://localhost:3000/" } },
        },
      ]);
      expect(JSON.parse(reply.result.content[0].text)).toEqual({
        url: "http://localhost:3000/",
        title: "App",
      });
    } finally {
      manager.dispose();
    }
  });

  it("tells the agent to install the companion when there is none, in words it can pass on", async () => {
    testSettings.browser = true;
    const { manager, told } = await chat();
    try {
      const reply = await useTools((await told())[0]![0]!.url, "browser_url");
      expect(reply.result.isError).toBe(true);
      expect(reply.result.content[0].text).toMatch(
        /PolycarbonChat Companion.*on your own computer/,
      );
    } finally {
      manager.dispose();
    }
  });

  it("passes on what went wrong in the companion", async () => {
    testSettings.browser = true;
    testCommands.run = () => {
      throw new Error("The integrated browser did not start within 15 seconds.");
    };
    const { manager, told } = await chat();
    try {
      const reply = await useTools((await told())[0]![0]!.url, "browser_url");
      expect(reply.result.content[0].text).toBe(
        "The integrated browser did not start within 15 seconds.",
      );
    } finally {
      manager.dispose();
    }
  });

  it("is refused once the setting is turned off, even for a chat that was given the address", async () => {
    testSettings.browser = true;
    let ran = 0;
    testCommands.run = () => {
      ran++;
      return { ok: true, data: null };
    };
    const { manager, told } = await chat();
    try {
      const url = (await told())[0]![0]!.url;
      testSettings.browser = false;
      const reply = await useTools(url, "browser_url");
      expect(reply.result.isError).toBe(true);
      expect(reply.result.content[0].text).toContain("polycarbonchat.browser");
      expect(ran).toBe(0);
    } finally {
      manager.dispose();
    }
  });

  it("stops answering when the window's manager is disposed", async () => {
    testSettings.browser = true;
    const { manager, told } = await chat();
    const url = (await told())[0]![0]!.url;
    manager.dispose();
    await expect(useTools(url, "browser_url")).rejects.toThrow();
  });
});
