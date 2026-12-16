/**
 * ページは一つずつ、自分のスレッドで開く(src/threads.ts): 前のページのものが次に残らないこと、残るべきもの
 * (保存されたもの)が残ること、戻ってこないページで止まらないこと。
 */
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createPages, type Pages } from "../src/threads";
// @ts-expect-error — plain JavaScript (fixtures/scripts/record.mjs)
import { PAGES } from "./fixtures/scripts/pages.js";
import { copySite, type Site } from "./site";
import { builtThread, type BuiltThread } from "./thread";

// (the thread's module is built first, and each page is a thread: on a busy machine that takes its time)
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let site: Site;
let thread: BuiltThread;
let pages: Pages;
const stderr: string[] = [];

beforeAll(async () => {
  site = copySite();
  // a page's own code has no `process` (in a browser there is none); a package beside the page has Node's
  mkdirSync(join(site.root, "node_modules/of-node"), { recursive: true });
  writeFileSync(join(site.root, "node_modules/of-node/package.json"), `{"type":"module","exports":"./index.js"}`);
  writeFileSync(join(site.root, "node_modules/of-node/index.js"), "export const exit = (code) => process.exit(code); export const print = (text) => new Promise((done) => process.stdout.write(text, done));");
  writeFileSync(join(site.root, "of-node.js"), `export * from "of-node";`);
  thread = await builtThread();
  pages = createPages({ root: site.root, thread: thread.url, stderr: (line) => stderr.push(line) });
});

afterAll(async () => {
  await pages.close();
  thread.remove();
  site.remove();
});

const write = (name: string, state: string, body = "", head = ""): void => {
  writeFileSync(join(site.root, name), `<html><head>${head}</head><body><wcs-state><script type="module">export default { ${state} };</script></wcs-state>${body}</body></html>`);
};

/** 失敗しなかった答えの値。 */
async function valueOf<T>(asked: Promise<{ value?: T; error?: string }>): Promise<T> {
  const { value, error } = await asked;
  if (error !== undefined) throw new Error(error);
  return value as T;
}

describe("前のページのもの", () => {
  it("タイマー・リスナー・見張り・モジュール・要素の定義は、どれも次のページにない", async () => {
    writeFileSync(join(site.root, "boot.js"), `globalThis.booted = (globalThis.booted ?? 0) + 1;`);
    writeFileSync(join(site.root, "leaves.js"), `import "./boot.js";
      const told = (what) => () => { console.log(what); fetch("/api/old"); };
      export default { count: 0, get booted() { return globalThis.booted; }, $connectedCallback() {
        setInterval(() => { this.count++; told("interval")(); history.pushState(null, "", "/old"); }, 5);
        document.onclick = told("on"); window.addEventListener("click", told("window")); EventTarget.prototype.addEventListener.call(document, "click", told("prototype"));
        new MutationObserver(told("observer")).observe(document.body, { attributes: true, childList: true, subtree: true });
        customElements.define("old-part", class extends HTMLElement {}); globalThis.left = "here";
      } };`);
    writeFileSync(join(site.root, "leaves.html"), `<body><wcs-state src="./leaves.js"></wcs-state></body>`);
    for (let i = 0; i < 2; i++) {
      await pages.open("leaves.html");
      // 開き直しても、モジュールは一度だけ動く
      expect(await valueOf(pages.ask("read", "booted"))).toBe(1);
    }
    write("clean.html", `count: 0, look() { document.body.title = "x"; return [typeof globalThis.left, typeof globalThis.booted, customElements.get("old-part") === undefined]; }`, `<i id="el"></i>`);
    await pages.open("clean.html");
    await delay(30);
    const { value, report } = await pages.ask("fire", "#el", "click");
    expect(value).toEqual({ defaultPrevented: false });
    expect(report).toEqual({ changes: [], requests: [], console: [], returned: [], stored: [] });
    expect(await valueOf(pages.ask("call", "look"))).toEqual({ result: ["undefined", "undefined", true] });
  });

  it("location = … と書いたページの後も、次のページは動く", async () => {
    write("go.html", `go() { location = "/elsewhere"; }`);
    await pages.open("go.html");
    expect((await pages.ask("call", "go")).report.leaves).toBe("/elsewhere");
    write("there.html", `get path() { return new URL(location.href).pathname; }`);
    expect((await valueOf(pages.open("there.html"))).state).toEqual([{ key: "path", kind: "getter", type: "string", value: "/there.html" }]);
  });

  it("エンジンが一度だけ言う間違いも、開き直すたびに言う", async () => {
    write("twice.html", `on: true`, `<p data-wcs="if: on"></p>`);
    writeFileSync(join(site.root, "body.html"), `<body data-wcs="class.dark: dark"><wcs-state json='{"dark":true}'></wcs-state></body>`);
    for (let i = 0; i < 2; i++) expect(JSON.stringify((await pages.open("body.html")).report.console)).toContain("[wcs/body-binding]");
  });

  it("書き換えたモジュールと <wcs-layout src> のファイルは、開き直せば新しい", async () => {
    mkdirSync(join(site.root, "edit"), { recursive: true });
    writeFileSync(join(site.root, "edit/lib.js"), `export const N = 1;`);
    writeFileSync(join(site.root, "edit/state.js"), `import { N } from "./lib.js"; export default { n: N };`);
    writeFileSync(join(site.root, "edit/layout.html"), `<header>one</header><slot></slot>`);
    writeFileSync(join(site.root, "edit/index.html"), `<html><head><base href="/"></head><body><wcs-state src="/state.js"></wcs-state>
      <wcs-router><template><wcs-route path="/"><wcs-layout src="/layout.html"><p>in</p></wcs-layout></wcs-route></template></wcs-router><wcs-outlet></wcs-outlet></body></html>`);
    await pages.open("edit/index.html");
    expect(await valueOf(pages.ask("read", "n"))).toBe(1);
    expect(await valueOf(pages.ask("snapshot"))).toContain("<header>one</header>");
    writeFileSync(join(site.root, "edit/lib.js"), `export const N = 2;`);
    writeFileSync(join(site.root, "edit/layout.html"), `<header>two</header><slot></slot>`);
    await pages.open("edit/index.html");
    expect(await valueOf(pages.ask("read", "n"))).toBe(2);
    expect(await valueOf(pages.ask("snapshot"))).toContain("<header>two</header>");
  });

  it("リクエストの番号は続きから。前のページの番号では答えられない", async () => {
    write("asks.html", `ask() { fetch("/api/a"); }`);
    await pages.open("asks.html");
    const first = (await pages.ask("call", "ask")).report.requests[0].id;
    await pages.open("asks.html");
    const second = (await pages.ask("call", "ask")).report.requests[0].id;
    expect(second).toBe(first + 1);
    expect((await pages.ask("respond", first)).error).toBe(`No request ${first} waits for an answer. Waiting: ${second} (GET /api/a).`);
  });
});

describe("サイトが保存したもの", () => {
  const KEEPS = `save(key, value) { localStorage.setItem(key, value); sessionStorage.setItem("s." + key, value); document.cookie = "c=" + value + "; path=/"; },
    later() { setTimeout(() => localStorage.setItem("late", "yes"), 30); },
    all() { return [Object.keys(localStorage).sort().map((k) => k + "=" + localStorage.getItem(k)), sessionStorage.getItem("s.a"), document.cookie]; }`;

  it("次のページに残り、fresh で空になり、stored で足せる", async () => {
    write("keeps.html", KEEPS);
    await pages.open("keeps.html", { fresh: true });
    expect((await pages.ask("call", "save", ["a", "1"])).report.stored).toEqual([{ key: "a", text: "1" }, { key: "s.a", text: "1", session: true }]);
    await pages.open("keeps.html");
    expect(await valueOf(pages.ask("call", "all"))).toEqual({ result: [["a=1"], "1", "c=1"] });
    const { report } = await pages.open("keeps.html", { stored: { b: { deep: [1] }, t: "text" } });
    expect(report.stored).toEqual([]);
    expect(await valueOf(pages.ask("call", "all"))).toEqual({ result: [["a=1", `b={"deep":[1]}`, "t=text"], "1", "c=1"] });
    await pages.open("keeps.html", { fresh: true, stored: { only: "this" } });
    expect(await valueOf(pages.ask("call", "all"))).toEqual({ result: [["only=this"], null, ""] });
  });

  it("答えの後にタイマーが書いたものも、次のページに残る", async () => {
    write("keeps.html", KEEPS);
    await pages.open("keeps.html", { fresh: true });
    await pages.ask("call", "later");
    await delay(80);
    await pages.open("keeps.html");
    expect(await valueOf(pages.ask("call", "all"))).toEqual({ result: [["late=yes"], null, ""] });
  });
});

describe("cookie", () => {
  it("パスと期限を保って次のページに残る。答えの後でページが落ちても", async () => {
    write("jar.html", `set(text) { document.cookie = text; }, get jar() { return 0; }, read() { return document.cookie; }, die() { import("http://localhost/of-node.js").then(({ exit }) => setTimeout(() => exit(1), 30)); }`);
    await pages.open("jar.html", { fresh: true, url: "/shop/page" });
    for (const text of ["sid=abc; path=/", "role=admin; path=/admin", "short=1; path=/; max-age=1", "long=1; path=/; max-age=600"]) await pages.ask("call", "set", [text]);
    await pages.ask("call", "die");
    await delay(1200);
    await pages.open("jar.html", { url: "/shop/page" });
    expect(await valueOf(pages.ask("call", "read"))).toEqual({ result: "sid=abc; long=1" });
    await pages.open("jar.html", { url: "/admin/page" });
    expect(((await valueOf(pages.ask("call", "read"))).result as string).split("; ").sort()).toEqual(["long=1", "role=admin", "sid=abc"]);
    // 前のページの cookie を、書き換え、消せる(パスを書かなくても)
    await pages.open("jar.html", { fresh: true });
    for (const text of ["theme=dark", "sid=1", "__Host-id=9; path=/; secure"]) await pages.ask("call", "set", [text]);
    await pages.open("jar.html");
    for (const text of ["theme=light", "sid=; max-age=0"]) await pages.ask("call", "set", [text]);
    expect(((await valueOf(pages.ask("call", "read"))).result as string).split("; ").sort()).toEqual(["__Host-id=9", "theme=light"]);
  });
});

describe("ページの言語", () => {
  it("<html lang> が、ロケールを使うフィルターに効く", async () => {
    for (const [lang, text] of [["ja", "￥1,235"], ["de", "1.235\u00a0¥"], ["", "¥1,235"]]) {
      writeFileSync(join(site.root, "lang.html"), `<html${lang === "" ? "" : ` lang="${lang}"`}><body><wcs-state json='{"total":1234.6}'></wcs-state><p data-wcs="textContent: total|currency(JPY)"></p></body></html>`);
      await pages.open("lang.html");
      expect(await valueOf(pages.ask("snapshot", "p"))).toContain(`>${text}<`.replace("\u00a0", "&nbsp;"));
    }
  });
});

describe("開けないとき", () => {
  it("ないファイルやよそのアドレスなら、開いているページはそのまま", async () => {
    write("stays.html", `n: 1, set() { this.n = 2; fetch("/api/waits"); }`);
    await pages.open("stays.html");
    await pages.ask("call", "set");
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const asked of [pages.open("nope.html"), pages.open("../outside.html"), pages.open("stays.html", { url: "https://example.com/" }), pages.open("stays.html", { stored: { circular } })]) {
      const { error, report } = await asked;
      expect(error).toBeTruthy();
      // 開いているページの、待っているリクエストは載る
      expect(report.requests.map(({ url }) => url)).toEqual(["/api/waits"]);
    }
    expect(pages.page).toBe("stays.html");
    expect(await valueOf(pages.ask("read", "n"))).toBe(2);
  });

  it("準備ができないページなら、何も開いていない状態になり、理由とその出力が答えに出る", async () => {
    const { error, report } = await pages.open("broken.html");
    expect(error).toBeTruthy();
    expect(report.console.some(({ level }) => level === "error")).toBe(true);
    expect(pages.page).toBeNull();
    expect((await pages.ask("describe")).error).toMatch(/No page is open/);
    expect((await pages.ask("tree")).error).toMatch(/No page is open/);
    expect((await valueOf(pages.open("inline.html"))).page).toBe("inline.html");
  });
});

describe("戻ってこないページ", () => {
  it("終わらないループは、ページごと閉じて知らせる。呼び出しの途中でも、開く途中でも、次のページは開ける", async () => {
    write("loop.html", `n: 0, spin() { console.log("before the loop"); for (;;) this.n; }`);
    write("stuck.html", `n: 0, $connectedCallback() { for (;;) this.n; }`);
    write("after.html", `kept() { return localStorage.getItem("kept"); }`);
    const short = createPages({ root: site.root, thread: thread.url, timeout: 3000, stderr: () => undefined });
    try {
      await pages.open("loop.html", { fresh: true, stored: { kept: "1" } });
      const [spun, stuck] = await Promise.all([pages.ask("call", "spin"), short.open("stuck.html")]);
      expect(spun.error).toMatch(/The page was closed: it did not come back within 8 s \(an endless loop in its code\?\). Open it again/);
      expect(stuck.error).toMatch(/"stuck.html" could not be opened: it did not come back within 8 s/);
      // 止まる前に出力したものは分かる
      expect(spun.report.console).toEqual([{ level: "log", text: "before the loop" }]);
      expect([pages.page, short.page]).toEqual([null, null]);
      expect((await valueOf(short.open("inline.html"))).page).toBe("inline.html");
      // 保存されていたものは、答えで聞いていたところまで残る
      await pages.open("after.html");
      expect(await valueOf(pages.ask("call", "kept"))).toEqual({ result: "1" });
    } finally {
      await short.close();
    }
  });

  it("出力しながら終わらないループでも、サーバーは続く。出力は一度に千行まで", async () => {
    write("talks.html", `n: 0, talk() { console.error("the cause\\r\\nof it"); for (;;) console.log("round", this.n); }, count(n) { for (let i = 0; i < n; i++) console.log("line " + i); return n; }`);
    await pages.open("talks.html");
    stderr.length = 0;
    expect(await valueOf(pages.ask("call", "count", [5000]))).toEqual({ result: 5000 });
    for (let i = 0; i < 100 && !stderr.some((line) => line.includes("and more")); i++) await delay(10);
    expect(stderr.filter((line) => line.startsWith("[log] line"))).toHaveLength(1000);
    expect(stderr.at(-1)).toBe("… and more: no more than 1000 lines of one turn are shown");
    stderr.length = 0;
    const started = Date.now();
    const { error, report } = await pages.ask("call", "talk");
    expect(error).toMatch(/endless loop/);
    expect(Date.now() - started).toBeLessThan(15_000);
    // 原因が出やすい最初と、最後。間を省いたことも言う
    expect(report.console.slice(0, 2)).toEqual([{ level: "error", text: "the cause\r\nof it" }, { level: "log", text: "round 0" }]);
    expect(report.console[9]).toMatchObject({ level: "warn", text: "… 951 lines left out here …" });
    expect(report.console.at(-1)!.text).toMatch(/\n… and more: no more than 1000 lines/);
    expect(stderr.length).toBeLessThanOrEqual(1001);
    expect((await valueOf(pages.open("inline.html"))).page).toBe("inline.html");
  });

  it("process.exit() したページは閉じ、サーバーは続く", async () => {
    write("exit.html", `bye() { import("http://localhost/of-node.js").then(({ exit }) => setTimeout(() => { console.error("cannot go on"); exit(3); }, 60)); }`);
    await pages.open("exit.html");
    expect((await pages.ask("call", "bye")).error).toBeUndefined();
    await delay(200);
    expect(pages.page).toBeNull();
    // リソースを読んでも、理由はなくならない
    expect((await pages.ask("tree")).error).toMatch(/exit code 3/);
    const first = await pages.ask("describe");
    expect(first.error).toMatch(/The page was closed: its thread ended with exit code 3/);
    expect(first.report.console.filter(({ level }) => level === "error")).toEqual([{ level: "error", text: "cannot go on" }]);
    expect((await pages.ask("describe")).error).toMatch(/exit code 3/);
    expect((await valueOf(pages.open("inline.html"))).page).toBe("inline.html");
  });

  it("見るだけで投げる値が state にあっても、答えは来る", async () => {
    write("proxy.html", `odd: null, n: 0, fill() { const { proxy, revoke } = Proxy.revocable({}, {}); this.odd = proxy; revoke(); this.n = 1; }, async wrote() { await (await import("http://localhost/of-node.js")).print(new TextEncoder().encode("bytes")); return "written"; }`);
    await pages.open("proxy.html");
    const { error, report } = await pages.ask("call", "fill");
    expect(error).toBeUndefined();
    expect(report.changes.length + report.console.length).toBeGreaterThan(0);
    expect(pages.page).toBe("proxy.html");
    stderr.length = 0;
    expect(await valueOf(pages.ask("call", "wrote"))).toEqual({ result: "written" });
    expect(stderr).toContain("bytes");
  });

  it("process という名前を自分のものにするページも、動き、出力も届く(Chromium の記録と同じ)", async () => {
    const { head, body, after } = PAGES.process as { head: string; body: string; after(): unknown };
    const recorded = JSON.parse(readFileSync(new URL("./fixtures/scripts/chromium.json", import.meta.url), "utf8")) as Record<string, { value: unknown }>;
    writeFileSync(join(site.root, "process.html"), `<html><head>${head}</head><body><wcs-state><script type="module">export default { ${after.toString()} };</script></wcs-state>${body}</body></html>`);
    await pages.open("process.html");
    const { value, report } = await pages.ask("call", "after");
    expect((value as { result: unknown }).result).toEqual(recorded.process.value);
    expect(report.console).toEqual([{ level: "log", text: "clicked" }]);
  });

  it("誰も受け取らない Promise の失敗は、まずページに聞こえる(unhandledrejection)。引き受けなければ console に出る", async () => {
    const { head, body } = PAGES.rejections as { head: string; body: string };
    writeFileSync(join(site.root, "rejections.html"), `<html><head>${head}</head><body><wcs-state><script type="module">export default { heard() { return window.seen ?? seen; }, again() { Promise.reject(new Error("again")); } };</script></wcs-state>${body}</body></html>`);
    await pages.open("rejections.html");
    const { value, report } = await pages.ask("call", "heard");
    expect((value as { result: unknown }).result).toEqual(["nobody caught it", true]);
    expect(report.console).toEqual([]);
    write("unheard.html", `n: 0`, `<script>Promise.reject(new Error("unheard"));</script>`);
    const opened = await pages.open("unheard.html");
    const later = await pages.ask("wait");
    expect([...opened.report.console, ...later.report.console].map(({ text }) => text.split("\n")[0])).toEqual(["Unhandled rejection in the page: Error: unheard"]);
  });

  it("どんな値を投げても、どんな値が state にあっても、ページは続く", async () => {
    write("odd.html", `box: null, fill() { this.box = { toJSON() { throw new Error("no"); } }; }, fail(how) { throw how === "bare" ? Object.create(null) : how; }, later(how) { setTimeout(() => { throw how; }, 0); },
      odd(how) {
        if (how === "revoked") { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; }
        return Object.defineProperty(new Error(), "message", how === "symbol" ? { value: Symbol("s") } : { get() { throw new Error("no"); } });
      },
      strange(how) { throw this.odd(how); }, strangeLater(how) { const thrown = this.odd(how); setTimeout(() => { throw thrown; }, 0); }`);
    await pages.open("odd.html");
    expect((await pages.ask("call", "fill")).report.changes).toEqual([{ path: "box", value: "[error: no]" }]);
    expect((await pages.ask("call", "fail", ["bare"])).error).toBe("{}");
    expect((await pages.ask("call", "fail", [null])).error).toBe("null");
    for (const [how, error] of [["symbol", "Symbol(s)"], ["getter", "something that cannot be shown"], ["revoked", "something that cannot be shown"]]) {
      const started = Date.now();
      expect((await pages.ask("call", "strange", [how])).error).toBe(error);
      const later = await pages.ask("call", "strangeLater", [how]);
      expect(later.error).toBeUndefined();
      await delay(20);
      const said = [...later.report.console, ...(await pages.ask("wait")).report.console];
      expect(said.map(({ text }) => text)).toEqual([expect.stringMatching(/^Uncaught exception in the page: /)]);
      expect(Date.now() - started).toBeLessThan(3000);
    }
    const printed: string[] = [];
    for (const how of [null, "quota reached", { code: 4 }]) {
      const { report } = await pages.ask("call", "later", [how]);
      printed.push(...report.console.map(({ text }) => text));
    }
    for (let i = 0; i < 100 && printed.length < 3; i++) {
      await delay(10);
      printed.push(...(await pages.ask("wait")).report.console.map(({ text }) => text));
    }
    expect(printed).toEqual(["Uncaught exception in the page: null", "Uncaught exception in the page: 'quota reached'", "Uncaught exception in the page: { code: 4 }"]);
  });

  it("呼び出しの外で投げたものは console に出て、ページは続く。stdout に書いたものは stderr へ", async () => {
    write("throws.html", `n: 5, late() { setTimeout(() => { throw new Error("late throw"); }, 0); Promise.reject(new Error("late reject")); import("http://localhost/of-node.js").then(({ print }) => print("to stdout\\n")); }`);
    await pages.open("throws.html");
    const printed = [...(await pages.ask("call", "late")).report.console];
    for (let i = 0; i < 100 && printed.filter(({ level }) => level === "error").length < 2; i++) {
      await delay(10);
      printed.push(...(await pages.ask("describe")).report.console);
    }
    expect(printed.filter(({ level }) => level === "error").map(({ text }) => text.split("\n")[0]).sort()).toEqual(["Uncaught exception in the page: Error: late throw", "Unhandled rejection in the page: Error: late reject"]);
    expect(await valueOf(pages.ask("read", "n"))).toBe(5);
    expect(stderr).toContain("to stdout");
  });

  it("スレッドを始められなければ、そう言う", async () => {
    const own = createPages({ root: site.root, thread: new URL("./nowhere.js", thread.url), stderr: () => undefined });
    expect((await own.open("inline.html")).error).toMatch(/"inline.html" could not be opened: its thread failed: Cannot find module/);
    await own.close();
  });
});

describe("報告", () => {
  it("前のページのことは、次のページの答えに載らない。保存したものは残る", async () => {
    write("leaving.html", `n: 0, later() { setTimeout(() => { localStorage.removeItem("session"); console.log("logged out"); this.n++; fetch("/api/last"); }, 20); }`);
    await pages.open("leaving.html", { fresh: true, stored: { session: "s" } });
    await pages.ask("call", "later");
    await delay(60);
    pages.keep({ changes: [], requests: [], console: [{ level: "log", text: "the page before" }], returned: [], stored: [], leaves: "/login", history: ["push /before"] });
    pages.say("warn", "from the server");
    write("next.html", `has: "", $connectedCallback() { this.has = String(localStorage.getItem("session")); }`);
    const { value, report } = await pages.open("next.html");
    expect(value!.state![0]).toMatchObject({ value: "null" });
    expect(report).toEqual({ changes: [], requests: [], console: [{ level: "warn", text: "from the server" }], returned: [], stored: [] });
  });

  it("後に回した報告の、移った先と取りやめたリクエストも残る", async () => {
    write("moves.html", `$connectedCallback() { location.href = "/login"; const c = new AbortController(); fetch("/api/a", { signal: c.signal }).catch(() => {}); c.abort(); fetch("/api/b"); }`);
    const { report } = await pages.open("moves.html");
    expect(report.leaves).toBe("/login");
    pages.keep({ ...report, history: ["push /a"] });
    const { report: next } = await pages.ask("describe");
    expect(next.history).toEqual(["push /a"]);
    expect(next.leaves).toBe("/login");
    expect(next.requests.map(({ url, aborted }) => [url, aborted ?? false])).toEqual([["/api/b", false], ["/api/a", true]]);
  });
});

describe("Pages", () => {
  it("オプションとディレクトリを確かめる", () => {
    expect(() => createPages({ rot: "x" } as never)).toThrow(/"rot" is not one of its options/);
    expect(() => createPages({ root: join(site.root, "nowhere") })).toThrow(/createPages\(\): the root ".*nowhere" is not a directory/);
  });

  it("問いは届いた順に一つずつ答える。JSON で運べない値も名前で届く", async () => {
    write("order.html", `log: [], big: 1n, when: new Date(0), fn: null, async slow(n) { await new Promise((done) => setTimeout(done, 30)); this.log = this.log.concat(n); return n; }, quick(n) { this.log = this.log.concat(n); }`);
    const [opened, slow, quick, log] = await Promise.all([pages.open("order.html"), pages.ask("call", "slow", [1]), pages.ask("call", "quick", [2]), pages.ask("read", "log")]);
    expect(opened.error).toBeUndefined();
    expect(slow).toMatchObject({ value: { result: 1 }, report: { changes: [{ path: "log", value: [1] }] } });
    expect(quick.report.changes).toEqual([{ path: "log", value: [1, 2] }]);
    expect(log.value).toEqual([1, 2]);
    expect(await valueOf(pages.ask("tree"))).toEqual({ log: [1, 2], big: "1n", when: "1970-01-01T00:00:00.000Z", fn: null });
  });

  it("keep した報告と say したことは次の報告に入り、tree は報告を取らない", async () => {
    write("kept.html", `n: 0, set(n) { this.n = n; console.log("set", n); }`);
    await pages.open("kept.html");
    pages.keep((await pages.ask("call", "set", [1])).report);
    pages.say("warn", "said");
    expect((await pages.ask("tree")).report.changes).toEqual([]);
    const { report } = await pages.ask("call", "set", [2]);
    expect(report.changes).toEqual([{ path: "n", value: 1 }, { path: "n", value: 2 }]);
    expect(report.console.map(({ text }) => text)).toEqual(["set 1", "said", "set 2"]);
  });

  it("送れない引数は断り、ページはそのまま。投げるリスナーは console で知らせる", async () => {
    write("plain.html", `n: 0`);
    await pages.open("plain.html");
    expect((await pages.ask("write", "n", () => 1)).error).toMatch(/That cannot be sent to the page/);
    const stop = pages.onChange(() => { throw new Error("broken listener"); });
    const wrote = await pages.ask("write", "n", 3);
    stop();
    expect(wrote.value).toBe(3);
    const printed = [...wrote.report.console, ...(await pages.ask("wait")).report.console];
    expect(printed.map(({ text }) => text)).toContain("A change listener threw: broken listener");
    expect((await pages.open("plain.html", { stored: { f: () => 1 } })).error).toBe(`"stored" has a value for "f" that cannot be stored.`);
    expect((await valueOf(pages.open("plain.html", { stored: { left: undefined, kept: 1 } }))).page).toBe("plain.html");
    expect((await pages.ask("contents")).value!.local).toMatchObject({ kept: "1" });
    expect((await pages.ask("contents")).value!.local).not.toHaveProperty("left");
  });

  it("timeout に上限がなくても動く。待っている間に終わった予備のスレッドは使わない", async () => {
    const root = join(site.parent, "moved");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "a.html"), "<p>a</p>");
    const own = createPages({ root, thread: thread.url, timeout: Infinity, stderr: () => undefined });
    try {
      expect((await valueOf(own.open("a.html"))).page).toBe("a.html");
      renameSync(root, `${root}-away`);
      await delay(2500);
      renameSync(`${root}-away`, root);
      expect((await valueOf(own.open("a.html"))).page).toBe("a.html");
    } finally {
      await own.close();
    }
  });

  it("close() しなくても、使い終わったプロセスは終わる", async () => {
    const script = join(site.parent, "uses.mjs");
    writeFileSync(script, `const { createPages } = await import(${JSON.stringify((await thread.library()).href)});
      const pages = createPages({ root: ${JSON.stringify(site.root)}, stderr: () => {} });
      await pages.open("inline.html"); console.log((await pages.ask("read", "title")).value);`);
    const { stdout } = await promisify(execFile)(process.execPath, [script], { timeout: 30_000 });
    expect(stdout.trim()).toBe("Hello");
    // 呼び出しの途中で close() しても、その先へ進む
    write("never.html", `never() { return new Promise(() => {}); }`);
    const closes = join(site.parent, "closes.mjs");
    writeFileSync(closes, `const { createPages } = await import(${JSON.stringify(new URL("./index.esm.js", thread.url).href)});
      const pages = createPages({ root: ${JSON.stringify(site.root)}, stderr: () => {} });
      await pages.open("never.html"); const asked = pages.ask("call", "never"); await new Promise((done) => setTimeout(done, 50));
      await pages.close(); console.log("closed", (await asked).error);`);
    expect((await promisify(execFile)(process.execPath, [closes], { timeout: 30_000 })).stdout.trim()).toBe("closed The pages are closed.");
  });

  it("onChange は、state が変わったときと、ページが替わったときに呼ばれる", async () => {
    write("hears.html", `n: 0, many() { this.n++; }`);
    await pages.open("hears.html");
    let calls = 0;
    const stop = pages.onChange(() => { calls++; });
    await pages.ask("call", "many");
    expect(calls).toBeGreaterThan(0);
    calls = 0;
    await pages.open("inline.html");
    expect(calls).toBeGreaterThan(0);
    stop();
    calls = 0;
    await pages.open("hears.html");
    expect(calls).toBe(0);
  });

  it("閉じた後は断る。何かを待っている間でも、すぐ閉じる", async () => {
    const own = createPages({ root: site.root, thread: thread.url, stderr: () => undefined });
    write("waits.html", `wait() { return new Promise(() => {}); }`);
    await own.open("waits.html");
    const waiting = own.ask("call", "wait");
    const opening = own.open("inline.html");
    await delay(50);
    const started = Date.now();
    await own.close();
    expect(Date.now() - started).toBeLessThan(1500);
    expect((await waiting).error).toBeTruthy();
    expect((await opening).error).toMatch(/The pages are closed/);
    expect((await own.ask("describe")).error).toMatch(/The pages are closed/);
    expect((await own.open("inline.html")).error).toMatch(/The pages are closed/);
    expect(own.page).toBeNull();
    await own.close();
  });

  it("次のページを開きはじめたところで閉じても、新しいページは動かない", async () => {
    const lines: string[] = [];
    const own = createPages({ root: site.root, thread: thread.url, stderr: (line) => { lines.push(line); } });
    write("beats.html", `n: 0, $connectedCallback() { setInterval(() => console.log("beat"), 20); }`);
    await own.open("inline.html");
    const opening = own.open("beats.html");
    await Promise.resolve();
    await own.close();
    expect((await opening).error).toMatch(/The pages are closed/);
    await delay(1500);
    expect(lines.filter((line) => line.includes("beat"))).toEqual([]);
  });
});
