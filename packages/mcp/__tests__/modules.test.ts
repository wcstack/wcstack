import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
import { canHookModules, followPageModules, fromCdn, mappedBy, marked } from "../src/modules";
import { copySite, type Site } from "./site";

describe("marked", () => {
  it("ページ自身のファイルに印を付ける", () => {
    expect(marked("file:///site/lib.js", "3")).toBe("file:///site/lib.js?wcs-mount=3");
    // すでにクエリのある URL にも足す
    expect(marked("file:///site/lib.js?v=1", "3")).toBe("file:///site/lib.js?v=1&wcs-mount=3");
    // 古い印は新しい印に置き換える
    expect(marked("file:///site/lib.js?wcs-mount=3", "4")).toBe("file:///site/lib.js?wcs-mount=4");
  });

  it("印がなければそのまま。パッケージ(node_modules)とファイル以外の URL には付けない", () => {
    expect(marked("file:///site/lib.js", null)).toBe("file:///site/lib.js");
    expect(marked("file:///site/node_modules/pkg/index.js", "3")).toBe("file:///site/node_modules/pkg/index.js");
    expect(marked("node:fs", "3")).toBe("node:fs");
    expect(marked("data:text/javascript,export default 1", "3")).toBe("data:text/javascript,export default 1");
  });
});

describe("mappedBy", () => {
  it("同じ名前、なければ最も長い前置きで引く", () => {
    const imports = { a: "./a.js", "lib/": "/lib/", "lib/deep/": "/deep/" };
    expect(mappedBy(imports, "a")).toBe("./a.js");
    expect(mappedBy(imports, "lib/x.js")).toBe("/lib/x.js");
    expect(mappedBy(imports, "lib/deep/x.js")).toBe("/deep/x.js");
    expect(mappedBy(imports, "ab")).toBeNull();
    expect(mappedBy(imports, "toString")).toBeNull();
  });
});

describe("fromCdn", () => {
  it("CDN の @wcstack の URL を、パッケージの入口の名前にする", () => {
    const name = (url: string) => fromCdn(new URL(url));
    expect(name("https://esm.run/@wcstack/state")).toBe("@wcstack/state");
    expect(name("https://esm.run/@wcstack/state@4.34.0/define")).toBe("@wcstack/state/define");
    expect(name("https://cdn.jsdelivr.net/npm/@wcstack/state@4/dist/index.esm.js")).toBe("@wcstack/state");
    expect(name("https://cdn.jsdelivr.net/npm/@wcstack/state@4.34.0/dist/define.js")).toBe("@wcstack/state/define");
    expect(name("https://cdn.jsdelivr.net/npm/@wcstack/fetch/dist/auto.min.js")).toBe("@wcstack/fetch/auto");
    expect(name("https://cdn.jsdelivr.net/npm/@wcstack/state@4/+esm")).toBe("@wcstack/state");
    expect(name("https://cdn.jsdelivr.net/npm/marked@18/lib/marked.esm.js")).toBeNull();
  });
});

describe("followPageModules", () => {
  it("登録と解除ができる(registerHooks のない Node では何もしない)", () => {
    expect(typeof canHookModules).toBe("boolean");
    const modules = followPageModules({ origin: "http://localhost", fileOf: () => null, onNote: () => undefined, running: () => undefined });
    expect(() => modules.use({ imports: {}, base: "http://localhost/" })).not.toThrow();
    expect(() => modules.stop()).not.toThrow();
  });
});

describe.skipIf(!canHookModules)("ページのモジュールの import", () => {
  let site: Site;
  let host: PageHost;

  beforeAll(async () => {
    site = copySite();
    mkdirSync(join(site.root, "lib"), { recursive: true });
    mkdirSync(join(site.root, "app"), { recursive: true });
    writeFileSync(join(site.root, "lib/n.js"), `export const N = 1;`);
    host = await createPageHost({ root: site.root, stderr: () => undefined });
  });

  afterAll(async () => {
    await host.close();
    site.remove();
  });

  /** `state` を書いた state.js のページを開き、`v` を読む。 */
  const valueOf = async (state: string, head = ""): Promise<unknown> => {
    writeFileSync(join(site.root, "app/state.js"), state);
    writeFileSync(join(site.root, "app/index.html"), `<html><head>${head}</head><body><wcs-state src="./state.js"></wcs-state></body></html>`);
    await host.open("app/index.html");
    return host.read("v");
  };

  it("サイトのルートからのパスと、サイト自身の URL は、root の下のファイル", async () => {
    expect(await valueOf(`import { N } from "/lib/n.js"; export default { v: N };`)).toBe(1);
    expect(await valueOf(`const { N } = await import(new URL("/lib/n.js", location.href).href); export default { v: N };`)).toBe(1);
    await expect(valueOf(`import "http://localhost/..%2f..%2foutside.js"; export default {};`)).rejects.toThrow(/outside the directory this server reads pages from/);
    host.takeConsole();
  });

  it("import map の名前を、ページの基準で読む。inline の state でも", async () => {
    const map = `<script type="importmap">{"imports": {"numbers": "../lib/n.js", "@lib/": "/lib/"}}</script>`;
    expect(await valueOf(`import { N } from "numbers"; import * as all from "@lib/n.js"; export default { v: N + all.N };`, map)).toBe(2);
    writeFileSync(join(site.root, "app/inline.html"), `<html><head>${map}</head><body><wcs-state><script type="module">import { N } from "numbers"; export default { v: N };</script></wcs-state></body></html>`);
    await host.open("app/inline.html");
    expect(host.read("v")).toBe(1);
    // 書き換えて開き直せば、inline の先も読み直す
    writeFileSync(join(site.root, "lib/n.js"), `export const N = 5;`);
    await host.open("app/inline.html");
    expect(host.read("v")).toBe(5);
    // import map のない別のページには効かない
    await expect(valueOf(`import { N } from "numbers"; export default { v: N };`)).rejects.toThrow(/numbers/);
    host.takeConsole();
  });

  it("import も export もない .js や、package.json が CommonJS と言う .js も、モジュールとして毎回読む", async () => {
    writeFileSync(join(site.root, "app/boot.js"), `document.documentElement.dataset.theme = "dark";`);
    expect(await valueOf(`import "./boot.js"; export default { v: document.documentElement.dataset.theme };`)).toBe("dark");
    expect(await valueOf(`import "./boot.js"; export default { v: document.documentElement.dataset.theme };`)).toBe("dark");
    writeFileSync(join(site.root, "app/boot.js"), `document.documentElement.dataset.theme = "light";`);
    expect(await valueOf(`import "./boot.js"; export default { v: document.documentElement.dataset.theme };`)).toBe("light");
    // 最上位の await
    writeFileSync(join(site.root, "app/items.json"), `[1, 2]`);
    expect(await valueOf(`const items = await (await fetch("./items.json")).json(); export default { v: items };`)).toEqual([1, 2]);
    writeFileSync(join(site.root, "app/package.json"), `{"type":"commonjs"}`);
    expect(await valueOf(`export default { v: 3 };`)).toBe(3);
    rmSync(join(site.root, "app/package.json"));
  });

  it("クエリのついた同じ URL は一つ、違うクエリは別のモジュール", async () => {
    writeFileSync(join(site.root, "app/memo.js"), `export const memo = { id: Math.random() };`);
    const ids = await valueOf(`import { memo as a } from "./memo.js?v=3"; import { memo as b } from "/app/memo.js?v=3"; import { memo as c } from "/app/memo.js";
      const { memo: d } = await import(new URL("/app/memo.js?v=3", location.href).href); export default { v: [a.id, b.id, c.id, d.id] };`) as number[];
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toBe(ids[3]);
  });

  it("前に失敗したページがあっても、同じファイルの二つのボリュームは state を共有しない", async () => {
    writeFileSync(join(site.root, "app/empty.html"), `<body><wcs-state></wcs-state></body>`);
    await expect(host.open("app/empty.html")).rejects.toThrow();
    writeFileSync(join(site.root, "app/counter.js"), `export default { o: { x: 0 } };`);
    writeFileSync(join(site.root, "app/two.html"), `<body><wcs-state><script type="module">export default { on: false };</script></wcs-state><wcs-state mount="a" src="./counter.js"></wcs-state>
      <template data-wcs="if: on"><wcs-state mount="b" src="./counter.js"></wcs-state><p data-wcs="textContent: b.o.x"></p></template></body>`);
    await host.open("app/two.html");
    await host.write("a.o.x", 7);
    await host.write("on", true);
    for (let i = 0; i < 300 && !host.snapshot("p").includes(">0<"); i++) await new Promise((done) => setTimeout(done, 10));
    expect(host.snapshot("p")).toContain(">0<");
    expect(host.read("a.o.x")).toBe(7);
    host.takeConsole();
  });

  it("前のページの inline のモジュールが後から import しても、いまのページのモジュールには触れない", async () => {
    writeFileSync(join(site.root, "app/memo.js"), `export const memo = { by: "nobody" };`);
    writeFileSync(join(site.root, "app/gone.html"), `<body><wcs-state><script type="module">export default { $connectedCallback() { setTimeout(async () => { (await import(new URL("/app/memo.js", location.origin).href)).memo.by = "gone page"; globalThis.goneImported = true; }, 30); } };</script></wcs-state></body>`);
    await host.open("app/gone.html");
    // (getter は値を覚えるので、メソッドで読む)
    await valueOf(`import { memo } from "./memo.js"; export default { v: 0, who() { return memo.by; } };`);
    for (let i = 0; i < 300 && !("goneImported" in globalThis); i++) await new Promise((done) => setTimeout(done, 10));
    expect("goneImported" in globalThis).toBe(true);
    expect(await host.call("who")).toEqual({ result: "nobody" });
    host.takeConsole();
  });

  it("CDN の @wcstack は手元のもの。ほかの URL は、ネットワークがないと言って断る", async () => {
    const DEFINE = `import { defineState } from "https://esm.run/@wcstack/state@4.34.0/define"; export default defineState({ v: 7 });`;
    expect(await valueOf(DEFINE)).toBe(7);
    expect(host.takeConsole()).toEqual([]);
    await expect(valueOf(`import "https://cdn.example.com/marked.js"; export default {};`)).rejects.toThrow(/imports "https:\/\/cdn.example.com\/marked.js": there is no network here/);
    host.takeConsole();
  });

  it("名前だけの @wcstack も動くが、ブラウザではバンドラが要ることを console で言う", async () => {
    expect(await valueOf(`import { defineState } from "@wcstack/state/define"; export default defineState({ v: 8 });`)).toBe(8);
    expect(JSON.stringify(host.takeConsole())).toContain("in a browser only after a bundler");
    // import map にあれば、何も言わない
    expect(await valueOf(`import { defineState } from "@wcstack/state/define"; export default defineState({ v: 9 });`, `<script type="importmap">{"imports": {"@wcstack/state/define": "https://esm.run/@wcstack/state/define"}}</script>`)).toBe(9);
    expect(host.takeConsole()).toEqual([]);
  });
});

describe("後から入る <wcs-state src>", () => {
  it("ページを開いた後に if: が入れるボリュームのモジュールも、読める", async () => {
    const site = copySite();
    const host = await createPageHost({ root: site.root, stderr: () => undefined });
    try {
      writeFileSync(join(site.root, "vol.js"), `export default { theme: "dark" };`);
      writeFileSync(join(site.root, "vol.html"), `<body><wcs-state><script type="module">export default { on: false, open() { this.on = true; } };</script></wcs-state>
        <template data-wcs="if: on"><wcs-state mount="cfg" src="/vol.js"></wcs-state><p data-wcs="textContent: cfg.theme"></p></template></body>`);
      await host.open("vol.html");
      await host.call("open");
      for (let i = 0; i < 300 && !host.snapshot("p").includes("dark"); i++) await new Promise((done) => setTimeout(done, 10));
      expect(host.snapshot("p")).toContain(">dark<");
      // (読み込みの間、エンジンは cfg がまだないと警告する — ブラウザでも)
      expect(host.takeConsole().filter(({ level }) => level === "error")).toEqual([]);
    } finally {
      await host.close();
      site.remove();
    }
    expect(Symbol.for("wcstack.ssr.resolveModule") in globalThis).toBe(false);
  });
});
