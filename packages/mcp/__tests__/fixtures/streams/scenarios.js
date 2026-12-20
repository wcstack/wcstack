/**
 * Connections that stay open: what a page hears of an `EventSource` and a `WebSocket`, step by step. Each
 * scenario runs against a real server in a real browser (record.mjs, by hand) and in the host
 * (streams.test.ts). `page` is the page's script; `steps` are what its server does, and what the page does
 * in between (`page`). `log()` takes down what the page hears; after each step that is told, and taken anew.
 *
 * The server takes the oldest connection that waits: `open` accepts it (with a `protocol`), `status`
 * answers it otherwise, `drop` ends it as a lost connection does — one that waits, or the open one. `send`
 * is a message, `close` ends the open one. `request` tells the headers the one that waits came with.
 */
const LISTEN = `
  const states = (c) => c.readyState;
  const listen = (c, names) => { for (const name of names) { c.addEventListener(name, (e) => log(name, e.type === "close" ? [e.code, e.reason, e.wasClean] : e.data !== undefined ? [e.data, e.lastEventId, e.origin === location.origin || e.origin.startsWith("ws:")] : [], states(c))); c["on" + name] = () => log("on" + name); } return c; };`;
const SSE = `${LISTEN} const es = window.es = listen(new EventSource("/events?a=1"), ["open", "message", "error"]); es.addEventListener("news", (e) => log("news", e.type, e.data, e.lastEventId)); log("made", es.readyState, es.url, es.withCredentials, EventSource.OPEN, es.CLOSED);`;
const WS = `${LISTEN} const ws = window.ws = listen(new WebSocket("/live"), ["open", "message", "error", "close"]); log("made", ws.readyState, ws.url, ws.protocol, ws.binaryType, WebSocket.OPEN, ws.CLOSED);`;

export const SCENARIOS = {
  // ---- EventSource
  sseMessages: {
    page: SSE,
    steps: [{ request: ["accept"] }, { open: true }, { send: { data: "hello" } }, { send: { data: "two\nlines" } }, { send: { data: '{"a":1}', event: "news", id: "7" } }, { send: { data: "after" } }, { send: { data: "" } },
      { page: `es.close(); log("closed", es.readyState);` }, { page: `es.close();` }],
  },
  sseEnds: {
    page: SSE,
    steps: [{ open: true }, { send: { data: "x", id: "9", retry: 40 } }, { close: true }, { request: ["last-event-id"] }, { open: true }, { drop: true }, { request: ["last-event-id"] }, { page: `es.close();` }],
  },
  sseRefused: { page: SSE, steps: [{ status: 500 }, { page: `log(es.readyState);` }] },
  sseNoContent: { page: SSE, steps: [{ status: 204 }, { page: `log(es.readyState);` }] },
  sseClosedEarly: { page: SSE, steps: [{ page: `es.close(); log("closed", es.readyState);` }] },
  sseBad: { page: `try { new EventSource("http://["); } catch (e) { log(e.name); } const c = new EventSource("/x", { withCredentials: true }); log(c.withCredentials, c instanceof EventTarget, Object.prototype.toString.call(c)); c.close();`, steps: [] },
  sseHandlers: {
    page: `const es = window.es = new EventSource("/h"); es.onmessage = (e) => { log("one", e.data); throw new Error("in a handler"); }; es.addEventListener("message", () => { log("two"); es.close(); }); es.onopen = () => log("open");`,
    steps: [{ open: true }, { send: { data: "a" } }, { page: `log(es.readyState);` }],
  },
  // ---- WebSocket
  wsMessages: {
    page: WS,
    steps: [{ open: true }, { send: { data: "hello" } }, { send: { data: '{"a":1}' } }, { page: `ws.send("from the page"); ws.send(JSON.stringify({ b: 2 })); log(ws.bufferedAmount >= 0);` }, { received: true }, { close: 1000 }, { page: `log(ws.readyState); ws.send("late"); ws.close(); log("no error");` }],
  },
  wsCloseCodes: { page: WS, steps: [{ open: true }, { close: 4001, reason: "full" }] },
  wsPageCloses: { page: WS, steps: [{ open: true }, { page: `ws.close(); log(ws.readyState);` }] },
  wsPageClosesWith: { page: WS, steps: [{ open: true }, { page: `ws.close(3001, "bye"); log(ws.readyState);` }] },
  wsDropped: { page: WS, steps: [{ open: true }, { drop: true }] },
  wsRefused: { page: WS, steps: [{ status: 503 }] },
  wsNoServer: { page: WS, steps: [{ drop: true }] },
  wsClosedEarly: { page: WS, steps: [{ page: `ws.close(); log(ws.readyState);` }] },
  wsTooEarly: { page: `${WS} try { ws.send("x"); } catch (e) { log(e.name); }`, steps: [{ open: true }, { page: `for (const args of [[1001], [1000, "x".repeat(124)], [5000]]) try { ws.close(...args); } catch (e) { log(e.name); } log(ws.readyState);` }] },
  wsBad: {
    page: `for (const [url, protocols] of [["ftp://x/"], ["http://["], ["/a", ["p", "p"]], ["/a", "a b"], ["/a#hash"]]) try { const c = new WebSocket(url, protocols); log(c.url); c.close(); } catch (e) { log(url, e.name); }
      log(new WebSocket("https://example.invalid/x").url);`,
    steps: [],
  },
  wsProtocol: { page: `const ws = window.ws = new WebSocket("/p", ["chat.v2", "chat.v1"]); ws.onopen = () => log("open", ws.protocol); ws.onclose = (e) => log("close", e.code);`, steps: [{ request: ["sec-websocket-protocol"] }, { open: true, protocol: "chat.v2" }] },
  wsBinary: { page: `const ws = window.ws = new WebSocket("/b"); ws.binaryType = "arraybuffer"; log(ws.binaryType); ws.binaryType = "nonsense"; log(ws.binaryType); ws.onopen = () => { ws.send(new Uint8Array([1, 2, 3])); ws.send(new Blob(["abcd"])); log("sent"); };`, steps: [{ open: true }, { received: true }] },
};
