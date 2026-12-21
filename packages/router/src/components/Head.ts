import { raiseError } from "../raiseError";
import { config } from "../config";
import { hasBinding, warnUnboundMarkup } from "../unboundMarkupWarning";
import { bindSubtree } from "../protocol/binder";
import { inSsr } from "../inSsr";

/** 1 つの文書の `<head>` について覚えるもの */
interface HeadState {
  /** 接続されている Head。最後に接続されたものが優先される */
  stack: Head[];
  /**
   * 初期の<head>内容を記憶（最初のHead接続時に保存）
   *
   * 設計仕様: `captured` は最初の Head 接続時に一度だけ true になる。
   * SPA ライフタイム中の初期 head 状態は、最初の Head が接続された瞬間がベースラインで、
   * それ以降に追加された <head> 要素は「初期値」ではなく「現在の値」として扱う。
   * テストや SPA リセットで初期値を再キャプチャしたい場合は `_resetHeadStack()` を呼ぶ。
   */
  initial: Map<string, Element>;
  captured: boolean;
}

/**
 * 文書ごとに持つ。サーバーは描画ごとに文書を作るので、プロセスに 1 つだと、後のページの `<base>` が最初に
 * 描いたページのものに置き換わり、同時に描くページの `<title>` や `<meta>` が互いの `<head>` に入った。
 */
const headStates: WeakMap<Document, HeadState> = new WeakMap();

function headState(): HeadState {
  let state = headStates.get(document);
  if (state === undefined) {
    state = { stack: [], initial: new Map(), captured: false };
    headStates.set(document, state);
  }
  return state;
}

/**
 * 要素ごとの `_getKey` 結果のキャッシュ。
 * 初期化時/キャプチャ時に算出し、以降の `_reapplyHead` ループで再計算しないようにする。
 * 要素の属性変更には追随しない（Head 内要素は初期化時に固定される前提）。
 */
const keyCache: WeakMap<Element, string> = new WeakMap();

/**
 * 束縛を持つ子ごとに、head へ入れる束ねたクローンを 1 つだけ持つ。
 * binder には束縛を解く口が無く（docs/binder-protocol-design.md §6-2）、state は束ねたノードを
 * エンジンの寿命まで持つ。遷移のたびに新しいクローンを束ねさせると、外したクローンが 1 つずつ
 * 残った（束ねた `<title>` で遷移ごとに 2 ノード — docs/seam-apps.md、shift-desk）。同じクローンを
 * 入れ直せば、bind は冪等で、外れている間も値は届いている。
 */
const boundClones: WeakMap<Element, Element> = new WeakMap();

export class Head extends HTMLElement {
  private _initialized: boolean = false;
  private _childElementArray: Element[] = [];

  constructor() {
    super();
  }

  private _initialize(): void {
    if (this._initialized) {
      return;
    }
    this._initialized = true;
    this._childElementArray = Array.from(this.children);
    // サーバーでは子を残す: レンダリングの document.head は直列化されない（@wcstack/server は body だけを
    // 返す）ので、子を移すと出力から消え、クライアントが採用したルートの <wcs-head> は空のまま —
    // そのセッションの間 <title> が二度と変わらなかった（docs/seam-apps.md、ssr-news）。残した子は
    // クライアントの upgrade がここで引き取る。<title> / <meta> は既定で表示されない。
    // 隠すのもクライアントだけ（サーバーで書くと style 属性になり、厳しい style-src が拒む）
    if (inSsr()) return;
    this.style.display = 'none';
    for (const child of this._childElementArray) {
      this.removeChild(child);
    }
  }

  connectedCallback(): void {
    this._initialize();
    
    // 初回のみ初期状態を保存
    const state = headState();
    if (!state.captured) {
      this._captureInitialHead();
      state.captured = true;
    }
    
    // スタックに追加
    state.stack.push(this);
    
    // headを再適用
    this._reapplyHead();
  }

  disconnectedCallback(): void {
    // スタックから削除
    const { stack } = headState();
    const index = stack.indexOf(this);
    if (index !== -1) {
      stack.splice(index, 1);
    }
    
    // headを再適用（スタックが空なら初期状態に戻す）
    this._reapplyHead();
  }

  get childElementArray(): Element[] {
    if (!this._initialized) {
      raiseError('Head component is not initialized yet.');
    }
    return this._childElementArray;
  }

  /**
   * head へ入れる子のクローン。束縛を持つ子は、束ねたクローンを使い回す（boundClones）
   */
  private _cloneOf(child: Element): Element {
    if (!hasBinding(child)) {
      return child.cloneNode(true) as Element;
    }
    let clone = boundClones.get(child);
    if (clone === undefined) {
      clone = child.cloneNode(true) as Element;
      boundClones.set(child, clone);
    }
    return clone;
  }

  /**
   * 要素の一意キーを生成（WeakMap でキャッシュ）
   */
  private _getKey(el: Element): string {
    const cached = keyCache.get(el);
    if (cached !== undefined) {
      return cached;
    }
    const key = this._computeKey(el);
    keyCache.set(el, key);
    return key;
  }

  /**
   * 要素の一意キーを計算（実体）
   */
  private _computeKey(el: Element): string {
    const tag = el.tagName.toLowerCase();

    if (tag === 'title') {
      return 'title';
    }

    if (tag === 'meta') {
      const name = el.getAttribute('name') || '';
      const property = el.getAttribute('property') || '';
      const httpEquiv = el.getAttribute('http-equiv') || '';
      const charset = el.hasAttribute('charset') ? 'charset' : '';
      const media = el.getAttribute('media') || '';
      return `meta:${name}:${property}:${httpEquiv}:${charset}:${media}`;
    }

    if (tag === 'link') {
      const rel = el.getAttribute('rel') || '';
      const href = el.getAttribute('href') || '';
      const media = el.getAttribute('media') || '';
      // hreflang もキーに含める。含めないと、代表ロケールと `x-default` を同じ
      // href で併記する `rel="alternate"` の組が同一キーになり、片方が落ちる。
      // これは i18n の標準的な書き方（x-default は既定言語版を指す）なので、
      // 「同じ href の link は 1 本」という仮定はここで破れる。
      const hreflang = el.getAttribute('hreflang') || '';
      return `link:${rel}:${href}:${media}:${hreflang}`;
    }

    if (tag === 'base') {
      return 'base';
    }

    if (tag === 'script') {
      const src = el.getAttribute('src') || '';
      const id = el.getAttribute('id') || '';
      const type = el.getAttribute('type') || '';
      if (src || id) {
        return `script:${src}:${id}:${type}`;
      }
      // インライン script はおおまかな先頭で識別（同等性は完全一致でなく簡易判定）
      return `script::${type}:${el.outerHTML.slice(0, 100)}`;
    }

    if (tag === 'style') {
      const id = el.getAttribute('id') || '';
      const media = el.getAttribute('media') || '';
      if (id) {
        return `style:${id}:${media}`;
      }
      // インライン style はおおまかな先頭で識別（同等性は完全一致でなく簡易判定）
      return `style::${media}:${el.outerHTML.slice(0, 100)}`;
    }

    // その他要素はおおまかに識別（同等性は完全一致でなく簡易判定）
    return `${tag}:${el.outerHTML.slice(0, 100)}`;
  }

  /**
   * head 内の要素を key で引ける Map を構築する。
   * `_reapplyHead` のループ前に一度だけ呼び出し、O(N) lookup に置き換えるためのヘルパ。
   *
   * 設計仕様: 同一 key の要素が複数 `document.head` 内に存在する場合は **first-wins**
   * （DOM 順で最初の要素のみ採用）。これは `_captureInitialHead` および
   * `HeadState.initial` の挙動とも整合する。
   * 重複は基本的にユーザーの記述ミスだが、_getKey の粒度（href/name 等の主要属性のみ）に
   * よる「論理的重複」もあり得るため、サイレントに first-wins とする。
   * 厳密な重複検出が必要な場合は呼び出し側で行う。
   */
  private _buildHeadElementMap(): Map<string, Element> {
    const map = new Map<string, Element>();
    for (const el of Array.from(document.head.children)) {
      const key = this._getKey(el);
      if (!map.has(key)) {
        map.set(key, el);
      }
    }
    return map;
  }

  /**
   * 初期の<head>状態をキャプチャ
   * document.head内の全ての要素をスキャンして保存する
   */
  private _captureInitialHead(): void {
    const { initial } = headState();
    for (const child of Array.from(document.head.children)) {
      const key = this._getKey(child);
      if (!initial.has(key)) {
        initial.set(key, child.cloneNode(true) as Element);
      }
    }
  }

  /**
   * スタック全体からheadを再構築
   * 後のHeadが優先される（上書き）
   */
  private _reapplyHead(): void {
    const { stack, initial } = headState();
    // 全スタックのHeadが扱うキーを収集
    const allKeys = new Set<string>();
    for (const head of stack) {
      for (const child of head._childElementArray) {
        allKeys.add(this._getKey(child));
      }
    }
    // 初期値にあるキーも追加
    for (const key of initial.keys()) {
      allKeys.add(key);
    }

    // 現在のheadにある要素のキーも追加（管理下から外れたものを削除するため）
    // 同時に key -> Element の lookup map も構築する（O(N²) を避けるため）
    const headElementMap = this._buildHeadElementMap();
    for (const key of headElementMap.keys()) {
      allKeys.add(key);
    }

    // 各キーについて、最も優先度の高い値を決定
    for (const key of allKeys) {
      // スタックを逆順に見て、最初に見つかった値を使用
      let targetElement: Element | null = null;
      for (let i = stack.length - 1; i >= 0; i--) {
        const head = stack[i];
        for (const child of head._childElementArray) {
          if (this._getKey(child) === key) {
            targetElement = this._cloneOf(child);
            break;
          }
        }
        if (targetElement) break;
      }

      // スタックに該当がなければ初期値を使用
      if (!targetElement) {
        targetElement = (initial.get(key)?.cloneNode(true) as Element | undefined) ?? null;
      }

      // headを更新
      const current = headElementMap.get(key) ?? null;
      // 束ねたクローンが既に入っている（同じ Head の再適用）
      if (targetElement !== null && current === targetElement) {
        continue;
      }
      // 同じ要素は入れ直さない。入れ直すとスタイルシートを取り直し、<base> の差し替えは base-uri の
      // CSP を毎回検査させる（WebKit は遷移ごとに違反を報告した — docs/seam-apps.md、prod-booking）。
      // 束縛を持つ要素は、束ねたクローン（boundClones）が入っていれば上で残した。別の要素が入っていれば入れ直す
      if (targetElement && current?.isEqualNode(targetElement) && !hasBinding(targetElement)) {
        continue;
      }
      if (targetElement) {
        if (current) {
          current.replaceWith(targetElement);
        } else {
          document.head.appendChild(targetElement);
        }
        // map を新しい要素に更新（後続の同 key 処理に備える）
        headElementMap.set(key, targetElement);
        // head へ入れたのは cloneNode なので、元ノードのバインドは引き継がれない。
        // `<title data-wcs="…">` はページからタイトルを消すという、未翻訳より
        // 悪い形で失敗する。クローンを binder に渡して、そこで初めて束ねる。
        // 挿入後に呼ぶのは、`bind()` が初期値の適用まで同期で行うため。
        if (!bindSubtree(targetElement)) {
          warnUnboundMarkup(
            targetElement,
            `<${targetElement.tagName.toLowerCase()}> inside <${config.tagNames.head}>`,
            `<${config.tagNames.head}> reflects its children into <head> with cloneNode, ` +
            `so the clone is not the node that was bound. Load @wcstack/state on this ` +
            `page, or write the value statically here.`,
          );
        }
      } else {
        // 初期値もスタックにもない場合は削除
        current?.remove();
        headElementMap.delete(key);
      }
    }
  }
}

// テスト用にスタックをリセットする関数
export function _resetHeadStack(): void {
  headStates.delete(document);
}
