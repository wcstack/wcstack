/**
 * core/parser/quoteAware.ts — 引用符を見る走査のヘルパー。
 *
 * `indexOfOutsideQuotes` と `splitOutsideQuotes` は `@wcstack/state/parser` の正本へ委譲する。
 * `lastIndexOfOutsideQuotes` は `@wcstack/state/parser` の公開 export にまだ無いため、
 * 同じ状態機械でここに 1 つだけ持つ（補完の文脈判定とフィルタ引数括弧の末尾検出で使用）。
 */
export { indexOfOutsideQuotes, splitOutsideQuotes } from '@wcstack/state/parser';

const isQuote = (c: string): boolean => c === "'" || c === '"';

/**
 * `text` の中で、引用符（`'` / `"`）の外にある**最後の** `char` の位置。無ければ -1。
 *
 * 走査は前から 1 回で、引用符の状態機械は `indexOfOutsideQuotes` と同じ —
 * 後ろから探すと、閉じていない引用符（入力途中の `join('`）で内外の判定が反転する。
 */
export function lastIndexOfOutsideQuotes(text: string, char: string): number {
  let quote: string | null = null;
  let found = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (isQuote(c)) {
      quote = c;
    } else if (c === char) {
      found = i;
    }
  }
  return found;
}
