// Starts `wrangler dev` with each config, asks for / and /inline, prints the answers and stops it.
// WRANGLER=<wrangler's bin/wrangler.js>; default: the one in ../../../runtimes.
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const wrangler = process.env.WRANGLER ?? join(here, "..", "..", "..", "runtimes", "node_modules", "wrangler", "bin", "wrangler.js");
let port = 8820;
// CONFIGS=a.jsonc,b.jsonc: other configs (e.g. one that aliases @wcstack/server to another build)
const configs = process.env.CONFIGS ? process.env.CONFIGS.split(",") : ["wrangler.jsonc", "wrangler.alias.jsonc"];
for (const config of configs) {
  const p = port++;
  const child = spawn(process.execPath, [wrangler, "dev", "--config", config, "--ip", "127.0.0.1", "--port", String(p), "--show-interactive-dev-session=false"], {
    cwd: here, env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  try {
    for (const deadline = Date.now() + 90_000; ;) {
      const res = await fetch(`http://127.0.0.1:${p}/nothing`).catch(() => null);
      if (res) break;
      if (Date.now() > deadline || child.exitCode !== null) throw new Error(`wrangler did not start:\n${log}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log(`--- ${config}`);
    for (const path of ["/", "/inline"]) {
      const res = await fetch(`http://127.0.0.1:${p}${path}`);
      console.log(`${path.padEnd(8)} ${res.status} ${(await res.text()).trim()}`);
    }
  } finally {
    if (process.platform === "win32") {
      try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* gone */ }
    } else child.kill();
  }
}
