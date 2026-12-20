/**
 * In a browser `globalThis` is the window; here it is Node's, and the window is an object beside it.
 * `installDom()` sets the names `@wcstack/state` needs. A page's own code, and the elements that keep to
 * the global names (`<wcs-storage>`: `localStorage`, `addEventListener`), need the rest, and they need
 * the two to be one: `window.App = {}` and then `App`, a `var` and then `window.…`, a `fetch` the page
 * wrapped on the window.
 *
 * - A name the window has from the start is an accessor on `globalThis`: the window's value as it is now.
 *   A name Node has too stays Node's until the page puts another on the window.
 * - A name the page puts on the window is one of `globalThis` from then on; one it declares, or puts on
 *   `globalThis`, is found on the window. (Not the other way round too: with anything between `globalThis`
 *   and its end, an assignment to a name nobody declared would work in a module.)
 * - Names only Node has are not there for the page's code: `typeof process` is "undefined" to it, and
 *   Node's own code, and the packages beside the page, have them as ever.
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

/** Names only Node has. The page's code may set one, and has its own then. */
const NODES_OWN = ["process", "Buffer", "global", "setImmediate", "clearImmediate"];

/** Whether the code that asked for a name — `depth` calls up — is the page's: a module or a script with its mark, or an inline state. */
function isAskedByPage(depth: number): boolean {
  const { stackTraceLimit, prepareStackTrace } = Error;
  Error.stackTraceLimit = depth + 1;
  // (as V8 has it, whatever a test's runner makes of one)
  Error.prepareStackTrace = undefined as never;
  const { stack = "" } = new Error("");
  Error.stackTraceLimit = stackTraceLimit;
  Error.prepareStackTrace = prepareStackTrace;
  return /[?&]wcs-mount=\d|\(?data:text\/javascript/.test(stack.split("\n").at(depth + 1) ?? "");
}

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

export interface JoinedGlobals {
  /** Runs a script of the page. What it declares goes with `remove()`. */
  run(script: () => void): void;
  /** Does what gives the window the name of an element (its id). */
  naming(work: () => void): void;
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

  const { defineProperty, defineProperties } = Object;
  const nodes = new Set(Object.getOwnPropertyNames(global));
  /** What the page made of the names only Node has. */
  const pages = new Map<string, unknown>();
  for (const name of NODES_OWN) {
    const native = Object.getOwnPropertyDescriptor(global, name);
    if (native === undefined) continue;
    const { get, set, value } = native;
    const nodesValue = get === undefined ? (): unknown => value : get.bind(global);
    before.set(name, native);
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: false,
      get: () => (isAskedByPage(2) ? pages.get(name) : nodesValue()),
      set: (next: unknown) => {
        if (isAskedByPage(2)) pages.set(name, next);
        else if (set !== undefined) set.call(global, next);
      },
    });
  }

  /** The names that `globalThis` has of the window. */
  const shared = new Set<string>();
  /** Those of them that name an element, by its id. */
  const elements = new Set<string>();
  let isNaming = false;
  /** Makes a name that the page gave the window one of `globalThis`. */
  const share = (name: string): void => {
    if (KEPT_OUT.test(name) || !Object.hasOwn(window, name)) return;
    if (NODES_OWN.includes(name)) pages.set(name, window[name]);
    if (Object.hasOwn(global, name)) return;
    shared.add(name);
    before.set(name, undefined);
    const isElement = isNaming;
    if (isElement) elements.add(name);
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: true,
      get: () => window[name],
      set(next: unknown) {
        if (!isElement) window[name] = next;
        // (`var list = document.getElementById("list")`: a variable of the page's, that stays when the element goes)
        else own(name, { configurable: true, enumerable: true, writable: true, value: next });
      },
    });
  };
  /** Makes the name of an element one of the page's own. */
  const own = (name: string, descriptor?: PropertyDescriptor): void => {
    elements.delete(name);
    shared.delete(name);
    Reflect.deleteProperty(window, name);
    if (descriptor !== undefined) defineProperty(global, name, descriptor);
  };
  // What the window has not itself comes up to its prototype: a new name, or one that `globalThis` has.
  const above = Object.getPrototypeOf(window) as object;
  const isGlobals = (key: string | symbol): key is string => typeof key === "string" && (NODES_OWN.includes(key) ? pages.has(key) : !nodes.has(key) && !shared.has(key) && Object.hasOwn(global, key));
  const valueOf = (key: string): unknown => (pages.has(key) ? pages.get(key) : global[key]);
  Object.setPrototypeOf(window, new Proxy(above, {
    // (`instanceof` goes on with the prototype itself)
    getPrototypeOf: (target) => target,
    has: (target, key) => Reflect.has(target, key) || isGlobals(key),
    get(target, key, receiver): unknown {
      const value: unknown = Reflect.get(target, key, receiver);
      return value === undefined && !Reflect.has(target, key) && isGlobals(key) ? valueOf(key) : value;
    },
    set(target, key, value, receiver) {
      if (!Reflect.has(target, key) && isGlobals(key)) {
        if (pages.has(key)) pages.set(key, value);
        else global[key] = value;
        return true;
      }
      const done = Reflect.set(target, key, value, receiver);
      if (receiver === window && typeof key === "string") share(key);
      return done;
    },
  }));
  // … and one that is defined does not.
  const reflectDefine = Reflect.defineProperty;
  Object.defineProperty = ((target: object, key: PropertyKey, descriptor: PropertyDescriptor): object => {
    defineProperty(target, key, descriptor);
    if (target === window && typeof key === "string") share(key);
    return target;
  }) as typeof defineProperty;
  Object.defineProperties = ((target: object, descriptors: PropertyDescriptorMap): object => {
    defineProperties(target, descriptors);
    if (target === window) for (const key of Object.keys(descriptors)) share(key);
    return target;
  }) as typeof defineProperties;
  Reflect.defineProperty = (target, key, descriptor) => {
    const done = reflectDefine(target, key, descriptor);
    if (done && target === window && typeof key === "string") share(key);
    return done;
  };

  const declared = new Set<string>();
  return {
    run(script) {
      const there = new Set(Object.getOwnPropertyNames(global));
      try {
        script();
      } finally {
        for (const name of Object.getOwnPropertyNames(global)) if (!there.has(name) && !before.has(name)) declared.add(name);
        // (`function list() {}`, where an element has that id)
        for (const name of [...elements]) if (Object.getOwnPropertyDescriptor(global, name)?.value !== undefined) own(name);
      }
    },
    naming(work) {
      isNaming = true;
      try {
        work();
      } finally {
        isNaming = false;
      }
    },
    remove() {
      Object.assign(Object, { defineProperty, defineProperties });
      Reflect.defineProperty = reflectDefine;
      Object.setPrototypeOf(window, above);
      // (a script's `var` cannot be deleted)
      for (const name of declared) Reflect.deleteProperty(global, name);
      for (const [name, descriptor] of before) {
        if (descriptor === undefined) Reflect.deleteProperty(global, name);
        else Object.defineProperty(global, name, descriptor);
      }
    },
  };
}
