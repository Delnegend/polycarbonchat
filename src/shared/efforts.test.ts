import type * as acp from "@agentclientprotocol/sdk/unstable";
import { describe, expect, it } from "vite-plus/test";

import { chosenLabels } from "./efforts";

const select = (
  id: string,
  category: string,
  currentValue: string,
  options: { value: string; name: string }[],
): acp.SessionConfigOption =>
  ({ id, name: id, category, type: "select", currentValue, options }) as acp.SessionConfigOption;

const model = select("model", "model", "gpt", [
  { value: "gpt", name: "GPT-6.2-Sol (OpenAI Codex)" },
  { value: "fast", name: "Fast" },
]);
const modes: acp.SessionModeState = {
  currentModeId: "build",
  availableModes: [
    { id: "build", name: "Build" },
    { id: "plan", name: "Plan" },
  ],
};

describe("chosenLabels", () => {
  it("names the mode and the model the chat is on", () => {
    expect(chosenLabels(modes, [model])).toEqual({
      mode: "Build",
      model: "GPT-6.2-Sol (OpenAI Codex)",
    });
    expect(chosenLabels({ ...modes, currentModeId: "plan" }, [model]).mode).toBe("Plan");
  });

  it("takes the mode from a setting when the agent offers it that way, ahead of the list of modes", () => {
    const mode = select("mode", "mode", "ask", [
      { value: "ask", name: "Ask first" },
      { value: "auto", name: "Automatic" },
    ]);
    expect(chosenLabels(modes, [mode, model]).mode).toBe("Ask first");
  });

  it("gives nothing for what the agent does not offer, or a value it does not list", () => {
    expect(chosenLabels(null, [])).toEqual({ mode: undefined, model: undefined });
    expect(chosenLabels(modes, []).model).toBeUndefined();
    expect(chosenLabels(null, [model]).mode).toBeUndefined();
    expect(
      chosenLabels(null, [select("model", "model", "gone", [{ value: "a", name: "A" }])]).model,
    ).toBeUndefined();
    expect(
      chosenLabels({ currentModeId: "x", availableModes: modes.availableModes }, []).mode,
    ).toBeUndefined();
  });

  it("ignores a model setting that is not a list of choices", () => {
    const toggle = {
      id: "model",
      name: "m",
      category: "model",
      type: "boolean",
      currentValue: true,
    };
    expect(chosenLabels(null, [toggle as acp.SessionConfigOption]).model).toBeUndefined();
  });
});
