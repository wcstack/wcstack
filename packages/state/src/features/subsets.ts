/**
 * `$subsets` (prototype): a list declared as a subset of another reads and writes the other's rows from its own.
 * `this["items.*.name"]` evaluated at a row of `filtered` is the row of `items` with the same key (`$listKeys`).
 *
 * The engine resolves a `*` from the row it evaluates at. Only that is changed, and only on an engine whose state
 * declares `$subsets`: a path over another list takes the counterpart of the context row (`at`), then resolves as ever.
 */
import type { Engine } from "../engine";
import { expandPath } from "../engine";
import { parsePath, type Pattern } from "../pattern";
import type { StateList, StateRow } from "../list";
import { raiseError } from "../parser/raiseError";

type KeyOf = (row: any) => unknown;

interface Index {
  rows: StateRow[];
  version: number;
  byKey: Map<unknown, StateRow>;
}

class Subsets {
  /** A list → the lists it is a subset of, near ones first (transitive). */
  readonly above = new Map<Pattern, Set<Pattern>>();
  private readonly index = new WeakMap<StateList, Index>();
  /** Raised by a write that may change a row's key: the indexes are made again. */
  version = 0;
  /** A row of a superset → the rows that reached it: whom a write there can concern. */
  private readonly readers = new WeakMap<StateRow, Set<StateRow>>();
  /** What was read through a counterpart → the row getters that did. */
  private readonly deps = new Map<Pattern, Set<Pattern>>();

  constructor(private readonly engine: Engine, readonly keys: ReadonlyMap<Pattern, KeyOf>) {}

  /** The counterpart of `r` in the list pattern `s`, or null. */
  private counterpart(r: StateRow, s: Pattern): StateRow | null {
    const l = r.list;
    if (l.pattern === s) return r;
    const up = l.parentRow;
    if (this.above.get(l.pattern)?.has(s)) {
      const parent = s.depth ? this.at(up, s.lists[s.depth]!) : null;
      if (s.depth && !parent) return null;
      const key = (this.keys.get(l.pattern) ?? this.keys.get(s)!)(r.item);
      return this.byKey(this.engine.childList(parent, s), s).get(key) ?? null;
    }
    // a list inside the row (`filtered.*.tags` → `items.*.tags`): the same array, so the same position
    if (up && s.depth) {
      const pp = s.lists[s.depth]!;
      if (l.pattern.path.slice(up.list.pattern.path.length) === s.path.slice(pp.path.length)) {
        const parent = this.counterpart(up, pp);
        const c = parent && this.engine.childList(parent, s);
        if (c && c.arr === l.arr) return c.rows[r.index];
      }
    }
    return null;
  }

  /** The row `*` of the list pattern `s` stands for at `ctx`: of the context row or the nearest one around it. */
  at(ctx: StateRow | null, s: Pattern): StateRow | null {
    for (let r = ctx; r; r = r.list.parentRow) {
      const c = this.counterpart(r, s);
      if (c) return c;
    }
    return null;
  }

  /** The context `p` resolves at: the deepest of its lists that `ctx` has a row (or a counterpart) for. */
  context(p: Pattern, ctx: StateRow): StateRow {
    for (let k = p.depth; k > 0; k--) {
      const c = this.at(ctx, p.lists[k]!);
      if (!c) continue;
      let r: StateRow | null = ctx;
      while (r && r !== c) r = r.list.parentRow;
      if (r) return ctx;
      let set = this.readers.get(c);
      if (!set) this.readers.set(c, (set = new Set()));
      set.add(ctx);
      return c;
    }
    return ctx;
  }

  private byKey(l: StateList, s: Pattern): Map<unknown, StateRow> {
    let x = this.index.get(l);
    if (!x || x.rows !== l.rows || x.version !== this.version) {
      const keyOf = this.keys.get(s)!;
      const byKey = new Map<unknown, StateRow>();
      for (const r of l.rows) {
        const k = keyOf(r.item);
        if (k == null) raiseError(`$subsets "${s.path}": a row has no key.`);
        if (byKey.has(k)) raiseError(`$subsets "${s.path}": duplicate key ${JSON.stringify(k)}.`);
        byKey.set(k, r);
      }
      this.index.set(l, (x = { rows: l.rows, version: this.version, byKey }));
    }
    return x.byKey;
  }

  /** Whether `reader` reached `row` (or a row around it) as its counterpart. */
  reached(row: StateRow, reader: StateRow): boolean {
    for (let r: StateRow | null = row; r; r = r.list.parentRow) if (this.readers.get(r)?.has(reader)) return true;
    return false;
  }

  depend(p: Pattern, g: Pattern): void {
    this.engine.pattern(p.path); // (pinned: the sweep would drop it, it has no dependents of the engine's)
    let set = this.deps.get(p);
    if (!set) this.deps.set(p, (set = new Set()));
    set.add(g);
  }

  walk(p: Pattern, row: StateRow | null, visitGetter: (g: Pattern, r: StateRow) => void): void {
    if (!this.deps.size) return;
    this.engine.forSubtree(p, (q) => {
      for (const g of this.deps.get(q) ?? []) {
        // the rows written are more than one: every occurrence. Else those that reached the row, or one around it
        if (!row || row.list.depth < q.depth) this.engine.forAllRows(g.lists[g.depth]!, (r) => visitGetter(g, r));
        else for (let w: StateRow | null = row; w; w = w.list.parentRow) {
          const set = this.readers.get(w);
          if (set) for (const r of set) {
            if (!r.alive) set.delete(r);
            else if (r.list.pattern === g.lists[g.depth]) visitGetter(g, r);
          }
        }
      }
    });
  }
}

const byEngine = new WeakMap<Engine, Subsets>();

/** Puts the counterpart in the engine's way: only an engine that declares `$subsets` pays for it. */
function wrap(engine: Engine): void {
  const e = engine as any;
  const { resolve, track, walkDependents, getAll, changed } = e;
  const of = (): Subsets => byEngine.get(engine)!;
  e.resolve = function (path: string, ctx: StateRow | null): void {
    if (ctx) {
      path = expandPath(path, ctx.list.pattern);
      const p = engine.pattern(parsePath(path).pattern, true);
      if (p.depth) ctx = of().context(p, ctx);
    }
    resolve.call(engine, path, ctx);
  };
  e.getAll = function (path: string, indexes?: number[]): unknown[] {
    const prev = engine.ctx;
    if (!prev || indexes) return getAll.call(engine, path, indexes);
    path = expandPath(path, prev.list.pattern);
    engine.ctx = of().context(engine.pattern(path, true), prev);
    try {
      return getAll.call(engine, path);
    } finally {
      engine.ctx = prev;
    }
  };
  e.track = function (p: Pattern, row: StateRow | null, f: { getter: Pattern; row: StateRow | null }): void {
    if (row && f.row && row !== f.row && of().reached(row, f.row)) of().depend(p, f.getter);
    else track.call(engine, p, row, f);
  };
  e.walkDependents = function (p: Pattern, row: StateRow | null, visit: any): void {
    walkDependents.call(engine, p, row, visit);
    of().walk(p, row, (g, r) => engine.visitGetter(g, r, visit));
  };
  e.changed = function (p: Pattern, row: StateRow | null): void {
    // an element, or a field right under one, of a keyed list: its key may be another now
    const s = p.depth ? p.lists[p.depth]! : null;
    if (s && of().keys.has(s) && p.tail.length < 2) {
      const was = of();
      const before = was.version;
      if (keyChanged(was, s, row!)) was.version = before + 1;
    }
    changed.call(engine, p, row);
  };
}

/** The row's key is not the one it was indexed under. */
function keyChanged(x: Subsets, s: Pattern, row: StateRow): boolean {
  const i = (x as any).index.get(row.list) as Index | undefined;
  return i !== undefined && i.byKey.get(x.keys.get(s)!(row.item)) !== row;
}

/** The state's `$subsets` (a volume's, mounted `at`): `{ items: ["filtered"] }`, each list under `$listKeys`. */
export function declareSubsets(engine: Engine, decl: unknown, keys: ReadonlyMap<Pattern, KeyOf>, at: string): void {
  let x = byEngine.get(engine);
  if (!at) {
    if (decl === undefined && !x) return;
    const fresh = !x;
    byEngine.set(engine, (x = new Subsets(engine, keys)));
    if (fresh) wrap(engine);
  }
  if (decl === undefined) return;
  if (!x) {
    byEngine.set(engine, (x = new Subsets(engine, keys)));
    wrap(engine);
  }
  if (decl === null || typeof decl !== "object") raiseError("$subsets must be an object mapping a list path to the paths of its subsets.");
  for (const [path, subs] of Object.entries(decl as object)) {
    const s = engine.pattern(at + path);
    if (!keys.has(s)) raiseError(`$subsets "${path}" needs $listKeys "${path}": a row is found by its key.`);
    for (const sub of Array.isArray(subs) ? subs : raiseError(`$subsets "${path}" must be an array of list paths.`)) {
      const l = engine.pattern(at + sub);
      let set = x.above.get(l);
      if (!set) x.above.set(l, (set = new Set()));
      set.add(s);
    }
  }
  // a subset of a subset
  for (const [l, set] of x.above) {
    for (const s of set) for (const t of x.above.get(s) ?? []) set.add(t);
    if (set.has(l)) raiseError(`$subsets "${l.path}" is a subset of itself.`);
  }
}

/**
 * `this.$indexOf("items.*")`: the index, in `items`, of the row this runs at — the row itself or its counterpart (the
 * last `*` of a deeper path). It throws where there is none: undefined, null or -1 handed to `toSpliced(i, 1)` removes
 * the first or the last row without a word. Read as `items.*.$1` is, so a getter runs again when the row moves.
 */
export function indexOf(engine: Engine, path: string): number {
  const full = expandPath(path, engine.ctx?.list.pattern);
  const p = engine.pattern(full, true);
  if (p.last !== "*") raiseError(`$indexOf("${path}"): name a row ("items.*").`);
  const i = engine.proxy[`${full}.$${p.depth}`];
  if (i === undefined) raiseError(`$indexOf("${path}"): no row for "${full}" here.`);
  return i;
}
