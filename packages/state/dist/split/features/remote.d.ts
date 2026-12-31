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

/** What a session on the server is to its connection (hub/server.ts StateSession): a page calls these and hears that. */
declare const DECLARATION: {
    readonly protocol: "wc-bindable";
    readonly version: 1;
    readonly properties: readonly [{
        readonly name: "patch";
        readonly event: "wcs-state:patch";
    }];
    readonly commands: readonly [{
        readonly name: "open";
        readonly async: true;
    }, {
        readonly name: "push";
        readonly async: true;
    }, {
        readonly name: "call";
        readonly async: true;
    }, {
        readonly name: "window";
        readonly async: true;
    }];
};

/** (called by the name in quotes: the build shortens the engine's own `invoke`) */
interface Link {
    invoke(name: string, ...args: unknown[]): Promise<any>;
    close(): void;
}
type Connect = (url: string, declaration: typeof DECLARATION, onPatch: (p: any) => void, onClose: (code?: number) => void) => Link;
declare const remote: Feature;
declare function installRemote(c: Connect): void;

export { DECLARATION, remote as default, installRemote, remote };
export type { Connect, Link };
