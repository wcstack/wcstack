/**
 * storageKeyValidator.ts — the key of `<wcs-storage>` given as `key`, which 5.0 does not read
 * (docs/migration-v5.md#storage-key; docs/v5-direction-2026-11.md §3.1.8).
 *
 * The element's key is `storage-key` (the property `storageKey`) only. An element given a `key` has none: it loads
 * nothing and saves nothing, and what the page kept is out of its reach. Reported:
 *   - `<wcs-storage key="…">`, and `attr.key:` bound on one — `wcs/storage-key-removed` (error), the code the element
 *     warns with when it connects. Not when the tag's `storage-key` has the same value (a page that serves an older
 *     release too).
 *   - `key:` bound on one — `wcs/tag-member-unknown` (error): `key` is not a member of the element, and the state
 *     refuses the binding (#38).
 *   - a spread (`...: store`) whose state has the slot `store.key` and no `store.storageKey`, on an element with no
 *     other key — `wcs/storage-key-removed` (error): up to 4.x the spread gave the element its key. Nothing says so at
 *     run time until the element is asked to save (`[wcs/command-not-ready]`).
 *
 * Nothing on a page that pins `@wcstack/storage` (or the `wcstack` bundle, which has it) to a major below 5: `key` works
 * there. Nothing in a `data-wcs-ignore` element's bindings.
 *
 * 4.34 announced the attribute and the binding as `wcs/v5-migration` (info). 5.0 has nothing left to announce there, and
 * that code is gone from the lint.
 *
 * pure (no DOM, no vscode).
 */

import { extractAttribute, extractAttributeSpan, findIgnoredRanges, findStartTagRegions } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { findAllBindAttributes, parseBindingExpression, splitBindingExpressions } from './bindingValidator.js';
import { scopeSource } from './dccDefinitions.js';
import { blankHtmlComments } from './documentEnvValidator.js';
import { propertyName } from './formInputValidator.js';
import { getStatePathsFromHtml, type FileReader } from './statePathResolver.js';

const STORAGE_TAG = 'wcs-storage';
const SPREAD = '...';
/** A URL or a specifier that pins the package, or the bundle that has it, to a major: `@wcstack/storage@4.34.0`, `wcstack@4/auto`. */
const PINNED_MAJOR = /(?:@wcstack\/storage|(?:^|[/"'`\s])wcstack)@(\d+)/g;

/** Whether the page pins a release whose element reads `key` (a major below 5). */
function pinsOlder(html: string): boolean {
  return [...blankHtmlComments(html).matchAll(PINNED_MAJOR)].some((match) => Number(match[1]) < 5);
}

export function validateStorageKeys(
  html: string,
  bindAttribute: string = 'data-wcs',
  stateTagName: string = 'wcs-state',
  locale?: string,
  fileReader?: FileReader,
): WcsDiagnostic[] {
  // (a definition's scope is the page's text with the rest blanked: the scripts are the page's)
  if (!html.includes(STORAGE_TAG) || pinsOlder(scopeSource(html))) return [];
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];

  // --- the markup: <wcs-storage key="…"> -------------------------------------------------------------------------
  for (const tag of findStartTagRegions(html)) {
    if (tag.tagName !== STORAGE_TAG) continue;
    const content = html.slice(tag.start, tag.end);
    const key = extractAttributeSpan(content, 'key', tag.start);
    if (key === null) continue;
    const value = html.slice(key.valueStart, key.valueEnd);
    const kept = extractAttribute(content, 'storage-key');
    if (value === '' || value === kept) continue;
    out.push({
      code: WcsDiagnosticCode.StorageKeyRemoved,
      start: key.start, end: key.end, severity: 'error', tag: STORAGE_TAG, member: 'key',
      message: msgs.storageKeyRemoved(value, kept),
    });
  }

  // --- the bindings ----------------------------------------------------------------------------------------------
  const ignored = findIgnoredRanges(html, bindAttribute);
  let slots: ReadonlySet<string> | null = null;
  for (const attr of findAllBindAttributes(html, bindAttribute)) {
    if (attr.tagName !== STORAGE_TAG) continue;
    if (ignored.some(([start, end]) => attr.valueStart >= start && attr.valueStart < end)) continue;
    const bindings: { name: string; path: string; start: number; end: number }[] = [];
    let pos = 0;
    for (const binding of splitBindingExpressions(attr.value)) {
      const bindingStart = attr.valueStart + pos;
      pos += binding.length + 1;
      const parsed = parseBindingExpression(binding);
      if (parsed.path === null) continue;
      const start = bindingStart + (binding.length - binding.trimStart().length);
      // (propertyName takes the dot of an explicit form off: `.key` is `key`)
      const name = parsed.property === SPREAD ? SPREAD : propertyName(parsed.property);
      bindings.push({ name, path: parsed.path, start, end: start + parsed.property.length });
    }
    // another key the element has: its own, or one bound beside the spread
    const named = extractAttribute(html.slice(attr.attrsStart, attr.attrsEnd), 'storage-key') !== null
      || bindings.some((b) => b.name === 'storageKey' || b.name === 'attr.storage-key');
    for (const { name, path, start, end } of bindings) {
      const at = { start, end, severity: 'error' as const, tag: STORAGE_TAG, member: 'key' };
      if (name === 'key') {
        out.push({ code: WcsDiagnosticCode.TagMemberUnknown, ...at, message: msgs.storageKeyBinding() });
      } else if (name === 'attr.key') {
        out.push({ code: WcsDiagnosticCode.StorageKeyRemoved, ...at, message: msgs.storageKeyAttrBinding() });
      } else if (name === SPREAD && !named) {
        slots ??= new Set(getStatePathsFromHtml(html, stateTagName, fileReader).map((candidate) => candidate.path));
        if (slots.has(`${path}.key`) && !slots.has(`${path}.storageKey`)) {
          out.push({ code: WcsDiagnosticCode.StorageKeyRemoved, ...at, message: msgs.storageKeySpread(path) });
        }
      }
    }
  }

  return out;
}
