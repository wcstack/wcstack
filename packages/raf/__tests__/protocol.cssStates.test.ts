// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/css-states.test.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

import { describe, it, expect } from "vitest";
import { attachCssStates, readDebugStates, wireCssStates } from "../src/protocol/cssStates.js";

function makeFakeInternals(overrides?: Partial<CustomStateSet>): ElementInternals {
  const set = new Set<string>();
  const states = {
    add: (name: string) => { set.add(name); },
    delete: (name: string) => set.delete(name),
    has: (name: string) => set.has(name),
    [Symbol.iterator]: () => set[Symbol.iterator](),
    ...overrides,
  };
  return { states } as unknown as ElementInternals;
}

describe("protocol/css-states", () => {
  it("attachInternals が無い要素では null を返し、readDebugStates は空配列を返す", () => {
    const el = document.createElement("div");
    Object.defineProperty(el, "attachInternals", { value: undefined, configurable: true });
    const internals = attachCssStates(el);
    expect(internals).toBeNull();
    expect(readDebugStates(internals)).toEqual([]);
    // internals === null のとき wireCssStates は何もせず終了する
    expect(() => wireCssStates(el, internals, { "test:ev": () => ({ active: true }) })).not.toThrow();
  });

  it("probe が例外を投げた場合は null を返す", () => {
    const el = document.createElement("div");
    const broken = makeFakeInternals({
      add: () => { throw new DOMException("invalid", "SyntaxError"); },
    });
    Object.defineProperty(el, "attachInternals", { value: () => broken, configurable: true });
    expect(attachCssStates(el)).toBeNull();
  });

  it("正常な attachInternals に対して状態反映・debug-states・スナップショットが動作する", () => {
    const el = document.createElement("div");
    const fake = makeFakeInternals();
    Object.defineProperty(el, "attachInternals", { value: () => fake, configurable: true });

    const internals = attachCssStates(el);
    expect(internals).toBe(fake);
    expect(readDebugStates(internals)).toEqual([]);

    wireCssStates(el, internals, {
      "test:change": (detail) => ({ loading: Boolean(detail) }),
    });

    el.setAttribute("debug-states", "");
    el.dispatchEvent(new CustomEvent("test:change", { detail: true }));
    expect(readDebugStates(internals)).toEqual(["loading"]);
    expect(el.hasAttribute("data-wcs-state-loading")).toBe(true);

    el.dispatchEvent(new CustomEvent("test:change", { detail: false }));
    expect(readDebugStates(internals)).toEqual([]);
    expect(el.hasAttribute("data-wcs-state-loading")).toBe(false);
  });

  it("states.add が例外を投げても never-throw で継続する", () => {
    const el = document.createElement("div");
    let allowProbe = true;
    const flaky = makeFakeInternals({
      add: () => {
        if (allowProbe) return;
        throw new Error("boom");
      },
    });
    Object.defineProperty(el, "attachInternals", { value: () => flaky, configurable: true });

    const internals = attachCssStates(el);
    expect(internals).toBe(flaky);
    allowProbe = false;

    wireCssStates(el, internals, {
      "test:fail": () => ({ error: true }),
    });
    expect(() => el.dispatchEvent(new CustomEvent("test:fail", { detail: true }))).not.toThrow();
  });
});
