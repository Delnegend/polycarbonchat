import { spawn, type ChildProcess } from "node:child_process";

import type * as acp from "@agentclientprotocol/sdk";

import type { TerminalSnapshot } from "../shared/protocol";

const DEFAULT_LIMIT = 1_000_000;

type Exit = { exitCode?: number | null; signal?: string | null };

class ManagedTerminal {
  output = "";
  truncated = false;
  exit: Exit | null = null;
  private readonly proc: ChildProcess;
  private readonly waiters: ((exit: Exit) => void)[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    readonly id: string,
    readonly sessionId: string,
    readonly command: string,
    params: acp.CreateTerminalRequest,
    fallbackCwd: string,
    private readonly limit: number,
    private readonly onChange: (snapshot: TerminalSnapshot) => void,
  ) {
    const env = { ...process.env };
    for (const { name, value } of params.env ?? []) env[name] = value;
    this.proc = spawn(params.command, params.args ?? [], {
      cwd: params.cwd ?? fallbackCwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32",
      windowsHide: true,
    });
    this.proc.stdout?.on("data", (chunk: Buffer) => this.append(chunk.toString("utf8")));
    this.proc.stderr?.on("data", (chunk: Buffer) => this.append(chunk.toString("utf8")));
    this.proc.once("error", (error: NodeJS.ErrnoException) => {
      this.append(
        error.code === "ENOENT" ? `command not found: ${params.command}\n` : `${error.message}\n`,
      );
      this.finish({ exitCode: 127, signal: null });
    });
    this.proc.once("close", (code, signal) => this.finish({ exitCode: code, signal }));
  }

  snapshot(): TerminalSnapshot {
    return {
      terminalId: this.id,
      command: this.command,
      output: this.output,
      truncated: this.truncated,
      exitStatus: this.exit,
    };
  }

  private append(text: string): void {
    this.output += text;
    if (Buffer.byteLength(this.output) > this.limit) {
      this.truncated = true;
      this.output = this.output.slice(-this.limit);
      while (Buffer.byteLength(this.output) > this.limit) this.output = this.output.slice(1);
    }
    this.schedule();
  }

  private finish(exit: Exit): void {
    if (this.exit) return;
    this.exit = exit;
    for (const waiter of this.waiters.splice(0)) waiter(exit);
    this.flush();
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => this.flush(), 100);
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.onChange(this.snapshot());
  }

  waitForExit(): Promise<Exit> {
    return this.exit
      ? Promise.resolve(this.exit)
      : new Promise((resolve) => this.waiters.push(resolve));
  }

  kill(): void {
    if (!this.exit) this.proc.kill();
  }
}

/** Runs the commands an agent asks for and keeps their output for the chat to show. */
export class TerminalManager {
  private readonly terminals = new Map<string, ManagedTerminal>();
  private counter = 0;

  constructor(
    private readonly fallbackCwd: () => string,
    private readonly onChange: (sessionId: string, snapshot: TerminalSnapshot) => void,
  ) {}

  create(params: acp.CreateTerminalRequest): acp.CreateTerminalResponse {
    const id = `term-${++this.counter}`;
    const display = [params.command, ...(params.args ?? [])].join(" ");
    const terminal = new ManagedTerminal(
      id,
      params.sessionId,
      display,
      params,
      this.fallbackCwd(),
      params.outputByteLimit ?? DEFAULT_LIMIT,
      (snapshot) => this.onChange(params.sessionId, snapshot),
    );
    this.terminals.set(id, terminal);
    this.onChange(params.sessionId, terminal.snapshot());
    return { terminalId: id };
  }

  private get(id: string): ManagedTerminal {
    const terminal = this.terminals.get(id);
    if (!terminal) throw new Error(`Unknown terminal ${id}`);
    return terminal;
  }

  output(id: string): acp.TerminalOutputResponse {
    const t = this.get(id);
    return { output: t.output, truncated: t.truncated, exitStatus: t.exit };
  }

  waitForExit(id: string): Promise<Exit> {
    return this.get(id).waitForExit();
  }

  kill(id: string): void {
    this.get(id).kill();
  }

  /** Stops the process and forgets it. The chat keeps the last output it was sent. */
  release(id: string): void {
    this.terminals.get(id)?.kill();
    this.terminals.delete(id);
  }

  dispose(): void {
    for (const terminal of this.terminals.values()) terminal.kill();
    this.terminals.clear();
  }
}
