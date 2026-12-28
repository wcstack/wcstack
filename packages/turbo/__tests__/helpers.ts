import { vi } from "vitest";
import { BINDER_KEY } from "../src/protocol/binder";

/** @wcstack/state の代わり: 頁の `<wcs-state>` に createState を付け、binder を置く。 */
export function fakeState(data: Record<string, any>) {
  const root = document.querySelector("wcs-state:not([mount])") as any;
  if (root) root.createState = (_mode: string, fn: (s: any) => void) => fn(new Proxy(data, {
    get: (t, path: string) => {
      const value = path.split(".").reduce((v: any, k) => v?.[k], t);
      if (value === undefined && path === "missing") throw new Error("not declared");
      return value;
    },
    set: (t, path: string, value) => {
      const keys = path.split(".");
      const last = keys.pop()!;
      keys.reduce((v: any, k) => v[k], t)[last] = value;
      return true;
    },
  }));
  const binder = { protocol: "wcs-binder", version: 2, bind: vi.fn(), release: vi.fn() };
  (globalThis as any)[BINDER_KEY] = binder;
  return binder;
}

export function fire(type: string, detail: Record<string, any> = {}, target: EventTarget = document): CustomEvent {
  const event = new CustomEvent(type, { bubbles: true, cancelable: true, detail });
  target.dispatchEvent(event);
  return event;
}

export const body = (html: string): HTMLElement => {
  const el = document.createElement("body");
  el.innerHTML = html;
  return el;
};
