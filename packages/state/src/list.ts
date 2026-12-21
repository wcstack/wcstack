import type { Pattern } from "./pattern";
import type { Binding, ForView, RowView } from "./dom/view";

/**
 * One element of a list, owned by its StateList. The row is the whole address of
 * everything under `list.*`: the value (`item`), the position (`index`), the getter
 * cache and the bindings that render it hang off this object — no ledger keyed by an
 * address. Dropping the row drops all of it.
 */
export class StateRow {
  readonly list: StateList;
  index: number;
  item: unknown;
  /** Getter cache by slot (row-level getters of this engine). */
  cache: unknown[] | null = null;
  /** The rendering of this row by its list's first for view (see StateList.extra for the others). */
  view: RowView | null = null;
  /**
   * Binding objects whose location is in this row (pattern depth = this row's depth), wherever
   * they render. Row views' slot bindings are not here: they are reached through the views.
   */
  bindings: Binding[] | null = null;
  /** `$eq` subscriptions of getters evaluated at this row (dropped with the row). */
  eqSubs: import("./engine").EqEntry[] | null = null;
  /** Nested lists under this row, by list pattern. */
  children: Map<Pattern, StateList> | null = null;
  alive = true;

  constructor(list: StateList, index: number, item: unknown) {
    this.list = list;
    this.index = index;
    this.item = item;
  }
}

export class StateList {
  readonly pattern: Pattern;
  readonly parentRow: StateRow | null;
  /** Depth of this list's rows (1 for a root list). */
  readonly depth: number;
  /** The array the rows were last reconciled against. */
  arr: unknown[] | null = null;
  rows: StateRow[] = [];
  /** The first for view that renders this list, if any (its row views are on row.view). */
  view: ForView | null = null;
  /** Further for views rendering the same list (each keeps its row views by row). */
  extra: ForView[] | null = null;
  /** Queued for a view update in the current drain. */
  queued = false;
  /** Its pattern reads through a getter that changed: re-synced at the next drain pass. */
  stale = false;
  /** Another list has the same array (a getter returning it, an index path): writes reach both. */
  shared = false;

  constructor(pattern: Pattern, parentRow: StateRow | null) {
    this.pattern = pattern;
    this.parentRow = parentRow;
    this.depth = pattern.depth + 1;
  }
}

export interface ReconcileHooks {
  /** A kept row changed position. */
  indexChanged(row: StateRow): void;
  /** A kept row takes another item, `item` (one with the `id` of its own — see reconcile): it sets `row.item`. */
  itemChanged(row: StateRow, item: unknown): void;
  /** A row left the list (it marks it dead). */
  rowRemoved(row: StateRow): void;
}

type Bucket = StateRow | StateRow[];

/** The `id` of a plain object (undefined for anything else). */
function idOf(x: unknown): unknown {
  if (x === null || typeof x !== "object") return undefined;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null ? (x as { id?: unknown }).id : undefined;
}

/**
 * The old rows `byItem` still holds, by the `id` of their item — when every item of `arr` is a plain object with an id
 * (not null) no other item has. Otherwise none: such an array is matched by reference only, as up to 4.x, and nothing
 * is said. A row whose item the old array held twice is not handed out by id.
 */
function byIds(arr: unknown[], byItem: Map<unknown, Bucket>): Map<unknown, StateRow> {
  const out = new Map<unknown, StateRow>();
  const seen = new Set<unknown>();
  for (const x of arr) {
    const id = idOf(x);
    if (id == null || seen.has(id)) return out;
    seen.add(id);
  }
  for (const [item, b] of byItem) {
    const id = idOf(item);
    if (id != null && !Array.isArray(b)) out.set(id, b);
  }
  return out;
}

/**
 * Brings `list.rows` in line with `next`, reusing rows by item identity — and, since 5.0, a row whose item is gone for
 * the new item with its `id` (a list fetched again holds new objects with the same ids: byIds). Such a row keeps its
 * DOM and what the page put in it, and takes the new item (itemChanged), as a write of the element would.
 * Returns the previous rows (for $eqIndex re-keying) or null when nothing changed.
 * DOM is not touched here; the list's view catches up in the drain.
 */
export function reconcile(list: StateList, next: unknown, hooks: ReconcileHooks): StateRow[] | null {
  const arr = Array.isArray(next) ? next : EMPTY;
  if (arr === list.arr) return null;
  const old = list.rows;
  const n = arr.length;
  const o = old.length;
  const rows: StateRow[] = new Array(n);
  // rows that take a new item by id, and that item: told after the list holds its new rows (below)
  const changed: unknown[] = [];

  let start = 0;
  while (start < n && start < o && old[start].item === arr[start]) {
    rows[start] = old[start];
    start++;
  }
  let oe = o - 1;
  let ne = n - 1;
  while (oe >= start && ne >= start && old[oe].item === arr[ne]) {
    rows[ne] = old[oe];
    oe--;
    ne--;
  }

  if (start > oe) {
    for (let i = start; i <= ne; i++) rows[i] = new StateRow(list, i, arr[i]);
  } else if (start > ne) {
    for (let i = start; i <= oe; i++) hooks.rowRemoved(old[i]);
  } else {
    // a row whose item is where it was keeps its place: among equal items (a board of 0 / 1), handing
    // the rows out in order would move every one after the first change
    const end = oe < ne ? oe : ne;
    for (let i = start; i <= end; i++) if (old[i].item === arr[i]) rows[i] = old[i];
    const byItem = new Map<unknown, Bucket>();
    // filled from the end, so a bucket hands out its first row with pop(): shift() moves the whole
    // array, and over a long run of equal items the reconcile went quadratic
    for (let i = oe; i >= start; i--) {
      const row = old[i];
      if (i <= end && rows[i] === row) continue;
      const b = byItem.get(row.item);
      if (!b) byItem.set(row.item, row);
      else if (Array.isArray(b)) b.push(row);
      else byItem.set(row.item, [b, row]);
    }
    // made at the first item no old row holds (none while every one is found by reference)
    let byId: Map<unknown, StateRow> | null = null;
    for (let i = start; i <= ne; i++) {
      if (rows[i]) continue;
      const item = arr[i];
      const b = byItem.get(item);
      let row: StateRow | undefined;
      if (b) {
        if (Array.isArray(b)) {
          row = b.pop();
          if (b.length === 0) byItem.delete(item);
        } else {
          row = b;
          byItem.delete(item);
        }
      } else if (byItem.size > 0) {
        // the ids are unique, so a row handed out here is never found by reference too: its old item is not in arr
        row = (byId ??= byIds(arr, byItem)).get(idOf(item));
        if (row) {
          byItem.delete(row.item);
          changed.push(row, item);
        }
      }
      rows[i] = row ?? new StateRow(list, i, item);
    }
    for (const b of byItem.values()) {
      if (Array.isArray(b)) for (const r of b) hooks.rowRemoved(r);
      else hooks.rowRemoved(b);
    }
  }

  // positions: only rows from `start` on can have moved
  for (let i = start; i < n; i++) {
    const row = rows[i];
    if (row.index !== i) {
      row.index = i;
      hooks.indexChanged(row);
    }
  }
  list.rows = rows;
  list.arr = arr;
  // A row taking a new item lands as a write: getters are evaluated again, and one can read this list. Told while the
  // list still held its old array, that read reconciled the list again inside this one, handed a later row its item
  // first, and this one then marked that live row dead (org-planner F11: "The host row of <x> was removed.").
  for (let i = 0; i < changed.length; ) hooks.itemChanged(changed[i++] as StateRow, changed[i++]);
  return old;
}

/** What a list whose value is not an array reconciles against (engine: an index there is a key). */
export const EMPTY: unknown[] = [];
