// What Chromium gets of an early 413 / 401 per build (needs `npx playwright-core install chromium-headless-shell`
// once, or the browsers Playwright 1.61 already cached).
//   node browser-check.mjs [build ...]   a build, or bun / deno (that runtime's own server); default: index.mjs index.p23.mjs
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { binary } from '../../runtimes/command.mjs'
import { chromium } from 'playwright-core'

const MB = 1024 * 1024
const builds = process.argv.slice(2).length ? process.argv.slice(2) : ['index.mjs', 'index.p23.mjs']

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
  return new Promise((ready) => child.stdout.on('data', (data) => { if (String(data).includes('ready')) ready(child) }))
}

const browser = await chromium.launch()
let port = 3240
for (const build of builds) {
  const server = await start(build, port)
  const base = `http://localhost:${port++}`
  const page = await browser.newPage()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  for (const [label, path, size, upload] of [
    ['fetch 13 MB to /limited (413)', '/limited', 13 * MB, -1],
    ['fetch 4 MB to /private (401), upload at 2 MB/s', '/private', 4 * MB, 2 * MB],
  ]) {
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await page.goto(`${base}/`)
    const before = await (await fetch(`${base}/seen`)).json()
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: upload })
    const outcome = await page.evaluate(async ({ path, size }) => {
      const started = performance.now()
      try {
        const res = await fetch(path, { method: 'POST', body: new Blob([new Uint8Array(size)]) })
        return `${res.status} ${await res.text()} (${Math.round(performance.now() - started)} ms)`
      } catch (error) {
        return `${error} (${Math.round(performance.now() - started)} ms)`
      }
    }, { path, size })
    const after = await (await fetch(`${base}/seen`)).json()
    const key = path.slice(1)
    console.log(`${build.padEnd(14)} ${label}: ${outcome}; the server got the POST ${after[key] - before[key]}×`)
  }
  await page.close()
  server.kill()
}
await browser.close()
