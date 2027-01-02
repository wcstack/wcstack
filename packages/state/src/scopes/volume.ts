/**
 * Volumes — `<wcs-state mount="p">` (README "Mounting Additional State"). A volume is not a
 * root: its state is grafted onto the root tree at `p` by ordinary writes, its getters and
 * setters become root accessors at `p.<key>`, its methods live at `p.<method>`, and inside all
 * of them — and in its `$connectedCallback` / `$disconnectedCallback` — `this` is chrooted at
 * `p` (`this.x` is the tree's `p.x`). Load order does not matter: a volume that loads before its
 * root grafts when the root engine is created, before the page is bound; if the root fails to
 * initialize, its volumes report it and settle. One that loads after the page is bound finds what the
 * page's elements wrote under its path meanwhile (holdWrite): it lands when the volume grafts. A root hydrated from a server snapshot (SSR)
 * already holds the volume's data at `p`: the volume adopts it (3.x D14). A volume in a component
 * wired to its host (`data-wcs="state…"`) is refused, whenever it loads (3.x left it pending).
 *
 * Not carried over from @wcstack/state 3.3 (approved simplifications, each an error rather than
 * a silent no-op): injections on the volume element (`data-wcs="state.k: …"`), and a volume's
 * own `$watch` / `$renderedCallback` — declare them on the root.
 */
import type { Engine } from "../engine";
import type { Pattern } from "../pattern";
import type { StateRow } from "../list";
import { hooks, requireFeature, type Claimed } from "../hooks";
import type { WcsState } from "../element";
import { config } from "../config";
import { engines } from "../dom/mount";
import { raiseError, report } from "../parser/raiseError";

export interface Volume {
  readonly el: HTMLElement;
  readonly root: Node;
  readonly path: string;
  state: Record<string, any> | null;
  engine: Engine | null;
  chroot: object | null;
  /** Settles the element's connectedCallbackPromise. */
  settle: (() => void) | null;
  /** What the page's elements wrote under its path before it grafted: [pattern, row, value]. */
  held?: [Pattern, StateRow | null, unknown][];
}

/** Mount paths held on each root (reserved when a volume connects, kept once grafted). */
const slots = new WeakMap<Node, Map<string, Volume>>();
/**
 * Loaded volumes waiting for their root's engine; an element: the root's `<wcs-state>` that failed
 * to initialize (what loads later fails with it while it is in the page: failed()).
 */
const waiting = new WeakMap<Node, Volume[] | Element>();
const ORPHAN = "will not graft: the root state failed to initialize.";
/** The engines of components wired to their host: they read the host's tree, a volume has none to graft onto. */
export const wired = new WeakSet<Engine>();
/** The volumes grafted onto each engine. */
export const grafted = new WeakMap<Engine, Volume[]>();

const REJECTED = ["$stream", "$streams", "$scan", "$recursion", "$watch", "$renderedCallback", "$updatedCallback", "$behavior", "$features"];
const NOT_RUN = ["$commandTokens", "$eventTokens", "$on", "$errorCallback"];
const PREFIX = (path: string) => `[@wcstack/state] <${config.tagNames.state} mount="${path}">`;

/** `$` APIs that take a state path: inside a volume the path is relative to the mount. */
const PATH_APIS = new Set(["$getAll", "$setAll", "$update", "$resolve", "$postUpdate", "$dependOn", "$eq", "$eqIndex", "$indexOf"]);

function chrootOf(engine: Engine, prefix: string): object {
  // (a path relative to the row is left to the engine: the row is one of a list under the mount path)
  const at = (key: string) => (key.charCodeAt(0) === 46 /* . */ ? key : `${prefix}.${key}`);
  return new Proxy({}, {
    get(_t, key) {
      if (typeof key === "symbol") return undefined;
      if (key.charCodeAt(0) !== 36) return engine.proxy[at(key)];
      // (the connection of this volume, not the root's or another's)
      const v = (key === "$remoteCall" && hooks.dollar?.(engine, key, prefix)) || engine.proxy[key];
      if (key === "$eqPath") return (path: string, keyPath: string) => v(at(path), at(keyPath));
      return PATH_APIS.has(key) && typeof v === "function" ? (path: string, ...rest: unknown[]) => v(at(path), ...rest) : v;
    },
    set(_t, key, value) {
      if (typeof key === "symbol") return false;
      engine.proxy[at(key as string)] = value;
      return true;
    },
  });
}

function validPath(path: string): boolean {
  return path !== "" && path.split(".").every((s) => s !== "" && !/[*$#@\s]/.test(s));
}

/**
 * An engine whose `<wcs-state>` is in the page: nothing grafts onto one that is out (a root out of the
 * page lets go of its root node; a component whose `<wcs-state>` alone left stays registered).
 */
const live = (e: Engine | undefined): Engine | undefined => ((e?.element as Node | undefined)?.isConnected ? e : undefined);

/** The root `<wcs-state>` on `root` failed to initialize, and is still in the page. */
function failed(root: Node): boolean {
  const w = waiting.get(root);
  return w !== undefined && !Array.isArray(w) && w.isConnected;
}

/** The engine created on `root`: graft the volumes that were waiting for it (before its page is bound). */
export function rootEngineCreated(engine: Engine, root: Node): void {
  const list = waiting.get(root);
  waiting.delete(root);
  if (Array.isArray(list)) for (const v of list) graft(v, engine);
}

function release(v: Volume): void {
  const held = slots.get(v.root);
  if (held?.get(v.path) === v) held.delete(v.path);
}

/**
 * A root engine's `<wcs-state>` left the page ("disconnected"), or is back ("back"; a component's:
 * "connected"). Out, the mount paths its volumes hold let go of it (they are kept on the root node,
 * which outlives the content it bound). Back, and still its root's engine (the core holds the root
 * again unless another `<wcs-state>` bound it meanwhile), the volumes that connected meanwhile graft,
 * and its own hold their paths again — unless another volume took one meanwhile.
 */
export function rootMoved(engine: Engine, phase: string): void {
  const list = grafted.get(engine) ?? [];
  if (phase === "disconnected") for (const v of list) release(v);
  else if (phase !== "reset" && live(engines.get(engine.root!)) === engine) {
    rootEngineCreated(engine, engine.root!);
    for (const v of list) if (!slots.get(v.root)!.has(v.path)) slots.get(v.root)!.set(v.path, v);
  }
}

/** Reports a volume that will not graft (`:state(error)` too), releases its slot and settles its promise. */
function fail(v: Volume, message: string): void {
  report(`${PREFIX(v.path)} ${message}`);
  (v.el as WcsState).phase("error");
  release(v);
  v.settle?.();
  v.settle = null;
}

/**
 * What the element is still doing, for a server (the readiness protocol's `pendingPromise`, as a
 * `<wcs-fetch>`'s request): its `$connectedCallback`, whose data the server's HTML went out without.
 * Not `connectedCallbackPromise`: that one says that the volume has grafted, and the root's own
 * `$connectedCallback` may be waiting for it to call into the volume (README).
 */
interface Pending extends HTMLElement {
  pendingPromise?: Promise<void> | null;
}

function callLifecycle(v: Volume, name: "$connectedCallback" | "$disconnectedCallback"): void {
  const fn = v.state?.[name];
  if (typeof fn !== "function") return;
  try {
    const r = fn.call(v.chroot);
    if (r !== null && typeof r === "object" && typeof r.then === "function") {
      const el: Pending = v.el;
      const done: Promise<void> = Promise.resolve(r).then(() => {}, report).then(() => {
        if (el.pendingPromise === done) el.pendingPromise = null;
      });
      if (name === "$connectedCallback") el.pendingPromise = done;
    }
  } catch (e) {
    report(e);
  }
}

function graft(v: Volume, engine: Engine): void {
  if (wired.has(engine)) return fail(v, "will not graft: its component is wired to its host.");
  const state = v.state!;
  const target = engine.target;
  const segs = v.path.split(".");
  let at: any = target;
  for (const s of segs) at = at == null ? undefined : at[s];
  // a root hydrated from a server snapshot (ssr/ssr.ts) has the volume's data there already: adopted
  if (at !== undefined && (engine as any).hydrated !== true) return fail(v, `will not graft: the root state already has "${v.path}".${
    // (what a volume grafted there before is not the author's to remove)
    grafted.get(engine)?.some((o) => o.path === v.path) ? "" : " Remove it from the root state, or set it to undefined."}`);
  const chroot = chrootOf(engine, v.path);
  v.chroot = chroot;
  // the data; accessors and methods (bound to the chroot) apart, as root accessors at `p.<key>`,
  // so that whatever replaces the data (the snapshot, a write of the mount path) keeps them
  const data: Record<string, unknown> = {};
  const defs: PropertyDescriptorMap = {};
  const seen = new Set<string>();
  for (let o: object | null = state; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const key of Object.getOwnPropertyNames(o)) {
      if (seen.has(key) || key === "constructor") continue;
      seen.add(key);
      const { get, set, value } = Object.getOwnPropertyDescriptor(o, key)!;
      if (get !== undefined || set !== undefined) {
        const accessor = {
          get: get && function () { return get.call(chroot); },
          set: set && function (next: unknown) { set.call(chroot, next); },
        };
        // (one accessor declared for several paths: each is under the mount path)
        for (const path of key.split(",")) defs[`${v.path}.${path}`] = accessor;
      } else if (key[0] === "$") continue;
      else if (typeof value === "function") {
        const fn = value.bind(chroot);
        defs[`${v.path}.${key}`] = { get: () => fn };
      } else data[key] = value;
    }
  }
  if (at === undefined) {
    // intermediate objects of a deep mount path, then the volume's own object
    for (let i = 1; i < segs.length; i++) {
      const p = engine.pattern(segs.slice(0, i).join("."));
      if (engine.readData(p, null) == null) engine.write(p, null, {});
    }
    engine.write(engine.pattern(v.path), null, data);
  }
  // registered as the root's own are (a row-level getter gets its cache slot; the paths under
  // them read through them)
  (engine as any).registerAccessors(Object.defineProperties({}, defs));
  for (const path in defs) engine.changed(engine.pattern(path), null);
  v.engine = engine;
  let list = grafted.get(engine);
  if (list === undefined) grafted.set(engine, (list = []));
  list.push(v);
  try {
    if (state.$listKeys !== undefined) requireFeature("list-keys", "$listKeys");
    hooks.volume?.(engine, v, "grafted");
  } catch (e) {
    // (its data is in the tree by now: the page shows it, without what was refused)
    report(e, PREFIX(v.path));
    (v.el as WcsState).phase("error");
  }
  for (const [p, row, value] of v.held ?? []) engine.write(p, row, value, false, true);
  if (v.el.isConnected) callLifecycle(v, "$connectedCallback");
  v.settle?.();
  v.settle = null;
}

/**
 * A root `<wcs-state>` (the one no claim took; asked by the last, claimComponent): if it fails to
 * initialize, the volumes waiting on `root` settle instead of waiting forever, and so do the ones
 * that load later — and the components waiting there for their wiring (onRootFailed).
 */
export function watchRoot(el: HTMLElement, root: Node): null {
  (el as WcsState).connectedCallbackPromise.catch(() => {
    // a root that bound the page (only its $connectedCallback failed), or a stray second one (#47)
    // beside the root that binds it: nothing failed for what waits there
    const live = engines.get(root)?.element as Element | undefined;
    if ((el as WcsState).bound || (live !== undefined && live !== el && live.isConnected)) return;
    orphan(root, el);
    for (const f of giveUp.get(root) ?? []) f();
  });
  return null;
}

/**
 * The state of `root` failed to initialize (`el`: the page's root, or a component's in its shadow
 * root): the volumes waiting there report it and settle, and so do those that load later while
 * `el` is in the page.
 */
export function orphan(root: Node, el: Element): void {
  const list = waiting.get(root);
  if (Array.isArray(list)) for (const v of list) fail(v, ORPHAN);
  waiting.set(root, el);
}

/** What else waits on a root node's `<wcs-state>` (a component, for the page's wiring). */
const giveUp = new WeakMap<Node, Set<() => void>>();

/**
 * Calls `fn` when (or if) the root `<wcs-state>` on `root` fails to initialize; the function
 * returned stops waiting (what `fn` holds is not kept for as long as the page lives).
 */
export function onRootFailed(root: Node, fn: () => void): () => boolean {
  if (failed(root)) fn();
  const s = giveUp.get(root) ?? new Set();
  giveUp.set(root, s.add(fn));
  return () => s.delete(fn);
}

/** `<wcs-state mount="p">`: claimed instead of becoming a root. */
export function claimVolume(el: HTMLElement, root: Node): Claimed | null {
  const path = el.getAttribute("mount");
  if (path === null) return null;
  const v: Volume = { el, root, path, state: null, engine: null, chroot: null, settle: null };
  // (a server asks the class first; set here, not in the core's: only a volume has one)
  (el.constructor as { hasPendingPromise?: boolean }).hasPendingPromise = true;
  /** Takes the mount path on `root`, or says which volume holds it. */
  const take = (): string | null => {
    let held = slots.get(root);
    if (held === undefined) slots.set(root, (held = new Map()));
    const other = held.get(path);
    // one grafted onto a root that left the page holds it no more, nor does one waiting for its root
    // out of the page (the page's content replaced): that one yields, and never grafts. (One out of
    // the page that no other volume asks for still grafts when its root comes.)
    if (other !== undefined && other !== v && (other.engine === null ? other.el.isConnected : live(other.engine))) {
      // (one that left the page holds it still — a grafted volume keeps its path: a part of the page replaced with the
      // root left in place, #870 — and the new data goes to the root's path instead)
      return `will not graft: another volume already holds "${path}"${other.el.isConnected ? "." : ` (it left the page, but a grafted volume keeps its path): write the new data to "${path}" on the root instead.`}`;
    }
    if (other !== undefined && other !== v && other.engine === null) {
      const list = waiting.get(root);
      if (Array.isArray(list)) waiting.set(root, list.filter((x) => x !== other));
      other.settle?.();
      other.settle = null;
    }
    held.set(path, v);
    return null;
  };
  let problem: string | null = null;
  if (!validPath(path)) problem = `has an invalid mount path: it must be a static path (no "*", "$", "#", "@").`;
  else if (el.hasAttribute(config.bindAttributeName)) problem = `injections (data-wcs="state.<key>: …") are not supported — read the root path in a root getter.`;
  // held by another when it connects: decided again when it starts, its state loaded. An inserter that puts
  // the new content in before it takes the old out (htmx's swaps) still has the old page's volume and root
  // in the document now — gone by then (community-hall, D2)
  const contested = problem === null && take() !== null;
  return {
    // a volume that cannot load resolves its connectedCallbackPromise (3.x; it reports, as below)
    lenient: true,
    pending: () => v.engine === null,
    start(state): Promise<void> | void {
      if (contested) problem = take();
      if (problem !== null) return fail(v, problem);
      // (it yielded its slot while it loaded: see above)
      if (slots.get(root)!.get(path) !== v) return;
      for (const key of REJECTED) if (state[key] !== undefined) return fail(v, `${key} is not run in a volume — declare it on the root state.`);
      for (const key of NOT_RUN) if (state[key] !== undefined) console.warn(`${PREFIX(path)} ${key} is not run in a volume (it belongs to the root).`);
      v.state = state;
      return new Promise<void>((resolve) => {
        v.settle = resolve;
        const engine = live(engines.get(root));
        const list = waiting.get(root);
        if (engine !== undefined) graft(v, engine);
        else if (failed(root)) fail(v, ORPHAN);
        else waiting.set(root, [...(Array.isArray(list) ? list : []), v]);
      });
    },
    connected() {
      if (v.engine === null) return;
      callLifecycle(v, "$connectedCallback");
      hooks.volume?.(v.engine, v, "connected");
    },
    disconnected() {
      // a grafted volume keeps its data and its slot (there is no unmount)
      if (v.engine === null) return;
      callLifecycle(v, "$disconnectedCallback");
      hooks.volume?.(v.engine, v, "disconnected");
    },
    reset() {
      raiseError(`re-setting a volume is not supported: its data was copied into the root tree at "${path}" — write the paths under it on the root instead.`);
    },
  };
}

/**
 * The `beforeWrite` hook: an element's write (a binding's write-back, or the value it held when it was
 * bound) under the mount path of a volume that has not grafted yet — its file is still on its way — is
 * kept, and lands when the volume grafts. It used to fail ("Path "settings" does not exist"), and at
 * bind time that failed the root: the page stayed empty, by the order two files arrived in
 * (docs/seam-apps.md, garden-plots). A volume that does not graft reports why; what was kept goes with it.
 */
export function holdWrite(engine: Engine, p: Pattern, row: StateRow | null, value: unknown, element: boolean): boolean {
  if (element) {
    for (const v of slots.get(engine.root!)?.values() ?? []) {
      if (v.engine === null && `${p.path}.`.startsWith(`${v.path}.`)) {
        (v.held ??= []).push([p, row, value]);
        return true;
      }
    }
  }
  return false;
}

/** A root write that would replace an object a volume is grafted under. */
export function guardAncestorWrite(engine: Engine, p: Pattern): void {
  const list = grafted.get(engine);
  if (list === undefined || p.depth !== 0) return;
  for (const { path } of list) {
    if (path.startsWith(`${p.path}.`)) raiseError(`writing "${p.path}" would replace the volume grafted at "${path}"; write the paths under it instead.`);
  }
}
