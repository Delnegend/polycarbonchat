/**
 * A fake extension host for developing the chat UI in a plain browser (`vp dev`).
 * It answers the same messages the real host does and plays back scripted conversations.
 * It opens one chat with everything in it (see `everythingScript`): a long answer, every kind of markdown, every
 * Mermaid diagram, and a live run at the end with helpers working and a permission question waiting. Start a new
 * chat with + to see the start screen.
 * In any chat, any prompt plays one live run that shows everything: plan, helpers, permission questions. Only
 * a prompt containing "burst" does something else (one big chunk of text, to try how a sudden lump shows up).
 * The live run includes a question in the shape of a form and one that sends the user to a web page (see
 * `mock/questions.ts`), after the helpers are done.
 * Options in the address: `theme` (light or dark), `verbosity`, `bionic` (a share, such as 0.5), `surface=editor`,
 * `agents=1` (one agent only), `agents=0` (none, as on first use), `more=1` (an extra option in the `...` menu) and
 * `attach=1` (a file, a selection and a picture waiting in the chat box).
 *
 * The parts live in `mock/`: `fixtures` (the data), `scripts` (the chats' contents), `chats` (the open chats),
 * `agents`, `settings`, `session-messages` (what each message does) and `live-run` (the scripted run).
 */
import { DEFAULT_WEIGHTS } from "@shared/bionic";
import type { HostToWebview, WebviewToHost } from "@shared/protocol";

import { createAgents } from "./mock/agents";
import { createChats } from "./mock/chats";
import { CWD, SAMPLE_PNG } from "./mock/fixtures";
import { createLiveRuns } from "./mock/live-run";
import { createMcp } from "./mock/mcp";
import { bionicParam, detailParam, param, surfaceParam } from "./mock/params";
import { createQuestions } from "./mock/questions";
import { LIVE_PROMPT, everythingScript } from "./mock/scripts";
import { createSessionMessages } from "./mock/session-messages";
import { createSettings } from "./mock/settings";

export function createMockHost(
  emit: (message: HostToWebview) => void,
): (message: WebviewToHost) => void {
  const chats = createChats(emit);
  const settings = createSettings(emit);
  const questions = createQuestions({ push: chats.push });
  const runs = createLiveRuns({ push: chats.push, exists: chats.has, questions });
  const agents = createAgents(emit, (agentId) => {
    for (const { meta } of chats.all()) {
      if (meta.agentId !== agentId) continue;
      chats.close(meta.sessionId);
      runs.drop(meta.sessionId);
      emit({ type: "session/removed", sessionId: meta.sessionId });
    }
    emit({ type: "sessions", agentId, sessions: [] });
  });
  const handlers = [
    agents.handle,
    createMcp(emit).handle,
    createSessionMessages({ emit, chats, runs, questions, settings }),
    settings.handle,
  ];

  const showDemo = !agents.isEmpty();
  let started = false;

  /** The chat view is ready: tell it everything, and open the one chat that has it all. */
  const init = () => {
    emit({
      type: "init",
      agents: agents.list(),
      sessions: chats.all().map((s) => s.meta),
      context: { workspaceName: "acme-app", folders: [CWD], cwd: CWD },
      surface: surfaceParam(),
      defaultAgentId: agents.defaultId(),
      prefs: settings.prefs(),
      efforts: {},
      detail: detailParam(),
      bionic: bionicParam(),
      bionicWeights: DEFAULT_WEIGHTS,
      alerts: settings.alerts(),
      browserMcp: settings.browserMcp(),
      askAgents: settings.askAgents(),
      marks: settings.marks(),
    });
    // `?attach=1` starts with a file, a selection and a picture waiting in the chat box.
    if (param("attach") === "1") {
      for (const attachment of [
        { type: "file", path: `${CWD}/src/greet.ts`, name: "greet.ts" },
        {
          type: "selection",
          path: `${CWD}/src/api/users.ts`,
          name: "users.ts",
          startLine: 12,
          endLine: 20,
          text: "",
        },
        { type: "image", name: "screenshot.png", mimeType: "image/png", data: SAMPLE_PNG },
      ] as const) {
        emit({ type: "composer/attach", attachment });
      }
    }
    // Only seed the demo once; first-use previews stay on the setup path after adding agents.
    if (!showDemo || started) return;
    started = true;
    agents.setAgent("opencode", { status: "ready" });
    const id = chats.create("opencode", everythingScript());
    emit({ type: "session/focus", sessionId: id });
    // Then the live part: ask something, and let the mock agent work on it.
    chats.push(id, { type: "user_prompt", messageId: "live", text: LIVE_PROMPT, attachments: [] });
    runs.reply(id, LIVE_PROMPT);
  };

  return (message) => {
    if (message.type === "ready") {
      init();
      return;
    }
    for (const handle of handlers) if (handle(message)) return;
  };
}
