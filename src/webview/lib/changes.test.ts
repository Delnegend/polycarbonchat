import type { TimelineItem } from "@shared/session";
import { describe, expect, it } from "vitest";

import { collectChanges, totalChanges, unlistedFiles } from "./changes";

const user = (id = "u"): TimelineItem => ({ kind: "user", id, text: "go", attachments: [] });
const edit = (
  id: string,
  path: string,
  oldText: string | null,
  newText: string,
  status: Extract<TimelineItem, { kind: "tool" }>["status"] = "completed",
): TimelineItem => ({
  kind: "tool",
  id,
  title: "edit",
  toolKind: "edit",
  status,
  content: [{ type: "diff", path, oldText, newText }],
  locations: [{ path }],
  startedAt: 0,
});

describe("collectChanges", () => {
  it("lists a file the agent changed, with how many lines went in and out", () => {
    const changes = collectChanges(
      [user(), edit("e1", "/w/a.ts", "one\ntwo\n", "one\n2\nthree\n")],
      "/w",
    );
    expect(changes).toEqual([
      {
        path: "/w/a.ts",
        label: "a.ts",
        added: 2,
        removed: 1,
        oldText: "one\ntwo\n",
        newText: "one\n2\nthree\n",
      },
    ]);
  });

  it("counts a new file as all added, with nothing before", () => {
    const [change] = collectChanges([user(), edit("e1", "/w/new.ts", null, "a\nb\n")], "/w");
    expect(change).toMatchObject({ added: 2, removed: 0, oldText: null });
  });

  it("only looks at the latest task", () => {
    const changes = collectChanges(
      [
        user("u1"),
        edit("e1", "/w/old.ts", "a", "b"),
        user("u2"),
        edit("e2", "/w/new.ts", "a", "b"),
      ],
      "/w",
    );
    expect(changes.map((c) => c.label)).toEqual(["new.ts"]);
  });

  it("is empty when the latest task changed nothing", () => {
    expect(collectChanges([user("u1"), edit("e1", "/w/a.ts", "a", "b"), user("u2")], "/w")).toEqual(
      [],
    );
  });

  it("leaves out edits that did not go through", () => {
    const changes = collectChanges(
      [
        user(),
        edit("e1", "/w/a.ts", "a", "b", "failed"),
        edit("e2", "/w/b.ts", "a", "b", "cancelled"),
        edit("e3", "/w/c.ts", "a", "b", "pending"),
        edit("e4", "/w/d.ts", "a", "b", "completed"),
      ],
      "/w",
    );
    expect(changes.map((c) => c.label)).toEqual(["d.ts"]);
  });

  it("shows a file edited twice as one change from the start to the end", () => {
    const changes = collectChanges(
      [user(), edit("e1", "/w/a.ts", "a\n", "b\n"), edit("e2", "/w/a.ts", "b\n", "c\n")],
      "/w",
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ oldText: "a\n", newText: "c\n", added: 1, removed: 1 });
  });

  it("leaves out a file that ended up as it began", () => {
    const changes = collectChanges(
      [user(), edit("e1", "/w/a.ts", "a\n", "b\n"), edit("e2", "/w/a.ts", "b\n", "a\n")],
      "/w",
    );
    expect(changes).toEqual([]);
  });

  it("adds up the edits of a file when they do not follow on from each other, and shows the last", () => {
    const changes = collectChanges(
      [user(), edit("e1", "/w/a.ts", "x", "y"), edit("e2", "/w/a.ts", "p", "q")],
      "/w",
    );
    expect(changes[0]).toMatchObject({ oldText: "p", newText: "q", added: 2, removed: 2 });
  });

  it("keeps files in the order they were first edited", () => {
    const changes = collectChanges(
      [
        user(),
        edit("e1", "/w/b.ts", "a", "b"),
        edit("e2", "/w/a.ts", "a", "b"),
        edit("e3", "/w/b.ts", "b", "c"),
      ],
      "/w",
    );
    expect(changes.map((c) => c.label)).toEqual(["b.ts", "a.ts"]);
  });

  it("shows a path outside the working folder in full", () => {
    expect(collectChanges([user(), edit("e1", "/etc/x.conf", "a", "b")], "/w")[0]?.label).toBe(
      "/etc/x.conf",
    );
  });

  it("looks at everything when the user has not written yet", () => {
    expect(collectChanges([edit("e1", "/w/a.ts", "a", "b")], "/w")).toHaveLength(1);
  });
});

describe("totalChanges", () => {
  it("adds up the lines", () => {
    expect(
      totalChanges([
        { path: "a", label: "a", added: 2, removed: 1, oldText: "", newText: "" },
        { path: "b", label: "b", added: 3, removed: 4, oldText: "", newText: "" },
      ]),
    ).toEqual({ added: 5, removed: 5 });
  });
});

describe("unlistedFiles", () => {
  const chat = [user(), edit("e1", "/w/a.ts", "a", "b")];
  const seen = collectChanges(chat, "/w");

  it("lists what the agent reports and the chat saw no edit of", () => {
    expect(unlistedFiles(["/w/a.ts", "/w/helper.ts"], seen, chat, "/w")).toEqual([
      { path: "/w/helper.ts", label: "helper.ts" },
    ]);
  });

  it("leaves out a file the chat saw edited, even if it ended as it began", () => {
    const back = [user(), edit("e1", "/w/a.ts", "a\n", "b\n"), edit("e2", "/w/a.ts", "b\n", "a\n")];
    expect(unlistedFiles(["/w/a.ts"], collectChanges(back, "/w"), back, "/w")).toEqual([]);
  });

  it("lists each file once, in the agent's order", () => {
    expect(
      unlistedFiles(["/w/z.ts", "/w/y.ts", "/w/z.ts"], [], [user()], "/w").map((f) => f.label),
    ).toEqual(["z.ts", "y.ts"]);
  });

  it("shows a path outside the working folder in full", () => {
    expect(unlistedFiles(["/etc/x"], [], [user()], "/w")[0]?.label).toBe("/etc/x");
  });

  it("is empty when the agent made no report", () => {
    expect(unlistedFiles(null, seen, chat, "/w")).toEqual([]);
    expect(unlistedFiles([], seen, chat, "/w")).toEqual([]);
  });

  it("does not count an edit from an earlier task as one the chat saw in this one", () => {
    const two = [user("u1"), edit("e1", "/w/a.ts", "a", "b"), user("u2")];
    expect(unlistedFiles(["/w/a.ts"], [], two, "/w").map((f) => f.label)).toEqual(["a.ts"]);
  });
});
