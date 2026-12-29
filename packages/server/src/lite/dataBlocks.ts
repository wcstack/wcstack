// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/dataBlocks.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

import type { ParsedNode } from '@wcstack/state/string';

/**
 * ページの JSON のデータブロック（`<script type="application/json">`）を、番号に置き換えた HTML。
 *
 * ページはたいてい、描くたびに違うデータをここに書く。外しておけば、残りの HTML はいつも同じで、解析と組み立てを
 * 使い回せる。外したことは結果に出さない: 番号が思った所に収まらないページは、呼び出し側が HTML のまま読む。
 */
export interface Apart {
  markup: string;
  data: string[];
}

const MARK = '\uE000wcs';
/** 番号と紛れるものがページにあるか（文字参照でも） */
const MARKED = /\uE000|&#(?:x0*e000|0*57344)/i;
// （HTML の解析が書き換える文字のあるものは、外さない）
const BLOCK = /(<script\b[^<>]*\btype="application\/json"[^<>]*>)([^<\0\r]+)(?=<\/script>)/g;
const HTML = 'http://www.w3.org/1999/xhtml';
const HOLE = /^\uE000wcs\d+\uE001$/;
const HOLES = /\uE000wcs(\d+)\uE001/g;

/** 外すものが無ければ null */
export function takeApart(html: string): Apart | null {
  if (MARKED.test(html)) return null;
  const data: string[] = [];
  const markup = html.replace(BLOCK, (_all, open: string, text: string) => `${open}${MARK}${data.push(text) - 1}\uE001`);
  return data.length === 0 ? null : { markup, data };
}

/** 番号だけを中身に持つ、JSON の `<script>` の数。コメントや `<textarea>` の中に書かれたものは要素ではなく、`<svg>` の中のものは文字参照を読む */
export function countBlocks(n: ParsedNode): number {
  const isBlock = n.nodeName === 'script' && n.namespaceURI === HTML && HOLE.test(n.childNodes![0]?.value ?? '') && n.attrs!.some((a) => a.name === 'type' && a.value === 'application/json');
  return (n.childNodes ?? []).reduce((sum, child) => sum + countBlocks(child), isBlock ? 1 : 0);
}

/** 番号の所に、外したものを戻す。`filled` は、戻すたびに呼ぶ */
export const putBack = (text: string, data: readonly string[], filled?: () => void): string =>
  text.replace(HOLES, (_hole, i: string) => {
    filled?.();
    return data[Number(i)];
  });
