/**
 * The list-keys add-on (@wcstack/state/features/list-keys): `$listKeys` — identity for refetched
 * rows (README "$listKeys"). Assigning an array to a declared list path keeps the row objects whose
 * key matches and writes into them only the fields that changed (a dropped field is cleared with
 * null); the stored array is rebuilt from the kept objects, so rows, their DOM and focus survive a
 * refresh, and a refresh that changes nothing does nothing.
 *
 * It also serves `$subsets` and `$indexOf` (README "$subsets"), which find the rows of another list by these keys.
 */
import { expandPath, type Engine } from "../engine";
import { parsePath, type Pattern } from "../pattern";
import type { StateList, StateRow } from "../list";
import { chain, first, handled, hooks, known, type Feature } from "../hooks";
import { raiseError } from "../parser/raiseError";

type KeyOf = (row: Record<string, unknown>) => unknown;

/** By state object: a re-set refused after the declaration (recursion) leaves the old state's keys in force. */
const keysByTarget = new WeakMap<object, Map<Pattern, KeyOf>>();
/** The merged array is being written: the write goes through as a plain one. */
let merging = false;
const PROTO = "__proto__";
/** A field name that is one path segment (no `.` / `*`, not an index, not a `$` name, not `prototype`: a path refuses it). */
const SEGMENT = /^(?!prototype$)[^\d.*$][^.*]*$/;

/** A getter of the state (own or inherited) under `name`. */
function isGetter(target: object, name: string): boolean {
  for (let o: object | null = target; o !== null && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    const d = Object.getOwnPropertyDescriptor(o, name);
    if (d !== undefined) return d.get !== undefined;
  }
  return false;
}

/** `$subsets` as pairs: a list, and the lists that are subsets of it. */
function subsetsOf(decl: unknown): [string, string[]][] {
  if (decl === undefined) return [];
  const pairs = Object(decl) === decl && !Array.isArray(decl) ? Object.entries(decl as object) : null;
  if (!pairs || !pairs.every(([, subs]) => Array.isArray(subs) && subs.every((x) => typeof x === "string"))) {
    raiseError('$subsets must be an object mapping a list path to an array of list paths: { items: ["filtered"] }.');
  }
  return pairs;
}

/** The keys `target` declares; a volume's (`state`, mounted `at`) beside what is declared already. */
function declare(engine: Engine, target: Record<string, any>, state = target, at = ""): void {
  const decl = state.$listKeys;
  // (read before the keys: a subset's key may name a getter)
  const subsets = subsetsOf(state.$subsets);
  const named = new Set(subsets.flatMap(([, subs]) => subs));
  const keys = at ? keysByTarget.get(target)! : new Map<Pattern, KeyOf>();
  if (decl !== undefined) {
    if (decl === null || typeof decl !== "object") raiseError("$listKeys must be an object mapping list paths to a key field or function.");
    for (const path of Object.keys(decl)) {
      const key = decl[path];
      const name = typeof key === "string";
      if (!name && typeof key !== "function") raiseError(`$listKeys "${path}" must be a field name or a function.`);
      keys.set(engine.pattern(at + path), name ? (row) => row[key] : key);
      // a getter's list is never assigned: the declaration would do nothing (docs/seam-apps.md, counter-assist)
      if (isGetter(state, path) && !named.has(path)) console.warn(`[@wcstack/state] [wcs/list-keys-getter] $listKeys "${path}" names a getter, whose list is never assigned: the declaration does nothing. Name the path it reads, where the list is assigned.`);
    }
  }
  if (subsets.length > 0) declareSubsets(engine, target, subsets, keys, at);
  keysByTarget.set(target, keys);
}

function isPlain(v: unknown): v is Record<string, unknown> {
  if (v === null || typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function keyed(path: string, rows: readonly unknown[], keyOf: KeyOf): Map<unknown, Record<string, unknown>> {
  const out = new Map<unknown, Record<string, unknown>>();
  for (const r of rows) {
    if (!isPlain(r)) raiseError(`$listKeys "${path}": rows must be plain objects.`);
    const k = keyOf(r);
    if (k === undefined || k === null) raiseError(`$listKeys "${path}": a row has no key.`);
    if (out.has(k)) raiseError(`$listKeys "${path}": duplicate key ${JSON.stringify(k)}.`);
    out.set(k, r);
  }
  return out;
}

function beforeWrite(engine: Engine, p: Pattern, row: StateRow | null, value: unknown): boolean {
  if (merging || !Array.isArray(value)) return false;
  const keyOf = keysByTarget.get(engine.target)?.get(p);
  if (keyOf === undefined) return false;
  const old = engine.readData(p, row);
  if (!Array.isArray(old) || old === value) return false;
  const before = keyed(p.path, old, keyOf);
  keyed(p.path, value, keyOf);
  // the stored array: the kept objects where keys match, the new ones elsewhere
  const merged: unknown[] = [];
  const updates: [number, Record<string, unknown>, Record<string, unknown>][] = [];
  let same = old.length === value.length;
  for (let i = 0; i < value.length; i++) {
    const next = value[i] as Record<string, unknown>;
    const kept = before.get(keyOf(next));
    merged.push(kept ?? next);
    if (kept !== undefined) updates.push([i, kept, next]);
    if (merged[i] !== old[i]) same = false;
  }
  const changes: [number, string, unknown][] = [];
  for (const [i, kept, next] of updates) {
    for (const f of Object.keys(next)) if (!Object.is(kept[f], next[f])) changes.push([i, f, next[f]]);
    for (const f of Object.keys(kept)) if (!(f in next) && kept[f] !== null) changes.push([i, f, null]);
  }
  if (same && changes.length === 0) return true; // a no-op refresh does nothing
  // The list itself is written whenever anything changed — also when only fields did: the author
  // assigned the list, and a getter that reads it (`this.cards.filter(c => c.status === "done")`)
  // is told by that write alone. The rows are the kept objects, so nothing is drawn again for it.
  merging = true;
  try {
    engine.write(p, row, merged);
  } finally {
    merging = false;
  }
  if (changes.length > 0) {
    const list = engine.childList(p.depth === 0 ? null : row, p);
    for (const [i, f, v] of changes) {
      // a field name is the server's. `__proto__` (an own key from JSON) is not a field: copied, it
      // would replace the row's prototype. A name that is not one path segment (`@odata.etag`,
      // `2fa`) or is a row getter's goes into the row as it is, the row told as a whole.
      if (f === PROTO) continue;
      const r = list.rows[i];
      const fp = SEGMENT.test(f) ? engine.pattern(`${p.path}.*.${f}`) : null;
      if (fp?.getter === null) engine.write(fp, r, v);
      else {
        (r.item as Record<string, unknown>)[f] = v;
        engine.write(engine.pattern(`${p.path}.*`), r, r.item, true);
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------- $subsets

/** The rows of a superset by key, as of its rows and a version of the keys. */
interface Index {
  rows: StateRow[];
  version: number;
  byKey: Map<unknown, StateRow>;
}

/**
 * The `$subsets` of a state. The engine resolves a `*` from the row it evaluates at; for a path over another list, this
 * finds that row's counterpart — the row with its key in the list it is a subset of.
 */
class Subsets {
  /** A list → the lists it is a subset of, those of its supersets too. */
  readonly above = new Map<Pattern, Set<Pattern>>();
  private readonly index = new WeakMap<StateList, Index>();
  /** Raised when a write may have changed a key: the indexes are made again. */
  private version = 0;
  /** A row → the rows it was the counterpart of: whom a write there concerns. */
  private readonly readers = new WeakMap<StateRow, Set<StateRow>>();
  /** A pattern read at a counterpart → the row getters that read it there. */
  private readonly deps = new Map<Pattern, Set<Pattern>>();
  /** The row getters that looked for a counterpart, found or not: a changed key may give them another. */
  private readonly askers = new Set<Pattern>();
  /** A subset's row → the key it was looked up with, per source. */
  private readonly sought = new WeakMap<StateRow, Map<Pattern, unknown>>();
  /** The pairs of lists a missing row was reported for. */
  private readonly told = new Set<string>();

  constructor(private readonly engine: Engine, readonly keys: ReadonlyMap<Pattern, KeyOf>) {}

  private keyOf(l: Pattern, s: Pattern, row: StateRow): unknown {
    return row.item == null ? undefined : (this.keys.get(l) ?? this.keys.get(s)!)(row.item as Record<string, unknown>);
  }

  /** The row of the list pattern `s` with the key of `r`, when its list is a subset of it. */
  private counterpart(r: StateRow, s: Pattern): StateRow | null {
    const l = r.list;
    if (l.pattern === s) return r;
    const above = this.above.get(l.pattern);
    if (above?.has(s)) {
      const parent = s.depth ? this.at(l.parentRow, s.lists[s.depth]!) : null;
      const key = this.keyOf(l.pattern, s, r);
      let sought = this.sought.get(r);
      if (!sought) this.sought.set(r, (sought = new Map()));
      sought.set(s, key);
      const asker = (this.engine as any).top?.getter;
      if (asker) this.askers.add(asker);
      // (a nested source, and no row around `r` that says which of its lists: not there either)
      const found = s.depth && !parent ? undefined : this.byKey(this.engine.childList(parent, s)).get(key);
      if (!found) this.missing(r, s, key);
      return found ?? null;
    }
    // a list in the row (`filtered.*.tags`, over `items.*.tags`): the same array, so the same position
    const up = l.parentRow;
    const ps = s.lists[s.depth];
    if (!up || !ps || l.pattern.path.slice(up.list.pattern.path.length) !== s.path.slice(ps.path.length)) return null;
    const parent = this.counterpart(up, ps);
    const same = parent && this.engine.childList(parent, s);
    return same && same.arr === l.arr ? same.rows[r.index] : null;
  }

  /** The row of `s` at `ctx`: the context row's or that of the nearest row around it. */
  private at(ctx: StateRow | null, s: Pattern): StateRow | null {
    for (let r = ctx; r; r = r.list.parentRow) {
      const c = this.counterpart(r, s);
      if (c) return c;
    }
    return null;
  }

  /** The row `p` is resolved from at `ctx`: `ctx`, or the counterpart for the deepest list of `p` that has one. */
  context(p: Pattern, ctx: StateRow): StateRow {
    for (let k = p.depth; k > 0; k--) {
      const c = this.at(ctx, p.lists[k]!);
      if (!c) continue;
      for (let r: StateRow | null = ctx; r; r = r.list.parentRow) if (r === c) return ctx;
      let set = this.readers.get(c);
      if (!set) this.readers.set(c, (set = new Set()));
      set.add(ctx);
      return c;
    }
    return ctx;
  }

  private byKey(l: StateList): Map<unknown, StateRow> {
    let x = this.index.get(l);
    if (!x || x.rows !== l.rows || x.version !== this.version) {
      const s = l.pattern;
      const byKey = new Map<unknown, StateRow>();
      for (const r of l.rows) {
        const k = this.keyOf(s, s, r);
        if (k == null) raiseError(`$subsets "${s.path}": a row has no key.`);
        if (byKey.has(k)) raiseError(`$subsets "${s.path}": duplicate key ${JSON.stringify(k)}.`);
        byKey.set(k, r);
      }
      this.index.set(l, (x = { rows: l.rows, version: this.version, byKey }));
    }
    return x.byKey;
  }

  /** Not a subset after all: said once. Not for a row that left, nor while the list waits to be read again. */
  private missing(r: StateRow, s: Pattern, key: unknown): void {
    for (let x: StateRow | null = r; x; x = x.list.parentRow) if (!x.alive || x.list.stale) return;
    const sub = r.list.pattern.path;
    const pair = `${sub} ${s.path}`;
    if (this.told.has(pair)) return;
    this.told.add(pair);
    console.warn(`[@wcstack/state] [wcs/subset-row-missing] "${sub}" is declared a subset of "${s.path}" ($subsets), and its row with the key ${JSON.stringify(key)} is not there: "${s.path}.*" reads undefined at that row, and a write fails.`);
  }

  /** `f` reads `p` at `row`, the counterpart of its row (or under it)? Then it depends on that row alone. */
  tracked(p: Pattern, row: StateRow, f: { getter: Pattern; row: StateRow | null }): boolean {
    for (let r: StateRow | null = row; r; r = r.list.parentRow) {
      if (!this.readers.get(r)?.has(f.row!)) continue;
      p.pinned = true; // (the engine's sweep does not see this dependency)
      let set = this.deps.get(p);
      if (!set) this.deps.set(p, (set = new Set()));
      set.add(f.getter);
      return true;
    }
    return false;
  }

  /** The getter occurrences that read `p`, or a pattern under it, at a counterpart. `row`: where it changed. */
  walk(p: Pattern, row: StateRow | null, visit: (g: Pattern, r: StateRow) => void): void {
    if (this.deps.size === 0) return;
    this.engine.forSubtree(p, (q) => {
      for (const g of this.deps.get(q) ?? []) {
        // more rows than one changed: every occurrence. Else those of the row, or of one around it
        if (!row || row.list.depth < q.depth) this.engine.forAllRows(g.lists[g.depth]!, (r) => visit(g, r));
        else for (let w: StateRow | null = row; w; w = w.list.parentRow) {
          const set = this.readers.get(w);
          if (set) for (const r of set) {
            if (!r.alive) set.delete(r);
            else if (r.list.pattern === g.lists[g.depth]) visit(g, r);
          }
        }
      }
    });
  }

  /** A write landed at (p, row): a key it changed is looked up again, by every getter that found a row by one. */
  landed(p: Pattern, row: StateRow | null): void {
    let changed = false;
    for (const s of this.keys.keys()) {
      // the list or what it is in (in place, maybe: `$postUpdate`) — or a field of one row
      if (s.isUnder(p)) this.version++;
      else if (row && p.lists[p.depth] === s) {
        const x = this.index.get(row.list);
        changed ||= x !== undefined && x.byKey.get(this.keyOf(s, s, row)) !== row;
      }
    }
    // the key of a subset's row
    for (const [s, key] of (row && this.sought.get(row)) ?? []) changed ||= key !== this.keyOf(row!.list.pattern, s, row!);
    if (!changed) return;
    this.version++;
    for (const g of this.askers) this.engine.forAllRows(g.lists[g.depth]!, (r) => this.engine.strategy.invalidate(this.engine, g, r));
  }
}

/** By engine, then by state object: a re-set that is refused leaves the old state's in force. */
const declared = new WeakMap<Engine, WeakMap<object, Subsets>>();

function declareSubsets(engine: Engine, target: object, subsets: [string, string[]][], keys: ReadonlyMap<Pattern, KeyOf>, at: string): void {
  const own = declared.get(engine) ?? ask(engine);
  // (a volume's beside the root's)
  const x = (at && own.get(target)) || new Subsets(engine, keys);
  for (const [path, subs] of subsets) {
    const s = engine.pattern(at + path);
    if (!keys.has(s)) raiseError(`$subsets "${path}" needs $listKeys "${path}": its rows are found by their key.`);
    for (const sub of subs) {
      const l = engine.pattern(at + sub);
      const above = x.above.get(l);
      if (above) above.add(s);
      else x.above.set(l, new Set([s]));
    }
  }
  // a subset of a subset (a Set's iteration reaches what is added to it)
  for (const [l, above] of x.above) {
    for (const s of above) for (const t of x.above.get(s) ?? []) above.add(t);
    if (above.has(l)) raiseError(`$subsets: "${l.path}" is declared a subset of itself.`);
  }
  own.set(target, x);
}

/**
 * Has `engine` ask for counterparts where it resolves a path, tracks a read and walks a change. Put over its methods, on
 * this engine alone: the core has no slot for it (it has no bytes to spare), and a page without `$subsets` pays nothing.
 */
function ask(engine: Engine): WeakMap<object, Subsets> {
  const own = new WeakMap<object, Subsets>();
  declared.set(engine, own);
  const e = engine as any;
  const { resolve, track, walkDependents, getAll, changed } = e;
  const now = (): Subsets | undefined => own.get(engine.target);
  const from = (path: string, ctx: StateRow): StateRow => {
    const p = engine.pattern(parsePath(path).pattern, true);
    return now()?.context(p, ctx) ?? ctx;
  };
  e.resolve = (path: string, ctx: StateRow | null): void => {
    if (ctx && path.includes(".")) {
      // (`.name` is the context row's own: expanded before its counterpart is taken)
      path = expandPath(path, ctx.list.pattern);
      ctx = from(path, ctx);
    }
    resolve.call(engine, path, ctx);
  };
  e.getAll = (path: string, indexes?: number[]): unknown[] => {
    const prev = engine.ctx;
    if (!prev || indexes) return getAll.call(engine, path, indexes);
    path = expandPath(path, prev.list.pattern);
    engine.ctx = from(path, prev);
    try {
      return getAll.call(engine, path);
    } finally {
      engine.ctx = prev;
    }
  };
  e.track = (p: Pattern, row: StateRow | null, f: { getter: Pattern; row: StateRow | null }): void => {
    if (!row || row === f.row || !now()?.tracked(p, row, f)) track.call(engine, p, row, f);
  };
  e.walkDependents = (p: Pattern, row: StateRow | null, visit: any): void => {
    walkDependents.call(engine, p, row, visit);
    now()?.walk(p, row, (g, r) => engine.visitGetter(g, r, visit));
  };
  e.changed = (p: Pattern, row: StateRow | null): void => {
    now()?.landed(p, row);
    changed.call(engine, p, row);
  };
  return own;
}

/**
 * `this.$indexOf("items.*")`: the index in `items` of the row this runs at, itself or its counterpart (the last `*` of a
 * deeper path). It throws where there is none: undefined or -1 handed to `toSpliced(i, 1)` takes out the first or the
 * last row without a word. Read as `items.*.$1` is, so a getter runs again when the row moves.
 */
function indexOf(engine: Engine, path: string): number {
  const full = expandPath(path, engine.ctx?.list.pattern);
  const p = engine.pattern(full, true);
  if (p.last !== "*") raiseError(`$indexOf("${path}"): name a row ("items.*").`);
  const i = engine.proxy[`${full}.$${p.depth}`];
  if (i === undefined) raiseError(`$indexOf("${path}"): no row of "${p.parent!.path}" here (after an await there is none: take the index before it).`);
  return i;
}

export const listKeys: Feature = {
  name: "list-keys",
  hooks,
  install(): void {
    hooks.declare = chain(hooks.declare, declare);
    hooks.volume = chain(hooks.volume, (engine, v, phase) => {
      if (phase === "grafted") declare(engine, engine.target, v.state!, `${v.path}.`);
    });
    hooks.dollar = first(known, hooks.dollar, (engine, key) => (key === "$indexOf" ? (path: string) => indexOf(engine, path) : undefined));
    hooks.beforeWrite = first(handled, hooks.beforeWrite, beforeWrite);
  },
};
export default listKeys;
