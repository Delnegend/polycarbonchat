import { describe, expect, it } from "vite-plus/test";

import { isGithubLink } from "./github-link";

describe("isGithubLink", () => {
  it("is true for GitHub's own addresses, whatever comes after the host", () => {
    for (const href of [
      "https://github.com/Delnegend/polycarbonchat",
      "https://github.com/org/repo/pull/12#issuecomment-1",
      "https://github.com/org/repo/actions/runs/123?pr=4",
      "http://github.com/org/repo",
      "https://www.github.com/org",
      "https://gist.github.com/someone/abc123",
      "HTTPS://GitHub.com/Org/Repo",
      "https://github.com:443/org/repo",
      "https://github.com",
    ]) {
      expect(isGithubLink(href), href).toBe(true);
    }
  });

  it("is false for addresses that only look like GitHub's", () => {
    for (const href of [
      "https://github.com.evil.example/org/repo",
      "https://evilgithub.com/org/repo",
      "https://notgithub.com/",
      "https://github.com@evil.example/org",
      "https://evil.example/github.com/org/repo",
      "https://evil.example/?next=https://github.com/org",
      "https://raw.githubusercontent.com/org/repo/main/a.txt",
      "https://github.io/",
      "https://org.github.io/repo",
      "https://api.github.com/repos/org/repo",
    ]) {
      expect(isGithubLink(href), href).toBe(false);
    }
  });

  it("is false for anything that is not a web address, and for nothing at all", () => {
    for (const href of [
      "mailto:someone@github.com",
      "file:///github.com/a.ts",
      "javascript:alert('github.com')",
      "github.com/org/repo",
      "src/github.com.ts",
      "#github.com",
      "",
      "not a url at all",
    ]) {
      expect(isGithubLink(href), href).toBe(false);
    }
    expect(isGithubLink(undefined)).toBe(false);
  });
});
