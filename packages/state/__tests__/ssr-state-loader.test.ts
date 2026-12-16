// The renderer's state loader (protocol/ssr-snapshot.ts, SSR_STATE_LOADER_KEY; #876): while one is
// installed, the ssr add-on asks it for a state whose source is a module, and the element loads the
// state itself when it answers null — and as ever when there is none (a browser).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bootstrapState } from "../src/exports";

const LOADER = Symbol.for("wcstack.ssr.loadState");
const g = globalThis as any;
const module = (code: string): string => "data:text/javascript;charset=utf-8," + encodeURIComponent(code);

beforeAll(() => bootstrapState());
afterEach(() => {
  delete g[LOADER];
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function load(html: string): Promise<{ el: any; text: string }> {
  const root = document.createElement("div");
  const shadow = root.attachShadow({ mode: "open" });
  shadow.innerHTML = html + "<p>{{ msg }}</p>";
  document.body.append(root);
  const el = shadow.querySelector("wcs-state") as any;
  await el.connectedCallbackPromise;
  return { el, text: shadow.querySelector("p")!.textContent! };
}

describe("サーバーの状態のローダー（ssr-snapshot プロトコルの SSR_STATE_LOADER_KEY）", () => {
  it("src は、文書の URL で解決した絶対 URL で頼み、返ったものがそのまま状態になる", async () => {
    const state = { msg: "from the renderer" };
    g[LOADER] = vi.fn(async () => state);
    const { el, text } = await load(`<wcs-state src="js/state.js"><script type="module">export default {};</script></wcs-state>`);
    expect(text).toBe("from the renderer");
    expect(el.engine.target).toBe(state);
    expect(g[LOADER].mock.calls).toEqual([[new URL("js/state.js", document.baseURI).href]]);
  });

  it("内側のスクリプトは、文書の URL と本文で頼む", async () => {
    g[LOADER] = vi.fn(async () => ({ msg: "evaluated" }));
    const { text } = await load(`<wcs-state><script type="module">export default { msg: "inline" };</script></wcs-state>`);
    expect(text).toBe("evaluated");
    expect(g[LOADER].mock.calls).toEqual([[document.baseURI, `export default { msg: "inline" };`]]);
  });

  it("null が返れば、要素が自分で読む", async () => {
    g[LOADER] = vi.fn(() => null);
    expect((await load(`<wcs-state src="${module("export default { msg: 'imported' };")}"></wcs-state>`)).text).toBe("imported");
    expect(g[LOADER]).toHaveBeenCalledTimes(1);
  });

  it("モジュールでない読み込み元（state=・json=・setInitialState）は頼まない。要素の読む順番のとおり", async () => {
    g[LOADER] = vi.fn(async () => ({ msg: "asked" }));
    const script = `<script type="module">export default {};</script>`;
    expect((await load(`<script type="application/json" id="data">{ "msg": "by id" }</script><wcs-state state="data" src="state.js" json="{}">${script}</wcs-state>`)).text).toBe("by id");
    expect((await load(`<wcs-state json='{ "msg": "attribute" }'>${script}</wcs-state>`)).text).toBe("attribute");
    const root = document.createElement("div");
    root.innerHTML = `<wcs-state></wcs-state><p>{{ msg }}</p>`;
    (root.firstChild as any).setInitialState({ msg: "given" });
    document.body.append(root);
    await (root.firstChild as any).connectedCallbackPromise;
    expect(root.textContent).toBe("given");
    expect(g[LOADER]).not.toHaveBeenCalled();
  });

  it("投げた・拒否したものは、初期化の失敗になる", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    g[LOADER] = () => { throw new Error("no file for it"); };
    await expect(load(`<wcs-state src="state.js"></wcs-state>`)).rejects.toThrow("no file for it");
    g[LOADER] = async () => { throw new Error("it threw"); };
    await expect(load(`<wcs-state src="state.js"></wcs-state>`)).rejects.toThrow("it threw");
    expect(error).toHaveBeenCalled();
  });

  it("ボリュームの src も頼む", async () => {
    g[LOADER] = vi.fn(async (url: string) => ({ msg: url.endsWith("cart.js") ? "cart" : "root" }));
    const { el } = await load(`<wcs-state src="root.js"></wcs-state><wcs-state mount="cart" src="cart.js"></wcs-state>`);
    const volume = el.nextElementSibling;
    await volume.connectedCallbackPromise;
    expect(el.engine.proxy["cart.msg"]).toBe("cart");
    expect(el.engine.proxy.msg).toBe("root");
  });

  it("ローダーが無ければ（ブラウザ）、読み込みは同じ順番で進む — 余計な待ちを挟まない", async () => {
    // the microtasks from a json state's connection to its drawn text: the add-on adds none (the
    // arrival order of a page's parts is the page's own)
    const turns = async (): Promise<number> => {
      const root = document.createElement("div");
      const shadow = root.attachShadow({ mode: "open" });
      shadow.innerHTML = `<wcs-state json='{ "msg": "x" }'></wcs-state><p>{{ msg }}</p>`;
      document.body.append(root);
      for (let n = 0; n < 1000; n++) {
        if (shadow.querySelector("p")!.textContent === "x") return n;
        await null;
      }
      throw new Error("not drawn");
    };
    const without = await turns();
    g[LOADER] = () => null;
    expect(await turns()).toBeGreaterThan(without);
    delete g[LOADER];
    expect(await turns()).toBe(without);
  });
});
