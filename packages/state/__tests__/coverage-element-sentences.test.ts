/**
 * coverage-element-sentences.test.ts — the diagnostics add-on's sentences
 * (src/diagnostics/messages.ts, rendered by src/diagnostics/explain.ts) for every numbered core
 * message, and the path checks of `getPathInfo` (src/public/pathInfo.ts) as the tooling reads them.
 * This file installs the diagnostics add-on: every message is the full sentence.
 */
import { describe, it, expect, beforeAll, vi } from "vitest";
import { bootstrapState, diagnostics, getBindingsReady, installFeatures } from "../src/index";
import { M, text } from "../src/messages";
import { SENTENCES } from "../src/diagnostics/messages";
import { render } from "../src/diagnostics/explain";
import { MAX_DRAIN_PASSES, MAX_INDEX_PARAM, MAX_RENDER_CHAIN } from "../src/engine";
import { getPathInfo } from "../src/public/pathInfo";

const flush = () => new Promise((r) => setTimeout(r, 0));
let seq = 0;

beforeAll(() => {
  installFeatures([diagnostics]);
  bootstrapState();
});

/** Every numbered message with representative values, and what the add-on renders. */
const RENDERED: [M, unknown[], string][] = [
  [M.ScanRemoved, [], "$scan was removed (use $watch or $on)"],
  [M.GetterWithoutSetter, ["total"], '[wcs/path-readonly] "total" is a getter without a setter'],
  [M.NoRow, ["items.*.name"], 'no row for "items.*.name"'],
  [M.ParentNotObject, ["user.name", null], 'cannot write "user.name": its parent is null'],
  [M.NotAMethod, ["save"], '[wcs/handler-not-method] "save" is not a method'],
  [M.GetAllNoCommonLevel, ["a.*.b"], '$getAll("a.*.b"): no loop level in common with the context'],
  [M.EqIndexNoRow, ["items"], '$eqIndex("items") needs a list row scope.'],
  [M.Readonly, [], "This state is readonly."],
  [M.SetAllNeedsIndexes, ["items.*.done"], '$setAll("items.*.done") needs indexes ([] for every match)'],
  [M.SetAllSpreadLength, ["items.*.done", 3], '$setAll("items.*.done", …, { spread: true }) needs an array of 3 values'],
  [M.DrainNotSettled, [], `updates did not settle after ${MAX_DRAIN_PASSES} passes`],
  [M.BindingFailed, ["prop", "iso", "textContent", 1], 'binding "textContent: iso" failed to apply.'],
  [M.LoadFailed, ["state.json", 404], 'failed to load "state.json": 404'],
  [M.ElementFailed, [], "this <wcs-state> failed to initialize; create a new one"],
  [M.NotInitialized, [], "state is not initialized"],
  [M.NoScript, ["cfg"], 'no <script> with id "cfg"'],
  [M.TokenSubscriberThrew, ["save"], 'a subscriber of token "save" threw.'],
  [M.TokenListNotArray, ["$commandTokens"], "$commandTokens must be an array of strings."],
  [M.TokenEntryEmpty, ["$eventTokens"], "$eventTokens entries must be non-empty strings."],
  [M.TokenEntryReserved, ["$commandTokens", "$command", "$command"], '$commandTokens entry "$command" conflicts with the reserved namespace name "$command".'],
  [M.TokenEntryDuplicated, ["$eventTokens", "saved"], '$eventTokens entry "saved" is duplicated.'],
  [M.OnNotObject, [], "$on must be an object of handlers."],
  [M.OnEntryUndeclared, ["savd"], '$on entry "savd" is not declared in $eventTokens.'],
  [M.OnEntryNotFunction, ["saved"], '$on entry "saved" must be a function.'],
  [M.NamingLimit, [100], "view-transition naming-limit (100) reached."],
  [M.FilterOptionsRequired, ["eq"], "filter eq requires at least one option"],
  [M.FilterOptionNotNumber, ["lt"], "filter lt requires a number as option"],
  [M.FilterValueNotNumber, ["round", "1.5"], 'filter round requires a number value, not a string ("1.5") — put |number before |round, or convert it where it is read'],
  [M.FilterValueNotDate, ["date", "2026-10-13"], 'filter date requires a date value (a Date), not a string ("2026-10-13") — make the Date where it is read: a getter returning new Date(…). A date-only string is a day, not a moment: new Date("2026-10-13") is midnight UTC, the day before west of Greenwich — new Date(y, m - 1, d) is that day where the page is'],
  [M.FilterStyleInvalid, ["date", "huge"], 'filter date takes a style of full, long, medium or short, not "huge"'],
  [M.FilterCurrencyInvalid, ["yen"], 'filter currency takes an ISO 4217 currency code (JPY, USD, EUR), not "yen"'],
  [M.FilterTimeZoneInvalid, ["time", "Asia/Tokio"], 'filter time takes an IANA time zone (Asia/Tokyo, America/New_York, UTC), not "Asia/Tokio"'],
  [M.FilterValueNotArray, ["join"], "filter join requires an array value"],
  [M.ModifierUnknown, ["foo", "foo=1"], 'Unknown binding modifier "foo" in "foo=1".'],
  [M.ModifierTwice, ["init"], 'Binding modifier "init" may only be specified once.'],
  [M.ModifierValue, ["init", "later"], 'Invalid init modifier value "later".'],
  [M.EventInitNone, [], "Event bindings only allow init=none."],
  [M.InitUnsupported, ["radio", "element"], 'Binding type "radio" does not support init=element.'],
  [M.MemberUndeclared, ["title", "x-el"], '[wcs/tag-member-unknown] "title" is not a wcBindable member of <x-el>.'],
  [M.HandleBound, ["stream", "x-cam"], '[wcs/handle-bound-as-value] "stream" of <x-cam> is a live resource (a handle), not a value: it is not bound to a path of the state (5.0).'],
  [M.StateNotObject, [null], 'the state must be an object, got null: give the keys with empty values when there is nothing ({"name": ""} rather than null), and wrap a list ({"items": […]}).'],
  [M.InitIncompatible, ["auto", "status"], 'init=auto is incompatible with wcBindable member "status".'],
  [M.RenderChain, [], `render chain depth limit exceeded (${MAX_RENDER_CHAIN} drains that rendering itself started); bindings for this batch were not applied.`],
  [M.InlineBlocked, [], 'The inline <script> of <wcs-state> was blocked by Content-Security-Policy. Inline state is evaluated through a blob: URL: give the page\'s nonce to the <script> that loads @wcstack/state, or allow blob: in script-src. Moving the state into an external file (src="./state.js") needs neither. See https://github.com/wcstack/wcstack/blob/main/docs/csp.md'],
  [M.InlineFailed, ["x is not defined"], "Failed to evaluate the inline <script> of <wcs-state>: x is not defined. If this page sets a Content-Security-Policy, see https://github.com/wcstack/wcstack/blob/main/docs/csp.md"],
  [M.OptionInvalid, ["bootstrapState", "enableMustache"], `bootstrapState: "enableMustache" is not one of its options, or not of the option's type. 4.0 moved it to the state's $behavior.`],
  [M.BehaviorChanged, [], "a re-set state may not change $behavior: create the element again."],
  [M.SecondRoot, [], 'a second <wcs-state> on the same root: there is one state tree per root — graft a subtree with <wcs-state mount="path"> (v1\'s name="…" is gone: read the mounted state by its path).'],
  [M.LocaleInvalid, ["en_US"], 'the locale "en_US" (<html lang> or bootstrapState\'s locale) is not a language tag Intl takes (en-US, not en_US): the locale filters use "en".'],
  [M.FeaturesNotArray, [], '$features must be an array of add-on names (["temporal", "formats"]).'],
  [M.InitFailed, ["wcs-state", "src", "./state.js"], '<wcs-state src="./state.js"> failed to initialize.'],
  [M.ConnectedFailed, ["wcs-state", "bind-component", "state"], '<wcs-state bind-component="state"> $connectedCallback failed.'],
  [M.DisconnectedFailed, ["wcs-state", "src", "./state.js"], '<wcs-state src="./state.js"> $disconnectedCallback failed.'],
  [M.SelectorRemoved, ["value: @main.count"], '"value: @main.count": the "@name" selector was removed in v2 — there is a single state tree. Mount the named state onto the tree (<wcs-state mount="...">) and read it by its path prefix instead.'],

  [M.BindTextNoColon, ["value"], `[wcs/binding-syntax] Invalid bindText: "value". Missing ':' separator between propPart and statePart.`],
  [M.StructuralTakesNoModifiers, ["for#ro: items", "for"], '[wcs/binding-syntax] "for#ro: items": "for" takes no modifiers or filters on its left side — write "for:".'],
  [M.ElseTakesNoValue, ["else: x"], '[wcs/binding-syntax] "else: x": "else" takes no value — write "else:".'],
  [M.SpreadNoPath, ["...:"], '[wcs/binding-syntax] Invalid spread binding "...:": spread target path is required.'],
  [M.SpreadNoFilters, ["...: a|x"], '[wcs/binding-syntax] Invalid spread binding "...: a|x": filters are not allowed on spread targets.'],
  [M.LeadingDotNamespace, [".class"], '[wcs/binding-syntax] ".class": a leading "." binds an element property by name — write a non-empty property that is not a namespace (class, attr, style, command, eventToken, state).'],
  [M.UnterminatedQuote, ["'", "'a"], `[wcs/binding-syntax] unterminated ' quote in the filter arguments "('a)". Close the quote.`],
  [M.FilterUnclosed, ["join(a"], '[wcs/binding-syntax] Invalid filter format: missing closing parenthesis in "join(a".'],
  [M.FilterUnopened, ["joina)"], '[wcs/binding-syntax] Invalid filter format: missing opening parenthesis in "joina)".'],
  [M.FilterParenOrder, [")join("], '[wcs/binding-syntax] Invalid filter format: ")" comes before "(" in ")join(".'],
  [M.FilterTrailing, ["join(a)x", "x"], `[wcs/binding-syntax] "join(a)x": unexpected "x" after the filter's closing ")" — separate filters with "|" (write "join(a)|x").`],
  [M.FilterEmpty, ["a||b"], '[wcs/binding-syntax] an empty filter in "a||b" — remove the extra "|" or name the filter.'],
  [M.FilterNameHasModifiersInput, ["trim#ro", "ro"], '[wcs/binding-syntax] "trim#ro" is not a filter name: a modifier list "#ro" comes before the input filters, not inside one'],
  [M.FilterNameHasModifiersOutput, ["trim#ro"], '[wcs/binding-syntax] "trim#ro" is not a filter name: "#" cannot appear in one.'],
  [M.OneModifierList, ["value#ro#wo"], '[wcs/binding-syntax] "value#ro#wo": a binding takes one modifier list after a single "#"'],
  [M.NoPropertyName, ["#ro"], '[wcs/binding-syntax] "#ro": the left side of a binding must name a property — write "<property>: <path>" (modifiers and input filters come after the name).'],
  [M.TooManySegments, ["a.b", 513], '[wcs/binding-syntax] "a.b" has 513 path segments — the limit is 512.'],
  [M.UnsafeSegment, ["a.__proto__"], '[wcs/binding-syntax] "a.__proto__": a state path cannot go through "__proto__" or "prototype" (it would reach every object\'s prototype).'],
  [M.EmptySegment, ["value: a..b"], '[wcs/binding-syntax] "value: a..b": the right side of a binding must name a state path — write "<property>: <path>" (a path segment cannot be empty; "." alone and a leading "." are the loop-relative shorthand).'],
  [M.ForNoFilters, ["for: items|take(2)"], '[wcs/binding-syntax] "for: items|take(2)": "for:" takes no filters — a row is "<path>.<index>", so the rows of a filtered list would name other elements. Declare a getter that returns the filtered list and loop over it ("for: <getter>").'],
  [M.NamespaceNeedsName, ["class: done", "class"], '[wcs/binding-syntax] "class: done": "class:" needs a class name — "class.NAME:" toggles one class (a bare "class:" would set an element property named "class", which does nothing). To set the whole class attribute, bind "className:".'],

  [M.StructuralNotSingle, ["for: a; value: b"], `[wcs/template-syntax] Invalid bindText: "for: a; value: b". 'if', 'elseif', 'else', and 'for' bindings must be single binding.`],
  [M.ElseWithoutIf, ["else"], '[wcs/template-syntax] "else:" must follow an "if:" template'],
  [M.TemplateHandedOver, ["for"], '[wcs/template-syntax] a "for:" template at the top of inserted content was not rendered, as it would render beside itself out of the inserter\'s reach: wrap it in an element.'],
  [M.OuterInTemplate, ["outerHTML"], '[wcs/template-syntax] "outerHTML:" replaces its element, so it cannot be used inside a "for" / "if" template (a row or branch keeps its nodes by position): bind innerHTML: on a wrapper element instead.'],
  [M.PathMissing, ["itemz"], '[wcs/binding-path-missing] Path "itemz" does not exist on the state tree.'],
  [M.ClassNeedsBoolean, ["active", "string"], "[wcs/binding-type-expectation] class.active needs a boolean, got string."],
  [M.FilterUnknown, ["uper"], "[wcs/filter-unknown] filter not found: uper."],
  [M.FilterTooFewArgs, ["clamp", 2, 1], '[wcs/filter-arity] filter "clamp" requires at least 2 argument(s) (1 given).'],
  [M.FilterTooManyArgs, ["join", 1, 2], '[wcs/filter-arity] filter "join" accepts at most 1 argument(s) (2 given).'],
  [M.GetterCycle, ["total"], '[wcs/getter-cycle] "total" depends on itself'],
  [M.GetterDepth, ["deep"], '[wcs/getter-depth-exceeded] "deep"'],
  [M.IndexArityExact, ["$resolve", "m.*.*", 2, 1], '[wcs/index-arity] $resolve("m.*.*") takes 2 index(es), got 1.'],
  [M.IndexArityAtMost, ["$getAll", "m.*", 1, 2], '[wcs/index-arity] $getAll("m.*") takes at most 1 index(es), got 2.'],
  [M.IndexParamRange, ["$99"], `[wcs/index-param-range] "$99": list index parameters run from $1 to $${MAX_INDEX_PARAM}.`],
  [M.RecursionUnsupported, ["a.**"], '[wcs/recursion-unsupported] "a.**" uses "**", which is not accepted here.'],
  [M.CommandRightSide, ["command.go", "go"], '[wcs/token-misconfigured] "command.go: go": the right-hand side must be $command.<name>'],
  [M.NoBindable, ["x-el", "command.go"], "[wcs/token-misconfigured] <x-el> declares no static wcBindable (command.go)."],
  [M.NoCommand, ["x-el", "go"], '[wcs/token-misconfigured] <x-el> declares no command "go".'],
  [M.NoProperty, ["x-el", "nope"], '[wcs/token-misconfigured] <x-el> declares no property "nope".'],
  [M.NativeNoCommand, ["div", "showModal", "focus, blur"], '[wcs/token-misconfigured] <div> has no command "showModal" (a native <div>\'s commands: focus, blur).'],
  [M.EventTokenUndeclared, ["made"], '[wcs/token-undeclared] eventToken "made" is not declared in $eventTokens.'],
  [M.CommandTokenUndeclared, ["sav"], '[wcs/token-undeclared] "$command.sav" is not declared in $commandTokens.'],
  [M.WildcardNoLoop, ["items.*.name", 1], '[wcs/wildcard-rank] "items.*.name" needs 1 enclosing loop level(s); the scope provides 0.'],
  [M.WildcardRelative, [".name"], '[wcs/wildcard-rank] ".name" is relative: it needs an enclosing "for" template (in script, a row: a row accessor, or a method called from a row)'],
  [M.WildcardOtherList, ["b.*.y", "b", "a"], '[wcs/wildcard-rank] "b.*.y" ranges over the rows of "b", but the enclosing "for" template at that level renders "a".'],
  [M.SpreadNoBindable, ["x-el", '"...: obj"'], '[wcs/spread-no-bindable] <x-el> declares no static wcBindable ("...: obj").'],
  [M.DeclarationRemoved, ["$streams", "$stream"], "[wcs/declaration-alias] $streams was removed: write $stream."],
  [M.ApiRemoved, ["$trackDependency", "$dependOn"], "[wcs/name-alias] $trackDependency was removed: write $dependOn."],
];

describe("番号付きのメッセージの文面（診断の後付け）", () => {
  it("表はすべての番号を 1 回ずつ含む", () => {
    const ids = RENDERED.map(([id]) => Number(id)).sort((a, b) => a - b);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(Object.keys(SENTENCES).map(Number).sort((a, b) => a - b));
  });

  it.each(RENDERED.map(([id, args, expected]) => [id, args, expected] as const))("#%i は値を埋めた文面になる", (id, args, expected) => {
    expect(text(id, args)).toBe(expected);
  });

  // 5.0 で外した $behavior の 2 つ（#44）: 何が常に有効になったかを言う。bootstrapState に書いたなら、4.0 の移動も
  it.each([
    [["$behavior", "sameValueGuard"], `$behavior: "sameValueGuard" is not one of its options, or not of the option's type. 5.0 removed it: the same-value guard is always on. Take it out.`],
    [["bootstrapState", "enableDirectionalInitialSync"], `bootstrapState: "enableDirectionalInitialSync" is not one of its options, or not of the option's type. 4.0 moved it to the state's $behavior. 5.0 removed it: direction-aware initial sync is always on (#init= always works). Take it out.`],
  ])("#44 は 5.0 で外したキー %j を言う", (args, expected) => {
    expect(text(M.OptionInvalid, args)).toBe(expected);
  });

  // 5.0 で外した #sync=（#33）: 要素は束ねる時には接続済みで、値はその時に読まれる（4.x の #40 も、もう無い）
  it.each([
    [["sync", "sync=connect"], 'Unknown binding modifier "sync" in "sync=connect". 5.0 removed it: an element is connected when its bindings are made, in a row and a branch too, and its value is read then. Take it out.'],
    [["sync", "sync=call"], 'Unknown binding modifier "sync" in "sync=call". 5.0 removed it: an element is connected when its bindings are made, in a row and a branch too, and its value is read then. Take it out.'],
  ])("#33 は 5.0 で外した修飾子 %j を言う", (args, expected) => {
    expect(text(M.ModifierUnknown, args)).toBe(expected);
  });

  // 解決できない import（Chromium・Firefox・WebKit の文）は CSP ではなく blob: の基底を言う（community-hall）
  it.each([
    `Failed to resolve module specifier "/js/make.js". Invalid relative url or base scheme isn't hierarchical.`,
    'The specifier “/js/make.js” was a bare specifier, but was not remapped to anything.',
    "Module name, '/js/make.js' does not resolve to a valid URL.",
  ])("#43 は解決できない import に CSP でなく blob: の基底を言う（%s）", (detail) => {
    expect(text(M.InlineFailed, [detail])).toBe(`Failed to evaluate the inline <script> of <wcs-state>: ${detail.replace(/\.$/, "")}. An inline state is evaluated from a blob: URL, against which a relative or root-relative import ("./x.js", "/js/x.js") does not resolve: import a full URL, or a name the page's import map gives ({ "imports": { "@app/": "/js/" } }), or move the state into a file (src="./state.js").`);
  });

  // 構文エラー（Chromium・WebKit・Firefox の文）は CSP でなく「JavaScript として読めない — TypeScript の構文」を言う（lending-desk）
  it.each([
    "Unexpected token ':'",
    "Unexpected token ':'. Expected ';' after variable declaration.",
    "unexpected token: ':'",
    "missing ; before statement",
    "Unexpected end of input",
  ])("#43 は構文エラーに CSP でなく TypeScript の構文を言う（%s）", (detail) => {
    expect(text(M.InlineFailed, [detail])).toBe(`Failed to evaluate the inline <script> of <wcs-state>: ${detail.replace(/\.$/, "")}. The script does not parse as JavaScript: the browser runs it as written, so TypeScript syntax (a type annotation "x: number", "import type", "as T", "x!") is a syntax error here. Write the types in JSDoc (/** @type {number} */), or put the state in a file a build compiles (src="./state.ts").`);
  });

  it("#122 は attr: にも名前空間に合った文面を持つ", () => {
    expect(text(M.NamespaceNeedsName, ["attr: url", "attr"])).toBe('[wcs/binding-syntax] "attr: url": "attr:" needs an attribute name — "attr.NAME:" sets one attribute (a bare "attr:" would set an element property named "attr", which does nothing).');
  });

  it("初期化の失敗の行は、要素と、あれば読み込み元などの属性を、書かれた順でなく決まった順に並べる", () => {
    expect(text(M.InitFailed, ["wcs-state"])).toBe("<wcs-state> failed to initialize.");
    expect(text(M.InitFailed, ["my-state", "mount", "cart", "src", "./cart.js"])).toBe('<my-state mount="cart" src="./cart.js"> failed to initialize.');
  });

  it("ネイティブ要素の command. の #1202 だけが native-commands の後付けを案内する", () => {
    const hint = " A native element's command needs the add-on @wcstack/state/features/native-commands.";
    expect(text(M.NoBindable, ["dialog", "command.showModal"])).toBe(`[wcs/token-misconfigured] <dialog> declares no static wcBindable (command.showModal).${hint}`);
    // a custom element declares its commands; an event token is not a command
    expect(text(M.NoBindable, ["x-el", "command.go"])).not.toContain(hint);
    expect(text(M.NoBindable, ["input", "eventToken.value"])).not.toContain(hint);
  });

  it("add-on の知らない番号は、コード・番号・値のまま出す", () => {
    expect(render(9999, ["a", 1])).toBe("#9999 a 1");
    expect(render(118, ["x"])).toBe("[wcs/binding-syntax] #118 x");
  });
});

describe("ページで出会う文面", () => {
  async function page(html: string, state: Record<string, any>) {
    const h = document.createElement(`cov-sentences-${seq++}`);
    const root = h.attachShadow({ mode: "open" });
    root.innerHTML = html;
    const el = root.querySelector("wcs-state") as any;
    el.setInitialState(state);
    document.body.appendChild(h);
    await el.connectedCallbackPromise;
    await getBindingsReady(root);
    await flush();
    return { root, el };
  }

  it("宣言に無いコマンドの配線は、要素とメソッドを名指しした文面で、その束縛だけが失敗する（ページは初期化される）", async () => {
    const tag = `cov-sentences-el-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [], commands: [{ name: "go" }] };
      go(): void {}
    });
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    try {
      const { root } = await page(`<wcs-state></wcs-state><${tag} data-wcs="command.stop: $command.t"></${tag}><p data-wcs="textContent: label"></p>`, { $commandTokens: ["t"], label: "drawn" });
      expect(root.querySelector("p")!.textContent).toBe("drawn");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(reported.mock.calls.map((c) => (c[0] as Error).message)).toEqual([
      expect.stringContaining(`failed to apply. Error: [@wcstack/state] [wcs/token-misconfigured] <${tag}> declares no command "stop".`),
    ]);
  });

  it("宣言に無いイベントトークンの発火は、近い名前と lint への誘導付きで console.error に出る", async () => {
    const tag = `cov-sentences-el-${seq++}`;
    customElements.define(tag, class extends HTMLElement {
      static wcBindable = { protocol: "wc-bindable", version: 1, properties: [{ name: "done", event: `${tag}:done` }] };
      done: unknown = null;
    });
    const { root } = await page(`<wcs-state></wcs-state><${tag} data-wcs="eventToken.done: savd"></${tag}>`, { $eventTokens: ["saved"] });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      root.querySelector(tag)!.dispatchEvent(new CustomEvent(`${tag}:done`, { detail: 1 }));
      expect((error.mock.calls[0][0] as Error).message).toBe(
        '[@wcstack/state] [wcs/token-undeclared] eventToken "savd" is not declared in $eventTokens. Did you mean "saved"? Validate statically: npx @wcstack/lint <file>.',
      );
    } finally {
      error.mockRestore();
    }
  });

  it("行の中で別のリストの * を束ねると、直し方の案内と lint への誘導付きで初期化に失敗する（lint は 4.0 のパーサでこれを静的に検出する）", async () => {
    await expect(page(`<wcs-state></wcs-state><template data-wcs="for: a"><i>{{ b.*.y }}</i></template>`, { a: [{ y: 1 }], b: [{ y: 2 }] }))
      .rejects.toThrow(new Error(
        '[@wcstack/state] [wcs/wildcard-rank] "b.*.y" ranges over the rows of "b", but the enclosing "for" template at that level renders "a".'
        + ' A "*" in a binding is the row of the loop around it: read a row of another list in a getter, with $resolve(path, indexes).'
        + ' Validate statically: npx @wcstack/lint <file>.',
      ));
  });

  it("範囲の外の添字（$0・$129）を読むと、lint への誘導付きで投げる（lint はマークアップの $129 とスクリプトの this.$N を静的に検出する）", async () => {
    const { Engine, DirtyStrategy } = await import("../src/index");
    for (const key of ["$0", "$129"]) {
      const e = new Engine({ items: [1], get "items.*.x"() { return (this as any)[key]; } }, new DirtyStrategy());
      expect(() => e.proxy.$resolve("items.*.x", [0])).toThrow(new Error(
        `[@wcstack/state] [wcs/index-param-range] "${key}": list index parameters run from $1 to $${MAX_INDEX_PARAM}. Validate statically: npx @wcstack/lint <file>.`,
      ));
    }
  });

  it("段が足りない束縛は、囲む段の数を示す", async () => {
    await expect(page(`<wcs-state></wcs-state><template data-wcs="for: a"><i>{{ a.*.b.*.y }}</i></template>`, { a: [{ b: [] }] }))
      .rejects.toThrow('[@wcstack/state] [wcs/wildcard-rank] "a.*.b.*.y" needs 2 enclosing loop level(s); the scope provides 1. Wrap it in that many "for" templates');
  });
});

describe("getPathInfo のパスの検査", () => {
  it("** を含むパスは wcs/recursion-unsupported（どこで意味を持つかの案内付き）で拒み、intern しない", () => {
    const message = '[@wcstack/state] [wcs/recursion-unsupported] "tree.**.name" uses "**", which is not accepted here.'
      + " It is only meaningful in a $recursion declaration, in a recursive getter key, and in the path argument of $getAll / $setAll — and only when the state declares a $recursion anchor.";
    expect(() => getPathInfo("tree.**.name")).toThrow(message);
    expect(() => getPathInfo("tree.**.name")).toThrow(message);
  });

  it("512 セグメントまでは受け付け、513 セグメントは上限を示して拒む（lint への誘導は付けない）", () => {
    const path = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`).join(".");
    const ok = getPathInfo(path(512));
    expect(ok.segments).toHaveLength(512);
    expect(ok.parentPath).toBe(path(511));
    expect(getPathInfo(path(512))).toBe(ok);
    const long = path(513);
    expect(() => getPathInfo(long)).toThrow(
      `[@wcstack/state] [wcs/binding-syntax] "${long}" has 513 path segments — the limit is 512. Every prefix of a path is interned, so the cost grows with the square of the depth.`,
    );
    expect(() => getPathInfo(long)).toThrow(/the square of the depth\.$/);
  });
});
