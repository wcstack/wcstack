/**
 * A page drawn as text, without a DOM: the HTML @wcstack/server gives for the same page (docs/server-lite-design.md).
 *
 * `compilePage` reads the parsed page once and makes the list of what to write — a string, or a function that writes
 * what a binding gives. Its rules are the walker's (dom/plan.ts walkBindings, whose `elementSpecs` / `textSpec` /
 * `directive` read the bindings here too) and the marks are ssr/ssr.ts's. `drawPage` makes an engine for one render
 * and writes the page from it.
 *
 * What is not known is refused, with where it is in the page: a page is never drawn differently from a DOM without a
 * word. A kind of binding added to dom/view.ts is refused until it is written here (see `bind`).
 */
import { Engine, rowAt } from "../engine";
import type { StateRow } from "../list";
import type { Pattern } from "../pattern";
import { DirtyStrategy } from "../strategy/dirty";
import { config } from "../config";
import { hooks } from "../hooks";
import { buildFilters, pipe, type FilterFn } from "../dom/filters";
import { bindAttr, boundPattern, chainAnchorText, COMMENT_BINDING, directive, elementSpecs, isOuter, MUSTACHE, NO_TEXT, notAfterIf, setsContent, textSpec, type ChainPart } from "../dom/plan";
import {
  attachSpec, failSpec, isContent, K_ATTR, K_CHECKBOX, K_CLASS, K_COMMAND, K_EVENT, K_EVTTOKEN, K_HTML, K_PROP, K_RADIO, K_SPREAD, K_STYLE, TYPE_NAMES, type Spec,
} from "../dom/view";
import { raise, text as message, M } from "../messages";
import type { ParsedBinding } from "../parser/index";
import { report } from "../parser/raiseError";
import { claimVolume, rootEngineCreated } from "../scopes/volume";
import { data, json } from "../ssr/data";
import type { StringDrawing, StringElement, StringElementMaker, StringElements, StringRender } from "../protocol/stringElements";
import { trustHtml } from "../trustedTypes";
import { VERSION } from "../version";
import {
  attrOf, attrsOf, childrenOf, escapeText, hasAttr, isBlank, isHtml, isPlain, isVoid, optionsOf, writeAttrs, writeChildren,
  type ParsedNode,
} from "./markup";
import { Drawn, memberOf, type Write } from "./members";
import { declarations, propertyOf, withStyle } from "./style";

/** Why a page cannot be drawn as text, and where that is in it (1-based; null when it is not in the HTML). */
export interface Reason {
  message: string;
  line: number | null;
  column: number | null;
}

/** The page cannot be drawn as text: `reasons` says why. */
export class UnsupportedPageError extends Error {
  readonly code = "wcs/ssr-unsupported";
  constructor(readonly reasons: Reason[]) {
    super(`The page cannot be drawn without a DOM: ${reasons.map((r) => (r.line === null ? r.message : `${r.message} (line ${r.line}, column ${r.column})`)).join("; ")}`);
    this.name = "UnsupportedPageError";
  }
}

/** Parses `html` as the content of `context` (parse5's `parseFragment(context, html)`). */
export type ParseContent = (context: ParsedNode, html: string) => ParsedNode;

/** Where the page's `<wcs-state>` takes its state from. */
export interface StateSource {
  /** The state as JSON (`json=`, or the script `state=` names). */
  json: string | null;
  /** `src=`. */
  src: string | null;
  /** The text of the inline module. */
  inline: string | null;
  /** Where the inline module's text begins in the page. */
  at: { line: number; column: number } | null;
}

export interface CompiledPage {
  /** Empty when the page can be drawn. */
  reasons: Reason[];
  source: StateSource;
  /** Where each volume (`<wcs-state mount="p">`) takes its state from, in the page's order. */
  volumes: StateSource[];
  /** For `drawPage` only. */
  mounts: ParsedNode[];
  mustache: boolean;
  ops: Op[];
  templates: string;
  lives: Live[];
}

/** A volume's state, or why it did not load. */
export type VolumeState = { state: Record<string, any> } | { error: unknown };

/** A package's elements, and what it read of this page (its `prepare`). */
export interface PageElements {
  elements: StringElements;
  reading: unknown;
}

/** An element of the page that runs while it is drawn. */
interface Live {
  n: ParsedNode;
  /** Its bindings, as they are written. */
  text: string | null;
  make: StringElementMaker;
  /** The package it is of, by its place. */
  from: number;
  /** The element it is in, by its place (-1: none), and what it holds. */
  within: number;
  holds: (string | number)[];
}

/** One drawing of a page. */
interface Context {
  engine: Engine;
  /** The page's templates, for `<wcs-ssr>`. */
  templates: string;
  /** The engine's patterns, by the place that reads each (see Compiler.at). */
  patterns: Pattern[];
  /** The options drawn so far of the `<select>` being drawn. */
  options: Option[];
  /** The page's elements that run, and each package's view of this render. */
  running: StringElement[];
  renders: StringRender[];
}
type Op = string | ((c: Context, row: StateRow | null, out: string[]) => void);

interface Option {
  /** Where its `selected` goes in the output. */
  at: number;
  /** Its `selected` attribute, drawn at `at`. */
  attr: string | null;
  /** Disabled when the select took its first one; and in the end. */
  disabled: boolean;
  off: boolean;
  text: string;
  /** Not in a view's rows: there before them. */
  first: boolean;
}

const run = (ops: Op[], c: Context, row: StateRow | null, out: string[]): void => {
  for (const op of ops) {
    if (typeof op === "string") out.push(op);
    else op(c, row, out);
  }
};

/** A refusal of this renderer (a mistake in the page is the parser's or the planner's own error). */
class Refused extends Error {}
const refuse = (what: string): never => {
  throw new Refused(what);
};

/** The page needs a DOM, which only a value told: the render fails. */
class NeedsDom extends Error {}

/** What dom/plan.ts asks of an element. */
const asElement = (n: ParsedNode): Element => ({
  localName: n.tagName!,
  getAttribute: (name: string) => attrOf(n, name),
  classList: { contains: (name: string) => (attrOf(n, "class") ?? "").split(/\s+/).includes(name) },
}) as unknown as Element;

type Read = (c: Context, row: StateRow | null) => unknown;

/** Elements the browser never shows the text of as text, or whose text is not markup: a value may not be put in them. */
const NO_BINDING = new Set(["script", "style"]);
/** Elements whose content is text, a comment and a mark included (ssr/ssr.ts RAW). */
const TEXT_ONLY = new Set(["textarea", "title"]);
const RAW_ATTR = "data-wcs-raw";
/** What a row's custom element has bound, as its `data-wcs` is not in the HTML (scopes/component.ts). */
const WIRED = "data-wcs-wired";
const ATTR_NAME = /^[^\s"'<>/=\p{Cc}]+$/u;

/** Where an element is. */
interface At {
  list: Pattern | null;
  /** In the page itself, not in a `for:` / `if:` template. */
  page: boolean;
  /** In a `<select>` whose options are looked at. */
  select: boolean;
  /** In a view's rows, in that select. */
  view: boolean;
  /** In an element of a package. */
  inside?: boolean;
  /** In an element that runs: which, and the elements it may hold. */
  live?: { at: number; parts: Record<string, StringElementMaker> };
}

interface Mine {
  from: number;
  elements: StringElements;
  reading: unknown;
}

class Compiler {
  readonly reasons: Reason[] = [];
  readonly templates: string[] = [];
  readonly lives: Live[] = [];
  /** The packages' elements, by tag. */
  private readonly mine = new Map<string, Mine>();
  source: StateSource = { json: null, src: null, inline: null, at: null };
  readonly volumes: StateSource[] = [];
  readonly mounts: ParsedNode[] = [];
  private readonly engine = new Engine({}, new DirtyStrategy());
  private states = 0;
  private places = 0;

  constructor(readonly root: ParsedNode, readonly parse: ParseContent | null, given: readonly PageElements[], readonly mustache: boolean) {
    given.forEach(({ elements, reading }, from) => {
      for (const tag of elements.tagNames) this.mine.set(tag, { from, elements, reading });
    });
  }

  /** Runs `fn`; what it throws is a reason, at `n`, and the page goes on. */
  private guard(n: ParsedNode, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      const at = n.sourceCodeLocation;
      this.reasons.push({ message: (error as Error).message, line: at?.startLine ?? null, column: at?.startCol ?? null });
    }
  }

  /** A pattern planned here, in a render's own engine. */
  private at(p: Pattern): (c: Context) => Pattern {
    const { path } = p;
    const place = this.places++;
    return (c) => (c.patterns[place] ??= c.engine.pattern(path));
  }

  private reader(p: Pattern, filters: FilterFn[] | null): Read {
    const at = this.at(p);
    return (c, row) => {
      const q = at(c);
      return pipe(filters, c.engine.read(q, rowAt(row, q.depth)));
    };
  }

  page(): Op[] {
    const ops: Op[] = [];
    this.children(this.root, ops, { list: null, page: true, select: false, view: false });
    if (this.states === 0) this.guard({ nodeName: "" }, () => refuse(`no <${config.tagNames.state}> in the page`));
    return ops;
  }

  children(parent: ParsedNode, ops: Op[], at: At, strip = false): void {
    const kids = childrenOf(parent);
    const textOnly = TEXT_ONLY.has(parent.tagName!);
    // the templates of an `if:` chain already read: their anchors go where they are
    const chain = new Map<ParsedNode, () => void>();
    let texts = false;
    const text = (op: Op): void => {
      if (texts && !textOnly) ops.push(separate);
      ops.push(op);
      texts = true;
    };
    for (const n of kids) {
      const part = chain.get(n);
      if (part) {
        part();
        texts = false;
        continue;
      }
      if (n.nodeName === "#text") {
        if (isPlain(parent)) {
          if (!at.page && this.mustache && n.value!.includes("{{")) this.guard(n, () => refuse(`{{ }} in a <${parent.tagName}>`));
          ops.push(n.value!);
          continue;
        }
        this.guard(n, () => {
          (this.mustache ? n.value!.split(MUSTACHE) : [n.value!]).forEach((s, i) => {
            if (i % 2 === 0) {
              // (whitespace that never renders is no part of a block)
              if (s !== "" && !(strip && s.trim() === "")) text(escapeText(s));
            } else this.text(s.trim(), at, textOnly, text, ops, () => (texts = false));
          });
        });
        continue;
      }
      if (n.nodeName === "#comment") {
        const m = COMMENT_BINDING.exec(n.data!);
        if (m) this.guard(n, () => this.text(m[1], at, textOnly, text, ops, () => (texts = false)));
        else {
          ops.push(`<!--${n.data}-->`);
          texts = false;
        }
        continue;
      }
      texts = false;
      this.guard(n, () => {
        const d = n.tagName === "template" && !hasAttr(n, `${bindAttr()}-ignore`) ? directive(asElement(n)) : null;
        if (d === null) this.element(n, ops, at);
        else if (!isHtml(n)) refuse("a <template> in an <svg>");
        else if (d.bindingType === "for") this.list(n, d, ops, at);
        else if (d.bindingType === "if") this.chain(n, d, kids, chain, ops, at);
        else notAfterIf(d.bindingType);
      });
    }
  }

  /** A text binding: `{{ expr }}`, or a comment's. */
  private text(expr: string, at: At, textOnly: boolean, text: (op: Op) => void, ops: Op[], apart: () => void): void {
    const s = textSpec(this.engine, expr, at.list, 0);
    const read = this.reader(s.pattern!, s.filters);
    const path = s.pattern!.path;
    const value: Op = (c, row, out) => {
      let v: unknown = "";
      try {
        v = read(c, row);
      } catch (error) {
        c.engine.failAt(error, path, null, "text");
      }
      const shown = v == null ? "" : escapeText(String(v));
      out.push(shown !== "" || textOnly ? shown : "<!--wcs-e-->");
    };
    if (!at.page || textOnly) {
      text(value);
      return;
    }
    ops.push(`<!--wcs-t:${encodeURIComponent(expr)}-->`, value, "<!--wcs-/t-->");
    apart();
  }

  /** The anchor of a structural template; the page's own is kept in `<wcs-ssr>`. */
  private anchor(t: ParsedNode, at: At, type: string): string {
    if (!at.page) return `<!--${type}-->`;
    if (hasAttr(t, "id")) refuse("an id on a for: / if: template");
    const id = `wcs-t${this.templates.length}`;
    this.templates.push(`<template id="${id}"${writeAttrs(attrsOf(t))}>${writeChildren(t)}</template>`);
    return `<!--wcs-p:${id}-->`;
  }

  private body(t: ParsedNode, at: At, list: Pattern | null): Op[] {
    const ops: Op[] = [];
    this.children(t, ops, { ...at, list, page: false, view: true }, true);
    // (a template that holds nothing renders an empty text — dom/plan.ts compilePlan)
    if (ops.length === 0) ops.push("<!--wcs-e-->");
    return ops;
  }

  private list(t: ParsedNode, d: ParsedBinding, ops: Op[], at: At): void {
    const p = boundPattern(this.engine, d.statePathName, at.list);
    const body = join(["<!--wcs-|-->", ...this.body(t, at, p)]);
    const of = this.at(p);
    ops.push(this.anchor(t, at, config.commentForPrefix), "<!--wcs-[-->", (c, row, out) => {
      const q = of(c);
      let rows: StateRow[] = [];
      try {
        rows = c.engine.childList(rowAt(row, q.depth), q).rows;
      } catch (error) {
        c.engine.failAt(error, q.path, null, "for");
      }
      for (const r of rows) run(body, c, r, out);
    }, "<!--wcs-]-->");
  }

  private chain(first: ParsedNode, d: ParsedBinding, kids: ParsedNode[], chain: Map<ParsedNode, () => void>, ops: Op[], at: At): void {
    // (as dom/plan.ts readChain: across whitespace and comments, up to the `else:`)
    const parts: [ParsedNode, ParsedBinding][] = [[first, d]];
    for (let i = kids.indexOf(first) + 1; i < kids.length && parts[parts.length - 1][1].bindingType !== "else"; i++) {
      const n = kids[i];
      if (isBlank(n) || n.nodeName === "#comment") continue;
      const x = n.nodeName === "template" ? directive(asElement(n)) : null;
      if (x === null || (x.bindingType !== "elseif" && x.bindingType !== "else")) break;
      parts.push([n, x]);
    }
    const branches = parts.map(([t, x]) => {
      const pattern = x.bindingType === "else" ? null : boundPattern(this.engine, x.statePathName, at.list);
      return { pattern, shown: pattern && this.reader(pattern, buildFilters(x.outFilters)), ops: join(this.body(t, at, at.list)) };
    });
    const region: Op = (c, row, out) => {
      let k: number;
      try {
        k = branches.findIndex((b) => b.shown === null || b.shown(c, row));
      } catch (error) {
        c.engine.failAt(error, branches[0].pattern!.path, null, "if");
        return;
      }
      if (k < 0) return;
      out.push(`<!--wcs-[:${k}-->`);
      run(branches[k].ops, c, row, out);
      out.push("<!--wcs-]-->");
    };
    parts.forEach(([t], k) => {
      const put = (): void => {
        ops.push(this.anchor(t, at, chainAnchorText(k, branches[k] as unknown as ChainPart)));
        if (k === parts.length - 1) ops.push(region);
      };
      if (k === 0) put();
      else chain.set(t, put);
    });
  }

  /** Refuses what works in a page only with a DOM, wherever it is written (an inert template aside). */
  private check(n: ParsedNode, at: At): void {
    const tag = n.tagName!;
    if (hasAttr(n, "data-wc-definition")) refuse("a component's definition (data-wc-definition)");
    if (hasAttr(n, "shadowrootmode")) refuse("a shadow root in the markup (shadowrootmode)");
    if (tag === config.tagNames.ssr) refuse(`a <${tag}> in the page: it was rendered already`);
    if (tag !== config.tagNames.state) return;
    if (at.inside) refuse(`a <${tag}> in an element that is drawn here (a route)`);
    if (hasAttr(n, "bind-component")) refuse(`a <${tag}> with bind-component= (a component's state)`);
    if (!at.page) refuse(`a <${tag}> in a for: / if: template`);
    if (hasAttr(n, "mount")) {
      this.volumes.push(this.readSource(n));
      this.mounts.push(n);
      return;
    }
    if (this.states++ > 0) refuse(`a second <${tag}>`);
    if (attrOf(n, "enable-ssr") !== "") refuse(`a <${tag}> without enable-ssr (an empty one)`);
    this.source = this.readSource(n);
  }

  /** The state's source, in the element's own order (element.ts loadState). */
  private readSource(n: ParsedNode): StateSource {
    const source: StateSource = { json: null, src: null, inline: null, at: null };
    const script = attrOf(n, "state");
    if (script !== null) {
      const found = find(this.root, (x) => x.nodeName === "script" && attrOf(x, "type") === "application/json" && attrOf(x, "id") === script);
      if (!found) refuse(`state="${script}" names no <script type="application/json"> of the page`);
      source.json = textOf(found!) || "{}";
      return source;
    }
    source.src = attrOf(n, "src");
    if (source.src !== null) return source;
    source.json = attrOf(n, "json");
    if (source.json !== null) return source;
    const inline = find(n, (x) => x.nodeName === "script" && attrOf(x, "type") === "module");
    if (!inline) refuse(`a <${n.tagName}> with no state= / src= / json= and no inline module`);
    source.inline = textOf(inline!);
    const from = inline!.childNodes![0]?.sourceCodeLocation;
    if (from) source.at = { line: from.startLine, column: from.startCol };
    return source;
  }

  /** An element, and what it holds, whose bindings are not read. */
  private inert(n: ParsedNode, ops: Op[], at: At): void {
    const checked = (x: ParsedNode): void => {
      if (x.attrs) {
        this.guard(x, () => {
          if (x.tagName === config.tagNames.state || this.mine.has(x.tagName!)) refuse(`a <${x.tagName}> where no binding is read`);
          this.check(x, at);
        });
      }
      x.childNodes?.forEach(checked);
    };
    childrenOf(n).forEach(checked);
    ops.push(writeChildren(n, at.page ? null : NO_TEXT));
  }

  private element(n: ParsedNode, ops: Op[], at: At): void {
    const tag = n.tagName!;
    const attr = bindAttr();
    this.check(n, at);
    const mine = this.mine.get(tag);
    if (hasAttr(n, `${attr}-ignore`)) {
      if (mine) refuse(`a <${tag}> where no binding is read`);
      ops.push(`<${tag}${writeAttrs(attrsOf(n))}>`);
      if (isVoid(n)) return;
      this.inert(n, ops, at);
      ops.push(`</${tag}>`);
      return;
    }
    const state = tag === config.tagNames.state;
    // (the page's walker passes these by; a template's binds them: what a value would put there is no text)
    const passed = at.page && NO_BINDING.has(tag);
    const text = passed || state ? null : attrOf(n, attr);
    let specs = text === null ? [] : elementSpecs(this.engine, text, at.list, asElement(n), 0);
    if (tag === "template" && text !== null) refuse("a binding on a <template>");
    if (specs.length > 0 && NO_BINDING.has(tag)) refuse(`a binding on a <${tag}>`);
    const content = specs.some(setsContent);
    if (specs.some(isOuter)) {
      if (!at.page) raise(M.OuterInTemplate, [specs.find(isOuter)!.name]);
      // (the client replaces the element: ssr/ssr.ts ssrMark)
      specs = specs.filter((s) => !isOuter(s));
    }
    if (state && !hasAttr(n, "mount")) ops.push(SNAPSHOT);
    if (mine) {
      if (content) refuse(`a binding of the content of a <${tag}>`);
      this.drawn(n, mine, text, specs, ops, at);
      return;
    }
    if (at.live) refuse(`a <${tag}> in a <${this.lives[at.live.at].n.tagName}>`);

    let own: ParsedNode = at.page ? n : { ...n, attrs: n.attrs!.filter((a) => a.name !== attr) };
    const select = tag === "select" && isHtml(n) ? this.select(n, own, specs, at) : null;
    if (select) {
      ops.push(select);
      return;
    }
    const writes = specs.flatMap((s) => this.bind(n, s, specs) ?? []);
    const kids: Op[] = [];
    if (!isVoid(n)) {
      if (passed || content || tag === "noscript" || tag === "iframe" || tag === "template") {
        if (tag === "template" || passed) kids.push(writeChildren(n, at.page ? null : NO_TEXT));
        else this.inert(n, kids, at);
      } else if (writes.some((w) => w.held)) {
        if (this.mustache && /\{\{/.test(textOf(n))) refuse("a <textarea> with a bound value and a {{ }} in it");
        kids.push(writeChildren(n));
      } else this.children(n, kids, { ...at, select: at.select && tag === "optgroup", view: at.view }, !at.page && NO_TEXT.has(tag));
      // a page's {{ }} in an element of text alone: the client puts the template back (ssr/ssr.ts)
      if (at.page && this.mustache && TEXT_ONLY.has(tag) && !content && textOf(n).search(MUSTACHE) >= 0) {
        own = { ...n, attrs: [...n.attrs!, { name: RAW_ATTR, value: textOf(n).replace(MUSTACHE, (_m, e: string) => `{{ ${e.trim()} }}`) }] };
      }
    }
    const option = at.select && tag === "option";
    if (writes.length === 0 && !option) {
      ops.push(`<${tag}${writeAttrs(attrsOf(own))}>`, ...kids);
      if (!isVoid(n)) ops.push(`</${tag}>`);
      return;
    }
    // (only the content is bound: the tags are the same every time)
    if (!option && !isVoid(n) && specs.every((s) => s.kind === K_EVENT || (s.kind === K_PROP && isContent(s.name))) && writes.length === 1) {
      const el = new Drawn(own);
      ops.push(`<${tag}${writeAttrs(el.attrs)}>`, (c, row, out) => {
        this.apply(c, row, el, writes);
        if (el.content !== null) out.push(el.content);
        else run(kids, c, row, out);
        // (kept with the page: not what a render put in it)
        el.content = null;
      }, `</${tag}>`);
      return;
    }
    const disabled = hasAttr(n, "disabled");
    ops.push((c, row, out) => {
      const el = new Drawn(own);
      this.apply(c, row, el, writes);
      const marked = el.get("selected");
      if (option) el.set("selected", null);
      out.push(`<${tag}${writeAttrs(el.attrs)}`);
      const mark = option ? out.push("") - 1 : 0;
      out.push(">");
      if (isVoid(n)) return;
      const from = out.length;
      if (el.content !== null) out.push(el.content);
      else run(kids, c, row, out);
      if (option) {
        c.options.push({
          at: mark, attr: marked, first: !at.view,
          // (a page's select chose one before a binding disabled it; a row's options are bound before they are in it)
          disabled: at.view ? el.get("disabled") !== null : disabled,
          off: el.get("disabled") !== null,
          text: el.get("value") ?? plain(out.slice(from).join("")),
        });
      }
      out.push(`</${tag}>`);
    });
  }

  /** An element of a package: the package draws it (protocol/string-elements.ts). */
  private drawn(n: ParsedNode, { from, elements, reading }: Mine, text: string | null, specs: Spec[], ops: Op[], at: At): void {
    const tag = n.tagName!;
    if (at.live) {
      const make = at.live.parts[tag] ?? refuse(`a <${tag}> in a <${this.lives[at.live.at].n.tagName}>`);
      this.live(n, make, from, text, specs, ops, at);
      return;
    }
    const inside: At = { ...at, select: false, view: false, inside: true };
    let bound = specs.length === 0;
    const drawing: StringDrawing = {
      page: this.root,
      inPage: at.page,
      refuse,
      html: (html) => {
        ops.push(typeof html === "string" ? html : (c, _row, out) => void out.push(html(c.renders[from])));
      },
      contents: (parent) => this.children(parent, ops, inside),
      live: (x, make, { parts = {}, content } = {}) => {
        bound = true;
        this.live(x, make, from, text, specs, ops, inside, parts, content);
      },
      host: (x, { inputs, attributes, after }) => {
        bound = true;
        const writes = specs.flatMap((s) => {
          if (s.kind === K_PROP && Object.hasOwn(inputs, s.name)) {
            // (as the element's setter: null takes the attribute away; undefined, which is not written, leaves the page's)
            return this.bound(s, (el, v) => el.set(inputs[s.name], v === null ? null : String(v)));
          }
          if (![K_EVENT, K_ATTR, K_CLASS, K_STYLE].includes(s.kind)) refuse(`"${s.name}" of a <${tag}>`);
          if (s.kind === K_ATTR && at.page && !attributes.includes(s.name)) refuse(`a bound attribute "${s.name}" of a <${tag}>`);
          return this.bind(x, s, specs) ?? [];
        });
        const own: ParsedNode = at.page ? x : { ...x, attrs: x.attrs!.filter((a) => a.name !== bindAttr()) };
        const wired = at.page ? [] : specs.filter((s) => s.kind === K_PROP).map((s) => s.name);
        if (wired.length > 0) own.attrs!.push({ name: WIRED, value: wired.join(" ") });
        const kids: Op[] = [];
        this.children(x, kids, inside);
        ops.push((c, row, out) => {
          const el = new Drawn(own);
          this.apply(c, row, el, writes);
          const inner = (): string => {
            const html: string[] = [];
            run(kids, c, row, html);
            return html.join("");
          };
          const next = after({ get: (name) => el.get(name), attributes: el.attrs }, inner, c.renders[from]);
          out.push(`<${tag}${writeAttrs(el.attrs)}>`, next === null ? inner() : "", `</${tag}>`, next ?? "");
        });
      },
    };
    elements.draw(n, drawing, reading);
    if (!bound) refuse(`a binding on a <${tag}>`);
  }

  /** An element that runs: it is written once everything has settled. */
  private live(
    n: ParsedNode, make: StringElementMaker, from: number, text: string | null, specs: Spec[], ops: Op[], at: At,
    parts: Record<string, StringElementMaker> = {}, content?: () => void,
  ): void {
    const tag = n.tagName!;
    if (!at.page) refuse(`a <${tag}> in a for: / if: template`);
    for (const s of specs) {
      if (s.kind === K_ATTR || s.kind === K_CLASS) this.bind(n, s, specs);
      else if (![K_EVENT, K_COMMAND, K_EVTTOKEN, K_PROP, K_SPREAD].includes(s.kind)) refuse(`"${s.name}" of a <${tag}>`);
    }
    const within = at.live?.at ?? -1;
    const holds: (string | number)[] = [];
    const k = this.lives.push({ n, text, make, from, within, holds }) - 1;
    if (within >= 0) this.lives[within].holds.push(k);
    ops.push((c, _row, out) => {
      out.push(`<${tag}${writeAttrs(c.running[k].attributes.map(({ name, value }) => [name, value]))}>`);
    });
    if (content) content();
    else {
      for (const x of n.childNodes!) if (x.nodeName === "#text") holds.push(x.value!);
      this.children(n, ops, { ...at, live: { at: k, parts } });
    }
    ops.push(`</${tag}>`);
  }

  private apply(c: Context, row: StateRow | null, el: Drawn, writes: Bound[]): void {
    for (const w of writes) {
      try {
        const v = w.read(c, row);
        if (v !== w.initial || w.always) w.write(el, v);
      } catch (error) {
        if (error instanceof NeedsDom) throw error;
        c.engine.failAt(error, w.path, null, w.type);
      }
    }
    el.finish();
  }

  /**
   * A `<select>` something decides the options or the value of: its options are drawn first, then the one it selects is
   * marked (ssr/ssr.ts forms). null: nothing does, and it is an element like another.
   */
  private select(n: ParsedNode, own: ParsedNode, specs: Spec[], at: At): Op | null {
    const options = optionsOf(n);
    const chosen = specs.filter((s) => s.kind === K_PROP && (s.name === "value" || s.name === "selectedIndex"));
    const dynamic = (x: ParsedNode): boolean =>
      (x.attrs !== undefined && hasAttr(x, bindAttr())) || (x.nodeName === "option" && /\{\{|<!--/.test(writeChildren(x))) || (x.childNodes ?? []).some(dynamic);
    if (specs.some(setsContent)) {
      if (chosen.length > 0) refuse("a <select> whose content and value are both bound");
      return null;
    }
    if (chosen.length === 0 && !n.childNodes!.some(dynamic) && options.filter((o) => hasAttr(o, "selected")).length < 2) return null;
    if (specs.some((s) => (s.kind === K_PROP || s.kind === K_ATTR) && (s.name === "multiple" || s.name === "size"))) refuse("a bound multiple or size of a <select>");
    const multiple = hasAttr(n, "multiple");
    if (multiple && chosen.length > 0) refuse("the bound value of a <select multiple>");
    // in a row, the select gets its value before the texts and the values of its own options are there
    if (!at.page && chosen.length > 0 && options.some(dynamic)) refuse("a bound value of a <select> whose own <option>s are bound, in a for: / if: template");
    const writes = specs.filter((s) => !chosen.includes(s)).flatMap((s) => this.bind(n, s, specs) ?? []);
    const picks = chosen.map((s) => {
      if (s.init !== null && s.init !== "state") refuse(`#init=${s.init}`);
      return { index: s.name === "selectedIndex", read: this.reader(s.pattern!, s.filters), path: s.pattern!.path };
    });
    const kids: Op[] = [];
    this.children(n, kids, { ...at, select: true, view: false }, !at.page);
    const none = Number(attrOf(n, "size")) > 1;
    return (c, row, out) => {
      const el = new Drawn(own);
      this.apply(c, row, el, writes);
      out.push(`<select${writeAttrs(el.attrs)}>`);
      const outer = c.options;
      const all: Option[] = (c.options = []);
      run(kids, c, row, out);
      c.options = outer;
      out.push("</select>");
      const mark = (o: Option): void => {
        out[o.at] = writeAttrs([["selected", o.attr ?? ""]]);
      };
      if (multiple) {
        for (const o of all) if (o.attr !== null) mark(o);
        return;
      }
      const last = (f: (o: Option) => boolean): number => all.findLastIndex(f);
      // rows come after the options written in the select itself: what they mark is marked last, what is selected stays
      let i = last((o) => o.attr !== null && !o.first);
      if (i < 0) i = last((o) => o.attr !== null);
      if (i < 0 && !none) i = all.findIndex((o) => o.first && !o.disabled);
      if (i < 0 && !none) i = all.findIndex((o) => !o.disabled);
      for (const p of picks) {
        try {
          const v = p.read(c, row);
          if (v === undefined) continue;
          if (p.index) i = Number(v) in all ? Number(v) : -1;
          else if ((all[i]?.text ?? "") !== String(v)) i = all.findIndex((o) => o.text === String(v));
        } catch (error) {
          c.engine.failAt(error, p.path, null, "prop");
        }
      }
      if (i >= 0 && (all.some((o) => o.attr !== null) || i !== all.findIndex((o) => !o.off))) mark(all[i]);
    };
  }

  private bound(s: Spec, write: Write, always = false): Bound {
    if (s.init !== null && s.init !== "state") refuse(`#init=${s.init}`);
    return { read: this.reader(s.pattern!, s.filters), write, initial: s.initial, always, path: s.pattern!.path, type: TYPE_NAMES[s.kind], held: false };
  }

  /** How one binding writes to its element; null: it shows nothing in the HTML. */
  private bind(n: ParsedNode, s: Spec, specs: Spec[]): Bound | null {
    const tag = n.tagName!;
    const typed = tag === "input" && specs.some((x) => (x.kind === K_PROP || x.kind === K_ATTR) && x.name.toLowerCase() === "type");
    const bound = (write: Write, always = false): Bound => this.bound(s, write, always);
    switch (s.kind) {
      case K_EVENT:
      case K_COMMAND:
      case K_EVTTOKEN:
        return null;
      case K_HTML:
        return bound(this.html(n));
      case K_CLASS:
        return bound((el, v) => {
          if (v != null && typeof v !== "boolean") raise(M.ClassNeedsBoolean, [s.name, typeof v]);
          const cur = el.get("class");
          const names = new Set((cur ?? "").split(/\s+/).filter(Boolean));
          if (names.has(s.name) === (v === true)) return;
          if (v === true) names.add(s.name);
          else names.delete(s.name);
          el.set("class", [...names].join(" "));
        });
      case K_ATTR: {
        const name = isHtml(n) ? s.name.toLowerCase() : s.name;
        if (!ATTR_NAME.test(name)) refuse(`the attribute name "${s.name}"`);
        if (name.startsWith(bindAttr())) refuse(`a bound ${name}`);
        return bound((el, v) => el.set(name, v == null ? null : String(v)));
      }
      case K_STYLE: {
        const property = propertyOf(s.name);
        if (property === null || !/^[-\w]+$/.test(property)) return refuse(`"style.${s.name}:"`);
        if (declarations(attrOf(n, "style") ?? "") === null) refuse("a style attribute that does not read as declarations, with a bound style");
        return bound((el, v) => el.set("style", withStyle(el.get("style"), property, v)));
      }
      case K_RADIO:
      case K_CHECKBOX: {
        if (typed) refuse("a bound type of an <input> whose value or checkedness is bound");
        const own = (el: Drawn): unknown => pipe(s.inFilters, el.value);
        return bound(s.kind === K_RADIO
          ? (el, v) => (el.checked = v !== undefined && own(el) === v)
          : (el, v) => (el.checked = Array.isArray(v) && v.includes(own(el))), true);
      }
      case K_PROP: {
        // its class is not here: the binding waits for it in the browser, as on a server that defines state alone
        if (s.custom) return null;
        if (s.name === "innerHTML") return bound(this.html(n));
        if (isContent(s.name)) {
          return bound((el, v) => {
            const text = v == null ? "" : escapeText(String(v));
            el.content = s.name === "innerText" ? text.replace(/\r\n?|\n/g, "<br>") : text;
          });
        }
        if (tag === "textarea" && isHtml(n) && s.name === "value") return { ...bound(this.textarea(n)), held: true };
        const write = memberOf(n, s.name) ?? refuse(`the property "${s.name}" of <${tag}>`);
        if (typed && (s.name === "value" || s.name === "checked" || s.name === "valueAsNumber")) refuse("a bound type of an <input> whose value or checkedness is bound");
        return bound(s.name === "srcdoc" ? (el, v) => write(el, v == null ? v : trustHtml(v)) : write);
      }
      case K_SPREAD:
        // (as a property of a custom element, below)
        if (s.custom) return null;
      // falls through
      default:
        return refuse(`a binding of the kind "${TYPE_NAMES[s.kind]}"`);
    }
  }

  private html(n: ParsedNode): Write {
    // (its value is parsed on every render)
    const parse = this.parse;
    if (parse === null) return refuse("html: in a page read without an HTML parser");
    if (isPlain(n) || TEXT_ONLY.has(n.tagName!)) refuse(`the HTML of a <${n.tagName}>`);
    return (el, v) => {
      const html = String(trustHtml(v));
      // (text alone is parsed to itself, but where the parser takes text out)
      if (!/[<&\0\r]/.test(html) && !NO_TEXT.has(n.tagName!)) {
        el.content = escapeText(html);
        return;
      }
      const parsed = parse(n, html);
      // (the page's element would run there, once its HTML is in)
      const ran = this.mine.size > 0 && find(parsed, (x) => this.mine.has(x.tagName!));
      if (ran) throw new NeedsDom(`The page cannot be drawn without a DOM: the HTML a binding gives a <${n.tagName}> has a <${ran.tagName}>`);
      el.content = writeChildren(parsed);
    };
  }

  private textarea(n: ParsedNode): Write {
    const written = textOf(n);
    return (el, v) => {
      if (v === undefined) return;
      const text = v === null ? "" : String(v);
      // (a value with `{{` would be the client's markup there: left to the client — ssr/ssr.ts forms)
      if (text !== written && !text.includes("{{")) el.content = escapeText(text);
    };
  }
}

interface Bound {
  read: Read;
  write: Write;
  /** What the markup shows already: the value is not written when it is this one. */
  initial: unknown;
  always: boolean;
  path: string;
  type: string;
  /** A `<textarea>`'s value: its content is a value, not markup, until then. */
  held: boolean;
}

const separate: Op = (_c, _row, out) => {
  if (out[out.length - 1] !== "<!--wcs-e-->") out.push("<!--wcs-s-->");
};

const textOf = (n: ParsedNode): string => n.childNodes!.map((c) => c.value ?? "").join("");

/** The first element of the tree (templates' contents aside) that `is`. */
function find(n: ParsedNode, is: (n: ParsedNode) => boolean): ParsedNode | undefined {
  for (const c of n.childNodes ?? []) {
    const found = is(c) ? c : find(c, is);
    if (found) return found;
  }
  return undefined;
}

/** An option's text as the browser takes it for its value. */
const plain = (html: string): string =>
  html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, "\u00a0").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");

/** Where `<wcs-ssr>` goes, once the page is drawn. */
const SNAPSHOT: Op = (c, _row, out) => {
  out.push(`<${config.tagNames.ssr} version="${VERSION}"><script type="application/json">`, json(data(c.engine.target)), "</script>");
  out.push(c.templates, `</${config.tagNames.ssr}>`);
};

/** Reads the page (`root`: parse5's fragment, with its locations). */
export function compilePage(root: ParsedNode, parse: ParseContent | null, elements: readonly PageElements[], mustache: boolean): CompiledPage {
  const compiler = new Compiler(root, parse, elements, mustache);
  const ops = compiler.page();
  const { reasons, source, volumes, mounts, templates, lives } = compiler;
  return { reasons, source, volumes, mounts, mustache, ops: join(ops), templates: templates.join(""), lives };
}

/** Neighbouring strings as one. */
function join(ops: Op[]): Op[] {
  const out: Op[] = [];
  for (const op of ops) {
    const n = out.length - 1;
    if (typeof op === "string" && typeof out[n] === "string") out[n] = (out[n] as string) + op;
    else out.push(op);
  }
  return out;
}

/** Declarations a page may not have here: they change how the page is read or drawn, or run on what was drawn. */
const REFUSED = ["$features", "$renderedCallback"];

/** What the elements of a page are told of the request. */
export interface DrawOptions {
  /** The request's URL; without it, `base` is what a relative URL is read with. */
  url?: URL | null;
  base?: string | null;
  baseHref?: string | null;
  /** What each package's `prepare` gave for this request, in the order of `compilePage`'s elements. */
  requests?: readonly unknown[];
  /** What each of `CompiledPage.volumes` loaded. */
  volumes?: readonly VolumeState[];
  /** Waits for what the elements started; false: it is late, and the page is drawn without it. */
  wait?: (work: Promise<unknown>) => Promise<boolean>;
}

/** Rounds of work the elements start one after another (a request whose response gives the next its url): as the server's. */
const ROUNDS = 10;

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

/**
 * Draws the page from `state`, the object its `<wcs-state>` would load. As a page does on a server: `$connectedCallback`
 * runs and is waited for, and what the page's elements started then; `$watch` and `$stream` do not start, and a binding
 * that fails is reported and leaves what the page wrote.
 */
export async function drawPage(page: CompiledPage, state: Record<string, any>, options: DrawOptions = {}): Promise<string> {
  if (page.reasons.length > 0) throw new UnsupportedPageError(page.reasons);
  checkObject(state);
  const refused = REFUSED.filter((key) => state[key] !== undefined);
  // (one the caller did not find in the code: the page was read by the other)
  if ((state.$behavior?.enableMustache ?? true) !== page.mustache) refused.unshift("$behavior");
  if (refused.length > 0) {
    throw new UnsupportedPageError(refused.map((key) => ({ message: `the state's ${key}`, line: null, column: null })));
  }
  const engine = new Engine(state, new DirtyStrategy());
  hooks.element?.(engine, "mounting");
  const failures: Error[] = [];
  const { url = null, baseHref = null, requests = [], volumes = [], wait = (work) => work.then(() => true) } = options;
  const renders = requests.map((request): StringRender => ({ url, baseHref, request, refuse: (error) => void failures.push(error) }));
  const running: StringElement[] = [];
  const mounted = graft(engine, page.mounts, volumes);
  const settle = (): void => {
    // (each pass may write again: a list that fails, `$errorCallback`)
    for (let i = 0; i < 10 && engine.scheduled; i++) engine.drain();
    if (failures.length > 0) throw failures[0];
  };
  const draw = (): string => {
    const out: string[] = [];
    run(page.ops, { engine, templates: page.templates, patterns: [], options: [], running, renders }, null, out);
    return out.join("");
  };
  try {
    if (page.lives.length > 0) {
      place(page.lives, running, renders, options);
      for (const el of running) el.$connect();
      // (the state's bindings are made once it has loaded, later than its page is there)
      await null;
      page.lives.forEach(({ n, text }, k) => {
        if (text === null) return;
        for (const s of elementSpecs(engine, text, null, asElement(n), 0)) {
          try {
            attachSpec(engine, s, running[k] as unknown as Element, null, null);
          } catch (error) {
            failSpec(engine, error, s, running[k] as unknown as Element);
          }
        }
      });
      engine.report();
    }
    if (typeof engine.target.$connectedCallback === "function") {
      await engine.callHook("$connectedCallback");
      // (what it left to run right after: a DOM's render ends later than this too)
      await turn();
    }
    settle();
    for (let i = 0; i < ROUNDS; i++) {
      const work = [...running, ...mounted].map((el) => (el as { pendingPromise?: Promise<unknown> | null }).pendingPromise).filter((p) => p != null);
      if (work.length === 0 || !(await wait(Promise.allSettled(work)))) break;
      await turn();
      settle();
    }
    settle();
    const html = draw();
    if (engine.errors.length === 0) return html;
    engine.report();
    if (!engine.scheduled) return html;
    // `$errorCallback` wrote: the page shows it. What fails again was told
    settle();
    const again = draw();
    engine.errors.length = 0;
    return again;
  } finally {
    for (const el of running) el.$disconnect();
  }
}

const checkObject = (state: unknown): void => {
  if (state === null || typeof state !== "object" || Array.isArray(state)) raise(M.StateNotObject, [state]);
};

/** A volume's element, as scopes/volume.ts sees it. */
class VolumeElement {
  readonly isConnected = true;
  pendingPromise: Promise<void> | null = null;
  constructor(private readonly n: ParsedNode) {}
  getAttribute(name: string): string | null {
    return attrOf(this.n, name);
  }
  hasAttribute(name: string): boolean {
    return hasAttr(this.n, name);
  }
  /** (`:state(error)`: not in the HTML) */
  phase(): void {}
}

/** Grafts the page's volumes, in its order. As in a page, one that fails is reported, and the page is drawn without it. */
function graft(engine: Engine, mounts: ParsedNode[], states: readonly VolumeState[]): VolumeElement[] {
  // (what stands for the document: volumes find each other and their root by it)
  const root = {} as Node;
  const elements = mounts.map((n, i) => {
    const el = new VolumeElement(n);
    const claim = claimVolume(el as unknown as HTMLElement, root)!;
    const given = states[i];
    try {
      if ("error" in given) throw given.error;
      checkObject(given.state);
      void claim.start(given.state, el.phase);
    } catch (error) {
      const at = ["mount", "state", "src"].flatMap((name) => (hasAttr(n, name) ? [name, attrOf(n, name)] : []));
      report(error, `[@wcstack/state] ${message(M.InitFailed, [n.tagName, ...at])}`);
    }
    return el;
  });
  rootEngineCreated(engine, root);
  return elements;
}

/** Makes the page's elements that run, each where it is in the page. */
function place(lives: Live[], running: StringElement[], renders: StringRender[], { url, base, baseHref }: DrawOptions): void {
  const location = url ?? (base ? new URL(base) : null);
  const document = {
    baseURI: location === null ? "about:blank" : new URL(baseHref ?? "", location).href,
    defaultView: location && { location },
    querySelector: (tag: string) => running.find((el) => el.localName === tag) ?? null,
  };
  for (const { n, make, from, within } of lives) {
    const el = make(renders[from]);
    el.$place(n.tagName!, attrsOf(n), within < 0 ? null : running[within], document);
    running.push(el);
  }
  lives.forEach(({ holds }, k) => {
    running[k].childNodes = holds.map((x) => (typeof x === "string" ? x : running[x]));
  });
}
