/**
 * v5-migration.test.ts — 5.0 で変わることの予告（後付け v5-migration、4.34。docs/v5-direction-2026-11.md §4.1、
 * docs/migration-v5.md）。5.0 は予告したことをどれも既定にしたので、後付けは何も言わず、何も聞かない。最後に残った
 * 最初の同期の 3 つ（保存値・保存の無いキー・真の trigger）も、要素の入力の `initial: "target"` で既定になった
 * （first-sync.test.ts）。後付けそのものは 5.0 で外す。
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, getBindingsReady, installFeatures, v5Migration } from "../src/index";
import { hooks } from "../src/hooks";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([v5Migration]);
  bootstrapState();
});

async function page(html: string, state: Record<string, any>, before?: (root: ShadowRoot) => void) {
  const h = document.createElement(`v5-page-${seq++}`);
  const root = h.attachShadow({ mode: "open" });
  root.innerHTML = `<wcs-state></wcs-state>${html}`;
  before?.(root);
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

/** A wc-bindable element like 5.0's `<wcs-storage>`: `value` and a `trigger`, both held by the element at the first sync. */
function storageLike(): string {
  const tag = `v5-storage-${seq++}`;
  customElements.define(tag, class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [{ name: "value", event: `${tag}:value-changed` }, { name: "trigger", event: `${tag}:trigger-changed` }],
      inputs: [{ name: "storageKey" }, { name: "value", initial: "target" }, { name: "trigger", initial: "target" }],
    };
    value: unknown = undefined;
    trigger = false;
    storageKey = "";
  });
  return tag;
}

describe("後付け v5-migration（5.0 では言うことが無い）", () => {
  it("何も聞かない: どのフックも埋めない", () => {
    expect(hooks.ssrMark).toBeUndefined();
    expect(hooks.written).toBeUndefined();
    expect(hooks.element).toBeUndefined();
    expect(hooks.drained).toBeUndefined();
  });

  it("4.34 が言った最初の同期の 3 つは、5.0 の既定になり、何も言わない: 保存値が勝ち、保存の無いキーは種を残し、真の trigger は走らない", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const tag = storageLike();
      const { read } = await page(
        `<${tag} id="stored" data-wcs="value: prefs"></${tag}><${tag} data-wcs="value: cart"></${tag}><${tag} data-wcs="trigger: goNow"></${tag}>`,
        { prefs: { theme: "light" }, cart: [], goNow: true },
        (root) => { (root.querySelector("#stored") as any).value = { theme: "dark" }; },
      );
      expect(read("prefs")).toEqual({ theme: "dark" });
      expect(read("cart")).toEqual([]);
      expect(read("goNow")).toBe(false);
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("[wcs/v5-migration]"))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
