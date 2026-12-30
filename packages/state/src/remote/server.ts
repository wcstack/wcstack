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
import { clone, key, notJson, type Op } from "./doc";
import { Replica, patternOf } from "./replica";
import { dig, plant, under } from "./paths";
import { after, Judge, wellFormed, type Access } from "./access";

export interface HubOptions {
  /** Who may change what (access.ts). Without it every session may change every shared path. */
  access?: Access;
  /** How many changes are kept for a page that comes back, or was drawn a while ago (1,000). */
  history?: number;
  /** Asked about each operation as sent, for tests; `access` is the one to rely on. */
  accept?(op: { path: string; at: unknown[]; value: unknown; user: unknown }, state: any): boolean | string;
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
  "open"(id: string, at: [string, number] | null): unknown { this.alive(); return this.hub.open(this, this.scope(id), id, at); }
  "push"(id: string, seq: number, ops: Op[]): unknown { this.alive(); return this.hub.push(this.scope(id), id, seq, ops, this.user); }
  "call"(name: string, args: unknown[]): unknown { this.alive(); return this.hub.call(name, args, this.user); }
  /** The same person with new claims (a refreshed token): the next change is judged by them. */
  "renew"(user: unknown): void { this.user = user; }
  "close"(): void {
    if (this.closed) return;
    this.closed = true;
    this.hub.sessions.delete(this);
    this.dispatchEvent(new Event("wcs-state:closed"));
  }
  private alive(): void { if (this.closed) throw new Error("the session is closed"); }
  /** A page's number counts for its user only. */
  private scope(id: string): string { return JSON.stringify([(this.user as any)?.["id"] ?? null, id]); }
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
  private readonly commands: Set<string>;
  private readonly judge: Judge | null;
  constructor(definition: any, private readonly options: HubOptions) {
    this.engine = new Engine(copyState(definition), new DirtyStrategy());
    this.commands = new Set(definition.$remote["commands"] ?? []);
    this.rep = new Replica(this.engine, this.engine.target, definition.$remote["paths"], true);
    this.judge = options["access"] ? new Judge(options["access"], this.rep.paths) : null;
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
    return user == null ? null : clone(this.options["access"]?.["profile"]?.(user) ?? { "id": user["id"], "name": user["name"] });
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
  open(s: StateSession, who: string, id: string, at: [string, number] | null): unknown {
    this.sessions.add(s);
    s.page = who;
    s.id = id;
    const user = this.profile(s.user);
    if (at?.[0] === this.run && at[1] <= this.rev && at[1] >= this.rev - this.log.length) {
      return { "run": this.run, "rev": this.rev, "patches": this.log.slice(this.log.length - (this.rev - at[1])).map((p) => ({ ...p, "client": null })), "acked": this.acked.get(who) ?? 0, "user": user };
    }
    return { "run": this.run, "rev": this.rev, "state": clone(this.rep.agreed), "acked": this.acked.get(who) ?? 0, "user": user };
  }
  push(who: string, id: string, seq: number, ops: Op[], user: unknown): unknown {
    if (typeof id !== "string" || !Number.isSafeInteger(seq)) return { "ok": false, "reason": "malformed" };
    if ((this.acked.get(who) ?? 0) >= seq) return { "ok": true };
    let reason: string | undefined;
    // (a rule that throws refuses)
    try { reason = this.refuse(ops, user); } catch (e) { console.error(e); reason = "refused"; }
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
  private refuse(ops: Op[], user: unknown): string | undefined {
    // (every operation before any: a batch is taken whole or not at all)
    if (!Array.isArray(ops)) return "malformed";
    for (const op of ops) {
      if (!wellFormed(op, this.rep.paths.keyed)) return "malformed";
      const at = op?.[1];
      if (!Array.isArray(at) || (op[0] !== "=" && op[0] !== "~") || notJson(op.slice(1)) !== undefined) return "malformed";
      if (op[0] === "~" && (!Array.isArray(op[3]) || !Array.isArray(op[4]))) return "malformed";
      const path = patternOf(at);
      if (this.rep.paths.cover(path) !== "in") return `not a shared path: ${path}`;
      if (this.engine.patterns.peek(path)?.getter) return `computed: ${path}`;
      if (op[0] === "=" && op.length > 2) op[2] = this.rep.paths.strip(op[2], path);
      if (op[0] === "~") for (const r of op[4]) r[1] = this.rep.paths.strip([r[1]], path)[0];
      const u = this.rep.paths.partial.find((x) => path.startsWith(x.path));
      if (u) {
        const n = u.list.split(".").length;
        const rows = at.slice(0, n).reduce((v: any, x) => v?.[x as string], this.rep.agreed);
        if (key(rows, at[n]) === undefined) return `no such row: ${path}`;
      }
      const ok = this.options["accept"]?.({ "path": path, "at": at, "value": op[0] === "=" ? op[2] : { "removed": op[3], "added": op[4].map((r) => r[1]) }, "user": user }, this.engine.proxy) ?? true;
      if (ok !== true) return ok || `refused: ${path}`;
    }
    // (what is judged is what is done: an operation that changes nothing in the shared part does not reach the engine)
    let doc = this.rep.agreed;
    const does = ops.filter((op) => { const d = after(doc, [op]), hit = d !== doc; doc = d; return hit; });
    const why = this.judge?.judge(this.rep.agreed, doc, user, this.engine.proxy);
    if (!why) ops.splice(0, ops.length, ...does);
    return why;
  }
  call(name: string, args: unknown[], user: unknown): unknown {
    const c = this.judge?.command(name);
    if (!this.commands.has(name) || !Array.isArray(args) || (this.judge && !c)) throw new Error(`not a remote command: ${name}`);
    if (c) {
      const v = this.judge!.allowed(c, user, args, this.engine.proxy);
      if (v !== true) throw new Error(v || `refused: ${name}`);
      if (c["run"]) return this["write"]((s) => c["run"]!(s, { "user": user, "args": args })) ?? null;
    }
    return this["write"]((s) => s[name](...args)) ?? null;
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

export function createStateHub(definition: any, options: HubOptions = {}): StateHub {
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
