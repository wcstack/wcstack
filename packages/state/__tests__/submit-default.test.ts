/**
 * submit-default.test.ts — 5.0: `onsubmit:` は、HTML が送り先も送り方も書いていないフォームの送信を防ぐ
 * （dom/plan.ts の sends。docs/v5-direction-2026-11.md §8 の 6、docs/migration-v5.md#submit-default）。
 *
 * 書いているのは、フォームの `action` / `method` と、送ったボタンの `formaction` / `formmethod`。どれも無いフォームは
 * ページ自身の URL へ送られる — 読み直されるか、router があれば欄（パスワードも）が URL と履歴に載る。止めない書き方は
 * 足さない（送らせたいフォームは `method="get"` か `action` を書く）。`#prevent` はどのフォームも防ぐ。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, delegation, getBindingsReady, installFeatures } from "../src/index";
import { engines } from "../src/dom/mount";

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  installFeatures([delegation]);
  bootstrapState();
});

// (a submit does not leave a shadow root: these pages are the document's)
let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  engines.delete(document);
});

async function page(html: string, state: Record<string, any>) {
  host = document.createElement("div");
  host.innerHTML = `<wcs-state></wcs-state>${html}`;
  const el = host.querySelector("wcs-state") as any;
  el.setInitialState(state);
  document.body.appendChild(host);
  await el.connectedCallbackPromise;
  await getBindingsReady(document);
  await flush();
  const read = <T>(fn: (s: any) => T): T => {
    let out!: T;
    el.createState("readonly", (s: any) => { out = fn(s); });
    return out;
  };
  return { host, read };
}

/** Dispatches a submit on `#id` (from `submitter`): whether the browser would send it — not prevented. */
const sent = (id: string, submitter?: string): boolean =>
  host!.querySelector(`#${id}`)!.dispatchEvent(new SubmitEvent("submit", {
    bubbles: true,
    cancelable: true,
    submitter: submitter === undefined ? null : host!.querySelector(`#${submitter}`) as HTMLElement,
  }));

describe("5.0: onsubmit: は、送り先も送り方も書いていないフォームの送信を防ぐ", () => {
  it("action も method も無いフォーム: 防ぎ、ハンドラは走る", async () => {
    const { read } = await page(`<form id="f" data-wcs="onsubmit: save"><button>go</button></form>`, { saved: 0, save() { this.saved++; } });
    expect(sent("f")).toBe(false);
    expect(read((s) => s.saved)).toBe(1);
  });

  it("action・method（dialog も）のあるフォームは、今までどおり送る", async () => {
    await page(
      `<form id="a" action="/x" data-wcs="onsubmit: keep"></form>` +
      `<form id="m" method="post" data-wcs="onsubmit: keep"></form>` +
      `<form id="d" method="dialog" data-wcs="onsubmit: keep"></form>`,
      { keep() {} },
    );
    expect([sent("a"), sent("m"), sent("d")]).toEqual([true, true, true]);
  });

  it("送ったボタンの formaction・formmethod も、送り先・送り方として数える（ほかのボタンなら防ぐ）", async () => {
    await page(
      `<form id="f" data-wcs="onsubmit: keep"><button id="fa" formaction="/y">a</button><button id="fm" formmethod="get">m</button><button id="b">b</button></form>`,
      { keep() {} },
    );
    expect([sent("f", "fa"), sent("f", "fm"), sent("f", "b")]).toEqual([true, true, false]);
  });

  it("#prevent は action のあるフォームも防ぐ", async () => {
    await page(`<form id="a" action="/x" data-wcs="onsubmit#prevent: keep"></form>`, { keep() {} });
    expect(sent("a")).toBe(false);
  });

  it("ハンドラが投げても、送信は防いだまま", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await page(`<form id="f" data-wcs="onsubmit: boom"></form>`, { boom() { throw new Error("boom"); } });
    expect(sent("f")).toBe(false);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("フォームを囲む要素の onsubmit: も、送られたフォームを見る", async () => {
    await page(
      `<div data-wcs="onsubmit: keep"><form id="bare"></form><form id="named" action="/x"></form></div>`,
      { keep() {} },
    );
    expect([sent("bare"), sent("named")]).toEqual([false, true]);
  });

  it("onsubmit#delegate:（root で聞く）も同じに防ぐ", async () => {
    await page(`<form id="f" data-wcs="onsubmit#delegate: keep"></form><form id="a" action="/x" data-wcs="onsubmit#delegate: keep"></form>`, { keep() {} });
    expect([sent("f"), sent("a")]).toEqual([false, true]);
  });

  it("submit でないイベントは防がない", async () => {
    await page(`<form id="f" data-wcs="onreset: keep"></form>`, { keep() {} });
    expect(host!.querySelector("#f")!.dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }))).toBe(true);
  });
});
