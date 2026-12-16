/** What a page's thread runs: one page host, behind the port to the server's thread (src/threads.ts). */
import { inspect } from "node:util";
import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import type { PageHostOptions } from "./host.js";
import { textOf } from "./json.js";
import { servePage, type Told } from "./pagePort.js";

const port = parentPort as MessagePort;
const tell = (told: Told): void => port.postMessage(told);

// What is printed goes to the server's thread as messages: over stdio the process's stdout is the
// protocol's, and a stream that is read keeps the process alive.
//
// No more than so many in a turn: a loop that prints and never ends would have the server's thread
// take millions, while it waits to give the page up.
const LINES_A_TURN = 1000;
const LINE_CHARS = 10_000;
let printed = 0;
const print = (text: string): void => {
  for (const line of text.replace(/\n$/, "").split("\n")) {
    if (printed++ === 0) setImmediate(() => { printed = 0; });
    if (printed <= LINES_A_TURN) tell({ kind: "printed", line: line.slice(0, LINE_CHARS) });
    // (said at once: a loop that never ends comes to no later turn)
    else if (printed === LINES_A_TURN + 1) tell({ kind: "printed", line: `… and more: no more than ${LINES_A_TURN} lines of one turn are shown` });
  }
};
const write = (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
  print(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
  const done = rest.at(-1);
  if (typeof done === "function") queueMicrotask(() => { done(); });
  return true;
};
process.stdout.write = write;
process.stderr.write = write;

// Page code that fails outside a call — in a timer, in a promise nobody awaits — must not end the
// page: in a browser it does not, and the agent reads of it with the next answer.
let report = (text: string): void => { print(text); };
let isTaken = (_reason: unknown, _promise: unknown): boolean => false;
const shown = (thrown: unknown): string => {
  try {
    return thrown instanceof Error ? String(thrown.stack ?? thrown.message) : inspect(thrown);
  } catch {
    return textOf(thrown);
  }
};
process.on("unhandledRejection", (reason, promise) => {
  // (a page may hear of it, and see to it)
  if (!isTaken(reason, promise)) report(`Unhandled rejection in the page: ${shown(reason)}`);
});
process.on("uncaughtException", (thrown) => report(`Uncaught exception in the page: ${shown(thrown)}`));

// What Node says of itself (a feature is experimental, …) is for who runs the server, not the page's.
process.removeAllListeners("warning");
process.on("warning", ({ name, message }) => { print(`(node) ${name}: ${message}`); });

try {
  const host = await servePage(port, workerData as PageHostOptions);
  report = (text) => host.report("error", text);
  isTaken = (reason, promise) => host.rejected(reason, promise);
} catch (error) {
  tell({ kind: "failed", why: shown(error) });
}
