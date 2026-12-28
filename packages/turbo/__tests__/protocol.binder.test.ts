import { afterEach, describe, expect, it, vi } from "vitest";
import { BINDER_KEY, bindSubtree, flushPendingBinds, getBinder, wasBoundBy } from "../src/protocol/binder";

/** 生成された写し（protocol/binder.ts）が、このパッケージの中でも約束どおりに動くこと。 */
const slot = globalThis as unknown as Record<symbol, unknown>;
const install = (binder: unknown) => { slot[BINDER_KEY] = binder; };
const node = () => document.body.appendChild(document.createElement("p"));

afterEach(() => {
  delete slot[BINDER_KEY];
  delete slot[Symbol.for("wcstack.binder.pending")];
  document.body.innerHTML = "";
});

describe("binder の写し", () => {
  it.each([[null], [{ protocol: "other" }], [{ protocol: "wcs-binder", version: 0 }], [{ protocol: "wcs-binder", version: "1" }], [{ protocol: "wcs-binder", version: 1 }]])("話の通じない binder は無いものとする: %o", (binder) => {
    install(binder);
    expect(getBinder()).toBeNull();
  });

  it("binder が無い間は 1 回ずつ預かり、後から来た binder に、文書の中にあるものだけを渡す", () => {
    const [a, b, c] = [node(), node(), node()];
    for (const n of [a, a, b]) expect(bindSubtree(n)).toBe(false);
    a.remove();
    bindSubtree(c);
    flushPendingBinds();
    b.remove();
    const bind = vi.fn();
    install({ protocol: "wcs-binder", version: 1, bind });
    flushPendingBinds();
    flushPendingBinds();
    expect(bind.mock.calls).toEqual([[c]]);
    expect([wasBoundBy(a), wasBoundBy(b), wasBoundBy(c)]).toEqual([false, false, true]);
  });
});
