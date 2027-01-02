/**
 * The places the core calls into add-ons (docs/state-engine-rewrite/addons-plan.ja.md §1.2).
 *
 * Add-ons ship as separate entries of the same build as the core (`features/*`): they reach
 * the core's internals directly, and the core only calls out through these slots. A slot is
 * empty until an installed feature fills it (the object starts with none: a list of null slots
 * would be the core's bytes), so a page without the feature pays one `?.` check. A feature
 * restoring a slot may set it to null.
 * Slots are added with the first feature that needs them; several features share one through
 * chain / first. The slots `element` and `detail` keep their names (a DevTools-facing field and a DOM
 * name share them); the others are shortened by the build. An empty slot is read through
 * Object.prototype: a page that polluted it (a value under `element`, say) breaks the core loudly
 * there, as it does wherever the core reads a plain object's keys (`$behavior`); not defended.
 */
import type { Engine } from "./engine";
import type { Pattern } from "./pattern";
import type { StateList, StateRow } from "./list";
import type { Binding, RowPlan, Spec } from "./dom/view";
import type { Volume } from "./scopes/volume";

export interface Hooks {
  /** Diagnostics: extra text for an error message (did-you-mean, lint pointer, how to fix). */
  explain?: ((message: string, subject?: string, candidates?: Iterable<string>) => string) | null;
  /** Diagnostics: the full sentence of a numbered core message (`src/messages.ts`). */
  render?: ((id: number, args: readonly unknown[]) => string) | null;
  /**
   * A write before it is applied (`element`: an element wrote it back, not code); true = the
   * add-on handled it ($listKeys, a read-only mount dropping an element's write).
   */
  beforeWrite?: ((engine: Engine, p: Pattern, row: StateRow | null, value: unknown, element: boolean) => boolean) | null;
  /** A write landed: `direct` for a data write (then `old` is the value before, `value` the new one). */
  /** `element`: an element wrote it (a binding's write-back or its initial value), not code. */
  written?: ((engine: Engine, p: Pattern, row: StateRow | null, old: unknown, value: unknown, direct: boolean, element?: boolean) => void) | null;
  /**
   * The page is about to give an instance's state a value (`on`), and gave it: a DCC's input, written through the
   * element's accessor. The temporal add-on keeps one that comes before the watches start (WatchRuntime.early).
   */
  given?: ((engine: Engine, on: boolean) => void) | null;
  /** A change reached a getter occurrence whose cached value was current (it may now differ). */
  getterReached?: ((engine: Engine, g: Pattern, row: StateRow | null) => void) | null;
  /** A list was reconciled with a new value; `old` are its rows before. */
  listSynced?: ((engine: Engine, list: StateList, old: StateRow[]) => void) | null;
  /** A drain ended (after its report and `$renderedCallback`). */
  drained?: ((engine: Engine) => void) | null;
  /** A state object was received (construction, or a re-set before it replaces the old one). */
  declare?: ((engine: Engine, target: Record<string, any>) => void) | null;
  /**
   * A root engine's lifecycle: "mounting" (created, its page not bound yet), "back" (its `<wcs-state>`
   * connected again, before `$connectedCallback` runs again: it holds its root again, unless another
   * one bound it meanwhile), "connected" (after `$connectedCallback`, and on reconnect), "disconnected",
   * "reset" (after a re-set).
   */
  element?: ((engine: Engine, phase: "mounting" | "back" | "connected" | "disconnected" | "reset") => void) | null;
  /**
   * A volume ([scopes]): "grafted" once its data and accessors are in the tree (what it throws is reported, and the volume stays
   * without what the add-on does); then its element left the page ("disconnected") or is back ("connected").
   */
  volume?: ((engine: Engine, v: Volume, phase: "grafted" | "connected" | "disconnected") => void) | null;
  /**
   * A `<wcs-state>` an add-on takes over instead of it becoming a root (a volume, a DCC
   * definition): asked when it connects; the core then only loads its state.
   */
  claim?: ((el: HTMLElement, root: Node) => Claimed | null) | null;
  /** A `$` name the core does not know. */
  dollar?: ((engine: Engine, key: string, at?: string) => unknown) | null;
  /** A binding failed to apply (reported after the drain, before `$errorCallback` / the console). */
  failed?: ((engine: Engine, error: unknown, binding: Binding) => void) | null;
  /**
   * A plain property binding on a custom element, made and not yet registered or applied (a
   * component mount's wiring, `state.x: path`); true = an add-on took it over.
   */
  hostBinding?: ((binding: Binding, ro: boolean) => boolean) | null;
  /**
   * What a mounted component's pattern reads: its host's engine and pattern, with the component's tag and
   * the names it has for a key (scopes fills it; diagnostics checks the path where the tree is).
   */
  hostOf?: ((engine: Engine, p: Pattern) => [Engine, Pattern, string, string[]] | undefined) | null;
  /** An element whose content an add-on binds (a Light DOM component): the walker leaves it. */
  componentScope?: ((el: Element) => boolean) | null;
  /**
   * The page walker replaced a structural template with its anchor (`source` is the template),
   * bound a mustache text node (`source` is its expression), or is about to bind an element
   * (`source` is its specs, which the hook may take some out of): SSR records the first two, and
   * on the server leaves `outerHTML:` to the client; diagnostics looks at the template.
   */
  ssrMark?: ((engine: Engine, node: Node, source: Element | string | Spec[]) => void) | null;
  /**
   * A block is about to be cloned from `plan` for the view anchored at `anchor`: an add-on may
   * hand over existing nodes instead (SSR hydration) — the block's top-level nodes, already where
   * the block renders (the view inserts nothing), with the plan's nodes in them in `plan.scratch`.
   */
  adopt?: ((plan: RowPlan, anchor: Node, isFor: boolean) => ChildNode[] | null) | null;
  /**
   * A Light DOM component's engine is about to bind `root` (its host): SSR hands over the server's
   * nodes there too; the function returned is called when the walk is done.
   */
  adoptScope?: ((root: Node, engine: Engine) => (() => void) | null) | null;
  /** A path a binding (or, with `watch`, a `$watch` key) names: diagnostics checks it exists. */
  declared?: ((engine: Engine, p: Pattern, watch?: boolean) => void) | null;
  /** `<wcs-state>` was defined in `registry`: an add-on defines its own tags there (`<wcs-ssr>`). */
  tags?: ((registry: CustomElementRegistry) => void) | null;
  /** A wc-bindable property's event read with the default getter (`e.detail`): diagnostics checks its shape. */
  detail?: ((el: Element, name: string, detail: unknown) => void) | null;
  /** The handler `path` of a delegated `on<type>:` threw (reported already): diagnostics says when `currentTarget` is why. */
  handlerThrew?: ((engine: Engine, path: string, type: string) => void) | null;
  /**
   * `on<type>#delegate:` (the delegation add-on; 5.0 attaches every handler to its element otherwise). `delegates`:
   * as a plan is made, whether the type is delegated — it bubbles — and the root listens for it from then on.
   * `delegateTo`: an element's handler `h` of a delegated spec, which the root's listener runs.
   */
  delegates?: ((engine: Engine, type: string) => boolean) | null;
  delegateTo?: ((engine: Engine, node: Node, s: Spec, h: (e: Event) => void) => void) | null;
  /**
   * A binding's spec was made, as the page or a template is planned (the rows and branches too): an add-on may
   * refuse it by throwing, or add an output filter (script-guard: `attr.on*:`, a `javascript:` URL in `href` / `src`).
   */
  planned?: ((s: Spec) => void) | null;
  /**
   * `command.<method>:` on an element with no wc-bindable declaration: how a native element's
   * method is called (native-commands), or null for a custom element. The add-on throws for a
   * method a native element may not be commanded to run.
   */
  nativeCommand?: ((el: Element, method: string) => NativeCall | null) | null;
  /** The split auto entry: loads and installs add-ons of its build by name (a state's `$features`). */
  load?: ((names: string[]) => Promise<void>) | null;
  /**
   * An event an add-on (or the core) reports for the DevTools protocol (a `$watch` handler fired or
   * threw, a `$watch` chain or an update loop cut, a path that does not resolve): `event` is the
   * protocol's payload, its keys quoted (`{ "type": "state:watch-fired", "path": … }`). Called as
   * `hooks.noticed?.(engine, {…})`, the payload is built only while the slot is filled.
   */
  noticed?: ((engine: Engine, event: Record<string, unknown>) => void) | null;
  /**
   * A `$stream` run (temporal → diagnostics). `kind` 0: it failed (`value` is the error). 1: its fold is
   * about to run on `value`, the accumulator — the function returned, if any, is called with what the fold
   * returned. 2: the page wrote its value while it runs. 3: its source returned `value`, neither an async
   * iterable nor a ReadableStream (the run then fails with a TypeError: kind 0 follows).
   */
  streamed?: ((engine: Engine, name: string, kind: number, value?: unknown) => ((next: unknown) => void) | void) | null;
}

/** Calls a native element's command method with what the token was emitted with. */
export type NativeCall = (target: Element, args: unknown[]) => unknown;

/** What an add-on does with a `<wcs-state>` it claimed. */
export interface Claimed {
  /** Where the state comes from, when not from the element's own sources. */
  load?(): Promise<Record<string, any>>;
  /**
   * The loaded state; `connectedCallbackPromise` resolves when this is done, and `built` is called
   * once its bindings are built (before `$connectedCallback`: getBindingsReady resolves then, as for a
   * root). When it (or the load) throws, the core reports the failure and rejects the promise with
   * it — a DCC definition, a component mount: 3.x's README promises it for their configuration
   * errors, and 4.0 also rejects where 3.x did not (a component whose root failed: 3.x left it
   * unsettled; a second mount in one scope: 3.x resolved it) — or resolves it, for a lenient claim.
   */
  start(state: Record<string, any>, built: () => void): Promise<void> | void;
  /** A failure resolves `connectedCallbackPromise` instead (a volume settles without grafting, as 3.x). */
  lenient?: boolean;
  /** A volume that has not grafted. Once its promise settled: refused, or its state failed to load (reported). */
  pending?(): boolean;
  connected(): void;
  disconnected(): void;
  /** `setInitialState` after the start. */
  reset(state: Record<string, any>): void;
}

export const hooks: Hooks = {};

type HookFn = (...args: any[]) => any;

/*
 * A feature fills a slot by assigning it (`hooks.written = chain(hooks.written, fn)`), never by
 * its name as a string: the slot names are shortened by the build (mangle.mjs) like any internal
 * property.
 */

/** A slot several features share: `fn` runs after whatever is there. */
export function chain<F extends HookFn>(prev: F | null | undefined, fn: F): F {
  return prev == null ? fn : ((...a: unknown[]) => { prev(...a); fn(...a); }) as F;
}

/** A slot whose first answer wins (`answered` tells one): `fn` is asked when what is there does not answer. */
export function first<F extends HookFn>(answered: (r: unknown) => boolean, prev: F | null | undefined, fn: F): F {
  return prev == null ? fn : ((...a: unknown[]) => { const r = prev(...a); return answered(r) ? r : fn(...a); }) as F;
}

/** `beforeWrite`: the first feature that handles the write. */
export const handled = (r: unknown): boolean => r === true;
/** `dollar`: the first feature that knows the `$` name (a value, possibly null or false). */
export const known = (r: unknown): boolean => r !== undefined;
/** `claim`: the first feature that takes the `<wcs-state>`. */
export const taken = (r: unknown): boolean => r != null;

/** An add-on entry: `installFeatures([temporal, diagnostics])` before the state is defined. */
export interface Feature {
  readonly name: string;
  /** The slots of the build it comes from: it fills only those (the core checks they are its own). */
  readonly hooks: object;
  install(): void;
}

const installed = new Set<string>();

export function installFeatures(features: readonly Feature[]): void {
  for (const f of features) {
    if (installed.has(f.name)) continue;
    // An add-on of another copy of the engine — another version (a vendor directory replaced in place),
    // or the same files under another URL (esm.run) — fills that copy's slots: its name would pass
    // requireFeature, and a `$watch` would never run, without a word (docs/seam-apps.md, prod-booking)
    if (f.hooks !== hooks) {
      throw new Error(`[@wcstack/state] [wcs/feature-foreign] The add-on "${f.name}" is from another copy of @wcstack/state (another version, or another URL): load the core and its add-ons from one build`);
    }
    installed.add(f.name);
    f.install();
  }
}

/**
 * A state's `$features` before its engine is made: the missing add-ons, loaded where an entry can
 * load them (`hooks.load`); undefined when there is nothing to wait for. The engine then checks
 * every name (a bundle or the full build only checks).
 */
export function loadFeatures(state: Record<string, any>): Promise<void> | undefined {
  const names = state.$features;
  if (hooks.load != null && Array.isArray(names)) {
    const missing = names.filter((n) => !installed.has(n));
    if (missing.length > 0) return hooks.load(missing);
  }
}

/** The barrier: a declaration that needs a feature the page did not install. */
export function requireFeature(feature: string, what: string): void {
  if (!installed.has(feature)) {
    throw new Error(`[@wcstack/state] [wcs/feature-not-installed] ${what} needs the add-on @wcstack/state/features/${feature}`);
  }
}
