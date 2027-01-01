/**
 * The one place where what a client sent becomes something the server holds. It imports nothing.
 *
 * Nothing received is let through: a new value is BUILT from the shape the server declares, field by field.
 * - A name (a field, a path, a command) is never the client's string. It is looked up in a Map, and the server's own is used:
 *   no name that is not in the shape can be read, written or called, whatever it is.
 * - A value is a text, a number, a flag, or the objects and lists the shape has. There is nothing in the language for a
 *   reference, a function, a class, a promise or a piece of code, so there is nothing to resolve.
 * - What comes out is a `Received`. Only this module can make one (checked when it runs, not by the compiler), and the hub
 *   takes nothing else: a way in that forgets the boundary does not work at all.
 */
const own = Object.prototype.hasOwnProperty;
const has = (o: object, k: string): boolean => Reflect.apply(own, o, [k]);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What a person may be told. Every other error is the server's own business. */
export class Refusal extends Error {}
const no = (path: string, why: string): never => {
  throw new Refusal(`${path || "message"}: ${why}`);
};
const NOTHING = Symbol("nothing");

declare const IS: unique symbol;
type Flat<T> = { [K in keyof T]: T[K] };
/** What a type of `t`, or an object of them, says of a value. What is `t.maybe` may be missing. */
type Of<X> =
  X extends Type<infer V> ? V : X extends object ? Flat<{ -readonly [K in keyof X as null extends Of<X[K]> ? never : K]: Of<X[K]> } & { -readonly [K in keyof X as null extends Of<X[K]> ? K : never]?: Of<X[K]> }> : never;
type Joined<U> = (U extends unknown ? (u: U) => void : never) extends (all: infer I) => void ? I : never;
/** `"user.name": X` is `{ user: { name: X } }`. */
type At<P, V> = P extends `${infer K}.${infer Rest}` ? { [_ in K]: At<Rest, V> } : { [_ in P & string]: V };
/** The types of the shared paths, read from `access.shape`: `Data<typeof access.shape>`. Nothing of it exists when the program runs. */
export type Data<S extends (types: any) => object> = Flat<Joined<{ [P in keyof ReturnType<S>]: At<P, Of<ReturnType<S>[P]>> }[keyof ReturnType<S>]>>;

/** One kind of value. `take`: what came in, built anew, or a Refusal. `give`: what may go out of the server's own value. */
abstract class Type<V = unknown> {
  /** For the compiler only: what a value of this type is (`Data`). */
  declare readonly [IS]?: V;
  readonly nullable: boolean = false;
  abstract take(v: unknown, path: string): unknown;
  abstract give(v: unknown, path: string, lost: (path: string) => void): unknown;
  /** `v` (built) with what the server's value has beside the shape. */
  keep(v: unknown, _mine: unknown): unknown {
    return v;
  }
  get inner(): Type {
    return this;
  }
}
class Scalar extends Type<any> {
  constructor(
    private readonly what: string,
    private readonly is: (v: unknown) => boolean,
    private readonly fits: (v: any) => boolean = () => true,
  ) {
    super();
  }
  take(v: unknown, path: string): unknown {
    return this.is(v) && this.fits(v) ? v : no(path, `not ${this.what}`);
  }
  give(v: unknown, path: string, lost: (path: string) => void): unknown {
    return this.is(v) ? v : (lost(path), NOTHING);
  }
}
class Maybe extends Type<any> {
  override readonly nullable = true;
  constructor(private readonly type: Type) {
    super();
  }
  override get inner(): Type {
    return this.type;
  }
  take(v: unknown, path: string): unknown {
    return v === null ? null : this.type.take(v, path);
  }
  give(v: unknown, path: string, lost: (path: string) => void): unknown {
    return v == null ? v : this.type.give(v, path, lost);
  }
  override keep(v: unknown, mine: unknown): unknown {
    return v === null ? v : this.type.keep(v, mine);
  }
}
class Fields extends Type<any> {
  readonly of: ReadonlyMap<string, Type>;
  constructor(fields: Record<string, unknown>) {
    super();
    this.of = new Map(
      Object.keys(fields).map((k) => {
        if (!/^[A-Za-z_][\w-]*$/.test(k) || k in Object.prototype || k === "prototype")
          throw new Error(`shape: "${k}" cannot be a field's name`);
        return [k, type(fields[k])];
      }),
    );
  }
  take(v: unknown, path: string): unknown {
    if (!isObject(v)) return no(path, "not an object");
    let n = 0;
    const out: Record<string, unknown> = {};
    for (const [k, t] of this.of) {
      if (has(v, k)) {
        n++;
        out[k] = t.take(v[k], `${path}.${k}`);
      } else if (!t.nullable) no(`${path}.${k}`, "missing");
    }
    return Object.keys(v).length === n ? out : no(path, "has a field that is not declared");
  }
  give(v: unknown, path: string, lost: (path: string) => void): unknown {
    if (!isObject(v)) return (lost(path), NOTHING);
    const out: Record<string, unknown> = {};
    for (const [k, t] of this.of)
      if (has(v, k) && v[k] !== undefined) {
        const g = v[k] === null ? null : t.give(v[k], `${path}.${k}`, lost);
        if (g !== NOTHING) out[k] = g;
      }
    return out;
  }
  override keep(v: unknown, mine: unknown): unknown {
    if (!isObject(v) || !isObject(mine)) return v;
    for (const k of Object.keys(mine)) {
      const t = this.of.get(k);
      if (!t) v[k] = mine[k];
      else if (has(v, k)) v[k] = t.keep(v[k], mine[k]);
    }
    return v;
  }
}
class List extends Type<any> {
  /** The field that names a row (`$listKeys`), put in when the shape is joined to the state. */
  key: string | null = null;
  constructor(
    readonly item: Type,
    readonly max: number,
  ) {
    super();
  }
  keyType(): Type {
    return (this.item as Fields).of.get(this.key!)!;
  }
  row(v: unknown): unknown {
    return (v as any)[this.key!];
  }
  many(v: unknown, path: string): unknown[] {
    return Array.isArray(v) ? (v.length <= this.max ? v : no(path, `more than ${this.max}`)) : no(path, "not a list");
  }
  distinct(rows: unknown[], path: string): unknown[] {
    return this.key && new Set(rows.map((r) => this.row(r))).size !== rows.length ? no(path, "two rows of one key") : rows;
  }
  take(v: unknown, path: string): unknown {
    return this.distinct(
      this.many(v, path).map((r) => this.item.take(r, `${path}.*`)),
      path,
    );
  }
  give(v: unknown, path: string, lost: (path: string) => void): unknown {
    if (!Array.isArray(v)) return (lost(path), NOTHING);
    const out = v.map((r) => this.item.give(r, `${path}.*`, lost)).filter((r) => r !== NOTHING);
    return this.key ? out.filter((r) => has(r as object, this.key!) || (lost(`${path}.*.${this.key}`), false)) : out;
  }
  override keep(v: unknown, mine: unknown): unknown {
    if (!Array.isArray(v) || !Array.isArray(mine)) return v;
    const by = this.key ? new Map(mine.map((r) => [isObject(r) ? this.row(r) : undefined, r])) : null;
    return v.map((r, i) => this.item.keep(r, by ? by.get(this.row(r)) : mine[i]));
  }
}
/** What a page asks of a table, in the server's own words: every name here is one the shape has. */
export interface Query {
  where: [field: string, how: How, value: any][];
  order: [field: string, down: boolean][];
  offset: number;
  limit: number;
}
const HOWS = ["is", "contains", "from", "to"] as const;
export type How = (typeof HOWS)[number];
export interface TableOptions {
  where?: Record<string, How | How[]>;
  order?: string[];
  limit?: number;
}
/** A list that is never whole anywhere but in its store: a page has the rows its query names. */
class Table extends List {
  private readonly where = new Map<string, Set<How>>();
  private readonly order = new Map<string, [string, boolean]>();
  private readonly limit: number;
  constructor(item: Fields, o: TableOptions) {
    super(item, 1000);
    const column = (f: string): Type =>
      item.of.get(f) ??
      (() => {
        throw new Error(`shape: a table has no "${f}"`);
      })();
    for (const [f, how] of Object.entries(o["where"] ?? {})) {
      const all = ([] as How[]).concat(how);
      if (!(column(f).inner instanceof Scalar) || !all.every((h) => HOWS.includes(h)))
        throw new Error(`shape: where "${f}" is ${HOWS.join(", ")}, of a plain value`);
      this.where.set(f, new Set(all));
    }
    for (const f of o["order"] ?? []) {
      column(f);
      this.order.set(f, [f, false]);
      this.order.set(`-${f}`, [f, true]);
    }
    this.limit = o["limit"] ?? 100;
  }
  /** `{ where: { done: false, title: { contains: "a" } }, order: "-title", offset: 0, limit: 50 }`. `free`: the server's own code asks. */
  query(q: unknown, free = false): Query {
    const out: Query = { where: [], order: [], offset: 0, limit: free ? Number.MAX_SAFE_INTEGER : Math.min(50, this.limit) };
    if (q == null) return out;
    if (!isObject(q)) return no("query", "not an object");
    for (const k of Object.keys(q)) {
      const v = q[k];
      if (k === "offset") out.offset = SEQ0.take(v, "query.offset") as number;
      else if (k === "limit") out.limit = t.integer(1, free ? undefined : this.limit).take(v, "query.limit") as number;
      else if (k === "order") {
        const list = Array.isArray(v) ? v : [v];
        if (list.length > this.order.size) no("query.order", "too many");
        for (const f of list) out.order.push(this.order.get(f as string) ?? no("query.order", "not one of the declared"));
      } else if (k === "where") {
        if (!isObject(v)) return no("query.where", "not an object");
        let n = 0;
        for (const [f, hows] of this.where) {
          if (!has(v, f)) continue;
          n++;
          const c = (this.item as Fields).of.get(f)!,
            asked = v[f];
          if (!isObject(asked)) {
            out.where.push([f, hows.has("is") ? "is" : no(`query.where.${f}`, "is: not declared"), c.take(asked, `query.where.${f}`)]);
            continue;
          }
          let m = 0;
          for (const h of hows)
            if (has(asked, h)) {
              m++;
              out.where.push([
                f,
                h,
                h === "is"
                  ? c.take(asked[h], `query.where.${f}`)
                  : h === "contains"
                    ? t.text(200).take(asked[h], `query.where.${f}`)
                    : c.inner.take(asked[h], `query.where.${f}`),
              ]);
            }
          if (m !== Object.keys(asked).length) no(`query.where.${f}`, "has what is not declared");
        }
        if (n !== Object.keys(v).length) no("query.where", "has a field that is not declared");
      } else no("query", "has what is not declared");
    }
    return out;
  }
}
const type = (v: unknown): Type => {
  if (v instanceof Type) return v;
  if (isObject(v) && Object.getPrototypeOf(v) === Object.prototype) return new Fields(v);
  throw new Error("shape: a type of `t`, or an object of them");
};
const text = (v: unknown): v is string => typeof v === "string";
const number = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// (a text no database keeps as it is: a NUL ends it in one, half a character is refused by another)
const clean = (v: string): boolean => !v.includes("\0") && v.isWellFormed();

/** The whole language of shapes. A limit is part of a type: there is no text or list without one. */
export const t = Object.freeze({
  "text": (max = 1000): Type<string> => new Scalar(`a text of ${max} at most`, text, (v) => v.length <= max && clean(v)),
  "number": (min = -Infinity, max = Infinity): Type<number> => new Scalar(`a number from ${min} to ${max}`, number, (v) => v >= min && v <= max),
  "integer": (min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): Type<number> =>
    new Scalar(`an integer from ${min} to ${max}`, Number.isSafeInteger, (v) => v >= min && v <= max),
  /** A row's key: a text or a whole number. */
  "id": (max = 64): Type<string | number> =>
    new Scalar(
      `an id of ${max} at most`,
      (v) => text(v) || Number.isSafeInteger(v),
      (v) => !text(v) || (v.length <= max && clean(v)),
    ),
  "flag": (): Type<boolean> => new Scalar("true or false", (v) => typeof v === "boolean"),
  "oneOf": <V extends (string | number)[]>(...values: V): Type<V[number]> => {
    const all = new Set<unknown>(values);
    return new Scalar(`one of ${values.join(", ")}`, (v) => all.has(v));
  },
  /** null, or no such field. */
  "maybe": <X>(of: X): Type<Of<X> | null> => new Maybe(type(of)),
  "list": <X>(of: X, max = 1000): Type<Of<X>[]> => new List(type(of), max),
  "fields": <X extends Record<string, unknown>>(of: X): Type<Of<X>> => new Fields(of),
  /** The rows of a `$remote.windows` list, and what a page may ask of them: nothing is found or sorted by what is not named here. */
  "table": <X extends Record<string, unknown>>(of: X, options: TableOptions = {}): Type<Of<X>[]> => new Table(new Fields(of), options),
});
/** For another way in than a page (a webhook's body): what `of` declares, built from a JSON text. Throws at anything else. */
export function receiver(of: (types: typeof t) => unknown): (body: string) => unknown {
  const at = type(of(t));
  return (body) => at.take(JSON.parse(body), "body");
}
export type Shape = (types: typeof t) => Record<string, unknown>;

export type Step = string | number | [field: string, key: unknown];
export type Built = ["=", Step[], unknown?] | ["~", Step[], string, unknown[], [after: unknown, row: any][], unknown[]?];
export interface CommandShape {
  args?: (types: typeof t) => unknown[];
  returns?: (types: typeof t) => unknown;
}

const PASS = Symbol("made here");
/** What a client asked for, in the server's own words. */
export class Received {
  readonly #made = true;
  private constructor(pass: symbol) {
    if (pass !== PASS) throw new Error("only the boundary makes this");
  }
  static is(v: unknown): v is Received {
    return typeof v === "object" && v !== null && #made in v && v.#made;
  }
}
const make = <K extends object>(what: K): Received & Readonly<K> => Object.freeze(Object.assign(new (Received as any)(PASS), what));
export type Open = Received & { readonly page: string; readonly at: [string, number] | null };
export type Push = Received & { readonly page: string; readonly seq: number; readonly ops: Built[]; readonly was: string[] | null; readonly again: boolean };
export type Look = Received & { readonly list: string; readonly query: Query };
export type Call = Received & { readonly name: string; readonly args: unknown[] };

const PAGE = /*#__PURE__*/ new Scalar("a page's id", (v) => text(v) && /^[\w-]{1,64}$/.test(v));
const MARK = /*#__PURE__*/ new Scalar("a mark", (v) => text(v) && /^[\da-z-]{1,40}$/.test(v));
const SEQ = /*#__PURE__*/ t.integer(1);
const SEQ0 = /*#__PURE__*/ t.integer(0);
const MAX_OPS = 1000;

export class Boundary {
  private readonly root: Fields;
  private readonly commands = new Map<string, { args: Type[]; returns: Type | null }>();
  constructor(shape: Shape, keyed: ReadonlyMap<string, string>, commands: Iterable<[string, CommandShape]>) {
    // `"user.name": …` is a field of a field
    const tree: Record<string, any> = Object.create(null);
    for (const [path, of] of Object.entries(shape(t))) {
      const segs = path.split("."),
        last = segs.pop()!;
      let o = tree;
      for (const s of segs) {
        o = o[s] ??= Object.create(null);
        if (o instanceof Type) throw new Error(`shape: "${path}" is inside another`);
      }
      if (last in o) throw new Error(`shape: "${path}" twice`);
      o[last] = type(of);
    }
    const build = (o: any): Type => (o instanceof Type ? o : new Fields(Object.fromEntries(Object.keys(o).map((k) => [k, build(o[k])]))));
    this.root = build(tree) as Fields;
    for (const [path, key] of keyed) {
      const l = this.find(path);
      if (!l) continue;
      if (!(l instanceof List) || !(l.item instanceof Fields) || !(l.item.of.get(key) instanceof Scalar))
        throw new Error(`shape: "${path}" is a list of objects with a "${key}" ($listKeys)`);
      l.key = key;
    }
    for (const [name, c] of commands)
      this.commands.set(name, { args: (c.args?.(t) ?? []).map(type), returns: c.returns ? type(c.returns(t)) : null });
  }
  /** The type at a path the server wrote. */
  private find(path: string): Type | undefined {
    let at: Type | undefined = this.root;
    for (const s of path.split(".")) {
      at = at?.inner;
      at = s === "*" ? (at instanceof List ? at.item : undefined) : at instanceof Fields ? at.of.get(s) : undefined;
    }
    return at?.inner;
  }
  has(path: string): boolean {
    return this.find(path) !== undefined;
  }
  /** The lists of objects whose rows have no key. */
  keyless(): string[] {
    const out: string[] = [];
    const walk = (of: Type, path: string): void => {
      const at = of.inner;
      if (at instanceof Fields) for (const [f, x] of at.of) walk(x, path ? `${path}.${f}` : f);
      else if (at instanceof List) {
        if (!at.key && at.item.inner instanceof Fields) out.push(path);
        walk(at.item, `${path}.*`);
      }
    };
    walk(this.root, "");
    return out;
  }
  /** Whether what is at `path` may be missing (`t.maybe`), or is not for the pages at all. */
  empty(path: string): boolean {
    const i = path.lastIndexOf("."),
      of = this.find(path.slice(0, i));
    return !(of instanceof Fields) || (of.of.get(path.slice(i + 1))?.nullable ?? true);
  }

  // --- in ---
  open(page: unknown, at: unknown): Open {
    const p = PAGE.take(page, "page") as string;
    if (at === null) return make({ page: p, at: null });
    if (!Array.isArray(at) || at.length !== 2) return no("at", "malformed");
    return make({ page: p, at: [PAGE.take(at[0], "run") as string, t.integer(0).take(at[1], "rev") as number] as [string, number] });
  }
  /** `was`: with what is sent again to a server that may have it already: what it was made on (doc.ts `marks`). */
  push(page: unknown, seq: unknown, ops: unknown, was?: unknown, again?: unknown): Push {
    if (!Array.isArray(ops) || ops.length > MAX_OPS) return no("ops", "malformed");
    if (was !== undefined && (!Array.isArray(was) || was.length !== ops.length)) return no("was", "malformed");
    const built = ops.map((o) => this.op(o)),
      lists = new Map<string, number>();
    // (each goes through the whole list, and a page makes one of all it did to a list)
    for (const o of built)
      if (o[0] === "~") {
        const at = JSON.stringify(o[1]),
          n = (lists.get(at) ?? 0) + 1;
        if (n > 4) return no("ops", "too many changes of one list");
        lists.set(at, n);
      }
    return make({
      page: PAGE.take(page, "page") as string,
      seq: SEQ.take(seq, "seq") as number,
      ops: built,
      was: was === undefined ? null : (was as unknown[]).map((m) => MARK.take(m, "was") as string),
      again: again !== false,
    });
  }
  call(name: unknown, args: unknown): Call {
    const c = text(name) ? this.commands.get(name) : undefined;
    if (!c) return no("command", "no such command");
    if (!Array.isArray(args) || args.length !== c.args.length) return no("args", `${c.args.length} expected`);
    // (the name is a key of the Map, equal to what came)
    return make({ name: name as string, args: c.args.map((a, i) => a.take(args[i], `args.${i}`)) });
  }
  /** `lists`: the declared windows. */
  look(list: unknown, query: unknown, lists: ReadonlySet<string>): Look {
    if (!text(list) || !lists.has(list)) return no("window", "no such window");
    return make({ list, query: this.query(list, query) });
  }
  /** Throws when a row of the server's own code is not one the pages could be sent. */
  whole(list: string, row: unknown): void {
    const at = this.find(`${list}.*`)!;
    try {
      at.take(
        at.give(row, list, () => {}),
        `${list}.*`,
      );
    } catch (e: any) {
      throw new Error(`a row is not as access.shape says: ${e.message}`);
    }
  }
  /** How many rows the list at `path` may have; undefined: it is no list, or a table, which has as many as its store. */
  most(path: string): number | undefined {
    const l = this.find(path);
    return l instanceof List && !(l instanceof Table) ? l.max : undefined;
  }
  /**
   * `v` as a rule of access.js is given it: to be read only, and where the rule asks for a field that never comes here, it throws. Without
   * that `row.locked !== true` would let everybody in once `locked` is not in the shape, or not shared (`shared(path)`).
   */
  guard(path: string, v: unknown, shared: (path: string) => boolean): any {
    return this.guarded(this.find(path)!, path, v, shared);
  }
  private guarded(of: Type, path: string, v: unknown, shared: (path: string) => boolean): unknown {
    const at = of.inner;
    if (typeof v !== "object" || v === null || !(at instanceof Fields || at instanceof List)) return v;
    const never = (): never => {
      throw new Error(`access: a rule changes what it is asked about: "${path}"`);
    };
    const known = (o: object, k: string | symbol): boolean => {
      if (typeof k === "symbol" || has(o, k) || !(at instanceof Fields)) return true;
      const f = at.of.get(k);
      if (f ? !shared(`${path}.${k}`) : !(k in Object.prototype || k === "toJSON" || k === "then"))
        throw new Error(
          `access: a rule reads "${path}.${k}", which is not ${f ? "shared" : "in the shape"}: it would never have a value there`,
        );
      // (a stored row that lacks what the shape says every row has: its field may have been of another type, and was left out)
      if (f && !f.nullable) throw new Error(`access: a rule reads "${path}.${k}", which the stored value lacks`);
      return true;
    };
    return new Proxy(v, {
      get: (o, k, me) => {
        known(o, k);
        const x = Reflect.get(o, k, me);
        if (typeof k === "symbol" || !has(o, k)) return x;
        return at instanceof Fields
          ? this.guarded(at.of.get(k)!, `${path}.${k}`, x, shared)
          : this.guarded((at as List).item, `${path}.*`, x, shared);
      },
      has: (o, k) => known(o, k) && Reflect.has(o, k),
      set: never,
      defineProperty: never,
      deleteProperty: never,
      setPrototypeOf: never,
    });
  }
  isTable(path: string): boolean {
    return this.find(path) instanceof Table;
  }
  query(list: string, query: unknown, free = false): Query {
    return (this.find(list) as Table).query(query, free);
  }
  private op(op: unknown): Built {
    if (!Array.isArray(op) || !Array.isArray(op[1]) || op[1].length === 0) return no("", "malformed");
    const at: Step[] = [];
    let slot: Type = this.root,
      path = "",
      rowKey: unknown = NOTHING,
      isKey = false;
    for (const s of op[1] as unknown[]) {
      const in_: Type = slot.inner;
      rowKey = NOTHING;
      isKey = false;
      if (in_ instanceof Fields) {
        const f = text(s) ? in_.of.get(s) : undefined;
        if (!f) return no(path, "no such field");
        const last = at[at.length - 1];
        isKey = Array.isArray(last) && last[0] === s;
        slot = f;
        at.push(s as string);
        path += (path && ".") + (s as string);
      } else if (in_ instanceof List) {
        // (never by its position: somebody else may have taken a row away before this came)
        if (!in_.key || !Array.isArray(s) || s.length !== 2 || s[0] !== in_.key) return no(path, "a row is found by its key");
        rowKey = in_.keyType().take(s[1], `${path}.*.${in_.key}`);
        at.push([in_.key, rowKey]);
        slot = in_.item;
        path += ".*";
      } else return no(path, "has nothing inside");
    }
    if (op[0] === "=") {
      if (slot instanceof Table) return no(path, "a table is changed row by row");
      if (isKey) return no(path, "a row keeps its key");
      if (op.length === 2) return slot.nullable ? ["=", at] : no(path, "missing");
      if (op.length !== 3) return no(path, "malformed");
      const v = slot.take(op[2], path);
      if (rowKey !== NOTHING && (v as any)[(at[at.length - 1] as [string, unknown])[0]] !== rowKey) return no(path, "a row keeps its key");
      return ["=", at, v];
    }
    const l = slot.inner;
    if (op[0] !== "~" || op.length < 5 || op.length > 6 || !(l instanceof List) || !l.key || op[2] !== l.key) return no(path, "malformed");
    const k = l.keyType(),
      keys = (v: unknown): unknown[] => l.many(v, path).map((x) => k.take(x, `${path}.*.${l.key}`));
    const del = keys(op[3]);
    const put = l
      .many(op[4], path)
      .map((p): [unknown, any] =>
        Array.isArray(p) && p.length === 2
          ? [p[0] === null ? null : k.take(p[0], path), l.item.take(p[1], `${path}.*`)]
          : no(path, "malformed"),
      );
    l.distinct(
      put.map((p) => p[1]),
      path,
    );
    return op.length === 6 ? ["~", at, l.key, del, put, keys(op[5])] : ["~", at, l.key, del, put];
  }

  // --- out ---
  /** The server's value at a path, without what the shape does not have. `undefined`: nothing of it may go. */
  give(path: string, v: unknown, lost: (path: string) => void): any {
    const at = this.find(path);
    if (v == null || !at) return at ? v : undefined;
    const g = at.give(v, path, lost);
    return g === NOTHING ? undefined : g;
  }
  keep(path: string, v: unknown, mine: unknown): any {
    return this.find(path)?.keep(v, mine) ?? v;
  }
  returned(name: string, v: unknown, lost: (path: string) => void): unknown {
    const r = this.commands.get(name)!.returns;
    if (!r) return v == null ? null : (lost(`the result of ${name}`), null);
    const g = v == null ? null : r.give(v, name, lost);
    return g === NOTHING ? null : g;
  }
}
