/**
 * error-callback-report.test.ts — 5.0: a binding's failure reaches reportError() even when the state has
 * `$errorCallback` (engine.ts report; docs/v5-direction-2026-11.md §8 の 15、2026-11-28 の著者の決定。
 * docs/migration-v5.md#error-callback)。4.x はコールバックにだけ渡し、ページのエラーの報告（`window.onerror`）は何も
 * 聞かなかった。
 */
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { bootstrapState, getBindingsReady } from "../src/index";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  bootstrapState();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function page(html: string, state: Record<string, any>) {
  const h = document.createElement(`report-page-${seq++}`);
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

describe("$errorCallback のある state の束縛の失敗（5.0）", () => {
  it("コールバックと reportError() の両方に届く（報告は束縛を書いたとおりに名指し、元のエラーを cause に持つ）", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const seen: [string, string][] = [];
    const { root, write } = await page(`<p data-wcs="textContent: label"></p><span data-wcs="textContent: ok"></span>`, {
      bad: false, ok: "fine",
      get label() { if (this.bad) throw new Error("boom"); return "x"; },
      $errorCallback(error: Error, info: any) { seen.push([info.path, error.message]); },
    });
    await write((s) => { s.bad = true; });
    expect(seen).toEqual([["label", "boom"]]);
    expect(reported).toHaveBeenCalledTimes(1);
    const error = reported.mock.calls[0][0] as Error;
    expect(error.message).toContain(`"prop" "label" "textContent"`);
    expect((error.cause as Error).message).toBe("boom");
    expect(root.querySelector("span")!.textContent).toBe("fine");
  });

  it("投げるコールバックも報告し、コールバックの無い state は今までどおり報告だけ", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const { write } = await page(`<p data-wcs="textContent: label"></p>`, {
      bad: false,
      get label() { if (this.bad) throw new Error("boom"); return "x"; },
      $errorCallback() { throw new Error("callback broke"); },
    });
    await write((s) => { s.bad = true; });
    expect(reported.mock.calls.map((c) => (c[0] as Error).message)).toEqual([expect.stringContaining(`"label"`), "callback broke"]);
    reported.mockClear();
    const plain = await page(`<p data-wcs="textContent: label"></p>`, {
      bad: false,
      get label() { if (this.bad) throw new Error("boom"); return "x"; },
    });
    await plain.write((s) => { s.bad = true; });
    expect(reported).toHaveBeenCalledTimes(1);
  });
});
