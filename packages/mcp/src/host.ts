/**
 * The page host: one wcstack page running headlessly in this process, and the handful of things an
 * agent does with it — open it, look at its state, change it, act as a user would, read what it shows.
 *
 * The page runs as a test's does: `installDom()` gives the process a happy-dom window, and `mount()`
 * (`@wcstack/testing`) registers `<wcs-state>` and the I/O elements that need no browser (`IO`),
 * inserts the page's body and waits for its bindings. The state is reached through `<wcs-state>`'s own
 * API — `createState()` and `$resolve`, as `mount()`'s `state()` does — so a write here travels the
 * same path as a write from the page's code. `@wcstack/state` is not changed, and nothing of its
 * internals is read. What the page requests is held for the agent to answer (src/network.ts), and
 * what it expects of a browser's window is in src/window.ts.
 *
 * What changes is heard through the DevTools Hook Protocol (docs/devtools-hook-protocol.md): the
 * host attaches as a listener and tells its own listeners at every `state:update-batch` (one per
 * drain). While it is attached the engine keeps the DevTools' binding ledger, at a cost a page
 * under inspection can pay; the host keeps what it reports (`state:binding-added` / `-removed`)
 * to say, in a snapshot, what the rows of a `for:` show — they keep no `data-wcs` of their own.
 *
 * One host per process: the window's globals and the console are the process's own.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { realpathSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fire as dispatch, installDom, mount, settle, type BootstrapFunction, type StateHandle } from "@wcstack/testing";
import { showNode, tapConsole, type ConsoleLevel, type ConsoleMessage } from "./consoleTap.js";
import { toJsonable, typeOf } from "./json.js";
import { followPageModules } from "./modules.js";
import { holdRequests, isFile, type Network, type PageRequest, type RequestAnswer } from "./network.js";
import { checkOptions, isFunction, isPositiveNumber, isString, type OptionSpec } from "./options.js";
import { bodyOf, headOf, notLoaded } from "./page.js";
import { equipWindow, type DialogAnswer, type PageWindow } from "./window.js";

/** What a top-level key of the state is. */
export type StateKeyKind = "data" | "list" | "getter" | "method";

export interface StateKey {
  /** The key as the state declares it — a path getter's is its path (`"items.*.subtotal"`). */
  readonly key: string;
  readonly kind: StateKeyKind;
  /**
   * What the value is now (`"number"`, `"null"`, `"array(3)"`, …): a `data` / `list` key's, and in
   * `describe()` a getter's (not a path getter's, which needs its rows).
   */
  readonly type?: string;
  /**
   * In `describe()`: the value now, as JSON (`toJsonable`), when it takes at most `SHOWN_VALUE_CHARS`
   * characters. A longer one is left out — read it.
   */
  readonly value?: unknown;
  /** In `describe()`: what a getter threw when it was read. */
  readonly error?: string;
  /** `method`: its head as written (`"add(name, price)"`, `"async save()"`). */
  readonly signature?: string;
  /** `getter`: it has a setter, so it can be written. */
  readonly settable?: true;
}

export interface OpenedPage {
  /** The file, relative to the root, with `/`. */
  readonly page: string;
  /** The page's address once it was ready (a router may have moved it): path, query and fragment. */
  readonly location: string;
  /**
   * The keys of the page's state, as `describe()` gives them; `null` when the page has no `<wcs-state>`,
   * or one whose state is itself a request that waits for its answer.
   */
  readonly state: readonly StateKey[] | null;
  /**
   * Custom elements on the page that nothing defined, by tag name. The host registers `<wcs-state>` and
   * the elements of `IO`, and runs no script of the page: a `<wcs-ws>` or the page's own element
   * stays an unknown element here, and does nothing.
   */
  readonly undefinedElements: readonly string[];
  /**
   * Packages whose elements the page uses and the host runs, but which no script of the page loads
   * (`"@wcstack/debounce"`): in a browser those elements would stay undefined.
   */
  readonly missingScripts: readonly string[];
}

export interface OpenInit {
  /**
   * The address the page is opened at, for a page a server gives at several (a route:
   * `"/products/3"`). Without it: the page's `<base href>`, else its file's path under the root (an `index.html`: its directory).
   */
  readonly url?: string;
  /** Empties `localStorage` and `sessionStorage` first; else they keep what the pages before left, as on a reload. */
  readonly fresh?: boolean;
}

/** Where the page is, or asked to go. */
export interface Whereabouts {
  /** The page's address, when it is not what it was: the page moved itself (a router, a fragment, Back). */
  readonly location?: string;
  /**
   * Another page the page asked for — a link, a form no handler cancelled, `location.href = …`. A
   * browser would have left the page for it; the host stays on it, at its address. A path, query and
   * fragment for a page of the same site, else the whole URL.
   */
  readonly leaves?: string;
}

/** What a call to a method came to. */
export interface CallResult {
  /** What the method returned. */
  readonly result?: unknown;
  /**
   * It had not returned: it waits for the answer to a request (`takeRequests()`), or for something that
   * did not come within `CALL_MS`. It goes on by itself, and `takeReturned()` says what came of it.
   */
  readonly pending?: true;
}

/** What came of a call that was answered `pending`, once the method returned. */
export interface Returned {
  readonly method: string;
  /** What it returned, as JSON, when it is short (as `describe()` shows a value). */
  readonly result?: unknown;
  /** What it returned is, when it is too long to show (or `undefined`). */
  readonly type?: string;
  /** What it threw. */
  readonly error?: string;
}

export interface FireInit {
  /** Assigned to the element's `value` before the event (an `input` / `change` a user's typing makes). */
  readonly value?: unknown;
  /** Assigned to the element's `checked` before the event. A `click` ticks a checkbox by itself. */
  readonly checked?: boolean;
  /** Makes the event a `CustomEvent` with this `detail` — a `click` too, which then does nothing by itself. */
  readonly detail?: unknown;
  /** How a `confirm()` or `prompt()` it brings up is answered (default `"accept"`). */
  readonly dialog?: DialogAnswer;
}

export interface FireResult {
  /** A handler called `preventDefault()` on the event fired (it is cancelable). */
  readonly defaultPrevented: boolean;
  /**
   * The click submitted a form, and this is that submit's answer: whether a handler cancelled it
   * (`onsubmit#prevent`). `defaultPrevented` is the click's own.
   */
  readonly submit?: { readonly defaultPrevented: boolean };
  /**
   * The click asked a form to submit, and these of its controls refused — a required one left
   * empty, a value of the wrong type, … Nothing was submitted, as in a browser, which would point
   * the user at the first one.
   */
  readonly invalid?: readonly InvalidControl[];
}

/** A form control that refused a submit. */
export interface InvalidControl {
  /** The control, as its start tag. */
  readonly element: string;
  /** The checks it fails, by their `ValidityState` names: `"valueMissing"`, `"typeMismatch"`, … */
  readonly validity: readonly string[];
  /** The message the page gave it (`setCustomValidity()`), when it did. */
  readonly message?: string;
}

/**
 * Something that changed in the state: a path written — by the page's code, a binding, a write here
 * — with the row index of each of its `*`, or a top-level key whose value is not what it was (a
 * getter that reads what was written).
 */
export interface StateChange {
  readonly path: string;
  /** One row index per `*` in the path; left out for a path without `*`. */
  readonly indexes?: readonly number[];
  /** The value now, as JSON, when it is short (as `describe()` shows one). */
  readonly value?: unknown;
  /** What the value is now, when it is too long to show (or `undefined`). */
  readonly type?: string;
  /** What reading it threw (a getter). */
  readonly error?: string;
  /**
   * `false` for a key found by comparing values, not written: a getter that reads what was — or a
   * value the page changed in place, which no binding hears (a list needs a new array).
   */
  readonly written?: false;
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
   * load, …); no page is open then. A page whose `$connectedCallback` waits for the answer to a request
   * is open meanwhile: its bindings are up.
   */
  open(file: string, init?: OpenInit): Promise<OpenedPage>;
  /** The keys of the open page's state, with what each value is now (and the value, when it is short). */
  describe(): StateKey[];
  /** The value at a state path; `indexes` gives one row index per `*` in it. */
  read(path: string, indexes?: readonly number[]): unknown;
  /** Writes the value at a state path, waits for the page to follow, and returns the value read back. */
  write(path: string, value: unknown, indexes?: readonly number[]): Promise<unknown>;
  /**
   * Calls a method of the state, waits for it and for the page to follow, and says what it returned —
   * or that it had not returned when there was nothing left to wait for.
   */
  call(method: string, args?: readonly unknown[]): Promise<CallResult>;
  /** The methods that returned since the last call, of those `call()` had answered `pending`. */
  takeReturned(): Returned[];
  /**
   * The rendered markup: the elements a selector matches, or — without one — the page's body
   * (its `<wcs-state>` and `<script>` elements left out, at any depth). A form control shows what it
   * holds now (`value`, `checked`, `selected`), an element a binding renders where the markup no
   * longer says so carries `data-wcs-bound` (`BOUND`), and the comment a `for:` leaves names its list
   * (`<!--wcs-for: todos-->`); everything else is the DOM's own serialization.
   */
  snapshot(selector?: string): string;
  /**
   * Dispatches an event on the first element the selector matches, and waits for the page to follow.
   * A `click` is a user's click: it ticks a checkbox, picks a radio button, submits the form of a
   * submit button (`FireResult.submit`, or `FireResult.invalid` when its controls refuse), reaches
   * the control of a label. Any other event only runs its handlers.
   */
  fire(selector: string, type: string, init?: FireInit): Promise<FireResult>;
  /** Back (below 0) or forward in the page's history, as the browser's buttons go. Throws when it has no such entry. */
  go(steps: number): Promise<void>;
  /** Where the page went since the last call (or since it was opened). Empty when it stayed. */
  takeWhereabouts(): Whereabouts;
  /** The state's data and getters by top-level key (no methods, no path getters). */
  tree(): Record<string, unknown>;
  /**
   * The requests of the page that wait for an answer (`respond()`), oldest first, then those the page
   * gave up since the last call.
   */
  takeRequests(): PageRequest[];
  /** Answers a request of the page, and waits for the page to follow. */
  respond(id: number, answer?: RequestAnswer): Promise<void>;
  /**
   * What the page printed since the last call. (Not @wcstack/state's word, 5 s after a page opened,
   * that an element is undefined: `open()` said which are, and the advice to load a script is no help here.)
   */
  takeConsole(): ConsoleMessage[];
  /**
   * What changed in the state since the last call (or since the page was opened): the paths written,
   * in the order they were first written, then the top-level keys whose value differs that no path
   * written already says (a getter). Empty when no page with a state is open.
   */
  takeChanges(): StateChange[];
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

/**
 * The wcstack elements the host runs beside `<wcs-state>`, by package: those whose platform API is
 * there without a browser. A request is held for the agent (src/network.ts), a timer is a timer, and
 * the router has the window's history. (An `<wcs-infinite-scroll>` is defined with them, but nothing
 * scrolls here.)
 */
const IO: Readonly<Record<string, { readonly tags: readonly string[]; readonly define: BootstrapFunction }>> = {
  "@wcstack/router": {
    tags: ["wcs-router", "wcs-route", "wcs-outlet", "wcs-layout", "wcs-layout-outlet", "wcs-link", "wcs-head", "wcs-guard-handler"],
    define: async () => (await import("@wcstack/router")).bootstrapRouter(),
  },
  "@wcstack/storage": {
    tags: ["wcs-storage"],
    define: async () => (await import("@wcstack/storage")).bootstrapStorage(),
  },
  "@wcstack/fetch": {
    tags: ["wcs-fetch", "wcs-fetch-header", "wcs-fetch-body", "wcs-infinite-scroll"],
    define: async () => (await import("@wcstack/fetch")).bootstrapFetch(),
  },
  "@wcstack/debounce": {
    tags: ["wcs-debounce", "wcs-throttle"],
    define: async () => (await import("@wcstack/debounce")).bootstrapDebounce(),
  },
  "@wcstack/timer": {
    tags: ["wcs-timer"],
    define: async () => (await import("@wcstack/timer")).bootstrapTimer(),
  },
};

/** How long `call()` waits for a method that waits for no request, in ms (or the host's `timeout`, when that is less). */
export const CALL_MS = 3000;

/** Run before the first page goes in, `<wcs-state>` last, as a page's scripts are written. Loaded late: they need the window. */
const BOOTSTRAPS: readonly BootstrapFunction[] = [
  ...Object.values(IO).map(({ define }) => define),
  async () => (await import("@wcstack/state")).bootstrapState(),
];

/** Elements `snapshot()` leaves out of the body: they are the page's code, not what it shows. */
const NOT_SHOWN = "wcs-state, script";

/** Elements whose markup in `snapshot()` is what they hold now — a value typed, a box ticked, an option picked. */
const FORM_CONTROLS = "input, textarea, option";

/** Elements without an end tag in the HTML serialization. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/**
 * The attribute `snapshot()` writes on an element with what its bindings show, where the markup no
 * longer says so: the rows a `for:` renders keep no `data-wcs`, and a `{{ }}` text leaves none.
 * It is in the answer only, not in the DOM.
 */
const BOUND = "data-wcs-bound";

/** How long a value `describe()` shows beside its key may be, in characters of JSON. */
const SHOWN_VALUE_CHARS = 200;

/** The checks of a form control's `ValidityState`, by name. */
const VALIDITY = [
  "valueMissing", "typeMismatch", "patternMismatch", "tooLong", "tooShort",
  "rangeUnderflow", "rangeOverflow", "stepMismatch", "badInput", "customError",
] as const;

const HOOK = "__WCSTACK_DEVTOOLS_HOOK__";

/** A binding the DevTools ledger reported: the property of a node it sets, the state path, and the rows of that path's `*`. */
interface Bound {
  readonly node: Node;
  readonly prop: string;
  readonly path: string;
  readonly indexes: readonly number[];
}

/** An address of the DevTools Hook Protocol: a state path, and the rows of its `*`. */
interface HookAddress {
  readonly absolutePathInfo?: { readonly pathInfo?: { readonly path?: unknown }; readonly stateElement?: unknown };
  readonly listIndex?: { readonly indexes?: readonly number[] } | null;
}

/** An event of the DevTools Hook Protocol, as far as the host reads one. */
interface HookEvent {
  readonly type?: string;
  readonly binding?: { readonly node?: Node; readonly propName?: unknown; readonly statePathName?: unknown };
  readonly absoluteAddress?: HookAddress;
  /** `state:update-batch`: the addresses written in the drain. */
  readonly addresses?: Iterable<HookAddress>;
}

let hostOpen = false;

/**
 * The open page, as a mark on its code: what the host runs of it — its mount, a method, a click —
 * runs in this context, and Node carries it along to the timers and the promises it starts. Code of a
 * page that is gone still has the old mark: what it asks for, prints or moves is not the page's. One
 * for the process: a host opened after another's close hears no page of the first.
 */
const pages = new AsyncLocalStorage<PageMark>();

interface PageMark {
  /** The mark of its modules (src/modules.ts). */
  readonly modules?: string;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A URL as a page names it, or `null` when it cannot be one. (`URL.parse()` is Node 22's.) */
function urlOf(text: string, base: URL): URL | null {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
}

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

/** The value as `describe()` shows it: as JSON when it is short, left out when it is long (or `undefined`). */
function shortValue(value: unknown): { value?: unknown } {
  const json = toJsonable(value);
  return json !== undefined && JSON.stringify(json).length <= SHOWN_VALUE_CHARS ? { value: json } : {};
}

/** What a method returned, as JSON when it is short, else what it is. */
function resultOf(value: unknown): { result: unknown } | { type: string } {
  const shown = shortValue(value);
  return "value" in shown ? { result: shown.value } : { type: typeOf(value) };
}

/** Lets the page follow, and what it fetched from a file be read and parsed, which takes a turn more. */
async function calm(): Promise<void> {
  await settle();
  await settle();
}

/** A change at a path, with the value there now (`readNow`) as `describe()` shows one. */
function change(path: string, indexes: readonly number[], readNow: () => unknown): StateChange {
  const at = indexes.length > 0 ? { path, indexes } : { path };
  let value: unknown;
  try {
    value = readNow();
  } catch (error) {
    return { ...at, error: messageOf(error) };
  }
  const shown = shortValue(value);
  return { ...at, ...("value" in shown ? shown : { type: typeOf(value) }) };
}

/** The state's top-level keys; `withValues` adds what each value is now, reading the getters (`describe()`). */
function keysOf(handle: StateHandle, withValues = false): StateKey[] {
  return handle.read((state: Record<string, unknown>) =>
    Object.keys(state)
      .filter((key) => !key.startsWith("$"))
      .map((key): StateKey => {
        const descriptor = Object.getOwnPropertyDescriptor(state, key);
        if (descriptor === undefined || descriptor.get !== undefined) {
          const getter: StateKey = descriptor?.set !== undefined ? { key, kind: "getter", settable: true } : { key, kind: "getter" };
          // a path getter's value is one per row: read it with its indexes
          if (!withValues || key.includes("*")) return getter;
          try {
            const value = state[key];
            return { ...getter, type: typeOf(value), ...shortValue(value) };
          } catch (error) {
            return { ...getter, error: messageOf(error) };
          }
        }
        const value: unknown = descriptor.value;
        if (typeof value === "function") {
          const signature = signatureOf(value as (...args: never[]) => unknown);
          return signature === undefined ? { key, kind: "method" } : { key, kind: "method", signature };
        }
        return { key, kind: Array.isArray(value) ? "list" : "data", type: typeOf(value), ...(withValues ? shortValue(value) : {}) };
      }));
}

/** A control that refused a submit, and why. (happy-dom's own message is the same for every check.) */
function invalidControl(el: Element): InvalidControl {
  const { validity, validationMessage } = el as HTMLInputElement;
  const failed = VALIDITY.filter((name) => validity[name]);
  return { element: showNode(el), validity: failed, ...(validity.customError ? { message: validationMessage } : {}) };
}

/** What the ledger's event says of a binding — `null` for one the host cannot place (no node, or no path). */
function boundOf(event: HookEvent): Bound | null {
  const { node, propName, statePathName } = event.binding ?? {};
  if (typeof node?.nodeType !== "number" || typeof propName !== "string" || typeof statePathName !== "string") return null;
  return { node, prop: propName, path: statePathName, indexes: event.absoluteAddress?.listIndex?.indexes ?? [] };
}

/** The tags of the custom elements on the page, and in the templates still on it. */
function customTags(root: ParentNode, names = new Set<string>()): Set<string> {
  for (const el of root.querySelectorAll("*")) {
    if (el.localName.includes("-")) names.add(el.localName);
    if (el.localName === "template") customTags((el as HTMLTemplateElement).content, names);
  }
  return names;
}

interface StateElement extends HTMLElement {
  createState(mutability: "readonly" | "writable", callback: (state: never) => void): void;
  createStateAsync(mutability: "readonly" | "writable", callback: (state: never) => Promise<void>): Promise<void>;
}

/** The `<wcs-state>` of the page itself: not a volume of it, nor a component's. */
const rootElement = (): StateElement | undefined =>
  [...document.querySelectorAll<StateElement>("wcs-state")].find((el) => !el.hasAttribute("mount") && !el.hasAttribute("bind-component"));

/** The form control that keeps a click on the element from doing anything: itself, or one around it, disabled — or in a disabled `<fieldset>`. */
function disabledAt(el: Element): Element | null {
  const control = el.closest("button, input, select, textarea");
  if (control === null) return null;
  if ((control as HTMLButtonElement).disabled) return control;
  for (let set = control.closest("fieldset"); set !== null; set = set.parentElement?.closest("fieldset") ?? null) {
    // (the controls in its first `<legend>` stay enabled)
    const legend = [...set.children].find((child) => child.localName === "legend");
    if (set.hasAttribute("disabled") && !legend?.contains(control)) return control;
  }
  return null;
}

/** The attributes of a tag as the page wrote them, put on the window's own element — but for event handlers. */
function copyAttributes(el: Element, attributes: string): void {
  const probe = document.createElement("template");
  probe.innerHTML = `<i ${attributes}></i>`;
  for (const { name, value } of probe.content.firstElementChild?.attributes ?? []) {
    if (!name.startsWith("on")) el.setAttribute(name, value);
  }
}

/**
 * The page's root state, read and written as `mount()`'s `state()` does — made here, since a page whose
 * `$connectedCallback` waits for an answer is used before `mount()` hands its own back. `null` without
 * a `<wcs-state>`, or while its state is loading.
 */
function rootState(): StateHandle | null {
  const element = rootElement();
  if (element === undefined) return null;
  const handle: StateHandle = {
    element,
    read(fn) {
      let out!: ReturnType<typeof fn>;
      element.createState("readonly", (state) => {
        out = fn(state);
      });
      return out;
    },
    async write(fn) {
      await element.createStateAsync("writable", async (state) => {
        await fn(state);
      });
    },
  };
  try {
    handle.read(() => undefined);
  } catch {
    return null;
  }
  return handle;
}

/** How `snapshot()` writes the page: the DOM's own serialization, but for these. */
interface Display {
  /** Attributes written otherwise, by element: the value to write, or `null` to leave the attribute out. */
  readonly attributes: Map<Element, Map<string, string | null>>;
  /** A text area's text: what it holds now. */
  readonly texts: Map<Element, string>;
  /** The comment a `for:` leaves where its template was, and the list it renders: `todos`, `groups.*.items [0]`. */
  readonly lists: Map<Node, string>;
  /** Elements written out here because something under them is: each one's tags around what its children show. */
  readonly above: Set<Element>;
  /** Leave the page's code (`NOT_SHOWN`) out. */
  readonly hide: boolean;
  /** A text's or a comment's markup is read from this holder: the DOM's escaping. */
  readonly holder: Element;
}

const escapeAttribute = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** What `snapshot()` writes otherwise in the body: form controls' state, the bindings rows keep no trace of, and — `hide` — the page's code. */
function display(body: Element, bindings: Iterable<Bound>, hide: boolean): Display {
  const attributes = new Map<Element, Map<string, string | null>>();
  const texts = new Map<Element, string>();
  const set = (el: Element, name: string, value: string | null): void => {
    const changes = attributes.get(el) ?? new Map<string, string | null>();
    attributes.set(el, changes.set(name, value));
  };
  // A control a user (or a binding) changed keeps its first value in its attributes.
  for (const el of body.querySelectorAll(FORM_CONTROLS)) {
    if (el.localName === "textarea") {
      const { value, defaultValue } = el as HTMLTextAreaElement;
      if (value !== defaultValue) texts.set(el, value);
    } else if (el.localName === "option") {
      const { selected } = el as HTMLOptionElement;
      if (selected !== el.hasAttribute("selected")) set(el, "selected", selected ? "" : null);
    } else {
      const { type, checked, value } = el as HTMLInputElement;
      if (type === "checkbox" || type === "radio") {
        if (checked !== el.hasAttribute("checked")) set(el, "checked", checked ? "" : null);
      } else if (value !== (el.getAttribute("value") ?? "")) {
        set(el, "value", value);
      }
    }
  }
  // An element's own data-wcs says what its bindings are; a row's element has none left, and a
  // `{{ }}` text leaves nothing — on the element around it. A `for:` leaves a bare comment; it takes
  // no filter, so its path is all it said. (An `if:` does too, but the ledger leaves out its
  // filters — `if: shown|not` would read `if: shown` — so its comment stays as it is.)
  const shows = new Map<Element, string[]>();
  const lists = new Map<Node, string>();
  for (const { node, prop, path, indexes } of bindings) {
    if (!body.contains(node)) continue;
    const where = `${path}${indexes.length > 0 ? ` [${indexes.join(",")}]` : ""}`;
    if (node.nodeType === 8) {
      if (prop === "for") lists.set(node, where);
      continue;
    }
    const text = node.nodeType === 3;
    const el = text ? node.parentElement : (node as Element);
    if (el === null || (!text && el.hasAttribute("data-wcs"))) continue;
    const line = `${text ? "text" : prop}: ${where}`;
    const lines = shows.get(el) ?? [];
    if (!lines.includes(line)) shows.set(el, [...lines, line]);
  }
  for (const [el, lines] of shows) set(el, BOUND, lines.join("; "));

  const above = new Set<Element>();
  const climb = (from: Element | null): void => {
    for (let el = from; el !== null && !above.has(el); el = el.parentElement) above.add(el);
  };
  for (const el of [...attributes.keys(), ...texts.keys()]) climb(el.parentElement);
  for (const comment of lists.keys()) climb(comment.parentElement);
  const hideIn = (root: ParentNode, host: Element | null): void => {
    for (const el of root.querySelectorAll(NOT_SHOWN)) {
      climb(el.parentElement);
      climb(host);
    }
    // (a template's markup is not among the elements around it)
    for (const el of root.querySelectorAll("template")) hideIn(el.content, el);
  };
  if (hide) hideIn(body, null);
  return { attributes, texts, lists, above, hide, holder: document.createElement("div") };
}

/** A node's markup as `display` says. No element is copied, so no constructor runs. */
function write(node: Node, shown: Display): string {
  if (node.nodeType !== 1) {
    const list = shown.lists.get(node);
    if (list !== undefined) return `<!--${(node as Comment).data}: ${list}-->`;
    // a text or a comment beside what is written here: escaped as the DOM does it
    shown.holder.replaceChildren(node.cloneNode(false));
    return shown.holder.innerHTML;
  }
  const el = node as Element;
  if (shown.hide && el.matches(NOT_SHOWN)) return "";
  const changes = shown.attributes.get(el);
  const text = shown.texts.get(el);
  const under = shown.above.has(el);
  if (changes === undefined && text === undefined && !under) return el.outerHTML;
  let attributes = "";
  for (const { name, value } of el.attributes) {
    const next = changes?.has(name) ? (changes.get(name) as string | null) : value;
    if (next !== null) attributes += ` ${name}="${escapeAttribute(next)}"`;
  }
  for (const [name, value] of changes ?? []) {
    if (value !== null && !el.hasAttribute(name)) attributes += ` ${name}="${escapeAttribute(value)}"`;
  }
  const tag = el.localName;
  if (VOID.has(tag)) return `<${tag}${attributes}>`;
  let inner: string;
  if (text !== undefined) {
    shown.holder.textContent = text;
    inner = shown.holder.innerHTML;
  } else {
    const { childNodes } = tag === "template" ? (el as HTMLTemplateElement).content : el;
    inner = under ? [...childNodes].map((child) => write(child, shown)).join("") : el.innerHTML;
  }
  return `<${tag}${attributes}>${inner}</${tag}>`;
}

/**
 * Whether a page that still connects can only be waiting for the answer to a request: its state is up
 * (or there is none to wait for), or the state is that request. One whose module is still loading is not.
 */
const onlyWaits = (): boolean => {
  const element = document.querySelector("wcs-state");
  return element === null || rootState() !== null || /\.json(?:[?#]|$)/.test(element.getAttribute("src") ?? "");
};

export async function createPageHost(options: PageHostOptions = {}): Promise<PageHost> {
  checkOptions("createPageHost()", options, HOST_OPTIONS);
  if (hostOpen) {
    throw new Error("@wcstack/mcp: createPageHost(): a page host is already open in this process — the page's window and the console are the process's own. Close it first.");
  }
  const root = resolve(options.root ?? process.cwd());
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`@wcstack/mcp: createPageHost(): the root "${root}" is not a directory.`);
  }
  const realRoot = realpathSync(root);
  const timeout = options.timeout ?? 10_000;

  let current: PageMark = {};
  const isCurrent = (): boolean => (pages.getStore() ?? current) === current;

  hostOpen = true;
  const tap = tapConsole(options.stderr ?? ((line) => { process.stderr.write(`${line}\n`); }), undefined, isCurrent);
  // the page's modules are found as in a browser, and read again when the page is opened again (src/modules.ts)
  const modules = followPageModules({ origin: ORIGIN, fileOf: (url) => fileAt(url), onNote: (text) => tap.push("warn", text), running: () => pages.getStore()?.modules });
  let restoreDom: () => Promise<void>;
  let network: Network;
  let browser: PageWindow;
  try {
    restoreDom = await installDom({ url: `${ORIGIN}/` });
    browser = equipWindow({ onDialog: (said) => tap.push("info", said), isCurrent });
    network = holdRequests({ origin: ORIGIN, fileOf: (url) => fileAt(url), isCurrent });
  } catch (error) {
    modules.stop();
    tap.restore();
    hostOpen = false;
    throw error;
  }
  // The host stays on the page it opened. A click on a link that opens a window (target="_blank"),
  // or a form with one, would have happy-dom request the address and load it as another page.
  const { happyDOM } = window as unknown as {
    happyDOM: { settings: { navigation: { disableChildPageNavigation: boolean } } };
  };
  happyDOM.settings.navigation.disableChildPageNavigation = true;

  let page: string | null = null;
  /** The elements `open()` reported as undefined. */
  let unknownTags: readonly string[] = [];
  /** The address an answer gave last. */
  let toldLocation = "";
  /** Where a page with a `<base href>` is served: the path of the base, which is the page's own directory. */
  let served: { readonly path: string; readonly directory: string } | null = null;
  let closed = false;
  let detachHook: (() => void) | null = null;
  /** The page's bindings, as the DevTools ledger reports them, by the ledger's own entry. */
  const bindings = new Map<object, Bound>();
  /** The paths written since the last `takeChanges()`, as the drains report them: `"todos.*.done 1"` → its parts. */
  const written = new Map<string, { readonly path: string; readonly indexes: readonly number[] }>();
  /** The top-level values at the last `takeChanges()` (or the page's opening), as JSON text, by key. */
  let baseline: Map<string, string> | null = null;
  /** What came of the calls answered `pending`, until `takeReturned()`. */
  let returned: Returned[] = [];
  /** The elements' registration, once. */
  let registered: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  /** One thing at a time: an `open()` must not land in the middle of a write. */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const run = (): Promise<T> => pages.run(current, work);
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };

  /** Whether a path is under a directory (and not it). */
  const under = (directory: string, file: string): boolean => {
    const rel = relative(directory, file);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  };
  /** Whether a path is under the root, and what it names too: a link may lead out of it. */
  const within = (file: string): boolean => {
    if (!under(root, file)) return false;
    try {
      return under(realRoot, realpathSync(file));
    } catch {
      // nothing there: whoever reads it says so
      return true;
    }
  };

  /**
   * The file a URL under the page's origin names (a `<wcs-state src>`, a request): the one at that path
   * under the root — or, first, under the page's directory, for a page whose `<base href>` says that it
   * is served there (an app in a directory below the root, written to be served at `/`).
   */
  function fileAt(url: URL): string | null {
    if (url.origin !== ORIGIN) return null;
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return null;
    }
    if (served !== null && path.startsWith(served.path)) {
      const beside = join(served.directory, path.slice(served.path.length));
      if (within(beside) && isFile(beside)) return beside;
    }
    const file = join(root, path);
    return within(file) ? file : null;
  }

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        tap.push("error", `A change listener threw: ${messageOf(error)}`);
      }
    }
  };

  /**
   * Attaches to the DevTools hook once `@wcstack/state` has registered there (the first mount). The
   * engine then reports the bindings already there, and after every drain those added and removed.
   */
  const listenToState = (): void => {
    if (detachHook !== null) return;
    const registry = (globalThis as Record<string, unknown>)[HOOK] as
      | { addListener?(listener: { onEvent(sourceId: string, event: HookEvent): void }): () => void }
      | undefined;
    if (typeof registry?.addListener !== "function") return;
    detachHook = registry.addListener({
      onEvent(_sourceId, event) {
        if (event.type === "state:update-batch") {
          // (a component has a state of its own, and one of a page that is gone may still be written)
          const root = rootElement();
          const own = [...event.addresses ?? []].filter(({ absolutePathInfo }) => absolutePathInfo?.stateElement === root);
          if (own.length === 0) return;
          for (const { absolutePathInfo, listIndex } of own) {
            const path = absolutePathInfo?.pathInfo?.path;
            if (typeof path !== "string") continue;
            const indexes = listIndex?.indexes ?? [];
            written.set(`${path} ${indexes.join(",")}`, { path, indexes });
          }
          notify();
        } else if (event.type === "state:binding-removed" && event.binding !== undefined) bindings.delete(event.binding);
        else if (event.type === "state:binding-added" && event.binding !== undefined) {
          const bound = boundOf(event);
          if (bound !== null) bindings.set(event.binding, bound);
        }
      },
    });
  };

  const checkOpen = (): void => {
    if (closed) throw new Error("The page host is closed.");
    if (page === null) throw new Error(`No page is open. Open one first: page_open { "file": "index.html" }.`);
  };

  const state = (): StateHandle => {
    checkOpen();
    const handle = rootState();
    if (handle !== null) return handle;
    throw new Error(document.querySelector("wcs-state") === null
      ? `"${page}" has no <wcs-state>.`
      : `The <wcs-state> of "${page}" has no state yet: it waits for the answer to a request ("requests"), or is still loading.`);
  };

  /** Takes the page out: its elements disconnect, and what they asked for is forgotten. */
  const unmount = (): void => {
    document.body.innerHTML = "";
    browser.dropListeners();
    document.head.innerHTML = "";
    for (const el of [document.documentElement, document.body]) {
      for (const { name } of [...el.attributes]) el.removeAttribute(name);
    }
    page = null;
    returned = [];
    unknownTags = [];
    served = null;
    bindings.clear();
    baseline = null;
    network.clear();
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

  /** Each top-level data key's and getter's value now, as JSON text — what `takeChanges()` compares. */
  const topValues = (handle: StateHandle): Map<string, string> => {
    const out = new Map<string, string>();
    for (const { key, kind } of keysOf(handle)) {
      if (kind === "method" || key.includes("*")) continue;
      try {
        out.set(key, JSON.stringify(toJsonable(read(handle, key, []))) ?? "undefined");
      } catch (error) {
        out.set(key, `[error: ${messageOf(error)}]`);
      }
    }
    return out;
  };

  return {
    root,
    get page() {
      return page;
    },

    open(file, init = {}) {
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

        const name = relative(root, absolute).split(sep).join("/");
        // The page's own address, so that what it names relatively (`<wcs-state src="./state.js">`) is found
        // beside it. An index.html is visited at its directory: a router takes "/index.html" for no route.
        const own = new URL(`${ORIGIN}/${name.replace(/(^|\/)index\.html$/, "$1").split("/").map(encodeURIComponent).join("/")}`);
        const head = headOf(text);
        const base = head.base === null ? null : urlOf(head.base, own);
        const rooted = base !== null && base.origin === ORIGIN;
        const at = init.url === undefined ? (rooted ? base : own) : urlOf(init.url, rooted ? base : own);
        if (at === null || at.origin !== ORIGIN) throw new Error(`"url" must be an address of the page's own site, as a path ("/products/3"); got ${JSON.stringify(init.url)}.`);

        unmount();
        browser.openAt(at.href);
        if (head.base !== null) document.head.appendChild(document.createElement("base")).setAttribute("href", head.base);
        if (head.title !== null) document.head.appendChild(document.createElement("title")).innerHTML = head.title;
        if (rooted) served = { path: base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1), directory: dirname(absolute) };
        copyAttributes(document.documentElement, head.htmlAttributes);
        copyAttributes(document.body, head.bodyAttributes);
        const mark = modules.use({ imports: head.imports, base: document.baseURI });
        if (init.fresh === true) browser.clearStored();
        // (outside any page: what the packages set up as they register is every page's)
        registered ??= pages.exit(async () => {
          for (const bootstrap of BOOTSTRAPS) await bootstrap();
        });
        await registered;
        // from here on, what runs is this page's
        pages.enterWith(current = { modules: mark });
        try {
          // A page that waits for an answer is open: a `$connectedCallback` that awaits a fetch() runs once
          // the bindings are up. (Should it fail later, @wcstack/state says so on the console.)
          const connect = () => mount(bodyOf(text), { resolveModule: modules.stateFile, bootstrap: [] });
          if (await network.wait(connect, { ready: onlyWaits, limit: timeout }) === "late") {
            throw new Error(`"${name}" did not become ready within ${timeout} ms: an element on it never finished connecting (a <wcs-state> still loading its state, …).`);
          }
          // an element whose input a binding sets acts on it a turn later: a <wcs-fetch> asks for its url
          await calm();
        } catch (error) {
          unmount();
          notify();
          throw error;
        }
        page = name;
        listenToState();
        notify();
        const handle = rootState();
        const tags = customTags(document);
        unknownTags = [...tags].filter((tag) => customElements.get(tag) === undefined).sort();
        // what the page started with is not a change: changes count from here
        written.clear();
        baseline = handle === null ? null : topValues(handle);
        toldLocation = browser.address();
        return {
          page: name,
          location: toldLocation,
          state: handle === null ? null : keysOf(handle, true),
          undefinedElements: unknownTags,
          missingScripts: notLoaded(text, Object.keys(IO).filter((name) => IO[name].tags.some((tag) => tags.has(tag)))),
        };
      });
    },

    describe() {
      return keysOf(state(), true);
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
        await calm();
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
        let work!: Promise<void>;
        const done = await network.wait(() => (work = handle.write(async (s: Record<string, (...a: unknown[]) => unknown>) => {
          result = await s[method](...args);
        })), { limit: Math.min(timeout, CALL_MS) });
        await calm();
        if (typeof done === "object") return { result };
        const mark = current;
        const keep = (what: Returned): void => {
          if (mark === current) returned.push(what);
        };
        work.then(
          () => keep({ method, ...resultOf(result) }),
          (error: unknown) => keep({ method, error: messageOf(error) }),
        );
        return { pending: true };
      });
    },

    snapshot(selector) {
      checkOpen();
      const { body } = document;
      if (selector === undefined) {
        // the body's markup, text beside the elements too (a `{{ }}` straight in the body)
        const shown = display(body, bindings.values(), true);
        return [...body.childNodes].map((node) => write(node, shown)).join("").trim();
      }
      let found: Element[];
      try {
        found = [...document.querySelectorAll(selector)];
      } catch (error) {
        throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
      }
      if (found.length === 0) throw new Error(`No element on the page matches "${selector}".`);
      const shown = display(body, bindings.values(), false);
      return found.map((el) => write(el, shown)).join("\n");
    },

    fire(selector, type, init = {}) {
      return inTurn(async () => {
        checkOpen();
        let target: Element | null;
        try {
          target = document.querySelector(selector);
        } catch (error) {
          throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
        }
        if (target === null) throw new Error(`No element on the page matches "${selector}".`);
        if (init.value !== undefined) (target as unknown as { value: unknown }).value = init.value;
        if (init.checked !== undefined) (target as unknown as { checked: boolean }).checked = init.checked;
        let defaultPrevented: boolean;
        let submitted: Event | null = null;
        const refused: Element[] = [];
        const click = type === "click" && init.detail === undefined;
        const disabled = click ? disabledAt(target) : null;
        if (disabled !== null) {
          // (a browser runs no handler for it, and nothing would say so)
          throw new Error(`"${selector}" is disabled${disabled === target ? "" : ` (it is in ${showNode(disabled)})`}: a click does nothing on it.`);
        }
        const drawn = target.nextElementSibling;
        if (click && target.localName === "wcs-link" && drawn?.localName === "a") {
          // (hidden: the link draws its <a> beside itself)
          throw new Error(`"${selector}" is a <wcs-link>, which is hidden: a user clicks the <a> it draws after it, ${showNode(drawn)}.`);
        }
        browser.answerDialogs(init.dialog ?? "accept");
        if (click) {
          // A user's click. happy-dom acts on a MouseEvent as a browser does (a checkbox is ticked and
          // fires `input` and `change`, a submit button submits its form, a label reaches its
          // control), and on a plain Event not at all.
          // What the click makes of a form, in the same turn: its submit — whose cancelling the click's
          // own defaultPrevented does not show — or, first, the controls that refuse one ("invalid").
          const heard = (event: Event): void => {
            if (event.type === "submit") submitted = event;
            else if (!refused.includes(event.target as Element)) refused.push(event.target as Element);
          };
          document.addEventListener("submit", heard, true);
          document.addEventListener("invalid", heard, true);
          const { MouseEvent } = window as unknown as { MouseEvent: new (type: string, init: EventInit) => Event };
          const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
          try {
            target.dispatchEvent(event);
          } finally {
            document.removeEventListener("submit", heard, true);
            document.removeEventListener("invalid", heard, true);
          }
          ({ defaultPrevented } = event);
        } else {
          defaultPrevented = !dispatch(target, type, { cancelable: true, ...(init.detail === undefined ? {} : { detail: init.detail }) });
        }
        await calm();
        browser.answerDialogs("accept");
        return {
          defaultPrevented,
          ...(submitted === null ? {} : { submit: { defaultPrevented: (submitted as Event).defaultPrevented } }),
          ...(refused.length === 0 ? {} : { invalid: refused.map(invalidControl) }),
        };
      });
    },

    go(steps) {
      return inTurn(async () => {
        checkOpen();
        browser.go(steps);
        await calm();
      });
    },

    takeWhereabouts() {
      if (page === null) return {};
      const leaves = browser.takeLeave();
      const location = browser.address();
      const moved = location !== toldLocation;
      toldLocation = location;
      return { ...(moved ? { location } : {}), ...(leaves === null ? {} : { leaves }) };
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

    takeRequests() {
      return network.take();
    },

    respond(id, answer = {}) {
      return inTurn(async () => {
        checkOpen();
        network.respond(id, answer);
        await calm();
      });
    },

    takeReturned() {
      const out = returned;
      returned = [];
      return out;
    },

    takeConsole() {
      return tap.take().filter(({ text }) => !text.includes("[wcs/element-undefined]") || !unknownTags.some((tag) => text.includes(`<${tag}>`)));
    },

    takeChanges() {
      const recorded = [...written.values()];
      written.clear();
      const handle = page === null ? null : rootState();
      if (handle === null) return [];
      const before = baseline;
      const now = topValues(handle);
      baseline = now;
      // the state came only now (it was itself a request): what it starts with is not a change
      if (before === null) return [];
      const changes = recorded.map(({ path, indexes }) => change(path, indexes, () => read(handle, path, indexes)));
      // a key no path written already says: a getter that reads what was written, or a value the
      // page changed in place (a push into a list), which no drain names
      for (const [key, json] of now) {
        if (before.get(key) === json || changes.some((c) => c.path === key || c.path.startsWith(`${key}.`))) continue;
        changes.push({ ...change(key, [], () => read(handle, key, [])), written: false });
      }
      return changes;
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
      network.release();
      await queue;
      detachHook?.();
      detachHook = null;
      written.clear();
      listeners.clear();
      unmount();
      try {
        await restoreDom();
      } finally {
        network.restore();
        browser.restore();
        modules.stop();
        tap.restore();
        hostOpen = false;
      }
    },
  };
}
