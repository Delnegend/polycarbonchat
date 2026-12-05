import { COLOR_AGENT_ICON_IDS } from "@shared/agent-icons";

/** The bundled agent logos, by id (the SVG source). */
const files = import.meta.glob("../assets/agents/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const AGENT_ICON_SVG: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(files).map(([path, svg]) => [
    (path.split("/").pop() ?? path).replace(/\.svg$/, ""),
    svg,
  ]),
);

/**
 * Coloured logos are shown as images rather than inlined: their own gradients stay isolated from the page and
 * from each other, and they cannot pick up the surrounding text colour (which only suits the one-colour ones).
 */
export const AGENT_ICON_IMAGE: Readonly<Record<string, string>> = Object.fromEntries(
  COLOR_AGENT_ICON_IDS.flatMap((id) => {
    const svg = AGENT_ICON_SVG[id];
    return svg ? [[id, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`]] : [];
  }),
);
