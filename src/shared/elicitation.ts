/**
 * Questions an agent asks the user in the shape of a form (ACP "elicitation"): pick one, pick several, yes or no,
 * type a text or a number. The agent describes the form as a JSON schema; this turns that into plain fields the chat
 * can show, and checks the answers against the same fields. Nothing here knows about the screen or VS Code.
 *
 * The schema comes from the agent, so it is read defensively: anything odd is skipped or limited, never trusted.
 */

/** One choice in a pick-one or pick-several field. */
export type ElicitationOption = { value: string; title: string; description?: string };

type FieldBase = {
  /** The key the answer goes under, as the agent named it. */
  name: string;
  title: string;
  description?: string;
  required: boolean;
};

export type TextFormat = "email" | "uri" | "date" | "date-time";

export type ElicitationField = FieldBase &
  (
    | {
        kind: "text";
        format?: TextFormat;
        minLength?: number;
        maxLength?: number;
        pattern?: string;
        default?: string;
        /** Set when this text is the "type your own" box of a choice field (see `linkCustomAnswers`): its name. */
        customFor?: string;
      }
    | { kind: "number" | "integer"; minimum?: number; maximum?: number; default?: number }
    | { kind: "boolean"; default?: boolean }
    | {
        kind: "choice";
        options: ElicitationOption[];
        default?: string;
        /** The name of the text field that lets the user type their own answer instead. */
        custom?: string;
      }
    | {
        kind: "multi";
        options: ElicitationOption[];
        minItems?: number;
        maxItems?: number;
        default?: string[];
        /** The name of the text field that lets the user type an answer of their own as well. */
        custom?: string;
      }
  );

/** A question for the user, as the chat shows it. */
export type ElicitationRequest =
  | {
      requestId: string;
      mode: "form";
      /** What the agent says it needs, in its own words. */
      message: string;
      title?: string;
      description?: string;
      fields: ElicitationField[];
    }
  | {
      requestId: string;
      mode: "url";
      message: string;
      /** Where the agent wants the user to go. Only web addresses are ever offered (see `isWebUrl`). */
      url: string;
    };

/** What the user answered: the fields as raw text (a list for pick-several), or no answer at all. */
export type ElicitationAnswer =
  | { action: "accept"; answers: Record<string, string | string[]> }
  /** The user refused to answer. */
  | { action: "decline" }
  /** The user dismissed the question without choosing. */
  | { action: "cancel" };

/** The answers as the agent receives them: each in the type the field asked for. */
export type ElicitationContent = Record<string, string | number | boolean | string[]>;

const MAX_FIELDS = 50;
const MAX_OPTIONS = 100;
const MAX_TEXT = 500;
/** Patterns and the text they are tried on are kept small (see also `safeToRun`), so a pattern cannot hang the chat. */
const MAX_PATTERN = 200;
const MAX_MATCHED = 500;

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const text = (value: unknown, max = MAX_TEXT): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const count = (value: unknown): number | undefined => {
  const n = finite(value);
  return n !== undefined && Number.isInteger(n) && n >= 0 ? n : undefined;
};

function optionsOf(titled: unknown, plain: unknown): ElicitationOption[] | null {
  const options: ElicitationOption[] = [];
  if (Array.isArray(titled) && titled.length > 0) {
    for (const entry of titled.slice(0, MAX_OPTIONS)) {
      const o = record(entry);
      const value = o && typeof o.const === "string" ? o.const : undefined;
      if (value === undefined) continue;
      options.push({
        value,
        title: text(o?.title, 200) ?? value,
        ...(text(o?.description) ? { description: text(o?.description) } : {}),
      });
    }
  } else if (Array.isArray(plain)) {
    for (const entry of plain.slice(0, MAX_OPTIONS)) {
      if (typeof entry === "string") options.push({ value: entry, title: entry });
    }
  }
  const seen = new Set<string>();
  const unique = options.filter((o) => !seen.has(o.value) && !!seen.add(o.value));
  return unique.length > 0 ? unique : null;
}

function fieldFrom(name: string, raw: unknown, required: boolean): ElicitationField | null {
  const p = record(raw);
  if (!p) return null;
  const base = {
    name,
    title: text(p.title, 200) ?? name,
    ...(text(p.description) ? { description: text(p.description) } : {}),
    required,
  };
  switch (p.type) {
    case "string": {
      const options = optionsOf(p.oneOf, p.enum);
      if (options) {
        const initial = typeof p.default === "string" ? p.default : undefined;
        return {
          ...base,
          kind: "choice",
          options,
          ...(initial !== undefined && options.some((o) => o.value === initial)
            ? { default: initial }
            : {}),
        };
      }
      const format = ["email", "uri", "date", "date-time"].includes(p.format as string)
        ? (p.format as TextFormat)
        : undefined;
      const pattern = text(p.pattern, MAX_PATTERN + 1);
      return {
        ...base,
        kind: "text",
        ...(format ? { format } : {}),
        ...(count(p.minLength) !== undefined ? { minLength: count(p.minLength) } : {}),
        ...(count(p.maxLength) !== undefined ? { maxLength: count(p.maxLength) } : {}),
        ...(pattern && pattern.length <= MAX_PATTERN ? { pattern } : {}),
        ...(typeof p.default === "string" ? { default: p.default.slice(0, MAX_TEXT) } : {}),
      };
    }
    case "number":
    case "integer":
      return {
        ...base,
        kind: p.type,
        ...(finite(p.minimum) !== undefined ? { minimum: finite(p.minimum) } : {}),
        ...(finite(p.maximum) !== undefined ? { maximum: finite(p.maximum) } : {}),
        ...(finite(p.default) !== undefined ? { default: finite(p.default) } : {}),
      };
    case "boolean":
      return {
        ...base,
        kind: "boolean",
        ...(typeof p.default === "boolean" ? { default: p.default } : {}),
      };
    case "array": {
      const items = record(p.items);
      const options = items ? optionsOf(items.anyOf, items.enum) : null;
      if (!options) return null;
      const initial = Array.isArray(p.default)
        ? p.default.filter(
            (v): v is string => typeof v === "string" && options.some((o) => o.value === v),
          )
        : [];
      return {
        ...base,
        kind: "multi",
        options,
        ...(count(p.minItems) !== undefined ? { minItems: count(p.minItems) } : {}),
        ...(count(p.maxItems) !== undefined ? { maxItems: count(p.maxItems) } : {}),
        ...(initial.length > 0 ? { default: initial } : {}),
      };
    }
    default:
      return null;
  }
}

/**
 * The fields of a form. A field of a kind this chat cannot show is left out; if the agent needs an answer for such a
 * field the form cannot be filled in, which `unsupportedRequired` lists (the caller should decline it).
 */
export function fieldsFromSchema(schema: unknown): {
  title?: string;
  description?: string;
  fields: ElicitationField[];
  unsupportedRequired: string[];
} {
  const s = record(schema);
  const properties = record(s?.properties) ?? {};
  const required = new Set(
    Array.isArray(s?.required) ? s.required.filter((r): r is string => typeof r === "string") : [],
  );
  const fields: ElicitationField[] = [];
  const unsupportedRequired: string[] = [];
  for (const [name, raw] of Object.entries(properties).slice(0, MAX_FIELDS)) {
    const field = fieldFrom(name, raw, required.has(name));
    if (field) fields.push(field);
    else if (required.has(name)) unsupportedRequired.push(name);
  }
  return {
    ...(text(s?.title, 200) ? { title: text(s?.title, 200) } : {}),
    ...(text(s?.description) ? { description: text(s?.description) } : {}),
    fields: linkCustomAnswers(fields),
    unsupportedRequired,
  };
}

/** The endings an agent gives the name of the text field that goes with a choice field: `question_0_custom`. */
const CUSTOM_ENDINGS = ["_custom", "_other", "-custom", "-other", "custom", "other"];

/** Whether a field is a plain text box that could be the "type your own" box of the choice field `owner`. */
function isCustomBoxFor(
  owner: ElicitationField,
  candidate: ElicitationField,
  next: boolean,
): boolean {
  if (candidate.kind !== "text" || candidate.required || candidate.customFor) return false;
  // Anything that checks the text (a format, a pattern) is a field in its own right, not an "Other" box.
  if (candidate.format || candidate.pattern) return false;
  const name = candidate.name.toLowerCase();
  const base = owner.name.toLowerCase();
  if (CUSTOM_ENDINGS.some((ending) => name === base + ending)) return true;
  // Claude Code's adapter asks each question with a companion text field titled "Other" (see its docs); other
  // agents following the same workaround do likewise. It counts only right after the question it belongs to.
  return next && /^(other|custom)\b/i.test(candidate.title.trim());
}

/**
 * Pairs each choice field with the text field the agent sent for typing an answer of its own, so the chat can show
 * the two as one question with an "Other" box. ACP has no field for "or type your own", so this follows what agents
 * do: a text field named like the choice field with `_custom` or `_other` added, or titled "Other" right after it.
 * A text field that is paired this way is answered through its choice field (see `answersToContent`).
 */
export function linkCustomAnswers(fields: ElicitationField[]): ElicitationField[] {
  const linked = fields.map((f) => ({ ...f })) as ElicitationField[];
  linked.forEach((owner, i) => {
    if (owner.kind !== "choice" && owner.kind !== "multi") return;
    const box = linked.find((c, j) => j !== i && isCustomBoxFor(owner, c, j === i + 1));
    if (box && box.kind === "text") {
      owner.custom = box.name;
      box.customFor = owner.name;
    }
  });
  return linked;
}

/** Whether an address is a web page: the only kind an agent may send the user to. */
export function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function formatError(format: TextFormat, value: string): string | null {
  switch (format) {
    case "email":
      return EMAIL.test(value) ? null : "Enter an email address.";
    case "uri":
      try {
        new URL(value);
        return null;
      } catch {
        return "Enter a full web address, such as https://example.com.";
      }
    case "date": {
      const m = DATE.exec(value);
      const date = m ? new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)) : null;
      const real = date && date.getUTCMonth() === +m![2]! - 1 && date.getUTCDate() === +m![3]!;
      return real ? null : "Enter a date as YYYY-MM-DD.";
    }
    case "date-time":
      return /T/.test(value) && !Number.isNaN(Date.parse(value))
        ? null
        : "Enter a date and time, such as 2026-12-31T09:30:00Z.";
  }
}

/** What is wrong with a text for a text field, in the user's words, or null if nothing is. */
function textProblem(field: ElicitationField & { kind: "text" }, value: string): string | null {
  if (field.minLength !== undefined && value.length < field.minLength)
    return `Use at least ${field.minLength} characters.`;
  if (field.maxLength !== undefined && value.length > field.maxLength)
    return `Use at most ${field.maxLength} characters.`;
  if (field.format) {
    const problem = formatError(field.format, value.trim());
    if (problem) return problem;
  }
  if (field.pattern && value.length <= MAX_MATCHED && !matches(field.pattern, value))
    return "That is not in the form the agent asked for.";
  return null;
}

/**
 * Checks the answers against the fields and turns each into the type the agent asked for. A field with a problem has
 * a message in `errors` and is left out of `content`. Answers for names that are not fields are ignored.
 *
 * A choice field with a "type your own" box (see `linkCustomAnswers`) is answered by either: for a single choice the
 * typed text stands in for the choice, and only the text is returned, under the box's name; for a multiple choice the
 * typed text is returned as well as the picks. A problem with the typed text is reported under the choice field.
 */
export function answersToContent(
  fields: readonly ElicitationField[],
  answers: Record<string, string | string[] | undefined>,
): { content: ElicitationContent; errors: Record<string, string> } {
  const content: ElicitationContent = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    // The "type your own" box is answered with its question.
    if (field.kind === "text" && field.customFor) continue;
    const given = answers[field.name];
    const single = typeof given === "string" ? given : undefined;
    const list = Array.isArray(given) ? given.filter((v) => typeof v === "string") : undefined;

    const box =
      (field.kind === "choice" || field.kind === "multi") && field.custom
        ? fields.find(
            (f): f is ElicitationField & { kind: "text" } =>
              f.name === field.custom && f.kind === "text",
          )
        : undefined;
    const typedRaw = box ? answers[box.name] : undefined;
    const typed = typeof typedRaw === "string" && typedRaw.trim() ? typedRaw.trim() : undefined;
    if (box && typed !== undefined) {
      const problem = textProblem(box, typed);
      if (problem) {
        errors[field.name] = problem;
        continue;
      }
      content[box.name] = typed;
      // A single choice is answered by the typed text alone, even if a choice was left picked as well.
      if (field.kind === "choice") continue;
    }

    const blank =
      field.kind === "multi"
        ? !list || list.length === 0
        : single === undefined || single.trim() === "";
    if (blank && field.kind !== "multi") {
      if (field.required)
        errors[field.name] = box ? "Choose one, or type your own." : "This one is needed.";
      continue;
    }
    switch (field.kind) {
      case "text": {
        const value = single!;
        const problem = textProblem(field, value);
        if (problem) errors[field.name] = problem;
        else content[field.name] = value;
        break;
      }
      case "number":
      case "integer": {
        const value = Number(single!.trim());
        if (!Number.isFinite(value)) errors[field.name] = "Enter a number.";
        else if (field.kind === "integer" && !Number.isInteger(value))
          errors[field.name] = "Enter a whole number.";
        else if (field.minimum !== undefined && value < field.minimum)
          errors[field.name] = `Use ${field.minimum} or more.`;
        else if (field.maximum !== undefined && value > field.maximum)
          errors[field.name] = `Use ${field.maximum} or less.`;
        else content[field.name] = value;
        break;
      }
      case "boolean":
        if (single === "true") content[field.name] = true;
        else if (single === "false") content[field.name] = false;
        else errors[field.name] = "Choose yes or no.";
        break;
      case "choice":
        if (field.options.some((o) => o.value === single)) content[field.name] = single!;
        else errors[field.name] = "Choose one of the options.";
        break;
      case "multi": {
        const chosen = [...new Set(list ?? [])];
        // The typed text counts as one more answer.
        const total = chosen.length + (typed === undefined ? 0 : 1);
        if (total === 0) {
          if (field.required || (field.minItems ?? 0) > 0)
            errors[field.name] = box
              ? "Choose at least one, or type your own."
              : "Choose at least one.";
        } else if (!chosen.every((v) => field.options.some((o) => o.value === v)))
          errors[field.name] = "Choose from the options.";
        else if (field.minItems !== undefined && total < field.minItems)
          errors[field.name] = `Choose at least ${field.minItems}.`;
        else if (field.maxItems !== undefined && total > field.maxItems)
          errors[field.name] = `Choose at most ${field.maxItems}.`;
        else if (chosen.length > 0) content[field.name] = chosen;
        break;
      }
    }
  }
  return { content, errors };
}

/**
 * Whether a pattern is one that cannot take forever: not a repeated group holding a repeat, like `(a+)+`, which can
 * make a short text take minutes to check. The pattern is the agent's own wish, and the agent checks the answer too,
 * so one that is not safe to run is simply not enforced here.
 */
function safeToRun(pattern: string): boolean {
  return !/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)[+*{]/.test(pattern);
}

/** Whether the text fits a pattern the agent gave. A pattern that is not valid, or not safe, matches anything. */
function matches(pattern: string, value: string): boolean {
  if (!safeToRun(pattern)) return true;
  try {
    return new RegExp(pattern, "u").test(value);
  } catch {
    return true;
  }
}
