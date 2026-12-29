// Morphing: Turbo makes the page's elements like those the server sent. What a binding draws is not in what the server
// sent, so it is left alone, and the server's data goes to the state as data.
import { NEW, drawsIn, release } from "./bindings.js";
import { merge, writeChanges } from "./merge.js";
import { current, parse, seedsOf, withState } from "./state.js";

/** The elements a morph has just made, empty: everything they get is new. */
const made = new WeakSet<Element>();

/** Attributes a property is shown by under another name. */
const ATTRIBUTES: Record<string, string> = {
  classname: "class", htmlfor: "for", checkbox: "checked", radio: "checked", valueasnumber: "value", valueasdate: "value",
};

/** The attributes the bindings of `text` write; `all` where that cannot be told (a spread). */
function written(text: string): { all: boolean; content: boolean; names: Set<string> } {
  const names = new Set<string>();
  let all = false;
  let content = false;
  for (const part of text.split(";")) {
    const name = part.slice(0, part.indexOf(":")).split(/[#|]/)[0].trim();
    if (/^(textContent|innerHTML|innerText|html)$/.test(name)) content = true;
    if (name.startsWith("...")) all = true;
    const [first, second] = name.split(".");
    names.add(first === "attr" ? second : ATTRIBUTES[first.toLowerCase()] ?? first.toLowerCase());
  }
  return { all, content, names };
}

/** `turbo:before-morph-element`: prevented where the element, or what is in it, is the state's. */
export function beforeElement(event: Event): void {
  const el = event.target as Element;
  const next = (event as CustomEvent<{ newElement?: Element }>).detail.newElement;
  // the state's elements live as long as the page: a volume or a root taken out would not come back
  if (/^wcs-(state|ssr)$/.test(el.localName)) return event.preventDefault();
  if (!next) return release(el);
  if (!el.hasAttributes() && !el.hasChildNodes()) return void made.add(el);
  if (drawsIn(next) || written(el.getAttribute("data-wcs") ?? "").content) event.preventDefault();
}

/** `turbo:before-morph-attribute`: prevented where a binding writes the attribute. */
export function beforeAttribute(event: Event): void {
  const el = event.target as Element;
  if (made.has(el)) return;
  const name = (event as CustomEvent<{ attributeName: string }>).detail.attributeName;
  const { all, names } = written(el.getAttribute("data-wcs") ?? "");
  if (name === NEW || all || names.has(name)) event.preventDefault();
}

/** The data of the page the server sent again, merged into the state: `before` is the page it sent before. */
export function mergeSeeds(before: ParentNode | null, next: ParentNode): void {
  const base = new Map((before ? seedsOf(before) : []).map((seed) => [seed.path, parse(seed.text)]));
  for (const { path, text } of seedsOf(next)) {
    const now = current(path);
    const value = parse(text);
    if (now === undefined || value === undefined) continue;
    withState("writable", (state) => writeChanges(path, now, merge(base.get(path), now, value), (p, v) => { state[p] = v; }));
  }
}
