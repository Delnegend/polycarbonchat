import { useEffect, useState } from "react";

import { resolveColor } from "@/lib/colors";

/** The page's colours as plain hex, for drawing libraries that cannot read our CSS variables. */
export type Palette = {
  dark: boolean;
  font: string;
  background: string;
  foreground: string;
  /** The foreground blended into the background: 4%, 6%, 12%, 25%, 45% and 64% of the way. */
  mix: { 4: string; 6: string; 12: string; 25: string; 45: string; 64: string };
  link: string;
  ok: string;
  warn: string;
  bad: string;
};

function read(): Palette {
  const root = document.documentElement;
  const mix = (pct: number) =>
    resolveColor(`color-mix(in srgb, var(--foreground) ${pct}%, var(--background))`);
  return {
    dark: root.dataset.theme === "dark",
    font: getComputedStyle(root).getPropertyValue("--font-ui").trim() || "sans-serif",
    background: resolveColor("var(--background)"),
    foreground: resolveColor("var(--foreground)"),
    mix: { 4: mix(4), 6: mix(6), 12: mix(12), 25: mix(25), 45: mix(45), 64: mix(64) },
    link: resolveColor("var(--link)"),
    ok: resolveColor("var(--ok)"),
    warn: resolveColor("var(--warn)"),
    bad: resolveColor("var(--bad)"),
  };
}

/**
 * The current colours, kept up to date. VS Code changes them by rewriting variables on the page (and a body class
 * when the kind of theme changes), so those are watched.
 */
export function usePalette(): Palette {
  const [palette, setPalette] = useState(read);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const next = read();
        setPalette((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      });
    };
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-theme", "data-surface"],
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  return palette;
}
