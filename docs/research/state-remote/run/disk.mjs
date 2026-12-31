// Research prototype: an app in a directory, for the runtimes with a disk. `serve.mjs <dir>` picks the runtime's own server.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "../app.mjs";
import { components } from "../components.mjs";

export async function openApp(dir) {
  dir = resolve(dir);
  const text = (path) => readFileSync(join(dir, path), "utf8"), texts = { server: text("server.html"), index: text("index.html") };
  const src = /<wcs-state\b[^>]*\bsrc="([^"]+)"/.exec(texts.server)?.[1];
  const script = (path) => () => new Response(readFileSync(path), { headers: { "content-type": "text/javascript" } });
  const files = new Map([["/client.js", script(new URL("../dist/client.js", import.meta.url))], ["/upload.js", script(new URL("../dist/upload.js", import.meta.url))], ...(src ? [[new URL(src, "http://x/").pathname, script(join(dir, src))]] : [])]);
  const { env } = process, passing = env.DATA_STAYS ? null : env.K_SERVICE ? "Cloud Run" : env.CONTAINER_APP_NAME ? "Azure Container Apps" : env.ECS_CONTAINER_METADATA_URI_V4 ? "Amazon ECS" : null;
  // (HOSTS=example.com,www.example.com; a server only this machine reaches has this machine's names)
  const near = ["localhost", "127.0.0.1", "[::1]"], hosts = env.HOSTS ? new Set([...env.HOSTS.split(",").map((h) => h.trim().toLowerCase()), ...near]) : near.includes(HOST) || HOST === "::1" ? new Set(near) : null;
  return createApp({ passing, hosts, texts, load: async (path) => (await import(pathToFileURL(join(dir, path)).href)).default, files, components, where: { dir, data: join(dir, "data") }, recheck: +(process.env.RECHECK ?? 1000) });
}
/** Where it listens: this machine only, unless HOST says so (HOST=0.0.0.0 in deploy/Dockerfile). */
export const PORT = +(process.env.PORT ?? 3000), HOST = process.env.HOST ?? "127.0.0.1";
/** A cloud's load balancer drops a connection nothing is said on (60 s at AWS, 240 s at Azure). */
export const BEAT = 25_000;
/** SIGTERM: a cloud takes this server away in some seconds (10 at Cloud Run, 30 at ECS and Azure). */
export function untilEnd(end) { for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => { end().catch((e) => console.error(e)).finally(() => process.exit(0)); }); }
