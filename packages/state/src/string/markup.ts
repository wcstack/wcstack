/**
 * The parsed page, and its HTML again. The nodes are parse5's (its default tree): the caller parses, so that this
 * package depends on no parser. Only what is read here is declared.
 */
export interface Attribute {
  name: string;
  value: string;
  prefix?: string;
}

export interface ParsedNode {
  nodeName: string;
  tagName?: string;
  namespaceURI?: string;
  attrs?: Attribute[];
  childNodes?: ParsedNode[];
  parentNode?: ParsedNode | null;
  /** A `<template>`'s. */
  content?: ParsedNode;
  /** A text's. */
  value?: string;
  /** A comment's. */
  data?: string;
  sourceCodeLocation?: { startLine: number; startCol: number } | null;
}

export type Attrs = [name: string, value: string][];

const HTML = "http://www.w3.org/1999/xhtml";
export const isHtml = (n: ParsedNode): boolean => n.namespaceURI === HTML;

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));
export const isVoid = (n: ParsedNode): boolean => isHtml(n) && VOID.has(n.tagName!);

/** Elements whose text the HTML parser reads as it is: it is written as it is. */
const PLAIN = new Set("style script xmp iframe noembed noframes plaintext noscript".split(" "));
export const isPlain = (n: ParsedNode): boolean => isHtml(n) && PLAIN.has(n.tagName!);

export const escapeText = (s: string): string =>
  /[&<>\u00a0]/.test(s) ? s.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : s;
export const escapeAttr = (s: string): string =>
  /[&"\u00a0]/.test(s) ? s.replace(/&/g, "&amp;").replace(/\u00a0/g, "&nbsp;").replace(/"/g, "&quot;") : s;

export const attrOf = (n: ParsedNode, name: string): string | null => n.attrs!.find((a) => a.name === name)?.value ?? null;
export const hasAttr = (n: ParsedNode, name: string): boolean => n.attrs!.some((a) => a.name === name);

/** The attributes as they are written (`xlink:href`). */
export const attrsOf = (n: ParsedNode): Attrs =>
  n.attrs!.map((a) => [a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value]);

export const writeAttrs = (attrs: Attrs): string => {
  let s = "";
  for (const [name, value] of attrs) s += ` ${name}="${escapeAttr(value)}"`;
  return s;
};

export const isBlank = (n: ParsedNode): boolean => n.nodeName === "#text" && n.value!.trim() === "";

/** The children (a template's content: they are what it holds). */
export const childrenOf = (n: ParsedNode): ParsedNode[] => (n.content ?? n).childNodes!;

/** The options of a `<select>`, in order. */
export function optionsOf(select: ParsedNode, out: ParsedNode[] = []): ParsedNode[] {
  for (const n of select.childNodes!) {
    if (n.nodeName === "option") out.push(n);
    else if (n.childNodes) optionsOf(n, out);
  }
  return out;
}

/** Of the options a single select marks `selected`, all but the last: a parser selects that one, and the server writes it alone. */
function unselected(select: ParsedNode): ParsedNode[] {
  if (hasAttr(select, "multiple")) return [];
  return optionsOf(select).filter((o) => hasAttr(o, "selected")).slice(0, -1);
}

/**
 * The HTML of a node as it is written: no binding in it is read. `strip`: whether blank texts directly in `n`'s
 * parent never render (a template's content — dom/plan.ts stripInsignificantWhitespace); null outside a template.
 */
export function write(n: ParsedNode, noText: ReadonlySet<string> | null = null, strip = false, skip: ParsedNode[] = []): string {
  if (n.nodeName === "#text") {
    if (strip && isBlank(n)) return "";
    return isPlain(n.parentNode!) ? n.value! : escapeText(n.value!);
  }
  if (n.nodeName === "#comment") return `<!--${n.data}-->`;
  const own = skip.includes(n) ? attrsOf(n).filter(([name]) => name !== "selected") : attrsOf(n);
  const open = `<${n.tagName}${writeAttrs(own)}>`;
  return isVoid(n) ? open : `${open}${writeChildren(n, noText, n.nodeName === "select" ? unselected(n) : skip)}</${n.tagName}>`;
}

/** The HTML of what `n` holds. */
export function writeChildren(n: ParsedNode, noText: ReadonlySet<string> | null = null, skip: ParsedNode[] = []): string {
  // (a template's content is another tree: the whitespace in it is its own)
  if (n.content) noText = null;
  const strip = noText !== null && noText.has(n.tagName!);
  let s = "";
  for (const c of childrenOf(n)) s += write(c, noText, strip, skip);
  return s;
}
