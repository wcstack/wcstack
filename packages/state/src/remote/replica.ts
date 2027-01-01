/** One engine kept equal, at the named paths, to a document others change too (client and server). */
import type { Engine } from "../engine";
import type { Pattern } from "../pattern";
import { rowAt } from "../engine";
import type { StateRow } from "../list";
import { apply, clone, diff, key, merge, notJson, valueAt, type Op, type Step } from "./doc";
import { raiseError } from "../parser/raiseError";
import { dig, Paths, plant, under, type Partial } from "./paths";

export const patternOf = (at: readonly Step[]): string => at.map((s) => (typeof s === "string" ? s : "*")).join(".");

export class Replica {
  /** The shared part of the state, as last agreed. */
  agreed: Record<string, any>;
  readonly paths: Paths;
  private readonly keyed = new Map<string, string>();
  private readonly touchedAt = new Map<Pattern, Set<StateRow | null>>();
  /** Writing what the other side sent: not to be sent back. */
  private quiet = false;
  constructor(
    readonly engine: Engine,
    target: any,
    paths: readonly string[],
    private readonly server: boolean,
    gate: Paths["gate"] = null,
  ) {
    for (const [path, k] of Object.entries(target.$listKeys ?? {})) if (typeof k === "string") this.keyed.set(path, k);
    this.paths = new Paths(paths, this.keyed);
    this.paths.gate = gate;
    // (what each side computes is not written: it would be sent once, as it was at the start)
    for (const p of [...this.paths.fixed, ...this.paths.partial.map((u) => u.path)])
      if (engine.pattern(p).getter) raiseError(`$remote "${p}" is computed: share what it is computed from.`);
    this.agreed = this.project();
  }
  /** The shared part of the engine's state now. */
  project(): Record<string, any> {
    const out: Record<string, any> = {},
      t = this.engine.target;
    for (const p of this.paths.fixed) {
      const v = dig(t, p);
      plant(out, p, v === undefined ? undefined : this.paths.strip(v, p));
    }
    for (const u of this.paths.partial) if (Array.isArray(dig(t, u.list))) plant(out, u.list, this.rowsOf(u.list));
    return out;
  }
  /** The rows of a list that is shared only by its fields: the key and those. */
  private rowsOf(list: string): any[] {
    const us = this.paths.partial.filter((u) => u.list === list);
    return ((dig(this.engine.target, list) as any[]) ?? []).map((r) => {
      const o: any = { [us[0].key]: r[us[0].key] };
      // (with the objects a field is in, or a value that comes later would have no place)
      for (const u of us) plant(o, u.field, this.paths.strip(dig(r, u.field), u.path));
      return o;
    });
  }
  written(p: Pattern, row: StateRow | null): void {
    if (this.quiet || p.getter || p.setter || p.underGetter) return;
    if (this.paths.cover(p.path) === "no") return;
    // (a position names another row once somebody else took one away: a list without a key is written whole)
    let whole: Pattern | null = null;
    for (let q: Pattern | null = p; q; q = q.parent) if (q.last === "*" && !this.keyed.has(q.parent!.path)) whole = q.parent;
    if (whole) return this.touch(whole, rowAt(row, whole.depth));
    this.touch(p, row);
    // a row replaced whole may have another key
    if (p.last === "*") this.touch(p.parent!, rowAt(row, p.depth - 1));
  }
  private touch(p: Pattern, row: StateRow | null): void {
    let s = this.touchedAt.get(p);
    if (!s) this.touchedAt.set(p, (s = new Set()));
    s.add(row);
  }
  private address(p: Pattern, row: StateRow | null): Step[] | null {
    const out: Step[] = [];
    let depth = 0;
    for (const s of p.path.split(".")) {
      if (s !== "*") {
        out.push(s);
        continue;
      }
      const r = rowAt(row, ++depth);
      if (!r || !r.alive) return null;
      // (`written` goes no further than a list without a key)
      const f = this.keyed.get(r.list.pattern.path)!;
      out.push([f, (r.item as any)?.[f]]);
    }
    return out;
  }
  /** What the engine's writes since the last call come to. `view`: the shared part as this side last had it. */
  collect(view: () => any, beside: string[] = []): Op[] {
    if (this.touchedAt.size === 0) return [];
    const lists = new Set<string>();
    // a write above shared paths is a write of each of them
    for (const [p, rows] of [...this.touchedAt]) {
      if (this.paths.cover(p.path) !== "above") continue;
      this.touchedAt.delete(p);
      if (p.depth === 0) for (const f of this.paths.fixed) if (under(f, p.path)) this.touch(this.engine.pattern(f), null);
      for (const u of this.paths.partial) {
        if (!under(u.path, p.path)) continue;
        // (an object of a row the page has is written; the row itself, or the list, is loaded)
        if (!this.server && p.path.startsWith(`${u.list}.*.`)) for (const row of rows) this.touch(this.engine.pattern(u.path), row);
        else lists.add(u.list);
      }
    }
    const ops: Op[] = [];
    const whole: string[] = [];
    const doc = view();
    // (the server's own field in a shared object: to be saved, not to be sent — not even its name)
    if (this.paths.gate)
      for (const p of [...this.touchedAt.keys()])
        if (!this.paths.gate.has(p.path) && this.paths.cover(p.path) === "in") {
          beside.push(p.path);
          this.touchedAt.delete(p);
        }
    // (such a list as a whole: a page loaded it, what $listKeys wrote into its rows too; the server's goes out by `fields`)
    for (const p of [...this.touchedAt.keys()])
      if (this.paths.partial.some((u) => lists.has(u.list) && under(p.path, u.path))) this.touchedAt.delete(p);
    for (const p of [...this.touchedAt.keys()].sort((a, b) => a.path.split(".").length - b.path.split(".").length)) {
      for (const row of this.touchedAt.get(p)!) {
        const at = this.address(p, row);
        if (!at) continue;
        const id = at.map((s) => JSON.stringify(s) + "/").join("");
        if (whole.some((w) => id.startsWith(w))) continue;
        const raw = this.engine.readData(p, row);
        const bad = raw === undefined ? undefined : notJson(raw);
        if (bad !== undefined) {
          console.error(`[@wcstack/state] remote: "${p.path}" was not sent: ${bad} is not JSON data`);
          continue;
        }
        const v = this.paths.strip(raw, p.path);
        const f = this.keyed.get(p.path);
        if (f && Array.isArray(v)) {
          let old = doc;
          for (const s of at) old = old?.[key(old, s) as any];
          if (Array.isArray(old)) {
            const op = diff(
              at,
              f,
              old.map((r) => r[f]),
              v,
            );
            if (op) ops.push(op);
            continue;
          }
        }
        whole.push(id);
        ops.push(v === undefined ? ["=", at] : ["=", at, v]);
      }
    }
    this.touchedAt.clear();
    for (const l of lists)
      if (this.server) this.fields(l, dig(doc, l), ops);
      else this.overlay(l, dig(doc, l));
    return ops;
  }
  /** The server wrote a list shared by its fields: its rows and their fields are the clients' to know. */
  private fields(list: string, old: any, ops: Op[]): void {
    const us = this.paths.partial.filter((u) => u.list === list),
      k = us[0].key,
      at = list.split("."),
      now = this.rowsOf(list);
    if (!Array.isArray(old)) {
      ops.push(["=", at, now]);
      return;
    }
    const op = diff(
      at,
      k,
      old.map((r) => r[k]),
      now,
    );
    if (op) ops.push(op);
    for (const r of now) {
      const o = old.find((x) => x[k] === r[k]);
      if (o)
        for (const u of us) {
          const a = dig(o, u.field),
            b = dig(r, u.field),
            to: Step[] = [...at, [k, r[k]], ...u.field.split(".")];
          if (JSON.stringify(a) !== JSON.stringify(b)) ops.push(b === undefined ? ["=", to] : ["=", to, b]);
        }
    }
  }
  /** The rows this page has take the shared fields' values (it loads the list itself). */
  overlay(list: string, shared: any): void {
    if (!Array.isArray(shared)) return;
    for (const u of this.paths.partial) if (u.list === list) for (const r of shared) this.field(u, r);
  }
  private field(u: Partial, r: any): void {
    const v = dig(r, u.field),
      at = v === undefined ? undefined : this.find([...u.list.split("."), [u.key, r[u.key]], ...u.field.split(".")]);
    if (at && JSON.stringify(this.paths.strip(at.now, u.path)) !== JSON.stringify(v)) this.write(u.path, at.idx, v, at.now);
  }
  silently(fn: () => void): void {
    const was = this.quiet;
    this.quiet = true;
    try {
      fn();
    } finally {
      this.quiet = was;
    }
  }
  /**
   * Where `at` is in the engine, and what is there; undefined: its row, or the shared object it is in, is gone. An object that is
   * not shared itself, and not there yet (`user` of `user.name`), is made.
   */
  private find(at: readonly Step[]): { idx: number[]; now: any } | undefined {
    const idx: number[] = [];
    let o: any = this.engine.target;
    for (let n = 0; n < at.length; n++) {
      const k = o === null || typeof o !== "object" ? undefined : key(o, at[n]);
      if (k === undefined) return;
      if (typeof at[n] !== "string") idx.push(k as number);
      const path = patternOf(at.slice(0, n + 1));
      if (o[k] == null && typeof at[n + 1] === "string" && this.paths.cover(path) === "above")
        this.silently(() => this.engine.proxy.$resolve(path, idx, {}));
      o = o[k];
    }
    return { idx, now: o };
  }
  private write(path: string, idx: number[], v: any, local: any): void {
    this.silently(() => this.engine.proxy.$resolve(path, idx, this.paths.graft(clone(v), local, path)));
  }
  /** An agreed operation, written to the engine as the page's code would write it. */
  play(op: Op): void {
    const at = op[1],
      path = patternOf(at);
    if (this.paths.cover(path) === "above") {
      if (op[0] === "~")
        this.overlay(
          path,
          op[4].map((r) => r[1]),
        );
      else this.overlay(path, op[2]);
      return;
    }
    const to = this.find(at);
    if (!to) return;
    if (op[0] === "=") this.write(path, to.idx, op[2], to.now);
    // (the kept rows are the page's own objects: what is left out stays in them)
    else if (Array.isArray(to.now)) this.silently(() => this.engine.proxy.$resolve(path, to.idx, merge(to.now, clone(op))));
  }
  /** Puts what `ops` name back to `doc`, whole. */
  show(doc: any, ops?: readonly Op[]): void {
    const hit = (p: string): boolean =>
      !ops ||
      ops.some((o) => {
        const q = patternOf(o[1]);
        return under(q, p) || under(p, q);
      });
    for (const p of this.paths.fixed)
      if (hit(p)) {
        const v = dig(doc, p),
          local = dig(this.engine.target, p);
        if (JSON.stringify(this.paths.strip(local, p)) !== JSON.stringify(v)) this.write(p, this.find(p.split("."))!.idx, v, local);
      }
    for (const l of new Set(this.paths.partial.filter((u) => hit(u.list) || hit(u.path)).map((u) => u.list))) this.overlay(l, dig(doc, l));
    // (a field that had no value: `overlay` leaves what this side loaded, but this one was written by `ops`)
    for (const o of ops ?? [])
      for (const u of this.paths.partial)
        if (under(patternOf(o[1]), u.path)) {
          const at = o[1].slice(0, u.path.split(".").length),
            to = valueAt(doc, at) === undefined ? this.find(at) : undefined;
          if (to && to.now !== undefined) this.write(u.path, to.idx, undefined, to.now);
        }
  }
  agree(ops: readonly Op[]): void {
    for (const op of ops) apply(this.agreed, op);
  }
}
