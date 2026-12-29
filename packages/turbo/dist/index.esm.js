// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /protocol/binder.ts by scripts/sync-protocol-types.mjs.
// Run `node scripts/sync-protocol-types.mjs` after editing the source.
// ===========================================================================
// binder protocol — how a package that inserts DOM hands those nodes to whoever
// owns data bindings on the page.
//
// The dual of transition-runner: that one hands a *mutation* to whoever animates
// it, this one hands *new nodes* to whoever binds them.
//
// A `data-wcs` binding exists only for nodes @wcstack/state walked when it built
// its bindings. Nodes that arrive later — the content of a route that was not
// active at that moment, a <wcs-head> child reflected into <head> — were never
// walked, so their bindings silently do nothing, however often they are inserted.
// @wcstack/router must not depend on @wcstack/state (zero runtime dependencies,
// independently publishable), so state installs a binder on a well-known global
// symbol and inserters look it up lazily.
//
// No binder installed means nothing happens — byte-for-byte the behavior these
// packages had before the protocol existed.
//
// docs/binder-protocol-design.md is the normative description.
//
// SINGLE SOURCE OF TRUTH: edit only this file (/protocol/binder.ts), then run
// `node scripts/sync-protocol-types.mjs` to regenerate the per-package copies
// (packages/<pkg>/src/protocol/binder.ts). Those copies are generated — do not edit them.
/**
 * Global key the binder installs itself under. `Symbol.for` so independently
 * loaded copies of this file (two CDN bundles on one page) still agree.
 */
const BINDER_KEY = Symbol.for("wcstack.binder");
/**
 * The installed binder, or null when there is none or it speaks a version this
 * reader does not.
 *
 * Looked up on every call rather than cached, for the same reason
 * transition-runner does: the page's composition can change at any point, and a
 * stale cache would keep calling into a binder that is no longer there.
 */
function getBinder() {
    const candidate = globalThis[BINDER_KEY];
    if (candidate === undefined || candidate === null)
        return null;
    if (candidate.protocol !== "wcs-binder")
        return null;
    if (typeof candidate.version !== "number" || candidate.version < 1)
        return null;
    if (typeof candidate.bind !== "function")
        return null;
    return candidate;
}
/**
 * Subtrees offered before a binder existed, and the set of everything a binder
 * has taken. Both live on global symbols so that independently loaded copies of
 * this file — the router's and state's — share one queue.
 *
 * The queue is needed because of load order: the router's auto bundle runs
 * before state's, so `<wcs-head>` reflects its children into `<head>` while
 * there is still nothing to bind them. Offering them to a binder that arrives
 * later is the difference between working and silently blank.
 */
const PENDING_KEY = Symbol.for("wcstack.binder.pending");
const TAKEN_KEY = Symbol.for("wcstack.binder.taken");
function pendingQueue() {
    const globals = globalThis;
    let queue = globals[PENDING_KEY];
    if (queue === undefined) {
        queue = [];
        globals[PENDING_KEY] = queue;
    }
    return queue;
}
function takenSet() {
    const globals = globalThis;
    let taken = globals[TAKEN_KEY];
    if (taken === undefined) {
        taken = new WeakSet();
        globals[TAKEN_KEY] = taken;
    }
    return taken;
}
/**
 * Hand `subtree` to the installed binder, or hold it for one that arrives later.
 *
 * Returns whether a binder took it *now*. A `false` does not yet mean the markup
 * is doomed — check {@link wasBoundBy} once module scripts have run.
 *
 * `options` goes to the binder with the subtree. A subtree held for a later binder
 * is handed over without it: that binder's first walk of the page binds what is
 * still in place there.
 *
 * The queue holds what is in the document, each subtree once. The router offers a
 * route's content on every placement, so on a page that never loads a binder the
 * queue grew by every navigation, and kept the content of routes hidden since
 * (docs/formal-methods-study.md §8). A subtree that has left is dropped here: one
 * that comes back is offered again by whoever put it back.
 */
function bindSubtree(subtree, options) {
    const binder = getBinder();
    if (binder === null) {
        const queue = pendingQueue();
        for (let i = queue.length - 1; i >= 0; i--) {
            if (!queue[i].isConnected)
                queue.splice(i, 1);
        }
        if (!queue.includes(subtree))
            queue.push(subtree);
        return false;
    }
    takenSet().add(subtree);
    binder.bind(subtree, options);
    return true;
}

// Markup that arrives after the page was bound: which of its elements have bindings, and handing them over.
const BIND = "data-wcs";
/** On an element of new markup that has something to bind, until it is handed over. */
const NEW = "data-wcs-new";
const STRUCTURAL = /^\s*(for|if|elseif|else)\s*(:|$)/;
/** Whether what is directly in `el`, as the server wrote it, is @wcstack/state's to draw: a template, a `{{ }}`, a comment binding. */
function drawsIn(el) {
    for (const n of el.childNodes) {
        if (n.nodeType === Node.TEXT_NODE ? n.data.includes("{{")
            : n.nodeType === Node.COMMENT_NODE ? /^\s*(@@|wcs-)/.test(n.data)
                : n.localName === "template" && STRUCTURAL.test(n.getAttribute(BIND) ?? ""))
            return true;
    }
    return false;
}
/** Marks what has bindings in new markup. Turbo copies the markup it is given, so the elements themselves are not kept. */
function markNew(scope) {
    for (const el of scope.querySelectorAll("*"))
        if (el.hasAttribute(BIND) || drawsIn(el))
            el.setAttribute(NEW, "");
}
/** Hands over what markNew marked and is in the page now, outermost first: the binder leaves alone what it walked. */
function bindNew() {
    const found = [...document.querySelectorAll(`[${NEW}]`)];
    for (const el of found)
        el.removeAttribute(NEW);
    for (const el of found)
        if (el.isConnected)
            bindSubtree(el);
}
/** Lets go of what is about to leave the page for good. */
const release = (el) => getBinder()?.release?.(el);

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const same = (a, b) => {
    if (a === b)
        return true;
    if (Array.isArray(a) && Array.isArray(b))
        return a.length === b.length && a.every((v, i) => same(v, b[i]));
    if (!isObj(a) || !isObj(b))
        return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
};
/** The rows by id; null where one has none, or two have the same. */
function byId(rows) {
    const map = new Map();
    for (const row of rows) {
        if (!isObj(row) || row.id === undefined || map.has(row.id))
            return null;
        map.set(row.id, row);
    }
    return map;
}
/** `now` with the server's changes from `base` to `next`; `now` itself where there are none. */
function merge(base, now, next) {
    if (same(base, next) || same(now, next))
        return now;
    if (isObj(base) && isObj(now) && isObj(next)) {
        const out = {};
        for (const key of Object.keys(next))
            out[key] = Object.hasOwn(now, key) ? merge(base[key], now[key], next[key]) : next[key];
        // (a key the page added stays, one the server took back goes)
        for (const key of Object.keys(now))
            if (!Object.hasOwn(next, key) && !Object.hasOwn(base, key))
                out[key] = now[key];
        return out;
    }
    if (Array.isArray(base) && Array.isArray(now) && Array.isArray(next)) {
        const [b, n, x] = [byId(base), byId(now), byId(next)];
        if (b && n && x) {
            const out = [];
            for (const [id, row] of x) {
                if (n.has(id))
                    out.push(merge(b.get(id), n.get(id), row));
                // (the user removed it: it stays removed)
                else if (!b.has(id))
                    out.push(row);
            }
            // (the user added it)
            for (const [id, row] of n)
                if (!b.has(id) && !x.has(id))
                    out.push(row);
            return out;
        }
        if (base.length === now.length && base.length === next.length)
            return next.map((v, i) => merge(base[i], now[i], v));
    }
    return next;
}
/** Writes what differs between `now` and `next` under `path`, as deep as it can: a row that did not change keeps its elements. */
function writeChanges(path, now, next, write) {
    if (same(now, next))
        return;
    if (isObj(now) && isObj(next) && Object.keys(now).every((k) => Object.hasOwn(next, k))) {
        for (const key of Object.keys(next)) {
            // (a key a path cannot name)
            if (!Object.hasOwn(now, key) || /[.*]/.test(key))
                return write(path, next);
        }
        for (const key of Object.keys(next))
            writeChanges(`${path}.${key}`, now[key], next[key], write);
        return;
    }
    if (Array.isArray(now) && Array.isArray(next) && now.length === next.length) {
        const [n, x] = [byId(now), byId(next)];
        if (!n || !x || same([...n.keys()], [...x.keys()])) {
            next.forEach((v, i) => writeChanges(`${path}.${i}`, now[i], v, write));
            return;
        }
    }
    write(path, next);
}

/** The page's root state element, bound or not: a volume and a component's are not it. */
const ROOT = "wcs-state:not([mount]):not([bind-component])";
/** A volume whose data the page carries: from a JSON script (`state=`), or in an attribute (`json=`). */
const VOLUME = "wcs-state[mount][state], wcs-state[mount][json]";
/** The volumes of `scope` whose data is in it. */
function seedsOf(scope) {
    const seeds = [];
    for (const volume of scope.querySelectorAll(VOLUME)) {
        const path = volume.getAttribute("mount");
        const json = volume.getAttribute("json");
        if (json !== null) {
            seeds.push({ path, volume, text: json, write: (text) => volume.setAttribute("json", text) });
            continue;
        }
        // (compared, not selected: an id may need escaping)
        const id = volume.getAttribute("state");
        const script = [...scope.querySelectorAll('script[type="application/json"]')].find((s) => s.id === id);
        if (script)
            seeds.push({ path, volume, text: script.textContent, write: (text) => { script.textContent = text; } });
    }
    return seeds;
}
/** JSON for a script block: a `<` in it cannot end the block when the page is serialized. */
const toText = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
const parse = (text) => {
    try {
        return JSON.parse(text);
    }
    catch {
        return undefined;
    }
};
/** The page's bound state; `undefined` where there is none (yet), or `fn` failed: a path nothing declares throws. */
function withState(mode, fn) {
    const root = document.querySelector(ROOT);
    let result;
    try {
        // (not there: no root, or its class is not loaded)
        root?.createState?.(mode, (state) => { result = fn(state); });
    }
    catch {
        return undefined;
    }
    return result;
}
/** The value at a volume's path now, as JSON (a copy). */
const current = (path) => withState("readonly", (state) => (state[path] === undefined ? undefined : parse(JSON.stringify(state[path]))));
/**
 * Writes the data a fragment brought to the paths the page already has, and takes those volumes out: a path takes
 * one volume for as long as the root lives. A path the page does not have yet is left to its volume.
 */
function takeSeeds(fragment) {
    for (const seed of seedsOf(fragment)) {
        const value = parse(seed.text);
        if (value === undefined || current(seed.path) === undefined)
            continue;
        withState("writable", (state) => { state[seed.path] = value; });
        seed.volume.remove();
    }
}

// Morphing: Turbo makes the page's elements like those the server sent. What a binding draws is not in what the server
// sent, so it is left alone, and the server's data goes to the state as data.
/** The elements a morph has just made, empty: everything they get is new. */
const made = new WeakSet();
/** Attributes a property is shown by under another name. */
const ATTRIBUTES = {
    classname: "class", htmlfor: "for", checkbox: "checked", radio: "checked", valueasnumber: "value", valueasdate: "value",
};
/** The attributes the bindings of `text` write; `all` where that cannot be told (a spread). */
function written$1(text) {
    const names = new Set();
    let all = false;
    let content = false;
    for (const part of text.split(";")) {
        const name = part.slice(0, part.indexOf(":")).split(/[#|]/)[0].trim();
        if (/^(textContent|innerHTML|innerText|html)$/.test(name))
            content = true;
        if (name.startsWith("..."))
            all = true;
        const [first, second] = name.split(".");
        names.add(first === "attr" ? second : ATTRIBUTES[first.toLowerCase()] ?? first.toLowerCase());
    }
    return { all, content, names };
}
/** `turbo:before-morph-element`: prevented where the element, or what is in it, is the state's. */
function beforeElement(event) {
    const el = event.target;
    const next = event.detail.newElement;
    // the state's elements live as long as the page: a volume or a root taken out would not come back
    if (/^wcs-(state|ssr)$/.test(el.localName))
        return event.preventDefault();
    if (!next)
        return release(el);
    if (!el.hasAttributes() && !el.hasChildNodes())
        return void made.add(el);
    if (drawsIn(next) || written$1(el.getAttribute("data-wcs") ?? "").content)
        event.preventDefault();
}
/** `turbo:before-morph-attribute`: prevented where a binding writes the attribute. */
function beforeAttribute(event) {
    const el = event.target;
    if (made.has(el))
        return;
    const name = event.detail.attributeName;
    const { all, names } = written$1(el.getAttribute("data-wcs") ?? "");
    if (name === NEW || all || names.has(name))
        event.preventDefault();
}
/** The data of the page the server sent again, merged into the state: `before` is the page it sent before. */
function mergeSeeds(before, next) {
    const base = new Map((before ? seedsOf(before) : []).map((seed) => [seed.path, parse(seed.text)]));
    for (const { path, text } of seedsOf(next)) {
        const now = current(path);
        const value = parse(text);
        if (now === undefined || value === undefined)
            continue;
        withState("writable", (state) => writeChanges(path, now, merge(base.get(path), now, value), (p, v) => { state[p] = v; }));
    }
}

// The page as the server wrote it, and Back.
//
// Turbo keeps a copy of the page as it was drawn: its templates are gone, and nothing can bind it again. So the page
// is kept as the server wrote it too, and when Turbo is about to show the copy, the written page takes its place, with
// the data and the fields as they were left.
/** On the root of a page Turbo is about to copy: which record it is. */
const MARK = "data-wcs-turbo";
/** As many as Turbo keeps copies of, and some. */
const LIMIT = 20;
/** The body of the page shown now, before anything was bound; null where that is not known. */
let written = null;
const records = new Map();
let count = 0;
const pageWritten = () => written;
const setWritten = (body) => {
    written = body.querySelector(ROOT) ? body.cloneNode(true) : null;
};
/** The user's fields by id, or by name where no other field has it. */
function fieldsOf(scope) {
    const fields = new Map();
    const twice = new Set();
    for (const f of scope.querySelectorAll("input, textarea, select")) {
        if (["password", "file", "hidden", "submit", "button", "image", "reset"].includes(f.type))
            continue;
        const key = f.id ? `#${f.id}` : f.name;
        if (!key)
            continue;
        if (fields.has(key))
            twice.add(key);
        fields.set(key, f);
    }
    for (const key of twice)
        fields.delete(key);
    return fields;
}
/** `turbo:before-cache`: the page is about to be left, and copied one tick later. */
function leave() {
    const root = document.querySelector(ROOT);
    if (!root || !written)
        return;
    const data = new Map();
    for (const { path } of seedsOf(document)) {
        const value = current(path);
        if (value !== undefined)
            data.set(path, value);
    }
    const fields = new Map();
    for (const [key, f] of fieldsOf(document)) {
        fields.set(key, {
            value: f.value,
            ...(f.type === "checkbox" || f.type === "radio" ? { checked: f.checked } : {}),
            ...(f.localName === "select" ? { selected: [...f.options].map((o) => o.selected) } : {}),
        });
    }
    const id = String(++count);
    root.setAttribute(MARK, id);
    records.set(id, { page: written, data, fields });
    if (records.size > LIMIT)
        records.delete(records.keys().next().value);
}
/** `turbo:before-render`: `body` is what Turbo is about to show — a page from the server, or a copy it kept. */
function enter(body) {
    const id = body.querySelector(`[${MARK}]`)?.getAttribute(MARK);
    if (id === undefined || id === null)
        return setWritten(body);
    // a preview of a page that is on its way: it is looked at, not used. Without its state element it stays as drawn
    if (document.documentElement.hasAttribute("data-turbo-preview")) {
        for (const el of body.querySelectorAll("wcs-state"))
            el.remove();
        return;
    }
    const record = records.get(id);
    if (!record)
        return;
    const page = record.page.cloneNode(true);
    restore(page, record);
    written = record.page;
    body.replaceChildren(...page.childNodes);
}
function restore(page, { data, fields }) {
    for (const seed of seedsOf(page))
        if (data.has(seed.path))
            seed.write(toText(data.get(seed.path)));
    // @wcstack/server's snapshot holds the same data once more, and is read over the volume's
    const snapshot = page.querySelector('wcs-ssr > script[type="application/json"]');
    const values = snapshot && parse(snapshot.textContent);
    if (values)
        snapshot.textContent = toText({ ...values, ...Object.fromEntries(data) });
    dropMarkup(page);
    // (Turbo took these out of the copy: a notice said once)
    for (const el of page.querySelectorAll('[data-turbo-temporary], [data-turbo-cache="false"]'))
        el.remove();
    const now = fieldsOf(page);
    for (const [key, field] of fields) {
        const f = now.get(key);
        if (!f)
            continue;
        if (field.selected)
            [...f.options].forEach((o, i) => { o.selected = field.selected[i] === true; });
        else if (field.checked !== undefined)
            f.checked = field.checked;
        else
            f.value = field.value;
    }
}
/**
 * The rows another server drew (`enable-ssr="markup-1"`, docs/server-markup-format.md) are of the data it sent, not of
 * the data as it was left: they go, and the templates draw.
 */
function dropMarkup(page) {
    const root = page.querySelector(`${ROOT}[enable-ssr^="markup-"]`);
    if (!root)
        return;
    root.removeAttribute("enable-ssr");
    const marks = document.createTreeWalker(page, NodeFilter.SHOW_COMMENT);
    const starts = [];
    while (marks.nextNode())
        if (/^\s*wcs-(rows|branch:\d+)\s*$/.test(marks.currentNode.data))
            starts.push(marks.currentNode);
    for (const start of starts) {
        if (!page.contains(start))
            continue;
        // (in document order, not among its siblings: a parser moves the rows of a table without a <tbody> into one)
        const walk = document.createTreeWalker(page, NodeFilter.SHOW_COMMENT);
        walk.currentNode = start;
        let end = start;
        for (let depth = 1; depth > 0 && (end = walk.nextNode());) {
            const text = end.data.trim();
            if (/^wcs-(rows|branch:)/.test(text))
                depth++;
            else if (text === "wcs-end")
                depth--;
        }
        if (!end)
            return;
        const range = document.createRange();
        range.setStartBefore(start);
        range.setEndAfter(end);
        range.deleteContents();
    }
}

/** What a stream's action takes out of the page. */
function takenOut(stream) {
    switch (stream.action) {
        case "replace":
        case "remove": return stream.targetElements;
        case "update": return stream.targetElements.flatMap((el) => [...el.children]);
        case "append":
        case "prepend": return stream.duplicateChildren;
        case "before":
        case "after": return stream.duplicateSiblings;
        default: return [];
    }
}
/** Drive: a page is about to be shown. */
function beforeRender(event) {
    const { newBody, renderMethod } = event.detail;
    if (renderMethod !== "morph")
        return enter(newBody);
    const before = pageWritten();
    setWritten(newBody);
    mergeSeeds(before, newBody);
    // what @wcstack/server wrote for the first drawing: nothing reads it in a page that is bound
    newBody.querySelector("wcs-ssr")?.remove();
    markNew(newBody);
}
function beforeFrameRender(event) {
    const frame = event.target;
    const { newFrame, renderMethod } = event.detail;
    if (renderMethod !== "morph") {
        for (const child of frame.children) {
            // (Turbo moves a permanent element into the new content: it does not leave)
            if (!child.matches("[data-turbo-permanent]") && !child.querySelector("[data-turbo-permanent]"))
                release(child);
        }
    }
    takeSeeds(newFrame);
    markNew(newFrame);
}
function beforeStreamRender(event) {
    const detail = event.detail;
    const render = detail.render;
    detail.render = async (stream) => {
        if (stream.getAttribute("method") !== "morph")
            for (const el of takenOut(stream))
                release(el);
        // (a refresh has no template, and Turbo's getter makes one)
        if (stream.firstElementChild) {
            const { content } = stream.templateElement;
            takeSeeds(content);
            markNew(content);
        }
        await render(stream);
        bindNew();
    };
}
/** Whether the page is bound already: a comment stands where a `for:` / `if:` template was. */
function drawn() {
    // (@wcstack/server writes such comments too; its `<wcs-ssr>` is in the page until the page is bound)
    if (document.querySelector("wcs-ssr"))
        return false;
    const comments = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    while (comments.nextNode())
        if (/^wcs-(for|if)$/.test(comments.currentNode.data))
            return true;
    return false;
}
let installed = false;
/**
 * Has the page's Turbo and its `<wcs-state>` work together. It listens to Turbo's events and reaches the state through
 * its public ways only, so neither has to be loaded yet. Call it before @wcstack/state binds the page: the page as the
 * server wrote it is what Back starts from.
 */
function bootstrapTurbo() {
    if (installed)
        return;
    installed = true;
    const on = (type, listener) => document.addEventListener(type, listener);
    if (drawn()) {
        console.warn("[@wcstack/turbo] @wcstack/state had bound the page before this script ran, so Back asks the server for it again. Put this script before the one of @wcstack/state (or of wcstack).");
        const meta = document.createElement("meta");
        meta.name = "turbo-cache-control";
        meta.content = "no-cache";
        document.head.append(meta);
    }
    else
        setWritten(document.body);
    on("turbo:before-cache", leave);
    on("turbo:before-render", beforeRender);
    on("turbo:render", bindNew);
    on("turbo:before-frame-render", beforeFrameRender);
    on("turbo:frame-render", bindNew);
    on("turbo:before-stream-render", beforeStreamRender);
    on("turbo:before-morph-element", beforeElement);
    on("turbo:before-morph-attribute", beforeAttribute);
}

export { bootstrapTurbo };
//# sourceMappingURL=index.esm.js.map
