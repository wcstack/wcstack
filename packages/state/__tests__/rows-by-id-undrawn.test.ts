import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, installFeatures, recursion, scopes } from "../src/index";

// 継ぎ目アプリ org-planner の F11: 同じ id の木に丸ごと差し替えると、描かれていない子を持つ前の兄弟の後ろの兄弟で、
// 自分を入れ子にする部品が死んだ行を渡され、"The host row of <x> was removed." で落ちる（前からある要素は黙って止まる）。
// 5.0 の「行を id で合わせる」からの退行（4.35.0 では出ない）。

const flush = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
let seq = 0;

beforeAll(() => {
  installFeatures([recursion, scopes]);
  bootstrapState();
});

type Node = { id: string; open: boolean; children: Node[] };
const n = (id: string, children: Node[] = [], open = false): Node => ({ id, open, children });

async function page(tree: Node[]) {
  const tag = `undrawn-node-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    state = {};
    connectedCallback() {
      if (this.shadowRoot) return;
      this.attachShadow({ mode: "open" }).innerHTML = `<wcs-state bind-component="state"></wcs-state><b>{{ id }}</b>`
        + `<template data-wcs="if: open"><div><template data-wcs="for: children"><${tag} data-wcs="state: ."></${tag}></template></div></template>`;
    }
  });
  const h = document.createElement(`undrawn-test-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state><template data-wcs="for: tree"><${tag} data-wcs="state: .; attr.title: .total"></${tag}></template>`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState({
    $recursion: { "tree.*": "children.*" },
    tree,
    // a recursive getter reading the same getter one level down, bound on the host
    get "tree.**.total"() {
      const self = this as any;
      if (self["tree.**.children"].length === 0) return 1;
      return self.$getAll("tree.**.children.*.total").reduce((a: number, b: number) => a + b, 0);
    },
  });
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await settle();
  const write = async (fn: (s: any) => void) => { el.createState("writable", fn); await settle(); };
  /** The ids drawn, depth first. */
  const drawn = () => {
    const out: string[] = [];
    const visit = (r: ShadowRoot) => {
      for (const t of Array.from(r.querySelectorAll(tag))) {
        out.push(t.shadowRoot!.querySelector("b")!.textContent!);
        visit(t.shadowRoot!);
      }
    };
    visit(root);
    return out;
  };
  return { write, drawn };
}

/** Errors reported while `run` runs: console.error and window "error" (reportError). */
async function errors(run: () => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { seen.push(a.map(String).join(" ")); });
  const onError = (e: ErrorEvent) => { seen.push(String(e.error?.message ?? e.message)); e.preventDefault(); };
  window.addEventListener("error", onError);
  try {
    await run();
  } finally {
    window.removeEventListener("error", onError);
    spy.mockRestore();
  }
  return seen;
}

const clone = (s: any) => { s.tree = [JSON.parse(JSON.stringify(s.tree[0]))]; };

describe("同じ id の木への差し替えと、描かれていない子を持つ前の兄弟（org-planner F11）", () => {
  it("差し替えの後に開いた節の部品は、どの子も生きた行で描かれる", async () => {
    const { write, drawn } = await page([n("root", [n("a", [n("a1", [n("x")]), n("a2")])], true)]);
    expect(drawn()).toEqual(["root", "a"]);
    const seen = await errors(async () => {
      await write(clone);
      await write((s) => { s["tree.0.children.0.open"] = true; });
    });
    expect(seen).toEqual([]);
    expect(drawn()).toEqual(["root", "a", "a1", "a2"]);
  });

  it("差し替えの前から描かれていた部品も、差し替えの後に開けば子を描く", async () => {
    const { write, drawn } = await page([n("root", [n("a", [n("a1", [n("x")]), n("a2", [n("y")])], true)], true)]);
    expect(drawn()).toEqual(["root", "a", "a1", "a2"]);
    const seen = await errors(async () => {
      await write(clone);
      await write((s) => { s["tree.0.children.0.children.1.open"] = true; });
    });
    expect(seen).toEqual([]);
    expect(drawn()).toEqual(["root", "a", "a1", "a2", "y"]);
  });

  it("二度続けて差し替えても落ちない", async () => {
    const { write, drawn } = await page([n("root", [n("a", [n("a1", [n("x")]), n("a2")])], true)]);
    const seen = await errors(async () => {
      await write(clone);
      await write(clone);
      await write((s) => { s["tree.0.children.0.open"] = true; });
    });
    expect(seen).toEqual([]);
    expect(drawn()).toEqual(["root", "a", "a1", "a2"]);
  });
});
