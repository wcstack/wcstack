import {
  copyState, UnsupportedPageError, type CompiledPage, type ParseContent, type ParsedNode, type Reason, type StateSource, type StringElements, type VolumeState,
} from '@wcstack/state/string';
import { draw, type RequestOptions } from './draw';
import { line, planPage, type Plan } from './plan';
import { recent } from './recent';
import { VERSION } from './version';

export interface CompileOptions {
  /**
   * `<wcs-state src>` に書いた文字列ごとの、状態のオブジェクト（そのファイルが `export default` するもの）。
   * 描画ごとに写しを使うので、渡したものは変わらない
   */
  states?: Record<string, object>;
  /** サーバーで描く要素のパッケージ（`renderToString` と同じ） */
  elements?: readonly StringElements[];
}

/** 先に読んでおいたページ */
export interface Page {
  /** `data` は、ページに空で書いた `<script type="application/json" id="…">` の id ごとの値 */
  render(data?: Record<string, unknown>, options?: RequestOptions): Promise<string>;
  /** `JSON.stringify(page)` で保存するもの。`@wcstack/server-lite/compiled` の `revive` が読む */
  toJSON(): SavedPage;
}

/** 保存したページ。`root` の形は公開の約束ではなく、同じ版（major.minor）の `revive` だけが読む */
export interface SavedPage {
  release: string;
  root: unknown;
}

const HTML = 'http://www.w3.org/1999/xhtml';
const hole = (i: number): string => `\uE000wcs${i}\uE001`;
const HOLES = /\uE000wcs(\d+)\uE001/g;
/** `<wcs-state>` の JSON が、まるごとデータブロックのもの */
const HOLE = /^\uE000wcs(\d+)\uE001$/;

/** 読んだ木からページを作る。`parseContent` が無ければ、`html:` の束縛のあるページは断る */
export function pageOf(root: ParsedNode, parseContent: ParseContent | null, { states = {}, elements = [] }: CompileOptions): Page {
  for (const [src, state] of Object.entries(states)) checkState(src, state);
  // （ルートの中のものは描くまで読まれないので、ここで探す）
  if (parseContent === null) refuse(htmlBindings(root));
  const blocks = openBlocks(root);
  const compiled = recent<CompiledPage>();
  const plan = (options: RequestOptions): Plan => planPage(root, parseContent, compiled, { ...options, elements });

  /** データを書き入れたページ。描けなければ理由を投げる。`texts` は、データブロックごとの JSON */
  const fill = ({ unread, compile }: Plan, mustache: boolean, texts: readonly string[]): CompiledPage => {
    const page = compile(mustache);
    const filled = blocks.map(() => 0);
    // （番号がブロックより大きいものは、ページがたまたま書いた文字）
    const ops = page.ops.map((op) => (typeof op !== 'string' ? op : op.replace(HOLES, (mark, i) => (filled[i]++, texts[i]?.replace(/</g, '\\u003c') ?? mark))));
    // （束縛のある要素の中のものは、`ops` の関数の中にある）
    refuse([...unread, ...page.reasons, ...misplaced(blocks.filter((_block, i) => filled[i] !== 1))]);
    return { ...page, ops };
  };

  /** 描画 1 回分の状態 */
  const load = ({ json, src }: StateSource, texts: readonly string[]): Record<string, any> => {
    if (json === null) return copyState(states[src!]);
    const block = HOLE.exec(json);
    return JSON.parse(block === null ? json : texts[Number(block[1])]);
  };

  // 起動時に分かることは、ここで調べる。残りは描くときに: ルートで描き方の変わるページと、ルートの状態がデータの
  // ページの `{{ }}`（読むかを、データの `$behavior` が決める）
  const first = plan({});
  const { source, volumes } = first.compile(true);
  const reasons = [...[source, ...volumes].flatMap((from) => unreadable(from, states)), ...undrawable(source, states), ...misplaced(blocks.filter(({ writable }) => !writable))];
  // （状態のありかが分からない理由は、描き方のほうにある）
  if (reasons.length > 0 || (source.json === null && source.src === null)) refuse([...first.compile(false).reasons, ...reasons]);
  if (elements.every((given) => given.prepare === undefined)) {
    fill(first, !HOLE.test(source.json ?? '') && mustacheOf(load(source, [])), blocks.map(() => ''));
  }

  return {
    async render(data = {}, options = {}) {
      const texts = textsOf(blocks, data);
      return draw(options, async () => {
        const at = plan(options);
        const state = load(source, texts);
        return {
          page: fill(at, mustacheOf(state), texts), requests: at.requests, state,
          // volume の失敗はページを止めない（`renderToString` と同じ）
          volumes: volumes.map((from): VolumeState => {
            try {
              return { state: load(from, texts) };
            } catch (error) {
              return { error };
            }
          }),
        };
      });
    },
    toJSON: () => ({ release: VERSION, root: save(root) }),
  };
}

/** 木を、JSON で書けるものにする。親への参照と、元の HTML の中の位置と、`treeOf` が分かるもの（要素の名前、HTML の名前空間）を除く */
function save({ parentNode: _parent, sourceCodeLocation: _at, tagName: _name, namespaceURI, childNodes, content, ...own }: ParsedNode): ParsedNode {
  return {
    ...own, ...(namespaceURI !== HTML && { namespaceURI }), ...(childNodes && { childNodes: childNodes.map(save) }), ...(content && { content: save(content) }),
  };
}

/** 保存したページの木。渡したもの（import した JSON は共有される）は変えない */
export function treeOf(saved: SavedPage): ParsedNode {
  if (typeof saved?.release !== 'string' || !Array.isArray((saved.root as ParsedNode | undefined)?.childNodes)) throw new TypeError('[@wcstack/server-lite] revive() takes the parsed JSON of a page that compile() read: JSON.parse(text).');
  if (line(saved.release) !== line(VERSION)) {
    throw new Error(`[@wcstack/server-lite] the page was saved by ${saved.release} and this is ${VERSION}: save it again with the same version.`);
  }
  return (function link(n: ParsedNode, parentNode: ParsedNode | null): ParsedNode {
    const to: ParsedNode = { ...n, parentNode };
    if (n.attrs) Object.assign(to, { tagName: n.nodeName, namespaceURI: n.namespaceURI ?? HTML });
    if (n.childNodes) to.childNodes = n.childNodes.map((c) => link(c, to));
    if (n.content) to.content = link(n.content, null);
    return to;
  })(saved.root as ParsedNode, null);
}

function checkState(src: string, state: unknown): void {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    throw new TypeError(`[@wcstack/server-lite] states["${src}"] is not an object: pass what the file exports as default.`);
  }
  if ((state as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] === 'Module') {
    throw new TypeError(`[@wcstack/server-lite] states["${src}"] is the module, not its state: import the default export (import state from "…").`);
  }
}

function refuse(reasons: Reason[]): void {
  if (reasons.length > 0) throw new UnsupportedPageError(reasons);
}

const mustacheOf = (state: Record<string, any>): boolean => state?.$behavior?.enableMustache !== false;

/** `<wcs-state>` の状態が、渡されたものに無い理由 */
function unreadable({ json, src, inline, at }: StateSource, states: Record<string, object>): Reason[] {
  if (inline !== null) return [{ message: 'an inline state: write it in a file, name it with src= and pass what it exports in "states"', line: at?.line ?? null, column: at?.column ?? null }];
  if (json !== null || src === null || Object.hasOwn(states, src)) return [];
  return [{ message: `no state for <wcs-state src="${src}">: pass what the file exports as states["${src}"]`, line: null, column: null }];
}

/** 描画が断るメンバー（drawPage）のうち、渡された状態で分かるもの */
function undrawable({ src }: StateSource, states: Record<string, object>): Reason[] {
  const state = src !== null && Object.hasOwn(states, src) ? (states[src] as Record<string, unknown>) : {};
  return ['$features', '$renderedCallback'].filter((key) => state[key] !== undefined).map((key) => ({ message: `the state's ${key}`, line: null, column: null }));
}

interface Block {
  id: string;
  writable: boolean;
  line: number | null;
  column: number | null;
}

/** 値を HTML として解析する束縛 */
function htmlBindings(n: ParsedNode): Reason[] {
  const own = (n.attrs ?? []).filter(({ name, value }) => name === 'data-wcs' && /(?:^|;)\s*(?:html|innerHTML)\s*[#:]/.test(value));
  return [
    ...own.map(({ value }): Reason => ({ message: `<${n.nodeName} data-wcs="${value}"> needs an HTML parser, and a saved page has none: use compile()`, line: null, column: null })),
    ...(n.childNodes ?? []).flatMap(htmlBindings), ...(n.content ? htmlBindings(n.content) : []),
  ];
}

const misplaced = (blocks: Block[]): Reason[] => blocks.map(({ id, line, column }) => ({
  message: `the data of <script id="${id}"> cannot be written there: put it outside <template>, <svg> and elements with a binding`, line, column,
}));

/** 空の（保存したページでは、番号の書いてある）`<script type="application/json" id="…">` を集め、書き入れられるものの中身に番号を書いておく */
function openBlocks(root: ParsedNode): Block[] {
  const blocks: Block[] = [];
  (function walk(n: ParsedNode, outside: boolean): void {
    const attr = (name: string): string | undefined => n.attrs?.find((a) => a.name === name)?.value;
    const id = attr('id');
    if (n.nodeName === 'script' && attr('type') === 'application/json' && id && n.childNodes!.every((c) => c.value?.trim() === '' || HOLE.test(c.value ?? ''))) {
      // （`<svg>` の中の script は、中身を文字参照で書くので、JSON を書き入れられない）
      const writable = outside && n.namespaceURI === HTML;
      if (writable) n.childNodes = [{ nodeName: '#text', value: hole(blocks.length), parentNode: n }];
      blocks.push({ id, writable, line: n.sourceCodeLocation?.startLine ?? null, column: n.sourceCodeLocation?.startCol ?? null });
    }
    n.childNodes?.forEach((c) => walk(c, outside));
    if (n.content) walk(n.content, false);
  })(root, true);
  return blocks;
}

/** データブロックごとの JSON。渡し忘れも、ページに無い id も、黙って空のページにしない */
function textsOf(blocks: readonly Block[], data: Record<string, unknown>): string[] {
  for (const id of Object.keys(data)) {
    if (!blocks.some((block) => block.id === id)) {
      throw new TypeError(`[@wcstack/server-lite] render() was given data for "${id}", and the page has no empty <script type="application/json" id="${id}">.`);
    }
  }
  return blocks.map(({ id }) => {
    const value = Object.hasOwn(data, id) ? data[id] : undefined;
    // （Promise の JSON は `{}`: 何も無いページになる）
    const text = value instanceof Promise ? undefined : JSON.stringify(value);
    if (text === undefined) throw new TypeError(`[@wcstack/server-lite] render() needs the data of <script type="application/json" id="${id}">: a value JSON can hold (not a promise), as data["${id}"].`);
    return text;
  });
}
