/**
 * Node 22.15 より前には module.registerHooks() がない。そこではモジュールの解決は Node の規則のままで、
 * ページは動く(README「動くもの、動かないもの」)。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPageHost, type PageHost } from "../src/host";
import { canHookModules } from "../src/modules";
import { copySite, reopeningHost, type Site } from "./site";

vi.mock("node:module", async (original) => ({ ...(await original<Record<string, unknown>>()), registerHooks: undefined }));

let site: Site;
let host: PageHost;

beforeAll(async () => {
  site = copySite();
  host = await reopeningHost({ root: site.root, stderr: () => undefined });
});

afterAll(async () => {
  await host.close();
  site.remove();
});

describe("registerHooks のない Node", () => {
  it("state のファイルと、そこからの相対パスは読める", async () => {
    expect(canHookModules).toBe(false);
    await host.open("cart/index.html");
    expect(host.read("total")).toBe(275);
  });

  it("サイトのルートからのパスは、Node の規則で失敗し、理由が分かる", async () => {
    mkdirSync(join(site.root, "old"), { recursive: true });
    writeFileSync(join(site.root, "old/state.js"), `import { N } from "http://localhost/lib/n.js"; export default { v: N };`);
    writeFileSync(join(site.root, "old/index.html"), `<body><wcs-state src="./state.js"></wcs-state></body>`);
    await expect(host.open("old/index.html")).rejects.toThrow(/http:/);
    expect(host.page).toBeNull();
  });

  it("ふつうのスクリプトは動き、モジュールは動かないと言う。@wcstack を読み込むだけのものは、要素を定義する", async () => {
    writeFileSync(join(site.root, "old/scripts.html"), `<body><wcs-state><script type="module">export default { n: 1 };</script></wcs-state><p data-wcs="textContent: n"></p>
      <script>var when = customElements.get("wcs-timer") === undefined;</script>
      <script type="module">import "https://esm.run/@wcstack/timer/auto"; import "@wcstack/state/auto";</script><script type="module">document.title = "x";</script><script type="module" src="/app.js"></script></body>`);
    writeFileSync(join(site.root, "app.js"), "document.title = 'y';");
    const { scriptsNotRun } = await host.open("old/scripts.html");
    expect((globalThis as unknown as { when: boolean }).when).toBe(true);
    expect(host.snapshot("p")).toContain(">1<");
    expect(scriptsNotRun).toEqual([`inline: document.title = "x"; — a module of the page runs on Node 22.15 or later`, "/app.js — a module of the page runs on Node 22.15 or later"]);
  });
});
