export type AnsiSegment = { text: string; className?: string; color?: string };

const COLORS = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;

const FALLBACK: Record<string, string> = {
  black: "#6e7681",
  red: "#e5534b",
  green: "#3fb950",
  yellow: "#d29922",
  blue: "#58a6ff",
  magenta: "#bc8cff",
  cyan: "#39c5cf",
  white: "#b1bac4",
};

function colorVar(name: string, bright: boolean): string {
  const key = bright ? `bright${name[0]?.toUpperCase()}${name.slice(1)}` : name;
  return `var(--vscode-terminal-ansi${key[0]?.toUpperCase()}${key.slice(1)}, ${FALLBACK[name]})`;
}

// oxlint-disable-next-line no-control-regex -- escape sequences are the point
const SGR = /\u001b\[([0-9;]*)m/g;
// Everything else that starts an escape sequence (cursor moves, erases, titles) is dropped.
// oxlint-disable-next-line no-control-regex -- escape sequences are the point
const OTHER = /\u001b\[[0-9;?]*[A-Za-ln-z]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)|\r(?!\n)/g;

/** Splits terminal output into styled pieces. Handles basic colours, bold and dim. */
export function parseAnsi(input: string): AnsiSegment[] {
  const text = input.replace(OTHER, "");
  const segments: AnsiSegment[] = [];
  let color: string | undefined;
  let bold = false;
  let dim = false;
  let last = 0;

  const emit = (end: number) => {
    const chunk = text.slice(last, end);
    if (!chunk) return;
    const className = [bold ? "ansi-bold" : "", dim ? "ansi-dim" : ""].filter(Boolean).join(" ");
    segments.push({ text: chunk, className: className || undefined, color });
  };

  for (const match of text.matchAll(SGR)) {
    emit(match.index);
    last = match.index + match[0].length;
    const codes = (match[1] ?? "").split(";").map((n) => Number(n || 0));
    for (const code of codes) {
      if (code === 0) {
        color = undefined;
        bold = false;
        dim = false;
      } else if (code === 1) bold = true;
      else if (code === 2) dim = true;
      else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code >= 30 && code <= 37) color = colorVar(COLORS[code - 30]!, false);
      else if (code >= 90 && code <= 97) color = colorVar(COLORS[code - 90]!, true);
      else if (code === 39) color = undefined;
    }
  }
  emit(text.length);
  return segments;
}

export function stripAnsi(input: string): string {
  return input.replace(SGR, "").replace(OTHER, "");
}
