// The checks against each build (each server in its own process: two builds in one process would fight over
// the global Request / Response).
//   node matrix.mjs [build ...]          a build, or bun / deno (that runtime's own server); default: index.mjs index.p1.mjs index.p2.mjs index.p3.mjs index.p13.mjs index.p23.mjs
// A cell is the status the client read after it had sent the whole body, or the error that ended its send.
import { spawn } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { binary } from '../../runtimes/command.mjs'

const MB = 1024 * 1024
const builds = process.argv.slice(2).length ? process.argv.slice(2) : ['index.mjs', 'index.p1.mjs', 'index.p2.mjs', 'index.p3.mjs', 'index.p13.mjs', 'index.p23.mjs']
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A node-server build runs on Node; `bun` / `deno` run the same server.mjs on that runtime's own server
// (the binary as ../../runtimes/command.mjs finds it).
function serverOn(build, port) {
  const script = fileURLToPath(new URL('./server.mjs', import.meta.url))
  if (build === 'bun') return [binary('bun'), ['run', script, '-', String(port)]]
  if (build === 'deno') return [binary('deno'), ['run', '-A', script, '-', String(port)]]
  return [process.execPath, [script, build, String(port)]]
}
function start(build, port) {
  const [command, args] = serverOn(build, port)
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((ready, fail) => {
    child.stdout.on('data', (data) => { if (String(data).includes('ready')) ready(child) })
    child.on('exit', (code) => fail(new Error(`server.mjs ${build} exited with ${code}`)))
  })
}

/** Sends the whole request first and reads the response afterwards, as a browser does. */
function upload(port, path, size, { bytesPerSecond = 0, chunked = false } = {}) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    socket.pause()
    let response = ''
    const done = (outcome) => { resolve(outcome); socket.destroy() }
    socket.on('connect', async () => {
      socket.write(`POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/octet-stream\r\n${chunked ? 'Transfer-Encoding: chunked' : `Content-Length: ${size}`}\r\n\r\n`)
      const step = 64 * 1024
      for (let sent = 0; sent < size && !socket.destroyed; sent += step) {
        const n = Math.min(step, size - sent)
        const data = chunked ? Buffer.concat([Buffer.from(`${n.toString(16)}\r\n`), Buffer.alloc(n), Buffer.from('\r\n')]) : Buffer.alloc(n)
        const flushed = socket.write(data)
        if (bytesPerSecond) await sleep((step / bytesPerSecond) * 1000)
        else if (!flushed) await new Promise((r) => socket.once('drain', r))
      }
      if (chunked && !socket.destroyed) socket.write('0\r\n\r\n')
      if (!socket.destroyed) socket.resume()
    })
    socket.on('data', (data) => { response += data; if (response.includes('\r\n\r\n')) done(response.slice(9, 12)) })
    socket.on('error', (error) => done(error.code))
    socket.on('close', () => done('closed'))
  })
}

/** A Node client on a keep-alive connection: the 413, then a GET (* = on the same connection). */
async function keepAlive(port) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  const send = (method, path, body) => new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, agent }, (res) => {
      res.resume()
      res.on('end', () => resolve(`${res.statusCode}${req.reusedSocket ? '*' : ''}`))
    })
    req.on('error', (error) => resolve(error.code))
    req.on('socket', (socket) => socket.on('error', () => {})) // an error after the response (EPIPE on Linux)
    req.end(body)
  })
  const first = await send('POST', '/limited', Buffer.alloc(13 * MB))
  const next = await send('GET', '/ping')
  agent.destroy()
  return `${first}, then ${next}`
}

const CHECKS = [
  ['bodyLimit, 13 MB, Content-Length', (port) => upload(port, '/limited', 13 * MB)],
  ['bodyLimit, 13 MB, chunked', (port) => upload(port, '/limited', 13 * MB, { chunked: true })],
  ['401 sync, 13 MB', (port) => upload(port, '/private', 13 * MB)],
  ['401 async, 13 MB', (port) => upload(port, '/private-async', 13 * MB)],
  ['401 sync, 4 MB at 2 MB/s', (port) => upload(port, '/private', 4 * MB, { bytesPerSecond: 2 * MB })],
  ['401 async, 4 MB at 2 MB/s', (port) => upload(port, '/private-async', 4 * MB, { bytesPerSecond: 2 * MB })],
  ['whole body read, 13 MB', (port) => upload(port, '/echo', 13 * MB)],
  ['keep-alive: 413, then GET', (port) => keepAlive(port)],
]

let port = 3200
const rows = []
for (const build of builds) {
  const server = await start(build, port)
  const row = []
  for (const [, run] of CHECKS) row.push(await run(port))
  server.kill()
  rows.push([build, ...row])
  port++
}
const header = ['', ...CHECKS.map(([name]) => name)]
const width = Math.max(...header.map((h) => h.length))
for (let i = 1; i < header.length; i++) {
  console.log(`${header[i].padEnd(width)}  ${rows.map((row) => String(row[i]).padEnd(22)).join('')}`)
}
console.log(`${''.padEnd(width)}  ${rows.map((row) => row[0].padEnd(22)).join('')}`)
