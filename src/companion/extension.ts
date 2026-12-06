/**
 * "PolycarbonChat Sounds": a tiny companion to PolycarbonChat. VS Code has no way for an extension to play a sound, and over Remote SSH,
 * in a dev container or in WSL PolycarbonChat runs on the other machine, out of reach of the user's speakers. This extension is
 * marked to always run on the user's own machine, and plays the sound when PolycarbonChat asks. VS Code sends a command to
 * whichever machine has it, so PolycarbonChat only has to run `polycarbonchatSounds.play`.
 */
import * as vscode from "vscode";

import { SOUND_KINDS, isSoundKind, type SoundKind } from "../shared/attention";
import { COMPANION_PLAY_COMMAND, OsSoundPlayer } from "../extension/sounds";

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("PolycarbonChat Sounds", { log: true });
  const player = new OsSoundPlayer({ log: (line) => log.info(line) });
  const file = (kind: SoundKind) =>
    vscode.Uri.joinPath(context.extensionUri, "media", "sounds", `${kind}.wav`).fsPath;

  context.subscriptions.push(
    log,
    // Answers PolycarbonChat: true once the sound was played, so PolycarbonChat knows it need not try anything else.
    vscode.commands.registerCommand(COMPANION_PLAY_COMMAND, async (kind: unknown) =>
      isSoundKind(kind) ? player.play(file(kind)) : false,
    ),
    // For the user to check that their speakers work, from the Command Palette.
    vscode.commands.registerCommand("polycarbonchatSounds.test", async () => {
      for (const kind of SOUND_KINDS) {
        if (!(await player.play(file(kind)))) {
          void vscode.window.showWarningMessage(
            "PolycarbonChat Sounds could not play a sound: no sound player was found on this computer.",
          );
          return;
        }
      }
    }),
  );
}

export function deactivate(): void {}
