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

/** An add-on entry: `installFeatures([temporal, diagnostics])` before the state is defined. */
interface Feature {
    readonly name: string;
    /** The slots of the build it comes from: it fills only those (the core checks they are its own). */
    readonly hooks: object;
    install(): void;
}

/**
 * The delegation add-on (@wcstack/state/features/delegation): `on<type>#delegate:` — one listener per event type on
 * the root, which runs the handlers of the elements the event passed, innermost first (`event.currentTarget` is the
 * root there). 5.0 attaches every other handler to its element (dom/view.ts attachEvent); up to 4.x this was the
 * default for every event that bubbles (docs/v5-direction-2026-11.md §8.12, decided 2026-11-28).
 *
 * What it is for: a long list with a handler in every row. An element's own listener costs an `addEventListener`
 * per handler and row — building 1,000 rows of two handlers took 15–17 % longer than delegated (§4.3); a delegated
 * handler is a property on its element, and the root's one listener finds it.
 *
 * A type that does not bubble is not delegated (the root would never hear it): its `#delegate` handler listens on its
 * element. A custom element may dispatch a bubbling type without bubbling: that event is heard on the element.
 *
 * It imports hooks.ts only, as forms.ts does (see there): the split build keeps the core's chunks.
 */

declare const delegation: Feature;

export { delegation as default, delegation };
