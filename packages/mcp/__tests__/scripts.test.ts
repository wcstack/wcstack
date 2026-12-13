import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

  it("動かさないものは scriptsNotRun に出る。@wcstack を読み込むだけのもの、データ、コメントの中は出ない", async () => {
    const { scriptsNotRun } = await open(`<!-- <script src="/old.js"></script> --><script type="importmap">{"imports":{}}</script>
      <script type="module" src="https://esm.run/@wcstack/state/auto"></script>
      <script type="module">/* the router */ import "@wcstack/router/auto"; // and
        import "https://esm.run/wcstack@4.34.0/auto";</script>
      <script type="module" src="/js/app.js"></script><script defer src="/js/later.js"></script>
      <script src="https://cdn.example.com/lib.js"></script><script src="/nope.js"></script><script nomodule src="/old.js"></script><script></script>
      <title>"<script src='no.js'>"</title><script>document.head.appendChild(document.createElement("script")).src = "/added.js";</script>`,
      `${state("n: 0")}<script type="application/json">{}</script><script>document.querySelector("p").textContent = "set";</script>
      <script type="module">import "@wcstack/fetch/auto"; start();</script><p></p>`);
    expect(scriptsNotRun).toEqual([
      "/js/app.js", "/js/later.js", "https://cdn.example.com/lib.js", "/nope.js", "/added.js",
      `inline: document.querySelector("p").textContent = "set";`, `inline: import "@wcstack/fetch/auto"; start();`,
    ]);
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
    expect(scriptsNotRun).toEqual([expect.stringMatching(/^inline: \/{80}$/)]);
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
  interface Page { head?: string; body?: string; attributes?: string; after(): unknown }
  const pages = PAGES as Record<string, Page>;
  const recorded = JSON.parse(readFileSync(new URL("./fixtures/scripts/chromium.json", import.meta.url), "utf8")) as Record<string, { value: unknown; errors: string[] }>;

  // ("process" replaces Node's `process`, which the test runner talks through: in a thread, threads.test.ts)
  it.each(Object.keys(pages).filter((name) => name !== "process"))("%s", async (name) => {
    const { head = "", body = "", attributes = "", after } = pages[name];
    writeFileSync(join(site.root, `${name}.html`), `<!DOCTYPE html><html lang="en"><head>${head}</head><body${attributes}>${body}</body></html>`);
    Object.assign(globalThis, { start: 1, tick: () => new Promise((done) => { setTimeout(done, 50); }) });
    await host.open(`${name}.html`, { url: `/${name}` });
    const value: unknown = JSON.parse(JSON.stringify(await after()));
    const errors = host.takeConsole().filter(({ level }) => level === "error").map(({ text }) => text.replace(/^Uncaught exception in the page(?:'s <script>)?: /, ""));
    expect({ value, errors }).toEqual(recorded[name]);
  });
});
