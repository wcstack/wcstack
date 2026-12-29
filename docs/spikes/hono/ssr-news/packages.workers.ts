// The packages the server renders with, on workerd: it imports only what the bundle has, so the imports are written
// out here, where wrangler's bundler sees them. Which build they name is the wrangler config's: wrangler.jsonc keeps
// the npm install, wrangler.local.jsonc (WCS_LOCAL=1) aliases them to this repository's builds. worker.ts imports this
// before app.ts, so that ssr.ts finds the loaders.
import { usePackageLoaders } from "./config.ts";

usePackageLoaders({
  server: () => import("@wcstack/server"),
  "server-lite": () => import("@wcstack/server-lite"),
  state: () => import("@wcstack/state"),
  router: () => import("@wcstack/router"),
  fetch: () => import("@wcstack/fetch"),
  "router/server-lite": () => import("@wcstack/router/server-lite"),
  "fetch/server-lite": () => import("@wcstack/fetch/server-lite"),
});
