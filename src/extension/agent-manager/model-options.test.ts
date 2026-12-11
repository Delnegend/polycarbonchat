import type * as acp from "@agentclientprotocol/sdk/unstable";
import { expect, it } from "vite-plus/test";

import { filterModelOptions, modelFilterFor } from "./model-options";

it("hides the OpenCode provider from a CoDev executable, not from OpenCode itself", () => {
  const keep = modelFilterFor({ id: "work", command: "C:\\bin\\codev.cmd" })!;
  expect(keep("opencode/big-pickle")).toBe(false);
  expect(keep("codev/big-pickle")).toBe(true);
  expect(keep("opencode-proxy/big-pickle")).toBe(true);
  expect(modelFilterFor({ id: "codev", command: "/bin/opencode" })).toBeUndefined();
});

it("keeps the active model ID without offering it when CoDev only returns inherited models", () => {
  const mode: acp.SessionConfigOption = {
    id: "mode",
    category: "mode",
    name: "Mode",
    type: "select",
    currentValue: "build",
    options: [{ value: "build", name: "Build" }],
  };
  const model: acp.SessionConfigOption = {
    id: "model",
    category: "model",
    name: "Model",
    type: "select",
    currentValue: "opencode/big-pickle",
    options: [{ value: "opencode/big-pickle", name: "OpenCode/Big Pickle" }],
  };
  expect(filterModelOptions([mode, model], modelFilterFor({ id: "codev" })!)).toEqual([
    mode,
    { ...model, options: [] },
  ]);
});
