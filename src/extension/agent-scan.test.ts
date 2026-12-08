import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { findPrograms, installFolders } from "./agent-scan";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-scan-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function program(folder: string, name: string, mode = 0o755) {
  await mkdir(join(root, folder), { recursive: true });
  const file = join(root, folder, name);
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, mode);
}

const path = (...folders: string[]) => folders.map((f) => join(root, f)).join(delimiter);

describe("findPrograms", () => {
  it("finds a program in any folder of the PATH, and only the ones asked for", async () => {
    await program("a", "goose");
    await program("b", "gemini");
    await program("b", "unrelated");
    const found = await findPrograms(["goose", "gemini", "cline"], {
      env: { PATH: path("a", "b") },
      platform: "linux",
      extra: [],
    });
    expect([...found.keys()].sort()).toEqual(["gemini", "goose"]);
  });

  it("does not count a file that cannot be run", async () => {
    await program("a", "goose", 0o644);
    expect([
      ...(await findPrograms(["goose"], { env: { PATH: path("a") }, platform: "linux" })),
    ]).toEqual([]);
  });

  it("does not count a folder with the program's name", async () => {
    await mkdir(join(root, "a", "goose"), { recursive: true });
    expect([
      ...(await findPrograms(["goose"], { env: { PATH: path("a") }, platform: "linux" })),
    ]).toEqual([]);
  });

  it("copes with folders that do not exist, empty entries and a missing PATH", async () => {
    await program("a", "goose");
    const env = { PATH: [join(root, "nope"), "", path("a")].join(delimiter) };
    expect([
      ...(await findPrograms(["goose"], { env, platform: "linux", extra: [] })).keys(),
    ]).toEqual(["goose"]);
    expect([
      ...(await findPrograms(["goose"], { env: {}, platform: "linux", extra: [] })).keys(),
    ]).toEqual([]);
  });

  it("finds nothing for no names", async () => {
    expect((await findPrograms([], { env: { PATH: path("a") }, extra: [] })).size).toBe(0);
  });

  describe("on Windows", () => {
    // (The folder here is on Linux, which cares about capitals; Windows does not.)
    it("adds the program endings, and reads the PATH however it is spelled", async () => {
      await program("a", "gemini.CMD", 0o644);
      await program("a", "goose.EXE", 0o644);
      const env = { Path: path("a"), PATHEXT: ".COM;.EXE;.BAT;.CMD" };
      const found = await findPrograms(["gemini", "goose", "cline"], {
        env,
        platform: "win32",
        extra: [],
      });
      expect([...found.keys()].sort()).toEqual(["gemini", "goose"]);
    });
  });

  describe("in the usual install folders", () => {
    it("finds a program the PATH does not reach, and says it needs its full path", async () => {
      await program("home/.local/bin", "goose");
      const found = await findPrograms(["goose"], {
        env: { PATH: path("a") },
        platform: "linux",
        extra: [join(root, "home/.local/bin")],
      });
      expect(found.get("goose")).toEqual({
        path: join(root, "home/.local/bin", "goose"),
        onPath: false,
      });
    });

    it("prefers the PATH, so a program on both is started by its bare name", async () => {
      await program("a", "goose");
      await program("home/.local/bin", "goose");
      const found = await findPrograms(["goose"], {
        env: { PATH: path("a") },
        platform: "linux",
        extra: [join(root, "home/.local/bin")],
      });
      expect(found.get("goose")).toEqual({ path: join(root, "a", "goose"), onPath: true });
    });

    it("counts an install folder that is also on the PATH as on the PATH", async () => {
      await program("a", "goose");
      const found = await findPrograms(["goose"], {
        env: { PATH: path("a") },
        platform: "linux",
        extra: [join(root, "a")],
      });
      expect(found.get("goose")?.onPath).toBe(true);
    });

    it("ignores an install folder that does not exist", async () => {
      const found = await findPrograms(["goose"], {
        env: { PATH: "" },
        platform: "linux",
        extra: [join(root, "nope")],
      });
      expect(found.size).toBe(0);
    });
  });
});

describe("installFolders", () => {
  it("lists folders under the home folder and the usual system ones, and nothing like /usr/bin", () => {
    const folders = installFolders("linux", {}, "/home/me");
    expect(folders).toEqual(
      expect.arrayContaining(["/home/me/.local/bin", "/home/me/.bun/bin", "/usr/local/bin"]),
    );
    expect(folders).not.toContain("/usr/bin");
    expect(folders).not.toContain("/bin");
    expect(new Set(folders).size).toBe(folders.length);
  });

  it("uses Windows folders on Windows", () => {
    const folders = installFolders(
      "win32",
      { APPDATA: "C:\\Users\\me\\AppData\\Roaming" },
      "C:\\Users\\me",
    );
    expect(folders).toContain("C:\\Users\\me\\AppData\\Roaming\\npm");
    expect(folders).toContain("C:\\Users\\me\\.bun\\bin");
    expect(folders.every((f) => !f.startsWith("/"))).toBe(true);
  });
});
