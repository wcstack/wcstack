/**
 * Records what Chromium does in each scenario (scenarios.js) with a real server: chromium.json, which
 * streams.test.ts compares the host with. Run by hand, where Playwright and its browsers are:
 *
 *   node __tests__/fixtures/streams/record.mjs [a directory with Playwright, default: the repository's e2e]
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SCENARIOS } from "./scenarios.js";

const from = process.argv[2] ?? fileURLToPath(new URL("../../../../../e2e", import.meta.url));
const { chromium } = createRequire(resolve(from, "package.json"))("playwright");

/** The connections that wait for the server's answer, oldest first, and the one that is open. */
let waiting = [];
let open = null;
let received = [];

/** A frame of a WebSocket, from the server. */
const frame = (opcode, body) => Buffer.concat([Buffer.from([0x80 | opcode, body.length]), body]);
/** The frames in what came from the page. (Short ones: that is all the scenarios send.) */
function* frames(data) {
  for (let at = 0; at + 6 <= data.length;) {
    const size = data[at + 1] & 0x7f;
    const mask = data.subarray(at + 2, at + 6);
    yield { opcode: data[at] & 0x0f, body: Buffer.from(data.subarray(at + 6, at + 6 + size).map((byte, i) => byte ^ mask[i % 4])) };
    at += 6 + size;
  }
}

let html = "";
const server = createServer((request, response) => {
  if (!/event-stream/.test(request.headers.accept ?? "")) {
    response.setHeader("content-type", "text/html");
    response.end(request.url === "/page" ? html : "");
    return;
  }
  const one = {
    headers: request.headers,
    accept() { response.writeHead(200, { "content-type": "text/event-stream" }); response.flushHeaders(); },
    answer(status) { response.writeHead(status); response.end(); },
    send({ data, event, id, retry }) { response.write(`${event ? `event: ${event}\n` : ""}${id ? `id: ${id}\n` : ""}${retry ? `retry: ${retry}\n` : ""}${data.split("\n").map((line) => `data: ${line}\n`).join("")}\n`); },
    close() { response.end(); },
    drop() { response.destroy(); },
  };
  waiting.push(one);
  response.on("close", () => { waiting = waiting.filter((other) => other !== one); });
});
server.on("upgrade", (request, socket) => {
  let isEnding = false;
  const one = {
    headers: request.headers,
    accept({ protocol }) {
      const key = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n${protocol ? `Sec-WebSocket-Protocol: ${protocol}\r\n` : ""}\r\n`);
    },
    answer(status) { socket.end(`HTTP/1.1 ${status} No\r\nContent-Length: 0\r\n\r\n`); },
    send({ data }) { socket.write(frame(1, Buffer.from(data))); },
    close(code, reason = "") { const body = Buffer.alloc(2 + Buffer.byteLength(reason)); body.writeUInt16BE(code); body.write(reason, 2); isEnding = true; socket.write(frame(8, body)); },
    drop() { socket.destroy(); },
  };
  waiting.push(one);
  socket.on("data", (data) => {
    for (const { opcode, body } of frames(data)) {
      // (who ends it first is answered once)
      if (opcode === 8) { if (!isEnding) socket.write(frame(8, body)); socket.end(); } else received.push(opcode === 1 ? body.toString() : `[${body.length} bytes]`);
    }
  });
  socket.on("error", () => {});
  socket.on("close", () => { waiting = waiting.filter((other) => other !== one); });
});
await new Promise((done) => { server.listen(0, done); });
const origin = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();
const traces = { version: browser.version() };
for (const [name, { page: code, steps }] of Object.entries(SCENARIOS)) {
  [waiting, open, received] = [[], null, []];
  html = `<!DOCTYPE html><html><head><script>window.logged = []; const log = (...what) => { logged.push(what); };</script></head><body><script>{ ${code} }</script></body></html>`;
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on("pageerror", ({ message }) => { errors.push(message); });
  await page.goto(`${origin}/page`, { waitUntil: "commit" });
  await delay(150);
  const heard = () => page.evaluate(() => logged.splice(0));
  const trace = [await heard()];
  for (const step of steps) {
    if (step.request) {
      for (let i = 0; i < 100 && waiting.length === 0; i++) await delay(20);
      trace.push(step.request.map((header) => waiting[0].headers[header] ?? null));
      continue;
    }
    if (step.received) { trace.push(received.splice(0)); continue; }
    if (step.page) await page.evaluate(step.page);
    else if (step.open) { open = waiting.shift(); open.accept(step); }
    else if (step.status) waiting.shift().answer(step.status);
    else if (step.send) open.send(step.send);
    else if (step.close) { open.close(step.close, step.reason); open = null; }
    else if (step.drop) { (open ?? waiting.shift()).drop(); open = null; }
    await delay(step.close || step.drop ? 25 : 120);
    trace.push(await heard());
  }
  traces[name] = { trace, errors };
  await page.close();
}
await browser.close();
server.closeAllConnections();
server.close();
writeFileSync(new URL("./chromium.json", import.meta.url), `${JSON.stringify(traces, null, 1).replaceAll(origin, "http://localhost").replaceAll(origin.replace("http", "ws"), "ws://localhost")}\n`);
console.log(traces.version, Object.keys(SCENARIOS).length);
