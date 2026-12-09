import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { AgentConfig } from "../../shared/protocol";
import { latestRecap, recapFormatChanged, type Recap } from "../../shared/recap";

/**
 * Reading the recap of a Claude Code chat from the chat's own file (see `shared/recap.ts`). Claude keeps a chat in
 * `<config>/projects/<folder>/<chat id>.jsonl`, where the folder is the working folder written in a way not worth
 * depending on, so the chat is found by its id in each folder instead.
 */

/** How much of the end of a file is looked at. A recap is written when the user comes back, so the last one is near the end. */
export const TAIL_BYTES = 16 * 1024 * 1024;

/** What an id of a Claude Code chat looks like. Anything else is never turned into a path. */
export const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where Claude Code keeps its files: the folder it is told to use (in the agent's settings or the environment), else `~/.claude`. */
export function claudeDir(config: Pick<AgentConfig, "env">, home = homedir()): string {
  return config.env?.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || join(home, ".claude");
}

/** The file of a chat, or null when there is none. */
export async function findTranscript(dir: string, chatId: string): Promise<string | null> {
  if (!CHAT_ID.test(chatId)) return null;
  const projects = join(dir, "projects");
  let folders: string[];
  try {
    folders = await readdir(projects);
  } catch {
    return null;
  }
  for (const folder of folders) {
    const file = join(projects, folder, `${chatId}.jsonl`);
    try {
      if ((await stat(file)).isFile()) return file;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

/** The end of a file, as text that starts at the beginning of a line (a line cut in two by the limit is left out). */
export async function readTail(file: string, bytes = TAIL_BYTES): Promise<string> {
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - bytes);
    // One byte more than asked for, when there is one: if it is a line break, the first line is whole.
    const from = Math.max(0, start - 1);
    const buffer = Buffer.alloc(size - from);
    let read = 0;
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, from + read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    const data = buffer.subarray(0, read);
    if (start === 0) return data.toString("utf8");
    if (data[0] === 0x0a) return data.subarray(1).toString("utf8");
    const text = data.toString("utf8");
    const firstBreak = text.indexOf("\n");
    return firstBreak < 0 ? "" : text.slice(firstBreak + 1);
  } finally {
    await handle.close();
  }
}

export type RecapRead = {
  recap: Recap | null;
  /** The file has recaps in a shape this does not know: Claude changed it, and recaps will not show until this is fixed. */
  formatChanged: boolean;
};

/** The latest recap of a chat, or none. A chat with no file, or one that cannot be read, has none: this never fails. */
export async function readRecap(
  config: Pick<AgentConfig, "env">,
  chatId: string,
  home?: string,
): Promise<RecapRead> {
  const none: RecapRead = { recap: null, formatChanged: false };
  try {
    const file = await findTranscript(claudeDir(config, home), chatId);
    if (!file) return none;
    const text = await readTail(file);
    const recap = latestRecap(text);
    return { recap, formatChanged: recap === null && recapFormatChanged(text) };
  } catch {
    return none;
  }
}
