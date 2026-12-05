import { homedir } from "node:os";
import * as path from "node:path";

import type * as acp from "@agentclientprotocol/sdk";
import * as vscode from "vscode";

import { fuzzyScore } from "../shared/fuzzy";
import type { EditorContext, FileHit } from "../shared/protocol";

const EXCLUDE = "**/{node_modules,.git,dist,out,build,target,.next,.venv,__pycache__,coverage}/**";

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

function toHit(file: string, root: string | undefined): FileHit {
  const relative = root ? path.relative(root, file) : file;
  return {
    path: file,
    name: path.basename(file),
    dir: path.dirname(relative) === "." ? "" : path.dirname(relative),
  };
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

export class FileIndex {
  private cache: { at: number; files: string[] } | null = null;

  private async files(): Promise<string[]> {
    if (this.cache && Date.now() - this.cache.at < 15_000) return this.cache.files;
    const uris = await vscode.workspace.findFiles("**/*", EXCLUDE, 10_000);
    const files = uris.map((u) => u.fsPath);
    this.cache = { at: Date.now(), files };
    return files;
  }

  async search(query: string, limit = 30): Promise<FileHit[]> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const trimmed = query.trim();
    if (!trimmed)
      return openTabPaths()
        .slice(0, limit)
        .map((f) => toHit(f, root));
    const files = await this.files();
    return files
      .map((file) => ({
        file,
        score: fuzzyScore(trimmed, root ? path.relative(root, file) : file),
      }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => toHit(entry.file, root));
  }
}

/** Serves old/new text for the side-by-side diff editor. */
export class DiffContent implements vscode.TextDocumentContentProvider {
  static readonly scheme = "cairn-diff";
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
