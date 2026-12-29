import { execFile } from "node:child_process";

import type { AgentIdentity, BackgroundSnapshot, Harness } from "./types";

/**
 * OpenCode. The protocol has no way to go back to an earlier message, but OpenCode's own server can copy a chat as it
 * was before a message, and the `opencode api` command talks to that server. The copy is a new chat, so the chat that
 * was edited stays as it was.
 */

/** Runs `opencode api` with these arguments and gives what it printed. */
export type Exec = (agent: AgentIdentity, args: string[]) => Promise<string>;

const API_TIMEOUT_MS = 30_000;
/** How many pages of messages are read at most, 100 messages each, looking for the one to go back to. */
const MAX_PAGES = 40;

const execApi: Exec = (agent, args) =>
  new Promise((resolve, reject) => {
    execFile(
      agent.config.command ?? "opencode",
      ["api", ...args],
      {
        env: { ...process.env, ...agent.config.env },
        timeout: API_TIMEOUT_MS,
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error && !stdout.trim()) reject(new Error(stderr.trim() || error.message));
        else resolve(stdout);
      },
    );
  });

/** What an answer of the API holds, or an error saying what went wrong when it is not an answer. */
function parse(output: string): { data?: unknown; cursor?: { next?: string | null } } {
  let json: unknown;
  try {
    json = JSON.parse(output);
  } catch {
    throw new Error(`OpenCode answered with something unexpected: ${output.trim().slice(0, 120)}`);
  }
  const record = json as { _tag?: unknown; message?: unknown } | null;
  if (record && typeof record === "object" && typeof record._tag === "string") {
    throw new Error(
      `OpenCode refused: ${typeof record.message === "string" ? record.message : record._tag}`,
    );
  }
  return json as { data?: unknown; cursor?: { next?: string | null } };
}

type UserMessage = { id: string; text: string };

/** Finds the user's message that has `fromEnd` of the user's messages after it, reading the newest first, page by page. */
async function findUserMessage(
  exec: Exec,
  agent: AgentIdentity,
  sessionId: string,
  fromEnd: number,
): Promise<UserMessage | undefined> {
  let skipped = 0;
  let cursor: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = `limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const answer = parse(
      await exec(agent, ["GET", `/api/session/${encodeURIComponent(sessionId)}/message?${query}`]),
    );
    const messages = Array.isArray(answer.data) ? (answer.data as unknown[]) : [];
    for (const message of messages) {
      const m = message as { id?: unknown; type?: unknown; text?: unknown };
      if (m.type !== "user" || typeof m.id !== "string") continue;
      if (skipped === fromEnd) return { id: m.id, text: typeof m.text === "string" ? m.text : "" };
      skipped++;
    }
    cursor = answer.cursor?.next;
    if (!cursor || messages.length === 0) return undefined;
  }
  return undefined;
}

const same = (a: string, b: string) => a.trim() === b.trim();

/** The work of `opencode.forkBefore`, with the way of running the command given, so it can be tried without OpenCode. */
export async function forkBefore(
  exec: Exec,
  agent: AgentIdentity,
  request: { sessionId: string; fromEnd: number; text: string },
): Promise<string> {
  const found = await findUserMessage(exec, agent, request.sessionId, request.fromEnd);
  if (!found) throw new Error("Could not find that message in OpenCode's copy of the chat.");
  if (!same(found.text, request.text)) {
    throw new Error(
      "OpenCode's copy of that message is not the one shown here, so no new chat was made. Open the chat again from the history and retry.",
    );
  }
  const answer = parse(
    await exec(agent, [
      "POST",
      `/api/session/${encodeURIComponent(request.sessionId)}/fork`,
      "-d",
      JSON.stringify({ before: found.id }),
    ]),
  );
  const id = (answer.data as { id?: unknown } | undefined)?.id;
  if (typeof id !== "string" || !id) throw new Error("OpenCode did not say which chat it made.");
  return id;
}

/**
 * OpenCode's commands running in the background, and the latest messages of a chat. Over the protocol it reports
 * neither, nor the turn it starts when such a command ends. Its server can be asked, but only for what it has saved:
 * the work itself runs in the private process of the chat, so nothing can be stopped from here.
 */
export async function background(
  exec: Exec,
  agent: AgentIdentity,
  sessionId: string,
): Promise<BackgroundSnapshot> {
  const list = async (path: string) => {
    const { data } = parse(await exec(agent, ["GET", path]));
    if (!Array.isArray(data)) throw new Error("OpenCode did not answer with a list.");
    return data as Record<string, unknown>[];
  };
  const id = encodeURIComponent(sessionId);
  // The messages second: a turn that starts in between is then not missed once its command is no longer listed.
  const jobs = await list(`/api/experimental/job?sessionID=${id}`);
  const messages = await list(`/api/session/${id}/message?limit=50`);
  return {
    jobs: jobs
      .filter((job) => job.status === "running")
      .map((job) => ({
        id: String(job.id),
        name: typeof job.title === "string" ? job.title : "Background task",
      })),
    messages: messages.map((m) => ({ id: String(m.id), type: String(m.type) })),
  };
}

export const opencode: Harness = {
  id: "opencode",

  matches: ({ config, info }) =>
    info?.name === "OpenCode" || /(^|[\\/])opencode(\.exe|\.cmd)?$/i.test(config.command ?? ""),

  editing: "fork",

  background: (agent, sessionId) => background(execApi, agent, sessionId),

  forkBefore: (agent, request) => forkBefore(execApi, agent, request),
};
