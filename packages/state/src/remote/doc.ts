/**
 * The operations two copies of a state exchange, on plain JSON data (no engine, no DOM).
 * An address is a path whose `*` is a row: its index, or `[field, key]` where `$listKeys` names a key — a row another
 * client moved is still the same row.
 */
export type Step = string | number | [field: string, key: unknown];
/** Set a value: `["=", at, value]` (no value: undefined). */
export type SetOp = ["=", Step[], unknown?];
/** Change a keyed list: rows removed, rows added (each after a key, null: first), and the order when kept rows moved. */
export type ListOp = ["~", Step[], string, unknown[], [after: unknown, row: any][], unknown[]?];
export type Op = SetOp | ListOp;

/** How the reason begins when a change was made on a value that is not there any more: the page keeps what it wrote (`guard`). */
export const CHANGED = "changed by somebody else meanwhile";

const FORBIDDEN = new Set(["__proto__", "prototype", "constructor"]);

/** The position of a step in `v` (-1 / undefined: not there). */
export function key(v: any, s: Step): string | number | undefined {
  if (Array.isArray(s)) {
    const i = Array.isArray(v) ? v.findIndex((r) => r?.[s[0]] === s[1]) : -1;
    return i < 0 ? undefined : i;
  }
  if (typeof s === "number") return Array.isArray(v) && s >= 0 && s < v.length ? s : undefined;
  return FORBIDDEN.has(s) ? undefined : s;
}

/** Rows of `cur` after `op`: a function of the two only, so that every copy gets the same. */
export function merge(cur: readonly any[], op: ListOp): any[] {
  const [, , field, del, put, order] = op;
  const gone = new Set(del);
  let out = cur.filter((r) => !gone.has(r?.[field]));
  if (order) {
    // the sender's order for the rows it knew; a row it did not know stays after the row it was after
    const pos = new Map(order.map((k, i) => [k, i]));
    const groups = new Map<unknown, any[]>();
    let head: unknown = null;
    for (const r of out) {
      if (pos.has(r[field])) head = r[field];
      const g = groups.get(head);
      if (g) g.push(r);
      else groups.set(head, [r]);
    }
    out = [...(groups.get(null) ?? []), ...order.flatMap((k) => groups.get(k) ?? [])];
  }
  if (put.length === 0) return out;
  // (a chain, not an array: thousands of rows are put in one message, and each is one step)
  interface Link {
    row: any;
    next: Link | null;
  }
  const top: Link = { row: null, next: null },
    at = new Map<unknown, Link>();
  let end = top;
  for (const row of out) {
    const l: Link = { row, next: null };
    end = end.next = l;
    if (!at.has(row?.[field])) at.set(row?.[field], l);
  }
  for (const [after, row] of put) {
    if (at.has(row[field])) continue;
    const l = after === null ? top : (at.get(after) ?? end),
      link: Link = { row, next: l.next };
    l.next = link;
    if (l === end) end = link;
    at.set(row[field], link);
  }
  out = [];
  for (let l = top.next; l; l = l.next) out.push(l.row);
  return out;
}

/** The operation from the keys a list had to the rows it has. */
export function diff(at: Step[], field: string, before: readonly unknown[], rows: readonly any[]): ListOp | null {
  const now = rows.map((r) => r[field]);
  const had = new Set(before);
  const has = new Set(now);
  const del = before.filter((k) => !has.has(k));
  const put: [unknown, any][] = [];
  rows.forEach((r, i) => {
    if (!had.has(now[i])) put.push([i ? now[i - 1] : null, r]);
  });
  const kept = before.filter((k) => has.has(k));
  const moved = now.filter((k) => had.has(k)).some((k, i) => k !== kept[i]);
  if (!moved && del.length === 0 && put.length === 0) return null;
  return moved ? ["~", at, field, del, put, now] : ["~", at, field, del, put];
}

export const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The operations from the rows (or the value) a place had to what it has now: a row that stayed is changed field by field. */
export function changes(at: Step[], field: string | undefined, was: any, now: any): Op[] {
  if (!field || !Array.isArray(was) || !Array.isArray(now)) return same(was, now) ? [] : now === undefined ? [["=", at]] : [["=", at, now]];
  const ops: Op[] = [],
    op = diff(
      at,
      field,
      was.map((r) => r[field]),
      now,
    ),
    old = new Map(was.map((r) => [r[field], r]));
  if (op) ops.push(op);
  for (const r of now) {
    const o = old.get(r[field]),
      to: Step = [field, r[field]];
    if (o && o !== r)
      for (const f of new Set([...Object.keys(o), ...Object.keys(r)]))
        if (!same(o[f], r[f])) ops.push(r[f] === undefined ? ["=", [...at, to, f]] : ["=", [...at, to, f], r[f]]);
  }
  return ops;
}

/** Applies `op` to a document. False: its row or object is gone (a delete wins over a change under it). */
export function apply(doc: any, op: Op): boolean {
  const at = op[1];
  let o = doc;
  for (let i = 0; i < at.length - 1; i++) {
    const k = key(o, at[i]);
    if (k === undefined || o === null || typeof o !== "object" || !Object.hasOwn(o, k)) return false;
    o = o[k];
  }
  const k = key(o, at[at.length - 1]);
  if (k === undefined || o === null || typeof o !== "object") return false;
  if (op[0] === "=") o[k] = op.length > 2 ? clone(op[2]) : undefined;
  else {
    if (!Array.isArray(o[k])) return false;
    o[k] = merge(o[k], clone(op) as ListOp);
  }
  return true;
}

export const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** What is at `at` in `doc`; undefined: nothing, or its row is gone. */
export function valueAt(doc: any, at: readonly Step[]): unknown {
  for (const s of at) {
    const k = key(doc, s);
    if (k === undefined || doc === null || typeof doc !== "object" || !Object.hasOwn(doc, k)) return undefined;
    doc = doc[k];
  }
  return doc;
}
/** A short mark of a value: two are the same when their marks are, whatever order their fields were written in. Not a secret, and no proof. */
export function mark(v: unknown): string {
  const text =
    JSON.stringify(v, (_, x) =>
      x !== null && typeof x === "object" && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
        : x,
    ) ?? "";
  let a = 0xdeadbeef,
    b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}
/** What `ops` were made on, in marks: the value each writes over, the keys each list had. */
export const marks = (doc: any, ops: readonly Op[]): string[] =>
  ops.map((o) => {
    const v = valueAt(doc, o[1]);
    return mark(o[0] === "~" && Array.isArray(v) ? v.map((r) => r?.[o[2]]) : v);
  });

/** Why a value cannot cross as JSON (its path), or undefined. */
export function notJson(v: unknown, at = ""): string | undefined {
  if (v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const e = notJson(v[i], `${at}.${i}`);
      if (e !== undefined) return e;
    }
    return;
  }
  const proto = typeof v === "object" && Object.getPrototypeOf(v);
  if (proto === Object.prototype || proto === null) {
    for (const k of Object.keys(v as object)) {
      const e = notJson((v as any)[k], `${at}.${k}`);
      if (e !== undefined) return e;
    }
    return;
  }
  return at || "(the value)";
}

/** What a session on the server is to its connection (hub/server.ts StateSession): a page calls these and hears that. */
export const DECLARATION = {
  "protocol": "wc-bindable",
  "version": 1,
  "properties": [{ "name": "patch", "event": "wcs-state:patch" }],
  "commands": [
    { "name": "open", "async": true },
    { "name": "push", "async": true },
    { "name": "call", "async": true },
    { "name": "window", "async": true },
  ],
} as const;
