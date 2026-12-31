// Bundles the prototype (packages/state/src/remote + features/remote) for the page and for the server.
import { createRequire } from "node:module";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url));
const S = fileURLToPath(new URL("../../../packages/state/", import.meta.url));
const { build } = createRequire(S)("esbuild");
const { MANGLE_PROPS } = await import(S + "mangle.mjs");
const common = { bundle: true, format: "esm", target: "es2022", minify: true, mangleProps: MANGLE_PROPS, absWorkingDir: S, nodePaths: [here + "node_modules"] };
await build({ ...common, outfile: here + "dist/client.js", stdin: { resolveDir: S, loader: "ts", contents: `
import "./src/element"; import { bootstrapState } from "./src/exports"; import { installFeatures } from "./src/hooks";
import { remote, installRemote } from "./src/features/remote";
import { createRemoteCoreProxy, WebSocketClientTransport } from "@wc-bindable/remote";
installFeatures([remote]);
// (what a page is sent first is all it shares, however much that is: only what it sends is held to 1 MiB)
installRemote((url, decl, onPatch, onClose) => {
  const ws = new WebSocket(url + location.search), p = createRemoteCoreProxy(decl as any, new WebSocketClientTransport(ws, { maxFrameBytes: 64 << 20 }));
  const ev = (p as any).constructor.wcBindable.properties[0];
  p.addEventListener(ev.event, (e: any) => onPatch(ev.getter ? ev.getter(e) : e.detail));
  ws.addEventListener("close", (e) => onClose(e.code));
  return { invoke: (n, ...a) => p.invoke(n, ...a), close() { p.dispose(); ws.close(); } };
});
bootstrapState();` } });
await build({ ...common, platform: "node", entryPoints: [S + "src/remote/server.ts"], outfile: here + "dist/server.mjs" });
// (<wcs-upload>, for files/)
copyFileSync(S + "../upload/dist/auto.min.js", here + "dist/upload.js");
