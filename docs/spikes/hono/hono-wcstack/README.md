# hono-wcstack — Hono の中で wcstack のサーバーレンダリングを動かす

[ssr-news](../ssr-news/README.md) の移植で作った、Hono と `@wcstack/server` をつなぐ部分を、ほかのアプリでも使える形にまとめたもの（研究用。npm には出していない）。Node・Bun・Deno と、workerd（Cloudflare Workers の実行環境）で動く。

- **描画**: URL ごとに `renderToString()` を呼び、ページの状態（`<wcs-outlet>` の中の `data-http-status="404"`）から HTTP の状態を決める。
- **キャッシュ**: 描いたページを URL（パスと問い合わせ）ごとに一定時間持ち、アプリの合図で捨てる。
- **描画中の要求をアプリ自身が答える**: ページが描画中に `fetch("/api/…")` すると、その要求をソケットを通さずアプリの `app.fetch()` に回す（`AsyncLocalStorage` で描画中だと見分ける）。回さない形では、相対 URL を描画のオリジンで解決してから送る。
- **Bun で state のモジュールを描画ごとに分ける**: Bun はモジュールをファイルのパスごとに 1 つしか持たないので、`<wcs-state src>` のファイルを描画ごとに隣へ写して読ませる。

`node:` の組み込み以外は何も import しない。`renderToString` はアプリから受け取り、Hono も型の形で合わせるだけなので、どこのアプリからでも相対パスで読める（`import { wcstackSsr } from "../hono-wcstack/index.ts"`）。

## 使い方

```ts
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono, type Context } from "hono";
import { renderToString } from "@wcstack/server";
import { wcstackSsr } from "../hono-wcstack/index.ts";

const ORIGIN = "http://localhost:3000";
const app = new Hono<{ Bindings: { render?: true } }>();
app.route("/api", api);                     // c.env.render が真なら、描画からの要求

const ssr = wcstackSsr({
  renderToString,
  origin: ORIGIN,
  template: () => readFile(join(import.meta.dirname, "template.html"), "utf8"),
  bootstraps: () => [async () => (await import("@wcstack/state")).bootstrapState()],
  resolveModule: (url) => (url.pathname === "/state.js" ? join(import.meta.dirname, "state.js") : null),
  inProcess: (request) => app.fetch(request, { render: true }),
  cacheTtl: 5000,
});

// handler は c の型を推論しないので書く
app.get("*", ssr.handler((c: Context, { body, status }) => c.html(shell(body), status === 404 ? 404 : 200)));
onCommentAdded((id) => ssr.invalidate((key) => key.startsWith(`/articles/${id}`)));
```

`renderToString` が返すのは `<body>` の中身だけなので、`<head>`・クライアントの `<script>`・CSP の nonce はアプリが書く（ssr-news の [page.ts](../ssr-news/page.ts)）。

## workerd（Cloudflare Workers）で使う

[ssr.ts](ssr.ts) はそのまま動くが、`@wcstack/server` の happy-dom が動くように、バンドラーの `alias` で `vm` を [workerd-vm.js](workerd-vm.js) に向ける（wrangler の設定に `"alias": { "vm": "../hono-wcstack/workerd-vm.js" }`）。happy-dom の `Window` は作るたびに `node:vm` の `Script.runInContext` で組み込みの値を写すが、workerd の `node:vm` はスタブで、それが必ず投げる。`workerd-vm.js` は同じ写しを直接する（happy-dom 自身の `GlobalWindow` と同じ）。

ほかに、workerd では次のとおり（[../runtimes/workers-probe](../runtimes/workers-probe/README.md) で確かめた）。

- `<wcs-state src>` のモジュールは、Worker の別モジュールにする（wrangler の `find_additional_modules` と規則）。`resolveModule` はバンドルのファイルシステムのパス（`/bundle/state.js`）を返せばよく、`?wcs-render=<番号>` は描画ごとに別のインスタンスになる。
- インラインの `<script type="module">` の state は動かない（workerd は `data:` URL を `import()` しない）。
- `AsyncLocalStorage` はタイマーをまたいで残り、`inProcess` はそのまま動く。
- アプリの例は [ssr-news の「Cloudflare Workers（workerd）」](../ssr-news/README.md)。
- vm とインラインの state は wcstack 本体に報告した（[wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852)）。修正の PR [#853](https://github.com/wcstack/wcstack/pull/853) では `@wcstack/server` が自分で vm を避けるので、その版（4.35）からは alias も `workerd-vm.js` も要らない。根の happy-dom にも、vm が動かないときの代わりの道を提案した（[capricorn86/happy-dom#2657](https://github.com/capricorn86/happy-dom/issues/2657)、再現は [../upstream/happy-dom-workerd](../upstream/happy-dom-workerd/README.md)）。

## 選択肢

| 名前 | 中身 |
|---|---|
| `renderToString` | `@wcstack/server` の `renderToString`（npm のもの、または手元のビルド） |
| `origin` | ページを描くオリジン。描画の URL になり、このオリジンへの要求がアプリのものとみなされる |
| `template` | ページの markup（`<body>` の中身）か、それを描画ごとに読む関数 |
| `bootstraps` | 1 回の描画の bootstrap の配列を返す関数（`HTMLElement` を継承するパッケージは、描画の中で読み込む非同期ローダーにする） |
| `resolveModule` | `<wcs-state src>` のローカルのファイル（`renderToString` の `resolveModule`） |
| `timeoutMs` | 描画の上限 |
| `inProcess` | 描画中の、`origin` への要求を答える関数（`(request) => app.fetch(request, { render: true })`）。無ければネットワークへ送る |
| `cacheTtl` | 描いたページを URL ごとに持つ時間（ms）。既定 0（持たない） |
| `statusOf` | 描いた body から HTTP の状態を決める関数。既定は上の 404 の判定 |
| `copyStateModulesOnBun` | Bun で `<wcs-state src>` を描画ごとに写すか（既定 true） |
| `onRender` | 描画のたびに `{ url, ms, bytes }` を受け取る |

返すもの: `render(url)`（`{ body, status, cached }`）、`invalidate(match)`、`handler(page)`（GET のハンドラー）。

## なぜこうなっているか

- **`app.fetch()` に回す**: Hono のアプリは `Request` を受けて `Response` を返す関数なので、描画中の API 要求をソケット無しで答えられる。ssr-news の移植では、HTTP で自分自身へ送る形より描画が速かった（中央値 19 ms と 26 ms。ただしばらつきも同じくらい）。要求がネットワークから来たのか描画から来たのかを `c.env.render` で見分けられる。ネットワークからの要求には付けられない値なので、ログの区別などに使える。
- **相対 URL を解決する**: `@wcstack/server` 4.34 までは、描画中の相対 URL の解決を `globalThis.URL` の差し替えに頼っていて、それを使うのは Node の `fetch` だけだった。Bun と Deno では、`inProcess` を使わない形で要求が失敗した（[wcstack/wcstack#850](https://github.com/wcstack/wcstack/issues/850)）。
- **Bun で写す**: `@wcstack/server` は `?wcs-render=<n>` を付けて描画ごとに別のモジュールにするが、Bun は問い合わせ文字列を見ずにパスごとに 1 つしか持たない。写さないと全部の描画が 1 つの状態を共有し、前のリクエストのデータで描く（#850）。写しは元のファイルの隣に置くので、state の相対 import はそのまま解決される。名前にはプロセスをまたいで一意な UUID を入れる。
- 後の 2 つは [wcstack/wcstack#851](https://github.com/wcstack/wcstack/pull/851) で `@wcstack/server` 自身が引き受ける。その版では、ここでの写しは「写しの写し」になるだけで害は無い。

## 確かめたこと（2026-12-11、Hono 5.0.1）

ssr-news をこのモジュールで書き直し、wcstack 本体の spec（13 件）と ssr-news 独自の 2 件（prod.spec、errors.spec）を走らせた。2026-12-09 までは Hono 5.0.0-rc.1 で、errors.spec の無い 14 件。5.0.1 に上げるのに、このモジュールは変えていない。

| | 既定 | `LOOPBACK=1`（`inProcess` 無し） | `CSP=1` |
|---|---|---|---|
| Node 22.19 | 15 | 15 | 15 |
| Bun 1.4.5 | 15 | 15 | 15 |
| Deno 2.9.6 | 15 | 15 | 15 |
| workerd（wrangler 4.172.0） | 15 | 15 | 15 |

4 つのランタイムとも、描画中のコメントの取得はプロセス内で答えられた（API のログが「from a render, in process」）。`LOOPBACK=1` では HTTP で届き、写しのファイルは残らなかった。
