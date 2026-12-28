import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, lineFor } from './doc-status.mjs';

const doc = (status, body = '') => `# 題\n${status ? lineFor(status) : ''}\n${body}`;
const problems = (files, there = []) => check(files, (p) => there.includes(p)).problems.map(([file]) => file);

test('状態の行が無い文書と、決まった形でない行を挙げる', () => {
  assert.deepEqual(problems({ 'docs/a.md': doc('record'), 'docs/b.md': doc(null), 'docs/c.md': '# 題\n<!-- doc-status: done -->' }), ['docs/b.md', 'docs/c.md']);
});

test('現行の文書だけ、無くなったファイルを挙げる。コミットやタグへのリンクは読まない', () => {
  const body = 'packages/state/src/gone.ts protocol/there.ts https://github.com/wcstack/wcstack/blob/v3.5.4/packages/state/src/old.ts';
  assert.deepEqual(problems({ 'docs/a.md': doc('current', body), 'docs/b.md': doc('record', body) }, ['protocol/there.ts']), ['docs/a.md']);
});

test('日英で状態が違うと挙げる', () => {
  assert.deepEqual(problems({ 'docs/a.md': doc('current'), 'docs/a.ja.md': doc('record') }), ['docs/a.ja.md']);
});
