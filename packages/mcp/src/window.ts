/**
 * What a page finds in a browser's window and not in Node.
 *
 * - **Globals.** In a browser `globalThis` is the window; here it is Node's. `installDom()` sets the
 *   names `@wcstack/state` needs. A page's own code, and the elements that keep to the global names
 *   (`<wcs-storage>`: `localStorage`, `addEventListener`), need the rest.
 * - **Dialogs.** happy-dom has no `alert()` / `confirm()` / `prompt()`. They are answered at once, as
 *   they block the page in a browser: accepted, or dismissed when the caller said so beforehand.
 * - **The ways to go somewhere.** What a link, a form, `location` and `window.open()` ask for is put to
 *   src/navigation.ts, which has the page's history: happy-dom would move the address at once, whatever
 *   was asked for.
 */
import { constants, runInThisContext } from "node:vm";
import { installNavigation } from "./navigation.js";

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
   * How far the page is loaded, as `document.readyState` and its events say: its head is being read,
   * it is read to its end, it is loaded.
   */
  reached(state: "loading" | "interactive" | "complete"): void;
  /**
   * Runs a script of the page's head: `element` is its tag (`document.currentScript`), `url` what it
   * goes by. What it throws is the caller's.
   */
  run(code: string, element: Element, url: string): void;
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

/** The getter and the setter of a property, wherever up the prototypes they are. */
function accessorOf(object: object, name: string): Required<Pick<PropertyDescriptor, "get" | "set">> {
  let owner = object;
  while (!Object.hasOwn(owner, name)) owner = Object.getPrototypeOf(owner) as object;
  return Object.getOwnPropertyDescriptor(owner, name) as Required<PropertyDescriptor>;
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

/**
 * Puts the window's names on `globalThis`. `sharing()` runs a script, and what it adds to one of the two
 * is on the other then: in a browser they are the same object. `remove()` takes all of them off.
 */
function installNames(window: Record<string, unknown>): { sharing(work: () => void): void; remove(): void } {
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
  const alias = (on: Record<string, unknown>, name: string, of: Record<string, unknown>): void => {
    Object.defineProperty(on, name, { configurable: true, enumerable: true, get: () => of[name], set: (next: unknown) => { of[name] = next; } });
  };
  return {
    sharing(work) {
      const there = new Set([global, window].flatMap((object) => Object.getOwnPropertyNames(object)));
      try {
        work();
      } finally {
        for (const [from, to] of [[global, window], [window, global]]) {
          for (const name of Object.getOwnPropertyNames(from)) {
            if (there.has(name)) continue;
            there.add(name);
            before.set(name, undefined);
            alias(to, name, from);
          }
        }
      }
    },
    remove() {
      for (const [name, descriptor] of before) {
        // (a script's `var` cannot be deleted)
        if (descriptor === undefined) Reflect.deleteProperty(global, name);
        else Object.defineProperty(global, name, descriptor);
      }
    },
  };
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
export function equipWindow({ onDialog }: PageWindowOptions): PageWindow {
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
  });

  // ---- The ways to go somewhere.
  let leave: string | null = null;
  let byUser = false;
  const navigation = installNavigation(win, {
    onLeave: (url) => { leave = url; },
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

  Object.assign(location, {
    assign: (to: unknown) => { navigation.to(addressOf(to)); },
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
        navigation.to(next);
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
  const replace = <T extends object>(prototype: T, name: keyof T & string, value: (native: never) => unknown): void => {
    const before = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value: value(prototype[name] as never) });
    undo.push(() => {
      if (before === undefined) delete prototype[name];
      else Object.defineProperty(prototype, name, before);
    });
  };

  const follow = (link: Element): void => {
    const href = link.getAttribute("href") as string;
    if (!URL.canParse(href, document.baseURI)) return;
    const url = new URL(href, document.baseURI);
    const download = link.getAttribute("download");
    if (download !== null) navigation.to(url, { source: link, byUser, download });
    else if (SELF.test(targetOf(link.getAttribute("target")))) navigation.to(url, { source: link, byUser });
    else elsewhere(url.href);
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
    const isOver = event.eventPhase === 0;
    const result = (dispatchOf as Dispatch).call(this, event);
    if (isOver && event.type === "click" && event instanceof MouseEvent && !event.defaultPrevented) {
      const link = event.composedPath().find((node) => node instanceof win.Element && node.matches("a[href], area[href]"));
      if (link !== undefined) follow(link as Element);
    }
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
    navigation.later(() => { navigation.to(url, going); });
  };
  const { prototype: formPrototype } = win.HTMLFormElement;
  replace(formPrototype, "submit", () => function (this: HTMLFormElement): void {
    send(this, null);
  });
  replace(formPrototype, "requestSubmit", () => function (this: HTMLFormElement, submitter: HTMLElement | null = null): void {
    if (!this.noValidate && submitter?.hasAttribute("formnovalidate") !== true && !this.checkValidity()) return;
    if (this.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter }))) send(this, submitter);
  });

  const names = installNames(win);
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
    takeLeave() {
      if (leave === null) return null;
      const asked = new URL(leave);
      leave = null;
      return asked.origin === location.origin ? `${asked.pathname}${asked.search}${asked.hash}` : asked.href;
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
    reached(state) {
      Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
      if (state === "loading") return;
      if (state === "complete") document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
      document.dispatchEvent(new Event("readystatechange"));
      if (state === "complete") win.dispatchEvent(new Event("load"));
    },
    run(code, element, url) {
      const write = Object.getOwnPropertyDescriptor(document, "write");
      Object.defineProperty(document, "currentScript", { configurable: true, value: element });
      // (the parser is at the script: what it writes comes next, in the head)
      Object.defineProperty(document, "write", { configurable: true, value: (...markup: unknown[]) => { document.head.insertAdjacentHTML("beforeend", markup.join("")); } });
      try {
        // (Node warns of the loader as experimental: only for a script that may need it)
        const loader = /\bimport\s*\(/.test(code) ? { importModuleDynamically: constants?.USE_MAIN_CONTEXT_DEFAULT_LOADER } : {};
        names.sharing(() => { runInThisContext(code, { filename: url, ...loader }); });
      } finally {
        Object.defineProperty(document, "currentScript", { configurable: true, value: null });
        if (write === undefined) delete (document as { write?: unknown }).write;
        else Object.defineProperty(document, "write", write);
      }
    },
    answerDialogs(next) {
      answer = next;
    },
    restore() {
      for (const one of undo) one();
      names.remove();
    },
  };
}
