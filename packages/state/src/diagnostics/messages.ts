/**
 * The sentences of the core's numbered messages (src/messages.ts), in the diagnostics add-on:
 * the core carries the number and the values, this renders what the core used to say. Each
 * sentence follows its `[wcs/<code>] ` (`codeOf`: the code the hundreds of the number name).
 * `Record<M, …>` makes a number without a sentence a type error.
 */
import { M } from "../messages";
import { MAX_DRAIN_PASSES, MAX_INDEX_PARAM, MAX_RENDER_CHAIN } from "../engine";
import { MAX_PATH_SEGMENTS, MODIFIER_SEPARATOR, RECURSION_WILDCARD } from "../parser/define";

type Sentence = (...a: any[]) => string;

/**
 * The code of each hundred of message numbers ("" = none): the code lint and the VS Code extension
 * report for the same case. The core carried this up to 4.0.0-rc.3; without this add-on a message
 * now reads as its number and values alone.
 */
export const CODES = [
  "", "binding-syntax", "template-syntax", "binding-path-missing", "binding-type-expectation",
  "filter-unknown", "filter-arity", "getter-cycle", "getter-depth-exceeded", "index-arity",
  "index-param-range", "recursion-unsupported", "token-misconfigured", "token-undeclared",
  "wildcard-rank", "spread-no-bindable", "declaration-alias", "name-alias",
];

/** `[wcs/<code>] ` for a message number, or "" when it has none. */
export const codeOf = (id: M): string => {
  const c = CODES[(id / 100) | 0];
  return c ? `[wcs/${c}] ` : "";
};

/** The options 4.0 moved from `bootstrapState` to the state's `$behavior`. */
const MOVED = ["enableMustache", "sameValueGuard", "enableDirectionalInitialSync"];
/** The `$behavior` options 5.0 removed, and what is always on instead. */
const REMOVED_BEHAVIOR: Record<string, string> = {
  sameValueGuard: "the same-value guard is always on",
  enableDirectionalInitialSync: "direction-aware initial sync is always on (#init= always works)",
};

/** What a value given to a filter (or a `for:`) was (`a string ("2026-10-13T…")`), for the type messages. */
export const was = (v: unknown): string =>
  v == null ? String(v)
    : v instanceof Date ? "a Date"
      : Array.isArray(v) ? "an array"
        : typeof v === "string" ? `a string (${JSON.stringify(v.length > 32 ? v.slice(0, 32) + "…" : v)})`
          : typeof v === "object" ? "an object" : `a ${typeof v} (${String(v)})`;
/** The namespace a binding of kind 2–4 (dom/view.ts: K_CLASS, K_ATTR, K_STYLE) names its member under. */
const NAMESPACES = ["", "", "class.", "attr.", "style."];

/** `<tag a="v" …>` from the tag and its attributes' names and values. */
const element = (tag: string, at: string[]): string => `<${tag}${at.map((a, i) => (i % 2 ? `="${a}"` : ` ${a}`)).join("")}>`;

const CSP_GUIDE = "https://github.com/wcstack/wcstack/blob/main/docs/csp.md";

export const SENTENCES: Record<M, Sentence> = {
  [M.ScanRemoved]: () => "$scan was removed (use $watch or $on)",
  // (no code of its own hundred: the code lint reports for the same write — a two-way binding or a script — is written here)
  [M.GetterWithoutSetter]: (p) => `[wcs/path-readonly] "${p}" is a getter without a setter`,
  [M.NoRow]: (p) => `no row for "${p}"`,
  [M.ParentNotObject]: (p, parent) => `cannot write "${p}": its parent is ${parent}`,
  [M.NotAMethod]: (name) => `[wcs/handler-not-method] "${name}" is not a method`,
  [M.GetAllNoCommonLevel]: (p) => `$getAll("${p}"): no loop level in common with the context`,
  [M.EqIndexNoRow]: (p) => `$eqIndex("${p}") needs a list row scope.`,
  // a write while a getter is evaluated names the getter (the core passes it, docs/script-write-checks.md); in a readonly callback, the path
  [M.Readonly]: (p, g) =>
    g ? `[wcs/getter-write] "${p}" is written while the getter "${g}" is evaluated: a getter only reads. Write it from a method, a setter or a $watch handler.`
      : p ? `cannot write "${p}": this state is readonly.` : "This state is readonly.",
  [M.SetAllNeedsIndexes]: (p) => `$setAll("${p}") needs indexes ([] for every match)`,
  [M.SetAllSpreadLength]: (p, n) => `$setAll("${p}", …, { spread: true }) needs an array of ${n} values`,
  [M.DrainNotSettled]: () => `updates did not settle after ${MAX_DRAIN_PASSES} passes`,
  [M.RenderChain]: () => `render chain depth limit exceeded (${MAX_RENDER_CHAIN} drains that rendering itself started); bindings for this batch were not applied.`,
  // (named as written — `textContent: iso`, `class.active: x` — when the binding has a member; else its type)
  [M.BindingFailed]: (type, p, name, kind) => `binding "${name ? (NAMESPACES[kind] ?? "") + name : type}: ${p}" failed to apply.`,
  [M.LoadFailed]: (src, status) => `failed to load "${src}": ${status}`,
  [M.ElementFailed]: () => "this <wcs-state> failed to initialize; create a new one",
  [M.NotInitialized]: () => "state is not initialized",
  [M.NoScript]: (id) => `no <script> with id "${id}"`,
  [M.InlineBlocked]: () => `The inline <script> of <wcs-state> was blocked by Content-Security-Policy. Inline state is evaluated through a blob: URL: give the page's nonce to the <script> that loads @wcstack/state, or allow blob: in script-src. Moving the state into an external file (src="./state.js") needs neither. See ${CSP_GUIDE}`,
  // an import that does not resolve (Chromium "Failed to resolve module specifier", Firefox "… specifier …",
  // WebKit "does not resolve"): the blob: URL is the base — no CSP is involved (community-hall, D6). (A browser's
  // own sentence ends with a period of its own: one is enough)
  // a script that does not parse (Chromium / WebKit "Unexpected token ':'", Firefox "unexpected token: ':'", "missing
  // ; before statement", "expected expression"): the browser runs it as written, and TypeScript syntax is the usual
  // cause — a CSP refusal says so in its own words (docs/seam-apps.md, lending-desk)
  [M.InlineFailed]: (detail) => `Failed to evaluate the inline <script> of <wcs-state>: ${String(detail).replace(/\.$/, "")}. ${/specifier|does not resolve/i.test(String(detail))
    ? `An inline state is evaluated from a blob: URL, against which a relative or root-relative import ("./x.js", "/js/x.js") does not resolve: import a full URL, or a name the page's import map gives ({ "imports": { "@app/": "/js/" } }), or move the state into a file (src="./state.js").`
    : /expected|missing/i.test(String(detail))
      ? `The script does not parse as JavaScript: the browser runs it as written, so TypeScript syntax (a type annotation "x: number", "import type", "as T", "x!") is a syntax error here. Write the types in JSDoc (/** @type {number} */), or put the state in a file a build compiles (src="./state.ts").`
      : `If this page sets a Content-Security-Policy, see ${CSP_GUIDE}`}`,
  [M.TokenSubscriberThrew]: (name) => `a subscriber of token "${name}" threw.`,
  [M.TokenListNotArray]: (key) => `${key} must be an array of strings.`,
  [M.TokenEntryEmpty]: (key) => `${key} entries must be non-empty strings.`,
  [M.TokenEntryReserved]: (key, name, reserved) => `${key} entry "${name}" conflicts with the reserved namespace name "${reserved}".`,
  [M.TokenEntryDuplicated]: (key, name) => `${key} entry "${name}" is duplicated.`,
  [M.OnNotObject]: () => "$on must be an object of handlers.",
  [M.OnEntryUndeclared]: (name) => `$on entry "${name}" is not declared in $eventTokens.`,
  [M.OnEntryNotFunction]: (name) => `$on entry "${name}" must be a function.`,
  [M.NamingLimit]: (limit) => `view-transition naming-limit (${limit}) reached.`,
  [M.FilterOptionsRequired]: (fn) => `filter ${fn} requires at least one option`,
  [M.FilterOptionNotNumber]: (fn) => `filter ${fn} requires a number as option`,
  [M.FilterValueNotNumber]: (fn, v) => `filter ${fn} requires a number value, not ${was(v)}${typeof v === "string" ? ` — put |number before |${fn}, or convert it where it is read` : ""}`,
  [M.FilterValueNotDate]: (fn, v) => `filter ${fn} requires a date value (a Date), not ${was(v)}${typeof v === "string" || typeof v === "number" ? " — make the Date where it is read: a getter returning new Date(…)" : ""}${typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v) ? `. A date-only string is a day, not a moment: new Date(${JSON.stringify(v)}) is midnight UTC, the day before west of Greenwich — new Date(y, m - 1, d) is that day where the page is` : ""}`,
  // (a time zone in the style's place — `date(ja-JP,Asia/Tokyo)`, `date(ja-JP,UTC)`, the shapes a lone
  // zone is read by in filters/formats.ts — is told where it goes)
  [M.FilterStyleInvalid]: (fn, v) => `filter ${fn} takes a style of full, long, medium or short, not "${v}"${/\/|^UTC$/.test(v) ? ` — a time zone is the third argument, after the locale and the style, and an empty argument keeps its default: ${fn}(,,${v}), ${fn}(en-US,long,${v})` : ""}`,
  [M.FilterCurrencyInvalid]: (v) => `filter currency takes an ISO 4217 currency code (JPY, USD, EUR), not "${v}"`,
  [M.FilterTimeZoneInvalid]: (fn, v) => `filter ${fn} takes an IANA time zone (Asia/Tokyo, America/New_York, UTC), not "${v}"`,
  [M.FilterValueNotArray]: (fn) => `filter ${fn} requires an array value`,
  // (`#sync=call` / `#sync=connect`, 5.0: the element is connected when its bindings are made, so there is no moment to choose)
  [M.ModifierUnknown]: (key, modifier) => `Unknown binding modifier "${key}" in "${modifier}".${key === "sync" ? " 5.0 removed it: an element is connected when its bindings are made, in a row and a branch too, and its value is read then. Take it out." : ""}`,
  [M.ModifierTwice]: (key) => `Binding modifier "${key}" may only be specified once.`,
  [M.ModifierValue]: (key, value) => `Invalid ${key} modifier value "${value}".`,
  [M.EventInitNone]: () => "Event bindings only allow init=none.",
  [M.InitUnsupported]: (type, init) => `Binding type "${type}" does not support init=${init}.`,
  // (no code of its own hundred: the code lint reports for the same binding is written here; the core passes the tag)
  [M.MemberUndeclared]: (name, tag) => `[wcs/tag-member-unknown] "${name}" is not a wcBindable member of <${tag}>.`,
  [M.HandleBound]: (name, tag) => `[wcs/handle-bound-as-value] "${name}" of <${tag}> is a live resource (a handle), not a value: it is not bound to a path of the state (5.0).`,
  [M.StateNotObject]: (value) => `the state must be an object, got ${Array.isArray(value) ? "an array" : value === null ? "null" : typeof value}: give the keys with empty values when there is nothing ({"name": ""} rather than null), and wrap a list ({"items": […]}).`,
  [M.InitIncompatible]: (init, name) => `init=${init} is incompatible with wcBindable member "${name}".`,
  [M.OptionInvalid]: (where, key) => `${where}: "${key}" is not one of its options, or not of the option's type.${where === "bootstrapState" && MOVED.includes(key) ? " 4.0 moved it to the state's $behavior." : ""}${Object.hasOwn(REMOVED_BEHAVIOR, key) ? ` 5.0 removed it: ${REMOVED_BEHAVIOR[key]}. Take it out.` : ""}`,
  [M.BehaviorChanged]: () => "a re-set state may not change $behavior: create the element again.",
  [M.SecondRoot]: () => "a second <wcs-state> on the same root: there is one state tree per root — graft a subtree with <wcs-state mount=\"path\"> (v1's name=\"…\" is gone: read the mounted state by its path).",
  [M.LocaleInvalid]: (l) => `the locale "${l}" (<html lang> or bootstrapState's locale) is not a language tag Intl takes (en-US, not en_US): the locale filters use "en".`,
  [M.FeaturesNotArray]: () => '$features must be an array of add-on names (["temporal", "formats"]).',
  [M.InitFailed]: (tag, ...at) => `${element(tag, at)} failed to initialize.`,
  [M.ConnectedFailed]: (tag, ...at) => `${element(tag, at)} $connectedCallback failed.`,
  [M.DisconnectedFailed]: (tag, ...at) => `${element(tag, at)} $disconnectedCallback failed.`,

  [M.BindTextNoColon]: (t) => `Invalid bindText: "${t}". Missing ':' separator between propPart and statePart.`,
  [M.StructuralTakesNoModifiers]: (t, keyword) => `"${t}": "${keyword}" takes no modifiers or filters on its left side — write "${keyword}:".`,
  [M.ElseTakesNoValue]: (t) => `"${t}": "else" takes no value — write "else:".`,
  [M.SpreadNoPath]: (t) => `Invalid spread binding "${t}": spread target path is required.`,
  [M.SpreadNoFilters]: (t) => `Invalid spread binding "${t}": filters are not allowed on spread targets.`,
  [M.LeadingDotNamespace]: (prop) => `"${prop}": a leading "." binds an element property by name — write a non-empty property that is not a namespace (class, attr, style, command, eventToken, state).`,
  [M.UnterminatedQuote]: (quote, args) => `unterminated ${quote} quote in the filter arguments "(${args})". Close the quote.`,
  [M.FilterUnclosed]: (f) => `Invalid filter format: missing closing parenthesis in "${f}".`,
  [M.FilterUnopened]: (f) => `Invalid filter format: missing opening parenthesis in "${f}".`,
  [M.FilterParenOrder]: (f) => `Invalid filter format: ")" comes before "(" in "${f}".`,
  [M.FilterTrailing]: (f, trailing) => `"${f}": unexpected "${trailing}" after the filter's closing ")" — separate filters with "|" (write "${f.slice(0, f.lastIndexOf(")") + 1)}|${trailing}").`,
  [M.FilterEmpty]: (source) => `an empty filter in "${source}" — remove the extra "|" or name the filter.`,
  [M.FilterNameHasModifiersInput]: (name, mods) => `"${name}" is not a filter name: a modifier list "${MODIFIER_SEPARATOR}${mods}" comes before the input filters, not inside one`,
  [M.FilterNameHasModifiersOutput]: (name) => `"${name}" is not a filter name: "${MODIFIER_SEPARATOR}" cannot appear in one.`,
  [M.OneModifierList]: (prop) => `"${prop}": a binding takes one modifier list after a single "#"`,
  [M.NoPropertyName]: (prop) => `"${prop}": the left side of a binding must name a property — write "<property>: <path>" (modifiers and input filters come after the name).`,
  [M.TooManySegments]: (p, n) => `"${p}" has ${n} path segments — the limit is ${MAX_PATH_SEGMENTS}.`,
  [M.SelectorRemoved]: (t) => `"${t}": the "@name" selector was removed in v2 — there is a single state tree. Mount the named state onto the tree (<wcs-state mount="...">) and read it by its path prefix instead.`,
  [M.UnsafeSegment]: (p) => `"${p}": a state path cannot go through "__proto__" or "prototype" (it would reach every object's prototype).`,
  [M.ForNoFilters]: (t) => `"${t}": "for:" takes no filters — a row is "<path>.<index>", so the rows of a filtered list would name other elements. Declare a getter that returns the filtered list and loop over it ("for: <getter>").`,
  [M.NamespaceNeedsName]: (t, ns) => ns === "class"
    ? `"${t}": "class:" needs a class name — "class.NAME:" toggles one class (a bare "class:" would set an element property named "class", which does nothing). To set the whole class attribute, bind "className:".`
    : `"${t}": "attr:" needs an attribute name — "attr.NAME:" sets one attribute (a bare "attr:" would set an element property named "attr", which does nothing).`,
  [M.EmptySegment]: (t) => `"${t}": the right side of a binding must name a state path — write "<property>: <path>" (a path segment cannot be empty; "." alone and a leading "." are the loop-relative shorthand).`,

  [M.StructuralNotSingle]: (t) => `Invalid bindText: "${t}". 'if', 'elseif', 'else', and 'for' bindings must be single binding.`,
  [M.ElseWithoutIf]: (type) => `"${type}:" must follow an "if:" template`,
  [M.TemplateHandedOver]: (type) => `a "${type}:" template at the top of inserted content was not rendered, as it would render beside itself out of the inserter's reach: wrap it in an element.`,
  [M.OuterInTemplate]: (name) => `"${name}:" replaces its element, so it cannot be used inside a "for" / "if" template (a row or branch keeps its nodes by position): bind innerHTML: on a wrapper element instead.`,

  [M.PathMissing]: (p) => `Path "${p}" does not exist on the state tree.`,

  [M.ClassNeedsBoolean]: (name, type) => `class.${name} needs a boolean, got ${type}.`,

  [M.FilterUnknown]: (name) => `filter not found: ${name}.`,

  [M.FilterTooFewArgs]: (name, min, given) => `filter "${name}" requires at least ${min} argument(s) (${given} given).`,
  [M.FilterTooManyArgs]: (name, max, given) => `filter "${name}" accepts at most ${max} argument(s) (${given} given).`,

  [M.GetterCycle]: (p) => `"${p}" depends on itself`,

  [M.GetterDepth]: (p) => `"${p}"`,

  [M.IndexArityExact]: (api, p, depth, n) => `${api}("${p}") takes ${depth} index(es), got ${n}.`,
  [M.IndexArityAtMost]: (api, p, depth, n) => `${api}("${p}") takes at most ${depth} index(es), got ${n}.`,

  [M.IndexParamRange]: (key) => `"${key}": list index parameters run from $1 to $${MAX_INDEX_PARAM}.`,

  [M.RecursionUnsupported]: (p) => `"${p}" uses "${RECURSION_WILDCARD}", which is not accepted here.`,

  [M.CommandRightSide]: (prop, p) => `"${prop}: ${p}": the right-hand side must be $command.<name>`,
  // a native element's command (no hyphen: never a custom element) is the native-commands add-on's
  [M.NoBindable]: (tag, what) => `<${tag}> declares no static wcBindable (${what}).${
    !tag.includes("-") && what.startsWith("command.") ? " A native element's command needs the add-on @wcstack/state/features/native-commands." : ""}`,
  [M.NoCommand]: (tag, method) => `<${tag}> declares no command "${method}".`,
  [M.NoProperty]: (tag, prop) => `<${tag}> declares no property "${prop}".`,
  [M.NativeNoCommand]: (tag, method, allowed) => `<${tag}> has no command "${method}" (a native <${tag}>'s commands: ${allowed}).`,

  [M.EventTokenUndeclared]: (name) => `eventToken "${name}" is not declared in $eventTokens.`,
  [M.CommandTokenUndeclared]: (name) => `"$command.${name}" is not declared in $commandTokens.`,

  [M.WildcardNoLoop]: (p, depth, n = 0) => `"${p}" needs ${depth} enclosing loop level(s); the scope provides ${n}.`,
  [M.WildcardRelative]: (p) => `"${p}" is relative: it needs an enclosing "for" template (in script, a row: a row accessor, or a method called from a row)`,
  [M.WildcardOtherList]: (p, over, loop) => `"${p}" ranges over the rows of "${over}", but the enclosing "for" template at that level renders "${loop}".`,

  [M.SpreadNoBindable]: (tag, what) => `<${tag}> declares no static wcBindable (${what}).`,

  [M.DeclarationRemoved]: (old, name) => `${old} was removed: write ${name}.`,

  [M.ApiRemoved]: (old, name) => `${old} was removed: write ${name}.`,
};
