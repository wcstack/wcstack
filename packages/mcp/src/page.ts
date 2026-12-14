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

function partsOf(text: string): Parts {
  let htmlAttributes = "";
  for (const match of text.matchAll(TAGS)) {
    const tag = match[2]?.toLowerCase();
    if (tag === "html") htmlAttributes = match[3];
    if (tag !== "body") continue;
    const start = match.index + match[0].length;
    const end = [...text.slice(start).matchAll(/<\/body\s*>/gi)].at(-1)?.index;
    return { head: text.slice(0, match.index), body: text.slice(start, end === undefined ? undefined : start + end), htmlAttributes, bodyAttributes: match[3] };
  }
  let end = 0;
  let inHead = false;
  LEADING.lastIndex = 0;
  for (let match = LEADING.exec(text); match !== null; match = LEADING.exec(text)) {
    if (/^<\/?head/i.test(match[0])) inHead = match[0][1] !== "/";
    // (one a fragment begins with is the fragment's)
    else if (match[1]?.toLowerCase() === "template" && !inHead) break;
    end = LEADING.lastIndex;
  }
  return { head: text.slice(0, end), body: text.slice(end), htmlAttributes, bodyAttributes: "" };
}

/**
 * The markup inside the document's `<body>`; to the end of the text when its `</body>` is missing. Of a
 * file without a `<body>` tag (a fragment, or a document that leaves the tag out, as HTML allows), all
 * but what a browser takes for the head's.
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
  /** The `imports` of its `<script type="importmap">`s. */
  readonly imports: Readonly<Record<string, string>>;
  /** The attributes of `<html>` and `<body>`, as written. */
  readonly htmlAttributes: string;
  readonly bodyAttributes: string;
}

/** The import maps of the document, later ones adding to the first. One that is not JSON gives nothing, as in a browser. */
function importsOf(text: string): Record<string, string> {
  const imports: Record<string, string> = {};
  for (const [, json] of text.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<script\b[^>]*\btype\s*=\s*["']?importmap\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      const map = JSON.parse(json) as { imports?: Record<string, unknown> } | null;
      for (const [name, url] of Object.entries(map?.imports ?? {})) {
        if (typeof url === "string" && !Object.hasOwn(imports, name)) imports[name] = url;
      }
    } catch {
      // the modules that need it fail, and say the name
    }
  }
  return imports;
}

/** The tags around a head's markup — and what may only hold one as text. */
const AROUND = new RegExp(
  `<!--[\\s\\S]*?(?:-->|$)|(<(script|style|title|template|noscript)(?=[\\s>/])${ATTRIBUTES}>)([\\s\\S]*?)(?:</\\2\\s*>|$)|(<!doctype[^>]*>|</?(?:html|head)(?=[\\s>/])${ATTRIBUTES}>)`,
  "gi",
);

/** The document's head: its markup, the `<base href>` in it, and the import maps of the page. */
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
    imports: importsOf(text),
    htmlAttributes,
    bodyAttributes,
  };
}

/** `wcstack/auto`, the bundle: state, router, fetch, storage and autoloader in one script. */
const BUNDLE = /(?:^|[^@\w-])wcstack(?:@[\w.-]+)?\/auto\b/;
const BUNDLED = new Set(["@wcstack/state", "@wcstack/router", "@wcstack/fetch", "@wcstack/storage"]);

/**
 * Of `packages`, the ones the page uses but does not load: in a browser their elements would stay
 * undefined and do nothing, while the host defines them. Only a page that names `@wcstack/state` (or the
 * bundle) is judged — another gets its packages in a way its text does not show (a bundler's entry).
 */
export function notLoaded(text: string, packages: readonly string[]): string[] {
  const code = text.replace(/<!--[\s\S]*?-->/g, "");
  const names = (name: string): boolean => new RegExp(`${name}(?![\\w-])`).test(code) || (BUNDLED.has(name) && BUNDLE.test(code));
  return names("@wcstack/state") ? packages.filter((name) => !names(name)) : [];
}

/** What a `<script>` is. */
export type ScriptKind = "classic" | "module" | /** Nothing to run: data, an import map, one for old browsers, an empty one. */ "none";

const JAVASCRIPT = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script)?$/i;

export function scriptKind(script: Element): ScriptKind {
  const type = (script.getAttribute("type") ?? script.getAttribute("language")?.replace(/^(?=.)/, "text/") ?? "").trim();
  const isModule = /^module$/i.test(type);
  if (!isModule && (!JAVASCRIPT.test(type) || script.hasAttribute("nomodule"))) return "none";
  if (!script.hasAttribute("src") && (script.textContent ?? "") === "") return "none";
  return isModule ? "module" : "classic";
}

/** A script in an answer: its address, or how its code begins. */
export function scriptName(script: Element): string {
  return script.getAttribute("src") ?? `inline: ${(script.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)}`;
}

/** (Each part begins where no other can: one way to read a text, however long.) */
const ONLY_IMPORTS = /^(?:[\s;]|\/\/[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/|import\s*["'][^"']*["'])*$/;

/** What a module does nothing but import for its effect, or `null` for one that does more. */
export function onlyImports(code: string): string[] | null {
  return ONLY_IMPORTS.test(code) ? [...code.matchAll(/\bimport\s*["']([^"']*)["']/g)].map(([, name]) => name) : null;
}
