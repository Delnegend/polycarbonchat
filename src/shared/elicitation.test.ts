import { describe, expect, it } from "vite-plus/test";

import {
  answersToContent,
  fieldsFromSchema,
  isWebUrl,
  linkCustomAnswers,
  type ElicitationField,
} from "./elicitation";

describe("fieldsFromSchema", () => {
  it("reads each kind of field, with the agent's titles, descriptions and limits", () => {
    const { fields, title, description, unsupportedRequired } = fieldsFromSchema({
      type: "object",
      title: "Set up the project",
      description: "A few questions.",
      required: ["name", "flavour"],
      properties: {
        name: { type: "string", title: "Name", minLength: 2, maxLength: 20, pattern: "^[a-z]+$" },
        email: { type: "string", format: "email", default: "a@b.co" },
        flavour: {
          type: "string",
          oneOf: [
            { const: "a", title: "Apple", description: "Crunchy" },
            { const: "b", title: "Banana" },
          ],
          default: "b",
        },
        size: { type: "string", enum: ["s", "m", "l"] },
        count: { type: "integer", minimum: 1, maximum: 9, default: 3 },
        ratio: { type: "number", minimum: 0.5 },
        ok: { type: "boolean", default: true },
        tags: {
          type: "array",
          minItems: 1,
          maxItems: 2,
          items: {
            anyOf: [
              { const: "x", title: "Ex" },
              { const: "y", title: "Why" },
            ],
          },
          default: ["y", "nope"],
        },
        plain: { type: "array", items: { type: "string", enum: ["p", "q"] } },
      },
    });
    expect(title).toBe("Set up the project");
    expect(description).toBe("A few questions.");
    expect(unsupportedRequired).toEqual([]);
    const by = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(by.name).toMatchObject({
      kind: "text",
      title: "Name",
      required: true,
      minLength: 2,
      maxLength: 20,
      pattern: "^[a-z]+$",
    });
    expect(by.email).toMatchObject({
      kind: "text",
      format: "email",
      default: "a@b.co",
      required: false,
    });
    expect(by.flavour).toMatchObject({
      kind: "choice",
      required: true,
      default: "b",
      options: [
        { value: "a", title: "Apple", description: "Crunchy" },
        { value: "b", title: "Banana" },
      ],
    });
    expect(by.size).toMatchObject({
      kind: "choice",
      options: [
        { value: "s", title: "s" },
        { value: "m", title: "m" },
        { value: "l", title: "l" },
      ],
    });
    expect(by.count).toMatchObject({ kind: "integer", minimum: 1, maximum: 9, default: 3 });
    expect(by.ratio).toMatchObject({ kind: "number", minimum: 0.5 });
    expect(by.ok).toMatchObject({ kind: "boolean", default: true });
    // A default that is not one of the options is dropped.
    expect(by.tags).toMatchObject({ kind: "multi", minItems: 1, maxItems: 2, default: ["y"] });
    expect(by.plain).toMatchObject({ kind: "multi", options: [{ value: "p" }, { value: "q" }] });
    expect(fields.map((f) => f.name)).toEqual([
      "name",
      "email",
      "flavour",
      "size",
      "count",
      "ratio",
      "ok",
      "tags",
      "plain",
    ]);
  });

  it("uses the property name when there is no title", () => {
    const { fields } = fieldsFromSchema({ properties: { branch: { type: "string" } } });
    expect(fields[0]).toMatchObject({ name: "branch", title: "branch", required: false });
  });

  it("drops a default that does not fit, and a choice default that is not an option", () => {
    const { fields } = fieldsFromSchema({
      properties: {
        a: { type: "string", enum: ["x"], default: "y" },
        b: { type: "boolean", default: "yes" },
        c: { type: "integer", default: "3" },
      },
    });
    expect(fields.map((f) => "default" in f)).toEqual([false, false, false]);
  });

  it("skips a field it cannot show, and says so only when that field is required", () => {
    const optional = fieldsFromSchema({
      properties: { ok: { type: "string" }, odd: { type: "_custom" }, bad: "nope" },
    });
    expect(optional.fields.map((f) => f.name)).toEqual(["ok"]);
    expect(optional.unsupportedRequired).toEqual([]);

    const needed = fieldsFromSchema({
      required: ["odd", "emptyChoice"],
      properties: {
        odd: { type: "_custom" },
        emptyChoice: { type: "array", items: { type: "string", enum: [] } },
        fine: { type: "boolean" },
      },
    });
    expect(needed.fields.map((f) => f.name)).toEqual(["fine"]);
    expect(needed.unsupportedRequired).toEqual(["odd", "emptyChoice"]);
  });

  it("ignores an unknown text format, a bad limit and an over-long pattern", () => {
    const { fields } = fieldsFromSchema({
      properties: {
        t: {
          type: "string",
          format: "hostname",
          minLength: -1,
          maxLength: 1.5,
          pattern: "a".repeat(300),
        },
      },
    });
    expect(fields[0]).toEqual({ name: "t", title: "t", required: false, kind: "text" });
  });

  it("treats anything that is not a schema as an empty form", () => {
    for (const bad of [undefined, null, 3, "x", [], { properties: null }, { properties: [] }]) {
      expect(fieldsFromSchema(bad)).toEqual({ fields: [], unsupportedRequired: [] });
    }
  });

  it("keeps lists and text within sensible sizes", () => {
    const properties = Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`f${i}`, { type: "boolean" }]),
    );
    expect(fieldsFromSchema({ properties }).fields).toHaveLength(50);
    const { fields } = fieldsFromSchema({
      properties: {
        pick: { type: "string", enum: Array.from({ length: 300 }, (_, i) => `o${i}`) },
        long: { type: "string", title: "t".repeat(1000), description: "d".repeat(5000) },
      },
    });
    expect((fields[0] as { options: unknown[] }).options).toHaveLength(100);
    expect(fields[1]!.title).toHaveLength(200);
    expect(fields[1]!.description).toHaveLength(500);
  });

  it("drops duplicate and non-string options", () => {
    const { fields } = fieldsFromSchema({
      properties: {
        pick: { type: "string", enum: ["a", "a", 3, null, "b"] },
        titled: {
          type: "string",
          oneOf: [{ const: "a", title: "A" }, { const: "a", title: "Again" }, { const: 5 }, "x"],
        },
      },
    });
    expect((fields[0] as { options: { value: string }[] }).options.map((o) => o.value)).toEqual([
      "a",
      "b",
    ]);
    expect((fields[1] as { options: { title: string }[] }).options).toEqual([
      { value: "a", title: "A" },
    ]);
  });
});

describe("isWebUrl", () => {
  it("accepts web addresses only", () => {
    expect(isWebUrl("https://example.com/login?x=1")).toBe(true);
    expect(isWebUrl("http://localhost:3000")).toBe(true);
    for (const bad of [
      "file:///etc/passwd",
      "javascript:alert(1)",
      "vscode://settings",
      "data:text/html,hi",
      "ftp://x.test",
      "example.com",
      "",
      "https//x",
    ]) {
      expect(isWebUrl(bad), bad).toBe(false);
    }
  });
});

describe("answersToContent", () => {
  const field = (extra: Record<string, unknown>): ElicitationField =>
    ({ name: "f", title: "F", required: false, ...extra }) as ElicitationField;
  const check = (f: ElicitationField, answer: string | string[] | undefined) =>
    answersToContent([f], answer === undefined ? {} : { [f.name]: answer });

  it("returns each answer in the type its field asked for", () => {
    const fields: ElicitationField[] = [
      { name: "text", title: "t", required: true, kind: "text" },
      { name: "n", title: "n", required: true, kind: "number" },
      { name: "i", title: "i", required: true, kind: "integer" },
      { name: "b", title: "b", required: true, kind: "boolean" },
      {
        name: "c",
        title: "c",
        required: true,
        kind: "choice",
        options: [{ value: "x", title: "X" }],
      },
      {
        name: "m",
        title: "m",
        required: true,
        kind: "multi",
        options: [
          { value: "p", title: "P" },
          { value: "q", title: "Q" },
        ],
      },
    ];
    expect(
      answersToContent(fields, {
        text: "hi",
        n: "2.5",
        i: " 7 ",
        b: "false",
        c: "x",
        m: ["q", "p", "q"],
      }),
    ).toEqual({
      content: { text: "hi", n: 2.5, i: 7, b: false, c: "x", m: ["q", "p"] },
      errors: {},
    });
  });

  it("asks for a required field left empty, and leaves an optional one out", () => {
    expect(check(field({ kind: "text", required: true }), "  ").errors.f).toBe(
      "This one is needed.",
    );
    expect(check(field({ kind: "text", required: true }), undefined).errors.f).toBe(
      "This one is needed.",
    );
    expect(check(field({ kind: "text" }), "")).toEqual({ content: {}, errors: {} });
    expect(
      check(field({ kind: "multi", options: [{ value: "a", title: "A" }], required: true }), [])
        .errors.f,
    ).toBe("Choose at least one.");
    expect(check(field({ kind: "multi", options: [{ value: "a", title: "A" }] }), [])).toEqual({
      content: {},
      errors: {},
    });
  });

  it("applies the limits of a text field", () => {
    const f = field({ kind: "text", minLength: 3, maxLength: 5, pattern: "^[a-z]+$" });
    expect(check(f, "ab").errors.f).toContain("at least 3");
    expect(check(f, "abcdef").errors.f).toContain("at most 5");
    expect(check(f, "AB1").errors.f).toContain("not in the form");
    expect(check(f, "abcd").content).toEqual({ f: "abcd" });
  });

  it("does not let a broken or runaway pattern block the form", () => {
    expect(check(field({ kind: "text", pattern: "([" }), "anything").content).toEqual({
      f: "anything",
    });
    // A pattern that explodes on a short text is not run at all, so this returns at once.
    const started = Date.now();
    const nasty = "a".repeat(40) + "!";
    for (const pattern of [
      "^(a+)+$",
      "^(a*)*$",
      "^(a|aa)+$".replace("(a|aa)+", "(a+|b)+"),
      "^([a-z]+)*$",
    ]) {
      expect(check(field({ kind: "text", pattern }), nasty).content).toEqual({ f: nasty });
    }
    expect(Date.now() - started).toBeLessThan(500);
    // Text beyond a few hundred characters is not run against a pattern either.
    const long = "a".repeat(600);
    expect(check(field({ kind: "text", pattern: "^b+$" }), long).content).toEqual({ f: long });
    // An ordinary pattern, even with a group, is still enforced.
    expect(check(field({ kind: "text", pattern: "^(ab)c$" }), "abd").errors.f).toContain(
      "not in the form",
    );
  });

  it("checks the formats", () => {
    expect(check(field({ kind: "text", format: "email" }), "a@b.co").errors).toEqual({});
    expect(check(field({ kind: "text", format: "email" }), "a@b").errors.f).toContain("email");
    expect(check(field({ kind: "text", format: "uri" }), "https://x.test/a").errors).toEqual({});
    expect(check(field({ kind: "text", format: "uri" }), "nope").errors.f).toContain("web address");
    expect(check(field({ kind: "text", format: "date" }), "2026-02-28").errors).toEqual({});
    expect(check(field({ kind: "text", format: "date" }), "2026-02-30").errors.f).toContain(
      "YYYY-MM-DD",
    );
    expect(
      check(field({ kind: "text", format: "date-time" }), "2026-12-31T09:30:00Z").errors,
    ).toEqual({});
    expect(check(field({ kind: "text", format: "date-time" }), "2026-12-31").errors.f).toContain(
      "date and time",
    );
  });

  it("checks numbers and whole numbers against their limits", () => {
    const n = field({ kind: "number", minimum: 1, maximum: 5 });
    expect(check(n, "abc").errors.f).toBe("Enter a number.");
    expect(check(n, "Infinity").errors.f).toBe("Enter a number.");
    expect(check(n, "0").errors.f).toContain("1 or more");
    expect(check(n, "6").errors.f).toContain("5 or less");
    expect(check(n, "2.5").content).toEqual({ f: 2.5 });
    expect(check(field({ kind: "integer" }), "2.5").errors.f).toBe("Enter a whole number.");
  });

  it("accepts only yes or no for a boolean and only listed values for choices", () => {
    expect(check(field({ kind: "boolean" }), "maybe").errors.f).toContain("yes or no");
    expect(check(field({ kind: "boolean" }), "true").content).toEqual({ f: true });
    const c = field({ kind: "choice", options: [{ value: "a", title: "A" }] });
    expect(check(c, "b").errors.f).toContain("options");
    const m = field({
      kind: "multi",
      minItems: 2,
      maxItems: 2,
      options: [
        { value: "a", title: "A" },
        { value: "b", title: "B" },
        { value: "c", title: "C" },
      ],
    });
    expect(check(m, ["a"]).errors.f).toContain("at least 2");
    expect(check(m, ["a", "b", "c"]).errors.f).toContain("at most 2");
    expect(check(m, ["a", "zzz"]).errors.f).toContain("from the options");
    expect(check(m, ["a", "b"]).content).toEqual({ f: ["a", "b"] });
  });

  it("ignores answers for names that are not fields, so nothing extra reaches the agent", () => {
    const result = answersToContent([field({ kind: "text" })], {
      f: "ok",
      __proto__: "x",
      extra: "no",
      other: ["z"],
    } as never);
    expect(result.content).toEqual({ f: "ok" });
    expect(Object.keys(result.content)).toEqual(["f"]);
  });

  it("reports every problem at once", () => {
    const fields = [
      field({ name: "a", kind: "text", required: true }),
      field({ name: "b", kind: "integer", required: true }),
    ];
    expect(answersToContent(fields, { b: "x" }).errors).toEqual({
      a: "This one is needed.",
      b: "Enter a number.",
    });
  });
});

/** A question as Claude Code's adapter sends it: a select field and a companion text field titled "Other". */
const CLAUDE_QUESTION = {
  type: "object",
  required: ["question_0", "question_1"],
  properties: {
    question_0: {
      type: "string",
      title: "How should errors reach the caller?",
      oneOf: [
        { const: "Throw", title: "Throw", description: "Callers catch it" },
        { const: "Return a result", title: "Return a result" },
      ],
    },
    question_0_custom: { type: "string", title: "Other" },
    question_1: {
      type: "array",
      title: "Update these too",
      items: {
        anyOf: [
          { const: "README", title: "README" },
          { const: "Tests", title: "Tests" },
        ],
      },
    },
    question_1_custom: { type: "string", title: "Other" },
  },
};

describe("a choice question with a box to type your own answer", () => {
  const fieldsOf = (schema: unknown) => fieldsFromSchema(schema).fields;
  const named = (fields: ElicitationField[], name: string) => fields.find((f) => f.name === name)!;

  it("is recognised the way Claude Code's adapter sends it, for single and multiple choice", () => {
    const fields = fieldsOf(CLAUDE_QUESTION);
    expect(named(fields, "question_0")).toMatchObject({
      kind: "choice",
      custom: "question_0_custom",
    });
    expect(named(fields, "question_0_custom")).toMatchObject({
      kind: "text",
      customFor: "question_0",
    });
    expect(named(fields, "question_1")).toMatchObject({
      kind: "multi",
      custom: "question_1_custom",
    });
    expect(named(fields, "question_1_custom")).toMatchObject({ customFor: "question_1" });
  });

  it("is recognised by name (_custom, _other, camelCase) or by the title 'Other' right after the question", () => {
    for (const box of ["pick_custom", "pick_other", "pickCustom", "pickOther", "PICK_OTHER"]) {
      const fields = fieldsOf({
        properties: {
          pick: { type: "string", enum: ["a"] },
          [box]: { type: "string", title: "Something" },
        },
      });
      expect(named(fields, "pick"), box).toMatchObject({ custom: box });
    }
    const byTitle = fieldsOf({
      properties: {
        pick: { type: "string", enum: ["a"] },
        free: { type: "string", title: "Other (type your own)" },
      },
    });
    expect(named(byTitle, "pick")).toMatchObject({ custom: "free" });
  });

  it("is not guessed when the text field is a field in its own right", () => {
    const notBoxes: Record<string, unknown>[] = [
      { type: "string", title: "Other", format: "email" },
      { type: "string", title: "Other", pattern: "^a$" },
      { type: "integer", title: "Other" },
    ];
    for (const prop of notBoxes) {
      const fields = fieldsOf({
        properties: { pick: { type: "string", enum: ["a"] }, extra: prop },
      });
      expect(named(fields, "pick")).not.toHaveProperty("custom");
    }
    // Titled "Other" but not right after the question, or required, or named for something else.
    const apart = fieldsOf({
      properties: {
        pick: { type: "string", enum: ["a"] },
        middle: { type: "boolean" },
        free: { type: "string", title: "Other" },
      },
    });
    expect(named(apart, "pick")).not.toHaveProperty("custom");
    const needed = fieldsOf({
      required: ["free"],
      properties: {
        pick: { type: "string", enum: ["a"] },
        free: { type: "string", title: "Other" },
      },
    });
    expect(named(needed, "pick")).not.toHaveProperty("custom");
  });

  it("gives each question its own box, and one box to only one question", () => {
    const fields = fieldsOf({
      properties: {
        a: { type: "string", enum: ["x"] },
        a_custom: { type: "string", title: "Other" },
        b: { type: "string", enum: ["y"] },
        b_custom: { type: "string", title: "Other" },
        c: { type: "string", enum: ["z"] },
      },
    });
    expect(named(fields, "a")).toMatchObject({ custom: "a_custom" });
    expect(named(fields, "b")).toMatchObject({ custom: "b_custom" });
    expect(named(fields, "c")).not.toHaveProperty("custom");
    expect(named(fields, "b_custom")).toMatchObject({ customFor: "b" });
  });

  it("leaves a list of fields it is given alone", () => {
    const original = fieldsOf({
      properties: { pick: { type: "string", enum: ["a"] }, pick_custom: { type: "string" } },
    });
    const before = JSON.stringify(original);
    linkCustomAnswers(original);
    expect(JSON.stringify(original)).toBe(before);
  });

  describe("answering", () => {
    const fields = fieldsOf(CLAUDE_QUESTION);

    it("takes a picked option", () => {
      expect(answersToContent(fields, { question_0: "Throw", question_1: ["README"] })).toEqual({
        content: { question_0: "Throw", question_1: ["README"] },
        errors: {},
      });
    });

    it("takes the typed text alone for a single choice, even though the choice is required", () => {
      const result = answersToContent(fields, {
        question_0_custom: "  Log and carry on ",
        question_1: ["Tests"],
      });
      expect(result.errors).toEqual({});
      expect(result.content).toEqual({
        question_0_custom: "Log and carry on",
        question_1: ["Tests"],
      });
    });

    it("sends only the typed text when a choice was left picked as well, as the adapter would otherwise keep the pick", () => {
      const result = answersToContent(fields, {
        question_0: "Throw",
        question_0_custom: "Something else",
        question_1: ["Tests"],
      });
      expect(result.content).toEqual({
        question_0_custom: "Something else",
        question_1: ["Tests"],
      });
    });

    it("sends both the picks and the typed text for a multiple choice", () => {
      const result = answersToContent(fields, {
        question_0: "Throw",
        question_1: ["README", "Tests"],
        question_1_custom: "The changelog",
      });
      expect(result.content).toEqual({
        question_0: "Throw",
        question_1: ["README", "Tests"],
        question_1_custom: "The changelog",
      });
    });

    it("takes the typed text alone for a multiple choice that needs an answer", () => {
      expect(
        answersToContent(fields, { question_0: "Throw", question_1_custom: "Only this" }).content,
      ).toEqual({ question_0: "Throw", question_1_custom: "Only this" });
    });

    it("asks for an answer when there is neither a pick nor typed text, and says it can be typed", () => {
      const result = answersToContent(fields, { question_0_custom: "   " });
      expect(result.errors).toEqual({
        question_0: "Choose one, or type your own.",
        question_1: "Choose at least one, or type your own.",
      });
    });

    it("counts the typed text as one answer towards a multiple choice's limits", () => {
      const limited = fieldsOf({
        properties: {
          m: { type: "array", minItems: 2, maxItems: 2, items: { enum: ["a", "b"] } },
          m_custom: { type: "string", title: "Other" },
        },
      });
      expect(answersToContent(limited, { m: ["a"], m_custom: "x" }).content).toEqual({
        m: ["a"],
        m_custom: "x",
      });
      expect(answersToContent(limited, { m_custom: "x" }).errors.m).toContain("at least 2");
      expect(answersToContent(limited, { m: ["a", "b"], m_custom: "x" }).errors.m).toContain(
        "at most 2",
      );
    });

    it("checks the typed text against the box's limits, reporting under the question", () => {
      const limited = fieldsOf({
        properties: {
          pick: { type: "string", enum: ["a"] },
          pick_custom: { type: "string", title: "Other", maxLength: 5 },
        },
      });
      const result = answersToContent(limited, { pick_custom: "far too long" });
      expect(result.errors).toEqual({ pick: "Use at most 5 characters." });
      expect(result.content).toEqual({});
    });

    it("does not ask a box that is not typed in, and never answers it on its own", () => {
      const result = answersToContent(fields, { question_0: "Throw", question_1: ["README"] });
      expect(Object.keys(result.content)).not.toContain("question_0_custom");
      // The box is not a question of its own: an answer for it alone, with no question, is just the typed text.
      expect(
        answersToContent(fields, { question_0_custom: "x", question_1: ["README"] }).errors,
      ).toEqual({});
    });
  });
});
