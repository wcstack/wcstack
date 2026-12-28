import { hooks } from "../hooks";
import type { Engine } from "../engine";
import { config } from "../config";
import { Binding, K_ATTR, K_CHECKBOX, K_CLASS, K_CUSTOM, K_EVENT, K_HTML, K_PROP, K_RADIO, K_STYLE, K_TEXT, type Spec } from "../dom/view";
import { walked } from "../dom/plan";
import { LINT_HINT } from "./guidance";
import { afterLoad, boundIn, classOf, containerOf, describeState, memberOf, tagOf, textsOf, UNDEFINED_AFTER, walkPlan, warn } from "./shared";

// ---------------------------------------------------------------- two root states

/** The roots already told about. */
const toldRoots = new WeakSet<Node>();

/**
 * A root `<wcs-state>` binds a root that has another one: there is one state tree per root, and the one whose
 * state was ready first takes it — a `json=` state, ready at once, before the page's `src=` or inline state that
 * comes first in the document, which is then refused (#47) and the page binds against the wrong state
 * (docs/seam-apps.md, family-ledger). Said once per root, naming both.
 */
export function secondRoot(el: Element, root: Node & ParentNode): void {
  if (toldRoots.has(root)) return;
  const others = [...root.querySelectorAll(config.tagNames.state)].filter((e) => e !== el && !e.hasAttribute("mount") && !e.hasAttribute("bind-component"));
  if (others.length === 0) return;
  toldRoots.add(root);
  warn(`[wcs/second-root] ${others.length + 1} root <wcs-state> elements share one root, and there is one state tree per root: ${describeState(el)} takes it — its state was ready first, whatever the order in the document — and ${others.map(describeState).join(", ")} is refused (#47). Keep one, and graft the others with <wcs-state mount="path">.${LINT_HINT}`);
}

const toldBodies = new WeakSet<Node>();

/**
 * `data-wcs` on `<body>` or `<html>`: a root `<wcs-state>` binds what is inside `<body>` (src/dom/mount.ts walks its
 * children), never the two elements themselves — `<body data-wcs="onkeydown: onKey">`, `class.dark:` on it,
 * `attr.lang:` on `<html>` did nothing, with no word (docs/seam-apps.md, town-archive). Said once per document,
 * naming the element and what it carries. (Binding `<body>` itself does not fit the core's size limit.)
 */
export function bodyBinding(root: Document): void {
  if (root.nodeType !== 9 || toldBodies.has(root)) return;
  for (const x of [root.documentElement, root.body]) {
    if (!x?.hasAttribute(config.bindAttributeName)) continue;
    toldBodies.add(root);
    warn(`[wcs/body-binding] ${tagOf(x)} is not bound: <wcs-state> binds what is inside <body>, not <body> or <html> themselves. Put them on an element inside <body> (a wrapper, <main>), or write the value from $connectedCallback or a $watch (document.documentElement.lang = this.lang).${LINT_HINT}`);
  }
}

// ---------------------------------------------------------------- bound custom elements never defined

/** The tags already told about: once per tag, whatever the root. */
const toldTags = new Set<string>();
const lookedAt = new WeakSet<Engine>();

/**
 * The property bindings applied at once on a custom element that is not defined (dom/plan.ts specFor,
 * attachSpec): `attr.` / `class.` / `style.` and an HTML sink. Events (`on…`), `radio:` and `checkbox:` are
 * applied at once too; a spread, a `command.` and an `eventToken.` binding wait, as every other property.
 */
const AT_ONCE = /^(?:(?:attr|class|style)\.|(?:html|innerHTML|outerHTML|srcdoc)$)/;

/** A page element's `data-wcs` (the page walk leaves the attribute on it) has a binding that waits. */
const waits = (text: string | null): boolean => textsOf(text)?.some((b) => b.bindingType === "spread" || b.propSegments[0] === "eventToken"
  || (b.bindingType === "prop" && !AT_ONCE.test(b.propName))) === true;

/** planTags over the plans of the lists and branches `engine` has rendered. */
function drawnTags(engine: Engine, binds: (s: Spec) => boolean): Set<string> {
  const tags = new Set<string>();
  const match = (s: Spec): boolean => s.custom && binds(s);
  const add = (_s: Spec, el: Element): void => void tags.add(el.localName);
  for (const l of engine.rootLists.values()) for (const v of [l.view, ...(l.extra ?? [])]) if (v !== null) walkPlan(v.plan, match, add);
  for (const bs of engine.rootBindings.values()) for (const b of bs) for (const br of b.chain?.branches ?? []) walkPlan(br.plan, match, add);
  return tags;
}

/**
 * A custom element with bindings that is still not defined: its bindings wait for the definition with no
 * limit (dom/wc.ts whenDefined), text included, and a definition that never comes leaves them unapplied
 * without a word (docs/seam-apps.md, homeroom: a page that did not load `@wcstack/upload/auto` hung at
 * "送信中 0%"). Looked at once per root `<wcs-state>`, UNDEFINED_AFTER after the page was ready: the page's
 * elements whose `data-wcs` has a binding that waits, and the elements of a tag a rendered `for:` / `if:`
 * plan of this state binds so. Not seen: elements added after that look, and those a component's own
 * engine renders in its rows. Said once per tag.
 */
function undefinedElements(engine: Engine): void {
  // (what waits for a definition: every spec except an event listener)
  const tags = drawnTags(engine, (s) => s.kind !== K_EVENT);
  const attr = config.bindAttributeName;
  // (the node it mounted on, set before "connected")
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    const tag = el.localName;
    if (!tag.includes("-") || toldTags.has(tag) || classOf(el) !== undefined) continue;
    // (`data-wcs-ignore`: nothing in it is bound)
    if (!(tags.has(tag) || waits(el.getAttribute(attr))) || el.closest(`[${attr}-ignore]`) !== null) continue;
    toldTags.add(tag);
    // (which wcstack package defines a `wcs-*` tag is the lint's to say: `wcs-<name>` is not always `@wcstack/<name>`)
    warn(`[wcs/element-undefined] <${tag}> is not defined 5 s after the page was ready; its bindings wait for it, all but attr.*, class.*, style.* and on*:. Load the ${tag.startsWith("wcs-") ? "wcstack package that defines it (its /auto)" : "script that defines it"}.`);
  }
}

/** What was told about another framework's habits: once per tag and attribute, or per tag and directive. */
const toldHabits = new Set<string>();

/**
 * Two things a page written from another framework's habits has, and nothing reported (docs/seam-apps.md,
 * street-reports — a React team's app moved over): `{{ }}` in an attribute value (`href="/reports/{{ id }}"`)
 * stays as written, as `{{ }}` is read in text only; and `if:` / `for:` on an element that is not a
 * `<template>` (`<p data-wcs="if: cond">`) sets a property of that name and nothing else. Looked at with the
 * undefined elements, in the page as it is then: the rows drawn by then are seen for the first, not for the
 * second (a row's elements lose their `data-wcs`: the lint reads the templates). Said once per tag and name.
 */
function habits(engine: Engine): void {
  const attr = config.bindAttributeName;
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    // (`data-wcs-ignore`: nothing in it is bound)
    if (el.localName === "template" || el.closest(`[${attr}-ignore]`) !== null) continue;
    // (by name, never `el.attributes`: walking that makes the browser create an `Attr` node for each attribute and
    // keep it as long as the element lives — one more node per attribute of the page, left by a look. A name with
    // an upper-case letter on an HTML element — `setAttributeNS` only, never the parser — is not found by name)
    for (const name of el.getAttributeNames()) {
      const value = el.getAttribute(name) ?? "";
      // (the directive, alone in the element's `data-wcs` — beside another binding the parser refuses it; elsewhere, `{{`)
      const d = name === attr ? /^\s*((?:else)?if|for)\s*:/.exec(value)?.[1] : undefined;
      const key = `${el.localName} ${d ?? name}`;
      if ((d === undefined && (name === attr || !value.includes("{{"))) || toldHabits.has(key)) continue;
      toldHabits.add(key);
      warn(d === undefined
        ? `[wcs/attribute-mustache] <${el.localName} ${name}="${value}">: {{ }} is read in text only; here it stays as written. Bind it: ${attr}="attr.${name}: <path>".`
        : `[wcs/structural-element] <${el.localName} ${attr}="${value}">: "${d}:" works on a <template> only; here it does nothing. Wrap the element in <template ${attr}="${d}: …">.`);
    }
  }
}

/** The guide to forms: compositions, values with no `input` event, resets, the page's own form controls. */
const FORMS_GUIDE = "See https://github.com/wcstack/wcstack/blob/main/docs/forms.md";

/** The tags already told about as form controls bound one way. */
const toldControls = new Set<string>();

/** A `value:` binding whose direction its author did not choose (`#ro`, `#init=`), among an element's `data-wcs`. */
const bindsValue = (text: string | null): boolean =>
  textsOf(text)?.some((b) => b.bindingType === "prop" && b.propName === "value" && b.propModifiers.length === 0) === true;

/**
 * A form control of the page's own — a custom element with `static formAssociated = true` — whose `value` state
 * binds, and which declares it one way or not at all (docs/seam-apps.md, ekiden-entry). Each shape is silent:
 * with no wc-bindable declaration, or `value` among the inputs only, state writes the control and never hears
 * it — what the user enters does not reach state; with `value` among the properties only, state never writes it,
 * and the control's first value replaces the one state had (a saved draft is lost as the page loads). A form
 * control's value goes both ways. Looked at with the undefined elements (the same elements, the same moment);
 * said once per tag. Not told: a binding whose author chose its direction (`#ro`, `#init=`).
 */
function formControls(engine: Engine): void {
  const tags = drawnTags(engine, (s) => s.name === "value" && s.kind === K_PROP && !s.ro && s.init === null);
  const attr = config.bindAttributeName;
  for (const el of (engine.root as ParentNode).querySelectorAll("*")) {
    const tag = el.localName;
    if (!tag.includes("-") || toldControls.has(tag)) continue;
    const cls = classOf(el);
    if (!cls?.formAssociated || !(tags.has(tag) || bindsValue(el.getAttribute(attr))) || el.closest(`[${attr}-ignore]`) !== null) continue;
    const decl = cls.wcBindable;
    const out = memberOf(decl?.properties, "value");
    const input = memberOf(decl?.inputs, "value");
    if (out && input) continue;
    toldControls.add(tag);
    const event = `{ name: "value", event: "<the event it dispatches when its value changes>" }`;
    warn(`[wcs/form-control-one-way] <${tag}> is a form control (static formAssociated) ${out
      ? `that declares "value" as an output only (wcBindable.properties): state never writes it, and the value it has when it is bound replaces the one state had — a saved draft is lost as the page loads. Add { name: "value" } to wcBindable.inputs.`
      : `${input ? `that declares "value" as an input only (wcBindable.inputs)` : "with no wc-bindable declaration"}: "value:" writes it and never hears it, so what the user enters does not reach state. ${input
        ? `Add ${event} to wcBindable.properties.`
        : `Declare both directions in a static wcBindable: ${event} among its properties, { name: "value" } among its inputs.`}`} ${FORMS_GUIDE}`);
  }
}

/**
 * A root `<wcs-state>` connected (its bindings built, its `$connectedCallback` ran): its root is looked at
 * UNDEFINED_AFTER after the page was ready — its `load`, or this, whichever is later.
 */
export function lookLater(engine: Engine, phase: string): void {
  // (not on a server render: @wcstack/server serializes the page long before)
  if (phase !== "connected" || lookedAt.has(engine) || document.documentElement.hasAttribute("data-wcs-server")) return;
  lookedAt.add(engine);
  // (held weakly: a state taken out of the page meanwhile is not kept alive for the look — nor looked at)
  const ref = new WeakRef(engine);
  afterLoad(() => {
    const e = ref.deref();
    if ((e?.element as Element | undefined)?.isConnected) {
      undefinedElements(e!);
      formControls(e!);
      ioErrors(e!);
      habits(e!);
    }
  }, UNDEFINED_AFTER);
}

// ---------------------------------------------------------------- a failure nothing reads

/** The tags and codes already told about a failure nothing reads. */
const toldErrors = new Set<string>();
/** The elements already looked at: listened to, or with nothing to listen for. */
const errorSeen = new WeakSet<Element>();
/** The outputs through which a page reads an element's failure (a connection's: whether it is up). */
const READS_FAILURE = /^(error|errorInfo|status|connected|readyState)$/;
/** Set while the page is going away: a request the navigation cut, a stream the browser closed, are not the page's to show. */
let leaving = false;

export function watchPageHide(): void {
  // (a page restored from the back/forward cache is not leaving any more; a server render has no window to hear)
  globalThis.addEventListener?.("pagehide", () => void (leaving = true));
  globalThis.addEventListener?.("pageshow", () => void (leaving = false));
}

/** A `data-wcs` that reads its element's failures: one of those outputs, an event token (its handler sees the event), a spread. */
const readsFailure = (text: string | null): boolean => textsOf(text)?.some((b) => b.bindingType === "spread" || b.propSegments[0] === "eventToken"
  || (b.bindingType === "prop" && READS_FAILURE.test(b.propName))) !== false;

/**
 * An element that state binds, that declares where its failures go (`errorInfo` or `error` among its
 * `wcBindable.properties`), and whose `data-wcs` reads none of it: its commands never throw, so a refused
 * fullscreen, a share with no user gesture, a sensor the page may not use end in an output nobody looks at —
 * the page stays as it was, without a word (docs/seam-apps.md, stamp-rally: 17 of 20 mistakes made on purpose).
 * Listened to from the page's elements that still carry their `data-wcs` (a row's and a branch's do not: the plan
 * holds their bindings), when the root connects, UNDEFINED_AFTER after the page was ready (an element defined
 * since) and UNBOUND_AFTER after the root's content changes (a route's content). A failure the element already
 * holds is told at once. Said once per tag and code. Not told: a failure while the page is going away (from its
 * `pagehide` on: the navigation cut a request, the browser closed a stream), `data-wcs-ignore`, and a failure the page reads
 * otherwise — a listener of its own, `:state(error)` in CSS — which this cannot see: bind `errorInfo:` to say so.
 */
function ioErrors(engine: Engine): void {
  const attr = config.bindAttributeName;
  for (const el of boundIn(engine.root as ParentNode)) {
    const tag = el.localName;
    if (!tag.includes("-") || errorSeen.has(el)) continue;
    const cls = classOf(el);
    // (not defined yet: looked at again later)
    if (cls === undefined) continue;
    errorSeen.add(el);
    const outputs: unknown = cls.wcBindable?.properties;
    const out = memberOf(outputs, "errorInfo") ?? memberOf(outputs, "error");
    if (out === undefined || readsFailure(el.getAttribute(attr)) || el.closest(`[${attr}-ignore]`) !== null) continue;
    const tell = (): void => {
      const info = (el as any).errorInfo;
      const error = (el as any).error;
      if (leaving || (info ?? error) == null) return;
      const key = `${tag} ${info?.code}`;
      if (toldErrors.has(key)) return;
      toldErrors.add(key);
      warn(`[wcs/io-error-unobserved] <${tag}> reported a failure${info?.code ? ` (${info.code})` : ""}: "${info?.message ?? error?.message ?? error?.error?.message ?? error?.error ?? error ?? ""}" — and nothing reads it: its ${attr} binds none of error, errorInfo, status and connected, and no event token. Bind errorInfo (errorInfo: path) and show it.`);
    };
    // (a microtask later: an element may dispatch errorInfo's event before it has set error, or the other way round)
    el.addEventListener(out.event, () => void Promise.resolve().then(tell));
    tell();
  }
}

// ---------------------------------------------------------------- an event before the binding

/** The tags and outputs already told about an event that came before the binding. */
const toldEvents = new Set<string>();
/** What a fresh element of a class holds under an output before anything happened, by class and output. */
const startValues = new WeakMap<object, Map<string, unknown>>();

/** The output's value in a new element of `cls` (null when the class cannot be constructed here). */
function startValue(cls: any, name: string): unknown {
  let m = startValues.get(cls);
  if (m === undefined) startValues.set(cls, (m = new Map()));
  if (!m.has(name)) {
    let v: unknown = null;
    try {
      v = new cls()[name];
    } catch {
      // (a scoped registry's class, a constructor that needs more: compared with null)
    }
    m.set(name, v);
  }
  return m.get(name);
}

/** Two values of an output alike: the same, or arrays of the same items (`<wcs-debounce>`'s `fired` starts as []). */
function alike(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Object.is(x, b[i])));
}

/**
 * An element whose `eventToken.<output>` names an occurrence (`semantics: "event"`) it already holds when its
 * root is about to be bound: the event came before the binding, and the token never sees it. A `<wcs-sse>` whose
 * `url` is in the markup connects before the state's file has loaded, and its first event — the snapshot of what
 * is there — is lost (docs/seam-apps.md, counter-assist: 8 people waiting, 0 shown). A property binding of the
 * output would have taken it (an output seeds state from the element). "Holds" is a value other than a new
 * element's of the class (`<wcs-debounce>`'s `fired` starts as an empty list). Once per tag and output.
 */
export function eventBeforeBinding(root: ParentNode): void {
  for (const x of boundIn(root)) {
    const cls = classOf(x);
    const outputs: unknown = cls?.wcBindable?.properties;
    for (const b of (outputs ? textsOf(x.getAttribute(config.bindAttributeName)) : null) ?? []) {
      const name = b.propSegments[1];
      const key = `${x.localName} ${name}`;
      if (b.propSegments[0] !== "eventToken" || memberOf(outputs, name)?.semantics !== "event"
        || (x as any)[name] == null || alike((x as any)[name], startValue(cls, name)) || toldEvents.has(key)) continue;
      toldEvents.add(key);
      warn(`[wcs/event-before-binding] <${x.localName}> dispatched ${name} before @wcstack/state bound the page, and eventToken.${name} never sees that event (the element holds it). Let the state start the element, once the page is bound (url: path), or bind the output too (${name}: path takes what the element holds). See docs/timing-and-firing-contract.md §31.`);
    }
  }
}

// ---------------------------------------------------------------- $stream

/** The streams already told about: `<kind> <name>` (once per kind and name on the page). */
const toldStreams = new Set<string>();
/** The folds looked at, by stream name: the first FOLDS_LOOKED chunks only (a fold that changes its accumulator does it every time). */
const foldsLooked = new Map<string, number>();
const FOLDS_LOOKED = 50;

function tellStream(kind: number, name: string, text: string): void {
  const key = `${kind} ${name}`;
  if (toldStreams.has(key)) return;
  toldStreams.add(key);
  warn(text);
}

/** A binding or a getter reads the stream's failure: `$streamError.<name>` or `$streamStatus.<name>`. */
function readsStream(engine: Engine, name: string): boolean {
  return ["$streamError.", "$streamStatus."].some((ns) => {
    const p = engine.patterns.peek(ns + name);
    return p !== undefined && (p.dependents.length > 0 || (engine.rootBindings.get(p)?.size ?? 0) > 0);
  });
}

/** A shallow look at an accumulator: what changes when a fold changes it in place. */
function shape(v: any): unknown[] {
  return Array.isArray(v) ? [v.length] : v instanceof Map || v instanceof Set ? [v.size] : Object.entries(v).flat();
}

/**
 * What the temporal add-on tells of a `$stream` run (hooks.streamed): a failure nothing reads — it reaches
 * `$streamError` only, and the page goes on showing what was folded (docs/seam-apps.md, counter-assist); a
 * source that returned no stream (said even when the failure is read: it is a mistake in the code, every run
 * fails); a fold that changed its accumulator in place and returned it (an accumulator returned unchanged —
 * a chunk the fold skips — is not told); the page writing the value of a running stream.
 */
export function streamed(engine: Engine, name: string, kind: number, value?: unknown): ((next: unknown) => void) | void {
  if (kind === 0) {
    const error = value as any;
    // (the shape of what the source returned was told: kind 3)
    if (leaving || readsStream(engine, name) || (error instanceof TypeError && error.message.startsWith(`$stream "${name}": source must`))) return;
    tellStream(0, name, `[wcs/stream-error-unobserved] $stream "${name}" failed: "${error?.message ?? error}" — and nothing reads it: no binding or getter reads $streamError.${name} or $streamStatus.${name}, so the page goes on showing what was folded. Bind $streamError.${name} (textContent: $streamError.${name}) and show it.`);
  } else if (kind === 1) {
    const n = foldsLooked.get(name) ?? 0;
    if (value === null || typeof value !== "object" || n >= FOLDS_LOOKED) return;
    foldsLooked.set(name, n + 1);
    const before = shape(value);
    return (next) => {
      const now = next === value ? shape(next) : before;
      if (now.length !== before.length || now.some((x, i) => !Object.is(x, before[i]))) {
        foldsLooked.set(name, FOLDS_LOOKED);
        tellStream(1, name, `[wcs/stream-fold-in-place] The fold of $stream "${name}" changed its accumulator in place and returned it: list diffing and $watch's prev compare it with itself. Return a new value ([...acc, chunk], { ...acc, key: chunk }).`);
      }
    };
  } else if (kind === 2) {
    tellStream(2, name, `[wcs/stream-value-written] "${name}" was written while $stream "${name}" runs: the stream goes on, and its next chunk folds on top of what was written. To stop it, make args return null (it keeps what it folded); to start over, change what args reads.`);
  } else {
    const v = value as any;
    const type = v == null ? String(v) : v.constructor?.name ?? typeof v;
    tellStream(3, name, `[wcs/stream-source-shape] The source of $stream "${name}" returned ${type}, neither an async iterable nor a ReadableStream: every run fails at once.${typeof v?.body?.getReader === "function" ? " Return its body (response.body)." : v === undefined ? " Return the stream (a missing return?)." : ""}`);
  }
}

// ---------------------------------------------------------------- pages wcstack does not own

/** The guide to a page wcstack does not own (htmx, Turbo, a widget on another site). */
const ISLANDS_GUIDE = "See https://github.com/wcstack/wcstack/blob/main/docs/islands.md";

/** The roots already told about a copy of drawn markup, or about an element kept from an earlier page. */
const toldCopies = new WeakSet<Node>();

/**
 * A root `<wcs-state>` about to bind markup @wcstack/state had already drawn: the marks that stand where its
 * `for:` / `if:` templates were (a template leaves the page when it renders — walkBindings' anchorFor). A copy
 * of a bound page — a history cache that restores the page as it was drawn: htmx's, Turbo's — has no template
 * left to render from and no comment binding left to update: it looks right and never changes
 * (docs/seam-apps.md, community-hall). A server's output marks its rows otherwise (`@@wcs-for…`). Once per root.
 *
 * And an element an earlier root bound, kept across the page change (Turbo's `data-turbo-permanent`): walked once, it is
 * left alone, so it stays bound to the state of the page before — what is typed there never reaches this one (#894). It
 * is the element itself, so `walked` has it, and a copy is not in it: a mark in what is walked is not a copy's. Named by
 * the outermost element kept. One with `{{ }}` alone is not seen.
 * (A server's rows, which hydration has marked walked by now, are not kept ones: `served`, ssr/ssr.ts.)
 * (A Light DOM component's content is walked after the page that wires it, so it is not taken for one.)
 */
export function renderedCopy(el: Element, root: Node, container: Element | null, served?: WeakSet<Node>): void {
  if (!container || toldCopies.has(root)) return;
  const marks = [config.commentForPrefix, config.commentIfPrefix, config.commentElseIfPrefix, config.commentElsePrefix];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_COMMENT);
  let kept: Element | null | undefined = [...boundIn(container)].find((x) => walked.has(x) && !served?.has(x));
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    if (!marks.includes((n as Comment).data) || served?.has(n)) continue;
    if (walked.has(n.parentNode!)) {
      kept ??= n.parentElement;
      continue;
    }
    toldCopies.add(root);
    warn(`[wcs/rendered-copy] ${describeState(el)} binds a copy of a page it had drawn (a <!--${(n as Comment).data}--> mark stands where a template was): a history cache restored the page as drawn (htmx's hx-history, Turbo's snapshot cache), and it never changes. Turn that cache off for the page: hx-history="false" on <body>, <meta name="turbo-cache-control" content="no-cache">. ${ISLANDS_GUIDE}`);
    return;
  }
  if (!kept) return;
  toldCopies.add(root);
  while (walked.has(kept.parentNode!)) kept = kept.parentElement!;
  warn(`[wcs/kept-binding] <${kept.localName} id="${kept.id}"> was kept as the page changed (data-turbo-permanent, hx-preserve): its bindings stay with the earlier <wcs-state>, not this one. ${ISLANDS_GUIDE}`);
}

/** The bindings of the templates already told about: a component drawn again builds the same template again. */
const toldTemplates = new Set<string>();

/**
 * A `for:` / `if:` template whose markup is on the element itself, not in its `.content`: an empty template is
 * a plan as any other, so it draws rows and branches of nothing, and nothing fails (#878). The HTML parser and
 * `innerHTML` fill `.content`; `createElement` and `appendChild` do not, and that is how React's JSX and Vue's
 * templates build a `<template>`. Heard where the page walker puts a template's anchor in its place (the
 * `ssrMark` slot): the first walk, and what is handed over later. Not seen: a template inside another one's
 * content. Told, not mended: wcstack takes the template out of the page, and React, which still holds it, fails
 * when it removes it. (happy-dom puts appended children in `.content`: a unit test there draws the rows.)
 */
export function templateChildren(_engine: Engine, _anchor: Node, source: Element | string | Spec[]): void {
  const t = source as HTMLTemplateElement;
  // (a mustache's expression, an element's specs and an SVG <template> have no `content`)
  if (t.content?.childNodes.length !== 0 || ![...t.childNodes].some((n) => n.nodeType === 1 || (n.nodeType === 3 && (n as Text).data.trim() !== ""))) return;
  const text = t.getAttribute(config.bindAttributeName)!;
  if (toldTemplates.has(text)) return;
  toldTemplates.add(text);
  warn(`[wcs/template-children] ${tagOf(t)} draws nothing: its markup is on the element itself, not in its .content. createElement and appendChild put it there (React's JSX, Vue's templates); the HTML parser and innerHTML fill .content. Write this markup as an HTML string, set it with innerHTML, and hand the new nodes over. ${ISLANDS_GUIDE}`);
}

/**
 * How long an element with bindings may be in a bound root without being bound: whoever inserts markup hands
 * it over right after (the router at once, htmx on htmx:load). Also the least time between two looks — and an
 * element is said only when two looks in a row find it unbound: a look lands at any moment of a burst of changes,
 * and one between htmx's swap and its htmx:load (about 20 ms later, when the page hands the cards over) reported
 * cards that were bound right after (docs/seam-apps.md, community-hall: a flaky e2e test, once in about 40 runs).
 */
const UNBOUND_AFTER = 1000;
const watchedRoots = new WeakSet<Engine>();
/** The roots already told about an element nothing bound. */
const toldUnbound = new WeakSet<Node>();
/** A structural template's binding: handed over at the top of inserted content, it is refused without a range (#204). */
const STRUCTURAL = /^\s*(?:for|if|elseif|else)\s*:/;
/** A binding that sets an element's content: what it puts there is a value, not markup (walkBindings). */
const CONTENT = /(?:^|;)\s*(?:html|innerHTML|textContent|innerText|outerHTML|outerText)\s*[:#]/;

/**
 * After a root's walk, @wcstack/state binds only what is handed over to it (the binder protocol): markup another
 * library inserts — htmx's swaps, a Turbo frame, an innerHTML — keeps its `data-wcs` and does nothing, without
 * a word, and so does what is inserted into a container the page already had and handed over as that container
 * (walked once, it is left alone) (docs/seam-apps.md, community-hall). Once its bindings are built, a root is
 * looked at UNBOUND_AFTER after its content changes: an element with bindings that entered it since and that no
 * walk took is looked at again UNBOUND_AFTER later, and said once per root when it is still unbound then (one there
 * when it was bound and not walked is not: the walk stopped at an error, which was reported). Rows and branches
 * carry no `data-wcs` (compilePlan takes it), so
 * one query finds only page markup. Not looked at: what a binding put in an element as a value (`html:` and
 * the content bindings), a Light DOM component's content (its own state binds it), `data-wcs-ignore`.
 */
export function watchUnbound(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  if (phase !== "connected" || !el || watchedRoots.has(engine) || document.documentElement.hasAttribute("data-wcs-server")) return;
  watchedRoots.add(engine);
  const root = el.getRootNode();
  const container = containerOf(root);
  if (!container) return;
  // the engine, the root and its container held weakly — a look still pending when the page is taken out keeps
  // nothing of it alive (e2e/tests/state-address-gc.spec.ts) — and what was there when the root was bound
  const e = new WeakRef(engine);
  const r = new WeakRef(root);
  const c = new WeakRef(container);
  const present = new WeakSet(boundIn(container));
  // the elements a look found unbound: said when the next look finds them unbound still
  const seen = new WeakSet<Element>();
  let due = false;
  ioErrors(engine);
  const look = (): void => {
    if (due) return;
    due = true;
    setTimeout(() => {
      due = false;
      const now = e.deref();
      if (now !== undefined) ioErrors(now);
      // (an element found unbound for the first time is looked at again, changes or not)
      if (lookUnbound(e, r, c, present, seen, observer)) look();
    }, UNBOUND_AFTER);
  };
  const observer = new MutationObserver(look);
  // (quoted: `childList` is a name the build shortens — mangle.mjs — the observer's option is not)
  observer.observe(container, { "childList": true, subtree: true });
}

/** One look: says an element the last look found unbound too; true when it found one for the first time. */
function lookUnbound(e: WeakRef<Engine>, r: WeakRef<Node>, c: WeakRef<Node & ParentNode>, present: WeakSet<Element>, seen: WeakSet<Element>, observer: MutationObserver): boolean {
  const root = r.deref();
  const container = c.deref();
  if (root === undefined || container === undefined || !(e.deref()?.element as Element | undefined)?.isConnected || toldUnbound.has(root)) {
    observer.disconnect();
    return false;
  }
  let x: Element | undefined;
  let fresh = false;
  for (const u of unboundIn(container, present)) {
    if (seen.has(u)) { x = u; break; }
    seen.add(u);
    fresh = true;
  }
  if (x === undefined) return fresh;
  toldUnbound.add(root);
  observer.disconnect();
  const text = x.getAttribute(config.bindAttributeName)!;
  warn(`[wcs/inserted-unbound] ${tagOf(x)} entered the page after it was bound, and nothing bound it: its bindings do nothing. The page is walked once; after that only markup handed over is bound: whoever inserts it (htmx, a Turbo frame, an innerHTML) calls globalThis[Symbol.for("wcstack.binder")].bind(node) for each new node — not for a container the page already had.${STRUCTURAL.test(x.localName === "template" ? text : "") ? " A for: / if: template at the top of what is handed over needs { range: true } (#204): put it inside an element." : ""} ${ISLANDS_GUIDE}`);
  return false;
}

/** An element around `x` is a Light DOM component (its own engine binds what is in it), or one `or` picks. */
function inComponent(x: Element, or?: (p: Element) => boolean): boolean {
  for (let p = x.parentElement; p !== null; p = p.parentElement) if (hooks.componentScope?.(p) || or?.(p)) return true;
  return false;
}

/** The elements under `container` with bindings, not `present` before, that no walk took, in document order. */
function unboundIn(container: ParentNode, present: WeakSet<Element>): Element[] {
  const attr = config.bindAttributeName;
  const out: Element[] = [];
  for (const x of boundIn(container)) {
    if (walked.has(x) || present.has(x) || x.closest(`[${attr}-ignore]`) !== null) continue;
    if (!inComponent(x, (p) => CONTENT.test(p.getAttribute(attr) ?? ""))) out.push(x);
  }
  return out;
}

// ---------------------------------------------------------------- a morph over what the bindings wrote

/** The state of a document: its root `<wcs-state>`'s engine, held weakly (a Turbo visit replaces it, the document stays). */
const pages = new WeakMap<Document, WeakRef<Engine>>();
/** A binding of an element a morph is at: what the element showed before it, and the value the binding had applied. */
type Shown = [b: Binding, shown: unknown, value: unknown];

/** What the node shows for a binding; an object (which a getter may make anew) and what nothing is shown by: undefined. */
function shownBy({ kind, node, name }: Binding): unknown {
  const n = node as any;
  const v = kind === K_TEXT ? n.isConnected && n.data
    : kind === K_CLASS ? n.classList.contains(name)
    : kind === K_ATTR ? n.getAttribute(name)
    : kind === K_STYLE ? n.style.getPropertyValue(name) || n.style[name]
    : kind === K_RADIO || kind === K_CHECKBOX ? n.checked
    : kind === K_HTML ? n.innerHTML
    : kind === K_PROP || kind === K_CUSTOM ? n[name] : undefined;
  return typeof v === "object" ? undefined : v;
}

/**
 * Turbo's morph makes an element like the one the server sent, and the state hears nothing of it: the screen shows the
 * server's value, the state keeps its own, and what is computed from it goes on from there — without a word (#1039).
 * What an element's bindings show is read before Turbo morphs it (`turbo:before-morph-element`, for a page, a frame and
 * a Stream alike) and again once the morph is over: said once per root when it changed and the binding's value did
 * not. So nothing is said where the morph was kept off (@wcstack/turbo, `data-turbo-permanent`, a prevented event), where
 * the server sent what was shown, or where the page wrote the state itself. Rows and branches are not looked at: the
 * morph takes them out and puts their template back, which `[wcs/inserted-unbound]` tells.
 */
export function watchMorph(engine: Engine, phase: string): void {
  const el = engine.element as Element | null;
  const root = el?.getRootNode() as Document;
  if (phase !== "connected" || root?.nodeType !== 9 || el!.hasAttribute("bind-component")) return;
  const heard = pages.has(root);
  pages.set(root, new WeakRef(engine));
  if (heard) return;
  const told = new WeakSet<Engine>();
  // the bindings by the element that shows them, read once per morph; what they showed before it
  let nodes: Map<Node | null, Binding[]> | null = null;
  let before: Shown[] = [];
  root.addEventListener("turbo:before-morph-element", (event) => {
    const now = pages.get(root)!.deref();
    // (no `newElement`: the element is taken out)
    if (now === undefined || told.has(now) || !(event as CustomEvent).detail?.newElement) return;
    if (nodes === null) {
      nodes = new Map();
      for (const bs of now.rootBindings.values()) {
        for (const b of bs) {
          const at = b.kind === K_TEXT ? b.node.parentNode : b.node;
          const list = nodes.get(at);
          if (list) list.push(b);
          else nodes.set(at, [b]);
        }
      }
      setTimeout(() => {
        const x = before.find(([b, shown, value]) => b.value === value && (b.node.isConnected || b.kind === K_TEXT) && shownBy(b) !== shown);
        nodes = null;
        before = [];
        if (x === undefined) return;
        told.add(now);
        const { node, pattern } = x[0];
        warn(`[wcs/morphed-binding] A morph overwrote what "${pattern.path}" shows${node.nodeType === 1 ? ` on ${tagOf(node as Element)}` : ""}: the page has the server's value, the state its own. Load @wcstack/turbo, which hands the data to the state, or keep it (data-turbo-permanent). ${ISLANDS_GUIDE}`);
      }, 0);
    }
    for (const b of nodes.get(event.target as Node) ?? []) before.push([b, shownBy(b), b.value]);
  });
}
