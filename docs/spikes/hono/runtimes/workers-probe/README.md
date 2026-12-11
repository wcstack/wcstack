# workers-probe — `@wcstack/server` は Cloudflare Workers（workerd）で動くか

ssr-news を Workers へ移す前に、`@wcstack/server` が workerd に求めるものを 1 つずつ確かめる。`GET /` が JSON の報告を返す（[worker.js](worker.js)）。

## 走らせ方

```sh
cd ..            # runtimes/
npm install --save-exact wrangler@4.172.0   # 初回だけ（2026-12-09 の最新）
cd workers-probe
node run.mjs     # node（基準）・stub（workerd の node:vm のまま）・shim（vm を vm-shim.js に差し替え）
SERVER=<@wcstack/server の dist/index.esm.js> node run.mjs shim   # そのビルドで（既定は ssr-news の npm の 4.34.0）
```

`run.mjs` は `wrangler dev` を各設定（[wrangler.stub.jsonc](wrangler.stub.jsonc)、[wrangler.jsonc](wrangler.jsonc)）で起動し、報告を表示してから止める。デプロイはしない。試す server は設定の alias `probe-server` で、`SERVER` を付けると run.mjs がそれを書き換えた `.generated.<mode>.jsonc` で起動する（ビルドの中の `import` は、ビルドの置き場所から解決される）。

## 確かめること

| 項目 | 何を見るか |
|---|---|
| `vm` | happy-dom の `Window` は、作るたびに `vm.createContext` と `Script.runInContext` で窓に組み込みの値を写す。workerd の `node:vm` はスタブで、`runInContext` は必ず投げる（[workerd の src/node/vm.ts](https://github.com/cloudflare/workerd/blob/main/src/node/vm.ts)）。[vm-shim.js](vm-shim.js) は同じ写しを直接する（happy-dom 自身の `GlobalWindow` と同じこと）。 |
| `import.*` | `<wcs-state src>` は、`@wcstack/server` の resolver が返す URL を `import()` する。workerd が、アップロードした別モジュール（`mod/*.js`）をどの形の指定子で読めるか。問い合わせ（`?wcs-render=<n>`）と断片で別のインスタンスになるか。`data:` URL（インラインの state が描画中になるもの）を読めるか。 |
| `asyncLocalStorage` | タイマーをまたいで `run()` の値が残るか（hono-wcstack のプロセス内の振り分けが頼る）。 |
| `render.*` | json・インライン・src（2 回描いて、描画ごとに別のインスタンスか）の state、描画中の `fetch` がプロセス内で答えられるか（`fetchInRender`）、間に何も挟まない相対 URL の `fetch` が解決されるか（`relativeFetch`。この Worker が `/api/where` に答える）。 |

## 結果（2026-12-09、Windows 11、wrangler 4.172.0、compatibility_date 2026-12-01 + nodejs_compat）

| 項目 | Node（基準） | workerd、vm そのまま | workerd、vm 差し替え |
|---|---|---|---|
| `import.relative` / `absolute` | 読める | 読める | 読める |
| `import.bundlePath`（`/bundle/mod/count.js`） | 無い（Node のパスではない） | 読める | 読める |
| `import.query`（`?wcs-render=1` と `=2`） | 別のインスタンス | 別のインスタンス | 別のインスタンス |
| `import.fragment` | 別のインスタンス | 別のインスタンス | 別のインスタンス |
| `import.dataUrl` | 読める | **Module not found** | **Module not found** |
| `asyncLocalStorage`（タイマーをまたぐ） | 残る | 残る | 残る |
| `loadServer`（happy-dom を読み込む） | 読める | 読める | 読める |
| `render.jsonState` | 描ける | **TypeError**（下） | 描ける |
| `render.inlineState` | 描ける | **TypeError** | **Module not found**（`data:` URL） |
| `render.srcStateByPath` / `ByUrl`（2 回描く） | ByUrl: 1、1 | **TypeError** | 1、1（描画ごとに別） |
| `render.fetchInRender` | プロセス内 | **TypeError** | プロセス内 |
| `render.relativeFetch` | （見ない） | **TypeError** | 4.34.0: **`TypeError: Invalid URL: /api/where`**（描画ごと reject）。#851 のビルド: 解決される |

- vm そのままの描画は、どれも `new Window()` の `setupVMContext` で `TypeError: The "contextifiedObject" argument must be an vm.Context. Received an instance of Window`（workerd の `node:vm` の `validateContext`）。
- wrangler の `alias` は、組み込みモジュールの `vm` にも効いた（`"alias": { "vm": "./vm-shim.js" }`）。CLI の `--alias` は、設定に `alias` があると効かなかった（`name=path` も `name:path` も）。
- `?wcs-render=<n>` が別のインスタンスになるので、Bun のような写しは要らない。
- #851 のビルド（`SERVER=…/wcstack-server-bun-deno/packages/server/dist/index.esm.js`）でも、vm とインラインの state は同じ（インラインは base64 の `data:` URL になるが、やはり Module not found）。変わるのは `relativeFetch` だけ。
- workerd では `eval` も `new Function` も `EvalError: Code generation from strings disallowed for this context`、`URL.createObjectURL` は「not implemented」。インラインの state を実行時に評価する道は無い。

wcstack 本体に報告した: [wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852)（最小の再現は [../../upstream/wcstack-server-runtimes/workerd](../../upstream/wcstack-server-runtimes/README.md)）。修正の PR [#853](https://github.com/wcstack/wcstack/pull/853) のビルドでは、**vm を差し替えない stub の設定のまま**、インラインの state 以外がすべて通る（インラインは「src に移す」よう言う新しいメッセージで失敗）。

[vm-shim.js](vm-shim.js) を整えたものが [../../hono-wcstack/workerd-vm.js](../../hono-wcstack/workerd-vm.js)。これで ssr-news を workerd に移した（[../../ssr-news](../../ssr-news/README.md) の「Cloudflare Workers（workerd）」）。
