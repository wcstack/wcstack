/**
 * public-api.test.ts — @wcstack/state 3.3 の公開面を 4.0 で埋めたもの（入口 `.` の振る舞い）。
 * `.` の bootstrapState() はすべての後付けを入れる（3.3 と同じ）。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  analyzeContract, bootstrapState, buildBindings, getBindingsReady, getConfig, Ssr, VERSION,
} from "../src/exports";
import { setConfig } from "../src/config";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;
const DEFAULTS = { ...getConfig(), tagNames: { ...getConfig().tagNames } };

beforeAll(() => {
  bootstrapState();
});
afterEach(() => {
  setConfig(DEFAULTS);
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`api-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  await flush();
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
    await flush();
  };
  return { root, el, write };
}

describe("bootstrapState（入口 `.`）", () => {
  it("すべての後付けを入れる（$watch・$listKeys を installFeatures なしで使える）", async () => {
    const seen: unknown[] = [];
    const { write } = await page(`<p>{{ n }}</p>`, {
      n: 1,
      items: [{ id: 1, v: "a" }],
      $listKeys: { items: "id" },
      $watch: { n(this: any, cur: unknown) { seen.push(cur); } },
    });
    await write((s) => { s.n = 2; });
    expect(seen).toEqual([2]);
  });

  it("第 2 引数の登録簿に <wcs-state> と後付けのタグ（<wcs-ssr>）を定義する", () => {
    const defined = new Map<string, CustomElementConstructor>();
    const registry = { get: (n: string) => defined.get(n), define: (n: string, c: CustomElementConstructor) => { defined.set(n, c); } } as unknown as CustomElementRegistry;
    bootstrapState(undefined, registry);
    expect([...defined.keys()].sort()).toEqual(["wcs-ssr", "wcs-state"]);
    expect(customElements.get("wcs-state")).toBeDefined();
  });
});

describe("getConfig と設定", () => {
  it("既定値が 3.3 と同じ", () => {
    const c = getConfig();
    expect({ ...c, locale: undefined }).toEqual({
      bindAttributeName: "data-wcs",
      commentForPrefix: "wcs-for", commentIfPrefix: "wcs-if",
      commentElseIfPrefix: "wcs-elseif", commentElsePrefix: "wcs-else",
      tagNames: { state: "wcs-state", ssr: "wcs-ssr" },
      locale: undefined, enableContractAnalyzer: false,
    });
  });

  it("型の違う値・知らないキー・$behavior へ移ったキーは投げる", () => {
    expect(() => setConfig({ locale: 1 as any })).toThrow('bootstrapState: "locale" is not one of its options');
    expect(() => setConfig({ debug: false } as any)).toThrow('"debug" is not one of its options');
    expect(() => setConfig({ enableMustache: false } as any)).toThrow("4.0 moved it to the state's $behavior.");
    expect(() => setConfig({ sameValueGuard: false } as any)).toThrow("4.0 moved it to the state's $behavior. 5.0 removed it: the same-value guard is always on. Take it out.");
  });

  it("$behavior の知らないキー・型の違う値は投げる。再セットで $behavior は変えられない", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(page(`<p>{{ n }}</p>`, { n: 1, $behavior: { debug: true } })).rejects.toThrow('$behavior: "debug" is not one of its options');
    await expect(page(`<p>{{ n }}</p>`, { n: 1, $behavior: { enableMustache: "no" } })).rejects.toThrow('$behavior: "enableMustache"');
    error.mockRestore();
    const { el } = await page(`<p>{{ n }}</p>`, { n: 1, $behavior: { enableMustache: false } });
    el.setInitialState({ n: 2, $behavior: { enableMustache: false } });
    expect(() => el.setInitialState({ n: 3 })).toThrow("a re-set state may not change $behavior");
  });

  it("$behavior.enableMustache: false で {{ }} を束縛しない", async () => {
    const { root } = await page(`<p>{{ n }}</p>`, { n: 1, $behavior: { enableMustache: false } });
    expect(root.querySelector("p")!.textContent).toBe("{{ n }}");
  });

  // 5.0: $behavior の sameValueGuard と enableDirectionalInitialSync は無い。書いた状態は初期化に失敗し、何が常に
  // 有効になったかを言う
  it.each([
    ["sameValueGuard", "the same-value guard is always on"],
    ["enableDirectionalInitialSync", "direction-aware initial sync is always on (#init= / #sync= always work)"],
  ])("$behavior.%s は 5.0 で外した: 書いた状態は初期化に失敗する", async (key, now) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(page(`<p>{{ n }}</p>`, { n: 1, $behavior: { [key]: true } })).rejects.toThrow(`$behavior: "${key}" is not one of its options, or not of the option's type. 5.0 removed it: ${now}. Take it out.`);
    error.mockRestore();
  });

  it("同じ値の書き込みは何も起こさず、$watch の prev は前の値（5.0: 同じ値のガードは外せない）", async () => {
    const seen: [unknown, unknown][] = [];
    const watch = { n(this: any, cur: unknown, prev: unknown) { seen.push([cur, prev]); } };
    const on = await page(`<p>{{ n }}</p>`, { n: 1, $watch: watch });
    await on.write((s) => { s.n = 1; });
    expect(seen).toEqual([]);
    await on.write((s) => { s.n = 2; });
    expect(seen).toEqual([[2, 1]]);
  });

  it("出力だけのメンバーは、最初の同期で要素が値を渡し、#init= はいつでも書ける（5.0: 向きを見る同期は外せない）", async () => {
    const tag = `api-output-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "status", event: `${tag}:status` }] };
      status = "ready";
    });
    const directional = await page(`<${tag} data-wcs="status: st"></${tag}><p>{{ st }}</p>`, { st: "seed" });
    expect((directional.root.querySelector(tag) as any).status).toBe("ready");
    expect(directional.root.querySelector("p")!.textContent).toBe("ready");
    const explicit = await page(`<${tag} data-wcs="status#init=element: st"></${tag}><p>{{ st }}</p>`, { st: "seed" });
    expect(explicit.root.querySelector("p")!.textContent).toBe("ready");
  });

  it("コメントの接頭辞が構造のアンカーの文字になる", async () => {
    setConfig({ commentForPrefix: "my-for", commentIfPrefix: "my-if", commentElseIfPrefix: "my-elseif", commentElsePrefix: "my-else" });
    const { root } = await page(
      `<ul><template data-wcs="for: items"><li>{{ . }}</li></template></ul>`
      + `<template data-wcs="if: a"><p>a</p></template><template data-wcs="elseif: b"><p>b</p></template><template data-wcs="else:"><p>c</p></template>`,
      { items: [1], a: false, b: false },
    );
    const comments: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) comments.push((n as Comment).data);
    expect(comments).toEqual(["my-for", "my-if", "my-elseif", "my-else"]);
    expect(root.querySelector("p")!.textContent).toBe("c");
  });
});

describe("SSR（<wcs-ssr> と tagNames.ssr）", () => {
  async function serverRender(html: string, state: Record<string, any>): Promise<string> {
    document.documentElement.setAttribute("data-wcs-server", "orchestrated");
    try {
      const h = document.createElement(`api-server-${seq++}`);
      const root = h.attachShadow({ mode: "open" });
      root.innerHTML = html;
      const el = root.querySelector("wcs-state") as any;
      el.setInitialState(state);
      document.body.appendChild(h);
      await el.connectedCallbackPromise;
      await getBindingsReady(root);
      await flush();
      (globalThis as any)[Symbol.for("wcstack.ssr.snapshotBuilder")].build(root);
      const out = root.innerHTML;
      h.remove();
      return out;
    } finally {
      document.documentElement.removeAttribute("data-wcs-server");
    }
  }
  const html = `<wcs-state enable-ssr></wcs-state><ul><template data-wcs="for: items"><li>{{ . }}</li></template></ul>`;

  it("<wcs-ssr> は Ssr 要素で、版・データ・テンプレートを読める", async () => {
    const out = await serverRender(html, { items: ["a", "b"] });
    const host = document.createElement("div");
    host.innerHTML = out;
    const ssr = Ssr.find(host)!;
    expect(ssr).toBeInstanceOf(Ssr);
    expect(ssr.version).toBe(VERSION);
    expect(ssr.verifyVersion()).toBe(true);
    expect(ssr.stateData).toEqual({ items: ["a", "b"] });
    const [id, template] = [...ssr.templates][0];
    expect(template.localName).toBe("template");
    expect(ssr.getTemplate(id)).toBe(template);
    expect(ssr.getTemplate("none")).toBeNull();
    expect(ssr.hydrateProps).toEqual({});
  });

  it("tagNames.ssr の名前でサーバが書き、クライアントが引き取る", async () => {
    setConfig({ tagNames: { ssr: "my-ssr" } });
    const out = await serverRender(html, { items: ["a", "b"] });
    expect(out).toContain("<my-ssr");
    const h = document.createElement(`api-client-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = out;
    const lis = Array.from(root.querySelectorAll("li"));
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState({ items: ["a", "b"] });
    document.body.appendChild(h);
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    await flush();
    expect(Array.from(root.querySelectorAll("li"))).toEqual(lis);
    expect(root.querySelector("my-ssr")).toBeNull();
  });
});

describe("そのほかの export", () => {
  it("buildBindings は根の束ねを待つ", async () => {
    const { root } = await page(`<p>{{ n }}</p>`, { n: 3 });
    await expect(buildBindings(root)).resolves.toBeUndefined();
    expect(root.querySelector("p")!.textContent).toBe("3");
  });

  it("VERSION は package.json の版", () => {
    expect(VERSION).toBe(JSON.parse(readFileSync(join(__dirname, "../package.json"), "utf8")).version);
  });

  it("analyzeContract: 既定では何もせず、有効にすると登録済みの宣言との食い違いを返す", () => {
    const tag = `api-contract-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "value", event: `${tag}:change` }], inputs: [{ name: "value" }], commands: [{ name: "reset" }] };
    });
    const manifest = {
      manifestExtensions: {
        "wcstack.types": { components: { [tag]: { observables: { value: { event: "other" }, missing: {} }, commands: { reset: {}, play: {} } }, "not-loaded-x": {} } },
        "vendor.thing": {},
      },
    };
    expect(analyzeContract(manifest)).toEqual([]);
    setConfig({ enableContractAnalyzer: true });
    expect(analyzeContract(manifest)).toEqual([
      { type: "contract:unsupported-extension", namespace: "vendor.thing" },
      { type: "contract:manifest-read", tag, loaded: true },
      { type: "contract:drift", reason: "event-mismatch", tag, member: "value", sidecarEvent: "other", liveEvent: `${tag}:change` },
      { type: "contract:drift", reason: "missing-member", tag, member: "missing" },
      { type: "contract:drift", reason: "missing-member", tag, member: "play" },
      { type: "contract:manifest-read", tag: "not-loaded-x", loaded: false },
      { type: "contract:drift", reason: "component-not-loaded", tag: "not-loaded-x" },
    ]);
  });

  it("$errorCallback の bindingType はパーサの分類（class. は prop）", async () => {
    const infos: any[] = [];
    await page(`<p data-wcs="class.hot: bad"></p><p>{{ bad2 }}</p>`, {
      get bad() { throw new Error("x"); },
      get bad2() { throw new Error("y"); },
      $errorCallback(_e: unknown, info: any) { infos.push({ path: info.path, bindingType: info.bindingType }); },
    });
    await flush();
    expect(infos).toEqual([{ path: "bad", bindingType: "prop" }, { path: "bad2", bindingType: "text" }]);
  });
});
