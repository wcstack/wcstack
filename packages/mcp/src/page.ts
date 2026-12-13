/**
 * A page file → the markup the host mounts, and what its scripts load.
 *
 * `mount()` (`@wcstack/testing`) takes what goes inside `<body>`. A page on disk is a whole document —
 * a doctype, a `<head>` with the CDN one-liners, a `<body>` — so the body's source is cut out of the
 * text. It is cut, not parsed and written back: happy-dom's parser moves a `<template>` written in a
 * table out of it, and `mount()` puts the text in through `setInnerHTML`, which keeps it there.
 */

/** A tag's attributes, as text: a `>` may stand in a quoted value. */
const ATTRIBUTES = /(?:"[^"]*"|'[^']*'|[^'">])*/.source;

/** What comes before the body: the `<html>` and `<body>` tags — and what may only name them, a comment or a script. */
const TAGS = new RegExp(
  `<!--[\\s\\S]*?(?:-->|$)|<(script|style|title|textarea|template|noscript)(?=[\\s>/])${ATTRIBUTES}>[\\s\\S]*?(?:</\\1\\s*>|$)|<(html|body)(?=[\\s>/])(${ATTRIBUTES})>`,
  "gi",
);

interface Parts {
  /** The text before the `<body>` tag; the whole text when there is none. */
  readonly head: string;
  /** The markup inside the body; `null` without a `<body>` tag. */
  readonly body: string | null;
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
  return { head: text, body: null, htmlAttributes, bodyAttributes: "" };
}

/**
 * The markup inside the document's `<body>`. A file without a `<body>` tag (a fragment, or a document
 * that leaves the tag out, as HTML allows) is taken whole; one whose `</body>` is missing, to its end.
 */
export function bodyOf(text: string): string {
  return partsOf(text).body ?? text;
}

/** What the host takes from the document's head: the rest (scripts, styles) has no part in a headless page. */
export interface Head {
  /** `<base href>`: what the page's URLs are relative to, and where a router's routes begin. */
  readonly base: string | null;
  /** `<title>`, as written. */
  readonly title: string | null;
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

/** The `<base href>` and the `<title>` before the document's `<body>` (a fragment has neither), and its import maps. */
export function headOf(text: string): Head {
  const { body, htmlAttributes, bodyAttributes, ...parts } = partsOf(text);
  const head = parts.head.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const base = /<base\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(head);
  return {
    base: base === null ? null : base[1] ?? base[2] ?? base[3],
    // (an `<svg>` of a fragment has a title too)
    title: body === null ? null : /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1] ?? null,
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
