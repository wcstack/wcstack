/**
 * Which paths are kept equal: `["title", "user.name", "items", "!items.*.editing", "rows.*.done"]`.
 * - a fixed path: the value there and everything under it
 * - `!path`: left out of it, on each side its own
 * - a path with one `*`: that field of the rows both sides have (by the `$listKeys` key); the list itself is not shared
 */
import { raiseError } from "../parser/raiseError";
import { clone, key } from "./doc";

export const under = (p: string, q: string): boolean => p === q || q === "" || p.startsWith(q + ".");
export interface Partial {
  list: string;
  field: string;
  path: string;
  key: string;
}

export class Paths {
  readonly fixed: string[] = [];
  readonly partial: Partial[] = [];
  private readonly out: string[] = [];
  /** The server's: only what the declared shape has goes out, and what it lacks is not lost when a page writes. */
  gate: { has(path: string): boolean; give(path: string, v: any): any; keep(path: string, v: any, mine: any): any } | null = null;
  constructor(
    decl: readonly string[],
    readonly keyed: Map<string, string>,
  ) {
    for (const p of decl) {
      if (p[0] === "!") {
        this.out.push(p.slice(1));
        continue;
      }
      const i = p.indexOf(".*.");
      if (i < 0) {
        this.fixed.push(p);
        continue;
      }
      const list = p.slice(0, i),
        field = p.slice(i + 3),
        k = keyed.get(list);
      if (field.includes("*")) raiseError(`$remote "${p}": one "*" at most.`);
      if (!k) raiseError(`$remote "${p}" needs $listKeys "${list}": a row is found by its key.`);
      this.partial.push({ list, field, path: p, key: k });
    }
  }
  /** Whether a write at `path` is shared: whole ("in"), only something under it ("above"), or not. */
  cover(path: string): "in" | "above" | "no" {
    if (this.out.some((e) => under(path, e))) return "no";
    if (this.fixed.some((i) => under(path, i)) || this.partial.some((i) => under(path, i.path))) return "in";
    return this.fixed.some((i) => under(i, path)) || this.partial.some((i) => under(i.path, path)) ? "above" : "no";
  }
  /** A copy of the value at `path` without what is left out. */
  strip(v: any, path: string): any {
    const c = clone(v);
    for (const e of this.out) if (under(e, path) && e !== path) this.walk(c, null, e.slice(path.length + 1).split("."), path, false);
    return this.gate ? this.gate.give(path, c) : c;
  }
  /** Whether `v`, for `path`, has something that is left out. */
  mixed(v: any, path: string): boolean {
    const out = this.out.filter((e) => under(e, path) && e !== path);
    if (!out.length || v === null || typeof v !== "object") return false;
    const c = clone(v);
    for (const e of out) this.walk(c, null, e.slice(path.length + 1).split("."), path, false);
    return JSON.stringify(c) !== JSON.stringify(v);
  }
  /** `v` for `path`, with what is left out taken from what this side has there. */
  graft(v: any, local: any, path: string): any {
    for (const e of this.out) if (under(e, path) && e !== path) this.walk(v, local, e.slice(path.length + 1).split("."), path, true);
    return this.gate ? this.gate.keep(path, v, local) : v;
  }
  private walk(v: any, l: any, segs: string[], path: string, take: boolean): void {
    if (v === null || typeof v !== "object") return;
    const [s, ...rest] = segs;
    if (s === "*") {
      const f = this.keyed.get(path);
      if (Array.isArray(v)) v.forEach((r, i) => this.walk(r, l?.[(f ? key(l, [f, r?.[f]]) : i) as number], rest, `${path}.*`, take));
    } else if (rest.length > 0) this.walk(v[s], l?.[s], rest, `${path}.${s}`, take);
    else if (!take) delete v[s];
    else if (l !== null && typeof l === "object" && s in l) v[s] = l[s];
  }
}
export const dig = (o: any, path: string): any => path.split(".").reduce((v, s) => v?.[s], o);
export function plant(o: any, path: string, v: unknown): void {
  const segs = path.split(".");
  const last = segs.pop()!;
  for (const s of segs) o = o[s] ??= {};
  o[last] = v;
}
