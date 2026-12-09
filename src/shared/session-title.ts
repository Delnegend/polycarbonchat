const GENERIC_TITLE = /^(new session|new chat)\b/i;

/** A meaningful title set by the agent, rather than its placeholder for a new chat. */
export function namedSessionTitle(title: string | null | undefined): string | undefined {
  return title?.trim() && !GENERIC_TITLE.test(title.trimStart()) ? title : undefined;
}

/** The first line a user wrote, shortened for the chat list. */
export function titleFromPrompt(text: string | undefined): string | undefined {
  const line = text?.trim().split(/\r?\n/, 1)[0];
  if (!line) return undefined;
  return line.length > 70 ? `${line.slice(0, 70)}…` : line;
}
