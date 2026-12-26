import { DIRTY, Pattern, PatternTable, parsePath, WILDCARD, type EqSub } from "./pattern";
import { StateList, StateRow, reconcile, EMPTY, type ReconcileHooks } from "./list";
import type { Strategy } from "./strategy/types";
import type { Binding } from "./dom/view";
import { commandNamespace, eventTokens, type Token } from "./token";
import { runTransition } from "./protocol/transitionRunner";
import { raise, M, text } from "./messages";
import { recursionUnsupported } from "./parser/parseStatePart";
import { hooks, requireFeature } from "./hooks";
import { INDEX_PARAM, MAX_INDEX_PARAM } from "./parser/define";
import { report } from "./parser/raiseError";

/** dom/view.ts isLast, repeated (K_RADIO 9, K_CHECKBOX 10): importing view.ts here reorders the bundle. */
const last = (b: Binding): boolean => b.kind === 9 || b.kind === 10 || b.name === "trigger";

/** Declarations an add-on serves: without it installed they fail instead of doing nothing. */
const DECLARATIONS: [string, string][] = [["$watch", "temporal"], ["$stream", "temporal"], ["$listKeys", "list-keys"], ["$recursion", "recursion"]];

/**
 * The options of `$behavior`: `enableMustache` (true by default), read as `mustache`. 5.0 removed `sameValueGuard` and
 * `enableDirectionalInitialSync`: the same-value guard and direction-aware initial sync are always on, and a state that
 * names one is refused as for any key that is not an option (the diagnostics add-on says that 5.0 removed it).
 * The tooling manifest publishes the same list (`behaviorOptions`, public/manifest.ts — public-surface.test.ts pins
 * them equal; the manifest does not import the engine).
 */
export const BEHAVIOR_KEYS: readonly string[] = ["enableMustache"];

/** `**` binds a depth only where a path is read: an assignment, $resolve, $postUpdate and $dependOn refuse it. */
function unbound(path: string): string {
  if (path.includes("**")) recursionUnsupported(path);
  return path;
}

/** `$1` … `$128`, no leading zero (parser/define.ts — the tooling manifest reads them there too). */
export { INDEX_PARAM, MAX_INDEX_PARAM };

interface Frame {
  getter: Pattern;
  row: StateRow | null;
  untracked: number;
  /** The evaluation this frame runs (`$eq` tells its keys from an earlier evaluation's). */
  epoch: number;
  /** What a root getter's evaluation read (Engine.prune). */
  reads: Pattern[];
}

/** Getter evaluations so far (each frame takes the next: an evaluation's identity). */
let evals = 0;

/** A `$eq` subscription of a getter occurrence, kept on its row (or the engine, at the root). */
export interface EqEntry {
  source: Pattern;
  key: unknown;
  sub: EqSub;
  epoch: number;
}

/** A drain that keeps producing work this many times in a row is an update loop. */
export const MAX_DRAIN_PASSES = 32;
/**
 * Drains in a row that rendering itself started (an element's write-back, a write in
 * `$renderedCallback`) beyond this many are an update loop (as @wcstack/state 3.3.x).
 */
export const MAX_RENDER_CHAIN = 100;
/** Nested getter evaluations deeper than this are a runaway chain. */
const MAX_GETTER_DEPTH = 128;

export type Visit = (getter: Pattern, row: StateRow | null) => boolean;

/** The value of `k` in `m`, made and set first when there is none (`make`: a shared factory, not a closure per call). */
function upsert<K, V>(m: { get(k: K): V | undefined; set(k: K, v: V): unknown }, k: K, make: () => V): V {
  let v = m.get(k);
  if (v === undefined) m.set(k, (v = make()));
  return v;
}
const newSet = <T>(): Set<T> => new Set<T>();
const newArray = <T>(): T[] => [];

/**
 * Whether an array holds one object at two positions (F26, `items: [o, o]`), found when a write into a
 * row's object first needs it: once per array, so the writes after it stay O(1). An element written in
 * place drops the answer.
 */
const twice = new WeakMap<unknown[], boolean>();
function holdsTwice(arr: unknown[]): boolean {
  let v = twice.get(arr);
  if (v === undefined) {
    const seen = new Set<unknown>();
    twice.set(arr, v = arr.some((x) => Object(x) === x && (seen.has(x) || !seen.add(x))));
  }
  return v;
}

/**
 * `.label` / `.` at a row of `list` → `data.*.label` / `data.*`: in a `for: data` template, and in script that
 * runs at a row (a row accessor, a method called from one — 4.22). The expansions are kept on the list's
 * pattern: a script reads the same few at every row, and a path made anew each time is hashed each time.
 * (Here, not in dom/plan.ts: the engine importing that module reorders the bundle, 76 B of the core.)
 */
export function expandPath(path: string, list: Pattern | null | undefined): string {
  if (path.charCodeAt(0) !== 46 /* . */) return path;
  if (!list) raise(M.WildcardRelative, [path]);
  const known = (list.relative ??= new Map<string, string>());
  let full = known.get(path);
  if (full === undefined) known.set(path, (full = path === "." ? `${list.path}.*` : `${list.path}.*${path}`));
  return full;
}

/** A promise, or anything with a then(). */
export function isThenable(r: any): r is PromiseLike<unknown> {
  return r !== null && typeof r === "object" && typeof r.then === "function";
}

/** Map-key equality: Object.is, except +0 and -0 are equal (keys of a Map). */
function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (a !== a && b !== b);
}

/** Drops a `$eq` subscription; a key nobody waits for any more leaves the map (it may be a row's item). */
function unsubEq(source: Pattern, key: unknown, sub: EqSub): void {
  const set = source.eqSubs?.get(key);
  if (set && set.delete(sub) && set.size === 0) source.eqSubs!.delete(key);
}

function dig(v: any, segs: readonly string[]): unknown {
  for (let i = 0; i < segs.length; i++) {
    if (v == null) return undefined;
    v = v[segs[i]];
  }
  return v;
}

/** The row at `depth` on the chain of `row` (itself or an ancestor), or null. */
export function rowAt(row: StateRow | null, depth: number): StateRow | null {
  while (row && row.list.depth > depth) row = row.list.parentRow;
  return row && row.list.depth === depth ? row : null;
}

/** The context row of `p`'s list at depth `k` — null when the context is a row of another list. */
function ctxRow(ctx: StateRow | null, p: Pattern, k: number): StateRow | null {
  const r = rowAt(ctx, k);
  return r && r.list.pattern === p.lists[k] ? r : null;
}

/**
 * One engine per <wcs-state>. It owns everything reachable from its state: the
 * patterns, the lists and their rows, the bindings, the update queue. Nothing is keyed
 * by the state element, because nothing is shared between engines.
 */
export class Engine implements ReconcileHooks {
  target!: Record<string, any>;
  /** `$behavior.enableMustache` (fixed at construction): `{{ }}` in text is a binding. */
  mustache!: boolean;
  readonly patterns: PatternTable;
  readonly strategy: Strategy;
  readonly proxy: Record<string, any>;
  /** Number of row-level getter slots. */
  slotCount = 0;
  /** Evaluation context: the row a getter / method / setter runs for. */
  ctx: StateRow | null = null;
  /** Writes throw while > 0: a readonly createState callback, or a getter being evaluated. */
  readonlyDepth = 0;
  /**
   * Top-level keys a re-set dropped (the old state had them, the new one lacks them): they read as
   * undefined, not as keys never declared (read; the diagnostics add-on reads it too). Kept here — the
   * author's state object is not written to (it may be frozen, or a Proxy that refuses).
   */
  readonly dropped = new Set<string>();
  /** The node the bindings were mounted on (the delegation add-on listens here); none before the mount. */
  root?: Node;
  /** The <wcs-state> element (`this.$stateElement`). */
  element: unknown = null;
  /**
   * A mounted component's (scopes add-on): a function read off the proxy itself, made to run on it
   * when called detached — the proxy is `element.state`, and `const { toggle } = element.state`
   * works (3.x #331). Undefined (or no answer): as it is.
   */
  declare bound?: (fn: (...args: any[]) => unknown) => unknown;
  /** `$command`: the command tokens declared in `$commandTokens`. */
  commands!: Readonly<Record<string, Token>>;
  /** The event tokens declared in `$eventTokens`, with the `$on` handlers subscribed. */
  events!: Map<string, Token>;
  /** Binding failures of the current drain, reported after it (`$errorCallback` or console). */
  private errors: [unknown, Binding][] = [];
  /** Paths applied in the current drain, for `$renderedCallback` (collected only when declared). */
  rendered: Map<string, number[][]> | null = null;
  private frames: Frame[] = [];
  private depthNow = 0;
  private top: Frame | null = null;
  readonly rootLists = new Map<Pattern, StateList>();
  readonly rootBindings = new Map<Pattern, Set<Binding>>();
  private queue: Binding[] = [];
  /**
   * 5.0: the custom elements' inputs of the rows and branches built since the last `connect()`, attached once the blocks
   * are in the page (dom/view.ts attachSpec).
   */
  later: (() => void)[] = [];
  private dirtyLists: StateList[] = [];
  /** Lists over a changed getter, re-synced at the start of the next drain pass. */
  private staleLists: StateList[] = [];
  private scheduled = false;
  private draining = false;
  /** The lists over each array (only while more than one list has it do writes mirror). */
  private readonly listsByArray = new WeakMap<unknown[], StateList[]>();
  /** Drains in a row that rendering started (MAX_RENDER_CHAIN); a pause between tasks ends it. */
  private chain = 0;
  /**
   * For the drain the write-backs of an apply an arbiter deferred start: its place in that apply's
   * chain (0: none). The pause before the apply ends the task's chain, not this one. Only what the
   * apply writes synchronously is carried: an async `$renderedCallback` writing after an `await`
   * starts a task chain again, so such a loop runs one lap per arbiter task and is never cut.
   */
  private carried = 0;
  /**
   * Applies an arbiter is holding for its transition: until the last has run, what follows a drain
   * (`$watch`, the diagnostics) waits, so it sees the page the update produced, as without one — a
   * `$watch` that navigated ran before `<wcs-storage>` saved (docs/seam-apps.md, city-library).
   */
  private held = 0;
  /** Draining inside such an apply: its passes are applied at once, in the arbiter's transition. */
  private inApply = 0;
  /** This chain was reported as not settling within a drain (#11): reported once a chain. */
  private unsettled = false;
  /** Since the last drain started: a write rendering fed back / a write from code (which ends a chain). */
  private fedBack = false;
  private codeWrote = false;
  /**
   * 5.0: the patterns code has written since the state was loaded — not its seed any more. A two-way member the element holds
   * at the first sync (`initial: "target"`, dom/wc.ts) takes the state's value on such a path: the page asked for it (a
   * trigger written true in `$connectedCallback` before the element's package arrived) and must not lose it to the
   * element's `false`.
   */
  wrote = new Set<Pattern>();
  /**
   * Inside `$renderedCallback` (until an async one settles) or a `$watch` handler: its writes are
   * reactions, fed back like an element's (MAX_RENDER_CHAIN).
   */
  feeding = 0;
  private readonly unchainFn = () => {
    this.chain = 0;
    this.unsettled = false;
  };
  private readonly renderedFn = () => {
    this.feeding--;
  };
  // out-parameters of resolve()
  private rp: Pattern | null = null;
  private rr: StateRow | null = null;

  private readonly drainFn = () => {
    // (drained already, inside an arbiter's apply)
    if (this.scheduled) this.drain();
  };
  private readonly deliverFn = (handler: (...a: unknown[]) => unknown, args: unknown[]) => handler(this.proxy, ...args);
  /** `$eq` subscriptions of root-level getters. */
  private readonly rootEqSubs: EqEntry[] = [];
  /** Patterns made, or no longer read by a root getter, since the last sweep: what it looks at. */
  private loose: Pattern[] = [];
  /** The `$` functions of the state (`this.$eq`, …), by name. */
  private readonly api: Record<string, unknown> = {
    $untracked: (fn: () => unknown) => {
      const f = this.top;
      if (!f) return fn();
      f.untracked++;
      try {
        return fn();
      } finally {
        f.untracked--;
      }
    },
    $eqIndex: (path: string, level = 1) => {
      const row = rowAt(this.ctx, level);
      if (!row) raise(M.EqIndexNoRow, [path]);
      const source = this.pattern(path);
      // a getter (or a path under one) changes without a write: an ordinary tracked read, and the
      // row's index is read as `$1` reads it (a moved row compares again)
      if (source.getter || source.underGetter) {
        this.watchIndex(level);
        return row.index === this.read(source, null);
      }
      const f = this.top;
      if (f) {
        const g = f.getter;
        const watchers = source.eqIndexWatchers ?? (source.eqIndexWatchers = []);
        if (!watchers.some((w) => w.getter === g && w.level === level)) {
          watchers.push({ getter: g, level });
          const listP = g.lists[level]!;
          (listP.eqIndexKeys ?? (listP.eqIndexKeys = [])).push({ source, getter: g });
        }
      }
      return row.index === this.readUntracked(source, null);
    },
    $eq: (path: string, key: unknown) => this.eq(path, key),
    $eqPath: (path: string, keyPath: string) => {
      const kp = this.pattern(keyPath);
      return this.eq(path, this.readUntracked(kp, rowAt(this.ctx, kp.depth)));
    },
    $dependOn: (path: string) => {
      this.resolve(unbound(path), this.ctx);
      if (this.top && this.top.untracked === 0) this.track(this.rp!, this.rr, this.top);
    },
    $getAll: (path: string, indexes?: number[]) => this.getAll(path, indexes),
    $setAll: (path: string, indexes: number[], value: unknown, options?: { spread?: boolean }) =>
      this.setAll(path, indexes, value, options),
    // $resolve(path, indexes) reads; $resolve(path, indexes, value) writes (the argument count decides)
    $resolve: (...args: unknown[]) => {
      const path = unbound(args[0] as string);
      const indexes = (args[1] ?? []) as number[];
      const p = this.pattern(path, true);
      this.checkArity("$resolve", path, p, indexes, true);
      const row = this.rowOf(p, indexes, null);
      if (args.length < 3) return this.read(p, row);
      this.write(p, row, args[2]);
    },
    // $update(path, indexes, fn) (4.16): $resolve's one address, written with fn(current, ...indexes) run at
    // its row — `this.$1`, `this["items.*.x"]` are that row's. A value is written as it is; undefined writes nothing
    $update: (path: string, indexes: number[], fn: unknown) => {
      this.refuseWrite(path);
      const p = this.pattern(unbound(path), true);
      this.checkArity("$update", path, p, indexes, true);
      const row = this.rowOf(p, indexes, null);
      // (before fn runs: a row past the end throws as $resolve's write does)
      if (p.depth > 0 && !row) raise(M.NoRow, [p.path]);
      const v = typeof fn === "function" ? this.callAt(fn as (cur: unknown, ...i: number[]) => unknown, row, [this.readUntracked(p, row), ...indexes]) : fn;
      if (v !== undefined) this.write(p, row, v);
    },
    // 5.0: a `*` written in the path is every row — an index, that row (`rows.3.cells.*.text`) — and a path relative to
    // the row keeps the caller's row on its own levels (`.label`, `.cells.*.text`). Decided 2026-11-28
    // (docs/v5-direction-2026-11.md §8.5); 4.x took the caller's row for a `*` too, and outside a row none
    $postUpdate: (path: string) => {
      const ctx = this.ctx;
      if (!unbound(path).includes("*")) {
        this.resolve(path, ctx);
        return this.posted(this.rp!, this.rr);
      }
      const { pattern, indexes } = parsePath(expandPath(path, ctx?.list.pattern));
      const p = this.pattern(pattern, true);
      // the index of each level, -1 or none for every row; a relative path's own levels are the caller's row's
      // (`indexes` is a new array: parsePath keeps only the paths without an index)
      const idx = indexes ?? [];
      if (path.charCodeAt(0) === 46 /* . */) this.indexesOf(ctx).forEach((i, k) => (idx[k] = i));
      // the rows there are (a list nothing reads has none to show it)
      this.forAllRows(p.lists[p.depth]!, (row) => {
        if (!idx.some((i, k) => i >= 0 && rowAt(row, k + 1)!.index !== i)) this.posted(p, row);
      });
    },
  };

  constructor(target: Record<string, any>, strategy: Strategy) {
    this.strategy = strategy;
    this.patterns = new PatternTable((p) => {
      this.loose.push(p);
      this.onPatternCreated(p);
    });
    this.loadTarget(target);
    const engine = this;
    // the handler reads engine.target, not the proxy's target (a stand-in): a re-set swaps the state.
    // So do `in`, `delete`, `Object.keys(this)`, `instanceof` (the forwarded traps below); a descriptor
    // is reported configurable, as the stand-in has none (a frozen state's would break the invariants)
    const handler: ProxyHandler<object> = {
      getOwnPropertyDescriptor(_t, key) {
        const d = Reflect.getOwnPropertyDescriptor(engine.target, key);
        if (d) d.configurable = true;
        return d;
      },
      get(_t, key, receiver) {
        const t = engine.target;
        if (typeof key === "symbol") return Reflect.get(t, key);
        if (key.charCodeAt(0) === 36 /* $ */) return engine.dollar(key);
        if (key.indexOf(".") < 0) {
          const p = engine.patterns.peek(key);
          if (!p || !p.getter) {
            const v = t[key];
            // (a view of the proxy — the readonly createStateAsync's — gets it as it is)
            if (typeof v === "function") return (receiver === engine.proxy && engine.bound?.(v)) || v;
          }
          // a known top-level key: no path to parse
          if (p && p.depth === 0) return engine.read(p, null);
        }
        engine.resolve(key, engine.ctx);
        return engine.read(engine.rp!, engine.rr);
      },
      set(_t, key, value) {
        if (typeof key === "symbol") return Reflect.set(engine.target, key, value);
        engine.resolve(unbound(key), engine.ctx);
        engine.write(engine.rp!, engine.rr, value);
        return true;
      },
    };
    for (const trap of ["has", "ownKeys", "deleteProperty", "defineProperty", "getPrototypeOf"]) {
      (handler as any)[trap] = (_t: object, ...a: unknown[]) => (Reflect as any)[trap](engine.target, ...a);
    }
    this.proxy = new Proxy({}, handler);
  }

  // ---------------------------------------------------------------- patterns

  /**
   * The pattern of `path`, pinned: whoever asks keeps it (a binding, a list, an add-on). `loose`: a
   * path read or written (the proxy, `$resolve`, `$getAll`), swept once it holds nothing.
   */
  pattern(path: string, loose?: boolean): Pattern {
    const p = this.patterns.get(path);
    if (!loose) p.pinned = true;
    return p;
  }

  private registerAccessors(target: object): void {
    const seen = new Set<string>();
    for (let o: object | null = target; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      for (const key of Object.getOwnPropertyNames(o)) {
        if (seen.has(key)) continue;
        seen.add(key);
        const d = Object.getOwnPropertyDescriptor(o, key)!;
        if (!d.get && !d.set) continue;
        // one accessor for several paths (4.22): `get "users.*.fullname,employees.*.fullname"()`, no spaces
        for (const path of key.split(",")) {
          const p = this.pattern(path);
          p.getter = d.get ?? null;
          p.setter = d.set ?? null;
          if (p.getter && p.depth > 0) p.slot = this.slotCount++;
        }
      }
    }
    // accessors registered after their descendants were created: recompute
    for (const p of this.patterns.all()) this.onPatternCreated(p);
  }

  private onPatternCreated(p: Pattern): void {
    // (the recursion add-on makes its `**` templates without this, while the state registers)
    if (p.path.includes("**")) recursionUnsupported(p.path);
    // a path through an object's prototype would read and write every object's (once per path)
    if (p.last === "__proto__" || p.last === "prototype") raise(M.UnsafeSegment, [p.path]);
    const parent = p.parent;
    p.underGetter = parent !== null && p.last !== WILDCARD && parent.depth === p.depth &&
      (parent.getter !== null || parent.underGetter);
    if (!p.getter) this.markupAccessor(p);
  }

  /**
   * Markup names two things the tree does not hold, as `this[...]` reads them: an explicit index
   * (`items.0.v`, the row at that index now) and a loop index (`items.*.$1`, `$1` in a row).
   * Their patterns (only markup makes them: the proxy parses an index into a row) read — and an
   * index path writes — as the proxy resolves them, so the reads are tracked like a getter's.
   * Where a number is a key of an object (`sales.2024.total`), the path resolves to the pattern
   * itself (rowOf): it is read and written through its parent.
   */
  private markupAccessor(p: Pattern): void {
    const path = p.path;
    const last = p.last;
    if (INDEX_PARAM.test(last)) {
      p.getter = function (this: any) {
        return this[last];
      };
    } else {
      const segs = path.split(".");
      // (a leading numeric segment is a root key, not an index: parsePath)
      const i = segs.findIndex((s, j) => j > 0 && s.charCodeAt(0) >= 48 && s.charCodeAt(0) <= 57);
      // none, or a `*` after it: a row of a list over the index path (`for: groups.0.items`) reads its
      // own item, and a write through the index reaches it as a list with the same array (mirror)
      if (i < 0 || segs.indexOf(WILDCARD, i) >= 0) return;
      // (the parent read from the context row: the occurrence's, the setter's — at p.depth)
      p.getter = () => {
        this.resolve(path, this.ctx);
        if (this.rp !== p) return this.read(this.rp!, this.rr);
        return (this.read(p.parent!, this.ctx) as any)?.[last];
      };
      p.setter = (v: unknown) => {
        this.resolve(path, this.ctx);
        if (this.rp !== p) return this.write(this.rp!, this.rr, v);
        const o = this.read(p.parent!, this.ctx) as any;
        if (o == null) raise(M.ParentNotObject, [path, o]);
        o[last] = v;
      };
    }
    p.markup = true;
    if (p.depth > 0) p.slot = this.slotCount++;
  }

  // ---------------------------------------------------------------- lists

  /** The list of list pattern `p` in `row` (null: a root list), made on first use, synced. */
  childList(row: StateRow | null, p: Pattern): StateList {
    const m = row ? (row.children ??= new Map()) : this.rootLists;
    let l = m.get(p);
    if (l === undefined) m.set(p, (l = new StateList(p, row)));
    // (the list holds it: a path's read made it loose, `users.3.name` through `users`)
    p.pinned = true;
    this.sync(l);
    return l;
  }

  /** Syncs `l`; a failure (a missing key, a getter that throws) is its for binding's, and it keeps its rows. */
  private trySync(l: StateList): void {
    try {
      this.sync(l);
    } catch (error) {
      this.failAt(error, l.pattern.path, l.view?.anchor ?? null, "for");
    }
  }

  /** Reconciles a list's rows with the current value of its pattern. */
  sync(l: StateList): void {
    const value = this.readUntracked(l.pattern, l.parentRow);
    const before = l.arr;
    if (value === before) return;
    // out of the lists over its array before (filed again under the new one below)
    this.unfile(l);
    const old = reconcile(l, value, this);
    if (!old) return;
    // filed under its array: lists that share an array mirror writes
    // (a value that is not an array reconciles against a stand-in: nothing to share)
    if (l.arr === value) {
      const same = upsert(this.listsByArray, value as unknown[], newArray<StateList>);
      same.push(l);
      // (the rows it kept are up to date: a write into an object reached every list showing it, F26)
      if (same.length > 1) for (const x of same) x.shared = true;
    }
    hooks.listSynced?.(this, l, old);
    if ((l.view || l.extra) && !l.queued) {
      l.queued = true;
      this.dirtyLists.push(l);
      this.schedule();
    }
    const keys = l.pattern.eqIndexKeys;
    if (keys) {
      for (const { source, getter } of keys) {
        const sel = this.readUntracked(source, null) as number;
        const before = old[sel];
        const after = l.rows[sel];
        if (before === after) continue;
        if (before && before.alive) this.invalidateUnder(getter, before);
        if (after) this.invalidateUnder(getter, after);
      }
    }
  }

  indexChanged(row: StateRow): void {
    this.strategy.onIndexChange(this, row);
  }

  /**
   * A kept row takes another item (5.0: the new item with its `id` — list.ts reconcile). It lands as a write of the
   * element does: its getters forget, its lists sync, its bindings and dependents run again, and the add-ons hear of it
   * (a row `$watch` fires for it, as for a row that came in).
   */
  itemChanged(row: StateRow, item: unknown): void {
    const old = row.item;
    row.item = item;
    const e = this.pattern(`${row.list.pattern.path}.*`, true);
    this.strategy.resetRow(row);
    this.syncListsUnder(e, row);
    this.landed(e, row, old, item, true);
  }

  rowRemoved(row: StateRow): void {
    row.alive = false;
    const subs = row.eqSubs;
    if (subs) {
      for (const e of subs) unsubEq(e.source, e.key, e.sub);
      row.eqSubs = null;
    }
    // the rows of its nested lists go with it, and the lists leave the ledger of their arrays
    if (row.children) {
      for (const l of row.children.values()) {
        this.unfile(l);
        for (const r of l.rows) this.rowRemoved(r);
      }
    }
  }

  /** Takes `l` out of the lists over its array; one left alone with it no longer mirrors. */
  private unfile(l: StateList): void {
    const was = this.listsByArray.get(l.arr!);
    if (!was) return;
    was.splice(was.indexOf(l) >>> 0, 1);
    l.shared = false;
    if (was.length === 1) was[0].shared = false;
  }

  // ---------------------------------------------------------------- resolve / read

  /**
   * Splits a concrete path into (pattern, row) — written to this.rp / this.rr. A path relative to the row
   * (`.name`, 4.22) is the one under the element of the list `ctx` is a row of, as in a `for:` template.
   */
  resolve(path: string, ctx: StateRow | null): void {
    const parsed = parsePath(expandPath(path, ctx?.list.pattern));
    const p = (this.rp = this.pattern(parsed.pattern, true));
    const idx = parsed.indexes;
    this.rr = p.depth === 0 ? null : idx ? this.rowOf(p, idx, ctx, path) : ctxRow(ctx, p, p.depth);
  }

  /**
   * The row at p.depth addressed by `idx` (one index per `*`; -1 takes the one of `ctx`). The pattern
   * it is at goes to this.rp — set last: finding the row can sync a list over a getter, whose
   * evaluation resolves paths too. An index of `path` (the proxy's) into an object that is not an
   * array (`sales.2024.total`) is a key: the pattern keeps it as written (into null or a string, it
   * has no row).
   */
  private rowOf(p: Pattern, idx: readonly number[], ctx: StateRow | null, path?: string): StateRow | null {
    let row: StateRow | null = null;
    for (let k = 1, j = 0, v; k <= p.depth; k++) {
      const listP = p.lists[k]!;
      const list = this.childList(row, listP);
      let i = idx[j++];
      if (i < 0) i = ctxRow(ctx, p, k)?.index ?? -1;
      else if (path && list.arr === EMPTY && Object((v = this.readUntracked(listP, row))) === v) {
        const segs = p.path.split(".");
        const n = listP.path.split(".").length;
        segs[n] = path.split(".")[n];
        p = this.pattern(segs.join("."), true);
        k--;
        continue;
      }
      row = list.rows[i] ?? null;
      if (!row) break;
    }
    this.rp = p;
    return row;
  }

  /** Raw data read (no getter, no tracking). `row` is the row at p.depth. */
  readData(p: Pattern, row: StateRow | null): unknown {
    return p.depth === 0 ? dig(this.target, p.tail) : row ? dig(row.item, p.tail) : undefined;
  }

  /** Tracked read. `row` is the row at p.depth (null at the root). */
  read(p: Pattern, row: StateRow | null): unknown {
    const f = this.top;
    if (f && f.untracked === 0) this.track(p, row, f);
    if (p.getter) return this.strategy.readGetter(this, p, row);
    if (p.underGetter) {
      const parent = this.read(p.parent!, row) as any;
      return parent == null ? undefined : parent[p.last];
    }
    // (`then` / `toJSON` are probes — await, JSON.stringify — not reads of the state: undefined)
    if (!p.parent && !(p.last in this.target) && !this.dropped.has(p.last) && p.last !== "then" && p.last !== "toJSON") {
      raise(M.PathMissing, [p.path], p.last, Object.keys(this.target));
    }
    return this.readData(p, row);
  }

  readUntracked(p: Pattern, row: StateRow | null): unknown {
    const f = this.top;
    if (!f) return this.read(p, row);
    f.untracked++;
    try {
      return this.read(p, row);
    } finally {
      f.untracked--;
    }
  }

  private track(p: Pattern, row: StateRow | null, f: Frame): void {
    const g = f.getter;
    p.addDependent(g);
    // a root getter's reads (once each, but around a nested one): what it no longer reads goes (prune)
    if (g.depth === 0) {
      if (p.mark !== f.epoch) {
        p.mark = f.epoch;
        f.reads.push(p);
      }
    } else if (p.depth > 0 && rowAt(row, Math.min(p.depth, g.depth)) !== rowAt(f.row, Math.min(p.depth, g.depth))) {
      (g.crossSources ?? (g.crossSources = new Set())).add(p);
    }
  }

  /** Evaluates a getter occurrence with dependency tracking. Caching is the strategy's. */
  evalGetter(g: Pattern, row: StateRow | null): unknown {
    // frames are reused by depth: an evaluation allocates nothing of its own
    for (let i = 0; i < this.depthNow; i++) {
      const f = this.frames[i];
      if (f.getter === g && f.row === row) raise(M.GetterCycle, [g.path]);
    }
    if (this.depthNow >= MAX_GETTER_DEPTH) raise(M.GetterDepth, [g.path]);
    const depth = this.depthNow++;
    this.readonlyDepth++;
    const frame = (this.frames[depth] ??= { getter: g, row, untracked: 0, epoch: 0, reads: [] });
    frame.getter = g;
    frame.row = row;
    frame.untracked = 0;
    frame.epoch = ++evals;
    frame.reads.length = 0;
    const outer = this.top;
    this.top = frame;
    const prev = this.ctx;
    this.ctx = row;
    try {
      const v = g.getter!.call(this.proxy);
      if (g.depth === 0) this.prune(g, frame);
      return v;
    } finally {
      this.readonlyDepth--;
      this.depthNow--;
      this.top = outer;
      this.ctx = prev;
      frame.row = null;
    }
  }

  /**
   * A root getter evaluated (without throwing): the top-level sources it did not read this time are no
   * longer its sources. Its one occurrence is the whole getter, so what it reads is what it depends on
   * (a row getter's sources stay the union over its rows). A key built from data it read before
   * (`this["users." + this.selectedId]`) then holds nothing, and is swept. One holding an array stays:
   * a write into an object that array shares with the one the getter returns reaches the rows of the
   * list over the getter through it (mirror — F26, 3.x #362).
   */
  private prune(g: Pattern, f: Frame): void {
    const e = f.epoch;
    for (const s of f.reads) s.mark = e;
    g.sources = g.sources.filter((s) => s.mark === e || s.depth > 0 ||
      (!s.underGetter && Array.isArray(s.getter ? s.rootValue : this.readData(s, null))) || this.unlink(s, g));
  }

  /** `getter` reads `s` no more (its side is the caller's): `s` may hold nothing now. False (filtered out). */
  private unlink(s: Pattern, getter: Pattern): false {
    s.dropDependent(getter);
    this.loose.push(s);
    return false;
  }

  /**
   * After a drain: the patterns only a path made that hold nothing now leave the table, so it grows
   * with the state's shape, not with every key a path was ever built with. A pattern stays while it
   * is pinned (Engine.pattern: `$eqIndex`'s source among them), at the top level (the state's own
   * keys), has children, is read by a getter, is `$eq`'s source, or has an accessor that is not the
   * engine's own for an index path at the top level (one in a row has a cache slot).
   */
  private sweep(): void {
    for (let c = this.loose; c.length > 0; c = this.loose) {
      this.loose = [];
      const parents = new Set<Pattern>();
      for (const p of c) {
        if (p.pinned || p.dead || !p.parent || p.children.length > 0 || p.dependents.length > 0 ||
          (p.getter && !(p.markup && p.slot < 0)) || p.eqSubs) continue;
        p.dead = true;
        this.patterns.drop(p);
        parents.add(p.parent);
        // an index path's accessor read its parent
        for (const s of p.sources) this.unlink(s, p);
      }
      for (const q of parents) if (!(q.children = q.children.filter((x) => !x.dead)).length) this.loose.push(q);
    }
  }

  /** The getter evaluating now reads the index of its row at level `n`: a move of that row re-evaluates it. */
  private watchIndex(n: number): void {
    const f = this.top;
    if (f && f.untracked === 0) {
      const g = f.getter;
      const listP = g.lists[n];
      if (listP) {
        const w = listP.indexWatchers ?? (listP.indexWatchers = []);
        if (!w.includes(g)) w.push(g);
      }
    }
  }

  private dollar(key: string): unknown {
    const c = key.charCodeAt(1);
    if (c >= 48 && c <= 57) {
      const n = key.length === 2 ? c - 48 : INDEX_PARAM.test(key) ? +key.slice(1) : 0;
      if (n < 1 || n > MAX_INDEX_PARAM) {
        raise(M.IndexParamRange, [key]);
      }
      this.watchIndex(n);
      return rowAt(this.ctx, n)?.index;
    }
    const fn = this.api[key];
    if (fn !== undefined) return fn;
    // (the 3.x names 4.0 removed, $trackDependency and $untrackDependency, are the diagnostics add-on's)
    switch (key) {
      case "$stateElement":
        return this.element;
      case "$command":
        return this.commands;
    }
    return hooks.dollar?.(this, key);
  }

  /**
   * `$eq(path, key)`: is the value of `path` equal to `key`? Inside a getter the occurrence
   * subscribes under `key` instead of depending on `path`: a write to `path` re-evaluates
   * only the occurrences keyed under its old and its new value. A `path` that is a getter
   * (or under one) changes without a write, so it falls back to an ordinary tracked read.
   */
  private eq(path: string, key: unknown): boolean {
    this.resolve(path, this.ctx);
    const source = this.rp!;
    const row = this.rr;
    if (source.getter || source.underGetter || source.depth > 0) return sameValueZero(this.read(source, row), key);
    const f = this.top;
    if (f && f.untracked === 0) this.subscribeEq(source, key, f);
    return sameValueZero(this.readUntracked(source, null), key);
  }

  /**
   * Subscribes the occurrence evaluating in `f` under `key`. A key it subscribed in an earlier
   * evaluation and not in this one moved; one of this evaluation stays (`$eq(p, a) || $eq(p, b)`).
   */
  private subscribeEq(source: Pattern, key: unknown, f: Frame): void {
    const getter = f.getter;
    const row = f.row;
    const list = row ? (row.eqSubs ?? (row.eqSubs = [])) : this.rootEqSubs;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.sub.getter !== getter || e.source !== source) continue;
      if (sameValueZero(e.key, key)) {
        e.epoch = f.epoch;
        return;
      }
      if (e.epoch !== f.epoch) {
        unsubEq(source, e.key, e.sub);
        list.splice(i--, 1);
      }
    }
    const sub: EqSub = { getter, row };
    upsert((source.eqSubs ??= new Map()), key, newSet<EqSub>).add(sub);
    list.push({ source, key, sub, epoch: f.epoch });
  }

  /**
   * A root write to `p` (or an object above a `$eq` / `$eqIndex` source): re-key every source at or
   * under it. `all` (`$postUpdate`, which knows no value before): every key.
   */
  private rekeyEqUnder(p: Pattern, before: unknown, after: unknown, all?: boolean): void {
    this.forSubtree(p, (q) => {
      const map = q.eqSubs;
      if (!map && !q.eqIndexWatchers) return;
      const rest = q === p ? [] : q.path.slice(p.path.length + 1).split(".");
      const b = dig(before, rest);
      const a = dig(after, rest);
      if (q.eqIndexWatchers) this.rekeyEqIndex(q, b, a, all);
      // the occurrences keyed under the value before and the value after
      if (map) for (const k of all ? map.keys() : [b, a]) {
        const set = map.get(k);
        if (!set) continue;
        for (const sub of set) {
          if (sub.row && !sub.row.alive) {
            unsubEq(q, k, sub);
            continue;
          }
          this.strategy.invalidate(this, sub.getter, sub.row);
        }
      }
    });
  }

  // ---------------------------------------------------------------- write

  /**
   * Refuses a write in a readonly callback or while a getter is evaluated: the message names the path and the
   * getter (`[wcs/getter-write]` with the diagnostics add-on).
   */
  refuseWrite(path: string): void {
    if (this.readonlyDepth > 0) raise(M.Readonly, [path, this.top?.getter.path]);
  }

  /**
   * `occurrence`: an event-semantics write, applied even when equal to the current value.
   * `element`: an element wrote it back (a two-way input, a wc-bindable event), not code.
   */
  write(p: Pattern, row: StateRow | null, value: unknown, occurrence = false, element = false): void {
    this.refuseWrite(p.path);
    if (element || this.feeding > 0) this.fedBack = true;
    else this.codeWrote = true;
    if (!element) this.wrote.add(p);
    if (hooks.beforeWrite?.(this, p, row, value, element)) return;
    // a setter's write is not a data write: the add-ons hear of it without old and new values
    if (p.setter) {
      // a setter that throws after it wrote: what it wrote still lands (3.x #361), and the error
      // propagates. One that throws before writing anything lands as well, as one that returns
      // without writing does (3.x notifies in `finally` too): `$watch` hears of it, a getter recomputes
      try {
        this.callAt(p.setter, row, [value]);
      } finally {
        this.landed(p, row, undefined, undefined, false, element);
      }
      return;
    }
    if (p.getter) raise(M.GetterWithoutSetter, [p.path]);
    if (p.depth > 0 && !row) raise(M.NoRow, [p.path]);
    // under a getter, the value before is read through it (the data has no such path)
    const old = p.underGetter ? this.readUntracked(p, row) : this.readData(p, row);
    if (!occurrence && Object.is(old, value) && Object(value) !== value) return;
    if (p.last === WILDCARD) {
      // element write: the position keeps its row, the row takes the new value
      const r = row!;
      (r.list.arr as unknown[])[r.index] = value;
      twice.delete(r.list.arr!);
      r.item = value;
      this.strategy.resetRow(r);
    } else {
      const parent = (p.tail.length === 1
        ? (p.depth === 0 ? this.target : row!.item)
        : this.readUntracked(p.parent!, row)) as any;
      if (parent == null) raise(M.ParentNotObject, [p.path, parent]);
      parent[p.last] = value;
    }
    this.syncListsUnder(p, row);
    if (row) this.mirror(row, p, old, value);
    if (p.depth === 0) this.rekeyEqUnder(p, old, value);
    this.landed(p, row, old, value, true, element);
  }

  /** The lists over `l`'s array now (`l` among them), none of a removed row. */
  private sharing(l: StateList): StateList[] {
    return (this.listsByArray.get(l.arr!) ?? []).filter((m) => m.arr === l.arr && (m.parentRow === null || m.parentRow.alive));
  }

  /**
   * A write into row `row` of a list whose array another list has too (`for: shown` over a getter
   * returning `todos`, `for: groups.0.items`): the other list's row at the same position shows it.
   *
   * A write into the row's object (not the element) reaches it wherever else it is (F26, `get
   * shown()` filtering `todos`). From the array holding it (the list's own, or one its getter read
   * at a data path), the write goes to the getters that read that array and returned one holding the
   * object (a filter, a sort, a slice: evaluated again), on down their dependents, and to the rows
   * holding the object in the lists over those arrays. A getter whose array does not hold the object
   * is not reached: it read the array, not the object (the dependency boundary).
   */
  private mirror(row: StateRow, p: Pattern, old: unknown, value: unknown, direct = true): void {
    const l = row.list;
    const suffix = p.path.slice(l.pattern.path.length + 2);
    // a write into the row's object, which its array holds at another position too (F26): those rows show it
    const dup = suffix !== "" && holdsTwice(l.arr!);
    // another list has its array, or it is over a getter or a getter reads it: its object may be in
    // another array too. A plain list pays these checks only
    if (!dup && !l.shared && !l.pattern.getter && !l.pattern.dependents.length) return;
    const o = row.item;
    const land = (m: StateList, r: StateRow | undefined): void => {
      if (!r || r === row) return;
      const mp = this.pattern(`${m.pattern.path}.*${suffix}`, true);
      if (suffix === "") {
        r.item = value;
        this.strategy.resetRow(r);
      }
      if (direct) this.syncListsUnder(mp, r);
      else this.touched(mp, r);
      this.landed(mp, r, old, value, direct);
    };
    for (const m of this.sharing(l)) {
      land(m, m.rows[row.index]);
      if (dup) for (const r of m.rows) if (r.item === o && r.index !== row.index) land(m, r);
    }
    if (suffix === "") return;
    // (a leaf write: the row's item is an object. The lists over its own array were reached above)
    const seen = new Set<unknown>([l.arr]);
    const has = (a: unknown): a is unknown[] => Array.isArray(a) && a.includes(o);
    const down = (arr: unknown, deps: Pattern[]): void => {
      if (!seen.has(arr) && seen.add(arr)) for (const m of this.listsByArray.get(arr as unknown[]) ?? []) for (const r of m.rows) if (r.item === o) land(m, r);
      // each getter once (a cycle across evaluations ends). One passing the array on (`get shown()
      // { return this.todos }`) is not evaluated again: the lists over it were reached already. One
      // reached before (earlier in the batch, or just now through a getter it reads) is evaluated again
      // in the drain, its list synced then: the rows it keeps are those its list shows now
      for (const g of deps) {
        let v = g.rootValue;
        const stale = v === DIRTY;
        if (stale) v = this.rootLists.get(g)?.arr;
        if ((stale || has(v)) && !seen.has(g.dependents) && seen.add(g.dependents)) {
          if (!stale && v !== arr) this.strategy.invalidate(this, g, null);
          down(v, g.dependents);
        }
      }
    };
    const up = (g: Pattern): void => {
      for (const s of g.sources) {
        if (seen.has(s) || !seen.add(s)) continue;
        if (s.getter) up(s);
        else if (!s.underGetter) {
          const a = this.readData(s, null);
          if (has(a)) down(a, s.dependents);
        }
      }
    };
    if (l.pattern.getter) up(l.pattern);
    else down(l.arr!, l.pattern.dependents);
  }

  /** `$postUpdate` at (p, row): what is there changed in place, and it lands as a write without its values. */
  private posted(p: Pattern, row: StateRow | null): void {
    // changed in place: an element is what its array holds now
    if (p.last === WILDCARD && row) {
      row.item = row.list.arr![row.index];
      twice.delete(row.list.arr!);
      this.strategy.resetRow(row);
    }
    this.touched(p, row);
    if (row) this.mirror(row, p, undefined, row.item, false);
    // the value before is not known: the `$eq` / `$eqIndex` occurrences under every key change
    if (p.depth === 0) this.rekeyEqUnder(p, undefined, undefined, true);
    this.landed(p, row, undefined, undefined, false);
  }

  /**
   * `$postUpdate`: what is at `p` changed in place. Its lists are synced as a write syncs them, and
   * their rows (and the rows of the lists over the same arrays) show it again: a write reaches a
   * row's bindings through the row it replaced, an in-place change through none.
   */
  private touched(p: Pattern, row: StateRow | null): void {
    this.forListsUnder(p, row, (l) => {
      this.sync(l);
      for (const m of l.shared ? this.sharing(l) : [l]) {
        const e = this.pattern(`${m.pattern.path}.*`);
        for (const r of m.rows) {
          this.enqueueBound(e, r);
          this.touched(e, r);
        }
      }
    });
  }

  private syncListsUnder(p: Pattern, row: StateRow | null): void {
    const ls = row ? row.children : this.rootLists;
    if (ls) for (const l of ls.values()) if (l.pattern.isUnder(p)) this.sync(l);
  }

  /** The lists of `row` (the root lists at null) whose pattern is `p` or under it. */
  private forListsUnder(p: Pattern, row: StateRow | null, fn: (l: StateList) => void): void {
    const ls = row ? row.children : this.rootLists;
    if (ls) for (const l of ls.values()) if (l.pattern.isUnder(p)) fn(l);
  }

  /**
   * `$eqIndex(source, level)` compares the index of the row at `level`: when `source` changes, the
   * getter's occurrences under the rows at that level with the old or the new index change (`all`:
   * under every row).
   */
  private rekeyEqIndex(source: Pattern, before: unknown, after: unknown, all?: boolean): void {
    for (const { getter, level } of source.eqIndexWatchers!) {
      this.forAllLists(getter.lists[level]!, (l) => {
        for (const k of all ? l.rows.keys() : [before, after]) {
          const r = typeof k === "number" ? l.rows[k] : undefined;
          if (r) this.invalidateUnder(getter, r);
        }
      });
    }
  }

  /** Invalidates getter `g`'s occurrences at or under `row` (row.depth <= g.depth). */
  private invalidateUnder(g: Pattern, row: StateRow): void {
    if (row.list.depth === g.depth) this.strategy.invalidate(this, g, row);
    else this.forRowsUnder(row, g, (r) => this.strategy.invalidate(this, g, r));
  }

  /** A write landed at (p, row): the add-ons hear of it, then its dependents. */
  private landed(p: Pattern, row: StateRow | null, old: unknown, value: unknown, direct: boolean, element?: boolean): void {
    hooks.written?.(this, p, row, old, value, direct, element);
    this.changed(p, row);
  }

  changed(p: Pattern, row: StateRow | null): void {
    this.strategy.onWrite(this, p, row);
    this.schedule();
  }

  // ---------------------------------------------------------------- re-set

  /**
   * `setInitialState` on an initialized element: the state is replaced whole and every
   * binding is re-applied to it before this returns. Not a write: no `$renderedCallback`.
   * Everything learned from the old state goes (accessors, dependencies, caches, `$eq`
   * keys); rows are kept where their list's array is the same instance.
   */
  reset(target: Record<string, any>): void {
    const old = this.target;
    // a key the old state had (or an earlier re-set dropped) and this one lacks is empty (B8), as a
    // missing path under a key is — not a key never declared, which fails on read: its bindings, lists
    // and getters read undefined, until it is written. Its accessors too: those on a class state's
    // prototype, which for…in does not list, are the top-level patterns with a getter
    const dropped = this.dropped;
    for (const p of this.patterns.all()) if (!p.parent && p.getter) dropped.add(p.last);
    this.loadTarget(target);
    for (const k in old) if (k[0] !== "$") dropped.add(k);
    for (const k of dropped) if (k in target) dropped.delete(k);
    for (const bs of this.rootBindings.values()) for (const b of bs) this.enqueue(b);
    for (const l of this.rootLists.values()) this.resetList(l);
    this.rendered = null;
    try {
      this.drain();
    } finally {
      this.watchRendered();
    }
    hooks.element?.(this, "reset");
  }

  /** Takes in a state object: at construction, and on a re-set (everything learned from the old one goes). */
  private loadTarget(target: Record<string, any>): void {
    for (const [key, feature] of DECLARATIONS) if (target[key] !== undefined) requireFeature(feature, key);
    // (the 3.x declarations 4.0 removed — $scan, $streams, $updatedCallback — are the diagnostics add-on's)
    const f = target.$features;
    if (f !== undefined) {
      if (!Array.isArray(f)) raise(M.FeaturesNotArray);
      for (const name of f) requireFeature(name, "$features");
    }
    // an options object: null and an array are not one (as for bootstrapState's options)
    const c = target.$behavior === undefined ? {} : target.$behavior;
    if (typeof c !== "object" || !c || Array.isArray(c)) raise(M.OptionInvalid, ["state", "$behavior"]);
    for (const key in c) if (!BEHAVIOR_KEYS.includes(key) || typeof c[key] !== "boolean") raise(M.OptionInvalid, ["$behavior", key]);
    const mustache = c.enableMustache ?? true;
    // a re-set keeps the engine, and what was built by the old options
    if (this.target && mustache !== this.mustache) raise(M.BehaviorChanged);
    // (read before anything is taken in: a malformed declaration leaves a re-set's old state in place)
    const commands = commandNamespace(target, this.commands);
    const events = eventTokens(target, this.deliverFn);
    this.mustache = mustache;
    hooks.declare?.(this, target);
    this.target = target;
    this.slotCount = 0;
    for (const p of this.patterns.all()) p.forget();
    this.rootEqSubs.length = 0;
    this.registerAccessors(target);
    this.commands = commands;
    this.events = events;
  }

  private resetList(l: StateList): void {
    // a list that cannot be read (its getter throws) fails alone: the re-set goes on (and ends with its hook)
    this.trySync(l);
    const element = this.pattern(`${l.pattern.path}.*`);
    for (const row of l.rows) {
      row.cache = null;
      row.eqSubs = null;
      this.enqueueBound(element, row);
      if (row.children) for (const c of row.children.values()) this.resetList(c);
    }
  }

  // ---------------------------------------------------------------- tokens

  /** The loop indexes of `row`, outermost first (`$1`, `$2`, …). */
  indexesOf(row: StateRow | null): number[] {
    const out: number[] = [];
    for (let r = row; r; r = r.list.parentRow) out.unshift(r.index);
    return out;
  }

  /** An element event wired with `eventToken.<prop>: <name>` — the token is resolved at fire time. */
  fireEventToken(name: string, event: Event, row: StateRow | null): void {
    const token = this.events.get(name);
    if (!token) raise(M.EventTokenUndeclared, [name], name, this.events.keys());
    token.emit(event, ...this.indexesOf(row));
  }

  /** The `$command.<name>` token (declared in `$commandTokens`). */
  command(name: string): Token {
    const token = this.commands[name];
    if (!token) raise(M.CommandTokenUndeclared, [name], name, Object.keys(this.commands));
    return token;
  }

  // ---------------------------------------------------------------- methods

  invoke(name: string, event: Event, row: StateRow | null): unknown {
    // a dotted name is a path (a volume method lives under its mount path)
    const fn = name.includes(".") ? this.readUntracked(this.pattern(name), null) : this.target[name];
    if (typeof fn !== "function") raise(M.NotAMethod, [name]);
    return this.callAt(fn, row, [event, ...this.indexesOf(row)]);
  }

  /** Calls `fn` on the proxy with the evaluation context at `row`. */
  private callAt(fn: (...args: any[]) => unknown, row: StateRow | null, args: unknown[]): unknown {
    const prev = this.ctx;
    this.ctx = row;
    try {
      return fn.apply(this.proxy, args);
    } finally {
      this.ctx = prev;
    }
  }

  // ---------------------------------------------------------------- change walk

  /** Queues the bindings on `p` (and patterns under it) in the scope of `row`. */
  enqueueBound(p: Pattern, row: StateRow | null): void {
    // a list over a getter (or under one) is re-synced in the drain: a data write syncs its
    // lists right away, but a getter's value is only known when it is read again
    if (p.getter) {
      const ls = row ? row.children : this.rootLists;
      if (ls) {
        for (const l of ls.values()) {
          if (!l.stale && l.pattern.isUnder(p)) {
            l.stale = true;
            this.staleLists.push(l);
          }
        }
      }
    }
    if (!row) {
      this.forSubtree(p, (q) => {
        const bs = this.rootBindings.get(q);
        if (bs) for (const b of bs) this.enqueue(b);
      });
      return;
    }
    const bs = row.bindings;
    if (bs) for (let i = 0; i < bs.length; i++) if (bs[i].pattern.isUnder(p)) this.enqueue(bs[i]);
    // slot bindings of the row's renderings
    const view = row.view;
    if (view && view.slots) view.enqueueSlots(this, p);
    const extra = row.list.extra;
    if (extra) {
      for (const fv of extra) {
        const rv = fv.map!.get(row);
        if (rv && rv.slots) rv.enqueueSlots(this, p);
      }
    }
  }

  /** Reaches every getter occurrence that read `p` (or a pattern under it) at `row`. */
  walkDependents(p: Pattern, row: StateRow | null, visit: Visit): void {
    this.forSubtree(p, (q) => {
      const deps = q.dependents;
      for (let i = 0; i < deps.length; i++) {
        const g = deps[i];
        if (g.depth === 0) this.visitGetter(g, null, visit);
        else if (!row || q.depth === 0 || g.lists[1] !== q.lists[1] || (g.crossSources && g.crossSources.has(q))) {
          this.forAllRows(g.lists[g.depth]!, (r) => this.visitGetter(g, r, visit));
        } else if (g.depth <= q.depth) {
          const r = rowAt(row, g.depth);
          if (r) this.visitGetter(g, r, visit);
        } else this.forRowsUnder(row, g, (r) => this.visitGetter(g, r, visit));
      }
    });
  }

  visitGetter(g: Pattern, row: StateRow | null, visit: Visit): void {
    if (!visit(g, row)) return;
    hooks.getterReached?.(this, g, row);
    this.enqueueBound(g, row);
    this.walkDependents(g, row, visit);
  }

  forSubtree(p: Pattern, fn: (q: Pattern) => void): void {
    fn(p);
    const c = p.children;
    for (let i = 0; i < c.length; i++) this.forSubtree(c[i], fn);
  }

  /** Every row of every list instance of list pattern `listP`. */
  forAllRows(listP: Pattern, fn: (row: StateRow) => void): void {
    this.forAllLists(listP, (l) => {
      for (const r of l.rows) fn(r);
    });
  }

  /** Every list instance of list pattern `listP`. */
  private forAllLists(listP: Pattern, fn: (l: StateList) => void): void {
    if (listP.depth === 0) {
      const l = this.rootLists.get(listP);
      if (l) fn(l);
      return;
    }
    this.forAllRows(listP.lists[listP.depth]!, (parent) => {
      const l = parent.children?.get(listP);
      if (l) fn(l);
    });
  }

  /** Rows at g.depth at or under `row` (row.depth <= g.depth). */
  forRowsUnder(row: StateRow, g: Pattern, fn: (row: StateRow) => void): void {
    if (row.list.depth === g.depth) return fn(row);
    const l = row.children?.get(g.lists[row.list.depth + 1]!);
    if (l) for (const r of l.rows) this.forRowsUnder(r, g, fn);
  }

  // ---------------------------------------------------------------- bindings & drain

  /** Registers a binding where a change of its location finds it: its row, or the root table. */
  register(b: Binding): void {
    const row = b.row;
    if (row) {
      (row.bindings ?? (row.bindings = [])).push(b);
      return;
    }
    upsert(this.rootBindings, b.pattern, newSet<Binding>).add(b);
  }

  unregister(b: Binding): void {
    const row = b.row;
    if (!row) {
      this.rootBindings.get(b.pattern)?.delete(b);
      return;
    }
    // a row that left its list takes its registrations with it
    const bs = row.bindings;
    if (row.alive && bs) bs.splice(bs.indexOf(b) >>> 0, 1);
  }

  enqueue(b: Binding): void {
    if (b.queued) return;
    b.queued = true;
    this.queue.push(b);
    this.schedule();
  }

  /**
   * 5.0: what the update has for `el`, applied before a command calls it: the queued bindings of the element, of what is in it
   * and of what it is in, in a pass's order (inputs before `radio:` / `checkbox:` / `trigger`). Up to 4.x the command ran before
   * them all: `this.payload = entry; this.$command.post.emit()` sent the payload before. Not the `if` conditions and the lists:
   * what they render is the drain's, and a page's view transition's. The bindings stay queued — the drain finds them applied, and
   * applies again, and reports, one that failed here: an update may close the branch it is in, and not need it.
   */
  applyFor(el: Node): void {
    for (const trailing of [false, true]) {
      for (const b of this.queue) {
        if (!b.chain && last(b) === trailing && (el.contains(b.node) || b.node.contains(el))) {
          const was = b.value;
          try {
            b.apply();
          } catch {
            b.value = was;
          }
        }
      }
    }
  }

  /** Attaches what `later` holds: the end of a mount and of a drain's pass, when what they built is in the page. */
  connect(): void {
    for (const f of this.later.splice(0)) f();
  }

  schedule(): void {
    // (a drain's own writes are its next pass: a drain queued for them would find nothing, and — written by no one — end the
    // render chain the loop guard counts. 5.0's inputs after the connection (connect) write a row's seeds after its elements
    // queued their first events, and the empty drain ran before those: an update loop of rows went on uncounted (#353)
    if (this.scheduled || this.draining) return;
    this.scheduled = true;
    queueMicrotask(this.drainFn);
  }

  /** Drops the queued work of a cut update loop: what it would have shown waits for the next change. */
  private dropWork(): void {
    for (const b of this.queue) b.queued = false;
    for (const l of this.dirtyLists) l.queued = false;
    for (const l of this.staleLists) l.stale = false;
    this.queue = [];
    this.dirtyLists = [];
    this.staleLists = [];
    this.strategy.dropped(this);
  }

  /**
   * Cuts an update loop past `max` (`id`: its message): reported with the paths its queued work
   * would have rendered (the console, and DevTools as `state:render-chain-limit`), then dropped.
   */
  private cutLoop(id: M, max: number): void {
    const paths = [...new Set([...this.queue, ...this.dirtyLists, ...this.staleLists].map((x) => x.pattern.path))];
    report(paths, `[@wcstack/state] ${text(id)}`);
    hooks.noticed?.(this, { "type": "state:render-chain-limit", "maxDepth": max, "paths": paths });
    this.dropWork();
  }

  drain(): void {
    this.scheduled = false;
    // a drain only rendering fed (no write from code since the last) continues a chain: the carried
    // one of a deferred apply, or the task's
    const carried = this.carried;
    this.carried = 0;
    let chain = 0;
    if (!this.fedBack || this.codeWrote) this.unchainFn();
    else if (carried > 0) chain = carried;
    else if ((chain = ++this.chain) === 1) setTimeout(this.unchainFn, 0);
    this.fedBack = this.codeWrote = false;
    if (chain > MAX_RENDER_CHAIN) {
      if (chain === MAX_RENDER_CHAIN + 1) this.cutLoop(M.RenderChain, MAX_RENDER_CHAIN);
      else this.dropWork();
      return;
    }
    this.draining = true;
    try {
      for (let pass = 0; this.queue.length > 0 || this.dirtyLists.length > 0 || this.staleLists.length > 0; pass++) {
        if (pass >= MAX_DRAIN_PASSES) {
          // (once a chain: a reaction that starts the same loop again in each drain is not reported again)
          if (this.unsettled) this.dropWork();
          else this.cutLoop(M.DrainNotSettled, MAX_DRAIN_PASSES);
          this.unsettled = true;
          break;
        }
        const stale = this.staleLists;
        if (stale.length > 0) {
          this.staleLists = [];
          for (const l of stale) {
            l.stale = false;
            this.trySync(l);
          }
        }
        const lists = this.dirtyLists;
        const q = this.queue;
        this.dirtyLists = [];
        this.queue = [];
        // a pass that changes structure — a list's rows, an `if` branch — goes to the page's
        // view-transition arbiter, if any (transition-runner protocol); one that only updates
        // values is applied right here, as with no arbiter (a value change is CSS transitions'
        // job, and a transition per keystroke left the page unclickable — docs/seam-apps.md,
        // router-admin). Queued entries stay marked until applied, so a write meanwhile folds
        // into them
        let ran = false;
        const apply = (): void => {
          ran = true;
          // list views first (they build rows), then bindings
          for (const l of lists) {
            l.queued = false;
            for (const v of [l.view, ...(l.extra ?? [])]) {
              if (!v || !v.alive) continue;
              // a row that fails to build (a binding refused as it is attached) fails this view
              // alone: the rest of the pass is still applied (nothing stays queued)
              try {
                v.update();
              } catch (error) {
                this.failAt(error, l.pattern.path, v.anchor, "for");
              }
            }
          }
          // `if` / `elseif` conditions first: a branch one closes takes its bindings with it, so
          // they are not applied with the value that closes it (a condition over a getter is
          // queued after the bindings on the path it reads — docs/seam-apps.md, router-auth).
          for (let k = 0; k < 2; k++) {
            for (let i = 0; i < q.length; i++) {
              const b = q[i];
              // applied since it was queued (a row slot, when its row was built)
              if (!b.queued || (b.chain === null) === (k === 0)) continue;
              // 5.0: an element's `radio:` / `checkbox:` / `trigger` waits for the element's own bindings queued after
              // it in this pass (view.ts isLast, repeated — K_RADIO 9, K_CHECKBOX 10: importing view.ts here reorders
              // the bundle, +151 B gzip measured). Another element's keep the order written (timing contract §4.4: a
              // logout's trigger, written before the session is cleared, still sends the header of its child)
              if (last(b)) {
                // (the last of them: b goes right after it)
                let j = q.length;
                while (--j > i && !(q[j].queued && q[j].node === b.node && !last(q[j])));
                if (j > i) {
                  q.splice(j + 1, 0, b);
                  q.splice(i--, 1);
                  continue;
                }
              }
              b.queued = false;
              if (!b.owner || b.owner.alive) this.applyBinding(b);
            }
          }
          this.connect();
          // applied later by the arbiter, outside any drain: report its failures now. What that
          // apply and the `$watch` after it write (a write-back, `$renderedCallback`, a copied list)
          // is drained here, the next of this drain's chain, and applied in the same transition — a
          // frame of its own showed the loading line gone over the old rows (router-admin)
          if (!this.draining) {
            this.report();
            if (--this.held === 0) this.settled();
            if (this.scheduled) {
              this.carried = chain + 1;
              this.inApply++;
              try {
                while (this.scheduled) this.drain();
              } finally {
                this.inApply--;
              }
            }
          }
        };
        const pending = (lists.length > 0 || q.some((b) => b.chain !== null)) && this.inApply === 0 ? runTransition("state", apply) : apply();
        if (!ran) this.held++;
        if (pending !== undefined) pending.then(undefined, report);
      }
    } finally {
      this.draining = false;
    }
    // (writes made while applying are this drain's own passes)
    this.fedBack = this.codeWrote = false;
    this.report();
    if (this.held === 0) this.settled();
    // (as is the one a carried drain's reactions start)
    if (carried > 0 && this.scheduled) this.carried = chain + 1;
  }

  /** What follows a drain once its page is applied (`held`): `$watch`, the diagnostics, the sweep. */
  private settled(): void {
    hooks.drained?.(this);
    this.sweep();
  }

  // ---------------------------------------------------------------- apply, hooks, reports

  /** A binding that failed to apply: reported after the drain. */
  fail(error: unknown, b: Binding): void {
    this.errors.push([error, b]);
  }

  /**
   * A failure of what has no Binding object, reported like a binding's: a list that failed to sync
   * or render (its `for`), a binding refused as it was attached in a row.
   */
  failAt(error: unknown, path: string, node: Node | null, type: string): void {
    this.fail(error, { pattern: { path }, node, typeName: () => type } as unknown as Binding);
  }

  applyBinding(b: Binding): void {
    try {
      b.apply();
    } catch (error) {
      this.errors.push([error, b]);
      return;
    }
    if (this.rendered) this.noteRendered(b.pattern, b.row);
  }

  /** Records an applied binding for `$renderedCallback`. */
  noteRendered(p: Pattern, row: StateRow | null): void {
    const list = upsert(this.rendered!, p.path, newArray<number[]>);
    if (row) list.push(this.indexesOf(row));
  }

  /** Starts collecting applied paths when the state declares `$renderedCallback`. */
  watchRendered(): void {
    this.rendered = typeof this.target.$renderedCallback === "function" ? new Map() : null;
  }

  /** `$renderedCallback` for the paths applied since the last report, then binding failures. */
  report(): void {
    const rendered = this.rendered;
    if (rendered && rendered.size > 0) {
      this.rendered = new Map();
      const paths = [...rendered.keys()];
      const indexes: Record<string, number[][]> = {};
      for (const [p, l] of rendered) if (l.length > 0) indexes[p] = l;
      this.feeding++;
      let r: any;
      try {
        r = this.callHook("$renderedCallback", [paths, indexes]);
      } catch (e) {
        report(e);
      }
      if (isThenable(r)) {
        r.then(this.renderedFn, (e: unknown) => {
          this.renderedFn();
          report(e);
        });
      } else {
        this.feeding--;
      }
    }
    if (this.errors.length === 0) return;
    const errors = this.errors;
    this.errors = [];
    const hook = this.target.$errorCallback;
    for (const [error, binding] of errors) {
      hooks.failed?.(this, error, binding);
      const path = binding.pattern.path;
      const type = binding.typeName();
      // (the binding's member and kind name it as written; the node points at it). 5.0: with $errorCallback too — up to
      // 4.x the callback alone heard it, and a page's error reporter heard nothing
      report(error, `[@wcstack/state] ${text(M.BindingFailed, binding.name ? [type, path, binding.name, binding.kind] : [type, path])}`, binding.node);
      if (typeof hook === "function") {
        // quoted keys: the author reads them (mangle.mjs shortens the unquoted ones)
        try {
          const r = this.callHook("$errorCallback", [error, { "path": path, "bindingType": type, "node": binding.node }]) as any;
          if (isThenable(r)) r.then(undefined, report);
        } catch (e) {
          report(e);
        }
      }
    }
  }

  /** Runs a lifecycle hook with the writable proxy; returns its result (awaited by the caller or not). */
  callHook(name: string, args: unknown[] = []): unknown {
    const fn = this.target[name];
    return typeof fn === "function" ? this.callAt(fn, null, args) : undefined;
  }

  // ---------------------------------------------------------------- $getAll / $setAll / $resolve

  /** Calls fn for every row at p.depth that matches `indexes` (a prefix over p's wildcards). */
  private forMatches(p: Pattern, indexes: readonly number[], fn: (row: StateRow | null, idx: number[]) => void): void {
    if (p.depth === 0) {
      fn(null, []);
      return;
    }
    const idx: number[] = [];
    const walk = (k: number, parent: StateRow | null): void => {
      const lp = p.lists[k]!;
      // the list itself is read too: a getter over $getAll sees the first row of an empty list
      this.read(lp, parent);
      const list = this.childList(parent, lp);
      const visit = (r: StateRow): void => {
        idx.push(r.index);
        if (k === p.depth) fn(r, idx);
        else walk(k + 1, r);
        idx.pop();
      };
      for (const r of k - 1 < indexes.length ? [list.rows[indexes[k - 1]]] : list.rows) if (r) visit(r);
    };
    walk(1, null);
  }

  private getAll(path: string, indexes?: number[]): unknown[] {
    // (a relative path: under the context row, `.lines.*.amount` in a getter of `orders.*`)
    const p = this.pattern((path = expandPath(path, this.ctx?.list.pattern)), true);
    if (indexes) this.checkArity("$getAll", path, p, indexes, false);
    // by default the loop context, on the wildcard levels the path shares with it
    let idx = indexes;
    if (!idx) {
      idx = [];
      const ctx = this.ctx;
      if (ctx && p.depth > 0) {
        for (let k = 1; k <= p.depth; k++) {
          const r = ctxRow(ctx, p, k);
          if (!r) break;
          idx.push(r.index);
        }
        if (idx.length === 0) raise(M.GetAllNoCommonLevel, [path]);
      }
    }
    const out: unknown[] = [];
    this.forMatches(p, idx, (row) => out.push(this.read(p, row)));
    return out;
  }

  private setAll(path: string, indexes: number[], value: unknown, options?: { spread?: boolean }): number {
    if (!Array.isArray(indexes)) raise(M.SetAllNeedsIndexes, [path]);
    this.refuseWrite(path);
    const p = this.pattern(path, true);
    this.checkArity("$setAll", path, p, indexes, false);
    const targets: [StateRow | null, number[]][] = [];
    this.forMatches(p, indexes, (row, idx) => targets.push([row, idx.slice()]));
    const spread = options?.spread === true;
    if (spread && (!Array.isArray(value) || value.length !== targets.length)) {
      raise(M.SetAllSpreadLength, [path, targets.length]);
    }
    let written = 0;
    for (let i = 0; i < targets.length; i++) {
      const [row, idx] = targets[i];
      // a mapper runs at the row it writes (4.16): `this.$1`, `this["items.*.x"]` are that row's, not the caller's
      const v = typeof value === "function"
        ? this.callAt(value as (cur: unknown, ...i: number[]) => unknown, row, [this.readUntracked(p, row), ...idx])
        : spread ? (value as unknown[])[i] : value;
      if (v === undefined) continue;
      this.write(p, row, v);
      written++;
    }
    return written;
  }

  /** `$resolve` takes exactly one index per `*`; `$getAll` / `$setAll` at most one (fewer expands the rest). */
  private checkArity(api: string, path: string, p: Pattern, indexes: readonly number[], exact: boolean): void {
    const n = indexes.length;
    if (n > p.depth || (exact && n < p.depth)) {
      raise(exact ? M.IndexArityExact : M.IndexArityAtMost, [api, path, p.depth, n]);
    }
  }
}
