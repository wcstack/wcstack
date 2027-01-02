/**
 * The remote add-on (@wcstack/state/features/remote): `$remote: { url, paths, windows, status }` keeps the named paths equal
 * to the same state on a server (`@wcstack/state/hub`), which every page and every tab connected to it shares
 * (docs/remote-state-design.md). Not in the full entries (features/all.ts).
 *
 * - The page writes as it always does. What it wrote is shown at once and sent; refused, it is put back, with the reason in
 *   `status`. What others wrote is written into this page's state as its own code would. With `guard`, a change there is refused
 *   when somebody else wrote meanwhile: the page goes on showing its own, and sends it no more until the person has chosen.
 * - The connection is given by the page, `installRemote(connect)`: the client of @wc-bindable/remote, or any other that calls a
 *   Core's commands and hears its events. The add-on itself has no dependency.
 */
import type { Engine } from "../engine";
import { chain, first, hooks, known, requireFeature, type Feature } from "../hooks";
import { raiseError } from "../parser/raiseError";
import { apply, CHANGED, clone, DECLARATION, marks, same, type Op, valueAt } from "../remote/doc";
export { DECLARATION } from "../remote/doc";
import { dig } from "../remote/paths";
import { patternOf, Replica, type Side } from "../remote/replica";

/** (called by the name in quotes: the build shortens the engine's own `invoke`) */
export interface Link {
  invoke(name: string, ...args: unknown[]): Promise<any>;
  close(): void;
}
export type Connect = (url: string, declaration: typeof DECLARATION, onPatch: (p: any) => void, onClose: (code?: number) => void) => Link;
let connect: Connect | null = null;
/** A change the server has not answered. `was`: what it was made on. `sent`: the run of the server it was first sent to. */
interface Entry {
  seq: number;
  ops: Op[];
  was: string[];
  sent: string | null;
  /** Refused, for somebody else wrote there (`guard`): on the page, not sent, until `refused` in `status` names it no more. */
  held?: boolean;
}
/** What `error` is about when it is the connection. (No place: those begin with a quote or a bracket.) */
const OPEN = "open ";
/** What a server takes at once, in bytes (its frames have 1 MiB). */
const MOST = 1_000_000;
const large = (...v: unknown[]): boolean => {
  const j = JSON.stringify(v);
  return j.length * 3 > MOST && new TextEncoder().encode(j).length > MOST;
};

/** How long to wait before the `n`th try: not the same for the pages that all lost one server in one moment. */
const wait = (base: number, n: number): number => Math.min(base * 2 ** n, 5000) * (0.5 + Math.random() / 2);
/** Where each of `ops` writes: one that begins with another is under it. (A list whose rows changed: itself, and each row that went.) */
const places = (ops: readonly Op[]): string[] =>
  ops.flatMap((o) => {
    const at = o[1].map((s) => JSON.stringify(s) + "/").join("");
    return o[0] === "=" ? at : [at + "~", ...o[3].map((k) => at + JSON.stringify([o[2], k]) + "/")];
  });
/** Whether `b` writes over all that `a` wrote, and nothing else: values at the same places. */
const over = (a: readonly Op[], b: readonly Op[]): boolean =>
  [...a, ...b].every((o) => o[0] === "=") && same(places(a), places(b));

/** A value, for `refused` in `status`; and its place there. */
const item = (o: Op): any => ({ "path": patternOf(o[1]), "keys": o[1].filter(Array.isArray).map((s: any) => s[1]), "value": o[2] });
/** What was written since, at the places of `e`. */
const put = (e: Entry, ops: readonly Op[]): void => void (e.ops = e.ops.map((o) => ops.findLast((p) => p[0] === "=" && same(o[1], p[1])) ?? o));
const spot = (x: any): string => JSON.stringify([x["path"], x["keys"]]);

class Client {
  private readonly decl: any;
  private link: Link | null = null;
  private live = false;
  private rev = 0;
  /** The server run `rev` counts in: from the page a server drew, or the last `open`. */
  private run: string | null = null;
  private seq = 0;
  private pending: Entry[] = [];
  /** The `error` a failed connection took the place of: it is there again once the page is connected. */
  private missed: [why: string, about: string[]] | null = null;
  private retry = 0;
  private timer: any;
  private running = false;
  private user: any = null;
  // (not `randomUUID`: a page over plain http, on a network of its own, has none)
  private readonly id = crypto.getRandomValues(new Uint32Array(4)).join("-");
  private readonly windows: { list: string; query: string; last: string | null }[];
  private loading = 0;
  private waits = 0;
  readonly rep: Replica;
  constructor(
    readonly engine: Side,
    state: any,
    at: string,
    /** The `<wcs-state>` it is for: its `remote-url` is the connection of a state.js several of them load. */
    readonly el: Element | null,
  ) {
    const decl = (this.decl = state.$remote);
    // a window: the rows of a table on the server that the state at `query` names
    const windows: [string, any][] = Object.entries(decl["windows"] ?? {});
    this.windows = windows.map(([list, w]) => ({ list, query: w["query"], last: null }));
    this.rep = new Replica(
      engine,
      state,
      [
        ...(decl["paths"] ?? []),
        ...windows.flatMap(([l, w]) => (w["total"] ? [l, w["total"]] : [l])),
      ],
      false,
      null,
      at,
    );
    // the page a server drew: its values are the agreed ones, at this change (the ssr add-on has put them in the state)
    const drawn = decl["status"] && engine.target[decl["status"]]?.["at"];
    if (drawn) {
      [this.run, this.rev] = drawn;
      this.user = engine.target[decl["status"]]["user"] ?? null;
    }
  }
  start(): void {
    if (this.running) return;
    this.running = true;
    globalThis.addEventListener?.("pagehide", this.release);
    this.dial();
  }
  stop(): void {
    this.running = false;
    globalThis.removeEventListener?.("pagehide", this.release);
    this.release();
    clearTimeout(this.timer);
    this.link?.close();
    this.link = null;
    this.live = false;
  }
  /** A volume's element left the page: the state stays, and says that nobody keeps it equal. */
  rest(): void {
    this.stop();
    this.status();
  }
  /** What `error` is about: the places of the change that was refused, or a name of its own. It stays until that goes well. */
  private about: string[] = [];
  private fail(error: string, about: string[]): void {
    this.about = about;
    this.status(error);
  }
  /** What went well now: the error goes when nothing of what was refused is left. */
  private well(places: string[]): void {
    const had = this.about.length;
    this.about = this.about.filter((a) => !places.some((p) => a.startsWith(p)));
    this.status(had && !this.about.length ? null : undefined);
  }
  /** `error`: another one than there is (the page may have taken that away itself). */
  private status(error?: string | null, state = this.live ? "live" : "offline"): void {
    const path = this.decl["status"];
    if (path)
      this.rep.silently(() => {
        const had = this.engine.target[path];
        this.engine.proxy[path] = {
          "state": state,
          "pending": this.pending.length,
          "error": error === undefined ? (had?.["error"] ?? null) : error,
          "user": this.user,
          "loading": this.loading > 0,
          ...(this.decl["guard"] && {
            // (what the page has not taken away, and what came since: the last of each place)
            "refused": [
              ...new Map(
                [
                  ...(had?.["refused"] ?? []).filter((x: any) => !("theirs" in x)),
                  ...this.gone.splice(0),
                  ...this.pending.flatMap((e) => (e.held ? e.ops.map((o) => ({ ...item(o), "theirs": valueAt(this.rep.agreed, o[1]) })) : [])),
                ].map((x) => [spot(x), x]),
              ).values(),
            ],
          }),
        };
      });
  }
  private dial(): void {
    this.status(undefined, "connecting");
    const link: Link = (this.link = connect!(
      this.el?.getAttribute("remote-url") ?? this.decl["url"] ?? "/wcs-state",
      DECLARATION,
      (p) => {
        if (p && this.link === link) this.patch(p);
      },
      (code) => {
        if (this.link !== link || !this.running) return;
        this.link = null;
        this.live = false;
        // the server ended the session: dialling again would not help before the person signs in
        if (code === 4401 || code === 4403) return this.status(undefined, code === 4401 ? "signed-out" : "refused");
        this.status();
        this.timer = setTimeout(() => this.dial(), wait(200, this.retry++));
      },
    ));
    this.open(link);
  }
  private early = 0;
  private open(link: Link): void {
    this.live = false;
    this.early = 0;
    link["invoke"]("open", this.id, this.run === null ? null : [this.run, this.rev]).then(
      (r) => {
        if (this.link !== link) return;
        // another person signed in since: what is on this page, and not sent yet, is not theirs
        if (this.user && r["user"]?.["id"] !== this.user["id"]) {
          this.stop();
          return this.status(null, "user-changed");
        }
        this.user = r["user"];
        this.flush();
        this.retry = 0;
        this.run = r["run"];
        this.rev = r["rev"];
        const done = this.pending.filter((e) => !e.held && e.seq <= r["acked"]);
        if (this.missed) this.fail(...this.missed);
        this.missed = null;
        this.well([OPEN, ...places(done.flatMap((e) => e.ops))]);
        for (const [n, why] of (r["refused"] as [number, string][] | undefined) ?? []) {
          const e = done.find((e) => e.seq === n);
          if (e && !this.hold(e, why)) this.fail(why, this.lost(e));
        }
        this.pending = this.pending.filter((e) => e.held || e.seq > r["acked"]);
        // (it does not know this page any more, so it may have what was sent: `push` says what it was made on)
        if (r["acked"] === null) for (const e of this.pending) if (e.sent !== null) e.sent = "";
        if (r["patches"]) {
          // only what happened since: the rest of the page is not touched
          const ops: Op[] = r["patches"].flatMap((p: any) => p["ops"]);
          this.rep.agree(ops);
          if (done.length + this.pending.length === 0) for (const op of ops) this.rep.play(op);
          // (one answered while the link was down may have been refused)
          else this.rep.show(this.view(), [...ops, ...done.flatMap((e) => e.ops)]);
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
        for (const e of this.pending) if (!e.held) this.push(e);
        this.status();
      },
      (e) => {
        if (this.link !== link) return;
        const error = this.engine.target[this.decl["status"]]?.["error"];
        if (error && this.about[0] !== OPEN) this.missed = [error, this.about];
        this.fail(String(e?.message), [OPEN]);
      },
    );
  }
  /** The shared part as this page has it: what is agreed, with its own changes the server has not answered on top. */
  private readonly view = (): any => {
    if (this.pending.length === 0) return this.rep.agreed;
    const doc = clone(this.rep.agreed);
    // (what is held is on top: it has what was typed last)
    for (const held of [undefined, true]) for (const e of this.pending) if (e.held === held) for (const op of e.ops) apply(doc, op);
    return doc;
  };
  /** Asks for other rows when a window's query is another one. */
  private look(): void {
    const link = this.link;
    if (this.live)
      for (const w of this.windows) {
        const q = this.engine.proxy[w.query],
          j = JSON.stringify(q) ?? "null";
        if (j === w.last) continue;
        w.last = j;
        this.loading++;
        this.status();
        const done = (error: string | null): void => {
          if (this.link !== link || !this.live) return;
          this.loading = Math.max(0, this.loading - 1);
          if (error === null) {
            this.waits = 0;
            return this.well([w.list]);
          }
          this.fail(error, [w.list]);
          // (the server could not read them: this page has the rows of another question, so it asks once more, unless it asks for others by now)
          if (error === "failed" && w.last === j) {
            setTimeout(
              () => {
                if (this.link !== link || w.last !== j) return;
                // (forgotten here, not before: what `status` just wrote ends an update too, and that would ask at once)
                w.last = null;
                this.look();
              },
              wait(500, this.waits++),
            );
          }
        };
        link!["invoke"]("window", w.list, JSON.parse(j)).then(
          () => done(null),
          (e) => done(String(e?.message)),
        );
      }
  }
  flush(): void {
    this.look();
    // (what is typed where the person has to choose goes on there)
    const held = this.pending.filter((e) => e.held),
      all = this.rep.collect(this.view),
      ops = all.filter((op) => {
        const e = held.find((e) => e.ops.some((o) => same(o[1], op[1])));
        if (e) put(e, [op]);
        return !e;
      });
    if (held.length) this.chosen(held);
    if (ops.length === 0) return all.length ? this.status() : undefined;
    const last = this.pending.at(-1);
    // (a text while it is typed: what was not sent yet is not worth a save of its own)
    if (last?.sent === null && over(last.ops, ops)) last.ops = ops;
    else {
      // (one after another, as they were made)
      this.release();
      this.add(ops);
    }
    this.status();
  }
  /**
   * Who takes a place out of `refused` has chosen: what the page shows there is sent now, on top of what the others wrote. Where both
   * wrote the same there is nothing to choose.
   */
  private chosen(held: Entry[]): void {
    const left = (this.engine.target[this.decl["status"]]?.["refused"] ?? []).map(spot),
      agreed = (o: Op, n?: number): unknown => valueAt(this.rep.agreed, o[1].slice(0, n));
    for (const e of held) {
      const ops = e.ops.filter((o) => !same(o[2], agreed(o))),
        gone = e.ops.some((o) => agreed(o, -1) === undefined);
      if (!gone && ops.length && e.ops.every((o) => left.includes(spot(item(o))))) continue;
      this.drop(e);
      if (gone) {
        // (its row is gone, and with it where to choose: what was written is still in `refused`)
        this.lost(e);
        this.status();
        continue;
      }
      // (what is on its way there and has no answer yet is settled, too)
      for (const p of this.pending) put(p, e.ops);
      if (ops.length) this.add(ops);
      else this.well(places(e.ops));
    }
  }
  private drop(e: Entry): void {
    this.pending = this.pending.filter((p) => p !== e);
  }
  private add(ops: Op[]): void {
    const waits = this.pending.some((e) => over(e.ops, ops)),
      entry: Entry = { seq: ++this.seq, ops, was: marks(this.view(), ops), sent: null };
    this.pending.push(entry);
    if (this.live && !waits) this.push(entry);
  }
  /** Sends the change that waits for the answer to one it writes over: nothing else is ever behind it. */
  private readonly release = (): void => {
    const last = this.pending.at(-1);
    if (this.live && last?.sent === null) this.push(last);
  };
  /** ... when it has its answer. */
  private next(): void {
    const last = this.pending.at(-1);
    if (last && !this.pending.some((e) => e !== last && over(e.ops, last.ops))) this.release();
  }
  private push(entry: Entry): void {
    const link = this.link!;
    // (what this was made on; and whether another server, or this one before it started anew, may have it)
    const on = [entry.was, entry.sent !== null && entry.sent !== this.run];
    entry.sent ??= this.run;
    // (the server would end the connection, and hear it again from the next one)
    if (large(entry.ops, on)) return queueMicrotask(() => this.refused(entry, "too large for one change"));
    link["invoke"]("push", this.id, entry.seq, entry.ops, ...on).then(
      (r) => {
        if (this.link !== link) return;
        // answered before, on a link that was cut: whether it was saved shows when it is asked for what is agreed
        if (r["again"] && this.live && this.pending.includes(entry)) return this.open(link);
        if (r["ok"]) return;
        this.refused(entry, r["reason"]);
      },
      () => {
        /* the link closed: sent again after the next open */
      },
    );
  }
  /** What was refused, for `status`. */
  private gone: any[] = [];
  /** What a refused change wrote, for the page to show. One that waited for its answer was made on what that one was made on. */
  private lost(e: Entry): string[] {
    for (const o of e.ops)
      if (o[0] === "=")
        this.gone.push(item(o));
    for (const p of this.pending) if (over(e.ops, p.ops)) p.was = e.was;
    return places(e.ops);
  }
  /** Somebody else wrote there first: whoever types here is not interrupted, and chooses. */
  private hold(e: Entry, why: string): boolean {
    if (!this.decl["guard"] || !why.startsWith(CHANGED) || e.ops.some((o) => o[0] !== "=")) return false;
    // (what was written there since is what the page shows; one that waits goes no further)
    for (const p of this.pending.slice(this.pending.indexOf(e) + 1))
      if (!p.held) {
        put(e, p.ops);
        if (p.sent === null && over(e.ops, p.ops)) this.drop(p);
      }
    // (not what is asked about already)
    const ops = e.ops.filter((o) => !this.pending.some((p) => p.held && p.ops.some((q) => same(q[1], o[1]))));
    if (ops.length) {
      e.ops = ops;
      e.held = true;
      this.fail(why, places(ops));
    } else this.drop(e);
    return true;
  }
  /** This page goes back to what is agreed, with its other changes kept. */
  private refused(entry: Entry, why: string): void {
    if (!this.pending.includes(entry)) return;
    if (this.hold(entry, why)) return this.status();
    this.drop(entry);
    const about = this.lost(entry);
    this.rep.show(this.view(), entry.ops);
    this.next();
    this.fail(why, about);
  }
  private patch(p: any): void {
    // (somebody changed what this person may do: `open` has it, too)
    if (p["user"]) {
      this.user = p["user"];
      if (this.live) this.status();
      return;
    }
    if (!this.live) {
      this.early = p["rev"];
      return;
    }
    const win: Op[] = p["win"] ?? [];
    // rows this page asked for, or that another program changed
    if (!("ops" in p)) {
      this.flush();
      this.rep.agree(win);
      this.rep.show(this.view(), win);
      return this.status();
    }
    if (p["rev"] <= this.rev) return;
    if (p["rev"] !== this.rev + 1) return this.open(this.link!);
    this.flush();
    this.rev++;
    const ops: Op[] = p["ops"];
    this.rep.agree(ops);
    this.rep.agree(win);
    if (p["client"] === this.id) {
      const mine = this.pending.filter((e) => e.seq === p["seq"]).flatMap((e) => e.ops);
      this.pending = this.pending.filter((e) => e.seq !== p["seq"]);
      // (a row it added may be on another page of the table, or in another place, and one it changed no longer in the query)
      if (this.windows.length || !same(mine, ops)) this.rep.show(this.view(), [...mine, ...ops, ...win]);
      this.next();
      this.well(places(mine));
    } else if (this.pending.length === 0) for (const op of [...ops, ...win]) this.rep.play(op);
    else {
      this.rep.show(this.view(), [...ops, ...win]);
      // (what they wrote, beside what is held)
      this.status();
    }
  }
  /** A method of the state, run by the server on its copy. What was written before the call is there first. */
  async call(name: string, args: unknown[]): Promise<unknown> {
    this.engine.drain();
    this.flush();
    this.release();
    if (!this.link) throw new Error("offline");
    if (large(name, args)) throw new Error("too large for one call");
    return this.link["invoke"]("call", name, args);
  }
}

/** The connections of a page, by where the state they keep equal is: "" the root's, `"board."` a volume's. */
const clients = new WeakMap<Engine, Map<string, Client>>();
const all = (engine: Engine): Iterable<Client> => clients.get(engine)?.values() ?? [];
/** The engines whose `<wcs-state>` is in the page, its `$connectedCallback` done: a volume that comes now connects at once. */
const up = new WeakSet<Engine>();

function join(engine: Engine, side: Side, state: any, at: string, el: any): void {
  const decl = state.$remote;
  if (!decl) return;
  if (!connect || !(Array.isArray(decl["paths"]) || decl["windows"]))
    raiseError("$remote needs paths or windows, and installRemote(connect).");
  // (what others write is shown here: a URL of theirs must not run)
  requireFeature("script-guard", "$remote");
  clients.set(engine, (clients.get(engine) ?? new Map()).set(at, new Client(side, state, at, el)));
}

export const remote: Feature = {
  name: "remote",
  hooks,
  install(): void {
    hooks.element = chain(hooks.element, (engine, phase) => {
      if (phase === "mounting") join(engine, engine, engine.target, "", engine.element);
      if (phase === "connected") {
        up.add(engine);
        // (a volume's element may have left the page before)
        for (const c of all(engine)) if (c.el?.isConnected !== false) c.start();
      }
      if (phase === "disconnected") {
        up.delete(engine);
        for (const c of all(engine)) c.stop();
      }
    });
    hooks.volume = chain(hooks.volume, (engine, v, phase) => {
      const at = `${v.path}.`;
      // (the volume's part of the tree as its state.js knows it: paths, rows and refusals are the same as at the root)
      if (phase === "grafted")
        join(engine, {
          get target() { return dig(engine.target, v.path); },
          proxy: v.chroot as any,
          pattern: (p) => engine.pattern(at + p),
          readData: (p, row) => engine.readData(p, row),
          drain: () => engine.drain(),
        }, v.state, at, v.el);
      const c = clients.get(engine)?.get(at);
      if (phase === "disconnected") c?.rest();
      else if (up.has(engine) && v.el.isConnected) c?.start();
    });
    hooks.written = chain(hooks.written, (engine, p, row) => {
      for (const c of all(engine)) c.rep.written(p, row);
    });
    hooks.drained = chain(hooks.drained, (engine) => {
      for (const c of all(engine)) c.flush();
    });
    // `await this.$remoteCall("checkout", …)`: the server of the state it is written in; a volume without one asks the root's
    hooks.dollar = first(known, hooks.dollar, (engine, k, at) => {
      const of = clients.get(engine);
      return k === "$remoteCall" ? (name: string, ...a: unknown[]) => (of!.get(`${at}.`) ?? of!.get("")!).call(name, a) : undefined;
    });
  },
};
export function installRemote(c: Connect): void {
  connect = c;
}
export default remote;
