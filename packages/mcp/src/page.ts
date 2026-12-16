/**
 * A page file → the markup of its head and of its body, and what its scripts load.
 *
 * A page on disk is a whole document — a doctype, a `<head>` with the CDN one-liners, a `<body>` — and
 * its two parts are read one after the other (src/scripts.ts). They are cut out of the text, not parsed
 * and written back: happy-dom's parser moves a `<template>` written in a table out of it, and
 * `setInnerHTML()` (`@wcstack/server`), which takes the text, keeps it there.
 */

/** A tag's attributes, as text: a `>` may stand in a quoted value. */
const ATTRIBUTES = /(?:"[^"]*"|'[^']*'|[^'">])*/.source;

/** What comes before the body: the `<html>` and `<body>` tags — and what may only name them, a comment or a script. */
const TAGS = new RegExp(
  `<!--[\\s\\S]*?(?:-->|$)|<(script|style|title|textarea|template|noscript)(?=[\\s>/])${ATTRIBUTES}>[\\s\\S]*?(?:</\\1\\s*>|$)|<(html|body)(?=[\\s>/])(${ATTRIBUTES})>`,
  "gi",
);

/** What belongs to the head when the document leaves the `<body>` tag out: it ends at the first thing that does not. */
const LEADING = new RegExp(
  `\\s+|<!doctype[^>]*>|<!--[\\s\\S]*?-->|</?(?:html|head)(?=[\\s>/])${ATTRIBUTES}>|<(title|style|script|noscript|template)(?=[\\s>/])${ATTRIBUTES}>[\\s\\S]*?</\\1\\s*>|<(?:meta|link|base)(?=[\\s>/])${ATTRIBUTES}>`,
  "iy",
);

interface Parts {
  /** The text before the body. */
  readonly head: string;
  /** The markup inside the body. */
  readonly body: string;
  /** The attributes of the two tags, as written. */
  readonly htmlAttributes: string;
  readonly bodyAttributes: string;
}

/** Where the head ends: at the first thing that a head does not hold. `isWhole`: the text is a document, not a fragment. */
function headEnd(text: string, isWhole: boolean): number {
  let end = 0;
  let inHead = isWhole;
  LEADING.lastIndex = 0;
  for (let match = LEADING.exec(text); match !== null; match = LEADING.exec(text)) {
    if (/^<head/i.test(match[0])) inHead = true;
    // (one a fragment begins with is the fragment's)
    else if (match[1]?.toLowerCase() === "template" && !inHead) break;
    end = LEADING.lastIndex;
  }
  return end;
}

function partsOf(text: string): Parts {
  let htmlAttributes = "";
  for (const match of text.matchAll(TAGS)) {
    const tag = match[2]?.toLowerCase();
    if (tag === "html") htmlAttributes = match[3];
    if (tag !== "body") continue;
    // A parser begins the body at the first thing that is none of the head's, wherever the tag is …
    const before = text.slice(0, match.index);
    const head = headEnd(before, true);
    const early = before.slice(head).replace(/<\/?(?:html|head)(?:\s[^>]*)?>/gi, "");
    // … and puts what comes after it into it too.
    const rest = text.slice(match.index + match[0].length);
    const end = [...rest.matchAll(/<\/body\s*>/gi)].at(-1);
    const body = end === undefined ? rest : rest.slice(0, end.index) + rest.slice(end.index + end[0].length);
    return { head: before.slice(0, head), body: early + body.replace(/<\/html\s*>\s*$/i, ""), htmlAttributes, bodyAttributes: match[3] };
  }
  const end = headEnd(text, /<head[\s>]/i.test(text.slice(0, 1000)));
  return { head: text.slice(0, end), body: text.slice(end), htmlAttributes, bodyAttributes: "" };
}

/**
 * The markup of the document's body: what is inside its `<body>`, what stands after it, and what stands
 * in its head and is none of a head's. Of a file without a `<body>` tag (a fragment, or a document that
 * leaves the tag out, as HTML allows), all but what a browser takes for the head's.
 */
export function bodyOf(text: string): string {
  return partsOf(text).body;
}

/** What the host takes from the document's head. */
export interface Head {
  /** `<base href>`: what the page's URLs are relative to, and where a router's routes begin. */
  readonly base: string | null;
  /** What is inside it, for happy-dom's parser: without a `<noscript>`, and the title's `<` escaped. */
  readonly markup: string;
  /** The attributes of `<html>` and `<body>`, as written. */
  readonly htmlAttributes: string;
  readonly bodyAttributes: string;
}

/** The tags around a head's markup — and what may only hold one as text. */
const AROUND = new RegExp(
  `<!--[\\s\\S]*?(?:-->|$)|(<(script|style|title|template|noscript)(?=[\\s>/])${ATTRIBUTES}>)([\\s\\S]*?)(?:</\\2\\s*>|$)|(<!doctype[^>]*>|</?(?:html|head)(?=[\\s>/])${ATTRIBUTES}>)`,
  "gi",
);

/** The document's head: its markup, and the `<base href>` in it. */
export function headOf(text: string): Head {
  const { htmlAttributes, bodyAttributes, ...parts } = partsOf(text);
  const head = parts.head.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const base = /<base\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(head);
  return {
    base: base === null ? null : base[1] ?? base[2] ?? base[3],
    markup: parts.head.replace(AROUND, (all: string, tag: string | undefined, name: string | undefined, text: string, around: string | undefined) => {
      if (around !== undefined) return "";
      // (text to a browser's parser, and markup to happy-dom's; the other is for a browser that runs no script)
      if (/^title$/i.test(name ?? "")) return `${tag}${text.replace(/</g, "&lt;")}</title>`;
      return /^noscript$/i.test(name ?? "") ? "" : all;
    }).trim(),
    htmlAttributes,
    bodyAttributes,
  };
}

/** `wcstack/auto`, the bundle: state, router, fetch, storage and autoloader in one script. */
const BUNDLE = /(?:^|[^@\w-])wcstack(?:@[\w.-]+)?\/auto\b/;
const BUNDLED = new Set(["@wcstack/state", "@wcstack/router", "@wcstack/fetch", "@wcstack/storage"]);

/**
 * Of `packages`, whose elements no script that ran here defined, the ones the page does not name either —
 * for a page some of whose scripts could not run. One that does not name `@wcstack/state` (or the bundle)
 * gets its packages in a way its text does not show (a bundler's entry), and is not judged.
 */
export function notLoaded(text: string, packages: readonly string[]): string[] {
  const code = text.replace(/<!--[\s\S]*?-->/g, "");
  const names = (name: string): boolean => new RegExp(`${name}(?![\\w-])`).test(code) || (BUNDLED.has(name) && BUNDLE.test(code));
  return names("@wcstack/state") ? packages.filter((name) => !names(name)) : [];
}

/** What a `<script>` is. */
export type ScriptKind = "classic" | "module" | /** Nothing to run: data, an import map, one for old browsers, an empty one. */ "none";

const JAVASCRIPT = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:jscript|livescript|javascript1\.[0-5]))?$/i;

export function scriptKind(script: Element): ScriptKind {
  const type = script.getAttribute("type") ?? script.getAttribute("language")?.replace(/^(?=.)/, "text/") ?? "";
  // (" module " is none, and " text/javascript " is one)
  const isModule = /^module$/i.test(type);
  if (!isModule && (!JAVASCRIPT.test(type.trim()) || script.hasAttribute("nomodule"))) return "none";
  if (!script.hasAttribute("src") && (script.textContent ?? "") === "") return "none";
  return isModule ? "module" : "classic";
}

/** A script in an answer: its address, or how its code begins. */
export function scriptName(script: Element): string {
  return script.getAttribute("src") ?? `inline: ${(script.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)}`;
}

/** Elements whose text is no markup, and what may hold their tags as a text: a comment, the attributes of any other tag. */
const TEXT = new RegExp(`<!--[\\s\\S]*?(?:-->|$)|(<(script|style|textarea|title|noscript)(?=[\\s>/])${ATTRIBUTES}>)([\\s\\S]*?)(</\\2\\s*>|$)|<[a-z]${ATTRIBUTES}>`, "gi");

/** Gives an element the attributes of another. (A parser takes names that `setAttribute()` does not: those are left out.) */
export function copyAttributes(from: Element | null | undefined, to: Element): void {
  for (const { name, value } of from?.attributes ?? []) {
    try {
      to.setAttribute(name, value);
    } catch {
      // "<script" — of a tag that was never closed
    }
  }
}

/** The comment that stands where a script or a style sheet was. */
const CUT = /^wcs-cut:(\d+)$/;

/**
 * A markup without its scripts and style sheets, for happy-dom's parser: it takes a `<` in one for a
 * tag's when no space follows (`i<3`), and puts a script between a table's rows out as text. A comment
 * stands for each; `putBack()` makes them of it.
 */
export function withoutTexts(markup: string): { readonly markup: string; readonly cut: readonly { readonly tag: string; readonly name: string; readonly text: string }[] } {
  const cut: { tag: string; name: string; text: string }[] = [];
  return {
    cut,
    markup: markup.replace(TEXT, (all: string, tag: string | undefined, name: string | undefined, text: string, end: string) => {
      if (tag === undefined) return all;
      // (a text to a browser that runs scripts)
      if (/^noscript$/i.test(name as string)) return `${tag}${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}${end}`;
      // (its character references are read, so this one is the same; a first line that is empty is none)
      if (/^t/i.test(name as string)) return `${tag}${text.replace(/^\r?\n/, "").replace(/</g, "&lt;")}${end}`;
      cut.push({ tag, name: (name as string).toLowerCase(), text });
      return `<!--wcs-cut:${cut.length - 1}-->`;
    }),
  };
}

/** Puts the scripts and style sheets back where they were in what was read of the markup. `onScript` hears of those outside a template. */
export function putBack(root: ParentNode & Node, { cut }: ReturnType<typeof withoutTexts>, onScript: (script: Element) => void, inTemplate = false): void {
  const { ownerDocument } = root as { ownerDocument: Document };
  for (const node of [...root.childNodes]) {
    if (node.nodeType === 8) {
      const found = CUT.exec((node as Comment).data);
      const one = found === null ? undefined : cut[Number(found[1])];
      if (one === undefined) continue;
      // (its attributes as the parser reads them)
      const holder = ownerDocument.createElement("template");
      holder.innerHTML = one.tag.replace(/^<\w+/, "<i").replace(/\/?>$/, "></i>");
      const element = ownerDocument.createElement(one.name);
      copyAttributes(holder.content.firstElementChild, element);
      element.textContent = one.text;
      if (one.name === "script" && !inTemplate) onScript(element);
      root.replaceChild(element, node);
    } else if (node.nodeType === 1) {
      const isTemplate = (node as Element).localName === "template";
      putBack(isTemplate ? (node as HTMLTemplateElement).content : node as Element, { cut, markup: "" }, onScript, inTemplate || isTemplate);
    }
  }
}

/** (Each part begins where no other can: one way to read a text, however long.) */
const ONLY_IMPORTS = /^(?:[\s;]|\/\/[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/|import\s*["'][^"']*["'])*$/;

/** What a module does nothing but import for its effect, or `null` for one that does more. */
export function onlyImports(code: string): string[] | null {
  return ONLY_IMPORTS.test(code) ? [...code.matchAll(/\bimport\s*["']([^"']*)["']/g)].map(([, name]) => name) : null;
}
