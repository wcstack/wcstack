/**
 * delegation.test.ts — the delegation add-on (src/features/delegation.ts): `on<type>#delegate:`, one listener per
 * event type on the root (docs/v5-direction-2026-11.md §8.12、2026-11-28 の著者の決定)。5.0 はほかのハンドラを要素で
 * 聞く（dom/view.ts attachEvent）。4.x はバブルするイベントをすべて委譲していた。
 */
import { describe, it, expect, beforeAll } from "vitest";
import { bootstrapState, delegation, getBindingsReady, installFeatures } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([delegation]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`delegation-page-${seq++}`);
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
  return { h, root, el, write };
}

describe("on*#delegate:（delegation の後付け）", () => {
  it("ルートの 1 つの聞き手が、通った要素のハンドラを内側から順に走らせる（currentTarget はルート、行の添字も渡す）", async () => {
    const calls: [string, unknown, number | undefined][] = [];
    const { root } = await page(
      `<ul data-wcs="onclick#delegate: outer"><template data-wcs="for: items"><li><button data-wcs="onclick#delegate: pick">{{ . }}</button></li></template></ul>`,
      {
        items: ["a", "b"],
        outer(e: Event) { calls.push(["outer", e.currentTarget, undefined]); },
        pick(e: Event, i: number) { calls.push(["pick", e.currentTarget, i]); },
      },
    );
    root.querySelectorAll("button")[1].click();
    expect(calls).toEqual([["pick", root, 1], ["outer", root, undefined]]);
  });

  it("#stop で外側の委譲したハンドラは走らず、同じ要素の 2 つ目（同じ型）は走る", async () => {
    const calls: string[] = [];
    const { root } = await page(
      `<div data-wcs="onclick#delegate: outer"><button data-wcs="onclick#delegate,stop: first; onclick#delegate: second">x</button></div>`,
      { outer() { calls.push("outer"); }, first() { calls.push("first"); }, second() { calls.push("second"); } },
    );
    (root.querySelector("button") as HTMLElement).click();
    expect(calls).toEqual(["first", "second"]);
  });

  it("ルートの聞き手は型ごとに 1 つ（行が増えても増えない）。消した行の要素のハンドラは走らない", async () => {
    const added: string[] = [];
    const { root, write } = await page(
      `<ul><template data-wcs="for: items"><li><button data-wcs="onclick#delegate: pick">{{ . }}</button></li></template></ul>`,
      { items: ["a"], picked: [] as number[], pick(this: any, _e: Event, i: number) { this.picked = [...this.picked, i]; } },
    );
    const original = root.addEventListener.bind(root);
    root.addEventListener = ((type: string, ...rest: any[]) => { added.push(type); return (original as any)(type, ...rest); }) as any;
    await write((s) => { s.items = ["a", "b", "c"]; });
    expect(added).toEqual([]);
    const removed = root.querySelectorAll("button")[2] as HTMLElement;
    await write((s) => { s.items = ["a", "b"]; });
    removed.click();
    (root.querySelectorAll("button")[1] as HTMLElement).click();
    let picked: unknown;
    (root.querySelector("wcs-state") as any).createState("readonly", (s: any) => { picked = s.picked; });
    expect(picked).toEqual([1]);
  });

  it("2 つの root の委譲は、互いのハンドラを走らせない", async () => {
    const calls: string[] = [];
    const a = await page(`<button data-wcs="onclick#delegate: hit">a</button>`, { hit() { calls.push("a"); } });
    const b = await page(`<button data-wcs="onclick#delegate: hit">b</button>`, { hit() { calls.push("b"); } });
    (a.root.querySelector("button") as HTMLElement).click();
    (b.root.querySelector("button") as HTMLElement).click();
    expect(calls).toEqual(["a", "b"]);
  });

  it("カスタム要素がバブルせずに出したイベントは要素で聞く（バブルしたものはルートで 1 回だけ）", async () => {
    const tag = `delegation-card-${seq++}`;
    customElements.define(tag, class extends HTMLElement {});
    const seen: unknown[] = [];
    const { root } = await page(`<${tag} data-wcs="onclick#delegate: hit"></${tag}>`, { hit(e: Event) { seen.push(e.currentTarget); } });
    const card = root.querySelector(tag)!;
    card.dispatchEvent(new Event("click", { bubbles: true }));
    card.dispatchEvent(new Event("click"));
    expect(seen).toEqual([root, card]);
  });

  it("バブルしない型（focus）の #delegate は委譲せず、要素で聞く", async () => {
    const seen: EventTarget[] = [];
    const { root } = await page(`<input data-wcs="onfocus#delegate: hit">`, { hit(e: Event) { seen.push(e.currentTarget!); } });
    const input = root.querySelector("input")!;
    input.dispatchEvent(new Event("focus"));
    expect(seen).toEqual([input]);
  });
});
