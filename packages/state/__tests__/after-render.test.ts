/**
 * after-render の後付け（issue #944）: `this.$afterRender(fn)` は、この更新で書いたものが画面に出た後に 1 回だけ走る。
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi, type MockInstance } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/exports";

let seq = 0;

beforeAll(() => bootstrapState());

async function bound(html: string, state: Record<string, any>) {
  const h = document.createElement(`after-render-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  const act = (fn: (s: any) => void) => el.createState("writable", fn);
  const text = (sel = "b") => root.querySelector(sel)?.textContent;
  return { h, root, el, act, text };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("$afterRender", () => {
  let error: MockInstance<typeof console.error>;
  beforeEach(() => { error = vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { error.mockRestore(); document.documentElement.removeAttribute("data-wcs-server"); });

  it("書いたものが画面に出た後に、登録した順に 1 回だけ走る", async () => {
    const log: string[] = [];
    const { act, text } = await bound(`<b data-wcs="textContent: zoom"></b>`, { zoom: "week" });
    act((s) => {
      s.zoom = "day";
      s.$afterRender(() => log.push(`1 ${text()}`));
      s.$afterRender(() => log.push(`2 ${text()}`));
      expect(log).toEqual([]);
    });
    await settle();
    expect(log).toEqual(["1 day", "2 day"]);
    act((s) => { s.zoom = "month"; });
    await settle();
    expect(log).toHaveLength(2);
  });

  it("同じ値の書き込みでも、何も書かなくても、その更新の終わりに走る（後の別の操作に残らない）", async () => {
    const log: string[] = [];
    const { act } = await bound(`<b data-wcs="textContent: zoom"></b><i data-wcs="textContent: other"></i>`, { zoom: "week", other: 0 });
    act((s) => { s.zoom = "week"; s.$afterRender(() => log.push("same")); });
    await settle();
    expect(log).toEqual(["same"]);
    act((s) => s.$afterRender(() => log.push("none")));
    await settle();
    act((s) => { s.other++; });
    await settle();
    expect(log).toEqual(["same", "none"]);
  });

  it("$renderedCallback と $watch の後で、$watch の書いたものも画面に出てから走る", async () => {
    const log: string[] = [];
    const { act, text } = await bound(`<b data-wcs="textContent: zoom"></b><i data-wcs="textContent: width"></i>`, {
      zoom: 1, width: 10,
      $renderedCallback() { log.push("rendered"); },
      $watch: { zoom(this: any, v: number) { log.push("watch"); this.width = v * 10; } },
    });
    log.length = 0;
    act((s) => { s.zoom = 2; s.$afterRender(() => log.push(`after ${text()} ${text("i")}`)); });
    await settle();
    expect(log).toEqual(["rendered", "watch", "rendered", "after 2 20"]);
  });

  it("if: で開いた枝の要素にコマンドが届く", async () => {
    const { act, root } = await bound(
      `<template data-wcs="if: editing"><input data-wcs="command.focus: $command.focusTitle"></template>`,
      { editing: false, $commandTokens: ["focusTitle"] },
    );
    act((s) => { s.editing = true; s.$afterRender(() => s.$command.focusTitle.emit()); });
    await settle();
    expect(root.activeElement).toBe(root.querySelector("input"));
  });

  it("1 つが投げても、async が失敗しても、報告して残りは走る", async () => {
    const log: string[] = [];
    const { act } = await bound("", { a: 1 });
    act((s) => {
      s.$afterRender(() => { throw new Error("one"); });
      s.$afterRender(async () => { throw new Error("two"); });
      s.$afterRender(() => log.push("three"));
    });
    await settle();
    expect(log).toEqual(["three"]);
    expect(error.mock.calls.filter((c) => String(c[0]).includes("$afterRender callback failed"))).toHaveLength(2);
  });

  it("関数でない値は throw する", async () => {
    const { act } = await bound("", { a: 1 });
    expect(() => act((s) => s.$afterRender("x"))).toThrow("$afterRender takes a function.");
  });

  it("登録した行の文脈で走る。行が消えていれば文脈は無い", async () => {
    const log: unknown[] = [];
    const { root, act } = await bound(`<template data-wcs="for: rows"><button data-wcs="onclick: pick"></button></template>`, {
      rows: [{ n: "a" }, { n: "b" }],
      pick(this: any) { this.$afterRender(() => log.push(this["rows.*.n"], this.$1)); },
      drop(this: any) { this.rows = []; },
    });
    root.querySelectorAll("button")[1].click();
    await settle();
    expect(log).toEqual(["b", 1]);
    root.querySelectorAll("button")[0].click();
    act((s) => { s.rows = []; });
    await settle();
    expect(log).toEqual(["b", 1, undefined, undefined]);
  });

  it("書きながら自分を登録し直すループは打ち切られ、待っていたものは後の更新で走らない", async () => {
    let n = 0;
    const { act } = await bound(`<b data-wcs="textContent: count"></b><i data-wcs="textContent: other"></i>`, { count: 0, other: 0 });
    act((s) => { const again = () => { n++; s.count++; s.$afterRender(again); }; s.$afterRender(again); });
    await settle();
    const ran = n;
    expect(ran).toBeGreaterThan(90);
    expect(ran).toBeLessThan(110);
    expect(error.mock.calls.some((c) => String(c[0]).includes("render chain depth limit"))).toBe(true);
    act((s) => { s.other++; });
    await settle();
    expect(n).toBe(ran);
  });

  it("何も書かずに自分を登録し直すループも打ち切られる", async () => {
    let n = 0;
    const { act } = await bound("", { a: 1 });
    act((s) => { const again = () => { if (++n < 1000) s.$afterRender(again); }; s.$afterRender(again); });
    await settle();
    expect(n).toBeLessThan(110);
  });

  it("要素が外れると、待っていたものは捨てる", async () => {
    const log: string[] = [];
    const { h, act } = await bound("", { a: 1 });
    act((s) => s.$afterRender(() => log.push("gone")));
    h.remove();
    await settle();
    expect(log).toEqual([]);
  });

  it("サーバーでの描画では走らない", async () => {
    const log: string[] = [];
    document.documentElement.setAttribute("data-wcs-server", "");
    const { act } = await bound("", { a: 1 });
    act((s) => s.$afterRender(() => log.push("server")));
    await settle();
    expect(log).toEqual([]);
  });

  it("$connectedCallback から: 束縛が画面に出た後に走る", async () => {
    const log: unknown[] = [];
    await bound(`<template data-wcs="for: rows"><p data-wcs="textContent: ."></p></template>`, {
      rows: [] as string[],
      $connectedCallback(this: any) {
        const page = this.$stateElement.getRootNode();
        this.rows = ["a", "b"];
        this.$afterRender(() => log.push(page.querySelectorAll("p").length));
      },
    });
    await settle();
    expect(log).toEqual([2]);
  });

  it("ボリュームのメソッドと、親に書くマウントした部品から: 書いたものが画面に出た後に走る", async () => {
    const log: unknown[] = [];
    const tag = `after-part-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      connectedCallback() {
        if (this.shadowRoot) return;
        this.attachShadow({ mode: "open" }).innerHTML = `<wcs-state bind-component="state"></wcs-state><b data-wcs="textContent: user.name"></b>`;
      }
      state = {
        user: { name: "x" },
        rename(this: any) { this["user.name"] = "new"; this.$afterRender(() => log.push(root.querySelector("i")!.textContent, root.querySelector(tag)!.shadowRoot!.querySelector("b")!.textContent)); },
      };
    });
    const { root } = await bound(
      `<wcs-state mount="cart"></wcs-state><u data-wcs="textContent: cart.n; onclick: cart.inc"></u><i data-wcs="textContent: person.name"></i><${tag} data-wcs="state.user: person"></${tag}>`,
      { person: { name: "old" } },
    );
    (root.querySelector("wcs-state[mount]") as any).setInitialState({ n: 1, inc(this: any) { this.n++; this.$afterRender(() => log.push(root.querySelector("u")!.textContent)); } });
    await settle();
    (root.querySelector("u") as HTMLElement).click();
    await settle();
    expect(log).toEqual(["2"]);
    (root.querySelector(tag) as any).state.rename();
    await settle();
    expect(log).toEqual(["2", "new", "new"]);
  });

  it("ビュー遷移の仲裁役が適用を遅らせても、適用した後に走る", async () => {
    const key = Symbol.for("wcstack.transition-runner");
    let go: (() => void) | null = null;
    const log: unknown[] = [];
    const { root, act } = await bound(`<template data-wcs="if: on"><p>x</p></template>`, { on: false });
    (globalThis as any)[key] = { protocol: "wcs-transition-runner", version: 1, accepts: () => true, run: (m: () => void) => new Promise<void>((r) => { go = () => { m(); r(); }; }) };
    try {
      act((s) => { s.on = true; s.$afterRender(() => log.push(root.querySelectorAll("p").length)); });
      await settle();
      expect(go).not.toBeNull();
      expect(log).toEqual([]);
      go!();
      await settle();
      expect(log).toEqual([1]);
    } finally {
      delete (globalThis as any)[key];
    }
  });
});
