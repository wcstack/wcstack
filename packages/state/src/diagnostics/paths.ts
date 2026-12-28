import { hooks, type Claimed } from "../hooks";
import type { Engine } from "../engine";
import { parsePath, type Pattern } from "../pattern";
import { config } from "../config";
import type { WcsState } from "../element";
import type { StateList } from "../list";
import { didYouMean, LINT_HINT } from "./guidance";
import { listValue } from "./lists";
import { findDescriptor, keysOf, textsOf, UNDEFINED_AFTER, warn } from "./shared";

// ---------------------------------------------------------------- paths that do not resolve

/** What named a path: a binding, a `$watch` key, a `$postUpdate` call, a getter's read. */
const BINDING = 0;
const WATCH = 1;
const POST = 2;
const READ = 3;
/** Paths bindings, `$watch` keys and `$postUpdate` named, by engine: checked one macrotask later (and after a re-set). */
const named = new WeakMap<Engine, Map<Pattern, number>>();
const checked = new WeakMap<Engine, Set<Pattern>>();
const due = new WeakSet<Engine>();
/** Volumes (`<wcs-state mount>`) whose loading settled: the paths under them are checked from then on. */
const settled = new WeakSet<Element>();
/** A host's pattern a mounted part named: the part's tag, its own path, and the names it has for a key. */
const parts = new WeakMap<Pattern, [string, string, string[]]>();
/** Paths that waited once for the page's elements to be defined. */
const waited = new WeakSet<Pattern>();
/** The missing keys of mounted parts already told. */
const told = new WeakSet<Pattern>();

/**
 * The pattern a path with an explicit index reads through: an index with no `*` after it
 * (`items.0.x`) has an accessor of its own (Engine.markupAccessor), so whether it reads a getter
 * is the question of the pattern it names (`items.*.x`). A `*` after the index (`groups.0.items.*.x`,
 * a row of `for: groups.0.items`) reads its row's own item: the pattern itself. So does a path the
 * author declared a getter under (`get "groups.0.items"()`): that getter is what it reads (#388).
 */
function wildcardForm(engine: Engine, q: Pattern): Pattern | undefined {
  const segs = q.path.split(".");
  // (a leading numeric segment is a root key, not an index: parsePath)
  const i = segs.findIndex((s, j) => j > 0 && /^\d/.test(s));
  return i < 0 || segs.indexOf("*", i) >= 0 || findDescriptor(engine.target, q.path)?.get !== undefined
    ? q : engine.patterns.peek(parsePath(q.path).pattern);
}

/** The list `under` last found with no row to look into (a path under it is checked again when it has rows). */
let emptyList: Pattern | null = null;
/** The lists whose rows the paths under them wait for, by engine. */
const awaitingRows = new WeakMap<Engine, Set<Pattern>>();

/** A segment that certainly does not exist: its pattern, the names that do at its level, whether it is a row's. */
interface Missing {
  seg: string;
  names: string[];
  row: boolean;
  at: Pattern;
}

/**
 * The segment of `p` that certainly does not exist, with the names that do at its level; null
 * when the path exists or it cannot be told without evaluating a getter (a getter on the way, a
 * null or primitive on the way, a list with no row to look into — `emptyList` then names it).
 */
function missing(engine: Engine, p: Pattern): Missing | null {
  const chain: Pattern[] = [];
  for (let q: Pattern | null = p; q !== null; q = q.parent) chain.unshift(q);
  const resolved = (q: Pattern | null): Pattern | null | undefined => (q === null ? null : wildcardForm(engine, q));
  // The rows of a list a getter returns are there to look into, as a data list's are: its value now, when it is
  // the first getter on the path, data alone leads to it and no getter is declared under it (`for: rows` over
  // `get rows()` and `.amountLabl` — docs/seam-apps.md, ledger-repair)
  const g = chain.findIndex((q) => resolved(q)?.getter != null);
  if (g >= 0 && chain[g + 1]?.last === "*" && !chain.some((q, k) => (k < g && q.last === "*") || (k > g && resolved(q)?.getter != null))) {
    let rows: unknown;
    try {
      rows = engine.readUntracked(resolved(chain[g])!, null);
    } catch {
      // (the getter's failure is its binding's, reported already)
      return null;
    }
    return under(engine, chain, g + 1, rows, resolved);
  }
  // a getter anywhere on the path answers it — also one declared deeper than a segment the data
  // lacks (`get "box.label"()` with no `box` key: it renders and updates — docs/seam-apps.md)
  if (chain.some((q) => resolved(q)?.getter != null)) return null;
  return under(engine, chain, 0, engine.target, resolved);
}

/** `missing` from `chain[k]` on, in `v`. */
function under(engine: Engine, chain: Pattern[], k: number, v: any, resolved: (q: Pattern | null) => Pattern | null | undefined): Missing | null {
  for (; k < chain.length; k++) {
    const q = chain[k];
    if (v === null || typeof v !== "object") return null;
    if (q.last === "*") {
      if (Array.isArray(v) && v.length === 0) emptyList = q.parent;
      if (!Array.isArray(v) || v.length === 0) return null;
      // a row field is declared when any row has it — an optional one (`pending` on the rows a page
      // added itself) is not missing because the first row lacks it (docs/seam-apps.md, ssr-news)
      // (missing in every row: the names any row has are the candidates)
      let first: Missing | null = null;
      for (const row of v) {
        const m = under(engine, chain, k + 1, row, resolved);
        if (m === null) return null;
        if (first === null) first = m;
        else if (m.seg === first.seg) for (const n of m.names) if (!first.names.includes(n)) first.names.push(n);
      }
      return first;
    }
    if (Array.isArray(v) && /^\d+$/.test(q.last)) {
      // an explicit index: only a row that is there can be looked into
      if (Number(q.last) >= v.length) return null;
      v = v[Number(q.last)];
      continue;
    }
    const d = findDescriptor(v, q.last);
    // a top-level key a re-set dropped is declared: it reads undefined, and a write fills it
    if (d === undefined && q.parent === null && engine.dropped.has(q.last)) return null;
    if (d === undefined) {
      const names = keysOf(v);
      // getters declared one level under the same parent (`items.*.subtotal`)
      const parent = resolved(q.parent);
      for (const g of engine.patterns.all()) if (g.parent === parent && g.getter !== null && !g.markup) names.push(g.last);
      // an empty object under a key is a seed the page fills later (`fieldErrors: {}`, then
      // `this.fieldErrors = { date: "…" }`), as a `null` one is: nothing in it to be wrong about, and
      // the lint reads the assignments since 4.9 (docs/seam-apps.md, family-ledger)
      if (k > 0 && names.length === 0) return null;
      return { seg: q.last, names, row: chain.slice(0, k).some((x) => x.last === "*"), at: q };
    }
    if (d.get !== undefined || d.set !== undefined) return null;
    v = d.value;
  }
  return null;
}

/** `text` binds a property to a path `path` is under: a part wired there may export it. */
const wires = (text: string, path: string): boolean =>
  textsOf(text)?.some((b) => b.bindingType === "prop" && path.startsWith(`${b.statePathName}.`)) === true;

function check(engine: Engine): void {
  due.delete(engine);
  const map = named.get(engine) ?? new Map<Pattern, number>();
  let done = checked.get(engine);
  if (done === undefined) checked.set(engine, (done = new Set()));
  // The paths named, and those a getter read (`this["items.*.pirce"]`, `$getAll("items.*.pirce")`): such a read
  // gets undefined, and what is computed from it is wrong without a word (an outside evaluation, a tax return
  // draft). A top-level key the state lacks already fails the read (the core's error); a named path is reported
  // as named; the engine's own accessor of an index path (`items.0.x`) reads for the binding that named it
  const todo = new Map(map);
  const readers = new Map<Pattern, Pattern>();
  const through: Pattern[] = [];
  for (const p of engine.patterns.all()) {
    const g = done.has(p) || map.has(p) ? undefined : p.dependents.find((d) => !d.markup);
    if (g === undefined) continue;
    // (a mounted part's read is its host's path: its top-level keys too, which fail no read there)
    if (hooks.hostOf?.(engine, p)) {
      done.add(p);
      through.push(p);
    } else if (p.parent !== null) {
      readers.set(p, g);
      todo.set(p, READ);
    }
  }
  // (a read under a mounted key reads the key on its way: the path named is the one to tell)
  for (const p of through) if (!through.some((q) => q !== p && q.isUnder(p))) note(engine, p, READ);
  for (const [p, kind] of todo) {
    if (done.has(p)) continue;
    done.add(p);
    emptyList = null;
    const m = missing(engine, p);
    if (m === null) {
      // a list with no row yet (a fetch on its way): checked again when it has rows (rowsArrived)
      if (emptyList !== null) {
        done.delete(p);
        let w = awaitingRows.get(engine);
        if (w === undefined) awaitingRows.set(engine, (w = new Set()));
        w.add(emptyList);
      }
      continue;
    }
    // under an object an element wrote (`searchParams: query` — the router's query has the URL's keys): its
    // shape is the element's, and a key it lacks now may come with the next write (docs/seam-apps.md, city-library)
    const wrote = byElement.get(engine);
    let up = p.parent;
    while (up !== null && !wrote?.has(up)) up = up.parent;
    if (up !== null) continue;
    // under the mount path of a volume on the page still loading: checked again once it settles (3.x D22)
    const covers = [...((engine.root as ParentNode | null)?.querySelectorAll(`${config.tagNames.state}[mount]`) ?? [])]
      .filter((e) => (p.path + ".").startsWith(e.getAttribute("mount") + "."));
    const v = covers.find((e) => !settled.has(e));
    if (v !== undefined) {
      done.delete(p);
      void (v as WcsState).initializePromise.then(() => {
        settled.add(v);
        schedule(engine);
      });
      continue;
    }
    // under a volume that was refused or did not load: that is reported, and is why the path is not there (#1008)
    if (covers.some((e) => (e as unknown as { claimed: Claimed | null }).claimed?.pending?.())) continue;
    // a row of `for: groups.0.items` with a row getter declared on `groups.*.items.*` (#388)
    const w = engine.patterns.peek(parsePath(p.path).pattern);
    let rowGetter = "";
    if (w !== undefined && w !== p && w.getter !== null) {
      const loops = w.lists.slice(1).map((l, k) => `for: ${k === 0 ? l!.path : l!.path.slice(w.lists[k]!.path.length + 2)}`);
      rowGetter = ` The getter "${w.path}" is declared for the rows of ${loops.join(" → ")}; a list named by an index has rows of its own.`;
    }
    // A part that is not defined yet may answer it (README "Exported getters": `g.freeCount` from the card
    // the page wires to `g`): looked at again once that element is defined, or UNDEFINED_AFTER later — it
    // said "updates will be dropped" while the part's file was on its way (docs/seam-apps.md, garden-plots).
    // (Seen: an element of the page whose `data-wcs` binds a property to a path this one is under; not a row's)
    const late = waited.has(p) ? [] : [...((engine.root as ParentNode | null)?.querySelectorAll(`[${config.bindAttributeName}]`) ?? [])]
      .filter((e) => e.localName.includes("-") && customElements.get(e.localName) === undefined && wires(e.getAttribute(config.bindAttributeName)!, p.path));
    if (late.length > 0) {
      waited.add(p);
      done.delete(p);
      const again = (): void => schedule(engine);
      void Promise.all(late.map((e) => customElements.whenDefined(e.localName))).then(again);
      setTimeout(again, UNDEFINED_AFTER);
      continue;
    }
    const part = parts.get(p);
    // A part's path is told only when its first key is what is missing — the seam: what the part was handed.
    // Deeper, the part may answer itself (a row getter it declares under a list it was handed, a getter a
    // part mounted in it exports), and what it has is not the tree's to know
    // (told once per missing key: a card's `view` and what its tiles read under it are one mistake)
    if (part !== undefined && (m.seg !== part[1].split(".")[0] || told.has(m.at))) continue;
    if (part) told.add(m.at);
    const near = didYouMean(m.seg, part ? [...m.names, ...part[2].filter((n) => n !== m.seg)] : m.names);
    // a part's path that is one of its host's own: in a part, a path starts at what the part was handed
    const outside = part !== undefined && findDescriptor(engine.target, m.seg) !== undefined
      ? ` "${m.seg}" is a path of the host: hand it over (${config.bindAttributeName}="state.${m.seg}: ${m.seg}").`
      : "";
    // A row field no row has is not a sign of a mistake: rows are data, and an optional field (the
    // `pending` a page puts on its own rows) is absent from the server's (docs/seam-apps.md, ssr-news).
    // Reported only with a near name — a likely typo (`.nmae` beside `name`) — or a row getter of
    // another list form. So is a getter's read: `this["opts.flag"] ?? false` reads an optional key on purpose
    if ((m.row || kind === READ) && near === "" && rowGetter === "" && outside === "") continue;
    const [code, subject, source] = kind === WATCH ? ["watch-path-missing", "$watch path", "watch"]
      : kind === POST ? ["post-update-path-missing", "$postUpdate path", "postUpdate"]
      : kind === READ ? ["read-path-missing", "Path", "getter"]
      : ["binding-path-missing", "Bound path", "binding"];
    hooks.noticed?.(engine, { "type": "state:path-unresolved", "source": source, "path": p.path, "missingSegment": m.seg });
    // (a part's path: named as the part wrote it, with the host's path it reads; the lint does not read a class's template)
    const what = part ? `"${part[1]}" in <${part[0]}> — its host's "${p.path}" —` : `"${p.path}"${kind === READ ? ` read by the getter "${readers.get(p)!.path}"` : ""}`;
    warn(`[wcs/${code}] ${subject} ${what} does not resolve on the state tree: "${m.seg}" is not declared.${near}${outside}${rowGetter} ${kind === POST ? "The call updates nothing." : kind === READ ? "The getter reads undefined." : "Updates to this path will be silently dropped."}${part ? "" : LINT_HINT}`);
  }
}

/** A list a path waits on has rows now (listSynced): the paths under it are checked again. */
export function rowsArrived(engine: Engine, l: StateList): void {
  if (l.rows.length > 0 && awaitingRows.get(engine)?.delete(l.pattern)) schedule(engine);
}

function schedule(engine: Engine): void {
  if (due.has(engine)) return;
  due.add(engine);
  setTimeout(() => check(engine), 0);
}

/** The `declared` hook: a path a binding or a `$watch` key names. */
export function declared(engine: Engine, p: Pattern, watch = false): void {
  note(engine, p, watch ? WATCH : BINDING);
}

function note(engine: Engine, p: Pattern, kind: number, part?: [string, string, string[]]): void {
  // A path a mounted part names (README "Web Component Binding") is its host's: checked there, where the
  // tree is. Inside the part the read falls through to the host and fails nothing, so a wrong name at the
  // seam — the page's `state.veiw:`, the part's `veiw.x`, `nmae` in its template, a path of the page read
  // in it — showed nothing and said nothing (docs/seam-apps.md, garden-plots). The part's own getters'
  // reads are looked at too (check)
  const up = kind === BINDING || kind === READ ? hooks.hostOf?.(engine, p) : undefined;
  // (looked at whatever it names: a part that binds only its own getters still has their reads to check)
  schedule(engine);
  if (up) return note(up[0], up[1], kind, part ?? [up[2], p.path, up[3]]);
  // a missing top-level key already fails the binding's read (the core's error)
  if (p.path[0] === "$" || p.path.includes("#") || (kind === BINDING && p.parent === null)) return;
  let map = named.get(engine);
  if (map === undefined) named.set(engine, (map = new Map()));
  if (!map.has(p)) {
    map.set(p, kind);
    if (part) parts.set(p, part);
  }
}

const wrapped = new WeakSet<Engine>();
/** A `$postUpdate` is running: what it lands is not a write (see written). */
let posting = false;

/**
 * `$postUpdate(path)` says what at a path changed in place; a path that does not resolve updates nothing,
 * and said nothing (`rows.${r}.cell.${c}.text` for `cells` — a 7GUIs evaluation's Cells). Its pattern is
 * checked as a binding's is, the top-level key too (no read fails for it).
 */
export function watchPostUpdate(engine: Engine): void {
  if (wrapped.has(engine)) return;
  wrapped.add(engine);
  const api = (engine as any).api as Record<string, (path: string) => void>;
  const post = api.$postUpdate;
  api.$postUpdate = (path: string) => {
    posting = true;
    try {
      post(path);
    } finally {
      posting = false;
    }
    const p = engine.patterns.peek(parsePath(path).pattern);
    if (p !== undefined) note(engine, p, POST);
  };
}

/** The top-level keys a state declared (its own and its prototypes'), and those written since, by engine. */
export const declaredKeys = new WeakMap<Engine, Set<string>>();

/** The paths an element wrote (an output binding): what is under them is the element's to shape. */
const byElement = new WeakMap<Engine, Set<Pattern>>();

export function elementWrote(engine: Engine, p: Pattern, _row: unknown, _old: unknown, _value: unknown, _direct: boolean, element?: boolean): void {
  if (!element) return;
  let set = byElement.get(engine);
  if (set === undefined) byElement.set(engine, (set = new Set()));
  set.add(p);
}

/**
 * A write of a top-level key the state did not declare, beside a near one it did (`this.selectedID` and
 * `selectedId`): 4.0 creates the key, and nothing bound to the declared one changes (a 7GUIs evaluation's
 * CRUD). Warned once per key; a key with no near name is one the state adds on purpose.
 */
export function written(engine: Engine, p: Pattern): void {
  const keys = declaredKeys.get(engine);
  const key = p.last;
  // (a key with an accessor is declared: the author's, or — in a mounted part — the tree it was handed, which
  // its own state does not name: `this.name = v` there writes the host's `user.name`, and creates nothing)
  if (p.parent !== null || posting || keys === undefined || keys.has(key) || key[0] === "$" || engine.dropped.has(key) || p.getter !== null) return;
  const near = didYouMean(key, [...keys]);
  keys.add(key);
  // (a volume grafts its state at its mount path, and the keys on the way to it: those keys are the page's.
  // One that loaded before its root grafts while the engine is made, before it holds its root: the element's)
  if (near !== "" && ![...(((engine.root ?? (engine.element as Node | undefined)?.getRootNode()) as ParentNode | undefined)?.querySelectorAll(`${config.tagNames.state}[mount]`) ?? [])]
    .some((e) => `${e.getAttribute("mount")}.`.startsWith(`${key}.`))) {
    warn(`[wcs/write-path-missing] "${key}" is not declared: writing it creates a new key.${near}${LINT_HINT}`);
  }
}

/** A re-set: every path is checked again against the new state. */
export function recheck(engine: Engine): void {
  checked.delete(engine);
  if (named.has(engine)) schedule(engine);
}

/**
 * A drain made patterns (`loose`, before its sweep): a getter may have read a path for the first time — in a
 * row added since, or down a branch of its own code. Checked as the bindings' are; a drain that read no new
 * path schedules nothing. Then the lists outside any row that a `for:` renders (listValue).
 */
export function drained(engine: Engine): void {
  if (named.has(engine) && ((engine as any).loose as Pattern[]).length > 0) schedule(engine);
  // (a list whose first sync failed, a missing key, has no value to look at)
  for (const l of engine.rootLists.values()) if (l.view !== null && l.arr !== null) listValue(engine, l);
}
