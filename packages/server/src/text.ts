import { drawPage, UnsupportedPageError, type Reason } from '@wcstack/state/string';
import { Budget, DEFAULT_TIMEOUT_MS } from './lite/budget';
import { loadStates } from './lite/loadState';
import { isJson, prepare, type PageOptions, type Source } from './lite/page';

/**
 * `renderer: "auto"` の、DOM を作らない描画（docs/server-lite-design.md §6）。`@wcstack/server-lite` と同じコードで読み
 * （src/lite はその写し）、描けないページは理由を返す — 呼び出し側（render.ts）が happy-dom で描く。
 *
 * dist では index.esm.js と別のファイルで、最初の "auto" の描画が読む（parse5 と `@wcstack/state/string` を、使わない
 * プロセスに読ませない）。render.ts のものは import しない: 2 つのファイルに分かれると、別のものになる。
 */

/** 描いた HTML か、描けない理由 */
export type TextRender = { html: string } | { reasons: Reason[] };

export interface TextOptions extends PageOptions {
  timeoutMs?: number;
}

const because = (message: string): Reason => ({ message, line: null, column: null });

/** Bun は、import するファイルをパスごとに 1 度しか読まない。happy-dom の描画は、写しを作って読む（moduleLoaders） */
const needsCopy = ({ file, src, code }: Source): boolean => 'Bun' in globalThis && file !== null && !isJson(src!) && !code?.module;

/**
 * `reads`: この描画の中でコードが読んだ DOM の名前。呼び出し側が、読まれるたびに足す（`typeof document` も、
 * パッケージの中も、try の中も分かる）。
 */
export async function renderText(html: string, options: TextOptions, reads: string[]): Promise<TextRender> {
  const { url, baseUrl, baseHref, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const budget = new Budget(timeoutMs);
  const draw = async (): Promise<TextRender> => {
    const prepared = await prepare(html, options);
    if (prepared.reasons.length > 0) return { reasons: prepared.reasons };
    if ([prepared.root, ...prepared.volumes].some(needsCopy)) return { reasons: [because("the state's file has to be imported, which Bun does once per process")] };

    // ここまでに読んだのは、ページのコードではない（resolveModule など）
    reads.length = 0;
    let loaded: Awaited<ReturnType<typeof loadStates>> | undefined;
    let failure: { error: unknown } | null = null;
    try {
      loaded = await loadStates(prepared, url);
    } catch (error) {
      failure = { error };
    }
    if (reads.length > 0) return { reasons: [because(`the state's code read "${reads[0]}" as it was evaluated`)] };
    if (failure !== null) throw failure.error;

    const { state, volumes } = loaded!;
    // 描く間に動くものが無ければ（getter とフィルタだけ）、描き直しても、2 度行われることは無い
    const starts = prepared.page.lives.length > 0 || [state, ...volumes.map((v) => ('state' in v ? v.state : null))].some((s) => typeof s?.$connectedCallback === 'function');
    let drawn: TextRender | undefined;
    try {
      drawn = {
        html: await drawPage(prepared.page, state, {
          url: url === undefined ? null : new URL(url),
          base: baseUrl ?? (url === undefined ? undefined : new URL(url).origin),
          baseHref,
          requests: prepared.requests,
          volumes,
          wait: budget.wait,
        }),
      };
    } catch (error) {
      // （状態の宣言を見て断る。まだ何も動いていない）
      if (error instanceof UnsupportedPageError) return { reasons: error.reasons };
      failure = { error };
    }
    if (reads.length > 0) {
      if (!starts) return { reasons: [because(`the state's code read "${reads[0]}"`)] };
      throw new Error(
        `[@wcstack/server] The page's code read "${reads[0]}" after its $connectedCallback, or the work of an element, had started, and renderer: "auto" was drawing it without a DOM. ` +
        'Drawing it again with one would do that work twice: pass renderer: "dom" for this page.',
        failure === null ? undefined : { cause: failure.error },
      );
    }
    if (failure !== null) throw failure.error;
    return drawn!;
  };
  return budget.within(draw());
}
