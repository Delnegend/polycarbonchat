import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  CHAT_ID,
  TAIL_BYTES,
  claudeDir,
  findTranscript,
  readRecap,
  readTail,
} from "./claude-recap";
import { claude } from "./claude";

const ID = "9e0726c5-db1a-4001-93a9-fd69b8467400";
const line = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: "system",
    subtype: "away_summary",
    content: "Goal: ship it.",
    uuid: "r1",
    timestamp: "2026-12-04T19:40:08.148Z",
    isSidechain: false,
    ...over,
  });
const filler = (n: number) =>
  Array.from({ length: n }, (_, i) => JSON.stringify({ type: "user", i }));

/** A Claude folder with chats in it: `{ folder: { id: [lines] } }`. */
function claudeFolder(chats: Record<string, Record<string, string[]>>) {
  const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-claude-"));
  for (const [folder, files] of Object.entries(chats)) {
    mkdirSync(join(dir, "projects", folder), { recursive: true });
    for (const [id, lines] of Object.entries(files)) {
      writeFileSync(join(dir, "projects", folder, `${id}.jsonl`), `${lines.join("\n")}\n`);
    }
  }
  return dir;
}
const config = (dir: string) => ({ env: { CLAUDE_CONFIG_DIR: dir } });

describe("claudeDir", () => {
  it("is the folder the agent's settings name, else ~/.claude", () => {
    expect(claudeDir({ env: { CLAUDE_CONFIG_DIR: "/x" } }, "/home/me")).toBe("/x");
    const saved = process.env.CLAUDE_CONFIG_DIR;
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      expect(claudeDir({}, "/home/me")).toBe("/home/me/.claude");
    } finally {
      if (saved !== undefined) process.env.CLAUDE_CONFIG_DIR = saved;
    }
  });
});

describe("findTranscript", () => {
  it("finds a chat in whichever folder holds it", async () => {
    const dir = claudeFolder({ "-a-b": { other: [] }, "-c-d": { [ID]: [line()] } });
    expect(await findTranscript(dir, ID)).toBe(join(dir, "projects", "-c-d", `${ID}.jsonl`));
  });

  it("is null for a chat that is not there, and for a folder that is not there", async () => {
    expect(await findTranscript(claudeFolder({ "-a": {} }), ID)).toBeNull();
    expect(await findTranscript(join(tmpdir(), "polycarbonchat-nothing-here"), ID)).toBeNull();
  });

  it("never turns anything but a chat id into a path", async () => {
    const dir = claudeFolder({ "-a": { [ID]: [line()] } });
    for (const bad of [
      "../x",
      `../projects/-a/${ID}`,
      "",
      "a/b",
      `${ID}/..`,
      `${ID}.jsonl`,
      "x".repeat(36),
    ]) {
      expect(await findTranscript(dir, bad)).toBeNull();
    }
    expect(CHAT_ID.test(ID)).toBe(true);
  });

  it("cannot be led out of its folder by an id that is a path to another chat's file", async () => {
    // These files really exist, so only the check on the id keeps them from being found.
    const dir = claudeFolder({ "-a": { secret: [line()] }, "-b": {} });
    expect(await findTranscript(dir, "../-a/secret")).toBeNull();
    expect(await findTranscript(dir, "..\\-a\\secret")).toBeNull();
    expect(await findTranscript(dir, join(dir, "projects", "-a", "secret"))).toBeNull();
  });

  it("does not follow a folder that is not a file (a folder named like a chat)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "polycarbonchat-claude-"));
    mkdirSync(join(dir, "projects", "-a", `${ID}.jsonl`), { recursive: true });
    expect(await findTranscript(dir, ID)).toBeNull();
  });
});

describe("readTail", () => {
  it("reads a small file whole", async () => {
    const dir = claudeFolder({ "-a": { [ID]: ["one", "two"] } });
    expect(await readTail(join(dir, "projects", "-a", `${ID}.jsonl`))).toBe("one\ntwo\n");
  });

  it("reads only the end of a big file, from the start of a line", async () => {
    const dir = claudeFolder({ "-a": { [ID]: ["first-line", "second-line", "third-line"] } });
    const file = join(dir, "projects", "-a", `${ID}.jsonl`);
    const tail = await readTail(file, 14);
    expect(tail).toBe("third-line\n");
    expect(await readTail(file, 5)).toBe("");
  });

  it("reads a line that begins exactly at the limit", async () => {
    const dir = claudeFolder({ "-a": { [ID]: ["aaaa", "bbbb"] } });
    const file = join(dir, "projects", "-a", `${ID}.jsonl`);
    expect(await readTail(file, 5)).toBe("bbbb\n");
  });

  it("keeps text with characters of more than one byte whole", async () => {
    const dir = claudeFolder({ "-a": { [ID]: ["đăng nhập 🚀", "tail"] } });
    const file = join(dir, "projects", "-a", `${ID}.jsonl`);
    expect(await readTail(file, 6)).toBe("tail\n");
    expect(await readTail(file)).toBe("đăng nhập 🚀\ntail\n");
  });

  it("reads an empty file", async () => {
    const dir = claudeFolder({ "-a": { [ID]: [] } });
    expect(await readTail(join(dir, "projects", "-a", `${ID}.jsonl`))).toBe("\n");
  });
});

describe("readRecap", () => {
  it("gives the last recap of the chat", async () => {
    const dir = claudeFolder({
      "-a": {
        [ID]: [
          line({ uuid: "r1", content: "old" }),
          ...filler(3),
          line({ uuid: "r2", content: "new" }),
          ...filler(2),
        ],
      },
    });
    const { recap, formatChanged } = await readRecap(config(dir), ID);
    expect(recap).toMatchObject({ id: "r2", text: "new" });
    expect(formatChanged).toBe(false);
  });

  it("has none for a chat that never had one", async () => {
    const dir = claudeFolder({ "-a": { [ID]: filler(5) } });
    expect(await readRecap(config(dir), ID)).toEqual({ recap: null, formatChanged: false });
  });

  it("has none for a chat that has no file, or a folder with no Claude in it", async () => {
    expect(await readRecap(config(claudeFolder({})), ID)).toEqual({
      recap: null,
      formatChanged: false,
    });
    expect(await readRecap(config("/no/such/folder"), ID)).toEqual({
      recap: null,
      formatChanged: false,
    });
  });

  it("says when recaps are there but not in the shape known", async () => {
    const dir = claudeFolder({
      "-a": { [ID]: [line({ content: { now: "an object" } }), ...filler(2)] },
    });
    expect(await readRecap(config(dir), ID)).toEqual({ recap: null, formatChanged: true });
  });

  it("does not look further back than the end of the file, however far back the recap is", async () => {
    const padding = "x".repeat(1024 * 1024);
    const many = Array.from({ length: Math.ceil((TAIL_BYTES * 1.2) / padding.length) }, () =>
      JSON.stringify({ type: "user", t: padding }),
    );
    const dir = claudeFolder({ "-a": { [ID]: [line({ content: "ancient" }), ...many] } });
    expect((await readRecap(config(dir), ID)).recap).toBeNull();
  });

  it("finds a recap in the last part of a file that is bigger than the limit", async () => {
    const padding = "x".repeat(1024 * 1024);
    const many = Array.from({ length: Math.ceil((TAIL_BYTES * 1.2) / padding.length) }, () =>
      JSON.stringify({ type: "user", t: padding }),
    );
    const dir = claudeFolder({
      "-a": { [ID]: [...many, line({ content: "recent" }), JSON.stringify({ type: "user" })] },
    });
    expect((await readRecap(config(dir), ID)).recap?.text).toBe("recent");
  });

  it("never fails: an unreadable file is a chat with no recap", async () => {
    const dir = claudeFolder({ "-a": {} });
    // A link that leads nowhere is listed in the folder but cannot be read.
    symlinkSync("/no/such/target", join(dir, "projects", "-a", `${ID}.jsonl`));
    await expect(readRecap(config(dir), ID)).resolves.toEqual({
      recap: null,
      formatChanged: false,
    });
  });

  it("is what the Claude harness offers", async () => {
    const dir = claudeFolder({ "-a": { [ID]: [line({ content: "via harness" })] } });
    const read = await claude.recap!(
      { config: { id: "claude", command: "x", ...config(dir) } },
      ID,
    );
    expect(read.recap?.text).toBe("via harness");
  });
});

// A check against what Claude Code really writes, so that a change in its files is noticed here and not by a user. It
// reads the chats on this computer (read only), and does nothing where there are none, such as in CI.
describe("Claude Code's real files", () => {
  it("still have recaps this reads, in every chat that has some", async () => {
    const { readdirSync, existsSync } = await import("node:fs");
    const projects = join(claudeDir({}), "projects");
    if (!existsSync(projects)) return;
    let checked = 0;
    for (const folder of readdirSync(projects)) {
      for (const name of readdirSync(join(projects, folder))) {
        if (!name.endsWith(".jsonl") || !CHAT_ID.test(name.slice(0, -6))) continue;
        const read = await readRecap({}, name.slice(0, -6));
        // Recaps that are there but cannot be read are exactly what this guards against.
        expect(read.formatChanged, `${folder}/${name}`).toBe(false);
        if (read.recap) {
          checked++;
          expect(read.recap.text.length).toBeGreaterThan(0);
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(0);
  });
});
