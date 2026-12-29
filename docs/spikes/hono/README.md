# Hono v5 への移植 — 継ぎ目アプリ 3 つを Node・Bun・Deno・workerd で（2026-12-08 〜 12-12）

wcstack の継ぎ目アプリ 3 つ — [`examples/ssr-news`](../../../examples/ssr-news/)、[`examples/shift-desk`](../../../examples/shift-desk/)、[`examples/family-ledger`](../../../examples/family-ledger/) — のサーバーを [Hono](https://hono.dev/) v5 で書き直し、Node・Bun・Deno と workerd（Cloudflare Workers の実行環境）で動かした記録。ページ（HTML と state）は原本のコピーで、1 バイトも変えていない（ssr-news には、[hono-wcstack](hono-wcstack/README.md) の seed を確かめるページを 1 つ足した。原本のページとは別のファイルとルート）。変えたのはサーバーだけなので、wcstack 本体の e2e spec（[`e2e/tests/`](../../../e2e/tests/)）を、起動するサーバーだけ差し替えてそのまま当てられる。それが「原本と同じに動く」ことの確認になっている。

- **知りたかったこと**: `@wcstack/server` の描画、`<wcs-sse>`、`<wcs-ws>`、`<wcs-upload>` は、`node:http` で書いた原本のサーバーの外 — Hono と、Node 以外のランタイム — でもそのまま動くか。動かないなら、どこが Node を前提にしているか。
- **位置づけ**: 研究の記録。パッケージではなく、npm にも出していない。`docs/` の下なので CI は走らない（`ci.yml` も `e2e.yml` もここを選ばない）— 確かめるには下の「動かす」を手元で走らせる。main に入れるかどうかは決めていない（2026-12-12、`research/hono` ブランチ）。
- **状態**（2026-12-17。main の `a2b080078` まで取り込んだ）: 3 つとも動く。落ちる e2e は、Bun の family-ledger の 1 件と、shift-desk の本体 spec の 1 件（4.34.0 の state の不具合を見る。4.35 で通る）だけ（下の表の注）。途中で見つけた不具合は、wcstack と Hono と happy-dom に報告した（「外に出したもの」）。

## 5.3.0 での続き（2026-12-29）

main（5.3.0）を取り込み、待っていた回避策を外して、全部を走らせ直した。**下の「結果」から後は 2026-12-17 までの記録**で、版も件数もその時のもの。

- **外したもの**: Bun での state の写し（`copyStateModulesOnBun`）、相対 URL の解決、`vm` の alias と `workerd-vm.js`、`wrangler.pr852.jsonc`、`wrangler.pr.jsonc`。family-ledger の読み捨て（`DRAIN`）は残した: `@hono/node-server` 2.2.0 に node-server#436 は入っていない（配布物で確かめた）。
- **足したもの**: 本体の ssr-news と同じ `RENDERER=auto|dom` と `X-Renderer`。`RENDERER=lite` は `@wcstack/server-lite` だけで描く（[e2e/lite.spec.ts](ssr-news/e2e/lite.spec.ts)）。[hono-wcstack](hono-wcstack/README.md) は `renderer`・`elements` を渡せて、`renderToString` に server-lite のものも受け取る。
- **版**: wcstack 5.3.0、Hono 5.0.6、`@hono/node-server` 2.2.0、`@hono/bun` 1.0.3、`@hono/deno` 1.0.6、Bun 1.4.5、Deno 2.9.10、wrangler 4.177.0、Playwright 1.63.0 の Chromium。**Linux**、Node 22.24（前は Windows 11）。

| | Node | Bun | Deno | workerd |
|---|---|---|---|---|
| ssr-news（既定・`LOOPBACK=1`） | 32 | 32 | 32 | 31、1 件が落ちる ① |
| ssr-news（`CSP=1`） | 31、1 件が落ちる ② | 31、同じ ② | 31、同じ ② | 31、1 件が落ちる ①② |
| ssr-news の `lite.spec.ts` | 1 | 1 | 1 | 1 |
| shift-desk | 27 | 27 | 27 | — |
| family-ledger | 24、2 件が落ちる ③ | 22、2 件が落ちる ④ | 23、1 件が落ちる ④ | — |

ssr-news の表の件数は、`lite.spec.ts` を足す前のもの。

- ① 本体 spec の「"auto" はどのページも DOM を作らずに描く」。`@wcstack/server` の `"auto"` は、`node:vm` がコードを実行できないランタイムでは、すべてのページを happy-dom で描く。HTML は正しい。
- ② 同じ 1 件が、2 つの応答の HTML をそのまま比べるので、応答ごとに違う nonce で落ちる。描画の違いではない。
- ③ `@hono/node-server` の動きの記録 2 件は、Windows での値を留めている。Linux の Chromium では、早い答えが読めて POST も 1 回だけ。記録した版（2.1.11）に戻しても、Linux では同じく落ちる。
- ④ 12 MB を超える本体への 413 の後、Linux では接続が使い回されない（Bun で古い版に戻しても同じ）。Bun のもう 1 件は、前からの `ERR_CONNECTION_RESET`。Bun では並列の実行で「静かなイベントストリーム」が 1 回だけ落ち（`ECONNRESET`）、単独の 2 回では通った。原因は調べていない。
- `prod.spec.ts` は、この環境から jsDelivr に届かないので、応答を npm の 5.3.0 の同じファイルに差し替えて走らせた。`integrity` は、GitHub Release の `sri.json` の値で検査されて通っている。

### 分かったこと

- **server-lite は workerd でも描く。** `<wcs-state src>` のファイルを Worker の別モジュールにすれば、ssr-news の 5 種類のページと `/seed-check` が happy-dom と同じ HTML になり、ブラウザがその要素を引き取る。`/articles/1` は、API の要求を含めて中央値 約 22 ms が 約 13 ms（手元の `wrangler dev`、60 回 × 2）。それだけを描く最小の Worker は、gzip 668 KiB が 254 KiB（最小化なし）。
- **5.3.0 には、workerd で `fetch` が消える不具合がある**（server-lite に `url` を渡したとき、server の `concurrent: true`）。[wcstack/wcstack#1074](https://github.com/wcstack/wcstack/pull/1074)。このアプリで当たらないのは、`inProcess` が `globalThis.fetch` を先に自分のものにするから。
- **`"auto"` を workerd で文字列に描かせる道はある。** #1074 と同じ直しをし、`vmRunsCode()` の判定を外したビルドで、`.generated`・`errors`・`seed` の 31 件が全部通った（① も通る）。inline の state は happy-dom に回す判定が要る。
- **描画ごとにモジュールが 1 つ isolate に残るのは、lite でも同じ**（workerd は要求の中での `eval` を拒む）。ただし**起動の間は許す**（`allow_eval_during_startup`、互換日付 2025-06-01 から既定）。state のファイルを Text で読み込み、Worker の起動時に 1 度だけコンパイルする形を試すと、Node と同じ HTML になり、残らない。今の server-lite には、コンパイルしたものを渡す口が無い。state が何かを import するときは、ビルドで関数に書き換える形なら動いた。
- **Hono の JSX では `enable-ssr=""` と書く。** `<wcs-state enable-ssr>` は `enable-ssr="true"` になり、server は描くが、server-lite は「enable-ssr が無い」と断る。
- **body は `String(await (await body).toString())` で文字列にする。** 非同期の部品が入ると、案内（docs/server-frameworks/hono）の `body.toString()` は `[object Promise]` になる。
- **`<Suspense>` の後から届く分は、描画した断片を文字列にすると失われ、fallback のまま残る。** Hono はそれを文字列の `callbacks` に持つ。`raw(html, callbacks)` で引き継ぐと、一番上に置いた形では届き、ほかの JSX の中に入れた形では届かなかった。その先は調べていない。

### 次の候補

1. #1074 を次の版に入れる。
2. `"auto"` を workerd でも文字列に描かせる。
3. server-lite に、コンパイル済みの state を渡す口を足す（Workers でモジュールを残さない。公開のオプションが増える）。
4. server-lite が `enable-ssr="true"` を受け取り、案内に JSX と非同期の body の書き方を足す。
5. 一覧のデータが 2 回入るのを減らす。1,000 行のページで、seed と `<wcs-ssr>` に同じ JSON が 114 KB ずつ入る。1 つにすると gzip 23.1 KB が 14.9 KB。
6. 少しずつ送る描画（`<Suspense>`）と、本物の Cloudflare への配置。

## 結果

通った e2e の件数（本体 spec + このフォルダの独自 spec）。Hono 5.0.1、`@hono/node-server` 2.1.11、`@hono/bun` 1.0.1、`@hono/deno` 1.0.3、wcstack 4.34.0。Windows 11、Node 22.19、Bun 1.4.5、Deno 2.9.6、wrangler 4.172.0、Playwright 1.61.1 の Chromium。

| | Node | Bun | Deno | workerd |
|---|---|---|---|---|
| [ssr-news](ssr-news/README.md) — 既定・`LOOPBACK=1`・`CSP=1` のどれでも | 18 | 18 | 18 | 18 |
| [shift-desk](shift-desk/README.md) | 26、ほかに 1 件が落ちる | 26、ほかに 1 件が落ちる | 26、ほかに 1 件が落ちる | — |
| [family-ledger](family-ledger/README.md) | 26 | 23、ほかに 1 件が落ちる | 24 | — |

- ssr-news の 18 件は、本体 spec 13 件と独自の 5 件。独自のうち 3 件は、2026-12-13 に足した seed の確かめ（[ssr-news](ssr-news/README.md) の「seed の確かめ用ページ」）。
- **Bun の family-ledger で落ちる 1 件**は、本体 spec の「サーバーが再起動しても、ライブの更新はひとりでに戻り…」。切られたストリームについて Chromium がコンソールに出す行が、Bun では `ERR_CONNECTION_RESET` になり、spec が許す 2 つに入らない。ページの動きは同じで、判定は変えていない（[family-ledger](family-ledger/README.md) の「Bun と Deno」）。
- family-ledger の Bun と Deno の件数が Node より 2 件少ないのは、独自 spec の最後の 2 件が `@hono/node-server` の動作の記録で、Node の Hono 版でだけ走るから。
- **shift-desk で落ちる 1 件**は、本体 spec に main で足された「ページの準備から 5 秒後の点検は DOM ノードを残さない」（[wcstack/wcstack#868](https://github.com/wcstack/wcstack/pull/868)）。`@wcstack/state` 4.30.0〜4.34.0 の診断は、準備の 5 秒後の点検で属性ごとに Attr ノードを作って残す。コミットされている 4.34.0 の dist では、3 つのランタイムとも +224 で落ちる。main の src からビルドした state では 3 つとも通るので、4.35 で通る。前から「機械が混むと落ちる」と書いていた「チケットを 100 回開いても DOM ノードは増えず…」の原因もこれだった（[shift-desk](shift-desk/README.md) の「本体 spec の 2 件と、4.34.0 の Attr ノード」）。

- 2026-12-17 に main を取り込んで、shift-desk の件数が 8 件増えた。main が原本のページの不具合を直し（[wcstack/wcstack#899](https://github.com/wcstack/wcstack/pull/899)）、本体 spec に 1 件ずつ足したもの。原本のサーバーは変わっていないので、ここでもページ（`index.html` と `state.js`）を原本から写し直しただけで、Hono 版のサーバーは変えずに通る。

## フォルダ

| フォルダ | 中身 |
|---|---|
| [ssr-news/](ssr-news/README.md) | `@wcstack/server` の `renderToString()` を Hono の中で呼ぶ。キャッシュ、CSP と SRI、描画中の API 要求をソケット無しで答える形。workerd でも動かした |
| [shift-desk/](shift-desk/README.md) | `<wcs-sse>` と `streamSSE()`、`<wcs-ws>` と各ランタイムの `upgradeWebSocket()` |
| [family-ledger/](family-ledger/README.md) | `<wcs-upload>` と `parseBody()`・`bodyLimit()`、`<wcs-sse auto-reconnect>` と `streamSSE()` |
| [hono-wcstack/](hono-wcstack/README.md) | ssr-news から切り出した、Hono と `@wcstack/server` をつなぐ部分。サーバーの値を seed（JSON のデータブロックと volume）で渡す関数もある。ほかのアプリから相対パスで読める形 |
| [runtimes/](runtimes/README.md) | Bun・Deno・wrangler をこのフォルダにだけ入れる `package.json`、`RUNTIME=` でサーバーを切り替える [command.mjs](runtimes/command.mjs)、全部の組み合わせを走らせる [matrix.mjs](runtimes/matrix.mjs)、`@wcstack/server` が workerd に求めるものを調べた [workers-probe/](runtimes/workers-probe/README.md) |
| [upstream/](upstream/) | 外に報告した 3 件の、最小の再現と本文の控え |

アプリごとの README に、原本との対応、原本と違う挙動、ランタイムごとの違い、テストの中身がある。

## 分かったこと

くわしくは各 README。ここには、移植した人が次に同じことをするときに先に知りたいことだけを並べる。

- **ページは変えずに済む。** 3 つとも、原本の HTML と state をそのまま配って本体 spec が通った。wcstack の側がサーバーに求めるのは HTTP の形だけ（SSE のフレーム、WebSocket のハンドシェイク、multipart の受け口、描画した HTML）。
- **`@wcstack/server` は Node を前提にしているところがあった。** Bun では描画ごとの state が共有され、Bun と Deno では描画中の相対 URL の `fetch` が失敗し、workerd では happy-dom の `Window` が作れなかった。移植の側で回避し（[hono-wcstack](hono-wcstack/README.md)）、本体に報告した（下の #850・#852）。
- **4.34.0 までの `@wcstack/server` は、描画のたびに state のモジュールを 1 つと、そのリクエストで state に書いた値をプロセスに残す**（[wcstack/wcstack#876](https://github.com/wcstack/wcstack/issues/876)）。Node・Bun・Deno・workerd のどれでも同じで、Hono とは関係がない。ssr-news のトップで 1 回 約 37 KB（main で測った値。4.34.0 ではこのほかに、描画のウィンドウも残る — [#854](https://github.com/wcstack/wcstack/pull/854)）。どちらも main では直った（#854、#898）。4.35 が出るまで、描いたページのキャッシュ（`cacheTtl`）は描画の回数を減らすだけで、止めはしない。
- **Hono のアプリは `Request` を受けて `Response` を返す関数なので、描画中の API 要求をソケット無しで自分で答えられる。** HTTP で自分へ送る原本の形との速さの差は小さい（描画の中央値で 19 ms と 26 ms、ばらつきも同じくらい）。得るものは、要求が描画から来たのかネットワークから来たのかを見分けられること（[hono-wcstack](hono-wcstack/README.md) の「なぜこうなっているか」）。
- **Bun は、何も流れない接続を 10 秒で切る。** ハートビートの間隔がそれより長い SSE は、既定のままだと切られては開き直す。`Bun.serve()` に `idleTimeout: 0` を渡す（[shift-desk](shift-desk/README.md)・[family-ledger](family-ledger/README.md) の「Bun と Deno」）。
- **`@hono/node-server` は、本体を受け取っている途中に返した答えを届けないことがある**（`bodyLimit()` の 413、本体を読む前の 401）。family-ledger は残りを読み捨ててから答える形で避けている（下の node-server#435）。
- **Hono には、JSON のデータブロックを安全に書く道具が無い。** サーバーの値をページに渡す wcstack の形（JSON の `<script>` を volume が繋ぐ。islands.md）には、Django の `json_script` に当たるものが要る。Hono の `html` ヘルパーと JSX は `"` を `&quot;` にして JSON を壊し、`raw()` では値の中の `</script>` でブロックが終わる。[hono-wcstack](hono-wcstack/README.md) の seed の関数が書き、描画ではリクエストごとの seed をテンプレートの前に書く。描いたページのキャッシュは、URL と seed の組ごとにしないと、前の人の値のページを次の人に渡す。
- **Hono 5.0.0-rc.1 から 5.0.1 で変える必要があったのは `app.onError` の形だけ**で、それを知らせたのは型検査だけだった（[ssr-news](ssr-news/README.md) の「5.0.0-rc.1 から 5.0.1 へ」）。

## 外に出したもの

| 件 | 何 | 状態（2026-12-12） | 再現 |
|---|---|---|---|
| [wcstack/wcstack#849](https://github.com/wcstack/wcstack/pull/849) | 原本 4 つ（shift-desk・family-ledger・homeroom・router-auth）のログインが、表に無い名前や継承されたキーで通る | main に入った（2026-12-12）。本体 spec に 1 件ずつ足され、Hono 版はそのまま通る | — |
| [wcstack/wcstack#850](https://github.com/wcstack/wcstack/issues/850) → [#851](https://github.com/wcstack/wcstack/pull/851) | `@wcstack/server` が Bun と Deno で Node と違う 3 点 | 修正が main に入った（2026-12-12）。npm にはまだ出ていない（4.34.0 のまま） | [upstream/wcstack-server-runtimes](upstream/wcstack-server-runtimes/README.md) |
| [wcstack/wcstack#852](https://github.com/wcstack/wcstack/issues/852) → [#853](https://github.com/wcstack/wcstack/pull/853) | `@wcstack/server` が workerd で動かない 2 点 | 修正が main に入った（2026-12-12）。npm にはまだ出ていない | [upstream/wcstack-server-runtimes/workerd](upstream/wcstack-server-runtimes/README.md)、[runtimes/workers-probe](runtimes/workers-probe/README.md) |
| [wcstack/wcstack#876](https://github.com/wcstack/wcstack/issues/876) → [#898](https://github.com/wcstack/wcstack/pull/898) | 描画のたびに state のモジュールとリクエストのデータが残る（Issue は happy-dom の研究から。直しを Node・Bun・Deno・workerd で確かめた） | 修正が main に入った（2026-12-17）。npm にはまだ出ていない | Issue のコメントと #898 |
| [honojs/node-server#435](https://github.com/honojs/node-server/issues/435)（修正の PR は [#436](https://github.com/honojs/node-server/pull/436)、別の方） | アップロードの途中で返した答えが届かない | どちらも open。#436 のビルドで直ることは確かめた | [upstream/node-server-drain](upstream/node-server-drain/README.md) |
| [capricorn86/happy-dom#2657](https://github.com/capricorn86/happy-dom/issues/2657) | workerd で `new Window()` が失敗する | open | [upstream/happy-dom-workerd](upstream/happy-dom-workerd/README.md) |

## 修正が出たら外すもの

2026-12-29 に、node-server#436 の行のほかは外した（上の「5.3.0 での続き」）。下は、待っていた間の記録。

回避策は、直る版が npm に出るまで残してある。出たら外して、下の「動かす」で確かめる。

| 待っているもの | 外すもの |
|---|---|
| #851 の入った `@wcstack/server` | [hono-wcstack](hono-wcstack/README.md) の、Bun での state の写し（`copyStateModulesOnBun`）と、相対 URL の解決。#898 も入った版では、写しは無駄にもなる: server は `.js` の state をファイルごとに 1 度だけコンパイルするのに、写しは描画のたびに別のファイルなので、毎回コンパイルし直す |
| #853 の入った `@wcstack/server`（4.35 の見込み） | ssr-news の wrangler の設定 2 つにある `vm` の alias、[hono-wcstack/workerd-vm.js](hono-wcstack/workerd-vm.js)、そのビルドを確かめるための [ssr-news/wrangler.pr852.jsonc](ssr-news/wrangler.pr852.jsonc) と [upstream の wrangler.pr.jsonc](upstream/wcstack-server-runtimes/workerd/wrangler.pr.jsonc) |
| node-server#436 の入った `@hono/node-server` | family-ledger の読み捨てのミドルウェア（`DRAIN`）。[uploads.spec.ts](family-ledger/e2e/uploads.spec.ts) の「記録」2 件も見直す |
| #868 の入った `@wcstack/state`（4.35 の見込み） | 外すものは無い。shift-desk の本体 spec で落ちている 1 件が通るはず |

上の 2 行（#851、#853）は、リリースの前に、外した形を確かめてある（2026-12-12）。main（`f10f3c4f0`）の src から `packages/state`・`router`・`server` をビルドし、それで描く本体 spec（13 件）を ssr-news の 12 通り（4 ランタイム × 3 設定）で走らせた:

| 描画に使うビルド | 外したもの | 本体 spec |
|---|---|---|
| main | 無し | 12 通りとも通る。ほかの 2 つのアプリも「結果」の表と同じ |
| main | #851 の行の 2 つ | 12 通りとも通る |
| main に #853 を合わせたもの（コンフリクト無しで合わさる） | #851 の行の 2 つと、`wrangler.local.jsonc` の `vm` の alias | 12 通りとも通る |
| 4.34.0（コミットされている dist。npm と同じ） | 同じ | 落ちる。既定の設定の Bun で 2 件（state の共有）、`LOOPBACK=1` の Bun と Deno で 12 件ずつ、workerd で 13 件 |

#898 で server が state を読む仕組みが変わったので、回避策を付けたままの形も確かめた（2026-12-17）。main（`a2b080078`）の src からビルドした state と server で、ssr-news の既定の設定が 4 ランタイムとも 18 件、shift-desk が 3 ランタイムとも 27 件通る。

リリースまで外せないのは、npm の版で描く道があるから。[prod.spec.ts](ssr-news/e2e/prod.spec.ts)（`--prod`）は `WCS_LOCAL` 無しで走るので、外した形では、main のビルドがあっても `LOOPBACK=1` の Bun・Deno・workerd で落ちた。4.35 が出たら、このブランチに main を取り込み（`WCS_LOCAL=1` が読む `packages/*/dist` は、リリースで作り直される）、ssr-news の `@wcstack/*` をその版に上げて上の表のものを消し、「動かす」の 18 通りを走らせる。

## 動かす

Node 22.18 以降（`.ts` をそのまま実行する。ビルドは無い）。アプリは 1 つずつ自分の `node_modules` を持つ:

```bash
cd docs/spikes/hono/ssr-news        # shift-desk、family-ledger も同じ
npm ci
node server.ts                      # http://localhost:3000
npm run typecheck
```

e2e には、ほかに次が要る:

```bash
npx playwright install chromium                    # アプリのフォルダで、最初に 1 回
( cd ../runtimes && npm ci )                       # Bun・Deno・wrangler。RUNTIME=bun|deno|workers のときだけ
( cd ../../../../packages/server && npm ci --omit=dev )   # ssr-news だけ。本体 spec は WCS_LOCAL=1 で、リポジトリのビルドで描画する
( cd ../../../../examples/shift-desk && npm ci )   # shift-desk の TARGET=original だけ（原本は ws を使う）
```

```bash
npm run test:e2e                    # このアプリを Node で。本体 spec + 独自 spec
RUNTIME=bun npm run test:e2e        # Bun で。deno、workers（ssr-news だけ）も同じ
node ../runtimes/matrix.mjs         # 3 つのアプリ × ランタイム × 設定の 18 通りを順に（5 分ほど）
```

同じアプリの e2e を同時に 2 つ走らせない（ポートと `e2e/.generated` がぶつかる）。アプリごとの切り替えと、原本のサーバーに独自 spec を当てる `TARGET=original` は、各 README の「テスト」にある。
