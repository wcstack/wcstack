/**
 * DOM snapshot, shadow-piercing selector, and form-control inspection helpers for `createPageHost()`.
 */
import { showNode } from "./consoleTap.js";
import { formValueOf, internalValidity } from "./internals.js";
import { placeOf, textOf } from "./json.js";
import { copyAttributes } from "./page.js";
import type { InvalidControl } from "./host.js";

const messageOf = textOf;

/** Elements `snapshot()` leaves out of the body: they are the page's code, not what it shows. */
const NOT_SHOWN = "wcs-state, script";
/** Elements whose markup in `snapshot()` is what they hold now — a value typed, a box ticked, an option picked. */
const FORM_CONTROLS = "input, textarea, option";
/** Elements without an end tag in the HTML serialization. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** Attribute written in `snapshot()` output for bindings without `data-wcs` (row elements, text mustaches). */
const BOUND = "data-wcs-bound";
/** The checks of a form control's `ValidityState`, by name. */
const VALIDITY = [
  "valueMissing", "typeMismatch", "patternMismatch", "tooLong", "tooShort",
  "rangeUnderflow", "rangeOverflow", "stepMismatch", "badInput", "customError",
] as const;

/** The events of a user's that are heard outside the shadow root they come about in. */
export const COMPOSED = /^(?:(?:before)?input|key(?:down|up|press)|(?:dbl|aux)?click|contextmenu|wheel|(?:mouse|pointer|touch|drag|composition|clipboard)\w*|drop|copy|cut|paste|focus(?:in|out)?|blur)$/;

/** A binding the DevTools ledger reported: the property of a node it sets, the state path, and the rows of that path's `*`. */
export interface Bound {
  readonly node: Node;
  readonly prop: string;
  readonly path: string;
  readonly indexes: readonly number[];
}

interface Display {
  readonly attributes: Map<Element, Map<string, string | null>>;
  readonly texts: Map<Element, string>;
  readonly lists: Map<Node, string>;
  readonly roots: Set<Element>;
  readonly above: Set<Element>;
  readonly hide: boolean;
  readonly holder: Element;
}

/** A control that refused a submit, and why. (happy-dom's own message is the same for every check.) */
export function invalidControl(el: Element): InvalidControl {
  const own = internalValidity(el);
  const { validity, validationMessage } = own === undefined ? el as HTMLInputElement : { validity: own.validity as unknown as ValidityState, validationMessage: own.message };
  const failed = VALIDITY.filter((name) => validity[name]);
  return { element: showNode(el), validity: failed, ...(validity.customError ? { message: validationMessage } : {}) };
}

/** The tags of the custom elements on the page, and in the templates still on it. */
export function customTags(root: ParentNode, names = new Set<string>()): Set<string> {
  for (const el of root.querySelectorAll("*")) {
    if (el.localName.includes("-")) names.add(el.localName);
    if (el.localName === "template") customTags((el as HTMLTemplateElement).content, names);
  }
  return names;
}

/** The form control that keeps a click on the element from doing anything: itself, or one around it, disabled — or in a disabled `<fieldset>`. */
export function disabledAt(el: Element): Element | null {
  const control = el.closest("button, input, select, textarea");
  if (control === null) return null;
  if ((control as HTMLButtonElement).disabled) return control;
  for (let set = control.closest("fieldset"); set !== null; set = set.parentElement?.closest("fieldset") ?? null) {
    const legend = [...set.children].find((child) => child.localName === "legend");
    if (set.hasAttribute("disabled") && !legend?.contains(control)) return control;
  }
  return null;
}

/** The attributes of a tag as the page wrote them, put on the window's own element. */
export function giveAttributes(el: Element, attributes: string): void {
  const probe = document.createElement("template");
  probe.innerHTML = `<i ${attributes}></i>`;
  copyAttributes(probe.content.firstElementChild, el);
}

/** The selectors of a list: at each comma that is in no bracket and no quotes. */
const listed = (selector: string): string[] => selector.match(/(?:"[^"]*"|'[^']*'|\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|\((?:[^()]|\([^()]*\))*\)|[^,])+/g) ?? [selector];

/** The elements a selector matches; each `>>>` in it goes into the open shadow roots of those before it. */
export function elementsAt(selector: string): Element[] {
  try {
    if (!selector.includes(">>>")) return [...document.querySelectorAll(selector)];
    return [...new Set(listed(selector).flatMap((one) => {
      const [first, ...inside] = one.trim().split(/\s*>>>\s*/);
      return inside.reduce<Element[]>(
        (found, part) => found.flatMap(({ shadowRoot }) => (shadowRoot === null ? [] : [...shadowRoot.querySelectorAll(part)])),
        [...document.querySelectorAll(first)],
      );
    }))];
  } catch (error) {
    throw new Error(`"${selector}" is not a selector this host can run: ${messageOf(error)}`);
  }
}

/** Why nothing matches: an element in a shadow root is not found without the `>>>`. */
export function noneAt(selector: string): Error {
  const none = `No element on the page matches "${selector}".`;
  const parts = selector.split(/(?<=\S)\s+(?=\S)/);
  for (let i = parts.length - 1; i >= 0; i--) {
    const [outside, inside] = [parts.slice(0, i).join(" "), parts.slice(i).join(" ")];
    try {
      const host = elementsAt(outside === "" ? "*" : outside).find(({ shadowRoot }) => shadowRoot?.querySelector(inside) != null);
      if (host !== undefined) return new Error(`${none} One is in a shadow root: "${outside === "" ? host.localName : outside} >>> ${inside}".`);
    } catch {
      // (a part that is no selector by itself: "a > b")
    }
  }
  return new Error(none);
}

const escapeAttribute = (value: string): string => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** What `snapshot()` writes otherwise in the body: form controls' state, the bindings rows keep no trace of, and — `hide` — the page's code. */
function display(body: Element | ShadowRoot, bindings: Iterable<Bound>, hide: boolean): Display {
  const attributes = new Map<Element, Map<string, string | null>>();
  const texts = new Map<Element, string>();
  const roots = new Set<Element>();
  const set = (el: Element, name: string, value: string | null): void => {
    const changes = attributes.get(el) ?? new Map<string, string | null>();
    attributes.set(el, changes.set(name, value));
  };
  for (const el of body.querySelectorAll(FORM_CONTROLS)) {
    if (el.localName === "textarea") {
      const { value, defaultValue } = el as HTMLTextAreaElement;
      if (value !== defaultValue) texts.set(el, value);
    } else if (el.localName === "option") {
      const { selected } = el as HTMLOptionElement;
      if (selected !== el.hasAttribute("selected")) set(el, "selected", selected ? "" : null);
    } else {
      const { type, checked, value } = el as HTMLInputElement;
      if (type === "checkbox" || type === "radio") {
        if (checked !== el.hasAttribute("checked")) set(el, "checked", checked ? "" : null);
      } else if (value !== (el.getAttribute("value") ?? "")) {
        set(el, "value", value);
      }
    }
  }
  for (const el of body.querySelectorAll("*")) {
    if (!el.localName.includes("-")) continue;
    const value = formValueOf(el);
    if (value !== undefined && value !== el.getAttribute("value")) set(el, "value", value);
    if (el.shadowRoot !== null) roots.add(el);
  }
  const shows = new Map<Element, string[]>();
  const lists = new Map<Node, string>();
  for (const { node, prop, path, indexes } of bindings) {
    if (!body.contains(node)) continue;
    const where = placeOf(path, indexes);
    if (node.nodeType === 8) {
      if (prop === "for") lists.set(node, where);
      continue;
    }
    const text = node.nodeType === 3;
    const el = text ? node.parentElement : (node as Element);
    if (el === null || (!text && el.hasAttribute("data-wcs"))) continue;
    const line = `${text ? "text" : prop}: ${where}`;
    const lines = shows.get(el) ?? [];
    if (!lines.includes(line)) shows.set(el, [...lines, line]);
  }
  for (const [el, lines] of shows) set(el, BOUND, lines.join("; "));

  const above = new Set<Element>();
  const climb = (from: Element | null): void => {
    for (let el = from; el !== null && !above.has(el); el = el.parentElement) above.add(el);
  };
  for (const el of [...attributes.keys(), ...texts.keys()]) climb(el.parentElement);
  for (const comment of lists.keys()) climb(comment.parentElement);
  for (const el of roots) climb(el);
  const hideIn = (root: ParentNode, host: Element | null): void => {
    for (const el of root.querySelectorAll(NOT_SHOWN)) {
      climb(el.parentElement);
      climb(host);
    }
    for (const el of root.querySelectorAll("template")) hideIn(el.content, el);
  };
  if (hide) hideIn(body, null);
  return { attributes, texts, lists, roots, above, hide, holder: document.createElement("div") };
}

/** A node's markup as `display` says. No element is copied, so no constructor runs. */
function write(node: Node, shown: Display): string {
  if (node.nodeType !== 1) {
    const list = shown.lists.get(node);
    if (list !== undefined) return `<!--${(node as Comment).data}: ${list}-->`;
    shown.holder.replaceChildren(node.cloneNode(false));
    return shown.holder.innerHTML;
  }
  const el = node as Element;
  if (shown.hide && el.matches(NOT_SHOWN)) return "";
  const changes = shown.attributes.get(el);
  const text = shown.texts.get(el);
  const under = shown.above.has(el);
  if (changes === undefined && text === undefined && !under) return el.outerHTML;
  let attributes = "";
  for (const { name, value } of el.attributes) {
    const next = changes?.has(name) ? (changes.get(name) as string | null) : value;
    if (next !== null) attributes += ` ${name}="${escapeAttribute(next)}"`;
  }
  for (const [name, value] of changes ?? []) {
    if (value !== null && !el.hasAttribute(name)) attributes += ` ${name}="${escapeAttribute(value)}"`;
  }
  const tag = el.localName;
  if (VOID.has(tag)) return `<${tag}${attributes}>`;
  let inner: string;
  if (text !== undefined) {
    shown.holder.textContent = text;
    inner = shown.holder.innerHTML;
  } else {
    const { childNodes } = tag === "template" ? (el as HTMLTemplateElement).content : el;
    inner = under ? [...childNodes].map((child) => write(child, shown)).join("") : el.innerHTML;
  }
  if (shown.roots.has(el)) inner = `<!--shadow root: "${tag} >>>"-->${inner}`;
  return `<${tag}${attributes}>${inner}</${tag}>`;
}

/** Renders the page body or selector-matched elements with live form values and binding annotations. */
export function renderSnapshot(bindings: Iterable<Bound>, selector?: string): string {
  const { body } = document;
  if (selector === undefined) {
    const shown = display(body, bindings, true);
    return [...body.childNodes].map((node) => write(node, shown)).join("").trim();
  }
  const whole = /\s*>>>\s*$/.exec(selector);
  if (whole !== null) {
    const inside = elementsAt(selector.slice(0, whole.index)).flatMap(({ shadowRoot }) => shadowRoot ?? []);
    if (inside.length === 0) throw new Error(`No element that "${selector.slice(0, whole.index)}" matches has an open shadow root.`);
    return inside.map((root) => {
      const shown = display(root, [], true);
      return [...root.childNodes].filter((node) => (node as Element).localName !== "style").map((node) => write(node, shown)).join("").trim();
    }).join("\n");
  }
  const all = new Set(elementsAt(selector));
  if (all.size === 0) throw noneAt(selector);
  const found = [...all].filter((el) => {
    for (let at = el.parentElement; at !== null; at = at.parentElement) if (all.has(at)) return false;
    return true;
  });
  const shown = new Map<Node, Display>();
  return found.map((el) => {
    const root = el.getRootNode() instanceof ShadowRoot ? el.getRootNode() as ShadowRoot : body;
    if (!shown.has(root)) shown.set(root, display(root, bindings, false));
    return write(el, shown.get(root) as Display);
  }).join("\n");
}
