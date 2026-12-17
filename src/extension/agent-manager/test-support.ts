import type { AgentConfig, HostToWebview } from "../../shared/protocol";
import { TestEventEmitter } from "../test-event-emitter";
import type { AgentManager } from "./index";

/** Tests put the agents they want here before the manager reads its settings. */
export const testAgents: { current: AgentConfig[] } = { current: [] };

/** Settings a test wants, besides the agents. */
export const testSettings: Record<string, unknown> = {};

type ConfigChange = { affectsConfiguration: (key: string) => boolean };
const settingsListeners = new Set<(event: ConfigChange) => void>();

export function changeSettings(...keys: string[]): void {
  for (const listener of settingsListeners) {
    listener({ affectsConfiguration: (key) => keys.includes(key) });
  }
}

/** The addresses the extension opened in the user's browser, for a test to look at. */
export const testOpened: string[] = [];

/** What running a command does in a test: by default it is a command nobody has, as VS Code says. */
export const testCommands: { run: (command: string, ...args: unknown[]) => unknown } = {
  run: (command) => {
    throw new Error(`command '${command}' not found`);
  },
};

/** Just enough of the `vscode` API for the session manager to run outside VS Code. */
export function createVscodeMock() {
  return {
    EventEmitter: TestEventEmitter,
    workspace: {
      name: "test",
      workspaceFolders: [{ uri: { fsPath: process.cwd() } }],
      getWorkspaceFolder: () => undefined,
      getConfiguration: () => ({
        get: (key: string) => (key === "agents" ? testAgents.current : testSettings[key]),
      }),
      onDidChangeConfiguration: (listener: (event: ConfigChange) => void) => {
        settingsListeners.add(listener);
        return { dispose: () => settingsListeners.delete(listener) };
      },
    },
    window: { activeTextEditor: undefined },
    Uri: { parse: (value: string) => ({ toString: () => value }) },
    env: {
      openExternal: async (uri: { toString(): string }) => {
        testOpened.push(uri.toString());
        return true;
      },
    },
    commands: {
      executeCommand: async (command: string, ...args: unknown[]) =>
        testCommands.run(command, ...args),
    },
  };
}

export function createContext() {
  const memento = new Map<string, unknown>();
  return {
    globalState: {
      get: (key: string) => memento.get(key),
      update: async (key: string, value: unknown) => void memento.set(key, value),
    },
    extension: { packageJSON: { version: "0.0.0" } },
  } as never;
}

export function createLog() {
  const lines: string[] = [];
  const log = {
    info: (line: string) => lines.push(line),
    warn: (line: string) => lines.push(line),
    error: (line: string) => lines.push(line),
  } as never;
  return { log, lines };
}

export const fakeAgentPath = new URL("../fixtures/fake-agent.ts", import.meta.url).pathname;

export function fakeAgent(env: Record<string, string> = {}, args = [fakeAgentPath]): AgentConfig {
  return { id: "agent", name: "Agent", command: "bun", args, env: { FAKE_MODE: "ok", ...env } };
}

/** Take the constructor from the test so the hoisted VS Code mock can load this module independently. */
export function createTestManager(Manager: typeof AgentManager, agents: AgentConfig[]) {
  testAgents.current = agents;
  const { log, lines } = createLog();
  const manager = new Manager(createContext(), log);
  return { manager, lines };
}

export function captureMessages(manager: AgentManager): HostToWebview[] {
  const messages: HostToWebview[] = [];
  manager.onMessage((message) => messages.push(message));
  return messages;
}

/**
 * The MCP servers the fake agent said it was given, one list for each time it opened, loaded, resumed or forked a
 * chat. Several of its lines can arrive in one piece, so every line of every piece is looked at.
 */
export function reportedMcpServers(lines: readonly string[]): Array<Array<Record<string, any>>> {
  return lines
    .flatMap((l) => l.split("\n"))
    .flatMap((l) => {
      const found = /mcp-servers=(.*)$/.exec(l);
      return found ? [JSON.parse(found[1]!) as Array<Record<string, any>>] : [];
    });
}
