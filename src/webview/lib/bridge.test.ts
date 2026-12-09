import { afterEach, expect, it, vi } from "vite-plus/test";

afterEach(() => vi.unstubAllGlobals());

it("only receives messages from the same-origin VS Code parent", async () => {
  const origin = "https://webview.example";
  const parent = new EventTarget();
  const frame = Object.assign(new EventTarget(), { origin, parent });
  vi.stubGlobal("window", frame);
  vi.stubGlobal("acquireVsCodeApi", () => ({}));
  vi.resetModules();
  const { bridge } = await import("./bridge");
  const handler = vi.fn();
  const stop = bridge.listen(handler);
  const message = { type: "browser-mcp", enabled: false };
  const send = (from: string, source: EventTarget) => {
    frame.dispatchEvent(
      Object.assign(new Event("message"), { origin: from, source, data: message }),
    );
  };

  send("https://other.example", parent);
  send(origin, frame);
  expect(handler).not.toHaveBeenCalled();
  send(origin, parent);
  expect(handler).toHaveBeenCalledExactlyOnceWith(message);
  stop();
  send(origin, parent);
  expect(handler).toHaveBeenCalledTimes(1);
});
