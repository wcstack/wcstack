import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToString } from '../src/exports';
import type { RenderDecision } from '../src/exports';
import { elements } from './stringElements';
import { normalize } from './stringPages';

/**
 * リポジトリの例のページを、`renderer: "auto"` と happy-dom で描いて比べる（docs/server-lite-design.ja.md §7 の 3）。
 * 例はブラウザのためのもので、サーバーでは始められない状態もある。そのページは、どちらの描き方でも失敗する。happy-dom に
 * 任せたページは、同じ描画なので比べない。
 */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const pages = execFileSync('git', ['ls-files', 'examples/**/*.html', 'packages/*/examples/**/*.html'], { cwd: ROOT, encoding: 'utf8' })
  .split('\n').filter((file) => file !== '' && /<wcs-state/.test(readFileSync(join(ROOT, file), 'utf8')));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // 描くたびに違うもの: 乱数、時刻、UUID（下の uuids）
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.useFakeTimers({ toFake: ['Date', 'performance'], now: Date.UTC(2026, 0, 5) });
  vi.stubGlobal('fetch', async () => new Response('{}', { headers: { 'content-type': 'application/json' } }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const uuids = (html: string): string => html.replace(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g, 'uuid');
const drawn: string[] = [];

it.each(pages)('%s', async (file) => {
  const text = readFileSync(join(ROOT, file), 'utf8');
  // （`<body>` は、head の CSS の注釈にも出てくる）
  const body = /<\/head>\s*<body[^>]*>([\s\S]*)<\/body>/i.exec(text)?.[1] ?? text;
  const html = body.replace(/<wcs-(state|router)(?![\w-])(?![^>]*enable-ssr)/g, '<wcs-$1 enable-ssr');
  const decisions: RenderDecision[] = [];
  const draw = (renderer: 'auto' | 'dom') => renderToString(html, {
    url: 'http://localhost/', elements, renderer, onDecision: (d) => decisions.push(d),
    resolveModule: (url) => join(ROOT, dirname(file), url.pathname),
  }).then((out) => uuids(normalize(out)), () => 'failed');
  const auto = await draw('auto');
  // （描く前に、状態を始められなかったページも、DOM の描画と比べる）
  if (decisions[0]?.renderer === 'dom') {
    expect(decisions[0].reasons).not.toEqual([]);
    return;
  }
  expect(auto).toBe(await draw('dom'));
  if (decisions.length > 0) drawn.push(file);
});

it('その多くを、DOM を作らずに描いた', () => {
  // （例を足して減ることは無い。描けなくなった例があれば、減る）
  expect(drawn.length).toBeGreaterThanOrEqual(38);
});
