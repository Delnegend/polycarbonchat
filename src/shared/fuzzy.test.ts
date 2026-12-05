import { describe, expect, it } from "vite-plus/test";

import { fuzzyScore, rankFiles } from "./fuzzy";

const files = [
  "src/users/table.ts",
  "src/users/index.ts",
  "src/billing/invoice.ts",
  "docs/users.md",
  "README.md",
  "package.json",
];
const same = (file: string) => file;

describe("rankFiles", () => {
  it("puts the best match first and leaves out files that do not match", () => {
    const ranked = rankFiles(files, "users", same, 10);
    expect(ranked).not.toContain("README.md");
    expect(ranked).not.toContain("package.json");
    expect(ranked[0]).toMatch(/users/);
  });

  it("returns at most the limit", () => {
    expect(rankFiles(files, "s", same, 2)).toHaveLength(2);
  });

  it("matches what is shown, not the full path", () => {
    const shown = (file: string) => file.replace("/home/dev/", "");
    expect(rankFiles(["/home/dev/src/a.ts", "/home/dev/src/b.ts"], "dev", shown, 5)).toEqual([]);
  });

  it("ranks exactly as scoring each file one by one would", () => {
    const many = Array.from(
      { length: 500 },
      (_, i) => `dir${i % 17}/sub${i % 5}/file${i}.${i % 2 ? "ts" : "md"}`,
    );
    for (const query of ["f", "dir3", "sub2f", "ts", "zz"]) {
      const expected = many
        .map((file) => ({ file, score: fuzzyScore(query, file) }))
        .filter((entry) => entry.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 30)
        .map((entry) => entry.file);
      expect(rankFiles(many, query, same, 30)).toEqual(expected);
    }
  });
});
