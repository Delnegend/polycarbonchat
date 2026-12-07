import { describe, expect, it } from "vite-plus/test";

import { descendantsOf, projectAXNodes, type RawAXNode } from "./ax";

const node = (
  nodeId: string,
  role: string,
  name = "",
  extra: Partial<RawAXNode> = {},
): RawAXNode => ({
  nodeId,
  role: { value: role },
  ...(name ? { name: { value: name } } : {}),
  ...extra,
});

describe("descendantsOf", () => {
  const tree: RawAXNode[] = [
    node("1", "main", "", { childIds: ["2", "3"] }),
    node("2", "list", "", { childIds: ["4", "5"] }),
    node("3", "button", "Other"),
    node("4", "listitem", "First"),
    node("5", "listitem", "Second"),
    node("6", "button", "Elsewhere"),
  ];

  it("gives a node and what is below it, in the order they appear on the page", () => {
    expect(descendantsOf(tree, "2").map((n) => n.nodeId)).toEqual(["2", "4", "5"]);
    expect(descendantsOf(tree, "1").map((n) => n.nodeId)).toEqual(["1", "2", "4", "5", "3"]);
  });

  it("gives nothing for a node that is not there, and does not loop on a tree that points back", () => {
    expect(descendantsOf(tree, "99")).toEqual([]);
    const loop = [node("a", "x", "", { childIds: ["b"] }), node("b", "y", "", { childIds: ["a"] })];
    expect(descendantsOf(loop, "a").map((n) => n.nodeId)).toEqual(["a", "b"]);
  });
});

describe("projectAXNodes", () => {
  it("drops text duplicated in its parent and line breaks", () => {
    const out = projectAXNodes([
      node("1", "StaticText", "Hi"),
      node("2", "InlineTextBox", "Hi"),
      node("3", "LineBreak", "x"),
    ]);
    expect(out.map((n) => n.role)).toEqual(["StaticText"]);
  });

  it("drops nodes without a name unless they can be acted on, and keeps an unnamed button because that is worth knowing", () => {
    const out = projectAXNodes([
      node("1", "generic"),
      node("2", "button"),
      node("3", "heading", "Title"),
    ]);
    expect(out.map((n) => n.role)).toEqual(["button", "heading"]);
  });

  it("drops what is hidden from assistive technology, unless asked to keep it", () => {
    const hidden = [node("1", "button", "Ghost", { ignored: true }), node("2", "button", "Real")];
    expect(projectAXNodes(hidden).map((n) => n.name)).toEqual(["Real"]);
    expect(projectAXNodes(hidden, { includeIgnored: true }).map((n) => n.name)).toEqual([
      "Ghost",
      "Real",
    ]);
  });

  it("keeps only what can be acted on with interactiveOnly", () => {
    const nodes = [
      node("1", "heading", "Title"),
      node("2", "link", "Docs"),
      node("3", "textbox", "Name"),
      node("4", "slider", "Volume"),
    ];
    expect(projectAXNodes(nodes, { interactiveOnly: true }).map((n) => n.role)).toEqual([
      "link",
      "textbox",
      "slider",
    ]);
  });

  it("keeps a value, including a number such as a slider's, and a description", () => {
    const out = projectAXNodes([
      node("1", "slider", "Volume", { value: { value: 7 } }),
      node("2", "textbox", "Name", {
        value: { value: "Ada" },
        description: { value: "Your name" },
      }),
    ]);
    expect(out[0]).toMatchObject({ value: 7 });
    expect(out[1]).toMatchObject({ value: "Ada", description: "Your name" });
  });

  it("keeps the properties worth saying and reads true and false written as text", () => {
    const out = projectAXNodes([
      node("1", "checkbox", "Agree", {
        properties: [
          { name: "checked", value: { value: "true" } },
          { name: "disabled", value: { value: "false" } },
          { name: "focused", value: { value: true } },
          { name: "invalid", value: { value: "true" } },
          { name: "level", value: { value: 2 } },
        ],
      }),
    ]);
    expect(out[0]).toEqual({
      nodeId: "1",
      role: "checkbox",
      name: "Agree",
      checked: true,
      focused: true,
      level: 2,
    });
  });
});
