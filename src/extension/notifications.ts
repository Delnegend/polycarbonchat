import type { spawn as nodeSpawn } from "node:child_process";

import type { Notice } from "../shared/attention";
import { companionCall } from "./companion";
import { CommandRunner, type Command } from "./os-command";
import type { SoundMode } from "./sounds";

/** When to show desktop notifications: always, only while VS Code is not the window being used, or never. */
export type NoticeMode = SoundMode;

/** Notifications while you are looking at the chat are noise, so by default they wait until you are elsewhere. */
export function noticeMode(value: unknown): NoticeMode {
  return value === "always" || value === "off" ? value : "unfocused";
}

// The text of a notification goes in as program arguments or environment variables, never inside a script that is
// parsed, so nothing the agent wrote (a chat title, a command it asks to run) can be read as a command.
const TITLE_VARIABLE = "POLYCARBONCHAT_NOTICE_TITLE";
const BODY_VARIABLE = "POLYCARBONCHAT_NOTICE_BODY";

/** The id Windows shows toasts under. PowerShell's own is used because Windows drops toasts from unknown programs. */
const WINDOWS_APP_ID =
  "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

const WINDOWS_TOAST = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text = $xml.GetElementsByTagName('text')
$text.Item(0).AppendChild($xml.CreateTextNode($env:${TITLE_VARIABLE})) | Out-Null
$text.Item(1).AppendChild($xml.CreateTextNode($env:${BODY_VARIABLE})) | Out-Null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${WINDOWS_APP_ID}').Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;

const MAC_SCRIPT =
  "on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run";

/**
 * The programs that can show a notification on this system, best first. Windows and macOS each have one built in.
 * Linux has several, depending on the desktop, so they are tried in turn.
 */
export function notifiersFor(platform: NodeJS.Platform, { title, body }: Notice): Command[] {
  if (platform === "darwin") {
    return [{ command: "osascript", args: ["-e", MAC_SCRIPT, title, body] }];
  }
  if (platform === "win32") {
    return [
      {
        command: "powershell",
        args: ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_TOAST],
        env: { [TITLE_VARIABLE]: title, [BODY_VARIABLE]: body },
      },
    ];
  }
  return [
    { command: "notify-send", args: ["--app-name=PolycarbonChat", "--", title, body] },
    { command: "kdialog", args: ["--title", title, "--passivepopup", body, "10"] },
    { command: "zenity", args: ["--notification", `--text=${title}\n${body}`] },
  ];
}

/**
 * Shows a desktop notification with whatever program this system has. It never throws: a notification is a
 * nicety, and a system with no way to show one gets nothing (and one line in the log).
 */
export class OsNotifier {
  private readonly runner: CommandRunner;

  constructor(
    private readonly options: {
      log?: (line: string) => void;
      platform?: NodeJS.Platform;
      spawn?: typeof nodeSpawn;
      now?: () => number;
    } = {},
  ) {
    // Showing one takes a moment at most, so a program still going after ten seconds is stuck. A system that could
    // not show one is looked at again after a minute, in case the user has since installed a program that can.
    this.runner = new CommandRunner({
      spawn: options.spawn,
      now: options.now,
      giveUpAfterMs: 10_000,
      retryAfterMs: 60_000,
    });
  }

  /** True if a program showed the notification. */
  show(notice: Notice): Promise<boolean> {
    return this.runner.run(notifiersFor(this.options.platform ?? process.platform, notice), () =>
      this.options.log?.(
        "Desktop notifications are off: no program on this system could show one (on Linux, install libnotify's notify-send).",
      ),
    );
  }
}

/** One way of showing a notification. True if it did, so the next way is not needed. */
export type NoticeOutput = (notice: Notice) => Promise<boolean> | boolean;

/** The same notification is not shown again within this long, so a burst of events is one notification. */
const REPEAT_AFTER_MS = 1500;

/**
 * Decides whether a notification is wanted (the setting, whether VS Code is in the foreground, whether the same one
 * just showed) and then tries the ways of showing it in order until one works. It never throws and never waits.
 */
export class NoticeSender {
  private readonly last = new Map<string, number>();

  constructor(
    private readonly options: {
      mode: () => NoticeMode;
      focused: () => boolean;
      outputs: NoticeOutput[];
      now?: () => number;
    },
  ) {}

  send(notice: Notice): void {
    const { mode, focused, now = Date.now } = this.options;
    if (mode() === "off") return;
    if (mode() === "unfocused" && focused()) return;
    const at = now();
    const key = `${notice.kind}\n${notice.title}`;
    const before = this.last.get(key);
    if (before !== undefined && at - before < REPEAT_AFTER_MS) return;
    // Only recent entries matter, so the map does not grow with every chat that ever finished.
    for (const [other, when] of this.last)
      if (at - when >= REPEAT_AFTER_MS) this.last.delete(other);
    this.last.set(key, at);
    void this.deliver(notice);
  }

  private async deliver(notice: Notice): Promise<void> {
    for (const output of this.options.outputs) {
      try {
        if (await output(notice)) return;
      } catch {
        // Try the next way.
      }
    }
  }
}

/** The command the companion extension ("PolycarbonChat Companion") answers to for notifications. */
export const COMPANION_NOTIFY_COMMAND = "polycarbonchatCompanion.notify";

/**
 * Asks the companion extension, which VS Code runs on the user's own machine, to show the notification. Over Remote
 * SSH and in dev containers PolycarbonChat runs on the other machine, and the companion is the only part that can
 * reach the user's desktop (see `companionCall`).
 */
export function companionNoticeOutput(
  execute: (command: string, ...args: unknown[]) => PromiseLike<unknown>,
  options: { now?: () => number; log?: (line: string) => void } = {},
): NoticeOutput {
  return companionCall<Notice>(execute, COMPANION_NOTIFY_COMMAND, {
    ...options,
    missing:
      "The PolycarbonChat Companion is not installed on your computer; desktop notifications are off there.",
  });
}
