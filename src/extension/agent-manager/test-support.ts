import type { AgentConfig } from "../../shared/protocol";

/** Tests put the agents they want here before the manager reads its settings. */
export const testAgents: { current: AgentConfig[] } = { current: [] };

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
        get: (key: string) => (key === "agents" ? testAgents.current : undefined),
      }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
    window: { activeTextEditor: undefined },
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
