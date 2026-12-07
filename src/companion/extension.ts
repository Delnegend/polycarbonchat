/**
 * "PolycarbonChat Companion": a tiny companion to PolycarbonChat. VS Code has no way for an extension to play a sound, and over Remote SSH,
 * in a dev container or in WSL PolycarbonChat runs on the other machine, out of reach of the user's speakers. This extension is
 * marked to always run on the user's own machine, and plays the sound when PolycarbonChat asks. VS Code sends a command to
 * whichever machine has it, so PolycarbonChat only has to run `polycarbonchatCompanion.play`.
 *
 * The same goes for VS Code's integrated browser, which belongs to the user's own VS Code: the browser tools an agent is
 * given are carried out here, when PolycarbonChat runs `polycarbonchatCompanion.browser` (see `browser/`).
 */
import * as vscode from "vscode";

import { SOUND_KINDS, isSoundKind, type SoundKind } from "../shared/attention";
import { BROWSER_COMMAND, isBrowserCall } from "../shared/browser";
import { COMPANION_PLAY_COMMAND, OsSoundPlayer } from "../extension/sounds";
import { launchEditorBrowser } from "./browser/launch";
import { BrowserService } from "./browser/service";

/** An address on this very computer, which a remote window can only reach once VS Code has forwarded its port. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

async function reachable(url: string): Promise<string> {
  try {
    if (!LOCAL_HOSTS.has(new URL(url).hostname)) return url;
    return (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString();
  } catch {
    return url;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("PolycarbonChat Companion", { log: true });
  const player = new OsSoundPlayer({ log: (line) => log.info(line) });
  const file = (kind: SoundKind) =>
    vscode.Uri.joinPath(context.extensionUri, "media", "sounds", `${kind}.wav`).fsPath;

  const browser = new BrowserService({
    launch: () => launchEditorBrowser((line) => log.info(line)),
    resolveUrl: reachable,
  });

  context.subscriptions.push(
    log,
    // The browser tools: a call from PolycarbonChat, answered with what the tool found or why it could not.
    vscode.commands.registerCommand(BROWSER_COMMAND, (call: unknown) =>
      isBrowserCall(call)
        ? browser.call(call)
        : { ok: false, error: "That is not a browser call." },
    ),
    // The browser tab this opened is closed with the window.
    { dispose: () => void browser.call({ tool: "browser_close", args: {} }) },
    // Answers PolycarbonChat: true once the sound was played, so PolycarbonChat knows it need not try anything else.
    vscode.commands.registerCommand(COMPANION_PLAY_COMMAND, async (kind: unknown) =>
      isSoundKind(kind) ? player.play(file(kind)) : false,
    ),
    // For the user to check that their speakers work, from the Command Palette.
    vscode.commands.registerCommand("polycarbonchatCompanion.test", async () => {
      for (const kind of SOUND_KINDS) {
        if (!(await player.play(file(kind)))) {
          void vscode.window.showWarningMessage(
            "PolycarbonChat Companion could not play a sound: no sound player was found on this computer.",
          );
          return;
        }
      }
    }),
  );
}

export function deactivate(): void {}
