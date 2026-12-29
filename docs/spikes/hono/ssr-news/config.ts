// Switches (environment) — those of the node:http original (examples/ssr-news/server.js), plus LOOPBACK:
//   WCS_LOCAL=1    render with this repository's builds (packages/*/dist) and serve them to the
//                  client, instead of the npm install and the CDN — what the e2e spec runs
//   RENDERER=auto|dom|lite   "auto" (the default): what needs no DOM is drawn as text (on workerd: nothing, wcstack's
//                  "auto" leaves it to happy-dom there); "dom": with happy-dom; "lite": @wcstack/server-lite, text only
//   DELAY=<ms>     delay every API answer (also ?delay=<ms> per request)
//   CACHE_TTL=<ms> cache the rendered HTML per URL (default 5000; 0 = off)
//   CLIENT=<ver>   load this @wcstack/* version on the client instead of the one the page was rendered with
//   SRI=1 / CSP=1  pinned jsDelivr files with integrity= / a Content-Security-Policy with a nonce (--prod: both)
//   LOOPBACK=1     a render's requests to this app's API go over HTTP, as in the original, not through app.fetch()
//   PORT, QUIET    the port (default 3000); no request log
// On workerd the worker has no environment: server.workers.ts reads these from its own and passes them as --var.
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

if (process.argv.includes("--prod")) {
  process.env.SRI ??= "1";
  process.env.CSP ??= "1";
}

export const APP_DIR = fileURLToPath(new URL(".", import.meta.url));
/** The wcstack checkout this app is in: docs/spikes/hono/ssr-news is four folders down from its root. */
// WCSTACK=<a wcstack checkout>: that checkout instead of the one this folder is in (as e2e/run.mjs reads it)
export const WCSTACK_ROOT = process.env.WCSTACK ? resolve(process.env.WCSTACK) : resolve(APP_DIR, "..", "..", "..", "..");

export const LOCAL = process.env.WCS_LOCAL === "1";
export const RENDERER = process.env.RENDERER === "dom" || process.env.RENDERER === "lite" ? process.env.RENDERER : "auto";
/** What draws a page when the render does not say (only "auto" does). */
export const DRAWN_BY = RENDERER === "lite" ? "string" : "dom";
export const SRI = process.env.SRI === "1";
export const CSP = process.env.CSP === "1";
export const LOOPBACK = process.env.LOOPBACK === "1";
export const PORT = Number(process.env.PORT || 3000);
export const ORIGIN = `http://localhost:${PORT}`;
export const ENV_DELAY = Number(process.env.DELAY || 0);
export const CACHE_TTL = process.env.CACHE_TTL === undefined ? 5000 : Number(process.env.CACHE_TTL);
export const CLIENT_VERSION = process.env.CLIENT;

export const log = (...args: unknown[]): void => {
  if (!process.env.QUIET) console.log(new Date().toISOString().slice(11, 23), ...args);
};

// The packages the server renders with: the npm install, or (WCS_LOCAL=1) this repository's builds.
// Classes that extend HTMLElement load inside the bootstraps, after the server installed the DOM.
type Packages = {
  server: typeof import("@wcstack/server");
  "server-lite": typeof import("@wcstack/server-lite");
  state: typeof import("@wcstack/state");
  router: typeof import("@wcstack/router");
  fetch: typeof import("@wcstack/fetch");
  "router/server-lite": typeof import("@wcstack/router/server-lite");
  "fetch/server-lite": typeof import("@wcstack/fetch/server-lite");
};
export type PackageLoaders = { [K in keyof Packages]: () => Promise<Packages[K]> };
let loaders: PackageLoaders | undefined;
/**
 * How to load the packages, for a runtime that cannot import a path made at run time: workerd imports only what
 * the bundle has (packages.workers.ts hands over `() => import("@wcstack/…")`, which the bundler can see).
 * Call it before ssr.ts is evaluated.
 */
export function usePackageLoaders(given: PackageLoaders): void {
  loaders = given;
}
export const load = <K extends keyof Packages>(pkg: K): Promise<Packages[K]> =>
  loaders ? loaders[pkg]() :
  import(LOCAL ? localBuild(pkg) : `@wcstack/${pkg}`);
function localBuild(pkg: string): string {
  const [name, entry = "index.esm"] = pkg.split("/");
  return pathToFileURL(join(WCSTACK_ROOT, "packages", name!, "dist", `${entry}.js`)).href;
}
