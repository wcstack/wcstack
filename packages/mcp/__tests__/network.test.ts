import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPageHost, type PageHost } from "../src/host";
import { MAX_BODY_CHARS } from "../src/network";
import { copySite, type Site } from "./site";

const nodeFetch = globalThis.fetch;
let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await createPageHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
  // プロセスの fetch は元に戻る
  expect(globalThis.fetch).toBe(nodeFetch);
});

const script = (name: string): string => `<script type="module" src="https://esm.run/@wcstack/${name}/auto"></script>`;

/** ページを書いて開く。`state` は state オブジェクトの中身。 */
async function open(name: string, state: string, body = "", packages = ["state", "fetch", "debounce", "timer"]) {
  writeFileSync(join(site.root, name), `<!DOCTYPE html><html><head>${packages.map(script).join("")}</head>
<body><wcs-state><script type="module">export default { ${state} };</script></wcs-state>${body}</body></html>`);
  return host.open(name);
}

/** 待っているリクエストの一つ。 */
const only = () => {
  const requests = host.takeRequests();
  expect(requests).toHaveLength(1);
  return requests[0];
};

/** `url` へのリクエストが出るまで待ち、その時の一覧を返す(デバウンスの後に出るもの)。 */
async function arrives(url: string) {
  for (let i = 0; i < 300; i++) {
    const requests = host.takeRequests();
    if (requests.some((r) => r.url === url && r.aborted !== true)) return requests;
    await delay(10);
  }
  throw new Error(`no request for ${url}`);
}

describe("<wcs-fetch>", () => {
  const SEARCH = `
    query: "", debounced: undefined, typing: false,
    list: { value: null, loading: false, error: null, status: 0 },
    get "list.url"() { return "/api/search?q=" + encodeURIComponent(this.debounced ?? ""); },
    get rows() { return this["list.value"] ?? []; }`;
  const BODY = `
    <wcs-debounce wait="100" data-wcs="source: query; value: debounced; pending: typing"></wcs-debounce>
    <wcs-fetch data-wcs="...: list"></wcs-fetch>
    <input id="q" data-wcs="value: query">
    <template data-wcs="if: list.loading"><p id="loading">Loading</p></template>
    <ul><template data-wcs="for: rows"><li data-wcs="textContent: .name"></li></template></ul>`;

  it("リクエストは答えるまで待ち、その間のページが見える。答えると state と DOM が追随する", async () => {
    const opened = await open("search.html", SEARCH, BODY);
    expect(opened.undefinedElements).toEqual([]);
    expect(opened.missingScripts).toEqual([]);
    const request = only();
    expect(request).toEqual({ id: request.id, method: "GET", url: "/api/search?q=" });
    expect(host.snapshot("#loading")).toBe(`<p id="loading">Loading</p>`);
    // 待っている間は、何度でも出る
    expect(only()).toEqual(request);

    await host.respond(request.id, { body: [{ name: "Mouse" }, { name: "Desk" }] });
    expect(host.takeRequests()).toEqual([]);
    expect(host.read("list.value")).toEqual([{ name: "Mouse" }, { name: "Desk" }]);
    expect(host.read("list.status")).toBe(200);
    expect(document.querySelectorAll("li")).toHaveLength(2);
    expect(() => host.snapshot("#loading")).toThrow(/No element/);
  });

  it("続けて打った入力は 1 つのリクエストになり、新しい検索は前のリクエストを取りやめる", async () => {
    await host.fire("#q", "input", { value: "m" });
    await host.fire("#q", "input", { value: "mo" });
    expect(host.takeRequests()).toEqual([]);
    const [first, ...others] = await arrives("/api/search?q=mo");
    expect(others).toEqual([]);

    await host.fire("#q", "input", { value: "zz" });
    const [second, ...givenUp] = await arrives("/api/search?q=zz");
    // 取りやめたものは一度だけ出る
    expect(givenUp).toEqual([{ ...first, aborted: true }]);
    expect(host.takeRequests()).toEqual([second]);
    await expect(host.respond(first.id)).rejects.toThrow(`No request ${first.id} waits for an answer. Waiting: ${second.id} (GET /api/search?q=zz).`);
    await host.respond(second.id, { body: [] });
    expect(document.querySelectorAll("li")).toHaveLength(0);
  });

  it("エラーの応答と、つながらない失敗も返せる", async () => {
    await host.fire("#q", "input", { value: "a" });
    await host.respond((await arrives("/api/search?q=a"))[0].id, { status: 500, body: { message: "down" } });
    expect(host.read("list.error")).toMatchObject({ status: 500, body: `{"message":"down"}` });

    await host.fire("#q", "input", { value: "b" });
    await host.respond((await arrives("/api/search?q=b"))[0].id, { fail: true });
    expect(host.read("list.error")).toMatchObject({ name: "TypeError", message: "Failed to fetch" });
    expect(host.read("list.loading")).toBe(false);
  });

  it("別のページを開くと、前のページのリクエストは忘れる", async () => {
    await host.fire("#q", "input", { value: "c" });
    const [left] = await arrives("/api/search?q=c");
    await host.open("inline.html");
    expect(host.takeRequests()).toEqual([]);
    await expect(host.respond(left.id)).rejects.toThrow(/Waiting: \(none\)/);
    host.takeConsole();
  });
});

describe("state のコードの fetch()", () => {
  const LOADER = `
    items: [], note: "",
    async load(url = "/api/items") { const r = await fetch(url); this.items = await r.json(); return this.items.length; },
    async text(url) { const r = await fetch(url); this.note = r.status + " " + r.headers.get("content-type") + " " + await r.text(); },
    async strict() { const r = await fetch("/api/strict"); if (!r.ok) throw new Error("HTTP " + r.status); },
    async slow() { await new Promise((done) => setTimeout(done, 150)); return "slow"; },
    async twice() { const a = await (await fetch("/api/1")).json(); const b = await (await fetch("/api/2")).json(); this.items = [a, b]; }`;

  beforeAll(async () => {
    await open("loader.html", LOADER, `<p id="n" data-wcs="textContent: items.length"></p>`);
  });

  it("応答を待つメソッドの呼び出しは pending で返り、答えると続きが動く", async () => {
    expect(await host.call("load")).toEqual({ pending: true });
    const request = only();
    expect(request.url).toBe("/api/items");
    expect(host.snapshot("#n")).toContain(">0<");
    // 待っている間も、ほかの操作は動く
    expect(await host.call("slow")).toEqual({ result: "slow" });
    await host.respond(request.id, { body: [1, 2, 3] });
    expect(host.snapshot("#n")).toContain(">3<");
  });

  it("答えの後に出たリクエストは、次に出る", async () => {
    expect(await host.call("twice")).toEqual({ pending: true });
    await host.respond(only().id, { body: "a" });
    const second = only();
    expect(second.url).toBe("/api/2");
    await host.respond(second.id, { body: { b: 1 } });
    expect(host.read("items")).toEqual(["a", { b: 1 }]);
  });

  it("pending と答えたメソッドの結果は、後で takeReturned に出る", async () => {
    host.takeReturned();
    expect(await host.call("load")).toEqual({ pending: true });
    expect(host.takeReturned()).toEqual([]);
    await host.respond(only().id, { body: [1, 2] });
    expect(host.takeReturned()).toEqual([{ method: "load", result: 2 }]);
    expect(host.takeReturned()).toEqual([]);
    await host.call("strict");
    await host.respond(only().id, { status: 404 });
    expect(host.takeReturned()).toEqual([{ method: "strict", error: "HTTP 404" }]);
    await host.call("twice");
    await host.respond(only().id, { body: 1 });
    await host.respond(only().id, { body: 2 });
    expect(host.takeReturned()).toEqual([{ method: "twice", type: "undefined" }]);
  });

  it("大きな応答も、答えが返るまでに届く", async () => {
    await host.call("load");
    await host.respond(only().id, { body: Array.from({ length: 50_000 }, (_, i) => ({ id: i, name: `row ${i}` })) });
    expect(host.read("items.length")).toBe(50_000);
  });

  it("body は JSON で送る。ほかの種類は headers の content-type と文字列で", async () => {
    await host.call("text", ["/api/a"]);
    await host.respond(only().id, { body: "plain" });
    expect(host.read("note")).toBe(`200 application/json "plain"`);
    await host.call("text", ["/api/b"]);
    await host.respond(only().id, { status: 201, body: "<b>x</b>", headers: { "Content-Type": "text/html" } });
    expect(host.read("note")).toBe("201 text/html <b>x</b>");
    await host.call("text", ["/api/c"]);
    await host.respond(only().id, { status: 204 });
    expect(host.read("note")).toBe("204 null ");
  });

  it("HTTP で運べない答えは断り、リクエストは待ったまま", async () => {
    await host.call("load");
    const { id } = only();
    await expect(host.respond(id, { status: 99 })).rejects.toThrow(/"status" must be an HTTP status from 200 to 599; got 99/);
    await expect(host.respond(id, { status: 204, body: {} })).rejects.toThrow(/A 204 response has no body/);
    await expect(host.respond(id, { fail: true, body: {} })).rejects.toThrow(/"fail" means that no answer comes/);
    await expect(host.respond(id + 100)).rejects.toThrow(`Waiting: ${id} (GET /api/items).`);
    expect(only().id).toBe(id);
    await host.respond(id, { body: [] });
  });

  it("root の下のファイルの GET は、そのファイルで答える。無いファイルは待つ", async () => {
    mkdirSync(join(site.root, "data"), { recursive: true });
    writeFileSync(join(site.root, "data", "items.json"), `[1,2,3,4]`);
    writeFileSync(join(site.root, "data", "raw.bin"), "raw");
    expect(await host.call("load", ["./data/items.json"])).toEqual({ result: 4 });
    await host.call("text", ["/data/items.json?v=2"]);
    expect(host.read("note")).toBe("200 application/json [1,2,3,4]");
    await host.call("text", ["/data/raw.bin"]);
    expect(host.read("note")).toBe("200 application/octet-stream raw");
    expect(host.takeRequests()).toEqual([]);

    expect(await host.call("load", ["/data/nope.json"])).toEqual({ pending: true });
    expect(only().url).toBe("/data/nope.json");
    // root の外は読まない(アドレスの %2e%2e も)
    await host.call("load", ["/..%2foutside.html"]);
    expect(host.takeRequests().at(-1)!.url).toBe("/..%2foutside.html");
  });
});

describe("リクエストの中身", () => {
  beforeAll(async () => {
    await open("send.html", `n: 0`);
  });

  const sent = async (input: unknown, init?: unknown) => {
    const done = (fetch as (a: unknown, b?: unknown) => Promise<Response>)(input, init).catch(() => undefined);
    // (Request の本文は、読み終わってから出る)
    let request = host.takeRequests().at(-1);
    for (let i = 0; i < 300 && request === undefined; i++) {
      await delay(5);
      request = host.takeRequests().at(-1);
    }
    if (request === undefined) throw new Error("no request");
    await host.respond(request.id);
    await done;
    const { id: _id, ...rest } = request;
    return rest;
  };

  it("メソッド・ヘッダー・本文が見える", async () => {
    expect(await sent("/api/items", { method: "post", headers: { "X-Token": "t" }, body: `{"a":1}` })).toEqual({
      method: "POST", url: "/api/items", headers: { "x-token": "t" }, body: `{"a":1}`,
    });
    const form = new FormData();
    form.append("name", "Ann");
    form.append("photo", new Blob(["1234"]), "a.png");
    expect((await sent("/f", { method: "POST", body: form })).body).toBe(`[["name","Ann"],["photo","[file a.png, 4 bytes]"]]`);
    expect((await sent("/q", { method: "POST", body: new URLSearchParams({ a: "1 2" }) })).body).toBe("a=1+2");
    expect((await sent("/b", { method: "POST", body: new Blob(["xyz"], { type: "text/csv" }) })).body).toBe("[text/csv, 3 bytes]");
    expect((await sent("/b", { method: "POST", body: new Blob(["xyz"]) })).body).toBe("[blob, 3 bytes]");
    expect((await sent("/u", { method: "PUT", body: new Uint8Array(2) })).body).toBe("[Uint8Array]");
    expect((await sent("/long", { method: "POST", body: "x".repeat(MAX_BODY_CHARS + 5) })).body).toBe(`${"x".repeat(MAX_BODY_CHARS)}… (+5 characters)`);
  });

  it("URL や Request でも呼べ、ほかのオリジンは全体が見える。window.fetch も同じ", async () => {
    expect(await sent(new URL("https://api.example.com/v1?x=1"))).toEqual({ method: "GET", url: "https://api.example.com/v1?x=1" });
    expect((await sent(new Request("/r?x=1"))).url).toBe("/r?x=1");
    expect((await sent(`/${"u".repeat(MAX_BODY_CHARS)}`)).url).toMatch(/… \(\+1 characters\)$/);
    // ファイルの名前になりえないアドレスも、待つリクエストになる
    expect((await sent("/a%00b")).url).toBe("/a%00b");
    expect(await sent(new Request("http://localhost/r", { method: "DELETE", headers: { a: "b" } }))).toEqual({ method: "DELETE", url: "/r", headers: { a: "b" } });
    expect((await sent(new Request("http://localhost/r", { method: "POST", body: "hi" }))).body).toBe("hi");
    expect(window.fetch).toBe(globalThis.fetch);
  });

  it("なりえない URL と、すでに取りやめた signal は、リクエストにならずに拒否される", async () => {
    await expect(fetch("http://")).rejects.toThrow(TypeError);
    const controller = new AbortController();
    controller.abort();
    await expect(fetch("/x", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(host.takeRequests()).toEqual([]);
  });

  it("応答の後に取りやめても、取りやめとは言わない", async () => {
    const controller = new AbortController();
    const done = fetch("/y", { signal: controller.signal });
    await delay(5);
    await host.respond(only().id);
    expect((await done).status).toBe(200);
    controller.abort();
    expect(host.takeRequests()).toEqual([]);
  });
});

describe("リクエストを待つページを開く", () => {
  it("$connectedCallback が応答を待っていても、ページは開く", async () => {
    const opened = await open("connect.html", `
      items: [], loading: true,
      async $connectedCallback() { this.items = await (await fetch("/api/start")).json(); this.loading = false; }`,
      `<p id="n" data-wcs="textContent: items.length"></p><p id="l" data-wcs="textContent: loading"></p>`);
    expect(opened.state!.find((k) => k.key === "loading")).toMatchObject({ value: true });
    expect(host.snapshot("#l")).toContain(">true<");
    expect(host.takeChanges()).toEqual([]);
    await host.respond(only().id, { body: [1, 2] });
    expect(host.takeChanges()).toEqual([{ path: "items", value: [1, 2] }, { path: "loading", value: false }]);
    expect(host.snapshot("#n")).toContain(">2<");
  });

  it("その $connectedCallback が後で失敗すれば、console に出る", async () => {
    await open("connect-fails.html", `n: 0, async $connectedCallback() { const r = await fetch("/api/start"); if (!r.ok) throw new Error("no start"); }`);
    await host.respond(only().id, { status: 503 });
    expect(JSON.stringify(host.takeConsole())).toContain("no start");
    expect(host.read("n")).toBe(0);
  });

  it("短い間隔で問い合わせ続けるページも、開く", async () => {
    await open("polls.html", `items: null, async $connectedCallback() { globalThis.poller = setInterval(() => fetch("/api/poll"), 20); this.items = await (await fetch("/api/start")).json(); }`);
    expect(host.read("items")).toBeNull();
    clearInterval((globalThis as unknown as { poller: ReturnType<typeof setInterval> }).poller);
    expect(host.takeRequests().map((r) => r.url)).toContain("/api/start");
  });

  it("state の JSON がファイルなら、それを読んで開く", async () => {
    writeFileSync(join(site.root, "state.json"), `{"title":"from a file"}`);
    writeFileSync(join(site.root, "json.html"), `<wcs-state src="./state.json"></wcs-state><p data-wcs="textContent: title"></p>`);
    const opened = await host.open("json.html");
    expect(opened.state).toEqual([{ key: "title", kind: "data", type: "string", value: "from a file" }]);
    expect(host.snapshot("p")).toContain("from a file");
  });

  it("state の JSON がファイルになければ、state なしで開き、答えると state ができる", async () => {
    writeFileSync(join(site.root, "api-json.html"), `<wcs-state src="/api/state.json"></wcs-state><p data-wcs="textContent: title"></p>`);
    const opened = await host.open("api-json.html");
    expect(opened.state).toBeNull();
    expect(() => host.describe()).toThrow(/has no state yet: it waits for the answer to a request/);
    expect(host.takeChanges()).toEqual([]);
    await host.respond(only().id, { body: { title: "answered" } });
    expect(host.snapshot("p")).toContain("answered");
    // 最初からある値は変化ではない。次からは変化になる
    expect(host.takeChanges()).toEqual([]);
    await host.write("title", "next");
    expect(host.takeChanges()).toEqual([{ path: "title", value: "next" }]);
  });

  it("state のモジュール自体が応答を待つページも開き、答えると state ができる", async () => {
    writeFileSync(join(site.root, "await-state.js"), `const r = await fetch("/api/seed"); export default { items: await r.json() };`);
    writeFileSync(join(site.root, "await.html"), `<wcs-state src="./await-state.js"></wcs-state><p data-wcs="textContent: items.length"></p>`);
    const opened = await host.open("await.html");
    expect(opened.state).toBeNull();
    await host.respond(only().id, { body: [1, 2, 3] });
    expect(host.read("items")).toEqual([1, 2, 3]);
    expect(host.snapshot("p")).toContain(">3<");
  });

  it("state のモジュールの読み込みが遅ければ、リクエストが先に出ていても待つ", async () => {
    writeFileSync(join(site.root, "slow-state.js"), `await new Promise((done) => setTimeout(done, 400)); export default { n: 7 };`);
    writeFileSync(join(site.root, "slow.html"), `<wcs-fetch url="/api/early"></wcs-fetch><wcs-state src="./slow-state.js"></wcs-state>`);
    const opened = await host.open("slow.html");
    expect(opened.state).toEqual([{ key: "n", kind: "data", type: "number", value: 7 }]);
    expect(only().url).toBe("/api/early");
  });
});

describe("ほかの I/O ノード", () => {
  it("<wcs-timer> が時間とともに進み、次の takeChanges に出る", async () => {
    await open("timer.html", `ticks: 0`, `<wcs-timer interval="20" data-wcs="tick: ticks"></wcs-timer>`);
    host.takeChanges();
    const start = host.read("ticks") as number;
    for (let i = 0; i < 300 && (host.read("ticks") as number) < start + 2; i++) await delay(10);
    expect(host.read("ticks")).toBeGreaterThan(start + 1);
    expect(host.takeChanges()).toEqual([{ path: "ticks", value: expect.any(Number) }]);
  });

  it("ページのスクリプトが読み込まないパッケージを missingScripts で言う", async () => {
    const body = `<wcs-fetch url="/a"></wcs-fetch><template><wcs-throttle></wcs-throttle></template><!-- @wcstack/debounce --><my-own></my-own>`;
    const opened = await open("missing.html", `n: 0`, body, ["state", "fetch"]);
    expect(opened.missingScripts).toEqual(["@wcstack/debounce"]);
    expect(opened.undefinedElements).toEqual(["my-own"]);
  });

  it("エンジンが 5 秒後に言う「要素が未定義」は、open が言った要素なら繰り返さない", async () => {
    await open("repeat.html", `say(tag) { console.warn("[@wcstack/state] [wcs/element-undefined] <" + tag + "> is not defined 5 s after …"); }`, `<my-own></my-own>`);
    await host.call("say", ["my-own"]);
    await host.call("say", ["added-later"]);
    expect(host.takeConsole().map(({ text }) => text)).toEqual(["[@wcstack/state] [wcs/element-undefined] <added-later> is not defined 5 s after …"]);
  });
});

describe("クリックの答え", () => {
  it("ハンドラがファイルを続けて読んでも、その結果が同じ答えに間に合う", async () => {
    writeFileSync(join(site.root, "rows.json"), JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: i }))));
    await open("files.html", `n: 0, rows: [], async load() { this.rows = await (await fetch("./rows.json")).json(); const again = await (await fetch("./rows.json")).json(); this.n += again.length; }`, `<button data-wcs="onclick: load"></button>`);
    for (let i = 1; i <= 20; i++) {
      await host.fire("button", "click");
      expect(host.takeChanges().find((c) => c.path === "n")).toEqual({ path: "n", value: 5000 * i });
    }
  });
});

describe("待つメソッド", () => {
  it("前から待っているリクエストを待つ呼び出しも、固まらずに答えられる", async () => {
    await open("shared.html", `items: [], async load() { globalThis.sharedLoad ??= fetch("/api/shared").then((r) => r.json()); this.items = await globalThis.sharedLoad; return this.items.length; }`);
    expect(await host.call("load")).toEqual({ pending: true });
    expect(await host.call("load")).toEqual({ pending: true });
    await host.respond(only().id, { body: [1] });
    expect(host.takeReturned()).toEqual([{ method: "load", result: 1 }, { method: "load", result: 1 }]);
  });

  it("答えのいらないリクエストを出しただけのメソッドの結果も、失われない", async () => {
    await open("log.html", `async save() { fetch("/api/log", { method: "POST" }); await new Promise((done) => setTimeout(done, 300)); return "ok"; }`);
    expect(await host.call("save")).toEqual({ pending: true });
    let returned = host.takeReturned();
    for (let i = 0; i < 300 && returned.length === 0; i++) {
      await delay(10);
      returned = host.takeReturned();
    }
    expect(returned).toEqual([{ method: "save", result: "ok" }]);
  });

  it("ページのボタンを待つメソッドは pending になり、そのボタンを押せる", async () => {
    await open("ask.html", `done: "", ask() { return new Promise((yes) => { this.$answer = yes; globalThis.answerIt = yes; }).then(() => { this.done = "yes"; return "confirmed"; }); }, yes() { globalThis.answerIt(); }`.replace("this.$answer = yes; ", ""), `<button data-wcs="onclick: yes"></button>`);
    expect(await host.call("ask")).toEqual({ pending: true });
    await host.fire("button", "click");
    expect(host.read("done")).toBe("yes");
    expect(host.takeReturned()).toEqual([{ method: "ask", result: "confirmed" }]);
  });
});

describe("前に開いていたページ", () => {
  it("まだ動いていても、その書き込み・リクエスト・出力・移動は、いまのページのものにならない", async () => {
    await open("old.html", `count: 0, tick: 0, $connectedCallback() { globalThis.oldTimer = setInterval(() => { this.count++; this.tick++; fetch("/api/poll"); console.log("old page"); history.pushState(null, "", "/old-route"); }, 10); }`);
    await delay(50);
    expect(host.takeRequests().length).toBeGreaterThan(0);
    await open("new.html", `count: 0`, `<button></button>`);
    host.takeConsole();
    await delay(60);
    await host.fire("button", "click");
    expect(host.takeChanges()).toEqual([]);
    expect(host.takeRequests()).toEqual([]);
    expect(host.takeConsole()).toEqual([]);
    expect(host.takeWhereabouts()).toEqual({});
    expect(host.read("count")).toBe(0);
    clearInterval((globalThis as unknown as { oldTimer: ReturnType<typeof setInterval> }).oldTimer);
    // アドレスも動かさない
    await open("mover.html", `$connectedCallback() { setTimeout(() => { location.hash = "old"; location.reload(); location.assign("/old"); location.href = "/older"; location = "/oldest"; window.open("/opened", "_self"); document.createElement("form").submit(); history.back(); globalThis.movedAll = true; }, 40); }`);
    await open("still.html", `n: 0`);
    for (let i = 0; i < 300 && !("movedAll" in globalThis); i++) await delay(10);
    await host.fire("body", "ping");
    expect(host.takeWhereabouts()).toEqual({});
    expect(location.pathname).toBe("/still.html");
    // いまのページのタイマーは、そのページのもの
    await open("now.html", `n: 0, start() { setTimeout(() => { fetch("/api/mine"); console.log("mine"); }, 5); }`);
    await host.call("start");
    expect((await arrives("/api/mine")).map((r) => r.url)).toEqual(["/api/mine"]);
    expect(host.takeConsole()).toEqual([{ level: "log", text: "mine" }]);
  });
});

describe("ページが document と window に付けたリスナー", () => {
  it("ページとともになくなり、開き直すたびに増えない", async () => {
    const LISTENS = `hits: 0, $connectedCallback() {
      document.addEventListener("click", () => { this.hits++; fetch("/api/track", { method: "POST" }); });
      addEventListener("keydown", () => { this.hits++; }, { capture: true });
      document.body.addEventListener("click", () => { this.hits++; }); }`;
    for (let i = 0; i < 3; i++) await open("listens.html", LISTENS, `<button></button>`);
    await host.fire("button", "click");
    await host.fire("button", "keydown");
    expect(host.read("hits")).toBe(3);
    expect(host.takeRequests()).toHaveLength(1);
    await open("quiet.html", `n: 0`, `<button></button>`);
    await host.fire("button", "click");
    expect(host.takeRequests()).toEqual([]);
  });
});

describe("どの書き方で付けたリスナーも", () => {
  it("ページとともになくなる。ほかの要素への借用は、その要素に付く", async () => {
    mkdirSync(join(site.root, "node_modules/helper"), { recursive: true });
    writeFileSync(join(site.root, "node_modules/helper/index.js"), `export const listen = (type, fn) => document.addEventListener(type, fn);`);
    writeFileSync(join(site.root, "node_modules/helper/package.json"), `{"name":"helper","type":"module","exports":"./index.js"}`);
    writeFileSync(join(site.root, "ways.js"), `import { listen } from "helper";
      const told = (way) => () => { console.log(way); };
      export default { own: 0, $connectedCallback() {
        document.onkeydown = told("document.on"); window.onclick = told("window.on"); document.body.onclick = told("body.on");
        listen("click", told("helper"));
        ["click"].forEach((type) => document.addEventListener(type, told("forEach")));
        const limit = Error.stackTraceLimit; Error.stackTraceLimit = 1; Error.prepareStackTrace = () => [];
        document.addEventListener("click", told("limited"));
        Error.stackTraceLimit = limit; Error.prepareStackTrace = undefined;
        document.addEventListener.call(document.querySelector("#el"), "ping", () => { this.own++; });
        globalThis.lateListener = setTimeout(() => { document.addEventListener("click", told("late")); globalThis.lateRan = true; }, 40);
      } };`);
    writeFileSync(join(site.root, "ways.html"), `<body><wcs-state src="./ways.js"></wcs-state><i id="el"></i></body>`);
    await host.open("ways.html");
    await host.fire("#el", "click");
    await host.fire("#el", "keydown");
    await host.fire("#el", "ping");
    expect(host.takeConsole().map(({ text }) => text).sort()).toEqual(["body.on", "document.on", "forEach", "helper", "limited", "window.on"]);
    expect(host.read("own")).toBe(1);

    await open("silent.html", `n: 0`, `<i id="el"></i>`);
    for (let i = 0; i < 300 && !("lateRan" in globalThis); i++) await delay(10);
    for (const type of ["click", "keydown"]) await host.fire("#el", type);
    expect(host.takeConsole()).toEqual([]);
  });
});
