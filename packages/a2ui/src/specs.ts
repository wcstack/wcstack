// What a component of a catalog takes, in a form small enough to ship: the Basic Catalog's components, and the ones
// made from an app's own elements (catalog.ts). __tests__/specs.test.ts compares it with the published catalog.
import { A2uiError, invalid } from "./errors.js";
import { FUNCTIONS } from "./functions.js";
import { segments } from "./paths.js";

export type Kind =
  | "string" | "number" | "boolean" | "strings"      // a literal, {"@path"} or {"@call"}
  | "count" | "flag"                                  // a literal only: a number, a boolean
  | "value"                                           // anything, or {"@path"} / {"@call"}
  | "child" | "children" | "tabs" | "action" | "options" | "icon"
  | readonly string[];                                // one of these words

export interface ISpec {
  readonly props: Readonly<Record<string, Kind>>;
  readonly required: readonly string[];
  /** Takes `@checks`. */
  readonly checks?: boolean;
  /** An app's own element: its tag, which of the props are its inputs, and the event behind each action. */
  readonly element?: { readonly tag: string; readonly inputs: readonly string[]; readonly events: Readonly<Record<string, string>> };
}

export type Json = Record<string, any>;
/** One component as the agent wrote it. */
export interface IComponent extends Json { id: string; component: string }

export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

const spec = (required: string, props: Record<string, Kind>, checks = false): ISpec => ({ required: required.split(" "), props: { ...props, weight: "count" }, checks });
const align = ["start", "center", "end", "stretch"];
const justify = ["start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch"];

export const BASIC: Readonly<Record<string, ISpec>> = {
  Text: spec("text", { text: "string", variant: ["caption", "body"] }),
  Image: spec("url", { url: "string", description: "string", fit: ["contain", "cover", "fill", "none", "scaleDown"], variant: ["icon", "avatar", "smallFeature", "mediumFeature", "largeFeature", "header"] }),
  Icon: spec("name", { name: "icon" }),
  Video: spec("url", { url: "string", posterUrl: "string" }),
  AudioPlayer: spec("url", { url: "string", description: "string" }),
  Row: spec("children", { children: "children", justify, align }),
  Column: spec("children", { children: "children", justify, align }),
  List: spec("children", { children: "children", direction: ["vertical", "horizontal"], align }),
  Card: spec("child", { child: "child" }),
  Tabs: spec("tabs", { tabs: "tabs" }),
  Modal: spec("trigger content", { trigger: "child", content: "child" }),
  Divider: { ...spec("", { axis: ["horizontal", "vertical"] }), required: [] },
  Button: spec("child action", { child: "child", variant: ["default", "primary", "borderless"], action: "action" }, true),
  TextField: spec("label value", { label: "string", value: "string", placeholder: "string", variant: ["longText", "number", "shortText", "obscured"] }, true),
  CheckBox: spec("label value", { label: "string", value: "boolean" }, true),
  ChoicePicker: spec("options value", { label: "string", variant: ["multipleSelection", "mutuallyExclusive"], options: "options", value: "strings", displayStyle: ["checkbox", "chips"], filterable: "flag" }, true),
  Slider: spec("max value", { label: "string", min: "count", max: "count", value: "number", steps: "count" }, true),
  DateTimeInput: spec("value", { value: "string", enableDate: "flag", enableTime: "flag", min: "string", max: "string", label: "string" }, true),
};

/** catalogId -> its components. One for the page: a catalog defined through one entry of this package is known to the others. */
const KEY = Symbol.for("wcstack.a2ui.catalogs");
type Catalogs = Map<string, Readonly<Record<string, ISpec>>>;
export const CATALOGS: Catalogs = ((globalThis as { [KEY]?: Catalogs })[KEY] ??= new Map());
CATALOGS.set(BASIC_CATALOG_ID, BASIC);

export const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);
/** Whether `v` is read from somewhere else than itself. */
export const isDynamic = (v: unknown): v is Json => isObject(v) && ("@path" in v || "@call" in v);
const ID = /^[\p{XID_Start}_][\p{XID_Continue}]*$/u;

/** The spec of `c`'s component, by its own `@catalogId` or the surface's. */
export function specOf(c: IComponent, catalogId: string | undefined, at: string): ISpec {
  const id = c["@catalogId"] ?? catalogId;
  if (id === undefined) throw new A2uiError("CATALOG_NOT_FOUND", at, `"${c.id}" names no catalog, and the surface has no catalogId.`);
  const catalog = CATALOGS.get(id);
  if (!catalog) throw new A2uiError("CATALOG_NOT_FOUND", at, `The catalog "${id}" is not known here.`);
  return Object.hasOwn(catalog, c.component) ? catalog[c.component] : invalid(`${at}/component`, `The catalog has no component "${c.component}".`);
}

const keysIn = (v: unknown, at: string, required: readonly string[], allowed: readonly string[]): Json => {
  if (!isObject(v)) return invalid(at, "Expected an object.");
  for (const k of required) if (v[k] === undefined) invalid(`${at}/${k}`, `"${k}" is required.`);
  for (const k of Object.keys(v)) if (!allowed.includes(k)) invalid(`${at}/${k}`, `"${k}" is not known here.`);
  return v;
};
const list = (v: unknown, at: string): unknown[] => (Array.isArray(v) ? v : invalid(at, "Expected a list."));
const id = (v: unknown, at: string): void => { if (typeof v !== "string" || !ID.test(v)) invalid(at, "Expected a component's id: letters, digits and underscores, not starting with a digit."); };
const is = (type: string, v: unknown, at: string): void => { if (typeof v !== type) invalid(at, `Expected a ${type}.`); };

/** Any value: its paths and calls are ones that can be drawn. */
function value(v: unknown, at: string): void {
  if (Array.isArray(v)) { v.forEach((x, i) => value(x, `${at}/${i}`)); return; }
  if (!isObject(v)) return;
  if ("@path" in v) {
    keysIn(v, at, [], ["@path"]);
    is("string", v["@path"], `${at}/@path`);
    segments(v["@path"], `${at}/@path`);
  } else if ("@call" in v) {
    const name = v["@call"];
    keysIn(v, at, [], ["@call", "args", "catalogId"]);
    if (name === "@index") { keysIn(v.args ?? {}, `${at}/args`, [], ["offset"]); return; }
    if (typeof name !== "string" || !Object.hasOwn(FUNCTIONS, name)) invalid(`${at}/@call`, `There is no function "${name}".`);
    const names = FUNCTIONS[name].args;
    const args = keysIn(v.args ?? {}, `${at}/args`, names.filter((n) => n.endsWith("!")).map((n) => n.slice(0, -1)), names.map((n) => n.replace("!", "")));
    if (args.values !== undefined) list(args.values, `${at}/args/values`);
    for (const [k, x] of Object.entries(args)) value(x, `${at}/args/${k}`);
  } else for (const [k, x] of Object.entries(v)) value(x, `${at}/${k}`);
}

const dynamic = (v: unknown, at: string, literal: (v: unknown, at: string) => void): void => (isDynamic(v) ? value(v, at) : literal(v, at));
const strings = (v: unknown, at: string): void => list(v, at).forEach((x, i) => is("string", x, `${at}/${i}`));

const KINDS: Record<Exclude<Kind, readonly string[]>, (v: unknown, at: string) => void> = {
  string: (v, at) => dynamic(v, at, is.bind(null, "string")),
  number: (v, at) => dynamic(v, at, is.bind(null, "number")),
  boolean: (v, at) => dynamic(v, at, is.bind(null, "boolean")),
  strings: (v, at) => dynamic(v, at, strings),
  count: is.bind(null, "number"), flag: is.bind(null, "boolean"),
  value,
  child: id,
  children(v, at) {
    if (Array.isArray(v)) { v.forEach((x, i) => id(x, `${at}/${i}`)); return; }
    const t = keysIn(v, at, ["componentId", "path"], ["componentId", "path"]);
    id(t.componentId, `${at}/componentId`);
    is("string", t.path, `${at}/path`);
    segments(t.path, `${at}/path`);
  },
  tabs(v, at) {
    if (!list(v, at).length) invalid(at, "Expected at least one tab.");
    (v as unknown[]).forEach((x, i) => {
      const t = keysIn(x, `${at}/${i}`, ["title", "child"], ["title", "child"]);
      KINDS.string(t.title, `${at}/${i}/title`);
      id(t.child, `${at}/${i}/child`);
    });
  },
  options: (v, at) => list(v, at).forEach((x, i) => {
    const o = keysIn(x, `${at}/${i}`, ["label", "value"], ["label", "value"]);
    KINDS.string(o.label, `${at}/${i}/label`);
    is("string", o.value, `${at}/${i}/value`);
  }),
  icon(v, at) {
    if (!isObject(v) || isDynamic(v)) { KINDS.string(v, at); return; }
    KINDS.string(keysIn(v, at, ["svgPath"], ["svgPath"]).svgPath, `${at}/svgPath`);
  },
  action(v, at) {
    const a = keysIn(v, at, [], ["event", "functionCall"]);
    if (a.functionCall !== undefined) {
      if (a.event !== undefined || !isObject(a.functionCall) || !("@call" in a.functionCall)) invalid(at, 'Expected either "event" or "functionCall", a call.');
      value(a.functionCall, `${at}/functionCall`);
      return;
    }
    const e = keysIn(a.event, `${at}/event`, ["name"], ["name", "userMessage", "context", "metadata"]);
    is("string", e.name, `${at}/event/name`);
    if (e.userMessage !== undefined) KINDS.string(e.userMessage, `${at}/event/userMessage`);
    if (e.context !== undefined) { keysIn(e.context, `${at}/event/context`, [], Object.keys(Object(e.context))); value(e.context, `${at}/event/context`); }
  },
};

const COMMON = ["id", "component", "@catalogId", "@accessibility", "@metadata"];

/** Throws the first thing wrong with `c`; `at` is where it is in the message. */
export function checkComponent(c: unknown, catalogId: string | undefined, at: string): asserts c is IComponent {
  if (!isObject(c)) return invalid(at, "Expected a component.");
  id(c.id, `${at}/id`);
  is("string", c.component, `${at}/component`);
  const s = specOf(c as IComponent, catalogId, at);
  keysIn(c, at, s.required, [...COMMON, ...(s.checks ? ["@checks"] : []), ...Object.keys(s.props)]);
  for (const [k, kind] of Object.entries(s.props)) {
    const v = c[k];
    if (v === undefined) continue;
    if (typeof kind === "string") KINDS[kind](v, `${at}/${k}`);
    else if (!kind.includes(v)) invalid(`${at}/${k}`, `Expected one of: ${kind.join(", ")}.`);
  }
  const rules = c["@checks"] === undefined ? [] : list(c["@checks"], `${at}/@checks`);
  rules.forEach((r, i) => {
    const rule = keysIn(r, `${at}/@checks/${i}`, ["condition"], ["condition", "message"]);
    KINDS.boolean(rule.condition, `${at}/@checks/${i}/condition`);
    if (rule.message !== undefined) is("string", rule.message, `${at}/@checks/${i}/message`);
  });
  const a = c["@accessibility"] === undefined ? {} : keysIn(c["@accessibility"], `${at}/@accessibility`, [], ["label", "description", "live", "hidden"]);
  for (const k of ["label", "description"]) if (a[k] !== undefined) KINDS.string(a[k], `${at}/@accessibility/${k}`);
  if (a.hidden !== undefined) KINDS.boolean(a.hidden, `${at}/@accessibility/hidden`);
  if (a.live !== undefined && !["off", "polite", "assertive"].includes(a.live)) invalid(`${at}/@accessibility/live`, "Expected one of: off, polite, assertive.");
}

/** The ids `c` draws inside itself: in place, and the one its list repeats. */
export function childrenOf(c: IComponent, s: ISpec): { inPlace: string[]; repeated?: string } {
  const inPlace: string[] = [];
  let repeated: string | undefined;
  for (const [k, kind] of Object.entries(s.props)) {
    const v = c[k];
    if (kind === "child") inPlace.push(v);
    else if (kind === "tabs") inPlace.push(...v.map((t: Json) => t.child));
    else if (kind === "children" && Array.isArray(v)) inPlace.push(...v);
    else if (kind === "children") repeated = v.componentId;
  }
  return { inPlace, repeated };
}
