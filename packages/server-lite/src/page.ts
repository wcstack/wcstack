import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compilePage, type CompiledPage, type ParsedNode, type Reason } from '@wcstack/state/string';
import { parseFragment } from 'parse5';
import { recent } from './recent';
import { readStateModule, type ModuleReading, type ReadModule } from './stateModule';

/** `renderToString` と `checkPage` が共に読むもの */
export interface PageOptions {
  /** 相対 URL を解決するベース URL（例: "http://localhost:3001"）。省略時は `url` の origin */
  baseUrl?: string;
  /** このリクエストの完全 URL（例: "http://localhost:3000/products/1"） */
  url?: string;
  /** 相対の `<wcs-state src>` を解決する、ページの `<base href>`。`url` 指定時の既定は "/" */
  baseHref?: string;
  /**
   * `<wcs-state src>` のモジュールを読むローカルのファイル。ページが名指す URL（絶対 URL にしたもの）を受け取り、
   * ファイルのパスか `file:` URL を返す（例: `(url) => join(publicDir, url.pathname)`）。
   */
  resolveModule?: (url: URL) => string | URL | null | undefined;
}

const parse = (html: string): ParsedNode => parseFragment(html, { sourceCodeLocationInfo: true }) as unknown as ParsedNode;
const parseContent = (context: ParsedNode, html: string): ParsedNode => parseFragment(context as never, html, {}) as unknown as ParsedNode;
const compiled = recent<CompiledPage>();

/** 状態のモジュール: 本文から分かることと、読んだ所 */
export interface StateCode extends ReadModule {
  /** null は inline */
  file: URL | null;
}

export interface Prepared {
  page: CompiledPage;
  /** 描けない理由。空なら描ける */
  reasons: Reason[];
  /** `src` の絶対 URL（あれば） */
  src: URL | null;
  /** 状態がモジュールで、本文を読めたとき */
  code: StateCode | null;
  /** `src` のモジュールのファイル（読めなくても） */
  file: URL | null;
}

/** DOM の名前: `@wcstack/server` が描画の間だけグローバルに置くもの。Node が自分で持つ `Event` と `CustomEvent` は除く */
const DOM_NAMES = new Set([
  'document', 'customElements', 'HTMLElement', 'DocumentFragment', 'Node', 'NodeFilter', 'Comment', 'Text',
  'MutationObserver', 'ShadowRoot', 'Element', 'HTMLTemplateElement', 'window', 'location', 'history',
]);
/** `this.$stateElement` は `<wcs-state>` の要素。ほかは、描き方を変えるか、描いた後に動く宣言（drawPage も断る） */
const MEMBERS = new Set(['$stateElement', '$behavior', '$features', '$renderedCallback']);

const isScript = (url: URL): boolean => /\.m?js$/i.test(url.pathname);

/** ページと状態のコードを、どちらも動かさずに読む */
export async function prepare(html: string, options: PageOptions): Promise<Prepared> {
  const page = compiled(html, () => compilePage(parse(html), parseContent));
  const reasons = [...page.reasons];
  const { src, inline, at } = page.source;
  const out: Prepared = { page, reasons, src: null, code: null, file: null };
  if (src !== null) {
    out.src = resolveSrc(src, options);
    if (!isJson(out.src) && out.src.protocol !== 'data:') {
      out.file = locate(out.src, options.resolveModule);
      const source = isScript(out.file) ? await read(out.file) : null;
      if (source !== null) {
        out.code = { ...readStateModule(source, out.file), file: out.file };
        check(out.code.reading, source, null, out.file, true, reasons);
      }
    }
  } else if (inline !== null) {
    out.code = { ...readStateModule(inline, null), file: null };
    check(out.code.reading, inline, at, null, true, reasons);
  }
  if (out.file !== null && out.code !== null) await follow(out.code.reading, out.file, reasons, new Set([out.file.href]));
  return out;
}

export const isJson = (url: URL): boolean => /\.json(?:[?#]|$)/.test(url.href);

function resolveSrc(src: string, { url, baseUrl, baseHref }: PageOptions): URL {
  const outer = url ?? baseUrl;
  const base = url !== undefined || baseHref !== undefined ? new URL(baseHref ?? '/', outer).href : outer;
  if (!URL.canParse(src, base)) {
    throw new Error(`[@wcstack/server-lite] <wcs-state src="${src}"> is relative: pass renderToString({ url }) or { baseUrl } to resolve it.`);
  }
  return new URL(src, base);
}

function locate(url: URL, resolve: PageOptions['resolveModule']): URL {
  if (url.protocol === 'file:') return url;
  const local = resolve?.(url);
  if (local === null || local === undefined) {
    throw new Error(
      `[@wcstack/server-lite] <wcs-state src> names ${url.href}, which Node cannot import (its loader reads file: and data: URLs). ` +
      (resolve === undefined
        ? 'Pass renderToString({ resolveModule }) to map it to a local file, or write the state inline.'
        : 'resolveModule returned no file for it.'),
    );
  }
  return local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
}

/** 読めなければ null: import に言わせる（無いファイルの名前と、それを import したもの） */
const read = (file: URL): Promise<string | null> => readFile(fileURLToPath(file), 'utf8').catch(() => null);

/** 本文が使う名前から、描けない理由を足す。`state` は状態そのもののファイルか */
function check(
  reading: ModuleReading, source: string, at: { line: number; column: number } | null, file: URL | null, state: boolean, reasons: Reason[],
): void {
  const told = new Set<string>();
  const add = (what: string, start: number): void => {
    const before = source.slice(0, start).split(/\r\n|[\r\n\u2028\u2029]/);
    const line = before.length;
    const column = before[line - 1].length + 1;
    // ページの中の位置か、ファイルの中の位置
    if (file !== null) reasons.push({ message: `${what} (${fileURLToPath(file)}:${line}:${column})`, line: null, column: null });
    else reasons.push({ message: what, line: at!.line + line - 1, column: line === 1 ? at!.column + column - 1 : column });
  };
  if (reading.error !== null) {
    add(`the state's code does not parse: ${reading.error.message.replace(/ \(\d+:\d+\)$/, '')}`, (reading.error as unknown as { pos: number }).pos);
    return;
  }
  const uses = [
    ...reading.globals.filter(({ name }) => DOM_NAMES.has(name)),
    ...(state ? reading.members.filter(({ name }) => MEMBERS.has(name)) : []),
  ];
  for (const { name, start } of uses.sort((a, b) => a.start - b.start)) {
    // 同じ名前は 1 度だけ
    if (told.has(name)) continue;
    told.add(name);
    add(`the state's code uses "${name}"`, start);
  }
}

/** import したファイルは、Node がプロセスの終わりまで持つ。読んで分かったことも同じだけ持つ */
const imports = new Map<string, Promise<{ reading: ModuleReading; source: string } | null>>();

/** 状態のモジュールが相対で import するファイルも、同じように読む。パッケージの中は見ない */
async function follow(reading: ModuleReading, file: URL, reasons: Reason[], seen: Set<string>): Promise<void> {
  for (const specifier of reading.specifiers) {
    if (!/^(?:\.{0,2}\/|file:)/.test(specifier)) continue;
    const url = new URL(specifier, file);
    if (seen.has(url.href) || !isScript(url)) continue;
    seen.add(url.href);
    if (!imports.has(url.href)) {
      imports.set(url.href, read(url).then((source) => (source === null ? null : { source, reading: readStateModule(source, url).reading })));
    }
    const found = await imports.get(url.href)!;
    // 無いファイルは覚えない（後で置かれるかもしれない）。import が、無いと言う
    if (found === null) {
      imports.delete(url.href);
      continue;
    }
    check(found.reading, found.source, null, url, false, reasons);
    await follow(found.reading, url, reasons, seen);
  }
}
