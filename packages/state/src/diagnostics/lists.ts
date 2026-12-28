import type { Engine } from "../engine";
import type { Pattern } from "../pattern";
import { config } from "../config";
import type { StateList, StateRow } from "../list";
import { LINT_HINT } from "./guidance";
import { was } from "./messages";
import { boundIn, classOf, memberOf, textsOf, warn } from "./shared";

// ---------------------------------------------------------------- for: over a value that is not an array

/** The lists already told about, by pattern. */
const toldLists = new WeakSet<Pattern>();

/**
 * A list a `for:` renders whose value is neither an array nor null / undefined: it renders no rows, without a
 * word (a number written through createStateAsync — docs/seam-apps.md, homeroom). Said once per list path, with
 * the lint's code for the same mistake. Looked at when a list syncs to a value that changes its rows (its first
 * value, and one that replaces an array: listSynced), and, after each drain, for the lists outside any row (one
 * that replaces null or another value that was not an array). A list in a row whose value was null and then is
 * not an array is not seen: its sync calls no hook (`reconcile` finds nothing changed).
 */
export function listValue(engine: Engine, l: StateList): void {
  const p = l.pattern;
  if (toldLists.has(p) || l.rows.length > 0) return;
  let v: unknown;
  try {
    v = engine.readUntracked(p, l.parentRow);
  } catch {
    // (a list whose path fails to read is its for binding's failure, reported already)
    return;
  }
  if (v == null || Array.isArray(v)) return;
  // (a list syncs before the view that renders it takes it: looked at once the walk that made it is done)
  queueMicrotask(() => {
    if (l.view === null || toldLists.has(p)) return;
    toldLists.add(p);
    warn(`[wcs/binding-type-expectation] "for: ${p.path}" needs an array, not ${was(v)}: it renders no rows (null and undefined render none on purpose).${LINT_HINT}`);
  });
}

// ---------------------------------------------------------------- one object in two arrays (F26, #401)

/** The rows of the data lists (neither a getter's nor under one), by their item, per engine. */
const rowsByItem = new WeakMap<Engine, WeakMap<object, StateRow[]>>();
/** The pairs of list paths told about, per engine. */
const toldShared = new WeakMap<Engine, Set<string>>();

/**
 * A data list synced: its rows are filed under their items. A row that left, or took another item since, is
 * passed over when read; an item in one row only keeps an array of one.
 */
export function fileRows(engine: Engine, l: StateList): void {
  if (l.pattern.getter || l.pattern.underGetter) return;
  let byItem = rowsByItem.get(engine);
  if (!byItem) rowsByItem.set(engine, (byItem = new WeakMap()));
  for (const r of l.rows) {
    const o = r.item;
    if (o === null || typeof o != "object") continue;
    const rows = byItem.get(o);
    if (!rows) byItem.set(o, [r]);
    else if (!rows.includes(r)) byItem.set(o, [...rows.filter((x) => x.alive && x.item === o), r]);
  }
}

/**
 * A list synced whose items all carry an id: since 5.0 its rows are matched by it (list.ts byIds), but only while no
 * two items share one — then it is matched by reference, as up to 4.x, and a list fetched again draws every row
 * again (org-planner, mistake 12). Said once per list path (in toldLists: a list told it is not an array has no rows).
 */
export function duplicateIds(_engine: Engine, l: StateList): void {
  const p = l.pattern;
  if (toldLists.has(p)) return;
  const seen = new Set<unknown>();
  for (const r of l.rows) {
    const id = (r.item as { id?: unknown } | null)?.id;
    if (id == null) return;
    if (seen.has(id)) {
      toldLists.add(p);
      warn(`[wcs/duplicate-row-id] "${p.path}" has two rows with the id ${JSON.stringify(id)}: they are matched by reference, not by id — a list fetched again draws them all again.`);
      return;
    }
    seen.add(id);
  }
}

/** A concrete path: `pattern`'s wildcards filled with `idx`. */
const at = (pattern: Pattern, idx: number[]): string => {
  let i = 0;
  return pattern.path.replace(/\*/g, () => `${idx[i++]}`);
};

/**
 * A write into the item of a data list's row. The engine reaches the lists over the same array and those a
 * getter connects; the row of another array holding the same object is not reached — its bindings, its row
 * getters and a `$getAll` over those getters keep the old value; a read of its keys, a `$getAll` over them
 * included, sees the new one (F26, the known limitation of 4.x). Said once per pair of list paths.
 */
export function sharedWrite(engine: Engine, p: Pattern, row: StateRow | null, _old: unknown, _value: unknown, direct: boolean): void {
  if (!row || !direct || p.last === "*") return;
  const l = row.list;
  const o = row.item;
  if (l.pattern.getter || l.pattern.underGetter || o === null || typeof o != "object") return;
  const other = rowsByItem.get(engine)?.get(o)?.find((x) => x.alive && x.item === o && x.list.arr !== l.arr);
  if (!other) return;
  const key = `${l.pattern.path} ${other.list.pattern.path}`;
  const told = toldShared.get(engine) ?? new Set<string>();
  if (told.has(key)) return;
  toldShared.set(engine, told.add(key));
  const list = at(other.list.pattern, engine.indexesOf(other.list.parentRow));
  warn(`[wcs/shared-object-two-arrays] "${at(p, engine.indexesOf(row))}" was written in an object that is also "${list}.${other.index}", in another array: the write does not reach it there — its bindings, its row getters and a $getAll over those getters keep the old value (#401). Put a copy in each array, or call $postUpdate("${list}") after the write.`);
}

/** The paths a write of `true` was looked at for: once per path. */
const setTrue = new WeakSet<Pattern>();

/**
 * Code writes `true` to a path only an element's output is bound to: the element tells the state there and is never
 * told, so nothing starts (#834: a third party's `trigger`, declared as a property and not as an input). The rule is the
 * lint's (outputPathValidator.ts), which reads only the declarations it can find: `true` alone — putting an output back
 * is a way to clear it — and no word when something takes the path as its own: an input, a native two-way binding, an
 * element with no declaration (yet). A path that is shown elsewhere too is told: the page then says what the element
 * did not do. Looked for in the page's markup, where a row's and a branch's elements have no `data-wcs`: not seen.
 */
export function outputWritten(engine: Engine, p: Pattern, _row: unknown, _old: unknown, value: unknown, direct: boolean, element?: boolean): void {
  if (value !== true || !direct || element || p.depth > 0 || !engine.root || setTrue.has(p)) return;
  setTrue.add(p);
  const attr = config.bindAttributeName;
  let bound = "";
  for (const x of boundIn(engine.root as ParentNode)) {
    if (x.closest(`[${attr}-ignore]`) !== null) continue;
    for (const b of textsOf(x.getAttribute(attr)) ?? []) {
      const spread = b.bindingType === "spread";
      const name = spread ? p.last : b.propSegments[0];
      if (p.path !== (spread ? `${b.statePathName}.${name}` : b.statePathName) || b.propSegments.length > 1) continue;
      if (!x.localName.includes("-")) {
        if (/^(?:value|checked|radio$)/.test(name)) return;
        continue;
      }
      const decl = classOf(x)?.wcBindable;
      if (!decl || memberOf(decl.inputs, name)) return;
      if (memberOf(decl.properties, name)) bound ||= `<${x.localName}>'s output "${name}"`;
    }
  }
  if (bound) warn(`[wcs/output-path-written] "${p.path}" was set to true, but it is bound to ${bound}: the element is not told. Use its command, or have its author declare an input.`);
}
