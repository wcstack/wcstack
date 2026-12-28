/**
 * The page host: one wcstack page running headlessly in this thread, and the handful of things an
 * agent does with it — open it, look at its state, change it, act as a user would, read what it shows.
 *
 * `installDom()` (`@wcstack/testing`) gives the thread a happy-dom window, and the page is read into it as
 * a browser reads one, with its scripts (src/scripts.ts): `<wcs-state>` and the I/O elements that need no
 * browser (`IO`) are defined where the page loads them. Then the host waits for the bindings, as
 * `mount()` does. The state is reached through `<wcs-state>`'s own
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
 * One host at a time in a thread, since the window's globals and the console are the thread's own, and
 * one page for a host: in a server each page has a thread (src/threads.ts), which ends with it.
 */
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { waitForReady } from "@wcstack/server";
import { fire as dispatch, installDom, type StateHandle } from "@wcstack/testing";
import { giveObjectUrls } from "./blobs.js";
import { installClock, type PageClock } from "./clock.js";
import { showNode, tapConsole, type ConsoleLevel, type ConsoleMessage } from "./consoleTap.js";
import { formValueOf, internalValidity } from "./internals.js";
import { isList, placeOf, textOf, thrownText, toJsonable, typeOf } from "./json.js";
import { followPageModules } from "./modules.js";
import { holdRequests, type Network, type PageRequest, type Received, type RequestAnswer } from "./network.js";
import { checkOptions, isFunction, isPositiveNumber, isString, type OptionSpec } from "./options.js";
import { bodyOf, copyAttributes, notLoaded } from "./page.js";
import { runScripts, type PageScripts } from "./scripts.js";
import { ORIGIN, siteIn, type Served } from "./site.js";
import type { ServerMessage } from "./streams.js";
import { equipWindow, type Contents, type DialogAnswer, type PageWindow, type StoredChange } from "./window.js";

const TEXT_SETTER_PATCHED = Symbol.for("wcstack.testing.textSetterPatched");

/**
 * Match browsers' DOM stringification for happy-dom's `textContent` / `innerText`
 * setters (`0` must render `"0"`, not empty string). Replaces the former side-effect
 * `await mount("", { bootstrap: [] })` call without clobbering `URL.createObjectURL`.
 */
function patchTextSetters(): void {
  const targets: Array<[unknown, string]> = [
    [globalThis.Node, "textContent"],
    [globalThis.Element, "textContent"],
    [globalThis.HTMLElement, "textContent"],
    [globalThis.HTMLElement, "innerText"],
  ];
  for (const [ctor, property] of targets) {
    const proto = (ctor as { prototype?: object } | undefined)?.prototype as (Record<string, unknown> & object) | undefined;
    if (proto === undefined) continue;
    const marker = `${String(TEXT_SETTER_PATCHED)}:${property}`;
    if (Object.prototype.hasOwnProperty.call(proto, marker)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(proto, property);
    if (descriptor?.set === undefined) continue;
    const originalSet = descriptor.set;
    Object.defineProperty(proto, property, {
      ...descriptor,
      set(this: unknown, value: unknown) {
        originalSet.call(this, value === null ? "" : String(value));
      },
    });
    Object.defineProperty(proto, marker, { value: true });
  }
}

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
  /** In `describe()`, of a value that is left out: another text whenever the value is another. */
  readonly digest?: string;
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
   * Custom elements on the page that nothing defined, by tag name. The host has `<wcs-state>` and the
   * elements of `IO`, and the page's scripts define their own: a `<wcs-ws>` stays an unknown element
   * here, and does nothing.
   */
  readonly undefinedElements: readonly string[];
  /**
   * Packages whose elements the page uses and the host runs, but which no script of the page defined
   * (`"@wcstack/debounce"`): in a browser those elements would stay undefined, and do nothing.
   */
  readonly missingScripts: readonly string[];
  /**
   * Scripts of the page that did not run, by their `src` or how their code begins, each with why: it is
   * on another site, or it imports what is not to be had here (a package, a file that needs a build).
   */
  readonly scriptsNotRun: readonly string[];
  /** The page's time (as `Waited.now`), when its clock is ahead of the real one. */
  readonly now?: string;
}

/** How a page is opened. */
export interface Visited {
  /**
   * The address the page is opened at, for a page a server gives at several (a route:
   * `"/products/3"`). Without it: the page's `<base href>`, else its file's path under the root (an
   * `index.html`: its directory).
   */
  readonly url?: string;
  /** What the pages before left stored. */
  readonly stored?: Contents;
  /** The last request of the pages before: the page's count on from it. */
  readonly lastRequest?: number;
  /** How far the clock of the pages before was ahead of the real one, in ms: time does not go back. */
  readonly ahead?: number;
}

/** What came of letting time pass. */
export interface Waited {
  /** How much passed, in ms. */
  readonly passed: number;
  /** How much of what was asked did not, when something stopped it. */
  readonly left?: number;
  /**
   * What stopped it: the page asked for something (`"request"`), for another page (`"leaves"`), or there was
   * too much to run (`"limit"`).
   */
  readonly stopped?: string;
  /** The page's time then, where the server runs: `"2026-12-17T21:04:05.123+09:00"`. */
  readonly now: string;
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

/** Where the page is in its history. */
export interface Position {
  readonly location: string;
  /** How many entries of the page's own there are to go back to, and forward. */
  readonly back: number;
  readonly forward: number;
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
   * Opens a page file — relative to the root, or absolute inside it. A host opens one page: another
   * takes another host, in a thread of its own (src/threads.ts). Rejects when the file cannot be read
   * (the host can still open one), or the page does not become ready — its state fails to load, … —
   * and the host is then done with. A page whose `$connectedCallback` waits for the answer to a request
   * is open meanwhile: its bindings are up.
   */
  open(file: string, visited?: Visited): Promise<OpenedPage>;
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
   * (its `<wcs-state>` and `<script>` elements left out, at any depth). `>>>` goes into an open shadow
   * root: `"my-dial >>> button"`, and with nothing after it all that is in it, but for its styles. An
   * element that has one begins with a comment that says so. A form control shows what it
   * holds now (`value`, `checked`, `selected`), an element a binding renders where the markup no
   * longer says so carries `data-wcs-bound` (`BOUND`), and the comment a `for:` leaves names its list
   * (`<!--wcs-for: todos-->`); everything else is the DOM's own serialization.
   */
  snapshot(selector?: string): string;
  /**
   * Dispatches an event on the first element the selector matches (`>>>` as in `snapshot()`), and waits for the page to follow.
   * A `click` is a user's click: it ticks a checkbox, picks a radio button, submits the form of a
   * submit button (`FireResult.submit`, or `FireResult.invalid` when its controls refuse), reaches
   * the control of a label. Any other event only runs its handlers.
   */
  fire(selector: string, type: string, init?: FireInit): Promise<FireResult>;
  /** Back (below 0) or forward in the page's history, as the browser's buttons go. Throws when it has no such entry. */
  go(steps: number): Promise<Position>;
  /** How a `confirm()` or `prompt()` is answered from now on (a `fire()` with a `dialog` has its own). */
  answerDialogs(answer: DialogAnswer): void;
  /** What changed in `localStorage` and `sessionStorage` since the last call (or since the page was opened). */
  takeStored(): StoredChange[];
  /** The cookies, when they changed since the last call. */
  takeCookies(): readonly string[] | undefined;
  /** All that the site has stored now. */
  contents(): Contents;
  /** Where the page went since the last call (or since it was opened). Empty when it stayed. */
  takeWhereabouts(): Whereabouts;
  /**
   * What the page did to its history since the last call (as it was opened, too), in the order it did: a new
   * entry (`"push /items/2"`), another address for the one there was (`"replace /login"`), or the one gone
   * back or forward to (`"back /items"`).
   */
  takeMoves(): string[];
  /** The state's data and getters by top-level key (no methods, no path getters). */
  tree(): Record<string, unknown>;
  /**
   * The requests of the page that wait for an answer (`respond()`), oldest first, then those the page
   * gave up since the last call.
   */
  takeRequests(): PageRequest[];
  /** Answers a request of the page, and waits for the page to follow. One that `opens` a connection is open then. */
  respond(id: number, answer?: RequestAnswer): Promise<void>;
  /** Sends a message over an open connection of the page (an `EventSource`, a `WebSocket`), or ends it, and waits for the page to follow. */
  send(id: number, message: ServerMessage): Promise<void>;
  /** What the page sent over its connections since the last call, and which it closed. */
  takeReceived(): Received[];
  /**
   * Lets `ms` of the page's time pass at once: its timers run in order, each at its time. Stops when the page
   * asks for something new, so that it can be answered in time — unless `through` — or for another page.
   */
  pass(ms: number, through?: boolean): Promise<Waited>;
  /** How far the page's clock is ahead of the real one, in ms. */
  readonly ahead: number;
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
  /** Tells the page of a promise of its code that failed with nobody to hear of it; `true` when it took care of that (`unhandledrejection`). */
  rejected(reason: unknown, promise: unknown): boolean;
  /** Keeps a message for the next `takeConsole()` — an error caught outside a call. */
  report(level: ConsoleLevel, text: string): void;
  /** Calls `listener` whenever the page's state changed. Returns the function that stops it. */
  onChange(listener: () => void): () => void;
  /** Takes the page out, puts the console and the globals back. The host is then finished. */
  close(): Promise<void>;
}

/** The longest time that is let pass at once: a year. */
const LONGEST_PASS_MS = 365 * 24 * 60 * 60 * 1000;

/** A time as the page's user reads it, and a program too: `2026-12-17T21:04:05.123+09:00`. */
function localTime(ms: number): string {
  const date = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, "0");
  const off = -date.getTimezoneOffset();
  const there = new Date(ms + off * 60_000).toISOString().slice(0, -1);
  return `${there}${off < 0 ? "-" : "+"}${two(Math.floor(Math.abs(off) / 60))}:${two(Math.abs(off) % 60)}`;
}

const HOST_OPTIONS: OptionSpec = {
  root: [isString, "a string"],
  timeout: [isPositiveNumber, "a number of ms above 0"],
  stderr: [isFunction, "a function"],
};

/**
 * The wcstack elements the host runs beside `<wcs-state>`, by package: those whose platform API is
 * there without a browser. A request, and a connection that stays open, is held for the agent
 * (src/network.ts), a timer is a timer, and the router has the window's history. (An `<wcs-infinite-scroll>` is defined with them, but nothing
 * scrolls here.) `load` gives what defines them: the packages are loaded late, as they need the window.
 */
const IO: Readonly<Record<string, { readonly tags: readonly string[]; readonly load: () => Promise<() => void> }>> = {
  "@wcstack/router": {
    tags: ["wcs-router", "wcs-route", "wcs-outlet", "wcs-layout", "wcs-layout-outlet", "wcs-link", "wcs-head", "wcs-guard-handler"],
    load: async () => (await import("@wcstack/router")).bootstrapRouter,
  },
  "@wcstack/storage": { tags: ["wcs-storage"], load: async () => (await import("@wcstack/storage")).bootstrapStorage },
  "@wcstack/fetch": { tags: ["wcs-fetch", "wcs-fetch-header", "wcs-fetch-body", "wcs-infinite-scroll"], load: async () => (await import("@wcstack/fetch")).bootstrapFetch },
  "@wcstack/debounce": { tags: ["wcs-debounce", "wcs-throttle"], load: async () => (await import("@wcstack/debounce")).bootstrapDebounce },
  "@wcstack/timer": { tags: ["wcs-timer"], load: async () => (await import("@wcstack/timer")).bootstrapTimer },
  "@wcstack/sse": { tags: ["wcs-sse"], load: async () => (await import("@wcstack/sse")).bootstrapSse },
  "@wcstack/websocket": { tags: ["wcs-ws"], load: async () => (await import("@wcstack/websocket")).bootstrapWebSocket },
};

const STATE = "@wcstack/state";

/** Each package with its tags, `<wcs-state>` last, as a page's scripts are written. */
const PACKAGES: readonly (readonly [name: string, tags: readonly string[]])[] = [
  ...Object.entries(IO).map(([name, { tags }]) => [name, tags] as const),
  [STATE, ["wcs-state"]],
];

/** What the bundle `wcstack/auto` loads of the packages here, in its order. */
const BUNDLE = [STATE, "@wcstack/router", "@wcstack/fetch", "@wcstack/storage"];

/** How long `call()` waits for a method that waits for no request, in ms (or the host's `timeout`, when that is less). */
export const CALL_MS = 3000;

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
export const SHOWN_VALUE_CHARS = 200;

/** The checks of a form control's `ValidityState`, by name. */
const VALIDITY = [
  "valueMissing", "typeMismatch", "patternMismatch", "tooLong", "tooShort",
  "rangeUnderflow", "rangeOverflow", "stepMismatch", "badInput", "customError",
] as const;

/** How many times over a page that goes somewhere as it arrives, or whose elements bring in others, is waited for. */
const MOVES = 10;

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

const messageOf = textOf;

/** A turn of the event loop, as `settle()` (`@wcstack/testing`) waits for one — by Node's timer, whatever the page makes of `setTimeout`. */
const turn = setTimeout;
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => { turn(resolve, 0); });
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

/** The same for `describe()`, which says of a long value whether it is another than before. */
function described(value: unknown): { value?: unknown; digest?: string } {
  const json = toJsonable(value);
  if (json === undefined) return {};
  const text = JSON.stringify(json);
  return text.length <= SHOWN_VALUE_CHARS ? { value: json } : { digest: createHash("sha1").update(text).digest("base64").slice(0, 12) };
}

/** What a method returned, as JSON when it is short, else what it is. */
function resultOf(value: unknown): { result: unknown } | { type: string } {
  const shown = shortValue(value);
  return "value" in shown ? { result: shown.value } : { type: typeOf(value) };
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
            return { ...getter, type: typeOf(value), ...described(value) };
          } catch (error) {
            return { ...getter, error: messageOf(error) };
          }
        }
        const value: unknown = descriptor.value;
        if (typeof value === "function") {
          const signature = signatureOf(value as (...args: never[]) => unknown);
          return signature === undefined ? { key, kind: "method" } : { key, kind: "method", signature };
        }
        return { key, kind: isList(value) ? "list" : "data", type: typeOf(value), ...(withValues ? described(value) : {}) };
      }));
}

/** A control that refused a submit, and why. (happy-dom's own message is the same for every check.) */
function invalidControl(el: Element): InvalidControl {
  const own = internalValidity(el);
  const { validity, validationMessage } = own === undefined ? el as HTMLInputElement : { validity: own.validity as unknown as ValidityState, validationMessage: own.message };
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

/** The attributes of a tag as the page wrote them, put on the window's own element. */
function giveAttributes(el: Element, attributes: string): void {
  const probe = document.createElement("template");
  probe.innerHTML = `<i ${attributes}></i>`;
  copyAttributes(probe.content.firstElementChild, el);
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
  /** The elements that have an open shadow root. */
  readonly roots: Set<Element>;
  /** Elements written out here because something under them is: each one's tags around what its children show. */
  readonly above: Set<Element>;
  /** Leave the page's code (`NOT_SHOWN`) out. */
  readonly hide: boolean;
  /** A text's or a comment's markup is read from this holder: the DOM's escaping. */
  readonly holder: Element;
}

/** The events of a user's that are heard outside the shadow root they come about in. */
const COMPOSED = /^(?:(?:before)?input|key(?:down|up|press)|(?:dbl|aux)?click|contextmenu|wheel|(?:mouse|pointer|touch|drag|composition|clipboard)\w*|drop|copy|cut|paste|focus(?:in|out)?|blur)$/;

/** The selectors of a list: at each comma that is in no bracket and no quotes. */
const listed = (selector: string): string[] => selector.match(/(?:"[^"]*"|'[^']*'|\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|\((?:[^()]|\([^()]*\))*\)|[^,])+/g) ?? [selector];

/** The elements a selector matches; each `>>>` in it goes into the open shadow roots of those before it. */
function elementsAt(selector: string): Element[] {
  try {
    if (!selector.includes(">>>")) return [...document.querySelectorAll(selector)];
    return [...new Set(listed(selector).flatMap((one) => {
      const [first, ...inside] = one.trim().split(/\s*>>>\s*/);
      return inside.reduce<Element[]>(
        (found, part) => found.flatMap(({ shadowRoot }) => (shadowRoot === null ? [] : [...shadowRoot.querySelectorAll(part)])),
        [...document.querySelectorAll(first)],
      );
    }))];
  } catch (error) {
    throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
  }
}

/** Why nothing matches: an element in a shadow root is not found without the `>>>`. */
function noneAt(selector: string): Error {
  const none = `No element on the page matches "${selector}".`;
  const parts = selector.split(/(?<=\S)\s+(?=\S)/);
  for (let i = parts.length - 1; i >= 0; i--) {
    const [outside, inside] = [parts.slice(0, i).join(" "), parts.slice(i).join(" ")];
    try {
      const host = elementsAt(outside === "" ? "*" : outside).find(({ shadowRoot }) => shadowRoot?.querySelector(inside) != null);
      if (host !== undefined) return new Error(`${none} One is in a shadow root: "${outside === "" ? host.localName : outside} >>> ${inside}".`);
    } catch {
      // (a part that is no selector by itself: "a > b")
    }
  }
  return new Error(none);
}

const escapeAttribute = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** What `snapshot()` writes otherwise in the body: form controls' state, the bindings rows keep no trace of, and — `hide` — the page's code. */
function display(body: Element | ShadowRoot, bindings: Iterable<Bound>, hide: boolean): Display {
  const attributes = new Map<Element, Map<string, string | null>>();
  const texts = new Map<Element, string>();
  const roots = new Set<Element>();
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
  // A control of the page's own, by what it told its form; and where there is more to see.
  for (const el of body.querySelectorAll("*")) {
    if (!el.localName.includes("-")) continue;
    const value = formValueOf(el);
    if (value !== undefined && value !== el.getAttribute("value")) set(el, "value", value);
    if (el.shadowRoot !== null) roots.add(el);
  }
  // An element's own data-wcs says what its bindings are; a row's element has none left, and a
  // `{{ }}` text leaves nothing — on the element around it. A `for:` leaves a bare comment; it takes
  // no filter, so its path is all it said. (An `if:` does too, but the ledger leaves out its
  // filters — `if: shown|not` would read `if: shown` — so its comment stays as it is.)
  const shows = new Map<Element, string[]>();
  const lists = new Map<Node, string>();
  for (const { node, prop, path, indexes } of bindings) {
    if (!body.contains(node)) continue;
    const where = placeOf(path, indexes);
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
  for (const el of roots) climb(el);
  const hideIn = (root: ParentNode, host: Element | null): void => {
    for (const el of root.querySelectorAll(NOT_SHOWN)) {
      climb(el.parentElement);
      climb(host);
    }
    // (a template's markup is not among the elements around it)
    for (const el of root.querySelectorAll("template")) hideIn(el.content, el);
  };
  if (hide) hideIn(body, null);
  return { attributes, texts, lists, roots, above, hide, holder: document.createElement("div") };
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
  if (shown.roots.has(el)) inner = `<!--shadow root: "${tag} >>>"-->${inner}`;
  return `<${tag}${attributes}>${inner}</${tag}>`;
}

/**
 * Whether a page that still connects can only be waiting for the answer to a request: its state is up
 * (or there is none to wait for), or the state is that request, or the page's code is to give it. One
 * whose module is still loading is not.
 */
const onlyWaits = (): boolean => {
  const element = document.querySelector("wcs-state");
  return element === null || rootState() !== null || /\.json(?:[?#]|$)/.test(element.getAttribute("src") ?? "") || isEmpty(element);
};

/** Whether a `<wcs-state>` has no state of its own: it waits for `setInitialState()`. */
const isEmpty = (element: Element): boolean =>
  !["bind-component", "state", "src", "json"].some((name) => element.hasAttribute(name)) && element.querySelector('script[type="module"]') === null;

/** How long `<wcs-state>`s that the page's code is to give their state are waited for, in ms. */
const EMPTY_MS = 300;

/**
 * Waits for the page's elements and bindings, as `mount()` (`@wcstack/testing`) does: those in the
 * document, then each Declarative Custom Component's definition and its instances, whose states are in
 * shadow roots.
 */
async function connected(): Promise<void> {
  await waitForReady(document);
  const seen = new WeakSet<Element>();
  for (let i = 0; i < MOVES; i++) {
    const states: { readonly connectedCallbackPromise?: Promise<void> }[] = [];
    const look = (root: ParentNode): void => {
      for (const element of root.querySelectorAll("*")) {
        const { shadowRoot } = element;
        if (shadowRoot === null) continue;
        if (!seen.has(element) && (element.hasAttribute("data-wc-definition") || "stateElement" in element)) {
          seen.add(element);
          const state = shadowRoot.querySelector("wcs-state");
          if (state !== null) states.push(state as never);
        }
        look(shadowRoot);
      }
    };
    look(document);
    if (states.length === 0) return;
    // (one that fails is @wcstack/state's to report)
    await Promise.allSettled(states.map((state) => state.connectedCallbackPromise));
  }
}

/** A `<wcs-state>` that the page has still to give its state, and nothing else here can. */
const emptyStates = (): Element[] => [...document.querySelectorAll("wcs-state")].filter((element) => isEmpty(element) && !given.has(element));

/** The `<wcs-state>`s that have their state, or failed to get one. */
const given = new WeakSet<Element>();

/** Waits for what has been begun — and for states that the page's code is to give, when there is nothing else, only so long. */
async function unlessEmpty(begun: Promise<void>): Promise<void> {
  let over = false;
  const end = (): void => { over = true; };
  begun.then(end, end);
  const watched = new WeakSet<Element>();
  // (looked at seldom as long as none is empty: going through a large page takes its time)
  for (let quiet = 0, pause = 10; !over && quiet < EMPTY_MS;) {
    const states = [...document.querySelectorAll<HTMLElement & { readonly connectedCallbackPromise?: Promise<void> }>("wcs-state")];
    for (const state of states) {
      if (watched.has(state)) continue;
      watched.add(state);
      const got = (): void => { given.add(state); };
      state.connectedCallbackPromise?.then(got, got);
    }
    const waiting = states.filter((state) => !given.has(state));
    quiet = waiting.length > 0 && waiting.every(isEmpty) ? quiet + pause : 0;
    pause = waiting.some(isEmpty) ? 10 : 500;
    await Promise.race([begun, new Promise<void>((done) => { turn(done, pause); })]);
  }
  if (over) await begun;
}

export async function createPageHost(options: PageHostOptions = {}): Promise<PageHost> {
  checkOptions("createPageHost()", options, HOST_OPTIONS);
  if (hostOpen) {
    throw new Error("@wcstack/mcp: createPageHost(): a page host is already open in this thread — the page's window and the console are the thread's own. Close it first.");
  }
  const site = siteIn(options.root ?? process.cwd(), "createPageHost()");
  const timeout = options.timeout ?? 10_000;
  let served: Served | null = null;
  const fileOf = (url: URL): string | null => site.fileAt(url, served);

  hostOpen = true;
  // (a page may put a `process` of its own there)
  const { stderr } = process;
  const tap = tapConsole(options.stderr ?? ((line) => { stderr.write(`${line}\n`); }));
  // the page's modules are found as in a browser (src/modules.ts)
  const modules = followPageModules({ origin: ORIGIN, fileOf, onNote: (text) => tap.push("warn", text), define: (name) => { define(name); } });
  /** What defines each package's elements. */
  const bootstraps = new Map<string, () => void>();
  /** Defines a package's elements, as its `/auto` does; nothing for one that does not run here. */
  const define = (name: string): void => {
    for (const one of name === "wcstack" ? BUNDLE : [name]) bootstraps.get(one)?.();
  };
  let restoreDom: () => Promise<void>;
  let clock!: PageClock;
  let network: Network;
  let browser: PageWindow;
  let scripts: PageScripts;
  let takeObjectUrls = (): void => undefined;
  try {
    restoreDom = await installDom({ url: `${ORIGIN}/` });
    clock = installClock(window, (error) => {
      browser.thrown(error);
      tap.push("error", `Uncaught exception in the page: ${thrownText(error)}`);
    });
    browser = equipWindow({
      onDialog: (said) => tap.push("info", said),
      onError: (error) => tap.push("error", `Uncaught exception in the page: ${messageOf(error)}`),
      onScript: (script) => { scripts.added(script); },
    });
    network = holdRequests({
      origin: ORIGIN,
      fileOf,
      clock,
      onThrown(error) {
        browser.thrown(error);
        tap.push("error", `Uncaught exception in the page: ${messageOf(error)}`);
      },
    });
    scripts = runScripts({
      modules,
      origin: ORIGIN,
      fileOf,
      define,
      run: (...script) => { browser.run(...script); },
      onThrown: (error) => { browser.thrown(error); },
      onError: (text) => tap.push("error", text),
      onNote: (text) => tap.push("warn", text),
      withoutClasses: (work) => browser.withoutClasses(work),
      started: (script) => { browser.started(script); },
    });
    // before any page: loading them takes longest
    for (const [name, { load }] of Object.entries(IO)) {
      const bootstrap = await load();
      bootstraps.set(name, () => { bootstrap(); });
    }
    const { bootstrapState } = await import("@wcstack/state");
    bootstraps.set(STATE, () => { bootstrapState(); });
    patchTextSetters();
    takeObjectUrls = giveObjectUrls(window as unknown as Parameters<typeof giveObjectUrls>[0]);
    // (the window's own `load`, of the empty page it started with, is not the page's)
    for (let i = 0; i < 100 && document.readyState !== "complete"; i++) await settle();
  } catch (error) {
    modules.stop();
    tap.restore();
    hostOpen = false;
    throw error;
  }
  // The host stays on the page it opened. A click on a link that opens a window (target="_blank"),
  // or a form with one, would have happy-dom request the address and load it as another page.
  const { happyDOM } = window as unknown as {
    happyDOM: { settings: { navigation: { disableChildPageNavigation: boolean }; handleDisabledFileLoadingAsSuccess: boolean } };
  };
  happyDOM.settings.navigation.disableChildPageNavigation = true;
  // (a style sheet is not loaded, and that is no failure the page need hear of)
  happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;

  let page: string | null = null;
  /** The elements `open()` reported as undefined. */
  let unknownTags: readonly string[] = [];
  /** The address an answer gave last. */
  let toldLocation = "";
  let closed = false;
  /** A page was put in the window, and there is no other after it. */
  let used = false;
  let detachHook: (() => void) | null = null;
  /** The page's bindings, as the DevTools ledger reports them, by the ledger's own entry. */
  const bindings = new Map<object, Bound>();
  /** The paths written since the last `takeChanges()`, as the drains report them: `"todos.*.done 1"` → its parts. */
  const written = new Map<string, { readonly path: string; readonly indexes: readonly number[] }>();
  /** The top-level values at the last `takeChanges()` (or the page's opening), as JSON text, by key. */
  let baseline: Map<string, string> | null = null;
  /** What came of the calls answered `pending`, until `takeReturned()`. */
  let returned: Returned[] = [];
  const listeners = new Set<() => void>();
  /** One thing at a time: an `open()` must not land in the middle of a write. */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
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

  /**
   * Attaches to the DevTools hook, where `@wcstack/state` has registered. The engine then reports the
   * bindings already there, and after every drain those added and removed.
   */
  const listenToState = (): void => {
    const registry = (globalThis as Record<string, unknown>)[HOOK] as
      | { addListener?(listener: { onEvent(sourceId: string, event: HookEvent): void }): () => void }
      | undefined;
    if (typeof registry?.addListener !== "function") return;
    detachHook = registry.addListener({
      onEvent(_sourceId, event) {
        if (event.type === "state:update-batch") {
          // (a component has a state of its own)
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

  /** Lets the page follow, go where it asked to, run what scripts it added, and read what it fetched from a file, which takes a turn more. */
  const calm = async (): Promise<void> => {
    await settle();
    await scripts.settled();
    for (let i = 0; i < MOVES && await browser.arrived(); i++) await settle();
    await settle();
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
      : `The <wcs-state> of "${page}" has no state yet: it waits for the answer to a request ("requests") or for setInitialState(), or is still loading.`);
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

  /** Has `@wcstack/state` take the page's language: it took one as it was loaded, before there was a page. */
  const speak = async (locale: string): Promise<void> => {
    const there = new Map<string, CustomElementConstructor>();
    // (a registry of nobody's: the page's own has the tags when a script of the page defines them)
    const registry = { get: (name: string) => there.get(name), define: (name: string, constructor: CustomElementConstructor) => { there.set(name, constructor); } };
    (await import("@wcstack/state")).bootstrapState({ locale }, registry as CustomElementRegistry);
  };

  let isLoaded = false;
  /** The packages whose elements the host defined, and nothing on the page. */
  const addedHere: string[] = [];
  /** Reads the page into the window and runs its scripts, as a browser does, and waits for its elements. */
  const arrive = async (head: string, bodyAttributes: string, body: string): Promise<void> => {
    browser.reached("head");
    await scripts.read(head, document.head);
    const locale = document.documentElement.lang;
    if (locale !== "") await speak(locale);
    // (not `document.body` yet: there is none while the head is read)
    giveAttributes(document.querySelector("body") as Element, bodyAttributes);
    browser.reached("body");
    await scripts.read(body, document.body);
    browser.reached("end");
    await scripts.runDeferred();
    // what no script of the page defined runs here too (`missingScripts` says so)
    for (const [name, [tag]] of PACKAGES) {
      if (customElements.get(tag) !== undefined) continue;
      define(name);
      addedHere.push(name);
    }
    browser.reached("scripts");
    await scripts.settled();
    browser.reached("load");
    modules.loaded();
    isLoaded = true;
    await unlessEmpty(connected());
    for (const empty of emptyStates()) {
      tap.push("warn", `${showNode(empty)} has no state: no state, src or json attribute, and no inline <script type="module">. It waits for setInitialState(), and what reads it is not bound until then.`);
    }
  };

  return {
    root: site.root,
    get page() {
      return page;
    },

    open(file, { url, stored = { local: {}, session: {}, cookies: [] }, lastRequest = 0, ahead = 0 } = {}) {
      return inTurn(async () => {
        if (closed) throw new Error("The page host is closed.");
        if (used) throw new Error("This page host has opened its page: another page takes another host.");
        const visit = site.visit(file, url);
        const { head, page: name } = visit;
        used = true;
        served = visit.served;
        clock.ahead = ahead;
        browser.openAt(visit.address, stored);
        network.countFrom(lastRequest);
        modules.use({ file: resolve(site.root, name), get base() { return document.baseURI; } });
        giveAttributes(document.documentElement, head.htmlAttributes);
        // A page that waits for an answer is open: a `$connectedCallback` that awaits a fetch() runs once
        // the bindings are up. (Should it fail later, @wcstack/state says so on the console.)
        const connect = () => arrive(head.markup, head.bodyAttributes, bodyOf(visit.text));
        if (await network.wait(connect, { ready: () => isLoaded && onlyWaits(), limit: timeout }) === "late") {
          throw new Error(`"${name}" did not become ready within ${timeout} ms: an element on it never finished connecting (a <wcs-state> still loading its state, …).`);
        }
        // an element whose input a binding sets acts on it a turn later: a <wcs-fetch> asks for its url
        await calm();
        page = name;
        listenToState();
        notify();
        const handle = rootState();
        const tags = customTags(document);
        const scriptsNotRun = scripts.notRun();
        // (what did not run here may be what defines them: then only those the page nowhere names)
        const missing = PACKAGES.filter(([name, own]) => addedHere.includes(name) && own.some((tag) => tags.has(tag))).map(([name]) => name);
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
          scriptsNotRun,
          missingScripts: scriptsNotRun.length === 0 ? missing : notLoaded(visit.text, missing),
          ...(clock.ahead === 0 ? {} : { now: localTime(clock.now()) }),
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
        work.then(
          () => returned.push({ method, ...resultOf(result) }),
          (error: unknown) => returned.push({ method, error: messageOf(error) }),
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
      const whole = /\s*>>>\s*$/.exec(selector);
      if (whole !== null) {
        const inside = elementsAt(selector.slice(0, whole.index)).flatMap(({ shadowRoot }) => shadowRoot ?? []);
        if (inside.length === 0) throw new Error(`No element that "${selector.slice(0, whole.index)}" matches has an open shadow root.`);
        return inside.map((root) => {
          const shown = display(root, [], true);
          return [...root.childNodes].filter((node) => (node as Element).localName !== "style").map((node) => write(node, shown)).join("").trim();
        }).join("\n");
      }
      const all = new Set(elementsAt(selector));
      if (all.size === 0) throw noneAt(selector);
      // (one inside another that matches is shown there)
      const found = [...all].filter((el) => {
        for (let at = el.parentElement; at !== null; at = at.parentElement) if (all.has(at)) return false;
        return true;
      });
      const shown = new Map<Node, Display>();
      return found.map((el) => {
        const root = el.getRootNode() instanceof ShadowRoot ? el.getRootNode() as ShadowRoot : body;
        if (!shown.has(root)) shown.set(root, display(root, bindings.values(), false));
        return write(el, shown.get(root) as Display);
      }).join("\n");
    },

    fire(selector, type, init = {}) {
      return inTurn(async () => {
        checkOpen();
        const target = elementsAt(selector).at(0);
        if (target === undefined) throw noneAt(selector);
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
        if (init.dialog !== undefined) browser.answerDialogs(init.dialog);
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
            browser.asUser(() => target.dispatchEvent(event));
          } finally {
            document.removeEventListener("submit", heard, true);
            document.removeEventListener("invalid", heard, true);
          }
          ({ defaultPrevented } = event);
        } else {
          defaultPrevented = !browser.asUser(() => dispatch(target, type, { cancelable: true, composed: COMPOSED.test(type), ...(init.detail === undefined ? {} : { detail: init.detail }) }));
        }
        await calm();
        if (init.dialog !== undefined) browser.answerDialogs("accept");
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
        await browser.go(steps);
        await calm();
        return { location: browser.address(), ...browser.entries() };
      });
    },

    answerDialogs(answer) {
      browser.answerDialogs(answer);
    },

    takeStored: () => browser.takeStored(),

    takeCookies: () => browser.takeCookies(),

    contents: () => browser.contents(),

    takeWhereabouts() {
      const leaves = browser.takeLeave();
      // (a page that did not open may have asked for another all the same)
      if (page === null) return leaves === null ? {} : { leaves };
      const location = browser.address();
      const moved = location !== toldLocation;
      toldLocation = location;
      return { ...(moved ? { location } : {}), ...(leaves === null ? {} : { leaves }) };
    },

    takeMoves: () => browser.takeMoves(),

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

    send(id, message) {
      return inTurn(async () => {
        checkOpen();
        network.send(id, message);
        await calm();
      });
    },

    takeReceived: () => network.received(),

    pass(ms, through = false) {
      return inTurn(async () => {
        checkOpen();
        if (!Number.isInteger(ms) || ms < 1 || ms > LONGEST_PASS_MS) throw new Error(`"ms" must be a whole number of ms, from 1 to ${LONGEST_PASS_MS} (a year); got ${JSON.stringify(ms)}.`);
        const stop = (): string | null => (browser.isLeaving() ? "leaves" : !through && network.isAsking() ? "request" : null);
        const { passed, stopped } = await clock.pass(ms, { stop, limit: Math.min(timeout, CALL_MS) });
        await calm();
        return { passed, ...(stopped === undefined ? {} : { left: Math.max(0, ms - passed), stopped }), now: localTime(clock.now()) };
      });
    },

    get ahead() {
      return clock.ahead;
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

    rejected: (reason, promise) => browser.rejected(reason, promise),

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
      listeners.clear();
      // (its elements disconnect while the window is there)
      document.body.innerHTML = "";
      page = null;
      // (each in its turn, the last one first: what one put on `globalThis` lies over the one before)
      takeObjectUrls();
      network.restore();
      browser.restore();
      clock.restore();
      try {
        await restoreDom();
      } finally {
        modules.stop();
        tap.restore();
        hostOpen = false;
      }
    },
  };
}
