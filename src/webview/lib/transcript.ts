import type { TimelineItem } from "@shared/session";

import { toolView } from "./tools";

/** A line of the steps between messages, such as "Ran `bun test`", kept to one line. */
function stepLine(item: Extract<TimelineItem, { kind: "tool" }>, cwd: string | undefined): string {
  const view = toolView(item, cwd);
  const subject = view.subject?.replace(/\s+/g, " ").trim();
  const failed =
    item.status === "failed" ? " (failed)" : item.status === "cancelled" ? " (stopped)" : "";
  return `- ${view.verb}${subject ? ` \`${subject.replaceAll("`", "'")}\`` : ""}${failed}`;
}

/**
 * The chat as a Markdown document to keep or share: the title, then what the user wrote ("You") and what the agent
 * answered ("Agent"), with each step it took as one line. Its thinking is left out.
 */
export function chatToMarkdown(
  title: string,
  items: readonly TimelineItem[],
  cwd: string | undefined,
): string {
  const parts: string[] = [`# ${title.replace(/\s+/g, " ").trim() || "Chat"}`];
  let speaker: "user" | "agent" | null = null;
  let steps: string[] = [];
  const flushSteps = () => {
    if (steps.length > 0) parts.push(steps.join("\n"));
    steps = [];
  };
  const speak = (who: "user" | "agent") => {
    if (speaker === who) return;
    flushSteps();
    speaker = who;
    parts.push(who === "user" ? "## You" : "## Agent");
  };

  for (const item of items) {
    switch (item.kind) {
      case "user": {
        speak("user");
        flushSteps();
        if (item.text.trim()) parts.push(item.text.trim());
        if (item.attachments.length > 0) {
          parts.push(`_Attached: ${item.attachments.map((a) => a.name).join(", ")}_`);
        }
        // The next thing the agent does is a new answer, so the heading comes back for it.
        speaker = "user";
        break;
      }
      case "assistant":
        if (!item.text.trim()) break;
        speak("agent");
        flushSteps();
        parts.push(item.text.trim());
        break;
      case "tool":
        speak("agent");
        steps.push(stepLine(item, cwd));
        break;
      case "error":
        speak("agent");
        flushSteps();
        parts.push(`> **Error:** ${item.message.trim().replace(/\n/g, "\n> ")}`);
        break;
      case "notice":
        speak("agent");
        flushSteps();
        parts.push(
          `> **${item.title}**${item.description ? `: ${item.description.trim().replace(/\n/g, "\n> ")}` : ""}`,
        );
        break;
      case "reminder":
        flushSteps();
        parts.push(`> **${item.title ?? "System reminder"}:** ${item.text.replace(/\n/g, "\n> ")}`);
        break;
      case "recap":
        speak("agent");
        flushSteps();
        parts.push(`> **Recap:** ${item.text.replace(/\n/g, "\n> ")}`);
        break;
      case "interrupted":
        flushSteps();
        parts.push("_Interrupted_");
        break;
      default:
        break;
    }
  }
  flushSteps();
  return `${parts.join("\n\n")}\n`;
}
