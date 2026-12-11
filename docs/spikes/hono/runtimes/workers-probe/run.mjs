// Runs the probe and prints its report: `node run.mjs node` in Node (the baseline), `node run.mjs stub` and
// `node run.mjs shim` in workerd through `wrangler dev` (wrangler.stub.jsonc / wrangler.jsonc). No argument: all three.
// SERVER=<a @wcstack/server dist's index.esm.js>: that build instead of ssr-news's npm install (the configs' alias
// "probe-server" is rewritten into .generated.<mode>.jsonc; the build's own imports resolve from where it is).
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const wrangler = process.env.WRANGLER ?? join(here, "..", "node_modules", "wrangler", "bin", "wrangler.js");
const modes = process.argv.slice(2).length ? process.argv.slice(2) : ["node", "stub", "shim"];
const server = resolve(process.env.SERVER ?? join(here, "..", "..", "ssr-news", "node_modules", "@wcstack", "server", "dist", "index.esm.js"));

function show(mode, report) {
  console.log(`\n=== ${mode} (${server})`);
  console.log(JSON.stringify(report, null, 1));
}

async function inNode() {
  // "probe-server" is the configs' alias in workerd; here a resolve hook maps it
  const hook = `export async function resolve(s, c, next) { return s === "probe-server" ? { url: ${JSON.stringify(pathToFileURL(server).href)}, shortCircuit: true } : next(s, c); }`;
  register("data:text/javascript," + encodeURIComponent(hook));
  const worker = await import("./worker.js");
  return (await worker.default.fetch(new Request("http://localhost/", { headers: { "x-probe-runtime": "node" } }))).json();
}

/** The config, with "probe-server" pointing at SERVER when it is set. */
function configFor(mode, file) {
  if (!process.env.SERVER) return file;
  const text = readFileSync(join(here, file), "utf8");
  const replaced = text.replace(/("probe-server":\s*)"[^"]*"/, (_, key) => key + JSON.stringify(server.replaceAll("\\", "/")));
  if (replaced === text) throw new Error(`${file} has no "probe-server" alias`);
  const generated = `.generated.${mode}.jsonc`;
  writeFileSync(join(here, generated), replaced);
  return generated;
}

async function inWorkerd(config, port) {
  if (!existsSync(wrangler)) throw new Error(`no wrangler at ${wrangler} (npm install in ../, or set WRANGLER)`);
  const child = spawn(process.execPath, [wrangler, "dev", "--config", config, "--ip", "127.0.0.1", "--port", String(port), "--show-interactive-dev-session=false"], {
    cwd: here,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`wrangler exited ${child.exitCode}\n${log}`);
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`);
        const body = await res.text();
        try { return JSON.parse(body); } catch { return { status: res.status, body: body.slice(0, 2000), log: log.slice(-3000) }; }
      } catch {
        if (Date.now() > deadline) throw new Error(`no answer in 60 s\n${log}`);
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  } finally {
    // wrangler starts workerd as a child: take the whole tree down
    if (process.platform === "win32") {
      try { execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* gone */ }
    } else {
      child.kill("SIGTERM");
    }
    if (process.env.VERBOSE) console.log(log);
  }
}

let port = 8790;
for (const mode of modes) {
  try {
    if (mode === "node") show(mode, await inNode());
    else if (mode === "stub") show(mode, await inWorkerd(configFor(mode, "wrangler.stub.jsonc"), port++));
    else if (mode === "shim") show(mode, await inWorkerd(configFor(mode, "wrangler.jsonc"), port++));
    else throw new Error(`unknown mode ${mode}: node, stub or shim`);
  } catch (e) {
    show(mode, { failed: String(e?.message ?? e) });
  }
}
