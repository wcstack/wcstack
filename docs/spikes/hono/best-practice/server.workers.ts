// Cloudflare Workers: public/ goes out as static assets, before this runs (their headers: public/_headers), and the
// state files are uploaded a second time as modules (wrangler.jsonc), which are found under /bundle.
// @ts-ignore: known to the runtime, not to this folder's types
import { env } from "cloudflare:workers";
// Until wcstack#1074 is released: 5.3.0 loses the runtime's fetch at the first page drawn with a `url`
globalThis.fetch = globalThis.fetch.bind(globalThis);
const { createApp } = await import("./app.ts");

export default createApp({
  origin: (env as { ORIGIN: string }).ORIGIN,
  stateFile: (pathname) => "/bundle/public" + pathname,
});
