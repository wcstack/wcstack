/**
 * What a page finds in a browser's window and not in Node.
 *
 * - **Globals.** In a browser `globalThis` is the window: src/globals.ts makes one of the two.
 * - **`new Option()`**, and **dialogs.** happy-dom has no `alert()` / `confirm()` / `prompt()`. They are answered at once, as
 *   they block the page in a browser: accepted, or dismissed when the caller said so beforehand.
 * - **The ways to go somewhere.** What a link, a form, `location` and `window.open()` ask for is put to
 *   src/navigation.ts, which has the page's history: happy-dom would move the address at once, whatever
 *   was asked for.
 * - **The page as it loads.** `document.readyState` and its events, a classic script's run, `onclick="…"`
 *   in the markup, and what is thrown where nobody catches it. Elements whose class comes later: src/upgrade.ts.
 */
import { constants, createContext, runInContext, runInThisContext, type Context } from "node:vm";
import { joinGlobals } from "./globals.js";
import { textOf } from "./json.js";
import { attachInternals, checkInternals, resetInternals } from "./internals.js";
import { installNavigation, type Move } from "./navigation.js";
import { symbolIn } from "./tree.js";
import { upgradeAsBrowsersDo } from "./upgrade.js";

export type DialogAnswer = "accept" | "dismiss";

/** What a site has stored in a browser, as its pages' code sees it. */
export interface Contents {
  readonly local: Readonly<Record<string, string>>;
  readonly session: Readonly<Record<string, string>>;
  /** As `document.cookie` takes them, with the path and the time of expiry written out. */
  readonly cookies: readonly string[];
}

/** Something that changed in `localStorage` or `sessionStorage`. */
export interface StoredChange {
  readonly key: string;
  /** The text stored there now, or `null`: the key is gone. */
  readonly text: string | null;
  /** In `sessionStorage`; left out for `localStorage`. */
  readonly session?: true;
}

export interface PageWindow {
  /** Sets the address the page is opened at — the first entry of its history — and what the site has stored by then. */
  openAt(url: string, stored: Contents): void;
  /** All that is stored now. */
  contents(): Contents;
  /** The cookies, when they are not what they were at the last call (or at `openAt()`). */
  takeCookies(): readonly string[] | undefined;
  /** What changed in the two storages since the last call (or since `openAt()`). */
  takeStored(): StoredChange[];
  /** The page's address: path, query and fragment. */
  address(): string;
  /**
   * The other page a link, a form or the page's code asked for since the last call, or `null`: the
   * path, query and fragment of one of the same site, else the whole URL.
   */
  takeLeave(): string | null;
  /** Whether `takeLeave()` has one to give. */
  isLeaving(): boolean;
  /** What the page did to its history since the last call (or since `openAt()`), in the order it did: `"push /items/2"`. */
  takeMoves(): string[];
  /** Back (below 0) or forward in the page's own history, as a user goes. Rejects when it has no such entry. */
  go(steps: number): Promise<void>;
  /** Waits for the page to be where it asked to go; `false` when it asked for nothing. */
  arrived(): Promise<boolean>;
  /** Does something as the page's user: a link followed in it, a form sent, is theirs. */
  asUser<T>(work: () => T): T;
  /** How many entries there are to go back to, and forward. */
  entries(): { readonly back: number; readonly forward: number };
  /** How the dialogs opened from now on are answered. */
  answerDialogs(answer: DialogAnswer): void;
  /**
   * How far the page is loaded, with the events a browser fires then: its head is being read (there is
   * no body yet); its body is; it is read to its end ("interactive"); the scripts that waited for that
   * have run (`DOMContentLoaded`); it is loaded ("complete", `load`).
   */
  reached(stage: "head" | "body" | "end" | "scripts" | "load"): void;
  /**
   * Runs a classic script: `element` is its tag (`document.currentScript`), `url` what it goes by, and
   * `onWrite` takes what it writes into the page — `null`: the page is past the place to write at. What it
   * throws the page hears of (`window.onerror`), and the caller.
   */
  run(code: string, element: Element, url: string, onWrite: ((markup: string) => void) | null): void;
  /** Tells the page of what a script threw (`window.onerror`). */
  thrown(error: unknown): void;
  /** Tells the page of a promise that failed with nobody to hear of it (`unhandledrejection`); `true` when it took care of that. */
  rejected(reason: unknown, promise: unknown): boolean;
  /** Does something without the classes of custom elements: the elements it makes are plain ones. */
  withoutClasses<T>(work: () => T): T;
  /** Keeps a script from being run when it comes into the document: it was, or who reads the page runs it. (A copy of it neither.) */
  started(script: Element): void;
  /** Takes the globals out again. */
  restore(): void;
}

export interface PageWindowOptions {
  /** Hears of each dialog, and how it was answered: `confirm("Delete it?") → OK`. */
  readonly onDialog: (text: string) => void;
  /** Hears of what the page's code threw where nobody caught it: in a listener, in an element's callback. */
  readonly onError: (error: unknown) => void;
  /** Takes a script that the page's code has put in the document. */
  readonly onScript: (script: Element) => void;
}

/** The getter and the setter of a property, wherever up the prototypes they are. */
function accessorOf(object: object, name: string): Required<Pick<PropertyDescriptor, "get" | "set">> {
  let owner = object;
  while (!Object.hasOwn(owner, name)) owner = Object.getPrototypeOf(owner) as object;
  return Object.getOwnPropertyDescriptor(owner, name) as Required<PropertyDescriptor>;
}

/** A script that may declare a name which is the window's for good. */
const UNFORGEABLE = ["window", "document", "location", "top"];
const DECLARES = new RegExp(`\\b(?:const|let|class)\\s+(?:${UNFORGEABLE.join("|")})\\b`);
let names: Context | undefined;

/** Throws what a browser does for `const top = …` at the top of a script — there, not in a function of it. */
function checkNames(code: string): void {
  if (names === undefined) {
    names = createContext({});
    runInContext(`for (const name of ${JSON.stringify(UNFORGEABLE)}) Object.defineProperty(globalThis, name, { configurable: false, value: 0 });`, names);
  }
  try {
    // (the names are declared before the first line runs)
    runInContext(`throw 0;\n${code}`, names);
  } catch (error) {
    if (error !== 0) throw new SyntaxError((error as Error).message);
  }
}

/** The targets that mean this window. (There are no frames.) */
const SELF = /^_(?:self|top|parent)$/i;

/** Handlers a `<body onload="…">` gives the window. */
const WINDOW_HANDLERS = new Set(["load", "unload", "beforeunload", "hashchange", "popstate", "pageshow", "pagehide", "online", "offline", "message", "storage", "error", "resize", "scroll", "focus", "blur"]);

/** Addresses a browser loads; it hands any other (`mailto:`) to another program, and the page stays. */
const LOADED = /^(?:https?|file|blob|data|about):/i;

/** The slot of a shadow root that shows an element. */
function slotOf(element: Element): Element | null {
  const root = element.parentElement?.shadowRoot;
  const name = element.getAttribute("slot") ?? "";
  return root === undefined || root === null ? null : [...root.querySelectorAll("slot")].find((slot) => (slot.getAttribute("name") ?? "") === name) ?? null;
}

/** Whether a node is in a tree, or in a shadow root somewhere in it. */
function isWithin(node: Node, root: Node): boolean {
  for (let at: Node | null = node; at !== null;) {
    const top: Node = at.getRootNode();
    if (top === root) return true;
    at = (top as Partial<ShadowRoot>).host ?? null;
  }
  return false;
}

/**
 * A cookie as the page set it, with the path it gets from the page's address written out, and the time
 * it has as the time it ends: so it is the same cookie whichever page sets it again. (happy-dom takes
 * one without a path for another than the one with the path it would get.) `null` for one without a name.
 */
function wholeCookie(text: string, { pathname, hostname }: Location): { readonly key: string; readonly cookie: string; readonly isOver: boolean } | null {
  const [pair, ...parts] = text.split(";").map((part) => part.trim());
  const name = pair.split("=")[0].trim();
  if (name === "") return null;
  const given = new Map(parts.map((part) => {
    const at = part.indexOf("=");
    return at === -1 ? [part.toLowerCase(), ""] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
  }));
  // (the page's own host: the cookie it is without one)
  if (given.get("domain")?.replace(/^\./, "").toLowerCase() === hostname) given.delete("domain");
  const path = given.get("path")?.startsWith("/") ? given.get("path") as string : pathname.slice(0, Math.max(1, pathname.lastIndexOf("/")));
  const age = given.has("max-age") ? Number(given.get("max-age")) : NaN;
  const ends = Number.isNaN(age) ? Date.parse(given.get("expires") ?? "") : Date.now() + age * 1000;
  const rest = ["domain", "samesite"].filter((attribute) => given.has(attribute)).map((attribute) => `; ${attribute}=${given.get(attribute)}`);
  if (given.has("secure")) rest.push("; secure");
  return {
    key: `${name};${path};${given.get("domain") ?? ""}`,
    isOver: ends <= Date.now(),
    cookie: `${pair}; path=${path}${Number.isNaN(ends) ? "" : `; expires=${new Date(ends).toUTCString()}`}${rest.join("")}`,
  };
}

const textsOf = (storage: Storage): Record<string, string> =>
  Object.fromEntries(Array.from({ length: storage.length }, (_, i) => storage.key(i) as string).map((key) => [key, storage.getItem(key) as string]));

/** For one page, after `installDom()`. */
export function equipWindow({ onDialog, onError, onScript }: PageWindowOptions): PageWindow {
  const win = window as unknown as Window & typeof globalThis & Record<string, unknown> & { happyDOM: { setURL(url: string): void } };

  let answer: DialogAnswer = "accept";
  const dialog = (call: string, accepted: unknown, dismissed: unknown) => (message: unknown = "", preset: unknown = ""): unknown => {
    const ok = answer === "accept";
    const result = ok ? (call === "prompt" ? String(preset) : accepted) : dismissed;
    const said = call === "alert" ? "" : ` → ${ok ? (call === "prompt" ? JSON.stringify(result) : "OK") : "Cancel"}`;
    onDialog(`${call}(${JSON.stringify(String(message))})${said}`);
    return result;
  };
  Object.assign(win, {
    alert: dialog("alert", undefined, undefined),
    confirm: dialog("confirm", true, false),
    prompt: dialog("prompt", "", null),
    // `new Option(text, value)`
    Option: function Option(text = "", value?: string, defaultSelected = false, selected = false): HTMLOptionElement {
      const option = document.createElement("option");
      option.textContent = text;
      if (value !== undefined) option.value = value;
      if (defaultSelected) option.setAttribute("selected", "");
      option.selected = selected;
      return option;
    },
  });

  // ---- The ways to go somewhere.
  let leave: string | null = null;
  let byUser = false;
  /** The form that is about to be sent. */
  let planned: object | null = null;
  /** Takes what the script that runs writes into the page. */
  let writer: ((markup: string) => void) | null = null;
  /** The page is loaded: until then `location` adds no entry to the history. */
  let loaded = true;
  let moves: { readonly how: Move; readonly to: string }[] = [];
  const navigation = installNavigation(win, {
    onMove(how, url) {
      const { pathname, search, hash } = new URL(url);
      // (of several addresses given to one entry, one after another, the last is the one a user comes back to)
      if (how === "replace" && moves.at(-1)?.how === "replace") moves.pop();
      moves.push({ how, to: `${pathname}${search}${hash}` });
    },
    onLeave: (url) => {
      // (one or the other: a browser that leaves sends no form any more)
      planned = null;
      if (LOADED.test(url)) leave = url;
      else onDialog(`${JSON.stringify(url)} → nothing: a browser hands it to another program, and the page stays`);
    },
    onDownload: (url, name) => onDialog(`a download of ${JSON.stringify(url)}${name === "" ? "" : ` as ${JSON.stringify(name)}`} → nothing: this server saves no file`),
    onMissing: onDialog,
  });
  const { location } = win;
  /** The window a link or a form opens in: its own `target`, else the page's `<base target>`. */
  const targetOf = (own: string | null | undefined): string => own || document.querySelector("base[target]")?.getAttribute("target") || "_self";
  const elsewhere = (url: string): void => onDialog(`window.open(${JSON.stringify(url)}) → nothing: this server has no other window`);
  const addressOf = (to: unknown): URL => {
    if (URL.canParse(String(to), document.baseURI)) return new URL(String(to), document.baseURI);
    throw new DOMException(`'${String(to)}' is not a valid URL.`, "SyntaxError");
  };

  win.open = ((url: unknown = "", target: unknown = "_blank"): unknown => {
    if (!SELF.test(String(target))) {
      elsewhere(String(url));
      return null;
    }
    if (String(url) !== "") navigation.to(addressOf(url));
    return win;
  }) as typeof window.open;

  const moving = (): { history: "auto" | "replace" } => ({ history: loaded ? "auto" : "replace" });
  Object.assign(location, {
    assign: (to: unknown) => { navigation.to(addressOf(to), moving()); },
    replace: (to: unknown) => { navigation.to(addressOf(to), { history: "replace" }); },
    reload: () => { navigation.reload(); },
  });
  const native = Object.getPrototypeOf(location) as Location;
  for (const part of ["href", "protocol", "host", "hostname", "port", "pathname", "search", "hash"] as const) {
    const { get } = accessorOf(native, part);
    Object.defineProperty(location, part, {
      configurable: true,
      enumerable: true,
      get: () => get.call(location) as string,
      set(to: unknown) {
        let next = part === "href" ? addressOf(to) : new URL(location.href);
        if (part !== "href") next[part] = String(to);
        if (part === "hash") {
          if (next.hash === location.hash) return;
          // (a fragment taken away leaves its "#")
          if (next.hash === "") next = new URL(`${next.href}#`);
        }
        navigation.to(next, moving());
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

  // The classes of happy-dom's elements are the same for every window of a thread: put back by `restore()`.
  const undo: (() => void)[] = [];
  const replace = <T extends object>(prototype: T, name: (keyof T & string) | symbol, value: (native: never) => unknown): void => {
    const before = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value: value(Reflect.get(prototype, name) as never) });
    undo.push(() => {
      if (before === undefined) Reflect.deleteProperty(prototype, name);
      else Object.defineProperty(prototype, name, before);
    });
  };

  const follow = (link: Element): void => {
    const href = link.getAttribute("href");
    if (href === null || !URL.canParse(href, document.baseURI)) return;
    const url = new URL(href, document.baseURI);
    const download = link.getAttribute("download");
    if (download !== null) navigation.to(url, { source: link, byUser, download });
    else if (SELF.test(targetOf(link.getAttribute("target")))) navigation.to(url, { source: link, byUser });
    else elsewhere(url.href);
  };
  /** The link a click on an element is one on: itself or one around it — around the slot it shows in, too. */
  const linkAt = (element: Element): Element | null => {
    for (let at: Element | null = element; at !== null;) {
      if (at.matches("a[href], area[href]")) return at;
      const root: Node = at.getRootNode();
      at = slotOf(at) ?? at.parentElement ?? (root instanceof win.ShadowRoot ? root.host : null);
    }
    return null;
  };

  // An event from inside a shadow root comes from its host, to who hears it outside.
  const { prototype: eventPrototype } = win.Event;
  for (const name of ["target", "srcElement"]) {
    const native = Object.getOwnPropertyDescriptor(eventPrototype, "target") as Required<PropertyDescriptor>;
    const before = Object.getOwnPropertyDescriptor(eventPrototype, name);
    Object.defineProperty(eventPrototype, name, {
      configurable: true,
      enumerable: true,
      get(this: Event): unknown {
        let target: unknown = native.get.call(this);
        // (once it is over, as at the end of its way)
        const heardAt = this.currentTarget ?? (this.composed ? document : target);
        while (target instanceof win.Node) {
          const root = target.getRootNode();
          if (!(root instanceof win.ShadowRoot) || (heardAt instanceof win.Node && isWithin(heardAt, root))) break;
          target = root.host;
        }
        return target;
      },
    });
    undo.push(() => {
      if (before === undefined) Reflect.deleteProperty(eventPrototype, name);
      else Object.defineProperty(eventPrototype, name, before);
    });
  }

  // `onclick="…"` in the markup: code a browser runs, and happy-dom only with a window that is a context.
  // Made into the element's handler when an event first comes by.
  const inline = new WeakMap<Element, Map<string, string>>();
  const handlerOf = (element: Element, code: string): ((event: Event) => void) => {
    let run: ((event: Event) => unknown) | null = null;
    return (event) => {
      run ??= new Function("document", "form", "element", `with (document) with (form) with (element) return function (event) {\n${code}\n};`)(document, (element as HTMLInputElement).form ?? {}, element) as (event: Event) => unknown;
      if (run.call(element, event) === false) event.preventDefault();
    };
  };
  const readHandler = (element: Element, type: string): void => {
    const name = `on${type}`;
    const code = element.getAttribute(name);
    const known = inline.get(element);
    if (code === (known?.get(type) ?? null) || !(name in element) || (element === document.body && WINDOW_HANDLERS.has(type))) return;
    inline.set(element, (known ?? new Map<string, string>()).set(type, code ?? ""));
    (element as unknown as Record<string, unknown>)[name] = code === null ? null : handlerOf(element, code);
  };

  // A link is followed once every handler of the click has run. (happy-dom does so on the click's way up,
  // before the handlers further out could cancel it.) An event made by hand only runs its handlers.
  type Dispatch = (event: Event) => boolean;
  const { MouseEvent, SubmitEvent } = win;
  const dispatchOf = win.Element.prototype.dispatchEvent;
  for (const { prototype } of [win.HTMLAnchorElement, win.HTMLAreaElement]) {
    replace(prototype as Element, "dispatchEvent", () => function (this: Element, event: Event): boolean {
      return win.Element.prototype.dispatchEvent.call(this, event);
    });
  }
  replace(win.Element.prototype, "dispatchEvent", () => function (this: Element, event: Event): boolean {
    readHandler(this, event.type);
    const click = event.eventPhase === 0 && event.type === "click" && event instanceof MouseEvent;
    // (a handler may take the element out)
    const link = click ? linkAt(this) : null;
    const result = (dispatchOf as Dispatch).call(this, event);
    if (link !== null && !event.defaultPrevented) follow(link);
    return result;
  });

  /** Sends a form: `submitter` is the button it is sent with, whose own attributes go before the form's. */
  const send = (form: HTMLFormElement, submitter: HTMLElement | null): void => {
    if (!form.isConnected) return;
    const given = (name: string): string | null => submitter?.getAttribute(`form${name}`) ?? form.getAttribute(name);
    const method = (given("method") ?? "").toLowerCase();
    if (method === "dialog") {
      form.closest("dialog")?.close((submitter as HTMLButtonElement | null)?.value);
      return;
    }
    const action = given("action") || location.href;
    if (!URL.canParse(action, document.baseURI)) return;
    let url = new URL(action, document.baseURI);
    const target = targetOf(given("target"));
    if (!SELF.test(target)) {
      onDialog(`a form with target=${JSON.stringify(target)} → nothing: this server has no other window`);
      return;
    }
    const data = new FormData(form, submitter);
    if (method !== "post") {
      const query = new URLSearchParams([...data].map(([name, value]) => [name, typeof value === "string" ? value : value.name]));
      url = new URL(`${url.href.split(/[?#]/)[0]}?${query.toString()}${url.hash}`);
    }
    const going = { source: submitter ?? form, byUser: byUser || submitter !== null, ...(method === "post" ? { formData: data } : {}) };
    // (a browser sends it a turn later)
    const plan = planned = {};
    navigation.later(() => {
      if (planned === plan) navigation.to(url, going);
    });
  };
  const { prototype: formPrototype } = win.HTMLFormElement;
  replace(formPrototype, "checkValidity", (native) => function (this: HTMLFormElement): boolean {
    const own = (native as () => boolean).call(this);
    return checkInternals(this) && own;
  });
  replace(formPrototype, "reset", (native) => function (this: HTMLFormElement): void {
    (native as () => void).call(this);
    resetInternals(this);
  });
  replace(formPrototype, "submit", () => function (this: HTMLFormElement): void {
    send(this, null);
  });
  replace(formPrototype, "requestSubmit", () => function (this: HTMLFormElement, submitter: HTMLElement | null = null): void {
    // (each says so, its own and the page's)
    if (!this.noValidate && submitter?.hasAttribute("formnovalidate") !== true && !this.checkValidity()) return;
    if (this.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }))) send(this, submitter);
  });

  // ---- Scripts: happy-dom would take one that is put in the document for loaded, and run none. A script that
  // came in through `innerHTML` never runs.
  const { prototype: scriptPrototype } = win.HTMLScriptElement;
  const { prototype: elementPrototype } = win.HTMLElement;
  const isInert = symbolIn(document.createElement("script"), "disableEvaluation");
  const started = (script: Element): void => { Reflect.set(script, isInert, true); };
  replace(scriptPrototype, symbolIn(scriptPrototype, "cloneNode"), (native) => function (this: Element, ...deep: unknown[]): unknown {
    const copy = (native as (...deep: unknown[]) => Element).apply(this, deep);
    if (Reflect.get(this, isInert) === true) started(copy);
    return copy;
  });
  for (const name of ["connectedToDocument", "onSetAttribute"]) {
    const symbol = symbolIn(scriptPrototype, name);
    const above = Reflect.get(elementPrototype, symbol) as (...args: unknown[]) => void;
    replace(scriptPrototype, symbol, () => function (this: Element, ...args: unknown[]): void {
      above.apply(this, args);
      // (not one in an `<iframe srcdoc>`: it would run in this page)
      if (this.isConnected && this.ownerDocument === document && Reflect.get(this, isInert) !== true) onScript(this);
    });
  }

  // `select.options[n] = new Option(…)`
  const selectPrototype = win.HTMLSelectElement.prototype;
  const optionsOf = Object.getOwnPropertyDescriptor(selectPrototype, "options") as Required<PropertyDescriptor>;
  const collections = new WeakMap<object, HTMLOptionsCollection>();
  Object.defineProperty(selectPrototype, "options", {
    ...optionsOf,
    get(this: HTMLSelectElement): HTMLOptionsCollection {
      const native = optionsOf.get.call(this) as HTMLOptionsCollection;
      const known = collections.get(native);
      if (known !== undefined) return known;
      const collection = new Proxy(native, {
        get: (target, key): unknown => {
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
        set: (target, key, value: HTMLOptionElement | null) => {
          if (typeof key !== "string" || !/^\d+$/.test(key)) return Reflect.set(target, key, value, target);
          const at = target[Number(key)] as HTMLOptionElement | undefined;
          if (value === null) at?.remove();
          else if (at !== undefined) at.replaceWith(value);
          else {
            while (target.length < Number(key)) this.append(document.createElement("option"));
            this.append(value);
          }
          return true;
        },
      });
      collections.set(native, collection);
      return collection;
    },
  });
  undo.push(() => { Object.defineProperty(selectPrototype, "options", optionsOf); });

  // ---- What is thrown where nobody catches it: happy-dom reports it as a browser does, with an `error` event.
  let isTold = false;
  win.addEventListener("error", (event) => {
    if (event.target === win && !isTold) onError(event.error ?? event.message);
  });
  const { ErrorEvent } = win;
  // `window.onerror` takes the parts of the event
  let onerror: unknown = null;
  Object.defineProperty(win, "onerror", {
    configurable: true,
    enumerable: true,
    get: () => onerror,
    set(next: unknown) {
      onerror = typeof next !== "function" ? next : (first: unknown, ...rest: unknown[]): unknown =>
        (first instanceof ErrorEvent && rest.length === 0 ? next(first.message, location.href, 0, 0, first.error) : next(first, ...rest)) as unknown;
    },
  });
  const thrown = (error: unknown): void => {
    isTold = true;
    win.dispatchEvent(new ErrorEvent("error", { message: `Uncaught ${error instanceof Error ? `${error.name}: ${error.message}` : textOf(error)}`, error: error as Error }));
    isTold = false;
  };
  const withoutClasses = upgradeAsBrowsersDo(win, {
    replace: replace as never,
    undo: (one) => { undo.push(one); },
    onNote: onDialog,
    onFragment: (fragment) => { for (const script of fragment.querySelectorAll("script")) Reflect.set(script, isInert, false); },
    onError(error) {
      thrown(error);
      onError(error);
    },
  });
  replace(elementPrototype as unknown as Record<string, unknown>, "attachInternals", () => attachInternals(win));
  (win as Record<string, unknown>).console = console;

  const globals = joinGlobals(win);
  const { prototype: anyElement } = win.Element;
  replace(anyElement, symbolIn(anyElement, "addIdentifierToWindow"), (native) => function (this: Element, id: string): void {
    globals.naming(() => { (native as (id: string) => void).call(this, id); });
  });
  let told = { local: textsOf(localStorage), session: textsOf(sessionStorage) };

  // The cookies as they were set: `document.cookie` gives back names and values only.
  const cookies = new Map<string, string>();
  let toldCookies = "";
  const { get: readCookies, set: setCookie } = accessorOf(document, "cookie");
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => readCookies.call(document) as string,
    set(text: unknown) {
      if (/;\s*httponly\s*(?:;|$)/i.test(String(text))) {
        onDialog(`document.cookie: ${JSON.stringify(String(text).split("=")[0].trim())} is HttpOnly → not set: only a server can set such a cookie`);
        return;
      }
      const whole = wholeCookie(String(text), location);
      setCookie.call(document, whole?.cookie ?? String(text));
      if (whole === null) return;
      if (whole.isOver) cookies.delete(whole.key);
      else cookies.set(whole.key, whole.cookie);
    },
  });

  return {
    openAt(url, { local, session, cookies: given }) {
      navigation.openAt(url);
      for (const [key, text] of Object.entries(local)) localStorage.setItem(key, text);
      for (const [key, text] of Object.entries(session)) sessionStorage.setItem(key, text);
      for (const cookie of given) document.cookie = cookie;
      toldCookies = [...cookies.values()].join("\n");
      told = { local: textsOf(localStorage), session: textsOf(sessionStorage) };
    },
    contents: () => ({
      local: textsOf(localStorage),
      session: textsOf(sessionStorage),
      cookies: [...cookies.values()],
    }),
    takeCookies() {
      const now = [...cookies.values()];
      if (now.join("\n") === toldCookies) return undefined;
      toldCookies = now.join("\n");
      return now;
    },
    takeStored() {
      const now = { local: textsOf(localStorage), session: textsOf(sessionStorage) };
      const out: StoredChange[] = [];
      for (const area of ["local", "session"] as const) {
        const mark = area === "session" ? { session: true as const } : {};
        for (const [key, text] of Object.entries(now[area])) if (told[area][key] !== text) out.push({ key, text, ...mark });
        for (const key of Object.keys(told[area])) if (!Object.hasOwn(now[area], key)) out.push({ key, text: null, ...mark });
      }
      told = now;
      return out;
    },
    address: () => `${location.pathname}${location.search}${location.hash}`,
    isLeaving: () => leave !== null,
    takeLeave() {
      if (leave === null) return null;
      const asked = new URL(leave);
      leave = null;
      return asked.origin === location.origin ? `${asked.pathname}${asked.search}${asked.hash}` : asked.href;
    },
    takeMoves() {
      const taken = moves.map(({ how, to }) => `${how} ${to}`);
      moves = [];
      return taken;
    },
    async go(steps) {
      if (Number.isInteger(steps) && await navigation.go(steps)) return;
      const { back, forward } = navigation.entries();
      throw new Error(`"steps" must lead to an entry of the page's history: it has ${back} back and ${forward} forward; got ${JSON.stringify(steps)}.`);
    },
    arrived: () => navigation.arrived(),
    asUser(work) {
      byUser = true;
      navigation.touched();
      try {
        return work();
      } finally {
        byUser = false;
      }
    },
    entries: () => navigation.entries(),
    reached(stage) {
      const become = (state: string): void => {
        Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
        if (state !== "loading") document.dispatchEvent(new Event("readystatechange"));
      };
      if (stage === "head") {
        become("loading");
        loaded = false;
        // What a script writes goes in after it — or nowhere, when the page is past the place to write at.
        const write = (...markup: unknown[]): void => {
          if (writer !== null) writer(markup.join(""));
          else onDialog(`document.write(${JSON.stringify(markup.join("").slice(0, 80))}) → nothing: only a script that runs as the page is read writes into it`);
        };
        Object.defineProperty(document, "write", { configurable: true, writable: true, value: write });
        Object.defineProperty(document, "writeln", { configurable: true, writable: true, value: (...markup: unknown[]) => { write(...markup, "\n"); } });
        Object.defineProperty(document, "body", { configurable: true, get: () => null });
      } else if (stage === "body") {
        delete (document as { body?: unknown }).body;
        for (const { name, value } of document.body.attributes) {
          const type = name.slice(2);
          if (name.startsWith("on") && WINDOW_HANDLERS.has(type)) (win as Record<string, unknown>)[name] = handlerOf(document.body, value);
        }
      } else if (stage === "end") become("interactive");
      else if (stage === "scripts") document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
      else {
        become("complete");
        for (const name of ["write", "writeln"]) Reflect.deleteProperty(document, name);
        win.dispatchEvent(new Event("load"));
        win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
        loaded = true;
      }
    },
    thrown,
    rejected: (reason, promise) => !win.dispatchEvent(Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason, promise })),
    withoutClasses,
    started,
    run(code, element, url, onWrite) {
      const before = writer;
      writer = onWrite;
      Object.defineProperty(document, "currentScript", { configurable: true, value: element });
      try {
        // (Node warns of the loader as experimental: only for a script that may need it)
        const loader = /\bimport\s*\(/.test(code) ? { importModuleDynamically: constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER } : {};
        if (DECLARES.test(code)) checkNames(code);
        globals.run(() => { runInThisContext(code, { filename: url, ...loader }); });
      } catch (error) {
        thrown(error);
        throw error;
      } finally {
        Object.defineProperty(document, "currentScript", { configurable: true, value: null });
        writer = before;
      }
    },
    answerDialogs(next) {
      answer = next;
    },
    restore() {
      for (const one of undo) one();
      globals.remove();
    },
  };
}
