/**
 * The page host: one wcstack page running headlessly in this process, and the handful of things an
 * agent does with it — open it, look at its state, change it, act as a user would, read what it shows.
 *
 * The page runs as a test's does: `installDom()` gives the process a happy-dom window, and `mount()`
 * (`@wcstack/testing`) registers `<wcs-state>`, inserts the page's body and waits for its bindings.
 * The state is reached through `<wcs-state>`'s own API — `createState()` and `$resolve`, what
 * `mount()`'s `state()` hands back — so a write here travels the same path as a write from the page's
 * code. `@wcstack/state` is not changed, and nothing of its internals is read.
 *
 * What changes is heard through the DevTools Hook Protocol (docs/devtools-hook-protocol.md): the
 * host attaches as a listener and tells its own listeners at every `state:update-batch` (one per
 * drain). While it is attached the engine keeps the DevTools' binding ledger, at a cost a page
 * under inspection can pay.
 *
 * One host per process: the window's globals and the console are the process's own.
 */
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { clearTimeout as clearNodeTimeout, setTimeout as setNodeTimeout } from "node:timers";
import { fire as dispatch, installDom, mount, settle, type MountedApp, type StateHandle } from "@wcstack/testing";
import { tapConsole, type ConsoleLevel, type ConsoleMessage } from "./consoleTap.js";
import { typeOf } from "./json.js";
import { followModuleEdits } from "./moduleReload.js";
import { checkOptions, isFunction, isPositiveNumber, isString, type OptionSpec } from "./options.js";
import { bodyOf } from "./page.js";

/** What a top-level key of the state is. */
export type StateKeyKind = "data" | "list" | "getter" | "method";

export interface StateKey {
  /** The key as the state declares it — a path getter's is its path (`"items.*.subtotal"`). */
  readonly key: string;
  readonly kind: StateKeyKind;
  /** `data` / `list`: what the value is now (`"number"`, `"null"`, `"array(3)"`, …). */
  readonly type?: string;
  /** `method`: its head as written (`"add(name, price)"`, `"async save()"`). */
  readonly signature?: string;
  /** `getter`: it has a setter, so it can be written. */
  readonly settable?: true;
}

export interface OpenedPage {
  /** The file, relative to the root, with `/`. */
  readonly page: string;
  /** The keys of the page's state; `null` when the page has no `<wcs-state>`. */
  readonly state: readonly StateKey[] | null;
  /**
   * Custom elements on the page that nothing defined, by tag name. The host registers `<wcs-state>`
   * only, and runs no script of the page: a `<wcs-fetch>`, a `<wcs-router>` or the page's own
   * element stays an unknown element here, and does nothing.
   */
  readonly undefinedElements: readonly string[];
}

export interface FireInit {
  /** Assigned to the element's `value` before the event (an `input` / `change` a user's typing makes). */
  readonly value?: unknown;
  /** Assigned to the element's `checked` before the event. A `click` ticks a checkbox by itself. */
  readonly checked?: boolean;
  /** Makes the event a `CustomEvent` with this `detail` — a `click` too, which then does nothing by itself. */
  readonly detail?: unknown;
}

export interface FireResult {
  /** A handler called `preventDefault()` (the event is cancelable). */
  readonly defaultPrevented: boolean;
  /**
   * The page's address after the event, when the event changed it: a link, or a form no handler
   * cancelled, asked for another page — which the host does not load — or the page's code moved it.
   */
  readonly location?: string;
}

export interface PageHostOptions {
  /** The directory pages are read from (default: the current directory). No file outside it is read. */
  readonly root?: string;
  /** How long a page may take to become ready, in ms (default 10000). */
  readonly timeout?: number;
  /** Where a line the page prints goes (default: the process's stderr). Never stdout. */
  readonly stderr?: (line: string) => void;
}

export interface PageHost {
  /** The directory pages are read from, absolute. */
  readonly root: string;
  /** The open page (as `OpenedPage.page`), or `null`. */
  readonly page: string | null;
  /**
   * Opens a page file — relative to the root, or absolute inside it — in place of the one open.
   * Rejects when the file cannot be read, or the page does not become ready (its state fails to
   * load, …); no page is open then.
   */
  open(file: string): Promise<OpenedPage>;
  /** The keys of the open page's state. */
  describe(): StateKey[];
  /** The value at a state path; `indexes` gives one row index per `*` in it. */
  read(path: string, indexes?: readonly number[]): unknown;
  /** Writes the value at a state path, waits for the page to follow, and returns the value read back. */
  write(path: string, value: unknown, indexes?: readonly number[]): Promise<unknown>;
  /** Calls a method of the state, waits for it and for the page to follow, and returns what it returned. */
  call(method: string, args?: readonly unknown[]): Promise<unknown>;
  /**
   * The rendered markup: the elements a selector matches, or — without one — the page's body
   * (its `<wcs-state>` and `<script>` elements left out, at any depth).
   */
  snapshot(selector?: string): string;
  /**
   * Dispatches an event on the first element the selector matches, and waits for the page to follow.
   * A `click` is a user's click: it ticks a checkbox, picks a radio button, submits the form of a
   * submit button, reaches the control of a label. Any other event only runs its handlers.
   */
  fire(selector: string, type: string, init?: FireInit): Promise<FireResult>;
  /** The state's data and getters by top-level key (no methods, no path getters). */
  tree(): Record<string, unknown>;
  /** What the page printed since the last call. */
  takeConsole(): ConsoleMessage[];
  /** Keeps a message for the next `takeConsole()` — an error caught outside a call. */
  report(level: ConsoleLevel, text: string): void;
  /** Calls `listener` whenever the page's state changed, or another page was opened. Returns the function that stops it. */
  onChange(listener: () => void): () => void;
  /** Takes the page out, puts the console and the globals back. The host is then finished. */
  close(): Promise<void>;
}

const HOST_OPTIONS: OptionSpec = {
  root: [isString, "a string"],
  timeout: [isPositiveNumber, "a number of ms above 0"],
  stderr: [isFunction, "a function"],
};

/** Where the page lives, as far as its own URLs go: `<root>/app/index.html` is `http://localhost/app/index.html`. */
const ORIGIN = "http://localhost";

/** Elements `snapshot()` leaves out of the body: they are the page's code, not what it shows. */
const NOT_SHOWN = "wcs-state, script";

const HOOK = "__WCSTACK_DEVTOOLS_HOOK__";

let hostOpen = false;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `add(name, price)` out of the method's source — up to the parenthesis that closes its parameters. */
function signatureOf(fn: (...args: never[]) => unknown): string | undefined {
  const source = Function.prototype.toString.call(fn);
  if (source.includes("[native code]")) return undefined;
  const open = source.indexOf("(");
  const arrow = source.indexOf("=>");
  // `x => …`: no parenthesis before the arrow
  if (arrow !== -1 && (open === -1 || arrow < open)) return source.slice(0, arrow).trim();
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(0, i + 1).replace(/\s+/g, " ").slice(0, 120);
  }
  return undefined;
}

function keysOf(handle: StateHandle): StateKey[] {
  return handle.read((state: Record<string, unknown>) =>
    Object.keys(state)
      .filter((key) => !key.startsWith("$"))
      .map((key): StateKey => {
        const descriptor = Object.getOwnPropertyDescriptor(state, key);
        if (descriptor === undefined || descriptor.get !== undefined) {
          return descriptor?.set !== undefined ? { key, kind: "getter", settable: true } : { key, kind: "getter" };
        }
        const value: unknown = descriptor.value;
        if (typeof value === "function") {
          const signature = signatureOf(value as (...args: never[]) => unknown);
          return signature === undefined ? { key, kind: "method" } : { key, kind: "method", signature };
        }
        return { key, kind: Array.isArray(value) ? "list" : "data", type: typeOf(value) };
      }));
}

/** Custom elements nothing defined — on the page, and in the templates still on it. */
function undefinedElements(root: ParentNode, names = new Set<string>()): Set<string> {
  for (const el of root.querySelectorAll("*")) {
    if (el.localName.includes("-") && customElements.get(el.localName) === undefined) names.add(el.localName);
    if (el.localName === "template") undefinedElements((el as HTMLTemplateElement).content, names);
  }
  return names;
}

/**
 * A node's markup without the page's code (`NOT_SHOWN`), at any depth. Only an element that holds
 * some is written out here — its own tags around what its children show; everything else is the
 * DOM's own serialization.
 */
function shown(node: Node): string {
  if (node.nodeType !== 1) {
    // a text or a comment beside the code: serialized as the DOM does it, in a holder of its own
    const holder = document.createElement("div");
    holder.append(node.cloneNode(false));
    return holder.innerHTML;
  }
  const el = node as Element;
  if (el.matches(NOT_SHOWN)) return "";
  if (el.querySelector(NOT_SHOWN) === null) return el.outerHTML;
  // The element's tags, from a copy without its children. No constructor runs for the copy: the one
  // element this host defines is <wcs-state>, which never gets here.
  const tags = (el.cloneNode(false) as Element).outerHTML;
  const end = tags.lastIndexOf("</");
  return `${tags.slice(0, end)}${[...el.childNodes].map(shown).join("")}${tags.slice(end)}`;
}

function withTimeout<T>(work: Promise<T>, ms: number, page: string): Promise<T> {
  return new Promise<T>((done, fail) => {
    // Node's own timer: one of the window's would be among the work `mount()` waits for
    const timer = setNodeTimeout(() => {
      fail(new Error(`"${page}" did not become ready within ${ms} ms: an element on it never finished connecting (a <wcs-state> still loading its state, …).`));
    }, ms);
    work.then(
      (value) => { clearNodeTimeout(timer); done(value); },
      (error: unknown) => { clearNodeTimeout(timer); fail(error); },
    );
  });
}

export async function createPageHost(options: PageHostOptions = {}): Promise<PageHost> {
  checkOptions("createPageHost()", options, HOST_OPTIONS);
  if (hostOpen) {
    throw new Error("@wcstack/mcp: createPageHost(): a page host is already open in this process — the page's window and the console are the process's own. Close it first.");
  }
  const root = resolve(options.root ?? process.cwd());
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`@wcstack/mcp: createPageHost(): the root "${root}" is not a directory.`);
  }
  const timeout = options.timeout ?? 10_000;

  hostOpen = true;
  const tap = tapConsole(options.stderr ?? ((line) => { process.stderr.write(`${line}\n`); }));
  // an edit to a module the state file imports reaches the page opened again (src/moduleReload.ts)
  const stopFollowing = followModuleEdits();
  let restoreDom: () => Promise<void>;
  try {
    restoreDom = await installDom({ url: `${ORIGIN}/` });
  } catch (error) {
    stopFollowing();
    tap.restore();
    hostOpen = false;
    throw error;
  }
  // The host stays on the page it opened. A click on a link that opens a window (target="_blank"),
  // or a form with one, would have happy-dom request the address and load it as another page.
  const { happyDOM } = window as unknown as {
    happyDOM: { setURL(url: string): void; settings: { navigation: { disableChildPageNavigation: boolean } } };
  };
  happyDOM.settings.navigation.disableChildPageNavigation = true;

  let app: MountedApp | null = null;
  let page: string | null = null;
  let closed = false;
  let detachHook: (() => void) | null = null;
  const listeners = new Set<() => void>();
  /** One thing at a time: an `open()` must not land in the middle of a write. */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };

  const within = (file: string): boolean => {
    const rel = relative(root, file);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  };

  /** `<wcs-state src>` names a URL under the page's origin: the file at that path under the root. */
  const resolveModule = (url: URL): string | null => {
    if (url.origin !== ORIGIN) return null;
    let file: string;
    try {
      file = join(root, decodeURIComponent(url.pathname));
    } catch {
      return null;
    }
    return within(file) ? file : null;
  };

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        tap.push("error", `A change listener threw: ${messageOf(error)}`);
      }
    }
  };

  /** Attaches to the DevTools hook once `@wcstack/state` has registered there (the first mount). */
  const listenToState = (): void => {
    if (detachHook !== null) return;
    const registry = (globalThis as Record<string, unknown>)[HOOK] as
      | { addListener?(listener: { onEvent(sourceId: string, event: { type?: string }): void }): () => void }
      | undefined;
    if (typeof registry?.addListener !== "function") return;
    detachHook = registry.addListener({
      onEvent(_sourceId, event) {
        if (event.type === "state:update-batch") notify();
      },
    });
  };

  const opened = (): MountedApp => {
    if (closed) throw new Error("The page host is closed.");
    if (app === null) throw new Error(`No page is open. Open one first: page_open { "file": "index.html" }.`);
    return app;
  };

  const stateOrNull = (mounted: MountedApp): StateHandle | null => {
    try {
      return mounted.state();
    } catch {
      return null;
    }
  };

  const state = (): StateHandle => {
    const handle = stateOrNull(opened());
    if (handle === null) throw new Error(`"${page}" has no <wcs-state>.`);
    return handle;
  };

  /** Checks a path before it reaches the state: a key the state lacks would read `undefined`, and a write would make it. */
  const checkPath = (handle: StateHandle, path: unknown, indexes: readonly number[], writing: boolean): StateKey[] => {
    if (typeof path !== "string" || path === "") throw new Error(`"path" must be a state path — a key, or a dot path under one ("items.*.name").`);
    const keys = keysOf(handle);
    const head = path.split(".")[0];
    const exact = keys.find((k) => k.key === path);
    if (exact === undefined && !keys.some((k) => k.key === head || k.key.startsWith(`${head}.`))) {
      throw new Error(`The state has no "${head}". Its keys: ${keys.map((k) => k.key).join(", ") || "(none)"}.`);
    }
    if (exact?.kind === "method") {
      throw new Error(`"${path}" is a method: call it with state_call { "method": "${path}" }.`);
    }
    if (writing && exact?.kind === "getter" && exact.settable !== true) {
      throw new Error(`"${path}" is a getter without a setter: write what it reads instead.`);
    }
    const stars = path.split(".").filter((segment) => segment === "*").length;
    if (indexes.length !== stars || indexes.some((i) => !Number.isInteger(i) || i < 0)) {
      throw new Error(
        `"${path}" has ${stars} "*", so "indexes" must be ${stars === 0 ? "left out (or empty)" : `${stars} row index(es) — one per "*", from 0`}; got ${JSON.stringify(indexes)}.`,
      );
    }
    return keys;
  };

  const read = (handle: StateHandle, path: string, indexes: readonly number[]): unknown =>
    handle.read((s: { $resolve(path: string, indexes: readonly number[]): unknown }) => s.$resolve(path, indexes));

  return {
    root,
    get page() {
      return page;
    },

    open(file) {
      return inTurn(async () => {
        if (closed) throw new Error("The page host is closed.");
        if (typeof file !== "string" || file === "") throw new Error(`"file" must be the page's file, relative to ${root}.`);
        const absolute = resolve(root, file);
        if (!within(absolute)) throw new Error(`"${file}" is outside the directory this server reads pages from (${root}).`);
        let text: string;
        try {
          text = await readFile(absolute, "utf8");
        } catch (error) {
          throw new Error(`Cannot read "${file}" (${absolute}): ${(error as NodeJS.ErrnoException).code ?? messageOf(error)}.`);
        }

        app?.unmount();
        app = null;
        page = null;
        const name = relative(root, absolute).split(sep).join("/");
        // the page's own address, so that what it names relatively (`<wcs-state src="./state.js">`) is found beside it
        happyDOM.setURL(`${ORIGIN}/${name.split("/").map(encodeURIComponent).join("/")}`);
        let mounted: MountedApp;
        try {
          mounted = await withTimeout(mount(bodyOf(text), { resolveModule }), timeout, name);
        } catch (error) {
          document.body.innerHTML = "";
          throw error;
        }
        app = mounted;
        page = name;
        listenToState();
        notify();
        const handle = stateOrNull(mounted);
        return {
          page: name,
          state: handle === null ? null : keysOf(handle),
          undefinedElements: [...undefinedElements(mounted.root)].sort(),
        };
      });
    },

    describe() {
      return keysOf(state());
    },

    read(path, indexes = []) {
      const handle = state();
      checkPath(handle, path, indexes, false);
      return read(handle, path, indexes);
    },

    write(path, value, indexes = []) {
      return inTurn(async () => {
        const handle = state();
        checkPath(handle, path, indexes, true);
        await handle.write((s: { $resolve(path: string, indexes: readonly number[], value: unknown): void }) => {
          s.$resolve(path, indexes, value);
        });
        await settle();
        return read(handle, path, indexes);
      });
    },

    call(method, args = []) {
      return inTurn(async () => {
        const handle = state();
        const methods = keysOf(handle).filter((k) => k.kind === "method");
        if (!methods.some((k) => k.key === method)) {
          throw new Error(`The state has no method "${method}". Its methods: ${methods.map((k) => k.signature ?? k.key).join(", ") || "(none)"}.`);
        }
        let result: unknown;
        await handle.write(async (s: Record<string, (...a: unknown[]) => unknown>) => {
          result = await s[method](...args);
        });
        await settle();
        return result;
      });
    },

    snapshot(selector) {
      const mounted = opened();
      if (selector === undefined) {
        return [...mounted.container.children].map(shown).filter((html) => html !== "").join("\n");
      }
      let found: Element[];
      try {
        found = [...mounted.root.querySelectorAll(selector)];
      } catch (error) {
        throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
      }
      if (found.length === 0) throw new Error(`No element on the page matches "${selector}".`);
      return found.map((el) => el.outerHTML).join("\n");
    },

    fire(selector, type, init = {}) {
      return inTurn(async () => {
        const mounted = opened();
        let target: Element | null;
        try {
          target = mounted.root.querySelector(selector);
        } catch (error) {
          throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
        }
        if (target === null) throw new Error(`No element on the page matches "${selector}".`);
        if (init.value !== undefined) (target as unknown as { value: unknown }).value = init.value;
        if (init.checked !== undefined) (target as unknown as { checked: boolean }).checked = init.checked;
        const before = window.location.href;
        let defaultPrevented: boolean;
        if (type === "click" && init.detail === undefined) {
          // A user's click. happy-dom acts on a MouseEvent as a browser does (a checkbox is ticked and
          // fires `input` and `change`, a submit button submits its form, a label reaches its
          // control), and on a plain Event not at all.
          if ((target as { disabled?: unknown }).disabled === true) {
            // (happy-dom drops the event, as a browser does: no handler would run, and nothing would say so)
            throw new Error(`"${selector}" is disabled: a click does nothing on it.`);
          }
          const { MouseEvent } = window as unknown as { MouseEvent: new (type: string, init: EventInit) => Event };
          const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
          target.dispatchEvent(event);
          ({ defaultPrevented } = event);
        } else {
          defaultPrevented = !dispatch(target, type, { cancelable: true, ...(init.detail === undefined ? {} : { detail: init.detail }) });
        }
        await settle();
        // A link, or a form nothing cancelled, asks for another page. The window of a host does not
        // load one — happy-dom moves its address and leaves the page in place — so say where it went.
        return window.location.href === before ? { defaultPrevented } : { defaultPrevented, location: window.location.href };
      });
    },

    tree() {
      const handle = state();
      const out: Record<string, unknown> = {};
      for (const { key, kind } of keysOf(handle)) {
        if (kind === "method" || key.includes("*")) continue;
        try {
          out[key] = read(handle, key, []);
        } catch (error) {
          out[key] = `[error: ${messageOf(error)}]`;
        }
      }
      return out;
    },

    takeConsole() {
      return tap.take();
    },

    report(level, text) {
      tap.push(level, text);
    },

    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async close() {
      if (closed) return;
      closed = true;
      await queue;
      detachHook?.();
      detachHook = null;
      listeners.clear();
      app?.unmount();
      app = null;
      page = null;
      try {
        await restoreDom();
      } finally {
        stopFollowing();
        tap.restore();
        hostOpen = false;
      }
    },
  };
}
