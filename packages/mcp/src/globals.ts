/**
 * In a browser `globalThis` is the window; here it is Node's, and the window is an object beside it.
 * `installDom()` sets the names `@wcstack/state` needs. A page's own code, and the elements that keep to
 * the global names (`<wcs-storage>`: `localStorage`, `addEventListener`), need the rest, and they need
 * the two to be one: `window.App = {}` and then `App`, a `var` and then `window.…`, a `fetch` the page
 * wrapped on the window.
 *
 * - A name the window has from the start is an accessor on `globalThis`: the window's value as it is now.
 *   A name Node has too stays Node's until the page puts another on the window.
 * - A name the page adds to one of the two is found on the other at once, through the prototype of each.
 */

import { internalValues } from "./internals.js";

/**
 * Names Node has too, where the page must get the window's: the page's `Event` is the window's, and
 * Node's `EventTarget` refuses it; Node's `navigator` has no `onLine`, and its `localStorage` (behind
 * a flag, or from Node 25 on) is a file.
 */
const WINDOWS_OWN = ["EventTarget", "navigator", "localStorage", "sessionStorage"];

/** Names of the window that stay out: happy-dom's own; what would end the window; and `XMLHttpRequest`, which would reach a real network. */
const KEPT_OUT = /^(?:happyDOM|GLOBAL|root|close|closed|constructor)$|^XMLHttpRequest/;

/** Names only Node has: the page's, on the window, once its code has set them. */
const NODES_OWN = ["process", "Buffer", "global"];

/**
 * Node's `FormData`, which takes Node's `Blob` — the page's — and also reads a form, as the window's
 * does: `new FormData(event.target)`. (A file field comes as an empty file: nobody chose one here.)
 */
function formDataOf(window: { FormData: typeof FormData }): typeof FormData {
  const Native = globalThis.FormData;
  const Windows = window.FormData;
  return class FormData extends Native {
    constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
      super();
      if (form === undefined) return;
      for (const [name, value] of new Windows(form, submitter)) {
        if (typeof value === "string") this.append(name, value);
        else this.append(name, new File([], value.name, { type: value.type }));
      }
      for (const [name, value] of internalValues(form)) this.append(name, value instanceof Blob ? value : String(value));
    }
  };
}

/** The names an object has, its prototypes' too. */
function namesOf(object: object): Set<string> {
  const names = new Set<string>();
  for (let o: object | null = object; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  }
  return names;
}

type Names = Record<string, unknown>;

/** Puts an object's names within reach of another: after its own, and before its prototype's. */
function reach(from: Names, to: Names, isShared: (name: string) => boolean): void {
  const above = Object.getPrototypeOf(from) as object;
  const found = (key: string | symbol): key is string => typeof key === "string" && isShared(key) && Object.hasOwn(to, key);
  Object.setPrototypeOf(from, new Proxy(above, {
    // (`instanceof` goes on with the prototype itself)
    getPrototypeOf: (target) => target,
    has: (target, key) => Reflect.has(target, key) || found(key),
    get(target, key, receiver): unknown {
      const value: unknown = Reflect.get(target, key, receiver);
      return value === undefined && !Reflect.has(target, key) && found(key) ? to[key] : value;
    },
    set(target, key, value, receiver) {
      if (Reflect.has(target, key) || !found(key)) return Reflect.set(target, key, value, receiver);
      to[key] = value;
      return true;
    },
  }));
}

export interface JoinedGlobals {
  /** Runs a script of the page. What it declares goes with `remove()`. */
  run(script: () => void): void;
  /** Takes the window's names, and the scripts', off `globalThis` again. */
  remove(): void;
}

/** Makes one of a window and `globalThis`, as far as a page can tell. */
export function joinGlobals(window: Names): JoinedGlobals {
  const global = globalThis as unknown as Names;
  const before = new Map<string, PropertyDescriptor | undefined>();
  /** `value`: what the name is as long as the window's is the one it came with. */
  const lay = (name: string, value: unknown): void => {
    const native = window[name];
    before.set(name, Object.getOwnPropertyDescriptor(global, name));
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: false,
      get: () => {
        const now = window[name];
        return typeof native === "function" && now === native ? value : now;
      },
      set: (next: unknown) => { window[name] = next; },
    });
  };
  for (const name of namesOf(window)) {
    if (KEPT_OUT.test(name)) continue;
    const value = window[name];
    if (!(name in global) || WINDOWS_OWN.includes(name)) {
      // a class as it is; a function of the window is called without it (`addEventListener("resize", …)`)
      lay(name, typeof value === "function" && /^[a-z]/.test(name) ? (value as (...args: unknown[]) => unknown).bind(window) : value);
    } else if (name === "FormData") lay(name, formDataOf(window as never));
    else if (typeof value === "function" && typeof global[name] === "function") lay(name, global[name]);
  }

  const windows = new Set(Object.getOwnPropertyNames(window));
  const nodes = new Set(Object.getOwnPropertyNames(global));
  const nodesOwn = new Map(NODES_OWN.map((name) => [name, global[name]]));
  const prototypes = [[global, Object.getPrototypeOf(global)], [window, Object.getPrototypeOf(window)]] as [object, object][];
  reach(global, window, (name) => !windows.has(name));
  reach(window, global, (name) => (nodesOwn.has(name) ? nodesOwn.get(name) !== global[name] : !nodes.has(name)));

  const declared = new Set<string>();
  return {
    run(script) {
      const there = new Set(Object.getOwnPropertyNames(global));
      try {
        script();
      } finally {
        for (const name of Object.getOwnPropertyNames(global)) if (!there.has(name)) declared.add(name);
      }
    },
    remove() {
      for (const [object, prototype] of prototypes) Object.setPrototypeOf(object, prototype);
      // (a script's `var` cannot be deleted)
      for (const name of declared) Reflect.deleteProperty(global, name);
      for (const name of NODES_OWN) if (global[name] !== nodesOwn.get(name)) global[name] = nodesOwn.get(name);
      for (const [name, descriptor] of before) {
        if (descriptor === undefined) Reflect.deleteProperty(global, name);
        else Object.defineProperty(global, name, descriptor);
      }
    },
  };
}
