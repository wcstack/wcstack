/**
 * storageValidateValidator.ts — `validate:` written after `value:` on a `<wcs-storage>` (issue #945).
 *
 * The element loads when it connects, before any binding. A binding of `validate` has it judge what it loaded again, so
 * bound first it stops a value of another shape before `value:` hands it to the state. Bindings are applied in the order
 * written: after `value:`, the state has taken the value already — the check looks as if it were there, and does nothing on
 * that load. `wcs/storage-validate-after-value` (warning), at `validate`.
 *
 * Not for a `manual` element, which loads nothing by itself.
 *
 * pure (no DOM, no vscode).
 */

import { findIgnoredRanges } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { findAllBindAttributes, parseBindingExpression, splitBindingExpressions } from './bindingValidator.js';
import { propertyName } from './formInputValidator.js';

const STORAGE_TAG = 'wcs-storage';

export function validateStorageValidate(html: string, bindAttribute: string = 'data-wcs', locale?: string): WcsDiagnostic[] {
  if (!html.includes(STORAGE_TAG)) return [];
  const out: WcsDiagnostic[] = [];
  const ignored = findIgnoredRanges(html, bindAttribute);
  for (const attr of findAllBindAttributes(html, bindAttribute)) {
    if (attr.tagName !== STORAGE_TAG) continue;
    if (ignored.some(([start, end]) => attr.valueStart >= start && attr.valueStart < end)) continue;
    // (the attribute, not the word in a value)
    if (/\smanual(?=[\s=]|$)/i.test(` ${html.slice(attr.attrsStart, attr.attrsEnd).replace(/"[^"]*"|'[^']*'/g, '""')}`)) continue;
    let pos = 0;
    let valueSeen = false;
    for (const binding of splitBindingExpressions(attr.value)) {
      const start = attr.valueStart + pos + (binding.length - binding.trimStart().length);
      pos += binding.length + 1;
      const { property } = parseBindingExpression(binding);
      const name = propertyName(property);
      if (name === 'value') valueSeen = true;
      else if (name === 'validate' && valueSeen) {
        out.push({
          code: WcsDiagnosticCode.StorageValidateAfterValue,
          start, end: start + property.length, severity: 'warning', tag: STORAGE_TAG, member: 'validate',
          message: getMessages(locale).storageValidateAfterValue(),
        });
      }
    }
  }
  return out;
}
