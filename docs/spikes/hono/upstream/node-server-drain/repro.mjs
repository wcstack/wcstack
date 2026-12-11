// An early response (413 from bodyLimit(), or a 401 sent before the body was read) while the client is still
// uploading. The client sends the whole body and reads the response only afterwards, as browsers do.
//
//   npm install && node repro.mjs           the checks below, then exits
//   node repro.mjs --serve                  keeps serving http://localhost:3000 for a check in a browser
import net from 'node:net'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

const MB = 1024 * 1024
const PORT = 3000
const app = new Hono()
app.use(async (c, next) => {
  console.log(`  server: ${c.req.method} ${c.req.path}`)
  await next()
})
// 413 by Content-Length (bodyLimit() reads c.req.raw.body first, but not the body itself)
app.post('/limited', bodyLimit({ maxSize: MB }), async (c) => c.text(`${(await c.req.arrayBuffer()).byteLength} bytes`))
// answers before the body has arrived and never touches it
app.post('/private', (c) => c.text('Unauthorized', 401))
app.get('/', (c) =>
  c.html(`<!doctype html><button id=b>POST 13 MB to /limited</button> <output id=o></output><script>
b.onclick = async () => {
  o.textContent = '...'
  try { const r = await fetch('/limited', { method: 'POST', body: new Blob([new Uint8Array(13 * 1024 * 1024)]) }); o.textContent = r.status + ' ' + await r.text() }
  catch (e) { o.textContent = String(e) }
}</script>`)
)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// bytesPerSecond 0: as fast as the connection takes it
function upload(path, size, bytesPerSecond = 0) {
  return new Promise((resolve) => {
    const socket = net.connect(PORT, '127.0.0.1')
    socket.pause() // nothing is read before the body has been sent
    const started = performance.now()
    const done = (outcome) => {
      resolve(`${outcome} (${Math.round(performance.now() - started)} ms)`)
      socket.destroy()
    }
    let sent = 0
    let response = ''
    socket.on('connect', async () => {
      socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost:${PORT}\r\nContent-Type: application/octet-stream\r\nContent-Length: ${size}\r\n\r\n`)
      const chunk = 64 * 1024
      for (let offset = 0; offset < size && !socket.destroyed; offset += chunk) {
        const n = Math.min(chunk, size - offset)
        const flushed = socket.write(Buffer.alloc(n), (error) => {
          if (!error) sent += n
        })
        if (bytesPerSecond) await sleep((n / bytesPerSecond) * 1000)
        else if (!flushed) await new Promise((r) => socket.once('drain', r))
      }
      if (!socket.destroyed) socket.resume() // the whole body is sent: read the response
    })
    socket.on('data', (data) => {
      response += data
      if (response.includes('\r\n\r\n')) done(`sent all ${size} bytes, then read: ${response.slice(0, response.indexOf('\r\n'))}`)
    })
    socket.on('error', (error) => done(`the send failed after ${sent} of ${size} bytes: ${error.code}`))
    socket.on('close', () => done(`closed after ${sent} of ${size} bytes`))
  })
}

serve({ fetch: app.fetch, port: PORT }, async () => {
  for (const [label, path, size, speed] of [
    ['13 MB to /limited (bodyLimit 1 MB)', '/limited', 13 * MB, 0],
    ['4 MB to /private at 2 MB/s', '/private', 4 * MB, 2 * MB],
    ['13 MB to /private', '/private', 13 * MB, 0],
  ]) {
    console.log(`${label}:`)
    console.log(`  client: ${await upload(path, size, speed)}`)
  }
  if (!process.argv.includes('--serve')) process.exit(0)
  console.log(`serving http://localhost:${PORT}`)
})
