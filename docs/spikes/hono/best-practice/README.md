# Hono + ランタイム + wcstack のベストプラクティス（2026-12-29）

推奨の構成を最小のアプリにし、Node・Bun・Deno・workerd で同じものを動かした記録。wcstack 5.3.0、Hono 5.0.6。Linux、4 コア。

## 結論

1. ページの値は**ハンドラーが取り**、JSON の seed で渡す。描画の中で API を呼ばない。
2. 一覧の最初の HTML は `@wcstack/server-lite` で描く。`@wcstack/server` は、server-lite が断る要素やコードがサーバーで要るときだけ。そのときは `concurrent: true` にする。
3. 描画の `url` の origin は設定から取る。`c.req.url` は Host ヘッダーで変わり、描画中の `fetch("/…")` がその宛先へ行く（server-lite、server とも確かめた）。
4. 利用者の文章が HTML に入るページは、`$behavior: { enableMustache: false }`。Hono のエスケープは `{{ }}` を変えない。
5. script と state をファイルにすれば CSP は `'self'` だけで済む。nonce が無いので ETag も効く。
6. 描画に失敗したら、描く前の同じ HTML を返す。ブラウザーが描く。
7. ブラウザーの `wcstack` とサーバーの `server-lite` は同じ版に固定し、`checkPage()` をテストに入れる。

## ファイル

`app.ts`（全ランタイム共通）、[draw.ts](draw.ts)（描画との接点はここだけ）、`views.ts`、`server.{node,bun,deno,workers}.ts`、`public/state/`（両側が読む state）。

```bash
npm install && npm start                 # http://localhost:3000
RUNTIME=bun npm test                     # node（既定）、deno、workers。../runtimes で npm ci
RUNTIME=bun node bench/load.mjs          # 処理数。CASES=行数:待ちms、WAYS=…
RUNTIME=bun node bench/memory.mjs        # 描画をくり返したときのメモリ
```

2026-12-29 の結果: Node 6 件（描画失敗の 1 件は Node だけ）、Bun・Deno・workerd 5 件ずつ、すべて通過。

## 測定

32 接続での 1 秒あたりの応答数（1 プロセス。負荷をかける側も同じ機械、1 秒ずつ 1 回なので目安）。

| ページ | Node | Bun | Deno | workerd（wrangler dev） |
|---|---|---|---|---|
| 20 行、Hono の html だけ | 12,146 | 13,635 | 3,222 | 1,067 |
| 20 行、seed だけ（ブラウザーが描く） | 21,261 | 29,517 | 26,840 | 1,096 |
| 20 行、server-lite | 1,268 | 1,687 | 1,249 | 594 |
| 20 行、server の dom | 158 | 207 | 161 | 141 |
| 1,000 行、server-lite | 102 | 131 | 50 | 127 |
| 1,000 行、server の dom | 7 | 9 | 7 | 10 |

データに 50 ms かかる 20 行のページ（Node、32 接続）:

| 描き方 | ハンドラーで取る | 描画の中で取る |
|---|---|---|
| server-lite | 369 | 395 |
| server の dom | 136 | 17 |
| server の dom、`concurrent: true` | 133 | 128 |

**server-lite と dom の行は測り直した。** 最初はどの要求にも同じデータを返していて、ページを HTML 全体（seed を含む）で覚える server-lite だけが、読む手間を省けていた。今のベンチは要求ごとにデータを変え（`SAME=1` で前の形）、測る前に 2.5 秒動かす。「html だけ」と「seed だけ」の行は前の測り方のまま。

React（19.3.1、`renderToString`、`NODE_ENV=production`）と Hono の JSX。同じ行、同じ JSON 入り。データは毎回違う:

| ページ | Node | Bun | Deno | workerd |
|---|---|---|---|---|
| 20 行、React | 6,575 | 8,125 | 2,543 | 946 |
| 20 行、Hono の JSX | 5,593 | 7,313 | 2,470 | 964 |
| 20 行、server-lite | 1,268 | 1,687 | 1,249 | 594 |
| 20 行、server-lite の試作 | 2,337 | 5,393 | 1,624 | — |
| 1,000 行、React | 194 | 237 | 67 | 214 |
| 1,000 行、Hono の JSX | 161 | 163 | 56 | 160 |
| 1,000 行、server-lite | 102 | 131 | 50 | 127 |
| 1,000 行、server-lite の試作 | 178 | 259 | 62 | — |

gzip の大きさ（html / seed だけ / server-lite）: 20 行 331 / 538 / 800 B、1,000 行 6.0 / 6.0 / 18.0 KB。

server-lite で 20 行を 3,000 回ずつ 6 回描いた後の RSS: Node 143→171 MiB、Bun 72→75、Deno 163→166 で止まる。workerd は `wrangler dev` では描かないページでも 421→709 と動き、描画の分を見分けられなかった。

Worker の大きさ: このアプリ gzip 356 KiB（最小化）。server も入れたベンチは 492 KiB。
