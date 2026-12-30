// Research prototype: `serve.mjs <dir>` runs <dir>/server.html and serves <dir>/index.html, on Node.js, Bun or Deno. Started by start.mjs.
const runtime = globalThis.Bun ? "bun" : globalThis.Deno ? "deno" : "node";
const { harden, unarmed } = await import("./harden.mjs");
// (Node.js has flags for it, which also hold for what is loaded before this line)
if (runtime !== "node") harden();
const { fileURLToPath } = await import("node:url");
const me = fileURLToPath(import.meta.url), holes = unarmed();
// Bun has no permissions: there the container is the cage, and whoever starts it has to say so
if (runtime === "node") { const p = process.permission; if (!p || p.has("child") || p.has("worker") || p.has("fs.write", me)) holes.push("child processes, workers or files outside data/"); }
if (runtime === "deno") for (const d of [{ name: "run" }, { name: "ffi" }, { name: "write", path: me }]) if (Deno.permissions.querySync(d).state === "granted") holes.push(d.name);
if (runtime === "bun" && process.env.CAGE !== "outside") holes.push("Bun has no permissions of its own: run it in a container that is read-only but for data/, not as root, and say CAGE=outside");
if (holes.length) throw new Error(`run it with start.mjs: ${holes.join("; ")}`);
const { run } = await import(`./run/${runtime}.mjs`);
await run(process.argv[2] ?? ".");
console.log("ready");
