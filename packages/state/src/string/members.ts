/**
 * What a property written on an element does to its HTML. A DOM knows it from the element's class; here it is a
 * table, and a property that is not in it is refused by the caller, never passed over. The server's DOM is the measure
 * (`packages/server/__tests__/string.members.test.ts` writes each of these there and compares).
 */
import { fieldValue } from "../dom/view";
import { attrOf, attrsOf, isHtml, type Attrs, type ParsedNode } from "./markup";

/** The types whose `value` is the attribute (a button's, a checkbox's); of the others it is what the control holds. */
const ATTRIBUTE_VALUE = new Set(["hidden", "submit", "button", "reset", "image", "checkbox", "radio"]);

/** What a type takes as its value; the rest is not text (`text`, `search`, …: any line). */
const TAKES: Record<string, RegExp> = {
  number: /^-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i,
  range: /^-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i,
  color: /^#[\da-f]{6}$/i,
  date: /^\d{4,}-\d\d-\d\d$/,
  month: /^\d{4,}-\d\d$/,
  week: /^\d{4,}-W\d\d$/,
  time: /^\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/,
  "datetime-local": /^\d{4,}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?$/,
};

/** An element while its bindings are written, in their order: its attributes, and what a control holds beside them. */
export class Drawn {
  attrs: Attrs;
  /** The control's value, once something wrote it. */
  live: string | null = null;
  /** The control's checkedness, once something wrote it. */
  checked: boolean | null = null;
  /** The HTML of its content, once a binding gave it. */
  content: string | null = null;
  readonly tag: string;
  readonly type: string;

  constructor(readonly source: ParsedNode) {
    this.attrs = attrsOf(source);
    this.tag = source.tagName!;
    this.type = this.tag === "input" ? inputType(source) : "";
  }

  get(name: string): string | null {
    for (const a of this.attrs) if (a[0] === name) return a[1];
    return null;
  }

  /** null: the attribute goes. */
  set(name: string, value: string | null): void {
    const i = this.attrs.findIndex((a) => a[0] === name);
    if (value === null) {
      if (i >= 0) this.attrs.splice(i, 1);
    } else if (i >= 0) this.attrs[i][1] = value;
    else this.attrs.push([name, value]);
  }

  /** The control's `value`, as its property gives it. */
  get value(): string {
    return this.live ?? this.get("value") ?? (this.type === "checkbox" || this.type === "radio" ? "on" : "");
  }

  /** The control's state into its attributes (as ssr/ssr.ts `forms`); a password never goes into the HTML. */
  finish(): void {
    if (this.checked !== null && (this.type === "checkbox" || this.type === "radio")) {
      if (this.checked !== (this.get("checked") !== null)) this.set("checked", this.checked ? "" : null);
    }
    if (this.live !== null && this.type !== "password" && this.live !== (this.get("value") ?? "")) this.set("value", this.live);
  }
}

export function inputType(n: ParsedNode): string {
  const type = (attrOf(n, "type") ?? "text").toLowerCase();
  return type || "text";
}

/** Writes `v` to a member of the element. */
export type Write = (el: Drawn, v: unknown) => void;

/** A property that is an attribute's text: `n.title = v`. */
const text = (attr: string, initial = ""): Write => (el, v) => {
  if (v !== undefined && (el.get(attr) ?? initial) !== v) el.set(attr, String(v));
};
/** A property that is whether the attribute is there. */
const flag = (attr: string): Write => (el, v) => {
  if (v !== undefined && (el.get(attr) !== null) !== v) el.set(attr, v ? "" : null);
};
/** A property that is an attribute's number. A DOM throws on what is no number: the binding fails, as there. */
const number = (attr: string, initial: number, strict = false): Write => (el, v) => {
  const now = el.get(attr);
  if (v === undefined || (now === null ? initial : Number(now)) === v) return;
  const n = Number(v);
  if (strict && !Number.isFinite(n)) throw new TypeError(`"${attr}" takes a number, got ${String(v)}.`);
  el.set(attr, String(Number.isFinite(n) ? (strict ? n : Math.trunc(n)) : 0));
};

/** `prop` or `prop:attribute`, by tag ("*": every HTML element). */
const TEXTS: Record<string, string> = {
  "*": "title id className:class lang dir slot",
  a: "href target rel download hreflang type",
  area: "href target rel download alt",
  link: "href rel media type hreflang",
  img: "src alt srcset sizes useMap:usemap",
  input: "name placeholder min max step pattern accept autocomplete src alt",
  button: "name value",
  textarea: "name placeholder autocomplete",
  select: "name",
  option: "value",
  optgroup: "label",
  form: "target name autocomplete",
  fieldset: "name",
  label: "htmlFor:for",
  output: "htmlFor:for name",
  iframe: "src name width height allow",
  video: "src",
  audio: "src",
  source: "src type srcset sizes media",
  track: "src srclang label",
  embed: "src type width height",
  object: "data type name width height",
  time: "dateTime:datetime",
  data: "value",
  blockquote: "cite",
  q: "cite",
  td: "headers scope abbr",
  th: "headers scope abbr",
};
const FLAGS: Record<string, string> = {
  "*": "hidden inert",
  input: "disabled required readOnly:readonly multiple autofocus",
  button: "disabled",
  textarea: "disabled required readOnly:readonly autofocus",
  select: "disabled required autofocus",
  option: "disabled",
  optgroup: "disabled",
  fieldset: "disabled",
  details: "open",
  dialog: "open",
  video: "controls autoplay loop muted",
  audio: "controls autoplay loop muted",
  form: "noValidate:novalidate",
  ol: "reversed",
  track: "default",
  img: "isMap:ismap",
};
const NUMBERS: Record<string, string> = {
  td: "colSpan:colspan=1 rowSpan:rowspan=1",
  th: "colSpan:colspan=1 rowSpan:rowspan=1",
  ol: "start=1",
  li: "value=0",
  img: "width=0 height=0",
};
/** (its value is a real number, and what is none throws) */
const REALS: Record<string, string> = {
  progress: "value=0 max=1",
  meter: "value=0 min=0 max=1 low=0 high=1 optimum=0.5",
};
/** Properties that show nothing in the HTML, in a DOM either. */
const SILENT = new Set(["indeterminate", "scrollTop", "scrollLeft"]);

let table: Map<string, Write> | null = null;
/** How each property is written, by `tag.property` (made when it is first asked for). */
export function members(): Map<string, Write> {
  if (table !== null) return table;
  const members = (table = new Map<string, Write>());
  const fill = (names: Record<string, string>, make: (attr: string, initial: string) => Write): void => {
    for (const tag in names) {
      for (const item of names[tag].split(" ")) {
        const [, prop, attr = prop, initial = ""] = /^(\w+)(?::(\w+))?(?:=(.+))?$/.exec(item)!;
        members.set(`${tag}.${prop}`, make(attr, initial));
      }
    }
  };
  fill(TEXTS, (attr) => text(attr));
  fill(FLAGS, flag);
  fill(NUMBERS, (attr, initial) => number(attr, Number(initial)));
  fill(REALS, (attr, initial) => number(attr, Number(initial), true));
  members.set("input.type", text("type", "text"));
  members.set("button.type", text("type", "submit"));
  members.set("*.tabIndex", number("tabindex", -1));
  for (const tag of "a area input button textarea select iframe video audio object".split(" ")) members.set(`${tag}.tabIndex`, number("tabindex", 0));
  return members;
}

/** `value:` of a control that holds one beside its attribute. */
const heldValue: Write = (el, v) => {
  const now = el.value;
  // (as dom/view.ts applyTo: what the control shows already is not written again)
  if (v === undefined || now === v || now === String(v) || fieldValue({ type: el.type }, now) === v) return;
  if (ATTRIBUTE_VALUE.has(el.type)) {
    el.set("value", v === null ? "" : String(v));
    return;
  }
  const s = v === null ? "" : String(v).replace(/[\r\n]/g, "");
  const takes = TAKES[el.type];
  el.live = takes === undefined || takes.test(s) ? s : el.type === "color" ? "#000000" : el.type === "range" ? "50" : "";
};

const checked: Write = (el, v) => {
  if (v !== undefined) el.checked = !!v;
};

const valueAsNumber: Write = (el, v) => {
  if (v === undefined) return;
  if (el.type !== "number" && el.type !== "range") throw new TypeError(`"valueAsNumber" is not an ${el.type} input's.`);
  const n = Number(v);
  el.live = Number.isNaN(n) ? (el.type === "range" ? "50" : "") : String(n);
};

/** How `prop` of `n` is written; null when it is not known here. (Content, a `<select>`'s and a `<textarea>`'s value: page.ts.) */
export function memberOf(n: ParsedNode, prop: string): Write | null {
  if (!isHtml(n)) return null;
  const tag = n.tagName!;
  if (tag === "input") {
    if (prop === "checked") return checked;
    const type = inputType(n);
    // (a file's value is not the page's to write; a date's number is a time)
    if (prop === "value" && type !== "file") return heldValue;
    if (prop === "valueAsNumber" && !/^(?:date|month|week|time)/.test(type)) return valueAsNumber;
  }
  if (tag === "iframe" && prop === "srcdoc") return srcdoc;
  if (SILENT.has(prop)) return () => {};
  return members().get(`${tag}.${prop}`) ?? members().get(`*.${prop}`) ?? null;
}

/** (an HTML sink: page.ts passes the value through the policy) */
const srcdoc: Write = (el, v) => el.set("srcdoc", v == null ? null : String(v));
