/**
 * bindingValidator.ts
 *
 * HTML 内の data-wcs バインディング式を検証し、診断情報を生成する。
 *
 * 検証項目:
 * - パスが状態定義に存在するか
 * - フィルタ名が組み込みフィルタに存在するか
 */

import { splitBindTexts } from '@wcstack/state/parser';
import { createTemplateTester, extractAttribute, findStartTagRegions, type WcsStateInfo } from '../language/htmlParse.js';
import { indexOfOutsideQuotes, splitOutsideQuotes } from '../core/parser/quoteAware.js';
import { BUILTIN_FILTERS, type FilterInfo } from './completionData.js';
import { nativeCommandsOf, STRUCTURAL_BINDING_TYPE_SET } from './wcsManifest.js';
import { misspeltProperty, nativePropertiesOf, notCallable, wrongForBoolean, wrongForNumber } from './nativeProperties.js';
import { pathSuggestion, suggestion } from './suggestion.js';
import { analyzeCallableBodies, mergeSchemaCandidates, type PathCandidate } from './stateAnalyzer.js';
import { getStatePathIndex, isUnresolvedPath, readStateScript, type FileReader } from './statePathResolver.js';
import {
  isInsideForTemplate, getRowShorthandForPath, countWildcardSegments, getResolvedForListPath, rankOfForList,
  findOtherListWildcard, analyzeElementContexts, isForBindingRefused,
} from './forContext.js';
import { readsEventCurrentTarget } from './scriptAst.js';
import { WcsDiagnosticCode, type WcsDiagnosticCodeValue } from '../core/diagnostics.js';
import { getMessages, type WcsMessageCatalog, type ExpectedTypeKind } from '../core/messages.js';
import { resolveSchemaPath } from '../core/sidecar/schemaSubset.js';
import type { JsonSchemaNode } from '../core/sidecar/types.js';
import { collectRecursionSpecs, hasRecursionWildcard, matchesRecursion } from './recursionPaths.js';
import { candidateKeyOf, classifyIndexParam, hasIndexSegment, hasUnsafeSegment, isIndexSegment, MAX_INDEX_PARAM, toWildcardForm } from './indexPath.js';
import { removedFilterMessage } from './removedNames.js';
import { booleanAttributeText } from './attributeValues.js';
import { boundMembers, createContractLookup, initModifier, memberRole, type ElementContract } from './elementMembers.js';
import { documentDeclaresNoTokens, type TokenKey } from './tokenDeclarations.js';

/** フィルタ名 → FilterInfo のマップ */
const filterMap = new Map<string, FilterInfo>(BUILTIN_FILTERS.map(f => [f.name, f]));

/**
 * イベント束縛（`on*:`）だけが読む修飾子（manifest の `syntax.modifiers.flags` にある）。`direct` は 4.0 の
 * 「委譲しない」で、5.0 では既定と同じ（受け付けるだけ）。`delegate` は 5.0 の委譲の opt-in（delegation の後付け）。
 */
const DIRECT_MODIFIER = 'direct';
const DELEGATE_MODIFIER = 'delegate';
const EVENT_ONLY_MODIFIERS = [DIRECT_MODIFIER, DELEGATE_MODIFIER] as const;

/**
 * 左辺（`onclick#prevent,direct`）の修飾子リストにある `name` の、左辺の中での位置。無ければ -1。
 * 修飾子は `#` の後ろのカンマ区切り（正本パーサの propModifiers と同じ切り方）。
 */
function modifierOffset(property: string, name: string): number {
  const hash = property.indexOf('#');
  if (hash === -1) return -1;
  let offset = hash + 1;
  for (const raw of property.slice(hash + 1).split(',')) {
    if (raw.trim() === name) return offset + raw.indexOf(name);
    offset += raw.length + 1;
  }
  return -1;
}

/** 5.0 で外れた `#sync=`（`call` / `connect`）のキー。manifest の `syntax.modifiers.keyValue` にはもう無い。 */
const SYNC_MODIFIER_KEY = 'sync';

/**
 * 左辺の修飾子リストにある、キーが `key` の `key=value` 修飾子（trim した原文と、左辺の中での位置）。無ければ null。
 * キーの前後の空白は、ランタイム（state の dom/plan.ts の flags）と同じく読み飛ばす（`sync = connect`）。
 */
function keyValueModifier(property: string, key: string): { text: string; at: number } | null {
  const hash = property.indexOf('#');
  if (hash === -1) return null;
  let offset = hash + 1;
  for (const raw of property.slice(hash + 1).split(',')) {
    const eq = raw.indexOf('=');
    if (eq !== -1 && raw.slice(0, eq).trim() === key) {
      const text = raw.trim();
      return { text, at: offset + raw.indexOf(text) };
    }
    offset += raw.length + 1;
  }
  return null;
}

/** 束縛の左辺（`onclick#prevent,direct`）の修飾子（`#` の後ろのカンマ区切り、trim 済み）。 */
function modifiersOf(property: string): string[] {
  const hash = property.indexOf('#');
  if (hash === -1) return [];
  return property.slice(hash + 1).split(',').map((m) => m.trim()).filter((m) => m.length > 0);
}

/** 左辺から修飾子 `name` を外した形（`onclick` + [`prevent`, `delegate`] → `onclick#prevent`。残りが無ければ `onclick`）。 */
function withoutModifier(property: string, modifiers: readonly string[], name: string): string {
  const rest = modifiers.filter((m) => m !== name);
  return rest.length === 0 ? property : `${property}#${rest.join(',')}`;
}

/**
 * 5.0 の `on*#delegate:` を root へ委譲するイベント（delegation の後付け `features/delegation.ts` の `BUBBLING` の写し。
 * manifest には無いので、`__tests__/delegatedCurrentTarget.test.ts` が src と突き合わせる）。これ以外のイベントは
 * `#delegate` を書いても要素にリスナーを付けるので、`currentTarget` は要素のまま。5.0 は `#delegate` の無い `on*:` を
 * どれも要素で聞く（4.x はこの型を既定で委譲した）。
 */
export const DELEGATED_EVENTS: ReadonlySet<string> = new Set([
  'click', 'dblclick', 'input', 'change', 'submit', 'keydown', 'keyup', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
]);

/**
 * カスタム要素が自分で dispatch しうるイベント。bubbles しない dispatch は委譲の後付けも要素で聞く
 * （`features/delegation.ts` の delegateTo）ので、`currentTarget` がどちらになるか静的に決まらない。
 */
const CUSTOM_ELEMENT_OWN_EVENTS: ReadonlySet<string> = new Set(['input', 'change', 'submit']);

/** router のリンク（既定のタグ名）。ホストは `display: none` で、`on*:` のハンドラは走らない（bindingHostValidator.ts）。 */
const LINK_TAG = 'wcs-link';

/** 要素の置かれた文脈で決まる検査の候補（offset は束縛属性の値の開始 — analyzeElementContexts に渡す）。 */
interface ElementSiteCandidate {
  readonly offset: number;
  readonly start: number;
  readonly end: number;
  /**
   * 文面に出す左辺。outerHTML / outerText は名前（明示のプロパティ形の `.` を外す）、委譲されるイベントは
   * 書き換え先（書かれた修飾子から `delegate` を外した形）
   */
  readonly property: string;
}

/**
 * The methods of the page's states that read `currentTarget` from their event parameter (the first) synchronously
 * (scriptAst.ts's readsEventCurrentTarget), as handler names: the root state's (`pick`) and the volumes' under
 * their mount path (`cart.pick` — 4.0 grafts a volume's methods there and invokes `onclick: cart.pick` like a root
 * method, so under delegation `currentTarget` is the root too). States inside a `<template>` (a declarative shadow
 * root, a DCC) are another root's — the document's bindings do not call them. A script without the spelling
 * `currentTarget` is not analyzed. Only method shorthands are read (a function in a data property is not). The root's
 * `src=` is not read; a volume's is, through the reader the path checks use (`.js` tries the same-named `.ts`).
 */
function collectCurrentTargetHandlers(
  elements: readonly WcsStateInfo[],
  html: string,
  fileReader: FileReader | undefined,
): ReadonlySet<string> {
  const names = new Set<string>();
  forEachStateMethod(elements, html, fileReader, 'currentTarget', (name, params, body) => {
    if (readsEventCurrentTarget(params, body)) names.add(name);
  });
  return names;
}

/**
 * Calls `fn` with each method shorthand of the page's states (handler name, parameter list, body). A script without
 * `spelling` is skipped (null: none is). States inside a `<template>` and bound components are another root's.
 */
function forEachStateMethod(
  elements: readonly WcsStateInfo[],
  html: string,
  fileReader: FileReader | undefined,
  spelling: string | null,
  fn: (name: string, params: string, body: string) => void,
): void {
  let insideTemplate: ((offset: number) => boolean) | null = null;
  for (const element of elements) {
    if (element.bindComponent) continue;
    const volume = element.mountPath;
    // the scripts that can declare the methods: the inline ones, or a volume's `src=` (the runtime reads one source)
    let scripts = element.scriptBlocks.map((block) => block.content);
    if (scripts.length === 0 && volume !== null && element.srcAttr !== undefined && fileReader !== undefined) {
      const script = readStateScript(element.srcAttr, fileReader);
      if (script !== undefined) scripts = [script];
    }
    if (spelling !== null) scripts = scripts.filter((script) => script.includes(spelling));
    if (scripts.length === 0) continue;
    if ((insideTemplate ??= createTemplateTester(html))(element.tagStart)) continue;
    for (const script of scripts) {
      for (const callable of analyzeCallableBodies(script)) {
        if (callable.kind !== 'method' || callable.params === undefined || (spelling !== null && !callable.body.includes(spelling))) continue;
        // (the parameter list as the analyzer read it — a TypeScript return type may stand between it and the body)
        fn(volume === null ? callable.name : `${volume}.${callable.name}`, callable.params, callable.body);
      }
    }
  }
}

/** 診断情報 */
export interface BindingDiagnostic {
  /** 安定した診断 code（IDE / CI 一致の要）。 */
  code: WcsDiagnosticCodeValue;
  /** HTML 内のオフセット（開始） */
  start: number;
  /** HTML 内のオフセット（終了） */
  end: number;
  /** メッセージ */
  message: string;
  /** 重大度: 'error' | 'warning' | 'info' */
  severity: 'error' | 'warning' | 'info';
}

/**
 * HTML 内の全バインド属性を検証して診断情報を返す。
 *
 * @param html - HTML 全文
 * @param attrName - バインド属性名（例: "data-wcs"）
 * @param applicationSchema - 単一ツリーの stateSchema（sidecar manifest — v2）。宣言されていれば
 *   未存在パスが `wcs/path-nonexistent`（error）になり、`for:` の型不一致は
 *   `wcs/path-type-mismatch`（error）になる。同じパスの typeHint は schema が勝つ（D12）。
 */
export function validateBindings(
  html: string,
  attrName: string,
  stateTagName: string = 'wcs-state',
  locale?: string,
  fileReader?: FileReader,
  applicationSchema?: JsonSchemaNode,
): BindingDiagnostic[] {
  const diagnostics: BindingDiagnostic[] = [];
  const msgs = getMessages(locale);

  // 状態パスを収集（state 名ごとに分類）。schema 由来の候補は補完・型期待用に合流させる
  // （同一パスは schema 優先）。存在判定は候補集合ではなく resolveSchemaPath で行う（下記）。
  // The parts in a state the validator could not read (an unreadable volume's subtree, …) — see the verdict below
  const pathIndex = getStatePathIndex(html, stateTagName, fileReader, attrName);
  const statePaths = mergeSchemaCandidates(pathIndex.paths, applicationSchema);

  // バインド属性を全て検出
  const attrs = findAllBindAttributes(html, attrName);

  // 要素の置かれた文脈（行・枝の中か・自前の state を持つ template の中か）で決まる検査は、候補を集めてから
  // ループの後で 1 回の走査（analyzeElementContexts）にまとめて判定する — 束縛ごとに文書を数え直さない
  const outerCandidates: ElementSiteCandidate[] = [];
  const currentTargetCandidates: (ElementSiteCandidate & { eventName: string; handler: string })[] = [];
  // 委譲されるイベントのハンドラのうち、イベント引数の `currentTarget` を読むメソッド（遅延収集）
  let currentTargetHandlers: ReadonlySet<string> | null = null;
  const getCurrentTargetHandlers = (): ReadonlySet<string> => {
    currentTargetHandlers ??= collectCurrentTargetHandlers(pathIndex.elements, html, fileReader);
    return currentTargetHandlers;
  };
  // A token named in a binding while no state of the document declares any (no `$commandTokens` / `$eventTokens` key,
  // in states read in full — tokenDeclarations.ts): whether the binding is one a state binds is judged after the loop
  const absentTokenCandidates: { offset: number; start: number; end: number; message: string; severity: 'error' | 'warning' }[] = [];
  const noTokens: Partial<Record<TokenKey, boolean>> = {};
  const declaresNoTokens = (key: TokenKey): boolean => (noTokens[key] ??= documentDeclaresNoTokens(html, pathIndex.elements, key));
  // the members of the document's custom elements (the built-in tags' catalog, the page's own declarations)
  const contractOf = createContractLookup(html, fileReader);

  for (const attr of attrs) {
    const bindings = splitBindingExpressions(attr.value);

    // 構造ディレクティブ（for/if/elseif/else）の単独バインディング検査。ランタイム
    // （parseBindTextsForElement.ts）は違反を raiseError で落とす ＝ ページ初期化ごと
    // 止まるため error。判定はランタイムと同値に保つ: 空要素の数え方（trim 後に
    // 非空のみ）に加え、構造判定は **修飾子分離より前の完全一致**（`for#x` は
    // ランタイムでは構造でなく通常 prop になるため、`#` を剥がしてはならない）。
    const nonEmptyCount = bindings.filter(b => b.trim().length > 0).length;
    if (nonEmptyCount > 1) {
      let scanPos = 0;
      for (const b of bindings) {
        const colon = indexOfOutsideQuotes(b, ':');
        const prop = (colon === -1 ? b : b.slice(0, colon)).trim();
        if ((STRUCTURAL_BINDING_TYPE_SET as ReadonlySet<string>).has(prop)) {
          const leading = b.length - b.trimStart().length;
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: attr.valueStart + scanPos + leading,
            end: attr.valueStart + scanPos + b.trimEnd().length,
            message: msgs.structuralMustBeSingle(prop),
            severity: 'error',
          });
        }
        scanPos += b.length + 1;
      }
    }

    let pos = 0;

    for (const [bindingIndex, binding] of bindings.entries()) {
      const bindingStart = attr.valueStart + pos;

      // パスとフィルタを抽出
      const parsed = parseBindingExpression(binding);

      // パス検証（v2: 1 root 1 ツリー — スコープは無い）
      const scopedPaths = statePaths;
      const scopedPathSet = new Set(scopedPaths.map(p => p.path));
      const propNoMod = parsed.property.replace(/#.*$/, '').trim();

      // A `for:` the canonical parser refuses with `[wcs/binding-syntax]` (`for: items|take(2)` — #121) is reported by
      // bindingSyntaxValidator alone: it is refused as a whole, so no path, filter or type check is stacked on it
      // (as on a path refused with #120). `if:` / `elseif:` keep their checks
      if (propNoMod === 'for' && isForBindingRefused(binding)) {
        pos += binding.length + 1;
        continue;
      }

      // `#direct`（4.0）と `#delegate`（5.0）はイベント束縛（`on*:`）だけが読む。それ以外（プロパティ・
      // `eventToken.*`・明示のプロパティ形 `.onclick:`）ではランタイムが黙って無視する。
      if (!propNoMod.startsWith('on')) {
        for (const name of EVENT_ONLY_MODIFIERS) {
          const at = modifierOffset(parsed.property, name);
          if (at === -1) continue;
          const leading = binding.length - binding.trimStart().length;
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: bindingStart + leading + at,
            end: bindingStart + leading + at + name.length,
            message: msgs.eventModifierNotEvent(name, propNoMod),
            severity: 'warning',
          });
        }
      }

      const leadingSpace = binding.length - binding.trimStart().length;

      // `#sync=call` / `#sync=connect` は 5.0 で外れた: 要素は、行や枝の中でも、束ねる時には接続済みで、値はその時に
      // 読まれる。5.0 の state は知らない修飾子（#33）として束縛を計画するときに拒み、ページの初期化が失敗する。修飾子を
      // 取らない左辺（構造の for / if / elseif / else と spread）は正本パーサが拒む（bindingSyntaxValidator）ので、重ねない
      if (!(STRUCTURAL_BINDING_TYPE_SET as ReadonlySet<string>).has(propNoMod) && propNoMod !== '...') {
        const sync = keyValueModifier(parsed.property, SYNC_MODIFIER_KEY);
        if (sync !== null) {
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: bindingStart + leadingSpace + sync.at,
            end: bindingStart + leadingSpace + sync.at + sync.text.length,
            message: msgs.syncModifierRemoved(sync.text),
            severity: 'error',
          });
        }
      }

      // `attr.on*:` はハンドラを文字列で書き、ブラウザがそれをコードとして実行する。5.0 の state は束縛を計画するときに
      // 拒む（script-guard の後付け。全部入りの入口に入る — `[wcs/template-syntax]` でページの初期化が失敗する）。
      // 判定はランタイムと同じ（`attr.` の後が `on` と文字だけ）。4.34 は wcs/v5-migration（info）で予告した
      if (/^attr\.on[a-z]+$/i.test(propNoMod)) {
        diagnostics.push({
          code: WcsDiagnosticCode.TemplateSyntax,
          start: bindingStart + leadingSpace,
          end: bindingStart + leadingSpace + propNoMod.length,
          message: msgs.attrHandler(propNoMod.slice('attr.'.length)),
          severity: 'error',
        });
      }

      // 要素そのものを置き換える束縛（`outerHTML:` / `outerText:`）は、for / if テンプレートの中に
      // 置けない — 行や枝はノードを位置で持つ（4.0 は初期化で `[wcs/template-syntax]` #203 を投げる）。
      // 明示のプロパティ形（`.outerHTML:`）も同じ（ランタイムはドットを外した名前で判定する）。行や枝の中に
      // あるかは、ループの後でまとめて判定する（`class.outerHTML:` は対象外）
      {
        const outerName = propNoMod.startsWith('.') ? propNoMod.slice(1) : propNoMod;
        if (outerName === 'outerHTML' || outerName === 'outerText') {
          outerCandidates.push({
            offset: attr.valueStart,
            start: bindingStart + leadingSpace,
            end: bindingStart + leadingSpace + propNoMod.length,
            property: outerName,
          });
        }
      }

      // root へ委譲するイベントの束縛（5.0 の `onclick#delegate: select`）で、ハンドラのメソッドが
      // イベント引数の `currentTarget` を読む（要素ではなく root になる）。カスタム要素の `input` / `change` /
      // `submit` は対象外 — コンポーネントが自分で bubbles しない dispatch をすると、委譲の後付けはそれを要素で聞くので、
      // どちらになるかが静的に決まらない（ネイティブの bubbling は root で聞く）。自前の state を持つ template の中かは後で判定する。
      // `#delegate` の無い `on*:` は 5.0 では要素で聞くので、`currentTarget` は要素（4.x はこの型を既定で委譲した）。
      // The handler is a method name: the root's (`pick`) or a volume's (`cart.pick`); `$command.<name>` is not a method
      if (propNoMod.startsWith('on') && parsed.path !== null) {
        const eventName = propNoMod.slice(2);
        const handler = parsed.path.trim();
        const modifiers = modifiersOf(parsed.property);
        // (`<form data-wcs="onsubmit: login">` without `#prevent` was wcs/submit-without-prevent, an error, up to 4.x:
        // the browser sent the form too. 5.0's `onsubmit:` keeps it from sending a form that names neither where nor
        // how — state's dom/plan.ts `sends` — and one that names either is meant to be sent, so the rule is gone)
        // (not on a `<wcs-link>`: its handler never runs — `wcs/link-handler` says so, and taking `#delegate` off would not help)
        if (DELEGATED_EVENTS.has(eventName)
          && modifiers.includes(DELEGATE_MODIFIER)
          && attr.tagName !== undefined
          && attr.tagName !== LINK_TAG
          && !(attr.tagName.includes('-') && CUSTOM_ELEMENT_OWN_EVENTS.has(eventName))
          && /^[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*$/.test(handler)
          && getCurrentTargetHandlers().has(handler)) {
          currentTargetCandidates.push({
            offset: attr.valueStart,
            start: bindingStart + leadingSpace,
            end: bindingStart + leadingSpace + propNoMod.length,
            // 書き換え先の左辺: 書かれた修飾子から `delegate` を外す（`onclick#prevent,delegate` → `onclick#prevent`、
            // `onclick#delegate` → `onclick`）
            property: withoutModifier(propNoMod, modifiers, DELEGATE_MODIFIER),
            eventName,
            handler,
          });
        }
      }

      // スプレッド `...: target` — フィルタ禁止・ターゲット必須（parseBindTextsForElement.ts と対応）。
      // ターゲット自体は通常の state パスなので、存在検証は共通ロジックに流す。
      if (propNoMod === '...') {
        for (const filter of parsed.filters) {
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: bindingStart + filter.offset,
            end: bindingStart + filter.offset + filter.name.length,
            message: msgs.spreadFilterNotAllowed(),
            severity: 'error',
          });
        }
        if (!parsed.path || parsed.path.trim() === '') {
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: bindingStart,
            end: bindingStart + binding.length,
            message: msgs.spreadTargetRequired(),
            severity: 'error',
          });
        }
      }

      // event-token バインディング `eventToken.<prop>: <tokenName>` — 右辺は state パスではなく
      // $eventTokens 宣言名（eventTokenHandler.ts）。トークン名の検証のみ行い、以降はスキップ。
      if (propNoMod.startsWith('eventToken.')) {
        const tokenNames = new Set(
          scopedPaths.filter(p => p.kind === 'eventToken').map(p => p.path),
        );
        const tokenName = parsed.path?.trim() ?? '';
        if (tokenName && tokenNames.size > 0 && !tokenNames.has(tokenName)) {
          const pathOffset = binding.indexOf(parsed.path!);
          const pathStart = bindingStart + pathOffset;
          diagnostics.push({
            code: WcsDiagnosticCode.TokenUndeclared,
            start: pathStart,
            end: pathStart + tokenName.length,
            message: msgs.eventTokenUndeclared(tokenName),
            severity: 'warning',
          });
        } else if (tokenName && tokenNames.size === 0 && declaresNoTokens('$eventTokens')) {
          // no `$eventTokens` at all: the runtime has no such token either, and logs #1301 each time the event fires
          const pathStart = bindingStart + binding.indexOf(parsed.path!);
          absentTokenCandidates.push({
            offset: attr.valueStart,
            start: pathStart,
            end: pathStart + tokenName.length,
            message: msgs.eventTokensAbsent(tokenName),
            severity: 'warning',
          });
        }
        pos += binding.length + 1;
        continue;
      }

      // command-token バインディング `command.<method>: $command.<name>`（dom/wc.ts の attachCommand）。
      // 右辺と、ネイティブ要素のメソッドを検証し、以降はスキップ。
      const commandNames = new Set(
        scopedPaths.filter(p => p.kind === 'command').map(p => p.path),
      );
      if (propNoMod.startsWith('command.')) {
        // ネイティブ要素（名前にハイフンが無い）が呼べるのは native-commands 後付けの表（manifest の
        // nativeCommands）のメソッドだけ — 表に無ければランタイムは #1205 で初期化に失敗する。
        // カスタム要素は自分の wcBindable で宣言する（組み込みの wcs-* は ioNodeValidator が見る）
        const allowed = attr.tagName !== undefined && !attr.tagName.includes('-') ? nativeCommandsOf(attr.tagName) : null;
        const method = propNoMod.slice('command.'.length);
        if (allowed !== null && !allowed.includes(method)) {
          const methodStart = bindingStart + binding.indexOf('command.') + 'command.'.length;
          diagnostics.push({
            code: WcsDiagnosticCode.TokenMisconfigured,
            start: methodStart,
            end: methodStart + method.length,
            message: msgs.nativeCommandUnknown(method, attr.tagName!, allowed.join(', ')) + suggestion(method, allowed, msgs),
            severity: 'error',
          });
        }
        const tokenPath = parsed.path?.trim() ?? '';
        if (tokenPath) {
          const pathOffset = binding.indexOf(parsed.path!);
          const pathStart = bindingStart + pathOffset;
          if (!tokenPath.startsWith('$command.')) {
            diagnostics.push({
              code: WcsDiagnosticCode.TokenMisconfigured,
              start: pathStart,
              end: pathStart + tokenPath.length,
              message: msgs.commandRhsFormat(),
              // ランタイムは束縛の計画で #1201 として throw し、root では初期化が失敗する
              severity: 'error',
            });
          } else if (commandNames.size > 0 && !commandNames.has(tokenPath)) {
            diagnostics.push({
              code: WcsDiagnosticCode.TokenUndeclared,
              start: pathStart,
              end: pathStart + tokenPath.length,
              message: msgs.commandTokenUndeclared(tokenPath),
              // ランタイムは取り付けで #1302 として throw し、root では初期化が失敗する
              // （eventToken. と `on*: $command.x` はイベントのたびに #1301 / #1302 を記録するだけなので warning のまま）
              severity: 'error',
            });
          } else if (commandNames.size === 0 && declaresNoTokens('$commandTokens')) {
            // no `$commandTokens` at all: #1302 all the same — the contacts README's Quick Start as it was (stamp-rally)
            absentTokenCandidates.push({
              offset: attr.valueStart,
              start: pathStart,
              end: pathStart + tokenPath.length,
              message: msgs.commandTokensAbsent(tokenPath, tokenPath.slice('$command.'.length)),
              severity: 'error',
            });
          }
        }
        pos += binding.length + 1;
        continue;
      }

      // `on*: $command.<name>` emits the token when the event fires. An undeclared name is not a missing path: the
      // runtime reports `[wcs/token-undeclared]` (#1302) each time the event fires, and the page still initializes —
      // so the runtime's code, and a warning (it was `wcs/binding-path-missing` with this text)
      const emitsCommand = propNoMod.startsWith('on') && (parsed.path?.trim().startsWith('$command.') ?? false);
      if (emitsCommand) {
        const tokenPath = parsed.path!.trim();
        const pathStart = bindingStart + binding.indexOf(parsed.path!);
        if (commandNames.size > 0) {
          if (!commandNames.has(tokenPath) && !isUnresolvedPath(tokenPath, pathIndex.scopes)) {
            diagnostics.push({
              code: WcsDiagnosticCode.TokenUndeclared,
              start: pathStart,
              end: pathStart + tokenPath.length,
              message: msgs.commandTokenUndeclared(tokenPath),
              severity: 'warning',
            });
          }
        } else if (declaresNoTokens('$commandTokens')) {
          absentTokenCandidates.push({
            offset: attr.valueStart,
            start: pathStart,
            end: pathStart + tokenPath.length,
            message: msgs.commandTokensAbsent(tokenPath, tokenPath.slice('$command.'.length)),
            severity: 'warning',
          });
        }
      }

      if (parsed.path && scopedPaths.length > 0) {
        const pathTrimmed = parsed.path.trim();
        if (pathTrimmed && !isLiteral(pathTrimmed)) {
          // 省略パスの場合は展開してから検証
          // (not under a for the parser refuses — getRowShorthandForPath: those rows never exist)
          let checkPath = pathTrimmed;
          if (pathTrimmed.startsWith('.')) {
            const forPath = getRowShorthandForPath(html, attr.valueStart, attrName);
            if (forPath && !forPath.startsWith('.')) {
              // 単独の `.` は行そのもの＝`<forPath>.*`（末尾に区切りは付かない）。
              // ランタイム: state/src/structural/expandShorthandPaths.ts
              checkPath = pathTrimmed === '.'
                ? `${forPath}.*`
                : `${forPath}.*.${pathTrimmed.slice(1)}`;
            } else {
              checkPath = ''; // 展開できない場合はスキップ
            }
          }
          // 正本パーサが #120 で拒むパス（`a.__proto__.x`）は bindingSyntaxValidator が `wcs/binding-syntax` で
          // 報告する — 存在の検査を重ねない。パスを指さない右辺（`$command.<名前>`・単独のメソッド名）は対象外
          const refusedByParser = hasUnsafeSegment(pathTrimmed)
            && !pathTrimmed.startsWith('$command.')
            && !(propNoMod.startsWith('on') && !pathTrimmed.includes('.'));
          if (checkPath && !refusedByParser && !emitsCommand) {
            const schema = applicationSchema;
            // `**` はオーサリング層だけの記号（$recursion 宣言・再帰 getter のキー・
            // $getAll / $setAll のパス引数）。data-wcs に書くとランタイムは PathInfo の
            // 不変条件として throw する（`**` を持つ再帰 getter のキーは候補集合に
            // 載っているので、存在検査の**前**に弾かないと素通りしてしまう）。
            // In a state the validator could not read (isUnresolvedPath) nothing is said about a path without a
            // stateSchema. With one, the schema is the contract of the whole tree (volumes' subtrees too) and decides —
            // except for an event handler: the schema carries data only, so it cannot speak to a method there
            const unresolved = isUnresolvedPath(checkPath, pathIndex.scopes);
            const verdict = hasRecursionWildcard(checkPath)
              ? {
                code: WcsDiagnosticCode.RecursionUnsupported,
                message: msgs.recursionUnsupported(checkPath, 'binding'),
                severity: 'error' as const,
              }
              : schema !== undefined && !(unresolved && propNoMod.startsWith('on'))
              ? validateSchemaPathExistence(checkPath, pathTrimmed, scopedPaths, scopedPathSet, commandNames, schema, msgs, unresolved)
              : unresolved
              ? null
              : toMissingVerdict(validatePathExistence(checkPath, pathTrimmed, scopedPaths, scopedPathSet, commandNames, msgs));
            if (verdict) {
              const pathOffset = binding.indexOf(parsed.path);
              const pathStart = bindingStart + pathOffset;
              // a name near the missing one beside it (a top-level key, a member, a row field): name it, as the runtime does
              const near = verdict.code === WcsDiagnosticCode.BindingPathMissing || verdict.code === WcsDiagnosticCode.PathNonexistent
                ? pathSuggestion(checkPath, scopedPaths, msgs)
                : '';
              diagnostics.push({
                code: verdict.code,
                start: pathStart,
                end: pathStart + pathTrimmed.length,
                message: `${verdict.message}${pathTrimmed.startsWith('.') ? msgs.expansionSuffix(checkPath) : ''}${near}`,
                severity: verdict.severity,
              });
            } else if (writesBack(attr, propNoMod, parsed.property)) {
              // a getter without a setter, written back on every edit: the runtime throws each time
              const target = scopedPaths.find((p) => p.path === checkPath);
              if (target !== undefined && target.kind === 'computed' && target.settable !== true) {
                const pathStart = bindingStart + binding.indexOf(parsed.path);
                diagnostics.push({
                  code: WcsDiagnosticCode.PathReadonly,
                  start: pathStart,
                  end: pathStart + pathTrimmed.length,
                  message: msgs.pathReadonlyTwoWay(checkPath, propNoMod),
                  severity: 'error',
                });
              }
            } else {
              // an output of a custom element on a getter without a setter: the element's write is refused — when it
              // is bound (the state fails to initialize) or each time it reports a value (dom/wc.ts attachProperty)
              const contract = contractOf(attr.tagName);
              for (const write of contract === null ? [] : outputWrites(contract, propNoMod, parsed.property, bindings.slice(bindingIndex + 1))) {
                const written = write.member === null ? checkPath : `${checkPath}.${write.member}`;
                const target = scopedPaths.find((p) => p.path === written);
                if (target === undefined || target.kind !== 'computed' || target.settable === true) continue;
                const atInit = write.seeds;
                if (!atInit && !write.listens) continue;
                const pathStart = bindingStart + binding.indexOf(parsed.path);
                diagnostics.push({
                  code: WcsDiagnosticCode.PathReadonly,
                  start: pathStart,
                  end: pathStart + pathTrimmed.length,
                  message: msgs.pathReadonlyOutput(
                    written, attr.tagName!, write.name, atInit, write.twoWay,
                    write.member === null ? undefined : `...: ${pathTrimmed}`,
                  ),
                  severity: 'error',
                });
              }
            }
          }
        }
      }

      // UI パス制約チェック
      if (parsed.path) {
        const pathTrimmed = parsed.path.trim();
        const prop = parsed.property.replace(/#.*$/, '');
        const insideFor = isInsideForTemplate(html, attr.valueStart, attrName);

        // `**` は既に `wcs/recursion-unsupported`（error）で報告済み。`*` を含むので
        // 下のパターンパス検査・階数検査に二重で掛かるが、直す場所は 1 つなので重ねない。
        if (pathTrimmed && !prop.startsWith('on') && !hasRecursionWildcard(pathTrimmed)) {
          // for の外のパターンパス（* を含む）・省略パス・ループの添字は、ランタイムと同じ `wcs/wildcard-rank`
          // （4.0 は初期化で #1401 / #1402 を投げる）。重大度は段数の検査と同じく warning（README の例外 —
          // for のスコープはマークアップから組み立て直すので、どの形でも厳密とは限らない）
          // for 外でパターンパス（* を含む）を使用
          if (!insideFor && pathTrimmed.includes('*')) {
            const pathOffset = binding.indexOf(parsed.path);
            const pathStart = bindingStart + pathOffset;
            diagnostics.push({
              code: WcsDiagnosticCode.WildcardRank,
              start: pathStart,
              end: pathStart + pathTrimmed.length,
              message: msgs.patternPathOutsideFor(pathTrimmed),
              severity: 'warning',
            });
          }

          // for 外で省略パス（. から始まる）を使用
          if (!insideFor && pathTrimmed.startsWith('.')) {
            const pathOffset = binding.indexOf(parsed.path);
            const pathStart = bindingStart + pathOffset;
            diagnostics.push({
              code: WcsDiagnosticCode.WildcardRank,
              start: pathStart,
              end: pathStart + pathTrimmed.length,
              message: msgs.omittedPathOutsideFor(pathTrimmed),
              severity: 'warning',
            });
          }

          // `$` ＋数字だけのパス: `$1`〜`$128` はループの添字、`$129`〜`$999` は添字の形だが範囲の外、
          // `$0` / `$01` / `$1000` は添字でもパスでもない（indexPath.ts の classifyIndexParam）
          const indexParam = classifyIndexParam(pathTrimmed);
          if (indexParam !== null && indexParam.kind === 'notIndex') {
            // ランタイムはこのバインディングを `[wcs/binding-path-missing]` で失敗させる（for の中でも外でも）。
            // `$` の名前空間に状態のパスは無いので候補集合によらず断定できる ＝ error
            const pathStart = bindingStart + binding.indexOf(parsed.path);
            diagnostics.push({
              code: WcsDiagnosticCode.BindingPathMissing,
              start: pathStart,
              end: pathStart + pathTrimmed.length,
              message: msgs.indexParamNotPath(pathTrimmed, MAX_INDEX_PARAM),
              severity: 'error',
            });
          }

          // for 外でループインデックス（$1〜）を使用（`$129` も — ランタイムは範囲より先に「for の外」で投げる、#1401）
          if (!insideFor && indexParam !== null && indexParam.kind !== 'notIndex') {
            const pathOffset = binding.indexOf(parsed.path);
            const pathStart = bindingStart + pathOffset;
            diagnostics.push({
              code: WcsDiagnosticCode.WildcardRank,
              start: pathStart,
              end: pathStart + pathTrimmed.length,
              message: msgs.loopIndexOutsideFor(pathTrimmed),
              severity: 'warning',
            });
          }

          // for の**段数**を超える階数を使用（`matrix.*.*` を 1 段の for で読む、
          // `$2` を 1 段のループで読む）。上の 3 つは「for の外か否か」の二値しか
          // 見ておらず、深さ方向は誰も検査していなかった。available === 0 は上の
          // patternPathOutsideFor / loopIndexOutsideFor が担うので、ここは
          // 「for の中に居るが段数が足りない」だけを見る（二重報告を避ける）。
          // `@state` セレクタは v2 で撤去（runtime では parse error）— namedStateValidator が
          // error を出すので、その式には段数検査を重ねない（binding 生テキストで見る
          // ── parsed.path は `@state` を落としたあとの値なので、そこでは判別できない）
          if (insideFor && indexParam !== null && indexParam.kind === 'range' && !binding.includes('@')) {
            // for の中の `$129`: ランタイムはバインディングを `[wcs/index-param-range]` で失敗させる（段数の検査は重ねない）
            const pathStart = bindingStart + binding.indexOf(parsed.path);
            diagnostics.push({
              code: WcsDiagnosticCode.IndexParamRange,
              start: pathStart,
              end: pathStart + pathTrimmed.length,
              message: msgs.indexParamRange(pathTrimmed, MAX_INDEX_PARAM),
              severity: 'error',
            });
          } else if (insideFor && !pathTrimmed.startsWith('.') && !binding.includes('@')) {
            const indexMatch = indexParam !== null && indexParam.kind === 'index' ? indexParam : null;
            const needed = indexMatch !== null
              ? indexMatch.n
              : (indexParam === null && pathTrimmed.includes('*') ? countWildcardSegments(pathTrimmed) : 0);
            if (needed > 0) {
              const resolvedList = getResolvedForListPath(html, attr.valueStart, attrName);
              const available = resolvedList === null ? 0 : rankOfForList(resolvedList);
              const pathOffset = binding.indexOf(parsed.path);
              const pathStart = bindingStart + pathOffset;
              if (available > 0 && needed > available) {
                diagnostics.push({
                  code: WcsDiagnosticCode.WildcardRank,
                  start: pathStart,
                  end: pathStart + pathTrimmed.length,
                  message: msgs.wildcardRank(`"${pathTrimmed}"`, needed, available),
                  severity: 'warning',
                });
              } else if (indexMatch === null && resolvedList !== null) {
                // 段数が足りていても、各段の `*` は**その段で囲む for のリスト**の行でなければならない
                // （4.0 の F32 — `for: a` の行の中の `b.*.y` は #1403 で投げる）。囲む for の一覧と段ごとに比べる
                const other = findOtherListWildcard(pathTrimmed, resolvedList);
                if (other !== null) {
                  diagnostics.push({
                    code: WcsDiagnosticCode.WildcardRank,
                    start: pathStart,
                    end: pathStart + pathTrimmed.length,
                    message: msgs.wildcardOtherList(pathTrimmed, other.over, other.loop),
                    severity: 'warning',
                  });
                }
              }
            }
          }
          // 数値の添字のパス（`items.0.name`・`groups.0.items.1.v`・`groups.*.sel.0.id`）は警告しない。
          // 4.0 は添字の数によらず、いまその位置にある行を読んで書き込みに追従する（F17・#355・#383）。
        }
      }

      // フィルタ検証
      if (propNoMod === '...') {
        // スプレッドのフィルタ違反は上で error として報告済み
      } else if (parsed.property.startsWith('on') && parsed.filters.length > 0) {
        // イベントハンドラにフィルタは使用不可
        for (const filter of parsed.filters) {
          diagnostics.push({
            code: WcsDiagnosticCode.TemplateSyntax,
            start: bindingStart + filter.offset,
            end: bindingStart + filter.offset + filter.name.length,
            message: msgs.handlerFilterNotAllowed(parsed.property),
            severity: 'warning',
          });
        }
      } else {
        for (const filter of parsed.filters) {
          diagnostics.push(...validateFilterUsage(filter, bindingStart, msgs));
        }

        // フィルタ間の入力型チェック
        if (parsed.path && statePaths.length > 0) {
          const pathTrimmed = parsed.path.trim();
          // a row's path (`.label` under `for: rows`) is typed as the row field it expands to (`rows.*.label`) — a
          // literal row's, a JSDoc type's, a stateSchema's; up to 4.25 only a path written in full was typed
          const typed = pathTrimmed.startsWith('.') ? expandRowPath(pathTrimmed, html, attr.valueStart, attrName) : pathTrimmed;
          if (typed && !isLiteral(typed)) {
            // 型は候補で引く形から取る（数値の添字のパス `items.0.name` は `items.*.name` の型 — #355）
            const key = candidateKeyOf(typed, (c) => scopedPathSet.has(c));
            diagnostics.push(...validateFilterChainTypes(key, parsed.filters, scopedPaths, bindingStart, msgs));
            // `status|eq('aproved')` where the value takes only `pending` / `approved` / `denied`
            diagnostics.push(...validateFilterArgEnum(key, parsed.filters, scopedPaths, binding, bindingStart, msgs));
          }
        }
      }

      // prop 側 input フィルタの検証（two-way の書き戻し方向。
      // ランタイムの input / output フィルタ集合は同一 — filters/builtinFilters.ts）
      for (const filter of parsed.inputFilters) {
        diagnostics.push(...validateFilterUsage(filter, bindingStart, msgs));
      }

      // プロパティに応じた型チェック
      if (parsed.path && scopedPaths.length > 0) {
        const pathTrimmed = parsed.path.trim();
        if (pathTrimmed && !pathTrimmed.startsWith('.') && !isLiteral(pathTrimmed)) {
          // 型は候補で引く形から取る（`class.on: items.0.done` は `items.*.done` の型 — #355）
          const typePath = candidateKeyOf(pathTrimmed, (c) => scopedPathSet.has(c));
          const resultType = resolveResultType(typePath, parsed.filters, scopedPaths);
          if (resultType !== null) {
            const typeReq = getExpectedType(parsed.property);
            // a boolean given to `attr.<name>:` is written as "true" / "false": right for an attribute whose values
            // those are (`attr.aria-invalid:` — nothing is said), still on for a boolean attribute, the text elsewhere
            const attrBoolean = typeReq !== null && propNoMod.startsWith('attr.') && isBooleanType(resultType)
              ? booleanAttrMessage(propNoMod.slice('attr.'.length), attr.tagName, binding, parsed, msgs)
              : undefined;
            if (attrBoolean !== undefined) {
              if (attrBoolean !== null) {
                const pathStart = bindingStart + binding.indexOf(parsed.path);
                diagnostics.push({
                  code: WcsDiagnosticCode.BindingTypeExpectation,
                  start: pathStart,
                  end: pathStart + pathTrimmed.length,
                  message: attrBoolean,
                  severity: 'warning',
                });
              }
            } else if (typeReq && resultType !== typeReq.expected) {
              const pathOffset = binding.indexOf(parsed.path);
              const pathStart = bindingStart + pathOffset;
              // `for:` に対して stateSchema が非配列と**確定**している（schema 由来の候補・
              // フィルタ無し）場合だけ、規範 §6「definite type mismatch → error」の code で
              // 報告する。schema 無し / フィルタ経由の型は従来の期待違反のまま。
              const schemaDefinite = typeReq.expected === 'array'
                && parsed.filters.length === 0
                && applicationSchema !== undefined
                && scopedPaths.some(p => p.path === typePath && p.fromSchema === true);
              diagnostics.push({
                code: schemaDefinite ? WcsDiagnosticCode.PathTypeMismatch : WcsDiagnosticCode.BindingTypeExpectation,
                start: pathStart,
                end: pathStart + pathTrimmed.length,
                message: schemaDefinite
                  ? msgs.pathTypeMismatch(pathTrimmed, typeReq.label, typeReq.expected, resultType)
                  : msgs.typeExpectation(typeReq.label, typeReq.expected, resultType),
                severity: schemaDefinite ? 'error' : typeReq.severity,
              });
            }
          }
        }
      }

      diagnostics.push(...validateNativeProperty(html, attr, attrName, parsed, binding, bindingStart, scopedPaths, scopedPathSet, msgs));

      pos += binding.length + 1; // +1 for ';'
    }
  }

  if (outerCandidates.length > 0 || currentTargetCandidates.length > 0 || absentTokenCandidates.length > 0) {
    const contexts = analyzeElementContexts(
      html,
      [...outerCandidates, ...currentTargetCandidates, ...absentTokenCandidates].map((c) => c.offset),
      attrName,
      stateTagName,
    );
    // a token no state of the document declares, in a binding a state binds (the content of a `<template>` that only
    // app code clones may be given a state the lint does not see)
    for (const c of absentTokenCandidates) {
      if (contexts.get(c.offset)?.bound !== true) continue;
      diagnostics.push({ code: WcsDiagnosticCode.TokenUndeclared, start: c.start, end: c.end, message: c.message, severity: c.severity });
    }
    // for / if テンプレートの行や枝が持つノードを、要素ごと置き換える束縛（#203）
    for (const c of outerCandidates) {
      if (contexts.get(c.offset)?.rowOrBranch !== true) continue;
      diagnostics.push({
        code: WcsDiagnosticCode.TemplateSyntax,
        start: c.start,
        end: c.end,
        message: msgs.outerInTemplate(c.property),
        severity: 'error',
      });
    }
    // 自前の `<wcs-state>` を持つ template（宣言的 shadow root・DCC・コンポーネントの雛形）の中の束縛は、
    // 文書の root の state ではなくその template の state のメソッドを呼ぶので黙る。router の route の
    // `<template>` は自前の state を持たないので、文書の root の state の束縛として扱う
    for (const c of currentTargetCandidates) {
      const context = contexts.get(c.offset);
      if (context === undefined || !context.bound || context.ownStateTemplate) continue;
      diagnostics.push({
        code: WcsDiagnosticCode.DelegatedCurrentTarget,
        start: c.start,
        end: c.end,
        message: msgs.delegatedCurrentTarget(c.property, c.eventName, c.handler),
        severity: 'warning',
      });
    }
  }

  return diagnostics;
}

// ============================================================
// Internal helpers
// ============================================================

/** One write an element makes into the path a binding names: the member written out, or one a spread binds. */
interface OutputWrite {
  /** The member's name. */
  readonly name: string;
  /** For a spread: the member, written under the spread's path (`<path>.<member>`). Null for a member written out. */
  readonly member: string | null;
  /** The element writes when it is bound, so the state fails to initialize (5.0: there is no opt-out). */
  readonly seeds: boolean;
  /** The element writes each time it reports a value (no `#ro`). */
  readonly listens: boolean;
  /** The member is an input too (`#ro` makes its binding one-way); otherwise it is output-only. */
  readonly twoWay: boolean;
}

/**
 * The writes a custom element makes through one binding, as the runtime wires it (state's dom/wc.ts `attachProperty`
 * — checked against the runtime, __tests__/stampRallyLint.test.ts):
 *   - an output-only member (in `properties`, not in `inputs`) is written when it is bound — unless `#init=none` — and
 *     each time its event fires, unless `#ro`
 *   - a two-way member (in both) is written each time its event fires, unless `#ro`, and when it is bound only with
 *     `#init=element` (`#init=auto` writes when the state's value is undefined, which cannot be known here)
 *   - an input-only member is never written by its element; an event binding, `class.` / `attr.` / `style.` and a
 *     member the element does not declare are not member bindings
 * A spread binds every declared member but a handle (an output-only `semantics: "handle"`: 5.0 binds no path to one —
 * wcs/handle-bound-as-value) and one bound explicitly after it (`later`, the bindings that follow), with no modifiers. `property` is the left side without modifiers, `written` as written. A binding through which the
 * element writes nothing (`#ro,init=none`, a two-way member's `#ro`) gives no write.
 */
function outputWrites(
  contract: ElementContract,
  property: string,
  written: string,
  later: readonly string[],
): OutputWrite[] {
  if (property === '...') {
    const explicit = new Set(later.map((b) => parseBindingExpression(b).property.replace(/#.*$/, '').trim().replace(/^\./, '')));
    return boundMembers(contract)
      .filter((name) => contract.properties.includes(name) && !explicit.has(name))
      .map((name) => {
        const twoWay = memberRole(contract, name) === 'two-way';
        return { name, member: name, seeds: !twoWay, listens: true, twoWay };
      });
  }
  const explicitForm = property.startsWith('.');
  const name = explicitForm ? property.slice(1) : property;
  // (`once:` without the dot is an event binding — wcs/on-prefixed-member; a dotted name is a namespace)
  if (name.includes('.') || (!explicitForm && /^on\w/.test(name))) return [];
  const role = memberRole(contract, name);
  if (role === null || role === 'input' || !boundMembers(contract).includes(name)) return [];
  const modifiers = modifiersOf(written);
  const init = initModifier(modifiers);
  // (`#init=state` / `#init=auto` on an output-only member: the runtime refuses the binding for that, not for the path)
  if (role === 'output' && (init === 'state' || init === 'auto')) return [];
  const seeds = role === 'output' ? init === null || init === 'element' : init === 'element';
  const listens = !modifiers.includes('ro');
  return seeds || listens ? [{ name, member: null, seeds, listens, twoWay: role === 'two-way' }] : [];
}

/**
 * Whether the runtime writes this binding back to the state (state's dom/plan.ts `isTwoWay`, and `radio:` /
 * `checkbox:`): not with `#ro` (alone or among others, `#ro,init=none`), not on a custom element (its write-back
 * follows its wcBindable). `written` is the left side as written; semanticValidator passes the property name.
 */
export function writesBack(attr: BindAttrLocation, prop: string, written: string): boolean {
  const modifiers = written.split('#').slice(1).flatMap((part) => part.split(','));
  if (modifiers.some((modifier) => modifier.trim() === 'ro')) return false;
  if (prop === 'radio' || prop === 'checkbox') return true;
  const tag = attr.tagName;
  if (tag === undefined || tag.includes('-')) return false;
  if (tag === 'input') {
    const type = (attr.inputType || 'text').toLowerCase();
    if (type === 'button') return false;
    if ((type === 'radio' || type === 'checkbox') && prop === 'checked') return true;
    return prop === 'value' || prop === 'valueAsNumber' || prop === 'valueAsDate';
  }
  return (tag === 'select' || tag === 'textarea') && prop === 'value';
}

export interface BindAttrLocation {
  value: string;
  valueStart: number;
  /** 属性を持つ要素のタグ名（小文字）。 */
  tagName?: string;
  /** その要素の `type` 属性（`<input>` の書き戻しの判定に使う）。無ければ undefined */
  inputType?: string;
  /** 属性を持つ開始タグの属性領域（タグ名の直後から `>` の手前まで）。ほかの属性を読む検査が使う。 */
  attrsStart?: number;
  attrsEnd?: number;
}

interface ParsedFilter {
  name: string;
  offset: number;
  args: string[];
  argsOffset: number;  // '(' の位置（引数全体のオフセット）
}

export interface ParsedBinding {
  property: string;
  path: string | null;

  filters: ParsedFilter[];
  /** prop 側の input フィルタ（`value|number: path` — 書き戻し方向に適用） */
  inputFilters: ParsedFilter[];
}

/**
 * HTML 中の全バインド属性を値の開始オフセット付きで検出する。
 * （診断・参照インデックス・配線レンズの 6 経路が共有する単一の走査 — 二重実装になると
 * 診断とインデックスで属性の解釈が割れる。）
 *
 * 探索は**開始タグの属性領域の中だけ**（`findStartTagRegions`）。以前は HTML 全体を素の
 * 正規表現で走っていたため、マークアップでない場所まで実属性として拾っていた:
 * HTML コメントの中の説明文（`examples/router-i18n` の `<!-- <template data-wcs="for:"> … -->`）、
 * エスケープ済みテキスト（`examples/router-spa` の
 * `<code>&lt;template data-wcs="if: ..."&gt;</code>` — タグですらない）、
 * `<script>` / `<style>` 本体の文字列。どれも正本パーサに通されて偽の
 * `wcs/binding-syntax`（error）になる形で、右辺の空セグメントを拒否する変更が
 * ランタイムへ入った瞬間に CI の `wcs-validate` が落ちる。
 */
export function findAllBindAttributes(html: string, attrName: string): BindAttrLocation[] {
  const attrs: BindAttrLocation[] = [];
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(?:^|[\\s/])${escaped}\\s*=\\s*(["'])`, 'gi');

  for (const tag of findStartTagRegions(html)) {
    const attrsText = html.slice(tag.start, tag.end);
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(attrsText)) !== null) {
      const quote = match[1];
      const valueStart = tag.start + match.index + match[0].length;
      // 値の終端は同じ属性領域の中だけで探す（タグを跨いだら属性ではない）
      const valueEnd = html.indexOf(quote, valueStart);
      if (valueEnd === -1 || valueEnd > tag.end) continue;
      const inputType = tag.tagName === 'input' ? extractAttribute(attrsText, 'type') ?? undefined : undefined;
      attrs.push({
        value: html.slice(valueStart, valueEnd), valueStart, tagName: tag.tagName, ...(inputType !== undefined ? { inputType } : {}),
        attrsStart: tag.start, attrsEnd: tag.end,
      });
      regex.lastIndex = valueEnd - tag.start;
    }
  }

  return attrs;
}

/**
 * バインディング式を `;` で分割する。
 * （ioNodeValidator / ariaValidator / namedStateValidator が同一パーサを共有するため
 * export — 二重実装で構文解釈が割れると IDE / CI の診断が食い違うので、必ずこちらを使うこと。）
 *
 * 分割規則は**正本**（`@wcstack/state/parser` の `splitBindTexts` — 引用符の外の `;` だけで
 * 区切る、要件 B1）に委譲する。以前はここだけ括弧深度を見る独自実装で、引用符を見なかった
 * ため `interval: 'a;b'` を 2 式に割って偽の `wcs/tag-member-unknown` を出し、逆に
 * `f(a;b)` は 1 式に畳んでランタイムと食い違っていた（positionalParser は既に正本へ寄せ済み）。
 * 前後の空白と `;` 区切りは保たれるので、呼び出し側の `expr.length + 1` というオフセット
 * 計算はそのまま成立する。
 */
export function splitBindingExpressions(value: string): string[] {
  return splitBindTexts(value);
}

/**
 * 単一のバインディング式を解析する。
 * （ioNodeValidator が同一パーサを共有するため export。）
 *
 * 左辺 / 右辺の境界は**引用符の外の `:`** だけ（正本 `parseBindTextsForElement` と同値）。
 * 素の `indexOf(':')` だと `value|defaults(':'): name` の左辺が `value|defaults('` で切れ、
 * 入力フィルタの引数が消えて `wcs/filter-arity`（引数 0 個）の誤検出になっていた。
 */
export function parseBindingExpression(expr: string): ParsedBinding {
  const colonIndex = indexOfOutsideQuotes(expr, ':');

  if (colonIndex === -1) {
    // else ディレクティブなど（パスなし）
    return { property: expr.trim(), path: null, filters: [], inputFilters: [] };
  }

  // prop 側の input フィルタを分離（`value|number: path` — parsePropPart.ts と対応）
  const rawProp = expr.slice(0, colonIndex);
  const propSegments = splitByPipe(rawProp);
  const property = propSegments[0].trim();
  const inputFilters = parseFilterSegments(expr, propSegments.slice(1), propSegments[0].length + 1);

  const afterColon = expr.slice(colonIndex + 1);

  // フィルタを分離（括弧内の `|` はスキップ）
  const segments = splitByPipe(afterColon);
  const pathSegment = segments[0] || '';
  const filterSegments = segments.slice(1);

  // '@' から後ろは v2 の parse error（namedStateValidator が error で報告する）—
  // 寛容パースはパス部分だけを対象にする
  const atIndex = pathSegment.indexOf('@');
  const path = atIndex !== -1 ? pathSegment.slice(0, atIndex) : pathSegment;

  // フィルタ名・引数・オフセットを抽出
  const filters = parseFilterSegments(expr, filterSegments, colonIndex + 1 + pathSegment.length + 1);

  return { property, path: path.trim() || null, filters, inputFilters };
}

/**
 * `|` 分割済みのフィルタセグメント列から名前・引数・オフセットを抽出する。
 *
 * @param expr - バインディング式全体（オフセット計算の基準）
 * @param segments - フィルタセグメント（先頭の prop/path セグメントを除いたもの）
 * @param searchStart - 最初のセグメントの expr 内開始位置
 */
function parseFilterSegments(expr: string, segments: string[], searchStart: number): ParsedFilter[] {
  const filters: ParsedFilter[] = [];
  let filterSearchStart = searchStart;

  for (const seg of segments) {
    const trimmed = seg.trim();
    // 名前と引数の切り出しはランタイム（bindTextParser/parseFilters.ts）と同じ:
    // 最初の `(` と**最後の** `)` の間が引数テキスト。`[^)]*` で読むと
    // `join('a)b')` の引用符の中の `)` で引数が切れる。
    const open = trimmed.indexOf('(');
    const close = trimmed.lastIndexOf(')');
    const namePart = open === -1 ? trimmed : trimmed.slice(0, open);
    const nameMatch = /^\w+/.exec(namePart.trim());
    if (nameMatch !== null) {
      const name = nameMatch[0];
      const nameOffset = expr.indexOf(trimmed, filterSearchStart);
      // 括弧が揃っていない形（`join(1` / `join)`）は引数なしとして寛容に読む
      // （正本は raiseError し、bindingSyntaxValidator が `wcs/binding-syntax` で報告する）
      const args = open !== -1 && close > open ? parseFilterArgsText(trimmed.slice(open + 1, close)) : [];
      filters.push({
        name,
        offset: nameOffset >= 0 ? nameOffset : filterSearchStart,
        args,
        argsOffset: nameOffset >= 0 ? nameOffset + name.length : filterSearchStart,
      });
    }
    filterSearchStart += seg.length + 1; // +1 for '|'
  }

  return filters;
}

/**
 * `filter(…)` の引数リストを**個数がランタイムと一致する**ように切り出す
 * （`bindTextParser/parseFilterArgs.ts` の `parseFilterArgsWithLiterals` と同値）。
 *
 * 規則は 2 つ:
 *   1. 区切りの `,` は**引用符の外**だけ（要件 B1）— `join(', ')` / `join('a,b')` は 1 個。
 *   2. 落とすのは**末尾の空引数だけ**（`filter()` を 0 個と読むための規則）。先頭・中間の
 *      空引数は位置を保つ — `defaults(,)` は 1 個、`f(,a)` は 2 個。
 *
 * 以前は素の `split(',')` + `filter(a => a !== '')` だったため、1 は複数引数、2 は 0 個に
 * 数えられ、正しい式に error 重大度の `wcs/filter-arity` を誤報していた。
 *
 * 引用符は**外さない**（`inferArgType` が要件 B9 と同じく「引用符付き ＝ 文字列」を
 * 見分けるため。`gt('5')` は数値ではない）。引用符付きの引数は必ず非空文字列になるので、
 * 末尾判定はランタイムの `if (last || hasQuote)` と同値になる。
 */
function parseFilterArgsText(argsText: string): string[] {
  const args = splitOutsideQuotes(argsText, ',').map(a => a.trim());
  if (args[args.length - 1] === '') args.pop();
  return args;
}

/**
 * フィルタ1件の名前・引数個数・引数型を検証する（input / output 共通）。
 */
function validateFilterUsage(filter: ParsedFilter, bindingStart: number, msgs: WcsMessageCatalog): BindingDiagnostic[] {
  const diagnostics: BindingDiagnostic[] = [];
  const info = filterMap.get(filter.name);
  if (!info) {
    // 4.0 で外れた名前（3.x の旧名 `uc` / `fix` …・`substr`）も、ランタイムと同じく未知のフィルタ。
    // 文面だけ書き換え先を案内する（`substr(2, 3)` には `slice(2, 5)` と言う）。
    // error: ランタイムはバインディングの計画で throw し、state は起動しない。ページがフィルタを
    // 足す公開 API は無い（`registerFilters` はアドオンの install だけが呼ぶ）ので、組み込みに無い名前は必ず落ちる
    diagnostics.push({
      code: WcsDiagnosticCode.FilterUnknown,
      start: bindingStart + filter.offset,
      end: bindingStart + filter.offset + filter.name.length,
      message: removedFilterMessage(filter.name, filter.args, msgs) ?? msgs.filterUnknown(filter.name),
      severity: 'error',
    });
    return diagnostics;
  }

  // 引数の個数チェック
  const argCount = filter.args.length;
  if (argCount < info.minArgs) {
    diagnostics.push({
      code: WcsDiagnosticCode.FilterArity,
      start: bindingStart + filter.offset,
      end: bindingStart + filter.offset + filter.name.length,
      message: msgs.filterMinArgs(filter.name, info.minArgs, argCount),
      severity: 'error',
    });
  } else if (argCount > info.maxArgs) {
    diagnostics.push({
      code: WcsDiagnosticCode.FilterArity,
      start: bindingStart + filter.offset,
      end: bindingStart + filter.offset + filter.name.length,
      message: msgs.filterMaxArgs(filter.name, info.maxArgs, argCount),
      severity: 'error',
    });
  }

  // 引数の型チェック。数値の引数はランタイムがフィルタを組む時点で `Number()` で読み、読めなければ #27 で
  // 初期化を失敗させる（state の filters/options.ts の `numberOption` — 引用符付きの "5" は読める）ので error。
  // ほかの型の食い違い（文字列の引数に数値の `join(1)`）はランタイムが文字列として通すので warning。
  if (info.argTypes && argCount > 0) {
    for (let i = 0; i < Math.min(argCount, info.argTypes.length); i++) {
      const expectedArgType = info.argTypes[i];
      if (expectedArgType === 'any') continue;
      const arg = filter.args[i];
      const numericFails = expectedArgType === 'number' && !readsAsNumber(arg);
      const actualArgType = inferArgType(arg);
      if (expectedArgType === 'number' ? numericFails : actualArgType !== expectedArgType) {
        diagnostics.push({
          code: WcsDiagnosticCode.FilterArgType,
          start: bindingStart + filter.argsOffset,
          end: bindingStart + filter.argsOffset + filter.name.length,
          message: msgs.filterArgType(filter.name, i + 1, expectedArgType, arg, actualArgType),
          severity: numericFails ? 'error' : 'warning',
        });
      }
    }
  }

  return diagnostics;
}

/**
 * フィルタの区切り `|` で分割する。
 *
 * ランタイム（`parsePropPart` / `parseStatePart`）は `splitOutsideQuotes(text, '|')` —
 * **引用符の外**の `|` だけが区切りで、括弧の深さは見ない。以前はここだけ括弧深度を
 * 見ており、`join('(')` のように引用符の中で括弧が閉じない形で深度が戻らず、
 * 後続のフィルタが 1 つのセグメントに飲まれていた（検査が静かに抜ける）。
 */
function splitByPipe(value: string): string[] {
  return splitOutsideQuotes(value, '|');
}

/**
 * パスの存在検証を行い、問題があれば診断メッセージを返す（なければ null）。
 *
 * `$` 名前空間はランタイム（proxy/traps/get.ts・event/handler.ts）の解決規則に合わせる:
 * - `$1`〜`$128`: ループインデックス。状態定義に依存しないためスキップ。
 * - `$command.<name>`: $commandTokens 宣言と照合（宣言が解析できている場合のみ）。
 * - `$streamStatus.<name>` / `$streamError.<name>`: $stream 宣言と照合（同上）。
 * - それ以外は状態パスセットとの完全一致 ＋ `$recursion` の深さ畳み込み。数値の添字のパスは
 *   添字を `*` に読み替えた形でも照合する（pathExistsInCandidates）。
 */
function validatePathExistence(
  checkPath: string,
  displayPath: string,
  scopedPaths: PathCandidate[],
  scopedPathSet: Set<string>,
  commandNames: Set<string>,
  msgs: WcsMessageCatalog,
): string | null {
  if (/^\$\d+$/.test(checkPath)) return null;

  if (checkPath.startsWith('$command.')) {
    if (commandNames.size > 0 && !commandNames.has(checkPath)) {
      return msgs.commandTokenUndeclared(displayPath);
    }
    return null;
  }

  if (checkPath.startsWith('$streamStatus.') || checkPath.startsWith('$streamError.')) {
    const prefix = checkPath.startsWith('$streamStatus.') ? '$streamStatus.' : '$streamError.';
    // $streams 宣言が解析できていない（候補ゼロ）場合は誤警告を避けてスキップ
    const hasNamespace = scopedPaths.some(p => p.path.startsWith(prefix));
    if (hasNamespace && !scopedPathSet.has(checkPath)) {
      return msgs.streamPathMissing(displayPath);
    }
    return null;
  }

  if (!pathExistsInCandidates(checkPath, scopedPaths, scopedPathSet)) {
    return msgs.pathMissing(displayPath);
  }
  return null;
}

/**
 * 候補集合でのパスの存在（完全一致 ＋ `$recursion` の深さ畳み込み）。数値の添字のパス
 * （`items.0.name`・`groups.0.items.1.v`・`groups.*.sel.0.id`）は、書いたままの形が無ければ添字を
 * `*` に読み替えた形で照合する — 4.0 のランタイム（parsePath）が添字をそう読むため（#355・#383）。
 * 数値のキーを持つオブジェクト（`sales.2024.total`）は書いたままの形が先に当たる。
 */
export function pathExistsInCandidates(
  checkPath: string,
  scopedPaths: readonly PathCandidate[],
  scopedPathSet: ReadonlySet<string>,
): boolean {
  if (scopedPathSet.has(checkPath) || matchesRecursionCandidates(scopedPaths, checkPath, scopedPathSet)) return true;
  if (!hasIndexSegment(checkPath)) return false;
  const wildcard = toWildcardForm(checkPath);
  if (scopedPathSet.has(wildcard) || matchesRecursionCandidates(scopedPaths, wildcard, scopedPathSet)) return true;
  // an id under an object that starts empty (`seen: {}`, `checked: seen.12` in a row the server drew): the page fills it
  // by id, and a number is not a misspelt key. The runtime says nothing there either (features/diagnostics.ts, `under`)
  const dot = checkPath.lastIndexOf('.');
  const map = checkPath.slice(0, dot);
  return isIndexSegment(checkPath.slice(dot + 1)) && scopedPaths.some((p) => p.path === map && p.typeHint === 'object')
    && !scopedPaths.some((p) => p.path.startsWith(`${map}.`));
}

/**
 * The three-valued existence of a path against a stateSchema (`resolveSchemaPath`). A numeric segment descends into
 * the items, like `*`, where the schema has an array there (looked up as `0` on an array, `items.0.nmae` would look
 * for a property, fall to unknown and let the typo through), and is a plain key otherwise — as the 4.0 runtime reads
 * a numeric key under a parent that is not a list (an object keyed by number, `sales.2024`; engine.ts's
 * markupAccessor). Looking `sales.2024.totl` up as `sales.*.totl` fell to unknown on the object and let the typo
 * through. For a union of an array and an object, a path that is nonexistent through the items still exists when the
 * written form resolves (the runtime, too, reads the plain path when the row has no value).
 */
export function resolveIndexedSchemaPath(schema: JsonSchemaNode, path: string): ReturnType<typeof resolveSchemaPath> {
  const defs = schema.$defs ?? {};
  const segments = path.split('.');
  if (!hasIndexSegment(path)) return resolveSchemaPath(schema, defs, segments);
  const resolution = resolveSchemaPath(schema, defs, segments, isIndexSegment);
  if (resolution.kind !== 'nonexistent') return resolution;
  const literal = resolveSchemaPath(schema, defs, segments);
  return literal.kind === 'resolved' ? literal : resolution;
}

/**
 * `$recursion` 宣言済みの木の**展開形**なら存在扱いにする。
 *
 * ランタイムは `checkDeclaredPath` が `recursionRegistry.recursiveGetterOwning` を先に見て
 * 同じことをしている（再帰 getter の具体パスはバインド確立の時点ではまだ生えていない）。
 * 静的側は候補集合しか持たないので、反復語を剥がして深さ 0 の形へ畳んでから照合する。
 */
export function matchesRecursionCandidates(
  scopedPaths: readonly PathCandidate[],
  checkPath: string,
  scopedPathSet: ReadonlySet<string>,
): boolean {
  const specs = collectRecursionSpecs(scopedPaths);
  if (specs.length === 0) return false;
  return matchesRecursion(specs, checkPath, candidate => scopedPathSet.has(candidate));
}

/** 存在判定の結果（code / severity 込み）。null = 問題なし。 */
interface PathVerdict {
  code: WcsDiagnosticCodeValue;
  message: string;
  severity: 'error' | 'warning';
}

function toMissingVerdict(message: string | null): PathVerdict | null {
  return message ? { code: WcsDiagnosticCode.BindingPathMissing, message, severity: 'warning' } : null;
}

/**
 * stateSchema が宣言された state の存在判定（docs/app-testing-and-typescript-impl-plan.md D6）。
 *
 * - `$` 名前空間（ループ添字 / command / stream）は schema に載らないので従来規則のまま。
 * - script / JSON / schema 由来の候補集合に当たれば存在（メソッド・getter・`$listKeys` 派生など
 *   schema に載らない宣言を先に拾う）。
 * - 残りは `resolveSchemaPath` の三値: `nonexistent`（object と確定しているのに member が無い）
 *   だけを `wcs/path-nonexistent`（error）にし、`ref-error`（manifest 側の診断が担う）は沈黙する。
 *   候補集合だけで判定すると unknown が「候補に無い = 不在」に化けて偽 error になる。
 * - `unknown`（素の `{}` の下・型未確定 — 行に型の無い一覧の `items: {}`、`null` で始まる値、`any`）は、
 *   schema が無いときと同じ検査（warning）に戻す: schema を足しても検査は弱くならない。以前は沈黙し、
 *   schema の無いときに知らせていた一覧の下の綴り違い（`.deductio`）が、schema を置くと何も言わずに通った
 *   （Advent Calendar の制作の記録、docs/v4-direction-2026-10.md §5.27）。spread などでスコープが開いたパスは、
 *   schema が無いときと同じく沈黙する。
 */
function validateSchemaPathExistence(
  checkPath: string,
  displayPath: string,
  scopedPaths: PathCandidate[],
  scopedPathSet: Set<string>,
  commandNames: Set<string>,
  schema: JsonSchemaNode,
  msgs: WcsMessageCatalog,
  unresolved: boolean,
): PathVerdict | null {
  if (checkPath.startsWith('$')) {
    return toMissingVerdict(validatePathExistence(checkPath, displayPath, scopedPaths, scopedPathSet, commandNames, msgs));
  }
  // 再帰の展開形は schema にも「深さの族」としては現れない（`$ref` の再帰は
  // resolveSchemaPath が辿れるが、`$recursion` は script 側の宣言なので schema を
  // 持たない state でも成立する）。候補側の宣言で説明が付くなら error にしない。
  // 数値の添字のパスは添字を `*` に読み替えて候補・schema の両方で引く（#355）。
  if (pathExistsInCandidates(checkPath, scopedPaths, scopedPathSet)) return null;
  const resolution = resolveIndexedSchemaPath(schema, checkPath);
  if (resolution.kind === 'nonexistent') {
    return { code: WcsDiagnosticCode.PathNonexistent, message: msgs.pathNonexistent(displayPath), severity: 'error' };
  }
  if (resolution.kind === 'unknown' && !unresolved) {
    return toMissingVerdict(validatePathExistence(checkPath, displayPath, scopedPaths, scopedPathSet, commandNames, msgs));
  }
  return null;
}

interface TypeRequirement {
  label: string;
  expected: ExpectedTypeKind;
  severity: 'error' | 'warning';
}

/**
 * プロパティ名から期待される型を返す。型制約がない場合は null。
 *
 * `if:` / `elseif:` には型を求めない: 4.0 の連鎖は、条件の値（フィルタを通した後）の JavaScript の
 * 真偽で最初に成り立つ枝を選ぶ（state の dom/view.ts の `IfView.update`）。3.x は `else` を `not` を
 * 足した条件として組み、boolean 以外で throw したが、4.0 にその形は無い。
 */
function getExpectedType(property: string): TypeRequirement | null {
  const prop = property.replace(/#.*$/, ''); // 修飾子を除去

  if (prop === 'for') {
    return { label: 'for', expected: 'array', severity: 'error' };
  }
  if (prop.startsWith('class.')) {
    return { label: prop, expected: 'boolean', severity: 'warning' };
  }
  if (prop.startsWith('attr.')) {
    return { label: prop, expected: 'string', severity: 'warning' };
  }
  if (prop.startsWith('style.')) {
    return { label: prop, expected: 'string', severity: 'warning' };
  }
  return null;
}

/** The filters whose text reads as the number they were given (`price|toFixed(2)` → `"12.50"`). */
const NUMERIC_TEXT_FILTERS: ReadonlySet<string> = new Set(['toFixed', 'string']);

/**
 * A binding of an event or of a native element's property (issue #954): a handler that is a value and no method
 * (`wcs/handler-not-method`, on the right side), a property name the element lacks and has a near one of
 * (`wcs/property-unknown`, on the left side), and text or a list given to a boolean or number property
 * (`wcs/binding-type-expectation`, on the right side — the type after the filters). An unknown type is not judged.
 */
function validateNativeProperty(
  html: string,
  attr: BindAttrLocation,
  attrName: string,
  parsed: ParsedBinding,
  binding: string,
  bindingStart: number,
  statePaths: PathCandidate[],
  statePathSet: ReadonlySet<string>,
  msgs: WcsMessageCatalog,
): BindingDiagnostic[] {
  const written = parsed.property.replace(/#.*$/, '').trim();
  const path = parsed.path?.trim() ?? '';
  const typed = path.startsWith('.') ? expandRowPath(path, html, attr.valueStart, attrName) : path;
  const key = typed === '' || isLiteral(typed) ? null : candidateKeyOf(typed, (c) => statePathSet.has(c));
  const candidates = key === null ? [] : statePaths.filter((p) => p.path === key);
  const at = (code: BindingDiagnostic['code'], message: string, severity: 'error' | 'warning'): BindingDiagnostic => {
    const start = bindingStart + binding.indexOf(parsed.path!, indexOfOutsideQuotes(binding, ':') + 1);
    return { code, start, end: start + path.length, message, severity };
  };

  if (written.startsWith('on')) {
    // (a getter's hint is its result's, but it may return a function the hint does not tell: only plain data is judged)
    const value = candidates.length > 0 && candidates.every((c) => (c.kind === 'data' || c.kind === 'list') && c.typeHint !== undefined
      && notCallable(c.typeHint, c.fromSchema === true || c.rawInitial?.startsWith('{') === true))
      ? candidates[0]
      : null;
    return value === null
      ? []
      : [at(WcsDiagnosticCode.HandlerNotMethod, msgs.handlerNotMethod(written, path, value.typeHint!), 'error')];
  }

  const name = written.startsWith('.') ? written.slice(1) : written;
  const properties = (STRUCTURAL_BINDING_TYPE_SET as ReadonlySet<string>).has(name) ? null : nativePropertiesOf(attr.tagName);
  if (properties === null) return [];
  const near = misspeltProperty(name, properties);
  if (near !== null) {
    const start = bindingStart + binding.indexOf(name);
    return [{
      code: WcsDiagnosticCode.PropertyUnknown,
      start,
      end: start + name.length,
      message: msgs.propertyUnknown(attr.tagName!, name, near),
      severity: 'warning',
    }];
  }
  const boolean = properties.booleans.has(name);
  if (candidates.length === 0 || (!boolean && !properties.numbers.has(name))) return [];
  const type = resolveResultType(candidates[0].path, parsed.filters, statePaths);
  if (type === null) return [];
  if (boolean) {
    if (!wrongForBoolean(type)) return [];
    const rhs = binding.slice(indexOfOutsideQuotes(binding, ':') + 1).trim();
    return [at(WcsDiagnosticCode.BindingTypeExpectation, msgs.propertyNeedsBoolean(name, type, rhs), 'warning')];
  }
  if (!wrongForNumber(type)) return [];
  // text that reads as a number is taken as that number: a numeric seed (`max: "100"`), a number a filter wrote out
  const seed = candidates[0].rawInitial;
  const numeric = parsed.filters.length === 0
    ? seed !== undefined && readsAsNumber(seed)
    : candidates[0].typeHint === 'number' && parsed.filters.every((f) => NUMERIC_TEXT_FILTERS.has(f.name) || filterMap.get(f.name)?.resultType === 'number');
  return numeric ? [] : [at(WcsDiagnosticCode.BindingTypeExpectation, msgs.propertyNeedsNumber(name, type), 'warning')];
}

/** A type hint that is a boolean, alone or with null (`boolean|null` — a JSDoc union): what `attr.*` writes as "true" / "false". */
function isBooleanType(type: string): boolean {
  const parts = type.split('|');
  return parts.includes('boolean') && parts.every((part) => part === 'boolean' || part === 'null');
}

/**
 * What to say about a boolean bound to `attr.<name>:` (attributeValues.ts): null when "true" / "false" is what the
 * attribute takes (`attr.aria-invalid:`), or when the chain ends with `|defaults(null)` — `false` becomes `null`, which
 * removes the attribute, so it is there exactly while the value is true.
 */
function booleanAttrMessage(
  name: string,
  tag: string | undefined,
  binding: string,
  parsed: ParsedBinding,
  msgs: WcsMessageCatalog,
): string | null {
  const last = parsed.filters[parsed.filters.length - 1];
  if (last !== undefined && last.name === 'defaults' && last.args.length === 1 && last.args[0] === 'null') return null;
  const written = booleanAttributeText(name, tag);
  if (written.kind === 'value') return null;
  // the right side as written (path and filters), for the rewrite the message gives
  const rhs = binding.slice(indexOfOutsideQuotes(binding, ':') + 1).trim();
  return written.kind === 'presence'
    ? msgs.attrBooleanPresence(name, written.property, rhs)
    : msgs.attrBooleanText(name, rhs);
}

/**
 * フィルタチェーン内の各フィルタの入力型と前のフィルタの出力型の整合性を検証する。
 * 4.0 の組み込みに無いフィルタ（3.x の旧名を含む — `wcs/filter-unknown` で報告済み）で中断する。
 */
function validateFilterChainTypes(
  path: string,
  filters: { name: string; offset: number }[],
  statePaths: PathCandidate[],
  bindingStart: number,
  msgs: WcsMessageCatalog,
): BindingDiagnostic[] {
  const diagnostics: BindingDiagnostic[] = [];

  // 初期型を取得
  const pathInfo = statePaths.find(p => p.path === path);
  if (!pathInfo?.typeHint) return diagnostics;

  let currentType = pathInfo.typeHint;

  for (const filter of filters) {
    const info = filterMap.get(filter.name);
    if (!info) break; // 不明なフィルタ → チェーン中断

    // 入力型チェック（日付のフィルタは Date だけを受ける — 型ヒントの語彙では object。null はそのまま通す）
    const dateFilter = DATE_VALUE_FILTERS.has(filter.name);
    const acceptTypes = dateFilter ? ['object'] : info.acceptTypes;
    const currentTypes = dateFilter ? currentType.split('|').filter((t) => t !== 'null') : currentType.split('|');
    if (acceptTypes !== 'any' && currentTypes.length > 0) {
      // union 型の場合、いずれかの部分型がマッチすれば OK
      const hasMatch = currentTypes.some(t => (acceptTypes as string[]).includes(t));
      if (!hasMatch) {
        diagnostics.push({
          code: WcsDiagnosticCode.FilterInputType,
          start: bindingStart + filter.offset,
          end: bindingStart + filter.offset + filter.name.length,
          message: msgs.filterInputType(filter.name, DATE_VALUE_FILTERS.has(filter.name) ? 'Date' : (acceptTypes as string[]).join('|'), currentType),
          severity: 'warning',
        });
      }
    }

    // 出力型を更新
    if (info.resultType !== 'passthrough') {
      currentType = info.resultType;
    }
  }

  return diagnostics;
}

/**
 * The filters that take a `Date` only — the formats add-on throws for any other value but null / undefined, which pass
 * through (state's src/filters/formats.ts `valueMustBeDate`; `__tests__/lendingDeskLint.test.ts` checks the list against
 * it). The manifest's `acceptTypes` says `any` for them (its vocabulary has no Date): a value known to be a string, a
 * number, a boolean or a list is the mistake (`.at|date` on an ISO string).
 */
export const DATE_VALUE_FILTERS: ReadonlySet<string> = new Set(['date', 'time', 'datetime', 'ymd', 'hms']);

/** The comparison filters whose argument is compared with the value as a literal (state's src/filters/core.ts). */
const COMPARISON_FILTERS: ReadonlySet<string> = new Set(['eq', 'ne']);

/**
 * `wcs/filter-arg-enum`: a comparison filter applied first to a path whose type allows finitely many values
 * (`PathCandidate.literals` — a stateSchema `enum` / `const`, a JSDoc literal union), with a literal argument that is
 * none of them: `status|eq('aproved')` is never true (`ne` always). The argument is compared as the runtime compares it
 * (state's filters/core.ts `eq`): the text with its quotes taken off against a string value, as a number against a number,
 * and `true` / `false` / `null` unquoted against a boolean or null. Did-you-mean among the string values.
 */
function validateFilterArgEnum(
  path: string,
  filters: readonly ParsedFilter[],
  statePaths: readonly PathCandidate[],
  binding: string,
  bindingStart: number,
  msgs: WcsMessageCatalog,
): BindingDiagnostic[] {
  const first = filters[0];
  if (first === undefined || !COMPARISON_FILTERS.has(first.name) || first.args.length !== 1) return [];
  const literals = statePaths.find((p) => p.path === path)?.literals;
  if (literals === undefined || literals.length === 0) return [];
  const arg = first.args[0].trim();
  const quoted = /^(["'])([\s\S]*)\1$/.exec(arg);
  const text = quoted !== null ? quoted[2] : arg;
  const matches = literals.some((value) => (typeof value === 'string' && value === text)
    || (typeof value === 'number' && text.trim() !== '' && Number(text) === value)
    || (quoted === null && (value === null ? text === 'null' : typeof value === 'boolean' && String(value) === text)));
  if (matches) return [];
  const at = binding.indexOf(arg, first.argsOffset);
  const start = bindingStart + (at >= 0 ? at : first.offset);
  const members = literals.map((value) => (typeof value === 'string' ? `'${value}'` : String(value)));
  const strings = literals.filter((value): value is string => typeof value === 'string');
  return [{
    code: WcsDiagnosticCode.FilterArgEnum,
    start,
    end: start + (at >= 0 ? arg.length : first.name.length),
    message: msgs.filterArgEnum(first.name, arg, members, suggestion(text, strings, msgs)),
    severity: 'warning',
  }];
}

/**
 * A row's path (`.label`, `.`) as the path it expands to under its `for:` list (`rows.*.label`, `rows.*`), or '' when
 * there is no `for:` to expand it under (the runtime's expandShorthandPaths).
 */
function expandRowPath(path: string, html: string, offset: number, attrName: string): string {
  const forPath = getRowShorthandForPath(html, offset, attrName);
  if (!forPath || forPath.startsWith('.')) return '';
  return path === '.' ? `${forPath}.*` : `${forPath}.*.${path.slice(1)}`;
}

/**
 * パスの型をフィルタチェーンを通して解決する。
 * 型が不明な場合・4.0 の組み込みに無いフィルタを通る場合は null を返す（検証をスキップ）。
 */
function resolveResultType(
  path: string,
  filters: { name: string; offset: number }[],
  statePaths: PathCandidate[],
): string | null {
  // パスの初期型を取得
  const pathInfo = statePaths.find(p => p.path === path);
  if (!pathInfo?.typeHint) return null;

  let currentType = pathInfo.typeHint;

  // フィルタチェーンを通して型を更新
  for (const filter of filters) {
    const info = filterMap.get(filter.name);
    if (!info) return null; // 不明なフィルタ → 型追跡を中止
    if (info.resultType === 'passthrough') continue;
    currentType = info.resultType;
  }

  return currentType;
}

/**
 * フィルタ引数の型を推定する。
 * state 側ではすべての引数が文字列として扱われるため、
 * 引用符なしでも数値以外はすべて string とみなす。
 */
function inferArgType(arg: string): string {
  const v = arg.trim();
  if (/^-?\d+(\.\d+)?$/.test(v)) return 'number';
  return 'string';
}

/**
 * ランタイムの `numberOption` と同じ判定: 引用符（`"` / `'` — パーサが外すのはこの 2 つ）を外した文字列が
 * 空でなく、`Number()` で読める。数値の引数はリテラルの型ではなくこの文字列から読むので、`gt('5')` も通る。
 */
function readsAsNumber(arg: string): boolean {
  const v = arg.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  return v !== '' && !Number.isNaN(Number(v));
}

/**
 * リテラル値かどうかを判定（数値、文字列リテラル等）。
 */
function isLiteral(value: string): boolean {
  return /^-?\d/.test(value) || /^["'`]/.test(value) || value === 'true' || value === 'false' || value === 'null';
}
