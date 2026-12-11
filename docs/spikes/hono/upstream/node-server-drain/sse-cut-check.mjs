// What Chromium's console says when an EventSource's stream is cut through the writer, per runtime.
//   node sse-cut-check.mjs [node|bun|deno ...]     (default: all three)
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { binary } from '../../runtimes/command.mjs'

const script = fileURLToPath(new URL('./sse-cut-server.mjs', import.meta.url))
const COMMANDS = {
  node: (port) => [process.execPath, [script, String(port)]],
  bun: (port) => [binary('bun'), ['run', script, String(port)]],
  deno: (port) => [binary('deno'), ['run', '-A', script, String(port)]],
}
const browser = await chromium.launch()
let port = 3260
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(COMMANDS)) {
  const [command, args] = COMMANDS[name](port)
  const server = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] })
  const what = await new Promise((ready) => server.stdout.on('data', (data) => { const line = String(data); if (line.startsWith('ready')) ready(line.slice(6).trim()) }))
  const page = await browser.newPage()
  const lines = []
  page.on('console', (message) => lines.push(message.text()))
  await page.goto(`http://localhost:${port}/`)
  const seen = await page.evaluate(() => new Promise((done) => {
    const events = []
    const source = new EventSource('/sse')
    source.onmessage = (e) => events.push(`message ${e.data}`)
    source.onerror = () => { events.push(`error, readyState ${source.readyState}`); source.close(); done(events) }
  }))
  await page.waitForTimeout(200)
  console.log(`${what.padEnd(14)} EventSource: ${seen.join(' → ')}; console: ${JSON.stringify(lines)}`)
  await page.close()
  server.kill()
  port++
}
await browser.close()
