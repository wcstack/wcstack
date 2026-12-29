// ===========================================================================
// AUTO-GENERATED FILE - DO NOT EDIT.
// Generated from /packages/server-lite/src/page.ts by scripts/sync-server-lite.mjs.
// Run `node scripts/sync-server-lite.mjs` after editing the source.
// ===========================================================================

import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compilePage, type CompiledPage, type PageElements, type ParsedNode, type Reason, type StateSource, type StringElements } from '@wcstack/state/string';
import { parseFragment } from 'parse5';
import { countBlocks, putBack, takeApart } from './dataBlocks';
import { recent } from './recent';
import { VERSION } from '../version';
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
  /**
   * サーバーで描く要素のパッケージ（`@wcstack/fetch/server-lite` の `fetchElements`、`@wcstack/router/server-lite` の
   * `routerElements`）。渡さないパッケージのタグは、書いてあるまま出す（クライアントで動く）
   */
  elements?: readonly StringElements[];
}

const parse = (html: string): ParsedNode => parseFragment(html, { sourceCodeLocationInfo: true }) as unknown as ParsedNode;
const parseContent = (context: ParsedNode, html: string): ParsedNode => parseFragment(context as never, html, {}) as unknown as ParsedNode;
/** 読んだページと、その描き方。描き方は、同じ HTML でも、出すルートごとに違う */
const pages = recent<{ root: ParsedNode; blocks: number; compiled: ReturnType<typeof recent<CompiledPage>> }>();

/** 状態のモジュール: 本文から分かることと、読んだ所 */
export interface StateCode extends ReadModule {
  /** null は inline */
  file: URL | null;
}

/** `<wcs-state>` が読むもの: ルートか、volume */
export interface Source {
  from: StateSource;
  /** `src` の絶対 URL（あれば） */
  src: URL | null;
  /** 状態がモジュールで、本文を読めたとき */
  code: StateCode | null;
  /** `src` のモジュールのファイル（読めなくても） */
  file: URL | null;
}

export interface Prepared {
  page: CompiledPage;
  /** 各パッケージの `prepare` が、このリクエストについて読んだもの */
  requests: unknown[];
  /** 描けない理由。空なら描ける */
  reasons: Reason[];
  root: Source;
  /** ページの順（`page.volumes` と同じ） */
  volumes: Source[];
}

/** DOM の名前: `@wcstack/server` が描画の間だけグローバルに置くもの。Node が自分で持つ `Event` と `CustomEvent` は除く */
const DOM_NAMES = new Set([
  'document', 'customElements', 'HTMLElement', 'DocumentFragment', 'Node', 'NodeFilter', 'Comment', 'Text',
  'MutationObserver', 'ShadowRoot', 'Element', 'HTMLTemplateElement', 'window', 'location', 'history',
]);
/** `this.$stateElement` は `<wcs-state>` の要素。ほかは、描き方を変えるか、描いた後に動く宣言（drawPage も断る） */
const MEMBERS = new Set(['$stateElement', '$behavior', '$features', '$renderedCallback']);
/** volume の宣言は、接ぎ木する所（scopes/volume.ts）が、ブラウザーと同じ言葉で断る */
const VOLUME_MEMBERS = new Set(['$stateElement']);

const isScript = (url: URL): boolean => /\.m?js$/i.test(url.pathname);

/** ページと状態のコードを、どちらも動かさずに読む */
export async function prepare(html: string, options: PageOptions): Promise<Prepared> {
  const apart = takeApart(html);
  if (apart !== null) {
    const prepared = await read(apart.markup, apart.data, options);
    // （理由の場所は、渡した HTML の中の位置で言う）
    if (prepared !== null && prepared.reasons.length === 0) return prepared;
  }
  return (await read(html, null, options))!;
}

/** `data` は、`html` から外したデータブロック（null は、外していない）。戻せない所にあれば null を返す */
async function read(html: string, data: readonly string[] | null, options: PageOptions): Promise<Prepared | null> {
  const { requests, unread, blocks, compile } = readPage(html, options);
  if (data !== null && blocks !== data.length) return null;
  const whole = (from: StateSource): StateSource => (data === null || from.json === null ? from : { ...from, json: putBack(from.json, data) });
  const found: Reason[] = [];
  // 状態のありかは、`{{ }}` を読むかどうかでは変わらない
  const { source, volumes } = compile(true);
  const root = await readSource(whole(source), options, MEMBERS, found);
  const mounted: Source[] = [];
  for (const from of volumes) mounted.push(await readSource(whole(from), options, VOLUME_MEMBERS, found));
  let page = compile(mustacheOf(root));
  if (data !== null) {
    let filled = 0;
    page = { ...page, ops: page.ops.map((op) => (typeof op === 'string' ? putBack(op, data, () => filled++) : op)) };
    // （束縛のある要素の中のものは、`ops` の関数の中にある）
    if (filled !== data.length) return null;
  }
  return { page, requests, reasons: [...unread, ...page.reasons, ...found], root, volumes: mounted };
}

/** 状態の `$behavior.enableMustache`。読み取れなければ既定の値で読み、違えば drawPage が断る */
function mustacheOf({ from, code }: Source): boolean {
  if (from.json === null) return code?.reading.mustache ?? true;
  try {
    return JSON.parse(from.json).$behavior?.enableMustache !== false;
  } catch {
    // 描くときに、読めない JSON だと言う
    return true;
  }
}

async function readSource(from: StateSource, options: PageOptions, members: ReadonlySet<string>, reasons: Reason[]): Promise<Source> {
  const { src, inline, at } = from;
  const out: Source = { from, src: null, code: null, file: null };
  // `url` があれば、評価するときに `location` を渡せる（import するものには渡せない）
  const given = (code: StateCode): boolean => options.url !== undefined && code.module !== null;
  if (src !== null) {
    out.src = resolveSrc(src, options);
    if (!isJson(out.src) && out.src.protocol !== 'data:') {
      out.file = locate(out.src, options.resolveModule);
      const source = isScript(out.file) ? await readText(out.file) : null;
      if (source !== null) {
        out.code = { ...readStateModule(source, out.file), file: out.file };
        check(out.code.reading, source, null, out.file, members, given(out.code), reasons);
      }
    }
  } else if (inline !== null) {
    out.code = { ...readStateModule(inline, null), file: null };
    check(out.code.reading, inline, at, null, members, given(out.code), reasons);
  }
  if (out.file !== null && out.code !== null) await follow(out.code.reading, out.file, reasons, new Set([out.file.href]));
  return out;
}

function readPage(html: string, { elements = [], url, baseHref }: PageOptions): { requests: unknown[]; unread: Reason[]; blocks: number; compile(mustache: boolean): CompiledPage } {
  const { root, blocks, compiled } = pages(html, () => {
    const root = parse(html);
    return { root, blocks: countBlocks(root), compiled: recent() };
  });
  const request = { url: url === undefined ? null : new URL(url), baseHref: baseHref ?? null };
  const unread: Reason[] = [];
  const prepared = elements.map((given) => {
    accept(given);
    try {
      return given.prepare?.(root, request) ?? NOTHING;
    } catch (error) {
      unread.push({ message: (error as Error).message, line: null, column: null });
      return null;
    }
  });
  // 読めなかったパッケージの要素は、ここでは描かない（理由が 1 つはあるので、このページは出ない）
  const read = elements.flatMap((given, i): PageElements[] => (prepared[i] === null ? [] : [{ elements: given, reading: prepared[i].reading }]));
  const key = elements.map((given, i) => [given.package, prepared[i]?.key ?? null]);
  return {
    requests: prepared.map((p) => p?.request),
    unread,
    blocks,
    compile: (mustache) => compiled(JSON.stringify([mustache, key]), () => compilePage(root, parseContent, read, mustache)),
  };
}

const NOTHING = { key: '', reading: undefined, request: undefined };
const line = (version: string): string => version.split('.', 2).join('.');

/** 要素の約束は公開の API ではなく、版とともに変わる。同じ版（major.minor）のものだけを受け取る */
function accept(given: StringElements): void {
  if (given?.protocol !== 'wcstack-string-elements') {
    throw new TypeError('[@wcstack/server] "elements" takes what @wcstack/fetch/server-lite and @wcstack/router/server-lite export (fetchElements, routerElements).');
  }
  if (line(given.release) !== line(VERSION)) {
    throw new Error(`[@wcstack/server] ${given.package} is ${given.release} and @wcstack/server is ${VERSION}: install the same version of both.`);
  }
}

export const isJson = (url: URL): boolean => /\.json(?:[?#]|$)/.test(url.href);

function resolveSrc(src: string, { url, baseUrl, baseHref }: PageOptions): URL {
  const outer = url ?? baseUrl;
  const base = url !== undefined || baseHref !== undefined ? new URL(baseHref ?? '/', outer).href : outer;
  if (!URL.canParse(src, base)) {
    throw new Error(`[@wcstack/server] <wcs-state src="${src}"> is relative: pass renderToString({ url }) or { baseUrl } to resolve it.`);
  }
  return new URL(src, base);
}

function locate(url: URL, resolve: PageOptions['resolveModule']): URL {
  if (url.protocol === 'file:') return url;
  const local = resolve?.(url);
  if (local === null || local === undefined) {
    throw new Error(
      `[@wcstack/server] <wcs-state src> names ${url.href}, which Node cannot import (its loader reads file: and data: URLs). ` +
      (resolve === undefined
        ? 'Pass renderToString({ resolveModule }) to map it to a local file, or write the state inline.'
        : 'resolveModule returned no file for it.'),
    );
  }
  return local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
}

/** 読んだファイルの本文と、読んだときのファイルの印 */
const texts = recent<{ stamp: string; text: string }>();

/** ファイルの本文。前に読んだものは、ファイルが変わるまで使う。読めなければ null: import に言わせる（無いファイルの名前と、それを import したもの） */
async function readText(file: URL): Promise<string | null> {
  const path = fileURLToPath(file);
  try {
    const { mtimeNs, ctimeNs, size } = statSync(path, { bigint: true });
    const stamp = `${mtimeNs} ${ctimeNs} ${size}`;
    const known = texts(path, () => ({ stamp: '', text: '' }));
    if (known.stamp === stamp) return known.text;
    const text = await readFile(path, 'utf8');
    Object.assign(known, { stamp, text });
    return text;
  } catch {
    return null;
  }
}

/** 本文が使う名前から、描けない理由を足す。`members` は、断るメンバーの名前（状態そのもののファイルだけ）。`location` は、その変数を渡せるか */
function check(
  reading: ModuleReading, source: string, at: { line: number; column: number } | null, file: URL | null, members: ReadonlySet<string>, location: boolean, reasons: Reason[],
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
    ...reading.globals.filter(({ name, variable }) => DOM_NAMES.has(name) && !(location && variable && name === 'location')),
    ...reading.members.filter(({ name }) => members.has(name)),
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
      imports.set(url.href, readText(url).then((source) => (source === null ? null : { source, reading: readStateModule(source, url).reading })));
    }
    const found = await imports.get(url.href)!;
    // 無いファイルは覚えない（後で置かれるかもしれない）。import が、無いと言う
    if (found === null) {
      imports.delete(url.href);
      continue;
    }
    check(found.reading, found.source, null, url, new Set(), false, reasons);
    await follow(found.reading, url, reasons, seen);
  }
}
