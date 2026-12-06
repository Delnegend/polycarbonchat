/**
 * Draws the extension's icon for the Marketplace (`media/icon.png`) from the master drawing in `design/logo`.
 * The Marketplace takes a PNG, not an SVG. Needs ImageMagick (`magick`) with its SVG support.
 *
 *   bun scripts/make-icon.ts                       # from design/logo/icon.svg
 *   bun scripts/make-icon.ts design/logo/icon-bronze.svg
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = process.argv[2] ?? "design/logo/icon.svg";
const SIZE = 256;

const result = spawnSync(
  "magick",
  [
    "-background",
    "none",
    "-density",
    String(SIZE * 4),
    source,
    "-resize",
    `${SIZE}x${SIZE}`,
    "-depth",
    "8",
    "-strip",
    "media/icon.png",
  ],
  { cwd: root, stdio: "inherit" },
);
if (result.status !== 0) {
  console.error("Could not draw the icon. Is ImageMagick installed (`magick`)?");
  process.exit(1);
}
console.log(`media/icon.png  ${SIZE}x${SIZE}  from ${source}`);
