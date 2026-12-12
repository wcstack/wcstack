/**
 * A page file → the markup the host mounts.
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
