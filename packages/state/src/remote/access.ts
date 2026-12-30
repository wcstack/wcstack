/**
 * RESEARCH PROTOTYPE — who may change what. The rules are asked about what a batch would CHANGE (the shared part before and
 * after it), never about what the batch says it does: however a client words an operation, the same change meets the same rule.
 *
 *   write: { "title": ({ user }) => user.role === "admin",
 *            "items.*": { add: ({ user, next }) => next.owner === user.id, change: true, remove: ({ user, row }) => row.owner === user.id },
 *            "items.*.owner": false }
 *
 * The longest rule a change is under decides. No rule: read-only. Only `true` allows; a string is the reason shown to that user.
 */
import { raiseError } from "../parser/raiseError";
import { clone, key, merge, type Op, type Step } from "./doc";
import { under, type Paths } from "./paths";

export type Kind = "add" | "change" | "remove" | "move";
export interface Asked { user: any; kind: Kind; path: string; row: any; next: any; was: unknown; value: unknown; state: any }
export type Check<A> = boolean | ((a: A) => unknown);
export type Rule = Check<Asked> | { [K in Kind]?: Check<Asked> };
export interface Command { allow: Check<{ user: any; args: unknown[]; state: any }>; run?(state: any, by: { user: any; args: unknown[] }): unknown }
export interface Access {
  write?: Record<string, Rule>;
  commands?: Record<string, Command["allow"] | Command>;
  /** What of `user` the pages may see (it goes to the status path). */
  profile?(user: any): unknown;
}

const plain = (v: any): boolean => v !== null && typeof v === "object" && !Array.isArray(v);
const BAD = new Set(["", "*", "__proto__", "prototype", "constructor"]);
const unsafe = (v: any): boolean => v !== null && typeof v === "object" && ((!Array.isArray(v) && Object.hasOwn(v, "__proto__")) || Object.values(v).some(unsafe));

const isKey = (k: unknown): boolean => typeof k === "string" || typeof k === "number";
/** Whether the keyed lists in `v`, the value for `path`, have rows with a key each of their own. */
function fits(v: any, path: string, keyed: Map<string, string>): boolean {
  const f = keyed.get(path);
  if (f) {
    if (v == null) return true;
    if (!Array.isArray(v) || !v.every((r) => plain(r) && isKey(r[f])) || new Set(v.map((r) => r[f])).size !== v.length) return false;
    return v.every((r) => fits(r, `${path}.*`, keyed));
  }
  return !plain(v) || Object.keys(v).every((k) => fits(v[k], `${path}.${k}`, keyed));
}

/** Whether `op` has the one form the client add-on sends for its path. */
export function wellFormed(op: any, keyed: Map<string, string>): boolean {
  if (!Array.isArray(op) || !Array.isArray(op[1]) || op[1].length === 0 || typeof op[1][0] !== "string" || op.slice(2).some(unsafe)) return false;
  let path = "";
  for (const s of op[1] as Step[]) {
    const f = keyed.get(path);
    if (typeof s === "string" ? BAD.has(s) || s.includes(".") || f : Array.isArray(s) ? s.length !== 2 || s[0] !== f || !isKey(s[1]) : f || !Number.isInteger(s) || s < 0) return false;
    path += (path && ".") + (typeof s === "string" ? s : "*");
  }
  const f = keyed.get(path);
  if (op[0] === "=") {
    const last = op[1][op[1].length - 1] as Step, i = path.lastIndexOf(".*.");
    // (a row stays the row it is: its key is not written, and a row put in its place has the same)
    if (i >= 0 && !path.slice(i + 3).includes(".") && keyed.get(path.slice(0, i)) === last) return false;
    if (Array.isArray(last) && !(plain(op[2]) && op[2][last[0]] === last[1])) return false;
    return op.length <= 3 && fits(op[2], path, keyed);
  }
  const row = (r: any): boolean => plain(r) && isKey(r[f!]) && fits(r, `${path}.*`, keyed);
  return op[0] === "~" && f !== undefined && op[2] === f && Array.isArray(op[3]) && Array.isArray(op[4]) && op[4].every((p: any) => Array.isArray(p) && p.length === 2 && row(p[1])) && (op.length < 6 || Array.isArray(op[5]));
}

/** `doc` after `ops`, sharing what they do not touch. */
export function after(doc: any, ops: readonly Op[]): any {
  const set = (o: any, at: Step[], op: Op): any => {
    if (at.length === 0) return op[0] === "=" ? clone(op[2]) : Array.isArray(o) ? merge(o, op) : o;
    // (a name is no way into an array: "1" would be a row no rule sees)
    if (o === null || typeof o !== "object" || (Array.isArray(o) && typeof at[0] === "string")) return o;
    const k = key(o, at[0]);
    if (k === undefined || (at.length > 1 && !Object.hasOwn(o, k))) return o;
    const v = set(o[k], at.slice(1), op);
    if (v === o[k] && (v !== undefined || Object.hasOwn(o, k))) return o;
    const c = Array.isArray(o) ? [...o] : { ...o };
    c[k] = v;
    return c;
  };
  return ops.reduce((d, op) => set(d, op[1], op), doc);
}

const verdict = <A>(c: Check<A> | undefined, a: A): true | string => {
  const v = typeof c === "function" ? c(a) : c;
  if (typeof (v as any)?.then === "function") throw new Error("a rule must answer at once: its promise is not waited for");
  return v === true ? true : typeof v === "string" && v ? v : "";
};

export class Judge {
  private readonly rules: [string, Rule][];
  constructor(private readonly access: Access, private readonly paths: Paths) {
    this.rules = Object.entries(access["write"] ?? {}).sort((a, b) => b[0].length - a[0].length);
    for (const [p, r] of this.rules) {
      const segs = p.split(".");
      if (paths.cover(p) !== "in") raiseError(`access: "${p}" is not a shared path.`);
      segs.forEach((s, i) => { if (s === "*" && !paths.keyed.has(segs.slice(0, i).join("."))) raiseError(`access: "${p}" needs $listKeys "${segs.slice(0, i).join(".")}": a row is found by its key.`); });
      if (plain(r)) {
        if (!p.endsWith(".*")) raiseError(`access: "${p}": add / change / remove are for rows ("….*").`);
        for (const k of Object.keys(r)) if (!["add", "change", "remove", "move"].includes(k)) raiseError(`access: "${p}": unknown "${k}".`);
      }
    }
  }
  /** Why `user` may not turn `before` into `next`, or undefined. */
  judge(before: any, next: any, user: any, state: any): string | undefined {
    const rows: [any, any][] = [];
    const ask = (path: string, kind: Kind, was: unknown, value: unknown): string | undefined => {
      const found = this.rules.find(([p]) => under(path, p));
      if (!found) return `read-only: ${path}`;
      const [p, rule] = found, k = p === path ? kind : "change";
      const [row, now] = rows[p.split("*").length - 2] ?? [];
      const v = verdict(plain(rule) ? (rule as any)[k] : rule as Check<Asked>, { "user": user, "kind": k, "path": path, "row": row, "next": now, "was": was, "value": value, "state": state });
      return v === true ? undefined : v || `refused: ${path}`;
    };
    const walk = (path: string, b: any, a: any): string | undefined => {
      if (b === a) return;
      const f = this.paths.keyed.get(path);
      if (f && (Array.isArray(b) || Array.isArray(a))) {
        const why = !Array.isArray(b) || !Array.isArray(a) ? ask(path, "change", b, a) : undefined;
        if (why) return why;
        const old = new Map<unknown, any>((Array.isArray(b) ? b : []).map((r: any) => [r?.[f], r])), now = Array.isArray(a) ? a : [], seen = new Set();
        const row = (kind: Kind | null, was: any, r: any): string | undefined => {
          rows.push([was, r]);
          try { return kind ? ask(`${path}.*`, kind, was, r) : walk(`${path}.*`, was, r); } finally { rows.pop(); }
        };
        for (const r of now) {
          const k = r?.[f];
          if (!isKey(k) || seen.has(k)) return `a row needs a key of its own: ${path}`;
          seen.add(k);
          const e = old.has(k) ? row(null, old.get(k), r) : row("add", undefined, r);
          if (e) return e;
        }
        for (const [k, r] of old) if (!seen.has(k)) { const e = row("remove", r, undefined); if (e) return e; }
        const kept = [...old.keys()].filter((k) => seen.has(k));
        let i = 0;
        for (const r of now) if (old.has(r[f]) && r[f] !== kept[i++]) return row("move", old.get(r[f]), r);
        return;
      }
      if (!plain(b) || !plain(a)) {
        if (JSON.stringify(b) === JSON.stringify(a)) return;
        // (above every rule: only what is under it is asked)
        const why = this.paths.cover(path) === "in" ? ask(path, "change", b, a) : undefined;
        if (why || (!plain(b) && !plain(a))) return why;
      }
      const o = plain(b) ? b : {}, n = plain(a) ? a : {};
      for (const k of new Set([...Object.keys(o), ...Object.keys(n)])) { const e = walk(path ? `${path}.${k}` : k, o[k], n[k]); if (e) return e; }
    };
    return walk("", before, next);
  }
  command(name: string): Command | undefined {
    const c = Object.hasOwn(this.access["commands"] ?? {}, name) ? this.access["commands"]![name] : undefined;
    return c === undefined ? undefined : plain(c) ? c as Command : { "allow": c as Command["allow"] };
  }
  allowed(c: Command, user: any, args: unknown[], state: any): true | string { return verdict(c["allow"], { "user": user, "args": args, "state": state }); }
}
