import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { agentLaunch } from "./agent-launch";
import { findPrograms } from "./agent-scan";

vi.mock("./agent-scan", () => ({ findPrograms: vi.fn() }));

let extensionPath: string;
beforeEach(async () => {
  extensionPath = await mkdtemp(join(tmpdir(), "polycarbonchat-launch-"));
  vi.mocked(findPrograms).mockResolvedValue(new Map());
  vi.stubEnv("CLAUDE_CODE_EXECUTABLE", undefined);
  vi.stubEnv("CODEX_PATH", undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(extensionPath, { recursive: true, force: true });
});

async function adapterEntry(name: string) {
  const directory = join(extensionPath, "dist/adapters/node_modules/@agentclientprotocol", name);
  const entry = "cli/adapter.mjs";
  const path = join(directory, entry);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(join(directory, "package.json"), JSON.stringify({ bin: { [name]: entry } }));
  await writeFile(path, "");
  return path;
}

it.each([
  ["claude", "claude-agent-acp", "CLAUDE_CODE_EXECUTABLE"],
  ["codex", "codex-acp", "CODEX_PATH"],
])("launches the bundled %s adapter with VS Code's runtime", async (id, adapter, variable) => {
  const entry = await adapterEntry(adapter);
  const path = join(extensionPath, "custom bin", id);
  vi.mocked(findPrograms).mockResolvedValue(new Map([[id, { path, onPath: false }]]));
  expect(await agentLaunch({ id, args: ["--debug"], env: { PATH: "" } }, extensionPath)).toEqual({
    id,
    command: process.execPath,
    args: [entry, "--debug"],
    env: { PATH: "", [variable]: path, ELECTRON_RUN_AS_NODE: "1" },
  });
});

it("uses the bundled adapter for previously suggested npx and bunx configurations", async () => {
  const entry = await adapterEntry("codex-acp");
  const path = join(extensionPath, "codex");
  for (const [command, ...args] of [
    ["C:\\tools\\npx.cmd", "-y", "@agentclientprotocol/codex-acp"],
    ["/usr/bin/bunx", "@agentclientprotocol/codex-acp@latest"],
  ] as const) {
    expect(
      await agentLaunch(
        { id: "codex", command, args: [...args], env: { CODEX_PATH: path } },
        extensionPath,
      ),
    ).toMatchObject({
      command: process.execPath,
      args: [entry],
      env: { CODEX_PATH: path },
    });
  }
});

it("keeps an explicit custom or pinned command", async () => {
  const config = {
    id: "codex",
    command: "npx",
    args: ["-y", "@agentclientprotocol/codex-acp@2.12.1"],
  };
  expect(await agentLaunch(config, extensionPath)).toEqual(config);
});

it("explains when the native executable or the adapter is missing", async () => {
  await expect(agentLaunch({ id: "claude" }, extensionPath)).rejects.toThrow(
    'Could not find "claude"',
  );
  await expect(
    agentLaunch(
      { id: "claude", env: { CLAUDE_CODE_EXECUTABLE: "/usr/bin/claude" } },
      extensionPath,
    ),
  ).rejects.toThrow('bundled adapter for "claude" is missing');
});
