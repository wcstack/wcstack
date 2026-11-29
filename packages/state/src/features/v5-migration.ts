/**
 * The v5-migration add-on (@wcstack/state/features/v5-migration): what 5.0 changes for this page.
 *
 * 5.0 changes defaults (docs/v5-direction-2026-11.md §3, docs/migration-v5.md). A page that does one of the
 * things that change is told once, as `[wcs/v5-migration]`, when it does it — a list fetched again with the
 * same ids, a stored value the first sync overwrites, a form sent because nothing prevented it. What can be
 * read from the markup alone is the lint's (`wcs/v5-migration`); here are the ones only a running page shows.
 * `@wcstack/state` and `/auto` include the add-on, a `/core` page installs it to hear them (as 3.5 told a page
 * about 4.0). It changes nothing a page does, adds nothing to the core, and 5.0 removes it.
 *
 * Once per kind and subject (a list's path, a form, a tag): the keys stay in a set of this module. The text
 * says what happened, what 5.0 does, and what to write for both; the kind is the section of the guide.
 *
 * It imports hooks.ts only, as forms.ts does (see there): the parser or config.ts would make the split build
 * cut the core into more chunks (+490 B gzip and two requests, measured), for pages that never install this.
 * So it hears an element's bindings from the page walker (its specs), and where it has only the element — a form
 * that was sent, a link — it looks for the binding text in each of the element's attributes.
 */
import { chain, hooks, type Feature } from "../hooks";
// (nothing of it is used: see forms.ts — it keeps hooks.ts and this module in one chunk of the split build)
import "../parser/raiseError";
import type { Engine } from "../engine";
import type { Pattern } from "../pattern";
import type { StateList, StateRow } from "../list";
import type { Binding, Spec } from "../dom/view";

const told = new Set<string>();

/** Says `text` once for `kind` and `subject`; `kind` is also the section of docs/migration-v5.md. */
function tell(kind: string, subject: string, text: string): void {
  const key = `${kind} ${subject}`;
  if (told.has(key)) return;
  told.add(key);
  console.warn(`[@wcstack/state] [wcs/v5-migration] ${text} (docs/migration-v5.md#${kind})`);
}

const show = (value: unknown): string => {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > 40 ? `${text.slice(0, 37)}...` : text;
};

const tagOf = (el: Element, attr: Attr): string =>
  `<${el.localName} ${attr.name}="${attr.value.length > 60 ? `${attr.value.slice(0, 57)}...` : attr.value}">`;

/** The attribute of `el` whose text `pattern` finds (the binding attribute, whatever its name). */
const bound = (el: Element, pattern: RegExp): Attr | undefined => [...el.attributes].find((attr) => pattern.test(attr.value));

// ---------------------------------------------------------------- rows matched by id

const plain = (item: unknown): item is Record<string, unknown> => {
  if (typeof item !== "object" || item === null) return false;
  const proto = Object.getPrototypeOf(item);
  return proto === Object.prototype || proto === null;
};

/** The ids of `rows`' items, or null when 5.0 would not match them by id: an item that is not a plain object, has no id, or repeats one. */
function idsOf(rows: readonly StateRow[]): Map<unknown, unknown> | null {
  const ids = new Map<unknown, unknown>();
  for (const row of rows) {
    const item = row.item;
    if (!plain(item) || item.id == null || ids.has(item.id)) return null;
    ids.set(item.id, item);
  }
  return ids;
}

/** A list was given other objects with the ids its rows had: 4.x makes those rows again, 5.0 keeps a row for an id. */
function rowsById(_engine: Engine, list: StateList, old: StateRow[]): void {
  // A getter's list is not told. 5.0 keeps its rows too, but 4.x has nothing to write for it: $listKeys keeps the rows
  // of a list that is assigned, and a getter's is never assigned ([wcs/list-keys-getter]). The first version told
  // them, with $listKeys as what to write — 12 of the 13 lists it named in the repository's apps were getters.
  if (list.pattern.getter !== null || old.length === 0 || list.rows.length === 0) return;
  const before = idsOf(old);
  const now = before && idsOf(list.rows);
  if (!before || !now) return;
  let again = 0;
  for (const [id, item] of now) if (before.has(id) && before.get(id) !== item) again += 1;
  if (again === 0) return;
  const path = list.pattern.path;
  tell("rows-by-id", path, `The list "${path}" got ${again === 1 ? "another object" : `${again} other objects`} with an id a row had, and 4.x made ${again === 1 ? "that row" : "those rows"} again: what the page put there (typed text, the focus) is gone. 5.0 keeps the row of an id. For both, where the list is assigned: $listKeys: { "${path}": "id" }.`);
}

// ---------------------------------------------------------------- $postUpdate with a wildcard

const wrapped = new WeakSet<Engine>();

/** `$postUpdate("rows.*.x")`: the `*` is the caller's row in 4.x (no row at all outside one), every row in 5.0. */
function watchPostUpdate(engine: Engine): void {
  if (wrapped.has(engine)) return;
  wrapped.add(engine);
  const api = (engine as any).api as Record<string, (path: string) => void>;
  const post = api.$postUpdate;
  api.$postUpdate = (path: string) => {
    // (a path that is no string, or starts with the *: the core says what is wrong with it)
    const segments = typeof path === "string" ? path.split(".") : [];
    const at = segments.indexOf("*");
    if (at > 0) {
      const list = segments.slice(0, at).join(".");
      const rest = segments.slice(at + 1).map((segment) => `.${segment}`).join("");
      tell("post-update-wildcard", path, `$postUpdate("${path}"): in 4.x the * is the caller's row (outside a row, nothing is updated); in 5.0 it is every row. For one row in both: $postUpdate("${list}." + index + "${rest}"). For every row in both: $postUpdate("${list}").`);
    }
    post(path);
  };
}

// ---------------------------------------------------------------- declarations

const BEHAVIORS = ["sameValueGuard", "enableDirectionalInitialSync"];

function declared(engine: Engine, target: Record<string, any>): void {
  watchPostUpdate(engine);
  const behavior: unknown = target.$behavior;
  if (typeof behavior !== "object" || behavior === null) return;
  for (const name of BEHAVIORS) {
    if ((behavior as Record<string, unknown>)[name] === false) {
      tell("behavior-removed", name, `$behavior: { ${name}: false } — 5.0 removes this option (${name === "sameValueGuard" ? "a write of the value a path holds is always skipped" : "the first sync always follows the binding's authority, #init="}). Take it out and check the page.`);
    }
  }
}

/** A binding failed and the state has `$errorCallback`: in 4.x the failure goes to the callback only. */
function failed(engine: Engine, _error: unknown, binding: Binding): void {
  if (typeof (engine as any).target?.$errorCallback !== "function") return;
  tell("error-callback", "", `A binding of "${binding.pattern.path}" failed: with $errorCallback, 4.x gives the failure to the callback only, and 5.0 also to reportError() (window.onerror, the console). For both: call reportError(error) in the callback now, and take the line out in 5.0.`);
}

// ---------------------------------------------------------------- an element, as the page is about to bind it

// (dom/view.ts's kinds, repeated — importing that module would cut the split build's core into one more chunk: see forms.ts)
const K_PROP = 1;
const K_ATTR = 3;

const registryOf = (el: Element): CustomElementRegistry | undefined =>
  ((el as any).customElementRegistry ?? globalThis.customElements) as CustomElementRegistry | undefined;

const classOf = (el: Element): any => registryOf(el)?.get(el.localName);

const names = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((each) => String(each?.name)) : [];

/** The binding as it is written: `value#init=element: cart` on `<wcs-storage>`. */
const asWritten = (el: Element, spec: Spec, prefix = ""): string =>
  `<${el.localName}>'s "${prefix}${spec.name}${spec.init === null ? "" : `#init=${spec.init}`}: ${spec.pattern!.path}"`;

/** The value a path holds now; undefined for one that cannot be read yet (a volume's that has not arrived, a getter that throws). */
function valueAt(engine: Engine, pattern: Pattern): unknown {
  try {
    return engine.readUntracked(pattern, null);
  } catch {
    return undefined;
  }
}

const same = (a: unknown, b: unknown): boolean => {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
};

/**
 * `value#init=element` bindings whose element holds nothing, by the pattern they write: there for the microtask
 * their first sync takes.
 */
const unstored = new Map<Pattern, readonly [el: Element, spec: Spec]>();

/**
 * `<wcs-storage>`'s `value`, before its first sync: the stored value the sync writes over, the seed a key that is
 * not stored replaces.
 *
 * The state is read only where the binding is about to read it. The first version read every path to know its seed,
 * `#init=element` included — where the binding reads nothing: the element's value goes to the path. A path that is a
 * getter and a setter (several fields saved as one value: the storage README's accessor pair, which five of the
 * repository's apps use) was then evaluated before the page read it, and the diagnostics add-on's
 * `[wcs/setter-unobserved]`, which waits until a getter has read something, spoke on a page it had been silent on.
 * The seed did not say what happens either: that setter leaves a null out, so nothing was replaced and the notice
 * was wrong. The apps' e2e specs, which read the console, found both.
 */
function storageValue(engine: Engine, el: Element, spec: Spec): void {
  const pattern = spec.pattern!;
  const stored: unknown = (el as any).value;
  if (spec.init === "element") {
    // Nothing is stored: the element holds null, and its first value goes to the path — now (the page is being
    // bound) or in the reaction after this one (the element's package has just loaded). The write says what it
    // replaced (`written`); a setter's write does not, and a path with a setter is not told.
    if (stored === null) {
      unstored.set(pattern, [el, spec]);
      queueMicrotask(() => unstored.delete(pattern));
    }
    return;
  }
  if (spec.init === "none" || stored == null) return;
  // the default (state), #init=state, and #init=auto over a slot that holds a value: the state writes first, and
  // the binding reads the path for it
  const seed = valueAt(engine, pattern);
  if (seed === undefined || same(stored, seed)) return;
  const path = pattern.path;
  tell("storage-first-sync", path, `${asWritten(el, spec)} had loaded ${show(stored)}; the first sync wrote what "${path}" started with (${show(seed)}) over it and the element saved that: the stored value is lost on every load. In 5.0 the stored value wins the first sync. For both: value#init=element: ${path}, with "${path}" started as null.`);
}

/** An element wrote null over a value: the first sync of a `value#init=element` whose key is not stored. */
function missingKey(p: Pattern, seed: unknown): void {
  const first = unstored.get(p);
  if (first === undefined) return;
  tell("storage-missing-key", p.path, `${asWritten(...first)}: nothing is stored, and value#init=element put null over what "${p.path}" started with (${show(seed)}). In 5.0 a key that is not stored leaves the seed. For both: start "${p.path}" as null and give the default where it is read.`);
}

/** A wc-bindable custom element's member bindings: a stored value the first sync writes over, a trigger that starts true, a handle. */
function inspect(engine: Engine, el: Element, members: readonly Spec[]): void {
  const bindable = classOf(el)?.wcBindable;
  if (bindable === undefined) return;
  const inputs = names(bindable.inputs);
  const handles = Array.isArray(bindable.properties)
    ? names(bindable.properties.filter((property: any) => property?.semantics === "handle"))
    : [];
  for (const spec of members) {
    const path = spec.pattern!.path;
    if (spec.name === "value" && inputs.includes("storageKey")) {
      storageValue(engine, el, spec);
    // (read where the binding itself is about to read it — the state wins this sync — so nothing is evaluated early)
    } else if (spec.name === "trigger" && inputs.includes("trigger") && spec.init === null && valueAt(engine, spec.pattern!)) {
      tell("trigger-first-sync", path, `${asWritten(el, spec)}: "${path}" is true when the page is bound, so 4.x runs the element at once. In 5.0 the element wins a trigger's first sync: nothing runs, and "${path}" becomes false. For both: start it false, and write true where the run should start.`);
    } else if (handles.includes(spec.name)) {
      tell("handle-as-value", `${el.localName} ${spec.name}`, `${asWritten(el, spec)}: ${spec.name} is a handle (a live object), bound to a path of the state. 5.0 refuses that. Give it to the element that uses it (the package's README shows how).`);
    }
  }
}

/**
 * The page walker is about to bind an element (the `ssrMark` slot, which it calls with the element's specs — for the
 * page's elements and for what a router or a binder hands over later). The elements of a row or of a branch are
 * planned from their template and do not pass here: a `<wcs-storage>` inside an `if:` or a `for:` is not looked at,
 * as it was not when this walked the page (a template's content is not the page's). No walk of its own: looking at
 * every element of a page cost 35 ms for 10,000 of them (Chromium, CPU x4), for pages that do nothing 5.0 changes.
 */
function binding(engine: Engine, node: Node, source: Element | string | Spec[]): void {
  if (!Array.isArray(source)) return;
  const el = node as Element;
  let members: Spec[] | null = null;
  for (const spec of source) {
    if (spec.kind === K_ATTR && /^on[a-z]+$/i.test(spec.name)) {
      const on = spec.name.toLowerCase();
      tell("attr-on", on, `${asWritten(el, spec, "attr.")} writes a handler as a string. 5.0 refuses attr.on*: (script injection, where a user can reach the value). Bind the event: ${on}: with a method of the state.`);
    } else if (spec.kind === K_PROP && spec.custom) {
      (members ??= []).push(spec);
    }
  }
  if (members === null) return;
  const mine = members;
  if (classOf(el) !== undefined) inspect(engine, el, mine);
  // Its package has not loaded: looked at when it has. The state's own bindings wait for the definition too, and ask
  // for it after this — so the element is seen as it loaded, before the first sync writes to it. (Without this a page
  // whose state is bound first — the usual order of the script tags — was never told: found by the arrival-order
  // suite, docs/formal-methods-study.md §9.) A name that can never be defined is left alone.
  else void registryOf(el)?.whenDefined(el.localName).then(() => inspect(engine, el, mine), () => undefined);
}

// ---------------------------------------------------------------- what an element writes

/** The control whose `input` / `change` is being handled (the write-back that follows is its). */
let typing: Element | null = null;

function typed(event: Event): void {
  // (the control itself, also from inside a shadow root)
  typing = event.composedPath()[0] as Element;
}

// (leading spaces: the URL parser drops them, so `" javascript:…"` runs as one)
const JAVASCRIPT_URL = /^\s*javascript:/i;
/** Roots a `javascript:` URL was written to the state of: looked at when their drain ends. */
const suspect = new WeakSet<Engine>();

function written(engine: Engine, p: Pattern, _row: StateRow | null, old: unknown, value: unknown, _direct: boolean, element?: boolean): void {
  // (a setter's write lands without its values: a path that is a getter and a setter is not told — see storageValue)
  if (element && value === null && old != null) missingKey(p, old);
  if (typeof value !== "string") return;
  if (JAVASCRIPT_URL.test(value)) suspect.add(engine);
  if (element && typeof old === "number" && (typing as HTMLInputElement | null)?.type === "number" && (typing as HTMLInputElement).value === value) {
    tell("number-input", p.path, `"${p.path}" held the number ${old}, and <input type="number"> wrote the string ${show(value)}. In 5.0 a two-way value: on a number input writes a number (null when it is empty). For both: valueAsNumber: ${p.path}.`);
  }
}

const BOUND_URL = /(?:^|;)\s*(?:attr\.)?(?:href|src)\s*[#:|]/i;

// (the selector engine finds the few candidates; a page's ordinary links are never read here)
const URL_CANDIDATES = '[href*="javascript:" i],[src*="javascript:" i]';

/** A bound `href` / `src` that holds a `javascript:` URL. */
function javascriptUrls(engine: Engine): void {
  const state = engine.element as Element | null;
  if (!state) return;
  for (const el of (state.getRootNode() as ParentNode).querySelectorAll(URL_CANDIDATES)) {
    const url = [el.getAttribute("href"), el.getAttribute("src")].find((each) => each !== null && JAVASCRIPT_URL.test(each));
    const attr = url == null ? undefined : bound(el, BOUND_URL);
    if (attr === undefined) continue;
    tell("javascript-url", el.localName, `${tagOf(el, attr)} got a javascript: URL (${show(url)}). 5.0 refuses one in href / src (script injection, where a user can reach the value). Bind the event (onclick:), or give a real URL.`);
  }
}

function drained(engine: Engine): void {
  if (!suspect.has(engine)) return;
  suspect.delete(engine);
  javascriptUrls(engine);
}

/** The URLs the state starts with (no write tells of them). */
function connected(engine: Engine, phase: string): void {
  if (phase === "connected") javascriptUrls(engine);
}

// ---------------------------------------------------------------- a form the browser sends

const ON_SUBMIT = /(?:^|;)\s*onsubmit\s*[#:]/i;
/** A page that was loaded again loses its console: the notice waits here for the next load. */
const SENT_KEY = "wcs:v5-migration:submit";

const sentText = (form: string): string =>
  `${form}: nothing prevented the submission, and the browser sent the form (the page was loaded again, or its fields went into the URL). 5.0 prevents it on a form with neither action nor method. For both: onsubmit#prevent:. A form the browser should send gets method="get" or an action.`;

function submitted(event: Event): void {
  const form = event.target as Element | null;
  const submitter = (event as SubmitEvent).submitter;
  const binding = event.defaultPrevented || form?.localName !== "form" || form.hasAttribute("action") || form.hasAttribute("method")
    || submitter?.hasAttribute("formaction") || submitter?.hasAttribute("formmethod")
    ? undefined
    : bound(form, ON_SUBMIT);
  if (binding === undefined) return;
  const subject = tagOf(form!, binding);
  try {
    globalThis.sessionStorage?.setItem(SENT_KEY, subject);
  } catch {
    // (no storage in this frame: the console is all there is)
  }
  tell("submit-default", subject, sentText(subject));
}

/** The form the page before this one sent (the same tab), told now that there is a console to read it in. */
function sentBefore(): void {
  try {
    const subject = globalThis.sessionStorage?.getItem(SENT_KEY);
    if (subject == null) return;
    globalThis.sessionStorage.removeItem(SENT_KEY);
    tell("submit-default", subject, sentText(subject));
  } catch {
    // (no storage in this frame)
  }
}

export const v5Migration: Feature = {
  name: "v5-migration",
  hooks,
  install(): void {
    hooks.declare = chain(hooks.declare, declared);
    hooks.failed = chain(hooks.failed, failed);
    hooks.listSynced = chain(hooks.listSynced, rowsById);
    hooks.ssrMark = chain(hooks.ssrMark, binding);
    hooks.element = chain(hooks.element, connected);
    hooks.written = chain(hooks.written, written);
    hooks.drained = chain(hooks.drained, drained);
    // (a server render has no window to hear, and no form to send)
    globalThis.addEventListener?.("submit", submitted);
    globalThis.document?.addEventListener("input", typed, true);
    globalThis.document?.addEventListener("change", typed, true);
    sentBefore();
  },
};
export default v5Migration;
