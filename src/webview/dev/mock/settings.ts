import { NO_MARKS, markKey, withName, withPinned, type Marks } from "@shared/marks";
import type { Alerts, EffortInfo, Prefs } from "@shared/protocol";

import { CWD, EFFORT_CHOICES, MODEL_OPTIONS, THINKING_MODELS, WORKSPACE_FILES } from "./fixtures";
import type { Emit, Handler } from "./handler";

/** How often the fake agent learns another model's reasoning levels. */
const DISCOVER_MS = 250;

/** The settings, favourites and lookups the chat asks the fake host about. */
export function createSettings(emit: Emit) {
  let alerts: Alerts = { sound: true, notification: true };
  let marks: Marks = NO_MARKS;
  let prefs: Prefs = {
    favorites: { "opencode:model": ["anthropic/claude-sonnet-5-5"] },
    defaults: {},
  };

  const handle: Handler = (message) => {
    switch (message.type) {
      case "detail/set":
        emit({ type: "detail", detail: message.detail });
        return true;
      case "marks/pin":
        marks = withPinned(marks, markKey(message.agentId, message.sessionId), message.pinned);
        emit({ type: "marks", marks });
        return true;
      case "marks/rename":
        marks = withName(marks, markKey(message.agentId, message.sessionId), message.name);
        emit({ type: "marks", marks });
        return true;
      case "alerts/set":
        alerts = { ...alerts, ...message.alerts };
        emit({ type: "alerts", alerts });
        return true;
      case "bionic/set":
        emit({ type: "bionic", bionic: message.bionic });
        return true;
      case "bionic/weights/set":
        emit({ type: "bionic/weights", weights: message.weights });
        return true;
      case "efforts/discover": {
        const values = MODEL_OPTIONS.map((m) => m.value);
        const efforts: Record<string, EffortInfo | null> = {};
        let index = 0;
        const timer = setInterval(() => {
          const value = values[index++];
          if (value === undefined) {
            clearInterval(timer);
            emit({ type: "efforts", agentId: message.agentId, efforts, done: true });
            return;
          }
          efforts[value] = THINKING_MODELS.has(value)
            ? { configId: "effort", name: "Reasoning", options: EFFORT_CHOICES }
            : null;
          if (index % 3 === 0)
            emit({
              type: "efforts",
              agentId: message.agentId,
              efforts: { ...efforts },
              done: false,
            });
        }, DISCOVER_MS);
        return true;
      }
      case "prefs/favorite": {
        const key = `${message.agentId}:${message.configId}`;
        const rest = (prefs.favorites[key] ?? []).filter((v) => v !== message.value);
        prefs = {
          ...prefs,
          favorites: {
            ...prefs.favorites,
            [key]: message.favorite ? [...rest, message.value] : rest,
          },
        };
        emit({ type: "prefs", prefs });
        return true;
      }
      case "files/search":
        emit({
          type: "files/results",
          reqId: message.reqId,
          files: WORKSPACE_FILES.filter((f) =>
            f.toLowerCase().includes(message.query.toLowerCase()),
          ).map((f, index) => ({
            path: `${CWD}/${f}`,
            name: f.split("/").pop() ?? f,
            dir: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "",
            // With nothing typed the first two are "open in a tab", as the real host lists those first.
            ...(message.query === "" && index < 2 ? { open: true } : {}),
          })),
        });
        return true;
      default:
        return false;
    }
  };

  return {
    handle,
    prefs: () => prefs,
    alerts: () => alerts,
    marks: () => marks,
  };
}
