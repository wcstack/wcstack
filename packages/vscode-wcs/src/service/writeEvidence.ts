/**
 * writeEvidence.ts
 *
 * HTML バインディングと `<wcs-state>` スクリプトから「パス経由の入れ子書き込み」の証拠を収集する。
 * `semanticValidator.ts` の `wcs/getter-untracked-read` および `wcs/input-nested-write` が共有する。
 */

import { findIgnoredRanges } from '../language/htmlParse.js';
import { findAllBindAttributes, writesBack } from './bindingValidator.js';
import { parseBindTextWithPositions } from '../core/parser/positionalParser.js';
import { analyzeOnHandlerSources, maskCommentsAndStrings, type WatchHandlerSource } from './stateAnalyzer.js';
import { getResolvedForListPath, getRowShorthandForPath } from './forContext.js';
import { buildReferenceIndex, type IReferenceIndex } from '../core/index/referenceIndex.js';
import { findBuiltinTagOccurrences } from './ioNodeValidator.js';
import { BUILTIN_TAGS } from './generated/builtinTags.generated.js';
import { ASSIGN_TAIL, PRE_INCDEC } from './scriptPatterns.js';
import { literalString, splitCallArgs } from './scriptCallArgs.js';

/** ランタイムの既定 two-way DOM プロパティ（書き戻しあり）。 */
const TWO_WAY_PROPS = new Set(['value', 'checked']);
/** `this.$getAll(` / `this.$setAll(` / `this.$resolve(` / `this.$update(` の呼び出し開始。`?.` 経由も拾う。 */
const API_CALL = /\.\s*\$(getAll|setAll|resolve|update)\s*\(/g;
/** 置換（`${…}`）を `*` に読み替えた後のキーがパスとして読めるか（段の一部だけの置換 `item${i}` は読まない）。 */
const TEMPLATE_KEY_PATH = /^[A-Za-z_][\w]*(?:\.(?:\*|[\w]+))*$/;

/**
 * `$on` のハンドラが state を受ける第 1 引数の名前（`cardEvent(state, event) { … }` の `state`）。メソッド記法なら
 * 本体の前の引数リストから、値（function 式・アロー関数）ならその先頭から読む。読めなければ null。
 */
export function onHandlerStateParam(script: string, handler: WatchHandlerSource): string | null {
  if (handler.kind === 'body') {
    // (the parameter list as the analyzer read it: a TypeScript return type may stand before the body)
    if (handler.params !== undefined) return /^\s*([A-Za-z_$][\w$]*)/.exec(handler.params)?.[1] ?? null;
    const head = script.slice(Math.max(0, handler.start - 400), handler.start);
    return /\(\s*([A-Za-z_$][\w$]*)[^()]*\)\s*\{\s*$/.exec(head)?.[1] ?? null;
  }
  return /^\s*(?:async\s+)?(?:function\b[^(]*\(\s*([A-Za-z_$][\w$]*)|\(\s*([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*=>)/.exec(handler.text)
    ?.slice(1).find((name) => name !== undefined) ?? null;
}

/**
 * A path a binding on the page writes by path (`wcs/getter-untracked-read` is an error when a getter reads it, or
 * below it, through a plain property access). `path` may hold `*` (a row's relative path in a `for:`).
 */
export interface BindingWrite {
  readonly path: string;
  /** The binding as written (`...: monthFetch`, `value: form.name`). */
  readonly binding: string;
  readonly tag: string;
  /**
   * false: `value:` / `checked:` on a custom element the lint has no contract for (a page's own element, `<yen-input>`)
   * — it writes back when the element declares that output, which the lint cannot see here. Only the row-field rule
   * takes these, as a warning's evidence.
   */
  readonly certain: boolean;
}

export interface WrittenPathRecord {
  readonly path: string;
  readonly inclusive: boolean;
  readonly script: boolean;
}

/**
 * A written path (a numeric segment read as `*`) under the list's rows — the first `tracked` segments of `segments` —
 * that is the read `segments`, above it (a row replaced: `incomes.0`) or below it; the path as written, or undefined.
 */
export function writtenUnderRows(
  segments: readonly string[],
  tracked: number,
  written: readonly WrittenPathRecord[],
): string | undefined {
  return written.find(({ path, inclusive, script }) => {
    // (a script's write; an inclusive one is a volume's mount path, not a row's field)
    if (!script || inclusive) return false;
    const w = path.split('.').map((s) => (/^\d+$/.test(s) ? '*' : s));
    if (w.length <= tracked) return false;
    const common = Math.min(w.length, segments.length);
    for (let i = 0; i < common; i++) if (w[i] !== segments[i]) return false;
    return true;
  })?.path;
}

/**
 * The write in `writes` that sets the read `segments` or one of its ancestors below the tracked path (the first
 * `tracked` segments). A `*` in a written path stands for a numeric segment of the read.
 */
export function boundWriteOf(segments: readonly string[], tracked: number, writes: readonly BindingWrite[]): BindingWrite | undefined {
  return writes.find((write) => {
    const written = write.path.split('.');
    if (written.length <= tracked || written.length > segments.length) return false;
    return written.every((s, i) => s === segments[i] || (s === '*' && /^\d+$/.test(segments[i])));
  });
}

/**
 * The paths the bindings on the page write by path — what makes `wcs/getter-untracked-read` certain. Narrower than
 * collectNestedWriteRoots (the warning's evidence): only a binding the runtime writes back with, read as the runtime
 * plans it.
 */
export function collectBindingWrites(html: string, bindAttrName: string): BindingWrite[] {
  const out: BindingWrite[] = [];
  // the runtime reads nothing in a `data-wcs-ignore` element as bindings
  const ignored = findIgnoredRanges(html, bindAttrName);
  for (const attr of findAllBindAttributes(html, bindAttrName)) {
    if (ignored.some(([start, end]) => attr.valueStart >= start && attr.valueStart < end)) continue;
    const tag = attr.tagName ?? '';
    const contract = BUILTIN_TAGS[tag];
    const outputs = contract?.hasWcBindable === true ? contract.properties : null;
    const bindings = parseBindTextWithPositions(attr.value);
    bindings.forEach((binding, index) => {
      const parsed = binding.parsed;
      if (parsed === null || binding.pathRange === null) return;
      let path = parsed.statePathName;
      if (path.startsWith('.')) {
        const at = attr.valueStart + binding.pathRange.start;
        const list = getRowShorthandForPath(html, at, bindAttrName) === null
          ? null
          : getResolvedForListPath(html, at, bindAttrName);
        if (list === null) return;
        path = path === '.' ? `${list}.*` : `${list}.*.${path.slice(1)}`;
      }
      const write = (written: string, certain = true): void => {
        out.push({ path: written, binding: binding.exprText, tag, certain });
      };
      if (parsed.bindingType === 'spread') {
        if (outputs === null) return;
        const later = new Set(bindings.slice(index + 1).flatMap((b) => (b.parsed?.bindingType === 'prop' ? [b.parsed.propName] : [])));
        for (const output of outputs) if (!later.has(output)) write(`${path}.${output}`);
        return;
      }
      if (parsed.propModifiers.includes('ro')) return;
      if (parsed.bindingType === 'radio' || parsed.bindingType === 'checkbox') {
        write(path);
      } else if (parsed.bindingType === 'prop'
        && (writesBack(attr, parsed.propName, parsed.propName) || outputs?.includes(parsed.propName) === true)) {
        write(path);
      } else if (parsed.bindingType === 'prop' && contract === undefined && tag.includes('-') && TWO_WAY_PROPS.has(parsed.propName)) {
        write(path, false);
      }
    });
  }
  return out;
}

/**
 * テンプレートリテラルのキーを、置換を `*` に読み替えたパスにする（`` `cart.${i}.quantity` `` →
 * `cart.*.quantity`）。段の一部だけの置換・`$` 始まり（API 名前空間）・入れ子の置換は読めないので null。
 */
function templateKeyPath(raw: string): string | null {
  if (raw.includes('`')) return null;
  const path = raw.replace(/\$\{[^{}]*\}/g, '*');
  return TEMPLATE_KEY_PATH.test(path) ? path : null;
}

/**
 * `<rootName>["a.b"] = …` / `++<rootName>["a.b"]` およびテンプレートリテラル版を走査し、
 * 書き込まれたパスを `onPath` へ報告する（`this` と `$on` の state 引数で共通利用）。
 */
function collectBracketWrites(
  content: string,
  scanPart: string,
  baseOffset: number,
  rootName: string,
  onPath: (path: string) => void,
): void {
  const escaped = rootName.replace(/\$/g, '\\$');
  const bracket = `\\b${escaped}\\s*(?:\\?\\.)?\\s*\\[\\s*["']([^"']+)["']\\s*\\]`;
  const template = `\\b${escaped}\\s*(?:\\?\\.)?\\s*\\[\\s*` + '`([^`]*)`' + String.raw`\s*\]`;
  for (const [pattern, quote, isTemplate] of [[bracket, /["']/, false], [template, /`/, true]] as const) {
    for (const regex of [new RegExp(`${pattern}${ASSIGN_TAIL}`, 'g'), new RegExp(`${PRE_INCDEC}${pattern}`, 'g')]) {
      let match: RegExpExecArray | null;
      while ((match = regex.exec(scanPart)) !== null) {
        const keyStart = baseOffset + match.index + match[0].search(quote) + 1;
        const raw = content.slice(keyStart, keyStart + match[1].length);
        const path = isTemplate ? templateKeyPath(raw) : raw;
        if (path !== null) onPath(path);
      }
    }
  }
}

/**
 * 入れ子書き込みの証拠があるルート（およびその全接頭辞）を集める。値は証拠になった書き込みの
 * パス（最初に見つけたもの。メッセージの例に使う）。
 * `wcs/getter-untracked-read` と `wcs/input-nested-write` の両ゲートが共有する。
 */
export function collectNestedWriteRoots(
  html: string,
  stateTagName: string,
  bindAttrName: string,
  blocks: readonly { content: string; mountPath: string | null }[],
  /** The written paths themselves, each once (`inclusive`: and everything under it). */
  written: WrittenPathRecord[] = [],
  getRefIndex?: () => IReferenceIndex,
): Map<string, string> {
  const roots = new Map<string, string>();
  let script = false;
  const addPrefixes = (path: string, inclusive: boolean): void => {
    written.push({ path, inclusive, script });
    const segments = path.split('.');
    const last = inclusive ? segments.length : segments.length - 1;
    const example = inclusive ? `${path}.*` : path;
    for (let i = 1; i <= last; i++) {
      const prefix = segments.slice(0, i).join('.');
      if (!roots.has(prefix)) roots.set(prefix, example);
    }
  };

  // HTML 側。組み込みタグの範囲を先に取り、出現のオフセットで所属タグを引く
  const tags = findBuiltinTagOccurrences(html).map((occ) => ({
    contract: BUILTIN_TAGS[occ.tagName],
    start: occ.tagStart,
    end: occ.attrsStart + occ.attrsText.length,
  }));
  const index = getRefIndex ? getRefIndex() : buildReferenceIndex(html, { bindAttribute: bindAttrName, stateTagName });
  for (const occ of index.occurrences) {
    if (occ.kind !== 'path' || occ.source !== 'attribute') continue;
    let path = occ.path;
    if (path.startsWith('.')) {
      const list = getRowShorthandForPath(html, occ.pathRange.start, bindAttrName) === null
        ? null
        : getResolvedForListPath(html, occ.pathRange.start, bindAttrName);
      if (list === null) continue;
      path = path === '.' ? `${list}.*` : `${list}.*.${path.slice(1)}`;
    }
    if (occ.bindingType === 'spread') { addPrefixes(path, true); continue; }
    if (occ.bindingType === 'radio' || occ.bindingType === 'checkbox') { addPrefixes(path, false); continue; }
    if (occ.bindingType !== 'prop' || occ.propName === null) continue;
    if (TWO_WAY_PROPS.has(occ.propName)) { addPrefixes(path, false); continue; }
    const at = occ.exprRange.start;
    const tag = tags.find((t) => t.start <= at && at <= t.end);
    if (tag?.contract?.hasWcBindable && tag.contract.properties.includes(occ.propName)) addPrefixes(path, false);
  }

  // script 側
  script = true;
  for (const block of blocks) {
    if (block.mountPath !== null) addPrefixes(block.mountPath, true);
    const scan = maskCommentsAndStrings(block.content);
    collectBracketWrites(block.content, scan, 0, 'this', (path) => addPrefixes(path, false));
    // `$on` のハンドラは state を第 1 引数で受ける（`handler(state, event)`）: `state["board.cards"] = …` も同じ証拠
    for (const handler of analyzeOnHandlerSources(block.content)) {
      const param = onHandlerStateParam(block.content, handler);
      if (param === null) continue;
      const part = scan.slice(handler.start, handler.start + handler.text.length);
      collectBracketWrites(block.content, part, handler.start, param, (path) => addPrefixes(path, false));
    }
    API_CALL.lastIndex = 0;
    let call: RegExpExecArray | null;
    while ((call = API_CALL.exec(scan)) !== null) {
      const api = call[1];
      if (api === 'getAll') continue;
      const parsed = splitCallArgs(block.content, call.index + call[0].length);
      if (parsed === null) continue;
      API_CALL.lastIndex = parsed.end;
      const path = parsed.args.length > 0 ? literalString(parsed.args[0]) : null;
      if (path === null) continue;
      if (api === 'setAll' || api === 'update' || parsed.args.length >= 3) addPrefixes(path, false);
    }
  }
  return roots;
}
