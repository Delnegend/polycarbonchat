/**
 * Measures what the chat is sent while a command prints a lot of output: how many updates, how many bytes in
 * total, and how long the host spends handling the output. Run it with `bun scripts/bench-terminal.ts [MB]`.
 *
 * The update that is sent is what travels from VS Code to the webview (it is serialised as JSON), so the
 * serialised size is what is counted.
 */
import { TerminalManager } from "../src/extension/terminals";

const megabytes = Number(process.argv[2] ?? 2);
const lines = Math.round((megabytes * 1024 * 1024) / 100);

let updates = 0;
let bytesSent = 0;
let largest = 0;
const manager = new TerminalManager(
  () => process.cwd(),
  (_session, snapshot, append) => {
    updates++;
    // What is sent is the event the chat receives (the update and whether it is an addition).
    const size = JSON.stringify({ type: "terminal", terminal: snapshot, append }).length;
    bytesSent += size;
    largest = Math.max(largest, size);
  },
);

// About 100 bytes per line, 40 lines every 10 ms (roughly 400 KB a second), the way a long build or test run does.
const program = `
  const line = "x".repeat(90) + "\\n";
  let left = ${lines};
  const tick = () => {
    const n = Math.min(left, 40);
    process.stdout.write(line.repeat(n));
    left -= n;
    if (left > 0) setTimeout(tick, 10);
  };
  tick();
`;

const started = performance.now();
const { terminalId } = manager.create({
  sessionId: "bench",
  command: process.execPath,
  args: ["-e", program],
});
await manager.waitForExit(terminalId);
const seconds = (performance.now() - started) / 1000;
const kept = manager.output(terminalId).output.length;

const mb = (n: number) => (n / 1024 / 1024).toFixed(1);
console.log(`printed          ${megabytes} MB in ${seconds.toFixed(1)} s`);
console.log(`updates sent     ${updates}`);
console.log(
  `bytes sent       ${mb(bytesSent)} MB (${(bytesSent / (megabytes * 1024 * 1024)).toFixed(1)}x the output)`,
);
console.log(`largest update   ${mb(largest)} MB`);
console.log(`output kept      ${mb(kept)} MB`);
manager.dispose();
