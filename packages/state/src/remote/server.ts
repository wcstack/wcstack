/**
 * RESEARCH PROTOTYPE — the server's copy: `createStateHub(definition)` runs the page's state file, and `session()` makes
 * the Core one connection's RemoteShellProxy serves.
 *
 * Every change — a page's, a method's, the server's own — is a job, done one after another: judged, SAVED, and only then agreed
 * and sent to the pages. A change a database refuses is known to the one who asked for it and to nobody else.
 */
import { copyState } from "../copy";
import { Engine } from "../engine";
import { DirtyStrategy } from "../strategy/dirty";
import { chain, hooks, installFeatures } from "../hooks";
import { listKeys } from "../features/list-keys";
import { recursion } from "../features/recursion";
import { temporal } from "../features/temporal";
import { raiseError } from "../parser/raiseError";
import { explain, render } from "../diagnostics/explain";
import { clone, diff, type Op, type Step } from "./doc";
import { Replica, patternOf } from "./replica";
import { dig, plant, under } from "./paths";
import { after, commandsOf, Judge, type Access, type Command } from "./access";
import { Boundary, Received, Refusal, type Call, type Open, type Push } from "./boundary";

export interface HubOptions {
  /** What the shared paths can hold, and who may change what. Required: without it nothing could come in. */
  access: Access;
  /** How many changes are kept for a page that comes back, or was drawn a while ago (1,000). */
  history?: number;
}
const hubs = new WeakMap<Engine, StateHub>();
let installed = false;

export class StateSession extends EventTarget {
  static wcBindable = {
    "protocol": "wc-bindable", "version": 1,
    "properties": [{ "name": "patch", "event": "wcs-state:patch" }],
    "commands": [{ "name": "open", "async": true }, { "name": "push", "async": true }, { "name": "call", "async": true }],
  };
  private closed = false;
  revoked = false;
  page: string | null = null;
  id = "";
  constructor(private readonly hub: StateHub, public user: unknown) { super(); }
  get "patch"(): null { return null; }
  // the three ways in. Each hands what came to the boundary first: the hub takes only what that made.
  "open"(page: unknown, at: unknown): unknown { return this.hub.take(this, () => this.hub.boundary.open(page, at)); }
  "push"(page: unknown, seq: unknown, ops: unknown): unknown {
    // (the page is told, and puts its own change back)
    const told = (e: unknown): unknown => { if (e instanceof Refusal) return { "ok": false, "reason": e.message }; throw e; };
    try {
      const r = this.hub.take(this, () => this.hub.boundary.push(page, seq, ops));
      return isPromise(r) ? r.catch(told) : r;
    } catch (e) { return told(e); }
  }
  "call"(name: unknown, args: unknown): unknown { return this.hub.take(this, () => this.hub.boundary.call(name, args)); }
  /** The same person with new claims (a refreshed token): the next change is judged by them. */
  "renew"(user: unknown): void { this.user = user; }
  /** `revoked`: what is still waiting for its turn is not done any more. */
  "close"(revoked = false): void {
    this.revoked ||= revoked;
    if (this.closed) return;
    this.closed = true;
    this.hub.sessions.delete(this);
    this.dispatchEvent(new Event("wcs-state:closed"));
  }
  get ended(): boolean { return this.closed; }
  /** A page's number counts for its user only. */
  scope(id: string): string { return JSON.stringify([(this.user as any)?.["id"] ?? null, id]); }
}

/** A Core bound to the server's state: `{ value: "items", url: "ordersUrl", "command.save": "items" }`. */
interface Feed { path: string; apply(v: unknown): void; dirty: boolean; last: unknown; computed: boolean }

/**
 * A path a Core keeps for good: `static stores = { rows: "save" }` names the method that gets the whole new value before
 * anyone sees it. It returns (or its promise resolves) once the value is safe, or throws: `reason` is what the asker is told,
 * and `{ stale: true, value }` says that something else changed it meanwhile — the change is done again on top of `value`.
 */
interface Store { path: string; save(v: unknown): unknown; read(): unknown; last: string; moved: number }
interface Job {
  /** What it changes, asked again when the ground moved. Throws a Refusal. */
  ops(): Op[];
  /** Server's own fields that changed beside the shared ones. */
  beside: string[];
  /** The engine has it already (the server's own code wrote it): `mine` until it is saved. */
  ahead: Op[] | null;
  who: string | null;
  seq: number;
  done(error: unknown): void;
}
/** `code`: the store's `reason`. */
export class NotSaved extends Refusal { readonly "code": string; constructor(code: string) { super(`not saved: ${code}`); this["code"] = code; } }
const isPromise = (v: any): v is Promise<unknown> => typeof v?.then === "function";
const json = (v: unknown): string => JSON.stringify(v) ?? "";

export class StateHub {
  private readonly feeds: Feed[] = [];
  private readonly stores: Store[] = [];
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
  private readonly log: { rev: number }[] = [];
  /** The definition with the shared part as it is now, for the page a server draws. One object, refreshed. */
  private readonly drawn: Record<string, any>;
  private readonly acked = new Map<string, number>();
  readonly boundary: Boundary;
  private readonly commands: Map<string, Command>;
  private readonly judge: Judge;
  constructor(definition: any, private readonly options: HubOptions) {
    this.engine = new Engine(copyState(definition), new DirtyStrategy());
    const access = options?.["access"];
    if (typeof access?.["shape"] !== "function") raiseError("createStateHub needs access.shape: what each shared path can hold.");
    this.commands = commandsOf(access);
    const keyed = new Map(Object.entries(this.engine.target.$listKeys ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
    this.boundary = new Boundary(access["shape"], keyed, [...this.commands].map(([n, c]) => [n, { args: c["args"], returns: c["returns"] }]));
    this.rep = new Replica(this.engine, this.engine.target, definition.$remote["paths"], true, {
      has: (path) => this.boundary.has(path), give: (path, v) => this.boundary.give(path, v, this.lost), keep: (path, v, mine) => this.boundary.keep(path, v, mine),
    });
    for (const p of [...this.rep.paths.fixed, ...this.rep.paths.partial.map((u) => u.path)]) if (!this.boundary.has(p)) raiseError(`access.shape: "${p}" is shared and has no shape.`);
    this.judge = new Judge(access, this.rep.paths);
    this.drawn = copyState(definition) as any;
    hubs.set(this.engine, this);
  }
  "session"(user?: unknown): StateSession { return new StateSession(this, user); }
  "read"<R>(fn: (s: any) => R): R { return fn(this.engine.proxy); }
  /**
   * Changes the state as one job: all of it is saved and sent, or none of it stays. Returns what `fn` returned once it is
   * saved — at once, or a promise when a store needs time or other jobs are before it. Throws / rejects when it is not saved.
   */
  "write"<R>(fn: (s: any) => R): R | Promise<R> {
    if (this.capture) return fn(this.engine.proxy);
    let out!: R;
    const job: Omit<Job, "done"> = { ahead: null, beside: [], who: null, seq: 0, ops: () => {
      if (job.ahead) return job.ahead;
      this.engine.drain();
      const got = this.capture = { ops: [] as Op[], beside: job.beside };
      try { out = fn(this.engine.proxy); } finally {
        try { this.engine.drain(); } finally {
          this.capture = null;
          job.ahead = got.ops;
          this.mine.add(job as Job);
        }
      }
      return got.ops;
    } };
    return this.transact(job, () => out);
  }
  /**
   * What `compile(html, { states: { "/state.js": hub.current() } })` of @wcstack/server-lite draws: call it before each
   * render (a render copies the object as it starts). The status path carries where the page is in the changes.
   */
  "current"(user?: unknown): Record<string, any> {
    const paths = this.rep.paths, d = this.drawn;
    for (const p of paths.fixed) plant(d, p, clone(dig(this.rep.agreed, p)));
    for (const u of paths.partial) for (const r of dig(this.rep.agreed, u.list) ?? []) {
      const own = (dig(d, u.list) ?? []).find((x: any) => x[u.key] === r[u.key]);
      if (own) plant(own, u.field, clone(dig(r, u.field)));
    }
    const status = d.$remote["status"];
    if (status) plant(d, status, { "state": "connecting", "pending": 0, "error": null, "user": this.profile(user), "at": [this.run, this.rev] });
    return d;
  }
  /**
   * Binds an I/O node's Core (its `static wcBindable`) to paths, as `data-wcs` does an element: a property writes its path
   * when its event comes, an input is written when its path changes, and `command.<name>` is called with the new value.
   */
  "bind"(core: any, map: Record<string, string>): () => void {
    const d = core.constructor.wcBindable, off: (() => void)[] = [], own: Feed[] = [];
    const kept: Store[] = [];
    for (const [name, path] of Object.entries(map)) {
      // `eventToken.<property>: name`, as in data-wcs: the state's `$on.name` hears it
      if (name.startsWith("eventToken.")) {
        const p = d["properties"].find((x: any) => x["name"] === name.slice(11));
        if (!p || !this.engine.events.has(path)) raiseError(`bind: "${name}: ${path}" is not declared.`);
        const on = (e: any): void => {
          // (an event with `waitUntil` hears whether what the handlers wrote was saved: a webhook's answer)
          const p = new Promise((ok) => ok(this["write"](() => this.engine.events.get(path)!.emit(e)))).then((all) => Promise.all(all as unknown[])).then(() => {
            // (what an async handler wrote after its `await`)
            this.engine.drain();
            return Promise.all(this.strays);
          });
          if (e["waitUntil"]) e["waitUntil"](p); else p.catch(() => {});
        };
        core.addEventListener(p["event"], on);
        off.push(() => core.removeEventListener(p["event"], on));
        continue;
      }
      // `command.<name>: $command.token`
      if (name.startsWith("command.") && path.startsWith("$command.")) {
        const token = this.engine.commands[path.slice(9)];
        if (!token || !d["commands"]?.some((x: any) => x["name"] === name.slice(8))) raiseError(`bind: "${name}: ${path}" is not declared.`);
        off.push(token.subscribe((...a) => core[name.slice(8)](...a)));
        continue;
      }
      const command = name.startsWith("command.") ? name.slice(8) : null;
      const prop = d["properties"].find((x: any) => x["name"] === name);
      if (command ? !d["commands"]?.some((x: any) => x["name"] === command) : !prop && !d["inputs"]?.some((x: any) => x["name"] === name)) raiseError(`bind: "${name}" is not declared.`);
      const saves = !command && core.constructor["stores"]?.[name];
      if (saves && this.rep.paths.cover(path) !== "no") {
        if (this.rep.paths.cover(path) !== "in" || this.engine.pattern(path).getter) raiseError(`bind: "${name}: ${path}": a store needs a path that is shared whole.`);
        const st: Store = { path, last: "", moved: 0, save: (v) => core[saves](v), read: () => core[name] };
        kept.push(st);
        this.stores.push(st);
        const on = (e: any): void => this.reload(st, prop?.["getter"] ? prop["getter"](e) : e.detail);
        if (prop) {
          core.addEventListener(prop["event"], on);
          off.push(() => core.removeEventListener(prop["event"], on));
        }
        this.reload(st, core[name]);
        continue;
      }
      if (prop) {
        const take = (v: any): void => {
          if (v === undefined || json(v) === json(this["read"]((s) => s[path]))) return;
          // (what this Core gave is not given back to it)
          for (const f of own) if (f.path === path) f.last = json(v);
          const w: unknown = this["write"]((s) => { s[path] = clone(v); });
          if (isPromise(w)) w.catch(() => {});
        };
        const on = (e: any): void => take(prop["getter"] ? prop["getter"](e) : e.detail);
        core.addEventListener(prop["event"], on);
        off.push(() => core.removeEventListener(prop["event"], on));
        take(core[name]);
      }
      if (command || d["inputs"]?.some((x: any) => x["name"] === name)) {
        const f: Feed = { path, dirty: true, last: json(command ? this["read"]((s) => s[path]) : undefined), computed: !!this.engine.pattern(path).getter,
          apply: (v) => { const r = command ? core[command](v) : saves ? core[saves](v) : void (core[name] = v); if (isPromise(r)) r.catch((e) => console.error(e)); } };
        own.push(f);
        this.feeds.push(f);
      }
    }
    this.feed();
    return () => { for (const f of off) f(); for (const f of own) this.feeds.splice(this.feeds.indexOf(f), 1); for (const st of kept) this.stores.splice(this.stores.indexOf(st), 1); };
  }
  private profile(user: any): unknown {
    return user == null ? null : clone(this.options["access"]["profile"]?.(user) ?? { "id": user["id"], "name": user["name"] });
  }
  /** Ends the sessions of the users `test` names (signed out, taken off the room). */
  "disconnect"(test: (user: any) => boolean): void { for (const s of [...this.sessions]) if (test(s.user)) s["close"](true); }
  touched(path: string): void { for (const f of this.feeds) if (under(path, f.path) || under(f.path, path)) f.dirty = true; }
  private feed(): void {
    // (nor is what is not saved yet given to the other Cores)
    if (this.capture || this.mine.size) return;
    for (const f of [...this.feeds]) {
      if (!f.dirty && !f.computed) continue;
      f.dirty = false;
      const v = this["read"]((s) => s[f.path]), j = JSON.stringify(v) ?? "";
      if (j === f.last) continue;
      f.last = j;
      try { f.apply(clone(v)); } catch (e) { console.error(e); }
    }
  }
  private readonly lost = (path: string): void => console.error(`[@wcstack/state] remote: "${path}" is not as access.shape says: it was not sent`);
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
      const v = "ops" in r ? this.push(s, r as Push) : "args" in r ? this.call(s, r as Call) : this.open(s, r as Open);
      return isPromise(v) ? v.catch(told) : v;
    } catch (e) { return told(e); }
  }
  private open(s: StateSession, { page: id, at }: Open): unknown {
    const who = s.scope(id);
    this.sessions.add(s);
    s.page = who;
    s.id = id;
    const user = this.profile(s.user);
    if (at?.[0] === this.run && at[1] <= this.rev && at[1] >= this.rev - this.log.length) {
      return { "run": this.run, "rev": this.rev, "patches": this.log.slice(this.log.length - (this.rev - at[1])).map((p) => ({ ...p, "client": null })), "acked": this.acked.get(who) ?? 0, "user": user };
    }
    return { "run": this.run, "rev": this.rev, "state": clone(this.rep.agreed), "acked": this.acked.get(who) ?? 0, "user": user };
  }
  private push(s: StateSession, { page, seq, ops }: Push): unknown {
    const who = s.scope(page), key = `${who}/${seq}`;
    if ((this.acked.get(who) ?? 0) >= seq) return { "ok": true, "again": true };
    // (sent again after a cut while it is being saved: the same job)
    const same = this.flying.get(key);
    if (same) return same;
    const r = this.transact({ ahead: null, beside: [], who, seq, ops: () => {
      if (s.revoked) throw new Refusal("the session is closed");
      let does: Op[] | string;
      // (a rule that throws refuses)
      try { does = this.refuse(ops as Op[], s.user); } catch (e) { console.error(e); does = "refused"; }
      if (typeof does === "string") throw new Refusal(does);
      return does;
    } }, () => ({ "ok": true }));
    if (isPromise(r)) {
      this.flying.set(key, r);
      const gone = (): void => { this.flying.delete(key); };
      r.then(gone, gone);
    }
    return r;
  }
  /** The operations that do something, or why they may not be done. */
  private refuse(ops: Op[], user: unknown): Op[] | string {
    // (what is judged is what is done: an operation that changes nothing in the shared part does not reach the engine)
    let doc = this.rep.agreed;
    const does: Op[] = [];
    for (const op of ops) {
      const path = patternOf(op[1]);
      if (this.rep.paths.cover(path) !== "in") return `not a shared path: ${path}`;
      if (this.engine.patterns.peek(path)?.getter) return `computed: ${path}`;
      const d = after(doc, [op]);
      if (d !== doc) does.push(op);
      doc = d;
    }
    return this.judge.judge(this.rep.agreed, doc, user, this.engine.proxy) ?? does;
  }
  private call(s: StateSession, { name, args }: Call): unknown {
    const c = this.commands.get(name)!, user = s.user;
    const refuse = (why: string): never => { throw new Refusal(why); };
    const out = (v: unknown): unknown => this.boundary.returned(name, v, this.lost);
    const r: any = this["write"]((st) => {
      if (s.revoked) refuse("the session is closed");
      this.judge.allowed(name, c, user, args, this.engine.proxy);
      return c["run"] ? c["run"](st, { "user": user, "args": args, "refuse": refuse, "write": (fn) => this["write"](fn) }) : st[name](...args);
    });
    return isPromise(r) ? r.then(out) : out(r);
  }

  // --- one job after another ---
  private transact<R>(job: Omit<Job, "done">, result: () => R): R | Promise<R> {
    let state = 0, error: unknown, settle: (() => void) | null = null;
    this.queue.push(Object.assign(job, { done: (e: unknown) => { state = e === null ? 1 : 2; error = e; settle?.(); } }));
    this.pump();
    if (state === 1) return result();
    if (state === 2) throw error;
    return new Promise((ok, no) => { settle = () => (state === 1 ? ok(result()) : no(error)); });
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
        if (n.done) { steps = null; continue; }
        const now = steps;
        n.value.then((v) => go(now, v), (e) => go(now, e, true));
        return;
      }
      this.busy = false;
    };
    go(null);
  }
  private *steps(job: Job): Generator<Promise<unknown>, void, unknown> {
    // what the stores were given for this job
    const saved = new Map<Store, string>();
    for (let tries = 1; ; tries++) {
      let ops: Op[], at: Store | null = null;
      const moved = new Map<Store, number>();
      try {
        ops = job.ops();
        const doc = after(this.rep.agreed, ops), hit = (p: string): boolean => ops.some((o) => { const q = patternOf(o[1]); return under(q, p) || under(p, q); }) || job.beside.some((q) => under(q, p));
        for (at of this.stores) {
          if (!hit(at.path)) continue;
          // (with the fields that are the server's own, which no page has)
          const v = this.boundary.keep(at.path, clone(dig(doc, at.path)), this["read"]((s) => clone(s[at!.path]))), j = json(v);
          if (j === at.last && !saved.has(at)) continue;
          moved.set(at, at.moved);
          const r = at.save(v);
          if (isPromise(r)) yield r;
          saved.set(at, j);
        }
        // told of another program's change since it was saved: once more, on top of it
        for (const [st, n] of moved) if (n !== st.moved) throw { "stale": true };
      } catch (e: any) {
        if (at && e?.["stale"] === true && tries < 10) {
          if ("value" in e) { saved.delete(at); this.reload(at, e["value"]); }
          continue;
        }
        // two stores, and the second refused: the first goes back
        for (const st of saved.keys()) for (let n = 3; n > 0; n--) {
          try {
            const r = st.save(st.last ? JSON.parse(st.last) : undefined);
            if (isPromise(r)) yield r;
            break;
          } catch (x: any) {
            console.error(x);
            // it stays half done, then: what is saved is what is true
            if (x?.["stale"] === true || n === 1) { this.reload(st, "value" in Object(x) ? x["value"] : st.read()); break; }
          }
        }
        this.back(job);
        if (e instanceof Refusal) this.end(job, e);
        else if (at) { console.error(e); this.end(job, new NotSaved(typeof e?.["reason"] === "string" ? e["reason"] : "failed")); }
        else this.end(job, e);
        return;
      }
      // (what the server's own code wrote a moment ago is taken before the engine is written over)
      this.engine.drain();
      for (const [st, j] of saved) st.last = j;
      const first = this.mine.values().next().value === job;
      this.mine.delete(job);
      if (job.ahead) { if (ops.length) this.commit(ops, null, 0, () => { if (!first) this.rep.show(this.view(), ops); }); } else {
        // (a Core that answers at once comes after this change, not before it)
        this.commit(ops, job.who, job.seq, () => { if (this.mine.size) this.rep.show(this.view(), ops); else for (const op of ops) this.rep.play(op); });
      }
      this.end(job, null);
      this.engine.drain();
      this.feed();
      return;
    }
  }
  private end(job: Job, error: unknown): void {
    if (job.who !== null) this.acked.set(job.who, Math.max(job.seq, this.acked.get(job.who) ?? 0));
    job.done(error);
  }
  /** What the engine should show: what is agreed, and on top what the server's own code wrote that is not saved yet. */
  private readonly view = (): any => {
    let doc = this.rep.agreed;
    for (const j of this.mine) doc = after(doc, j.ahead!);
    return this.capture ? after(doc, this.capture.ops) : doc;
  };
  /** Takes a job that is not to be out of the engine again. */
  private back(job: Job): void {
    if (!this.mine.has(job)) return;
    this.engine.drain();
    this.mine.delete(job);
    this.rep.silently(() => { for (const st of this.stores) if (job.beside.some((p) => under(p, st.path)) && st.last) this.engine.proxy[st.path] = JSON.parse(st.last); });
    this.rep.show(this.view(), job.ahead!);
    this.engine.drain();
    this.feed();
  }
  /** What a store has now (at the start, or since another program wrote it) is what is agreed. */
  private reload(st: Store, value: unknown): void {
    if (value === undefined) return;
    const busy = this.busy;
    this.busy = true;
    this.engine.drain();
    st.moved++;
    st.last = json(value);
    this.rep.silently(() => { this.engine.proxy[st.path] = clone(value); });
    const at: Step[] = st.path.split("."), was = dig(this.rep.agreed, st.path), now = this.rep.paths.strip(value, st.path), k = this.rep.paths.keyed.get(st.path), ops: Op[] = [];
    if (k && Array.isArray(was) && Array.isArray(now)) {
      const op = diff(at, k, was.map((r) => r[k]), now), old = new Map(was.map((r) => [r[k], r]));
      if (op) ops.push(op);
      for (const r of now) {
        const o = old.get(r[k]);
        if (o) for (const f of new Set([...Object.keys(o), ...Object.keys(r)])) if (json(o[f]) !== json(r[f])) ops.push(r[f] === undefined ? ["=", [...at, [k, r[k]], f]] : ["=", [...at, [k, r[k]], f], r[f]]);
      }
    } else if (json(was) !== json(now)) ops.push(["=", at, now]);
    if (ops.length) this.commit(ops, null, 0);
    if (this.mine.size) this.rep.show(this.view(), [["=", at]]);
    this.engine.drain();
    this.feed();
    this.busy = busy;
    this.pump();
  }
  drained(): void {
    const beside: string[] = [], ops = this.rep.collect(this.view, beside);
    if (this.capture) { this.capture.ops.push(...ops); this.capture.beside.push(...beside); return; }
    if (ops.length || beside.length) {
      // written outside of a job (after an `await`, say): a job of its own, which nobody waits for
      const job: Omit<Job, "done"> = { ahead: ops, beside, who: null, seq: 0, ops: () => ops };
      this.mine.add(job as Job);
      const r = new Promise((ok) => ok(this.transact(job, () => null))), gone = (): void => { setTimeout(() => this.strays.delete(r), 0); };
      this.strays.add(r);
      // (what was refused is reported there)
      r.then(gone, gone);
    }
    this.feed();
  }
  private commit(ops: Op[], client: string | null, seq: number, engine?: () => void): void {
    this.rep.agree(ops);
    engine?.();
    const detail = { "rev": ++this.rev, "client": client, "seq": seq, "ops": ops };
    this.log.push(detail);
    if (this.log.length > (this.options["history"] ?? 1000)) this.log.shift();
    // (a page learns which change is its own, and nobody else's id)
    for (const s of this.sessions) s.dispatchEvent(new CustomEvent("wcs-state:patch", { detail: { ...detail, "client": client !== null && s.page === client ? s.id : null } }));
  }
}

export function createStateHub(definition: any, options: HubOptions): StateHub {
  if (!installed) {
    installed = true;
    installFeatures([temporal, listKeys, recursion]);
    hooks.written = chain(hooks.written, (engine, p, row) => { const h = hubs.get(engine); h?.rep.written(p, row); h?.touched(p.path); });
    hooks.drained = chain(hooks.drained, (engine) => hubs.get(engine)?.drained());
  }
  hooks.explain = explain;
  hooks.render = render;
  return new StateHub(definition, options);
}
export { receiver, Refusal } from "./boundary";
