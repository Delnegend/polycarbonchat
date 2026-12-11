import type { AgentConfig } from "../../shared/protocol";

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
  class EventEmitter<T> {
    private listeners = new Set<(value: T) => void>();
    event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T) {
      for (const l of this.listeners) l(value);
    }
    dispose() {
      this.listeners.clear();
    }
  }
  return {
    EventEmitter,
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
