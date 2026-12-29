# shift-desk（Hono 版）

wcstack の継ぎ目アプリ [`examples/shift-desk`](../../../../examples/shift-desk/)（`node:http` + `ws` のサーバー）を、Node 上の Hono v5 に移したもの。サポート窓口のオペレーター画面で、シフトの間じゅう開いたままになる。ページ（`public/` の `index.html`・`state.js`・`app.css`）は原本のコピーで、1 バイトも変えていない。変えたのはサーバーだけ。

見るところは二つ: `<wcs-sse>` と Hono の `streamSSE()`、`<wcs-ws>` と Node アダプターの `upgradeWebSocket()`。

2026-12-29 に Hono 5.0.6・wcstack 5.3.0 で走らせ直した（[../README.md](../README.md) の「5.3.0 での続き」）。以下はそれまでの記録。

対象の版: Hono 5.0.1、`@hono/node-server` 2.1.11、`ws` 8.23、wcstack 4.34.0。（5.0.0-rc.1 で書いた。5.0.1 へは、コードを変えずに上がった — 2026-12-11）

## 動かす

```bash
npm install
node server.ts            # http://localhost:3000（PORT=… で変更）
```

利用者は `ana`・`ben`・`carl`、パスワードは `pw`。Node 22.18 以降が `.ts` をそのまま実行する（ビルド無し）。型の検査は `npm run typecheck`。

`WCS_LOCAL=1 node server.ts` は、ページの `esm.run` の 1 行をこのリポジトリのビルド（`packages/*/dist`）に書き換えて配る。

同じアプリが Bun と Deno でも動く（`bun run server.bun.ts`、`deno run -A server.deno.ts`。下の「Bun と Deno」）。e2e は `RUNTIME=bun npm run test:e2e`（または `RUNTIME=deno`）で、実行ファイルの探し方は [../runtimes/command.mjs](../runtimes/command.mjs)。

切り替え（環境変数 `TICK_MS` `PING_MS` `TOKEN_TTL` `START_AT`）は原本と同じ。一覧は [app.ts](app.ts) の先頭、API は [api.ts](api.ts) の先頭、テスト用のフック（`/api/test/*`）は [hooks.ts](hooks.ts) の先頭にある。

## ファイル

| ファイル | 中身 |
|---|---|
| [app.ts](app.ts) | Hono アプリの組み立て、チャットの WebSocket、起動（ランタイムに依存しない） |
| [runtime.ts](runtime.ts) | ランタイムごとに違うもの: 起動、WebSocket のアップグレード、静的ファイル、チャットを落ちたように切ること |
| [runtime.node.ts](runtime.node.ts) / [runtime.bun.ts](runtime.bun.ts) / [runtime.deno.ts](runtime.deno.ts) | その実装（`@hono/node-server` + `ws`、`@hono/bun`、`@hono/deno`） |
| [server.ts](server.ts) / [server.bun.ts](server.bun.ts) / [server.deno.ts](server.deno.ts) | 入口（Node / Bun / Deno） |
| [api.ts](api.ts) | JSON API とイベントストリーム（`/api`） |
| [live.ts](live.ts) | 開いている接続（ストリームとチャット）と、その落とし方 |
| [desk.ts](desk.ts) | 窓口そのもの — サーバーの時計、チケット、トークン、イベントの記録（Hono を知らない） |
| [hooks.ts](hooks.ts) | テスト用のフック |
| `public/` | 原本のコピー |

## 原本との対応

| 原本（`node:http` + `ws`） | Hono 版 |
|---|---|
| `res.writeHead(200, { "Content-Type": "text/event-stream" })` と `res.write()` | `streamSSE(c, async (stream) => …)` と `stream.writeSSE({ id, event, data })` |
| `req.on("close")` で接続を外す | `stream.onAbort()` |
| `server.on("upgrade")` で経路とトークンを調べて `wss.handleUpgrade()` | `app.get("/ws/chat", 検査のミドルウェア, upgradeWebSocket(…))`、`serve({ websocket: { server: new WebSocketServer({ noServer: true }) } })` |
| ハンドシェイクを断る `socket.write("HTTP/1.1 401 …")` | ミドルウェアが返す普通の `Response`（`c.body(null, 401)`） |
| `res.destroy()` / `ws.terminate()`（落ちた接続のまね） | `c.env.outgoing.destroy()` / `ws.raw.terminate()` |
| `readBody()` + `JSON.parse` | `c.req.json()` |
| 静的ファイルの `readFile` | `serveStatic` |

## 分かったこと

- **`streamSSE()` はコールバックが返るとストリームを閉じる。** 開いたままにするには `await new Promise((gone) => stream.onAbort(gone))` で待つ。
- **`writeSSE()` は必ず `data:` 行を書く。** `retry:` だけのフレームやコメント（ハートビート）は `stream.write("retry: 3000\n\n")` のように生で書く。空の `data:` でもブラウザはイベントを発火する。
- **`writeSSE()` を `await` しなくても順序は保たれる。** 2000 件を一度に流して確かめた（[e2e/outages.spec.ts](e2e/outages.spec.ts)）。一方、記録からの再送と購読者への登録の間に `await` を挟むと、その隙のイベントを落とす。
- **WebSocket のハンドシェイクは普通のリクエストとして `app.fetch` を通る。** `upgradeWebSocket()` の前のミドルウェアが `Response` を返せば、その状態コードでハンドシェイクが断られる。認証もパラメーターの検査も HTTP と同じ書き方でよい。
- **EventSource と WebSocket は `Authorization` ヘッダーを付けられない。** トークンはクエリで来るので、Hono の `bearerAuth()` は使えず、ミドルウェアを書く。
- **`validator("json")` は `Content-Type` が JSON でないと本体を読まない。** 本体 spec は `Content-Type` を付けずに JSON を POST する箇所があり、最初は 12 件中 1 件が落ちた。`c.req.json()` は `Content-Type` に関係なく読む。
- **原本のログインは、表に無い名前でも通っていた。** 移植した時点の原本は、表に無い名前でパスワードが無いとき（`{}`、`{ "user": "mallory" }`）にトークンを出した（`USERS[b.user] !== b.password` が `undefined !== undefined` になる）。Hono 版は利用者名とパスワードの両方を確かめ、401 を返す。原本は [wcstack/wcstack#849](https://github.com/wcstack/wcstack/pull/849) で直り（2026-12-12 に main へ。family-ledger・homeroom・router-auth の原本にも、`constructor` のような継承されたキーで通る同じ種類の穴があった）、本体 spec に「ログインは表にある利用者とそのパスワードの組でだけ通る…」が足された。Hono 版は、コードを変えずにその 1 件を通る。
- **落ちたように切る公開の手段が Hono に無い。** SSE の `stream.close()` も `stream.abort()` も、クライアントからは正常な終わりに見える。応答を失敗させるには、ストリームの `writer`（TypeScript では private）を `abort()` して本体のストリームを失敗させる。これはランタイムに依存しない（Node では `c.env.outgoing.destroy()` と同じく `UND_ERR_SOCKET` になる）。WebSocket はランタイムの生のソケットに降りる: Node は `ws` の `terminate()`、Bun は `ServerWebSocket` の `terminate()`（どちらもクライアントには 1006、`wasClean: false`）。Deno のサーバー側のソケットは Web の `WebSocket` で、close フレーム無しに終える API が無いので 4000 で閉じる（下の「Bun と Deno」）。

## 原本と違う挙動

- **`secureHeaders()` の既定のヘッダーが全応答に付く。** bfcache からの復帰を含め、本体 spec はそのまま通る。
- **SSE のフレームの欄の順序が違う**（`writeSSE()` は `event:` `data:` `id:` の順）。EventSource には違いが無い。

## 原本のページの直し（2026-12-17）

main が原本のページの不具合を 5 つ直した（[wcstack/wcstack#899](https://github.com/wcstack/wcstack/pull/899) の `4920db0e5`）: 開き直すたびに戻っていた待ち時間、ログアウトのあとに届いた 401 で止まる更新、読み込み中に届いた発言の取りこぼし、前の人のトークンが次の人のセッションに入ること、前の人の下書きと送信待ちが次の人のものになること。ここの `public/` は原本のコピーなので、`index.html` と `state.js` を写し直した。原本の `server.js` は変わっておらず、Hono 版のサーバーも変えていない。

本体 spec にはその 8 件が足された。写し直す前のページでは、Hono 版（Node）で 8 件とも落ちる。

## Bun と Deno

同じ [app.ts](app.ts) が Bun 1.4.5 と Deno 2.9.6 でも動き、本体 spec 13 件 + 独自 5 件が Node・Bun・Deno のどれでも通る（Windows 11、Hono 5.0.1、2026-12-12。2026-12-13 に main を取り込んで本体 spec が 14 件になり、足された 1 件は 4.34.0 の dist では落ちる — 下の「本体 spec の 2 件と、4.34.0 の Attr ノード」。2026-12-17 の取り込みで 22 件になり、足された 8 件は 3 つのどれでも通る）。違ったところ:

- **Bun は、何も流れない接続を 10 秒で切る。** `Bun.serve()` の `idleTimeout` の既定が 10 秒で（実測では、最後の書き込みから 9〜12 秒）、イベントストリームは静かになるたびに切られていた。このストリームにはハートビートが無く、窓口がチケットを作るのは 20 秒ごとなので、ページを開いて眺めているだけで、イベントのたびにその約 10 秒後に切れて開き直す（40 秒で 3 回開いた。最初は「Reconnecting…」が 3 秒出た）。Chromium はそのたびに `ERR_INCOMPLETE_CHUNKED_ENCODING` を記録し、Bun も標準エラーに一度 ``Bun.serve() timed out a request after 10 seconds. Pass `idleTimeout` to configure.`` と書く。Node と Deno は静かな応答を切らない。[runtime.bun.ts](runtime.bun.ts) で `idleTimeout: 0`（切らない）にして、Bun でも開いたままになった（2026-12-11。3 つのどれでも、80 秒何も流れないあいだ開いていた）。
  - 本体 spec はこれを見ていない（直す前も、当時の 12 件は全部通っていた）。独自の「静かなストリーム: 15 秒何も流れなくても…」で固定した（直す前の Bun では、12 秒で切られて落ちる）。
  - チャット（WebSocket）にはこの上限はかからない。直す前の Bun で、何も言わないチャットは 150 秒後も開いていた（Bun が 104 秒で自分から ping を送る。アプリの ping は 20 秒ごと）。
  - 切る上限を残したいサーバーは、ストリームのリクエストだけ `server.timeout(request, 0)` で外せる（server は `fetch` の第 2 引数。素の `Bun.serve()` で確かめた）。`idleTimeout` は 255 秒まで。
- **断ったハンドシェイクの接続。** Node のアダプターは断る応答（401 / 404 / 502）に `Connection: close` を付けて接続を閉じる。Bun と Deno は普通の応答として接続を残す。独自 spec の `ws` クライアントは断られた接続を閉じていなかったので、Bun ではテストの終わりにサーバーを止めたとき、残った接続のリセットが「捕まえられていない例外」になって落ちた。`ws` は `unexpected-response` を受けた側に接続の始末を任せるので、クライアントで `req.destroy()` するよう直した。
- **101 応答のヘッダー。** Node と Deno の 101 には `secureHeaders()` のヘッダーが付くが、Bun の 101 には付かない（Upgrade・Connection・Sec-WebSocket-Accept・Date だけ）。
- **SSE を落ちたように切ったときの、ブラウザの記録。** writer で本体のストリームを失敗させると、Chromium は Node と Deno では `ERR_INCOMPLETE_CHUNKED_ENCODING`、Bun では `ERR_CONNECTION_RESET` と記録する。EventSource の動き（エラーのあと繋ぎ直す）は同じ。独自 spec はどちらも許す。
- **Deno の WebSocket は 4000 で閉じる。** close フレーム無しで終える API が無い。`close()` は 1006 でも受け付け、そのとき Chromium は落ちたときと同じく 1006・`wasClean: false` と報告するが、1006 は close フレームに載せてはいけないコードなので使わない。`<wcs-ws>` は 1000 以外なら繋ぎ直すので、落ちる・再起動の確認は 4000 で通る。

## テスト

```bash
npm run test:e2e                                                      # 本体 spec 22 件 + 独自 5 件
TARGET=original npx playwright test -c e2e/playwright.config.ts outages   # 独自 5 件を原本に対して
```

[e2e/run.mjs](e2e/run.mjs) は、wcstack 本体の spec（[`e2e/tests/shift-desk.spec.ts`](../../../../e2e/tests/shift-desk.spec.ts)、22 件）を毎回リポジトリから読み、起動するサーバーだけをこのアプリに差し替えて走らせる。`WCSTACK=<wcstack の checkout>` を付けると、そちらの spec を読む（別のブランチの spec を当てるとき）。Playwright の Chromium（`npx playwright install chromium`）が要る。

[e2e/outages.spec.ts](e2e/outages.spec.ts) は本体 spec が届かないところを見る独自の 5 件: サーバーが接続を落とす、502 がしばらく続く、2000 件を一度に流す、15 秒何も流れないストリーム（15 秒かかる）、チャットのハンドシェイクが断られる。`TARGET=original` で同じ 5 件を原本に対して走らせる（先に、リポジトリの `examples/shift-desk` で `npm ci`）。両方で通ることは、ページやブラウザの動きであって Hono の動きではない、という確認になる。

### 本体 spec の 2 件と、4.34.0 の Attr ノード

原因は wcstack 本体で見つかった（[wcstack/wcstack#868](https://github.com/wcstack/wcstack/pull/868)、2026-12-12 に main へ）。`@wcstack/state` 4.30.0〜4.34.0 の診断は、ページの準備の 5 秒後に 1 度だけ要素を見て回る。そこで `el.attributes` を反復するので、ブラウザが属性ごとに Attr ノードを作り、要素が生きている間持ち続ける（このページで +226）。「チケットを 100 回開いても DOM ノードは増えず…」は、この点検が 2 回の計測の間に来たときだけそれを数えて落ちた。機械が混むほど、そうなりやすい。#868 は点検を属性の名前で読むように直し、本体 spec に、時計を止めて点検を必ず計測の間に置く「ページの準備から 5 秒後の点検は DOM ノードを残さない」を足した。

main を取り込んだあと（2026-12-13）、足された 1 件は Node・Bun・Deno のどれでも落ちる（+224）。研究が描画とクライアントに使う dist はコミットされている 4.34.0 で、直しは src にしか無いため。main の src からビルドした state では、Hono 版でも通った（Node）。4.35 が出たら通る。原本のサーバーでも同じで、Hono にもランタイムにも関係がない。（2026-12-17: main の `a2b080078` の src からビルドした state では、Node・Bun・Deno のどれでも通った。）

以下は、原因が分かる前の記録（2026-12-11）。

本体 spec の「チケットを 100 回開いても DOM ノードは増えず…」は、ほかのテストと並んで走ると落ちることがある。100 往復のあとの DOM ノードの増え方（60 未満のはず）が +157 や +211 になる。Hono にも、ランタイムにも関係がない（2026-12-11、Hono 5.0.1。原本は wcstack の同じ spec を原本のサーバーに向けたもの）:

| このテストだけを走らせる | 通った回数 |
|---|---|
| 1 本ずつ（`--workers=1`）、4 回 | Node 4、Bun 4、Deno 4、原本 4 |
| 12 並列で 24 回 | Node 1、Bun 0、Deno 1、原本 4 |
| 並列 6 で、原本と交互に 36 回ずつ | Hono 版（Node）2、原本 0 |

スイート全体（24 スレッドの機械で 12 並列）でも落ちることがあり、機械がほかの作業で混んでいたときは、どのランタイムでも 8 回中 7 回落ちた。落ちたら、その 1 件だけを走らせ直す: `npm run test:e2e -- -g "100 回開いても" --workers=1`。

同じく混んでいたとき、Deno で一度だけ、bfcache のテストも落ちた（離れたページのチャットがサーバーに 10 秒残った）。そのテストだけを並列 4 で 12 回走らせると、Deno・Node・Bun・原本のどれでも全部通った。
