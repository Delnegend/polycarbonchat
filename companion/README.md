# Cairn Sounds

A small companion to [Cairn](https://github.com/Delnegend/cairn).

Cairn can play a sound when an agent finishes, needs your answer, or hits an error. VS Code has no way for an
extension to play a sound, and when you use Cairn over Remote SSH, in a dev container or in WSL, Cairn runs on the
other machine, where your speakers are out of reach.

This extension always runs on your own computer. Install it there, and Cairn asks it to play the sound.

- Nothing to configure. Whether sounds play at all, and when, is Cairn's `cairn.sounds` setting.
- Run **Cairn Sounds: Test the sounds** from the Command Palette to check your speakers.
- It uses the sound player your system already has: `afplay` on macOS, PowerShell on Windows, and `paplay`,
  `pw-play`, `aplay`, `play`, `ffplay` or `canberra-gtk-play` on Linux.

Without this extension, Cairn plays the sounds in its own chat view instead, which works as long as that view is open.
