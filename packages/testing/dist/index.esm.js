import { pathToFileURL } from 'node:url';
import { setInnerHTML, waitForReady, installGlobals } from '@wcstack/server';

const isString = (value) => typeof value === "string";
const isNumber = (value) => typeof value === "number";
const isBoolean = (value) => typeof value === "boolean";
const isFunction = (value) => typeof value === "function";
const isObject = (value) => typeof value === "object" && value !== null;
const isAny = () => true;
/**
 * Refuses an option the helper does not have, or a value not of the option's type, before the helper
 * does anything — as every package's `bootstrapXxx()` does. A misspelt option did nothing:
 * `mount(html, { resolveModul })` failed later with Node's `ERR_UNSUPPORTED_ESM_URL_SCHEME`, far from
 * the typo (docs/seam-apps.md, homeroom). An option whose value is `undefined` is skipped.
 */
function checkOptions(helper, options, spec, hint = "") {
    const list = () => Object.entries(spec).map(([name, [, type]]) => `${name} (${type})`).join(", ");
    if (!isObject(options) || Array.isArray(options)) {
        throw new Error(`@wcstack/testing: ${helper}: its options must be an object. Its options: ${list()}.`);
    }
    for (const [name, value] of Object.entries(options)) {
        if (value === undefined)
            continue;
        const entry = Object.hasOwn(spec, name) ? spec[name] : undefined;
        if (entry === undefined || !entry[0](value)) {
            throw new Error(`@wcstack/testing: ${helper}: "${name}" is not one of its options, or not of the option's type. Its options: ${list()}.${hint}`);
        }
    }
}

/**
 * mount() — the README recipe ("Testing Your Page", @wcstack/state) as one call:
 * register the elements, insert the HTML, wait for every element and binding
 * under it, and hand back typed accessors for the page's `<wcs-state>`s.
 *
 * The wait is `@wcstack/server`'s `waitForReady` — the same stabilization loop
 * `renderToString` performs, so `<wcs-router>`'s first route, a `$connectedCallback`
 * that inserts more elements, and `<wcs-state>`'s binding construction are all
 * covered by the one call (docs/app-testing-and-typescript-impl-plan.md D11).
 *
 * The HTML goes in through `@wcstack/server`'s `setInnerHTML`, as in `renderToString`: happy-dom's
 * parser moves a `<template>` written in a table (`<tbody><template data-wcs="for: rows"><tr>…`) out
 * of it and leaves its rows behind, where browsers keep it; `setInnerHTML` puts it back.
 *
 * A `<template shadowrootmode>` in the HTML becomes its parent's shadow root, as a browser's parser
 * makes it (happy-dom leaves it a child), so a Declarative Custom Component's definition written in
 * the mounted HTML defines its tag; `mount()` waits for the definitions and for their instances.
 */
/**
 * A browser's parser turns `<template shadowrootmode>` into its parent's shadow root; happy-dom's
 * leaves it a child. A Declarative Custom Component's definition then had no shadow root: its
 * `<wcs-state>` never ran, its tag was never defined, `mount()` resolved, and nothing was said before
 * the test ended (docs/seam-apps.md, garden-plots). Done here for what was mounted, nested ones too.
 */
function attachDeclarativeShadowRoots(root) {
    for (const template of [...root.querySelectorAll("template[shadowrootmode]")]) {
        const host = template.parentElement;
        const mode = template.getAttribute("shadowrootmode");
        if (host === null || host.shadowRoot !== null || (mode !== "open" && mode !== "closed"))
            continue;
        const shadow = host.attachShadow({ mode });
        shadow.appendChild(template.content);
        template.remove();
        attachDeclarativeShadowRoots(shadow);
    }
}
/**
 * Waits for the page's Declarative Custom Components: each definition's `<wcs-state>` (which defines
 * the tag), then the instances it made — theirs are in shadow roots, where `waitForReady` does not
 * look — and the ones those hold. A definition that fails is @wcstack/state's to report.
 */
async function waitForDccs(root, stateTagName, maxIterations = 10) {
    const seen = new WeakSet();
    for (let i = 0; i < maxIterations; i++) {
        const states = [];
        const walk = (parent) => {
            for (const el of parent.querySelectorAll("*")) {
                const shadow = el.shadowRoot;
                if (shadow === null)
                    continue;
                // a definition, or an instance of one (a DCC's class has `stateElement`)
                if (!seen.has(el) && (el.hasAttribute("data-wc-definition") || "stateElement" in el)) {
                    seen.add(el);
                    const state = shadow.querySelector(stateTagName);
                    if (state !== null)
                        states.push(state);
                }
                walk(shadow);
            }
        };
        walk(root);
        if (states.length === 0)
            break;
        await Promise.all(states.map((state) => state.connectedCallbackPromise?.then(undefined, () => undefined)));
    }
}
let inlineScriptLoaderPatched = false;
/**
 * Route `<wcs-state>` inline `<script type="module">` through the `data:` URL
 * loader. Node cannot import `blob:` URLs, so the browser path (`URL.createObjectURL`)
 * would leave an inline-script state pending forever; the loader falls back to a
 * `data:` URL when `createObjectURL` is absent — the switch `@wcstack/server` flipped
 * for SSR up to 4.34 (it now gives the Blob a base64 `data:` URL instead). Applied once per process, only when a browser-style
 * `createObjectURL` is present (i.e. under vitest's happy-dom environment).
 */
function patchInlineScriptLoader() {
    if (inlineScriptLoaderPatched)
        return;
    inlineScriptLoaderPatched = true;
    if (typeof URL.createObjectURL === "function") {
        URL.createObjectURL = undefined;
    }
}
const TEXT_SETTER_PATCHED = Symbol.for("wcstack.testing.textSetterPatched");
/**
 * happy-dom's `textContent` setter treats a numeric `0` as empty (and `innerText`
 * throws on any non-string), whereas browsers stringify: `el.textContent = 0`
 * renders "0". A `textContent: count` binding assigns the raw number, so a count
 * that reaches zero would vanish only under happy-dom. Wrap the setters on every
 * prototype that owns one (Node, Element, HTMLElement) to coerce the way the
 * DOM spec does (`null` → "", anything else → `String(value)`). Idempotent per
 * prototype, so a fresh window from `installDom()` gets patched too.
 */
function patchTextSetters() {
    const targets = [
        [globalThis.Node, "textContent"],
        [globalThis.Element, "textContent"],
        [globalThis.HTMLElement, "textContent"],
        [globalThis.HTMLElement, "innerText"],
    ];
    for (const [ctor, property] of targets) {
        const proto = ctor?.prototype;
        if (proto === undefined)
            continue;
        const marker = `${String(TEXT_SETTER_PATCHED)}:${property}`;
        // own-property check: Element.prototype inherits Node.prototype's marker, and an
        // inherited marker must not make the Element setter (the one happy-dom uses) skip.
        if (Object.prototype.hasOwnProperty.call(proto, marker))
            continue;
        const descriptor = Object.getOwnPropertyDescriptor(proto, property);
        if (descriptor?.set === undefined)
            continue;
        const originalSet = descriptor.set;
        Object.defineProperty(proto, property, {
            ...descriptor,
            set(value) {
                originalSet.call(this, value === null || value === undefined ? "" : String(value));
            },
        });
        Object.defineProperty(proto, marker, { value: true, enumerable: false, configurable: true });
    }
}
/**
 * The global key a renderer installs its module resolver under, for `<wcs-state src>` (the
 * ssr-snapshot protocol's `SSR_MODULE_RESOLVER_KEY`, /protocol/ssr-snapshot.ts): `Symbol.for`, so
 * `@wcstack/state` reads the same key without either package importing the other's copy.
 */
const MODULE_RESOLVER_KEY = Symbol.for("wcstack.ssr.resolveModule");
/** The number of the mount (each mount's `src` modules are its own). */
let mounts = 0;
/**
 * Puts a resolver for `<wcs-state src>` modules on the global key for the length of one mount, as
 * `renderToString` does for a render: `file:` / `data:` are imported as they are, any other URL from
 * the file `resolve` returns — with the mount's number in its query, since Node keeps a module per URL
 * (without it, every mount would get the first mount's state object). Without `resolve`, or when it
 * returns nothing, it throws saying what to do (Node's own error was `ERR_UNSUPPORTED_ESM_URL_SCHEME`).
 * Returns the function that puts back what was there.
 */
function installModuleResolver(resolve) {
    const g = globalThis;
    const had = Object.prototype.hasOwnProperty.call(g, MODULE_RESOLVER_KEY);
    const previous = g[MODULE_RESOLVER_KEY];
    const n = ++mounts;
    g[MODULE_RESOLVER_KEY] = (url) => {
        const u = new URL(url);
        if (u.protocol === "file:" || u.protocol === "data:")
            return null;
        const local = resolve?.(u);
        if (local === null || local === undefined) {
            throw new Error(`@wcstack/testing: <wcs-state src> names ${url}, which Node cannot import (its loader reads file: and data: URLs). ` +
                (resolve === undefined
                    ? `Pass mount(html, { resolveModule }) to map it to a local file — e.g. resolveModule: (url) => new URL("." + url.pathname, import.meta.url) — or write the state in the HTML (json=, or an inline <script type="module">).`
                    : "resolveModule returned no file for it."));
        }
        const file = local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
        file.searchParams.set("wcs-mount", String(n));
        return file.href;
    };
    return () => {
        if (had)
            g[MODULE_RESOLVER_KEY] = previous;
        else
            delete g[MODULE_RESOLVER_KEY];
    };
}
/**
 * A `<wcs-state>` in `html` that would wait for `setInitialState()`: none of `state` / `src` / `json`
 * and no inline `<script type="module">` (the element's resolution order, @wcstack/state README "State
 * Initialization"). A test cannot call `setInitialState()` before `mount()` returns, so `mount()` would
 * never resolve — it used to time out without a word. A root or a volume (`mount=`); not a
 * `bind-component` element (its state is its host's property), and not one inside a `<template>`
 * (template content is not in the page: a `for:` / `if:` row, a route, a DCC definition).
 */
/** The HTML parsed out of the page, for the checks made before it goes in. */
function parseProbe(html) {
    const probe = document.createElement("template");
    setInnerHTML(probe, html);
    return probe.content;
}
function findWaitingState(probe, stateTagName) {
    return [...probe.querySelectorAll(stateTagName)].find((el) => !el.hasAttribute("bind-component") &&
        !el.hasAttribute("state") &&
        !el.hasAttribute("src") &&
        !el.hasAttribute("json") &&
        el.querySelector('script[type="module"]') === null);
}
/** `<wcs-state mount="cfg">` — the element as written (its start tag), for a message. */
function startTag(el) {
    const attributes = [...el.attributes].map((a) => (a.value === "" ? ` ${a.name}` : ` ${a.name}="${a.value}"`));
    return `<${el.localName}${attributes.join("")}>`;
}
async function defaultBootstraps() {
    // Lazy: the element classes bind their base class at module evaluation, which
    // must happen after the DOM globals exist (installDom() in bare Node).
    const { bootstrapState } = await import('@wcstack/state');
    return [bootstrapState];
}
const MOUNT_OPTIONS = {
    root: [(value) => value === "document" || value === "shadow", `"document" or "shadow"`],
    bootstrap: [(value) => Array.isArray(value) && value.every(isFunction), "an array of functions"],
    stateTagName: [isString, "a string"],
    maxIterations: [isNumber, "a number"],
    resolveModule: [isFunction, "a function"],
};
async function mount(html, options = {}) {
    // before anything touches the document: a misspelt option used to be ignored
    checkOptions("mount()", options, MOUNT_OPTIONS);
    const stateTagName = options.stateTagName ?? "wcs-state";
    const probe = parseProbe(html);
    const waiting = findWaitingState(probe, stateTagName);
    if (waiting !== undefined) {
        throw new Error(`@wcstack/testing: ${startTag(waiting)} has no state to load (no state, src or json attribute, and no inline <script type="module">), ` +
            `so it waits for setInitialState() — which a test cannot call before mount() returns: mount() would never resolve. ` +
            `Give it its state in the HTML: json='{"count": 0}', an inline <script type="module">export default { … }</script>, ` +
            `or src="./state.js" with mount(html, { resolveModule }).`);
    }
    patchInlineScriptLoader();
    patchTextSetters();
    for (const bootstrap of options.bootstrap ?? (await defaultBootstraps())) {
        await bootstrap();
    }
    // `bootstrap` replaces the default `[bootstrapState]`. A list without it left the page's `<wcs-state>` an
    // unknown element: every binding stayed as written, and mount() resolved without a word — the README and
    // the skill said to "add" the router (the Advent Calendar's record, docs/v4-direction-2026-10.md §5.27).
    if (customElements.get(stateTagName) === undefined && probe.querySelector(stateTagName) !== null) {
        throw new Error(`@wcstack/testing: the page has a <${stateTagName}>, but no element is defined under that name after the bootstraps ran, ` +
            `so nothing on the page would be bound. A \`bootstrap\` list replaces the default [bootstrapState]: put it in the list too — ` +
            `bootstrap: [async () => (await import("@wcstack/router")).bootstrapRouter(), async () => (await import("@wcstack/state")).bootstrapState()]. ` +
            `If bootstrapState({ tagNames }) renamed the tag, pass the name as stateTagName.`);
    }
    let root;
    let container;
    const restoreResolver = installModuleResolver(options.resolveModule);
    try {
        if (options.root === "shadow") {
            const host = document.createElement("div");
            host.setAttribute("data-wcs-testing-host", "");
            const shadow = host.attachShadow({ mode: "open" });
            setInnerHTML(shadow, html);
            attachDeclarativeShadowRoots(shadow);
            document.body.appendChild(host);
            root = shadow;
            container = host;
        }
        else {
            // Built out of the page, then moved in: each top-level node connects with its children, and a
            // declarative shadow root is whole when its host connects — as a browser's parser leaves the page
            // before a module script upgrades it. Filled in place, happy-dom connects each element at its start
            // tag, before its children are parsed: a `<wcs-state>` written before a DCC definition's markup took
            // the content as it stood then (the instances came up without that markup, without a word), and a
            // `<wcs-link>` moved no text into its `<a>` and built its `href` before the router had read its
            // basename — `/app/next` became `/next` (the Advent Calendar's record, docs/v4-direction-2026-10.md §5.27).
            const holder = document.createElement("div");
            setInnerHTML(holder, html);
            attachDeclarativeShadowRoots(holder);
            document.body.innerHTML = "";
            while (holder.firstChild !== null)
                document.body.appendChild(holder.firstChild);
            root = document;
            container = document.body;
        }
        await waitForReady(root, { maxIterations: options.maxIterations });
        await waitForDccs(root, stateTagName, options.maxIterations);
    }
    finally {
        restoreResolver();
    }
    return {
        root,
        container,
        state(...legacyArgs) {
            if (legacyArgs.length > 0) {
                throw new Error(`@wcstack/testing: state(name) was removed in v2 — there is one state tree per root. ` +
                    `Mount the named state onto the tree (<wcs-state mount="...">) and read it by its path prefix via state().`);
            }
            const element = [...root.querySelectorAll(stateTagName)]
                .find((el) => !el.hasAttribute("mount") && !el.hasAttribute("bind-component"));
            if (element === undefined) {
                throw new Error(`@wcstack/testing: no <${stateTagName}> under the mounted root`);
            }
            return {
                element,
                read(fn) {
                    let out;
                    element.createState("readonly", (state) => {
                        out = fn(state);
                    });
                    return out;
                },
                async write(fn) {
                    await element.createStateAsync("writable", async (state) => {
                        await fn(state);
                    });
                },
            };
        },
        unmount() {
            if (root === document) {
                document.body.innerHTML = "";
            }
            else {
                container.remove();
            }
        },
    };
}

/**
 * Let a state write reach the DOM.
 *
 * `@wcstack/state` applies updates on the microtask queue; two microtask turns
 * cover the write → apply chain, and one macrotask (`setTimeout(0)`) covers
 * anything a binding defers (e.g. a `customElements.whenDefined` re-apply).
 * This is exactly the wait the README recipe uses, fixed in one place.
 */
async function settle() {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

const FIRE_INIT = {
    bubbles: [isBoolean, "a boolean"],
    cancelable: [isBoolean, "a boolean"],
    composed: [isBoolean, "a boolean"],
    detail: [isAny, "any value"],
};
/**
 * Dispatch a DOM event the way a user action would: bubbling by default, a
 * `CustomEvent` when `detail` is given, a plain `Event` otherwise.
 *
 * Returns what `dispatchEvent` returns (`false` when a handler called
 * `preventDefault()`). Follow with `await settle()` before asserting the DOM.
 * An `init` key other than `bubbles` / `cancelable` / `composed` / `detail` throws:
 * it would not reach the event (`{ key: "Enter" }` makes no `KeyboardEvent`).
 */
function fire(target, type, init = {}) {
    checkOptions("fire()", init, FIRE_INIT, " fire() dispatches an Event, or a CustomEvent with detail; for another event class (KeyboardEvent, InputEvent, …) call target.dispatchEvent() yourself.");
    const { detail, ...eventInit } = init;
    const event = detail !== undefined
        ? new CustomEvent(type, { bubbles: true, ...eventInit, detail })
        : new Event(type, { bubbles: true, ...eventInit });
    return target.dispatchEvent(event);
}

/**
 * Bare Node (no vitest `environment: 'happy-dom'`): create a happy-dom `Window`
 * and install its globals, using the same `installGlobals` `@wcstack/server` runs
 * for SSR. Returns an async restore function that also closes the window.
 *
 * Import order matters: `@wcstack/state`'s element classes pick their base class
 * when the module is evaluated, so `mount()` imports it lazily — after this
 * function has installed `HTMLElement`. Do the same for any other wcstack
 * package you bootstrap (`async () => (await import("@wcstack/router")).bootstrapRouter()`).
 *
 * `happy-dom` is an optional peer: it is only needed here. A `window` can also be
 * passed in (`installDom({ window })`) to skip the import entirely.
 */
const INSTALL_DOM_OPTIONS = {
    url: [isString, "a string"],
    window: [isObject, "a happy-dom Window"],
};
async function installDom(options = {}) {
    checkOptions("installDom()", options, INSTALL_DOM_OPTIONS);
    const window = options.window ?? (await createWindow(options.url ?? "http://localhost/"));
    const restore = installGlobals(window);
    return async () => {
        // The window first: closing it takes the page's elements out, and their disconnect callbacks still
        // read the globals (`document`). Restored first, a page with a <wcs-state> made this throw
        // "Cannot read properties of undefined (reading 'documentElement')" (docs/seam-apps.md, garden-plots)
        await window.happyDOM.close();
        restore();
    };
}
async function createWindow(url) {
    let mod;
    try {
        mod = (await import('happy-dom'));
    }
    catch {
        throw new Error("@wcstack/testing: installDom() needs happy-dom (npm i -D happy-dom), or pass { window } — under vitest with environment: 'happy-dom' it is not needed at all");
    }
    return new mod.Window({ url });
}

export { fire, installDom, mount, settle };
//# sourceMappingURL=index.esm.js.map
