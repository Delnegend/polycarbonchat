import type { ChildProcess } from "node:child_process";

import type * as acp from "@agentclientprotocol/sdk/unstable";
import { spawn } from "cross-spawn";

import type { TerminalSnapshot } from "../shared/protocol";

const DEFAULT_LIMIT = 1_000_000;

type Exit = { exitCode?: number | null; signal?: string | null };

/** The last `limit` bytes of `text`, never cutting a character in half. */
export function lastBytes(text: string, limit: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= limit) return text;
  let start = bytes.length - limit;
  // Bytes of the form 10xxxxxx continue a character that began before the cut.
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
  return bytes.subarray(start).toString("utf8");
}

class ManagedTerminal {
  /** Everything printed, up to twice the limit: it is cut back to the limit only now and then, not on every chunk. */
  private output = "";
  private bytes = 0;
  /** Printed since the last update sent to the chat. */
  private pending = "";
  private truncated = false;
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
    private readonly onChange: (snapshot: TerminalSnapshot, append: boolean) => void,
    readonly owner?: object,
  ) {
    const env = { ...process.env };
    for (const { name, value } of params.env ?? []) env[name] = value;
    this.proc = spawn(params.command, params.args ?? [], {
      cwd: params.cwd ?? fallbackCwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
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

  /** What the chat is first told: the command, with nothing printed yet. */
  initial(): TerminalSnapshot {
    return {
      terminalId: this.id,
      command: this.command,
      output: "",
      truncated: false,
      exitStatus: this.exit,
    };
  }

  /** What the agent asked for: the output, within the limit it set. */
  read(): { output: string; truncated: boolean; exit: Exit | null } {
    const over = this.bytes > this.limit;
    return {
      output: over ? lastBytes(this.output, this.limit) : this.output,
      truncated: this.truncated || over,
      exit: this.exit,
    };
  }

  private append(text: string): void {
    this.output += text;
    this.pending += text;
    this.bytes += Buffer.byteLength(text);
    if (this.bytes > this.limit * 2) {
      this.output = lastBytes(this.output, this.limit);
      this.bytes = Buffer.byteLength(this.output);
      this.truncated = true;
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
    // Only what is new goes to the chat, which adds it to what it already shows.
    const output = this.pending;
    this.pending = "";
    this.onChange(
      {
        terminalId: this.id,
        command: this.command,
        output,
        truncated: this.truncated,
        exitStatus: this.exit,
      },
      true,
    );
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
    private readonly onChange: (
      sessionId: string,
      snapshot: TerminalSnapshot,
      append: boolean,
    ) => void,
  ) {}

  create(params: acp.CreateTerminalRequest, owner?: object): acp.CreateTerminalResponse {
    const id = `term-${++this.counter}`;
    const display = [params.command, ...(params.args ?? [])].join(" ");
    const terminal = new ManagedTerminal(
      id,
      params.sessionId,
      display,
      params,
      this.fallbackCwd(),
      params.outputByteLimit ?? DEFAULT_LIMIT,
      (snapshot, append) => this.onChange(params.sessionId, snapshot, append),
      owner,
    );
    this.terminals.set(id, terminal);
    this.onChange(params.sessionId, terminal.initial(), false);
    return { terminalId: id };
  }

  private get(id: string): ManagedTerminal {
    const terminal = this.terminals.get(id);
    if (!terminal) throw new Error(`Unknown terminal ${id}`);
    return terminal;
  }

  output(id: string): acp.TerminalOutputResponse {
    const { output, truncated, exit } = this.get(id).read();
    return { output, truncated, exitStatus: exit };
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

  /** Releases the terminals of one agent when it is removed. */
  releaseOwner(owner: object): void {
    for (const [id, terminal] of this.terminals) if (terminal.owner === owner) this.release(id);
  }

  dispose(): void {
    for (const terminal of this.terminals.values()) terminal.kill();
    this.terminals.clear();
  }
}
