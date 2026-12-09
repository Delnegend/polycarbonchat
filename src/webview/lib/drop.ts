import { uriToPath } from "@shared/session";

/** A file the user dragged into the chat. */
export type DroppedFile = { path: string; name: string };

/** Addresses of files, one per line, as a drag carries them. Lines that are empty or comments are skipped. */
function uris(list: string): string[] {
  return list
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * The files in a drag from VS Code's Explorer or another program. They arrive as addresses: `file://` ones, and
 * `vscode-remote://` ones when the window is connected to another machine (where the path is what the agent needs).
 * Anything else (a web page's address, say) is not a file and is left out, and so is a file listed twice.
 */
export function droppedFiles(uriList: string): DroppedFile[] {
  const seen = new Set<string>();
  const files: DroppedFile[] = [];
  for (const uri of uris(uriList)) {
    let path: string;
    if (uri.startsWith("file://")) {
      path = uriToPath(uri);
    } else if (uri.startsWith("vscode-remote://")) {
      try {
        path = decodeURIComponent(new URL(uri).pathname);
      } catch {
        continue;
      }
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    } else {
      continue;
    }
    if (!path || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, name: path.split(/[\\/]/).filter(Boolean).pop() ?? path });
  }
  return files;
}

/** The biggest image that is sent along, in bytes: past this the message is slow and many agents refuse it. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * The addresses a drag carries, from whichever form it holds them in: the standard list, or the one VS Code's
 * Explorer adds (a JSON list). `read` gives the data of one type, or an empty text.
 */
export function uriListOf(read: (type: string) => string): string {
  const list = read("text/uri-list");
  if (list.trim()) return list;
  try {
    const parsed: unknown = JSON.parse(read("resourceurls") || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((u): u is string => typeof u === "string").join("\n")
      : "";
  } catch {
    return "";
  }
}
