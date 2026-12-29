import {
  copyState, UnsupportedPageError, type CompiledPage, type ParseContent, type ParsedNode, type Reason, type StateSource, type StringElements, type VolumeState,
} from '@wcstack/state/string';
import { draw, type RequestOptions } from './draw';
import { parse, parseContent } from './page';
import { planPage, type Plan } from './plan';
import { recent } from './recent';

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
}

/**
 * ページの HTML（`<body>` の中身）を 1 度だけ読み、リクエストごとにはデータだけを渡して描くページを作る。
 *
 * 出す HTML は、同じデータを書いたページを `renderToString` に渡したときと同じ。描けないページは、ここで
 * `UnsupportedPageError` になる（`<wcs-router>` のページは、ルートが決まる `render` で）。
 */
export function compile(html: string, options: CompileOptions = {}): Page {
  return pageOf(parse(html), parseContent, options);
}

const HTML = 'http://www.w3.org/1999/xhtml';
const hole = (i: number): string => `\uE000wcs${i}\uE001`;
const HOLES = /\uE000wcs(\d+)\uE001/g;
/** `<wcs-state>` の JSON が、まるごとデータブロックのもの */
const HOLE = /^\uE000wcs(\d+)\uE001$/;

function pageOf(root: ParsedNode, parseContent: ParseContent, { states = {}, elements = [] }: CompileOptions): Page {
  for (const [src, state] of Object.entries(states)) checkState(src, state);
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
  };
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

const misplaced = (blocks: Block[]): Reason[] => blocks.map(({ id, line, column }) => ({
  message: `the data of <script id="${id}"> cannot be written there: put it outside <template>, <svg> and elements with a binding`, line, column,
}));

/** 空の `<script type="application/json" id="…">` を集め、書き入れられるものの中身に番号を書いておく */
function openBlocks(root: ParsedNode): Block[] {
  const blocks: Block[] = [];
  (function walk(n: ParsedNode, outside: boolean): void {
    const attr = (name: string): string | undefined => n.attrs?.find((a) => a.name === name)?.value;
    const id = attr('id');
    if (n.nodeName === 'script' && attr('type') === 'application/json' && id && n.childNodes!.every((c) => c.value?.trim() === '')) {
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
