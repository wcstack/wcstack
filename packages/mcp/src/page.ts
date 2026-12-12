/**
 * A page file → the markup the host mounts, and what its scripts load.
 *
 * `mount()` (`@wcstack/testing`) takes what goes inside `<body>`. A page on disk is a whole document —
 * a doctype, a `<head>` with the CDN one-liners, a `<body>` — so the body's source is cut out of the
 * text. It is cut, not parsed and written back: happy-dom's parser moves a `<template>` written in a
 * table out of it, and `mount()` puts the text in through `setInnerHTML`, which keeps it there.
 */

const BODY = /<body\b[^>]*>([\s\S]*)<\/body\s*>/i;
const BODY_OPEN = /<body\b[^>]*>([\s\S]*)$/i;

/**
 * The markup inside the document's `<body>`. A file without a `<body>` tag (a fragment, or a document
 * that leaves the tag out, as HTML allows) is taken whole; one whose `</body>` is missing, to its end.
 */
export function bodyOf(text: string): string {
  return (BODY.exec(text) ?? BODY_OPEN.exec(text))?.[1] ?? text;
}

/** What the host takes from the document's head: the rest (scripts, styles) has no part in a headless page. */
export interface Head {
  /** `<base href>`: what the page's URLs are relative to, and where a router's routes begin. */
  readonly base: string | null;
  /** `<title>`, as written. */
  readonly title: string | null;
  /** The `imports` of its `<script type="importmap">`s. */
  readonly imports: Readonly<Record<string, string>>;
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
  const body = /<body\b/i.exec(text);
  const head = (body === null ? text : text.slice(0, body.index)).replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const base = /<base\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(head);
  return {
    base: base === null ? null : base[1] ?? base[2] ?? base[3],
    // (an `<svg>` of a fragment has a title too)
    title: body === null ? null : /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1] ?? null,
    imports: importsOf(text),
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
