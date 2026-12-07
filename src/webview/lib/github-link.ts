/** The addresses that are GitHub itself: the site, and its gists. Not `githubusercontent.com`, not lookalikes. */
const GITHUB_HOSTS = new Set(["github.com", "www.github.com", "gist.github.com"]);

/**
 * Whether a link goes to GitHub, so the chat can put the GitHub mark in front of it. The address is read the way a
 * browser reads it, so `https://github.com.evil.example/`, `https://evilgithub.com/` and
 * `https://github.com@evil.example/` (whose real host is `evil.example`) are not GitHub. Only web addresses count.
 */
export function isGithubLink(href: string | undefined): boolean {
  if (!href) return false;
  try {
    const url = new URL(href);
    return (
      (url.protocol === "https:" || url.protocol === "http:") && GITHUB_HOSTS.has(url.hostname)
    );
  } catch {
    return false;
  }
}
