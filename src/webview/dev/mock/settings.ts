import { rankFiles } from "@shared/fuzzy";
import { NO_MARKS, markKey, withName, withPinned, type Marks } from "@shared/marks";
import { withFavorite } from "@shared/preferences";
import {
  prefKey,
  type Alerts,
  type EffortInfo,
  type Prefs,
  type SessionEventBody,
} from "@shared/protocol";

import { CWD, EFFORT_CHOICES, MODEL_OPTIONS, THINKING_MODELS, WORKSPACE_FILES } from "./fixtures";
import type { Emit, Handler } from "./handler";
import { applyDefaults } from "./session-config";

/** How often the fake agent learns another model's reasoning levels. */
const DISCOVER_MS = 250;

export interface Settings {
  handle: Handler;
  prefs(): Prefs;
  alerts(): Alerts;
  browserMcp(): boolean;
  askAgents(): boolean;
  marks(): Marks;
  rememberChoice(agentId: string, configId: string, value: string | boolean): void;
  applyDefaults(agentId: string, script: SessionEventBody[]): SessionEventBody[];
  forgetMark(agentId: string, sessionId: string): void;
}

/** The settings, favourites and lookups the chat asks the fake host about. */
export function createSettings(emit: Emit): Settings {
  let alerts: Alerts = { sound: true, notification: true };
  let browserMcp = false;
  let askAgents = false;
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
      case "browser-mcp/set":
        browserMcp = message.enabled;
        emit({ type: "browser-mcp", enabled: browserMcp });
        return true;
      case "ask-agents/set":
        askAgents = message.enabled;
        emit({ type: "ask-agents", enabled: askAgents });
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
        prefs = withFavorite(
          prefs,
          message.agentId,
          message.configId,
          message.value,
          message.favorite,
        );
        emit({ type: "prefs", prefs });
        return true;
      }
      case "files/search": {
        const query = message.query.trim();
        const files = query
          ? rankFiles(WORKSPACE_FILES, query, (file) => file, 30)
          : WORKSPACE_FILES.slice(0, 30);
        emit({
          type: "files/results",
          reqId: message.reqId,
          files: files.map((f, index) => ({
            path: `${CWD}/${f}`,
            name: f.split("/").pop() ?? f,
            dir: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "",
            // With nothing typed the first two are "open in a tab", as the real host lists those first.
            ...(!query && index < 2 ? { open: true } : {}),
          })),
        });
        return true;
      }
      case "editor/open":
      case "file/open":
      case "diff/open": {
        const target =
          message.type === "editor/open"
            ? "the VS Code editor"
            : message.type === "diff/open"
              ? `the diff for ${message.path}`
              : message.path;
        emit({
          type: "toast",
          level: "info",
          message: `The browser preview cannot open ${target}.`,
        });
        return true;
      }
      default:
        return false;
    }
  };

  return {
    handle,
    prefs: () => prefs,
    alerts: () => alerts,
    browserMcp: () => browserMcp,
    askAgents: () => askAgents,
    marks: () => marks,
    rememberChoice(agentId, configId, value) {
      prefs = { ...prefs, defaults: { ...prefs.defaults, [prefKey(agentId, configId)]: value } };
      emit({ type: "prefs", prefs });
    },
    applyDefaults: (agentId, script) => applyDefaults(agentId, script, prefs.defaults),
    forgetMark(agentId, sessionId) {
      const key = markKey(agentId, sessionId);
      if (!marks.pinned.includes(key) && !Object.hasOwn(marks.names, key)) return;
      marks = withName(withPinned(marks, key, false), key, null);
      emit({ type: "marks", marks });
    },
  };
}
