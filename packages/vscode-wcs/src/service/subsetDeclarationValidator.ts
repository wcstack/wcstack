/**
 * subsetDeclarationValidator.ts
 *
 * `<wcs-state>` スクリプトの `$subsets: { "<一覧>": ["<部分集合>", …] }` を検証する（`@wcstack/state` 5.8、list-keys の後付け）。
 *
 * - **error**: ランタイムが読み込みで throw する宣言。形の誤り、元の一覧に `$listKeys` が無い、自分自身の部分集合。
 *   ボリュームの宣言も同じ（キーは置いた場所からの相対）。
 * - **warning**: 状態定義に無い一覧。ランタイムは何も言わず、宣言は効かない（元の行を読む getter が空のまま）。
 *   state を全部読めるとき（スプレッドが無い）だけ、先頭のキーで判定する。ボリュームや schema のあるページでは言わない。
 *
 * 識別子や計算したキーなど、静的に読めない値は疑わない。
 */

import { parseLoadedScriptBlocks, parseWcsStateElements } from '../language/htmlParse.js';
import { getMessages } from '../core/messages.js';
import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { arrayElements, literalKind } from './configDeclarationValidator.js';
import { blankComments } from './scriptCallArgs.js';
import { analyzeDeclarationEntries, analyzeStatePaths, findTopLevelDeclaration, literalKeyNames } from './stateAnalyzer.js';
import { scriptReadable } from './statePathResolver.js';

const SUBSETS_KEY = '$subsets';
const LIST_KEYS_KEY = '$listKeys';

/** 配列リテラルに書かれた名前（読めない要素は除く）。`'invalid'` は、文字列の配列でないと断定できる値。`[]` は読めない値も含む。 */
function namesIn(value: string): string[] | 'invalid' {
  const kind = literalKind(value);
  if (kind === 'unknown') return [];
  const items = kind === 'array' ? arrayElements(blankComments(value)).map((e) => ({ text: e.text, kind: literalKind(e.text) })) : null;
  if (items === null || items.some((e) => e.kind !== 'string' && e.kind !== 'unknown')) return 'invalid';
  return items.filter((e) => e.kind === 'string').map((e) => e.text.slice(1, -1));
}

export function validateSubsetDeclarations(
  html: string,
  stateTagName: string = 'wcs-state',
  locale?: string,
  hasSchema = false,
): WcsDiagnostic[] {
  if (!html.includes(SUBSETS_KEY)) return [];
  const msgs = getMessages(locale);
  const out: WcsDiagnostic[] = [];
  const checksPaths = !hasSchema && parseWcsStateElements(html, stateTagName).every((e) => e.mountPath === null);

  for (const block of parseLoadedScriptBlocks(html, stateTagName)) {
    const report = (at: { start: number; end: number }, message: string, severity: 'error' | 'warning' = 'error'): void => {
      out.push({ code: WcsDiagnosticCode.SubsetDeclaration, start: block.contentStart + at.start, end: block.contentStart + at.end, message, severity });
    };
    const subsets = findTopLevelDeclaration(block.content, SUBSETS_KEY);
    if (subsets === null) continue;
    // （`$subsets: undefined` は宣言の無いのと同じ。getter と省略記法の値は読めない）
    if (subsets.kind === 'method' || (subsets.value !== undefined && !['object', 'unknown', 'undefined'].includes(literalKind(subsets.value)))) {
      report(subsets, msgs.subsetsShape());
      continue;
    }

    const own = analyzeStatePaths(block.content);
    const readable = scriptReadable(block.content, own);
    const roots = checksPaths && readable ? new Set(own.map((p) => p.path.split('.')[0])) : null;
    const missing = (list: string): boolean => roots !== null && !roots.has(list.split('.')[0]);
    // 読めた `$listKeys` のキー（読めなければ null）
    const declared = findTopLevelDeclaration(block.content, LIST_KEYS_KEY);
    const keyed = declared === null
      ? (readable ? [] : null)
      : declared.value === undefined ? null : literalKeyNames(declared.value);

    for (const entry of analyzeDeclarationEntries(block.content, SUBSETS_KEY)) {
      const names = entry.kind === 'method' ? 'invalid' : entry.value === undefined ? [] : namesIn(entry.value);
      if (names === 'invalid') {
        report(entry, msgs.subsetsShape());
        continue;
      }
      if (keyed !== null && !keyed.includes(entry.name)) report(entry, msgs.subsetsNeedKey(entry.name));
      else if (missing(entry.name)) report(entry, msgs.subsetsPathMissing(entry.name), 'warning');
      for (const subset of names) {
        if (subset === entry.name) report(entry, msgs.subsetsOfItself(subset));
        else if (missing(subset)) report(entry, msgs.subsetsPathMissing(subset), 'warning');
      }
    }
  }
  return out;
}
