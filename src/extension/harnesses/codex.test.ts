import { describe, expect, it } from "vite-plus/test";

import { harnessFor } from "./index";

describe("codex's harness", () => {
  it("is picked for Codex's adapter, and asks for background tasks only", () => {
    const harness = harnessFor({ config: { id: "codex", name: "Codex", command: "codex-acp" } });
    expect(harness?.id).toBe("codex");
    expect(harness?.clientMeta).toEqual({
      jetbrains: { air: { version: 1, capabilities: ["asyncTasks"] } },
    });
  });
});
