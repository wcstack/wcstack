/**
 * The diagnostics add-on (@wcstack/state/features/diagnostics): the sentences and the self-fix
 * guidance of error messages. The core states the message number and the values
 * (`#901 "$resolve" "m.*.*" 2 1`); with this installed, the message is the code shared with lint
 * and the sentence (`[wcs/index-arity] $resolve("m.*.*") takes 2 index(es), got 1.`), followed by the
 * nearest name (did-you-mean, the same rule as lint), how to fix it, and a pointer to lint where
 * lint really detects the case. The full `auto` bundle installs it.
 */
import { chain, first, handled, hooks, known, type Claimed, type Feature } from "../hooks";
import type { Engine } from "../engine";
import { parsePath, type Pattern } from "../pattern";
import { raiseError } from "../parser/raiseError";
import { parseBindTextsForElement } from "../parser/parseBindTextsForElement";
import { config } from "../config";
import type { WcsState } from "../element";
import { Binding, K_ATTR, K_CHECKBOX, K_CLASS, K_CUSTOM, K_HTML, K_PROP, K_RADIO, K_STYLE, K_TEXT, type RowPlan, type Spec } from "../dom/view";
import { walked } from "../dom/plan";
import type { StateList, StateRow } from "../list";
import { getTrustedTypesPolicy, isHtmlSink } from "../trustedTypes";
import { didYouMean, LINT_HINT } from "../diagnostics/guidance";
import { explain, render } from "../diagnostics/explain";
import { was } from "../diagnostics/messages";
import { raise, M } from "../messages";
import type { Token } from "../token";

// ---------------------------------------------------------------- paths that do not resolve

const warn = (text: string): void => console.warn(`[@wcstack/state] ${text}`);
/** An element's class, from the registry that defines it: a scoped one of its shadow root, or the global one (dom/wc.ts registryOf). */
const classOf = (el: Element): any => (((el as any).customElementRegistry ?? customElements) as CustomElementRegistry).get(el.localName);
/** An element's bindings (`text`, its `data-wcs`), read with the page walk's parser. Null when they do not parse: the walk failed there. */
function textsOf(text: string | null): ReturnType<typeof parseBindTextsForElement> | null {
  try {
    return text === null ? [] : parseBindTextsForElement(text);
  } catch {
    return null;
  }
}
/** Runs `fn` `ms` after the page's `load`, or after now when it is over. */
function afterLoad(fn: () => void, ms?: number): void {
  const wait = (): void => void setTimeout(fn, ms);
  if (document.readyState === "complete") wait();
  else document.defaultView?.addEventListener("load", wait, { once: true });
}
/** What of a root is bound: a document's `<body>` (null while it has none), a shadow root itself. */
const containerOf = (root: Node): Element | null => (root.nodeType === 9 ? (root as Document).body : root) as Element | null;
/** The elements under `root` that carry bindings. */
const boundIn = (root: ParentNode): NodeListOf<Element> => root.querySelectorAll(`[${config.bindAttributeName}]`);
/** The member `name` of a declaration's list, which may be anything. */
const memberOf = (list: unknown, name: string): any => (Array.isArray(list) ? list.find((m) => m?.name === name) : undefined);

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

function findDescriptor(o: object, key: string): PropertyDescriptor | undefined {
  for (let x: object | null = o; x !== null && x !== Object.prototype; x = Object.getPrototypeOf(x)) {
    const d = Object.getOwnPropertyDescriptor(x, key);
    if (d !== undefined) return d;
  }
  return undefined;
}

function keysOf(o: object): string[] {
  const out = new Set<string>();
  for (let x: object | null = o; x !== null && x !== Object.prototype; x = Object.getPrototypeOf(x)) {
    for (const k of Object.getOwnPropertyNames(x)) if (k[0] !== "$" && k !== "constructor") out.add(k);
  }
  return [...out];
}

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
  const named = (q: Pattern | null): Pattern | null | undefined => (q === null ? null : wildcardForm(engine, q));
  // The rows of a list a getter returns are there to look into, as a data list's are: its value now, when it is
  // the first getter on the path, data alone leads to it and no getter is declared under it (`for: rows` over
  // `get rows()` and `.amountLabl` — docs/seam-apps.md, ledger-repair)
  const g = chain.findIndex((q) => named(q)?.getter != null);
  if (g >= 0 && chain[g + 1]?.last === "*" && !chain.some((q, k) => (k < g && q.last === "*") || (k > g && named(q)?.getter != null))) {
    let rows: unknown;
    try {
      rows = engine.readUntracked(named(chain[g])!, null);
    } catch {
      // (the getter's failure is its binding's, reported already)
      return null;
    }
    return under(engine, chain, g + 1, rows, named);
  }
  // a getter anywhere on the path answers it — also one declared deeper than a segment the data
  // lacks (\`get "box.label"()\` with no \`box\` key: it renders and updates — docs/seam-apps.md)
  if (chain.some((q) => named(q)?.getter != null)) return null;
  return under(engine, chain, 0, engine.target, named);
}

/** `missing` from `chain[k]` on, in `v`. */
function under(engine: Engine, chain: Pattern[], k: number, v: any, named: (q: Pattern | null) => Pattern | null | undefined): Missing | null {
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
        const m = under(engine, chain, k + 1, row, named);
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
      const parent = named(q.parent);
      for (const g of engine.patterns.all()) if (g.parent === parent && g.getter !== null) names.push(g.last);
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
function rowsArrived(engine: Engine, l: StateList): void {
  if (l.rows.length > 0 && awaitingRows.get(engine)?.delete(l.pattern)) schedule(engine);
}

function schedule(engine: Engine): void {
  if (due.has(engine)) return;
  due.add(engine);
  setTimeout(() => check(engine), 0);
}

/** The `declared` hook: a path a binding or a `$watch` key names. */
function declared(engine: Engine, p: Pattern, watch = false): void {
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
function watchPostUpdate(engine: Engine): void {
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
const declaredKeys = new WeakMap<Engine, Set<string>>();

/** The paths an element wrote (an output binding): what is under them is the element's to shape. */
const byElement = new WeakMap<Engine, Set<Pattern>>();

function elementWrote(engine: Engine, p: Pattern, _row: unknown, _old: unknown, _value: unknown, _direct: boolean, element?: boolean): void {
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
function written(engine: Engine, p: Pattern): void {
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

// ---------------------------------------------------------------- setters (docs/script-write-checks.md)

/** A setter being called, and the paths written while it runs (its own and the setters it calls). */
interface SetterCall {
  readonly p: Pattern;
  readonly writes: Pattern[];
}

/** The setters being called, innermost last: a write calls a setter synchronously, which may write. */
const calls: SetterCall[] = [];
/** Setters that call setters this deep write each other without end (the core has no guard: the stack overflows). */
const MAX_SETTER_DEPTH = 64;
/** The setters `[wcs/setter-unobserved]` was said for, by engine (once per path). */
const unobserved = new WeakMap<Engine, Set<string>>();

/**
 * The `beforeWrite` hook (it handles nothing): a write about to call an author's setter. A setter that writes its
 * own path calls itself, and two setters that write each other call each other, until the stack overflows with a
 * RangeError that names nothing; this names the setters at a depth no page reaches on purpose.
 */
function beforeSetter(_engine: Engine, p: Pattern): boolean {
  if (p.setter === null || p.markup) return false;
  if (calls.length >= MAX_SETTER_DEPTH) {
    const paths = calls.map((c) => c.p.path);
    const from = paths.lastIndexOf(p.path);
    calls.length = 0;
    raiseError(`[wcs/setter-cycle] setters write each other without end: ${[...paths.slice(Math.max(from, 0)), p.path].map((s) => `"${s}"`).join(" -> ")}. Writing a setter's own path calls it again: store the value under a data path the getter reads.`);
  }
  calls.push({ p, writes: [] });
  return false;
}

/** The paths getter `g` reads, and the paths the getters among them read, on down. */
function readClosure(g: Pattern): Set<Pattern> {
  const out = new Set<Pattern>();
  const add = (q: Pattern): void => {
    for (const s of q.sources) {
      if (out.has(s)) continue;
      out.add(s);
      if (s.getter !== null) add(s);
    }
  };
  add(g);
  return out;
}

/**
 * The `written` hook: a write while setters run belongs to each of them, and a setter's own landing ends its call:
 * the core hears of it when the setter returns or throws, the one landing with `direct` false that passes `element`
 * (Engine.write — `$postUpdate` of the same path, inside the setter, passes none). A setter that wrote something
 * (one that wrote nothing ignored the value on purpose — the storage README's accessor pair ignores `null`), none
 * of it what its getter reads, leaves the getter on its old value: a two-way input reverts to it on the next
 * render, without a word. Warned once per setter, and only once the getter has read something.
 */
function setterWrote(engine: Engine, p: Pattern, _row: unknown, _old: unknown, _value: unknown, direct: boolean, element?: boolean): void {
  if (calls.length === 0) return;
  if (!direct && element !== undefined) {
    let i = calls.length - 1;
    // (a pattern is one engine's: the same pattern is the same setter)
    while (i >= 0 && calls[i].p !== p) i--;
    if (i >= 0) {
      // (calls above it are writes another add-on took before the setter ran: they never return)
      const call = calls[i];
      calls.length = i;
      const g = call.p;
      if (g.getter !== null && g.sources.length > 0 && call.writes.length > 0) {
        const reads = [...readClosure(g)];
        if (!call.writes.some((q) => reads.some((s) => q.isUnder(s) || s.isUnder(q)))) {
          let said = unobserved.get(engine);
          if (said === undefined) unobserved.set(engine, (said = new Set()));
          if (!said.has(g.path)) {
            said.add(g.path);
            const wrote = [...new Set(call.writes.map((q) => `"${q.path}"`))].join(", ");
            warn(`[wcs/setter-unobserved] the setter of "${g.path}" wrote ${wrote}, which its getter does not read: "${g.path}" keeps its value, and a two-way input goes back to it. Write what the getter reads.${LINT_HINT}`);
          }
        }
      }
    }
  }
  for (const c of calls) c.writes.push(p);
}

/** A drain: no setter runs across one (what a write left on the stack is another add-on's). */
function setterDrained(): void {
  calls.length = 0;
}

// ---------------------------------------------------------------- commands that reach nothing

/**
 * A command token emitted while nothing subscribes to it: the call is lost, and tokens keep nothing to replay.
 * Its `command.` binding may not be attached yet — the element is defined later (an autoloader, a slow CDN),
 * or it is in an `if:` branch the same update renders (emit from `$renderedCallback`) — or there is none.
 * Warned once per token (the author's decision, docs/v4-direction-2026-10.md §5.2 — a 7GUIs evaluation's Timer
 * and Cells). The engine's `commands` is watched from its first declaration on, so the tokens of a re-set
 * are wrapped too.
 */
/**
 * `this.$command.<name>` of a name `$commandTokens` does not declare: the core hands the script the plain namespace,
 * so the read is `undefined` and the next `.emit()` a TypeError that names nothing (`Cannot read properties of
 * undefined (reading 'emit')` — docs/seam-apps.md, lending-desk). The script's `$command` (the core reads `api` before
 * its own `$command`) is the namespace behind a proxy that raises the binding's error, with the near name. A binding's
 * `$command.<name>` still reads the namespace itself (`commandToken`). (`api` is written as a property: the build
 * shortens it in the core and the add-on alike.)
 */
const scriptCommands = new WeakMap<object, object>();

function strictCommands(engine: Engine): void {
  const api = (engine as unknown as { api: Record<string, unknown> }).api;
  if (Object.hasOwn(api, "$command")) return;
  Object.defineProperty(api, "$command", {
    get: () => {
      const ns = engine.commands;
      let p = scriptCommands.get(ns);
      if (p === undefined) {
        p = new Proxy(ns, {
          get: (t, k) => typeof k !== "string" || k in t || k in Object.prototype || k === "then" || k === "toJSON"
            ? Reflect.get(t, k)
            : raise(M.CommandTokenUndeclared, [k], k, Object.keys(t)),
        });
        scriptCommands.set(ns, p);
      }
      return p;
    },
  });
}

function watchCommands(engine: Engine): void {
  strictCommands(engine);
  if (Object.getOwnPropertyDescriptor(engine, "commands")?.set !== undefined) return;
  let ns = engine.commands;
  Object.defineProperty(engine, "commands", {
    configurable: true,
    get: () => ns,
    set: (v: Readonly<Record<string, Token>>) => {
      ns = v;
      for (const t of Object.values(v)) loud(t);
    },
  });
}

const wrappedTokens = new WeakSet<Token>();

function loud(t: Token): void {
  if (wrappedTokens.has(t)) return;
  wrappedTokens.add(t);
  const emit = t.emit;
  let said = false;
  (t as any).emit = (...args: unknown[]): unknown[] => {
    if (t.size === 0 && !said) {
      said = true;
      warn(`[wcs/command-token-unbound] "$command.${t.name}" was emitted with no subscriber and is lost: its element is not defined or rendered yet (emit from $renderedCallback), or no command. binding takes it.${LINT_HINT}`);
    }
    return emit.apply(t, args);
  };
}

/** The handlers whose failure was explained, by engine. */
const explained = new WeakMap<Engine, Set<string>>();

/**
 * The handler of a delegated `on<type>#delegate:` threw, and it reads `event.currentTarget`: that is the root there,
 * not the element (`getBoundingClientRect` is not a function, a `.value` is undefined). Said once per handler,
 * after the error (the author's decision, docs/v4-direction-2026-10.md §5.2 — a 7GUIs evaluation). 5.0 delegates
 * only what asks for it (`#delegate`, the delegation add-on); every other handler listens on its element.
 */
function handlerThrew(engine: Engine, path: string, type: string): void {
  let v: any = engine.target;
  for (const seg of path.split(".")) v = v == null ? undefined : findDescriptor(v, seg)?.value;
  if (typeof v !== "function" || !String(v).includes("currentTarget")) return;
  let said = explained.get(engine);
  if (said === undefined) explained.set(engine, (said = new Set()));
  if (said.has(path)) return;
  said.add(path);
  warn(`[wcs/delegated-current-target] "${path}" reads event.currentTarget, the root for on${type}#delegate:. Take #delegate out — the handler then listens on its element — or use event.target.closest(…).${LINT_HINT}`);
}

// ---------------------------------------------------------------- $on handlers that use this

/** The `$on` handlers already told about: a re-set state does not say it again. */
const toldThis = new WeakSet<(...args: any[]) => unknown>();
/** `this.x`, `this["x"]`, `const state = this` — not the word in a string (`"this is"`). */
const USES_THIS = /\bthis\s*[.[]|=\s*this\b/;

/**
 * A `$on` handler that uses `this`: it is called as `handler(state, event)`, so `this` is undefined and it
 * throws when the event arrives — a TypeError with no code, which never says why (docs/seam-apps.md,
 * family-ledger). Said once per handler when the state is declared, before any event, as lint's
 * `wcs/on-handler-this` says it.
 */
function onHandlersThis(target: Record<string, any>): void {
  const on = findDescriptor(target, "$on")?.value;
  if (on === null || typeof on !== "object") return;
  for (const name of Object.keys(on)) {
    const fn = on[name];
    if (typeof fn !== "function" || toldThis.has(fn) || !USES_THIS.test(String(fn))) continue;
    toldThis.add(fn);
    warn(`[wcs/on-handler-this] The $on handler "${name}" uses this. A $on handler is called as ${name}(state, event): this is undefined there, so it throws when the event arrives — write ${name}(state, event) { state.x = … }.${LINT_HINT}`);
  }
}

// ---------------------------------------------------------------- two root states

/** The roots already told about. */
const toldRoots = new WeakSet<Node>();

const describeState = (e: Element): string => {
  for (const a of ["src", "state", "json"]) if (e.hasAttribute(a)) return `<${e.localName} ${a}${a === "json" ? "" : `="${e.getAttribute(a)}"`}>`;
  return `<${e.localName}>`;
};

/**
 * A root `<wcs-state>` binds a root that has another one: there is one state tree per root, and the one whose
 * state was ready first takes it — a `json=` state, ready at once, before the page's `src=` or inline state that
 * comes first in the document, which is then refused (#47) and the page binds against the wrong state
 * (docs/seam-apps.md, family-ledger). Said once per root, naming both.
 */
function secondRoot(el: Element, root: Node & ParentNode): void {
  if (toldRoots.has(root)) return;
  const others = [...root.querySelectorAll(config.tagNames.state)].filter((e) => e !== el && !e.hasAttribute("mount") && !e.hasAttribute("bind-component"));
  if (others.length === 0) return;
  toldRoots.add(root);
  warn(`[wcs/second-root] ${others.length + 1} root <wcs-state> elements share one root, and there is one state tree per root: ${describeState(el)} takes it — its state was ready first, whatever the order in the document — and ${others.map(describeState).join(", ")} is refused (#47). Keep one, and graft the others with <wcs-state mount="path">.${LINT_HINT}`);
}

const toldBodies = new WeakSet<Node>();

/**
 * `data-wcs` on `<body>` or `<html>`: a root `<wcs-state>` binds what is inside `<body>` (src/dom/mount.ts walks its
 * children), never the two elements themselves — `<body data-wcs="onkeydown: onKey">`, `class.dark:` on it,
 * `attr.lang:` on `<html>` did nothing, with no word (docs/seam-apps.md, town-archive). Said once per document,
 * naming the element and what it carries. (Binding `<body>` itself does not fit the core's size limit.)
 */
function bodyBinding(root: Document): void {
  if (root.nodeType !== 9 || toldBodies.has(root)) return;
  for (const x of [root.documentElement, root.body]) {
    if (!x?.hasAttribute(config.bindAttributeName)) continue;
    toldBodies.add(root);
    warn(`[wcs/body-binding] ${tagOf(x)} is not bound: <wcs-state> binds what is inside <body>, not <body> or <html> themselves. Put them on an element inside <body> (a wrapper, <main>), or write the value from $connectedCallback or a $watch (document.documentElement.lang = this.lang).${LINT_HINT}`);
  }
}

// ---------------------------------------------------------------- bound custom elements never defined

/**
 * How long after the page's `load` — or after a state's bindings are built and its `$connectedCallback` ran,
 * when that is later — a bound custom element may still be undefined. `load` waits for every script the page
 * names, module graphs included: what is missing then is a dynamic import (an autoloader, a lazy route) or a
 * script the page forgot, and a dynamic import on a slow network takes a few seconds (5 s is the timeout
 * `<wcs-defined>`'s README shows for a load failure). The warning says "5 s after the page was ready": keep it
 * in step.
 */
const UNDEFINED_AFTER = 5000;
/** The tags already told about: once per tag, whatever the root. */
const toldTags = new Set<string>();
const lookedAt = new WeakSet<Engine>();

/**
 * The property bindings applied at once on a custom element that is not defined (dom/plan.ts specFor,
 * attachSpec): `attr.` / `class.` / `style.` and an HTML sink. Events (`on…`), `radio:` and `checkbox:` are
 * applied at once too; a spread, a `command.` and an `eventToken.` binding wait, as every other property.
 */
const AT_ONCE = /^(?:(?:attr|class|style)\.|(?:html|innerHTML|outerHTML|srcdoc)$)/;

/** A page element's `data-wcs` (the page walk leaves the attribute on it) has a binding that waits. */
const waits = (text: string | null): boolean => textsOf(text)?.some((b) => b.bindingType === "spread" || b.propSegments[0] === "eventToken"
  || (b.bindingType === "prop" && !AT_ONCE.test(b.propName))) === true;

/**
 * The tags of the custom elements a row or branch plan has a spec on that `binds` picks, in it and in the plans it
 * holds. A row's elements lose their `data-wcs` (the plan holds the bindings): the plans are how they are found.
 */
function planTags(plan: RowPlan, out: Set<string>, binds: (s: Spec) => boolean): void {
  for (const s of plan.specs) {
    if (s.plan !== null) planTags(s.plan, out, binds);
    for (const br of s.branches ?? []) planTags(br.plan, out, binds);
    if (s.custom && binds(s)) {
      let n: Node = plan.fragment;
      for (const i of plan.nodePaths[s.node]) n = n.childNodes[i];
      out.add((n as Element).localName);
    }
  }
}

/** planTags over the plans of the lists and branches `engine` has rendered. */
function drawnTags(engine: Engine, binds: (s: Spec) => boolean): Set<string> {
  const tags = new Set<string>();
  for (const l of engine.rootLists.values()) for (const v of [l.view, ...(l.extra ?? [])]) if (v !== null) planTags(v.plan, tags, binds);
  for (const bs of engine.rootBindings.values()) for (const b of bs) for (const br of b.chain?.branches ?? []) planTags(br.plan, tags, binds);
  return tags;
}

/**
 * A custom element with bindings that is still not defined: its bindings wait for the definition with no
 * limit (dom/wc.ts whenDefined), text included, and a definition that never comes leaves them unapplied
 * without a word (docs/seam-apps.md, homeroom: a page that did not load `@wcstack/upload/auto` hung at
 * "送信中 0%"). Looked at once per root `<wcs-state>`, UNDEFINED_AFTER after the page was ready: the page's
 * elements whose `data-wcs` has a binding that waits, and the elements of a tag a rendered `for:` / `if:`
 * plan of this state binds so. Not seen: elements added after that look, and those a component's own
 * engine renders in its rows. Said once per tag.
 */
function undefinedElements(engine: Engine): void {
  // (what waits for a definition: every spec but an event's — kind 5, dom/view.ts K_EVENT)
  const tags = drawnTags(engine, (s) => s.kind !== 5);
  const attr = config.bindAttributeName;
  // (the node it mounted on, set before "connected")
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    const tag = el.localName;
    if (!tag.includes("-") || toldTags.has(tag) || classOf(el) !== undefined) continue;
    // (`data-wcs-ignore`: nothing in it is bound)
    if (!(tags.has(tag) || waits(el.getAttribute(attr))) || el.closest(`[${attr}-ignore]`) !== null) continue;
    toldTags.add(tag);
    // (which wcstack package defines a `wcs-*` tag is the lint's to say: `wcs-<name>` is not always `@wcstack/<name>`)
    warn(`[wcs/element-undefined] <${tag}> is not defined 5 s after the page was ready; its bindings wait for it, all but attr.*, class.*, style.* and on*:. Load the ${tag.startsWith("wcs-") ? "wcstack package that defines it (its /auto)" : "script that defines it"}.`);
  }
}

/** What was told about another framework's habits: once per tag and attribute, or per tag and directive. */
const toldHabits = new Set<string>();

/**
 * Two things a page written from another framework's habits has, and nothing reported (docs/seam-apps.md,
 * street-reports — a React team's app moved over): `{{ }}` in an attribute value (`href="/reports/{{ id }}"`)
 * stays as written, as `{{ }}` is read in text only; and `if:` / `for:` on an element that is not a
 * `<template>` (`<p data-wcs="if: cond">`) sets a property of that name and nothing else. Looked at with the
 * undefined elements, in the page as it is then: the rows drawn by then are seen for the first, not for the
 * second (a row's elements lose their `data-wcs`: the lint reads the templates). Said once per tag and name.
 */
function habits(engine: Engine): void {
  const attr = config.bindAttributeName;
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    // (`data-wcs-ignore`: nothing in it is bound)
    if (el.localName === "template" || el.closest(`[${attr}-ignore]`) !== null) continue;
    // (by name, never `el.attributes`: walking that makes the browser create an `Attr` node for each attribute and
    // keep it as long as the element lives — one more node per attribute of the page, left by a look. A name with
    // an upper-case letter on an HTML element — `setAttributeNS` only, never the parser — is not found by name)
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name) ?? "";
      // (the directive, alone in the element's `data-wcs` — beside another binding the parser refuses it; elsewhere, `{{`)
      const d = name === attr ? /^\s*((?:else)?if|for)\s*:/.exec(value)?.[1] : undefined;
      const key = `${el.localName} ${d ?? name}`;
      if ((d === undefined && (name === attr || !value.includes("{{"))) || toldHabits.has(key)) continue;
      toldHabits.add(key);
      console.warn(d === undefined
        ? `[@wcstack/state] [wcs/attribute-mustache] <${el.localName} ${name}="${value}">: {{ }} is read in text only; here it stays as written. Bind it: ${attr}="attr.${name}: <path>".`
        : `[@wcstack/state] [wcs/structural-element] <${el.localName} ${attr}="${value}">: "${d}:" works on a <template> only; here it does nothing. Wrap the element in <template ${attr}="${d}: …">.`);
    }
  }
}

/** The guide to forms: compositions, values with no `input` event, resets, the page's own form controls. */
const FORMS_GUIDE = "See https://github.com/wcstack/wcstack/blob/main/docs/forms.md";

/** The tags already told about as form controls bound one way. */
const toldControls = new Set<string>();

/** A `value:` binding whose direction its author did not choose (`#ro`, `#init=`), among an element's `data-wcs`. */
const bindsValue = (text: string | null): boolean =>
  textsOf(text)?.some((b) => b.bindingType === "prop" && b.propName === "value" && b.propModifiers.length === 0) === true;

/**
 * A form control of the page's own — a custom element with `static formAssociated = true` — whose `value` state
 * binds, and which declares it one way or not at all (docs/seam-apps.md, ekiden-entry). Each shape is silent:
 * with no wc-bindable declaration, or `value` among the inputs only, state writes the control and never hears
 * it — what the user enters does not reach state; with `value` among the properties only, state never writes it,
 * and the control's first value replaces the one state had (a saved draft is lost as the page loads). A form
 * control's value goes both ways. Looked at with the undefined elements (the same elements, the same moment);
 * said once per tag. Not told: a binding whose author chose its direction (`#ro`, `#init=`).
 */
function formControls(engine: Engine): void {
  const tags = drawnTags(engine, (s) => s.name === "value" && s.kind === K_PROP && !s.ro && s.init === null);
  const attr = config.bindAttributeName;
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    const tag = el.localName;
    if (!tag.includes("-") || toldControls.has(tag)) continue;
    const cls = classOf(el);
    if (!cls?.formAssociated || !(tags.has(tag) || bindsValue(el.getAttribute(attr))) || el.closest(`[${attr}-ignore]`) !== null) continue;
    const decl = cls.wcBindable;
    const out = memberOf(decl?.properties, "value");
    const input = memberOf(decl?.inputs, "value");
    if (out && input) continue;
    toldControls.add(tag);
    const event = `{ name: "value", event: "<the event it dispatches when its value changes>" }`;
    warn(`[wcs/form-control-one-way] <${tag}> is a form control (static formAssociated) ${out
      ? `that declares "value" as an output only (wcBindable.properties): state never writes it, and the value it has when it is bound replaces the one state had — a saved draft is lost as the page loads. Add { name: "value" } to wcBindable.inputs.`
      : `${input ? `that declares "value" as an input only (wcBindable.inputs)` : "with no wc-bindable declaration"}: "value:" writes it and never hears it, so what the user enters does not reach state. ${input
        ? `Add ${event} to wcBindable.properties.`
        : `Declare both directions in a static wcBindable: ${event} among its properties, { name: "value" } among its inputs.`}`} ${FORMS_GUIDE}`);
  }
}

/**
 * A root `<wcs-state>` connected (its bindings built, its `$connectedCallback` ran): its root is looked at
 * UNDEFINED_AFTER after the page was ready — its `load`, or this, whichever is later.
 */
function lookLater(engine: Engine, phase: string): void {
  // (not on a server render: @wcstack/server serializes the page long before)
  if (phase !== "connected" || lookedAt.has(engine) || document.documentElement.hasAttribute("data-wcs-server")) return;
  lookedAt.add(engine);
  // (held weakly: a state taken out of the page meanwhile is not kept alive for the look — nor looked at)
  const ref = new WeakRef(engine);
  afterLoad(() => {
    const e = ref.deref();
    if ((e?.element as Element | undefined)?.isConnected) {
      undefinedElements(e!);
      formControls(e!);
      ioErrors(e!);
      habits(e!);
    }
  }, UNDEFINED_AFTER);
}

// ---------------------------------------------------------------- a failure nothing reads

/** The tags and codes already told about a failure nothing reads. */
const toldErrors = new Set<string>();
/** The elements already looked at: listened to, or with nothing to listen for. */
const errorSeen = new WeakSet<Element>();
/** The outputs through which a page reads an element's failure (a connection's: whether it is up). */
const READS_FAILURE = /^(error|errorInfo|status|connected|readyState)$/;
/** Set while the page is going away: a request the navigation cut, a stream the browser closed, are not the page's to show. */
let leaving = false;

/** A `data-wcs` that reads its element's failures: one of those outputs, an event token (its handler sees the event), a spread. */
const readsFailure = (text: string | null): boolean => textsOf(text)?.some((b) => b.bindingType === "spread" || b.propSegments[0] === "eventToken"
  || (b.bindingType === "prop" && READS_FAILURE.test(b.propName))) !== false;

/**
 * An element that state binds, that declares where its failures go (`errorInfo` or `error` among its
 * `wcBindable.properties`), and whose `data-wcs` reads none of it: its commands never throw, so a refused
 * fullscreen, a share with no user gesture, a sensor the page may not use end in an output nobody looks at —
 * the page stays as it was, without a word (docs/seam-apps.md, stamp-rally: 17 of 20 mistakes made on purpose).
 * Listened to from the page's elements that still carry their `data-wcs` (a row's and a branch's do not: the plan
 * holds their bindings), when the root connects, UNDEFINED_AFTER after the page was ready (an element defined
 * since) and UNBOUND_AFTER after the root's content changes (a route's content). A failure the element already
 * holds is told at once. Said once per tag and code. Not told: a failure while the page is going away (from its
 * `pagehide` on: the navigation cut a request, the browser closed a stream), `data-wcs-ignore`, and a failure the page reads
 * otherwise — a listener of its own, `:state(error)` in CSS — which this cannot see: bind `errorInfo:` to say so.
 */
function ioErrors(engine: Engine): void {
  const attr = config.bindAttributeName;
  for (const el of boundIn(engine.root as ParentNode)) {
    const tag = el.localName;
    if (!tag.includes("-") || errorSeen.has(el)) continue;
    const cls = classOf(el);
    // (not defined yet: looked at again later)
    if (cls === undefined) continue;
    errorSeen.add(el);
    const outputs: unknown = cls.wcBindable?.properties;
    const out = memberOf(outputs, "errorInfo") ?? memberOf(outputs, "error");
    if (out === undefined || readsFailure(el.getAttribute(attr)) || el.closest(`[${attr}-ignore]`) !== null) continue;
    const tell = (): void => {
      const info = (el as any).errorInfo;
      const error = (el as any).error;
      if (leaving || (info ?? error) == null) return;
      const key = `${tag} ${info?.code}`;
      if (toldErrors.has(key)) return;
      toldErrors.add(key);
      warn(`[wcs/io-error-unobserved] <${tag}> reported a failure${info?.code ? ` (${info.code})` : ""}: "${info?.message ?? error?.message ?? error?.error?.message ?? error?.error ?? error ?? ""}" — and nothing reads it: its ${attr} binds none of error, errorInfo, status and connected, and no event token. Bind errorInfo (errorInfo: path) and show it.`);
    };
    // (a microtask later: an element may dispatch errorInfo's event before it has set error, or the other way round)
    el.addEventListener(out.event, () => void Promise.resolve().then(tell));
    tell();
  }
}

// ---------------------------------------------------------------- an event before the binding

/** The tags and outputs already told about an event that came before the binding. */
const toldEvents = new Set<string>();
/** What a fresh element of a class holds under an output before anything happened, by class and output. */
const startValues = new WeakMap<object, Map<string, unknown>>();

/** The output's value in a new element of `cls` (null when the class cannot be constructed here). */
function startValue(cls: any, name: string): unknown {
  let m = startValues.get(cls);
  if (m === undefined) startValues.set(cls, (m = new Map()));
  if (!m.has(name)) {
    let v: unknown = null;
    try {
      v = new cls()[name];
    } catch {
      // (a scoped registry's class, a constructor that needs more: compared with null)
    }
    m.set(name, v);
  }
  return m.get(name);
}

/** Two values of an output alike: the same, or arrays of the same items (`<wcs-debounce>`'s `fired` starts as []). */
function alike(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i])));
}

/**
 * An element whose `eventToken.<output>` names an occurrence (`semantics: "event"`) it already holds when its
 * root is about to be bound: the event came before the binding, and the token never sees it. A `<wcs-sse>` whose
 * `url` is in the markup connects before the state's file has loaded, and its first event — the snapshot of what
 * is there — is lost (docs/seam-apps.md, counter-assist: 8 people waiting, 0 shown). A property binding of the
 * output would have taken it (an output seeds state from the element). "Holds" is a value other than a new
 * element's of the class (`<wcs-debounce>`'s `fired` starts as an empty list). Once per tag and output.
 */
function eventBeforeBinding(root: ParentNode): void {
  for (const x of boundIn(root)) {
    const cls = classOf(x);
    const outputs: unknown = cls?.wcBindable?.properties;
    for (const b of (outputs ? textsOf(x.getAttribute(config.bindAttributeName)) : null) ?? []) {
      const name = b.propSegments[1];
      const key = `${x.localName} ${name}`;
      if (b.propSegments[0] !== "eventToken" || memberOf(outputs, name)?.semantics !== "event"
        || (x as any)[name] == null || alike((x as any)[name], startValue(cls, name)) || toldEvents.has(key)) continue;
      toldEvents.add(key);
      warn(`[wcs/event-before-binding] <${x.localName}> dispatched ${name} before @wcstack/state bound the page, and eventToken.${name} never sees that event (the element holds it). Let the state start the element, once the page is bound (url: path), or bind the output too (${name}: path takes what the element holds). See docs/timing-and-firing-contract.md §31.`);
    }
  }
}

// ---------------------------------------------------------------- $stream

/** The streams already told about: `<kind> <name>` (once per kind and name on the page). */
const toldStreams = new Set<string>();
/** The folds looked at, by stream name: the first FOLDS_LOOKED chunks only (a fold that changes its accumulator does it every time). */
const foldsLooked = new Map<string, number>();
const FOLDS_LOOKED = 50;

function tellStream(kind: number, name: string, text: string): void {
  const key = `${kind} ${name}`;
  if (toldStreams.has(key)) return;
  toldStreams.add(key);
  warn(`${text}`);
}

/** A binding or a getter reads the stream's failure: `$streamError.<name>` or `$streamStatus.<name>`. */
function readsStream(engine: Engine, name: string): boolean {
  return ["$streamError.", "$streamStatus."].some((ns) => {
    const p = engine.patterns.peek(ns + name);
    return p !== undefined && (p.dependents.length > 0 || (engine.rootBindings.get(p)?.size ?? 0) > 0);
  });
}

/** A shallow look at an accumulator: what changes when a fold changes it in place. */
function shape(v: any): unknown[] {
  return Array.isArray(v) ? [v.length] : v instanceof Map || v instanceof Set ? [v.size] : Object.entries(v).flat();
}

/**
 * What the temporal add-on tells of a `$stream` run (hooks.streamed): a failure nothing reads — it reaches
 * `$streamError` only, and the page goes on showing what was folded (docs/seam-apps.md, counter-assist); a
 * source that returned no stream (said even when the failure is read: it is a mistake in the code, every run
 * fails); a fold that changed its accumulator in place and returned it (an accumulator returned unchanged —
 * a chunk the fold skips — is not told); the page writing the value of a running stream.
 */
function streamed(engine: Engine, name: string, kind: number, value?: unknown): ((next: unknown) => void) | void {
  if (kind === 0) {
    const error = value as any;
    // (the shape of what the source returned was told: kind 3)
    if (leaving || readsStream(engine, name) || (error instanceof TypeError && error.message.startsWith(`$stream "${name}": source must`))) return;
    tellStream(0, name, `[wcs/stream-error-unobserved] $stream "${name}" failed: "${error?.message ?? error}" — and nothing reads it: no binding or getter reads $streamError.${name} or $streamStatus.${name}, so the page goes on showing what was folded. Bind $streamError.${name} (textContent: $streamError.${name}) and show it.`);
  } else if (kind === 1) {
    const n = foldsLooked.get(name) ?? 0;
    if (value === null || typeof value !== "object" || n >= FOLDS_LOOKED) return;
    foldsLooked.set(name, n + 1);
    const before = shape(value);
    return (next) => {
      const now = next === value ? shape(next) : before;
      if (now.length !== before.length || now.some((x, i) => !Object.is(x, before[i]))) {
        foldsLooked.set(name, FOLDS_LOOKED);
        tellStream(1, name, `[wcs/stream-fold-in-place] The fold of $stream "${name}" changed its accumulator in place and returned it: list diffing and $watch's prev compare it with itself. Return a new value ([...acc, chunk], { ...acc, key: chunk }).`);
      }
    };
  } else if (kind === 2) {
    tellStream(2, name, `[wcs/stream-value-written] "${name}" was written while $stream "${name}" runs: the stream goes on, and its next chunk folds on top of what was written. To stop it, make args return null (it keeps what it folded); to start over, change what args reads.`);
  } else {
    const v = value as any;
    const type = v == null ? String(v) : v.constructor?.name ?? typeof v;
    tellStream(3, name, `[wcs/stream-source-shape] The source of $stream "${name}" returned ${type}, neither an async iterable nor a ReadableStream: every run fails at once.${typeof v?.body?.getReader === "function" ? " Return its body (response.body)." : v === undefined ? " Return the stream (a missing return?)." : ""}`);
  }
}

// ---------------------------------------------------------------- pages wcstack does not own

/** The guide to a page wcstack does not own (htmx, Turbo, a widget on another site). */
const ISLANDS_GUIDE = "See https://github.com/wcstack/wcstack/blob/main/docs/islands.md";

/** An element as its tag is written, its bindings cut at 60 characters. */
function tagOf(x: Element): string {
  const text = x.getAttribute(config.bindAttributeName)!;
  return `<${x.localName} ${config.bindAttributeName}="${text.length > 60 ? `${text.slice(0, 57)}...` : text}">`;
}

/** The roots already told about a copy of drawn markup, or about an element kept from an earlier page. */
const toldCopies = new WeakSet<Node>();

/**
 * A root `<wcs-state>` about to bind markup @wcstack/state had already drawn: the marks that stand where its
 * `for:` / `if:` templates were (a template leaves the page when it renders — walkBindings' anchorFor). A copy
 * of a bound page — a history cache that restores the page as it was drawn: htmx's, Turbo's — has no template
 * left to render from and no comment binding left to update: it looks right and never changes
 * (docs/seam-apps.md, community-hall). A server's output marks its rows otherwise (`@@wcs-for…`). Once per root.
 *
 * And an element an earlier root bound, kept across the page change (Turbo's `data-turbo-permanent`): walked once, it is
 * left alone, so it stays bound to the state of the page before — what is typed there never reaches this one (#894). It
 * is the element itself, so `walked` has it, and a copy is not in it: a mark in what is walked is not a copy's. Named by
 * the outermost element kept. One with `{{ }}` alone is not seen.
 * (A server's rows, which hydration has marked walked by now, are not kept ones: `served`, ssr/ssr.ts.)
 * (A Light DOM component's content is walked after the page that wires it, so it is not taken for one.)
 */
function renderedCopy(el: Element, root: Node, container: Element | null, served?: WeakSet<Node>): void {
  if (!container || toldCopies.has(root)) return;
  const marks = [config.commentForPrefix, config.commentIfPrefix, config.commentElseIfPrefix, config.commentElsePrefix];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_COMMENT);
  let kept: Element | null | undefined = [...boundIn(container)].find((x) => walked.has(x) && !served?.has(x));
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    if (!marks.includes((n as Comment).data) || served?.has(n)) continue;
    if (walked.has(n.parentNode!)) {
      kept ??= n.parentElement;
      continue;
    }
    toldCopies.add(root);
    warn(`[wcs/rendered-copy] ${describeState(el)} binds a copy of a page it had drawn (a <!--${(n as Comment).data}--> mark stands where a template was): a history cache restored the page as drawn (htmx's hx-history, Turbo's snapshot cache), and it never changes. Turn that cache off for the page: hx-history="false" on <body>, <meta name="turbo-cache-control" content="no-cache">. ${ISLANDS_GUIDE}`);
    return;
  }
  if (!kept) return;
  toldCopies.add(root);
  while (walked.has(kept.parentNode!)) kept = kept.parentElement!;
  warn(`[wcs/kept-binding] <${kept.localName} id="${kept.id}"> was kept as the page changed (data-turbo-permanent, hx-preserve): its bindings stay with the earlier <wcs-state>, not this one. ${ISLANDS_GUIDE}`);
}

/** The bindings of the templates already told about: a component drawn again builds the same template again. */
const toldTemplates = new Set<string>();

/**
 * A `for:` / `if:` template whose markup is on the element itself, not in its `.content`: an empty template is
 * a plan as any other, so it draws rows and branches of nothing, and nothing fails (#878). The HTML parser and
 * `innerHTML` fill `.content`; `createElement` and `appendChild` do not, and that is how React's JSX and Vue's
 * templates build a `<template>`. Heard where the page walker puts a template's anchor in its place (the
 * `ssrMark` slot): the first walk, and what is handed over later. Not seen: a template inside another one's
 * content. Told, not mended: wcstack takes the template out of the page, and React, which still holds it, fails
 * when it removes it. (happy-dom puts appended children in `.content`: a unit test there draws the rows.)
 */
function templateChildren(_engine: Engine, _anchor: Node, source: Element | string | Spec[]): void {
  const t = source as HTMLTemplateElement;
  // (a mustache's expression, an element's specs and an SVG <template> have no `content`)
  if (t.content?.childNodes.length !== 0 || ![...t.childNodes].some((n) => n.nodeType === 1 || (n.nodeType === 3 && (n as Text).data.trim() !== ""))) return;
  const text = t.getAttribute(config.bindAttributeName)!;
  if (toldTemplates.has(text)) return;
  toldTemplates.add(text);
  warn(`[wcs/template-children] ${tagOf(t)} draws nothing: its markup is on the element itself, not in its .content. createElement and appendChild put it there (React's JSX, Vue's templates); the HTML parser and innerHTML fill .content. Write this markup as an HTML string, set it with innerHTML, and hand the new nodes over. ${ISLANDS_GUIDE}`);
}

/**
 * How long an element with bindings may be in a bound root without being bound: whoever inserts markup hands
 * it over right after (the router at once, htmx on htmx:load). Also the least time between two looks — and an
 * element is said only when two looks in a row find it unbound: a look lands at any moment of a burst of changes,
 * and one between htmx's swap and its htmx:load (about 20 ms later, when the page hands the cards over) reported
 * cards that were bound right after (docs/seam-apps.md, community-hall: a flaky e2e test, once in about 40 runs).
 */
const UNBOUND_AFTER = 1000;
const watchedRoots = new WeakSet<Engine>();
/** The roots already told about an element nothing bound. */
const toldUnbound = new WeakSet<Node>();
/** A structural template's binding: handed over at the top of inserted content, it is refused without a range (#204). */
const STRUCTURAL = /^\s*(?:for|if|elseif|else)\s*:/;
/** A binding that sets an element's content: what it puts there is a value, not markup (walkBindings). */
const CONTENT = /(?:^|;)\s*(?:html|innerHTML|textContent|innerText|outerHTML|outerText)\s*[:#]/;

/**
 * After a root's walk, @wcstack/state binds only what is handed over to it (the binder protocol): markup another
 * library inserts — htmx's swaps, a Turbo frame, an innerHTML — keeps its `data-wcs` and does nothing, without
 * a word, and so does what is inserted into a container the page already had and handed over as that container
 * (walked once, it is left alone) (docs/seam-apps.md, community-hall). Once its bindings are built, a root is
 * looked at UNBOUND_AFTER after its content changes: an element with bindings that entered it since and that no
 * walk took is looked at again UNBOUND_AFTER later, and said once per root when it is still unbound then (one there
 * when it was bound and not walked is not: the walk stopped at an error, which was reported). Rows and branches
 * carry no `data-wcs` (compilePlan takes it), so
 * one query finds only page markup. Not looked at: what a binding put in an element as a value (`html:` and
 * the content bindings), a Light DOM component's content (its own state binds it), `data-wcs-ignore`.
 */
function watchUnbound(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  if (phase !== "connected" || !el || watchedRoots.has(engine) || document.documentElement.hasAttribute("data-wcs-server")) return;
  watchedRoots.add(engine);
  const root = el.getRootNode();
  const container = containerOf(root);
  if (!container) return;
  // the engine, the root and its container held weakly — a look still pending when the page is taken out keeps
  // nothing of it alive (e2e/tests/state-address-gc.spec.ts) — and what was there when the root was bound
  const e = new WeakRef(engine);
  const r = new WeakRef(root);
  const c = new WeakRef(container);
  const present = new WeakSet(boundIn(container));
  // the elements a look found unbound: said when the next look finds them unbound still
  const seen = new WeakSet<Element>();
  let due = false;
  ioErrors(engine);
  const look = (): void => {
    if (due) return;
    due = true;
    setTimeout(() => {
      due = false;
      const now = e.deref();
      if (now !== undefined) ioErrors(now);
      // (an element found unbound for the first time is looked at again, changes or not)
      if (lookUnbound(e, r, c, present, seen, observer)) look();
    }, UNBOUND_AFTER);
  };
  const observer = new MutationObserver(look);
  // (quoted: `childList` is a name the build shortens — mangle.mjs — the observer's option is not)
  observer.observe(container, { "childList": true, subtree: true });
}

/** One look: says an element the last look found unbound too; true when it found one for the first time. */
function lookUnbound(e: WeakRef<Engine>, r: WeakRef<Node>, c: WeakRef<Node & ParentNode>, present: WeakSet<Element>, seen: WeakSet<Element>, observer: MutationObserver): boolean {
  const root = r.deref();
  const container = c.deref();
  if (root === undefined || container === undefined || !(e.deref()?.element as Element | undefined)?.isConnected || toldUnbound.has(root)) {
    observer.disconnect();
    return false;
  }
  let x: Element | undefined;
  let fresh = false;
  for (const u of unboundIn(container, present)) {
    if (seen.has(u)) { x = u; break; }
    seen.add(u);
    fresh = true;
  }
  if (x === undefined) return fresh;
  toldUnbound.add(root);
  observer.disconnect();
  const text = x.getAttribute(config.bindAttributeName)!;
  warn(`[wcs/inserted-unbound] ${tagOf(x)} entered the page after it was bound, and nothing bound it: its bindings do nothing. The page is walked once; after that only markup handed over is bound: whoever inserts it (htmx, a Turbo frame, an innerHTML) calls globalThis[Symbol.for("wcstack.binder")].bind(node) for each new node — not for a container the page already had.${STRUCTURAL.test(x.localName === "template" ? text : "") ? " A for: / if: template at the top of what is handed over needs { range: true } (#204): put it inside an element." : ""} ${ISLANDS_GUIDE}`);
  return false;
}

/** An element around `x` is a Light DOM component (its own engine binds what is in it), or one `or` picks. */
function inComponent(x: Element, or?: (p: Element) => boolean): boolean {
  for (let p = x.parentElement; p !== null; p = p.parentElement) if (hooks.componentScope?.(p) || or?.(p)) return true;
  return false;
}

/** The elements under `container` with bindings, not `present` before, that no walk took, in document order. */
function unboundIn(container: ParentNode, present: WeakSet<Element>): Element[] {
  const attr = config.bindAttributeName;
  const out: Element[] = [];
  for (const x of boundIn(container)) {
    if (walked.has(x) || present.has(x) || x.closest(`[${attr}-ignore]`) !== null) continue;
    if (!inComponent(x, (p) => CONTENT.test(p.getAttribute(attr) ?? ""))) out.push(x);
  }
  return out;
}

// ---------------------------------------------------------------- a morph over what the bindings wrote

/** The state of a document: its root `<wcs-state>`'s engine, held weakly (a Turbo visit replaces it, the document stays). */
const pages = new WeakMap<Document, WeakRef<Engine>>();
/** A binding of an element a morph is at: what the element showed before it, and the value the binding had applied. */
type Shown = [b: Binding, shown: unknown, value: unknown];

/** What the node shows for a binding; an object (which a getter may make anew) and what nothing is shown by: undefined. */
function shownBy({ kind, node, name }: Binding): unknown {
  const n = node as any;
  const v = kind === K_TEXT ? n.isConnected && n.data
    : kind === K_CLASS ? n.classList.contains(name)
    : kind === K_ATTR ? n.getAttribute(name)
    : kind === K_STYLE ? n.style.getPropertyValue(name) || n.style[name]
    : kind === K_RADIO || kind === K_CHECKBOX ? n.checked
    : kind === K_HTML ? n.innerHTML
    : kind === K_PROP || kind === K_CUSTOM ? n[name] : undefined;
  return typeof v === "object" ? undefined : v;
}

/**
 * Turbo's morph makes an element like the one the server sent, and the state hears nothing of it: the screen shows the
 * server's value, the state keeps its own, and what is computed from it goes on from there — without a word (#1039).
 * What an element's bindings show is read before Turbo morphs it (`turbo:before-morph-element`, for a page, a frame and
 * a Stream alike) and again once the morph is over: said once per root when it changed and the binding's value did
 * not. So nothing is said where the morph was kept off (@wcstack/turbo, `data-turbo-permanent`, a prevented event), where
 * the server sent what was shown, or where the page wrote the state itself. Rows and branches are not looked at: the
 * morph takes them out and puts their template back, which `[wcs/inserted-unbound]` tells.
 */
function watchMorph(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  const root = el?.getRootNode() as Document;
  if (phase !== "connected" || root?.nodeType !== 9 || el!.hasAttribute("bind-component")) return;
  const heard = pages.has(root);
  pages.set(root, new WeakRef(engine));
  if (heard) return;
  const told = new WeakSet<Engine>();
  // the bindings by the element that shows them, read once per morph; what they showed before it
  let nodes: Map<Node | null, Binding[]> | null = null;
  let before: Shown[] = [];
  root.addEventListener("turbo:before-morph-element", (event) => {
    const now = pages.get(root)!.deref();
    // (no `newElement`: the element is taken out)
    if (now === undefined || told.has(now) || !(event as CustomEvent).detail?.newElement) return;
    if (nodes === null) {
      nodes = new Map();
      for (const bs of now.rootBindings.values()) {
        for (const b of bs) {
          const at = b.kind === K_TEXT ? b.node.parentNode : b.node;
          const list = nodes.get(at);
          if (list) list.push(b);
          else nodes.set(at, [b]);
        }
      }
      setTimeout(() => {
        const x = before.find(([b, shown, value]) => b.value === value && (b.node.isConnected || b.kind === K_TEXT) && shownBy(b) !== shown);
        nodes = null;
        before = [];
        if (x === undefined) return;
        told.add(now);
        const { node, pattern } = x[0];
        warn(`[wcs/morphed-binding] A Turbo morph overwrote what "${pattern.path}" shows${node.nodeType === 1 ? ` on ${tagOf(node as Element)}` : ""}: the page has the server's value, the state its own. Load @wcstack/turbo, which hands the server's data to the state, or keep the element (data-turbo-permanent). ${ISLANDS_GUIDE}`);
      }, 0);
    }
    for (const b of nodes.get(event.target as Node) ?? []) before.push([b, shownBy(b), b.value]);
  });
}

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
function listValue(engine: Engine, l: StateList): void {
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
function fileRows(engine: Engine, l: StateList): void {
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

/** A concrete path: `pattern`'s wildcards filled with `idx`. */
/**
 * A list synced whose items all carry an id: since 5.0 its rows are matched by it (list.ts byIds), but only while no
 * two items share one — then it is matched by reference, as up to 4.x, and a list fetched again draws every row
 * again (org-planner, mistake 12). Said once per list path (in toldLists: a list told it is not an array has no rows).
 */
function duplicateIds(_engine: Engine, l: StateList): void {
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
function sharedWrite(engine: Engine, p: Pattern, row: StateRow | null, _old: unknown, _value: unknown, direct: boolean): void {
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
function outputWritten(engine: Engine, p: Pattern, _row: unknown, _old: unknown, value: unknown, direct: boolean, element?: boolean): void {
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

/**
 * A drain made patterns (`loose`, before its sweep): a getter may have read a path for the first time — in a
 * row added since, or down a branch of its own code. Checked as the bindings' are; a drain that read no new
 * path schedules nothing. Then the lists outside any row that a `for:` renders (listValue).
 */
function drained(engine: Engine): void {
  if (named.has(engine) && ((engine as any).loose as Pattern[]).length > 0) schedule(engine);
  // (a list whose first sync failed, a missing key, has no value to look at)
  for (const l of engine.rootLists.values()) if (l.view !== null && l.arr !== null) listValue(engine, l);
}

// ---------------------------------------------------------------- a style given an object

/** The names looked at on a native element that has no such property: once per tag and name. */
const lookedProps = new Set<string>();

/**
 * A property binding of a native element whose name the element lacks, before anything is written to it, and has a near
 * one of (`textcontent:`, `disabeld:`, `vlaue:` — issue #957): the value goes to a new property of that name, and
 * nothing on the page changes. With no near name nothing is said: a page may keep data of its own on an element
 * (`record: .` on a row). A name of four letters or fewer has to be one edit away, as in the lint (nativeProperties.ts).
 * Not on a server render, whose DOM lacks properties a browser has, on a customized built-in (`is=`), nor for `if:` / `for:`
 * on an element that is no template (`habits`).
 */
function nearProperty(el: Element, name: string, path: string): void {
  const key = `${el.localName} ${name}`;
  if (name in el || el.localName.includes("-") || /^(?:for|(?:else)?if|else)$/.test(name) || lookedProps.has(key) || el.hasAttribute("is") || document.documentElement.hasAttribute("data-wcs-server")) return;
  lookedProps.add(key);
  const names: string[] = [];
  // (not `for … in`: happy-dom's accessors are not enumerable)
  for (let o: object | null = el; o !== null; o = Object.getPrototypeOf(o)) names.push(...Object.getOwnPropertyNames(o));
  const near = didYouMean(name, names, name.length > 4 ? 2 : 1);
  if (near) warn(`[wcs/property-unknown] <${el.localName}> has no property "${name}" ("${name}: ${path}"): the element shows nothing of it.${near}${LINT_HINT}`);
}

/** The plans looked at (`planProperties`). */
const lookedPlans = new WeakSet<RowPlan>();

/** The property bindings of a row or branch plan, and of the plans it holds: a row's own have no Binding object until they change. */
function planProperties(plan: RowPlan): void {
  if (lookedPlans.has(plan)) return;
  lookedPlans.add(plan);
  for (const s of plan.specs) {
    if (s.plan !== null) planProperties(s.plan);
    for (const br of s.branches ?? []) planProperties(br.plan);
    if (s.kind === K_PROP) {
      let n: Node = plan.fragment;
      for (const i of plan.nodePaths[s.node]) n = n.childNodes[i];
      nearProperty(n as Element, s.name, s.pattern!.path);
    }
  }
}

/**
 * A list was reconciled: its rows' plans are looked at. In a microtask: a list is reconciled first as it is made, before
 * its view is. A list in a row is in the plan of the list around it.
 */
function rowProperties(_engine: Engine, l: StateList): void {
  if (l.parentRow === null) queueMicrotask(() => [l.view, ...(l.extra ?? [])].forEach((v) => v && planProperties(v.plan)));
}

/** The bindings already told about (once per binding). */
const toldStyles = new WeakSet<Binding>();

/**
 * `style:` given an object (JSX's `style={{ width }}`): the element keeps no style, without a word (docs/seam-apps.md,
 * street-reports). Said once per binding. Seen where the value is — the binding's apply, wrapped here (0 B in the core), as
 * are the names of the page's own property bindings and of an `if:` chain's (`nearProperty`).
 * (Up to 4.x this also told a custom element's input that went from a value to undefined, `[wcs/input-undefined]`: the state
 * did not write it, and the element kept the value. Since 5.0 it is written, and the element restores what it started with.)
 */
function watchApply(): void {
  const proto = Binding.prototype;
  const apply = proto.apply;
  proto.apply = function (this: Binding): void {
    if (this.kind === K_PROP) nearProperty(this.node as Element, this.name, this.pattern.path);
    for (const br of this.chain?.branches ?? []) planProperties(br.plan);
    apply.call(this);
    if (this.name === "style" && this.value !== null && typeof this.value === "object" && !toldStyles.has(this)) {
      toldStyles.add(this);
      warn(`[wcs/style-object] "style: ${this.pattern.path}" on <${(this.node as Element).localName}> is given an object: the element keeps no style. Bind each property (style.width: <path>, a string with its unit) or a CSS string (attr.style: <path>).`);
    }
  };
}

/** A re-set: every path is checked again against the new state. */
function recheck(engine: Engine): void {
  checked.delete(engine);
  if (named.has(engine)) schedule(engine);
}

// ---------------------------------------------------------------- recursion's static checks

/**
 * `$recursion` families that can never work (approved simplification: these checks moved out of
 * the core): a suffix naming the recursion structure itself, two families one of which is the
 * other a few repeats deeper, and a concrete key that one of the families expands to.
 */
function checkRecursion(target: Record<string, any>): void {
  const decl = target.$recursion;
  if (decl === null || typeof decl !== "object") return;
  const entries = Object.entries(decl);
  if (entries.length !== 1 || typeof entries[0][1] !== "string") return;
  const [anchor, repeat] = entries[0] as [string, string];
  if (!anchor.endsWith(".*") || !repeat.endsWith(".*")) return;
  const list = anchor.slice(0, -2);
  const key = repeat.slice(0, -2);
  const step = `.${repeat}`;
  const head = `${list}.**`;
  const keys = keysOf(target);
  const families = keys.filter((k) => k.startsWith(head)).map((k) => k.slice(head.length));
  const bad = (why: string): never => raiseError(`[wcs/recursion-declaration-invalid] ${why}`);
  for (const s of families) {
    if (s === `.${key}` || s.startsWith(`.${key}.`)) {
      bad(`"${head}${s}" names the recursion structure itself (the "${key}" lists): recursive getters compute values over the nodes.`);
    }
    for (const t of families) {
      if (t.length > s.length && t.endsWith(s) && new RegExp(`^(?:${esc(step)})+$`).test(t.slice(0, t.length - s.length))) {
        bad(`"${head}${s}" and "${head}${t}" expand to the same concrete path at different depths (they differ by whole repetitions of "${repeat}"). Rename one of them.`);
      }
    }
    const re = new RegExp(`^${esc(anchor)}(?:${esc(step)})*${esc(s)}$`);
    for (const k of keys) {
      if (!k.includes("**") && re.test(k)) bad(`"${k}" is already defined on the state, so the recursive getter "${head}${s}" cannot expand to it.`);
    }
  }
}

/**
 * One accessor declared for several paths (`get "users.*.fullname,employees.*.fullname"()`, 4.22): the paths
 * are separated by "," alone. The core splits at each comma and takes what is between as it is, so a space
 * or an empty entry declares a path nothing reads — refused here, as the lint refuses it.
 */
function accessorLists(target: object): void {
  for (const k of keysOf(target)) {
    if (!k.includes(",")) continue;
    const d = findDescriptor(target, k)!;
    if (d.get === undefined && d.set === undefined) continue;
    const paths = k.split(",");
    if (paths.some((p) => p === "" || /\s/.test(p))) {
      raiseError(`[wcs/accessor-list-syntax] "${k}": the paths of one accessor are separated by "," alone: no space, no empty entry.`);
    }
    accessorListPaths(k, paths, d);
  }
}

/** The accessors declared for several paths already told about (a re-set declares them again). */
const toldAccessorLists = new WeakSet<object>();

/**
 * An accessor declared for several lists whose body names the rows of one of them by a full path
 * (`this["users.*.first"]` in `get "users.*.full,employees.*.full"()`): at the rows of the other lists that
 * path has no row — a read gives undefined, a write throws — and the page shows it only there. Read off the
 * accessor's source when the state is declared, as lint's `wcs/accessor-list-path` reads it: `this[...]` with
 * a literal path (`$getAll("users.*.first", [])` names its rows itself). Said once per accessor.
 */
function accessorListPaths(key: string, paths: string[], d: PropertyDescriptor): void {
  const fn = (d.get ?? d.set)!;
  if (toldAccessorLists.has(fn)) return;
  // the row each path is of: `users.*` for `users.*.full`, "" for a path with no `*`
  const rows = paths.map((p) => p.slice(0, p.lastIndexOf("*") + 1));
  const source = `${d.get ?? ""}${d.set ?? ""}`;
  for (const row of new Set(rows)) {
    // a path of the list whose rows do not have this row: neither the same one, nor one above theirs
    const other = paths.find((_, i) => rows[i] !== row && !rows[i].startsWith(`${row}.`));
    const found = row === "" || other === undefined ? null : new RegExp(`\\[\\s*["'\`](${esc(row)}\\.[^"'\`]*)["'\`]`).exec(source);
    if (found === null) continue;
    toldAccessorLists.add(fn);
    warn(`[wcs/accessor-list-path] The accessor "${key}" names "${found[1]}" by its full path, and it is also declared for "${other}": at its rows that path has no row, so a read gives undefined and a write throws. Write it relative to the row: this["${found[1].slice(row.length)}"].${LINT_HINT}`);
    return;
  }
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let trustedTypesReported = false;

/**
 * An HTML sink write Trusted Types blocked: the browser's message names no fix, so say once
 * per page what to install (the same report as @wcstack/state 3.3).
 */
function failed(_engine: Engine, error: unknown, binding: Binding): void {
  const prop = binding.name === "html" ? "innerHTML" : binding.name;
  if (trustedTypesReported || !(error instanceof TypeError) || !isHtmlSink(prop) || !("trustedTypes" in globalThis)) return;
  trustedTypesReported = true;
  const cause = typeof getTrustedTypesPolicy()?.createHTML === "function"
    ? "The injected policy's createHTML() did not return a TrustedHTML."
    : "No sanitizing policy is installed, and @wcstack/state deliberately does not pass state values through an identity policy — that would defeat the CSP.";
  console.error(
    `[@wcstack/state] Writing to "${prop}" was blocked by Trusted Types (require-trusted-types-for 'script'). ${cause}\n`
    + `Install a sanitizing policy before the first binding is applied:\n`
    + `  globalThis[Symbol.for("wcstack.trustedTypes.policy")] =\n`
    + `    trustedTypes.createPolicy("my-app", { createHTML: (s) => DOMPurify.sanitize(s) });\n`
    + `Or bind the value as text instead of HTML. See docs/csp.md section 7.`,
    { element: binding.node, property: prop },
  );
}

// ---------------------------------------------------------------- the default getter

const warnedDetail = new WeakMap<Element, Set<string>>();

/**
 * A wc-bindable property's event read with the default getter (`e.detail`): warns once per
 * element and property about the two shapes that cannot be what the element meant (README
 * "What the element writes back", as @wcstack/state 3.3). The write is applied as it is.
 * (a) no detail while the element's property has a value — a plain Event, or a forgotten detail;
 * (b) a detail object with a `<name>` key while the property is not an object — a wrapper.
 */
function detail(el: Element, name: string, v: unknown): void {
  const prop = (el as any)[name];
  const reason = v === undefined
    ? prop === undefined ? null : `the event carried no detail (undefined) while element.${name} is ${typeof prop}`
    : v !== null && typeof v === "object" && Object.prototype.hasOwnProperty.call(v, name) && (prop === null || typeof prop !== "object")
      ? `the event's detail is an object with a "${name}" key while element.${name} is ${typeof prop}`
      : null;
  if (reason === null) return;
  let said = warnedDetail.get(el);
  if (said === undefined) warnedDetail.set(el, (said = new Set()));
  if (said.has(name)) return;
  said.add(name);
  console.warn(
    `[@wcstack/state] [wcs/default-getter-mismatch] <${el.localName}> "${name}": ${reason}. `
    + "With no getter, state receives e.detail as-is. Dispatch the value itself as detail, or declare "
    + `getter (e.g. (e) => e.detail.${name}, or (e) => e.target.${name}) on that wcBindable property.`,
  );
}

// ---------------------------------------------------------------- 3.x names 4.0 removed

/**
 * Declarations 3.2 renamed, whose old names 4.0 removed: a declaration under one would do nothing.
 * (The core detected these and the two APIs below up to 4.0.0-rc.3; without this add-on they are
 * ignored like any other unknown `$` key.)
 */
const REMOVED_DECLARATIONS: [string, string][] = [["$streams", "$stream"], ["$updatedCallback", "$renderedCallback"]];
/** APIs 3.2 renamed, whose old names 4.0 removed: reading one fails with the name to write. */
const REMOVED_APIS: Readonly<Record<string, string>> = { "$trackDependency": "$dependOn", "$untrackDependency": "$untracked" };

/** A state that declares a 3.x name 4.0 removed (`$scan` has no successor: $watch or $on). */
function removedDeclarations(target: Record<string, any>): void {
  if (target.$scan !== undefined) raise(M.ScanRemoved);
  for (const [old, name] of REMOVED_DECLARATIONS) if (target[old] !== undefined) raise(M.DeclarationRemoved, [old, name]);
}

// ---------------------------------------------------------------- a volume with no root

/** The root nodes a volume was claimed in, looked at once. */
const volumeRoots = new WeakSet<Node>();

/**
 * A volume grafts onto its root node's root `<wcs-state>` and waits for one (#893): with none, nothing is drawn and
 * nothing said so (3.5.4 reported it; 4.x did not). Looked at once per root node, after the page's `load`: said if no
 * root `<wcs-state>` is there and the node has bindings. A volume a layout puts on every page waits quietly on a page
 * with nothing to draw, and still grafts when a root comes.
 */
function volumeClaimed(el: Element, root: Node): void {
  if (volumeRoots.has(root)) return;
  volumeRoots.add(root);
  afterLoad(() => {
    const r = root as ParentNode;
    if (!r.querySelector(`${config.tagNames.state}:not([mount]):not([bind-component])`) && r.querySelector(`[${config.bindAttributeName}]`)) {
      warn(`[wcs/volume-without-root] <wcs-state mount="${el.getAttribute("mount")}"> has no root <wcs-state> to graft onto: nothing is drawn until one is added.`);
    }
  });
}

// ---------------------------------------------------------------- where the state comes from

/** What `connectedCallback` starts, and what waits for `setInitialState()`: private members of `WcsState` (element.ts). */
interface Sourced extends HTMLElement {
  loadState(): Promise<Record<string, any>>;
  receiveInitial: unknown;
}

const MODULE = '<script type="module">export default { … }</script>';

/** The elements looked at (one taken out before its state came starts again). */
const sourced = new WeakSet<Element>();

/**
 * A `<wcs-state>` connected, before it loads its state.
 * - Its JSON (`state=`, `json=`, a `.json` `src`) does not parse: the browser's message says where, not that the text is
 *   written as a JavaScript object, so what was thrown says that too (#1011).
 * - It names no source, and holds JSON or `export default` that is not a module script: nothing of it is read, and it
 *   waits for `setInitialState()` without a word. Told after the page's `load`, if it still waits (#1005).
 */
function sources(element: HTMLElement): void {
  const el = element as Sourced;
  if (el.hasAttribute("bind-component") || sourced.has(el)) return;
  sourced.add(el);
  const src = el.getAttribute("src");
  if (el.hasAttribute("state") || (src === null ? el.hasAttribute("json") : /\.json(?:[?#]|$)/.test(src))) {
    const load = el.loadState;
    el.loadState = () => load.call(el).catch((e: unknown) => {
      // (`<`: an HTML page came in the file's place, not a mistake in how it is written)
      if (!(e instanceof SyntaxError) || e.message.includes("'<'")) throw e;
      throw new SyntaxError(`${e.message} — the state is read as JSON, not as a JavaScript object: keys and strings in double quotes, no comments, no trailing comma. For a JavaScript object use ${MODULE} or src="./state.js".`, { cause: e });
    });
    return;
  }
  if (src !== null) return;
  afterLoad(() => {
    if (!el.isConnected || !el.receiveInitial) return;
    if (!el.querySelector('script[type="application/json"]') && !/^\s*(\{|export\s+default\b)/.test(el.textContent!)) return;
    warn(`[wcs/state-content-ignored] The state written inside <${el.localName}${el.hasAttribute("mount") ? ` mount="${el.getAttribute("mount")}"` : ""}> is not read: it waits for setInitialState(), and nothing is drawn. Put the JSON script outside it and name its id (state="data"), or use json=, src="./data.json" or ${MODULE}.`);
  });
}

/** A root is about to be bound: what its page holds that will not work, told in this order. */
function mounting(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  if (phase !== "mounting" || !el) return;
  const root = el.getRootNode() as Document;
  secondRoot(el, root);
  bodyBinding(root);
  renderedCopy(el, root, containerOf(root), (engine as any).served);
  eventBeforeBinding(root);
}

export const diagnostics: Feature = {
  name: "diagnostics",
  hooks,
  install(): void {
    hooks.explain = explain;
    hooks.render = render;
    hooks.declared = declared;
    hooks.detail = detail;
    hooks.failed = chain(hooks.failed, failed);
    // the removed names first, before what is installed (the core checked them before it took the
    // state in): a refused state never reaches the other add-ons' runtimes
    const prev = hooks.declare;
    hooks.declare = (engine, target) => {
      removedDeclarations(target);
      prev?.(engine, target);
      checkRecursion(target);
      accessorLists(target);
      onHandlersThis(target);
      recheck(engine);
      watchPostUpdate(engine);
      watchCommands(engine);
      declaredKeys.set(engine, new Set(keysOf(target)));
    };
    hooks.handlerThrew = handlerThrew;
    // asked before what claims it, whichever add-on was installed first
    const claim = hooks.claim;
    hooks.claim = (el, root) => {
      sources(el);
      if (el.hasAttribute("mount")) volumeClaimed(el, root);
      return claim ? claim(el, root) : null;
    };
    hooks.element = chain(chain(chain(chain(hooks.element, mounting), lookLater), watchUnbound), watchMorph);
    hooks.ssrMark = chain(hooks.ssrMark, templateChildren);
    hooks.streamed = streamed;
    hooks.written = chain(chain(chain(chain(chain(hooks.written, written), elementWrote), setterWrote), sharedWrite), outputWritten);
    hooks.drained = chain(chain(hooks.drained, drained), setterDrained);
    hooks.beforeWrite = first(handled, hooks.beforeWrite, beforeSetter);
    hooks.listSynced = chain(chain(chain(chain(chain(hooks.listSynced, listValue), rowsArrived), fileRows), duplicateIds), rowProperties);
    hooks.dollar = first(known, hooks.dollar, (_engine, key) => (Object.hasOwn(REMOVED_APIS, key) ? raise(M.ApiRemoved, [key, REMOVED_APIS[key]]) : undefined));
    watchApply();
    // (a page restored from the back/forward cache is not leaving any more; a server render has no window to hear)
    globalThis.addEventListener?.("pagehide", () => void (leaving = true));
    globalThis.addEventListener?.("pageshow", () => void (leaving = false));
  },
};
export default diagnostics;
