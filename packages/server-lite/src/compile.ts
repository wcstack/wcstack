import { pageOf, type CompileOptions, type Page } from './compiledPage';
import { parse, parseContent } from './page';

/**
 * ページの HTML（`<body>` の中身）を 1 度だけ読み、リクエストごとにはデータだけを渡して描くページを作る。
 *
 * 出す HTML は、同じデータを書いたページを `renderToString` に渡したときと同じ。描けないページは、ここで
 * `UnsupportedPageError` になる（`<wcs-router>` のページは、ルートが決まる `render` で）。
 */
export function compile(html: string, options: CompileOptions = {}): Page {
  return pageOf(parse(html), parseContent, options);
}
