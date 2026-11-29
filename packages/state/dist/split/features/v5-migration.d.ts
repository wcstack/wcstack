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

declare const v5Migration: Feature;

export { v5Migration as default, v5Migration };
