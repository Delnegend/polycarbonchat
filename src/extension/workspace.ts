import { homedir } from "node:os";
import * as path from "node:path";

import type * as acp from "@agentclientprotocol/sdk/unstable";
import * as vscode from "vscode";

import { rankFiles } from "../shared/fuzzy";
import type { EditorContext, FileHit } from "../shared/protocol";

/** Folders that are never worth searching, whatever the user's settings say. */
const ALWAYS_EXCLUDED = [
  "node_modules",
  ".git",
  "dist",
  "out",
  "build",
  "target",
  ".next",
  ".venv",
  "__pycache__",
  "coverage",
].map((folder) => `**/${folder}/**`);

/** How many files the `@` search can hold. Ranking 50,000 of them takes a few milliseconds. */
const MAX_FILES = 50_000;

/** How old the list of files may get before a fresh one is gathered in the background. */
const REFRESH_AFTER_MS = 15_000;

/**
 * One glob that skips the usual build folders and whatever the user has hidden in `files.exclude` and
 * `search.exclude`. Only plain on/off entries count; a pattern with braces or commas of its own cannot be placed
 * inside the list.
 */
export function excludeGlob(...settings: (Record<string, unknown> | undefined)[]): string {
  const patterns = new Set(ALWAYS_EXCLUDED);
  for (const setting of settings) {
    for (const [pattern, on] of Object.entries(setting ?? {})) {
      if (on === true && !/[{},]/.test(pattern)) patterns.add(pattern);
    }
  }
  return `{${[...patterns].join(",")}}`;
}

export function getContext(): EditorContext {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const active = vscode.window.activeTextEditor?.document.uri;
  const activeFolder = active ? vscode.workspace.getWorkspaceFolder(active) : undefined;
  const cwd = (activeFolder ?? folders[0])?.uri.fsPath ?? homedir();
  return {
    workspaceName: vscode.workspace.name ?? null,
    folders: folders.map((f) => f.uri.fsPath),
    cwd,
  };
}

export async function readTextFile(
  request: acp.ReadTextFileRequest,
): Promise<acp.ReadTextFileResponse> {
  const document = await vscode.workspace.openTextDocument(vscode.Uri.file(request.path));
  let content = document.getText();
  if (request.line != null || request.limit != null) {
    const lines = content.split(/\r?\n/);
    const start = Math.max((request.line ?? 1) - 1, 0);
    content = lines
      .slice(start, request.limit != null ? start + request.limit : undefined)
      .join("\n");
  }
  return { content };
}

export async function writeTextFile(request: acp.WriteTextFileRequest): Promise<void> {
  const uri = vscode.Uri.file(request.path);
  let exists = true;
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    exists = false;
  }
  if (!exists) {
    await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(request.path)));
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(request.content));
    return;
  }
  const document = await vscode.workspace.openTextDocument(uri);
  const edit = new vscode.WorkspaceEdit();
  edit.replace(
    uri,
    document.validateRange(new vscode.Range(0, 0, Number.MAX_SAFE_INTEGER, 0)),
    request.content,
  );
  await vscode.workspace.applyEdit(edit);
  await document.save();
}

export async function openFile(filePath: string, line?: number): Promise<void> {
  const uri = vscode.Uri.file(filePath);
  const position = new vscode.Position(Math.max((line ?? 1) - 1, 0), 0);
  await vscode.window.showTextDocument(uri, {
    selection: new vscode.Range(position, position),
    preview: true,
  });
}

function toHit(file: string, root: string | undefined, open = false): FileHit {
  const relative = root ? path.relative(root, file) : file;
  return {
    path: file,
    name: path.basename(file),
    dir: path.dirname(relative) === "." ? "" : path.dirname(relative),
    ...(open ? { open } : {}),
  };
}

/**
 * The files that end with a path, such as `components/chat/mcp-form.tsx` or just `mcp-form.tsx`, matched on whole
 * folder names (so `form.tsx` does not match `mcp-form.tsx`). The ones nearest the top come first.
 */
export function filesEndingWith(files: readonly string[], suffix: string): string[] {
  const wanted = suffix.replace(/\\/g, "/").replace(/^(\.\/)+|^\/+/g, "");
  if (!wanted) return [];
  const depth = (file: string) => file.split(/[\\/]/).length;
  return files
    .filter((file) => {
      const normal = file.replace(/\\/g, "/");
      return normal === wanted || normal.endsWith(`/${wanted}`);
    })
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
}

async function exists(file: string): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(file));
    return true;
  } catch {
    return false;
  }
}

/**
 * Which file a path in a message means. An agent often writes a file by its name alone (`mcp-form.tsx`), or leaves off
 * the folders above it, so the path the chat built from the workspace folder may not exist. If it does not, the files
 * of the workspace that end with it are the candidates. Empty when there is nothing to open: no such file, or the
 * missing path is outside the workspace, where guessing could open the wrong file.
 */
export async function resolveFile(requested: string, index: FileIndex): Promise<string[]> {
  if (await exists(requested)) return [requested];
  const roots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
  const root = roots.find(
    (r) => requested.startsWith(r + path.sep) || requested.startsWith(`${r}/`),
  );
  if (!root) return [];
  return index.endingWith(path.relative(root, requested));
}

function openTabPaths(): string[] {
  const seen = new Set<string>();
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (input instanceof vscode.TabInputText && input.uri.scheme === "file")
        seen.add(input.uri.fsPath);
    }
  }
  return [...seen];
}

/** How many files an empty `@` offers at least: the open ones, filled up with the workspace's top files. */
const EMPTY_QUERY_FILES = 12;

export class FileIndex {
  private cache: { at: number; files: string[] } | null = null;
  /** The shallowest files of `cache` (see `topFiles`), worked out once per scan. */
  private top: { of: string[]; files: string[] } | null = null;
  private scan: Promise<string[]> | null = null;
  private latest = 0;

  /** Gathers the files. Only one scan runs at a time, however many searches are waiting for it. */
  private refresh(): Promise<string[]> {
    this.scan ??= (async () => {
      const config = vscode.workspace.getConfiguration();
      const uris = await vscode.workspace.findFiles(
        "**/*",
        excludeGlob(config.get("files.exclude"), config.get("search.exclude")),
        MAX_FILES,
      );
      const files = uris.map((u) => u.fsPath);
      this.cache = { at: Date.now(), files };
      return files;
    })().finally(() => {
      this.scan = null;
    });
    return this.scan;
  }

  /**
   * The files to search. Once there is a list it is used at once, even a stale one, while a fresh one is gathered
   * in the background, so a search never waits for a scan of the whole workspace except the very first.
   */
  private files(): Promise<string[]> | string[] {
    if (!this.cache) return this.refresh();
    if (Date.now() - this.cache.at > REFRESH_AFTER_MS) void this.refresh().catch(() => undefined);
    return this.cache.files;
  }

  /** The files nearest the top of the workspace (fewest folders above them, then by name), worked out once per scan. */
  private topFiles(files: string[], root: string | undefined): string[] {
    if (this.top?.of === files) return this.top.files;
    const depth = (relative: string) => relative.split(/[\\/]/).length;
    const ranked = files
      .map((file) => ({ file, relative: root ? path.relative(root, file) : file }))
      .sort((a, b) => depth(a.relative) - depth(b.relative) || a.relative.localeCompare(b.relative))
      .slice(0, EMPTY_QUERY_FILES * 5)
      .map((entry) => entry.file);
    this.top = { of: files, files: ranked };
    return ranked;
  }

  /**
   * What to suggest before the user has typed anything: the files open in editor tabs, then, if there are few of
   * them (or none, which used to leave the box empty and so never shown), the files nearest the top of the
   * workspace, where READMEs and manifests sit. With tabs open it does not wait for the first scan: it shows the
   * tabs, and the scan is ready for next time. A scan that fails leaves just the tabs.
   */
  private async starting(mine: number, root: string | undefined, limit: number) {
    const open = openTabPaths().slice(0, limit);
    const hits = open.map((file) => toHit(file, root, true));
    const want = Math.min(limit, EMPTY_QUERY_FILES);
    if (hits.length >= want) return hits;
    if (hits.length > 0 && !this.cache) {
      void this.refresh().catch(() => undefined);
      return hits;
    }
    let files: string[];
    try {
      files = await this.files();
    } catch {
      return hits;
    }
    if (mine !== this.latest) return null;
    const have = new Set(open);
    const more = this.topFiles(files, root)
      .filter((file) => !have.has(file))
      .slice(0, want - hits.length);
    return [...hits, ...more.map((file) => toHit(file, root))];
  }

  /**
   * The files that end with a path (see `filesEndingWith`). A file the agent only just wrote may be missing from the
   * list, so when nothing matches, a fresh list is gathered and tried once more.
   */
  async endingWith(suffix: string): Promise<string[]> {
    const found = filesEndingWith(await this.files(), suffix);
    return found.length ? found : filesEndingWith(await this.refresh(), suffix);
  }

  /** The best matches, or null if a newer search has started meanwhile (its answer is the one wanted). */
  async search(query: string, limit = 30): Promise<FileHit[] | null> {
    const mine = ++this.latest;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const trimmed = query.trim();
    if (!trimmed) return this.starting(mine, root, limit);
    const files = await this.files();
    if (mine !== this.latest) return null;
    return rankFiles(
      files,
      trimmed,
      (file) => (root ? path.relative(root, file) : file),
      limit,
    ).map((file) => toHit(file, root));
  }
}

/** Serves old/new text for the side-by-side diff editor. */
export class DiffContent implements vscode.TextDocumentContentProvider {
  static readonly scheme = "polycarbonchat-diff";
  private readonly docs = new Map<string, string>();
  private counter = 0;

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.docs.get(uri.path.split("/")[1] ?? "") ?? "";
  }

  async open(filePath: string, oldText: string | null, newText: string): Promise<void> {
    const id = String(++this.counter);
    const name = path.basename(filePath);
    this.docs.set(`${id}-old`, oldText ?? "");
    this.docs.set(`${id}-new`, newText);
    const left = vscode.Uri.from({ scheme: DiffContent.scheme, path: `/${id}-old/${name}` });
    const right = vscode.Uri.from({ scheme: DiffContent.scheme, path: `/${id}-new/${name}` });
    await vscode.commands.executeCommand(
      "vscode.diff",
      left,
      right,
      `${name} (${oldText === null ? "new file" : "agent changes"})`,
    );
  }
}
