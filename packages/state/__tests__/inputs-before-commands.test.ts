/**
 * inputs-before-commands.test.ts — 5.0: an element's inputs are applied before its `trigger:`, `radio:` and
 * `checkbox:`, as the element is bound and in each update's pass (dom/view.ts isLast, dom/plan.ts elementSpecs, the
 * drain in engine.ts; docs/v5-direction-2026-11.md §3.4 A と §8 の 20、2026-11-28 と 12-02 の著者の決定。
 * docs/migration-v5.md#inputs-before-commands)。4.x は書いた順（更新では state に書いた順）に当て、
 * `trigger: go; url: listUrl` は url の届く前に走り、`radio: theme; attr.value: .value` は値の前に比べた。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";
import { isLast, K_CHECKBOX, K_PROP, K_RADIO } from "../src/dom/view";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

/** A wc-bindable element like `<wcs-fetch>`: a `trigger` starts a run with the inputs it holds then. */
function runner(): string {
  const tag = `ibc-runner-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "trigger", event: `${tag}:trigger-changed` }],
      inputs: [{ name: "url" }, { name: "body" }, { name: "trigger" }],
    };
    url: string | null = null;
    body: unknown = null;
    runs: [string | null, unknown][] = [];
    #trigger = false;
    get trigger(): boolean { return this.#trigger; }
    set trigger(v: boolean) {
      if (v && !this.#trigger) this.runs.push([this.url, this.body]);
      this.#trigger = v;
    }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`ibc-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const write = async (fn: (s: any) => void) => {
    el.createState("writable", fn);
    await flush();
  };
  return { root, write };
}

describe("要素の入力は trigger: より先に（5.0）", () => {
  it("束ねるとき: trigger: を先に書いても、url と body が届いてから走る", async () => {
    const tag = runner();
    const { root } = await page(`<${tag} data-wcs="trigger: go; url: listUrl; body: payload"></${tag}>`, { go: true, listUrl: "/a", payload: { n: 1 } });
    expect((root.querySelector(tag) as any).runs).toEqual([["/a", { n: 1 }]]);
  });

  it("更新の中: trigger を先に書いても、同じ更新の url が届いてから走る", async () => {
    const tag = runner();
    const { root, write } = await page(`<${tag} data-wcs="url: listUrl; trigger: go"></${tag}>`, { go: false, listUrl: "/a" });
    await write((s) => { s.go = true; s.listUrl = "/b"; });
    expect((root.querySelector(tag) as any).runs).toEqual([["/b", null]]);
  });

  // timing contract §4.4: the order written holds across elements — a logout writes its trigger before it clears the
  // session, and the request still carries the header its child element holds then (router-auth, stamp-rally)
  it("更新の中: ほかの要素（子のヘッダ）の束縛とは書いた順のまま。同じ要素の入力だけを先に当てる", async () => {
    const tag = runner();
    const header = `ibc-header-${seq++}`;
    customElements.define(header, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], inputs: [{ name: "value" }] };
      value: unknown = null;
    });
    const { root, write } = await page(
      `<${tag} data-wcs="url: logoutUrl; trigger: logout"><${header} data-wcs="value: token"></${header}></${tag}>`,
      { logout: false, logoutUrl: "/a", token: "secret" },
    );
    const el = root.querySelector(tag) as any;
    const seen: unknown[] = [];
    const run = el.runs.push.bind(el.runs);
    el.runs.push = (entry: unknown) => { seen.push((root.querySelector(header) as any).value); return run(entry); };
    await write((s) => { s.logout = true; s.logoutUrl = "/logout"; s.token = null; });
    expect([...el.runs]).toEqual([["/logout", null]]);
    expect(seen).toEqual(["secret"]);
    expect((root.querySelector(header) as any).value).toBeNull();
  });
});

describe("radio: / checkbox: は値の後に比べる（5.0）", () => {
  it("行の radio: を値の束縛より先に書いても、最初の描画で選んだ値が選ばれる", async () => {
    const { root } = await page(
      `<template data-wcs="for: themes"><input type="radio" name="t" data-wcs="radio: theme; attr.value: .value"></template>`,
      { theme: "dark", themes: [{ value: "light" }, { value: "dark" }] },
    );
    expect([...root.querySelectorAll("input")].map((i) => i.checked)).toEqual([false, true]);
  });

  it("行の checkbox: も同じ", async () => {
    const { root } = await page(
      `<template data-wcs="for: options"><input type="checkbox" data-wcs="checkbox: tags; attr.value: .value"></template>`,
      { tags: ["b"], options: [{ value: "a" }, { value: "b" }] },
    );
    expect([...root.querySelectorAll("input")].map((i) => i.checked)).toEqual([false, true]);
  });

  it("ページの radio: も同じ", async () => {
    const { root } = await page(
      `<input type="radio" id="x" name="p" data-wcs="radio: pick; attr.value: valueX"><input type="radio" id="y" name="p" data-wcs="radio: pick; attr.value: valueY">`,
      { pick: "Y", valueX: "X", valueY: "Y" },
    );
    expect([(root.querySelector("#x") as HTMLInputElement).checked, (root.querySelector("#y") as HTMLInputElement).checked]).toEqual([false, true]);
  });
});

describe("並べ方", () => {
  it("後に回すのは radio:・checkbox:・trigger だけで、それぞれの中は書いた順", () => {
    expect([isLast({ kind: K_RADIO, name: "" }), isLast({ kind: K_CHECKBOX, name: "" }), isLast({ kind: K_PROP, name: "trigger" })]).toEqual([true, true, true]);
    expect(isLast({ kind: K_PROP, name: "url" })).toBe(false);
  });

  // engine.ts's drain repeats the two kinds (importing view.ts there reorders the bundle): change both together
  it("drain が持つ種類の番号は dom/view.ts のものと同じ", () => {
    expect([K_RADIO, K_CHECKBOX]).toEqual([9, 10]);
  });
});
