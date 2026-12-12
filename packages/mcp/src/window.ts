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
  /** Empties what the pages of the site stored: `localStorage`, `sessionStorage`, the cookies their code can see. */
  clearStored(): void;
  /** The page's address: path, query and fragment. */
  address(): string;
  /**
   * The other page a link, a form or the page's code asked for since the last call, or `null`: the
   * path, query and fragment of one of the same site, else the whole URL.
   */
  takeLeave(): string | null;
  /** Back (below 0) or forward in the page's own history. Throws when it has no such entry. */
  go(steps: number): void;
  /** Takes out the listeners the page's own modules put on the window, the document, `<html>` and `<body>`, which outlive it here. */
  dropListeners(): void;
  /** How the dialogs opened from now on are answered. */
  answerDialogs(answer: DialogAnswer): void;
  /** Takes the globals out again. */
  restore(): void;
}

export interface PageWindowOptions {
  /** Hears of each dialog, and how it was answered: `confirm("Delete it?") → OK`. */
  readonly onDialog: (text: string) => void;
  /** Whether the code running now is the open page's: one opened before may still be at work (an interval). */
  readonly isCurrent: () => boolean;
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

/** The targets that mean this window. (There are no frames.) */
const SELF = /^_(?:self|top|parent)$/i;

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

/** The wcstack packages and the window itself listen on the document too, once for all the pages: those listeners stay. */
const NOT_THE_PAGE = /[\\/]node_modules[\\/](?:@wcstack|happy-dom)[\\/]/;

/** The line of the code that called the function calling this one — whatever the page did to its stacks. */
function callerLine(): string {
  const { prepareStackTrace, stackTraceLimit } = Error;
  Object.assign(Error, { prepareStackTrace: undefined, stackTraceLimit: 10 });
  const stack = String(new Error().stack);
  Object.assign(Error, { prepareStackTrace, stackTraceLimit });
  // 0 is the message, 1 this function, 2 the one that asks; a native one may stand between (`forEach`)
  return stack.split("\n").slice(3).find((line) => !/\(?(?:<anonymous>|native)\)?$/.test(line)) ?? "";
}

/**
 * Keeps track of what page code listens to on a target that outlives the page. Returns the function
 * that puts an end to it.
 */
function trackListeners(target: EventTarget, isCurrent: () => boolean): () => void {
  type Listen = typeof target.addEventListener;
  const { addEventListener, removeEventListener } = target;
  let added: Parameters<Listen>[] = [];
  (target as { addEventListener: Listen }).addEventListener = function (this: EventTarget | undefined, ...args: Parameters<Listen>): void {
    // (borrowed for another target: `document.addEventListener.call(el, …)`)
    if (this !== undefined && this !== target) return addEventListener.apply(this, args);
    if (!NOT_THE_PAGE.test(callerLine())) {
      if (!isCurrent()) return;
      added.push(args);
    }
    addEventListener.apply(target, args);
  };
  const handlers = [...namesOf(target)].filter((name) => name.startsWith("on"));
  return () => {
    for (const args of added) removeEventListener.apply(target, args);
    added = [];
    const on = target as unknown as Record<string, unknown>;
    for (const name of handlers) if (typeof on[name] === "function") on[name] = null;
  };
}

/** One at a time in a process, after `installDom()`. */
export function equipWindow({ onDialog, isCurrent }: PageWindowOptions): PageWindow {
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
  // (happy-dom's links and forms come here too, one that stays in this window as "_self")
  const openHere = (win.open as (url: string, target: string) => unknown).bind(window);
  win.open = (url: unknown = "", target: unknown = "_blank"): unknown => {
    if (!isCurrent()) return null;
    if (SELF.test(String(target))) {
      openHere(String(url), String(target));
      sameAgain(String(url));
      return win;
    }
    onDialog(`window.open(${JSON.stringify(String(url))}) → nothing: this server has no other window`);
    return null;
  };

  // The page's own entries: 0 is the address it was opened at. happy-dom's history goes on across the
  // pages opened one after the other, and Back would reach into the one before: `before` are theirs.
  let entry = 0;
  let last = 0;
  let before = 0;
  /** The address the page gave itself last. */
  let own = window.location.href;
  let leave: string | null = null;
  /** The page asked for its own address again: a form without an action, `location.reload()`. */
  let reloads = false;
  const { history, location } = window;
  const move = (steps: number): boolean => {
    look();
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
      if (!isCurrent()) return;
      look();
      pushState.apply(history, args);
      added();
    },
    replaceState(...args: Parameters<History["replaceState"]>) {
      if (!isCurrent()) return;
      look();
      replaceState.apply(history, args);
      own = location.href;
    },
    back: () => { if (isCurrent()) move(-1); },
    forward: () => { if (isCurrent()) move(1); },
    go: (steps = 0) => {
      if (!isCurrent()) return;
      if (steps === 0) reloads = true;
      else move(steps);
    },
  });

  /** A request for the address the page has (without a fragment, which only scrolls): a browser loads it again. */
  function sameAgain(url: string): void {
    if (!url.includes("#") && URL.canParse(url, document.baseURI) && new URL(url, document.baseURI).href === own.split("#")[0]) reloads = true;
  }
  Object.assign(location, { reload: () => { if (isCurrent()) reloads = true; } });
  // what a page that is gone asks of the address: nothing
  const native = Object.getPrototypeOf(location) as Location;
  for (const name of ["assign", "replace"] as const) {
    const go = native[name];
    Object.assign(location, {
      [name]: (url: string | URL) => {
        if (!isCurrent()) return;
        go.call(location, url);
        sameAgain(String(url));
      },
    });
  }
  for (const name of ["href", "hash", "search", "pathname"] as const) {
    const { get, set } = Object.getOwnPropertyDescriptor(native, name) as Required<PropertyDescriptor>;
    Object.defineProperty(location, name, {
      configurable: true,
      enumerable: true,
      get: () => get.call(location) as string,
      set: (to: string) => {
        if (!isCurrent()) return;
        const before = location.href;
        set.call(location, to);
        if (name === "href") sameAgain(String(to));
        else if (name !== "hash" && location.href === before) reloads = true;
      },
    });
  }
  // `location = "/login"`: an assignment to the window's, and here it would replace the global itself
  for (const holder of [globalThis, document]) {
    Object.defineProperty(holder, "location", {
      configurable: true,
      enumerable: true,
      get: () => location,
      set(to: unknown) {
        if (typeof to === "string" || to instanceof URL) location.href = String(to);
        // (the globals are put back as they were)
        else Object.defineProperty(holder, "location", { configurable: true, enumerable: true, writable: true, value: to });
      },
    });
  }

  /** The page went to a new entry, or to several in one turn; those ahead are gone. */
  function added(): void {
    entry = last = history.length - 1 - before;
    own = location.href;
  }

  /** Looks where the address is: moved by the page itself, or by a request for another page. */
  function look(): void {
    if (location.href === own) return;
    const [here] = own.split("#");
    // a fragment: an entry of the same page
    if (location.href.split("#")[0] === here) return added();
    // (what happy-dom makes of a URL that cannot be one, for which a browser goes nowhere)
    if (location.href !== "about:blank") leave = location.href;
    win.happyDOM.setURL(own);
  }

  // A form or a link that asks for the page's own address moves nothing, and a browser loads the page
  // again: the `#prevent` that is missing. Judged once every handler has run, of a submit or a click
  // that does something by itself (an event made by hand only runs its handlers).
  const asksFor = (event: Event, url: string, target: string | null): void => {
    queueMicrotask(() => {
      if (event.defaultPrevented) return;
      if (target === null || target === "" || SELF.test(target)) sameAgain(url);
      // (a link's window.open() says so itself)
      else if (event.type === "submit") onDialog(`a form with target=${JSON.stringify(target)} → nothing: this server has no other window`);
    });
  };
  const formPrototype = (win.HTMLFormElement as typeof HTMLFormElement).prototype;
  const nativeSubmit = formPrototype.submit;
  // (no event tells of it)
  formPrototype.submit = function (): void {
    if (!isCurrent()) return;
    nativeSubmit.call(this);
    if (!/^dialog$/i.test(this.getAttribute("method") ?? "") && /^(?:|_self|_top|_parent)$/i.test(this.getAttribute("target") ?? "")) sameAgain(this.getAttribute("action") || own.split("#")[0]);
  };
  const { SubmitEvent, MouseEvent } = win as unknown as { SubmitEvent: typeof Event; MouseEvent: typeof Event };
  window.addEventListener("submit", (event) => {
    if (!(event instanceof SubmitEvent)) return;
    const form = event.target as HTMLFormElement;
    // (the button's own attributes go before the form's: `formaction`, …)
    const button = (event as unknown as { submitter: Element | null }).submitter;
    const given = (name: string): string | null => button?.getAttribute(`form${name}`) ?? form.getAttribute(name);
    if (/^dialog$/i.test(given("method") ?? "")) return;
    asksFor(event, given("action") || own.split("#")[0], given("target"));
  }, true);
  window.addEventListener("click", (event) => {
    const link = event instanceof MouseEvent ? (event.target as Element).closest?.("a[href]") : null;
    if (link && !link.hasAttribute("download")) asksFor(event, link.getAttribute("href") ?? "", link.getAttribute("target"));
  }, true);

  const drops = [window, document, document.documentElement, document.body].map((target) => trackListeners(target, isCurrent));

  const removeNames = installNames(win);

  return {
    openAt(url) {
      pushState.call(history, null, "", url);
      before = history.length - 1;
      entry = last = 0;
      own = location.href;
      leave = null;
      reloads = false;
    },
    clearStored() {
      localStorage.clear();
      sessionStorage.clear();
      for (const cookie of document.cookie.split(";")) {
        const name = cookie.split("=")[0].trim();
        if (name !== "") for (const path of ["", "; path=/"]) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT${path}`;
      }
    },
    address() {
      look();
      return `${location.pathname}${location.search}${location.hash}`;
    },
    takeLeave() {
      look();
      const to = leave ?? (reloads ? own : null);
      leave = null;
      reloads = false;
      if (to === null) return null;
      const asked = new URL(to);
      return asked.origin === location.origin ? `${asked.pathname}${asked.search}${asked.hash}` : asked.href;
    },
    go(steps) {
      if (!Number.isInteger(steps) || !move(steps)) {
        throw new Error(`"steps" must lead to an entry of the page's history: it has ${entry} back and ${last - entry} forward; got ${JSON.stringify(steps)}.`);
      }
    },
    dropListeners() {
      for (const drop of drops) drop();
    },
    answerDialogs(next) {
      answer = next;
    },
    restore() {
      formPrototype.submit = nativeSubmit;
      removeNames();
    },
  };
}
