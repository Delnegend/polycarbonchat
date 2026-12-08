import { THINKING_MODELS, oldChats } from "./fixtures";
import type { Chats } from "./chats";
import type { Emit, Handler } from "./handler";
import type { createLiveRuns } from "./live-run";
import type { Questions } from "./questions";
import { earlierChatScript, blankScript } from "./scripts";
import { currentOption, optionsFor } from "./session-config";

/** The messages about one chat: opening, prompting, stopping, answering a question, changing its options. */
export function createSessionMessages(deps: {
  emit: Emit;
  chats: Chats;
  runs: ReturnType<typeof createLiveRuns>;
  questions: Questions;
}): Handler {
  const { emit, chats, runs, questions } = deps;
  const { push } = chats;

  return (message) => {
    switch (message.type) {
      case "sessions/list":
        emit({ type: "sessions", agentId: message.agentId, sessions: oldChats(message.agentId) });
        return true;
      case "session/new": {
        const sessionId = chats.create(message.agentId, blankScript());
        emit({ type: "session/focus", sessionId });
        return true;
      }
      case "session/fork":
        chats.fork(message.sessionId);
        return true;
      case "session/open": {
        const existing = chats.get(message.sessionId);
        if (existing) {
          emit({ type: "session/snapshot", meta: existing.meta, events: existing.events });
        } else {
          const id = chats.create(message.agentId, earlierChatScript());
          emit({ type: "session/focus", sessionId: id });
          return true;
        }
        emit({ type: "session/focus", sessionId: message.sessionId });
        return true;
      }
      case "session/prompt":
        push(message.sessionId, {
          type: "user_prompt",
          messageId: message.messageId,
          text: message.text,
          attachments: message.attachments,
        });
        runs.reply(message.sessionId, message.text);
        return true;
      case "elicitation/respond":
        questions.respond(message.sessionId, message.requestId, message.answer);
        return true;
      case "elicitation/open":
        questions.open(message.sessionId, message.requestId);
        return true;
      case "session/cancel":
        // Stopping one subagent leaves the rest of the turn running.
        if (runs.stop(message.sessionId, message.subagentId) && message.subagentId) return true;
        push(message.sessionId, { type: "turn_end", stopReason: "cancelled" });
        return true;
      case "permission/respond":
        if (runs.answer(message.sessionId, message.requestId, message.optionId)) return true;
        push(message.sessionId, { type: "permission_resolved", requestId: message.requestId });
        if (message.optionId && message.optionId !== "reject") {
          push(message.sessionId, {
            type: "update",
            update: { sessionUpdate: "tool_call_update", toolCallId: "p1", status: "completed" },
          });
        }
        push(message.sessionId, { type: "turn_end", stopReason: "end_turn" });
        return true;
      case "session/config":
      case "session/model": {
        const session = chats.get(message.sessionId);
        if (!session) return true;
        let model = String(currentOption(session.events, "model") ?? "anthropic/claude-sonnet-5-5");
        let effort = String(currentOption(session.events, "effort") ?? "medium");
        if (message.type === "session/model") {
          model = message.value;
          if (message.effort && THINKING_MODELS.has(model)) effort = message.effort.value;
        } else if (message.configId === "model") model = String(message.value);
        else if (message.configId === "effort") effort = String(message.value);
        push(message.sessionId, {
          type: "update",
          update: {
            sessionUpdate: "config_option_update",
            configOptions: optionsFor(model, effort),
          },
        });
        return true;
      }
      case "session/mode":
        push(message.sessionId, {
          type: "update",
          update: { sessionUpdate: "current_mode_update", currentModeId: message.modeId },
        });
        return true;
      case "session/discard":
        if (chats.remove(message.sessionId))
          emit({ type: "session/removed", sessionId: message.sessionId });
        return true;
      case "session/close":
        chats.remove(message.sessionId);
        emit({ type: "session/removed", sessionId: message.sessionId });
        return true;
      default:
        return false;
    }
  };
}
