# PolycarbonChat Companion

A small companion to [PolycarbonChat](https://github.com/Delnegend/polycarbonchat).

PolycarbonChat can play a sound when an agent finishes, needs your answer, or hits an error. VS Code has no way for an
extension to play a sound, and when you use PolycarbonChat over Remote SSH, in a dev container or in WSL, PolycarbonChat runs on the
other machine, where your speakers are out of reach.

This extension always runs on your own computer. Install it there, and PolycarbonChat asks it to play the sound.

- Nothing to configure. Whether sounds play at all, and when, is PolycarbonChat's `polycarbonchat.sounds` setting.
- Run **PolycarbonChat Companion: Test the sounds** from the Command Palette to check your speakers.
- It uses the sound player your system already has: `afplay` on macOS, PowerShell on Windows, and `paplay`,
  `pw-play`, `aplay`, `play`, `ffplay` or `canberra-gtk-play` on Linux.

Without this extension, PolycarbonChat plays the sounds in its own chat view instead, which works as long as that view is open.

## The browser tools

VS Code's integrated browser belongs to your own VS Code, so PolycarbonChat can only reach it through this extension. When
you turn on PolycarbonChat's `polycarbonchat.browser` setting, agents get tools to open a page, read it, click, type, take
screenshots and read its console and network, and this extension carries them out in the integrated browser. They are off
until you turn them on, and they can open `http` and `https` addresses only.

The browser tools are adapted from [Integrated Browser MCP](https://github.com/thimo/vscode-integrated-browser-mcp) by
Thimo Jansen (MIT licence). See `THIRD-PARTY-NOTICES.md`.
