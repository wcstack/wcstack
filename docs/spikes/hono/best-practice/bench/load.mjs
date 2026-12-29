// node bench/load.mjs — req/s and latency of each way, on each runtime (closed loop, CONC connections)
import { spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { RUNTIME, binary, wranglerCli } from "../../runtimes/command.mjs";
const dir = fileURLToPath(new URL(".", import.meta.url)), port = Number(process.env.PORT ?? 5400);
const env = { ...process.env, PORT: String(port), WRANGLER_SEND_METRICS: "false", NODE_NO_WARNINGS: "1", NODE_ENV: "production" };
const [cmd, args] = {
  node: [process.execPath, ["--expose-gc", dir + "server.ts"]],
  bun: [binary("bun"), ["run", dir + "server.ts"]],
  deno: [binary("deno"), ["run", "-A", "--v8-flags=--expose-gc", dir + "server.ts"]],
  workers: [process.execPath, [wranglerCli(), "dev", "--config", dir + "wrangler.jsonc", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--log-level", "error", "--show-interactive-dev-session=false"]],
}[RUNTIME];
const child = spawn(cmd, args, { env, cwd: dir, stdio: ["ignore", "ignore", "inherit", ...(RUNTIME === "workers" ? ["ipc"] : [])] });
process.on("exit", () => child.kill());
const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });
const get = (path) => new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path, agent }, (r) => { let b = ""; r.setEncoding("utf8"); r.on("data", (d) => (b += d)); r.on("end", () => (r.statusCode === 200 ? ok(b) : no(new Error(`${path} ${r.statusCode} ${b.slice(0, 300)}`)))); }).on("error", no));
for (let i = 0; ; i++) { try { await get("/html?n=1"); break; } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 200)); } }
const run = async (path, conc, ms) => {
  const t = []; let bytes = 0; const end = performance.now() + ms, t0 = performance.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (performance.now() < end) { const s = performance.now(); bytes = (await get(path)).length; t.push(performance.now() - s); } }));
  const total = performance.now() - t0; t.sort((a, b) => a - b);
  return { rps: Math.round(t.length / total * 1000), p50: +t[t.length >> 1].toFixed(1), p95: +t[Math.floor(t.length * 0.95)].toFixed(1), bytes };
};
const MS = Number(process.env.MS ?? 1000);
const ways = (process.env.WAYS ?? "html,jsx,react,client,lite,auto,dom,domc,lite-api,dom-api,domc-api").split(",");
const cases = (process.env.CASES ?? "20:0,1000:0,20:50").split(",").map((c) => c.split(":").map(Number));
for (const [n, wait] of cases) for (const way of ways) {
  const path = `/${way}?n=${n}&wait=${wait}`;
  try {
    await run(path, 32, Number(process.env.WARM ?? 3000)); // the JIT needs thousands of small pages: with less, all of them look slow
    const one = await run(path, 1, MS), many = await run(path, Number(process.env.CONC ?? 32), MS);
    console.log([RUNTIME, `n=${n}`, `wait=${wait}`, way.padEnd(8), `1 conn p50 ${one.p50} ms`, `32 conn ${many.rps} req/s p50 ${many.p50} p95 ${many.p95} ms`, `${one.bytes} B`].join(" | "));
  } catch (e) { console.log(RUNTIME, path, "FAILED", e.message.slice(0, 300)); }
}
process.exit(0);
