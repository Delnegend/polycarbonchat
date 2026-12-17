import type { Palette } from "@/hooks/use-palette";

import { resolveColor } from "./colors";

type Mermaid = typeof import("mermaid").default;
let library: Promise<Mermaid> | null = null;
// Mermaid keeps one global configuration and draws into the page, so drawings are done one at a time.
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

export type MermaidResult = { svg: string } | { error: string };

/** Colours for things that need to tell several items apart (pie slices, branches, columns). */
function categories(p: Palette): string[] {
  const tint = (hex: string, pct: number) => `color-mix(in srgb, ${hex} ${pct}%, ${p.background})`;
  // The four accent colours, then softer variants of them, so a dozen items stay distinguishable.
  const accents = [p.link, p.ok, p.warn, p.bad];
  return [...accents, ...accents.map((c) => tint(c, 60)), ...accents.map((c) => tint(c, 35))];
}

function config(p: Palette, resolve: (css: string) => string) {
  const cat = categories(p).map(resolve);
  const vars: Record<string, string | boolean> = {
    darkMode: p.dark,
    background: p.mix[4],
    fontFamily: p.font,
    fontSize: "13px",
    textColor: p.foreground,
    primaryColor: p.mix[12],
    primaryTextColor: p.foreground,
    primaryBorderColor: p.mix[45],
    secondaryColor: p.mix[6],
    secondaryTextColor: p.foreground,
    secondaryBorderColor: p.mix[25],
    tertiaryColor: p.mix[6],
    tertiaryTextColor: p.foreground,
    tertiaryBorderColor: p.mix[25],
    lineColor: p.mix[64],
    mainBkg: p.mix[12],
    nodeBorder: p.mix[45],
    clusterBkg: p.mix[6],
    clusterBorder: p.mix[25],
    titleColor: p.foreground,
    edgeLabelBackground: p.mix[4],
    noteBkgColor: p.mix[6],
    noteTextColor: p.foreground,
    noteBorderColor: p.mix[25],
    pieTitleTextColor: p.foreground,
    pieSectionTextColor: p.background,
    pieLegendTextColor: p.foreground,
    pieStrokeColor: p.mix[4],
    pieOuterStrokeColor: p.mix[25],
  };
  cat.forEach((color, i) => {
    vars[`pie${i + 1}`] = color;
    vars[`cScale${i}`] = color;
    vars[`fillType${i % 8}`] = color;
    if (i < 8) vars[`git${i}`] = color;
  });
  return { vars, plot: cat.join(",") };
}

async function draw(code: string, palette: Palette): Promise<MermaidResult> {
  const mermaid = (await (library ??= import("mermaid").then((m) => m.default))) as Mermaid;
  const { vars, plot } = config(palette, resolveColor);
  mermaid.initialize({
    startOnLoad: false,
    // "strict" makes Mermaid sanitise labels and ignore click handlers, which an agent's answer must not set up.
    securityLevel: "strict",
    theme: "base",
    fontFamily: palette.font,
    themeVariables: { ...vars, xyChart: { plotColorPalette: plot } },
  });
  const id = `polycarbonchat-mermaid-${++counter}`;
  try {
    await mermaid.parse(code);
    const { svg } = await mermaid.render(id, code);
    return { svg };
  } catch (error) {
    // A failed drawing can leave its scratch element on the page.
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
    const text = error instanceof Error ? error.message : String(error);
    return {
      error: text.split("\n").find((line) => line.trim()) ?? "Could not draw this diagram.",
    };
  }
}

export function renderMermaid(code: string, palette: Palette): Promise<MermaidResult> {
  const job = queue.then(() => draw(code, palette));
  queue = job.catch(() => undefined);
  return job;
}

/**
 * A drawing as an image address, for a viewer that shows pictures. Mermaid sizes its drawing to whatever holds it
 * (`width="100%"`, a `max-width`), which leaves an image with no size of its own, so the drawing's own size (its
 * `viewBox`) is written in. Null for anything that does not look like a drawing.
 */
export function svgImageUrl(svg: string): string | null {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0];
  const box = root && /\sviewBox="([^"]*)"/.exec(root)?.[1];
  const [, , width, height] = box
    ? box
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [];
  if (!root || !width || !height) return null;
  const sized = root
    .replace(/\s(?:width|height)="[^"]*"/g, "")
    .replace(/max-width:\s*[^;"]*;?/g, "")
    .replace("<svg", `<svg width="${width}" height="${height}"`);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(root, sized))}`;
}
