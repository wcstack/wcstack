// A Hono app that answers before the request body has arrived — not part of the family-ledger server.
// uploads.spec.ts starts it to pin what such an answer does on @hono/node-server, which is why ../server.ts
// reads the rest of a body before it answers.
//
//   node e2e/early-answer.ts        PORT=… (default 3001), MODE=… (below)
//
//   POST /upload     a body over 1 MB → 413, otherwise { bytes }
//   POST /private    401, whatever the body (the answer of an expired token)
//   GET  /seen       how often each of them was asked
//
//   MODE=bodyLimit (default)   bodyLimit() and nothing else
//   MODE=drain                 bodyLimit(), and an answer waits for the rest of the body (what ../server.ts does)
//   MODE=node                  the size from the Content-Length header alone (c.req.raw.body untouched), and
//                              serve({ autoCleanupIncoming: false }): an unread body is left to Node, which reads
//                              it to its end
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

const PORT = Number(process.env.PORT || 3001);
const MODE = process.env.MODE || "bodyLimit";
const LIMIT = 1024 * 1024;
const seen = { upload: 0, private: 0 };

const app = new Hono();
app.get("/", (c) => c.html("<!doctype html><title>early answer</title>"));
app.get("/ping", (c) => c.json({ ok: true }));
app.get("/seen", (c) => c.json(seen));
if (MODE === "drain") {
  app.use(async (c, next) => {
    await next();
    if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.raw.bodyUsed) return;
    const body = c.req.raw.body;
    if (body && !body.locked) await body.pipeTo(new WritableStream()).catch(() => {});
  });
}
app.post("/private", (c) => { seen.private++; return c.json({ error: "unauthorized" }, 401); });
app.post("/upload", async (c, next) => { seen.upload++; await next(); });
if (MODE === "node") {
  app.post("/upload", (c, next) => (Number(c.req.header("content-length")) > LIMIT ? c.json({ error: "too large" }, 413) : next()));
} else {
  app.post("/upload", bodyLimit({ maxSize: LIMIT, onError: (c) => c.json({ error: "too large" }, 413) }));
}
app.post("/upload", async (c) => c.json({ bytes: (await c.req.arrayBuffer()).byteLength }));

serve({ fetch: app.fetch, port: PORT, autoCleanupIncoming: MODE !== "node" }, () => console.log(`Demo server running at http://localhost:${PORT} (${MODE})`));
