/**
 * What a page finds in a browser's window and not in Node.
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
  /** Back (below 0) or forward in the page's own history. Throws when it has no such entry. */
  go(steps: number): void;
  /** How many entries there are to go back to, and forward. */
  entries(): { readonly back: number; readonly forward: number };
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

/**
 * A cookie as the page set it, with the path it gets from the page's address written out, and the time
 * it has as the time it ends: so it is the same cookie whichever page sets it again. (happy-dom takes
 * one without a path for another than the one with the path it would get.) `null` for one without a name.
 */
function wholeCookie(text: string, pathname: string): { readonly key: string; readonly cookie: string; readonly isOver: boolean } | null {
  const [pair, ...parts] = text.split(";").map((part) => part.trim());
  const name = pair.split("=")[0].trim();
  if (name === "") return null;
  const given = new Map(parts.map((part) => {
    const at = part.indexOf("=");
    return at === -1 ? [part.toLowerCase(), ""] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
  }));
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
    if (SELF.test(String(target))) {
      openHere(String(url), String(target));
      sameAgain(String(url));
      return win;
    }
    onDialog(`window.open(${JSON.stringify(String(url))}) → nothing: this server has no other window`);
    return null;
  };

  // The page's own entries: 0 is the address it was opened at.
  let entry = 0;
  let last = 0;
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
      look();
      pushState.apply(history, args);
      added();
    },
    replaceState(...args: Parameters<History["replaceState"]>) {
      look();
      replaceState.apply(history, args);
      own = location.href;
    },
    back: () => { move(-1); },
    forward: () => { move(1); },
    go: (steps = 0) => {
      if (steps === 0) reloads = true;
      else move(steps);
    },
  });

  /** A request for the address the page has (without a fragment, which only scrolls): a browser loads it again. */
  function sameAgain(url: string): void {
    if (!url.includes("#") && URL.canParse(url, document.baseURI) && new URL(url, document.baseURI).href === own.split("#")[0]) reloads = true;
  }
  Object.assign(location, { reload: () => { reloads = true; } });
  const native = Object.getPrototypeOf(location) as Location;
  for (const name of ["assign", "replace"] as const) {
    const go = native[name];
    Object.assign(location, {
      [name]: (url: string | URL) => {
        go.call(location, url);
        sameAgain(String(url));
      },
    });
  }
  for (const name of ["href", "hash", "search", "pathname"] as const) {
    const { get, set } = accessorOf(native, name);
    Object.defineProperty(location, name, {
      configurable: true,
      enumerable: true,
      get: () => get.call(location) as string,
      set: (to: string) => {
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
    entry = last = history.length - 1;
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

  const removeNames = installNames(win);
  let told = { local: textsOf(localStorage), session: textsOf(sessionStorage) };

  // The cookies as they were set: `document.cookie` gives back names and values only.
  const cookies = new Map<string, string>();
  let toldCookies = "";
  const { get: readCookies, set: setCookie } = accessorOf(document, "cookie");
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => readCookies.call(document) as string,
    set(text: unknown) {
      const whole = wholeCookie(String(text), location.pathname);
      setCookie.call(document, whole?.cookie ?? String(text));
      if (whole === null) return;
      if (whole.isOver) cookies.delete(whole.key);
      else cookies.set(whole.key, whole.cookie);
    },
  });

  return {
    openAt(url, { local, session, cookies: given }) {
      replaceState.call(history, null, "", url);
      own = location.href;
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
    entries: () => ({ back: entry, forward: last - entry }),
    answerDialogs(next) {
      answer = next;
    },
    restore() {
      formPrototype.submit = nativeSubmit;
      removeNames();
    },
  };
}
