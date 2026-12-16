/**
 * Where a page goes, as a browser has it: the page's history, and the Navigation API (`navigation`),
 * which happy-dom lacks.
 *
 * In a browser every way to go somewhere — a link, a form, `location`, `history`, Back — first fires
 * one `navigate` event, and what its listeners do decides. Taken over (`intercept()`: a router), the
 * address changes and the page stays. Cancelled, nothing happens. Else a fragment, `pushState()` and
 * Back move within the page, and the rest is another page. Here too, and the last is where the host
 * stays: it loads no other page, and says which was asked for (`onLeave`).
 *
 * happy-dom only holds the address: it is told where the page is, and never asked to go anywhere.
 *
 * The order of the events is Chromium's, as recorded from one (__tests__/fixtures/navigation), but for
 * two things the standard and Firefox have otherwise: no `popstate` follows a fragment that was taken
 * over, and `history.state` stays through a reload that was.
 * Not here: `precommitHandler`, which is said, and `beforeunload`.
 */

export type NavigationType = "push" | "replace" | "reload" | "traverse";

/** What a request to go somewhere says beside the address. */
export interface Going {
  /** `"auto"` (the default): a new entry, or the one there is when the address is the same. */
  readonly history?: "auto" | "push" | "replace";
  /** The link, the form or the button it came from. */
  readonly source?: Element;
  /** A user did it. */
  readonly byUser?: boolean;
  /** What a form posts. */
  readonly formData?: FormData;
  /** `<a download>`: the name it gives, or `""`. */
  readonly download?: string;
}

export interface PageNavigation {
  /** The page is at this address, the first of its entries. */
  openAt(url: string): void;
  /** Goes to an address, as a link or `location.href = …` does. */
  to(url: URL, going?: Going): void;
  reload(): void;
  /**
   * Back (below 0) or forward among the page's entries, as the browser's buttons go. Resolves once the
   * page is there (or stayed, since a listener cancelled it); `false` when it has no such entry.
   */
  go(steps: number): Promise<boolean>;
  /** Waits for what the page asked to go to a turn later, as a browser goes Back; `false` when there is none. */
  arrived(): Promise<boolean>;
  /** Runs something a turn later, which `arrived()` waits for. */
  later(work: () => void): void;
  /** How many entries there are to go back to, and forward. */
  entries(): { readonly back: number; readonly forward: number };
  /** The user did something on the page, which lets the page cancel their next Back. */
  touched(): void;
}

/** What a move made of the history: a new entry, another address for the one there was, or one gone back or forward to. */
export type Move = "push" | "replace" | "back" | "forward";

export interface PageNavigationOptions {
  /** The page moved within itself. (Not told of an entry that got its own address again.) */
  readonly onMove: (how: Move, url: string) => void;
  /** The page asked for another page, or for its own again: the whole URL. */
  readonly onLeave: (url: string) => void;
  /** A link with `download` was followed. */
  readonly onDownload: (url: string, name: string) => void;
  /** Something the page uses is not done here. */
  readonly onMissing: (text: string) => void;
}

interface InterceptOptions {
  readonly handler?: () => unknown;
  readonly precommitHandler?: unknown;
  readonly focusReset?: "after-transition" | "manual";
  readonly scroll?: "after-transition" | "manual";
}

/** The promises `navigation.navigate()` and the like give back. */
interface Tracker {
  readonly result: { readonly committed: Promise<unknown>; readonly finished: Promise<unknown> };
  commit(entry: unknown): void;
  finish(): void;
  fail(error: unknown): void;
}

/** One navigation, from its `navigate` event to its end. */
interface Run {
  readonly type: NavigationType;
  readonly abort: AbortController;
  readonly tracker?: Tracker;
  /** Set while its `navigate` event is being dispatched. */
  dispatching: boolean;
  /** What `intercept()` was called with, once for each call. */
  readonly taken: InterceptOptions[];
  /** `navigation.transition`, of one that was taken over. */
  transition: { readonly shown: object; finish(): void; fail(error: unknown): void } | null;
  scrolled: boolean;
}

/** What a `navigate` event is about. */
interface Request extends Omit<Going, "history"> {
  readonly type: NavigationType;
  readonly url: string;
  /** It stays in the page unless someone cancels it: a fragment, `pushState()`, Back. */
  readonly sameDocument: boolean;
  /** Only the fragment changes. */
  readonly hashChange?: boolean;
  /** What `history.state` will be. */
  readonly classic?: unknown;
  /** What `getState()` will give. */
  readonly state?: unknown;
  readonly info?: unknown;
  /** The entry Back or Forward leads to. */
  readonly entry?: { readonly key: string; readonly id: string; readonly index: number };
  readonly cancelable?: boolean;
  readonly tracker?: Tracker;
}

type Win = Window & typeof globalThis & { happyDOM: { setURL(url: string): void } };

const withoutFragment = (url: string): string => url.split("#")[0];

const copyOf = (value: unknown): unknown => (value === undefined ? undefined : structuredClone(value));

/** A promise no one need handle, and the two ends of it. */
function promised<T>(): { promise: Promise<T>; resolve(value: T): void; reject(error: unknown): void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const nothing = (): void => undefined;

/** Lets what the last event brought about run, as a browser does between two events. */
async function breathe(): Promise<void> {
  for (let i = 0; i < 4; i++) await Promise.resolve();
}

/** Gives the window its `navigation`, and takes over its `history`. For one page, as long as the window lasts. */
export function installNavigation(win: Win, { onMove, onLeave, onDownload, onMissing }: PageNavigationOptions): PageNavigation {
  const { history, location } = win;
  const { Event, EventTarget, ErrorEvent, PopStateEvent, HashChangeEvent } = win;
  const turn = setTimeout;
  const aborted = (what: string): DOMException => new DOMException(what, "AbortError");

  // ---- The address. happy-dom announces a `hashchange` whenever the fragment differs, a pushState()'s too: those are ours to fire.
  const muted: string[] = [];
  const ours = new WeakSet<globalThis.Event>();
  win.addEventListener("hashchange", (event) => {
    const at = muted.indexOf(`${event.oldURL} ${event.newURL}`);
    if (at === -1 || ours.has(event)) return;
    muted.splice(at, 1);
    event.stopImmediatePropagation();
  }, true);
  const setUrl = (url: string): void => {
    const before = location.href;
    const { hash } = location;
    win.happyDOM.setURL(url);
    if (location.hash !== hash) muted.push(`${before} ${location.href}`);
  };
  const hashChanged = (oldURL: string, newURL: string): void => {
    turn(() => {
      const event = new HashChangeEvent("hashchange", { oldURL, newURL });
      ours.add(event);
      win.dispatchEvent(event);
    }, 0);
  };

  // ---- The entries.
  let entries: Entry[] = [];
  let index = 0;
  /** What `history.state` is at an entry, and what its `getState()` gives. */
  const states = new WeakMap<Entry, { readonly classic: unknown; readonly kept: unknown }>();
  class Entry extends EventTarget {
    ondispose: ((event: Event) => void) | null = null;
    readonly #url: string;
    readonly #key: string;
    readonly #id = crypto.randomUUID();

    constructor(url: string, key: string = crypto.randomUUID()) {
      super();
      this.#url = url;
      this.#key = key;
    }

    get url(): string { return this.#url; }
    get key(): string { return this.#key; }
    get id(): string { return this.#id; }
    get index(): number { return entries.indexOf(this); }
    get sameDocument(): boolean { return true; }
    getState(): unknown { return copyOf(statesOf(this).kept); }
  }
  const statesOf = (entry: Entry): { readonly classic: unknown; readonly kept: unknown } => states.get(entry) ?? { classic: null, kept: undefined };
  const current = (): Entry => entries[index];
  const keep = (kept: unknown): void => { states.set(current(), { ...statesOf(current()), kept }); };

  // ---- The event.
  const runs = new WeakMap<object, { readonly run: Run; readonly request: Request }>();
  class Destination {
    readonly #request: Request;
    constructor(request: Request) { this.#request = request; }
    get url(): string { return this.#request.url; }
    get key(): string { return this.#request.entry?.key ?? ""; }
    get id(): string { return this.#request.entry?.id ?? ""; }
    get index(): number { return this.#request.entry?.index ?? -1; }
    get sameDocument(): boolean { return this.#request.sameDocument; }
    getState(): unknown { return copyOf(this.#request.state); }
  }
  class NavigateEvent extends Event {
    readonly #init: Record<string, unknown>;
    constructor(type: string, init: Record<string, unknown>) {
      super(type, init as EventInit);
      this.#init = init;
    }
    get navigationType(): unknown { return this.#init.navigationType ?? "push"; }
    get destination(): unknown { return this.#init.destination; }
    get canIntercept(): unknown { return this.#init.canIntercept ?? false; }
    get userInitiated(): unknown { return this.#init.userInitiated ?? false; }
    get hashChange(): unknown { return this.#init.hashChange ?? false; }
    get signal(): unknown { return this.#init.signal; }
    get formData(): unknown { return this.#init.formData ?? null; }
    get downloadRequest(): unknown { return this.#init.downloadRequest ?? null; }
    get info(): unknown { return this.#init.info; }
    get hasUAVisualTransition(): unknown { return this.#init.hasUAVisualTransition ?? false; }
    get sourceElement(): unknown { return this.#init.sourceElement ?? null; }

    intercept(options: InterceptOptions = {}): void {
      const { run } = this.#check("intercept", "SecurityError");
      if (!run.dispatching || this.defaultPrevented) {
        throw new DOMException(`Failed to execute 'intercept' on 'NavigateEvent': intercept() may only be called while the navigate event is being dispatched, and not after preventDefault().`, "InvalidStateError");
      }
      if (options.precommitHandler !== undefined) onMissing("navigate event: intercept({ precommitHandler }) → not run: this server commits at once");
      run.taken.push(options);
    }

    scroll(): void {
      const { run, request } = this.#check("scroll", "InvalidStateError");
      if (run.dispatching || run.transition === null) {
        throw new DOMException(`Failed to execute 'scroll' on 'NavigateEvent': scroll() must be called after intercept() and before the navigation ends.`, "InvalidStateError");
      }
      scroll(run, request);
    }

    /** One that a browser did not fire, or that may not be taken over, can do neither. */
    #check(name: string, kind: string): { readonly run: Run; readonly request: Request } {
      const known = runs.get(this);
      if (known === undefined || this.canIntercept !== true) {
        throw new DOMException(`Failed to execute '${name}' on 'NavigateEvent': a navigation to ${JSON.stringify(known?.request.url ?? null)} cannot be intercepted.`, kind);
      }
      return known;
    }
  }
  class CurrentEntryChangeEvent extends Event {
    readonly #init: { readonly navigationType?: NavigationType | null; readonly from: Entry };
    constructor(type: string, init: { readonly navigationType?: NavigationType | null; readonly from: Entry }) {
      super(type);
      this.#init = init;
    }
    get navigationType(): NavigationType | null { return this.#init.navigationType ?? null; }
    get from(): Entry { return this.#init.from; }
  }
  interface Transiting {
    readonly navigationType: NavigationType;
    readonly from: Entry;
    readonly to: Destination;
    readonly finished: Promise<void>;
  }
  class Transition {
    readonly #of: Transiting;
    constructor(of: Transiting) { this.#of = of; }
    get navigationType(): NavigationType { return this.#of.navigationType; }
    get from(): Entry { return this.#of.from; }
    get to(): Destination { return this.#of.to; }
    get committed(): Promise<void> { return Promise.resolve(); }
    get finished(): Promise<void> { return this.#of.finished; }
  }

  // ---- One navigation.
  let ongoing: Run | null = null;
  let transition: Transition | null = null;

  /** Puts the page at the request's address. */
  const commit = ({ type, url, classic, state, entry }: Request): void => {
    const from = current();
    const was = index;
    let gone: Entry[] = [];
    if (type === "traverse") index = entries.indexOf(entry as Entry);
    else if (type === "reload") keep(state);
    else {
      if (type === "push") gone = entries.splice(++index);
      else gone = [from];
      entries[index] = new Entry(url, type === "push" ? undefined : from.key);
      states.set(current(), { classic: classic ?? null, kept: state });
    }
    setUrl(url);
    if (type === "traverse") onMove(index < was ? "back" : "forward", url);
    else if (type === "push" || (type === "replace" && url !== from.url)) onMove(type, url);
    navigation.dispatchEvent(new CurrentEntryChangeEvent("currententrychange", { navigationType: type, from }));
    for (const one of gone) one.dispatchEvent(new Event("dispose"));
  };

  /** Ends a navigation that did not come to its end: a later one, a handler that threw. */
  const abort = (run: Run, error: unknown): void => {
    if (ongoing === run) ongoing = null;
    run.abort.abort(error);
    navigation.dispatchEvent(new ErrorEvent("navigateerror", { error: error as Error, message: error instanceof Error ? error.message : String(error) }));
    run.tracker?.fail(error);
    run.transition?.fail(error);
    over(run);
  };
  const over = (run: Run): void => {
    if (transition === run.transition?.shown) transition = null;
    run.transition = null;
  };

  /** Where the page is scrolled to once it is at a new address: the top. (There is no layout to find a fragment in.) */
  const scroll = (run: Run, { type, url }: Request): void => {
    if (run.scrolled) return;
    run.scrolled = true;
    if ((type === "push" || type === "replace") && !url.includes("#")) win.scrollTo(0, 0);
  };

  /** A navigation that was taken over starts the page's focus and scroll anew, unless told not to. */
  const startAnew = (run: Run, request: Request, focused: Element | null): void => {
    const last = (name: "focusReset" | "scroll"): string | undefined => run.taken.findLast((options) => options[name] !== undefined)?.[name];
    const { activeElement, body } = win.document;
    if (last("focusReset") !== "manual" && (activeElement === focused || activeElement === body)) {
      const first = win.document.querySelector<HTMLElement>("[autofocus]");
      if (first !== null) first.focus();
      else (activeElement as HTMLElement | null)?.blur?.();
    }
    if (last("scroll") !== "manual") scroll(run, request);
  };

  /** Fires `navigate`, and does what its listeners left to do. Says what came of it. */
  const navigate = (request: Request): "stays" | "taken" | "moves" | "leaves" => {
    if (ongoing !== null) {
      const before = ongoing;
      // (one whose own listener goes somewhere else is cancelled)
      abort(before, aborted("The navigation was aborted: another one began."));
    }
    const { type, url, sameDocument, tracker } = request;
    const run: Run = { type, abort: new AbortController(), tracker, dispatching: true, taken: [], transition: null, scrolled: false };
    ongoing = run;
    const destination = new Destination(request);
    const event = new NavigateEvent("navigate", {
      cancelable: request.cancelable ?? true,
      navigationType: type,
      destination,
      canIntercept: new URL(url).origin === location.origin,
      userInitiated: request.byUser ?? false,
      hashChange: request.hashChange ?? false,
      signal: run.abort.signal,
      formData: request.formData,
      downloadRequest: request.download,
      info: request.info,
      sourceElement: request.source,
    });
    runs.set(event, { run, request });
    navigation.dispatchEvent(event);
    run.dispatching = false;
    if (run.abort.signal.aborted) return "stays";
    if (event.defaultPrevented) {
      abort(run, aborted("The navigation was cancelled: a navigate listener called preventDefault()."));
      return "stays";
    }
    const taken = run.taken.length > 0;
    if (!taken && !sameDocument) {
      // (in a browser the page is gone by the next one)
      ongoing = null;
      return "leaves";
    }
    const focused = win.document.activeElement;
    if (taken) {
      const { promise, resolve, reject } = promised<void>();
      promise.catch(nothing);
      transition = new Transition({ navigationType: type, from: current(), to: destination, finished: promise });
      run.transition = { shown: transition, finish: resolve, fail: reject };
    }
    commit(request);
    tracker?.commit(current());
    // (a listener of `currententrychange` went on to somewhere else)
    if (run.abort.signal.aborted) return "taken";
    const handled = run.taken.map(async ({ handler }) => { await handler?.(); });
    // (a turn of the promises later: `committed` is heard of first)
    Promise.all(handled).then(nothing).then(() => {
      if (run.abort.signal.aborted) return;
      ongoing = null;
      if (taken) startAnew(run, request, focused);
      navigation.dispatchEvent(new Event("navigatesuccess"));
      tracker?.finish();
      run.transition?.finish();
      over(run);
    }, (error: unknown) => {
      if (!run.abort.signal.aborted) abort(run, error);
    });
    return taken ? "taken" : "moves";
  };

  const track = (): Tracker => {
    const committed = promised<unknown>();
    const finished = promised<unknown>();
    // (a browser does not call a `finished` no one waits for an unhandled error: there is `navigateerror`)
    finished.promise.catch(nothing);
    let entry: unknown;
    return {
      result: { committed: committed.promise, finished: finished.promise },
      commit(to) {
        entry = to;
        committed.resolve(to);
      },
      finish: () => finished.resolve(entry),
      fail(error) {
        committed.reject(error);
        finished.reject(error);
      },
    };
  };

  // ---- The ways to go.
  const to = (url: URL, { history: how = "auto", ...going }: Going, api: Partial<Request> = {}): void => {
    if (url.protocol === "javascript:") return;
    const { href } = url;
    const here = location.href;
    if (going.download !== undefined) {
      if (navigate({ ...going, type: "push", url: href, sameDocument: false }) === "leaves") onDownload(href, going.download);
      return;
    }
    const type = how === "replace" || (how === "auto" && href === here) ? "replace" : "push";
    const fragment = href.includes("#") && withoutFragment(href) === withoutFragment(here) && going.formData === undefined;
    const came = navigate({
      ...going,
      ...api,
      type,
      url: href,
      sameDocument: fragment,
      hashChange: fragment && href !== here,
      ...(fragment && href === here ? { classic: statesOf(current()).classic } : {}),
    });
    if (came === "leaves") onLeave(href);
    if (came !== "moves") return;
    win.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    if (href !== here) hashChanged(here, href);
  };

  const reload = (api: Partial<Request> = {}): void => {
    const { href } = location;
    const came = navigate({ state: statesOf(current()).kept, ...api, type: "reload", url: href, sameDocument: false });
    if (came === "leaves") onLeave(href);
  };

  /** What is still to come: each Back in a turn of its own, after the one before. */
  let coming: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  const inTurn = <T>(work: () => T | Promise<T>): Promise<T> => {
    waiting++;
    const done = coming
      .then(() => new Promise<void>((resolve) => { turn(resolve, 0); }))
      .then(work)
      .finally(() => { waiting--; });
    coming = done.catch(nothing);
    return done;
  };

  /** The entries Back and Forward are on their way to: the next one counts from the last of them. */
  const headed: Entry[] = [];
  const traverse = (entry: Entry, api: Partial<Request> = {}): Promise<void> => {
    headed.push(entry);
    return inTurn(async () => {
      headed.shift();
      const { tracker } = api;
      if (ongoing !== null && entry !== current()) {
        abort(ongoing, aborted("The navigation was aborted: another one began."));
        await breathe();
      }
      const here = location.href;
      // (the page went elsewhere meanwhile)
      if (entry.index === -1) return tracker?.fail(aborted("The entry to go to is gone."));
      if (entry === current()) {
        tracker?.commit(entry);
        return tracker?.finish();
      }
      const { url } = entry;
      const hashChange = withoutFragment(url) === withoutFragment(here) && url !== here;
      const came = navigate({ ...api, type: "traverse", url, sameDocument: true, hashChange, state: statesOf(entry).kept, entry });
      if (came === "stays") return;
      await (came === "taken" ? Promise.resolve() : breathe());
      win.dispatchEvent(new PopStateEvent("popstate", { state: history.state as unknown }));
      if (hashChange && came === "moves") hashChanged(here, url);
    });
  };
  const entryAt = (steps: number): Entry | undefined => entries[(headed.at(-1)?.index ?? index) + steps];

  const addressOf = (url: unknown, what: string): URL => {
    if (URL.canParse(String(url), win.document.baseURI)) return new URL(String(url), win.document.baseURI);
    throw new DOMException(`${what}: '${String(url)}' is not a valid URL.`, "SyntaxError");
  };

  const put = (type: "push" | "replace", args: readonly unknown[]): void => {
    const name = `Failed to execute '${type}State' on 'History'`;
    if (args.length < 2) throw new TypeError(`${name}: 2 arguments required, but only ${args.length} present.`);
    const [state, , url] = args;
    const classic = structuredClone(state);
    let href = location.href;
    if (url !== undefined && url !== null && url !== "") {
      if (URL.canParse(String(url), win.document.baseURI)) ({ href } = new URL(String(url), win.document.baseURI));
      if (!URL.canParse(String(url), win.document.baseURI) || new URL(href).origin !== location.origin) {
        throw new DOMException(`${name}: a history state object with URL '${String(url)}' cannot be created in a document with origin '${location.origin}'.`, "SecurityError");
      }
    }
    navigate({ type, url: href, sameDocument: true, classic });
  };
  for (const [name, value] of Object.entries({
    pushState: (...args: unknown[]) => { put("push", args); },
    replaceState: (...args: unknown[]) => { put("replace", args); },
    back: () => { history.go(-1); },
    forward: () => { history.go(1); },
    go: (steps: unknown = 0) => {
      const by = Math.trunc(Number(steps)) || 0;
      if (by === 0) return reload();
      const entry = entryAt(by);
      if (entry !== undefined) void traverse(entry);
    },
  })) {
    Object.defineProperty(history, name, { configurable: true, writable: true, value });
  }
  Object.defineProperty(history, "state", { configurable: true, get: () => statesOf(current()).classic });
  Object.defineProperty(history, "length", { configurable: true, get: () => entries.length });

  /** `navigation`'s own ways: with promises, and with errors as these. */
  const asked = (work: (tracker: Tracker) => void): Tracker["result"] => {
    const tracker = track();
    try {
      work(tracker);
    } catch (error) {
      // (both, here: the call itself was wrong)
      return { committed: Promise.reject(error), finished: Promise.reject(error) };
    }
    return tracker.result;
  };
  const nowhere = (what: string): never => {
    throw new DOMException(`Failed to execute '${what}' on 'Navigation': there is no such entry.`, "InvalidStateError");
  };
  const goTo = (entry: Entry | undefined, what: string, info: unknown): Tracker["result"] =>
    asked((tracker) => { void traverse(entry ?? nowhere(what), { tracker, info }); });
  class Navigation extends EventTarget {
    onnavigate: ((event: Event) => void) | null = null;
    onnavigatesuccess: ((event: Event) => void) | null = null;
    onnavigateerror: ((event: Event) => void) | null = null;
    oncurrententrychange: ((event: Event) => void) | null = null;

    get currentEntry(): Entry { return current(); }
    get transition(): Transition | null { return transition; }
    get activation(): unknown { return { entry: entries[0], from: null, navigationType: "push" }; }
    get canGoBack(): boolean { return index > 0; }
    get canGoForward(): boolean { return index < entries.length - 1; }
    entries(): Entry[] { return [...entries]; }
    navigate(url: unknown, { history: how, state, info }: { history?: Going["history"]; state?: unknown; info?: unknown } = {}): Tracker["result"] {
      return asked((tracker) => {
        const address = addressOf(url, "Failed to execute 'navigate' on 'Navigation'");
        to(address, how === undefined ? {} : { history: how }, { tracker, info, state: copyOf(state) });
      });
    }
    reload({ state, info }: { state?: unknown; info?: unknown } = {}): Tracker["result"] {
      return asked((tracker) => { reload({ tracker, info, ...(state === undefined ? {} : { state: copyOf(state) }) }); });
    }
    traverseTo(key: string, { info }: { info?: unknown } = {}): Tracker["result"] {
      return goTo(entries.find((entry) => entry.key === String(key)), "traverseTo", info);
    }
    back({ info }: { info?: unknown } = {}): Tracker["result"] { return goTo(entryAt(-1), "back", info); }
    forward({ info }: { info?: unknown } = {}): Tracker["result"] { return goTo(entryAt(1), "forward", info); }
    updateCurrentEntry(options?: { state: unknown }): void {
      if (options === undefined || !("state" in options)) throw new TypeError("Failed to execute 'updateCurrentEntry' on 'Navigation': 1 argument with a \"state\" required.");
      keep(copyOf(options.state));
      navigation.dispatchEvent(new CurrentEntryChangeEvent("currententrychange", { from: current() }));
    }
  }
  const navigation = new Navigation();
  for (const [name, value] of Object.entries({
    navigation,
    Navigation,
    NavigateEvent,
    NavigationHistoryEntry: Entry,
    NavigationCurrentEntryChangeEvent: CurrentEntryChangeEvent,
    NavigationDestination: Destination,
    NavigationTransition: Transition,
  })) {
    if (typeof value === "function") {
      Object.defineProperty(value, "name", { configurable: true, value: name });
      Object.defineProperty(value.prototype, Symbol.toStringTag, { configurable: true, value: name });
    }
    Object.defineProperty(win, name, { configurable: true, enumerable: false, writable: true, value });
  }

  /** The user did something on the page since they last went Back from a listener that cancelled it. */
  let active = false;
  entries = [new Entry(location.href)];

  return {
    openAt(url) {
      setUrl(url);
      entries = [new Entry(location.href)];
      index = 0;
    },
    to: (url, going = {}) => { to(url, going); },
    reload: () => { reload(); },
    async go(steps) {
      const entry = steps === 0 ? undefined : entryAt(steps);
      if (entry === undefined) return false;
      const cancelable = active;
      await traverse(entry, { byUser: true, cancelable });
      if (current() !== entry) active = false;
      return true;
    },
    async arrived() {
      if (waiting === 0) return false;
      await coming;
      return true;
    },
    later: (work) => { void inTurn(work); },
    entries: () => ({ back: index, forward: entries.length - 1 - index }),
    touched() {
      active = true;
    },
  };
}
