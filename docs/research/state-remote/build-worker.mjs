// Research prototype: `node build-worker.mjs <dir> <out>`: the app as a Cloudflare Worker, for `wrangler dev` / `wrangler deploy` in <out>.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseFragment } from "parse5";
const here = dirname(fileURLToPath(import.meta.url)), dir = resolve(process.argv[2] ?? "."), out = resolve(process.argv[3] ?? "worker"), name = process.argv[4] ?? "wcstack-app";
const text = (p) => readFileSync(join(dir, p), "utf8"), texts = { server: text("server.html"), index: text("index.html") }, tags = parseFragment(texts.server).childNodes.filter((n) => n.tagName), at = (n, a) => n.attrs.find((x) => x.name === a)?.value;
const modules = tags.filter((n) => n.tagName === "wcs-state" || n.tagName === "wcs-server-access").map((n) => at(n, "src"));
const bundle = tags.filter((n) => n.tagName === "wcs-server-file").map((n) => at(n, "path")).filter((p) => !p.includes("{") && existsSync(join(dir, p))).map((p) => { if (!resolve(dir, p).startsWith(dir + "/")) throw new Error(`${p}: outside the app`); return [p, text(p)]; });
mkdirSync(join(out, "public"), { recursive: true });
// (what every browser may have goes out as static assets, before the Worker is asked)
for (const f of ["client.js", "upload.js"]) cpSync(join(here, "dist", f), join(out, "public", f));
const src = at(tags.find((n) => n.tagName === "wcs-state"), "src"), script = new URL(src, "http://x/").pathname;
mkdirSync(dirname(join(out, "public", script)), { recursive: true });
cpSync(join(dir, src), join(out, "public", script));
const q = JSON.stringify, buckets = [...new Set(tags.filter((n) => n.tagName === "wcs-server-uploads").map((n) => at(n, "bucket-env")).filter(Boolean))];
writeFileSync(join(out, "harden.js"), `import { harden } from ${q(join(here, "harden.mjs"))};\nharden();\n`);
writeFileSync(join(out, "index.js"), `// made by build-worker.mjs\nimport "./harden.js";\n${modules.map((m, i) => `import m${i} from ${q(join(dir, m))};`).join("\n")}\nimport { onCloudflare } from ${q(join(here, "run/cloudflare.mjs"))};\nconst { worker, Room } = onCloudflare({ texts: ${q(texts)}, modules: { ${modules.map((m, i) => `${q(m)}: m${i}`)} }, bundle: new Map(${q(bundle)}) });\nexport { Room };\nexport default worker;\n`);
writeFileSync(join(out, "wrangler.jsonc"), `${JSON.stringify({ name, main: "index.js", compatibility_date: "2026-12-01", compatibility_flags: ["nodejs_compat"], assets: { directory: "public" }, ...(buckets.length ? { r2_buckets: buckets.map((b) => ({ binding: b, bucket_name: `${name}-${b.toLowerCase().replaceAll("_", "-")}` })) } : {}), durable_objects: { bindings: [{ name: "ROOM", class_name: "Room" }] }, migrations: [{ tag: "v1", new_sqlite_classes: ["Room"] }], observability: { enabled: true } }, null, 2)}\n`);
