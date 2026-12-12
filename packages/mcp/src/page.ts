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

/** `wcstack/auto`, the bundle: state, router, fetch, storage and autoloader in one script. */
const BUNDLE = /(?:^|[^@\w-])wcstack(?:@[\w.-]+)?\/auto\b/;
const BUNDLED = new Set(["@wcstack/state", "@wcstack/fetch"]);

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
