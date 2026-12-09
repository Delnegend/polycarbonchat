import { bridge } from "./bridge";
import { readHistory, remember } from "./prompt-history";

/** The prompts sent from this window, kept across reloads. One list for every chat, like a shell's history. */
let history = readHistory(bridge.load("promptHistory"));

export const promptHistory = {
  get: (): readonly string[] => history,
  add(text: string): void {
    history = remember(history, text);
    bridge.save("promptHistory", history);
  },
};
