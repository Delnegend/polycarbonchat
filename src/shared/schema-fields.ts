import { z } from "zod/v4";

/** Text that can be stored and passed to a program: no NUL character. */
export const isText = (value: unknown): value is string =>
  typeof value === "string" && !value.includes("\0");

export const text = (error: string) => z.string({ error }).refine(isText, { error });

/** A plain object: not null, not a list. */
export const plainObject = (error: string) =>
  z.custom<Record<string, unknown>>(
    (value) => value !== null && typeof value === "object" && !Array.isArray(value),
    error,
  );

/**
 * Named values, such as environment variables or request headers. Names have no `=`, space or NUL. Parsed as entries so
 * Zod keeps every valid name, including `__proto__`.
 */
export const namedValues = (objectError: string, entryError = objectError) =>
  plainObject(objectError)
    .transform((object) => Object.entries(object))
    .pipe(z.array(z.tuple([z.string().regex(/^[^=\s\0]+$/, entryError), text(entryError)])))
    .transform((entries) => Object.fromEntries(entries));
