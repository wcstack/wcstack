# family-ledger（Hono 版）

wcstack の継ぎ目アプリ [`examples/family-ledger`](../../../../examples/family-ledger/)（`node:http` のサーバー）を、Node 上の Hono v5 に移したもの。二人で使う家計簿。ページ（`public/` の `index.html`・`state.js`・`lib.js`・`app.css`）は原本のコピーで、1 バイトも変えていない。変えたのはサーバーだけ。

見るところは二つ: `<wcs-upload>` と Hono の `parseBody()`・`bodyLimit()`、`<wcs-sse auto-reconnect>` と `streamSSE()`。

2026-12-29 に Hono 5.0.6・wcstack 5.3.0 で走らせ直した（[../README.md](../README.md) の「5.3.0 での続き」）。以下はそれまでの記録。

対象の版: Hono 5.0.1、`@hono/node-server` 2.1.11、wcstack 4.34.0。（5.0.0-rc.1 で書いた。5.0.1 へは、コードを変えずに上がった — 2026-12-11）

## 動かす

```bash
npm install
node server.ts            # http://localhost:3000（PORT=… で変更）
```

利用者は `mom@example.com`（母）と `dad@example.com`（父）、パスワードは `pass`。Node 22.18 以降が `.ts` をそのまま実行する（ビルド無し）。型の検査は `npm run typecheck`。

`WCS_LOCAL=1 node server.ts` は、ページの `esm.run` の 1 行をこのリポジトリのビルド（`packages/*/dist`）に書き換えて配る。

同じアプリが Bun と Deno でも動く（`bun run server.bun.ts`、`deno run -A server.deno.ts`。下の「Bun と Deno」）。e2e は `RUNTIME=bun npm run test:e2e`（または `RUNTIME=deno`）で、実行ファイルの探し方は [../runtimes/command.mjs](../runtimes/command.mjs)。答える前の読み捨ては Node だけ既定で有効で、`DRAIN=1` / `DRAIN=0` で切り替える。

API は [api.ts](api.ts) の先頭、テスト用のフック（`/__reset` など）は [app.ts](app.ts) の先頭にある。

## ファイル

| ファイル | 中身 |
|---|---|
| [app.ts](app.ts) | Hono アプリの組み立て、テスト用のフック、答える前の読み捨て、起動（ランタイムに依存しない） |
| [runtime.ts](runtime.ts) | ランタイムごとに違うもの: 起動、静的ファイル、読み捨ての既定（Node だけ有効。`DRAIN=0\|1` で切り替え） |
| [runtime.node.ts](runtime.node.ts) / [runtime.bun.ts](runtime.bun.ts) / [runtime.deno.ts](runtime.deno.ts) | その実装（`@hono/node-server`、`@hono/bun`、`@hono/deno`） |
| [server.ts](server.ts) / [server.bun.ts](server.bun.ts) / [server.deno.ts](server.deno.ts) | 入口（Node / Bun / Deno） |
| [api.ts](api.ts) | JSON API、領収書のアップロード、イベントストリーム（`/api`） |
| [ledger.ts](ledger.ts) | 家計簿そのもの — 記録、予算、領収書、セッション、イベントの記録（Hono を知らない） |
| `public/` | 原本のコピー |

## 原本との対応

| 原本（`node:http`） | Hono 版 |
|---|---|
| 手書きの `parseMultipart()`（境界を探して `Buffer` を切る） | `c.req.parseBody({ all: true })` — 部品は `File`（`.type` `.size` `.bytes()`） |
| `readBody(req, 12 MB)`（超えた分を捨てながら最後まで読む） | `bodyLimit({ maxSize, onError })` と、答える前の読み捨て（下記） |
| `res.writeHead(200, { "Content-Type": "text/event-stream" })` と `res.write()` | `streamSSE()` と `stream.writeSSE({ id, event, data })` |
| ハートビート `res.write(": hb\n\n")` | `stream.write(": hb\n\n")`（`writeSSE()` はコメントを書けない） |
| `req.on("close")` | `stream.onAbort()` |
| パスの正規表現と `if` の列 | `app.get` / `post` / `put` / `delete`、パスの `:id{[0-9]+}`、認証と `month` のミドルウェア |

## 分かったこと

### 本体が届く前に返した答えは、ブラウザに届かないことがある

アップロードには、本体を読む前に決まる答えがある — 401（トークン切れ）、404、413（大きすぎる）、502。`@hono/node-server` 2.1.11 は、そういう答えのあと本体の残りを最長 500 ms だけ読み、届ききらなければ接続を閉じる。まだ送信中のブラウザ（Chromium）はそれを通信エラー（status 0）として受け取り、送った状態コードは読めない。しかも同じ POST をもう一度送る。

`bodyLimit()` を使うとさらに悪く、速い回線でも読めない。`bodyLimit()` は本体の有無を `c.req.raw.body` で確かめる。触れただけで node-server は `Readable.toWeb(incoming)` を作り、そのアダプターは、誰も読まないキュー（64 KiB）が一杯なので、読み捨てが `resume()` するたびに `incoming` を `pause()` し直す。読み捨ては約 256 KiB で止まり、接続は 500 ms 後に閉じられる。同期のハンドラーなら応答の `finish` が先に来て Node の `req._dump()` が本体を引き取るので起きない（`pause()` / `resume()` の呼び出しを記録して確かめた）。

接続が約 500 ms で切られるのは Windows でも Linux でも同じ。そのあと答えが読めないのは Windows で、Linux では送信に失敗したあとでも答えが読めた（OS がリセットで受信済みのデータを捨てるかどうかの違い）。原因と修正案は上流に報告した: [honojs/node-server#435](https://github.com/honojs/node-server/issues/435)（再現と調査の道具は [upstream/node-server-drain/](../upstream/node-server-drain/README.md)）。

Chromium から見た結果:

| サーバー | 速い回線で 13 MB | 上り 2 MB/s で 4 MB |
|---|---|---|
| `bodyLimit()` だけ | **読めない**（通信エラー、POST が 2 回届く） | **読めない** |
| 本体に触れずに返す（401 など） | 読める ※ | **読めない**（通信エラー、POST が 2 回届く） |
| 答える前に本体を読み捨てる（このアプリ） | 読める | 読める（送信が終わってから） |
| `serve({ autoCleanupIncoming: false })` + 本体に触れない | 読める ※ | 読める |
| 原本（`node:http`） | 読める | 読める |

※ は調査のときに一度計っただけ。ほかは [e2e/uploads.spec.ts](e2e/uploads.spec.ts) が固定している（サーバーの形は [e2e/early-answer.ts](e2e/early-answer.ts)）。Hono 5.0.1 でも同じ結果だった（2026-12-11）: rc.1 からの `bodyLimit()` の変更は chunked の本体の持ち方だけで、本体の有無を `c.req.raw.body` で確かめるところも、上限で読むのをやめるところも変わっていない。

Node のクライアントから見ると、`bodyLimit()` が断った keep-alive 接続は 500 ms 後に閉じられ、その間に同じ接続へ送った次のリクエストには答えが無い（`ECONNRESET`。Windows。Linux では次のリクエストは別の接続で通った）。

このアプリの対処は、[app.ts](app.ts) の最初のミドルウェア 1 つ:

```ts
app.use(async (c, next) => {
  await next();
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.req.raw.bodyUsed) return;
  if (Number(c.req.header("content-length")) > DRAIN_MAX) return;
  const body = c.req.raw.body;
  if (body && !body.locked) await body.pipeTo(new WritableStream()).catch(() => {});
});
```

答えは本体が届ききるまで待つ。原本も本体を最後まで読んでから答えるので、ブラウザから見た時間は同じ。これを外すと、遅い回線でトークンが切れたときにページはログインへ送らず「領収書を保存できませんでした（Network error）」と出す（外して確かめた）。

残る穴: `Content-Length` の無い本体（chunked）が 12 MB を超えたとき。`bodyLimit()` は上限で読むのをやめ、リーダーを握ったままなので、残りを読み捨てられない。`Connection: close` の接続では 413 が届く前にリセットされることがあった（400 回中 4 回）。ブラウザのアップロード（`<wcs-upload>` を含む）は `Content-Length` を付けるので当たらない。

### そのほか

- **`<wcs-upload>` は複数のファイルを同じ欄の名前で送る**（`formData.append(fieldName, file)` の繰り返し）。`parseBody()` はその最後の一つだけを返す。全部受けるには `parseBody({ all: true })`（配列になる）。
- **`parseBody()` は、multipart でない本体には `{}` を返し、壊れた multipart には例外を投げる。** 文字の欄は `string`、ファイルは `File` で来るので、`instanceof File` で見分ける。
- **`<wcs-upload-header>` で付けた `Authorization` はそのまま届く。** アップロードは XHR なのでヘッダーを付けられ、API と同じ認証のミドルウェアを通せる。EventSource は付けられないので、ストリームだけトークンをクエリで受ける。
- **原本のログインは、継承されたキーで通っていた。** 移植した時点の原本は `{ "email": "constructor" }` を利用者 `"Object"`、`"__proto__"` を利用者 `{}` としてログインさせた（継承されたキーが見つかり、どちらも `password` を持たないので、パスワード無しと一致する）。移植も最初は同じだったので、表が自分で持つアドレスだけを受け付けるように直した。原本は [wcstack/wcstack#849](https://github.com/wcstack/wcstack/pull/849) で直り（2026-12-12 に main へ）、本体 spec に「ログインは登録されたメールアドレスとそのパスワードの組でだけ通る…」が足された。Hono 版は、コードを変えずにその 1 件を通る。
- **SSE は shift-desk と同じ**（[../shift-desk/README.md](../shift-desk/README.md)）: `streamSSE()` は `onAbort` を待たないと閉じる、`retry:` だけのフレームとコメントは生で書く。

## 原本と違う挙動

- **`secureHeaders()` の既定のヘッダーが全応答に付く。**
- **本体のあるリクエストへの早い答え（401 など）は、本体が届ききってから返る。** 原本はすぐ返し、残りは Node が読む。ブラウザはどちらも送信が終わってから読む。
- **chunked の本体が 12 MB を超えると、上限に達したところで 413 を返す**（原本は最後まで読んでから）。上の「残る穴」。
- **SSE のフレームの欄の順序が違う**（`writeSSE()` は `event:` `data:` `id:` の順）。EventSource には違いが無い。

## Bun と Deno

同じ [app.ts](app.ts) が Bun 1.4.5 と Deno 2.9.6 でも動く（Windows 11、Hono 5.0.1、2026-12-12）。

| | Node | Bun | Deno |
|---|---|---|---|
| 本体 spec（16 件） | 16 | 15（下の 1 件） | 16 |
| 独自のアップロードの確認（7 件） | 7 | 7 | 7 |
| 独自の、静かなストリームの確認（1 件） | 1 | 1 | 1 |
| `@hono/node-server` の記録（2 件） | 2 | 対象外 | 対象外 |

- **答える前の読み捨ては、Bun と Deno では要らない。** 読み捨て無し（既定）で、アップロードの 7 件（遅い回線でのトークン切れ、ブラウザから送った 13 MB を含む）が通る。早い答えが届かないのは `@hono/node-server` だけの問題だった（[upstream/node-server-drain](../upstream/node-server-drain/README.md)）。
- **Bun は、何も流れない接続を 10 秒で切る。** `Bun.serve()` の `idleTimeout` の既定が 10 秒で（実測では、最後の書き込みから 9〜12 秒）、イベントストリームは最初のハートビート（15 秒）の前に切られていた。ページを開いて眺めているだけで、12 秒ごとに「リアルタイム更新が切れました。再接続しています…」が 3 秒出て繋ぎ直し、そのたびに Chromium が `ERR_INCOMPLETE_CHUNKED_ENCODING` を記録する。Bun も標準エラーに一度 ``Bun.serve() timed out a request after 10 seconds. Pass `idleTimeout` to configure.`` と書く。Node と Deno は静かな応答を切らない。[runtime.bun.ts](runtime.bun.ts) で `idleTimeout: 0`（切らない）にして、Bun でもストリームは開いたままになり、ハートビートが 15 秒ごとに届く（2026-12-11）。
  - 本体 spec はこれを見ていない。「遅いサーバーと失敗するサーバー…」だけが、機械が混んで最後のページを 9 秒より長く開いていたときに、コンソールのその 1 行で落ちた（直す前、スイートを 8 回走らせて 5 回。その 1 件だけなら 24 回とも通る）。独自の「静かなイベントストリームは、最初のハートビート…」が固定している（直す前の Bun では、12 秒で切られて落ちる）。
  - 切る上限を残したいサーバーは、ストリームのリクエストだけ `server.timeout(request, 0)` で外せる（server は `fetch` の第 2 引数。素の `Bun.serve()` で確かめた）。`idleTimeout` は 255 秒まで。
- **Bun で落ちる 1 件は、SSE を切ったときのブラウザの記録。** 本体 spec の「サーバーが再起動しても、ライブの更新はひとりでに戻り…」は、切られたストリームについてのコンソールの行として、Node の切り方で出る `ERR_INCOMPLETE_CHUNKED_ENCODING` だけを許す。Bun では同じ切り方で接続のリセット（`ERR_CONNECTION_RESET`）になる（Deno は Node と同じ）。EventSource の動きは同じで、繋ぎ直しと追いつきは通っている。本体 spec の判定は変えていない。

## テスト

```bash
npm run test:e2e                                                      # 本体 spec 16 件 + 独自 10 件
TARGET=original npx playwright test -c e2e/playwright.config.ts uploads   # 独自のうち 8 件を原本に対して
```

[e2e/run.mjs](e2e/run.mjs) は、wcstack 本体の spec（[`e2e/tests/family-ledger.spec.ts`](../../../../e2e/tests/family-ledger.spec.ts)、16 件）を毎回リポジトリから読み、起動するサーバーだけをこのアプリに差し替えて走らせる。`WCSTACK=<wcstack の checkout>` を付けると、そちらの spec を読む（別のブランチの spec を当てるとき）。Playwright の Chromium（`npx playwright install chromium`）が要る。

[e2e/uploads.spec.ts](e2e/uploads.spec.ts) は本体 spec が届かないところを見る独自の 10 件。アップロードの端が 9 件、何も流れないあいだのストリームが 1 件。

- 8 件は原本でも通る: 12 MB を超える本体と同じ接続の次のリクエスト、chunked、ファイルでないもの、同じ欄の二つのファイル、アップロードがストリームに出すイベント、ブラウザからの 13 MB、遅い回線でのトークン切れ（実際のページで）、最初のハートビート（15 秒後）まで何も流れないストリーム（15 秒かかる）。
- 2 件は `@hono/node-server` 自身の動きの記録（上の表）で、Hono 版だけで走る。node-server が動きを変えると落ちるので、そのときは [app.ts](app.ts) の読み捨てが要るかを見直す。
