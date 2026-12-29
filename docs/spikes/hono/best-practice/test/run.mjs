// npm test: the spec on RUNTIME=node (default) | bun | deno | workers. ../runtimes has the runtimes (npm ci there)
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUNTIME, binary, wranglerCli } from "../../runtimes/command.mjs";
const dir = fileURLToPath(new URL("..", import.meta.url));
const port = process.env.PORT ?? String({ node: 5510, bun: 5511, deno: 5512, workers: 5513 }[RUNTIME]);
const url = `http://localhost:${port}`;
const [command, args] = {
  node: [process.execPath, ["server.node.ts"]],
  bun: [binary("bun"), ["run", "server.bun.ts"]],
  deno: [binary("deno"), ["run", "-A", "server.deno.ts"]],
  workers: [process.execPath, [wranglerCli(), "dev", "--port", port, "--inspector-port", "0", "--var", `ORIGIN:${url}`, "--log-level", "error", "--show-interactive-dev-session=false"]],
}[RUNTIME];
const server = spawn(command, args, { cwd: dir, env: { ...process.env, PORT: port, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "ignore", "inherit", ...(RUNTIME === "workers" ? ["ipc"] : [])] });
process.on("exit", () => server.kill());
server.on("exit", (code) => { console.error(`the server stopped (${code})`); process.exit(1); });
for (let i = 0; !(await fetch(url + "/about").catch(() => null))?.ok; i++) {
  if (i > 100) throw new Error("the server did not answer");
  await new Promise((r) => setTimeout(r, 200));
}
const only = RUNTIME === "node" ? [] : ["app.spec"];
process.exit(spawnSync("npx", ["playwright", "test", ...only, ...process.argv.slice(2)], { cwd: dir, stdio: "inherit", env: { ...process.env, APP_URL: url, PORT: port } }).status ?? 1);
