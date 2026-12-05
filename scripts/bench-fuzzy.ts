/**
 * Measures how long one `@` file search takes to score a workspace of N files. The scoring runs on the extension
 * host, which every other extension shares, so a slow one is felt as a laggy editor. Run it with
 * `bun scripts/bench-fuzzy.ts`.
 */
import { rankFiles } from "../src/shared/fuzzy";

function paths(count: number): string[] {
  const areas = ["src", "packages", "apps", "libs", "tools", "docs", "test"];
  const parts = [
    "api",
    "users",
    "billing",
    "components",
    "hooks",
    "lib",
    "utils",
    "store",
    "views",
    "models",
    "auth",
  ];
  const exts = ["ts", "tsx", "js", "json", "md", "css", "py", "rs"];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const a = areas[i % areas.length]!;
    const b = parts[(i * 7) % parts.length]!;
    const c = parts[(i * 13 + 3) % parts.length]!;
    out.push(
      `/home/dev/project/${a}/${b}/${c}/file-${i.toString(36)}-${parts[i % parts.length]}.${exts[i % exts.length]}`,
    );
  }
  return out;
}

const queries = ["usr", "billtbl", "components", "xyzzy"];
for (const count of [10_000, 50_000]) {
  const list = paths(count);
  const display = (file: string) => file.slice("/home/dev/project/".length);
  rankFiles(list, "warm", display, 30); // warm up
  const runs = 20;
  const t = performance.now();
  for (let i = 0; i < runs; i++) for (const q of queries) rankFiles(list, q, display, 30);
  const ms = (performance.now() - t) / (runs * queries.length);
  console.log(`${String(count).padStart(6)} files: ${ms.toFixed(1)} ms per search`);
}
