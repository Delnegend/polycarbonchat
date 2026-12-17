/** The longest reply still taken for a warning. A long answer that happens to open with a warning sign is an answer. */
const MAX_WARNING_LENGTH = 400;

/**
 * Some agents report a problem (a quota that ran out, say) as an ordinary reply that opens with a warning sign. This
 * returns what such a reply says, without the sign, so it can be shown as a warning; null for any other reply.
 * Only a short, single-paragraph reply counts.
 */
export function streamedWarning(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > MAX_WARNING_LENGTH || /\r|\n/.test(trimmed)) return null;
  const message = /^⚠️?\s*(\S.*)$/u.exec(trimmed)?.[1];
  return message ?? null;
}
