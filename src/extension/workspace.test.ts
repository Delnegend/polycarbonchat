import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const settings: Record<string, unknown> = {};
const findFiles =
  vi.fn<(glob: string, exclude: string, max: number) => Promise<{ fsPath: string }[]>>();

vi.mock("vscode", () => ({
  workspace: {
    workspaceFolders: [{ uri: { fsPath: "/w" } }],
    getConfiguration: () => ({ get: (key: string) => settings[key] }),
    findFiles: (glob: string, exclude: string, max: number) => findFiles(glob, exclude, max),
  },
  window: { tabGroups: { all: [] } },
  TabInputText: class {},
}));

const { FileIndex, excludeGlob } = await import("./workspace");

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

  it("lists nothing to scan for when the query is empty", async () => {
    const hits = await new FileIndex().search("   ");
    expect(hits).toEqual([]);
    expect(findFiles).not.toHaveBeenCalled();
  });

  it("tries again after a scan fails", async () => {
    findFiles.mockRejectedValueOnce(new Error("boom"));
    const index = new FileIndex();
    await expect(index.search("a")).rejects.toThrow("boom");
    findFiles.mockResolvedValueOnce(uris("/w/a.ts"));
    expect(paths(await index.search("a"))).toEqual(["/w/a.ts"]);
  });
});
