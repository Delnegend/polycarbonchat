/** The bundled agent logos, by id, as image URLs. */
const files = import.meta.glob("../assets/agents/*.svg", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const AGENT_ICON_IMAGE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(files).map(([path, svg]) => [
    (path.split("/").pop() ?? path).replace(/\.svg$/, ""),
    `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
  ]),
);
