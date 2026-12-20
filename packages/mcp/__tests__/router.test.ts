import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPageHost, type PageHost, type Visited } from "../src/host";
import { canHookModules } from "../src/modules";
import { copySite, reopeningHost, type Site } from "./site";

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  mkdirSync(join(site.root, "shop"), { recursive: true });
  host = await reopeningHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

const PACKAGES = ["state", "router", "fetch", "storage"].map((name) => `<script type="module" src="https://esm.run/@wcstack/${name}/auto"></script>`).join("");

const SHOP = `<!DOCTYPE html><html><head><base href="/"><title>Shop</title>${PACKAGES}</head><body>
<nav><wcs-link to="/">Home</wcs-link> <wcs-link to="/items/2">Second</wcs-link> <a id="plain" href="/items/3"><b>plain</b></a>
<a id="away" href="https://example.com/">away</a> <a id="file" href="/items.csv" download="my.csv">csv</a></nav>
<form id="search" action="/"><input name="q" value="tea"><button></button></form>
<wcs-state><script type="module">export default {
  routeName: "", params: {}, navigateUrl: null, dirty: null, token: null,
  item: { value: null, loading: false },
  get "item.url"() { return this.routeName === "item" ? "/api/items/" + this["params.id"] : null; },
  open() { this.navigateUrl = "/items/7"; },
  push() { history.pushState(null, "", "/items/4"); },
  reload() { location.reload(); },
  edit() { this.dirty = "Discard your changes?"; },
  login() { this.token = "t1"; },
};</script></wcs-state>
<wcs-storage storage-key="shop.token" data-wcs="value#init=element: token"></wcs-storage>
<wcs-fetch data-wcs="...: item"></wcs-fetch>
<button id="open" data-wcs="onclick: open"></button>
<wcs-router data-wcs="routeName: routeName; typedParams: params; navigateUrl: navigateUrl; leaveConfirm: dirty"><template>
  <wcs-route path="/" name="home"><h1>Home</h1></wcs-route>
  <wcs-route path="/items/:id(int)" name="item"><wcs-head><title>Item</title></wcs-head><h1>Item</h1></wcs-route>
  <wcs-route path="/account" name="account" guard="/"><wcs-guard-handler><script type="module">
    export default async function () { const { allowed } = await import(new URL("/guard.js", location.href).href); return allowed(); }
  </script></wcs-guard-handler><h1>Account</h1></wcs-route>
  <wcs-route fallback><h1>Nothing here</h1></wcs-route>
</template></wcs-router>
<wcs-outlet></wcs-outlet></body></html>`;

const open = (init: Visited = {}) => {
  writeFileSync(join(site.root, "shop/index.html"), SHOP);
  return host.open("shop/index.html", init);
};
const heading = (): string => host.snapshot("wcs-outlet h1");

describe("<wcs-router>", () => {
  it.skipIf(!canHookModules)("履歴に足したのか、置き換えたのかが分かる(Chromium 149 の navigation.entries() と同じ)", async () => {
    writeFileSync(join(site.root, "guard.js"), "export const allowed = () => false;");
    await open({ url: "/account" });
    // ガードが送った先は、いまの項目を置き換える
    expect(host.takeMoves()).toEqual(["replace /"]);
    const after = async (selector: string): Promise<string[]> => {
      await host.fire(selector, "click");
      return host.takeMoves();
    };
    expect(await after("#plain")).toEqual(["push /items/3"]);
    expect(await after("#open")).toEqual(["push /items/7"]);
    expect(await after("#search button")).toEqual(["push /?q=tea"]);
    expect(await after("#plain")).toEqual(["push /items/3"]);
    // いまいるアドレスへのリンクは、何も足さない
    expect(await after("#plain")).toEqual([]);
    expect(await host.go(-1)).toEqual({ location: "/?q=tea", back: 3, forward: 1 });
    expect(host.takeMoves()).toEqual(["back /?q=tea"]);
    await host.go(1);
    expect(host.takeMoves()).toEqual(["forward /items/3"]);
    host.takeRequests();
    host.takeConsole();
  });

  it("<base href> で開き、最初のルートを描く", async () => {
    const opened = await open();
    expect(opened.location).toBe("/");
    expect(opened.undefinedElements).toEqual([]);
    expect(opened.missingScripts).toEqual([]);
    expect(opened.state!.find((k) => k.key === "routeName")).toMatchObject({ value: "home" });
    expect(heading()).toContain("Home");
    expect(host.snapshot("title")).toBe("<title>Shop</title>");
  });

  it("<wcs-link> のクリックで画面が替わり、戻る・進むも効く", async () => {
    expect(await host.fire(`a[href="/items/2"]`, "click")).toEqual({ defaultPrevented: false });
    expect(host.takeWhereabouts()).toEqual({ location: "/items/2" });
    expect(heading()).toContain("Item");
    expect(host.snapshot("title")).toBe("<title>Item</title>");
    expect(host.read("params.id")).toBe(2);
    expect(host.takeRequests().map((r) => r.url)).toEqual(["/api/items/2"]);

    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/" });
    expect(heading()).toContain("Home");
    await host.go(1);
    expect(heading()).toContain("Item");
  });

  it("隠れている <wcs-link> へのクリックは、押すべき <a> を示して断る", async () => {
    await expect(host.fire(`wcs-link[to="/items/2"]`, "click")).rejects.toThrow(/is a <wcs-link>, which is hidden: a user clicks the <a> it draws after it, <a href="\/items\/2"/);
  });

  it("state からの移動も location で知らせる", async () => {
    host.takeWhereabouts();
    await host.fire("#open", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/items/7" });
    expect(host.read("params.id")).toBe(7);
  });

  it("ルートのアドレスで直接開ける", async () => {
    const opened = await open({ url: "/items/5" });
    expect(opened.location).toBe("/items/5");
    expect(heading()).toContain("Item");
    expect(host.takeRequests().map((r) => r.url)).toContain("/api/items/5");
    await open({ url: "/nope/at/all" });
    expect(heading()).toContain("Nothing here");
  });

  it("ふつうの <a> も、ページのコードの pushState も、GET のフォームもルーターが受ける(Navigation API)。ほかは別のページを求める", async () => {
    await open();
    await host.fire("#plain", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/items/3" });
    expect(heading()).toContain("Item");
    await host.go(-1);
    expect(host.takeWhereabouts()).toEqual({ location: "/" });
    expect(heading()).toContain("Home");
    await host.call("push");
    expect(host.takeWhereabouts()).toEqual({ location: "/items/4" });
    expect(heading()).toContain("Item");
    await host.fire("#search button", "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/?q=tea" });
    expect(heading()).toContain("Home");
    // ルーターが受けないもの: よそのサイト、読み込み直し、download
    await host.fire("#away", "click");
    expect(host.takeWhereabouts()).toEqual({ leaves: "https://example.com/" });
    await host.call("reload");
    expect(host.takeWhereabouts()).toEqual({ leaves: "/?q=tea" });
    host.takeConsole();
    await host.fire("#file", "click");
    expect(host.takeWhereabouts()).toEqual({});
    expect(host.takeConsole()).toEqual([{ level: "info", text: `a download of "http://localhost/items.csv" as "my.csv" → nothing: this server saves no file` }]);
    expect(heading()).toContain("Home");
  });

  it("leaveConfirm の確認に、dialog で答えられる", async () => {
    await open();
    await host.call("edit");
    await host.fire(`a[href="/items/2"]`, "click", { dialog: "dismiss" });
    expect(host.takeWhereabouts()).toEqual({});
    expect(heading()).toContain("Home");
    await host.fire(`a[href="/items/2"]`, "click");
    expect(host.takeWhereabouts()).toEqual({ location: "/items/2" });
    expect(host.takeConsole().map(({ text }) => text)).toEqual([`confirm("Discard your changes?") → Cancel`, `confirm("Discard your changes?") → OK`]);
  });

  it.skipIf(!canHookModules)("ガードは、サイトの URL で import したモジュールで決められる", async () => {
    writeFileSync(join(site.root, "shop/guard.js"), `export const allowed = () => false;`);
    expect((await open({ url: "/account" })).location).toBe("/");
    expect(heading()).toContain("Home");
    writeFileSync(join(site.root, "shop/guard.js"), `export const allowed = () => true;`);
    expect((await open({ url: "/account" })).location).toBe("/account");
    expect(heading()).toContain("Account");
  });
});

describe.skipIf(!canHookModules)("ページの中で共有するモジュール", () => {
  it("state・ガード・後から入るボリュームが import する同じモジュールは、一つ。開き直せば新しくなる", async () => {
    writeFileSync(join(site.root, "shop/auth.js"), `export const auth = { user: null, id: Math.random() };`);
    writeFileSync(join(site.root, "shop/app.js"), `import { auth } from "./auth.js"; export default { routeName: "", navigateUrl: null, get id() { return auth.id; }, login() { auth.user = "ann"; } };`);
    writeFileSync(join(site.root, "shop/vol.js"), `import { auth } from "/auth.js"; export default { id: auth.id, user: auth.user };`);
    writeFileSync(join(site.root, "shop/members.html"), `<html><head><base href="/"></head><body><wcs-state src="/app.js"></wcs-state>
      <wcs-router data-wcs="routeName: routeName; navigateUrl: navigateUrl"><template>
        <wcs-route path="/" name="home"><h1>Home</h1></wcs-route>
        <wcs-route path="/me" name="me" guard="/"><wcs-guard-handler><script type="module">
          export default async () => { const { auth } = await import(new URL("/auth.js", location.href).href); return auth.user !== null; }
        </script></wcs-guard-handler><wcs-state mount="vol" src="/vol.js"></wcs-state><h1>Me</h1></wcs-route>
      </template></wcs-router><wcs-outlet></wcs-outlet></body></html>`);
    await host.open("shop/members.html");
    await host.write("navigateUrl", "/me");
    expect(heading()).toContain("Home");
    await host.call("login");
    await host.write("navigateUrl", "/me");
    for (let i = 0; i < 300 && host.read("routeName") !== "me"; i++) await delay(10);
    expect(heading()).toContain("Me");
    for (let i = 0; i < 300 && host.read("vol.user") !== "ann"; i++) await delay(10);
    expect(host.read("vol.user")).toBe("ann");
    const id = host.read("id");
    expect(host.read("vol.id")).toBe(id);

    await host.open("shop/members.html");
    expect(host.read("id")).not.toBe(id);
  });
});
