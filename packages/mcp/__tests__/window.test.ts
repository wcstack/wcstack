import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
import { copySite, reopeningHost, type Site } from "./site";

const NODE = { FormData: globalThis.FormData, EventTarget: globalThis.EventTarget, navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await reopeningHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
  // 足したものは残らず、替えたものは元に戻る
  expect("addEventListener" in globalThis).toBe(false);
  expect("confirm" in globalThis).toBe(false);
  expect(globalThis.FormData).toBe(NODE.FormData);
  expect(globalThis.EventTarget).toBe(NODE.EventTarget);
  expect(Object.getOwnPropertyDescriptor(globalThis, "navigator")).toEqual(NODE.navigator);
});

async function open(name: string, state: string, body = "", init = {}, head = "") {
  writeFileSync(join(site.root, name), `<html><head>${head}</head><body><wcs-state><script type="module">export default { ${state} };</script></wcs-state>${body}</body></html>`);
  return host.open(name, init);
}

describe("window にあって Node にない名前", () => {
  it("ページのコードは、ブラウザと同じく裸の名前で使える", async () => {
    await open("names.html", `
      log: [],
      use() {
        addEventListener("resize", () => { this.log = this.log.concat("resized"); }, { once: true });
        dispatchEvent(new Event("resize"));
        const own = new EventTarget(); let heard = false; own.addEventListener("x", () => { heard = true; }); own.dispatchEvent(new Event("x"));
        scrollTo(0, 0);
        return [heard, typeof matchMedia("(min-width: 1px)").matches, typeof innerWidth, navigator.onLine, document.body instanceof HTMLBodyElement, new KeyboardEvent("keydown", { key: "a" }).key, typeof XMLHttpRequest];
      }`);
    expect(await host.call("use")).toEqual({ result: [true, "boolean", "number", true, true, "a", "undefined"] });
    expect(host.read("log")).toEqual(["resized"]);
  });

  it("window の値は今のもので、書けば window に書く", async () => {
    await open("live.html", `get() { return [typeof name, name]; }, set(v) { name = v; return window.name; }`);
    expect(await host.call("set", ["tab-1"])).toEqual({ result: "tab-1" });
    expect(await host.call("get")).toEqual({ result: ["string", "tab-1"] });
    await host.call("set", [""]);
  });

  it("FormData はフォームを読み、Blob も受け取る", async () => {
    await open("form.html", `
      sent: null,
      send(event) { const data = new FormData(event.target); data.append("note", new Blob(["hi"], { type: "text/plain" }), "n.txt"); this.sent = [...data].map(([k, v]) => [k, typeof v === "string" ? v : v.name]); }`,
      `<form data-wcs="onsubmit#prevent: send"><input name="who" value="Ann"><input type="checkbox" name="ok" value="yes" checked><input type="file" name="photo"><button id="go">Go</button></form>`);
    await host.fire("#go", "click");
    expect(host.read("sent")).toEqual([["who", "Ann"], ["ok", "yes"], ["photo", ""], ["note", "n.txt"]]);
  });
});

describe("ダイアログ", () => {
  it("confirm() と prompt() は OK と答え、dom_fire の dialog で断れる。どれも console に出る", async () => {
    await open("dialogs.html", `
      n: 3, name: "",
      remove() { if (confirm("Delete it?")) this.n--; },
      rename() { const next = prompt("New name", "Ann"); if (next !== null) this.name = next; alert("Renamed"); }`,
      `<button id="remove" data-wcs="onclick: remove"></button><button id="rename" data-wcs="onclick: rename"></button>`);
    await host.fire("#remove", "click", { dialog: "dismiss" });
    expect(host.read("n")).toBe(3);
    await host.fire("#remove", "click");
    expect(host.read("n")).toBe(2);
    await host.fire("#rename", "click");
    expect(host.read("name")).toBe("Ann");
    await host.fire("#rename", "click", { dialog: "dismiss" });
    expect(host.takeConsole()).toEqual([
      { level: "info", text: `confirm("Delete it?") → Cancel` },
      { level: "info", text: `confirm("Delete it?") → OK` },
      { level: "info", text: `prompt("New name") → "Ann"` },
      { level: "info", text: `alert("Renamed")` },
      { level: "info", text: `prompt("New name") → Cancel` },
      { level: "info", text: `alert("Renamed")` },
    ]);
  });
});

describe("ページのアドレス", () => {
  const MOVES = `
    at: "",
    push(url) { history.pushState(null, "", url); }, replace(url) { history.replaceState(null, "", url); },
    back() { history.back(); }, leave(url) { location.href = url; },
    $connectedCallback() { window.addEventListener("popstate", () => { this.at = location.pathname; }); }`;

  it("<base href> のあるページはそこで、ないページは自分のパスで開く。url で選べる", async () => {
    expect((await open("plain.html", `n: 0`)).location).toBe("/plain.html");
    expect((await open("index.html", `n: 0`)).location).toBe("/");
    expect((await open("my index.html", `n: 0`)).location).toBe("/my%20index.html");
    const base = `<base href="/app/"><title>Shop</title>`;
    expect((await open("based.html", `n: 0`, "", {}, base)).location).toBe("/app/");
    expect(host.snapshot("title")).toBe("<title>Shop</title>");
    expect((await open("based.html", `n: 0`, "", { url: "items/3?tab=a#top" }, base)).location).toBe("/app/items/3?tab=a#top");
    expect((await open("based.html", `n: 0`, "", { url: "/other" }, base)).location).toBe("/other");
    expect(document.baseURI).toBe("http://localhost/app/");
    // よそのサイトの base は、アドレスにはならない
    expect((await open("cdn.html", `n: 0`, "", {}, `<base href="https://cdn.example.com/x/">`)).location).toBe("/cdn.html");
    await expect(host.open("plain.html", { url: "https://example.com/" })).rejects.toThrow(/"url" must be an address of the page's own site/);
    await expect(host.open("plain.html", { url: "http://" })).rejects.toThrow(/"url" must be an address/);
    // 断られても、開いていたページはそのまま
    expect(host.page).toBe("cdn.html");
  });

  it("<base href> の下の URL は、まずページのディレクトリのファイルを指す", async () => {
    mkdirSync(join(site.root, "nested/app"), { recursive: true });
    writeFileSync(join(site.root, "nested/app/state.js"), `export default { v: "beside" };`);
    writeFileSync(join(site.root, "nested/app/index.html"), `<html><head><base href="/"></head><body><wcs-state src="/state.js"></wcs-state></body></html>`);
    await host.open("nested/app/index.html", { url: "/deep/route" });
    expect(host.read("v")).toBe("beside");
    // そこになければ root から
    writeFileSync(join(site.root, "nested/app/index.html"), `<html><head><base href="/"></head><body><wcs-state src="/cart/state.js"></wcs-state></body></html>`);
    await host.open("nested/app/index.html");
    expect(host.read("total")).toBe(275);
  });

  it("ページ自身の移動は location、戻る・進むは go", async () => {
    await open("moves.html", MOVES);
    await expect(host.go(-1)).rejects.toThrow(`it has 0 back and 0 forward; got -1`);
    await host.call("push", ["/a?x=1"]);
    expect(host.takeWhereabouts()).toEqual({ location: "/a?x=1" });
    await host.call("push", ["/b"]);
    await host.call("replace", ["/c"]);
    expect(host.takeWhereabouts()).toEqual({ location: "/c" });
    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/a?x=1" });
    expect(host.read("at")).toBe("/a");
    await host.call("back");
    expect(host.takeWhereabouts()).toEqual({ location: "/moves.html" });
    // ページのコードも、前に開いていたページへは戻らない
    await host.call("back");
    expect(host.takeWhereabouts()).toEqual({});
    await host.go(2);
    expect(host.takeWhereabouts()).toEqual({ location: "/c" });
    await expect(host.go(1)).rejects.toThrow(`it has 2 back and 0 forward`);
    await expect(host.go(0)).rejects.toThrow(/"steps"/);
    await expect(host.go(0.5)).rejects.toThrow(/"steps"/);
    // 戻ってから進めば、その先は消える
    await host.go(-2);
    await host.call("push", ["/d"]);
    await expect(host.go(1)).rejects.toThrow(`it has 1 back and 0 forward`);
  });

  it("別のページを求めても、アドレスは元のまま。前の履歴は次のページに残らない", async () => {
    await open("moves.html", MOVES, `<a id="top" href="#top">t</a><a id="more" href="#more">m</a>`);
    await host.call("push", ["/here"]);
    host.takeWhereabouts();
    await host.call("leave", ["https://example.com/x?y=1"]);
    expect(host.takeWhereabouts()).toEqual({ leaves: "https://example.com/x?y=1" });
    expect(location.href).toBe("http://localhost/here");
    await host.fire("#top", "click");
    await host.fire("#more", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/here#more" });
    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/here#top" });

    await open("plain.html", `n: 0`);
    await expect(host.go(-1)).rejects.toThrow(`it has 0 back and 0 forward`);
    expect(host.takeWhereabouts()).toEqual({});
  });

  it("ページを開く前は、移動も戻る先もない", async () => {
    await expect(host.open("nope.html")).rejects.toThrow();
    await host.open("plain.html");
    expect(host.takeWhereabouts()).toEqual({});
  });
});

describe("自分のアドレスを求めるページ", () => {
  it("action のないフォーム、自分へのリンク、reload() は、読み込み直しとして leaves に出る", async () => {
    await open("again.html", `n: 0, stop() { this.n++; }, reload() { location.reload(); }, again() { history.go(0); }`,
      `<form id="post" method="post"><button>a</button></form><form id="get"><input value="unnamed"><button>b</button></form>
       <form id="kept" data-wcs="onsubmit#prevent: stop"><button>c</button></form><form id="dialog" method="dialog"><button>d</button></form>
       <a id="self" href="/again.html">s</a><a id="blank" href="/again.html" target="_blank">t</a><a id="frag" href="#x">f</a>`);
    for (const selector of ["#post button", "#get button", "#self"]) {
      await host.fire(selector, "click");
      expect(host.takeWhereabouts()).toEqual({ leaves: expect.stringMatching(/^\/again\.html/) });
    }
    for (const method of ["reload", "again"]) {
      await host.call(method);
      expect(host.takeWhereabouts()).toEqual({ leaves: "/again.html" });
    }
    for (const selector of ["#kept button", "#dialog button"]) {
      await host.fire(selector, "click");
      expect(host.takeWhereabouts()).toEqual({});
    }
    expect(host.read("n")).toBe(1);
    host.takeConsole();
    // 別の窓は開かず、そう言う
    await host.fire("#blank", "click");
    expect(host.takeWhereabouts()).toEqual({});
    expect(host.takeConsole()).toEqual([{ level: "info", text: `window.open("http://localhost/again.html") → nothing: this server has no other window` }]);
    // 手で作ったイベントは、ハンドラを動かすだけ
    await host.fire("#post", "submit");
    await host.fire("#self", "click", { detail: 1 });
    expect(host.takeWhereabouts()).toEqual({});
    await host.fire("#frag", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/again.html#x" });
  });

  it("stopPropagation だけのハンドラ、別の窓へのフォーム、なりえない URL のリンクも、正しく言う", async () => {
    await open("odd.html", `stop() {}`, `<form data-wcs="onsubmit#stop: stop" id="stopped" method="post"><button>a</button></form>
      <form id="pop" target="_blank" method="post"><button>b</button></form><a id="bad" href="http://">c</a>`);
    host.takeConsole();
    await host.fire("#stopped button", "click");
    expect(host.takeWhereabouts()).toEqual({ leaves: "/odd.html" });
    await host.fire("#pop button", "click");
    expect(host.takeWhereabouts()).toEqual({});
    expect(host.takeConsole()).toEqual([{ level: "info", text: `a form with target="_blank" → nothing: this server has no other window` }]);
    await host.fire("#bad", "click");
    expect(host.takeWhereabouts()).toEqual({});
  });

  it("location への代入は別のページを求めることで、次のページを壊さない", async () => {
    await open("assign.html", `bare() { location = "/a"; }, win() { window.location = "/b"; }, doc() { document.location = "/c"; }`);
    for (const [method, leaves] of [["bare", "/a"], ["win", "/b"], ["doc", "/c"]]) {
      await host.call(method);
      expect(host.takeWhereabouts()).toEqual({ leaves });
    }
    const opened = await open("after.html", `get path() { return new URL(location.href).pathname; }`);
    expect(opened.state).toEqual([{ key: "path", kind: "getter", type: "string", value: "/after.html" }]);
  });

  it("いまのアドレスを location や window.open、submit() で求めても、読み込み直しと言う", async () => {
    await open("same.html", `
      href() { location.href = location.href; }, assign() { location.assign(location.pathname); }, replace() { location.replace(location.href); },
      search() { location.search = location.search; }, self() { window.open(location.href, "_self"); }, submit() { document.querySelector("#f").submit(); },
      frag() { location.href = "#x"; }`, `<form id="f" method="post"><button id="dialog" formmethod="dialog">d</button><button id="blank" formtarget="_blank">b</button><button id="other" formaction="/elsewhere">o</button></form>
      <form id="g" method="post" target="_blank"><button id="here" formtarget="_self">h</button></form>`);
    for (const method of ["href", "assign", "replace", "search", "self", "submit"]) {
      await host.call(method);
      expect([method, host.takeWhereabouts()]).toEqual([method, { leaves: "/same.html" }]);
    }
    // 送信ボタン自身の属性が、フォームの属性より先
    for (const [selector, where] of [["#dialog", {}], ["#blank", {}], ["#other", { leaves: "/elsewhere" }], ["#here", { leaves: "/same.html" }]] as const) {
      await host.fire(selector, "click");
      expect([selector, host.takeWhereabouts()]).toEqual([selector, where]);
    }
    await host.call("frag");
    expect(host.takeWhereabouts()).toEqual({ location: "/same.html#x" });
  });

  it("navigate を取り消すページ: リンクはどこも求めず、戻るは利用者が触ったあとの一度だけ取り消せる", async () => {
    await open("guarded.html", `n: 0, guard() { navigation.addEventListener("navigate", (e) => { this.n++; e.preventDefault(); }); }, push() { history.pushState(null, "", "/two"); }`,
      `<a id="out" href="/elsewhere">o</a><p id="p">p</p>`);
    await host.call("push");
    await host.call("guard");
    host.takeWhereabouts();
    // 触る前は、ブラウザの戻るボタンを取り消せない
    expect(await host.go(-1)).toEqual({ location: "/guarded.html", back: 0, forward: 1 });
    expect(await host.go(1)).toEqual({ location: "/two", back: 1, forward: 0 });
    await host.fire("#out", "click");
    expect(host.takeWhereabouts()).toEqual({});
    expect(await host.go(-1)).toEqual({ location: "/two", back: 1, forward: 0 });
    expect(await host.go(-1)).toEqual({ location: "/guarded.html", back: 0, forward: 1 });
  });

  it("戻る・進むを続けるページも、待ち続けない", async () => {
    await open("restless.html", `go() { history.pushState(null, "", "/b"); addEventListener("popstate", () => { history.go(location.pathname === "/b" ? -1 : 1); }); history.back(); }`);
    expect(await host.call("go")).toEqual({ result: undefined });
    expect(host.page).toBe("restless.html");
  });

  it("一つの処理の中で動いた二つのフラグメントは、二つの履歴になる", async () => {
    await open("frags.html", `two() { location.hash = "a"; location.hash = "b"; }`);
    await host.call("two");
    expect(host.takeWhereabouts()).toEqual({ location: "/frags.html#b" });
    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/frags.html#a" });
    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/frags.html" });
  });

});

describe("保存されたもの", () => {
  it("開く前からあったものは変化ではなく、ページが書き、消したものが takeStored に出る", async () => {
    const stored = { local: { kept: "1", gone: "2", "cart.items": "[1]" }, session: { tab: "a" }, cookies: ["seen=1; path=/"] };
    await open("stored.html", `$connectedCallback() { localStorage.removeItem("gone"); sessionStorage.setItem("tab", "b"); }, buy() { localStorage.setItem("cart.items", "[1,2]"); localStorage.setItem("kept", "1"); }`, "", { stored });
    expect(host.takeStored()).toEqual([{ key: "gone", text: null }, { key: "tab", text: "b", session: true }]);
    await host.call("buy");
    expect(host.takeStored()).toEqual([{ key: "cart.items", text: "[1,2]" }]);
    expect(host.takeStored()).toEqual([]);
    expect(host.contents()).toEqual({ local: { kept: "1", "cart.items": "[1,2]" }, session: { tab: "b" }, cookies: ["seen=1; path=/"] });
  });

  it("cookie は、パスと期限ごと次のページへ渡せる形で出る", async () => {
    await open("cookies.html", `set(text) { document.cookie = text; return document.cookie; }`, "", { url: "/app/page" });
    const set = async (text: string) => { await host.call("set", [text]); return host.takeCookies(); };
    expect(await set("a=1")).toEqual(["a=1; path=/app"]);
    expect(await set("a=2; Path=/app")).toEqual(["a=2; path=/app"]);
    expect(await set("gone=1; max-age=0")).toBeUndefined();
    // パスを書いても書かなくても、同じ一つの cookie
    expect(document.cookie).toBe("a=2");
    const [, kept] = (await set("b=x=y; path=/; Max-Age=60; SameSite=Lax; Secure")) as string[];
    expect(kept).toMatch(/^b=x=y; path=\/; expires=.* GMT; samesite=Lax; secure$/);
    expect(Date.parse(/expires=([^;]*)/.exec(kept)![1]) - Date.now()).toBeGreaterThan(50_000);
    expect(await set("b=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT")).toEqual(["a=2; path=/app"]);
    expect(await set("a=; path=/app; max-age=-1")).toEqual([]);
    expect(host.contents().cookies).toEqual([]);
    // 自分のホスト名の domain は、書かないのと同じ
    await host.call("set", ["sid=1; domain=.LOCALHOST; path=/"]);
    expect(host.contents().cookies).toEqual(["sid=1; path=/"]);
    await host.call("set", ["sid=; max-age=0; path=/"]);
    expect(host.contents().cookies).toEqual([]);
    // HttpOnly は、ブラウザと同じくページのコードでは作れない
    host.takeConsole();
    expect(await host.call("set", ["sid=1; HttpOnly; path=/"])).toEqual({ result: "" });
    expect(host.contents().cookies).toEqual([]);
    expect(host.takeConsole()).toEqual([{ level: "info", text: 'document.cookie: "sid" is HttpOnly → not set: only a server can set such a cookie' }]);
  });
});
