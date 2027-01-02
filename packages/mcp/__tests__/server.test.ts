import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createMcpServer, MAX_CHANGES, MAX_LIST_CHARS, MAX_REQUESTS, MAX_RESULT_CHARS, STATE_URI } from "../src/server";
import { createPages, type Pages } from "../src/threads";
import { VERSION } from "../src/version";
import { copySite, type Site } from "./site";
import { builtThread, type BuiltThread } from "./thread";

// (the thread's module is built first, and each page is a thread: on a busy machine that takes its time)
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let site: Site;
let thread: BuiltThread;
let pages: Pages;
let client: Client;
const updated: string[] = [];

type Printed = { level: string; text: string; count?: number }[];
type Requests = { id: number; method: string; url: string; aborted?: true }[];
type Changed = { written?: Record<string, unknown>; unwritten?: Record<string, unknown>; notShown?: Record<string, string>; errors?: Record<string, string> };

/**
 * A tool's answer: the JSON object it gave without its `changed` / `changedMore`, `requests` /
 * `requestsMore` and `console`, those, and whether it was a failure.
 */
async function call(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ payload: Record<string, any>; changed: Changed; changedMore?: number; requests: Requests; requestsMore?: number; printed: Printed; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0].text;
  const whole = JSON.parse(text);
  // テキストと structuredContent は同じ内容
  expect(result.structuredContent).toEqual(whole);
  const { changed, changedMore, requests, requestsMore, console: printed, ...payload } = whole;
  // changed・requests・console はどの答えにもある(何も無ければ空)
  expect(changed).toBeTypeOf("object");
  expect(Array.isArray(requests)).toBe(true);
  expect(Array.isArray(printed)).toBe(true);
  return { payload, changed, changedMore, requests, requestsMore, printed, isError: result.isError === true };
}

beforeAll(async () => {
  site = copySite();
  thread = await builtThread();
  pages = createPages({ root: site.root, stderr: () => undefined, thread: thread.url });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(pages).connect(serverSide);
  client = new Client({ name: "test", version: "0.0.0" });
  client.setNotificationHandler("notifications/resources/updated", (notification) => {
    updated.push(notification.params.uri);
  });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  await pages.close();
  thread.remove();
  site.remove();
});

describe("サーバーの自己紹介", () => {
  it("名前・バージョン・使い方を伝える", () => {
    expect(client.getServerVersion()).toMatchObject({ name: "wcs-mcp", version: VERSION });
    expect(client.getInstructions()).toContain("Start with page_open");
  });

  it("ツールを決まった順で並べ、読むだけのものに印を付ける", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["page_open", "page_go", "page_wait", "state_describe", "state_read", "state_write", "state_call", "dom_snapshot", "dom_fire", "network_respond", "network_send"]);
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name);
    expect(readOnly).toEqual(["state_describe", "state_read", "dom_snapshot"]);
    const write = tools.find((t) => t.name === "state_write")!;
    expect(write.inputSchema.required).toEqual(["path", "value"]);
    expect(Object.keys(write.inputSchema.properties!)).toEqual(["path", "value", "indexes", "dialog"]);
    expect(tools.find((t) => t.name === "page_open")!.inputSchema.properties!.file).toMatchObject({ type: "string" });
  });
});

describe("ページを開く前", () => {
  it("リソースは page: null を返す", async () => {
    const { contents } = await client.readResource({ uri: STATE_URI });
    expect(JSON.parse((contents[0] as { text: string }).text)).toEqual({ page: null, state: null });
  });

  it("ツールは isError と、先に開くよう伝える error を返す", async () => {
    const { payload, isError } = await call("state_describe");
    expect(isError).toBe(true);
    expect(payload.error).toMatch(/No page is open/);
  });
});

describe("page_open", () => {
  it("ページを開いて、state のキーと未定義の要素を返す", async () => {
    const { payload, requests, printed, isError } = await call("page_open", { file: "cart/index.html" });
    expect(isError).toBe(false);
    expect(payload.page).toBe("cart/index.html");
    expect(payload.undefinedElements).toEqual([]);
    expect(payload.missingScripts).toEqual([]);
    // ページの <wcs-fetch> が出したリクエストは、答えを待っている
    expect(requests).toEqual([{ id: expect.any(Number), method: "GET", url: "/api/items" }]);
    expect(payload.state.methods).toContain("add(name, price = 0)");
    expect(payload.state.getters.total).toBe(275);
    // 何も出ていないことも、空の console で言う
    expect(printed).toEqual([]);
  });

  it("開いたことのあるファイルは、前の答えと違うところだけを返す。state_describe はいつも全部", async () => {
    const page = (extra: string, count: number): void => {
      const keys = Array.from({ length: 20 }, (_, i) => `key${i}: "${"value".repeat(3)}"`).join(", ");
      writeFileSync(join(site.root, "again.html"), `<body><wcs-state><script type="module">export default { ${keys}, count: ${count}, get twice() { return this.count * 2; }, ${extra} };</script></wcs-state></body>`);
    };
    page(`old: 1, big: "x".repeat(300)`, 1);
    const first = (await call("page_open", { file: "again.html" })).payload.state;
    expect(Object.keys(first.data)).toHaveLength(22);
    expect(first).toMatchObject({ getters: { twice: 2 }, notShown: { big: "string" } });
    expect(first).not.toHaveProperty("asBefore");

    page(`fresh() {}, big: "y".repeat(300)`, 2);
    expect((await call("page_open", { file: "again.html" })).payload.state).toEqual({
      data: { count: 2 }, getters: { twice: 4 }, methods: ["fresh()"], gone: ["old"],
      // (長い値は、別の値になったことだけを言う)
      notShown: { big: "string" },
      asBefore: "20 more key(s) are as your last page_open or state_describe of this file gave them; state_describe gives them all.",
    });
    const all = (await call("state_describe")).payload.state;
    expect(Object.keys(all.data)).toHaveLength(21);
    // 間に別のページを開いても、比べる相手は同じファイルの前の答え
    await call("page_open", { file: "inline.html" });
    expect((await call("page_open", { file: "again.html" })).payload.state).toEqual({ asBefore: expect.stringMatching(/^24 more/) });
  });

  it("失敗は isError と理由を返す", async () => {
    const outside = await call("page_open", { file: "../outside.html" });
    expect(outside.isError).toBe(true);
    expect(outside.payload.error).toMatch(/is outside the directory/);
    const missing = await call("page_open", { file: "nope.html" });
    expect(missing.isError).toBe(true);
    expect(missing.payload.error).toMatch(/Cannot read "nope.html"/);
  });

  it("ページの console 出力が、その答えの console に載る", async () => {
    const { payload, printed, isError } = await call("page_open", { file: "inline.html" });
    expect(isError).toBe(false);
    expect(Object.keys(payload.state.data)).toEqual(["title", "user"]);
    expect(JSON.stringify(printed)).toContain("titel");
    // 一度伝えたものは次の答えには載らない
    expect((await call("state_describe")).printed).toEqual([]);
  });

  it("引数がスキーマに合わなければ、ツールに届く前に断る", async () => {
    const result = await client.callTool({ name: "page_open", arguments: {} }).then((r) => r, (e: unknown) => e);
    const failed = result instanceof Error || (result as { isError?: boolean }).isError === true;
    expect(failed).toBe(true);
    expect(pages.page).toBe("inline.html");
  });
});

describe("state のツール", () => {
  beforeAll(async () => {
    await call("page_open", { file: "cart/index.html" });
  });

  it("state_describe はページと、種類ごとのキーを、短ければ値ごと返す", async () => {
    const { payload } = await call("state_describe");
    expect(payload.page).toBe("cart/index.html");
    expect(payload.state.data.items).toEqual([{ name: "apple", price: 100, qty: 2 }, { name: "banana", price: 50, qty: 1 }]);
    expect(payload.state.getters.label).toBe("0 clicks");
    expect(payload.state.settable).toEqual(["label"]);
  });

  it("state_read は値を返し、無い値は undefined: true を付ける", async () => {
    expect((await call("state_read", { path: "total" })).payload).toEqual({ value: 275 });
    expect((await call("state_read", { path: "items.*.name", indexes: [1] })).payload).toEqual({ value: "banana" });
    expect((await call("state_read", { path: "note" })).payload).toEqual({ value: null });
    expect((await call("state_read", { path: "note.deep" })).payload).toEqual({ value: null, undefined: true });
  });

  it("state_read の間違ったパスは、キーの一覧つきの error", async () => {
    const { payload, isError } = await call("state_read", { path: "cuont" });
    expect(isError).toBe(true);
    expect(payload.error).toMatch(/The state has no "cuont"\. Its keys: count, /);
  });

  it("state_write は読み戻した値を返し、DOM が追随する", async () => {
    expect((await call("state_write", { path: "count", value: 5 })).payload).toEqual({ value: 5 });
    expect((await call("state_write", { path: "items.*.qty", value: 3, indexes: [1] })).payload).toEqual({ value: 3 });
    expect((await call("dom_snapshot", { selector: "#total" })).payload.html).toContain(">385</p>");
    const refused = await call("state_write", { path: "total", value: 1 });
    expect(refused.isError).toBe(true);
    expect(refused.payload.error).toMatch(/getter without a setter/);
  });

  it("state_call は戻り値を result に入れ、無ければ undefined: true を付ける", async () => {
    expect((await call("state_call", { method: "add", args: ["cherry", 30] })).payload).toEqual({ result: 3 });
    expect((await call("state_call", { method: "increment" })).payload).toEqual({ result: null, undefined: true });
    expect((await call("state_call", { method: "later", args: [5] })).payload).toEqual({ result: "done" });
  });

  it("state_call の失敗は error になり、メソッドの console 出力も載る", async () => {
    const boom = await call("state_call", { method: "boom" });
    expect(boom.isError).toBe(true);
    expect(boom.payload.error).toBe("boom from method");
    const said = await call("state_call", { method: "say", args: ["hi"] });
    expect(said.payload).toEqual({ result: null, undefined: true });
    expect(said.printed).toEqual([{ level: "log", text: "page says hi" }]);
    const nope = await call("state_call", { method: "nope" });
    expect(nope.payload.error).toMatch(/The state has no method "nope"/);
  });

  it("大きすぎる答えは、絞るよう伝える error にする", async () => {
    await call("state_write", { path: "note", value: "short" });
    await pages.ask("write", "note", "x".repeat(MAX_RESULT_CHARS + 1));
    const { payload, isError } = await call("state_read", { path: "note" });
    expect(isError).toBe(true);
    expect(payload.error).toMatch(/The answer is \d+ characters, over the 100000 this server gives/);
    await pages.ask("write", "note", null);
  });

  it("console 出力が多すぎても答えは失敗にならず、入る分だけ載せて残りの数を伝える", async () => {
    await pages.ask("describe");
    for (let i = 0; i < 60; i++) pages.say("log", `${"x".repeat(1900)} ${i}`);
    const { payload, printed, isError } = await call("state_read", { path: "count" });
    expect(isError).toBe(false);
    expect(typeof payload.value).toBe("number");
    expect(printed.length).toBeLessThan(61);
    expect(printed.at(-1)).toEqual({ level: "warn", text: `${61 - printed.length} more message(s) were left out: the answer was full.` });
    expect(JSON.stringify({ ...payload, console: printed }).length).toBeLessThan(MAX_RESULT_CHARS + 200);
  });

  it("バインディングの間違いの報告は、診断のメッセージと要素の開始タグで短く届く", async () => {
    const { printed } = await call("page_open", { file: "inline.html" });
    const text = JSON.stringify(printed);
    expect(text).toContain("[wcs/binding-path-missing]");
    expect(text).toContain("Did you mean");
    expect(text).toContain(`<p id=\\"typo\\" data-wcs=\\"textContent: titel\\">`);
    expect(text.length).toBeLessThan(2000);
    await call("page_open", { file: "cart/index.html" });
  });

  it("JSON が運べない値も、名前を付けて答える", async () => {
    await pages.ask("write", "note", { when: new Date(0), tags: new Set(["a"]), big: 1n, bad: NaN });
    expect((await call("state_read", { path: "note" })).payload).toEqual({
      value: { when: "1970-01-01T00:00:00.000Z", tags: { "[Set]": ["a"] }, big: "1n", bad: "NaN" },
    });
    await pages.ask("write", "note", null);
  });
});

describe("DOM のツール", () => {
  beforeAll(async () => {
    await call("page_open", { file: "cart/index.html" });
  });

  it("dom_fire は利用者の操作としてイベントを起こす", async () => {
    expect((await call("dom_fire", { selector: "#inc", type: "click" })).payload).toEqual({ defaultPrevented: false });
    expect((await call("state_read", { path: "count" })).payload).toEqual({ value: 1 });
    await call("dom_fire", { selector: "#name", type: "input", value: "durian" });
    await call("dom_fire", { selector: "#add", type: "click" });
    expect((await call("state_read", { path: "items.*.name", indexes: [2] })).payload).toEqual({ value: "durian" });
  });

  it("dom_snapshot は body 全体、またはセレクタに一致した要素を返す", async () => {
    const whole = (await call("dom_snapshot")).payload.html as string;
    expect(whole).toContain(`<td class="name" data-wcs-bound="textContent: items.*.name [2]">durian</td>`);
    expect(whole).not.toContain("<wcs-state");
    expect((await call("dom_snapshot", { selector: "#count" })).payload).toEqual({ html: `<p id="count" data-wcs="textContent: count">1</p>` });
  });

  it("dom_fire の click は利用者のクリックで、答えにキャンセルとアドレスの動きが出る", async () => {
    await call("page_open", { file: "todo.html" });
    expect((await call("dom_fire", { selector: "#agreed", type: "click" })).payload).toEqual({ defaultPrevented: false });
    expect((await call("state_read", { path: "agreed" })).payload).toEqual({ value: true });
    expect((await call("dom_fire", { selector: "#new", type: "submit" })).payload).toEqual({ defaultPrevented: true });
    // 送信ボタンの click: click 自身はキャンセルされず、それが起こした submit はキャンセルされた
    expect((await call("dom_fire", { selector: "#add", type: "click" })).payload).toEqual({ defaultPrevented: false, submit: { defaultPrevented: true } });
    expect((await call("dom_fire", { selector: "#other", type: "click" })).payload).toEqual({ defaultPrevented: false, leaves: "/cart/index.html" });
    const disabled = await call("dom_fire", { selector: "#save", type: "click" });
    expect(disabled.isError).toBe(true);
    expect(disabled.payload.error).toMatch(/"#save" is disabled/);
    // マークアップの中の <wcs-state> とスクリプトは、body 全体のスナップショットに出ない
    const whole = (await call("dom_snapshot")).payload.html as string;
    expect(whole).not.toContain("<wcs-state");
    expect(whole).not.toContain("<script");
    await call("page_open", { file: "cart/index.html" });
  });

  it("一致しないセレクタは error", async () => {
    const snapshot = await call("dom_snapshot", { selector: "#missing" });
    expect(snapshot.isError).toBe(true);
    expect(snapshot.payload.error).toMatch(/No element on the page matches "#missing"/);
    const fired = await call("dom_fire", { selector: "#missing", type: "click" });
    expect(fired.isError).toBe(true);
  });
});

describe("答えの changed", () => {
  it("書き込みと、それを読む getter の変化を伝える。どこにも繋がっていない要素の click では空", async () => {
    expect((await call("page_open", { file: "todo.html" })).changed).toEqual({});
    const clicked = await call("dom_fire", { selector: "#todos li:nth-child(1) input", type: "click" });
    expect(clicked.changed).toEqual({ written: { "todos.*.done [0]": true }, unwritten: { remaining: 0 } });
    // 読むだけなら空
    expect((await call("state_read", { path: "remaining" })).changed).toEqual({});
    // バインディングのないチェックボックス: 何も state に届かない
    expect((await call("dom_fire", { selector: "#news", type: "click" })).changed).toEqual({});
  });

  it(`多すぎる変化は ${MAX_CHANGES} 件までにして、残りの数を changedMore で伝える`, async () => {
    writeFileSync(
      join(site.root, "many.html"),
      `<body><wcs-state><script type="module">export default {
        rows: Array.from({ length: 60 }, () => ({ on: false })),
        allOn() { this.$setAll("rows.*.on", [], true); },
      };</script></wcs-state></body>`,
    );
    await call("page_open", { file: "many.html" });
    const { changed, changedMore } = await call("state_call", { method: "allOn" });
    expect(Object.keys(changed.written!)).toHaveLength(MAX_CHANGES);
    expect(changed.written!["rows.*.on [0]"]).toBe(true);
    expect(changedMore).toBe(60 - MAX_CHANGES);
    // 多すぎなければ changedMore は付かない
    expect((await call("state_read", { path: "rows.*.on", indexes: [0] })).changedMore).toBeUndefined();
  });
});

describe("リソース", () => {
  it("一覧に state のリソースが載る", async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual([STATE_URI]);
    expect(resources[0].mimeType).toBe("application/json");
  });

  it("開いているページと state を JSON で返す", async () => {
    await call("page_open", { file: "cart/index.html" });
    const { contents } = await client.readResource({ uri: STATE_URI });
    const body = JSON.parse((contents[0] as { text: string }).text);
    expect(body.page).toBe("cart/index.html");
    expect(body.state.total).toBe(275);
    expect(Object.keys(body.state)).toEqual(["count", "note", "newName", "items", "total", "label"]);
  });

  it("state のないページでは state: null", async () => {
    await call("page_open", { file: "no-state.html" });
    const { contents } = await client.readResource({ uri: STATE_URI });
    expect(JSON.parse((contents[0] as { text: string }).text)).toEqual({ page: "no-state.html", state: null });
  });

  it("state が変わるたびに更新通知を送る", async () => {
    await call("page_open", { file: "cart/index.html" });
    updated.length = 0;
    await call("state_write", { path: "count", value: 42 });
    await vi.waitFor(() => {
      expect(updated.length).toBeGreaterThan(0);
    });
    expect(new Set(updated)).toEqual(new Set([STATE_URI]));
  });
});

describe("接続の終わり", () => {
  it("閉じたサーバーはホストの変更を聞かなくなり、ホストは使い続けられる", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const second = createMcpServer(pages);
    let closedCalled = false;
    second.server.onclose = ((previous) => () => {
      closedCalled = true;
      previous?.();
    })(second.server.onclose);
    await second.connect(serverSide);
    const other = new Client({ name: "other", version: "0.0.0" });
    await other.connect(clientSide);
    await other.close();
    await second.close();
    expect(closedCalled).toBe(true);
    // 閉じた後の変更で、何も投げない
    await pages.ask("write", "count", 7);
    expect((await pages.ask("read", "count")).value).toBe(7);
  });

  it("接続していないサーバーは、変更があっても通知を送ろうとしない", async () => {
    const idle = createMcpServer(pages);
    expect(idle.isConnected()).toBe(false);
    await pages.ask("write", "count", 8);
    expect((await pages.ask("read", "count")).value).toBe(8);
  });
});

describe("行のメソッド", () => {
  it("行の要素から呼べば行があり、state_call では行がない(説明が言うとおり)", async () => {
    writeFileSync(join(site.root, "rows.html"), `<wcs-state><script type="module">export default { items: [{ name: "a" }, { name: "b" }], last: "", pick() { this.last = this["items.*.name"] ?? "no row"; } };</script></wcs-state>
<ul><template data-wcs="for: items"><li data-wcs="onclick: pick"></li></template></ul>`);
    await call("page_open", { file: "rows.html" });
    expect((await call("dom_fire", { selector: "li:nth-of-type(2)", type: "click" })).changed).toEqual({ written: { last: "b" } });
    expect((await call("state_call", { method: "pick" })).changed).toEqual({ written: { last: "no row" } });
    const { tools } = await client.listTools();
    expect(tools.find((tool) => tool.name === "state_call")!.description).toContain("has no row here");
  });
});

describe("network_respond と requests", () => {
  const page = (name: string, state: string, body = ""): void => {
    writeFileSync(join(site.root, name), `<wcs-state><script type="module">export default { ${state} };</script></wcs-state>${body}`);
  };

  it("待っているリクエストがどの答えにも出て、答えると続きが動く", async () => {
    page("net.html", `items: [], async load() { this.items = await (await fetch("/api/items", { method: "POST", body: "{}" })).json(); }`, `<button id="go" data-wcs="onclick: load">Go</button>`);
    expect((await call("page_open", { file: "net.html" })).requests).toEqual([]);

    // ハンドラが待っていても、クリックは答える
    const clicked = await call("dom_fire", { selector: "#go", type: "click" });
    expect(clicked.payload).toEqual({ defaultPrevented: false });
    expect(clicked.requests).toEqual([{ id: expect.any(Number), method: "POST", url: "/api/items", body: "{}" }]);
    const { id } = clicked.requests[0];
    expect((await call("state_read", { path: "items" })).requests).toEqual(clicked.requests);

    const answered = await call("network_respond", { id, body: [1, 2] });
    expect(answered.payload).toEqual({ answered: id });
    expect(answered.changed).toEqual({ written: { items: [1, 2] } });
    expect(answered.requests).toEqual([]);
  });

  it("応答を待つ state_call は pending: true で答える", async () => {
    const { payload, requests } = await call("state_call", { method: "load" });
    expect(payload).toEqual({ pending: true });
    await call("network_respond", { id: requests[0].id, status: 200, body: [], headers: { "x-total": "0" } });
  });

  it("待っていないリクエストへの答えは、待っているものを挙げて失敗する", async () => {
    const { payload, isError } = await call("network_respond", { id: 9999 });
    expect(isError).toBe(true);
    expect(payload.error).toBe("No request 9999 waits for an answer. Waiting: (none).");
  });

  it("一つの答えに並べる数には上限があり、残りの数を requestsMore で言う", async () => {
    page("many-requests.html", `burst(n) { for (let i = 0; i < n; i++) fetch("/api/" + i); }`);
    await call("page_open", { file: "many-requests.html" });
    const { requests, requestsMore } = await call("state_call", { method: "burst", args: [MAX_REQUESTS + 3] });
    expect(requests).toHaveLength(MAX_REQUESTS);
    expect(requests[0].url).toBe("/api/0");
    expect(requestsMore).toBe(3);
  });
});

describe("network_send と received", () => {
  it("開いた接続で送り、ページが送ったものは received に出る。終えれば ended", async () => {
    writeFileSync(join(site.root, "live.html"), `<body><wcs-state><script type="module">export default { heard: [], add(text) { this.heard = [...this.heard, text]; } };</script></wcs-state><p data-wcs="textContent: heard|join(' ')"></p>
      <wcs-ws url="/chat" data-wcs="message: last"></wcs-ws><script>window.ws = new WebSocket("/raw"); ws.onmessage = (e) => { ws.send(e.data + "!"); ws.send("[1,2]"); if (e.data === "bye") ws.close(3000); }; window.es = new EventSource("/events");</script></body>`);
    const { requests } = await call("page_open", { file: "live.html", fresh: true });
    const id = Object.fromEntries((requests as unknown as { id: number; url: string; opens: string }[]).map((one) => [one.url, one.id]));
    expect((requests as unknown as { opens: string }[]).map(({ opens }) => opens)).toEqual(["WebSocket", "EventSource", "WebSocket"]);
    for (const one of Object.values(id)) expect((await call("network_respond", { id: one })).payload).toEqual({ answered: one });
    const raw = id["ws://localhost/raw"];
    expect((await call("network_send", { id: raw, data: "hi" })).payload).toEqual({ sent: raw, received: [{ id: raw, data: "hi!" }, { id: raw, data: [1, 2] }] });
    expect((await call("state_read", { path: "heard" })).payload).not.toHaveProperty("received");
    expect((await call("network_send", { id: raw, data: "bye" })).payload.received).toEqual([{ id: raw, data: "bye!" }, { id: raw, data: [1, 2] }, { id: raw, closed: 3000 }]);
    expect((await call("network_send", { id: id["/events"], data: 1, close: false, fail: false })).payload).toEqual({ sent: id["/events"] });
    const { isError, payload } = await call("network_send", { id: raw, data: "late" });
    expect(isError).toBe(true);
    expect(payload.error).toMatch(/^No connection \d+ is open\. Open: .*EventSource/);
    expect((await call("network_send", { id: id["/events"], close: true })).payload).toEqual({ ended: id["/events"] });
    expect((await call("network_send", { id: id["ws://localhost/chat"], fail: true })).payload).toMatchObject({ ended: id["ws://localhost/chat"] });
  });
});

describe("$remote のページ", () => {
  it("要求に remote が付き、shared で答え、network_send でほかの人の書き込みと断る理由を言う", async () => {
    writeFileSync(join(site.root, "shared.html"), `<head><script type="module">
      import { bootstrapState, installFeatures } from "@wcstack/state/core";
      import remote from "@wcstack/state/features/remote";
      import scriptGuard from "@wcstack/state/features/script-guard";
      import { installSync } from "@wcstack/sync/client";
      installSync(); installFeatures([scriptGuard, remote]); bootstrapState();</script></head>
      <body><wcs-state><script type="module">export default { $remote: { url: "/sync", paths: ["title"], status: "sync" }, title: "", sync: null };</script></wcs-state></body>`);
    const { requests: [request] } = await call("page_open", { file: "shared.html", fresh: true });
    expect(request).toMatchObject({ opens: "WebSocket", remote: ["title"] });
    const { id } = request;
    const answered = await call("network_respond", { id, shared: { title: "Home" }, user: { id: "ann" } });
    expect(answered).toMatchObject({ payload: { answered: id }, changed: { written: { title: "Home", sync: { state: "live", user: { id: "ann" } } } } });
    expect(await call("network_send", { id, shared: { title: "Party" }, refuse: "Only the owner" })).toMatchObject({ payload: { sent: id }, changed: { written: { title: "Party" } } });
    expect((await call("state_write", { path: "title", value: "Mine" })).payload).toEqual({ value: "Party", received: [{ id, data: { push: [["=", ["title"], "Mine"]], refused: "Only the owner" } }] });
    expect((await call("network_send", { id, shared: { titel: 1 } })).payload.error).toContain(`"titel" is not shared by the page's $remote. Shared: title.`);
  });
});

describe("page_wait", () => {
  const write = (name: string, code: string): void => {
    writeFileSync(join(site.root, name), `<!DOCTYPE html><html><body><wcs-state><script type="module">export default { ${code} };</script></wcs-state></body></html>`);
  };

  it("時間を進め、リクエストで止まって残りを伝える。確認のダイアログには dialog で答える", async () => {
    write("waits.html", `ticks: 0, left: null, $connectedCallback() {
      setInterval(() => { this.ticks = this.ticks + 1; }, 1000);
      setTimeout(() => { this.left = confirm("Still there?"); }, 5500);
      setTimeout(() => { fetch("/api/late"); }, 8500);
    }`);
    await call("page_open", { file: "waits.html", fresh: true });
    const first = await call("page_wait", { ms: 6000, dialog: "dismiss" });
    expect(first.payload).toMatchObject({ now: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(first.payload.passed).toBeGreaterThanOrEqual(6000);
    expect(first.payload).not.toHaveProperty("stopped");
    expect(first.changed.written).toEqual({ ticks: expect.any(Number), left: false });
    expect(first.printed).toEqual([{ level: "info", text: 'confirm("Still there?") → Cancel' }]);

    const second = await call("page_wait", { ms: 60_000 });
    expect(second.payload).toMatchObject({ stopped: "request" });
    expect(second.payload.passed + second.payload.left).toBe(60_000);
    expect(second.requests.map(({ url }) => url)).toEqual(["/api/late"]);
    // 伝えたリクエストでは止まらない
    expect((await call("page_wait", { ms: second.payload.left })).payload).not.toHaveProperty("stopped");
    expect((await call("state_read", { path: "ticks" })).payload.value).toBeGreaterThanOrEqual(65);
  });

  it("次に開いたページは同じ時刻から続き、fresh なら実時間に戻る", async () => {
    write("now.html", `at: Date.now()`);
    await call("page_open", { file: "now.html", fresh: true });
    await call("page_wait", { ms: 3_600_000 });
    const real = Date.now();
    const again = await call("page_open", { file: "now.html" });
    expect(new Date(again.payload.now as string).getTime() - real).toBeGreaterThan(3_500_000);
    expect((await call("state_read", { path: "at" })).payload.value - real).toBeGreaterThan(3_500_000);
    const anew = await call("page_open", { file: "now.html", fresh: true });
    expect(anew.payload).not.toHaveProperty("now");
    expect((await call("state_read", { path: "at" })).payload.value - real).toBeLessThan(60_000);
  });

  it("ms が無ければ、または 1 より小さければ断る", async () => {
    for (const args of [{}, { ms: 0 }, { ms: 1.5 }]) {
      const result = await client.callTool({ name: "page_wait", arguments: args });
      expect(result.isError).toBe(true);
    }
  });
});

describe("ページのアドレスとダイアログ", () => {
  beforeAll(() => {
    writeFileSync(join(site.root, "route.html"), `<html><head><base href="/app/"></head><body><wcs-state><script type="module">export default {
      n: 1, go(event) { history.pushState(null, "", "/app/two"); }, drop() { if (confirm("Drop it?")) this.n = 0; } };</script></wcs-state>
      <button id="go" data-wcs="onclick: go"></button><button id="drop" data-wcs="onclick: drop"></button><a id="out" href="/elsewhere">out</a></body></html>`);
  });

  it("page_open は location を返し、url で選べる。動いたときだけ答えに location が付く", async () => {
    expect((await call("page_open", { file: "route.html" })).payload.location).toBe("/app/");
    expect((await call("page_open", { file: "route.html", url: "/app/one", fresh: true })).payload.location).toBe("/app/one");
    expect((await call("state_read", { path: "n" })).payload).toEqual({ value: 1 });
    expect((await call("dom_fire", { selector: "#go", type: "click" })).payload).toEqual({ defaultPrevented: false, location: "/app/two", history: ["push /app/two"] });
    expect((await call("state_read", { path: "n" })).payload).toEqual({ value: 1 });
    const bad = await call("page_open", { file: "route.html", url: "https://example.com/" });
    expect(bad.payload.error).toMatch(/"url" must be an address of the page's own site/);
  });

  it("page_go で戻り、戻る先がなければ error", async () => {
    expect((await call("page_go", { steps: -1 })).payload).toEqual({ location: "/app/one", back: 0, forward: 1, history: ["back /app/one"] });
    const { payload, isError } = await call("page_go", { steps: -1 });
    expect(isError).toBe(true);
    expect(payload.error).toContain("0 back and 1 forward");
  });

  it("別のページを求めたら leaves、ダイアログは dialog で答えて console に出る", async () => {
    expect((await call("dom_fire", { selector: "#out", type: "click" })).payload).toEqual({ defaultPrevented: false, leaves: "/elsewhere" });
    const { changed, printed } = await call("dom_fire", { selector: "#drop", type: "click", dialog: "dismiss" });
    expect(changed).toEqual({});
    expect(printed).toEqual([{ level: "info", text: `confirm("Drop it?") → Cancel` }]);
    expect((await call("dom_fire", { selector: "#drop", type: "click" })).changed).toEqual({ written: { n: 0 } });
  });

  it("history は、したことを順に言う。多すぎるときは最後のものと、省いた数", async () => {
    writeFileSync(join(site.root, "moves.html"), `<html><head><base href="/app/"><script>history.replaceState(null, "", "/app/start");</script></head><body><wcs-state><script type="module">export default {
      one() { history.pushState(null, "", "/app/a?x=1#y"); history.replaceState(null, "", "/app/b"); history.replaceState({ n: 1 }, "", "/app/c"); history.replaceState({ n: 2 }, "", "/app/c"); history.pushState(null, "", "/app/c"); },
      many() { for (let i = 0; i < 25; i++) history.pushState(null, "", "/app/" + i); }, away() { history.go(-2); } };</script></wcs-state></body></html>`);
    expect((await call("page_open", { file: "moves.html", fresh: true })).payload).toMatchObject({ location: "/app/start", history: ["replace /app/start"] });
    // 続けて置き換えたものは最後だけ、アドレスの変わらない置き換えは出ない。同じアドレスでも、足せば出る
    expect((await call("state_call", { method: "one" })).payload.history).toEqual(["push /app/a?x=1#y", "replace /app/c", "push /app/c"]);
    expect((await call("state_call", { method: "away" })).payload).toMatchObject({ location: "/app/start", history: ["back /app/start"] });
    expect((await call("state_read", { path: "one" })).payload).not.toHaveProperty("history");
    const { history } = (await call("state_call", { method: "many" })).payload as { history: string[] };
    expect(history).toHaveLength(21);
    expect([history[0], history[1], history.at(-1)]).toEqual(["… 5 more before", "push /app/5", "push /app/24"]);
  });

  it("読み込みながら別のアドレスを求めたページの答えは、leaves とその意味で始まる", async () => {
    writeFileSync(join(site.root, "redirects.html"), `<html><head><script>if (!location.pathname.startsWith("/en")) location.replace("/en" + location.pathname + location.search);</script></head><body><wcs-state json='{"n":1}'></wcs-state></body></html>`);
    const { payload } = await call("page_open", { file: "redirects.html", url: "/items?page=3" });
    expect(Object.keys(payload).slice(0, 3)).toEqual(["leaves", "note", "page"]);
    expect(payload.note).toMatch(/page_open with it as "url"/);
    expect(payload).toMatchObject({ leaves: "/en/items?page=3", location: "/items?page=3" });
    const there = await call("page_open", { file: "redirects.html", url: "/en/items?page=3" });
    expect(Object.keys(there.payload)[0]).toBe("page");
    expect(there.payload).not.toHaveProperty("leaves");
    expect(there.payload).not.toHaveProperty("note");
  });
});

describe("同時に届いたツール", () => {
  it("答えは一つずつ作り、それぞれが自分の起こした変化だけを言う", async () => {
    writeFileSync(join(site.root, "pair.html"), `<body><wcs-state><script type="module">export default { a: 0, b: 0, hitA() { this.a++; }, hitB() { this.b++; } };</script></wcs-state><button id="a" data-wcs="onclick: hitA"></button><button id="b" data-wcs="onclick: hitB"></button><p id="pair"></p></body>`);
    const [opened, snapshot] = await Promise.all([call("page_open", { file: "pair.html" }), call("dom_snapshot", { selector: "#pair" })]);
    expect(opened.payload.page).toBe("pair.html");
    expect(snapshot.isError).toBe(false);
    const [first, second, read] = await Promise.all([call("dom_fire", { selector: "#a", type: "click" }), call("dom_fire", { selector: "#b", type: "click" }), call("state_read", { path: "a" })]);
    expect(first.changed).toEqual({ written: { a: 1 } });
    expect(second.changed).toEqual({ written: { b: 1 } });
    expect(read).toMatchObject({ payload: { value: 1 }, changed: {} });
  });

  it("大きなリクエストが並んでも、console は残り、載らない数を言う。最初の一つは必ず載る", async () => {
    writeFileSync(join(site.root, "big.html"), `<body><wcs-state><script type="module">export default {
      send(n) { for (let i = 0; i < n; i++) fetch("/api/" + i, { method: "POST", headers: { "x-token": "t".repeat(1500) }, body: "b".repeat(5000) }); console.error("after all"); },
      huge() { fetch("/api/huge", { headers: { "x-token": "t".repeat(${MAX_LIST_CHARS}) } }); } };</script></wcs-state></body>`);
    await call("page_open", { file: "big.html" });
    const { requests, requestsMore, printed } = await call("state_call", { method: "send", args: [40] });
    expect(JSON.stringify(requests).length).toBeLessThan(MAX_LIST_CHARS + 100);
    expect(requests.length + requestsMore!).toBe(40);
    expect(printed).toEqual([{ level: "error", text: "after all" }]);
    await call("page_open", { file: "big.html" });
    expect((await call("state_call", { method: "huge" })).requests).toHaveLength(1);
  });

  it("pending と答えたメソッドの結果は、後の答えの returned に載る", async () => {
    writeFileSync(join(site.root, "late.html"), `<body><wcs-state><script type="module">export default { async get() { return (await fetch("/api/x")).status; } };</script></wcs-state></body>`);
    await call("page_open", { file: "late.html" });
    const { payload, requests } = await call("state_call", { method: "get" });
    expect(payload).toEqual({ pending: true });
    expect((await call("network_respond", { id: requests[0].id, status: 201 })).payload).toEqual({ answered: requests[0].id, returned: [{ method: "get", result: 201 }] });
    expect((await call("state_describe")).payload.returned).toBeUndefined();
  });
});

describe("stored", () => {
  it("page_open で渡したものがあり、ページが書いたものが答えに出る。長いものは文字数、消したものは null", async () => {
    writeFileSync(join(site.root, "keeps.html"), `<body><wcs-state><script type="module">export default { who: "", $connectedCallback() { this.who = JSON.parse(localStorage.getItem("shop.session") ?? "{}").user ?? "nobody"; },
      save() { localStorage.setItem("cart", "[1,2]"); localStorage.setItem("note", "plain"); localStorage.setItem("big", "x".repeat(300)); sessionStorage.setItem("tab", "1"); localStorage.removeItem("shop.session"); },
      nothing() { localStorage.setItem("note", "null"); }, many() { for (let i = 0; i < 60; i++) localStorage.setItem("k" + i, "1"); } };</script></wcs-state></body>`);
    const opened = await call("page_open", { file: "keeps.html", fresh: true, stored: { "shop.session": { user: "ann" }, plain: "as it is" } });
    expect(opened.payload.stored).toBeUndefined();
    expect((await call("state_read", { path: "who" })).payload).toEqual({ value: "ann" });
    expect((await call("state_call", { method: "save" })).payload.stored).toEqual([
      { key: "cart", value: [1, 2] }, { key: "note", value: "plain" }, { key: "big", length: 300 }, { key: "shop.session", removed: true }, { key: "tab", session: true, value: 1 },
    ]);
    // null という値と、消したことは違う
    expect((await call("state_call", { method: "nothing" })).payload.stored).toEqual([{ key: "note", value: null }]);
    const many = await call("state_call", { method: "many" });
    expect(many.payload.stored).toHaveLength(MAX_CHANGES);
    expect(many.payload.storedMore).toBe(10);
    expect((await call("page_open", { file: "keeps.html" })).payload.state.data.who).toBe("nobody");
  });
});

describe("ほかの操作が出すダイアログ", () => {
  it("state_call・state_write・network_respond・page_go でも、dialog で断れる", async () => {
    writeFileSync(join(site.root, "asks.html"), `<body><wcs-state><script type="module">const ask = (what) => confirm(what + "?"); export default { said: [], n: 0, $watch: { n() { this.said = this.said.concat(ask("write")); } },
      call() { return ask("call"); }, async load() { await fetch("/api/x"); this.said = this.said.concat(ask("respond")); }, move() { history.pushState(null, "", "/two"); },
      $connectedCallback() { addEventListener("popstate", () => { this.said = this.said.concat(ask("go")); }); } };</script></wcs-state></body>`);
    await call("page_open", { file: "asks.html" });
    expect((await call("state_call", { method: "call", dialog: "dismiss" })).payload).toEqual({ result: false });
    expect((await call("state_call", { method: "call" })).payload).toEqual({ result: true });
    await call("state_write", { path: "n", value: 1, dialog: "dismiss" });
    const { requests } = await call("state_call", { method: "load" });
    await call("network_respond", { id: requests[0].id, dialog: "dismiss" });
    await call("state_call", { method: "move" });
    await call("page_go", { steps: -1, dialog: "dismiss" });
    expect((await call("state_read", { path: "said" })).payload).toEqual({ value: [false, false, false] });
  });
});
