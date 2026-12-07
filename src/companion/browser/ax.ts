/**
 * Adapted from "Integrated Browser MCP" by Thimo Jansen (MIT licence, https://github.com/thimo/vscode-integrated-browser-mcp,
 * commit 264e01ce2dd7, file `src/http-server.ts`). The licence text is in `THIRD-PARTY-NOTICES.md`.
 */

/** The accessibility tree of a page, reduced to what an agent can use. */

/** Shape of the nodes CDP returns from `Accessibility.getFullAXTree`. */
export interface RawAXNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  value?: { value?: unknown };
  description?: { value?: unknown };
  childIds?: string[];
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

/** Roles an agent can actually act on — the useful subset when `interactiveOnly`. */
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "searchbox",
  "spinbutton",
  "treeitem",
]);

/**
 * Roles that never carry information of their own: `InlineTextBox` duplicates
 * the text of its parent `StaticText`, and `LineBreak` is pure layout.
 */
const NOISE_ROLES = new Set(["InlineTextBox", "LineBreak"]);

/** Properties worth keeping; the rest is mostly ARIA bookkeeping that bloats the payload. */
const KEPT_PROPERTIES = new Set([
  "checked",
  "disabled",
  "expanded",
  "focused",
  "level",
  "pressed",
  "required",
  "selected",
]);

function axText(field?: { value?: unknown }): string | undefined {
  const value = field?.value;
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Like axText but keeps numbers too — a slider/spinbutton value arrives as a number. */
function axScalar(field?: { value?: unknown }): string | number | undefined {
  const value = field?.value;
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number") return value;
  return undefined;
}

/** Restrict a flat AX node list to `rootId` and everything beneath it. */
export function descendantsOf(nodes: RawAXNode[], rootId: string): RawAXNode[] {
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const out: RawAXNode[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (!node) continue;
    out.push(node);
    // Push children reversed so the LIFO stack pops them in document order;
    // a straight push would emit each level's last child first.
    const kids = node.childIds ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]!);
  }
  return out;
}

/**
 * Collapse verbose AX nodes into a compact, agent-readable projection.
 *
 * The raw tree carries a `{value: {type, value}}` wrapper on every field plus a
 * long `properties` array, most of which an agent never reads. Dropping ignored
 * nodes (invisible to assistive tech anyway) and nameless structural nodes is
 * what turns a 291k-character dump into something usable.
 */
export function projectAXNodes(
  nodes: RawAXNode[],
  opts: { includeIgnored?: boolean; interactiveOnly?: boolean } = {},
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const node of nodes) {
    if (node.ignored && !opts.includeIgnored) continue;

    const role = axText(node.role);
    const name = axText(node.name);
    if (role && NOISE_ROLES.has(role)) continue;
    if (opts.interactiveOnly && !(role && INTERACTIVE_ROLES.has(role))) continue;
    // Unnamed nodes only earn their place if they are actionable: an unnamed
    // button still matters (and flags an a11y gap), but the sea of unnamed
    // `generic` wrappers a component framework emits is pure noise — and is
    // most of what makes a raw SPA tree six figures of characters.
    if (!name && !(role && INTERACTIVE_ROLES.has(role))) continue;

    const entry: Record<string, unknown> = { nodeId: node.nodeId };
    if (role) entry.role = role;
    if (name) entry.name = name;
    const value = axScalar(node.value);
    if (value !== undefined) entry.value = value;
    const description = axText(node.description);
    if (description) entry.description = description;

    for (const prop of node.properties ?? []) {
      if (!KEPT_PROPERTIES.has(prop.name)) continue;
      let propValue = prop.value?.value;
      // CDP sends tristate props (checked/pressed) as strings, not booleans.
      // Normalise so `checked:"false"` is dropped like a boolean false and a
      // consumer never reads the truthy string "false" as checked.
      if (propValue === "true") propValue = true;
      else if (propValue === "false") propValue = false;
      // Skip the defaults — `disabled: false` on every node is pure noise.
      if (propValue === false || propValue === undefined || propValue === "") continue;
      entry[prop.name] = propValue;
    }
    out.push(entry);
  }
  return out;
}
