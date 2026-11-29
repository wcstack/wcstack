/**
 * v5MigrationValidator.ts — what 5.0 changes, as far as the markup and the scripts show it (`wcs/v5-migration`, info).
 *
 * 5.0 changes defaults (docs/v5-direction-2026-11.md §3; the guide is docs/migration-v5.md). The last 4.x minor tells a
 * page that is affected: at run time, `@wcstack/state`'s `v5-migration` add-on says what only a running page shows
 * (`[wcs/v5-migration]` — a list fetched again with the same ids, a stored value the first sync writes over, a form the
 * browser sent); here is what can be read without running it — as 3.5's lint told a page about 4.0 (`wcs/v4-migration`).
 *
 * Reported, each with the form that works on 4.x and on 5.0:
 *   - `$postUpdate("rows.*.x")` — a literal path with a `*`: the caller's row in 4.x, every row in 5.0;
 *   - `<wcs-storage key="…">`, and `key:` bound on one — 5.0 takes the key as `storage-key` (`storageKey:`) only;
 *   - `attr.on*:` — a handler written as a string, which 5.0 refuses;
 *   - `trigger:` written before another input of the same element (`trigger: go; url: listUrl`) — bindings apply in the
 *     order written in 4.x, so the trigger fires before the input is there; 5.0 applies the inputs first;
 *   - `$behavior: { sameValueGuard: false }` / `{ enableDirectionalInitialSync: false }` — 5.0 removes both options.
 *
 * Only what is certain: a literal path, a binding that is written out, an element whose contract the lint has, a
 * `$behavior` entry whose value is the literal `false`. The traps 5.0 designs out that already have a rule of their
 * own (`wcs/submit-without-prevent`, `wcs/storage-seed-clobber`, …) keep that rule: its message says what 5.0 does.
 *
 * pure (DOM / vscode 非依存)。
 */

import { extractAttributeSpan, findIgnoredRanges, findStartTagRegions, parseWcsStateElements } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { findAllBindAttributes, parseBindingExpression, splitBindingExpressions } from './bindingValidator.js';
import { createContractLookup, memberRole } from './elementMembers.js';
import { propertyName } from './formInputValidator.js';
import { blankComments, createApiCallRegex, literalString, splitCallArgs } from './scriptCallArgs.js';
import { analyzeDeclarationEntries } from './stateAnalyzer.js';
import type { FileReader } from './statePathResolver.js';

const STORAGE_TAG = 'wcs-storage';
const REMOVED_BEHAVIORS: ReadonlySet<string> = new Set(['sameValueGuard', 'enableDirectionalInitialSync']);

export function validateV5Migration(
  html: string,
  bindAttribute: string = 'data-wcs',
  stateTagName: string = 'wcs-state',
  locale?: string,
  fileReader?: FileReader,
): WcsDiagnostic[] {
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];
  const report = (start: number, end: number, message: string): void => {
    out.push({ code: WcsDiagnosticCode.V5Migration, start, end, message, severity: 'info' });
  };

  // --- the markup: <wcs-storage key="…"> -------------------------------------------------------------------------
  if (html.includes(STORAGE_TAG)) {
    for (const tag of findStartTagRegions(html)) {
      if (tag.tagName !== STORAGE_TAG) continue;
      const key = extractAttributeSpan(html.slice(tag.start, tag.end), 'key', tag.start);
      if (key !== null) report(key.start, key.end, msgs.v5StorageKey(html.slice(key.valueStart, key.valueEnd)));
    }
  }

  // --- the bindings ----------------------------------------------------------------------------------------------
  if (html.includes('attr.on') || html.includes('trigger') || html.includes(STORAGE_TAG)) {
    let lookup: ReturnType<typeof createContractLookup> | null = null;
    let ignored: Array<readonly [number, number]> | null = null;
    for (const attr of findAllBindAttributes(html, bindAttribute)) {
      ignored ??= findIgnoredRanges(html, bindAttribute);
      if (ignored.some(([start, end]) => attr.valueStart >= start && attr.valueStart < end)) continue;
      const bindings: { name: string; start: number; end: number }[] = [];
      let pos = 0;
      for (const binding of splitBindingExpressions(attr.value)) {
        const bindingStart = attr.valueStart + pos;
        pos += binding.length + 1;
        const parsed = parseBindingExpression(binding);
        if (parsed.path === null) continue;
        const leading = binding.length - binding.trimStart().length;
        const start = bindingStart + leading;
        bindings.push({ name: propertyName(parsed.property), start, end: start + parsed.property.length });
      }
      for (const binding of bindings) {
        if (/^attr\.on[a-z]+$/i.test(binding.name)) {
          report(binding.start, binding.end, msgs.v5AttrOn(binding.name.slice('attr.'.length).toLowerCase()));
        } else if (binding.name === 'key' && attr.tagName === STORAGE_TAG) {
          report(binding.start, binding.end, msgs.v5StorageKeyBinding());
        }
      }
      // `trigger:` before another input of the element
      const trigger = bindings.findIndex((binding) => binding.name === 'trigger');
      if (trigger < 0 || trigger === bindings.length - 1 || attr.tagName === undefined || !attr.tagName.includes('-')) continue;
      lookup ??= createContractLookup(html, fileReader);
      const contract = lookup(attr.tagName);
      if (contract === null || memberRole(contract, 'trigger') === null) continue;
      const later = bindings.slice(trigger + 1).find((binding) => {
        const role = memberRole(contract, binding.name);
        return role === 'input' || role === 'two-way';
      });
      if (later !== undefined) report(bindings[trigger].start, bindings[trigger].end, msgs.v5TriggerBeforeInput(later.name));
    }
  }

  // --- the scripts: $postUpdate with a `*`, the two $behavior options --------------------------------------------
  if (html.includes('$postUpdate') || html.includes('$behavior')) {
    for (const element of parseWcsStateElements(html, stateTagName)) {
      for (const block of element.scriptBlocks) {
        if (block.content.includes('$postUpdate')) {
          const source = blankComments(block.content);
          const calls = createApiCallRegex(['postUpdate']);
          for (let match = calls.exec(source); match !== null; match = calls.exec(source)) {
            const call = splitCallArgs(source, match.index + match[0].length);
            if (call === null || call.args.length === 0) continue;
            const path = literalString(call.args[0]);
            if (path === null) continue;
            const segments = path.split('.');
            const at = segments.indexOf('*');
            if (at <= 0) continue;
            const start = block.contentStart + call.starts[0];
            report(start, start + call.args[0].trimEnd().length, msgs.v5PostUpdateWildcard(path, segments.slice(0, at).join('.')));
          }
        }
        if (block.content.includes('$behavior') && element.mountPath === null && !element.bindComponent) {
          for (const entry of analyzeDeclarationEntries(block.content, '$behavior')) {
            if (!REMOVED_BEHAVIORS.has(entry.name) || entry.value !== 'false') continue;
            report(block.contentStart + entry.start, block.contentStart + entry.end, msgs.v5BehaviorRemoved(entry.name));
          }
        }
      }
    }
  }

  return out;
}
