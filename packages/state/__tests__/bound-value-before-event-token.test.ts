/**
 * bound-value-before-event-token.test.ts — 1 つの要素の同じイベントを、値の束縛（`errorInfo: info`、`...: all`）と
 * `eventToken.` が聞くとき、書いた順によらず値の束縛が先に受ける（issue #965、dom/wc.ts attachProperty の capture）。
 *
 * イベントは同期なので、`$on` から呼んだコマンドは、外側のイベントが配り終わる前に次のイベントを出す。`eventToken.` が
 * 先だと、後ろの値の束縛が最後に古い値を書いた。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

/** `<wcs-fetch>` の形: `run(ok)` は前の失敗を消し、失敗なら知らせる。`url` を渡すと、その場で 1 度知らせる。 */
function runner(bubbles = true): string {
  const tag = `bvt-runner-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable", version: 1,
      properties: [{ name: "failure", event: "bvt:failure" }, { name: "ready", event: "bvt:ready" }],
      inputs: [{ name: "url" }],
      commands: [{ name: "run" }],
    };
    failure: string | null = null;
    ready: string | null = null;
    #url: string | null = null;
    get url(): string | null { return this.#url; }
    set url(v: string | null) { this.#url = v; this.#tell("ready", v); }
    run(ok: boolean): void {
      if (this.failure !== null) this.#tell("failure", null);
      if (!ok) this.#tell("failure", "refused");
    }
    #tell(name: "failure" | "ready", v: string | null): void {
      this[name] = v;
      this.dispatchEvent(new CustomEvent(`bvt:${name}`, { detail: v, bubbles }));
    }
  });
  return tag;
}

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`bvt-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = root.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(h);
  await el.connectedCallbackPromise;
  await getBindingsReady(root);
  await flush();
  const read = (path: string): unknown => {
    let v: unknown;
    el.createState("readonly", (s: any) => { v = s[path]; });
    return v;
  };
  return { root, read };
}

const orders: [string, string, string][] = [
  ["eventToken. が先、値が後", "eventToken.failure: failed; failure: all.failure", "all.failure"],
  ["値が先、eventToken. が後", "failure: all.failure; eventToken.failure: failed", "all.failure"],
  ["eventToken. が先、spread が後", "eventToken.failure: failed; ...: all", "all.failure"],
  ["spread が先、eventToken. が後", "...: all; eventToken.failure: failed", "all.failure"],
];

describe("値の束縛は、eventToken. より先にイベントを受ける（#965）", () => {
  it.each(orders)("%s: $on の中で再試行して成功したら、束ねた失敗は消える", async (_name, binds, path) => {
    const tag = runner();
    const { root, read } = await page(`<${tag} data-wcs="command.run: $command.retry; ${binds}"></${tag}>`, {
      all: { failure: null, ready: null, url: "/a" },
      $commandTokens: ["retry"], $eventTokens: ["failed"],
      $on: { failed(s: any, e: CustomEvent) { if (e.detail !== null) s.$command.retry.emit(true); } },
    });
    const el = root.querySelector(tag) as any;
    el.run(false);
    await flush();
    expect(el.failure).toBeNull();
    expect(read(path)).toBeNull();
  });

  it.each(orders)("%s: $on の中で読む値は、そのイベントのもの", async (_name, binds, path) => {
    const tag = runner();
    const seen: unknown[] = [];
    const { root } = await page(`<${tag} data-wcs="${binds}"></${tag}>`, {
      all: { failure: null, ready: null, url: "/a" },
      $eventTokens: ["failed"],
      $on: { failed(s: any, e: CustomEvent) { seen.push([s[path], e.detail]); } },
    });
    const el = root.querySelector(tag) as any;
    el.run(false);
    el.run(true);
    expect(seen).toEqual([["refused", "refused"], [null, null]]);
  });

  it("付ける順は書いた順のまま: 先に書いた eventToken. は、後の入力がその場で出すイベントを聞く", async () => {
    const tag = runner();
    const heard: unknown[] = [];
    await page(`<${tag} data-wcs="eventToken.ready: told; url: where"></${tag}>`, {
      where: "/a", $eventTokens: ["told"], $on: { told(_s: any, e: CustomEvent) { heard.push(e.detail); } },
    });
    expect(heard).toEqual(["/a"]);
  });

  // capture は、バブリングしない子孫のイベントも通る
  it.each([true, false])("中にある同じ要素のイベントは、外側の束縛に書かない（bubbles: %s）", async (bubbles) => {
    const tag = runner(bubbles);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { root, read } = await page(`<${tag} id="outer" data-wcs="failure: outer"><${tag} id="inner" data-wcs="failure: inner"></${tag}></${tag}>`, { outer: null, inner: null });
    (root.querySelector("#inner") as any).run(false);
    expect([read("outer"), read("inner")]).toEqual([null, "refused"]);
    (root.querySelector("#outer") as any).run(false);
    (root.querySelector("#inner") as any).run(true);
    expect([read("outer"), read("inner")]).toEqual(["refused", null]);
    warn.mockRestore();
  });
});
