import * as vm from 'node:vm';

/**
 * サーバーのランタイムが、描画に要る 2 つのものを持っているか。Node・Bun・Deno は両方持つ。Cloudflare Workers の
 * workerd はどちらも持たない（#852）— `node:vm` はスタブ（`Script.runInContext` が必ず投げる）で、data: URL も
 * import しない（読めるのは Worker と一緒にアップロードしたモジュールだけで、eval も無い）。どちらもプロセスで
 * 1 回だけ確かめて覚える。テストはこのモジュールを差し替えて、workerd の道を Node で通す。
 */

let vmRuns: boolean | undefined;

/** `node:vm` がコードを実行できるか（happy-dom の Window は、作るたびに VM の文脈で組み込みの値を写す） */
export function vmRunsCode(): boolean {
  if (vmRuns === undefined) {
    try {
      vmRuns = new vm.Script('1').runInContext(vm.createContext({})) === 1;
    } catch {
      vmRuns = false;
    }
  }
  return vmRuns;
}

let dataUrlImports: Promise<boolean> | undefined;

/** data: URL のモジュールを import できるか（inline の `<wcs-state>` は、描画の間 base64 の data: URL から読まれる） */
export function importsDataUrls(): Promise<boolean> {
  // `export default 1`。変数で渡すのは、バンドラーに解決させないため
  const url = 'data:text/javascript;base64,ZXhwb3J0IGRlZmF1bHQgMQ==';
  dataUrlImports ??= import(/* @vite-ignore */ url).then(
    (mod: { default?: unknown }) => mod.default === 1,
    () => false,
  );
  return dataUrlImports;
}
