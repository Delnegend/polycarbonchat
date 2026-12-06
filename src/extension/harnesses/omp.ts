import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { SessionMeta } from "../../shared/protocol";
import type { AgentIdentity, Harness } from "./types";

/**
 * Oh My Pi (`omp`). Its ACP chat list gives every chat the same plain entry, including the many that were
 * opened and never written in (it saves a chat the moment it is created, and has no way to delete one over ACP).
 * Its chats are plain files, so the history is cleaned up by looking at them.
 */

/** The files of a chat bigger than this are taken to have something in them without being read. */
const READ_LIMIT = 64 * 1024;

/**
 * Whether a chat's file has nothing in it that anyone wrote. It is a list of JSON records, one per line. A chat
 * with something in it has `message` records (`custom_message` for ones an extension added). The rest is setup:
 * the title, the model, thinking and service tier settings, and a `session_activation` note that Oh My Pi adds
 * each time a chat is opened. Anything not recognised counts as content (a chat that made model calls but saved
 * no messages has `model_usage` records, so it stays), so a chat is only ever hidden when it is clearly empty,
 * and a file that cannot be read is never hidden.
 */
export function ompChatIsEmpty(text: string): boolean {
  const lines = text.split("\n").filter((line) => line.trim());
  if (lines.length === 0) return false;
  const setup = new Set([
    "title",
    "title_change",
    "session",
    "model_change",
    "thinking_level_change",
    "service_tier_change",
  ]);
  for (const line of lines) {
    let record: { type?: unknown; customType?: unknown };
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      return false;
    }
    if (typeof record.type !== "string") return false;
    if (setup.has(record.type)) continue;
    if (record.type === "custom" && record.customType === "session_activation") continue;
    return false;
  }
  return true;
}

/**
 * Where Oh My Pi keeps its chats for this agent: the folder given with `--session-dir`, else under
 * `PI_CODING_AGENT_DIR` (from the agent's settings or the environment), else `~/.omp/agent`. Null when a profile
 * is in use, since a profile keeps its chats somewhere this does not know.
 */
export function ompSessionsDir(agent: AgentIdentity, home = homedir()): string | null {
  const args = agent.config.args ?? [];
  const env = agent.config.env ?? {};
  if (args.some((a) => a === "--profile" || a.startsWith("--profile="))) return null;
  if (env.OMP_PROFILE || process.env.OMP_PROFILE) return null;
  const at = args.findIndex((a) => a === "--session-dir" || a.startsWith("--session-dir="));
  if (at >= 0) {
    const arg = args[at]!;
    return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : (args[at + 1] ?? null);
  }
  const root =
    env.PI_CODING_AGENT_DIR || process.env.PI_CODING_AGENT_DIR || join(home, ".omp", "agent");
  return join(root, "sessions");
}

/** The file of each chat, found by its id, which every file name ends with. */
async function findChatFiles(dir: string, ids: Set<string>): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const folder of await readdir(dir)) {
    let names: string[];
    try {
      names = await readdir(join(dir, folder));
    } catch {
      continue; // not a folder
    }
    for (const name of names) {
      if (!name.endsWith(".jsonl")) continue;
      const id = name.slice(name.lastIndexOf("_") + 1, -".jsonl".length);
      if (ids.has(id)) found.set(id, join(dir, folder, name));
    }
    if (found.size === ids.size) break;
  }
  return found;
}

export const omp: Harness = {
  id: "omp",

  matches: ({ config, info }) =>
    info?.name === "omp" || /(^|[\\/])omp(\.exe|\.cmd)?$/i.test(config.command),

  /** Takes the chats with nothing in them out of the history. Nothing is deleted; they are only not listed. */
  async filterHistory(sessions: SessionMeta[], agent: AgentIdentity): Promise<SessionMeta[]> {
    const dir = ompSessionsDir(agent);
    // A chat that is open now is the chat's business, not the history's: it may be written in at any moment.
    const candidates = sessions.filter((s) => !s.live);
    if (!dir || candidates.length === 0) return sessions;
    try {
      const files = await findChatFiles(dir, new Set(candidates.map((s) => s.sessionId)));
      const empty = new Set<string>();
      await Promise.all(
        [...files].map(async ([id, file]) => {
          try {
            if ((await stat(file)).size > READ_LIMIT) return;
            if (ompChatIsEmpty(await readFile(file, "utf8"))) empty.add(id);
          } catch {
            // Unreadable: leave it listed.
          }
        }),
      );
      return sessions.filter((s) => !empty.has(s.sessionId));
    } catch {
      // Oh My Pi's folder is not where it was expected: show everything rather than guess.
      return sessions;
    }
  },
};
