/**
 * documentEnvValidator.ts
 *
 * 文書レベルの環境検査 — バインディング式ではなく、ページの読み込み構成そのものが
 * 静かに壊れるパターンを検出する:
 *
 * - ScriptOrder: `@wcstack/devtools/auto` が `@wcstack/state/auto` より後に読まれている
 *   （devtools README: 配線台帳のライブ捕捉のため state より先が必須。
 *   なお I/O ノードと state の順序は module script の遅延実行により無関係 —
 *   公式 examples も state 先行のため、一般の順序規則は検査しない）
 * - RouterOutletMisplaced: `<wcs-router>` の直後に無い `<wcs-outlet>` があり、直後に outlet を
 *   持たない router がある（router は直後の兄弟だけを outlet にし、無ければ自前で作る。置いた
 *   outlet は空のまま — docs/router-outlet-placement.md。ランタイムも同じ code で警告する）
 * - LinkQueryKeyIgnored: `query-keys` を持つ `<wcs-link>` の `to` が付けるキーが、どれも `query-keys` に無い
 *   （リンク自身のクエリが判定に効かず、名指したキーが合えばどこでも現在 — docs/formal-methods-study.md §4.2）
 * （SignalsDualEntry は packageLoadValidator.ts にある — ページが読むローカルの module の import も数えるため。）
 * - RouteBareMustache: `<wcs-route>`（またはレイアウトのテンプレート）の直下のテキストの `{{ }}`
 *   （最初に着いたルートでしか束ねられない）
 * - LayoutSlotMissing: 既定の `<slot>` の無いレイアウトのテンプレートに、名前付きスロットの外の中身を
 *   渡している（入れ子のルートが表示されない。ランタイムも同じ code で警告する）
 *
 * pure(DOM / vscode 非依存)。
 */

import { WcsDiagnostic, WcsDiagnosticCode } from '../core/diagnostics.js';
import { getMessages } from '../core/messages.js';
import { extractAttribute, extractAttributeSpan, findStartTagRegions } from '../language/htmlParse.js';

interface ScriptSrcOccurrence {
  /** 読み込まれるパッケージ名（`@wcstack/<pkg>` の `<pkg>`。一括バンドル `wcstack/auto` は中身の全部）。 */
  pkgs: readonly string[];
  /** src 属性値の開始オフセット。 */
  start: number;
  /** src 属性値の終了オフセット。 */
  end: number;
}

/**
 * HTML テキストの読み込み構成を検査する。
 */
export function validateDocumentEnv(html: string, locale?: string): WcsDiagnostic[] {
  const diagnostics: WcsDiagnostic[] = [];
  const msgs = getMessages(locale);
  // HTML コメント内の説明文・コメントアウトされたタグに誤反応しないよう、
  // オフセットを保ったままコメントを空白化したテキストを走査する。
  const scanText = blankHtmlComments(html);
  const autos = findWcstackAutoScripts(scanText);

  // --- ScriptOrder: state/auto の後の devtools/auto ---
  // info: 4.0 は後から付いた DevTools に既存の束縛をすべて送り直す（state の devtools/devtools.ts の
  // `_setSink`）ので、欠けるのは付く前のタイムラインだけ（3.x は配線台帳が取れなかったので warning だった）
  const stateIndex = autos.findIndex(a => a.pkgs.includes('state'));
  if (stateIndex !== -1) {
    for (const later of autos.slice(stateIndex + 1)) {
      if (!later.pkgs.includes('devtools')) continue;
      diagnostics.push({
        code: WcsDiagnosticCode.ScriptOrder,
        start: later.start, end: later.end, severity: 'info',
        message: msgs.devtoolsAfterState(),
      });
    }
  }

  // (`wcs/base-href-missing` — a page with the router and no `<base href>` — was retired in 5.0: the router derives no
  // basename, and a page served from the root needs none)

  // --- RouterOutletMisplaced: どの router にも使われない <wcs-outlet> ---
  for (const outlet of findMisplacedOutlets(scanText)) {
    diagnostics.push({
      code: WcsDiagnosticCode.RouterOutletMisplaced,
      start: outlet.start, end: outlet.end, severity: 'warning',
      message: msgs.routerOutletMisplaced(),
    });
  }

  // --- LinkQueryKeyIgnored: to のキーをどれも比べない query-keys ---
  for (const link of findLinksIgnoringOwnQuery(scanText)) {
    diagnostics.push({
      code: WcsDiagnosticCode.LinkQueryKeyIgnored,
      start: link.start, end: link.end, severity: 'warning',
      message: msgs.linkQueryKeyIgnored(link.toKeys.join(' '), link.named.join(' ')),
    });
  }

  // --- RouteBareMustache / LayoutSlotMissing: タグとテキストの並びから ---
  const structure = scanStructure(scanText);
  for (const at of structure.bareMustaches) {
    diagnostics.push({
      code: WcsDiagnosticCode.RouteBareMustache,
      start: at.start, end: at.end, severity: 'warning',
      message: msgs.routeBareMustache(at.inLayout),
    });
  }
  for (const layout of structure.layoutsWithoutDefaultSlot) {
    diagnostics.push({
      code: WcsDiagnosticCode.LayoutSlotMissing,
      start: layout.start, end: layout.end, severity: 'warning',
      message: msgs.layoutSlotMissing(layout.id),
    });
  }

  return diagnostics;
}

/**
 * `@wcstack/<pkg>/auto` の入口。版の指定（`@wcstack/router@4/auto` — チュートリアルや esm.run の
 * 固定の形）と、jsDelivr の dist の直接の路（`@wcstack/router@4.0.2/dist/auto.min.js` —
 * SRI を付ける本番の形。`@wcstack/state/dist/split/auto.js` も）を含む。版の付いた形を
 * 見落とすと、本番の書き方のページでだけ検査が黙る。
 */
const SCOPED_AUTO = /@wcstack\/([a-z0-9-]+)(?:@[^/"'\s]+)?\/(?:auto\b|dist\/(?:split\/)?auto(?:\.min)?\.js\b)/;
/** 一括バンドル `wcstack/auto`（`wcstack@4/auto`・`wcstack@4.0.2/dist/auto.min.js`）。 */
const BUNDLE_AUTO = /(?:^|\/)wcstack(?:@[^/"'\s]+)?\/(?:auto\b|dist\/auto\.min\.js\b)/;
/** 一括バンドルの中身（packages/wcstack/README.md）。 */
export const BUNDLE_PACKAGES: readonly string[] = ['state', 'router', 'fetch', 'storage', 'autoloader'];

/**
 * `/auto` の入口を読む `<script src>` を文書順で列挙する。
 * CDN（esm.run / jsdelivr / unpkg）・ローカルパスのいずれでも、上の 2 つの形で判定する。
 */
function findWcstackAutoScripts(html: string): ScriptSrcOccurrence[] {
  const out: ScriptSrcOccurrence[] = [];
  const scriptRegex = /<script\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const src = extractSrc(match[0]);
    if (!src) continue;
    const pkgMatch = SCOPED_AUTO.exec(src.value);
    const bundle = pkgMatch === null && BUNDLE_AUTO.test(src.value);
    if (pkgMatch === null && !bundle) continue;
    out.push({
      pkgs: bundle ? BUNDLE_PACKAGES : [pkgMatch![1]],
      start: match.index + src.offsetInTag,
      end: match.index + src.offsetInTag + src.value.length,
    });
  }
  return out;
}

/** 開きタグ文字列から src 属性値と（タグ内）オフセットを取り出す。 */
export function extractSrc(openTag: string): { value: string; offsetInTag: number } | null {
  const srcMatch = /\bsrc\s*=\s*(["'])(.*?)\1/i.exec(openTag);
  if (!srcMatch) return null;
  return {
    value: srcMatch[2],
    offsetInTag: srcMatch.index + srcMatch[0].indexOf(srcMatch[1]) + 1,
  };
}

/** HTML コメントをオフセット保存のまま空白化する。 */
export function blankHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, m => ' '.repeat(m.length));
}

/** JS の行・ブロックコメントをオフセット保存のまま空白化する（文字列内は考慮しない簡易版）。 */
export function blankJsComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, pre: string) => pre + ' '.repeat(m.length - pre.length));
}

// ============================================================
// route の直下のテキストと、レイアウトのスロット（docs/seam-apps.md、router-admin）
// ============================================================

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ROUTE_TAG = 'wcs-route';
const LAYOUT_TAG = 'wcs-layout';

interface OpenElement {
  name: string;
  /** `<wcs-layout layout>` が使うテンプレートか（直下のテキストの `{{ }}` は遷移で束ねられない）。 */
  layoutTemplate: boolean;
  /** `<wcs-layout>` の、名前付きスロットの外の中身があるか（直下の slot の無い子・空でないテキスト）。 */
  unslotted?: boolean;
  layoutId?: string;
  nameStart: number;
  nameEnd: number;
}

/** 属性の値（無ければ null）。 */
export function attrValue(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m === null ? null : (m[1] ?? m[2] ?? m[3] ?? '');
}

/**
 * タグとその間のテキストを文書順に読み、開いている要素をスタックで追う。
 * - bareMustaches: 直上の要素が `<wcs-route>` かレイアウトのテンプレートであるテキストの `{{ … }}`
 * - layoutsWithoutDefaultSlot: 名前付きスロットの外の中身を持つ `<wcs-layout layout="X">`（`src` 無し）で、
 *   `<template id="X">` の中身に既定の `<slot>`（`name` が無いか空）が無いもの
 * `<script>` / `<style>` の中身は数えない。閉じタグは、開いている同名の要素まで閉じる（省略された閉じタグ）。
 */
function scanStructure(html: string): {
  bareMustaches: { start: number; end: number; inLayout: boolean }[];
  layoutsWithoutDefaultSlot: { start: number; end: number; id: string }[];
} {
  const scan = html.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
    (_m, open: string, _name: string, body: string, close: string) => open + ' '.repeat(body.length) + close);
  const tagRegex = /<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const layoutIds = new Set<string>();
  for (const m of scan.matchAll(/<wcs-layout\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi)) {
    const id = attrValue(m[1], 'layout');
    if (id !== null && id !== '') layoutIds.add(id);
  }
  const bareMustaches: { start: number; end: number; inLayout: boolean }[] = [];
  const layouts: { start: number; end: number; id: string }[] = [];
  /** テンプレートの id → 中身に既定の slot があるか */
  const templateHasDefaultSlot = new Map<string, boolean>();
  const stack: OpenElement[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  const text = (from: number, to: number): void => {
    const top = stack[stack.length - 1];
    if (top === undefined || to <= from) return;
    const chunk = scan.slice(from, to);
    if (top.name === LAYOUT_TAG && chunk.trim() !== '') top.unslotted = true;
    if (top.name !== ROUTE_TAG && !top.layoutTemplate) return;
    for (const m of chunk.matchAll(/\{\{[\s\S]*?\}\}/g)) {
      bareMustaches.push({ start: from + m.index!, end: from + m.index! + m[0].length, inLayout: top.layoutTemplate });
    }
  };
  while ((match = tagRegex.exec(scan)) !== null) {
    text(last, match.index);
    last = match.index + match[0].length;
    const name = match[2].toLowerCase();
    const nameStart = match.index + 1 + match[1].length;
    if (match[1] === '/') {
      const at = stack.map((e) => e.name).lastIndexOf(name);
      if (at === -1) continue;
      for (const closed of stack.splice(at)) {
        if (closed.name === LAYOUT_TAG && closed.unslotted && closed.layoutId !== undefined) {
          layouts.push({ start: closed.nameStart, end: closed.nameEnd, id: closed.layoutId });
        }
      }
      continue;
    }
    const attrs = match[3];
    const parent = stack[stack.length - 1];
    // a direct child of <wcs-layout>: content for the default slot unless it names a slot
    if (parent?.name === LAYOUT_TAG && !attrValue(attrs, 'slot')) parent.unslotted = true;
    // a <slot> inside a layout template: is it the default one
    for (const open of stack) {
      if (open.layoutTemplate && name === 'slot' && !attrValue(attrs, 'name')) templateHasDefaultSlot.set(open.layoutId!, true);
    }
    if (VOID_TAGS.has(name) || /\/\s*$/.test(attrs)) continue;
    const id = name === 'template' ? attrValue(attrs, 'id') : null;
    const element: OpenElement = {
      name, layoutTemplate: id !== null && layoutIds.has(id), nameStart, nameEnd: nameStart + match[2].length,
    };
    if (element.layoutTemplate) {
      element.layoutId = id!;
      if (!templateHasDefaultSlot.has(id!)) templateHasDefaultSlot.set(id!, false);
    }
    if (name === LAYOUT_TAG && attrValue(attrs, 'src') === null) {
      const layoutId = attrValue(attrs, 'layout');
      if (layoutId !== null && layoutId !== '') element.layoutId = layoutId;
    }
    stack.push(element);
  }
  text(last, scan.length);
  for (const closed of stack) {
    if (closed.name === LAYOUT_TAG && closed.unslotted && closed.layoutId !== undefined) {
      layouts.push({ start: closed.nameStart, end: closed.nameEnd, id: closed.layoutId });
    }
  }
  // a layout whose template is on the page (an unknown one is the runtime's warning) and has no default slot
  const layoutsWithoutDefaultSlot = layouts.filter((l) => templateHasDefaultSlot.get(l.id) === false);
  return { bareMustaches, layoutsWithoutDefaultSlot };
}

// ============================================================
// router と outlet の並び（docs/router-outlet-placement.md）
// ============================================================

const ROUTER_TAG = 'wcs-router';
const OUTLET_TAG = 'wcs-outlet';

interface TagToken {
  name: string;
  close: boolean;
  /** タグ名の範囲（診断の位置）。 */
  start: number;
  end: number;
}

/**
 * どの router にも使われない `<wcs-outlet>` の開始タグを返す。
 *
 * router は自分の直後の兄弟要素だけを outlet として使い、無ければ自分の直後に作る（`Router.ts`
 * の `_getOutlet`）。だから直前の兄弟が `<wcs-router>` でない outlet は、どの router にも使われない。
 * 報告するのは、そういう outlet があり、かつ直後に outlet を持たない router があるとき — router が
 * 自前の outlet を作り、ページがそこに描かれる形（ランタイムの警告と同じ条件）。
 *
 * タグの並びで判定する: `</wcs-router>` の次のタグが開始タグなら、それが router の次の兄弟、
 * 終了タグなら次の兄弟は無い。`<wcs-outlet>` の前のタグが `</wcs-router>` なら直前の兄弟は router。
 * `<script>` / `<style>` の中身は数えない（`innerHTML` に書いた文字列はページの要素ではない）。
 */
function findMisplacedOutlets(html: string): { start: number; end: number }[] {
  const scan = html.replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi,
    (_m, open: string, _name: string, body: string, close: string) => open + ' '.repeat(body.length) + close);
  const tokens: TagToken[] = [];
  const tagRegex = /<(\/?)([a-zA-Z][\w-]*)(?:"[^"]*"|'[^']*'|[^>"'])*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(scan)) !== null) {
    const nameStart = match.index + 1 + match[1].length;
    tokens.push({ name: match[2].toLowerCase(), close: match[1] === '/', start: nameStart, end: nameStart + match[2].length });
  }

  let routerWithoutOutlet = false;
  const misplaced: { start: number; end: number }[] = [];
  tokens.forEach((token, i) => {
    if (token.name === ROUTER_TAG && token.close) {
      const next = tokens[i + 1];
      if (!next || next.close || next.name !== OUTLET_TAG) routerWithoutOutlet = true;
    }
    if (token.name === OUTLET_TAG && !token.close) {
      const prev = tokens[i - 1];
      if (!(prev && prev.close && prev.name === ROUTER_TAG)) misplaced.push({ start: token.start, end: token.end });
    }
  });
  return routerWithoutOutlet ? misplaced : [];
}

// ============================================================
// <wcs-link> の query-keys（docs/formal-methods-study.md §4.2）
// ============================================================

const LINK_TAG = 'wcs-link';

interface IgnoredLinkQuery {
  /** `query-keys` 属性の範囲（診断の位置）。 */
  start: number;
  end: number;
  /** `to` のクエリのキー。 */
  toKeys: string[];
  /** `query-keys` が名指すキー。 */
  named: string[];
}

/**
 * `query-keys` が `to` の付けるキーをどれも名指さない `<wcs-link>` の、`query-keys` 属性を返す。
 *
 * `query-keys` のあるリンクは名指したキーだけを比べる（router の Link.ts の `_updateActiveState`）。`to` のキーの
 * 一部を比べないのは意図した形 — 1 ページ目へ飛ぶカテゴリのタブ `to="?cat=a&page=1" query-keys="cat"` はどの
 * ページでも現在 — なので、報告するのはどれも比べないときだけ: リンク自身のクエリが判定に効かず、名指したキーが
 * 合えばどこでも現在になる（`to="/n?cat=a" query-keys="page"` は `?cat=b` でも現在。並べたタブは同時にすべて現在）。
 * `to` のクエリはルーターと同じく `#` の前・最初の `?` の後で、キーは `URLSearchParams` で読む（属性の `&amp;` は `&`）。
 * 開始タグはコメント・`<script>`・`<style>` の外のものだけ数える（findStartTagRegions）。
 */
function findLinksIgnoringOwnQuery(html: string): IgnoredLinkQuery[] {
  const found: IgnoredLinkQuery[] = [];
  for (const region of findStartTagRegions(html)) {
    if (region.tagName !== LINK_TAG) continue;
    const content = html.slice(region.start, region.end);
    const to = extractAttribute(content, 'to');
    const span = extractAttributeSpan(content, 'query-keys', region.start);
    if (to === null || span === null) continue;
    const named = html.slice(span.valueStart, span.valueEnd).split(/[\s,]+/).filter((key) => key !== '');
    const target = to.replace(/&amp;/gi, '&');
    const hash = target.indexOf('#');
    const beforeHash = hash === -1 ? target : target.slice(0, hash);
    const question = beforeHash.indexOf('?');
    if (question === -1 || named.length === 0) continue;
    const toKeys = [...new Set(new URLSearchParams(beforeHash.slice(question + 1)).keys())];
    if (toKeys.length === 0 || toKeys.some((key) => named.includes(key))) continue;
    found.push({ start: span.start, end: span.end, toKeys, named });
  }
  return found;
}
