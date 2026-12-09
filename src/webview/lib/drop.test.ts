import { describe, expect, it } from "vitest";

import { droppedFiles, uriListOf } from "./drop";

describe("droppedFiles", () => {
  it("reads a file address", () => {
    expect(droppedFiles("file:///home/me/app/src/main.ts")).toEqual([
      { path: "/home/me/app/src/main.ts", name: "main.ts" },
    ]);
  });

  it("reads several, one per line, either line ending", () => {
    expect(droppedFiles("file:///a/one.ts\r\nfile:///a/two.ts\nfile:///a/three.ts")).toHaveLength(
      3,
    );
  });

  it("decodes spaces and other characters in the name", () => {
    expect(droppedFiles("file:///a/my%20file%20%281%29.txt")).toEqual([
      { path: "/a/my file (1).txt", name: "my file (1).txt" },
    ]);
  });

  it("reads a Windows path", () => {
    expect(droppedFiles("file:///c%3A/Users/me/a.ts")[0]?.path).toBe("c:/Users/me/a.ts");
  });

  it("takes the path of a file on another machine", () => {
    expect(droppedFiles("vscode-remote://ssh-remote%2Bbox/home/me/app/a.ts")).toEqual([
      { path: "/home/me/app/a.ts", name: "a.ts" },
    ]);
  });

  it("leaves out comments, blank lines and addresses that are not files", () => {
    expect(
      droppedFiles("# a comment\n\nhttps://example.com/a.ts\nfile:///a/b.ts\njavascript:alert(1)"),
    ).toEqual([{ path: "/a/b.ts", name: "b.ts" }]);
  });

  it("lists a file once however many times it is dropped", () => {
    expect(droppedFiles("file:///a/b.ts\nfile:///a/b.ts")).toHaveLength(1);
  });

  it("names a folder by its last part, with or without a closing slash", () => {
    expect(droppedFiles("file:///a/src/")[0]?.name).toBe("src");
  });

  it("returns nothing for nothing", () => {
    expect(droppedFiles("")).toEqual([]);
  });
});

describe("uriListOf", () => {
  const reading = (data: Record<string, string>) => (type: string) => data[type] ?? "";

  it("takes the standard list when there is one", () => {
    expect(
      uriListOf(reading({ "text/uri-list": "file:///a", resourceurls: '["file:///b"]' })),
    ).toBe("file:///a");
  });

  it("falls back to the list the Explorer adds", () => {
    expect(uriListOf(reading({ resourceurls: '["file:///a","file:///b"]' }))).toBe(
      "file:///a\nfile:///b",
    );
  });

  it("is empty for a drag with neither, or with a list that is not one", () => {
    expect(uriListOf(reading({}))).toBe("");
    expect(uriListOf(reading({ resourceurls: "not json" }))).toBe("");
    expect(uriListOf(reading({ resourceurls: '{"a":1}' }))).toBe("");
    expect(uriListOf(reading({ resourceurls: "[1,null]" }))).toBe("");
  });

  it("ignores a standard list that is only blank", () => {
    expect(uriListOf(reading({ "text/uri-list": "  \n", resourceurls: '["file:///a"]' }))).toBe(
      "file:///a",
    );
  });
});
