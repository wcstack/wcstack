// The checks' app, on one build of @hono/node-server (make-builds.mjs writes the patched ones) — or on Bun's or
// Deno's own server when one of them runs this file (no adapter needed: no static files, no WebSocket).
//   node server.mjs [build] [port]           build: index.mjs (as installed), index.p1.mjs, …
//   bun run server.mjs - [port]
//   deno run -A server.mjs - [port]
// Prints "ready <what> <port>" when listening.
const args = globalThis.Deno ? globalThis.Deno.args : process.argv.slice(2)
const build = args[0] && args[0] !== '-' ? args[0] : 'index.mjs'
const PORT = Number(args[1] ?? 3000)
const { Hono } = await import('hono')
const { bodyLimit } = await import('hono/body-limit')

const MB = 1024 * 1024
const seen = { limited: 0, private: 0 }
const app = new Hono()
app.get('/', (c) => c.html('<!doctype html><title>node-server drain</title>'))
app.get('/ping', (c) => c.text('pong'))
app.get('/seen', (c) => c.json(seen))
// bodyLimit(): 413 by Content-Length (c.req.raw.body looked at, not read), or after reading past 1 MB (chunked)
app.post('/limited', (c, next) => { seen.limited++; return next() }, bodyLimit({ maxSize: MB }), async (c) => c.text(`${(await c.req.arrayBuffer()).byteLength} bytes`))
// a 401 before the body, from a sync handler (node-server's immediate response) and from an async one (a Promise)
app.post('/private', (c) => { seen.private++; return c.text('Unauthorized', 401) })
app.post('/private-async', async (c) => { seen.private++; return c.text('Unauthorized', 401) })
// reads the whole body
app.post('/echo', async (c) => c.text(`${(await c.req.arrayBuffer()).byteLength} bytes`))

if (globalThis.Bun) {
  globalThis.Bun.serve({ port: PORT, fetch: app.fetch })
  console.log(`ready Bun ${globalThis.Bun.version} ${PORT}`)
} else if (globalThis.Deno) {
  globalThis.Deno.serve({ port: PORT, onListen: () => console.log(`ready Deno ${globalThis.Deno.version.deno} ${PORT}`) }, app.fetch)
} else {
  const { serve } = await import(new URL(`./node_modules/@hono/node-server/dist/${build}`, import.meta.url).href)
  serve({ fetch: app.fetch, port: PORT }, () => console.log(`ready ${build} ${PORT}`))
}
