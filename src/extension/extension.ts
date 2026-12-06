import * as path from "node:path";

import * as vscode from "vscode";

import type { Attachment } from "../shared/protocol";
import { AgentManager } from "./agent-manager";
import { ChatHost } from "./chat-host";
import { SoundPlayer, soundMode } from "./sounds";
import { DiffContent, FileIndex } from "./workspace";

function selectionAttachment(editor: vscode.TextEditor): Attachment {
  const { document, selection } = editor;
  const file = document.uri.fsPath;
  const name = path.basename(file);
  if (selection.isEmpty) return { type: "file", path: file, name };
  const endLine =
    selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line
      : selection.end.line + 1;
  return {
    type: "selection",
    path: file,
    name,
    startLine: selection.start.line + 1,
    endLine,
    text: document.getText(selection),
  };
}

let activeManager: AgentManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Cairn", { log: true });
  const manager = new AgentManager(context, log);
  activeManager = manager;
  const diffs = new DiffContent();
  const host = new ChatHost(context.extensionUri, manager, new FileIndex(), diffs);
  manager.onAttention = () => void host.reveal();
  const sounds = new SoundPlayer({
    file: (kind) =>
      vscode.Uri.joinPath(context.extensionUri, "media", "sounds", `${kind}.wav`).fsPath,
    // Read each time, so changing the setting takes effect at once.
    mode: () => soundMode(vscode.workspace.getConfiguration("cairn").get("sounds")),
    focused: () => vscode.window.state.focused,
    log: (line) => log.info(line),
  });
  manager.onSound = (kind) => sounds.play(kind);

  context.subscriptions.push(
    log,
    manager,
    host,
    vscode.workspace.registerTextDocumentContentProvider(DiffContent.scheme, diffs),
    vscode.window.registerWebviewViewProvider(ChatHost.viewType, host),
    vscode.commands.registerCommand("cairn.newChat", async () => {
      await host.reveal();
      const agentId = manager.defaultAgentId();
      if (!agentId) return;
      try {
        host.focusSession(await manager.newSession(agentId));
      } catch (error) {
        void vscode.window.showErrorMessage(
          `Cairn: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
    vscode.commands.registerCommand("cairn.openInEditor", () => host.openPanel()),
    vscode.commands.registerCommand("cairn.focus", () => host.reveal()),
    vscode.commands.registerCommand("cairn.addSelection", async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) await host.attachToComposer(selectionAttachment(editor));
    }),
    vscode.commands.registerCommand(
      "cairn.addFile",
      async (uri?: vscode.Uri, selected?: vscode.Uri[]) => {
        const targets = selected?.length ? selected : uri ? [uri] : [];
        const fallback = vscode.window.activeTextEditor?.document.uri;
        for (const target of targets.length > 0 ? targets : fallback ? [fallback] : []) {
          await host.attachToComposer({
            type: "file",
            path: target.fsPath,
            name: path.basename(target.fsPath),
          });
        }
      },
    ),
    vscode.commands.registerCommand("cairn.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "cairn"),
    ),
  );
}

export function deactivate(): Promise<void> | undefined {
  return activeManager?.shutdown();
}
