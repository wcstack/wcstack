import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as parse5 from 'parse5';
import { checkPage, renderToString } from '../src/exports';

vi.mock('parse5', async (original) => {
  const real = await original<typeof parse5>();
  return { ...real, parseFragment: vi.fn(real.parseFragment) };
});
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof fs>();
  return { ...real, readFile: vi.fn(real.readFile) };
});

const parsed = vi.mocked(parse5.parseFragment);
const readFile = vi.mocked(fs.readFile);
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  parsed.mockClear();
  readFile.mockClear();
});
afterEach(() => void vi.mocked(console.error).mockRestore());

const seed = (json: string, id = 'seed'): string => `<script type="application/json" id="${id}">${json}</script>`;
const list = `<wcs-state enable-ssr state="seed"></wcs-state><ul><template data-wcs="for: items"><li data-wcs="textContent: .name"></li></template></ul>`;
const items = (...names: string[]): string => JSON.stringify({ items: names.map((name) => ({ name })) });
/** この字があるページは、データブロックを外さずに読む */
const WHOLE = '<!--\uE000-->';
const outcome = (html: string): Promise<string> => renderToString(html).catch((e: Error) => `${e.name}: ${e.message}`);

describe('JSON のデータブロックを外して読む', () => {
  it('データだけが違うページは、解析を使い回す', async () => {
    const first = await renderToString(seed(items('A')) + list);
    const second = await renderToString(seed(items('B', 'C')) + list);
    expect(parsed).toHaveBeenCalledTimes(1);
    expect(first).toContain('<li>A</li>');
    expect(first).toContain(seed(items('A')));
    expect(second).toContain('<li>B</li><!--wcs-|--><li>C</li>');
    expect(second).toContain(seed(items('B', 'C')));
    expect(second).not.toContain('A</li>');
  });

  it('同時に描いても、データは混ざらない', async () => {
    const names = Array.from({ length: 20 }, (_, i) => `N${i}`);
    const pages = await Promise.all(names.map((name) => renderToString(seed(items(name)) + list)));
    pages.forEach((html, i) => expect(html.match(/N\d+/g)!.every((n) => n === names[i])).toBe(true));
  });

  // 外さずに読んだものと比べる
  it.each<[string, string]>([
    ['置き換えの記号を含む', seed(items('$& $1 $$ $`')) + list],
    ['文字参照に見える', seed(items('&amp; &lt;')) + list],
    ['{{ }} を含む', seed(items('{{ a }}')) + list],
    ['< をそのまま含む', seed(items('a < b')) + list],
    ['改行が CR LF', seed(items('A').replace('{', '{\r\n')) + list],
    ['NUL を含む', seed(items('A').replace('A', 'A\0')) + list],
    ['空', seed('') + list],
    ['JSON として読めない', seed('{oops') + list],
    ['コメントの中にもある', `<!-- ${seed(items('x'))} -->${seed(items('A'))}${list}`],
    ['<textarea> の中にもある', `<textarea>${seed('{"a":"&"}', 'other')}</textarea>${seed(items('A'))}${list}`],
    ['type ではない属性', seed(items('A')) + list + '<script data-type="application/json">1 && 2</script>'],
    ['束縛のある要素の中', `<div data-wcs="class.on: items.length">${seed(items('A'))}</div>${list}`],
    ['行の中', seed(items('A', 'B')) + list.replace('<li', `${seed('{"a":1}', 'row')}<li`)],
    ['番号と同じ字がページにある', `<p>\uE000wcs0\uE001</p>${seed(items('A'))}${list}`],
    ['番号と同じ字を文字参照で書いてある', `<div data-wcs="class.on: items.length">${seed(items('A'))}</div><p>&#xE000;wcs0&#57345;</p>${list}`],
    ['<svg> の中', `<svg>${seed(items('R&amp;D'))}</svg>${list}`],
    ['使わないものもある', seed(items('A')) + seed('{"b":2}', 'other') + list],
    ['volume のもの', `${seed('{"items":[{"name":"A"}]}')}<wcs-state mount="page" state="seed"></wcs-state><wcs-state enable-ssr json='{}'></wcs-state>${list.slice(list.indexOf('<ul>')).replace('for: items', 'for: page.items')}`],
    ['enableMustache: false', `${seed('{"$behavior":{"enableMustache":false},"items":[]}')}${list}{{ items }}`],
  ])('結果は同じ: %s', async (_name, html) => {
    expect(await outcome(html + '<!--x-->')).toBe((await outcome(html + WHOLE)).replace(WHOLE, '<!--x-->'));
  });

  it('番号と同じ字だけがあるページも描く', async () => {
    expect(await renderToString(`<p>\uE000wcs0\uE001</p><wcs-state enable-ssr json='{}'></wcs-state>`)).toContain('<p>\uE000wcs0\uE001</p>');
  });

  it('描けない理由の場所は、渡した HTML の中の位置', async () => {
    const html = `${seed('{\n\n"items":[]}')}\n${list}<p data-wcs="nope: items"></p>`;
    const { reasons } = await checkPage(html);
    expect(reasons).toHaveLength(1);
    expect(reasons[0].line).toBe(4);
    expect(await checkPage(html + WHOLE)).toEqual({ ok: false, reasons });
  });
});

describe('状態のファイル', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-server-lite-files-'));
    return () => rmSync(dir, { recursive: true, force: true });
  });
  const draw = (): Promise<string> => renderToString('<wcs-state enable-ssr src="/s.js"></wcs-state>{{ a }}', { url: 'http://x/', resolveModule: (u) => join(dir, u.pathname) });

  it('変わったときだけ読み直す（大きさが同じでも）', async () => {
    const write = (a: number, at: number): void => {
      writeFileSync(join(dir, 's.js'), `export default { a: ${a} }`);
      utimesSync(join(dir, 's.js'), at, at);
    };
    write(1, 1000);
    expect(await draw()).toContain('-->1<!--');
    expect(await draw()).toContain('-->1<!--');
    expect(readFile).toHaveBeenCalledTimes(1);
    write(2, 2000);
    expect(await draw()).toContain('-->2<!--');
    expect(readFile).toHaveBeenCalledTimes(2);
  });
});
