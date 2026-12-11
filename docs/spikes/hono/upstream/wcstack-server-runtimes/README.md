# @wcstack/server を Bun・Deno・workerd で動かしたときの違い

`@wcstack/server` 4.34.0 の `renderToString()` が、Bun 1.4.5 と Deno 2.9.6 では Node と違う結果になる 3 か所の再現。[ssr-news](../../ssr-news/README.md) を Bun と Deno で動かしていて見つけた。

wcstack 本体に報告済み: [wcstack/wcstack#850](https://github.com/wcstack/wcstack/issues/850)（2026-12-08）。本文は [issue-body.md](issue-body.md)。修正の PR: [wcstack/wcstack#851](https://github.com/wcstack/wcstack/pull/851)（3 つとも `@wcstack/server` の中で直す。Bun では `src` の state を読み込みごとに隣の写しから読む、`installBaseUrl()` が `fetch` も包む、描画の間 `URL.createObjectURL` が base64 の data: URL を返す）。

| | Node 22.19 | Bun 1.4.5 | Deno 2.9.6 |
|---|---|---|---|
| 1. `<wcs-state src>` のモジュールが描画ごとに別になる | ○ | × すべての描画で 1 つを共有（`?wcs-render=` が効かない） | ○ |
| 2. 描画中の相対 URL の `fetch("/…")` | ○ | × `fetch() URL is invalid` | × `Invalid URL` |
| 3. `.` を含むインラインの state | ○ | × 初期化に失敗（data: URL が JS として読まれない） | ○ |

```bash
npm install
node repro.mjs
../../runtimes/node_modules/bun/bin/bun.exe run repro.mjs
../../runtimes/node_modules/deno/deno.exe run -A repro.mjs
```

`WCS_SERVER=<dist/index.esm.js の file: URL>` を付けると、npm の版の代わりにそのビルドで描く（#851 のビルドでは 3 つのランタイムとも Node と同じ結果になった）。

## workerd（Cloudflare Workers）では — [workerd/](workerd/)

`renderToString()` が workerd（`wrangler dev`）で止まる 2 か所の再現。ssr-news を workerd に移していて見つけた。wcstack 本体に報告済み: [wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852)（2026-12-09）。本文は [workerd/issue-body.md](workerd/issue-body.md)。修正の PR: [wcstack/wcstack#853](https://github.com/wcstack/wcstack/pull/853)（#851 の上に積んだ。本文は [workerd/pr-body.md](workerd/pr-body.md)）— `node:vm` がコードを実行できないところでは window の組み込みの値を server が自分で写し、data: URL を読めないところではインラインの state を理由を言って失敗させる。そのビルドでは 1 が直り、2 は新しいメッセージになる（`CONFIGS=wrangler.pr.jsonc node run.mjs`。[workerd/wrangler.pr.jsonc](workerd/wrangler.pr.jsonc) は vm の alias なし）。1 の根の happy-dom には [capricorn86/happy-dom#2657](https://github.com/capricorn86/happy-dom/issues/2657) で提案した（[../happy-dom-workerd](../happy-dom-workerd/README.md)）。そのことは #853 にもコメントした（[workerd/comment-pr853.md](workerd/comment-pr853.md)）。

| | 4.34.0 | #851 のビルド |
|---|---|---|
| 1. どの描画も `new Window()` で投げる（happy-dom が、コードを実行できる `node:vm` を要る） | × | × |
| 2. インラインの state（1 を避けたとき。workerd は `data:` URL を `import()` しない） | × | × |
| 3. 描画中の相対 URL の `fetch`（1 を避けたとき） | × | ○ |

```bash
cd workerd
node run.mjs     # wrangler dev を wrangler.jsonc と wrangler.alias.jsonc（vm → workerd-vm.js）で起動し、/ と /inline を取る
```

wrangler は [../../runtimes](../../runtimes/README.md) のもの（`WRANGLER=` で変えられる）、`@wcstack/server` はこのフォルダの `node_modules` のもの。結果は [workerd/run-output.txt](workerd/run-output.txt)。3 は [../../runtimes/workers-probe](../../runtimes/workers-probe/README.md)（`SERVER=<dist>` で #851 のビルドと比べた）。
