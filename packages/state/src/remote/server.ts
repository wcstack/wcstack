/**
 * RESEARCH PROTOTYPE — the server's copy: `createStateHub(definition)` runs the page's state file, and `session()` makes
 * the Core one connection's RemoteShellProxy serves.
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
import { clone, type Op } from "./doc";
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
  page: string | null = null;
  id = "";
  constructor(private readonly hub: StateHub, public user: unknown) { super(); }
  get "patch"(): null { return null; }
  // the three ways in. Each hands what came to the boundary first: the hub takes only what that made.
  "open"(page: unknown, at: unknown): unknown { return this.hub.take(this, () => this.hub.boundary.open(page, at)); }
  "push"(page: unknown, seq: unknown, ops: unknown): unknown {
    try { return this.hub.take(this, () => this.hub.boundary.push(page, seq, ops)); } catch (e) {
      // (the page is told, and puts its own change back)
      if (e instanceof Refusal) return { "ok": false, "reason": e.message };
      throw e;
    }
  }
  "call"(name: unknown, args: unknown): unknown { return this.hub.take(this, () => this.hub.boundary.call(name, args)); }
  /** The same person with new claims (a refreshed token): the next change is judged by them. */
  "renew"(user: unknown): void { this.user = user; }
  "close"(): void {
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

export class StateHub {
  private readonly feeds: Feed[] = [];
  private held = false;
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
      give: (path, v) => this.boundary.give(path, v, this.lost), keep: (path, v, mine) => this.boundary.keep(path, v, mine),
    });
    for (const p of [...this.rep.paths.fixed, ...this.rep.paths.partial.map((u) => u.path)]) if (!this.boundary.has(p)) raiseError(`access.shape: "${p}" is shared and has no shape.`);
    this.judge = new Judge(access, this.rep.paths);
    this.drawn = copyState(definition) as any;
    hubs.set(this.engine, this);
  }
  "session"(user?: unknown): StateSession { return new StateSession(this, user); }
  "read"<R>(fn: (s: any) => R): R { return fn(this.engine.proxy); }
  "write"<R>(fn: (s: any) => R): R { try { return fn(this.engine.proxy); } finally { this.engine.drain(); } }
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
    const json = (v: unknown): string => JSON.stringify(v) ?? "";
    for (const [name, path] of Object.entries(map)) {
      // `eventToken.<property>: name`, as in data-wcs: the state's `$on.name` hears it
      if (name.startsWith("eventToken.")) {
        const p = d["properties"].find((x: any) => x["name"] === name.slice(11));
        if (!p || !this.engine.events.has(path)) raiseError(`bind: "${name}: ${path}" is not declared.`);
        const on = (e: any): void => { this["write"](() => this.engine.events.get(path)!.emit(e)); };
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
      if (prop) {
        const take = (v: any): void => {
          if (v === undefined || json(v) === json(this["read"]((s) => s[path]))) return;
          // (what this Core gave is not given back to it)
          for (const f of own) if (f.path === path) f.last = json(v);
          this["write"]((s) => { s[path] = clone(v); });
        };
        const on = (e: any): void => take(prop["getter"] ? prop["getter"](e) : e.detail);
        core.addEventListener(prop["event"], on);
        off.push(() => core.removeEventListener(prop["event"], on));
        take(core[name]);
      }
      if (command || d["inputs"]?.some((x: any) => x["name"] === name)) {
        const f: Feed = { path, dirty: true, last: json(command ? this["read"]((s) => s[path]) : undefined), computed: !!this.engine.pattern(path).getter,
          apply: (v) => { if (command) core[command](v); else core[name] = v; } };
        own.push(f);
        this.feeds.push(f);
      }
    }
    this.feed();
    return () => { for (const f of off) f(); for (const f of own) this.feeds.splice(this.feeds.indexOf(f), 1); };
  }
  private profile(user: any): unknown {
    return user == null ? null : clone(this.options["access"]["profile"]?.(user) ?? { "id": user["id"], "name": user["name"] });
  }
  /** Ends the sessions of the users `test` names (signed out, taken off the room). */
  "disconnect"(test: (user: any) => boolean): void { for (const s of [...this.sessions]) if (test(s.user)) s["close"](); }
  touched(path: string): void { for (const f of this.feeds) if (under(path, f.path) || under(f.path, path)) f.dirty = true; }
  private feed(): void {
    if (this.held) return;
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
    try {
      const r = receive();
      if (!Received.is(r)) throw new Error("not from the boundary");
      return "ops" in r ? this.push(s, r as Push) : "args" in r ? this.call(s, r as Call) : this.open(s, r as Open);
    } catch (e) {
      if (e instanceof Refusal) throw e;
      // (what went wrong inside is for the server's log, not for the one who made it go wrong)
      console.error(e);
      throw new Refusal("failed");
    }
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
  private push(s: StateSession, { page, seq, ops: asked }: Push): unknown {
    const who = s.scope(page), user = s.user;
    let ops = asked as Op[];
    if ((this.acked.get(who) ?? 0) >= seq) return { "ok": true };
    let reason: string | undefined;
    // (a rule that throws refuses)
    try { const does = this.refuse(ops, user); if (typeof does === "string") reason = does; else ops = does; } catch (e) { console.error(e); reason = "refused"; }
    this.acked.set(who, seq);
    if (reason) return { "ok": false, "reason": reason };
    // (a Core that answers at once — a database that refuses — comes after this change, not before it)
    this.held = true;
    try {
      for (const op of ops) this.rep.play(op);
      this.engine.drain();
      this.commit(ops, who, seq);
    } finally {
      this.held = false;
    }
    this.feed();
    return { "ok": true };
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
    this.judge.allowed(name, c, user, args, this.engine.proxy);
    const refuse = (why: string): never => { throw new Refusal(why); };
    const out = (v: unknown): unknown => this.boundary.returned(name, v, this.lost);
    const r: any = this["write"]((st) => (c["run"] ? c["run"](st, { "user": user, "args": args, "refuse": refuse }) : st[name](...args)));
    // (async: the same for what it comes to)
    return r instanceof Promise ? r.then(out, (e) => { if (e instanceof Refusal) throw e; console.error(e); throw new Refusal("failed"); }) : out(r);
  }
  drained(): void {
    const ops = this.rep.collect(() => this.rep.agreed);
    if (ops.length) this.commit(ops, null, 0);
    this.feed();
  }
  private commit(ops: Op[], client: string | null, seq: number): void {
    this.rep.agree(ops);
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
