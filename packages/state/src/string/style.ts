/**
 * The `style` attribute as text. A value is written as the state gives it, where a DOM writes it in its own form
 * (`url(a.png)` → `url("a.png")`) and drops one the property does not take: the browser that reads the attribute does
 * both. What would leave its declaration is not written, as a DOM's `setProperty` does not take it.
 */

/** Splits at the `at` characters outside quotes, brackets and comments; null when one of those is not closed. */
function split(text: string, at: string): string[] | null {
  const out: string[] = [];
  const open: string[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === '"' || c === "'") {
      for (i++; text[i] !== c; i++) {
        if (text[i] === "\\") i++;
        if (i >= text.length || text[i] === "\n") return null;
      }
    } else if (c === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
      if (i === 0) return null;
    } else if ("([{".includes(c)) open.push(")]}"["([{".indexOf(c)]);
    else if (")]}".includes(c)) {
      if (open.pop() !== c) return null;
    } else if (open.length === 0 && at.includes(c)) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  // (a backslash at the end would escape what follows the value)
  if (open.length > 0 || /(?:^|[^\\])(?:\\\\)*\\$/.test(text)) return null;
  out.push(text.slice(from));
  return out;
}

/** The declarations of a `style` attribute: `[property, value]`; null when it does not read as such. */
export function declarations(text: string): [string, string][] | null {
  const parts = split(text, ";");
  if (parts === null) return null;
  const out: [string, string][] = [];
  for (const p of parts) {
    const at = p.indexOf(":");
    if (at > 0) {
      const name = p.slice(0, at).trim();
      out.push([name.startsWith("--") ? name : name.toLowerCase(), p.slice(at + 1).trim()]);
    } else if (p.trim() !== "") return null;
  }
  return out;
}

/** The CSS property `style.<name>:` writes: as CSS writes it, or as the DOM does; null for one that is not a property. */
export function propertyOf(name: string): string | null {
  if (name.includes("-")) return name.startsWith("--") ? name : name.toLowerCase();
  if (name === "cssText") return null;
  if (name === "cssFloat") return "float";
  const css = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return /^(?:webkit|moz|ms)-/.test(css) ? `-${css}` : css;
}

/** The attribute after `property` is given `value`; null: the attribute goes. */
export function withStyle(style: string | null, property: string, value: unknown): string | null {
  const text = value == null ? "" : String(value).trim();
  if (text !== "" && split(text, ";!")?.length !== 1) return style;
  const own = declarations(style ?? "") ?? [];
  const at = own.findIndex(([name]) => name === property);
  if (text === "") {
    if (at < 0) return style;
    const rest = own.filter(([name]) => name !== property);
    return rest.length === 0 ? null : show(rest);
  }
  if (at < 0) own.push([property, text]);
  else own[at][1] = text;
  return show(own);
}

const show = (own: [string, string][]): string => own.map(([name, value]) => `${name}: ${value};`).join(" ");
