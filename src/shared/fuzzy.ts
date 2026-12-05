/** Scores how well `query` matches `candidate` as an in-order subsequence; higher is better, -1 means no match. */
export function fuzzyScore(query: string, candidate: string): number {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  const base = c.lastIndexOf("/") + 1;
  let score = 0;
  let from = 0;
  let previous = -2;
  for (const ch of q) {
    const at = c.indexOf(ch, from);
    if (at < 0) return -1;
    score += at === previous + 1 ? 6 : 1;
    if (at >= base) score += 2;
    if (at === 0 || "/-_. ".includes(c[at - 1] ?? "")) score += 4;
    previous = at;
    from = at + 1;
  }
  if (c.slice(base).startsWith(q)) score += 30;
  return score - candidate.length * 0.05;
}

/** The best `limit` files for `query`, best first. `display` gives the path that is matched against. */
export function rankFiles(
  files: readonly string[],
  query: string,
  display: (file: string) => string,
  limit: number,
): string[] {
  return files
    .map((file) => ({ file, score: fuzzyScore(query, display(file)) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.file);
}
