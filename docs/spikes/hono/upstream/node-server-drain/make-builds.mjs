// Writes patched copies of the installed @hono/node-server dist/index.mjs next to it (node_modules only):
//   p1   the body wrapper has a high-water mark of 0: touching request.body does not start reading it
//   p2   drainIncoming() removes the other 'data' listeners first, as IncomingMessage#_dump() does
//   p3   drainIncoming() gives up after DRAIN_TIMEOUT_MS without progress on socket.bytesRead (or past
//        MAX_DRAIN_BYTES), not after DRAIN_TIMEOUT_MS in total
//   p13, p23   the combinations
//   node make-builds.mjs        (again after npm install / npm ci: they live in node_modules)
import { readFile, writeFile } from 'node:fs/promises'

const dist = new URL('./node_modules/@hono/node-server/dist/', import.meta.url)
const source = await readFile(new URL('index.mjs', dist), 'utf8')

const PATCHES = {
  p1: [
    // the end of the wrapper's ReadableStream in newRequestFromIncoming() (the one whose pull calls Readable.toWeb)
    ['\t\t\t\tcontroller.error(error);\n\t\t\t}\n\t\t} });\n\t} else {', '\t\t\t\tcontroller.error(error);\n\t\t\t}\n\t\t} }, { highWaterMark: 0 });\n\t} else {'],
  ],
  p2: [['\tincoming.on("data", onData);\n\tincoming.on("end", cleanup);', '\tincoming.removeAllListeners("data");\n\tincoming.on("data", onData);\n\tincoming.on("end", cleanup);']],
  p3: [
    [
      '\tconst timer = setTimeout(forceClose, DRAIN_TIMEOUT_MS);',
      [
        '\tconst socketBytes = () => incoming.socket?.bytesRead ?? 0;',
        '\tconst startBytes = socketBytes();',
        '\tlet lastBytes = startBytes;',
        '\tconst timer = setInterval(() => {',
        '\t\tconst now = socketBytes();',
        '\t\tif (now === lastBytes || now - startBytes > MAX_DRAIN_BYTES) forceClose();',
        '\t\tlastBytes = now;',
        '\t}, DRAIN_TIMEOUT_MS);',
      ].join('\n'),
    ],
  ],
}
// honojs/node-server#436 (moka-qiita:fix/435-drain), its src/listener.ts change written out on the dist
PATCHES.pr436 = [
  [
    '\tlet bytesRead = 0;\n\tconst cleanup = () => {\n\t\tclearTimeout(timer);\n\t\tincoming.off("data", onData);\n\t\tincoming.off("end", cleanup);\n\t\tincoming.off("error", cleanup);\n\t};',
    [
      '\tconst initialSocket = incoming.socket;',
      '\tconst hasSocketBytesRead = typeof initialSocket?.bytesRead === "number";',
      '\tconst startBytes = hasSocketBytesRead ? initialSocket.bytesRead : 0;',
      '\tlet lastBytes = startBytes;',
      '\tlet bytesRead = 0;',
      '\tconst cleanup = () => {',
      '\t\tclearInterval(timer);',
      '\t\tincoming.off("data", onData);',
      '\t\tincoming.off("end", cleanup);',
      '\t\tincoming.off("error", cleanup);',
      '\t\tincoming.off("close", cleanup);',
      '\t};',
    ].join('\n'),
  ],
  [
    '\tconst timer = setTimeout(forceClose, DRAIN_TIMEOUT_MS);',
    [
      '\tconst timer = setInterval(() => {',
      '\t\tconst now = hasSocketBytesRead ? incoming.socket?.bytesRead ?? lastBytes : bytesRead;',
      '\t\tif (now === lastBytes || now - startBytes > MAX_DRAIN_BYTES) {',
      '\t\t\tforceClose();',
      '\t\t\treturn;',
      '\t\t}',
      '\t\tlastBytes = now;',
      '\t}, DRAIN_TIMEOUT_MS);',
    ].join('\n'),
  ],
  [
    '\tincoming.on("data", onData);\n\tincoming.on("end", cleanup);\n\tincoming.on("error", cleanup);\n\tincoming.resume();',
    '\tincoming.removeAllListeners("data");\n\tincoming.on("data", onData);\n\tincoming.on("end", cleanup);\n\tincoming.on("error", cleanup);\n\tincoming.on("close", cleanup);\n\tincoming.resume();',
  ],
]
const BUILDS = { p1: ['p1'], p2: ['p2'], p3: ['p3'], p13: ['p1', 'p3'], p23: ['p2', 'p3'], pr436: ['pr436'] }

for (const [name, parts] of Object.entries(BUILDS)) {
  let text = source
  for (const part of parts) {
    for (const [before, after] of PATCHES[part]) {
      const count = text.split(before).length - 1
      if (count !== 1) throw new Error(`${part}: the text to replace occurs ${count} times — the installed node-server is not 2.1.11?`)
      text = text.replace(before, after)
    }
  }
  await writeFile(new URL(`index.${name}.mjs`, dist), text)
  console.log(`wrote dist/index.${name}.mjs (${parts.join(' + ')})`)
}
