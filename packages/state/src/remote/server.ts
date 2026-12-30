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
import { explain, render } from "../diagnostics/explain";
import { clone, key, notJson, type Op } from "./doc";
import { Replica, patternOf } from "./replica";
import { dig, plant } from "./paths";

export interface HubOptions {
  /** Whether `user` may make this change (false or a sentence: the whole batch is refused). */
  /** How many changes are kept for a page that comes back, or was drawn a while ago (1,000). */
  history?: number;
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
  constructor(private readonly hub: StateHub, private readonly user: unknown) { super(); }
  get "patch"(): null { return null; }
  "open"(id: string, at: [string, number] | null): unknown { return this.hub.open(this, id, at); }
  "push"(id: string, seq: number, ops: Op[]): unknown { return this.hub.push(id, seq, ops, this.user); }
  "call"(name: string, args: unknown[]): unknown { return this.hub.call(name, args, this.user); }
  "close"(): void { this.hub.sessions.delete(this); }
}

export class StateHub {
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
  constructor(definition: any, private readonly options: HubOptions) {
    this.engine = new Engine(copyState(definition), new DirtyStrategy());
    this.commands = new Set(definition.$remote["commands"] ?? []);
    this.rep = new Replica(this.engine, this.engine.target, definition.$remote["paths"], true);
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
  "current"(): Record<string, any> {
    const paths = this.rep.paths, d = this.drawn;
    for (const p of paths.fixed) plant(d, p, clone(dig(this.rep.agreed, p)));
    for (const u of paths.partial) for (const r of dig(this.rep.agreed, u.list) ?? []) {
      const own = (dig(d, u.list) ?? []).find((x: any) => x[u.key] === r[u.key]);
      if (own) plant(own, u.field, clone(dig(r, u.field)));
    }
    const status = d.$remote["status"];
    if (status) plant(d, status, { "state": "connecting", "pending": 0, "error": null, "at": [this.run, this.rev] });
    return d;
  }
  open(s: StateSession, id: string, at: [string, number] | null): unknown {
    this.sessions.add(s);
    if (at?.[0] === this.run && at[1] <= this.rev && at[1] >= this.rev - this.log.length) {
      return { "run": this.run, "rev": this.rev, "patches": this.log.slice(this.log.length - (this.rev - at[1])), "acked": this.acked.get(id) ?? 0 };
    }
    return { "run": this.run, "rev": this.rev, "state": clone(this.rep.agreed), "acked": this.acked.get(id) ?? 0 };
  }
  push(id: string, seq: number, ops: Op[], user: unknown): unknown {
    if ((this.acked.get(id) ?? 0) >= seq) return { "ok": true };
    const reason = this.refuse(ops, user);
    this.acked.set(id, seq);
    if (reason) return { "ok": false, "reason": reason };
    for (const op of ops) this.rep.play(op);
    this.engine.drain();
    this.commit(ops, id, seq);
    return { "ok": true };
  }
  private refuse(ops: Op[], user: unknown): string | undefined {
    // (every operation before any: a batch is taken whole or not at all)
    if (!Array.isArray(ops)) return "malformed";
    for (const op of ops) {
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
  }
  call(name: string, args: unknown[], user: unknown): unknown {
    if (!this.commands.has(name)) throw new Error(`not a remote command: ${name}`);
    void user;
    return this["write"]((s) => s[name](...args)) ?? null;
  }
  drained(): void {
    const ops = this.rep.collect(() => this.rep.agreed);
    if (ops.length) this.commit(ops, null, 0);
  }
  private commit(ops: Op[], client: string | null, seq: number): void {
    this.rep.agree(ops);
    const detail = { "rev": ++this.rev, "client": client, "seq": seq, "ops": ops };
    this.log.push(detail);
    if (this.log.length > (this.options["history"] ?? 1000)) this.log.shift();
    for (const s of this.sessions) s.dispatchEvent(new CustomEvent("wcs-state:patch", { detail }));
  }
}

export function createStateHub(definition: any, options: HubOptions = {}): StateHub {
  if (!installed) {
    installed = true;
    installFeatures([temporal, listKeys, recursion]);
    hooks.written = chain(hooks.written, (engine, p, row) => hubs.get(engine)?.rep.written(p, row));
    hooks.drained = chain(hooks.drained, (engine) => hubs.get(engine)?.drained());
  }
  hooks.explain = explain;
  hooks.render = render;
  return new StateHub(definition, options);
}
