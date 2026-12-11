// Who pauses `incoming` after an early response, and how much of the body is read before the socket closes.
// Wraps pause() / resume() / on('data') / removeAllListeners() / _dump() on the IncomingMessage (no 'data'
// listener of its own: that would change the flow) and reads socket.bytesRead.
//   node diagnose.mjs [build]            build: index.mjs (as installed) or a patched one
import http from 'node:http'

const build = process.argv[2] ?? 'index.mjs'
const { serve } = await import(new URL(`./node_modules/@hono/node-server/dist/${build}`, import.meta.url).href)
const { Hono } = await import('hono')
const { bodyLimit } = await import('hono/body-limit')

const MB = 1024 * 1024
const PORT = 3197

function watch(c, name) {
  const incoming = c.env.incoming
  const socket = incoming.socket
  const start = performance.now()
  const ms = () => String(Math.round(performance.now() - start)).padStart(4)
  const events = []
  const note = (what) => events.push(`${ms()} ms  ${what}`)
  const wrap = (key, describe) => {
    const original = incoming[key]
    incoming[key] = function (...args) {
      const text = describe(...args)
      if (text) note(text)
      return original.apply(this, args)
    }
  }
  wrap('pause', () => 'pause()')
  wrap('resume', () => 'resume()')
  wrap('on', (event) => (event === 'data' ? "on('data')" : null))
  wrap('removeAllListeners', (event) => `removeAllListeners(${event ?? ''})`)
  wrap('_dump', () => '_dump()')
  socket.once('close', () => {
    note(`socket closed, ${socket.bytesRead} bytes read`)
    console.log(`  [${name}]\n    ${events.join('\n    ')}`)
  })
}

const app = new Hono()
app.post('/sync-touched', (c) => { void c.req.raw.body; watch(c, 'sync handler, body touched'); return c.text('Unauthorized', 401) })
app.post('/async-touched', async (c) => { void c.req.raw.body; watch(c, 'async handler, body touched'); return c.text('Unauthorized', 401) })
app.post('/async-untouched', async (c) => { watch(c, 'async handler, body untouched'); return c.text('Unauthorized', 401) })
app.post('/limited', (c, next) => { watch(c, 'bodyLimit()'); return next() }, bodyLimit({ maxSize: MB }), async (c) => c.text('read'))
app.get('/ping', (c) => c.text('pong'))

const server = await new Promise((ready) => { const s = serve({ fetch: app.fetch, port: PORT }, () => ready(s)) })

function request(agent, method, path, bytes) {
  return new Promise((done) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path, method, agent, headers: bytes ? { 'Content-Length': bytes } : {} }, (res) => {
      res.resume()
      res.on('end', () => done(`${res.statusCode}${req.reusedSocket ? ' (same connection)' : ''}`))
    })
    req.on('error', (e) => done(`error ${e.code}`))
    req.on('socket', (socket) => socket.on('error', () => {}))
    req.end(bytes ? Buffer.alloc(bytes) : undefined)
  })
}

console.log(`@hono/node-server dist/${build}, node ${process.version}, ${process.platform}`)
for (const path of ['/sync-touched', '/async-touched', '/async-untouched', '/limited']) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  const answer = await request(agent, 'POST', path, 13 * MB)
  const ping = await request(agent, 'GET', '/ping')
  console.log(`POST ${path} (13 MB) → ${answer}; then GET /ping → ${ping}`)
  await new Promise((r) => setTimeout(r, 1300))
  agent.destroy()
  await new Promise((r) => setTimeout(r, 100))
}
server.close()
setTimeout(() => process.exit(0), 100)
