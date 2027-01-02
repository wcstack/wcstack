/**
 * The server's copy: `createStateHub(definition)` runs the page's state file, and `session()` makes
 * the Core one connection's RemoteShellProxy serves.
 *
 * Every change — a page's, a method's, the server's own — is a job, done one after another: judged, SAVED, and only then agreed
 * and sent to the pages. A change a database refuses is known to the one who asked for it and to nobody else.
 *
 * A list under `$remote.windows` is a table: it is whole in its store only. A page has the rows its query names; a change reads,
 * judges and saves the rows it is about, and each page is sent what became different in its own rows.
 */
import { copyState } from "../copy";
import { Engine } from "../engine";
import { DirtyStrategy } from "../strategy/dirty";
import { chain, first, hooks, installFeatures, known } from "../hooks";
import { listKeys } from "../features/list-keys";
import { recursion } from "../features/recursion";
import { temporal } from "../features/temporal";
import { raiseError } from "../parser/raiseError";
import { explain, render } from "../diagnostics/explain";
import { CHANGED, changes, clone, DECLARATION, mark, marks, merge, valueAt, type ListOp, type Op } from "../remote/doc";
import { Replica, patternOf } from "../remote/replica";
import { dig, plant, under } from "../remote/paths";
import { after, commandsOf, Judge, type Access, type Command } from "./access";
import { Boundary, Received, Refusal, type Call, type Look, type Open, type Push, type Query } from "./boundary";

export interface HubOptions {
  /** What the shared paths can hold, and who may change what. Required: without it nothing could come in. */
  access: Access;
  /** How many changes are kept for a page that comes back, or was drawn a while ago (1,000). */
  history?: number;
}
/** How much of the changes is kept, in characters. */
const LOG = 4 << 20;
/** How many pages are remembered that are not here: by what each has sent, a change sent again is known. */
const PAGES = 10_000;
/** How many questions a store is asked at once, of those of one kind: what pages ask, and what is asked again after a change. */
const SEATS = 8;
/** How often what a page asks is read beside the line, when each time something else was saved meanwhile. */
const BESIDE = 3;
const hubs = new WeakMap<Engine, StateHub>();
let installed = false;

export class StateSession extends EventTarget {
  static wcBindable = DECLARATION;
  /** The rows this page has of each table, as it was last sent them. */
  readonly windows = new Map<string, Window>();
  /** What it asked for last. */
  readonly asked = new Map<string, Query>();
  private closed = false;
  revoked = false;
  page: string | null = null;
  id = "";
  constructor(
    private readonly hub: StateHub,
    public user: unknown,
  ) {
    super();
  }
  get "patch"(): null {
    return null;
  }
  // the three ways in. Each hands what came to the boundary first: the hub takes only what that made.
  "open"(page: unknown, at: unknown): unknown {
    return this.hub.take(this, () => this.hub.boundary.open(page, at));
  }
  "push"(page: unknown, seq: unknown, ops: unknown, was?: unknown, again?: unknown): unknown {
    // (the page is told, and puts its own change back)
    const told = (e: unknown): unknown => ({ "ok": false, "reason": (e as Refusal).message });
    try {
      const r = this.hub.take(this, () => this.hub.boundary.push(page, seq, ops, was, again));
      return isPromise(r) ? r.catch(told) : r;
    } catch (e) {
      return told(e);
    }
  }
  "call"(name: unknown, args: unknown): unknown {
    return this.hub.take(this, () => this.hub.boundary.call(name, args));
  }
  "window"(list: unknown, query: unknown): unknown {
    return this.hub.take(this, () => this.hub.boundary.look(list, query, this.hub.windowed));
  }
  /** The same person with other claims (a role taken away, a refreshed token): the next change is judged by them, and the page has them. */
  "renew"(user: unknown): void {
    if (json(user) === json(this.user)) return;
    const was = json(this.hub.profile(this.user)),
      now = this.hub.profile(user);
    this.user = user;
    if (json(now) !== was) this.dispatchEvent(new CustomEvent("wcs-state:patch", { detail: { "rev": this.hub.rev, "user": now } }));
  }
  /** `revoked`: what is still waiting for its turn is not done any more. */
  "close"(revoked = false): void {
    this.revoked ||= revoked;
    if (this.closed) return;
    this.closed = true;
    this.hub.sessions.delete(this);
    this.dispatchEvent(new Event("wcs-state:closed"));
  }
  get ended(): boolean {
    return this.closed;
  }
  /** A page's number counts for its user only. */
  scope(id: string): string {
    return JSON.stringify([(this.user as any)?.["id"] ?? null, id]);
  }
}

/** A Core bound to the server's state: `{ value: "items", url: "ordersUrl", "command.save": "items" }`. */
interface Feed {
  path: string;
  apply(v: unknown): void;
  dirty: boolean;
  last: unknown;
  computed: boolean;
}

/**
 * A path a Core keeps for good: `static stores = { rows: "save" }` names the method that gets the whole new value before
 * anyone sees it. It returns (or its promise resolves) once the value is safe, or throws: `reason` is what the asker is told,
 * and `{ stale: true, value }` says that something else changed it meanwhile — the change is done again on top of `value`.
 */
interface Store {
  path: string;
  saveRows: ((c: RowChanges, undo?: boolean) => unknown) | null;
  save(v: unknown): unknown;
  read(): unknown;
  last: string;
  moved: number;
  ordered: boolean;
  key: string;
  from: Source;
}
/** The Core a store or a table is, and which of its properties. */
interface Source {
  core: any;
  name: string;
  joint(): Joint | undefined;
}
/**
 * What saves the rows of several Cores as one, in a transaction of the database they share: all of it, or a throw (stale: as a
 * store's). A Core names the property that has it (`static tables = { rows: { …, together: "file" } }`); those where it is the
 * same object are saved by it when one change is about the rows of two or more of them. Once it has answered (stale, too), what
 * each Core says of its rows is what is stored.
 */
export interface Joint {
  "save"(all: { core: any; name: string; changes: RowChanges }[], undo: boolean): unknown;
}
/** What a job has for a store: the rows that change, or else the whole value, as it is and as JSON. */
interface Part {
  at: Store | Table;
  joint?: Joint;
  rows?: RowChanges;
  value?: unknown;
  json?: string;
  done?: boolean;
}
const rowsFor = (at: Store | Table, rows: RowChanges): Part => ({
  at,
  rows,
  joint: at.from.joint(),
});
interface Window {
  query: Query;
  id: string;
  rows: any[];
  total: number | null;
}
/** Rows to be written (`was`: as they were read, undefined for a new one) and removed. A store refuses as stale what is not as it `was`. */
export interface RowChanges {
  put: { row: any; was: any }[];
  del: { key: unknown; was: any }[];
}
const none = (c: RowChanges): boolean => c.put.length + c.del.length === 0;
/** Which rows and fields changed; no fields: rows came or went, or nobody knows. */
interface Touched {
  keys: Set<unknown>;
  fields: Set<string> | null;
}
const touchedBy = (c: RowChanges, key: string): Touched => ({
  keys: new Set(c["put"].map((p) => p["row"][key])),
  fields:
    c["del"].length || c["put"].some((p) => !p["was"])
      ? null
      : new Set(
          c["put"].flatMap((p) =>
            Object.keys({ ...p["was"], ...p["row"] }).filter((f) => json(p["was"][f] ?? null) !== json(p["row"][f] ?? null)),
          ),
        ),
});
/** What puts `c` back. */
const inverse = (c: RowChanges, key: string): RowChanges => ({
  "put": [
    ...c["put"].filter((p) => p["was"]).map((p) => ({ "row": p["was"], "was": p["row"] })),
    ...c["del"].map((d) => ({ "row": d["was"], "was": undefined })),
  ],
  "del": c["put"].filter((p) => !p["was"]).map((p) => ({ "key": p["row"][key], "was": p["row"] })),
});
/**
 * A Core with rows: `static tables = { rows: { find: "find", get: "get", save: "saveRows" } }`.
 * - `find(query, total)`: `{ rows, total }` of a boundary `Query` (`total`: whether the count is wanted)
 * - `get(keys)`: the rows of those keys that are there
 * - `saveRows(changes, undo)`: all of it, or a throw. `undo`: it takes back what this job saved a moment ago
 * - `ordered`: the order of its rows is the store's, not where a page put them
 * - `together`: the property that has its `Joint`
 * Each may return a promise. Bound to a list of `$remote.windows` it is a table; to a list that is shared whole, its rows are saved one by one.
 */
interface Table {
  list: string;
  key: string;
  total: string | null;
  ask: string;
  find(q: Query, total: boolean): any;
  get(keys: unknown[]): any;
  saveRows(c: RowChanges, undo?: boolean): unknown;
  from: Source;
  /** Counts its changes: what was read before one may not have it. */
  age: number;
}
/** What a page asks for. `got`: the answer, read beside the line when the table was `age`; none: it is read in the line. */
interface Asking {
  s: StateSession;
  list: string;
  query: Query;
  got: { r: any } | { error: unknown } | null;
  age: number;
  /** Something was saved since: to be read once more. */
  again: boolean;
}
interface Job {
  /** What it changes, asked again when the ground moved. Throws a Refusal. `base`: what is agreed, with the table rows it is about. */
  ops?(base: any): Op[];
  /** What a page sent: which rows have to be read before it is judged. */
  wants?: Op[];
  /** Not a change: a page asks for rows. */
  look?: Asking;
  /** A table another program changed. */
  told?: Table;
  /** Server's own fields that changed beside the shared ones. */
  beside: string[];
  /** The engine has it already (the server's own code wrote it): `mine` until it is saved. */
  ahead: Op[] | null;
  /** What no store has, as it was before the server's code ran: nothing else could give back its own fields there. */
  was?: Map<string, unknown>;
  who: string | null;
  seq: number;
  done(error: unknown): void;
}
/** `code`: the store's `reason`. */
export class NotSaved extends Refusal {
  readonly "code": string;
  constructor(code: string) {
    super(`not saved: ${code}`);
    this["code"] = code;
  }
}
// (not by a string: the names are shortened)
const isStore = (x: Store | Table): x is Store => (x as Store).path !== undefined;
/** So many at once; the others wait. What answers at once, with a seat free, is answered at once. */
class Seats {
  private free = SEATS;
  private readonly waiting: (() => void)[] = [];
  run<R>(fn: () => R | Promise<R>): R | Promise<R> {
    if (!this.free) return new Promise<void>((ok) => this.waiting.push(ok)).then(() => this.sit(fn));
    this.free--;
    return this.sit(fn);
  }
  private sit<R>(fn: () => R | Promise<R>): R | Promise<R> {
    let r: R | Promise<R> | undefined;
    try {
      r = fn();
    } finally {
      if (!isPromise(r)) this.leave();
    }
    return isPromise(r) ? (r as Promise<R>).finally(() => this.leave()) : r;
  }
  private leave(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.free++;
  }
}
const isPromise = (v: any): v is Promise<unknown> => typeof v?.then === "function";
const json = (v: unknown): string => JSON.stringify(v) ?? "";

export class StateHub {
  private readonly feeds: Feed[] = [];
  private readonly stores: Store[] = [];
  /** What `$remoteRows` asked for: whole rows, or fields of rows that are there. */
  private readonly direct = new WeakMap<Op, "put" | "change" | "remove">();
  private readonly tables = new Map<string, Table>();
  /** The lists of `$remote.windows`. */
  readonly windowed: ReadonlySet<string>;
  private readonly windows: Record<string, { query: string; total?: string }>;
  private readonly queue: Job[] = [];
  private busy = false;
  /** Jobs the engine is ahead with, in order. */
  private readonly mine = new Set<Job>();
  /** While a job runs the server's code: what it writes is that job's. */
  private capture: { ops: Op[]; beside: string[] } | null = null;
  /** Jobs nobody waits for: not saved yet, or just now. */
  private readonly strays = new Set<Promise<unknown>>();
  private readonly flying = new Map<string, Promise<unknown>>();
  readonly sessions = new Set<StateSession>();
  readonly engine: Engine;
  readonly rep: Replica;
  rev = 0;
  /** This run of the server: a number of another run says nothing here. */
  readonly run = crypto.randomUUID();
  /** The "page" of `add`: nobody is told it. */
  private readonly adder = crypto.randomUUID();
  private added = 0;
  private readonly log: { rev: number; size: number }[] = [];
  /** How long they are, together: a few large changes are not kept like many small ones. */
  private logged = 0;
  /** Whether anything was changed here since the stores were read: if not, nothing is lost with this hub. */
  "wrote" = false;
  /** The definition with the shared part as it is now, for the page a server draws. One object, refreshed. */
  private readonly drawn: Record<string, any>;
  private readonly acked = new Map<string, number>();
  /** What was refused of late, by page: one whose link was cut before it was told hears it when it is back. */
  private readonly refused = new Map<string, [seq: number, reason: string][]>();
  /** Where a change is refused that was made on what is not there any more. */
  private readonly guard: string[];
  /** Pages are drawn one after another: `drawn` is one object, and has one person's profile in it at a time. */
  private drawing: Promise<unknown> = Promise.resolve();
  /** What pages ask, and what is asked again for them after a change: neither waits for the other. */
  private readonly asks = new Seats();
  private readonly checks = new Seats();
  /** Tables that could not be read for a page: asked again in a moment. */
  private readonly behind = new Set<Table>();
  readonly boundary: Boundary;
  private readonly commands: Map<string, Command>;
  private readonly judge: Judge;
  constructor(
    definition: any,
    private readonly options: HubOptions,
  ) {
    this.engine = new Engine(copyState(definition), new DirtyStrategy());
    const access = options?.["access"];
    if (typeof access?.["shape"] !== "function") raiseError("createStateHub needs access.shape: what each shared path can hold.");
    this.commands = commandsOf(access);
    const keyed = new Map(
      Object.entries(this.engine.target.$listKeys ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    this.boundary = new Boundary(
      access["shape"],
      keyed,
      [...this.commands].map(([n, c]) => [n, { args: c["args"], returns: c["returns"] }]),
    );
    this.windows = definition.$remote["windows"] ?? {};
    this.windowed = new Set(Object.keys(this.windows));
    for (const l of this.windowed)
      if (l.includes(".") || !keyed.has(l) || !Array.isArray(this.engine.target[l]) || !this.boundary.isTable(l))
        raiseError(`$remote.windows "${l}": a list at the root, with $listKeys and a t.table shape.`);
    this.rep = new Replica(this.engine, this.engine.target, [...(definition.$remote["paths"] ?? []), ...this.windowed], true, {
      has: (path) => this.boundary.has(path),
      give: (path, v) => this.boundary.give(path, v, this.lost),
      keep: (path, v, mine) => this.boundary.keep(path, v, mine),
    });
    for (const p of [...this.rep.paths.fixed, ...this.rep.paths.partial.map((u) => u.path)])
      if (!this.boundary.has(p)) raiseError(`access.shape: "${p}" is shared and has no shape.`);
    for (const g of (this.guard = definition.$remote["guard"] ?? []))
      if (!definition.$remote["status"] || this.rep.paths.cover(g) !== "in") raiseError(`$remote.guard "${g}": needs a shared path, and $remote.status.`);
    for (const p of this.boundary.keyless())
      if (this.rep.paths.cover(p) !== "no")
        raiseError(`$remote "${p}" needs $listKeys "${p}", the name of a field: a row is found by its key.`);
    this.judge = new Judge(access, this.rep.paths, (path, v) => this.boundary.guard(path, v, (p) => this.rep.paths.cover(p) !== "no"));
    this.drawn = copyState(definition) as any;
    hubs.set(this.engine, this);
  }
  "session"(user?: unknown): StateSession {
    return new StateSession(this, user);
  }
  /**
   * Rows the server itself made for `user` (what was uploaded): judged, saved and sent as if a page of theirs had added them.
   * `{ ok: true }`, or `{ ok: false, reason }`.
   */
  "add"(user: unknown, list: string, rows: any[]): unknown {
    const key = this.rep.paths.keyed.get(list);
    if (!key) throw new Error(`"${list}" needs $listKeys`);
    return this["session"](user)["push"](this.adder, ++this.added, [
      ["~", list.split("."), key, [], rows.map((r) => [null, this.boundary.give(`${list}.*`, r, this.lost)])],
    ]);
  }
  /** Whether `v` is as access.shape says at `path`: what was kept before the shape was changed may not be. */
  "fits"(path: string, v: unknown): boolean {
    let fits = true;
    this.boundary.give(path, clone(v), () => {
      fits = false;
    });
    return fits;
  }
  /** Whether a row's field at `path` (`items.*.note`) may have no value: a column that is new has none in the rows there are. */
  "empty"(path: string): boolean {
    return this.boundary.empty(path);
  }
  /** Whether `path` is a table of `$remote.windows`: read by its queries only. */
  "isTable"(path: string): boolean {
    return this.windowed.has(path);
  }
  /** Whether something is still being judged or saved. */
  "saving"(): boolean {
    return this.busy || this.queue.length > 0;
  }
  /** Shared paths that are not in `given` (what the Cores are bound to): they are in this process only, and gone with it. */
  "loose"(given: string[]): string[] {
    const paths = this.rep.paths;
    return [...paths.fixed, ...paths.partial.map((u) => u.list)].filter((p) => !given.some((g) => under(p, g)));
  }
  "read"<R>(fn: (s: any) => R): R {
    return fn(this.engine.proxy);
  }
  /**
   * Changes the state as one job: all of it is saved and sent, or none of it stays. Returns what `fn` returned once it is
   * saved — at once, or a promise when a store needs time or other jobs are before it. Throws / rejects when it is not saved.
   */
  "write"<R>(fn: (s: any) => R): R | Promise<R> {
    if (this.capture) return fn(this.engine.proxy);
    let out!: R;
    const job: Omit<Job, "done"> = {
      ahead: null,
      beside: [],
      who: null,
      seq: 0,
      ops: () => {
        if (job.ahead) return job.ahead;
        this.engine.drain();
        job.was = this.unsaved();
        const got = (this.capture = { ops: [] as Op[], beside: job.beside });
        try {
          out = fn(this.engine.proxy);
        } finally {
          try {
            this.engine.drain();
          } finally {
            this.capture = null;
            job.ahead = got.ops;
            this.mine.add(job as Job);
          }
        }
        return got.ops;
      },
    };
    return this.transact(job, () => out);
  }
  /** The page of `user`, drawn by `render` from `current(user, more)`, which nobody else touches until it is done. */
  "draw"<R>(user: unknown, more: object | undefined, render: () => R | Promise<R>): Promise<R> {
    const r = this.drawing.then(async () => {
      await this["current"](user, more);
      return render();
    });
    this.drawing = r.catch(() => {});
    return r;
  }
  /**
   * What `compile(html, { states: { "/state.js": hub.current() } })` of @wcstack/server-lite draws: call it before each
   * render, and one render at a time (`draw` sees to both). The status path carries where the page is in the changes, and `more`:
   * what the page finds in its own address, and a server that draws it cannot.
   */
  "current"(user?: unknown, more?: object): any {
    // (the rows of the page's first query: a promise when the store needs time)
    const all: unknown[] = [];
    for (const [l, w] of Object.entries(this.windows)) {
      const T = this.tables.get(l);
      if (!T) continue;
      const put = (r: any): void => {
        this.drawn[l] = this.boundary.give(l, clone(r["rows"]), this.lost);
        if (w["total"]) this.drawn[w["total"]] = r["total"];
      };
      const r = T.find(this.boundary.query(l, clone(this["read"]((s) => s[w["query"]]))), !!w["total"]);
      if (isPromise(r)) all.push(r.then(put));
      else put(r);
    }
    return all.length ? Promise.all(all).then(() => this.fresh(user, more)) : this.fresh(user, more);
  }
  private fresh(user: unknown, more?: object): Record<string, any> {
    const paths = this.rep.paths,
      d = this.drawn;
    for (const p of paths.fixed) if (!this.windowed.has(p)) plant(d, p, clone(dig(this.rep.agreed, p)));
    for (const u of paths.partial)
      for (const r of dig(this.rep.agreed, u.list) ?? []) {
        const own = (dig(d, u.list) ?? []).find((x: any) => x[u.key] === r[u.key]);
        if (own) plant(own, u.field, clone(dig(r, u.field)));
      }
    const status = d.$remote["status"];
    if (status)
      plant(d, status, {
        ...more,
        "state": "connecting",
        "pending": 0,
        "error": null,
        "user": this.profile(user),
        "at": [this.run, this.rev],
      });
    return d;
  }
  /**
   * Binds an I/O node's Core (its `static wcBindable`) to paths, as `data-wcs` does an element: a property writes its path
   * when its event comes, an input is written when its path changes, and `command.<name>` is called with the new value.
   */
  "bind"(core: any, map: Record<string, string>): () => void {
    const d = core.constructor.wcBindable,
      off: (() => void)[] = [],
      own: Feed[] = [];
    const kept: Store[] = [];
    // what a Core says is the server's own (`serverOnly`) has no way into what the pages are sent
    if (core["serverOnly"])
      for (const [name, path] of Object.entries(map))
        if (this.rep.paths.cover(path) !== "no")
          raiseError(`bind: "${name}: ${path}": it is the server's own, and "${path}" is shared with the pages.`);
    for (const [name, path] of Object.entries(map)) {
      // `eventToken.<property>: name`, as in data-wcs: the state's `$on.name` hears it
      if (name.startsWith("eventToken.")) {
        const p = d["properties"].find((x: any) => x["name"] === name.slice(11));
        if (!p || !this.engine.events.has(path)) raiseError(`bind: "${name}: ${path}" is not declared.`);
        const on = (e: any): void => {
          // (an event with `waitUntil` hears whether what the handlers wrote was saved: a webhook's answer)
          const p = new Promise((ok) => ok(this["write"](() => this.engine.events.get(path)!.emit(e))))
            .then((all) => Promise.all(all as unknown[]))
            .then(() => {
              // (what an async handler wrote after its `await`)
              this.engine.drain();
              return Promise.all(this.strays);
            });
          if (e["waitUntil"]) e["waitUntil"](p);
          else p.catch(() => {});
        };
        core.addEventListener(p["event"], on);
        off.push(() => core.removeEventListener(p["event"], on));
        continue;
      }
      // `command.<name>: $command.token`
      if (name.startsWith("command.") && path.startsWith("$command.")) {
        const token = this.engine.commands[path.slice(9)];
        if (!token || !d["commands"]?.some((x: any) => x["name"] === name.slice(8)))
          raiseError(`bind: "${name}: ${path}" is not declared.`);
        off.push(token.subscribe((...a) => core[name.slice(8)](...a)));
        continue;
      }
      const command = name.startsWith("command.") ? name.slice(8) : null;
      const prop = d["properties"].find((x: any) => x["name"] === name);
      if (command ? !d["commands"]?.some((x: any) => x["name"] === command) : !prop && !d["inputs"]?.some((x: any) => x["name"] === name))
        raiseError(`bind: "${name}" is not declared.`);
      const rows = !command && core.constructor["tables"]?.[name],
        from: Source = { core, name, joint: () => rows && core[rows["together"]] };
      if (this.windowed.has(path)) {
        if (!rows?.["find"] || this.tables.has(path))
          raiseError(`bind: "${name}: ${path}": a table needs one Core with rows (static tables).`);
        const w = this.windows[path];
        const T: Table = {
          list: path,
          key: this.rep.paths.keyed.get(path)!,
          total: w["total"] ?? null,
          ask: w["query"],
          find: (q, total) => core[rows["find"]](q, total),
          get: (k) => core[rows["get"]](k),
          saveRows: (c, undo) => core[rows["save"]](c, !!undo),
          from,
          age: 0,
        };
        this.tables.set(path, T);
        const on = (): void => this.told(T);
        core.addEventListener(prop["event"], on);
        off.push(() => {
          core.removeEventListener(prop["event"], on);
          this.tables.delete(path);
        });
        continue;
      }
      const saves = !command && (rows?.["save"] ?? core.constructor["stores"]?.[name]);
      if (saves && this.rep.paths.cover(path) !== "no") {
        if (this.rep.paths.cover(path) !== "in") raiseError(`bind: "${name}: ${path}": a store needs a path that is shared whole.`);
        if (rows && !this.rep.paths.keyed.has(path)) raiseError(`bind: "${name}: ${path}": rows are saved by their key ($listKeys).`);
        const st: Store = {
          path,
          last: "",
          moved: 0,
          ordered: !!rows?.["ordered"],
          key: this.rep.paths.keyed.get(path)!,
          saveRows: rows ? (c, undo) => core[saves](c, !!undo) : null,
          save: (v) => core[saves](v),
          read: () => (rows ? (core[name] ?? []) : core[name]),
          from,
        };
        kept.push(st);
        this.stores.push(st);
        const on = (e: any): void => this.reload(st, prop?.["getter"] ? prop["getter"](e) : e.detail);
        if (prop) {
          core.addEventListener(prop["event"], on);
          off.push(() => core.removeEventListener(prop["event"], on));
        }
        this.reload(st, st.read());
        continue;
      }
      if (prop) {
        const take = (v: any): void => {
          if (v === undefined || json(v) === json(this["read"]((s) => s[path]))) return;
          // (what this Core gave is not given back to it)
          for (const f of own) if (f.path === path) f.last = json(v);
          const w: unknown = this["write"]((s) => {
            s[path] = clone(v);
          });
          if (isPromise(w)) w.catch(said);
        };
        // An error leaving a listener ends the server's process, so it is said here (a save that failed has been).
        const said = (e: unknown): void => {
          if (!(e instanceof NotSaved)) console.error(e);
        };
        const on = (e: any): void => {
          try {
            take(prop["getter"] ? prop["getter"](e) : e.detail);
          } catch (x) {
            said(x);
          }
        };
        core.addEventListener(prop["event"], on);
        off.push(() => core.removeEventListener(prop["event"], on));
        take(core[name]);
      }
      if (command || d["inputs"]?.some((x: any) => x["name"] === name)) {
        const f: Feed = {
          path,
          dirty: true,
          last: json(command ? this["read"]((s) => s[path]) : undefined),
          computed: !!this.engine.pattern(path).getter,
          apply: (v) => {
            const r = command ? core[command](v) : saves ? core[saves](v) : void (core[name] = v);
            if (isPromise(r)) r.catch((e) => console.error(e));
          },
        };
        own.push(f);
        this.feeds.push(f);
      }
    }
    this.feed();
    return () => {
      for (const f of off) f();
      for (const f of own) this.feeds.splice(this.feeds.indexOf(f), 1);
      for (const st of kept) this.stores.splice(this.stores.indexOf(st), 1);
    };
  }
  profile(user: any): unknown {
    return user == null ? null : clone(this.options["access"]["profile"]?.(user) ?? { "id": user["id"], "name": user["name"] });
  }
  /** Ends the sessions of the users `test` names (signed out, taken off the room). */
  "disconnect"(test: (user: any) => boolean): void {
    for (const s of [...this.sessions]) if (test(s.user)) s["close"](true);
  }
  touched(path: string): void {
    for (const f of this.feeds) if (under(path, f.path) || under(f.path, path)) f.dirty = true;
  }
  private feed(): void {
    // (nor is what is not saved yet given to the other Cores)
    if (this.capture || this.mine.size) return;
    for (const f of [...this.feeds]) {
      if (!f.dirty && !f.computed) continue;
      f.dirty = false;
      const v = this["read"]((s) => s[f.path]),
        j = JSON.stringify(v) ?? "";
      if (j === f.last) continue;
      f.last = j;
      try {
        f.apply(clone(v));
      } catch (e) {
        console.error(e);
      }
    }
  }
  private readonly lost = (path: string): void =>
    console.error(`[@wcstack/state] remote: "${path}" is not as access.shape says: it was not sent`);
  /** Where everything a client asks for is done. What the boundary did not make is not looked at. */
  take(s: StateSession, receive: () => Received): unknown {
    if (s.ended) throw new Refusal("the session is closed");
    const told = (e: unknown): never => {
      if (e instanceof Refusal) throw e;
      // (what went wrong inside is for the server's log, not for the one who made it go wrong)
      console.error(e);
      throw new Refusal("failed");
    };
    try {
      const r = receive();
      if (!Received.is(r)) throw new Error("not from the boundary");
      const v =
        "ops" in r
          ? this.push(s, r as Push)
          : "args" in r
            ? this.call(s, r as Call)
            : "query" in r
              ? this.look(s, r as Look)
              : this.open(s, r as Open);
      return isPromise(v) ? v.catch(told) : v;
    } catch (e) {
      return told(e);
    }
  }
  private open(s: StateSession, { page: id, at }: Open): unknown {
    const who = s.scope(id);
    this.sessions.add(s);
    // (it asks for its rows again once it has this)
    s.windows.clear();
    s.asked.clear();
    s.page = who;
    s.id = id;
    const user = this.profile(s.user),
      refused = this.refused.get(who) ?? [];
    // (null: a page this server does not know, or no more: what it sent before may have been done)
    const acked = this.acked.get(who) ?? null;
    this.remember(who, 0);
    if (at?.[0] === this.run && at[1] <= this.rev && at[1] >= this.rev - this.log.length) {
      return {
        "run": this.run,
        "rev": this.rev,
        "patches": this.log.slice(this.log.length - (this.rev - at[1])).map(({ size: _, ...p }) => ({ ...p, "client": null })),
        "acked": acked,
        "refused": refused,
        "user": user,
      };
    }
    return {
      "run": this.run,
      "rev": this.rev,
      "state": Object.fromEntries(Object.entries(clone(this.rep.agreed)).filter(([k]) => !this.windowed.has(k))),
      "acked": acked,
      "refused": refused,
      "user": user,
    };
  }
  private look(s: StateSession, { list, query }: Look): unknown {
    s.asked.set(list, query);
    return this.ask(s, list, query, BESIDE);
  }
  /** Reads what a page asks for, and only then stands in line with it: a slow search keeps nobody's change waiting. */
  private ask(s: StateSession, list: string, query: Query, tries: number): unknown {
    const T = this.tables.get(list),
      look: Asking = { s, list, query, got: null, age: 0, again: false };
    const stand = (): unknown =>
      this.transact({ ahead: null, beside: [], who: null, seq: 0, look }, () => (look.again ? this.ask(s, list, query, tries - 1) : null));
    if (!T || !tries) return stand();
    const got = (r: unknown): unknown => ((look.got = { r }), stand()),
      not = (error: unknown): unknown => ((look.got = { error }), stand());
    let r: unknown;
    try {
      r = this.asks.run(() => {
        look.age = T.age;
        // (it may have waited, and the page be gone, or ask for something else by now)
        return this.wants(look) ? T.find(query, !!T.total) : null;
      });
    } catch (e) {
      return not(e);
    }
    return isPromise(r) ? r.then(got, not) : got(r);
  }
  private wants({ s, list, query }: Asking): boolean {
    return !s.ended && s.asked.get(list) === query;
  }
  private push(s: StateSession, { page, seq, ops, was, again }: Push): unknown {
    const who = s.scope(page),
      key = `${who}/${seq}`;
    if ((this.acked.get(who) ?? 0) >= seq) {
      const why = this.refused.get(who)?.find(([n]) => n === seq);
      return why ? { "ok": false, "reason": why[1] } : { "ok": true, "again": true };
    }
    // (sent again after a cut while it is being saved: the same job)
    const same = this.flying.get(key);
    if (same) return same;
    const r = this.transact(
      {
        ahead: null,
        beside: [],
        who,
        seq,
        wants: ops as Op[],
        ops: (base) => {
          if (s.revoked) throw new Refusal("the session is closed");
          let does: Op[] | string;
          // (a rule that throws refuses)
          try {
            does = this.refuse(base, was ? this.left(base, ops as Op[], was, again) : (ops as Op[]), s.user);
          } catch (e) {
            if (e instanceof Refusal) throw e;
            console.error(e);
            does = "refused";
          }
          if (typeof does === "string") throw new Refusal(does);
          return does;
        },
      },
      () => ({ "ok": true }),
    );
    if (isPromise(r)) {
      this.flying.set(key, r);
      const gone = (): void => {
        this.flying.delete(key);
      };
      r.then(gone, gone);
    }
    return r;
  }
  /**
   * What is still to be done of a change that says what it was made on: a page guards the place, or another run of the server, or
   * another server, may have saved it, and its answer never came (`again`). What
   * is there already is not done twice, and what somebody else wrote since is not written over.
   */
  private left(base: any, ops: Op[], was: string[], again: boolean): Op[] {
    const now = marks(base, ops);
    return ops.flatMap((op, i): Op[] => {
      const path = patternOf(op[1]);
      // (sent for the first time: only a value under a path of `guard`, or one that holds it, is looked at)
      if (!again && (op[0] === "~" || !this.guard.some((g) => under(path, g) || under(g, path)))) return [op];
      if (op[0] === "~") {
        const list = valueAt(base, op[1]),
          has = new Set(Array.isArray(list) ? list.map((r) => r?.[op[2]]) : []),
          put = op[4].filter(([, r]) => !has.has(r[op[2]]));
        return [op[5] && now[i] === was[i] ? ["~", op[1], op[2], op[3], put, op[5]] : ["~", op[1], op[2], op[3], put]];
      }
      if (now[i] === was[i]) return [op];
      // (its row is gone: a remove wins)
      if (now[i] === mark(op[2]) || valueAt(base, op[1].slice(0, -1)) === undefined) return [];
      throw new Refusal(`${CHANGED}: ${path}`);
    });
  }
  /**
   * A list saved row by row has the order of its store: a new row is the last one, for everybody and from the start, and rows
   * are not moved. (Said to be done, it would be gone with the next start.)
   */
  private placed(base: any, ops: Op[]): Op[] {
    let doc = base,
      other = false;
    const out = ops.flatMap((op): Op[] => {
      const path = patternOf(op[1]),
        rows = this.stores.some((s) => s.saveRows && s.path === path);
      if (!rows && !this.windowed.has(path)) {
        doc = after(doc, [op]);
        return [op];
      }
      const k = this.rep.paths.keyed.get(path)!,
        old = valueAt(doc, op[1]) as any[];
      const mine: Op[] = op[0] === "=" && Array.isArray(op[2]) ? changes(op[1], k, old, op[2]) : [op];
      const set = mine.map((o): Op => {
        if (o[0] !== "~" || o[1].length !== op[1].length) return o;
        const gone = new Set(o[3]),
          kept = old.filter((r: any) => !gone.has(r[k]));
        if (o[5] && merge(kept, ["~", o[1], k, [], [], o[5]]).some((r, i) => r !== kept[i]))
          throw new Refusal(`the order is the database's: ${path}`);
        if (!rows) return o;
        let last: unknown = kept.at(-1)?.[k] ?? null;
        return [
          "~",
          o[1],
          k,
          o[3],
          o[4].map(([, r]) => {
            const at: [unknown, any] = [last, r];
            last = r[k];
            return at;
          }),
        ];
      });
      doc = after(doc, set);
      other = true;
      return set;
    });
    return other && json(out) !== json(ops) ? out : ops;
  }
  /** The operations that do something, or why they may not be done. */
  private refuse(base: any, ops: Op[], user: unknown): Op[] | string {
    // (what is judged is what is done: an operation that changes nothing in the shared part does not reach the engine)
    let doc = base;
    const does: Op[] = [];
    for (let op of ops) {
      const path = patternOf(op[1]);
      if (this.rep.paths.cover(path) !== "in") return `not a shared path: ${path}`;
      if (this.engine.patterns.peek(path)?.getter) return `computed: ${path}`;
      // (a page never sends what is each side's own; let in here, everybody else would be sent it)
      if (op[0] === "=" ? this.rep.paths.mixed(op[2], path) : op[4].some(([, r]) => this.rep.paths.mixed(r, `${path}.*`)))
        return `has what is not shared: ${path}`;
      // (where a row of a table is, is the query's business; and a page cannot see that a key is taken)
      if (op[0] === "~" && this.windowed.has(path)) {
        const k = op[2],
          gone = new Set(op[3]),
          had = new Set(doc[path].map((r: any) => r[k]));
        if (op[4].some(([, r]) => had.has(r[k]) && !gone.has(r[k]))) return `the key is taken: ${path}`;
        op = ["~", op[1], op[2], op[3], op[4].map(([, r]) => [null, r])];
      }
      const d = after(doc, [op]);
      if (d !== doc) does.push(op);
      doc = d;
    }
    // (one message has no more rows than the list may have; nor has the list, however many messages come)
    for (const op of does)
      if (op[0] === "~") {
        const path = patternOf(op[1]),
          most = this.boundary.most(path),
          rows = valueAt(doc, op[1]),
          had = valueAt(base, op[1]);
        if (most !== undefined && Array.isArray(rows) && rows.length > most && rows.length > (Array.isArray(had) ? had.length : 0))
          return `more than ${most}: ${path}`;
      }
    let then: Engine | null = null;
    return this.judge.judge(base, doc, user, this.engine.proxy, () => (then ??= this.with(doc)).proxy) ?? does;
  }
  /** An engine of its own with the state as it is once `doc` is the shared part. (A table's rows are in none.) */
  private with(doc: any): Engine {
    const target = copyState(this.engine.target),
      paths = this.rep.paths;
    // (with the server's own fields of what is there)
    const put = (o: any, p: string, v: unknown, path: string): void => plant(o, p, paths.graft(clone(v), dig(o, p), path));
    for (const p of paths.fixed) if (!this.windowed.has(p)) put(target, p, dig(doc, p), p);
    for (const u of paths.partial) {
      const rows = new Map((dig(doc, u.list) ?? []).map((r: any) => [r[u.key], r]));
      for (const r of dig(target, u.list) ?? []) if (rows.has(r[u.key])) put(r, u.field, dig(rows.get(r[u.key]), u.field), u.path);
    }
    return new Engine(target, new DirtyStrategy());
  }
  private call(s: StateSession, { name, args }: Call): unknown {
    const c = this.commands.get(name)!;
    const refuse = (why: string): never => {
      throw new Refusal(why);
    };
    const out = (v: unknown): unknown => this.boundary.returned(name, v, this.lost);
    const r: any = this["write"]((st) => {
      if (s.revoked) refuse("the session is closed");
      // (who they are now, not when they asked)
      const user = s.user;
      this.judge.allowed(name, c, user, args, this.engine.proxy);
      return c["run"]
        ? c["run"](st, { "user": user, "args": args, "refuse": refuse, "write": (fn) => this["write"](fn) })
        : st[name](...args);
    });
    return isPromise(r) ? r.then(out) : out(r);
  }

  // --- one job after another ---
  private transact<R>(job: Omit<Job, "done">, result: () => R): R | Promise<R> {
    let state = 0,
      error: unknown,
      settle: (() => void) | null = null;
    this.queue.push(
      Object.assign(job, {
        done: (e: unknown) => {
          state = e === null ? 1 : 2;
          error = e;
          settle?.();
        },
      }),
    );
    this.pump();
    if (state === 1) return result();
    if (state === 2) throw error;
    return new Promise((ok, no) => {
      settle = () => (state === 1 ? ok(result()) : no(error));
    });
  }
  private pump(): void {
    if (this.busy) return;
    this.busy = true;
    const go = (steps: Generator<Promise<unknown>, void, unknown> | null, sent?: unknown, failed?: boolean): void => {
      for (;;) {
        if (!steps) {
          const job = this.queue.shift();
          if (!job) break;
          steps = this.steps(job);
        }
        const n = failed ? steps.throw(sent) : steps.next(sent);
        failed = false;
        sent = undefined;
        if (n.done) {
          steps = null;
          continue;
        }
        const now = steps;
        n.value.then(
          (v) => go(now, v),
          (e) => go(now, e, true),
        );
        return;
      }
      this.busy = false;
    };
    go(null);
  }
  /** The table rows `ops` are about, read: by list, then by key. */
  private *load(ops: Op[]): Generator<Promise<unknown>, Map<Table, Map<unknown, any>>, any> {
    const keys = new Map<string, Set<unknown>>();
    for (const op of ops) {
      const [list, row] = op[1] as [string, [string, unknown]?];
      if (!this.windowed.has(list)) continue;
      let k = keys.get(list);
      if (!k) keys.set(list, (k = new Set()));
      if (row) k.add(row[1]);
      else for (const x of [...(op as ListOp)[3], ...(op as ListOp)[4].map(([, r]) => r[op[2] as string])]) k.add(x);
    }
    const out = new Map<Table, Map<unknown, any>>();
    for (const [list, k] of keys) {
      const T = this.tables.get(list);
      if (!T) throw new Error(`"${list}" has no table: bind one`);
      let rows = T.get([...k]);
      if (isPromise(rows)) rows = yield rows;
      out.set(T, new Map((rows as any[]).map((r) => [r[T.key], r])));
    }
    return out;
  }
  private *steps(job: Job): Generator<Promise<unknown>, void, any> {
    if (job.look || job.told) {
      try {
        const more = job.look
          ? yield* this.fill(job.look)
          : yield* this.refresh(new Map([[job.told!, null]]));
        // (no change of what is shared: it has no number)
        this.sendRows(more);
        job.done(null);
      } catch (e) {
        job.done(e);
      }
      return;
    }
    // what the stores were given for this job, by the first of those saved together
    const saved = new Map<Store | Table, Part[]>();
    let ops: Op[], loaded!: Map<Table, Map<unknown, any>>;
    let elsewhere = false;
    const last = new Map<Store, string>();
    let touched = new Map<Table, Touched | null>(),
      moved!: Map<Store, number>;
    for (let tries = 1; ; tries++) {
      let at: (Store | Table)[] = [];
      const stores: Part[] = [],
        tables: Part[] = [];
      moved = new Map();
      touched = new Map();
      try {
        const own = job.wants ? null : job.ops!(null);
        loaded = yield* this.load(own ?? job.wants!);
        let base = this.rep.agreed;
        for (const [T, rows] of loaded) {
          base = { ...base, [T.list]: this.boundary.give(T.list, [...rows.values()], this.lost) };
          // (a row no rule can see is not judged as if it were not there)
          if (base[T.list].length !== rows.size) throw new Error(`"${T.list}": a stored row is not as access.shape says`);
        }
        const said = own ? this.settled(base, own) : job.ops!(base);
        ops = this.placed(base, said);
        elsewhere = ops !== said;
        const doc = after(base, ops),
          hit = (p: string): boolean =>
            ops.some((o) => {
              const q = patternOf(o[1]);
              return under(q, p) || under(p, q);
            }) || job.beside.some((q) => under(q, p));
        for (const st of this.stores) {
          if (!hit(st.path)) continue;
          at = [st];
          const beside = job.beside.some((q) => under(q, st.path));
          if (st.saveRows) {
            const now = dig(doc, st.path);
            if (!Array.isArray(now)) throw new Refusal(`rows are saved there: ${st.path}`);
            const rows = this.rowsOf(st, dig(base, st.path), now, beside);
            if (none(rows)) continue;
            stores.push(rowsFor(st, rows));
          } else {
            // (with the fields that are the server's own, which no page has)
            const value = this.boundary.keep(
                st.path,
                clone(dig(doc, st.path)),
                this["read"]((s) => clone(s[st.path])),
              ),
              j = json(value);
            if (j === st.last && !saved.has(st)) continue;
            stores.push({ at: st, value, json: j });
          }
        }
        for (const [T, rows] of loaded) {
          at = [T];
          const now: any[] = doc[T.list],
            had = new Set(base[T.list]),
            has = new Set(now.map((r) => r[T.key]));
          // (what the server's own code added has its own fields too)
          const mine = new Map(job.ahead ? (this.engine.target[T.list] as any[]).map((r) => [r[T.key], r]) : []);
          const c: RowChanges = {
            "put": now
              .filter((r) => !had.has(r))
              .map((r) => {
                const was = rows.get(r[T.key]);
                return {
                  "row": job.ahead
                    ? clone({ ...was, ...mine.get(r[T.key]), ...r })
                    : this.boundary.keep(`${T.list}.*`, clone(r), clone(was)),
                  "was": was,
                };
              }),
            "del": [...rows].filter(([k]) => !has.has(k)).map(([k, was]) => ({ "key": k, "was": was })),
          };
          if (!none(c)) tables.push(rowsFor(T, c));
        }
        for (const some of [stores, tables]) {
          for (const p of some) {
            if (p.done) continue;
            const all = p.joint ? [...stores, ...tables].filter((q) => q.joint === p.joint) : [p];
            at = all.map((q) => q.at);
            for (const st of at) if (isStore(st)) moved.set(st, st.moved);
            const r = this.put(all);
            if (isPromise(r)) yield r;
            saved.set(p.at, all);
            for (const q of all) {
              q.done = true;
              if (!q.rows) last.set(q.at as Store, q.json!);
              else if (!isStore(q.at)) touched.set(q.at, touchedBy(q.rows, q.at.key));
            }
          }
          // told of another program's change since it was saved: once more, on top of it (saved row by row it was compared already)
          if (some === stores)
            for (const [st, n] of moved)
              if (n !== st.moved && !st.saveRows) {
                at = [st];
                throw { "stale": true };
              }
        }
      } catch (e: any) {
        // (told of a change meanwhile or not: it has read once more since, and does not say so)
        const again = (): void => {
          for (const st of at) if (isStore(st) && st.saveRows) this.reload(st, st.read());
        };
        if (at.length && e?.["stale"] === true && tries < 10) {
          // (what is saved row by row is compared with what was read: this job's own half has to go first)
          for (const [st, all] of [...saved])
            if (all[0].rows) {
              saved.delete(st);
              yield* this.undo(all);
            }
          const [st] = at;
          if (at.length === 1 && isStore(st) && "value" in e) {
            saved.delete(st);
            last.delete(st);
            this.reload(st, e["value"]);
          } else again();
          continue;
        }
        // two stores, and the second refused: the first goes back
        for (const all of saved.values()) yield* this.undo(all);
        if (e?.["stale"] === true) again();
        this.back(job);
        if (e instanceof Refusal) this.end(job, e);
        else if (at.length) {
          console.error(e);
          this.end(job, new NotSaved(typeof e?.["reason"] === "string" ? e["reason"] : e?.["stale"] === true ? "busy" : "failed"));
        } else this.end(job, e);
        return;
      }
      // what each page's rows are now
      const more = yield* this.refresh(touched);
      const shared = loaded.size ? ops.filter((o) => !this.windowed.has(o[1][0] as string)) : ops;
      // (what the server's own code wrote a moment ago is taken before the engine is written over)
      this.engine.drain();
      for (const [st, j] of last) st.last = j;
      if (ops.length || job.beside.length) this["wrote"] = true;
      const first = this.mine.values().next().value === job;
      this.mine.delete(job);
      if (job.ahead) {
        if (ops.length)
          this.commit(shared, null, 0, more, () => {
            if (!first || loaded.size || elsewhere) this.rep.show(this.view(), ops);
          });
      } else {
        // (a Core that answers at once comes after this change, not before it)
        this.commit(shared, job.who, job.seq, more, () => {
          if (this.mine.size) this.rep.show(this.view(), shared);
          else for (const op of shared) this.rep.play(op);
        });
      }
      // another program's rows came in between, or the store has an order of its own (several servers agree on that one only): what
      // it has by now is what is agreed, this job's rows among them
      for (const [st, n] of moved)
        if (st.saveRows && (n !== st.moved || st.ordered)) {
          const fix = changes(
            st.path.split("."),
            st.key,
            dig(this.rep.agreed, st.path),
            this.rep.paths.strip(st.read(), st.path),
          );
          if (fix.length)
            this.commit(fix, null, 0, undefined, () => {
              if (this.mine.size || job.ahead) this.rep.show(this.view(), fix);
              else for (const op of fix) this.rep.play(op);
            });
        }
      this.end(job, null);
      this.engine.drain();
      this.feed();
      return;
    }
  }
  /** The server's own `put`s and `change`s as what they come to on the rows that are there now. */
  private settled(base: any, ops: Op[]): Op[] {
    if (!ops.some((o) => this.direct.has(o))) return ops;
    let doc = base;
    const out: Op[] = [],
      add = (o: Op): void => {
        out.push(o);
        doc = after(doc, [o]);
      };
    for (const o of ops) {
      if (!this.direct.has(o) || o[0] !== "~" || !o[4].length) {
        add(o);
        continue;
      }
      for (const [, r] of o[4]) {
        const k = r[o[2]];
        const there = doc[o[1][0] as string].some((x: any) => x[o[2]] === k);
        // (removed meanwhile: a remove wins over a change of its fields, as everywhere)
        if (this.direct.get(o) === "change" && !there) continue;
        if (this.direct.get(o) === "put") this.boundary.whole(o[1][0] as string, r);
        if (!there) add(["~", o[1], o[2], [], [[null, r]]]);
        else for (const f of Object.keys(r)) if (f !== o[2]) add(["=", [...o[1], [o[2], k], f], r[f]]);
      }
    }
    return out;
  }
  /** Gives the stores `all`; of more than one it is their rows, saved as one. */
  private put(all: Part[], undo = false): unknown {
    const [{ at, joint, rows, value }] = all,
      of = (p: Part): RowChanges => (undo ? inverse(p.rows!, p.at.key) : p.rows!);
    if (all.length > 1) return joint!["save"](all.map((p) => ({ "core": p.at.from.core, "name": p.at.from.name, "changes": of(p) })), undo);
    if (rows) return at.saveRows!(of(all[0]), undo);
    const st = at as Store;
    return st.save(undo ? (st.last ? JSON.parse(st.last) : undefined) : value);
  }
  private *undo(all: Part[]): Generator<Promise<unknown>, void, any> {
    for (let n = 3; n > 0; n--) {
      try {
        const r = this.put(all, true);
        if (isPromise(r)) yield r;
        // (it may have been read, and said, while this job's own value was in it)
        for (const { at } of all) if (isStore(at)) this.reload(at, at.read());
        return;
      } catch (x: any) {
        console.error(x);
        // it stays half done, then: what is saved is what is true
        if (x?.["stale"] === true || n === 1) {
          const tables = new Map<Table, null>();
          for (const { at } of all)
            if (!isStore(at)) tables.set(at, null);
            else this.reload(at, all.length === 1 && "value" in Object(x) ? x["value"] : at.read());
          if (tables.size) this.sendRows(yield* this.refresh(tables));
          return;
        }
      }
    }
  }
  /** The rows of a list shared whole that `next` has otherwise than `was`, with the server's own fields. */
  private rowsOf(st: Store, was: any[], next: any[], beside: boolean): RowChanges {
    const k = st.key,
      A = new Set(was),
      B = new Set(next),
      put = beside ? next : next.filter((r) => !A.has(r)),
      gone = was.filter((r) => !B.has(r));
    if (put.length + gone.length === 0) return { "put": [], "del": [] };
    const need = new Set<unknown>([...put, ...gone].map((r) => r[k])),
      index = (rows: any[]): Map<unknown, any> => new Map(rows.filter((r) => need.has(r?.[k])).map((r) => [r[k], r]));
    const had = index(was),
      mine = index(clone(this["read"]((s) => (s[st.path] as any[]).filter((r) => need.has(r?.[k])))));
    // (where the server changed a field of its own the engine has the new one)
    const old = beside ? index(st.read() as any[]) : null;
    const full = (r: any): any => this.boundary.keep(`${st.path}.*`, clone(r), mine.get(r[k])),
      before = (r: any): any => (old ? old.get(r[k]) : full(r));
    const still = new Set(put.map((r) => r[k]));
    return {
      "put": put.map((r) => ({ "row": full(r), "was": had.has(r[k]) ? before(had.get(r[k])) : undefined })),
      "del": gone.filter((r) => !still.has(r[k])).map((r) => ({ "key": r[k], "was": before(r) })),
    };
  }
  // --- the rows each page has ---
  private given(T: Table, r: any): { rows: any[]; total: number | null } {
    return { rows: this.boundary.give(T.list, clone(r["rows"]), this.lost), total: r["total"] ?? null };
  }
  private *fill(look: Asking): Generator<Promise<unknown>, Map<StateSession, Op[]>, any> {
    const { s, list, query, got } = look,
      T = this.tables.get(list);
    if (!T || !this.wants(look)) return new Map();
    if (got && "error" in got) throw got.error;
    if (got && look.age !== T.age) {
      look.again = true;
      return new Map();
    }
    let r = got ? got.r : T.find(query, !!T.total);
    if (isPromise(r)) r = yield r;
    const { rows, total } = this.given(T, r);
    s.windows.set(list, { query, id: json(query), rows, total });
    const ops: Op[] = [["=", [list], rows]];
    if (T.total) ops.push(["=", [T.total], total]);
    return s.ended ? new Map() : new Map([[s, ops]]);
  }
  /** Asks again what each page asked of the tables; what became different, by page. One question is asked once. */
  private *refresh(tables: Map<Table, Touched | null>): Generator<Promise<unknown>, Map<StateSession, Op[]>, any> {
    const out = new Map<StateSession, Op[]>();
    for (const [T, t] of tables) {
      T.age++;
      const known = new Map<string, { rows: any[]; total: number | null }>(),
        totals = new Map<string, number | null>(),
        todo = new Map<string, Query>();
      for (const s of this.sessions) {
        const w = s.windows.get(T.list);
        if (!w) continue;
        // a change of fields a query neither filters nor sorts by leaves its rows where they are, and their number
        const counted = !!t?.fields && !w.query.where.some(([f]) => t.fields!.has(f));
        if (counted && !w.query.order.some(([f]) => t!.fields!.has(f)) && !w.rows.some((r) => t!.keys.has(r[T.key]))) continue;
        if (counted) totals.set(json(w.query.where), w.total);
        todo.set(w.id, w.query);
      }
      while (todo.size) {
        const counting = new Set<string>(),
          slow: Promise<unknown>[] = [];
        for (const [id, q] of [...todo]) {
          // (pages of one search differ by their place in it only: it is counted once)
          const where = json(q.where),
            other = totals.has(where) || counting.has(where);
          counting.add(where);
          const got = (r: unknown): void => {
              const g = this.given(T, r);
              if (!other) totals.set(where, g.total);
              known.set(id, g);
            },
            // (what is saved is saved: a page whose rows cannot be read now keeps the ones it has)
            not = (e: unknown): void => {
              console.error(e);
              todo.delete(id);
              known.delete(id);
              this.later(T);
            };
          try {
            const r = this.checks.run(() => T.find(q, !other && !!T.total));
            if (isPromise(r)) slow.push(r.then(got).catch(not));
            else got(r);
          } catch (e) {
            not(e);
          }
        }
        if (slow.length) yield Promise.all(slow);
        for (const [id, q] of [...todo]) {
          const where = json(q.where);
          // (the one that was to count them failed: once more)
          if (!totals.has(where)) continue;
          known.get(id)!.total = totals.get(where)!;
          todo.delete(id);
        }
      }
      for (const s of this.sessions) {
        const w = s.windows.get(T.list),
          now = w && known.get(w.id);
        if (!now) continue;
        const ops = changes([T.list], T.key, w.rows, now.rows);
        if (T.total && now.total !== w.total) ops.push(["=", [T.total], now.total]);
        w.rows = now.rows;
        w.total = now.total;
        if (ops.length) out.set(s, [...(out.get(s) ?? []), ...ops]);
      }
    }
    return out;
  }
  /** A page has other rows than it should, and does not know: once more, until they can be read. */
  private later(T: Table): void {
    if (this.behind.has(T)) return;
    this.behind.add(T);
    const timer: any = setTimeout(() => {
      this.behind.delete(T);
      if (this.tables.get(T.list) === T && this.sessions.size) this.told(T);
    }, 1000);
    timer.unref?.();
  }
  /** What a table has may be something else by now. */
  private told(T: Table): void {
    // (what cannot be read is said by `refresh`)
    void this.transact({ ahead: null, beside: [], who: null, seq: 0, told: T }, () => null);
  }
  private sendRows(more: Map<StateSession, Op[]>): void {
    for (const [s, win] of more) s.dispatchEvent(new CustomEvent("wcs-state:patch", { detail: { "rev": this.rev, "win": win } }));
  }
  /** `state.$remoteRows("cards")`: a table for the server's own code (a method, `$on`, a command's `run`). */
  rows(list: string): unknown {
    const T = this.tables.get(list);
    if (!T) return raiseError(`$remoteRows("${list}"): no table is bound to it.`);
    const change = (how: "put" | "change" | "remove", op: Op): unknown => (
      this.direct.set(op, how),
      this.capture
        ? void this.capture.ops.push(op)
        : this["write"](() => {
            this.capture!.ops.push(op);
          })
    );
    const given = (rows: any[]): Op => {
      const all = clone(rows.flat());
      return ["~", [list], T.key, all.map((r) => r[T.key]), all.map((r) => [null, r])];
    };
    return {
      /** The rows a query names, all of them without a `limit`. What this method changed is not in them yet. */
      "find": (query?: unknown) => {
        const r = T.find(this.boundary.query(list, query, true), false);
        return isPromise(r) ? r.then((x: any) => x["rows"]) : r["rows"];
      },
      /** Whole rows: added, or written over the ones of their keys. */
      "put": (...rows: any[]) => change("put", given(rows)),
      /** Fields of rows that are there, each with its key. */
      "change": (...rows: any[]) => change("change", given(rows)),
      "remove": (...keys: unknown[]) => change("remove", ["~", [list], T.key, keys.flat(), []]),
    };
  }
  /** A page, and its last change that was answered. (The one heard of last is the last one here; those that left long ago are forgotten.) */
  private remember(who: string, seq: number): void {
    const n = Math.max(seq, this.acked.get(who) ?? 0);
    this.acked.delete(who);
    this.acked.set(who, n);
    if (this.acked.size <= PAGES + 1000) return;
    const here = new Set([...this.sessions].map((s) => s.page));
    for (const p of this.acked.keys()) {
      if (this.acked.size <= PAGES) break;
      if (!here.has(p)) this.acked.delete(p);
    }
  }
  private end(job: Job, error: unknown): void {
    if (job.who !== null) {
      this.remember(job.who, job.seq);
      if (error !== null) {
        const all = [
          ...(this.refused.get(job.who) ?? []),
          [job.seq, error instanceof Refusal ? error.message : "failed"] as [number, string],
        ].slice(-20);
        // (the page heard of last is the last one here)
        this.refused.delete(job.who);
        this.refused.set(job.who, all);
        if (this.refused.size > 1000) this.refused.delete(this.refused.keys().next().value!);
      }
    }
    job.done(error);
  }
  /** What the engine should show: what is agreed, and on top what the server's own code wrote that is not saved yet. */
  private readonly view = (): any => {
    let doc = this.rep.agreed;
    // (what went to a table by `$remoteRows` was never in the engine)
    const shown = (ops: Op[]): Op[] => ops.filter((o) => !this.direct.has(o));
    for (const j of this.mine) doc = after(doc, shown(j.ahead!));
    return this.capture ? after(doc, shown(this.capture.ops)) : doc;
  };
  /** A copy of each shared path that no store keeps. */
  private unsaved(): Map<string, unknown> {
    const paths = [...this.rep.paths.fixed, ...this.rep.paths.partial.map((u) => u.list)].filter(
      (p) => !this.windowed.has(p) && !this.engine.pattern(p).getter && !this.stores.some((st) => under(p, st.path)),
    );
    return new Map(paths.map((p) => [p, (copyState({ v: dig(this.engine.target, p) }) as { v: unknown }).v]));
  }
  /** Takes a job that is not to be out of the engine again. */
  private back(job: Job): void {
    if (!this.mine.has(job)) return;
    this.engine.drain();
    this.mine.delete(job);
    // (whole, with the fields that are the server's own: of a row it took away, what is agreed has only the shared ones)
    const hit = (p: string): boolean => [...job.ahead!.map((o) => patternOf(o[1])), ...job.beside].some((q) => under(q, p) || under(p, q));
    this.rep.silently(() => {
      for (const st of this.stores)
        if (hit(st.path) && (st.last || st.saveRows)) this.engine.proxy[st.path] = st.saveRows ? clone(st.read()) : JSON.parse(st.last);
      for (const [p, v] of job.was ?? []) if (hit(p)) this.engine.proxy[p] = v;
    });
    this.rep.show(this.view(), job.ahead!);
    this.engine.drain();
    this.feed();
  }
  /** What a store has now (at the start, or since another program wrote it) is what is agreed. */
  private reload(st: Store, value: unknown): void {
    if (st.saveRows) value ??= [];
    if (value === undefined) return;
    const busy = this.busy;
    this.busy = true;
    this.engine.drain();
    st.moved++;
    if (!st.saveRows) st.last = json(value);
    this.rep.silently(() => {
      this.engine.proxy[st.path] = clone(value);
    });
    const at = st.path.split("."),
      ops = changes(at, st.key, dig(this.rep.agreed, st.path), this.rep.paths.strip(value, st.path));
    if (ops.length) this.commit(ops, null, 0);
    if (this.mine.size) this.rep.show(this.view(), [["=", at]]);
    this.engine.drain();
    this.feed();
    this.busy = busy;
    this.pump();
  }
  drained(): void {
    const beside: string[] = [],
      ops = this.rep.collect(this.view, beside);
    if (this.capture) {
      this.capture.ops.push(...ops);
      this.capture.beside.push(...beside);
      return;
    }
    if (ops.length || beside.length) {
      // written outside of a job (after an `await`, say): a job of its own, which nobody waits for
      const job: Omit<Job, "done"> = { ahead: ops, beside, who: null, seq: 0, ops: () => ops };
      this.mine.add(job as Job);
      const r = new Promise((ok) => ok(this.transact(job, () => null))),
        gone = (): void => {
          setTimeout(() => this.strays.delete(r), 0);
        };
      this.strays.add(r);
      // (what was refused is reported there)
      r.then(gone, gone);
    }
    this.feed();
  }
  private commit(ops: Op[], client: string | null, seq: number, more?: Map<StateSession, Op[]>, engine?: () => void): void {
    this.rep.agree(ops);
    engine?.();
    const detail = { "rev": ++this.rev, "client": client, "seq": seq, "ops": ops };
    const size = json(ops).length;
    this.log.push({ ...detail, size });
    this.logged += size;
    while (this.log.length > (this.options["history"] ?? 1000) || this.logged > LOG) this.logged -= this.log.shift()!.size;
    // (a page learns which change is its own, and nobody else's id)
    for (const s of this.sessions)
      s.dispatchEvent(
        new CustomEvent("wcs-state:patch", {
          detail: {
            ...detail,
            "client": client !== null && s.page === client ? s.id : null,
            ...(more?.has(s) ? { "win": more.get(s) } : {}),
          },
        }),
      );
  }
}

export function createStateHub(definition: any, options: HubOptions): StateHub {
  if (!installed) {
    installed = true;
    installFeatures([temporal, listKeys, recursion]);
    hooks.written = chain(hooks.written, (engine, p, row) => {
      const h = hubs.get(engine);
      h?.rep.written(p, row);
      h?.touched(p.path);
    });
    hooks.drained = chain(hooks.drained, (engine) => hubs.get(engine)?.drained());
    hooks.dollar = first(known, hooks.dollar, (engine, k) =>
      k === "$remoteRows" && hubs.has(engine) ? (list: string) => hubs.get(engine)!.rows(list) : undefined,
    );
  }
  hooks.explain = explain;
  hooks.render = render;
  return new StateHub(definition, options);
}
