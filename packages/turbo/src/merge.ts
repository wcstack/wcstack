// What the server sent again, put into a state the user has been changing (a morphed page refresh).
//
// The rule: what the server changed since it last sent the data is the server's; everything else is the user's.
// Rows are the same row by their `id`, or by position where they have none and the length did not change.
import type { Json } from "./state.js";

type Obj = { [key: string]: Json };
type Write = (path: string, value: Json) => void;

const isObj = (v: Json | undefined): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export const same = (a: Json | undefined, b: Json | undefined): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
};

/** The rows by id; null where one has none, or two have the same. */
function byId(rows: Json[]): Map<Json, Json> | null {
  const map = new Map<Json, Json>();
  for (const row of rows) {
    if (!isObj(row) || row.id === undefined || map.has(row.id)) return null;
    map.set(row.id, row);
  }
  return map;
}

/** `now` with the server's changes from `base` to `next`; `now` itself where there are none. */
export function merge(base: Json | undefined, now: Json, next: Json): Json {
  if (same(base, next) || same(now, next)) return now;
  if (isObj(base) && isObj(now) && isObj(next)) {
    const out: Obj = {};
    for (const key of Object.keys(next)) out[key] = Object.hasOwn(now, key) ? merge(base[key], now[key], next[key]) : next[key];
    // (a key the page added stays, one the server took back goes)
    for (const key of Object.keys(now)) if (!Object.hasOwn(next, key) && !Object.hasOwn(base, key)) out[key] = now[key];
    return out;
  }
  if (Array.isArray(base) && Array.isArray(now) && Array.isArray(next)) {
    const [b, n, x] = [byId(base), byId(now), byId(next)];
    if (b && n && x) {
      const out: Json[] = [];
      for (const [id, row] of x) {
        if (n.has(id)) out.push(merge(b.get(id), n.get(id)!, row));
        // (the user removed it: it stays removed)
        else if (!b.has(id)) out.push(row);
      }
      // (the user added it)
      for (const [id, row] of n) if (!b.has(id) && !x.has(id)) out.push(row);
      return out;
    }
    if (base.length === now.length && base.length === next.length) return next.map((v, i) => merge(base[i], now[i], v));
  }
  return next;
}

/** Writes what differs between `now` and `next` under `path`, as deep as it can: a row that did not change keeps its elements. */
export function writeChanges(path: string, now: Json, next: Json, write: Write): void {
  if (same(now, next)) return;
  if (isObj(now) && isObj(next) && Object.keys(now).every((k) => Object.hasOwn(next, k))) {
    for (const key of Object.keys(next)) {
      // (a key a path cannot name)
      if (!Object.hasOwn(now, key) || /[.*]/.test(key)) return write(path, next);
    }
    for (const key of Object.keys(next)) writeChanges(`${path}.${key}`, now[key], next[key], write);
    return;
  }
  if (Array.isArray(now) && Array.isArray(next) && now.length === next.length) {
    const [n, x] = [byId(now), byId(next)];
    if (!n || !x || same([...n.keys()], [...x.keys()])) {
      next.forEach((v, i) => writeChanges(`${path}.${i}`, now[i], v, write));
      return;
    }
  }
  write(path, next);
}
