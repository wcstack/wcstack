import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PageHost, Visited } from "../src/host";
import { canHookModules } from "../src/modules";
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

  it("readyState とその出来事は、読み込みの順に来る", async () => {
    await open(`<script>
      var seen = [document.readyState];
      document.addEventListener("readystatechange", function () { seen.push(document.readyState + " body=" + document.body.childElementCount); });
      document.addEventListener("DOMContentLoaded", function () { seen.push("DOMContentLoaded " + !!document.querySelector("#late")); });
      window.addEventListener("DOMContentLoaded", function () { seen.push("window too"); });
      window.addEventListener("load", function () { seen.push("load"); });
    </script>`, `${state("get all() { return window.seen; }")}<p id="late"></p>`);
    expect(host.read("all")).toEqual(["loading", "interactive body=0", "DOMContentLoaded true", "window too", "complete body=2", "load"]);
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
      <title>"<script src='no.js'>"</title>`,
      `${state("n: 0")}<script type="application/json">{}</script><script>document.querySelector("p").textContent = "set";</script>
      <script type="module">import "@wcstack/fetch/auto"; start();</script><p></p>`);
    expect(scriptsNotRun).toEqual([
      "/js/app.js", "/js/later.js", "https://cdn.example.com/lib.js", "/nope.js",
      `inline: document.querySelector("p").textContent = "set";`, `inline: import "@wcstack/fetch/auto"; start();`,
    ]);
  });
});
