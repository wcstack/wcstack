# ssr-news（Hono 版）

wcstack の継ぎ目アプリ [`examples/ssr-news`](../../../../examples/ssr-news/)（`node:http` のサーバー）を、Node 上の Hono v5 に移したもの。ページそのもの（`template.html` と `state.js`）は原本のコピーで、1 バイトも変えていない。変えたのは `renderToString()` の周り — ルーティング、API、フォームの受け口、ページの外枠、セキュリティヘッダー。

原本に無いページを 1 つだけ足した: [../hono-wcstack](../hono-wcstack/README.md) の seed（サーバーの値を JSON のデータブロックと volume で渡す形）を確かめる `/seed-check`（下の「seed の確かめ用ページ」）。原本のページとは、ファイルもルートも分けてある。

対象の版: Hono 5.0.6、`@hono/node-server` 2.2.0、wcstack 5.3.0（2026-12-29）。**Bun・Deno・workerd の節の回避策は 4.34.0 のときの記録で、もう外してある**（[../README.md](../README.md) の「5.3.0 での続き」）。描き方は `RENDERER=auto|dom|lite` で選ぶ。

## 動かす

```bash
npm install
node server.ts            # http://localhost:3000（PORT=… で変更）
node server.ts --prod     # jsDelivr の固定パス + integrity=、Content-Security-Policy
```

Node 22.18 以降が `.ts` をそのまま実行する（ビルド無し）。型の検査は `npm run typecheck`。

同じアプリが Bun と Deno でも動く（`bun run server.bun.ts`、`deno run -A server.deno.ts`。下の「Bun と Deno」）。Cloudflare Workers の実行環境 workerd でも、手元の `wrangler dev` で動く（`node server.workers.ts`。下の「Cloudflare Workers（workerd）」）。e2e は `RUNTIME=bun npm run test:e2e`（または `RUNTIME=deno`、`RUNTIME=workers`）で、実行ファイルの探し方は [../runtimes/command.mjs](../runtimes/command.mjs)。

`WCS_LOCAL=1 node server.ts` は、npm と CDN の代わりにこのリポジトリのビルド（`packages/*/dist`）で描画し、クライアントにも配る。先に、リポジトリの `packages/server` で `npm ci --omit=dev` を実行しておく（そこの server のビルドが happy-dom を読むため）。

切り替え（環境変数）は原本と同じ `DELAY` `CACHE_TTL` `CLIENT` `SRI` `CSP` `PORT` `QUIET` に、`LOOPBACK` を足した。一覧は [config.ts](config.ts) の先頭。

## ファイル

| ファイル | 中身 |
|---|---|
| [app.ts](app.ts) | Hono アプリの組み立てと起動（ランタイムに依存しない） |
| [runtime.ts](runtime.ts) | ランタイムごとに違うもの: 起動と静的ファイル |
| [runtime.node.ts](runtime.node.ts) / [runtime.bun.ts](runtime.bun.ts) / [runtime.deno.ts](runtime.deno.ts) | その実装（`@hono/node-server`、`@hono/bun`、`@hono/deno`） |
| [server.ts](server.ts) / [server.bun.ts](server.bun.ts) / [server.deno.ts](server.deno.ts) | 入口（Node / Bun / Deno） |
| [worker.ts](worker.ts) / [runtime.workers.ts](runtime.workers.ts) / [packages.workers.ts](packages.workers.ts) | workerd の入口（Worker）、静的ファイル（Workers の静的アセット）、描画に使うパッケージ（バンドルに入るよう `import()` を書き出す） |
| [server.workers.ts](server.workers.ts) / [wrangler.jsonc](wrangler.jsonc) / [wrangler.local.jsonc](wrangler.local.jsonc) | workerd での起動役（Node で走り、`wrangler dev` を起動する）と、その設定（npm のパッケージ / `WCS_LOCAL=1` のリポジトリのビルド） |
| [api.ts](api.ts) | JSON API（`/api`） |
| [ssr.ts](ssr.ts) | このアプリの描画の設定（テンプレート、描画に使うパッケージ、コメントで古くなるキャッシュ、クローラー向けの題名）。描画・キャッシュ・描画中の要求のプロセス内処理は [../hono-wcstack](../hono-wcstack/README.md) |
| [page.ts](page.ts) | `<head>` とクライアントの `<script>`（`html` ヘルパー） |
| [data.ts](data.ts) | 記事とコメント（メモリ） |
| [config.ts](config.ts) | 切り替えと、描画に使うパッケージの読み込み |
| `template.html` / `state.js` | 原本のコピー |
| [seed-check.ts](seed-check.ts) / [seed-check.html](seed-check.html) / [seed-check.js](seed-check.js) | 原本に無い確かめ用のページ `/seed-check`: ルートと seed、テンプレート、root の state |
| [seed.test.ts](seed.test.ts) | hono-wcstack の seed の関数を、Hono の `html` ヘルパーと JSX の中で確かめる（`npm test`） |

## 原本との対応

| 原本（`node:http`） | Hono 版 |
|---|---|
| `url.pathname` の正規表現による分岐 | `app.get` / `app.post` / `app.route("/api", api)`、パスの `:id{[0-9]+}` |
| `readBody()` + `JSON.parse` + 手書きの検査 | `validator("json", …)` と `c.req.valid("json")` |
| `URLSearchParams(await readBody(req))` | `c.req.parseBody()`、`c.redirect(…, 303)` |
| `randomBytes()` の nonce と手書きの CSP 文字列 | `secureHeaders({ contentSecurityPolicy })` の `NONCE`、`c.get("secureHeadersNonce")` |
| `escHtml()` とテンプレート文字列 | `hono/html` の `html`（補間を自動でエスケープ）と `raw()` |
| `/state.js`・`/packages/…` の `readFile` とパス検査 | `serveStatic` |
| `try` / `catch` で 500 | `app.onError((error, c) => …)` |
| `server.listen()` | `serve({ fetch: app.fetch, port })` |

## 原本と違う挙動

- **描画中の API 要求はソケットを通らない。** ページは `fetch("/api/…")` でデータを取る（state の `$connectedCallback` と `<wcs-fetch>`）。原本ではサーバーが自分自身へ HTTP で要求するが、ここでは描画の間だけ同一オリジンへの `fetch` を `app.fetch()` に回す（[../hono-wcstack](../hono-wcstack/README.md) の `inProcess`）。そのハンドラーは `c.env.render` で見分けられる。`LOOPBACK=1` で原本と同じ HTTP 経由に戻る。
- **`secureHeaders()` の既定のヘッダーが全応答に付く**（`X-Frame-Options`、`Referrer-Policy: no-referrer` など）。CSP は原本と同じく `CSP=1`（`--prod`）のときだけ。
- **フォームの POST に `csrf()` が掛かる。** `Origin` も `Sec-Fetch-Site` も送らないクライアント（素の `curl`）は 403 になる。ブラウザのフォームは通る。
- **壊れた JSON の POST は 400**（原本は 422）。`Content-Type` が JSON でない POST は本文を読まれず 422（原本は本文を読んで受け付ける）。どちらも Hono の `validator("json")` の動作。
- **ページへの `HEAD` は 200**（原本は 405）。Hono が `GET` のハンドラーで答える。

## 5.0.0-rc.1 から 5.0.1 へ

Hono 5.0.0 は 2026-12-08、5.0.1 は 12-10 に出た。`hono` を 5.0.1 に上げて（アダプターの版はそのまま）、変える必要があったのは `app.onError` の 1 か所だった。

- **`onError` の形は、5.0.0 で 4.x と同じに戻った。** 5.0.0-rc.1 の `onError` はミドルウェアを取り、エラーは `c.error` にあった（`app.onError((c) => …)`）。5.0.0 からは、`(error, c)` で呼ばれるハンドラーを 1 つ取る。rc.1 の書き方のまま 5.0.1 で動かすと、エラーが起きたときにハンドラー自身が投げ（`TypeError: c.text is not a function`）、壊れた JSON の POST は 400 ではなく 500 になった。
- **それを知らせたのは型検査だけだった。** `npm run typecheck` は誤りを 2 行出す。Node は型を見ずに `.ts` を走らせ、本体 spec にはエラーハンドラーまで届く要求が無い（422 と 500 はハンドラーが返す答え）ので、e2e は 14 件とも通ったままだった（rc.1 の書き方に戻して確かめた）。そこで [e2e/errors.spec.ts](e2e/errors.spec.ts) を足した。
- **ほかは同じ。** 上げる前と後に同じ日に全部を走らせ（Node・Bun・Deno・workerd の、既定・`LOOPBACK=1`・`CSP=1`）、結果は変わらなかった。

## Bun と Deno

同じ [app.ts](app.ts) が Bun 1.4.5 と Deno 2.9.6 でも動く。`@wcstack/server`（happy-dom）の描画も、描画中の要求のプロセス内での処理（`AsyncLocalStorage`）もそのまま動き、本体 spec 13 件 + 独自の 2 件（[e2e/prod.spec.ts](e2e/prod.spec.ts)、[e2e/errors.spec.ts](e2e/errors.spec.ts)）が、既定・`LOOPBACK=1`・`CSP=1` のどれでも Node・Bun・Deno の全部で通る（Windows 11、Hono 5.0.1、2026-12-11）。

ただし `@wcstack/server` が Node を前提にしているところが 2 つあり、移植の側で回避した。どちらも、`@wcstack/server` の README が「Node.js で動く」としている範囲の外。wcstack 本体に [wcstack/wcstack#850](https://github.com/wcstack/wcstack/issues/850) で報告し、[#851](https://github.com/wcstack/wcstack/pull/851) で直した（その版が出れば、下の 2 つの回避 — いまは [../hono-wcstack](../hono-wcstack/README.md) にある — は要らない。外して #851 のビルドで走らせ、Bun と Deno で本体 spec が通った。`WCSTACK=<checkout>` で、描画に使う wcstack の checkout を切り替えられる）（もう 1 つ、Bun では `.` を含むインラインの `<script type="module">` の state が初期化に失敗する件も — ssr-news の state はファイルなので当たらない。再現は [../upstream/wcstack-server-runtimes](../upstream/wcstack-server-runtimes/README.md)）。

- **Bun では、描画ごとの state モジュールが分かれない。** `@wcstack/server` は `<wcs-state src>` のファイル URL に `?wcs-render=<番号>` を付けて、描画ごとに別のモジュールにする（状態のオブジェクトをリクエストの間で共有しないため）。Bun 1.4.5 は問い合わせ文字列だけが違う file: URL を同じモジュールとして扱う（Node と Deno は別のモジュール）。そのため全部の描画が 1 つの状態を共有し、2 回目からは記事もコメントも取りに行かず、前の描画のデータで描いた（投稿したコメントが出ない — 本体 spec の 2 件が落ちた）。利用者ごとのデータを描くページなら、ほかの人のデータが混ざりうる。Bun だけ、描画ごとに `state.js` の写しを隣に作って渡す（[../hono-wcstack](../hono-wcstack/README.md) の `copyStateModulesOnBun`）。
- **描画中の相対 URL の `fetch` は、Node でしか解決されない。** `@wcstack/server` は描画の間 `globalThis.URL` を差し替えて、`"/api/…"` を描画のオリジンで解決させる。それを読むのは Node の `fetch`（undici）だけで、Bun（`fetch() URL is invalid`）と Deno の `fetch` は相対 URL で失敗し、ページがデータ無しで描かれた（`LOOPBACK=1` で 13 件が落ちた）。既定の形では、この移植の包みが相対 URL を自分で解決してプロセス内で答えるので当たらない。`LOOPBACK=1` では、描画中の相対 URL を解決してから送る（[../hono-wcstack](../hono-wcstack/README.md)。`inProcess` を渡さないとき）。`renderToString()` が `fetch` を受け取れれば、この回避はいらない。

## Cloudflare Workers（workerd）

同じ [app.ts](app.ts) が workerd（Cloudflare Workers の実行環境）でも動く。手元の `wrangler dev`（[../runtimes](../runtimes/README.md) に入れた wrangler 4.172.0）で確かめた。デプロイはしていない。

```bash
node server.workers.ts            # http://localhost:3000。切り替えは config.ts と同じ環境変数（--var で Worker に渡る）
node server.workers.ts --prod
WCS_LOCAL=1 node server.workers.ts
```

本体 spec 13 件 + 独自の 2 件が、既定・`LOOPBACK=1`・`CSP=1` のどれでも通る（Windows 11、Hono 5.0.1、2026-12-11）。描画中の API 要求は、workerd でもプロセス内で答えられる（API のログが「from a render, in process」。`LOOPBACK=1` では「over HTTP」）。

Node・Bun・Deno との違いは、作りの側に出た。

- **happy-dom の `vm` を差し替える。** happy-dom の `Window` は作るたびに `node:vm` の `Script.runInContext` で組み込みの値を写すが、workerd の `node:vm` はスタブで、それが必ず投げる（どの描画も `TypeError: The "contextifiedObject" argument must be an vm.Context`）。wrangler の `alias` で `vm` を [../hono-wcstack/workerd-vm.js](../hono-wcstack/workerd-vm.js) に向ける。中身は、同じ写しを直接すること（happy-dom 自身の `GlobalWindow` と同じ）。
- **描画に使うパッケージは `import()` を書き出す。** workerd はバンドルにあるものしか読めないので、[config.ts](config.ts) の `load()` の、実行時に組み立てたパスの `import()` は使えない。[packages.workers.ts](packages.workers.ts) が `() => import("@wcstack/server")` などを先に渡す（`usePackageLoaders`）。npm のものかリポジトリのビルドかは、設定ファイルの `alias` で選ぶ（[wrangler.local.jsonc](wrangler.local.jsonc)）。
- **`state.js` と `template.html` は Worker の別モジュールにする。** workerd は、アップロードしたモジュールをバンドルのファイルシステム（`/bundle`）に置くので、[ssr.ts](ssr.ts) はそのままパスで読める。`<wcs-state src>` の `?wcs-render=<番号>` は、workerd では描画ごとに別のインスタンスになる（Node・Deno と同じ。Bun と違い、写しは要らない）。
- **`base_dir` をそれ専用のフォルダにする。** `find_additional_modules` を使うと、wrangler は `base_dir`（既定は Worker のフォルダ）の下の全フォルダ（node_modules を除く）を見張り、中身が増減すると Worker を作り直す。ssr-news のフォルダのままだと、並列の e2e で別の wrangler が作る `.wrangler/tmp` や Playwright の `test-results` のたびに作り直し、その間の要求が返らずにテストが落ちた（14 件中 1 件。単独では通る）。起動役がそのファイル（確かめ用ページの `seed-check.js` と `seed-check.html` も）を `.workers/modules` に写し、そこを `base_dir` にした。
- **起動役を挟む。** 環境変数は Worker に届かないので、[server.workers.ts](server.workers.ts) が `--var` にして渡し、静的ファイル（`state.js`、`WCS_LOCAL=1` ではクライアントのバンドル）を `.workers/assets` に写してから `wrangler dev` を起動する。wrangler の内側の CLI を IPC 付きで起動するので、Windows で起動役が止められても（シグナルは届かない）、wrangler と workerd も一緒に終わる。ローカルの保存先（`--persist-to`、中は SQLite）はポートごとに分ける — 同じフォルダの wrangler が `.wrangler/state` を共有していると、並列の e2e で同時に起動したときに、ときどき 1 つが `SQLITE_BUSY` で落ちた。`WRANGLER_CONFIG=<設定>` で、ほかの設定を使わせられる（下の #853 の確かめ）。
- **インラインの state は動かない。** `@wcstack/server` は描画中、インラインの `<script type="module">` の state を `data:` URL で `import()` させるが、workerd は `data:` URL を読まない（「Module not found」）。ssr-news の state はファイルなので当たらない。調べた手順と結果は [../runtimes/workers-probe](../runtimes/workers-probe/README.md)。vm とこの件は wcstack 本体に報告し（[wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852)）、[#853](https://github.com/wcstack/wcstack/pull/853)（#851 の上に積んだ PR）で `@wcstack/server` が自分で vm を避け、インラインの state は理由を言って失敗するようにした。そのビルドで vm の alias を外した [wrangler.pr852.jsonc](wrangler.pr852.jsonc) でも、e2e は既定・`LOOPBACK=1`・`CSP=1` で通った（`WRANGLER_CONFIG=wrangler.pr852.jsonc RUNTIME=workers npm run test:e2e`。2026-12-09、Hono 5.0.0-rc.1）。そのビルドは別の checkout のもので、設定の alias がその場所を指す（手元では、その PR のブランチの worktree `wcstack-server-workerd`。場所が違えば alias を書き換える）。先にそこの `packages/server` で `npm run build` が要る: 2026-12-11 にはその worktree の `dist` がリリース版（4.34.0）に戻っていて、そのまま走らせると描画がどれも同じ例外で 500 になった（5.0.1 では、ビルドし直しての確認はしていない）。4.35 が出たら、alias とこの設定を外す。

データ（[data.ts](data.ts)）はメモリにあるので、本番の Workers ではインスタンスごとに別になり、いつでも消える。動かせることを確かめたもので、そのまま配る形ではない。バンドルの大きさは 3,194 KiB（gzip 568 KiB。`wrangler deploy --dry-run`）で、happy-dom がほとんど。起動時に happy-dom を読み込むので、本番の起動時間の上限に収まるかは確かめていない。

## seed の確かめ用ページ

`/seed-check` は原本に無いページで、[../hono-wcstack](../hono-wcstack/README.md) の seed（サーバーの値を JSON のデータブロックと volume で渡す形）を確かめるために足した（[seed-check.ts](seed-check.ts)）。ハンドラーが、リクエストごとに読者の名前（`?name=`、無ければ cookie の `name`、それも無ければ Alice）と役割を返す。`wcstackSsr` がそれをデータのブロックと `mount="user"` の volume にして [seed-check.html](seed-check.html) の前に書き、描く。root の state（[seed-check.js](seed-check.js)）は getter とメソッドだけで、`user` を持たない。

[e2e/seed.spec.ts](e2e/seed.spec.ts) の 3 件:

- **サーバーはその値で描き、クライアントは同じブロックから始まる。** サーバーの HTML は「ブロック、volume、root」の順で、JavaScript を切っても値が描かれている（volume が `renderToString()` の中で繋がり、root の getter もその値を読んだ）。クライアントが動いたあとは、入力欄が `user.name` に書き戻し、root のメソッドが `user.roles` に書く。コンソールには何も出ない。
- **読者が打った `</script>` はデータのまま。** `?name=` に `</script><script>…</script><!--<script>` を渡しても、seed のブロックとスナップショット（`<wcs-ssr>`）のどちらも 1 つのブロックのままで、`JSON.parse` で元の文字列に戻る。ページはそれを文字として出し、スクリプトとしては走らない。
- **キャッシュは seed ごと。** cookie の違う 2 人が同じ URL を開くと、2 人目のページも描き直され（`X-Render-Cache: miss`）、1 人目の名前は入らない。1 人目がもう一度開くと、キャッシュから返る（`hit`）。

4 ランタイム × 3 設定（既定・`LOOPBACK=1`・`CSP=1`）の 12 通りとも 3 件が通った（2026-12-13）。部品をわざと壊して、落ちることも見た: `<` を逃がさない形では 2 件目が、キャッシュの鍵に seed を入れない形では 3 件目が落ちた。

壊した形で 2 件目を走らせたとき、はじめは判定ではなく時間切れで落ちた。壊れた seed で volume が失敗すると、state が要素を丸ごと `console.error` に書く。spec がサーバーの stderr をパイプにしたまま読んでいなかったので、パイプが詰まり、サーバーが答えなくなった（Windows では、パイプへの書き込みが空くまで待つ）。そこで、このフォルダの spec はどれもサーバーの stderr を読み捨てる（seed.spec のほか、prod.spec・errors.spec と、shift-desk・family-ledger の独自の spec）。子プロセスが stderr に 2 MB 書く小さな再現では、読まないと止まり、読み捨てると 65 ms で終わった（Node 22.19、Windows 11）。Node の文書では、パイプへの書き込みが同期なのは Windows で、POSIX では非同期なので、Linux では止まらないはず（確かめていない）。本体 spec（`e2e/tests/` の、stderr をパイプで受ける 24 のうち 23）は stderr を読んでいない。ふだんはサーバーが stderr にほとんど書かないので当たっていないが、Windows で走らせると同じことが起こりうる。

## テスト

```bash
npm test                         # hono-wcstack の seed の関数（seed.test.ts、5 件）。サーバーもブラウザも要らない
npm run test:e2e                 # 追加の引数は playwright test に渡る
LOOPBACK=1 npm run test:e2e      # 描画中の要求を HTTP 経由にして
CSP=1 npm run test:e2e           # ポリシーを付けて
RUNTIME=workers npm run test:e2e # workerd（wrangler dev）で。bun / deno も
```

[e2e/run.mjs](e2e/run.mjs) は、wcstack 本体の spec（[`e2e/tests/ssr-news.spec.ts`](../../../../e2e/tests/ssr-news.spec.ts)、13 件）を毎回リポジトリから読み、起動するサーバーだけをこのアプリに差し替えて走らせる。`WCSTACK=<wcstack の checkout>` を付けると、そちらの spec を読む。spec は `WCS_LOCAL=1` で動くので、上の `npm ci --omit=dev` と Playwright の Chromium（`npx playwright install chromium`）が要る。

[e2e/prod.spec.ts](e2e/prod.spec.ts) はこのアプリ独自の 1 件で、`--prod` の形（jsDelivr + `integrity=` + `secureHeaders()` の CSP）が実ブラウザでハイドレーションし、遷移と投稿ができ、コンソールに何も出ないことを見る。ネットワークが要る。

[e2e/seed.spec.ts](e2e/seed.spec.ts) は独自の 3 件で、上の「seed の確かめ用ページ」を見る。`WCS_LOCAL=1` で、このリポジトリのビルドで描く。

[e2e/errors.spec.ts](e2e/errors.spec.ts) も独自の 1 件で、`app.onError` の答えを見る: Hono が投げた `HTTPException`（壊れた JSON の POST）は 400 のまま返り、ハンドラーが投げたもの（multipart でない本体を multipart として送る POST）は 500 と「Render failed: …」で返る。ページは開かない。本体 spec にはここまで届く要求が無い（上の「5.0.0-rc.1 から 5.0.1 へ」）。
