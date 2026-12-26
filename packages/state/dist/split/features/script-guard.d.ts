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
 * The script-guard add-on (@wcstack/state/features/script-guard): 5.0 refuses what a binding would have the browser
 * run as script (docs/migration-v5.md#javascript-url and #attr-on; docs/v5-direction-2026-11.md §3.4 C).
 *
 * - `attr.on*:` writes a handler as a string, which the browser runs as code: refused as the binding is planned (the
 *   page is bound, a `for:` / `if:` template is compiled), as a binding of a form the engine does not take — it fails
 *   the page's initialization, or the content handed over (`[wcs/template-syntax]`, which the lint reports too).
 * - A `javascript:` URL bound to `href` or `src` — as a property, through `attr.`, or as a custom element's input of
 *   that name — is not written, and is reported once per binding as written (`[wcs/javascript-url]`, through
 *   `reportError()`). The value is taken as `undefined`: a native element's property keeps what it has, an input a custom
 *   element declares goes back to what the element started with (undefined after a value), `attr.` removes the
 *   attribute. The check runs last, after the binding's own filters.
 *
 * Up to 4.x both were written as they were: script injection, where a user can reach the value, unless a CSP stops it
 * (the mistake catalogue's `url-or-handler-injection`; 4.0 chose not to refuse them in the core, 2026-10-02).
 *
 * The full entries (`@wcstack/state`, `/auto`, the `wcstack/auto` bundle) install it, as they do native-commands; a
 * `/core` page installs it itself, and without it writes both as 4.x did. It imports hooks.ts and parser/raiseError.ts
 * only (see forms.ts: another core module would cut the split build's core into one more chunk).
 *
 * Not covered: a member a spread (`...:`) writes, a URL the page writes itself (a handler, a component's own code),
 * and the other attributes that take a URL (`action`, `formaction`, an `<object>`'s `data`).
 */

declare const scriptGuard: Feature;

export { scriptGuard as default, scriptGuard };
