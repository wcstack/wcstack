import { getUUID } from "../getUUID.js";
import { config } from "../config.js";
import { raiseError } from "../raiseError.js";
import { trustAuthoredHTML } from "../trustedTypes.js";
import { ILayout } from "./types.js";

/**
 * 読み込んだレイアウトのファイル（`src` → 中身）。文書ごとに持つ: サーバーは描画ごとに文書を作り、同じ `src` が
 * 指すファイルは、ページの URL（ホスト）やリクエストの時刻で変わる。プロセスに 1 つだったときは、後のページが
 * 最初に描いたページのレイアウトになった。
 */
const caches: WeakMap<Document, Map<string, string>> = new WeakMap();

function layoutCache(): Map<string, string> {
  let cache = caches.get(document);
  if (cache === undefined) {
    cache = new Map();
    caches.set(document, cache);
  }
  return cache;
}

/**
 * Layout テンプレートキャッシュをクリアする。
 * テストや長時間 SPA でメモリリークを避けるため、リセットしたい場合に利用する。
 */
export function _clearLayoutCache(): void {
  caches.delete(document);
}

export class Layout extends HTMLElement implements ILayout {
  private _uuid: string = getUUID();
  constructor() {
    super();
  }

  private async _loadTemplateFromSource(source: string, cache: Map<string, string>): Promise<string> {
    try {
      const response = await fetch(source);
      if (!response.ok) {
        raiseError(`${config.tagNames.layout} failed to fetch layout from source: ${source}, status: ${response.status}`);
      }
      const templateContent = await response.text();
      cache.set(source, templateContent);
      return templateContent;
    } catch (error) {
      // 元の例外を cause として伝播し、スタックトレースを保持する
      raiseError(
        `${config.tagNames.layout} failed to load layout from source: ${source}, error: ${error}`,
        { cause: error }
      );
    }
  }

  private _loadTemplateFromDocument(id: string): string | null {
    const element = document.getElementById(`${id}`) as HTMLElement | null;
    if (element) {
      if (element instanceof HTMLTemplateElement) {
        return element.innerHTML;
      }
    }
    return null;
  }

  async loadTemplate(): Promise<HTMLTemplateElement> {
    const source = this.getAttribute('src');
    const layoutId = this.getAttribute('layout');
    if (source && layoutId) {
      console.warn(`${config.tagNames.layout} have both "src" and "layout" attributes.`);
    }
    const template = document.createElement('template');
    // Trusted Types: ここに流れるのは作者が書いたレイアウトのマークアップなので、
    // 共有 identity policy で署名してよい層（docs/csp.md §7）。利用側が独自 policy を
    // 注入していればそちらが優先される。
    if (source) {
      const cache = layoutCache();
      if (cache.has(source)) {
        template.innerHTML = trustAuthoredHTML(cache.get(source) || '');
      } else {
        // _loadTemplateFromSource は内部で cache.set を実行する
        template.innerHTML = trustAuthoredHTML(await this._loadTemplateFromSource(source, cache) || '');
      }
    } else if (layoutId) {
      const templateContent = this._loadTemplateFromDocument(layoutId);
      if (templateContent) {
        template.innerHTML = trustAuthoredHTML(templateContent);
      } else {
        console.warn(`${config.tagNames.layout} could not find template with id "${layoutId}".`);
      }
    }
    return template;
  }

  get uuid(): string {
    return this._uuid;
  }

  get enableShadowRoot(): boolean {
    if (this.hasAttribute('enable-shadow-root')) {
      return true;
    } else if (this.hasAttribute('disable-shadow-root')) {
      return false;
    }
    return config.enableShadowRoot;
  }

  get name(): string {
    // Layout 要素が DOM に挿入されないケース（parseで置換）でも name を取れるようにする
    return this.getAttribute('name') || '';
  }
}
