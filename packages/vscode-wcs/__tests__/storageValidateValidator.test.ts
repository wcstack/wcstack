/**
 * storageValidateValidator.test.ts — `<wcs-storage>` の `validate:` を `value:` の後に書くと、最初の読み込みの値は確かめる
 * 前に state に入る（issue #945。実物での確かめは packages/storage の rejected.test.ts）。
 */
import { describe, it, expect } from 'vitest';
import { validateDocument } from '../src/core/validateDocument.js';
import { WcsDiagnosticCode } from '../src/core/diagnostics.js';

const page = (binding: string, attrs = ''): string => `<wcs-state><script type="module">
export default { tasks: [], damaged: null, isTasks(v) { return Array.isArray(v); } };
</script></wcs-state>
<wcs-storage storage-key="tasks" ${attrs} data-wcs="${binding}"></wcs-storage>`;
const found = (html: string, locale = 'en') => validateDocument(html, { locale })
  .filter((d) => d.code === WcsDiagnosticCode.StorageValidateAfterValue)
  .map((d) => [d.severity, html.slice(d.start, d.end), d.message]);

describe('wcs/storage-validate-after-value', () => {
  it('validate: が value: の後なら、validate の位置で warning', () => {
    for (const binding of ['value: tasks; validate: isTasks', 'value#init=element: tasks; rejected: damaged;  validate: isTasks', '.value: tasks; .validate: isTasks']) {
      const [diag, ...rest] = found(page(binding));
      expect(diag?.[0], binding).toBe('warning');
      expect(diag?.[1]).toMatch(/^\.?validate$/);
      expect(diag?.[2]).toContain('Write validate: before value:');
      expect(rest).toEqual([]);
    }
    expect(found(page('value: tasks; validate: isTasks'), 'ja')[0]?.[2]).toContain('value: の前に');
  });

  it('前に書いた・どちらかが無い・自分では読み込まない manual・無視する範囲では言わない', () => {
    expect(found(page('validate: isTasks; value: tasks'))).toEqual([]);
    expect(found(page('validate: isTasks'))).toEqual([]);
    expect(found(page('value: tasks'))).toEqual([]);
    expect(found(page('value: tasks; validate: isTasks', 'manual'))).toEqual([]);
    expect(found(page('value: tasks; validate: isTasks', 'data-wcs-ignore'))).toEqual([]);
    expect(found('<my-field data-wcs="value: a; validate: b"></my-field>')).toEqual([]);
    // manual という名前のキーは、属性ではない
    expect(found(page('value: tasks; validate: isTasks', 'data-kind="a manual one"'))).toHaveLength(1);
  });
});
