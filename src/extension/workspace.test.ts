import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const settings: Record<string, unknown> = {};
const findFiles =
  vi.fn<(glob: string, exclude: string, max: number) => Promise<{ fsPath: string }[]>>();

/** The files open in editor tabs, which the tests set. */
const openTabs: string[] = [];

/** The files that exist on disk, which the tests set. */
const onDisk = new Set<string>();

vi.mock("vscode", () => {
  class TabInputText {
    constructor(readonly uri: { scheme: string; fsPath: string }) {}
  }
  return {
    workspace: {
      workspaceFolders: [{ uri: { fsPath: "/w" } }],
      getConfiguration: () => ({ get: (key: string) => settings[key] }),
      findFiles: (glob: string, exclude: string, max: number) => findFiles(glob, exclude, max),
      fs: {
        stat: async (uri: { fsPath: string }) => {
          if (!onDisk.has(uri.fsPath)) throw new Error("not found");
          return {};
        },
      },
    },
    Uri: { file: (fsPath: string) => ({ fsPath }) },
    window: {
      tabGroups: {
        get all() {
          return [
            {
              tabs: openTabs.map((fsPath) => ({
                input: new TabInputText({ scheme: "file", fsPath }),
              })),
            },
          ];
        },
      },
    },
    TabInputText,
  };
});

const { FileIndex, excludeGlob, filesEndingWith, resolveFile } = await import("./workspace");

const uris = (...paths: string[]) => paths.map((fsPath) => ({ fsPath }));
const paths = (hits: { path: string }[] | null) => hits?.map((h) => h.path);

/** A promise that is settled by hand, to hold a scan open while searches are made. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("excludeGlob", () => {
  it("always skips the usual build folders", () => {
    const glob = excludeGlob();
    for (const folder of ["node_modules", ".git", "dist", "target", ".venv"]) {
      expect(glob).toContain(`**/${folder}/**`);
    }
  });

  it("also skips what the user hides in their settings", () => {
    const glob = excludeGlob({ "**/.DS_Store": true, "**/secret": true }, { "**/*.log": true });
    expect(glob).toContain("**/.DS_Store");
    expect(glob).toContain("**/secret");
    expect(glob).toContain("**/*.log");
  });

  it("leaves out entries that are off, conditional, or cannot sit in a list", () => {
    const glob = excludeGlob({
      "**/off": false,
      "**/conditional": { when: "$(basename).ts" },
      "**/*.{js,map}": true,
      "a,b": true,
    });
    expect(glob).not.toContain("off");
    expect(glob).not.toContain("conditional");
    expect(glob).not.toContain("{js,map}");
    expect(glob).not.toContain("a,b");
  });

  it("is a single glob in braces", () => {
    expect(excludeGlob({ "**/x": true })).toMatch(/^\{.*\}$/);
  });
});

describe("FileIndex", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    findFiles.mockReset();
    openTabs.length = 0;
    for (const key of Object.keys(settings)) delete settings[key];
  });
  afterEach(() => vi.useRealTimers());

  it("scans once for any number of searches made while it runs", async () => {
    const scan = deferred<{ fsPath: string }[]>();
    findFiles.mockReturnValue(scan.promise);
    const index = new FileIndex();
    const searches = [index.search("a"), index.search("b"), index.search("c")];
    scan.resolve(uris("/w/a.ts", "/w/b.ts", "/w/c.ts"));
    await Promise.all(searches);
    expect(findFiles).toHaveBeenCalledTimes(1);
  });

  it("scans with the user's excludes and a generous limit", async () => {
    settings["files.exclude"] = { "**/.DS_Store": true };
    settings["search.exclude"] = { "**/*.log": true };
    findFiles.mockResolvedValue(uris("/w/a.ts"));
    await new FileIndex().search("a");
    const [glob, exclude, max] = findFiles.mock.calls[0]!;
    expect(glob).toBe("**/*");
    expect(exclude).toContain("**/.DS_Store");
    expect(exclude).toContain("**/*.log");
    expect(exclude).toContain("**/node_modules/**");
    expect(max).toBe(50_000);
  });

  it("ranks the best matches first, showing paths relative to the workspace", async () => {
    findFiles.mockResolvedValue(uris("/w/src/other.ts", "/w/src/users.ts", "/w/docs/readme.md"));
    const hits = await new FileIndex().search("users");
    expect(paths(hits)).toEqual(["/w/src/users.ts"]);
    expect(hits?.[0]).toMatchObject({ name: "users.ts", dir: "src" });
  });

  it("does not scan again while the list is fresh", async () => {
    findFiles.mockResolvedValue(uris("/w/a.ts"));
    const index = new FileIndex();
    await index.search("a");
    vi.setSystemTime(Date.now() + 10_000);
    await index.search("a");
    expect(findFiles).toHaveBeenCalledTimes(1);
  });

  it("answers from the old list at once when it is stale, and refreshes in the background", async () => {
    findFiles.mockResolvedValueOnce(uris("/w/old.ts"));
    const index = new FileIndex();
    await index.search("old");

    // The next scan never finishes, as on a huge workspace. A search must not wait for it.
    const slow = deferred<{ fsPath: string }[]>();
    findFiles.mockReturnValueOnce(slow.promise);
    vi.setSystemTime(Date.now() + 60_000);
    const hits = await index.search("old");
    expect(paths(hits)).toEqual(["/w/old.ts"]);
    expect(findFiles).toHaveBeenCalledTimes(2);

    // When the scan does finish, the next search sees the new files.
    slow.resolve(uris("/w/old.ts", "/w/new.ts"));
    await vi.waitFor(async () => expect(paths(await index.search("new"))).toEqual(["/w/new.ts"]));
  });

  it("does not start a second background scan while one is running", async () => {
    findFiles.mockResolvedValueOnce(uris("/w/a.ts"));
    const index = new FileIndex();
    await index.search("a");
    findFiles.mockReturnValue(deferred<{ fsPath: string }[]>().promise);
    vi.setSystemTime(Date.now() + 60_000);
    await index.search("a");
    await index.search("a");
    await index.search("a");
    expect(findFiles).toHaveBeenCalledTimes(2);
  });

  it("drops the answer to a search that a newer one has replaced", async () => {
    const scan = deferred<{ fsPath: string }[]>();
    findFiles.mockReturnValue(scan.promise);
    const index = new FileIndex();
    const older = index.search("a");
    const newer = index.search("ab");
    scan.resolve(uris("/w/a.ts", "/w/ab.ts"));
    expect(await older).toBeNull();
    expect(paths(await newer)).toContain("/w/ab.ts");
  });

  describe("before anything is typed (a bare @)", () => {
    const workspace = uris(
      "/w/src/deep/nested/file.ts",
      "/w/src/app.ts",
      "/w/README.md",
      "/w/package.json",
      "/w/docs/guide.md",
    );

    it("offers the workspace's top files when no tab is open, instead of nothing", async () => {
      findFiles.mockResolvedValue(workspace);
      const hits = await new FileIndex().search("");
      // Fewest folders first, then by name; the deepest file last.
      expect(paths(hits)).toEqual([
        "/w/package.json",
        "/w/README.md",
        "/w/docs/guide.md",
        "/w/src/app.ts",
        "/w/src/deep/nested/file.ts",
      ]);
      expect(hits?.some((h) => h.open)).toBe(false);
      expect(hits?.[2]).toMatchObject({ name: "guide.md", dir: "docs" });
    });

    it("offers the open tabs first, marked as open, then tops up from the workspace", async () => {
      openTabs.push("/w/src/app.ts");
      findFiles.mockResolvedValue(workspace);
      const index = new FileIndex();
      await index.search("x"); // a scan has happened by now, as it does in use
      const hits = await index.search("  ");
      expect(paths(hits)?.[0]).toBe("/w/src/app.ts");
      expect(hits?.[0]?.open).toBe(true);
      // The open file is not listed twice.
      expect(paths(hits)?.filter((p) => p === "/w/src/app.ts")).toHaveLength(1);
      expect(hits?.slice(1).every((h) => !h.open)).toBe(true);
      expect(hits).toHaveLength(5);
    });

    it("shows the open tabs without waiting for the first scan when there are some", async () => {
      openTabs.push("/w/src/app.ts");
      const scan = deferred<{ fsPath: string }[]>();
      findFiles.mockReturnValue(scan.promise);
      const hits = await new FileIndex().search("");
      expect(paths(hits)).toEqual(["/w/src/app.ts"]);
      expect(findFiles).toHaveBeenCalledTimes(1); // started, for next time
      scan.resolve(workspace);
    });

    it("lists only the open tabs when there are enough of them", async () => {
      for (let i = 0; i < 12; i++) openTabs.push(`/w/open${i}.ts`);
      findFiles.mockResolvedValue(workspace);
      const hits = await new FileIndex().search("");
      expect(hits).toHaveLength(12);
      expect(hits?.every((h) => h.open)).toBe(true);
      expect(findFiles).not.toHaveBeenCalled();
    });

    it("offers just the tabs, and does not fail, when the scan fails", async () => {
      openTabs.push("/w/a.ts");
      findFiles.mockRejectedValue(new Error("boom"));
      const index = new FileIndex();
      expect(paths(await index.search(""))).toEqual(["/w/a.ts"]);
      openTabs.length = 0;
      await expect(index.search("")).resolves.toEqual([]);
    });

    it("drops the answer when a newer search has started", async () => {
      const scan = deferred<{ fsPath: string }[]>();
      findFiles.mockReturnValue(scan.promise);
      const index = new FileIndex();
      const older = index.search("");
      const newer = index.search("pack");
      scan.resolve(workspace);
      expect(await older).toBeNull();
      expect(paths(await newer)).toContain("/w/package.json");
    });

    it("does not scan again for each @ while the list is fresh", async () => {
      findFiles.mockResolvedValue(workspace);
      const index = new FileIndex();
      await index.search("");
      await index.search("");
      expect(findFiles).toHaveBeenCalledTimes(1);
    });
  });

  it("tries again after a scan fails", async () => {
    findFiles.mockRejectedValueOnce(new Error("boom"));
    const index = new FileIndex();
    await expect(index.search("a")).rejects.toThrow("boom");
    findFiles.mockResolvedValueOnce(uris("/w/a.ts"));
    expect(paths(await index.search("a"))).toEqual(["/w/a.ts"]);
  });
});

describe("filesEndingWith", () => {
  const files = [
    "/w/src/webview/components/chat/mcp-form.tsx",
    "/w/src/webview/components/chat/agent-form.tsx",
    "/w/docs/mcp-form.tsx",
    "/w/form.tsx",
  ];

  it("matches whole folder and file names, nearest the top first", () => {
    expect(filesEndingWith(files, "mcp-form.tsx")).toEqual([
      "/w/docs/mcp-form.tsx",
      "/w/src/webview/components/chat/mcp-form.tsx",
    ]);
    expect(filesEndingWith(files, "form.tsx")).toEqual(["/w/form.tsx"]);
    expect(filesEndingWith(files, "chat/mcp-form.tsx")).toEqual([
      "/w/src/webview/components/chat/mcp-form.tsx",
    ]);
  });

  it("ignores a leading ./ or /, and the kind of slash", () => {
    expect(filesEndingWith(files, "./form.tsx")).toEqual(["/w/form.tsx"]);
    expect(filesEndingWith(["C:\\w\\src\\a.ts"], "src\\a.ts")).toEqual(["C:\\w\\src\\a.ts"]);
    expect(filesEndingWith(files, "")).toEqual([]);
  });
});

describe("resolveFile", () => {
  beforeEach(() => {
    settings["files.exclude"] = undefined;
    findFiles.mockReset();
    onDisk.clear();
  });

  it("keeps a path that exists, without searching", async () => {
    onDisk.add("/w/src/a.ts");
    expect(await resolveFile("/w/src/a.ts", new FileIndex())).toEqual(["/w/src/a.ts"]);
    expect(findFiles).not.toHaveBeenCalled();
  });

  it("finds the one file a bare name or a partial path means", async () => {
    findFiles.mockResolvedValue(uris("/w/src/deep/settings-form.tsx", "/w/src/other.ts"));
    expect(await resolveFile("/w/settings-form.tsx", new FileIndex())).toEqual([
      "/w/src/deep/settings-form.tsx",
    ]);
    expect(await resolveFile("/w/deep/settings-form.tsx", new FileIndex())).toEqual([
      "/w/src/deep/settings-form.tsx",
    ]);
  });

  it("returns every match, nearest the top first, so the user can choose", async () => {
    findFiles.mockResolvedValue(uris("/w/a/b/x.ts", "/w/x.ts", "/w/c/x.ts"));
    expect(await resolveFile("/w/x.ts", new FileIndex())).toEqual([
      "/w/x.ts",
      "/w/c/x.ts",
      "/w/a/b/x.ts",
    ]);
    // A path with folders only matches files that really end with them.
    expect(await resolveFile("/w/src/x.ts", new FileIndex())).toEqual([]);
  });

  it("finds a file written after the list was gathered", async () => {
    const index = new FileIndex();
    findFiles.mockResolvedValueOnce(uris("/w/old.ts"));
    expect(await index.search("old")).not.toBeNull();
    findFiles.mockResolvedValueOnce(uris("/w/old.ts", "/w/new/fresh.ts"));
    expect(await resolveFile("/w/fresh.ts", index)).toEqual(["/w/new/fresh.ts"]);
  });

  it("does not guess for a path outside the workspace, or for nothing found", async () => {
    findFiles.mockResolvedValue(uris("/w/x.ts"));
    expect(await resolveFile("/elsewhere/x.ts", new FileIndex())).toEqual([]);
    expect(await resolveFile("/w/missing.ts", new FileIndex())).toEqual([]);
  });
});
