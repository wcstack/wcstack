import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPageHost, type PageHost, type Visited } from "../src/host";
import { canHookModules } from "../src/modules";
// @ts-expect-error — plain JavaScript: the same pages run in a real browser (fixtures/scripts/record.mjs)
import { PAGES } from "./fixtures/scripts/pages.js";
import { copySite, reopeningHost, type Site } from "./site";

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  mkdirSync(join(site.root, "lang"));
  host = await reopeningHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

const open = (head: string, body: string, init: Visited = {}) => {
  writeFileSync(join(site.root, "lang/page.html"), `<!DOCTYPE html><html lang="en"><head>${head}</head><body>${body}</body></html>`);
  return host.open("lang/page.html", init);
};
const state = (body: string): string => `<wcs-state><script type="module">export default { ${body} };</script></wcs-state>`;
const texts = (): string[] => host.takeConsole().map(({ text }) => text);

/** The app's languages: the URL says which, and an address without one is sent to one with it. */
const LANGUAGE = `<script>
(function () {
  var head = location.pathname.split("/")[1];
  if (head !== "en" && head !== "ja") { location.replace("/en" + location.pathname); return; }
  document.documentElement.lang = head;
  var base = document.createElement("base");
  base.setAttribute("href", "/" + head + "/");
  document.head.appendChild(base);
})();
</script>`;
const ROUTER = `${state(`routeName: ""`)}<a id="about" href="about">about</a><wcs-router data-wcs="routeName: routeName"><template>
  <wcs-route path="/" name="home"><h1>Home</h1></wcs-route><wcs-route path="/about" name="about"><h1>About</h1></wcs-route>
</template></wcs-router><wcs-outlet></wcs-outlet>`;

describe("<head> のスクリプト", () => {
  it("本文より先に動き、言語と <base> を決める。ないアドレスからは、言語つきへ移ろうとする", async () => {
    expect((await open(LANGUAGE, ROUTER, { url: "/ja/" })).location).toBe("/ja/");
    expect(document.documentElement.lang).toBe("ja");
    expect(host.read("routeName")).toBe("home");
    await host.fire("#about", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/ja/about" });
    expect(host.read("routeName")).toBe("about");

    await open(LANGUAGE, `${state("n: 0")}<p>text</p>`, { url: "/orders?x=1" });
    expect(host.takeWhereabouts()).toEqual({ leaves: "/en/orders" });
  });

  it("ページが保存したもの、<meta>、<title>、currentScript が見える。書いた markup は <head> に入る", async () => {
    await open(`<title>Shop</title><meta name="api" content="/v2">
      <script data-app="a1">
        var fromVar = document.currentScript.dataset.app;
        window.fromWindow = [document.title, document.querySelector("meta[name=api]").content, document.readyState, localStorage.getItem("theme")];
        function fromFunction() { return fromWindow.length; }
        document.title = "Shop 2";
        document.write('<meta name="written" content="yes">');
      </script>`,
      state(`get all() { return [window.fromVar, fromVar, fromWindow, window.fromFunction(), document.title, document.querySelector("meta[name=written]").content, document.currentScript]; }`),
      { stored: { local: { theme: "dark" }, session: {}, cookies: [] } });
    expect(host.read("all")).toEqual(["a1", "a1", ["Shop", "/v2", "loading", "dark"], 4, "Shop 2", "yes", null]);
    expect(texts()).toEqual([]);
  });

  it("src のファイルも動く。投げても、文法が誤りでも、次とページは動く", async () => {
    writeFileSync(join(site.root, "lang/first.js"), `window.order = ["first"]; throw new TypeError("broken");`);
    writeFileSync(join(site.root, "second.js"), `order.push("second");`);
    await open(`<script src="first.js"></script><script>order.push(</script><script type="text/javascript" src="/second.js"></script>`, state("get all() { return window.order; }"));
    expect(host.read("all")).toEqual(["first", "second"]);
    expect(texts()).toEqual([
      `Uncaught exception in the page's <script src="first.js">: broken`,
      expect.stringMatching(/^Uncaught exception in the page's <script>: /),
    ]);
  });

  it.skipIf(!canHookModules)("import() は、サイトのモジュールを読む。state が読むものと同じ一つ", async () => {
    writeFileSync(join(site.root, "shared.js"), `export const shared = { hits: 0 };`);
    writeFileSync(join(site.root, "lang/app.js"), `import { shared } from "/shared.js"; export default { get hits() { return shared.hits; } };`);
    await open(`<script>window.loading = import("/shared.js").then(function (m) { m.shared.hits = 7; });</script>`, `<wcs-state src="./app.js"></wcs-state>`);
    await (window as unknown as { loading: Promise<void> }).loading;
    expect(host.read("hits")).toBe(7);
  });

  it("動かせないものは、理由とともに scriptsNotRun に出る。@wcstack を読み込むだけのもの、データ、コメントの中は出ない", async () => {
    const { scriptsNotRun } = await open(`<!-- <script src="/old.js"></script> --><script type="importmap">{"imports":{}}</script>
      <script type="module" src="https://esm.run/@wcstack/state/auto"></script><script type="module" src="https://esm.run/@wcstack/websocket@4/auto"></script>
      <script src="https://cdn.example.com/lib.js"></script><script src="/nope.js"></script><script nomodule src="/old.js"></script><script></script>
      <script src="http://localhost/..%2foutside.js"></script><script src="http://[">1</script>
      <title>"<script src='no.js'>"</title><script>document.head.appendChild(document.createElement("script")).src = "/added.js";</script>`,
      `${state("n: 0")}<script type="application/json">{}</script><script>document.querySelector("p")</script><script type="module" src="/js/late.js"></script>`);
    const none = (path: string): string => `${path} — there is no file "${path}" under the directory this server reads pages from`;
    expect(scriptsNotRun).toEqual([
      "https://cdn.example.com/lib.js — there is no network here", none("/nope.js"),
      "http://localhost/..%2foutside.js — it is outside the directory this server reads pages from", "http://[ — its src is no address",
      none("/added.js"), none("/js/late.js"),
    ]);
  });
});

describe.skipIf(!canHookModules)("モジュール", () => {
  it("手元にないものを import するモジュールは動かず、何がないかを言う。ほかは動く", async () => {
    writeFileSync(join(site.root, "view.tsx"), "export default <p/>;");
    const { scriptsNotRun } = await open("", `${state("n: 0")}<script type="module">import "https://cdn.example.com/a.js";</script><script type="module">import { x } from "vue";</script>
      <script type="module">import "/gone.js";</script><script type="module">import "/view.tsx";</script><script type="module">import { signal } from "https://esm.run/@wcstack/signals";</script>
      <script type="module">import "../../../out.js";</script><script type="module">import "node:fs";</script><script type="module">document.title = "ran";</script>`);
    expect(scriptsNotRun).toEqual([
      `inline: import "https://cdn.example.com/a.js"; — The page imports "https://cdn.example.com/a.js": there is no network here, and only @wcstack packages are at hand without it.`,
      expect.stringMatching(/^inline: import \{ x \} from "vue"; — Cannot find package 'vue' imported from [^?]+page\.html$/),
      `inline: import "/gone.js"; — The page imports "/gone.js": there is no file "/gone.js" under the directory this server reads pages from.`,
      expect.stringMatching(/^inline: import "\/view\.tsx"; — Unknown file extension "\.tsx" for .*view\.tsx: it needs a build, and none is run here$/),
      `inline: import { signal } from "https://esm.run/@wcstack/signals"; — The page imports "https://esm.run/@wcstack/signals": this server has no such package at hand.`,
      `inline: import "../../../out.js"; — The page imports "../../../out.js": there is no file "/out.js" under the directory this server reads pages from.`,
      `inline: import "node:fs"; — The page imports "node:fs", a module of Node's: a browser has none.`,
    ]);
    expect(document.title).toBe("ran");
    expect(texts()).toEqual([]);
  });

  it("ページの要素は、ページのモジュールが定義する。/auto は要素を定義し、手元にないパッケージのものは何もしない", async () => {
    const { undefinedElements, scriptsNotRun, missingScripts } = await open("", `${state(`label: "a", picked: ""`)}
      <my-label data-wcs="label: label; picked: picked"></my-label><wcs-ws></wcs-ws><wcs-timer></wcs-timer>
      <script type="module">
        import "https://esm.run/@wcstack/state/auto"; import "https://esm.run/@wcstack/websocket/auto"; import "https://esm.run/@wcstack/timer/auto";
        window.seenTimer = customElements.get("wcs-timer") !== undefined;
        customElements.define("my-label", class extends HTMLElement {
          static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "picked", event: "picked" }], inputs: [{ name: "label" }] };
          set label(text) { this.textContent = "<" + text + ">"; }
          connectedCallback() { this.addEventListener("click", () => { this.picked = "yes"; this.dispatchEvent(new CustomEvent("picked", { detail: "yes" })); }); }
        });
      </script>`);
    expect({ undefinedElements, scriptsNotRun, missingScripts }).toEqual({ undefinedElements: ["wcs-ws"], scriptsNotRun: [], missingScripts: [] });
    expect((window as unknown as { seenTimer: boolean }).seenTimer).toBe(true);
    expect(host.snapshot("my-label")).toContain("&lt;a&gt;");
    await host.fire("my-label", "click");
    expect(host.read("picked")).toBe("yes");
    expect(texts()).toEqual([]);
  });

  it("名前だけで import したパッケージは、まとめて一度言う", async () => {
    await open("", `${state("n: 0")}<script type="module">import "@wcstack/state/auto"; import "@wcstack/fetch/auto"; import { defineState } from "@wcstack/state/define"; window.made = defineState({ a: 1 }).a;</script>`);
    expect((window as unknown as { made: number }).made).toBe(1);
    expect(texts()).toEqual([`The page imports "@wcstack/state/auto", "@wcstack/fetch/auto", "@wcstack/state/define" by name, which no import map of the page gives: it works here, and in a browser only after a bundler.`]);
  });

  it("スタイルシートの import は、そう頼めばシートになり、バンドラの書き方なら何もしないで、そう言う", async () => {
    writeFileSync(join(site.root, "style.css"), "p { color: red; }");
    await open("", `${state("n: 0")}<script type="module">import sheet from "/style.css" with { type: "css" }; window.rules = sheet.cssRules[0].cssText; document.adoptedStyleSheets = [sheet];</script>`);
    expect((window as unknown as { rules: string }).rules).toContain("red");
    expect(texts()).toEqual([]);
    await open("", `${state("n: 0")}<script type="module">import "/style.css"; window.afterStyle = true;</script>`);
    expect((window as unknown as { afterStyle: boolean }).afterStyle).toBe(true);
    expect(texts()).toEqual([`The page imports "/style.css", a style sheet: in a browser that takes a bundler. Nothing is styled here.`]);
  });

  it("最上位で要求の答えを待つモジュールがあっても、ページは開く。答えれば続きが動く", async () => {
    await open("", `${state("n: 1")}<script type="module">window.name1 = "before"; window.name1 = (await (await fetch("/api/name")).json()).name;</script><script type="module">window.name2 = window.name1;</script>`);
    const { name1, name2 } = window as unknown as Record<string, string>;
    expect([name1, name2, host.read("n")]).toEqual(["before", "before", 1]);
    const [{ id, url }] = host.takeRequests();
    expect(url).toBe("/api/name");
    await host.respond(id, { body: { name: "Mug" } });
    expect((window as unknown as Record<string, string>).name1).toBe("Mug");
  });

  it("読み込めても途中で失敗した import は、ページの誤り", async () => {
    const { scriptsNotRun } = await open("", `${state("n: 0")}<script type="module">window.reached1 = true; await import("/not-there.js");</script>`);
    expect(scriptsNotRun).toEqual([]);
    expect(texts()).toEqual([expect.stringMatching(/^Uncaught exception in the page's <script type="module">: .*there is no file "\/not-there\.js"/)]);
  });
});

describe("<wcs-state> とページのスクリプトの順", () => {
  /** 状態がもうあるか。 */
  const LOOK = `function look() { const e = document.querySelector("wcs-state"); if (typeof e.createState !== "function") return "not defined"; let n = "no state"; try { e.createState("readonly", (s) => { n = s.n; }); } catch {} return n; }`;
  const SEEN = `<script>var when = []; ${LOOK} document.addEventListener("DOMContentLoaded", function () { when.push("DOMContentLoaded " + look()); }); window.addEventListener("load", function () { when.push("load " + look()); });</script>`;
  const AUTO = `<script type="module" src="https://esm.run/@wcstack/state/auto"></script>`;
  const when = (): string[] => (globalThis as unknown as { when: string[] }).when;

  it.skipIf(!canHookModules)("<body> のスクリプトの時点では未定義、モジュールと load の時点では状態がまだない(Chromium と同じ)", async () => {
    await open(SEEN + AUTO, `${state("n: 1")}<script>when.push("body " + look());</script><script type="module">when.push("module " + look());</script>`);
    expect(when()).toEqual(["body not defined", "module no state", "DOMContentLoaded no state", "load no state"]);
    expect(host.read("n")).toBe(1);
    writeFileSync(join(site.root, "lang/n.js"), "export default { n: 2 };");
    await open(SEEN + AUTO, `<wcs-state src="./n.js"></wcs-state><script type="module">when.push("module " + look());</script>`);
    expect(when()).toEqual(["module no state", "DOMContentLoaded no state", "load no state"]);
    expect(host.read("n")).toBe(2);
    // json= は、定義されればすぐにある
    await open(SEEN + AUTO, `<wcs-state json='{"n":3}'></wcs-state><script type="module">when.push("module " + look());</script>`);
    expect(when()).toEqual(["module 3", "DOMContentLoaded 3", "load 3"]);
  });

  it.skipIf(!canHookModules)("setInitialState() は、モジュールからなら効き、<body> のスクリプトからは関数ではない。状態のないページも開き、そう言う", async () => {
    await open(AUTO, `<wcs-state></wcs-state><p data-wcs="textContent: n"></p><script type="module">document.querySelector("wcs-state").setInitialState({ n: 5 });</script>`);
    expect(host.snapshot("p")).toContain(">5<");
    expect(texts()).toEqual([]);
    const { state: none } = await open(AUTO, `<wcs-state></wcs-state><p data-wcs="textContent: n"></p><script>document.querySelector("wcs-state").setInitialState({ n: 5 });</script>`);
    expect(none).toBeNull();
    expect(texts()).toEqual([
      "Uncaught exception in the page's <script>: document.querySelector(...).setInitialState is not a function",
      expect.stringMatching(/^<wcs-state> has no state: .* waits for setInitialState\(\)/),
    ]);
    expect(() => host.read("n")).toThrow(/waits for the answer to a request \("requests"\) or for setInitialState\(\)/);
  });

  it.skipIf(!canHookModules)("インラインの状態は、ブラウザと同じく、ページのスクリプトとしても一度動く", async () => {
    await open(AUTO, `<wcs-state><script type="module">globalThis.runs = (globalThis.runs ?? 0) + 1; export default { get n() { return globalThis.runs; } };</script></wcs-state>`);
    expect(host.read("n")).toBe(2);
    delete (globalThis as { runs?: number }).runs;
    // 誤りは、エンジンが一度だけ言う
    await expect(open(AUTO, `<wcs-state><script type="module">nothing(); export default { n: 1 };</script></wcs-state>`)).rejects.toThrow(/nothing is not defined/);
    expect(texts().filter((text) => text.includes("nothing is not defined")).length).toBeLessThanOrEqual(1);
  });

  it("ページが言語を決めてから、状態が使う。ページのモジュールが bootstrapState() を呼んでも", async () => {
    await open(`<script>document.documentElement.lang = "de";</script>`, `${state("n: 1234.5")}<p data-wcs="textContent: n|locale"></p><script type="module">import { bootstrapState } from "https://esm.run/@wcstack/state"; bootstrapState();</script>`);
    expect(host.snapshot("p")).toContain("1.234,5");
  });
});

describe("ここでは動き、ブラウザでは動かないもの", () => {
  const STATE = `<wcs-state json='{"n":1}'></wcs-state><p data-wcs="textContent: n"></p>`;

  it("要素を定義するスクリプトがページになければ、missingScripts に出る。state 自身も", async () => {
    const missing = async (head: string, body = STATE): Promise<readonly string[]> => (await open(head, body)).missingScripts;
    expect(await missing("")).toEqual(["@wcstack/state"]);
    expect(await missing(`<script type="module" src="https://esm.run/@wcstack/state/auto"></script>`)).toEqual([]);
    expect(await missing(`<script type="module" src="https://esm.run/wcstack/auto"></script>`, `${STATE}<wcs-fetch></wcs-fetch><wcs-timer></wcs-timer>`)).toEqual(["@wcstack/timer"]);
    // 動かなかったスクリプトが定義するはずかもしれないなら、ページのどこにも名前のないものだけ
    expect(await missing(`<script src="https://cdn.example.com/app.js"></script>`)).toEqual([]);
    expect(await missing(`<script src="https://cdn.example.com/app.js"></script><script type="module" src="https://esm.run/@wcstack/state/auto"></script>`, `${STATE}<wcs-timer></wcs-timer>`)).toEqual(["@wcstack/timer"]);
    texts();
  });

  it.skipIf(!canHookModules)("/auto のない import、呼ばない bootstrapState、実行されない import は、定義ではない", async () => {
    for (const code of [`import "https://esm.run/@wcstack/state";`, `import { bootstrapState } from "https://esm.run/@wcstack/state";`, `if (false) import("https://esm.run/@wcstack/state/auto");`, `// "@wcstack/state/auto"`]) {
      expect((await open("", `${STATE}<script type="module">${code}</script>`)).missingScripts, code).toEqual(["@wcstack/state"]);
    }
    expect((await open("", `${STATE}<script type="module">import { bootstrapState } from "https://esm.run/@wcstack/state"; bootstrapState();</script>`)).missingScripts).toEqual([]);
    texts();
  });

  it.skipIf(!canHookModules)("ページの横のパッケージと TypeScript は動き、ブラウザではそうでないと言う", async () => {
    mkdirSync(join(site.root, "node_modules/beside"), { recursive: true });
    writeFileSync(join(site.root, "node_modules/beside/package.json"), `{"type":"module","exports":"./index.js"}`);
    writeFileSync(join(site.root, "node_modules/beside/index.js"), "export const n = 3;");
    writeFileSync(join(site.root, "typed.ts"), `import { n } from "beside"; const m: number = n; (window as any).typed = m;`);
    await open("", `${STATE}<script type="module" src="/typed.ts"></script>`);
    expect((window as unknown as { typed: number }).typed).toBe(3);
    expect(texts()).toEqual([
      `"/typed.ts" is TypeScript: it runs here as it is, and in a browser only after a build.`,
      `The page imports "beside" by name, which no import map of the page gives: it works here, and in a browser only after a bundler.`,
    ]);
  });

  it("開いた後に足されて動かないスクリプトは、console に出る", async () => {
    const { scriptsNotRun } = await open("", `${STATE}<button onclick="document.head.append(Object.assign(document.createElement('script'), { src: 'https://cdn.example.com/chart.js', onerror() { document.title = 'no chart'; } }))">b</button>`);
    expect(scriptsNotRun).toEqual([]);
    texts();
    await host.fire("button", "click");
    expect(texts()).toEqual([`The page's <script src="https://cdn.example.com/chart.js"> did not run: there is no network here`]);
    expect(document.title).toBe("no chart");
  });

  it("状態を待つボリュームがあっても、ページは開く。どれが待っているかを言う", async () => {
    const started = Date.now();
    await open("", `${STATE}<wcs-state mount="cart"></wcs-state>`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(host.read("n")).toBe(1);
    expect(texts()).toEqual([expect.stringMatching(/^<wcs-state mount="cart"> has no state: /)]);
  });

  it("深い所に要素の多いページも、すぐ読める", async () => {
    const rows = Array.from({ length: 4000 }, (_, i) => `<x-row id="r${i}"><i>${i}</i></x-row>`).join("");
    const timeAt = async (depth: number): Promise<number> => {
      const started = Date.now();
      await open("", `${STATE}${"<div>".repeat(depth)}${rows}<script>window.rows = document.querySelectorAll("x-row").length;</script>${"</div>".repeat(depth)}`);
      expect((window as unknown as { rows: number }).rows).toBe(4000);
      return Date.now() - started;
    };
    // (浅いページとの比で見る: かかる時間そのものは、動かす機械による。段ごとに数え直すと、桁が変わる)
    const shallow = await timeAt(1);
    expect(await timeAt(150)).toBeLessThan(shallow * 5 + 1000);
  }, 60_000);

  it("閉じた Shadow root の中の要素も昇格し、宣言的な Shadow root は、先に定義された要素でも残る", async () => {
    await open(`<script>customElements.define("d-host", class extends HTMLElement {});</script>`, `${STATE}<d-host id="d"><template shadowrootmode="open"><b>in</b></template></d-host><div id="c"></div><script>
      window.keptRoot = document.getElementById("c").attachShadow({ mode: "closed" }); keptRoot.innerHTML = "<c-in></c-in>"; customElements.define("c-in", class extends HTMLElement { connectedCallback() { this.textContent = "made"; } });</script>`);
    expect((window as unknown as { keptRoot: ShadowRoot }).keptRoot.innerHTML).toBe("<c-in>made</c-in>");
    expect(document.getElementById("d")!.shadowRoot!.innerHTML).toBe("<b>in</b>");
  });
});

describe("Shadow root の中", () => {
  const DIAL = `<script>customElements.define("my-dial", class extends HTMLElement {
    static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: "dial" }], inputs: [{ name: "value" }] };
    static formAssociated = true; #internals = this.attachInternals(); #value = 0;
    constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<style>b{}</style><button part='plus'>+</button><input part='number'><my-mark></my-mark>";
      this.shadowRoot.querySelector("button").addEventListener("click", () => { this.value++; this.dispatchEvent(new CustomEvent("dial", { detail: this.value })); });
      this.shadowRoot.querySelector("input").addEventListener("input", (e) => { this.value = Number(e.target.value); this.dispatchEvent(new CustomEvent("dial", { detail: this.value })); }); }
    get value() { return this.#value; }
    set value(v) { this.#value = v; this.#internals.setFormValue(String(v)); this.shadowRoot.querySelector("input").value = v; }
  }); customElements.define("my-mark", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<i>deep</i>"; } });</script>`;

  it(">>> で中に届く。部品が持つ値と、中があることは、外からの答えに出る", async () => {
    await open(DIAL, `${state("n: 2")}<form oninput="this.dataset.heard = event.target.localName"><my-dial id="d" data-wcs="value: n">x</my-dial></form>`);
    expect(host.snapshot("#d")).toBe(`<my-dial id="d" data-wcs="value: n" value="2"><!--shadow root: "my-dial >>>"-->x</my-dial>`);
    expect(host.snapshot()).toContain(`<!--shadow root: "my-dial >>>"-->`);
    expect(host.snapshot("my-dial >>>")).toBe(`<button part="plus">+</button><input part="number" value="2"><my-mark><!--shadow root: "my-mark >>>"--></my-mark>`);
    expect(host.snapshot("#d >>> input")).toBe(`<input part="number" value="2">`);
    // コンマで並べられる。属性の中や :is() の中のコンマは、区切りではない
    expect(host.snapshot(`#d >>> input, #d >>> button[part="plus"], #none >>> i`)).toBe(`<input part="number" value="2">\n<button part="plus">+</button>`);
    expect(host.snapshot(`#d >>> :is(input, button), [data-x="a,b"] >>> i`)).toBe(`<button part="plus">+</button>\n<input part="number" value="2">`);
    expect(host.snapshot("#d >>> my-mark >>>")).toBe("<i>deep</i>");
    await host.fire("#d >>> [part=plus]", "click");
    expect(host.read("n")).toBe(3);
    // 打った文字の input は、Shadow root の外でも聞こえる
    await host.fire("#d >>> input", "input", { value: "7" });
    expect(host.read("n")).toBe(7);
    expect(document.querySelector("form")!.dataset.heard).toBe("my-dial");
    expect(texts()).toEqual([]);
  });

  it("見つからないものが Shadow root の中にあれば、書き方を言う", async () => {
    await open(DIAL, `${state("n: 2")}<my-dial id="d" data-wcs="value: n"></my-dial>`);
    await expect(host.fire("#d [part=plus]", "click")).rejects.toThrow(`No element on the page matches "#d [part=plus]". One is in a shadow root: "#d >>> [part=plus]".`);
    expect(() => host.snapshot("[part=plus]")).toThrow(`One is in a shadow root: "my-dial >>> [part=plus]".`);
    expect(() => host.snapshot("#d > .none")).toThrow(/^No element on the page matches "#d > \.none"\.$/);
    expect(() => host.snapshot("p >>>")).toThrow(`No element that "p" matches has an open shadow root.`);
    expect(() => host.snapshot("#d >>> [")).toThrow(/is not a selector this host can run/);
  });
});

describe("要素とウィンドウ", () => {
  it("new Option()", async () => {
    await open("", `${state("n: 0")}<select><option>a</option></select><script>document.querySelector("select").append(new Option("Bee", "b", true, true), new Option("c"));</script>`);
    const { options } = document.querySelector("select")!;
    expect(options).toBe(document.querySelector("select")!.options);
    options[options.length] = new Option("more", "m");
    expect([options.length, options[3].value, [...options].length, options.namedItem("none")]).toEqual([4, "m", 4, null]);
    (options as unknown as Record<number, null>)[3] = null;
    options[0] = new Option("a");
    expect(document.querySelector("select")!.value).toBe("b");
    expect(host.snapshot("select")).toBe(`<select><option>a</option><option value="b" selected="">Bee</option><option>c</option></select>`);
  });

  it("フォームに加わる要素(attachInternals)の値が、フォームと一緒に送られる", async () => {
    await open("", `${state(`sent: "", save(event) { this.sent = JSON.stringify([...new FormData(event.target)]); }`)}
      <form data-wcs="onsubmit#prevent: save"><label for="c">n</label><my-count id="c" name="count"></my-count><my-count name="off" disabled></my-count><input name="q" value="tea"><button>go</button></form>
      <script>customElements.define("my-count", class extends HTMLElement {
        static formAssociated = true;
        constructor() { super(); this.internals = this.attachInternals(); this.internals.setFormValue("3"); this.internals.states.add("ready"); }
      });</script>`);
    await host.fire("button", "click");
    expect(host.read("sent")).toBe(JSON.stringify([["q", "tea"], ["count", "3"]]));
    const element = document.querySelector("my-count") as unknown as { internals: { form: Element; labels: Element[]; validity: { valid: boolean }; validationMessage: string; willValidate: boolean; shadowRoot: null; states: Set<string>; setValidity(flags: object, message?: string): void; checkValidity(): boolean; reportValidity(): boolean }; attachInternals(): void };
    const { internals } = element;
    expect([internals.form.localName, internals.labels.length, internals.willValidate, internals.shadowRoot, internals.states.has("ready"), internals.checkValidity()]).toEqual(["form", 1, true, null, true, true]);
    internals.setValidity({ valueMissing: true }, "needed");
    expect([internals.validity.valid, internals.validationMessage, internals.reportValidity()]).toEqual([false, "needed", false]);
    expect(() => internals.setValidity({ valueMissing: true })).toThrow(TypeError);
    expect(() => element.attachInternals()).toThrow(/already attached/);
    expect(() => (document.querySelector("form") as unknown as typeof element).attachInternals()).toThrow(/non-custom/);
    expect(texts()).toEqual([]);
  });

  it("WebSocket は、つながらずに閉じる。どこへつなごうとしたかが console に出る", async () => {
    await open("", `${state("n: 0")}<script>window.socketSaid = []; var socket = new WebSocket("/live"); socket.onerror = function () { socketSaid.push("error"); }; socket.addEventListener("close", function (e) { socketSaid.push("close " + e.code + " " + e.wasClean); });
      try { socket.send("x"); } catch (error) { socketSaid.push(error.name); } try { new WebSocket("ftp://x/"); } catch (error) { socketSaid.push(error.name); }</script>`);
    await new Promise((done) => { setTimeout(done, 20); });
    expect((window as unknown as { socketSaid: string[] }).socketSaid).toEqual(["InvalidStateError", "SyntaxError", "error", "close 1006 false"]);
    expect(texts()).toEqual([`new WebSocket("ws://localhost/live") → no connection: there is no network here`]);
  });

  it("ページを開いた後に足したスクリプトも動く", async () => {
    writeFileSync(join(site.root, "chart.js"), "window.chart = 1;");
    await open("", `${state(`n: 0, load() { const s = document.createElement("script"); s.src = "/chart.js"; s.onload = () => { this.n = window.chart; }; document.head.append(s); }`)}<button data-wcs="onclick: load">b</button>`);
    await host.fire("button", "click");
    expect((window as unknown as { chart: number }).chart).toBe(1);
    expect(texts()).toEqual([]);
  });
});

describe("レビューで見つかったもの", () => {
  it("長い区切り線のコメントや、; のない import が並ぶモジュールでも、すぐ開く", async () => {
    const imports = Array.from({ length: 30 }, (_, i) => `import "@wcstack/state/auto" // https://example.com/${i}`).join("\n");
    const started = Date.now();
    const { scriptsNotRun } = await open("", `${state("n: 0")}<script type="module">
${"/".repeat(5000)}
${imports}
document.title = "x";</script><script type="module">/${"*".repeat(5000)}/ ${imports}</script>`);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(scriptsNotRun).toEqual([]);
    texts();
  });

  it.skipIf(!canHookModules)("<head> の import() も、ページの import map に従う", async () => {
    writeFileSync(join(site.root, "mapped.js"), `export const name = "mapped";`);
    await open(`<script type="importmap">{"imports":{"lib":"/mapped.js"}}</script><script>window.loading = import("lib").then(function (m) { return m.name; });</script>`, state("n: 0"));
    expect(await (window as unknown as { loading: Promise<string> }).loading).toBe("mapped");
  });

  it("開けなかったページが別のアドレスを求めていれば、leaves で分かる", async () => {
    writeFileSync(join(site.root, "lang/lost.html"), `<html><head><script>if (location.pathname === "/") location.replace("/en/");</script></head><body><wcs-state src="./missing.js"></wcs-state></body></html>`);
    const own = await createPageHost({ root: site.root, stderr: () => undefined }).catch(() => null);
    expect(own).toBeNull(); // (一つのスレッドに、ホストは一つ)
    await host.close();
    const alone = await createPageHost({ root: site.root, stderr: () => undefined });
    await expect(alone.open("lang/lost.html", { url: "/" })).rejects.toThrow(/missing\.js/);
    expect(alone.takeWhereabouts()).toEqual({ leaves: "/en/" });
    expect(alone.takeWhereabouts()).toEqual({});
    await alone.close();
    host = await reopeningHost({ root: site.root, stderr: () => undefined });
  });

  it("リスナーが投げたものは、一度だけ console に出る。window.console に書いたものも", async () => {
    await open("", `${state("boom() { throw new Error('from the state'); }")}<button id="own">a</button><button id="bound" data-wcs="onclick: boom">b</button>`);
    texts();
    document.querySelector("#own")!.addEventListener("click", () => { throw new TypeError("from a listener"); });
    await host.fire("#own", "click");
    expect(texts()).toEqual(["Uncaught exception in the page: from a listener"]);
    await host.fire("#bound", "click");
    expect(texts().filter((text) => text.includes("from the state"))).toHaveLength(1);
    (window as unknown as { console: Console }).console.warn("by the window");
    expect(texts()).toEqual(["by the window"]);
  });

  it("フォームを送ってからアドレスを変えれば、行き先はアドレスのほう。mailto: では、どこへも行かない", async () => {
    await open("", `${state("n: 0")}<form id="f" method="post" action="/save"></form><form id="g" action="/find"></form><a id="m" href="mailto:a@example.com">m</a>`);
    const { f, g } = { f: document.querySelector<HTMLFormElement>("#f")!, g: document.querySelector<HTMLFormElement>("#g")! };
    f.submit();
    location.href = "/next";
    await host.fire("#f", "nothing");
    expect(host.takeWhereabouts()).toEqual({ leaves: "/next" });
    f.submit();
    g.submit();
    await host.fire("#f", "nothing");
    expect(host.takeWhereabouts()).toEqual({ leaves: "/find" });
    texts();
    await host.fire("#m", "click");
    expect(host.takeWhereabouts()).toEqual({});
    expect(texts()).toEqual([`"mailto:a@example.com" → nothing: a browser hands it to another program, and the page stays`]);
  });
});

describe("ページ自身のスクリプトは、Chromium の記録と同じことをする", () => {
  interface Page { head?: string; body?: string; attributes?: string; files?: Record<string, string>; document?: string; after(): unknown }
  const pages = PAGES as Record<string, Page>;
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/scripts/chromium.json", import.meta.url), "utf8")) as Record<string, { value: unknown; errors: string[] }>;

  // (two run in a thread, threads.test.ts: a promise nobody catches is the runner's to hear of here, and
  // `process` in this file is Node's own — its environment must not come into a test's output)
  const IN_A_THREAD = ["process", "rejections"];
  it.each(Object.keys(pages).filter((name) => !IN_A_THREAD.includes(name)))("%s", async (name) => {
    const { head = "", body = "", attributes = "", files = {}, document: whole, after } = pages[name];
    for (const [file, code] of Object.entries(files)) {
      mkdirSync(dirname(join(site.root, file)), { recursive: true });
      writeFileSync(join(site.root, file), code);
    }
    writeFileSync(join(site.root, `${name}.html`), whole ?? `<!DOCTYPE html><html lang="en"><head>${head}</head><body${attributes}>${body}</body></html>`);
    Object.assign(globalThis, { start: 1, tick: () => new Promise((done) => { setTimeout(done, 50); }) });
    await host.open(`${name}.html`, { url: `/${name}` });
    const value: unknown = JSON.parse(JSON.stringify(await after()));
    const errors = host.takeConsole().filter(({ level }) => level === "error").flatMap(({ text, count = 1 }) => Array.from({ length: count }, () => text)).map((text) => text.replace(/^Uncaught exception in the page(?:'s <script[^>]*>)?: /, ""));
    // (the parser's own wording for what createElement() says of an element)
    const plain = (texts: string[]): string[] => texts.map((text) => text.replace(/^Failed to execute '\w+' on '\w+': /, ""));
    expect({ value, errors: plain(errors) }).toEqual({ value: recorded[name].value, errors: plain(recorded[name].errors) });
  });
});
