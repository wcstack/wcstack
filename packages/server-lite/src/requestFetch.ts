import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 描画の間だけ、`fetch("/api/…")` をそのリクエストの origin で解決する。
 *
 * Node の `fetch` は相対 URL を受け取らない。グローバルを差し替えると、同時に進むほかの描画や、描画の外のコードにも
 * 見えてしまうので、読むたびに「いまの描画」の `fetch` を返すアクセサを 1 度だけ置く（描画の外では元の `fetch`）。
 */
const base = new AsyncLocalStorage<string>();
let installed: (() => unknown) | null = null;

function install(): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  // （後から誰かが置き直していたら、その上に置く）
  if (installed !== null && before?.get === installed) return;
  // （workerd は `fetch` を globalThis のプロトタイプに持つ）
  let value: unknown = before ? before.value : globalThis.fetch;
  const outside = (): unknown => (before?.get ? before.get.call(globalThis) : value);
  installed = () => {
    const origin = base.getStore();
    const real = outside();
    if (origin === undefined || typeof real !== 'function') return real;
    return (input: unknown, init?: unknown) =>
      real.call(globalThis, typeof input === 'string' && input.startsWith('/') ? new URL(input, origin).href : input, init);
  };
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    enumerable: before?.enumerable ?? true,
    get: installed as () => unknown,
    set(next: unknown) {
      if (before?.set) before.set.call(globalThis, next);
      else value = next;
    },
  });
}

/** `run` の中の `fetch` は、`/` で始まる URL を `origin` で解決する */
export function withRequestFetch<T>(origin: string | undefined, run: () => Promise<T>): Promise<T> {
  if (origin === undefined) return run();
  install();
  return base.run(origin, run);
}
