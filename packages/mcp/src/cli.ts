/**
 * The `wcs-mcp` bin: `run()` on the process's own arguments and stdio, and the process's wiring
 * around it. The build puts the `#!/usr/bin/env node` line on top (rollup.config.js).
 */
import { run } from "./main.js";

// (a client may close its end of stderr: a line that cannot be written is no reason to stop)
process.stderr.on("error", () => undefined);

const outcome = await run(process.argv.slice(2), {
  print: (text) => { process.stdout.write(text); },
  stderr: (line) => { process.stderr.write(`${line}\n`); },
});

if (typeof outcome === "number") {
  process.exitCode = outcome;
} else {
  // The client closing its end is the end (the stdio binding: exit promptly when stdin closes);
  // the pages' threads would otherwise keep the process alive.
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
