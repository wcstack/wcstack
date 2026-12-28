import type { Engine } from "../engine";
import { config } from "../config";
import { Binding, K_PROP, type RowPlan } from "../dom/view";
import type { StateList } from "../list";
import { raiseError } from "../parser/raiseError";
import { getTrustedTypesPolicy, isHtmlSink } from "../trustedTypes";
import { M, raise } from "../messages";
import { didYouMean, LINT_HINT } from "./guidance";
import { afterLoad, esc, findDescriptor, keysOf, walkPlan, warn } from "./shared";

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
  walkPlan(plan, (s) => s.kind === K_PROP, (s, el) => nearProperty(el, s.name, s.pattern!.path), lookedPlans);
}

/**
 * A list was reconciled: its rows' plans are looked at. In a microtask: a list is reconciled first as it is made, before
 * its view is. A list in a row is in the plan of the list around it.
 */
export function rowProperties(_engine: Engine, l: StateList): void {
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
export function watchApply(): void {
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

// ---------------------------------------------------------------- recursion's static checks

/**
 * `$recursion` families that can never work (approved simplification: these checks moved out of
 * the core): a suffix naming the recursion structure itself, two families one of which is the
 * other a few repeats deeper, and a concrete key that one of the families expands to.
 */
export function checkRecursion(target: Record<string, any>): void {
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
export function accessorLists(target: object): void {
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

let trustedTypesReported = false;

/**
 * An HTML sink write Trusted Types blocked: the browser's message names no fix, so say once
 * per page what to install (the same report as @wcstack/state 3.3).
 */
export function failed(_engine: Engine, error: unknown, binding: Binding): void {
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
export function detail(el: Element, name: string, v: unknown): void {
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
  warn(
    `[wcs/default-getter-mismatch] <${el.localName}> "${name}": ${reason}. `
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
export const REMOVED_APIS: Readonly<Record<string, string>> = { "$trackDependency": "$dependOn", "$untrackDependency": "$untracked" };

/** A state that declares a 3.x name 4.0 removed (`$scan` has no successor: $watch or $on). */
export function removedDeclarations(target: Record<string, any>): void {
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
export function volumeClaimed(el: Element, root: Node): void {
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
export function sources(element: HTMLElement): void {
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
