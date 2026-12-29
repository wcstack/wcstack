import { pageOf, treeOf, type CompileOptions, type Page, type SavedPage } from './compiledPage';

export { UnsupportedPageError } from '@wcstack/state/string';
export type { CompileOptions, Page, SavedPage } from './compiledPage';
export type { RequestOptions } from './draw';

/**
 * 保存したページ（`JSON.stringify(compile(html, …))` を読み直したもの）を、もう 1 度描けるようにする。HTML の解析器も、
 * コードの解析器も読み込まない。`html:` の束縛は描くときに HTML を解析するので、そのあるページは断る。
 */
export function revive(saved: SavedPage, options: CompileOptions = {}): Page {
  return pageOf(treeOf(saved), null, options);
}
