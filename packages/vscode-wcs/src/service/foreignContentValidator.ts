/**
 * foreignContentValidator.ts — an HTML element written in `<svg>` or `<math>` content, which the browser does not keep
 * there (the org-planner seam app).
 *
 * In SVG and MathML content the HTML parser builds SVG and MathML elements, except for a fixed list of HTML start tags
 * (HTML's tree construction, "in foreign content"): `<b>`, `<div>`, `<p>`, `<span>`, `<table>`, `<ul>`, … and `<font>`
 * with `color` / `face` / `size`. For one of these the parser closes the open SVG elements up to the last HTML
 * element — the `<svg>` itself, a `<template>` in it — and puts the HTML element after them: the element, and what
 * follows it up to `</svg>`, end up outside the SVG. In `<svg><template data-wcs="for: items"><g><div>{{ .name }}`
 * the `<div>` lands at the page's level, outside the row, and the state fails to initialize with a message about
 * something else (`[wcs/wildcard-rank] ".name" is relative…`). The validator's own scans read the file as written, so
 * nothing was said.
 *
 * - `wcs/html-in-foreign-content` (warning): the first such start tag in each `<svg>` / `<math>` (after it the browser
 *   has left the SVG, and so does this walk). Not in an HTML integration point — `<foreignObject>`, `<desc>` and
 *   `<title>` of SVG, `<annotation-xml encoding="text/html">` and the text elements of MathML (`<mi>`, `<mo>`, `<mn>`,
 *   `<ms>`, `<mtext>`) — whose content is HTML, nor in a comment, a raw text element or an SVG `<script>` / `<style>`.
 *
 * pure (no DOM, no vscode).
 */

import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { getMessages } from '../core/messages.js';
import { RAW_TEXT_ELEMENTS, asciiLowerCase, extractAttribute, parseAttributeNames } from '../language/htmlParse.js';

/** The start tags that break out of foreign content (the HTML standard's list; `font` only with the attributes below). */
const BREAKOUT_TAGS: ReadonlySet<string> = new Set([
  'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'embed',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li', 'listing', 'menu', 'meta', 'nobr', 'ol', 'p',
  'pre', 'ruby', 's', 'small', 'span', 'strong', 'strike', 'sub', 'sup', 'table', 'tt', 'u', 'ul', 'var',
]);
/** `<font>` breaks out only with one of these attributes. */
const FONT_BREAKOUT_ATTRIBUTES: readonly string[] = ['color', 'face', 'size'];
/** HTML elements without an end tag. */
const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
/** SVG elements whose content is HTML (HTML integration points). */
const SVG_HTML_CONTENT: ReadonlySet<string> = new Set(['foreignobject', 'desc', 'title']);
/** MathML text integration points: a start tag in them is HTML. */
const MATHML_HTML_CONTENT: ReadonlySet<string> = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);

/** An open element of the walk. */
interface OpenElement {
  readonly name: string;
  /** The foreign content it is in (`svg` / `math`), or null for an HTML element. */
  readonly foreign: 'svg' | 'math' | null;
  /** Whether its content is HTML: an HTML element, or an HTML integration point. */
  readonly htmlContent: boolean;
}

/** Whether a foreign element's content is HTML (an HTML integration point, or a MathML text integration point). */
function hasHtmlContent(name: string, foreign: 'svg' | 'math', attrs: string): boolean {
  if (foreign === 'svg') return SVG_HTML_CONTENT.has(name);
  if (MATHML_HTML_CONTENT.has(name)) return true;
  return name === 'annotation-xml' && /^(?:text\/html|application\/xhtml\+xml)$/i.test(extractAttribute(attrs, 'encoding') ?? '');
}

/**
 * The HTML start tags in `<svg>` / `<math>` content that the browser's parser puts outside it: `wcs/html-in-foreign-content`
 * (warning) on the tag's name, once per `<svg>` / `<math>`.
 */
export function validateForeignContent(html: string, locale?: string): WcsDiagnostic[] {
  const lower = asciiLowerCase(html);
  if (!lower.includes('<svg') && !lower.includes('<math')) return [];
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];
  const stack: OpenElement[] = [];
  const tag = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<(\/?)([a-zA-Z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  /** Moves the walk to the end tag of a raw text element whose start tag `match` is; false when it has none. */
  const skipText = (name: string, match: RegExpExecArray): boolean => {
    const close = name === 'plaintext' ? -1 : lower.indexOf(`</${name}`, match.index + match[0].length);
    if (close === -1) return false;
    tag.lastIndex = close;
    return true;
  };
  let match: RegExpExecArray | null;
  while ((match = tag.exec(html)) !== null) {
    if (match[2] === undefined) continue; // a comment, a CDATA section
    const name = asciiLowerCase(match[2]);
    if (match[1] === '/') {
      // (an end tag with no open element of its name is dropped, as the parser drops it)
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name !== name) continue;
        stack.length = i;
        break;
      }
      continue;
    }
    const attrs = match[3];
    const top = stack[stack.length - 1];
    if (top !== undefined && top.foreign !== null && !top.htmlContent) {
      const breaks = BREAKOUT_TAGS.has(name)
        || (name === 'font' && FONT_BREAKOUT_ATTRIBUTES.some((a) => parseAttributeNames(attrs).has(a)));
      if (!breaks) {
        // (an SVG `<script>` / `<style>` is read as text here, as the other scans of the page read it — what a script
        // holds is not looked into)
        if ((name === 'script' || name === 'style') && !/\/\s*$/.test(attrs)) {
          if (!skipText(name, match)) break;
          continue;
        }
        if (!/\/\s*$/.test(attrs)) {
          // (an element takes the namespace of the one it is in; an `<svg>` in MathML's `<annotation-xml>` is SVG)
          const foreign = name === 'svg' && top.name === 'annotation-xml' ? 'svg' : top.foreign;
          stack.push({ name, foreign, htmlContent: hasHtmlContent(name, foreign, attrs) });
        }
        continue;
      }
      // The parser closes the foreign elements up to the HTML context, and inserts the element there
      let first = stack.length;
      while (first > 0 && stack[first - 1].foreign !== null && !stack[first - 1].htmlContent) first--;
      const closed = stack.slice(first);
      const root = closed[0].foreign!;
      const inTemplate = closed.some((e) => e.name === 'template');
      const start = match.index + 1;
      out.push({
        code: WcsDiagnosticCode.HtmlInForeignContent,
        start,
        end: start + match[2].length,
        message: msgs.htmlInForeignContent(name, root, inTemplate),
        severity: 'warning',
      });
      stack.length = first;
    }
    // HTML content
    if (name === 'svg' || name === 'math') {
      if (!/\/\s*$/.test(attrs)) stack.push({ name, foreign: name, htmlContent: false });
      continue;
    }
    if (VOID_ELEMENTS.has(name)) continue;
    if (RAW_TEXT_ELEMENTS.has(name)) {
      if (!skipText(name, match)) break;
      continue;
    }
    stack.push({ name, foreign: null, htmlContent: true });
  }
  return out;
}
