# @hono/node-server: アップロード中の早い答えが届かない件

`@hono/node-server` 2.1.11 で、本体を受け取っている途中に返した答え（`bodyLimit()` の 413、本体を読む前の 401）がクライアントに届かない件の、最小の再現と調査の道具。[family-ledger](../../family-ledger/README.md) の移植で見つけた。

上流に報告済み: [honojs/node-server#435](https://github.com/honojs/node-server/issues/435)（2026-12-08）。本文は [issue-body.md](issue-body.md)。Bun と Deno との比べは同じ issue に追記した（[comment-bun-deno.md](comment-bun-deno.md)）。関連: #327（報告）、#329（その修正として入った読み捨て）。

## 何が起きているか

#329 は、早い答えのあとに本体の残りを読み捨てて、クライアントが答えを読めるようにした（`drainIncoming()`）。それが次の二つの場合に効かず、答えの 500 ms 後に、まだ送信中の接続を閉じる。

1. **本体のストリームが作られていると、読み捨てが進まない。** `bodyLimit()` は `Content-Length` を見る前に `c.req.raw.body` を参照する。これでネイティブの Request が作られ、本体の包み（`ReadableStream`、既定の high-water mark は 1）がすぐ一度引かれて `Readable.toWeb(incoming)` ができる。このアダプターは自分の `data` リスナーを付け、キュー（64 KiB）が一杯だと `incoming.pause()` する。キューを読む人はいない。すでに読み始めているので Node の `req._dump()` も走らない。`drainIncoming()` が `resume()` しても、次の塊でアダプターがまた `pause()` するので、約 256 KiB で止まり、500 ms 後に `forceClose()` になる。同期のハンドラーなら `finish` が先に来て `_dump()` が本体を引き取るので起きない（#329 のテストの `/early-413` はこちら）。
2. **残りが 500 ms 以内に届かないと切られる。** 本体に触れていなくても同じ。`DRAIN_TIMEOUT_MS` は合計の時間で、`_dump()` が本体を捨てている間は `drainIncoming()` の `data` には何も届かないので、進んでいるかどうかも見ていない。

クライアントから見ると、どちらも送信が約 500 ms で途中で切られる。そのあと答えが読めるかは OS による（送り終えるか失敗するまで読まないクライアント = ブラウザと同じ読み方で確認）。

| | Linux（WSL2, Ubuntu 24.04） | Windows 11 |
|---|---|---|
| 送信 | 約 500 ms で失敗（`EPIPE`） | 約 500 ms で失敗（`ECONNRESET` / `ECONNABORTED`） |
| 失敗のあとで読む | 413 / 401 が読める | 読めない（リセットで捨てられる） |
| Chromium | 未確認 | `TypeError: Failed to fetch`、POST が 2 回届く |

## Bun と Deno では（2026-12-08）

同じ Hono アプリ（`server.mjs`）を、Bun 1.4.5 の `Bun.serve()` と Deno 2.9.6 の `Deno.serve()` にそのまま渡して比べた（Windows 11）。早い答えが届かないのは `@hono/node-server` だけの問題だった。

`node matrix.mjs index.mjs index.p23.mjs bun deno`（送りきってから読むクライアント。3 回とも同じ）:

| | 2.1.11 | 修正案 2+3 | Bun | Deno |
|---|---|---|---|---|
| `bodyLimit()`、13 MB、`Content-Length` | × | ○ | ○ | ○ |
| `bodyLimit()`、13 MB、chunked | × | ○ | ○ | ×（リセット） |
| 401（同期・非同期）、4 MB を 2 MB/s | × | ○ | ○ | ○ |
| 401（同期・非同期）、13 MB | ○ | ○ | ○ | ○ |
| keep-alive: 413 のあと同じ接続で次のリクエスト | × | ○ | ○ | ○ |

Deno は、途中まで読んで置き去りにされた chunked の本体（`bodyLimit()` が上限を超えたところで 413 を返す場合）だけ、接続をリセットした。ブラウザのアップロードは `Content-Length` を付けるので当たらない。

`node browser-check.mjs index.mjs bun deno`（Chromium）: Bun と Deno では、速い回線の 413 も 2 MB/s の 401 も読め、POST は 1 回だけ届く。

[sse-cut-check.mjs](sse-cut-check.mjs)（[sse-cut-server.mjs](sse-cut-server.mjs)）は、SSE をストリームの writer で切ったときに Chromium が何と記録するかを 3 つのランタイムで比べる: Node と Deno は `ERR_INCOMPLETE_CHUNKED_ENCODING`、Bun は `ERR_CONNECTION_RESET`。EventSource はどれでも、エラーのあと繋ぎ直す。

## 修正の PR #436 を確かめた（2026-12-09）

[honojs/node-server#436](https://github.com/honojs/node-server/pull/436)（外部の方による、修正案 2 + 3 の実装。`close` でも後始末し、`socket.bytesRead` が無いときは自分で数えた量を使う）の `src/listener.ts` の変更を、2.1.11 の配布物に書き写して確かめた（`node make-builds.mjs` の `index.pr436.mjs`）。

- `node matrix.mjs index.mjs index.pr436.mjs`: 8 項目すべてで、送りきったあとに答えが読める（Windows 11 で 3 回、Linux（WSL2）で 1 回）。
- `node browser-check.mjs index.mjs index.pr436.mjs`: Chromium で 413 も 2 MB/s の 401 も読め、POST は 1 回だけ届く。
- family-ledger の node-server を一時的にこの版に差し替え、答える前の読み捨てを止めて（`DRAIN=0`）、独自のアップロードの確認 7 件と本体 spec 15 件が通った。#436 が出れば、family-ledger の回避策は要らない。

## #436 の追加のコミットを確かめた（2026-12-16）

上の確認は #436 の最初のコミット（6ae1892）のもの（`index.pr436.mjs` も同じ）。2026-12-14 の CI で、64 MiB の上限（`MAX_DRAIN_BYTES`）のテストが Windows だけで落ち、5f1fbcc が足された。Node の `_dump()` が `_dumped` を立てると、本体は `drainIncoming()` の `data` に届かず、上限は 500 ms ごとの点検でしか見られない。速いクライアントは最初の点検より前に送り終える。5f1fbcc は `_dumped` を戻して、届いた分をその場で数える。

今度は配布物に書き写さず、PR のソースをビルドした（5f1fbcc のままと、main の 2.1.13 に合わせたものの 2 つ。結果は同じ）。Windows 11 は Node 22.19.0、Linux（WSL2）は Node 20.20.2・22.24.0・24.24.0・26.15.0。

- CI で落ちたテスト（書き換え前）: Windows で、6ae1892 では 5 回とも落ち、5f1fbcc では 5 回とも通る。
- `matrix.mjs` の 8 項目: すべて答えが読める（Windows で 3 回、Linux は Node ごとに 1 回）。2.1.13 では 2.1.11 と同じところが落ちる。
- `browser-check.mjs`: Chromium（Windows）で 413 も 2 MB/s の 401 も読め、POST は 1 回だけ届く。2.1.13 ではどちらも `Failed to fetch` で、POST は 2 回。
- PR のテスト一式: Windows と、Linux の Node 20・22・24 で全件通る。26.15.0 では 2 件落ちる（下の 2）。
- family-ledger を差し替えて `DRAIN=0`: 独自のアップロードの確認と本体 spec が全部通る。差し替えない 2.1.11 では 3 件落ちる。「記録」の 2 件は 2.1.11 の動きを留めたものなので、差し替えると落ちる（リリースされたら見直す）。

上限の前後は、`server.mjs` に最初の 64 KiB を送って 30 ms 待ち、残りを全速で送って確かめた（Windows で 3 回、Linux は Node ごとに 2 回。このスクリプトはここに入れていない）:

| | 2.1.13 | 6ae1892 | 5f1fbcc |
|---|---|---|---|
| 401、96 MiB | 上限を超えて通る | 上限を超えて通る（非同期の 1 回だけ 88 MiB で切れた） | 64〜72 MiB で切れる |
| `bodyLimit()` の 413、96 MiB | 1〜6 MiB で切れる（#435） | 64〜72 MiB で切れる | 64〜72 MiB で切れる |
| 401、60 MiB | 答えが読める | 答えが読める | 答えが読める |
| `bodyLimit()` の 413、60 MiB | 1〜6 MiB で切れる（#435） | 答えが読める | 答えが読める |

60 MiB で答えが読めたときは、同じ接続の次のリクエストにも答えた。

PR には結果と、気づいた 2 点を[コメント](https://github.com/honojs/node-server/pull/436#issuecomment-7750742005)した:

1. 5f1fbcc で書き換えられた上限のテストは、6ae1892 のソースでも通る（5 回とも）。送る速さを抑えたので、500 ms ごとの点検が間に合う。`_dumped` の修正が壊れても、このテストでは分からない。
2. Node 26.14.0 と 26.15.0 では、HTTP/2 のテスト 2 件（`POST /partially-consumed` と `POST /partially-consumed-and-cancelled`）が main でも落ちる。26.13.1 では通る。PR とは関係が無いが、次の CI はこれで落ちるかもしれない。

## ファイル

| ファイル | 中身 |
|---|---|
| [repro.mjs](repro.mjs) | issue に載せた最小の再現。`--serve` でブラウザから試すページも出す |
| [server.mjs](server.mjs) | 下の道具が使うアプリ。node-server の版（修正を当てた写しを含む）を選べる |
| [make-builds.mjs](make-builds.mjs) | `node_modules` の node-server に修正案 1〜3 を当てた写しを作る（`npm ci` のあとはもう一度） |
| [matrix.mjs](matrix.mjs) | 版ごとに 8 項目を確かめる（サーバーは版ごとに別のプロセス） |
| [diagnose.mjs](diagnose.mjs) | `incoming` の `pause()` / `resume()` / `_dump()` と `socket.bytesRead` を記録する |
| [browser-check.mjs](browser-check.mjs) | Chromium での見え方（`playwright-core` 1.61.1） |
| [late-reader.ps1](late-reader.ps1) / [late_reader.py](late_reader.py) | 送信に失敗したあとでも読みに行くクライアント（Windows の .NET / Linux の Python） |
| [sse-cut-server.mjs](sse-cut-server.mjs) / [sse-cut-check.mjs](sse-cut-check.mjs) | SSE を writer で切ったときの Chromium の記録を、Node・Bun・Deno で比べる |

`server.mjs`、`matrix.mjs`、`browser-check.mjs` は、版の代わりに `bun` / `deno` を受け付け、[../../runtimes](../../runtimes/README.md) に入れたランタイムで同じアプリを動かす。

## 動かす

```bash
npm install
node repro.mjs                 # 再現
node make-builds.mjs           # 修正を当てた写しを node_modules に作る
node matrix.mjs                # 修正前と修正案の比較
node diagnose.mjs              # 誰が pause しているか
node browser-check.mjs         # Chromium（Playwright のブラウザが要る）
powershell -File late-reader.ps1 -Port 3000 -Path /limited -Size 13631488   # server.mjs を立てておく
```

Git Bash から Windows のプログラムに `/limited` のような引数を渡すときは `MSYS_NO_PATHCONV=1` を付ける（付けないと `C:/Program Files/Git/limited` に書き換えられる）。

Linux では、WSL の Ubuntu に nodejs.org の Node 22.19.0 を一時的に展開して同じものを走らせた（システムには入れていない）。

## 修正案と結果

issue に差分を載せた。`node matrix.mjs` の結果（Windows。Linux でも 2.1.11・1・2・2+3 は同じ）:

| | 2.1.11 | 1 | 2 | 3 | 1+3 | 2+3 |
|---|---|---|---|---|---|---|
| `bodyLimit()`、13 MB、`Content-Length` | × | ○ | ○ | × | ○ | ○ |
| `bodyLimit()`、13 MB、chunked | × | × | ○ | × | × | ○ |
| 401（同期・非同期）、4 MB を 2 MB/s | × | × | × | ○ | ○ | ○ |
| 401（同期・非同期）、13 MB | ○ | ○ | ○ | ○ | ○ | ○ |
| 本体を全部読むハンドラー、13 MB | ○ | ○ | ○ | ○ | ○ | ○ |

- 1: 本体の包みの high-water mark を 0 にする（触れただけでは読み始めない）
- 2: `drainIncoming()` が、Node の `_dump()` と同じく他の `data` リスナーを外してから読む（応答のあとも読んでいるコードがあれば、それも止まる）
- 3: 500 ms を「ソケットに何も届かない時間」にする（`MAX_DRAIN_BYTES` の上限は残る）

2+3 では、Chromium（Windows）でも 413 と 401 が読め、POST は 1 回だけ届く。
