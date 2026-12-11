// An SSE stream cut "as a crash does" through the stream's writer (the runtime-neutral way the ports use), on
// whichever runtime runs this file — what does the browser say about it?  (sse-cut-check.mjs drives it)
//   node sse-cut-server.mjs [port] | bun run sse-cut-server.mjs [port] | deno run -A sse-cut-server.mjs [port]
const args = globalThis.Deno ? globalThis.Deno.args : process.argv.slice(2)
const PORT = Number(args[0] ?? 3000)
const { Hono } = await import('hono')
const { streamSSE } = await import('hono/streaming')

const app = new Hono()
app.get('/', (c) => c.html('<!doctype html><title>sse cut</title>'))
app.get('/sse', (c) =>
  streamSSE(c, async (stream) => {
    await stream.writeSSE({ data: 'hello' })
    setTimeout(() => stream.writer.abort(new Error('cut')).catch(() => {}), 300)
    await new Promise((gone) => stream.onAbort(gone))
  })
)

if (globalThis.Bun) {
  globalThis.Bun.serve({ port: PORT, fetch: app.fetch })
  console.log(`ready Bun ${globalThis.Bun.version}`)
} else if (globalThis.Deno) {
  globalThis.Deno.serve({ port: PORT, onListen: () => console.log(`ready Deno ${globalThis.Deno.version.deno}`) }, app.fetch)
} else {
  const { serve } = await import('@hono/node-server')
  serve({ fetch: app.fetch, port: PORT }, () => console.log(`ready Node ${process.version}`))
}
