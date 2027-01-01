/**
 * Who may change what. The rules are asked about what a batch would CHANGE (the shared part before and
 * after it), never about what the batch says it does: however a client words an operation, the same change meets the same rule.
 *
 *   write: { "title": ({ user }) => user.role === "admin",
 *            "items.*": { add: ({ user, next }) => next.owner === user.id, change: true, remove: ({ user, row }) => row.owner === user.id },
 *            "items.*.owner": false }
 *
 *   write: ["cart.items", "!cart.items.*.price"]     the short form: what may be written, and what in it may not, by anyone who is let in
 *
 * The longest rule a change is under decides. No rule: read-only. Only `true` allows; a string is the reason shown to that user.
 */
import { raiseError } from "../parser/raiseError";
import { clone, key, merge, type Op, type Step } from "../remote/doc";
import { Refusal, type CommandShape, type Shape } from "./boundary";
import { under, type Paths } from "../remote/paths";

export type Kind = "add" | "change" | "remove" | "move";
export interface Asked {
  user: any;
  kind: Kind;
  path: string;
  row: any;
  next: any;
  was: unknown;
  value: unknown;
  /** The server's state before the change, getters and its own fields included: who may do it is asked of this one. */
  state: any;
  /** ... and as it would be after the whole change: for what has to hold then (a total, a number of rows). */
  after: any;
}
export type Check<A> = boolean | ((a: A) => unknown);
export type Rule = Check<Asked> | { [K in Kind]?: Check<Asked> };
export interface Command extends CommandShape {
  allow: Check<{ user: any; args: unknown[]; state: any }>;
  run?(
    state: any,
    by: { user: any; args: unknown[]; refuse(why: string): never; write<R>(fn: (state: any) => R): R | Promise<R> },
  ): unknown;
}
export interface Access {
  /** What the shared paths, and nothing else, can hold (boundary.ts). */
  shape: Shape;
  write?: Record<string, Rule> | readonly string[];
  commands?: Record<string, Command["allow"] | Command>;
  /** What of `user` the pages may see (it goes to the status path). */
  profile?(user: any): unknown;
}

const plain = (v: any): boolean => v !== null && typeof v === "object" && !Array.isArray(v);
const isKey = (k: unknown): boolean => typeof k === "string" || typeof k === "number";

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

/** Whether anything is at `segs` in `v` (`*`: in any row). */
const holds = (v: any, [s, ...rest]: string[]): boolean =>
  v == null
    ? false
    : s === undefined || s === ""
      ? true
      : s === "*"
        ? Array.isArray(v) && v.some((r) => holds(r, rest))
        : holds(v[s], rest);

export class Judge {
  private readonly rules: [string, Rule][];
  /** The `!paths` of the short form: a new row comes without them, too. */
  private readonly closed: string[] = [];
  /** `guard`: a value of the shared part as a rule may read it (boundary.ts). */
  constructor(
    access: Access,
    private readonly paths: Paths,
    private readonly guard: (path: string, v: unknown) => any,
  ) {
    const write = access["write"] ?? {};
    if (Array.isArray(write)) this.closed = write.filter((p) => p[0] === "!").map((p) => p.slice(1));
    this.rules = (
      Array.isArray(write)
        ? write.map((p): [string, Rule] => (p[0] === "!" ? [p.slice(1), false] : [p, true]))
        : Object.entries(write as Record<string, Rule>)
    ).sort((a, b) => b[0].length - a[0].length);
    for (const [p, r] of this.rules) {
      const segs = p.split(".");
      if (paths.cover(p) !== "in") raiseError(`access: "${p}" is not a shared path.`);
      segs.forEach((s, i) => {
        if (s === "*" && !paths.keyed.has(segs.slice(0, i).join(".")))
          raiseError(`access: "${p}" needs $listKeys "${segs.slice(0, i).join(".")}": a row is found by its key.`);
      });
      if (plain(r)) {
        if (!p.endsWith(".*")) raiseError(`access: "${p}": add / change / remove are for rows ("….*").`);
        for (const k of Object.keys(r)) if (!["add", "change", "remove", "move"].includes(k)) raiseError(`access: "${p}": unknown "${k}".`);
      }
    }
  }
  /** Why `user` may not turn `before` into `next`, or undefined. `later`: the state with `next` in it, made for a rule that reads it. */
  judge(before: any, next: any, user: any, state: any, later: () => any): string | undefined {
    const rows: [any, any][] = [];
    const ask = (path: string, kind: Kind, was: unknown, value: unknown): string | undefined => {
      const found = this.rules.find(([p]) => under(path, p));
      if (!found) return `read-only: ${path}`;
      const [p, rule] = found,
        k = p === path ? kind : "change";
      const [row, now] = rows[p.split("*").length - 2] ?? [],
        at = p.slice(0, p.lastIndexOf("*") + 1),
        of = (v: unknown): any => (at ? this.guard(at, v) : v);
      const v = verdict(plain(rule) ? (rule as any)[k] : (rule as Check<Asked>), {
        "user": user,
        "kind": k,
        "path": path,
        "row": of(row),
        "next": of(now),
        "was": this.guard(path, was),
        "value": this.guard(path, value),
        "state": state,
        get "after"() {
          return later();
        },
      });
      if (v !== true) return v || `refused: ${path}`;
      if (kind === "add")
        for (const c of this.closed) if (under(c, path) && holds(value, c.slice(path.length + 1).split("."))) return `read-only: ${c}`;
      return;
    };
    const walk = (path: string, b: any, a: any): string | undefined => {
      if (b === a) return;
      const f = this.paths.keyed.get(path);
      if (f && (Array.isArray(b) || Array.isArray(a))) {
        const why = !Array.isArray(b) || !Array.isArray(a) ? ask(path, "change", b, a) : undefined;
        if (why) return why;
        const old = new Map<unknown, any>((Array.isArray(b) ? b : []).map((r: any) => [r?.[f], r])),
          now = Array.isArray(a) ? a : [],
          seen = new Set();
        const row = (kind: Kind | null, was: any, r: any): string | undefined => {
          rows.push([was, r]);
          try {
            return kind ? ask(`${path}.*`, kind, was, r) : walk(`${path}.*`, was, r);
          } finally {
            rows.pop();
          }
        };
        for (const r of now) {
          const k = r?.[f];
          if (!isKey(k) || seen.has(k)) return `a row needs a key of its own: ${path}`;
          seen.add(k);
          const e = old.has(k) ? row(null, old.get(k), r) : row("add", undefined, r);
          if (e) return e;
        }
        for (const [k, r] of old)
          if (!seen.has(k)) {
            const e = row("remove", r, undefined);
            if (e) return e;
          }
        const kept = [...old.keys()].filter((k) => seen.has(k));
        let i = 0;
        for (const r of now) if (old.has(r[f]) && r[f] !== kept[i++]) return row("move", old.get(r[f]), r);
        return;
      }
      if (!plain(b) || !plain(a)) {
        if (JSON.stringify(b) === JSON.stringify(a)) return;
        const why = ask(path, "change", b, a);
        if (why || (!plain(b) && !plain(a))) return why;
      }
      const o = plain(b) ? b : {},
        n = plain(a) ? a : {};
      for (const k of new Set([...Object.keys(o), ...Object.keys(n)])) {
        const e = walk(path ? `${path}.${k}` : k, o[k], n[k]);
        if (e) return e;
      }
    };
    return walk("", before, next);
  }
  /** Whether `user` may call it: `true`, or a Refusal. */
  allowed(name: string, c: Command, user: any, args: unknown[], state: any): void {
    const v = verdict(c["allow"], { "user": user, "args": args, "state": state });
    if (v !== true) throw new Refusal(v || `refused: ${name}`);
  }
}
/** The declared commands. A name is looked up here and nowhere else. */
export const commandsOf = (access: Access): Map<string, Command> =>
  new Map(Object.entries(access["commands"] ?? {}).map(([n, c]) => [n, plain(c) ? (c as Command) : { "allow": c as Command["allow"] }]));
