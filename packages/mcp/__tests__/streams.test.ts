/**
 * 開いたままの接続(EventSource と WebSocket)。サーバー役が開き、送り、終える。ページに聞こえることとその順は、
 * 実ブラウザの記録(fixtures/streams)と同じ。
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPageHost, type PageHost } from "../src/host";
import type { ServerMessage } from "../src/streams";
// @ts-expect-error — plain JavaScript: the same scenarios run in a real browser (fixtures/streams/record.mjs)
import { SCENARIOS } from "./fixtures/streams/scenarios.js";
import { copySite, reopeningHost, type Site } from "./site";

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await reopeningHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

const open = (body: string, head = "") => {
  writeFileSync(join(site.root, "page.html"), `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`);
  return host.open("page.html", { url: "/page" });
};
const texts = (): string[] => host.takeConsole().map(({ text }) => text);
/** 待っている接続の番号。 */
const waiting = async (): Promise<number> => {
  for (let i = 0; i < 200; i++) {
    const [request] = host.takeRequests().filter(({ opens, aborted }) => opens !== undefined && aborted !== true);
    if (request !== undefined) return request.id;
    await delay(5);
  }
  throw new Error("no connection waits");
};

interface Step { request?: string[]; received?: true; page?: string; open?: true; protocol?: string; status?: number; send?: { data: string; event?: string; id?: string; retry?: number }; close?: true | number; reason?: string; drop?: true }

describe("ページに聞こえることは、Chromium の記録と同じ", () => {
  const scenarios = SCENARIOS as Record<string, { page: string; steps: Step[] }>;
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/streams/chromium.json", import.meta.url), "utf8")) as Record<string, { trace: unknown; errors: string[] }>;

  it.each(Object.keys(scenarios))("%s", async (name) => {
    const { page: code, steps } = scenarios[name];
    await open(`<script>{ ${code} }</script>`, `<script>window.logged = []; window.log = (...what) => { logged.push(what); };</script>`);
    const heard = (): unknown => JSON.parse(JSON.stringify((window as unknown as { logged: unknown[] }).logged.splice(0)));
    const trace = [heard()];
    let id = 0;
    let isOpen = false;
    for (const step of steps) {
      if (step.request !== undefined) {
        for (let i = 0; i < 100 && !host.takeRequests().some(({ opens, aborted }) => opens !== undefined && aborted !== true); i++) await delay(5);
        const { headers = {} } = host.takeRequests().find(({ opens }) => opens !== undefined)!;
        trace.push(step.request.map((header) => headers[header] ?? null));
        continue;
      }
      if (step.received === true) {
        trace.push(host.takeReceived().map(({ data }) => data));
        continue;
      }
      const { send, close, reason } = step;
      if (step.page !== undefined) new Function(step.page)();
      else if (step.open === true) {
        id = await waiting();
        isOpen = true;
        await host.respond(id, step.protocol === undefined ? {} : { headers: { "sec-websocket-protocol": step.protocol } });
      } else if (step.status !== undefined) await host.respond(await waiting(), { status: step.status });
      else if (send !== undefined) await host.send(id, { data: send.data, event: send.event, lastEventId: send.id, retry: send.retry });
      else if (step.drop === true && !isOpen) await host.respond(await waiting(), { fail: true });
      else {
        await host.send(id, step.drop === true ? { fail: true } : { close, reason } as ServerMessage);
        isOpen = false;
      }
      await delay(5);
      trace.push(heard());
    }
    const errors = host.takeConsole().filter(({ level }) => level === "error").map(({ text }) => text.replace(/^Uncaught exception in the page: /, ""));
    expect({ trace, errors }).toEqual(recorded[name]);
  });
});

describe("<wcs-sse> と <wcs-ws>", () => {
  const load = (name: string): string => `<script type="module" src="https://esm.run/@wcstack/${name}/auto"></script>`;

  it("<wcs-sse> は、開くまで loading。届いたイベントが state に入り、つなぎ直しは最後の id を言う", async () => {
    const opened = await open(`<wcs-state><script type="module">export default { connected: false, loading: null, last: null, count: 0, $eventTokens: ["came"], $on: { came(state, event) { state.last = event.detail; state.count++; } } };</script></wcs-state>
      <wcs-sse url="/events" events="report" data-wcs="connected: connected; loading: loading; eventToken.message: came"></wcs-sse><p data-wcs="textContent: count"></p>`, load("state") + load("sse"));
    expect([opened.undefinedElements, opened.missingScripts, opened.scriptsNotRun]).toEqual([[], [], []]);
    const [request] = host.takeRequests();
    expect(request).toEqual({ id: request.id, method: "GET", url: "/events", headers: { accept: "text/event-stream" }, opens: "EventSource" });
    expect([host.read("connected"), host.read("loading")]).toEqual([false, true]);
    await host.respond(request.id);
    expect([host.read("connected"), host.read("loading"), host.takeRequests()]).toEqual([true, false, []]);
    await host.send(request.id, { data: { n: 1 }, event: "report", lastEventId: "41", retry: 10 });
    expect(host.read("last")).toEqual({ event: "report", data: { n: 1 }, lastEventId: "41" });
    // ページが聞いていない名前のイベントは、届いても何も起こさない
    await host.send(request.id, { data: "x", event: "other" });
    expect(host.snapshot("p")).toContain(">1<");
    await host.send(request.id, { close: true });
    expect(host.read("connected")).toBe(false);
    const again = await waiting();
    expect(host.takeRequests()).toEqual([{ ...request, id: again, headers: { accept: "text/event-stream", "last-event-id": "41" } }]);
    await expect(host.send(request.id, { data: "late" })).rejects.toThrow(/^No connection \d+ is open\. Open: \(none\)\.$/);
    await expect(host.send(again, { data: "early" })).rejects.toThrow(/It waits: network_respond opens it\. Open: \(none\)/);
    expect(texts()).toEqual([]);
  });

  it("<wcs-ws> が送ったものは takeReceived に出る。切れればつなぎ直す", async () => {
    await open(`<wcs-state><script type="module">export default { connected: false, message: null, out: null, say(event) { this.out = { type: "chat", text: "hi" }; }, $commandTokens: ["bye"], leave() { this.$command.bye.emit(); } };</script></wcs-state>
      <wcs-ws url="/chat" auto-reconnect reconnect-interval="10" data-wcs="connected: connected; message: message; send: out; command.close: $command.bye"></wcs-ws><button data-wcs="onclick: say">say</button>`, load("state") + load("websocket"));
    const [request] = host.takeRequests();
    expect(request).toEqual({ id: request.id, method: "GET", url: "ws://localhost/chat", opens: "WebSocket" });
    await host.respond(request.id);
    expect(host.read("connected")).toBe(true);
    await host.fire("button", "click");
    expect(host.takeReceived()).toEqual([{ id: request.id, data: `{"type":"chat","text":"hi"}` }]);
    await host.send(request.id, { data: { type: "chat", text: "hello" } });
    expect(host.read("message")).toEqual({ type: "chat", text: "hello" });
    await host.send(request.id, { fail: true });
    expect(host.read("connected")).toBe(false);
    const again = await waiting();
    expect(again).toBeGreaterThan(request.id);
    await host.respond(again);
    await host.call("leave");
    expect(host.takeReceived()).toEqual([{ id: again, closed: 1005 }]);
    expect(host.read("connected")).toBe(false);
    expect(texts()).toEqual([]);
  });

  it("送れないものは断り、どれなら送れるかを言う", async () => {
    await open(`<wcs-state json='{"n":1}'></wcs-state><script>window.es = new EventSource("/e"); window.ws = new WebSocket("/w"); window.gone = new WebSocket("/gone"); gone.close();</script>`, load("state"));
    const [e, w, gone] = host.takeRequests();
    expect(gone).toMatchObject({ url: "ws://localhost/gone", opens: "WebSocket", aborted: true });
    await expect(host.respond(e.id, { body: "data: x" })).rejects.toThrow(/opens a connection \(EventSource\), and has no body/);
    await expect(host.respond(e.id, { status: 1 })).rejects.toThrow(/must be an HTTP status/);
    await host.respond(e.id);
    await host.respond(w.id, { status: 101 });
    const refused = (id: number, message: ServerMessage) => expect(host.send(id, message)).rejects;
    await refused(w.id, { data: 1, event: "x" }).toThrow(/is a WebSocket: its messages have "data" only/);
    await refused(e.id, { close: 4000 }).toThrow(/ends without a code/);
    await refused(w.id, { close: 1006 }).toThrow(/a close code a server may send/);
    await refused(e.id, { data: 1, event: "a\nb" }).toThrow(/one line/);
    await refused(e.id, {}).toThrow(/Nothing to send/);
    await refused(e.id, { close: true, fail: true }).toThrow(/give one of them/);
    // 断る答えには、本文があってもよい。ページには見えない
    new Function('window.late = new WebSocket("/late")')();
    const late = await waiting();
    await expect(host.respond(late, { fail: true, body: {} })).rejects.toThrow(/has no body/);
    await host.respond(late, { status: 401, body: { error: "expired" } });
    expect((window as unknown as { late: WebSocket }).late.readyState).toBe(3);
    // 断られた接続(200 でも、種類が text/event-stream でないもの)は、開いていない
    new Function('window.html = new EventSource("/html")')();
    const html = await waiting();
    await host.respond(html, { headers: { "content-type": "text/html" } });
    expect((window as unknown as { html: EventSource }).html.readyState).toBe(2);
    await refused(html, { data: 1 }).toThrow(/No connection \d+ is open/);
    await refused(9999, { data: 1 }).toThrow(new RegExp(`Open: ${e.id} \\(EventSource http://localhost/e\\), ${w.id} \\(WebSocket ws://localhost/w\\)`));
    // 待つ接続があっても、メソッドの答えは待たされない
    expect(texts()).toEqual([]);
  });

  it("答えを待つ接続は、メソッドの呼び出しを pending にしない", async () => {
    await open(`<wcs-state><script type="module">export default { n: 1, async later() { await new Promise((done) => setTimeout(done, 1300)); return "done"; } };</script></wcs-state><script>window.es = new EventSource("/e");</script>`, load("state"));
    expect(await host.call("later")).toEqual({ result: "done" });
  });
});
