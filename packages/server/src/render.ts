import { AsyncLocalStorage } from 'node:async_hooks';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { copyFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Window } from '@wcstack/happy-dom';
import type { Reason, StringElements } from '@wcstack/state/string';
import { readStateModule } from './lite/stateModule';
import { getSsrSnapshotBuilder, SSR_MODULE_RESOLVER_KEY, SSR_ORCHESTRATED_VALUE, SSR_STATE_LOADER_KEY, type SsrStateLoader } from './protocol/ssrSnapshot';
import { importsDataUrls, vmRunsCode } from './runtimeSupport';
import { setInnerHTML } from './setInnerHTML';
import type { TextRender } from './text';

/**
 * globalThis を差し替える renderToString の並列実行を防止する Mutex。
 * 同一 Node プロセス内で複数リクエストが同時に renderToString を呼んでも
 * シリアライズされ、グローバル状態の衝突を防ぐ。
 */
class Mutex {
  private _queue: (() => void)[] = [];
  private _locked = false;

  async acquire(): Promise<() => void> {
    if (this._locked) {
      await new Promise<void>(resolve => this._queue.push(resolve));
    }
    this._locked = true;
    return () => {
      this._locked = false;
      this._queue.shift()?.();
    };
  }
}

const renderMutex = new Mutex();

/**
 * 同時に進む描画（`RenderOptions.concurrent`）の、描画ごとの値。`AsyncLocalStorage` で、その描画の中で
 * 走るコードにだけ見える。後始末で空にする（描画の中で作られた非同期の資源は、スコープを持ち続けるため）。
 */
interface RenderScope {
  window?: Window;
  /** DOM の無い描画（`renderer: "auto"`）: 読まれた DOM の名前。DOM の名前は、ここでは undefined */
  reads?: string[];
  URL?: typeof URL;
  Blob?: typeof Blob;
  fetch?: typeof fetch;
  /** `URL` を作り直しても（`baseUrl`）、同じ描画は同じものを使う */
  inline?: InlineModuleUrls;
  resolver?: (url: string) => string | null;
  loadState?: SsrStateLoader;
}
const renderScope = new AsyncLocalStorage<RenderScope>();
let switching = false;
/** アクセサが描画の外のコードに返す、プロセスの値（描画の外で代入されたものを含む） */
const outside: Record<string | symbol, unknown> = {};
/** スコープにまだ値が無い */
const UNSET = Symbol('unset');

/**
 * `globalThis` の、描画が置く名前を、いまの描画の値を返すアクセサにする（プロセスで一度）。描画の外では、
 * プロセスのもとの値（その後に代入されたものを含む）を返す。アクセサは描画の外で作る — 描画の中で作った関数を
 * グローバルに置くと、その関数が描画のスコープを閉じ込め、描画のウィンドウを持ち続ける。
 */
function installSwitching(): void {
  if (switching) return;
  switching = true;
  const g = globalThis as Record<string | symbol, unknown>;
  const switchName = (key: string | symbol, inside: (scope: RenderScope) => unknown): void => {
    const original = Object.getOwnPropertyDescriptor(g, key);
    // workerd は `fetch` や `CustomEvent` を globalThis のプロトタイプに持つ: 自分のものでなくても、いま読める値を覚える
    outside[key] = original && 'value' in original ? original.value : g[key];
    Object.defineProperty(g, key, {
      configurable: true,
      enumerable: original?.enumerable ?? true,
      get() {
        const scope = renderScope.getStore();
        const value = scope ? inside(scope) : UNSET;
        return value === UNSET ? outside[key] : value;
      },
      set(value) {
        if (!renderScope.getStore()) outside[key] = value;
      },
    });
  };
  for (const key of GLOBALS_KEYS) {
    // Node が自分で持つものは、DOM の無い描画にも見せる
    const own = key === 'Event' || key === 'CustomEvent';
    switchName(key, (scope) => {
      if (scope.reads !== undefined && !own) {
        scope.reads.push(key);
        return undefined;
      }
      return scope.window ? (scope.window as unknown as Record<string, unknown>)[key] : UNSET;
    });
  }
  switchName('URL', (scope) => scope.URL ?? UNSET);
  switchName('Blob', (scope) => scope.Blob ?? UNSET);
  switchName('fetch', (scope) => scope.fetch ?? UNSET);
  switchName(SSR_MODULE_RESOLVER_KEY, (scope) => scope.resolver ?? UNSET);
  switchName(SSR_STATE_LOADER_KEY, (scope) => scope.loadState ?? UNSET);
}

/**
 * 最初の `concurrent` の描画がアクセサを置く。mutex を取ってから — `concurrent` の無い描画がグローバルを
 * 差し替えている最中に置くと、その描画の値をプロセスの値として覚え、その描画の後始末（状態の口は
 * defineProperty と delete で戻す）がアクセサを消す。
 */
async function installSwitchingBetweenRenders(): Promise<void> {
  const releaseMutex = await renderMutex.acquire();
  try {
    installSwitching();
  } finally {
    releaseMutex();
  }
}

/**
 * 同時に進む描画の値をスコープに置く（installRenderGlobals と installModuleResolver の代わりで、グローバルには
 * 触れない）。返す関数はスコープを空にし、Bun で書いた状態のファイルの写しを消す。
 */
function enterRenderScope(
  scope: RenderScope,
  window: Window,
  refuseInlineModules: boolean,
  resolve: RenderOptions['resolveModule'],
): () => void {
  const loaders = moduleLoaders(resolve);
  const inline = inlineModuleUrls(refuseInlineModules, outside.Blob as typeof Blob, outside.URL as typeof URL);
  scope.window = window;
  scope.Blob = inline.Blob;
  scope.URL = scopedURL(inline, undefined);
  scope.inline = inline;
  scope.resolver = loaders.resolver;
  scope.loadState = loaders.loadState;
  return () => {
    scope.window = scope.URL = scope.Blob = scope.fetch = scope.inline = scope.resolver = scope.loadState = undefined;
    loaders.removeCopies();
  };
}

/** 同時に進む描画の `URL`（installInlineModuleUrls と installBaseUrl の両方を、プロセスの `URL` に触れずに） */
function scopedURL(inline: InlineModuleUrls, base: string | undefined): typeof URL {
  const Scoped = urlAgainst(outside.URL as typeof URL, base);
  Scoped.createObjectURL = inline.createObjectURL;
  Scoped.revokeObjectURL = inline.revokeObjectURL;
  return Scoped;
}

/**
 * DOM を作らずに描く（`renderer: "auto"`）。描けなければ理由を返す。`concurrent` の描画と同じアクセサを通し、隣で進む
 * happy-dom の描画の `document` や `fetch` を見ない。グローバルに触れないので、mutex は待たない。
 */
async function renderWithoutDom(html: string, options: RenderOptions): Promise<TextRender> {
  if (!vmRunsCode()) return { reasons: [{ message: 'this runtime cannot evaluate the state (node:vm runs no code)', line: null, column: null }] };
  const { renderText } = await import('./text.js');
  if (!switching) await installSwitchingBetweenRenders();
  const reads: string[] = [];
  const scope: RenderScope = { reads };
  const base = options.baseUrl ?? (options.url === undefined ? undefined : new URL(options.url).origin);
  if (base) {
    scope.URL = urlAgainst(outside.URL as typeof URL, base);
    if (typeof outside.fetch === 'function') scope.fetch = fetchAgainst(outside.fetch as typeof fetch, outside.URL as typeof URL, base);
  }
  try {
    return await renderScope.run(scope, () => renderText(html, options, reads));
  } finally {
    scope.reads = scope.URL = scope.fetch = undefined;
  }
}

/** 同時に進む描画の installBaseUrl */
function scopeBaseUrl(scope: RenderScope, base: string): void {
  scope.URL = scopedURL(scope.inline!, base);
  const origFetch = outside.fetch;
  if (typeof origFetch === 'function') {
    scope.fetch = fetchAgainst(origFetch as typeof fetch, outside.URL as typeof URL, base);
  }
}

export const GLOBALS_KEYS = [
  'document', 'customElements', 'HTMLElement',
  'DocumentFragment', 'Node', 'NodeFilter', 'Comment', 'Text',
  'MutationObserver', 'ShadowRoot', 'Element', 'HTMLTemplateElement',
  // URL を持つコンポーネント（@wcstack/router 等）が window.location /
  // history を読めるようにする（docs/ssr-router-design.md §3.1）。
  'window', 'location', 'history',
  // コンポーネントが発火するイベントをレンダリングウィンドウの realm に揃える。
  // Node ネイティブの CustomEvent は happy-dom の EventTarget に拒否される
  // （"parameter 1 is not of type 'Event'"）。vitest の happy-dom 環境では
  // グローバルが happy-dom 側なので隠れ、素の Node サーバーでだけ顕在化する
  'Event', 'CustomEvent',
];

/**
 * happy-dom の Window が、VM の文脈（`node:vm`）で window に写す名前（`@wcstack/happy-dom` の
 * `lib/window/VMGlobalPropertyScript.js` の `this.X = globalThis.X;`。happy-dom 21.0.4 と同じ）。__tests__ が、
 * 入っているもののスクリプトと突き合わせる。
 */
export const WINDOW_INTRINSICS: readonly string[] = [
  'ArrayBuffer', 'Boolean', 'DataView', 'Date', 'Error', 'EvalError', 'Float32Array', 'Float64Array',
  'GLOBAL', 'Infinity', 'Int16Array', 'Int32Array', 'Int8Array', 'Intl', 'JSON', 'Map', 'Math', 'NaN',
  'Number', 'Promise', 'RangeError', 'ReferenceError', 'RegExp', 'Reflect', 'Set', 'Symbol', 'SyntaxError',
  'String', 'TypeError', 'URIError', 'Uint16Array', 'Uint32Array', 'Uint8Array', 'Uint8ClampedArray',
  'WeakMap', 'WeakSet', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'eval',
  'escape', 'global', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'root', 'undefined', 'unescape',
  'AbortController', 'AbortSignal', 'Array', 'Object', 'Function',
];

/**
 * 描画の window のクラス。描画に使う DOM（`@wcstack/happy-dom` — happy-dom の、描画のために速くした fork）は、
 * このモジュールの import ではなく、最初の描画がここで読む: 読むのに数百 ms かかり、`@wcstack/testing` の
 * `mount()` のように `waitForReady` / `setInnerHTML` / `installGlobals` だけを使う側は、自分の happy-dom の
 * ほかに 2 つめを、テストファイルごとに読むことになるので。どの描画も始める前に読み終わるのを待つので、描画が
 * グローバルを差し替えている間に読むことは無い。
 *
 * `node:vm` がコードを実行できるランタイム（Node・Bun・Deno）では happy-dom の Window そのもの。
 * できないランタイム（Cloudflare Workers の workerd — `node:vm` がスタブで、`Script.runInContext` が必ず投げる）
 * では、happy-dom が VM の文脈で window に写す組み込みの値を、この realm から直接写す（happy-dom 自身の
 * GlobalWindow と同じ形）。以前は workerd では `new Window()` が投げ、どの描画も失敗した（#852）。VM の文脈は
 * この写しのためだけに作られていた — happy-dom に JavaScript を評価させない（enableJavaScriptEvaluation は
 * 既定の false）ので。写すのは関数とオブジェクトで、この realm の global（Node の `global`）は写さない: VM の
 * 文脈を通した window でも、`global` / `GLOBAL` / `root` と `Infinity` / `NaN` / `undefined` は undefined のまま。
 */
async function defineRenderWindow() {
  const { PropertySymbol, Window } = await import('@wcstack/happy-dom');
  return class RenderWindow extends Window {
    protected [PropertySymbol.setupVMContext](): void {
      if (vmRunsCode()) {
        super[PropertySymbol.setupVMContext]();
        return;
      }
      const window = this as unknown as Record<string, unknown>;
      const realm = globalThis as unknown as Record<string, unknown>;
      for (const name of WINDOW_INTRINSICS) {
        const value = realm[name];
        if ((typeof value === 'function' || (typeof value === 'object' && value !== null)) && value !== globalThis) {
          window[name] = value;
        }
      }
    }
  };
}

type RenderWindowClass = new (options?: { url?: string }) => Window;

let renderWindow: Promise<RenderWindowClass> | undefined;

/** `installGlobals` に最後に渡された happy-dom の window のクラス */
let installedWindowClass: RenderWindowClass | undefined;

/** happy-dom の window なら、そのクラス */
function happyDomWindowClass(window: object | undefined): RenderWindowClass | undefined {
  return window && 'happyDOM' in window ? window.constructor as RenderWindowClass : undefined;
}

/**
 * グローバルに置かれた happy-dom の文書の window。`document.defaultView` は使えない: vitest の環境は、globalThis を
 * 返すように書き換える。happy-dom は、文書のクラスの prototype に、内部のシンボル（`Symbol('window')`）で持つ
 */
function globalHappyDomWindow(): object | undefined {
  const document = globalThis.document as unknown as Record<symbol, object> | undefined;
  for (let holder: object | null = document ?? null; holder; holder = Object.getPrototypeOf(holder)) {
    const key = Object.getOwnPropertySymbols(holder).find((symbol) => symbol.description === 'window');
    if (key) return document![key];
  }
  return undefined;
}

/**
 * 描画の window のクラス（プロセスで 1 つ。最初の描画が決める）。
 *
 * プロセスがすでに happy-dom の window を使っていれば — vitest の `environment: 'happy-dom'`、`installGlobals()` —
 * そのライブラリで描く。要素のクラス（`WcsState extends HTMLElement`）は、パッケージが評価されたときの
 * `HTMLElement` を継ぎ、あるライブラリのものを別のライブラリの文書は作れない（`TypeError: Illegal constructor`）。
 * 利用者のテストが bootstrapState() を済ませてから renderToString() を呼ぶと、そうなる。
 */
export function loadRenderWindow(): Promise<RenderWindowClass> {
  if (!renderWindow) {
    const inUse = happyDomWindowClass(globalHappyDomWindow()) ?? installedWindowClass;
    renderWindow = inUse ? Promise.resolve(inUse) : defineRenderWindow();
  }
  return renderWindow;
}

/**
 * `installGlobals` に渡せる window。happy-dom のもの（どの版でも）でも `@wcstack/happy-dom` のものでもよい —
 * 読むのは {@link GLOBALS_KEYS} の値だけ。Window のクラスで書くと、非公開のメンバーがあるので、描画に使う
 * 版のものしか受け付けない型になる。
 */
export interface GlobalsWindow {
  readonly window: unknown;
  readonly document: unknown;
  readonly customElements: unknown;
}

export function installGlobals(window: GlobalsWindow): () => void {
  installedWindowClass = happyDomWindowClass(window) ?? installedWindowClass;
  return installRenderGlobals(window, false);
}

/**
 * installGlobals の中身。`refuseInlineModules`: data: URL を import できないランタイム（workerd）の描画 — inline
 * の状態は、読めない data: URL を渡さず、理由を言う例外で初期化を失敗させる（installInlineModuleUrls）。
 */
function installRenderGlobals(window: GlobalsWindow, refuseInlineModules: boolean): () => void {
  const saved: Record<string, any> = {};
  for (const key of GLOBALS_KEYS) {
    saved[key] = (globalThis as any)[key];
    (globalThis as any)[key] = (window as any)[key];
  }
  const restoreInlineModules = installInlineModuleUrls(refuseInlineModules);
  return () => {
    restoreInlineModules();
    for (const key of GLOBALS_KEYS) {
      (globalThis as any)[key] = saved[key];
    }
  };
}

/** `installInlineModuleUrls` の Blob が覚えている、作られたときの中身 */
const blobParts = new WeakMap<Blob, readonly unknown[]>();
/** inline の状態を読んだ回数（data: URL を読み込みごとに別にする） */
let inlineLoads = 0;

/** data: URL を import できないランタイムで、inline の状態を読もうとしたとき */
const INLINE_STATE_UNSUPPORTED =
  '[@wcstack/server] An inline <script type="module"> state cannot be evaluated in this runtime, which imports no data: URL ' +
  '(Cloudflare Workers, which refuses eval as well). Put the state in a file — <wcs-state src="./state.js"> — and map it with ' +
  'renderToString({ resolveModule }) to a module the runtime can load (on Cloudflare Workers, one uploaded with the Worker).';

/**
 * inline の `<wcs-state>`（`<script type="module">`）は、その Blob に `URL.createObjectURL` が付けた URL から
 * import される。blob: URL はサーバーのランタイム（Node・Bun・Deno）が import しないので、この間だけ
 * JavaScript の Blob には base64 の data: URL を返す。percent-encoding ではなく base64 なのは、Bun（1.4.5）が
 * 本文に `.` のある percent-encoded の data: URL を JavaScript として読まず、`default` が URL の文字列の
 * モジュールを返すから — 4.34 までは createObjectURL を外して state の percent-encoded のフォールバックに
 * 任せていて、Bun では inline の状態がほとんど初期化に失敗した（#850）。読み込みごとに末尾の注釈で URL を
 * 変え、描画の間でモジュールを共有しない。中身は同期で要るので、この間の `Blob` は作られたときの中身を覚える
 * （`instanceof Blob` は元の Blob のものに従う）。ほかの Blob は元の createObjectURL に渡す。
 *
 * `refuse`: data: URL を import できないランタイム（Cloudflare Workers の workerd。eval も無く、実行時に文字列から
 * モジュールを作る道が無い）。inline の状態には URL を渡さず、何をすればよいかを言って投げる — 以前は data: URL を
 * 渡し、state の「Module not found: data:…」に CSP の案内が付いた（#852）。
 */
function installInlineModuleUrls(refuse: boolean): () => void {
  const NativeBlob = globalThis.Blob;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const urls = inlineModuleUrls(refuse, NativeBlob, URL);
  globalThis.Blob = urls.Blob;
  URL.createObjectURL = urls.createObjectURL;
  URL.revokeObjectURL = urls.revokeObjectURL;
  return () => {
    globalThis.Blob = NativeBlob;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  };
}

/** inline の状態を data: URL から読ませる `Blob` と、`URL` の 2 つの静的メソッド（installInlineModuleUrls を参照） */
interface InlineModuleUrls {
  Blob: typeof Blob;
  createObjectURL: (obj: Blob | MediaSource) => string;
  revokeObjectURL: (url: string) => void;
}

/**
 * installInlineModuleUrls が置くもの。`NativeBlob` と `OrigURL` はプロセスのもの。同時に進む描画（concurrent）は、
 * グローバルに置かずに描画のスコープに持つ。
 */
function inlineModuleUrls(refuse: boolean, NativeBlob: typeof Blob, OrigURL: typeof URL): InlineModuleUrls {
  const origCreateObjectURL = OrigURL.createObjectURL;
  const origRevokeObjectURL = OrigURL.revokeObjectURL;
  class RememberingBlob extends NativeBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      if (parts) blobParts.set(this, parts);
    }
    static [Symbol.hasInstance](value: unknown): boolean {
      return value instanceof NativeBlob;
    }
  }
  return {
    Blob: RememberingBlob as typeof Blob,
    createObjectURL: (obj: Blob | MediaSource): string => {
      const parts = blobParts.get(obj as Blob);
      if (parts && /^(?:application|text)\/javascript\b/.test((obj as Blob).type) && parts.every((p) => typeof p === 'string')) {
        if (refuse) throw new Error(INLINE_STATE_UNSUPPORTED);
        return 'data:text/javascript;base64,' + Buffer.from(`${parts.join('')}\n//${++inlineLoads}`, 'utf8').toString('base64');
      }
      return origCreateObjectURL.call(OrigURL, obj as Blob);
    },
    revokeObjectURL: (url: string): void => {
      if (!url.startsWith('data:')) origRevokeObjectURL.call(OrigURL, url);
    },
  };
}

/**
 * `"/"` で始まる URL を `baseUrl` で解決させる。`URL` のコンストラクタ（`new URL("/x")`）と `fetch("/x")` の
 * 両方 — `URL` を差し替えるだけでは、それを内部で使う Node の fetch（undici）にしか効かず、Bun と Deno の
 * fetch は相対 URL で失敗していた（#850）。fetch は文字列の URL だけを解決して渡す（`URL` と `Request` は
 * そのまま）。
 */
export function installBaseUrl(baseUrl: string): () => void {
  const OrigURL = globalThis.URL;
  globalThis.URL = urlAgainst(OrigURL, baseUrl);
  // 静的メソッドを引き継ぐ
  globalThis.URL.createObjectURL = OrigURL.createObjectURL;
  globalThis.URL.revokeObjectURL = OrigURL.revokeObjectURL;
  const origFetch = globalThis.fetch;
  if (typeof origFetch === 'function') {
    globalThis.fetch = fetchAgainst(origFetch, OrigURL, baseUrl);
  }
  return () => {
    globalThis.URL = OrigURL;
    globalThis.fetch = origFetch;
  };
}

/**
 * `"/"` で始まる文字列を `base` で解決する `URL`（`base` が無ければ `OrigURL` と同じに解決する）。
 * 基底に `about:blank` を渡されたときも `base` で解決する: `url` の無い描画では `document.baseURI` が
 * それで、`<wcs-state src>` の相対の URL は `baseUrl` を渡しても `Invalid URL` で失敗していた。
 */
function urlAgainst(OrigURL: typeof URL, base: string | undefined): typeof URL {
  return class extends OrigURL {
    constructor(input: string | URL, inputBase?: string | URL) {
      if (base !== undefined && (inputBase === undefined ? typeof input === 'string' && input.startsWith('/') : String(inputBase) === 'about:blank')) {
        super(input as string, base);
      } else {
        super(input as string, inputBase);
      }
    }
  } as typeof URL;
}

/** `"/"` で始まる文字列の URL を `base` で解決してから `origFetch` に渡す fetch（`URL` と `Request` はそのまま） */
function fetchAgainst(origFetch: typeof fetch, OrigURL: typeof URL, base: string): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    origFetch(typeof input === 'string' && input.startsWith('/') ? new OrigURL(input, base).href : input, init)) as typeof fetch;
}

/**
 * 同期の bootstrap 関数、または非同期ローダー。
 * `HTMLElement` を継承するクラスはモジュール評価時にグローバルの `HTMLElement` を
 * 参照するため、純 Node 環境ではトップレベル import できないパッケージがある。
 * その場合は `async () => (await import('@wcstack/router')).bootstrapRouter()` の
 * ように非同期ローダーを渡す — 呼び出しは installGlobals の後なので、モジュール
 * 評価時にはグローバルが揃っている（docs/ssr-router-design.md §3.1）。
 */
export type BootstrapFunction = () => void | Promise<void>;

/** `renderer: "auto"` が、ページをどちらで描いたか */
export interface RenderDecision {
  /** `"string"`: DOM を作らずに描いた。`"dom"`: happy-dom で描く */
  renderer: 'string' | 'dom';
  /** happy-dom で描く理由（`"string"` なら空）。`line` / `column` は渡した HTML の中の位置（HTML の外のことなら null） */
  reasons: Reason[];
}

export interface RenderOptions {
  /** 相対 URL を解決するベース URL (例: "http://localhost:3001")。省略時は `url` の origin */
  baseUrl?: string;
  /** bootstrap 関数の配列。省略時は @wcstack/state を自動ロード */
  bootstraps?: BootstrapFunction[];
  /**
   * このリクエストの完全 URL (例: "http://localhost:3000/products/1")。
   * `window.location` / `document.baseURI` に反映される。ルーティングする
   * コンポーネント（@wcstack/router 等）のサーバーレンダリングに必要
   * （docs/ssr-router-design.md §3.1）。
   */
  url?: string;
  /**
   * `<head>` へ注入する `<base href>` の値。`url` 指定時の既定は "/"。
   * ブラウザで `<base>` を置く SPA と同じ条件をサーバー内に再現する
   * （深い URL でも、相対 URL と router の basename はここから決まる）。サブパス配備では明示する。
   */
  baseHref?: string;
  /**
   * ページが ready になるのを待つ上限（ミリ秒・既定 30,000）。
   *
   * **無効（無制限）になる値**: `0` 以下・`NaN`・`2,147,483,647`（2^31−1）より大きい値
   * （`Infinity` を含む）。上限を外したいときは `0` を渡すのが正規の書き方。
   * 大きすぎる値を無制限に倒しているのは Node の都合で、`setTimeout` は 2^31−1 を超える
   * delay（`Infinity` も）を **1 ms に丸める** — 「上限を上げたつもり」が即時タイムアウトに
   * 反転するため（実測: `Infinity` で 13 ms で reject）。
   *
   * **プロセス毒性の防波堤**（サイクル 4 の指摘 3）。`renderToString` は `globalThis` を
   * 差し替えるため `renderMutex` で直列化しており、解放は `finally` にある。1 ページの
   * 不具合で `waitForReady` が永久 pending になると `finally` に到達せず、**以後そのプロセスの
   * 健全なページまで永久に返らなくなる**（実測済み）。上限を超えたら reject して `finally` へ
   * 抜け、mutex を必ず解放する。既定は十分長く取ってあり、正常なページは触れない。
   *
   * 実時間の最悪値は `timeoutMs + CLEANUP_MIN_TIMEOUT_MS`。ready 待ちと `finally` の
   * 後始末（バインディング構築の drain）は**同じ予算を共有**し、後始末は残り時間、
   * 残っていなければ最低 {@link CLEANUP_MIN_TIMEOUT_MS} だけ待つ（0 にすると
   * 「上限なし」と同義になり mutex が漏れるため）。`0`（無制限）では後始末も無制限。
   */
  timeoutMs?: number;
  /**
   * `<wcs-state src>` のモジュールを読むローカルのファイル。ページが名指す URL（`baseUrl` / `url` で解決した
   * 絶対 URL）を受け取り、ファイルのパスか `file:` URL を返す（例: `(url) => join(publicDir, url.pathname)`）。
   * Node のモジュールローダは `file:` と `data:` しか読まないので、これが無いと `src` の状態は
   * サーバーで描けない — 厳しい CSP の下で文書が勧める形なのに（docs/seam-apps.md、ssr-news。著者の決定は
   * docs/v4-direction-2026-10.md §5.1）。`null` / `undefined` を返した URL と、この選択肢の無い描画は、
   * 理由を言う例外で状態の初期化を失敗させる。モジュールは描画ごとに評価し直す（inline の状態と同じく、状態の
   * オブジェクトをリクエストの間で共有しない）。`.js` / `.mjs` は import せずに評価するので、描画の後に残らない
   * （lite/stateModule.ts、#876）。ほかの形式（`.ts` など）は import する。`.json` の `src` は従来どおり fetch で読む。
   */
  resolveModule?: (url: URL) => string | URL | null | undefined;
  /**
   * `true` のとき、この描画は mutex を待たず、ほかの描画と同時に進む。API を待つページを多く返すサーバーでは、
   * 待つ間にほかの描画を進められる。描画が置くもの — `GLOBALS_KEYS` の 17 個、`baseUrl` で解決する `URL` と
   * `fetch`、inline の状態を読ませる `Blob` と `URL.createObjectURL` / `revokeObjectURL`、状態のモジュールを読む
   * 2 つの口（ssr-snapshot プロトコル）— は、プロセスに一度だけ置くアクセサが、いまの描画の値を返す
   * （`AsyncLocalStorage`。描画の中で始まった Promise やタイマーの続きにも、その描画の値が見える）。描画の外の
   * コードには、プロセスのもとの値が見える。
   * - 一度でも使うと、以後そのプロセスの描画はすべてこのアクセサを通る。`concurrent` の無い描画は、mutex で
   *   互いに順番を待つ。アクセサを置くのは最初の `concurrent` の描画で、そのときだけ、進んでいる
   *   `concurrent` の無い描画が終わるのを待つ（グローバルを差し替えている最中に置かない）。
   * - `@wcstack/state` の設定は、ssr アドオンが描画の `document` ごとに持つ（packages/state/src/ssr/config.ts）。
   *   `/core` でそのアドオンを入れないときと、ほかのパッケージの設定は、モジュールに 1 つで、bootstrap のたびに
   *   書き換わる。同時に描くページには同じものを渡すこと。
   * - Node のもの（タイマー、`crypto` など）は、今と同じく、どの描画にも同じものが見える。
   */
  concurrent?: boolean;
  /**
   * - `"dom"`（既定）: happy-dom で描く。
   * - `"auto"`: DOM が要らないページは、DOM を作らずに描く（`@wcstack/server-lite` と同じ描き方で、同じ HTML）。ほかは
   *   happy-dom で描き、その理由を {@link RenderOptions.onDecision} に渡す。`bootstraps` を渡したページは、いつも happy-dom。
   *
   * 描き方は、ページのコードが動き出す前に決まる。状態のモジュールを評価する間に DOM の名前（`document` など）が
   * 読まれたら、happy-dom で描き直す（モジュールは 2 度評価される）。`$connectedCallback` や要素の仕事が始まった後に
   * 読まれたら、その仕事を 2 度しないよう、`renderer: "dom"` を案内するエラーになる。
   */
  renderer?: 'dom' | 'auto';
  /**
   * サーバーで動かす要素のパッケージ: `@wcstack/fetch/server-lite` の `fetchElements`、`@wcstack/router/server-lite` の
   * `routerElements`。どちらの描き方でも使う — happy-dom では、`bootstraps`（省略時は @wcstack/state）の後に、
   * それぞれのパッケージの bootstrap を呼ぶ。
   */
  elements?: readonly StringElements[];
  /** `renderer: "auto"` のとき、描き方が決まるたびに 1 回呼ばれる（どのページが、なぜ happy-dom で描かれるかを記録するため） */
  onDecision?: (decision: RenderDecision) => void;
}

/** 既定のレンダリング上限（ms）。`RenderOptions.timeoutMs` で変えられる。 */
export const DEFAULT_RENDER_TIMEOUT_MS = 30_000;

/**
 * `setTimeout` が受け付ける最大 delay（2^31−1）。これを超える値は Node が 1 ms に丸めるので、
 * 「上限を上げたつもりが即時タイムアウト」になる前に無制限へ倒す。
 */
export const MAX_RENDER_TIMEOUT_MS = 2_147_483_647;

/** `finally` の後始末に必ず与える最低の上限（ms）。予算を使い切っていても mutex は解放する。 */
export const CLEANUP_MIN_TIMEOUT_MS = 1_000;

/**
 * `RenderOptions.timeoutMs` を内部表現（`0` = 無制限、それ以外は有効な delay）へ畳む。
 * 無効値（`NaN` / 負 / 2^31−1 超 / `Infinity`）はすべて無制限に倒す。
 */
export function normalizeRenderTimeout(value: number | undefined): number {
  const ms = value ?? DEFAULT_RENDER_TIMEOUT_MS;
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_RENDER_TIMEOUT_MS ? ms : 0;
}

/**
 * `promise` を上限つきで待つ。時間切れは `onTimeout()` の値で決着させる
 * （`reject` を渡せば reject、`resolve` を渡せば「諦めて先へ進む」）。
 * 勝敗にかかわらずタイマーは必ず解除する（サーバープロセスを生かし続けない）。
 * `ms` は `normalizeRenderTimeout` を通した値（`0` = 無制限）であること。
 */
function withDeadline<T>(promise: Promise<T>, ms: number, onTimeout: () => T | Promise<T>): Promise<T> {
  if (!(ms > 0)) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try {
        resolve(onTimeout());
      } catch (error) {
        reject(error);
      }
    }, ms);
    // Node のイベントループをこのタイマーだけで生かし続けない
    (timer as unknown as { unref?: () => void }).unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function loadDefaultBootstraps(): Promise<BootstrapFunction[]> {
  const { bootstrapState } = await import('@wcstack/state');
  return [bootstrapState];
}

export interface WaitForReadyOptions {
  /**
   * 安定化ループの上限。`$connectedCallback` が動的に追加した要素を拾うため、
   * 新しい要素が見つからなくなるまで走査を繰り返す（既定 10）。
   */
  maxIterations?: number;
}

/**
 * `root`（document / ShadowRoot）配下のカスタム要素が readiness プロトコルに従って
 * 初期化を終えるまで待つ。renderToString がシリアライズ前に行う待機と同じ手順で、
 * `@wcstack/testing` の `mount()` もこれを呼ぶ（docs/app-testing-and-typescript-impl-plan.md D11）。
 *
 * 1. `static hasConnectedCallbackPromise = true` を持つ全要素の `connectedCallbackPromise`
 *    を待つ。待っている間に追加された要素も拾う（安定化ループ）。
 *    `<wcs-router>` の初期ルート適用・`<wcs-state>` の状態ロードはここで完了する。
 * 2. `static getBindingsReady(root)` を持つクラス（`<wcs-state>`）の、この root に対する
 *    バインディング構築完了を待つ。Promise の取得はループの後 — 実体は各要素の
 *    connectedCallback 内・最初の await より後に登録されるため、先に掴むと「まだ
 *    登録前」の即時解決 Promise を取り逃す。
 *
 * バインディング初期化の失敗は reject として伝わる（state v1.26+）。
 */
export async function waitForReady(root: ParentNode & Node, options?: WaitForReadyOptions): Promise<void> {
  const maxIterations = options?.maxIterations ?? 10;
  const awaitedElements = new WeakSet<Element>();
  const readyCtors = new Set<{ getBindingsReady(root: Node): Promise<void> }>();

  for (let i = 0; i < maxIterations; i++) {
    const connectedPromises: Promise<void>[] = [];

    for (const el of root.querySelectorAll('*-*')) {
      if (awaitedElements.has(el)) continue;
      const ctor = el.constructor as any;
      if (ctor.hasConnectedCallbackPromise) {
        awaitedElements.add(el);
        connectedPromises.push((el as any).connectedCallbackPromise);
      }
      if (typeof ctor.getBindingsReady === 'function') {
        readyCtors.add(ctor);
      }
    }

    if (connectedPromises.length === 0) break;
    await Promise.all(connectedPromises);
  }

  await Promise.all(Array.from(readyCtors, (ctor) => ctor.getBindingsReady(root)));
}

/**
 * 要素が接続の後に始めた仕事を待つ（readiness プロトコルの任意の段）。`static hasPendingPromise = true`
 * を持つ要素の `pendingPromise`（実行中の仕事。無ければ null）— state が束縛で `url` を書いた
 * `<wcs-fetch>` の要求、ボリューム（`<wcs-state mount>`）の `$connectedCallback` など。その結果は状態へ届き、それが描いたもの（行と、その中の要素）も続けて待つ
 * （waitForReady をもう一度）。以前は待たず、ページは値の無いまま（「Loading…」で）直列化された
 * （docs/seam-apps.md、ssr-news。著者の決定は docs/v4-direction-2026-10.md §5.1）。仕事の失敗は待ち終わりと
 * して扱う（要素が自分の error に出す）。
 */
async function settlePendingWork(root: ParentNode & Node, maxIterations = 10): Promise<void> {
  for (let i = 0; i < maxIterations; i++) {
    const pending: Promise<unknown>[] = [];
    for (const el of root.querySelectorAll('*-*')) {
      if (!(el.constructor as any).hasPendingPromise) continue;
      const p = (el as any).pendingPromise as Promise<unknown> | null | undefined;
      if (p) pending.push(Promise.resolve(p).catch(() => undefined));
    }
    if (pending.length === 0) return;
    await Promise.all(pending);
    await waitForReady(root, { maxIterations });
  }
}


/**
 * HTML 文字列を SSR レンダリングして返す。
 *
 * ## 入力 HTML のルール
 * - `<body>` の中身だけを渡す（`<html>`, `<head>`, `<body>` タグは含めない）
 * - `<script>` / `<link>` による外部リソース読み込みは実行されない
 *   → 必要なパッケージは `options.bootstraps` で明示的に渡す
 *
 * ## SSR でできること
 *
 * ### 状態の初期化とデータ取得
 * - `<wcs-state>` の状態ロード（json 属性, src 属性 — `resolveModule` でローカルのファイルへ写す —, inline `<script type="module">`）
 * - `$connectedCallback` でのサーバーサイド fetch（API 呼び出し、DB 問い合わせ等）
 *
 * ```html
 * <!-- JSON 直接指定 -->
 * <wcs-state enable-ssr json='{"title":"Hello"}'></wcs-state>
 *
 * <!-- $connectedCallback で API からデータ取得 -->
 * <!-- $connectedCallback は状態オブジェクトのメソッドとして定義し、this が state proxy -->
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const res = await fetch('/api/users');
 *         this.users = await res.json();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 *
 * ### wcs-fetch を使ったサーバー通信
 * - `<wcs-fetch>` の auto-fetch（`manual` なし）はサーバーでも実行される
 * - `manual` + `$connectedCallback` で明示的に制御する場合:
 *
 * ```html
 * <wcs-fetch id="api" url="/api/users" manual></wcs-fetch>
 * <wcs-state enable-ssr>
 *   <script type="module">
 *     export default {
 *       async $connectedCallback() {
 *         const el = document.getElementById('api');
 *         this.users = await el.fetch();
 *       }
 *     };
 *   </script>
 * </wcs-state>
 * ```
 * ※ `bootstraps` に `bootstrapFetch` を含める必要あり
 *
 * ### バインディングと構造レンダリング
 * - `data-wcs` バインディングの適用（text, attribute, class, style, property）
 * - `<template data-wcs="for:">` / `if:` / `elseif:` / `else:` の構造レンダリング
 *   （表の中の `<template>` — `<tbody>` の行の for: など — も。happy-dom が表の外へ追い出すのを setInnerHTML が置き直す）
 *
 * ```html
 * <ul>
 *   <template data-wcs="for: users">
 *     <li data-wcs="textContent: .name"></li>
 *   </template>
 * </ul>
 * <template data-wcs="if: isAdmin">
 *   <div class="admin-panel">...</div>
 * </template>
 * ```
 *
 * ### ハイドレーション
 * - `enable-ssr` 付き `<wcs-state>` の `<wcs-ssr>` メタデータ自動生成
 * - クライアント側でのハイドレーション（再レンダリングなしでバインディング復元）
 * - `enable-ssr` を外した `<wcs-state>` はクライアントのみで動作（部分 CSR）
 *
 * ### カスタム要素の待機
 * - `static hasConnectedCallbackPromise = true` プロトコル準拠の全カスタム要素を自動待機
 * - `$connectedCallback` 中に動的追加されたカスタム要素も安定化ループで検出・待機（最大 10 回）
 *
 * ### router SSR
 * - `<wcs-router enable-ssr>` + `url` オプションで初期ルートをサーバー描画。
 *   クライアント側 router は描画済み DOM を採用（adopt）する。
 *   詳細は README「Router SSR」/ docs/ssr-router-design.md
 *
 * ## SSR でできないこと
 * - `<head>` 内の `<script src="...">` や `<link>` の自動実行
 * - ブラウザ固有 API（localStorage, sessionStorage, navigator 等）
 * - Shadow DOM のレンダリング（Declarative Shadow DOM 非対応）
 * - イベントハンドラの登録（クライアント側のハイドレーションで復元）
 * - `<wcs-autoloader>` による動的コンポーネント読み込み
 * - data: URL を import しないランタイム（Cloudflare Workers）での inline の状態（`src` のファイルにする — README「Cloudflare Workers」）
 * - guard 付きルートのサーバー描画（設計上・クライアントで guard 実行）、
 *   `<wcs-layout>` ルートの採用（クライアント描画へフォールバック）、
 *   `<wcs-head>` のサーバー反映（body のみの出力に head は載らない）
 *
 * ## HTML の分割パターン
 * ```
 * // server.js
 * const ssrBody = await renderToString(template, { ... });
 * const page = `<!DOCTYPE html>
 * <html lang="ja">
 * <head>
 *   <script type="module" src="/packages/state/dist/auto.min.js"></script>
 * </head>
 * <body>${ssrBody}</body>
 * </html>`;
 * ```
 * `renderToString` には `<body>` の中身だけを渡し、
 * `<head>` や `<script>` タグは外側のテンプレートで囲む。
 */
export async function renderToString(html: string, options?: RenderOptions): Promise<string> {
  const renderer = options?.renderer ?? 'dom';
  if (renderer !== 'dom' && renderer !== 'auto') {
    throw new TypeError(`[@wcstack/server] renderer is "dom" or "auto", not ${JSON.stringify(renderer)}.`);
  }
  if (options && renderer === 'auto') {
    const text: TextRender = options.bootstraps
      ? { reasons: [{ message: '"bootstraps" was given, whose elements need a DOM: pass "elements" in its place', line: null, column: null }] }
      : await renderWithoutDom(html, options);
    if ('html' in text) {
      options.onDecision?.({ renderer: 'string', reasons: [] });
      return text.html;
    }
    options.onDecision?.({ renderer: 'dom', reasons: text.reasons });
  }
  return renderWithDom(html, options);
}

/** happy-dom で描く */
async function renderWithDom(html: string, options: RenderOptions | undefined): Promise<string> {
  const timeoutMs = normalizeRenderTimeout(options?.timeoutMs);
  // 最初の描画だけが読むのを待つ。描画の時間切れには数えず、描画のスコープ（AsyncLocalStorage）の外で読む
  const RenderWindow = await loadRenderWindow();
  if (options?.concurrent) {
    if (!switching) await installSwitchingBetweenRenders();
    return renderScope.run({}, () => renderInWindow(RenderWindow, html, options, timeoutMs));
  }
  // globalThis を差し替えるため、同時に1つしか実行できない（同時に進む描画が一度でもあった後は、アクセサを通る）
  const releaseMutex = await renderMutex.acquire();
  // **acquire() と releaseMutex() の間に、try の外で throw しうる文を 1 つも置かないこと。**
  // ここは 2 文（呼び出しと try）だけで、レンダリングの本体も後始末も内側に閉じている。
  // 以前は `new Window({ url })` と `installGlobals()` が try の前にあり、不正な `url`
  // （オリジンを付け忘れた `"/products/1"`）の `TypeError: Invalid URL` が mutex を握ったまま
  // 抜けて、**以後そのプロセスの全レンダリングが永久 pending** になっていた（実測・サイクル 5 指摘 2）。
  // 番人は __tests__/render.test.ts の「mutex を try の外で漏らさない」。
  try {
    return await (switching
      ? renderScope.run({}, () => renderInWindow(RenderWindow, html, options, timeoutMs))
      : renderInWindow(RenderWindow, html, options, timeoutMs));
  } finally {
    releaseMutex();
  }
}

/**
 * 1 回分のレンダリング（window の生成・globals の差し替え・後始末）。mutex の外側から
 * 呼ばれ、**この関数から抜けた時点でグローバルは必ず元に戻っている**。
 */
async function renderInWindow(
  RenderWindow: RenderWindowClass, html: string, options: RenderOptions | undefined, timeoutMs: number,
): Promise<string> {
  // ready 待ちと後始末は同じ予算を共有する（JSDoc 参照）。起点は window を作る前に取る
  const startedAt = Date.now();
  let window: Window | null = null;
  let restoreGlobals: (() => void) | null = null;
  let restoreBaseUrl: (() => void) | null = null;
  let restoreResolver: (() => void) | null = null;
  let documentOrNull: Document | null = null;

  try {
    // data: URL を import できないランタイム（workerd）では、inline の状態を理由を言って失敗させる（プロセスで 1 回確かめる）
    const refuseInlineModules = !(await importsDataUrls());
    window = options?.url ? new RenderWindow({ url: options.url }) : new RenderWindow();
    // アクセサがあれば（同時に進む描画が一度でもあった後）、グローバルを差し替えずに描画のスコープに置く
    const scope = renderScope.getStore();
    if (scope) {
      restoreGlobals = enterRenderScope(scope, window, refuseInlineModules, options?.resolveModule);
    } else {
      restoreGlobals = installRenderGlobals(window, refuseInlineModules);
      restoreResolver = installModuleResolver(options?.resolveModule);
    }
    const document = window.document as unknown as Document;
    documentOrNull = document;
    // url 指定時は <base href> を注入する（既定 "/"）。ブラウザで <base> を置く
    // SPA と同じ条件を再現する — 深い URL でも、相対 URL と router の basename は
    // ここから決まる（docs/ssr-router-design.md §3.1）。
    if (options?.url !== undefined || options?.baseHref !== undefined) {
      const base = document.createElement('base');
      base.setAttribute('href', options.baseHref ?? '/');
      document.head.appendChild(base);
    }

    // 相対 URL を baseUrl で解決する URL コンストラクタパッチをインストール。
    // baseUrl 省略時は url の origin を既定にする。
    const effectiveBaseUrl =
      options?.baseUrl ?? (options?.url ? new URL(options.url).origin : undefined);
    if (scope) {
      if (effectiveBaseUrl) scopeBaseUrl(scope, effectiveBaseUrl);
    } else {
      restoreBaseUrl = effectiveBaseUrl
        ? installBaseUrl(effectiveBaseUrl)
        : null;
    }

    // bootstrap の解決。非同期ローダー（BootstrapFunction 参照）を許容するため
    // await する。try 内で行うのは、throw 時にもグローバル復元を保証するため。
    const bootstraps = options?.bootstraps ?? await loadDefaultBootstraps();

    for (const bootstrap of bootstraps) {
      await bootstrap();
    }
    for (const element of options?.elements ?? []) {
      await element.bootstrap();
    }
    // ここでジョブを終える（Node のマクロタスクを 1 つ譲る）。V8 は `WeakRef` の deref() が返した値を、そのジョブが
    // 終わるまで回収しない。以前の `@wcstack/state` の define()（bootstrapState）は、自分を定義したすべての
    // CustomElementRegistry — まだ回収されていない、前の描画のもの — を deref() していた。レジストリはその描画の
    // ウィンドウを、ウィンドウはそのページを持つ。譲らないと、描画はここから後始末の setImmediate まで 1 つのジョブで
    // 進み、その間の GC はそれらを回収できず、次の描画の define() が、GC より先にまた deref() した — 描画を続けると、
    // 前の描画はページごと 1 つも回収されなかった（実測: ウィンドウを閉じても、ヒープの上限 512 MB のプロセスが
    // 1,000 行の一覧を描き続けるとメモリを使い切って落ちた）。state の define() はもう deref() しないが、ほかの
    // bootstrap が同じことをしても守れるよう、譲る処理は残す。
    // **ここより後で、前の描画のものを deref() しないこと**
    await new Promise<void>((resolve) => setImmediate(resolve));

    // SSR モードを html 要素に設定。snapshot builder（bootstraps の実行が
    // 登録し得る — ssr-snapshot プロトコル）が居れば orchestrated を宣言し、
    // <wcs-ssr> 生成をサーバー主導の最終パスへ回す（docs/ssr-router-design.md §5）。
    // 値の宣言はパースより前 — 各要素は connectedCallback で値を読むため
    const snapshotBuilder = getSsrSnapshotBuilder();
    document.documentElement.setAttribute(
      'data-wcs-server',
      snapshotBuilder !== null ? SSR_ORCHESTRATED_VALUE : ''
    );

    // HTML をパース
    // connectedCallback が自動発火 → state ロード → $connectedCallback 実行。
    // 表の中の <template> は happy-dom が表の外へ追い出すので、ブラウザと同じ所に置き直す（setInnerHTML.ts）
    setInnerHTML(document.body, html);

    // connectedCallbackPromise / getBindingsReady プロトコルを自動検出して待つ
    // （安定化ループ + バインディング構築。取り逃すと構築の続きがグローバル復元後に
    // 走り、document 消失でクラッシュする — 手順の詳細は waitForReady 参照）
    await withDeadline(
      waitForReady(document as unknown as ParentNode & Node),
      timeoutMs,
      () => {
        throw new Error(
          `[@wcstack/server] renderToString timed out after ${timeoutMs} ms waiting for the page to become ready. ` +
          `A custom element's connectedCallbackPromise or getBindingsReady never settled. ` +
          `Raise or disable the limit with the "timeoutMs" option.`,
        );
      },
    );
    // 接続の後に要素が始めた仕事（束縛が url を書いた <wcs-fetch> の要求）も、残りの時間の範囲で待つ。
    // 使い切ったら、それ抜きで描く（初期化と違って、ページはそれが無くても成り立つ）— 黙らずに言う
    await withDeadline(
      settlePendingWork(document as unknown as ParentNode & Node).then(() => true),
      // （0 は無制限なので、使い切った予算は 0 ではなく 1 ms）
      timeoutMs <= 0 ? 0 : Math.max(1, timeoutMs - (Date.now() - startedAt)),
      () => {
        console.warn(
          `[@wcstack/server] [wcs/ssr-pending-timeout] Work an element started during the render (the request of a <wcs-fetch> whose url a binding set, a volume's $connectedCallback) ` +
          `did not finish within ${timeoutMs} ms: the page is rendered without its result, which loads on the client. ` +
          `Raise or disable the limit with the "timeoutMs" option.`,
        );
        return false;
      },
    );

    // スナップショット最終パス（orchestrated）: 全要素の完了とバインディング構築の
    // 後に <wcs-ssr> を生成する。inline 生成（connectedCallback 内）が取り逃がす
    // 「後から挿入されたルート内容の構造テンプレート」も、この時点なら確定している
    snapshotBuilder?.build(document as unknown as Document);

    return document.body.innerHTML;
  } finally {
    // エラー経路でも進行中のバインディング構築を待ってから globals を戻す。
    // 構築は要素の connectedCallback とは独立した microtask 連鎖で走るため、
    // 待たずに戻すと続きが document 消失で unhandled になりプロセスを落とす。
    // 後始末はベストエフォート（rejected も含めて待つだけ待つ）
    try {
      const readyPending: Promise<void>[] = [];
      for (const el of documentOrNull?.querySelectorAll('*-*') ?? []) {
        const ctor = el.constructor as { getBindingsReady?(root: Node): Promise<void> };
        if (typeof ctor.getBindingsReady === 'function') {
          readyPending.push(ctor.getBindingsReady(documentOrNull as unknown as Node));
        }
      }
      // **必ず上限を付ける**。裸で待つと、ready 待ちが時間切れで抜けてきた経路がそのまま
      // 後始末で止まり、下の restore と（呼び出し元の）mutex 解放に到達しない — 防波堤が
      // 素通しになる。予算は ready 待ちと共有（残り時間）だが、使い切っていても
      // CLEANUP_MIN_TIMEOUT_MS は与える（0 は「上限なし」と同義になってしまう）
      await withDeadline(Promise.allSettled(readyPending), cleanupTimeout(timeoutMs, startedAt), () => []);
    } catch { /* best effort */ }
    // binder プロトコルの保留キュー（Symbol.for なので installGlobals の restore
    // 対象外＝プロセス寿命）を空にする。state を読み込まないページで挿入側
    // （router 等）が差し出したノードは引き取り手が現れないまま蓄積するため、
    // レンダリングごとに後始末する（docs/ssr-router-design.md §3.1）。
    // これはプロトコルの公開シンボル面であり、パッケージ内部への依存ではない。
    const pendingBinds = (globalThis as Record<symbol, unknown>)[
      Symbol.for('wcstack.binder.pending')
    ];
    if (Array.isArray(pendingBinds)) {
      pendingBinds.length = 0;
    }
    // 後始末の各段は**それぞれ独立に**守る。1 本が投げても残りを飛ばさない
    // （飛ばすとグローバルが差し替わったまま残り、次のレンダリングが別 realm の
    // document を掴む）。呼び出し元の releaseMutex はこの finally の外なので、
    // ここから投げても mutex は必ず解放される
    for (const step of [
      // 描画の中で始まった非同期の仕事を、グローバルを戻す**前に**止める。要素が呼ぶ fetch とタイマーは
      // Node のもの（happy-dom のものに差し替えていない）なので、描画の後も生き続け、その続きが Node の
      // グローバルの CustomEvent を happy-dom の要素に dispatch して投げた — state から url を束ねた
      // <wcs-fetch> の要求が描画の後に失敗したとき、描画の中で始まった <wcs-timer> の刻みごとに、捕まらない
      // 例外でプロセスを落とした（seam app ssr-news）。グローバルを差し替えて追跡するのではなく（描画の間も
      // 同じプロセスのほかの処理が走る）、文書の中身を外して各要素に自分の後始末（disconnectedCallback:
      // 要求の中断・タイマーの停止）をさせ、その続きが happy-dom のグローバルのまま走り終えるよう、Node の
      // マクロタスクを 1 つ譲ってから戻す。happy-dom 自身の非同期の仕事は、ウィンドウを閉じて止める（closeWindow）
      () => {
        emptyOut(documentOrNull?.body);
        emptyOut(documentOrNull?.head);
      },
      () => new Promise<void>((resolve) => setImmediate(resolve)),
      // **グローバルを戻す前に**閉じる。閉じると、文書に残っている要素（body と head の外に置かれたもの）の
      // disconnectedCallback が走り、それはまだグローバルの document や CustomEvent を読む
      () => closeWindow(window),
      () => restoreBaseUrl?.(),
      () => restoreResolver?.(),
      () => restoreGlobals?.(),
      // スナップショット提供側（state）がこのレンダリングのために貯めたモジュール大域を
      // 捨てさせる（ssr-snapshot プロトコルの任意メンバ）。構造テンプレートの台帳は
      // モジュール寿命で削除の口が無く、放っておくと 1 プロセスで描くたびに積み上がる。
      // **ここが最後**なのは、直前の ready 待ちで進行中のバインディング構築がまだその
      // 台帳を読むから — 途中で消すと描画中の for が自分のテンプレートを見失う。
      // 出力の正しさは提供側が文書ごとにスナップショットを閉じることで担保されており、
      // これは純粋にメモリの口。古い提供側には reset が無いので `?.` で素通しする
      () => getSsrSnapshotBuilder()?.reset?.(),
    ]) {
      try {
        await step();
      } catch (error) {
        console.error('[@wcstack/server] renderToString cleanup step failed.', error);
      }
    }
  }
}

/** 描画の番号（`resolveModule` のモジュールを描画ごとに分ける） */
let renders = 0;
/** 状態のモジュールを import した回数（同じ描画の 2 度目の読み込みも、別のモジュールにする） */
let stateImports = 0;

/**
 * import した状態の、一番上の層の写し。モジュールは自分のオブジェクトをプロセスの終わりまで持つので、描画が書いた値
 * （`this.user = …`）は写しのほうに置いて、描画と一緒に回収させる。ゲッター・セッター・メソッドはそのまま移る。
 * 中のオブジェクトと配列を写さないのは、モジュールの中のコードが同じものを手元の名前で読み書きしていることが
 * あるから（`const rows = []; export default { rows, … }`）— 描画がその中へ書いた値は残る。
 */
function ownState(state: Record<string, any>): Record<string, any> {
  return typeof state !== 'object' || state === null || Array.isArray(state)
    ? state
    : Object.create(Object.getPrototypeOf(state), Object.getOwnPropertyDescriptors(state));
}

/**
 * 状態のモジュールを読む 2 つの口（ssr-snapshot プロトコル）を、この描画の間だけ置く。
 *
 * **SSR_STATE_LOADER_KEY**（`@wcstack/state` 4.35 から）— 状態そのものを渡す。モジュールは import せずに評価する
 * （stateModule.ts）: ランタイムは import したモジュールを、描画が状態に書いた値ごと、プロセスの終わりまで持つので、
 * 描画ごとに import すると描画のたびに 1 つ残った（#876）。評価できないものは、下の URL から import して、状態の
 * 一番上の層を写して渡す — コードを実行できないランタイム（workerd）、JavaScript のファイルでないもの（`.ts`）、
 * 書き換えられないもの。inline でそうなるものは null を返して state に任せる（構文の誤りは、state が今までどおり
 * 言う。workerd では installInlineModuleUrls が断る）。
 *
 * **SSR_MODULE_RESOLVER_KEY**（前の state が読む）— `<wcs-state src>` の読み先の URL。`file:` / `data:` はそのまま
 * 読ませる。ほかの URL は `resolve` が返すファイルへ — Node と Deno と
 * workerd（Cloudflare Workers。Worker と一緒にアップロードしたモジュールを `/bundle` に置く）はモジュールを
 * URL ごとに持ち続けるので、描画の番号を問い合わせに付けて、その描画だけのモジュールにする
 * （付けないと、状態のオブジェクトがリクエストの間で共有される）。Bun（1.4.5）はモジュールをファイルの
 * パスごとに持ち、問い合わせも断片（state が同じ描画の 2 度目の読み込みに付ける `#n`）も別のモジュールに
 * しないので、読み込みのたびにファイルの写しを隣に作ってそれを読ませ（相対の import は同じに解決する）、
 * 描画の後で消す — 4.34 までは Bun ですべての描画が 1 つの状態を共有した（#850）。`resolve` が無いか何も
 * 返さなければ、何をすればよいかを言って投げる（以前は Node の ERR_UNSUPPORTED_ESM_URL_SCHEME だけだった）。
 */
function installModuleResolver(resolve: RenderOptions['resolveModule']): () => void {
  const g = globalThis as Record<symbol, unknown>;
  const keys = [SSR_MODULE_RESOLVER_KEY, SSR_STATE_LOADER_KEY];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(g, key));
  const loaders = moduleLoaders(resolve);
  g[SSR_MODULE_RESOLVER_KEY] = loaders.resolver;
  g[SSR_STATE_LOADER_KEY] = loaders.loadState;
  return () => {
    keys.forEach((key, i) => {
      if (previous[i]) Object.defineProperty(g, key, previous[i]);
      else delete g[key];
    });
    loaders.removeCopies();
  };
}

/** 状態のモジュールを読む 2 つの口（installModuleResolver が置き、同時に進む描画はスコープに持つ）と、Bun で書いた写しを消す関数 */
function moduleLoaders(resolve: RenderOptions['resolveModule']): {
  resolver: (url: string) => string | null;
  loadState: SsrStateLoader;
  removeCopies: () => void;
} {
  const render = ++renders;
  const onePerPath = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
  const written: string[] = [];

  /** `url` のモジュールのファイル */
  const locate = (u: URL): URL => {
    const local = resolve?.(u);
    if (local === null || local === undefined) {
      throw new Error(
        `[@wcstack/server] <wcs-state src> names ${u.href}, which Node cannot import (its loader reads file: and data: URLs). ` +
        (resolve === undefined
          ? 'Pass renderToString({ resolveModule }) to map it to a local file, or write the state inline.'
          : 'resolveModule returned no file for it.'),
      );
    }
    return local instanceof URL ? new URL(local.href) : /^file:/i.test(local) ? new URL(local) : pathToFileURL(local);
  };

  /** `file` を、この描画だけのモジュールにする URL */
  const ownUrl = (file: URL): URL => {
    if (onePerPath) {
      const path = fileURLToPath(file);
      // 名前はプロセスをまたいで一意に（同じフォルダのファイルを、いくつものプロセスが描く）
      const copy = join(dirname(path), `.wcs-render-${randomUUID()}-${basename(path)}`);
      try {
        copyFileSync(path, copy);
      } catch (error) {
        throw new Error(
          `[@wcstack/server] Bun loads a module once per file, so each render of <wcs-state src> imports a copy of ${path} ` +
          `written next to it (so that no state object is shared between requests); writing ${copy} failed: ` +
          (error instanceof Error ? error.message : String(error)),
          { cause: error },
        );
      }
      written.push(copy);
      return pathToFileURL(copy);
    }
    const own = new URL(file.href);
    own.searchParams.set('wcs-render', String(render));
    return own;
  };

  const loadFile = async (file: URL): Promise<Record<string, any>> => {
    if (vmRunsCode() && /\.m?js$/i.test(file.pathname)) {
      // 読めなければ、import に言わせる（無いファイルの名前と、それを import したもの）
      const source = await readFile(fileURLToPath(file), 'utf8').catch(() => null);
      const module = source === null ? null : readStateModule(source, file).module;
      if (module !== null) return module.evaluate();
    }
    const url = ownUrl(file);
    if (!onePerPath) url.hash = String(++stateImports);
    const { default: state } = await import(/* @vite-ignore */ url.href) as { default?: Record<string, any> };
    return ownState(state ?? {});
  };

  const resolver = (url: string): string | null => {
    const u = new URL(url);
    return u.protocol === 'file:' || u.protocol === 'data:' ? null : ownUrl(locate(u)).href;
  };
  const loadState: SsrStateLoader = (url, text) => {
    if (text !== undefined) {
      const module = vmRunsCode() ? readStateModule(text, null).module : null;
      return module && module.evaluate().catch((error) => {
        throw new Error(
          `[@wcstack/server] Failed to evaluate the inline <script type="module"> of <wcs-state>: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      });
    }
    // state が自分で読むもの: JSON（fetch で。element.ts の loadSrc と同じ見分け方）と、data: URL
    if (/\.json(?:[?#]|$)/.test(url) || url.startsWith('data:')) return null;
    const u = new URL(url);
    return loadFile(u.protocol === 'file:' ? u : locate(u));
  };

  const removeCopies = (): void => {
    for (const copy of written) {
      try {
        rmSync(copy, { force: true });
      } catch (error) {
        console.error(`[@wcstack/server] could not remove ${copy}, the copy of a <wcs-state src> module a render imported on Bun.`, error);
      }
    }
  };
  return { resolver, loadState, removeCopies };
}

/**
 * 描画のウィンドウを閉じる（`happyDOM.close()`）。ウィンドウのタイマーや fetch など happy-dom 自身の非同期の
 * 仕事を止め、文書を壊し、happy-dom がプロセスの寿命で持つ表（ウィンドウ → ブラウザの枠）から外す。
 *
 * - **`window.close()` ではない。** あちらはブラウザと同じく、スクリプトが開いたウィンドウ（opener のあるもの）
 *   しか閉じず、`new Window()` で作ったものには何もしない。以前はそれを呼んでいたので、描画のたびにウィンドウが
 *   1 つ表に残り、プロセスのメモリが描画の回数だけ増えた（実測: 最小のページで 1 回 約 250 KB、1,000 行の一覧で
 *   約 22 MB）。
 * - **返る Promise は待たない。** 上の仕事は呼び出しの中で同期に終わる。Promise は 1 ms のタイマーの後に解決
 *   するが（happy-dom は「マイクロタスクが尽きた」ことをタイマーで知る）、その後に残っているのは枠からウィンドウ
 *   への参照を切ることだけで、描画の結果にも次の描画にも関わらない。待てば、その間 `renderMutex` を握ったまま
 *   描画 1 回ごとにタイマー 1 回分（1 ms 以上。Windows ではタイマーの刻みの都合で約 15 ms を実測）を足すことに
 *   なる — 以前は `happyDOM.abort()` を待って、そうなっていた。
 *
 * 待たないので、失敗は自分で受ける（放っておくと捕まらない reject がプロセスを落とす）。
 */
function closeWindow(window: Window | null): void {
  window?.happyDOM.close().catch((error) => {
    console.error('[@wcstack/server] renderToString cleanup step failed.', error);
  });
}

/**
 * 要素を文書順の後ろから 1 つずつ外す（子は親より先、後の兄弟は前の兄弟より先）。各要素の
 * disconnectedCallback が走る。replaceChildren() でまとめて外さないのは、happy-dom が外した部分木を
 * 子の写しで辿る途中で callback を呼ぶため: 切断で兄弟を外す要素（`<wcs-link>` は自分の `<a>` を外す）が
 * あると、外された兄弟を辿って TypeError で止まり、その先の要素は切断されず後始末もされなかった
 * （段落の中のリンク — ナビゲーションの典型の形）。1 つずつなら、外す要素の下には子が無い。
 */
function emptyOut(parent: Element | null | undefined): void {
  if (!parent) {
    return;
  }
  for (const el of Array.from(parent.querySelectorAll('*')).reverse()) {
    el.remove();
  }
  parent.replaceChildren();
}

/**
 * `finally` の後始末に与える上限。ready 待ちと予算を共有し（残り時間）、
 * 使い切っていても {@link CLEANUP_MIN_TIMEOUT_MS} は確保する。無制限（`0`）は無制限のまま。
 */
function cleanupTimeout(timeoutMs: number, startedAt: number): number {
  if (timeoutMs <= 0) {
    return 0;
  }
  return Math.max(CLEANUP_MIN_TIMEOUT_MS, timeoutMs - (Date.now() - startedAt));
}
