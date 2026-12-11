### What happens

#329 (for #327) drains the rest of a request body after an early response, so that a client that is still uploading can read the response. On 2.1.11 (current `main` has the same `drainIncoming()` and body wrapper) the drain does not get there in two cases: the socket is closed 500 ms after the response while the client is still sending.

1. **The request body stream has been created, as `bodyLimit()` does.** `bodyLimit()` reads `c.req.raw.body` before it looks at `Content-Length`. That creates the native Request, and the body wrapper in `newRequestFromIncoming()` is pulled once right away (a `ReadableStream`'s default high-water mark is 1), which calls `Readable.toWeb(incoming)`. The adapter adds its own `'data'` listener and pauses `incoming` whenever its queue (a `ByteLengthQueuingStrategy` of `readableHighWaterMark`, 64 KiB) is full, and nobody reads that queue. Node's `req._dump()` is skipped because the request is already being consumed. When `drainIncoming()` calls `incoming.resume()`, the adapter pauses `incoming` again on the next chunk, so the drain makes no progress and `forceClose()` runs after 500 ms, however fast the client sends.

   Calls on `incoming` (methods wrapped) and `socket.bytesRead` for a 13 MB POST to `bodyLimit({ maxSize: 1024 * 1024 })`, on Linux; my annotations on the right:
   ```
     1 ms  pause() on('data') resume() resume() pause()   Readable.toWeb(): created, pulled, its queue full
     4 ms  on('data') resume()                            drainIncoming()
     4 ms  pause()                                        the adapter's 'data' listener: its queue is still full
   506 ms  socket closed, 261,093 of 13,631,488 bytes read
   ```
   With a sync handler that touches the body, the response's `'finish'` comes before the wrapper's first pull, so `_dump()` takes the body and the drain works. The `/early-413` test route is such a handler.

2. **The rest of the body takes longer than 500 ms to arrive.** `DRAIN_TIMEOUT_MS` is a total limit, so a body that was never touched is cut off as well, for example 4 MB at 2 MB/s, although `_dump()` alone would have read it. The byte count in `drainIncoming()`'s own `'data'` listener cannot tell progress here: while `_dump()` discards the body, the parser drops the bytes before they reach any listener.

What the client gets then depends on the OS. For a client that reads the response only after its send finished or failed, as browsers do:

| | Linux (WSL2, Ubuntu 24.04) | Windows 11 |
| --- | --- | --- |
| the send | fails after ~500 ms (`EPIPE`) | fails after ~500 ms (`ECONNRESET` / `ECONNABORTED`) |
| reading the response after that | gets the 413 / 401 | nothing: the reset discards it |

In Chromium on Windows, `fetch()` rejects with `TypeError: Failed to fetch` instead of returning the 413 (or the 401 of case 2), and the server receives the POST twice. I have not checked a browser on Linux or macOS. The tests added in #329 do not see this: the "lingering close" test's client reads the response while sending and ends 4 writes (about 80 ms) after the 413, and the `/early-413` test is skipped on win32.

### Reproduction

```js
// npm i hono@4.13.23 @hono/node-server@2.1.11 && node repro.mjs
// node repro.mjs --serve keeps http://localhost:3000 open for a check in a browser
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

// Sends the whole body, then reads the response. bytesPerSecond 0: as fast as the connection takes it.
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
```

Output (Node 22.19.0):

```
                                      Windows 11                                        Linux (WSL2)
13 MB to /limited (bodyLimit 1 MB)    the send failed after 524288 of 13631488 bytes:   ... after 2621440 of 13631488 bytes:
                                      ECONNRESET (544 ms)                               EPIPE (528 ms)
4 MB to /private at 2 MB/s            the send failed after 1048576 of 4194304 bytes:   ... after 1114112 of 4194304 bytes:
                                      ECONNABORTED (562 ms)                             EPIPE (539 ms)
13 MB to /private                     sent all 13631488 bytes, then read:               sent all 13631488 bytes, then read:
                                      HTTP/1.1 401 Unauthorized (35 ms)                 HTTP/1.1 401 Unauthorized (51 ms)
```

Expected: all three send the whole body and then read the 413 / 401, as they do on plain `node:http`.

### Suggested fix

I tried these on the built 2.1.11 (shown here on `src/`):

1. Do not start reading the body when `request.body` is only accessed: give the wrapper in `src/request.ts` a high-water mark of 0, so that it is first pulled when someone reads it.
   ```diff
            } catch (error) {
              controller.error(error)
            }
          },
   -    })
   +    }, { highWaterMark: 0 })
   ```
   This fixes `bodyLimit()` with `Content-Length`, but not a body that was partly read and then left (`bodyLimit()` with a chunked body over the limit).

2. Or let `drainIncoming()` take the body over the way `IncomingMessage#_dump()` does, which also covers a partly read body. The cost: a reader that is still reading after the response stops getting data.
   ```diff
   +  incoming.removeAllListeners('data')
      incoming.on('data', onData)
   ```

3. Make `DRAIN_TIMEOUT_MS` an idle limit measured on the socket (`socket.bytesRead` also counts what `_dump()` drops), still bounded by `MAX_DRAIN_BYTES`. `server.requestTimeout` (5 minutes by default) still bounds a client that only trickles bytes.
   ```diff
   -  const timer = setTimeout(forceClose, DRAIN_TIMEOUT_MS)
   +  const socketBytes = () => incoming.socket?.bytesRead ?? 0
   +  const startBytes = socketBytes()
   +  let lastBytes = startBytes
   +  const timer = setInterval(() => {
   +    const now = socketBytes()
   +    if (now === lastBytes || now - startBytes > MAX_DRAIN_BYTES) {
   +      forceClose()
   +    }
   +    lastBytes = now
   +  }, DRAIN_TIMEOUT_MS)
      timer.unref?.()
   ```
   (`cleanup()`'s `clearTimeout(timer)` clears an interval too.)

Whether the client sent the whole body and then read the response (Windows; the same on Linux for 2.1.11, 1, 2 and 2 + 3):

| | 2.1.11 | 1 | 2 | 3 | 1 + 3 | 2 + 3 |
| --- | --- | --- | --- | --- | --- | --- |
| `bodyLimit()`, 13 MB with `Content-Length` | no | yes | yes | no | yes | yes |
| `bodyLimit()`, 13 MB chunked | no | no | yes | no | no | yes |
| 401 (sync and async handler), 4 MB at 2 MB/s | no | no | no | yes | yes | yes |
| 401 (sync and async handler), 13 MB | yes | yes | yes | yes | yes | yes |
| a handler that reads the whole body, 13 MB | yes | yes | yes | yes | yes | yes |

With 2 + 3, Chromium on Windows gets the 413 and the 401, and the server receives each POST once.

Until then, an app can read the rest of the body itself before it answers, for example in a middleware that, after `await next()`, runs `await c.req.raw.body?.pipeTo(new WritableStream())` when the body is neither used nor locked.

Environment: `@hono/node-server` 2.1.11, `hono` 4.13.23 (the same with 5.0.0-rc.1), Node 22.19.0, Windows 11 and Linux (WSL2, Ubuntu 24.04), Chromium from Playwright 1.61.1 on Windows.
