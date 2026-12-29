import assert from 'node:assert/strict';
import { test } from 'node:test';
import { format, readLog, summarize } from './mutation-report.mjs';

/** The log of a job as GitHub serves it: a time before each line, the step's script echoed in colour. */
const log = (...lines) => lines.map((l) => `2026-12-29T03:20:00.1234567Z ${l}`).join('\r\n');
const RESULT = log(
  '\u001b[36;1m  if [ "$TRIAL" = true ]; then echo; fi\u001b[0m',
  '  TRIAL: false',
  'mutants: 12 in the diff (694 in total; executed 9, reused 0)',
  'Killed 5 · Survived 2 (1 not infected) · NoCoverage 1 · Pending 4',
  'gap 11fk0zgbeld packages/debounce/src/autoTrigger.ts:32:3 [Mutant not detected] CallExpression: event.preventDefault(); -> ;',
  'gap 205rkdsb0e6 packages/debounce/src/autoTrigger.ts:25:7 [Mutant not detected] ConditionalExpression: !el -> false',
  'gap abc packages/debounce/src/a.ts:1:2 [Mutant not reached] StringLiteral: "[x]" -> ""',
);
const job = (pr, text, pkg = 'debounce') => ({ pr, package: pkg, url: `https://example.test/${pr}`, ...readLog(text) });

test('ログから判定の件数と、見逃した変異の場所を読む', () => {
  const { state, counts, gaps } = readLog(RESULT);
  assert.equal(state, 'result');
  assert.deepEqual(counts, { Killed: 5, Survived: 2, NoCoverage: 1, Pending: 4 });
  assert.equal(gaps.length, 3);
  assert.deepEqual(gaps[2], { key: 'abc', file: 'packages/debounce/src/a.ts', line: 1, column: 2, gap: 'Mutant not reached', change: 'StringLiteral: "[x]" -> ""' });
});

test('変異の前に止まったジョブと試運転を、結果のあるジョブと分ける', () => {
  assert.equal(readLog(log('  TRIAL: false', '46 tests fail without mutants')).state, 'stopped');
  assert.equal(readLog(RESULT.replace('TRIAL: false', 'TRIAL: true')).state, 'trial');
  const { totals, gaps } = summarize([job(1, RESULT.replace('TRIAL: false', 'TRIAL: true')), job(2, 'x')]);
  assert.deepEqual([totals, gaps], [{}, []]);
});

test('同じ変異は 1 件にまとめ、判定済みのものと、別のパッケージの同じ ID を混ぜない', () => {
  const accepted = (pkg) => new Set(pkg === 'debounce' ? ['205rkdsb0e6'] : []);
  const { totals, gaps } = summarize([job(1, RESULT), job(2, RESULT), job(3, RESULT, 'timer')], accepted);
  assert.equal(totals.Survived, 6);
  assert.deepEqual(gaps.map((g) => [g.package, g.key, g.prs]), [
    ['debounce', '11fk0zgbeld', [1, 2]], ['debounce', 'abc', [1, 2]],
    ['timer', '11fk0zgbeld', [3]], ['timer', '205rkdsb0e6', [3]], ['timer', 'abc', [3]],
  ]);
});

test('一覧の無いログ、時間切れ、中断を、報告に名前で挙げる', () => {
  const old = RESULT.split('\r\n').filter((l) => !l.includes('Z gap ')).join('\r\n');
  const jobs = [job(1, old), job(2, 'x')];
  const text = format({ since: 'a', until: 'b', prs: [{}, {}], jobs, ...summarize(jobs) });
  assert.match(text, /1 with a result, 1 stopped before any mutant/);
  assert.match(text, /Gaps missing below[^#]*- #1 debounce/);
  assert.match(text, /Cut by the time budget[^#]*- #1 debounce: \S+ — 4 not run/);
  assert.match(text, /nothing was tried \(1\)[^#]*- #2 debounce/);
});
