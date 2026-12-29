import { pathToFileURL } from "node:url";

import * as acp from "@agentclientprotocol/sdk/unstable";

import type { ResolvedAgent } from "../../shared/agents";
import type { Attachment } from "../../shared/protocol";
import { STOP_TASK_METHOD } from "../../shared/tasks";
import { harnessFor } from "../harnesses";
import { BackgroundWatch } from "./background-watch";
import type { BlankChats } from "./blank-chats";
import type { Connections } from "./connections";
import { errorMessage } from "./errors";
import type { Hub } from "./hub";
import type { Questions } from "./questions";
import type { Recaps } from "./recaps";

/**
 * What to send the agent for a message: the text, and each attachment in the form the agent accepts (a link to a
 * file, the selected text itself, or an image). What it cannot take is left out, or folded into the text.
 */
function buildPrompt(
  caps: acp.PromptCapabilities | undefined,
  text: string,
  attachments: Attachment[],
): acp.ContentBlock[] {
  let body = text;
  const extra: acp.ContentBlock[] = [];
  for (const attachment of attachments) {
    const uri = (path: string) => pathToFileURL(path).href;
    if (attachment.type === "file") {
      extra.push({ type: "resource_link", uri: uri(attachment.path), name: attachment.name });
    } else if (attachment.type === "selection") {
      if (caps?.embeddedContext) {
        extra.push({
          type: "resource",
          resource: {
            uri: `${uri(attachment.path)}#L${attachment.startLine}-${attachment.endLine}`,
            mimeType: "text/plain",
            text: attachment.text,
          },
        });
      } else {
        body += `\n\n\`${attachment.path}:${attachment.startLine}-${attachment.endLine}\`\n\`\`\`\n${attachment.text}\n\`\`\``;
      }
    } else if (caps?.image) {
      extra.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType });
    }
  }
  return [{ type: "text", text: body }, ...extra];
}

/** The `_meta` to send with a message to this agent, if it has any: `{ _meta }` to spread into the request, else nothing. */
function promptMeta(config: ResolvedAgent): { _meta?: Record<string, unknown> } {
  const meta = harnessFor({ config })?.promptMeta?.();
  return meta ? { _meta: meta } : {};
}

/** Sending a message to the agent, and stopping what it is doing. */
export class Prompting {
  private readonly background: BackgroundWatch;

  constructor(
    private readonly hub: Hub,
    private readonly connections: Connections,
    private readonly blanks: BlankChats,
    private readonly questions: Questions,
    private readonly recaps: Recaps,
  ) {
    this.background = new BackgroundWatch(hub);
  }

  async prompt(
    sessionId: string,
    messageId: string,
    text: string,
    attachments: Attachment[],
  ): Promise<void> {
    const { hub } = this;
    const record = hub.requireSession(sessionId);
    const runtime = hub.runtimes.get(record.meta.agentId);
    const conn = runtime?.conn;
    if (!conn || !runtime) {
      hub.push(sessionId, {
        type: "error",
        message: "The agent is not running. Restart it and try again.",
      });
      return;
    }
    record.fresh = false;
    // It is a real chat now, and stays in the history for good.
    this.blanks.forget(sessionId);
    hub.push(sessionId, { type: "user_prompt", messageId, text, attachments });
    hub.ownTurns.delete(sessionId);
    hub.prompting.add(sessionId);
    try {
      const response = await conn.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt: buildPrompt(conn.capabilities.promptCapabilities, text, attachments),
        // Extras some agents offer to a client that asks (see `Harness.promptMeta`).
        ...promptMeta(runtime.config),
      });
      if (runtime.removed.signal.aborted) return;
      hub.push(sessionId, { type: "turn_end", stopReason: response.stopReason });
      void this.recaps.check(sessionId);
      const identity = { config: runtime.config, info: runtime.state.info };
      const harness = harnessFor(identity);
      if (harness?.background) {
        void this.background.watch(
          sessionId,
          () => harness.background!(identity, sessionId),
          () => runtime.conn === conn && !runtime.removed.signal.aborted,
        );
      }
    } catch (error) {
      if (runtime.removed.signal.aborted) return;
      this.connections.noteAuth(runtime, error);
      hub.push(sessionId, { type: "error", message: errorMessage(error) });
    } finally {
      hub.prompting.delete(sessionId);
    }
  }

  /** Stops the chat's current turn, or with a subagent id, only that subagent's work. */
  async cancel(sessionId: string, subagentId?: string): Promise<void> {
    const { hub } = this;
    const record = hub.sessions.get(sessionId);
    if (!record) return;
    if (!subagentId) this.questions.resolveAll(sessionId);
    else if (hub.children.get(subagentId) !== sessionId) return;
    // A turn of the agent's own is stopped as the task it is, so it is reported as stopped and not as failed.
    const ownTurn = subagentId ? undefined : hub.ownTurns.get(sessionId);
    if (ownTurn && (await this.requestStop(sessionId, ownTurn))) return;
    const conn = hub.runtimes.get(record.meta.agentId)?.conn;
    await conn?.agent.notify(acp.methods.agent.session.cancel, {
      sessionId: subagentId ?? sessionId,
    });
  }

  /** Stops one thing the agent has running in the background. */
  async stopTask(sessionId: string, taskId: string): Promise<void> {
    if (!(await this.requestStop(sessionId, taskId)))
      throw new Error("That background task could not be stopped. It may have just finished.");
  }

  private async requestStop(sessionId: string, asyncTaskId: string): Promise<boolean> {
    const { stopped } = await this.hub
      .connFor(sessionId)
      .agent.request<{ stopped: boolean }, { sessionId: string; asyncTaskId: string }>(
        STOP_TASK_METHOD,
        { sessionId, asyncTaskId },
      );
    return stopped;
  }
}
