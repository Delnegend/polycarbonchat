import type { HostToWebview, SessionEvent, SessionMeta, WebviewToHost } from "@shared/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** What the chat sent to the extension, and what it saved for next time. */
const sent = vi.hoisted(() => ({
  posted: [] as WebviewToHost[],
  saved: {} as Record<string, unknown>,
}));

vi.mock("./bridge", () => ({
  bridge: {
    post: (message: WebviewToHost) => void sent.posted.push(message),
    listen: () => () => undefined,
    load: () => undefined,
    save: (key: string, value: unknown) => void (sent.saved[key] = value),
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }));
vi.stubGlobal("requestAnimationFrame", (run: () => void) => {
  run();
  return 0;
});

const { actions, handleHostMessage, sessionTitle, useStore, isPinned } = await import("./store");
const { toast } = await import("sonner");

const meta = (sessionId = "s1"): SessionMeta => ({
  sessionId,
  agentId: "agent",
  cwd: "/w",
  live: true,
});
const at = 1;
const events = (...list: SessionEvent[]): HostToWebview => ({
  type: "session/events",
  sessionId: "s1",
  events: list,
});
const turnEnd = (stopReason: "end_turn" | "cancelled"): SessionEvent => ({
  type: "turn_end",
  stopReason,
  at,
});
const prompt = (text = "hi"): SessionEvent => ({
  type: "user_prompt",
  messageId: `m-${text}`,
  text,
  attachments: [],
  at,
});
const prompts = () => sent.posted.filter((m) => m.type === "session/prompt");

/** A chat that has a message in it and is still working on it. */
function openWorkingChat(sessionId = "s1") {
  handleHostMessage({
    type: "session/snapshot",
    meta: meta(sessionId),
    events: [prompt("first")],
  });
}

const initial = useStore.getState();
beforeEach(() => {
  sent.posted.length = 0;
  for (const key of Object.keys(sent.saved)) delete sent.saved[key];
  useStore.setState({ ...initial, queued: {}, drafts: {}, attachments: [] }, true);
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the settings sheet", () => {
  it("opens to Chat the first time and keeps the last tab when closed and reopened", () => {
    handleHostMessage({ type: "settings/show" });
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsPage: "chat" });
    actions.closeSettings();
    actions.openSettings("agents");
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsPage: "agents" });
    actions.closeSettings();
    expect(useStore.getState()).toMatchObject({ settingsOpen: false, settingsPage: "agents" });
    handleHostMessage({ type: "settings/show" });
    expect(useStore.getState()).toMatchObject({ settingsOpen: true, settingsPage: "agents" });
  });

  it("keeps the list including dismissed agents separate from the start page's suggestions", () => {
    const agent = {
      id: "codev",
      name: "CoDev Code",
      icon: null,
      command: "codev",
      args: ["acp"],
      added: false,
    };
    actions.scanAgents(true);
    expect(sent.posted).toEqual([{ type: "agents/scan", includeDismissed: true }]);
    handleHostMessage({ type: "agents/found", suggestions: [agent], includeDismissed: true });
    handleHostMessage({ type: "agents/found", suggestions: [] });
    expect(useStore.getState()).toMatchObject({ suggestions: [], detectedAgents: [agent] });
  });

  it("shows a newly chosen default without switching away from an open chat", () => {
    openWorkingChat();
    handleHostMessage({ type: "session/focus", sessionId: "s1" });
    const agents = [
      { id: "agent", name: "Agent", status: "ready" },
      { id: "codev", name: "CoDev Code", status: "idle" },
    ] as const;
    handleHostMessage({
      type: "agents",
      agents: [...agents],
      defaultAgentId: "codev",
      selectDefault: true,
    });
    expect(useStore.getState()).toMatchObject({
      active: { sessionId: "s1", agentId: "agent" },
      selectedAgentId: "codev",
    });
  });
});

describe("messages waiting for the agent", () => {
  it("keeps a message while the agent works, and clears the attachments it took", () => {
    openWorkingChat();
    useStore.setState({ attachments: [{ type: "file", path: "/w/a.ts", name: "a.ts" }] });
    expect(actions.enqueue("s1", "next", useStore.getState().attachments)).toBe(true);
    const queue = useStore.getState().queued.s1!;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ text: "next", attachments: [{ path: "/w/a.ts" }] });
    expect(useStore.getState().attachments).toEqual([]);
    expect(prompts()).toEqual([]);
  });

  it("sends the first one when the turn ends in the ordinary way, and only that one", () => {
    openWorkingChat();
    actions.enqueue("s1", "second", []);
    actions.enqueue("s1", "third", []);
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts().map((m) => m.text)).toEqual(["second"]);
    expect(useStore.getState().queued.s1!.map((m) => m.text)).toEqual(["third"]);
  });

  it("sends the next when that one ends too", () => {
    openWorkingChat();
    actions.enqueue("s1", "second", []);
    actions.enqueue("s1", "third", []);
    handleHostMessage(events(turnEnd("end_turn")));
    handleHostMessage(events(prompt("second")));
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts().map((m) => m.text)).toEqual(["second", "third"]);
    expect(useStore.getState().queued.s1).toEqual([]);
  });

  it("sends the attachments with the message", () => {
    openWorkingChat();
    actions.enqueue("s1", "look", [{ type: "file", path: "/w/a.ts", name: "a.ts" }]);
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts()[0]).toMatchObject({ text: "look", attachments: [{ path: "/w/a.ts" }] });
  });

  it("does not touch what is in the chat box when it sends", () => {
    openWorkingChat();
    actions.enqueue("s1", "queued", []);
    useStore.setState({ attachments: [{ type: "file", path: "/w/b.ts", name: "b.ts" }] });
    handleHostMessage(events(turnEnd("end_turn")));
    expect(useStore.getState().attachments).toHaveLength(1);
  });

  it("keeps the messages when the user stopped the turn", () => {
    openWorkingChat();
    actions.enqueue("s1", "second", []);
    handleHostMessage(events(turnEnd("cancelled")));
    expect(prompts()).toEqual([]);
    expect(useStore.getState().queued.s1).toHaveLength(1);
  });

  it("keeps the messages when the turn ended in an error", () => {
    openWorkingChat();
    actions.enqueue("s1", "second", []);
    handleHostMessage(events({ type: "error", message: "boom", at }));
    expect(prompts()).toEqual([]);
    expect(useStore.getState().queued.s1).toHaveLength(1);
  });

  it("sends nothing for a chat with nothing waiting", () => {
    openWorkingChat();
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts()).toEqual([]);
  });

  it("keeps each chat's messages apart", () => {
    openWorkingChat("s1");
    openWorkingChat("s2");
    actions.enqueue("s2", "for two", []);
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts()).toEqual([]);
    expect(useStore.getState().queued.s2).toHaveLength(1);
  });

  it("refuses a message when too many are waiting, and leaves the chat box alone", () => {
    openWorkingChat();
    for (let i = 0; i < 10; i++) expect(actions.enqueue("s1", `m${i}`, [])).toBe(true);
    useStore.setState({ attachments: [{ type: "file", path: "/w/a.ts", name: "a.ts" }] });
    expect(actions.enqueue("s1", "one too many", [])).toBe(false);
    expect(useStore.getState().queued.s1).toHaveLength(10);
    expect(useStore.getState().attachments).toHaveLength(1);
    expect(toast.error).toHaveBeenCalled();
  });

  it("takes a message off without sending it", () => {
    openWorkingChat();
    actions.enqueue("s1", "a", []);
    actions.enqueue("s1", "b", []);
    const [first] = useStore.getState().queued.s1!;
    actions.unqueue("s1", first!.id);
    expect(useStore.getState().queued.s1!.map((m) => m.text)).toEqual(["b"]);
    handleHostMessage(events(turnEnd("end_turn")));
    expect(prompts().map((m) => m.text)).toEqual(["b"]);
  });

  it("sends one on request when the chat is free, but not while it works", () => {
    openWorkingChat();
    actions.enqueue("s1", "later", []);
    const [message] = useStore.getState().queued.s1!;
    actions.sendQueued("s1", message!.id);
    expect(prompts()).toEqual([]);
    expect(useStore.getState().queued.s1).toHaveLength(1);

    handleHostMessage(events(turnEnd("cancelled")));
    actions.sendQueued("s1", message!.id);
    expect(prompts().map((m) => m.text)).toEqual(["later"]);
    expect(useStore.getState().queued.s1).toEqual([]);
  });

  it("forgets the messages of a chat that is gone", () => {
    openWorkingChat();
    actions.enqueue("s1", "x", []);
    handleHostMessage({ type: "session/removed", sessionId: "s1" });
    expect(useStore.getState().queued.s1).toBeUndefined();
  });

  it("sends a message that was waiting only once, even if more events arrive", () => {
    openWorkingChat();
    actions.enqueue("s1", "once", []);
    handleHostMessage(events(turnEnd("end_turn")));
    handleHostMessage(events(prompt("once")));
    handleHostMessage(
      events({ type: "update", update: { sessionUpdate: "usage_update", used: 1, size: 2 }, at }),
    );
    expect(prompts()).toHaveLength(1);
  });
});

describe("sending a message", () => {
  it("clears the attachments of the chat box", () => {
    openWorkingChat();
    handleHostMessage(events(turnEnd("end_turn")));
    useStore.setState({ attachments: [{ type: "file", path: "/w/a.ts", name: "a.ts" }] });
    actions.prompt("s1", "go", useStore.getState().attachments);
    expect(useStore.getState().attachments).toEqual([]);
    expect(prompts().map((m) => m.text)).toEqual(["go"]);
  });
});

describe("session focus", () => {
  it("waits for the new chat to finish opening even after its initial snapshot arrives", () => {
    useStore.setState({
      selectedAgentId: "agent",
      agents: [{ id: "agent", name: "Claude Code", status: "ready" }],
    });
    actions.newChat();
    const created = sent.posted.find((m) => m.type === "session/new")!;
    handleHostMessage({ type: "session/snapshot", meta: meta("new"), events: [] });
    actions.newChat();
    expect(sent.posted).toEqual([created]);
    expect(useStore.getState()).toMatchObject({ creating: created.focusId, active: null });

    handleHostMessage({ type: "session/focus", sessionId: "new", focusId: created.focusId });
    expect(useStore.getState()).toMatchObject({ creating: null, active: { sessionId: "new" } });
  });

  it("requests the transcript when a broadcast focuses a chat known only by its metadata", () => {
    handleHostMessage({ type: "session/meta", meta: meta("fork") });
    handleHostMessage({ type: "session/focus", sessionId: "fork" });
    expect(sent.posted).toEqual([
      expect.objectContaining({ type: "session/open", agentId: "agent", sessionId: "fork" }),
    ]);
    expect(useStore.getState().opening).toBe("fork");
    expect(useStore.getState().states.fork).toBeUndefined();
  });

  it("waits for a completed open and keeps a newer navigation active when replies arrive out of order", () => {
    handleHostMessage({ type: "session/snapshot", meta: meta("first"), events: [] });
    actions.openSession(meta("first"));
    const first = sent.posted.find((m) => m.type === "session/open")!;
    actions.openSession(meta("second"));
    const second = sent.posted.findLast((m) => m.type === "session/open")!;
    handleHostMessage({ type: "session/snapshot", meta: meta("second"), events: [] });
    expect(useStore.getState().opening).toBe("second");
    handleHostMessage({ type: "session/focus", sessionId: "first", focusId: first.focusId });
    expect(useStore.getState().active?.sessionId).toBe("second");
    expect(useStore.getState().opening).toBe("second");
    handleHostMessage({ type: "session/focus", sessionId: "second", focusId: second.focusId });
    expect(useStore.getState().opening).toBeNull();
  });

  it("clears creation only for its own failure, not a concurrent open failure", () => {
    useStore.setState({
      selectedAgentId: "agent",
      agents: [{ id: "agent", name: "Claude Code", status: "ready" }],
    });
    actions.newChat();
    const created = sent.posted.find((m) => m.type === "session/new")!;
    actions.openSession(meta("removed"));
    const opened = sent.posted.find((m) => m.type === "session/open")!;
    handleHostMessage({
      type: "toast",
      level: "error",
      message: "Missing chat",
      focusId: opened.focusId,
    });
    expect(useStore.getState()).toMatchObject({
      active: null,
      opening: null,
      creating: created.focusId,
    });
    handleHostMessage({
      type: "toast",
      level: "error",
      message: "Cannot create",
      focusId: created.focusId,
    });
    expect(useStore.getState()).toMatchObject({ creating: null, active: null });
    actions.newChat();
    expect(sent.posted.filter((m) => m.type === "session/new")).toHaveLength(2);
  });
});

describe("editing a message that was sent", () => {
  const agent = (editing?: "rewind" | "fork") => ({
    id: "agent",
    name: "Agent",
    status: "ready" as const,
    ...(editing ? { editing } : {}),
  });
  const cursorAt = (userMessageId: string, rewind = true): SessionEvent => ({
    type: "update",
    update: {
      sessionUpdate: "cursor_update",
      cursorId: `before:${userMessageId}`,
      anchor: { type: "user_message", messageId: userMessageId, position: "before" },
      capabilities: { _meta: rewind ? { rewind: true } : undefined },
    } as never,
    at,
  });
  /** A chat of two messages, the second with a position the agent can go back to, after an agent that edits as given. */
  const sentChat = (editing?: "rewind" | "fork") => {
    useStore.setState({ agents: [agent(editing)] });
    handleHostMessage({
      type: "session/snapshot",
      meta: meta(),
      events: [
        { type: "user_prompt", messageId: "m1", text: "first", attachments: [], at },
        turnEnd("end_turn"),
        {
          type: "user_prompt",
          messageId: "m2",
          text: "fix the login",
          attachments: [{ type: "file", path: "/w/a.ts", name: "a.ts" }],
          at,
        },
        turnEnd("end_turn"),
        cursorAt("m2"),
      ],
    });
    // The position was announced after the message was sent, as a live chat gets it.
    const items = useStore
      .getState()
      .states.s1!.items.flatMap((i) => (i.kind === "user" ? [i] : []));
    return { first: items[0]!.id, second: items[1]!.id };
  };
  const edits = () =>
    sent.posted.filter((m) => m.type === "session/rewind" || m.type === "session/edit-fork");

  it("asks the agent to go back to the position, when it can rewind the chat", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    expect(edits()).toEqual([
      { type: "session/rewind", sessionId: "s1", cursorId: "before:m2", userIndex: 1 },
    ]);
  });

  it("does not touch the box until the agent has taken the message back", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    expect(useStore.getState().drafts.s1).toBeUndefined();
    expect(useStore.getState().attachments).toEqual([]);
    expect(useStore.getState().pendingEdit).toMatchObject({
      sessionId: "s1",
      text: "fix the login",
    });
  });

  it("then puts the message and its attachments in the box and asks for the cursor", () => {
    const { second } = sentChat("rewind");
    const focus = useStore.getState().composerFocus;
    actions.editMessage("s1", second);
    handleHostMessage(events({ type: "rewound", userIndex: 1, at }));
    expect(useStore.getState().drafts.s1).toBe("fix the login");
    expect(useStore.getState().attachments).toEqual([
      { type: "file", path: "/w/a.ts", name: "a.ts" },
    ]);
    expect(useStore.getState().composerFocus).toBe(focus + 1);
    expect(useStore.getState().pendingEdit).toBeNull();
    // And the chat itself has lost the message.
    expect(
      useStore.getState().states.s1!.items.flatMap((i) => (i.kind === "user" ? [i.text] : [])),
    ).toEqual(["first"]);
  });

  it("does not send anything by itself", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    handleHostMessage(events({ type: "rewound", userIndex: 1, at }));
    expect(prompts()).toEqual([]);
  });

  it("does not put the message in the box when the rewind was of another chat", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    handleHostMessage({
      type: "session/events",
      sessionId: "s2",
      events: [{ type: "rewound", userIndex: 0, at }],
    });
    expect(useStore.getState().drafts.s1).toBeUndefined();
    expect(useStore.getState().pendingEdit).not.toBeNull();
  });

  it("lets go of the message when the agent refuses", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    handleHostMessage({ type: "toast", level: "error", message: "The agent is still working." });
    expect(useStore.getState().pendingEdit).toBeNull();
    expect(useStore.getState().drafts.s1).toBeUndefined();
  });

  it("does not replace what the user is writing, and posts nothing", () => {
    const { second } = sentChat("rewind");
    actions.setDraft("s1", "half a thought");
    actions.editMessage("s1", second);
    expect(useStore.getState().drafts.s1).toBe("half a thought");
    expect(edits()).toEqual([]);
    expect(toast.info).toHaveBeenCalled();
  });

  it("does not replace attachments that are waiting either", () => {
    const { second } = sentChat("rewind");
    useStore.setState({ attachments: [{ type: "file", path: "/w/other.ts", name: "other.ts" }] });
    actions.editMessage("s1", second);
    expect(edits()).toEqual([]);
    expect(useStore.getState().attachments[0]?.name).toBe("other.ts");
  });

  it("has nothing for the first message, or for a chat the agent is working in", () => {
    const { first, second } = sentChat("rewind");
    actions.editMessage("s1", first);
    expect(edits()).toEqual([]);
    handleHostMessage(
      events({ type: "user_prompt", messageId: "m3", text: "more", attachments: [], at }),
    );
    actions.editMessage("s1", second);
    expect(edits()).toEqual([]);
  });

  it("has nothing when the agent has no way to go back", () => {
    const { second } = sentChat(undefined);
    actions.editMessage("s1", second);
    expect(edits()).toEqual([]);
    expect(useStore.getState().pendingEdit).toBeNull();
  });

  it("has nothing for something that is not a message from the user", () => {
    sentChat("rewind");
    actions.editMessage("s1", "no-such-item");
    expect(edits()).toEqual([]);
  });

  it("does not start a second edit while one is being made", () => {
    const { second } = sentChat("rewind");
    actions.editMessage("s1", second);
    actions.editMessage("s1", second);
    expect(edits()).toHaveLength(1);
  });

  describe("for an agent that opens a new chat as it was before the message", () => {
    it("asks which message by how many follow it and by its words", () => {
      const { first, second } = sentChat("fork");
      actions.editMessage("s1", second);
      const focusId = useStore.getState().pendingEdit?.focusId;
      handleHostMessage({ type: "toast", level: "error", message: "Cannot fork", focusId });
      actions.editMessage("s1", first);
      expect(edits()).toMatchObject([
        { type: "session/edit-fork", sessionId: "s1", fromEnd: 0, text: "fix the login" },
        { type: "session/edit-fork", sessionId: "s1", fromEnd: 1, text: "first" },
      ]);
    });

    it("puts the message in the box of the new chat when it comes into view, and leaves this chat's box alone", () => {
      const { second } = sentChat("fork");
      handleHostMessage({ type: "session/snapshot", meta: meta("s2"), events: [] });
      actions.setDraft("s1", "my own draft");
      actions.editMessage("s1", second);
      const reply = useStore.getState().pendingEdit?.focusId;
      handleHostMessage({ type: "session/focus", sessionId: "s2", focusId: reply });
      expect(useStore.getState().drafts.s2).toBe("fix the login");
      expect(useStore.getState().drafts.s1).toBe("my own draft");
      expect(useStore.getState().attachments).toEqual([
        { type: "file", path: "/w/a.ts", name: "a.ts" },
      ]);
      expect(useStore.getState().pendingEdit).toBeNull();
    });

    it("leaves a newer edit untouched by peer focus, a stale edit response, or the old edit timeout", () => {
      vi.useFakeTimers();
      const { first, second } = sentChat("fork");
      actions.editMessage("s1", second);
      const old = useStore.getState().pendingEdit!.focusId;
      vi.advanceTimersByTime(10_000);
      handleHostMessage({ type: "toast", level: "error", message: "Cannot fork", focusId: old });
      actions.editMessage("s1", first);
      const current = useStore.getState().pendingEdit!.focusId;
      for (const sessionId of ["peer-fork", "stale-edit", "my-edit"]) {
        handleHostMessage({ type: "session/snapshot", meta: meta(sessionId), events: [] });
      }
      handleHostMessage({ type: "session/focus", sessionId: "peer-fork" });
      handleHostMessage({ type: "session/focus", sessionId: "stale-edit", focusId: old });
      handleHostMessage({ type: "toast", level: "error", message: "Unrelated" });
      vi.advanceTimersByTime(50_000);
      expect(useStore.getState().active?.sessionId).toBe("peer-fork");
      expect(useStore.getState().drafts).toEqual({});
      expect(useStore.getState().pendingEdit?.focusId).toBe(current);
      handleHostMessage({ type: "session/focus", sessionId: "my-edit", focusId: current });
      expect(useStore.getState().drafts).toEqual({ "my-edit": "first" });
      expect(prompts()).toEqual([]);
    });

    it("lets go of the message when it fails", () => {
      const { second } = sentChat("fork");
      actions.editMessage("s1", second);
      const focusId = useStore.getState().pendingEdit?.focusId;
      handleHostMessage({
        type: "toast",
        level: "error",
        message: "not the one shown here",
        focusId,
      });
      expect(useStore.getState().pendingEdit).toBeNull();
    });

    it("works while the agent is busy, because this chat is left alone", () => {
      const { second } = sentChat("fork");
      handleHostMessage(
        events({ type: "user_prompt", messageId: "m3", text: "more", attachments: [], at }),
      );
      actions.editMessage("s1", second);
      expect(edits()).toHaveLength(1);
    });
  });
});

describe("unsent text", () => {
  it("is kept for each chat, and cleared when emptied", () => {
    actions.setDraft("s1", "one");
    actions.setDraft("s2", "two");
    expect(useStore.getState().drafts).toEqual({ s1: "one", s2: "two" });
    actions.setDraft("s1", "");
    expect(useStore.getState().drafts).toEqual({ s2: "two" });
  });

  it("is saved a moment after it stops changing, once", () => {
    vi.useFakeTimers();
    actions.setDraft("s1", "a");
    actions.setDraft("s1", "ab");
    actions.setDraft("s1", "abc");
    expect(sent.saved.drafts).toBeUndefined();
    vi.advanceTimersByTime(500);
    expect(sent.saved.drafts).toEqual({ s1: "abc" });
  });
});

describe("files dropped into the window", () => {
  const dataTransfer = (uriList = "", files: File[] = []) =>
    ({
      getData: (type: string) => (type === "text/uri-list" ? uriList : ""),
      types: uriList ? ["text/uri-list"] : ["Files"],
      files,
    }) as unknown as DataTransfer;

  it("attaches the file addresses a drag carries", () => {
    actions.dropFiles(dataTransfer("file:///w/a.ts\nfile:///w/b.ts"));
    expect(useStore.getState().attachments).toEqual([
      { type: "file", path: "/w/a.ts", name: "a.ts" },
      { type: "file", path: "/w/b.ts", name: "b.ts" },
    ]);
  });

  it("keeps images from a file drop for the composer to read in", () => {
    const image = new File(["x"], "pic.png", { type: "image/png" });
    actions.dropFiles(dataTransfer("", [image]));
    expect(useStore.getState().droppedImages).toEqual([image]);
    expect(useStore.getState().attachments).toEqual([]);
    actions.clearDroppedImages();
    expect(useStore.getState().droppedImages).toEqual([]);
  });
});

describe("names and pins", () => {
  const chat = { agentId: "agent", sessionId: "s1" };

  it("shows a pin at once and tells the extension", () => {
    actions.pinChat(chat, true);
    expect(isPinned(useStore.getState().marks, chat)).toBe(true);
    expect(sent.posted).toContainEqual({ type: "marks/pin", ...chat, pinned: true });
    actions.pinChat(chat, false);
    expect(isPinned(useStore.getState().marks, chat)).toBe(false);
  });

  it("names a chat and uses the name as its title in place of the agent's", () => {
    actions.renameChat(chat, "  My name ");
    const title = sessionTitle(
      { ...meta(), title: "Agent's title" },
      undefined,
      useStore.getState().marks,
    );
    expect(title).toBe("My name");
    expect(sent.posted).toContainEqual({ type: "marks/rename", ...chat, name: "  My name " });
  });

  it("shows an unopened prompt label starting with 'New chat', then prefers a real title", () => {
    const entry = {
      ...meta(),
      live: false,
      title: "New chat",
      promptTitle: "New chat naming rules",
    };
    expect(sessionTitle(entry, undefined)).toBe("New chat naming rules");
    openWorkingChat();
    handleHostMessage(
      events({
        type: "update",
        update: { sessionUpdate: "session_info_update", title: "History titles" },
        at,
      }),
    );
    expect(sessionTitle(entry, useStore.getState().states.s1)).toBe("History titles");
  });

  it("goes back to the agent's title when the name is emptied", () => {
    actions.renameChat(chat, "Mine");
    actions.renameChat(chat, "  ");
    const title = sessionTitle(
      { ...meta(), title: "Agent's title" },
      undefined,
      useStore.getState().marks,
    );
    expect(title).toBe("Agent's title");
    expect(sent.posted.at(-1)).toMatchObject({ type: "marks/rename", name: null });
  });

  it("takes what the extension says", () => {
    handleHostMessage({
      type: "marks",
      marks: { pinned: [JSON.stringify(["agent", "s1"])], names: {} },
    });
    expect(isPinned(useStore.getState().marks, chat)).toBe(true);
  });

  it("does not mix up chats of different agents with the same id", () => {
    actions.pinChat({ agentId: "other", sessionId: "s1" }, true);
    expect(isPinned(useStore.getState().marks, chat)).toBe(false);
  });
});
