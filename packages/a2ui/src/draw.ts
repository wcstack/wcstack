// A2UI components -> markup with data-wcs in it, and the getters and methods that markup names. Everything the agent
// wrote goes into the markup through esc(), and into the state as data: none of it is read as a binding or as code.
import { A2uiError, invalid } from "./errors.js";
import { FUNCTIONS, str, toBool } from "./functions.js";
import { parseFormat } from "./format.js";
import { esc, markdown } from "./markdown.js";
import { DATA, toPath } from "./paths.js";
import { childrenOf, isDynamic, isObject, specOf, type IComponent, type ISpec, type Json } from "./specs.js";

/** The state as a getter sees it: a path in, the value out (a `*` is the row being drawn). */
type State = Record<string, any>;
type Read = (state: State) => unknown;

export interface IDrawHost {
  readonly catalogId: string | undefined;
  readonly lang: string;
  act(action: Json): void;
  /** Something failed while drawing or acting: reported, and the rest goes on. */
  report(error: A2uiError): void;
  /** What was reported, by component: a component that is not replaced is not reported again. */
  readonly reported: Map<string, Set<string>>;
}

export interface IDrawing {
  /** The getters and methods, for the state. */
  readonly defs: Record<string, unknown>;
  /** Every path that is read. Screens come before their data: one that is not there yet is no mistake to warn of. */
  readonly paths: ReadonlySet<string>;
  /** The components in place (not in a list's template), by id, each with the id its own list repeats. */
  readonly inPlace: ReadonlyMap<string, string | undefined>;
  /** The markup of one of them. */
  markup(id: string): string;
}

/** More than a screen can use; what it stops is a small message that would draw without end. */
const MAX_COMPONENTS = 5000;
let groups = 0;
const URL_ALLOWED = /^(?:https?:|data:image\/|blob:|\/|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;
const ICONS: Record<string, string> = { play: "play_arrow", rewind: "fast_rewind", favoriteOff: "favorite_border", starOff: "star_border" };
const iconName = (v: unknown): string => ICONS[str(v)] ?? str(v).replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const urlOf = (v: unknown): string | undefined => (URL_ALLOWED.test(str(v)) ? str(v) : undefined);

/**
 * The components in place, each with the id its own list repeats. One may be in several places, not inside itself; what
 * is drawn is counted, so a few components that each name the next one twice do not become millions.
 */
export function arrange(map: ReadonlyMap<string, IComponent>, catalogId: string | undefined, root = "root"): Map<string, string | undefined> {
  const inPlace = new Map<string, string | undefined>(), around = new Set<string>();
  let count = 0;
  const walk = (id: string, still: boolean): void => {
    const c = map.get(id);
    if (!c) return;   // (it may come later)
    if (around.has(id)) invalid("/components", `The component "${id}" is inside itself.`);
    if (++count > MAX_COMPONENTS) invalid("/components", `A surface can draw ${MAX_COMPONENTS} components.`);
    around.add(id);
    const kids = childrenOf(c, specOf(c, catalogId, "/components"));
    if (still) inPlace.set(id, kids.repeated);
    for (const k of kids.inPlace) walk(k, still);
    if (kids.repeated !== undefined) walk(kids.repeated, false);
    around.delete(id);
  };
  walk(root, true);
  return inPlace;
}

export function draw(map: ReadonlyMap<string, IComponent>, host: IDrawHost): IDrawing {
  const defs: Record<string, unknown> = Object.create(null), paths = new Set<string>();
  const at = (pointer: string, scope: string): string => { const path = toPath(pointer, scope); paths.add(path); return path; };
  // names are made from the component's place in the map: a component drawn again gets the names it had
  let prefix = "", n = 0;
  const places = new Map([...map.keys()].map((id, i) => [id, i]));
  const report = (e: unknown, id: string): void => {
    const error = e instanceof A2uiError ? e : new A2uiError("EXPRESSION_ERROR", "", (e as Error).message);
    const said = host.reported.get(id) ?? new Set();
    host.reported.set(id, said);
    if (!said.has(error.message)) { said.add(error.message); host.report(new A2uiError(error.code, error.path, `${id}: ${error.message}`)); }
  };

  // ---- values ---------------------------------------------------------------------------------------------------
  const read = (v: unknown, scope: string, acting = false): Read => {
    if (Array.isArray(v)) { const all = v.map((x) => read(x, scope, acting)); return (s) => all.map((f) => f(s)); }
    if (!isObject(v)) return () => v;
    if ("@path" in v) { const path = at(v["@path"], scope); return (s) => s[path]; }
    if ("@call" in v) {
      const name: string = v["@call"], args: Json = v.args ?? {};
      if (name === "@index") {
        const depth = scope.split("*").length - 1;
        if (!depth) return invalid("", "@index is only for a list's template.");
        return (s) => s[`$${depth}`] + (args.offset ?? 0);
      }
      if (name === "formatString" && typeof args.value === "string") {
        const all = parseFormat(args.value).map((x) => read(x, scope, acting));
        return (s) => all.map((f) => str(f(s))).join("");
      }
      const f = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : invalid("", `There is no function "${name}".`);
      if (f.onAction && !acting) invalid("", `"${name}" runs only from an action.`);
      const all = Object.entries(args).map(([k, x]) => [k, read(x, scope, acting)] as const);
      return (s) => f.run(Object.fromEntries(all.map(([k, g]) => [k, g(s)])), host.lang);
    }
    // ("@@name" is a key that begins with "@")
    const all = Object.entries(v).map(([k, x]) => [k.startsWith("@@") ? k.slice(1) : k, read(x, scope, acting)] as const);
    return (s) => Object.fromEntries(all.map(([k, f]) => [k, f(s)]));
  };

  type Ctx = { readonly c: IComponent; readonly scope: string; readonly spec: ISpec };
  const computed = ({ c, scope }: Ctx, f: Read): string => {
    const path = `${scope === DATA ? "" : `${scope}.`}c_${prefix}${n++}`;
    Object.defineProperty(defs, path, {
      enumerable: true, configurable: true,
      get(this: State) { try { return f(this); } catch (e) { report(e, c.id); return ""; } },
    });
    return path;
  };
  /** What the user entered. An agent need not have made the objects it goes into. */
  const put = (s: State, path: string, v: unknown): void => {
    const keys = path.split(".");
    for (let i = 2; i < keys.length; i++) {
      const above = keys.slice(0, i).join(".");
      if (s[above] == null) { s[above] = keys.slice(i).reduceRight((of, k) => ({ [k]: of }), v); return; }
    }
    s[path] = v;
  };
  /** What a native field holds: a value that was taken away empties it (the state leaves a field as it is then). */
  const held = (x: Ctx, path: string, empty: unknown): string => {
    const name = computed(x, (s) => s[path] ?? empty);
    Object.defineProperty(defs, name, { set(this: State, v: unknown) { put(this, path, v); } });
    return name;
  };
  const method = ({ c }: Ctx, f: (state: State, event: Event) => void): string => {
    const name = `m_${prefix}${n++}`;
    defs[name] = function (this: State, event: Event) { try { f(this, event); } catch (e) { report(e, c.id); } };
    return name;
  };
  const pathOf = (x: Ctx, v: Json): string => ("@path" in v ? at(v["@path"], x.scope) : computed(x, read(v, x.scope)));

  // ---- markup ---------------------------------------------------------------------------------------------------
  type Tag = { attrs: string[]; binds: string[] };
  const tag = (...attrs: string[]): Tag => ({ attrs, binds: [] });
  /** One property: as an attribute where it is written out, bound where it is read. */
  const set = (t: Tag, x: Ctx, v: unknown, bind: string, attr = bind): void => {
    if (v === undefined) return;
    if (isDynamic(v)) t.binds.push(`${bind}: ${pathOf(x, v)}`);
    else t.attrs.push(`${attr}="${esc(v)}"`);
  };
  const html = (name: string, { attrs, binds }: Tag, inner?: string): string =>
    `<${name}${attrs.map((a) => ` ${a}`).join("")}${binds.length ? ` data-wcs="${esc(binds.join("; "))}"` : ""}>${inner === undefined ? "" : `${inner}</${name}>`}`;
  /** The element that stands for the component: what names it to the page's CSS, and to assistive technology. */
  const own = (x: Ctx, name: string, t: Tag, inner?: string): string => {
    const a = x.c["@accessibility"];
    t.attrs.push(`part="${esc(x.c.component)}"`);
    if (a) {
      set(t, x, a.label, "attr.aria-label", "aria-label");
      set(t, x, a.description, "attr.aria-description", "aria-description");
      if (a.hidden !== undefined) { if (isDynamic(a.hidden)) { const f = read(a.hidden, x.scope); t.binds.push(`attr.aria-hidden: ${computed(x, (s) => String(toBool(f(s))))}`); } else if (a.hidden) t.attrs.push('aria-hidden="true"'); }
      if (a.live) t.attrs.push(`aria-live="${a.live}"`);
    }
    return html(name, t, inner);
  };
  const text = (x: Ctx, v: unknown, name = "span"): string => {
    if (v === undefined) return "";
    const t = tag();
    if (!isDynamic(v)) return html(name, t, esc(v));
    t.binds.push(`textContent: ${pathOf(x, v)}`);
    return html(name, t, "");
  };
  const url = (t: Tag, x: Ctx, v: unknown, attr: string): void => {
    if (v === undefined) return;
    if (isDynamic(v)) { const f = read(v, x.scope); t.binds.push(`attr.${attr}: ${computed(x, (s) => urlOf(f(s)) ?? null)}`); return; }
    const u = urlOf(v);
    if (u !== undefined) t.attrs.push(`${attr}="${esc(u)}"`);
  };

  /** What `@checks` say is wrong, as a path to text ("" where nothing is). */
  const checks = (x: Ctx): string | undefined => {
    const rules = ((x.c["@checks"] ?? []) as Json[]).map((r) => ({ f: read(r.condition, x.scope), message: r.message as string | undefined, bound: "@path" in Object(r.condition) }));
    if (!rules.length) return undefined;
    return computed(x, (s) => rules.map(({ f, message, bound }) => {
      let v: unknown;
      try { v = f(s); } catch (e) { report(e, x.c.id); }   // a check that cannot be made is not passed
      if (toBool(v)) return "";
      const said = isObject(v) ? v.message : undefined;
      return str((bound ? said ?? message : message ?? said) ?? "Invalid");
    }).filter(Boolean).join("\n"));
  };
  const said = (x: Ctx, wrong: string | undefined): string => (wrong ? html("small", { attrs: ['class="wrong"', 'part="error"', 'role="status"'], binds: [`textContent: ${wrong}`] }, "") : "");
  const input = (x: Ctx, v: unknown): string | undefined => {
    if (!isObject(v) || !("@path" in v)) return undefined;
    return at(v["@path"], x.scope);
  };
  /** A field with its label. */
  const field = (x: Ctx, name: string, t: Tag, more = ""): string => {
    const wrong = checks(x);
    if (wrong) t.binds.push(`attr.aria-invalid: ${computed(x, (s) => String(s[wrong] !== ""))}`);
    return html("label", tag('class="field"'), text(x, x.c.label) + own(x, name, t, name === "input" ? undefined : "") + more + said(x, wrong));
  };
  const setValue = (t: Tag, x: Ctx, prop: string, empty: unknown): void => {
    const path = input(x, x.c.value);
    if (path) t.binds.push(`${prop}: ${held(x, path, empty)}`);
    else set(t, x, x.c.value, prop, "value");
  };

  const act = (x: Ctx, action: Json): string => {
    if (action.functionCall) { const f = read(action.functionCall, x.scope, true); return method(x, (s) => { f(s); }); }
    const { name, context = {}, userMessage, metadata } = action.event;
    const ctx = read(context, x.scope), message = userMessage === undefined ? undefined : read(userMessage, x.scope);
    return method(x, (s) => host.act({
      name, sourceComponentId: x.c.id, timestamp: new Date().toISOString(),
      // (a copy: what is sent does not change with the surface)
      context: JSON.parse(JSON.stringify(ctx(s))),
      ...(message && { userMessage: str(message(s)) }), ...(x.c["@catalogId"] && { catalogId: x.c["@catalogId"] }), ...(metadata && { metadata }),
    }));
  };

  const kids = (x: Ctx): string => {
    const list = x.c.children;
    if (Array.isArray(list)) return list.map((id) => component(id, x.scope)).join("");
    const path = at(list.path, x.scope);
    return `<template data-wcs="for: ${path}">${component(list.componentId, `${path}.*`)}</template>`;
  };
  const box = (x: Ctx, kind: string): string => own(x, "div", tag(`class="${kind} j-${x.c.justify ?? "start"} a-${x.c.align ?? "stretch"}"`), kids(x));
  const option = (x: Ctx, o: Json, name: string | undefined, path: string | undefined): string => {
    const t = tag(`type="${name ? "radio" : "checkbox"}"`, `value="${esc(o.value)}"`);
    if (name?.startsWith("attr")) t.binds.push(name);
    else if (name) t.attrs.push(`name="${name}"`);
    if (path && !name) t.binds.push(`checkbox: ${held(x, path, [])}`);
    else if (path) t.binds.push(`checked#ro: ${computed(x, (s) => [s[path]].flat().includes(o.value))}`, `onchange: ${method(x, (s) => { put(s, path, [o.value]); })}`);
    else if (Array.isArray(x.c.value) && x.c.value.includes(o.value)) t.attrs.push("checked");
    return html("label", tag('class="option"'), html("input", t) + text(x, o.label));
  };

  const DRAW: Record<string, (x: Ctx) => string> = {
    Text(x) {
      const { c, scope } = x, t = tag();
      if (c.variant === "caption") return own(x, "small", t, text(x, c.text));
      t.attrs.push('class="text"');
      if (!isDynamic(c.text)) return own(x, "div", t, markdown(c.text));
      const f = read(c.text, scope);
      t.binds.push(`innerHTML: ${computed(x, (s) => markdown(str(f(s))))}`);
      return own(x, "div", t, "");
    },
    Image(x) {
      const t = tag(`class="fit-${x.c.fit ?? "fill"} ${x.c.variant ?? "mediumFeature"}"`);
      url(t, x, x.c.url, "src");
      set(t, x, x.c.description ?? "", "attr.alt", "alt");
      return own(x, "img", t);
    },
    Video(x) { const t = tag("controls"); url(t, x, x.c.url, "src"); url(t, x, x.c.posterUrl, "poster"); return own(x, "video", t, ""); },
    AudioPlayer(x) { const t = tag("controls"); url(t, x, x.c.url, "src"); return html("figure", tag(), text(x, x.c.description, "figcaption") + own(x, "audio", t, "")); },
    Icon(x) {
      const { name } = x.c;
      if (isObject(name) && "svgPath" in name) {
        const t = tag('fill="currentColor"');
        set(t, x, name.svgPath, "attr.d", "d");
        return own(x, "span", tag('class="icon"', 'aria-hidden="true"'), `<svg viewBox="0 0 24 24" width="24" height="24">${html("path", t, "")}</svg>`);
      }
      const t = tag('class="icon"', 'aria-hidden="true"');
      if (!isDynamic(name)) return own(x, "span", t, esc(iconName(name)));
      const f = read(name, x.scope);
      t.binds.push(`textContent: ${computed(x, (s) => iconName(f(s)))}`);
      return own(x, "span", t, "");
    },
    Divider: (x) => own(x, "hr", tag(...(x.c.axis === "vertical" ? ['class="vertical"', 'aria-orientation="vertical"'] : []))),
    Row: (x) => box(x, "row"),
    Column: (x) => box(x, "column"),
    List: (x) => box(x, x.c.direction === "horizontal" ? "row list" : "column list"),
    Card: (x) => own(x, "article", tag(), component(x.c.child, x.scope)),
    Button(x) {
      const t = tag('type="button"', `class="${x.c.variant ?? "default"}"`), wrong = checks(x);
      t.binds.push(`onclick: ${act(x, x.c.action)}`);
      if (wrong) t.binds.push(`disabled: ${wrong}|boolean`, `title: ${wrong}`);
      return own(x, "button", t, component(x.c.child, x.scope));
    },
    TextField(x) {
      const long = x.c.variant === "longText";
      const t = tag(...(long ? [] : [`type="${{ number: "number", obscured: "password" }[x.c.variant as string] ?? "text"}"`]));
      set(t, x, x.c.placeholder, "attr.placeholder", "placeholder");
      setValue(t, x, "value", "");
      return field(x, long ? "textarea" : "input", t);
    },
    DateTimeInput(x) {
      const { c } = x, type = c.enableDate === c.enableTime ? "datetime-local" : c.enableTime ? "time" : "date";
      // what the control can show of an ISO 8601 value
      const shown = (v: unknown): string => (type === "time" ? /\d\d:\d\d/.exec(str(v))?.[0] ?? "" : str(v).slice(0, type === "date" ? 10 : 16));
      const t = tag(`type="${type}"`), path = input(x, c.value), f = read(c.value, x.scope);
      set(t, x, c.min, "attr.min", "min");
      set(t, x, c.max, "attr.max", "max");
      t.binds.push(`value#ro: ${computed(x, (s) => shown(f(s)))}`);
      if (path) t.binds.push(`onchange: ${method(x, (s, e) => { const { value } = e.target as HTMLInputElement; put(s, path, value.length === 16 ? `${value}:00` : value); })}`);
      return field(x, "input", t);
    },
    Slider(x) {
      const { min = 0, max, steps } = x.c, t = tag('type="range"', `min="${min}"`, `max="${max}"`, `step="${steps > 0 ? (max - min) / steps : "any"}"`);
      const path = input(x, x.c.value);
      setValue(t, x, "valueAsNumber", min);
      return field(x, "input", t, path ? `<output data-wcs="textContent: ${path}"></output>` : "");
    },
    CheckBox(x) {
      const t = tag('type="checkbox"'), path = input(x, x.c.value), wrong = checks(x);
      if (path) t.binds.push(`checked: ${held(x, path, false)}`);
      else if (isDynamic(x.c.value)) { const f = read(x.c.value, x.scope); t.binds.push(`checked#ro: ${computed(x, (s) => toBool(f(s)))}`); }
      else if (x.c.value) t.attrs.push("checked");
      return html("label", tag('class="option"'), own(x, "input", t) + text(x, x.c.label) + said(x, wrong));
    },
    ChoicePicker(x) {
      const { c } = x, many = c.variant === "multipleSelection", path = input(x, c.value), wrong = checks(x), rows = x.scope.split("*").length - 1;
      // One group for each place and each row: with a shared name, a choice in one row would undo the one in another.
      // (Left: one picker twice in the same row is one group.)
      const row = `c_${prefix}`, name = many ? undefined
        : rows ? `attr.name: ${computed(x, (s) => row + Array.from({ length: rows }, (_, i) => s[`$${i + 1}`]).join("_"))}` : `r${groups++}`;
      return own(x, "fieldset", tag(`class="${c.displayStyle ?? "checkbox"}"`),
        text(x, c.label, "legend") + (c.options as Json[]).map((o) => option(x, o, name, path)).join("") + said(x, wrong));
    },
    Tabs(x) {
      const pick = method(x, (_s, e) => {
        const button = e.currentTarget as HTMLElement, at = [...button.parentElement!.children].indexOf(button);
        for (const b of button.parentElement!.children) b.setAttribute("aria-selected", String(b === button));
        [...button.parentElement!.parentElement!.children].slice(1).forEach((panel, i) => { (panel as HTMLElement).hidden = i !== at; });
      });
      const tabs = x.c.tabs as Json[];
      return own(x, "div", tag(), `<div role="tablist">${tabs.map((t, i) => html("button", { attrs: ['type="button"', 'role="tab"', `aria-selected="${i === 0}"`], binds: [`onclick: ${pick}`] }, text(x, t.title))).join("")}</div>`
        + tabs.map((t, i) => `<div role="tabpanel"${i ? " hidden" : ""}>${component(t.child, x.scope)}</div>`).join(""));
    },
    Modal(x) {
      const open = method(x, (_s, e) => ((e.currentTarget as Element).nextElementSibling as HTMLDialogElement).showModal());
      return own(x, "div", tag(), `<div data-wcs="onclick: ${open}">${component(x.c.trigger, x.scope)}</div><dialog closedby="any" part="dialog"><form method="dialog"><button aria-label="Close">×</button></form>${component(x.c.content, x.scope)}</dialog>`);
    },
  };

  /** An app's own element: its inputs are bound (two ways where the agent names a path), its events are actions. */
  const element = (x: Ctx): string => {
    const { tag: name, inputs: names, events } = x.spec.element!, t = tag();
    for (const k of names) {
      const v = x.c[k];
      const path = input(x, v);
      if (v !== undefined) t.binds.push(`${k}: ${path ? held(x, path, undefined) : computed(x, read(v, x.scope))}`);
    }
    for (const [k, event] of Object.entries(events)) if (x.c[k]) t.binds.push(`on${event}: ${act(x, x.c[k])}`);
    return own(x, name, t, "");
  };

  function component(id: string, scope: string): string {
    const c = map.get(id);
    const mark = scope === DATA ? ` data-id="${esc(id)}"` : "";   // (in place: what surface.ts finds it by)
    // where one that has not come yet will be
    if (!c) return `<i hidden${mark}></i>`;
    const before = [prefix, n] as const;
    prefix = `${places.get(id)}_`;
    n = 0;
    try {
      const spec = specOf(c, host.catalogId, "");
      const made = (spec.element ? element : DRAW[c.component])({ c, scope, spec });
      return made.replace(/^<[\w-]+/, (t) => `${t}${mark}${!spec.element && c.weight !== undefined ? ` style="flex:${c.weight}"` : ""}`);
    } catch (e) {
      report(e, id);
      return `<i hidden${mark}></i>`;
    } finally {
      [prefix, n] = before;
    }
  }

  const inPlace = arrange(map, host.catalogId);
  // (drawn once in full here: it is what fills `defs` and `paths`)
  const all = component("root", DATA);
  return { defs, paths, inPlace, markup: (id) => (id === "root" ? all : component(id, DATA)) };
}
