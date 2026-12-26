/**
 * input-after-connect.test.ts — 5.0: a custom element in a `for:` row or an `if:` branch gets its inputs once it is in the
 * page, after its `connectedCallback`, as an element of the page does (docs/v5-direction-2026-11.md §3.4 E; the catalogue's
 * element-input-before-connected). 4.x applied them as the block was built, off the document: an element that renders from
 * its defaults in `connectedCallback` showed the defaults, and an entry it held but had not accepted yet was lost.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

/**
 * An element that starts over in `connectedCallback` (it takes its default, the `value` attribute or 0) and records, for
 * every write of its input, whether it was connected.
 */
function resetting(tag = `iac-reset-${seq++}`): string {
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "value", event: `${tag}:value` }],
      inputs: [{ name: "value" }, { name: "url" }, { name: "trigger" }],
    };
    log: string[] = [];
    #value: unknown = 0;
    get value() { return this.#value; }
    set value(v: unknown) {
      this.log.push(`value=${String(v)}${this.isConnected ? "" : " (not connected)"}`);
      this.#value = v;
      this.render();
    }
    url = "";
    set trigger(v: unknown) {
      this.log.push(`trigger=${String(v)} url=${this.url}${this.isConnected ? "" : " (not connected)"}`);
    }
    get trigger() { return false; }
    connectedCallback() {
      this.log.push("connected");
      this.#value = Number(this.getAttribute("value") ?? 0);
      this.render();
    }
    render() { this.textContent = String(this.#value); }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`iac-page-${seq++}`);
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

describe("行・枝の中のカスタム要素の入力は、接続された後に当てる（5.0）", () => {
  it("for: の行: connectedCallback で既定値から描く要素が、state の値を見せる（4.x は既定値の 0）", async () => {
    const tag = resetting();
    const { root, write } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="value: .amount"></${tag}></template>`, {
      rows: [{ amount: 5 }, { amount: 7 }],
    });
    const els = [...root.querySelectorAll(tag)] as any[];
    expect(els.map((e) => e.textContent)).toEqual(["5", "7"]);
    expect(els[0].log).toEqual(["connected", "value=5"]);
    // a row added later: the same
    await write((s) => { s.rows = [...s.rows, { amount: 9 }]; });
    const added = root.querySelectorAll(tag)[2] as any;
    expect(added.textContent).toBe("9");
    expect(added.log).toEqual(["connected", "value=9"]);
  });

  it("if: の枝: 枝を開くたびに、接続の後で入力が当たる", async () => {
    const tag = resetting();
    const { root, write } = await page(`<template data-wcs="if: open"><${tag} data-wcs="value: amount"></${tag}></template>`, {
      open: false, amount: 3,
    });
    expect(root.querySelector(tag)).toBeNull();
    await write((s) => { s.open = true; });
    const el = root.querySelector(tag) as any;
    expect(el.textContent).toBe("3");
    expect(el.log).toEqual(["connected", "value=3"]);
  });

  it("入れ子（行の中の枝の中の行）も、いちばん外の挿入の後で、文書の順に当たる", async () => {
    const tag = resetting();
    const { root } = await page(
      `<template data-wcs="for: groups"><${tag} class="g" data-wcs="value: .n"></${tag}>`
      + `<template data-wcs="if: .open"><template data-wcs="for: .items"><${tag} class="i" data-wcs="value: .v"></${tag}></template></template>`
      + `</template>`,
      { groups: [{ n: 1, open: true, items: [{ v: 10 }, { v: 11 }] }] },
    );
    expect([...root.querySelectorAll(tag)].map((e) => e.textContent)).toEqual(["1", "10", "11"]);
    for (const e of root.querySelectorAll(tag) as any) expect(e.log[0]).toBe("connected");
  });

  it("要素の入力の順は変わらない: 入力が先、trigger が後（どちらも接続の後）", async () => {
    const tag = resetting();
    const { root } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="trigger: .go; url: .url"></${tag}></template>`, {
      rows: [{ go: true, url: "/a" }],
    });
    expect((root.querySelector(tag) as any).log).toEqual(["connected", "trigger=true url=/a"]);
  });

  it("ページの直下の要素は今までどおり（接続されてから束ねる）", async () => {
    const tag = resetting();
    const { root } = await page(`<${tag} data-wcs="value: amount"></${tag}>`, { amount: 4 });
    const el = root.querySelector(tag) as any;
    expect(el.textContent).toBe("4");
    expect(el.log).toEqual(["connected", "value=4"]);
  });

  it("同じ更新で作って消した行の要素には、何も当てない", async () => {
    const tag = resetting();
    let made: any = null;
    const { write } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="value: .amount"></${tag}></template>`, {
      rows: [] as any[],
      get count() { return this.rows.length; },
    });
    const watcher = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if ((n as Element).localName === tag) made = n;
    });
    watcher.observe(document.body, { subtree: true, childList: true });
    await write((s) => { s.rows = [{ amount: 1 }]; s.rows = []; });
    watcher.disconnect();
    // (the row may not be built at all: then there is nothing to look at)
    if (made) expect(made.log.filter((l: string) => l.startsWith("value"))).toEqual([]);
  });

  it("$renderedCallback は 1 回で、行の要素の入力のパスも含む（同じ drain の中で当たる）", async () => {
    const tag = resetting();
    const calls: string[][] = [];
    const { write } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="value: .amount"></${tag}></template>`, {
      rows: [] as any[],
      $renderedCallback(paths: string[]) { calls.push([...paths].sort()); },
    });
    calls.length = 0;
    await write((s) => { s.rows = [{ amount: 2 }]; });
    expect(calls).toEqual([["rows.*.amount"]]);
  });

  it("要素が持っている値は、行でも最初の同期で勝つ（initial: \"target\"。接続で読み込む値）", async () => {
    const tag = `iac-held-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = {
        protocol: "wc-bindable", version: 1,
        properties: [{ name: "value", event: `${tag}:value` }],
        inputs: [{ name: "value", initial: "target" }],
      };
      writes: unknown[] = [];
      #value: unknown = undefined;
      get value() { return this.#value; }
      set value(v: unknown) { this.writes.push(v); this.#value = v; }
      // what <wcs-storage> does: the stored value is read as the element connects
      connectedCallback() { this.#value = "stored"; }
    });
    let read: unknown;
    const { root, write } = await page(`<template data-wcs="for: rows"><${tag} data-wcs="value: .v"></${tag}></template>`, {
      rows: [{ v: "seed" }],
    });
    await write((s) => { read = s["rows.0.v"]; });
    expect(read).toBe("stored");
    // 4.x wrote the seed into the element before it connected
    expect((root.querySelector(tag) as any).writes).toEqual([]);
  });
});
