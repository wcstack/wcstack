import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
import { canHookModules, followPageModules, mappedBy, marked } from "../src/modules";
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

describe("followPageModules", () => {
  it("登録と解除ができる(registerHooks のない Node では何もしない)", () => {
    expect(typeof canHookModules).toBe("boolean");
    const modules = followPageModules({ origin: "http://localhost", fileOf: () => null, onNote: () => undefined });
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
    writeFileSync(join(site.root, "lib/n.js"), `export const N = 1;`);
    host = await createPageHost({ root: site.root, stderr: () => undefined });
  });

  afterAll(async () => {
    await host.close();
    site.remove();
  });

  /** `state` を書いた state.js のページを開き、`v` を読む。 */
  const valueOf = async (state: string, head = ""): Promise<unknown> => {
    mkdirSync(join(site.root, "app"), { recursive: true });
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
