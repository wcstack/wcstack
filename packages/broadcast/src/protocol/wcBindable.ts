// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/wc-bindable.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================

// wc-bindable protocol — the manifest contract a custom element exposes as `static wcBindable`,
// letting a binding core (e.g. @wcstack/state) discover and wire it generically.
//
//   properties: observable outputs — the element dispatches `event` on change; observers subscribe.
//   inputs:     settable surface — declarative metadata; optional `attribute` names the input's HTML
//               attribute for tooling and markup authoring. Appliers write the property, never that
//               attribute; reflecting it is the element's job (SPEC-extensions § Applier profile A1, P3).
//               Optional `initial: "target"` says that the element holds a two-way member's value when a
//               binding to it is established (proposed upstream as wc-bindable-protocol#67; read by
//               @wcstack/state since 5.0).
//   commands:   invocable methods — declarative metadata; binding cores call the method by name.
//               Optional `requires` names the declared members (properties or inputs) whose value
//               must be truthy for the command to be carried out — for tooling and diagnostics;
//               it defines no applier behavior (SPEC-extensions § The `requires` hint, 0.11).
//
// Cores interpret `properties`; `inputs` / `commands` and the `attribute` / `initial` / `async` /
// `requires` hints are descriptive metadata (tooling, codegen, remote proxying).
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/wc-bindable.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/wcBindable.ts). Those copies are generated — do not edit them.
/**
 * Observation semantics of a `properties` entry.
 *
 *   "state"  — current value. A snapshot may cache it, and equality-based dedupe is safe.
 *   "event"  — occurrence. Repeated identical payloads are distinct occurrences; never dedupe.
 *   "handle" — live / opaque resource with its own lifecycle (e.g. MediaStream). Not
 *              snapshot-safe and not necessarily serializable; consumers need an explicit
 *              ref / callback surface rather than a value slot.
 */
export type WcBindableSemantics = "state" | "event" | "handle";

export interface IWcBindableProperty {
  readonly name: string;
  readonly event: string;
  readonly getter?: (event: Event) => any;
  /**
   * Optional, additive, forward-compatible. An absent value means **unspecified**, NOT
   * "state": a reader that finds no `semantics` MUST keep the behavior it had before this
   * field existed (deliver the update as-is; do not start deduping, caching or serializing
   * on assumption). Only an explicit value licenses a reader to change its handling.
   */
  readonly semantics?: WcBindableSemantics;
}

export interface IWcBindableInput {
  readonly name: string;
  readonly attribute?: string;
  /**
   * Which side holds the input's value when a binding to it is established — meaningful only for an input also
   * declared in `properties` (a two-way member). `"source"` (the meaning of an absent field): the binding's source.
   * `"target"`: the element — it may already hold a value an application must not overwrite (one it loaded,
   * restored, or is producing). A binding applier that honors it does not apply the first evaluation while the
   * element's value is not `undefined`, and takes the element's value as the previous evaluation (writing it to the
   * source of a two-way binding); while it is `undefined`, it applies the first evaluation as for `"source"`.
   * Later evaluations are applied as usual. Proposed upstream as wc-bindable-protocol#67 (not part of the
   * specification yet: a reader that does not know it skips it).
   */
  readonly initial?: "target" | "source";
}

export interface IWcBindableCommand {
  readonly name: string;
  readonly async?: boolean;
  /**
   * The declared members — entries of `properties` or of `inputs` — whose current value must be
   * truthy for the command to be carried out (wc-bindable 0.11, SPEC-extensions § The `requires`
   * hint). A declaration for tooling, documentation and diagnostics: the element still settles a
   * call made anyway as it documents, and an applier must not skip or drop a call because of it.
   * Do not list a member whose legitimate values include a falsy one (`0`, `""`, `false`), and
   * keep an input listed here readable.
   */
  readonly requires?: readonly string[];
}

export interface IWcBindable {
  readonly protocol: "wc-bindable";
  /** Integer protocol version. All versions >= 1 are core-compatible. */
  readonly version: number;
  readonly properties: readonly IWcBindableProperty[];
  readonly inputs?: readonly IWcBindableInput[];
  readonly commands?: readonly IWcBindableCommand[];
}
