/**
 * RESEARCH PROTOTYPE — the `remote` add-on: `$remote: { url, paths, commands, status }` keeps the named root keys equal
 * to a copy of this state on a server, over @wc-bindable/remote (the way csbc-dev's elements reach their Core).
 * `installRemote(connect)` is given the library's client, so that state keeps no dependency.
 */
import type { Engine } from "../engine";
import { chain, first, hooks, known, type Feature } from "../hooks";
import { raiseError } from "../parser/raiseError";
import { apply, clone, type Op } from "../remote/doc";
import { Replica } from "../remote/replica";

/** The server's Core as its declaration names it (remote/server.ts StateSession). */
export const DECLARATION = {
  "protocol": "wc-bindable", "version": 1,
  "properties": [{ "name": "patch", "event": "wcs-state:patch" }],
  "commands": [{ "name": "open", "async": true }, { "name": "push", "async": true }, { "name": "call", "async": true }, { "name": "window", "async": true }],
} as const;
export interface Link { invoke(name: string, ...args: unknown[]): Promise<any>; close(): void }
export type Connect = (url: string, declaration: typeof DECLARATION, onPatch: (p: any) => void, onClose: (code?: number) => void) => Link;
let connect: Connect | null = null;

class Client {
  private link: Link | null = null;
  private live = false;
  private rev = 0;
  /** The server run `rev` counts in: from the page a server drew, or the last `open`. */
  private run: string | null = null;
  private seq = 0;
  private pending: [seq: number, ops: Op[]][] = [];
  private retry = 0;
  private timer: any;
  private running = false;
  private user: any = null;
  private readonly id = crypto.randomUUID();
  private readonly windows: { list: string; query: string; last: string | null }[];
  private loading = 0;
  readonly rep: Replica;
  constructor(readonly engine: Engine, private readonly decl: any) {
    // a window: the rows of a table on the server that the state at `query` names
    this.windows = Object.entries(decl["windows"] ?? {}).map(([list, w]: [string, any]) => ({ list, query: w["query"], last: null }));
    this.rep = new Replica(engine, engine.target, [...(decl["paths"] ?? []), ...Object.entries(decl["windows"] ?? {}).flatMap(([l, w]: [string, any]) => (w["total"] ? [l, w["total"]] : [l]))], false);
    // the page a server drew: its values are the agreed ones, at this change (the ssr add-on has put them in the state)
    const at = decl["status"] && engine.target[decl["status"]]?.["at"];
    if (at) { [this.run, this.rev] = at; this.user = engine.target[decl["status"]]["user"] ?? null; }
  }
  start(): void { this.running = true; this.dial(); }
  stop(): void { this.running = false; clearTimeout(this.timer); this.link?.close(); this.link = null; this.live = false; }
  private status(state: string, error: string | null = null): void {
    const path = this.decl["status"];
    if (path) this.rep.silently(() => { this.engine.proxy[path] = { "state": state, "pending": this.pending.length, "error": error, "user": this.user, "loading": this.loading > 0 }; });
  }
  private dial(): void {
    this.status("connecting");
    const link: Link = this.link = connect!(this.decl["url"] ?? "/wcs-state", DECLARATION, (p) => { if (p && this.link === link) this.patch(p); }, (code) => {
      if (this.link !== link || !this.running) return;
      this.link = null;
      this.live = false;
      // the server ended the session: dialling again would not help before the person signs in
      if (code === 4401 || code === 4403) return this.status(code === 4401 ? "signed-out" : "refused");
      this.status("offline");
      this.timer = setTimeout(() => this.dial(), Math.min(200 * 2 ** this.retry++, 5000));
    });
    this.open(link);
  }
  private early = 0;
  private open(link: Link): void {
    this.live = false;
    this.early = 0;
    link.invoke("open", this.id, this.run === null ? null : [this.run, this.rev]).then((r) => {
      if (this.link !== link) return;
      // another person signed in since: what is on this page, and not sent yet, is not theirs
      if (this.user && r["user"]?.["id"] !== this.user["id"]) { this.stop(); return this.status("user-changed"); }
      this.user = r["user"];
      this.flush();
      this.retry = 0;
      this.run = r["run"];
      this.rev = r["rev"];
      const done = this.pending.filter((e) => e[0] <= r["acked"]);
      this.pending = this.pending.filter((e) => e[0] > r["acked"]);
      if (r["patches"]) {
        // only what happened since: the rest of the page is not touched
        const ops: Op[] = r["patches"].flatMap((p: any) => p["ops"]);
        this.rep.agree(ops);
        if (done.length + this.pending.length === 0) for (const op of ops) this.rep.play(op);
        // (one answered while the link was down may have been refused)
        else this.rep.show(this.view(), [...ops, ...done.flatMap((e) => e[1])]);
      } else {
        // (the rows of its windows are asked for below)
        this.rep.agreed = { ...this.rep.agreed, ...r["state"] };
        this.rep.show(this.view());
      }
      // (a change that overtook this answer is not in it)
      if (this.early > this.rev) return this.open(link);
      this.live = true;
      for (const w of this.windows) w.last = null;
      this.loading = 0;
      this.look();
      for (const e of this.pending) this.push(e);
      this.status("live");
    }, (e) => { if (this.link === link) this.status("offline", String(e?.message)); });
  }
  /** The shared part as this page has it: what is agreed, with its own changes the server has not answered on top. */
  private readonly view = (): any => {
    if (this.pending.length === 0) return this.rep.agreed;
    const doc = clone(this.rep.agreed);
    for (const [, ops] of this.pending) for (const op of ops) apply(doc, op);
    return doc;
  };
  /** Asks for other rows when a window's query is another one. */
  private look(): void {
    const link = this.link;
    if (this.live) for (const w of this.windows) {
      const q = this.engine.proxy[w.query], j = JSON.stringify(q) ?? "null";
      if (j === w.last) continue;
      w.last = j;
      this.loading++;
      this.status("live");
      const done = (error: string | null): void => { if (this.link !== link || !this.live) return; this.loading = Math.max(0, this.loading - 1); this.status("live", error); };
      link!.invoke("window", w.list, JSON.parse(j)).then(() => done(null), (e) => done(String(e?.message)));
    }
  }
  flush(): void {
    this.look();
    const ops = this.rep.collect(this.view);
    if (ops.length === 0) return;
    const entry: [number, Op[]] = [++this.seq, ops];
    this.pending.push(entry);
    if (this.live) this.push(entry);
    this.status(this.live ? "live" : "offline");
  }
  private push(entry: [number, Op[]]): void {
    const link = this.link!;
    link.invoke("push", this.id, entry[0], entry[1]).then((r) => {
      if (this.link !== link) return;
      // answered before, on a link that was cut: whether it was saved shows when it is asked for what is agreed
      if (r["again"] && this.live && this.pending.includes(entry)) return this.open(link);
      if (r["ok"]) return;
      // refused: this page goes back to what is agreed, with its other changes kept
      this.pending = this.pending.filter((e) => e !== entry);
      this.rep.show(this.view(), entry[1]);
      this.status("live", r["reason"]);
    }, () => { /* the link closed: sent again after the next open */ });
  }
  private patch(p: any): void {
    if (!this.live) { this.early = p["rev"]; return; }
    const win: Op[] = p["win"] ?? [];
    // rows this page asked for, or that another program changed
    if (!("ops" in p)) {
      this.flush();
      this.rep.agree(win);
      return this.rep.show(this.view(), win);
    }
    if (p["rev"] <= this.rev) return;
    if (p["rev"] !== this.rev + 1) return this.open(this.link!);
    this.flush();
    this.rev++;
    const ops: Op[] = p["ops"];
    this.rep.agree(ops);
    this.rep.agree(win);
    if (p["client"] === this.id) {
      const mine = this.pending.filter((e) => e[0] === p["seq"]).flatMap((e) => e[1]);
      this.pending = this.pending.filter((e) => e[0] !== p["seq"]);
      // (a row it added may be on another page of the table, and one it changed no longer in the query)
      if (this.windows.length) this.rep.show(this.view(), [...mine, ...win]);
      this.status("live");
    } else if (this.pending.length === 0) for (const op of [...ops, ...win]) this.rep.play(op);
    else this.rep.show(this.view(), [...ops, ...win]);
  }
  /** A method of the state, run by the server on its copy. What was written before the call is there first. */
  call(name: string, args: unknown[]): Promise<unknown> {
    this.engine.drain();
    this.flush();
    if (!this.link) return Promise.reject(new Error("offline"));
    return this.link.invoke("call", name, args);
  }
}

const clients = new WeakMap<Engine, Client>();
export const remote: Feature = {
  name: "remote",
  hooks,
  install(): void {
    hooks.element = chain(hooks.element, (engine, phase) => {
      const decl = engine.target.$remote;
      if (phase === "mounting" && decl) {
        if (!connect || !(Array.isArray(decl["paths"]) || decl["windows"])) raiseError("$remote needs paths or windows, and installRemote(connect).");
        clients.set(engine, new Client(engine, decl));
      }
      if (phase === "connected") clients.get(engine)?.start();
      if (phase === "disconnected") clients.get(engine)?.stop();
    });
    hooks.written = chain(hooks.written, (engine, p, row) => clients.get(engine)?.rep.written(p, row));
    hooks.drained = chain(hooks.drained, (engine) => clients.get(engine)?.flush());
    // `await this.$remoteCall("checkout", …)`
    hooks.dollar = first(known, hooks.dollar, (engine, k) => (k === "$remoteCall" ? (name: string, ...a: unknown[]) => clients.get(engine)!.call(name, a) : undefined));
  },
};
export function installRemote(c: Connect): void { connect = c; }
export default remote;
