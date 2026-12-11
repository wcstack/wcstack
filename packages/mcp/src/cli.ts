/**
 * The `wcs-mcp` bin: `run()` on the process's own arguments and stdio, and the process's wiring
 * around it. The build puts the `#!/usr/bin/env node` line on top (rollup.config.js).
 */
import { run } from "./main.js";

const outcome = await run(process.argv.slice(2), {
  print: (text) => { process.stdout.write(text); },
  stderr: (line) => { process.stderr.write(`${line}\n`); },
});

if (typeof outcome === "number") {
  process.exitCode = outcome;
} else {
  // Page code that fails outside a call — in a timer, in a promise nobody awaits — must not take
  // the server down: it is the page that is wrong, and the agent reads it with its next answer.
  process.on("unhandledRejection", (reason) => {
    outcome.host.report("error", `Unhandled rejection in the page: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
  });
  process.on("uncaughtException", (error) => {
    outcome.host.report("error", `Uncaught exception in the page: ${error.stack ?? error.message}`);
  });

  // The client closing its end is the end (the stdio binding: exit promptly when stdin closes);
  // the page's timers would otherwise keep the process alive.
  let ending = false;
  const end = (): void => {
    if (ending) return;
    ending = true;
    void outcome.close().finally(() => process.exit(0));
  };
  process.stdin.once("end", end);
  process.stdin.once("close", end);
  process.once("SIGINT", end);
  process.once("SIGTERM", end);
}
