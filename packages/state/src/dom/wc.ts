/**
 * Wiring to custom elements that declare the wc-bindable protocol:
 *   static wcBindable = { protocol: "wc-bindable", version: 1,
 *     properties: [{ name, event, getter?, semantics? }],   // element → state
 *     inputs:     [{ name, attribute?, initial? }],          // state → element
 *     commands:   [{ name, async? }] }                       // state invokes
 * Property bindings take their direction and initial authority from the declaration;
 * `command.<m>:` subscribes a method to a command token; `eventToken.<p>:` fires an event
 * token when the element dispatches that property's event; `...:` spreads a state object
 * over every declared property and input.
 */
import type { Engine } from "../engine";
import { raise, M } from "../messages";
import { hooks } from "../hooks";
import type { StateRow } from "../list";
import { adopt, Binding, failSpec, K_CUSTOM, type Block, type Spec } from "./view";
import { pipe } from "./filters";
import { report } from "../parser/raiseError";
// (view.ts imports this module too: the cycle is fine, everything here is used at call time)

interface PropertyDecl {
  event: string;
  getter: ((e: Event) => unknown) | null;
  /** `semantics: "event"`: an occurrence, written even when equal to the current value. */
  occurrence: boolean;
}

export interface Bindable {
  properties: Map<string, PropertyDecl>;
  /** The settable members. Their `attribute` hint is not used: the element reflects its own attributes. */
  inputs: Set<string>;
  commands: Set<string>;
  /**
   * What a path is bound to — the members a spread expands, in this order: the outputs that are not handles (since 5.0: a live
   * resource is not a value, `eventToken.<output>:` receives one), then the inputs (a handle that is one too is a member).
   */
  members: Set<string>;
  /**
   * The two-way members whose element holds the value when a binding is made: their input declares
   * `initial: "target"` (proposed upstream as wc-bindable-protocol#67).
   */
  held: Set<string>;
}

const bindableByClass = new WeakMap<CustomElementConstructor, Bindable | null>();

/** The element's wc-bindable declaration (null when it has none), cached per class. */
export function readBindable(cls: CustomElementConstructor): Bindable | null {
  if (bindableByClass.has(cls)) return bindableByClass.get(cls)!;
  const decl = (cls as any).wcBindable;
  let out: Bindable | null = null;
  if (decl !== null && typeof decl === "object" && decl.protocol === "wc-bindable" && Number.isInteger(decl.version) && decl.version >= 1) {
    out = { properties: new Map(), inputs: new Set(), commands: new Set(), members: new Set(), held: new Set() };
    for (const p of decl.properties ?? []) {
      out.properties.set(p.name, { event: p.event, getter: typeof p.getter === "function" ? p.getter : null, occurrence: p.semantics === "event" });
      if (p.semantics !== "handle") out.members.add(p.name);
    }
    for (const i of decl.inputs ?? []) {
      out.inputs.add(i.name);
      out.members.add(i.name);
      if (i.initial === "target") out.held.add(i.name);
    }
    for (const c of decl.commands ?? []) if (c !== null && typeof c === "object" && typeof c.name === "string") out.commands.add(c.name);
  }
  bindableByClass.set(cls, out);
  return out;
}

/** The registry that defines `el`: a scoped one (`attachShadow({ customElementRegistry })`) or the global one. */
export const registryOf = (el: Element): CustomElementRegistry =>
  ((el as any).customElementRegistry as CustomElementRegistry | null | undefined) ?? customElements;

/**
 * Runs `attach` (for spec `s`) once the element's class is defined (at once when it already is) and
 * upgraded, unless its block went away in the meantime (`pending`). A native element has no definition to wait
 * for: it is attached at once (and refused there, as a custom element with no declaration is).
 */
export function whenDefined(engine: Engine, s: Spec, el: Element, owner: Block | null, attach: (bindable: Bindable | null) => void, later = false): void {
  const tag = el.localName;
  if (!tag.includes("-")) return attach(null);
  const r = registryOf(el);
  // a row built in a fragment takes the registry of the shadow root it goes into (a scoped one)
  // when it is placed, in this drain: wait for that before waiting for a definition
  if (!later && !el.isConnected && !r.get(tag) && "customElementRegistry" in el) {
    queueMicrotask(() => whenDefined(engine, s, el, owner, attach, true));
    return;
  }
  // What the element's class refuses — a member it does not declare, an `#init=` its shape does not allow, a handle, a
  // command or a property it lacks — fails that binding alone, whenever the class arrives (5.0). Up to 4.x a class
  // defined before the page was bound failed the whole page for it, and one defined after failed the binding: the
  // order the scripts arrived in decided whether the page was drawn (#834)
  const run = (): void => {
    try {
      const cls = r.get(tag);
      r.upgrade(el);
      attach(cls ? readBindable(cls) : null);
    } catch (error) {
      failSpec(engine, error, s, el);
    }
  };
  if (!later && r.get(tag)) return run();
  // a row gone while it waited for its registry waits for nothing (its block's cleanups have run)
  if (owner && !owner.alive) return;
  // later, outside any drain: the failure and what was applied are reported by a drain (one for every
  // element the definition upgrades: one `$renderedCallback`)
  pending(r.whenDefined(tag), owner, () => {
    run();
    engine.schedule();
  });
}

/**
 * Runs `fn` once `p` settles, unless `owner` went away first. Its own scope: the reaction holds
 * only `f`, so a removed row of a tag never defined keeps nothing alive.
 */
function pending(p: Promise<unknown>, owner: Block | null, fn: () => void): void {
  let f: (() => void) | null = fn;
  if (owner) (owner.cleanups ??= []).push(() => {
    f = null;
  });
  void p.then(() => f?.());
}

/** A property binding on a member of a custom element's wc-bindable declaration. */
export function attachProperty(engine: Engine, spec: Spec, el: Element, name: string, pattern = spec.pattern!,
  row: StateRow | null, owner: Block | null, bd: Bindable): Binding {
  const out = bd.properties.get(name) ?? null;
  const input = bd.inputs.has(name);
  if (!bd.members.has(name)) raise(out ? M.HandleBound : M.MemberUndeclared, [name, el.localName]);
  // what the member's shape allows: output-only takes element / none, input-only state / none, two-way any
  const init = spec.init;
  const refused = out ? !input && (init === "state" || init === "auto") : init === "element" || init === "auto";
  if (refused) raise(M.InitIncompatible, [init, name]);
  const outputOnly = out !== null && !input;
  const b = new Binding(engine, K_CUSTOM, el, name, pattern, row, owner, spec.filters, undefined);
  b.inFilters = spec.inFilters;
  // state → element (every member but an output-only one)
  adopt(engine, b, !outputOnly);
  // element → state (a declared property). Captured, so that it is called before the element's `eventToken.` and
  // handlers whatever the order written: a command one of them issues dispatches the next event before this one is
  // done, and the older value was written last (#965). Attached in the order written all the same — a token written
  // first hears what a later input makes the element say at once
  if (out && !spec.ro) {
    el.addEventListener(out.event, (e) => {
      if (e.target !== el) return;
      let v: unknown;
      if (out.getter) v = out.getter(e);
      else {
        v = (e as CustomEvent).detail;
        // the protocol's default getter: diagnostics tells the two shapes it can see are wrong
        if (!out.occurrence) hooks.detail?.(el, name, v);
      }
      // our own write echoing back — after undefined, whatever the element restored
      if (b.applying && (b.value === undefined || Object.is(v, b.value))) return;
      v = pipe(b.inFilters, v);
      // the element already shows this value: the apply this write causes must not echo it
      // back to the element it came from
      if (!b.filters) b.value = v;
      engine.write(b.pattern, b.row, v, out.occurrence, true);
    }, true);
  }
  // initial authority: output-only members seed state from the element, others the other way — but (5.0) a two-way
  // member whose input declares `initial: "target"` is held by the element: `<wcs-storage>`'s loaded value, a trigger's
  // false (the proposal of wc-bindable-protocol#67). `#init=` still decides for one binding
  const authority = init ?? (outputOnly ? "element" : out && bd.held.has(name) ? "held" : "state");
  if (authority === "state") {
    if (!outputOnly) engine.applyBinding(b);
  } else if (authority !== "none") {
    // (read now: since 5.0 the element is connected when its bindings are made, in a row and a branch too — 4.x's
    // `#sync=connect` waited for that, and is gone)
    const snapshot = (el as any)[name];
    // `#init=auto`: the state, when its path has a value. Otherwise the state when the element has no value (5.0: `undefined`
    // seeds nothing — `value#init=element` over a key not stored keeps the seed and saves it; up to 4.x the undefined replaced
    // it), and for a held member also when code has written the path since the state loaded (not the seed any more:
    // engine.wrote). An output-only member then keeps what its path holds
    if (authority === "auto" ? engine.readUntracked(b.pattern, b.row) !== undefined : snapshot === undefined || authority === "held" && engine.wrote.has(b.pattern)) {
      if (!outputOnly) engine.applyBinding(b);
    } else {
      if (!b.filters) b.value = snapshot; // seeded from the element: nothing to write back
      engine.write(b.pattern, b.row, snapshot, false, true);
    }
  }
  return b;
}

function noBindable(id: M, el: Element, what: string): never {
  raise(id, [el.localName, what]);
}

/**
 * `command.<method>: $command.<token>` — the element's method subscribes to the token. A native
 * element (no declaration) is called the way the native-commands add-on says, when installed.
 */
export function attachCommand(engine: Engine, spec: Spec, el: Element, owner: Block | null, bd: Bindable | null): void {
  const method = spec.name;
  // (the path, "$command.<token>")
  const token = engine.command(spec.token!.slice(9));
  const call = bd ? null : hooks.nativeCommand?.(el, method);
  if (!call) {
    if (!bd) noBindable(M.NoBindable, el, `command.${method}`);
    if (!bd.commands.has(method)) noBindable(M.NoCommand, el, method);
  }
  const ref = new WeakRef(el);
  const fn = (...args: unknown[]): unknown => {
    const target = ref.deref() as any;
    if (!target) return unsubscribe();
    // detached for now (a route hidden with its nodes kept): not called, still subscribed
    if (target.isConnected) {
      engine.applyFor(target);
      return call ? call(target, args) : target[method](...args);
    }
  };
  const unsubscribe = token.subscribe(fn);
  if (owner) (owner.cleanups ??= []).push(unsubscribe);
}

/** `eventToken.<property>: <token>` — the property's event fires the event token. */
export function attachEventToken(engine: Engine, spec: Spec, el: Element, row: StateRow | null, bd: Bindable | null): void {
  const prop = spec.name;
  if (!bd) noBindable(M.NoBindable, el, `eventToken.${prop}`);
  const decl = bd.properties.get(prop);
  if (!decl) noBindable(M.NoProperty, el, prop);
  const name = spec.token!;
  el.addEventListener(decl.event, (e) => {
    if (e.target !== el) return;
    if (spec.prevent) e.preventDefault();
    if (spec.stop) e.stopPropagation();
    try {
      engine.fireEventToken(name, e, row);
    } catch (error) {
      report(error);
    }
  });
}

/** `...: path` — one property binding per declared property and input (explicit bindings win). */
export function attachSpread(engine: Engine, spec: Spec, el: Element, row: StateRow | null, owner: Block | null, bd: Bindable | null): void {
  if (!bd) noBindable(M.SpreadNoBindable, el, `"...: ${spec.pattern!.path}"`);
  for (const name of bd.members) {
    if (spec.exclude?.includes(name)) continue;
    const p = engine.pattern(`${spec.pattern!.path}.${name}`);
    const r = p.depth === 0 ? null : row;
    attachProperty(engine, { ...spec, init: null }, el, name, p, r, owner, bd);
  }
}
