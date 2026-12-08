import * as path from "node:path";

import * as vscode from "vscode";

import { configuredAgents } from "../shared/agents";
import type { AgentConfig, Attachment } from "../shared/protocol";
import { AgentManager } from "./agent-manager";
import { AgentSetup } from "./agent-setup";
import { ChatHost } from "./chat-host";
import { findAgents } from "./find-agents";
import type { SoundKind } from "../shared/attention";
import { OsNotifier, NoticeSender, companionNoticeOutput, noticeMode } from "./notifications";
import { OsSoundPlayer, SoundPlayer, chatViewOutput, companionOutput, soundMode } from "./sounds";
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
  const log = vscode.window.createOutputChannel("PolycarbonChat", { log: true });
  const manager = new AgentManager(context, log);
  activeManager = manager;
  const diffs = new DiffContent();
  const remote =
    context.extension.extensionKind === vscode.ExtensionKind.Workspace ||
    vscode.env.uiKind === vscode.UIKind.Web;
  const osPlayer = new OsSoundPlayer({ log: (line) => log.info(line) });
  const soundsOn =
    soundMode(vscode.workspace.getConfiguration("polycarbonchat").get("sounds")) !== "off";
  // The chat is kept alive in the background only where it has to play the sounds, because that costs memory. This
  // is read once, when the view is made, so changing the setting takes a reload to take effect.
  // Which agents the user has, and which installed ones are not set up yet (offered on the start page).
  const agentSetup = new AgentSetup({
    read: () =>
      configuredAgents(
        vscode.workspace.getConfiguration("polycarbonchat").get<AgentConfig[]>("agents"),
      ),
    write: (agents) =>
      vscode.workspace
        .getConfiguration("polycarbonchat")
        .update("agents", agents, vscode.ConfigurationTarget.Global),
    dismissed: {
      read: () => context.globalState.get<string[]>("dismissedAgentSuggestions") ?? [],
      write: (ids) => context.globalState.update("dismissedAgentSuggestions", ids),
    },
  });
  const host = new ChatHost(
    context.extensionUri,
    manager,
    new FileIndex(),
    diffs,
    remote && soundsOn,
    agentSetup,
  );
  manager.onAttention = () => void host.reveal();
  const soundFile = (kind: SoundKind) =>
    vscode.Uri.joinPath(context.extensionUri, "media", "sounds", `${kind}.wav`).fsPath;
  // Where PolycarbonChat runs is not where the user is when it is used over Remote SSH, in a dev container or in a browser.
  // There its own speakers are out of reach, so it asks the companion extension (which VS Code runs on the user's
  // machine) and failing that the chat view (which always runs there).
  const sounds = new SoundPlayer({
    // Read each time, so changing the setting takes effect at once.
    mode: () => soundMode(vscode.workspace.getConfiguration("polycarbonchat").get("sounds")),
    focused: () => vscode.window.state.focused,
    outputs: remote
      ? [
          companionOutput((command, ...args) => vscode.commands.executeCommand(command, ...args), {
            log: (line) => log.info(line),
          }),
          chatViewOutput((kind) => host.playSound(kind)),
        ]
      : [(kind) => osPlayer.play(soundFile(kind))],
  });
  manager.onSound = (kind) => sounds.play(kind);

  // The same moments also get a desktop notification. In a window on the user's machine the system's own program
  // shows it; over Remote SSH or in a dev container only the companion extension can, so without it there is none.
  const osNotifier = new OsNotifier({ log: (line) => log.info(line) });
  const notices = new NoticeSender({
    mode: () =>
      noticeMode(vscode.workspace.getConfiguration("polycarbonchat").get("notifications")),
    focused: () => vscode.window.state.focused,
    outputs: remote
      ? [
          companionNoticeOutput(
            (command, ...args) => vscode.commands.executeCommand(command, ...args),
            { log: (line) => log.info(line) },
          ),
        ]
      : [(notice) => osNotifier.show(notice)],
  });
  manager.onNotice = (notice) => notices.send(notice);

  context.subscriptions.push(
    log,
    manager,
    host,
    vscode.workspace.registerTextDocumentContentProvider(DiffContent.scheme, diffs),
    vscode.window.registerWebviewViewProvider(ChatHost.viewType, host, host.registrationOptions()),
    vscode.commands.registerCommand("polycarbonchat.newChat", async () => {
      await host.reveal();
      const agentId = manager.defaultAgentId();
      if (!agentId) return;
      try {
        host.focusSession(await manager.newSession(agentId));
      } catch (error) {
        void vscode.window.showErrorMessage(
          `PolycarbonChat: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),
    vscode.commands.registerCommand("polycarbonchat.findAgents", () =>
      findAgents(agentSetup, () => void host.offerAgents()),
    ),
    vscode.commands.registerCommand("polycarbonchat.openInEditor", () => host.openPanel()),
    vscode.commands.registerCommand("polycarbonchat.focus", () => host.reveal()),
    vscode.commands.registerCommand("polycarbonchat.addSelection", async () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) await host.attachToComposer(selectionAttachment(editor));
    }),
    vscode.commands.registerCommand(
      "polycarbonchat.addFile",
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
    vscode.commands.registerCommand("polycarbonchat.openSettings", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "polycarbonchat"),
    ),
  );
}

export function deactivate(): Promise<void> | undefined {
  return activeManager?.shutdown();
}
