import { TASK_META_KEY } from "../../../shared/tasks";
import { AGENTS } from "./fixtures";
import type { Chats } from "./chats";
import type { Emit, Handler } from "./handler";
import type { createLiveRuns } from "./live-run";
import type { Questions } from "./questions";
import { blankScript } from "./scripts";
import { changeOption, currentOptions } from "./session-config";
import type { Settings } from "./settings";

/** The messages about one chat: opening, prompting, stopping, answering a question, changing its options. */
export function createSessionMessages(deps: {
  emit: Emit;
  chats: Chats;
  runs: ReturnType<typeof createLiveRuns>;
  questions: Questions;
  settings: Settings;
}): Handler {
  const { emit, chats, runs, questions, settings } = deps;
  const { push } = chats;

  return (message) => {
    switch (message.type) {
      case "sessions/list":
        emit({ type: "sessions", agentId: message.agentId, sessions: chats.list(message.agentId) });
        return true;
      case "session/new": {
        const { agentId, focusId } = message;
        const sessionId = chats.create(
          agentId,
          settings.applyDefaults(agentId, blankScript()),
          true,
        );
        emit({ type: "session/focus", sessionId, ...(focusId === undefined ? {} : { focusId }) });
        return true;
      }
      case "session/fork":
        chats.fork(message.sessionId);
        return true;
      case "session/open": {
        const { agentId, sessionId, focusId } = message;
        const scope = focusId === undefined ? {} : { focusId };
        if (chats.open(agentId, sessionId)) emit({ type: "session/focus", sessionId, ...scope });
        else
          emit({
            type: "toast",
            level: "error",
            message: "This chat is no longer in the agent's history.",
            ...scope,
          });
        return true;
      }
      case "session/rewind":
        chats.rewind(message.sessionId, message.cursorId, message.userIndex);
        return true;
      case "session/edit-fork":
        chats.forkBefore(message.sessionId, message.fromEnd, message.text, message.focusId);
        return true;
      case "session/prompt": {
        push(message.sessionId, {
          type: "user_prompt",
          messageId: message.messageId,
          text: message.text,
          attachments: message.attachments,
        });
        // An agent that can rewind says where each message lies, as it is sent.
        const agentId = chats.get(message.sessionId)?.meta.agentId;
        if (AGENTS.find((a) => a.id === agentId)?.editing === "rewind") {
          push(message.sessionId, {
            type: "update",
            update: {
              sessionUpdate: "cursor_update",
              cursorId: `before:${message.messageId}`,
              capabilities: { fork: {}, _meta: { rewind: true } },
              anchor: { type: "agent_message", messageId: "previous", position: "after" },
            } as never,
          });
        }
        runs.reply(message.sessionId, message.text);
        return true;
      }
      case "elicitation/respond":
        questions.respond(message.sessionId, message.requestId, message.answer);
        return true;
      case "elicitation/open":
        questions.open(message.sessionId, message.requestId);
        return true;
      case "session/cancel":
        runs.stop(message.sessionId, message.subagentId);
        return true;
      case "task/stop":
        push(message.sessionId, {
          type: "update",
          update: {
            sessionUpdate: "session_info_update",
            _meta: {
              [TASK_META_KEY]: {
                sessionUpdate: "async_task_state_update",
                asyncTaskId: message.taskId,
                state: "stopped",
              },
            },
          },
        });
        return true;
      case "permission/respond":
        runs.answer(message.sessionId, message.requestId, message.optionId);
        return true;
      case "session/config":
      case "session/model": {
        const session = chats.get(message.sessionId);
        if (!session) return true;
        const set = (configId: string, value: string | boolean) => {
          const options = changeOption(currentOptions(session.events), configId, value);
          if (!options) return false;
          push(message.sessionId, {
            type: "update",
            update: { sessionUpdate: "config_option_update", configOptions: options },
          });
          settings.rememberChoice(session.meta.agentId, configId, value);
          return true;
        };
        const isModel = currentOptions(session.events).some(
          (o) => o.id === message.configId && o.category === "model" && o.type === "select",
        );
        if (
          (message.type === "session/model" && !isModel) ||
          !set(message.configId, message.value)
        ) {
          emit({
            type: "toast",
            level: "error",
            message: "That configuration choice is not available.",
          });
        } else if (message.type === "session/model" && message.effort) {
          const { configId, value } = message.effort;
          if (
            currentOptions(session.events).some(
              (o) => o.id === configId && o.type === "select" && o.category === "thought_level",
            )
          ) {
            set(configId, value);
          }
        }
        return true;
      }
      case "session/mode": {
        const session = chats.get(message.sessionId);
        if (!session) return true;
        const ready = session.events.findLast((e) => e.type === "ready" && e.modes);
        if (
          ready?.type !== "ready" ||
          !ready.modes?.availableModes.some((mode) => mode.id === message.modeId)
        ) {
          emit({ type: "toast", level: "error", message: "That mode is not available." });
          return true;
        }
        push(message.sessionId, {
          type: "update",
          update: { sessionUpdate: "current_mode_update", currentModeId: message.modeId },
        });
        return true;
      }
      case "session/discard":
      case "session/close": {
        const { sessionId } = message;
        const agentId =
          message.type === "session/close" ? chats.close(sessionId) : chats.discard(sessionId);
        if (agentId !== undefined) {
          runs.drop(sessionId);
          emit({ type: "session/removed", sessionId });
          emit({ type: "sessions", agentId, sessions: chats.list(agentId) });
        }
        return true;
      }
      case "session/delete": {
        const { agentId, sessionId } = message;
        if (!chats.remove(agentId, sessionId)) {
          emit({
            type: "toast",
            level: "error",
            message: "This chat is not in the agent's history or open chats.",
          });
          return true;
        }
        runs.drop(sessionId);
        emit({ type: "session/removed", sessionId });
        emit({ type: "sessions", agentId, sessions: chats.list(agentId) });
        settings.forgetMark(agentId, sessionId);
        return true;
      }
      default:
        return false;
    }
  };
}
