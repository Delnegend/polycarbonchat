import type { Options } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema, type Options as Schema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { rehypeBionic } from "./bionic";

/**
 * What the chat lets through when an agent writes HTML in its answer. It is GitHub's list (headings, tables,
 * `details`, `kbd`, `sub`, `sup`, images, links), with a few additions. Nothing that runs or restyles the page
 * gets through: no scripts, styles, frames, forms, event handlers or `javascript:` links.
 */
const base = defaultSchema;

/**
 * The only element ids that get through are the ones footnotes use. Any other `id` or `name` from an agent could
 * shadow something on the page (a "clobbered" element), so they are dropped, and the sanitiser's own prefix on
 * ids is switched off because it would break the footnote links by prefixing them twice.
 */
const footnoteId = /^user-content-(?:fn|fnref|footnote-label)/;

const schema: Schema = {
  ...base,
  clobberPrefix: "",
  tagNames: [...(base.tagNames ?? []), "mark"],
  protocols: {
    ...base.protocols,
    // The chat turns file links into "open this file in the editor".
    href: [...(base.protocols?.href ?? []), "file"],
  },
  attributes: {
    ...base.attributes,
    "*": [
      ...(base.attributes?.["*"] ?? []).filter((a) => a !== "id" && a !== "name"),
      ["id", footnoteId],
    ],
    // Math is marked with classes on `code`; keep them along with the language class.
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
};

/** Links the chat can show: web, mail, and files (which open in the editor), and relative ones. Nothing else. */
function urlTransform(url: string): string {
  return /^(https?:|mailto:|file:)/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : "";
}

type Node = { type: string; value?: string; children?: Node[] };

/**
 * Text such as `Array<string>` or `<thinking>` looks like HTML to a markdown parser, and cleaning it up would
 * silently delete the tag and leave "Array". Tags that are not on the allowed list are put back as the literal
 * text the agent wrote, so only real HTML is treated as HTML.
 */
function rehypeLiteralUnknownHtml() {
  const known = new Set(schema.tagNames);
  const walk = (node: Node) => {
    if (!node.children) return;
    node.children = node.children.map((child): Node => {
      if (child.type === "raw") {
        const tag = /^<\/?([a-z][a-z0-9-]*)/i.exec(child.value ?? "")?.[1]?.toLowerCase();
        if (tag && !known.has(tag)) return { type: "text", value: child.value };
        return child;
      }
      walk(child);
      return child;
    });
  };
  return (tree: Node) => walk(tree);
}

const baseOptions: Pick<Options, "remarkPlugins" | "rehypePlugins" | "urlTransform"> = {
  remarkPlugins: [remarkGfm, remarkMath],
  rehypePlugins: [rehypeLiteralUnknownHtml, rehypeRaw, [rehypeSanitize, schema]],
  urlTransform,
};

export function markdownOptions(stem = 0): typeof baseOptions {
  if (stem <= 0) return baseOptions;
  return {
    ...baseOptions,
    // Apply reading emphasis after sanitizing the input HTML.
    rehypePlugins: [...baseOptions.rehypePlugins!, [rehypeBionic, { stem }]],
  };
}
