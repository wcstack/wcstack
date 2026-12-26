/**
 * mountAttrValidator.ts — `<wcs-state mount="path">` の値検証。
 *
 * runtime（state の src/scopes/volume.ts の `validPath`）が拒む値を、同じ条件で編集時 error にする。
 * runtime はボリュームを接ぎ木せず、`<wcs-state mount="…"> has an invalid mount path: it must be a
 * static path (no "*", "$", "#", "@").` を console.error に出す（形によらず同じ文面）。lint の文面は
 * 形ごとに理由を言う。name= の検査（namedStateValidator）と対称 — mount= だけ無診断だと、runtime で初めて落ちる。
 *
 * runtime の条件（4.0 — 段ごとに `/[*$#@\s]/` を拒む）:
 *   - 空文字列は不可
 *   - 空の段（`a..b`）は不可
 *   - `*` は段の中のどこにあっても不可（静的パスのみ）
 *   - 空白は不可
 *   - 予約文字 `$` / `#` / `@` は位置を問わず不可
 *
 * `wcs/mount-path-taken`（error、5.0 から）: 値は妥当でも、同じ文書のルートの state がそのパスに値を持っていれば、runtime は
 * `will not graft: the root state already has "p".` でボリュームを拒み、その下は何も描かれない。`recipes: []` のように、一覧の
 * 初期値をルートに置いた形（人が書いたレシピ帳アプリ — #1008）。`undefined` と、キーが無いのはよい。読めない値（名前・呼び出し）と
 * getter は、値が分からないので言わない。
 *
 * pure（DOM / vscode 非依存）。
 */

import { WcsDiagnosticCode } from '../core/diagnostics.js';
import { getMessages, type MountPathProblem } from '../core/messages.js';
import { createTemplateTester, findScriptJsonById, parseLoadedScriptBlocks, parseWcsStateElements } from '../language/htmlParse.js';
import { analyzeStatePaths } from './stateAnalyzer.js';
import type { FileReader } from './statePathResolver.js';
import type { BindingDiagnostic } from './bindingValidator.js';

/** runtime の `validPath` と同じ判定（拒む形の種類を返す。妥当なら null）。 */
export function findMountPathProblem(mountPath: string): MountPathProblem | null {
  if (mountPath.length === 0) return 'empty';
  for (const segment of mountPath.split('.')) {
    if (segment.length === 0) return 'emptySegment';
    if (segment.includes('*')) return 'wildcard';
    if (/\s/.test(segment)) return 'whitespace';
    if (segment.includes('$') || segment.includes('#') || segment.includes('@')) return 'reserved';
  }
  return null;
}

export function validateMountAttributes(
  html: string,
  stateTagName: string = 'wcs-state',
  locale?: string,
): BindingDiagnostic[] {
  const msgs = getMessages(locale);
  const diagnostics: BindingDiagnostic[] = [];

  for (const element of parseWcsStateElements(html, stateTagName)) {
    if (element.mountPath === null) continue;
    const problem = findMountPathProblem(element.mountPath);
    if (problem === null) continue;
    // 値の位置: namedStateValidator の name= と同じ切り出し
    const tagText = html.slice(element.tagStart, element.tagEnd);
    const match = /(?:^|\s)mount\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tagText);
    if (match === null) continue;
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    const quoted = match[1] !== undefined || match[2] !== undefined;
    const valueEnd = element.tagStart + match.index + match[0].length - (quoted ? 1 : 0);
    // 空値（mount=""）はゼロ幅にならないよう属性全体を範囲にする
    const attrStart = element.tagStart + match.index + (/^\s/.test(match[0]) ? 1 : 0);
    diagnostics.push({
      code: WcsDiagnosticCode.MountPathInvalid,
      start: value.length === 0 ? attrStart : valueEnd - value.length,
      end: valueEnd + (quoted && value.length === 0 ? 1 : 0),
      message: msgs.mountPathInvalid(problem, element.mountPath),
      severity: 'error',
    });
  }

  return diagnostics;
}

/** The volumes whose mount path the document's root state already holds a value at (`wcs/mount-path-taken`). */
export function validateMountPathTaken(
  html: string,
  stateTagName: string = 'wcs-state',
  locale?: string,
  fileReader?: FileReader,
): BindingDiagnostic[] {
  const elements = parseWcsStateElements(html, stateTagName);
  const insideTemplate = createTemplateTester(html);
  const volumes = elements.filter((e) => e.mountPath !== null && !insideTemplate(e.tagStart) && findMountPathProblem(e.mountPath) === null);
  const roots = elements.filter((e) => e.mountPath === null && !e.bindComponent && !insideTemplate(e.tagStart));
  // (a root hydrated from a server's snapshot has the volume's data there already: adopted)
  if (volumes.length === 0 || roots.length !== 1 || /<wcs-ssr[\s>]/i.test(html)) return [];
  const valueAt = rootValues(html, roots[0], stateTagName, fileReader);
  if (valueAt === null) return [];
  const out: BindingDiagnostic[] = [];
  for (const volume of volumes) {
    const path = volume.mountPath as string;
    const value = valueAt(path);
    if (value === undefined) continue;
    const flat = value.replace(/\s+/g, ' ');
    const attribute = /(?:^|\s)(mount\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))/i.exec(html.slice(volume.tagStart, volume.tagEnd));
    const start = volume.tagStart + (attribute === null ? 0 : attribute.index + attribute[0].length - attribute[1].length);
    out.push({
      code: WcsDiagnosticCode.MountPathTaken,
      start,
      end: attribute === null ? volume.tagEnd : start + attribute[1].length,
      message: getMessages(locale).mountPathTaken(path, flat.length <= 30 ? flat : `${flat.slice(0, 29)}…`),
      severity: 'error',
    });
  }
  return out;
}

/** What the root state holds at a path, as text; undefined where it holds nothing or the value is not known. Null: not read. */
function rootValues(
  html: string,
  root: ReturnType<typeof parseWcsStateElements>[number],
  stateTagName: string,
  fileReader?: FileReader,
): ((path: string) => string | undefined) | null {
  const block = parseLoadedScriptBlocks(html, stateTagName).find((b) => b.contentStart >= root.tagEnd && root.scriptBlocks.some((own) => own.contentStart === b.contentStart));
  if (block !== undefined) {
    const paths = analyzeStatePaths(block.content);
    return (path) => {
      const found = paths.find((p) => p.path === path && p.kind === 'data');
      if (found?.rawInitial === undefined || found.opaque !== undefined && found.opaque.spread === undefined) return undefined;
      return /^(?:undefined|void 0)$/.test(found.rawInitial) ? undefined : found.rawInitial;
    };
  }
  const text = root.stateAttr !== undefined ? findScriptJsonById(html, root.stateAttr)
    : root.srcAttr !== undefined ? (root.srcAttr.endsWith('.json') ? fileReader?.(root.srcAttr) : undefined)
    : root.jsonAttr;
  if (text === null || text === undefined) return null;
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch {
    return null;
  }
  return (path) => {
    let at: unknown = state;
    for (const segment of path.split('.')) at = at === null || typeof at !== 'object' ? undefined : (at as Record<string, unknown>)[segment];
    return at === undefined ? undefined : JSON.stringify(at);
  };
}
