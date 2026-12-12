/**
 * What a page finds in a browser's window and not in this process.
 *
 * - **Globals.** In a browser `globalThis` is the window; here it is Node's. `installDom()` sets the
 *   names `@wcstack/state` needs. A page's own code, and the elements that keep to the global names
 *   (`<wcs-storage>`: `localStorage`, `addEventListener`), need the rest.
 * - **Dialogs.** happy-dom has no `alert()` / `confirm()` / `prompt()`. They are answered at once, as
 *   they block the page in a browser: accepted, or dismissed when the caller said so beforehand.
 * - **The address.** A page that moves its address itself (`history.pushState()`, a fragment, Back) is
 *   still there; a link or a form that asks for another page is not obeyed — the host does not load
 *   one — and happy-dom moves the address all the same. The two are told apart here, and the address
 *   put back in the second case.
 */

export type DialogAnswer = "accept" | "dismiss";

export interface PageWindow {
  /** Sets the address of a page about to be opened. It is the first entry of its history. */
  openAt(url: string): void;
  /** The page's address: path, query and fragment. */
  address(): string;
  /**
   * The other page a link, a form or the page's code asked for since the last call, or `null`: the
   * path, query and fragment of one of the same site, else the whole URL.
   */
  takeLeave(): string | null;
  /** Back (below 0) or forward in the page's own history. Throws when it has no such entry. */
  go(steps: number): void;
  /** How the dialogs opened from now on are answered. */
  answerDialogs(answer: DialogAnswer): void;
  /** Takes the globals out again. */
  restore(): void;
}

export interface PageWindowOptions {
  /** Hears of each dialog, and how it was answered: `confirm("Delete it?") → OK`. */
  readonly onDialog: (text: string) => void;
}

/**
 * Names Node has too, where the page must get the window's: the page's `Event` is the window's, and
 * Node's `EventTarget` refuses it; Node's `navigator` has no `onLine`, and its `localStorage` (behind
 * a flag, or from Node 25 on) is a file.
 */
const WINDOWS_OWN = ["EventTarget", "navigator", "localStorage", "sessionStorage"];

/**
 * Names of the window that stay out: `on…` handlers, which would do nothing as globals; happy-dom's
 * own; what would end the window; and `XMLHttpRequest`, which would reach a real network.
 */
const KEPT_OUT = /^on|^(?:happyDOM|GLOBAL|root|close|closed|constructor)$|^XMLHttpRequest/;

/**
 * Node's `FormData`, which takes Node's `Blob` — the page's — and also reads a form, as the window's
 * does: `new FormData(event.target)`. (A file field comes as an empty file: nobody chose one here.)
 */
function formDataOf(window: { FormData: typeof FormData }): typeof FormData {
  const Native = globalThis.FormData;
  return class FormData extends Native {
    constructor(form?: HTMLFormElement, submitter?: HTMLElement | null) {
      super();
      if (form === undefined) return;
      for (const [name, value] of new window.FormData(form, submitter)) {
        if (typeof value === "string") this.append(name, value);
        else this.append(name, new File([], value.name, { type: value.type }));
      }
    }
  };
}

/** The names the window has, its prototypes' too. */
function namesOf(window: object): Set<string> {
  const names = new Set<string>();
  for (let o: object | null = window; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const name of Object.getOwnPropertyNames(o)) names.add(name);
  }
  return names;
}

/** Puts the window's names on `globalThis`. Returns the function that takes them off. */
function installNames(window: Record<string, unknown>): () => void {
  const global = globalThis as unknown as Record<string, unknown>;
  const before = new Map<string, PropertyDescriptor | undefined>();
  for (const name of namesOf(window)) {
    if (KEPT_OUT.test(name) || (name in global && !WINDOWS_OWN.includes(name))) continue;
    before.set(name, Object.getOwnPropertyDescriptor(global, name));
    const value = window[name];
    Object.defineProperty(global, name, {
      configurable: true,
      enumerable: false,
      ...(typeof value === "function"
        // a class as it is; a function of the window called without it (`addEventListener("resize", …)`)
        ? { writable: true, value: /^[a-z]/.test(name) ? (value as (...args: unknown[]) => unknown).bind(window) : value }
        // a value that changes (`scrollY`), and one the page may set
        : { get: () => window[name], set: (next: unknown) => { window[name] = next; } }),
    });
  }
  before.set("FormData", Object.getOwnPropertyDescriptor(global, "FormData"));
  Object.defineProperty(global, "FormData", { configurable: true, enumerable: false, writable: true, value: formDataOf(window as never) });
  return () => {
    for (const [name, descriptor] of before) {
      if (descriptor === undefined) delete global[name];
      else Object.defineProperty(global, name, descriptor);
    }
  };
}

/** One at a time in a process, after `installDom()`. */
export function equipWindow({ onDialog }: PageWindowOptions): PageWindow {
  const win = window as unknown as Record<string, unknown> & { happyDOM: { setURL(url: string): void } };

  let answer: DialogAnswer = "accept";
  const dialog = (call: string, accepted: unknown, dismissed: unknown) => (message: unknown = "", preset: unknown = ""): unknown => {
    const ok = answer === "accept";
    const result = ok ? (call === "prompt" ? String(preset) : accepted) : dismissed;
    const said = call === "alert" ? "" : ` → ${ok ? (call === "prompt" ? JSON.stringify(result) : "OK") : "Cancel"}`;
    onDialog(`${call}(${JSON.stringify(String(message))})${said}`);
    return result;
  };
  win.alert = dialog("alert", undefined, undefined);
  win.confirm = dialog("confirm", true, false);
  win.prompt = dialog("prompt", "", null);

  // The page's own entries: 0 is the address it was opened at. happy-dom's history goes on across the
  // pages opened one after the other, and Back would reach into the one before.
  let entry = 0;
  let last = 0;
  /** The address the page gave itself last. */
  let own = window.location.href;
  let leave: string | null = null;
  const { history, location } = window;
  const move = (steps: number): boolean => {
    const to = entry + steps;
    if (steps === 0 || to < 0 || to > last) return false;
    entry = to;
    (Object.getPrototypeOf(history) as History).go.call(history, steps);
    own = location.href;
    return true;
  };
  const { pushState, replaceState } = Object.getPrototypeOf(history) as History;
  Object.assign(history, {
    pushState(...args: Parameters<History["pushState"]>) {
      pushState.apply(history, args);
      last = ++entry;
      own = location.href;
    },
    replaceState(...args: Parameters<History["replaceState"]>) {
      replaceState.apply(history, args);
      own = location.href;
    },
    back: () => { move(-1); },
    forward: () => { move(1); },
    go: (steps = 0) => { move(steps); },
  });

  /** Looks where the address is: moved by the page itself, or by a request for another page. */
  const look = (): void => {
    if (location.href === own) return;
    const [here] = own.split("#");
    if (location.href.split("#")[0] === here) {
      // a fragment: a new entry of the same page
      last = ++entry;
      own = location.href;
      return;
    }
    leave = location.href;
    win.happyDOM.setURL(own);
  };

  // (several fragments in one turn are several entries)
  window.addEventListener("hashchange", look);

  const removeNames = installNames(win);

  return {
    openAt(url) {
      replaceState.call(history, null, "", url);
      own = location.href;
      entry = last = 0;
      leave = null;
    },
    address() {
      look();
      return `${location.pathname}${location.search}${location.hash}`;
    },
    takeLeave() {
      look();
      if (leave === null) return null;
      const asked = new URL(leave);
      leave = null;
      return asked.origin === location.origin ? `${asked.pathname}${asked.search}${asked.hash}` : asked.href;
    },
    go(steps) {
      look();
      if (!Number.isInteger(steps) || !move(steps)) {
        throw new Error(`"steps" must lead to an entry of the page's history: it has ${entry} back and ${last - entry} forward; got ${JSON.stringify(steps)}.`);
      }
    },
    answerDialogs(next) {
      answer = next;
    },
    restore: removeNames,
  };
}
