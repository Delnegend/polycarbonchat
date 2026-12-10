import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { SessionMeta } from "../../shared/protocol";
import { namedSessionTitle, titleFromPrompt } from "../../shared/session-title";
import type { AgentIdentity, Harness } from "./types";

/**
 * Oh My Pi (`omp`) does not send a first-prompt title over ACP and older versions list unopened blanks.
 * Fill in missing display labels and hide provably blank chats using its local transcripts.
 */

/** Limit how much of each transcript listing can read. */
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
    let record: { type?: unknown; customType?: unknown } | null;
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      return false;
    }
    if (typeof record?.type !== "string") return false;
    if (setup.has(record.type)) continue;
    if (record.type === "custom" && record.customType === "session_activation") continue;
    return false;
  }
  return true;
}

/** OMP saves user prompts as strings or arrays of text and attachment blocks. */
function firstPromptTitle(text: string): string | undefined {
  for (const line of text.split("\n")) {
    if (!line.includes('"user"')) continue;
    let record: { type?: string; message?: { role?: string; content?: unknown } } | null;
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      continue;
    }
    if (record?.type !== "message" || record.message?.role !== "user") continue;
    const { content } = record.message;
    const prompt =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content
              .flatMap((block) =>
                block?.type === "text" && typeof block.text === "string" ? [block.text] : [],
              )
              .join("")
          : "";
    const title = titleFromPrompt(prompt);
    if (title) return title;
  }
}

async function inspectChat(file: string, session: SessionMeta): Promise<SessionMeta | null> {
  try {
    const info = await stat(file);
    const needsTitle = !namedSessionTitle(session.title);
    if (!info.isFile() || (info.size > READ_LIMIT && !needsTitle)) return session;
    const handle = await open(file, "r");
    try {
      // One extra byte tells us whether a line might extend past the read limit.
      const buffer = Buffer.alloc(Math.min(info.size + 1, READ_LIMIT + 1));
      let read = 0;
      while (read < buffer.length) {
        const { bytesRead } = await handle.read(buffer, read, buffer.length - read, read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      const complete = read < buffer.length;
      const end = complete
        ? read
        : buffer.subarray(0, Math.min(read, READ_LIMIT)).lastIndexOf(0x0a) + 1;
      const text = buffer.toString("utf8", 0, end);
      if (complete && ompChatIsEmpty(text)) return null;
      const promptTitle = needsTitle ? firstPromptTitle(text) : undefined;
      if (promptTitle) return { ...session, promptTitle };
    } finally {
      await handle.close();
    }
  } catch {
    // Unreadable: leave it listed as the agent reported it.
  }
  return session;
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
  const collect = (folder: string, name: string) => {
    if (!name.endsWith(".jsonl")) return;
    const id = name.slice(name.lastIndexOf("_") + 1, -".jsonl".length);
    if (ids.has(id) && !found.has(id)) found.set(id, join(folder, name));
  };
  const entries = await readdir(dir, { withFileTypes: true });
  // A custom --session-dir can hold transcripts directly, without project folders.
  for (const entry of entries) {
    if (!entry.isDirectory()) collect(dir, entry.name);
  }
  for (const entry of entries) {
    if (found.size === ids.size) break;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const folder = join(dir, entry.name);
    const names = await readdir(folder).catch(() => []);
    for (const name of names) collect(folder, name);
  }
  return found;
}

export const omp: Harness = {
  id: "omp",

  matches: ({ config, info }) =>
    info?.name === "omp" || /(^|[\\/])omp(\.exe|\.cmd)?$/i.test(config.command ?? ""),

  /** Hide unused chats and fill missing display labels. Never write to the transcripts. */
  async filterHistory(sessions: SessionMeta[], agent: AgentIdentity): Promise<SessionMeta[]> {
    const dir = ompSessionsDir(agent);
    // A chat that is open now is the chat's business, not the history's: it may be written in at any moment.
    const candidates = sessions.filter((s) => !s.live);
    if (!dir || candidates.length === 0) return sessions;
    try {
      const files = await findChatFiles(dir, new Set(candidates.map((s) => s.sessionId)));
      const inspected = await Promise.all(
        sessions.map((session) => {
          const file = !session.live && files.get(session.sessionId);
          return file ? inspectChat(file, session) : Promise.resolve(session);
        }),
      );
      return inspected.filter((session) => session !== null);
    } catch {
      // Oh My Pi's folder is not where it was expected: show everything rather than guess.
      return sessions;
    }
  },
};
