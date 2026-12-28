import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as vm from 'node:vm';
import { readStateModule } from '../src/stateModule';

const compileStateModule = (source: string, file: URL | null) => readStateModule(source, file).module;

// 何でコンパイルしたかを見るだけで、動きは変えない（#901）
vi.mock('node:vm', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:vm')>();
  return { ...original, compileFunction: vi.fn(original.compileFunction) };
});

/**
 * 状態のモジュールを import せずに評価する（#876）。期待する値は書かず、**同じファイルを import した結果**と比べる:
 * 書き換えが意味を変えないことが、この関数の仕事なので。比べる相手は Node の import。このファイルの中の `import()` は
 * Vite が書き換えたもので、意味がモジュールと違う所がある（トップレベルの `this`、`case` の中の `let` が隠す名前）。
 */
const nativeImport = async (url: string): Promise<any> =>
  (await import(/* @vite-ignore */ 'data:text/javascript,export default (url) => import(url);')).default(url);

describe('compileStateModule', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-state-module-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', imports: { '#own': './lib.js' } }));
    mkdirSync(join(dir, 'node_modules', 'dual'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'dual', 'package.json'), JSON.stringify({ name: 'dual', exports: { import: './i.mjs', require: './r.cjs' } }));
    writeFileSync(join(dir, 'node_modules', 'dual', 'i.mjs'), `export default "import";\n`);
    writeFileSync(join(dir, 'node_modules', 'dual', 'r.cjs'), `module.exports = "require";\n`);
    writeFileSync(join(dir, 'data.json'), `{ "from": "json" }\n`);
    writeFileSync(join(dir, 'lib.js'), [
      `export let count = 0;`,
      `export const bump = () => ++count;`,
      `export const shout = (s) => s.toUpperCase();`,
      `export function self() { return this === undefined ? "no this" : "a this"; }`,
      `export const tag = (strings, ...values) => strings.join("_") + values.join("+");`,
      `export class Box { constructor(v) { this.v = v; } static of(v) { return new Box(v); } }`,
      `export const a = "lib a", b = "lib b", table = { a: 1, b: 2 };`,
      `const odd = "odd name"; export { odd as "an odd name" };`,
      `export const holder = { out: "from lib" };`,
      `export default "lib default";`,
      ``,
    ].join('\n'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  let files = 0;
  function write(source: string, extension = 'js') {
    const file = join(dir, `state-${++files}.${extension}`);
    writeFileSync(file, source);
    return pathToFileURL(file);
  }
  /** 評価したものと、import したもの。状態の `out`（関数なら呼んだ結果）を比べる */
  async function both(source: string) {
    const file = write(source);
    const read = async (state: any) => typeof state.out === 'function' ? await state.out() : state.out;
    const module = compileStateModule(source, file);
    if (module === null) throw new Error('not rewritten');
    const evaluated = await read(await module.evaluate());
    const imported = await read((await nativeImport(file.href)).default);
    return { evaluated, imported };
  }

  it.each<[string, string]>([
    ['名前・別名・default・名前空間・文字列の名前の import', `import d, { a, b as c, "an odd name" as odd } from "./lib.js"; import * as lib from "./lib.js"; export default { out: [d, a, c, odd, lib.a, lib.default] };`],
    ['import した関数の呼び出し（this は undefined）', `import { self } from "./lib.js"; import * as lib from "./lib.js"; export default { out: [self(), (self)(), self?.(), lib.self()] };`],
    ['タグ付きテンプレート', 'import { tag } from "./lib.js"; export default { out: tag`x${1}y${2}z` };'],
    ['new と、そのメンバー', `import { Box } from "./lib.js"; import * as lib from "./lib.js"; export default { out: [new Box(1).v, new Box(2) instanceof Box, Box.of(3).v, new lib.Box(4).v, typeof Box] };`],
    ['import した変数は、輸出側の今の値を読む', `import { count, bump } from "./lib.js"; const before = count; bump(); bump(); export default { out: count - before };`],
    ['省略したプロパティ', `import { a, b } from "./lib.js"; export default { out: { a, b, c: a } };`],
    ['プロパティの名前・メンバーの名前・ラベルは参照ではない', `import { a, table } from "./lib.js"; const o = { a: 1, ["b" + a]: 2, get b() { return 3; } }; a: for (;;) { break a; } class K { a = 5; static b = table.a; } export default { out: [o.a, o["blib a"], o.b, new K().a, K.b] };`],
    ['引数・既定値・分割代入・内側の宣言が隠す', [
      `import { a, b } from "./lib.js";`,
      `const f = (a) => a, g = ({ a, x: [b] = [a] }) => [a, b], h = (x = a, ...b) => [x, b];`,
      `function v() { if (true) { var a = "var"; } return a; }`,
      `function l() { const out = []; { const a = "block"; out.push(a); } out.push(a); return out; }`,
      `function n() { return b(); function b() { return "inner"; } }`,
      `export default { out: [f(1), g({ a: 2 }), h(undefined, 3), v(), l(), n(), a, b] };`,
    ].join('\n')],
    ['for・catch・switch・クラスの名前が隠す', [
      `import { a, b } from "./lib.js"; const out = [];`,
      `for (let a = 0; a < 1; a++) out.push(a); for (const a of ["of"]) out.push(a); for (const a in { key: 1 }) out.push(a);`,
      `try { throw "caught"; } catch (a) { out.push(a); } try { throw { b: "deep" }; } catch ({ b }) { out.push(b); }`,
      `switch (1) { case 1: let a = "case"; out.push(a); }`,
      `const K = class a { static n = a.name; }; out.push(K.n, (function b() { return typeof b; })());`,
      `class S { static { var b = "static"; out.push(b); } }`,
      `out.push(a, b); export default { out };`,
    ].join('\n')],
    ['分割代入の既定値の中の参照', `import { a, b } from "./lib.js"; const { x = a, y: { z = b } = {} } = {}; let p, q; ({ p = a, r: q = b } = {}); export default { out: [x, z, p, q] };`],
    ['ほかの輸出', `export const one = 1, two = one + 1; export function three() { return 3; } export class Four { v = 4; } const five = 5; export { five, five as cinq }; export default { out: [one, two, three(), new Four().v, five] };`],
    ['名前で渡す default', `const state = { out: "by name" }; export { state as default };`],
    ['後で変わる名前で渡す default', `let state = { out: "first" }; export { state as default }; state = { out: "second" };`],
    ['名前のある関数の default（巻き上げ）', `state.out = "hoisted"; export default function state() {}`],
    ['名前の無い関数の default と、次の文', `const list = []; export default Object.assign(make(), { out: list });\n[1, 2].forEach((x) => list.push(x)); function make() { return {}; }`],
    ['名前の無いクラスの default と、括弧で始まる次の文', `export default class { static out = "class"; }\n(() => {})()`],
    ['";" の無い文の後の import・export・呼び出し', `import { shout } from "./lib.js"\nconst out = []\nconst f = (x) => { out.push(x) }\nf(1)\nimport "./lib.js"\n(f)(2)\nshout("x")\nexport { f }\n;[3].forEach(f)\nexport default { out }`],
    ['トップレベルの await', `const x = await Promise.resolve("awaited"); for await (const y of [x]) globalThis.__y = y; export default { out: [x, globalThis.__y] };`],
    ['import() と、相対・絶対・node:', `export default { async out() { return [(await import("./lib.js")).default, (await import(import.meta.url.replace(/[^/]+$/, "lib.js"))).a, (await import("node:path")).posix.join("a", "b")]; } };`],
    ['パッケージと #… は、このファイルから探す', `import dual from "dual"; import own from "#own"; export default { async out() { return [dual, own, (await import("dual")).default]; } };`],
    ['JSON の import', `import data from "./data.json" with { type: "json" }; export default { async out() { return [data.from, (await import("./data.json", { with: { type: "json" } })).default.from]; } };`],
    ['import.meta の url・filename・dirname', `export default { out: [import.meta.url, import.meta.filename, import.meta.dirname] };`],
    ['strict モードで、トップレベルの this は undefined', `export default { out: [this === undefined, (function () { return this === undefined; })()] };`],
    ['値の無い default', `export default undefined ?? { out: "fallback" };`],
    ['最後の行が注釈', `const state = { out: "comment" }; export { state as default }; // the end`],
    ['文字列・注釈・正規表現の中の export と import', 'const s = "export default 1; import x from \'y\'", r = /export default/; /* import z from "z" */ export default { out: [s, r.source, `import("${s.length}")`] };'],
    ['このモジュールが $wcs という名前を使う', `import { a } from "./lib.js"; const $wcs = "mine", $wcs$ = "too"; export default { out: [$wcs, $wcs$, a] };`],
    ['ほかのモジュールの default', `export { holder as default } from "./lib.js";`],
  ])('%s: import した結果と同じ', async (_name, source) => {
    const { evaluated, imported } = await both(source);
    expect(evaluated).toEqual(imported);
  });

  it('評価は毎回新しい（トップレベルの変数も、評価時の値も、オブジェクトも）。import したものは同じ', async () => {
    const source = `import * as lib from "./lib.js"; let n = 0; export default { id: Symbol(), next: () => ++n, lib };`;
    const module = compileStateModule(source, write(source))!;
    const first = await module.evaluate();
    const second = await module.evaluate();
    expect([first.next(), first.next(), second.next()]).toEqual([1, 2, 1]);
    expect(second.id).not.toBe(first.id);
    expect(second.lib).toBe(first.lib);
  });

  it('同じ本文は 1 度だけコンパイルする。本文が変われば、し直す', () => {
    const file = write('');
    const one = compileStateModule('export default { v: 1 };', file);
    expect(compileStateModule('export default { v: 1 };', file)).toBe(one);
    expect(compileStateModule('export default { v: 2 };', file)).not.toBe(one);
    expect(compileStateModule('export default { v: 1 };', null)).not.toBe(one);
  });

  it('持ち続けるコンパイルの数には上限があり、使われていないものから捨てる', () => {
    const kept = compileStateModule('export default { kept: true };', null);
    const dropped = compileStateModule('export default { dropped: true };', null);
    for (let i = 0; i < 250; i++) {
      compileStateModule(`export default { request: ${i} };`, null);
      compileStateModule('export default { kept: true };', null);
    }
    expect(compileStateModule('export default { kept: true };', null)).toBe(kept);
    expect(compileStateModule('export default { dropped: true };', null)).not.toBe(dropped);
  });

  it.each<[string, string]>([
    ['構文の誤り', `export default { msg: };`],
    ['TypeScript', `export default { n: 1 as number };`],
    ['default の無いモジュール', `export const x = 1;`],
    ['CommonJS', `module.exports = { msg: "cjs" };`],
    ['import.meta.resolve', `export default { out: import.meta.resolve("./lib.js") };`],
    ['import.meta そのもの', `const m = import.meta; export default { m };`],
    ['先頭の #!', `#!/usr/bin/env node\nexport default {};`],
  ])('%s は書き換えない（null）', (_name, source) => {
    expect(compileStateModule(source, null)).toBeNull();
  });

  it('export * と、class の計算した名前・初期値の無いフィールド・static ブロック', async () => {
    const source = `import { a, b, shout } from "./lib.js"; export * from "./lib.js"; export let { z, ...rest } = { z: 1, y: 2 };
class C extends Object { [a] = 1; plain; get [b]() { return 2; } static s; static { let shout = 3; C.s = shout; } }
export default { out: [new C()[a], new C()[b], C.s, "plain" in new C(), shout("x"), rest.y] };`;
    expect((await compileStateModule(source, write(source))!.evaluate()).out).toEqual([1, 2, 3, true, 'X', 2]);
  });

  it('輸出されていない名前の import は、モジュールと同じく評価の前に失敗する', async () => {
    const source = `globalThis.__evaluated = true; import { nothing } from "./lib.js"; export default { nothing };`;
    const module = compileStateModule(source, write(source))!;
    await expect(module.evaluate()).rejects.toThrow(/'\.\/lib\.js' does not provide an export named 'nothing'/);
    expect((globalThis as any).__evaluated).toBeUndefined();
  });

  it('import の失敗は覚えない: 次の評価がもう一度読む', async () => {
    const source = `import { v } from "./later.js"; export default { v };`;
    const module = compileStateModule(source, write(source))!;
    await expect(module.evaluate()).rejects.toThrow(/later\.js/);
    writeFileSync(join(dir, 'later.js'), 'export const v = "here now";\n');
    expect((await module.evaluate()).v).toBe('here now');
  });

  it('投げたエラーは、元のファイルの行を指す', async () => {
    const source = `import {\n  a,\n} from "./lib.js";\nexport\nconst x = a;\nexport default { boom() { throw new Error(x); } };\n`;
    const file = write(source);
    const state = await compileStateModule(source, file)!.evaluate();
    const stack = (() => { try { state.boom(); } catch (e) { return (e as Error).stack!; } })();
    expect(stack).toMatch(new RegExp(`state-${files}\\.js:6:`));
  });

  describe('inline の本文', () => {
    it('import.meta.url は data: URL、相対の import は data: URL のモジュールと同じく失敗する', async () => {
      expect((await compileStateModule('export default { from: import.meta.url };', null)!.evaluate()).from).toMatch(/^data:text\/javascript;base64,/);
      await expect(compileStateModule('import "./lib.js"; export default {};', null)!.evaluate()).rejects.toThrow();
    });

    it('絶対の URL と node: は import できる', async () => {
      const source = `import { a } from ${JSON.stringify(pathToFileURL(join(dir, 'lib.js')).href)}; import { posix } from "node:path"; export default { out: [a, posix.join("x", "y")] };`;
      expect((await compileStateModule(source, null)!.evaluate()).out).toEqual(['lib a', 'x/y']);
    });

    // vm.compileFunction がコンパイルしたものは、関数が要らなくなっても V8 が本文の約 3 倍を持ち続ける（ヒープの上限が近づく
    // まで）。inline の本文はリクエストごとに違うことがある（テンプレートが値を埋める）ので、描画のたびに積もっていた: 6.5 KB の
    // 本文を 200 回、毎回違う値で描くと、gc() の後に 4.3 MB 残った（間接の eval では 0.3 MB 前後。Node 22）。ヒープで確かめる
    // 試験は、カバレッジを取ると評価したスクリプトを計測が持つので、どちらも 6.4 MB になり見分けられない。何でコンパイルしたかを見る
    it('本文は vm.compileFunction でコンパイルしない。ファイルは、名前を付けてする（#901）', async () => {
      const compileFunction = vi.mocked(vm.compileFunction);
      compileFunction.mockClear();
      const inline = compileStateModule('export default { from: "inline #901" };', null)!;
      expect((await inline.evaluate()).from).toBe('inline #901');
      expect(compileFunction).not.toHaveBeenCalled();
      const source = 'export default { from: "file #901" };\n';
      const file = write(source);
      expect((await compileStateModule(source, file)!.evaluate()).from).toBe('file #901');
      expect(compileFunction).toHaveBeenCalledTimes(1);
      expect(compileFunction.mock.calls[0][2]).toEqual({ filename: fileURLToPath(file) });
    });

    it('投げたエラーは、書いた行を指す（#901）', async () => {
      const state = await compileStateModule('const a = 1;\nconst b = 2;\nexport default { boom() { throw new Error("line three"); } };\n', null)!.evaluate();
      const stack = (() => { try { state.boom(); } catch (e) { return (e as Error).stack!; } })();
      expect(stack).toMatch(/<anonymous>:3:/);
    });
  });
});
